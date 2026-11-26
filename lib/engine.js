// Pilote Stockfish (protocole UCI). Une seule instance, recherches en file d'attente.
import { spawn } from 'child_process';
import os from 'os';

export class Engine {
  constructor(path, { threads = null, hash = null } = {}) {
    this.path = path; this.opt = { threads, hash }; this.pending = 0;
    this.proc = null;
    this.buf = '';
    this.listeners = [];
    this.queue = Promise.resolve();
    this.name = 'Stockfish';
  }

  async start() {
    this.proc = spawn(this.path, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    const unblock = () => { for (const l of [...this.listeners]) { l('uciok'); l('readyok'); l('bestmove (none)'); } };
    this.proc.on('exit', (code) => {
      this.proc = null; unblock(); if (this.quitting) return;
      console.error('Stockfish s\'est arrêté (code ' + code + ')');
      this.restarts = (this.restarts || 0) + 1;
      if (this.restarts <= 5) setTimeout(() => this.start().then(() => console.log('Stockfish relancé')).catch((e) => console.error('Relance de Stockfish impossible :', e)), 1000);
    });
    this.proc.on('error', (e) => { console.error('Stockfish introuvable ou bloqué :', e.message); unblock(); });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) for (const l of [...this.listeners]) l(line);
      }
    });
    const id = await this._waitFor('uci', (l) => l.startsWith('id name') ? l.slice(8) : null, 'uciok');
    if (id) this.name = id;
    const threads = this.opt.threads || Math.max(1, (os.cpus()?.length || 2) - 1);
    this.send(`setoption name Threads value ${threads}`);
    this.send(`setoption name Hash value ${this.opt.hash || Math.min(1024, Math.max(128, Math.floor(os.totalmem() / 1024 / 1024 / 16)))}`);
    await this.ready();
    this.threads = threads;
    return this;
  }

  send(cmd) { if (this.proc) this.proc.stdin.write(cmd + '\n'); }

  _waitFor(cmd, capture, endToken) {
    return new Promise((resolve) => {
      let captured = null;
      const fn = (line) => {
        const c = capture && capture(line);
        if (c) captured = c;
        if (line.startsWith(endToken)) {
          this.listeners = this.listeners.filter((x) => x !== fn);
          resolve(captured);
        }
      };
      this.listeners.push(fn);
      this.send(cmd);
    });
  }

  ready() { return this._waitFor('isready', null, 'readyok'); }

  // Recherche : renvoie des lignes {move, pv[], cp|mate (point de vue du camp au trait), depth}
  search(fen, { depth = 22, multipv = 2, searchmoves = null } = {}) {
    this.pending++;
    const job = this.queue.then(() => this._search(fen, depth, multipv, searchmoves)).finally(() => { this.pending--; });
    this.queue = job.catch(() => {});
    return job;
  }

  async _waitProc(ms = 8000) {
    const t = Date.now();
    while (!this.proc && Date.now() - t < ms) await new Promise((ok) => setTimeout(ok, 250));
    if (!this.proc) throw new Error('Stockfish ne tourne pas');
  }

  async _search(fen, depth, multipv, searchmoves) {
    await this._waitProc();
    // Garde-fou : une recherche ne doit jamais bloquer toute la file.
    // Au bout de maxMs on demande à Stockfish de s'arrêter (il rend le meilleur coup trouvé) ;
    // s'il ne répond toujours pas, on le relance.
    const maxMs = +process.env.ENGINE_MAX_MS || (depth >= 20 ? 30000 : 15000);
    const stopT = setTimeout(() => { this.stops = (this.stops || 0) + 1; this.send('stop'); }, maxMs);
    const killT = setTimeout(() => {
      console.error(`Stockfish ne répond plus depuis ${Math.round((maxMs + 15000) / 1000)} s : redémarrage`);
      try { this.proc && this.proc.kill('SIGKILL'); } catch {}
    }, maxMs + 15000);
    try { return await this._searchRaw(fen, depth, multipv, searchmoves); }
    finally { clearTimeout(stopT); clearTimeout(killT); }
  }

  async _searchRaw(fen, depth, multipv, searchmoves) {
    const t0 = Date.now();
    this.send(`setoption name MultiPV value ${multipv}`);
    this.send(`position fen ${fen}`);
    await this.ready();
    if (!this.proc) throw new Error('Stockfish a redémarré pendant la recherche');
    const lines = {};
    // comme chess.com : en plus de la profondeur, un budget de positions calculées pour que les positions très compliquées ne bloquent pas
    const nodes = depth >= 20 ? 15000000 * multipv : 0;
    const cmd = `go depth ${depth}` + (nodes ? ` nodes ${nodes}` : '') + (searchmoves ? ` searchmoves ${searchmoves.join(' ')}` : '');
    this.lastSearch = { started: Date.now(), depth };
    const best = await this._waitFor(cmd, (line) => {
      if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
      const t = line.split(' ');
      const g = (k) => { const i = t.indexOf(k); return i >= 0 ? t[i + 1] : null; };
      if (t.includes('lowerbound') || t.includes('upperbound')) return null;
      const mpv = parseInt(g('multipv') || '1', 10);
      const d = parseInt(g('depth'), 10);
      const si = t.indexOf('score');
      const kind = t[si + 1], val = parseInt(t[si + 2], 10);
      const pv = t.slice(t.indexOf('pv') + 1);
      lines[mpv] = { move: pv[0], pv, depth: d, ...(kind === 'mate' ? { mate: val } : { cp: val }) };
      return null;
    }, 'bestmove');
    this.lastSearch = null;
    const out = Object.keys(lines).sort((a, b) => a - b).map((k) => lines[k]);
    if (!out.length) throw new Error('Stockfish a redémarré pendant la recherche');
    this.restarts = 0; // il répond normalement : on remet le compteur de relances à zéro
    this.searches = (this.searches || 0) + 1; this.searchMs = (this.searchMs || 0) + Date.now() - t0;
    return out;
  }

  quit() { this.quitting = true; try { this.send('quit'); } catch {} }
}

// Plusieurs Stockfish en parallèle : chacun analyse une position différente de la partie.
// Sur un Mac à 8 cœurs, 3 moteurs × 2 cœurs analysent une partie bien plus vite qu'un seul moteur à 7 cœurs
// (les positions d'une partie sont indépendantes, alors que plusieurs cœurs sur une seule position se gênent).
export class EnginePool {
  constructor(path, { size = null } = {}) {
    const cores = os.cpus()?.length || 2;
    this.size = size || (cores >= 8 ? 3 : cores >= 4 ? 2 : 1);
    const each = Math.max(1, Math.floor((cores - 1) / this.size));
    const hash = Math.min(512, Math.max(64, Math.floor(os.totalmem() / 1024 / 1024 / 16 / this.size)));
    this.engines = Array.from({ length: this.size }, () => new Engine(path, { threads: each, hash }));
    this.name = 'Stockfish';
  }
  async start() {
    await Promise.all(this.engines.map((e) => e.start()));
    this.name = this.engines[0].name;
    this.threads = this.engines.reduce((a, e) => a + (e.threads || 1), 0);
    return this;
  }
  // le moteur le moins occupé prend la recherche
  search(fen, opts) {
    const e = this.engines.reduce((a, b) => (b.pending < a.pending ? b : a));
    return e.search(fen, opts);
  }
  quit() { for (const e of this.engines) e.quit(); }
}
