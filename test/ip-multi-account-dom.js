// Parlementer — tes DOM Deteksi Multi-Akun dari 1 IP v6.0.34 (jsdom + server sungguhan).
// Membuktikan di API + UI:
//   (1) GET /api/admin/multi-accounts (adminOnly): 2 akun dari 1 IP publik
//       muncul sebagai 1 grup (IP + jumlah + nama/ID/level/terakhir aktif);
//       akun dengan IP unik tidak muncul; 2 akun dari IP loopback yang sama
//       (127.0.0.2) TIDAK muncul — IP loopback tidak dideteksi.
//   (2) Login dari IP baru memindahkan akun ke IP itu (grup lama hilang;
//       login kembali ke IP lama mengembalikan grup).
//   (3) Non-admin → 403; tab "🔍 Multi-Akun (IP)" ada di #/admin; halaman
//       #/admin/multi-accounts menampilkan grup + pencarian client-side
//       memfilter grup.
// Jalankan: node test/ip-multi-account-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3499;
const DB_PATH = '/tmp/parlementer-ip-multi-account-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.34';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body, method, extraHeaders) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function register(jar, email, username, ip, adminCode) {
  const body = { email, password: 'rahasia123', username };
  if (adminCode) body.admin_code = adminCode;
  return api(jar, '/api/auth/register', body, 'POST', ip ? { 'X-Forwarded-For': ip } : undefined);
}
async function login(jar, email, ip) {
  return api(jar, '/api/auth/login', { email, password: 'rahasia123' }, 'POST', ip ? { 'X-Forwarded-For': ip } : undefined);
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
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ip-multi-account-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ip-multi-account-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'ip-multi-account-dom-bootstrap' },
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
    check('API /api/world: versi 6.0.34', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarADM = makeJar();
    const jarA = makeJar();
    const jarB = makeJar();
    const jarC = makeJar();
    const jarD = makeJar();
    const jarE = makeJar();
    let r = await register(jarADM, 'admin@madom.local', 'ma_admin', undefined, 'ip-multi-account-dom-bootstrap');
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await register(jarA, 'a@madom.local', 'ma_a', '203.0.113.100');
    check('Daftar ma_a (IP 203.0.113.100)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await register(jarB, 'b@madom.local', 'ma_b', '203.0.113.100');
    check('Daftar ma_b (IP sama)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await register(jarC, 'c@madom.local', 'ma_c', '203.0.113.101');
    check('Daftar ma_c (IP lain)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await register(jarD, 'd@madom.local', 'ma_d', '127.0.0.2');
    check('Daftar ma_d (loopback 127.0.0.2)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await register(jarE, 'e@madom.local', 'ma_e', '127.0.0.2');
    check('Daftar ma_e (loopback sama)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // --- (1) API: grup hanya untuk IP publik yang dipakai 2+ akun ---
    r = await api(jarC, '/api/admin/multi-accounts', undefined, 'GET');
    check('Non-admin multi-accounts → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/multi-accounts', undefined, 'GET');
    check('Admin multi-accounts → 200', r.status === 200, `status=${r.status}`);
    const groups = r.data.groups || [];
    check('Tepat 1 grup (IP 203.0.113.100, 2 akun)', groups.length === 1 && groups[0].ip === '203.0.113.100' && groups[0].count === 2,
      `groups=${JSON.stringify(groups.map((g) => g.ip + ':' + g.count))}`);
    const names = (groups[0]?.accounts || []).map((a) => a.username);
    check('Grup berisi ma_a + ma_b (bukan ma_c/ma_d/ma_e)',
      names.includes('ma_a') && names.includes('ma_b') && !names.includes('ma_c') && !names.includes('ma_d') && !names.includes('ma_e'),
      `names=${names.join(',')}`);
    check('Akun membawa publicId + level + lastSeenAt',
      (groups[0]?.accounts || []).every((a) => /^PL-\d{6}$/.test(a.publicId || '') && typeof a.level === 'number' && 'lastSeenAt' in a));

    // --- (2) Login dari IP baru memindahkan akun ---
    r = await login(jarA, 'a@madom.local', '203.0.113.102');
    check('Login ma_a dari IP baru', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/multi-accounts', undefined, 'GET');
    check('Setelah pindah IP: tidak ada grup (ma_b sendirian di .100)', (r.data.groups || []).length === 0, `groups=${(r.data.groups || []).length}`);
    r = await login(jarA, 'a@madom.local', '203.0.113.100');
    check('Login ma_a kembali ke IP lama', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/multi-accounts', undefined, 'GET');
    check('Grup kembali muncul (ma_a + ma_b)', (r.data.groups || []).length === 1 && r.data.groups[0].count === 2, `groups=${(r.data.groups || []).length}`);

    // --- (3) UI: tab + halaman + pencarian ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    let { window } = dom;
    let { document } = window;
    await sleep(500);
    check('Panel admin: tab "Multi-Akun (IP)" ada', (document.querySelector('#page')?.textContent || '').includes('Multi-Akun (IP)'));
    await goto(dom, '#/admin/multi-accounts');
    await sleep(800);
    ({ window } = dom);
    ({ document } = window);
    const pageText = document.querySelector('#page')?.textContent || '';
    check('Halaman multi-akun: judul tampil', pageText.includes('MULTI-AKUN'));
    check('Halaman multi-akun: IP grup tampil', pageText.includes('203.0.113.100'));
    check('Halaman multi-akun: nama akun tampil', pageText.includes('ma_a') && pageText.includes('ma_b'));
    check('Halaman multi-akun: akun IP unik tidak tampil', !pageText.includes('ma_c'));
    check('Halaman multi-akun: kotak pencarian ada', !!document.querySelector('#ma-search'));
    const search = document.querySelector('#ma-search');
    const groupEl = document.querySelector('[data-ma-group]');
    check('Halaman multi-akun: grup ter-render', !!groupEl);
    if (search && groupEl) {
      search.value = 'zzz-tidak-ada';
      search.dispatchEvent(new window.Event('input', { bubbles: true }));
      await sleep(200);
      check('Pencarian: kata kunci tak cocok menyembunyikan grup', groupEl.style.display === 'none', `display=${groupEl.style.display}`);
      search.value = 'ma_b';
      search.dispatchEvent(new window.Event('input', { bubbles: true }));
      await sleep(200);
      check('Pencarian: nama anggota menampilkan grup lagi', groupEl.style.display === '', `display=${groupEl.style.display}`);
      search.value = '203.0.113.100';
      search.dispatchEvent(new window.Event('input', { bubbles: true }));
      await sleep(200);
      check('Pencarian: IP menampilkan grup', groupEl.style.display === '', `display=${groupEl.style.display}`);
    }
    dom.window.close(); dom = null;

    // --- (4) Non-admin tidak melihat data grup di UI ---
    dom = await bootDom(BASE + '/#/admin/multi-accounts', jarC);
    ({ window } = dom);
    ({ document } = window);
    await sleep(500);
    const nonAdminText = document.querySelector('#page')?.textContent || '';
    check('Non-admin #/admin/multi-accounts: IP grup tidak tampil', !nonAdminText.includes('203.0.113.100'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[ip-multi-account-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[ip-multi-account-dom] ERROR:', e); process.exit(1); });
