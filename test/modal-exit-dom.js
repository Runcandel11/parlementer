// Parlementer — tes DOM modal menutup beranimasi (v8.0.69, Lane 13).
// Poles Visual & Motion: modal sebelumnya hilang MENDAKAK saat ditutup
// (hidden = true langsung), padahal membukanya beranimasi (modalFade +
// popIn). Kini menutup dulu 150ms (--motion-pop, kelas .modal-out):
// overlay memudar + kartu mengecil, baru disembunyikan. Berlaku untuk
// modal laporan, pengumuman, referral, donasi, dan unduh aplikasi —
// tutorial-modal DIKECUALIKAN (tutup instan; penawaran unduh membaca
// .hidden tutorial secara sinkron sesudah finishTutorial).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.69;
//   (2) CSS sumber memuat keyframes modalFadeOut + popOut, aturan
//       .modal.modal-out (modalFadeOut, var(--motion-pop) ease forwards)
//       + .modal.modal-out .modal-card (popOut), animasi buka tetap ada
//       (modalFade + popIn), dan prefers-reduced-motion mematikan
//       animasi keluar;
//   (3) aset min yang disajikan server sudah segar (style.min.css memuat
//       modalFadeOut + popOut, app.min.js memuat 'closeModalAnimated',
//       modal-exit.min.js tersaji 200 + memuat closeModalAnimated, dan
//       index.html memuat modal-exit.min.js?v=8.0.69 — tanpa npm run
//       build, job build-minified CI merah dan tes ini gagal di sini);
//   (4) openReport(1) → #report-modal tampil TANPA kelas modal-out;
//   (5) klik BATAL → kelas modal-out MUNCUL sementara modal MASIH tampil
//       (animasi keluar sedang jalan);
//   (6) tak lama kemudian: #report-modal hidden + kelas modal-out dicabut;
//   (7) buka lagi di tengah animasi keluar → penutupan dibatalkan (kelas
//       dicabut, modal tetap tampil, timer lama tidak ikut menyembunyikan);
//   (8) Escape menutup dengan animasi yang sama (kelas muncul, lalu hidden);
//   (9) klik backdrop menutup dengan animasi yang sama;
//   (10) tutorial-modal tetap tutup instan di sumber (finishTutorial
//       memakai hidden = true langsung, bukan closeModalAnimated).
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "menutup
// beranimasi" dibuktikan lewat kelas + timing sembunyi (pola yang sama
// seperti toast-exit-dom). Periksa visual akhir di HP.
// Jalankan: node test/modal-exit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3552);
const DB_PATH = testDbPath('/tmp/parlementer-modal-exit.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.69';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar: node fetch tidak menyimpan cookie sendiri — simpan set-cookie
// dari register dan kirim lagi, supaya boot() di jsdom login.
let cookie = '';
async function jarFetch(url, opts = {}) {
  const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
  const res = await fetch(full, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return res;
}

async function waitFor(fn, timeoutMs = 12000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(100);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[modal-exit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'modal-exit-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[modal-exit-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'modalexit@test.local', password: 'rahasia123', username: 'modal_exit' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);

    // --- CSS sumber: aturan keluar ada + perilaku lama utuh ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes modalFadeOut ada', css.includes('@keyframes modalFadeOut'));
    check('CSS: keyframes popOut ada', css.includes('@keyframes popOut'));
    check('CSS: modalFadeOut memudar (opacity 0)',
      /@keyframes modalFadeOut\s*\{\s*to\s*\{\s*opacity:\s*0;/.test(css));
    check('CSS: popOut memudar + mengecil (opacity 0, scale .97)',
      /@keyframes popOut\s*\{\s*to\s*\{\s*opacity:\s*0;\s*transform:\s*scale\(\.97\);/.test(css));
    check('CSS: .modal.modal-out memakai animasi modalFadeOut (forwards)',
      /\.modal\.modal-out\s*\{\s*animation:\s*modalFadeOut var\(--motion-pop\) ease forwards;/.test(css));
    check('CSS: .modal.modal-out .modal-card memakai animasi popOut (forwards)',
      /\.modal\.modal-out \.modal-card\s*\{\s*animation:\s*popOut var\(--motion-pop\) ease forwards;/.test(css));
    check('CSS: animasi buka tetap ada (modalFade + popIn)',
      css.includes('@keyframes modalFade') && css.includes('@keyframes popIn'));
    check('CSS: prefers-reduced-motion mematikan animasi keluar modal',
      /\.modal\.modal-out[^{]*\{[^}]*animation:\s*none;/.test(css) ||
      css.includes('.modal.modal-out, .modal.modal-out .modal-card { animation: none; }'));

    // --- Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('aset sajian: style.min.css memuat modalFadeOut + popOut (build segar)',
      cssMin.includes('modalFadeOut') && cssMin.includes('popOut'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'closeModalAnimated' (build segar)", jsMin.includes('closeModalAnimated'));
    const exitMinRes = await fetch(BASE + '/js/modal-exit.min.js');
    const exitMin = await exitMinRes.text();
    check('aset sajian: modal-exit.min.js tersaji 200 + memuat closeModalAnimated',
      exitMinRes.status === 200 && exitMin.includes('closeModalAnimated'),
      `status=${exitMinRes.status}`);
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: memuat modal-exit.min.js?v=8.0.69 (cache-busting)',
      indexHtml.includes('/js/modal-exit.min.js?v=8.0.69'));

    // --- Render sungguhan di jsdom ---
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
      resources: 'usable',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) { window.fetch = jarFetch; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(800);

    check('aplikasi tampil setelah boot (login lewat cookie)', document.querySelector('#app').hidden === false);
    check('helper modal-exit global tersedia', typeof window.closeModalAnimated === 'function' && typeof window.openModalAnimated === 'function');
    // Pemain baru: tutorial otomatis muncul saat boot — lewati dulu supaya
    // Escape tidak tertahan di finishTutorial (handler Escape memeriksa
    // tutorial-modal dulu sebelum report-modal).
    if (!document.querySelector('#tutorial-modal')?.hidden) {
      document.querySelector('#tutorial-skip')?.click();
      await sleep(600);
    }
    check('tutorial dilewati (tidak menumpuk di atas modal tes)', document.querySelector('#tutorial-modal')?.hidden === true);
    const modal = () => document.querySelector('#report-modal');

    // (4) Modal terbuka tanpa kelas keluar.
    window.eval('openReport(1)');
    check('(4) openReport: modal tampil berisi alasan', modal() && !modal().hidden,
      `hidden=${modal()?.hidden}`);
    check('(4) modal terbuka TANPA kelas modal-out', !modal().classList.contains('modal-out'));

    // (5) Klik BATAL → kelas keluar muncul, modal masih tampil.
    document.querySelector('#report-cancel').click();
    check('(5) klik BATAL: kelas modal-out MUNCUL', modal().classList.contains('modal-out'));
    check('(5) saat keluar: modal MASIH tampil (animasi jalan)', !modal().hidden,
      `hidden=${modal().hidden}`);

    // (6) Tak lama kemudian modal tersembunyi + kelas dicabut.
    const gone = await waitFor(() => modal().hidden ? 1 : 0);
    check('(6) setelah animasi keluar: modal hidden', gone === 1, `hidden=${modal().hidden}`);
    check('(6) setelah animasi keluar: kelas modal-out dicabut', !modal().classList.contains('modal-out'));

    // (7) Buka lagi di tengah animasi keluar → penutupan dibatalkan.
    window.eval('openReport(2)');
    document.querySelector('#report-cancel').click();
    check('(7) tutup kedua: kelas modal-out muncul', modal().classList.contains('modal-out'));
    window.eval('openReport(3)');
    check('(7) buka lagi: kelas modal-out DICABUT', !modal().classList.contains('modal-out'));
    check('(7) buka lagi: modal tetap tampil', !modal().hidden);
    await sleep(400);
    check('(7) buka lagi: timer lama TIDAK ikut menyembunyikan (masih tampil setelah 400ms)',
      !modal().hidden, `hidden=${modal().hidden}`);
    check('(7) buka lagi: kelas modal-out tetap tidak ada', !modal().classList.contains('modal-out'));

    // (8) Escape menutup dengan animasi yang sama.
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('(8) Escape: kelas modal-out MUNCUL', modal().classList.contains('modal-out'));
    check('(8) Escape: modal MASIH tampil saat keluar', !modal().hidden);
    const goneEsc = await waitFor(() => modal().hidden ? 1 : 0);
    check('(8) Escape: setelah animasi modal hidden', goneEsc === 1, `hidden=${modal().hidden}`);

    // (9) Klik backdrop menutup dengan animasi yang sama.
    window.eval('openReport(4)');
    modal().click();
    check('(9) klik backdrop: kelas modal-out MUNCUL', modal().classList.contains('modal-out'));
    const goneBd = await waitFor(() => modal().hidden ? 1 : 0);
    check('(9) klik backdrop: setelah animasi modal hidden', goneBd === 1, `hidden=${modal().hidden}`);

    // (10) Tutorial-modal tetap tutup instan (pengecualian terdokumentasi).
    const appJs = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('(10) tutorial-modal: finishTutorial tetap hidden langsung (bukan closeModalAnimated)',
      appJs.includes("$('#tutorial-modal').hidden = true;") &&
      !/closeModalAnimated\(\$\('#tutorial-modal'\)\)/.test(appJs));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[modal-exit-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
