// Parlementer — tes DOM panel CS bisa di-scroll + panel lebih tinggi
// (v6.0.22, perintah pemilik 29 Nov 2026 — BUKAN drag, itu dibatalkan).
// Membuktikan di UI (jsdom + server sungguhan):
//   (1) Panel memakai hampir penuh tinggi viewport (top: 12px,
//       bottom: 12px, tanpa translateY(-50%) / max-height lama) —
//       tinggi tersirat >= 85% tinggi viewport.
//   (2) Daftar chat bisa di-scroll saat pesan melebihi tinggi daftar:
//       overflow-y auto + min-height: 0 + overscroll-behavior contain,
//       scrollTop bisa diubah.
//   (3) Auto-scroll hanya bila ada pesan baru DAN pengguna sudah di
//       dekat bawah (<= 80px); sedang membaca pesan lama -> posisi
//       TIDAK ditarik paksa saat render/polling; tanpa pesan baru,
//       posisi scroll tidak berubah sama sekali.
//   (4) Tombol X, input, dan kirim tetap jalan.
// Catatan: jsdom TIDAK punya mesin layout (scrollHeight/clientHeight
// selalu 0) — geometri overflow disimulasikan dengan defineProperty
// pada elemen, sementara aturan CSS + logika scroll diverifikasi
// sungguhan. Cek visual browser sungguhan tetap perlu setelah live.
// Jalankan: node test/cs-panel-scroll-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3486);
const DB_PATH = testDbPath('/tmp/parlementer-cs-panel-scroll-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.17';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar() {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
      };
    },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1800);
  return dom;
}

// Simulasi overflow di jsdom (tanpa mesin layout): daftar seolah berisi
// 1000px konten dalam viewport daftar 300px.
function mockListOverflow(list) {
  Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true });
  Object.defineProperty(list, 'clientHeight', { value: 300, configurable: true });
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[cs-panel-scroll-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'cs-scroll-test-secret', ADMIN_BOOTSTRAP_CODE: 'cs-scroll-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.17', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) CSS: panel tinggi penuh + daftar bisa menyusut ---
    const css = await (await fetch(BASE + '/css/style.css')).text();
    const panelRule = (css.match(/\.cs-panel \{[^}]*\}/) || [''])[0];
    const listRule = (css.match(/\.cs-list \{[^}]*\}/) || [''])[0];
    check('CSS: panel top: 12px + bottom: 12px (tinggi pasti, bukan max-height)',
      panelRule.includes('top: 12px') && panelRule.includes('bottom: 12px'), panelRule.slice(0, 160));
    check('CSS: panel tidak lagi translateY(-50%) / max-height 480px',
      !panelRule.includes('translateY(-50%)') && !panelRule.includes('max-height: min(480px, 80vh)'));
    check('CSS: .cs-list min-height: 0 (bisa menyusut di bawah konten)',
      listRule.includes('min-height: 0'));
    check('CSS: .cs-list overflow-y auto + overscroll-behavior contain',
      listRule.includes('overflow-y: auto') && listRule.includes('overscroll-behavior: contain'));
    check('CSS: .cs-list -webkit-overflow-scrolling touch (iOS)',
      listRule.includes('-webkit-overflow-scrolling: touch'));
    check('CSS: TIDAK ada sisa drag panel (cs-dragged / wireCsPanelDrag)',
      !css.includes('cs-dragged') && !css.includes('wireCsPanelDrag'));

    const jarA = makeJar();
    const jarCSA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'csscroll@test.local', password: 'rahasia123', username: 'cs_scroll' });
    check('Daftar pemain cs_scroll (API)', r.status === 200 && r.data.ok);
    r = await api(jarCSA, '/api/auth/register', { email: 'csscroll-agent@test.local', password: 'rahasia123', username: 'cs_scroll_agent' });
    check('Daftar akun agen CS (API)', r.status === 200 && r.data.ok);
    const meCSA0 = (await api(jarCSA, '/api/me', undefined, 'GET')).data;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(meCSA0.user.id);
      db.close();
    }

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const panel = document.querySelector('#cs-panel');
    const list = document.querySelector('#cs-list');

    // --- (2) Geometri panel: hampir penuh tinggi viewport ---
    const cs = window.getComputedStyle(panel);
    check('Panel: position fixed', cs.position === 'fixed', `position=${cs.position}`);
    check('Panel: top 12px + bottom 12px (computed)',
      cs.top === '12px' && cs.bottom === '12px', `top=${cs.top} bottom=${cs.bottom}`);
    check('Panel: tanpa transform translateY',
      !String(cs.transform).includes('translateY'), `transform=${cs.transform}`);
    const impliedH = window.innerHeight - 24;
    check('Panel: tinggi tersirat >= 85% tinggi viewport',
      impliedH >= window.innerHeight * 0.85, `${impliedH}px dari ${window.innerHeight}px`);

    // --- (3) Buka panel + kirim pesan pertama ---
    document.querySelector('#btn-cs').click();
    await sleep(1300);
    check('Klik tombol CS → panel terbuka', panel.hidden === false);
    const input = document.querySelector('#cs-text');
    input.focus();
    check('Input bisa difokuskan', document.activeElement === input);
    input.value = 'Pesan pertama untuk di-scroll.';
    document.querySelector('#btn-cs-send').click();
    await sleep(1300);
    check('Pesan pemain muncul di panel',
      (list.textContent || '').includes('Pesan pertama untuk di-scroll.'));

    // --- (4) Daftar bisa di-scroll (overflow disimulasikan) ---
    mockListOverflow(list);
    check('Daftar: scrollHeight > clientHeight (ada yang bisa di-scroll)',
      list.scrollHeight > list.clientHeight, `scrollH=${list.scrollHeight} clientH=${list.clientHeight}`);
    list.scrollTop = 0;
    check('Daftar: scrollTop bisa diubah ke 0', list.scrollTop === 0);
    list.scrollTop = 100;
    check('Daftar: scrollTop bisa diubah ke 100', list.scrollTop === 100);

    // Ambil thread id untuk balasan agen.
    r = await api(jarCSA, '/api/admin/cs', undefined, 'GET');
    const threadId = r.data.threads?.[0]?.id;
    check('Agen CS melihat thread pemain', !!threadId, `threads=${r.data.threads?.length}`);

    // --- (5) Sudah di bawah + pesan baru → ikut ke bawah ---
    list.scrollTop = 700; // 1000 - 700 - 300 = 0 <= 80 → dekat bawah
    r = await api(jarCSA, '/api/admin/cs/' + threadId + '/reply', { body: 'Balasan satu dari CS.' });
    check('Agen CS balas #1 (API)', r.status === 200, `status=${r.status}`);
    await window.renderCsThread();
    await sleep(300);
    check('Pesan baru muncul di panel', (list.textContent || '').includes('Balasan satu dari CS.'));
    check('Sudah di bawah + pesan baru → scroll ke bawah (scrollTop = scrollHeight)',
      list.scrollTop === list.scrollHeight, `scrollTop=${list.scrollTop} scrollHeight=${list.scrollHeight}`);

    // --- (6) Sedang membaca pesan lama + pesan baru → TIDAK ditarik ---
    list.scrollTop = 100; // 1000 - 100 - 300 = 600 > 80 → jauh dari bawah
    r = await api(jarCSA, '/api/admin/cs/' + threadId + '/reply', { body: 'Balasan dua dari CS.' });
    check('Agen CS balas #2 (API)', r.status === 200, `status=${r.status}`);
    await window.renderCsThread();
    await sleep(300);
    check('Pesan baru kedua muncul di panel', (list.textContent || '').includes('Balasan dua dari CS.'));
    check('Membaca pesan lama + pesan baru → scroll TETAP di 100 (tidak ditarik)',
      list.scrollTop === 100, `scrollTop=${list.scrollTop}`);

    // --- (7) Tanpa pesan baru → posisi scroll tidak berubah ---
    list.scrollTop = 150;
    await window.renderCsThread();
    await sleep(300);
    check('Tanpa pesan baru → scroll TETAP di 150', list.scrollTop === 150, `scrollTop=${list.scrollTop}`);

    // --- (8) Tombol X tetap menutup; input tetap bisa diketik ---
    input.value = 'ketikan tes';
    check('Input tetap bisa diisi', input.value === 'ketikan tes');
    document.querySelector('#cs-close').click();
    await sleep(300);
    check('Tombol ✕ menutup panel', panel.hidden === true);
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[cs-panel-scroll-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[cs-panel-scroll-dom] ERROR:', e); process.exit(1); });
