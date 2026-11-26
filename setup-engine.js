// Télécharge le moteur Stockfish officiel (github.com/official-stockfish/Stockfish), dernière version.
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn, execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.ENGINE_DIR || path.join(ROOT, 'engine');
const DEST = path.join(DIR, process.platform === 'win32' ? 'stockfish.exe' : 'stockfish');
const UA = { 'User-Agent': 'AnalyseEchecsPerso/1.0' };
fs.mkdirSync(DIR, { recursive: true });

function testEngine(file) {
  return new Promise((resolve) => {
    let out = '', done = false;
    const finish = (v) => { if (!done) { done = true; try { p.kill(); } catch {} resolve(v); } };
    let p;
    try { p = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return resolve(null); }
    p.on('error', () => finish(null));
    p.stdout.on('data', (d) => { out += d; if (out.includes('uciok')) finish((out.match(/id name (.+)/) || [])[1] || 'Stockfish'); });
    setTimeout(() => finish(null), 15000);
    p.stdin.write('uci\n');
  });
}
function findBinaries(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...findBinaries(f));
    else if (/^stockfish/i.test(e.name) && !/\.(md|txt|nnue|sh|bat|html)$/i.test(e.name) && fs.statSync(f).size > 500000) out.push(f);
  }
  return out.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
}
function score(name) {
  const n = name.toLowerCase(), plat = process.platform, arm = process.arch === 'arm64';
  if (plat === 'darwin' && !/mac/.test(n)) return -1;
  if (plat === 'win32' && !/windows/.test(n)) return -1;
  if (plat === 'linux' && !/(ubuntu|linux)/.test(n)) return -1;
  if (/universal/.test(n)) return 10;
  if (arm) return /(m1|apple|arm|aarch64)/.test(n) ? 9 : -1;
  if (/(m1|apple|arm|aarch64)/.test(n)) return -1;
  if (/avx2/.test(n)) return 8; if (/bmi2/.test(n)) return 7; if (/(sse41|modern)/.test(n)) return 6; if (/x86-64/.test(n)) return 4;
  return 1;
}

async function candidates() {
  const urls = process.env.SF_URL ? [{ url: process.env.SF_URL, name: 'SF_URL' }] : [];
  try {
    const r = await fetch('https://api.github.com/repos/official-stockfish/Stockfish/releases/latest', { headers: UA, signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      const j = await r.json();
      console.log(`Dernière version officielle : ${j.name || j.tag_name}`);
      urls.push(...j.assets.map((a) => ({ url: a.browser_download_url, s: score(a.name), name: a.name })).filter((a) => a.s >= 0).sort((a, b) => b.s - a.s));
    }
  } catch {}
  // secours si l'API GitHub ne répond pas
  const base = 'https://github.com/official-stockfish/Stockfish/releases/download';
  const fb = process.arch === 'arm64'
    ? ['sf_19/stockfish-macos-universal.tar.gz', 'sf_17.1/stockfish-macos-m1-apple-silicon.tar']
    : ['sf_19/stockfish-macos-universal.tar.gz', 'sf_17.1/stockfish-macos-x86-64-avx2.tar', 'sf_17.1/stockfish-macos-x86-64.tar'];
  if (process.platform === 'darwin') for (const f of fb) if (!urls.some((u) => u.url.endsWith(f.split('/')[1]))) urls.push({ url: `${base}/${f}`, name: f });
  return urls;
}

async function main() {
  if (fs.existsSync(DEST) && await testEngine(DEST)) { console.log('Stockfish déjà installé.'); return; }
  for (const c of await candidates()) {
    const tmp = path.join(DIR, 'tmp');
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    try {
      console.log(`Téléchargement : ${c.name}`);
      const r = await fetch(c.url, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(300000) });
      if (!r.ok) { console.log(`  indisponible (${r.status})`); continue; }
      const file = path.join(tmp, path.basename(new URL(c.url).pathname));
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      const x = path.join(tmp, 'x'); fs.mkdirSync(x);
      if (/\.(tar|tgz|gz|zip)$/i.test(file)) execFileSync('tar', ['-xf', file, '-C', x]);
      else fs.copyFileSync(file, path.join(x, 'stockfish'));
      for (const bin of findBinaries(x)) {
        fs.chmodSync(bin, 0o755);
        let name = await testEngine(bin);
        if (!name && process.platform === 'darwin') { try { execFileSync('codesign', ['--force', '-s', '-', bin]); name = await testEngine(bin); } catch {} }
        if (name) {
          fs.copyFileSync(bin, DEST); fs.chmodSync(DEST, 0o755);
          for (const n of fs.readdirSync(path.dirname(bin))) if (n.endsWith('.nnue')) fs.copyFileSync(path.join(path.dirname(bin), n), path.join(DIR, n));
          fs.rmSync(tmp, { recursive: true, force: true });
          console.log(`✅ ${name} installé.`);
          return;
        }
      }
      console.log('  ce fichier ne fonctionne pas sur ce Mac, essai suivant…');
    } catch (e) { console.log('  échec : ' + e.message); }
  }
  fs.rmSync(path.join(DIR, 'tmp'), { recursive: true, force: true });
  console.error('❌ Impossible d\'installer Stockfish. Vérifie ta connexion internet puis relance.');
  process.exit(1);
}
main();
