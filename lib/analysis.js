// Analyse d'une partie : évaluation des positions, classement des coups, précision, commentaires.
import { Chess } from '../public/vendor/chess.js';

// Noms d'ouvertures : lus sur le disque (Mac) ou chargés par la page (version téléphone, setOpenings)
let OPENINGS = {};
export function setOpenings(o) { OPENINGS = o || {}; }
if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions && process.versions.node) {
  const fs = await import('fs'); const { fileURLToPath } = await import('url'); const path = await import('path');
  const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  OPENINGS = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'openings.json'), 'utf8'));
}

export const DEPTH = 22;
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAMES = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
const FEM = { q: true, r: true };

const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
export const openingOf = (fen) => { const o = OPENINGS[epd(fen)]; return o ? { eco: o[0], name: o[1] } : null; };

// ---------- Évaluations (toujours du point de vue des Blancs) ----------
const clampCp = (cp) => Math.max(-1000, Math.min(1000, cp));
export function winPct(e) { // chances de gain des Blancs, formule Lichess
  if (!e) return 50;
  if (e.mate !== undefined && e.mate !== null) {
    if (e.mate === 0) return e.winner === 'w' ? 100 : e.winner === 'b' ? 0 : 50;
    return e.mate > 0 ? 100 : 0;
  }
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clampCp(e.cp))) - 1);
}
const forColor = (wp, color) => (color === 'w' ? wp : 100 - wp);
const fromStm = (line, stm) => {
  const s = stm === 'w' ? 1 : -1;
  return line.mate !== undefined ? { mate: line.mate * s } : { cp: line.cp * s };
};
export function evalText(e) {
  if (!e) return '';
  if (e.mate !== undefined && e.mate !== null) {
    if (e.mate === 0) return e.winner ? (e.winner === 'w' ? '1-0' : '0-1') : '½-½';
    return (e.mate > 0 ? '+M' : '-M') + Math.abs(e.mate);
  }
  const v = e.cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}

// ---------- Sources externes ----------
async function getJson(url, ms = 5000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'AnalyseEchecsPerso/1.0' } });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
async function cloudEval(fen, depth) {
  const j = await getJson(`https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=2`);
  if (!j || !j.pvs || !j.pvs.length || (j.depth || 0) < depth) return null;
  return {
    depth: j.depth,
    lines: j.pvs.map((p) => {
      const pv = p.moves.split(' ');
      return { move: pv[0], pv, eval: p.mate !== undefined ? { mate: p.mate } : { cp: p.cp } };
    }),
  };
}
const TBW = { win: 1, 'maybe-win': 1, loss: -1, 'maybe-loss': -1 }; // cursed-win / blessed-loss = nulle en pratique
async function tablebase(fen) {
  const j = await getJson(`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`);
  if (!j || !j.moves) return null;
  return j;
}
function tbEval(category, dtm, dtz, stm) { // catégorie vue du camp au trait -> éval Blancs
  const w = TBW[category] || 0;
  if (!w) return { cp: 0, tb: true };
  const n = Math.max(1, Math.ceil(Math.abs(dtm ?? dtz ?? 100) / 2));
  const s = stm === 'w' ? 1 : -1;
  return { mate: w * s * n, tb: true };
}

// ---------- Évaluation d'une position ----------
const cache = new Map();
function pieceCount(fen) { return fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length; }

export async function evalPosition(engine, fen, ctx = {}) {
  const depth = ctx.depth || DEPTH;
  const mpv = ctx.multipv || 2;
  const key = epd(fen) + '|' + depth + '|' + mpv;
  if (cache.has(key)) return cache.get(key);
  if (cache.size > 30000) cache.clear(); // limite mémoire
  const c = new Chess(fen);
  const stm = c.turn();
  let res;
  if (c.isCheckmate()) res = { source: 'fin', eval: { mate: 0, winner: stm === 'w' ? 'b' : 'w' }, lines: [] };
  else if (c.isStalemate() || c.isInsufficientMaterial()) res = { source: 'fin', eval: { cp: 0 }, lines: [] };
  if (!res && pieceCount(fen) <= 7 && ctx.online !== false) {
    const tb = await tablebase(fen);
    if (tb && tb.moves.length && tb.category !== 'unknown') {
      const moves = tb.moves.map((m) => {
        // la catégorie d'un coup est vue du camp qui doit répondre
        const ev = tbEval(m.category, m.dtm === null ? null : -m.dtm, m.dtz === null ? null : -m.dtz, stm === 'w' ? 'b' : 'w');
        if (m.checkmate) return { move: m.uci, pv: [m.uci], eval: { mate: stm === 'w' ? 1 : -1, tb: true } };
        return { move: m.uci, pv: [m.uci], eval: ev };
      });
      // compléter la suite du meilleur coup par Stockfish (rapide avec peu de pièces)
      try {
        const sl = await engine.search(fen, { depth: Math.min(18, depth), multipv: 1 });
        if (sl[0] && sl[0].move === moves[0].move) moves[0].pv = sl[0].pv;
      } catch {}
      res = { source: 'tablebase', eval: tbEval(tb.category, tb.dtm, tb.dtz, stm), lines: moves.slice(0, 2), tbMoves: moves };
    }
  }
  if (!res && ctx.useCloud) {
    const ce = await cloudEval(fen, depth);
    if (ce) res = { source: 'cloud', depth: ce.depth, eval: ce.lines[0].eval, lines: ce.lines };
    else ctx.useCloud = false; // plus aucune chance d'être en base après une position inconnue
  }
  if (!res) {
    const lines = await engine.search(fen, { depth, multipv: mpv });
    res = { source: 'stockfish', depth, eval: fromStm(lines[0], stm), lines: lines.map((l) => ({ move: l.move, pv: l.pv, eval: fromStm(l, stm) })) };
  }
  res.fen = fen;
  cache.set(key, res);
  return res;
}

// Évaluation du coup joué, dans la même recherche que le meilleur coup quand c'est possible
export async function evalPlayed(engine, pos, uci, depth = DEPTH) {
  if (pos.tbMoves) { const m = pos.tbMoves.find((x) => x.move === uci); if (m) return m.eval; }
  const l = pos.lines.find((x) => x.move === uci);
  if (l) return l.eval;
  const c = new Chess(pos.fen);
  const lines = await engine.search(pos.fen, { depth, multipv: 1, searchmoves: [uci] });
  return fromStm(lines[0], c.turn());
}

// ---------- Outils tactiques ----------
function material(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}
function flipTurn(fen) { const f = fen.split(' '); f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-'; return f.join(' '); }
function loadLoose(fen) { const c = new Chess(); try { c.load(fen, { skipValidation: true }); return c; } catch { return null; } }
const opp = (c) => (c === 'w' ? 'b' : 'w');

function isDefended(chess, sq, color) { try { return chess.isAttacked(sq, color); } catch { return false; } }
function minAttacker(chess, sq, byColor) {
  let best = 99;
  try { for (const a of chess.attackers(sq, byColor)) { const p = chess.get(a); if (p) best = Math.min(best, VAL[p.type] || 100); } } catch {}
  return best;
}
// Une pièce est en prise si elle est attaquée et non défendue, ou attaquée par moins cher qu'elle
function hanging(chess, sq) {
  const p = chess.get(sq); if (!p || p.type === 'k') return false;
  const ma = minAttacker(chess, sq, opp(p.color));
  if (ma === 99) return false;
  return !isDefended(chess, sq, p.color) || ma < VAL[p.type];
}
// Cibles attaquées par la pièce en `sq` (après son coup) : fourchette si >= 2 cibles intéressantes
function forkTargets(chessAfter, sq) {
  const p = chessAfter.get(sq); if (!p) return [];
  const c = loadLoose(flipTurn(chessAfter.fen())); if (!c) return [];
  const targets = [];
  let moves = [];
  try { moves = c.moves({ square: sq, verbose: true }); } catch {}
  const seen = new Set();
  for (const m of moves) {
    if (!m.captured || seen.has(m.to)) continue;
    const t = chessAfter.get(m.to); if (!t) continue;
    seen.add(m.to);
    const valuable = VAL[t.type] > VAL[p.type] || !isDefended(chessAfter, m.to, t.color);
    if (valuable && t.type !== 'p') targets.push({ sq: m.to, type: t.type });
  }
  if (chessAfter.inCheck()) {
    const k = findKing(chessAfter, opp(p.color));
    if (k) targets.unshift({ sq: k, type: 'k' });
  }
  return targets.length >= 2 ? targets : [];
}
function findKing(chess, color) {
  const b = chess.board();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { const p = b[r][f]; if (p && p.type === 'k' && p.color === color) return 'abcdefgh'[f] + (8 - r); }
  return null;
}
function uciToMove(chess, uci) { try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { return null; } }
export function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen); const out = [];
  for (const u of pv.slice(0, max)) { const m = uciToMove(c, u); if (!m) break; out.push(m.san); }
  return out;
}
function numbered(fen, sans) {
  const f = fen.split(' '); let n = parseInt(f[5] || '1', 10); let w = f[1] === 'w';
  return sans.map((s, i) => { const t = (w ? `${n}. ` : i === 0 ? `${n}… ` : '') + `[[${s}]]`; if (!w) n++; w = !w; return t; }).join(' ');
}
const le = (t) => (FEM[t] ? 'la ' : 'le ') + NAMES[t];
const ton = (t) => (FEM[t] ? 'ta ' : 'ton ') + NAMES[t];
const son = (t) => (FEM[t] ? 'sa ' : 'son ') + NAMES[t];
const lePiece = (t, mine) => (mine ? ton(t) : le(t));

// Est-ce un sacrifice ? (matériel durablement rendu, ou pièce laissée en prise volontairement)
function isSacrifice(fenBefore, uci, replyPv, color) {
  const c = new Chess(fenBefore);
  const m0 = material(c, color);
  const mv = uciToMove(c, uci); if (!mv) return false;
  if (mv.captured && VAL[mv.captured] >= VAL[mv.piece]) return false; // échange ou gain
  const after = new Chess(c.fen());
  const reply = (replyPv || [])[0];
  // pièce laissée en prise que l'adversaire ne doit pas prendre (cadeau empoisonné)
  if (mv.piece !== 'p' && hanging(after, mv.to) && !(reply && reply.slice(2, 4) === mv.to)) return true;
  // suivre la meilleure suite (6 demi-coups max, en finissant après un coup du joueur) : une pièce est-elle vraiment rendue ?
  const pieces = (ch) => { let x = 0; for (const row of ch.board()) for (const p of row) if (p && p.color === color && p.type !== 'p' && p.type !== 'k') x += VAL[p.type]; return x; };
  const p0 = pieces(new Chess(fenBefore));
  let pv = (replyPv || []).slice(0, 6);
  if (pv.length > 1 && pv.length % 2 === 1) pv = pv.slice(0, -1);
  if (!pv.length) return false;
  // la pièce jouée doit vraiment être prise dans la suite (sinon le « sacrifice » vient d'un autre coup)
  let sq = mv.to, taken = false;
  for (const u of pv) {
    const x = uciToMove(c, u); if (!x) break;
    if (x.color === color && x.from === sq) sq = x.to;
    else if (x.color !== color && x.to === sq && x.captured) taken = true;
  }
  if (!taken) return false;
  if (c.isCheckmate()) return true;
  return material(c, color) <= m0 - 1 && pieces(c) <= p0 - 3;
}

// ---------- Classement ----------
export const CLS = {
  brilliant: { fr: 'Brillant', sym: '!!' }, great: { fr: 'Très bon', sym: '!' }, best: { fr: 'Meilleur', sym: '★' },
  excellent: { fr: 'Excellent', sym: '👍' }, good: { fr: 'Bon', sym: '✓' }, book: { fr: 'Théorie', sym: '📖' },
  inaccuracy: { fr: 'Imprécision', sym: '?!' }, mistake: { fr: 'Erreur', sym: '?' }, miss: { fr: 'Occasion manquée', sym: '✗' },
  blunder: { fr: 'Gaffe', sym: '??' },
};
export const moveAccuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
// Seuils de chess.com (modèle « Expected Points », en points de chances de gain perdus) :
// Excellent < 2, Bon < 5, Imprécision < 10, Erreur < 20, Gaffe au-delà.
// chess.com calcule ces chances selon le classement : plus indulgent pour les joueurs débutants.
function thresholds(rating) { const k = rating && rating < 1400 ? 1.25 : 1; return [2, 5, 10, 20].map((x) => x * k); }

export function classify({ fenBefore, uci, pos, posAfter, playedEval, color, rating, isBook, prevCls, prevMove }) {
  if (isBook) return { cls: 'book', loss: 0 };
  const best = pos.lines[0];
  const wpBest = forColor(winPct(pos.eval), color);
  const wpPlayed = forColor(winPct(playedEval), color);
  const loss = Math.max(0, wpBest - wpPlayed);
  const [t1, t2, t3, t4] = thresholds(rating);
  const c = new Chess(fenBefore);
  const legal = c.moves().length;
  const isBest = best && (best.move === uci || loss < 0.2);
  const replyPv = posAfter && posAfter.lines[0] ? posAfter.lines[0].pv : [];
  // Brillant (chess.com) : un bon sacrifice de pièce, meilleur coup ou presque, qui ne laisse pas en mauvaise posture,
  // et pas quand on gagnait de toute façon sans lui (la meilleure alternative est déjà totalement gagnante).
  const alt = best && best.move === uci ? pos.lines[1] : best;
  const wpAlt = alt ? forColor(winPct(alt.eval), color) : wpBest;
  if (loss <= t1 && wpPlayed >= 50 && wpAlt < 97 && !new Chess(fenBefore).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }).san.includes('#') && isSacrifice(fenBefore, uci, replyPv, color)) return { cls: 'brilliant', loss };
  if (isBest) {
    const second = pos.lines[1];
    if (second && legal > 1) {
      const gap = wpBest - forColor(winPct(second.eval), color);
      const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      const recapture = prevMove && prevMove.captured && mv && mv.to === prevMove.to;
      const obviousGrab = mv && mv.captured && VAL[mv.captured] >= 3 && (!isDefended(new Chess(fenBefore), mv.to, opp(color)) || VAL[mv.captured] > VAL[mv.piece]);
      if (gap >= 15 && wpBest >= 30 && wpBest < 97 && !recapture && !obviousGrab && !(mv && mv.san.includes('#'))) return { cls: 'great', loss };
    }
    return { cls: 'best', loss };
  }
  let cls = loss < t1 ? 'excellent' : loss < t2 ? 'good' : loss < t3 ? 'inaccuracy' : loss < t4 ? 'mistake' : 'blunder';
  if (loss >= t2 && (prevCls === 'mistake' || prevCls === 'blunder') && wpBest >= 60 && wpPlayed >= 40) cls = 'miss';
  return { cls, loss };
}

// ---------- Commentaires en français ----------
// Les pièces sont nommées avec leur couleur (« le cavalier blanc en f3 ») pour être clair quel que soit ton camp.
const ADJ = { w: ['blanc', 'blanche'], b: ['noir', 'noire'] };
const allSquares = () => { const s = []; for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) s.push(f + r); return s; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pn = (t, c, sq) => `${FEM[t] ? 'la' : 'le'} ${NAMES[t]} ${ADJ[c][FEM[t] ? 1 : 0]}${sq ? ' en ' + sq : ''}`;
const pnShort = (t, c) => `${FEM[t] ? 'la' : 'le'} ${NAMES[t]} ${ADJ[c][FEM[t] ? 1 : 0]}`;
const ee = (t) => (FEM[t] ? 'e' : '');
function sanLineToUci(fen, sans) {
  const c = new Chess(fen); const out = [];
  for (const s of sans || []) { try { const m = c.move(s); out.push(m.from + m.to + (m.promotion || '')); } catch { break; } }
  return out;
}
const isMateFor = (ev, color) => ev && ev.mate !== undefined && ev.mate !== null && ev.mate !== 0 && (ev.mate > 0) === (color === 'w');
const listFr = (arr) => arr.length <= 1 ? (arr[0] || '') : arr.slice(0, -1).join(', ') + ' et ' + arr[arr.length - 1];

// Ce que fait un coup, tactiquement puis positionnellement
function motifs(fen, uci, ev, prev = null) {
  const before = new Chess(fen);
  const color = before.turn();
  const c = new Chess(fen);
  const target = c.get(uci.slice(2, 4));
  const m = uciToMove(c, uci); if (!m) return [];
  const out = [];
  if (c.isCheckmate()) return ['c\'est échec et mat'];
  if (isMateFor(ev, color)) out.push(`il force le mat en ${Math.abs(ev.mate)} coup${Math.abs(ev.mate) > 1 ? 's' : ''}`);
  if (m.captured && prev && prev.captured && prev.to === m.to) {
    out.push(`il reprend ${pn(m.captured, opp(color), m.to)} (échange)`);
  } else if (m.captured) {
    const undefended = target && !isDefended(before, m.to, target.color);
    const gain = VAL[m.captured] - (undefended ? 0 : VAL[m.piece]);
    out.push(`il prend ${pn(m.captured, opp(color), m.to)}` + (undefended ? `, qui n'était pas défendu${ee(m.captured)} (gain gratuit)` : gain > 0 ? ` (échange favorable : +${gain})` : ''));
  }
  if (m.promotion) out.push(`il promeut le pion en ${NAMES[m.promotion]}`);
  const fork = forkTargets(c, m.to);
  if (fork.length) out.push(`fourchette : ${pn(m.piece, color)} attaque en même temps ${listFr(fork.map((t) => pn(t.type, opp(color), t.sq)))}`);
  else if (c.inCheck() && !out.length) out.push('il met le roi adverse en échec');
  // pièces qu'il sauve ou protège
  const savedSelf = m.piece !== 'p' && m.piece !== 'k' && hanging(before, m.from) && !hanging(c, m.to);
  if (savedSelf && !m.captured) out.push(`il met ${pn(m.piece, color)} à l'abri (${FEM[m.piece] ? 'elle' : 'il'} était attaqué${ee(m.piece)})`);
  for (const sq of allSquares()) {
    if (sq === m.from || sq === m.to) continue;
    const p = before.get(sq);
    if (p && p.color === color && p.type !== 'p' && p.type !== 'k' && hanging(before, sq) && !hanging(c, sq)) { out.push(`il protège ${pn(p.type, color, sq)}, qui était menacé${ee(p.type)}`); break; }
  }
  // menaces créées
  if (!fork.length && !m.captured) {
    const cc = loadLoose(flipTurn(c.fen()));
    if (cc) {
      let best = null;
      try { for (const x of cc.moves({ square: m.to, verbose: true })) if (x.captured && x.captured !== 'p') { const t = c.get(x.to); if (t && (VAL[t.type] > VAL[m.piece] || !isDefended(c, x.to, t.color)) && (!best || VAL[t.type] > VAL[best.type])) best = { type: t.type, sq: x.to }; } } catch {}
      if (best) out.push(`il attaque ${pn(best.type, opp(color), best.sq)}`);
    }
  }
  if (out.length) return out;
  // idées positionnelles
  if (m.flags && (m.flags.includes('k') || m.flags.includes('q'))) return ['il met le roi à l\'abri en roquant et active la tour'];
  const home = color === 'w' ? '1' : '8';
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === home) return [`il développe ${pn(m.piece, color)} vers une case active (${m.to})`];
  if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(m.to)) return ['il prend de l\'espace au centre de l\'échiquier'];
  if (m.piece === 'r' && !c.board().some((row) => row.some((p) => p && p.type === 'p' && p.square[0] === m.to[0]))) return ['il place la tour sur une colonne ouverte'];
  if (m.piece === 'p' && /^[a-h][27]$/.test(m.to)) return ['il pousse un pion passé vers la promotion'];
  return [];
}

// Pourquoi un coup est mauvais : la meilleure réponse adverse
function punishment(fenAfter, replyUci, moverColor, posAfterEval, mv = null) {
  if (!replyUci || !replyUci.length) return null;
  const c = new Chess(fenAfter);
  const sans = pvToSan(fenAfter, replyUci, 6);
  const line = numbered(fenAfter, sans);
  const oc = opp(moverColor);
  if (isMateFor(posAfterEval, oc)) return { text: `il laisse un mat en ${Math.abs(posAfterEval.mate)} à l'adversaire`, line, tag: 'mate' };
  const r = replyUci[0];
  const target = c.get(r.slice(2, 4));
  const wasHanging = target && target.color === moverColor && !isDefended(c, r.slice(2, 4), moverColor);
  const m = uciToMove(c, r); if (!m) return null;
  if (m.captured && mv && mv.captured && m.to === mv.to) {
    // simple reprise après une prise : c'est un échange, pas un cadeau
    const diff = VAL[mv.captured] - VAL[m.captured];
    if (diff < 0) return { tag: 'exchange', text: `l'échange est perdant : après [[${m.san}]], ${pnShort(m.captured, moverColor)} (${VAL[m.captured]}) a été donné${ee(m.captured)} contre ${pnShort(mv.captured, opp(moverColor))} (${VAL[mv.captured]})`, line };
    return { tag: 'positional', text: `cet échange (l'adversaire reprend avec [[${m.san}]]) n'était pas le plus utile et fait baisser l'évaluation`, line };
  }
  if (m.captured) {
    const fork0 = forkTargets(c, m.to);
    if (wasHanging) return { tag: 'hanging', piece: m.captured, text: `il laisse ${pn(m.captured, moverColor, m.to)} sans défense : l'adversaire répond [[${m.san}]] et ${FEM[m.captured] ? 'la' : 'le'} prend gratuitement`, line };
    if (fork0.length) return { tag: 'fork', text: `l'adversaire répond [[${m.san}]] : il prend ${pnShort(m.captured, moverColor)} et fait en plus une fourchette sur ${listFr(fork0.map((t) => pnShort(t.type, moverColor)))}`, line };
    return { tag: 'material', piece: m.captured, text: `l'adversaire répond [[${m.san}]] et gagne du matériel (${pn(m.captured, moverColor, m.to)})`, line };
  }
  const fork = forkTargets(c, m.to);
  if (fork.length) return { tag: 'fork', text: `l'adversaire répond [[${m.san}]], une fourchette sur ${listFr(fork.map((t) => pn(t.type, moverColor, t.sq)))}`, line };
  // cibles attaquées par la pièce qui vient de jouer (pions compris)
  const cc2 = loadLoose(flipTurn(c.fen()));
  const tg = [];
  if (cc2) { try { for (const x of cc2.moves({ square: m.to, verbose: true })) { if (!x.captured) continue; const t = c.get(x.to); if (t && t.type !== 'k' && (!isDefended(c, x.to, t.color) || VAL[t.type] > VAL[m.piece]) && !tg.some((y) => y.sq === x.to)) tg.push({ type: t.type, sq: x.to }); } } catch {} }
  if (tg.length >= 2) return { tag: 'fork', text: `l'adversaire répond [[${m.san}]] : double attaque sur ${listFr(tg.slice(0, 2).map((t) => pn(t.type, moverColor, t.sq)))}, impossible de tout défendre`, line };
  for (const sq of allSquares()) {
    const p = c.get(sq);
    if (p && p.color === moverColor && p.type !== 'p' && p.type !== 'k' && hanging(c, sq)) return { tag: 'hanging', piece: p.type, text: `l'adversaire répond [[${m.san}]] et ${pn(p.type, moverColor, sq)} se retrouve attaqué${ee(p.type)} sans défense suffisante`, line };
  }
  if (tg.length === 1) return { tag: 'attacked', text: `l'adversaire répond [[${m.san}]] et attaque ${pn(tg[0].type, moverColor, tg[0].sq)}`, line };
  if (c.inCheck()) return { tag: 'positional', text: `l'adversaire répond [[${m.san}]] avec échec et prend l'initiative`, line };
  return { tag: 'positional', text: `l'adversaire peut répondre [[${m.san}]] et prendre l'avantage`, line };
}

export function phaseOf(fen) {
  const f = fen.split(' '); const board = f[0]; const n = parseInt(f[5] || '1', 10);
  let mat = 0, queens = 0;
  for (const ch of board) { const t = ch.toLowerCase(); if ('nbrq'.includes(t)) { mat += VAL[t]; if (t === 'q') queens++; } }
  if (mat <= 20 || (queens === 0 && mat <= 26)) return 'finale';
  if (n <= 12 && mat >= 54) return 'ouverture';
  return 'milieu';
}

// Pourquoi un sacrifice brillant fonctionne
function brilliantWhy(mv) {
  const color = mv.color, oc = opp(color);
  const c = new Chess(mv.fenBefore);
  const m0 = material(c, color);
  const m = uciToMove(c, mv.uci); if (!m) return null;
  const reply = mv.reply ? sanLineToUci(mv.fenAfter, mv.reply.line) : [];
  const out = [];
  const what = m.captured ? `${pn(m.piece, color)} (${VAL[m.piece]} points) contre ${pnShort(m.captured, oc)} seulement` : `${pn(m.piece, color, m.to)} (${VAL[m.piece]} points)`;
  out.push(`Ce coup sacrifie ${what}.`);
  // suivre la meilleure suite
  const b = new Chess(mv.fenAfter); let mated = false, plies = 0, sanSeq = [];
  for (const u of reply.slice(0, 8)) { const x = uciToMove(b, u); if (!x) break; sanSeq.push(x.san); plies++; if (b.isCheckmate()) { mated = true; break; } }
  const takes = reply[0] && reply[0].slice(2, 4) === m.to;
  const first = sanSeq[0];
  if (takes) out.push(`Si l'adversaire ${FEM[m.piece] ? 'la' : 'le'} prend ([[${first}]]),`);
  else if (first) out.push(`L'adversaire ne peut pas ${FEM[m.piece] ? 'la' : 'le'} prendre sans y perdre : sa meilleure réponse est [[${first}]], et`);
  let end;
  if (mated && b.turn() === oc) end = `il se fait mater en ${Math.ceil(plies / 2)} coup${plies > 2 ? 's' : ''}.`;
  else {
    // matériel au bout de la suite (en s'arrêtant après un coup du joueur)
    const c2 = new Chess(mv.fenAfter); let mats = [];
    reply.slice(0, 8).forEach((u, i) => { if (uciToMove(c2, u) && i % 2 === 1) mats.push(material(c2, color)); });
    const fin = mats.length ? mats[mats.length - 1] : material(new Chess(mv.fenAfter), color);
    const diff = fin - m0;
    const ev = fmtEv(mv.evalAfter);
    if (diff >= 1) end = `au bout de la suite, le matériel est plus que récupéré (+${diff} point${diff > 1 ? 's' : ''} par rapport à avant le sacrifice).`;
    else if (diff >= -1) end = `le matériel est récupéré quelques coups plus tard, avec une meilleure position (évaluation ${ev}).`;
    else if (isMateFor(mv.evalAfter, color)) end = `l'attaque mène au mat (${ev}) malgré le matériel en moins.`;
    else end = `le matériel n'est pas récupéré tout de suite, mais l'activité des pièces compense largement (évaluation ${ev}).`;
  }
  out.push(takes || first ? end : cap(end));
  return { text: out.join(' ').replace(', il', ', il').replace('et il', 'et il'), line: sanSeq.length ? numbered(mv.fenAfter, sanSeq.slice(0, 8)) : null };
}

const fmtEv = (e) => evalText(e).replace(/^\+?(-?)/, (x, neg) => (neg ? '−' : '+'));
function verdictByWp(wp) { return wp >= 80 ? 'garde une position gagnante' : wp >= 60 ? 'garde l\'avantage' : wp >= 40 ? 'garde une position équilibrée' : wp >= 20 ? 'limite les dégâts' : 'résiste le mieux possible'; }

// Explication structurée d'un coup (fonctionne aussi pour les analyses déjà enregistrées)
export function explainMove(mv, prev = null) {
  const { cls, uci, color, fenBefore, fenAfter } = mv;
  const played = mv.playedEval || mv.evalAfter;
  const wpB = forColor(winPct(mv.evalBefore || (mv.best && mv.best.eval)), color);
  const wpA = forColor(winPct(played), color);
  const loss = Math.max(0, Math.round(wpB - wpA));
  const pm = motifs(fenBefore, uci, played, prev);
  const pmText = pm.length ? cap(listFr(pm.slice(0, 2))) + '.' : '';
  const out = { played: '', best: null, bestLine: null, threat: null, threatLine: null, swing: `${fmtEv(mv.evalBefore || (mv.best && mv.best.eval))} → ${fmtEv(mv.evalAfter)}`, loss };
  const bestUci = mv.best && mv.best.uci;
  const bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(cls);
  if (cls === 'book') out.played = `Coup de la théorie${mv.opening ? ` (${mv.opening.name})` : ''} : c'est un coup joué et validé par les grands joueurs dans cette ouverture.` + (pmText ? ' ' + pmText : '');
  else if (cls === 'brilliant') {
    const bw = brilliantWhy(mv);
    out.played = bw ? `Sacrifice brillant ! ${bw.text}` : `Sacrifice brillant ! Du matériel est sacrifié, mais Stockfish confirme que c'est le bon choix. ${pmText}`.trim();
    if (bw && bw.line) out.line = bw.line;
  }
  else if (cls === 'great') out.played = `C'était le seul bon coup : tous les autres faisaient nettement baisser les chances de gain. ${pmText}`.trim();
  else if (cls === 'best') out.played = pmText || `C'est exactement le coup de Stockfish : il ${verdictByWp(wpA)}.`;
  else if (cls === 'excellent') out.played = (pmText ? pmText + ' ' : '') + 'Presque aussi fort que le meilleur coup (quasiment aucune perte).';
  else if (cls === 'good') out.played = (pmText ? pmText + ' ' : '') + `Coup correct, mais il y avait un peu mieux (−${loss} % de chances de gain).`;
  else {
    const pun = punishment(fenAfter, mv.reply ? sanLineToUci(fenAfter, mv.reply.line) : [], color, mv.evalAfter, mv);
    if (cls === 'miss') out.played = `L'adversaire venait de faire une erreur, mais ce coup ne la punit pas : l'occasion de prendre un gros avantage est manquée (−${loss} % de chances de gain).`;
    else { const first = pun ? cap(pun.text.startsWith('il ') ? 'Ce coup ' + pun.text.slice(3) : pun.text) + '.' : ''; out.played = first + (first.startsWith('Ce coup') ? ` Il coûte environ ${loss} % de chances de gain.` : ` Ce coup coûte environ ${loss} % de chances de gain.`); }
    if (pun && cls !== 'miss') { out.threat = pun.text; out.threatLine = pun.line; out.tag = pun.tag; if (pun.piece) out.piece = pun.piece; }
    if (cls === 'miss') out.tag = 'miss';
    out.played = out.played.trim();
  }
  out.phase = phaseOf(fenBefore);
  if (bad && bestUci) {
    if (isMateFor(mv.best.eval, color)) out.missed = 'mate';
    else { const bc = new Chess(fenBefore); const t = bc.get(bestUci.slice(2, 4)); if (t && t.color !== color && VAL[t.type] >= 3 && !isDefended(bc, bestUci.slice(2, 4), t.color)) out.missed = 'free'; }
  }
  if (bestUci && bestUci.slice(0, 4) !== uci.slice(0, 4) && !['book', 'brilliant', 'great', 'best'].includes(cls)) {
    const bm = motifs(fenBefore, bestUci, mv.best.eval, prev);
    const wpBest = forColor(winPct(mv.best.eval), color);
    out.best = bm.length ? cap(listFr(bm.slice(0, 2))) + '.' : `Il ${verdictByWp(wpBest)}.`;
    if (bad) out.best += ` Avec lui, l'évaluation restait à ${fmtEv(mv.best.eval)} au lieu de ${fmtEv(mv.evalAfter)}.`;
    if (bad || cls === 'good') out.bestLine = numbered(fenBefore, (mv.best.line || []).slice(0, 6));
  }
  return out;
}
const evalText2 = (e) => evalText(e);

export function comment(mv, prev = null) {
  const x = mv.explain || explainMove(mv, prev);
  let t = x.played;
  if (x.best) t += ` Le meilleur coup était [[${mv.best.san}]] : ${x.best.charAt(0).toLowerCase() + x.best.slice(1)}`;
  if (x.bestLine) t += ` Suite : ${x.bestLine}.`;
  return t;
}

// ---------- Précision et Elo ----------
export function gameAccuracy(accs) {
  if (!accs.length) return null;
  const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
  const harm = accs.length / accs.reduce((a, b) => a + 1 / Math.max(10, b), 0);
  return 0.3 * mean + 0.7 * harm;
}
const ELO_TABLE = [[30, 100], [50, 300], [60, 500], [70, 800], [75, 1000], [80, 1250], [85, 1500], [90, 1800], [94, 2100], [97, 2400], [99, 2700]];
export function eloFromAccuracy(a) {
  if (a == null) return null;
  if (a <= ELO_TABLE[0][0]) return ELO_TABLE[0][1];
  for (let i = 1; i < ELO_TABLE.length; i++) {
    const [x1, y1] = ELO_TABLE[i - 1], [x2, y2] = ELO_TABLE[i];
    if (a <= x2) return Math.round((y1 + ((a - x1) / (x2 - x1)) * (y2 - y1)) / 50) * 50;
  }
  return 2800;
}
// sur une partie courte, la précision dit peu de choses : on se rapproche du classement réel
export function eloEstimate(acc, rating, nMoves) {
  const e = eloFromAccuracy(acc);
  if (e == null || !rating) return e;
  const w = Math.min(1, nMoves / 30);
  return Math.round((rating * (1 - w) + e * w) / 50) * 50;
}

// ---------- Analyse d'un coup isolé (partie ou jeu libre) ----------
export async function analyzeMove(engine, { fenBefore, uci, rating, prevCls, prevMove, bookSoFar = false, ctx = {} }) {
  const pos = await evalPosition(engine, fenBefore, ctx);
  const c = new Chess(fenBefore);
  const color = c.turn();
  const m = uciToMove(c, uci);
  if (!m) throw new Error('Coup illégal');
  const fenAfter = c.fen();
  const posAfter = await evalPosition(engine, fenAfter, ctx);
  // mode rapide (analyse de masse) : l'évaluation du coup joué = celle de la position obtenue, déjà calculée
  const inLines = pos.lines.some((l) => l.move === uci) || pos.tbMoves;
  const playedEval = ctx.fastPlayed && !inLines ? posAfter.eval : await evalPlayed(engine, pos, uci, ctx.depth || DEPTH);
  const opening = openingOf(fenAfter);
  const isBook = bookSoFar && !!opening;
  const { cls, loss } = classify({ fenBefore, uci, pos, posAfter, playedEval, color, rating, isBook, prevCls, prevMove });
  const best = pos.lines[0];
  const mv = {
    san: m.san, uci, from: m.from, to: m.to, color, piece: m.piece, captured: m.captured || null,
    fenBefore, fenAfter, cls, loss: Math.round(loss * 10) / 10, acc: Math.round(moveAccuracy(loss) * 10) / 10,
    playedEval, evalAfter: posAfter.eval, evalBefore: pos.eval, source: pos.source,
    best: best ? { uci: best.move, san: pvToSan(fenBefore, [best.move], 1)[0], eval: best.eval, line: pvToSan(fenBefore, best.pv, 10) } : null,
    second: pos.lines[1] ? { uci: pos.lines[1].move, san: pvToSan(fenBefore, [pos.lines[1].move], 1)[0], eval: pos.lines[1].eval, line: pvToSan(fenBefore, pos.lines[1].pv, 10) } : null,
    reply: posAfter.lines[0] ? { line: pvToSan(fenAfter, posAfter.lines[0].pv, 10), eval: posAfter.lines[0].eval } : null,
    opening,
  };
  mv.explain = explainMove(mv, prevMove);
  mv.comment = comment(mv);
  return mv;
}

// ---------- Analyse complète ----------
export async function analyzeGame(engine, pgn, { onProgress = () => {}, online = true, depth = DEPTH, shouldPause = null, fastPlayed = false } = {}) {
  const g = new Chess();
  g.loadPgn(pgn);
  const H = g.getHeaders();
  const hist = g.history({ verbose: true });
  const ratings = { w: parseInt(H.WhiteElo, 10) || null, b: parseInt(H.BlackElo, 10) || null };
  const ctx = { useCloud: online, online, depth, fastPlayed };
  const moves = [];
  let book = true, prev = null;
  const total = hist.length;
  const waitPause = async () => { if (shouldPause && shouldPause()) { const t = Date.now(); while (shouldPause()) await new Promise((ok) => setTimeout(ok, 400)); ctx.pausedMs = (ctx.pausedMs || 0) + Date.now() - t; } };
  // 1) toutes les positions de la partie sont évaluées d'abord, en parallèle sur plusieurs moteurs
  //    (début de partie : base Lichess, dans l'ordre, jusqu'à la première position inconnue)
  if (fastPlayed && hist.length) {
    const fens = [...hist.map((h) => h.before), hist[hist.length - 1].after];
    let k = 0, done = 0;
    if (ctx.useCloud) {
      for (; k < fens.length; k++) { await waitPause(); const r = await evalPosition(engine, fens[k], ctx); onProgress({ done: Math.min(++done, total), total }); if (r.source !== 'cloud' && r.source !== 'fin') { k++; break; } }
    }
    const pctx = { ...ctx, useCloud: false };
    await Promise.all(Array.from({ length: Math.max(1, engine.size || 1) }, async () => {
      while (k < fens.length) { const f = fens[k++]; await waitPause(); await evalPosition(engine, f, pctx); onProgress({ done: Math.min(++done, total), total }); }
    }));
    ctx.useCloud = false;
  }
  // 2) classement des coups (les évaluations sont déjà en mémoire)
  for (let i = 0; i < hist.length; i++) {
    const h = hist[i];
    if (!fastPlayed) { onProgress({ done: i, total }); await waitPause(); }
    const mv = await analyzeMove(engine, {
      fenBefore: h.before, uci: h.from + h.to + (h.promotion || ''), rating: ratings[h.color],
      prevCls: prev && prev.cls, prevMove: prev, bookSoFar: book, ctx,
    });
    if (mv.cls !== 'book') book = false;
    mv.ply = i + 1;
    moves.push(mv);
    prev = mv;
  }
  onProgress({ done: total, total });
  const summary = {};
  for (const col of ['w', 'b']) {
    const mine = moves.filter((m) => m.color === col);
    const accs = mine.map((m) => m.acc);
    const acc = gameAccuracy(accs);
    const counts = {};
    for (const k of Object.keys(CLS)) counts[k] = mine.filter((m) => m.cls === k).length;
    summary[col] = { accuracy: acc == null ? null : Math.round(acc * 10) / 10, elo: eloEstimate(acc, ratings[col], mine.length), counts };
  }
  let opening = null;
  for (const m of moves) if (m.opening) opening = m.opening;
  return {
    headers: H, startFen: hist.length ? hist[0].before : new Chess().fen(), moves, summary, opening,
    rules: RULES_VERSION, pausedMs: ctx.pausedMs || 0, engine: engine.name, depth, analyzedAt: new Date().toISOString(),
  };
}

// ---------- Mise à niveau des analyses enregistrées (règles actuelles) ----------
export const RULES_VERSION = 4; // 4 : seuils et définition du coup brillant alignés sur chess.com
export function reclassify(a) {
  if (!a || !a.moves || a.rules === RULES_VERSION) return false;
  const toUci = (fen, sans) => sanLineToUci(fen, sans);
  const ratings = { w: a.white && a.white.rating, b: a.black && a.black.rating };
  a.moves.forEach((m, i) => {
    if (m.cls === 'book' || !m.best) return;
    const pos = { fen: m.fenBefore, eval: m.evalBefore, lines: [{ move: m.best.uci, eval: m.best.eval, pv: toUci(m.fenBefore, m.best.line) }, m.second && { move: m.second.uci, eval: m.second.eval }].filter(Boolean) };
    const posAfter = { lines: m.reply ? [{ pv: toUci(m.fenAfter, m.reply.line) }] : [] };
    const prev = a.moves[i - 1];
    try {
      const r = classify({ fenBefore: m.fenBefore, uci: m.uci, pos, posAfter, playedEval: m.playedEval, color: m.color, rating: ratings[m.color], isBook: false, prevCls: prev && prev.cls, prevMove: prev });
      m.cls = r.cls; m.loss = Math.round(r.loss * 10) / 10; m.acc = Math.round(moveAccuracy(r.loss) * 10) / 10;
    } catch {}
  });
  resummarize(a);
  a.rules = RULES_VERSION;
  return true;
}
// recalcule précision et décompte des coups d'une analyse (après la modification d'un coup)
export function resummarize(a) {
  const ratings = { w: a.white && a.white.rating, b: a.black && a.black.rating };
  for (const col of ['w', 'b']) {
    const mine = a.moves.filter((m) => m.color === col);
    const acc = gameAccuracy(mine.map((m) => m.acc));
    const counts = {}; for (const k of Object.keys(CLS)) counts[k] = mine.filter((m) => m.cls === k).length;
    a.summary[col] = { accuracy: acc == null ? null : Math.round(acc * 10) / 10, elo: eloEstimate(acc, ratings[col], mine.length), counts };
  }
}

// ---------- Chasse rapide aux coups brillants ----------
// Un coup brillant est un sacrifice : on ne fait vérifier par Stockfish que les coups où une pièce est laissée en prise.
export async function scanBrilliants(engine, pgn, { userColor = null, depth = 16, online = true, shouldPause = null, onProgress = () => {} } = {}) {
  const g = new Chess(); g.loadPgn(pgn);
  const H = g.getHeaders();
  const hist = g.history({ verbose: true });
  const ratings = { w: parseInt(H.WhiteElo, 10) || null, b: parseInt(H.BlackElo, 10) || null };
  const ctx = { useCloud: false, online, depth, fastPlayed: true, multipv: 1 };
  const quick = { useCloud: false, online: false, depth: 10, fastPlayed: true, multipv: 1 };
  const picks = []; let book = true, candidates = 0, deep = 0, prev = null, pausedMs = 0;
  for (let i = 0; i < hist.length; i++) {
    const h = hist[i];
    onProgress({ done: i, total: hist.length });
    if (book && !openingOf(h.after)) book = false;
    const mine = !userColor || h.color === userColor;
    const isCand = mine && !book && h.piece !== 'p' && h.piece !== 'k' && hanging(new Chess(h.after), h.to);
    if (isCand) {
      candidates++;
      if (shouldPause && shouldPause()) { const t = Date.now(); while (shouldPause()) await new Promise((ok) => setTimeout(ok, 400)); pausedMs += Date.now() - t; }
      // 1) tri éclair (profondeur 10) : si la position après le coup est nettement perdante, c'est une simple pièce perdue
      const q = await evalPosition(engine, h.after, quick);
      if (forColor(winPct(q.eval), h.color) < 35) { prev = { captured: h.captured, to: h.to }; continue; }
      // 2) vérification sérieuse
      deep++;
      const posAfter = await evalPosition(engine, h.after, ctx);
      if (forColor(winPct(posAfter.eval), h.color) >= 50) {
        const mv = await analyzeMove(engine, { fenBefore: h.before, uci: h.from + h.to + (h.promotion || ''), rating: ratings[h.color], prevMove: prev, ctx });
        if (mv.cls === 'brilliant') picks.push({ ply: i + 1, cls: mv.cls, color: mv.color, san: mv.san, from: mv.from, to: mv.to, fenBefore: mv.fenBefore, fenAfter: mv.fenAfter, comment: mv.comment, evalAfter: mv.evalAfter });
      }
    }
    prev = { captured: h.captured, to: h.to };
  }
  onProgress({ done: hist.length, total: hist.length });
  return { picks, candidates, deep, plies: hist.length, depth, pausedMs };
}
