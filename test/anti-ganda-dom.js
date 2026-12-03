// Parlementer — tes DOM deteksi akun ganda (v7.0.75, 1 orang 1 akun).
// Membuktikan di UI + API (jsdom + server sungguhan):
//   (1) Registrasi kedua dari IP publik sama → ditolak 403 "1 orang 1 akun".
//   (2) Registrasi kedua dari device sama (IP beda) → ditolak 403.
//   (3) Login akun lama dari IP/device akun lain → login TETAP berhasil +
//       flag tercatat untuk ditinjau admin.
//   (4) IP/device di-allowlist admin → registrasi berhasil.
//   (5) Panel Admin #/admin/duplicates: tab "Akun Ganda" + cluster + flag +
//       form allowlist tampil; klik "Tandai sah" memasukkan ke allowlist.
//   (6) Registrasi via FORM UI mengirim device id persisten (localStorage);
//       perangkat yang sama mendaftar akun kedua via UI → error di form.
// Jalankan: node test/anti-ganda-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3547);
const DB_PATH = testDbPath('/tmp/parlementer-anti-ganda-dom.db');
const EXPECTED_VERSION = '7.0.80';
const BASE = `http://127.0.0.1:${PORT}`;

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
async function api(jar, path, body, method, extraHeaders = {}) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn, seedDeviceId = null) {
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
      if (seedDeviceId) {
        try { window.localStorage.setItem('parlementer_device_id', seedDeviceId); } catch { /* abaikan */ }
      }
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

  console.log('[anti-ganda-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'anti-ganda-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'anti-ganda-dom-bootstrap' },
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
    check('API /api/world: versi 7.0.80', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const dbVer = new DatabaseSync(DB_PATH).prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 69 setelah migrasi', dbVer?.value === '69', `schema=${dbVer?.value}`);

    // --- (1)+(2) Registrasi ganda: IP sama & device sama ditolak ---
    const jar1 = makeJar();
    let r = await api(jar1, '/api/auth/register', { email: 'ganda1@test.local', password: 'rahasia123', username: 'ganda_satu', deviceId: 'dev-dom-aaaa1111', deviceFp: 'aabbccdd00112233' }, 'POST', { 'X-Forwarded-For': '203.0.113.41' });
    check('(a) Daftar ganda_satu (IP 203.0.113.41 + device) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const jar2 = makeJar();
    r = await api(jar2, '/api/auth/register', { email: 'ganda2@test.local', password: 'rahasia123', username: 'ganda_dua' }, 'POST', { 'X-Forwarded-For': '203.0.113.41' });
    check('(a) Daftar ganda_dua dari IP sama ditolak 403', r.status === 403 && (r.data.error || '').includes('1 orang 1 akun'), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jar2, '/api/auth/register', { email: 'ganda3@test.local', password: 'rahasia123', username: 'ganda_tiga', deviceId: 'dev-dom-aaaa1111', deviceFp: 'aabbccdd00112233' }, 'POST', { 'X-Forwarded-For': '203.0.113.42' });
    check('(b) Daftar ganda_tiga device sama (IP beda) ditolak 403', r.status === 403 && (r.data.error || '').includes('1 orang 1 akun'), `status=${r.status} ${r.data.error || ''}`);
    {
      const db = new DatabaseSync(DB_PATH);
      check('(a) ganda_dua tidak terbuat di DB', !db.prepare('SELECT id FROM users WHERE email = ?').get('ganda2@test.local'));
      check('(b) ganda_tiga tidak terbuat di DB', !db.prepare('SELECT id FROM users WHERE email = ?').get('ganda3@test.local'));
      db.close();
    }

    // --- (3) Login akun lama dari IP/device akun lain: tetap masuk + flag ---
    const jar4 = makeJar();
    r = await api(jar4, '/api/auth/register', { email: 'ganda4@test.local', password: 'rahasia123', username: 'ganda_empat' }, 'POST', { 'X-Forwarded-For': '203.0.113.43' });
    check('(c) Daftar ganda_empat (IP baru) berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar4, '/api/auth/login', { email: 'ganda4@test.local', password: 'rahasia123' }, 'POST', { 'X-Forwarded-For': '203.0.113.41' });
    check('(c) Login ganda_empat dari IP ganda_satu TETAP berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar4, '/api/auth/login', { email: 'ganda4@test.local', password: 'rahasia123', deviceId: 'dev-dom-aaaa1111', deviceFp: 'aabbccdd00112233' }, 'POST', { 'X-Forwarded-For': '203.0.113.44' });
    check('(c) Login ganda_empat dari device ganda_satu TETAP berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    {
      const db = new DatabaseSync(DB_PATH);
      const fIp = db.prepare("SELECT * FROM duplicate_flags WHERE kind = 'ip' AND key = '203.0.113.41' AND status = 'open'").all();
      const fDev = db.prepare("SELECT * FROM duplicate_flags WHERE kind = 'device' AND key = 'dev-dom-aaaa1111' AND status = 'open'").all();
      check('(c) Flag IP tercatat (open)', fIp.length === 1, `n=${fIp.length}`);
      check('(c) Flag device tercatat (open)', fDev.length === 1, `n=${fDev.length}`);
      db.close();
    }

    // --- Admin: baca duplicates + panel UI ---
    const jarA = makeJar();
    r = await api(jarA, '/api/auth/register', { email: 'admin-ganda@test.local', password: 'rahasia123', username: 'admin_ganda', admin_code: 'anti-ganda-dom-bootstrap' });
    check('Daftar admin_ganda via bootstrap code (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar1, '/api/admin/duplicates', undefined, 'GET');
    check('Non-admin ditolak dari /api/admin/duplicates (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/admin/duplicates', undefined, 'GET');
    check('Admin bisa baca /api/admin/duplicates (200)', r.status === 200, `status=${r.status}`);
    check('Cluster IP 203.0.113.41 ada (2 akun)', (r.data.ipClusters || []).some((c) => c.key === '203.0.113.41' && c.users.length === 2), JSON.stringify(r.data.ipClusters));
    check('Cluster device dev-dom-aaaa1111 ada (2 akun)', (r.data.deviceClusters || []).some((c) => c.key === 'dev-dom-aaaa1111' && c.users.length === 2), JSON.stringify(r.data.deviceClusters));
    check('2 flag open terlihat', (r.data.flags || []).filter((f) => f.status === 'open').length === 2, `n=${(r.data.flags || []).length}`);

    dom = await bootDom(BASE + '/#/admin', jarA);
    let { window } = dom;
    let document = window.document;
    let txt = () => document.querySelector('#page')?.textContent || '';
    check('Panel Admin: tab "Akun Ganda" tampil', txt().includes('Akun Ganda'), txt().slice(0, 200));
    dom.window.close();
    dom = await bootDom(BASE + '/#/admin/duplicates', jarA);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Akun Ganda: judul "CLUSTER IP / PERANGKAT" tampil', txt().includes('CLUSTER IP / PERANGKAT'));
    check('Akun Ganda: IP 203.0.113.41 tampil', txt().includes('203.0.113.41'));
    check('Akun Ganda: nama ganda_satu + ganda_empat tampil', txt().includes('ganda_satu') && txt().includes('ganda_empat'));
    check('Akun Ganda: "FLAG UNTUK DITINJAU" tampil', txt().includes('FLAG UNTUK DITINJAU'));
    check('Akun Ganda: form allowlist tampil', !!document.querySelector('#al-value') && !!document.querySelector('#al-add'));
    const allowBtn = document.querySelector('[data-allow="ip|203.0.113.41"]');
    check('Akun Ganda: tombol "Tandai sah" untuk flag IP tampil', !!allowBtn);
    allowBtn.click();
    await sleep(1500);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Akun Ganda: setelah "Tandai sah", IP masuk allowlist', txt().includes('DAFTAR IZIN') && txt().includes('203.0.113.41'));
    check('Akun Ganda: flag jadi "SAH"', txt().includes('SAH'));
    dom.window.close();
    dom = null;

    // --- (4) Allowlist: registrasi dari IP/device yang diizinkan berhasil ---
    r = await api(jarA, '/api/admin/duplicates', undefined, 'GET');
    const ipAllowed = (r.data.allowlist || []).some((a) => a.kind === 'ip' && a.value === '203.0.113.41');
    check('(d) Allowlist berisi IP 203.0.113.41 (dari klik UI)', ipAllowed);
    const jar5 = makeJar();
    r = await api(jar5, '/api/auth/register', { email: 'ganda5@test.local', password: 'rahasia123', username: 'ganda_lima' }, 'POST', { 'X-Forwarded-For': '203.0.113.41' });
    check('(d) Daftar ganda_lima dari IP allowlist berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, '/api/admin/duplicates/allowlist', { kind: 'device', value: 'dev-dom-aaaa1111', note: 'HP keluarga (tes)' });
    check('(d) Tambah allowlist device via API (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const jar6 = makeJar();
    r = await api(jar6, '/api/auth/register', { email: 'ganda6@test.local', password: 'rahasia123', username: 'ganda_enam', deviceId: 'dev-dom-aaaa1111', deviceFp: 'aabbccdd00112233' }, 'POST', { 'X-Forwarded-For': '203.0.113.45' });
    check('(d) Daftar ganda_enam dari device allowlist berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // --- (6) Registrasi via FORM UI mengirim device id persisten ---
    const jarU1 = makeJar();
    dom = await bootDom(BASE + '/#/', jarU1);
    window = dom.window;
    document = window.document;
    const form = document.querySelector('#form-register');
    document.querySelector('#tab-register')?.click();
    await sleep(500);
    check('UI: form DAFTAR tampil di landing', !!form && !form.hidden);
    document.querySelector('#form-register input[name="email"]').value = 'ui1@test.local';
    document.querySelector('#form-register input[name="password"]').value = 'rahasia123';
    document.querySelector('#form-register input[name="username"]').value = 'ui_satu';
    document.querySelector('#form-register').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(2000);
    check('UI: registrasi pertama berhasil (masuk aplikasi)', document.querySelector('#auth-view')?.hidden === true && document.querySelector('#app')?.hidden === false);
    const devId1 = window.localStorage.getItem('parlementer_device_id');
    check('UI: device id persisten tersimpan di localStorage', /^[A-Za-z0-9-]{8,64}$/.test(devId1 || ''), `id=${devId1}`);
    {
      const db = new DatabaseSync(DB_PATH);
      const row = db.prepare("SELECT device_id FROM account_devices ad JOIN users u ON u.id = ad.user_id WHERE u.username = ?").get('ui_satu');
      check('UI: device id akun ui_satu tercatat di server', row?.device_id === devId1, `server=${row?.device_id}`);
      db.close();
    }
    dom.window.close();
    // Perangkat yang sama mendaftar akun kedua via UI → ditolak di form.
    const jarU2 = makeJar();
    dom = await bootDom(BASE + '/#/', jarU2, devId1);
    window = dom.window;
    document = window.document;
    document.querySelector('#tab-register')?.click();
    await sleep(500);
    document.querySelector('#form-register input[name="email"]').value = 'ui2@test.local';
    document.querySelector('#form-register input[name="password"]').value = 'rahasia123';
    document.querySelector('#form-register input[name="username"]').value = 'ui_dua';
    document.querySelector('#form-register').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(2000);
    const errEl = document.querySelector('#register-error');
    check('UI: akun kedua dari device sama ditolak di form', !!errEl && !errEl.hidden && (errEl.textContent || '').includes('1 orang 1 akun'), `err=${errEl?.textContent || ''}`);
    check('UI: tetap di halaman auth (tidak masuk aplikasi)', document.querySelector('#auth-view')?.hidden === false);
    dom.window.close();
    dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[anti-ganda-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[anti-ganda-dom] ERROR:', e); process.exit(1); });
