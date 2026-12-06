// Parlementer — tes DOM tutorial awal (overlay pemain baru, v5.2.0).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Warga BARU: overlay #tutorial-modal muncul otomatis saat login
//       pertama, langkah 1 dari 7, tombol "Lewati" selalu ada; modal
//       pengumuman tidak menumpuk di atasnya.
//   (2) "Lewati" ada di TIAP langkah (1–7); tombol Lanjut di langkah
//       terakhir berubah jadi "MULAI BERMAIN".
//   (3) Menyelesaikan semua langkah menutup permanen: /api/me
//       tutorial_done = 1; login ulang (DOM baru) → overlay TIDAK muncul.
//   (4) Warga baru lain: klik "Lewati" di langkah 1 → tertutup;
//       /api/me tutorial_done = 1; login ulang → tidak muncul.
//   (5) "Lihat Tutorial Lagi" di Buku Panduan (#/book) membuka ulang
//       overlay (replay); menutupnya tidak mengubah tutorial_done (tetap 1).
//   (6) Tombol replay yang sama ada di Pengaturan (#/settings).
//   (7) Regresi: pemain baru yang masuk lewat deep link (bukan dashboard)
//       TIDAK dibajak — overlay tidak muncul di halaman lain, dan baru
//       muncul begitu ia sampai di dashboard.
//   (8) v5.7.13 (saran Vrix): tombol ✕ menutup permanen — klik ✕ menandai
//       tutorial_done = 1 di server; login ulang → overlay TIDAK muncul.
//   (9) v5.7.13: klik latar modal (backdrop) juga menutup permanen —
//       tutorial_done = 1; login ulang → overlay TIDAK muncul lagi.
//   (10) v7.0.35 (Lane 9, poles onboarding — ARIA APG: Escape menutup
//       dialog modal): tombol Escape menutup overlay tutorial — sama
//       seperti ✕/klik latar: tutorial_done = 1; login ulang → overlay
//       TIDAK muncul lagi. Escape saat replay juga menutup (tetap 1).
//   (11) v8.0.31 (Lane 9, poles onboarding — "completed steps
//       clickable"): tombol "Kembali" mundur satu langkah (tersembunyi
//       di langkah 1, muncul dari langkah 2); titik progres yang sudah
//       dilewati bisa diklik untuk lompat kembali; titik depan tidak
//       bisa diklik; navigasi mundur TIDAK mengubah tutorial_done.
//   (11b) Menyelesaikan tur setelah bolak-balik tetap menutup permanen
//       (tutorial_done = 1; login ulang diam).
//   (12) v8.0.50 (Lane 9, poles onboarding — navigasi keyboard panah):
//       ArrowRight = lanjut (di langkah 7 = selesai, sama seperti
//       "MULAI BERMAIN"), ArrowLeft = kembali (di langkah 1 diam);
//       tombol Lanjut/Kembali ber-title petunjuk "→"/"←"; navigasi
//       panah TIDAK mengubah tutorial_done; panah saat overlay
//       tertutup tidak membuka apa pun.
//   (13) v8.0.69 (Lane 9, poles onboarding — geser sentuh + aksesibilitas
//       titik): swipe kiri = lanjut, swipe kanan = kembali (ambang 40px,
//       harus dominan horizontal — geser kecil/vertikal diabaikan); swipe
//       di langkah 7 = selesai (tutorial_done = 1); swipe saat overlay
//       tertutup tidak membuka apa pun; wadah titik bukan lagi
//       aria-hidden (role="group"), titik selesai ber-aria-label,
//       titik aktif ber-aria-current="step".
//   (14) v8.0.69 (Lane 9, poles onboarding — fokus dialog ARIA APG):
//       saat tutorial dibuka, fokus pindah ke tombol "Lanjut"
//       (pengguna keyboard/pembaca layar langsung di dalam dialog);
//       fokus tetap di "Lanjut" saat pindah langkah (route di belakang
//       tidak mencuri fokus selama modal terbuka); saat ditutup, fokus
//       kembali ke elemen pemicu bila masih ada, kalau tidak ke judul
//       halaman (#page h2) — pemicu replay tidak selamat karena langkah
//       1 memindahkan halaman ke #/dashboard.
// Jalankan: node test/tutorial-dom.js  (atau: npm run test:tutorial)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3475);
const DB_PATH = testDbPath('/tmp/parlementer-tutorial-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.69';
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
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';
const tutVisible = (dom) => {
  const m = dom.window.document.querySelector('#tutorial-modal');
  return !!m && !m.hidden;
};
const tutLabel = (dom) => dom.window.document.querySelector('#tutorial-step-label')?.textContent || '';
const skipVisible = (dom) => {
  const b = dom.window.document.querySelector('#tutorial-skip');
  return tutVisible(dom) && !!b && b.textContent.trim() === 'Lewati';
};
const backVisible = (dom) => {
  const b = dom.window.document.querySelector('#tutorial-back');
  return tutVisible(dom) && !!b && !b.hidden;
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[tutorial-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'tutorial-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let dom2 = null;
  try {
    await sleep(1200);

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.69', world.version === EXPECTED_VERSION, `version=${world.version}`);
    // --- (1) Warga baru: overlay muncul otomatis saat login pertama.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domTut@test.local', password: 'rahasia123', username: 'warga_tut' });
    check('Daftar warga_tut (API)', r.status === 200 && r.data.ok);
    const me0 = (await api(jar, '/api/me')).data.citizen;
    check('Warga baru: /api/me tutorial_done = 0', me0?.tutorial_done === 0, `tutorial_done=${me0?.tutorial_done}`);
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;
    check('Warga baru: overlay #tutorial-modal MUNCUL otomatis', tutVisible(dom));
    check('Warga baru: langkah 1 dari 7', tutLabel(dom).includes('Langkah 1 dari 7'), tutLabel(dom));
    check('Warga baru: judul langkah 1 "Selamat datang di Parlementer!"',
      (doc.querySelector('#tutorial-title')?.textContent || '').includes('Selamat datang di Parlementer!'));
    check('Warga baru: tombol "Lewati" ada di langkah 1', skipVisible(dom));
    check('Warga baru: tombol Lanjut bertuliskan "Lanjut" di langkah 1',
      (doc.querySelector('#tutorial-next')?.textContent || '').trim() === 'Lanjut');
    check('Warga baru: 7 titik progres, titik 1 aktif',
      doc.querySelectorAll('#tutorial-dots .tutorial-dot').length === 7
      && !!doc.querySelector('#tutorial-dots .tutorial-dot.active'));
    check('Warga baru: modal pengumuman TIDAK menumpuk di atas tutorial',
      !!doc.querySelector('#announce-modal')?.hidden);

    // --- (2) Lewati ada di tiap langkah; langkah terakhir = MULAI BERMAIN.
    for (let step = 2; step <= 7; step++) {
      doc.querySelector('#tutorial-next').click();
      await sleep(700);
      check(`Langkah ${step}: label "Langkah ${step} dari 7"`, tutLabel(dom).includes(`Langkah ${step} dari 7`), tutLabel(dom));
      check(`Langkah ${step}: tombol "Lewati" tetap ada`, skipVisible(dom));
    }
    check('Langkah 7: tombol berubah jadi "MULAI BERMAIN"',
      (doc.querySelector('#tutorial-next')?.textContent || '').trim() === 'MULAI BERMAIN');
    check('Langkah 7: judul tentang partai/negara',
      (doc.querySelector('#tutorial-title')?.textContent || '').includes('dirikan negara'));

    // --- (3) Selesaikan semua langkah → permanen (server) + login ulang diam.
    doc.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Selesai: overlay tertutup', !tutVisible(dom));
    const me1 = (await api(jar, '/api/me')).data.citizen;
    check('Selesai: /api/me tutorial_done = 1 (tersimpan di server)', me1?.tutorial_done === 1, `tutorial_done=${me1?.tutorial_done}`);
    dom2 = await bootDom(BASE + '/#/dashboard', jar);
    check('Login ulang: overlay TIDAK muncul lagi untuk pemain yang sudah selesai', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (4) Warga baru lain: Lewati di langkah 1 → permanen juga.
    const jar2 = makeJar();
    const r2 = await api(jar2, '/api/auth/register', { email: 'domTut2@test.local', password: 'rahasia123', username: 'warga_tut2' });
    check('Daftar warga_tut2 (API)', r2.status === 200 && r2.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar2);
    check('Warga baru 2: overlay muncul', tutVisible(dom2));
    dom2.window.document.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Lewati: overlay tertutup', !tutVisible(dom2));
    const me2 = (await api(jar2, '/api/me')).data.citizen;
    check('Lewati: /api/me tutorial_done = 1', me2?.tutorial_done === 1, `tutorial_done=${me2?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar2);
    check('Login ulang warga 2: overlay TIDAK muncul lagi', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (5) Replay dari Buku Panduan.
    dom.window.location.hash = '#/book';
    await sleep(900);
    check('Buku Panduan: tombol "LIHAT TUTORIAL LAGI" ada',
      !!doc.querySelector('[data-replay-tutorial]'));
    doc.querySelector('[data-replay-tutorial]').click();
    await sleep(500);
    check('Replay: overlay muncul lagi dari Buku Panduan', tutVisible(dom));
    check('Replay: kembali ke langkah 1', tutLabel(dom).includes('Langkah 1 dari 7'), tutLabel(dom));
    doc.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Replay: Lewati menutup overlay', !tutVisible(dom));
    const me3 = (await api(jar, '/api/me')).data.citizen;
    check('Replay: tutorial_done tetap 1', me3?.tutorial_done === 1, `tutorial_done=${me3?.tutorial_done}`);

    // --- (6) Tombol replay juga ada di Pengaturan.
    dom.window.location.hash = '#/settings';
    await sleep(900);
    check('Pengaturan: tombol "LIHAT TUTORIAL LAGI" ada',
      !!doc.querySelector('[data-replay-tutorial]'));
    check('Pengaturan: halaman memuat panel TUTORIAL AWAL',
      pageText(dom).includes('TUTORIAL AWAL'));

    // --- (7) Regresi: pemain baru yang masuk lewat deep link (bukan
    // dashboard) TIDAK dibajak — overlay tidak muncul di halaman lain,
    // dan baru muncul begitu ia sampai di dashboard.
    const jar3 = makeJar();
    const r3 = await api(jar3, '/api/auth/register', { email: 'domTut3@test.local', password: 'rahasia123', username: 'warga_tut3' });
    check('Daftar warga_tut3 (API)', r3.status === 200 && r3.data.ok);
    dom2 = await bootDom(BASE + '/#/companies', jar3);
    await sleep(900);
    check('Deep link #/companies: overlay TIDAK muncul otomatis', !tutVisible(dom2));
    check('Deep link #/companies: rute tetap di perusahaan (tidak dibajak ke dashboard)',
      (dom2.window.location.hash || '') === '#/companies', dom2.window.location.hash);
    dom2.window.location.hash = '#/dashboard';
    await sleep(900);
    check('Pindah ke dashboard: overlay muncul (tertunda, bukan hilang)', tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (8) v5.7.13: tombol ✕ menutup permanen (saran Vrix).
    const jar4 = makeJar();
    const r4 = await api(jar4, '/api/auth/register', { email: 'domTut4@test.local', password: 'rahasia123', username: 'warga_tut4' });
    check('Daftar warga_tut4 (API)', r4.status === 200 && r4.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar4);
    check('Warga baru 4: overlay muncul', tutVisible(dom2));
    check('Warga baru 4: tombol ✕ (#tutorial-close) ada + terlihat',
      !!dom2.window.document.querySelector('#tutorial-close'));
    dom2.window.document.querySelector('#tutorial-close').click();
    await sleep(700);
    check('Tutup ✕: overlay tertutup', !tutVisible(dom2));
    const me4 = (await api(jar4, '/api/me')).data.citizen;
    check('Tutup ✕: /api/me tutorial_done = 1', me4?.tutorial_done === 1, `tutorial_done=${me4?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar4);
    check('Login ulang warga 4: overlay TIDAK muncul lagi setelah ditutup ✕', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (9) v5.7.13: klik latar modal (backdrop) juga menutup permanen.
    const jar5 = makeJar();
    const r5 = await api(jar5, '/api/auth/register', { email: 'domTut5@test.local', password: 'rahasia123', username: 'warga_tut5' });
    check('Daftar warga_tut5 (API)', r5.status === 200 && r5.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar5);
    check('Warga baru 5: overlay muncul', tutVisible(dom2));
    dom2.window.document.querySelector('#tutorial-modal').click();
    await sleep(700);
    check('Klik latar: overlay tertutup', !tutVisible(dom2));
    const me5 = (await api(jar5, '/api/me')).data.citizen;
    check('Klik latar: /api/me tutorial_done = 1', me5?.tutorial_done === 1, `tutorial_done=${me5?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar5);
    check('Login ulang warga 5: overlay TIDAK muncul lagi setelah klik latar', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;
    // --- (10) v7.0.35: tombol Escape menutup overlay tutorial (sama
    // seperti ✕/klik latar: tutorial_done = 1, login ulang diam).
    const jar6 = makeJar();
    const r6 = await api(jar6, '/api/auth/register', { email: 'domTut6@test.local', password: 'rahasia123', username: 'warga_tut6' });
    check('Daftar warga_tut6 (API)', r6.status === 200 && r6.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar6);
    check('Warga baru 6: overlay muncul', tutVisible(dom2));
    dom2.window.document.dispatchEvent(new dom2.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(700);
    check('Escape: overlay tertutup', !tutVisible(dom2));
    const me6 = (await api(jar6, '/api/me')).data.citizen;
    check('Escape: /api/me tutorial_done = 1', me6?.tutorial_done === 1, `tutorial_done=${me6?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar6);
    check('Login ulang warga 6: overlay TIDAK muncul lagi setelah Escape', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (10b) Escape saat replay (Buku Panduan) juga menutup; done tetap 1.
    dom.window.location.hash = '#/book';
    await sleep(900);
    doc.querySelector('[data-replay-tutorial]').click();
    await sleep(500);
    check('Replay (Escape): overlay muncul lagi dari Buku Panduan', tutVisible(dom));
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(700);
    check('Replay (Escape): overlay tertutup lewat Escape', !tutVisible(dom));
    const me6b = (await api(jar, '/api/me')).data.citizen;
    check('Replay (Escape): tutorial_done tetap 1', me6b?.tutorial_done === 1, `tutorial_done=${me6b?.tutorial_done}`);

    // --- (10c) Escape saat overlay SUDAH tertutup: tidak membuka apa pun,
    // tidak error — dashboard tetap jalan (overlay tetap tertutup).
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(300);
    check('Escape tanpa overlay: overlay tetap tertutup', !tutVisible(dom));

    // --- (11) v8.0.31: tombol "Kembali" + titik selesai bisa diklik.
    const jar7 = makeJar();
    const r7 = await api(jar7, '/api/auth/register', { email: 'domTut7@test.local', password: 'rahasia123', username: 'warga_tut7' });
    check('Daftar warga_tut7 (API)', r7.status === 200 && r7.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar7);
    const doc7 = dom2.window.document;
    check('Warga baru 7: overlay muncul', tutVisible(dom2));
    check('Langkah 1: tombol "Kembali" ada tapi TERSEMBUNYI',
      !!doc7.querySelector('#tutorial-back') && doc7.querySelector('#tutorial-back').hidden);
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 2: label "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    check('Langkah 2: tombol "Kembali" MUNCUL', backVisible(dom2));
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 3: label "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    check('Langkah 3: 2 titik selesai (tombol, bisa diklik)',
      doc7.querySelectorAll('#tutorial-dots button.tutorial-dot.done').length === 2);
    doc7.querySelector('#tutorial-back').click();
    await sleep(700);
    check('Kembali: mundur ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    check('Kembali: judul langkah 2 tentang energi',
      (doc7.querySelector('#tutorial-title')?.textContent || '').includes('Energi adalah bahan bakarmu'));
    doc7.querySelector('#tutorial-back').click();
    await sleep(700);
    check('Kembali: mundur ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    check('Langkah 1 lagi: tombol "Kembali" TERSEMBUNYI', !backVisible(dom2));
    const me7a = (await api(jar7, '/api/me')).data.citizen;
    check('Navigasi mundur: tutorial_done tetap 0 (belum selesai)', me7a?.tutorial_done === 0, `tutorial_done=${me7a?.tutorial_done}`);
    // --- (11b) Titik selesai bisa diklik; titik depan tidak.
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Langkah 3 lagi: label "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    doc7.querySelector('#tutorial-dots button.tutorial-dot.done').click();
    await sleep(700);
    check('Klik titik 1 (selesai): lompat kembali ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    const futureDot = doc7.querySelector('#tutorial-dots .tutorial-dot:not(.done):not(.active)');
    check('Titik depan ada (bukan tombol)', !!futureDot && futureDot.tagName !== 'BUTTON');
    futureDot.click();
    await sleep(500);
    check('Klik titik depan: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    // --- (11c) Selesaikan tur setelah bolak-balik → tetap permanen.
    for (let step = 2; step <= 7; step++) {
      doc7.querySelector('#tutorial-next').click();
      await sleep(700);
    }
    check('Langkah 7 (setelah bolak-balik): tombol "MULAI BERMAIN"',
      (doc7.querySelector('#tutorial-next')?.textContent || '').trim() === 'MULAI BERMAIN');
    doc7.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Selesai (setelah bolak-balik): overlay tertutup', !tutVisible(dom2));
    const me7b = (await api(jar7, '/api/me')).data.citizen;
    check('Selesai (setelah bolak-balik): tutorial_done = 1', me7b?.tutorial_done === 1, `tutorial_done=${me7b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar7);
    check('Login ulang warga 7: overlay TIDAK muncul lagi', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (12) v8.0.50: navigasi keyboard panah (→ lanjut, ← kembali).
    const jar8 = makeJar();
    const r8 = await api(jar8, '/api/auth/register', { email: 'domTut8@test.local', password: 'rahasia123', username: 'warga_tut8' });
    check('Daftar warga_tut8 (API)', r8.status === 200 && r8.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar8);
    const doc8 = dom2.window.document;
    const arrow = (key) => dom2.window.document.dispatchEvent(new dom2.window.KeyboardEvent('keydown', { key, bubbles: true }));
    check('Warga baru 8: overlay muncul', tutVisible(dom2));
    check('Panah: tombol Lanjut ber-title petunjuk "→"',
      (doc8.querySelector('#tutorial-next')?.title || '').includes('→'));
    check('Panah: tombol Kembali ber-title petunjuk "←"',
      (doc8.querySelector('#tutorial-back')?.title || '').includes('←'));
    arrow('ArrowRight');
    await sleep(700);
    check('ArrowRight: maju ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    arrow('ArrowRight');
    await sleep(700);
    check('ArrowRight: maju ke "Langkah 3 dari 7"', tutLabel(dom2).includes('Langkah 3 dari 7'), tutLabel(dom2));
    arrow('ArrowLeft');
    await sleep(700);
    check('ArrowLeft: mundur ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    arrow('ArrowLeft');
    await sleep(700);
    check('ArrowLeft: mundur ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    arrow('ArrowLeft');
    await sleep(500);
    check('ArrowLeft di langkah 1: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    const me8a = (await api(jar8, '/api/me')).data.citizen;
    check('Navigasi panah: tutorial_done tetap 0 (belum selesai)', me8a?.tutorial_done === 0, `tutorial_done=${me8a?.tutorial_done}`);
    // --- (12b) ArrowRight di langkah terakhir = selesai (MULAI BERMAIN).
    for (let step = 2; step <= 7; step++) { arrow('ArrowRight'); await sleep(700); }
    check('Langkah 7 (panah): tombol "MULAI BERMAIN"',
      (doc8.querySelector('#tutorial-next')?.textContent || '').trim() === 'MULAI BERMAIN');
    arrow('ArrowRight');
    await sleep(700);
    check('ArrowRight di langkah 7: overlay tertutup (selesai)', !tutVisible(dom2));
    const me8b = (await api(jar8, '/api/me')).data.citizen;
    check('ArrowRight di langkah 7: tutorial_done = 1', me8b?.tutorial_done === 1, `tutorial_done=${me8b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar8);
    check('Login ulang warga 8: overlay TIDAK muncul lagi', !tutVisible(dom2));
    // --- (12c) Panah saat overlay tertutup: tidak membuka apa pun.
    arrow('ArrowRight');
    await sleep(300);
    check('Panah tanpa overlay: overlay tetap tertutup', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (13) v8.0.69: geser sentuh (swipe) + aksesibilitas titik.
    const jar9 = makeJar();
    const r9 = await api(jar9, '/api/auth/register', { email: 'domTut9@test.local', password: 'rahasia123', username: 'warga_tut9' });
    check('Daftar warga_tut9 (API)', r9.status === 200 && r9.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar9);
    const doc9 = dom2.window.document;
    // jsdom tidak punya Touch — tiru sentuhan lewat Event + changedTouches.
    const swipe = (x0, y0, x1, y1) => {
      const modal = doc9.querySelector('#tutorial-modal');
      for (const [type, x, y] of [['touchstart', x0, y0], ['touchend', x1, y1]]) {
        const ev = new dom2.window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
        modal.dispatchEvent(ev);
      }
    };
    check('Warga baru 9: overlay muncul', tutVisible(dom2));
    const dots9 = doc9.querySelector('#tutorial-dots');
    check('Titik: wadah BUKAN aria-hidden (isinya ada tombol)',
      dots9.getAttribute('aria-hidden') === null);
    check('Titik: wadah role="group" + aria-label "Langkah tutorial"',
      dots9.getAttribute('role') === 'group' && (dots9.getAttribute('aria-label') || '').includes('Langkah tutorial'));
    check('Titik: titik aktif ber-aria-current="step"',
      doc9.querySelector('#tutorial-dots .tutorial-dot.active')?.getAttribute('aria-current') === 'step');
    swipe(200, 100, 100, 100);
    await sleep(700);
    check('Swipe kiri: maju ke "Langkah 2 dari 7"', tutLabel(dom2).includes('Langkah 2 dari 7'), tutLabel(dom2));
    check('Titik: titik selesai ber-aria-label "Kembali ke langkah 1"',
      doc9.querySelector('#tutorial-dots button.tutorial-dot.done')?.getAttribute('aria-label') === 'Kembali ke langkah 1');
    swipe(100, 100, 200, 100);
    await sleep(700);
    check('Swipe kanan: mundur ke "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    swipe(100, 100, 200, 100);
    await sleep(500);
    check('Swipe kanan di langkah 1: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    swipe(200, 100, 180, 100);
    await sleep(500);
    check('Swipe kecil (<40px): tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    swipe(100, 200, 100, 100);
    await sleep(500);
    check('Swipe vertikal: tetap di "Langkah 1 dari 7"', tutLabel(dom2).includes('Langkah 1 dari 7'), tutLabel(dom2));
    const me9a = (await api(jar9, '/api/me')).data.citizen;
    check('Navigasi swipe: tutorial_done tetap 0 (belum selesai)', me9a?.tutorial_done === 0, `tutorial_done=${me9a?.tutorial_done}`);
    // --- (13b) Swipe kiri sampai langkah 7 = selesai.
    for (let step = 2; step <= 7; step++) { swipe(200, 100, 100, 100); await sleep(700); }
    check('Langkah 7 (swipe): tombol "MULAI BERMAIN"',
      (doc9.querySelector('#tutorial-next')?.textContent || '').trim() === 'MULAI BERMAIN');
    swipe(200, 100, 100, 100);
    await sleep(700);
    check('Swipe kiri di langkah 7: overlay tertutup (selesai)', !tutVisible(dom2));
    const me9b = (await api(jar9, '/api/me')).data.citizen;
    check('Swipe kiri di langkah 7: tutorial_done = 1', me9b?.tutorial_done === 1, `tutorial_done=${me9b?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    dom2 = await bootDom(BASE + '/#/dashboard', jar9);
    check('Login ulang warga 9: overlay TIDAK muncul lagi', !tutVisible(dom2));
    // --- (13c) Swipe saat overlay tertutup: tidak membuka apa pun.
    swipe(200, 100, 100, 100);
    await sleep(300);
    check('Swipe tanpa overlay: overlay tetap tertutup', !tutVisible(dom2));
    dom2.window.close(); dom2 = null;

    // --- (14) v8.0.69: fokus dialog (ARIA APG) — fokus masuk ke tombol
    // "Lanjut" saat dibuka, kembali ke pemicu saat ditutup.
    const jar10 = makeJar();
    const r10 = await api(jar10, '/api/auth/register', { email: 'domTut10@test.local', password: 'rahasia123', username: 'warga_tut10' });
    check('Daftar warga_tut10 (API)', r10.status === 200 && r10.data.ok);
    dom2 = await bootDom(BASE + '/#/dashboard', jar10);
    const doc10 = dom2.window.document;
    check('Warga baru 10: overlay muncul', tutVisible(dom2));
    check('Fokus: saat dibuka, fokus ada di tombol "Lanjut" (#tutorial-next)',
      doc10.activeElement === doc10.querySelector('#tutorial-next'));
    doc10.querySelector('#tutorial-next').click();
    await sleep(700);
    check('Fokus: setelah maju ke langkah 2, fokus TETAP di tombol "Lanjut"',
      doc10.activeElement === doc10.querySelector('#tutorial-next'));
    doc10.querySelector('#tutorial-skip').click();
    await sleep(700);
    check('Tutup (Lewati): overlay tertutup', !tutVisible(dom2));
    check('Fokus: setelah ditutup (buka otomatis), fokus ke judul halaman dashboard (#page h2)',
      doc10.activeElement === doc10.querySelector('#page h2'));
    const me10 = (await api(jar10, '/api/me')).data.citizen;
    check('Tutup (Lewati): tutorial_done = 1', me10?.tutorial_done === 1, `tutorial_done=${me10?.tutorial_done}`);
    dom2.window.close(); dom2 = null;
    // --- (14b) Replay: fokus kembali ke tombol pemicu saat ditutup (Escape).
    dom.window.location.hash = '#/book';
    await sleep(900);
    const replayBtn = doc.querySelector('[data-replay-tutorial]');
    check('Replay (fokus): tombol "LIHAT TUTORIAL LAGI" ada', !!replayBtn);
    replayBtn.focus();
    check('Replay (fokus): tombol pemicu bisa difokuskan', doc.activeElement === replayBtn);
    replayBtn.click();
    await sleep(500);
    check('Replay (fokus): overlay muncul lagi', tutVisible(dom));
    check('Replay (fokus): fokus pindah ke tombol "Lanjut"',
      doc.activeElement === doc.querySelector('#tutorial-next'));
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(700);
    check('Replay (fokus): Escape menutup overlay', !tutVisible(dom));
    // Pemicu replay sudah tidak ada (langkah 1 memindahkan halaman ke
    // #/dashboard) — rantai kembali jatuh ke judul halaman dashboard.
    check('Replay (fokus): fokus ke judul halaman dashboard (#page h2, pemicu sudah tidak ada)',
      doc.activeElement === doc.querySelector('#page h2'));
    const me10b = (await api(jar, '/api/me')).data.citizen;
    check('Replay (fokus): tutorial_done tetap 1', me10b?.tutorial_done === 1, `tutorial_done=${me10b?.tutorial_done}`);
  } finally {
    if (dom) dom.window.close();
    if (dom2) dom2.window.close();
    stop();
  }
  console.log(`\n[tutorial-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
