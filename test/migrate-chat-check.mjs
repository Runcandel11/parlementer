// Parlementer — cek migrasi kolom chat_verified_at (chat dulu sebelum main, skema 73 → 74, v8.0.12).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-chat-migrate.db node test/migrate-chat-check.mjs
// Pelajaran bug #101 (4 Des 2026): PR yang menambah kolom DB WAJIB menaikkan
// SCHEMA_VERSION — kalau tidak, DB live yang sudah di versi kini mengambil jalur
// cepat initDb dan migrasi tidak pernah jalan. Tes DB segar tidak menangkap ini
// (jalur lambat selalu jalan). Tes ini mensimulasikan DB live lama (skema 72,
// kolom chat_verified_at belum ada) lalu initDb ulang:
//   1. DB segar → skema 74, kolom chat_verified_at ada.
//   2. Warga lama disisipkan (chat_verified_at = 0) → DROP COLUMN + penanda
//      skema 72 → initDb ulang → skema 74, kolom ada lagi DAN warga lama
//      KEMBALI belum terdaftar (chat_verified_at = 0 — BUKAN created_at).
//      v8.0.12 mencabut grandfathering v8.0.11: rantai migrasi menjalankan
//      migrateChatVerified (backfill ke created_at) lalu migrateChatVerifiedAll
//      (reset kelompok backfill ke 0). Inilah yang gagal bila SCHEMA_VERSION
//      lupa dinaikkan: initDb jalur cepat melewatkan migrasi, kolom tetap
//      tidak ada, lalu penjaga chat pertama di src/app.js crash di setiap
//      mutasi (kolom tidak ada).
//   3. Warga yang dibuat SETELAH migrasi tetap 0 (belum terdaftar) —
//      dibuktikan dengan INSERT langsung tanpa kolom itu (cara register).
//   4. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function hasChatVerifiedCol() {
  const rows = await sql("SELECT name FROM pragma_table_info('citizens') WHERE name = 'chat_verified_at'");
  return rows.length > 0;
}

const OLD_CREATED = 1730000000000; // warga lama: dibuat jauh sebelum fitur ini

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 74', ver0?.value === '74', `value=${ver0?.value}`);
  check('DB segar: kolom citizens.chat_verified_at ada', await hasChatVerifiedCol());

  // ---------- 2. Simulasi DB live v8.0.11 (skema 72, kolom belum ada) ----------
  // Sisipkan warga lama SEBELUM kolom dihapus (meniru warga live yang sudah ada).
  const u = await run("INSERT INTO users (email, username, pass_hash, referral_code, premium_until, is_admin, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id",
    ['lama@test.local', 'warga_lama', 'x', 'LAMA0001', 0, 0, OLD_CREATED]);
  await run('INSERT INTO citizens (user_id, level, xp, energy, energy_updated_at, gold, usd, region_id, home_region_id, home_changed_at, credit_score, credit_updated_at, created_at, chat_verified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [u.id, 5, 100, 100, OLD_CREATED, 50, 100, 1, 1, 0, 100, OLD_CREATED, OLD_CREATED, 0]);
  await run('ALTER TABLE citizens DROP COLUMN chat_verified_at');
  await run("UPDATE db_meta SET value = '72' WHERE key = 'schema_version'");
  check('Simulasi: kolom chat_verified_at sudah dihapus', !(await hasChatVerifiedCol()));
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 72', verSim?.value === '72', `value=${verSim?.value}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 74', ver1?.value === '74', `value=${ver1?.value}`);
  check('Setelah initDb: kolom chat_verified_at ADA (migrasi jalan di DB lama)', await hasChatVerifiedCol());
  const old = await one('SELECT chat_verified_at, created_at FROM citizens WHERE user_id = ?', [u.id]);
  check('Reset v8.0.12: warga lama kembali belum terdaftar (chat_verified_at = 0, bukan created_at)',
    Number(old?.chat_verified_at) === 0 && Number(old?.created_at) === OLD_CREATED,
    `chat_verified_at=${old?.chat_verified_at} created_at=${old?.created_at}`);

  // ---------- 3. Warga baru setelah migrasi tetap belum terdaftar ----------
  const u2 = await run("INSERT INTO users (email, username, pass_hash, referral_code, premium_until, is_admin, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id",
    ['baru@test.local', 'warga_baru', 'x', 'BARU0001', 0, 0, Date.now()]);
  await run('INSERT INTO citizens (user_id, level, xp, energy, energy_updated_at, gold, usd, region_id, home_region_id, home_changed_at, credit_score, credit_updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [u2.id, 1, 0, 100, Date.now(), 50, 100, 1, 1, 0, 100, Date.now(), Date.now()]);
  const fresh = await one('SELECT chat_verified_at FROM citizens WHERE user_id = ?', [u2.id]);
  check('Warga baru: chat_verified_at = 0 (belum terdaftar)', Number(fresh?.chat_verified_at) === 0, `chat_verified_at=${fresh?.chat_verified_at}`);

  // ---------- 4. Idempotent ----------
  await initDb();
  const ver2 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: initDb ke-3 tetap skema 74', ver2?.value === '74', `value=${ver2?.value}`);
  const old2 = await one('SELECT chat_verified_at FROM citizens WHERE user_id = ?', [u.id]);
  check('Idempotent: warga lama tetap 0 (tidak terdaftar ulang)', Number(old2?.chat_verified_at) === 0, `chat_verified_at=${old2?.chat_verified_at}`);
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-chat-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
