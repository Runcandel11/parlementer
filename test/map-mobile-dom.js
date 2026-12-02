// Parlementer — tes DOM peta di HP: panel pengaturan tidak menutupi peta
// (v6.0.29, laporan Vincent 29 Nov 2026: "kalau main dihp, map nya
// ketutup sama settingan nya").
//
// BUG (sebelum perbaikan): ketiga kontrol peta — kolom Cari (kiri atas),
// kontrol zoom + Reset + Lokasi saya (kanan atas), panel Lapisan Peta
// (kiri bawah) — adalah anak `.map-overlay` yang diposisikan ABSOLUT di
// dalam `#big-map-wrap`. Di HP (lebar ~390px) peta hanya setinggi
// ~140px (rasio 1000:360), sementara ketiga overlay itu menutupi hampir
// seluruh permukaan peta: cari ~168×60px, zoom ~180×74px, lapisan
// ~179×90px — wilayah di tengah praktis tidak terlihat / tidak bisa
// diklik. Perbaikan: kontrol pindah ke wadah `.map-toolbar` yang jadi
// SAUDARA `#big-map-wrap` (bukan anaknya); di desktop toolbar tetap
// menutupi peta persis seperti overlay lama (World Dominion, pilihan
// Khalid 28 Nov 18:15 WIB), di HP (≤560px) toolbar mengalir di BAWAH
// peta (position: static) sehingga peta 100% terlihat.
//
// Membuktikan (di jsdom + server sungguhan):
//   (1) STRUKTUR: `.map-toolbar` ada, jadi saudara `#big-map-wrap`,
//       dan ketiga `.map-overlay` ada DI DALAM toolbar — bukan di dalam
//       `#big-map-wrap` (jadi secara struktur tidak bisa menutupi peta).
//   (2) CSS HP: ada aturan `@media (max-width: 560px)` yang membuat
//       `.map-toolbar .map-overlay` jadi `position: static` + toolbar
//       jadi kolom flex di bawah peta.
//   (3) CSS DESKTOP: `.map-toolbar` tetap `position: absolute; inset: 0`
//       di atas peta (tampilan World Dominion dipertahankan).
//   (4) PERILAKU TETAP: cari wilayah, zoom +/reset, dan tombol lapisan
//       masih bekerja (ID + handler sama); panel bawah masih menampilkan
//       wilayah pemain; `.big-map-wrap` tetap `touch-action: none`.
// Jalankan: node test/map-mobile-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3492);
const DB_PATH = testDbPath('/tmp/parlementer-map-mobile-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.71';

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
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[map-mobile-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'map-mobile-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    // Tunggu server siap (polling /api/world, maks 20 dtk) — bukan sleep tetap.
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); if (r.ok) up = true; } catch {}
      if (!up) await sleep(500);
    }
    check('Server siap (/api/world)', up);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domPetaHp@test.local', password: 'rahasia123', username: 'warga_peta_hp' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    // Paksa spawn = Kepulauan Riau (id 1) supaya deterministik (pola map-dom).
    {
      const dbSpawn = new DatabaseSync(DB_PATH);
      dbSpawn.prepare("UPDATE citizens SET region_id = 1, home_region_id = 1 WHERE user_id = (SELECT id FROM users WHERE username = 'warga_peta_hp')").run();
      dbSpawn.close();
    }
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 7.0.71', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/map', jarA);
    const { window } = dom;
    const { document } = window;
    for (let i = 0; i < 30 && !document.querySelector('#big-map'); i++) await sleep(200);
    check('Peta: SVG #big-map tampil', !!document.querySelector('#big-map'));
    check('Peta: 17 kelompok wilayah (.map-region-g)', document.querySelectorAll('.map-region-g').length === 17, `n=${document.querySelectorAll('.map-region-g').length}`);

    // --- (1) STRUKTUR: toolbar = saudara wadah peta, overlay di dalamnya ---
    const wrap = document.querySelector('#big-map-wrap');
    const toolbar = document.querySelector('.map-toolbar');
    check('Toolbar: .map-toolbar ada', !!toolbar);
    check('Toolbar: saudara #big-map-wrap (satu induk)', !!toolbar && !!wrap && toolbar.parentElement === wrap.parentElement, toolbar ? `induk toolbar=${toolbar.parentElement?.className}` : '');
    const overlays = [...document.querySelectorAll('.map-overlay')];
    check('Toolbar: 3 overlay kontrol ada', overlays.length === 3, `n=${overlays.length}`);
    check('Toolbar: semua overlay ada DI DALAM .map-toolbar', overlays.length === 3 && overlays.every((el) => el.closest('.map-toolbar')));
    check('Toolbar: TIDAK ADA overlay di dalam #big-map-wrap', !!wrap && wrap.querySelectorAll('.map-overlay').length === 0, `n=${wrap?.querySelectorAll('.map-overlay').length}`);
    check('Toolbar: cari di toolbar (kiri atas)', !!document.querySelector('.map-toolbar .map-overlay-tl #map-search'));
    check('Toolbar: zoom + Lokasi saya di toolbar (kanan atas)', !!document.querySelector('.map-toolbar .map-overlay-tr #map-zoom-slider') && !!document.querySelector('.map-toolbar .map-overlay-tr #map-locate-me'));
    check('Toolbar: Lapisan Peta di toolbar (kiri bawah)', !!document.querySelector('.map-toolbar .map-overlay-bl #map-layer-politics') && !!document.querySelector('.map-toolbar .map-overlay-bl #map-layer-pop') && !!document.querySelector('.map-toolbar .map-overlay-bl #map-layer-war'));

    // --- (2)(3) CSS: desktop overlay, HP mengalir di bawah peta ---
    const css = fs.readFileSync(ROOT + 'public/css/style.css', 'utf8');
    check('CSS: .map-toolbar absolute inset 0 di desktop (World Dominion dipertahankan)', /\.map-toolbar\s*\{[^}]*position:\s*absolute[^}]*inset:\s*0/.test(css));
    check('CSS: aturan HP (max-width: 560px) membuat overlay jadi static', /@media\s*\(max-width:\s*560px\)\s*\{[\s\S]*?\.map-toolbar\s+\.map-overlay\s*\{[^}]*position:\s*static/.test(css));
    check('CSS: aturan HP membuat toolbar kolom flex di bawah peta', /@media\s*\(max-width:\s*560px\)\s*\{[\s\S]*?\.map-toolbar\s*\{[^}]*position:\s*static[^}]*display:\s*flex/.test(css));
    check('CSS: aturan HP menghapus batas 46vw panel Lapisan Peta', !/@media\s*\(max-width:\s*560px\)\s*\{[\s\S]*?\.map-overlay-bl\s*\{\s*max-width:\s*46vw/.test(css));
    check('CSS: .big-map-wrap tetap touch-action none', /\.big-map-wrap\s*\{[^}]*touch-action:\s*none/.test(css));

    // --- (4) PERILAKU TETAP: cari, zoom, lapisan, panel bawah ---
    const search = document.querySelector('#map-search');
    search.value = 'papua';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    await sleep(300);
    check('Cari "papua": Papua ditandai .match', !!document.querySelector('.map-region-g[data-name="papua"].match'));
    check('Cari "papua": 16 wilayah lain diredupkan (.dim)', document.querySelectorAll('.map-region-g.dim').length === 16, `n=${document.querySelectorAll('.map-region-g.dim').length}`);
    search.value = '';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    await sleep(300);
    check('Cari dikosongkan: tidak ada lagi .dim/.match', document.querySelectorAll('.map-region-g.dim').length === 0 && document.querySelectorAll('.map-region-g.match').length === 0);

    const svg = document.querySelector('#big-map');
    document.querySelector('#map-zoom-in')?.click();
    await sleep(200);
    check('Zoom: klik + → transform scale(1.5)', (svg.style.transform || '').includes('scale(1.5)'), `transform=${svg.style.transform}`);
    document.querySelector('#map-zoom-reset')?.click();
    await sleep(200);
    check('Zoom: reset menghapus .map-zoomed', !document.querySelector('#big-map-wrap.map-zoomed'));

    document.querySelector('#map-layer-war')?.click();
    await sleep(200);
    check('Lapisan: klik Perang → lapisan mati', !document.querySelector('#big-map-wrap')?.classList.contains('map-layer-war'));
    document.querySelector('#map-layer-war')?.click();
    await sleep(200);
    check('Lapisan: klik Perang lagi → lapisan aktif kembali', !!document.querySelector('#big-map-wrap')?.classList.contains('map-layer-war'));

    const panelTxt = document.querySelector('#map-panel-body')?.textContent || '';
    check('Panel bawah: menampilkan wilayah pemain (Kepulauan Riau)', panelTxt.includes('Kepulauan Riau'), `panel=${panelTxt.slice(0, 60)}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[map-mobile-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
