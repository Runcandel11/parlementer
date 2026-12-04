// Parlementer — cek migrasi unit militer 'navy' / Armada Laut (audit kegunaan, v7.0.84).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-navy-migrate.db node test/migrate-navy-check.mjs
// Menguji migrateNavyUnit (src/db.js) persis seperti yang dijalankan initDb saat
// boot pada DB LIVE lama (skema 69, CHECK unit_type hanya infantry/drone/heavy):
//   1. DB segar → skema 70, CHECK sudah mengizinkan 'navy'.
//   2. DB disimulasikan mundur ke skema 69 (tabel military_units dibuat ulang
//      dengan CHECK lama + 1 baris infanteri lama + penanda skema 69) → initDb
//      ulang → skema 70, baris lama UTUH, 'navy' bisa di-insert, dan
//      'infantry'/'drone'/'heavy' tetap diizinkan; CHECK lama yang menolak
//      'navy' benar-benar hilang.
//   3. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const now = Date.now();
async function mkCitizen(n) {
  const u = await run('INSERT INTO users (email, username, pass_hash, created_at) VALUES (?,?,?,?) RETURNING id', [`navy-${n}@test.local`, `navy_${n}`, 'x', now]);
  const c = await run('INSERT INTO citizens (user_id, usd, home_region_id, region_id, created_at) VALUES (?,?,?,?,?) RETURNING id', [u.id, 500, 1, 1, now]);
  return c.id;
}
async function unitTypes() {
  const rows = await sql("SELECT DISTINCT unit_type AS t FROM military_units ORDER BY unit_type");
  return rows.map((r) => r.t);
}
async function tryInsert(type, citizenId = 1) {
  try {
    await run('INSERT INTO military_units (citizen_id, unit_type, qty, created_at) VALUES (?,?,?,?)', [citizenId, type, 1, now]);
    return true;
  } catch { return false; }
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 73', ver0?.value === '73', `value=${ver0?.value}`);
  const ddl0 = await one("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'military_units'");
  check('DB segar: CHECK military_units memuat navy', /'navy'/.test(ddl0?.sql || ''), ddl0?.sql || '');
  const c1 = await mkCitizen(1); const c2 = await mkCitizen(2); const c3 = await mkCitizen(3); const c4 = await mkCitizen(4);
  check('DB segar: insert navy berhasil', await tryInsert('navy', c1));
  check('DB segar: insert infantry/drone/heavy tetap berhasil',
    (await tryInsert('infantry', c2)) && (await tryInsert('drone', c3)) && (await tryInsert('heavy', c4)));
  await run('DELETE FROM military_units');

  // ---------- 2. Simulasi DB live lama (skema 69) ----------
  await run('DROP TABLE military_units');
  await run(`CREATE TABLE military_units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    citizen_id INTEGER NOT NULL REFERENCES citizens(id),
    unit_type TEXT NOT NULL CHECK (unit_type IN ('infantry','drone','heavy')),
    qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
    created_at BIGINT NOT NULL,
    UNIQUE(citizen_id, unit_type)
  )`);
  const c5 = await mkCitizen(5); const c6 = await mkCitizen(6); const c7 = await mkCitizen(7); const c8 = await mkCitizen(8); const c9 = await mkCitizen(9);
  await run('INSERT INTO military_units (id, citizen_id, unit_type, qty, created_at) VALUES (?,?,?,?,?)', [77, c5, 'infantry', 5, now]);
  await run("UPDATE db_meta SET value = '69' WHERE key = 'schema_version'");
  check('Simulasi: insert navy DITOLAK CHECK lama', !(await tryInsert('navy', c6)));
  const before = await one('SELECT qty FROM military_units WHERE id = 77');
  check('Simulasi: baris infanteri lama ada sebelum migrasi', before?.qty === 5, `qty=${before?.qty}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 73', ver1?.value === '73', `value=${ver1?.value}`);
  const ddl1 = await one("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'military_units'");
  check('Setelah initDb: CHECK baru memuat navy', /'navy'/.test(ddl1?.sql || ''), ddl1?.sql || '');
  const after = await one('SELECT * FROM military_units WHERE id = 77');
  check('Setelah initDb: baris infanteri lama UTUH (id/qty)', after?.qty === 5 && after?.unit_type === 'infantry' && after?.citizen_id === c5, JSON.stringify(after));
  check('Setelah initDb: insert navy berhasil', await tryInsert('navy', c6));
  check('Setelah initDb: insert drone/heavy tetap berhasil',
    (await tryInsert('drone', c7)) && (await tryInsert('heavy', c8)));
  check('Setelah initDb: 4 jenis unit tercatat', JSON.stringify(await unitTypes()) === JSON.stringify(['drone', 'heavy', 'infantry', 'navy']), (await unitTypes()).join(','));

  // ---------- 3. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 73', ver2?.value === '73', `value=${ver2?.value}`);
  const after2 = await one('SELECT qty FROM military_units WHERE id = 77');
  check('Idempotent: baris lama tetap utuh setelah initDb ke-3', after2?.qty === 5, `qty=${after2?.qty}`);
  check('Idempotent: navy masih bisa di-insert', await tryInsert('navy', c9));
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-navy-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
