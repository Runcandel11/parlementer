// Parlementer — tes DOM smooth transisi + smooth scroll (v7.0.3, jsdom + server sungguhan).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.3 (tanpa migrasi skema);
//   (2) Scroll halus: html + daftar menu drawer + modal + strip tab (scroll-behavior: smooth);
//   (3) Transisi antar tab/bagian: #page memudar + naik tipis (opacity +
//       transform saja, token --motion-hover 200ms) lewat class .page-enter
//       yang dipasang route() SETELAH konten render lalu dilepas via rAF;
//   (4) prefers-reduced-motion mematikan semuanya (scroll auto, transisi
//       #page none, .page-enter netral);
//   (5) .chat-list SENGAJA tidak smooth (auto-scroll pesan baru harus instan);
//   (6) Helper scrollIntoViewSmooth dipakai kedua scrollIntoView yang ada
//       dan menghormati reduced-motion (bukan 'smooth' mentah);
//   (7) Animasi lama TIDAK dihapus (goldShine, pageIn, guard #app.routed);
//   (8) Perilaku route di jsdom: route pertama TIDAK memakai .page-enter,
//       pindah tab ke-2 memunculkan class itu sesaat lalu hilang.
// Catatan jujur: jsdom tidak merender visual sungguhan — "halus" dibuktikan
// lewat nilai CSS + perilaku class-nya. Periksa visual akhir di HP pemilik.
// Jalankan: node test/smooth-ui-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3518);
const DB_PATH = testDbPath('/tmp/parlementer-smooth-ui-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.21';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
// Aturan EFEKTIF = kemunculan TERAKHIR selector itu di file CSS.
function lastRule(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  const all = [...css.matchAll(re)];
  return all.length ? all[all.length - 1][1] : '';
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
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
const hasEnter = (dom) => !!dom.window.document.querySelector('#page')?.classList.contains('page-enter');
const activeTab = (dom) => dom.window.document.querySelector('#bottom-nav .bottom-nav-item.active')?.dataset.route || null;

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[smooth-ui-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'smooth-ui-dom-test-secret' },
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
    if (!up) { console.log('[smooth-ui-dom] server tidak menyala'); process.exitCode = 1; return; }

    // --- (1) Versi ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.21', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 60 (mata uang daerah + transfer bank, dari src/db.js)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 75'));

    // --- (2)+(3)+(4) CSS statis ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('seksi v7.0.1 smooth ada di CSS', css.includes('v7.0.1 — SMOOTH TRANSISI'));
    check('html: scroll-behavior smooth', css.includes('html { scroll-behavior: smooth; }'));
    check('drawer-nav/modal/tab: scroll-behavior smooth',
      css.includes('#drawer-nav, .modal-card, .tabs, .chat-tabs { scroll-behavior: smooth; }'));
    check('#page: transisi opacity + transform (token motion)',
      css.includes('#page { transition: opacity var(--motion-hover) ease, transform var(--motion-hover) var(--motion-ease-out); }'));
    check('#page.page-enter: opacity 0 + naik 6px',
      css.includes('#page.page-enter { opacity: 0; transform: translateY(6px); }'));
    check('reduced-motion: scroll-behavior auto',
      css.includes('html, #drawer-nav, .modal-card, .tabs, .chat-tabs { scroll-behavior: auto; }'));
    check('reduced-motion: transisi #page dimatikan',
      css.includes('#page { transition: none; }'));
    check('reduced-motion: .page-enter netral (opacity 1, tanpa geser)',
      css.includes('#page.page-enter { opacity: 1; transform: none; }'));
    // Seksi smooth berakhir di penanda seksi berikutnya (/* --- ...): setelah
    // merge v7.0.3, blok lag-kompresi mengikuti seksi smooth di akhir file dan
    // mengandung 'blur(10px)' — slice sampai akhir file akan salah menuduh
    // seksi smooth memakai blur.
    const smoothStart = css.indexOf('v7.0.1 — SMOOTH TRANSISI');
    const smoothEnd = css.indexOf('\n/* ---', smoothStart);
    const smoothSection = smoothEnd === -1 ? css.slice(smoothStart) : css.slice(smoothStart, smoothEnd);
    check('seksi baru tanpa blur/filter (tidak memperparah lag scroll)',
      !smoothSection.includes('backdrop-filter') && !smoothSection.includes('filter:') && !smoothSection.includes('blur('));
    check('.chat-list SENGAJA tanpa scroll-behavior (auto-scroll instan)',
      !lastRule(css, '.chat-list').includes('scroll-behavior'));

    // --- (6)+(7) app.js statis ---
    const jsRes = await fetch(BASE + '/js/app.js');
    const js = await jsRes.text();
    check('app.js disajikan (200)', jsRes.status === 200 && js.length > 10000, `bytes=${js.length}`);
    check('helper scrollIntoViewSmooth ada', js.includes('function scrollIntoViewSmooth(el, opts)'));
    check('helper memeriksa prefers-reduced-motion',
      js.includes("matchMedia('(prefers-reduced-motion: reduce)')"));
    check('helper dipakai di panel edit leaderboard',
      js.includes("scrollIntoViewSmooth($('#lb-edit-panel'), { block: 'nearest' })"));
    check('helper dipakai di form dirikan perusahaan',
      js.includes("scrollIntoViewSmooth(document.querySelector('#found-form'), { block: 'start' })"));
    check('tidak ada lagi scrollIntoView smooth mentah',
      !js.includes("scrollIntoView?.({ behavior: 'smooth'") && !js.includes("scrollIntoView({ behavior: 'smooth'"));
    check('hook pageEnter ada', js.includes('function pageEnter()'));
    check('route() menjaga wasRouted (route pertama tidak pakai transisi)',
      js.includes('const wasRouted = appRouted;'));
    check('route() memanggil pageEnter setelah konten render',
      js.includes('if (wasRouted) pageEnter();'));
    check('pageEnter melepas class lewat requestAnimationFrame',
      js.includes("requestAnimationFrame(() => pg.classList.remove('page-enter'))"));
    check('animasi lama utuh: goldShine masih ada', css.includes('@keyframes goldShine'));
    check('animasi lama utuh: pageIn masih ada', css.includes('@keyframes pageIn'));
    check('guard v6.0.1 utuh: #app.routed mematikan pageIn',
      css.includes('#app.routed .page > * { animation: none; }'));

    // --- (8) Perilaku route di jsdom ---
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domSmooth@test.local', password: 'rahasia123', username: 'warga_smooth' });
    check('Daftar warga_smooth (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { document } = dom.window;
    check('route pertama: #page TIDAK memakai .page-enter', !hasEnter(dom));
    check('dashboard ter-render (tab aktif dashboard)', activeTab(dom) === 'dashboard', `tab=${activeTab(dom)}`);

    // Pindah tab ke-2: class .page-enter harus muncul sesaat lalu hilang.
    dom.window.location.hash = '#/jobs';
    let seenEnter = false;
    for (let i = 0; i < 600 && !seenEnter; i++) { if (hasEnter(dom)) seenEnter = true; else await sleep(5); }
    check('pindah tab ke-2: .page-enter muncul sesaat', seenEnter);
    let gone = false;
    for (let i = 0; i < 600 && !gone; i++) { if (!hasEnter(dom)) gone = true; else await sleep(5); }
    check('pindah tab ke-2: .page-enter hilang lagi (konten tampil penuh)', gone);
    await sleep(1500);
    check('tab aktif mengikuti route (jobs)', activeTab(dom) === 'jobs', `tab=${activeTab(dom)}`);
    check('halaman jobs ter-render (konten #page tidak kosong)',
      (document.querySelector('#page')?.textContent || '').trim().length > 50);
    check('setelah settle: #page bersih dari .page-enter', !hasEnter(dom));
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[smooth-ui-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error('[smooth-ui-dom] error:', e); process.exitCode = 1; });
