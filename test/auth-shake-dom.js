// Parlementer — tes DOM kartu auth bergoyang saat ditolak (v8.0.68, Lane 13).
// Poles Visual & Motion: login/daftar/lupa password yang DITOLAK server
// sebelumnya hanya menampilkan pesan error merah — mudah terlewat.
// Kini kartu auth ikut BERGOYANG 300ms (animasi authShake, --motion-card,
// kelas .shake dari helper shakeAuthCard() modul auth-shake.js) sebagai
// sinyal visual penolakan. Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.79;
//   (2) CSS sumber memuat keyframes authShake (goyang kiri-kanan ±8px)
//       + aturan .auth-card.shake (animasi authShake var(--motion-card)
//       ease) + override prefers-reduced-motion (.auth-card.shake
//       animation none);
//   (3) aset min yang disajikan server sudah segar (style.min.css memuat
//       authShake, app.min.js memuat 'shakeAuthCard', auth-shake.min.js
//       disajikan + memuat 'shakeAuthCard', index.html memuat
//       auth-shake.min.js ber-?v=8.0.79 — tanpa npm run build, job
//       build-minified CI merah dan tes ini gagal di sini);
//   (4) helper shakeAuthCard() global tersedia di jsdom;
//   (5) login gagal (kata sandi salah) → #login-error tampil + kartu
//       auth mendapat kelas .shake;
//   (6) ~700ms kemudian kelas .shake dilepas (timer 350ms);
//   (7) daftar gagal (kata sandi < 6 karakter) → #register-error tampil
//       + kartu auth bergoyang lagi (kelas bisa diulang);
//   (8) login BERHASIL → aplikasi tampil + kartu auth TANPA kelas .shake.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "bergoyang" dibuktikan lewat kelas + timing lepas (pola yang sama
// seperti toast-exit-dom). Periksa visual akhir di HP.
// Jalankan: node test/auth-shake-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3537);
const DB_PATH = testDbPath('/tmp/parlementer-auth-shake-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.79';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar: node fetch tidak menyimpan cookie sendiri — simpan set-cookie
// dari login dan kirim lagi, supaya boot() di jsdom tetap login.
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

  console.log('[auth-shake-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'auth-shake-dom-test-secret' },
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
    if (!up) { console.log('[auth-shake-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Daftarkan warga tes lewat API LANGSUNG (tanpa cookie jar — supaya
    // jsdom nanti boot dalam keadaan BELUM login dan kartu auth terlihat).
    const reg = await fetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'authshake@test.local', password: 'rahasia123', username: 'auth_shake' }),
    });
    check('daftar warga tes berhasil (API)', reg.status === 200, `status=${reg.status}`);

    // --- CSS sumber: keyframes + aturan + reduced-motion ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes authShake ada', css.includes('@keyframes authShake'));
    const authShakeBlock = css.split('@keyframes authShake')[1].split('@keyframes')[0];
    check('CSS: authShake goyang kiri-kanan (±8px)',
      authShakeBlock.includes('translateX(-8px)') && authShakeBlock.includes('translateX(8px)'));
    check('CSS: .auth-card.shake memakai animasi authShake (--motion-card)',
      /\.auth-card\.shake\s*\{\s*animation:\s*authShake var\(--motion-card\) ease;/.test(css));
    check('CSS: prefers-reduced-motion mematikan goyang auth',
      css.includes('.auth-card.shake { animation: none; }'));

    // --- Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('aset sajian: style.min.css memuat authShake (build segar)', cssMin.includes('authShake'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("aset sajian: app.min.js memuat 'shakeAuthCard' (build segar)", jsMin.includes('shakeAuthCard'));
    const shakeRes = await fetch(BASE + '/js/auth-shake.min.js');
    const shakeMin = await shakeRes.text();
    check('aset sajian: auth-shake.min.js disajikan (200)', shakeRes.status === 200, `status=${shakeRes.status}`);
    check("aset sajian: auth-shake.min.js memuat 'shakeAuthCard'", shakeMin.includes('shakeAuthCard'));
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: auth-shake.min.js ber-?v=8.0.79',
      indexHtml.includes('/js/auth-shake.min.js?v=8.0.79'));

    // --- Render sungguhan di jsdom (belum login) ---
    const htmlNoFonts = indexHtml.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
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

    const authCard = () => document.querySelector('.auth-card');
    check('(4) helper shakeAuthCard() global tersedia', typeof window.shakeAuthCard === 'function');
    check('boot belum login: aplikasi tersembunyi', document.querySelector('#app').hidden === true);
    document.querySelector('#landing-login').click();
    await sleep(300);
    check('klik MASUK: kartu auth tampil', document.querySelector('#auth-card-wrap').hidden === false);

    // (5) Login gagal: kata sandi salah.
    const loginForm = document.querySelector('#form-login');
    loginForm.querySelector('input[name="email"]').value = 'authshake@test.local';
    loginForm.querySelector('input[name="password"]').value = 'salah1234';
    loginForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    const errShown = await waitFor(() => {
      const e = document.querySelector('#login-error');
      return e && !e.hidden && (e.textContent || '').length > 0 ? 1 : 0;
    });
    check('(5) login gagal: #login-error tampil', errShown === 1,
      `teks=${(document.querySelector('#login-error')?.textContent || '').slice(0, 40)}`);
    check('(5) login gagal: kartu auth mendapat kelas .shake',
      authCard() && authCard().classList.contains('shake'));

    // (6) Kelas dilepas setelah timer 350ms.
    await sleep(700);
    check('(6) setelah ~700ms: kelas .shake dilepas',
      authCard() && !authCard().classList.contains('shake'));

    // (7) Daftar gagal: kata sandi < 6 karakter (submit langsung, tanpa
    // validasi constraint browser, supaya sampai ke server).
    document.querySelector('#tab-register').click();
    await sleep(300);
    const regForm = document.querySelector('#form-register');
    regForm.querySelector('input[name="email"]').value = 'authshake2@test.local';
    regForm.querySelector('input[name="password"]').value = '123';
    regForm.querySelector('input[name="username"]').value = 'auth_shake2';
    regForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    const regErrShown = await waitFor(() => {
      const e = document.querySelector('#register-error');
      return e && !e.hidden && (e.textContent || '').length > 0 ? 1 : 0;
    });
    check('(7) daftar gagal: #register-error tampil', regErrShown === 1,
      `teks=${(document.querySelector('#register-error')?.textContent || '').slice(0, 40)}`);
    check('(7) daftar gagal: kartu auth bergoyang lagi (kelas .shake)',
      authCard() && authCard().classList.contains('shake'));

    // (8) Login BERHASIL: tanpa goyang.
    await sleep(700);
    document.querySelector('#tab-login').click();
    await sleep(300);
    loginForm.querySelector('input[name="email"]').value = 'authshake@test.local';
    loginForm.querySelector('input[name="password"]').value = 'rahasia123';
    loginForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    const appShown = await waitFor(() => document.querySelector('#app').hidden === false ? 1 : 0);
    check('(8) login berhasil: aplikasi tampil', appShown === 1);
    check('(8) login berhasil: kartu auth TANPA kelas .shake',
      authCard() && !authCard().classList.contains('shake'));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[auth-shake-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
