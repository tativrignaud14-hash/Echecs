// Parties chess.com récupérées directement par le téléphone (API publique), mois passés gardés dans le téléphone.
import { summarize } from '../../lib/chesscom-core.js';
import { kv } from './store-web.js';

const BASE = 'https://api.chess.com';
async function getJson(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (r.status === 404) return null;
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (attempt === 2) throw e; await new Promise((ok) => setTimeout(ok, 800)); }
  }
  return null;
}

export class ChessComWeb {
  constructor() { this.mem = new Map(); this.sum = new Map(); }
  async profile(user) {
    const p = await getJson(`${BASE}/pub/player/${encodeURIComponent(user.toLowerCase())}`);
    if (!p) return null;
    return { username: p.username, name: p.name || null, avatar: p.avatar || null, joined: p.joined, country: (p.country || '').split('/').pop(), url: p.url, lastOnline: p.last_online };
  }
  async games(user, onProgress = () => {}) {
    const u = user.toLowerCase();
    const pre = `cc:${u}:`;
    let arch = null, offline = false;
    try { arch = await getJson(`${BASE}/pub/player/${encodeURIComponent(u)}/games/archives`); }
    catch (e) {
      const cached = (await kv.keys()).filter((k) => String(k).startsWith(pre)).map((k) => k.slice(pre.length));
      if (!cached.length) throw e;
      offline = true;
      arch = { archives: cached.map((ym) => `${BASE}/pub/player/${u}/games/${ym.replace('-', '/')}`) };
    }
    if (!arch) return null;
    const months = arch.archives || [];
    const now = new Date();
    const cur = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const all = []; let done = 0;
    const work = months.map((url) => async () => {
      const ym = url.split('/').slice(-2).join('/');
      const key = pre + ym.replace('/', '-');
      let games = null;
      const cachedGames = await kv.get(key);
      if (offline || (ym < cur && cachedGames)) games = cachedGames;
      if (!games) {
        try { const j = await getJson(url); games = (j && j.games) || []; await kv.set(key, games); }
        catch (e) { if (cachedGames) games = cachedGames; else throw e; }
      }
      for (const g of games) all.push(g);
      onProgress({ done: ++done, total: months.length });
    });
    const runners = Array.from({ length: 4 }, async () => { while (work.length) await work.shift()(); });
    await Promise.all(runners);
    const finished = all.filter((g) => g.pgn && g.end_time && g.rules === 'chess' && !/\[Result "\*"\]/.test(g.pgn));
    finished.sort((a, b) => b.end_time - a.end_time);
    this.mem.set(u, new Map(finished.map((g) => [(g.url || '').split('/').filter(Boolean).pop() || g.uuid, g])));
    const sums = finished.map((g) => summarize(g, u));
    this.sum.set(u, sums);
    return sums;
  }
  game(user, id) { const m = this.mem.get(user.toLowerCase()); return m ? m.get(String(id)) || null : null; }
}
