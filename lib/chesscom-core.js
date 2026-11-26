// Partie commune (Mac et téléphone) : résumé d'une partie chess.com.
const RESULTS = {
  win: 'Victoire', checkmated: 'Échec et mat', resigned: 'Abandon', timeout: 'Temps écoulé', abandoned: 'Partie quittée',
  agreed: 'Nulle par accord', repetition: 'Répétition', stalemate: 'Pat', insufficient: 'Matériel insuffisant',
  '50move': 'Règle des 50 coups', timevsinsufficient: 'Temps écoulé vs matériel insuffisant', kingofthehill: 'Roi au centre',
  threecheck: 'Trois échecs', bughousepartnerlose: 'Partenaire battu', aborted: 'Partie annulée',
};

export function ecoName(url) {
  if (!url) return null;
  const slug = decodeURIComponent(url.split('/').pop() || '');
  // "Queens-Gambit-Declined-Marshall-Defense-3...dxc4" -> on garde la partie avant les coups
  const words = slug.split('-');
  const out = [];
  for (const w of words) { if (/^\d/.test(w)) break; out.push(w); }
  const fix = { Queens: "Queen's", Kings: "King's", Lopez: 'López', Petrovs: "Petrov's", Bishops: "Bishop's", Alekhines: "Alekhine's", Owens: "Owen's", Birds: "Bird's", Larsens: "Larsen's", Mieses: 'Mieses', Caro: 'Caro', Ruy: 'Ruy' };
  let txt = out.map((w) => fix[w] || w).join(' ').replace(/\bVan t Kruijs\b/, "Van 't Kruijs").replace(/\bCaro Kann\b/, 'Caro-Kann').replace(/\bNimzo Larsen\b/, 'Nimzo-Larsen').replace(/\bNimzo Indian\b/, 'Nimzo-Indian');
  return txt || null;
}

export function summarize(g, user) {
  const id = (g.url || '').split('/').filter(Boolean).pop() || g.uuid;
  const me = g.white.username.toLowerCase() === user.toLowerCase() ? 'w' : 'b';
  const mine = me === 'w' ? g.white : g.black;
  const theirs = me === 'w' ? g.black : g.white;
  const outcome = mine.result === 'win' ? 'win' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(mine.result) ? 'draw' : 'loss';
  const plies = (g.pgn.split('\n\n')[1] || '').replace(/\{[^}]*\}/g, '').replace(/\d+\.(\.\.)?/g, '').trim().split(/\s+/).filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).length;
  const reason = outcome === 'win' ? RESULTS[theirs.result] || theirs.result : RESULTS[mine.result] || mine.result;
  return {
    id, url: g.url, end: g.end_time, timeClass: g.time_class, timeControl: g.time_control, rated: g.rated,
    white: { name: g.white.username, rating: g.white.rating, result: g.white.result },
    black: { name: g.black.username, rating: g.black.rating, result: g.black.result },
    me, outcome, reason, moves: Math.ceil(plies / 2), fen: g.fen, opening: ecoName(g.eco),
    accuracies: g.accuracies || null,
  };
}

