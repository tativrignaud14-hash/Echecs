// Récupération des parties chess.com via l'API publique (uniquement les parties terminées).
import fs from 'fs';
import path from 'path';
import { summarize } from './chesscom-core.js';

const UA = { 'User-Agent': 'AnalyseEchecsPerso/1.0 (usage personnel)' };
const BASE = process.env.CHESSCOM_BASE || 'https://api.chess.com';

async function getJson(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (r.status === 404) return null;
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (attempt === 2) throw e; await new Promise((ok) => setTimeout(ok, 800)); }
  }
  return null;
}

export class ChessCom {
  constructor(dataDir) { this.dir = path.join(dataDir, 'chesscom'); fs.mkdirSync(this.dir, { recursive: true }); this.mem = new Map(); this.sum = new Map(); }

  async profile(user) {
    const p = await getJson(`${BASE}/pub/player/${encodeURIComponent(user.toLowerCase())}`);
    if (!p) return null;
    return { username: p.username, name: p.name || null, avatar: p.avatar || null, joined: p.joined, country: (p.country || '').split('/').pop(), url: p.url, lastOnline: p.last_online };
  }

  // Toutes les parties terminées depuis la création du compte. Les mois passés sont gardés en cache.
  async games(user, onProgress = () => {}) {
    const u = user.toLowerCase();
    const udir = path.join(this.dir, u.replace(/[^a-z0-9_-]/g, ''));
    fs.mkdirSync(udir, { recursive: true });
    let arch = null, offline = false;
    try { arch = await getJson(`${BASE}/pub/player/${encodeURIComponent(u)}/games/archives`); }
    catch (e) {
      // chess.com injoignable : on se contente des mois déjà enregistrés
      const cached = fs.readdirSync(udir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f));
      if (!cached.length) throw e;
      offline = true;
      arch = { archives: cached.map((f) => `${BASE}/pub/player/${u}/games/${f.slice(0, 4)}/${f.slice(5, 7)}`) };
    }
    if (!arch) return null;
    const months = arch.archives || [];
    const now = new Date();
    const cur = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const all = [];
    let done = 0;
    const work = months.map((url) => async () => {
      const ym = url.split('/').slice(-2).join('/');
      const file = path.join(udir, ym.replace('/', '-') + '.json');
      let games = null;
      const isRecent = !offline && (ym >= cur || !fs.existsSync(file));
      if (!isRecent) { try { games = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {} }
      if (!games) {
        try {
          const j = await getJson(url);
          games = (j && j.games) || [];
          // le mois en cours peut encore changer : on ne fige que les mois terminés
          fs.writeFileSync(file, JSON.stringify(games));
        } catch (e) {
          try { games = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw e; }
        }
      }
      for (const g of games) all.push(g);
      onProgress({ done: ++done, total: months.length });
    });
    // 4 requêtes en parallèle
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
