import { Chess } from './vendor/chess.js';

// ---------- utilitaires ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Mac : l'API est servie par le serveur local. Téléphone (version web) : tout tourne dans la page (window.LOCAL).
const WEB = /[?&]web=1/.test(location.search) || (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) && !/^192\.168\.|^10\./.test(location.hostname));
let LOCAL = null;
const parseApi = (u) => { const x = new URL(u, location.href); return { path: x.pathname.replace(/^.*\/api\//, '/api/'), q: Object.fromEntries(x.searchParams) }; };
const api = async (u, opt = {}) => {
  if (LOCAL) {
    const { path, q } = parseApi(u);
    const r = await LOCAL.route(opt.method || 'GET', path, q, opt.body ? JSON.parse(opt.body) : {}, {});
    if (!r) throw new Error('Introuvable');
    if (r.status >= 400) throw new Error((r.json && r.json.error) || 'Erreur');
    return r.json;
  }
  const r = await fetch(u, opt); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Erreur'); return j;
};
// flux de progression (EventSource sur le Mac, appel direct sur téléphone)
function stream(u) {
  if (!LOCAL) return new EventSource(u);
  const ls = {}; const closers = []; let closed = false;
  const es = { addEventListener: (ev, fn) => { (ls[ev] = ls[ev] || []).push(fn); }, close: () => { if (closed) return; closed = true; closers.forEach((f) => { try { f(); } catch {} }); }, onerror: null };
  const { path, q } = parseApi(u);
  setTimeout(() => {
    LOCAL.route('GET', path, q, {}, { emit: (ev, data) => { if (!closed) (ls[ev] || []).forEach((fn) => fn({ data: JSON.stringify(data) })); }, onClose: (f) => closers.push(f) })
      .catch((e) => { if (!closed) (ls.fail || []).forEach((fn) => fn({ data: JSON.stringify({ error: e.message }) })); });
  }, 0);
  return es;
}
const view = () => $('#view');
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms); }

const CLS = {
  brilliant: { fr: 'Brillant', sym: '!!' }, great: { fr: 'Très bon', sym: '!' }, best: { fr: 'Meilleur', sym: '★' },
  excellent: { fr: 'Excellent', sym: '👍' }, good: { fr: 'Bon', sym: '✓' }, book: { fr: 'Théorie', sym: '📖' },
  inaccuracy: { fr: 'Imprécision', sym: '?!' }, mistake: { fr: 'Erreur', sym: '?' }, miss: { fr: 'Occasion manquée', sym: '✗' },
  blunder: { fr: 'Gaffe', sym: '??' },
};
const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
const PHRASE = {
  brilliant: 'est brillant', great: 'est un très bon coup', best: 'est le meilleur coup', excellent: 'est excellent', good: 'est un bon coup',
  book: 'est un coup théorique', inaccuracy: 'est une imprécision', mistake: 'est une erreur', miss: 'est une occasion manquée', blunder: 'est une gaffe',
};
const icon = (cls) => `<span class="ic-cls c-${cls}" title="${CLS[cls].fr}">${CLS[cls].sym}</span>`;
const FIG = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞' };
const fig = (san) => esc(san).replace(/^([KQRBN])/, (m) => `<span class="fig">${FIG[m]}</span>`).replace(/=([QRBN])/, (_, p) => `=<span class="fig">${FIG[p]}</span>`);
const richText = (s) => esc(s).replace(/\[\[(.+?)\]\]/g, (_, m) => `<b class="mv">${fig(m.replace(/&amp;/g, '&'))}</b>`);
function evalText(e) {
  if (!e) return '0.00';
  if (e.mate !== undefined && e.mate !== null) {
    if (e.mate === 0) return e.winner ? (e.winner === 'w' ? '1-0' : '0-1') : '½-½';
    return 'M' + Math.abs(e.mate);
  }
  const v = e.cp / 100; return (v > 0 ? '+' : '') + v.toFixed(2);
}
const evalWhiteBetter = (e) => !e ? true : e.mate !== undefined && e.mate !== null ? (e.mate === 0 ? e.winner !== 'b' : e.mate > 0) : e.cp >= 0;
function winPct(e) {
  if (!e) return 50;
  if (e.mate !== undefined && e.mate !== null) { if (e.mate === 0) return e.winner === 'w' ? 100 : e.winner === 'b' ? 0 : 50; return e.mate > 0 ? 100 : 0; }
  const cp = Math.max(-1000, Math.min(1000, e.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
function numberedLine(fen, sans) {
  const f = fen.split(' '); let n = parseInt(f[5] || '1', 10); let w = f[1] === 'w';
  return sans.map((s, i) => { const t = (w ? `${n}. ` : i === 0 ? `${n}… ` : '') + fig(s); if (!w) n++; w = !w; return t; }).join(' ');
}
const plainLine = (fen, sans) => numberedLine(fen, sans).replace(/<[^>]+>/g, '').replace(/[♚♛♜♝♞]/g, (c) => ({ '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N' }[c]));
function frSan(san) { return san.replace(/^K/, 'R').replace(/^Q/, 'D').replace(/^R/, 'T').replace(/^B/, 'F').replace(/^N/, 'C').replace(/=Q/, '=D').replace(/=R/, '=T').replace(/=B/, '=F').replace(/=N/, '=C'); }
const sideFr = (c) => (c === 'w' ? 'Blancs' : 'Noirs');

// ---------- état ----------
const S = { settings: {}, profile: null, games: null, analyses: {}, tab: 'all', q: '', sort: 'desc', shown: 30, loading: null };

// ---------- échiquier ----------
class Board {
  constructor(el, { onMove } = {}) {
    this.el = el; this.onMove = onMove; this.orient = 'w'; this.fen = new Chess().fen(); this.sel = null; this.opts = {};
    el.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
  }
  xy(sq) { const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1; return this.orient === 'w' ? [f, 7 - r] : [7 - f, r]; }
  sqAt(x, y) {
    const b = this.el.getBoundingClientRect(); const s = b.width / 8;
    let f = Math.floor((x - b.left) / s), r = Math.floor((y - b.top) / s);
    if (f < 0 || f > 7 || r < 0 || r > 7) return null;
    if (this.orient === 'w') r = 7 - r; else f = 7 - f;
    return String.fromCharCode(97 + f) + (r + 1);
  }
  set(fen, opts = {}) {
    this.fen = fen; this.opts = opts; this.sel = null; this.render();
    const a = opts.anim; if (!a) return;
    const moves = [[a.from, a.to]];
    if (a.piece === 'k' && Math.abs(a.from.charCodeAt(0) - a.to.charCodeAt(0)) === 2) {
      const r = a.to[1]; moves.push(a.to[0] === 'g' ? ['h' + r, 'f' + r] : ['a' + r, 'd' + r]);
    }
    for (let [from, to] of moves) {
      if (a.back) [from, to] = [to, from];
      const el = this.el.querySelector(`.pc[data-sq="${to}"]`); if (!el) continue;
      const [x1, y1] = this.xy(from), [x2, y2] = this.xy(to);
      el.style.transition = 'none';
      el.style.transform = `translate(${(x1 - x2) * 100}%,${(y1 - y2) * 100}%)`;
      el.getBoundingClientRect();
      el.style.transition = 'transform .2s cubic-bezier(.3,.7,.4,1)';
      el.style.transform = '';
    }
    if (a.captured && !a.back) {
      const [x, y] = this.xy(a.capSq || a.to);
      const g = document.createElement('div'); g.className = 'pc ghost';
      g.style.cssText = `left:${x * 12.5}%;top:${y * 12.5}%;background-image:url(pieces/${a.color === 'w' ? 'b' : 'w'}${a.captured.toUpperCase()}.svg)`;
      this.el.appendChild(g); setTimeout(() => g.remove(), 260);
    }
  }
  render() {
    const c = new Chess(this.fen); this.chess = c;
    const o = this.opts; const hl = new Set(o.last ? [o.last.from, o.last.to] : []);
    let legal = [];
    if (this.sel) legal = c.moves({ square: this.sel, verbose: true });
    const targets = new Map(legal.map((m) => [m.to, m]));
    let h = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const file = this.orient === 'w' ? f : 7 - f, rank = this.orient === 'w' ? 7 - r : r;
      const sq = String.fromCharCode(97 + file) + (rank + 1);
      const light = (file + rank) % 2 === 1;
      let cls = 'sq ' + (light ? 'l' : 'd');
      if (hl.has(sq)) cls += ' hl';
      if (this.sel === sq) cls += ' sel';
      if (targets.has(sq)) cls += c.get(sq) ? ' cap' : ' dot';
      let co = '';
      if (r === 7) co += `<span class="co f">${String.fromCharCode(97 + file)}</span>`;
      if (f === 0) co += `<span class="co r">${rank + 1}</span>`;
      h += `<div class="${cls}" style="left:${f * 12.5}%;top:${r * 12.5}%">${co}</div>`;
    }
    for (const row of c.board()) for (const p of row) if (p) {
      const [x, y] = this.xy(p.square);
      h += `<div class="pc" data-sq="${p.square}" style="left:${x * 12.5}%;top:${y * 12.5}%;background-image:url(pieces/${p.color}${p.type.toUpperCase()}.svg)"></div>`;
    }
    if (o.arrows && o.arrows.length) {
      h += '<svg viewBox="0 0 8 8">';
      for (const a of o.arrows) h += this.arrow(a.from, a.to, a.color || 'rgba(150,190,70,.85)');
      h += '</svg>';
    }
    if (o.badge) {
      const [x, y] = this.xy(o.badge.sq);
      h += `<div class="badge c-${o.badge.cls}" style="left:${x === 7 ? 'calc(100% - var(--sq) * .44)' : `calc(${(x + 1) * 12.5}% - var(--sq) * .3)`};top:${y === 0 ? '2px' : `calc(${y * 12.5}% - var(--sq) * .12)`}">${CLS[o.badge.cls].sym}</div>`;
    }
    this.el.innerHTML = h;
  }
  arrow(from, to, color) {
    const [x1, y1] = this.xy(from), [x2, y2] = this.xy(to);
    const ax = x1 + .5, ay = y1 + .5, bx = x2 + .5, by = y2 + .5;
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
    const hw = .3, hl = .44, sw = .17;
    const ex = bx - ux * hl, ey = by - uy * hl, px = -uy, py = ux;
    const sx = ax + ux * .25, sy = ay + uy * .25;
    const pts = [[sx + px * sw / 2, sy + py * sw / 2], [ex + px * sw / 2, ey + py * sw / 2], [ex + px * hw, ey + py * hw], [bx - ux * .08, by - uy * .08], [ex - px * hw, ey - py * hw], [ex - px * sw / 2, ey - py * sw / 2], [sx - px * sw / 2, sy - py * sw / 2]];
    return `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${color}" stroke="rgba(0,0,0,.35)" stroke-width=".03" stroke-linejoin="round"/>`;
  }
  down(e) {
    if (!this.onMove || e.button !== 0) return;
    const sq = this.sqAt(e.clientX, e.clientY); if (!sq) return;
    const p = this.chess.get(sq);
    if (this.sel && this.sel !== sq && this.tryMove(this.sel, sq)) return;
    if (p && p.color === this.chess.turn()) {
      this.sel = sq; this.render();
      const el = this.el.querySelector(`.pc[data-sq="${sq}"]`);
      if (el) { this.drag = { el, sq, x0: e.clientX, y0: e.clientY, moved: false }; el.classList.add('drag'); }
    } else if (this.sel) { this.sel = null; this.render(); }
  }
  move(e) {
    if (!this.drag) return;
    const d = this.drag; const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    d.el.style.transform = `translate(${dx}px,${dy}px)`;
  }
  up(e) {
    if (!this.drag) return;
    const d = this.drag; this.drag = null;
    const sq = this.sqAt(e.clientX, e.clientY);
    if (d.moved && sq && sq !== d.sq && this.tryMove(d.sq, sq)) return;
    d.el.classList.remove('drag'); d.el.style.transform = '';
  }
  tryMove(from, to) {
    const legal = this.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (!legal.length) return false;
    if (legal[0].promotion) { this.askPromo(from, to); return true; }
    this.sel = null; this.dropped = true; this.onMove(from + to); return true;
  }
  askPromo(from, to) {
    const color = this.chess.turn(); const [x, y] = this.xy(to);
    const box = document.createElement('div'); box.className = 'promo';
    box.style.left = x * 12.5 + '%'; box.style[y < 4 ? 'top' : 'bottom'] = '0';
    for (const p of ['q', 'n', 'r', 'b']) {
      const d = document.createElement('div'); d.style.backgroundImage = `url(pieces/${color}${p.toUpperCase()}.svg)`;
      d.onpointerdown = (ev) => { ev.stopPropagation(); box.remove(); this.sel = null; this.onMove(from + to + p); };
      box.appendChild(d);
    }
    this.el.appendChild(box);
  }
}

// ---------- sons (synthétisés) ----------
let AC = null;
function sound(kind) {
  if (S.settings.sound === false) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const t = AC.currentTime;
    const hit = (when, freq, dur, vol) => {
      const o = AC.createOscillator(), g = AC.createGain(), f = AC.createBiquadFilter();
      o.type = 'triangle'; o.frequency.setValueAtTime(freq, when); o.frequency.exponentialRampToValueAtTime(freq * .55, when + dur);
      f.type = 'lowpass'; f.frequency.value = 2400;
      g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(vol, when + .004); g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(f); f.connect(g); g.connect(AC.destination); o.start(when); o.stop(when + dur + .02);
    };
    if (kind === 'capture') { hit(t, 520, .07, .5); hit(t + .045, 380, .09, .55); }
    else if (kind === 'check') { hit(t, 700, .08, .45); hit(t + .07, 980, .12, .35); }
    else if (kind === 'end') { hit(t, 520, .12, .4); hit(t + .12, 660, .12, .4); hit(t + .24, 880, .25, .4); }
    else hit(t, 460, .08, .5);
  } catch {}
}
const soundFor = (san) => (/#/.test(san) ? 'end' : /\+/.test(san) ? 'check' : /x/.test(san) ? 'capture' : 'move');

// ---------- miniatures ----------
function thumb(fen, flip) {
  const cells = [];
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++, f++) cells.push(`<i class="${(r + f) % 2 ? 'd' : 'l'}"></i>`); }
      else { const c = ch === ch.toUpperCase() ? 'w' : 'b'; cells.push(`<i class="${(r + f) % 2 ? 'd' : 'l'}" style="background-image:url(pieces/${c}${ch.toUpperCase()}.svg)"></i>`); f++; }
    }
  });
  if (flip) cells.reverse();
  return `<div class="thumb">${cells.join('')}</div>`;
}
function tcLabel(g) {
  const tc = g.timeControl || '';
  if (g.timeClass === 'daily') { const d = parseInt(tc.split('/')[1] || '86400', 10) / 86400; return `${d} jour${d > 1 ? 's' : ''}`; }
  const [base, inc] = tc.split('+').map(Number);
  if (inc) return `${base >= 60 ? base / 60 : base + 's'} | ${inc}`;
  return base >= 60 ? `${base / 60} min` : `${base} s`;
}
const TC_ICON = { rapid: '⏱', blitz: '⚡', bullet: '•', daily: '☀' };
const fmtDate = (t) => new Date(t * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const flag = (cc) => cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '';

// ---------- serveur injoignable : on réessaie tout seul ----------
async function serverDown(again) {
  const box = $('#games') || view();
  let tries = 0;
  const tick = async () => {
    tries++;
    try { const r = await fetch('/api/ping', { cache: 'no-store' }); if (r.ok) { toast('Reconnecté ✅'); return again(); } } catch {}
    box.innerHTML = `<div class="err">${tries < 6 ? 'Connexion au serveur interrompue… nouvelle tentative' : 'L\'appli ne tourne plus sur ton Mac.<br><span class="muted">Relance-la en cliquant sur « Analyse Échecs » dans le Dock : cette page se reconnectera toute seule.</span>'}<br><br><div class="spinner"></div></div>`;
    setTimeout(tick, 2500);
  };
  tick();
}

// ---------- synchronisation ----------
async function doSync() {
  const btn = $('#sync'); if (btn.classList.contains('busy')) return;
  if (!S.settings.user) { location.hash = '#/'; return; }
  btn.classList.add('busy'); $('#sync .stx').textContent = 'Synchronisation…';
  S.syncWas = true;
  try {
    const p = api('/api/sync?user=' + encodeURIComponent(S.settings.user), { method: 'POST' });
    setTimeout(pollSync, 300); // affiche la barre pendant la récupération
    const r = await p;
    const pl = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
    toast((r.newGames ? `${pl(r.newGames, 'nouvelle')} ${pl(r.newGames, 'partie').split(' ')[1]} récupérée${r.newGames > 1 ? 's' : ''}` : 'Pas de nouvelle partie')
      + (r.queued ? ` · ${pl(r.queued, 'partie')} à analyser en profondeur ${r.depth || S.SD}` : ` · tout est déjà analysé en profondeur ${S.SD} ✅`), 5000);
    S.games = null; S.loading = null;
    try { S.analyses = await api('/api/analyses'); } catch {}
    S.syncQueue = (r.status && r.status.queue) || [];
    route();
    pollSync();
  } catch (e) { toast('Synchronisation impossible : ' + e.message, 5000); }
  btn.classList.remove('busy'); $('#sync .stx').textContent = 'Synchroniser';
}
async function pollSync() {
  clearTimeout(S.syncT);
  let st; try { st = await api('/api/auto?task=sync&user=' + encodeURIComponent(S.settings.user || '')); } catch { S.syncT = setTimeout(pollSync, 5000); return; }
  const box = $('#syncst'), ban = $('#syncbanner'), btn = $('#sync');
  S.syncQueue = st.queue || [];
  const show = (side, banner) => { box.innerHTML = side; box.classList.add('on'); ban.innerHTML = banner; ban.classList.add('on'); document.body.classList.add('syncing'); };
  if (st.fetching) {
    btn.classList.add('busy');
    show('<div>Récupération de tes parties…</div><div class="progress mini indet"><i></i></div>',
      '<div class="sb-t"><span class="sb-ic">⟳</span> <b>Synchronisation</b> · récupération de tes dernières parties sur chess.com…</div><div class="progress indet"><i></i></div>');
    S.syncWas = true; S.syncT = setTimeout(pollSync, 1000); return;
  }
  btn.classList.remove('busy');
  if (st.enabled && st.total && st.done < st.total) {
    const c = st.current;
    // progression fine : parties finies + avancement de la partie en cours
    const frac = st.done + (c && c.total ? c.done / c.total : 0);
    const pct = Math.round((100 * frac) / st.total);
    const cur = c ? `${esc(c.white)} – ${esc(c.black)}${c.total ? ` · coup ${Math.min(c.done + 1, c.total)}/${c.total}` : ''}` : '';
    show(`<div>Analyse prof. ${st.depth} · <b>${st.done}/${st.total}</b></div><div class="progress mini"><i style="width:${pct}%"></i></div>`
      + (cur ? `<div class="syncur">${cur}</div>` : '') + (st.etaSec ? `<div class="syncur">encore ~${fmtDur(st.etaSec)}</div>` : ''),
      `<div class="sb-t"><span class="sb-ic">⟳</span> <b>Analyse de tes dernières parties</b> (profondeur ${st.depth}) · <b>${st.done}/${st.total}</b> · ${pct} %${cur ? ` <span class="muted">· ${cur}</span>` : ''}${st.etaSec ? ` <span class="muted">· encore ~${fmtDur(st.etaSec)}</span>` : ''}${st.paused ? ` <span class="muted">· ⏸ en pause pendant que tu analyses une partie</span>` : ''}</div><div class="progress"><i style="width:${pct}%"></i></div>`);
    if (st.done !== S.syncDone) { S.syncDone = st.done; try { S.analyses = await api('/api/analyses'); } catch {} if ((location.hash === '' || location.hash === '#/') && S.games) renderGames(); refreshInsights(); refreshBrilliants(); refreshTraining(); }
    S.syncWas = true; S.syncT = setTimeout(pollSync, 2000); return;
  }
  if (S.syncWas) {
    S.syncWas = false; S.syncDone = undefined;
    const r = st.result || {};
    const msg = r.error ? `⚠ ${esc(r.error)}` : `✅ Tout est à jour${r.newGames ? ` · ${r.newGames} nouvelle${r.newGames > 1 ? 's' : ''} partie${r.newGames > 1 ? 's' : ''}` : ''}`;
    box.innerHTML = `<div>${msg}</div>`; box.classList.add('on');
    ban.innerHTML = `<div class="sb-t">${msg}${r.error ? '' : ` — tes dernières parties sont analysées en profondeur ${S.SD}`}</div>`;
    try { S.analyses = await api('/api/analyses'); } catch {}
    if ((location.hash === '' || location.hash === '#/') && S.games) { S.games = null; S.loading = null; route(); }
    refreshInsights(); refreshBrilliants(); refreshTraining();
    setTimeout(() => { box.classList.remove('on'); box.innerHTML = ''; ban.classList.remove('on'); document.body.classList.remove('syncing'); }, 5000);
  }
}
function refreshBrilliants() { if (location.hash.startsWith('#/brillants') && S.brefresh) S.brefresh(true); }

// ---------- vues ----------
function setNav(k) { document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.nav === k)); }

function viewHello(msg) {
  setNav('parties');
  view().innerHTML = `<div class="card hello"><h1>Bienvenue 👋</h1><p>Tape ton pseudo chess.com : l'appli récupère toutes tes parties terminées depuis la création de ton compte.</p>
  <form class="field" id="f"><input id="u" placeholder="Pseudo chess.com" value="${esc(S.settings.user || '')}" autofocus><button class="btn green">Valider</button></form>
  ${msg ? `<p class="err">${esc(msg)}</p>` : ''}</div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const u = $('#u').value.trim(); if (!u) return;
    S.settings = await api('/api/settings', { method: 'POST', body: JSON.stringify({ user: u }) });
    S.profile = null; S.games = null; location.hash = '#/'; route();
    doSync(); // première synchronisation : récupère et analyse tes dernières parties
  };
}

async function loadProfile() {
  if (S.profile && S.profile.username.toLowerCase() === S.settings.user.toLowerCase()) return S.profile;
  try { S.profile = await api('/api/profile?user=' + encodeURIComponent(S.settings.user)); } catch { S.profile = { username: S.settings.user }; }
  $('#me').innerHTML = `${S.profile.avatar ? `<img src="${esc(S.profile.avatar)}">` : '♟'} ${esc(S.profile.username)}`;
  return S.profile;
}

function loadGames() {
  if (S.loading) return S.loading;
  S.loading = new Promise((resolve, reject) => {
    const es = stream('/api/games?user=' + encodeURIComponent(S.settings.user));
    es.addEventListener('progress', (e) => { const p = JSON.parse(e.data); const bar = $('#gprog i'); if (bar) bar.style.width = (100 * p.done / p.total) + '%'; const t = $('#gprogt'); if (t) t.textContent = `Récupération de tes parties… ${p.done}/${p.total} mois`; });
    es.addEventListener('done', (e) => { es.close(); S.games = JSON.parse(e.data); S.loading = null; resolve(S.games); });
    es.addEventListener('fail', (e) => { es.close(); S.loading = null; reject(new Error(JSON.parse(e.data).error)); });
    es.onerror = () => { es.close(); S.loading = null; reject(new Error('CONNEXION')); };
  });
  return S.loading;
}

async function viewGames() {
  setNav('parties');
  if (!S.settings.user) return viewHello();
  if (!S.profile) view().innerHTML = `<div class="wrap"><div class="card anaload"><div class="spinner"></div><h3>Chargement de ton profil…</h3></div></div>`;
  const p = await loadProfile();
  if (!location.hash.match(/^(#\/?)?$/)) return; // on a changé de page entre-temps
  const joined = p.joined ? new Date(p.joined * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  view().innerHTML = `<div class="wrap">
    <div class="card">
      <div class="profile">
        ${p.avatar ? `<img class="avatar" src="${esc(p.avatar)}">` : '<div class="avatar">♟</div>'}
        <div><h1>${esc(p.username)} <span>${flag(p.country)}</span></h1>
        <div class="status">${p.name ? esc(p.name) : 'Joueur chess.com'}</div>
        <div class="meta">${joined ? `<span>Inscription le <b>${joined}</b></span>` : ''}<span id="cnt"></span></div></div>
        <a class="btn edit" href="#/reglages">Changer de joueur</a>
      </div>
      <div class="ptabs"><a data-ptab="games" class="${S.ptab !== 'stats' ? 'on' : ''}">Parties</a><a data-ptab="stats" class="${S.ptab === 'stats' ? 'on' : ''}">Statistiques</a></div>
    </div>
    <div class="card games" id="games"><div class="empty"><div id="gprogt">Récupération de tes parties…</div><div class="progress" id="gprog"><i></i></div></div></div>
  </div>`;
  try {
    if (!S.games) await loadGames();
    try { S.analyses = await api('/api/analyses'); } catch {}
    view().querySelectorAll('[data-ptab]').forEach((t) => t.onclick = () => { S.ptab = t.dataset.ptab; view().querySelectorAll('[data-ptab]').forEach((x) => x.classList.toggle('on', x === t)); S.ptab === 'stats' ? renderStats() : renderGames(); });
    S.ptab === 'stats' ? renderStats() : renderGames();
  } catch (e) {
    if (e.message === 'CONNEXION') return serverDown(() => viewGames());
    $('#games').innerHTML = `<div class="err">${esc(e.message)}<br><br><button class="btn" id="retry">Réessayer</button> <a class="btn" href="#/reglages">Vérifier le pseudo</a></div>`;
    $('#retry').onclick = () => viewGames();
  }
}

function filtered() {
  let g = S.games || [];
  if (S.tab !== 'all') g = g.filter((x) => x.timeClass === S.tab);
  if (S.q) { const q = S.q.toLowerCase(); g = g.filter((x) => x.white.name.toLowerCase().includes(q) || x.black.name.toLowerCase().includes(q) || (x.opening || '').toLowerCase().includes(q)); }
  if (S.sort === 'asc') g = [...g].reverse();
  return g;
}

function gameRow(g) {
  const meWin = g.outcome;
  const sw = g.white.result === 'win' ? '1' : g.outcome === 'draw' ? '½' : '0';
  const sb = g.black.result === 'win' ? '1' : g.outcome === 'draw' ? '½' : '0';
  const a = S.analyses[g.id];
  const mk = meWin === 'win' ? '<span class="mk win">+</span>' : meWin === 'loss' ? '<span class="mk loss">−</span>' : '<span class="mk draw">=</span>';
  return `<div class="grow" data-id="${esc(g.id)}">
    ${thumb(g.fen, g.me === 'b')}
    <div class="tc"><span class="ic ${g.timeClass}">${TC_ICON[g.timeClass] || '⏱'}</span>${tcLabel(g)}</div>
    <div><div class="players">
      <div class="pl"><span class="col w"></span><b>${esc(g.white.name)}</b><span class="r">(${g.white.rating})</span></div>
      <div class="pl"><span class="col b"></span><b>${esc(g.black.name)}</b><span class="r">(${g.black.rating})</span></div></div>
      <div class="ginfo">${g.opening ? `<span>📖 ${esc(g.opening)}</span>` : ''}<span>${g.moves} coups</span><span>${esc(g.reason || '')}</span></div></div>
    <div class="res"><div class="sc"><span>${sw}</span><span>${sb}</span></div>${mk}</div>
    <div>${a ? `<div class="gacc"><span>${a.w ?? '–'}</span><span>${a.b ?? '–'}</span></div>` : (S.syncQueue || []).includes(g.id) ? '<span class="inq"><i class="dot"></i>En analyse…</span>' : '<button class="btn">Analyse</button>'}</div>
    <div class="date">${fmtDate(g.end)}</div>
  </div>`;
}

function renderGames() {
  const box = $('#games'); if (!box) return; box.classList.remove('stats');
  const all = filtered();
  const counts = { all: S.games.length };
  for (const g of S.games) counts[g.timeClass] = (counts[g.timeClass] || 0) + 1;
  $('#cnt').innerHTML = `<b>${S.games.length}</b> parties`;
  const tabs = [['all', 'Tout'], ['rapid', 'Rapide'], ['blitz', 'Blitz'], ['bullet', 'Bullet'], ['daily', 'Quotidien']].filter(([k]) => counts[k]);
  box.innerHTML = `<div class="gtabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${l}</button>`).join('')}
      <div class="search"><input id="q" placeholder="🔍 Adversaire ou ouverture" value="${esc(S.q)}"></div></div>
    <div class="gbar"><span>${S.tab === 'all' ? 'Toutes les parties' : tabs.find((t) => t[0] === S.tab)[1]} (${all.length})</span>
      <select id="sort"><option value="desc">Date décroissante</option><option value="asc" ${S.sort === 'asc' ? 'selected' : ''}>Date croissante</option></select></div>
    <div id="rows">${all.slice(0, S.shown).map(gameRow).join('') || '<div class="empty">Aucune partie</div>'}</div>
    ${all.length > S.shown ? '<button class="btn more" id="more">Afficher plus de parties</button>' : ''}`;
  box.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { S.tab = b.dataset.tab; S.shown = 30; renderGames(); });
  $('#q').oninput = (e) => { S.q = e.target.value; S.shown = 30; const pos = e.target.selectionStart; renderGames(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); };
  $('#sort').onchange = (e) => { S.sort = e.target.value; renderGames(); };
  const more = $('#more'); if (more) more.onclick = () => { S.shown += 50; renderGames(); };
  box.querySelectorAll('.grow').forEach((r) => r.onclick = () => { location.hash = '#/partie/' + r.dataset.id; });
}


// ---------- statistiques ----------
const CLASS_FR = { rapid: 'Rapide', blitz: 'Blitz', bullet: 'Bullet', daily: 'Quotidien' };
function wdl(list) { const r = { win: 0, draw: 0, loss: 0 }; for (const g of list) r[g.outcome]++; r.n = list.length; return r; }
function wdlBar(r) {
  const p = (k) => r.n ? (100 * r[k] / r.n) : 0;
  return `<div class="wdl"><div class="bar"><i class="win" style="width:${p('win')}%"></i><i class="draw" style="width:${p('draw')}%"></i><i class="loss" style="width:${p('loss')}%"></i></div>
    <div class="leg"><span class="t-best">${r.win} victoires (${p('win').toFixed(0)} %)</span><span>${r.draw} nulles</span><span class="t-blunder">${r.loss} défaites (${p('loss').toFixed(0)} %)</span></div></div>`;
}
function ratingChart(list) {
  const pts = list.slice().reverse().map((g) => ({ t: g.end, r: g.me === 'w' ? g.white.rating : g.black.rating }));
  if (pts.length < 2) return '';
  const W = 900, H = 200, rs = pts.map((p) => p.r), lo = Math.min(...rs) - 20, hi = Math.max(...rs) + 20;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
  const xy = (p) => [((p.t - t0) / Math.max(1, t1 - t0)) * W, H - ((p.r - lo) / (hi - lo)) * H];
  const line = pts.map((p) => xy(p).map((v) => v.toFixed(1)).join(',')).join(' ');
  const ticks = [lo + 20, Math.round((lo + hi) / 2), hi - 20].map((v) => `<text x="4" y="${(H - ((v - lo) / (hi - lo)) * H - 4).toFixed(0)}">${Math.round(v)}</text>`).join('');
  return `<svg class="rchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="rg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#81b64c" stop-opacity=".45"/><stop offset="1" stop-color="#81b64c" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${H} ${line} ${W},${H}" fill="url(#rg)"/><polyline points="${line}" fill="none" stroke="#81b64c" stroke-width="2.5" vector-effect="non-scaling-stroke"/>${ticks}</svg>`;
}
// courbe simple (temps en abscisse) avec moyenne glissante facultative
function lineChart(pts, { color = '#81b64c', dots = false, avg = 0, min = null, max = null } = {}) {
  if (pts.length < 2) return '';
  const W = 600, H = 170, P = 4;
  const vs = pts.map((p) => p.v);
  const lo = min ?? Math.min(...vs) - 10, hi = max ?? Math.max(...vs) + 10;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  // abscisse par rang (espacement régulier) : plus lisible que le temps réel quand on joue par séries
  const x = (i) => P + (i / (pts.length - 1)) * (W - 2 * P), y = (v) => H - P - ((v - lo) / Math.max(1, hi - lo)) * (H - 2 * P);
  const line = (arr) => arr.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  let h = `<svg class="lchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
  for (const g of [0.25, 0.5, 0.75]) { const v = lo + (hi - lo) * g; h += `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#ffffff12"/><text x="4" y="${y(v) - 3}">${Math.round(v)}</text>`; }
  if (avg) {
    const sm = vs.map((_, i) => { const a = vs.slice(Math.max(0, i - avg + 1), i + 1); return a.reduce((p, q) => p + q, 0) / a.length; });
    h += `<polyline points="${line(vs)}" fill="none" stroke="${color}" stroke-opacity=".35" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`;
    h += `<polyline points="${line(sm)}" fill="none" stroke="${color}" stroke-width="3" vector-effect="non-scaling-stroke"/>`;
  } else {
    h += `<polygon points="${P},${H} ${line(vs)} ${W - P},${H}" fill="${color}" fill-opacity=".14"/><polyline points="${line(vs)}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke"/>`;
  }
  if (dots && pts.length <= 120) h += vs.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.6" fill="${color}"><title>${new Date(pts[i].t * 1000).toLocaleDateString('fr-FR')} : ${v}</title></circle>`).join('');
  h += '</svg>';
  return `<div class="lcwrap">${h}<div class="lcx"><span>${new Date(t0 * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })}</span><span>${new Date(t1 * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })}</span></div></div>`;
}
function renderStats() {
  const box = $('#games'); if (!box) return; box.classList.add('stats');
  const G = S.games || [];
  const classes = Object.keys(CLASS_FR).filter((k) => G.some((g) => g.timeClass === k));
  S.scls = S.scls && classes.includes(S.scls) ? S.scls : classes.sort((a, b) => G.filter((g) => g.timeClass === b).length - G.filter((g) => g.timeClass === a).length)[0];
  const mine = (g) => (g.me === 'w' ? g.white.rating : g.black.rating);
  const cards = classes.map((k) => {
    const l = G.filter((g) => g.timeClass === k); const r = wdl(l);
    return `<div class="scard ${S.scls === k ? 'on' : ''}" data-scls="${k}"><div class="sc-h"><span class="ic ${k}">${TC_ICON[k]}</span>${CLASS_FR[k]}</div><div class="sc-r">${mine(l[0])}</div>
      <div class="sc-s">Meilleur : ${Math.max(...l.map(mine))} · ${r.n} parties</div></div>`;
  }).join('');
  const sel = G.filter((g) => g.timeClass === S.scls);
  const ops = {};
  for (const g of G) { if (!g.opening) continue; const k = g.opening.split(' ').slice(0, 3).join(' '); (ops[k] = ops[k] || []).push(g); }
  const topOps = Object.entries(ops).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
  const accs = Object.entries(S.analyses).map(([id, a]) => { const g = G.find((x) => x.id === id); return g ? a[g.me] : null; }).filter((x) => x != null);
  const avgAcc = accs.length ? (accs.reduce((a, b) => a + b, 0) / accs.length).toFixed(1) : null;
  box.innerHTML = `<div class="spad">
    <div class="scards">${cards}</div>
    <h3>Évolution de ton classement · ${CLASS_FR[S.scls] || ''}</h3>${ratingChart(sel)}
    <div class="sgrid">
      <div><h3>Résultats (${G.length} parties)</h3>${wdlBar(wdl(G))}
        <h3>Avec les Blancs</h3>${wdlBar(wdl(G.filter((g) => g.me === 'w')))}
        <h3>Avec les Noirs</h3>${wdlBar(wdl(G.filter((g) => g.me === 'b')))}
        ${avgAcc ? `<h3>Précision moyenne</h3><div class="bigacc">${avgAcc} %<small> sur ${accs.length} partie${accs.length > 1 ? 's' : ''} analysée${accs.length > 1 ? 's' : ''}</small></div>` : ''}</div>
      <div><h3>Tes ouvertures les plus jouées</h3><table class="ops">${topOps.map(([k, l]) => { const r = wdl(l); return `<tr><td>📖 ${esc(k)}</td><td class="r">${l.length}</td><td class="r"><span class="t-best">${Math.round(100 * r.win / r.n)} %</span></td></tr>`; }).join('')}</table></div>
    </div></div>`;
  box.querySelectorAll('[data-scls]').forEach((c) => c.onclick = () => { S.scls = c.dataset.scls; renderStats(); });
}


// ---------- coups brillants ----------
const fmtDur = (sec) => { if (sec == null) return '…'; const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')}` : `${Math.max(1, m)} min`; };
function miniBoard(fen, mv, flip, cls) {
  const rows = fen.split(' ')[0].split('/'); const cells = [];
  rows.forEach((row, r) => { let f = 0; for (const ch of row) {
    if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++, f++) cells.push({ r, f }); }
    else { cells.push({ r, f, p: (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase() }); f++; } } });
  const sqName = (c) => 'abcdefgh'[c.f] + (8 - c.r);
  let list = flip ? cells.slice().reverse() : cells;
  return `<div class="mini">${list.map((c, i) => {
    const sq = sqName(c); const hl = sq === mv.from || sq === mv.to;
    const badge = sq === mv.to ? `<b class="ic-cls c-${cls}">${CLS[cls].sym}</b>` : '';
    return `<i class="${(c.r + c.f) % 2 ? 'd' : 'l'} ${hl ? 'h' : ''}" ${c.p ? `style="background-image:url(pieces/${c.p}.svg)"` : ''}>${badge}</i>`;
  }).join('')}</div>`;
}
function autoBox(a) {
  const pct = a.total ? Math.round(100 * a.done / a.total) : 0;
  const scan = a.mode !== 'full';
  const c = a.current;
  const cur = c ? `${a.paused ? '⏸ ' : '<i class="dot"></i>'}Partie en cours : <b>${esc(c.white)} – ${esc(c.black)}</b>${c.total ? ` · coup ${Math.min(c.done + 1, c.total)}/${c.total}` : ' · préparation…'}${a.secPerGame ? ` · ≈ ${a.secPerGame < 60 ? Math.round(a.secPerGame) + ' s' : fmtDur(Math.round(a.secPerGame))} par partie` : ''}` : (a.enabled && a.total && a.done >= a.total ? 'Toutes tes parties sont passées en revue ✅ (les nouvelles le seront automatiquement)' : a.enabled ? '<i class="dot"></i>Démarrage…' : '');
  const curBar = c && c.total ? `<div class="progress mini cur"><i style="width:${Math.round(100 * c.done / c.total)}%"></i></div>` : '';
  return `<div class="autobox card">
    <div class="ab-top"><div>${a.total ? `<b>${a.done} / ${a.total}</b> parties ${scan ? 'passées en revue' : 'analysées'} <span class="muted">(${pct} %)</span>` : `<b>${a.done}</b> partie${a.done > 1 ? 's' : ''} passée${a.done > 1 ? 's' : ''} en revue`}</div>
      <div class="ab-ctl"><select id="amode" title="Type d'analyse automatique">
        <option value="scan" ${scan ? 'selected' : ''}>⚡ Chasse aux coups brillants (rapide)</option>
        <option value="full" ${!scan ? 'selected' : ''}>Analyse complète de chaque partie (lent)</option></select>
      ${scan ? '' : `<select id="adepth" title="Profondeur"><option value="14" ${a.depth == 14 ? 'selected' : ''}>Prof. 14 (rapide)</option><option value="18" ${a.depth == 18 ? 'selected' : ''}>Prof. 18</option><option value="22" ${a.depth == 22 ? 'selected' : ''}>Prof. 22 (très lent)</option></select>`}
      <button class="btn ${a.enabled ? '' : 'green'}" id="atoggle">${a.enabled ? '⏸ Mettre en pause' : '▶ Lancer la recherche'}</button></div></div>
    <div class="progress"><i style="width:${pct}%"></i></div>
    <div class="muted small2 abcur">${cur}${a.enabled && a.etaSec && a.done < a.total ? ` · tout finir : <b>${fmtDur(a.etaSec)}</b>` : ''}</div>${curBar}
    ${a.paused ? `<div class="abwarn">⏸ En pause : ${esc(a.paused)}</div>` : ''}${a.error ? `<div class="abwarn">⚠ ${esc(a.error)}</div>` : ''}
    ${!scan && a.depth >= 18 && a.enabled ? `<div class="muted small2">💡 En profondeur ${a.depth}, chaque partie prend plusieurs minutes. La profondeur 14 est environ 5 à 10 fois plus rapide et suffit pour le bilan, la précision et les coups brillants (tu peux toujours réanalyser une partie plus en profondeur en l'ouvrant).</div>` : ''}
    ${a.recent ? `<div class="muted small2">⚙️ En parallèle : analyse de tes 50 dernières parties pour les Insights (${a.recent.done}/${a.recent.total}). Les deux avancent à tour de rôle.</div>` : ''}
    <div class="muted small2">${scan ? 'La chasse rapide ne fait vérifier par Stockfish que tes coups où une pièce est laissée en prise (un coup brillant est toujours un sacrifice) : c\'est bien plus rapide que d\'analyser chaque partie en entier.' : 'Chaque partie est analysée en entier (bilan complet, précision, tous les types de coups).'} Ça tourne en arrière-plan tant que l'appli est ouverte, se met en pause quand tu analyses une partie, et reprend où ça s'était arrêté.</div></div>`;
}
async function viewBrilliants() {
  setNav('brillants');
  if (!S.settings.user) return viewHello();
  loadProfile().catch(() => {});
  view().innerHTML = `<div class="wrap"><div class="card bhead"><div class="bh-ic">!!</div><div><h1>Mes coups brillants</h1><p class="muted">Tous les coups « Brillant » trouvés par Stockfish dans tes parties, depuis la création de ton compte.</p></div></div>
    <div id="autob"></div><div id="verb"></div><div id="bfil"></div><div id="blist" class="bgrid"><div class="empty"><div class="spinner"></div></div></div></div>`;
  S.bshow = S.bshow || 'brilliant';
  let last = '';
  const refresh = async () => {
    if (!$('#blist')) return clearInterval(S.btimer);
    let d; try { d = await api('/api/brilliants?user=' + encodeURIComponent(S.settings.user)); } catch { return; }
    $('#autob').innerHTML = autoBox(d.auto);
    $('#atoggle').onclick = async () => { await api('/api/auto', { method: 'POST', body: JSON.stringify({ task: d.auto.task, enabled: !d.auto.enabled }) }); last = ''; refresh(); };
    const ad = $('#adepth'); if (ad) ad.onchange = async (e) => { await api('/api/auto', { method: 'POST', body: JSON.stringify({ depth: +e.target.value }) }); toast('Profondeur enregistrée pour les prochaines parties'); };
    $('#amode').onchange = async (e) => { await api('/api/auto', { method: 'POST', body: JSON.stringify({ mode: e.target.value }) }); last = ''; refresh(); };
    const v = d.verify;
    if (v) $('#verb').innerHTML = v.pending || v.current
      ? `<div class="verbox card"><span class="vspin">⟳</span> <b>Vérification en profondeur ${v.depth}</b> · ${v.pending} coup${v.pending > 1 ? 's' : ''} brillant${v.pending > 1 ? 's' : ''} à confirmer${v.current ? ` · en cours : <b class="mv">${fig(v.current.san)}</b>` : ''}${v.etaSec ? ` · encore ~${fmtDur(v.etaSec)}` : ''}${v.done ? ` <span class="muted">· ${v.done - v.rejected} confirmé${v.done - v.rejected > 1 ? 's' : ''}, ${v.rejected} écarté${v.rejected > 1 ? 's' : ''} depuis le lancement</span>` : ''}
        <div class="muted small2">Les coups brillants trouvés rapidement sont revérifiés un par un, en arrière-plan, à la profondeur maximale de Stockfish. Ceux qui ne tiennent pas sont retirés.</div></div>`
      : (v.done ? `<div class="verbox card ok">✅ Tous tes coups brillants sont vérifiés en profondeur ${v.depth}${v.rejected ? ` (${v.rejected} écarté${v.rejected > 1 ? 's' : ''} depuis le lancement)` : ''}.</div>` : '');
    const nB = d.items.filter((x) => x.cls === 'brilliant').length, nG = d.items.length - nB;
    const sig = d.items.length + S.bshow + d.items.filter((x) => x.verified).length;
    if (sig === last) return; last = sig;
    $('#bfil').innerHTML = `<div class="bfil"><button data-f="brilliant" class="${S.bshow === 'brilliant' ? 'on' : ''}">${icon('brilliant')} Brillants <b>${nB}</b></button><button data-f="great" class="${S.bshow === 'great' ? 'on' : ''}">${icon('great')} Très bons <b>${nG}</b></button><button data-f="all" class="${S.bshow === 'all' ? 'on' : ''}">Les deux <b>${d.items.length}</b></button></div>`;
    $('#bfil').querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { S.bshow = b.dataset.f; last = ''; refresh(); });
    const items = d.items.filter((x) => S.bshow === 'all' || x.cls === S.bshow);
    if (!items.length) {
      $('#blist').innerHTML = `<div class="empty">${d.auto.done ? 'Aucun coup de ce type pour l\'instant dans tes parties analysées.' : 'Aucune partie analysée pour l\'instant.'}<br><br>${d.auto.enabled ? 'L\'analyse de tes parties est en cours : ils apparaîtront ici au fur et à mesure.' : 'Lance « Analyser toutes mes parties » pour les trouver.'}</div>`;
      return;
    }
    $('#blist').innerHTML = items.map((x, i) => {
      const opp = x.me === 'w' ? x.black : x.white;
      const n = Math.ceil(x.ply / 2) + (x.color === 'w' ? '.' : '…');
      return `<a class="bcard" href="#/partie/${esc(x.id)}/${x.ply}" style="animation-delay:${Math.min(i, 20) * 0.03}s">${miniBoard(x.fenAfter, x, x.me === 'b', x.cls)}
        <div class="bc-b"><div class="bc-mv">${icon(x.cls)} <span>${n} ${fig(x.san)}</span><span class="t-${x.cls}">${x.cls === 'brilliant' ? '!!' : '!'}</span></div>
        <div class="bc-o">contre <b>${esc(opp.name || '?')}</b> (${opp.rating || '?'})</div>
        <div class="bc-d">${x.end ? fmtDate(x.end) : ''} · ${TC_ICON[x.timeClass] || ''} ${CLASS_FR[x.timeClass] || ''}</div>
        ${x.cls === 'brilliant' ? (x.verified ? `<div class="bc-v ok">✓ vérifié en profondeur ${x.verified}</div>` : `<div class="bc-v">⏳ vérification en profondeur ${(S.status && S.status.depth) || 22} en attente</div>`) : ''}
        ${x.comment ? `<div class="bc-x">${richText(x.comment.replace(/^Sacrifice brillant ! /, '').replace(/\s*Suite :.*$/, ''))}</div>` : ''}</div></a>`;
    }).join('');
  };
  clearInterval(S.btimer);
  await refresh();
  S.btimer = setInterval(refresh, 4000);
  S.brefresh = (force) => { if (force) last = ''; refresh(); };
}


// ---------- Insights (façon chess.com Premium) ----------
const wdlBar2 = (r) => { const p = (k) => (r.n ? (100 * r[k]) / r.n : 0); return `<div class="wdl2" title="${r.win} V · ${r.draw} N · ${r.loss} D"><i class="win" style="width:${p('win')}%"></i><i class="draw" style="width:${p('draw')}%"></i><i class="loss" style="width:${p('loss')}%"></i></div>`; };
const pctCls = (v, base) => (v == null ? '' : v >= base + 5 ? 'up' : v <= base - 5 ? 'down' : '');
function hbars(items, { val = (x) => x.n, label = (x) => x.label, suffix = '', max = null, cls = () => '' } = {}) {
  const m = max || Math.max(1, ...items.map(val));
  return `<div class="hbars">${items.map((x) => `<div class="hb"><span class="hl">${label(x)}</span><span class="hbar"><i class="${cls(x)}" style="width:${(100 * (val(x) || 0)) / m}%"></i></span><b>${val(x) ?? '–'}${suffix}</b></div>`).join('')}</div>`;
}
async function viewInsights() {
  setNav('insights');
  if (!S.settings.user) return viewHello();
  loadProfile().catch(() => {});
  view().innerHTML = `<div class="wrap"><div class="card anaload"><div class="spinner"></div><h3>Calcul de tes statistiques…</h3></div></div>`;
  let I;
  try { I = await fetchInsights(); }
  catch (e) { view().innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  S.ins = I; S.insCol = S.insCol || 'w';
  renderInsights();
}
const INS_PERIODS = [5, 10, 25, 50, 100, 200, 500, 0];
function fetchInsights() {
  return api('/api/insights?user=' + encodeURIComponent(S.settings.user) + (S.insN !== undefined ? '&n=' + S.insN : ''))
    .then((I) => { S.insN = I.limit; return I; });
}
// les Insights se mettent à jour tout seuls quand une partie synchronisée vient d'être analysée
async function refreshInsights(quiet = false) {
  if (!location.hash.startsWith('#/insights') || !S.ins) return;
  try { const I = await fetchInsights(); if (!location.hash.startsWith('#/insights')) return; const y = window.scrollY; S.ins = I; renderInsights(); window.scrollTo(0, y); if (!quiet) toast('Insights mis à jour avec tes dernières parties', 2500); } catch {}
}
function renderInsights() {
  const I = S.ins; const o = I.overall; const A = I.analyzed;
  const card = (title, body, sub = '') => `<div class="card ins"><div class="ins-h"><h2>${title}</h2>${sub ? `<span class="muted">${sub}</span>` : ''}</div>${body}</div>`;
  let h = `<div class="wrap insights">`;
  // en-tête
  const per = (n) => (n ? `${n} dernières` : 'Toutes');
  h += `<div class="card ins-period"><span class="muted">Calculer sur :</span><div class="seg pseg">${INS_PERIODS.filter((n) => !n || n < I.all).concat(INS_PERIODS.includes(I.limit) ? [] : [I.limit]).map((n) => `<button data-n="${n}" class="${n === I.limit ? 'on' : ''}">${per(n)}</button>`).join('')}</div>
    <label class="pcustom muted">ou <input id="insn" type="number" min="1" max="${I.all}" placeholder="N" value="${INS_PERIODS.includes(I.limit) ? '' : I.limit}"> dernières parties</label></div>`;
  h += `<div class="card ins-top"><div><h1>Insights</h1><p class="muted">${I.limit ? `Tes <b>${I.total}</b> dernières parties` : `Toutes tes <b>${I.total}</b> parties`}${I.from ? ` (du ${fmtDate(I.from)} au ${fmtDate(I.to)})` : ''}${A.n ? ` · ${A.n} analysée${A.n > 1 ? 's' : ''} par Stockfish` : ''}</p>
    ${I.total < 20 ? '<p class="small3 warnline">⚠ Peu de parties : les pourcentages varient beaucoup d\'une partie à l\'autre, prends-les comme des tendances.</p>' : ''}</div>
    <div class="ins-kpis">${I.byClass.map((c) => `<div class="kpi"><span class="muted">${c.fr}</span><b>${c.current}</b><small class="${c.trend > 0 ? 'up' : c.trend < 0 ? 'down' : ''}">${c.trend == null ? `${c.n} partie${c.n > 1 ? 's' : ''}` : `${c.trend > 0 ? '▲ +' : c.trend < 0 ? '▼ ' : ''}${c.trend} sur ${c.trendN} parties`}</small></div>`).join('')}
    <div class="kpi"><span class="muted">Victoires</span><b>${o.winPct} %</b><small>${o.win} V · ${o.draw} N · ${o.loss} D</small></div></div></div>`;
  // forces / faiblesses / à travailler
  const adv = (list, cls, ic) => list.map((a) => `<div class="adv ${cls}"><div class="adv-t">${ic} ${esc(a.t)}</div><div class="adv-d">${esc(a.d)}</div></div>`).join('') || '<p class="muted">Rien de marquant pour l\'instant.</p>';
  h += `<div class="ins-3">
    ${card('💪 Forces', adv(I.advice.strengths, 'good', ''))}
    ${card('⚠️ Faiblesses', adv(I.advice.weaknesses, 'bad', ''))}
    ${card('🎯 Points à travailler', adv(I.advice.work, 'work', ''))}</div>`;
  // ouvertures
  const col = S.insCol; const ops = I.openings[col]; const base = I.byColor[col].winPct;
  h += card('📖 Tes ouvertures les plus jouées', `<div class="seg"><button data-col="w" class="${col === 'w' ? 'on' : ''}">Avec les Blancs (${I.byColor.w.n})</button><button data-col="b" class="${col === 'b' ? 'on' : ''}">Avec les Noirs (${I.byColor.b.n})</button></div>
    <table class="otab"><tr><th>Ouverture</th><th>Parties</th><th>Résultats</th><th>Victoires</th><th>Précision</th></tr>
    ${ops.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="muted small3">${x.top.map((t) => esc(t.v)).slice(0, 2).join(' · ')}</div></td><td>${x.n}</td><td>${wdlBar2(x)}</td><td class="${pctCls(x.winPct, base)}"><b>${x.winPct} %</b></td><td>${x.acc != null ? x.acc + ' %' : '<span class="muted">–</span>'}</td></tr>`).join('')}</table>
    <p class="muted small3">Ta moyenne avec les ${col === 'w' ? 'Blancs' : 'Noirs'} : ${base} % de victoires. En vert : nettement mieux que ta moyenne, en rouge : nettement moins bien.</p>`);
  // précision (analyses)
  const ph = A.phases; const phItems = [{ label: 'Ouverture', v: ph.ouverture }, { label: 'Milieu de partie', v: ph.milieu }, { label: 'Finale', v: ph.finale }].filter((x) => x.v != null);
  const TAG = { hanging: 'Pièce laissée en prise', material: 'Matériel perdu', fork: 'Fourchette / double attaque', mate: 'Mat encaissé', attacked: 'Pièce attaquée', exchange: 'Échange perdant', positional: 'Erreur de position', miss: 'Occasion manquée' };
  const tags = Object.entries(A.tags || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: TAG[k] || k, n }));
  const auto = I.auto || {};
  const recentRunning = auto.enabled && auto.mode === 'recent' && auto.done < auto.total;
  h += card('🎯 Précision et erreurs (parties analysées par Stockfish)', `
    <div class="anabar">${recentRunning ? `<div><b>Analyse en cours…</b> ${auto.done}/${auto.total} parties${auto.etaSec ? ` · encore ~${fmtDur(auto.etaSec)}` : ''}${auto.current && auto.current.total ? ` <span class="muted">· ${esc(auto.current.white)} – ${esc(auto.current.black)}, coup ${Math.min(auto.current.done + 1, auto.current.total)}/${auto.current.total}</span>` : ''}${auto.paused ? `<div class="muted small3">⏸ ${esc(auto.paused)}</div>` : ''}</div><div class="progress"><i style="width:${auto.total ? (100 * auto.done) / auto.total : 0}%"></i></div>`
      : `<div><b>${A.n}/${I.total}</b> parties de cette période analysées par Stockfish${A.n ? ` <span class="muted">(${Object.entries(A.byDepth || {}).sort((x, y) => y[0] - x[0]).map(([d, n]) => `${n} en prof. ${d}`).join(', ')})</span>` : ''}${A.n < I.total ? `<div class="muted small3">Les chiffres ci-dessous ne portent que sur les parties analysées. ${A.n < 5 ? 'Il en faut au moins 5 pour des conseils fiables.' : ''}</div>` : ''}</div>${A.n < I.total ? `<button class="btn green" id="ins-an">▶ Analyser ${I.limit ? `ces ${I.total} parties` : 'toutes mes parties'}</button>` : ''}`}</div>
    ${A.n ? `<div class="ins-2"><div><h3>Précision moyenne</h3><div class="bigacc">${A.acc ?? '–'} %</div><p class="muted small3">Blancs ${A.accW ?? '–'} % · Noirs ${A.accB ?? '–'} %</p>
      ${A.acc10 != null && A.n > 10 ? `<p class="small3">10 dernières parties : <b>${A.acc10} %</b>${A.trend != null ? ` <span class="${A.trend > 0 ? 'up' : A.trend < 0 ? 'down' : ''}">${A.trend > 0 ? '▲ +' : A.trend < 0 ? '▼ ' : '= '}${A.trend} pts</span> par rapport aux précédentes` : ''}</p>` : ''}
      <h3>Par phase de jeu</h3>${hbars(phItems, { val: (x) => x.v, label: (x) => x.label, suffix: ' %', max: 100, cls: (x) => (x.v != null && x.v === Math.min(...phItems.filter((y) => y.v != null).map((y) => y.v)) ? 'red' : '') })}</div>
      <div><h3>Par partie, en moyenne</h3><div class="tiles">
        <div class="tile"><span class="ic-cls c-blunder">??</span><b>${A.perGame.blunder ?? 0}</b><small>gaffes</small></div>
        <div class="tile"><span class="ic-cls c-mistake">?</span><b>${A.perGame.mistake ?? 0}</b><small>erreurs</small></div>
        <div class="tile"><span class="ic-cls c-inaccuracy">?!</span><b>${A.perGame.inaccuracy ?? 0}</b><small>imprécisions</small></div>
        <div class="tile"><span class="ic-cls c-miss">✗</span><b>${A.perGame.miss ?? 0}</b><small>occasions manquées</small></div></div>
      <h3>Tes erreurs les plus fréquentes</h3>${tags.length ? hbars(tags, { cls: () => 'red' }) : '<p class="muted">Pas assez de données.</p>'}
      ${A.missed.mate + A.missed.free ? `<p class="small3">Occasions non vues : <b>${A.missed.mate}</b> mat${A.missed.mate > 1 ? 's' : ''}, <b>${A.missed.free}</b> pièce${A.missed.free > 1 ? 's' : ''} gratuite${A.missed.free > 1 ? 's' : ''}.</p>` : ''}</div></div>` : ''}`);
  // évolution (classement + précision) et conversion des avantages
  const series = I.byClass.filter((c) => c.series && c.series.length >= 2);
  if (series.length || (A.accSeries && A.accSeries.length >= 3)) {
    S.insCls = series.some((c) => c.k === S.insCls) ? S.insCls : (series[0] && series[0].k);
    const cs = series.find((c) => c.k === S.insCls);
    h += `<div class="ins-2">${card('📈 Évolution du classement', series.length ? `${series.length > 1 ? `<div class="seg">${series.map((c) => `<button data-cls="${c.k}" class="${c.k === S.insCls ? 'on' : ''}">${c.fr}</button>`).join('')}</div>` : ''}
      ${lineChart(cs.series.map((p) => ({ t: p.end, v: p.r })), { color: '#81b64c' })}
      <p class="muted small3">${cs.fr} : de <b>${cs.series[0].r}</b> à <b>${cs.series[cs.series.length - 1].r}</b> sur la période (meilleur : ${cs.best}).</p>` : '<p class="muted">Pas assez de parties.</p>')}
      ${card('🎯 Précision partie après partie', A.accSeries && A.accSeries.length >= 3 ? `${lineChart(A.accSeries.map((p) => ({ t: p.end, v: p.acc })), { color: '#5d9edb', dots: true, avg: 5, min: 0, max: 100 })}
      <p class="muted small3">Chaque point est une partie analysée ; la ligne épaisse est la moyenne sur 5 parties.</p>` : '<p class="muted">Il faut au moins 3 parties analysées sur la période.</p>')}</div>`;
  }
  const C = A.conv;
  if (C && (C.winning || C.losing)) {
    h += card('⚖️ Gagner les parties gagnées', `<div class="tiles">
      <div class="tile"><b class="${C.pct != null && C.pct < 70 ? 't-blunder' : 't-best'}">${C.pct ?? '–'} %</b><small>des parties où tu étais nettement gagnant (${C.converted}/${C.winning}) se finissent en victoire</small></div>
      <div class="tile"><b>${C.winning - C.converted}</b><small>partie${C.winning - C.converted > 1 ? 's' : ''} gagnante${C.winning - C.converted > 1 ? 's' : ''} laissée${C.winning - C.converted > 1 ? 's' : ''} filer</small></div>
      <div class="tile"><b class="${C.savedPct >= 30 ? 't-best' : ''}">${C.savedPct ?? '–'} %</b><small>des parties où tu étais nettement perdant sauvées (${C.saved}/${C.losing})</small></div></div>
      ${C.thrown && C.thrown.length ? `<p class="small3">Parties à revoir où la victoire t'a échappé : ${C.thrown.map((g) => `<a href="#/partie/${esc(g.id)}">${esc(g.opp)} <span class="muted">(${new Date(g.end * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}, ${g.outcome === 'draw' ? 'nulle' : 'défaite'})</span></a>`).join(' · ')}</p>` : ''}
      <p class="muted small3">« Nettement gagnant » : au moins 85 % de chances de gain selon Stockfish à un moment de la partie (environ +3).</p>`);
  }
  // résultats + adversaires
  const rb = (list, red) => hbars(list.slice(0, 5), { val: (x) => x.pct, label: (x) => esc(x.reason), suffix: ' %', max: 100, cls: () => (red ? 'red' : '') });
  h += `<div class="ins-2">${card('🏆 Comment tu gagnes', rb(I.results.wins) + `<p class="muted small3">Victoires en ${I.results.avgMovesWin} coups en moyenne.</p>`)}
    ${card('💀 Comment tu perds', rb(I.results.losses, true) + `<p class="muted small3">Défaites en ${I.results.avgMovesLoss} coups en moyenne.</p>`, '', 'red')}</div>`;
  h += `<div class="ins-2">${card('🆚 Selon le niveau de l\'adversaire', hbars(I.vsOpp, { val: (x) => x.winPct, label: (x) => `${x.label} <span class="muted">· ${x.n}</span>`, suffix: ' %', max: 100 }), '% de victoires')}
    ${card('⏱ Gestion du temps', `<div class="tiles">
      <div class="tile"><b>${I.time.avgUsedPct ?? '–'} %</b><small>du temps utilisé en moyenne</small></div>
      <div class="tile"><b>${I.time.fastLossPct ?? '–'} %</b><small>des défaites avec plus de la moitié du temps restant</small></div>
      <div class="tile"><b>${I.time.lostOnTimePct ?? '–'} %</b><small>des défaites au temps</small></div>
      <div class="tile"><b>${I.time.troublePct ?? '–'} %</b><small>des parties en zeitnot (&lt; 10 % du temps)</small></div></div>
      <h3>Temps moyen par coup</h3>${hbars([{ label: 'Ouverture (coups 1–12)', v: I.time.perMove.ouverture }, { label: 'Milieu (13–30)', v: I.time.perMove.milieu }, { label: 'Fin (31+)', v: I.time.perMove.finale }], { val: (x) => x.v, label: (x) => x.label, suffix: ' s' })}`)}</div>`;
  // horaires
  const maxH = Math.max(...I.hours.map((x) => x.n));
  h += card('🕐 Quand tu joues le mieux', `<div class="hours">${I.hours.map((x) => `<div class="hcol" title="${x.h} h : ${x.n} parties, ${x.winPct ?? '–'} % de victoires"><span class="hv">${x.n >= I.min.hour ? x.winPct + '%' : ''}</span><i style="height:${x.n ? Math.max(4, (100 * x.n) / maxH) : 0}%" class="${x.n < I.min.hour ? 'few' : x.winPct >= o.winPct + 5 ? 'up' : x.winPct <= o.winPct - 5 ? 'down' : ''}"></i><span class="hh">${x.h}</span></div>`).join('')}</div>
    <p class="muted small3">Hauteur = nombre de parties, couleur = taux de victoires (vert : au-dessus de ta moyenne de ${o.winPct} %, rouge : en dessous).</p>
    <div class="days">${I.days.map((d) => `<div class="day"><span class="cap1">${d.day}</span><b class="${pctCls(d.winPct, o.winPct)}">${d.winPct ?? '–'} %</b><small class="muted">${d.n} parties</small></div>`).join('')}</div>`);
  // séries
  const st = I.streaks;
  h += card('🔥 Séries et mental', `<div class="tiles">
    <div class="tile"><b>${st.bestWin}</b><small>victoires d'affilée (record)</small></div>
    <div class="tile"><b>${st.worstLoss}</b><small>défaites d'affilée (pire série)</small></div>
    <div class="tile"><b>${st.afterWin.winPct ?? '–'} %</b><small>de victoires après une victoire</small></div>
    <div class="tile"><b>${st.after2Loss.winPct ?? '–'} %</b><small>de victoires après 2 défaites</small></div></div>`);
  h += '</div>';
  view().innerHTML = h;
  view().querySelectorAll('[data-col]').forEach((b) => b.onclick = () => { S.insCol = b.dataset.col; renderInsights(); });
  view().querySelectorAll('[data-cls]').forEach((b) => b.onclick = () => { const y = window.scrollY; S.insCls = b.dataset.cls; renderInsights(); window.scrollTo(0, y); });
  const an = $('#ins-an'); if (an) an.onclick = async () => { await api('/api/auto', { method: 'POST', body: JSON.stringify({ task: 'recent', enabled: true, n: I.limit }) }); toast(`Analyse ${I.limit ? `des ${I.total} dernières parties` : 'de toutes tes parties'} lancée (profondeur 14)`); refreshInsights(true); };
  const setN = (n) => { S.insN = n; view().querySelector('.ins-top').classList.add('loading'); refreshInsights(true); };
  view().querySelectorAll('[data-n]').forEach((b) => b.onclick = () => setN(+b.dataset.n));
  const inp = $('#insn'); if (inp) inp.onchange = () => { const n = Math.round(+inp.value); if (n >= 1) setN(Math.min(n, I.all)); };
  clearInterval(S.insTimer);
  if (recentRunning) S.insTimer = setInterval(() => { if (location.hash.startsWith('#/insights')) refreshInsights(true); else clearInterval(S.insTimer); }, 15000);
}

// ---------- page d'analyse ----------
let A = null;   // état de l'analyse affichée
let board = null;

function playerOf(color) {
  const p = (color === 'w' ? A.meta.white : A.meta.black) || {};
  const o = { name: p.username || p.name || (color === 'w' ? 'Blancs' : 'Noirs'), rating: p.rating, color };
  if (S.profile && S.profile.avatar && o.name.toLowerCase() === (S.settings.user || '').toLowerCase()) o.avatar = S.profile.avatar;
  return o;
}
const avatarHtml = (p) => p.avatar ? `<img src="${esc(p.avatar)}">` : `<img src="pieces/${p.color}K.svg" style="padding:4px">`;

function analysisLayout() {
  const orient = A.orient;
  const top = playerOf(orient === 'w' ? 'b' : 'w'), bot = playerOf(orient);
  const pbar = (p, id) => `<div class="pbar" id="${id}"><div class="av">${avatarHtml(p)}</div><b>${esc(p.name)}</b><span class="r">${p.rating ? `(${p.rating})` : ''}</span><span class="cap" id="${id}-cap"></span></div>`;
  view().innerHTML = `<div class="ana">
    <div class="boardcol"><div class="evalbar ${orient === 'b' ? 'flip' : ''}" id="evb"><div class="w" style="height:50%"></div><span class="bot" id="evb-w"></span><span class="top" id="evb-b"></span></div>
      <div class="bwrap">${pbar(top, 'ptop')}<div class="board" id="board"></div>${pbar(bot, 'pbot')}</div></div>
    <div class="card side">
      <div class="stabs">${A.free ? `<div data-tab="analysis" class="${A.tab !== 'explorer' ? 'on' : ''}"><span class="star">⚑</span>Analyse libre</div>` : `<div data-tab="review" class="${A.tab === 'review' ? 'on' : ''}"><span class="star">★</span>Bilan</div><div data-tab="analysis" class="${A.tab === 'analysis' ? 'on' : ''}"><span class="star">⌕</span>Analyse</div>`}<div data-tab="explorer" class="${A.tab === 'explorer' ? 'on' : ''}"><span class="star">📖</span>Ouvertures</div></div>
      <div class="sbody" id="sbody"></div>
      <div class="ctrl"><button id="b-first" title="Début (↑)">⏮</button><button id="b-prev" title="Précédent (←)">◀</button><button id="b-next" title="Suivant (→)">▶</button><button id="b-last" title="Fin (↓)">⏭</button><button id="b-flip" title="Retourner l'échiquier">⟲</button></div>
    </div></div>`;
  sizeBoard();
  board = new Board($('#board'), { onMove: userMove });
  board.orient = orient;
  $('#b-first').onclick = () => go(0); $('#b-prev').onclick = () => step(-1); $('#b-next').onclick = () => step(1); $('#b-last').onclick = () => go(A.moves.length);
  $('#b-flip').onclick = () => { A.orient = A.orient === 'w' ? 'b' : 'w'; renderAnalysisShell(); };
  view().querySelectorAll('[data-tab]').forEach((t) => t.onclick = () => { A.tab = t.dataset.tab; view().querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === t)); A.fresh = true; draw(); });
}
function sizeBoard() {
  if (window.matchMedia('(max-width: 820px)').matches) { // téléphone : l'échiquier prend toute la largeur de l'écran
    const W = Math.min(window.innerWidth, screen.width || window.innerWidth, document.documentElement.clientWidth || 9999);
    const sq = Math.max(30, Math.floor((W - 20 - (document.querySelector('.evalbar') ? 18 : 0)) / 8));
    document.documentElement.style.setProperty('--sq', sq + 'px'); return;
  }
  const h = window.innerHeight - 32 - 92, w = window.innerWidth - 196 - 48 - 440 - 16 - 34;
  const sq = Math.max(40, Math.floor(Math.min(h, w) / 8));
  document.documentElement.style.setProperty('--sq', sq + 'px');
}
window.addEventListener('resize', () => { if (A && board) { sizeBoard(); board.render(); } else if (S.train && $('#tboard')) { sizeBoard(); S.train.board.render(); } });

function renderAnalysisShell() { analysisLayout(); A.fresh = true; draw(); }

function reanalyze() {
  const id = A.id; A.loading = true; renderAnalysisShell();
  $('#sbody').innerHTML = `<div class="anaload"><div class="spinner"></div><h3>Analyse complète (profondeur ${S.D})…</h3><p id="aprogt"></p><div class="progress"><i id="aprog"></i></div></div>`;
  const es = stream(`/api/analyze?user=${encodeURIComponent(S.settings.user)}&id=${encodeURIComponent(id)}&force=1`);
  es.addEventListener('progress', (e) => { const p = JSON.parse(e.data); if (!$('#aprog')) return; $('#aprog').style.width = (100 * p.done / Math.max(1, p.total)) + '%'; $('#aprogt').textContent = `Analyse du coup ${Math.min(p.done + 1, p.total)} sur ${p.total}`; });
  es.addEventListener('done', (e) => { es.close(); const a = JSON.parse(e.data); if (A && A.id === id) { A.gotoPly = 0; startAnalysis(a); } });
  es.addEventListener('fail', (e) => { es.close(); $('#sbody').innerHTML = `<div class="err">${esc(JSON.parse(e.data).error)}</div>`; });
  es.onerror = () => es.close();
}
async function viewGame(id, gotoPly = 0) {
  setNav('parties');
  A = null;
  view().innerHTML = `<div class="card anaload" style="max-width:560px;margin:60px auto"><div class="spinner"></div><h3>Chargement de la partie…</h3></div>`;
  if (!S.settings.user) return viewHello();
  await loadProfile();
  let info;
  try { info = await api(`/api/game?user=${encodeURIComponent(S.settings.user)}&id=${encodeURIComponent(id)}`); }
  catch (e) { view().innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  const meta = info.analysis || info;
  const me = (S.settings.user || '').toLowerCase();
  const orient = (meta.black?.username || '').toLowerCase() === me ? 'b' : 'w';
  A = { id, meta, moves: [], startFen: new Chess().fen(), ply: 0, vars: [], vIdx: -1, varBase: 0, orient, summary: null, pending: false, tab: 'review', gotoPly };
  if (info.analysis) return startAnalysis(info.analysis);
  const c = new Chess(); c.loadPgn(info.pgn);
  A.loading = true;
  renderAnalysisShell();
  board.set(c.fen(), {});
  $('#sbody').innerHTML = `<div class="anaload"><div class="spinner"></div><h3>Bilan de la partie en préparation…</h3><p id="aprogt">Démarrage de Stockfish</p><div class="progress"><i id="aprog"></i></div>
    <p class="small">${esc((S.status && S.status.engine) || 'Stockfish')} · profondeur ${S.D} · ${S.status ? S.status.threads : ''} cœur${S.status && S.status.threads > 1 ? 's' : ''}. L'analyse est ensuite gardée en mémoire : la prochaine fois, elle s'ouvre instantanément.</p></div>`;
  const es = stream(`/api/analyze?user=${encodeURIComponent(S.settings.user)}&id=${encodeURIComponent(id)}`);
  es.addEventListener('progress', (e) => { const p = JSON.parse(e.data); if (!$('#aprog')) return; $('#aprog').style.width = (100 * p.done / Math.max(1, p.total)) + '%'; $('#aprogt').textContent = `Analyse du coup ${Math.min(p.done + 1, p.total)} sur ${p.total}`; });
  es.addEventListener('done', (e) => { es.close(); const a = JSON.parse(e.data); S.analyses[id] = { w: a.summary.w.accuracy, b: a.summary.b.accuracy }; if (A && A.id === id) startAnalysis(a); });
  es.addEventListener('fail', (e) => { es.close(); $('#sbody').innerHTML = `<div class="err">${esc(JSON.parse(e.data).error)}</div>`; });
  es.onerror = () => { es.close(); };
}

function startAnalysis(a) {
  Object.assign(A, { data: a, moves: a.moves, startFen: a.startFen, summary: a.summary, meta: a, ply: Math.min(A.gotoPly || 0, a.moves.length), vars: [], vIdx: -1, loading: false, tab: 'review' });
  renderAnalysisShell();
}

function viewFree() {
  setNav('libre');
  A = { id: null, meta: { white: { name: 'Blancs' }, black: { name: 'Noirs' } }, moves: [], startFen: new Chess().fen(), ply: 0, vars: [], vIdx: -1, varBase: 0, orient: 'w', summary: null, free: true, tab: 'analysis' };
  renderAnalysisShell();
}

// position courante
function cur() {
  if (A.vIdx >= 0) { const mv = A.vars[A.vIdx]; return { fen: mv.fenAfter, mv, inVar: true }; }
  if (A.ply === 0) return { fen: A.startFen, mv: null, inVar: false };
  const mv = A.moves[A.ply - 1]; return { fen: mv.fenAfter, mv, inVar: false };
}
function animFor(mv, back) {
  if (!mv) return null;
  let capSq = mv.to;
  if (mv.captured && mv.piece === 'p') { const c = new Chess(mv.fenBefore); if (!c.get(mv.to)) capSq = mv.to[0] + mv.from[1]; }
  return { from: mv.from, to: mv.to, piece: mv.piece, captured: mv.captured, color: mv.color, back, capSq };
}
function go(ply, opt = {}) {
  ply = Math.max(0, Math.min(A.moves.length, ply));
  const wasVar = A.vIdx >= 0;
  let anim = null;
  if (!wasVar && ply === A.ply + 1) { anim = animFor(A.moves[ply - 1], false); sound(soundFor(A.moves[ply - 1].san)); }
  else if (!wasVar && ply === A.ply - 1) { anim = animFor(A.moves[A.ply - 1], true); sound('move'); }
  A.vIdx = -1; if (!opt.keepVars) A.vars = [];
  A.ply = ply; draw(anim);
}
function step(d) {
  if (A.vIdx >= 0) {
    const n = A.vIdx + d;
    if (n < 0) { const mv = A.vars[0]; A.vIdx = -1; A.ply = A.varBase; draw(animFor(mv, true)); return; }
    if (n < A.vars.length) { const mv = d > 0 ? A.vars[n] : A.vars[A.vIdx]; A.vIdx = n; if (d > 0) sound(soundFor(mv.san)); draw(animFor(mv, d < 0)); }
    return;
  }
  go(A.ply + d);
}
document.addEventListener('keydown', (e) => {
  if (!A || !$('#board') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { go(0); e.preventDefault(); }
  else if (e.key === 'ArrowDown') { go(A.moves.length); e.preventDefault(); }
});

function myRating(color) { const p = color === 'w' ? A.meta.white : A.meta.black; return (p && p.rating) || 1500; }

// coup joué par l'utilisateur sur l'échiquier → Stockfish le note
async function userMove(uci) {
  if (A.pending || A.loading) return;
  const dropped = board.dropped; board.dropped = false;
  const c = cur();
  if (!c.inVar && A.ply < A.moves.length && A.moves[A.ply].uci.slice(0, 4) === uci.slice(0, 4)) { go(A.ply + 1); return; }
  const chess = new Chess(c.fen); let m; try { m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { return; }
  if (!c.inVar) { A.varBase = A.ply; A.vars = []; }
  else A.vars = A.vars.slice(0, A.vIdx + 1);
  const temp = { san: m.san, uci, from: m.from, to: m.to, color: m.color, piece: m.piece, captured: m.captured, fenBefore: c.fen, fenAfter: chess.fen(), pending: true };
  A.vars.push(temp); A.vIdx = A.vars.length - 1; A.pending = true;
  if (A.tab === 'review' && !A.free) A.tab = 'analysis', A.fresh = true, view().querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x.dataset.tab === 'analysis'));
  sound(soundFor(m.san)); draw(dropped ? null : animFor(temp, false));
  const prevBook = A.vIdx === 0 ? A.moves.slice(0, A.varBase).every((x) => x.cls === 'book') : A.vars.slice(0, -1).every((x) => x.cls === 'book') && A.moves.slice(0, A.varBase).every((x) => x.cls === 'book');
  try {
    const res = await api('/api/move', { method: 'POST', body: JSON.stringify({ fen: c.fen, uci, rating: myRating(m.color), prevCls: c.mv && c.mv.cls, bookSoFar: prevBook }) });
    const i = A.vars.indexOf(temp); if (i >= 0) A.vars[i] = res;
  } catch (e) { toast('Erreur : ' + e.message); A.vars = A.vars.filter((x) => x !== temp); A.vIdx = A.vars.length - 1; }
  A.pending = false; A.fresh = true; draw();
}

function engineLines(c) {
  if (!c.inVar && A.ply < A.moves.length) { const n = A.moves[A.ply]; return { fen: n.fenBefore, lines: [n.best, n.second].filter(Boolean) }; }
  if (c.mv && c.mv.reply) return { fen: c.mv.fenAfter, lines: [{ eval: c.mv.reply.eval, line: c.mv.reply.line }] };
  return { fen: c.fen, lines: [] };
}
function currentEval(c) {
  if (c.mv && c.mv.evalAfter) return c.mv.evalAfter;
  if (!c.inVar && A.moves[A.ply]) return A.moves[A.ply].evalBefore;
  return { cp: 20 };
}
function openingFor(c) {
  let o = null;
  const path = c.inVar ? [...A.moves.slice(0, A.varBase), ...A.vars.slice(0, A.vIdx + 1)] : A.moves.slice(0, A.ply);
  for (const m of path) if (m.opening) o = m.opening;
  return o;
}
// pièces capturées et différence de matériel (sous les noms des joueurs)
function capturedHtml(fen) {
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 }; const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const cnt = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) { const l = ch.toLowerCase(); if (cnt.w[l] !== undefined) cnt[ch === l ? 'b' : 'w'][l]++; }
  const mat = (c) => Object.keys(val).reduce((s, k) => s + cnt[c][k] * val[k], 0);
  const out = {};
  for (const col of ['w', 'b']) {
    const o = col === 'w' ? 'b' : 'w'; let h = '';
    for (const k of ['p', 'n', 'b', 'r', 'q']) { const lost = Math.max(0, start[k] - cnt[o][k]); for (let i = 0; i < lost; i++) h += `<img src="pieces/${o}${k.toUpperCase()}.svg">`; }
    const d = mat(col) - mat(o);
    out[col] = h + (d > 0 ? `<span>+${d}</span>` : '');
  }
  return out;
}

function draw(anim) {
  if (!A || !board) return;
  const c = cur(); const mv = c.mv;
  const opts = { anim };
  if (mv) {
    opts.last = { from: mv.from, to: mv.to };
    if (mv.cls) opts.badge = { sq: mv.to, cls: mv.cls };
    if (mv.cls && mv.best && !['best', 'book', 'brilliant', 'great'].includes(mv.cls) && mv.best.uci.slice(0, 4) !== mv.uci.slice(0, 4)) opts.arrows = [{ from: mv.best.uci.slice(0, 2), to: mv.best.uci.slice(2, 4), color: GREEN_ARROW }];
  }
  if (A.showThreat && mv && mv.reply && mv.reply.line.length) {
    const ch = new Chess(mv.fenAfter); try { const r = ch.move(mv.reply.line[0]); opts.arrows = [...(opts.arrows || []), { from: r.from, to: r.to, color: RED_ARROW }]; } catch {}
  }
  board.set(c.fen, opts);
  const caps = capturedHtml(c.fen);
  const topCol = A.orient === 'w' ? 'b' : 'w';
  if ($('#ptop-cap')) { $('#ptop-cap').innerHTML = caps[topCol]; $('#pbot-cap').innerHTML = caps[A.orient]; }
  // barre d'évaluation
  const ev = mv && mv.pending ? null : currentEval(c);
  if (ev && !A.loading) {
    const wp = winPct(ev); $('#evb .w').style.height = wp + '%';
    const t = evalText(ev).replace('+', ''); const wb = evalWhiteBetter(ev);
    $('#evb-w').textContent = wb ? t : ''; $('#evb-b').textContent = wb ? '' : t.replace('-', '');
  }
  if (A.loading) return;
  const sb = $('#sbody'); const scroll = A.fresh ? 0 : sb.scrollTop; const wasFresh = A.fresh; A.fresh = false;
  let h = '';
  if (A.tab === 'review' && !A.free && A.summary) h = reviewHtml(c, mv);
  else if (A.tab === 'explorer') h = explorerHtml(c);
  else h = analysisHtml(c, mv);
  sb.innerHTML = h; sb.scrollTop = scroll;
  const curEl = sb.querySelector('.m.cur'); if (curEl) { const r = curEl.getBoundingClientRect(), R = sb.getBoundingClientRect(); if (r.bottom > R.bottom - 4 || r.top < R.top) curEl.scrollIntoView({ block: 'center', behavior: wasFresh ? 'auto' : 'smooth' }); }
  sb.querySelectorAll('[data-p]').forEach((x) => x.onclick = () => go(+x.dataset.p));
  sb.querySelectorAll('[data-v]').forEach((x) => x.onclick = () => { A.vIdx = +x.dataset.v; draw(); });
  sb.querySelectorAll('[data-jump]').forEach((x) => x.onclick = () => jumpTo(x.dataset.jump, x.dataset.col));
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('#v-back', () => { const p = A.varBase; A.vars = []; A.vIdx = -1; A.ply = p; A.fresh = true; draw(); });
  on('#a-best', () => showBest(mv));
  on('#a-retry', () => retry(mv));
  on('#a-claude', () => askClaude(mv));
  on('#a-threat', () => { A.showThreat = !A.showThreat; draw(); });
  on('#a-next', () => step(1));
  on('#a-start', () => { go(1); });
  on('#a-deep', (e) => { e && e.preventDefault(); reanalyze(); });
  sb.querySelectorAll('[data-xu]').forEach((x) => x.onclick = () => userMove(x.dataset.xu));
  const km = keyPlies(); const kNext = km.find((p) => p > A.ply), kPrev = [...km].reverse().find((p) => p < A.ply);
  on('#k-next', () => kNext && go(kNext)); on('#k-prev', () => kPrev && go(kPrev)); on('#a-keys', () => km.length && go(km[0]));
  const graph = $('#graph'); if (graph) graph.onclick = (e) => { const r = graph.getBoundingClientRect(); const n = A.moves.length; go(Math.round((e.clientX - r.left) / r.width * n)); };
  // animation d'apparition de la bulle quand le coup change
  const key = (c.inVar ? 'v' + A.vIdx : 'p' + A.ply) + (mv && mv.pending ? 'p' : '');
  const bubble = sb.querySelector('.bubble');
  if (bubble && key !== A.lastKey) { bubble.classList.add('pop'); }
  A.lastKey = key;
}
const coach = (inner, cls = '') => `<div class="coach ${cls}"><div class="av"></div><div class="bubble">${inner}</div></div>`;

const GREEN_ARROW = 'rgba(46,190,90,.92)', RED_ARROW = 'rgba(235,64,52,.88)';
function moveBubble(mv) {
  if (mv.pending) return coach(`<div class="ttl">${fig(mv.san)}</div><div class="thinking"><i></i><i></i><i></i> Stockfish réfléchit</div>`);
  const evAfter = mv.evalAfter; const x = mv.explain;
  const bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(mv.cls);
  let inner = `<div class="ttl">${icon(mv.cls)}<span class="t-${mv.cls}">${fig(mv.san)} ${PHRASE[mv.cls]}</span><span class="ev ${evalWhiteBetter(evAfter) ? 'w' : ''}">${evalText(evAfter)}</span></div>`;
  if (!x) inner += richText(mv.comment || '');
  else {
    inner += `<div class="swing">Évaluation : <b>${esc(x.swing)}</b>${x.loss >= 1 && mv.cls !== 'book' ? ` <span class="${bad ? 'lossbad' : 'lossok'}">−${x.loss} % de chances de gain</span>` : ''}</div>`;
    inner += `<div class="sec"><div class="sec-h">${bad ? '❌ Ce qui ne va pas' : mv.cls === 'good' || mv.cls === 'excellent' ? '👍 Ton coup' : '✅ Pourquoi c\'est bien'}</div><p>${richText(x.played)}</p>`;
    if (x.threatLine) inner += `<p class="line red">Menace : ${richText(x.threatLine)}</p>`;
    inner += '</div>';
    if (x.best) {
      inner += `<div class="sec best"><div class="sec-h"><span class="sw green"></span>Meilleur coup : <b class="mv">${fig(mv.best.san)}</b><span class="hint">flèche verte</span></div><p>${richText(x.best)}</p>`;
      if (x.bestLine) inner += `<p class="line">Suite : ${richText(x.bestLine)}</p>`;
      inner += '</div>';
    }
  }
  let h = coach(inner, 'cl-' + mv.cls);
  h += '<div class="actions">';
  if (mv.best && mv.best.uci.slice(0, 4) !== mv.uci.slice(0, 4) && mv.cls !== 'book') h += `<button class="btn" id="a-best">▶ Jouer le meilleur coup</button>`;
  if (bad) h += `<button class="btn" id="a-retry">↻ Réessayer</button>`;
  if (bad && mv.reply && mv.reply.line.length) h += `<button class="btn ${A.showThreat ? 'act' : ''}" id="a-threat"><span class="sw red"></span>${A.showThreat ? 'Cacher la menace' : 'Voir la menace'}</button>`;
  h += `<button class="btn claude" id="a-claude">✳ Demander à Claude</button></div>`;
  return h;
}

function evalGraph() {
  const n = A.moves.length; if (!n) return '';
  const W = 400, H = 84;
  const pts = [[0, H / 2]];
  A.moves.forEach((m, i) => { pts.push([(i + 1) / n * W, H - winPct(m.evalAfter) / 100 * H]); });
  const line = pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  let dots = '';
  A.moves.forEach((m, i) => {
    if (['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(m.cls)) dots += `<circle cx="${((i + 1) / n * W).toFixed(1)}" cy="${(H - winPct(m.evalAfter) / 100 * H).toFixed(1)}" r="3.6" class="g-${m.cls}"/>`;
  });
  const x = (A.vIdx >= 0 ? A.varBase : A.ply) / n * W;
  return `<div class="graph" id="graph" title="Clique pour aller à ce moment de la partie"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect width="${W}" height="${H}" fill="#403d39"/><polygon points="0,${H} ${line} ${W},${H}" fill="#fff"/>
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8886" stroke-width="1"/>
    <line x1="${x}" x2="${x}" y1="0" y2="${H}" stroke="#81b64c" stroke-width="2"/>${dots}</svg></div>`;
}

// moments clés : coups brillants/très bons, erreurs graves et gros basculements des chances de gain
function keyPlies() {
  if (!A || !A.moves.length) return [];
  const out = [];
  A.moves.forEach((m, i) => {
    if (m.cls === 'book') return;
    const swing = Math.abs(winPct(m.evalAfter) - winPct(m.evalBefore));
    if (['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(m.cls) || swing >= 20) out.push(i + 1);
  });
  return out;
}
// ---------- explorateur d'ouvertures ----------
const EXP = new Map();
const fmtN = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' M' : n >= 1e4 ? Math.round(n / 1e3) + ' k' : String(n));
function explorerHtml(c) {
  const key = c.fen;
  if (!EXP.has(key)) {
    EXP.set(key, null);
    api(`/api/explorer?user=${encodeURIComponent(S.settings.user || '')}&fen=${encodeURIComponent(key)}`)
      .then((r) => EXP.set(key, r)).catch((e) => EXP.set(key, { error: e.message }))
      .finally(() => { if (A && A.tab === 'explorer' && cur().fen === key) draw(); });
  }
  const d = EXP.get(key);
  if (!d) return `<div class="anaload"><div class="spinner"></div><p>Recherche dans tes parties et dans la base des maîtres…</p></div>`;
  if (d.error && !d.mine) return `<div class="err">${esc(d.error)}</div>`;
  const turn = c.fen.split(' ')[1];
  const nextGame = !c.inVar && A.ply < A.moves.length ? A.moves[A.ply].uci : null;
  let h = d.opening ? `<div class="opening">📖 ${esc(d.opening.eco)} · ${esc(d.opening.name)}</div>` : '';
  const myRows = (rows, title, sub) => {
    if (!rows || !rows.length) return '';
    const tot = rows.reduce((a, r) => a + r.n, 0);
    return `<div class="xsec"><div class="xh">${title}<span class="muted">${sub} · ${tot} partie${tot > 1 ? 's' : ''}</span></div><table class="xt"><tr><th>Coup</th><th>Parties</th><th>Tes résultats</th></tr>
      ${rows.map((r) => `<tr data-xu="${r.uci}" class="${r.uci === nextGame ? 'played' : ''}" title="Jouer ${esc(r.san)}"><td><b class="mv">${fig(r.san)}</b>${r.uci === nextGame ? ' <span class="xtag">dans cette partie</span>' : ''}</td><td>${r.n} <span class="muted">(${Math.round(100 * r.n / tot)} %)</span></td><td>${xbar(r.w, r.d, r.l, true)}</td></tr>`).join('')}</table></div>`;
  };
  if (d.mine) {
    h += myRows(d.mine.me, '♟ Tes coups ici', `quand tu as les ${sideFr(turn)}`);
    h += myRows(d.mine.opp, '👥 Ce que tes adversaires jouent ici', `quand tu as les ${sideFr(turn === 'w' ? 'b' : 'w')}`);
    if (!d.mine.me.length && !d.mine.opp.length) h += `<p class="muted small3">Tu n'as jamais eu cette position dans tes parties (on regarde les 15 premiers coups de chacune).</p>`;
  }
  const M = d.masters;
  if (M && M.moves && M.moves.length) {
    h += `<div class="xsec"><div class="xh">🎓 Maîtres<span class="muted">${fmtN(M.total)} parties de joueurs 2200+</span></div><table class="xt"><tr><th>Coup</th><th>Parties</th><th>Blancs / nulle / Noirs</th><th>Elo moy.</th></tr>
      ${M.moves.map((r) => `<tr data-xu="${r.uci}" class="${r.uci === nextGame ? 'played' : ''}" title="Jouer ${esc(r.san)}"><td><b class="mv">${fig(r.san)}</b>${r.uci === nextGame ? ' <span class="xtag">dans cette partie</span>' : ''}</td><td>${fmtN(r.n)}</td><td>${xbar(r.w, r.d, r.b, false)}</td><td class="muted">${r.rating || ''}</td></tr>`).join('')}</table>
      ${nextGame && !M.moves.some((r) => r.uci === nextGame) && A.moves[A.ply] && A.moves[A.ply].cls !== 'book' ? `<p class="small3 xout">↪ Le coup de la partie, <b class="mv">${fig(A.moves[A.ply].san)}</b>, n'est jamais joué par les maîtres ici : c'est là que la partie sort de la théorie.</p>` : ''}</div>`;
  } else if (M && M.error) h += `<p class="muted small3">🎓 ${esc(M.error)}</p>`;
  else h += `<p class="muted small3">🎓 Aucune partie de maîtres dans cette position : on est sorti de la théorie.</p>`;
  h += `<p class="muted small3">Clique sur un coup pour le jouer sur l'échiquier (Stockfish le note).</p>`;
  return h;
}
function xbar(a, d, b, mine) {
  const n = a + d + b || 1; const p = (x) => Math.round(100 * x / n);
  return `<div class="xbar" title="${mine ? `${a} victoires, ${d} nulles, ${b} défaites` : `Blancs ${p(a)} %, nulle ${p(d)} %, Noirs ${p(b)} %`}"><i class="${mine ? 'win' : 'wh'}" style="width:${p(a)}%">${p(a) >= 15 ? p(a) + '%' : ''}</i><i class="draw" style="width:${p(d)}%">${p(d) >= 15 ? p(d) + '%' : ''}</i><i class="${mine ? 'loss' : 'bl'}" style="width:${p(b)}%">${p(b) >= 15 ? p(b) + '%' : ''}</i></div>`;
}

function reviewMessage() {
  const s = A.summary, me = (S.settings.user || '').toLowerCase();
  const W = playerOf('w'), B = playerOf('b');
  const myCol = W.name.toLowerCase() === me ? 'w' : B.name.toLowerCase() === me ? 'b' : null;
  const res = A.data.headers?.Result;
  const win = res === '1-0' ? 'w' : res === '0-1' ? 'b' : null;
  const acc = myCol ? s[myCol].accuracy : null;
  let msg;
  if (myCol && win === myCol) msg = acc >= 90 ? 'Victoire impressionnante ! Tu as joué avec une grande précision.' : acc >= 75 ? 'Belle victoire ! Regardons ensemble les moments clés.' : 'Tu as gagné, mais il y avait des occasions à saisir. Regardons ça.';
  else if (myCol && win && win !== myCol) msg = acc >= 80 ? 'Défaite serrée : tu as bien joué la plupart du temps. Voyons où ça a basculé.' : 'Défaite, mais chaque erreur est une leçon. Voyons ensemble les moments clés.';
  else if (myCol) msg = 'Partie nulle. Voyons où tu aurais pu faire pencher la balance.';
  else msg = 'Voici le bilan de la partie.';
  const crit = myCol ? (s[myCol].counts.blunder + s[myCol].counts.mistake + s[myCol].counts.miss) : 0;
  if (myCol && crit) msg += ` ${crit} moment${crit > 1 ? 's' : ''} clé${crit > 1 ? 's' : ''} à revoir.`;
  return msg;
}

function reviewHtml(c, mv) {
  let h = '';
  if (!mv) {
    h += coach(`<div class="ttl">Bilan de la partie</div>${esc(reviewMessage())}`, 'cl-best');
    h += evalGraph();
    h += summaryHtml(true);
    if (A.data.depth && A.data.depth < S.D) h += `<div class="deep">Analyse rapide (profondeur ${A.data.depth}). <a href="#" id="a-deep">Relancer en profondeur ${S.D}</a></div>`;
    const km = keyPlies();
    if (km.length) h += `<button class="btn big" id="a-keys">⚡ Revoir les ${km.length} moments clés</button>`;
    h += `<button class="btn green big" id="a-start">Commencer le bilan</button>`;
    return h;
  }
  h += moveBubble(mv);
  if (c.inVar) h += varsHtml();
  const km = keyPlies();
  if (km.length && !c.inVar) {
    const i = km.indexOf(A.ply);
    h += `<div class="kmnav"><button class="btn" id="k-prev" ${km.some((p) => p < A.ply) ? '' : 'disabled'}>◀ Moment clé</button><span>${i >= 0 ? `⚡ Moment clé <b>${i + 1}/${km.length}</b>` : `${km.length} moments clés`}</span><button class="btn" id="k-next" ${km.some((p) => p > A.ply) ? '' : 'disabled'}>Moment clé ▶</button></div>`;
  }
  h += evalGraph();
  const el = engineLines(c);
  if (el.lines.length) h += linesHtml(el);
  h += `<button class="btn green big" id="a-next">${c.inVar ? 'Suivant' : A.ply >= A.moves.length ? 'Fin de la partie' : 'Suivant ▶'}</button>`;
  h += summaryHtml(false);
  return h;
}
function analysisHtml(c, mv) {
  let h = '';
  if (mv) h += moveBubble(mv);
  else if (A.free) h += coach('Joue des coups sur l\'échiquier (glisser ou cliquer) : Stockfish note chaque coup et t\'explique tes erreurs.');
  const op = openingFor(c); if (op) h += `<div class="opening">📖 ${esc(op.eco)} · ${esc(op.name)}</div>`;
  const el = engineLines(c);
  if (el.lines.length) h += linesHtml(el);
  if (A.vars.length) h += varsHtml();
  if (A.moves.length) {
    h += '<div class="mlist">';
    for (let i = 0; i < A.moves.length; i += 2) {
      const a = A.moves[i], b = A.moves[i + 1]; const alt = (i / 2) % 2 ? 'row-alt' : '';
      h += `<div class="no ${alt}">${i / 2 + 1}.</div>`;
      h += `<div class="m ${alt} ${!c.inVar && A.ply === i + 1 ? 'cur' : ''}" data-p="${i + 1}">${icon(a.cls)}<span>${fig(a.san)}</span></div>`;
      h += b ? `<div class="m ${alt} ${!c.inVar && A.ply === i + 2 ? 'cur' : ''}" data-p="${i + 2}">${icon(b.cls)}<span>${fig(b.san)}</span></div>` : `<div class="${alt}"></div>`;
    }
    h += '</div>';
    if (A.data && A.data.headers && A.data.headers.Result) h += `<div class="result">${esc(A.data.headers.Result.replace('1/2-1/2', '½-½'))}</div>`;
  }
  return h;
}
const linesHtml = (el) => `<div class="lines">${el.lines.map((l) => `<div><span class="e ${evalWhiteBetter(l.eval) ? '' : 'b'}">${evalText(l.eval)}</span><span>${numberedLine(el.fen, l.line.slice(0, 8))}</span></div>`).join('')}</div>`;
function varsHtml() {
  let h = `<div class="vars"><div class="h"><span>Ta variante</span><button class="btn" id="v-back" style="padding:3px 8px;font-size:12px">↩ Revenir à la partie</button></div>`;
  h += A.vars.map((m, i) => `<span class="m ${i === A.vIdx ? 'cur' : ''}" data-v="${i}">${m.cls ? icon(m.cls) : '<span class="ic-cls" style="background:#666">…</span>'}<span>${fig(m.san)}</span></span>`).join(' ');
  return h + '</div>';
}

function summaryHtml(full) {
  const s = A.summary; const W = playerOf('w'), B = playerOf('b');
  let h = `<div class="sum ${full ? '' : 'mini'}"><table>
    <tr class="head"><td></td><td class="pn"><div class="av">${avatarHtml(W)}</div>${esc(W.name)}</td><td class="pn"><div class="av">${avatarHtml(B)}</div>${esc(B.name)}</td></tr>
    <tr class="acc"><td class="lab2">Précision</td><td class="n0"><span class="big">${s.w.accuracy ?? '–'}</span></td><td class="n0"><span class="big b">${s.b.accuracy ?? '–'}</span></td></tr>`;
  if (!full) return `<div class="sum mini2"><span class="lab2">Précision</span><span class="pm"><span class="av">${avatarHtml(W)}</span><span class="big">${s.w.accuracy ?? '–'}</span></span><span class="pm"><span class="big b">${s.b.accuracy ?? '–'}</span><span class="av">${avatarHtml(B)}</span></span></div>`;
  h += `<tr class="acc"><td class="lab2">Elo estimé</td><td class="n0"><span class="elo">${s.w.elo ?? '–'}</span></td><td class="n0"><span class="elo">${s.b.elo ?? '–'}</span></td></tr></table><hr><table class="cnt">`;
  for (const k of ORDER) {
    const a = s.w.counts[k] || 0, b = s.b.counts[k] || 0;
    h += `<tr><td class="lab"><span class="t-${k}">${CLS[k].fr}</span></td><td class="n t-${k} ${a ? '' : 'z'}" ${a ? `data-jump="${k}" data-col="w"` : ''}>${a}</td><td class="ico">${icon(k)}</td><td class="n t-${k} ${b ? '' : 'z'}" ${b ? `data-jump="${k}" data-col="b"` : ''}>${b}</td></tr>`;
  }
  return h + '</table></div>';
}
function jumpTo(cls, col) {
  const idx = A.moves.map((m, i) => (m.cls === cls && m.color === col ? i + 1 : -1)).filter((i) => i > 0);
  if (!idx.length) return;
  go(idx.find((p) => p > A.ply) || idx[0]);
}
function showBest(mv) {
  if (!mv || !mv.best) return;
  const c = cur();
  if (c.inVar) { A.vars = A.vars.slice(0, A.vIdx); A.vIdx = A.vars.length - 1; }
  else { A.ply = A.ply - 1; A.vars = []; A.vIdx = -1; }
  A.showThreat = false; userMove(mv.best.uci);
}
function retry(mv) {
  const c = cur();
  if (c.inVar) { A.vars = A.vars.slice(0, A.vIdx); A.vIdx = A.vars.length - 1; }
  else { A.ply = A.ply - 1; A.vars = []; A.vIdx = -1; }
  A.showThreat = false; A.fresh = true; draw(animFor(mv, true));
  toast(`À toi : trouve un meilleur coup pour les ${sideFr(mv.color)} !`);
}
async function askClaude(mv) {
  const elo = myRating(mv.color);
  const L = [];
  L.push(`Je joue aux échecs (environ ${elo} Elo sur chess.com). Peux-tu m'expliquer simplement ce coup ?`, '');
  L.push(`Position avant le coup (FEN) : ${mv.fenBefore}`);
  L.push(`Trait aux ${sideFr(mv.color)}. Coup joué : ${mv.san} (en français : ${frSan(mv.san)}) — classé « ${CLS[mv.cls].fr} », perte de ${mv.loss} % de chances de gain.`, '');
  L.push(`Analyse ${(A.data && A.data.engine) || 'Stockfish'}, profondeur ${(A.data && A.data.depth) || S.D} (évaluations du point de vue des Blancs) :`);
  if (mv.best) L.push(`- Meilleur coup : ${mv.best.san} (${evalText(mv.best.eval)}) — suite : ${plainLine(mv.fenBefore, mv.best.line.slice(0, 8))}`);
  if (mv.second) L.push(`- 2e choix : ${mv.second.san} (${evalText(mv.second.eval)}) — suite : ${plainLine(mv.fenBefore, mv.second.line.slice(0, 8))}`);
  L.push(`- Évaluation après mon coup : ${evalText(mv.evalAfter)}`);
  if (mv.reply && mv.reply.line.length) L.push(`- Meilleure réponse adverse après mon coup : ${plainLine(mv.fenAfter, mv.reply.line.slice(0, 8))}`);
  L.push('', 'Explique-moi : 1) pourquoi mon coup est moins bon (ou bon), 2) l\'idée du meilleur coup, 3) ce que je dois retenir pour la prochaine fois.');
  const txt = L.join('\n');
  try { await navigator.clipboard.writeText(txt); toast('Question copiée ! Colle-la sur claude.ai (⌘V)', 4500); }
  catch { prompt('Copie cette question :', txt); }
  window.open('https://claude.ai/new', '_blank');
}

// ---------- réglages ----------
// ---------- entraînement : tes propres erreurs en exercices ----------
const TAGFR = { hanging: 'pièce laissée en prise', material: 'matériel perdu', fork: 'fourchette', mate: 'mat encaissé', attacked: 'pièce attaquée', exchange: 'échange perdant', positional: 'erreur de position', miss: 'occasion manquée' };
async function viewTraining() {
  setNav('entrainement');
  if (!S.settings.user) return viewHello();
  view().innerHTML = `<div class="card anaload" style="max-width:560px;margin:60px auto"><div class="spinner"></div><h3>Préparation de tes exercices…</h3></div>`;
  let d; try { d = await api('/api/training?user=' + encodeURIComponent(S.settings.user)); }
  catch (e) { view().innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  const T = S.train = { all: d.items, stats: d.stats, filter: S.trainFilter || 'all', i: 0, state: 'ask', session: { ok: 0, ko: 0 } };
  T.queue = trainQueue();
  if (!d.items.length) {
    view().innerHTML = `<div class="wrap"><div class="card tr-empty"><h1>🎯 Entraînement</h1><p>Pas encore d'exercices : ils sont créés à partir de tes gaffes, erreurs et occasions manquées dans tes parties analysées.</p><p>Lance « Synchroniser » ou l'analyse de tes parties (Insights) puis reviens ici.</p></div></div>`;
    return;
  }
  view().innerHTML = `<div class="ana">
    <div class="boardcol"><div class="bwrap"><div class="pbar tr-top" id="trtop"></div><div class="board" id="tboard"></div><div class="pbar tr-bot" id="trbot"></div></div></div>
    <div class="card side"><div class="stabs"><div class="on"><span class="star">🎯</span>Entraînement</div></div><div class="sbody" id="trbody"></div></div></div>`;
  sizeBoard();
  T.board = new Board($('#tboard'), { onMove: trainMove });
  trainShow();
}
// nouvelles analyses (synchronisation) : on met à jour la liste d'exercices sans perdre celui en cours
async function refreshTraining() {
  if (!location.hash.startsWith('#/entrainement')) return;
  const T = S.train;
  if (!T || !T.all.length || !$('#trbody')) return viewTraining();
  if (T.state === 'thinking') return;
  try {
    const d = await api('/api/training?user=' + encodeURIComponent(S.settings.user));
    if (S.train !== T || T.state === 'thinking') return;
    const cur = trainCur(); const curKey = cur && cur.key; const known = new Set(T.all.map((x) => x.key));
    const added = d.items.filter((x) => !known.has(x.key)).length;
    T.all = d.items; T.stats = d.stats; T.queue = trainQueue();
    const i = T.queue.findIndex((x) => x.key === curKey);
    if (i >= 0) T.i = i;
    else { T.i = 0; T.state = 'ask'; T.fen = null; T.wrong = null; }
    S.trainRefreshes = (S.trainRefreshes || 0) + 1;
    trainShow();
    if (added) toast(`${added} nouvel${added > 1 ? 's' : ''} exercice${added > 1 ? 's' : ''} tiré${added > 1 ? 's' : ''} de tes dernières parties`);
  } catch {}
}
function trainQueue() {
  const T = S.train; const f = T.filter;
  return T.all.filter((it) => f === 'all' || it.cls === f || (f === 'due' && it.sr && it.sr.due <= Date.now()));
}
function trainCur() { const T = S.train; return T.queue[T.i % Math.max(1, T.queue.length)]; }
function trainShow(extra = {}) {
  const T = S.train; const it = trainCur(); if (!it || !$('#trbody')) return;
  T.board.orient = it.color;
  const opts = { ...extra };
  T.board.set(T.fen || it.fen, opts);
  $('#trtop').innerHTML = `<b>${esc(it.opp || 'Adversaire')}</b><span class="r">${it.oppRating ? `(${it.oppRating})` : ''}</span>`;
  $('#trbot').innerHTML = `<b>${esc(S.settings.user)}</b><span class="r">· trait aux ${sideFr(it.color)}</span>`;
  const st = T.stats; const pctOk = st.tries ? Math.round(100 * st.ok / st.tries) : null;
  const filt = [['all', 'Tout', T.all.length], ['due', 'À revoir', T.all.filter((x) => x.sr && x.sr.due <= Date.now()).length], ['blunder', 'Gaffes', T.all.filter((x) => x.cls === 'blunder').length], ['miss', 'Occasions manquées', T.all.filter((x) => x.cls === 'miss').length], ['mistake', 'Erreurs', T.all.filter((x) => x.cls === 'mistake').length]];
  let h = `<div class="tr-stats"><div><b>${st.total}</b><small>exercices</small></div><div><b>${st.fresh}</b><small>jamais faits</small></div><div><b>${st.mastered}</b><small>maîtrisés</small></div><div><b>${pctOk ?? '–'}${pctOk != null ? ' %' : ''}</b><small>de réussite</small></div></div>
    <div class="tr-filt">${filt.map(([k, l, n]) => `<button data-tf="${k}" class="${T.filter === k ? 'on' : ''}">${l} <b>${n}</b></button>`).join('')}</div>`;
  const when = it.end ? fmtDate(it.end) : '';
  const mvNo = 'n° ' + Math.ceil(it.ply / 2);
  if (T.state === 'ask') trainVerify(it);
  const vtag = it.verified ? `<span class="vtag" title="Meilleur coup revérifié par Stockfish">✓ vérifié prof. ${S.D || 22}</span>` : it.verifying ? '<span class="vtag">vérification…</span>' : '';
  const head = `<div class="tr-ctx">Partie contre <b>${esc(it.opp)}</b>${when ? ` · ${when}` : ''} · coup ${mvNo} ${vtag} ${it.sr ? `<span class="muted">· ${it.sr.ok}/${it.sr.tries} réussi${it.sr.ok > 1 ? 's' : ''}</span>` : '<span class="newtag">nouveau</span>'}</div>`;
  let inner;
  if (T.state === 'ask') {
    inner = `<div class="ttl">${icon(it.cls)} Trouve le meilleur coup pour les ${sideFr(it.color)}</div>
      <p>Dans cette partie, tu as joué <b class="mv">${fig(it.played.san)}</b> (${CLS[it.cls].fr.toLowerCase()}${it.tag && TAGFR[it.tag] ? ` : ${TAGFR[it.tag]}` : ''}). Il y avait beaucoup mieux : à toi de le trouver !</p>
      ${T.wrong ? `<div class="tr-wrong">❌ <b class="mv">${fig(T.wrong.san)}</b> n'est pas le bon coup. ${richText(T.wrong.text || '')}</div>` : ''}`;
  } else if (T.state === 'thinking') inner = `<div class="ttl">${fig(T.tried)}</div><div class="thinking"><i></i><i></i><i></i> Stockfish vérifie ton coup</div>`;
  else {
    const good = T.state === 'solved';
    inner = `<div class="ttl">${good ? `✅ ${T.altOk ? 'Bon coup !' : 'Bravo, c\'est le meilleur coup !'}` : '👁 Solution'}</div>
      <p>Le meilleur coup était <b class="mv">${fig(it.best.san)}</b>${T.altOk ? ` (ton coup <b class="mv">${fig(T.altOk)}</b> marche aussi)` : ''}.</p>
      ${it.why ? `<p>${richText(it.why)}</p>` : ''}${it.best.line && it.best.line.length > 1 ? `<p class="line">Suite : ${esc(plainLine(it.fen, it.best.line))}</p>` : ''}
      ${it.bad ? `<p class="muted small3">Dans la partie, <b class="mv">${fig(it.played.san)}</b> : ${richText(it.bad)}</p>` : ''}`;
  }
  h += head + coach(inner, T.state === 'solved' ? 'cl-best' : T.state === 'shown' ? 'cl-great' : 'cl-' + it.cls);
  h += '<div class="actions">';
  if (T.state === 'ask') h += `<button class="btn" id="tr-hint">💡 Indice</button><button class="btn" id="tr-sol">👁 Solution</button>`;
  if (T.state === 'solved' || T.state === 'shown') h += `<button class="btn green" id="tr-next">Exercice suivant ▶</button>`;
  else h += `<button class="btn" id="tr-skip">Passer ⏭</button>`;
  h += `<a class="btn" href="#/partie/${esc(it.id)}/${it.ply}">↗ Voir dans la partie</a></div>`;
  h += `<p class="muted small3 tr-foot">Session : ${T.session.ok} réussi${T.session.ok > 1 ? 's' : ''}, ${T.session.ko} raté${T.session.ko > 1 ? 's' : ''}. Un exercice réussi revient dans 1, 3, 7, 21 puis 60 jours ; un exercice raté revient vite.</p>`;
  $('#trbody').innerHTML = h;
  const bub = $('#trbody .bubble'); if (bub) bub.classList.add('pop');
  $('#trbody').querySelectorAll('[data-tf]').forEach((b) => b.onclick = () => { T.filter = S.trainFilter = b.dataset.tf; T.queue = trainQueue(); T.i = 0; trainReset(); });
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('#tr-hint', () => { const sq = it.best.uci.slice(0, 2); T.hinted = true; trainShow({ last: { from: sq, to: sq } }); toast('Indice : la pièce à jouer est surlignée'); });
  on('#tr-sol', () => { trainResult(false); T.state = 'shown'; trainPlayBest(); });
  on('#tr-next', () => { T.i++; trainReset(); });
  on('#tr-skip', () => { T.i++; trainReset(); });
}
// revérifie le meilleur coup de l'exercice à la profondeur maximale (une seule position : quelques secondes)
function trainVerify(it) {
  if (it.verified || it.verifying || !(it.depth < (S.D || 22))) return;
  it.verifying = true;
  api('/api/verify', { method: 'POST', body: JSON.stringify({ key: it.key, fen: it.fen, played: it.played.uci }) }).then((r) => {
    it.verifying = false; it.verified = true;
    const T = S.train; if (!T) return;
    if (r.invalid) {
      T.all = T.all.filter((x) => x !== it); T.queue = T.queue.filter((x) => x !== it); T.stats.total--;
      if (trainCur() === undefined || T.state === 'ask') { toast(`Revérifié en profondeur ${S.D || 22} : ton coup de la partie était bon, exercice retiré`, 4500); if (T.queue.length) { T.i = T.i % T.queue.length; trainReset(); } else viewTraining(); }
      return;
    }
    if (r.best.uci.slice(0, 4) !== it.best.uci.slice(0, 4)) { it.best = r.best; it.why = ''; }
    else it.best = { ...it.best, depth: r.best.depth };
    if (trainCur() === it && T.state === 'ask') trainShow();
  }).catch(() => { it.verifying = false; });
}
function trainReset() { const T = S.train; T.state = 'ask'; T.fen = null; T.wrong = null; T.altOk = null; T.hinted = false; T.counted = false; if (!T.queue.length) { T.queue = trainQueue(); } trainShow(); }
function trainPlayBest() {
  const T = S.train; const it = trainCur(); const c = new Chess(it.fen);
  let m; try { m = c.move({ from: it.best.uci.slice(0, 2), to: it.best.uci.slice(2, 4), promotion: it.best.uci[4] || 'q' }); } catch {}
  T.fen = c.fen();
  if (m) sound(soundFor(m.san));
  trainShow(m ? { last: { from: m.from, to: m.to }, anim: { from: m.from, to: m.to, piece: m.piece, captured: m.captured, color: m.color, capSq: m.to }, arrows: [{ from: m.from, to: m.to, color: GREEN_ARROW }] } : {});
}
async function trainResult(ok) {
  const T = S.train; const it = trainCur(); if (T.counted) return; T.counted = true;
  T.session[ok ? 'ok' : 'ko']++;
  try {
    const r = await api('/api/training', { method: 'POST', body: JSON.stringify({ key: it.key, ok }) });
    if (!it.sr) T.stats.fresh--; it.sr = r; T.stats.tries++; if (ok) T.stats.ok++;
    T.stats.mastered = T.all.filter((x) => x.sr && x.sr.streak >= 2).length;
  } catch {}
}
async function trainMove(uci) {
  const T = S.train; const it = trainCur(); if (!it || T.state !== 'ask') return;
  const c = new Chess(it.fen); let m; try { m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { return; }
  sound(soundFor(m.san));
  if (uci.slice(0, 4) === it.best.uci.slice(0, 4)) { T.state = 'solved'; T.fen = c.fen(); trainShow({ last: { from: m.from, to: m.to }, badge: { sq: m.to, cls: 'best' } }); trainResult(!T.hinted); return; }
  // un autre coup peut être aussi bon : Stockfish tranche
  T.state = 'thinking'; T.tried = m.san; T.fen = c.fen(); trainShow({ last: { from: m.from, to: m.to } });
  let res = null;
  try { res = await api('/api/move', { method: 'POST', body: JSON.stringify({ fen: it.fen, uci, rating: 1500 }) }); } catch {}
  if (trainCur() !== it) return;
  if (res && ['best', 'excellent', 'great', 'brilliant'].includes(res.cls)) {
    T.state = 'solved'; T.altOk = m.san; trainShow({ last: { from: m.from, to: m.to }, badge: { sq: m.to, cls: res.cls } }); trainResult(!T.hinted); return;
  }
  trainResult(false);
  T.state = 'ask'; T.fen = null;
  T.wrong = { san: m.san, text: res ? (res.explain && res.explain.played) || '' : '' };
  trainShow();
  sound('move');
}

function viewSettings() {
  setNav('reglages');
  const s = S.settings;
  view().innerHTML = `<div class="card set"><h2 style="margin-top:0">Réglages</h2>
    <label>Pseudo chess.com</label><div class="field" style="margin:0"><input id="su" value="${esc(s.user || '')}" placeholder="Pseudo chess.com"></div>
    <div class="hint">Seules les parties terminées sont récupérées (jamais une partie en cours).</div>
    <label>Couleurs de l'échiquier</label><select id="st"><option value="bois">Bois</option><option value="vert" ${s.theme === 'vert' ? 'selected' : ''}>Vert</option><option value="bleu" ${s.theme === 'bleu' ? 'selected' : ''}>Bleu</option></select>
    <label>Sons</label><select id="snd"><option value="on">Activés</option><option value="off" ${s.sound === false ? 'selected' : ''}>Désactivés</option></select>
    ${WEB ? `<label>Profondeur d'analyse sur ce téléphone</label><select id="wd">${[12, 14, 16, 18, 20].map((d) => `<option value="${d}" ${(s.webDepth || 16) === d ? 'selected' : ''}>Profondeur ${d}${d === 16 ? ' (conseillé)' : d >= 18 ? ' (lent)' : ' (rapide)'}</option>`).join('')}</select>
      <div class="hint">Sur téléphone, Stockfish tourne sur un seul cœur : en profondeur 16, compte environ 1 à 2 minutes par partie. Le changement s'applique au prochain lancement de l'appli.</div>
      <div class="hint">📱 Tes parties, analyses et exercices sont gardés dans ce téléphone (pas sur le Mac). Pour l'avoir comme une appli : dans Safari, bouton Partager → « Sur l'écran d'accueil ».</div>`
    : `<label>Profondeur de la synchronisation (tes dernières parties)</label><select id="sd">${[[14, 'Profondeur 14 (très rapide)'], [18, 'Profondeur 18 (conseillé, comme le mode « Rapide » de chess.com)'], [22, 'Profondeur 22 (lent, comme le mode « Normal » de chess.com)']].map(([d, l]) => `<option value="${d}" ${(S.SD || 18) === d ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="hint">La profondeur 18 est environ 5 fois plus rapide que la 22 et trouve les mêmes gaffes. Tu peux toujours réanalyser une partie en profondeur 22 en l'ouvrant, et le meilleur coup de chaque exercice est revérifié en profondeur 22.</div>`}
    <div style="margin-top:22px;display:flex;gap:10px"><button class="btn green" id="ss">Enregistrer</button></div>
    <p class="hint" id="eng"></p></div>`;
  api('/api/status').then((x) => { $('#eng').textContent = `Moteur : ${x.engine} · ${x.threads} cœur(s) · profondeur ${x.depth} · cloud Lichess et tables de finales ${x.online ? 'activés' : 'désactivés'}`; }).catch(() => {});
  $('#ss').onclick = async () => {
    const user = $('#su').value.trim(); const theme = $('#st').value; const sound = $('#snd').value === 'on';
    const extra = WEB && $('#wd') ? { webDepth: +$('#wd').value } : $('#sd') ? { syncDepth: +$('#sd').value } : {};
    if (extra.syncDepth) S.SD = extra.syncDepth;
    const changed = user.toLowerCase() !== (s.user || '').toLowerCase();
    S.settings = await api('/api/settings', { method: 'POST', body: JSON.stringify({ user, theme, sound, ...extra }) });
    applyTheme();
    if (changed) { S.games = null; S.profile = null; S.analyses = {}; }
    toast('Réglages enregistrés'); location.hash = '#/';
  };
}
function applyTheme() { document.body.classList.remove('theme-vert', 'theme-bleu'); if (S.settings.theme === 'vert') document.body.classList.add('theme-vert'); if (S.settings.theme === 'bleu') document.body.classList.add('theme-bleu'); }

// ---------- routeur ----------
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  if (!h.startsWith('partie/') && !h.startsWith('libre')) A = null;
  if (h.startsWith('brillants')) return viewBrilliants();
  if (h.startsWith('insights')) return viewInsights();
  if (h.startsWith('partie/')) { const [id, ply] = h.slice(7).split('/'); return viewGame(id, ply ? +ply : 0); }
  if (h.startsWith('libre')) return viewFree();
  if (h.startsWith('reglages')) return viewSettings();
  if (h.startsWith('entrainement')) return viewTraining();
  return viewGames();
}
window.addEventListener('hashchange', route);
(async () => {
  if (WEB) {
    document.body.classList.add('web');
    view().innerHTML = `<div class="card anaload" style="max-width:520px;margin:60px auto"><div class="spinner"></div><h3>Démarrage de Stockfish…</h3><p class="muted">Tout tourne dans ton téléphone : tes parties et tes analyses restent dedans.</p></div>`;
    try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); } catch {}
    try { LOCAL = await (await import('./web/boot.js')).boot(); }
    catch (e) { view().innerHTML = `<div class="err">Impossible de démarrer Stockfish dans ce navigateur : ${esc(e.message)}</div>`; return; }
  }
  try { S.settings = await api('/api/settings'); } catch {}
  applyTheme();
  try { S.status = await api('/api/status'); S.D = S.status.depth; S.SD = S.status.syncDepth || S.status.depth; $('#engine-name').textContent = S.status.engine + (WEB ? ' · téléphone' : ''); } catch {}
  $('#sync').onclick = doSync;
  if (S.settings.user) pollSync();
  $('#quit').onclick = async () => {
    if (!confirm('Quitter l\'appli ? (l\'analyse en arrière-plan s\'arrête aussi)')) return;
    try { await fetch('/api/quit', { method: 'POST' }); } catch {}
    document.body.innerHTML = '<div style="margin:auto;text-align:center;color:#ccc;font:600 18px sans-serif">L\'appli est fermée. Tu peux fermer cet onglet.<br><br><small style="color:#888">Pour la relancer : clique sur « Analyse Échecs » dans le Dock.</small></div>';
  };
  if (S.settings.user) loadProfile().catch(() => {});
  route();
})();

// accès pour les tests automatiques
window.__app = { S, trainMove };
