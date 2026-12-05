// Parlementer — tes DOM tombol "Kembali ke Atas" (v8.0.41, Lane 3).
// Tombol tab mengambang di tepi kanan (di bawah tab Discord) untuk
// halaman panjang (dashboard, pasar, panduan) — terutama di HP:
//   (1) #btn-top ada di dalam #app (tidak muncul di layar login),
//       berlabel "Kembali ke atas" (i18n ui.backToTop, id + en);
//   (2) Tersembunyi bawaan (tanpa .show) saat scrollY = 0;
//   (3) Muncul (.show) setelah scroll > 600px — batas: 600 tetap
//       sembunyi, 601 muncul; hilang lagi saat kembali ke 0;
//   (4) Ketuk → window.scrollTo({ top: 0, behavior: 'smooth' })
//       (reduced-motion → 'auto'; jsdom matchMedia = false);
//   (5) CSS .btn-top: fixed, tepi kanan, di bawah tab Discord
//       (top calc(50% + 81px)), transisi dimatikan saat
//       prefers-reduced-motion;
//   (6) Aset back-to-top.min.js tersaji + terdaftar ?v=8.0.57;
//   (7) initBackToTop idempotent (panggil kedua → false).
// Jalankan: TEST_LANE=3 node test/back-to-top-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3509);
const DB_PATH = testDbPath('/tmp/parlementer-back-to-top-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.57';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[back-to-top-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'back-to-top-dom-test-secret' },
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
    if (!up) return;

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domTop@test.local', password: 'rahasia123', username: 'warga_top' });
    check('Daftar warga_top (API)', r.status === 200 && r.data.ok);

    // (6) Aset modul tersaji + terdaftar dengan ?v= versi saat ini.
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: back-to-top.min.js ber-?v=8.0.57', indexHtml.includes('/js/back-to-top.min.js?v=8.0.57'));
    const modRes = await fetch(BASE + '/js/back-to-top.min.js');
    check('/js/back-to-top.min.js tersaji 200', modRes.status === 200, `status=${modRes.status}`);
    const modText = await modRes.text();
    check('back-to-top.min.js memuat initBackToTop', modText.includes('initBackToTop'));

    // (5) CSS tombol ada di style ter-minify.
    const css = await (await fetch(BASE + '/css/style.min.css')).text();
    check('style.min.css: aturan .btn-top ada', css.includes('.btn-top'));
    check('style.min.css: .btn-top di bawah tab Discord (top calc(50% + 81px))', css.includes('calc(50% + 81px)'));
    check('style.min.css: .btn-top.show memunculkan tombol', css.includes('.btn-top.show'));

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { window, document } = dom.window;

    // (1) Tombol ada di dalam #app, berlabel i18n.
    const btn = document.querySelector('#btn-top');
    check('#btn-top ada di dalam #app', !!btn && !!btn.closest('#app'));
    check('#btn-top berisi ikon panah SVG (bukan emoji)', !!btn?.querySelector('svg'));
    check('aria-label "Kembali ke atas" (i18n id)', btn?.getAttribute('aria-label') === 'Kembali ke atas', `aria-label=${btn?.getAttribute('aria-label')}`);
    check('title "Kembali ke atas"', btn?.getAttribute('title') === 'Kembali ke atas', `title=${btn?.getAttribute('title')}`);

    // (7) initBackToTop idempotent: sudah jalan saat boot → false.
    check('window.initBackToTop terekspos + idempotent', typeof window.initBackToTop === 'function' && window.initBackToTop() === false);
    check('window.backToTopShouldShow: 600 sembunyi, 601 muncul', window.backToTopShouldShow(600) === false && window.backToTopShouldShow(601) === true);

    // (2)+(3) Visibilitas mengikuti scroll — jsdom: scrollY di-stub
    // via defineProperty (window.scrollY bawaan jsdom selalu 0).
    const setScrollY = (y) => {
      try {
        Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
        return window.scrollY === y;
      } catch { return false; }
    };
    const fireScroll = () => window.dispatchEvent(new window.Event('scroll'));
    check('scrollY bisa di-stub di jsdom (600)', setScrollY(600));
    check('(2) scrollY 0: tombol tersembunyi (tanpa .show)', (() => { setScrollY(0); fireScroll(); return !btn.classList.contains('show'); })());
    check('(3) scrollY 600 (batas): tetap tersembunyi', (() => { setScrollY(600); fireScroll(); return !btn.classList.contains('show'); })());
    check('(3) scrollY 601: tombol muncul (.show)', (() => { setScrollY(601); fireScroll(); return btn.classList.contains('show'); })());
    check('(3) scrollY 1200: tombol tetap muncul', (() => { setScrollY(1200); fireScroll(); return btn.classList.contains('show'); })());

    // (4) Ketuk → scrollTo({ top: 0, behavior: 'smooth' }).
    const calls = [];
    window.scrollTo = (a) => { calls.push(a); };
    btn.click();
    check('(4) ketuk tombol → scrollTo ke atas (top 0, smooth)', calls.length === 1 && calls[0] && calls[0].top === 0 && calls[0].behavior === 'smooth', `calls=${JSON.stringify(calls)}`);

    // (3) Kembali ke atas → tombol hilang lagi.
    check('(3) scrollY 0 lagi: tombol hilang (.show dicabut)', (() => { setScrollY(0); fireScroll(); return !btn.classList.contains('show'); })());
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[back-to-top-dom] ${passed} lolos, ${failed} gagal.`);
  process.exitCode = failed ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
