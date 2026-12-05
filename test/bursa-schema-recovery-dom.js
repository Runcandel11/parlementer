// Parlementer — tes regresi HOTFIX Bursa v7.0.69 (server sungguhan + SQLite).
// Bug live v7.0.68: GET /api/shares 500 "Gagal memuat bursa." untuk SEMUA pemain.
// Akar: bank v7.0.67 menaikkan SCHEMA_VERSION ke 64 dan live sudah menyimpan 64;
// saham v7.0.68 MEMPERTAHANKAN 64, sehingga initDb() mengambil jalur cepat
// (db.js:1624 — versi tersimpan == SCHEMA_VERSION → return tanpa schema())
// dan CREATE TABLE company_shares/share_holdings/share_orders/share_dividends
// — yang HANYA ada di schema(), bukan di migrasi mana pun — tidak pernah jalan
// di live. DB tes selalu baru (jalur lambat) sehingga tes lama tidak menangkap.
// Perbaikan: SCHEMA_VERSION 64 → 65, VERSION 7.0.68 → 7.0.69.
// Membuktikan (simulasi kondisi live):
//   (1) DB segar: bursa jalan (200), 4 tabel saham ada, skema 65.
//   (2) DROP 4 tabel saham + kembalikan penanda skema ke 64 (= keadaan live
//       pra-hotfix; kolom citizens.share_code TETAP ada — migrasi itu sudah
//       ada di master sejak sebelum merge saham) → boot ulang kode ini.
//   (3) Sesudah boot ulang: 4 tabel saham ADA LAGI, penanda skema = 66,
//       GET /api/shares 200, /api/world versi 7.0.71.
// Tes ini GAGAL di kode lama (skema 64: boot ulang jalur cepat → tabel tetap
// tidak ada → GET /api/shares 500) dan HIJAU di kode perbaikan.
// Jalankan: node test/bursa-schema-recovery-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3541);
const DB_PATH = testDbPath('/tmp/parlementer-bursa-schema-recovery-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.49';
const SHARE_TABLES = ['company_shares', 'share_holdings', 'share_orders', 'share_dividends'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar() {
  let cookie = '';
  return async (url, body) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
}

function dbState() {
  const db = new DatabaseSync(DB_PATH);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('company_shares','share_holdings','share_orders','share_dividends')").all().map((r) => r.name);
  const ver = db.prepare("SELECT value FROM db_meta WHERE key='schema_version'").get()?.value;
  const hasShareCode = db.prepare('PRAGMA table_info(citizens)').all().some((c) => c.name === 'share_code');
  db.close();
  return { tables, ver, hasShareCode };
}

function bootServer() {
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bursa-recovery-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return server;
}
async function waitUp() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/api/world'); if (r.ok) return true; } catch {}
    await sleep(300);
  }
  return false;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  let server = null;
  const stop = () => { try { if (server) server.kill('SIGTERM'); } catch {} };
  try {
    // --- (1) DB segar: bursa jalan, skema 66 ---
    console.log('[bursa-schema-recovery-dom] Boot 1 — DB segar ...');
    server = bootServer();
    check('Boot 1: server menyala', await waitUp());
    const jar = makeJar();
    let r = await jar('/api/auth/register', { email: 'bursaFix@test.local', password: 'rahasia123', username: 'bursa_fix' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await jar('/api/shares');
    check('(1) GET /api/shares 200 di DB segar', r.status === 200 && r.data.ok === true, `status=${r.status}`);
    let st = dbState();
    check('(1) 4 tabel saham ada di DB segar', SHARE_TABLES.every((t) => st.tables.includes(t)), `tabel=${st.tables.join(',')}`);
    check('(1) Penanda skema = 75', st.ver === '75', `schema=${st.ver}`);
    const world1 = await (await fetch(BASE + '/api/world')).json();
    check('(1) /api/world versi 8.0.49', world1.version === EXPECTED_VERSION, `version=${world1.version}`);

    // --- (2) Simulasikan live pra-hotfix: DROP 4 tabel, penanda kembali 64 ---
    stop(); server = null;
    await sleep(800);
    {
      const db = new DatabaseSync(DB_PATH);
      db.exec('DROP TABLE IF EXISTS share_dividends; DROP TABLE IF EXISTS share_orders; DROP TABLE IF EXISTS share_holdings; DROP TABLE IF EXISTS company_shares;');
      db.prepare("UPDATE db_meta SET value = '64' WHERE key = 'schema_version'").run();
      db.close();
    }
    st = dbState();
    check('(2) Simulasi live: 4 tabel saham TIDAK ada', st.tables.length === 0, `tabel=${st.tables.join(',')}`);
    check('(2) Simulasi live: penanda skema = 64', st.ver === '64', `schema=${st.ver}`);
    check('(2) Simulasi live: citizens.share_code tetap ada (seperti live)', st.hasShareCode === true);

    // --- (3) Boot ulang kode perbaikan: jalur lambat harus memulihkan tabel ---
    console.log('[bursa-schema-recovery-dom] Boot 2 — simulasi boot live pasca-hotfix ...');
    server = bootServer();
    check('Boot 2: server menyala', await waitUp());
    st = dbState();
    check('(3) Sesudah boot ulang: 4 tabel saham ADA LAGI', SHARE_TABLES.every((t) => st.tables.includes(t)), `tabel=${st.tables.join(',')}`);
    check('(3) Sesudah boot ulang: penanda skema = 67', st.ver === '75', `schema=${st.ver}`);
    r = await jar('/api/shares');
    check('(3) GET /api/shares 200 sesudah pemulihan', r.status === 200 && r.data.ok === true, `status=${r.status} ${JSON.stringify(r.data || {}).slice(0, 80)}`);
    const world2 = await (await fetch(BASE + '/api/world')).json();
    check('(3) /api/world versi 8.0.49 sesudah pemulihan', world2.version === EXPECTED_VERSION, `version=${world2.version}`);
  } catch (e) {
    failed++;
    console.log('  ✗ ERROR: ' + (e?.stack || e));
  } finally {
    stop();
  }
  console.log(`\n[bursa-schema-recovery-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
