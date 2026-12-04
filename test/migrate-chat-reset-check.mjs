// Parlementer — cek migrasi cabut-grandfathering chat-gate (skema 73 → 74, v8.0.12).
// Dijalankan sebagai proses terpisah dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-chat-reset.db node test/migrate-chat-reset-check.mjs
// Perintah pemilik 4 Des 2026 17:31 WIB: pemain LAMA juga wajib chat global 1× —
// grandfathering v8.0.11 dicabut. Migrasi baru migrateChatVerifiedAll hanya
// me-reset warga yang chat_verified_at-nya PERSIS = created_at (nilai yang
// ditulis backfill migrateChatVerified v8.0.11). Tes ini mensimulasikan DB live
// v8.0.11 (skema 73) lalu initDb ulang:
//   1. DB segar → skema 74.
//   2. Dua warga disisipkan lalu penanda skema diturunkan ke 73:
//      G = grandfathered (chat_verified_at = created_at);
//      A = sudah aktivasi lewat chat sungguhan (chat_verified_at > created_at).
//      initDb ulang → skema 74; G jadi 0 (wajib chat 1×), A TIDAK berubah.
//      Inilah yang gagal bila SCHEMA_VERSION lupa dinaikkan: initDb jalur
//      cepat melewatkan migrasi, G tetap terdaftar.
//   3. Warga baru setelah migrasi tetap 0 (belum terdaftar).
//   4. Idempotent: initDb ulang lagi tidak mengubah apa-apa.
// Kontrol negatif (manual): turunkan sementara SCHEMA_VERSION ke 73 di
// src/db.js, jalankan tes ini — harus GAGAL (G tetap = created_at);
// kembalikan ke 74 sesudahnya.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, one, run, sql, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const OLD_CREATED = 1730000000000; // warga lama: dibuat jauh sebelum fitur ini
const ACTIVATED_AT = OLD_CREATED + 3600000; // pesan global 1 jam setelah daftar

async function insertCitizen(username, email, code, createdAt, verifiedAt) {
  const u = await run("INSERT INTO users (email, username, pass_hash, referral_code, premium_until, is_admin, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id",
    [email, username, 'x', code, 0, 0, createdAt]);
  await run('INSERT INTO citizens (user_id, level, xp, energy, energy_updated_at, gold, usd, region_id, home_region_id, home_changed_at, credit_score, credit_updated_at, created_at, chat_verified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [u.id, 5, 100, 100, createdAt, 50, 100, 1, 1, 0, 100, createdAt, createdAt, verifiedAt]);
  return u.id;
}

try {
  // ---------- 1. DB segar ----------
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('DB segar: schema_version = 75', ver0?.value === '75', `value=${ver0?.value}`);

  // ---------- 2. Simulasi DB live v8.0.11 (skema 73) ----------
  const gId = await insertCitizen('warga_kakek', 'kakek@test.local', 'KAKEK001', OLD_CREATED, OLD_CREATED);
  const aId = await insertCitizen('warga_aktif', 'aktif@test.local', 'AKTIF001', OLD_CREATED, ACTIVATED_AT);
  const zId = await insertCitizen('warga_nol', 'nol@test.local', 'NOL00001', 0, 0);
  await run("UPDATE db_meta SET value = '73' WHERE key = 'schema_version'");
  const verSim = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Simulasi: penanda skema = 73', verSim?.value === '73', `value=${verSim?.value}`);

  // initDb ulang = persis jalur boot server live.
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Setelah initDb: schema_version = 75', ver1?.value === '75', `value=${ver1?.value}`);
  const g = await one('SELECT chat_verified_at, created_at FROM citizens WHERE user_id = ?', [gId]);
  check('Reset: warga grandfathered jadi 0 (wajib chat 1×)',
    Number(g?.chat_verified_at) === 0 && Number(g?.created_at) === OLD_CREATED,
    `chat_verified_at=${g?.chat_verified_at} created_at=${g?.created_at}`);
  const a = await one('SELECT chat_verified_at, created_at FROM citizens WHERE user_id = ?', [aId]);
  check('Tidak ikut reset: warga yang aktivasi lewat chat tetap terverifikasi',
    Number(a?.chat_verified_at) === ACTIVATED_AT && Number(a?.created_at) === OLD_CREATED,
    `chat_verified_at=${a?.chat_verified_at} created_at=${a?.created_at}`);
  const z = await one('SELECT chat_verified_at, created_at FROM citizens WHERE user_id = ?', [zId]);
  check('Tepi: warga created_at = 0 tetap 0 (tidak disentuh)',
    Number(z?.chat_verified_at) === 0 && Number(z?.created_at) === 0,
    `chat_verified_at=${z?.chat_verified_at} created_at=${z?.created_at}`);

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
  check('Idempotent: initDb ke-3 tetap skema 75', ver2?.value === '75', `value=${ver2?.value}`);
  const g2 = await one('SELECT chat_verified_at FROM citizens WHERE user_id = ?', [gId]);
  check('Idempotent: warga grandfathered tetap 0', Number(g2?.chat_verified_at) === 0, `chat_verified_at=${g2?.chat_verified_at}`);
  const a2 = await one('SELECT chat_verified_at FROM citizens WHERE user_id = ?', [aId]);
  check('Idempotent: warga aktivasi tetap terverifikasi', Number(a2?.chat_verified_at) === ACTIVATED_AT, `chat_verified_at=${a2?.chat_verified_at}`);
} catch (e) {
  failed++;
  console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
  console.log(e?.stack || '');
} finally {
  await closeDb();
}

console.log(`\n[migrate-chat-reset-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
