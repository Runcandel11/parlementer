// Parlementer — tes DOM tanpa latar belakang (v8.0.0).
// Pengganti tes background kontekstual (v5.7.5): sejak tema Dark Gold
// (4 Des 2026, perintah pemilik 10:20 WIB) latar belakang DIHAPUS
// TOTAL — sistem PAGE_BG (12 gambar per-halaman + hero + preload +
// crossfade #page-bg-next) SUDAH DICABUT dengan sengaja dari app.js,
// index.html, CSS, dan repo (folder public/img/backgrounds/ dihapus).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Statis: app.js TANPA PAGE_BG/applyPageBg/preload/CURRENT_BG;
//       index.html TANPA div #page-bg/#page-bg-next; CSS TANPA aturan
//       #page-bg; folder public/img/backgrounds/ SUDAH TIDAK ADA;
//   (2) Server: /api/world versi 8.0.14; gambar latar lama 404;
//   (3) Runtime: pindah halaman (dashboard, perang, pasar, peta,
//       chat, parlemen, pekerjaan, pers, toko, panduan, profil,
//       konvoi, route tak dikenal) — TIDAK ADA #page-bg di DOM,
//       hero tampil TANPA background-image, navigasi tetap jalan.
// Jalankan: node test/backgrounds-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3476);
const DB_PATH = testDbPath('/tmp/parlementer-backgrounds-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.14';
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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

async function main() {
  // --- (1) Cek statis: sistem latar sudah dicabut dari sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('Statis: app.js TANPA PAGE_BG', !appSrc.includes('PAGE_BG'));
  check('Statis: app.js TANPA applyPageBg', !appSrc.includes('applyPageBg'));
  check('Statis: app.js TANPA preloadPageBgs', !appSrc.includes('preloadPageBgs'));
  check('Statis: app.js TANPA CURRENT_BG', !appSrc.includes('CURRENT_BG'));
  check('Statis: app.js TANPA deteksi format latar (AVIF)', !appSrc.includes('detectBgFormat'));
  check('Statis: app.js TANPA __preloadedBgs', !appSrc.includes('__preloadedBgs'));
  check('Statis: app.js TANPA /img/backgrounds/', !appSrc.includes('/img/backgrounds/'));
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  check('Statis: index.html TANPA <div id="page-bg">', !indexHtml.includes('<div id="page-bg"'));
  check('Statis: index.html TANPA <div id="page-bg-next">', !indexHtml.includes('<div id="page-bg-next"'));
  const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  check('Statis: CSS TANPA aturan #page-bg (hanya komentar)', !/#page-bg\s*\{/.test(css) && !/#page-bg-next\s*\{/.test(css));
  check('Statis: folder public/img/backgrounds/ SUDAH TIDAK ADA',
    !fs.existsSync(path.join(ROOT, 'public/img/backgrounds')));
  check('Statis: hero TANPA background-image inline di app.js',
    !/page-hero[^`]*background-image/.test(appSrc));

  // --- Server + DOM ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[backgrounds-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'backgrounds-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domBg@test.local', password: 'rahasia123', username: 'warga_bg' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 8.0.14', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);
    // --- (2) Gambar latar lama SUDAH TIDAK ADA di public/ ---
    // Catatan: server punya SPA fallback (app.get('*') → index.html),
    // jadi URL yang filenya sudah dihapus TIDAK 404 — yang dibuktikan
    // adalah responsnya BUKAN gambar (content-type text/html, bukan
    // image/*). File di disk sudah tidak ada (cek statis di atas).
    for (const f of ['city', 'night', 'market']) {
      const res = await fetch(`${BASE}/img/backgrounds/${f}.jpg`);
      const ct = res.headers.get('content-type') || '';
      check(`Server: /img/backgrounds/${f}.jpg BUKAN lagi gambar (file dihapus)`, !ct.includes('image/'), `status=${res.status} ct=${ct}`);
    }

    // --- (3) Navigasi antar halaman: tanpa latar, hero solid, fungsi jalan ---
    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const heroBg = () => (document.querySelector('.page-hero')?.style?.backgroundImage || '');
    check('#page-bg TIDAK ADA di DOM (dashboard)', !document.querySelector('#page-bg'));
    check('Dashboard: hero tampil (panel solid)', !!document.querySelector('.page-hero'));
    check('Dashboard: hero TANPA background-image', heroBg() === '', heroBg());

    const go = async (hash) => {
      window.location.hash = hash;
      await sleep(1600);
    };
    const noBgAt = async (label) => {
      check(`${label}: TIDAK ADA #page-bg di DOM`, !document.querySelector('#page-bg'));
      check(`${label}: hero TANPA background-image`, heroBg() === '', heroBg());
    };
    await go('#/war');
    check('Perang: halaman tampil', (document.querySelector('#page')?.textContent || '').length > 100);
    await noBgAt('Perang');
    await go('#/market');
    check('Pasar: halaman tampil', (document.querySelector('#page')?.textContent || '').length > 100);
    await noBgAt('Pasar');
    await go('#/map');
    await noBgAt('Peta');
    await go('#/chat');
    await noBgAt('Chat');
    await go('#/parliament');
    await noBgAt('Parlemen');
    await go('#/jobs');
    await noBgAt('Pekerjaan');
    await go('#/press');
    await noBgAt('Pers');
    await go('#/shop');
    await noBgAt('Toko');
    await go('#/book');
    await noBgAt('Panduan');
    await go('#/profile');
    await noBgAt('Profil');
    await go('#/convoy');
    await noBgAt('Konvoi');
    await go('#/tidakada');
    check('Route tak dikenal: halaman 404 tampil', (document.querySelector('#page')?.textContent || '').includes('404') || (document.querySelector('#page')?.textContent || '').includes('tidak ditemukan'));
    await noBgAt('Route tak dikenal');
    await go('#/war-world');
    await noBgAt('Dunia Perang');
    check('TIDAK ADA preload latar (__preloadedBgs undefined)',
      dom.window.__preloadedBgs === undefined);
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[backgrounds-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
