// Parlementer — tes DOM fitur Ingat Login v6.0.5 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Form login adalah <form> sungguhan dengan autocomplete="email" +
//       autocomplete="current-password" (lapisan password manager browser);
//   (2) Email + kata sandi terakhir yang tersimpan di localStorage
//       ('parlementer_last_login') terisi otomatis saat kartu auth tampil
//       — termasuk email di form lupa password;
//   (3) Pre-fill TIDAK menimpa yang sudah diketik pemain, dan kata sandi
//       TIDAK terisi bila email yang tampil bukan email tersimpan;
//   (4) Mengganti email login ke alamat lain mengosongkan kata sandi
//       terisi otomatis (penjaga akun lain di perangkat yang sama);
//   (5) Login yang BERHASIL menyimpan email + kata sandi ke localStorage;
//   (6) Logout TIDAK menghapus simpanan itu (hanya sesi server yang dicabut);
//   (7) Daftar akun baru juga menyimpan login yang sama.
// Jalankan: node test/remember-login-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3479);
const DB_PATH = testDbPath('/tmp/parlementer-remember-login-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.77';
const REMEMBER_KEY = 'parlementer_last_login';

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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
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

function submitForm(window, form) {
  // jsdom punya requestSubmit tapi hanya stub ("Not implemented") — kirim
  // event submit langsung; handler onsubmit tetap terpanggil.
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
}

function loginInputs(document) {
  const form = document.querySelector('#form-login');
  return {
    form,
    email: form?.querySelector('input[name="email"]'),
    password: form?.querySelector('input[name="password"]'),
  };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[remember-login-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'remember-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'remember-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Form login: <form> sungguhan + autocomplete benar ---
    let dom = await bootDom(BASE + '/', makeJar());
    doms.push(dom);
    let { window } = dom;
    let { document } = window;
    const { form, email, password } = loginInputs(document);
    check('Form login adalah <form> sungguhan', form?.tagName === 'FORM');
    check('Input email: autocomplete="email"', email?.getAttribute('autocomplete') === 'email');
    check('Input kata sandi: autocomplete="current-password"', password?.getAttribute('autocomplete') === 'current-password');
    check('Tombol login type="submit"', !!form?.querySelector('button[type="submit"]'));

    // --- (2) Pre-fill dari localStorage saat kartu auth tampil ---
    window.localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email: 'ingat@test.local', password: 'ingat12345' }));
    document.querySelector('#landing-login')?.click();
    await sleep(300);
    const filled = loginInputs(document);
    check('Pre-fill: email terisi dari simpanan', filled.email?.value === 'ingat@test.local', filled.email?.value);
    check('Pre-fill: kata sandi terisi dari simpanan', filled.password?.value === 'ingat12345');
    document.querySelector('#link-forgot')?.click();
    await sleep(300);
    const forgotEmail = document.querySelector('#form-forgot input[name="email"]');
    check('Pre-fill: email form lupa password ikut terisi', forgotEmail?.value === 'ingat@test.local', forgotEmail?.value);
    dom.window.close();

    // --- (3) Pre-fill TIDAK menimpa yang sudah diketik + TIDAK pasangkan
    // kata sandi dengan email lain ---
    dom = await bootDom(BASE + '/', makeJar());
    doms.push(dom);
    ({ window } = dom);
    ({ document } = window);
    window.localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email: 'ingat@test.local', password: 'ingat12345' }));
    // Ketik email lain selagi form masih tersembunyi, baru buka kartu auth.
    const preEmail = document.querySelector('#form-login input[name="email"]');
    preEmail.value = 'ketik-sendiri@test.local';
    document.querySelector('#landing-login')?.click();
    await sleep(300);
    const kept = loginInputs(document);
    check('Pre-fill: email yang sudah diketik TIDAK ditimpa', kept.email?.value === 'ketik-sendiri@test.local', kept.email?.value);
    check('Pre-fill: kata sandi TIDAK terisi untuk email lain', kept.password?.value === '', `value=${kept.password?.value || ''}`);
    dom.window.close();

    // --- (4) Ganti email ke alamat lain mengosongkan kata sandi terisi ---
    dom = await bootDom(BASE + '/', makeJar());
    doms.push(dom);
    ({ window } = dom);
    ({ document } = window);
    window.localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email: 'ingat@test.local', password: 'ingat12345' }));
    document.querySelector('#landing-login')?.click();
    await sleep(300);
    const guard = loginInputs(document);
    check('Penjaga: sebelum ganti email, kata sandi terisi', guard.password?.value === 'ingat12345');
    guard.email.value = 'lain@test.local';
    guard.email.dispatchEvent(new window.Event('change', { bubbles: true }));
    await sleep(200);
    check('Penjaga: setelah ganti email, kata sandi dikosongkan', guard.password?.value === '', `value=${guard.password?.value || ''}`);
    check('Penjaga: email baru tetap seperti diketik', guard.email?.value === 'lain@test.local');
    dom.window.close();

    // --- (5)+(6) Login berhasil menyimpan; logout TIDAK menghapus ---
    const jarPlayer = makeJar();
    let r = await api(jarPlayer, '/api/auth/register', { email: 'ingat-dom@test.local', password: 'dom12345', username: 'warga_ingat_dom' });
    check('Daftar warga_ingat_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    dom = await bootDom(BASE + '/', makeJar());
    doms.push(dom);
    ({ window } = dom);
    ({ document } = window);
    window.localStorage.removeItem(REMEMBER_KEY);
    document.querySelector('#landing-login')?.click();
    await sleep(300);
    const lf = loginInputs(document);
    lf.email.value = 'ingat-dom@test.local';
    lf.password.value = 'dom12345';
    submitForm(window, lf.form);
    await sleep(2500);
    const savedRaw = window.localStorage.getItem(REMEMBER_KEY);
    let saved = null;
    try { saved = JSON.parse(savedRaw || 'null'); } catch {}
    check('Login berhasil: email tersimpan di localStorage', saved?.email === 'ingat-dom@test.local', savedRaw || 'null');
    check('Login berhasil: kata sandi tersimpan di localStorage', saved?.password === 'dom12345');
    check('Login berhasil: masuk aplikasi (#app tampil)', document.querySelector('#app')?.hidden === false);
    // Logout lewat tombol drawer — sesi server dicabut, simpanan tetap.
    document.querySelector('#nav-logout')?.click();
    await sleep(1500);
    const afterLogout = window.localStorage.getItem(REMEMBER_KEY);
    check('Logout: simpanan login TETAP ada (tidak dihapus)', afterLogout === savedRaw, afterLogout || 'null');
    dom.window.close();

    // --- (7) Daftar akun baru juga menyimpan login ---
    dom = await bootDom(BASE + '/', makeJar());
    doms.push(dom);
    ({ window } = dom);
    ({ document } = window);
    window.localStorage.removeItem(REMEMBER_KEY);
    document.querySelector('#landing-register')?.click();
    await sleep(300);
    const regForm = document.querySelector('#form-register');
    regForm.querySelector('input[name="email"]').value = 'daftar-ingat@test.local';
    regForm.querySelector('input[name="password"]').value = 'daftar12345';
    regForm.querySelector('input[name="username"]').value = 'warga_daftar_ingat';
    submitForm(window, regForm);
    await sleep(2500);
    let savedReg = null;
    try { savedReg = JSON.parse(window.localStorage.getItem(REMEMBER_KEY) || 'null'); } catch {}
    check('Daftar berhasil: email tersimpan di localStorage', savedReg?.email === 'daftar-ingat@test.local', JSON.stringify(savedReg));
    check('Daftar berhasil: kata sandi tersimpan di localStorage', savedReg?.password === 'daftar12345');
    dom.window.close();
  } catch (e) {
    console.error('[remember-login-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[remember-login-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
