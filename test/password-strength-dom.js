// Parlementer — tes DOM keamanan form auth v8.0.21 (Lane 14, jsdom +
// server sungguhan). Membuktikan di UI + API:
//   (1) VERSI: /api/world melaporkan 8.0.21;
//   (2) Anti-enumerasi login (OWASP): email tak dikenal dan password salah
//       mengembalikan pesan generik yang SAMA ('Email atau kata sandi
//       salah.') — tidak membocorkan email mana yang punya akun;
//   (3) Meter kekuatan kata sandi di form daftar: tersembunyi saat kosong,
//       lalu Lemah/Sedang/Baik/Kuat sesuai panjang + ragam (pola NIST
//       SP 800-63B: panjang paling menentukan, tanpa aturan komposisi
//       wajib) + kata sandi umum selalu Lemah; bilah 25/50/75/100%;
//   (4) Meter TIDAK memblokir submit: daftar dengan kata sandi Lemah
//       (tapi ≥ 6 karakter dan BUKAN kata sandi umum) tetap berhasil;
//       kata sandi umum (mis. abc123) kini ditolak server 400 — dicek
//       juga di sini lewat UI (pesan 'terlalu umum' tampil di form);
//   (5) CSS yang disajikan memuat aturan .pw-meter + warna per tingkat +
//       blok prefers-reduced-motion;
//   (6) Halaman buat password baru (#/reset-password) ikut memakai meter
//       yang sama (modul public/js/password-meter.js — alur reset penuh
//       sudah diuji test/password-reset-dom.js).
// Jalankan: flock /tmp/parl-test.lock node test/password-strength-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3504);
const DB_PATH = testDbPath('/tmp/parlementer-password-strength-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.58';
const GENERIC_LOGIN_ERROR = 'Email atau kata sandi salah.';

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

function typePw(window, input, value) {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[password-strength-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'password-strength-dom-test-secret' },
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

    // --- (2) Anti-enumerasi login (API) ---
    const unknown = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'tidak-ada@test.local', password: 'salah123' }) })).json();
    check('Login email tak dikenal: 400 + pesan generik', unknown.error === GENERIC_LOGIN_ERROR, `error=${unknown.error}`);

    // --- (5) CSS meter yang disajikan ---
    const css = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS memuat .pw-meter + .pw-meter-bar + .pw-meter-fill', css.includes('.pw-meter') && css.includes('.pw-meter-bar') && css.includes('.pw-meter-fill'));
    check('CSS memuat warna per tingkat (data-level 1/2/3)', css.includes('.pw-meter[data-level="1"]') && css.includes('.pw-meter[data-level="2"]') && css.includes('.pw-meter[data-level="3"]'));
    check('CSS mematikan transisi meter bila prefers-reduced-motion', /\.pw-meter-fill\s*\{[^}]*transition:\s*none/.test(css) || css.includes('prefers-reduced-motion: reduce') && css.includes('.pw-meter-fill { transition: none; }'));

    // --- (3) Meter di form daftar (jsdom, live) ---
    const dom = await bootDom(BASE + '/', makeJar());
    doms.push(dom);
    const { window } = dom;
    const { document } = window;
    document.querySelector('#landing-login')?.click();
    await sleep(300);
    document.querySelector('#tab-register')?.click();
    await sleep(200);
    const pwInput = document.querySelector('#form-register input[name="password"]');
    const meter = document.querySelector('#register-pw-meter');
    check('Meter daftar ada di DOM', !!meter);
    check('Meter punya aria-live="polite"', meter?.getAttribute('aria-live') === 'polite');
    check('Meter tersembunyi saat input kosong', meter?.hidden === true);
    const fill = () => meter?.querySelector('.pw-meter-fill');
    const text = () => meter?.querySelector('.pw-meter-text')?.textContent || '';

    typePw(window, pwInput, 'abc');
    check('Terlalu pendek: tampil + Lemah + sebut minimal 6', meter.hidden === false && meter.dataset.level === '0' && text().includes('Lemah') && text().includes('minimal 6 karakter'), text());
    check('Terlalu pendek: bilah 25%', fill()?.style.width === '25%');
    typePw(window, pwInput, 'password123');
    check('Kata sandi umum: Lemah + sebut terlalu umum', meter.dataset.level === '0' && text().includes('terlalu umum'), text());
    typePw(window, pwInput, 'rahasia123');
    check('10 karakter 2 ragam: Sedang + bilah 50%', meter.dataset.level === '1' && text().includes('Sedang') && fill()?.style.width === '50%', text());
    typePw(window, pwInput, 'Rahasia123!');
    check('11 karakter 4 ragam: Baik + bilah 75%', meter.dataset.level === '2' && text().includes('Baik') && fill()?.style.width === '75%', text());
    typePw(window, pwInput, 'kuda makan rumput hijau 2026!');
    check('29 karakter 3 ragam: Kuat + bilah 100%', meter.dataset.level === '3' && text().includes('Kuat') && fill()?.style.width === '100%', text());
    typePw(window, pwInput, '');
    check('Input dikosongkan: meter tersembunyi lagi', meter.hidden === true);

    // --- (4) Meter TIDAK memblokir submit (tapi server menolak kata sandi umum) ---
    document.querySelector('#form-register input[name="email"]').value = 'meter@test.local';
    document.querySelector('#form-register input[name="username"]').value = 'warga_meter';
    typePw(window, pwInput, 'aaaaaa'); // Lemah (6 karakter, 1 ragam) tapi BUKAN kata sandi umum — server lolos
    check('Prasyarat: meter menilai aaaaaa Lemah', meter.dataset.level === '0', text());
    submitForm(window, document.querySelector('#form-register'));
    await sleep(2500);
    check('Daftar dengan kata sandi Lemah tetap berhasil (aplikasi tampil)', document.querySelector('#app')?.hidden === false);
    check('Daftar dengan kata sandi Lemah: tanpa error', document.querySelector('#register-error')?.hidden === true);
    dom.window.close();

    // --- (4b) Kata sandi umum ditolak server — pesan tampil di form daftar ---
    const dom2 = await bootDom(BASE + '/', makeJar());
    doms.push(dom2);
    const doc2 = dom2.window.document;
    doc2.querySelector('#landing-login')?.click();
    await sleep(300);
    doc2.querySelector('#tab-register')?.click();
    await sleep(200);
    doc2.querySelector('#form-register input[name="email"]').value = 'meter-umum@test.local';
    doc2.querySelector('#form-register input[name="username"]').value = 'warga_meter_umum';
    const pwInput2 = doc2.querySelector('#form-register input[name="password"]');
    typePw(dom2.window, pwInput2, 'abc123');
    check('Prasyarat: meter menilai abc123 Lemah', doc2.querySelector('#register-pw-meter')?.dataset.level === '0');
    submitForm(dom2.window, doc2.querySelector('#form-register'));
    await sleep(2500);
    const regErr2 = doc2.querySelector('#register-error');
    check('Daftar abc123 ditolak: error tampil + sebut terlalu umum', regErr2?.hidden === false && (regErr2?.textContent || '').includes('terlalu umum'), regErr2?.textContent || '');
    check('Daftar abc123 ditolak: aplikasi TIDAK tampil', doc2.querySelector('#app')?.hidden !== false);
    dom2.window.close();

    // --- (2b) Password salah untuk akun yang ada: pesan generik yang SAMA ---
    const wrong = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'meter@test.local', password: 'salah123' }) })).json();
    check('Login password salah: pesan generik yang SAMA', wrong.error === GENERIC_LOGIN_ERROR, `error=${wrong.error}`);
    check('Dua pesan tidak membocorkan keberadaan akun', unknown.error === wrong.error);

    // --- (6) Halaman buat password baru ikut memakai meter ---
    const pmJs = await (await fetch(BASE + '/js/password-meter.js')).text();
    check('password-meter.js: helper passwordStrength + daftar umum tersedia', pmJs.includes('function passwordStrength') && pmJs.includes('COMMON_PASSWORDS'));
    check('password-meter.js: helper wirePasswordMeter tersedia', pmJs.includes('function wirePasswordMeter'));
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: route reset-password memuat meter #reset-pw-meter', appJs.includes('id="reset-pw-meter"') || appJs.includes("id=\\\"reset-pw-meter\\\""));
    check('app.js: reset-password memasang wirePasswordMeter', appJs.includes("wirePasswordMeter(") && appJs.includes("input[name=\"password\"]") && appJs.includes('#reset-pw-meter'));
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: memuat password-meter.min.js sebelum app.min.js', indexHtml.indexOf('password-meter.min.js') !== -1 && indexHtml.indexOf('password-meter.min.js') < indexHtml.indexOf('app.min.js'));
  } catch (e) {
    console.error('[password-strength-dom] ERROR:', e);
    failed++;
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
    await sleep(500);
  }

  console.log(`\n[password-strength-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
