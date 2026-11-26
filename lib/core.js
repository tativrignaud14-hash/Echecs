// Cœur de l'appli, commun au Mac (serveur Node) et au téléphone (tout dans le navigateur).
// Il ne touche ni au disque ni au réseau directement : on lui donne un « store » (stockage),
// un moteur Stockfish et un client chess.com.
import { analyzeGame, analyzeMove, openingOf, explainMove, comment, eloEstimate, reclassify, resummarize, scanBrilliants } from './analysis.js';
import { computeInsights, compactAnalysis } from './insights.js';
import { Repertoire, mastersExplorer, epdOf } from './repertoire.js';
import { Chess } from '../public/vendor/chess.js';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const yieldNow = () => new Promise((ok) => setTimeout(ok, 0));
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, ko) => setTimeout(() => ko(new Error(what + ' : pas de réponse')), ms))]);
export const safeId = (id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
const DAY = 86400000;
const SR_STEPS = [1, 3, 7, 21, 60]; // jours avant de revoir un exercice réussi
const LABEL = { sync: 'Synchronisation', recent: 'Analyse des dernières parties', full: 'Analyse complète', scan: 'Chasse aux coups brillants' };

// store : { getJSON(key), setJSON(key, value), readAnalysis(id), writeAnalysis(id, a), listAnalyses() } (toutes async)
// opts : { engine, cc, online, depth (analyse ouverte à la main), syncDepth, platform: 'mac' | 'web', log }
export async function createCore({ store, engine, cc, online = true, depth: DEPTH = 22, syncDepth = DEPTH, platform = 'mac', log = console }) {
  // ---------- réglages (gardés en mémoire, enregistrés à chaque changement) ----------
  let settings = (await store.getJSON('settings')) || {};
  const readSettings = () => settings;
  const writeSettings = (s) => { settings = s; store.setJSON('settings', s).catch(() => {}); };
  const debounce = (key, get, ms) => { let t = null; return () => { clearTimeout(t); t = setTimeout(() => store.setJSON(key, get()).catch((e) => log.error('Enregistrement ' + key + ' :', e.message)), ms); }; };

  // recalcule les explications (les analyses anciennes profitent des améliorations)
  function withExplain(a) {
    if (!a || !a.moves) return a;
    a.moves.forEach((m, i) => { try { m.explain = explainMove(m, a.moves[i - 1] || null); m.comment = comment(m); } catch {} });
    for (const col of ['w', 'b']) {
      const p = col === 'w' ? a.white : a.black; const s = a.summary && a.summary[col];
      if (s && s.accuracy != null) s.elo = eloEstimate(s.accuracy, p && p.rating, a.moves.filter((m) => m.color === col).length);
    }
    return a;
  }
  const forget = (id) => { insCache.delete(id + 'w'); insCache.delete(id + 'b'); trainCache.delete(id); };
  async function readAnalysis(id) {
    const a = await store.readAnalysis(id); if (!a) return null;
    // les analyses faites avec d'anciennes règles sont remises à niveau (et réenregistrées)
    if (reclassify(a)) { try { await store.writeAnalysis(id, a); index[id] = indexEntry(a); saveIndex(); forget(id); } catch {} }
    return withExplain(a);
  }

  // ---------- index des analyses (précisions + coups remarquables) ----------
  function indexEntry(a) {
    const W = a.white || {}, B = a.black || {};
    return {
      w: a.summary.w.accuracy, b: a.summary.b.accuracy, depth: a.depth, end: a.end, timeClass: a.timeClass, result: a.headers && a.headers.Result,
      white: { name: W.username || W.name, rating: W.rating }, black: { name: B.username || B.name, rating: B.rating }, url: a.url,
      opening: a.opening && a.opening.name,
      picks: a.moves.filter((m) => m.cls === 'brilliant' || m.cls === 'great').map((m) => ({
        ply: m.ply, cls: m.cls, color: m.color, san: m.san, from: m.from, to: m.to, fenBefore: m.fenBefore, fenAfter: m.fenAfter, comment: m.comment, evalAfter: m.evalAfter,
      })),
    };
  }
  let index = (await store.getJSON('index')) || {};
  const saveIndex = debounce('index', () => index, 500);
  {
    let changed = false;
    for (const id of await store.listAnalyses()) {
      if (index[id]) continue;
      try { const a = await store.readAnalysis(id); if (a) { index[id] = indexEntry(a); changed = true; } } catch {}
    }
    if (changed) await store.setJSON('index', index);
  }
  const hasAnalysis = (id) => !!index[id] && !index[id].failed;

  // résumé compact de chaque analyse pour les Insights (gardé en mémoire, refait quand l'analyse change)
  const insCache = new Map();
  async function insightsData(id, col) {
    const k = id + col;
    if (insCache.has(k)) return insCache.get(k);
    let c = null;
    try { const a = await store.readAnalysis(id); if (a) { reclassify(a); c = compactAnalysis(a, col); } } catch {}
    insCache.set(k, c);
    return c;
  }
  async function saveAnalysis(id, g, a) {
    forget(id);
    a.id = id; a.url = g.url; a.white = g.white; a.black = g.black; a.timeClass = g.time_class; a.end = g.end_time;
    await store.writeAnalysis(id, a);
    index[id] = indexEntry(a); saveIndex();
    return a;
  }

  // ---------- mise à niveau des anciennes analyses (nouvelles règles de classement) ----------
  async function migrateAnalyses() {
    let n = 0;
    for (const id of Object.keys(index)) {
      if (index[id].failed) continue;
      try {
        const a = await store.readAnalysis(id);
        if (a && reclassify(a)) { await store.writeAnalysis(id, a); index[id] = indexEntry(a); forget(id); n++; }
      } catch {}
      if (n && n % 25 === 0) await yieldNow();
    }
    if (n) { saveIndex(); log.log(`${n} analyse(s) mise(s) à jour avec les règles de classement actuelles`); }
  }

  // ---------- entraînement : tes erreurs deviennent des exercices ----------
  let training = (await store.getJSON('training')) || {};
  const saveTraining = debounce('training', () => training, 300);
  const trainCache = new Map();
  async function trainItems(id, col) {
    if (trainCache.has(id)) return trainCache.get(id);
    const items = [];
    try {
      const a = await store.readAnalysis(id); if (!a) throw new Error('absente');
      reclassify(a);
      const opp = col === 'w' ? a.black : a.white;
      a.moves.forEach((m, i) => {
        if (m.color !== col || !['blunder', 'mistake', 'miss'].includes(m.cls) || !m.best || m.best.uci.slice(0, 4) === m.uci.slice(0, 4)) return;
        let x = {}; try { x = explainMove(m, a.moves[i - 1] || null) || {}; } catch {}
        items.push({
          key: id + ':' + m.ply, id, ply: m.ply, cls: m.cls, fen: m.fenBefore, color: col, loss: m.loss, depth: a.depth || 0,
          played: { san: m.san, uci: m.uci }, best: { san: m.best.san, uci: m.best.uci, line: (m.best.line || []).slice(0, 6) },
          why: x.best || '', bad: x.played || '', tag: x.tag || (m.cls === 'miss' ? 'miss' : 'positional'), phase: x.phase || null,
          end: a.end, opp: opp ? (opp.username || opp.name) : '', oppRating: opp && opp.rating, timeClass: a.timeClass,
        });
      });
    } catch {}
    trainCache.set(id, items);
    return items;
  }

  // ---------- chasse rapide aux coups brillants (résultats par partie) ----------
  let scan = (await store.getJSON('scan')) || {};
  // les coups brillants trouvés avant l'amélioration des explications sont repassés en revue
  for (const [id, e] of Object.entries(scan)) if ((e.picks || []).some((p) => !/Ce coup sacrifie/.test(p.comment || ''))) delete scan[id];
  const saveScan = debounce('scan', () => scan, 500);

  // ---------- vérification des coups brillants en profondeur maximale ----------
  // Les coups brillants trouvés vite (chasse en profondeur 16, synchronisation en 18…) sont revérifiés un par un,
  // en tâche de fond indépendante, à la profondeur maximale (22 sur le Mac). Un faux brillant est retiré.
  let verify = (await store.getJSON('verify')) || {};
  const saveVerify = debounce('verify', () => verify, 400);
  const V = { current: null, done: 0, rejected: 0, times: [] };
  const vkey = (id, ply) => id + ':' + ply;
  function pendingBrilliants(user) {
    const me = (user || '').toLowerCase(); const out = [];
    for (const [id, e] of Object.entries(index)) {
      if (e.failed || (e.depth || 0) >= DEPTH) continue;
      const col = (e.white.name || '').toLowerCase() === me ? 'w' : (e.black.name || '').toLowerCase() === me ? 'b' : null;
      for (const pk of e.picks) if (pk.cls === 'brilliant' && pk.color === col && !verify[vkey(id, pk.ply)]) out.push({ id, pk, src: 'index', end: e.end, rating: col === 'w' ? e.white.rating : e.black.rating });
    }
    for (const [id, e] of Object.entries(scan)) {
      if (e.failed || index[id] || !e.me || (e.depth || 16) >= DEPTH) continue;
      if (((e.me === 'w' ? e.white.name : e.black.name) || '').toLowerCase() !== me) continue;
      for (const pk of e.picks) if ((pk.cls || 'brilliant') === 'brilliant' && !verify[vkey(id, pk.ply)]) out.push({ id, pk, src: 'scan', end: e.end, rating: e.me === 'w' ? e.white.rating : e.black.rating });
    }
    return out.sort((x, y) => (y.end || 0) - (x.end || 0));
  }
  async function verifyOne(user, it) {
    const { id, pk } = it; const t0 = Date.now();
    V.current = { id, ply: pk.ply, san: pk.san };
    let a = null, prev = null;
    if (it.src === 'index') { a = await store.readAnalysis(id); prev = a && a.moves[pk.ply - 2] || null; }
    const uci = pk.uci || (pk.from + pk.to + ((/=([QRBN])/.exec(pk.san || '') || [])[1] || '').toLowerCase());
    const mv = await analyzeMove(engine, { fenBefore: pk.fenBefore, uci, rating: it.rating, prevCls: prev && prev.cls, prevMove: prev, bookSoFar: false, ctx: { useCloud: false, online, depth: DEPTH, fastPlayed: false } });
    const ok = mv.cls === 'brilliant';
    verify[vkey(id, pk.ply)] = { ok, cls: mv.cls, depth: DEPTH, at: Date.now() }; saveVerify();
    V.done++; if (!ok) V.rejected++;
    V.times.push((Date.now() - t0) / 1000); if (V.times.length > 20) V.times.shift();
    log.log(`Vérification prof. ${DEPTH} : ${pk.san} (${id}) ${ok ? 'confirmé brillant ✅' : 'pas brillant → ' + mv.cls}`);
    // l'analyse de la partie est corrigée pour que la revue montre le bon classement
    if (a && !ok) {
      const m = a.moves[pk.ply - 1];
      if (m && m.uci === uci) {
        Object.assign(m, { cls: mv.cls, loss: mv.loss, acc: mv.acc, best: mv.best, second: mv.second, reply: mv.reply, playedEval: mv.playedEval, evalBefore: mv.evalBefore, evalAfter: mv.evalAfter, comment: mv.comment, verified: DEPTH });
        resummarize(a);
        await store.writeAnalysis(id, a); index[id] = indexEntry(a); saveIndex(); forget(id);
      }
    }
    V.current = null;
  }
  async function verifyLoop() {
    for (;;) {
      try {
        const user = readSettings().user;
        const list = user ? pendingBrilliants(user) : [];
        if (!list.length || userBusy()) { await sleep(list.length ? 2000 : 8000); continue; }
        await verifyOne(user, list[0]);
      } catch (e) { V.current = null; log.error('Vérification des coups brillants :', e.message); await sleep(10000); }
    }
  }
  function verifyStatus(user) {
    const pending = user ? pendingBrilliants(user).length : 0;
    const avg = V.times.length ? V.times.reduce((x, y) => x + y, 0) / V.times.length : null;
    return { depth: DEPTH, pending, current: V.current, done: V.done, rejected: V.rejected, etaSec: avg ? Math.round(avg * pending) : null };
  }

  // ---------- file des analyses ----------
  const running = new Map(); // id -> { promise, listeners, background, priority }
  let userJobs = 0, lastUserMove = 0;
  function startJob(id, g, { depth = DEPTH, background = false, pauseIf = null, fastPlayed = true } = {}) {
    const job = { listeners: new Set(), background, priority: !background };
    job.promise = analyzeGame(engine, g.pgn, {
      online, depth, fastPlayed,
      onProgress: (p) => { for (const l of job.listeners) l(p); },
      shouldPause: () => job.background && !job.priority && (userJobs > 0 || Date.now() - lastUserMove < 4000 || (pauseIf && pauseIf())),
    }).then((a) => saveAnalysis(id, g, a)).finally(() => running.delete(id));
    running.set(id, job);
    return job;
  }
  async function ensureGame(user, id) {
    let g = cc.game(user, id);
    if (!g) { await cc.games(user); g = cc.game(user, id); }
    return g;
  }

  // ---------- analyses de fond ----------
  // sync : les nouvelles parties (bouton Synchroniser) ; recent : les N dernières (Insights) ;
  // scan : chasse aux coups brillants ; full : analyse complète de toutes les parties. Elles tournent à tour de rôle.
  const S0 = readSettings();
  const T0 = S0.autoTasks || { scan: !!S0.autoAnalyze && (S0.autoMode || 'scan') === 'scan', full: !!S0.autoAnalyze && S0.autoMode === 'full', recent: !!S0.autoAnalyze && S0.autoMode === 'recent' };
  const mkTask = (on) => ({ enabled: !!on, current: null, done: 0, total: 0, times: [] });
  const auto = { tasks: { sync: mkTask((S0.syncQueue || []).length), recent: mkTask(T0.recent), scan: mkTask(T0.scan), full: mkTask(T0.full) }, depth: S0.autoDepth || 14, lastSync: 0, error: null, turn: 0, scanCount: 0, recentN: S0.recentN ?? 50, syncQueue: S0.syncQueue || [] };
  const saveTasks = () => writeSettings({ ...readSettings(), autoTasks: Object.fromEntries(Object.entries(auto.tasks).filter(([k]) => k !== 'sync').map(([k, t]) => [k, t.enabled])), autoDepth: auto.depth, syncQueue: auto.syncQueue, recentN: auto.recentN });
  const SYNC_RECENT = 10;
  const syncDepthNow = () => settings.syncDepth || syncDepth;
  const atSyncDepth = (id) => !!index[id] && (index[id].failed || (index[id].depth || 0) >= syncDepthNow());
  const userBusy = () => userJobs > 0 || Date.now() - lastUserMove < 4000;
  function scopeFor(task, list) {
    const scope = task === 'recent' ? (auto.recentN > 0 ? list.slice(0, auto.recentN) : list) : task === 'sync' ? list.filter((g) => auto.syncQueue.includes(g.id)) : list;
    const done = task === 'sync' ? atSyncDepth : (id) => !!index[id] || (task === 'scan' && !!scan[id]);
    return { scope, pending: scope.filter((g) => !done(g.id) && !running.has(g.id)), doneCount: scope.filter((g) => done(g.id)).length };
  }
  async function runOne(task, user, s) {
    const T = auto.tasks[task];
    const g = cc.game(user, s.id); if (!g) return false;
    T.current = { id: s.id, white: s.white.name, black: s.black.name, done: 0, total: 0 };
    const t0 = Date.now();
    try {
      if (task === 'scan') {
        const r = await scanBrilliants(engine, g.pgn, {
          userColor: s.me, depth: 16, online,
          shouldPause: () => userBusy() || !T.enabled,
          onProgress: (p) => { if (T.current) Object.assign(T.current, p); },
        });
        scan[s.id] = { picks: r.picks, candidates: r.candidates, deep: r.deep, depth: r.depth, ms: Date.now() - t0 - r.pausedMs, end: s.end, timeClass: s.timeClass, white: s.white, black: s.black, opening: s.opening, me: s.me };
        saveScan();
        T.times.push((Date.now() - t0 - r.pausedMs) / 1000);
        if (++auto.scanCount % 100 === 0) log.log(`Chasse aux coups brillants : ${auto.scanCount} parties passées en revue depuis le démarrage`);
      } else {
        const depth = task === 'sync' ? syncDepthNow() : task === 'recent' ? 14 : auto.depth;
        const job = startJob(s.id, g, { depth, background: true, fastPlayed: true, pauseIf: () => !T.enabled });
        job.listeners.add((p) => { if (T.current && T.current.id === s.id) Object.assign(T.current, p); });
        const res = await job.promise;
        const sec = (Date.now() - t0 - ((res && res.pausedMs) || 0)) / 1000;
        if (!job.priority && res) T.times.push(sec);
        log.log(`${LABEL[task]} : ${s.white.name} – ${s.black.name} analysée (${s.moves} coups, prof. ${depth}) en ${Math.round(sec)} s`);
      }
    } catch (e) {
      log.error(`Tâche ${task} (${s.white.name} – ${s.black.name}) :`, e.message);
      if (/Stockfish/.test(e.message)) { auto.error = e.message; T.current = null; await sleep(3000); return true; } // moteur relancé : on réessaiera cette partie
      if (task === 'scan') { scan[s.id] = { picks: [], failed: true }; saveScan(); } else index[s.id] = index[s.id] || { failed: true, picks: [] };
    }
    if (auto.error && /Stockfish/.test(auto.error) && T.current) auto.error = null;
    if (T.times.length > 40) T.times.shift();
    T.current = null;
    return true;
  }
  async function autoLoop() {
    let list = null, listUser = null;
    for (;;) {
      try {
        const user = readSettings().user;
        const active = ['sync', 'recent', 'scan', 'full'].filter((t) => auto.tasks[t].enabled);
        if (!active.length || !user) { await sleep(1500); continue; }
        if (!list || listUser !== user || Date.now() - auto.lastSync > 10 * 60 * 1000) {
          list = await withTimeout(cc.games(user), 120000, 'chess.com'); listUser = user; auto.lastSync = Date.now();
          if (!list) { auto.error = 'Joueur introuvable sur chess.com'; await sleep(30000); continue; }
          auto.error = null;
        }
        const rest = active.filter((t) => t !== 'sync');
        const order = [...(active.includes('sync') ? ['sync'] : []), ...rest.map((_, i) => rest[(i + auto.turn) % rest.length])]; auto.turn++;
        let did = false;
        for (const task of order) {
          const { scope, pending, doneCount } = scopeFor(task, list);
          const T = auto.tasks[task]; T.total = scope.length; T.done = doneCount;
          if (!pending.length) {
            if (task === 'recent' && !running.size) { T.enabled = false; saveTasks(); }
            if (task === 'sync' && !running.size) { T.enabled = false; auto.syncQueue = []; saveTasks(); }
            continue;
          }
          did = await runOne(task, user, pending[0]);
          if (did) break;
          list = null; break;
        }
        if (!did) await sleep(5000);
      } catch (e) { auto.error = e.message; log.error('Analyse de fond :', e.message); await sleep(15000); }
    }
  }

  // ---------- synchronisation (au lancement + bouton « Synchroniser ») ----------
  const repertoire = new Repertoire();
  let syncRun = null;
  function runSync(user) {
    if (syncRun) return syncRun; // déjà en cours : on attend la même
    auto.syncFetching = true; auto.syncResult = null;
    syncRun = (async () => {
      let list;
      try { list = await withTimeout(cc.games(user), 120000, 'chess.com'); }
      catch (e) { throw Object.assign(new Error('Impossible de joindre chess.com : ' + e.message), { code: 502 }); }
      if (!list) throw Object.assign(new Error('Joueur introuvable sur chess.com'), { code: 404 });
      const st = readSettings();
      const firstN = platform === 'web' ? 10 : 20; // première fois : les 10 (téléphone) ou 20 (Mac) dernières parties
      const lastEnd = st.lastSyncEnd || (list[firstN - 1] ? list[firstN - 1].end : 0);
      const fresh = list.filter((g) => g.end > lastEnd);
      // les nouvelles parties + tes dernières parties (celles déjà faites à la bonne profondeur sont gardées)
      const wanted = [...new Map([...fresh, ...list.slice(0, SYNC_RECENT)].map((g) => [g.id, g])).values()];
      const toAnalyze = wanted.filter((g) => !atSyncDepth(g.id)).map((g) => g.id);
      auto.syncQueue = [...new Set([...auto.syncQueue, ...toAnalyze])].slice(0, 300);
      if (auto.syncQueue.length) auto.tasks.sync.enabled = true;
      auto.lastSync = 0; // la boucle de fond relit la liste
      writeSettings({ ...readSettings(), lastSyncEnd: list[0] ? list[0].end : lastEnd, syncQueue: auto.syncQueue });
      log.log(`Synchronisation : ${fresh.length} nouvelle(s) partie(s), ${auto.syncQueue.length} à analyser en profondeur ${syncDepthNow()}`);
      setTimeout(() => repertoire.get(user, list, cc.mem.get(user.toLowerCase()) || new Map()).catch(() => {}), 2000); // arbre d'ouvertures prêt d'avance
      auto.syncResult = { total: list.length, newGames: fresh.length, queued: auto.syncQueue.length, depth: syncDepthNow(), at: Date.now() };
      return auto.syncResult;
    })().catch((e) => { auto.syncResult = { error: e.message, at: Date.now() }; throw e; })
      .finally(() => { auto.syncFetching = false; syncRun = null; });
    return syncRun;
  }
  function taskStatus(task, user) {
    user = user || readSettings().user;
    const T = auto.tasks[task];
    const sums = user && cc.sum.get(user.toLowerCase());
    if (sums) { const { scope, doneCount } = scopeFor(task, sums); T.total = scope.length; T.done = doneCount; }
    const avg = T.times.length ? T.times.reduce((a, b) => a + b, 0) / T.times.length : null;
    const others = task === 'sync' ? 0 : ['recent', 'scan', 'full'].filter((t) => t !== task && auto.tasks[t].enabled).length;
    const eta = avg ? Math.round(avg * Math.max(0, T.total - T.done) * (1 + others)) : null;
    const paused = T.enabled && T.current && task !== 'sync' && userBusy() ? (userJobs > 0 ? 'Une partie que tu as ouverte est en cours d\'analyse : la recherche reprend juste après.' : 'Tu joues un coup en analyse libre : reprise dans quelques secondes.') : null;
    return { task, paused, queue: task === 'sync' ? auto.syncQueue : undefined, fetching: task === 'sync' ? !!auto.syncFetching : undefined, result: task === 'sync' ? auto.syncResult : undefined, enabled: T.enabled, mode: task, depth: task === 'sync' ? syncDepthNow() : auto.depth, done: T.done, total: T.total, current: T.current, secPerGame: avg, etaSec: eta, error: auto.error, sharedWith: others };
  }
  function autoStatus(user, task = null) {
    if (task) return taskStatus(task, user);
    const st = taskStatus(auto.tasks.full.enabled ? 'full' : auto.tasks.scan.enabled ? 'scan' : (auto.pref || 'scan'), user);
    st.recent = auto.tasks.recent.enabled ? taskStatus('recent', user) : null;
    return st;
  }

  // ---------- les routes de l'API (mêmes adresses sur Mac et sur téléphone) ----------
  // ctx : { emit(event, data), onClose(fn) } pour les réponses en flux (progression)
  const J = (json, status = 200) => ({ status, json });
  async function route(method, pathname, q, b, ctx = {}) {
    const p = pathname;
    if (p === '/api/ping') return J({ app: 'analyse-echecs' });
    if (p === '/api/status') return J({ engine: engine.name, threads: engine.threads, online, depth: DEPTH, syncDepth: syncDepthNow(), platform });
    if (p === '/api/settings') {
      if (method === 'POST') { const s = { ...readSettings(), ...(b || {}) }; writeSettings(s); return J(s); }
      return J(readSettings());
    }
    if (p === '/api/profile') {
      let pr; try { pr = await cc.profile(q.user || ''); } catch { return J({ error: 'chess.com injoignable' }, 502); }
      return pr ? J(pr) : J({ error: 'Joueur introuvable sur chess.com' }, 404);
    }
    if (p === '/api/games') {
      try {
        const games = await cc.games(q.user || '', (x) => ctx.emit && ctx.emit('progress', x));
        if (!games) ctx.emit('fail', { error: 'Joueur introuvable sur chess.com' });
        else ctx.emit('done', games);
      } catch (e) { ctx.emit('fail', { error: 'Impossible de joindre chess.com (' + e.message + ')' }); }
      return { stream: true };
    }
    if (p === '/api/analyses') {
      const out = {};
      for (const [id, e] of Object.entries(index)) if (!e.failed) out[id] = { w: e.w, b: e.b, depth: e.depth, picks: e.picks.length };
      return J(out);
    }
    if (p === '/api/brilliants') {
      const me = (q.user || '').toLowerCase();
      const out = [];
      for (const [id, e] of Object.entries(index)) {
        if (e.failed) continue;
        const col = (e.white.name || '').toLowerCase() === me ? 'w' : (e.black.name || '').toLowerCase() === me ? 'b' : null;
        if (!col) continue;
        for (const pk of e.picks) {
          if (pk.color !== col) continue;
          const v = verify[vkey(id, pk.ply)];
          if (v && !v.ok && pk.cls === 'brilliant') continue; // écarté à la vérification
          out.push({ id, ...pk, end: e.end, timeClass: e.timeClass, result: e.result, white: e.white, black: e.black, opening: e.opening, me: col, depth: e.depth, verified: pk.cls !== 'brilliant' ? null : (e.depth || 0) >= DEPTH || (v && v.ok) ? DEPTH : 0 });
        }
      }
      for (const [id, e] of Object.entries(scan)) {
        if (e.failed || index[id] || !e.me) continue;
        if (((e.me === 'w' ? e.white.name : e.black.name) || '').toLowerCase() !== me) continue;
        for (const pk of e.picks) {
          const v = verify[vkey(id, pk.ply)];
          if (v && !v.ok) continue;
          out.push({ id, ...pk, end: e.end, timeClass: e.timeClass, white: e.white, black: e.black, opening: e.opening, me: e.me, depth: e.depth || 16, verified: (e.depth || 16) >= DEPTH || (v && v.ok) ? DEPTH : 0 });
        }
      }
      out.sort((x, y) => (y.end || 0) - (x.end || 0) || y.ply - x.ply);
      return J({ items: out, auto: autoStatus(q.user), verify: verifyStatus(q.user || readSettings().user) });
    }
    if (p === '/api/insights') {
      const user = q.user || '';
      let summaries = cc.sum.get(user.toLowerCase());
      if (!summaries) summaries = await cc.games(user);
      if (!summaries) return J({ error: 'Joueur introuvable' }, 404);
      const st = readSettings();
      const limit = q.n !== undefined ? Math.max(0, parseInt(q.n, 10) || 0) : (st.insightsN ?? 100);
      if (q.n !== undefined && st.insightsN !== limit) writeSettings({ ...readSettings(), insightsN: limit });
      const win = limit > 0 ? summaries.slice(0, limit) : summaries;
      const analyses = {};
      for (const g of win) { if (!hasAnalysis(g.id)) continue; const c = await insightsData(g.id, g.me); if (c) analyses[g.id] = { c }; }
      const I = computeInsights({ user, summaries, raw: cc.mem.get(user.toLowerCase()) || new Map(), analyses, limit });
      I.auto = autoStatus(user, 'recent');
      I.recentN = auto.recentN;
      return J(I);
    }
    if (p === '/api/sync' && method === 'POST') {
      const user = q.user || readSettings().user || '';
      try { const r = await runSync(user); return J({ ...r, status: taskStatus('sync', user) }); }
      catch (e) { return J({ error: e.message }, e.code || 502); }
    }
    if (p === '/api/auto') {
      if (method === 'POST') {
        const task = b.task || b.mode;
        if (task && auto.tasks[task]) {
          if (b.enabled !== undefined) auto.tasks[task].enabled = !!b.enabled;
          if (auto.tasks[task].enabled && task === 'full') auto.tasks.scan.enabled = false;
          if (auto.tasks[task].enabled && task === 'scan') auto.tasks.full.enabled = false;
          if (b.mode && b.enabled === undefined && (task === 'scan' || task === 'full')) {
            const was = auto.tasks.scan.enabled || auto.tasks.full.enabled;
            auto.tasks.scan.enabled = task === 'scan' && was; auto.tasks.full.enabled = task === 'full' && was;
            auto.pref = task;
          }
        }
        if (task === 'recent' && b.n !== undefined) auto.recentN = Math.max(0, parseInt(b.n, 10) || 0);
        if (b.depth && +b.depth !== auto.depth) { auto.depth = Math.max(10, Math.min(22, parseInt(b.depth, 10))); auto.tasks.full.times = []; }
        saveTasks();
        return J(autoStatus(q.user, task && auto.tasks[task] ? task : null));
      }
      return J(autoStatus(q.user, q.task || null));
    }
    if (p === '/api/game') {
      const id = safeId(q.id);
      const saved = hasAnalysis(id) ? await readAnalysis(id) : null;
      if (saved && !q.user) return J({ analysis: saved });
      const g = await ensureGame(q.user || '', id);
      if (!g) return saved ? J({ analysis: saved }) : J({ error: 'Partie introuvable' }, 404);
      return J({ pgn: g.pgn, url: g.url, white: g.white, black: g.black, timeClass: g.time_class, end: g.end_time, analysis: saved });
    }
    if (p === '/api/analyze') {
      const id = safeId(q.id);
      if (hasAnalysis(id) && !q.force) { const a = await readAnalysis(id); if (a) { ctx.emit('done', a); return { stream: true }; } }
      const g = await ensureGame(q.user || '', id);
      if (!g) { ctx.emit('fail', { error: 'Partie introuvable' }); return { stream: true }; }
      let job = running.get(id);
      if (job && q.force && job.background) { await job.promise.catch(() => {}); job = null; }
      if (!job) job = startJob(id, g, { depth: DEPTH });
      job.priority = true; // une analyse demandée par l'utilisateur passe devant
      let counted = true; userJobs++;
      const release = () => { if (counted) { counted = false; userJobs--; } };
      const onP = (x) => ctx.emit('progress', x);
      job.listeners.add(onP);
      if (ctx.onClose) ctx.onClose(() => { job.listeners.delete(onP); release(); });
      try { ctx.emit('done', withExplain(await job.promise)); } catch (e) { ctx.emit('fail', { error: e.message }); }
      finally { release(); }
      return { stream: true };
    }
    if (p === '/api/move' && method === 'POST') {
      lastUserMove = Date.now();
      const mv = await analyzeMove(engine, { fenBefore: b.fen, uci: b.uci, rating: b.rating, prevCls: b.prevCls, bookSoFar: !!b.bookSoFar, ctx: { useCloud: online, online, depth: b.depth || DEPTH } });
      lastUserMove = Date.now();
      return J(mv);
    }
    if (p === '/api/opening') return J(openingOf(q.fen || '') || {});
    if (p === '/api/explorer') {
      const fen = q.fen || ''; const user = q.user || readSettings().user || '';
      const out = { opening: openingOf(fen) };
      const sums = cc.sum.get(user.toLowerCase()); const raw = cc.mem.get(user.toLowerCase());
      const [tree, mast] = await Promise.all([
        sums && raw ? repertoire.get(user, sums, raw).catch(() => null) : Promise.resolve(null),
        q.masters === '0' || !online ? Promise.resolve(null) : mastersExplorer(fen),
      ]);
      if (tree) {
        const node = tree.get(epdOf(fen));
        const rows = node ? [...node.values()] : [];
        const pack = (side) => rows.filter((e) => e[side].n).map((e) => ({ san: e.san, uci: e.uci, ...e[side], lastId: e.lastId, last: e.last })).sort((x, y) => y.n - x.n).slice(0, 10);
        out.mine = { me: pack('me'), opp: pack('opp') };
      } else out.mine = null;
      out.masters = mast;
      return J(out);
    }
    if (p === '/api/training' && method === 'GET') {
      const user = q.user || readSettings().user || '';
      let sums = cc.sum.get(user.toLowerCase()); if (!sums) sums = await cc.games(user);
      if (!sums) return J({ error: 'Joueur introuvable' }, 404);
      const now = Date.now(); const items = [];
      for (const g of sums) { if (!hasAnalysis(g.id)) continue; for (const it of await trainItems(g.id, g.me)) {
        const r = training[it.key];
        if (r && r.invalid) continue; // revérifié en profondeur : ton coup était bon finalement
        items.push(r && r.v ? { ...it, best: r.v, depth: r.v.depth, verified: true, sr: r.tries ? r : null } : { ...it, sr: r && r.tries ? r : null });
      } }
      const st = { total: items.length, fresh: 0, due: 0, mastered: 0, tries: 0, ok: 0 };
      for (const it of items) {
        const r = it.sr; if (!r) { st.fresh++; continue; }
        st.tries += r.tries; st.ok += r.ok;
        if (r.streak >= 2) st.mastered++;
        if (r.due <= now) st.due++;
      }
      const rank = (it) => (it.sr && it.sr.due <= now ? 0 : !it.sr ? 1 : 2);
      items.sort((x, y) => rank(x) - rank(y) || (rank(x) === 2 ? x.sr.due - y.sr.due : (y.end || 0) - (x.end || 0)));
      return J({ stats: st, items });
    }
    // revérifie le meilleur coup d'un exercice à la profondeur maximale (une seule position : quelques secondes)
    if (p === '/api/verify' && method === 'POST') {
      if (!b.key || !b.fen) return J({ error: 'paramètres manquants' }, 400);
      lastUserMove = Date.now();
      const lines = await engine.search(b.fen, { depth: DEPTH, multipv: 1 });
      lastUserMove = Date.now();
      const l = lines[0]; if (!l) return J({ error: 'Stockfish n\'a rien renvoyé' }, 500);
      const c = new Chess(b.fen); const line = [];
      for (const u of l.pv.slice(0, 6)) { try { line.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; } }
      let san = l.move; try { san = new Chess(b.fen).move({ from: l.move.slice(0, 2), to: l.move.slice(2, 4), promotion: l.move[4] }).san; } catch {}
      const r = training[b.key] || { tries: 0, ok: 0, streak: 0, due: 0, last: 0 };
      const v = { uci: l.move, san, line, depth: DEPTH };
      if (b.played && l.move.slice(0, 4) === String(b.played).slice(0, 4)) r.invalid = true; // ton coup de la partie était en fait le meilleur
      else r.v = v;
      training[b.key] = r; saveTraining();
      return J({ best: v, invalid: !!r.invalid });
    }
    if (p === '/api/training' && method === 'POST') {
      if (!b.key) return J({ error: 'clé manquante' }, 400);
      const r = training[b.key] || { tries: 0, ok: 0, streak: 0, due: 0, last: 0 };
      r.tries++; r.last = Date.now();
      if (b.ok) { r.ok++; r.streak++; r.due = Date.now() + SR_STEPS[Math.min(r.streak, SR_STEPS.length) - 1] * DAY; }
      else { r.streak = 0; r.due = Date.now() + 10 * 60000; } // raté : il revient dans 10 minutes
      training[b.key] = r; saveTraining();
      return J(r);
    }
    return null; // pas une route de l'API
  }

  function start({ autoSync = true } = {}) {
    autoLoop();
    verifyLoop();
    migrateAnalyses().catch((e) => log.error('Mise à jour des analyses :', e.message));
    const s = readSettings();
    if (autoSync && s.user && s.autoSync !== false) runSync(s.user).catch((e) => log.error('Synchronisation au démarrage :', e.message));
  }
  return { route, start, readSettings };
}
