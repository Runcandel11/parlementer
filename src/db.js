// Parlementer — lapisan database.
// Dua backend: Postgres (bila DATABASE_URL disetel, mis. Neon/Supabase di Render)
// atau SQLite lokal (node:sqlite, file di DATABASE_PATH, default ./data/parlementer.db).
// Semua SQL ditulis dengan placeholder `?`; untuk Postgres diterjemahkan ke $1, $2, ...
// Semua INSERT memakai `RETURNING id` agar lastID konsisten di kedua backend.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ACHIEVEMENTS, ADMIN_JOB_SEATS, PARLIAMENT_OPENS_AT_DEFAULT, ELECTION_VOTE_MS, LAW_JOBS, LAW_JOB_MIN_LEVEL, LAW_JOB_SEATS, regionCurrencyCode } from './game.js';

// Email yang menjadi admin otomatis (satu-satunya admin; tidak ada endpoint
// promosi admin). Dibandingkan case-insensitive (email selalu disimpan lowercase).
export const ADMIN_EMAIL = 'koboijuniorkhalid@gmail.com';

// Kode referral: 8 karakter alfanumerik tanpa karakter ambigu (tanpa 0/O, 1/I/l/L).
const REFERRAL_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeReferralCode() {
  let code = '';
  for (let i = 0; i < 8; i++) code += REFERRAL_ALPHABET[crypto.randomInt(REFERRAL_ALPHABET.length)];
  return code;
}

// Buat kode referral yang belum dipakai siapa pun (regenerasi bila bentrok).
export async function generateReferralCode(t) {
  const db = t || { one };
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = makeReferralCode();
    const taken = await db.one('SELECT id FROM users WHERE referral_code = ?', [code]);
    if (!taken) return code;
  }
  throw new Error('Gagal membuat kode referral unik.');
}
// PG_MEM_TEST=1 memakai pg-mem (emulator Postgres di memori) untuk menguji jalur
// Postgres tanpa server Postgres sungguhan. Bukan untuk production.
export const isPg = !!process.env.DATABASE_URL || process.env.PG_MEM_TEST === '1';

let sqliteDb = null;
let pool = null;
let poolPromise = null;

// Konfigurasi Pool Postgres dari DATABASE_URL.
//
// Masalah log (Tahap 3): pg-connection-string 2.14+ menulis peringatan
// deprecation ke stderr di SETIAP cold start bila URL mengandung
// sslmode=prefer/require/verify-ca — dan Vercel mengklasifikasikan stderr
// sebagai Error. Di saat yang sama, pg-connection-string 2.x MEMPERLAKUKAN
// sslmode=require sebagai verify-full: `config.ssl` menjadi `{}` kosong,
// yang di Node berarti TLS dengan rejectUnauthorized: true (sertifikat
// server tetap diverifikasi — koneksi Neon yang berhasil membuktikannya).
//
// Perbaikan: bila URL mengandung sslmode, buang parameter itu dari URL dan
// ganti dengan `ssl: { rejectUnauthorized: true }` eksplisit — perilaku TLS
// IDENTIK dengan yang berlaku hari ini, tanpa peringatan. DATABASE_URL
// sendiri tidak diubah (hanya salinan string yang dipakai Pool), dan URL
// tanpa sslmode (mis. Postgres lokal untuk tes) tidak disentuh sama sekali.
export function buildPgPoolConfig(databaseUrl) {
  const raw = databaseUrl || '';
  if (!/[?&]sslmode=[^&]*/.test(raw)) return { connectionString: raw };
  const connectionString = raw
    .replace(/([?&])sslmode=[^&]*(&|$)/g, (m, sep, tail) => (tail ? sep : ''))
    .replace(/[?&]$/, '');
  return { connectionString, ssl: { rejectUnauthorized: true } };
}

async function ensurePool() {
  if (pool) return pool;
  if (!poolPromise) {
    poolPromise = (async () => {
      if (process.env.PG_MEM_TEST === '1') {
        const { newDb } = await import('pg-mem');
        const mem = newDb();
        const pgMem = mem.adapters.createPg();
        pool = new pgMem.Pool();
      } else {
        const pg = (await import('pg')).default;
        // BIGINT (int8, oid 20) dikembalikan node-postgres sebagai STRING
        // secara default — di frontend, new Date("1793...") = Invalid Date,
        // sehingga SEMUA waktu chat (dan semua fmtTime/fmtDate lain) rusak
        // di live. Di SQLite lokal angkanya number, jadi bug ini tidak
        // pernah terlihat di tes lokal. Parse jadi Number: timestamp ms
        // (~1,8e12) jauh di bawah batas aman 2^53, jadi tidak ada risiko
        // presisi. (Tahap 5 — bug "Invalid Date" 27 Nov 2026.)
        pg.types.setTypeParser(20, (v) => parseInt(v, 10));
        // Pool kecil: di serverless tiap instance fungsi punya pool sendiri,
        // dan Neon free tier membatasi jumlah koneksi bersamaan. max 3
        // per instance sudah cukup untuk game ini (mode server biasa juga
        // tetap jalan normal dengan pool sekecil ini).
        pool = new pg.Pool({
          ...buildPgPoolConfig(process.env.DATABASE_URL),
          max: 3,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 10000,
        });
        pool.on('error', (e) => console.error('[db] pool error:', e.message));
      }
      return pool;
    })();
  }
  return poolPromise;
}

if (!isPg) {
  // Di Vercel filesystem read-only kecuali /tmp; path default dialihkan ke sana
  // supaya import modul tidak crash sebelum ensureReady() sempat menolak dengan
  // pesan yang jelas (DATABASE_URL wajib di Vercel — lihat src/app.js).
  const dbPath = process.env.DATABASE_PATH
    || (process.env.VERCEL ? path.join('/tmp', 'parlementer.db') : path.join(__dirname, '..', 'data', 'parlementer.db'));
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
}

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}

export async function sql(query, params = []) {
  if (isPg) {
    const p = await ensurePool();
    const r = await p.query(toPg(query), params);
    return r.rows;
  }
  return sqliteDb.prepare(query).all(...params);
}

export async function one(query, params = []) {
  const rows = await sql(query, params);
  return rows[0];
}

export async function run(query, params = []) {
  if (isPg) {
    const p = await ensurePool();
    const r = await p.query(toPg(query), params);
    return { id: r.rows[0]?.id ?? null, changes: r.rowCount };
  }
  const r = sqliteDb.prepare(query).run(...params);
  return { id: r.lastInsertRowid ? Number(r.lastInsertRowid) : null, changes: r.changes };
}

export async function exec(query) {
  if (isPg) { const p = await ensurePool(); await p.query(query); return; }
  sqliteDb.exec(query);
}

// Tambahkan FOR UPDATE hanya di Postgres sungguhan. pg-mem dan SQLite
// tidak mendukungnya (keduanya men-serialize tulis, jadi aman tanpa itu).
// Dipakai untuk mengunci baris di dalam tx() agar dua request paralel
// tidak bisa membaca saldo/stok yang sama sebelum yang satu selesai.
export function forUpdate(query) {
  return isPg && process.env.PG_MEM_TEST !== '1' ? query + ' FOR UPDATE' : query;
}

// Antrean transaksi SQLite (v6.0.36): SQLite lokal memakai SATU koneksi
// bersama (sqliteDb) — dua tx() yang tumpang tindih melempar
// "cannot start a transaction within a transaction" (dulu: 500 pada
// POST /api/companies bila runner Mode Brutal sedang minum di saat yang
// sama; runner fire-and-forget dari middleware /api/ vs handler).
// Karena itu tx() SQLite DIANTREKAN: yang datang belakangan menunggu
// tx sebelumnya COMMIT/ROLLBACK dulu. Postgres tidak butuh antrean
// (tiap tx memakai koneksi pool sendiri). tx() BERSARANG tetap ditolak
// langsung (AsyncLocalStorage) supaya tidak deadlock — hari ini tidak
// ada jalur yang memanggil tx() dari dalam callback tx().
const txStore = new AsyncLocalStorage();
let txQueue = Promise.resolve();

// Transaksi: fn menerima objek tx dengan sql/one/run yang sama.
export async function tx(fn) {
  if (isPg) {
    const p = await ensurePool();
    const client = await p.connect();
    const t = {
      sql: async (q, p = []) => (await client.query(toPg(q), p)).rows,
      one: async (q, p = []) => (await client.query(toPg(q), p)).rows[0],
      run: async (q, p = []) => {
        const r = await client.query(toPg(q), p);
        return { id: r.rows[0]?.id ?? null, changes: r.rowCount };
      },
      exec: async (q) => { await client.query(q); },
    };
    try {
      await client.query('BEGIN');
      const out = await fn(t);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }
  }
  if (txStore.getStore()) throw new Error('tx() bersarang tidak didukung (SQLite): pakai objek t dari tx luar.');
  const prev = txQueue;
  let release;
  txQueue = new Promise((r) => { release = r; });
  await prev;
  try {
    return await txStore.run(true, async () => {
      sqliteDb.exec('BEGIN');
      const t = {
        sql: async (q, p = []) => sqliteDb.prepare(q).all(...p),
        one: async (q, p = []) => sqliteDb.prepare(q).get(...p),
        run: async (q, p = []) => {
          const r = sqliteDb.prepare(q).run(...p);
          return { id: r.lastInsertRowid ? Number(r.lastInsertRowid) : null, changes: r.changes };
        },
        exec: async (q) => { sqliteDb.exec(q); },
      };
      try {
        const out = await fn(t);
        sqliteDb.exec('COMMIT');
        return out;
      } catch (e) {
        sqliteDb.exec('ROLLBACK');
        throw e;
      }
    });
  } finally {
    release();
  }
}

// Jenis bangunan konvoi AKTIF milik seorang warga (belum kedaluwarsa).
// Dipakai menerapkan bonus konvoi (Tahap 3, BUG-7): 'health', 'education',
// 'industry', 'military', 'workshop' (v7.0.81 — Bengkel Lapangan).
// `t` opsional — bila diberikan (di dalam tx),
// query memakai koneksi transaksi yang sama; bila tidak, memakai pool/sql
// biasa. Mengembalikan Set (kosong bila tidak ada bangunan aktif).
export async function convoyBuildings(citizenId, t = null) {
  const q = 'SELECT DISTINCT building FROM convoys WHERE citizen_id = ? AND expires_at > ?';
  const rows = t ? await t.sql(q, [citizenId, Date.now()]) : await sql(q, [citizenId, Date.now()]);
  return new Set(rows.map((r) => r.building));
}

// --- Hari dunia (Tahap 7) ---
// Satu sumber kebenaran untuk "hari dunia saat ini" — dulu potongan yang
// sama `(await one('SELECT day FROM world WHERE id = 1'))?.day || 1`
// ditulis 9× di api-core/api-civic. `t` opsional (di dalam tx pakai koneksi
// transaksi yang sama, seperti convoyBuildings).
export async function getWorldDay(t = null) {
  const w = t ? await t.one('SELECT day FROM world WHERE id = 1') : await one('SELECT day FROM world WHERE id = 1');
  return w?.day || 1;
}

// --- Misi harian + kronik (Tahap 7): tabel relasional ---
// Dulu tiga kolom JSON TEXT di citizens (missions, chronicle_done,
// chronicle_claimed) yang dibaca-ubah-tulis tanpa kunci — dua aksi paralel
// bisa saling menimpa sehingga satu progres/klaim hilang (balapan
// read-modify-write, pola BUG-16 di audit). Sekarang tiap progres/klaim
// adalah baris sendiri:
//  - mission_progress: progres misi harian yang dihitung dari event
//    (hanya 'chat' + 'last_chat_counted' — 'energy'/'bread' TIDAK disimpan
//    di sini karena progresnya dibaca langsung dari kolom citizens
//    energy_spent_today/bread_today, yang memang sumber kebenarannya);
//  - mission_claims: klaim hadiah misi (UNIQUE citizen+mkey);
//  - chronicle_done: tugas kronik yang selesai (UNIQUE citizen+ckey);
//  - chronicle_claims: klaim hadiah babak kronik (UNIQUE citizen+chapter).
// Semua helper menerima `t` opsional (pola convoyBuildings di atas).
export async function missionValue(t, citizenId, key) {
  const row = t ? await t.one('SELECT value FROM mission_progress WHERE citizen_id = ? AND mkey = ?', [citizenId, key])
    : await one('SELECT value FROM mission_progress WHERE citizen_id = ? AND mkey = ?', [citizenId, key]);
  return row ? Number(row.value) : 0;
}
export async function setMissionValue(t, citizenId, key, value) {
  const db = t || { run };
  const upd = await db.run('UPDATE mission_progress SET value = ? WHERE citizen_id = ? AND mkey = ?', [value, citizenId, key]);
  if (!upd.changes) await db.run('INSERT INTO mission_progress (citizen_id, mkey, value) VALUES (?,?,?)', [citizenId, key, value]);
}
// Naikkan progres misi harian +1 (v6.0.0, Squad D: shift/trade/train/
// travel/read/vote). Idempotent per event — pemanggil hanya memanggilnya
// sekali per aksi yang berhasil. Reset harian ikut DELETE mission_progress
// di tick.js, jadi tidak perlu reset manual di sini.
export async function bumpMissionValue(t, citizenId, key) {
  const cur = await missionValue(t, citizenId, key);
  await setMissionValue(t, citizenId, key, cur + 1);
}
export async function missionClaimedKeys(t, citizenId) {
  const rows = t ? await t.sql('SELECT mkey FROM mission_claims WHERE citizen_id = ?', [citizenId])
    : await sql('SELECT mkey FROM mission_claims WHERE citizen_id = ?', [citizenId]);
  return rows.map((r) => r.mkey);
}
export async function insertMissionClaim(t, citizenId, key) {
  const db = t || { run };
  await db.run('INSERT INTO mission_claims (citizen_id, mkey, claimed_at) VALUES (?,?,?)', [citizenId, key, Date.now()]);
}
export async function chronicleDoneKeys(t, citizenId) {
  const rows = t ? await t.sql('SELECT ckey FROM chronicle_done WHERE citizen_id = ?', [citizenId])
    : await sql('SELECT ckey FROM chronicle_done WHERE citizen_id = ?', [citizenId]);
  return rows.map((r) => r.ckey);
}
export async function chronicleClaimedChapters(t, citizenId) {
  const rows = t ? await t.sql('SELECT chapter FROM chronicle_claims WHERE citizen_id = ?', [citizenId])
    : await sql('SELECT chapter FROM chronicle_claims WHERE citizen_id = ?', [citizenId]);
  return rows.map((r) => r.chapter);
}
export async function insertChronicleClaim(t, citizenId, chapter) {
  const db = t || { run };
  await db.run('INSERT INTO chronicle_claims (citizen_id, chapter, claimed_at) VALUES (?,?,?)', [citizenId, chapter, Date.now()]);
}
// Menandai satu tugas kronik selesai. Pemanggilnya di LUAR transaksi —
// fungsi ini membuka tx sendiri dan mengunci baris warga dulu, supaya dua
// panggilan paralel berurutan: yang kedua melihat baris yang sudah ada dan
// tidak INSERT dua kali (UNIQUE juga menjaga bila balapan tetap terjadi).
export async function markChronicleDone(citizenId, key) {
  await tx(async (t) => {
    await t.one(forUpdate('SELECT id FROM citizens WHERE id = ?'), [citizenId]);
    const ex = await t.one('SELECT 1 AS x FROM chronicle_done WHERE citizen_id = ? AND ckey = ?', [citizenId, key]);
    if (!ex) await t.run('INSERT INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)', [citizenId, key, Date.now()]);
  });
}

const idPk = (dialect) => dialect === 'pg'
  ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY'
  : 'INTEGER PRIMARY KEY AUTOINCREMENT';

function schema(dialect) {
  const id = idPk(dialect);
  return `
CREATE TABLE IF NOT EXISTS users (
  id ${id},
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  referred_by INTEGER,
  referral_code TEXT UNIQUE,
  avatar TEXT,
  avatar_sm TEXT,
  premium_until BIGINT NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_banned INTEGER NOT NULL DEFAULT 0,
  banned_reason TEXT NOT NULL DEFAULT '',
  banned_at BIGINT NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  window_start BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS db_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS referral_pending (
  id ${id},
  referrer_id INTEGER NOT NULL,
  newcomer_id INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'skipped')),
  created_at BIGINT NOT NULL,
  paid_at BIGINT,
  paid_day TEXT
);
CREATE TABLE IF NOT EXISTS admin_actions (
  id ${id},
  admin_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS appeals (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  ban_reason TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'menunggu',
  created_at BIGINT NOT NULL,
  decided_at BIGINT NOT NULL DEFAULT 0,
  decided_by INTEGER
);
CREATE TABLE IF NOT EXISTS appeal_messages (
  id ${id},
  appeal_id INTEGER NOT NULL REFERENCES appeals(id),
  sender_id INTEGER NOT NULL,
  sender_role TEXT NOT NULL DEFAULT 'pemain',
  text TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS citizens (
  id ${id},
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  energy INTEGER NOT NULL DEFAULT 100 CHECK (energy >= 0),
  energy_updated_at BIGINT NOT NULL DEFAULT 0,
  -- Kredit skor (v3.0.0, saran LIO tiket #7): semua warga mulai 100;
  -- laporan chat yang terbukti benar menurunkan skor −10; pulih +1/hari
  -- (malas, di loadCitizen); 0 = banned otomatis. Rentang dijaga di
  -- kode (clamp 0..100), bukan CHECK — supaya migrasi kolom lama tidak
  -- perlu menambah constraint.
  credit_score INTEGER NOT NULL DEFAULT 100,
  credit_updated_at BIGINT NOT NULL DEFAULT 0,
  last_seen_at BIGINT NOT NULL DEFAULT 0,
  -- Chat dulu sebelum main (v8.0.11): jam pesan global pertama yang
  -- mengaktifkan akun (epoch ms; 0 = belum terdaftar). v8.0.12 mencabut
  -- grandfathering: migrasi migrateChatVerifiedAll me-reset warga yang
  -- chat_verified_at-nya = created_at (hasil backfill v8.0.11) ke 0.
  chat_verified_at BIGINT NOT NULL DEFAULT 0,
  -- Notifikasi push (v5.7.5): jam terakhir pengingat offline dikirim
  -- (epoch ms; 0 = belum pernah) — cooldown maks 1 pengingat/hari.
  last_offline_notif_at BIGINT NOT NULL DEFAULT 0,
  gold REAL NOT NULL DEFAULT 50 CHECK (gold >= 0),
  -- v7.0.46 UANG DAERAH SEBAGAI MATA UANG PEGANGAN: kolom "usd" ini
  -- MENYIMPAN UNIT LOKAL mata uang daerah wilayah domisili pemain
  -- (home_region_id), BUKAN USD — nama kolom dipertahankan supaya ~130
  -- pemakai tidak perlu diganti. Nilai Rupiah = usd × exchange_rate
  -- wilayah domisili (kurs = Rp per 1 unit lokal). Tanpa wilayah:
  -- kurs 1 → unit lokal = Rupiah. Semua jumlah acuan (harga, gaji,
  -- pajak, treasury) tetap USD dan dikonversi di boundary transaksi
  -- (usdToLocal/localToUsd, game.js). Migrasi 1:1 ada di
  -- migrateLocalCurrency (skema 60): usd_lama × 18300 ÷ kurs.
  usd REAL NOT NULL DEFAULT 500 CHECK (usd >= 0),
  attr_str INTEGER NOT NULL DEFAULT 0,
  attr_edu INTEGER NOT NULL DEFAULT 0,
  attr_eco INTEGER NOT NULL DEFAULT 0,
  train_str_at BIGINT NOT NULL DEFAULT 0,
  train_edu_at BIGINT NOT NULL DEFAULT 0,
  train_eco_at BIGINT NOT NULL DEFAULT 0,
  fatigue INTEGER NOT NULL DEFAULT 0,
  bread_today INTEGER NOT NULL DEFAULT 0,
  -- Kerja otomatis Premium 24 jam (v4.5.0): auto_work_until = akhir masa
  -- aktif (epoch ms; 0 = mati); started_at = awal aktivasi; shifts =
  -- jumlah shift otomatis pada aktivasi ini; paused = 1 bila dijeda
  -- karena kelelahan >= 10.000; last_at = jam shift otomatis terakhir.
  auto_work_until BIGINT NOT NULL DEFAULT 0,
  auto_work_started_at BIGINT NOT NULL DEFAULT 0,
  auto_work_shifts INTEGER NOT NULL DEFAULT 0,
  auto_work_paused INTEGER NOT NULL DEFAULT 0,
  auto_work_last_at BIGINT NOT NULL DEFAULT 0,
  -- Link share harian (v4.6.0): kode acak per warga (unik, stabil) untuk
  -- URL publik /s/<kode>; NULL sampai warga pertama kali membuka halaman
  -- Bagikan Link (dibuat malas di GET /api/share).
  share_code TEXT,
  -- Tutorial overlay (v5.2.0): 0 = belum pernah menyelesaikan/melewati
  -- tutorial awal; 1 = sudah selesai atau dilewati (tidak muncul lagi).
  tutorial_done INTEGER NOT NULL DEFAULT 0,
  -- Conversion tracking Google Ads (v5.3.0): 0 = belum pernah shift,
  -- 1 = sudah pernah shift (dipakai untuk fire event 'mulai_bermain'
  -- tepat sekali, saat shift PERTAMA selesai).
  first_shift_done INTEGER NOT NULL DEFAULT 0,
  energy_spent_today INTEGER NOT NULL DEFAULT 0,
  chat_today INTEGER NOT NULL DEFAULT 0,
  last_chat_at BIGINT NOT NULL DEFAULT 0,
  last_claim_date TEXT NOT NULL DEFAULT '',
  -- Streak klaim harian (v6.0.0, Squad D): jumlah hari beruntun klaim
  -- pasokan (1 = hari ini hari pertama; reset ke 1 bila bolong sehari).
  claim_streak INTEGER NOT NULL DEFAULT 0,
  region_id INTEGER NOT NULL,
  home_region_id INTEGER NOT NULL,
  -- Perjalanan (27 Nov 2026): travel = kunjungan, bukan pindah.
  -- travel_to_region_id + travel_arrives_at = perjalanan yang sedang
  -- berjalan (NULL/0 = tidak sedang bepergian); home_changed_at = jam
  -- terakhir pindah kewarganegaraan (0 = belum pernah pindah).
  travel_to_region_id INTEGER,
  travel_arrives_at BIGINT NOT NULL DEFAULT 0,
  home_changed_at BIGINT NOT NULL DEFAULT 0,
  party_id INTEGER,
  job_id INTEGER,
  bio TEXT NOT NULL DEFAULT '',
  -- Gelar pemain / name tag (v6.0.26): teks kosmetik yang ditetapkan
  -- ADMIN secara manual (mis. "Sultan 1"); NULL = tanpa gelar (semua
  -- pemain lama). Tanpa efek gameplay apa pun.
  title TEXT,
  shifts INTEGER NOT NULL DEFAULT 0,
  total_salary REAL NOT NULL DEFAULT 0,
  total_goods_usd REAL NOT NULL DEFAULT 0,
  total_damage INTEGER NOT NULL DEFAULT 0,
  attacks INTEGER NOT NULL DEFAULT 0,
  frontline_attacks INTEGER NOT NULL DEFAULT 0,
  laws_proposed INTEGER NOT NULL DEFAULT 0,
  purchases INTEGER NOT NULL DEFAULT 0,
  recruits INTEGER NOT NULL DEFAULT 0,
  -- Reputasi dagang (Tahap 6): jumlah transaksi pasar yang selesai
  -- (pembeli dan penjual sama-sama +1). Tier reputasi dihitung dari angka
  -- ini (game.js TRADE_REPUTATION_TIERS) — murni prestise, bukan diskon.
  trades_completed INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS country (
  id ${id},
  -- Nama negara (v5.7.0): NULL = belum dinamai — nama DITENTUKAN parlemen
  -- lewat mosi (bukan dipilih pendiri). Tampilan memakai placeholder
  -- 'Belum Dinamai' (COUNTRY_NAME_PLACEHOLDER di game.js).
  name TEXT,
  -- Ideologi + sistem pemerintahan (redesain dunia 27 Nov 2026): tiap
  -- negara punya keduanya; dipilih presiden ATAU lewat UU. CHECK menjaga
  -- nilainya tetap dalam daftar game.js (COUNTRY_IDEOLOGIES /
  -- GOVERNMENT_SYSTEMS). founder_id = pendiri negara (bukan otomatis
  -- presiden — presiden dipilih lewat pemilu + nominasi kepala partai).
  ideology TEXT NOT NULL DEFAULT 'Konservatisme' CHECK (ideology IN ('Konservatisme','Sosialisme','Liberalisme','Nasionalisme')),
  system TEXT NOT NULL DEFAULT 'presidensial' CHECK (system IN ('presidensial','parlementer','imperial','diktator')),
  founder_id INTEGER,
  capital TEXT NOT NULL DEFAULT 'Jakarta',
  founded TEXT NOT NULL DEFAULT '2026-09-23',
  treasury REAL NOT NULL DEFAULT 0,
  treasury_usd REAL NOT NULL DEFAULT 0,
  tax_income REAL NOT NULL DEFAULT 2 CHECK (tax_income >= 0 AND tax_income <= 10),
  tax_production REAL NOT NULL DEFAULT 1,
  tax_import REAL NOT NULL DEFAULT 2,
  tax_export REAL NOT NULL DEFAULT 2,
  president_id INTEGER,
  minister_economy INTEGER,
  minister_foreign INTEGER,
  minister_home INTEGER,
  minister_defense INTEGER,
  admin_pay_mult REAL NOT NULL DEFAULT 1 CHECK (admin_pay_mult >= 0.5 AND admin_pay_mult <= 2),
  travel_tickets INTEGER NOT NULL DEFAULT 1 CHECK (travel_tickets IN (1, 2)),
  mobilization_until BIGINT NOT NULL DEFAULT 0,
  budget_kind TEXT NOT NULL DEFAULT '',
  budget_until BIGINT NOT NULL DEFAULT 0,
  holiday_at BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS regions (
  id ${id},
  name TEXT NOT NULL,
  -- Kolom warisan (dulu nama negara wilayah ini). Sejak redesain dunia
  -- 27 Nov 2026 wilayah TIDAK punya negara di awal: nilainya '' dan TIDAK
  -- DIBACA kode mana pun — keanggotaan negara ada di country_id (NULL =
  -- wilayah merdeka). Kolom dipertahankan supaya migrasi database lama
  -- tidak butuh rebuild tabel; jangan dipakai lagi.
  country TEXT NOT NULL DEFAULT '',
  country_id INTEGER REFERENCES country(id),
  type TEXT NOT NULL DEFAULT 'Daratan',
  -- Kepemilikan wilayah (Tahap 6, BUG-10): siapa yang menguasai wilayah
  -- ini SEKARANG — 'bebas' (tidak ada yang menguasai, controller_id NULL),
  -- 'negara' (controller_id = id negara pemilik, selaras country_id), atau
  -- 'pemberontak' (controller_id = id warga panglima perang yang merebutnya
  -- lewat perang). Pajak pasar wilayah yang dikuasai pemberontak mengalir
  -- ke panglima perang, bukan ke kas negara.
  controller TEXT NOT NULL DEFAULT 'bebas' CHECK (controller IN ('bebas','negara','pemberontak')),
  controller_id INTEGER,
  -- Pendudukan (v5.7.0): wilayah DIJAJAH bila occupied_by terisi — negara
  -- penyerang yang merebut wilayah ini lewat perang antar-negara.
  -- country_id TETAP negara asal (kewarganegaraan warga tidak berubah);
  -- occupied_from menyimpan negara asal itu juga (jejak untuk pembebasan).
  -- Pajak pasar wilayah jajahan mengalir ke kas negara penjajah.
  occupied_by INTEGER,
  occupied_from INTEGER,
  city_score INTEGER NOT NULL DEFAULT 7,
  capacity INTEGER NOT NULL DEFAULT 100,
  health INTEGER NOT NULL DEFAULT 7,
  education INTEGER NOT NULL DEFAULT 7,
  military INTEGER NOT NULL DEFAULT 7,
  industry INTEGER NOT NULL DEFAULT 7,
  electricity INTEGER NOT NULL DEFAULT 10,
  resource_bonus TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  -- Mata uang daerah (v7.0.25): kode (mis. RRp/JRp/JWRp, dihitung dari
  -- nama wilayah — lihat regionCurrencyCode di game.js), kurs (Rupiah
  -- per 1 unit mata uang daerah; 1 = paritas), indeks kota (100 =
  -- paritas), dan rincian faktor penentu kurs (JSON, untuk transparansi
  -- di halaman wilayah). Kurs dihitung ulang tiap tick harian dari
  -- keadaan kota; ledger tetap Rupiah.
  currency_code TEXT NOT NULL DEFAULT '',
  exchange_rate REAL NOT NULL DEFAULT 1,
  city_index REAL NOT NULL DEFAULT 100,
  currency_factors TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS commodities (
  id ${id},
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'Barang',
  ref_usd REAL NOT NULL DEFAULT 0,
  ref_gold REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inventory (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  commodity_id INTEGER NOT NULL REFERENCES commodities(id),
  tier INTEGER NOT NULL DEFAULT 1,
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  UNIQUE(citizen_id, commodity_id, tier)
);
CREATE TABLE IF NOT EXISTS market_offers (
  id ${id},
  seller_id INTEGER NOT NULL REFERENCES citizens(id),
  scope TEXT NOT NULL DEFAULT 'local',
  commodity_id INTEGER NOT NULL REFERENCES commodities(id),
  tier INTEGER NOT NULL DEFAULT 1,
  qty INTEGER NOT NULL CHECK (qty > 0),
  price REAL NOT NULL CHECK (price > 0),
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS market_tx (
  id ${id},
  buyer_id INTEGER NOT NULL,
  seller_id INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT 'local',
  commodity_id INTEGER NOT NULL,
  tier INTEGER NOT NULL DEFAULT 1,
  qty INTEGER NOT NULL,
  price_each REAL NOT NULL,
  total REAL NOT NULL,
  created_at BIGINT NOT NULL
);
-- Order beli (Tahap 4; diubah v2.3.0): dana TIDAK dikunci saat order
-- dipasang — pembeli baru dipotong saat penjual memenuhi order
-- (sell-to-order). qty_filled = yang sudah dipenuhi penjual; order
-- terbuka selama qty_filled < qty. Batal order tanpa refund.
CREATE TABLE IF NOT EXISTS market_buy_orders (
  id ${id},
  buyer_id INTEGER NOT NULL REFERENCES citizens(id),
  scope TEXT NOT NULL DEFAULT 'local',
  commodity_id INTEGER NOT NULL REFERENCES commodities(id),
  tier INTEGER NOT NULL DEFAULT 1,
  qty INTEGER NOT NULL CHECK (qty > 0),
  qty_filled INTEGER NOT NULL DEFAULT 0 CHECK (qty_filled >= 0),
  price REAL NOT NULL CHECK (price > 0),
  created_at BIGINT NOT NULL
);
-- Buku kas negara (Tahap 4, BUG-8): tiap pemasukan/pengeluaran kas negara
-- dicatat — pajak pasar masuk sini, bukan menguap. Disimpan selamanya.
CREATE TABLE IF NOT EXISTS treasury_tx (
  id ${id},
  kind TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  amount REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  -- Kas negara yang bersangkutan (redesain dunia): NULL = era negara
  -- tunggal lama (sebelum ada banyak negara).
  country_id INTEGER,
  created_at BIGINT NOT NULL
);
-- Tanda pasar (Tahap 4): pola wash trading. Hanya LOG untuk ditinjau admin — bukan ban otomatis.
-- (v7.0.21: deteksi harga di luar batas median DIHAPUS — harga pasar bebas.)
CREATE TABLE IF NOT EXISTS market_flags (
  id ${id},
  kind TEXT NOT NULL,
  buyer_id INTEGER,
  seller_id INTEGER,
  commodity_id INTEGER,
  detail TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
-- Pengumuman update game (Tahap 4, "Apa yang Baru"): ditulis admin,
-- dibaca pemain. Nomor update stabil = urutan created_at (Update #1 =
-- pengumuman pertama yang pernah diterbitkan).
CREATE TABLE IF NOT EXISTS announcements (
  id ${id},
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  created_by INTEGER
);
CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id INTEGER NOT NULL REFERENCES announcements(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  read_at BIGINT NOT NULL,
  UNIQUE(announcement_id, citizen_id)
);
CREATE TABLE IF NOT EXISTS fx_offers (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  direction TEXT NOT NULL,
  price REAL NOT NULL,
  qty_gold REAL NOT NULL CHECK (qty_gold >= 0),
  qty_filled REAL NOT NULL DEFAULT 0 CHECK (qty_filled >= 0),
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS fx_history (
  id ${id},
  price REAL NOT NULL,
  volume REAL NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id ${id},
  company_id INTEGER,
  is_admin INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  salary REAL NOT NULL,
  salary_type TEXT NOT NULL DEFAULT 'fixed',
  resource TEXT NOT NULL DEFAULT '',
  pay_qty INTEGER NOT NULL DEFAULT 0,
  share_pct REAL NOT NULL DEFAULT 0,
  level_min INTEGER NOT NULL DEFAULT 1,
  tier INTEGER NOT NULL DEFAULT 1,
  seats INTEGER NOT NULL DEFAULT 4,
  seats_taken INTEGER NOT NULL DEFAULT 0 CHECK (seats_taken >= 0 AND seats_taken <= seats),
  region_id INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS companies (
  id ${id},
  owner_id INTEGER NOT NULL REFERENCES citizens(id),
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  region_id INTEGER NOT NULL,
  resource TEXT NOT NULL DEFAULT '',
  level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 5),
  production_tier INTEGER,
  photo TEXT,
  photo_sm TEXT,
  bonus_credit INTEGER NOT NULL DEFAULT 0,
  bonus_given INTEGER NOT NULL DEFAULT 0,
  bonus_warned_at BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
-- Stok bahan perusahaan (v4.6.0, saran LIO): bahan produksi TIDAK LAGI
-- diambil diam-diam dari inventaris pemilik — pemilik mengisi stok ini
-- dulu (POST /api/companies/:id/stock); produksi harian (tick) + bonus
-- shift mengambil dari sini. Satu baris per (perusahaan, komoditas,
-- tingkat) — v6.0.24: stok bertingkat supaya produksi tingkat L memakai
-- bahan tingkat L (tanpa ini, Besi T1 murah bisa jadi barang T5).
CREATE TABLE IF NOT EXISTS company_stock (
  id ${id},
  company_id INTEGER NOT NULL REFERENCES companies(id),
  commodity_id INTEGER NOT NULL REFERENCES commodities(id),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  tier INTEGER NOT NULL DEFAULT 1 CHECK (tier >= 1 AND tier <= 5),
  UNIQUE(company_id, commodity_id, tier)
);
-- Saham publik + dividen (v7.0.26, perintah pemilik 30 Nov 2026;
-- diadaptasi ke mata uang daerah v7.0.46 pada v7.0.68, skema 64).
-- company_shares = SATU baris per perusahaan yang go public (IPO):
-- total_shares = lembar diterbitkan, price_usd = harga/lembar ACUAN USD
-- (input pemain dalam mata uang daerahnya → localToUsd; tampil ke pemain
-- dalam mata uang daerah via usdToLocal), dividend_pct = % nilai produksi
-- harian yang dibagikan sebagai dividen (default 30, pemilik boleh ubah 0–50).
-- Maksimal 49% lembar boleh dimiliki publik (SHARE_MAX_PUBLIC_PCT) —
-- pemilik tetap pegang kendali; dicegah di API, bukan CHECK.
CREATE TABLE IF NOT EXISTS company_shares (
  id ${id},
  company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id),
  total_shares INTEGER NOT NULL CHECK (total_shares >= 100 AND total_shares <= 10000),
  price_usd REAL NOT NULL CHECK (price_usd > 0),
  dividend_pct INTEGER NOT NULL DEFAULT 30 CHECK (dividend_pct >= 0 AND dividend_pct <= 50),
  created_at BIGINT NOT NULL
);
-- Kepemilikan saham: satu baris per (perusahaan, warga). Pemilik perusahaan
-- TIDAK punya baris di sini — dia memegang sisa lembar (total − publik)
-- secara implisit; dividen pemilik dihitung dari sisa itu.
CREATE TABLE IF NOT EXISTS share_holdings (
  id ${id},
  company_id INTEGER NOT NULL REFERENCES companies(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  shares INTEGER NOT NULL DEFAULT 0 CHECK (shares >= 0),
  UNIQUE(company_id, citizen_id)
);
-- Order jual sekunder: pemegang saham menjual ke pemain lain lewat bursa.
-- Lemparan (shares) DIKUNCI saat order dibuat (dikurangi dari holding) dan
-- kembali bila order dibatalkan; order dibeli UTUH (tanpa partial fill).
-- Harga jual 50–200% harga IPO (dicegah di API). Status: open/filled/cancelled.
CREATE TABLE IF NOT EXISTS share_orders (
  id ${id},
  company_id INTEGER NOT NULL REFERENCES companies(id),
  seller_id INTEGER NOT NULL REFERENCES citizens(id),
  shares INTEGER NOT NULL CHECK (shares > 0),
  price_usd REAL NOT NULL CHECK (price_usd > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filled', 'cancelled')),
  created_at BIGINT NOT NULL,
  filled_at BIGINT NOT NULL DEFAULT 0
);
-- Riwayat dividen: satu baris per (perusahaan, pemegang, hari dunia).
-- day = world.day saat dibagikan; production_value = nilai produksi hari
-- itu (acuan USD); per_share = pool ÷ total lembar (acuan USD); amount =
-- yang diterima pemegang (acuan USD — dikredit ke saldo lokalnya via
-- usdToLocal dengan kurs domisilinya, API mengonversi saat dibaca).
CREATE TABLE IF NOT EXISTS share_dividends (
  id ${id},
  company_id INTEGER NOT NULL,
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  day INTEGER NOT NULL,
  per_share REAL NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  production_value REAL NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
-- Jejak klik link share (v4.6.0): satu baris per (pemilik link, IP, hari)
-- — IP yang sama di hari yang sama untuk link yang sama TIDAK dihitung
-- lagi (UNIQUE). gold_given = 10 bila klik terhitung & kuota harian
-- belum habis, 0 bila duplikat-IP tidak mungkin (dicegah UNIQUE) atau
-- kuota 200/hari sudah habis. Jejak ini = audit admin (siapa pemilik,
-- berapa klik terhitung, berapa emas dibayar).
CREATE TABLE IF NOT EXISTS share_clicks (
  id ${id},
  owner_id INTEGER NOT NULL REFERENCES citizens(id),
  ip TEXT NOT NULL,
  day TEXT NOT NULL,
  gold_given INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  UNIQUE(owner_id, ip, day)
);
CREATE TABLE IF NOT EXISTS parties (
  id ${id},
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  ideology TEXT NOT NULL DEFAULT 'Konservatif',
  leader_id INTEGER NOT NULL REFERENCES citizens(id),
  region_id INTEGER REFERENCES regions(id),
  type TEXT NOT NULL DEFAULT 'open',
  seats INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS party_members (
  party_id INTEGER NOT NULL REFERENCES parties(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  role TEXT NOT NULL DEFAULT 'member',
  region_id INTEGER REFERENCES regions(id),
  joined_at BIGINT NOT NULL,
  UNIQUE(party_id, citizen_id)
);
-- Kursi parlemen PER NEGARA (redesain dunia): satu partai bisa punya kursi
-- di parlemen negara A dan 0 kursi di negara B. parties.seats (kolom lama,
-- satu angka global) tidak lagi dipakai — dipertahankan supaya migrasi
-- database lama tidak butuh rebuild tabel.
CREATE TABLE IF NOT EXISTS party_seats (
  party_id INTEGER NOT NULL REFERENCES parties(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  seats INTEGER NOT NULL DEFAULT 0 CHECK (seats >= 0),
  UNIQUE(party_id, country_id)
);
-- Penunjukan kursi parlemen oleh ketua partai (fix #97, v7.0.81): anggota
-- partai yang kewarganegaraannya BUKAN di negara kursi itu bisa ditunjuk
-- ketua untuk mengisi satu kursi kosong partainya di negara itu — tanpa
-- ini mereka tidak pernah jadi anggota parlemen meski kursinya kosong.
-- Satu anggota hanya bisa memegang satu kursi (UNIQUE party+citizen);
-- penunjukan NONAKTIF otomatis bila partai kehilangan semua kursi di
-- negara itu (pemilu berikutnya) karena isMpCitizen()/getMpCountry()
-- mensyaratkan seats > 0 di party_seats — barisnya dibiarkan (tidak
-- dihapus) supaya ketua bisa melihat riwayat penunjukan.
CREATE TABLE IF NOT EXISTS party_mp_assignments (
  party_id INTEGER NOT NULL REFERENCES parties(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  assigned_by INTEGER NOT NULL REFERENCES citizens(id),
  assigned_at BIGINT NOT NULL,
  UNIQUE(party_id, citizen_id),
  UNIQUE(party_id, country_id, citizen_id)
);
-- Usulan unifikasi wilayah (redesain dunia): warga wilayah merdeka
-- mengusulkan wilayahnya bergabung ke sebuah negara; warga wilayah itu
-- voting 3 hari. status: 'voting' | 'passed' | 'failed'.
CREATE TABLE IF NOT EXISTS country_joins (
  id ${id},
  country_id INTEGER NOT NULL REFERENCES country(id),
  region_id INTEGER NOT NULL REFERENCES regions(id),
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  yes INTEGER NOT NULL DEFAULT 0 CHECK (yes >= 0),
  no INTEGER NOT NULL DEFAULT 0 CHECK (no >= 0),
  status TEXT NOT NULL DEFAULT 'voting' CHECK (status IN ('voting','passed','failed')),
  ends_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS country_join_votes (
  join_id INTEGER NOT NULL REFERENCES country_joins(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  vote TEXT NOT NULL,
  UNIQUE(join_id, citizen_id)
);
CREATE TABLE IF NOT EXISTS laws (
  id ${id},
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'general',
  value REAL,
  effect_applied INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'voting',
  yes INTEGER NOT NULL DEFAULT 0,
  abstain INTEGER NOT NULL DEFAULT 0,
  no INTEGER NOT NULL DEFAULT 0,
  ends_at BIGINT NOT NULL,
  -- Negara yang UU ini berlaku (redesain dunia). NULL = UU era negara
  -- tunggal lama (sudah ditutup migrasi, hanya arsip).
  country_id INTEGER,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS law_votes (
  law_id INTEGER NOT NULL REFERENCES laws(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  vote TEXT NOT NULL,
  UNIQUE(law_id, citizen_id)
);
-- Anggaran negara (Tahap 5): diusulkan Menteri Ekonomi, divoting parlemen
-- 3 hari, bila lolos biayanya dipotong dari kas negara dan efeknya berlaku
-- 7 hari. kind: 'claim' | 'train' | 'war'.
CREATE TABLE IF NOT EXISTS budgets (
  id ${id},
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  kind TEXT NOT NULL CHECK (kind IN ('claim', 'train', 'war')),
  amount INTEGER NOT NULL CHECK (amount >= 50 AND amount <= 500),
  status TEXT NOT NULL DEFAULT 'voting',
  yes INTEGER NOT NULL DEFAULT 0,
  no INTEGER NOT NULL DEFAULT 0,
  ends_at BIGINT NOT NULL,
  country_id INTEGER,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget_votes (
  budget_id INTEGER NOT NULL REFERENCES budgets(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  vote TEXT NOT NULL,
  UNIQUE(budget_id, citizen_id)
);
-- Pemakzulan presiden (Tahap 5): diusulkan anggota parlemen, divoting
-- 3 hari, bila lolos presiden dicopot (president_id = NULL sampai pemilu
-- berikutnya). Satu pemakzulan aktif dalam satu waktu.
CREATE TABLE IF NOT EXISTS impeachments (
  id ${id},
  president_id INTEGER NOT NULL REFERENCES citizens(id),
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  status TEXT NOT NULL DEFAULT 'voting',
  yes INTEGER NOT NULL DEFAULT 0,
  no INTEGER NOT NULL DEFAULT 0,
  ends_at BIGINT NOT NULL,
  country_id INTEGER,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS impeachment_votes (
  impeachment_id INTEGER NOT NULL REFERENCES impeachments(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  vote TEXT NOT NULL,
  UNIQUE(impeachment_id, citizen_id)
);
CREATE TABLE IF NOT EXISTS elections (
  id ${id},
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  opens_at BIGINT NOT NULL,
  closes_at BIGINT NOT NULL,
  winner_id INTEGER,
  -- Negara yang pemilu ini (redesain dunia). NULL = pemilu era negara
  -- tunggal lama (sudah ditutup migrasi, hanya arsip).
  country_id INTEGER,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS election_candidates (
  election_id INTEGER NOT NULL REFERENCES elections(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  party_id INTEGER,
  votes INTEGER NOT NULL DEFAULT 0,
  UNIQUE(election_id, citizen_id)
);
CREATE TABLE IF NOT EXISTS election_votes (
  election_id INTEGER NOT NULL REFERENCES elections(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  -- Suara presiden memakai candidate_id; suara parlemen (v5.7.0) memakai
  -- party_id — warga memilih PARTAI langsung, bukan kandidat. Tepat satu
  -- dari keduanya terisi per baris.
  candidate_id INTEGER,
  party_id INTEGER,
  -- IP pemilih saat memberi suara (v5.7.8, deteksi voting ganda): diisi
  -- dari req.ip (X-Forwarded-For + trust proxy). NULL untuk suara lama
  -- (sebelum fitur ini) — baris tanpa IP dilewati deteksi.
  ip TEXT,
  UNIQUE(election_id, citizen_id)
);
-- Petisi pembuka pemilu parlemen (v5.7.0, Tugas 6): dukungan warga agar
-- pemilu parlemen dibuka. Satu warga = satu dukungan per pemilu (siklus);
-- dukungan tidak terbawa ke pemilu berikutnya. region_id = wilayah asal
-- pendukung saat mendukung (kewarganegaraan = wilayah asal).
CREATE TABLE IF NOT EXISTS election_petitions (
  election_id INTEGER NOT NULL REFERENCES elections(id),
  region_id INTEGER NOT NULL REFERENCES regions(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  created_at BIGINT NOT NULL,
  -- IP pendukung saat mendukung petisi (v5.7.8, deteksi voting ganda) —
  -- sama seperti election_votes.ip (NULL untuk dukungan lama).
  ip TEXT,
  UNIQUE(election_id, citizen_id)
);
-- Peringatan / ban otomatis dari deteksi IP voting ganda (v5.7.8):
-- satu baris per pelanggaran yang terdeteksi. status 'warned' =
-- pelanggaran pertama (suara tetap dihitung); 'banned' = pelanggaran
-- berulang → akun dibanned (mesin ban yang sudah ada, bisa banding).
-- choice = label pilihan yang diduplikasi, mis. 'vote:candidate_id:2',
-- 'vote:party_id:3', 'petition:region_id:5'.
CREATE TABLE IF NOT EXISTS vote_ip_warnings (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  ip TEXT NOT NULL,
  kind TEXT NOT NULL,
  election_id INTEGER NOT NULL,
  choice TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'warned',
  created_at BIGINT NOT NULL
);
-- Deteksi akun ganda (v7.0.75 — 1 orang 1 akun, perintah pemilik
-- 2 Des 2026 06:39 WIB; device prioritas, IP pendukung):
-- account_ips: satu baris per (akun, IP) — IP dicatat saat registrasi +
-- login (pola clientIp yang sama dengan deteksi IP pemilu). Hanya IP publik
-- yang bisa dideteksi yang dicatat (isDetectableIp — loopback/privat/
-- 'unknown' dilewati, seperti vote_ip_warnings).
-- account_devices: satu baris per (akun, device_id) — device_id = UUID acak
-- persisten di localStorage klien; device_fp = HASH sidik jari ringan
-- (userAgent + ukuran layar + zona waktu + bahasa + platform) — detail
-- mentah TIDAK PERNAH disimpan, hanya hash-nya.
-- duplicate_flags: antrean tinjau admin — satu baris per (kind, key, akun)
-- yang terdeteksi berbagi IP/device dengan akun aktif lain saat LOGIN
-- (login TIDAK PERNAH diblokir — flag saja; akun lama tidak kena imbas).
-- duplicate_allowlist: IP/device yang diizinkan admin untuk kasus sah
-- (saudara serumah, satu HP keluarga) — registrasi dari nilai yang
-- di-allowlist TIDAK ditolak + flag terkait ditandai 'allowlisted'.
CREATE TABLE IF NOT EXISTS account_ips (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  ip TEXT NOT NULL,
  first_seen_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1,
  UNIQUE(user_id, ip)
);
CREATE TABLE IF NOT EXISTS account_devices (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  device_id TEXT NOT NULL,
  device_fp TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  first_seen_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  UNIQUE(user_id, device_id)
);
CREATE TABLE IF NOT EXISTS duplicate_flags (
  id ${id},
  kind TEXT NOT NULL CHECK (kind IN ('ip', 'device')),
  key TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  other_user_id INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleared', 'allowlisted')),
  created_at BIGINT NOT NULL,
  resolved_at BIGINT NOT NULL DEFAULT 0,
  resolved_by INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS duplicate_allowlist (
  id ${id},
  kind TEXT NOT NULL CHECK (kind IN ('ip', 'device')),
  value TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  UNIQUE(kind, value)
);
CREATE TABLE IF NOT EXISTS wars (
  id ${id},
  name TEXT NOT NULL,
  region_id INTEGER NOT NULL REFERENCES regions(id),
  attacker_label TEXT NOT NULL,
  -- Pembela: nama negara pemilik wilayah, atau 'Pembela <Wilayah>' bila
  -- wilayah merdeka. Diisi saat perang dimulai (bukan default negara).
  defender_label TEXT NOT NULL DEFAULT '',
  -- Jenis perang (v5.7.0): 'rebellion' = pemberontakan lama (lahir dari
  -- POST /api/regions/rebel — kini hanya di wilayah dijajah, lihat
  -- 'liberation'), 'country_war' = perang antar-negara (dideklarasi
  -- Kemenhan/mosi parlemen), 'liberation' = pemberontakan di wilayah
  -- jajahan (menang = wilayah dibebaskan ke negara asal). Negara penyerang
  -- / bertahan (NULL untuk perang pemberontakan lama).
  kind TEXT NOT NULL DEFAULT 'rebellion',
  attacker_country_id INTEGER,
  defender_country_id INTEGER,
  score_a INTEGER NOT NULL DEFAULT 0 CHECK (score_a >= 0),
  score_d INTEGER NOT NULL DEFAULT 0 CHECK (score_d >= 0),
  status TEXT NOT NULL DEFAULT 'active',
  winner TEXT NOT NULL DEFAULT '',
  ends_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS war_attacks (
  id ${id},
  war_id INTEGER NOT NULL REFERENCES wars(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  side TEXT NOT NULL,
  damage INTEGER NOT NULL,
  ammo TEXT NOT NULL DEFAULT 'Senjata',
  created_at BIGINT NOT NULL
);
-- Unit militer (Tahap 6): satu baris per (warga, jenis unit). qty bisa 0
-- (baris dihapus saat habis — disband menghapus barisnya). CHECK menjaga
-- jenis tetap dalam daftar MILITARY_UNITS (game.js).
CREATE TABLE IF NOT EXISTS military_units (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  unit_type TEXT NOT NULL CHECK (unit_type IN ('infantry','drone','heavy','navy')),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  created_at BIGINT NOT NULL,
  UNIQUE(citizen_id, unit_type)
);
CREATE TABLE IF NOT EXISTS war_support (
  region_id INTEGER NOT NULL REFERENCES regions(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  UNIQUE(region_id, citizen_id)
);
-- Aliansi antar-negara (v5.7.0): dua negara bersekutu tidak bisa saling
-- serang. Pasangan disimpan terurut (a < b) + UNIQUE supaya tidak ada
-- aliansi ganda. status: 'pending' (menunggu presiden target menerima)
-- atau 'active'. proposer_id = presiden pengusul.
CREATE TABLE IF NOT EXISTS country_alliances (
  id ${id},
  country_a_id INTEGER NOT NULL REFERENCES country(id),
  country_b_id INTEGER NOT NULL REFERENCES country(id),
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
  created_at BIGINT NOT NULL,
  UNIQUE(country_a_id, country_b_id)
);
-- Mosi perang parlemen (v5.7.0): usul menyerang wilayah negara lain.
-- Lolos bila YA >= 31 (mayoritas 60 kursi) dalam 3 hari — lalu perang
-- antar-negara dideklarasikan (bila wilayahnya masih valid saat ditutup).
-- Satu mosi perang aktif per negara pengusul.
CREATE TABLE IF NOT EXISTS war_motions (
  id ${id},
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  target_country_id INTEGER NOT NULL REFERENCES country(id),
  region_id INTEGER NOT NULL REFERENCES regions(id),
  yes INTEGER NOT NULL DEFAULT 0 CHECK (yes >= 0),
  no INTEGER NOT NULL DEFAULT 0 CHECK (no >= 0),
  status TEXT NOT NULL DEFAULT 'voting' CHECK (status IN ('voting','passed','failed')),
  ends_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS war_motion_votes (
  motion_id INTEGER NOT NULL REFERENCES war_motions(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  vote TEXT NOT NULL,
  UNIQUE(motion_id, citizen_id)
);
-- Mosi penetapan nama negara (v5.7.0): nama DITENTUKAN parlemen, bukan
-- pendiri. Lolos bila YA >= 31 (mayoritas 60 kursi) dalam 7 hari — lalu
-- country.name diisi (bila nama itu masih bebas saat ditutup). Satu mosi
-- nama aktif per negara.
CREATE TABLE IF NOT EXISTS name_motions (
  id ${id},
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  name TEXT NOT NULL,
  yes INTEGER NOT NULL DEFAULT 0 CHECK (yes >= 0),
  no INTEGER NOT NULL DEFAULT 0 CHECK (no >= 0),
  status TEXT NOT NULL DEFAULT 'voting' CHECK (status IN ('voting','passed','failed')),
  ends_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS name_motion_votes (
  motion_id INTEGER NOT NULL REFERENCES name_motions(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  vote TEXT NOT NULL,
  UNIQUE(motion_id, citizen_id)
);
CREATE TABLE IF NOT EXISTS newspapers (
  id ${id},
  owner_id INTEGER NOT NULL REFERENCES citizens(id),
  name TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS articles (
  id ${id},
  newspaper_id INTEGER NOT NULL REFERENCES newspapers(id),
  author_id INTEGER NOT NULL REFERENCES citizens(id),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  cover TEXT,
  cover_sm TEXT,
  topic TEXT NOT NULL DEFAULT 'Pengumuman',
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  dislikes INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS article_reactions (
  article_id INTEGER NOT NULL REFERENCES articles(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  reaction TEXT NOT NULL,
  UNIQUE(article_id, citizen_id)
);
-- (Tahap 8) Jejak baca artikel: 1 baris per warga per artikel per hari
-- (UTC). Kolom articles.views hanya naik bila baris ini baru — refresh
-- berulang tidak lagi menggembungkan views (skor Liga Pers memakai views,
-- jadi hitungan lama bisa dimanipulasi). PRIMARY KEY rangkap = penolak
-- duplikat di level database (ON CONFLICT DO NOTHING di route baca).
CREATE TABLE IF NOT EXISTS article_views (
  article_id INTEGER NOT NULL REFERENCES articles(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  day TEXT NOT NULL,
  PRIMARY KEY (article_id, citizen_id, day)
);
CREATE TABLE IF NOT EXISTS article_comments (
  id ${id},
  article_id INTEGER NOT NULL REFERENCES articles(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  content TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id ${id},
  room TEXT NOT NULL,
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  content TEXT NOT NULL,
  article_id INTEGER,
  party_id INTEGER,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_reports (
  id ${id},
  reporter_id INTEGER NOT NULL REFERENCES citizens(id),
  message_id INTEGER NOT NULL REFERENCES chat_messages(id),
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  -- Putusan admin (v3.0.0): '' = belum diputus, 'proven' = terbukti benar
  -- (skor penulis pesan −10), 'not_proven' = tidak terbukti (tanpa efek).
  verdict TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
-- Jejak baca chat per ruangan (v5.4.0): untuk lencana jumlah pesan belum
-- dibaca di tab chat ala Parlementum. last_read_at = waktu terakhir warga
-- membuka/membaca ruangan itu; tanpa baris = belum pernah dibaca (0).
CREATE TABLE IF NOT EXISTS chat_read (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  room TEXT NOT NULL,
  last_read_at BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (citizen_id, room)
);
-- Leaderboard Chat harian (v7.0.14): hitungan pesan terhitung per pemain
-- per hari (WIB). day_start = tanggal WIB (YYYY-MM-DD) hari itu.
-- first_counted_at = waktu pesan terhitung PERTAMA hari itu (tie-break:
-- jumlah sama → yang lebih dulu mencapai jumlah itu menang).
-- last_counted_at = waktu pesan terhitung terakhir (cooldown 30 detik).
-- TIDAK ADA cap harian (koreksi pemilik 14:39 WIB).
CREATE TABLE IF NOT EXISTS chat_day_counts (
  user_id INTEGER NOT NULL REFERENCES users(id),
  day_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  first_counted_at BIGINT NOT NULL DEFAULT 0,
  last_counted_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE(user_id, day_start)
);
CREATE INDEX IF NOT EXISTS idx_chat_day_counts_day ON chat_day_counts(day_start, count DESC, first_counted_at ASC);
-- Hadiah leaderboard chat harian (v7.0.14): satu baris per peringkat yang
-- diberikan — penanda idempotensi pemberian hadiah (tick boleh jalan dua
-- kali, grant tidak boleh dobel). UNIQUE ganda: satu peringkat hanya untuk
-- satu pemain per hari, satu pemain hanya satu peringkat per hari.
CREATE TABLE IF NOT EXISTS chat_day_rewards (
  day_start TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  rank INTEGER NOT NULL,
  gold INTEGER NOT NULL,
  granted_at BIGINT NOT NULL,
  UNIQUE(day_start, rank),
  UNIQUE(day_start, user_id)
);
-- KTP — Kartu Tanda Penduduk digital (v7.0.22): satu baris per warga
-- yang bernegara. country_id + home_region_id = negara/wilayah saat KTP
-- diterbitkan; issued_at = kapan terakhir diterbitkan/diperbarui (epoch
-- ms). Tanpa kewarganegaraan = tanpa KTP (baris basi dihapus saat dibaca
-- tanpa kewarganegaraan — ensureKtp — supaya KTP diterbitkan baru saat
-- warga bernegara lagi). Nomor KTP = PL-ID pemain (bukan kolom terpisah).
CREATE TABLE IF NOT EXISTS ktp (
  citizen_id INTEGER PRIMARY KEY REFERENCES citizens(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  home_region_id INTEGER NOT NULL REFERENCES regions(id),
  issued_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ktp_country ON ktp(country_id);
-- Riwayat perubahan skor kredit (v3.0.0): siapa, berapa, kenapa, kapan --
-- dibaca admin lewat GET /api/admin/credit-history/:userId.
CREATE TABLE IF NOT EXISTS credit_history (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  delta INTEGER NOT NULL,
  score_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS blocked (
  blocker_id INTEGER NOT NULL REFERENCES citizens(id),
  blocked_id INTEGER NOT NULL REFERENCES citizens(id),
  UNIQUE(blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  category TEXT NOT NULL DEFAULT 'SISTEM',
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
-- Notifikasi push (v5.7.5, Web Push): satu baris per endpoint browser.
-- Satu warga boleh punya beberapa endpoint (HP + laptop); endpoint UNIK
-- supaya langganan yang sama tidak terduplikasi. p256dh/auth = kunci
-- enkripsi push (base64url, dari PushSubscription.toJSON()).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS dms (
  id ${id},
  from_id INTEGER NOT NULL REFERENCES citizens(id),
  to_id INTEGER NOT NULL REFERENCES citizens(id),
  content TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
-- Customer Service (v6.0.19): satu thread per pemain (citizen_id UNIQUE),
-- dijawab manusia (agen CS Muse Angelica / admin) — BUKAN bot auto-reply.
-- Penanda baca ada di thread (pola chat_read, tapi dua sisi): player
-- sudah membaca balasan terakhir? staf CS sudah membaca pesan pemain
-- terakhir? last_message_at dipakai mengurutkan daftar admin.
CREATE TABLE IF NOT EXISTS cs_threads (
  id ${id},
  citizen_id INTEGER NOT NULL UNIQUE REFERENCES citizens(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at BIGINT NOT NULL,
  last_message_at BIGINT NOT NULL DEFAULT 0,
  player_last_read_at BIGINT NOT NULL DEFAULT 0,
  agent_last_read_at BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cs_messages (
  id ${id},
  thread_id INTEGER NOT NULL REFERENCES cs_threads(id),
  sender TEXT NOT NULL CHECK (sender IN ('player', 'agent', 'admin')),
  sender_id INTEGER,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS achievements (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  akey TEXT NOT NULL,
  claimed INTEGER NOT NULL DEFAULT 0,
  UNIQUE(citizen_id, akey)
);
-- Misi harian + kronik (Tahap 7): dulu tiga kolom JSON TEXT di citizens
-- (missions, chronicle_done, chronicle_claimed) — pindah ke tabel
-- relasional supaya progres/klaim tidak bisa hilang karena balapan
-- read-modify-write. UNIQUE di tiap tabel membuat klaim ganda mustahil
-- di level database, bukan hanya di level kode. Lihat helper di atas
-- (missionValue/setMissionValue/markChronicleDone) + migrasi
-- migrateStage7Columns yang memindahkan data lama.
CREATE TABLE IF NOT EXISTS mission_progress (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  mkey TEXT NOT NULL,
  value BIGINT NOT NULL DEFAULT 0,
  UNIQUE(citizen_id, mkey)
);
CREATE TABLE IF NOT EXISTS mission_claims (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  mkey TEXT NOT NULL,
  claimed_at BIGINT NOT NULL,
  UNIQUE(citizen_id, mkey)
);
CREATE TABLE IF NOT EXISTS chronicle_done (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  ckey TEXT NOT NULL,
  done_at BIGINT NOT NULL,
  UNIQUE(citizen_id, ckey)
);
CREATE TABLE IF NOT EXISTS chronicle_claims (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  chapter INTEGER NOT NULL,
  claimed_at BIGINT NOT NULL,
  UNIQUE(citizen_id, chapter)
);
-- (v4.4.0) Iklan berhadiah AdinPlay — token tontonan satu kali pakai:
-- diterbitkan POST /api/ads/start, dipakai POST /api/ads/reward, lalu
-- ditandai used_at. Token kedaluwarsa (expires_at lewat) tidak bisa
-- dipakai. Baris lama tidak dihapus (jejak audit) — tabel kecil, satu
-- baris per tontonan yang dimulai.
CREATE TABLE IF NOT EXISTS ad_tokens (
  token TEXT PRIMARY KEY,
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  expires_at BIGINT NOT NULL,
  used_at BIGINT,
  kind TEXT NOT NULL DEFAULT 'video'
);
-- (v4.4.0) Jejak audit hadiah iklan: 1 baris per grant +30 emas, supaya
-- admin bisa melihat siapa saja yang menerima hadiah iklan dan kapan.
-- (v5.3.0) kind: 'video' (AdinPlay, +30) atau 'banner' (AdSense, +15).
CREATE TABLE IF NOT EXISTS ad_rewards (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  gold INTEGER NOT NULL,
  granted_at BIGINT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'video'
);
CREATE TABLE IF NOT EXISTS convoys (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  slot INTEGER NOT NULL,
  building TEXT NOT NULL,
  region_id INTEGER NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS organizations (
  id ${id},
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'Kerja Sama',
  leader_id INTEGER NOT NULL REFERENCES citizens(id),
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS org_members (
  org_id INTEGER NOT NULL REFERENCES organizations(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  joined_at BIGINT NOT NULL,
  UNIQUE(org_id, citizen_id)
);
-- Pakta antar organisasi (Tahap 5 — diplomasi tanpa multi-negara):
-- org_a_id < org_b_id selalu (diurutkan di kode agar UNIQUE bekerja dua
-- arah). kind: 'trade' (pajak antar anggota dipotong 50%) | 'defense'
-- (anggota +10% kerusakan perang). status: 'pending' (menunggu ketua
-- organisasi satunya menyetujui) | 'active'.
CREATE TABLE IF NOT EXISTS org_pacts (
  id ${id},
  org_a_id INTEGER NOT NULL REFERENCES organizations(id),
  org_b_id INTEGER NOT NULL REFERENCES organizations(id),
  kind TEXT NOT NULL CHECK (kind IN ('trade', 'defense')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
  proposer_id INTEGER NOT NULL REFERENCES citizens(id),
  created_at BIGINT NOT NULL,
  UNIQUE(org_a_id, org_b_id, kind)
);
CREATE TABLE IF NOT EXISTS support_tickets (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  type TEXT NOT NULL,
  topic TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'baru',
  created_at BIGINT NOT NULL
);
-- Permintaan reset password (v5.5.0, Lupa Password): TIDAK ada layanan
-- email, jadi alur sepenuhnya in-app — pemain minta lewat layar login,
-- admin ACC/TOLAK dari kotak masuk Laporan & Saran. Satu permintaan AKTIF
-- (pending/approved) per akun; token dibuat server-side (hash SHA-256 di
-- sini, nilai mentahnya TIDAK PERNAH keluar dari server) dan dipakai
-- sekali saat "Masuk & Buat Password Baru" — setelah itu status 'used'.
-- Kedaluwarsa: permintaan pending 7 hari sejak dibuat; setelah disetujui,
-- jendela masuk sekali pakai 3 hari sejak disetujui (expires_at ditulis
-- ulang saat ACC). Baris kedaluwarsa diperlakukan sebagai 'expired' oleh
-- query (bukan status tersimpan) — lihat api-password-reset.js.
CREATE TABLE IF NOT EXISTS password_resets (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'used')),
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  decided_at BIGINT NOT NULL DEFAULT 0,
  decided_by INTEGER NOT NULL DEFAULT 0,
  used_at BIGINT NOT NULL DEFAULT 0
);
-- Penegakan Hukum (v7.0.1): jejak korupsi + pengajuan penangkapan/penyitaan.
-- corruption_acts: satu baris per aksi korupsi pejabat. detected = 1 bila
-- ketahuan langsung (30%) atau terungkap lewat Audit Kas KPK; 0 = masih
-- tersembunyi (hanya pelaku + KPK setelah audit yang melihatnya).
-- law_requests: pengajuan penegakan (tangkap/sita) oleh Polisi/KPK/Petugas
-- Pajak. status 'menunggu' sampai ADMIN memutuskan — TIDAK ADA penangkapan
-- atau penyitaan otomatis. amount_usd hanya untuk sita (tangkap = NULL).
CREATE TABLE IF NOT EXISTS corruption_acts (
  id ${id},
  official_id INTEGER NOT NULL REFERENCES citizens(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  amount_usd REAL NOT NULL CHECK (amount_usd > 0),
  detected INTEGER NOT NULL DEFAULT 0 CHECK (detected IN (0, 1)),
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS law_requests (
  id ${id},
  kind TEXT NOT NULL CHECK (kind IN ('tangkap', 'sita')),
  target_id INTEGER NOT NULL REFERENCES citizens(id),
  requester_id INTEGER NOT NULL REFERENCES citizens(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  corruption_act_id INTEGER REFERENCES corruption_acts(id),
  amount_usd REAL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu', 'disetujui', 'ditolak')),
  created_at BIGINT NOT NULL,
  decided_at BIGINT NOT NULL DEFAULT 0,
  decided_by INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS world (
  id INTEGER PRIMARY KEY,
  day INTEGER NOT NULL DEFAULT 1,
  last_tick_date TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_market_tx_created ON market_tx(created_at);
CREATE INDEX IF NOT EXISTS idx_wars_created ON wars(created_at);
CREATE INDEX IF NOT EXISTS idx_elections_created ON elections(created_at);
CREATE INDEX IF NOT EXISTS idx_market_offers ON market_offers(scope, commodity_id);
CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages(room, created_at);
CREATE INDEX IF NOT EXISTS idx_articles_created ON articles(created_at);
CREATE INDEX IF NOT EXISTS idx_notif_citizen ON notifications(citizen_id, created_at);
CREATE INDEX IF NOT EXISTS idx_market_offers_seller ON market_offers(seller_id);
CREATE INDEX IF NOT EXISTS idx_chat_citizen ON chat_messages(citizen_id);
CREATE INDEX IF NOT EXISTS idx_notif_unread ON notifications(citizen_id, is_read);
CREATE INDEX IF NOT EXISTS idx_dms_pair ON dms(from_id, to_id);
CREATE INDEX IF NOT EXISTS idx_dms_pair_rev ON dms(to_id, from_id);
CREATE INDEX IF NOT EXISTS idx_inventory_citizen ON inventory(citizen_id);
CREATE INDEX IF NOT EXISTS idx_fx_offers_citizen ON fx_offers(citizen_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_fx_offers_expires ON fx_offers(expires_at);
CREATE INDEX IF NOT EXISTS idx_war_attacks_war ON war_attacks(war_id);
CREATE INDEX IF NOT EXISTS idx_articles_author ON articles(author_id);
CREATE INDEX IF NOT EXISTS idx_articles_newspaper ON articles(newspaper_id);
CREATE INDEX IF NOT EXISTS idx_newspapers_owner ON newspapers(owner_id);
CREATE INDEX IF NOT EXISTS idx_market_tx_buyer ON market_tx(buyer_id);
CREATE INDEX IF NOT EXISTS idx_market_tx_seller ON market_tx(seller_id);
CREATE INDEX IF NOT EXISTS idx_market_buy_orders ON market_buy_orders(scope, commodity_id);
CREATE INDEX IF NOT EXISTS idx_market_buy_orders_buyer ON market_buy_orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_treasury_tx_created ON treasury_tx(created_at);
CREATE INDEX IF NOT EXISTS idx_share_clicks_owner_day ON share_clicks(owner_id, day);
CREATE INDEX IF NOT EXISTS idx_market_flags_created ON market_flags(created_at);
CREATE INDEX IF NOT EXISTS idx_announcement_reads_citizen ON announcement_reads(citizen_id);
CREATE INDEX IF NOT EXISTS idx_convoys_citizen ON convoys(citizen_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_elections_status ON elections(status);
CREATE INDEX IF NOT EXISTS idx_laws_status ON laws(status, ends_at);
-- Indeks country_id TIDAK di sini: kolomnya ditambah migrasi
-- migrateWorldRedesign (DB lama belum punya kolomnya saat schema() jalan —
-- CREATE INDEX di sini akan menggagalkan initDb). Indeks itu dibuat di
-- migrasi, setelah ADD COLUMN (pola yang sama seperti
-- idx_citizens_last_seen di migrateOnlineColumns).
CREATE INDEX IF NOT EXISTS idx_appeals_user ON appeals(user_id, status);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, status);
CREATE INDEX IF NOT EXISTS idx_referral_pending_newcomer ON referral_pending(newcomer_id, status);
CREATE INDEX IF NOT EXISTS idx_referral_pending_referrer ON referral_pending(referrer_id, status, paid_day);
`;
}

// --- Data statis (bukan bot): wilayah, komoditas, negara, lowongan ADMIN ---
export const REGIONS = [
  { name: 'Kepulauan Riau', type: 'Pesisir', score: 7, bonus: '' },
  { name: 'Jakarta', type: 'Ibu Kota', score: 10, bonus: '' },
  { name: 'Jawa Barat', type: 'Daratan', score: 8, bonus: '' },
  { name: 'Jawa Tengah', type: 'Daratan', score: 8, bonus: '' },
  { name: 'Jawa Timur', type: 'Daratan', score: 8, bonus: 'Gandum Mentah +15%' },
  { name: 'Sumatera Utara', type: 'Daratan', score: 7, bonus: '' },
  { name: 'Sumatera Barat', type: 'Pesisir', score: 7, bonus: 'Minyak Mentah +15%' },
  { name: 'Sumatera Selatan', type: 'Daratan', score: 7, bonus: 'Batu Bara +15%' },
  { name: 'Kalimantan Barat', type: 'Daratan', score: 6, bonus: 'Kayu +25%' },
  { name: 'Kalimantan Timur', type: 'Daratan', score: 6, bonus: 'Batu Bara +30%' },
  { name: 'Kalimantan Selatan', type: 'Daratan', score: 6, bonus: 'Kayu +25%' },
  { name: 'Sulawesi Selatan', type: 'Pesisir', score: 7, bonus: '' },
  { name: 'Sulawesi Utara', type: 'Pesisir', score: 6, bonus: '' },
  { name: 'Bali', type: 'Pesisir', score: 8, bonus: '' },
  { name: 'Nusa Tenggara Barat', type: 'Pesisir', score: 6, bonus: '' },
  { name: 'Nusa Tenggara Timur', type: 'Pesisir', score: 5, bonus: '' },
  { name: 'Papua', type: 'Pegunungan', score: 5, bonus: 'Tembaga Mentah +20%' },
];

export const COMMODITIES = [
  { name: 'Makanan', category: 'Perbekalan', usd: 10.80, gold: 0.56 },
  { name: 'Senjata', category: 'Senjata', usd: 10.80, gold: 0.46 },
  { name: 'Tiket', category: 'Perjalanan', usd: 22.39, gold: 1.32 },
  { name: 'Kapal', category: 'Armada', usd: 65.00, gold: 2.55 },
  { name: 'Drone', category: 'Armada', usd: 90.00, gold: 2.45 },
  { name: 'Gandum Mentah', category: 'Bahan Mentah', usd: 1.20, gold: 0.05 },
  { name: 'Besi Mentah', category: 'Bahan Mentah', usd: 1.10, gold: 0.04 },
  { name: 'Minyak Mentah', category: 'Bahan Mentah', usd: 1.16, gold: 0.06 },
  { name: 'Kapas Mentah', category: 'Bahan Mentah', usd: 2.00, gold: 0.06 },
  { name: 'Kayu', category: 'Bahan Mentah', usd: 1.00, gold: 0.06 },
  { name: 'Batu Bara', category: 'Bahan Mentah', usd: 1.22, gold: 0.07 },
  { name: 'Tembaga Mentah', category: 'Bahan Mentah', usd: 1.99, gold: 0.06 },
  { name: 'Bahan Bangunan', category: 'Komponen', usd: 17.85, gold: 0.62 },
  // v7.0.84 (keputusan pemilik 3 Des 2026, dari audit kegunaan): 'Bahan
  // Bakar' DIHAPUS dari daftar — komoditas mati total (tanpa sumber, tanpa
  // sink; tidak ada pemain yang bisa memilikinya, jadi tidak ada yang
  // dirugikan). JANGAN dikira = Bensin: Bensin/Pertamax/Avtur (bahan bakar
  // kendaraan yang sesungguhnya) TIDAK disentuh dan tetap ada di bawah.
  { name: 'Elektronik', category: 'Komponen', usd: 18.00, gold: 0.63 },
  // Pakaian (v8.0.41, Lane 2 — sink kedua Kapas Mentah): Pabrik
  // mengolah 2× Kapas Mentah → 1× Pakaian. Sebelumnya Kapas Mentah
  // hanya terserap sekali per perusahaan lewat upgrade Sekolah Keliling
  // (20× Kapas), selebihnya cuma bisa dijual — kini ada pemakaian
  // harian yang berulang. Harga: input 2× Kapas = 4,00 USD / 0,12 emas
  // → 9,00 USD / 0,32 emas (markup olahan, seorde dengan komponen lain).
  { name: 'Pakaian', category: 'Komponen', usd: 9.00, gold: 0.32 },
  // Minuman Energi (v3.1.0, tiket #17 LIO): 0,10 emas/kaleng, +1 energi.
  { name: 'Minuman Energi', category: 'Perbekalan', usd: 1.83, gold: 0.10 },
  // Bahan bakar kendaraan (v7.0.1): Bensin + Pertamax untuk mobil,
  // Avtur untuk pesawat. Dibeli pakai Rupiah di toko bahan bakar
  // (Bensin Rp10.000, Pertamax Rp18.000, Avtur Rp23.315 per unit — harga
  // Bensin naik Rp3 → Rp10.000 + Pertamax BARU, perintah pemilik 14:17
  // WIB 30 Nov 2026, v7.0.26; Avtur Rp8 → Rp23.315/liter harga dunia
  // nyata 1 Nov 2026 — Kemenhub, perintah pemilik 14:40 WIB 30 Nov 2026,
  // v7.0.30; 1 unit = 1 liter). ref_usd = harga Rupiah ÷ RP_PER_USD
  // (18300) — v7.0.26: dulu tertulis 3.00/8.00, angka Rupiah yang salah
  // masuk kolom USD (18.300×) — bug yang sama dengan toko bahan bakar
  // (tiket Vincent): nilai inventaris + sumbangan barang ikut membengkak
  // 18.300× (beli 1000 Bensin Rp3.000 lalu sumbang = kas negara
  // +Rp54,9 jt). ref_gold Bensin TIDAK berubah (0,02 emas ≈ Rp3.660 —
  // acuan pasar yang dipilih tangan, bukan konversi kurs; tetap seorde
  // dengan harga toko Rp10.000). Pertamax (BARU v7.0.26): ref_gold 0,10
  // emas ≈ Rp18.300 (1 emas = Rp183.000) — seorde dengan harga toko
  // Rp18.000. Avtur (v7.0.30): ref_gold 0,13 emas ≈ Rp23.790 (1 emas =
  // Rp183.000; Rp23.315 ÷ 183.000 ≈ 0,127 → 0,13) — seorde dengan harga
  // toko Rp23.315.
  { name: 'Bensin', category: 'Perjalanan', usd: 10000 / 18300, gold: 0.02 },
  { name: 'Pertamax', category: 'Perjalanan', usd: 18000 / 18300, gold: 0.10 },
  { name: 'Avtur', category: 'Perjalanan', usd: 23315 / 18300, gold: 0.13 },
];

// Lowongan resmi ADMIN — satu-satunya pekerjaan di awal permainan (modal awal).
// ATURAN: lowongan ADMIN dibayar BAHAN MENTAH, bukan uang. `salary` hanya nilai
// setara USD (untuk statistik/sortir); yang diterima per shift adalah `qty`
// unit `resource` (harga pasar bahan ~1–2 USD/unit, jadi jumlahnya puluhan
// unit agar nilainya ≈ gaji lama ~48 USD/shift). Pekerjaan perusahaan pemain
// tetap dibayar seperti semula (USD tetap / bagi hasil).
// Pengumuman pertama (Update #1, Tahap 4) — di-seed sekali saat tabel
// announcements masih kosong. Isinya ringkasan semua perubahan Tahap 4;
// pengumuman berikutnya ditulis admin lewat /api/admin/announcements.
export const ANNOUNCEMENT_TAHAP4_TITLE = 'Pasar Lebih Dalam, Energi Pulih Otomatis & Tampilan Baru';
export const ANNOUNCEMENT_TAHAP4_BODY = `PASAR & EKONOMI
• Grafik harga: tiap komoditas kini punya grafik harga 14 hari dari transaksi nyata antar pemain.
• Order beli: kamu bisa pasang harga belimu sendiri — penjual bisa langsung menjual ke ordermu. Dana dikunci aman saat order dipasang dan kembali bila dibatalkan.
• Pajak masuk kas negara: pajak 2% dari penjualan kini benar-benar masuk kas negara (bukan menguap). Saldo + riwayat pemasukan/pengeluaran bisa dilihat di halaman Negara.
• Pabrik butuh bahan: Pabrik kini mengolah 2× Besi Mentah menjadi 1× Bahan Bangunan setiap hari. Tanpa besi, pabrik berhenti berproduksi.

ENERGI
• Energi pulih otomatis +2 setiap 1 menit sampai batas maksimum — termasuk saat kamu offline, dihitung dari waktu yang berlalu.
• Batas energi naik per level: 100 + 5×(level−1). Bonus Premium +20 dan Rumah Sakit Lapangan +10 tetap berlaku di atasnya.

PERBAIKAN & TAMPILAN
• Badge level di perisai HUD yang terpotong di HP (angka "3/5" kepotong atasnya) kini tampil utuh.
• Tampilan lebih hidup: animasi halus saat pindah halaman dan tombol beranimasi saat ditekan.
• Suara ketukan halus setiap kali menekan tombol — bisa dimatikan di Pengaturan.
• Baru: pengumuman update ("Apa yang Baru") di Notifikasi, dan arsip lengkapnya di Buku Panduan → Riwayat Update.
• Hadiah barang tanpa batas jumlah: admin kini bisa memberi makanan, bahan mentah, dan barang lain sebanyak apa pun (emas/Rupiah tetap dibatasi 1.000.000, Premium 365 hari).
• Keamanan pasar: harga jauh di luar batas wajar kini ditolak, dan pola perdagangan bolak-balik yang mencurigakan dicatat untuk ditinjau admin. Data lama (chat >90 hari dan lainnya) kini dibersihkan otomatis setiap hari.`;

// Pengumuman kedua (Update #2, Tahap 5) — di-seed sekali saat judulnya
// belum ada (bukan saat tabel kosong, karena Update #1 sudah terbit).
// Isinya ringkasan semua perubahan Tahap 5 + perbaikan bug region awal.
export const ANNOUNCEMENT_TAHAP5_TITLE = 'UU Kini Berpengaruh, Menteri Punya Wewenang & Pakta Organisasi';
export const ANNOUNCEMENT_TAHAP5_BODY = `PEMERINTAHAN
• Undang-undang kini benar-benar berpengaruh: UU yang lolos voting parlemen kini mengubah angka game — pajak penghasilan (1–5%), upah lowongan ADMIN (80–120%), dan biaya perjalanan (1 atau 2 Tiket). UU umum tanpa efek angka tetap bisa diusulkan dan ditandai jelas.
• Anggaran negara: Menteri Ekonomi bisa mengusulkan anggaran (pasokan harian +2 emas, latihan 10% lebih murah, atau dana perang +10% kerusakan) — diputuskan parlemen lewat voting 3 hari dan dibayar dari kas negara.
• Menteri punya wewenang nyata: Menteri Pertahanan bisa memobilisasi (+10% kerusakan perang 24 jam, 100 emas kas negara); Menteri Dalam Negeri bisa menetapkan hari libur (+20 energi untuk semua warga, 50 emas kas negara, sekali per 24 jam).
• Pemakzulan: anggota parlemen kini bisa mengusulkan pemakzulan presiden — bila voting lolos, presiden dicopot sampai pemilu berikutnya.

DIPLOMASI
• Pakta antar organisasi: dua organisasi kini bisa mengikat perjanjian dagang (pajak penghasilan antar anggotanya dipotong 50%) atau pakta pertahanan (+10% kerusakan perang bagi anggotanya). Pakta harus disetujui ketua kedua organisasi dan bisa dibubarkan kapan saja.

PERBAIKAN BUG
• Pemain baru tidak lagi semuanya lahir di Kepulauan Riau: wilayah awal kini dipilih acak dan merata dari semua wilayah yang ada. Pemain yang sudah ada tidak dipindah — hanya pendaftaran baru yang memakai wilayah acak.
• Waktu chat kini tampil benar: semua pesan chat sebelumnya menampilkan "Invalid Date" — penyebabnya format waktu dari database yang tidak dikenali browser. Sekarang waktu tampil sebagai jam yang benar ("baru saja", "5 mnt lalu", dst.).
• Game lebih ringan: polling otomatis kini berhenti saat tab tidak aktif (dan langsung menyegarkan saat tab dibuka lagi), dan data dunia di-cache 30 detik — supaya koneksi database tidak berebut dan game tidak terasa nge-lag. Catatan jujur: jeda saat membuka game pertama kali (cold start server gratis) masih bisa terjadi — itu batas paket gratis, bukan bug.
• Server sempat hampir mati karena antrean cold start: setiap kali server bangun, ia menjalankan migrasi berat sambil mengunci database, sehingga yang lain antre puluhan detik lalu timeout. Kini cold start tidak lagi menjalankan migrasi — migrasi hanya jalan sekali tiap update, jadi game tidak lagi timeout saat banyak pemain membuka bersamaan.
• Menulis artikel kini bisa lagi: tombol TULIS ARTIKEL sebelumnya tidak berfungsi karena aturan keamanan browser memblokir tombol-tombol di dalam halaman. Semua tombol navigasi di dalam halaman kini diperbaiki — termasuk pencarian wilayah yang ikut mati.
• Log peringatan admin di server kini tidak lagi berisik: status jalan darurat admin cukup dilihat di Panel Admin.

TAMPILAN BARU
• Tampilan dirombak mengikuti gaya Parlamentum: header dengan perisai level besar, pasokan harian kini di tombol peti di kiri atas (berdenyut emas bila belum diambil), banner undang-undang yang sedang divoting, kartu KRONIKMU dan profil baru, serta rincian energi dan kelelahan saat diketuk. Tampilannya saja yang berubah — semua aturan dan angka game tetap sama.`;

export const ADMIN_JOBS = [  { title: 'Pekerja Gudang Pelabuhan', salary: 48, resource: 'Besi Mentah', qty: 44, region: 'Kepulauan Riau', desc: 'Bongkar muat peti kemas di pelabuhan. Kerja fisik, dibayar besi mentah.' },
  { title: 'Kurir Kota', salary: 46, resource: 'Minyak Mentah', qty: 40, region: 'Kepulauan Riau', desc: 'Antar paket keliling kota. Butuh stamina dan hafal jalan.' },
  { title: 'Pembersih Jalan Kota', salary: 44, resource: 'Kayu', qty: 44, region: 'Jakarta', desc: 'Jaga kebersihan jalan ibu kota setiap pagi.' },
  { title: 'Asisten Toko Kelontong', salary: 45, resource: 'Gandum Mentah', qty: 38, region: 'Jawa Barat', desc: 'Melayani pembeli, menata rak, dan menjaga kasir.' },
  { title: 'Buruh Tani', salary: 42, resource: 'Kapas Mentah', qty: 21, region: 'Jawa Timur', desc: 'Panen dan olah hasil kebun. Bonus panen saat musim raya.' },
  { title: 'Penjaga Malam Pasar', salary: 47, resource: 'Batu Bara', qty: 39, region: 'Sumatera Utara', desc: 'Ronda malam di pasar tradisional sampai subuh.' },
  // Perluasan 27 Nov 2026 (perintah pemilik): lowongan ADMIN ada di SEMUA
  // 17 wilayah — satu per wilayah yang belum punya. Judul unik per
  // lowongan (dipakai runDataFixups untuk mengenali lowongan ADMIN).
  { title: 'Pekerja Gudang Logistik', salary: 46, resource: 'Besi Mentah', qty: 42, region: 'Jawa Tengah', desc: 'Atur stok dan bongkar muat di gudang logistik.' },
  { title: 'Pemandu Wisata Danau', salary: 44, resource: 'Kayu', qty: 40, region: 'Sumatera Barat', desc: 'Antar wisatawan keliling danau dan jelaskan sejarahnya.' },
  { title: 'Buruh Perkebunan Karet', salary: 45, resource: 'Kapas Mentah', qty: 24, region: 'Sumatera Selatan', desc: 'Sadap karet dan olah hasil kebun setiap pagi.' },
  { title: 'Pekerja Hutan Lestari', salary: 46, resource: 'Kayu', qty: 44, region: 'Kalimantan Barat', desc: 'Rawat hutan lestari dan panen kayu legal.' },
  { title: 'Pekerja Tambang Batu Bara', salary: 47, resource: 'Batu Bara', qty: 40, region: 'Kalimantan Timur', desc: 'Kerja di tambang batu bara dengan alat berat.' },
  { title: 'Sopir Angkutan Sungai', salary: 45, resource: 'Minyak Mentah', qty: 38, region: 'Kalimantan Selatan', desc: 'Antar barang lewat sungai dengan perahu motor.' },
  { title: 'Nelayan Pesisir', salary: 44, resource: 'Gandum Mentah', qty: 36, region: 'Sulawesi Selatan', desc: 'Melayang di laut dan jual hasil tangkapan di pasar.' },
  { title: 'Pekerja Pelabuhan Manado', salary: 46, resource: 'Besi Mentah', qty: 40, region: 'Sulawesi Utara', desc: 'Bongkar muat kapal di pelabuhan Manado.' },
  { title: 'Pelayan Warung Pantai', salary: 44, resource: 'Kapas Mentah', qty: 22, region: 'Bali', desc: 'Layani wisatawan di warung tepi pantai.' },
  { title: 'Pemandu Pendaki Rinjani', salary: 43, resource: 'Kayu', qty: 38, region: 'Nusa Tenggara Barat', desc: 'Pandu pendaki dan jaga jalur gunung.' },
  { title: 'Penjaga Pelabuhan Kupang', salary: 45, resource: 'Batu Bara', qty: 36, region: 'Nusa Tenggara Timur', desc: 'Jaga keamanan pelabuhan Kupang siang dan malam.' },
  { title: 'Pekerja Perkebunan Sagu', salary: 46, resource: 'Gandum Mentah', qty: 42, region: 'Papua', desc: 'Olah sagu di perkebunan dan kirim ke pasar.' },
];

// Pastikan SEMUA lowongan ADMIN ada (satu per judul di ADMIN_JOBS) —
// idempotent, dipakai seed DB baru DAN runDataFixups (DB lama yang hanya
// punya 6 lowongan lama mendapat 12 lowongan baru tanpa migrasi skema).
// Kursi ADMIN = ADMIN_JOB_SEATS (tanpa batas pekerja); lowongan ADMIN lama
// (kursi 4) ikut dinaikkan. `db` = { one, run } (modul atau transaksi).
async function ensureAdminJobs(db) {
  const now = Date.now();
  for (const j of ADMIN_JOBS) {
    const reg = await db.one('SELECT id FROM regions WHERE name = ?', [j.region]);
    if (!reg) continue;
    const existing = await db.one('SELECT id, seats FROM jobs WHERE is_admin = 1 AND title = ?', [j.title]);
    if (!existing) {
      await db.run(`INSERT INTO jobs (company_id, is_admin, title, salary, salary_type, resource, pay_qty, level_min, tier, seats, seats_taken, region_id, description, created_at)
        VALUES (NULL,1,?,?, 'goods', ?, ?,1,1,?,0,?,?,?) RETURNING id`,
        [j.title, j.salary, j.resource, j.qty, ADMIN_JOB_SEATS, reg.id, j.desc, now]);
    } else if (Number(existing.seats) !== ADMIN_JOB_SEATS) {
      await db.run('UPDATE jobs SET seats = ? WHERE id = ?', [ADMIN_JOB_SEATS, existing.id]);
    }
  }
}

export async function closeDb() {
  if (pool) { try { await pool.end(); } catch { /* abaikan */ } pool = null; poolPromise = null; }
  if (sqliteDb) { try { sqliteDb.close(); } catch { /* abaikan */ } sqliteDb = null; }
}

export async function initDb() {
  const dialect = isPg ? 'pg' : 'sqlite';
  // Jalur cepat (steady state — DB sudah dimigrasi): SATU query murah ke
  // db_meta, TANPA advisory lock, TANPA DDL. Inilah perbaikan insiden
  // 27 Nov 2026: initDb lama menahan lock global selama ~100 round-trip
  // ke Neon di setiap cold start, sehingga cold start antre puluhan detik.
  // Fixup data murah tetap jalan tiap boot (lihat runDataFixups).
  if ((await schemaVersion()) === String(SCHEMA_VERSION)) {
    await runDataFixups();
    return;
  }
  // Jalur lambat — hanya saat DB baru atau versi lama (sekali per deploy):
  // seluruh migrasi jalan dalam SATU transaksi di bawah advisory lock
  // (dua cold start tidak bisa balapan membuat tabel yang sama; gagal =
  // rollback total, coba lagi bersih). Instance lain yang menunggu lock
  // mengecek ulang versi DI DALAM lock dan langsung kembali bila migrasi
  // sudah diselesaikan instance lain — jadi antrean hanya sepanjang SATU
  // migrasi, bukan sepanjang setiap cold start.
  const migrated = await tx(async (t) => {
    if (isPg && process.env.PG_MEM_TEST !== '1') {
      // pg-mem tidak mengenal pg_advisory_xact_lock; di sana tidak ada
      // instance paralel sehingga lock memang tidak diperlukan.
      await t.sql('SELECT pg_advisory_xact_lock(?::bigint)', [INITDB_LOCK_KEY]);
    }
    // Tabel penanda dibuat lewat schema() di bawah agar baca versi di dalam
    // transaksi tidak bisa gagal (error di dalam transaksi Postgres
    // membatalkan transaksi). CREATE TABLE IF NOT EXISTS di sini no-op
    // untuk DB yang sudah dimigrasi; DDL berat (ALTER kolom dsb.) tetap
    // di-gate versi di bawah.
    if (isPg) await cleanupOrphanTypes(t);
    await t.exec(schema(dialect));
    const current = await t.one("SELECT value FROM db_meta WHERE key = 'schema_version'");
    if (current?.value === String(SCHEMA_VERSION)) return false;
    if (isPg) await migrateTimestampsToBigint(t);
    await migrateUserColumns(t);
    await migrateAdminJobs(t);
    await migrateSupportTickets(t);
    await migrateTahap4Columns(t);
    await migrateTahap5Columns(t);
    await migrateOnlineColumns(t);
    await migrateTrainCooldownColumns(t);
    await migrateArticleImageColumns(t);
    await migrateWorldRedesign(t);
    await migrateTravelColumns(t);
    await migrateCompanyColumns(t);
    await migrateCreditColumns(t);
    await migrateXpRollback(t);
    await migrateStage6Columns(t);
    await migrateStage7Columns(t);
    await migrateStage8Columns(t);
    await migrateAutoWorkColumns(t);
    await migrateShareColumns(t);
    await migrateWageRollback(t);
    await migrateJobDedup(t);
    await migrateTutorialColumns(t);
    await migrateBannerAdKind(t);
    await migrateFirstShiftColumn(t);
    await migratePasswordResetColumns(t);
    await migrateV570Columns(t);
    await migrateV571Columns(t);
    await migrateV576ChronicleLevel5(t);
    await migrateV5710ParliamentFirstElection(t);
    await migrateV5714VoteIp(t);
    await migratePartyBranches(t);
    await migrateV6Friends(t);
    await migrateV6DailyColumns(t);
    await migrateIssuePicks(t);
    await migratePremiumSales(t);
    await migrateV5713RegionEducation(t);
    await migrateV578CsColumns(t);
    await migrateV579PushColumns(t);
    await migrateFixQueue(t);
    await migrateMaterialTiers(t);
    await migratePlayerTitles(t);
    await migrateModeratorAmbassador(t);
    await migrateRsRegenFrac(t);
    await migrateLeaderboards(t);
    await migrateModeBrutal(t);
    await migrateLawEnforcement(t);
    await migrateFreelanceApplications(t);
    await migrateChatRoomCounts(t);
    await migrateAmbassadorClickRp(t);
    await migrateChatLeaderboard(t);
    await migrateRegionCurrencyColumns(t);
    await migrateTransfers(t);
    await migrateDeposits(t);
    await migrateVehicleTax(t);
    await migrateLocalCurrency(t);
    await migrateKtp(t);
    await migrateProductionTier(t);
    await migratePartyRedistribution(t);
    await migratePlayerBanks(t);
    await migrateNavyUnit(t);
    await migrateShopPurchases(t);
    await migrateChatVerified(t);
    await migrateChatVerifiedAll(t);
    await migrateAdminBlocklist(t);

    await seed(t);
    // Penanda versi ditulis DI DALAM transaksi migrasi: bila migrasi gagal
    // dan rollback, penanda ikut batal — cold start berikutnya mengulang
    // migrasi dari awal, bukan mengira DB sudah siap.
    const existing = await t.one("SELECT value FROM db_meta WHERE key = 'schema_version'");
    if (existing) await t.run("UPDATE db_meta SET value = ? WHERE key = 'schema_version'", [String(SCHEMA_VERSION)]);
    else await t.run("INSERT INTO db_meta (key, value) VALUES ('schema_version', ?)", [String(SCHEMA_VERSION)]);
    return true;
  });
  // CHECK saldo/qty: DI LUAR transaksi utama (satu constraint yang gagal —
  // mis. ada data lama yang melanggar — tidak boleh menggagalkan seluruh
  // initDb). Hanya jalan bila migrasi baru saja dilakukan di panggilan ini
  // (bukan tiap cold start) — dan hanya instance yang bermigrasi yang
  // menjalankannya, jadi tidak ada lagi balapan antar cold start.
  if (migrated) await migrateChecks();
  await runDataFixups();
}

// Perbaikan data murah yang jalan di SETIAP boot (di luar version gate):
//  - semua user yang belum punya kode referral dibuatkan kode unik
//    (registrasi baru selalu mengisi kode; ini hanya untuk baris lama);
//  - akun ADMIN_EMAIL selalu ditandai is_admin = 1 (pengaman akun admin
//    Khalid yang sudah ada; registrasi BARU tidak lagi memberi admin dari
//    email — lihat api-core.js);
//  - akun admin tidak boleh berstatus banned — bila ada yang is_banned=1
//    (mis. ke-ban sebelum flag admin ada), ban-nya dicabut di sini;
//  - lowongan ADMIN selalu bergaji bahan mentah (aturan Tahap 2).
// Semua query berindeks / tabel kecil — tidak ada DDL, tidak ada lock
// panjang. Sengaja TIDAK di-gate versi: tes e2e §15 mengandalkan fixup
// cabut-ban admin ini jalan tiap boot (restart server).
async function runDataFixups() {
  const missing = await sql('SELECT id FROM users WHERE referral_code IS NULL');
  for (const u of missing) {
    const code = await generateReferralCode();
    await run('UPDATE users SET referral_code = ? WHERE id = ?', [code, u.id]);
  }
  await run('UPDATE users SET is_admin = 1 WHERE email = ?', [ADMIN_EMAIL]);
  await run("UPDATE users SET is_banned = 0, banned_reason = '', banned_at = 0 WHERE is_admin = 1 AND is_banned = 1");
  // Minuman Energi (v3.1.0, tiket #17): komoditas baru — seed hanya jalan
  // bila tabel commodities kosong, jadi DB lama dilengkapi di sini
  // (tiap boot, murah: satu SELECT + INSERT bila belum ada).
  const drink = await one("SELECT id FROM commodities WHERE name = 'Minuman Energi'");
  if (!drink) await run("INSERT INTO commodities (name, category, ref_usd, ref_gold) VALUES ('Minuman Energi', 'Perbekalan', 1.83, 0.10)");
  // Pakaian (v8.0.41, Lane 2 — sink Kapas Mentah): komoditas baru, DB
  // lama dilengkapi di sini tiap boot (pola Minuman Energi di atas).
  const pakaian = await one("SELECT id FROM commodities WHERE name = 'Pakaian'");
  if (!pakaian) await run("INSERT INTO commodities (name, category, ref_usd, ref_gold) VALUES ('Pakaian', 'Komponen', 9.00, 0.32)");
  // Lowongan ADMIN baru (perluasan 12 wilayah) juga masuk ke DB lama —
  // runDataFixups jalan tiap boot (jalur cepat), jadi tidak butuh migrasi.
  await ensureAdminJobs({ one, run });
  // Lowongan penegak hukum (v7.0.1) + bahan bakar (DB lama dilengkapi di
  // sini tiap boot — pola Minuman Energi di atas).
  await ensureLawJobs({ one, run, sql });
  for (const [name, cat, usd, gold] of [['Bensin', 'Perjalanan', 10000 / 18300, 0.02], ['Pertamax', 'Perjalanan', 18000 / 18300, 0.10], ['Avtur', 'Perjalanan', 23315 / 18300, 0.13]]) {
    const fuel = await one('SELECT id FROM commodities WHERE name = ?', [name]);
    if (!fuel) await run('INSERT INTO commodities (name, category, ref_usd, ref_gold) VALUES (?,?,?,?)', [name, cat, usd, gold]);
  }
  // Hotfix v7.0.26 (tiket Vincent): DB lama sudah terlanjur tersimpan
  // ref_usd 3.00/8.00 (angka Rupiah di kolom USD) — perbaiki ke nilai USD
  // yang benar (harga Rp ÷ 18300). Dijaga dengan nilai lama supaya hanya
  // baris bug yang diperbaiki; bila ref_usd sudah benar, tidak tersentuh
  // (idempotent, jalan tiap boot seperti fixup lain di fungsi ini).
  // Revisi harga 14:17 WIB 30 Nov 2026 (perintah pemilik): Bensin
  // Rp3 → Rp10.000 — target fixup Bensin menjadi 10000/18300. Baris
  // 3/18300 juga dipetakan (DB yang sempat menjalankan kode 25c4f2b
  // sebelum revisi harga — belum pernah live, tapi aman bila ada).
  await run('UPDATE commodities SET ref_usd = ? WHERE name = ? AND ref_usd = 3.00', [10000 / 18300, 'Bensin']);
  await run('UPDATE commodities SET ref_usd = ? WHERE name = ? AND ref_usd = ?', [10000 / 18300, 'Bensin', 3 / 18300]);
  await run('UPDATE commodities SET ref_usd = ? WHERE name = ? AND ref_usd = 8.00', [23315 / 18300, 'Avtur']);
  // Hotfix harga Avtur dunia nyata (perintah pemilik 14:40 WIB 30 Nov
  // 2026, v7.0.30): target fixup Avtur menjadi 23315/18300. Baris
  // 8/18300 juga dipetakan (DB yang sempat menjalankan kode v7.0.26
  // sebelum revisi harga — belum pernah live, tapi aman bila ada).
  // ref_gold 0.05 → 0.13 supaya acuan emas ikut harga baru.
  await run('UPDATE commodities SET ref_usd = ? WHERE name = ? AND ref_usd = ?', [23315 / 18300, 'Avtur', 8 / 18300]);
  await run('UPDATE commodities SET ref_gold = ? WHERE name = ? AND ref_gold = 0.05', [0.13, 'Avtur']);
  for (const j of ADMIN_JOBS) {
    await run(
      "UPDATE jobs SET salary_type = 'goods', resource = ?, pay_qty = ?, salary = ? WHERE is_admin = 1 AND title = ?",
      [j.resource, j.qty, j.salary, j.title]);
  }
  // Hotfix v5.7.17 — kunci brute-force login DICABUT (regresi 23:12 WIB,
  // perintah bos: tidak dipasang ulang, selamanya). Bersihkan sisa hitungan
  // gagal login ('login-fail:<email>') yang ditulis fitur itu di tabel
  // rate_limits, supaya pemain yang sempat terkunci bisa login lagi segera
  // setelah deploy. HANYA baris login-fail yang dihapus — kunci lain
  // (register:/admin-grant:/forgot) tidak disentuh; fitur itu tidak menulis
  // kolom/status lain (users tidak punya kolom kunci; is_banned tidak
  // pernah disentuh kunci). Idempotent + fail-open: gagal bersihkan tidak
  // boleh mematikan startup.
  try {
    const cnt = await one("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'login-fail:%'");
    const n = Number(cnt?.n || 0);
    if (n > 0) {
      await run("DELETE FROM rate_limits WHERE key LIKE 'login-fail:%'");
      console.log(`[hotfix-v5717] membersihkan ${n} baris kunci login-fail (brute-force dicabut)`);
    }
  } catch { /* abaikan — baris menganggur tidak memblokir login */ }
}

// Kolom yang menyimpan timestamp milidetik (Date.now()) — di Postgres harus
// BIGINT: INTEGER (int4) overflow pada nilai ~1,8 triliun (error 22003).
// Di SQLite BIGINT sama saja dengan INTEGER (64-bit), jadi satu skema untuk
// kedua dialek. Daftar ini juga dipakai migrasi untuk database yang sudah
// terlanjur dibuat dengan kolom INTEGER.
const TS_COLUMNS = ['created_at', 'expires_at', 'ends_at', 'opens_at', 'closes_at', 'joined_at', 'last_chat_at', 'last_cs_at', 'last_drink_at', 'premium_until'];

// Semua nama tabel di skema — dipakai membersihkan tipe komposit yatim.
const TABLE_NAMES = ['users', 'admin_actions', 'appeals', 'appeal_messages', 'citizens', 'regions', 'commodities', 'inventory', 'market_offers', 'market_tx', 'market_buy_orders', 'treasury_tx', 'market_flags', 'announcements', 'announcement_reads', 'fx_offers', 'fx_history', 'jobs', 'companies', 'company_stock', 'company_shares', 'share_holdings', 'share_orders', 'share_dividends', 'share_clicks', 'country', 'party_seats', 'party_mp_assignments', 'country_joins', 'country_join_votes', 'parties', 'party_members', 'laws', 'law_votes', 'budgets', 'budget_votes', 'impeachments', 'impeachment_votes', 'elections', 'election_candidates', 'election_votes', 'election_petitions', 'vote_ip_warnings', 'wars', 'war_attacks', 'war_support', 'country_alliances', 'war_motions', 'war_motion_votes', 'name_motions', 'name_motion_votes', 'military_units', 'newspapers', 'articles', 'article_reactions', 'article_views', 'article_comments', 'chat_messages', 'chat_reports', 'chat_read', 'chat_day_counts', 'chat_day_rewards', 'transfers', 'player_banks', 'bank_loans', 'deposits', 'account_inspections', 'credit_history', 'blocked', 'notifications', 'dms', 'cs_threads', 'cs_messages', 'achievements', 'convoys', 'organizations', 'org_members', 'org_pacts', 'support_tickets', 'password_resets', 'world', 'rate_limits', 'referral_pending', 'db_meta', 'mission_progress', 'mission_claims', 'chronicle_done', 'chronicle_claims', 'ad_tokens', 'ad_rewards', 'push_subscriptions', 'fix_queue', 'mod_requests', 'ambassador_clicks', 'ambassador_withdrawals', 'ambassador_applications', 'leaderboards', 'corruption_acts', 'law_requests', 'chat_room_counts', 'chat_mission_fines', 'ktp', 'account_ips', 'account_devices', 'duplicate_flags', 'duplicate_allowlist', 'admin_blocklist'];
// Kunci advisory lock Postgres untuk initDb (satu nilai tetap; hanya dipakai di sini).
const INITDB_LOCK_KEY = 2026112701;

// Versi skema database — penanda di tabel db_meta (key 'schema_version').
// INSIDEN 27 Nov 2026 (server hampir mati 16:16–16:21 WIB): initDb lama
// menjalankan SELURUH init (50 CREATE TABLE + ~25 ALTER + seed — ~100
// round-trip ke Neon) di bawah SATU advisory lock global, di SETIAP cold
// start serverless. Cold start antre 24 detik di balik lock (59×, total
// 1.444 detik), lalu timeout/500; migrasi CHECK di luar lock balapan antar
// instance dan memicu deadlock. Sejak versi ini, initDb di steady state
// hanya melakukan SATU query murah (baca penanda) tanpa lock dan tanpa DDL;
// migrasi penuh hanya jalan sekali saat penanda belum ada / versi lama
// (sekali per deploy). Bila menambah migrasi baru, NAIKKAN angka ini.
// Database lama (tanpa tabel db_meta) dianggap versi < angka ini dan
// dimigrasi penuh sekali — aman, karena semua migrasi idempotent.
// v7.0.79 (merge bank v2 + anti-ganda): 69 = 68 (bank v2: transfers.speed_fee/
// speed_tier, player_banks.fee_earned_idr/gold) + 67 (anti-ganda: account_ips,
// account_devices, duplicate_flags, duplicate_allowlist). Rantai migrasi
// initDb idempotent — DB live 67 ikut menjalankan migrasi bank v2 sekali.
// v7.0.84 (audit kegunaan): 70 = 69 + migrateNavyUnit (CHECK military_units
// mengizinkan 'navy' / Armada Laut) + hapus komoditas 'Bahan Bakar' dari
// COMMODITIES (seed hanya menambah yang belum ada — baris lama di DB live
// tetap ada tapi tanpa stok/sumber, tidak merugikan siapa pun).
// v8.0.5 (fix bug #101): 71 = 70 + citizens.last_drink_at (kolom jeda minum).
// v8.0.8 (katalog shop): 72 = 71 + shop_purchases (jejak pemenuhan top-up +
// guard sekali-beli boost).
// v8.0.11 (chat dulu sebelum main): 73 = 72 + citizens.chat_verified_at
// (penanda akun terdaftar — 0 = belum, epoch ms pesan global pertama).
// v8.0.12 (pemain lama juga wajib chat 1×): 74 = 73 + reset grandfathering
// (chat_verified_at = created_at → 0 — hanya kelompok backfill v8.0.11).
// v8.0.16 (bot defense bagian 2): 75 = 74 + admin_blocklist (IP /
// perangkat / email / domain email yang diblokir admin).
const SCHEMA_VERSION = 75;

// Baca penanda versi skema (null bila tabel/baris belum ada = DB lama/baru).
async function schemaVersion() {
  try {
    const row = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
    return row?.value ?? null;
  } catch {
    return null;
  }
}

// Hapus tipe komposit "yatim" peninggalan run pertama yang gagal: CREATE TABLE
// membuat tipe komposit bernama sama dengan tabelnya; bila tipe itu ada tapi
// tabelnya tidak, CREATE TABLE IF NOT EXISTS justru MELEWATI pembuatan tabel
// (dianggap sudah ada) sehingga tabelnya tidak pernah dibuat dan query
// berikutnya gagal "relation does not exist". Terjadi di Neon setelah run
// pertama membuat tipe "users" lalu gagal di seed (22003).
// Hanya jalan di Postgres (SQLite tidak punya pg_type).
async function cleanupOrphanTypes(t) {
  const types = await t.sql(`SELECT typname FROM pg_type WHERE typtype = 'c'`);
  const tables = await t.sql(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
  const tableSet = new Set(tables.map((r) => r.table_name));
  for (const row of types) {
    const name = row.typname;
    if (TABLE_NAMES.includes(name) && !tableSet.has(name)) {
      // Nama tipe berasal dari daftar tetap di atas (bukan input pengguna).
      await t.exec(`DROP TYPE "${name}"`);
    }
  }
}

// Migrasikan kolom timestamp yang masih INTEGER ke BIGINT (Postgres).
// Database yang dibuat sebelum perbaikan ini punya created_at dkk. bertipe
// INTEGER — seed dan semua tulis Date.now() akan gagal 22003 di sana.
// Idempotent: hanya kolom yang masih 'integer' yang diubah; setelah migrasi
// query tidak menemukan apa-apa. Kolom id (identity) tidak disentuh.
async function migrateTimestampsToBigint(t) {
  const inList = TS_COLUMNS.map((c) => `'${c}'`).join(',');
  const rows = await t.sql(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND data_type = 'integer'
     AND column_name IN (${inList})`);
  for (const r of rows) {
    // Nama tabel/kolom berasal dari information_schema, dikutip ganda agar aman.
    await t.exec(`ALTER TABLE "${r.table_name}" ALTER COLUMN "${r.column_name}" TYPE BIGINT`);
  }
}

// Migrasikan kolom users yang ditambahkan setelah deploy pertama
// (referral_code, is_banned, banned_reason, banned_at, avatar, token_version)
// untuk database yang sudah terlanjur dibuat dengan skema lama (Neon live +
// SQLite lama). Idempotent: kolom yang sudah ada tidak disentuh.
// HANYA DDL — perbaikan datanya (backfill kode referral, pengaman admin)
// jalan tiap boot lewat runDataFixups, bukan di sini.
async function migrateUserColumns(t) {
  if (isPg) {
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT UNIQUE');
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_banned INTEGER NOT NULL DEFAULT 0');
    await t.exec("ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_reason TEXT NOT NULL DEFAULT ''");
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at BIGINT NOT NULL DEFAULT 0');
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT');
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_sm TEXT');
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0');
  } else {
    const cols = await t.sql('PRAGMA table_info(users)');
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('referral_code')) await t.exec('ALTER TABLE users ADD COLUMN referral_code TEXT UNIQUE');
    if (!names.has('is_banned')) await t.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0');
    if (!names.has('banned_reason')) await t.exec("ALTER TABLE users ADD COLUMN banned_reason TEXT NOT NULL DEFAULT ''");
    if (!names.has('banned_at')) await t.exec('ALTER TABLE users ADD COLUMN banned_at BIGINT NOT NULL DEFAULT 0');
    if (!names.has('avatar')) await t.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
    if (!names.has('avatar_sm')) await t.exec('ALTER TABLE users ADD COLUMN avatar_sm TEXT');
    if (!names.has('token_version')) await t.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
  }
}

// Migrasikan kolom lowongan ADMIN (resource/pay_qty) untuk database lama.
// HANYA DDL — nilai gajinya disetel tiap boot lewat runDataFixups.
async function migrateAdminJobs(t) {
  if (isPg) {
    await t.exec("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS resource TEXT NOT NULL DEFAULT ''");
    await t.exec('ALTER TABLE jobs ADD COLUMN IF NOT EXISTS pay_qty INTEGER NOT NULL DEFAULT 0');
  } else {
    const cols = await t.sql('PRAGMA table_info(jobs)');
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('resource')) await t.exec("ALTER TABLE jobs ADD COLUMN resource TEXT NOT NULL DEFAULT ''");
    if (!names.has('pay_qty')) await t.exec('ALTER TABLE jobs ADD COLUMN pay_qty INTEGER NOT NULL DEFAULT 0');
  }
}

// Migrasikan kolom Tahap 4 untuk database yang sudah ada (Neon live +
// SQLite lama): country.treasury_usd (kas negara dalam USD — pajak pasar
// lokal) dan citizens.energy_updated_at (jam terakhir regen energi).
// Idempotent: kolom yang sudah ada tidak disentuh. Baris warga lama yang
// energy_updated_at-nya masih 0 diperlakukan sebagai "baru saja" saat regen
// (tidak ada windfall energi — lihat util.js applyEnergyRegen).
async function migrateTahap4Columns(t) {
  if (isPg) {
    await t.exec('ALTER TABLE country ADD COLUMN IF NOT EXISTS treasury_usd REAL NOT NULL DEFAULT 0');
    await t.exec('ALTER TABLE citizens ADD COLUMN IF NOT EXISTS energy_updated_at BIGINT NOT NULL DEFAULT 0');
  } else {
    const countryCols = await t.sql('PRAGMA table_info(country)');
    if (!countryCols.some((c) => c.name === 'treasury_usd')) {
      await t.exec('ALTER TABLE country ADD COLUMN treasury_usd REAL NOT NULL DEFAULT 0');
    }
    const citizenCols = await t.sql('PRAGMA table_info(citizens)');
    if (!citizenCols.some((c) => c.name === 'energy_updated_at')) {
      await t.exec('ALTER TABLE citizens ADD COLUMN energy_updated_at BIGINT NOT NULL DEFAULT 0');
    }
  }
}

// Migrasikan kolom mata uang daerah (v7.0.25) untuk database yang sudah
// ada: regions.currency_code / exchange_rate / city_index /
// currency_factors. Idempotent. Kode di-backfill deterministik dari nama
// wilayah (id menaik — yang lebih dulu mendapat kode dasar; lihat
// regionCurrencyCode di game.js). Kurs/indeks dibiarkan default sampai
// tick harian pertama menghitungnya dari keadaan kota.
// CATATAN: skema 55 juga diklaim cabang paralel lain (pajak-kendaraan,
// ktp — semuanya 54→55 dari master yang sama); transfer-bank sudah
// menomori ulang ke 56 saat merge v7.0.32; parent yang menyelesaikan
// benturan nomor skema saat merge cabang lain.
async function migrateRegionCurrencyColumns(t) {
  const cols = [
    ['currency_code', "TEXT NOT NULL DEFAULT ''"],
    ['exchange_rate', 'REAL NOT NULL DEFAULT 1'],
    ['city_index', 'REAL NOT NULL DEFAULT 100'],
    ['currency_factors', "TEXT NOT NULL DEFAULT '{}'"],
  ];
  if (isPg) {
    for (const [name, def] of cols) {
      await t.exec(`ALTER TABLE regions ADD COLUMN IF NOT EXISTS ${name} ${def}`);
    }
  } else {
    const regionCols = await t.sql('PRAGMA table_info(regions)');
    for (const [name, def] of cols) {
      if (!regionCols.some((c) => c.name === name)) {
        await t.exec(`ALTER TABLE regions ADD COLUMN ${name} ${def}`);
      }
    }
  }
  const rows = await t.sql('SELECT id, name, currency_code FROM regions ORDER BY id');
  const taken = new Set();
  for (const r of rows) {
    const code = regionCurrencyCode(r.name, taken);
    taken.add(code);
    if (r.currency_code !== code) {
      await t.run('UPDATE regions SET currency_code = ? WHERE id = ?', [code, r.id]);
    }
  }
}

// Migrasikan kolom Tahap 5 untuk database yang sudah ada (Neon live +
// SQLite lama): country.admin_pay_mult / travel_tickets / mobilization_until
// / budget_kind / budget_until / holiday_at, laws.kind / laws.value /
// laws.effect_applied. Idempotent: kolom yang sudah ada tidak disentuh.
async function migrateTahap5Columns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('country', 'admin_pay_mult', 'REAL NOT NULL DEFAULT 1');
  await addCol('country', 'travel_tickets', 'INTEGER NOT NULL DEFAULT 1');
  await addCol('country', 'mobilization_until', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('country', 'budget_kind', "TEXT NOT NULL DEFAULT ''");
  await addCol('country', 'budget_until', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('country', 'holiday_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('laws', 'kind', "TEXT NOT NULL DEFAULT 'general'");
  await addCol('laws', 'value', 'REAL');
  await addCol('laws', 'effect_applied', 'INTEGER NOT NULL DEFAULT 0');
  // BUG 2026-11-27: kolom citizens.region_id/home_region_id punya
  // DEFAULT 1 — semua INSERT yang lupa mengisi region diam-diam menaruh
  // pemain di Kepulauan Riau (region id 1). Sejak Tahap 5, registrasi
  // selalu mengisi region acak (lihat api-core.js); di sini default lama
  // dicabut dari database Postgres yang sudah ada agar jalur yang lupa
  // mengisi region gagal keras, bukan diam-diam ke region 1. SQLite
  // tidak bisa DROP DEFAULT lewat ALTER (butuh rebuild tabel) — di sana
  // CREATE TABLE baru sudah tanpa default, jadi tetap fail-closed untuk
  // database baru. pg-mem dilewati (tidak mengenal sintaks ini).
  if (isPg && process.env.PG_MEM_TEST !== '1') {
    await t.exec('ALTER TABLE citizens ALTER COLUMN region_id DROP DEFAULT');
    await t.exec('ALTER TABLE citizens ALTER COLUMN home_region_id DROP DEFAULT');
  }
}

// Migrasikan kolom jumlah pemain online (fitur "online sekarang") untuk
// database yang sudah ada (Neon live + SQLite lama): citizens.last_seen_at
// (jam terakhir warga memanggil /api/me, epoch ms). Idempotent: kolom yang
// sudah ada tidak disentuh. Pola sama seperti migrateTahap5Columns.
async function migrateOnlineColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'last_seen_at', 'BIGINT NOT NULL DEFAULT 0');
  // Indeks dibuat DI SINI (setelah ADD COLUMN), bukan di schema(): schema()
  // jalan SEBELUM migrasi, dan database lama (Neon v6) belum punya kolom
  // ini — indeks di schema() akan menggagalkan initDb dengan 42703.
  await t.exec('CREATE INDEX IF NOT EXISTS idx_citizens_last_seen ON citizens(last_seen_at)');
}

// Migrasikan kolom jeda latihan (cooldown) untuk database yang sudah ada
// (Neon live + SQLite lama): citizens.train_str_at / train_edu_at /
// train_eco_at (jam terakhir warga melatih atribut itu, epoch ms; 0 =
// belum pernah). Idempotent: kolom yang sudah ada tidak disentuh. Pola
// sama seperti migrateOnlineColumns.
async function migrateTrainCooldownColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'train_str_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'train_edu_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'train_eco_at', 'BIGINT NOT NULL DEFAULT 0');
}

// Migrasikan kolom perjalanan (27 Nov 2026) untuk database yang sudah
// ada (Neon live + SQLite lama): citizens.travel_to_region_id /
// travel_arrives_at / home_changed_at. Idempotent: kolom yang sudah ada
// tidak disentuh. Pola sama seperti migrateOnlineColumns.
async function migrateTravelColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'travel_to_region_id', 'INTEGER');
  await addCol('citizens', 'travel_arrives_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'home_changed_at', 'BIGINT NOT NULL DEFAULT 0');
}

// Migrasikan kolom perusahaan v2.4.0 (foto + bonus shift) untuk database
// lama. Idempotent: kolom yang sudah ada tidak disentuh.
async function migrateCompanyColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('companies', 'photo', 'TEXT');
  await addCol('companies', 'photo_sm', 'TEXT');
  await addCol('companies', 'bonus_credit', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('companies', 'bonus_given', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('companies', 'bonus_warned_at', 'BIGINT NOT NULL DEFAULT 0');
}

// Migrasikan kolom kredit skor v3.0.0 untuk database lama. Idempotent:
// kolom yang sudah ada tidak disentuh.
async function migrateCreditColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'credit_score', 'INTEGER NOT NULL DEFAULT 100');
  await addCol('citizens', 'credit_updated_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('chat_reports', 'verdict', "TEXT NOT NULL DEFAULT ''");
}

// INSIDEN 28 Nov 2026 — rollback inflasi XP (×160.000) + penghapusan
// migrateXpScale (v4.3.4).
// AKAR MASALAH: migrateXpScale (UPDATE citizens SET xp = xp * 20) dipanggil
// TANPA PENJAGA di rantai migrasi initDb — bukan sekali saat rescale v3.1.0
// (skema 14), melainkan di SETIAP kenaikan SCHEMA_VERSION (Tahap 6/7/8 =
// skema 15/16/17). Total ×20^4 = ×160.000. Bukti: Vrix 1.760.000 XP =
// 11 × 160.000 persis. Tombol "Pasokan Harian" (+40 XP via addXp) hanya
// PEMICU: loop level-up di addXp memproses XP terinflasi sekaligus.
// PERBAIKAN: pemanggilan migrateXpScale DIHAPUS dari rantai dan fungsinya
// dihapus — rescale sudah selesai bersejarah; pemain baru mulai dari xp 0.
// ROLLBACK (sekali, skema 18): untuk tiap warga, pool P = xp +
// Σ_{k=1}^{level-1} k×100. Level legit L0 = (level terendah dari notifikasi
// "Naik Level!" sejak awal inflasi) − 1; bila tidak ada notifikasi, L0 =
// level saat ini. XP legit X0 = floor((P − Σ_{k=1}^{L0-1} k×100) / 8000) —
// 8000 = 20^3, tiga perkalian BERLEBIH (satu perkalian pertama memang
// rescale v3.1.0). Residu R = (P − Σ) − X0×8000 adalah XP legit yang
// didapat setelah inflasi (< 8000); diproses lewat loop level-up normal
// dari (L0, X0). ATURAN AKHIR (perintah pemilik 28 Nov 2026 08:41 WIB):
// pemain yang terkena inflasi TIDAK dikembalikan ke level legit-nya —
// mereka berakhir di Level 10 (lantai): level akhir = max(level legit,
// 10), XP akhir = XP legit hasil inverse (bila tidak bisa dihitung
// bersih, 0). Pemain yang level legit-nya sudah >= 10 tetap di level
// legit-nya. Pemain yang TIDAK terinflasi (pool di atas L0 < 8000, atau
// state valid tanpa kaskade) TIDAK berubah dan TIDAK dinaikkan ke 10.
// IDEMPOTEN lewat penanda db_meta 'xp_rollback_2026_11_28' (jalan dua
// kali = hasil sama) + ringkasan JSON di penanda yang sama.
// Efek samping — HANYA yang terbukti palsu: payout referral TIDAK
// dibatalkan (pemain kini sah di level >= 10) — hanya DIHITUNG berapa
// payout yang terpicu oleh inflasi. Achievement level <= 10 kini sah
// dipertahankan; hanya level_20/35/50 yang diklaim palsu yang
// dikembalikan. Penghitung rekrutan tidak dikoreksi (rekrutan kini sah
// di level >= 10). Bila data seorang warga tidak cocok dengan model,
// warga itu DILEWATI (dicatat di log + ringkasan) — kecuali pool-nya
// jelas tidak masuk akal (terinflasi tapi tak bisa dihitung bersih),
// yang berakhir di (Lv10, 0 XP) sesuai perintah pemilik. Diekspor
// untuk tes.
// CATATAN KEJUJURAN: XP legit yang didapat DI ANTARA perkalian (03:54–
// 05:16 WIB 28 Nov) ikut terlipat dan tidak bisa dipulihkan persis —
// rollback membagi seluruh pool di atas L0 dengan 8000, jadi sebagian
// kecil XP itu hilang (atau muncul sebagai residu R). Batas atas
// selisihnya < 8000 XP per warga, dan hanya untuk warga yang aktif di
// jendela tengah malam itu.
const XP_ROLLBACK_KEY = 'xp_rollback_2026_11_28';
// Awal inflasi: deploy Tahap 6 (skema 15) ~03:54 WIB 28 Nov 2026 =
// 20:54 UTC 27 Nov 2026; diambil 20:30 UTC sebagai margin aman (level-up
// legit tepat sebelum itu yang ikut tertangkap tetap benar karena ambang
// levelnya masuk ke residu R dan dinaikkan lagi lewat loop level-up).
const XP_INFLATION_START_MS = Date.parse('2026-11-27T20:30:00Z');
const XP_INFLATION_DIVISOR = 8000; // 20^3 — tiga perkalian berlebih
// paid_day (UTC) paling awal yang bisa berisi payout referral palsu:
// kaskade pertama hanya mungkin setelah perkalian terakhir (~22:16 UTC
// 27 Nov 2026). Payout 'paid' sebelum tanggal ini pasti legit.
const XP_ROLLBACK_REFERRAL_SINCE = '2026-11-27';

export async function migrateXpRollback(t) {
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [XP_ROLLBACK_KEY]);
  if (done) {
    console.log('[migrasi xp-rollback] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const now = Date.now();
  // Σ_{k=1}^{level-1} k×100 — XP yang sudah "dibelanjakan" untuk mencapai level ini.
  const sumBelow = (level) => 100 * (Math.max(1, level) - 1) * Math.max(1, level) / 2;
  const summary = {
    citizensChecked: 0, citizensChanged: 0, citizensUnchanged: 0, flooredTo10: 0,
    changed: [], skipped: [],
    referralTriggeredByInflation: [], referralKept: 0, referralUnknown: [],
    achievementsReverted: [], achievementsUnrecoverable: [],
  };
  const notes = new Map(); // citizen_id -> [catatan koreksi untuk notifikasi]
  const note = (citizenId, text) => {
    if (!notes.has(citizenId)) notes.set(citizenId, []);
    notes.get(citizenId).push(text);
  };
  const legitLevel = new Map(); // citizen_id -> level legit (hasil inverse, sebelum lantai 10)
  const finalLevel = new Map(); // citizen_id -> level akhir (pasca-rollback, sesudah lantai 10)
  const userToCitizen = new Map(); // user_id -> { id, name, legitLevel, finalLevel }

  // ---- 1. Rollback level + XP tiap warga ----
  const citizens = await t.sql(
    'SELECT c.id, c.user_id, c.level, c.xp, c.gold, c.recruits, u.username AS name FROM citizens c LEFT JOIN users u ON u.id = c.user_id ORDER BY c.id');
  for (const c of citizens) {
    summary.citizensChecked++;
    const displayName = c.name || ('warga#' + c.id);
    const level = Number(c.level);
    const xp = Number(c.xp);
    const recordLevels = (legitLvl, finalLvl) => {
      legitLevel.set(c.id, legitLvl);
      finalLevel.set(c.id, finalLvl);
      userToCitizen.set(c.user_id, { id: c.id, name: displayName, legitLevel: legitLvl, finalLevel: finalLvl });
    };
    if (!Number.isFinite(level) || !Number.isFinite(xp) || level < 1 || xp < 0) {
      summary.skipped.push({ citizen: displayName, reason: 'level/xp tidak valid' });
      recordLevels(level >= 1 ? level : 1, level >= 1 ? level : 1);
      continue;
    }
    const notifs = await t.sql(
      "SELECT content FROM notifications WHERE citizen_id = ? AND title = 'Naik Level!' AND created_at >= ?",
      [c.id, XP_INFLATION_START_MS]);
    const levels = new Set();
    for (const n of notifs) {
      const m = /Level (\d+)/.exec(n.content || '');
      if (m) levels.add(Number(m[1]));
    }
    // Warga yang tidak pernah kaskade DAN statenya valid (xp < ambang
    // levelnya) TIDAK terinflasi: sisa XP terinflasi yang belum kaskade
    // selalu jauh di atas ambang (minimal 160.000 untuk XP pra-inflasi
    // >= 1), jadi state valid + tanpa notifikasi naik level di jendela
    // inflasi = aman dilewati. Ini juga melindungi pemain level tinggi
    // yang sah (xp mereka bisa >= 8000 — pembagi 8000 di bawah akan
    // salah memangkasnya bila penjaga ini tidak ada).
    if (levels.size === 0 && xp < level * 100) {
      recordLevels(level, level);
      summary.citizensUnchanged++;
      continue;
    }
    let L0 = levels.size ? Math.min(...levels) - 1 : level;
    if (L0 < 1) L0 = 1;
    if (L0 > level) {
      summary.skipped.push({ citizen: displayName, reason: 'level asli > level saat ini (data tidak cocok)' });
      recordLevels(level, level);
      continue;
    }
    const pool = xp + sumBelow(level);
    const above = pool - sumBelow(L0);
    if (above < 0) {
      summary.skipped.push({ citizen: displayName, reason: 'pool XP negatif (data tidak cocok)' });
      recordLevels(level, level);
      continue;
    }
    const X0 = Math.floor(above / XP_INFLATION_DIVISOR);
    const R = above - X0 * XP_INFLATION_DIVISOR;
    // Penjaga model: X0 yang wajar untuk sisa level. Bila jauh di atas
    // ambang (100×), pool-nya jelas terinflasi tapi tidak bisa dihitung
    // bersih — perintah pemilik: berakhir di (Lv10, 0 XP).
    if (X0 > 100 * Math.max(1, L0) * 100) {
      recordLevels(10, 10);
      await t.run('UPDATE citizens SET level = ?, xp = ? WHERE id = ?', [10, 0, c.id]);
      summary.citizensChanged++;
      summary.flooredTo10++;
      summary.changed.push({ citizen: displayName, before: `Lv${level} (${xp} XP)`, after: 'Lv10 (0 XP)' });
      note(c.id, `Level disesuaikan ke 10 dengan XP 0 — XP-mu terlipatganda oleh kesalahan sistem (×160.000) sampai tidak bisa dihitung bersih; sebagai pemulihan kamu dikembalikan ke Level 10. Progres aslimu (emas, barang, dan lainnya) tidak berubah.`);
      continue;
    }
    let lvl = L0;
    let rem = X0 + R;
    while (rem >= lvl * 100) { rem -= lvl * 100; lvl += 1; }
    // Level legit (lvl, rem) vs level saat ini: sama = TIDAK terinflasi.
    const inflated = !(lvl === level && rem === xp);
    // LANTAI 10 (perintah pemilik 28 Nov 2026 08:41 WIB): pemain yang
    // terkena inflasi berakhir di max(level legit, 10); XP = XP legit.
    let finalLvl = lvl;
    let finalRem = rem;
    if (inflated) {
      finalLvl = Math.max(lvl, 10);
      if (lvl < 10) summary.flooredTo10++;
    }
    recordLevels(lvl, finalLvl);
    if (!inflated) { summary.citizensUnchanged++; continue; }
    await t.run('UPDATE citizens SET level = ?, xp = ? WHERE id = ?', [finalLvl, finalRem, c.id]);
    summary.citizensChanged++;
    summary.changed.push({ citizen: displayName, before: `Lv${level} (${xp} XP)`, after: `Lv${finalLvl} (${finalRem} XP)` });
    if (lvl < 10) note(c.id, `Level disesuaikan dari ${level} ke 10 — ada kesalahan sistem yang melipatgandakan XP (×160.000) sejak update kemarin. Sebagai pemulihan, semua pemain yang terkena dikembalikan ke Level 10 (bukan ke level awal). Progres aslimu (emas, barang, dan lainnya) tidak berubah.`);
    else note(c.id, `Level dikembalikan dari ${level} ke ${finalLvl} — ada kesalahan sistem yang melipatgandakan XP (×160.000) sejak update kemarin; progres aslimu (emas, barang, dan lainnya) tidak berubah.`);
  }

  // ---- 2. Payout referral yang terpicu selama inflasi (HANYA DILAPORKAN) ----
  // ATURAN BARU (perintah pemilik 28 Nov 2026 08:41 WIB): payout TIDAK
  // dibatalkan — pemain yang terkena inflasi kini sah berada di level
  // >= 10 (>= 3), jadi bonus referral tetap milik mereka. Di sini hanya
  // DIHITUNG berapa payout yang terpicu oleh inflasi (pendaftar belum
  // benar-benar mencapai Level 3 saat payout cair — level legit < 3).
  const paidRows = await t.sql(
    "SELECT id, referrer_id, newcomer_id FROM referral_pending WHERE status = 'paid' AND paid_day >= ? ORDER BY id",
    [XP_ROLLBACK_REFERRAL_SINCE]);
  for (const row of paidRows) {
    const newcomer = userToCitizen.get(row.newcomer_id);
    if (!newcomer) {
      summary.referralUnknown.push({ newcomerUserId: row.newcomer_id, reason: 'warga pendaftar tidak ditemukan' });
      continue;
    }
    if (newcomer.legitLevel >= 3) { summary.referralKept++; continue; }
    const refCitizen = userToCitizen.get(row.referrer_id);
    summary.referralTriggeredByInflation.push({ referrer: refCitizen?.name || ('user#' + row.referrer_id), newcomer: newcomer.name });
  }

  // ---- 3. Klaim achievement palsu (hanya level > 10) ----
  // ATURAN BARU: achievement level <= 10 kini sah (pemain yang terkena
  // inflasi berakhir di Level 10) — hanya level_20/35/50 yang diklaim
  // palsu yang dikembalikan. recruit_/attack_/law_/buy_ tidak kena
  // inflasi XP — tidak pernah disentuh (penghitung rekrutan tidak lagi
  // dikoreksi: rekrutan kini sah berada di level >= 10).
  const claimed = await t.sql('SELECT citizen_id, akey FROM achievements WHERE claimed = 1');
  for (const row of claimed) {
    const a = ACHIEVEMENTS.find((x) => x.key === row.akey);
    if (!a || !a.key.startsWith('level_')) continue;
    const falseClaim = (finalLevel.get(row.citizen_id) ?? 99) < a.target;
    if (!falseClaim) continue;
    const c = await t.one('SELECT c.id, c.gold, u.username AS name FROM citizens c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?', [row.citizen_id]);
    const displayName = c?.name || ('warga#' + row.citizen_id);
    const goldOk = !!c && Number(c.gold) >= a.reward;
    await t.run('DELETE FROM achievements WHERE citizen_id = ? AND akey = ?', [row.citizen_id, row.akey]);
    if (goldOk) {
      await t.run('UPDATE citizens SET gold = ? WHERE id = ?', [Number(c.gold) - a.reward, c.id]);
      summary.achievementsReverted.push({ citizen: displayName, akey: row.akey, reward: a.reward });
    } else {
      summary.achievementsReverted.push({ citizen: displayName, akey: row.akey, reward: a.reward, goldUnrecovered: true });
      summary.achievementsUnrecoverable.push({ citizen: displayName, akey: row.akey, reward: a.reward, reason: 'saldo emas kurang — hadiah tidak bisa ditarik' });
    }
    note(row.citizen_id, `Pencapaian "${a.label}" dibatalkan — syaratnya terpenuhi karena bug XP. Hadiah ${a.reward} emas ditarik${goldOk ? '' : ' (tidak bisa ditarik penuh karena saldo kurang)'}; kamu bisa mengklaimnya lagi saat benar-benar mencapainya.`);
  }

  // ---- 4. Beri tahu warga yang dikoreksi (satu notifikasi per warga) ----
  for (const [citizenId, texts] of notes) {
    await t.run(
      'INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
      [citizenId, 'SISTEM', 'Koreksi Level & Hadiah (Bug XP)', texts.join(' '), now]);
  }

  // ---- 5. Penanda idempotensi + ringkasan (JSON, tanpa email/ID pemain) ----
  const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [XP_ROLLBACK_KEY]);
  if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [JSON.stringify(summary), XP_ROLLBACK_KEY]);
  else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [XP_ROLLBACK_KEY, JSON.stringify(summary)]);

  console.log(`[migrasi xp-rollback] warga dicek=${summary.citizensChecked} diubah=${summary.citizensChanged} tidak-berubah=${summary.citizensUnchanged} dilewati=${summary.skipped.length} berakhir-di-Lv10=${summary.flooredTo10} | referral terpicu-inflasi=${summary.referralTriggeredByInflation.length} dipertahankan=${summary.referralKept} tak-dikenal=${summary.referralUnknown.length} | achievement dikembalikan=${summary.achievementsReverted.length} tak-bisa-ditarik=${summary.achievementsUnrecoverable.length}`);
  for (const ex of summary.changed.slice(0, 5)) console.log(`[migrasi xp-rollback] contoh: ${ex.citizen}: ${ex.before} -> ${ex.after}`);
  for (const s of summary.skipped) console.log(`[migrasi xp-rollback] dilewati: ${s.citizen} (${s.reason})`);
  for (const u of summary.referralUnknown) console.log(`[migrasi xp-rollback] referral tak-dikenal: ${JSON.stringify(u)}`);
  for (const u of summary.achievementsUnrecoverable) console.log(`[migrasi xp-rollback] achievement tak-bisa-ditarik: ${JSON.stringify(u)}`);
  return summary;
}

// Tahap 6 (v4.0.0): militer + kepemilikan wilayah + reputasi dagang.
//  - tabel military_units dibuat di schema() (CREATE TABLE IF NOT EXISTS —
//    no-op di DB lama karena schema() jalan sebelum migrasi);
//  - regions.controller / controller_id: wilayah yang sudah punya negara
//    di-backfill 'negara' + id negaranya; yang merdeka tetap 'bebas'.
//  - citizens.trades_completed: mulai 0 untuk semua warga (riwayat
//    transaksi lama tidak dihitung ulang — reputasi dihitung dari transaksi
//    yang terjadi setelah v4.0.0).
async function migrateStage6Columns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('regions', 'controller', "TEXT NOT NULL DEFAULT 'bebas'");
  await addCol('regions', 'controller_id', 'INTEGER');
  await addCol('citizens', 'trades_completed', 'INTEGER NOT NULL DEFAULT 0');
  await t.run("UPDATE regions SET controller = 'negara', controller_id = country_id WHERE country_id IS NOT NULL AND (controller = 'bebas' OR controller IS NULL)");
}

// Tahap 7 (v4.1.0): misi harian + kronik pindah dari JSON TEXT ke tabel
// relasional (mission_progress / mission_claims / chronicle_done /
// chronicle_claims — dibuat di schema() di atas, no-op di DB lama).
// Backfill dari JSON lama, lalu kolom lama dihapus:
//  - missions: hanya 'chat' + 'last_chat_counted' yang dipindah — kunci
//    'energy'/'bread' TIDAK dipindah karena tidak pernah dibaca (progres
//    energi/roti dibaca dari kolom citizens energy_spent_today/bread_today);
//    'claimed' (array) dipindah ke mission_claims.
//  - chronicle_done / chronicle_claimed: tiap elemen array jadi satu baris.
// Idempotent: INSERT ... ON CONFLICT DO NOTHING (pg) / INSERT OR IGNORE
// (SQLite) + DROP COLUMN IF EXISTS — migrasi yang gagal di tengah jalan
// bisa diulang tanpa menduplikasi baris. Database BARU (v16) tidak pernah
// punya kolom JSON itu (schema() sudah tidak membuatnya) — backfill
// dilewati bila kolom 'missions' sudah tidak ada.
async function migrateStage7Columns(t) {
  const hasCol = async (col) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.columns WHERE table_name = ? AND column_name = ?', ['citizens', col]);
      return !!r;
    }
    const cols = await t.sql('PRAGMA table_info(citizens)');
    return cols.some((c) => c.name === col);
  };
  if (!(await hasCol('missions'))) return;
  const insProgress = isPg
    ? 'INSERT INTO mission_progress (citizen_id, mkey, value) VALUES (?,?,?) ON CONFLICT DO NOTHING'
    : 'INSERT OR IGNORE INTO mission_progress (citizen_id, mkey, value) VALUES (?,?,?)';
  const insClaim = isPg
    ? 'INSERT INTO mission_claims (citizen_id, mkey, claimed_at) VALUES (?,?,?) ON CONFLICT DO NOTHING'
    : 'INSERT OR IGNORE INTO mission_claims (citizen_id, mkey, claimed_at) VALUES (?,?,?)';
  const insDone = isPg
    ? 'INSERT INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?) ON CONFLICT DO NOTHING'
    : 'INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)';
  const insClaimCh = isPg
    ? 'INSERT INTO chronicle_claims (citizen_id, chapter, claimed_at) VALUES (?,?,?) ON CONFLICT DO NOTHING'
    : 'INSERT OR IGNORE INTO chronicle_claims (citizen_id, chapter, claimed_at) VALUES (?,?,?)';
  const rows = await t.sql('SELECT id, missions, chronicle_done, chronicle_claimed FROM citizens');
  const parseJson = (s, fallback) => { try { return JSON.parse(s || ''); } catch { return fallback; } };
  for (const row of rows) {
    const m = parseJson(row.missions, {});
    if (Number(m.chat) > 0) await t.run(insProgress, [row.id, 'chat', Math.floor(Number(m.chat))]);
    if (Number(m.last_chat_counted) > 0) await t.run(insProgress, [row.id, 'last_chat_counted', Math.floor(Number(m.last_chat_counted))]);
    for (const k of (Array.isArray(m.claimed) ? m.claimed : [])) await t.run(insClaim, [row.id, String(k), Date.now()]);
    const done = parseJson(row.chronicle_done, []);
    for (const k of (Array.isArray(done) ? done : [])) await t.run(insDone, [row.id, String(k), Date.now()]);
    const claimedCh = parseJson(row.chronicle_claimed, []);
    for (const ch of (Array.isArray(claimedCh) ? claimedCh : [])) await t.run(insClaimCh, [row.id, Number(ch), Date.now()]);
  }
  const dropCol = async (col) => {
    if (isPg) await t.exec(`ALTER TABLE citizens DROP COLUMN IF EXISTS ${col}`);
    else if (await hasCol(col)) await t.exec(`ALTER TABLE citizens DROP COLUMN ${col}`);
  };
  await dropCol('missions');
  await dropCol('chronicle_done');
  await dropCol('chronicle_claimed');
}

// Tahap 8 (v4.2.0): perbaiki race ensureElections + siapkan dedupe views.
// 1) Pemilu ganda: dulu ensureElections SELECT lalu INSERT — dua panggilan
//    bersamaan (cold start serverless ganda, ensureReady + tick) bisa
//    sama-sama melihat "belum ada" lalu sama-sama INSERT. Pengaman di level
//    database: indeks unik parsial — hanya SATU pemilu 'scheduled'/'open'
//    per (negara, tipe). Pemilu 'closed' tidak dihitung, jadi pemilu
//    berikutnya tetap bisa dijadwalkan setelah yang lama ditutup.
//    Migrasi membersihkan dulu duplikat yang sudah telanjur ada (simpan
//    id terkecil per negara+tipe, hanya baris bernegara — pemilu arsip
//    country_id NULL tidak saling berkonflik di indeks unik) lalu membuat
//    indeksnya. Idempotent: DELETE memakai NOT IN + CREATE INDEX IF NOT
//    EXISTS — migrasi yang gagal di tengah bisa diulang.
// 2) Tabel article_views dibuat schema() di atas (CREATE TABLE IF NOT
//    EXISTS jalan sebelum migrasi ini) — tidak perlu dibuat ulang di sini.
async function migrateStage8Columns(t) {
  // Dedup tanpa subquery NOT IN (parser pg-mem tidak bisa mem-parse
  // `DELETE ... id NOT IN (SELECT MIN(id) ... GROUP BY ...)` — pg-test
  // crash "Ambiguous SQL syntax"): ambil id terkecil per grup dulu,
  // lalu hapus sisanya satu per satu lewat id eksplisit. Sama hasilnya,
  // jalan di SQLite + Postgres + pg-mem.
  const keepers = await t.sql(`SELECT MIN(id) AS id FROM elections WHERE country_id IS NOT NULL AND status IN ('scheduled','open') GROUP BY country_id, type`);
  const keepIds = new Set(keepers.map((r) => Number(r.id)));
  const actives = await t.sql(`SELECT id FROM elections WHERE country_id IS NOT NULL AND status IN ('scheduled','open')`);
  for (const row of actives) {
    if (!keepIds.has(Number(row.id))) await t.run('DELETE FROM elections WHERE id = ?', [row.id]);
  }
  await t.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_elections_one_active ON elections(country_id, type) WHERE status IN ('scheduled','open')`);
}

// Migrasikan kolom kerja otomatis Premium 24 jam (v4.5.0) untuk database
// yang sudah ada: citizens.auto_work_until / auto_work_started_at /
// auto_work_shifts / auto_work_paused / auto_work_last_at. Idempotent:
// kolom yang sudah ada tidak disentuh. Pola sama seperti
// migrateOnlineColumns.
async function migrateAutoWorkColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'auto_work_until', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'auto_work_started_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'auto_work_shifts', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'auto_work_paused', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'auto_work_last_at', 'BIGINT NOT NULL DEFAULT 0');
}

// Migrasikan kolom link share harian (v4.6.0) untuk database yang sudah
// ada: citizens.share_code. Idempotent — kolom yang sudah ada tidak
// disentuh. (Tabel share_clicks dibuat lewat schema() di atas.)
// Indeks unik dibuat DI SINI (setelah ADD COLUMN), BUKAN di schema():
// schema() jalan SEBELUM migrasi, dan database lama belum punya kolom ini
// — indeks di schema() menggagalkan initDb (Postgres 42703, insiden
// 28 Nov 2026: v4.6.0 crash-loop di live) sehingga server tidak pernah
// nyala. Pola yang sama seperti migrateOnlineColumns / migrateWorldRedesign.
async function migrateShareColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'share_code', 'TEXT');
  await t.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_share_code ON citizens(share_code) WHERE share_code IS NOT NULL');
}

// Tutorial overlay (v5.2.0): kolom penanda tutorial awal di citizens.
// DB baru sudah punya kolomnya di schema(); migrasi ini menambahkannya ke
// DB lama + menandai SEMUA warga yang sudah ada sebagai selesai (backfill
// tutorial_done = 1) — jadi pemain LAMA tidak pernah melihat overlay;
// hanya warga yang mendaftar SETELAH migrasi (default 0) yang melihatnya.
// Backfill dijaga penanda db_meta (sekali saja): migrasi yang diulang
// paksa (mis. reset versi di tes) TIDAK menandai warga baru sebagai selesai.
const TUTORIAL_BACKFILL_KEY = 'tutorial_backfill_2026_11_28';
async function migrateTutorialColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'tutorial_done', 'INTEGER NOT NULL DEFAULT 0');
  const marked = await t.one('SELECT value FROM db_meta WHERE key = ?', [TUTORIAL_BACKFILL_KEY]);
  if (marked) {
    console.log('[migrasi tutorial] backfill sudah pernah jalan — dilewati.');
    return;
  }
  // Backfill: warga lama = sudah selesai (tidak melihat overlay).
  await t.run('UPDATE citizens SET tutorial_done = 1 WHERE tutorial_done = 0');
  const done = await t.one('SELECT COUNT(*) AS n FROM citizens WHERE tutorial_done = 1');
  const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [TUTORIAL_BACKFILL_KEY]);
  if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [String(Number(done?.n || 0)), TUTORIAL_BACKFILL_KEY]);
  else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [TUTORIAL_BACKFILL_KEY, String(Number(done?.n || 0))]);
  console.log(`[migrasi tutorial] warga lama ditandai selesai: ${Number(done?.n || 0)}`);
}

// Banner iklan AdSense (v5.3.0): kolom kind di ad_tokens + ad_rewards
// untuk membedakan token/grant video vs banner. Token banner yang dipakai
// di endpoint video (atau sebaliknya) DITOLAK oleh handler — tanpa kind,
// token banner (yang lebih mudah didapat: cukup lihat banner 10 detik)
// bisa ditukar +30 emas video. Default 'video' supaya token/grant lama
// tetap sah. Idempotent (ADD COLUMN IF NOT EXISTS / cek PRAGMA).
async function migrateBannerAdKind(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('ad_tokens', 'kind', "TEXT NOT NULL DEFAULT 'video'");
  await addCol('ad_rewards', 'kind', "TEXT NOT NULL DEFAULT 'video'");
}

// Conversion tracking Google Ads (v5.3.0): kolom first_shift_done di
// citizens — 0 = belum pernah shift (warga lama ikut 0: shift pertama
// mereka SETELAH migrasi tetap memicu event 'mulai_bermain' sekali,
// itu perilaku yang benar). Idempotent (ADD COLUMN IF NOT EXISTS /
// cek PRAGMA). Tidak ada backfill: default 0 sudah benar untuk semua.
async function migrateFirstShiftColumn(t) {
  if (isPg) {
    await t.exec('ALTER TABLE citizens ADD COLUMN IF NOT EXISTS first_shift_done INTEGER NOT NULL DEFAULT 0');
  } else {
    const cols = await t.sql('PRAGMA table_info(citizens)');
    if (!cols.some((c) => c.name === 'first_shift_done')) await t.exec('ALTER TABLE citizens ADD COLUMN first_shift_done INTEGER NOT NULL DEFAULT 0');
  }
}

// Streak klaim harian (v6.0.4, Squad D): kolom citizens.claim_streak —
// skema 37. SATU-SATUNYA migrasi squad ini (didaftarkan di initDb
// setelah migrateV6Friends). Pola sama seperti migrateFirstShiftColumn
// di atas.
async function migrateV6DailyColumns(t) {
  if (isPg) {
    await t.exec('ALTER TABLE citizens ADD COLUMN IF NOT EXISTS claim_streak INTEGER NOT NULL DEFAULT 0');
  } else {
    const cols = await t.sql('PRAGMA table_info(citizens)');
    if (!cols.some((c) => c.name === 'claim_streak')) await t.exec('ALTER TABLE citizens ADD COLUMN claim_streak INTEGER NOT NULL DEFAULT 0');
  }
}

// Lupa Password (v5.5.0): kolom pw_reset_required di users — 1 = akun ini
// masuk lewat persetujuan reset dan WAJIB mengatur password baru sebelum
// bisa main (dipaksa client ke halaman #/reset-password; endpoint
// POST /api/auth/reset-password menolak bila flag ini 0). Default 0
// sudah benar untuk semua akun lama. Tabel password_resets dibuat di
// schema() (CREATE TABLE IF NOT EXISTS — pola yang sama seperti chat_read
// v5.4.0; migrasi CREATE TABLE terpisah dilarang karena pg-mem crash).
// Idempotent (ADD COLUMN IF NOT EXISTS / cek PRAGMA). Tanpa backfill.
async function migratePasswordResetColumns(t) {
  if (isPg) {
    await t.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS pw_reset_required INTEGER NOT NULL DEFAULT 0');
  } else {
    const cols = await t.sql('PRAGMA table_info(users)');
    if (!cols.some((c) => c.name === 'pw_reset_required')) await t.exec('ALTER TABLE users ADD COLUMN pw_reset_required INTEGER NOT NULL DEFAULT 0');
  }
}

// Perang antar-negara + pendudukan + nama negara + parlemen 28 Nov (v5.7.0).
//  - regions.occupied_by / occupied_from: penanda wilayah DIJAJAH.
//  - wars.kind / attacker_country_id / defender_country_id: jenis perang.
//  - country.name boleh NULL (hanya Postgres yang butuh ALTER — SQLite
//    memakai skema baru dari schema(); DB SQLite lama yang masih NOT NULL
//    dilewati reset namanya supaya initDb tidak crash — tidak ada DB
//    SQLite persisten di jalur produksi).
//  - db_meta parliament_opens_at: 2 Des 2026 -> 28 Nov 2026 20:00 WIB,
//    hanya bila nilainya masih default lama (nilai yang diubah admin
//    manual tidak ditimpa).
//  - Reset nama semua negara jadi NULL saat v5.7.0 deploy 28 Nov 2026
//    (ditetapkan parlemen lewat mosi) — reset satu-kali itu SUDAH terjadi;
//    baris UPDATE-nya DIHAPUS di v7.0.48 (bug #81) karena tidak di-gate
//    dan ikut jalan di tiap migrasi ulang (naik skema), sehingga menghapus
//    semua nama negara yang sudah ditetapkan.
// Idempotent: ADD COLUMN IF NOT EXISTS / cek PRAGMA; UPDATE reset hanya
// mengubah baris yang namanya masih terisi.
async function migrateV570Columns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('regions', 'occupied_by', 'INTEGER');
  await addCol('regions', 'occupied_from', 'INTEGER');
  await addCol('wars', 'kind', "TEXT NOT NULL DEFAULT 'rebellion'");
  await addCol('wars', 'attacker_country_id', 'INTEGER');
  await addCol('wars', 'defender_country_id', 'INTEGER');
  // Pemilu parlemen — vote partai (v5.7.0, Tugas 6): kolom party_id di
  // election_votes + candidate_id boleh NULL (suara partai tidak punya
  // kandidat). Pola yang sama seperti country.name di atas (hanya
  // Postgres yang butuh ALTER; DB SQLite lama tidak ada di produksi).
  await addCol('election_votes', 'party_id', 'INTEGER');
  if (isPg) {
    const col = await t.one(`SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'election_votes' AND column_name = 'candidate_id'`);
    if (col?.is_nullable === 'NO') await t.exec('ALTER TABLE election_votes ALTER COLUMN candidate_id DROP NOT NULL');
  }
  // country.name -> boleh NULL.
  if (isPg) {
    const col = await t.one(`SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'country' AND column_name = 'name'`);
    if (col?.is_nullable === 'NO') await t.exec('ALTER TABLE country ALTER COLUMN name DROP NOT NULL');
  }
  // (v7.0.48, bug #81) DULU di sini ada reset satu-kali v5.7.0:
  //   UPDATE country SET name = NULL WHERE name IS NOT NULL
  // Reset itu sudah terjadi saat v5.7.0 deploy 28 Nov 2026 — tapi barisnya
  // TIDAK di-gate, jadi tiap deploy yang menaikkan SCHEMA_VERSION
  // menjalankan ulang migrateV570Columns dan MENGHAPUS semua nama negara
  // yang sudah ditetapkan (presiden/pendiri/mosi): profil kembali
  // "Belum Dinamai" padahal notifikasi penamaan sudah terkirim (kasus
  // Vincent: KERAJAAN MALAKA hilang setelah deploy v7.0.46, skema 59->60).
  // Reset DIHAPUS: nama negara yang sudah ditetapkan TIDAK PERNAH dihapus
  // migrasi. Nama yang sudah terhapus sebelum perbaikan ini tidak bisa
  // dipulihkan otomatis (tidak ada riwayat nama) — presiden/pendiri bisa
  // menetapkan ulang langsung bila parlemen belum pernah duduk, atau
  // lewat mosi parlemen.
  await t.run("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at' AND value = ?",
    [String(Date.parse('2026-11-28T20:00:00+07:00')), String(Date.parse('2026-12-02T00:00:00+07:00'))]);
}

// Migrasi v5.7.1 (skema 30 → 31) — "Clueless": (1) chat_messages.party_id
// untuk kartu ajakan partai di obrolan (nama partai + tombol gabung);
// (2) citizens.total_goods_usd — nilai setara Rupiah dari upah bahan
// (shift ADMIN + bagi hasil) yang TIDAK masuk total_salary, supaya profil
// tidak lagi menampilkan "Total gaji Rp0" yang menyesatkan untuk pemain
// yang selama ini bekerja di lowongan ADMIN. Nilai lama tidak bisa
// di-backfill (tidak ada riwayat shift) — terakumulasi mulai v5.7.1.
async function migrateV571Columns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('chat_messages', 'party_id', 'INTEGER');
  await addCol('citizens', 'total_goods_usd', 'REAL NOT NULL DEFAULT 0');
}

// Notifikasi push (v6.0.20, skema 41 → 42): tabel push_subscriptions sudah dibuat
// oleh schema() (CREATE TABLE IF NOT EXISTS jalan juga untuk DB lama);
// migrasi ini hanya menambah kolom cooldown + indeksnya.
async function migrateV579PushColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'last_offline_notif_at', 'BIGINT NOT NULL DEFAULT 0');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_push_subs_citizen ON push_subscriptions(citizen_id)');
}

// v6.0.24 (skema 43 → 44) — Tingkat perusahaan & stok bertingkat.
// CATATAN RENUMBER (merge): skema 43 sudah dipakai fix-queue (v6.0.23),
// jadi migrasi ini naik ke 44. Perusahaan lama → tingkat 1; stok lama →
// tingkat 1; tidak ada barang/perusahaan yang hilang.
async function migrateMaterialTiers(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('companies', 'level', 'INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 5)');
  // company_stock: tambah tier + UNIQUE(company_id, commodity_id, tier)
  // menggantikan UNIQUE(company_id, commodity_id).
  if (isPg) {
    await t.exec('ALTER TABLE company_stock ADD COLUMN IF NOT EXISTS tier INTEGER NOT NULL DEFAULT 1 CHECK (tier >= 1 AND tier <= 5)');
    // pg-mem (PG_MEM_TEST=1, hanya untuk pg-test) tidak mengenal
    // pg_constraint/::regclass; lagipula DB pg-mem selalu baru sehingga
    // DDL di atas sudah membuat UNIQUE yang benar — lewati swap
    // constraint di sana (pola yang sama seperti migrateChecks).
    if (process.env.PG_MEM_TEST !== '1') {
      // Hapus UNIQUE lama — namanya dicari lewat pg_constraint supaya
      // tidak bergantung pada penamaan default Postgres.
      const olds = await t.sql(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conrelid = 'company_stock'::regclass AND contype = 'u'`);
      for (const row of olds) {
        if (/UNIQUE \(company_id, commodity_id\)/.test(row.def || '')) {
          await t.exec(`ALTER TABLE company_stock DROP CONSTRAINT "${row.conname}"`);
        }
      }
      // Tambah UNIQUE baru HANYA bila belum ada — perintah ADD CONSTRAINT
      // yang gagal (duplikat) akan membatalkan SELURUH transaksi Postgres
      // meski try/catch JS menangkapnya, jadi JANGAN mengandalkan
      // try/catch di sini (pelajaran pg-verify [3] v6.0.24).
      if (!olds.some((row) => /UNIQUE \(company_id, commodity_id, tier\)/.test(row.def || ''))) {
        await t.exec('ALTER TABLE company_stock ADD CONSTRAINT company_stock_company_commodity_tier_key UNIQUE (company_id, commodity_id, tier)');
      }
    }
  } else {
    const cols = await t.sql('PRAGMA table_info(company_stock)');
    if (!cols.some((c) => c.name === 'tier')) {
      // SQLite tidak bisa mengubah UNIQUE — buat ulang tabel (data
      // dipertahankan; stok lama jadi tingkat 1).
      await t.exec('ALTER TABLE company_stock RENAME TO company_stock_old');
      await t.exec(`CREATE TABLE company_stock (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        commodity_id INTEGER NOT NULL REFERENCES commodities(id),
        qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
        tier INTEGER NOT NULL DEFAULT 1 CHECK (tier >= 1 AND tier <= 5),
        UNIQUE(company_id, commodity_id, tier)
      )`);
      await t.exec('INSERT INTO company_stock (id, company_id, commodity_id, qty, tier) SELECT id, company_id, commodity_id, qty, 1 FROM company_stock_old');
      await t.exec('DROP TABLE company_stock_old');
    }
  }
}

// v5.7.3 (skema 31 → 32) — Backfill tugas Kronik 'level5' ("Capai Level 5",
// Babak III) untuk warga yang SUDAH level >= 5 sebelum perbaikan.
// AKAR MASALAH (laporan Vincent, Discord #bugs 28 Nov 2026): 'level5'
// yatim — tidak ada satu pun panggilan chronicleDone(..., 'level5') di
// repo, jadi Babak III stuck 3/4 untuk semua pemain level 5+ (Vincent
// level 11). Perbaikan jalur hidupnya ada di addXp (src/api-core.js:
// tandai saat pertama kali melewati level 5); migrasi ini menutup warga
// lama — termasuk Vincent — supaya mereka bisa klaim Babak III (+25 emas)
// lewat tombol klaim normal (TANPA hadiah manual dari admin).
// IDEMPOTEN lewat penanda db_meta 'chronicle_level5_backfill_2026_11_28'
// + ringkasan JSON di penanda yang sama (pola migrateWageRollback), dan
// cek per-baris (SELECT 1 ... sebelum INSERT) sebagai pengaman kedua bila
// penanda hilang.
// Warga level < 5 tidak disentuh; warga yang sudah punya penanda 'level5'
// (mis. naik level setelah perbaikan) tidak didobel.
const CHRONICLE_LEVEL5_BACKFILL_KEY = 'chronicle_level5_backfill_2026_11_28';

export async function migrateV576ChronicleLevel5(t) {
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [CHRONICLE_LEVEL5_BACKFILL_KEY]);
  if (done) {
    console.log('[migrasi chronicle-level5] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const now = Date.now();
  const rows = await t.sql(
    `SELECT c.id, c.level, u.username AS name FROM citizens c
     LEFT JOIN users u ON u.id = c.user_id WHERE c.level >= 5 ORDER BY c.id`);
  const summary = {
    citizensChecked: rows.length, citizensBackfilled: 0,
    citizensAlreadyDone: 0, citizensBelowLevel: 0, backfilled: [],
  };
  const below = await t.one('SELECT COUNT(*) AS n FROM citizens WHERE level < 5');
  summary.citizensBelowLevel = Number(below?.n || 0);
  for (const row of rows) {
    const ex = await t.one('SELECT 1 AS x FROM chronicle_done WHERE citizen_id = ? AND ckey = ?', [row.id, 'level5']);
    if (ex) { summary.citizensAlreadyDone++; continue; }
    await t.run('INSERT INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)', [row.id, 'level5', now]);
    summary.citizensBackfilled++;
    summary.backfilled.push({ citizen: row.name || ('warga#' + row.id), level: row.level });
  }
  const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [CHRONICLE_LEVEL5_BACKFILL_KEY]);
  if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [JSON.stringify(summary), CHRONICLE_LEVEL5_BACKFILL_KEY]);
  else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [CHRONICLE_LEVEL5_BACKFILL_KEY, JSON.stringify(summary)]);
  console.log(`[migrasi chronicle-level5] warga level>=5 dicek=${summary.citizensChecked} di-backfill=${summary.citizensBackfilled} sudah-selesai=${summary.citizensAlreadyDone} level<5=${summary.citizensBelowLevel}`);
  return summary;
}

const PARLIAMENT_FIRST_ELECTION_NOW_KEY = 'parliament_first_election_now_2026_11_28';

// v5.7.5 (skema 32 → 33) — Majukan pemilu parlemen PERTAMA yang sudah
// terjadwal (aturan pemilik 28 Nov 2026: "kenapa pemilu belum dimulai?").
// Negara yang didirikan sebelum v5.7.5 membawa jadwal parlemen +3 hari
// (POST /api/countries lama: max(parOpensAt, now + 3 hari)) — mis. negara
// "Belum Dinamai" (Kepulauan Riau) yang live-nya terjadwal buka 02 Des
// 2026. Baris `scheduled` PERTAMA (negara itu belum pernah punya pemilu
// parlemen berstatus closed) dimajukan ke max(parOpensAt, now) supaya bisa
// dibuka begitu petisi terpenuhi (1/wilayah pemilu pertama, 5/wilayah
// siklus berikut) — gate petisi TIDAK dilonggarkan
// (tick tetap menegakkannya). Pemilu parlemen BERIKUTNYA (sudah pernah ada
// yang closed — siklus 30 hari) TIDAK disentuh. Hanya UPDATE opens_at /
// closes_at baris yang sudah ada — tidak membuat pemilu ganda
// (ensureElections juga mendedupe scheduled/open). Idempotent via penanda
// db_meta; baris yang opens_at-nya sudah <= target dibiarkan.
// Dilema harian (v6.0.6, Squad E): buat tabel issue_picks di DB lama.
// Satu pilihan per warga per hari dunia; UNIQUE(citizen_id, day) membuat
// pilih ganda mustahil di level database. issue_id = id isu di DAILY_ISSUES
// (game.js) yang tampil hari itu; option_id = pilihan yang diambil;
// treasury_gold = efek kas negara yang benar-benar diterapkan (0 bila
// warga belum bernegara). Tabel dibuat HANYA di sini, bukan di schema():
// schema() jalan SEBELUM migrasi di initDb yang sama, jadi CREATE kedua
// akan menabrak batasan pg-mem #3 (lihat komentar chat_read / friendships).
// Idempotent (CREATE TABLE IF NOT EXISTS) — aman dipanggil ulang
// (skema 37 -> 38); fungsi ini TIDAK mengunci nomor apa pun dan
// tidak menulis db_meta.
export async function migrateIssuePicks(t) {
  await t.exec(`CREATE TABLE IF NOT EXISTS issue_picks (
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  day INTEGER NOT NULL,
  issue_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  gold INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  treasury_gold INTEGER NOT NULL DEFAULT 0,
  picked_at BIGINT NOT NULL,
  UNIQUE(citizen_id, day)
)`);
  return { ok: true };
}

// Penjualan Premium berbayar (v6.0.10): audit tiap perolehan Premium yang
// dibayar — pembelian emas (POST /api/shop/premium-gold, kind 'gold') +
// grant manual admin dengan kind PEMBELIAN (kind 'manual'). Grant HADIAH
// TIDAK dicatat di sini (bukan penjualan). Dipakai GET /api/admin/overview
// untuk kartu "Premium Laku Hari Ini" (jumlah + total hari + emas hari ini,
// batas hari UTC — todayStr, sama seperti statistik harian lain).
// Tabel dibuat HANYA di sini, bukan di schema() (pola issue_picks /
// friendships — CREATE kedua menabrak batasan pg-mem #3). Idempotent
// (CREATE TABLE IF NOT EXISTS) — aman dipanggil ulang (skema 38 -> 39).
export async function migratePremiumSales(t) {
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await t.exec(`CREATE TABLE IF NOT EXISTS premium_sales (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  days INTEGER NOT NULL,
  gold_paid INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('gold','manual')),
  created_at BIGINT NOT NULL
)`);
  await t.exec('CREATE INDEX IF NOT EXISTS idx_premium_sales_created ON premium_sales(created_at)');
  return { ok: true };
}

// --- PENDIDIKAN KOTA (v6.0.14, perintah pemilik 28 Nov 2026) ---
// Pendidikan sebuah wilayah = RATA-RATA atribut Pendidikan (attr_edu) warga
// yang berdomisili di sana (home_region_id — kewarganegaraan, sama seperti
// hitungan populasi). Nilai disimpan di regions.education (cap 10, bilangan
// bulat) dan dihitung ulang di: (a) migrasi sekali saat deploy, (b) tick
// harian (semua wilayah), (c) saat warga melatih Pendidikan / mendaftar /
// pindah kewarganegaraan (wilayah yang terdampak saja). `db` di sini handle
// { one, run, sql } — boleh handle top-level maupun transaksi `t`.
// Wilayah TANPA warga: nilai terakhir dipertahankan (bukan 0) — 0 akan
// berbohong seolah warganya tidak berpendidikan. AVG dihitung di SQL,
// pembulatan + cap di JS (menghindari perbedaan ROUND antar dialek).
export async function recomputeRegionEducation(db, regionId) {
  const row = await db.one('SELECT COUNT(*) AS n, AVG(attr_edu) AS avg FROM citizens WHERE home_region_id = ?', [regionId]);
  const n = Number(row?.n || 0);
  if (n === 0) return { regionId, citizens: 0, education: null, changed: false };
  const education = Math.max(0, Math.min(10, Math.round(Number(row.avg || 0))));
  const upd = await db.run('UPDATE regions SET education = ? WHERE id = ?', [education, regionId]);
  return { regionId, citizens: n, education, changed: Number(upd?.changes || 0) > 0 };
}
export async function recomputeAllRegionEducation(db) {
  const regions = await db.sql('SELECT id FROM regions ORDER BY id');
  // (v8.0.79, Lane 8 — hemat query): rata-rata pendidikan SEMUA wilayah
  // dihitung dalam SATU query GROUP BY (dulu 1 query AVG per wilayah).
  // Wilayah tanpa warga tidak muncul di hasil GROUP BY → dipertahankan
  // (education null, changed false, tanpa UPDATE) persis seperti semula.
  // Bentuk kembalian + urutan (id wilayah naik) tidak berubah; UPDATE
  // per wilayah tetap per baris supaya semantik `changed` sama.
  const avgs = new Map((await db.sql(
    'SELECT home_region_id AS region_id, COUNT(*) AS n, AVG(attr_edu) AS avg FROM citizens WHERE home_region_id IS NOT NULL GROUP BY home_region_id'
  )).map((r) => [Number(r.region_id), r]));
  const out = [];
  for (const r of regions) {
    const row = avgs.get(Number(r.id));
    const n = Number(row?.n || 0);
    if (n === 0) { out.push({ regionId: r.id, citizens: 0, education: null, changed: false }); continue; }
    const education = Math.max(0, Math.min(10, Math.round(Number(row.avg || 0))));
    const upd = await db.run('UPDATE regions SET education = ? WHERE id = ?', [education, r.id]);
    out.push({ regionId: r.id, citizens: n, education, changed: Number(upd?.changes || 0) > 0 });
  }
  return out;
}

const REGION_EDUCATION_MIGRATION_KEY = 'region_education_v5713_recomputed';
export async function migrateV5713RegionEducation(t) {
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [REGION_EDUCATION_MIGRATION_KEY]);
  if (done) {
    console.log('[migrasi pendidikan-kota] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const out = await recomputeAllRegionEducation(t);
  const changed = out.filter((x) => x.changed).length;
  await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [REGION_EDUCATION_MIGRATION_KEY, JSON.stringify({ changed, regions: out.length })]);
  console.log(`[migrasi pendidikan-kota] dihitung ulang ${out.length} wilayah, ${changed} berubah`);
  return { changed, regions: out.length };
}


// Customer Service (v6.0.19, skema 40 → 41): dua kolom baru.
//   users.is_cs_agent — peran agen CS (Muse Angelica): HANYA boleh baca +
//   balas chat CS (endpoint /api/admin/cs*), TIDAK bisa endpoint admin
//   lain (grant, tiket, ban, dsb. tetap adminOnly). Akunnya dibuat parent
//   setelah merge — flag di-set manual:
//     UPDATE users SET is_cs_agent = 1 WHERE email = '<email agen CS>';
//   (jangan hardcode password/kredensial di repo).
//   citizens.last_cs_at — cooldown kirim pesan CS pemain (5 detik, pola
//   last_chat_at di POST /api/chat/:room).
// Idempotent (ADD COLUMN IF NOT EXISTS / cek PRAGMA, pola
// migrateBannerAdKind) — tanpa backfill: default 0 sudah benar.
async function migrateV578CsColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('users', 'is_cs_agent', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'last_cs_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'last_drink_at', 'BIGINT NOT NULL DEFAULT 0');
}

// Daftar yang Akan Dibenarkan (v6.0.23, skema 42 → 43): tabel fix_queue —
// item yang akan ditambahkan / sedang dibenarkan, di-input admin lewat
// Panel Admin, dilihat pemain di #/perbaikan. queue_no unik naik terus
// (MAX(queue_no)+1 saat dibuat dalam transaksi, tidak dipakai ulang bila
// item dihapus — pola penomoran pengumuman); kind bug/fitur; version teks
// X.Y.Z boleh NULL (tampil "menyusul" sampai dijadwalkan). Idempotent
// (CREATE TABLE IF NOT EXISTS, pola migratePremiumSales).
export async function migrateFixQueue(t) {
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await t.exec(`CREATE TABLE IF NOT EXISTS fix_queue (
  id ${id},
  queue_no INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('bug', 'fitur')),
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'antrean' CHECK (status IN ('antrean', 'dikerjakan', 'selesai')),
  version TEXT,
  source_thread_id INTEGER,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
)`);
  await t.exec('CREATE INDEX IF NOT EXISTS idx_fix_queue_status ON fix_queue(status, queue_no)');
  return { ok: true };
}

// Gelar Pemain / name tag (v6.0.26, skema 44 → 45): kolom `title` di
// citizens — NULL = tanpa gelar. Idempotent (pola addCol
// migrateV579PushColumns); pemain lama tidak disentuh.
export async function migratePlayerTitles(t) {
  if (isPg) {
    await t.exec('ALTER TABLE citizens ADD COLUMN IF NOT EXISTS title TEXT');
  } else {
    const cols = await t.sql('PRAGMA table_info(citizens)');
    if (!cols.some((c) => c.name === 'title')) await t.exec('ALTER TABLE citizens ADD COLUMN title TEXT');
  }
  return { ok: true };
}

// Moderator & Brand Ambassador (v6.0.28, skema 45 → 46): peran baru +
// antrean persetujuan moderator + klik/saldo/penarikan ambassador.
//   users.is_moderator / users.is_brand_ambassador — peran yang diberikan
//   admin lewat Panel Admin (bukan lewat pendaftaran; tidak ada endpoint
//   promosi diri).
//   citizens.ambassador_rp — saldo rupiah ambassador dari klik link.
//   mod_requests — usulan moderator (ban / draf pengumuman / balasan
//   kritik) yang menunggu persetujuan admin; status pending/approved/
//   rejected; yang disetujui dieksekusi server saat admin memutuskan.
//   ambassador_clicks — SETIAP kunjungan /s/:code milik ambassador
//   dicatat (valid 1/0 + reason bila tidak valid); hanya klik valid yang
//   menambah saldo. Anti-bot (12:07 WIB): UA bot/crawler/headless, ≥10
//   klik/IP/jam kalender, jeda < 5 detik, 1 klik valid/IP/hari.
//   ambassador_withdrawals — permintaan tarik dana ambassador (tanpa
//   batas minimum); saldo dipotong atomik saat admin menandai dibayar.
// Idempotent (pola addCol migrateV578CsColumns + CREATE TABLE IF NOT
// EXISTS pola migrateFixQueue); tanpa backfill: default 0 sudah benar.
export async function migrateModeratorAmbassador(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('users', 'is_moderator', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('users', 'is_brand_ambassador', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'ambassador_rp', 'INTEGER NOT NULL DEFAULT 0');
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await t.exec(`CREATE TABLE IF NOT EXISTS mod_requests (
  id ${id},
  type TEXT NOT NULL CHECK (type IN ('ban', 'announcement', 'critic_reply')),
  moderator_id INTEGER NOT NULL REFERENCES users(id),
  target_user_id INTEGER REFERENCES users(id),
  ticket_id INTEGER REFERENCES support_tickets(id),
  title TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at BIGINT NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  decided_at BIGINT,
  admin_note TEXT
)`);
  await t.exec(`CREATE TABLE IF NOT EXISTS ambassador_clicks (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  valid INTEGER NOT NULL DEFAULT 1,
  reason TEXT,
  created_at BIGINT NOT NULL
)`);
  await t.exec('CREATE INDEX IF NOT EXISTS idx_amb_clicks_citizen_ip ON ambassador_clicks(citizen_id, ip_hash, created_at)');
  await t.exec(`CREATE TABLE IF NOT EXISTS ambassador_withdrawals (
  id ${id},
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  amount_rp INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
  created_at BIGINT NOT NULL,
  decided_by INTEGER REFERENCES users(id)
)`);
  return { ok: true };
}

// Komisi per klik per-ambassador (v7.0.11, skema 52 → 53): kolom
// citizens.ambassador_click_rp — NULL = pakai tarif default global
// (BA_CLICK_RP = Rp10); 0 = ambassador itu tidak dapat komisi.
// Idempotent (pola addCol migrateModeratorAmbassador); tanpa backfill:
// NULL sudah benar untuk semua ambassador lama.
export async function migrateAmbassadorClickRp(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'ambassador_click_rp', 'INTEGER');
  return { ok: true };
}

// RS Lapangan menaikkan regen +10% (v6.0.32, skema 46 → 47): pecahan
// 0,2/menit disimpan sebagai bilangan bulat mili-energi di
// citizens.energy_frac_milli (0–999) supaya terakumulasi sampai genap 1
// energi — tidak pernah dibulatkan pergi (lihat util.js applyEnergyRegen).
export async function migrateRsRegenFrac(t) {  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'energy_frac_milli', 'INTEGER NOT NULL DEFAULT 0');
  return { ok: true };
}
// ---------- LEADERBOARD DONASI & TOP UP (v6.0.34, transparansi donasi) ----------
// Papan peringkat diisi MANUAL oleh admin (donasi/top-up masuk via QRIS/WA,
// admin tidak selalu tahu PL-ID pemain — nama disimpan sebagai teks bebas).
// Satu tabel untuk kedua jenis (kind 'donasi'/'topup'); publik hanya baca.
export async function migrateLeaderboards(t) {
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await t.exec(`CREATE TABLE IF NOT EXISTS leaderboards (
  id ${id},
  kind TEXT NOT NULL CHECK (kind IN ('donasi', 'topup')),
  name TEXT NOT NULL,
  amount_rp INTEGER NOT NULL DEFAULT 0 CONSTRAINT ck_leaderboards_amount_nonneg CHECK (amount_rp >= 0),
  note TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
)`);
  await t.exec('CREATE INDEX IF NOT EXISTS idx_leaderboards_kind_amount ON leaderboards(kind, amount_rp DESC, created_at ASC)');
  return { ok: true };
}

// v7.0.8 — Misi harian wajib chat (skema 51 -> 52): hitung pesan per room
// per hari WIB. Pola migrateChatLeaderboard: periksa dulu keberadaan tabel
// (pg-mem MELEMPAR NotSupported bila CREATE TABLE IF NOT EXISTS dijalankan
// saat tabel SUDAH ada — schema() tidak membuat tabel ini, tapi guard ini
// menjaga idempotensi di ketiga mesin bila migrasi jalan dua kali).
// Tanpa CHECK room di DDL — validasi room ('global'/'indonesia' saja) ada di
// countChatRoom (src/chat-missions.js), satu-satunya penulis tabel ini.
export async function migrateChatRoomCounts(t) {
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  if (!(await hasTable('chat_room_counts'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS chat_room_counts (
  user_id INTEGER NOT NULL REFERENCES users(id),
  room TEXT NOT NULL,
  day_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  first_counted_at BIGINT NOT NULL DEFAULT 0,
  last_counted_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE(user_id, room, day_start)
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_chat_room_counts_day ON chat_room_counts(day_start, room, count DESC)');
  // Denda misi chat wajib (v7.0.8, perintah pemilik 20:14 WIB): satu baris
  // per (user, hari WIB) yang didenda — barisnya SENDIRI penanda idempotensi
  // (UNIQUE + INSERT ... ON CONFLICT DO NOTHING di settleChatMissionFines).
  // amount = emas yang benar-benar dipotong (0 bila saldo sudah 0 — floor).
  if (!(await hasTable('chat_mission_fines'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS chat_mission_fines (
  user_id INTEGER NOT NULL REFERENCES users(id),
  day_start TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CONSTRAINT ck_chat_mission_fines_amount_nonneg CHECK (amount >= 0),
  fined_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE(user_id, day_start)
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_chat_mission_fines_day ON chat_mission_fines(day_start)');
  // Watermark denda (db_meta 'chat_fine_settled_through', tanggal WIB):
  // hari-hari SEBELUM fitur ini live tidak pernah didenda. Hanya diisi
  // bila belum ada (migrasi yang diulang tidak boleh memundurkan/mengulang
  // watermark — hari yang sudah selesai tetap selesai).
  const mark = await t.one('SELECT value FROM db_meta WHERE key = ?', ['chat_fine_settled_through']);
  if (!mark) {
    const wibToday = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', ['chat_fine_settled_through', wibToday]);
  }
  return { ok: true };
}

// v6.0.36 — Mode Brutal (skema 48 -> 49): kolom mode kerja otomatis +
// penghitung kaleng yang diminum runner + flag notifikasi kaleng habis
// (sekali per aktivasi). Default 'normal' — perilaku lama persis.
export async function migrateModeBrutal(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'auto_work_mode', "TEXT NOT NULL DEFAULT 'normal'");
  await addCol('citizens', 'auto_work_drinks', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'auto_work_brutal_empty', 'INTEGER NOT NULL DEFAULT 0');
  return { ok: true };
}// v7.0.1 — Penegakan Hukum + Transportasi (skema 49 -> 50): kolom kendaraan
// + penjara di citizens, kolom kind di jobs (peran penegak hukum).
// Bahan bakar TIDAK disisipkan di migrasi ini (lihat komentar di dalam:
// seed melewatkan semua komoditas bila tabel tidak kosong).
// Idempotent (pola addCol migrateModeBrutal).
export async function migrateLawEnforcement(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'has_car', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'has_plane', 'INTEGER NOT NULL DEFAULT 0');
  await addCol('citizens', 'jailed_until', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('jobs', 'kind', "TEXT NOT NULL DEFAULT ''");
  // JANGAN sisipkan komoditas Bensin/Avtur di sini: migrasi jalan SEBELUM
  // seed, dan seed hanya mengisi COMMODITIES bila tabel commodities MASIH
  // KOSONG (comCount === 0) — dua baris bahan bakar di sini membuat seed
  // melewatkan 16 komoditas lain (Makanan/Senjata/Tiket hilang → register
  // crash di addItem). Bahan bakar masuk lewat COMMODITIES di seed (DB
  // baru) + loop runDataFixups tiap boot (DB lama).
  return { ok: true };
}

// ---------- PENGAJUAN FREELANCE (v7.0.3, skema 50 → 51) ----------
// Menu #/freelance: pemain yang belum ambassador bisa apply; admin
// menyetujui (jadi ambassador) atau menolak. Satu tabel, satu status:
//   ambassador_applications — satu baris per pengajuan; status
//   pending/approved/rejected; decided_by/decided_at/admin_note diisi
//   admin saat memutuskan; reason + social (opsional) dari pelamar.
// Idempotent (CREATE TABLE IF NOT EXISTS + CHECK inline, pola
// mod_requests); tanpa backfill: tidak ada pengajuan lama.
// BUKAN mod_requests: antrean itu khusus usulan moderator (ban/draf/
// balasan kritik) — pengajuan freelance punya alur + efek sendiri
// (grant is_brand_ambassador) dan dibaca panel admin yang berbeda.
export async function migrateFreelanceApplications(t) {
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await t.exec(`CREATE TABLE IF NOT EXISTS ambassador_applications (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  citizen_id INTEGER NOT NULL REFERENCES citizens(id),
  reason TEXT NOT NULL,
  social TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at BIGINT NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  decided_at BIGINT,
  admin_note TEXT
)`);
  await t.exec('CREATE INDEX IF NOT EXISTS idx_amb_apps_status ON ambassador_applications(status, created_at)');
  return { ok: true };
}

// Pastikan SEMUA lowongan penegak hukum ada (satu per wilayah × peran) —
// idempotent, pola ensureAdminJobs. Lowongan negara (company_id NULL,
// salary_type 'state' = gaji dibayar negara/sistem, BUKAN perusahaan —
// lihat cabang 'state' di performShift). Kursi LAW_JOB_SEATS per lowongan;
// level minimal LAW_JOB_MIN_LEVEL (game.js).
async function ensureLawJobs(db) {
  const now = Date.now();
  const regions = await db.sql('SELECT id, name FROM regions');
  for (const reg of regions) {
    for (const j of LAW_JOBS) {
      const existing = await db.one('SELECT id, seats, level_min FROM jobs WHERE kind = ? AND region_id = ?', [j.kind, reg.id]);
      if (!existing) {
        await db.run(`INSERT INTO jobs (company_id, is_admin, title, salary, salary_type, resource, pay_qty, level_min, tier, seats, seats_taken, region_id, description, kind, created_at)
          VALUES (NULL,0,?,?, 'state', '', 0, ?,1,?,0,?,?,?,?) RETURNING id`,
          [j.title, j.salary, LAW_JOB_MIN_LEVEL, LAW_JOB_SEATS, reg.id, j.desc, j.kind, now]);
      } else {
        if (Number(existing.seats) !== LAW_JOB_SEATS || Number(existing.level_min) !== LAW_JOB_MIN_LEVEL) {
          await db.run('UPDATE jobs SET seats = ?, level_min = ? WHERE id = ?', [LAW_JOB_SEATS, LAW_JOB_MIN_LEVEL, existing.id]);
        }
      }
    }
  }
}

// Leaderboard Chat harian (v7.0.14, skema 53 → 54): hitungan pesan
// terhitung per pemain per hari (WIB) + jejak hadiah harian (idempotensi).
// Tabel juga dibuat di schema() — fungsi ini memastikan DB lama yang naik
// versi mendapatkannya (idempotent, CREATE TABLE IF NOT EXISTS).
export async function migrateChatLeaderboard(t) {
  // pg-mem (dipakai test/pg-test.js + test/xp-rollback.js) MELEMPAR
  // NotSupported bila CREATE TABLE IF NOT EXISTS dijalankan saat tabel
  // SUDAH ada — ia tetap mem-parsing seluruh AST lalu melaporkannya
  // "tidak dibaca" (cek AST coverage). schema() sudah membuat kedua tabel
  // ini, jadi di DB baru migrasi ini menabrak tabel yang sudah ada dan
  // menggagalkan initDb di pg-mem (CI #46241336489: misc xp-rollback +
  // Postgres pg-test; di Postgres sungguhan + SQLite ini no-op biasa).
  // Karena itu periksa dulu keberadaan tabelnya — pola yang sama seperti
  // hasCol di migrateStage7Columns — dan lewati pembuatan bila sudah ada.
  // Idempotent di ketiga mesin; tidak ada DROP tabel/data.
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  if (!(await hasTable('chat_day_counts'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS chat_day_counts (
  user_id INTEGER NOT NULL REFERENCES users(id),
  day_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  first_counted_at BIGINT NOT NULL DEFAULT 0,
  last_counted_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE(user_id, day_start)
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_chat_day_counts_day ON chat_day_counts(day_start, count DESC, first_counted_at ASC)');
  if (!(await hasTable('chat_day_rewards'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS chat_day_rewards (
  day_start TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  rank INTEGER NOT NULL,
  gold INTEGER NOT NULL,
  granted_at BIGINT NOT NULL,
  UNIQUE(day_start, rank),
  UNIQUE(day_start, user_id)
)`);
  }
  return { ok: true };
}

// Transfer antar pemain lewat bank (v7.0.32, skema 55 -> 56): antrean
// transfer tertunda (bank 1 jam / 6 jam) + jejak semua transfer (termasuk
// instan, status langsung 'done'). Dana pengirim dipotong saat transfer
// DIBUAT (bukan saat tiba) — jadi saldo tidak bisa dipakai dua kali selama
// menunggu. Pola migrateChatLeaderboard: periksa dulu keberadaan tabel
// (pg-mem melempar NotSupported bila CREATE TABLE IF NOT EXISTS jalan
// saat tabel sudah ada). Idempotent; tidak ada DROP tabel/data.
// CATATAN TABRAKAN SKEMA: branch paralel pajak-kendaraan (7.0.21) dan KTP
// (7.0.22) kemungkinan juga menaikkan skema ke 55 — penomoran akhir
// diselesaikan saat merge: transfer akhirnya 56 di master (v7.0.32),
// deposito jadi 57 (v7.0.33).
// Perbaiki kolom id tabel lama yang dibuat TANPA identity di Postgres
// (bug kritis 30 Nov 2026 — deposito/transfer/inspeksi 500 di live):
// tabel transfers (v7.0.32), deposits + account_inspections (v7.0.33)
// dibuat dengan `id INTEGER PRIMARY KEY` polos. Di SQLite itu alias
// rowid (auto-generate jalan, jadi semua tes SQLite tidak menangkapnya),
// tapi di Postgres kolom itu tidak punya default → INSERT tanpa id gagal
// `null value in column "id" violates not-null constraint`.
// Perbaikan: (a) CREATE TABLE baru memakai pola idPk (identity di pg,
// AUTOINCREMENT di SQLite); (b) tabel lama yang sudah ada di live
// diperbaiki di sini dengan ALTER ... ADD GENERATED BY DEFAULT AS
// IDENTITY + setval sequence ke MAX(id)+1 (aman bila tabel sudah berisi
// baris — di live ketiganya kosong karena semua INSERT selalu gagal,
// tapi jangan asumsi). PENTING v7.0.37: setval(seq, 0) GAGAL di Postgres
// sungguhan ("value 0 is out of bounds", MINVALUE sequence = 1) — karena
// itu setval memakai COALESCE(MAX(id),0)+1 dengan is_called=false:
// tabel kosong → 1 (next id = 1), terisi MAX=5 → 6 (next id = 6).
// OUTAGE 30 Nov 2026 22:09 WIB: pola lama (COALESCE(MAX,0) tanpa +1)
// mematikan boot live di migrateTransfers (migrasi dalam 1 tx →
// rollback total → 502 permanen). Idempotent: dicek dulu lewat
// information_schema.columns.is_identity (Postgres sungguhan: 'YES'
// setelah ALTER; pg-mem selalu 'NO' tapi mentolerir ALTER ulang —
// terverifikasi empiris di pg-mem 2.8.1). SQLite: tidak ada yang
// dilakukan (INTEGER PRIMARY KEY = rowid). setval hanya di Postgres
// sungguhan (pg-mem tidak punya pg_get_serial_sequence).
async function ensurePgIdentity(t, table) {
  if (!isPg) return;
  const row = await t.one(
    "SELECT is_identity FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? AND column_name = 'id'",
    [table]);
  if (!row || row.is_identity === 'YES') return;
  await t.exec(`ALTER TABLE ${table} ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY`);
  if (process.env.PG_MEM_TEST !== '1') {
    await t.sql(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT COALESCE(MAX(id), 0) + 1 FROM ${table}), false)`);
  }
}

export async function migrateTransfers(t) {
  // v7.0.36 (skema 57 -> 58): id memakai pola identity (perbaikan bug
  // kritis 30 Nov 2026 — lihat ensurePgIdentity di atas).
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  if (!(await hasTable('transfers'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS transfers (
  id ${id},
  sender_id INTEGER NOT NULL REFERENCES citizens(id),
  receiver_id INTEGER NOT NULL REFERENCES citizens(id),
  currency TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  -- v7.0.46: amount untuk currency 'idr' adalah UNIT LOKAL pengirim;
  -- amount_rp = nilai Rupiah saat dibuat (dipakai pencairan + limit
  -- harian; NULL = baris legacy pra-7.0.46, amount dihitung sebagai USD).
  amount_rp REAL,
  fee REAL NOT NULL CHECK (fee >= 0),
  -- v7.0.72: speed_fee = biaya kecepatan yang DITANGGUNG BANK (bukan
  -- pengirim); speed_tier = tier yang dipilih pengirim ('kilat' /
  -- 'parlementer' / 'rakyat'). fee = fee transfer antar rekening (flat 1%,
  -- dibayar pengirim, masuk ke bank).
  speed_fee REAL NOT NULL DEFAULT 0,
  speed_tier TEXT,
  bank TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  day_key TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  deliver_at BIGINT NOT NULL,
  delivered_at BIGINT NOT NULL DEFAULT 0
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_transfers_sender_day ON transfers(sender_id, day_key)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_transfers_pending ON transfers(status, deliver_at)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_transfers_receiver ON transfers(receiver_id, created_at DESC)');
  // v7.0.72: kolom biaya kecepatan + tier (transfer baru mencatatnya;
  // baris lama = 0/NULL, artinya model lama sebelum kecepatan pilihan).
  const addColT = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addColT('transfers', 'speed_fee', 'REAL NOT NULL DEFAULT 0');
  await addColT('transfers', 'speed_tier', 'TEXT');
  // Tabel lama (v7.0.32, tanpa identity) diperbaiki di sini — lihat
  // ensurePgIdentity (idempotent, aman di SQLite/pg-mem/live).
  await ensurePgIdentity(t, 'transfers');
  return { ok: true };
}
// ---------- DEPOSITO BANK + PENGAWASAN REKENING (v7.0.33, skema 56 -> 57) ----------
// Deposito: simpanan berjangka di bank pilihan pemain — dana terkunci sampai
// jatuh tempo, lalu pokok + bunga kembali otomatis (processDueDeposits,
// dipanggil maybeTick tiap request — pola processDueTransfers).
// Bank pilihan pemain: kolom citizens.bank_code (default 'parlementer' —
// bank tengah, netral). Saldo Rupiah + emas pemain "berada" di bank itu:
// ganti bank hanya memindahkan catatan (UPDATE bank_code), gratis + instan,
// tanpa biaya admin. Deposito yang sudah berjalan TETAP di bank tempat
// deposito itu dibuat sampai jatuh tempo (kolom deposits.bank sendiri).
// Pengawasan rekening: setiap pemeriksaan rekening oleh Agen KPK / Petugas
// Pajak / ADMIN dicatat di account_inspections (audit log anti-intip).
// CATATAN TABRAKAN SKEMA: branch paralel pajak-kendaraan (7.0.21) dan KTP
// (7.0.22) kemungkinan juga menaikkan skema ke 55 — penomoran akhir
// diselesaikan saat merge: deposito jadi skema 57 (v7.0.33).
// Idempotent (pola migrateTransfers: hasTable-guard + addCol); tidak ada
// DROP tabel/data.
export async function migrateDeposits(t) {
  // v7.0.36 (skema 57 -> 58): id memakai pola identity (perbaikan bug
  // kritis 30 Nov 2026 — lihat ensurePgIdentity di atas migrateTransfers).
  const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  // Bank pilihan pemain (default Parlementer untuk pemain lama + baru —
  // kolom DEFAULT menangani keduanya: baris lama terisi 'parlementer'
  // saat ALTER, baris baru mewarisi default saat INSERT).
  await addCol('citizens', 'bank_code', "TEXT NOT NULL DEFAULT 'parlementer'");
  if (!(await hasTable('deposits'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS deposits (
  id ${id},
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
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_deposits_citizen ON deposits(citizen_id, created_at DESC)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_deposits_due ON deposits(status, mature_at)');
  if (!(await hasTable('account_inspections'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS account_inspections (
  id ${id},
  inspector_id INTEGER NOT NULL REFERENCES citizens(id),
  inspector_kind TEXT NOT NULL,
  target_id INTEGER NOT NULL REFERENCES citizens(id),
  created_at BIGINT NOT NULL
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_inspections_target ON account_inspections(target_id, created_at DESC)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_inspections_inspector ON account_inspections(inspector_id, created_at DESC)');
  // Tabel lama (v7.0.33, tanpa identity) diperbaiki di sini — lihat
  // ensurePgIdentity (idempotent, aman di SQLite/pg-mem/live).
  await ensurePgIdentity(t, 'deposits');
  await ensurePgIdentity(t, 'account_inspections');
  return { ok: true };
}
// Pajak kendaraan mingguan (v7.0.38, skema 58 → 59): jatuh tempo pajak per
// kendaraan (epoch ms; 0 = belum diatur) + jam notifikasi jatuh tempo
// terakhir per kendaraan (epoch ms; 0 = belum pernah — supaya notifikasi
// malas di GET /api/law/status hanya terkirim sekali per periode jatuh
// tempo). Backfill: pemilik lama mendapat masa tenggang 7 hari sejak
// migrasi (bukan langsung terkunci saat update live) — pemilik baru
// mendapat minggu pertama dari endpoint beli (api-law.js).
export async function migrateVehicleTax(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'car_tax_until', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'plane_tax_until', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'car_tax_notified_at', 'BIGINT NOT NULL DEFAULT 0');
  await addCol('citizens', 'plane_tax_notified_at', 'BIGINT NOT NULL DEFAULT 0');
  const graceUntil = Date.now() + 7 * 24 * 60 * 60 * 1000;
  await t.run('UPDATE citizens SET car_tax_until = ? WHERE has_car = 1 AND car_tax_until = 0', [graceUntil]);
  await t.run('UPDATE citizens SET plane_tax_until = ? WHERE has_plane = 1 AND plane_tax_until = 0', [graceUntil]);
  return { ok: true };
}

// v7.0.46 UANG DAERAH SEBAGAI MATA UANG PEGANGAN (perintah pemilik 1 Des
// 2026 ~10:18 WIB): saldo tersimpan dalam unit lokal mata uang daerah
// (kolom citizens.usd dipakai ulang — lihat komentar di CREATE TABLE
// citizens). Migrasi SEKALI JALAN, idempotent lewat flag db_meta
// 'local_currency_migrated':
//   1. Tambah kolom transfers.amount_rp (REAL, nullable): nilai Rupiah
//      transfer saat dibuat — dipakai saat pencairan (transfer tertunda
//      dikonversi ke lokal penerima di kurs saat cair) + cek limit harian
//      dalam Rupiah. NULL = baris legacy (pra-7.0.46): amount dihitung
//      sebagai USD (×18300) di kedua jalur itu.
//   2. Konversi saldo: usd = usd × 18300 ÷ kurs_wilayah_domisili
//      (fallback kurs 1 bila tanpa wilayah / kurs 0 — pemain tanpa wilayah
//      memegang Rupiah, jadi saldonya tidak berubah nilainya).
//      1:1 di kurs migrasi: nilai Rupiah sebelum = sesudah.
//      Aman di tabel kosong (UPDATE 0 baris, tanpa setval) — pelajaran
//      outage 30 Nov: jalur ini WAJIB teruji di Postgres sungguhan
//      (pg-verify §56), bukan cuma pg-mem.
//   3. Flag ditulis SETELAH konversi sukses, dalam transaksi yang sama
//      (initDb) — bila gagal, rollback membatalkan keduanya dan migrasi
//      mengulang dari awal di cold start berikutnya.
export async function migrateLocalCurrency(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('transfers', 'amount_rp', 'REAL');
  const done = await t.one("SELECT value FROM db_meta WHERE key = 'local_currency_migrated'");
  if (done) {
    console.log('[migrasi uang-daerah] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  // v7.0.46: DUA UPDATE (bukan satu subquery korelasi) — pg-mem TIDAK bisa
  // parse `citizens.home_region_id` di dalam subquery SET (ColumnNotFound)
  // sehingga initDb crash di job CI pg-mem (misc xp-rollback + pg-test);
  // bentuk UPDATE..FROM + NOT IN ini teruji jalan di pg-mem, Postgres
  // sungguhan, dan SQLite dengan hasil identik (100 USD @ kurs 2 →
  // 915.000; @ 0,5 → 3.660.000; kurs 0 / tanpa wilayah → fallback 1 →
  // 1.830.000). Pernyataan 1: warga yang wilayahnya ada + kurs ≠ 0.
  // Pernyataan 2: sisanya (kurs 0 / tanpa wilayah) di kurs fallback 1.
  await t.run(`UPDATE citizens SET usd = usd * 18300 / regions.exchange_rate FROM regions WHERE regions.id = citizens.home_region_id AND regions.exchange_rate <> 0`);
  await t.run(`UPDATE citizens SET usd = usd * 18300 WHERE home_region_id NOT IN (SELECT id FROM regions WHERE exchange_rate <> 0)`);
  await t.run("INSERT INTO db_meta (key, value) VALUES ('local_currency_migrated', '1')");
  return { ok: true };
}

// KTP — Kartu Tanda Penduduk digital (v7.0.49, skema 60 → 61): tabel ktp —
// satu baris per warga bernegara. Backfill sekali saat live: semua warga
// yang wilayah asalnya sudah bernegara langsung punya KTP (issued_at =
// waktu migrasi). Idempotent (pola migrateChatLeaderboard: pg-mem
// melempar bila CREATE TABLE IF NOT EXISTS dijalankan saat tabel sudah
// ada — schema() sudah membuat tabel ini — jadi periksa dulu; backfill
// disaring di JS (tanpa subquery berkorelasi — pg-mem tidak bisa
// menyelesaikannya, lihat migrateV5710ParliamentFirstElection) supaya
// aman diulang di ketiga mesin; tidak ada DROP tabel/data.
export async function migrateKtp(t) {
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  if (!(await hasTable('ktp'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS ktp (
  citizen_id INTEGER PRIMARY KEY REFERENCES citizens(id),
  country_id INTEGER NOT NULL REFERENCES country(id),
  home_region_id INTEGER NOT NULL REFERENCES regions(id),
  issued_at BIGINT NOT NULL
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_ktp_country ON ktp(country_id)');
  // Backfill: warga yang wilayah asalnya bernegara → KTP terbit sekarang.
  const withCountry = await t.sql(`SELECT c.id AS citizen_id, r.country_id AS country_id, c.home_region_id AS home_region_id FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE r.country_id IS NOT NULL`);
  const have = new Set((await t.sql('SELECT citizen_id FROM ktp')).map((r) => Number(r.citizen_id)));
  const now = Date.now();
  for (const row of withCountry) {
    if (have.has(Number(row.citizen_id))) continue;
    await t.run('INSERT INTO ktp (citizen_id, country_id, home_region_id, issued_at) VALUES (?,?,?,?)', [row.citizen_id, row.country_id, row.home_region_id, now]);
  }
  return { ok: true };
}

// Tingkat produksi pilihan pemilik (v7.0.50, skema 61 → 62, perintah
// pemilik 1 Des 2026 17:14 WIB): kolom companies.production_tier (NULL =
// ikuti tingkat perusahaan — perilaku lama persis). Hanya ADD COLUMN —
// tanpa backfill: NULL sudah berarti "ikuti tingkat", jadi perusahaan lama
// langsung berperilaku seperti sebelum fitur ini ada. Idempotent (pola
// migrateCompanyColumns: pg pakai IF NOT EXISTS, sqlite cek PRAGMA).
export async function migrateProductionTier(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('companies', 'production_tier', 'INTEGER');
  return { ok: true };
}

// Sebar anggota partai terbesar (perintah pemilik 1 Des 2026, "Sekali
// aja, pas update live"): SATU KALI saat update ini live, 10% anggota
// partai terbesar (berdasarkan jumlah anggota) dipindah paksa ke
// MASING-MASING partai lain yang bertipe terbuka (open). Per partai
// tujuan: floor(10% × jumlah anggota sumber), min 1 selama masih ada
// anggota yang bisa dipindah. Yang dipindah anggota acak — ketua TIDAK
// PERNAH pindah; yang dipindah jadi member biasa (role 'member') di
// partai tujuan. Bila anggota non-ketua tak cukup untuk semua tujuan,
// dibagi round-robin (tiap tujuan dapat giliran) sampai habis.
// Mekanisme sekali-jalan (dua lapis, pola migrateLocalCurrency):
// (1) SCHEMA_VERSION 62 → 63 — rantai migrasi initDb hanya jalan bila
// penanda versi tersimpan masih lama; (2) flag db_meta
// 'party_redistribution_done' — bila rantai migrasi dijalankan ulang
// dengan penanda versi yang dimundurkan pun, fungsi ini tetap dilewati.
// Kedua penanda ditulis dalam tx initDb yang sama — gagal = rollback
// total, cold start berikutnya mengulang dari awal (bukan setengah jalan).
// CATATAN TABRAKAN SKEMA (diselesaikan saat merge v7.0.65): cabang ini
// mengklaim skema 62 — sama dengan produksi-tier yang sudah live. Di
// merge ini migrasi menjadi skema 64 + asersi skema di test/ disapu.
// Efek samping yang diperiksa (bukan asumsi):
// - Chat partai: akses ruang party_<id> dihitung dari citizens.party_id
//   tiap request (validateRoom) — yang dipindah otomatis dapat chat
//   partai baru + kehilangan chat partai lama. Tidak ada yang disimpan.
// - Kursi parlemen (party_seats) per partai — TIDAK berubah karena yang
//   pindah hanya anggota, bukan partai. Status anggota parlemen
//   (isMpCitizen) dihitung dari party_id + kursi partainya di negara
//   warga — yang dipindah bisa kehilangan/mendapat status MP persis
//   seperti bila ia keluar lalu gabung manual; bukan data basi.
// - Pendaftaran pemilu (register-party) + nominasi presiden hanya boleh
//   dilakukan ketua — ketua tidak pernah pindah, jadi tidak terpengaruh.
//   Pengecualian: warga yang sedang jadi kandidat di pemilu presiden
//   yang OPEN dikecualikan dari kolam — baris election_candidates
//   menyimpan party_id lama, memindahnya akan membuat surat suara
//   menunjuk partai yang salah.
// - Kronik 'party' + jabatan menteri tidak terkait partai — tidak
//   terpengaruh. Sekretaris yang dipindah jadi member biasa (kehilangan
//   jabatan sekretaris di partai lama).
// - Pelamar 'pending' BUKAN anggota (citizens.party_id-nya NULL) —
//   tidak dihitung, tidak dipindah.
export async function migratePartyRedistribution(t) {
  const done = await t.one("SELECT value FROM db_meta WHERE key = 'party_redistribution_done'");
  if (done) {
    console.log('[migrasi sebar-partai] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const finish = async (result) => {
    await t.run("INSERT INTO db_meta (key, value) VALUES ('party_redistribution_done', '1')");
    return result;
  };
  // Sumber = partai terbesar berdasarkan jumlah anggota (role leader /
  // secretary / member; citizens.party_id adalah penanda kanonik
  // keanggotaan — baris ganda peninggalan quirk lama tidak ikut
  // terhitung). Seri dipecah id partai terkecil (deterministik).
  const counts = await t.sql(`
    SELECT p.id AS party_id, p.name AS party_name, p.leader_id AS leader_id,
      COUNT(*) AS n
    FROM parties p
    JOIN party_members pm ON pm.party_id = p.id AND pm.role IN ('leader','secretary','member')
    JOIN citizens c ON c.id = pm.citizen_id AND c.party_id = p.id
    GROUP BY p.id ORDER BY n DESC, p.id ASC`);
  if (!counts.length) return finish({ ok: true, moved: 0, reason: 'tidak ada partai' });
  const source = counts[0];
  const totalMembers = Number(source.n);
  // Tujuan = partai LAIN yang bertipe terbuka saja (closed/application
  // dilewati — pindah paksa ke sana melanggar aturan partai itu sendiri).
  const dests = await t.sql(`SELECT id, name FROM parties WHERE id <> ? AND type = 'open' ORDER BY id ASC`, [source.party_id]);
  if (!dests.length) return finish({ ok: true, moved: 0, reason: 'tidak ada partai open lain' });
  // Kolam = anggota sumber selain ketua. Kandidat pemilu OPEN
  // dikecualikan (disaring di JS — pola migrateKtp — supaya aman di
  // SQLite/pg-mem/Postgres tanpa subquery berkorelasi).
  const openCandidates = new Set((await t.sql(
    `SELECT ec.citizen_id AS citizen_id FROM election_candidates ec JOIN elections e ON e.id = ec.election_id WHERE e.status = 'open'`
  )).map((r) => Number(r.citizen_id)));
  const pool = (await t.sql(`
    SELECT pm.citizen_id AS citizen_id, c.region_id AS region_id, c.home_region_id AS home_region_id
    FROM party_members pm JOIN citizens c ON c.id = pm.citizen_id AND c.party_id = ?
    WHERE pm.party_id = ? AND pm.role IN ('secretary','member') AND pm.citizen_id <> ?
    `, [source.party_id, source.party_id, source.leader_id]))
    .filter((m) => !openCandidates.has(Number(m.citizen_id)));
  if (!pool.length) return finish({ ok: true, moved: 0, reason: 'sumber hanya ketua / kolam kosong' });
  // Kuota per tujuan = floor(10% × total anggota sumber), min 1.
  const quota = Math.max(1, Math.floor(totalMembers * 0.10));
  // Acak kolam (Fisher-Yates di JS) lalu bagi round-robin: tiap tujuan
  // dapat giliran sampai kuotanya penuh atau kolam habis. Urutan tujuan
  // id menaik (deterministik — bisa diaudit dari data).
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const movedPerDest = new Map(dests.map((d) => [Number(d.id), 0]));
  const moves = [];
  let idx = 0;
  while (idx < shuffled.length) {
    let progress = false;
    for (const d of dests) {
      if (idx >= shuffled.length) break;
      if ((movedPerDest.get(Number(d.id)) || 0) >= quota) continue;
      moves.push({ citizen: shuffled[idx++], dest: d });
      movedPerDest.set(Number(d.id), (movedPerDest.get(Number(d.id)) || 0) + 1);
      progress = true;
    }
    if (!progress) break;
  }
  const now = Date.now();
  for (const m of moves) {
    const branchRegion = m.citizen.region_id || m.citizen.home_region_id || null;
    await t.run('DELETE FROM party_members WHERE party_id = ? AND citizen_id = ?', [source.party_id, m.citizen.citizen_id]);
    await t.run('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)', [m.dest.id, m.citizen.citizen_id, 'member', branchRegion, now]);
    await t.run('UPDATE citizens SET party_id = ? WHERE id = ?', [m.dest.id, m.citizen.citizen_id]);
    await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
      [m.citizen.citizen_id, 'PARTAI', 'Kamu dipindah ke partai lain',
        `Untuk penyeimbangan partai, kamu dipindah dari ${source.party_name} ke ${m.dest.name}. Kamu kini anggota ${m.dest.name}.`, now]);
  }
  console.log(`[migrasi sebar-partai] ${moves.length} anggota dipindah dari ${source.party_name} (${totalMembers} anggota) ke ${dests.length} partai open (kuota ${quota} per partai).`);
  return finish({ ok: true, moved: moves.length, source: source.party_name, quota });
}

// ---------- BANK PEMAIN + PINJAMAN (v7.0.25, skema 64 -> 64; adaptasi
// v7.0.67 ke model mata uang daerah) ----------
// player_banks: bank yang didirikan pemain Level 10+ (biaya 500 emas,
// max 1 per pemain; code 'pb_<id>'); bank_loans: pinjaman dari bank mana
// saja (sistem/pemain) — pokok + bunga flat per jangka + denda telat.
// citizens.bank_code: bank pilihan pemain ('kilat'/'parlementer'/'rakyat'
// atau 'pb_<id>'; default 'parlementer'). CATATAN TABRAKAN: branch
// deposito-bank menambahkan kolom bank_code yang SAMA (nama + makna +
// default identik) — saat merge, migrasi kolom ini tinggal digabung.
// citizens.savings_accrued_at: jam terakhir bunga tabungan harian diakru
// (bank pemain saja). Pola migrateTransfers: guard hasTable dulu (pg-mem
// melempar NotSupported bila CREATE TABLE IF NOT EXISTS jalan saat tabel
// sudah ada); ADD COLUMN via pola migrateRsRegenFrac. Idempotent.
export async function migratePlayerBanks(t) {
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  if (!(await hasTable('player_banks'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS player_banks (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL UNIQUE REFERENCES citizens(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  savings_rate REAL NOT NULL DEFAULT 0.01,
  loan_rate REAL NOT NULL DEFAULT 0.08,
  interest_earned_idr REAL NOT NULL DEFAULT 0,
  interest_earned_gold REAL NOT NULL DEFAULT 0,
  interest_paid_idr REAL NOT NULL DEFAULT 0,
  interest_paid_gold REAL NOT NULL DEFAULT 0,
  -- v7.0.72: fee transfer antar rekening yang masuk ke bank (acuan USD /
  -- emas; fee 1% per transfer via bank ini, dikredit saat transfer dibuat).
  fee_earned_idr REAL NOT NULL DEFAULT 0,
  fee_earned_gold REAL NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
)`);
  }
  if (!(await hasTable('bank_loans'))) {
    await t.exec(`CREATE TABLE IF NOT EXISTS bank_loans (
  id INTEGER PRIMARY KEY,
  borrower_id INTEGER NOT NULL REFERENCES citizens(id),
  bank_code TEXT NOT NULL,
  currency TEXT NOT NULL,
  principal REAL NOT NULL CHECK (principal > 0),
  rate REAL NOT NULL CHECK (rate >= 0),
  interest REAL NOT NULL CHECK (interest >= 0),
  term_days INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  due_at BIGINT NOT NULL,
  repaid_at BIGINT NOT NULL DEFAULT 0
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_player_banks_owner ON player_banks(owner_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_player_banks_code ON player_banks(code)');
  // v7.0.69: country_id = negara pendiri SAAT pendirian (batas 4 bank per
  // negara, perintah pemilik 2 Des 2026). Backfill bank lama dari negara
  // pemilik saat ini (home_region_id → regions.country_id); bank yang
  // pemiliknya tak bernegara tetap NULL (tidak dihitung ke negara mana pun).
  await addCol('player_banks', 'country_id', 'INTEGER');
  // v7.0.72: pendapatan fee transfer antar rekening per bank.
  await addCol('player_banks', 'fee_earned_idr', 'REAL NOT NULL DEFAULT 0');
  await addCol('player_banks', 'fee_earned_gold', 'REAL NOT NULL DEFAULT 0');
  const unfilled = await t.sql(`SELECT pb.id, r.country_id FROM player_banks pb
    JOIN citizens c ON c.id = pb.owner_id LEFT JOIN regions r ON r.id = c.home_region_id
    WHERE pb.country_id IS NULL AND r.country_id IS NOT NULL`);
  for (const row of unfilled) {
    await t.run('UPDATE player_banks SET country_id = ? WHERE id = ?', [row.country_id, row.id]);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_player_banks_country ON player_banks(country_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_bank_loans_borrower ON bank_loans(borrower_id, created_at DESC)');
  await t.exec("CREATE INDEX IF NOT EXISTS idx_bank_loans_bank_status ON bank_loans(bank_code, status)");
  await t.exec("CREATE INDEX IF NOT EXISTS idx_bank_loans_due ON bank_loans(status, due_at)");
  await addCol('citizens', 'bank_code', "TEXT NOT NULL DEFAULT 'parlementer'");
  await addCol('citizens', 'savings_accrued_at', 'BIGINT NOT NULL DEFAULT 0');
  // v7.0.67 MERGE: id tabel baru butuh pola identity di Postgres sungguhan
  // (tanpa ini INSERT tanpa id gagal di live; lihat ensurePgIdentity).
  await ensurePgIdentity(t, 'player_banks');
  await ensurePgIdentity(t, 'bank_loans');
  // v7.0.67 MERGE: backfill regions.currency_code/exchange_rate DIHAPUS —
  // master sudah punya kedua kolom itu (migrasi mata uang daerah v7.0.46).
  return { ok: true };
}

// v7.0.84 (audit kegunaan): unit militer ke-4 'navy' (Armada Laut) — CHECK
// unit_type di military_units harus mengizinkannya. DB baru sudah benar
// lewat CREATE TABLE di schema(); DB lama (skema < 70) diperbaiki di sini.
// Idempotent: lewati bila 'navy' sudah ada di constraint.
export async function migrateNavyUnit(t) {
  if (isPg) {
    // pg-mem (PG_MEM_TEST=1, hanya untuk pg-test) tidak mengenal
    // pg_constraint/::regclass; lagipula DB pg-mem selalu baru sehingga
    // CREATE TABLE di atas sudah membuat CHECK yang benar — lewati
    // (pola yang sama seperti migrateMaterialTiers).
    if (process.env.PG_MEM_TEST === '1') return;
    // CATATAN: pg_get_constraintdef menulis ulang `IN (...)` menjadi
    // `= ANY (ARRAY[...])` — jangan cocokkan pola `unit_type IN`,
    // cocokkan nama kolom + ada/tidaknya literal 'navy'.
    const checks = await t.sql(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conrelid = 'military_units'::regclass AND contype = 'c'`);
    const olds = checks.filter((row) => /unit_type/.test(row.def || '') && !/'navy'/.test(row.def || ''));
    for (const row of olds) {
      await t.exec(`ALTER TABLE military_units DROP CONSTRAINT "${row.conname}"`);
    }
    const hasNew = checks.some((row) => /unit_type/.test(row.def || '') && /'navy'/.test(row.def || ''));
    if (!hasNew) {
      await t.exec(`ALTER TABLE military_units ADD CONSTRAINT military_units_unit_type_check CHECK (unit_type IN ('infantry','drone','heavy','navy'))`);
    }
  } else {
    const row = await t.one(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'military_units'`);
    if (!row || /'navy'/.test(row.sql || '')) return; // sudah benar / tidak ada
    // SQLite tidak bisa mengubah CHECK — buat ulang tabel (data
    // dipertahankan; tidak ada indeks terpisah di tabel ini).
    await t.exec('ALTER TABLE military_units RENAME TO military_units_old');
    await t.exec(`CREATE TABLE military_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      citizen_id INTEGER NOT NULL REFERENCES citizens(id),
      unit_type TEXT NOT NULL CHECK (unit_type IN ('infantry','drone','heavy','navy')),
      qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
      created_at BIGINT NOT NULL,
      UNIQUE(citizen_id, unit_type)
    )`);
    await t.exec('INSERT INTO military_units (id, citizen_id, unit_type, qty, created_at) SELECT id, citizen_id, unit_type, qty, created_at FROM military_units_old');
    await t.exec('DROP TABLE military_units_old');
  }
}

// ---------- PEMBELIAN TOKO SEKALI-BELI (v8.0.8, skema 71 -> 72) ----------
// Jejak pemenuhan top-up per pemain per produk (POST /api/shop/fulfill):
// SATU baris per pemenuhan (produk yang bisa dibeli berulang pun dicatat
// — jejak audit untuk admin). Guard sekali-beli produk boost permanen
// (once: true di SHOP_BOOSTS) dibaca dari tabel ini DI DALAM transaksi
// pemenuhan, sesudah kunci baris warga (forUpdate) — dua pemenuhan
// paralel untuk pemain yang sama berseri di kunci itu, jadi cek-lalu-
// sisip tidak bisa lolos dua kali. Idempotent (guard hasTable dulu,
// pola migratePlayerBanks — pg-mem melempar NotSupported bila CREATE
// TABLE IF NOT EXISTS jalan saat tabel sudah ada).
export async function migrateShopPurchases(t) {
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  if (!(await hasTable('shop_purchases'))) {
    const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    await t.exec(`CREATE TABLE IF NOT EXISTS shop_purchases (
  id ${id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  product_id TEXT NOT NULL,
  price_rp INTEGER NOT NULL DEFAULT 0 CONSTRAINT ck_shop_purchases_price_nonneg CHECK (price_rp >= 0),
  created_at BIGINT NOT NULL
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_shop_purchases_user_product ON shop_purchases(user_id, product_id, created_at DESC)');
  return { ok: true };
}

// ---------- BOT DEFENSE BAGIAN 2 (skema 74 -> 75) ----------
// Blocklist yang dikelola admin: IP / ID perangkat / email / domain email
// yang DITOLAK saat registrasi (dan saat login, untuk IP/perangkat).
// Pola migrateShopPurchases (hasTable + CREATE TABLE IF NOT EXISTS,
// id dialect-aware). Idempotent: tabel yang sudah ada tidak disentuh.
export async function migrateAdminBlocklist(t) {
  const hasTable = async (name) => {
    if (isPg) {
      const r = await t.one('SELECT 1 AS x FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', ['public', name]);
      return !!r;
    }
    const r = await t.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!r;
  };
  if (!(await hasTable('admin_blocklist'))) {
    const id = isPg ? 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    await t.exec(`CREATE TABLE IF NOT EXISTS admin_blocklist (
  id ${id},
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  CONSTRAINT uq_admin_blocklist_kind_value UNIQUE (kind, value)
)`);
  }
  await t.exec('CREATE INDEX IF NOT EXISTS idx_admin_blocklist_kind_value ON admin_blocklist(kind, value)');
  return { ok: true };
}

// ---------- CHAT DULU SEBELUM MAIN (v8.0.11, skema 72 -> 73) ----------
// Penanda akun terdaftar: citizens.chat_verified_at (epoch ms pesan
// global pertama; 0 = belum terdaftar). Pola migrateOnlineColumns
// (addCol idempotent, pg-mem-safe). Pemain LAMA di-grandfather:
// semua warga yang sudah ada saat migrasi jalan dianggap terdaftar
// sejak mereka dibuat (chat_verified_at = created_at) — hanya akun
// yang dibuat SETELAH migrasi yang wajib chat sekali. Tanpa backfill
// ini 2.300+ pemain lama akan terkunci dari semua aksi game.
// Idempotent: kolom yang sudah ada tidak disentuh; backfill hanya
// menyentuh baris yang masih 0, jadi initDb ulang tidak mengubah apa-apa.
export async function migrateChatVerified(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('citizens', 'chat_verified_at', 'BIGINT NOT NULL DEFAULT 0');
  await t.run('UPDATE citizens SET chat_verified_at = created_at WHERE chat_verified_at = 0 AND created_at > 0');
  return { ok: true };
}

// ---------- CABUT GRANDFATHERING CHAT-GATE (v8.0.12, skema 73 -> 74) ----------
// Perintah pemilik 4 Des 2026 17:31 WIB: pemain LAMA juga wajib chat global
// 1× sejak update ini — grandfathering v8.0.11 dicabut. Migrasi LAMA
// (migrateChatVerified) TIDAK diubah: DB live sudah skema 73, jadi migrasi
// itu tidak akan jalan ulang. Migrasi baru ini hanya me-reset kelompok
// backfill: warga yang chat_verified_at-nya PERSIS = created_at (nilai
// yang ditulis backfill v8.0.11) dikembalikan ke 0. Yang TIDAK ikut di-reset:
//  - warga yang aktivasi lewat chat sungguhan (chat_verified_at = jam pesan
//    > created_at — pesan tidak mungkin terkirim di milidetik yang sama
//    dengan pendaftaran, jadi = created_at hanya mungkin dari backfill);
//  - warga baru yang belum chat (sudah 0);
//  - warga dengan created_at = 0 (tidak pernah kena backfill — guard
//    created_at > 0 di migrasi lama; di sini pun dikecualikan).
// Satu UPDATE, tanpa DDL — pg-mem-safe. Idempotent: jalan kedua tidak
// mengubah apa-apa (yang sudah 0 tidak memenuhi WHERE lagi).
export async function migrateChatVerifiedAll(t) {
  const r = await t.run('UPDATE citizens SET chat_verified_at = 0 WHERE chat_verified_at = created_at AND created_at > 0');
  const n = r?.changes ?? 0;
  console.log(`[migrasi chat-reset] warga lama di-reset (wajib chat 1×): ${n}`);
  return { ok: true, reset: n };
}
export async function migrateV5710ParliamentFirstElection(t) {
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [PARLIAMENT_FIRST_ELECTION_NOW_KEY]);
  if (done) {
    console.log('[migrasi parliament-first-now] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const parRow = await t.one("SELECT value FROM db_meta WHERE key = 'parliament_opens_at'");
  const parOpensAt = parRow && Number.isFinite(Number(parRow.value)) && Number(parRow.value) > 0
    ? Number(parRow.value) : PARLIAMENT_OPENS_AT_DEFAULT;
  const now = Date.now();
  const target = Math.max(parOpensAt, now);
  // Tanpa subquery berkorelasi (pg-mem di test/pg-test.js tidak bisa
  // menyelesaikan referensi `elections.country_id` dari subquery — lihat
  // pg-test crash 28 Nov 2026): ambil daftar negara yang sudah punya
  // pemilu parlemen tertutup + semua pemilu parlemen terjadwal, lalu
  // saring di JS. Semantik sama: hanya pemilu PERTAMA (negara tanpa
  // pemilu tertutup) yang dimajukan.
  const closedRows = await t.sql(
    `SELECT DISTINCT country_id FROM elections WHERE type = 'parliament' AND status = 'closed'`);
  const closedSet = new Set(closedRows.map((r) => Number(r.country_id)));
  const schedRows = await t.sql(
    `SELECT id, country_id, opens_at FROM elections WHERE type = 'parliament' AND status = 'scheduled' ORDER BY id`);
  const rows = schedRows.filter((r) => Number(r.opens_at) > target && !closedSet.has(Number(r.country_id)));
  const skippedClosed = schedRows.filter((r) => closedSet.has(Number(r.country_id))).length;
  const alreadyNow = schedRows.filter((r) => Number(r.opens_at) <= target && !closedSet.has(Number(r.country_id))).length;
  const summary = {
    target, moved: [],
    movedCount: 0, skippedHasClosed: skippedClosed, alreadyNow,
  };
  for (const row of rows) {
    await t.run('UPDATE elections SET opens_at = ?, closes_at = ? WHERE id = ?',
      [target, target + ELECTION_VOTE_MS, row.id]);
    summary.moved.push({ electionId: row.id, countryId: row.country_id, opensAtBefore: row.opens_at, opensAtAfter: target });
  }
  summary.movedCount = summary.moved.length;
  const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [PARLIAMENT_FIRST_ELECTION_NOW_KEY]);
  if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [JSON.stringify(summary), PARLIAMENT_FIRST_ELECTION_NOW_KEY]);
  else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [PARLIAMENT_FIRST_ELECTION_NOW_KEY, JSON.stringify(summary)]);
  console.log(`[migrasi parliament-first-now] dimajukan=${summary.movedCount} sudah-sekarang=${summary.alreadyNow} dilewati-punya-closed=${summary.skippedHasClosed} target=${new Date(target).toISOString()}`);
  return summary;
}

// Migrasikan kolom IP voting (v5.7.8, deteksi voting ganda) untuk database
// lama: election_votes.ip + election_petitions.ip. Idempotent: kolom yang
// sudah ada tidak disentuh. Tabel vote_ip_warnings dibuat lewat schema()
// (CREATE TABLE IF NOT EXISTS) yang jalan di transaksi migrasi yang sama.
async function migrateV5714VoteIp(t) {
  if (isPg) {
    await t.exec('ALTER TABLE election_votes ADD COLUMN IF NOT EXISTS ip TEXT');
    await t.exec('ALTER TABLE election_petitions ADD COLUMN IF NOT EXISTS ip TEXT');
  } else {
    const vCols = await t.sql('PRAGMA table_info(election_votes)');
    if (!new Set(vCols.map((c) => c.name)).has('ip')) await t.exec('ALTER TABLE election_votes ADD COLUMN ip TEXT');
    const pCols = await t.sql('PRAGMA table_info(election_petitions)');
    if (!new Set(pCols.map((c) => c.name)).has('ip')) await t.exec('ALTER TABLE election_petitions ADD COLUMN ip TEXT');
  }
}


// v5.7.25 (skema 34 -> 35) — Partai bercabang per wilayah: wilayah asal partai
// (parties.region_id) + cabang tempat anggota bergabung
// (party_members.region_id). Backfill idempotent bermarker (pola
// wage_rollback_2026_11_28): partai lama ← wilayah ketua saat ini
// (fallback kewarganegaraan/ home_region_id); anggota lama ← wilayah
// anggota saat ini (fallback home_region_id). Run ke-2 dilewati lewat
// penanda — nilai yang sudah terisi tidak pernah diubah (WHERE ... IS NULL).
// Catatan: backfill memakai wilayah anggota SAAT INI — riwayat gabung tidak
// tersimpan, jadi anggota lama yang sudah pindah wilayah tercatat di cabang
// wilayahnya sekarang, bukan wilayah saat ia dulu bergabung.
const PARTY_BRANCHES_KEY = 'party_branches_2026_11_28';

export async function migratePartyBranches(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('parties', 'region_id', 'INTEGER REFERENCES regions(id)');
  await addCol('party_members', 'region_id', 'INTEGER REFERENCES regions(id)');
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [PARTY_BRANCHES_KEY]);
  if (done) {
    console.log('[migrasi party-branches] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  // Backfill per baris (loop JS, BUKAN subquery berkorelasi): pg-mem tidak
  // bisa resolve `parties.leader_id` di dalam subquery UPDATE (pg-test +
  // xp-rollback crash "column parties.leader_id does not exist"), sementara
  // Postgres asli bisa — loop ini jalan di ketiganya (pg-mem, Postgres,
  // SQLite). Caveat tetap: wilayah diambil dari data warga SAAT INI.
  let partiesBackfilled = 0;
  const nullParties = await t.sql('SELECT id, leader_id FROM parties WHERE region_id IS NULL');
  for (const p of nullParties) {
    const leader = await t.one('SELECT region_id, home_region_id FROM citizens WHERE id = ?', [p.leader_id]);
    const r = leader?.region_id ?? leader?.home_region_id;
    if (r !== null && r !== undefined) {
      await t.run('UPDATE parties SET region_id = ? WHERE id = ?', [r, p.id]);
      partiesBackfilled++;
    }
  }
  let membersBackfilled = 0;
  const nullMembers = await t.sql('SELECT party_id, citizen_id FROM party_members WHERE region_id IS NULL');
  for (const m of nullMembers) {
    const c = await t.one('SELECT region_id, home_region_id FROM citizens WHERE id = ?', [m.citizen_id]);
    const r = c?.region_id ?? c?.home_region_id;
    if (r !== null && r !== undefined) {
      await t.run('UPDATE party_members SET region_id = ? WHERE party_id = ? AND citizen_id = ?', [r, m.party_id, m.citizen_id]);
      membersBackfilled++;
    }
  }
  const summary = { partiesBackfilled, membersBackfilled };
  await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [PARTY_BRANCHES_KEY, JSON.stringify(summary)]);
  console.log(`[migrasi party-branches] partai diisi=${summary.partiesBackfilled} anggota diisi=${summary.membersBackfilled}`);
  return summary;
}

// Teman & Sosial (v6.0.3, Squad C): tabel friendships — permintaan teman
// mutual (kedua belah pihak setuju). Pasangan disimpan terurut (a < b) +
// UNIQUE supaya tidak ada baris ganda dua arah (pola country_alliances);
// requested_by = citizen yang mengirim permintaan (tetap tersimpan meski
// pasangan terurut); status 'pending' (menunggu jawaban) | 'accepted'
// (berteman). Tolak / batal / hapus teman = DELETE baris (tanpa status
// 'declined' — jejak tidak diperlukan). Tabel dibuat DI SINI, bukan di
// schema() di atas: schema() jalan SEBELUM migrasi di initDb yang sama,
// jadi CREATE kedua akan menabrak batasan pg-mem #3 (lihat komentar
// chat_read di bawah). Migrasi skema 35 -> 36 (SCHEMA_VERSION dinaikkan
// saat merge ke 6.0.3).
export async function migrateV6Friends(t) {
  await t.exec(`CREATE TABLE IF NOT EXISTS friendships (
    citizen_a_id INTEGER NOT NULL REFERENCES citizens(id),
    citizen_b_id INTEGER NOT NULL REFERENCES citizens(id),
    requested_by INTEGER NOT NULL REFERENCES citizens(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
    created_at BIGINT NOT NULL,
    responded_at BIGINT NOT NULL DEFAULT 0,
    UNIQUE(citizen_a_id, citizen_b_id)
  )`);
  await t.exec('CREATE INDEX IF NOT EXISTS idx_friendships_a ON friendships(citizen_a_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships(citizen_b_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_friendships_requested ON friendships(requested_by, status)');
}

// Jejak baca chat (v5.4.0): tabel chat_read untuk lencana pesan belum dibaca
// di tab chat ala Parlementum. Idempotent (CREATE TABLE IF NOT EXISTS) —
// tanpa backfill: warga lama tanpa baris dianggap belum pernah membaca
// (last_read_at 0), jadi lencana menghitung semua pesan yang ada — itu
// perilaku yang benar untuk ruangan yang memang belum pernah dibuka.
// (v5.4.0) Tabel chat_read dibuat di schema() di atas — tidak ada migrasi
// terpisah: schema() jalan di setiap initDb (CREATE TABLE IF NOT EXISTS),
// jadi DB lama pun mendapat tabelnya. Migrasi CREATE TABLE terpisah justru
// dilarang: CREATE kedua pada tabel yang sudah ada membuat pg-mem crash
// (batasan #3 di header test/pg-test.js) meski di Postgres sungguhan no-op.

// v5.0.0 (28 Nov 2026) — rollback exploit gaji perusahaan.
// AKAR MASALAH: POST /api/companies/:id/job (buka lowongan baru) TIDAK
// ADA batas atas gaji, beda dengan edit upah yang dibatasi 1000 USD —
// lowongan perusahaan bergaji ~5,46e21 (lalu 5,46e27, 5,46e31 — angka
// naik tiap jam karena pemilik mengeditnya naik) lolos, meracuni NILAI
// TERBAIK di halaman Pekerjaan dan mencetak gaji absurd ke pekerja yang
// shift di sana (gaji dulu dicetak sistem, bukan dipotong pemilik).
// PERBAIKAN (v5.0.0): tidak ada lagi batas tetap — gaji maksimal = uang
// (USD) yang sedang dipegang pemilik perusahaan; gaji dipotong dari
// pemilik saat shift; bila pemilik tak mampu bayar, shift gagal.
// ROLLBACK (migrasi ini, skema 23 — dihitung dari TABEL LIVE saat migrasi
// jalan, BUKAN hardcode angka snapshot):
//   (a) CLAWBACK — warga dengan total_salary > $100.000 = eksploiter.
//       Batas sah teoretis 2 hari game: ~28 shift/hari × $1000/shift
//       (cap edit lama) × 2 hari ≈ $56rb — jadi $100rb aman, tidak
//       menyentuh pemain sah. Data live 28 Nov 11:42–11:47 WIB: hanya 2
//       warga di atas $1 jt USD (LIO $2,15e28, kenzz $8,25e30 — keduanya
//       usd == total_salary persis, jadi seluruh USD-nya berasal dari
//       gaji cetak; emas mereka kecil — LIO 215, kenzz ~0 — jadi emas
//       TIDAK disentuh). Kelebihan di atas $100rb ditarik dari saldo USD
//       (clamp ke 0 bila sudah dibelanjakan — sisanya tercatat sebagai
//       tak-terpulihkan); total_salary dikoreksi ke $100rb.
//   (b) CLAMP — SETELAH clawback (supaya memakai saldo pemilik yang
//       sudah dikoreksi): tiap lowongan perusahaan (bukan ADMIN) yang
//       gajinya melebihi USD pemiliknya saat ini diturunkan ke saldo
//       pemilik itu (LEAST). Lowongan ADMIN (bahan mentah) dan lowongan
//       yang gajinya sudah wajar TIDAK disentuh.
// IDEMPOTEN lewat penanda db_meta 'wage_rollback_2026_11_28' + ringkasan
// JSON di penanda yang sama (nama warga + jumlah, tanpa email/ID).
const WAGE_ROLLBACK_KEY = 'wage_rollback_2026_11_28';
// Total gaji sah maksimal dalam 2 hari game (lihat komentar di atas).
const WAGE_ROLLBACK_LEGIT_CAP_USD = 100000;

export async function migrateWageRollback(t) {
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [WAGE_ROLLBACK_KEY]);
  if (done) {
    console.log('[migrasi wage-rollback] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const now = Date.now();
  const summary = {
    jobsChecked: 0, jobsClamped: 0, jobsUnchanged: 0, clamped: [],
    citizensChecked: 0, citizensClawedBack: 0, citizensUnchanged: 0, clawedBack: [],
  };
  // ---- (a) CLAWBACK: tarik kelebihan gaji cetak di atas batas sah. ----
  // URUTAN PENTING: clawback dulu, clamp kemudian — clamp memakai saldo
  // pemilik SETELAH koreksi (bila pemiliknya sendiri eksploiter, gajinya
  // tidak boleh tetap menempel di saldo hasil exploit).
  const citizens = await t.sql(
    `SELECT c.id, c.usd, c.total_salary, u.username AS name
     FROM citizens c LEFT JOIN users u ON u.id = c.user_id
     ORDER BY c.id`);
  for (const row of citizens) {
    summary.citizensChecked++;
    const totalSalary = Number(row.total_salary) || 0;
    if (!(totalSalary > WAGE_ROLLBACK_LEGIT_CAP_USD)) { summary.citizensUnchanged++; continue; }
    const usdBefore = Number(row.usd) || 0;
    const excess = totalSalary - WAGE_ROLLBACK_LEGIT_CAP_USD;
    const deducted = Math.min(excess, usdBefore);
    // Sisa saldo: JANGAN hitung `usdBefore - excess` langsung — untuk
    // saldo raksasa (≥1e16) float64 menelan selisih $100rb (ULP > 100rb)
    // sehingga sisa jadi 0, bukan $100rb. Bila seluruh kelebihan berhasil
    // ditarik (deducted == excess), sisa = (usd − total_gaji) + batas sah:
    // pengurangan dua angka yang sama persis (= 0) lalu + $100rb — tepat.
    // Bila saldo sudah lebih kecil dari kelebihan (sudah dibelanjakan),
    // seluruh sisa ditarik (saldo 0, sisanya tak-terpulihkan).
    const usdAfter = deducted === excess
      ? Math.max(0, Math.round(((usdBefore - totalSalary) + WAGE_ROLLBACK_LEGIT_CAP_USD) * 100) / 100)
      : Math.max(0, Math.round((usdBefore - deducted) * 100) / 100);
    const unrecovered = Math.max(0, excess - deducted);
    await t.run('UPDATE citizens SET usd = ?, total_salary = ? WHERE id = ?', [usdAfter, WAGE_ROLLBACK_LEGIT_CAP_USD, row.id]);
    summary.citizensClawedBack++;
    const name = row.name || ('warga#' + row.id);
    summary.clawedBack.push({ citizen: name, totalSalaryBefore: totalSalary, usdBefore, deducted, usdAfter, unrecovered });
    await t.run(
      'INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
      [row.id, 'SISTEM', 'Koreksi Saldo (Bug Gaji)',
       `Total gajimu ${totalSalary.toLocaleString('id-ID')} USD melebihi batas wajar ${WAGE_ROLLBACK_LEGIT_CAP_USD.toLocaleString('id-ID')} USD untuk 2 hari game — gaji itu berasal dari lowongan bergaji tidak masuk akal (bug: lowongan baru tidak punya batas gaji, dan gaji dulu dicetak sistem). Kelebihan ${deducted.toLocaleString('id-ID')} USD ditarik dari saldomu (saldo sekarang ${usdAfter.toLocaleString('id-ID')} USD)${unrecovered > 0 ? `; ${unrecovered.toLocaleString('id-ID')} USD sudah terlanjur dibelanjakan dan tidak bisa ditarik` : ''}. Total gajimu dikoreksi ke ${WAGE_ROLLBACK_LEGIT_CAP_USD.toLocaleString('id-ID')} USD. Aturan baru (v5.0.0): gaji maksimal = uang yang dipegang pemilik perusahaan, dan gaji dipotong dari pemilik saat shift.`, now]);
  }
  // ---- (b) CLAMP: turunkan gaji lowongan absurd ke saldo pemilik. ----
  const rows = await t.sql(
    `SELECT j.id AS job_id, j.title, j.salary, co.owner_id, c.usd AS owner_usd, u.username AS owner_name
     FROM jobs j JOIN companies co ON co.id = j.company_id
     JOIN citizens c ON c.id = co.owner_id
     LEFT JOIN users u ON u.id = c.user_id
     WHERE j.is_admin = 0 AND j.company_id IS NOT NULL
     ORDER BY j.id`);
  for (const row of rows) {
    summary.jobsChecked++;
    const salary = Number(row.salary) || 0;
    const balance = Number(row.owner_usd) || 0;
    if (!(salary > balance)) { summary.jobsUnchanged++; continue; }
    await t.run('UPDATE jobs SET salary = ? WHERE id = ?', [balance, row.job_id]);
    summary.jobsClamped++;
    const ownerName = row.owner_name || ('warga#' + row.owner_id);
    summary.clamped.push({ job: row.title, owner: ownerName, before: salary, after: balance });
    await t.run(
      'INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
      [row.owner_id, 'SISTEM', 'Upah lowongan dikoreksi (aturan gaji baru)',
       `Upah lowongan "${row.title}" diturunkan dari ${salary.toLocaleString('id-ID')} USD menjadi ${balance.toLocaleString('id-ID')} USD — aturan baru (v5.0.0): gaji maksimal = uang yang sedang kamu pegang. Naikkan lagi setelah uangmu cukup (edit upah di halaman Industri).`, now]);
  }
  const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [WAGE_ROLLBACK_KEY]);
  if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [JSON.stringify(summary), WAGE_ROLLBACK_KEY]);
  else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [WAGE_ROLLBACK_KEY, JSON.stringify(summary)]);
  console.log(`[migrasi wage-rollback] warga dicek=${summary.citizensChecked} ditarik=${summary.citizensClawedBack} tidak-berubah=${summary.citizensUnchanged} | lowongan dicek=${summary.jobsChecked} diturunkan=${summary.jobsClamped} tidak-berubah=${summary.jobsUnchanged}`);
  for (const ex of summary.clawedBack.slice(0, 5)) console.log(`[migrasi wage-rollback] contoh tarik: ${ex.citizen}: total_gaji ${ex.totalSalaryBefore} usd ${ex.usdBefore} -> ditarik ${ex.deducted}, sisa ${ex.usdAfter}, tak-terpulihkan ${ex.unrecovered}`);
  for (const ex of summary.clamped.slice(0, 5)) console.log(`[migrasi wage-rollback] contoh clamp: ${ex.job} (${ex.owner}): ${ex.before} -> ${ex.after}`);
  return summary;
}

// v5.0.1 — Bersihkan lowongan DUPLIKAT (laporan Vincent, Discord #bugs
// 28 Nov 2026): kenzz membuka 9 lowongan "Kerja" identik di perusahaannya
// dengan gaji menanjak (sisa exploit); rollback v5.0.0 men-clamp kesembilan-
// nya ke $100.000 sehingga tampil sebagai kartu-kartu kembar di halaman
// Pekerjaan. Migrasi ini HARUS jalan SETELAH migrateWageRollback — baru
// setelah di-clamp gaji-gaji itu menjadi identik dan bisa dikelompokkan.
// Per grup identik (perusahaan + judul + gaji + jenis + wilayah + level +
// tier, hanya lowongan perusahaan — is_admin = 0): sisakan SATU baris,
// hapus sisanya — TAPI hanya baris yang kursinya kosong (seats_taken = 0)
// DAN tidak sedang dipegang warga mana pun (citizens.job_id). Bila ada
// baris yang sedang dipegang (mis. job 57 milik kenzz), baris itu yang
// dipertahankan. Baris yang kursinya terisi tidak pernah dihapus (tampilan
// kembarnya tetap digabung di klien). Satu notifikasi per pemilik yang
// lowongannya dibersihkan. Idempotent via penanda db_meta.
const JOB_DEDUP_KEY = 'job_dedup_2026_11_28';
export async function migrateJobDedup(t) {
  const done = await t.one('SELECT value FROM db_meta WHERE key = ?', [JOB_DEDUP_KEY]);
  if (done) {
    console.log('[migrasi job-dedup] sudah pernah jalan — dilewati.');
    return { skipped: true };
  }
  const now = Date.now();
  const summary = {
    groupsChecked: 0, groupsCleaned: 0, jobsDeleted: 0, deleted: [], kept: [],
  };
  const rows = await t.sql(
    `SELECT j.id, j.company_id, j.title, j.salary, j.salary_type, j.region_id,
       j.level_min, j.tier, j.seats, j.seats_taken, co.owner_id
     FROM jobs j LEFT JOIN companies co ON co.id = j.company_id
     WHERE j.is_admin = 0 ORDER BY j.id`);
  // Lowongan yang sedang dipegang warga — diambil terpisah (bukan
  // EXISTS berkorelasi) supaya migrasi jalan juga di pg-mem (tes pg-test)
  // yang tidak mendukung subquery berkorelasi dengan alias tabel.
  const heldRows = await t.sql('SELECT DISTINCT job_id FROM citizens WHERE job_id IS NOT NULL');
  const heldIds = new Set(heldRows.map((r) => r.job_id));
  const groups = new Map();
  for (const j of rows) {
    const key = [j.company_id ?? '', j.title, Number(j.salary), j.salary_type, j.region_id, j.level_min, j.tier].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(j);
  }
  const notifiedOwners = new Map();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    summary.groupsChecked++;
    // Penyintas: yang sedang dipegang warga dulu, lalu kursi terisi
    // terbanyak, lalu id terkecil (paling tua).
    const sorted = [...members].sort((a, b) =>
      ((heldIds.has(b.id) ? 1 : 0) - (heldIds.has(a.id) ? 1 : 0)) ||
      ((b.seats_taken || 0) - (a.seats_taken || 0)) ||
      (a.id - b.id));
    const survivor = sorted[0];
    let deletedInGroup = 0;
    for (const j of sorted.slice(1)) {
      if ((j.seats_taken || 0) > 0 || heldIds.has(j.id)) continue; // berisi pemegang — jangan hapus
      await t.run('DELETE FROM jobs WHERE id = ?', [j.id]);
      summary.jobsDeleted++;
      deletedInGroup++;
      summary.deleted.push({ job: j.title, ownerId: j.owner_id ?? null, id: j.id, salary: Number(j.salary) });
    }
    if (deletedInGroup > 0) {
      summary.groupsCleaned++;
      summary.kept.push({ job: survivor.title, id: survivor.id, held: heldIds.has(survivor.id) });
      if (survivor.owner_id != null) {
        notifiedOwners.set(survivor.owner_id, (notifiedOwners.get(survivor.owner_id) || 0) + deletedInGroup);
      }
    }
  }
  for (const [ownerId, n] of notifiedOwners) {
    await t.run(
      'INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
      [ownerId, 'SISTEM', 'Lowongan duplikat dibersihkan',
       `${n} lowongan duplikat di perusahaanmu dihapus — lowongan dengan judul, gaji, dan wilayah yang sama digabung menjadi satu (satu lowongan per grup dipertahankan, termasuk yang sedang dipegang karyawan). Buka lowongan baru yang identik dengan yang sudah terbuka kini ditolak; tambah kursi lewat lowongan yang ada.`, now]);
  }
  const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [JOB_DEDUP_KEY]);
  if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [JSON.stringify(summary), JOB_DEDUP_KEY]);
  else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [JOB_DEDUP_KEY, JSON.stringify(summary)]);
  console.log(`[migrasi job-dedup] grup identik=${summary.groupsChecked} dibersihkan=${summary.groupsCleaned} lowongan dihapus=${summary.jobsDeleted}`);
  return summary;
}

// Tanggal parlemen dibuka (redesain dunia 27 Nov 2026, dipercepat ke
// 28 Nov 2026 20:00 WIB — v5.7.0): disimpan di
// db_meta supaya bisa diubah tanpa deploy; nilai awal = 28 Nov 2026 20:00
// WIB (PARLIAMENT_OPENS_AT_DEFAULT di game.js). Dipakai gate parlemen +
// penjadwalan pemilu parlemen pertama tiap negara.
export async function getParliamentOpensAt() {
  try {
    const row = await one("SELECT value FROM db_meta WHERE key = 'parliament_opens_at'");
    const v = Number(row?.value);
    return Number.isFinite(v) && v > 0 ? v : PARLIAMENT_OPENS_AT_DEFAULT;
  } catch {
    return PARLIAMENT_OPENS_AT_DEFAULT;
  }
}

// Redesain dunia (27 Nov 2026): TIDAK ADA lagi negara awal. Migrasi ini
// MEMBUBARKAN Republik Indonesia di database lama:
//  - baris country id=1 dihapus (kasnya diarsipkan dulu ke treasury_tx
//    sebagai baris 'pembubaran' bernilai negatif, supaya jejaknya ada);
//  - semua wilayah kembali merdeka (regions.country = '', country_id NULL);
//  - politik yang masih berjalan (UU/anggaran/pemakzulan/pemilu milik
//    negara yang dibubarkan) ditutup sebagai gagal — tidak bisa dilanjutkan
//    tanpa negara.
// Idempotent: kolom yang sudah ada tidak disentuh; baris country yang
// sudah tidak ada tidak dihapus dua kali; database BARU (v10) tidak pernah
// punya baris country dari seed, jadi migrasi ini no-op di sana.
async function migrateWorldRedesign(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('country', 'system', "TEXT NOT NULL DEFAULT 'presidensial'");
  await addCol('country', 'founder_id', 'INTEGER');
  await addCol('regions', 'country_id', 'INTEGER REFERENCES country(id)');
  await addCol('laws', 'country_id', 'INTEGER');
  await addCol('budgets', 'country_id', 'INTEGER');
  await addCol('impeachments', 'country_id', 'INTEGER');
  await addCol('elections', 'country_id', 'INTEGER');
  await addCol('treasury_tx', 'country_id', 'INTEGER');
  // Indeks dibuat DI SINI (setelah ADD COLUMN), bukan hanya di schema():
  // schema() jalan SEBELUM migrasi, dan database lama belum punya kolom
  // ini — indeks di schema() akan menggagalkan initDb (pola yang sama
  // seperti migrateOnlineColumns).
  await t.exec('CREATE INDEX IF NOT EXISTS idx_party_seats_country ON party_seats(country_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_country_joins_region ON country_joins(region_id, status)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_regions_country ON regions(country_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_elections_country ON elections(country_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_laws_country ON laws(country_id)');
  await t.exec('CREATE INDEX IF NOT EXISTS idx_treasury_tx_country ON treasury_tx(country_id)');
  // Pembubaran Republik Indonesia. URUTAN PENTING (Postgres menegakkan
  // FK): wilayah dilepas DULU (country='' + country_id=NULL) sebelum baris
  // negara dihapus — sebaliknya DELETE gagal 23503 bila ada wilayah yang
  // masih merujuk negara itu.
  // GATE (perbaikan Tahap 6, v4.0.0): pembubaran HANYA jalan bila negara
  // lama itu masih ada (id=1, nama 'Republik Indonesia'). Tanpa gate ini,
  // UPDATE regions tanpa syarat di bawah akan membubarkan SEMUA negara
  // buatan pemain di SETIAP migrasi penuh (resetVersion + initDb — mis.
  // saat deploy versi baru) — ketahuan saat menguji backfill controller
  // v15: country_id negara uji terhapus sebelum backfill jalan. Negara
  // buatan pemain tidak pernah bisa ber-id 1 + bernama sama persis:
  // sequence id tidak kembali ke 1 setelah baris lama dihapus.
  const old = await t.one("SELECT * FROM country WHERE id = 1 AND name = 'Republik Indonesia'");
  if (old) {
    await t.run("UPDATE regions SET country = '', country_id = NULL");
    const gold = Number(old.treasury) || 0;
    const usd = Number(old.treasury_usd) || 0;
    if (gold > 0) {
      await t.run("INSERT INTO treasury_tx (kind, currency, amount, note, created_at) VALUES ('pembubaran','gold',?,?,?) RETURNING id",
        [-gold, `Pembubaran Republik Indonesia — kas ${gold} emas dihapus (negara dibubarkan, dunia kembali terpecah).`, Date.now()]);
    }
    if (usd > 0) {
      await t.run("INSERT INTO treasury_tx (kind, currency, amount, note, created_at) VALUES ('pembubaran','usd',?,?,?) RETURNING id",
        [-usd, 'Pembubaran Republik Indonesia — kas Rupiah dihapus (negara dibubarkan, dunia kembali terpecah).', Date.now()]);
    }
    await t.run('DELETE FROM country WHERE id = 1');
    await t.run("UPDATE laws SET status = 'failed' WHERE status = 'voting'");
    await t.run("UPDATE budgets SET status = 'failed' WHERE status = 'voting'");
    await t.run("UPDATE impeachments SET status = 'failed' WHERE status = 'voting'");
    await t.run("UPDATE elections SET status = 'closed' WHERE status IN ('scheduled','open')");
  }
}

// Migrasikan kolom gambar artikel (sampul + thumbnail) untuk database
// yang sudah ada: articles.cover / cover_sm (data URL gambar, NULL =
// artikel lama tanpa sampul). Idempotent: kolom yang sudah ada tidak
// disentuh. Pola sama seperti migrateTrainCooldownColumns.
async function migrateArticleImageColumns(t) {
  const addCol = async (table, col, ddl) => {
    if (isPg) {
      await t.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`);
    } else {
      const cols = await t.sql(`PRAGMA table_info(${table})`);
      if (!cols.some((c) => c.name === col)) await t.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };
  await addCol('articles', 'cover', 'TEXT');
  await addCol('articles', 'cover_sm', 'TEXT');
}

// Migrasikan tabel support_tickets lama (tanpa kolom status) ke status
// 'baru'/'dibaca'/'selesai' untuk inbox admin. Idempotent: kolom yang sudah
// ada tidak disentuh.
async function migrateSupportTickets(t) {
  if (isPg) {
    await t.exec("ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'baru'");
  } else {
    const cols = await t.sql('PRAGMA table_info(support_tickets)');
    if (!cols.some((c) => c.name === 'status')) {
      await t.exec("ALTER TABLE support_tickets ADD COLUMN status TEXT NOT NULL DEFAULT 'baru'");
    }
  }
}

// Tambahkan CHECK saldo/qty ke database Postgres yang sudah ada (Neon live).
// Hanya jalan di Postgres sungguhan (bukan pg-mem/SQLite — skema baru sudah
// membawa CHECK inline). Idempotent: constraint yang sudah ada dilewati.
// Satu constraint yang gagal (mis. ada data lama yang melanggar) hanya
// diperingatkan, tidak menggagalkan initDb.
const CHECK_CONSTRAINTS = [
  ['citizens', 'ck_citizens_gold_nonneg', 'gold >= 0'],
  ['citizens', 'ck_citizens_usd_nonneg', 'usd >= 0'],
  ['citizens', 'ck_citizens_energy_nonneg', 'energy >= 0'],
  ['inventory', 'ck_inventory_qty_nonneg', 'qty >= 0'],
  ['market_offers', 'ck_market_offers_qty_pos', 'qty > 0'],
  ['market_offers', 'ck_market_offers_price_pos', 'price > 0'],
  ['market_buy_orders', 'ck_buy_orders_qty_pos', 'qty > 0'],
  ['market_buy_orders', 'ck_buy_orders_price_pos', 'price > 0'],
  ['market_buy_orders', 'ck_buy_orders_filled_nonneg', 'qty_filled >= 0'],
  ['market_buy_orders', 'ck_buy_orders_filled_lte', 'qty_filled <= qty'],
  ['fx_offers', 'ck_fx_offers_qty_gold_nonneg', 'qty_gold >= 0'],
  ['fx_offers', 'ck_fx_offers_qty_filled_nonneg', 'qty_filled >= 0'],
  ['jobs', 'ck_jobs_seats_nonneg', 'seats_taken >= 0'],
  ['jobs', 'ck_jobs_seats_lte', 'seats_taken <= seats'],
  ['wars', 'ck_wars_score_a_nonneg', 'score_a >= 0'],
  ['wars', 'ck_wars_score_d_nonneg', 'score_d >= 0'],
  ['country', 'ck_country_tax_income_range', 'tax_income >= 0 AND tax_income <= 10'],
  ['country', 'ck_country_admin_pay_mult_range', 'admin_pay_mult >= 0.5 AND admin_pay_mult <= 2'],
  ['country', 'ck_country_travel_tickets', 'travel_tickets IN (1, 2)'],
  ['country', 'ck_country_ideology', "ideology IN ('Konservatisme','Sosialisme','Liberalisme','Nasionalisme')"],
  ['country', 'ck_country_system', "system IN ('presidensial','parlementer','imperial','diktator')"],
  ['budgets', 'ck_budgets_amount_range', 'amount >= 50 AND amount <= 500'],
  // v6.0.34 transparansi donasi: backfill untuk tabel leaderboards yang
  // dibuat migrasi lama tanpa CHECK amount (nama constraint SAMA dengan
  // inline CHECK di migrateLeaderboards — migrateChecks melewatinya bila
  // sudah ada + tervalidasi, jadi tidak ada duplikasi).
  ['leaderboards', 'ck_leaderboards_amount_nonneg', 'amount_rp >= 0'],
  // v7.0.1 penegakan hukum: jenis + status pengajuan harus dalam daftar.
  ['law_requests', 'ck_law_requests_kind', "kind IN ('tangkap', 'sita')"],
  ['law_requests', 'ck_law_requests_status', "status IN ('menunggu', 'disetujui', 'ditolak')"],
  ['corruption_acts', 'ck_corruption_acts_amount_pos', 'amount_usd > 0'],
  // v7.0.3 menu Freelance: status pengajuan ambassador harus dalam daftar.
  ['ambassador_applications', 'ck_amb_apps_status', "status IN ('pending', 'approved', 'rejected')"],
  // v7.0.8 denda misi chat: backfill untuk tabel chat_mission_fines yang
  // dibuat migrasi lama tanpa CHECK amount (nama constraint SAMA dengan
  // inline CHECK di migrateChatRoomCounts — migrateChecks melewatinya bila
  // sudah ada + tervalidasi, jadi tidak ada duplikasi).
  ['chat_mission_fines', 'ck_chat_mission_fines_amount_nonneg', 'amount >= 0'],
];
// Tambahkan CHECK saldo/qty ke database Postgres yang sudah ada (Neon live).
// Hanya jalan di Postgres sungguhan (bukan pg-mem/SQLite — skema baru sudah
// membawa CHECK inline). Idempotent: constraint yang sudah ada dilewati.
// Satu constraint yang gagal (mis. ada data lama yang melanggar) hanya
// diperingatkan, tidak menggagalkan initDb.
// Sejak perbaikan advisory lock (27 Nov 2026): hanya dipanggil oleh instance
// yang baru saja bermigrasi (lihat initDb) — bukan tiap cold start — jadi
// tidak ada lagi balapan antar cold start. ADD memakai NOT VALID (tambah
// tanpa memindai tabel: cepat, tidak memblokir tulis lama — dua ALTER
// market_buy_orders di deploy Tahap 5 masing-masing 5–6 detik karena
// validasi sambil memegang AccessExclusiveLock); VALIDATE sesudahnya hanya
// butuh ShareUpdateExclusive (tidak memblokir INSERT/UPDATE/SELECT game).
// Bila VALIDATE gagal (data lama melanggar), constraint tetap NOT VALID dan
// dicoba divalidasi lagi di migrasi versi berikutnya.
async function migrateChecks() {
  if (!isPg || process.env.PG_MEM_TEST === '1') return;
  for (const [table, name, expr] of CHECK_CONSTRAINTS) {
    try {
      // Cek eksistensi + status validasi lewat pg_constraint (aman skema).
      const row = await one(
        `SELECT convalidated FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
         WHERE c.conname = ? AND c.contype = 'c' AND t.relname = ?
         AND t.relnamespace = 'public'::regnamespace`,
        [name, table]);
      if (row) {
        if (!row.convalidated) await exec(`ALTER TABLE "${table}" VALIDATE CONSTRAINT "${name}"`);
        continue;
      }
      await exec(`ALTER TABLE "${table}" ADD CONSTRAINT "${name}" CHECK (${expr}) NOT VALID`);
      await exec(`ALTER TABLE "${table}" VALIDATE CONSTRAINT "${name}"`);
    } catch (e) {
      // 42P07 (duplicate_object): dua instance masih bisa balapan di jendela
      // kecil ini bila keduanya bermigrasi bersamaan — yang kalah mendapat
      // "constraint already exists". Itu hasil idempotent yang diharapkan,
      // bukan masalah: diam saja. Warning hanya untuk kegagalan lain
      // (mis. ada data lama yang melanggar CHECK).
      if (e.code === '42P07' || /already exists/.test(e.message || '')) continue;
      console.warn(`[db] CHECK ${name} dilewati: ${e.message}`);
    }
  }
}

async function seed(t = { one, run }) {
  const now = Date.now();
  const regionCount = await t.one('SELECT COUNT(*) AS c FROM regions');
  if (Number(regionCount.c) === 0) {
    // Kode mata uang daerah dihitung deterministik dari nama (id menaik —
    // yang lebih dulu mendapat kode dasar; lihat regionCurrencyCode).
    const takenCodes = new Set();
    for (const r of REGIONS) {
      const code = regionCurrencyCode(r.name, takenCodes);
      takenCodes.add(code);
      await t.run(
        'INSERT INTO regions (name, type, city_score, capacity, health, education, military, industry, electricity, resource_bonus, currency_code) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
        [r.name, r.type, r.score, 100, 7, 7, 7, 7, 10, r.bonus, code],
      );
    }
  }
  const comCount = await t.one('SELECT COUNT(*) AS c FROM commodities');
  if (Number(comCount.c) === 0) {
    for (const c of COMMODITIES) {
      await t.run('INSERT INTO commodities (name, category, ref_usd, ref_gold) VALUES (?,?,?,?) RETURNING id',
        [c.name, c.category, c.usd, c.gold]);
    }
  }
  // Negara: TIDAK ADA yang di-seed (redesain dunia 27 Nov 2026) — dunia
  // mulai terpecah; negara hanya terbentuk dari aksi pemain (pendirian /
  // unifikasi). Baris country di database LAMA sudah dibubarkan migrasi
  // (migrateWorldRedesign).
  await t.run("INSERT INTO db_meta (key, value) VALUES ('parliament_opens_at', ?) ON CONFLICT(key) DO NOTHING",
    [String(PARLIAMENT_OPENS_AT_DEFAULT)]);
  // Lowongan ADMIN: pastikan semuanya ada (idempotent — DB lama yang
  // hanya punya 6 lowongan lama ikut dilengkapi 12 lowongan baru di sini).
  await ensureAdminJobs(t);
  // Lowongan penegak hukum (v7.0.1): satu per wilayah × peran.
  await ensureLawJobs(t); // t = transaksi migrasi (punya one/run/sql)
  const world = await t.one('SELECT * FROM world WHERE id = 1');
  if (!world) {
    await t.run('INSERT INTO world (id, day, last_tick_date) VALUES (1,1,?) RETURNING id',
      [new Date().toISOString().slice(0, 10)]);
  }
  // Pengumuman pertama (Update #1, Tahap 4): di-seed sekali saat tabel
  // masih kosong, supaya langsung tampil setelah deploy ini.
  const annCount = await t.one('SELECT COUNT(*) AS c FROM announcements');
  if (Number(annCount.c) === 0) {
    await t.run('INSERT INTO announcements (title, body, created_at, created_by) VALUES (?,?,?,NULL) RETURNING id',
      [ANNOUNCEMENT_TAHAP4_TITLE, ANNOUNCEMENT_TAHAP4_BODY, now]);
  }
  // Pengumuman kedua (Update #2, Tahap 5): di-seed sekali saat judulnya
  // belum ada. Dipakai juga sebagai penanda bahwa migrasi Tahap 5 sudah
  // berjalan di database ini.
  const ann2 = await t.one('SELECT id FROM announcements WHERE title = ?', [ANNOUNCEMENT_TAHAP5_TITLE]);
  if (!ann2) {
    await t.run('INSERT INTO announcements (title, body, created_at, created_by) VALUES (?,?,?,NULL) RETURNING id',
      [ANNOUNCEMENT_TAHAP5_TITLE, ANNOUNCEMENT_TAHAP5_BODY, now]);
  }
}
