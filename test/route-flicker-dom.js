// Parlementer — tes DOM kedip pindah tab (v6.0.5).
// Membuktikan (di jsdom + server sungguhan) perbaikan bug pemilik
// 29 Nov 2026 00:45 WIB: setelah v5.7.22 "UI Fluid", UI BERKEDIP tiap
// pindah tab (dashboard/pekerjaan/pasar/obrolan/profil/menu).
// Akar masalah (tiga lapis, semua jalan di SETIAP route):
//   (1) applyPageBg() memasang ulang style.backgroundImage di #page-bg
//       tiap route — gambar 60–225 KB TIDAK di-preload, jadi tiap ganti
//       tab latar berkedip gelap selagi gambar baru diunduh/decode.
//   (2) route() langsung menimpa #page dengan skeleton shimmer di tiap
//       route — halaman yang render instan pun berkedip isi → shimmer.
//   (3) .page > * beranimasi pageIn (fade + naik 6px) di SETIAP mount
//       karena innerHTML dipasang ulang — seluruh halaman fade-in tiap
//       ganti tab.
// Perbaikan yang dibuktikan tes ini:
//   (1) Preload semua gambar latar sekali (preloadPageBgs, setelah load
//       pertama); applyPageBg tidak menyentuh DOM bila latar tujuan sama;
//       bila berubah, gambar baru masuk lewat lapisan #page-bg-next yang
//       memudar masuk (crossfade opacity) lalu dipromosikan ke #page-bg.
//   (2) Skeleton HANYA bila halaman lama termuat (>200 ms) — halaman
//       lama tetap tampil selama menunggu; halaman render instan tidak
//       pernah melihat skeleton.
//   (3) Animasi masuk halaman hanya di render pertama sesi (#app tanpa
//       class 'routed'); pindah tab berikutnya tanpa pageIn.
// Batasan: jsdom tidak mengukur kedip visual (paint) — tes ini membuktikan
// mekanismenya (DOM tidak disentuh ulang, crossfade dipakai, skeleton
// tertunda, class 'routed' dipasang). Verifikasi visual akhir tetap di
// browser sungguhan (parent).
// Jalankan: node test/route-flicker-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3480;
const DB_PATH = '/tmp/parlementer-route-flicker-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.81';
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
      // Mata-mata preload: jsdom mengabaikan subclass Image (new.target
      // tidak dipakai — `new Image()` selalu mengembalikan elemen polos),
      // jadi bungkus konstruktor + pasang accessor src per-instance yang
      // mencatat + meneruskan ke setter asli.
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
  check('Statis: applyPageBg lewati DOM bila latar sama', /if\s*\(\s*name\s*===\s*currentBgName\s*&&\s*CURRENT_BG\s*===\s*currentBgUrl\s*\)\s*return;/.test(appSrc));
  check('Statis: preloadPageBgs ada + new Image() per latar', /function preloadPageBgs\(\)[\s\S]*?new Image\(\)/.test(appSrc));
  check('Statis: applyPageBg pakai lapisan #page-bg-next', /#page-bg-next/.test(appSrc) && /next\.classList\.add\('on'\)/.test(appSrc));
  check('Statis: route() tunda skeleton 200 ms + guard konten lama', /skelTimer\s*=\s*setTimeout[\s\S]*?200\)/.test(appSrc) && /prevHtml/.test(appSrc));
  check('Statis: route() pasang class routed mulai pindah tab ke-2', /appRouted/.test(appSrc) && /classList\.add\('routed'\)/.test(appSrc));
  check('Statis: index.html punya <div id="page-bg-next">', indexHtml.includes('<div id="page-bg-next"'));
  check('Statis: CSS #page-bg-next fixed + transisi opacity', /#page-bg-next\s*\{[^}]*position:\s*fixed;[^}]*transition:\s*opacity/.test(css));
  check('Statis: CSS #page-bg-next.on opacity 1', /#page-bg-next\.on\s*\{\s*opacity:\s*1;/.test(css));
  check('Statis: CSS #app.routed mematikan pageIn', /#app\.routed\s+\.page\s*>\s*\*\s*\{\s*animation:\s*none;/.test(css));
  check('Statis: reduced-motion matikan transisi #page-bg-next', /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?#page-bg-next\s*\{\s*transition:\s*none;/.test(css));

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
    check('API /api/world: versi 7.0.75', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const bgEl = document.querySelector('#page-bg');
    const nextEl = document.querySelector('#page-bg-next');
    const appEl = document.querySelector('#app');
    const bgOf = () => (bgEl?.style?.backgroundImage || '');
    const nextOf = () => (nextEl?.style?.backgroundImage || '');
    const go = async (hash, waitMs = 1600) => { window.location.hash = hash; await sleep(waitMs); };

    check('#page-bg ada di DOM', !!bgEl);
    check('#page-bg-next ada di DOM', !!nextEl);
    check('Dashboard: latar city.jpg', bgOf().includes('city.jpg'), bgOf());
    check('Render pertama: #app BELUM punya class routed (animasi masuk jalan)', !!appEl && !appEl.classList.contains('routed'));

    // --- (B) Preload v7.0.54 (website-ringan fase 1): HANYA 3 latar inti
    // diminta sekali setelah boot (dulu semua 12) ---
    await sleep(1200);
    const srcs = window.__imgSrcs || [];
    const bgCore = ['city', 'market', 'night'];
    const bgNames = ['book', 'city', 'convoy', 'factory', 'map', 'market', 'night', 'parliament', 'press', 'profile', 'shop', 'war'];
    const missingPreload = bgCore.filter((n) => !srcs.some((s) => s.includes(`/img/backgrounds/${n}.jpg`)));
    check('Preload: 3 latar inti diminta via new Image()', missingPreload.length === 0, missingPreload.join(',') || `${srcs.length} src tercatat`);
    const extraPreload = bgNames.filter((n) => !bgCore.includes(n) && srcs.some((s) => s.includes(`/img/backgrounds/${n}.jpg`)));
    check('Preload: TIDAK ada latar di luar inti yang diminta', extraPreload.length === 0, extraPreload.join(','));

    // --- (C) Latar sama (city → city): DOM latar TIDAK disentuh ---
    let bgMutations = 0;
    const obs = new window.MutationObserver(() => { bgMutations++; });
    if (bgEl) obs.observe(bgEl, { attributes: true, attributeFilter: ['style'] });
    await go('#/notifications', 600);
    check('Pindah dashboard → notifikasi (city→city): #page-bg-next tidak aktif', !!nextEl && !nextEl.classList.contains('on'));
    check('Pindah dashboard → notifikasi (city→city): latar tetap city.jpg', bgOf().includes('city.jpg'), bgOf());
    check('Pindah dashboard → notifikasi (city→city): style #page-bg tidak ditulis ulang', bgMutations === 0, `${bgMutations} mutasi`);
    obs.disconnect();

    // --- (D) Latar berubah (city → market): crossfade, bukan ganti mendadak ---
    window.location.hash = '#/market';
    await sleep(150);
    check('Pasar (t=150ms): #page-bg-next aktif + market.jpg', !!nextEl && nextEl.classList.contains('on') && nextOf().includes('market.jpg'), nextOf());
    check('Pasar (t=150ms): #page-bg masih city.jpg (latar lama di bawah fade)', bgOf().includes('city.jpg'), bgOf());
    await sleep(800);
    check('Pasar (t~1dtk): #page-bg sudah market.jpg (promosi selesai)', bgOf().includes('market.jpg'), bgOf());
    check('Pasar (t~1dtk): #page-bg-next nonaktif lagi', !!nextEl && !nextEl.classList.contains('on'));
    check('Pasar: hero market.jpg', (document.querySelector('.page-hero')?.style?.backgroundImage || '').includes('market.jpg'));
    check('Pindah tab ke-2: #app punya class routed (tanpa pageIn lagi)', !!appEl && appEl.classList.contains('routed'));

    // --- (E) Skeleton: halaman lambat 150 ms TIDAK berkedip skeleton ---
    const realFetch = window.fetch;
    window.fetch = (url, opts) => {
      if (String(url).includes('/api/jobs')) return sleep(150).then(() => realFetch(url, opts));
      return realFetch(url, opts);
    };
    window.location.hash = '#/jobs';
    await sleep(100);
    check('Pekerjaan lambat 150ms (t=100ms): TIDAK ada skeleton (konten lama tetap tampil)', !document.querySelector('.skel'));
    await sleep(600);
    check('Pekerjaan lambat 150ms: konten pekerjaan tampil, skeleton hilang', !document.querySelector('.skel') && (document.querySelector('#page')?.textContent || '').includes('KANTOR KETENAGAKERJAAN'));

    // --- (F) Skeleton: halaman SANGAT lambat (600 ms) tetap menampilkan loading ---
    window.fetch = (url, opts) => {
      if (String(url).includes('/api/jobs')) return sleep(600).then(() => realFetch(url, opts));
      return realFetch(url, opts);
    };
    window.location.hash = '#/dashboard';
    await sleep(1200);
    window.location.hash = '#/jobs';
    await sleep(350);
    check('Pekerjaan lambat 600ms (t=350ms): skeleton TAMPIL (loading state tetap ada)', !!document.querySelector('.skel'));
    // Polling (bukan sleep tetap): di VM sibuk, fetch+render bisa melewati
    // 800ms — flake 3 Des 2026: cek ini gagal 1× di run Discord (master)
    // + 1× di run bot-defense-2, sementara semua cek lain lolos; bukan bug
    // aplikasi (skeleton + konten akhirnya tampil).
    let jobsOk = false;
    for (let i = 0; i < 25 && !jobsOk; i++) {
      jobsOk = !document.querySelector('.skel') && (document.querySelector('#page')?.textContent || '').includes('KANTOR KETENAGAKERJAAN');
      if (!jobsOk) await sleep(200);
    }
    check('Pekerjaan lambat 600ms: konten pekerjaan tampil, skeleton hilang', jobsOk);
    window.fetch = realFetch;

    // --- (G) Putaran tab cepat: latar akhir benar, tanpa sisa crossfade ---
    await go('#/war', 900);
    check('Perang: latar war.jpg', bgOf().includes('war.jpg'), bgOf());
    await go('#/map', 900);
    check('Peta: latar map.jpg', bgOf().includes('map.jpg'), bgOf());
    await go('#/dashboard', 900);
    check('Kembali ke dashboard: latar city.jpg', bgOf().includes('city.jpg'), bgOf());
    check('Akhir: #page-bg-next nonaktif (tidak ada fade nyangkut)', !!nextEl && !nextEl.classList.contains('on'));
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[route-flicker-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
