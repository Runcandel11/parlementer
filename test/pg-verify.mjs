// Parlementer — verifikasi migrasi Postgres sungguhan (Tahap 2).
// Menguji initDb di Postgres 16 lokal (bukan pg-mem/SQLite):
//   (1) initDb idempotent (2× berurutan + 3× paralel — advisory lock),
//   (2) perbaikan state lama: kolom timestamp INTEGER → BIGINT,
//       tipe komposit yatim dihapus, kolom token_version ditambah,
//   (3) CHECK saldo/qty terpasang + ditegakkan,
//   (4) JWT_SECRET fail-closed di production,
//   (5) version gate (perbaikan advisory lock 27 Nov 2026): initDb di
//       steady state hanya baca penanda db_meta (tanpa lock/DDL);
//       migrasi penuh hanya jalan bila penanda dihapus / versi lama.
// Perlu Postgres 16 lokal + role/db tes (dibuat sekali, lihat README):
//   su postgres -c "psql -c \"CREATE ROLE parlementer_test LOGIN PASSWORD 'parlementer_test'\""
//   su postgres -c "psql -c \"CREATE DATABASE parlementer_test OWNER parlementer_test\""
// Jalankan: npm run test:pg-verify   (atau: node test/pg-verify.mjs)
// BUKAN bagian dari test:all — butuh server Postgres lokal.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { testPort, testDbPath, pgDatabaseUrl } from './test-env.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const DATABASE_URL = pgDatabaseUrl();
process.env.DATABASE_URL = DATABASE_URL;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 3 });

async function dropAll() {
  const tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
  for (const t of tables.rows) await pool.query(`DROP TABLE IF EXISTS "${t.tablename}" CASCADE`);
  const types = await pool.query("SELECT typname FROM pg_type WHERE typtype = 'c' AND typnamespace = 'public'::regnamespace");
  for (const t of types.rows) await pool.query(`DROP TYPE IF EXISTS "${t.typname}" CASCADE`);
}

// Simulasi "DB versi lama": hapus penanda versi agar initDb berikutnya
// menjalankan migrasi penuh. Tanpa ini, initDb di steady state sengaja
// MELEWATI migrasi (version gate, perbaikan advisory lock 27 Nov 2026) —
// tes "rusak lalu perbaiki" harus menghapus penanda dulu, seperti DB lama
// yang memang belum punya penanda.
async function resetVersion() {
  await pool.query("DELETE FROM db_meta WHERE key = 'schema_version'");
}

async function main() {
  console.log('[pg-verify] Database: ' + DATABASE_URL.replace(/:[^:@]+@/, ':***@'));
  await dropAll();

  // initDb diimpor SETELAH DATABASE_URL disetel (db.js membaca env saat import).
  const { initDb, one } = await import('../src/db.js');

  console.log('\n[1] initDb idempotent');
  await initDb();
  const regions = await pool.query('SELECT COUNT(*) AS n FROM regions');
  check('Seed wilayah: 17', Number(regions.rows[0].n) === 17, `n=${regions.rows[0].n}`);
  const coms = await pool.query('SELECT COUNT(*) AS n FROM commodities');
  check('Seed komoditas: 19 (17 + Bensin/Pertamax/Avtur v7.0.1/v7.0.26, Bahan Bakar dihapus v7.0.84, Pakaian v8.0.41)', Number(coms.rows[0].n) === 19);
  const jobs = await pool.query('SELECT COUNT(*) AS n FROM jobs WHERE is_admin = 1');
  check('Seed lowongan ADMIN: 18 (satu per wilayah, Kepri 2)', Number(jobs.rows[0].n) === 18, `n=${jobs.rows[0].n}`);
  const jobRegions = await pool.query('SELECT COUNT(DISTINCT region_id) AS n FROM jobs WHERE is_admin = 1');
  check('Lowongan ADMIN: 17 wilayah tercakup', Number(jobRegions.rows[0].n) === 17, `n=${jobRegions.rows[0].n}`);
  await initDb();
  const regions2 = await pool.query('SELECT COUNT(*) AS n FROM regions');
  check('initDb kedua: seed tidak terduplikasi', Number(regions2.rows[0].n) === 17);

  console.log('\n[2] initDb paralel (3× bersamaan)');
  const t2a = Date.now();
  await Promise.all([initDb(), initDb(), initDb()]);
  const t2b = Date.now() - t2a;
  const regions3 = await pool.query('SELECT COUNT(*) AS n FROM regions');
  check('initDb paralel: seed tetap 17', Number(regions3.rows[0].n) === 17);
  check('initDb paralel 3× selesai cepat (< 10 detik)', t2b < 10000, `${t2b}ms`);

  console.log('\n[3] Perbaikan state lama');
  // Kolom timestamp INTEGER (state sebelum perbaikan 22003): kosongkan tabel,
  // turunkan ke INTEGER, initDb harus mengembalikannya ke BIGINT.
  await pool.query('TRUNCATE notifications');
  await pool.query('ALTER TABLE notifications ALTER COLUMN created_at TYPE INTEGER');
  const before = await pool.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'notifications' AND column_name = 'created_at'");
  check('Setup: created_at sementara INTEGER', before.rows[0].data_type === 'integer');
  await resetVersion();
  await initDb();
  const after = await pool.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'notifications' AND column_name = 'created_at'");
  check('Migrasi: created_at kembali BIGINT', after.rows[0].data_type === 'bigint', `type=${after.rows[0].data_type}`);
  // Tipe komposit yatim: hapus tabel world, buat tipe 'world', initDb harus
  // menghapus tipe itu dan membuat ulang tabelnya.
  await pool.query('DROP TABLE world');
  await pool.query('CREATE TYPE world AS (a int)');
  await resetVersion();
  await initDb();
  const worldTable = await pool.query("SELECT 1 FROM information_schema.tables WHERE table_name = 'world'");
  // Setiap tabel Postgres punya tipe komposit bernama sama; yang membuktikan
  // cleanup orphan adalah tipe itu kini milik tabel (typrelid != 0), bukan
  // yatim, dan tabelnya bisa dipakai.
  const worldType = await pool.query("SELECT typrelid FROM pg_type WHERE typname = 'world' AND typtype = 'c'");
  const worldDay = await pool.query('SELECT day FROM world WHERE id = 1');
  check('Migrasi: tabel world dibuat ulang', worldTable.rowCount === 1);
  check('Migrasi: tipe world kini milik tabel (bukan yatim)', worldType.rowCount === 1 && Number(worldType.rows[0].typrelid) !== 0, `typrelid=${worldType.rows[0]?.typrelid}`);
  check('Migrasi: tabel world ter-seed (hari 1)', worldDay.rows[0]?.day === 1, `day=${worldDay.rows[0]?.day}`);
  // Kolom token_version (migrasi Tahap 2): hapus kolom, initDb menambahkannya.
  await pool.query('ALTER TABLE users DROP COLUMN token_version');
  await resetVersion();
  await initDb();
  const tv = await pool.query("SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'token_version'");
  check('Migrasi: kolom token_version ditambah kembali', tv.rowCount === 1, `default=${tv.rows[0]?.column_default}`);

  console.log('\n[4] CHECK saldo/qty + tabel/index baru');
  const checks = await pool.query("SELECT conname FROM pg_constraint WHERE contype = 'c' AND conname LIKE 'ck_%'");
  const names = new Set(checks.rows.map((r) => r.conname));
  const expected = ['ck_citizens_gold_nonneg', 'ck_citizens_usd_nonneg', 'ck_citizens_energy_nonneg',
    'ck_inventory_qty_nonneg', 'ck_market_offers_qty_pos', 'ck_market_offers_price_pos',
    'ck_fx_offers_qty_gold_nonneg', 'ck_fx_offers_qty_filled_nonneg',
    'ck_jobs_seats_nonneg', 'ck_jobs_seats_lte', 'ck_wars_score_a_nonneg', 'ck_wars_score_d_nonneg'];
  check('12 CHECK constraint terpasang', expected.every((n) => names.has(n)), `ditemukan ${checks.rowCount}`);
  const tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('rate_limits', 'referral_pending')");
  check('Tabel rate_limits + referral_pending ada', tables.rowCount === 2);
  const idx = await pool.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx_%'");
  check('Index baru terpasang (>= 20 idx_*)', idx.rowCount >= 20, `n=${idx.rowCount}`);
  // Penegakan CHECK: saldo negatif ditolak database.
  let rejected = false;
  try {
    await pool.query("INSERT INTO citizens (user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999001, 1, 0, 100, -1, 500, 1, 1, 0)");
  } catch (e) { rejected = e.code === '23514'; }
  check('CHECK menolak gold negatif (23514)', rejected);
  await pool.query('DELETE FROM citizens WHERE user_id = 999001').catch(() => {});
  let rejected2 = false;
  try {
    await pool.query("INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (1, 'local', 1, 1, 0, 9, 0)");
  } catch (e) { rejected2 = e.code === '23514'; }
  check('CHECK menolak penawaran qty 0 (23514)', rejected2);

  console.log('\n[5] JWT_SECRET fail-closed di production');
  const failClosed = await new Promise((resolve) => {
    const p = spawn('node', ['server.js'], {
      cwd: new URL('..', import.meta.url).pathname,
      env: { ...process.env, NODE_ENV: 'production', DATABASE_PATH: testDbPath('/tmp/parlementer-failclosed.db') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stderr.on('data', (d) => { out += d; });
    p.stdout.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} resolve(false); }, 15000);
    p.on('exit', (code) => { clearTimeout(timer); resolve(code !== 0 && /JWT_SECRET wajib disetel/.test(out)); });
  });
  // Pastikan JWT_SECRET tidak ikut terwarisi dari env pemanggil saat tes ini.
  if (process.env.JWT_SECRET) console.log('  (dilewati: JWT_SECRET sudah ada di env pemanggil — hapus env itu untuk menguji fail-closed)');
  check('Server production tanpa JWT_SECRET menolak start', failClosed || !!process.env.JWT_SECRET);

  console.log('\n[6] migrateChecks tanpa warning (Tahap 3: tahan race cold start)');
  // migrateChecks hanya jalan bila instance ini baru saja bermigrasi
  // (perbaikan advisory lock 27 Nov 2026) dan tetap DI LUAR transaksi
  // utama — dua cold start bersamaan dulu bisa sama-sama lolos
  // cek-eksistensi lalu ALTER; yang kalah mendapat 42P07 dan menulis
  // warning "[db] CHECK ...". Sekarang 42P07 ditelan diam-diam (hasil
  // idempotent yang diharapkan).
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    await pool.query('ALTER TABLE jobs DROP CONSTRAINT IF EXISTS ck_jobs_seats_nonneg');
    await resetVersion();
    await Promise.all([initDb(), initDb(), initDb()]);
  } finally { console.warn = origWarn; }
  const checkWarns = warns.filter((w) => w.includes('[db] CHECK'));
  check('migrateChecks paralel: tanpa warning CHECK', checkWarns.length === 0, checkWarns[0] || '');
  const hasCk = await pool.query("SELECT 1 FROM pg_constraint WHERE conname = 'ck_jobs_seats_nonneg'");
  check('constraint ck_jobs_seats_nonneg terpasang kembali (tepat 1)', hasCk.rowCount === 1);

  console.log('\n[7] Tabel + kolom Tahap 4 + seed pengumuman');
  const t4tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('market_buy_orders', 'treasury_tx', 'market_flags', 'announcements', 'announcement_reads')");
  check('5 tabel Tahap 4 ada', t4tables.rowCount === 5, `n=${t4tables.rowCount}`);
  const t4cols = await pool.query("SELECT table_name, column_name FROM information_schema.columns WHERE (table_name = 'country' AND column_name = 'treasury_usd') OR (table_name = 'citizens' AND column_name = 'energy_updated_at')");
  check('Kolom treasury_usd + energy_updated_at ada', t4cols.rowCount === 2);
  const t4checks = await pool.query("SELECT conname FROM pg_constraint WHERE contype = 'c' AND conname IN ('ck_buy_orders_qty_pos', 'ck_buy_orders_price_pos', 'ck_buy_orders_filled_nonneg', 'ck_buy_orders_filled_lte')");
  check('4 CHECK order beli terpasang', t4checks.rowCount === 4, `n=${t4checks.rowCount}`);
  const anns = await pool.query('SELECT COUNT(*) AS n FROM announcements');
  check('Seed pengumuman Update #1 ada', Number(anns.rows[0].n) >= 1, `n=${anns.rows[0].n}`);
  const ann1 = await pool.query('SELECT title, body FROM announcements ORDER BY created_at ASC LIMIT 1');
  check('Update #1 berisi regen + hadiah barang tanpa batas', /\+2/.test(ann1.rows[0]?.body || '') && /tanpa batas/.test(ann1.rows[0]?.body || ''), ann1.rows[0]?.title || '');
  // Migrasi kolom lama: hapus kolom, initDb menambahkannya kembali.
  await pool.query('ALTER TABLE country DROP COLUMN treasury_usd');
  await pool.query('ALTER TABLE citizens DROP COLUMN energy_updated_at');
  await resetVersion();
  await initDb();
  const t4cols2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE (table_name = 'country' AND column_name = 'treasury_usd') OR (table_name = 'citizens' AND column_name = 'energy_updated_at')");
  check('Migrasi: kolom Tahap 4 ditambah kembali', Number(t4cols2.rows[0].n) === 2);

  console.log('\n[8] Tabel + kolom Tahap 5 + seed pengumuman + parser int8');
  const t5tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('budgets', 'budget_votes', 'impeachments', 'impeachment_votes', 'org_pacts')");
  check('5 tabel Tahap 5 ada', t5tables.rowCount === 5, `n=${t5tables.rowCount}`);
  const t5cols = await pool.query("SELECT table_name, column_name FROM information_schema.columns WHERE (table_name = 'country' AND column_name IN ('admin_pay_mult', 'travel_tickets', 'mobilization_until', 'budget_kind', 'budget_until', 'holiday_at')) OR (table_name = 'laws' AND column_name IN ('kind', 'value', 'effect_applied'))");
  check('9 kolom Tahap 5 ada (6 negara + 3 UU)', t5cols.rowCount === 9, `n=${t5cols.rowCount}`);
  const t5checks = await pool.query("SELECT conname FROM pg_constraint WHERE contype = 'c' AND conname IN ('ck_country_tax_income_range', 'ck_country_admin_pay_mult_range', 'ck_country_travel_tickets', 'ck_budgets_amount_range')");
  check('4 CHECK Tahap 5 terpasang (pajak/upah/tiket/anggaran)', t5checks.rowCount === 4, `n=${t5checks.rowCount}`);
  // Tabel announcements tidak punya kolom num (nomor dihitung API dari
  // urutan created_at) — cari Update #2 lewat judulnya.
  const ann2 = await pool.query("SELECT title, body FROM announcements WHERE title LIKE 'UU Kini Berpengaruh%'");
  check('Seed pengumuman Update #2 ada', ann2.rowCount === 1, `n=${ann2.rowCount}`);
  check('Update #2 berisi wilayah acak + Invalid Date + lag', /acak/.test(ann2.rows[0]?.body || '') && /Invalid Date/.test(ann2.rows[0]?.body || '') && /lebih ringan/.test(ann2.rows[0]?.body || ''), ann2.rows[0]?.title || '');
  const regionDefaults = await pool.query("SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('region_id', 'home_region_id')");
  check('citizens.region_id/home_region_id TANPA default (bug region 1)', regionDefaults.rows.every((r) => r.column_default === null), JSON.stringify(regionDefaults.rows));
  // Parser int8: BIGINT dari Postgres HARUS jadi number lewat pool aplikasi
  // (sebelum Tahap 5, node-postgres mengembalikan string → "Invalid Date").
  const createdAt = await one("SELECT created_at FROM announcements WHERE title LIKE 'UU Kini Berpengaruh%'");
  check('Parser int8 aplikasi: created_at berupa number (bukan string)', typeof createdAt?.created_at === 'number', `typeof=${typeof createdAt?.created_at}`);
  check('Parser int8 aplikasi: created_at valid (mendekati sekarang)', typeof createdAt?.created_at === 'number' && Math.abs(Date.now() - createdAt.created_at) < 60000, `val=${createdAt?.created_at}`);
  // Migrasi kolom Tahap 5: hapus kolom, initDb menambahkannya kembali.
  await pool.query('ALTER TABLE country DROP COLUMN admin_pay_mult');
  await pool.query('ALTER TABLE laws DROP COLUMN effect_applied');
  await resetVersion();
  await initDb();
  const t5cols2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE (table_name = 'country' AND column_name = 'admin_pay_mult') OR (table_name = 'laws' AND column_name = 'effect_applied')");
  check('Migrasi: kolom Tahap 5 ditambah kembali', Number(t5cols2.rows[0].n) === 2);
  // Migrasi kolom online: hapus kolom, initDb menambahkannya kembali.
  await pool.query('ALTER TABLE citizens DROP COLUMN last_seen_at');
  await resetVersion();
  await initDb();
  const onlineCol = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'last_seen_at'");
  check('Migrasi: kolom citizens.last_seen_at ditambah kembali', onlineCol.rowCount === 1);
  // Migrasi kolom gambar artikel: hapus kolom, initDb menambahkannya kembali.
  await pool.query('ALTER TABLE articles DROP COLUMN cover');
  await pool.query('ALTER TABLE articles DROP COLUMN cover_sm');
  await resetVersion();
  await initDb();
  const artImgCols = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'articles' AND column_name IN ('cover', 'cover_sm')");
  check('Migrasi: kolom articles.cover + cover_sm ditambah kembali', Number(artImgCols.rows[0].n) === 2);

  console.log('\n[9] Version gate initDb (perbaikan advisory lock 27 Nov 2026)');
  // Insiden: initDb lama menahan advisory lock global selama ~100 round-trip
  // DDL di SETIAP cold start → antre 24 detik → timeout/500. Sejak perbaikan,
  // steady state hanya baca penanda (tanpa lock/DDL); migrasi penuh hanya
  // bila penanda dihapus / versi lama.
  const ver = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Penanda versi skema = 75', ver.rows[0]?.value === '75', `value=${ver.rows[0]?.value}`);
  const t9a = Date.now();
  await Promise.all([initDb(), initDb(), initDb(), initDb(), initDb()]);
  const t9b = Date.now() - t9a;
  check('initDb paralel 5× (steady state) selesai cepat (< 10 detik)', t9b < 10000, `${t9b}ms`);
  // Kontrak gate: TANPA resetVersion, initDb SENGAJA tidak memperbaiki
  // skema yang dirusak — DDL hanya jalan saat migrasi versi. Ini perilaku
  // yang diinginkan (bukan bug): cold start tidak boleh menjalankan DDL.
  await pool.query('ALTER TABLE users DROP COLUMN token_version');
  await initDb();
  const tvGated = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'token_version'");
  check('Gate: kolom yang dihapus TIDAK diperbaiki tanpa resetVersion', tvGated.rowCount === 0);
  await resetVersion();
  await initDb();
  const tvFixed = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'token_version'");
  check('Setelah resetVersion: migrasi memperbaiki kolom', tvFixed.rowCount === 1);
  // Semua CHECK harus tervalidasi (ADD ... NOT VALID + VALIDATE).
  const unvalidated = await pool.query("SELECT conname FROM pg_constraint WHERE contype = 'c' AND conname LIKE 'ck_%' AND NOT convalidated");
  check('Semua CHECK tervalidasi (tidak ada yang NOT VALID)', unvalidated.rowCount === 0, unvalidated.rows.map((r) => r.conname).join(',') || '0');

  console.log('\n[10] Redesain dunia — migrasi v10 + pembubaran RI');
  // Fresh initDb (dari dropAll di awal) TIDAK membuat negara apa pun.
  const noCountry = await pool.query('SELECT COUNT(*) AS n FROM country');
  check('Fresh initDb: 0 negara (dunia terpecah)', Number(noCountry.rows[0].n) === 0, `n=${noCountry.rows[0].n}`);
  const parOpens = await pool.query("SELECT value FROM db_meta WHERE key = 'parliament_opens_at'");
  check('Seed db_meta parliament_opens_at = 28 Nov 2026 20:00 WIB', parOpens.rows[0]?.value === '1795870800000', `value=${parOpens.rows[0]?.value}`);
  const r10tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('party_seats', 'country_joins', 'country_join_votes')");
  check('3 tabel baru redesain ada', r10tables.rowCount === 3, `n=${r10tables.rowCount}`);
  const r10cols = await pool.query("SELECT table_name, column_name FROM information_schema.columns WHERE (table_name = 'country' AND column_name IN ('system', 'founder_id')) OR (table_name = 'regions' AND column_name = 'country_id') OR (table_name = 'laws' AND column_name = 'country_id')");
  check('Kolom baru redesain ada (country.system/founder_id, regions.country_id, laws.country_id)', r10cols.rowCount === 4, `n=${r10cols.rowCount}`);
  const r10checks = await pool.query("SELECT conname FROM pg_constraint WHERE contype = 'c' AND conname IN ('ck_country_ideology', 'ck_country_system')");
  check('CHECK ideologi + sistem terpasang', r10checks.rowCount === 2, `n=${r10checks.rowCount}`);
  // Migrasi kolom/tabel baru: hapus, initDb mengembalikannya.
  await pool.query('ALTER TABLE country DROP COLUMN system');
  await pool.query('ALTER TABLE country DROP COLUMN founder_id');
  await pool.query('ALTER TABLE regions DROP COLUMN country_id');
  await pool.query('ALTER TABLE laws DROP COLUMN country_id');
  await pool.query('DROP TABLE IF EXISTS party_seats, country_joins, country_join_votes CASCADE');
  await resetVersion();
  await initDb();
  const r10cols2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE (table_name = 'country' AND column_name IN ('system', 'founder_id')) OR (table_name = 'regions' AND column_name = 'country_id') OR (table_name = 'laws' AND column_name = 'country_id')");
  check('Migrasi: kolom redesain ditambah kembali', Number(r10cols2.rows[0].n) === 4, `n=${r10cols2.rows[0].n}`);
  const r10tables2 = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('party_seats', 'country_joins', 'country_join_votes')");
  check('Migrasi: 3 tabel redesain dibuat kembali', Number(r10tables2.rows[0].n) === 3, `n=${r10tables2.rows[0].n}`);
  // Pembubaran RI: fabrikasi state v9 (negara id=1 + wilayah + UU voting +
  // pemilu terjadwal), lalu initDb harus membubarkannya.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999002, 'ri@test.local', 'warga_ri', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at) VALUES (999002, 999002, 1, 1, 0)");
  await pool.query("INSERT INTO country (id, name, ideology, system, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES (1, 'Republik Indonesia', 'Konservatisme', 'presidensial', 'Jakarta', '2026-09-23', 100, 50, 2, 1, 2, 2)");
  await pool.query("UPDATE regions SET country = 'Republik Indonesia', country_id = 1 WHERE id IN (1,2,3)");
  await pool.query("INSERT INTO laws (proposer_id, title, content, kind, status, ends_at, created_at) VALUES (999002, 'UU Lama RI', 'Isi UU lama.', 'general', 'voting', 9999999999999, 0)");
  await pool.query("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president', 'scheduled', 9999999999999, 9999999999999, 1, 0)");
  const riBefore = await pool.query("SELECT COUNT(*) AS n FROM country WHERE name = 'Republik Indonesia'");
  check('Setup: RI ter-fabrikasi (id=1, kas 100 emas + 50 USD)', Number(riBefore.rows[0].n) === 1);
  await resetVersion();
  await initDb();
  const riAfter = await pool.query('SELECT COUNT(*) AS n FROM country');
  check('Migrasi: baris negara RI hilang (dibubarkan)', Number(riAfter.rows[0].n) === 0, `n=${riAfter.rows[0].n}`);
  const regsAfter = await pool.query("SELECT COUNT(*) AS n FROM regions WHERE country <> '' OR country_id IS NOT NULL");
  check("Migrasi: semua wilayah kembali merdeka (country='' + country_id NULL)", Number(regsAfter.rows[0].n) === 0, `n=${regsAfter.rows[0].n}`);
  const lawAfter = await pool.query("SELECT status FROM laws WHERE title = 'UU Lama RI'");
  check("Migrasi: UU voting era RI jadi 'failed'", lawAfter.rows[0]?.status === 'failed', `status=${lawAfter.rows[0]?.status}`);
  const elAfter = await pool.query("SELECT status FROM elections WHERE country_id = 1 AND type = 'president'");
  check("Migrasi: pemilu terjadwal era RI jadi 'closed'", elAfter.rows[0]?.status === 'closed', `status=${elAfter.rows[0]?.status}`);
  const archive = await pool.query("SELECT kind, currency, amount FROM treasury_tx WHERE kind = 'pembubaran' ORDER BY created_at");
  check('Migrasi: kas RI diarsip sebagai treasury_tx pembubaran (−100 emas, −50 USD)', archive.rows.length === 2 && archive.rows.some((r) => r.currency === 'gold' && Number(r.amount) === -100) && archive.rows.some((r) => r.currency === 'usd' && Number(r.amount) === -50), JSON.stringify(archive.rows));
  const ver10 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver10.rows[0]?.value === '75', `value=${ver10.rows[0]?.value}`);
  console.log('\n[11] Regresi bug Partai — GET /api/parties di Postgres (ORDER BY ambigu)');
  // Bug live 27 Nov 2026: begitu ada ≥1 partai, GET /api/parties 500 di
  // Postgres ("ORDER BY \"seats\" is ambiguous": p.* membawa parties.seats
  // + alias subquery `seats`). SQLite tidak menangkap ini — hanya Postgres
  // sungguhan yang menolak. Tes ini memanggil endpoint HTTP sungguhan
  // (server di-spawn seperti pg-concurrency).
  const P_PORT = testPort(3466);
  const P_BASE = `http://127.0.0.1:${P_PORT}`;
  class PClient {
    constructor() { this.cookie = ''; }
    async req(method, p, body) {
      const res = await fetch(P_BASE + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) this.cookie = setCookie.split(';')[0];
      let data = null;
      try { data = await res.json(); } catch { data = {}; }
      return { status: res.status, data };
    }
    get(p) { return this.req('GET', p); }
    post(p, b) { return this.req('POST', p, b || {}); }
  }
  const pServer = spawn('node', ['server.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(P_PORT), DATABASE_URL, JWT_SECRET: 'pg-verify-parties-secret', ADMIN_BOOTSTRAP_CODE: 'pg-verify-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let pServerLog = '';
  pServer.stdout.on('data', (d) => { pServerLog += d; });
  pServer.stderr.on('data', (d) => { pServerLog += d; });
  const pStop = () => { try { pServer.kill('SIGTERM'); } catch {} };
  process.on('exit', pStop);
  let pUp = false;
  for (let i = 0; i < 40 && !pUp; i++) {
    await sleep(500);
    try { const rr = await fetch(P_BASE + '/api/world'); pUp = rr.ok; } catch {}
  }
  check('Server tes menyala (Postgres)', pUp);
  if (pUp) {
    const P1 = new PClient();
    let rr = await P1.post('/api/auth/register', { email: 'ketua@pgverify.local', password: 'rahasia123', username: 'ketua_pgverify' });
    check('P1 mendaftar', rr.status === 200, `status=${rr.status}`);
    const p1me = await P1.get('/api/me');
    await pool.query('UPDATE citizens SET level = 10, gold = 100 WHERE id = $1', [p1me.data.citizen.id]);
    rr = await P1.post('/api/parties', { name: 'Partai Verifikasi', tag: 'VERI', ideology: 'Progresif', type: 'open' });
    check('P1 mendirikan partai', rr.status === 200 && !!rr.data.partyId, `status=${rr.status}`);
    const partyId = rr.data.partyId;
    rr = await P1.get('/api/parties');
    check('GET /api/parties sebagai ketua (wilayah merdeka): 200, 1 partai, seats 0, mine benar',
      rr.status === 200 && rr.data.parties?.length === 1 && rr.data.parties[0].seats === 0 && rr.data.mine?.tag === 'VERI' && rr.data.mine?.seats === 0 && rr.data.parties[0].members === 1,
      `status=${rr.status} seats=${rr.data.parties?.[0]?.seats} mine=${rr.data.mine?.tag}`);
    const P2 = new PClient();
    rr = await P2.post('/api/auth/register', { email: 'warga@pgverify.local', password: 'rahasia123', username: 'warga_pgverify' });
    check('P2 mendaftar', rr.status === 200, `status=${rr.status}`);
    rr = await P2.get('/api/parties');
    check('GET /api/parties sebagai warga tanpa partai (wilayah merdeka): 200, mine null',
      rr.status === 200 && rr.data.parties?.length === 1 && rr.data.mine === null,
      `status=${rr.status} mine=${JSON.stringify(rr.data.mine)}`);
    // Kursi per negara: fabrikasi negara + kursi, pindah P2 ke wilayahnya.
    await pool.query("INSERT INTO country (id, name, ideology, system, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES (9001, 'Negara Tes', 'Konservatisme', 'presidensial', 'Jakarta', '2026-11-27', 0, 0, 2, 1, 2, 2)");
    await pool.query("UPDATE regions SET country = 'Negara Tes', country_id = 9001 WHERE id = 5");
    await pool.query('INSERT INTO party_seats (party_id, country_id, seats) VALUES ($1, 9001, 7)', [partyId]);
    const p2me = await P2.get('/api/me');
    // Kursi partai mengikuti KEWARGANEGARAAN (home_region_id, 27 Nov 2026):
    // pindah P2 ke wilayah Negara Tes secara penuh (lokasi + asal).
    await pool.query('UPDATE citizens SET region_id = 5, home_region_id = 5 WHERE id = $1', [p2me.data.citizen.id]);
    rr = await P2.get('/api/parties');
    check('GET /api/parties sebagai warga Negara Tes: kursi partai = 7 (per negara)',
      rr.status === 200 && rr.data.parties?.[0]?.seats === 7,
      `status=${rr.status} seats=${rr.data.parties?.[0]?.seats}`);
    // P1 harus benar-benar warga merdeka untuk cek ini: wilayah lahirnya
    // acak (Tahap 5) — bila kebetulan wilayah 5 (Negara Tes), pindahkan
    // dulu ke wilayah merdeka mana pun supaya kursinya 0.
    const p1Home = (await P1.get('/api/me')).data.citizen.home_region_id;
    if (p1Home === 5) {
      const freeP = await pool.query('SELECT id FROM regions WHERE country_id IS NULL AND id <> 5 ORDER BY id LIMIT 1');
      await pool.query('UPDATE citizens SET region_id = $1, home_region_id = $1 WHERE id = $2', [freeP.rows[0].id, p1me.data.citizen.id]);
    }
    rr = await P1.get('/api/parties');
    check('GET /api/parties sebagai warga merdeka: kursi partai tetap 0',
      rr.status === 200 && rr.data.parties?.[0]?.seats === 0,
      `status=${rr.status} seats=${rr.data.parties?.[0]?.seats}`);
    pStop();
  } else {
    console.log(pServerLog);
    pStop();
  }

  console.log('\n[12] Travel + waktu tempuh — migrasi v11 + endpoint (27 Nov 2026)');
  // Kolom perjalanan ada setelah initDb.
  const tCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('travel_to_region_id', 'travel_arrives_at', 'home_changed_at')");
  check('Kolom perjalanan ada (travel_to_region_id, travel_arrives_at, home_changed_at)', tCols.rowCount === 3, `n=${tCols.rowCount}`);
  // Migrasi: hapus kolom, initDb mengembalikannya (versi 11).
  await pool.query('ALTER TABLE citizens DROP COLUMN travel_to_region_id');
  await pool.query('ALTER TABLE citizens DROP COLUMN travel_arrives_at');
  await pool.query('ALTER TABLE citizens DROP COLUMN home_changed_at');
  await resetVersion();
  await initDb();
  const tCols2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('travel_to_region_id', 'travel_arrives_at', 'home_changed_at')");
  check('Migrasi: kolom perjalanan ditambah kembali', Number(tCols2.rows[0].n) === 3, `n=${tCols2.rows[0].n}`);
  const ver11 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver11.rows[0]?.value === '75', `value=${ver11.rows[0]?.value}`);
  console.log('\n[12b] Perusahaan v2.4.0 — migrasi v12 (foto + bonus shift)');
  const coCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'companies' AND column_name IN ('photo', 'photo_sm', 'bonus_credit', 'bonus_given', 'bonus_warned_at')");
  check('Kolom perusahaan v2.4.0 ada (photo, photo_sm, bonus_credit, bonus_given, bonus_warned_at)', coCols.rowCount === 5, `n=${coCols.rowCount}`);
  // Migrasi: hapus kolom, initDb mengembalikannya (versi 12).
  await pool.query('ALTER TABLE companies DROP COLUMN photo');
  await pool.query('ALTER TABLE companies DROP COLUMN bonus_credit');
  await resetVersion();
  await initDb();
  const coCols2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'companies' AND column_name IN ('photo', 'photo_sm', 'bonus_credit', 'bonus_given', 'bonus_warned_at')");
  check('Migrasi: kolom perusahaan ditambah kembali', Number(coCols2.rows[0].n) === 5, `n=${coCols2.rows[0].n}`);
  const ver12 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver12.rows[0]?.value === '75', `value=${ver12.rows[0]?.value}`);
  console.log('\n[12c] Kredit skor v3.0.0 — migrasi v13 (kolom skor + verdict + riwayat)');
  const crCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('credit_score', 'credit_updated_at')");
  check('Kolom kredit skor v3.0.0 ada (credit_score, credit_updated_at)', crCols.rowCount === 2, `n=${crCols.rowCount}`);
  const repCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'chat_reports' AND column_name IN ('verdict')");
  check('Kolom putusan laporan v3.0.0 ada (verdict)', repCols.rowCount === 1, `n=${repCols.rowCount}`);
  const histTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'credit_history'");
  check('Tabel riwayat skor v3.0.0 ada (credit_history)', Number(histTbl.rows[0].n) === 1, `n=${histTbl.rows[0].n}`);
  // Migrasi: hapus kolom skor, initDb mengembalikannya (versi 13).
  await pool.query('ALTER TABLE citizens DROP COLUMN credit_score');
  await resetVersion();
  await initDb();
  const crCols2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('credit_score', 'credit_updated_at')");
  check('Migrasi: kolom kredit skor ditambah kembali', Number(crCols2.rows[0].n) === 2, `n=${crCols2.rows[0].n}`);
  const ver13 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver13.rows[0]?.value === '75', `value=${ver13.rows[0]?.value}`);
  console.log('\n[12d] Fitur tiket v3.1.0 — Minuman Energi (skala XP ×20 PENSIUN)');
  const drinkRow = await pool.query("SELECT ref_usd, ref_gold, category FROM commodities WHERE name = 'Minuman Energi'");
  check('Komoditas Minuman Energi ada di seed (Perbekalan, 1,83 USD / 0,10 emas)', drinkRow.rowCount === 1
    && drinkRow.rows[0].category === 'Perbekalan' && Number(drinkRow.rows[0].ref_gold) === 0.1 && Number(drinkRow.rows[0].ref_usd) === 1.83,
    JSON.stringify(drinkRow.rows[0]));
  // Skala XP ×20 SUDAH PENSIUN (insiden 28 Nov 2026, v4.3.4): rescale v3.1.0
  // dimaksudkan sekali, tapi migrateXpScale ikut jalan di setiap kenaikan
  // versi dan melipatgandakan XP ×160.000 — fungsinya dihapus. Warga
  // dengan XP 7 (skala baru) harus TETAP 7 saat migrasi; tidak ada lagi
  // perkalian XP di rantai migrasi.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999003, 'xp@test.local', 'warga_xp', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, xp, created_at) VALUES (999003, 999003, 1, 1, 7, 0)");
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999004, 'xp0@test.local', 'warga_xp0', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, xp, created_at) VALUES (999004, 999004, 1, 1, 0, 0)");
  await resetVersion();
  await initDb();
  const xpRows = await pool.query('SELECT id, xp FROM citizens WHERE id IN (999003, 999004) ORDER BY id');
  check('Migrasi: XP 7 tetap 7 (tidak ada lagi ×20)', xpRows.rows[0]?.xp === 7, `xp=${xpRows.rows[0]?.xp}`);
  check('Migrasi: XP 0 tetap 0', xpRows.rows[1]?.xp === 0, `xp=${xpRows.rows[1]?.xp}`);
  const ver14 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver14.rows[0]?.value === '75', `value=${ver14.rows[0]?.value}`);
  // Aturan durasi (unit, tanpa server): Kepri → Jakarta ±830 km = 10 mnt;
  // Jakarta → Bandung ±116 km = 3 mnt; terjauh dipangkas ke 30 mnt.
  const { travelMinutesFor } = await import('../src/game.js');
  check('Durasi Kepri → Jakarta = 10 menit', travelMinutesFor('Kepulauan Riau', 'Jakarta') === 10, `mnt=${travelMinutesFor('Kepulauan Riau', 'Jakarta')}`);
  check('Durasi Jakarta → Jawa Barat = 3 menit', travelMinutesFor('Jakarta', 'Jawa Barat') === 3, `mnt=${travelMinutesFor('Jakarta', 'Jawa Barat')}`);
  check('Durasi Jakarta → Papua dipangkas ke 30 menit', travelMinutesFor('Jakarta', 'Papua') === 30, `mnt=${travelMinutesFor('Jakarta', 'Papua')}`);
  check('Durasi wilayah tak dikenal fallback 10 menit', travelMinutesFor('Jakarta', 'Atlantis') === 10, `mnt=${travelMinutesFor('Jakarta', 'Atlantis')}`);
  // Endpoint travel + move lewat HTTP (server tes kedua, Postgres sungguhan).
  const T_PORT = testPort(3467);
  const T_BASE = `http://127.0.0.1:${T_PORT}`;
  class TClient {
    constructor() { this.cookie = ''; }
    async req(method, p, body) {
      const res = await fetch(T_BASE + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) this.cookie = setCookie.split(';')[0];
      let data = null;
      try { data = await res.json(); } catch { data = {}; }
      return { status: res.status, data };
    }
    get(p) { return this.req('GET', p); }
    post(p, b) { return this.req('POST', p, b || {}); }
  }
  const tServer = spawn('node', ['server.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(T_PORT), DATABASE_URL, JWT_SECRET: 'pg-verify-travel-secret', ADMIN_BOOTSTRAP_CODE: 'pg-verify-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let tServerLog = '';
  tServer.stdout.on('data', (d) => { tServerLog += d; });
  tServer.stderr.on('data', (d) => { tServerLog += d; });
  const tStop = () => { try { tServer.kill('SIGTERM'); } catch {} };
  process.on('exit', tStop);
  let tUp = false;
  for (let i = 0; i < 40 && !tUp; i++) {
    await sleep(500);
    try { const rr = await fetch(T_BASE + '/api/world'); tUp = rr.ok; } catch {}
  }
  check('Server tes travel menyala (Postgres)', tUp);
  if (tUp) {
    const T1 = new TClient();
    let rr = await T1.post('/api/auth/register', { email: 'travel@pgverify.local', password: 'rahasia123', username: 'travel_pgverify' });
    check('T1 mendaftar', rr.status === 200, `status=${rr.status}`);
    const tMe0 = await T1.get('/api/me');
    const tHome0 = tMe0.data.citizen.home_region_id;
    const tRegion0 = tMe0.data.citizen.region_id;
    check('/api/me: homeRegion ada, travel null saat lahir', !!tMe0.data.homeRegion && tMe0.data.travel === null, `home=${tMe0.data.homeRegion?.name} travel=${JSON.stringify(tMe0.data.travel)}`);
    const tRegs = (await T1.get('/api/regions')).data;
    const tTarget = tRegs.regions.find((x) => x.id !== tRegion0);
    check('GET /api/regions: travelMinutes + home + travelTickets ada', tRegs.regions.every((x) => typeof x.travelMinutes === 'number') && tRegs.home === tHome0 && typeof tRegs.travelTickets === 'number', `home=${tRegs.home} tickets=${tRegs.travelTickets}`);
    rr = await T1.post('/api/regions/travel', { region_id: tTarget.id });
    check('Travel dimulai: inTransit + travelMinutes + arrivesAt masa depan', rr.status === 200 && rr.data.inTransit === true && rr.data.travelMinutes > 0 && rr.data.arrivesAt > Date.now(), `status=${rr.status} ${JSON.stringify(rr.data)}`);
    const tMe1 = await T1.get('/api/me');
    check('Selama transit: lokasi belum berubah, travel aktif', tMe1.data.citizen.region_id === tRegion0 && !!tMe1.data.travel && tMe1.data.travel.toRegionId === tTarget.id, `region=${tMe1.data.region?.name}`);
    check('Selama transit: kewarganegaraan tidak berubah', tMe1.data.citizen.home_region_id === tHome0, `home=${tMe1.data.homeRegion?.name}`);
    rr = await T1.post('/api/regions/move', { region_id: tTarget.id });
    check('Pindah kewarganegaraan saat transit ditolak (400)', rr.status === 400, `status=${rr.status}`);
    await pool.query('UPDATE citizens SET travel_arrives_at = $1 WHERE id = $2', [Date.now() - 1000, tMe1.data.citizen.id]);
    const tMe2 = await T1.get('/api/me');
    check('Setelah waktu habis: tiba di tujuan, transit selesai, home tetap', tMe2.data.citizen.region_id === tTarget.id && !tMe2.data.travel && tMe2.data.citizen.home_region_id === tHome0, `region=${tMe2.data.region?.name} home=${tMe2.data.homeRegion?.name}`);
    rr = await T1.post('/api/regions/move', { region_id: tTarget.id });
    check('Pindah kewarganegaraan ke wilayah yang didiami berhasil', rr.status === 200 && rr.data.region === tTarget.name, `status=${rr.status} ${rr.data.error || ''}`);
    const tMe3 = await T1.get('/api/me');
    check('Kewarganegaraan kini wilayah tujuan', tMe3.data.citizen.home_region_id === tTarget.id, `home=${tMe3.data.homeRegion?.name}`);
    rr = await T1.post('/api/regions/move', { region_id: tTarget.id });
    check('Pindah ke wilayah asal sendiri ditolak (400)', rr.status === 400, `status=${rr.status}`);
    tStop();
  } else {
    console.log(tServerLog);
    tStop();
  }

  console.log('\n[15] Tahap 6 v4.0.0 — migrasi v15 (militer, kepemilikan wilayah, reputasi)');
  const milTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'military_units'");
  check('Tabel military_units ada', Number(milTbl.rows[0].n) === 1, `n=${milTbl.rows[0].n}`);
  const milCheck = await pool.query("SELECT COUNT(*) AS n FROM information_schema.table_constraints WHERE table_name = 'military_units' AND constraint_type = 'CHECK'");
  check('CHECK unit_type di military_units ada', Number(milCheck.rows[0].n) >= 1, `n=${milCheck.rows[0].n}`);
  const regCtrlCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'regions' AND column_name IN ('controller', 'controller_id')");
  check('Kolom regions.controller + controller_id ada', regCtrlCols.rowCount === 2, `n=${regCtrlCols.rowCount}`);
  const tradeCol = await pool.query("SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'trades_completed'");
  check('Kolom citizens.trades_completed ada, default 0', tradeCol.rowCount === 1 && String(tradeCol.rows[0].column_default || '').includes('0'), JSON.stringify(tradeCol.rows[0]));
  const ver15 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver15.rows[0]?.value === '75', `value=${ver15.rows[0]?.value}`);
  // Migrasi: hapus tabel + kolom v15, initDb mengembalikannya; backfill
  // wilayah bernegara -> controller='negara'.
  await pool.query("INSERT INTO country (id, name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES (999001, 'Negara Uji Lima Belas', 'Konservatisme', 'presidensial', 999001, 'Jakarta', '2026-11-28', 0, 0, 2, 1, 2, 2)");
  const freeReg15 = await pool.query('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1');
  const freeReg15Id = freeReg15.rows[0].id;
  await pool.query('UPDATE regions SET country_id = 999001 WHERE id = $1', [freeReg15Id]);
  await pool.query('DROP TABLE military_units');
  await pool.query('ALTER TABLE regions DROP COLUMN controller');
  await pool.query('ALTER TABLE citizens DROP COLUMN trades_completed');
  await resetVersion();
  await initDb();
  const milTbl2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'military_units'");
  check('Migrasi: tabel military_units dibuat kembali', Number(milTbl2.rows[0].n) === 1, `n=${milTbl2.rows[0].n}`);
  const regCtrl2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'regions' AND column_name IN ('controller', 'controller_id')");
  check('Migrasi: kolom controller kembali', Number(regCtrl2.rows[0].n) === 2, `n=${regCtrl2.rows[0].n}`);
  const backfill15 = await pool.query('SELECT controller, controller_id FROM regions WHERE id = $1', [freeReg15Id]);
  check('Migrasi: backfill wilayah bernegara -> controller=negara', backfill15.rows[0]?.controller === 'negara' && backfill15.rows[0]?.controller_id === 999001, JSON.stringify(backfill15.rows[0]));
  const tradeCol2 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'trades_completed'");
  check('Migrasi: kolom trades_completed kembali', Number(tradeCol2.rows[0].n) === 1, `n=${tradeCol2.rows[0].n}`);
  const ver15b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi ulang = 52', ver15b.rows[0]?.value === '75', `value=${ver15b.rows[0]?.value}`);
  // CHECK menolak jenis unit tak dikenal; baris valid masuk.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999005, 'mil@test.local', 'warga_mil', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at) VALUES (999005, 999005, 1, 1, 0)");
  let badUnitRejected = false;
  try {
    await pool.query("INSERT INTO military_units (citizen_id, unit_type, qty, created_at) VALUES (999005, 'kavaleri', 1, 0)");
  } catch { badUnitRejected = true; }
  check('CHECK: unit_type tak dikenal ditolak', badUnitRejected);
  await pool.query("INSERT INTO military_units (citizen_id, unit_type, qty, created_at) VALUES (999005, 'infantry', 10, 0) ON CONFLICT (citizen_id, unit_type) DO UPDATE SET qty = 10");
  const milRow = await pool.query('SELECT qty FROM military_units WHERE citizen_id = 999005 AND unit_type = $1', ['infantry']);
  check('Baris militer valid tersimpan (10 Infanteri)', Number(milRow.rows[0]?.qty) === 10, `qty=${milRow.rows[0]?.qty}`);
  await pool.query('DELETE FROM military_units WHERE citizen_id = 999005');
  await pool.query('UPDATE regions SET country_id = NULL, controller = $1, controller_id = NULL WHERE id = $2', ['bebas', freeReg15Id]);
  await pool.query('DELETE FROM ktp WHERE country_id = 999001'); // KTP (v7.0.49): backfill migrateKtp membuat baris ktp utk warga bernegara — hapus dulu supaya FK ktp_country_id_fkey tidak menolak hapus negara.
  await pool.query('DELETE FROM country WHERE id = 999001');
  // Fungsi murni Tahap 6 (unit, tanpa server).
  const s6 = await import('../src/game.js');
  check('unitDamageMult(0)=1, (20)=1,1, (100)=1,5, (200)=1,5 (mentok)', s6.unitDamageMult(0) === 1 && s6.unitDamageMult(20) === 1.1 && s6.unitDamageMult(100) === 1.5 && s6.unitDamageMult(200) === 1.5, `${s6.unitDamageMult(20)} / ${s6.unitDamageMult(100)}`);
  check('unitCapFor(1)=60, (10)=150', s6.unitCapFor(1) === 60 && s6.unitCapFor(10) === 150, `${s6.unitCapFor(1)} / ${s6.unitCapFor(10)}`);
  check('worldEventFor: 1 panen, 8 festival, 15 badai, 22 wabah, 29 booming, 36 darurat, 43 panen', s6.worldEventFor(1).key === 'panen' && s6.worldEventFor(8).key === 'festival' && s6.worldEventFor(15).key === 'badai' && s6.worldEventFor(22).key === 'wabah' && s6.worldEventFor(29).key === 'booming' && s6.worldEventFor(36).key === 'darurat' && s6.worldEventFor(43).key === 'panen', `${s6.worldEventFor(1).key}/${s6.worldEventFor(8).key}/${s6.worldEventFor(43).key}`);
  check('worldEventEndsDay: hari 1 berakhir hari 7, hari 8 berakhir hari 14', s6.worldEventEndsDay(1) === 7 && s6.worldEventEndsDay(8) === 14, `${s6.worldEventEndsDay(1)} / ${s6.worldEventEndsDay(8)}`);
  check('worldEventCycle(1): 6 entri panen→darurat, rentang 1–7 s.d. 36–42, bersambung', s6.worldEventCycle(1).map((e) => e.key).join('/') === 'panen/festival/badai/wabah/booming/darurat' && s6.worldEventCycle(1)[0].startDay === 1 && s6.worldEventCycle(1)[0].endDay === 7 && s6.worldEventCycle(1)[5].startDay === 36 && s6.worldEventCycle(1)[5].endDay === 42 && s6.worldEventCycle(1).every((e, i) => i === 0 || e.startDay === s6.worldEventCycle(1)[i - 1].endDay + 1), s6.worldEventCycle(1).map((e) => `${e.key}:${e.startDay}–${e.endDay}`).join(' '));
  check('worldEventCycle(40): membungkus — darurat 36–42 dulu, booming 71–77 terakhir', s6.worldEventCycle(40).map((e) => e.key).join('/') === 'darurat/panen/festival/badai/wabah/booming' && s6.worldEventCycle(40)[5].startDay === 71 && s6.worldEventCycle(40)[5].endDay === 77, s6.worldEventCycle(40).map((e) => `${e.key}:${e.startDay}–${e.endDay}`).join(' '));
  check('tradeReputation: 0 Baru, 10 Aktif, 50 Terpercaya, 150 Saudagar', s6.tradeReputation(0).label === 'Pedagang Baru' && s6.tradeReputation(10).label === 'Pedagang Aktif' && s6.tradeReputation(50).label === 'Pedagang Terpercaya' && s6.tradeReputation(150).label === 'Saudagar Besar', `${s6.tradeReputation(0).label}/${s6.tradeReputation(50).label}`);
  check('tradeReputation(49): tier berikutnya 50 (Terpercaya)', s6.tradeReputation(49).nextMin === 50 && s6.tradeReputation(49).nextLabel === 'Pedagang Terpercaya', JSON.stringify(s6.tradeReputation(49)));
  const heavyInputs = s6.productionInputsFor('heavy');
  check('productionInputsFor(heavy): 2 input (Besi + Minyak, 1× tiap unit)', heavyInputs.length === 2 && heavyInputs.some((i) => i.commodity === 'Besi Mentah' && i.perUnit === 1) && heavyInputs.some((i) => i.commodity === 'Minyak Mentah' && i.perUnit === 1), JSON.stringify(heavyInputs));
  check('productionInputsFor(resource): tanpa input; factory butuh 2× Besi', s6.productionInputsFor('resource').length === 0 && s6.productionInputText('factory').includes('Besi Mentah'), s6.productionInputText('factory'));
  check('MILITARY_UNITS: Infanteri 2/1, Drone 5/2, Berat 12/5 (power/upkeep)', s6.MILITARY_UNITS.infantry.power === 2 && s6.MILITARY_UNITS.infantry.upkeep === 1 && s6.MILITARY_UNITS.drone.power === 5 && s6.MILITARY_UNITS.drone.upkeep === 2 && s6.MILITARY_UNITS.heavy.power === 12 && s6.MILITARY_UNITS.heavy.upkeep === 5, JSON.stringify(s6.MILITARY_UNITS));
  check('MILITARY_UNITS: Armada Laut 8/3, 1× Kapal + 15 USD (v7.0.84)', s6.MILITARY_UNITS.navy.power === 8 && s6.MILITARY_UNITS.navy.upkeep === 3 && s6.MILITARY_UNITS.navy.commodity === 'Kapal' && s6.MILITARY_UNITS.navy.commodityQty === 1 && s6.MILITARY_UNITS.navy.usd === 15, JSON.stringify(s6.MILITARY_UNITS.navy));
  check('militaryPowerFor: 10 Infanteri + 5 Drone = 45; upkeep 20; count 12', s6.militaryPowerFor([{ type: 'infantry', qty: 10 }, { type: 'drone', qty: 5 }]) === 45 && s6.unitUpkeepFor([{ type: 'infantry', qty: 10 }, { type: 'drone', qty: 5 }]) === 20 && s6.unitCountFor([{ type: 'infantry', qty: 10 }, { type: 'heavy', qty: 2 }]) === 12, `${s6.militaryPowerFor([{ type: 'infantry', qty: 10 }, { type: 'drone', qty: 5 }])} / ${s6.unitUpkeepFor([{ type: 'infantry', qty: 10 }, { type: 'drone', qty: 5 }])}`);

  console.log('\n[16] Tahap 7 v4.1.0 — migrasi v16 (misi/kronik relasional)');
  for (const tbl of ['mission_progress', 'mission_claims', 'chronicle_done', 'chronicle_claims']) {
    const n = await pool.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = $1', [tbl]);
    check(`Tabel ${tbl} ada`, Number(n.rows[0].n) === 1, `n=${n.rows[0].n}`);
  }
  const jsonCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('missions', 'chronicle_done', 'chronicle_claimed')");
  check('Kolom JSON lama (missions/chronicle_done/chronicle_claimed) sudah tidak ada di citizens', jsonCols.rowCount === 0, `n=${jsonCols.rowCount}`);
  const ver16 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver16.rows[0]?.value === '75', `value=${ver16.rows[0]?.value}`);
  // Migrasi backfill: kembalikan kolom JSON lama + satu warga legacy,
  // jalankan initDb, pastikan datanya pindah ke tabel baru lalu kolom
  // lama dihapus. Kunci mati ('energy'/'bread' — tidak pernah dibaca)
  // TIDAK ikut pindah.
  await pool.query("ALTER TABLE citizens ADD COLUMN missions TEXT NOT NULL DEFAULT '{}'");
  await pool.query("ALTER TABLE citizens ADD COLUMN chronicle_done TEXT NOT NULL DEFAULT '[]'");
  await pool.query("ALTER TABLE citizens ADD COLUMN chronicle_claimed TEXT NOT NULL DEFAULT '[]'");
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999016, 'tujuh@test.local', 'warga_tujuh', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at, missions, chronicle_done, chronicle_claimed) VALUES (999016, 999016, 1, 1, 0, '{\"chat\":3,\"last_chat_counted\":1700000000000,\"claimed\":[\"energy\"],\"energy\":500,\"bread\":10}', '[\"claim\",\"train\"]', '[1]')");
  await resetVersion();
  await initDb();
  const prog16 = await pool.query('SELECT mkey, value FROM mission_progress WHERE citizen_id = 999016 ORDER BY mkey');
  check('Backfill: mission_progress chat=3 + last_chat_counted', prog16.rows.length === 2 && Number(prog16.rows.find((r) => r.mkey === 'chat')?.value) === 3 && Number(prog16.rows.find((r) => r.mkey === 'last_chat_counted')?.value) === 1700000000000, JSON.stringify(prog16.rows));
  const noDead = await pool.query("SELECT COUNT(*) AS n FROM mission_progress WHERE citizen_id = 999016 AND mkey IN ('energy', 'bread')");
  check('Backfill: kunci mati energy/bread TIDAK dipindah', Number(noDead.rows[0].n) === 0, `n=${noDead.rows[0].n}`);
  const claim16 = await pool.query('SELECT mkey FROM mission_claims WHERE citizen_id = 999016');
  check('Backfill: mission_claims berisi energy', claim16.rows.length === 1 && claim16.rows[0].mkey === 'energy', JSON.stringify(claim16.rows));
  const done16 = await pool.query('SELECT ckey FROM chronicle_done WHERE citizen_id = 999016 ORDER BY ckey');
  check('Backfill: chronicle_done berisi claim + train', done16.rows.length === 2 && done16.rows.map((r) => r.ckey).join(',') === 'claim,train', JSON.stringify(done16.rows));
  const claimCh16 = await pool.query('SELECT chapter FROM chronicle_claims WHERE citizen_id = 999016');
  check('Backfill: chronicle_claims berisi babak 1', claimCh16.rows.length === 1 && Number(claimCh16.rows[0].chapter) === 1, JSON.stringify(claimCh16.rows));
  const jsonCols2 = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('missions', 'chronicle_done', 'chronicle_claimed')");
  check('Migrasi: kolom JSON lama dihapus setelah backfill', jsonCols2.rowCount === 0, `n=${jsonCols2.rowCount}`);
  const ver16b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi ulang = 52', ver16b.rows[0]?.value === '75', `value=${ver16b.rows[0]?.value}`);
  // UNIQUE: klaim/tugas ganda ditolak di level database.
  let dupClaimRejected = false;
  try { await pool.query("INSERT INTO mission_claims (citizen_id, mkey, claimed_at) VALUES (999016, 'energy', 0)"); } catch { dupClaimRejected = true; }
  check('UNIQUE: klaim misi ganda ditolak', dupClaimRejected);
  let dupDoneRejected = false;
  try { await pool.query("INSERT INTO chronicle_done (citizen_id, ckey, done_at) VALUES (999016, 'claim', 0)"); } catch { dupDoneRejected = true; }
  check('UNIQUE: tugas kronik ganda ditolak', dupDoneRejected);
  await pool.query('DELETE FROM mission_progress WHERE citizen_id = 999016');
  await pool.query('DELETE FROM mission_claims WHERE citizen_id = 999016');
  await pool.query('DELETE FROM chronicle_done WHERE citizen_id = 999016');
  await pool.query('DELETE FROM chronicle_claims WHERE citizen_id = 999016');
  await pool.query('DELETE FROM citizens WHERE id = 999016');
  await pool.query('DELETE FROM users WHERE id = 999016');

  console.log('\n[17] Tahap 8 v4.2.0 — migrasi v17 (dedupe pemilu + article_views)');
  const avTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'article_views'");
  check('Tabel article_views ada', Number(avTbl.rows[0].n) === 1, `n=${avTbl.rows[0].n}`);
  const idxEl = await pool.query("SELECT COUNT(*) AS n FROM pg_indexes WHERE indexname = 'idx_elections_one_active'");
  check('Indeks unik parsial idx_elections_one_active ada', Number(idxEl.rows[0].n) === 1, `n=${idxEl.rows[0].n}`);
  const ver17 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver17.rows[0]?.value === '75', `value=${ver17.rows[0]?.value}`);
  // Migrasi dedup: negara uji + 2 pemilu presiden terjadwal ganda (tanpa
  // indeks), lalu resetVersion + initDb → tersisa 1 (id terkecil) + indeks kembali.
  const c8 = await pool.query("INSERT INTO country (name) VALUES ('Negara Delapan') RETURNING id");
  const c8id = c8.rows[0].id;
  await pool.query('DROP INDEX IF EXISTS idx_elections_one_active');
  await pool.query("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','scheduled',1000000000000,1000000001000,$1,0)", [c8id]);
  await pool.query("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','scheduled',1000000000001,1000000001001,$1,0)", [c8id]);
  await pool.query("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','scheduled',1000000000002,1000000001002,$1,0)", [c8id]);
  const dupBefore = await pool.query("SELECT COUNT(*) AS n FROM elections WHERE country_id = $1 AND type = 'president' AND status = 'scheduled'", [c8id]);
  check('Sebelum migrasi: 2 pemilu presiden terjadwal ganda', Number(dupBefore.rows[0].n) === 2, `n=${dupBefore.rows[0].n}`);
  await resetVersion();
  await initDb();
  const dupAfter = await pool.query("SELECT id FROM elections WHERE country_id = $1 AND type = 'president' AND status IN ('scheduled','open') ORDER BY id", [c8id]);
  check('Migrasi dedup: tersisa 1 pemilu presiden (id terkecil)', dupAfter.rows.length === 1, `n=${dupAfter.rows.length}`);
  const idxEl2 = await pool.query("SELECT COUNT(*) AS n FROM pg_indexes WHERE indexname = 'idx_elections_one_active'");
  check('Migrasi: indeks unik dibuat kembali', Number(idxEl2.rows[0].n) === 1, `n=${idxEl2.rows[0].n}`);
  const ver17b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi ulang = 52', ver17b.rows[0]?.value === '75', `value=${ver17b.rows[0]?.value}`);
  // Indeks menolak pemilu aktif kedua secara langsung (bukan hanya via migrasi).
  let dupElRejected = false;
  try {
    await pool.query("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','scheduled',1000000000003,1000000001003,$1,0)", [c8id]);
  } catch { dupElRejected = true; }
  check('UNIQUE: pemilu presiden aktif kedua ditolak di level database', dupElRejected);
  // Race ensureElections di Postgres sungguhan (12× paralel via skrip probe).
  const racePg = await new Promise((resolve) => {
    const p = spawn('node', ['test/race-ensure-elections.mjs'], { cwd: ROOT, env: { ...process.env } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
  check('Race ensureElections 12× paralel di Postgres: tanpa pemilu ganda', racePg.code === 0, racePg.out.trim().slice(0, 200));
  // UNIQUE article_views: jejak baca ganda (warga+artikel+hari sama) ditolak.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999017, 'delapan@test.local', 'warga_delapan', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at) VALUES (999017, 999017, 1, 1, 0)");
  await pool.query("INSERT INTO newspapers (id, owner_id, name, created_at) VALUES (999017, 999017, 'Koran Delapan', 0)");
  await pool.query("INSERT INTO articles (id, newspaper_id, author_id, title, content, created_at) VALUES (999017, 999017, 999017, 'Artikel Delapan', 'Isi artikel delapan yang cukup panjang.', 0)");
  await pool.query("INSERT INTO article_views (article_id, citizen_id, day) VALUES (999017, 999017, '2026-11-28')");
  let dupViewRejected = false;
  try {
    await pool.query("INSERT INTO article_views (article_id, citizen_id, day) VALUES (999017, 999017, '2026-11-28')");
  } catch { dupViewRejected = true; }
  check('UNIQUE: jejak baca ganda (artikel+warga+hari sama) ditolak', dupViewRejected);
  const viewOk = await pool.query("SELECT COUNT(*) AS n FROM article_views WHERE article_id = 999017");
  check('article_views: tepat 1 baris setelah percobaan duplikat', Number(viewOk.rows[0].n) === 1, `n=${viewOk.rows[0].n}`);
  await pool.query('DELETE FROM article_views WHERE article_id = 999017');
  await pool.query('DELETE FROM articles WHERE id = 999017');
  await pool.query('DELETE FROM newspapers WHERE id = 999017');
  await pool.query('DELETE FROM citizens WHERE id = 999017');
  await pool.query('DELETE FROM users WHERE id = 999017');
  console.log('\n[18] v4.3.4 — eksploitasi XP: bump versi tidak mengalikan XP + rollback');
  // (a) Dua kenaikan SCHEMA_VERSION berurutan pada DB berisi pemain ber-XP:
  // XP harus TETAP (regresi insiden 28 Nov 2026 — migrateXpScale dulu
  // mengalikan XP ×20 di setiap bump).
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999018, 'xp18a@test.local', 'warga_xp_a', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999018, 999018, 3, 220, 100, 50, 500, 1, 1, 0)");
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999019, 'xp18b@test.local', 'warga_xp_b', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999019, 999019, 5, 234, 100, 50, 500, 1, 1, 0)");
  await resetVersion();
  await initDb();
  let xpA = await pool.query('SELECT level, xp FROM citizens WHERE id = 999018');
  check('Bump versi #1: XP warga A (220) tidak berubah', Number(xpA.rows[0].xp) === 220 && Number(xpA.rows[0].level) === 3, `Lv${xpA.rows[0].level} ${xpA.rows[0].xp} XP`);
  let xpB = await pool.query('SELECT level, xp FROM citizens WHERE id = 999019');
  check('Bump versi #1: XP warga B (234) tidak berubah', Number(xpB.rows[0].xp) === 234 && Number(xpB.rows[0].level) === 5, `Lv${xpB.rows[0].level} ${xpB.rows[0].xp} XP`);
  await resetVersion();
  await initDb();
  xpA = await pool.query('SELECT level, xp FROM citizens WHERE id = 999018');
  check('Bump versi #2: XP warga A (220) tetap tidak berubah', Number(xpA.rows[0].xp) === 220 && Number(xpA.rows[0].level) === 3, `Lv${xpA.rows[0].level} ${xpA.rows[0].xp} XP`);
  xpB = await pool.query('SELECT level, xp FROM citizens WHERE id = 999019');
  check('Bump versi #2: XP warga B (234) tetap tidak berubah', Number(xpB.rows[0].xp) === 234 && Number(xpB.rows[0].level) === 5, `Lv${xpB.rows[0].level} ${xpB.rows[0].xp} XP`);
  const ver18 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver18.rows[0]?.value === '75', `value=${ver18.rows[0]?.value}`);
  // (b) Rollback ujung-ke-ujung lewat rantai migrasi nyata: data terinflasi
  // -> resetVersion + initDb -> level/XP pulih; ulangi -> tidak berubah.
  await pool.query("DELETE FROM db_meta WHERE key = 'xp_rollback_2026_11_28'");
  const T0 = Date.parse('2026-11-28T01:00:00Z'); // 08:00 WIB 28 Nov 2026 — pagi kaskade
  // Vrix-verify: level 3, XP 1.760.000 (= 11 × 160.000), belum kaskade.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999020, 'xp18c@test.local', 'vrix_verify', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999020, 999020, 3, 1760000, 100, 50, 500, 1, 1, 0)");
  // Dieckmann-verify: kaskade dari (3, 220×8000+40) — hitung di JS.
  let dl = 3, dx = 220 * 8000 + 40;
  const gained = [];
  while (dx >= dl * 100) { dx -= dl * 100; dl += 1; gained.push(dl); }
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999021, 'xp18d@test.local', 'dieckmann_verify', 'x', 0)");
  await pool.query('INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999021, 999021, $1, $2, 100, 50, 500, 1, 1, 0)', [dl, dx]);
  for (const lv of gained) {
    await pool.query("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (999021, 'SISTEM', 'Naik Level!', $1, $2)", [`Selamat! Kamu mencapai Level ${lv}.`, T0]);
  }
  // Referral palsu: pengundang 999022 (emas 500, premium +2 hari),
  // pendaftar 999023 (level benar 2, emas 300, premium +1 hari).
  const nowMs = Date.now();
  await pool.query("INSERT INTO users (id, email, username, pass_hash, premium_until, created_at) VALUES (999022, 'xp18e@test.local', 'pengundang_verify', 'x', $1, 0)", [nowMs + 2 * 86400000 - 3600000]);
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999022, 999022, 5, 100, 100, 500, 500, 1, 1, 0)");
  let nl = 2, nx = 20 * 8000 + 40;
  const nGained = [];
  while (nx >= nl * 100) { nx -= nl * 100; nl += 1; nGained.push(nl); }
  await pool.query("INSERT INTO users (id, email, username, pass_hash, referred_by, premium_until, created_at) VALUES (999023, 'xp18f@test.local', 'pendaftar_verify', 'x', 999022, $1, 0)", [nowMs + 1 * 86400000 - 3600000]);
  await pool.query('INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999023, 999023, $1, $2, 100, 300, 500, 1, 1, 0)', [nl, nx]);
  for (const lv of nGained) {
    await pool.query("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (999023, 'SISTEM', 'Naik Level!', $1, $2)", [`Selamat! Kamu mencapai Level ${lv}.`, T0]);
  }
  await pool.query("INSERT INTO referral_pending (referrer_id, newcomer_id, status, created_at, paid_at, paid_day) VALUES (999022, 999023, 'paid', $1, $1, '2026-11-28')", [T0]);
  const premRefBefore = (await pool.query('SELECT premium_until FROM users WHERE id = 999022')).rows[0].premium_until;
  const premNewBefore = (await pool.query('SELECT premium_until FROM users WHERE id = 999023')).rows[0].premium_until;

  await resetVersion();
  await initDb();
  let v = await pool.query('SELECT level, xp FROM citizens WHERE id = 999020');
  check('Rollback (rantai nyata): Vrix Lv3, 1.760.000 XP -> Lv10, 220 XP', Number(v.rows[0].level) === 10 && Number(v.rows[0].xp) === 220, `Lv${v.rows[0].level} ${v.rows[0].xp} XP`);
  v = await pool.query('SELECT level, xp FROM citizens WHERE id = 999021');
  check('Rollback (rantai nyata): Dieckmann kaskade -> Lv10, 260 XP', Number(v.rows[0].level) === 10 && Number(v.rows[0].xp) === 260, `Lv${v.rows[0].level} ${v.rows[0].xp} XP`);
  v = await pool.query('SELECT level, xp, gold FROM citizens WHERE id = 999023');
  check('Rollback (rantai nyata): pendaftar Lv2 legit -> Lv10, 60 XP, emas tetap 300', Number(v.rows[0].level) === 10 && Number(v.rows[0].xp) === 60 && Number(v.rows[0].gold) === 300, `Lv${v.rows[0].level} ${v.rows[0].xp} XP emas=${v.rows[0].gold}`);
  v = await pool.query("SELECT status FROM referral_pending WHERE newcomer_id = 999023");
  check("Rollback (rantai nyata): payout referral TIDAK dibatalkan (tetap 'paid')", v.rows[0]?.status === 'paid', `status=${v.rows[0]?.status}`);
  v = await pool.query('SELECT premium_until FROM users WHERE id = 999022');
  check('Rollback (rantai nyata): premium pengundang tidak berubah', Number(v.rows[0].premium_until) === Number(premRefBefore), `premium_until=${v.rows[0].premium_until}`);
  v = await pool.query('SELECT premium_until FROM users WHERE id = 999023');
  check('Rollback (rantai nyata): premium pendaftar tidak berubah', Number(v.rows[0].premium_until) === Number(premNewBefore), `premium_until=${v.rows[0].premium_until}`);
  const marker18 = await pool.query("SELECT value FROM db_meta WHERE key = 'xp_rollback_2026_11_28'");
  check('Rollback (rantai nyata): penanda db_meta tertulis (3 diubah, 3 di Lv10)', marker18.rowCount === 1 && JSON.parse(marker18.rows[0].value).citizensChanged === 3 && JSON.parse(marker18.rows[0].value).flooredTo10 === 3, `changed=${marker18.rowCount ? JSON.parse(marker18.rows[0].value).citizensChanged : '?'} lantai10=${marker18.rowCount ? JSON.parse(marker18.rows[0].value).flooredTo10 : '?'}`);
  // Idempotensi lewat rantai nyata: resetVersion + initDb lagi.
  await resetVersion();
  await initDb();
  v = await pool.query('SELECT level, xp FROM citizens WHERE id = 999020');
  check('Idempotent (rantai nyata): Vrix tetap Lv10, 220 XP', Number(v.rows[0].level) === 10 && Number(v.rows[0].xp) === 220, `Lv${v.rows[0].level} ${v.rows[0].xp} XP`);
  v = await pool.query('SELECT level, xp FROM citizens WHERE id = 999021');
  check('Idempotent (rantai nyata): Dieckmann tetap Lv10, 260 XP', Number(v.rows[0].level) === 10 && Number(v.rows[0].xp) === 260, `Lv${v.rows[0].level} ${v.rows[0].xp} XP`);
  // Bersih-bersih.
  await pool.query('DELETE FROM notifications WHERE citizen_id IN (999018, 999019, 999020, 999021, 999022, 999023)');
  await pool.query('DELETE FROM referral_pending WHERE newcomer_id = 999023');
  await pool.query('DELETE FROM citizens WHERE id IN (999018, 999019, 999020, 999021, 999022, 999023)');
  await pool.query('DELETE FROM users WHERE id IN (999018, 999019, 999020, 999021, 999022, 999023)');

  console.log('\n[19] v4.4.0 — iklan berhadiah AdinPlay: tabel ad_tokens + ad_rewards');
  const tokTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'ad_tokens'");
  check('Tabel ad_tokens ada', Number(tokTbl.rows[0].n) === 1, `n=${tokTbl.rows[0].n}`);
  const rwTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'ad_rewards'");
  check('Tabel ad_rewards ada', Number(rwTbl.rows[0].n) === 1, `n=${rwTbl.rows[0].n}`);
  const ver19 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver19.rows[0]?.value === '75', `value=${ver19.rows[0].value}`);
  // Kolom + FK: token milik warga uji, hadiah tercatat, token terpakai.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999024, 'ads19@test.local', 'warga_ads', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999024, 999024, 1, 0, 100, 50, 500, 1, 1, 0)");
  await pool.query("INSERT INTO ad_tokens (token, citizen_id, expires_at, used_at) VALUES ('tok19', 999024, $1, NULL)", [Date.now() + 300000]);
  const tokRow = await pool.query("SELECT * FROM ad_tokens WHERE token = 'tok19'");
  check('Baris ad_tokens tersimpan (token + warga + masa berlaku)', tokRow.rowCount === 1 && Number(tokRow.rows[0].citizen_id) === 999024, `rows=${tokRow.rowCount}`);
  await pool.query("UPDATE ad_tokens SET used_at = $1 WHERE token = 'tok19'", [Date.now()]);
  await pool.query("INSERT INTO ad_rewards (citizen_id, gold, granted_at) VALUES (999024, 30, $1)", [Date.now()]);
  const rwRow = await pool.query('SELECT * FROM ad_rewards WHERE citizen_id = 999024');
  check('Baris ad_rewards tersimpan (warga + 30 emas + waktu)', rwRow.rowCount === 1 && Number(rwRow.rows[0].gold) === 30, `rows=${rwRow.rowCount}`);
  // FK: token untuk warga yang tidak ada ditolak.
  let fkRejected = false;
  try { await pool.query("INSERT INTO ad_tokens (token, citizen_id, expires_at, used_at) VALUES ('tok19x', 999999, 0, NULL)"); } catch { fkRejected = true; }
  check('FK ad_tokens.citizen_id menolak warga yang tidak ada', fkRejected);
  let fkRwRejected = false;
  try { await pool.query("INSERT INTO ad_rewards (citizen_id, gold, granted_at) VALUES (999999, 30, 0)"); } catch { fkRwRejected = true; }
  check('FK ad_rewards.citizen_id menolak warga yang tidak ada', fkRwRejected);
  await pool.query("DELETE FROM ad_tokens WHERE token IN ('tok19', 'tok19x')");
  await pool.query('DELETE FROM ad_rewards WHERE citizen_id = 999024');
  await pool.query('DELETE FROM citizens WHERE id = 999024');
  await pool.query('DELETE FROM users WHERE id = 999024');

  console.log('\n[20] v4.5.0 — kerja otomatis Premium 24 jam: kolom auto_work_*');
  const awCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'citizens' AND column_name LIKE 'auto_work_%'");
  const awNames = awCols.rows.map((r) => r.column_name).sort();
  check('Kolom auto_work_* ada di citizens (8 kolom)', JSON.stringify(awNames) === JSON.stringify(['auto_work_brutal_empty', 'auto_work_drinks', 'auto_work_last_at', 'auto_work_mode', 'auto_work_paused', 'auto_work_shifts', 'auto_work_started_at', 'auto_work_until']), awNames.join(','));
  const ver20 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver20.rows[0]?.value === '75', `value=${ver20.rows[0].value}`);
  // Nilai default 0 + tulis/baca status auto-work.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999025, 'aw20@test.local', 'warga_aw', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999025, 999025, 1, 0, 100, 50, 500, 1, 1, 0)");
  const awDef = await pool.query('SELECT auto_work_until, auto_work_shifts, auto_work_paused FROM citizens WHERE id = 999025');
  check('Default auto-work mati (until=0, shifts=0, paused=0)', Number(awDef.rows[0].auto_work_until) === 0 && Number(awDef.rows[0].auto_work_shifts) === 0 && Number(awDef.rows[0].auto_work_paused) === 0, JSON.stringify(awDef.rows[0]));
  await pool.query('UPDATE citizens SET auto_work_until = $1, auto_work_started_at = $1, auto_work_shifts = 3, auto_work_paused = 1, auto_work_last_at = $1 WHERE id = 999025', [Date.now()]);
  const awSet = await pool.query('SELECT auto_work_shifts, auto_work_paused FROM citizens WHERE id = 999025');
  check('Status auto-work tersimpan (shifts=3, paused=1)', Number(awSet.rows[0].auto_work_shifts) === 3 && Number(awSet.rows[0].auto_work_paused) === 1, JSON.stringify(awSet.rows[0]));
  await pool.query('DELETE FROM citizens WHERE id = 999025');
  await pool.query('DELETE FROM users WHERE id = 999025');

  console.log('\n[21] v4.6.0 — share link harian + stok perusahaan: kolom/tabel baru');
  const scCol = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'share_code'");
  check('Kolom citizens.share_code ada', Number(scCol.rows[0].n) === 1, `n=${scCol.rows[0].n}`);
  const csTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'company_stock'");
  check('Tabel company_stock ada', Number(csTbl.rows[0].n) === 1, `n=${csTbl.rows[0].n}`);
  const shTbl = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'share_clicks'");
  check('Tabel share_clicks ada', Number(shTbl.rows[0].n) === 1, `n=${shTbl.rows[0].n}`);
  const ver21 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver21.rows[0]?.value === '75', `value=${ver21.rows[0].value}`);
  // share_code unik (kode yang sama ditolak) — NULL tetap boleh ganda.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999026, 'sh21@test.local', 'warga_sh', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999026, 999026, 1, 0, 100, 50, 500, 1, 1, 0)");
  await pool.query("UPDATE citizens SET share_code = 'abc123def4' WHERE id = 999026");
  let dupCodeRejected = false;
  try {
    await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999027, 'sh21b@test.local', 'warga_sh2', 'x', 0)");
    await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, share_code, created_at) VALUES (999027, 999027, 1, 0, 100, 50, 500, 1, 1, 'abc123def4', 0)");
  } catch { dupCodeRejected = true; }
  check('share_code unik: kode yang sama ditolak', dupCodeRejected);
  // share_clicks: 1 IP = 1 klik/hari/link (UNIQUE owner+ip+day) + FK owner.
  await pool.query("INSERT INTO share_clicks (owner_id, ip, day, gold_given, created_at) VALUES (999026, '1.2.3.4', '2026-11-28', 10, 0)");
  let dupClickRejected = false;
  try { await pool.query("INSERT INTO share_clicks (owner_id, ip, day, gold_given, created_at) VALUES (999026, '1.2.3.4', '2026-11-28', 10, 0)"); } catch { dupClickRejected = true; }
  check('UNIQUE share_clicks(owner_id, ip, day): klik kedua IP yang sama di hari yang sama ditolak', dupClickRejected);
  let fkClickRejected = false;
  try { await pool.query("INSERT INTO share_clicks (owner_id, ip, day, gold_given, created_at) VALUES (999999, '1.2.3.4', '2026-11-28', 10, 0)"); } catch { fkClickRejected = true; }
  check('FK share_clicks.owner_id menolak warga yang tidak ada', fkClickRejected);
  // company_stock: satu baris per (perusahaan, komoditas) + FK.
  const com21 = await pool.query('SELECT id FROM commodities ORDER BY id LIMIT 1');
  const com21Id = Number(com21.rows[0].id);
  await pool.query("INSERT INTO companies (id, owner_id, name, type, region_id, created_at) VALUES (999026, 999026, 'Pabrik Tes 21', 'factory', 1, 0)");
  await pool.query('INSERT INTO company_stock (company_id, commodity_id, qty) VALUES (999026, $1, 25)', [com21Id]);
  let dupStockRejected = false;
  try { await pool.query('INSERT INTO company_stock (company_id, commodity_id, qty) VALUES (999026, $1, 5)', [com21Id]); } catch { dupStockRejected = true; }
  check('UNIQUE company_stock(company_id, commodity_id): baris kedua komoditas yang sama ditolak', dupStockRejected);
  const stockRow = await pool.query('SELECT qty FROM company_stock WHERE company_id = 999026 AND commodity_id = $1', [com21Id]);
  check('Baris company_stock tersimpan (qty 25)', Number(stockRow.rows[0]?.qty) === 25, `qty=${stockRow.rows[0]?.qty}`);
  await pool.query('DELETE FROM company_stock WHERE company_id = 999026');
  await pool.query('DELETE FROM companies WHERE id = 999026');
  await pool.query('DELETE FROM share_clicks WHERE owner_id = 999026');
  await pool.query('DELETE FROM citizens WHERE id IN (999026, 999027)');
  await pool.query('DELETE FROM users WHERE id IN (999026, 999027)');

  console.log('\n[22] v4.6.1 — REGRESI insiden 28 Nov 2026: initDb di skema lama (tanpa share_code) TIDAK crash');
  // Kondisi DB live saat v4.6.0 deploy (skema 20): kolom share_code belum
  // ada, tabel share belum ada, penanda versi 20. v4.6.0 crash-loop dengan
  // Postgres 42703 `column "share_code" does not exist` karena
  // CREATE UNIQUE INDEX idx_share_code di schema() jalan SEBELUM
  // migrateShareColumns menambah kolomnya (schema() dieksekusi duluan di
  // dalam transaksi migrasi). Tes-tes sebelumnya lolos karena memakai DB
  // segar — di sana CREATE TABLE citizens sudah berisi share_code.
  // Regresi ini MEMAKSA kondisi skema lama dulu, baru menjalankan initDb.
  await pool.query('DROP INDEX IF EXISTS idx_share_code');
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS share_code');
  await pool.query('DROP TABLE IF EXISTS company_stock');
  await pool.query('DROP TABLE IF EXISTS share_clicks');
  await pool.query("UPDATE db_meta SET value = '20' WHERE key = 'schema_version'");
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999028, 'sh22@test.local', 'warga_sh22', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES (999028, 999028, 1, 0, 100, 50, 500, 1, 1, 0)");
  const scBefore = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'share_code'");
  check('Sebelum migrasi: kolom share_code TIDAK ada (kondisi live v4.6.0)', Number(scBefore.rows[0].n) === 0, `n=${scBefore.rows[0].n}`);
  const verBefore = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Sebelum migrasi: penanda versi = 20 (skema lama)', verBefore.rows[0]?.value === '20', `value=${verBefore.rows[0]?.value}`);
  let initCrashed = null;
  try { await initDb(); } catch (e) { initCrashed = e; }
  check('initDb di skema lama TIDAK crash (regresi 42703)', initCrashed === null, initCrashed ? String(initCrashed.message || initCrashed).slice(0, 200) : '');
  const scAfter = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'share_code'");
  check('Setelah migrasi: kolom share_code ada', Number(scAfter.rows[0].n) === 1, `n=${scAfter.rows[0].n}`);
  const idx22 = await pool.query("SELECT COUNT(*) AS n FROM pg_indexes WHERE indexname = 'idx_share_code'");
  check('Setelah migrasi: indeks unik idx_share_code ada', Number(idx22.rows[0].n) === 1, `n=${idx22.rows[0].n}`);
  const cs22 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'company_stock'");
  check('Setelah migrasi: tabel company_stock ada', Number(cs22.rows[0].n) === 1, `n=${cs22.rows[0].n}`);
  const sh22 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'share_clicks'");
  check('Setelah migrasi: tabel share_clicks ada', Number(sh22.rows[0].n) === 1, `n=${sh22.rows[0].n}`);
  const ver22 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver22.rows[0]?.value === '75', `value=${ver22.rows[0].value}`);
  // Warga legacy selamat + initDb kedua (steady state) tetap jalan.
  const w22 = await pool.query('SELECT level, xp FROM citizens WHERE id = 999028');
  check('Warga legacy selamat dari migrasi (Lv1, 0 XP)', w22.rowCount === 1 && Number(w22.rows[0].level) === 1 && Number(w22.rows[0].xp) === 0, JSON.stringify(w22.rows[0] || {}));
  await initDb();
  const ver22b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('initDb ulang: versi tetap 48', ver22b.rows[0]?.value === '75', `value=${ver22b.rows[0].value}`);
  await pool.query('DELETE FROM citizens WHERE id = 999028');
  await pool.query('DELETE FROM users WHERE id = 999028');

  console.log('\n[23] v5.0.0 — ROLLBACK exploit gaji: clawback + clamp dari data live (threshold $100rb)');
  // Skenario live 28 Nov 2026, 11:42–11:47 WIB (angka snapshot, migrasi
  // menghitung ulang dari tabel — TIDAK hardcode): hanya 2 warga di atas
  // $1 jt USD — LIO $2,15e28 dan kenzz $8,25e30 (keduanya usd ==
  // total_salary persis: seluruh USD dari gaji cetak). Batas sah teoretis
  // 2 hari game ≈ $56rb (28 shift/hari × $1000 × 2 hari) → flag $100rb.
  // Emas mereka kecil (LIO 215, kenzz ~0) → emas TIDAK disentuh.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999030, 'w23_owner@test.local', 'w23_owner', 'x', 0),
    (999031, 'w23_lio@test.local', 'w23_lio', 'x', 0),
    (999032, 'w23_kenzz@test.local', 'w23_kenzz', 'x', 0),
    (999033, 'w23_yawn@test.local', 'w23_yawn', 'x', 0),
    (999034, 'w23_spent@test.local', 'w23_spent', 'x', 0),
    (999035, 'w23_rich@test.local', 'w23_rich', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES
    (999030, 999030, 5, 0, 100, 0, 1e12, 1e12, 2, 2, 0),
    (999031, 999031, 5, 0, 100, 215.77, 2.1473247e28, 2.1473247e28, 2, 2, 0),
    (999032, 999032, 5, 0, 100, 0, 8.251366e30, 8.251366e30, 2, 2, 0),
    (999033, 999033, 5, 0, 100, 0, 6014, 5464, 2, 2, 0),
    (999034, 999034, 5, 0, 100, 0, 500, 5e15, 2, 2, 0),
    (999035, 999035, 5, 0, 100, 0, 5000, 0, 2, 2, 0)`);
  await pool.query(`INSERT INTO companies (id, owner_id, name, about, type, region_id, resource, created_at) VALUES
    (999040, 999030, 'PT.Makmur TBK', '', 'resource', 2, 'Besi Mentah', 0),
    (999041, 999035, 'PT Kaya', '', 'resource', 2, 'Besi Mentah', 0)`);
  await pool.query(`INSERT INTO jobs (id, company_id, is_admin, title, salary, salary_type, resource, pay_qty, level_min, tier, seats, seats_taken, region_id, description, created_at) VALUES
    (999042, 999040, 0, 'PT.Makmur TBK', 5.464481e27, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji rollback', 0),
    (999043, 999040, 0, 'PT.Linting TBK', 5.464481e22, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji rollback', 0),
    (999044, 999040, 0, 'Operator Wajar', 100, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji rollback', 0),
    (999045, 999041, 0, 'Operator Kaya', 3000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji rollback', 0),
    (999046, NULL, 1, 'Pekerja Gudang Pelabuhan', 48, 'goods', 'Besi Mentah', 44, 1, 1, 0, 0, 2, 'ADMIN', 0)`);
  await pool.query('UPDATE citizens SET job_id = 999042 WHERE id = 999031');
  await pool.query('UPDATE citizens SET job_id = 999042 WHERE id = 999032');
  // Paksa migrasi penuh skema 23: hapus penanda wage-rollback + turunkan versi.
  await pool.query("DELETE FROM db_meta WHERE key = 'wage_rollback_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '22' WHERE key = 'schema_version'");
  let rbCrashed = null;
  try { await initDb(); } catch (e) { rbCrashed = e; }
  check('initDb dengan DB tereksploitasi TIDAK crash', rbCrashed === null, rbCrashed ? String(rbCrashed.message || rbCrashed).slice(0, 200) : '');
  const qCit = async (id) => (await pool.query('SELECT usd, total_salary, gold FROM citizens WHERE id = $1', [id])).rows[0];
  const lio23 = await qCit(999031);
  check('Clawback LIO: usd 2,15e28 → 100.000 (batas sah)', Math.abs(Number(lio23.usd) - 100000) < 0.01, `usd=${lio23.usd}`);
  check('Clawback LIO: total_salary dikoreksi ke 100.000', Math.abs(Number(lio23.total_salary) - 100000) < 0.01, `total_salary=${lio23.total_salary}`);
  check('Clawback LIO: emas TIDAK disentuh (215,77)', Math.abs(Number(lio23.gold) - 215.77) < 0.01, `gold=${lio23.gold}`);
  const kz23 = await qCit(999032);
  check('Clawback kenzz: usd 8,25e30 → 100.000', Math.abs(Number(kz23.usd) - 100000) < 0.01, `usd=${kz23.usd}`);
  check('Clawback kenzz: total_salary dikoreksi ke 100.000', Math.abs(Number(kz23.total_salary) - 100000) < 0.01, `total_salary=${kz23.total_salary}`);
  const sp23 = await qCit(999034);
  check('Clawback sudah-dibelanjakan: usd 500 → 0 (clamp, tidak negatif)', Math.abs(Number(sp23.usd)) < 0.01, `usd=${sp23.usd}`);
  check('Clawback sudah-dibelanjakan: total_salary tetap dikoreksi ke 100.000', Math.abs(Number(sp23.total_salary) - 100000) < 0.01, `total_salary=${sp23.total_salary}`);
  const ow23 = await qCit(999030);
  check('Clawback pemilik-eksploiter: usd 1e12 → 100.000', Math.abs(Number(ow23.usd) - 100000) < 0.01, `usd=${ow23.usd}`);
  const yw23 = await qCit(999033);
  check('Pekerja sah (total_salary 5464) TIDAK disentuh', Math.abs(Number(yw23.usd) - 6014) < 0.01 && Math.abs(Number(yw23.total_salary) - 5464) < 0.01, `usd=${yw23.usd} total_salary=${yw23.total_salary}`);
  const rc23 = await qCit(999035);
  check('Pemilik kaya normal (usd 5000) TIDAK disentuh', Math.abs(Number(rc23.usd) - 5000) < 0.01, `usd=${rc23.usd}`);
  const qJob = async (id) => Number((await pool.query('SELECT salary FROM jobs WHERE id = $1', [id])).rows[0].salary);
  check('Clamp PT.Makmur TBK: gaji 5,46e27 → 100.000 (saldo pemilik SETELAH clawback — urutan benar)', Math.abs(await qJob(999042) - 100000) < 0.01, `salary=${await qJob(999042)}`);
  check('Clamp PT.Linting TBK: gaji 5,46e22 → 100.000', Math.abs(await qJob(999043) - 100000) < 0.01, `salary=${await qJob(999043)}`);
  check('Lowongan wajar (100 ≤ saldo) TIDAK di-clamp', Math.abs(await qJob(999044) - 100) < 0.01, `salary=${await qJob(999044)}`);
  check('Lowongan pemilik kaya (3000 ≤ 5000) TIDAK di-clamp', Math.abs(await qJob(999045) - 3000) < 0.01, `salary=${await qJob(999045)}`);
  check('Lowongan ADMIN TIDAK di-clamp', Math.abs(await qJob(999046) - 48) < 0.01, `salary=${await qJob(999046)}`);
  const mk23 = await pool.query("SELECT value FROM db_meta WHERE key = 'wage_rollback_2026_11_28'");
  let sum23 = null;
  try { sum23 = JSON.parse(mk23.rows[0]?.value || 'null'); } catch {}
  check('Penanda migrasi wage-rollback tersimpan + ringkasan JSON', !!sum23 && typeof sum23 === 'object', `marker=${mk23.rowCount}`);
  check('Ringkasan: 4 warga di-clawback (pemilik + LIO + kenzz + sudah-dibelanjakan)', sum23?.citizensClawedBack >= 4 && (sum23?.clawedBack || []).some((x) => x.citizen === 'w23_lio') && (sum23?.clawedBack || []).some((x) => x.citizen === 'w23_kenzz'), `citizensClawedBack=${sum23?.citizensClawedBack}`);
  check('Ringkasan: sudah-dibelanjakan tercatat tak-terpulihkan (> 4e15)', (sum23?.clawedBack || []).some((x) => x.citizen === 'w23_spent' && x.unrecovered > 4e15), JSON.stringify((sum23?.clawedBack || []).find((x) => x.citizen === 'w23_spent')));
  check('Ringkasan: ≥2 lowongan di-clamp (Makmur + Linting)', sum23?.jobsClamped >= 2 && (sum23?.clamped || []).some((x) => x.job === 'PT.Makmur TBK'), `jobsClamped=${sum23?.jobsClamped}`);
  const ntf23 = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = 999031 AND title = 'Koreksi Saldo (Bug Gaji)'");
  check('Notifikasi SYSTEM ke LIO (1× Koreksi Saldo)', Number(ntf23.rows[0].n) === 1, `n=${ntf23.rows[0].n}`);
  const ntf23b = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = 999030 AND title = 'Upah lowongan dikoreksi (aturan gaji baru)'");
  check('Notifikasi SYSTEM ke pemilik per lowongan di-clamp (2×)', Number(ntf23b.rows[0].n) === 2, `n=${ntf23b.rows[0].n}`);
  // Idempotent: migrasi ulang (penanda masih ada) tidak menarik dua kali.
  await resetVersion();
  await initDb();
  const lio23b = await qCit(999031);
  check('Idempotent: LIO tetap 100.000 setelah initDb ulang', Math.abs(Number(lio23b.usd) - 100000) < 0.01 && Math.abs(Number(lio23b.total_salary) - 100000) < 0.01, `usd=${lio23b.usd}`);
  check('Idempotent: gaji Makmur tetap 100.000 setelah initDb ulang', Math.abs(await qJob(999042) - 100000) < 0.01, `salary=${await qJob(999042)}`);
  const ver23 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver23.rows[0]?.value === '75', `value=${ver23.rows[0]?.value}`);
  await pool.query('DELETE FROM jobs WHERE id IN (999042, 999043, 999044, 999045, 999046)');
  await pool.query('DELETE FROM companies WHERE id IN (999040, 999041)');
  await pool.query('DELETE FROM notifications WHERE citizen_id IN (999030, 999031, 999032, 999033, 999034, 999035)');
  await pool.query('DELETE FROM citizens WHERE id IN (999030, 999031, 999032, 999033, 999034, 999035)');
  await pool.query('DELETE FROM users WHERE id IN (999030, 999031, 999032, 999033, 999034, 999035)');

  console.log('\n[24] v5.0.0 — REGRESI 42P18: GET /api/share di Postgres sungguhan (bukan SQLite)');
  // Bug live 28 Nov 2026, 11:27–11:34 WIB: GET /api/share 500 di setiap
  // request — Postgres 42P18 `could not determine data type of parameter
  // $2` di shareStatsFor (`? IS NULL OR day = ?` dengan day=NULL untuk
  // statistik TOTAL). Tes e2e lolos karena jalan di SQLite (dinamis, tak
  // peduli tipe param). Regresi ini memanggil endpoint HTTP sungguhan
  // melawan Postgres — termasuk pemanggilan total (day NULL).
  const S_PORT = testPort(3467);
  const S_BASE = `http://127.0.0.1:${S_PORT}`;
  const sServer = spawn('node', ['server.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(S_PORT), DATABASE_URL, JWT_SECRET: 'pg-verify-share-secret', ADMIN_BOOTSTRAP_CODE: 'pg-verify-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let sServerLog = '';
  sServer.stdout.on('data', (d) => { sServerLog += d; });
  sServer.stderr.on('data', (d) => { sServerLog += d; });
  const sStop = () => { try { sServer.kill('SIGTERM'); } catch {} };
  process.on('exit', sStop);
  let sUp = false;
  for (let i = 0; i < 40 && !sUp; i++) {
    await sleep(500);
    try { const rr = await fetch(S_BASE + '/api/world'); sUp = rr.ok; } catch {}
  }
  check('Server tes menyala (Postgres)', sUp);
  if (sUp) {
    class SClient {
      constructor() { this.cookie = ''; }
      async req(method, p, body) {
        const res = await fetch(S_BASE + p, {
          method,
          headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const setCookie = res.headers.get('set-cookie');
        if (setCookie) this.cookie = setCookie.split(';')[0];
        let data = null;
        try { data = await res.json(); } catch { data = {}; }
        return { status: res.status, data };
      }
      get(p) { return this.req('GET', p); }
      post(p, b) { return this.req('POST', p, b || {}); }
    }
    const S1 = new SClient();
    let rr = await S1.post('/api/auth/register', { email: 'share@pgverify.local', password: 'rahasia123', username: 'share_pgverify' });
    check('S1 mendaftar', rr.status === 200, `status=${rr.status}`);
    const s1me = await S1.get('/api/me');
    const s1Id = s1me.data.citizen.id;
    const s1GoldBefore = s1me.data.citizen.gold;
    rr = await S1.get('/api/share');
    check('GET /api/share di Postgres: 200 + kode 10 karakter (bukan 500 42P18)', rr.status === 200 && /^[a-hj-km-np-z2-9]{10}$/.test(rr.data.code || ''), `status=${rr.status} code=${rr.data.code} ${rr.data.error || ''}`);
    const shareCode24 = rr.data.code;
    check('GET /api/share: statistik total ada (panggilan day NULL)', rr.data.total && typeof rr.data.total.clicks === 'number', JSON.stringify(rr.data.total));
    rr = await S1.get('/api/share');
    check('GET /api/share kedua: 200, kode SAMA (idempotent)', rr.status === 200 && rr.data.code === shareCode24, `status=${rr.status} code=${rr.data.code}`);
    const click24 = await fetch(S_BASE + '/s/' + shareCode24, { headers: { 'X-Forwarded-For': '203.0.113.77' }, redirect: 'manual' });
    check('Klik publik /s/:code: redirect (bukan 500)', click24.status >= 300 && click24.status < 400, `status=${click24.status}`);
    // v7.0.0: komisi share kena pajak negara pemilik (tarif dibaca dari
    // /api/market — wilayah spawn acak, tarif bisa 0–5%).
    const rateS24 = (await S1.get('/api/market')).data.taxRate / 100;
    const shareNet24 = 10 - Math.round(10 * rateS24 * 100) / 100;
    const goldAfterClick = (await S1.get('/api/me')).data.citizen.gold;
    check('Klik publik: pemilik +10 emas kotor, bersih 10−pajak (v7.0.0)', Math.abs(goldAfterClick - (s1GoldBefore + shareNet24)) < 0.02, `gold=${goldAfterClick} (sebelum ${s1GoldBefore}) rate=${rateS24}`);
    rr = await S1.get('/api/share');
    check('Statistik setelah klik: 1 klik, 10 emas hari ini', rr.status === 200 && rr.data.today?.clicks === 1 && rr.data.today?.gold === 10, JSON.stringify(rr.data.today));
    const click24b = await fetch(S_BASE + '/s/' + shareCode24, { headers: { 'X-Forwarded-For': '203.0.113.77' }, redirect: 'manual' });
    check('Klik kedua IP yang sama: redirect, tanpa emas tambahan', click24b.status >= 300 && click24b.status < 400 && Math.abs((await S1.get('/api/me')).data.citizen.gold - (s1GoldBefore + shareNet24)) < 0.02, `status=${click24b.status}`);
    const bad24 = await fetch(S_BASE + '/s/kode-salah-123', { redirect: 'manual' });
    check('Kode share salah → 404', bad24.status === 404, `status=${bad24.status}`);
    check('Log server: TIDAK ada error 42P18 untuk /api/share', !/42P18/.test(sServerLog), sServerLog.slice(0, 200));
    await pool.query('DELETE FROM share_clicks WHERE owner_id = $1', [s1Id]);
    await pool.query('DELETE FROM inventory WHERE citizen_id = $1', [s1Id]);
    await pool.query('DELETE FROM notifications WHERE citizen_id = $1', [s1Id]);
    await pool.query('DELETE FROM citizens WHERE id = $1', [s1Id]);
    await pool.query("DELETE FROM users WHERE email = 'share@pgverify.local'");
    sStop();
  } else {
    console.log(sServerLog);
    sStop();
  }

  console.log('\n[25] v5.0.1 — DEDUP lowongan: 9 lowongan identik kenzz jadi 1, yang dipegang selamat');
  // Skenario live 28 Nov 2026 (laporan Vincent): kenzz membuka 9 lowongan
  // "Kerja" identik; rollback v5.0.0 men-clamp kesembilan-nya ke $100.000.
  // Migrasi job-dedup HARUS jalan SETELAH wage-rollback (gaji baru identik
  // setelah di-clamp) dan HANYA menghapus baris yang kursinya kosong DAN
  // tidak sedang dipegang warga (job 57 live milik kenzz sendiri).
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999050, 'w25_owner@test.local', 'w25_owner', 'x', 0),
    (999051, 'w25_holder@test.local', 'w25_holder', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES
    (999050, 999050, 5, 0, 100, 0, 5000, 0, 2, 2, 0),
    (999051, 999051, 5, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query(`INSERT INTO companies (id, owner_id, name, about, type, region_id, resource, created_at) VALUES
    (999060, 999050, 'PT Dedup', '', 'resource', 2, 'Besi Mentah', 0)`);
  await pool.query(`INSERT INTO jobs (id, company_id, is_admin, title, salary, salary_type, resource, pay_qty, level_min, tier, seats, seats_taken, region_id, description, created_at) VALUES
    (999061, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 1, 2, 'uji dedup', 0),
    (999062, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999063, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999064, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999065, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999066, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999067, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999068, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999069, 999060, 0, 'Kerja', 100000, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999071, 999060, 0, 'Kerja', 500, 'fixed', '', 0, 1, 1, 4, 2, 2, 'uji dedup', 0),
    (999072, 999060, 0, 'Kerja', 500, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999073, 999060, 0, 'Satpam', 100, 'fixed', '', 0, 1, 1, 4, 0, 2, 'uji dedup', 0),
    (999074, NULL, 1, 'Kerja', 100000, 'goods', 'Besi Mentah', 44, 1, 1, 0, 0, 2, 'ADMIN', 0)`);
  // Lowongan 999061 sedang dipegang warga (analog job 57 kenzz di live).
  await pool.query('UPDATE citizens SET job_id = 999061 WHERE id = 999051');
  // Paksa migrasi penuh skema 24: hapus penanda dedup + turunkan versi.
  await pool.query("DELETE FROM db_meta WHERE key = 'job_dedup_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '23' WHERE key = 'schema_version'");
  await initDb();
  const g1 = await pool.query("SELECT id FROM jobs WHERE company_id = 999060 AND title = 'Kerja' AND salary = 100000 ORDER BY id");
  check('Dedup: 9 lowongan identik $100.000 jadi 1', g1.rows.length === 1, `tersisa=${g1.rows.length}`);
  check('Dedup: yang tersisa adalah yang sedang dipegang warga (999061)', g1.rows[0]?.id === 999061, `id=${g1.rows[0]?.id}`);
  const holder25 = await pool.query('SELECT job_id FROM citizens WHERE id = 999051');
  check('Dedup: pemegang TIDAK kehilangan pekerjaannya (job_id tetap 999061)', Number(holder25.rows[0]?.job_id) === 999061, `job_id=${holder25.rows[0]?.job_id}`);
  const g2 = await pool.query("SELECT id, seats_taken FROM jobs WHERE company_id = 999060 AND title = 'Kerja' AND salary = 500 ORDER BY id");
  check('Dedup: grup kedua (kursi terisi) tersisa 1 — yang kursinya terisi (999071)', g2.rows.length === 1 && g2.rows[0]?.id === 999071, `tersisa=${JSON.stringify(g2.rows)}`);
  const ctrl25 = await pool.query('SELECT COUNT(*) AS n FROM jobs WHERE id IN (999073, 999074)');
  check('Dedup: lowongan unik + lowongan ADMIN tidak tersentuh', Number(ctrl25.rows[0].n) === 2, `n=${ctrl25.rows[0].n}`);
  const mark25 = await pool.query("SELECT value FROM db_meta WHERE key = 'job_dedup_2026_11_28'");
  const mark25j = JSON.parse(mark25.rows[0]?.value || '{}');
  check('Dedup: penanda tersimpan (9 dihapus, 2 grup dibersihkan)', mark25j.jobsDeleted === 9 && mark25j.groupsCleaned === 2, JSON.stringify(mark25j));
  const notif25 = await pool.query("SELECT content FROM notifications WHERE citizen_id = 999050 AND title = 'Lowongan duplikat dibersihkan'");
  check('Dedup: pemilik mendapat 1 notifikasi (9 lowongan dihapus)', notif25.rows.length === 1 && /9 lowongan duplikat/.test(notif25.rows[0]?.content || ''), `n=${notif25.rows.length}`);
  const ver25 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver25.rows[0]?.value === '75', `value=${ver25.rows[0]?.value}`);
  // Idempotensi: migrasi kedua tidak menghapus apa-apa lagi.
  await pool.query("UPDATE db_meta SET value = '23' WHERE key = 'schema_version'");
  await initDb();
  const g1b = await pool.query("SELECT COUNT(*) AS n FROM jobs WHERE company_id = 999060 AND title = 'Kerja' AND salary = 100000");
  check('Dedup idempotent: initDb kedua tidak menghapus lagi', Number(g1b.rows[0].n) === 1, `n=${g1b.rows[0].n}`);
  await pool.query('DELETE FROM jobs WHERE id IN (999061, 999071, 999073, 999074)');
  await pool.query('DELETE FROM notifications WHERE citizen_id = 999050');
  await pool.query('DELETE FROM companies WHERE id = 999060');
  await pool.query('DELETE FROM citizens WHERE id IN (999050, 999051)');
  await pool.query("DELETE FROM users WHERE email IN ('w25_owner@test.local', 'w25_holder@test.local')");

  console.log('\n[26] v5.2.0 — Tutorial awal: kolom tutorial_done + backfill warga lama');
  // Warga "lama" (dibuat sebelum migrasi): sisipkan dulu, lalu paksa
  // migrasi penuh skema 27 dengan menghapus kolom + menurunkan versi.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999080, 'w26_old@test.local', 'w26_old', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999080, 999080, 3, 0, 100, 0, 500, 2, 2, 0)`);
  await pool.query('ALTER TABLE citizens DROP COLUMN tutorial_done');
  await pool.query("DELETE FROM db_meta WHERE key = 'tutorial_backfill_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '24' WHERE key = 'schema_version'");
  await initDb();
  const col26 = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'tutorial_done'");
  check('Migrasi: kolom tutorial_done ada (default 0)', col26.rowCount === 1 && String(col26.rows[0]?.column_default) === '0', `default=${col26.rows[0]?.column_default}`);
  const old26 = await pool.query('SELECT tutorial_done FROM citizens WHERE id = 999080');
  check('Backfill: warga LAMA ditandai selesai (tutorial_done = 1)', Number(old26.rows[0]?.tutorial_done) === 1, `tutorial_done=${old26.rows[0]?.tutorial_done}`);
  const ver26 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver26.rows[0]?.value === '75', `value=${ver26.rows[0]?.value}`);
  const mark26 = await pool.query("SELECT value FROM db_meta WHERE key = 'tutorial_backfill_2026_11_28'");
  check('Backfill: penanda tersimpan', mark26.rowCount === 1, `value=${mark26.rows[0]?.value}`);
  // Warga BARU (dibuat setelah migrasi): default 0 → melihat overlay.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999081, 'w26_new@test.local', 'w26_new', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999081, 999081, 1, 0, 100, 50, 500, 2, 2, 0)`);
  const new26 = await pool.query('SELECT tutorial_done FROM citizens WHERE id = 999081');
  check('Warga BARU: tutorial_done default 0 (melihat overlay)', Number(new26.rows[0]?.tutorial_done) === 0, `tutorial_done=${new26.rows[0]?.tutorial_done}`);
  // Idempotensi: migrasi kedua (paksa via reset versi) tidak menandai
  // warga baru sebagai selesai — backfill dijaga penanda, sekali saja.
  await pool.query("UPDATE db_meta SET value = '24' WHERE key = 'schema_version'");
  await initDb();
  const new26b = await pool.query('SELECT tutorial_done FROM citizens WHERE id = 999081');
  check('Idempotent: migrasi ulang TIDAK menandai warga baru (tetap 0)', Number(new26b.rows[0]?.tutorial_done) === 0, `tutorial_done=${new26b.rows[0]?.tutorial_done}`);
  const old26b = await pool.query('SELECT tutorial_done FROM citizens WHERE id = 999080');
  check('Idempotent: warga lama tetap 1', Number(old26b.rows[0]?.tutorial_done) === 1, `tutorial_done=${old26b.rows[0]?.tutorial_done}`);
  await pool.query('DELETE FROM citizens WHERE id IN (999080, 999081)');
  await pool.query("DELETE FROM users WHERE email IN ('w26_old@test.local', 'w26_new@test.local')");

  console.log('\n[27] v5.3.0 — Banner AdSense: kolom kind di ad_tokens + ad_rewards');
  // Paksa migrasi penuh skema 28 dengan menghapus kolom kind + menurunkan versi.
  await pool.query('ALTER TABLE ad_tokens DROP COLUMN kind');
  await pool.query('ALTER TABLE ad_rewards DROP COLUMN kind');
  await pool.query("UPDATE db_meta SET value = '25' WHERE key = 'schema_version'");
  await initDb();
  const colT27 = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'ad_tokens' AND column_name = 'kind'");
  check('Migrasi: ad_tokens.kind ada (default video)', colT27.rowCount === 1 && String(colT27.rows[0]?.column_default) === "'video'::text", `default=${colT27.rows[0]?.column_default}`);
  const colR27 = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'ad_rewards' AND column_name = 'kind'");
  check('Migrasi: ad_rewards.kind ada (default video)', colR27.rowCount === 1 && String(colR27.rows[0]?.column_default) === "'video'::text", `default=${colR27.rows[0]?.column_default}`);
  const ver27 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver27.rows[0]?.value === '75', `value=${ver27.rows[0]?.value}`);
  // Grant lama (tanpa kind eksplisit) tetap 'video'.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999090, 'w27@test.local', 'w27', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999090, 999090, 1, 0, 100, 50, 500, 2, 2, 0)`);
  await pool.query("INSERT INTO ad_rewards (citizen_id, gold, granted_at) VALUES (999090, 30, $1)", [Date.now()]);
  const old27 = await pool.query("SELECT kind FROM ad_rewards WHERE citizen_id = 999090");
  check('Grant lama tanpa kind → default video', old27.rows[0]?.kind === 'video', `kind=${old27.rows[0]?.kind}`);
  // Grant banner tercatat kind=banner; hitung per jenis.
  await pool.query("INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (999090, 15, $1, 'banner')", [Date.now()]);
  const cnt27 = await pool.query("SELECT kind, COUNT(*) AS n FROM ad_rewards WHERE citizen_id = 999090 GROUP BY kind ORDER BY kind");
  check('Hitung grant per kind (1 video + 1 banner)', cnt27.rowCount === 2 && Number(cnt27.rows[0]?.n) === 1 && Number(cnt27.rows[1]?.n) === 1, JSON.stringify(cnt27.rows));
  // FK tetap berlaku untuk grant banner.
  let fk27 = false;
  try { await pool.query("INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (999999, 15, 0, 'banner')"); } catch { fk27 = true; }
  check('FK ad_rewards.citizen_id menolak grant banner warga yang tidak ada', fk27);
  // Idempotensi: migrasi ulang tidak menduplikat kolom kind.
  await pool.query("UPDATE db_meta SET value = '25' WHERE key = 'schema_version'");
  await initDb();
  const colR27b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'ad_rewards' AND column_name = 'kind'");
  check('Idempotent: migrasi ulang tidak menduplikat kolom kind', Number(colR27b.rows[0]?.n) === 1, `n=${colR27b.rows[0]?.n}`);
  await pool.query('DELETE FROM ad_rewards WHERE citizen_id = 999090');
  await pool.query('DELETE FROM citizens WHERE id = 999090');
  await pool.query("DELETE FROM users WHERE email = 'w27@test.local'");

  console.log('\n[28] v5.3.0 — Conversion tracking: kolom first_shift_done');
  // Paksa migrasi penuh skema 28 dengan menghapus kolom + menurunkan versi.
  await pool.query('ALTER TABLE citizens DROP COLUMN first_shift_done');
  await pool.query("UPDATE db_meta SET value = '26' WHERE key = 'schema_version'");
  await initDb();
  const col28 = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'first_shift_done'");
  check('Migrasi: kolom first_shift_done ada (default 0)', col28.rowCount === 1 && String(col28.rows[0]?.column_default) === '0', `default=${col28.rows[0]?.column_default}`);
  const ver28 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver28.rows[0]?.value === '75', `value=${ver28.rows[0]?.value}`);
  // Warga baru: default 0 (belum pernah shift).
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999091, 'w28@test.local', 'w28', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999091, 999091, 1, 0, 100, 50, 500, 2, 2, 0)`);
  const new28 = await pool.query('SELECT first_shift_done FROM citizens WHERE id = 999091');
  check('Warga baru: first_shift_done default 0', Number(new28.rows[0]?.first_shift_done) === 0, `first_shift_done=${new28.rows[0]?.first_shift_done}`);
  // UPDATE bersyarat (pola handler shift): hanya satu yang menang.
  const upd28 = await pool.query('UPDATE citizens SET first_shift_done = 1 WHERE id = 999091 AND first_shift_done = 0');
  check('UPDATE bersyarat pertama mengubah 1 baris', upd28.rowCount === 1, `rowCount=${upd28.rowCount}`);
  const upd28b = await pool.query('UPDATE citizens SET first_shift_done = 1 WHERE id = 999091 AND first_shift_done = 0');
  check('UPDATE bersyarat kedua mengubah 0 baris (sudah 1)', upd28b.rowCount === 0, `rowCount=${upd28b.rowCount}`);
  // Idempotensi: migrasi ulang tidak menduplikat kolom.
  await pool.query("UPDATE db_meta SET value = '26' WHERE key = 'schema_version'");
  await initDb();
  const col28b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'first_shift_done'");
  check('Idempotent: migrasi ulang tidak menduplikat kolom', Number(col28b.rows[0]?.n) === 1, `n=${col28b.rows[0]?.n}`);
  await pool.query('DELETE FROM citizens WHERE id = 999091');
  await pool.query("DELETE FROM users WHERE email = 'w28@test.local'");

  console.log('\n[29] v5.4.0 — Chat belum dibaca: tabel chat_read (skema 28)');
  // Paksa migrasi penuh skema 28 dengan menghapus tabel + menurunkan versi.
  await pool.query('DROP TABLE IF EXISTS chat_read CASCADE');
  await pool.query("UPDATE db_meta SET value = '27' WHERE key = 'schema_version'");
  await initDb();
  const tbl29 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'chat_read'");
  check('Migrasi: tabel chat_read ada', Number(tbl29.rows[0]?.n) === 1, `n=${tbl29.rows[0]?.n}`);
  const ver29 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver29.rows[0]?.value === '75', `value=${ver29.rows[0]?.value}`);
  // UPSERT jejak baca (pola endpoint /api/chat/read).
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999092, 'w29@test.local', 'w29', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999092, 999092, 1, 0, 100, 50, 500, 2, 2, 0)`);
  await pool.query(`INSERT INTO chat_read (citizen_id, room, last_read_at) VALUES (999092, 'global', 1000)
    ON CONFLICT (citizen_id, room) DO UPDATE SET last_read_at = excluded.last_read_at`);
  const read29 = await pool.query("SELECT last_read_at FROM chat_read WHERE citizen_id = 999092 AND room = 'global'");
  check('UPSERT pertama menyimpan last_read_at', Number(read29.rows[0]?.last_read_at) === 1000, `last_read_at=${read29.rows[0]?.last_read_at}`);
  await pool.query(`INSERT INTO chat_read (citizen_id, room, last_read_at) VALUES (999092, 'global', 2000)
    ON CONFLICT (citizen_id, room) DO UPDATE SET last_read_at = excluded.last_read_at`);
  const read29b = await pool.query("SELECT COUNT(*) AS n, MAX(last_read_at) AS m FROM chat_read WHERE citizen_id = 999092 AND room = 'global'");
  check('UPSERT kedua menimpa (tetap 1 baris, nilai baru)', Number(read29b.rows[0]?.n) === 1 && Number(read29b.rows[0]?.m) === 2000, JSON.stringify(read29b.rows[0]));
  // FK: jejak baca warga yang tidak ada ditolak.
  let fk29 = false;
  try { await pool.query("INSERT INTO chat_read (citizen_id, room, last_read_at) VALUES (999999, 'global', 0)"); } catch { fk29 = true; }
  check('FK chat_read.citizen_id menolak warga yang tidak ada', fk29);
  // Idempotensi: migrasi ulang tidak menduplikat tabel.
  await pool.query("UPDATE db_meta SET value = '27' WHERE key = 'schema_version'");
  await initDb();
  const tbl29b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'chat_read'");
  check('Idempotent: migrasi ulang tidak menduplikat tabel', Number(tbl29b.rows[0]?.n) === 1, `n=${tbl29b.rows[0]?.n}`);
  await pool.query('DELETE FROM chat_read WHERE citizen_id = 999092');
  await pool.query('DELETE FROM citizens WHERE id = 999092');
  await pool.query("DELETE FROM users WHERE email = 'w29@test.local'");

  console.log('\n[30] v5.5.0 — Lupa Password: tabel password_resets + kolom users.pw_reset_required (skema 29)');
  // Paksa migrasi penuh skema 29 dengan menghapus tabel + kolom + menurunkan versi.
  await pool.query('DROP TABLE IF EXISTS password_resets CASCADE');
  await pool.query('ALTER TABLE users DROP COLUMN IF EXISTS pw_reset_required');
  await pool.query("UPDATE db_meta SET value = '28' WHERE key = 'schema_version'");
  await initDb();
  const tbl30 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'password_resets'");
  check('Migrasi: tabel password_resets ada', Number(tbl30.rows[0]?.n) === 1, `n=${tbl30.rows[0]?.n}`);
  const col30 = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'pw_reset_required'");
  check('Migrasi: kolom pw_reset_required ada (default 0)', col30.rowCount === 1 && String(col30.rows[0]?.column_default) === '0', `default=${col30.rows[0]?.column_default}`);
  const ver30 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver30.rows[0]?.value === '75', `value=${ver30.rows[0]?.value}`);
  // Pengguna baru: default 0 (tidak wajib ganti password).
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999093, 'w30@test.local', 'w30', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999093, 999093, 1, 0, 100, 50, 500, 2, 2, 0)`);
  const new30 = await pool.query('SELECT pw_reset_required FROM users WHERE id = 999093');
  check('Pengguna baru: pw_reset_required default 0', Number(new30.rows[0]?.pw_reset_required) === 0, `pw_reset_required=${new30.rows[0]?.pw_reset_required}`);
  // Baris permintaan reset bisa dibuat (status approved + belum kedaluwarsa).
  const future30 = Date.now() + 3 * 24 * 60 * 60 * 1000;
  const ins30 = await pool.query(`INSERT INTO password_resets (user_id, token_hash, note, status, created_at, expires_at)
    VALUES (999093, 'hash30', 'w30', 'approved', ${Date.now()}, ${future30}) RETURNING id`);
  const prId30 = ins30.rows[0]?.id;
  check('INSERT password_resets (approved) berhasil', !!prId30, `id=${prId30}`);
  // Konsumsi sekali pakai (pola reset-login): UPDATE bersyarat — pertama
  // menang (1 baris), kedua kalah (0 baris, sudah 'used').
  const use30 = await pool.query(`UPDATE password_resets SET status = 'used', used_at = ${Date.now()} WHERE id = ${prId30} AND status = 'approved' AND expires_at > ${Date.now()}`);
  check('UPDATE bersyarat pertama mengonsumsi 1 baris', use30.rowCount === 1, `rowCount=${use30.rowCount}`);
  const use30b = await pool.query(`UPDATE password_resets SET status = 'used', used_at = ${Date.now()} WHERE id = ${prId30} AND status = 'approved' AND expires_at > ${Date.now()}`);
  check('UPDATE bersyarat kedua mengubah 0 baris (sudah used)', use30b.rowCount === 0, `rowCount=${use30b.rowCount}`);
  // FK: permintaan untuk pengguna yang tidak ada ditolak.
  let fk30 = false;
  try { await pool.query("INSERT INTO password_resets (user_id, token_hash, status, created_at, expires_at) VALUES (999999, 'x', 'pending', 0, 0)"); } catch { fk30 = true; }
  check('FK password_resets.user_id menolak pengguna yang tidak ada', fk30);
  // CHECK status: nilai di luar daftar ditolak.
  let ck30 = false;
  try { await pool.query("INSERT INTO password_resets (user_id, token_hash, status, created_at, expires_at) VALUES (999093, 'x', 'aneh', 0, 0)"); } catch { ck30 = true; }
  check('CHECK status menolak nilai di luar pending/approved/rejected/used', ck30);
  // Idempotensi: migrasi ulang tidak menduplikat tabel/kolom.
  await pool.query("UPDATE db_meta SET value = '28' WHERE key = 'schema_version'");
  await initDb();
  const tbl30b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'password_resets'");
  check('Idempotent: migrasi ulang tidak menduplikat tabel', Number(tbl30b.rows[0]?.n) === 1, `n=${tbl30b.rows[0]?.n}`);
  const col30b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'pw_reset_required'");
  check('Idempotent: migrasi ulang tidak menduplikat kolom', Number(col30b.rows[0]?.n) === 1, `n=${col30b.rows[0]?.n}`);
  await pool.query('DELETE FROM password_resets WHERE user_id = 999093');
  await pool.query('DELETE FROM citizens WHERE id = 999093');
  await pool.query("DELETE FROM users WHERE email = 'w30@test.local'");

  console.log('\n[31] v5.7.0 — Perang antar-negara, pendudukan, petisi pemilu partai (skema 30)');
  // Fixture warga uji (dipakai FK aliansi/petisi) + satu negara bernama lama.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999094, 'w31@test.local', 'w31', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999094, 999094, 1, 0, 100, 50, 500, 2, 2, 0)`);
  await pool.query("INSERT INTO country (id, name, founder_id) VALUES (999040, 'Negara Lama', 999094) ON CONFLICT (id) DO UPDATE SET name = 'Negara Lama'");
  // Paksa migrasi penuh skema 30: hapus tabel/kolom baru + turunkan versi.
  await pool.query('DROP TABLE IF EXISTS country_alliances, war_motions, war_motion_votes, name_motions, name_motion_votes, election_petitions CASCADE');
  await pool.query('ALTER TABLE regions DROP COLUMN IF EXISTS occupied_by');
  await pool.query('ALTER TABLE regions DROP COLUMN IF EXISTS occupied_from');
  await pool.query('ALTER TABLE wars DROP COLUMN IF EXISTS kind');
  await pool.query('ALTER TABLE wars DROP COLUMN IF EXISTS attacker_country_id');
  await pool.query('ALTER TABLE wars DROP COLUMN IF EXISTS defender_country_id');
  await pool.query('ALTER TABLE election_votes DROP COLUMN IF EXISTS party_id');
  // Simulasi skema lama: country.name masih NOT NULL + berisi nama lama.
  await pool.query("UPDATE country SET name = 'Negara Lama' WHERE name IS NULL");
  await pool.query('ALTER TABLE country ALTER COLUMN name SET NOT NULL');
  const namesBefore31 = await pool.query('SELECT COUNT(*) AS n FROM country WHERE name IS NOT NULL');
  await pool.query("UPDATE db_meta SET value = '29' WHERE key = 'schema_version'");
  await initDb();
  const ver31 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver31.rows[0]?.value === '75', `value=${ver31.rows[0]?.value}`);
  const tbl31 = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name IN
    ('country_alliances','war_motions','war_motion_votes','name_motions','name_motion_votes','election_petitions')`);
  check('Migrasi: 6 tabel baru v5.7.0 ada', Number(tbl31.rows[0]?.n) === 6, `n=${tbl31.rows[0]?.n}`);
  const col31 = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE
    (table_name = 'regions' AND column_name IN ('occupied_by','occupied_from')) OR
    (table_name = 'wars' AND column_name IN ('kind','attacker_country_id','defender_country_id')) OR
    (table_name = 'election_votes' AND column_name = 'party_id')`);
  check('Migrasi: 6 kolom baru v5.7.0 ada', Number(col31.rows[0]?.n) === 6, `n=${col31.rows[0]?.n}`);
  const nameNull31 = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'country' AND column_name = 'name'");
  check('Migrasi: country.name jadi boleh NULL (ALTER dari NOT NULL lama)', nameNull31.rows[0]?.is_nullable === 'YES', `is_nullable=${nameNull31.rows[0]?.is_nullable}`);
  const names31 = await pool.query('SELECT COUNT(*) AS n FROM country WHERE name IS NOT NULL');
  check('Migrasi: nama negara lama DIPERTAHANKAN (bug #81 — tidak lagi di-reset ke NULL)', Number(names31.rows[0]?.n) === Number(namesBefore31.rows[0]?.n) && Number(names31.rows[0]?.n) > 0, `n=${names31.rows[0]?.n} sebelum=${namesBefore31.rows[0]?.n}`);
  const name999040 = await pool.query('SELECT name FROM country WHERE id = 999040');
  check("Migrasi: negara fixture 'Negara Lama' (id 999040) tetap bernama", name999040.rows[0]?.name === 'Negara Lama', `name=${name999040.rows[0]?.name}`);
  const opens31 = await pool.query("SELECT value FROM db_meta WHERE key = 'parliament_opens_at'");
  check('Migrasi: parlemen buka 28 Nov 2026 20:00 WIB (1795870800000)', opens31.rows[0]?.value === '1795870800000', `value=${opens31.rows[0]?.value}`);
  const cand31 = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'election_votes' AND column_name = 'candidate_id'");
  check('Migrasi: election_votes.candidate_id boleh NULL (suara partai)', cand31.rows[0]?.is_nullable === 'YES', `is_nullable=${cand31.rows[0]?.is_nullable}`);
  // War baru tanpa kind -> default 'rebellion' (jenis perang lama).
  const war31 = await pool.query("INSERT INTO wars (name, region_id, attacker_label, status, score_a, score_d, ends_at, created_at) VALUES ('Uji31', 2, 'A', 'active', 0, 0, 0, 0) RETURNING id, kind");
  check("Default wars.kind = 'rebellion'", war31.rows[0]?.kind === 'rebellion', `kind=${war31.rows[0]?.kind}`);
  const war31Id = war31.rows[0]?.id;
  // Aliansi: pasangan terurut unik (a < b).
  await pool.query("INSERT INTO country (id, name, founder_id) VALUES (999041, NULL, 999094), (999042, NULL, 999094) ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO country_alliances (country_a_id, country_b_id, status, proposer_id, created_at) VALUES (999041, 999042, 'active', 999094, 0)");
  let dup31 = false;
  try { await pool.query("INSERT INTO country_alliances (country_a_id, country_b_id, status, proposer_id, created_at) VALUES (999041, 999042, 'pending', 999094, 0)"); } catch { dup31 = true; }
  check('UNIQUE country_alliances menolak pasangan yang sama', dup31);
  // Petisi: satu warga satu dukungan per pemilu.
  let el31 = await pool.query("SELECT id FROM elections WHERE type = 'parliament' LIMIT 1");
  if (!el31.rowCount) {
    el31 = await pool.query(`INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at)
      VALUES ('parliament', 'scheduled', ${Date.now() + 86400000}, ${Date.now() + 4 * 86400000}, 999041, ${Date.now()}) RETURNING id`);
  }
  const el31Id = el31.rows[0].id;
  await pool.query(`INSERT INTO election_petitions (election_id, region_id, citizen_id, created_at) VALUES (${el31Id}, 2, 999094, 0) ON CONFLICT DO NOTHING`);
  let dupPet31 = false;
  try { await pool.query(`INSERT INTO election_petitions (election_id, region_id, citizen_id, created_at) VALUES (${el31Id}, 2, 999094, 0)`); } catch { dupPet31 = true; }
  check('UNIQUE election_petitions menolak dukungan ganda warga yang sama', dupPet31);
  // Idempotensi: migrasi ulang tidak menduplikat tabel/kolom.
  await pool.query("UPDATE db_meta SET value = '29' WHERE key = 'schema_version'");
  await initDb();
  const tbl31b = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name IN
    ('country_alliances','war_motions','war_motion_votes','name_motions','name_motion_votes','election_petitions')`);
  check('Idempotent: migrasi ulang tidak menduplikat tabel', Number(tbl31b.rows[0]?.n) === 6, `n=${tbl31b.rows[0]?.n}`);
  const ver31b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver31b.rows[0]?.value === '75', `value=${ver31b.rows[0]?.value}`);
  // Bersih-bersih fixture [31].
  await pool.query(`DELETE FROM election_petitions WHERE election_id = ${el31Id} AND citizen_id = 999094`);
  await pool.query("DELETE FROM country_alliances WHERE proposer_id = 999094");
  await pool.query(`DELETE FROM wars WHERE id = ${war31Id}`);
  await pool.query('DELETE FROM elections WHERE id = ' + el31Id + ' AND country_id = 999041');
  await pool.query('DELETE FROM ktp WHERE country_id IN (999040, 999041, 999042)'); // KTP (v7.0.49): hapus baris ktp dulu (FK ktp_country_id_fkey).
  await pool.query('DELETE FROM country WHERE id IN (999040, 999041, 999042)');
  await pool.query('DELETE FROM ktp WHERE citizen_id = 999094'); // KTP (v7.0.49): hapus baris ktp warga dulu (FK ktp_citizen_id_fkey).
  await pool.query('DELETE FROM citizens WHERE id = 999094');
  await pool.query("DELETE FROM users WHERE email = 'w31@test.local'");

  console.log('\n[32] v5.7.1 — Clueless: kartu partai di chat + total upah bahan (skema 31)');
  // Paksa migrasi penuh skema 31: hapus kolom baru + turunkan versi ke 30.
  await pool.query('ALTER TABLE chat_messages DROP COLUMN IF EXISTS party_id');
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS total_goods_usd');
  await pool.query("UPDATE db_meta SET value = '30' WHERE key = 'schema_version'");
  await initDb();
  const ver32 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver32.rows[0]?.value === '75', `value=${ver32.rows[0]?.value}`);
  const col32 = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE
    (table_name = 'chat_messages' AND column_name = 'party_id') OR
    (table_name = 'citizens' AND column_name = 'total_goods_usd')`);
  check('Migrasi: 2 kolom baru v5.7.1 ada', Number(col32.rows[0]?.n) === 2, `n=${col32.rows[0]?.n}`);
  const def32 = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'total_goods_usd'");
  check('Migrasi: total_goods_usd default 0', String(def32.rows[0]?.column_default) === '0', `default=${def32.rows[0]?.column_default}`);
  // Idempotensi: migrasi ulang tidak menduplikat kolom.
  await pool.query("UPDATE db_meta SET value = '30' WHERE key = 'schema_version'");
  await initDb();
  const col32b = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE
    (table_name = 'chat_messages' AND column_name = 'party_id') OR
    (table_name = 'citizens' AND column_name = 'total_goods_usd')`);
  check('Idempotent: migrasi ulang tidak menduplikat kolom', Number(col32b.rows[0]?.n) === 2, `n=${col32b.rows[0]?.n}`);
  const ver32b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver32b.rows[0]?.value === '75', `value=${ver32b.rows[0]?.value}`);
  console.log('\n[33] v5.7.3 — Kronik level5: backfill migrasi untuk warga level >= 5 (skema 32)');
  // Skenario Vincent (Discord #bugs 28 Nov 2026): warga level 11 stuck
  // Babak III 3/4 karena 'level5' yatim. Seed: lv11 + lv5 (belum ditandai),
  // lv4 + lv1 (di bawah ambang), lv7 (sudah ditandai — naik level setelah
  // perbaikan, tidak boleh didobel).
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999060, 'w33_lv11@test.local', 'w33_lv11', 'x', 0),
    (999061, 'w33_lv5@test.local', 'w33_lv5', 'x', 0),
    (999062, 'w33_lv4@test.local', 'w33_lv4', 'x', 0),
    (999063, 'w33_lv1@test.local', 'w33_lv1', 'x', 0),
    (999064, 'w33_lv7done@test.local', 'w33_lv7done', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES
    (999060, 999060, 11, 0, 100, 0, 0, 0, 2, 2, 0),
    (999061, 999061, 5, 0, 100, 0, 0, 0, 2, 2, 0),
    (999062, 999062, 4, 0, 100, 0, 0, 0, 2, 2, 0),
    (999063, 999063, 1, 0, 100, 0, 0, 0, 2, 2, 0),
    (999064, 999064, 7, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query("INSERT INTO chronicle_done (citizen_id, ckey, done_at) VALUES (999064, 'level5', 0)");
  // Paksa migrasi penuh skema 32: hapus penanda backfill + turunkan versi ke 31.
  await pool.query("DELETE FROM db_meta WHERE key = 'chronicle_level5_backfill_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '31' WHERE key = 'schema_version'");
  await initDb();
  const ver33 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver33.rows[0]?.value === '75', `value=${ver33.rows[0]?.value}`);
  const done33 = await pool.query("SELECT citizen_id FROM chronicle_done WHERE ckey = 'level5' AND citizen_id BETWEEN 999060 AND 999064 ORDER BY citizen_id");
  check('Backfill: warga level 11 + 5 + 7 punya level5 (3 warga)', done33.rows.map((x) => x.citizen_id).join(',') === '999060,999061,999064', JSON.stringify(done33.rows));
  const not33 = await pool.query("SELECT COUNT(*) AS n FROM chronicle_done WHERE ckey = 'level5' AND citizen_id IN (999062, 999063)");
  check('Backfill: warga level 4 + 1 TIDAK ditandai', Number(not33.rows[0]?.n) === 0, `n=${not33.rows[0]?.n}`);
  const mk33 = await pool.query("SELECT value FROM db_meta WHERE key = 'chronicle_level5_backfill_2026_11_28'");
  let sum33 = null;
  try { sum33 = JSON.parse(mk33.rows[0]?.value || 'null'); } catch {}
  check('Penanda migrasi tersimpan + ringkasan JSON', !!sum33 && typeof sum33 === 'object', `marker=${mk33.rowCount}`);
  check('Ringkasan: lv11 + lv5 ada di daftar backfill', (sum33?.backfilled || []).some((x) => x.citizen === 'w33_lv11' && x.level === 11) && (sum33?.backfilled || []).some((x) => x.citizen === 'w33_lv5' && x.level === 5), `citizensBackfilled=${sum33?.citizensBackfilled}`);
  check('Ringkasan: 1 warga sudah selesai sebelumnya (lv7)', sum33?.citizensAlreadyDone === 1, `citizensAlreadyDone=${sum33?.citizensAlreadyDone}`);
  check('Ringkasan: jumlah di-backfill >= 2 (warga lama lain, mis. ketua_pgverify lv10 dari [11], ikut terhitung bila belum ditandai)', sum33?.citizensBackfilled >= 2, `citizensBackfilled=${sum33?.citizensBackfilled}`);
  // Idempotent: migrasi ulang (turunkan versi lagi, penanda masih ada) tidak mendobel.
  await pool.query("UPDATE db_meta SET value = '31' WHERE key = 'schema_version'");
  await initDb();
  const done33b = await pool.query("SELECT COUNT(*) AS n FROM chronicle_done WHERE ckey = 'level5' AND citizen_id BETWEEN 999060 AND 999064");
  check('Idempotent: migrasi ulang tidak mendobel baris (tetap 3)', Number(done33b.rows[0]?.n) === 3, `n=${done33b.rows[0]?.n}`);
  const ver33b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver33b.rows[0]?.value === '75', `value=${ver33b.rows[0]?.value}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM chronicle_done WHERE citizen_id BETWEEN 999060 AND 999064');
  await pool.query('DELETE FROM citizens WHERE id BETWEEN 999060 AND 999064');
  await pool.query('DELETE FROM users WHERE id BETWEEN 999060 AND 999064');

  console.log('\n[34] v5.7.5 — Pemilu parlemen pertama dimajukan: migrasi skema 33');
  // Skenario live 28 Nov 2026: negara "Belum Dinamai" (Kepri) sudah punya
  // pemilu parlemen SCHEDULED 02–05 Des (jalur pendirian, +3 hari) padahal
  // parlemen sudah buka 28 Nov 20:00 WIB. Migrasi memajukan pemilu
  // parlemen PERTAMA yang sudah terjadwal ke max(parOpensAt, now) — tapi
  // TIDAK menyentuh negara yang sudah pernah punya pemilu parlemen
  // tertutup (itu pemilu berikutnya, siklus 30 hari).
  const now34 = Date.now();
  const parOpensAt34 = Number((await pool.query("SELECT value FROM db_meta WHERE key = 'parliament_opens_at'")).rows[0]?.value || 0);
  await pool.query(`INSERT INTO country (id, name, ideology, system, capital, founded) VALUES
    (999090, NULL, 'Konservatisme', 'presidensial', 'Seed A', '2026-11-28'),
    (999091, NULL, 'Konservatisme', 'presidensial', 'Seed B', '2026-11-28')`);
  await pool.query(`INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES
    ('parliament', 'scheduled', $1, $2, 999090, $3),
    ('parliament', 'closed', $4, $5, 999091, $3),
    ('parliament', 'scheduled', $1, $2, 999091, $3)`,
  [now34 + 3 * 86400000, now34 + 6 * 86400000, now34, now34 - 6 * 86400000, now34 - 3 * 86400000]);
  // Paksa migrasi skema 33: hapus penanda + turunkan versi ke 32.
  await pool.query("DELETE FROM db_meta WHERE key = 'parliament_first_election_now_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '32' WHERE key = 'schema_version'");
  await initDb();
  const ver34 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver34.rows[0]?.value === '75', `value=${ver34.rows[0]?.value}`);  const el90 = await pool.query("SELECT opens_at, closes_at FROM elections WHERE country_id = 999090 AND type = 'parliament' AND status = 'scheduled'");
  check('Pemilu pertama negara 999090 dimajukan ke ≈ sekarang (max parOpensAt, now)',
    el90.rowCount === 1 && Number(el90.rows[0].opens_at) >= parOpensAt34 && Math.abs(Number(el90.rows[0].opens_at) - now34) < 5 * 60000,
    JSON.stringify(el90.rows[0] || {}));
  check('Pemilu yang dimajukan tetap berdurasi 3 hari (closes = opens + 3 hari)',
    el90.rowCount === 1 && Number(el90.rows[0].closes_at) - Number(el90.rows[0].opens_at) === 3 * 86400000,
    JSON.stringify(el90.rows[0] || {}));
  const el91 = await pool.query("SELECT opens_at, closes_at FROM elections WHERE country_id = 999091 AND type = 'parliament' AND status = 'scheduled'");
  check('Pemilu negara 999091 TIDAK disentuh (sudah pernah tertutup = pemilu berikutnya)',
    el91.rowCount === 1 && Math.abs(Number(el91.rows[0].opens_at) - (now34 + 3 * 86400000)) < 60000,
    JSON.stringify(el91.rows[0] || {}));
  const mk34 = await pool.query("SELECT value FROM db_meta WHERE key = 'parliament_first_election_now_2026_11_28'");
  let sum34 = null;
  try { sum34 = JSON.parse(mk34.rows[0]?.value || 'null'); } catch {}
  check('Penanda migrasi tersimpan + ringkasan JSON', !!sum34 && typeof sum34 === 'object', `marker=${mk34.rowCount}`);
  check('Ringkasan: 1 pemilu dimajukan (negara 999090)', sum34?.movedCount === 1 && (sum34?.moved || []).some((x) => x.countryId === 999090), JSON.stringify(sum34));
  check('Ringkasan: 1 pemilu dilewati (negara 999091 sudah tertutup)', sum34?.skippedHasClosed === 1, `skippedHasClosed=${sum34?.skippedHasClosed}`);
  // Idempotent: migrasi ulang tidak memajukan lagi (opens_at tetap).
  const opensBefore34 = Number(el90.rows[0].opens_at);
  await pool.query("UPDATE db_meta SET value = '32' WHERE key = 'schema_version'");
  await initDb();
  const el90b = await pool.query("SELECT opens_at FROM elections WHERE country_id = 999090 AND type = 'parliament' AND status = 'scheduled'");
  check('Idempotent: migrasi ulang tidak memajukan lagi (opens_at tetap)', el90b.rowCount === 1 && Number(el90b.rows[0].opens_at) === opensBefore34, `before=${opensBefore34} after=${el90b.rows[0]?.opens_at}`);
  const ver34b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver34b.rows[0]?.value === '75', `value=${ver34b.rows[0]?.value}`);  // Bersihkan seed.
  await pool.query('DELETE FROM elections WHERE country_id IN (999090, 999091)');
  await pool.query('DELETE FROM ktp WHERE country_id IN (999090, 999091)'); // KTP (v7.0.49): hapus baris ktp dulu (FK ktp_country_id_fkey).
  await pool.query('DELETE FROM country WHERE id IN (999090, 999091)');

  console.log('\n[35] v5.7.22 — Deteksi IP voting: migrasi skema 34 (kolom ip + tabel vote_ip_warnings)');
  // Paksa migrasi skema 34: turunkan versi ke 33.
  await pool.query("UPDATE db_meta SET value = '33' WHERE key = 'schema_version'");
  await initDb();
  const ver35 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver35.rows[0]?.value === '75', `value=${ver35.rows[0]?.value}`);  const cols35 = await pool.query(`SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_name IN ('election_votes','election_petitions') AND column_name = 'ip'`);
  check('Kolom ip ada di election_votes + election_petitions (nullable — baris lama NULL)', cols35.rowCount === 2 && cols35.rows.every((r) => r.is_nullable === 'YES'), JSON.stringify(cols35.rows));
  const tbl35 = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'vote_ip_warnings' ORDER BY ordinal_position`);
  const tblCols = tbl35.rows.map((r) => r.column_name);
  check('Tabel vote_ip_warnings ada + kolom lengkap', ['id', 'citizen_id', 'ip', 'kind', 'election_id', 'choice', 'status', 'created_at'].every((c) => tblCols.includes(c)), JSON.stringify(tblCols));
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999135, 'ip35@test.local', 'warga_ip35', 'x', 0)");
  await pool.query("INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at) VALUES (999135, 999135, 1, 1, 0)");
  const w35 = await pool.query("INSERT INTO vote_ip_warnings (citizen_id, ip, kind, election_id, choice, created_at) VALUES (999135, '203.0.113.99', 'vote', 1, 'vote:candidate_id:2', $1) RETURNING id, status", [Date.now()]);
  check('Baris peringatan tersimpan + status default warned', w35.rowCount === 1 && w35.rows[0].status === 'warned', JSON.stringify(w35.rows[0] || {}));
  // Idempotent: migrasi ulang (versi 33 lagi) tidak error + versi tetap 34.
  await pool.query("UPDATE db_meta SET value = '33' WHERE key = 'schema_version'");
  await initDb();
  const ver35b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver35b.rows[0]?.value === '75', `value=${ver35b.rows[0]?.value}`);  const cols35b = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'election_votes' AND column_name = 'ip'`);
  check('Idempotent: kolom ip tetap tepat 1 (tidak dobel)', Number(cols35b.rows[0]?.n) === 1, `n=${cols35b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM vote_ip_warnings WHERE citizen_id = 999135');
  await pool.query('DELETE FROM citizens WHERE id = 999135');
  await pool.query('DELETE FROM users WHERE id = 999135');

  check('Idempotent: versi tetap 48', ver32b.rows[0]?.value === '75', `value=${ver32b.rows[0]?.value}`);
  console.log('\n[36] v5.7.25 — Partai bercabang: kolom region_id + backfill wilayah lama (skema 35)');
  await pool.query('DELETE FROM party_members WHERE party_id = 999062');
  await pool.query('DELETE FROM parties WHERE id = 999062');
  await pool.query('DELETE FROM citizens WHERE id IN (999060, 999061)');
  await pool.query("DELETE FROM users WHERE email IN ('w33_ketua@test.local', 'w33_anggota@test.local')");
  const riau33 = (await pool.query("SELECT id FROM regions WHERE name = 'Kepulauan Riau'")).rows[0]?.id;
  const jakarta33 = (await pool.query("SELECT id FROM regions WHERE name = 'Jakarta'")).rows[0]?.id;
  check('Wilayah uji ada: Kepulauan Riau + Jakarta', Number(riau33) > 0 && Number(jakarta33) > 0 && riau33 !== jakarta33, `riau=${riau33} jakarta=${jakarta33}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999060, 'w33_ketua@test.local', 'w33_ketua', 'x', 0),
    (999061, 'w33_anggota@test.local', 'w33_anggota', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, region_id, home_region_id, created_at) VALUES
    (999060, 999060, 10, 0, 100, 200, 500, $1, $1, 0),
    (999061, 999061, 5, 0, 100, 50, 500, $2, $2, 0)`, [riau33, jakarta33]);
  // Partai + anggota LAMA tanpa wilayah (seolah dibuat sebelum v5.7.25).
  await pool.query(`INSERT INTO parties (id, name, tag, ideology, leader_id, region_id, type, seats, created_at)
    VALUES (999062, 'Partai Lama', 'LMA', 'Konservatif', 999060, NULL, 'open', 0, 0)`);
  await pool.query(`INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES
    (999062, 999060, 'leader', NULL, 0),
    (999062, 999061, 'member', NULL, 0)`);
  // Paksa migrasi penuh skema 35: hapus kolom baru + penanda + turunkan versi.
  await pool.query('ALTER TABLE parties DROP COLUMN IF EXISTS region_id');
  await pool.query('ALTER TABLE party_members DROP COLUMN IF EXISTS region_id');
  await pool.query("DELETE FROM db_meta WHERE key = 'party_branches_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '34' WHERE key = 'schema_version'");
  await initDb();
  const ver36 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver36.rows[0]?.value === '75', `value=${ver36.rows[0]?.value}`);
  const col33 = await pool.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE
    (table_name = 'parties' AND column_name = 'region_id') OR
    (table_name = 'party_members' AND column_name = 'region_id')`);
  check('Migrasi: 2 kolom region_id ada', Number(col33.rows[0]?.n) === 2, `n=${col33.rows[0]?.n}`);
  const bfParty = (await pool.query('SELECT region_id FROM parties WHERE id = 999062')).rows[0];
  check('Backfill: partai lama region_id = Riau (wilayah ketuanya)',
    Number(bfParty?.region_id) === Number(riau33), `region_id=${bfParty?.region_id}`);
  const bfLeader = (await pool.query('SELECT region_id FROM party_members WHERE party_id = 999062 AND citizen_id = 999060')).rows[0];
  const bfMember = (await pool.query('SELECT region_id FROM party_members WHERE party_id = 999062 AND citizen_id = 999061')).rows[0];
  check('Backfill: anggota lama ikut wilayahnya masing-masing (ketua Riau, anggota Jakarta)',
    Number(bfLeader?.region_id) === Number(riau33) && Number(bfMember?.region_id) === Number(jakarta33),
    `ketua=${bfLeader?.region_id} anggota=${bfMember?.region_id}`);
  const marker33 = (await pool.query("SELECT value FROM db_meta WHERE key = 'party_branches_2026_11_28'")).rows[0];
  check('Penanda migrasi party-branches tersimpan', !!marker33?.value, `marker=${marker33?.value || ''}`);
  // Idempotensi: migrasi ulang tidak mengubah apa pun.
  await pool.query("DELETE FROM db_meta WHERE key = 'party_branches_2026_11_28'");
  await pool.query("UPDATE db_meta SET value = '34' WHERE key = 'schema_version'");
  await initDb();
  const bfParty2 = (await pool.query('SELECT region_id FROM parties WHERE id = 999062')).rows[0];
  const bfMember2 = (await pool.query('SELECT region_id FROM party_members WHERE party_id = 999062 AND citizen_id = 999061')).rows[0];
  check('Idempotent: migrasi ke-2 tidak mengubah backfill',
    Number(bfParty2?.region_id) === Number(riau33) && Number(bfMember2?.region_id) === Number(jakarta33),
    `partai=${bfParty2?.region_id} anggota=${bfMember2?.region_id}`);
  const ver36b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver36b.rows[0]?.value === '75', `value=${ver36b.rows[0]?.value}`);
  console.log('\n[37] v6.0.5 — Teman & Sosial: tabel friendships (skema 36)');
  // Paksa migrasi penuh skema 36: hapus tabel + turunkan versi.
  await pool.query('DROP TABLE IF EXISTS friendships');
  await pool.query("UPDATE db_meta SET value = '36' WHERE key = 'schema_version'");
  await initDb();
  const ver37 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver37.rows[0]?.value === '75', `value=${ver37.rows[0]?.value}`);  const fr37 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'friendships'");
  check('Migrasi: tabel friendships ada', Number(fr37.rows[0]?.n) === 1, `n=${fr37.rows[0]?.n}`);
  const fr37cols = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'friendships' AND column_name IN ('citizen_a_id','citizen_b_id','requested_by','status','created_at','responded_at')");
  check('Migrasi: tabel friendships punya 6 kolom', Number(fr37cols.rows[0]?.n) === 6, `n=${fr37cols.rows[0]?.n}`);
  // Idempotent: migrasi ulang tidak mengubah apa pun.
  await pool.query("UPDATE db_meta SET value = '36' WHERE key = 'schema_version'");
  await initDb();
  const ver37b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver37b.rows[0]?.value === '75', `value=${ver37b.rows[0]?.value}`);
  console.log('\n[38] v6.0.5 — Harian Hidup: kolom citizens.claim_streak (skema 37)');
  // Paksa migrasi penuh skema 37: hapus kolom + turunkan versi.
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS claim_streak');
  await pool.query("UPDATE db_meta SET value = '36' WHERE key = 'schema_version'");
  await initDb();
  const ver38 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver38.rows[0]?.value === '75', `value=${ver38.rows[0]?.value}`);  const cl38 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'claim_streak'");
  check('Migrasi: kolom citizens.claim_streak ada', Number(cl38.rows[0]?.n) === 1, `n=${cl38.rows[0]?.n}`);
  // Idempotent: migrasi ulang tidak mengubah apa pun.
  await pool.query("UPDATE db_meta SET value = '36' WHERE key = 'schema_version'");
  await initDb();
  const ver38b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 38', ver38b.rows[0]?.value === '75', `value=${ver38b.rows[0]?.value}`);
  console.log('\n[39] v6.0.10 — Premium Emas + Bebas Iklan: tabel premium_sales (skema 39)');
  // Paksa migrasi penuh skema 39: hapus tabel + turunkan versi.
  await pool.query('DROP TABLE IF EXISTS premium_sales');
  await pool.query("UPDATE db_meta SET value = '38' WHERE key = 'schema_version'");
  await initDb();
  const ver39 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver39.rows[0]?.value === '75', `value=${ver39.rows[0]?.value}`);  const ps39 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'premium_sales'");
  check('Migrasi: tabel premium_sales ada', Number(ps39.rows[0]?.n) === 1, `n=${ps39.rows[0]?.n}`);
  const ps39cols = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'premium_sales' AND column_name IN ('id','user_id','days','gold_paid','kind','created_at')");
  check('Migrasi: tabel premium_sales punya 6 kolom', Number(ps39cols.rows[0]?.n) === 6, `n=${ps39cols.rows[0]?.n}`);
  // Idempotent: migrasi ulang tidak mengubah apa pun.
  await pool.query("UPDATE db_meta SET value = '38' WHERE key = 'schema_version'");
  await initDb();
  const ver39b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 40', ver39b.rows[0]?.value === '75', `value=${ver39b.rows[0]?.value}`);
  console.log('\n[40] v6.0.14 — Pendidikan Kota: rata-rata attr_edu warga domisili + migrasi skema 40');
  const { recomputeRegionEducation, recomputeAllRegionEducation, sql, run } = await import('../src/db.js');
  const eduOf = async (rid) => Number((await pool.query('SELECT education FROM regions WHERE id = $1', [rid])).rows[0]?.education);
  // Seed: wilayah 2 kosong dulu (pindah domisili warga lain ke wilayah 1 —
  // DELETE langsung gagal FK bila warga punya inventory/dll; rata-rata memakai
  // home_region_id, jadi pindah sudah cukup).
  await pool.query('UPDATE citizens SET home_region_id = 1, region_id = 1 WHERE home_region_id = 2');
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999100, 'edu1@test.local', 'warga_edu1', 'x', 0), (999101, 'edu2@test.local', 'warga_edu2', 'x', 0), (999102, 'edu3@test.local', 'warga_edu3', 'x', 0)");
  await pool.query('INSERT INTO citizens (id, user_id, region_id, home_region_id, attr_edu, created_at) VALUES (999100, 999100, 2, 2, 0, 0), (999101, 999101, 2, 2, 5, 0), (999102, 999102, 2, 2, 10, 0)');
  const rec40a = await recomputeRegionEducation({ one, run }, 2);
  check('Rata-rata (0+5+10)/3 = 5 → regions.education = 5', rec40a.education === 5 && (await eduOf(2)) === 5, JSON.stringify(rec40a));
  // Cap 10: rata-rata 12 tidak boleh lewat 10 (cap SKOR kota; bonusnya
  // sendiri tanpa cap — lihat trainCooldownMs di stage7-dom).
  await pool.query('UPDATE citizens SET attr_edu = 12 WHERE id IN (999100, 999101, 999102)');
  const rec40b = await recomputeRegionEducation({ one, run }, 2);
  check('Cap: rata-rata 12 → education tetap 10', rec40b.education === 10 && (await eduOf(2)) === 10, JSON.stringify(rec40b));
  // Pembulatan: (0+1)/2 = 0,5 → 1.
  await pool.query('DELETE FROM citizens WHERE id IN (999101, 999102)');
  await pool.query('UPDATE citizens SET attr_edu = 0 WHERE id = 999100');
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999103, 'edu4@test.local', 'warga_edu4', 'x', 0)");
  await pool.query('INSERT INTO citizens (id, user_id, region_id, home_region_id, attr_edu, created_at) VALUES (999103, 999103, 2, 2, 1, 0)');
  const rec40c = await recomputeRegionEducation({ one, run }, 2);
  check('Pembulatan: rata-rata 0,5 → education 1', rec40c.education === 1 && (await eduOf(2)) === 1, JSON.stringify(rec40c));
  // recomputeAll: wilayah 3 ikut dihitung (kosongkan dulu via pindah domisili —
  // DELETE langsung gagal FK bila warga punya inventory/dll).
  await pool.query('UPDATE citizens SET home_region_id = 1, region_id = 1 WHERE home_region_id = 3');
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999104, 'edu5@test.local', 'warga_edu5', 'x', 0), (999105, 'edu6@test.local', 'warga_edu6', 'x', 0)");
  await pool.query('INSERT INTO citizens (id, user_id, region_id, home_region_id, attr_edu, created_at) VALUES (999104, 999104, 3, 3, 4, 0), (999105, 999105, 3, 3, 6, 0)');
  const all40 = await recomputeAllRegionEducation({ one, run, sql });
  check('recomputeAll: wilayah 2 tetap 1, wilayah 3 = 5', all40.find((x) => x.regionId === 2)?.education === 1 && all40.find((x) => x.regionId === 3)?.education === 5 && (await eduOf(2)) === 1 && (await eduOf(3)) === 5, JSON.stringify(all40.filter((x) => [2, 3].includes(x.regionId))));
  // Migrasi: paksa versi 39 + hapus penanda → initDb → 42 + penanda + nilai tetap.
  await pool.query("DELETE FROM db_meta WHERE key = 'region_education_v5713_recomputed'");
  await pool.query("UPDATE db_meta SET value = '39' WHERE key = 'schema_version'");
  await initDb();
  const ver40 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Migrasi: versi skema 39 → 54', ver40.rows[0]?.value === '75', `value=${ver40.rows[0]?.value}`);  const mk40 = await pool.query("SELECT value FROM db_meta WHERE key = 'region_education_v5713_recomputed'");
  check('Migrasi: penanda region_education_v5713_recomputed tersimpan', mk40.rowCount === 1, `rows=${mk40.rowCount}`);
  check('Migrasi: nilai wilayah 2 & 3 tetap benar setelah migrasi', (await eduOf(2)) === 1 && (await eduOf(3)) === 5, `r2=${await eduOf(2)} r3=${await eduOf(3)}`);
  // Idempotent: paksa versi 39 lagi (penanda tetap ada) → initDb → 40, nilai tetap.
  await pool.query("UPDATE db_meta SET value = '39' WHERE key = 'schema_version'");
  await initDb();
  const ver40b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: migrasi ulang → versi tetap 44, nilai tidak berubah', ver40b.rows[0]?.value === '75' && (await eduOf(2)) === 1 && (await eduOf(3)) === 5, `value=${ver40b.rows[0]?.value}`);  // Wilayah kosong: pindah semua warga wilayah 3 → nilai terakhir dipertahankan
  // (0 domisili; DELETE langsung gagal FK bila warga punya inventory/dll).
  await pool.query('UPDATE citizens SET home_region_id = 1, region_id = 1 WHERE home_region_id = 3');
  const rec40d = await recomputeRegionEducation({ one, run }, 3);
  check('Wilayah kosong: education tetap 5 (tidak jadi 0)', rec40d.education === null && rec40d.citizens === 0 && (await eduOf(3)) === 5, JSON.stringify(rec40d));
  // Bersihkan seed.
  await pool.query('DELETE FROM citizens WHERE id IN (999100, 999103, 999104, 999105)');
  await pool.query('DELETE FROM users WHERE id IN (999100, 999101, 999102, 999103, 999104, 999105)');
  console.log('\n[41] v6.0.19 — Customer Service: tabel cs_threads/cs_messages + kolom is_cs_agent + last_cs_at (skema 41)');
  // Simulasi DB versi lama: hapus tabel + kolom baru, turunkan versi ke 40.
  await pool.query('DROP TABLE IF EXISTS cs_messages, cs_threads CASCADE');
  await pool.query('ALTER TABLE users DROP COLUMN IF EXISTS is_cs_agent');
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS last_cs_at');
  await pool.query("UPDATE db_meta SET value = '40' WHERE key = 'schema_version'");
  await initDb();
  const ver41 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver41.rows[0]?.value === '75', `value=${ver41.rows[0]?.value}`);  const tbl41 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name IN ('cs_threads', 'cs_messages')");
  check('Tabel cs_threads + cs_messages dibuat', Number(tbl41.rows[0]?.n) === 2, `n=${tbl41.rows[0]?.n}`);
  const col41a = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_cs_agent'");
  check('Kolom users.is_cs_agent ada (default 0)', col41a.rowCount === 1 && String(col41a.rows[0]?.column_default) === '0', `default=${col41a.rows[0]?.column_default}`);
  const col41b = await pool.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'last_cs_at'");
  check('Kolom citizens.last_cs_at ada (default 0)', col41b.rowCount === 1 && String(col41b.rows[0]?.column_default) === '0', `default=${col41b.rows[0]?.column_default}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES
    (999070, 'w41_cs@test.local', 'w41_cs', 'x', 0),
    (999071, 'w41_cs2@test.local', 'w41_cs2', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES
    (999070, 999070, 1, 0, 100, 0, 0, 0, 2, 2, 0),
    (999071, 999071, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query("INSERT INTO cs_threads (citizen_id, status, created_at, last_message_at) VALUES (999070, 'open', 0, 0)");
  let dup41 = false;
  try { await pool.query("INSERT INTO cs_threads (citizen_id, status, created_at, last_message_at) VALUES (999070, 'open', 0, 0)"); } catch { dup41 = true; }
  check('UNIQUE: satu warga hanya punya 1 thread CS', dup41);
  let badStatus41 = false;
  try { await pool.query("INSERT INTO cs_threads (citizen_id, status, created_at, last_message_at) VALUES (999071, 'ngaco', 0, 0)"); } catch { badStatus41 = true; }
  check('CHECK: status thread di luar open/closed ditolak', badStatus41);
  const th41 = await pool.query('SELECT id FROM cs_threads WHERE citizen_id = 999070');
  let badSender41 = false;
  try { await pool.query("INSERT INTO cs_messages (thread_id, sender, body, created_at) VALUES ($1, 'bot', 'x', 0)", [th41.rows[0].id]); } catch { badSender41 = true; }
  check('CHECK: sender di luar player/agent/admin ditolak', badSender41);
  await pool.query("INSERT INTO cs_messages (thread_id, sender, body, created_at) VALUES ($1, 'player', 'halo', 0)", [th41.rows[0].id]);
  const msg41 = await pool.query('SELECT COUNT(*) AS n FROM cs_messages WHERE thread_id = $1', [th41.rows[0].id]);
  check('Pesan CS tersimpan di thread', Number(msg41.rows[0]?.n) === 1, `n=${msg41.rows[0]?.n}`);
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '40' WHERE key = 'schema_version'");
  await initDb();
  const ver41b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver41b.rows[0]?.value === '75', `value=${ver41b.rows[0]?.value}`);  const tbl41b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name IN ('cs_threads', 'cs_messages')");
  check('Idempotent: tabel tetap 2 (tidak duplikat)', Number(tbl41b.rows[0]?.n) === 2, `n=${tbl41b.rows[0]?.n}`);
  const th41b = await pool.query('SELECT COUNT(*) AS n FROM cs_threads WHERE citizen_id = 999070');
  check('Idempotent: thread seed tetap 1', Number(th41b.rows[0]?.n) === 1, `n=${th41b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM cs_messages WHERE thread_id IN (SELECT id FROM cs_threads WHERE citizen_id IN (999070, 999071))');
  await pool.query('DELETE FROM cs_threads WHERE citizen_id IN (999070, 999071)');
  await pool.query('DELETE FROM citizens WHERE id IN (999070, 999071)');
  await pool.query('DELETE FROM users WHERE id IN (999070, 999071)');
  console.log('\n[42] v6.0.20 — Notifikasi push: tabel push_subscriptions + kolom last_offline_notif_at (skema 42)');
  const psCols = await pool.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'push_subscriptions' ORDER BY ordinal_position");
  const psNames = psCols.rows.map((x) => x.column_name);
  check('Tabel push_subscriptions ada + kolom lengkap', ['id', 'citizen_id', 'endpoint', 'p256dh', 'auth', 'created_at', 'updated_at'].every((c) => psNames.includes(c)), psNames.join(','));
  const psUq = await pool.query("SELECT COUNT(*) AS n FROM information_schema.table_constraints WHERE table_name = 'push_subscriptions' AND constraint_type = 'UNIQUE'");
  check('push_subscriptions: endpoint UNIK', Number(psUq.rows[0]?.n) >= 1, `n=${psUq.rows[0]?.n}`);
  const loCol = await pool.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'last_offline_notif_at'");
  check('citizens.last_offline_notif_at ada (BIGINT)', loCol.rows[0]?.data_type === 'bigint', `type=${loCol.rows[0]?.data_type}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999070, 'w42@test.local', 'w42', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999070, 999070, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query(`INSERT INTO push_subscriptions (citizen_id, endpoint, p256dh, auth, created_at, updated_at) VALUES (999070, 'https://example.test/push/1', 'a', 'b', 0, 0)`);
  const psN = await pool.query('SELECT COUNT(*) AS n FROM push_subscriptions WHERE citizen_id = 999070');
  check('Langganan push tersimpan', Number(psN.rows[0]?.n) === 1, `n=${psN.rows[0]?.n}`);
  let dupErr = null;
  try { await pool.query(`INSERT INTO push_subscriptions (citizen_id, endpoint, p256dh, auth, created_at, updated_at) VALUES (999070, 'https://example.test/push/1', 'a', 'b', 0, 0)`); } catch (e) { dupErr = e; }
  check('Endpoint sama ditolak UNIQUE', !!dupErr, dupErr?.code || 'tidak error');
  // Migrasi ulang idempotent: turunkan versi ke 41 → initDb → skema 45 + data tetap ada.
  await pool.query("UPDATE db_meta SET value = '41' WHERE key = 'schema_version'");
  await initDb();
  const verPush43 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', verPush43.rows[0]?.value === '75', `value=${verPush43.rows[0]?.value}`);  const psN2 = await pool.query('SELECT COUNT(*) AS n FROM push_subscriptions WHERE citizen_id = 999070');
  check('Idempotent: langganan tidak hilang setelah migrasi ulang', Number(psN2.rows[0]?.n) === 1, `n=${psN2.rows[0]?.n}`);
  await pool.query('DELETE FROM push_subscriptions WHERE citizen_id = 999070');
  await pool.query('DELETE FROM citizens WHERE id = 999070');
  await pool.query('DELETE FROM users WHERE id = 999070');


  console.log('\n[43] v6.0.23 — Daftar yang Akan Dibenarkan: tabel fix_queue (skema 43)');
  // Simulasi DB versi lama: hapus tabel, turunkan versi ke 42.
  await pool.query('DROP TABLE IF EXISTS fix_queue CASCADE');
  await pool.query("UPDATE db_meta SET value = '42' WHERE key = 'schema_version'");
  await initDb();
  const ver43 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver43.rows[0]?.value === '75', `value=${ver43.rows[0]?.value}`);  const tbl43 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'fix_queue'");
  check('Tabel fix_queue dibuat', Number(tbl43.rows[0]?.n) === 1, `n=${tbl43.rows[0]?.n}`);
  const col43 = await pool.query("SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'fix_queue' ORDER BY ordinal_position");
  const colNames43 = (col43.rows || []).map((r) => r.column_name);
  check('Kolom fix_queue lengkap (queue_no, kind, version, status, source_thread_id)',
    ['id', 'queue_no', 'kind', 'title', 'detail', 'status', 'version', 'source_thread_id', 'created_at', 'updated_at'].every((c) => colNames43.includes(c)),
    colNames43.join(','));
  check('Default status fix_queue = antrean',
    String((col43.rows || []).find((r) => r.column_name === 'status')?.column_default || '').includes('antrean'));
  await pool.query("INSERT INTO fix_queue (queue_no, kind, title, detail, status, version, created_at, updated_at) VALUES (1, 'bug', 'Chat CS macet', 'daftar chat tidak bisa di-scroll', 'antrean', NULL, 0, 0)");
  await pool.query("INSERT INTO fix_queue (queue_no, kind, title, detail, status, version, created_at, updated_at) VALUES (2, 'fitur', 'Peta pulau baru', 'pulau baru di timur', 'antrean', '6.0.21', 0, 0)");
  const seed43 = await pool.query('SELECT COUNT(*) AS n FROM fix_queue');
  check('2 item seed tersimpan', Number(seed43.rows[0]?.n) === 2, `n=${seed43.rows[0]?.n}`);
  let dup43 = false;
  try { await pool.query("INSERT INTO fix_queue (queue_no, kind, title, detail, status, created_at, updated_at) VALUES (1, 'bug', 'Duplikat', '', 'antrean', 0, 0)"); } catch { dup43 = true; }
  check('UNIQUE: queue_no tidak bisa duplikat (nomor tidak dipakai ulang)', dup43);
  let badKind43 = false;
  try { await pool.query("INSERT INTO fix_queue (queue_no, kind, title, detail, status, created_at, updated_at) VALUES (3, 'ngaco', 'X', '', 'antrean', 0, 0)"); } catch { badKind43 = true; }
  check('CHECK: kind di luar bug/fitur ditolak', badKind43);
  let badStatus43 = false;
  try { await pool.query("INSERT INTO fix_queue (queue_no, kind, title, detail, status, created_at, updated_at) VALUES (3, 'bug', 'X', '', 'ngaco', 0, 0)"); } catch { badStatus43 = true; }
  check('CHECK: status di luar antrean/dikerjakan/selesai ditolak', badStatus43);
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '42' WHERE key = 'schema_version'");
  await initDb();
  const ver43b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver43b.rows[0]?.value === '75', `value=${ver43b.rows[0]?.value}`);  const seed43b = await pool.query('SELECT COUNT(*) AS n FROM fix_queue');
  check('Idempotent: item seed tetap 2', Number(seed43b.rows[0]?.n) === 2, `n=${seed43b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM fix_queue');

  console.log('\n[44] v6.0.24 — Tingkat perusahaan & stok bertingkat (skema 44)');
  const coCols44 = await pool.query("SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name = 'companies' AND column_name = 'level'");
  check('companies.level ada (integer, default 1)', coCols44.rows[0]?.data_type === 'integer' && String(coCols44.rows[0]?.column_default || '').includes('1'), JSON.stringify(coCols44.rows[0]));
  const csCols44 = await pool.query("SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name = 'company_stock' AND column_name = 'tier'");
  check('company_stock.tier ada (integer, default 1)', csCols44.rows[0]?.data_type === 'integer' && String(csCols44.rows[0]?.column_default || '').includes('1'), JSON.stringify(csCols44.rows[0]));
  const csUq = await pool.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid = 'company_stock'::regclass AND contype = 'u'`);
  const csUqDefs = csUq.rows.map((x) => x.def);
  check('company_stock: UNIQUE (company_id, commodity_id, tier)', csUqDefs.some((d) => /UNIQUE \(company_id, commodity_id, tier\)/.test(d)), csUqDefs.join(' | '));
  check('company_stock: UNIQUE lama (company_id, commodity_id) sudah hilang', !csUqDefs.some((d) => /UNIQUE \(company_id, commodity_id\)/.test(d)), csUqDefs.join(' | '));
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999071, 'w44@test.local', 'w44', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999071, 999071, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query(`INSERT INTO companies (id, owner_id, name, type, region_id, resource, level, created_at) VALUES (999071, 999071, 'Pabrik 44', 'factory', 2, 'Bahan Bangunan', 3, 0)`);
  const besi44 = await pool.query("SELECT id FROM commodities WHERE name = 'Besi Mentah'");
  const besi44Id = besi44.rows[0]?.id;
  check('Komoditas Besi Mentah ada untuk tes stok', !!besi44Id, `id=${besi44Id}`);
  await pool.query('INSERT INTO company_stock (company_id, commodity_id, qty, tier) VALUES (999071, $1, 30, 3)', [besi44Id]);
  await pool.query('INSERT INTO company_stock (company_id, commodity_id, qty, tier) VALUES (999071, $1, 10, 1)', [besi44Id]);
  const csN44 = await pool.query('SELECT COUNT(*) AS n FROM company_stock WHERE company_id = 999071');
  check('Stok sama bahan beda tingkat berdampingan (T1 + T3)', Number(csN44.rows[0]?.n) === 2, `n=${csN44.rows[0]?.n}`);
  let dup44Err = null;
  try { await pool.query('INSERT INTO company_stock (company_id, commodity_id, qty, tier) VALUES (999071, $1, 5, 3)', [besi44Id]); } catch (e) { dup44Err = e; }
  check('Stok sama bahan + sama tingkat ditolak UNIQUE', !!dup44Err, dup44Err?.code || 'tidak error');
  const lvl44 = await pool.query('SELECT level FROM companies WHERE id = 999071');
  check('Perusahaan baru tersimpan tingkat 3', Number(lvl44.rows[0]?.level) === 3, `level=${lvl44.rows[0]?.level}`);
  // Migrasi ulang idempotent: turunkan versi ke 43 → initDb → skema 45 + data tetap ada.
  await pool.query("UPDATE db_meta SET value = '43' WHERE key = 'schema_version'");
  await initDb();
  const ver44 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi ulang = 52', ver44.rows[0]?.value === '75', `value=${ver44.rows[0]?.value}`);  const csN44b = await pool.query('SELECT COUNT(*) AS n FROM company_stock WHERE company_id = 999071');
  check('Idempotent: stok bertingkat tidak hilang setelah migrasi ulang', Number(csN44b.rows[0]?.n) === 2, `n=${csN44b.rows[0]?.n}`);
  const lvl44b = await pool.query('SELECT level FROM companies WHERE id = 999071');
  check('Idempotent: tingkat perusahaan tidak hilang setelah migrasi ulang', Number(lvl44b.rows[0]?.level) === 3, `level=${lvl44b.rows[0]?.level}`);
  await pool.query('DELETE FROM company_stock WHERE company_id = 999071');
  await pool.query('DELETE FROM companies WHERE id = 999071');
  await pool.query('DELETE FROM citizens WHERE id = 999071');
  await pool.query('DELETE FROM users WHERE id = 999071');
  console.log('\n[45] v6.0.26 — Gelar Pemain: kolom citizens.title (skema 45)');
  // Simulasi DB versi lama: hapus kolom, turunkan versi ke 43.
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS title');
  await pool.query("UPDATE db_meta SET value = '43' WHERE key = 'schema_version'");
  await initDb();
  const ver45 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver45.rows[0]?.value === '75', `value=${ver45.rows[0]?.value}`);  const col45 = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'title'");
  check('Kolom citizens.title ada (TEXT, default NULL)', col45.rows[0]?.data_type === 'text' && (col45.rows[0]?.column_default === null || col45.rows[0]?.column_default === undefined), `type=${col45.rows[0]?.data_type}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999071, 'w45@test.local', 'w45', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999071, 999071, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  const null45 = await pool.query('SELECT title FROM citizens WHERE id = 999071');
  check('Pemain lama/baru: title default NULL (tanpa tag)', null45.rows[0]?.title === null, `title=${null45.rows[0]?.title}`);
  await pool.query(`UPDATE citizens SET title = 'Sultan 1' WHERE id = 999071`);
  const set45 = await pool.query('SELECT title FROM citizens WHERE id = 999071');
  check('Gelar "Sultan 1" tersimpan', set45.rows[0]?.title === 'Sultan 1', `title=${set45.rows[0]?.title}`);
  await pool.query(`UPDATE citizens SET title = NULL WHERE id = 999071`);
  const rm45 = await pool.query('SELECT title FROM citizens WHERE id = 999071');
  check('Hapus gelar → title kembali NULL', rm45.rows[0]?.title === null, `title=${rm45.rows[0]?.title}`);
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '43' WHERE key = 'schema_version'");
  await initDb();
  const ver45b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver45b.rows[0]?.value === '75', `value=${ver45b.rows[0]?.value}`);  const col45b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'title'");
  check('Idempotent: kolom title tetap 1 (tidak duplikat)', Number(col45b.rows[0]?.n) === 1, `n=${col45b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM citizens WHERE id = 999071');
  await pool.query('DELETE FROM users WHERE id = 999071');


  console.log('\n[46] v6.0.28 — Moderator & Brand Ambassador: kolom peran + 3 tabel (skema 46)');
  // Simulasi DB versi lama: hapus kolom/tabel fitur, turunkan versi ke 44.
  await pool.query('ALTER TABLE users DROP COLUMN IF EXISTS is_moderator');
  await pool.query('ALTER TABLE users DROP COLUMN IF EXISTS is_brand_ambassador');
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS ambassador_rp');
  await pool.query('DROP TABLE IF EXISTS ambassador_withdrawals');
  await pool.query('DROP TABLE IF EXISTS ambassador_clicks');
  await pool.query('DROP TABLE IF EXISTS mod_requests');
  await pool.query("UPDATE db_meta SET value = '44' WHERE key = 'schema_version'");
  await initDb();
  const ver46 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver46.rows[0]?.value === '75', `value=${ver46.rows[0]?.value}`);  const col46m = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_moderator'");
  check('Kolom users.is_moderator ada (INTEGER, default 0)', col46m.rows[0]?.data_type === 'integer' && Number(col46m.rows[0]?.column_default) === 0, `type=${col46m.rows[0]?.data_type} default=${col46m.rows[0]?.column_default}`);
  const col46a = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_brand_ambassador'");
  check('Kolom users.is_brand_ambassador ada (INTEGER, default 0)', col46a.rows[0]?.data_type === 'integer' && Number(col46a.rows[0]?.column_default) === 0, `type=${col46a.rows[0]?.data_type} default=${col46a.rows[0]?.column_default}`);
  const col46r = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'ambassador_rp'");
  check('Kolom citizens.ambassador_rp ada (INTEGER, default 0)', col46r.rows[0]?.data_type === 'integer' && Number(col46r.rows[0]?.column_default) === 0, `type=${col46r.rows[0]?.data_type} default=${col46r.rows[0]?.column_default}`);
  const t46 = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('mod_requests', 'ambassador_clicks', 'ambassador_withdrawals')");
  check('Tabel mod_requests + ambassador_clicks + ambassador_withdrawals ada (3)', Number(t46.rows[0]?.n) === 3, `n=${t46.rows[0]?.n}`);
  const col46v = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'ambassador_clicks' AND column_name IN ('valid', 'reason')");
  check('Kolom ambassador_clicks.valid + reason ada (anti-bot)', Number(col46v.rows[0]?.n) === 2, `n=${col46v.rows[0]?.n}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999072, 'w46@test.local', 'w46', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999072, 999072, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  const def46 = await pool.query('SELECT is_moderator, is_brand_ambassador FROM users WHERE id = 999072');
  check('Peran default 0 (bukan moderator/ambassador)', Number(def46.rows[0]?.is_moderator) === 0 && Number(def46.rows[0]?.is_brand_ambassador) === 0, `mod=${def46.rows[0]?.is_moderator} amb=${def46.rows[0]?.is_brand_ambassador}`);
  const rp46 = await pool.query('SELECT ambassador_rp FROM citizens WHERE id = 999072');
  check('Saldo ambassador default 0', Number(rp46.rows[0]?.ambassador_rp) === 0, `rp=${rp46.rows[0]?.ambassador_rp}`);
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '44' WHERE key = 'schema_version'");
  await initDb();
  const ver46b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver46b.rows[0]?.value === '75', `value=${ver46b.rows[0]?.value}`);  const col46b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'users' AND column_name IN ('is_moderator', 'is_brand_ambassador')");
  check('Idempotent: kolom peran tetap 2 (tidak duplikat)', Number(col46b.rows[0]?.n) === 2, `n=${col46b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM citizens WHERE id = 999072');
  await pool.query('DELETE FROM users WHERE id = 999072');

  console.log('\n[47] v6.0.32 — RS Lapangan menaikkan regen +10%: kolom citizens.energy_frac_milli (skema 47)');
  // Simulasi DB versi lama: hapus kolom, turunkan versi ke 46.
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS energy_frac_milli');
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver47 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver47.rows[0]?.value === '75', `value=${ver47.rows[0]?.value}`);
  const col47 = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'energy_frac_milli'");
  check('Kolom citizens.energy_frac_milli ada (INTEGER, default 0)', col47.rows[0]?.data_type === 'integer' && Number(col47.rows[0]?.column_default) === 0, `type=${col47.rows[0]?.data_type} default=${col47.rows[0]?.column_default}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999073, 'w47@test.local', 'w47', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999073, 999073, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  const def47 = await pool.query('SELECT energy_frac_milli FROM citizens WHERE id = 999073');
  check('Pecahan regen default 0 (tanpa windfall)', Number(def47.rows[0]?.energy_frac_milli) === 0, `frac=${def47.rows[0]?.energy_frac_milli}`);
  await pool.query(`UPDATE citizens SET energy_frac_milli = 200 WHERE id = 999073`);
  const set47 = await pool.query('SELECT energy_frac_milli FROM citizens WHERE id = 999073');
  check('Pecahan 200 mili tersimpan (0,2 energi)', Number(set47.rows[0]?.energy_frac_milli) === 200, `frac=${set47.rows[0]?.energy_frac_milli}`);
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver47b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver47b.rows[0]?.value === '75', `value=${ver47b.rows[0]?.value}`);
  const col47b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'energy_frac_milli'");
  check('Idempotent: kolom energy_frac_milli tetap 1 (tidak duplikat)', Number(col47b.rows[0]?.n) === 1, `n=${col47b.rows[0]?.n}`);
  const keep47 = await pool.query('SELECT energy_frac_milli FROM citizens WHERE id = 999073');
  check('Idempotent: nilai pecahan tidak hilang setelah migrasi ulang', Number(keep47.rows[0]?.energy_frac_milli) === 200, `frac=${keep47.rows[0]?.energy_frac_milli}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM citizens WHERE id = 999073');
  await pool.query('DELETE FROM users WHERE id = 999073');
  console.log('\n[48] v6.0.34 — Transparansi donasi: tabel leaderboards (skema 48)');
  // Simulasi DB versi lama: hapus tabel, turunkan versi ke 46.
  await pool.query('DROP TABLE IF EXISTS leaderboards');
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver48 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver48.rows[0]?.value === '75', `value=${ver48.rows[0]?.value}`);
  const t48 = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename = 'leaderboards'");
  check('Tabel leaderboards ada', Number(t48.rows[0]?.n) === 1, `n=${t48.rows[0]?.n}`);
  const col48 = await pool.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'leaderboards' ORDER BY ordinal_position");
  check('Kolom leaderboards lengkap (id, kind, name, amount_rp, note, created_at, updated_at)',
    col48.rows.map((r) => r.column_name).join(',') === 'id,kind,name,amount_rp,note,created_at,updated_at',
    col48.rows.map((r) => r.column_name).join(','));
  const chk48 = await pool.query("SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'leaderboards'::regclass AND contype = 'c'");
  check('CHECK kind hanya donasi/topup + amount_rp >= 0', chk48.rows.length >= 2, chk48.rows.map((r) => r.def).join(' | '));
  await pool.query(`INSERT INTO leaderboards (kind, name, amount_rp, note, created_at, updated_at) VALUES ('donasi', 'Donatur Uji', 500000, 'via QRIS', 0, 0)`);
  const row48 = await pool.query(`SELECT kind, name, amount_rp FROM leaderboards WHERE name = 'Donatur Uji'`);
  check('Entri leaderboard tersimpan (kind donasi, 500.000)', row48.rows[0]?.kind === 'donasi' && Number(row48.rows[0]?.amount_rp) === 500000, `kind=${row48.rows[0]?.kind} amount=${row48.rows[0]?.amount_rp}`);
  let badKind48 = null;
  try { await pool.query(`INSERT INTO leaderboards (kind, name, amount_rp, created_at, updated_at) VALUES ('lain', 'X', 1, 0, 0)`); } catch (e) { badKind48 = e; }
  check('CHECK menolak kind selain donasi/topup', !!badKind48, badKind48?.code || 'tidak ditolak');
  let badAmt48 = null;
  try { await pool.query(`INSERT INTO leaderboards (kind, name, amount_rp, created_at, updated_at) VALUES ('donasi', 'X', -1, 0, 0)`); } catch (e) { badAmt48 = e; }
  check('CHECK menolak amount_rp negatif', !!badAmt48, badAmt48?.code || 'tidak ditolak');
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver48b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 48', ver48b.rows[0]?.value === '75', `value=${ver48b.rows[0]?.value}`);
  const t48b = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename = 'leaderboards'");
  check('Idempotent: tabel leaderboards tetap 1 (tidak duplikat)', Number(t48b.rows[0]?.n) === 1, `n=${t48b.rows[0]?.n}`);
  const row48b = await pool.query(`SELECT COUNT(*) AS n FROM leaderboards WHERE name = 'Donatur Uji'`);
  check('Idempotent: entri lama tidak hilang/duplikat', Number(row48b.rows[0]?.n) === 1, `n=${row48b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query(`DELETE FROM leaderboards WHERE name = 'Donatur Uji'`);

  console.log('\n[49] v6.0.36 — Mode Brutal: kolom auto-work + Minuman Energi di FACTORY_PRODUCTS (skema 49)');
  // Simulasi DB versi lama: hapus kolom fitur, turunkan versi ke 46.
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS auto_work_mode');
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS auto_work_drinks');
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS auto_work_brutal_empty');
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver49 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver49.rows[0]?.value === '75', `value=${ver49.rows[0]?.value}`);
  const col49m = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'auto_work_mode'");
  check('Kolom citizens.auto_work_mode ada (TEXT, default normal)', col49m.rows[0]?.data_type === 'text' && String(col49m.rows[0]?.column_default).includes('normal'), `type=${col49m.rows[0]?.data_type} default=${col49m.rows[0]?.column_default}`);
  const col49d = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'auto_work_drinks'");
  check('Kolom citizens.auto_work_drinks ada (INTEGER, default 0)', col49d.rows[0]?.data_type === 'integer' && Number(col49d.rows[0]?.column_default) === 0, `type=${col49d.rows[0]?.data_type} default=${col49d.rows[0]?.column_default}`);
  const col49e = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'auto_work_brutal_empty'");
  check('Kolom citizens.auto_work_brutal_empty ada (INTEGER, default 0)', col49e.rows[0]?.data_type === 'integer' && Number(col49e.rows[0]?.column_default) === 0, `type=${col49e.rows[0]?.data_type} default=${col49e.rows[0]?.column_default}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999073, 'w49@test.local', 'w49', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999073, 999073, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  const def49 = await pool.query('SELECT auto_work_mode, auto_work_drinks, auto_work_brutal_empty FROM citizens WHERE id = 999073');
  check('Default mode brutal: normal / 0 kaleng / flag 0', def49.rows[0]?.auto_work_mode === 'normal' && Number(def49.rows[0]?.auto_work_drinks) === 0 && Number(def49.rows[0]?.auto_work_brutal_empty) === 0, `mode=${def49.rows[0]?.auto_work_mode} drinks=${def49.rows[0]?.auto_work_drinks} empty=${def49.rows[0]?.auto_work_brutal_empty}`);

  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver49b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 51', ver49b.rows[0]?.value === '75', `value=${ver49b.rows[0]?.value}`);
  const col49b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name IN ('auto_work_mode', 'auto_work_drinks', 'auto_work_brutal_empty')");
  check('Idempotent: kolom brutal tetap 3 (tidak duplikat)', Number(col49b.rows[0]?.n) === 3, `n=${col49b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM citizens WHERE id = 999073');
  await pool.query('DELETE FROM users WHERE id = 999073');

  console.log('\n[51] v7.0.6 — Menu Freelance: tabel ambassador_applications (skema 51)');
  // (Celah penomoran lama: skema 50/hukum-7 tidak punya seksi di file ini;
  // seksi ini memakai nomor skema supaya nomor = skema, seperti [46]–[49].)
  // Simulasi DB versi lama: hapus tabel pengajuan, turunkan versi ke 50.
  await pool.query('DROP TABLE IF EXISTS ambassador_applications CASCADE');
  await pool.query("UPDATE db_meta SET value = '50' WHERE key = 'schema_version'");
  await initDb();
  const ver51 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver51.rows[0]?.value === '75', `value=${ver51.rows[0]?.value}`);
  const tbl51 = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'ambassador_applications'");
  check('Tabel ambassador_applications ada', Number(tbl51.rows[0]?.n) === 1, `n=${tbl51.rows[0]?.n}`);
  const col51 = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'ambassador_applications' ORDER BY ordinal_position");
  const cols51 = col51.rows.map((r) => r.column_name);
  check('Kolom pengajuan lengkap (id, user_id, citizen_id, reason, social, status, created_at, decided_by, decided_at, admin_note)',
    ['id', 'user_id', 'citizen_id', 'reason', 'social', 'status', 'created_at', 'decided_by', 'decided_at', 'admin_note'].every((c) => cols51.includes(c)), cols51.join(','));
  // CHECK status ditegakkan: status di luar daftar ditolak.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999074, 'w50@test.local', 'w50', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999074, 999074, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  let bad51 = false;
  try {
    await pool.query(`INSERT INTO ambassador_applications (user_id, citizen_id, reason, status, created_at) VALUES (999074, 999074, 'alasan tes', 'bogus', 0)`);
  } catch { bad51 = true; }
  check('CHECK status: nilai bogus ditolak', bad51);
  const ok51 = await pool.query(`INSERT INTO ambassador_applications (user_id, citizen_id, reason, social, status, created_at) VALUES (999074, 999074, 'alasan tes yang cukup panjang', '@w50', 'pending', 0) RETURNING id`);
  check('Pengajuan pending tersimpan', !!ok51.rows[0]?.id, `id=${ok51.rows[0]?.id}`);

  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '50' WHERE key = 'schema_version'");
  await initDb();
  const ver51b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 51', ver51b.rows[0]?.value === '75', `value=${ver51b.rows[0]?.value}`);
  const tbl51b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'ambassador_applications'");
  check('Idempotent: tabel pengajuan tetap 1 (tidak duplikat)', Number(tbl51b.rows[0]?.n) === 1, `n=${tbl51b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM ambassador_applications WHERE user_id = 999074');
  await pool.query('DELETE FROM citizens WHERE id = 999074');
  await pool.query('DELETE FROM users WHERE id = 999074');
  console.log('\n[52] v7.0.8 — Misi harian wajib chat: tabel chat_room_counts (skema 52)');
  // Simulasi DB versi lama: hapus tabel, turunkan versi ke 51.
  await pool.query('DROP TABLE IF EXISTS chat_room_counts');
  await pool.query("UPDATE db_meta SET value = '51' WHERE key = 'schema_version'");
  await initDb();
  const ver52 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver52.rows[0]?.value === '75', `value=${ver52.rows[0]?.value}`);
  const t52 = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename = 'chat_room_counts'");
  check('Tabel chat_room_counts ada', Number(t52.rows[0]?.n) === 1, `n=${t52.rows[0]?.n}`);
  const col52 = await pool.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'chat_room_counts' ORDER BY ordinal_position");
  check('Kolom chat_room_counts lengkap (user_id, room, day_start, count, first/last_counted_at)',
    ['user_id', 'room', 'day_start', 'count', 'first_counted_at', 'last_counted_at'].every((c) => col52.rows.some((r) => r.column_name === c)),
    JSON.stringify(col52.rows.map((r) => r.column_name)));
  const uq52 = await pool.query("SELECT COUNT(*) AS n FROM pg_indexes WHERE tablename = 'chat_room_counts' AND indexdef LIKE '%UNIQUE%'");
  check('UNIQUE (user_id, room, day_start) ada', Number(uq52.rows[0]?.n) >= 1, `n=${uq52.rows[0]?.n}`);
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal,
  // dan baris yang sudah ada tidak hilang.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999074, 'w52@test.local', 'w52', 'x', 0)`);
  await pool.query(`INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (999074, 'global', '2026-11-29', 3, 1000, 2000)`);
  await pool.query("UPDATE db_meta SET value = '51' WHERE key = 'schema_version'");
  await initDb();
  const ver52b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 54', ver52b.rows[0]?.value === '75', `value=${ver52b.rows[0]?.value}`);
  const keep52 = await pool.query("SELECT count FROM chat_room_counts WHERE user_id = 999074 AND room = 'global' AND day_start = '2026-11-29'");
  check('Idempotent: baris hitung tidak hilang setelah migrasi ulang', Number(keep52.rows[0]?.count) === 3, `count=${keep52.rows[0]?.count}`);
  // Bersihkan seed.
  await pool.query("DELETE FROM chat_room_counts WHERE user_id = 999074");
  await pool.query('DELETE FROM users WHERE id = 999074');
  console.log('\n[52b] v7.0.8 — Denda misi chat: tabel chat_mission_fines (skema 52)');
  // Simulasi DB versi lama: hapus tabel, turunkan versi ke 51.
  await pool.query('DROP TABLE IF EXISTS chat_mission_fines');
  await pool.query("UPDATE db_meta SET value = '51' WHERE key = 'schema_version'");
  await initDb();
  const t52f = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename = 'chat_mission_fines'");
  check('Tabel chat_mission_fines ada', Number(t52f.rows[0]?.n) === 1, `n=${t52f.rows[0]?.n}`);
  const col52f = await pool.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'chat_mission_fines' ORDER BY ordinal_position");
  check('Kolom chat_mission_fines lengkap (user_id, day_start, amount, fined_at)',
    ['user_id', 'day_start', 'amount', 'fined_at'].every((c) => col52f.rows.some((r) => r.column_name === c)),
    JSON.stringify(col52f.rows.map((r) => r.column_name)));
  const uq52f = await pool.query("SELECT COUNT(*) AS n FROM pg_indexes WHERE tablename = 'chat_mission_fines' AND indexdef LIKE '%UNIQUE%'");
  check('UNIQUE (user_id, day_start) ada', Number(uq52f.rows[0]?.n) >= 1, `n=${uq52f.rows[0]?.n}`);
  // Watermark denda diinisialisasi migrasi = hari WIB ini.
  const wibToday52 = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const mark52 = await pool.query("SELECT value FROM db_meta WHERE key = 'chat_fine_settled_through'");
  check('Watermark chat_fine_settled_through = hari WIB ini',
    mark52.rows[0]?.value === wibToday52,
    `value=${mark52.rows[0]?.value} harap=${wibToday52}`);
  // Idempotent: migrasi ulang tidak mendobel/gagal, baris denda tidak hilang.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999075, 'w52f@test.local', 'w52f', 'x', 0)`);
  await pool.query(`INSERT INTO chat_mission_fines (user_id, day_start, amount, fined_at) VALUES (999075, '2026-11-28', 20, 1000)`);
  await pool.query("UPDATE db_meta SET value = '51' WHERE key = 'schema_version'");
  await initDb();
  const ver52c = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent denda: versi tetap 54', ver52c.rows[0]?.value === '75', `value=${ver52c.rows[0]?.value}`);
  const keep52f = await pool.query("SELECT amount FROM chat_mission_fines WHERE user_id = 999075 AND day_start = '2026-11-28'");
  check('Idempotent denda: baris denda tidak hilang setelah migrasi ulang', Number(keep52f.rows[0]?.amount) === 20, `amount=${keep52f.rows[0]?.amount}`);
  // Watermark tidak dimundurkan migrasi ulang (hari yang sudah selesai tetap selesai).
  const mark52b = await pool.query("SELECT value FROM db_meta WHERE key = 'chat_fine_settled_through'");
  check('Idempotent denda: watermark tidak berubah setelah migrasi ulang',
    mark52b.rows[0]?.value === mark52.rows[0]?.value,
    `sebelum=${mark52.rows[0]?.value} sesudah=${mark52b.rows[0]?.value}`);
  // Bersihkan seed denda.
  await pool.query("DELETE FROM chat_mission_fines WHERE user_id = 999075");
  await pool.query('DELETE FROM users WHERE id = 999075');

  console.log('\n[53] v7.0.11 — Komisi per klik per-ambassador: kolom citizens.ambassador_click_rp (skema 53)');
  // Simulasi DB versi lama: hapus kolom fitur, turunkan versi ke 49.
  await pool.query('ALTER TABLE citizens DROP COLUMN IF EXISTS ambassador_click_rp');
  await pool.query("UPDATE db_meta SET value = '52' WHERE key = 'schema_version'");
  await initDb();
  const ver53 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver53.rows[0]?.value === '75', `value=${ver53.rows[0]?.value}`);
  const col53 = await pool.query("SELECT data_type, column_default FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'ambassador_click_rp'");
  check('Kolom citizens.ambassador_click_rp ada (INTEGER, default NULL)', col53.rows[0]?.data_type === 'integer' && col53.rows[0]?.column_default === null, `type=${col53.rows[0]?.data_type} default=${col53.rows[0]?.column_default}`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999074, 'w50@test.local', 'w50', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999074, 999074, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  const def53 = await pool.query('SELECT ambassador_click_rp FROM citizens WHERE id = 999074');
  check('Ambassador lama: tarif NULL (pakai default global Rp10)', def53.rows[0]?.ambassador_click_rp === null, `click_rp=${def53.rows[0]?.ambassador_click_rp}`);
  await pool.query(`UPDATE citizens SET ambassador_click_rp = 25 WHERE id = 999074`);
  const set53 = await pool.query('SELECT ambassador_click_rp FROM citizens WHERE id = 999074');
  check('Tarif kustom 25 tersimpan', Number(set53.rows[0]?.ambassador_click_rp) === 25, `click_rp=${set53.rows[0]?.ambassador_click_rp}`);
  await pool.query(`UPDATE citizens SET ambassador_click_rp = 0 WHERE id = 999074`);
  const zero53 = await pool.query('SELECT ambassador_click_rp FROM citizens WHERE id = 999074');
  check('Tarif 0 tersimpan (bukan NULL — tidak dapat komisi)', Number(zero53.rows[0]?.ambassador_click_rp) === 0, `click_rp=${zero53.rows[0]?.ambassador_click_rp}`);
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '52' WHERE key = 'schema_version'");
  await initDb();
  const ver53b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 54', ver53b.rows[0]?.value === '75', `value=${ver53b.rows[0]?.value}`);
  const col53b = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'citizens' AND column_name = 'ambassador_click_rp'");
  check('Idempotent: kolom click_rp tetap 1 (tidak duplikat)', Number(col53b.rows[0]?.n) === 1, `n=${col53b.rows[0]?.n}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM citizens WHERE id = 999074');
  await pool.query('DELETE FROM users WHERE id = 999074');
  console.log('\n[54] v7.0.14 — Leaderboard Chat harian: 2 tabel baru (skema 54)');
  // Simulasi DB versi lama: hapus tabel fitur, turunkan versi ke 46.
  await pool.query('DROP TABLE IF EXISTS chat_day_rewards');
  await pool.query('DROP TABLE IF EXISTS chat_day_counts');
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver54 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Versi skema setelah migrasi = 75', ver54.rows[0]?.value === '75', `value=${ver54.rows[0]?.value}`);
  const t54 = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('chat_day_counts', 'chat_day_rewards')");
  check('Tabel chat_day_counts + chat_day_rewards ada (2)', Number(t54.rows[0]?.n) === 2, `n=${t54.rows[0]?.n}`);
  const col54c = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'chat_day_counts' AND column_name IN ('user_id', 'day_start', 'count', 'first_counted_at', 'last_counted_at')");
  check('Kolom chat_day_counts lengkap (5)', Number(col54c.rows[0]?.n) === 5, `n=${col54c.rows[0]?.n}`);
  const col54r = await pool.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_name = 'chat_day_rewards' AND column_name IN ('day_start', 'user_id', 'rank', 'gold', 'granted_at')");
  check('Kolom chat_day_rewards lengkap (5)', Number(col54r.rows[0]?.n) === 5, `n=${col54r.rows[0]?.n}`);
  const uq54 = await pool.query("SELECT COUNT(*) AS n FROM pg_indexes WHERE tablename IN ('chat_day_counts', 'chat_day_rewards') AND indexdef ILIKE '%UNIQUE%'");
  check('UNIQUE index ada di kedua tabel (3: hitungan + 2x hadiah)', Number(uq54.rows[0]?.n) === 3, `n=${uq54.rows[0]?.n}`);
  // UNIQUE menolak baris ganda — penanda idempotensi hadiah.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999076, 'w54@test.local', 'w54', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999076, 999076, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query(`INSERT INTO chat_day_counts (user_id, day_start, count, first_counted_at, last_counted_at) VALUES (999076, '2026-11-28', 3, 1000, 2000)`);
  let dup54 = false;
  try {
    await pool.query(`INSERT INTO chat_day_counts (user_id, day_start, count, first_counted_at, last_counted_at) VALUES (999076, '2026-11-28', 1, 3000, 3000)`);
  } catch { dup54 = true; }
  check('UNIQUE(user_id, day_start) menolak baris ganda', dup54, '');
  await pool.query(`INSERT INTO chat_day_rewards (day_start, user_id, rank, gold, granted_at) VALUES ('2026-11-28', 999076, 1, 300, 4000)`);
  let dup54r = false;
  try {
    await pool.query(`INSERT INTO chat_day_rewards (day_start, user_id, rank, gold, granted_at) VALUES ('2026-11-28', 999076, 2, 200, 4000)`);
  } catch { dup54r = true; }
  check('UNIQUE(day_start, user_id) menolak hadiah ganda', dup54r, '');
  // Idempotent: migrasi ulang (turunkan versi lagi) tidak mendobel/gagal.
  await pool.query("UPDATE db_meta SET value = '46' WHERE key = 'schema_version'");
  await initDb();
  const ver54b = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Idempotent: versi tetap 54', ver54b.rows[0]?.value === '75', `value=${ver54b.rows[0]?.value}`);
  const t54b = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('chat_day_counts', 'chat_day_rewards')");
  check('Idempotent: kedua tabel tetap ada (2)', Number(t54b.rows[0]?.n) === 2, `n=${t54b.rows[0]?.n}`);
  const cnt54 = await pool.query("SELECT count FROM chat_day_counts WHERE user_id = 999076 AND day_start = '2026-11-28'");
  check('Idempotent: data seed tidak hilang (count 3)', Number(cnt54.rows[0]?.count) === 3, `count=${cnt54.rows[0]?.count}`);
  // Bersihkan seed.
  await pool.query('DELETE FROM chat_day_rewards WHERE user_id = 999076');
  await pool.query('DELETE FROM chat_day_counts WHERE user_id = 999076');
  await pool.query('DELETE FROM citizens WHERE id = 999076');
  await pool.query('DELETE FROM users WHERE id = 999076');

  console.log('\n[55] Regresi setval tabel kosong (OUTAGE 30 Nov 2026, v7.0.37)');
  // OUTAGE 22:09 WIB: ensurePgIdentity menjalankan setval(seq, MAX(id))
  // di tabel KOSONG → COALESCE → 0 → setval(seq, 0) melempar "value 0 is
  // out of bounds" (MINVALUE sequence = 1) → boot mati di migrateTransfers
  // (migrasi dalam 1 tx → rollback total → 502 permanen). Fix: setval ke
  // COALESCE(MAX(id),0)+1 dengan is_called=false (kosong → 1, MAX=5 → 6).
  // Seksi ini MENJALANKAN setval-nya terhadap Postgres SUNGGUHAN (bukan
  // pg-mem — di pg-test.js baris setval dilewati karena PG_MEM_TEST=1):
  // simulasi keadaan live — ketiga tabel dibuat ulang pola LAMA (id
  // INTEGER PRIMARY KEY polos, KOSONG, persis v7.0.32/v7.0.33), lalu
  // initDb penuh. Sebelum fix, initDb melempar dan seksi ini gagal;
  // sesudah fix, initDb sukses dan INSERT tanpa id menghasilkan id 1, 2.
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999077, 'w55@test.local', 'w55', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999077, 999077, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query(`INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999078, 'w55b@test.local', 'w55b', 'x', 0)`);
  await pool.query(`INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES (999078, 999078, 1, 0, 100, 0, 0, 0, 2, 2, 0)`);
  await pool.query('DROP TABLE IF EXISTS transfers');
  await pool.query('DROP TABLE IF EXISTS deposits');
  await pool.query('DROP TABLE IF EXISTS account_inspections');
  await pool.query(`CREATE TABLE transfers (
    id INTEGER PRIMARY KEY,
    sender_id INTEGER NOT NULL REFERENCES citizens(id),
    receiver_id INTEGER NOT NULL REFERENCES citizens(id),
    currency TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    fee REAL NOT NULL CHECK (fee >= 0),
    bank TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    day_key TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    deliver_at BIGINT NOT NULL,
    delivered_at BIGINT NOT NULL DEFAULT 0
  )`);
  await pool.query(`CREATE TABLE deposits (
    id INTEGER PRIMARY KEY,
    citizen_id INTEGER NOT NULL REFERENCES citizens(id),
    currency TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    bank TEXT NOT NULL,
    term_days INTEGER NOT NULL,
    rate REAL NOT NULL CHECK (rate >= 0),
    interest REAL NOT NULL CHECK (interest >= 0),
    status TEXT NOT NULL DEFAULT 'active',
    created_at BIGINT NOT NULL,
    mature_at BIGINT NOT NULL,
    closed_at BIGINT NOT NULL DEFAULT 0
  )`);
  await pool.query(`CREATE TABLE account_inspections (
    id INTEGER PRIMARY KEY,
    inspector_id INTEGER NOT NULL REFERENCES citizens(id),
    inspector_kind TEXT NOT NULL,
    target_id INTEGER NOT NULL REFERENCES citizens(id),
    created_at BIGINT NOT NULL
  )`);
  let init55ok = false;
  let init55err = '';
  try { await resetVersion(); await initDb(); init55ok = true; }
  catch (e) { init55err = e.message || String(e); }
  check('initDb penuh di tabel-kosong legacy TIDAK crash (regresi setval 0)', init55ok, init55err);
  const id55 = await pool.query("SELECT is_identity FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transfers' AND column_name = 'id'");
  check('transfers.id kini identity (YES)', id55.rows[0]?.is_identity === 'YES', `is_identity=${id55.rows[0]?.is_identity}`);
  const now55 = Date.now();
  const dep55 = await pool.query(`INSERT INTO deposits (citizen_id, currency, amount, bank, term_days, rate, interest, status, created_at, mature_at, closed_at)
    VALUES (999077, 'idr', 50000, 'parlementer', 7, 0.025, 1250, 'active', $1, $2, 0) RETURNING id`, [now55, now55 + 7 * 86400000]);
  check('INSERT deposits tanpa id di tabel kosong hasil migrasi (id = 1)', dep55.rows[0]?.id === 1, `id=${dep55.rows[0]?.id}`);
  const tr55 = await pool.query(`INSERT INTO transfers (sender_id, receiver_id, currency, amount, fee, bank, status, day_key, created_at, deliver_at, delivered_at)
    VALUES (999077, 999078, 'idr', 10000, 0, 'parlementer', 'done', '2026-11-30', $1, $1, $1) RETURNING id`, [now55]);
  check('INSERT transfers tanpa id di tabel kosong hasil migrasi (id = 1)', tr55.rows[0]?.id === 1, `id=${tr55.rows[0]?.id}`);
  const ins55 = await pool.query(`INSERT INTO account_inspections (inspector_id, inspector_kind, target_id, created_at)
    VALUES (999077, 'kpk', 999078, $1) RETURNING id`, [now55]);
  check('INSERT account_inspections tanpa id di tabel kosong hasil migrasi (id = 1)', ins55.rows[0]?.id === 1, `id=${ins55.rows[0]?.id}`);
  const dep55b = await pool.query(`INSERT INTO deposits (citizen_id, currency, amount, bank, term_days, rate, interest, status, created_at, mature_at, closed_at)
    VALUES (999077, 'idr', 60000, 'parlementer', 3, 0.01, 600, 'active', $1, $2, 0) RETURNING id`, [now55, now55 + 3 * 86400000]);
  check('INSERT deposits ke-2 di tabel kosong hasil migrasi (id = 2, sequence jalan)', dep55b.rows[0]?.id === 2, `id=${dep55b.rows[0]?.id}`);
  // Bersihkan seed seksi ini.
  await pool.query('DELETE FROM account_inspections WHERE inspector_id = 999077');
  await pool.query('DELETE FROM transfers WHERE sender_id = 999077');
  await pool.query('DELETE FROM deposits WHERE citizen_id = 999077');
  await pool.query('DELETE FROM citizens WHERE id IN (999077, 999078)');
  await pool.query('DELETE FROM users WHERE id IN (999077, 999078)');

  console.log('\n[56] Migrasi uang daerah sebagai mata uang pegangan (v7.0.48, skema 60)');
  // PELAJARAN OUTAGE 30 Nov 2026: SQL migrasi yang hanya jalan di Postgres
  // sungguhan WAJIB diverifikasi terhadap Postgres sungguhan — migrasi ini
  // (migrateLocalCurrency) tidak teruji hijau pg-mem. Seksi ini menjalankannya
  // di Postgres sungguhan: seed warga bersaldo USD (pra-migrasi) di wilayah
  // berkurs 2 / 0,5 / 0 / tanpa wilayah, hapus flag, initDb, lalu tegaskan
  // konversi 1:1 di kurs migrasi (nilai Rupiah tidak berubah).
  // Simpan kurs asli wilayah 2/3/4 untuk dipulihkan di akhir seksi.
  const rates56 = await pool.query('SELECT id, exchange_rate FROM regions WHERE id IN (2,3,4) ORDER BY id');
  const rateMap56 = Object.fromEntries(rates56.rows.map((r) => [r.id, r.exchange_rate]));
  await pool.query('UPDATE regions SET exchange_rate = 2 WHERE id = 2');
  await pool.query('UPDATE regions SET exchange_rate = 0.5 WHERE id = 3');
  await pool.query('UPDATE regions SET exchange_rate = 0 WHERE id = 4');
  // (a) Migrasi di tabel citizens kosong (seksi sebelumnya membersihkan
  // seednya) tidak crash — UPDATE 0 baris.
  await pool.query("DELETE FROM db_meta WHERE key = 'local_currency_migrated'");
  let init56aOk = false; let init56aErr = '';
  try { await resetVersion(); await initDb(); init56aOk = true; }
  catch (e) { init56aErr = e.message || String(e); }
  check('initDb + migrasi di citizens kosong TIDAK crash', init56aOk, init56aErr);
  // (b) Seed 4 warga bersaldo 100 USD (pra-migrasi) di kurs berbeda.
  for (const [uid, home] of [[999081, 2], [999082, 3], [999083, 4], [999084, 9999]]) {
    await pool.query('INSERT INTO users (id, email, username, pass_hash, created_at) VALUES ($1, $2, $3, \'x\', 0)', [uid, `w56_${uid}@test.local`, `w56_${uid}`]);
    await pool.query('INSERT INTO citizens (id, user_id, level, xp, energy, gold, usd, total_salary, region_id, home_region_id, created_at) VALUES ($1, $1, 1, 0, 100, 0, 100, 0, $2, $2, 0)', [uid, home]);
  }
  await pool.query("DELETE FROM db_meta WHERE key = 'local_currency_migrated'");
  let init56bOk = false; let init56bErr = '';
  try { await resetVersion(); await initDb(); init56bOk = true; }
  catch (e) { init56bErr = e.message || String(e); }
  check('initDb + migrasi lokal jalan (flag dihapus dulu)', init56bOk, init56bErr);
  const bal56 = async (id) => Number((await pool.query('SELECT usd FROM citizens WHERE id = $1', [id])).rows[0]?.usd);
  check('100 USD @ kurs 2 → 915.000 lokal (1:1, Rp 1.830.000 tetap)', Math.abs((await bal56(999081)) - 915000) < 0.01, `usd=${await bal56(999081)}`);
  check('100 USD @ kurs 0,5 → 3.660.000 lokal (1:1)', Math.abs((await bal56(999082)) - 3660000) < 0.01, `usd=${await bal56(999082)}`);
  check('100 USD @ kurs 0 → fallback 1 → 1.830.000 lokal', Math.abs((await bal56(999083)) - 1830000) < 0.01, `usd=${await bal56(999083)}`);
  check('100 USD tanpa wilayah (home 9999) → fallback 1 → 1.830.000 lokal', Math.abs((await bal56(999084)) - 1830000) < 0.01, `usd=${await bal56(999084)}`);
  const flag56 = await pool.query("SELECT value FROM db_meta WHERE key = 'local_currency_migrated'");
  check('Flag local_currency_migrated ditulis (= 1)', flag56.rows[0]?.value === '1', `value=${flag56.rows[0]?.value}`);
  const col56 = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transfers' AND column_name = 'amount_rp'");
  check('Kolom transfers.amount_rp ada', col56.rows.length === 1, `n=${col56.rows.length}`);
  const ver56 = await pool.query("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Skema 75 setelah migrasi', Number(ver56.rows[0]?.value) === 75, `schema=${ver56.rows[0]?.value}`);
  // (c) Idempotensi: initDb lagi TANPA menghapus flag — saldo tidak berubah
  // (tidak ada konversi ganda).
  await resetVersion(); await initDb();
  check('Idempotensi: initDb ke-2 (flag ada) tidak mengubah saldo', Math.abs((await bal56(999081)) - 915000) < 0.01 && Math.abs((await bal56(999082)) - 3660000) < 0.01, `a=${await bal56(999081)} b=${await bal56(999082)}`);
  // Bersihkan seed + pulihkan kurs wilayah.
  await pool.query('DELETE FROM citizens WHERE id IN (999081, 999082, 999083, 999084)');
  await pool.query('DELETE FROM users WHERE id IN (999081, 999082, 999083, 999084)');
  for (const [id, rate] of Object.entries(rateMap56)) await pool.query('UPDATE regions SET exchange_rate = $1 WHERE id = $2', [rate, Number(id)]);

  console.log('\n[57] Bug #90 — upsert share_holdings di Postgres sungguhan (GUMINTANG, 2 Des 2026)');
  // Beli saham IPO gagal di live dengan `column reference "shares" is
  // ambiguous` (42702): `ON CONFLICT DO UPDATE SET shares = shares + ?`
  // tanpa kualifikasi cocok dengan baris lama DAN `excluded`. SQLite
  // menyelesaikan nama itu ke tabel target, jadi semua tes lokal lolos.
  // Bentuk benar (api-shares.js, cermin api-military.js):
  // `SET shares = share_holdings.shares + excluded.shares`.
  // Tes ini menjalankan SQL PERSIS bentuk perbaikan terhadap Postgres
  // sungguhan (bukan pg-mem), termasuk kontrol negatif bentuk lama.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999090, 'amb90@test.local', 'warga_amb90', 'x', 0)");
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999091, 'amb91@test.local', 'warga_amb91', 'x', 0)");
  await pool.query('INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at) VALUES (999090, 999090, 1, 1, 0)');
  await pool.query('INSERT INTO citizens (id, user_id, region_id, home_region_id, created_at) VALUES (999091, 999091, 1, 1, 0)');
  await pool.query("INSERT INTO companies (id, owner_id, name, type, region_id, level, created_at) VALUES (999090, 999090, 'PT Ambig Sembilan Puluh', 'factory', 1, 2, 0)");
  await pool.query('INSERT INTO company_shares (company_id, total_shares, price_usd, dividend_pct, created_at) VALUES (999090, 1000, 0.55, 30, 0)');
  const upsert90 = `INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES ($1,$2,$3)
    ON CONFLICT (company_id, citizen_id) DO UPDATE SET shares = share_holdings.shares + excluded.shares`;
  await pool.query(upsert90, [999090, 999091, 100]);
  const h90a = await pool.query('SELECT shares FROM share_holdings WHERE company_id = $1 AND citizen_id = $2', [999090, 999091]);
  check('BUG #90: upsert pertama (beli IPO 100) OK di Postgres sungguhan', Number(h90a.rows[0]?.shares) === 100, `shares=${h90a.rows[0]?.shares}`);
  await pool.query(upsert90, [999090, 999091, 50]);
  const h90b = await pool.query('SELECT shares FROM share_holdings WHERE company_id = $1 AND citizen_id = $2', [999090, 999091]);
  check('BUG #90: upsert kedua (beli lagi 50) menumpuk jadi 150', Number(h90b.rows[0]?.shares) === 150, `shares=${h90b.rows[0]?.shares}`);
  // Kontrol negatif: bentuk lama HARUS ditolak 42702 — bila tidak, tes ini
  // tidak lagi membedakan (mis. perilaku Postgres berubah).
  let oldFormErr = '';
  try {
    await pool.query(`INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES ($1,$2,$3)
      ON CONFLICT (company_id, citizen_id) DO UPDATE SET shares = shares + $4`, [999090, 999091, 10, 10]);
  } catch (e) { oldFormErr = e.code || e.message || ''; }
  check('BUG #90 (kontrol negatif): bentuk lama `SET shares = shares + ?` ditolak Postgres (42702)', oldFormErr === '42702', `code=${oldFormErr}`);
  const h90c = await pool.query('SELECT shares FROM share_holdings WHERE company_id = $1 AND citizen_id = $2', [999090, 999091]);
  check('BUG #90: kontrol negatif tidak mengubah holding (tetap 150)', Number(h90c.rows[0]?.shares) === 150, `shares=${h90c.rows[0]?.shares}`);
  // Penjaga bentuk query di kode: tiga upsert saham terkualifikasi.
  const sharesSrc90 = fs.readFileSync(path.join(ROOT, 'src', 'api-shares.js'), 'utf8');
  check('BUG #90: api-shares.js tanpa `DO UPDATE SET shares = shares +` (tanpa kualifikasi)',
    !/DO UPDATE SET shares = shares \+/.test(sharesSrc90));
  check('BUG #90: tiga upsert saham memakai `share_holdings.shares + excluded.shares`',
    (sharesSrc90.match(/DO UPDATE SET shares = share_holdings\.shares \+ excluded\.shares/g) || []).length === 3);
  await pool.query('DELETE FROM share_holdings WHERE company_id = 999090');
  await pool.query('DELETE FROM company_shares WHERE company_id = 999090');
  await pool.query('DELETE FROM companies WHERE id = 999090');
  await pool.query('DELETE FROM citizens WHERE id IN (999090, 999091)');
  await pool.query('DELETE FROM users WHERE id IN (999090, 999091)');

  console.log('\n[58] Bug registrasi — upsert account_ips di Postgres sungguhan (2 Des 2026)');
  // Pendaftaran akun baru gagal DIAM-DIAM di live sejak v7.0.75: register
  // mengembalikan 200 + cookie + toast selamat datang, tapi baris user
  // HILANG (login "Email belum terdaftar", /api/me "Warga tidak ditemukan",
  // populasi mentok 1.774, ~50 pendaftaran gagal diam-diam 12:40–13:20).
  // Akar: upsert di recordLoginSignals (api-antiganda.js)
  // `ON CONFLICT (user_id, ip) DO UPDATE SET ... seen_count = seen_count + 1`
  // tanpa kualifikasi — di Postgres, `seen_count` cocok dengan kolom tabel
  // target DAN `excluded` → ambigu (42702). Upsert dipanggil DI DALAM tx
  // pembuatan user dalam try/catch: catch hanya log, tapi statement yang
  // gagal MERACUNI transaksi (aborted) sehingga COMMIT diam-diam menjadi
  // rollback (node-postgres tidak melempar). SQLite menyelesaikan nama itu
  // ke tabel target + isDetectableIp melewati 127.0.0.1, jadi semua tes
  // lokal buta — pola PERSIS bug #90 (v7.0.73).
  // Perbaikan (v7.0.77): (1) `seen_count = account_ips.seen_count + 1`;
  // (2) recordLoginSignals dipindah KELUAR tx registrasi (akses top-level,
  // seperti login) supaya bookkeeping tidak pernah bisa membatalkan user.
  await pool.query("INSERT INTO users (id, email, username, pass_hash, created_at) VALUES (999092, 'reg92@test.local', 'warga_reg92', 'x', 0)");
  const { run: dbRun58, sql: dbSql58, one: dbOne58, tx: dbTx58 } = await import('../src/db.js');
  const { recordLoginSignals: recordLoginSignals58 } = await import('../src/api-antiganda.js');
  const t58 = { run: dbRun58, one: dbOne58, sql: dbSql58 };
  // (a) Upsert account_ips lewat FUNGSI ASLI recordLoginSignals.
  await recordLoginSignals58(t58, 999092, '203.0.113.77', 'dev-999092-abcdef', 'aabbccdd');
  const ip92a = await pool.query('SELECT seen_count FROM account_ips WHERE user_id = $1 AND ip = $2', [999092, '203.0.113.77']);
  check('BUG REGISTRASI: recordLoginSignals pertama — baris account_ips ada, seen_count=1', Number(ip92a.rows[0]?.seen_count) === 1, `seen_count=${ip92a.rows[0]?.seen_count}`);
  // Panggilan kedua = jalur KONFLIK (baris sudah ada) — inilah statement yang 42702 sebelum perbaikan.
  await recordLoginSignals58(t58, 999092, '203.0.113.77', 'dev-999092-abcdef', 'aabbccdd');
  const ip92b = await pool.query('SELECT seen_count FROM account_ips WHERE user_id = $1 AND ip = $2', [999092, '203.0.113.77']);
  check('BUG REGISTRASI: recordLoginSignals kedua (konflik) — seen_count naik jadi 2', Number(ip92b.rows[0]?.seen_count) === 2, `seen_count=${ip92b.rows[0]?.seen_count}`);
  // Kontrol negatif: bentuk lama HARUS ditolak 42702 — bila tidak, tes ini
  // tidak lagi membedakan (mis. perilaku Postgres berubah).
  let oldFormErr58 = '';
  try {
    await pool.query(`INSERT INTO account_ips (user_id, ip, first_seen_at, last_seen_at, seen_count) VALUES ($1,$2,100,100,1)
      ON CONFLICT (user_id, ip) DO UPDATE SET last_seen_at = excluded.last_seen_at, seen_count = seen_count + 1`, [999092, '203.0.113.77']);
  } catch (e) { oldFormErr58 = e.code || e.message || ''; }
  check('BUG REGISTRASI (kontrol negatif): bentuk lama `seen_count = seen_count + 1` ditolak Postgres (42702)', oldFormErr58 === '42702', `code=${oldFormErr58}`);
  const ip92c = await pool.query('SELECT seen_count FROM account_ips WHERE user_id = $1 AND ip = $2', [999092, '203.0.113.77']);
  check('BUG REGISTRASI: kontrol negatif tidak mengubah baris (tetap 2)', Number(ip92c.rows[0]?.seen_count) === 2, `seen_count=${ip92c.rows[0]?.seen_count}`);
  // (b) Simulasi tx registrasi pola BARU: user + citizen di dalam tx,
  // recordLoginSignals SETELAH tx commit (akses top-level, seperti login).
  const reg93 = await dbTx58(async (t) => {
    const u = await t.run("INSERT INTO users (email, username, pass_hash, created_at) VALUES ('reg93@test.local', 'warga_reg93', 'x', 0) RETURNING id", []);
    await t.run('INSERT INTO citizens (user_id, region_id, home_region_id, created_at) VALUES (?,?,?,?)', [u.id, 1, 1, 0]);
    return { userId: u.id };
  });
  await recordLoginSignals58(t58, reg93.userId, '203.0.113.78', 'dev-999093-abcdef', 'aabbccdd');
  const u93 = await pool.query('SELECT id FROM users WHERE email = $1', ['reg93@test.local']);
  check('BUG REGISTRASI: tx registrasi pola baru commit — baris user terbaca setelahnya', Number(u93.rows[0]?.id) === reg93.userId, `id=${u93.rows[0]?.id}`);
  const c93 = await pool.query('SELECT id FROM citizens WHERE user_id = $1', [reg93.userId]);
  check('BUG REGISTRASI: citizen pendamping ikut ter-commit', c93.rows.length === 1, `n=${c93.rows.length}`);
  const ip93 = await pool.query('SELECT seen_count FROM account_ips WHERE user_id = $1 AND ip = $2', [reg93.userId, '203.0.113.78']);
  check('BUG REGISTRASI: ikatan IP tercatat (proteksi anti-ganda tetap jalan)', Number(ip93.rows[0]?.seen_count) === 1, `seen_count=${ip93.rows[0]?.seen_count}`);
  // (c) Kontrol negatif mekanisme: tx pola LAMA (upsert lama DI DALAM tx,
  // dibungkus try/catch seperti handler lama) — user HARUS hilang
  // (COMMIT diam-diam rollback). Membuktikan mekanisme "200 tapi akun
  // hilang" di Postgres sungguhan.
  let oldTxThrew58 = '';
  try {
    await dbTx58(async (t) => {
      const u = await t.run("INSERT INTO users (email, username, pass_hash, created_at) VALUES ('reg94@test.local', 'warga_reg94', 'x', 0) RETURNING id", []);
      await t.run('INSERT INTO citizens (user_id, region_id, home_region_id, created_at) VALUES (?,?,?,?)', [u.id, 1, 1, 0]);
      try {
        await t.run(`INSERT INTO account_ips (user_id, ip, first_seen_at, last_seen_at, seen_count) VALUES (?,?,?,?,1)
          ON CONFLICT (user_id, ip) DO UPDATE SET last_seen_at = excluded.last_seen_at, seen_count = seen_count + 1`, [u.id, '203.0.113.79', 100, 100]);
      } catch (e) { /* handler lama hanya log */ }
      return { userId: u.id };
    });
  } catch (e) { oldTxThrew58 = e.message || String(e); }
  const u94 = await pool.query('SELECT id FROM users WHERE email = $1', ['reg94@test.local']);
  check('BUG REGISTRASI (kontrol negatif): tx pola lama — baris user HILANG (silent rollback)', u94.rows.length === 0, oldTxThrew58 ? `tx melempar: ${oldTxThrew58}` : 'n=0');
  // (d) Penjaga bentuk query di kode.
  const antigandaSrc58 = fs.readFileSync(path.join(ROOT, 'src', 'api-antiganda.js'), 'utf8');
  check('BUG REGISTRASI: api-antiganda.js tanpa `seen_count = seen_count + 1` (tanpa kualifikasi)',
    !/DO UPDATE SET last_seen_at = excluded\.last_seen_at, seen_count = seen_count \+ 1/.test(antigandaSrc58));
  check('BUG REGISTRASI: upsert account_ips memakai `account_ips.seen_count + 1`',
    /DO UPDATE SET last_seen_at = excluded\.last_seen_at, seen_count = account_ips\.seen_count \+ 1/.test(antigandaSrc58));
  const coreSrc58 = fs.readFileSync(path.join(ROOT, 'src', 'api-core.js'), 'utf8');
  check('BUG REGISTRASI: api-core.js tidak lagi memanggil recordLoginSignals(t, user.id, ...) di dalam tx',
    !/recordLoginSignals\(t, user\.id/.test(coreSrc58));
  check('BUG REGISTRASI: api-core.js mencatat sinyal registrasi di luar tx (akses top-level)',
    /recordLoginSignals\(\{ run, one, sql \}, result\.userId/.test(coreSrc58));
  // Bersihkan seed seksi ini.
  await pool.query("DELETE FROM account_ips WHERE ip IN ('203.0.113.77','203.0.113.78','203.0.113.79')");
  await pool.query("DELETE FROM account_devices WHERE device_id IN ('dev-999092-abcdef','dev-999093-abcdef')");
  await pool.query('DELETE FROM citizens WHERE user_id = 999092 OR user_id = $1', [reg93.userId]);
  await pool.query("DELETE FROM users WHERE id = 999092 OR email IN ('reg93@test.local','reg94@test.local')");

  await pool.end();
  console.log(`\n[pg-verify] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[pg-verify] ERROR:', e); process.exit(1); });
