// Parlementer — tes DOM perbaikan lag v6.0.33.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 7.0.3;
//   (2) Preload latar DIKUNCI di koneksi lambat (navigator.connection
//       effectiveType 3g): hanya 3 inti (city, night, market ≈ 433 KB)
//       yang diminta, bukan 12 (≈ 1,77 MB);
//   (3) Preload latar UTUH bila info koneksi tidak tersedia (desktop /
//       jsdom): semua 12 diminta — perilaku lama dipertahankan;
//   (4) Chat: tombol lapor pada pesan yang masuk lewat polling tetap
//       berfungsi (ikat per-pesan baru, bukan pindai ulang seluruh DOM);
//   (5) Chat: DOM dibatasi 200 pesan — 212 pesan → tepat 200 node,
//       pesan tertua dibuang, pesan terbaru tetap ada;
//   (6) #/perbaikan: 3 item antrean tampil sebagai .kv (regresi ringan
//       halaman yang dilaporkan paling lag);
//   (7) /api/me tetap 200 (sanity).
//   (8) Hemat data (v7.0.40): navigator.connection.saveData = true →
//       preload latar dilewati sepenuhnya (__preloadedBgs kosong, tidak
//       ada Image latar yang diminta);
//   (9) Script utama memakai defer (v7.0.40): i18n, app.js — HTML
//       ter-paint dulu sebelum JS di-parse; guide-data.js TIDAK lagi di
//       boot (performa ringan: lazy-load saat #/book, lihat perf-dom.js);
//   (10) Thread CS (v7.0.40): renderCsThread tidak membangun ulang DOM
//       bila tidak ada perubahan (node pesan yang sama tetap terpasang
//       setelah render kedua).
// TIDAK ada animasi yang diubah di v6.0.33 — suite ini tidak menguji
// animasi apa pun (chat-anim-dom.js tetap yang menjaga msgIn).
// Jalankan: node test/lag-fix-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3507);
const DB_PATH = testDbPath('/tmp/parlementer-lag-fix-dom.db');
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

const BG_NAMES = ['book', 'city', 'convoy', 'factory', 'map', 'market', 'night', 'parliament', 'press', 'profile', 'shop', 'war'];
const BG_CORE = ['city', 'night', 'market'];

async function bootDom(url, jarFetchFn, connectionStub) {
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
      // Mata-mata preload (pola route-flicker-dom.js): jsdom mengabaikan
      // subclass Image, jadi bungkus konstruktor + catat src per-instance.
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
      // Stub koneksi (hanya untuk boot lambat): Network Information API.
      if (connectionStub) {
        Object.defineProperty(window.navigator, 'connection', {
          value: { ...connectionStub },
          configurable: true,
        });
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

  console.log('[lag-fix-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'lag-fix-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domSlow = null;
  let domFast = null;
  let domSave = null;
  try {
    await sleep(1200);

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.91', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (9) Script utama memakai defer (v7.0.40, optimasi low-end).
    // Performa ringan: guide-data.js TIDAK lagi dimuat di boot — lazy-load
    // saat #/book (lihat loadGuideData di app.js); i18n + app tetap defer.
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index: guide-data.js TIDAK dimuat di boot (lazy-load saat #/book)', !indexHtml.includes('guide-data.js'));
    check('index: i18n.min.js memakai defer (website-ringan fase 2)', indexHtml.includes('<script src="/js/i18n.min.js" defer>'));
    check('index: app.min.js memakai defer (website-ringan fase 2)', indexHtml.includes('<script src="/js/app.min.js" defer>'));

    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domLagA@test.local', password: 'rahasia123', username: 'warga_lag_a' });
    check('Daftar warga_lag_a (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);
    const rb = await api(jarB, '/api/auth/register', { email: 'domLagB@test.local', password: 'rahasia123', username: 'warga_lag_b' });
    check('Daftar warga_lag_b (API)', rb.status === 200 && rb.data.ok, `status=${rb.status}`);
    const meB = await (await jarB('/api/me')).json();
    const citizenB = meB.citizen.id;
    check('warga_lag_b punya citizen id', !!citizenB, `citizen=${citizenB}`);

    // (2) Preload DIKUNCI di koneksi lambat (3g, tanpa hemat-data).
    domSlow = await bootDom(BASE + '/#/dashboard', jarA, { effectiveType: '3g', saveData: false });
    await sleep(1000); // preload dijadwalkan 1200 ms setelah boot
    const slowPreloaded = domSlow.window.__preloadedBgs || [];
    const slowSrcs = (domSlow.window.__imgSrcs || []).filter((s) => s.includes('/img/backgrounds/'));
    check('Koneksi 3g: __preloadedBgs tepat 3 inti', slowPreloaded.length === 3 && BG_CORE.every((n) => slowPreloaded.includes(n)), slowPreloaded.join(',') || 'kosong');
    check('Koneksi 3g: TIDAK ada latar di luar inti yang diminta', !BG_NAMES.filter((n) => !BG_CORE.includes(n)).some((n) => slowPreloaded.includes(n)), slowPreloaded.join(','));
    check('Koneksi 3g: Image yang diminta tepat 3 latar', slowSrcs.length === 3, `${slowSrcs.length} src`);
    check('Koneksi 3g: dashboard tetap tampil + latar city', !!domSlow.window.document.querySelector('#app') && (domSlow.window.document.querySelector('#page-bg')?.style?.backgroundImage || '').includes('city.jpg'), domSlow.window.document.querySelector('#page-bg')?.style?.backgroundImage || '');

    // (3) v7.0.54 (website-ringan fase 1): preload idle DIBATASI ke 3 inti
    // di SEMUA kondisi (dulu desktop/jsdom memuat semua 12 latar).
    domFast = await bootDom(BASE + '/#/dashboard', jarA, null);
    await sleep(1000);
    const fastPreloaded = domFast.window.__preloadedBgs || [];
    check('Tanpa info koneksi: __preloadedBgs HANYA 3 inti', fastPreloaded.length === 3 && BG_CORE.every((n) => fastPreloaded.includes(n)), fastPreloaded.join(',') || 'kosong');
    check('Tanpa info koneksi: TIDAK ada latar di luar inti', !BG_NAMES.filter((n) => !BG_CORE.includes(n)).some((n) => fastPreloaded.includes(n)), fastPreloaded.join(','));

    // (8) Hemat data (v7.0.40): saveData = true → preload dilewati total.
    domSave = await bootDom(BASE + '/#/dashboard', jarA, { saveData: true, effectiveType: '4g' });
    await sleep(1000);
    const savePreloaded = domSave.window.__preloadedBgs || [];
    const saveSrcs = (domSave.window.__imgSrcs || []).filter((s) => s.includes('/img/backgrounds/'));
    check('saveData: __preloadedBgs kosong', savePreloaded.length === 0, savePreloaded.join(',') || 'kosong');
    check('saveData: TIDAK ada Image latar yang diminta', saveSrcs.length === 0, `${saveSrcs.length} src`);

    // (4)+(5) Chat: seed 30 pesan, buka #/chat, polling, lalu cap 200.
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 30000;
    for (let i = 1; i <= 30; i++) ins.run(citizenB, 'global', 'pesan awal #' + i, base + i * 1000);

    domFast.window.location.hash = '#/chat';
    // Navigasi ala pengguna asli: ubah hash saja — hashchange memanggil
    // route(). JANGAN panggil window.route() juga: dua route() bersamaan
    // membuat ROUTES.chat jalan dua kali dan render pertama menempel ke
    // #chat-list yang dilepas render kedua (pesan hilang dari DOM walau
    // chatSince sudah maju — balapan nyata di aplikasi, bukan bug tes;
    // di luar cakupan batch lag ini, dicatat di laporan).
    await sleep(1200);
    const { document } = domFast.window;
    const list = document.querySelector('#chat-list');
    check('halaman chat tampil (daftar pesan)', !!list);
    // jsdom tidak punya layout (scrollHeight selalu 0) — palsukan metrik
    // scroll supaya perilaku auto-scroll + trim bisa diuji (pola chat-dom).
    let st = 0;
    Object.defineProperty(list, 'scrollHeight', { get: () => 3000, configurable: true });
    Object.defineProperty(list, 'clientHeight', { get: () => 500, configurable: true });
    Object.defineProperty(list, 'scrollTop', { get: () => st, set: (v) => { st = v; }, configurable: true });
    // Simulasi posisi pengguna: muat awal di browser nyata auto-scroll ke
    // bawah (st = scrollHeight). Tanpa ini, polling mengira pengguna sedang
    // membaca ke atas (st=0) sehingga trim — yang sengaja hanya jalan saat
    // pengguna di bawah — tidak pernah aktif.
    st = 3000;

    await domFast.window.renderChatRoom('global');
    check('muat awal menampilkan 30 pesan', document.querySelectorAll('#chat-list .msg').length === 30, `n=${document.querySelectorAll('#chat-list .msg').length}`);

    // 2 pesan baru lewat polling (bukan lewat API — kirim punya cooldown
    // anti-spam 5 detik, jadi seed langsung ke DB seperti chat-dom).
    const now1 = Date.now() + 1000;
    ins.run(citizenB, 'global', 'pesan polling #1', now1);
    ins.run(citizenB, 'global', 'pesan polling #2', now1 + 1000);
    await domFast.window.renderChatRoom('global');
    check('polling: total pesan kini 32', document.querySelectorAll('#chat-list .msg').length === 32, `n=${document.querySelectorAll('#chat-list .msg').length}`);

    // (4) Tombol lapor pada pesan BARU (hasil polling) berfungsi — ini
    // yang dijaga refactor ikat-per-pesan: tombol tidak lagi diikat oleh
    // pindai ulang seluruh DOM.
    const reportBtns = document.querySelectorAll('#chat-list .msg [data-report]');
    const newestBtn = reportBtns[reportBtns.length - 1];
    newestBtn.click();
    check('tombol lapor pesan BARU membuka modal lapor', document.querySelector('#report-modal').hidden === false);
    document.querySelector('#report-cancel').click();
    check('modal lapor tertutup setelah batal', document.querySelector('#report-modal').hidden === true);
    const oldestBtn = reportBtns[0];
    oldestBtn.click();
    check('tombol lapor pesan LAMA tetap berfungsi', document.querySelector('#report-modal').hidden === false);
    document.querySelector('#report-cancel').click();

    // (5) Cap 200: tambah 180 pesan lagi (total 212) → DOM tepat 200,
    // pesan tertua terbuang, pesan terbaru tetap ada. API membatasi 100
    // pesan per polling, jadi butuh DUA polling: pertama mengambil 100
    // tertua dari 180 (32 + 100 = 132), kedua mengambil sisa 80
    // (132 + 80 = 212 → trim ke 200).
    const now2 = Date.now() + 5000;
    for (let i = 1; i <= 180; i++) ins.run(citizenB, 'global', 'pesan banjir #' + i, now2 + i * 100);
    await domFast.window.renderChatRoom('global');
    check('cap 200: polling pertama +100 (API LIMIT 100)', document.querySelectorAll('#chat-list .msg').length === 132, `n=${document.querySelectorAll('#chat-list .msg').length}`);
    await domFast.window.renderChatRoom('global');
    const afterCap = document.querySelectorAll('#chat-list .msg');
    check('cap 200: DOM chat tepat 200 pesan (212 masuk)', afterCap.length === 200, `n=${afterCap.length}`);
    check('cap 200: pesan terbaru tetap ada', afterCap[afterCap.length - 1].textContent.includes('pesan banjir #180'));
    check('cap 200: pesan tertua sudah terbuang', afterCap[0].textContent.includes('pesan awal #13'), `pertama=${(afterCap[0].textContent || '').slice(0, 40)}`);
    // (12 tertua — pesan awal #1..#12 — terbuang; yang tersisa dimulai
    // dari #13. Cek substring 'pesan awal #1' tidak bisa dipakai: #10–#19
    // juga mengandungnya.)
    db.close();

    // (10) Thread CS tidak rebuild bila tidak ada perubahan (v7.0.40).
    const csPost = await api(jarA, '/api/cs/messages', { body: 'halo CS, tes optimasi low-end' });
    check('CS: kirim pesan pertama (API)', csPost.status === 200 && csPost.data.ok, `status=${csPost.status}`);
    await domFast.window.renderCsThread();
    const firstMsg = document.querySelector('#cs-list .cs-msg');
    check('CS: pesan tampil di thread', !!firstMsg && (firstMsg.textContent || '').includes('halo CS'));
    await domFast.window.renderCsThread();
    check('CS: render kedua tidak rebuild (node pesan sama)', document.querySelector('#cs-list .cs-msg') === firstMsg && firstMsg.isConnected);

    // (6) #/perbaikan: 3 item antrean tampil.
    const db2 = new DatabaseSync(DB_PATH);
    const insFq = db2.prepare('INSERT INTO fix_queue (queue_no, kind, title, detail, status, version, source_thread_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
    const fqBase = Date.now();
    insFq.run(1, 'bug', 'Lag saat buka tab Yang Dibenarkan', 'Laporan Vincent', 'antrean', '', null, fqBase, fqBase);
    insFq.run(2, 'fitur', 'Virtualisasi daftar chat', 'Rencana', 'antrean', '6.0.33', null, fqBase, fqBase);
    insFq.run(3, 'bug', 'Preload 12 latar sekaligus', 'Laporan LIO', 'antrean', '', null, fqBase, fqBase);
    db2.close();
    domFast.window.location.hash = '#/perbaikan';
    await sleep(1200);
    const kvCount = domFast.window.document.querySelectorAll('#page .kv').length;
    check('#/perbaikan: 3 item antrean tampil', kvCount === 3, `n=${kvCount}`);
    check('#/perbaikan: judul item tampil', domFast.window.document.querySelector('#page').textContent.includes('Lag saat buka tab Yang Dibenarkan'));

    // (7) Sanity /api/me.
    const me = await api(jarA, '/api/me');
    check('/api/me tetap 200', me.status === 200 && !!me.data.citizen, `status=${me.status}`);
  } catch (e) {
    failed++;
    console.log('  ✗ KESALAHAN: ' + (e && e.stack ? e.stack : e));
  } finally {
    // Tutup jendela jsdom DULU: interval aplikasi (polling chat 5 detik,
    // refresh 30 detik, dll.) menahan event loop Node — tanpa close(),
    // proses tidak pernah keluar walau main() sudah selesai (pola
    // chat-dom.js / donasi-dom.js).
    try { domSlow?.window.close(); } catch {}
    try { domFast?.window.close(); } catch {}
    try { domSave?.window.close(); } catch {}
    stop();
  }
  console.log(`\n[lag-fix-dom] ${passed} lolos, ${failed} gagal.`);
  process.exitCode = failed ? 1 : 0;
}

main();
