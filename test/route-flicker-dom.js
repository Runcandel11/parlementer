// Parlementer — tes DOM kedip pindah tab (v8.0.0).
// Membuktikan (di jsdom + server sungguhan) perbaikan bug pemilik
// 29 Nov 2026 00:45 WIB: setelah v5.7.22 "UI Fluid", UI BERKEDIP tiap
// pindah tab (dashboard/pekerjaan/pasar/obrolan/profil/menu).
// Akar masalah dulu (tiga lapis, semua jalan di SETIAP route):
//   (1) applyPageBg() memasang ulang style.backgroundImage di #page-bg
//       tiap route — gambar 60–225 KB TIDAK di-preload, jadi tiap ganti
//       tab latar berkedip gelap selagi gambar baru diunduh/decode.
//   (2) route() langsung menimpa #page dengan skeleton shimmer di tiap
//       route — halaman yang render instan pun berkedip isi → shimmer.
//   (3) .page > * beranimasi pageIn (fade + naik 6px) di SETIAP mount
//       karena innerHTML dipasang ulang — seluruh halaman fade-in tiap
//       ganti tab.
// Perbaikan yang dibuktikan tes ini:
//   (1) v8.0.0: lapisan (1) HILANG TOTAL — sistem latar (PAGE_BG,
//       applyPageBg, preload, #page-bg/#page-bg-next) DICABUT; tidak
//       ada lagi yang bisa berkedip dari latar. Tes ini membuktikan
//       pencabutannya (statis + runtime) — bukan lagi crossfade.
//   (2) Skeleton HANYA bila halaman lama termuat (>200 ms) — halaman
//       lama tetap tampil selama menunggu; halaman render instan tidak
//       pernah melihat skeleton.
//   (3) Animasi masuk halaman hanya di render pertama sesi (#app tanpa
//       class 'routed'); pindah tab berikutnya tanpa pageIn.
// Batasan: jsdom tidak mengukur kedip visual (paint) — tes ini membuktikan
// mekanismenya (DOM tidak disentuh ulang, skeleton tertunda, class
// 'routed' dipasang). Verifikasi visual akhir tetap di browser
// sungguhan (parent).
// Jalankan: node test/route-flicker-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3480);
const DB_PATH = testDbPath('/tmp/parlementer-route-flicker-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.15';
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
      // Mata-mata Image: mencatat semua src yang diminta — di v8 TIDAK
      // BOLEH ada permintaan /img/backgrounds/ lagi.
      window.__imgSrcs = [];
      const RealImage = window.Image;
      const realSrcDesc = Object.getOwnPropertyDescriptor(RealImage.prototype, 'src');
      window.Image = function (...args) {
        const img = new RealImage(...args);
        let cur = '';
        Object.defineProperty(img, 'src', {
          configurable: true,
          enumerable: true,
          get() { return cur; },
          set(v) {
            cur = String(v);
            window.__imgSrcs.push(cur);
            if (realSrcDesc && realSrcDesc.set) realSrcDesc.set.call(img, v);
          },
        });
        return img;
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

async function main() {
  // --- (A) Cek statis dari sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  check('Statis: app.js TANPA applyPageBg (sistem latar dicabut v8)', !appSrc.includes('applyPageBg'));
  check('Statis: app.js TANPA PAGE_BG', !appSrc.includes('PAGE_BG'));
  check('Statis: app.js TANPA preloadPageBgs', !appSrc.includes('preloadPageBgs'));
  check('Statis: index.html TANPA <div id="page-bg">', !indexHtml.includes('<div id="page-bg"'));
  check('Statis: index.html TANPA <div id="page-bg-next">', !indexHtml.includes('<div id="page-bg-next"'));
  check('Statis: CSS TANPA aturan #page-bg (hanya komentar)', !/#page-bg\s*\{/.test(css));
  check('Statis: route() tunda skeleton 200 ms + guard konten lama', /skelTimer\s*=\s*setTimeout[\s\S]*?200\)/.test(appSrc) && /prevHtml/.test(appSrc));
  check('Statis: route() pasang class routed mulai pindah tab ke-2', /appRouted/.test(appSrc) && /classList\.add\('routed'\)/.test(appSrc));
  check('Statis: CSS #app.routed mematikan pageIn', /#app\.routed\s+\.page\s*>\s*\*\s*\{\s*animation:\s*none;/.test(css));

  // --- Server + DOM ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[route-flicker-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'route-flicker-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domFlicker@test.local', password: 'rahasia123', username: 'warga_flicker' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 8.0.15', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const appEl = document.querySelector('#app');
    const heroBg = () => (document.querySelector('.page-hero')?.style?.backgroundImage || '');
    const go = async (hash, waitMs = 1600) => { window.location.hash = hash; await sleep(waitMs); };

    check('#page-bg TIDAK ADA di DOM (dashboard)', !document.querySelector('#page-bg'));
    check('#page-bg-next TIDAK ADA di DOM (dashboard)', !document.querySelector('#page-bg-next'));
    check('Dashboard: hero tampil TANPA background-image', !!document.querySelector('.page-hero') && heroBg() === '', heroBg());
    check('Render pertama: #app BELUM punya class routed (animasi masuk jalan)', !!appEl && !appEl.classList.contains('routed'));

    // --- (B) TIDAK ADA permintaan gambar latar setelah boot ---
    await sleep(1200);
    const srcs = window.__imgSrcs || [];
    check('Boot: TIDAK ADA Image latar yang diminta', !srcs.some((s) => s.includes('/img/backgrounds/')), `${srcs.length} src tercatat`);
    check('Boot: __preloadedBgs TIDAK ADA', window.__preloadedBgs === undefined);

    // --- (C) Pindah tab: tanpa latar, tanpa crossfade, konten tetap tampil ---
    await go('#/notifications', 600);
    check('Pindah dashboard → notifikasi: TIDAK ADA #page-bg', !document.querySelector('#page-bg'));
    check('Pindah dashboard → notifikasi: hero TANPA background-image', heroBg() === '', heroBg());
    check('Pindah tab ke-2: #app punya class routed (tanpa pageIn lagi)', !!appEl && appEl.classList.contains('routed'));

    // --- (D) Putaran tab cepat: navigasi jalan, tanpa latar di mana pun ---
    await go('#/market', 900);
    check('Pasar: halaman tampil', (document.querySelector('#page')?.textContent || '').length > 100);
    check('Pasar: TIDAK ADA #page-bg', !document.querySelector('#page-bg'));
    await go('#/war', 900);
    check('Perang: halaman tampil', (document.querySelector('#page')?.textContent || '').length > 100);
    check('Perang: TIDAK ADA #page-bg', !document.querySelector('#page-bg'));
    await go('#/map', 900);
    check('Peta: halaman tampil', (document.querySelector('#page')?.textContent || '').length > 100);
    check('Peta: TIDAK ADA #page-bg', !document.querySelector('#page-bg'));
    await go('#/dashboard', 900);
    check('Kembali ke dashboard: TIDAK ADA #page-bg', !document.querySelector('#page-bg'));
    check('Akhir: TIDAK ADA Image latar yang diminta selama putaran tab',
      !(window.__imgSrcs || []).some((s) => s.includes('/img/backgrounds/')));

    // --- (E) Skeleton: halaman lambat 150 ms TIDAK berkedip skeleton ---
    // Catatan harness: window.fetch di sini adalah fetch Node (jar),
    // yang MENOLAK AbortSignal jsdom ("Expected signal ... to be an
    // instance of AbortSignal") — api() lalu mengulang percobaan TANPA
    // sinyal, sehingga jeda buatan di bawah terhitung DUA KALI (150 ms
    // jadi ~300 ms, 600 ms jadi ~1200 ms) dan cek (F) gagal sistematis.
    // Di browser sungguhan sinyal dan fetch satu realm — percobaan
    // pertama selalu berhasil. Jadi wrapper ini MEMBUANG signal sebelum
    // meneruskan ke realFetch: jeda buatan terhitung sekali, seperti
    // browser sungguhan.
    const noSignalOpts = (opts) => { const { signal, ...rest } = opts || {}; return rest; };
    const realFetch = window.fetch;
    window.fetch = (url, opts) => {
      if (String(url).includes('/api/jobs')) return sleep(150).then(() => realFetch(url, noSignalOpts(opts)));
      return realFetch(url, noSignalOpts(opts));
    };
    window.location.hash = '#/jobs';
    await sleep(100);
    check('Pekerjaan lambat 150ms (t=100ms): TIDAK ada skeleton (konten lama tetap tampil)', !document.querySelector('.skel'));
    await sleep(600);
    check('Pekerjaan lambat 150ms: konten pekerjaan tampil, skeleton hilang', !document.querySelector('.skel') && (document.querySelector('#page')?.textContent || '').includes('KANTOR KETENAGAKERJAAN'));

    // --- (F) Skeleton: halaman SANGAT lambat (600 ms) tetap menampilkan loading ---
    // (signal dibuang seperti di (E) — lihat catatan harness di atas.)
    window.fetch = (url, opts) => {
      if (String(url).includes('/api/jobs')) return sleep(600).then(() => realFetch(url, noSignalOpts(opts)));
      return realFetch(url, noSignalOpts(opts));
    };
    window.location.hash = '#/dashboard';
    await sleep(1200);
    window.location.hash = '#/jobs';
    await sleep(350);
    check('Pekerjaan lambat 600ms (t=350ms): skeleton TAMPIL (loading state tetap ada)', !!document.querySelector('.skel'));
    await sleep(800);
    check('Pekerjaan lambat 600ms: konten pekerjaan tampil, skeleton hilang', !document.querySelector('.skel') && (document.querySelector('#page')?.textContent || '').includes('KANTOR KETENAGAKERJAAN'));
    window.fetch = realFetch;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[route-flicker-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
