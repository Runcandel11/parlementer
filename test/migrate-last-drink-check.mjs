// Parlementer — cek migrasi kolom citizens.last_drink_at (jeda minum 2 menit, v8.0.4 → v8.0.5).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-last-drink-migrate.db node test/migrate-last-drink-check.mjs
// Bug live 4 Des 2026 (laporan Vincent, #bug-reports 12:28 WIB): PR #23 menambah
// kolom last_drink_at lewat migrateV578CsColumns TAPI tidak menaikkan
// SCHEMA_VERSION (tetap 70) — DB live sudah 70, jadi initDb mengambil jalur
// cepat dan migrasi tidak pernah jalan; kolom tidak ada → POST
// /api/inventory/drink 500 ("terjadi kesalahan server") untuk SEMUA pemain.
// Tes DB segar tidak menangkap ini (jalur lambat selalu jalan). Tes ini
// mensimulasikan DB live lama (skema 70, kolom belum ada) lalu initDb ulang:
//   1. DB segar → skema 71, kolom last_drink_at ada.
//   2. DROP COLUMN last_drink_at + penanda skema 70 → initDb ulang → skema 71,
//      kolom ada lagi (inilah yang gagal sebelum perbaikan: initDb jalur cepat
//      melewatkan migrasi, kolom tetap tidak ada).
//   3. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function hasLastDrinkAt() {
  const cols = await sql('PRAGMA table_info(citizens)');
  return cols.some((c) => c.name === 'last_drink_at');
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 71', ver0?.value === '71', `value=${ver0?.value}`);
  check('DB segar: kolom last_drink_at ada', await hasLastDrinkAt());

  // ---------- 2. Simulasi DB live v8.0.4 (skema 70, kolom belum ada) ----------
  await run('ALTER TABLE citizens DROP COLUMN last_drink_at');
  await run("UPDATE db_meta SET value = '70' WHERE key = 'schema_version'");
  check('Simulasi: kolom last_drink_at sudah dihapus', !(await hasLastDrinkAt()));
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 70', verSim?.value === '70', `value=${verSim?.value}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 71', ver1?.value === '71', `value=${ver1?.value}`);
  check('Setelah initDb: kolom last_drink_at ADA (migrasi jalan di DB lama)', await hasLastDrinkAt());

  // ---------- 3. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 71', ver2?.value === '71', `value=${ver2?.value}`);
  check('Idempotent: kolom last_drink_at tetap ada', await hasLastDrinkAt());
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-last-drink-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
