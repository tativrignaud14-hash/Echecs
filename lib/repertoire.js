// Explorateur d'ouvertures : arbre de TES parties (calculé sur place) + base des maîtres (Lichess).
import { Chess } from '../public/vendor/chess.js';

export const MAX_PLY = 30; // on indexe les 15 premiers coups de chaque partie
export const epdOf = (fen) => fen.split(' ').slice(0, 4).join(' ');

// SAN des coups d'un PGN chess.com (sans en-têtes, commentaires, numéros ni résultat)
export function pgnSans(pgn, max = MAX_PLY) {
  const body = pgn.split(/\r?\n\r?\n/).slice(1).join(' ') || pgn;
  const toks = body.replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\$\d+/g, ' ').split(/\s+/);
  const out = [];
  for (const t of toks) {
    if (!t || /^\d+\.+$/.test(t) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) continue;
    out.push(t.replace(/^\d+\.+/, ''));
    if (out.length >= max) break;
  }
  return out;
}

export class Repertoire {
  constructor() { this.cache = new Map(); this.building = new Map(); }

  // arbre : epd -> Map(uci -> { san, uci, me: {n,w,d,l}, opp: {n,w,d,l}, last })
  // « me » : coups joués par toi dans cette position, « opp » : coups de tes adversaires. Résultats vus de ton côté.
  get(user, summaries, raw) {
    const key = user.toLowerCase();
    const c = this.cache.get(key);
    if (c && c.count === summaries.length) return Promise.resolve(c.tree);
    if (this.building.has(key)) return this.building.get(key);
    const p = this._build(summaries, raw).then((tree) => { this.cache.set(key, { count: summaries.length, tree }); this.building.delete(key); return tree; })
      .catch((e) => { this.building.delete(key); throw e; });
    this.building.set(key, p);
    return p;
  }

  async _build(summaries, raw) {
    const tree = new Map();
    let i = 0;
    for (const s of summaries) {
      if (++i % 60 === 0) await new Promise((ok) => setImmediate(ok)); // on laisse respirer le serveur
      const g = raw.get(s.id); if (!g || !g.pgn) continue;
      if (/\[SetUp "1"\]/.test(g.pgn)) continue; // positions de départ personnalisées
      const res = s.outcome === 'win' ? 'w' : s.outcome === 'draw' ? 'd' : 'l';
      const c = new Chess();
      for (const san of pgnSans(g.pgn)) {
        const epd = epdOf(c.fen()); const turn = c.turn();
        let m; try { m = c.move(san); } catch { break; }
        const uci = m.from + m.to + (m.promotion || '');
        let node = tree.get(epd); if (!node) { node = new Map(); tree.set(epd, node); }
        let e = node.get(uci); if (!e) { e = { san: m.san, uci, me: { n: 0, w: 0, d: 0, l: 0 }, opp: { n: 0, w: 0, d: 0, l: 0 }, last: 0, lastId: null }; node.set(uci, e); }
        const side = turn === s.me ? e.me : e.opp;
        side.n++; side[res]++;
        if (s.end > e.last) { e.last = s.end; e.lastId = s.id; }
      }
    }
    return tree;
  }
}

// Base des maîtres Lichess (parties de joueurs 2200+), avec cache
const masters = new Map();
export async function mastersExplorer(fen) {
  const k = epdOf(fen);
  if (masters.has(k)) return masters.get(k);
  let out = null;
  try {
    const r = await fetch(`https://explorer.lichess.ovh/masters?fen=${encodeURIComponent(fen)}&moves=10&topGames=3`, { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'AnalyseEchecsPerso/1.0' } });
    if (r.ok) {
      const j = await r.json();
      out = {
        total: (j.white || 0) + (j.draws || 0) + (j.black || 0), opening: j.opening || null,
        moves: (j.moves || []).map((m) => ({ uci: m.uci, san: m.san, n: m.white + m.draws + m.black, w: m.white, d: m.draws, b: m.black, rating: m.averageRating })),
        games: (j.topGames || []).map((g) => ({ white: g.white && g.white.name, black: g.black && g.black.name, year: g.year, winner: g.winner, uci: g.uci })),
      };
    } else if (r.status === 429) return { error: 'Base des maîtres momentanément saturée, réessaie dans une minute.' };
  } catch { return { error: 'Base des maîtres injoignable (pas d\'internet ?)' }; }
  if (masters.size > 3000) masters.clear();
  if (out) masters.set(k, out);
  return out || { error: 'Base des maîtres indisponible' };
}
