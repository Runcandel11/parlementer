// Parlementer — tes DOM crash pemain baru (hotfix v7.0.76, laporan bos 2 Des 2026 12:44 WIB).
// Pemain yang BARU DAFTAR crash saat game dimuat: modal "Cannot read
// properties of null (reading 'citizen')" + tombol COBA LAGI yang tidak
// pernah bisa memulihkan.
//
// Mekanisme yang dibuktikan di sini:
//   showApp() → refreshMe() → /api/me. Bila /api/me sempat gagal
//   (jaringan HP putus sesaat / server restart saat deploy), refreshMe
//   menelan error dan ME tetap null; route() lalu merender dashboard
//   yang membaca ME.citizen tanpa guard → TypeError → panel error.
//   COBA LAGI (data-retry) hanya memanggil route() lagi dengan ME yang
//   tetap null → crash yang sama, selamanya (sampai reload penuh).
//
// Perilaku benar setelah perbaikan:
//   route() tidak pernah merender halaman dengan ME null — ia memuat
//   ulang data warga dulu; bila masih gagal, tampilkan panel error yang
//   tombol COBA LAGI-nya benar-benar memuat ulang data (bukan crash lagi).
//
// Varian yang diuji:
//   R1: daftar normal via FORM UI → dashboard termuat (baseline).
//   R2: daftar via FORM UI dengan /api/me DIBLOKIR sementara (simulasi
//       koneksi putus / restart server saat deploy): muncul panel error
//       (bukan crash mentah "citizen"); setelah /api/me pulih, klik
//       COBA LAGI → dashboard termuat (sebelum perbaikan: crash lagi).
//   R3: boot tanpa sesi → halaman auth tampil, tanpa crash.
// Jalankan: scripts/test-lane.sh node test/newplayer-boot-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3563);
const DB_PATH = testDbPath('/tmp/parlementer-newplayer-boot-dom.db');
const EXPECTED_VERSION = '7.0.80';
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 8000, stepMs = 200) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try { if (fn()) return true; } catch { /* belum siap */ }
    if (Date.now() >= until) return false;
    await sleep(stepMs);
  }
}
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar() {
  let cookie = '';
  // blockMe: bila true, /api/me dilempar seperti koneksi putus
  // (simulasi restart server saat deploy / jaringan HP putus sesaat).
  // HANYA /api/me yang diblokir — /api/auth/me dan registrasi tetap jalan.
  const state = { blockMe: false };
  const jar = async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const pathname = new URL(full, BASE).pathname;
    if (state.blockMe && pathname === '/api/me') throw new TypeError('fetch failed');
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
  jar.state = state;
  jar.clearCookie = () => { cookie = ''; };
  return jar;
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
      window.confirm = () => true;
      // Percepat habisnya retry /api/me di tes (asli: timeout 10 dtk,
      // jeda 1 dtk + 3 dtk) supaya kegagalan sementara teramati cepat.
      // Timeout 2 dtk (bukan 300 ms): hash bcrypt pertama di server
      // dingin butuh >300 ms sehingga registrasi pertama sempat timeout
      // di klien padahal server berhasil membuat akunnya. Blokir /api/me
      // di tes ini melempar langsung (tanpa menunggu timeout), jadi
      // habisnya retry tetap cepat.
      window.__API_TIMEOUT_MS__ = 2000;
      window.__API_RETRY_DELAYS_MS__ = [50, 100];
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
  await sleep(1500);
  return dom;
}

async function registerViaUi(dom, email, username) {
  const { window } = dom;
  const document = window.document;
  document.querySelector('#tab-register')?.click();
  await sleep(400);
  document.querySelector('#form-register input[name="email"]').value = email;
  document.querySelector('#form-register input[name="password"]').value = 'rahasia123';
  document.querySelector('#form-register input[name="username"]').value = username;
  document.querySelector('#form-register').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[newplayer-boot-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'newplayer-boot-dom-test-secret' },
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
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- R1: daftar normal via FORM UI → dashboard termuat ---
    const jar1 = makeJar();
    dom = await bootDom(BASE + '/#/', jar1);
    let window = dom.window;
    let document = window.document;
    let txt = () => document.querySelector('#page')?.textContent || '';
    // Form DAFTAR tersembunyi sampai tab REGISTER diklik (tab LOGIN aktif awal).
    document.querySelector('#tab-register')?.click();
    await waitFor(() => { const f = document.querySelector('#form-register'); return !!f && !f.hidden; }, 8000);
    check('R1: form DAFTAR tampil di landing', !!document.querySelector('#form-register') && !document.querySelector('#form-register').hidden);
    await registerViaUi(dom, 'baru1@test.local', 'pemain_baru1');
    await waitFor(() => txt().includes('DASHBOARD') || txt().includes('Gagal memuat halaman'), 10000);
    check('R1: masuk aplikasi setelah daftar', document.querySelector('#auth-view')?.hidden === true && document.querySelector('#app')?.hidden === false);
    check('R1: dashboard termuat (bukan panel error)', txt().includes('DASHBOARD') && !txt().includes('Gagal memuat halaman'), txt().slice(0, 160).replace(/\s+/g, ' '));
    check('R1: tidak ada crash "citizen"', !txt().includes("reading 'citizen'"));
    dom.window.close();
    dom = null;

    // --- R2: /api/me diblokir saat daftar → panel error, lalu pulih via COBA LAGI ---
    const jar2 = makeJar();
    jar2.state.blockMe = true;
    dom = await bootDom(BASE + '/#/', jar2);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    document.querySelector('#tab-register')?.click();
    await waitFor(() => { const f = document.querySelector('#form-register'); return !!f && !f.hidden; }, 8000);
    await registerViaUi(dom, 'baru2@test.local', 'pemain_baru2');
    await waitFor(() => txt().includes('Gagal memuat halaman'), 10000);
    check('R2: masuk aplikasi setelah daftar (meski /api/me gagal)', document.querySelector('#auth-view')?.hidden === true && document.querySelector('#app')?.hidden === false);
    check('R2: panel error tampil (bukan halaman kosong)', txt().includes('Gagal memuat halaman'), txt().slice(0, 160).replace(/\s+/g, ' '));
    check('R2: TIDAK ada crash mentah "reading \'citizen\'"', !txt().includes("reading 'citizen'"), txt().slice(0, 160).replace(/\s+/g, ' '));
    // /api/me pulih, lalu COBA LAGI harus benar-benar memulihkan.
    // (Tunggu HANYA 'DASHBOARD': panel error lama masih memuat frasa
    // 'Gagal memuat halaman', jadi polling "atau" akan langsung lolos
    // palsu sebelum dashboard sempat termuat.)
    jar2.state.blockMe = false;
    document.querySelector('[data-retry]')?.click();
    await waitFor(() => txt().includes('DASHBOARD'), 10000);
    check('R2: COBA LAGI memulihkan dashboard setelah /api/me pulih', txt().includes('DASHBOARD') && !txt().includes('Gagal memuat halaman'), txt().slice(0, 160).replace(/\s+/g, ' '));
    check('R2: tidak ada crash "citizen" setelah pulih', !txt().includes("reading 'citizen'"));
    dom.window.close();
    dom = null;

    // --- R3: boot tanpa sesi → halaman auth, tanpa crash ---
    const jar3 = makeJar();
    dom = await bootDom(BASE + '/#/', jar3);
    window = dom.window;
    document = window.document;
    check('R3: tanpa sesi, halaman auth tampil (bukan crash)', document.querySelector('#auth-view')?.hidden === false);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('R3: tidak ada crash "citizen" saat boot tanpa sesi', !txt().includes("reading 'citizen'"));
    dom.window.close();
    dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[newplayer-boot-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[newplayer-boot-dom] ERROR:', e); process.exit(1); });
