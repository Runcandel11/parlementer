// Parlementer — tes DOM RS Lapangan menaikkan regen +10% v6.0.32
// (jsdom + server sungguhan). Membuktikan di UI (bukan cuma API):
//   (1) /api/me mengirim regenPerMin: 2 tanpa RS, 2,2 dengan RS aktif.
//   (2) Popover 'REGENERASI ENERGI' DINAMIS: '+2 / mnt' tanpa RS,
//       '+2,2 / mnt' + baris 'RS Lapangan (+10%) +0,2 / mnt' dengan RS.
//   (3) Regen lewat API: 10 menit → +20 tanpa RS, +22 dengan RS; pecahan
//       0,2/menit terakumulasi (baca 1 menit dua kali: 52 lalu 54).
//   (4) Deskripsi RS di /api/convoy menyebut 2,2/mnt; panduan kerja-10/
//       kerja-11/travel-10 sesuai mekanik baru; jumlah entri tetap 219.
//   (5) RS kedaluwarsa / bangunan konvoi lain → kembali 2,0.
// Jalankan: node test/rs-regen-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3500);
const DB_PATH = testDbPath('/tmp/parlementer-rs-regen-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.38';
const EXPECTED_ENTRIES = 256;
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

// Manipulasi DB langsung (pola yang sama seperti test/e2e.js): atur energi /
// konvoi supaya regen bisa diuji tanpa menunggu menit sungguhan.
function dbRun(fn) {
  const db = new DatabaseSync(DB_PATH);
  try { return fn(db); } finally { db.close(); }
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[rs-regen-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'rs-regen-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'rs-regen-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.38', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarP = makeJar();
    let r = await api(jarP, '/api/auth/register', { email: 'rsdom@test.local', password: 'rahasia123', username: 'warga_rsdom' });
    check('Daftar pemain rsdom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me0 = (await api(jarP, '/api/me', undefined, 'GET')).data;
    const pCitizenId = me0.citizen.id;
    check('/api/me tanpa RS: regenPerMin 2', me0.citizen.regenPerMin === 2, `regenPerMin=${me0.citizen.regenPerMin}`);
    check('/api/me tanpa RS: energyCap 100', me0.citizen.energyCap === 100, `cap=${me0.citizen.energyCap}`);

    // Deskripsi RS di /api/convoy menyebut mekanik baru.
    r = await api(jarP, '/api/convoy', undefined, 'GET');
    const rsDesc = (r.data.buildings || []).find((b) => b.type === 'health')?.desc || '';
    check('GET /api/convoy: deskripsi RS menyebut 2,2/mnt + batas +10', rsDesc.includes('2,2/mnt') && rsDesc.includes('batas energi +10'), rsDesc);

    // Regen tanpa RS lewat API: 10 menit → +20.
    dbRun((db) => db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = 0 WHERE id = ?').run(50, Date.now() - 10 * 60000, pCitizenId));
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('Tanpa RS (API): 50 + 10 mnt × 2,0 = 70', r.data.citizen.energy === 70, `energi=${r.data.citizen.energy}`);

    // --- Popover tanpa RS: '+2 / mnt', tanpa jejak 2,2 ---
    dom = await bootDom(BASE + '/#/dashboard', jarP);
    let { window } = dom;
    let { document } = window;
    check('Pemain login: #app tampil', document.querySelector('#app')?.hidden === false);
    document.querySelector('[data-popover="energy"]').click();
    await sleep(100);
    let pop = document.querySelector('.popover-card');
    check('Popover tanpa RS: judul +2 / mnt', !!pop && pop.textContent.includes('+2 / mnt'), pop?.textContent.slice(0, 60) || '');
    check('Popover tanpa RS: tidak ada 2,2 / baris RS', !!pop && !pop.textContent.includes('2,2') && !pop.textContent.includes('RS Lapangan (+10%)'));
    check('Popover tanpa RS: catatan +2/menit', !!pop && pop.textContent.includes('Pulih otomatis +2/menit'));
    document.querySelector('#popover-backdrop').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await sleep(100);
    check('Popover tertutup lewat klik backdrop', !document.querySelector('.popover-card'));

    // --- Aktifkan RS Lapangan (konvoi langsung di DB) ---
    dbRun((db) => db.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)').run(pCitizenId, 1, 'health', 1, Date.now() + 7 * 86400000, Date.now()));
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('/api/me dengan RS: regenPerMin 2,2', r.data.citizen.regenPerMin === 2.2, `regenPerMin=${r.data.citizen.regenPerMin}`);
    check('/api/me dengan RS: energyCap 110', r.data.citizen.energyCap === 110, `cap=${r.data.citizen.energyCap}`);

    // Regen dengan RS lewat API: 10 menit → +22.
    dbRun((db) => db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = 0 WHERE id = ?').run(50, Date.now() - 10 * 60000, pCitizenId));
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('Dengan RS (API): 50 + 10 mnt × 2,2 = 72', r.data.citizen.energy === 72, `energi=${r.data.citizen.energy}`);

    // Pecahan terakumulasi: baca 1 menit dua kali → 52 lalu 54 (bukan 52, 52).
    dbRun((db) => db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = 0 WHERE id = ?').run(50, Date.now() - 60000, pCitizenId));
    r = await api(jarP, '/api/me', undefined, 'GET');
    const e1 = r.data.citizen.energy;
    const f1 = dbRun((db) => Number(db.prepare('SELECT energy_frac_milli FROM citizens WHERE id = ?').get(pCitizenId)?.energy_frac_milli || 0));
    check('Fraksi RS: baca 1 mnt pertama = 52, sisa 200 mili', e1 === 52 && f1 === 200, `energi=${e1} frac=${f1}`);
    dbRun((db) => db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(e1, Date.now() - 60000, pCitizenId));
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('Fraksi RS: baca 1 mnt kedua = 54 (0,2 terakumulasi)', r.data.citizen.energy === 54, `energi=${r.data.citizen.energy}`);

    // --- Popover dengan RS: '+2,2 / mnt' + baris RS ---
    dom.window.close();
    dom = await bootDom(BASE + '/#/dashboard', jarP);
    ({ window } = dom);
    ({ document } = window);
    document.querySelector('[data-popover="energy"]').click();
    await sleep(100);
    pop = document.querySelector('.popover-card');
    check('Popover dengan RS: judul +2,2 / mnt', !!pop && pop.textContent.includes('+2,2 / mnt'), pop?.textContent.slice(0, 60) || '');
    check('Popover dengan RS: baris RS Lapangan (+10%) +0,2 / mnt', !!pop && pop.textContent.includes('RS Lapangan (+10%)') && pop.textContent.includes('+0,2 / mnt'));
    check('Popover dengan RS: catatan +2,2/menit', !!pop && pop.textContent.includes('Pulih otomatis +2,2/menit'));
    check('Popover dengan RS: Energi maksimum 110', !!pop && pop.textContent.includes('110'));

    // Tutorial menyebut RS 2,2.
    const tutEnergi = window.eval('TUTORIAL_STEPS.find((s) => s.title.includes("Energi"))?.text || ""');
    check('Tutorial energi menyebut RS 2,2', tutEnergi.includes('2,2') && tutEnergi.includes('Rumah Sakit Lapangan'), tutEnergi.slice(0, 80));

    // Panduan: jumlah tetap 219 + isi kerja-10/kerja-11/travel-10 baru.
    await goto(dom, '#/book');
    check('GUIDE_DATA termuat (256 entri)', window.eval('typeof GUIDE_DATA') === 'object' && window.eval('GUIDE_DATA.length') === EXPECTED_ENTRIES, `len=${window.eval('GUIDE_DATA.length')}`);
    const k10 = window.eval('GUIDE_DATA.find((e) => e.id === "kerja-10")?.body || ""');
    check('Panduan kerja-10: RS menaikkan jadi 2,2/menit', k10.includes('2,2/menit') && k10.includes('Rumah Sakit Lapangan'));
    const k11 = window.eval('GUIDE_DATA.find((e) => e.id === "kerja-11")?.body || ""');
    check('Panduan kerja-11: tick harian pulih PENUH; RS tidak tambah harian', k11.includes('sampai PENUH') && k11.includes('TIDAK menambah pemulihan harian'));
    const t10 = window.eval('GUIDE_DATA.find((e) => e.id === "travel-10")?.body || ""');
    check('Panduan travel-10: +10 batas & +10% regen 2,2/menit', t10.includes('2,2/menit') && t10.includes('batas energimu +10'));

    // --- RS kedaluwarsa → kembali 2,0 ---
    dbRun((db) => db.prepare("UPDATE convoys SET expires_at = ? WHERE citizen_id = ? AND building = 'health'").run(Date.now() - 1000, pCitizenId));
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('/api/me RS kedaluwarsa: regenPerMin 2', r.data.citizen.regenPerMin === 2, `regenPerMin=${r.data.citizen.regenPerMin}`);
    dbRun((db) => db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = 0 WHERE id = ?').run(50, Date.now() - 10 * 60000, pCitizenId));
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('RS kedaluwarsa (API): 50 + 10 mnt × 2,0 = 70', r.data.citizen.energy === 70, `energi=${r.data.citizen.energy}`);
    dbRun((db) => db.prepare("DELETE FROM convoys WHERE citizen_id = ? AND building = 'health'").run(pCitizenId));

    // --- Bangunan konvoi lain tidak mengubah regen ---
    for (const b of ['education', 'industry', 'military']) {
      dbRun((db) => db.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)').run(pCitizenId, 1, b, 1, Date.now() + 7 * 86400000, Date.now()));
      dbRun((db) => db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = 0 WHERE id = ?').run(50, Date.now() - 10 * 60000, pCitizenId));
      r = await api(jarP, '/api/me', undefined, 'GET');
      check(`Konvoi ${b}: regen tetap 2,0 (50 + 10 mnt = 70)`, r.data.citizen.energy === 70 && r.data.citizen.regenPerMin === 2, `energi=${r.data.citizen.energy} regenPerMin=${r.data.citizen.regenPerMin}`);
      dbRun((db) => db.prepare('DELETE FROM convoys WHERE citizen_id = ? AND building = ?').run(pCitizenId, b));
    }
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[rs-regen-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[rs-regen-dom] ERROR:', e); process.exit(1); });
