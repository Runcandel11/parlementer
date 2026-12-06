// Parlementer — tes DOM tombol "Lihat kata sandi" (v8.0.73, Lane 3).
// Setiap <input type="password"> (login, daftar, ganti/reset kata sandi)
// mendapat tombol mata di dalam pembungkus .pw-wrap — ketuk untuk
// menampilkan / menyembunyikan kata sandi yang diketik:
//   (1) #form-login input password terbungkus .pw-wrap + tombol .pw-toggle
//       (type=button, aria-label "Lihat kata sandi", aria-pressed false,
//       ikon SVG mata + mata-coret, tanpa emoji);
//   (2) Ketuk → input.type jadi text, aria-label "Sembunyikan kata sandi",
//       aria-pressed true, tombol .on; ketuk lagi → kembali password;
//   (3) Nilai input TIDAK berubah saat toggle (bukan reset);
//   (4) #form-register ikut terdekorasi (input statis kedua);
//   (5) Input password yang muncul belakangan (form dinamis: reset/ganti)
//       ikut terdekorasi via MutationObserver — dibuktikan dengan input
//       yang disisipkan manual ke DOM;
//   (6) Aset password-toggle.min.js tersaji + terdaftar ?v=8.0.73;
//   (7) initPasswordToggle idempotent (panggil kedua → false) +
//       passwordToggleNextType murni ('password'↔'text').
// Jalankan: TEST_LANE=3 node test/password-toggle-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3529);
const DB_PATH = testDbPath('/tmp/parlementer-password-toggle-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.73';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function bootDom(url) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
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

  console.log('[password-toggle-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'password-toggle-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) return;

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (6) Aset modul tersaji + terdaftar dengan ?v= versi saat ini.
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: password-toggle.min.js ber-?v=8.0.73', indexHtml.includes('/js/password-toggle.min.js?v=8.0.73'));
    const modRes = await fetch(BASE + '/js/password-toggle.min.js');
    check('/js/password-toggle.min.js tersaji 200', modRes.status === 200, `status=${modRes.status}`);
    const modText = await modRes.text();
    check('password-toggle.min.js memuat initPasswordToggle', modText.includes('initPasswordToggle'));
    check('password-toggle.min.js memuat decoratePasswordInput', modText.includes('decoratePasswordInput'));

    // CSS tombol ada di style ter-minify.
    const css = await (await fetch(BASE + '/css/style.min.css')).text();
    check('style.min.css: aturan .pw-wrap ada', css.includes('.pw-wrap'));
    check('style.min.css: .pw-wrap input beri ruang ikon (padding-right 2.5em)', css.includes('padding-right:2.5em'));
    check('style.min.css: aturan .pw-toggle ada', css.includes('.pw-toggle'));
    check('style.min.css: .pw-toggle.on tampilkan mata-coret', css.includes('.pw-toggle.on .ico-eye-off'));

    dom = await bootDom(BASE + '/');
    const { window, document } = dom.window;

    // (7) Helper murni + idempotent.
    check('window.passwordToggleNextType: password→text, text→password',
      typeof window.passwordToggleNextType === 'function'
      && window.passwordToggleNextType('password') === 'text'
      && window.passwordToggleNextType('text') === 'password');
    check('window.initPasswordToggle terekspos + idempotent (panggil kedua → false)',
      typeof window.initPasswordToggle === 'function' && window.initPasswordToggle() === false);

    // (1) Form login: input terbungkus + tombol mata.
    const loginInput = document.querySelector('#form-login input[name="password"]');
    check('#form-login input password ada', !!loginInput);
    const loginWrap = loginInput?.closest('.pw-wrap');
    check('(1) input login terbungkus .pw-wrap', !!loginWrap);
    const loginBtn = loginWrap?.querySelector('.pw-toggle');
    check('(1) tombol .pw-toggle ada di dalam .pw-wrap login', !!loginBtn);
    check('(1) tombol type=button (tidak submit form)', loginBtn?.getAttribute('type') === 'button');
    check('(1) aria-label awal "Lihat kata sandi"', loginBtn?.getAttribute('aria-label') === 'Lihat kata sandi', `aria-label=${loginBtn?.getAttribute('aria-label')}`);
    check('(1) aria-pressed awal false', loginBtn?.getAttribute('aria-pressed') === 'false');
    check('(1) tombol berisi 2 ikon SVG (mata + mata-coret, tanpa teks/emoji)',
      loginBtn?.querySelectorAll('svg').length === 2
      && !!loginBtn?.querySelector('.ico-eye') && !!loginBtn?.querySelector('.ico-eye-off')
      && (loginBtn?.textContent || '').trim() === '');

    // (3) Nilai tidak berubah saat toggle.
    loginInput.value = 'rahasia123';
    loginBtn.click();
    check('(2) ketuk → input.type jadi text', loginInput.type === 'text', `type=${loginInput.type}`);
    check('(2) ketuk → aria-label "Sembunyikan kata sandi"', loginBtn.getAttribute('aria-label') === 'Sembunyikan kata sandi');
    check('(2) ketuk → aria-pressed true + tombol .on', loginBtn.getAttribute('aria-pressed') === 'true' && loginBtn.classList.contains('on'));
    check('(3) nilai input tetap "rahasia123" setelah ditampilkan', loginInput.value === 'rahasia123');
    loginBtn.click();
    check('(2) ketuk lagi → input.type kembali password', loginInput.type === 'password', `type=${loginInput.type}`);
    check('(2) ketuk lagi → aria-label kembali + .on dicabut',
      loginBtn.getAttribute('aria-label') === 'Lihat kata sandi'
      && loginBtn.getAttribute('aria-pressed') === 'false'
      && !loginBtn.classList.contains('on'));

    // (4) Form daftar ikut terdekorasi.
    const regInput = document.querySelector('#form-register input[name="password"]');
    const regBtn = regInput?.closest('.pw-wrap')?.querySelector('.pw-toggle');
    check('(4) input daftar terbungkus .pw-wrap + tombol mata', !!regInput && !!regBtn);
    check('(4) tombol daftar aria-label "Lihat kata sandi"', regBtn?.getAttribute('aria-label') === 'Lihat kata sandi');

    // (5) Input dinamis ikut terdekorasi via MutationObserver.
    const dynForm = document.createElement('form');
    dynForm.innerHTML = '<label>KATA SANDI BARU<input type="password" name="password"></label>';
    document.body.appendChild(dynForm);
    await sleep(300);
    const dynInput = dynForm.querySelector('input[type="password"]');
    const dynBtn = dynInput?.closest('.pw-wrap')?.querySelector('.pw-toggle');
    check('(5) input password dinamis terdekorasi (observer)', !!dynBtn, dynBtn ? 'tombol muncul' : 'tanpa tombol');
    check('(5) decoratePasswordInput idempotent (input sudah terdekorasi → false)',
      window.decoratePasswordInput(dynInput) === false);
    check('(5) decoratePasswordInput menolak bukan-input-password',
      window.decoratePasswordInput(document.querySelector('#form-login input[name="email"]')) === false);
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[password-toggle-dom] ${passed} lolos, ${failed} gagal.`);
  process.exitCode = failed ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
