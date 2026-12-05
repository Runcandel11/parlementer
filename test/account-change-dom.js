// Parlementer — tes DOM ganti email & password dari Pengaturan (v7.0.84).
// Perintah pemilik 3 Des 2026 20:02 WIB ("tambahkan mode ganti email dan
// password di menu (prioritas)") — menutup item Daftar Perbaikan #92.
// Membuktikan (server sungguhan + halaman Pengaturan di jsdom):
//   API ganti password:
//     (1) tanpa login ditolak 401;
//     (2) password saat ini salah ditolak 400;
//     (3) password baru < 6 karakter ditolak 400;
//     (4) konfirmasi tidak sama ditolak 400;
//     (5) password baru sama dengan lama ditolak 400;
//     (6) ganti dengan password saat ini benar: 200, login lama gagal,
//         login baru berhasil, sesi lain dicabut (token_version naik);
//   API ganti email:
//     (7) tanpa login ditolak 401;
//     (8) format email tidak valid ditolak 400;
//     (9) password saat ini salah ditolak 400;
//     (10) email sama dengan saat ini ditolak 400;
//     (11) email sudah dipakai akun lain ditolak 400;
//     (12) ganti berhasil: 200 + email baru, login pakai email baru
//         berhasil, login pakai email lama gagal;
//   DOM Pengaturan (#/settings):
//     (13) panel GANTI EMAIL + GANTI PASSWORD tampil dengan semua input
//         dan tombolnya;
//     (14) ganti email lewat form di DOM: berhasil + email di panel akun
//         berubah.
//   Statis (modul terpisah, pecah app.js):
//     (15) /js/account-change.min.js tersaji (200) + index.html memuatnya
//         + berisi accountChangePanels + bindAccountChange.
// Jalankan: node test/account-change-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3565);
const DB_PATH = testDbPath('/tmp/parlementer-account-change.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.34';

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[account-change-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'account-change-dom-test-secret' },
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
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.34', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(); // pemain A (akun utama)
    const jarB = makeJar(); // pemain B (pemilik email lain)
    const jarAnon = makeJar(); // tanpa login
    let r = await api(jarA, '/api/auth/register', { email: 'akun-dom@test.local', password: 'lama12345', username: 'warga_akun_dom' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'lain-dom@test.local', password: 'lain12345', username: 'warga_lain_dom' });
    check('Register pemain B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);

    // ---- Ganti password: penolakan ----
    r = await api(jarAnon, '/api/auth/change-password', { current_password: 'lama12345', password: 'baru12345', password_confirm: 'baru12345' });
    check('Ganti password tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-password', { current_password: 'salah123', password: 'baru12345', password_confirm: 'baru12345' });
    check('Ganti password: password saat ini salah ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-password', { current_password: 'lama12345', password: 'pend', password_confirm: 'pend' });
    check('Ganti password: baru < 6 karakter ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-password', { current_password: 'lama12345', password: 'baru12345', password_confirm: 'beda12345' });
    check('Ganti password: konfirmasi tidak sama ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-password', { current_password: 'lama12345', password: 'lama12345', password_confirm: 'lama12345' });
    check('Ganti password: baru sama dengan lama ditolak 400', r.status === 400, `status=${r.status}`);

    // ---- Ganti password: berhasil ----
    // Sesi kedua pemain A (simulasi perangkat lain) — harus dicabut.
    const jarA2 = makeJar();
    r = await api(jarA2, '/api/auth/login', { email: 'akun-dom@test.local', password: 'lama12345' });
    check('Login sesi kedua pemain A berhasil (sebelum ganti)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-password', { current_password: 'lama12345', password: 'baru12345', password_confirm: 'baru12345' });
    check('Ganti password dengan password saat ini benar: 200', r.status === 200 && r.data.ok, `status=${r.status}`);
    const jarCheck = makeJar();
    r = await api(jarCheck, '/api/auth/login', { email: 'akun-dom@test.local', password: 'lama12345' });
    check('Login password LAMA setelah ganti ditolak (API)', r.status === 400, `status=${r.status}`);
    r = await api(jarCheck, '/api/auth/login', { email: 'akun-dom@test.local', password: 'baru12345' });
    check('Login password BARU setelah ganti berhasil (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA2, '/api/me', undefined, 'GET');
    check('Sesi perangkat lain dicabut setelah ganti password', r.status === 401, `status=${r.status}`);

    // ---- Ganti email: penolakan ----
    r = await api(jarAnon, '/api/auth/change-email', { email: 'baru-dom@test.local', current_password: 'baru12345' });
    check('Ganti email tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-email', { email: 'bukan-email', current_password: 'baru12345' });
    check('Ganti email: format tidak valid ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-email', { email: 'baru-dom@test.local', current_password: 'salah123' });
    check('Ganti email: password saat ini salah ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-email', { email: 'akun-dom@test.local', current_password: 'baru12345' });
    check('Ganti email: sama dengan saat ini ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/auth/change-email', { email: 'lain-dom@test.local', current_password: 'baru12345' });
    check('Ganti email: sudah dipakai akun lain ditolak 400', r.status === 400, `status=${r.status}`);

    // ---- Ganti email: berhasil ----
    r = await api(jarA, '/api/auth/change-email', { email: 'baru-dom@test.local', current_password: 'baru12345' });
    check('Ganti email berhasil: 200 + email baru', r.status === 200 && r.data.ok && r.data.email === 'baru-dom@test.local', `status=${r.status} email=${r.data.email}`);
    const jarCheck2 = makeJar();
    r = await api(jarCheck2, '/api/auth/login', { email: 'akun-dom@test.local', password: 'baru12345' });
    check('Login email LAMA setelah ganti ditolak (API)', r.status === 400, `status=${r.status}`);
    r = await api(jarCheck2, '/api/auth/login', { email: 'baru-dom@test.local', password: 'baru12345' });
    check('Login email BARU setelah ganti berhasil (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // ---- DOM: halaman Pengaturan ----
    // Modul terpisah (pecah app.js): pastikan tersaji + dimuat index.html.
    const indexHtml = await (await fetch(BASE + '/')).text();
    const acMin = await fetch(BASE + '/js/account-change.min.js');
    check('Statis: /js/account-change.min.js tersaji (200)', acMin.status === 200, `status=${acMin.status}`);
    check('Statis: index.html memuat account-change.min.js', indexHtml.includes('account-change.min.js'), 'script tag ada');
    const acSrc = await acMin.text();
    check('Statis: modul memuat accountChangePanels + bindAccountChange', acSrc.includes('accountChangePanels') && acSrc.includes('bindAccountChange'), 'fungsi ada di .min');
    // Pemain C terpisah: jarA sudah memakai jatah rate-limit ganti akun
    // (10 percobaan / 10 menit) di seksi API di atas.
    const jarC = makeJar();
    r = await api(jarC, '/api/auth/register', { email: 'dom-dom@test.local', password: 'dom12345', username: 'warga_dom_dom' });
    check('Register pemain C berhasil (untuk DOM)', r.status === 200 && r.data.ok, `status=${r.status}`);
    dom = await bootDom(BASE + '/#/settings', jarC);
    const { window } = dom;
    const doc = window.document;
    check('DOM Pengaturan: panel GANTI EMAIL tampil', !!doc.querySelector('#btn-change-email'));
    check('DOM Pengaturan: input email baru + password tampil', !!doc.querySelector('#set-email-new') && !!doc.querySelector('#set-email-pw'));
    check('DOM Pengaturan: panel GANTI PASSWORD tampil', !!doc.querySelector('#btn-change-password'));
    check('DOM Pengaturan: input password lama/baru/konfirmasi tampil', !!doc.querySelector('#set-pw-cur') && !!doc.querySelector('#set-pw-new') && !!doc.querySelector('#set-pw-confirm'));
    check('DOM Pengaturan: email saat ini tampil di panel akun', (doc.querySelector('#page')?.textContent || '').includes('dom-dom@test.local'));

    // Ganti email lewat form DOM.
    doc.querySelector('#set-email-new').value = 'ketiga-dom@test.local';
    doc.querySelector('#set-email-pw').value = 'dom12345';
    doc.querySelector('#btn-change-email').click();
    await sleep(2000);
    check('DOM: ganti email lewat form berhasil, email di panel berubah', (doc.querySelector('#page')?.textContent || '').includes('ketiga-dom@test.local'));
  } catch (e) {
    console.error('[account-change-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[account-change-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
