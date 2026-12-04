// Parlementer — cek migrasi tabel shop_purchases (katalog shop, skema 71 → 72, v8.0.10).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-shop-migrate.db node test/migrate-shop-check.mjs
// Pelajaran bug #101 (4 Des 2026): PR yang menambah kolom/tabel DB WAJIB menaikkan
// SCHEMA_VERSION — kalau tidak, DB live yang sudah di versi kini mengambil jalur
// cepat initDb dan migrasi tidak pernah jalan. Tes DB segar tidak menangkap ini
// (jalur lambat selalu jalan). Tes ini mensimulasikan DB live lama (skema 71,
// tabel shop_purchases belum ada) lalu initDb ulang:
//   1. DB segar → skema 72, tabel shop_purchases ada.
//   2. DROP TABLE shop_purchases + penanda skema 71 → initDb ulang → skema 72,
//      tabel ada lagi (inilah yang gagal bila SCHEMA_VERSION lupa dinaikkan:
//      initDb jalur cepat melewatkan migrasi, tabel tetap tidak ada, lalu
//      POST /api/shop/fulfill gagal untuk SEMUA pemenuhan top-up).
//   3. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function hasShopPurchases() {
  const rows = await sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shop_purchases'");
  return rows.length > 0;
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 72', ver0?.value === '72', `value=${ver0?.value}`);
  check('DB segar: tabel shop_purchases ada', await hasShopPurchases());

  // ---------- 2. Simulasi DB live v8.0.9 (skema 71, tabel belum ada) ----------
  await run('DROP TABLE shop_purchases');
  await run("UPDATE db_meta SET value = '71' WHERE key = 'schema_version'");
  check('Simulasi: tabel shop_purchases sudah dihapus', !(await hasShopPurchases()));
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 71', verSim?.value === '71', `value=${verSim?.value}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 72', ver1?.value === '72', `value=${ver1?.value}`);
  check('Setelah initDb: tabel shop_purchases ADA (migrasi jalan di DB lama)', await hasShopPurchases());

  // ---------- 3. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 72', ver2?.value === '72', `value=${ver2?.value}`);
  check('Idempotent: tabel shop_purchases tetap ada', await hasShopPurchases());
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-shop-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
