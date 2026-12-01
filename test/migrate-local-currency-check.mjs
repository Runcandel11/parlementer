// Parlementer — cek migrasi uang daerah (v7.0.45) terhadap SQLite sungguhan.
// Dijalankan sebagai proses terpisah oleh test/uang-daerah-pegangan-dom.js
// dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-uang-daerah-migrate.db node test/migrate-local-currency-check.mjs
// Menguji migrateLocalCurrency (src/db.js) persis seperti yang dijalankan
// initDb saat boot: saldo USD lama × 18300 ÷ kurs domisili → unit lokal,
// 1:1 di kurs migrasi (nilai Rupiah sebelum = sesudah), idempotent,
// aman di tabel kosong, kolom transfers.amount_rp ada.
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, tx, one, run, sql, migrateLocalCurrency, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;

try {
  await initDb();
  // Skema: kolom transfers.amount_rp ada (ditambah migrasi saat initDb).
  const tCols = (await sql('PRAGMA table_info(transfers)')).map((c) => c.name);
  check('Skema: transfers punya kolom amount_rp', tCols.includes('amount_rp'), tCols.join(','));
  const ver = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Skema: schema_version = 60', ver?.value === '60', `value=${ver?.value}`);
  const flag0 = await one("SELECT value FROM db_meta WHERE key = 'local_currency_migrated'");
  check('Flag migrasi sudah ditulis initDb (DB segar)', !!flag0, `flag=${flag0?.value}`);

  // Seed data LAMA (format pra-7.0.45: saldo dalam USD) + kurs buatan.
  await run('UPDATE regions SET exchange_rate = 2 WHERE id = 1');
  await run('UPDATE regions SET exchange_rate = 0.5 WHERE id = 2');
  await run('UPDATE regions SET exchange_rate = 0 WHERE id = 3');
  const mk = async (email, username, usd, home) => {
    const u = await run('INSERT INTO users (email, username, pass_hash, created_at) VALUES (?,?,?,?) RETURNING id', [email, username, 'x', Date.now()]);
    const c = await run('INSERT INTO citizens (user_id, usd, home_region_id, region_id, created_at) VALUES (?,?,?,?,?) RETURNING id',
      [u.id, usd, home, home || 1, Date.now()]);
    return c.id;
  };
  const c1 = await mk('mig1@test.local', 'mig_satu', 100, 1);   // kurs 2 → 915.000
  const c2 = await mk('mig2@test.local', 'mig_dua', 100, 2);    // kurs 0,5 → 3.660.000
  const c3 = await mk('mig3@test.local', 'mig_tiga', 100, 3);   // kurs 0 → fallback 1 → 1.830.000
  const c4 = await mk('mig4@test.local', 'mig_empat', 100, 9999); // wilayah tidak ada → fallback 1 → 1.830.000
  // Hapus flag supaya migrasi jalan lagi di atas data lama ini.
  await run("DELETE FROM db_meta WHERE key = 'local_currency_migrated'");
  const r1 = await tx(async (t) => migrateLocalCurrency(t));
  check('Migrasi jalan (tidak dilewati)', r1?.ok === true, JSON.stringify(r1));
  const b1 = await one('SELECT usd FROM citizens WHERE id = ?', [c1]);
  const b2 = await one('SELECT usd FROM citizens WHERE id = ?', [c2]);
  const b3 = await one('SELECT usd FROM citizens WHERE id = ?', [c3]);
  const b4 = await one('SELECT usd FROM citizens WHERE id = ?', [c4]);
  check('Migrasi 1:1: 100 USD @ kurs 2 → 915.000 lokal (Rp1.830.000 tetap)', approx(b1?.usd, 915000), `usd=${b1?.usd}`);
  check('Migrasi 1:1: 100 USD @ kurs 0,5 → 3.660.000 lokal (Rp1.830.000 tetap)', approx(b2?.usd, 3660000), `usd=${b2?.usd}`);
  check('Migrasi 1:1: kurs 0 → fallback 1 → 1.830.000 lokal', approx(b3?.usd, 1830000), `usd=${b3?.usd}`);
  check('Migrasi 1:1: tanpa wilayah (id tidak ada) → fallback 1 → 1.830.000 lokal (Rp tidak berubah)', approx(b4?.usd, 1830000), `usd=${b4?.usd}`);
  const flag1 = await one("SELECT value FROM db_meta WHERE key = 'local_currency_migrated'");
  check('Flag migrasi ditulis setelah konversi', !!flag1, `flag=${flag1?.value}`);
  // Idempotent: jalan kedua tidak mengubah apa pun.
  const r2 = await tx(async (t) => migrateLocalCurrency(t));
  check('Migrasi kedua dilewati (flag sudah ada)', r2?.skipped === true, JSON.stringify(r2));
  const b1b = await one('SELECT usd FROM citizens WHERE id = ?', [c1]);
  const b2b = await one('SELECT usd FROM citizens WHERE id = ?', [c2]);
  check('Idempotent: saldo tidak berubah di jalan kedua', approx(b1b?.usd, 915000) && approx(b2b?.usd, 3660000), `c1=${b1b?.usd} c2=${b2b?.usd}`);
} catch (e) {
  console.error('[migrate-local-currency-check] ERROR:', e);
  failed++;
} finally {
  try { await closeDb(); } catch {}
}

console.log(`\n[migrate-local-currency-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
