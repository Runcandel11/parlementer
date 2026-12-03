// Parlementer — tes DOM optimasi performa ringan (1 Des 2026).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Cache statis: aset non-HTML memakai
//       `Cache-Control: public, max-age=0, stale-while-revalidate=86400`
//       (kunjungan ulang instan + revalidasi latar), .html tetap
//       max-age=0 tanpa SWR, ETag tetap dikirim (revalidasi murah);
//   (2) guide-data.js lazy-load: TIDAK dimuat saat boot dashboard
//       (GUIDE_DATA undefined, tanpa tag script), dimuat on-demand saat
//       pindah ke #/book (250 entri, halaman panduan tampil);
//   (3) Preload latar menunggu browser menganggur (requestIdleCallback)
//       bila tersedia; bila tidak (jsdom), fallback setTimeout 1200ms
//       tetap memuat 12 latar — perilaku lama dipertahankan;
//   (4) Mode hemat manual: localStorage 'parlementer_hemat' = '1' →
//       <html> punya class `hemat` sejak boot; toggle di Pengaturan
//       mematikan/menyalakan + tersimpan;
//   (5) Mode hemat otomatis: saveData = true → class `hemat` menyala
//       walau tanpa flag manual, dan toggle tidak bisa mematikannya;
//   (6) Default pemain baru (v7.0.81, perintah pemilik 3 Des 18:07):
//       tanpa flag + tanpa saveData → class `hemat` NYALA sejak boot,
//       termasuk HP (jsdom default innerWidth 1024 ikut sisi HP karena
//       ambang desktop >1024 sudah tidak relevan — default kini nyala
//       untuk semua lebar layar). Pemain lama dengan flag '0' ikut
//       NYALA sekali lewat migrasi (lihat (8)) — bukan lagi "tidak
//       berubah".
//   (7) Mode hemat otomatis desktop (v7.0.58): innerWidth > 1024 →
//       class `hemat` sejak boot; toggle mematikan (manual '0'
//       mengalahkan auto desktop) + menyalakan kembali; lebar tepat
//       1024 dan HP 390px → class hemat (default pemain baru, v7.0.81).
//   (8) Migrasi satu-kali pemain lama (v7.0.81, perintah pemilik
//       3 Des 18:09): flag '0' lama TANPA penanda migrasi → class
//       `hemat` NYALA di load pertama (diubah jadi '1' sekali);
//       toggle sesudahnya tetap bisa mematikan (pilihan baru '0'
//       dihormati); flag '0' DENGAN penanda migrasi (simulasi load
//       kedua / pilihan baru) → TANPA class hemat (manual menang).
// Jalankan: node test/perf-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3511);
const DB_PATH = testDbPath('/tmp/parlementer-perf-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.91';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
function makeJar(base) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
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

// opts: { connection, hematFlag ('1'/'0'/null), hematMigrated (bool),
//   idleStub (bool), innerWidth (number) }
async function bootDom(url, jarFetchFn, opts = {}) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      if (opts.connection) {
        Object.defineProperty(window.navigator, 'connection', {
          value: { ...opts.connection },
          configurable: true,
        });
      }
      if (opts.hematFlag !== null && opts.hematFlag !== undefined) {
        window.localStorage.setItem('parlementer_hemat', opts.hematFlag);
      }
      if (opts.hematMigrated) {
        // Simulasi pemain yang SUDAH melewati migrasi v7.0.81 (load
        // kedua, atau pilihan '0' yang dibuat sesudah migrasi).
        window.localStorage.setItem('parlementer_hemat_migrated_7081', '1');
      }
      if (opts.innerWidth !== undefined && opts.innerWidth !== null) {
        Object.defineProperty(window, 'innerWidth', { value: opts.innerWidth, configurable: true });
      }
      if (opts.idleStub) {
        // requestIdleCallback palsu: catat pemakaian + jalankan langsung.
        window.__idleCalled = false;
        window.requestIdleCallback = (cb) => {
          window.__idleCalled = true;
          cb({ didTimeout: false, timeRemaining: () => 50 });
          return 1;
        };
      }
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

  console.log('[perf-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'perf-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  try {
    await sleep(1200);

    // (0) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.91', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (1) Header cache statis.
    const appRes = await fetch(BASE + '/js/app.js');
    const appCC = appRes.headers.get('cache-control') || '';
    check('app.js: Cache-Control pakai stale-while-revalidate', appCC.includes('stale-while-revalidate=86400'), appCC);
    check('app.js: ETag tetap dikirim (revalidasi murah)', !!appRes.headers.get('etag'), appRes.headers.get('etag') || 'tanpa etag');
    const jpgRes = await fetch(BASE + '/img/backgrounds/city.jpg');
    const jpgCC = jpgRes.headers.get('cache-control') || '';
    check('city.jpg: Cache-Control pakai stale-while-revalidate', jpgCC.includes('stale-while-revalidate=86400'), jpgCC);
    const idxRes = await fetch(BASE + '/');
    const idxCC = idxRes.headers.get('cache-control') || '';
    check('index.html: max-age=0 TANPA stale-while-revalidate', idxCC.includes('max-age=0') && !idxCC.includes('stale-while-revalidate'), idxCC);

    // Daftar satu warga untuk boot-dom yang butuh login.
    const jarA = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domPerfA@test.local', password: 'rahasia123', username: 'warga_perf_a' });
    check('Daftar warga_perf_a (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);

    // (2) guide-data.js lazy-load: boot dashboard → tidak dimuat.
    const domBook = await bootDom(BASE + '/#/dashboard', jarA);
    doms.push(domBook);
    check('Boot dashboard: GUIDE_DATA belum dimuat', domBook.window.eval("typeof GUIDE_DATA") === 'undefined');
    check('Boot dashboard: tanpa tag script guide-data', !domBook.window.document.querySelector('script[src*="guide-data"]'));
    // Pindah ke #/book di sesi yang sama → dimuat on-demand.
    // CATATAN: guide-data.js mendeklarasi `const GUIDE_DATA` (top-level) —
    // const TIDAK menempel di `window`, jadi cek lewat window.eval
    // (global lexical scope), BUKAN window.GUIDE_DATA (selalu undefined).
    const guideCount = () => domBook.window.eval("typeof GUIDE_DATA !== 'undefined' ? GUIDE_DATA.length : 0");
    domBook.window.location.hash = '#/book';
    let guideOk = false;
    for (let i = 0; i < 25 && !guideOk; i++) {
      await sleep(200);
      guideOk = guideCount() === 251;
    }
    check('#/book: GUIDE_DATA dimuat on-demand (251 entri)', guideOk, `n=${guideCount()}`);
    check('#/book: 251 entri panduan ter-render', domBook.window.document.querySelectorAll('.guide-entry').length === 251, `${domBook.window.document.querySelectorAll('.guide-entry').length} entri`);
    check('#/book: halaman panduan tampil (kolom cari)', !!domBook.window.document.querySelector('#guide-search'));

    // (3) Preload latar: requestIdleCallback dipakai bila ada.
    const domIdle = await bootDom(BASE + '/#/dashboard', jarA, { idleStub: true });
    doms.push(domIdle);
    check('requestIdleCallback dipakai saat tersedia', domIdle.window.__idleCalled === true);
    const idlePreloaded = domIdle.window.__preloadedBgs || [];
    check('Idle path: __preloadedBgs HANYA 3 inti (website-ringan fase 1)', idlePreloaded.length === 3 && ['city', 'night', 'market'].every((n) => idlePreloaded.includes(n)), `${idlePreloaded.length} latar: ${idlePreloaded.join(',')}`);
    // Fallback (jsdom tanpa requestIdleCallback): timer 1200ms tetap jalan.
    const domFallback = await bootDom(BASE + '/#/dashboard', jarA);
    doms.push(domFallback);
    await sleep(1000);
    const fbPreloaded = domFallback.window.__preloadedBgs || [];
    check('Fallback setTimeout: __preloadedBgs HANYA 3 inti (website-ringan fase 1)', fbPreloaded.length === 3 && ['city', 'night', 'market'].every((n) => fbPreloaded.includes(n)), `${fbPreloaded.length} latar: ${fbPreloaded.join(',')}`);

    // (4) Mode hemat manual: flag '1' → class hemat sejak boot.
    const domHemat = await bootDom(BASE + '/#/settings', jarA, { hematFlag: '1' });
    doms.push(domHemat);
    const docH = domHemat.window.document;
    check('Flag hemat=1: <html> punya class hemat', docH.documentElement.classList.contains('hemat'));
    const btnH = docH.querySelector('#btn-hemat-toggle');
    check('Panel hemat tampil di Pengaturan', !!btnH, btnH ? btnH.textContent : 'tombol tidak ada');
    check('Tombol hemat menunjukkan NYALA', !!btnH && btnH.textContent.includes('NYALA'), btnH ? btnH.textContent : '');
    btnH.click();
    await sleep(100);
    check('Toggle hemat: class hilang setelah dimatikan', !docH.documentElement.classList.contains('hemat'));
    check('Toggle hemat: localStorage tersimpan 0', domHemat.window.localStorage.getItem('parlementer_hemat') === '0');
    check('Tombol hemat menunjukkan MATI', btnH.textContent.includes('MATI'), btnH.textContent);
    btnH.click();
    await sleep(100);
    check('Toggle hemat: class kembali setelah dinyalakan', docH.documentElement.classList.contains('hemat'));
    check('Toggle hemat: localStorage tersimpan 1', domHemat.window.localStorage.getItem('parlementer_hemat') === '1');

    // (5) Mode hemat otomatis: saveData → menyala walau tanpa flag.
    const domSave = await bootDom(BASE + '/#/settings', jarA, { connection: { saveData: true, effectiveType: '4g' } });
    doms.push(domSave);
    const docS = domSave.window.document;
    check('saveData: <html> punya class hemat (otomatis)', docS.documentElement.classList.contains('hemat'));
    const btnS = docS.querySelector('#btn-hemat-toggle');
    check('saveData: tombol hemat menunjukkan NYALA', !!btnS && btnS.textContent.includes('NYALA'), btnS ? btnS.textContent : 'tombol tidak ada');
    btnS.click();
    await sleep(100);
    check('saveData: class hemat TETAP setelah toggle (otomatis tak bisa dimatikan)', docS.documentElement.classList.contains('hemat'));

    // (6) Default pemain baru (v7.0.81): tanpa flag + tanpa saveData →
    // class hemat NYALA sejak boot (default-on, termasuk HP).
    const domPlain = await bootDom(BASE + '/#/dashboard', jarA);
    doms.push(domPlain);
    check('Default pemain baru: <html> punya class hemat (default NYALA)', domPlain.window.document.documentElement.classList.contains('hemat'));

    // (7) Mode hemat otomatis desktop (v7.0.58): lebar >1024px → hemat
    //     sejak boot; manual mengalahkan auto desktop; HP tidak berubah.
    const domDesk = await bootDom(BASE + '/#/settings', jarA, { innerWidth: 1920 });
    doms.push(domDesk);
    const docD = domDesk.window.document;
    check('Desktop 1920: <html> punya class hemat (otomatis)', docD.documentElement.classList.contains('hemat'));
    const btnD = docD.querySelector('#btn-hemat-toggle');
    check('Desktop 1920: tombol hemat menunjukkan NYALA', !!btnD && btnD.textContent.includes('NYALA'), btnD ? btnD.textContent : 'tombol tidak ada');
    btnD.click();
    await sleep(100);
    check('Desktop 1920: toggle mematikan hemat (manual kalahkan auto)', !docD.documentElement.classList.contains('hemat'));
    check('Desktop 1920: localStorage tersimpan 0', domDesk.window.localStorage.getItem('parlementer_hemat') === '0');
    check('Desktop 1920: tombol hemat menunjukkan MATI', btnD.textContent.includes('MATI'), btnD.textContent);
    btnD.click();
    await sleep(100);
    check('Desktop 1920: toggle menyalakan hemat kembali', docD.documentElement.classList.contains('hemat'));
    check('Desktop 1920: localStorage tersimpan 1', domDesk.window.localStorage.getItem('parlementer_hemat') === '1');

    // Manual '0' sejak awal: load PERTAMA v7.0.81 mengabaikannya sekali
    // (migrasi → nyala), tapi load sesudah migrasi menghormatinya.
    const domDesk0 = await bootDom(BASE + '/#/settings', jarA, { innerWidth: 1920, hematFlag: '0' });
    doms.push(domDesk0);
    check('Desktop 1920 + flag 0 lama: <html> punya class hemat (migrasi sekali)', domDesk0.window.document.documentElement.classList.contains('hemat'));
    check('Migrasi: flag 0 lama diubah jadi 1 di localStorage', domDesk0.window.localStorage.getItem('parlementer_hemat') === '1');
    const domDesk0b = await bootDom(BASE + '/#/settings', jarA, { innerWidth: 1920, hematFlag: '0', hematMigrated: true });
    doms.push(domDesk0b);
    check('Desktop 1920 + flag 0 pasca-migrasi: <html> TANPA class hemat (manual menang)', !domDesk0b.window.document.documentElement.classList.contains('hemat'));

    // Ambang: tepat 1024 (default jsdom / iPad landscape) → class hemat
    // (default pemain baru v7.0.81; ambang >1024 sudah tidak relevan).
    const domEdge = await bootDom(BASE + '/#/dashboard', jarA, { innerWidth: 1024 });
    doms.push(domEdge);
    check('Lebar 1024 tepat: <html> punya class hemat (default NYALA)', domEdge.window.document.documentElement.classList.contains('hemat'));

    // HP 390px: pemain baru → class hemat (default NYALA, v7.0.81).
    const domPhone = await bootDom(BASE + '/#/dashboard', jarA, { innerWidth: 390 });
    doms.push(domPhone);
    check('HP 390 pemain baru: <html> punya class hemat (default NYALA)', domPhone.window.document.documentElement.classList.contains('hemat'));

    // HP 390px + flag '0' lama: migrasi sekali → NYALA di load pertama.
    const domPhone0 = await bootDom(BASE + '/#/dashboard', jarA, { innerWidth: 390, hematFlag: '0' });
    doms.push(domPhone0);
    check('HP 390 + flag 0 lama: <html> punya class hemat (migrasi sekali)', domPhone0.window.document.documentElement.classList.contains('hemat'));

    // (8) Migrasi satu-kali pemain lama (v7.0.81): '0' lama → NYALA di
    // load pertama, toggle sesudahnya tetap bisa mematikan, dan pilihan
    // baru '0' dihormati (simulasi load kedua).
    const domOld = await bootDom(BASE + '/#/settings', jarA, { innerWidth: 390, hematFlag: '0' });
    doms.push(domOld);
    const docO = domOld.window.document;
    check('Pemain lama flag 0: load pertama v7.0.81 NYALA (migrasi sekali)', docO.documentElement.classList.contains('hemat'));
    const btnO = docO.querySelector('#btn-hemat-toggle');
    check('Pemain lama: tombol hemat menunjukkan NYALA', !!btnO && btnO.textContent.includes('NYALA'), btnO ? btnO.textContent : 'tombol tidak ada');
    btnO.click();
    await sleep(100);
    check('Pemain lama: toggle mematikan hemat (pilihan baru dihormati)', !docO.documentElement.classList.contains('hemat'));
    check('Pemain lama: localStorage tersimpan 0 sesudah toggle', domOld.window.localStorage.getItem('parlementer_hemat') === '0');
    check('Pemain lama: tombol hemat menunjukkan MATI', btnO.textContent.includes('MATI'), btnO.textContent);
    btnO.click();
    await sleep(100);
    check('Pemain lama: toggle menyalakan hemat kembali', docO.documentElement.classList.contains('hemat'));
    check('Pemain lama: localStorage tersimpan 1 sesudah toggle', domOld.window.localStorage.getItem('parlementer_hemat') === '1');
    // Load kedua (penanda migrasi sudah ada) + flag '0' baru → mati.
    const domOld2 = await bootDom(BASE + '/#/dashboard', jarA, { innerWidth: 390, hematFlag: '0', hematMigrated: true });
    doms.push(domOld2);
    check('Pemain lama load kedua + flag 0 baru: <html> TANPA class hemat (manual menang)', !domOld2.window.document.documentElement.classList.contains('hemat'));
  } catch (e) {
    failed++;
    console.log('  ✗ KESALAHAN: ' + (e && e.stack ? e.stack : e));
  } finally {
    // Tutup jendela jsdom DULU: interval aplikasi menahan event loop Node
    // — tanpa close(), proses tidak pernah keluar (pola chat-dom.js).
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[perf-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main();
