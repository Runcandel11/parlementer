// Parlementer — cek nama negara selamat dari migrasi ulang (bug #81).
// Dijalankan sebagai proses terpisah oleh test/nama-negara-dom.js
// dengan DATABASE_PATH menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-nama-negara-migrate.db node test/nama-negara-check.mjs
// Bug #81 (Vincent, 1 Des 2026): negara dinamai "KERAJAAN MALAKA" —
// notifikasi "Negaramu kini bernama ..." terkirim — tapi profil negara
// kembali tampil "BELUM DINAMAI" setelah deploy v7.0.46.
// Akar penyebab: migrateV570Columns (src/db.js) menjalankan
//   UPDATE country SET name = NULL WHERE name IS NOT NULL
// di SETIAP migrasi ulang (skema berubah) — reset satu-kali v5.7.0 itu
// tidak pernah di-gate, jadi tiap deploy yang menaikkan SCHEMA_VERSION
// menghapus SEMUA nama negara yang sudah ditetapkan parlemen/presiden.
// Cek ini meniru restart deploy: beri nama dua negara, paksa jalur
// migrasi lambat (schema_version 63 -> 60), initDb() lagi, lalu pastikan
// kedua nama MASIH ada (dan skema kembali 63).
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import fs from 'node:fs';
import { testDbPath } from './test-env.js';

const DB_PATH = process.env.DATABASE_PATH || testDbPath('/tmp/parlementer-nama-negara-migrate.db');

// Hapus file DB DULU, baru import db.js — koneksi SQLite dibuka di
// import (module-level), jadi menghapus sesudah import merusak koneksi
// (file ter-unlink saat masih terbuka). Pola yang sama dipakai
// runMigrationCheck() di test/*-dom.js (hapus sebelum spawn).
for (const suffix of ['', '-wal', '-shm']) { try { fs.rmSync(DB_PATH + suffix, { force: true }); } catch {} }
const { initDb, one, run, sql, closeDb } = await import('../src/db.js');

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

try {
  await initDb();
  const ver0 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Skema awal: schema_version = 70 setelah initDb pertama', ver0?.value === '70', `value=${ver0?.value}`);
  // Dua negara bernama (tiruan keadaan live: satu dinamai langsung oleh
  // presiden/pendiri, satu lewat mosi parlemen — keduanya tersimpan di
  // country.name yang sama).
  const region = (await sql('SELECT * FROM regions ORDER BY id ASC LIMIT 1'))[0];
  const region2 = (await sql('SELECT * FROM regions ORDER BY id ASC LIMIT 1 OFFSET 1'))[0];
  check('Seed: ada wilayah untuk ibu kota', !!region && !!region2, `r1=${region?.name} r2=${region2?.name}`);
  const mkCitizen = async (email, username, home) => {
    const u = await run('INSERT INTO users (email, username, pass_hash, created_at) VALUES (?,?,?,?) RETURNING id', [email, username, 'x', Date.now()]);
    const c = await run('INSERT INTO citizens (user_id, usd, home_region_id, region_id, created_at) VALUES (?,?,?,?,?) RETURNING id',
      [u.id, 500, home, home, Date.now()]);
    return c.id;
  };
  const founder1 = await mkCitizen('nama1@test.local', 'pendiri_malaka', region.id);
  const founder2 = await mkCitizen('nama2@test.local', 'pendiri_nusantara', region2.id);
  const c1 = await run(
    'INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES (?,?,?,?,?,?,0,0,2,1,2,2) RETURNING id',
    ['KERAJAAN MALAKA', 'Sosialisme', 'diktator', founder1, region.name, '2026-12-01']);
  const c2 = await run(
    'INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES (?,?,?,?,?,?,0,0,2,1,2,2) RETURNING id',
    ['REPUBLIK NUSANTARA', 'Sosialisme', 'presidensial', founder2, region2.name, '2026-12-01']);
  await run('UPDATE regions SET country_id = ? WHERE id = ?', [c1.id, region.id]);
  await run('UPDATE regions SET country_id = ? WHERE id = ?', [c2.id, region2.id]);
  const before = await sql('SELECT id, name FROM country WHERE name IS NOT NULL ORDER BY id');
  check('Nama tersimpan sebelum restart: 2 negara bernama', before.length === 2 && before.some((x) => x.name === 'KERAJAAN MALAKA') && before.some((x) => x.name === 'REPUBLIK NUSANTARA'),
    before.map((x) => x.name).join(', ') || '(kosong)');

  // Tiru deploy berikutnya: skema naik (63 -> 60 di db_meta) supaya
  // initDb menempuh jalur migrasi lambat — persis yang terjadi saat
  // v7.0.46 live (skema 59 -> 60).
  await run("UPDATE db_meta SET value = '60' WHERE key = 'schema_version'");
  await initDb();
  const ver1 = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Skema kembali 67 setelah migrasi ulang', ver1?.value === '70', `value=${ver1?.value}`);
  const after = await sql('SELECT id, name FROM country WHERE id IN (?,?) ORDER BY id', [c1.id, c2.id]);
  check('Nama selamat dari migrasi ulang: KERAJAAN MALAKA masih ada', after[0]?.name === 'KERAJAAN MALAKA', `name=${after[0]?.name ?? 'NULL'}`);
  check('Nama selamat dari migrasi ulang: REPUBLIK NUSANTARA masih ada', after[1]?.name === 'REPUBLIK NUSANTARA', `name=${after[1]?.name ?? 'NULL'}`);
  const named = await one('SELECT COUNT(*) AS n FROM country WHERE name IS NOT NULL');
  check('Tidak ada nama lain yang hilang (total negara bernama = 2)', Number(named?.n) === 2, `n=${named?.n}`);
} catch (e) {
  console.error('[nama-negara-check] ERROR:', e);
  failed++;
} finally {
  try { await closeDb(); } catch {}
}

console.log(`\n[nama-negara-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
