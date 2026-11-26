// Serveur local du Mac : n'écoute que sur 127.0.0.1 (inaccessible depuis l'extérieur).
// Toute la logique est dans lib/core.js (partagée avec la version téléphone).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { EnginePool } from './lib/engine.js';
import { DEPTH } from './lib/analysis.js';
import { ChessCom } from './lib/chesscom.js';
import { createCore, safeId } from './lib/core.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const ANA = path.join(DATA, 'analyses');
fs.mkdirSync(ANA, { recursive: true });
const PORT = parseInt(process.env.PORT || '8765', 10);
const SF = process.env.SF_PATH || path.join(ROOT, 'engine', 'stockfish');
const ONLINE = !process.env.OFFLINE;

// ---------- journal (data/journal.log) pour pouvoir diagnostiquer un problème ----------
const LOGF = path.join(DATA, 'journal.log');
try { if (fs.existsSync(LOGF) && fs.statSync(LOGF).size > 1e6) fs.renameSync(LOGF, LOGF + '.ancien'); } catch {}
const logLine = (lvl, args) => { try { fs.appendFileSync(LOGF, `${new Date().toISOString()} ${lvl} ${args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`); } catch {} };
const _log = console.log.bind(console), _err = console.error.bind(console);
console.log = (...a) => { _log(...a); logLine('INFO', a); };
console.error = (...a) => { _err(...a); logLine('ERREUR', a); };
process.on('uncaughtException', (e) => console.error('Exception non gérée :', e));
process.on('unhandledRejection', (e) => console.error('Promesse rejetée :', e));
console.log(`Démarrage (Node ${process.version}, ${process.platform}/${process.arch}, moteur ${SF})`);

const engine = await new EnginePool(SF, { size: +process.env.ENGINES || null }).start();
console.log(`Moteur : ${engine.name} (${engine.size} moteurs, ${engine.threads} cœurs)`);
const cc = new ChessCom(DATA);

// stockage sur le disque : data/<clé>.json et data/analyses/<id>.json
const FILES = { settings: 'settings.json', index: 'index.json', scan: 'scan.json', training: 'training.json' };
const anaFile = (id) => path.join(ANA, safeId(id) + '.json');
const store = {
  async getJSON(k) { try { return JSON.parse(fs.readFileSync(path.join(DATA, FILES[k] || k + '.json'), 'utf8')); } catch { return null; } },
  async setJSON(k, v) { fs.writeFileSync(path.join(DATA, FILES[k] || k + '.json'), JSON.stringify(v)); },
  async readAnalysis(id) { try { return JSON.parse(fs.readFileSync(anaFile(id), 'utf8')); } catch { return null; } },
  async writeAnalysis(id, a) { fs.writeFileSync(anaFile(id), JSON.stringify(a)); },
  async listAnalyses() { return fs.readdirSync(ANA).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); },
};
const core = await createCore({ store, engine, cc, online: ONLINE, depth: DEPTH, syncDepth: 18, platform: 'mac', log: console });

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
async function body(req) { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const q = Object.fromEntries(url.searchParams);
  try {
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/quit' && req.method === 'POST') { send(res, 200, { ok: true }); setTimeout(() => { engine.quit(); process.exit(0); }, 300); return; }
      const b = req.method === 'POST' ? await body(req) : {};
      let streaming = false;
      const ctx = {
        emit: (event, data) => {
          if (!streaming) { streaming = true; res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' }); }
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        },
        onClose: (fn) => res.on('close', fn),
      };
      const r = await core.route(req.method, url.pathname, q, b, ctx);
      if (!r) return send(res, 404, { error: 'Introuvable' });
      if (r.stream) return res.end();
      return send(res, r.status, r.json);
    }
    // fichiers statiques
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(PUB, p));
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message }); else res.end();
  }
});

core.start();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n✅ Appli prête : http://127.0.0.1:${PORT}\n   (laisse cette fenêtre ouverte ; ferme-la pour quitter)`);
  if (process.env.OPEN_BROWSER) import('child_process').then(({ exec }) => exec(`open http://127.0.0.1:${PORT}`));
});
process.on('SIGINT', () => { engine.quit(); process.exit(0); });
process.on('SIGTERM', () => { engine.quit(); process.exit(0); });
