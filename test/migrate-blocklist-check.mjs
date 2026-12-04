// Parlementer — cek migrasi tabel admin_blocklist (bot defense bagian 2, skema 74 → 75).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-blocklist-migrate.db node test/migrate-blocklist-check.mjs
// Pelajaran bug #101 (4 Des 2026): PR yang menambah tabel DB WAJIB menaikkan
// SCHEMA_VERSION — kalau tidak, DB live yang sudah di versi kini mengambil jalur
// cepat initDb dan migrasi tidak pernah jalan. Tes DB segar tidak menangkap ini
// (jalur lambat selalu jalan). Tes ini mensimulasikan DB live lama (skema 74,
// tabel admin_blocklist belum ada) lalu initDb ulang:
//   1. DB segar → skema 75, tabel admin_blocklist ada, UNIQUE (kind, value)
//      menolak duplikat, dan satu entri bisa disisipkan + dibaca kembali.
//   2. DROP TABLE + penanda skema 74 → SEBELUM initDb ulang, query ke
//      admin_blocklist GAGAL (kontrol negatif: tabel memang belum ada —
//      inilah yang terjadi di live bila SCHEMA_VERSION lupa dinaikkan, lalu
//      endpoint blocklist 500 di setiap panggilan).
//   3. initDb ulang → skema 75, tabel ada lagi (migrasi jalan di DB lama).
//   4. Idempotent: initDb ulang lagi tidak mengubah apa-apa, entri tetap ada.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function hasBlocklistTable() {
  const rows = await sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'admin_blocklist'");
  return rows.length > 0;
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 75', ver0?.value === '75', `value=${ver0?.value}`);
  check('DB segar: tabel admin_blocklist ada', await hasBlocklistTable());
  const ins = await run(
    "INSERT INTO admin_blocklist (kind, value, note, created_by, created_at) VALUES (?,?,?,?,?) RETURNING id",
    ['ip', '203.0.113.99', 'farm bot', 1, Date.now()]);
  check('DB segar: entri blocklist bisa disisipkan', !!ins?.id, `id=${ins?.id}`);
  const back = await one('SELECT * FROM admin_blocklist WHERE kind = ? AND value = ?', ['ip', '203.0.113.99']);
  check('DB segar: entri blocklist bisa dibaca kembali', back?.note === 'farm bot', `note=${back?.note}`);
  let dupFailed = false;
  try {
    await run(
      "INSERT INTO admin_blocklist (kind, value, note, created_by, created_at) VALUES (?,?,?,?,?)",
      ['ip', '203.0.113.99', 'duplikat', 1, Date.now()]);
  } catch { dupFailed = true; }
  check('DB segar: UNIQUE (kind, value) menolak duplikat', dupFailed);

  // ---------- 2. Simulasi DB live skema 74 (tabel belum ada) ----------
  await run('DROP TABLE admin_blocklist');
  await run("UPDATE db_meta SET value = '74' WHERE key = 'schema_version'");
  check('Simulasi: tabel admin_blocklist sudah dihapus', !(await hasBlocklistTable()));
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 74', verSim?.value === '74', `value=${verSim?.value}`);
  let queryFailed = false;
  try {
    await one('SELECT * FROM admin_blocklist LIMIT 1');
  } catch { queryFailed = true; }
  check('Kontrol negatif: query admin_blocklist GAGAL sebelum migrasi (tabel belum ada)', queryFailed);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 75', ver1?.value === '75', `value=${ver1?.value}`);
  check('Setelah initDb: tabel admin_blocklist ADA (migrasi jalan di DB lama)', await hasBlocklistTable());
  const gone = await one('SELECT * FROM admin_blocklist WHERE kind = ? AND value = ?', ['ip', '203.0.113.99']);
  check('Setelah initDb: entri lama ikut terhapus bersama DROP TABLE (bukan bug)', !gone);

  // ---------- 3. Entri baru pasca-migrasi bertahan ----------
  const ins2 = await run(
    "INSERT INTO admin_blocklist (kind, value, note, created_by, created_at) VALUES (?,?,?,?,?) RETURNING id",
    ['email_domain', 'botfarm.test', 'domain bot', 1, Date.now()]);
  check('Pasca-migrasi: entri baru bisa disisipkan', !!ins2?.id, `id=${ins2?.id}`);

  // ---------- 4. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 75', ver2?.value === '75', `value=${ver2?.value}`);
  const kept = await one('SELECT * FROM admin_blocklist WHERE kind = ? AND value = ?', ['email_domain', 'botfarm.test']);
  check('Idempotent: entri pasca-migrasi tetap ada', kept?.note === 'domain bot', `note=${kept?.note}`);
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-blocklist-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
