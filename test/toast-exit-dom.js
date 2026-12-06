// Parlementer — tes DOM toast meluncur keluar (v8.0.56, Lane 13).
// Poles Visual & Motion: toast sebelumnya hilang MENDAKAK begitu timer
// 3500ms habis (t.hidden = true langsung). Kini keluar meluncur dulu
// (turun + memudar 200ms = --motion-hover, kelas .toast-out), baru
// disembunyikan. Toast baru di tengah animasi keluar membatalkan animasi
// itu (kelas dicabut, timer lama dibersihkan) supaya tidak ikut hilang.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.74;
//   (2) CSS sumber memuat keyframes toastOut + aturan .toast.toast-out
//       (animasi toastOut var(--motion-hover) ease forwards) + override
//       prefers-reduced-motion (.toast.toast-out animation none);
//   (3) aset min yang disajikan server sudah segar (style.min.css memuat
//       toastOut, app.min.js memuat 'toast-out' — tanpa npm run build,
//       job build-minified CI merah dan tes ini gagal di sini);
//   (4) toast('Pesan tes') → #toast tampil berisi pesan, TANPA kelas
//       toast-out;
//   (5) setelah ~3,5 dtk: kelas toast-out MUNCUL sementara #toast masih
//       tampil (animasi keluar sedang jalan);
//   (6) tak lama kemudian: #toast hidden + kelas toast-out dicabut;
//   (7) toast baru saat sedang keluar → kelas dicabut, teks berganti,
//       #toast tetap tampil, lalu siklus keluarnya jalan normal lagi.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "meluncur
// keluar" dibuktikan lewat kelas + timing sembunyi (pola yang sama seperti
// bottom-nav-indicator-dom dan list-stagger-dom). Periksa visual akhir di HP.
// Jalankan: node test/toast-exit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3538);
const DB_PATH = testDbPath('/tmp/parlementer-toast-exit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.74';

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

  console.log('[toast-exit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'toast-exit-dom-test-secret' },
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
    if (!up) { console.log('[toast-exit-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'toastexit@test.local', password: 'rahasia123', username: 'toast_exit' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);

    // --- CSS sumber: aturan keluar ada + perilaku lama utuh ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes toastOut ada', css.includes('@keyframes toastOut'));
    check('CSS: toastOut memudar + turun (opacity 0, translate -50%/8px)',
      /@keyframes toastOut\s*\{\s*to\s*\{\s*opacity:\s*0;\s*transform:\s*translate\(-50%,\s*8px\);/.test(css));
    check('CSS: .toast.toast-out memakai animasi toastOut (forwards)',
      /\.toast\.toast-out\s*\{\s*animation:\s*toastOut var\(--motion-hover\) ease forwards;/.test(css));
    check('CSS: toast masuk (toastIn) tetap ada', css.includes('@keyframes toastIn'));
    check('CSS: prefers-reduced-motion mematikan toast-out',
      css.includes('.toast.toast-out, .auth-view::before { animation: none; }') ||
      /\.toast\.toast-out[^{]*\{\s*animation:\s*none;/.test(css));

    // --- Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('aset sajian: style.min.css memuat toastOut (build segar)', cssMin.includes('toastOut'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'toast-out' (build segar)", jsMin.includes('toast-out'));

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
    const toastEl = () => document.querySelector('#toast');
    check('fungsi toast() global tersedia', typeof window.toast === 'function');

    // (4) Toast tampil tanpa kelas keluar.
    window.toast('Pesan tes keluar');
    check('(4) toast tampil berisi pesan', toastEl() && !toastEl().hidden && (toastEl().textContent || '').includes('Pesan tes keluar'),
      `hidden=${toastEl()?.hidden} teks=${(toastEl()?.textContent || '').slice(0, 30)}`);
    check('(4) toast tampil TANPA kelas toast-out', !toastEl().classList.contains('toast-out'));

    // (5) Setelah ~3,5 dtk kelas keluar muncul sementara toast masih tampil.
    const exiting = await waitFor(() => toastEl().classList.contains('toast-out') ? 1 : 0);
    check('(5) setelah 3,5 dtk: kelas toast-out muncul', exiting === 1);
    check('(5) saat keluar: #toast MASIH tampil (animasi jalan)', exiting === 1 && !toastEl().hidden,
      `hidden=${toastEl().hidden}`);

    // (6) Tak lama kemudian toast tersembunyi + kelas dicabut.
    const gone = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(6) setelah animasi keluar: #toast hidden', gone === 1, `hidden=${toastEl().hidden}`);
    check('(6) setelah animasi keluar: kelas toast-out dicabut', !toastEl().classList.contains('toast-out'));

    // (7) Toast baru di tengah animasi keluar membatalkan keluarnya.
    window.toast('Pesan pertama');
    const exiting2 = await waitFor(() => toastEl().classList.contains('toast-out') ? 1 : 0);
    check('(7) toast pertama masuk fase keluar', exiting2 === 1);
    window.toast('Pesan kedua');
    check('(7) toast baru: kelas toast-out DICABUT', !toastEl().classList.contains('toast-out'));
    check('(7) toast baru: teks berganti ke pesan kedua', (toastEl().textContent || '').includes('Pesan kedua'),
      `teks=${(toastEl().textContent || '').slice(0, 30)}`);
    check('(7) toast baru: #toast tetap tampil', !toastEl().hidden);
    const gone2 = await waitFor(() => toastEl().hidden ? 1 : 0);
    check('(7) toast kedua: siklus keluar jalan normal (akhirnya hidden)', gone2 === 1, `hidden=${toastEl().hidden}`);
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[toast-exit-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
