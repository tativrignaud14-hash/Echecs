// « Insights » façon chess.com Premium : statistiques sur toutes les parties + parties analysées par Stockfish.
import { explainMove, phaseOf, winPct } from './analysis.js';

const NAMES = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
const CLASS_FR = { rapid: 'Rapide', blitz: 'Blitz', bullet: 'Bullet', daily: 'Quotidien' };
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const avg = (arr) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// Horloges du PGN chess.com : {[%clk 0:09:58.3]} après chaque demi-coup
export function parseClocks(pgn) {
  const out = [];
  const re = /\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g; let m;
  while ((m = re.exec(pgn))) out.push(+m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]));
  return out;
}
const baseTime = (tc) => { const b = parseInt(String(tc || '').split('+')[0], 10); return Number.isFinite(b) && !String(tc).includes('/') ? b : null; };

// Famille d'ouverture : « Sicilian Defense Najdorf Variation 6.Bg5 » → « Sicilian Defense »
export function openingFamily(name) {
  if (!name) return 'Inconnue';
  const w = name.replace(/\s+/g, ' ').trim().split(' ');
  const stop = /^(Game|Defense|Opening|Gambit|Attack|System|Variation)$/;
  const out = [];
  for (const x of w) { out.push(x); if (stop.test(x) && out.length >= 2) break; if (out.length >= 3) break; }
  return out.join(' ');
}
const sample = (arr, max) => (arr.length <= max ? arr : arr.filter((_, i) => i % Math.ceil(arr.length / max) === 0 || i === arr.length - 1));
function wdl(list) { const r = { n: list.length, win: 0, draw: 0, loss: 0 }; for (const g of list) r[g.outcome]++; r.winPct = pct(r.win, r.n); return r; }

// Version compacte d'une analyse : juste ce dont les Insights ont besoin (gardée en mémoire par le serveur)
export function compactAnalysis(a, col) {
  const s = a.summary && a.summary[col];
  const moves = [];
  a.moves.forEach((m, i) => {
    if (m.color !== col) return;
    const o = { ph: phaseOf(m.fenBefore), acc: m.acc, cls: m.cls, ply: m.ply };
    if (['blunder', 'mistake', 'miss'].includes(m.cls)) {
      let x = m.explain; if (!x) { try { x = explainMove(m, a.moves[i - 1] || null); } catch { x = {}; } }
      o.tag = x.tag || (m.cls === 'miss' ? 'miss' : 'positional'); o.piece = x.piece || null; o.missed = x.missed || null;
    }
    moves.push(o);
  });
  // chances de gain (de ton côté) au fil de la partie : pour savoir si tu as été gagnant ou perdant
  let maxWp = 50, minWp = 50;
  for (const m of a.moves) { if (!m.evalAfter) continue; const w = winPct(m.evalAfter); const mine = col === 'w' ? w : 100 - w; if (mine > maxWp) maxWp = mine; if (mine < minWp) minWp = mine; }
  return { depth: a.depth || 0, acc: s && s.accuracy != null ? s.accuracy : null, moves, maxWp: Math.round(maxWp), minWp: Math.round(minWp) };
}

// limit : nombre de dernières parties sur lesquelles TOUT est calculé (0 = toutes)
export function computeInsights({ user, summaries, raw, analyses, limit = 0 }) {
  const G = limit > 0 ? summaries.slice(0, limit) : summaries; // du plus récent au plus ancien
  const N = G.length;
  // seuils adaptés à la taille de l'échantillon (12 parties pour une ouverture sur 2 500, 3 sur 50…)
  const need = (max, frac, min = 3) => Math.max(min, Math.min(max, Math.round(N * frac)));
  const out = { user, total: G.length, all: summaries.length, limit: limit > 0 ? limit : 0, from: N ? G[N - 1].end : null, to: N ? G[0].end : null };
  out.min = { opening: need(12, 0.05), hour: need(25, 0.05, 4), opp: need(15, 0.06, 4), tilt: need(15, 0.05, 4), color: need(20, 0.08, 4) };
  out.overall = wdl(G);
  out.byColor = { w: wdl(G.filter((g) => g.me === 'w')), b: wdl(G.filter((g) => g.me === 'b')) };
  out.byClass = Object.keys(CLASS_FR).map((k) => ({ k, fr: CLASS_FR[k], ...wdl(G.filter((g) => g.timeClass === k)) })).filter((x) => x.n);

  // classement actuel / meilleur par cadence
  for (const c of out.byClass) {
    const l = G.filter((g) => g.timeClass === c.k); const rt = (g) => (g.me === 'w' ? g.white.rating : g.black.rating);
    c.current = rt(l[0]); c.best = Math.max(...l.map(rt));
    c.series = sample(l.map((g) => ({ end: g.end, r: rt(g) })).reverse(), 300);
    const last100 = l.slice(0, 100); c.trendN = last100.length; c.trend = last100.length >= 3 ? rt(last100[0]) - rt(last100[last100.length - 1]) : null;
  }

  // ouvertures par couleur
  out.openings = {};
  for (const col of ['w', 'b']) {
    const fam = new Map();
    for (const g of G.filter((x) => x.me === col)) {
      const k = openingFamily(g.opening);
      if (!fam.has(k)) fam.set(k, []);
      fam.get(k).push(g);
    }
    out.openings[col] = [...fam.entries()].map(([name, l]) => {
      const accs = l.map((g) => analyses[g.id] && analyses[g.id].c && analyses[g.id].c.acc).filter((x) => x != null);
      const variants = new Map(); for (const g of l) variants.set(g.opening, (variants.get(g.opening) || 0) + 1);
      return { name, ...wdl(l), acc: r1(avg(accs)), nAcc: accs.length, top: [...variants.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v, n]) => ({ v, n })) };
    }).sort((a, b) => b.n - a.n).slice(0, 12);
  }

  // résultats : comment tu gagnes / perds
  const by = (list) => { const m = {}; for (const g of list) m[g.reason] = (m[g.reason] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([reason, n]) => ({ reason, n, pct: pct(n, list.length) })); };
  const wins = G.filter((g) => g.outcome === 'win'), losses = G.filter((g) => g.outcome === 'loss');
  out.results = { wins: by(wins), losses: by(losses), draws: by(G.filter((g) => g.outcome === 'draw')), avgMovesWin: Math.round(avg(wins.map((g) => g.moves)) || 0), avgMovesLoss: Math.round(avg(losses.map((g) => g.moves)) || 0) };

  // contre plus fort / plus faible
  const buckets = [[-1e9, -100, 'beaucoup plus faible (−100 et moins)'], [-100, -25, 'plus faible (−25 à −100)'], [-25, 25, 'même niveau (±25)'], [25, 100, 'plus fort (+25 à +100)'], [100, 1e9, 'beaucoup plus fort (+100 et plus)']];
  // chess.com donne le classement APRÈS la partie : on reconstitue celui d'avant
  const prevMine = {}, diffOf = new Map();
  for (const g of [...G].reverse()) {
    const mine = g.me === 'w' ? g.white.rating : g.black.rating, theirs = g.me === 'w' ? g.black.rating : g.white.rating;
    const pre = prevMine[g.timeClass] ?? mine;
    const delta = Math.max(-40, Math.min(40, mine - pre));
    diffOf.set(g.id, (theirs + delta) - pre);
    prevMine[g.timeClass] = mine;
  }
  out.vsOpp = buckets.map(([lo, hi, label]) => {
    const l = G.filter((g) => { const d = diffOf.get(g.id); return d >= lo && d < hi; });
    return { label, ...wdl(l) };
  });

  // horaires
  const hours = Array.from({ length: 24 }, () => []), days = Array.from({ length: 7 }, () => []);
  for (const g of G) { const d = new Date(g.end * 1000); hours[d.getHours()].push(g); days[d.getDay()].push(g); }
  out.hours = hours.map((l, h) => ({ h, ...wdl(l) }));
  out.days = days.map((l, i) => ({ day: DAYS[i], ...wdl(l) }));

  // séries et « tilt »
  let cur = 0, curType = null, bestWin = 0, worstLoss = 0;
  const chrono = [...G].reverse();
  for (const g of chrono) {
    if (g.outcome === curType) cur++; else { cur = 1; curType = g.outcome; }
    if (curType === 'win') bestWin = Math.max(bestWin, cur); if (curType === 'loss') worstLoss = Math.max(worstLoss, cur);
  }
  const after2Loss = [];
  for (let i = 2; i < chrono.length; i++) if (chrono[i - 1].outcome === 'loss' && chrono[i - 2].outcome === 'loss') after2Loss.push(chrono[i]);
  const afterWin = []; for (let i = 1; i < chrono.length; i++) if (chrono[i - 1].outcome === 'win') afterWin.push(chrono[i]);
  out.streaks = { bestWin, worstLoss, after2Loss: wdl(after2Loss), afterWin: wdl(afterWin) };

  // gestion du temps (horloges)
  const timed = G.filter((g) => g.timeClass !== 'daily' && raw.get(g.id));
  let lostOnTime = 0, lossesTimed = 0, fastLoss = 0, troubleGames = 0, usedFrac = [], perMove = { ouverture: [], milieu: [], finale: [] };
  for (const g of timed) {
    const r = raw.get(g.id); const clk = parseClocks(r.pgn); const base = baseTime(g.timeControl);
    if (!base || clk.length < 4) continue;
    const inc = parseInt(String(g.timeControl).split('+')[1] || '0', 10);
    const mine = clk.filter((_, i) => (i % 2 === 0) === (g.me === 'w'));
    const lastLeft = mine[mine.length - 1];
    usedFrac.push(1 - lastLeft / base);
    if (mine.some((t) => t < Math.max(15, base * 0.1))) troubleGames++;
    if (g.outcome === 'loss') { lossesTimed++; if (g.reason === 'Temps écoulé') lostOnTime++; if (lastLeft > base * 0.5) fastLoss++; }
    // temps par coup selon la phase (approximation : 12 premiers coups / milieu / fin)
    for (let k = 1; k < mine.length; k++) { const spent = mine[k - 1] - mine[k] + inc; const n = k + 1; (n <= 12 ? perMove.ouverture : n <= 30 ? perMove.milieu : perMove.finale).push(Math.max(0, spent)); }
  }
  out.time = {
    games: timed.length, lostOnTimePct: pct(lostOnTime, lossesTimed), lostOnTime, troublePct: pct(troubleGames, timed.length),
    fastLossPct: pct(fastLoss, lossesTimed), avgUsedPct: usedFrac.length ? Math.round(100 * avg(usedFrac)) : null,
    perMove: { ouverture: r1(avg(perMove.ouverture)), milieu: r1(avg(perMove.milieu)), finale: r1(avg(perMove.finale)) },
  };

  // ---- parties analysées par Stockfish ----
  const A = { n: 0, acc: [], phases: { ouverture: [], milieu: [], finale: [] }, counts: { blunder: 0, mistake: 0, inaccuracy: 0, miss: 0, brilliant: 0, great: 0 },
    errPhase: { ouverture: 0, milieu: 0, finale: 0 }, tags: {}, pieces: {}, missed: { mate: 0, free: 0 }, troubleBlunders: 0, blunders: 0, accByColor: { w: [], b: [] },
    winning: 0, converted: 0, thrown: [], losingPos: 0, saved: 0, series: [] };
  // les parties de la période choisie qui ont été analysées par Stockfish
  const recentA = G.filter((g) => analyses[g.id] && analyses[g.id].c);
  A.from = recentA.length ? recentA[recentA.length - 1].end : null; A.to = recentA.length ? recentA[0].end : null;
  A.deep = 0; A.accSeq = []; A.byDepth = {};
  for (const g of recentA) {
    const a = analyses[g.id].c;
    const col = g.me; A.n++;
    if (a.depth >= 22) A.deep++;
    A.byDepth[a.depth || 0] = (A.byDepth[a.depth || 0] || 0) + 1;
    if (a.maxWp != null) {
      if (a.maxWp >= 85) { A.winning++; if (g.outcome === 'win') A.converted++; else A.thrown.push({ id: g.id, opp: g.me === 'w' ? g.black.name : g.white.name, end: g.end, outcome: g.outcome }); }
      if (a.minWp <= 15) { A.losingPos++; if (g.outcome !== 'loss') A.saved++; }
    }
    A.series.push({ end: g.end, acc: a.acc });
    if (a.acc != null) { A.acc.push(a.acc); A.accByColor[col].push(a.acc); A.accSeq.push(a.acc); }
    let clk = null; const base = baseTime(g.timeControl);
    for (const m of a.moves) {
      if (m.acc != null) A.phases[m.ph].push(m.acc);
      if (A.counts[m.cls] !== undefined) A.counts[m.cls]++;
      if (m.tag) {
        A.errPhase[m.ph]++;
        A.tags[m.tag] = (A.tags[m.tag] || 0) + 1;
        if (m.piece && (m.tag === 'hanging' || m.tag === 'material')) A.pieces[m.piece] = (A.pieces[m.piece] || 0) + 1;
        if (m.missed && A.missed[m.missed] !== undefined) A.missed[m.missed]++;
        if (m.cls === 'blunder') {
          A.blunders++;
          if (!clk) { const r = raw.get(g.id); clk = r ? parseClocks(r.pgn) : []; }
          const left = clk[m.ply - 1]; if (base && left != null && left < Math.max(20, base * 0.1)) A.troubleBlunders++;
        }
      }
    }
  }
  // tendance : tes 10 dernières parties analysées comparées aux précédentes
  const last10 = A.accSeq.slice(0, 10), before = A.accSeq.slice(10);
  const trend = last10.length >= 5 && before.length >= 5 ? r1(avg(last10) - avg(before)) : null;
  out.analyzed = {
    n: A.n, from: A.from, to: A.to, deep: A.deep, byDepth: A.byDepth,
    // conversion : parties où tu as été nettement gagnant (≥ 85 % de chances) et que tu as gagnées ; retournements : parties perdues (≤ 15 %) que tu as sauvées
    conv: { winning: A.winning, converted: A.converted, pct: pct(A.converted, A.winning), thrown: A.thrown.slice(0, 8), losing: A.losingPos, saved: A.saved, savedPct: pct(A.saved, A.losingPos) },
    accSeries: A.series.filter((x) => x.acc != null).reverse(), acc10: r1(avg(last10)), trend, totalAnalyzed: Object.keys(analyses).length,
    acc: r1(avg(A.acc)), accW: r1(avg(A.accByColor.w)), accB: r1(avg(A.accByColor.b)),
    phases: { ouverture: r1(avg(A.phases.ouverture)), milieu: r1(avg(A.phases.milieu)), finale: r1(avg(A.phases.finale)) },
    perGame: A.n ? Object.fromEntries(Object.entries(A.counts).map(([k, v]) => [k, r1(v / A.n)])) : {},
    errPhase: A.errPhase, tags: A.tags, pieces: A.pieces, missed: A.missed, troubleBlunderPct: pct(A.troubleBlunders, A.blunders),
  };

  out.advice = advice(out);
  return out;
}

// ---- forces, faiblesses et points à travailler ----
function advice(I) {
  const strengths = [], weaknesses = [], work = [];
  const o = I.overall;
  // couleur
  const dw = (I.byColor.w.winPct || 0) - (I.byColor.b.winPct || 0);
  const M = I.min;
  if (Math.abs(dw) >= 6 && I.byColor.w.n >= M.color && I.byColor.b.n >= M.color) {
    const good = dw > 0 ? 'Blancs' : 'Noirs', bad = dw > 0 ? 'Noirs' : 'Blancs';
    strengths.push({ t: `Plus à l'aise avec les ${good}`, d: `${Math.max(I.byColor.w.winPct, I.byColor.b.winPct)} % de victoires, contre ${Math.min(I.byColor.w.winPct, I.byColor.b.winPct)} % avec les ${bad}.` });
  }
  // ouvertures
  for (const col of ['w', 'b']) {
    const side = col === 'w' ? 'les Blancs' : 'les Noirs';
    const lab = (x) => `${x.name} (avec ${side})`;
    const base = I.byColor[col].winPct || 0;
    const ok = I.openings[col].filter((x) => x.n >= M.opening);
    const best = ok.filter((x) => x.winPct >= base + 8).sort((a, b) => b.winPct - a.winPct)[0];
    const worst = ok.filter((x) => x.winPct <= base - 8).sort((a, b) => a.winPct - b.winPct)[0];
    if (best) strengths.push({ t: lab(best), d: `${best.winPct} % de victoires sur ${best.n} parties (ta moyenne avec ${side} : ${base} %).` });
    if (worst) { weaknesses.push({ t: lab(worst), d: `Seulement ${worst.winPct} % de victoires sur ${worst.n} parties (ta moyenne : ${base} %).` }); work.push({ t: `Revoir : ${lab(worst)}`, d: `Analyse 3 ou 4 de tes défaites dans cette ouverture et apprends les 6 à 8 premiers coups principaux et leurs idées.` }); }
  }
  // temps
  const T = I.time;
  if (T.lostOnTimePct != null && T.lostOnTimePct >= 12) { weaknesses.push({ t: 'Défaites au temps', d: `${T.lostOnTimePct} % de tes défaites viennent du temps écoulé (${T.lostOnTime} parties).` }); work.push({ t: 'Mieux gérer ta pendule', d: `Joue plus vite les coups simples (développement, reprises) et garde au moins 20 % de ton temps pour la fin de partie.` }); }
  if (T.fastLossPct != null && T.fastLossPct >= 45) { weaknesses.push({ t: 'Tu joues trop vite', d: `Dans ${T.fastLossPct} % de tes défaites, il te restait plus de la moitié de ton temps.` }); work.push({ t: 'Prendre le temps de vérifier', d: 'Avant chaque coup, 5 secondes de vérification : quelles pièces sont attaquées ? Quelles menaces a mon adversaire (échecs, prises, attaques) ?' }); }
  // parties quittées
  const quit = I.results.losses.find((x) => x.reason === 'Partie quittée');
  if (quit && quit.pct >= 12) { weaknesses.push({ t: 'Parties quittées', d: `${quit.n} défaites (${quit.pct} % de tes défaites) parce que tu as quitté la partie ou perdu la connexion.` }); work.push({ t: 'Aller au bout des parties', d: 'À ton niveau, beaucoup de parties « perdues » se retournent : l\'adversaire fait souvent une gaffe. Joue jusqu\'au bout (ou abandonne proprement) plutôt que de quitter.' }); }
  // adversaires
  const strong = I.vsOpp[4], weak = I.vsOpp[0];
  if (strong.n >= M.opp && strong.winPct >= 35) strengths.push({ t: 'Tu tiens tête aux plus forts', d: `${strong.winPct} % de victoires contre des joueurs classés 100 points de plus que toi (${strong.n} parties).` });
  if (weak.n >= M.opp && weak.winPct < 60) weaknesses.push({ t: 'Contre les joueurs plus faibles', d: `Seulement ${weak.winPct} % de victoires contre des joueurs à 100 points de moins (${weak.n} parties) : attention au relâchement.` });
  // tilt
  const s = I.streaks;
  if (s.after2Loss.n >= M.tilt && o.winPct - s.after2Loss.winPct >= 8) { weaknesses.push({ t: 'Le « tilt »', d: `Après 2 défaites d'affilée, tu ne gagnes plus que ${s.after2Loss.winPct} % (au lieu de ${o.winPct} %).` }); work.push({ t: 'Faire une pause après 2 défaites', d: 'Après deux défaites de suite, arrête 15 minutes ou fais des problèmes au lieu d\'enchaîner les parties.' }); }
  // horaire
  const hrs = I.hours.filter((h) => h.n >= M.hour);
  if (hrs.length >= 3) {
    const b = [...hrs].sort((a, b) => b.winPct - a.winPct)[0], w = [...hrs].sort((a, b) => a.winPct - b.winPct)[0];
    if (b.winPct - w.winPct >= 12) { strengths.push({ t: `Ton meilleur créneau : ${b.h} h – ${b.h + 1} h`, d: `${b.winPct} % de victoires (${b.n} parties).` }); weaknesses.push({ t: `Ton pire créneau : ${w.h} h – ${w.h + 1} h`, d: `${w.winPct} % de victoires (${w.n} parties).` }); }
  }
  // analyses Stockfish
  const A = I.analyzed;
  if (A.n >= Math.min(5, I.total)) {
    const ph = Object.entries(A.phases).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
    if (ph.length >= 2 && ph[0][1] - ph[ph.length - 1][1] >= 4) {
      const label = { ouverture: "l'ouverture", milieu: 'le milieu de partie', finale: 'la finale' };
      strengths.push({ t: `Ton point fort : ${label[ph[0][0]]}`, d: `Précision de ${ph[0][1]} % dans cette phase.` });
      weaknesses.push({ t: `Ton point faible : ${label[ph[ph.length - 1][0]]}`, d: `Précision de ${ph[ph.length - 1][1]} % seulement.` });
      const tips = { ouverture: 'Apprends les idées de 2 ouvertures (une avec les Blancs, une avec les Noirs) : développer, roquer, contrôler le centre.', milieu: 'Fais 15 minutes de tactiques par jour (problèmes de chess.com ou Lichess) pour repérer prises, fourchettes et clouages.', finale: 'Travaille les finales de base : roi + pion, tour + pions, et l\'activation du roi.' };
      work.push({ t: `Travailler ${label[ph[ph.length - 1][0]]}`, d: tips[ph[ph.length - 1][0]] });
    }
    const totalErr = Object.values(A.tags).reduce((a, b) => a + b, 0) || 1;
    const hang = (A.tags.hanging || 0) + (A.tags.material || 0);
    if (hang / totalErr >= 0.25) {
      const pc = Object.entries(A.pieces).sort((a, b) => b[1] - a[1])[0];
      weaknesses.push({ t: 'Pièces laissées en prise', d: `${Math.round(100 * hang / totalErr)} % de tes erreurs graves laissent du matériel gratuit${pc ? ` (surtout ${NAMES[pc[0]] === 'dame' ? 'la' : 'le'} ${NAMES[pc[0]]})` : ''}.` });
      work.push({ t: 'Vérifier ce qui est attaqué', d: 'Avant de jouer, regarde chaque pièce adverse et demande-toi ce qu\'elle attaque. Exercice : problèmes « pièce en prise » / « Hanging pieces ».' });
    }
    if ((A.tags.fork || 0) / totalErr >= 0.12) { weaknesses.push({ t: 'Fourchettes et doubles attaques', d: `${A.tags.fork} erreurs où l'adversaire attaquait deux pièces à la fois.` }); work.push({ t: 'Anticiper les fourchettes', d: 'Repère les cases d\'où un cavalier ou la dame adverse attaquerait deux de tes pièces (surtout roi + dame/tour).' }); }
    if ((A.tags.mate || 0) >= 2) weaknesses.push({ t: 'Mats encaissés', d: `${A.tags.mate} fois tu as laissé un mat à l'adversaire dans tes parties analysées.` });
    if (A.missed.mate + A.missed.free >= 3) { weaknesses.push({ t: 'Occasions manquées', d: `${A.missed.mate} mat${A.missed.mate > 1 ? 's' : ''} et ${A.missed.free} pièce${A.missed.free > 1 ? 's' : ''} gratuite${A.missed.free > 1 ? 's' : ''} non vus.` }); work.push({ t: 'Chercher d\'abord les coups forcés', d: 'À chaque coup, passe en revue tes échecs, tes prises et tes menaces (dans cet ordre) avant de jouer un coup « normal ».' }); }
    if (A.troubleBlunderPct != null && A.troubleBlunderPct >= 30) weaknesses.push({ t: 'Gaffes en zeitnot', d: `${A.troubleBlunderPct} % de tes gaffes arrivent quand il te reste très peu de temps.` });
    const C = A.conv;
    if (C.winning >= Math.min(5, Math.max(2, Math.round(A.n / 10))) && C.pct != null && C.pct < 70) { weaknesses.push({ t: 'Parties gagnantes qui t\'échappent', d: `Tu as été nettement gagnant dans ${C.winning} parties, mais tu n'en as gagné que ${C.converted} (${C.pct} %).` }); work.push({ t: 'Convertir ton avantage', d: 'Quand tu es gagnant : échange les pièces (pas les pions), mets ton roi à l\'abri, et avant chaque coup demande-toi ce que menace l\'adversaire. Pas besoin de chercher un coup brillant, juste des coups sûrs.' }); }
    else if (C.winning >= 5 && C.pct >= 85) strengths.push({ t: 'Tu sais conclure', d: `${C.pct} % des parties où tu étais nettement gagnant se terminent par une victoire (${C.converted}/${C.winning}).` });
    if (C.losing >= 5 && C.savedPct >= 30) strengths.push({ t: 'Tu ne lâches rien', d: `Tu as sauvé ${C.saved} parties sur ${C.losing} où tu étais nettement perdant (${C.savedPct} %).` });
    if (A.trend != null && A.trend >= 3) strengths.push({ t: 'Tu progresses', d: `${A.acc10} % de précision sur tes 10 dernières parties, soit ${A.trend} points de mieux qu'avant.` });
    if (A.trend != null && A.trend <= -3) { weaknesses.push({ t: 'Précision en baisse ces derniers temps', d: `${A.acc10} % sur tes 10 dernières parties, ${-A.trend} points de moins qu'avant.` }); work.push({ t: 'Ralentir et vérifier', d: 'Tes dernières parties sont moins précises : joue moins de parties d\'affilée et revois les gaffes de tes 10 dernières parties (bouton Synchroniser puis ouvre-les).' }); }
    if (A.acc >= 80) strengths.push({ t: 'Bonne précision globale', d: `${A.acc} % de précision moyenne sur ${A.n} parties analysées.` });
  } else {
    work.push({ t: 'Analyser ces parties', d: 'Lance l\'analyse de cette période (bouton dans « Précision et erreurs ») pour obtenir ta précision par phase et tes types d\'erreurs.' });
  }
  if (!strengths.length) strengths.push({ t: 'Régularité', d: `${o.n} parties jouées : ${o.winPct} % de victoires au total.` });
  return { strengths: strengths.slice(0, 6), weaknesses: weaknesses.slice(0, 6), work: work.slice(0, 6) };
}
