// Stockfish dans le navigateur (WebAssembly, un seul cœur) : même interface que lib/engine.js sur le Mac.
export class WebEngine {
  constructor(url) { this.url = url; this.listeners = []; this.queue = Promise.resolve(); this.name = 'Stockfish'; this.threads = 1; this.w = null; }
  async start() {
    this.w = new Worker(this.url);
    this.w.onmessage = (e) => { const line = String(e.data || '').trim(); if (line) for (const l of [...this.listeners]) l(line); };
    this.w.onerror = (e) => { console.error('Stockfish (navigateur) :', e.message || e); this._unblock(); };
    const id = await this._waitFor('uci', (l) => (l.startsWith('id name') ? l.slice(8) : null), 'uciok');
    if (id) this.name = id.replace(/\s*\(.*$/, '');
    this.send('setoption name Hash value 32');
    await this._waitFor('isready', null, 'readyok');
    return this;
  }
  _unblock() { for (const l of [...this.listeners]) { l('uciok'); l('readyok'); l('bestmove (none)'); } }
  send(cmd) { if (this.w) this.w.postMessage(cmd); }
  _waitFor(cmd, capture, endToken) {
    return new Promise((resolve) => {
      let captured = null;
      const fn = (line) => {
        const c = capture && capture(line);
        if (c) captured = c;
        if (line.startsWith(endToken)) { this.listeners = this.listeners.filter((x) => x !== fn); resolve(captured); }
      };
      this.listeners.push(fn);
      this.send(cmd);
    });
  }
  search(fen, { depth = 16, multipv = 2, searchmoves = null } = {}) {
    this.pending = (this.pending || 0) + 1;
    const job = this.queue.then(() => this._search(fen, depth, multipv, searchmoves)).finally(() => { this.pending--; });
    this.queue = job.catch(() => {});
    return job;
  }
  async _search(fen, depth, multipv, searchmoves) {
    if (!this.w) throw new Error('Stockfish ne tourne pas');
    // garde-fou : sur téléphone, une position ne doit pas bloquer plus de 20 s
    const stopT = setTimeout(() => this.send('stop'), 20000);
    try {
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}`);
      await this._waitFor('isready', null, 'readyok');
      const lines = {};
      const cmd = `go depth ${depth}` + (searchmoves ? ` searchmoves ${searchmoves.join(' ')}` : '');
      await this._waitFor(cmd, (line) => {
        if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
        const t = line.split(' ');
        const g = (k) => { const i = t.indexOf(k); return i >= 0 ? t[i + 1] : null; };
        if (t.includes('lowerbound') || t.includes('upperbound')) return null;
        const mpv = parseInt(g('multipv') || '1', 10);
        const si = t.indexOf('score');
        const kind = t[si + 1], val = parseInt(t[si + 2], 10);
        const pv = t.slice(t.indexOf('pv') + 1);
        lines[mpv] = { move: pv[0], pv, depth: parseInt(g('depth'), 10), ...(kind === 'mate' ? { mate: val } : { cp: val }) };
        return null;
      }, 'bestmove');
      const out = Object.keys(lines).sort((a, b) => a - b).map((k) => lines[k]);
      if (!out.length) throw new Error('Stockfish n\'a rien renvoyé');
      return out;
    } finally { clearTimeout(stopT); }
  }
  quit() { try { this.w && this.w.terminate(); } catch {} this.w = null; }
}

// Plusieurs Stockfish dans le téléphone (un par cœur libre, 3 au plus) : chacun analyse une position différente.
export class WebEnginePool {
  constructor(url, size = null) {
    const hc = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
    this.size = size || Math.max(1, Math.min(3, hc - 1));
    this.engines = Array.from({ length: this.size }, () => new WebEngine(url));
    this.name = 'Stockfish';
  }
  async start() {
    const ok = await Promise.allSettled(this.engines.map((e) => e.start()));
    this.engines = this.engines.filter((e, i) => ok[i].status === 'fulfilled');
    if (!this.engines.length) throw (ok[0] && ok[0].reason) || new Error('Stockfish ne démarre pas');
    this.size = this.engines.length; this.name = this.engines[0].name; this.threads = this.size;
    return this;
  }
  search(fen, opts) { const e = this.engines.reduce((a, b) => (b.pending < a.pending ? b : a)); return e.search(fen, opts); }
  quit() { for (const e of this.engines) e.quit(); }
}
