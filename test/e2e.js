// Parlementer — tes end-to-end (SQLite lokal, DB sekali pakai di /tmp).
// Alur: daftar → login → klaim → latih → lamar kerja → shift → pasar (jual/beli)
// → makan → valas → perjalanan → chat → lapor → aturan (partai level 10, min. penawaran).
// Jalankan: npm test   (atau: node test/e2e.js)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ONLINE_WINDOW_MS, isOnline, formatLastSeenId, onlineStatus, xpForLevel, trainCooldownMs, CITY_INDEX_WEIGHTS } from '../src/game.js';
import { testPort, testDbPath, explicitPort } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

// Port + DB per lane (test-env.js): tanpa TEST_LANE sama seperti dulu
// (3456 + /tmp/parlementer-e2e.db); TEST_LANE=N menggeser port +N×100 dan
// DB jadi -laneN, sehingga beberapa e2e bisa jalan BARENG tanpa flock —
// dulu semua e2e antre satu-satu karena port+DB tetap (keluhan 3 Des
// 21:16 WIB: e2e lemot karena antrean lock). Override eksplisit:
// TEST_E2E_PORT / TEST_E2E_DB.
const PORT = explicitPort('TEST_E2E_PORT') ?? testPort(3456);
const DB_PATH = process.env.TEST_E2E_DB || testDbPath('/tmp/parlementer-e2e.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.65';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round(n * 100) / 100; // [72] v7.0.1: asersi pajak (2 desimal, sama seperti server)
// v7.0.48: saldo tersimpan dalam UNIT LOKAL mata uang daerah; di kurs 1
// (keadaan e2e — tick tidak jalan kecuali dipaksa, kurs default 1),
// 1 USD acuan = 18.300 unit lokal. toLocal(X) = saldo lokal setara X USD.
const toLocal = (usd) => usd * 18300;
// v7.0.48: harga pasar diketik dalam unit lokal penjual/pembeli — kirim
// harga X USD acuan sebagai X × 18300 ÷ kurs domisili saat ini (kurs
// bergerak tiap tick yang dipaksa, jadi baca kurs dulu, jangan hardcode).
const localPrice = async (client, usd) => {
  const me = (await client.get('/api/me')).data;
  const rate = me.regionCurrency?.rate || 1;
  return Math.round(usd * 18300 / rate);
};
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
function eq(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

// v6.0.31: pendirian/upgrade perusahaan butuh bahan konstruksi
// (10x Besi Mentah + 10x Kayu + 10x Batu Bara + 10x Bahan Bangunan +
// 10x Elektronik T1 per tingkat; Bahan Bangunan masuk sejak v7.0.81,
// Elektronik sejak v7.0.95).
function seedBuildMaterials(db, citizenId, qty) {
  for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
    const row = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm);
    if (!row) throw new Error('commodity tidak ada: ' + nm);
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(citizenId, row.id, qty, qty);
  }
}

class Client {
  constructor() { this.cookie = ''; this.extraHeaders = {}; }
  async req(method, p, body) {
    const res = await fetch(BASE + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...this.extraHeaders, ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    let data = null;
    const text = await res.text();
    try { data = JSON.parse(text); } catch { data = { _raw: text }; }
    return { status: res.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  patch(p, b) { return this.req('PATCH', p, b || {}); }
  delete(p) { return this.req('DELETE', p); }
}

async function main() {
  // PENJAGA server-stale (PR #16): bila port SUDAH menjawab /api/world
  // SEBELUM kita spawn, itu server yatim dari run lama — gagal cepat
  // dengan pesan jelas, JANGAN lanjut bicara ke server yang salah.
  // Tanpa penjaga ini: DB di-unlink, spawn gagal (EADDRINUSE), tapi
  // probe kesiapan tetap dijawab server lama — tes jalan melawan DB
  // lama/kotor lalu crash "no such table: citizens" padahal kode benar
  // (kena 2×: e2e PR #16 lane 1 + e2e jeda-minum, 3 Des 2026).
  try {
    const r = await fetch(BASE + '/api/world', { signal: AbortSignal.timeout(2000) });
    if (r.ok) {
      console.error(`[e2e] GAGAL: server lama masih jalan di port ${PORT} (menjawab /api/world) — matikan dulu server yatim itu via PID-nya (JANGAN pkill massal "node server.js", itu membunuh server lane lain), lalu jalankan lagi.`);
      process.exit(1);
    }
  } catch (e) {
    if (e?.name !== 'AbortError' && e?.cause?.code !== 'ECONNREFUSED' && !String(e).includes('fetch failed')) throw e;
    // Port bebas (ECONNREFUSED/timeout) — lanjut seperti biasa.
  }

  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[e2e] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  async function startServer() {
    server = spawn('node', ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'e2e-test-secret', ADMIN_BOOTSTRAP_CODE: 'e2e-bootstrap-code', ADINPLAY_PROPERTY_ID: 'e2e-test-property', ADSENSE_BANNER_SLOT: 'e2e-test-banner-slot', AUTO_WORK_INTERVAL_MS: '500' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', (d) => { serverLog += d; });
    server.stderr.on('data', (d) => { serverLog += d; });
    // Tunggu server siap.
    let ready = false;
    for (let i = 0; i < 40 && !ready; i++) {
      await sleep(500);
      try { const r = await fetch(BASE + '/api/world'); ready = r.ok; } catch {}
    }
    return ready;
  }
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  process.on('exit', stop);

  const ready = await startServer();
  check('Server menyala & /api/world merespons', ready);
  if (!ready) { console.log(serverLog); process.exit(1); }

  const A = new Client();
  const B = new Client();

  console.log('\n[1] Auth — daftar & login (email + password)');
  let r = await A.post('/api/auth/register', { email: 'warga1@test.local', password: 'rahasia123', username: 'warga_satu' });
  check('Daftar warga A berhasil (201)', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('Cookie sesi diterima setelah daftar', !!A.cookie);
  r = await A.post('/api/auth/register', { email: 'warga1@test.local', password: 'rahasia123', username: 'warga_dua' });
  check('Email duplikat ditolak (400)', r.status === 400, r.data.error || '');
  r = await A.post('/api/auth/register', { email: 'bukan-email', password: 'rahasia123', username: 'warga_tiga' });
  check('Format email tidak valid ditolak (400)', r.status === 400);
  r = await A.post('/api/auth/register', { email: 'warga3@test.local', password: 'abc', username: 'warga_tiga' });
  check('Password < 6 karakter ditolak (400)', r.status === 400);
  const A2 = new Client();
  r = await A2.post('/api/auth/login', { email: 'warga1@test.local', password: 'salah123' });
  check('Login password salah ditolak (400)', r.status === 400);
  r = await A2.post('/api/auth/login', { email: 'warga1@test.local', password: 'rahasia123' });
  check('Login email+password berhasil', r.status === 200 && r.data.ok);
  A.cookie = A2.cookie;

  console.log('\n[2] Dashboard warga baru');
  r = await A.get('/api/me');
  const me0 = r.data.citizen;
  check('Level 1, XP 0, energi 100', me0.level === 1 && me0.xp === 0 && me0.energy === 100, `level=${me0.level} xp=${me0.xp} energi=${me0.energy}`);
  check('Paket awal: 50 emas, 500 USD (9.150.000 lokal @ kurs 1)', me0.gold === 50 && me0.usd === toLocal(500), `emas=${me0.gold} usd=${me0.usd}`);
  check('Wilayah awal adalah salah satu wilayah yang ada (acak, bukan hardcode)', (await A.get('/api/regions')).data.regions.some((x) => x.id === me0.region_id), `region=${r.data.region.name} (id ${me0.region_id})`);
  check('Populasi dunia = 1 (tanpa bot)', r.data.population === 1, `populasi=${r.data.population}`);
  check('Tidak ada perang aktif', r.data.activeWars.length === 0);
  check('Tidak ada UU sedang divoting', r.data.votingLaws.length === 0);
  check('Tidak ada mosi sedang divoting (v5.7.15)', Array.isArray(r.data.votingMotions) && r.data.votingMotions.length === 0);
  r = await A.get('/api/inventory');
  const inv = r.data.items;
  check('Inventaris awal: 3 Makanan, 3 Senjata, 3 Tiket T1',
    inv.length === 3 && inv.every((i) => i.qty === 3 && i.tier === 1),
    inv.map((i) => `${i.name}×${i.qty}`).join(', '));

  console.log('\n[3] Klaim pasokan harian');
  r = await A.post('/api/claim');
  check('Klaim berhasil: +5 emas, +50 USD, +80 XP (level 1–9 ×2)', r.status === 200 && r.data.reward.gold === 5 && r.data.reward.usd === 50 && r.data.reward.xp === 80);
  r = await A.post('/api/claim');
  check('Klaim kedua di hari yang sama ditolak', r.status === 400);
  r = await A.get('/api/me');
  check('Saldo setelah klaim: 55 emas, 550 USD (10.065.000 lokal), XP 80 (level 1–9 ×2)', r.data.citizen.gold === 55 && r.data.citizen.usd === toLocal(550) && r.data.citizen.xp === 80);

  console.log('\n[4] Latihan atribut');
  r = await A.post('/api/train', { attr: 'str' });
  check('Latih Kekuatan berhasil (biaya 1 emas)', r.status === 200 && r.data.cost === 1 && r.data.level === 1);
  r = await A.get('/api/me');
  check('Emas 64, Kekuatan 1, Level 2, XP 20 (klaim 80 + latih 40 = 120 → naik level +10 emas)', r.data.citizen.gold === 64 && r.data.citizen.attr_str === 1 && r.data.citizen.level === 2 && r.data.citizen.xp === 20);

  console.log('\n[5] Pekerjaan ADMIN (dibayar bahan mentah) & shift');
  r = await A.get('/api/jobs');
  const adminJobs = r.data.jobs.filter((j) => j.is_admin === 1);
  check('Ada 18 lowongan ADMIN (satu per wilayah, Kepri 2)', adminJobs.length === 18, `ditemukan ${adminJobs.length}`);
  check('Lowongan ADMIN ada di semua 17 wilayah',
    new Set(adminJobs.map((j) => j.region_id)).size === 17,
    `wilayah=${[...new Set(adminJobs.map((j) => j.region_id))].length}`);
  check('Semua lowongan ADMIN tanpa batas kursi (seats 1.000.000)',
    adminJobs.every((j) => j.seats === 1000000), `seats=${[...new Set(adminJobs.map((j) => j.seats))].join(',')}`);
  check('Semua lowongan ADMIN dibayar bahan mentah (bukan USD)',
    adminJobs.every((j) => j.salary_type === 'goods' && j.resource && j.pay_qty > 0),
    adminJobs.map((j) => `${j.title}:${j.resource}×${j.pay_qty}`).join(', '));
  check('Nilai setara terbaik 70 USD (Agen KPK v7.0.1, dulu 48)', r.data.stats.best === 70, `best=${r.data.stats.best}`);
  const job = adminJobs.find((j) => j.title === 'Pekerja Gudang Pelabuhan');
  check('Lowongan "Pekerja Gudang Pelabuhan" ada (44× Besi Mentah, Kepulauan Riau)', !!job && job.resource === 'Besi Mentah' && job.pay_qty === 44);
  // Melamar mensyaratkan warga berada di wilayah lowongan — sejak Tahap 5
  // wilayah lahir acak, jadi A bepergian dulu bila belum di sana.
  const meA5 = await A.get('/api/me');
  if (meA5.data.citizen.region_id !== job.region_id) {
    r = await A.post('/api/regions/travel', { region_id: job.region_id });
    check('A bepergian ke wilayah lowongan (biaya 1 Tiket)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    // Waktu tempuh (27 Nov 2026): perjalanan belum tiba — paksa tiba
    // dengan memundurkan jam tiba di DB, lalu /api/me menyelesaikan
    // kedatangan. Lamaran mensyaratkan warga BERADA di wilayah lowongan.
    const db5 = new DatabaseSync(DB_PATH);
    db5.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meA5.data.citizen.id);
    db5.close();
    r = await A.get('/api/me');
    check('A tiba di wilayah lowongan setelah waktu tempuh', r.data.citizen.region_id === job.region_id, `region=${r.data.region?.name}`);
  }
  r = await A.post('/api/jobs/apply', { job_id: job.id });
  check('Lamar pekerjaan berhasil', r.status === 200 && r.data.ok);
  r = await A.post('/api/jobs/shift');
  // Tahap 6: hari 1 = minggu Panen Raya — upah ADMIN +20%, jadi bayaran
  // = effectiveQty (52), bukan pay_qty dasar (44). effectiveQty dari
  // /api/jobs adalah angka yang sama dengan yang dibayarkan shift.
  check(`Shift selesai: dibayar ${job.effectiveQty}× Besi Mentah (panen +20%)`, r.status === 200 && r.data.goods === `${job.effectiveQty}× Besi Mentah`, `goods=${r.data.goods}`);
  // Conversion tracking (v5.3.0): shift pertama A menandai firstShift=true.
  check('Shift pertama A: firstShift=true (pemicu event mulai_bermain)', r.data.firstShift === true, `firstShift=${r.data.firstShift}`);
  r = await A.get('/api/me');
  check('Energi 0 setelah shift, USD tetap 550 (10.065.000 lokal, tanpa gaji uang)', r.data.citizen.energy === 0 && eq(r.data.citizen.usd, toLocal(550)), `energi=${r.data.citizen.energy} usd=${r.data.citizen.usd}`);
  r = await A.get('/api/inventory');
  const besi = r.data.items.find((i) => i.name === 'Besi Mentah');
  check(`Inventaris: ${job.effectiveQty}× Besi Mentah T1 dari shift`, besi && besi.qty === job.effectiveQty && besi.tier === 1, `besi=${besi?.qty}`);
  // Shift kedua A (energi diisi ulang lewat DB): firstShift=false — event
  // 'mulai_bermain' tidak fire lagi. Shift ini memberi +40 XP (level 1–9
  // ×2): A mencapai 100 XP → naik ke Level 3 (+15 emas v5.7.3) — emas A
  // jadi 79 sebelum [6b] mengembalikannya (goldA6b dibaca dinamis, jadi
  // [8] ikut berubah: 78, bukan 53).
  {
    const db5c = new DatabaseSync(DB_PATH);
    db5c.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(100, Date.now(), meA5.data.citizen.id);
    db5c.close();
  }
  r = await A.post('/api/jobs/shift');
  check('Shift kedua A: firstShift=false', r.status === 200 && r.data.firstShift === false, `status=${r.status} firstShift=${r.data.firstShift}`);

  console.log('\n[6] Pasar — mulai kosong (tanpa bot)');
  r = await A.get('/api/market?scope=local');
  check('Pasar lokal: 0 penawaran', r.data.stats.offers === 0, `offers=${r.data.stats.offers}`);
  check('19 komoditas terdaftar (15 + Bensin/Pertamax/Avtur v7.0.1/v7.0.26; Bahan Bakar dihapus v7.0.84; Pakaian v8.0.53)', r.data.commodities.length === 19);
  r = await A.get('/api/market?scope=global');
  check('Pasar Global: 0 penawaran', r.data.stats.offers === 0);
  const makanan = r.data.commodities.find((c) => c.name === 'Makanan');

  console.log('\n[6b] Redesain dunia — dunia terpecah, dirikan negara (Nusantara)');
  // Dunia baru TANPA negara: 0 negara, semua wilayah merdeka, parlemen
  // terkunci sampai 2 Des 2026 (countdown di HUD).
  r = await A.get('/api/world');
  check('Dunia baru: 0 negara', r.data.countries === 0, `countries=${r.data.countries}`);
  r = await A.get('/api/regions');
  check('Semua 17 wilayah merdeka (tanpa negara)', r.data.regions.every((x) => x.country_name == null && x.country_id == null), JSON.stringify(r.data.regions.map((x) => x.country_name)));
  r = await A.get('/api/country');
  check('A belum bernegara (country null)', r.data.country === null, JSON.stringify(r.data.country));
  check('Halaman Negara menampilkan aturan pembentukan (Level 10 + 100 emas)', r.data.formationRules?.minLevel === 10 && r.data.formationRules?.costGold === 100, JSON.stringify(r.data.formationRules));
  check('Halaman Negara menampilkan 4 ideologi + 4 sistem pemerintahan', (r.data.ideologies || []).length === 4 && (r.data.systems || []).length === 4, `ideologi=${(r.data.ideologies || []).length} sistem=${(r.data.systems || []).length}`);
  // v5.7.5: 28 Nov 2026 20:00 WIB sudah lewat di waktu nyata — skenario
  // "parlemen terkunci" dibuat deterministik dengan menggeser
  // parliament_opens_at ke 1 jam ke depan, lalu dikembalikan (pola [28e]).
  const dbLock = new DatabaseSync(DB_PATH);
  const lockedOpensAt = Date.now() + 3600000;
  dbLock.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(lockedOpensAt));
  const parlOpen = false; // skenario terkunci deterministik
  r = await A.get('/api/parliament');
  check('Parlemen terkunci (dibuka 1 jam lagi)', r.data.parliamentOpen === false && r.data.parliamentOpensAt === lockedOpensAt, `open=${r.data.parliamentOpen} opensAt=${r.data.parliamentOpensAt}`);
  check('Tanpa negara: pajak 0%, upah ×1, perjalanan 1 tiket', r.data.effects?.taxIncome === 0 && r.data.effects?.adminPayMult === 1 && r.data.effects?.travelTickets === 1, JSON.stringify(r.data.effects));
  r = await A.post('/api/parliament/law', { title: 'UU Tes Terkunci', content: 'Isi undang-undang tes.', kind: 'general' });
  check(parlOpen ? 'Usul UU setelah parlemen dibuka TIDAK ditolak 403 (masuk validasi)' : 'Usul UU sebelum parlemen dibuka ditolak 403', parlOpen ? r.status !== 403 : r.status === 403, `status=${r.status}`);
  r = await A.post('/api/country/budget', { kind: 'claim', amount: 100 });
  check('Usul anggaran sebelum parlemen dibuka ditolak 403', r.status === 403, `status=${r.status}`);
  dbLock.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run('1795870800000');
  dbLock.close();
  // Negatif pembentukan negara (A Level 3, emas 79).
  r = await A.post('/api/countries', { name: 'Nusantara', ideology: 'Konservatisme', system: 'presidensial' });
  check('Dirikan negara di Level 3 ditolak (butuh Level 10)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  const db6b = new DatabaseSync(DB_PATH);
  const meA6b = (await A.get('/api/me')).data.citizen;
  const goldA6b = meA6b.gold;
  // Ibu kota Nusantara = wilayah ASAL A (home_region_id) — dicatat untuk
  // [22]/[22d]/[28] yang dulu hardcode region 1 sebagai ibu kota.
  const nusantaraCapitalId = meA6b.home_region_id;
  // Ibu kota = wilayah ASAL A (home_region_id) — pendirian negara
  // mengikuti kewarganegaraan, bukan lokasi kunjungan saat ini.
  const regionA6b = (await A.get('/api/me')).data.homeRegion.name;
  db6b.prepare('UPDATE citizens SET level = 10 WHERE id = ?').run(meA6b.id);
  r = await A.post('/api/countries', { name: 'Nusantara', ideology: 'Konservatisme', system: 'presidensial' });
  check('Dirikan negara dengan emas <100 ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  db6b.prepare('UPDATE citizens SET gold = 200 WHERE id = ?').run(meA6b.id);
  r = await A.post('/api/countries', { name: 'Nusantara', ideology: 'Anarkisme', system: 'presidensial' });
  check('Ideologi tidak dikenal ditolak', r.status === 400, `status=${r.status}`);
  r = await A.post('/api/countries', { name: 'Nusantara', ideology: 'Konservatisme', system: 'monarki' });
  check('Sistem tidak dikenal ditolak', r.status === 400, `status=${r.status}`);
  r = await A.post('/api/countries', { name: 'Nusantara', ideology: 'Konservatisme', system: 'presidensial' });
  check('A mendirikan negara (Level 10 + 100 emas)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const nusantaraId = r.data.countryId;
  r = await A.get('/api/country');
  check('Negara baru tanpa nama: tampil "Belum Dinamai" (nama ditetapkan parlemen)', r.data.country?.name === 'Belum Dinamai' && r.data.country?.nameUnset === true, JSON.stringify(r.data.country));
  // Simulasi nama yang ditetapkan parlemen — supaya seksi-seksi berikut
  // (yang memakai label 'Nusantara') tidak berubah; mosi nama diuji [40].
  db6b.prepare("UPDATE country SET name = 'Nusantara' WHERE id = ?").run(nusantaraId);
  check('Emas A berkurang 100 (200 → 100)', (await A.get('/api/me')).data.citizen.gold === 100);
  r = await A.post('/api/countries', { name: 'Negara Kedua', ideology: 'Konservatisme', system: 'presidensial' });
  check('Wilayah sudah bernegara tidak bisa mendirikan negara lagi', r.status === 400, `status=${r.status}`);
  r = await A.get('/api/country');
  check('A kini warga Nusantara', r.data.country?.name === 'Nusantara', JSON.stringify(r.data.country));
  check('Ibu kota = wilayah asal A', r.data.country?.capital === regionA6b, `capital=${r.data.country?.capital} wilayah=${regionA6b}`);
  r = await A.get('/api/countries');
  check('Dunia kini 1 negara', (r.data.countries || []).length === 1, `countries=${(r.data.countries || []).length}`);
  r = await A.get('/api/regions');
  const capRegion = r.data.regions.find((x) => x.name === regionA6b);
  check('Wilayah ibu kota bernegara, 16 wilayah lain tetap merdeka', capRegion?.country_name === 'Nusantara' && r.data.regions.filter((x) => x.country_name == null).length === 16, `merdeka=${r.data.regions.filter((x) => x.country_name == null).length}`);
  // Pemilu pertama terjadwal otomatis (DB): presiden +7 hari, parlemen
  // paling cepat 28 Nov 2026 20:00 WIB.
  const elPres = db6b.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(nusantaraId);
  const elParl = db6b.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(nusantaraId);
  check('Pemilu presiden terjadwal +7 hari', !!elPres && Math.abs(elPres.opens_at - (Date.now() + 7 * 86400000)) < 60000, `opens_at=${elPres?.opens_at}`);
  check('Pemilu parlemen terjadwal paling cepat 28 Nov 2026 20:00 WIB', !!elParl && elParl.opens_at >= 1795870800000, `opens_at=${elParl?.opens_at}`);
  check('Negara baru: presiden kosong (dipilih lewat pemilu)', db6b.prepare('SELECT president_id FROM country WHERE id = ?').get(nusantaraId).president_id === null);
  // Kembalikan Level + emas A seperti sebelum [6b] agar [8]/[11] tidak
  // berubah (Level 1, emas awal).
  db6b.prepare('UPDATE citizens SET level = 1, gold = ? WHERE id = ?').run(goldA6b, meA6b.id);
  db6b.close();

  console.log('\n[7] Pasar — aturan & transaksi jual/beli');
  r = await A.post('/api/market/sell', { scope: 'local', commodity_id: makanan.id, tier: 1, qty: 3, price: toLocal(9) });
  check('Jual < 10 unit ditolak (minimum penawaran)', r.status === 400, r.data.error || '');
  // Daftarkan penjual B, beri stok lewat DB tes (setup tes, bukan jalur produksi).
  r = await B.post('/api/auth/register', { email: 'warga2@test.local', password: 'rahasia123', username: 'warga_dua' });
  check('Daftar warga B berhasil', r.status === 200);
  const meB = await B.get('/api/auth/me');
  const db = new DatabaseSync(DB_PATH);
  const comRow = db.prepare('SELECT id FROM commodities WHERE name = ?').get('Makanan');
  db.prepare('UPDATE inventory SET qty = qty + 17 WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').run(meB.data.citizen.id, comRow.id);
  db.close();
  // Redesain dunia: B lahir di wilayah acak (merdeka, pajak 0%) — pindah
  // B ke wilayah asal A (Nusantara) agar pajak penjual 2% berlaku di bawah
  // ini. Pajak mengikuti KEWARGANEGARAAN (home_region_id), jadi keduanya
  // disetel; pasar sendiri tidak dibatasi wilayah.
  const db7 = new DatabaseSync(DB_PATH);
  const regionA7 = (await A.get('/api/me')).data.citizen.home_region_id;
  db7.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(regionA7, regionA7, meB.data.citizen.id);
  db7.close();
  r = await B.post('/api/market/sell', { scope: 'local', commodity_id: makanan.id, tier: 1, qty: 10, price: toLocal(9) });
  check('B memasang penawaran jual 10× Makanan @ 9 USD (164.700 lokal)', r.status === 200 && !!r.data.offerId, `offerId=${r.data.offerId}`);
  const offerId = r.data.offerId;
  r = await A.get('/api/market?scope=local');
  check('Pasar lokal kini 1 penawaran', r.data.stats.offers === 1);
  r = await A.post('/api/market/buy', { offer_id: offerId, qty: 5 });
  check('A membeli 5 unit: bayar 45 USD', r.status === 200 && eq(r.data.total, 45), `total=${r.data.total}`);
  check('Penjual terima 44,10 USD (setelah pajak 2%)', eq(r.data.sellerReceives, 44.1), `diterima=${r.data.sellerReceives}`);
  r = await A.get('/api/me');
  check('Saldo A: 505 USD (550 − 45 = 9.241.500 lokal)', eq(r.data.citizen.usd, toLocal(505)), `usd=${r.data.citizen.usd}`);
  r = await B.get('/api/me');
  check('Saldo B: 544,10 USD (9.957.030 lokal)', eq(r.data.citizen.usd, toLocal(544.1)), `usd=${r.data.citizen.usd}`);
  r = await A.get('/api/market?scope=local');
  check('Sisa penawaran B: 5 unit', r.data.offers.length === 1 && r.data.offers[0].qty === 5);
  r = await B.post('/api/market/cancel', { offer_id: offerId });
  check('B membatalkan penawaran, stok kembali', r.status === 200);
  r = await A.get('/api/market?scope=local');
  check('Pasar kembali 0 penawaran', r.data.stats.offers === 0);

  console.log('\n[8] Makan roti & Valas');
  r = await A.post('/api/eat', { tier: 1 });
  check('Makan 1 Makanan T1: energi 0 → 10', r.status === 200 && r.data.energy === 10, `energi=${r.data.energy}`);
  r = await A.get('/api/fx');
  check('Valas: kurs cetak 1 emas = 10 USD, 0 penawaran warga', r.data.mint === 10 && r.data.sellCount === 0 && r.data.buyCount === 0);
  r = await A.post('/api/fx/mint', { gold: 1 });
  check('Cetak 1 emas → +10 USD', r.status === 200 && r.data.usd === 10);
  r = await A.get('/api/me');
  check('Emas 63, USD 515 (9.424.500 lokal)', r.data.citizen.gold === 63 && eq(r.data.citizen.usd, toLocal(515)), `emas=${r.data.citizen.gold} usd=${r.data.citizen.usd}`);

  console.log('\n[9] Peta & perjalanan (kunjungan + waktu tempuh, 27 Nov 2026)');
  r = await A.get('/api/regions');
  check('17 wilayah terdaftar', r.data.regions.length === 17, `jumlah=${r.data.regions.length}`);
  const jakarta = r.data.regions.find((x) => x.name === 'Jakarta');
  check('Daftar wilayah mencantumkan waktu tempuh dari lokasi saat ini', r.data.regions.every((x) => typeof x.travelMinutes === 'number' && x.travelMinutes >= 0), `contoh Jakarta=${jakarta.travelMinutes} mnt`);
  check('Kepri → Jakarta ±10 menit (jarak ±830 km)', jakarta.travelMinutes >= 8 && jakarta.travelMinutes <= 12, `Jakarta dari Kepri=${jakarta.travelMinutes} mnt`);
  const homeBefore = (await A.get('/api/me')).data.citizen.home_region_id;
  const tiketBefore9 = (await A.get('/api/inventory')).data.items.find((i) => i.name === 'Tiket')?.qty ?? 0;
  r = await A.post('/api/regions/travel', { region_id: jakarta.id });
  check('Perjalanan ke Jakarta dimulai (1 Tiket, ada waktu tempuh)', r.status === 200 && r.data.region === 'Jakarta' && r.data.inTransit === true && r.data.travelMinutes > 0 && r.data.arrivesAt > Date.now(), `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await A.get('/api/me');
  check('Masih transit: lokasi BELUM berubah + status perjalanan ada', r.data.region.name !== 'Jakarta' && !!r.data.travel && r.data.travel.toRegionName === 'Jakarta' && r.data.travel.remainingMs > 0, `region=${r.data.region.name} travel=${JSON.stringify(r.data.travel)}`);
  check('Kewarganegaraan TIDAK berubah selama perjalanan (bug LIO)', r.data.citizen.home_region_id === homeBefore, `home=${r.data.homeRegion?.name}`);
  check('Negara tetap Nusantara selama kunjungan (pajak/voting ikut asal)', r.data.country?.name === 'Nusantara', JSON.stringify(r.data.country));
  r = await A.post('/api/regions/travel', { region_id: jakarta.id });
  check('Bepergian lagi saat transit ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Paksa tiba: mundurkan jam tiba di DB, lalu /api/me menyelesaikan
  // kedatangan (penyelesaian malas — tanpa cron/tick).
  const db9 = new DatabaseSync(DB_PATH);
  db9.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, (await A.get('/api/me')).data.citizen.id);
  db9.close();
  r = await A.get('/api/me');
  check('Setelah waktu habis: lokasi kini Jakarta, transit selesai', r.data.region.name === 'Jakarta' && !r.data.travel, `region=${r.data.region.name} travel=${JSON.stringify(r.data.travel)}`);
  check('Kewarganegaraan tetap wilayah asal setelah tiba', r.data.citizen.home_region_id === homeBefore, `home=${r.data.homeRegion?.name}`);
  check('Negara tetap Nusantara setelah tiba di Jakarta', r.data.country?.name === 'Nusantara', JSON.stringify(r.data.country));
  r = await A.get('/api/inventory');
  const tiket = r.data.items.find((i) => i.name === 'Tiket');
  // A mungkin sudah memakai 1 Tiket di [5] (bepergian ke wilayah lowongan
  // karena lahir acak) — jadi yang dicek adalah pengurangan 1, bukan angka mutlak.
  check('Sisa Tiket T1 berkurang 1 setelah perjalanan', tiket && tiket.qty === tiketBefore9 - 1, `tiket=${tiket?.qty} (sebelum ${tiketBefore9})`);
  r = await A.post('/api/regions/travel', { region_id: jakarta.id });
  check('Bepergian ke wilayah sendiri ditolak (400)', r.status === 400, `status=${r.status}`);

  console.log('\n[9b] Pindah kewarganegaraan (aksi terpisah dari travel)');
  // A kini di Jakarta (tiba di [9]); kewarganegaraan masih wilayah asal
  // (ibu kota Nusantara). Pindah ke Jakarta — harus berhasil karena A
  // sedang berada di sana.
  // LAHIR ACAK (Tahap 5): bila wilayah asal A kebetulan Jakarta, Jakarta
  // sudah menjadi kewarganegaraannya — tujuan pindah diganti Jawa Barat
  // (wilayah merdeka lain); A dipindah ke sana lewat DB tes supaya tidak
  // menghabiskan Tiket ekstra (jatah 3 Tiket sudah pas untuk alur normal).
  let dest9b = jakarta;
  if (homeBefore === jakarta.id) {
    const regs9b = (await A.get('/api/regions')).data.regions;
    dest9b = regs9b.find((x) => x.name === 'Jawa Barat');
    const meA9bPre = (await A.get('/api/me')).data;
    const db9x = new DatabaseSync(DB_PATH);
    db9x.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(dest9b.id, meA9bPre.citizen.id);
    db9x.close();
    check('A lahir di Jakarta — tujuan pindah dialihkan ke Jawa Barat', !!dest9b, `dest=${dest9b?.name}`);
  }
  r = await A.post('/api/regions/move', { region_id: dest9b.id });
  check(`Pindah kewarganegaraan ke ${dest9b.name} berhasil (sedang di sana)`, r.status === 200 && r.data.region === dest9b.name, `status=${r.status} ${r.data.error || ''}`);
  const meA9b = (await A.get('/api/me')).data;
  check(`Kewarganegaraan kini ${dest9b.name}`, meA9b.citizen.home_region_id === dest9b.id, `home=${meA9b.homeRegion?.name}`);
  check(`Negara mengikuti kewarganegaraan baru (${dest9b.name} merdeka → tanpa negara)`, meA9b.country === null, JSON.stringify(meA9b.country));
  // Pindah lagi langsung ditolak — tapi A harus berada di wilayah tujuan
  // dulu; bepergian kembali ke wilayah asal lama lalu coba pindah:
  r = await A.post('/api/regions/travel', { region_id: homeBefore });
  check('A bepergian kembali ke wilayah asal lama', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const db9b = new DatabaseSync(DB_PATH);
  db9b.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meA9b.citizen.id);
  db9b.close();
  await A.get('/api/me'); // selesaikan kedatangan
  r = await A.post('/api/regions/move', { region_id: homeBefore });
  check('Pindah lagi sebelum 7 hari ditolak (400, jeda)', r.status === 400 && /hari/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // Mundurkan jam pindah 8 hari → pindah berhasil, negara kembali Nusantara.
  const db9c = new DatabaseSync(DB_PATH);
  db9c.prepare('UPDATE citizens SET home_changed_at = ? WHERE id = ?').run(Date.now() - 8 * 24 * 60 * 60 * 1000, meA9b.citizen.id);
  db9c.close();
  r = await A.post('/api/regions/move', { region_id: homeBefore });
  check('Setelah 7 hari: pindah kembali ke wilayah asal berhasil', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const meA9c = (await A.get('/api/me')).data;
  check('Kewarganegaraan kembali wilayah asal; negara kembali Nusantara', meA9c.citizen.home_region_id === homeBefore && meA9c.country?.name === 'Nusantara', `home=${meA9c.homeRegion?.name} country=${meA9c.country?.name}`);
  // Pindah ke wilayah yang TIDAK sedang didiami ditolak:
  r = await A.post('/api/regions/move', { region_id: dest9b.id });
  check('Pindah ke wilayah yang tidak didiami ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Pindah saat transit ditolak: mulai perjalanan ke tujuan pindah, coba
  // pindah sebelum tiba. Tiket awal A (3) sudah habis dipakai 3 perjalanan
  // sebelumnya — tambah 1 Tiket lewat DB tes agar perjalanan uji ini bisa
  // dimulai.
  const db9t = new DatabaseSync(DB_PATH);
  const tiketId9 = db9t.prepare("SELECT id FROM commodities WHERE name = 'Tiket'").get().id;
  db9t.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,1) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 1').run(meA9b.citizen.id, tiketId9);
  db9t.close();
  r = await A.post('/api/regions/travel', { region_id: dest9b.id });
  check(`A bepergian lagi ke ${dest9b.name} (untuk uji pindah saat transit)`, r.status === 200, `status=${r.status}`);
  r = await A.post('/api/regions/move', { region_id: dest9b.id });
  check('Pindah kewarganegaraan saat transit ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  const db9d = new DatabaseSync(DB_PATH);
  db9d.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meA9b.citizen.id);
  db9d.close();
  r = await A.get('/api/me');
  check(`A tiba di ${dest9b.name}; kewarganegaraan tetap wilayah asal (bukan ${dest9b.name})`, r.data.region.name === dest9b.name && r.data.citizen.home_region_id === homeBefore, `region=${r.data.region.name} home=${r.data.homeRegion?.name}`);

  console.log('\n[10] Obrolan Global & laporan');
  r = await A.get('/api/chat/global');
  check('Obrolan Global mulai kosong', r.data.messages.length === 0);
  r = await A.post('/api/chat/global', { content: 'Halo dunia Parlementer ini tes' });
  check('A mengirim pesan global', r.status === 200 && !!r.data.messageId, `messageId=${r.data.messageId}`);
  const msgId = r.data.messageId;
  await sleep(6000); // anti-spam chat 5 detik
  r = await B.get('/api/chat/global');
  check('B membaca 1 pesan dari A', r.data.messages.length === 1 && r.data.messages[0].content === 'Halo dunia Parlementer ini tes');
  check('Pesan membawa nama pengguna warga_satu', r.data.messages[0].username === 'warga_satu');
  r = await B.post('/api/chat/global', { content: 'Selamat datang di Parlementer kawan' });
  check('B membalas pesan global', r.status === 200);
  await sleep(6000);
  r = await A.get('/api/chat/global');
  check('A membaca 2 pesan', r.data.messages.length === 2);
  const bMsg = r.data.messages.find((m) => m.username === 'warga_dua');
  r = await A.post('/api/chat/report', { message_id: bMsg.id, reason: 'Spam', details: 'tes laporan' });
  check('A melaporkan pesan B (alasan Spam)', r.status === 200 && r.data.ok);
  r = await A.post('/api/chat/block', { citizen_id: meB.data.citizen.id });
  check('A memblokir B', r.status === 200 && r.data.ok);
  r = await A.get('/api/chat/global');
  check('Setelah diblokir, A tidak lagi melihat pesan B', r.data.messages.every((m) => m.username !== 'warga_dua'));
  // BUG-11 (Tahap 3): filter blokir DI SQL — 100 pesan B yang lebih lama
  // tidak boleh menghabiskan LIMIT 100 dan menenggelamkan pesan A.
  // Dipakai room 'indonesia' (bukan global) supaya pesan lama ini tidak
  // mengotori pembacaan chat global di bagian tes berikutnya.
  const dbChat = new DatabaseSync(DB_PATH);
  const meA = await A.get('/api/auth/me');
  const chatBase = Date.now() - 100000;
  dbChat.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)')
    .run(meB.data.citizen.id, 'indonesia', 'pesan B di indonesia', chatBase);
  for (let i = 0; i < 100; i++) {
    dbChat.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)')
      .run(meB.data.citizen.id, 'indonesia', 'pesan lama B #' + i, chatBase - 1000 + i);
  }
  dbChat.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)')
    .run(meA.data.citizen.id, 'indonesia', 'pesan A di indonesia', chatBase + 5000);
  dbChat.close();
  r = await A.get('/api/chat/indonesia');
  check('Blokir di SQL: 100 pesan B tidak menenggelamkan pesan A (A tetap terlihat)', r.data.messages.length === 1 && r.data.messages[0].username === 'warga_satu', `n=${r.data.messages.length}`);
  r = await A.post('/api/chat/unblock', { citizen_id: meB.data.citizen.id });
  check('A membuka blokir B', r.status === 200);
  // Perbaikan 4 (laporan Khalid): muat awal HARUS mengembalikan 100 pesan
  // TERBARU, bukan 100 tertua. Isi room wilayah A (region_<id> — room
  // 'negara' dihapus pada redesain dunia) dengan 120 pesan, lalu muat awal
  // harus berisi pesan #21..#120 (terbaru), dan polling dengan
  // since=pesan terakhir tidak mengembalikan duplikat.
  const wilayahA10 = (await A.get('/api/me')).data.citizen.region_id;
  const roomA10 = 'region_' + wilayahA10;
  const dbNew = new DatabaseSync(DB_PATH);
  const chatBase2 = Date.now() - 60000;
  const insMsg = dbNew.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
  for (let i = 1; i <= 120; i++) insMsg.run(meA.data.citizen.id, roomA10, 'pesan #' + i, chatBase2 + i * 1000);
  dbNew.close();
  r = await A.get('/api/chat/' + roomA10);
  check('Muat awal chat = 100 pesan TERBARU (bukan tertua)', r.data.messages.length === 100 && r.data.messages[0].content === 'pesan #21' && r.data.messages[99].content === 'pesan #120', `n=${r.data.messages.length} pertama=${r.data.messages[0]?.content} terakhir=${r.data.messages[99]?.content}`);
  check('Muat awal terurut kronologis (lama → baru)', r.data.messages.every((m, i, arr) => i === 0 || m.created_at >= arr[i - 1].created_at));
  const lastSeen = r.data.messages[99].created_at;
  r = await A.get('/api/chat/' + roomA10 + '?since=' + lastSeen);
  check('Polling dengan since=terakhir tidak mengembalikan duplikat (0 pesan)', r.data.messages.length === 0, `n=${r.data.messages.length}`);
  const dbNew2 = new DatabaseSync(DB_PATH);
  dbNew2.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)')
    .run(meA.data.citizen.id, roomA10, 'pesan #121', lastSeen + 1000);
  dbNew2.close();
  r = await A.get('/api/chat/' + roomA10 + '?since=' + lastSeen);
  check('Polling mengembalikan hanya pesan yang benar-benar baru (#121)', r.data.messages.length === 1 && r.data.messages[0].content === 'pesan #121', `n=${r.data.messages.length}`);

  console.log('\n[11] Aturan dunia: partai, perang, pers, toko');
  r = await A.post('/api/parties', { name: 'Partai Tes', tag: 'TES', ideology: 'Progresif', type: 'open' });
  check('Dirikan partai di Level 1 ditolak (butuh Level 10)', r.status === 400, r.data.error || '');
  r = await A.get('/api/parties');
  check('0 partai di dunia', r.data.parties.length === 0);
  r = await A.get('/api/wars');
  check('0 perang di dunia', r.data.wars.length === 0);
  r = await A.get('/api/press/stats');
  check('Pers: 0 artikel, 0 koran, 0 jurnalis', r.data.articles7d === 0 && r.data.newspapers === 0, JSON.stringify(r.data));
  r = await A.get('/api/shop');
  check('Toko: Premium 1 bln Rp5.000', r.data.premium?.[0]?.price === 5000 && r.data.premium[0].months === 1, JSON.stringify(r.data.premium?.[0]));
  check('Toko: Paket Ultimate Rp100.000', r.data.packages?.find((p) => p.name.toUpperCase().includes('ULTIMATE'))?.price === 100000);
  check('Semua top-up mengarah ke WhatsApp Khalid', r.data.waUrl === 'https://wa.me/6285220743283', r.data.waUrl || '');
  r = await A.get('/api/elections');
  check('Pemilu terdaftar (dijadwalkan otomatis)', Array.isArray(r.data.elections));
  r = await A.get('/api/country');
  check('A di Jakarta (kunjungan): tetap warga Nusantara (kewarganegaraan ikut asal, bukan lokasi)', r.data.country?.name === 'Nusantara' && (r.data.countries || []).length === 1, JSON.stringify(r.data.countries));

  console.log('\n[11b] Chat partai (v5.7.16, Lane 10)');
  // A dirikan partai terbuka (naikkan level + emas via DB tes — pola yang
  // sama seperti [6b]); di akhir subbagian partai dibubarkan + level/emas
  // A dipulihkan supaya subbagian berikut tidak terpengaruh. B dipakai
  // sebagai bukan-anggota dulu, baru gabung — tanpa warga ketiga, supaya
  // hitungan populasi di [12] tetap 2.
  const meBeforeParty = (await A.get('/api/me')).data.citizen;
  const dbParty = new DatabaseSync(DB_PATH);
  dbParty.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(meBeforeParty.id);
  dbParty.close();
  r = await A.post('/api/parties', { name: 'Partai Chat', tag: 'CHAT', ideology: 'Progresif', type: 'open' });
  check('A dirikan partai terbuka (Level 10 + 50 emas)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const partyChatId = r.data.partyId;
  r = await B.get('/api/chat/party_' + partyChatId);
  check('B (belum anggota) TIDAK bisa membaca chat partai (404)', r.status === 404, `status=${r.status}`);
  r = await B.post('/api/chat/party_' + partyChatId, { content: 'Mau ikut rapat' });
  check('B (belum anggota) TIDAK bisa mengirim ke chat partai (404)', r.status === 404, `status=${r.status}`);
  r = await B.post(`/api/parties/${partyChatId}/join`, {});
  check('B gabung partai terbuka (langsung member)', r.status === 200 && r.data.role === 'member', `status=${r.status} ${r.data.error || ''}`);
  await sleep(6000); // jeda anti-spam chat 5 detik (A terakhir chat di [10])
  r = await A.post('/api/chat/party_' + partyChatId, { content: 'Rapat partai malam ini jam delapan' });
  check('A kirim pesan ke chat partai', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await B.get('/api/chat/party_' + partyChatId);
  check('B (anggota) membaca pesan partai A', r.status === 200 && r.data.messages.some((m) => m.content === 'Rapat partai malam ini jam delapan'), `n=${r.data.messages?.length}`);
  r = await B.post('/api/chat/party_' + partyChatId, { content: 'Siap hadir rapat partai' });
  check('B kirim balasan ke chat partai', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/chat/party_' + partyChatId);
  check('A membaca balasan B di chat partai', r.status === 200 && r.data.messages.some((m) => m.content === 'Siap hadir rapat partai'), `n=${r.data.messages?.length}`);
  r = await A.get('/api/chat/global');
  check('Pesan partai TIDAK bocor ke chat global', !r.data.messages.some((m) => m.content === 'Rapat partai malam ini jam delapan'), `n=${r.data.messages.length}`);
  r = await B.get('/api/chat/unread');
  check('Lencana unread: B punya pesan partai belum dibaca', (r.data.unread?.partai || 0) >= 1, JSON.stringify(r.data.unread));
  r = await B.post('/api/chat/read', { room: 'party_' + partyChatId });
  check('B tandai chat partai sudah dibaca', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await B.get('/api/chat/unread');
  check('Lencana unread partai B jadi 0 setelah dibaca', (r.data.unread?.partai || 0) === 0, JSON.stringify(r.data.unread));
  // Bersihkan: bubarkan partai + pulihkan level/emas A.
  r = await A.post(`/api/parties/${partyChatId}/dissolve`, {});
  check('A bubarkan partai chat (dunia bersih kembali)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const dbPartyEnd = new DatabaseSync(DB_PATH);
  dbPartyEnd.prepare('UPDATE citizens SET level = 1, gold = ? WHERE id = ?').run(meBeforeParty.gold, meBeforeParty.id);
  dbPartyEnd.close();

  console.log('\n[12] Daily tick — dunia maju 1 hari');
  // A masih login, energi 10 setelah makan. Mundurkan tanggal tick ke kemarin lewat DB tes.
  const dbTick = new DatabaseSync(DB_PATH);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  dbTick.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
  dbTick.close();
  await A.get('/api/me'); // request ini memicu maybeTick (async, tanpa await di middleware)
  // Tick dicek maksimal 1×/60 detik per instance (Tahap 5 — lag), jadi
  // tunggu sampai hari berubah (polling, maks ~66 detik) daripada sleep
  // tetap. Polling ini juga memicu maybeTick lewat middleware /api/.
  let day = 0;
  for (let i = 0; i < 33; i++) {
    await sleep(2000);
    r = await A.get('/api/world');
    day = r.data.day;
    if (day === 2) break;
  }
  check('Tick berjalan: hari dunia 1 → 2', day === 2, `day=${day}`);
  r = await A.get('/api/me');
  // Pulih penuh ke CAP level (100 di Level 1; 105 bila A naik ke Level 2
  // karena shift di jam ganda 16:00–20:00 WIB memberi XP ×2 — v3.1.0).
  check('Energi pulih penuh (ke cap level) setelah tick', r.data.citizen.energy === r.data.citizen.energyCap, `energi=${r.data.citizen.energy} cap=${r.data.citizen.energyCap}`);
  check('Populasi tetap 2 (A + B)', r.data.population === 2);

  console.log('\n[13] Frontend & logout');
  const html = await fetch(BASE + '/').then((x) => x.text());
  check('Halaman utama memuat (judul Parlementer)', html.includes('Parlementer'));
  check('Halaman login ada (form MASUK/DAFTAR)', html.includes('MASUK') && html.includes('DAFTAR'));
  r = await A.post('/api/auth/logout');
  check('Logout berhasil', r.status === 200);
  r = await A.get('/api/auth/me');
  check('Setelah logout, /api/auth/me ditolak (401)', r.status === 401);

  console.log('\n[14] Referral kode unik, akun admin, ID pemain, ban');
  const R = new Client();
  const N = new Client();
  const X = new Client();
  const Y = new Client();
  const ADM = new Client();
  const NOADM = new Client();

  // Naik ke Level 3 lewat jalur normal: klaim (+80 XP, level 1–9 ×2,
  // v7.0.13) + 6 latih (str×2, edu×2, eco×2 = 240 XP, biaya total 9 emas)
  // = 320 XP → Level 3 (100 + 200, sisa 20). Skala XP v3.1.0 (×20 dari
  // 2/1 XP): kecepatan naik level tidak berubah — Level 3 tetap butuh
  // klaim + latih; boost 2× hanya mengurangi jumlah latih (dulu 13).
  // setelah klaim 55, setelah latih 46, setelah naik level 71, setelah
  // bonus referral cair 171.
  // mundurkan tanggal di bawah) supaya helper levelTo3 bisa latih
  // beruntun tanpa menunggu jeda 2 menit × level.
  async function resetTrainCooldown(client) {
    const me = await client.get('/api/me');
    const dbR = new DatabaseSync(DB_PATH);
    dbR.prepare('UPDATE citizens SET train_str_at = 0, train_edu_at = 0, train_eco_at = 0 WHERE id = ?').run(me.data.citizen.id);
    dbR.close();
  }

  async function levelTo3(client) {
    let r = await client.post('/api/claim');
    if (r.status !== 200) return r;
    for (const a of ['str', 'str', 'edu', 'edu', 'eco', 'eco']) {
      await resetTrainCooldown(client);
      r = await client.post('/api/train', { attr: a });
      if (r.status !== 200) return r;
    }
    return r;
  }

  r = await R.post('/api/auth/register', { email: 'ref1@test.local', password: 'rahasia123', username: 'referrer_satu' });
  check('Referrer mendaftar', r.status === 200 && r.data.ok);
  r = await R.get('/api/me');
  const refCode = r.data.referral?.code;
  check('Kode referral 8 karakter tanpa ambiguitas (tanpa 0/O/1/I/l/L)', typeof refCode === 'string' && /^[A-HJKMNP-Z2-9]{8}$/.test(refCode), `kode=${refCode}`);
  check('Referral awal: 0 pemakai, 0 emas', r.data.referral.uses === 0 && r.data.referral.goldEarned === 0);
  check('ID publik referrer PL-000003', r.data.user.publicId === 'PL-000003', r.data.user.publicId || '');

  // Bonus referral TIDAK cair saat daftar (Tahap 2): pendaftar mulai 50 emas
  // tanpa premium; bonus cair saat ia mencapai Level 3.
  r = await N.post('/api/auth/register', { email: 'ref2@test.local', password: 'rahasia123', username: 'pendaftar_satu', ref: refCode });
  check('Pendaftar dengan kode referral berhasil', r.status === 200 && r.data.ok);
  r = await N.get('/api/me');
  check('Pendaftar baru: 50 emas (tanpa bonus langsung)', r.data.citizen.gold === 50, `emas=${r.data.citizen.gold}`);
  check('Pendaftar baru: belum premium sebelum Level 3', !r.data.citizen.isPremium);
  r = await R.get('/api/me');
  check('Referrer: belum dapat bonus sebelum pendaftar Level 3 (50 emas, 0 cair)', r.data.citizen.gold === 50 && r.data.referral.goldEarned === 0 && r.data.referral.uses === 1, `emas=${r.data.citizen.gold} earned=${r.data.referral.goldEarned}`);
  // v7.0.1: bonus referral + klaim kena pajak penghasilan negara masing2
  // (tarif dibaca dari /api/market — wilayah spawn acak, tarif bisa 0–5%).
  const rateN = (await N.get('/api/market')).data.taxRate / 100;
  const rateR = (await R.get('/api/market')).data.taxRate / 100;
  r = await levelTo3(N);
  check('Pendaftar naik ke Level 3 (klaim + 6 latih)', r.status === 200, r.data.error || '');
  r = await N.get('/api/me');
  const nowMs = Date.now();
  check('Pendaftar Level 3: 171 emas kotor, bersih 171−pajak klaim+bonus (v7.0.1)', Math.abs(r.data.citizen.gold - (171 - round2(105 * rateN))) < 0.02, `emas=${r.data.citizen.gold} rate=${rateN}`);
  check('Pendaftar Level 3: premium aktif 1 hari', r.data.citizen.isPremium && r.data.citizen.premium_until > nowMs && r.data.citizen.premium_until <= nowMs + 86400000 + 60000, `until=${r.data.citizen.premium_until}`);
  r = await R.get('/api/me');
  check('Referrer: 250 emas kotor, bersih 250−pajak bonus 200 (v7.0.1)', Math.abs(r.data.citizen.gold - (250 - round2(200 * rateR))) < 0.02, `emas=${r.data.citizen.gold} rate=${rateR}`);
  check('Referrer: premium aktif ~2 hari', r.data.citizen.isPremium && r.data.citizen.premium_until > nowMs + 86400000 && r.data.citizen.premium_until <= nowMs + 2 * 86400000 + 60000);
  check('Referrer: 1 pemakai kode, +200 emas referral cair', r.data.referral.uses === 1 && r.data.referral.goldEarned === 200);

  r = await X.post('/api/auth/register', { email: 'ref3@test.local', password: 'rahasia123', username: 'pendaftar_dua', ref: refCode.toLowerCase() });
  check('Kode referral huruf kecil tetap berlaku', r.status === 200 && r.data.ok);
  r = await X.get('/api/me');
  check('Pendaftar kedua: 50 emas, tanpa premium', r.data.citizen.gold === 50 && !r.data.citizen.isPremium);
  r = await R.get('/api/me');
  check('Referrer: 2 pemakai kode, bonus cair masih 200', r.data.referral.uses === 2 && r.data.referral.goldEarned === 200);
  r = await levelTo3(X);
  check('Pendaftar kedua naik ke Level 3', r.status === 200, r.data.error || '');
  r = await R.get('/api/me');
  check('Referrer: 2 pemakai kode, +400 emas referral cair', r.data.referral.uses === 2 && r.data.referral.goldEarned === 400);
  check('Referrer: 450 emas kotor, bersih 450−pajak bonus 400 (v7.0.1)', Math.abs(r.data.citizen.gold - (450 - round2(400 * rateR))) < 0.02, `emas=${r.data.citizen.gold} rate=${rateR}`);

  r = await Y.post('/api/auth/register', { email: 'ref4@test.local', password: 'rahasia123', username: 'pendaftar_tiga', ref: 'ZZZZZZZZ' });
  check('Kode referral tidak valid: registrasi tetap jalan', r.status === 200 && r.data.ok);
  r = await Y.get('/api/me');
  check('Tanpa kode valid: 50 emas, tanpa premium', r.data.citizen.gold === 50 && !r.data.citizen.isPremium);
  r = await R.get('/api/me');
  check('Referrer tetap 2 pemakai kode', r.data.referral.uses === 2);

  // --- Pencabutan pemberian admin berbasis email (27 Nov 2026) ---
  // Khalid sudah menjadi admin; registrasi dengan email admin TANPA kode
  // bootstrap tidak lagi menjadi admin. Satu-satunya jalan darurat: kode
  // bootstrap (env ADMIN_BOOTSTRAP_CODE — di tes ini 'e2e-bootstrap-code').
  r = await NOADM.post('/api/auth/register', { email: 'koboijuniorkhalid@gmail.com', password: 'rahasia123', username: 'khalid_tanpa_kode' });
  check('Daftar dengan email admin TANPA kode bootstrap berhasil (sebagai warga)', r.status === 200 && r.data.ok);
  r = await NOADM.get('/api/me');
  check('Email admin tanpa kode bootstrap TIDAK jadi admin', r.data.user.is_admin === false);
  check('ID publik warga email admin PL-000007', r.data.user.publicId === 'PL-000007', r.data.user.publicId || '');
  r = await NOADM.post('/api/auth/register', { email: 'salah@test.local', password: 'rahasia123', username: 'kode_salah', admin_code: 'kode-yang-salah' });
  check('Kode bootstrap salah ditolak (400)', r.status === 400, r.data.error || '');
  r = await ADM.post('/api/auth/register', { email: 'admin@parlementer.local', password: 'rahasia123', username: 'admin_darurat', admin_code: 'e2e-bootstrap-code' });
  check('Admin darurat mendaftar dengan kode bootstrap yang benar', r.status === 200 && r.data.ok);
  r = await ADM.get('/api/me');
  check('Akun dengan kode bootstrap benar menjadi admin', r.data.user.is_admin === true);
  check('ID publik admin PL-000008', r.data.user.publicId === 'PL-000008', r.data.user.publicId || '');
  r = await B.get('/api/me');
  check('Warga biasa bukan admin', r.data.user.is_admin === false);
  check('ID publik B PL-000002', r.data.user.publicId === 'PL-000002');

  // --- Batas referral: maks 5 bonus terbayar/hari/pemilik kode ---
  // R sudah menerima 2 bonus (N, X). Tiga pendaftar lagi naik Level 3 →
  // bonus ke-3, 4, 5 cair. Pendaftar ke-6 naik Level 3 → bonus DITUNDA
  // (skipped): R tetap 1000 emas cair, pendaftar itu tetap 71 emas
  // (46 dari klaim+latih + 10 + 15 emas naik level v5.7.3).
  const caps = [];
  const capRates = [];
  for (let i = 1; i <= 4; i++) {
    const P = new Client();
    caps.push(P);
    r = await P.post('/api/auth/register', { email: `cap${i}@test.local`, password: 'rahasia123', username: `pendaftar_cap${i}`, ref: refCode });
    check(`Pendaftar cap ${i} mendaftar dengan kode referral`, r.status === 200 && r.data.ok);
    capRates.push((await P.get('/api/market')).data.taxRate / 100);
    r = await levelTo3(P);
    check(`Pendaftar cap ${i} naik ke Level 3`, r.status === 200, r.data.error || '');
  }
  r = await R.get('/api/me');
  check('Referrer: 6 pemakai kode, 1000 emas referral cair (5 bonus maks/hari)', r.data.referral.uses === 6 && r.data.referral.goldEarned === 1000, `uses=${r.data.referral.uses} earned=${r.data.referral.goldEarned}`);
  check('Referrer: 1050 emas kotor, bersih 1050−pajak bonus 1000 (v7.0.1)', Math.abs(r.data.citizen.gold - (1050 - round2(1000 * rateR))) < 0.02, `emas=${r.data.citizen.gold} rate=${rateR}`);
  r = await caps[3].get('/api/me');
  check('Pendaftar cap ke-6 (bonus tertunda): 71 emas kotor, bersih 71−pajak klaim (v7.0.1)', Math.abs(r.data.citizen.gold - (71 - round2(5 * capRates[3]))) < 0.02 && !r.data.citizen.isPremium, `emas=${r.data.citizen.gold} rate=${capRates[3]}`);
  r = await caps[2].get('/api/me');
  check('Pendaftar cap ke-5 (bonus cair): 171 emas kotor, bersih 171−pajak klaim+bonus (v7.0.1)', Math.abs(r.data.citizen.gold - (171 - round2(105 * capRates[2]))) < 0.02 && r.data.citizen.isPremium, `emas=${r.data.citizen.gold} rate=${capRates[2]}`);

  r = await B.get('/api/admin/players');
  check('Non-admin: GET /api/admin/players ditolak 403', r.status === 403);
  r = await B.post('/api/admin/gold', { user_id: 1, amount: 10 });
  check('Non-admin: POST /api/admin/gold ditolak 403', r.status === 403);
  r = await B.post('/api/admin/ban', { user_id: 1, reason: 'tes' });
  check('Non-admin: POST /api/admin/ban ditolak 403', r.status === 403);

  r = await ADM.get('/api/admin/players');
  check('Admin: daftar pemain tampil (12 pemain)', r.status === 200 && r.data.players.length === 12, `jumlah=${r.data.players?.length}`);
  check('Daftar pemain menampilkan ID publik PL-000002', r.data.players.some((p) => p.publicId === 'PL-000002' && p.username === 'warga_dua'));

  // --- Ringkasan analitik admin (v5.7.5) ---
  r = await B.get('/api/admin/overview');
  check('Non-admin: GET /api/admin/overview ditolak 403', r.status === 403);
  const ANON = new Client();
  r = await ANON.get('/api/admin/overview');
  check('Tanpa login: GET /api/admin/overview ditolak 401', r.status === 401);
  r = await ADM.get('/api/admin/overview');
  const ov1 = r.data;
  check('Admin: overview tampil (12 pemain, 12 baru hari ini, 0 banned)', r.status === 200 && ov1.totalPlayers === 12 && ov1.newToday === 12 && ov1.banned === 0, `total=${ov1.totalPlayers} baru=${ov1.newToday} banned=${ov1.banned}`);
  check('Overview: ada premium aktif (bonus referral)', ov1.premiumActive >= 1, `premium=${ov1.premiumActive}`);
  check('Overview: total emas & Rupiah > 0', ov1.totalGold > 0 && ov1.totalUsd >= 0, `emas=${ov1.totalGold} usd=${ov1.totalUsd}`);
  check('Overview: pemain per wilayah berjumlah 12 & tiap baris bernama', Array.isArray(ov1.byRegion) && ov1.byRegion.reduce((s, x) => s + x.players, 0) === 12 && ov1.byRegion.every((x) => x.name && Number.isInteger(x.players)), `wilayah=${ov1.byRegion?.length}`);
  check('Overview: newByDay 7 hari, jumlah = 12, hari ini = 12', Array.isArray(ov1.newByDay) && ov1.newByDay.length === 7 && ov1.newByDay.reduce((s, x) => s + x.count, 0) === 12 && ov1.newByDay[6].count === 12 && ov1.newByDay[6].day === ov1.day, `hari=${ov1.newByDay?.length} jumlah=${ov1.newByDay?.reduce((s, x) => s + x.count, 0)}`);
  // DAU/WAU (v8.0.37): admin sudah memanggil /api/me (heartbeat) sebelum
  // overview ini → activeToday >= 1; WAU selalu >= DAU (jendela 7 hari
  // mencakup hari ini). Pemain yang baru mendaftar tapi belum pernah
  // membuka game (last_seen_at 0) tidak terhitung — jumlah pastinya
  // bergantung urutan /api/me tiap pemain, jadi yang ditegaskan hanya
  // bentuk + hubungan + batas bawah.
  check('Overview: DAU/WAU bilangan bulat, WAU >= DAU >= 1', Number.isInteger(ov1.activeToday) && Number.isInteger(ov1.active7d) && ov1.active7d >= ov1.activeToday && ov1.activeToday >= 1, `dau=${ov1.activeToday} wau=${ov1.active7d}`);

  r = await ADM.post('/api/admin/gold', { user_id: 2, amount: 25 });
  check('Admin: beri +25 emas ke B', r.status === 200 && r.data.ok);
  r = await B.get('/api/me');
  check('Emas B: 50 → 75', r.data.citizen.gold === 75, `emas=${r.data.citizen.gold}`);
  r = await ADM.get('/api/admin/overview');
  check('Overview: total emas naik 25 setelah grant (+25 ke B)', r.data.totalGold === ov1.totalGold + 25, `emas=${r.data.totalGold} (sebelum ${ov1.totalGold})`);
  r = await ADM.post('/api/admin/premium', { user_id: 2, months: 3 });
  check('Admin: beri Premium 3 bulan ke B', r.status === 200 && r.data.ok);
  r = await B.get('/api/me');
  check('Premium B aktif ~90 hari', r.data.citizen.isPremium && r.data.citizen.premium_until > Date.now() + 89 * 86400000);
  r = await ADM.post('/api/admin/energy', { user_id: 2 });
  check('Admin: isi energi B sampai penuh (120, premium)', r.status === 200 && r.data.energy === 120);
  r = await B.get('/api/me');
  check('Energi B kini 120', r.data.citizen.energy === 120);
  r = await ADM.post('/api/admin/item', { user_id: 2, commodity: 'Tiket', tier: 1, qty: 5 });
  check('Admin: beri 5× Tiket T1 ke B', r.status === 200 && r.data.ok);
  r = await B.get('/api/inventory');
  const tiketB = r.data.items.find((i) => i.name === 'Tiket');
  check('Tiket T1 B: 3 → 8', tiketB && tiketB.qty === 8, `tiket=${tiketB?.qty}`);
  r = await ADM.get('/api/admin/actions');
  const acts = r.data.actions.map((a) => a.action);
  check('Log admin mencatat grant emas/premium/energi/barang', ['gold', 'premium', 'energy', 'item'].every((a) => acts.includes(a)), acts.join(','));

  r = await ADM.post('/api/admin/ban', { user_id: 2 });
  check('Ban tanpa alasan ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/ban', { user_id: 8, reason: 'tes' });
  check('Admin tidak bisa membanned akun admin', r.status === 400);
  r = await ADM.post('/api/admin/ban', { user_id: 2, reason: 'Tes banned' });
  check('Admin: ban B dengan alasan', r.status === 200 && r.data.ok);
  const B2 = new Client();
  r = await B2.post('/api/auth/login', { email: 'warga2@test.local', password: 'rahasia123' });
  check('Login akun banned: sesi masuk tapi ditandai banned (agar bisa banding)', r.status === 200 && r.data.banned === true && (r.data.banned_reason || '').includes('Tes banned'), `status=${r.status} banned=${r.data.banned}`);
  r = await B.get('/api/me');
  check('/api/me mengembalikan status banned', r.data.user.is_banned === true && r.data.user.banned_reason === 'Tes banned');
  r = await B2.post('/api/claim');
  check('Akun banned tidak bisa klaim pasokan (403)', r.status === 403, r.data.error || '');
  r = await B2.post('/api/chat/global', { content: 'Saya dibanned tes' });
  check('Akun banned tidak bisa chat (403)', r.status === 403, r.data.error || '');
  r = await B2.post('/api/auth/login', { email: 'warga2@test.local', password: 'salah123' });
  check('Login akun banned dengan password salah tetap ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/unban', { user_id: 2 });
  check('Admin: unban B', r.status === 200 && r.data.ok);
  r = await B2.post('/api/auth/login', { email: 'warga2@test.local', password: 'rahasia123' });
  check('Login B pulih setelah unban', r.status === 200 && r.data.ok);
  r = await ADM.get('/api/admin/actions');
  check('Log admin mencatat ban + unban', r.data.actions.some((a) => a.action === 'ban') && r.data.actions.some((a) => a.action === 'unban'));

  r = await R.get('/api/profile/referrer_satu');
  check('Profil menampilkan ID publik PL-000003', r.data.profile.publicId === 'PL-000003');
  check('Profil sendiri: kode + 6 pemakai + 1000 emas referral', r.data.profile.referral && r.data.profile.referral.uses === 6 && r.data.profile.referral.goldEarned === 1000 && r.data.profile.referral.code === refCode);
  r = await B.get('/api/profile/referrer_satu');
  check('Profil orang lain: statistik referral tidak ditampilkan', r.data.profile.referral === null);
  const html2 = await fetch(BASE + '/').then((x) => x.text());
  check('Form daftar punya field Kode Referral', html2.includes('KODE REFERAL'));
  check('Form daftar punya field Kode Admin (bootstrap)', html2.includes('KODE ADMIN'));

  console.log('\n[15] Sistem banding (appeal) + pengaman admin');
  r = await ADM.post('/api/admin/ban', { user_id: 2, reason: 'Cheat terdeteksi' });
  check('Admin: ban B lagi (alasan Cheat terdeteksi)', r.status === 200 && r.data.ok);
  const B3 = new Client();
  r = await B3.post('/api/auth/login', { email: 'warga2@test.local', password: 'rahasia123' });
  check('B banned bisa login (sesi banding)', r.status === 200 && r.data.banned === true);
  r = await B3.post('/api/appeals', { text: 'pendek' });
  check('Banding < 10 karakter ditolak (400)', r.status === 400);
  r = await B3.post('/api/appeals', { text: 'Saya tidak memakai cheat, tolong tinjau kembali akun saya.' });
  check('B mengajukan banding', r.status === 200 && !!r.data.appealId, `appealId=${r.data.appealId}`);
  const appealId = r.data.appealId;
  r = await B3.post('/api/appeals', { text: 'Banding kedua padahal masih menunggu.' });
  check('Banding kedua saat masih aktif ditolak (400)', r.status === 400);
  r = await B3.get('/api/appeals/mine');
  check('B melihat 1 banding menunggu + thread berisi pesannya', r.data.appeals.length === 1 && r.data.appeals[0].status === 'menunggu' && r.data.appeals[0].messages.length === 1, `n=${r.data.appeals?.length}`);
  r = await R.get('/api/appeals/' + appealId);
  check('Pemain lain tidak bisa melihat banding orang lain (403)', r.status === 403);
  r = await B3.post('/api/appeals/' + appealId + '/message', { text: 'Tambahan bukti: saya main sendiri.' });
  check('B membalas di thread bandingnya', r.status === 200 && r.data.ok);
  r = await ADM.get('/api/admin/appeals');
  check('Admin melihat daftar banding (1, menunggu)', r.status === 200 && r.data.appeals.length === 1 && r.data.appeals[0].status === 'menunggu', `n=${r.data.appeals?.length}`);
  r = await ADM.post('/api/admin/appeals/' + appealId + '/message', { text: 'Kami tinjau dulu ya.' });
  check('Admin membalas banding', r.status === 200 && r.data.ok);
  r = await B3.get('/api/appeals/mine');
  check('Thread kini 3 pesan (banding + balasan B + balasan admin)', r.data.appeals[0].messages.length === 3, `n=${r.data.appeals[0].messages?.length}`);
  r = await R.post('/api/admin/appeals/' + appealId + '/message', { text: 'bukan admin' });
  check('Non-admin tidak bisa membalas banding (403)', r.status === 403);
  r = await ADM.post('/api/admin/appeals/' + appealId + '/decide', { decision: 'reject' });
  check('Admin menolak banding', r.status === 200 && r.data.status === 'ditolak');
  r = await B3.post('/api/appeals/' + appealId + '/message', { text: 'balasan setelah ditolak' });
  check('Balasan setelah banding diputuskan ditolak (400)', r.status === 400);
  r = await B3.post('/api/appeals', { text: 'Saya ajukan banding baru dengan bukti lengkap.' });
  check('Setelah ditolak, pemain bisa banding lagi', r.status === 200 && !!r.data.appealId);
  const appealId2 = r.data.appealId;
  r = await ADM.post('/api/admin/appeals/' + appealId2 + '/decide', { decision: 'accept' });
  check('Admin menerima banding kedua → ban dicabut', r.status === 200 && r.data.status === 'diterima');
  r = await B3.get('/api/me');
  check('B tidak lagi banned setelah banding diterima', r.data.user.is_banned === false);
  const B4 = new Client();
  r = await B4.post('/api/auth/login', { email: 'warga2@test.local', password: 'rahasia123' });
  check('B bisa login normal lagi setelah unban', r.status === 200 && r.data.ok && !r.data.banned);
  r = await B4.post('/api/claim');
  check('B bisa klaim pasokan lagi setelah unban', r.status === 200 && r.data.ok);

  // Pengaman admin: tandai admin banned langsung di DB, restart server
  // (initDb jalan di boot) — migrasi harus mencabut ban admin itu.
  const dbBan = new DatabaseSync(DB_PATH);
  dbBan.prepare('UPDATE users SET is_banned = 1, banned_reason = ? WHERE id = ?').run('tes migrasi', 8);
  dbBan.close();


  stop();
  await sleep(500);
  const upAgain = await startServer();
  check('Server restart setelah migrasi ban admin', upAgain);
  r = await ADM.get('/api/me');
  check('Migrasi mencabut ban akun admin (is_banned=false)', r.data.user.is_banned === false, `is_banned=${r.data.user?.is_banned}`);
  r = await ADM.post('/api/admin/ban', { user_id: 8, reason: 'coba ban admin' });
  check('Endpoint ban tetap menolak admin (400)', r.status === 400);

  console.log('\n[16] Foto profil (avatar)');
  // A logout di [13], jadi login lagi dulu.
  r = await A.post('/api/auth/login', { email: 'warga1@test.local', password: 'rahasia123' });
  check('A login lagi setelah logout di [13]', r.status === 200 && r.data.ok);
  const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';
  // Thumbnail 48×48 untuk chat/DM (Tahap 3, §6.3) — JPEG minimal yang valid
  // (magic bytes FF D8 FF), sengaja berbeda dari TINY_JPEG supaya tes bisa
  // membedakan avatar penuh vs avatar kecil.
  const TINY_JPEG_SM = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9]).toString('base64');
  r = await A.post('/api/profile/avatar', { avatar: TINY_JPEG, avatar_sm: TINY_JPEG_SM });
  check('Upload avatar JPEG kecil berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/profile/warga_satu');
  check('Profil menampilkan avatar yang diupload', r.data.profile.avatar === TINY_JPEG);
  r = await A.get('/api/me');
  check('/api/me membawa avatar', r.data.user.avatar === TINY_JPEG);
  r = await A.post('/api/chat/global', { content: 'Pesan dengan avatar baru tes' });
  check('A kirim pesan chat (untuk cek avatar)', r.status === 200);
  await sleep(6000); // anti-spam chat 5 detik
  r = await B.get('/api/chat/global');
  const withAvatar = r.data.messages.find((m) => m.username === 'warga_satu' && m.content === 'Pesan dengan avatar baru tes');
  // Perubahan perilaku yang disengaja (Tahap 3, §6.3): chat kini mengirim
  // avatar_sm (48×48), bukan avatar penuh — payload polling jauh lebih kecil.
  check('Pesan chat membawa avatar KECIL pengirim (avatar_sm)', !!withAvatar && withAvatar.avatar === TINY_JPEG_SM, `avatar=${(withAvatar?.avatar || '').slice(0, 40)}`);
  const bigSmBuf = Buffer.alloc(26 * 1024, 0);
  bigSmBuf[0] = 0xFF; bigSmBuf[1] = 0xD8; bigSmBuf[2] = 0xFF;
  r = await A.post('/api/profile/avatar', { avatar: TINY_JPEG, avatar_sm: 'data:image/jpeg;base64,' + bigSmBuf.toString('base64') });
  check('Thumbnail avatar > 25 KB ditolak (400)', r.status === 400, r.data.error || '');
  r = await ADM.get('/api/admin/players');
  const aPlayer = r.data.players.find((p) => p.username === 'warga_satu');
  check('Daftar pemain admin menampilkan avatar', !!aPlayer && aPlayer.avatar === TINY_JPEG);
  // Batas foto profil 500 KB (dinaikkan dari 100 KB, permintaan ADMIN):
  // 200 KB diterima, di atas 500 KB ditolak.
  const midBuf = Buffer.alloc(200 * 1024, 0);
  midBuf[0] = 0xFF; midBuf[1] = 0xD8; midBuf[2] = 0xFF;
  r = await A.post('/api/profile/avatar', { avatar: 'data:image/jpeg;base64,' + midBuf.toString('base64') });
  check('Avatar 200 KB diterima (di bawah batas 500 KB)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const bigBuf = Buffer.alloc(501 * 1024, 0);
  bigBuf[0] = 0xFF; bigBuf[1] = 0xD8; bigBuf[2] = 0xFF;
  const bigJpeg = 'data:image/jpeg;base64,' + bigBuf.toString('base64');
  r = await A.post('/api/profile/avatar', { avatar: bigJpeg });
  check('Avatar > 500 KB ditolak (400)', r.status === 400, r.data.error || '');
  // Kembalikan avatar A ke TINY_JPEG — tes 200 KB di atas mengubah avatar
  // A, dan asersi berikutnya mengharapkan avatar A = TINY_JPEG.
  r = await A.post('/api/profile/avatar', { avatar: TINY_JPEG, avatar_sm: TINY_JPEG_SM });
  check('Avatar A dikembalikan ke JPEG kecil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/profile/avatar', { avatar: 'data:text/plain;base64,SGVsbG8=' });
  check('Bukan gambar ditolak (400)', r.status === 400);
  r = await A.post('/api/profile/avatar', { avatar: 'bukan-data-url' });
  check('Data URL tidak valid ditolak (400)', r.status === 400);
  r = await B.post('/api/profile/avatar', { avatar: TINY_JPEG });
  check('B upload avatar sendiri berhasil', r.status === 200 && r.data.ok);
  r = await A.get('/api/profile/warga_satu');
  check('Avatar A tetap milik A (tidak tertimpa B)', r.data.profile.avatar === TINY_JPEG);
  r = await B.get('/api/profile/warga_dua');
  check('Avatar B kini terisi', r.data.profile.avatar === TINY_JPEG);
  // Lookup profil case-insensitive (Masalah 1): nama tampil huruf kapital
  // semua di UI, jadi tautan #/profile/NAMA-KAPITAL harus tetap ketemu
  // walau yang tersimpan huruf kecil. Sebelum perbaikan, lookup ini 404.
  r = await A.get('/api/profile/WARGA_SATU');
  check('Profil ditemukan walau nama diketik huruf kapital (WARGA_SATU)', r.status === 200 && r.data.profile.username === 'warga_satu', `status=${r.status}`);
  r = await A.get('/api/profile/Warga_Satu');
  check('Profil ditemukan walau nama diketik campur huruf (Warga_Satu)', r.status === 200 && r.data.profile.username === 'warga_satu', `status=${r.status}`);
  r = await A.get('/api/profile/tidak_ada_nama_ini');
  check('Profil yang memang tidak ada tetap 404', r.status === 404, `status=${r.status}`);
  r = await A.post('/api/profile/avatar/delete');
  check('Hapus avatar berhasil', r.status === 200 && r.data.ok);
  r = await A.get('/api/profile/warga_satu');
  check('Profil A kembali tanpa avatar', !r.data.profile.avatar);
  // Hapus avatar juga membersihkan avatar_sm (Tahap 3, §6.3).
  const dbAv = new DatabaseSync(DB_PATH);
  const avRow = dbAv.prepare('SELECT avatar, avatar_sm FROM users WHERE username = ?').get('warga_satu');
  dbAv.close();
  check('Hapus avatar juga menghapus avatar_sm di DB', !avRow.avatar && !avRow.avatar_sm);

  console.log('\n[17] Jenis HADIAH vs PEMBELIAN + hadiah massal + bahan mentah');
  r = await ADM.post('/api/admin/gold', { user_id: 3, amount: 100, kind: 'hadiah' });
  check('Admin: beri 100 emas (hadiah)', r.status === 200 && r.data.ok);
  r = await R.get('/api/notifications');
  const nGift = r.data.notifications.find((n) => n.title === 'Hadiah dari admin' && (n.content || '').includes('+100 emas'));
  check('Notifikasi hadiah emas: "Hadiah dari admin"', !!nGift, nGift?.content || '');
  r = await ADM.post('/api/admin/gold', { user_id: 3, amount: 100, kind: 'pembelian' });
  check('Admin: beri 100 emas (pembelian)', r.status === 200 && r.data.ok);
  r = await R.get('/api/notifications');
  const nBuy = r.data.notifications.find((n) => n.title === 'Pembelian diterima' && (n.content || '').includes('100 emas diterima dari pembelian'));
  check('Notifikasi pembelian emas: "Pembelian diterima"', !!nBuy, nBuy?.content || '');
  check('Notifikasi pembelian tidak mengandung kata hadiah', !!nBuy && !/hadiah/i.test(nBuy.title + ' ' + nBuy.content));
  r = await ADM.post('/api/admin/usd', { user_id: 3, amount: 25, kind: 'pembelian' });
  check('Admin: beri 25 USD (pembelian)', r.status === 200 && r.data.ok);
  r = await R.get('/api/notifications');
  const nBuyUsd = r.data.notifications.find((n) => n.title === 'Pembelian diterima' && (n.content || '').includes('Rp457.500 diterima dari pembelian'));
  check('Notifikasi pembelian Rupiah ("Rp457.500 diterima dari pembelian")', !!nBuyUsd, nBuyUsd?.content || '');
  r = await ADM.post('/api/admin/item', { user_id: 3, commodity: 'Senjata', tier: 1, qty: 5, kind: 'pembelian' });
  check('Admin: beri 5× Senjata T1 (pembelian)', r.status === 200 && r.data.ok);
  r = await R.get('/api/notifications');
  const nBuyItem = r.data.notifications.find((n) => n.title === 'Pembelian diterima' && (n.content || '').includes('5× Senjata T1 diterima dari pembelian'));
  check('Notifikasi pembelian barang: "5× Senjata T1 diterima dari pembelian"', !!nBuyItem);
  r = await R.get('/api/inventory');
  const senjataR = r.data.items.find((i) => i.name === 'Senjata');
  check('Inventaris R: Senjata 3 → 8', senjataR && senjataR.qty === 8, `senjata=${senjataR?.qty}`);
  r = await ADM.post('/api/admin/premium', { user_id: 3, months: 1, kind: 'pembelian' });
  check('Admin: beri Premium 1 bulan (pembelian)', r.status === 200 && r.data.ok);
  r = await R.get('/api/notifications');
  const nBuyPrem = r.data.notifications.find((n) => n.title === 'Pembelian diterima' && (n.content || '').includes('Premium 1 bulan diterima dari pembelian'));
  check('Notifikasi pembelian premium', !!nBuyPrem);
  r = await ADM.post('/api/admin/energy', { user_id: 3, kind: 'pembelian' });
  check('Admin: isi energi (pembelian)', r.status === 200 && r.data.ok);
  r = await R.get('/api/notifications');
  const nBuyEn = r.data.notifications.find((n) => n.title === 'Pembelian diterima' && (n.content || '').includes('Energi diisi penuh'));
  check('Notifikasi pembelian energi', !!nBuyEn);
  r = await ADM.get('/api/admin/actions');
  const logBuy = r.data.actions.find((a) => a.action === 'gold' && (a.detail || '').includes('(pembelian)'));
  check('Log admin mencatat jenis pembelian', !!logBuy, logBuy?.detail || '');
  const logGift = r.data.actions.find((a) => a.action === 'gold' && (a.detail || '').includes('(hadiah)'));
  check('Log admin mencatat jenis hadiah', !!logGift, logGift?.detail || '');
  r = await ADM.post('/api/admin/item', { user_id: 3, commodity: 'Besi Mentah', tier: 1, qty: 10, kind: 'hadiah' });
  check('Admin: beri 10× Besi Mentah T1 (bahan mentah)', r.status === 200 && r.data.ok, r.data.error || '');
  r = await R.get('/api/inventory');
  const besiR = r.data.items.find((i) => i.name === 'Besi Mentah');
  check('Inventaris R: 10× Besi Mentah T1', besiR && besiR.qty === 10 && besiR.tier === 1, `besi=${besiR?.qty}`);
  r = await ADM.post('/api/admin/item', { user_id: 3, commodity: 'Barang Palsu', tier: 1, qty: 5 });
  check('Barang tidak dikenal ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/ban', { user_id: 6, reason: 'Tes hadiah massal' });
  check('Admin: ban Y untuk tes hadiah massal', r.status === 200 && r.data.ok);
  const beforeR = (await R.get('/api/me')).data.citizen.gold;
  const beforeY = (await Y.get('/api/me')).data.citizen.gold;
  r = await ADM.post('/api/admin/gift-all', { kind: 'gold', amount: 50, message: 'Terima kasih sudah bermain!' });
  check('Hadiah massal +50 emas terkirim (11 penerima)', r.status === 200 && r.data.ok && r.data.recipients === 11, `recipients=${r.data.recipients}`);
  r = await R.get('/api/me');
  check('R menerima +50 emas dari hadiah massal', r.data.citizen.gold === beforeR + 50, `emas=${r.data.citizen.gold} sebelum=${beforeR}`);
  r = await Y.get('/api/me');
  check('Y yang di-ban TIDAK menerima hadiah massal', r.data.citizen.gold === beforeY, `emas=${r.data.citizen.gold} sebelum=${beforeY}`);
  r = await R.get('/api/notifications');
  const nMass = r.data.notifications.find((n) => n.title === 'Hadiah dari admin' && (n.content || '').includes('+50 emas'));
  check('Notifikasi hadiah massal: "Hadiah dari admin"', !!nMass);
  // Hadiah massal Rupiah (konversi Rp→USD): admin mengetik Rp9.150 yang
  // dikirim sebagai 0,5 USD (pecahan) — JANGAN dibulatkan ke bawah, kalau
  // tidak hadiahnya jadi 0 dan ditolak. Notifikasi menampilkan Rupiah.
  // v7.0.48: hadiah dikreditkan sebagai unit lokal di kurs penerima
  // (0,5 USD × 18300 ÷ kurs) — baca kurs R dulu supaya ekspektasi tepat.
  const meR0 = (await R.get('/api/me')).data;
  const beforeUsdR = meR0.citizen.usd;
  const rateGiftR = meR0.regionCurrency?.rate || 1;
  r = await ADM.post('/api/admin/gift-all', { kind: 'usd', amount: 0.5, message: 'Bonus Rupiah!' });
  check('Hadiah massal Rp9.150 (0,5 USD) terkirim, tidak terpotong jadi 0', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await R.get('/api/me');
  check('R menerima +0,5 USD dari hadiah massal Rupiah (dalam lokal @ kurs R)', Math.abs(r.data.citizen.usd - (beforeUsdR + 0.5 * 18300 / rateGiftR)) < 1, `usd=${r.data.citizen.usd} sebelum=${beforeUsdR} kurs=${rateGiftR}`);
  r = await R.get('/api/notifications');
  const nMassRp = r.data.notifications.find((n) => n.title === 'Hadiah dari admin' && (n.content || '').includes('Rp9.150'));
  check('Notifikasi hadiah massal Rupiah: "+Rp9.150"', !!nMassRp, nMassRp?.content || '');
  r = await ADM.get('/api/admin/actions');
  check('Log admin mencatat hadiah massal', r.data.actions.some((a) => a.action === 'gift_all'));
  r = await ADM.post('/api/admin/gift-all', { kind: 'item', commodity: 'Kayu', tier: 1, amount: 5 });
  check('Hadiah massal 5× Kayu T1 terkirim', r.status === 200 && r.data.ok);
  r = await R.get('/api/inventory');
  const kayuR = r.data.items.find((i) => i.name === 'Kayu');
  check('Inventaris R: 5× Kayu T1 dari hadiah massal', kayuR && kayuR.qty === 5, `kayu=${kayuR?.qty}`);
  r = await ADM.post('/api/admin/gift-all', { kind: 'gold', amount: 0 });
  check('Hadiah massal jumlah 0 ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/gift-all', { kind: 'gold', amount: 1000001 });
  check('Hadiah massal di atas maks ditolak (400)', r.status === 400);
  r = await B.post('/api/admin/gift-all', { kind: 'gold', amount: 50 });
  check('Non-admin tidak bisa hadiah massal (403)', r.status === 403);
  r = await ADM.post('/api/admin/unban', { user_id: 6 });
  check('Admin: unban Y kembali', r.status === 200 && r.data.ok);

  console.log('\n[17b] Hadiah massal: hitung penerima di atas 100 pemain');
  // Bug Khalid 28 Nov 2026: panel Hadiah Massal menampilkan "99 dari 100"
  // padahal populasi 216 — GET /api/admin/players LIMIT 100 tanpa COUNT,
  // jadi angka tampilan hanya menghitung 100 pemain pertama. Server
  // gift-all sendiri sudah benar (tanpa LIMIT); yang diperbaiki hanya
  // angka total/eligible di respons + tampilan panel.
  r = await ADM.get('/api/admin/players');
  check('GET /api/admin/players membawa total + eligible', typeof r.data.total === 'number' && typeof r.data.eligible === 'number', `total=${r.data.total} eligible=${r.data.eligible}`);
  const totalBefore = r.data.total;
  const eligBefore = r.data.eligible;
  check('Total = jumlah pemain saat masih di bawah 100', r.data.total === r.data.players.length, `total=${r.data.total} len=${r.data.players.length}`);
  // Daftarkan 100 pemain lagi → total melewati 100, daftar tetap terpotong.
  // Batas daftar 20/IP/24 jam — sebar 100 pemain ke 5 IP berbeda lewat
  // X-Forwarded-For (pola yang sama seperti [23b]/[28]/[5b]).
  let bulkOk = 0;
  for (let i = 1; i <= 100; i++) {
    const C = new Client();
    C.extraHeaders = { 'X-Forwarded-For': `127.0.0.${101 + Math.floor((i - 1) / 20)}` };
    const rr = await C.post('/api/auth/register', { email: `bulk${i}@test.local`, password: 'rahasia123', username: `pemain_bulk${i}` });
    if (rr.status === 200 && rr.data.ok) bulkOk++;
  }
  check('100 pemain bulk terdaftar', bulkOk === 100, `terdaftar=${bulkOk}`);
  r = await ADM.get('/api/admin/players');
  check('Daftar pemain tetap dibatasi 100 baris', r.data.players.length === 100, `len=${r.data.players.length}`);
  check('Total menghitung semua pemain (bukan 100)', r.data.total === totalBefore + 100, `total=${r.data.total} sebelum=${totalBefore}`);
  check('Eligible menghitung semua yang tidak di-ban', r.data.eligible === eligBefore + 100, `eligible=${r.data.eligible} sebelum=${eligBefore}`);
  // Ban satu pemain bulk → eligible turun 1, total tetap.
  const bulkOne = r.data.players.find((p) => p.username === 'pemain_bulk1');
  check('Pemain bulk1 ada di daftar 100 pertama', !!bulkOne, bulkOne?.username || '');
  r = await ADM.post('/api/admin/ban', { user_id: bulkOne.id, reason: 'Tes hitung penerima' });
  check('Admin: ban pemain bulk1', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await ADM.get('/api/admin/players');
  check('Total tetap setelah ban', r.data.total === totalBefore + 100, `total=${r.data.total}`);
  check('Eligible turun 1 setelah ban', r.data.eligible === eligBefore + 99, `eligible=${r.data.eligible}`);
  r = await ADM.post('/api/admin/unban', { user_id: bulkOne.id });
  check('Admin: unban pemain bulk1 kembali', r.status === 200 && r.data.ok);
  // Filter pencarian ikut dihitung: total/eligible mengikuti filter q.
  r = await ADM.get('/api/admin/players?q=pemain_bulk');
  check('Pencarian bulk: total 100 pemain bulk', r.data.total === 100, `total=${r.data.total}`);
  check('Pencarian bulk: eligible 100 (tidak ada yang di-ban)', r.data.eligible === 100, `eligible=${r.data.eligible}`);

  console.log('\n[18] Inbox admin: tiket Meja Bantuan + laporan chat');
  r = await A.post('/api/support', { type: 'Saran', topic: 'Ekonomi & Pasar', details: 'Saran tes inbox admin ini cukup panjang.' });
  check('A mengirim tiket saran ke Meja Bantuan', r.status === 200 && r.data.ok, r.data.error || '');
  r = await B.get('/api/admin/tickets');
  check('Pemain biasa tidak bisa membuka daftar tiket (403)', r.status === 403);
  r = await ADM.get('/api/admin/tickets');
  const ticket = r.data.tickets.find((t) => t.username === 'warga_satu' && t.type === 'Saran');
  check('Admin melihat tiket A (status baru, info pemain)', r.status === 200 && !!ticket && ticket.status === 'baru' && ticket.publicId === 'PL-000001', `status=${ticket?.status} id=${ticket?.publicId}`);
  const ticketId = ticket.id;
  r = await ADM.post('/api/admin/tickets/' + ticketId + '/reply', { text: 'Terima kasih, saranmu kami tampung.' });
  check('Admin membalas tiket', r.status === 200 && r.data.ok);
  r = await A.get('/api/notifications');
  const nReply = r.data.notifications.find((n) => n.title === 'Balasan dari Admin' && (n.content || '').includes('Terima kasih, saranmu kami tampung.'));
  check('A mendapat notifikasi "Balasan dari Admin"', !!nReply, nReply?.content || '');
  r = await ADM.get('/api/admin/tickets?status=dibaca');
  check('Tiket berubah jadi dibaca setelah dibalas', r.data.tickets.some((t) => t.id === ticketId), `n=${r.data.tickets?.length}`);
  r = await ADM.post('/api/admin/tickets/' + ticketId + '/status', { status: 'selesai' });
  check('Admin menandai tiket selesai', r.status === 200 && r.data.status === 'selesai');
  r = await ADM.get('/api/admin/tickets?status=selesai');
  check('Tiket tampil di filter selesai', r.data.tickets.some((t) => t.id === ticketId));
  r = await ADM.post('/api/admin/tickets/' + ticketId + '/status', { status: 'ngawur' });
  check('Status tiket tidak valid ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/tickets/99999/reply', { text: 'tes' });
  check('Balas tiket tidak ada ditolak (404)', r.status === 404);
  await sleep(6000); // anti-spam chat 5 detik (pesan terakhir A di [16])
  r = await B.get('/api/chat/global');
  const aMsg = r.data.messages.find((m) => m.username === 'warga_satu' && m.content === 'Pesan dengan avatar baru tes');
  check('B menemukan pesan A untuk dilaporkan', !!aMsg);
  r = await B.post('/api/chat/report', { message_id: aMsg.id, reason: 'Spam', details: 'tes laporan inbox' });
  check('B melaporkan pesan A', r.status === 200 && r.data.ok);
  r = await ADM.get('/api/admin/reports');
  const rep = r.data.reports.find((x) => x.message_content === 'Pesan dengan avatar baru tes' && x.reporter_name === 'warga_dua');
  check('Admin melihat laporan chat (pesan + pelapor + alasan)', r.status === 200 && !!rep && rep.reason === 'Spam', `reason=${rep?.reason}`);
  const repId = rep.id;
  r = await ADM.post('/api/admin/reports/' + repId + '/review', { verdict: 'not_proven' });
  check('Admin menandai laporan ditinjau (putusan tidak terbukti)', r.status === 200 && r.data.status === 'reviewed' && r.data.verdict === 'not_proven');
  r = await ADM.get('/api/admin/reports');
  check('Laporan tampil sebagai sudah ditinjau', r.data.reports.find((x) => x.id === repId)?.status === 'reviewed' && r.data.reports.find((x) => x.id === repId)?.verdict === 'not_proven');
  r = await ADM.post('/api/admin/reports/' + repId + '/review', { verdict: 'proven' });
  check('Laporan yang sudah ditinjau tidak bisa ditinjau lagi (400)', r.status === 400);
  r = await B.get('/api/admin/reports');
  check('Pemain biasa tidak bisa membuka daftar laporan (403)', r.status === 403);

  console.log('\n[19] Toko: endpoint shop + data paket');
  r = await A.get('/api/shop');
  check('GET /api/shop 200 (butuh login)', r.status === 200 && Array.isArray(r.data.packages));
  check('Toko punya 6 paket + 6 pilihan premium + 3 boost + 3 paket emas', r.data.packages?.length === 6 && r.data.premium?.length === 6 && r.data.boosts?.length === 3 && r.data.goldPacks?.length === 3);
  const deluxe = r.data.packages.find((p) => p.id === 'deluxe');
  check('Paket Deluxe: best, Rp50.000, HEMAT 14%', deluxe?.best === true && deluxe?.price === 50000 && deluxe?.save === 'HEMAT 14%');
  check('waUrl top-up mengarah ke nomor admin', (r.data.waUrl || '').startsWith('https://wa.me/6285220743283'));

  console.log('\n[20] Bonus konvoi (Tahap 3, BUG-7)');
  // A: 4 bangunan konvoi aktif (langsung via DB — slot Level 1 hanya 1,
  // jadi endpoint build tidak bisa dipakai untuk menguji keempat bonus
  // sekaligus). Perusahaan ringan milik A (produksi dasar 8× Makanan/hari).
  const meA20 = await A.get('/api/me');
  const aId = meA20.data.citizen.id;
  const aRegion = meA20.data.region.id;
  const dbCv = new DatabaseSync(DB_PATH);
  const convoyExp = Date.now() + 7 * 86400000;
  for (const [i, b] of ['health', 'education', 'industry', 'military'].entries()) {
    dbCv.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)')
      .run(aId, i + 1, b, aRegion, convoyExp, Date.now());
  }
  dbCv.prepare("INSERT INTO companies (owner_id, name, about, type, region_id, resource, created_at) VALUES (?,?,?,?,?,?,?)")
    .run(aId, 'Perusahaan Tes', '', 'light', aRegion, '', Date.now());
  // Tahap 6: Industri Ringan kini butuh 1× Gandum Mentah per 1× Makanan —
  // beri bahan supaya produksi 8→9 (+10% Gudang Industri) tetap jalan.
  // v4.6.0: bahan produksi diambil dari STOK perusahaan, bukan inventaris
  // pemilik — isi stok lewat endpoint baru (bahan pindah inventaris → stok).
  const gandumCv = dbCv.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get();
  dbCv.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?)').run(aId, gandumCv.id, 20);
  const cvCompanyId = dbCv.prepare("SELECT id FROM companies WHERE owner_id = ? AND name = 'Perusahaan Tes'").get(aId)?.id;
  r = await A.post(`/api/companies/${cvCompanyId}/stock`, { commodity: 'Gandum Mentah', qty: 20 });
  check('Stok perusahaan: 20 Gandum masuk stok', r.status === 200 && r.data.stock?.[0]?.qty === 20, `status=${r.status} ${r.data.error || ''}`);
  const beforeFood = (await A.get('/api/inventory')).data.items.find((x) => x.name === 'Makanan');
  const beforeFoodQty = beforeFood ? beforeFood.qty : 0;
  // Picu tick harian lagi (mundurkan tanggal seperti [12]).
  const yesterday2 = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  dbCv.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday2);
  dbCv.close();
  await A.get('/api/me'); // request ini memicu maybeTick (async)
  await sleep(1500);
  r = await A.get('/api/me');
  check('Rumah Sakit Lapangan: energi pulih ke 110 setelah tick', r.data.citizen.energy === 110, `energi=${r.data.citizen.energy}`);
  check('/api/me: energyCap 110 dengan Rumah Sakit Lapangan', r.data.citizen.energyCap === 110, `cap=${r.data.citizen.energyCap}`);
  check('/api/me: trainCosts.strength diskon 10% (2 → 1 emas)', r.data.citizen.trainCosts?.strength === 1, JSON.stringify(r.data.citizen.trainCosts));
  r = await A.get('/api/inventory');
  const afterFood = r.data.items.find((x) => x.name === 'Makanan');
  check('Gudang Industri: produksi Makanan 8 → 9 (+10%)', afterFood && afterFood.qty === beforeFoodQty + 9, `sebelum=${beforeFoodQty} sesudah=${afterFood?.qty}`);
  const meBeforeTrain = (await A.get('/api/me')).data.citizen;
  const goldBeforeTrain = meBeforeTrain.gold;
  const lvlBeforeTrain = meBeforeTrain.level;
  await resetTrainCooldown(A);
  r = await A.post('/api/train', { attr: 'str' });
  const meAfterTrain = (await A.get('/api/me')).data.citizen;
  // Latih +40 XP (level 1–9 ×2, v7.0.13) bisa memicu naik level — bonus
  // naik level (5 emas × level baru) ikut masuk ke saldo.
  let lvlGold = 0;
  for (let lv = lvlBeforeTrain + 1; lv <= meAfterTrain.level; lv++) lvlGold += 5 * lv;
  check('Sekolah Keliling: latih str hanya potong 1 emas (bukan 2)', r.status === 200 && r.data.cost === 1 && meAfterTrain.gold === goldBeforeTrain - 1 + lvlGold, `status=${r.status} cost=${r.data.cost} level=${lvlBeforeTrain}->${meAfterTrain.level} ${r.data.error || ''}`);
  // Pos Militer: perang di Jakarta (wilayah A) + serangan pembela.
  // Kekuatan A kini 2 (latih [4] + latih di atas) → dasar 20+5×2=30 → +10% = 33.
  const dbWar = new DatabaseSync(DB_PATH);
  const warIns = dbWar.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run('Perang Tes Jakarta', aRegion, 'Pemberontak Jakarta', 'Republik Indonesia', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
  const warId = Number(warIns.lastInsertRowid);
  dbWar.close();
  r = await A.get('/api/wars/' + warId);
  check('Perang membawa label penyerang/pembela (BUG-12)', r.data.war.attacker_label === 'Pemberontak Jakarta' && r.data.war.defender_label === 'Republik Indonesia', JSON.stringify(r.data.war));
  r = await A.post(`/api/wars/${warId}/attack`, { side: 'defender', ammo: 'Senjata' });
  check('Pos Militer: kerusakan perang 30 → 33 (+10%)', r.status === 200 && r.data.damage === 33, `damage=${r.data.damage} ${r.data.error || ''}`);
  // v8.0.40 (Lane 6): pratinjau serangan — angka sama dengan serangan nyata,
  // tanpa memotong energi/amunisi.
  const meBeforePreview = (await A.get('/api/me')).data.citizen;
  r = await A.get(`/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`);
  check('Pratinjau serangan: damage 33 = serangan nyata (Senjata T1, 10 energi) + bisa menyerang', r.status === 200 && r.data.damage === 33 && r.data.canAttack === true, `damage=${r.data.damage} canAttack=${r.data.canAttack} ${r.data.error || ''}`);
  r = await A.get(`/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=30`);
  check('Pratinjau energi 30: dasar 30 × 1,4 = 42 → +10% Pos Militer = 46', r.status === 200 && r.data.damage === 46, `damage=${r.data.damage}`);
  const meAfterPreview = (await A.get('/api/me')).data.citizen;
  check('Pratinjau TIDAK memotong energi', meAfterPreview.energy === meBeforePreview.energy, `energy=${meBeforePreview.energy}→${meAfterPreview.energy}`);
  const dbWar2 = new DatabaseSync(DB_PATH);
  dbWar2.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), meBeforePreview.id);
  dbWar2.close();
  r = await A.post(`/api/wars/${warId}/attack`, { side: 'defender', ammo: 'Senjata', tier: 1, energy: 30 });
  check('Serangan nyata energi 30 = pratinjau (46)', r.status === 200 && r.data.damage === 46, `damage=${r.data.damage}`);
  r = await A.get(`/api/wars/${warId}/preview?tier=6`);
  check('Pratinjau tier 6 ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await A.get(`/api/wars/${warId}/preview?energy=5`);
  check('Pratinjau energi 5 ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await A.get('/api/wars/999999/preview');
  check('Pratinjau perang tidak ada ditolak (404)', r.status === 404, `status=${r.status}`);

  console.log('\n[22] Tahap 4 — Pasar/Ekonomi, energi, pengumuman, hadiah barang');
  // Helper: paksa tick harian (mundurkan tanggal seperti [12]).
  const forceTick = async (client) => {
    const dbF = new DatabaseSync(DB_PATH);
    const yd = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    dbF.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yd);
    dbF.close();
    await client.get('/api/me');
    await sleep(1500);
  };
  const C = new Client();
  const D = new Client();
  const E = new Client();
  const F = new Client();
  r = await C.post('/api/auth/register', { email: 'tahap4c@test.local', password: 'rahasia123', username: 'tahap4_c' });
  check('Tahap 4: C mendaftar', r.status === 200 && r.data.ok);
  r = await D.post('/api/auth/register', { email: 'tahap4d@test.local', password: 'rahasia123', username: 'tahap4_d' });
  check('Tahap 4: D mendaftar', r.status === 200 && r.data.ok);
  r = await E.post('/api/auth/register', { email: 'tahap4e@test.local', password: 'rahasia123', username: 'tahap4_e' });
  check('Tahap 4: E mendaftar', r.status === 200 && r.data.ok);
  r = await F.post('/api/auth/register', { email: 'tahap4f@test.local', password: 'rahasia123', username: 'tahap4_f' });
  check('Tahap 4: F mendaftar', r.status === 200 && r.data.ok);
  const meC = (await C.get('/api/me')).data;
  const meD = (await D.get('/api/me')).data;
  const meE = (await E.get('/api/me')).data;
  const meF = (await F.get('/api/me')).data;
  const cId = meC.citizen.id; const dId = meD.citizen.id;
  const eId = meE.citizen.id; const fId = meF.citizen.id;
  const cUserId = meC.user.id;
  const market0 = await C.get('/api/market?scope=local');
  const besiId = market0.data.commodities.find((x) => x.name === 'Besi Mentah').id;
  const makananId = market0.data.commodities.find((x) => x.name === 'Makanan').id;
  const db4 = new DatabaseSync(DB_PATH);
  // Redesain dunia: C/D lahir di wilayah acak (merdeka, pajak 0%) —
  // pindah keduanya ke wilayah Nusantara (region 1, ibu kota) agar pajak
  // penjual 2% + kas negara bisa dicek di [22c]/[22d] di bawah ini.
  // Pajak mengikuti kewarganegaraan (home_region_id), jadi keduanya disetel.
  db4.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?)').run(nusantaraCapitalId, nusantaraCapitalId, cId, dId);
  const setInv = (citizenId, commodityId, qty) => db4.prepare(
    'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?')
    .run(citizenId, commodityId, qty, qty);
  const invQty = (citizenId, commodityId) => {
    const row = db4.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(citizenId, commodityId);
    return row ? row.qty : 0;
  };

  console.log('  [22a] Grafik harga');
  const nowMs4 = Date.now();
  // "1 jam lalu" bisa jatuh ke KEMARIN bila tes jalan 00:00–01:00 UTC —
  // jepit ke dalam hari ini supaya bucket "hari ini" tetap 2 transaksi.
  // (Flake pra-ada: 2 run 29 Nov 2026 00:01 + 00:06 UTC gagal di cek ini.)
  const startOfTodayMs = Date.parse(new Date(nowMs4).toISOString().slice(0, 10) + 'T00:00:00.000Z');
  const oneHourAgoMs = Math.max(nowMs4 - 3600000, startOfTodayMs + 60000);
  for (const [i, ts] of [nowMs4, oneHourAgoMs, nowMs4 - 86400000].entries()) {
    db4.prepare('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cId, dId, 'local', besiId, 1, 10, 10, 100, ts);
  }
  r = await C.get(`/api/market/prices?commodity_id=${besiId}&days=14`);
  const todayStr = new Date(nowMs4).toISOString().slice(0, 10);
  const todayBucket = (r.data.days || []).find((d) => d.date === todayStr);
  check('Grafik harga: 2 hari terisi (hari ini + kemarin)', r.status === 200 && r.data.days.length === 2, `days=${r.data.days?.length}`);
  check('Grafik harga hari ini: 2 transaksi, 20 unit, rata-rata 10', !!todayBucket && todayBucket.tx === 2 && todayBucket.volume === 20 && todayBucket.avg === 10, JSON.stringify(todayBucket));
  r = await C.get('/api/market/prices?days=14');
  check('Grafik harga tanpa commodity_id ditolak (400)', r.status === 400);

  console.log('  [22b] Harga pasar bebas (tanpa median/band, v7.0.21)');
  setInv(cId, besiId, 20);
  // Dulu (s/d v7.0.18): jual @100 ditolak "di luar batas wajar" karena
  // median 10 → batas 2,5–40. Band median DIHAPUS (perintah pemilik
  // 30 Nov 2026: "gada median, ga bebas dong") — harga berapa pun diterima.
  // Penawaran/order uji dibatalkan lagi supaya tidak mengotori seksi berikut.
  r = await C.post('/api/market/sell', { scope: 'local', commodity_id: besiId, tier: 1, qty: 10, price: toLocal(100) });
  check('Jual @100 (10× median lama) DITERIMA — harga bebas', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  const freeOfferId = r.data.offerId;
  const bandFlags = db4.prepare("SELECT COUNT(*) AS n FROM market_flags WHERE kind = 'price_band'").get();
  check('Tidak ada lagi tanda price_band di market_flags', Number(bandFlags.n) === 0, `n=${bandFlags.n}`);
  r = await C.post('/api/market/cancel', { offer_id: freeOfferId });
  check('Batalkan penawaran uji @100', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/sell', { scope: 'local', commodity_id: besiId, tier: 1, qty: 10, price: toLocal(10) });
  check('Jual @10 berhasil', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/buy-order', { scope: 'local', commodity_id: besiId, tier: 1, qty: 10, price: toLocal(100) });
  check('Order beli @100 DITERIMA — harga bebas', r.status === 200 && !!r.data.orderId, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/buy-order/cancel', { order_id: r.data.orderId });
  check('Batalkan order beli uji @100', r.status === 200, `status=${r.status} ${r.data.error || ''}`);

  console.log('  [22b2] Harga pasar bebas per scope — kasus DAMIANEL (v7.0.21)');
  // Dulu (fix #55, v7.0.9): median dipisah per scope agar jual lokal
  // Tembaga @1,97 USD (Rp36.000) tidak ditolak median global (~0,10 emas).
  // Kini (v7.0.21): median DIHAPUS SELURUHNYA — harga berapa pun, di
  // lingkup mana pun, diterima. Seed market_tx di bawah hanya mengisi
  // grafik harga; tidak ada lagi validasi band yang memakainya.
  const tembagaId = market0.data.commodities.find((x) => x.name === 'Tembaga Mentah').id;
  const nowMs55 = Date.now();
  for (let i = 0; i < 5; i++) {
    db4.prepare('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cId, dId, 'global', tembagaId, 1, 10, 0.06, 0.6, nowMs55 - i * 1000);
  }
  for (let i = 0; i < 3; i++) {
    db4.prepare('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cId, dId, 'local', tembagaId, 1, 10, 1.99, 19.9, nowMs55 - i * 1000);
  }
  setInv(cId, tembagaId, 20);
  setInv(dId, tembagaId, 20);
  // Lokal: Rp36.000 (1,97 USD) tetap lolos; @100 juga lolos sekarang.
  r = await C.post('/api/market/sell', { scope: 'local', commodity_id: tembagaId, tier: 1, qty: 10, price: toLocal(1.97) });
  check('Jual lokal Tembaga @1,97 USD (Rp36.000, sesuai nilai inventori) berhasil', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/sell', { scope: 'local', commodity_id: tembagaId, tier: 1, qty: 10, price: toLocal(100) });
  check('Jual lokal @100 DITERIMA — harga bebas', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/cancel', { offer_id: r.data.offerId });
  check('Batalkan penawaran uji lokal @100', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Global: 0,06 lolos; 10 lolos; dan KASUS DAMIANEL — 2 emas (20× median
  // lama ~0,10) kini DITERIMA.
  r = await D.post('/api/market/sell', { scope: 'global', commodity_id: tembagaId, tier: 1, qty: 10, price: 0.06 });
  check('Jual global Tembaga @0,06 emas berhasil', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/market/sell', { scope: 'global', commodity_id: tembagaId, tier: 1, qty: 10, price: 10 });
  check('Jual global @10 DITERIMA — harga bebas', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/market/cancel', { offer_id: r.data.offerId });
  check('Batalkan penawaran uji global @10', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/market/sell', { scope: 'global', commodity_id: tembagaId, tier: 1, qty: 10, price: 2 });
  check('Jual global Tembaga @2 emas DITERIMA (kasus DAMIANEL: 20× median lama 0,10)', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/market/cancel', { offer_id: r.data.offerId });
  check('Batalkan penawaran uji global @2 emas', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Order beli: jalur yang sama — harga bebas, per scope.
  r = await C.post('/api/market/buy-order', { scope: 'local', commodity_id: tembagaId, tier: 1, qty: 10, price: toLocal(1.97) });
  check('Order beli lokal Tembaga @1,97 USD berhasil', r.status === 200 && !!r.data.orderId, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/buy-order', { scope: 'local', commodity_id: tembagaId, tier: 1, qty: 10, price: toLocal(100) });
  check('Order beli lokal @100 DITERIMA — harga bebas', r.status === 200 && !!r.data.orderId, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post('/api/market/buy-order/cancel', { order_id: r.data.orderId });
  check('Batalkan order beli uji lokal @100', r.status === 200, `status=${r.status} ${r.data.error || ''}`);

  console.log('  [22c] Order beli tanpa escrow + pajak ke kas negara');
  // v7.0.48: C/D mendaftar SETELAH tick (kurs wilayah sudah bergerak dari
  // 1), jadi saldo awal lokal mereka bukan 9.150.000. Samakan dulu: kurs
  // semua wilayah → 1 dan saldo C/D → 500 USD lokal, supaya aritmetika
  // seksi ini (500 → 446, terima 52,92) tetap deterministik.
  db4.prepare('UPDATE regions SET exchange_rate = 1').run();
  db4.prepare('UPDATE citizens SET usd = ? WHERE id IN (?, ?)').run(toLocal(500), cId, dId);
  const usdC0 = (await C.get('/api/me')).data.citizen.usd;
  check('C mulai dengan 500 USD (9.150.000 lokal @ kurs 1)', usdC0 === toLocal(500), `usd=${usdC0}`);
  r = await C.post('/api/market/buy-order', { scope: 'local', commodity_id: besiId, tier: 1, qty: 10, price: toLocal(9) });
  check('Order beli 10× Besi @9 dipasang', r.status === 200 && !!r.data.orderId, `status=${r.status} ${r.data.error || ''}`);
  const buyOrderId = r.data.orderId;
  check('Pasang order TIDAK memotong saldo (tetap 500 USD)', (await C.get('/api/me')).data.citizen.usd === toLocal(500));
  r = await C.get('/api/market?scope=local');
  const listedOrder = (r.data.buyOrders || []).find((o) => o.id === buyOrderId);
  check('Order beli tampil di order book', !!listedOrder && listedOrder.buyer === 'tahap4_c' && listedOrder.qty - listedOrder.qty_filled === 10);
  const treasury0 = (await C.get('/api/country')).data.country.treasury_usd;
  setInv(dId, besiId, 20);
  const usdD0 = (await D.get('/api/me')).data.citizen.usd;
  r = await D.post('/api/market/sell-to-order', { order_id: buyOrderId, qty: 6 });
  check('Jual 6 unit ke order beli berhasil', r.status === 200 && r.data.sellerReceives === 52.92, `status=${r.status} ${JSON.stringify(r.data)}`);
  check('Pembeli dipotong 54 USD saat barang dibeli (500 → 446 = 8.161.800 lokal)', eq((await C.get('/api/me')).data.citizen.usd, toLocal(446)));
  check('Penjual terima 52,92 USD (54 − pajak 2% = 968.436 lokal)', eq((await D.get('/api/me')).data.citizen.usd, usdD0 + toLocal(52.92)));
  check('Pembeli terima 6× Besi (10 → 16)', invQty(cId, besiId) === 16, `besi=${invQty(cId, besiId)}`);
  r = await C.get('/api/market?scope=local');
  const myOrder = (r.data.myBuyOrders || []).find((o) => o.id === buyOrderId);
  check('Order terisi 6/10', !!myOrder && myOrder.qty_filled === 6, JSON.stringify(myOrder));
  const treasury1 = (await C.get('/api/country')).data.country.treasury_usd;
  check('Pajak 1,08 USD masuk kas negara', eq(treasury1 - treasury0, 1.08), `delta=${treasury1 - treasury0}`);
  const ledger = (await C.get('/api/country')).data.treasuryTx || [];
  check('Buku kas mencatat pajak 1,08 USD', ledger.some((t) => t.currency === 'usd' && eq(t.amount, 1.08)));
  r = await D.post('/api/market/sell-to-order', { order_id: buyOrderId, qty: 5 });
  check('Jual melebihi sisa order (4) ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await C.post('/api/market/sell-to-order', { order_id: buyOrderId, qty: 1 });
  check('Jual ke order beli sendiri ditolak (400)', r.status === 400);
  r = await C.post('/api/market/buy-order/cancel', { order_id: buyOrderId });
  check('Batal order: tanpa refund, saldo tetap 446', r.status === 200 && eq(r.data.refund, 0) && (await C.get('/api/me')).data.citizen.usd === toLocal(446), `status=${r.status} ${JSON.stringify(r.data)}`);

  // Pembeli dipotong SAAT barang dibeli: bila saldo habis saat dipenuhi,
  // jual gagal 400 dan tidak ada yang berubah.
  r = await C.post('/api/market/buy-order', { scope: 'local', commodity_id: besiId, tier: 1, qty: 10, price: toLocal(9) });
  check('Order beli baru dipasang (saldo tetap 446)', r.status === 200 && !!r.data.orderId && (await C.get('/api/me')).data.citizen.usd === toLocal(446), `status=${r.status} ${r.data.error || ''}`);
  const buyOrderId2 = r.data.orderId;
  const usdD1 = (await D.get('/api/me')).data.citizen.usd;
  const besiD1 = invQty(dId, besiId);
  db4.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(toLocal(50), cId);
  r = await D.post('/api/market/sell-to-order', { order_id: buyOrderId2, qty: 10 });
  check('Jual ke order yang pembelinya kehabisan saldo ditolak (400)', r.status === 400 && /Saldo pembeli tidak cukup/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  check('Gagal jual: saldo penjual utuh', eq((await D.get('/api/me')).data.citizen.usd, usdD1));
  check('Gagal jual: barang penjual utuh', invQty(dId, besiId) === besiD1, `besi=${invQty(dId, besiId)}`);
  check('Gagal jual: saldo pembeli tetap 50', (await C.get('/api/me')).data.citizen.usd === toLocal(50));
  r = await C.get('/api/market?scope=local');
  const myOrder2 = (r.data.myBuyOrders || []).find((o) => o.id === buyOrderId2);
  check('Gagal jual: order tetap 0/10', !!myOrder2 && myOrder2.qty_filled === 0, JSON.stringify(myOrder2));
  db4.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(toLocal(446), cId);
  r = await C.post('/api/market/buy-order/cancel', { order_id: buyOrderId2 });
  check('Batal order kedua berhasil', r.status === 200, `status=${r.status}`);

  console.log('  [22d] Pajak pasar biasa masuk kas negara (BUG-8)');
  // Redesain dunia: A di Jakarta (merdeka) — pindah A ke wilayah Nusantara
  // (region 1, sama seperti B sejak [7]) agar kas negara bisa dibaca.
  const db22d = new DatabaseSync(DB_PATH);
  db22d.prepare("UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username IN ('warga_satu','warga_dua'))").run(nusantaraCapitalId, nusantaraCapitalId);
  db22d.close();
  const treasury2 = (await A.get('/api/country')).data.country.treasury_usd;
  const usdA0 = (await A.get('/api/me')).data.citizen.usd;
  const usdB0 = (await B.get('/api/me')).data.citizen.usd;
  setInv(2, makananId, 10);
  r = await B.post('/api/market/sell', { scope: 'local', commodity_id: makananId, tier: 1, qty: 10, price: toLocal(9) });
  check('B pasang jual 10× Makanan @9', r.status === 200 && !!r.data.offerId, `status=${r.status}`);
  r = await A.post('/api/market/buy', { offer_id: r.data.offerId, qty: 10 });
  check('A membeli 10× Makanan', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('A bayar 90 USD', eq((await A.get('/api/me')).data.citizen.usd, usdA0 - toLocal(90)));
  check('B terima 88,20 USD (90 − pajak 2%)', eq((await B.get('/api/me')).data.citizen.usd, usdB0 + toLocal(88.2)));
  const treasury3 = (await A.get('/api/country')).data.country.treasury_usd;
  check('Pajak 1,80 USD masuk kas negara', eq(treasury3 - treasury2, 1.8), `delta=${treasury3 - treasury2}`);

  console.log('  [22e] Deteksi wash trading');
  setInv(fId, besiId, 40);
  for (let i = 0; i < 3; i++) {
    const sell = await F.post('/api/market/sell', { scope: 'local', commodity_id: besiId, tier: 1, qty: 10, price: toLocal(10) });
    check(`Wash ${i + 1}/3: F pasang jual`, sell.status === 200, `status=${sell.status}`);
    const buy = await E.post('/api/market/buy', { offer_id: sell.data.offerId, qty: 10 });
    check(`Wash ${i + 1}/3: E membeli`, buy.status === 200, `status=${buy.status}`);
    const flags = db4.prepare("SELECT COUNT(*) AS n FROM market_flags WHERE kind = 'wash_trade' AND buyer_id = ? AND seller_id = ?").get(eId, fId);
    if (i < 2) check(`Wash: belum ditandai setelah ${i + 1} transaksi`, Number(flags.n) === 0, `n=${flags.n}`);
    else check('Wash: ditandai setelah 3 transaksi bolak-balik', Number(flags.n) >= 1, `n=${flags.n}`);
  }

  console.log('  [22f] Rantai produksi Pabrik (Besi Mentah → Bahan Bangunan)');
  db4.prepare('UPDATE citizens SET gold = 200 WHERE id = ?').run(cId);
  seedBuildMaterials(db4, cId, 100); // v6.0.31: bahan konstruksi pendirian
  r = await C.post('/api/companies', { type: 'factory', name: 'Pabrik Tes' });
  check('Pabrik didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const bahanId = market0.data.commodities.find((x) => x.name === 'Bahan Bangunan').id;
  const pabrikTesId = r.data.companyId;
  const stockQty = (companyId, commodityId) => db4.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ?').get(companyId, commodityId)?.qty || 0;
  setInv(cId, besiId, 25);
  // v7.0.81: seedBuildMaterials kini ikut memberi 100× Bahan Bangunan
  // (lima bahan) — nol-kan dulu supaya cek produksi tetap 10/12 (dulu
  // inventaris Bahan Bangunan mulai dari 0).
  setInv(cId, bahanId, 0);
  // v4.6.0: produksi mengambil dari STOK perusahaan — isi stok dulu.
  r = await C.post(`/api/companies/${pabrikTesId}/stock`, { commodity: 'Besi Mentah', qty: 25 });
  check('Stok Pabrik Tes: 25 Besi masuk stok', r.status === 200 && r.data.stock?.[0]?.qty === 25, `status=${r.status} ${r.data.error || ''}`);
  await forceTick(C);
  check('Tick 1: 20 Besi → 10 Bahan Bangunan (stok Besi 25 → 5)', invQty(cId, bahanId) === 10 && stockQty(pabrikTesId, besiId) === 5, `bahan=${invQty(cId, bahanId)} stokBesi=${stockQty(pabrikTesId, besiId)}`);
  await forceTick(C);
  check('Tick 2: 4 Besi → 2 Bahan Bangunan (stok Besi 5 → 1, total 12)', invQty(cId, bahanId) === 12 && stockQty(pabrikTesId, besiId) === 1, `bahan=${invQty(cId, bahanId)} stokBesi=${stockQty(pabrikTesId, besiId)}`);
  await forceTick(C);
  check('Tick 3: Besi 1 → produksi 0 (tetap 12)', invQty(cId, bahanId) === 12 && stockQty(pabrikTesId, besiId) === 1);
  r = await C.get('/api/notifications');
  check('Pabrik kekurangan bahan: notifikasi dikirim', (r.data.notifications || []).some((n) => n.title === 'Pabrik Tes kekurangan bahan'));

  console.log('  [22g] Retensi data');
  const old = Date.now() - 200 * 86400000;
  db4.prepare("INSERT INTO chat_messages (room, citizen_id, content, created_at) VALUES ('global',?,?,?)").run(aId, 'Pesan lama 100 hari', Date.now() - 100 * 86400000);
  db4.prepare("INSERT INTO chat_messages (room, citizen_id, content, created_at) VALUES ('global',?,?,?)").run(aId, 'Pesan baru 1 hari', Date.now() - 86400000);
  db4.prepare('INSERT INTO notifications (citizen_id, category, title, content, is_read, created_at) VALUES (?,?,?,?,?,?)').run(aId, 'SISTEM', 'Notif lama dibaca', '', 1, Date.now() - 40 * 86400000);
  db4.prepare('INSERT INTO notifications (citizen_id, category, title, content, is_read, created_at) VALUES (?,?,?,?,?,?)').run(aId, 'SISTEM', 'Notif lama belum dibaca', '', 0, Date.now() - 40 * 86400000);
  db4.prepare('INSERT INTO notifications (citizen_id, category, title, content, is_read, created_at) VALUES (?,?,?,?,?,?)').run(aId, 'SISTEM', 'Notif baru dibaca', '', 1, Date.now() - 86400000);
  db4.prepare('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(aId, 2, 'local', besiId, 1, 5, 10, 50, old);
  db4.prepare('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(aId, 2, 'local', besiId, 1, 5, 10, 50, Date.now() - 86400000);
  db4.prepare('INSERT INTO fx_history (price, volume, created_at) VALUES (?,?,?)').run(10, 5, old);
  db4.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)').run(warId, aId, 'defender', 10, 'Senjata', old);
  await forceTick(A);
  const cnt = (table, cond) => Number(db4.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${cond}`).get().n);
  check('Retensi: chat >90 hari dihapus, yang baru tetap', cnt('chat_messages', "content = 'Pesan lama 100 hari'") === 0 && cnt('chat_messages', "content = 'Pesan baru 1 hari'") === 1);
  check('Retensi: notifikasi terbaca >30 hari dihapus', cnt('notifications', "title = 'Notif lama dibaca'") === 0 && cnt('notifications', "title = 'Notif baru dibaca'") === 1);
  check('Retensi: notifikasi BELUM dibaca dipertahankan', cnt('notifications', "title = 'Notif lama belum dibaca'") === 1);
  check('Retensi: market_tx + fx_history + war_attacks >180 hari dihapus', cnt('market_tx', `created_at = ${old}`) === 0 && cnt('fx_history', `created_at = ${old}`) === 0 && cnt('war_attacks', `created_at = ${old}`) === 0);
  db4.close();

  console.log('  [22h] Regen energi + batas per level');
  const dbE = new DatabaseSync(DB_PATH);
  const setEnergy = (energy, updatedAt) => dbE.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, updatedAt, dId);
  setEnergy(50, Date.now() - 10 * 60000);
  r = await D.get('/api/me');
  check('Regen: 50 + 10 menit × 2 = 70', r.data.citizen.energy === 70, `energi=${r.data.citizen.energy}`);
  setEnergy(99, Date.now() - 10 * 60000);
  r = await D.get('/api/me');
  check('Regen berhenti di cap 100 (bukan 119)', r.data.citizen.energy === 100, `energi=${r.data.citizen.energy}`);
  setEnergy(0, Date.now() - 5 * 3600000);
  r = await D.get('/api/me');
  check('Regen offline 5 jam: tetap cap 100 (bukan 600)', r.data.citizen.energy === 100, `energi=${r.data.citizen.energy}`);
  setEnergy(50, Date.now() + 60000);
  r = await D.get('/api/me');
  check('Regen: jam di masa depan tidak menambah energi', r.data.citizen.energy === 50, `energi=${r.data.citizen.energy}`);
  dbE.prepare('UPDATE citizens SET level = 3 WHERE id = ?').run(dId);
  r = await D.get('/api/me');
  check('Cap level 3 = 110 (100 + 5×2)', r.data.citizen.energyCap === 110, `cap=${r.data.citizen.energyCap}`);
  dbE.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(Date.now() + 86400000, meD.user.id);
  r = await D.get('/api/me');
  check('Cap level 3 + Premium = 130 (+20)', r.data.citizen.energyCap === 130, `cap=${r.data.citizen.energyCap}`);
  dbE.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)')
    .run(dId, 1, 'health', 1, Date.now() + 7 * 86400000, Date.now());
  r = await D.get('/api/me');
  check('Cap level 3 + Premium + RS Lapangan = 140 (+10)', r.data.citizen.energyCap === 140, `cap=${r.data.citizen.energyCap}`);
  dbE.prepare("DELETE FROM convoys WHERE citizen_id = ? AND building = 'health'").run(dId);
  dbE.prepare('UPDATE citizens SET level = 1 WHERE id = ?').run(dId);
  dbE.prepare('UPDATE users SET premium_until = 0 WHERE id = ?').run(meD.user.id);
  r = await D.get('/api/me');
  check('Cap kembali 100 setelah bonus dicabut', r.data.citizen.energyCap === 100, `cap=${r.data.citizen.energyCap}`);
  dbE.close();

  console.log('  [22i] Pengumuman update (Apa yang Baru)');
  r = await C.get('/api/announcements');
  const seeded = (r.data.announcements || []).find((a) => a.num === 1);
  check('Pengumuman Update #1 ter-seed (Tahap 4)', r.status === 200 && !!seeded && /Pasar Lebih Dalam/.test(seeded.title), `n=${r.data.announcements?.length}`);
  check('Update #1 berisi regen + cap level + perisai + suara', !!seeded && /\+2/.test(seeded.body) && /perisai/i.test(seeded.body) && /ketukan/i.test(seeded.body));
  const seeded2 = (r.data.announcements || []).find((a) => a.num === 2);
  check('Pengumuman Update #2 ter-seed (Tahap 5)', !!seeded2, `n=${r.data.announcements?.length}`);
  // v7.0.39: C terdaftar SETELAH seed pengumuman — pengumuman lama dianggap
  // sudah dibaca (tidak spam warga baru), jadi unreadCount mulai dari 0.
  check('Pengumuman lama sudah dibaca untuk warga baru (v7.0.39)', !!seeded && seeded.read === true && !!seeded2 && seeded2.read === true, `read1=${seeded?.read} read2=${seeded2?.read}`);
  check('Unread = 0 untuk warga baru (pengumuman lama tidak dihitung)', r.data.unreadCount === 0, `unread=${r.data.unreadCount}`);
  r = await C.post('/api/announcements/read', { id: seeded.id });
  check('Tandai dibaca berhasil', r.status === 200);
  r = await C.get('/api/announcements');
  check('Unread tetap 0 setelah tandai dibaca (sudah dibaca sejak awal)', r.data.unreadCount === 0, `unread=${r.data.unreadCount}`);
  r = await C.post('/api/announcements/read', { id: 999999 });
  check('Tandai dibaca id tidak ada → 404', r.status === 404);
  r = await C.post('/api/announcements/read', {});
  check('Tandai dibaca tanpa id → 400', r.status === 400);
  r = await C.post('/api/admin/announcements', { title: 'X', body: 'Y' });
  check('Pemain biasa tidak bisa membuat pengumuman (403)', r.status === 403);
  r = await ADM.post('/api/admin/announcements', { title: 'Update Tes E2E', body: 'Isi tes.' });
  check('Admin membuat pengumuman', r.status === 200 && !!r.data.id, `status=${r.status} ${r.data.error || ''}`);
  const annTestId = r.data.id;
  r = await C.get('/api/announcements');
  const newest = (r.data.announcements || [])[0];
  check('Pengumuman baru = Update #3 (terbaru dulu; #2 sudah ter-seed Tahap 5)', !!newest && newest.num === 3 && newest.title === 'Update Tes E2E', JSON.stringify(newest));
  check('Unread naik jadi 1 (pengumuman baru setelah daftar belum dibaca)', r.data.unreadCount === 1, `unread=${r.data.unreadCount}`);
  r = await C.post('/api/announcements/read', { id: annTestId });
  check('Tandai pengumuman baru dibaca', r.status === 200);
  r = await C.get('/api/announcements');
  check('Unread kembali 0 setelah pengumuman baru dibaca', r.data.unreadCount === 0, `unread=${r.data.unreadCount}`);
  r = await ADM.post('/api/admin/announcements', { title: '', body: 'X' });
  check('Pengumuman tanpa judul ditolak (400)', r.status === 400);
  r = await ADM.post(`/api/admin/announcements/${annTestId}/delete`);
  check('Admin menghapus pengumuman', r.status === 200);
  r = await ADM.post(`/api/admin/announcements/${annTestId}/delete`);
  check('Hapus pengumuman yang sama lagi → 404', r.status === 404);
  r = await ADM.get('/api/admin/market-flags');
  check('Admin melihat tanda pasar (wash_trade; price_band tidak lagi dibuat sejak v7.0.21)', r.status === 200 && (r.data.flags || []).some((f) => f.kind === 'wash_trade'), `flags=${(r.data.flags || []).length}`);
  r = await C.get('/api/admin/market-flags');
  check('Pemain biasa tidak bisa melihat tanda pasar (403)', r.status === 403);

  console.log('  [22j] Hadiah barang tanpa batas jumlah');
  const besiC0 = (await C.get('/api/inventory')).data.items.find((x) => x.name === 'Besi Mentah')?.qty || 0;
  r = await ADM.post('/api/admin/item', { user_id: cUserId, commodity: 'Besi Mentah', tier: 1, qty: 50000 });
  check('Grant 50.000× Besi Mentah lolos (tanpa batas)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const besiC1 = (await C.get('/api/inventory')).data.items.find((x) => x.name === 'Besi Mentah')?.qty || 0;
  check('Inventaris C bertambah 50.000 Besi', besiC1 === besiC0 + 50000, `${besiC0} → ${besiC1}`);
  r = await ADM.post('/api/admin/item', { user_id: cUserId, commodity: 'Besi Mentah', tier: 1, qty: 0 });
  check('Grant barang 0 tetap ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/item', { user_id: cUserId, commodity: 'Besi Mentah', tier: 1, qty: -5 });
  check('Grant barang negatif tetap ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/item', { user_id: cUserId, commodity: 'Besi Mentah', tier: 1, qty: 10.5 });
  check('Grant barang pecahan tetap ditolak (400)', r.status === 400);
  const kayuC0 = (await C.get('/api/inventory')).data.items.find((x) => x.name === 'Kayu')?.qty || 0;
  r = await ADM.post('/api/admin/gift-all', { kind: 'item', commodity: 'Kayu', tier: 1, amount: 50000 });
  check('Gift-all 50.000× Kayu lolos (tanpa batas)', r.status === 200 && r.data.recipients >= 1, `status=${r.status} ${r.data.error || ''}`);
  const kayuC = (await C.get('/api/inventory')).data.items.find((x) => x.name === 'Kayu')?.qty || 0;
  check('C menerima 50.000× Kayu dari gift-all', kayuC === kayuC0 + 50000, `kayu=${kayuC0} → ${kayuC}`);
  r = await ADM.post('/api/admin/gift-all', { kind: 'item', commodity: 'Kayu', tier: 1, amount: 0 });
  check('Gift-all barang 0 tetap ditolak (400)', r.status === 400);
  r = await ADM.post('/api/admin/gold', { user_id: cUserId, amount: 1000001 });
  check('Batas emas 1.000.000 TIDAK berubah (400)', r.status === 400);

  console.log('  [22k] Jumlah pemain online + lencana pengumuman');
  const dbO = new DatabaseSync(DB_PATH);
  const idA = dbO.prepare("SELECT c.id AS cid, c.user_id AS uid FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_satu'").get();
  const idB = dbO.prepare("SELECT c.id AS cid, c.user_id AS uid FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_dua'").get();
  // Lencana 🔔: pengumuman belum dibaca ikut terhitung (dulu hanya notifikasi).
  const unreadBefore = (await C.get('/api/me')).data.unread;
  r = await ADM.post('/api/admin/announcements', { title: 'Update Tes Online', body: 'Isi tes online.' });
  check('Admin membuat pengumuman tes online', r.status === 200 && !!r.data.id, `status=${r.status}`);
  const annOnlineId = r.data.id;
  r = await C.get('/api/me');
  check('Badge 🔔 naik 1 untuk pengumuman belum dibaca', r.data.unread === unreadBefore + 1, `unread ${unreadBefore} → ${r.data.unread}`);
  r = await C.post('/api/announcements/read', { id: annOnlineId });
  check('Tandai pengumuman dibaca (tes online)', r.status === 200);
  r = await C.get('/api/me');
  check('Badge 🔔 kembali setelah pengumuman dibaca', r.data.unread === unreadBefore, `unread=${r.data.unread}`);
  r = await ADM.post(`/api/admin/announcements/${annOnlineId}/delete`);
  check('Hapus pengumuman tes online', r.status === 200);
  // Heartbeat: GET /api/me memperbarui last_seen_at (throttle 60 detik).
  dbO.prepare('UPDATE citizens SET last_seen_at = 0').run();
  r = await A.get('/api/me');
  const seen1 = dbO.prepare('SELECT last_seen_at FROM citizens WHERE id = ?').get(idA.cid).last_seen_at;
  check('GET /api/me memperbarui last_seen_at', seen1 > Date.now() - 5000, `last_seen_at=${seen1}`);
  r = await A.get('/api/me');
  const seen2 = dbO.prepare('SELECT last_seen_at FROM citizens WHERE id = ?').get(idA.cid).last_seen_at;
  check('Heartbeat di-throttle 60 detik (tidak ditulis ulang)', seen2 === seen1, `${seen1} → ${seen2}`);
  r = await A.get('/api/me');
  check('Online = 1 (hanya A yang aktif)', r.data.onlineCount === 1, `online=${r.data.onlineCount}`);
  r = await B.get('/api/me');
  r = await A.get('/api/me');
  check('Online = 2 setelah B memanggil /api/me', r.data.onlineCount === 2, `online=${r.data.onlineCount}`);
  dbO.prepare('UPDATE citizens SET last_seen_at = ? WHERE id = ?').run(Date.now() - 10 * 60 * 1000, idB.cid);
  r = await A.get('/api/me');
  check('Pemain basi 10 menit tidak terhitung online', r.data.onlineCount === 1, `online=${r.data.onlineCount}`);
  dbO.prepare('UPDATE citizens SET last_seen_at = ? WHERE id = ?').run(Date.now(), idB.cid);
  dbO.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(idB.uid);
  r = await A.get('/api/me');
  check('Pemain banned tidak terhitung online', r.data.onlineCount === 1, `online=${r.data.onlineCount}`);
  check('Aktif hari ini ≥ 1 di /api/me (A aktif hari ini, angka asli tanpa boost)', r.data.activeToday >= 1, `activeToday=${r.data.activeToday}`);
  dbO.prepare('UPDATE users SET is_banned = 0 WHERE id = ?').run(idB.uid);
  // /api/world (sekali saja — respons di-cache 30 detik).
  dbO.prepare('UPDATE citizens SET last_seen_at = 0').run();
  await A.get('/api/me');
  // /api/world di-cache 30 detik (Tahap 5 — lag): respons bisa basi
  // (populasi/online dari sebelum nol-kan). Polling sampai populasinya
  // cocok dengan DB (= respons segar), maks ~36 detik.
  const expectedPop = dbO.prepare('SELECT COUNT(*) AS n FROM citizens').get().n;
  let w = null;
  for (let i = 0; i < 12; i++) {
    w = (await A.get('/api/world')).data;
    if (w.population === expectedPop) break;
    await sleep(3000);
  }
  check('/api/world memuat onlineCount + activeToday (respons segar)', w.onlineCount === 1 && w.activeToday >= 1 && w.population === expectedPop, `online=${w.onlineCount} activeToday=${w.activeToday} populasi=${w.population}`);
  dbO.close();

  console.log('  [22r] Status online per warga (v4.3.0, saran LIO)');
  // Unit: formatter relatif Indonesia + ambang 5 menit (langsung dari src/game.js).
  const nowU = Date.now();
  check('formatLastSeenId: <10 detik = "baru saja"', formatLastSeenId(nowU - 5000, nowU) === 'baru saja');
  check('formatLastSeenId: 45 detik lalu', formatLastSeenId(nowU - 45000, nowU) === '45 detik lalu');
  check('formatLastSeenId: 3 menit lalu', formatLastSeenId(nowU - 3 * 60 * 1000, nowU) === '3 menit lalu');
  check('formatLastSeenId: 2 jam 15 menit lalu', formatLastSeenId(nowU - (2 * 3600 + 15 * 60) * 1000, nowU) === '2 jam 15 menit lalu');
  check('formatLastSeenId: 2 jam lalu (menit 0)', formatLastSeenId(nowU - 2 * 3600 * 1000, nowU) === '2 jam lalu');
  check('formatLastSeenId: 3 hari lalu', formatLastSeenId(nowU - 3 * 86400 * 1000, nowU) === '3 hari lalu');
  check('formatLastSeenId: tanpa last_seen = null', formatLastSeenId(0, nowU) === null && formatLastSeenId(null, nowU) === null);
  check('isOnline: aktif 2 menit lalu = online', isOnline(nowU - 2 * 60 * 1000, nowU) === true);
  check('isOnline: tepat di ambang 5 menit masih online', isOnline(nowU - ONLINE_WINDOW_MS + 1000, nowU) === true);
  check('isOnline: 6 menit lalu = offline', isOnline(nowU - 6 * 60 * 1000, nowU) === false);
  check('isOnline: tanpa last_seen = offline', isOnline(0, nowU) === false);
  check('onlineStatus: online → label "Online"', onlineStatus(nowU - 60000, nowU).online === true && onlineStatus(nowU - 60000, nowU).last_seen_label === 'Online');
  check('onlineStatus: offline 2 jam → label lengkap', onlineStatus(nowU - 2 * 3600 * 1000, nowU).online === false && onlineStatus(nowU - 2 * 3600 * 1000, nowU).last_seen_label === 'Terakhir online 2 jam lalu');
  check('onlineStatus: tanpa last_seen → label sopan', onlineStatus(0, nowU).online === false && onlineStatus(0, nowU).last_seen_label === 'Belum pernah terlihat online');
  // API: /api/profile membawa online + last_seen_label (idA dari blok [22k] di atas).
  const dbP = new DatabaseSync(DB_PATH);
  dbP.prepare('UPDATE citizens SET last_seen_at = ? WHERE id = ?').run(Date.now() - 2 * 60 * 1000, idA.cid);
  r = await A.get('/api/profile/warga_satu');
  check('Profil: aktif 2 menit lalu → online + label "Online"', r.data.profile.online === true && r.data.profile.last_seen_label === 'Online', `online=${r.data.profile.online} label=${r.data.profile.last_seen_label}`);
  dbP.prepare('UPDATE citizens SET last_seen_at = ? WHERE id = ?').run(Date.now() - 2 * 3600 * 1000, idA.cid);
  r = await A.get('/api/profile/warga_satu');
  check('Profil: terakhir aktif 2 jam lalu → offline + label "Terakhir online 2 jam lalu"', r.data.profile.online === false && r.data.profile.last_seen_label === 'Terakhir online 2 jam lalu', `label=${r.data.profile.last_seen_label}`);
  dbP.prepare('UPDATE citizens SET last_seen_at = 0 WHERE id = ?').run(idA.cid);
  r = await A.get('/api/profile/warga_satu');
  check('Profil: tanpa last_seen → offline, tidak crash, label sopan', r.status === 200 && r.data.profile.online === false && r.data.profile.last_seen_label === 'Belum pernah terlihat online', `label=${r.data.profile.last_seen_label}`);
  // API: /api/stats — Level Tertinggi + LIHAT SEMUA membawa status online.
  // (v7.0.23, fix LIO: gelar "Pendiri" hilang di LIHAT SEMUA) — beri
  // warga_satu gelar dulu, lalu buktikan gelar itu ada di daftar lengkap.
  dbP.prepare("UPDATE citizens SET title = 'Pendiri' WHERE id = ?").run(idA.cid);
  r = await A.get('/api/stats');
  check('Statistik Level Tertinggi: tiap baris membawa online + label', Array.isArray(r.data.topLevel) && r.data.topLevel.every((x) => typeof x.online === 'boolean' && typeof x.last_seen_label === 'string'));
  r = await A.get('/api/stats?full=level');
  const fullA = (r.data.fullList || []).find((x) => x.username === 'warga_satu');
  check('Statistik LIHAT SEMUA: baris warga_satu membawa online + label + gelar "Pendiri"', !!fullA && fullA.online === false && fullA.last_seen_label === 'Belum pernah terlihat online' && fullA.title === 'Pendiri', `online=${fullA?.online} label=${fullA?.last_seen_label} title=${fullA?.title}`);
  // Pulihkan last_seen + gelar A supaya tes berikutnya tidak melihat warga basi.
  dbP.prepare('UPDATE citizens SET last_seen_at = ? WHERE id = ?').run(Date.now(), idA.cid);
  dbP.prepare('UPDATE citizens SET title = NULL WHERE id = ?').run(idA.cid);
  dbP.close();

  console.log('  [22l] Perusahaan v2.4.0 — bonus shift, edit, foto');
  const dbCo = new DatabaseSync(DB_PATH);
  const GO = new Client();
  const HO = new Client();
  const IO = new Client();
  // Batas registrasi 20/IP/24 jam sudah habis dipakai 20 pendaftaran
  // sebelumnya dalam suite ini — 3 akun ini memakai IP berbeda lewat
  // X-Forwarded-For (pola yang sama seperti [23b]/[28]/[5b]).
  GO.extraHeaders = { 'X-Forwarded-For': '127.0.0.11' };
  HO.extraHeaders = { 'X-Forwarded-For': '127.0.0.12' };
  IO.extraHeaders = { 'X-Forwarded-For': '127.0.0.13' };
  r = await GO.post('/api/auth/register', { email: 'perusahaan_g@test.local', password: 'rahasia123', username: 'perusahaan_g' });
  check('Perusahaan: pemilik G mendaftar', r.status === 200 && r.data.ok);
  r = await HO.post('/api/auth/register', { email: 'perusahaan_h@test.local', password: 'rahasia123', username: 'perusahaan_h' });
  check('Perusahaan: pekerja H mendaftar', r.status === 200 && r.data.ok);
  r = await IO.post('/api/auth/register', { email: 'perusahaan_i@test.local', password: 'rahasia123', username: 'perusahaan_i' });
  check('Perusahaan: pekerja I mendaftar', r.status === 200 && r.data.ok);
  const meG = (await GO.get('/api/me')).data;
  const meH = (await HO.get('/api/me')).data;
  const meI = (await IO.get('/api/me')).data;
  const gId = meG.citizen.id; const hId = meH.citizen.id; const iId = meI.citizen.id;
  const gRegion = meG.citizen.region_id;
  // Semua di wilayah yang sama supaya bisa melamar (aturan v2.2.2).
  dbCo.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?,?)').run(gRegion, gRegion, hId, iId);
  // Emas untuk mendirikan 3 perusahaan (100 + 250 + 100).
  dbCo.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(gId);
  seedBuildMaterials(dbCo, gId, 100); // v6.0.31: bahan konstruksi 3 pendirian
  const setInvL = (citizenId, commodityId, qty) => dbCo.prepare(
    'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?')
    .run(citizenId, commodityId, qty, qty);
  const invQtyL = (citizenId, commodityId) => {
    const row = dbCo.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(citizenId, commodityId);
    return row ? row.qty : 0;
  };
  // v4.6.0: baca isi stok bahan perusahaan (company_stock).
  const stockQtyL = (companyId, commodityId) => {
    const row = dbCo.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ?').get(companyId, commodityId);
    return row ? row.qty : 0;
  };
  const setEnergyL = (citizenId, energy) => dbCo.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, Date.now(), citizenId);
  const jobIdFor = (companyId) => dbCo.prepare('SELECT id FROM jobs WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId)?.id;
  // JPEG mungil yang valid (magic bytes FF D8 FF) untuk tes foto.
  const tinyJpeg = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9]).toString('base64');
  // (a) Bonus shift — perusahaan resource (50× Besi Mentah per shift penuh;
  // v6.0.42: 1 energi = 0,5 barang — keluhan Vincent "100 energi cuma 2 Besi").
  r = await GO.post('/api/companies', { type: 'resource', name: 'Tambang Tes', resource: 'Besi Mentah' });
  check('Tambang didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const tambangId = r.data.companyId;
  r = await HO.post('/api/jobs/apply', { job_id: jobIdFor(tambangId) });
  check('HO melamar ke Tambang Tes', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const besiBefore = invQtyL(gId, besiId);
  r = await HO.post('/api/jobs/shift');
  check('Shift penuh HO (100 energi): respons companyBonus 50× Besi Mentah', r.status === 200 && r.data.companyBonus?.qty === 50 && r.data.companyBonus?.product === 'Besi Mentah', JSON.stringify(r.data.companyBonus));
  check('Pemilik GO: inventaris +50 Besi Mentah dari shift HO', invQtyL(gId, besiId) === besiBefore + 50, `besi=${invQtyL(gId, besiId)}`);
  r = await GO.get('/api/notifications');
  check('Pemilik GO: notifikasi Bonus shift karyawan', (r.data.notifications || []).some((n) => n.title === 'Bonus shift karyawan'));
  r = await GO.get('/api/companies');
  const tambang = (r.data.companies || []).find((x) => x.id === tambangId);
  check('GET /api/companies: bonus_text + bonus_given Tambang', tambang?.bonus_text?.includes('50× Besi Mentah') && tambang?.bonus_text?.includes('per shift penuh') && tambang?.bonus_given === 50, JSON.stringify({ t: tambang?.bonus_text, g: tambang?.bonus_given }));
  // (b) Industri Ringan (20× Makanan per shift penuh; stok membatasi).
  r = await GO.post('/api/companies', { type: 'light', name: 'Dapur Tes' });
  check('Dapur didirikan (250 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const dapurId = r.data.companyId;
  r = await IO.post('/api/jobs/apply', { job_id: jobIdFor(dapurId) });
  check('IO melamar ke Dapur Tes', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Tahap 6: bonus shift Dapur kini butuh 1× Gandum Mentah per unit Makanan.
  const gandumId = dbCo.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
  setInvL(gId, gandumId, 10);
  // v4.6.0: bonus shift mengambil bahan dari STOK perusahaan — isi stok dulu.
  r = await GO.post(`/api/companies/${dapurId}/stock`, { commodity: 'Gandum Mentah', qty: 10 });
  check('Stok Dapur: 10 Gandum masuk stok', r.status === 200 && r.data.stock?.[0]?.qty === 10, `status=${r.status} ${r.data.error || ''}`);
  const makananBefore = invQtyL(gId, makananId);
  r = await IO.post('/api/jobs/shift');
  check('Shift 1 Dapur: 10× Makanan (stok 10 membatasi 20)', r.status === 200 && r.data.companyBonus?.qty === 10 && r.data.companyBonus?.product === 'Makanan', JSON.stringify(r.data.companyBonus));
  check('Pemilik GO: inventaris +10 Makanan', invQtyL(gId, makananId) === makananBefore + 10, `makanan=${invQtyL(gId, makananId)}`);
  check('Dapur: 10 Gandum terpakai dari stok untuk 10 Makanan bonus', stockQtyL(dapurId, gandumId) === 0, `stokGandum=${stockQtyL(dapurId, gandumId)}`);
  // Isi stok lagi 10 Gandum — shift 2 membuktikan laju 20/shift + kredit
  // persepuluh unit terbawa (10 unit dari shift 1 tertahan sebagai kredit).
  setInvL(gId, gandumId, 10);
  r = await GO.post(`/api/companies/${dapurId}/stock`, { commodity: 'Gandum Mentah', qty: 10 });
  check('Stok Dapur: 10 Gandum masuk lagi', r.status === 200 && r.data.stock?.[0]?.qty === 10, `status=${r.status} ${r.data.error || ''}`);
  setEnergyL(iId, 100);
  r = await IO.post('/api/jobs/shift');
  check('Shift 2 Dapur: 10× Makanan lagi (stok membatasi; kredit terbawa)', r.status === 200 && r.data.companyBonus?.qty === 10 && r.data.companyBonus?.product === 'Makanan', JSON.stringify(r.data.companyBonus));
  check('Pemilik GO: inventaris +10 Makanan lagi (total +20)', invQtyL(gId, makananId) === makananBefore + 20, `makanan=${invQtyL(gId, makananId)}`);
  check('Dapur: stok Gandum habis lagi (10 → 0)', stockQtyL(dapurId, gandumId) === 0, `stokGandum=${stockQtyL(dapurId, gandumId)}`);
  // (b2) Industri Berat — laju pecahan 7,5× Drone per shift penuh:
  // shift 1 memberi 7 (kredit 0,5 terbawa), shift 2 memberi 8.
  r = await GO.post('/api/companies', { type: 'heavy', name: 'Berat Tes' });
  check('Industri Berat didirikan (500 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const beratId = r.data.companyId;
  r = await IO.post('/api/jobs/apply', { job_id: jobIdFor(beratId) });
  check('IO pindah kerja ke Industri Berat', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const minyakId = dbCo.prepare("SELECT id FROM commodities WHERE name = 'Minyak Mentah'").get().id;
  const droneId = dbCo.prepare("SELECT id FROM commodities WHERE name = 'Drone'").get().id;
  setInvL(gId, besiId, 20);
  setInvL(gId, minyakId, 20);
  r = await GO.post(`/api/companies/${beratId}/stock`, { commodity: 'Besi Mentah', qty: 20 });
  check('Stok Berat: 20 Besi masuk stok', r.status === 200 && r.data.stock?.some((s) => s.commodity === 'Besi Mentah' && s.qty === 20), `status=${r.status} ${r.data.error || ''}`);
  r = await GO.post(`/api/companies/${beratId}/stock`, { commodity: 'Minyak Mentah', qty: 20 });
  check('Stok Berat: 20 Minyak masuk stok', r.status === 200 && r.data.stock?.some((s) => s.commodity === 'Minyak Mentah' && s.qty === 20), `status=${r.status} ${r.data.error || ''}`);
  const droneBefore = invQtyL(gId, droneId);
  setEnergyL(iId, 100);
  r = await IO.post('/api/jobs/shift');
  check('Shift 1 Berat: 7× Drone (7,5 terakumulasi)', r.status === 200 && r.data.companyBonus?.qty === 7 && r.data.companyBonus?.product === 'Drone', JSON.stringify(r.data.companyBonus));
  check('Berat: 7 Besi + 7 Minyak terpakai dari stok (20 → 13)', stockQtyL(beratId, besiId) === 13 && stockQtyL(beratId, minyakId) === 13, `stokBesi=${stockQtyL(beratId, besiId)} stokMinyak=${stockQtyL(beratId, minyakId)}`);
  setEnergyL(iId, 100);
  r = await IO.post('/api/jobs/shift');
  check('Shift 2 Berat: 8× Drone (kredit 0,5 terbawa)', r.status === 200 && r.data.companyBonus?.qty === 8 && r.data.companyBonus?.product === 'Drone', JSON.stringify(r.data.companyBonus));
  check('Pemilik GO: inventaris +15 Drone (7 + 8)', invQtyL(gId, droneId) === droneBefore + 15, `drone=${invQtyL(gId, droneId)}`);
  check('Berat: stok tinggal 5 + 5 (13 − 8)', stockQtyL(beratId, besiId) === 5 && stockQtyL(beratId, minyakId) === 5, `stokBesi=${stockQtyL(beratId, besiId)} stokMinyak=${stockQtyL(beratId, minyakId)}`);
  // (c) Pabrik — bonus 25× Bahan Bangunan per shift penuh; butuh 2× Besi
  // Mentah per unit; bila habis, tertahan.
  seedBuildMaterials(dbCo, gId, 100); // v6.0.42: bahan konstruksi pendirian ke-4 (setInvL di atas menimpa stok Besi ke 20 lalu masuk stok Berat)
  r = await GO.post('/api/companies', { type: 'factory', name: 'Pabrik Bonus' });
  check('Pabrik Bonus didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrikId = r.data.companyId;
  r = await HO.post('/api/jobs/apply', { job_id: jobIdFor(pabrikId) });
  check('HO pindah kerja ke Pabrik Bonus', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  setInvL(gId, besiId, 50);
  // v4.6.0: isi stok Pabrik dulu (bonus shift mengambil dari stok).
  r = await GO.post(`/api/companies/${pabrikId}/stock`, { commodity: 'Besi Mentah', qty: 50 });
  check('Stok Pabrik: 50 Besi masuk stok', r.status === 200 && r.data.stock?.[0]?.qty === 50, `status=${r.status} ${r.data.error || ''}`);
  const bahanBefore = invQtyL(gId, bahanId);
  setEnergyL(hId, 100);
  r = await HO.post('/api/jobs/shift');
  check('Shift Pabrik: bonus 25× Bahan Bangunan', r.status === 200 && r.data.companyBonus?.qty === 25 && r.data.companyBonus?.product === 'Bahan Bangunan', JSON.stringify(r.data.companyBonus));
  check('Pabrik: 50 Besi terpakai dari stok, +25 Bahan Bangunan', stockQtyL(pabrikId, besiId) === 0 && invQtyL(gId, bahanId) === bahanBefore + 25, `stokBesi=${stockQtyL(pabrikId, besiId)} bahan=${invQtyL(gId, bahanId)}`);
  // v4.6.0: stok yang menentukan kekurangan — set stok Besi ke 1 (kurang dari 2 yang dibutuhkan).
  dbCo.prepare('UPDATE company_stock SET qty = 1 WHERE company_id = ? AND commodity_id = ?').run(pabrikId, besiId);
  setEnergyL(hId, 100);
  r = await HO.post('/api/jobs/shift');
  check('Shift Pabrik tanpa Besi: bonus 0 + shortage', r.status === 200 && r.data.companyBonus?.qty === 0 && r.data.companyBonus?.shortage === true, JSON.stringify(r.data.companyBonus));
  check('Pabrik tanpa Besi: stok Besi tetap 1, Bahan tidak bertambah', stockQtyL(pabrikId, besiId) === 1 && invQtyL(gId, bahanId) === bahanBefore + 25, `stokBesi=${stockQtyL(pabrikId, besiId)} bahan=${invQtyL(gId, bahanId)}`);
  r = await GO.get('/api/notifications');
  check('Pemilik GO: notifikasi Bonus shift tertunda', (r.data.notifications || []).some((n) => n.title === 'Bonus shift tertunda'));
  // (d) Edit perusahaan — hanya pemilik.
  r = await GO.patch(`/api/companies/${tambangId}`, { name: 'Tambang Baru', about: 'Tambang keren', resource: 'Kapas Mentah' });
  check('Pemilik edit nama/tentang/resource', r.status === 200 && r.data.company?.name === 'Tambang Baru' && r.data.company?.about === 'Tambang keren' && r.data.company?.resource === 'Kapas Mentah', `status=${r.status} ${JSON.stringify(r.data.company)}`);
  r = await HO.patch(`/api/companies/${tambangId}`, { name: 'Coba Curi' });
  check('Bukan pemilik edit → 403', r.status === 403, `status=${r.status}`);
  r = await GO.patch(`/api/companies/${tambangId}`, { resource: 'Emas' });
  check('Edit resource tidak valid → 400', r.status === 400, `status=${r.status}`);
  r = await GO.patch('/api/companies/999999', { name: 'Tidak Ada' });
  check('Edit perusahaan tidak ada → 404', r.status === 404, `status=${r.status}`);
  r = await GO.patch(`/api/companies/${tambangId}`, {});
  check('Edit tanpa perubahan → 400', r.status === 400, `status=${r.status}`);
  // (e) Foto perusahaan — 500 KB, hanya pemilik.
  r = await GO.post(`/api/companies/${tambangId}/photo`, { photo: tinyJpeg, photo_sm: tinyJpeg });
  check('Pemilik pasang foto (JPEG mungil valid)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await GO.get('/api/companies');
  // v7.0.56 (fix #85): foto besar hanya dibawa data.mine — daftar
  // data.companies hanya photo_sm.
  const tambangFoto = (r.data.mine || []).find((x) => x.id === tambangId);
  check('GET /api/companies: foto tersimpan sebagai data URL', typeof tambangFoto?.photo === 'string' && tambangFoto.photo.startsWith('data:image/jpeg;base64,'));
  r = await HO.post(`/api/companies/${tambangId}/photo`, { photo: tinyJpeg });
  check('Bukan pemilik pasang foto → 403', r.status === 403, `status=${r.status}`);
  r = await GO.post(`/api/companies/${tambangId}/photo`, { photo: 'data:image/jpeg;base64,' + 'A'.repeat(700000) });
  check('Foto > 500 KB ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await GO.post(`/api/companies/${tambangId}/photo`, { photo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
  check('Foto SVG ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await GO.post('/api/companies/999999/photo', { photo: tinyJpeg });
  check('Foto perusahaan tidak ada → 404', r.status === 404, `status=${r.status}`);
  dbCo.close();

  console.log('\n[28] Redesain dunia — unifikasi, nominasi capres, ideologi/sistem (dijalankan SEBELUM [23] karena [23] butuh parlemen terbuka + negara 1)');
  const db28 = new DatabaseSync(DB_PATH);
  console.log('  [28a] Unifikasi wilayah (gabung Nusantara)');
  const G = new Client();
  G.extraHeaders = { 'X-Forwarded-For': '127.0.0.3' };
  r = await G.post('/api/auth/register', { email: 'gabung@test.local', password: 'rahasia123', username: 'warga_gabung' });
  check('G mendaftar (IP berbeda, lewati batas 20/IP)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // Usulan unifikasi mengikuti wilayah ASAL (home_region_id) pengusul.
  let gRegionId = (await G.get('/api/me')).data.citizen.home_region_id;
  const gCitizenId = (await G.get('/api/me')).data.citizen.id;
  if (gRegionId === nusantaraCapitalId) { gRegionId = [3, 4, 5].find((x) => x !== nusantaraCapitalId); db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(gRegionId, gRegionId, gCitizenId); }
  db28.prepare('UPDATE citizens SET level = 5 WHERE id = ?').run(gCitizenId);
  r = await G.post('/api/countries/1/join', {});
  check('G (Level 5, wilayah merdeka) mengusulkan wilayahnya gabung Nusantara', r.status === 200 && !!r.data.joinId, `status=${r.status} ${r.data.error || ''}`);
  const joinId = r.data.joinId;
  r = await G.post('/api/countries/1/join', {});
  check('Usulan unifikasi kedua dari wilayah yang sama ditolak (400)', r.status === 400, `status=${r.status}`);
  // Pindahkan C/D/E ke wilayah G agar bisa memilih (kewarganegaraan =
  // home_region_id yang menentukan hak pilih); F dipindah menjauh agar
  // tes 403 "bukan warga wilayah" deterministik.
  db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?,?)').run(gRegionId, gRegionId, cId, dId, eId);
  const fAwayRegion = gRegionId === 5 ? 6 : 5;
  db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(fAwayRegion, fAwayRegion, fId);
  r = await C.post(`/api/countries/joins/${joinId}/vote`, { vote: 'yes' });
  check('C (warga wilayah G) memilih YA', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post(`/api/countries/joins/${joinId}/vote`, { vote: 'yes' });
  check('D memilih YA', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await E.post(`/api/countries/joins/${joinId}/vote`, { vote: 'no' });
  check('E memilih TIDAK', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post(`/api/countries/joins/${joinId}/vote`, { vote: 'yes' });
  check('Suara ganda ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await F.post(`/api/countries/joins/${joinId}/vote`, { vote: 'yes' });
  check('Bukan warga wilayah tidak bisa memilih (403)', r.status === 403, `status=${r.status}`);
  // Pengunjung tidak bisa memilih: pindahkan C ke wilayah G secara FISIK
  // (region_id) tapi kewarganegaraannya tetap di tempat lain — voting
  // harus tetap ditolak 403.
  db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(gRegionId, fAwayRegion, cId);
  r = await C.post(`/api/countries/joins/${joinId}/vote`, { vote: 'yes' });
  check('Pengunjung wilayah (bukan warga) tidak bisa memilih (403)', r.status === 403, `status=${r.status}`);
  // Kembalikan kewarganegaraan C ke wilayah G agar [28b]/[28c] tidak berubah.
  db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(gRegionId, gRegionId, cId);
  db28.prepare('UPDATE country_joins SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, joinId);
  await forceTick(G);
  const joinRow = db28.prepare('SELECT status, yes, no FROM country_joins WHERE id = ?').get(joinId);
  check('Unifikasi lolos (3 YA incl. pengusul vs 1 TIDAK, minimal 3 YA)', joinRow.status === 'passed' && joinRow.yes === 3 && joinRow.no === 1, JSON.stringify(joinRow));
  check('Wilayah G kini bagian Nusantara', db28.prepare('SELECT country_id FROM regions WHERE id = ?').get(gRegionId).country_id === nusantaraId, `country_id=${db28.prepare('SELECT country_id FROM regions WHERE id = ?').get(gRegionId).country_id}`);
  // Nama negara duplikat (tak peka huruf) — H di wilayah merdeka lain.
  const H = new Client();
  H.extraHeaders = { 'X-Forwarded-For': '127.0.0.4' };
  r = await H.post('/api/auth/register', { email: 'duplikat@test.local', password: 'rahasia123', username: 'warga_duplikat' });
  check('H mendaftar (IP berbeda)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // Pendirian negara mengikuti wilayah ASAL (home_region_id) H.
  let hRegionId = (await H.get('/api/me')).data.citizen.home_region_id;
  const hCitizenId = (await H.get('/api/me')).data.citizen.id;
  if (db28.prepare('SELECT country_id FROM regions WHERE id = ?').get(hRegionId).country_id) {
    hRegionId = [4, 5, 6, 7].find((x) => x !== gRegionId && x !== nusantaraCapitalId);
    db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(hRegionId, hRegionId, hCitizenId);
  }
  db28.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(hCitizenId);
  r = await H.post('/api/countries', { name: 'Nusantara', ideology: 'Konservatisme', system: 'presidensial' });
  check('Nama diabaikan saat pendirian: H mendirikan negara meski namanya sama', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  r = await H.get('/api/country');
  check('Negara H tampil "Belum Dinamai"', r.data.country?.name === 'Belum Dinamai', JSON.stringify(r.data.country));
  r = await H.post('/api/countries', { name: 'NUSANTARA', ideology: 'Konservatisme', system: 'presidensial' });
  check('Mendirikan negara kedua di wilayah yang sudah bernegara ditolak (400)', r.status === 400, `status=${r.status}`);

  console.log('  [28b] Nominasi capres lewat kepala partai + pemilu presiden');
  db28.prepare("INSERT INTO parties (name, tag, ideology, leader_id, type, seats, created_at) VALUES ('Partai Nusantara','NUSA','Konservatif',?,'open',0,?)").run(1, Date.now());
  const party1Id = db28.prepare("SELECT id FROM parties WHERE tag = 'NUSA'").get().id;
  db28.prepare("INSERT INTO parties (name, tag, ideology, leader_id, type, seats, created_at) VALUES ('Partai Muda','MUDA','Progresif',?,'open',0,?)").run(cId, Date.now());
  const party2Id = db28.prepare("SELECT id FROM parties WHERE tag = 'MUDA'").get().id;
  db28.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(party1Id, 1);
  db28.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(party1Id, 2);
  db28.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(party2Id, cId);
  db28.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(party2Id, dId);
  db28.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party1Id, 1, 'leader', Date.now());
  db28.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party1Id, 2, 'member', Date.now());
  db28.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party2Id, cId, 'leader', Date.now());
  db28.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party2Id, dId, 'member', Date.now());
  db28.prepare('UPDATE citizens SET level = 5, created_at = ? WHERE id IN (1,2,?,?,?,?)').run(Date.now() - 4 * 86400000, cId, dId, eId, fId);
  const presEl = db28.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(nusantaraId);
  db28.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, presEl.id);
  r = await A.post(`/api/elections/${presEl.id}/register`, {});
  check('Endpoint lama /register sudah tidak ada (404)', r.status === 404, `status=${r.status}`);
  r = await C.post(`/api/elections/${presEl.id}/nominate`, { citizen_id: 2 });
  check('Bukan ketua partai penominasi ditolak (C nominasi B)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post(`/api/elections/${presEl.id}/nominate`, { citizen_id: cId });
  check('Ketua menominasikan non-anggota ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post(`/api/elections/${presEl.id}/nominate`, { citizen_id: 2 });
  check('Ketua Partai Nusantara menominasikan B', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post(`/api/elections/${presEl.id}/nominate`, { citizen_id: 1 });
  check('Satu partai satu calon (nominasi kedua ditolak)', r.status === 400, `status=${r.status}`);
  r = await C.post(`/api/elections/${presEl.id}/nominate`, { citizen_id: cId });
  check('Ketua partai boleh menominasikan dirinya sendiri', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post(`/api/elections/${presEl.id}/vote`, { candidate_id: 2 });
  check('A memilih B', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post(`/api/elections/${presEl.id}/vote`, { candidate_id: 2 });
  check('C memilih B', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post(`/api/elections/${presEl.id}/vote`, { candidate_id: 2 });
  check('D memilih B', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db28.prepare('UPDATE elections SET closes_at = ? WHERE id = ?').run(Date.now() - 1000, presEl.id);
  await forceTick(A);
  check('B terpilih jadi presiden Nusantara (3 suara vs 0)', db28.prepare('SELECT president_id FROM country WHERE id = ?').get(nusantaraId).president_id === 2, `president=${db28.prepare('SELECT president_id FROM country WHERE id = ?').get(nusantaraId).president_id}`);

  console.log('  [28c] Pemilu parlemen + kursi per negara');
  const parEl = db28.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(nusantaraId);
  db28.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parEl.id);
  r = await A.post(`/api/elections/${parEl.id}/register-party`, {});
  check('Partai Nusantara terdaftar di pemilu parlemen', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post(`/api/elections/${parEl.id}/register-party`, {});
  check('Partai Muda terdaftar di pemilu parlemen', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post(`/api/elections/${parEl.id}/register-party`, {});
  check('Pendaftaran partai ganda ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await A.post(`/api/elections/${parEl.id}/vote`, { candidate_id: 1 });
  check('Vote KANDIDAT di pemilu parlemen ditolak (400, pilih partai)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post(`/api/elections/${parEl.id}/vote`, { party_id: party1Id });
  check('A memilih PARTAI Nusantara', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post(`/api/elections/${parEl.id}/vote`, { party_id: party2Id });
  check('C memilih PARTAI Muda', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post(`/api/elections/${parEl.id}/vote`, { party_id: party1Id });
  check('D memilih PARTAI Nusantara', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db28.prepare('UPDATE elections SET closes_at = ? WHERE id = ?').run(Date.now() - 1000, parEl.id);
  await forceTick(A);
  const seats1 = db28.prepare('SELECT seats FROM party_seats WHERE party_id = ? AND country_id = ?').get(party1Id, nusantaraId);
  const seats2 = db28.prepare('SELECT seats FROM party_seats WHERE party_id = ? AND country_id = ?').get(party2Id, nusantaraId);
  check('Partai Nusantara dapat 40 kursi (2/3 suara)', seats1?.seats === 40, `kursi=${seats1?.seats}`);
  check('Partai Muda dapat 20 kursi (1/3 suara)', seats2?.seats === 20, `kursi=${seats2?.seats}`);
  // v5.7.3 — hemicycle parlemen: /api/parliament mengirim alokasi kursi
  // per partai (untuk diwarnai per partai di diagram).
  r = await C.get('/api/parliament');
  check('GET /api/parliament: partySeats NUSA 40 + MUDA 20 (kursi terbanyak dulu), jumlah = 60 kursi terisi',
    r.status === 200 && Array.isArray(r.data.partySeats) && r.data.partySeats.length === 2
    && r.data.partySeats[0].name === 'Partai Nusantara' && r.data.partySeats[0].seats === 40
    && r.data.partySeats[1].name === 'Partai Muda' && r.data.partySeats[1].seats === 20
    && r.data.partySeats.reduce((a, p) => a + p.seats, 0) === r.data.filledSeats && r.data.filledSeats === 60,
    `status=${r.status} partySeats=${JSON.stringify(r.data.partySeats)} filled=${r.data.filledSeats}`);
  // Regresi bug live 27 Nov 2026: GET /api/parties 500 di Postgres begitu
  // ada partai (ORDER BY "seats" ambigu: p.* sudah membawa parties.seats
  // + alias subquery `seats`). SQLite diam-diam memilih salah satunya,
  // jadi hanya tertangkap di Postgres — lihat pg-verify [11].
  r = await C.get('/api/parties');
  const pNusaC = (r.data.parties || []).find((p) => p.tag === 'NUSA');
  const pMudaC = (r.data.parties || []).find((p) => p.tag === 'MUDA');
  check('GET /api/parties sebagai warga Nusantara (C): 200, NUSA 40 kursi, MUDA 20 kursi, mine MUDA 20',
    r.status === 200 && pNusaC?.seats === 40 && pMudaC?.seats === 20 && r.data.mine?.tag === 'MUDA' && r.data.mine?.seats === 20,
    `status=${r.status} NUSA=${pNusaC?.seats} MUDA=${pMudaC?.seats} mine=${r.data.mine?.tag}/${r.data.mine?.seats}`);
  r = await A.get('/api/parties');
  const pNusaA = (r.data.parties || []).find((p) => p.tag === 'NUSA');
  check('GET /api/parties sebagai ketua NUSA (A, di Nusantara): mine NUSA 40 kursi',
    r.status === 200 && pNusaA?.seats === 40 && r.data.mine?.tag === 'NUSA' && r.data.mine?.seats === 40,
    `status=${r.status} mine=${r.data.mine?.tag}/${r.data.mine?.seats}`);
  r = await H.get('/api/parties');
  const pNusaH = (r.data.parties || []).find((p) => p.tag === 'NUSA');
  const pMudaH = (r.data.parties || []).find((p) => p.tag === 'MUDA');
  check('GET /api/parties sebagai warga wilayah merdeka tanpa partai (H): 200, semua partai 0 kursi, mine null',
    r.status === 200 && pNusaH?.seats === 0 && pMudaH?.seats === 0 && r.data.mine === null,
    `status=${r.status} NUSA=${pNusaH?.seats} MUDA=${pMudaH?.seats} mine=${JSON.stringify(r.data.mine)}`);

  console.log('  [28d] Ideologi (klaim +7 Sosialisme) + sistem + pajak diktator');
  db28.prepare("UPDATE citizens SET last_claim_date = '' WHERE id = ?").run(eId);
  r = await E.post('/api/claim', {});
  check('Klaim Konservatisme: +5 emas kotor, bersih 5−pajak (v7.0.1)', r.status === 200 && Math.abs(r.data.reward.gold - (5 - Number(r.data.tax?.goldTax || 0))) < 0.01, JSON.stringify(r.data));
  r = await B.post('/api/country/ideology', { ideology: 'Sosialisme' });
  check('Presiden B mengubah ideologi → Sosialisme', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/country/ideology', { ideology: 'Liberalisme' });
  check('Bukan presiden tidak bisa mengubah ideologi (403)', r.status === 403, `status=${r.status}`);
  db28.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(nusantaraCapitalId, nusantaraCapitalId, fId);
  r = await F.post('/api/claim', {});
  check('Klaim Sosialisme: +7 emas kotor, bersih 7−pajak (v7.0.1)', r.status === 200 && Math.abs(r.data.reward.gold - (7 - Number(r.data.tax?.goldTax || 0))) < 0.01, JSON.stringify(r.data));
  r = await B.post('/api/country/ideology', { ideology: 'Konservatisme' });
  check('Ideologi dikembalikan ke Konservatisme (untuk [23])', r.status === 200 && db28.prepare('SELECT ideology FROM country WHERE id = ?').get(nusantaraId).ideology === 'Konservatisme', `ideologi=${db28.prepare('SELECT ideology FROM country WHERE id = ?').get(nusantaraId).ideology}`);
  r = await B.post('/api/country/system', { system: 'parlementer' });
  check('Presiden mengubah sistem → parlementer', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Pemilu presiden di sistem parlementer: SEMUA warga boleh memilih
  // (perintah pemilik 30 Nov 2026 11:07 WIB).
  // (Tahap 8) Pemilu aktif hanya boleh 1 per (negara, tipe) — indeks unik
  // idx_elections_one_active menolak pemilu kedua. Dulu baris ini INSERT
  // pemilu 'open' baru padahal pemilu 'scheduled' dari boot masih ada
  // (duplikat diam-diam — itulah race yang diperbaiki Tahap 8). Sekarang
  // hapus dulu jadwal aktif lama, baru sisipkan pemilu 'open' untuk uji ini.
  db28.prepare("DELETE FROM elections WHERE country_id = ? AND type = 'president' AND status IN ('scheduled','open')").run(nusantaraId);
  db28.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(Date.now() - 1000, Date.now() + 3600000, nusantaraId, Date.now());
  const presEl2 = db28.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'president' AND status = 'open' ORDER BY id DESC LIMIT 1").get(nusantaraId).id;
  db28.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,0)').run(presEl2, 2, party1Id);
  r = await C.post(`/api/elections/${presEl2}/vote`, { candidate_id: 2 });
  check('C (MP Partai Muda) boleh memilih presiden di sistem parlementer', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await E.post(`/api/elections/${presEl2}/vote`, { candidate_id: 2 });
  check('E (bukan MP) juga bisa memilih presiden di sistem parlementer (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db28.prepare("UPDATE elections SET status = 'closed' WHERE id = ?").run(presEl2);
  r = await B.post('/api/country/system', { system: 'diktator' });
  check('Sistem → diktator', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await B.post('/api/country/tax', { tax: 3 });
  check('Diktator mengatur pajak penghasilan 3%', r.status === 200 && db28.prepare('SELECT tax_income FROM country WHERE id = ?').get(nusantaraId).tax_income === 3, `tax=${db28.prepare('SELECT tax_income FROM country WHERE id = ?').get(nusantaraId).tax_income}`);
  r = await B.post('/api/country/tax', { tax: 9 });
  check('Pajak 9% ditolak (batas 1–5)', r.status === 400, `status=${r.status}`);
  r = await B.post('/api/country/system', { system: 'presidensial' });
  check('Sistem kembali presidensial', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db28.prepare('UPDATE country SET tax_income = 2 WHERE id = ?').run(nusantaraId);
  check('Pajak dikembalikan 2% (untuk [23])', db28.prepare('SELECT tax_income FROM country WHERE id = ?').get(nusantaraId).tax_income === 2);

  console.log('  [28e] Buka parlemen (gate) untuk [23]');
  db28.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
  r = await C.get('/api/parliament');
  check('Parlemen kini terbuka', r.data.parliamentOpen === true, `open=${r.data.parliamentOpen}`);
  r = await C.post('/api/parliament/law', { title: 'UU Pembuka Tes', content: 'UU tes setelah parlemen dibuka.', kind: 'general' });
  check('Usul UU setelah parlemen dibuka berhasil (bayar 5 emas)', r.status === 200 && !!r.data.lawId, `status=${r.status} ${r.data.error || ''}`);
  db28.close();

  console.log('\n[23] Tahap 5 — Pemerintahan/Diplomasi + bug region + lag/Invalid Date');
  // Setup bersama: C = anggota parlemen (partai 31 kursi) + Menteri Ekonomi,
  // D = presiden + Menteri Pertahanan, E = Menteri Dalam Negeri,
  // F = Menteri Luar Negeri. Kas negara 1000 emas.
  const db5 = new DatabaseSync(DB_PATH);
  db5.prepare("INSERT INTO parties (name, tag, ideology, leader_id, type, seats, created_at) VALUES ('Partai Tes Lima','PTL','Konservatif',?,'open',31,?)").run(cId, Date.now());
  const party5Id = db5.prepare("SELECT id FROM parties WHERE tag = 'PTL'").get().id;
  // Redesain dunia: kursi parlemen kini di party_seats per negara (bukan
  // kolom parties.seats) — PTL 31 kursi di negara 1; kursi partai [28]
  // dihapus agar hanya PTL yang berkuasa. D/E/F dilepas dari partai [28]
  // agar bukan MP (dibutuhkan [23c]/[23e]). Semua wilayah masuk negara 1
  // agar perjalanan C di [23d] tetap di dalam negara (tiket 2).
  db5.prepare('DELETE FROM party_seats WHERE country_id = 1').run();
  db5.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,31)').run(party5Id, 1);
  db5.prepare('UPDATE citizens SET party_id = NULL WHERE id IN (?,?,?)').run(dId, eId, fId);
  db5.prepare('DELETE FROM party_members WHERE citizen_id IN (?,?,?)').run(dId, eId, fId);
  db5.prepare('UPDATE regions SET country_id = 1').run();
  db5.prepare('UPDATE citizens SET party_id = ?, level = 5, gold = 500 WHERE id = ?').run(party5Id, cId);
  db5.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party5Id, cId, 'leader', Date.now());
  db5.prepare('UPDATE citizens SET level = 5, gold = 500 WHERE id IN (?,?,?)').run(dId, eId, fId);
  db5.prepare('UPDATE country SET treasury = 1000, treasury_usd = 0, president_id = ?, minister_economy = ?, minister_defense = ?, minister_home = ?, minister_foreign = ? WHERE id = 1').run(dId, cId, dId, eId, fId);
  const setEnergy5 = (id, energy) => db5.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, Date.now(), id);
  const country5 = () => db5.prepare('SELECT * FROM country WHERE id = 1').get();
  const setInv5 = (citizenId, commodityId, qty) => db5.prepare(
    'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?')
    .run(citizenId, commodityId, qty, qty);
  const invQty5 = (citizenId, commodityId) => {
    const row = db5.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(citizenId, commodityId);
    return row ? row.qty : 0;
  };

  console.log('  [23a] Pengumuman Update #2 (Tahap 5) ter-seed');
  r = await C.get('/api/announcements');
  const ann2 = (r.data.announcements || []).find((a) => a.num === 2);
  check('Update #2 ter-seed (Tahap 5)', !!ann2 && /UU Kini Berpengaruh/.test(ann2.title), ann2?.title || '');
  check('Update #2 menyebut wilayah acak + Invalid Date + lag', !!ann2 && /acak/.test(ann2.body) && /Invalid Date/.test(ann2.body) && /lebih ringan/.test(ann2.body));

  console.log('  [23b] Wilayah awal acak (bug: semua lahir di Kepulauan Riau)');
  const aRegion0 = (await A.get('/api/me')).data.citizen.region_id;
  const seenRegions = new Set([aRegion0]);
  for (let i = 0; i < 3; i++) {
    const G = new Client();
    // Batas registrasi 20/IP/24 jam sudah habis dipakai 20 pendaftaran
    // sebelumnya dalam suite ini — 3 akun ini memakai IP berbeda lewat
    // X-Forwarded-For (server trust proxy, seperti klien dari IP lain).
    G.extraHeaders = { 'X-Forwarded-For': '127.0.0.2' };
    const rr = await G.post('/api/auth/register', { email: `acak${i}@test.local`, password: 'rahasia123', username: `acak_${i}` });
    check(`Pendaftaran acak ${i + 1} berhasil`, rr.status === 200 && rr.data.ok, `status=${rr.status} ${rr.data.error || ''}`);
    if (rr.status === 200) seenRegions.add((await G.get('/api/me')).data.citizen.region_id);
  }
  const distinctRegions = Number(db5.prepare('SELECT COUNT(DISTINCT region_id) AS n FROM citizens').get().n);
  check('Wilayah awal tersebar ke >1 wilayah (bukan semua region 1)', distinctRegions > 1, `distinct=${distinctRegions}`);
  const regionIds5 = (await A.get('/api/regions')).data.regions.map((x) => x.id);
  check('Semua wilayah awal valid (ada di daftar wilayah)', [...seenRegions].every((id) => regionIds5.includes(id)), `wilayah: ${[...seenRegions].join(',')}`);
  check('Pemain lama tidak pindah wilayah', (await A.get('/api/me')).data.citizen.region_id === aRegion0, `region A=${aRegion0}`);

  console.log('  [23c] UU berjenis: pajak penghasilan 2% → 4% (BUG-9)');
  // v5.7.10: hanya MP yang bisa mengusulkan UU — D (presiden, bukan MP)
  // dijadikan MP sementara lewat DB (pola [23g]), lalu dikembalikan.
  db5.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(party5Id, dId);
  db5.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party5Id, dId, 'member', Date.now());
  r = await D.post('/api/parliament/law', { title: 'UU Umum Tes', content: 'Isi undang-undang umum untuk tes.', kind: 'general' });
  check('D (MP, bukan Menteri Ekonomi) mengusulkan UU umum: bayar 5 emas', r.status === 200 && (await D.get('/api/me')).data.citizen.gold === 495, `status=${r.status} emas=${(await D.get('/api/me')).data.citizen.gold}`);
  db5.prepare('UPDATE citizens SET party_id = NULL WHERE id = ?').run(dId);
  db5.prepare('DELETE FROM party_members WHERE party_id = ? AND citizen_id = ?').run(party5Id, dId);
  r = await C.post('/api/parliament/law', { title: 'UU Pajak 4 Persen', content: 'Pajak penghasilan menjadi 4 persen untuk mengisi kas negara.', kind: 'tax_income', value: 9 });
  check('UU pajak nilai 9 ditolak (batas 1–5)', r.status === 400, `status=${r.status}`);
  r = await C.post('/api/parliament/law', { title: 'UU Perjalanan 3', content: 'Perjalanan butuh 3 tiket.', kind: 'travel', value: 3 });
  check('UU perjalanan nilai 3 ditolak (batas 1–2)', r.status === 400, `status=${r.status}`);
  r = await C.post('/api/parliament/law', { title: 'UU Pajak 4 Persen', content: 'Pajak penghasilan menjadi 4 persen untuk mengisi kas negara.', kind: 'tax_income', value: 4 });
  check('C (Menteri Ekonomi) mengusulkan UU pajak 4%: gratis + berhasil', r.status === 200 && !!r.data.lawId && (await C.get('/api/me')).data.citizen.gold === 500, `status=${r.status} ${r.data.error || ''}`);
  const lawId = r.data.lawId;
  r = await C.post('/api/parliament/vote', { law_id: lawId, vote: 'yes' });
  check('C (MP) memilih YA untuk UU pajak', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/parliament/vote', { law_id: lawId, vote: 'yes' });
  check('D (bukan MP) tidak bisa memilih UU (403)', r.status === 403, `status=${r.status}`);
  db5.prepare('UPDATE laws SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, lawId);
  await forceTick(C);
  check('Tick: UU pajak disahkan + efek diterapkan', db5.prepare("SELECT status, effect_applied FROM laws WHERE id = ?").get(lawId).status === 'executed' && db5.prepare('SELECT effect_applied FROM laws WHERE id = ?').get(lawId).effect_applied === 1);
  check('Tarif pajak negara kini 4%', country5().tax_income === 4, `tax=${country5().tax_income}`);
  r = await C.get('/api/parliament');
  check('Halaman Parlemen menampilkan tarif berlaku 4%', r.data.effects?.taxIncome === 4, `effects=${JSON.stringify(r.data.effects)}`);
  r = await C.get('/api/market?scope=local');
  check('Pasar menampilkan tarif pajak 4%', r.data.taxRate === 4, `taxRate=${r.data.taxRate}`);
  // v7.0.48: tick barusan menghitung ulang kurs (bukan 1 lagi) — samakan
  // ke 1 supaya harga lokal toLocal(9) = 9 USD acuan seperti dulu.
  db5.prepare('UPDATE regions SET exchange_rate = 1').run();
  const usdB5 = (await B.get('/api/me')).data.citizen.usd;
  const treasury5a = country5().treasury_usd;
  setInv5(2, makananId, 10);
  r = await B.post('/api/market/sell', { scope: 'local', commodity_id: makananId, tier: 1, qty: 10, price: toLocal(9) });
  const offer5 = r.data.offerId;
  check('B pasang jual 10× Makanan @9 (tarif 4%)', r.status === 200 && !!offer5, `status=${r.status}`);
  r = await A.post('/api/market/buy', { offer_id: offer5, qty: 10 });
  check('A membeli: B terima 86,40 USD (90 − pajak 4%)', r.status === 200 && eq(r.data.sellerReceives, 86.4), JSON.stringify(r.data));
  check('Saldo B bertambah 86,40 USD (1.581.120 lokal @ kurs 1)', eq((await B.get('/api/me')).data.citizen.usd, usdB5 + toLocal(86.4)));
  check('Pajak 3,60 USD masuk kas negara', eq(country5().treasury_usd - treasury5a, 3.6), `delta=${country5().treasury_usd - treasury5a}`);

  console.log('  [23d] UU upah ADMIN + biaya perjalanan');
  db5.prepare('UPDATE country SET admin_pay_mult = 1.2 WHERE id = 1').run();
  const jobs5 = (await C.get('/api/jobs')).data;
  const adminJob = jobs5.jobs.find((j) => j.is_admin);
  check('Lowongan ADMIN menampilkan effectiveQty (pengali 120%)', !!adminJob && adminJob.effectiveQty === Math.max(1, Math.floor(adminJob.pay_qty * 1.2)), `pay=${adminJob?.pay_qty} eff=${adminJob?.effectiveQty}`);
  db5.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(adminJob.region_id, cId);
  r = await C.post('/api/jobs/apply', { job_id: adminJob.id });
  check('C melamar lowongan ADMIN', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  setEnergy5(cId, 100);
  r = await C.post('/api/jobs/shift');
  const expectQty = Math.max(1, Math.floor(adminJob.pay_qty * 1.2));
  check(`Shift ADMIN dibayar ${expectQty}× bahan (44 × 1,2)`, r.status === 200 && r.data.goods === `${expectQty}× ${adminJob.resource}`, JSON.stringify(r.data));
  db5.prepare('UPDATE country SET travel_tickets = 2 WHERE id = 1').run();
  const regions5 = (await C.get('/api/regions')).data.regions;
  const myRegion5 = (await C.get('/api/me')).data.citizen.region_id;
  const targetRegion = regions5.find((x) => x.id !== myRegion5);
  r = await C.get(`/api/regions/${targetRegion.id}`);
  check('Halaman wilayah menampilkan biaya perjalanan 2 Tiket', r.data.travelTickets === 2, `travelTickets=${r.data.travelTickets}`);
  const tiket0 = invQty5(cId, (await C.get('/api/market?scope=local')).data.commodities.find((x) => x.name === 'Tiket').id);
  r = await C.post('/api/regions/travel', { region_id: targetRegion.id });
  check('Perjalanan memakai 2 Tiket (3 → 1)', r.status === 200 && invQty5(cId, (await C.get('/api/market?scope=local')).data.commodities.find((x) => x.name === 'Tiket').id) === tiket0 - 2, `tiket ${tiket0} → ${invQty5(cId, (await C.get('/api/market?scope=local')).data.commodities.find((x) => x.name === 'Tiket').id)}`);
  // Waktu tempuh (27 Nov 2026): paksa tiba dulu — kalau tidak, perjalanan
  // kedua ditolak karena masih transit, bukan karena tiket kurang.
  db5.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, cId);
  await C.get('/api/me');
  r = await C.post('/api/regions/travel', { region_id: regions5.find((x) => x.id !== targetRegion.id).id });
  check('Perjalanan kedua ditolak: Tiket kurang (butuh 2)', r.status === 400 && /2 Tiket/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);

  console.log('  [23e] Anggaran negara (Menteri Ekonomi)');
  r = await D.post('/api/country/budget', { kind: 'claim', amount: 100 });
  check('D (bukan Menteri Ekonomi) tidak bisa mengusulkan anggaran (403)', r.status === 403, `status=${r.status}`);
  r = await C.post('/api/country/budget', { kind: 'claim', amount: 30 });
  check('Anggaran 30 emas ditolak (batas 50–500)', r.status === 400, `status=${r.status}`);
  r = await C.post('/api/country/budget', { kind: 'claim', amount: 100 });
  check('C mengusulkan anggaran Pasokan +2 Emas (100 emas)', r.status === 200 && !!r.data.budgetId, `status=${r.status} ${r.data.error || ''}`);
  const budgetId = r.data.budgetId;
  r = await C.post('/api/country/budget', { kind: 'train', amount: 100 });
  check('Anggaran kedua saat voting berjalan ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await D.post(`/api/country/budget/${budgetId}/vote`, { vote: 'yes' });
  check('D (bukan MP) tidak bisa memilih anggaran (403)', r.status === 403, `status=${r.status}`);
  r = await C.post(`/api/country/budget/${budgetId}/vote`, { vote: 'yes' });
  check('C (MP) memilih YA untuk anggaran', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const treasury5b = country5().treasury;
  db5.prepare('UPDATE budgets SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, budgetId);
  await forceTick(C);
  check('Tick: anggaran lolos + kas negara −100 emas', db5.prepare("SELECT status FROM budgets WHERE id = ?").get(budgetId).status === 'passed' && country5().treasury === treasury5b - 100, `treasury ${treasury5b} → ${country5().treasury}`);
  check('Anggaran claim kini aktif 7 hari', country5().budget_kind === 'claim' && country5().budget_until > Date.now());
  r = await D.post('/api/claim');
  check('Klaim harian dengan anggaran claim: +7 emas kotor, bersih 7−pajak (v7.0.1)', r.status === 200 && Math.abs(r.data.reward.gold - (7 - Number(r.data.tax?.goldTax || 0))) < 0.01 && r.data.budgetBonus === true, JSON.stringify(r.data));

  console.log('  [23f] Mobilisasi + hari libur (wewenang menteri)');
  const treasury5c = country5().treasury;
  r = await D.post('/api/country/mobilize', {});
  check('D (Menteri Pertahanan) memobilisasi', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('Kas negara −100 emas (mobilisasi)', country5().treasury === treasury5c - 100, `treasury=${country5().treasury}`);
  check('Mobilisasi aktif 24 jam', country5().mobilization_until > Date.now());
  r = await D.post('/api/country/mobilize', {});
  check('Mobilisasi kedua saat aktif ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await C.post('/api/country/mobilize', {});
  check('C (bukan Menteri Pertahanan) tidak bisa memobilisasi (403)', r.status === 403, `status=${r.status}`);
  setEnergy5(fId, 50);
  const treasury5d = country5().treasury;
  r = await E.post('/api/country/holiday', {});
  check('E (Menteri Dalam Negeri) menetapkan hari libur', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('Kas negara −50 emas (hari libur)', country5().treasury === treasury5d - 50, `treasury=${country5().treasury}`);
  check('Hari libur: F +20 energi (50 → 70)', (await F.get('/api/me')).data.citizen.energy === 70, `energi=${(await F.get('/api/me')).data.citizen.energy}`);
  r = await E.post('/api/country/holiday', {});
  check('Hari libur kedua <24 jam ditolak (400)', r.status === 400, `status=${r.status}`);

  console.log('  [23g] Pemakzulan presiden');
  // D presiden tapi bukan MP — jadikan MP sementara lewat DB agar jalur
  // 400 "tidak bisa memakzulkan diri sendiri" teruji, lalu kembalikan.
  db5.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(party5Id, dId);
  db5.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(party5Id, dId, 'member', Date.now());
  r = await D.post('/api/parliament/impeach', {});
  check('D (presiden) tidak bisa memakzulkan dirinya sendiri (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  db5.prepare('UPDATE citizens SET party_id = NULL WHERE id = ?').run(dId);
  db5.prepare('DELETE FROM party_members WHERE party_id = ? AND citizen_id = ?').run(party5Id, dId);
  r = await C.post('/api/parliament/impeach', {});
  check('C (MP) mengusulkan pemakzulan presiden D', r.status === 200 && !!r.data.impeachmentId, `status=${r.status} ${r.data.error || ''}`);
  const impId = r.data.impeachmentId;
  r = await C.post('/api/parliament/impeach', {});
  check('Pemakzulan kedua saat voting berjalan ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await C.post(`/api/parliament/impeach/${impId}/vote`, { vote: 'yes' });
  check('C memilih YA untuk pemakzulan', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db5.prepare('UPDATE impeachments SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, impId);
  await forceTick(C);
  check('Tick: pemakzulan lolos + presiden dicopot', db5.prepare("SELECT status FROM impeachments WHERE id = ?").get(impId).status === 'passed' && country5().president_id === null, `president=${country5().president_id}`);
  r = await C.get('/api/country');
  check('Halaman Negara: presiden Kosong', r.data.president === 'Kosong', `president=${r.data.president}`);

  console.log('  [23h] Pakta antar organisasi (diplomasi)');
  r = await C.post('/api/orgs', { name: 'Org Dagang Tes', tag: 'ODT', type: 'Kerja Sama' });
  check('C mendirikan Org Dagang Tes (100 emas)', r.status === 200 && !!r.data.orgId, `status=${r.status} ${r.data.error || ''}`);
  const org1 = r.data.orgId;
  r = await D.post('/api/orgs', { name: 'Org Bela Tes', tag: 'OBT', type: 'Keamanan' });
  check('D mendirikan Org Bela Tes (100 emas)', r.status === 200 && !!r.data.orgId, `status=${r.status} ${r.data.error || ''}`);
  const org2 = r.data.orgId;
  r = await E.post(`/api/orgs/${org1}/pact`, { target_org_id: org2, kind: 'trade' });
  check('E (bukan ketua/menlu) tidak bisa mengusulkan pakta (403)', r.status === 403, `status=${r.status}`);
  r = await C.post(`/api/orgs/${org1}/pact`, { target_org_id: org1, kind: 'trade' });
  check('Pakta dengan organisasi sendiri ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await C.post(`/api/orgs/${org1}/pact`, { target_org_id: org2, kind: 'trade' });
  check('C mengusulkan Perjanjian Dagang ke Org Bela Tes', r.status === 200 && !!r.data.pactId, `status=${r.status} ${r.data.error || ''}`);
  const pactTrade = r.data.pactId;
  r = await C.post(`/api/orgs/${org1}/pact`, { target_org_id: org2, kind: 'trade' });
  check('Usulan pakta sejenis kedua ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await C.post(`/api/orgs/pacts/${pactTrade}/accept`, {});
  check('C (pengusul) tidak bisa menyetujui usulannya sendiri (400)', r.status === 400, `status=${r.status}`);
  r = await D.post(`/api/orgs/pacts/${pactTrade}/accept`, {});
  check('D (ketua Org Bela Tes) menyetujui pakta dagang', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await E.post(`/api/orgs/${org1}/join`, {});
  check('E bergabung Org Dagang Tes', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await F.post(`/api/orgs/${org2}/join`, {});
  check('F bergabung Org Bela Tes', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const usdF5 = (await F.get('/api/me')).data.citizen.usd;
  setInv5(eId, makananId, 10);
  r = await E.post('/api/market/sell', { scope: 'local', commodity_id: makananId, tier: 1, qty: 10, price: await localPrice(E, 9) });
  check('E pasang jual 10× Makanan @9 (pakta dagang aktif)', r.status === 200 && !!r.data.offerId, `status=${r.status}`);
  const eOfferId = r.data.offerId;
  r = await E.get('/api/market?scope=local');
  const eOffer = r.data.offers.find((o) => o.id === eOfferId);
  check('Penawaran E membawa tag organisasi [ODT] (kartu penawaran gaya Parlamentum)', !!eOffer && eOffer.seller === 'tahap4_e' && eOffer.seller_org === 'ODT', JSON.stringify(eOffer));
  r = await F.post('/api/market/buy', { offer_id: eOfferId, qty: 10 });
  check('F membeli: E terima 88,20 USD (pajak 4% dipotong 50% → 2%)', r.status === 200 && eq(r.data.sellerReceives, 88.2), JSON.stringify(r.data));
  r = await C.post(`/api/orgs/${org1}/pact`, { target_org_id: org2, kind: 'defense' });
  check('C mengusulkan Pakta Pertahanan', r.status === 200 && !!r.data.pactId, `status=${r.status} ${r.data.error || ''}`);
  const pactDef = r.data.pactId;
  r = await D.post(`/api/orgs/pacts/${pactDef}/reject`, {});
  check('D menolak Pakta Pertahanan', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.post(`/api/orgs/${org1}/pact`, { target_org_id: org2, kind: 'defense' });
  const pactDef2 = r.data.pactId;
  r = await D.post(`/api/orgs/pacts/${pactDef2}/accept`, {});
  check('D menyetujui Pakta Pertahanan (usulan kedua)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const meF5 = (await F.get('/api/me')).data;
  const senjataId = (await F.get('/api/market?scope=local')).data.commodities.find((x) => x.name === 'Senjata').id;
  db5.prepare("INSERT INTO wars (region_id, name, attacker_label, defender_label, status, score_a, score_d, ends_at, created_at) VALUES (?,?,?,?, 'active', 0, 0, ?, ?)").run(meF5.citizen.region_id, 'Perang Tes Pakta', 'Pemberontak Tes', 'Republik Indonesia', Date.now() + 86400000, Date.now());
  const war5Id = db5.prepare('SELECT id FROM wars ORDER BY id DESC LIMIT 1').get().id;
  setInv5(fId, senjataId, 5);
  setEnergy5(fId, 100);
  r = await F.get(`/api/wars/${war5Id}`);
  check('Halaman perang menampilkan bonus Pakta + Mobilisasi', (r.data.bonuses || []).includes('Pakta Pertahanan +10%') && (r.data.bonuses || []).includes('Mobilisasi +10%'), `bonuses=${JSON.stringify(r.data.bonuses)}`);
  r = await F.post(`/api/wars/${war5Id}/attack`, { side: 'defender', ammo: 'Senjata' });
  check('Serangan F: 20 × 1,15 (wilayah asal) × 1,1 (mobilisasi) × 1,1 (pakta) = 28 kerusakan', r.status === 200 && r.data.damage === 28 && (r.data.bonuses || []).includes('Pakta Pertahanan +10%') && (r.data.bonuses || []).some((b) => b.startsWith('Wilayah asal')), JSON.stringify(r.data));
  r = await F.post(`/api/orgs/pacts/${pactTrade}/dissolve`, {});
  check('F (bukan ketua) tidak bisa membubarkan pakta (403)', r.status === 403, `status=${r.status}`);
  r = await C.post(`/api/orgs/pacts/${pactTrade}/dissolve`, {});
  check('C (ketua) membubarkan pakta dagang', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.get('/api/orgs');
  check('Pakta dagang tidak lagi terdaftar setelah dibubarkan', !(r.data.pacts || []).some((p) => p.id === pactTrade));
  r = await F.post(`/api/orgs/${org2}/pact`, { target_org_id: org1, kind: 'trade' });
  check('F (Menteri Luar Negeri, bukan ketua) bisa memediasi pakta', r.status === 200 && !!r.data.pactId, `status=${r.status} ${r.data.error || ''}`);
  const pactMed = r.data.pactId;
  r = await C.post(`/api/orgs/pacts/${pactMed}/accept`, {});
  check('C (ketua Org Dagang Tes) menyetujui pakta mediasi', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await C.get('/api/orgs');
  check('Pakta mediasi kini aktif', (r.data.pacts || []).some((p) => p.id === pactMed && p.status === 'active'));

  console.log('  [23i] Format waktu chat (Invalid Date) + latensi endpoint');
  r = await A.post('/api/chat/global', { content: 'Pesan waktu tes tiga kata' });
  check('A mengirim pesan chat', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/chat/global');
  const lastMsg = (r.data.messages || [])[(r.data.messages || []).length - 1];
  check('created_at pesan chat berupa ANGKA (bukan string — akar Invalid Date)', !!lastMsg && typeof lastMsg.created_at === 'number', `typeof=${typeof lastMsg?.created_at} val=${lastMsg?.created_at}`);
  check('created_at pesan chat valid (mendekati sekarang)', !!lastMsg && Math.abs(Date.now() - lastMsg.created_at) < 60000, `created_at=${lastMsg?.created_at}`);
  const tWorld0 = performance.now();
  r = await A.get('/api/world');
  const tWorld1 = performance.now() - tWorld0;
  const tWorld2 = performance.now();
  r = await A.get('/api/world');
  const tWorldCache = performance.now() - tWorld2;
  check('Latensi /api/world < 500ms (lokal hangat)', tWorld1 < 500, `${tWorld1.toFixed(0)}ms`);
  check('Latensi /api/world ke-2 (cache) < 100ms', tWorldCache < 100, `${tWorldCache.toFixed(0)}ms`);
  const tMe0 = performance.now();
  r = await A.get('/api/me');
  const tMe = performance.now() - tMe0;
  check('Latensi /api/me < 500ms (lokal hangat)', tMe < 500, `${tMe.toFixed(0)}ms`);
  const tChat0 = performance.now();
  r = await A.get('/api/chat/global');
  const tChat = performance.now() - tChat0;
  check('Latensi /api/chat/global < 500ms (lokal hangat)', tChat < 500, `${tChat.toFixed(0)}ms`);
  db5.close();

  console.log('\n[24] Bug tulis artikel (CSP memblokir onclick inline)');
  r = await A.get('/api/press/newspapers/mine');
  check('A belum punya koran (daftar kosong)', r.status === 200 && (r.data.newspapers || []).length === 0, JSON.stringify(r.data));
  r = await A.post('/api/press/articles', { newspaper_id: 999, title: 'Judul Artikel Tes', content: 'Isi artikel tes yang cukup panjang.' });
  check('Tulis artikel tanpa koran sendiri ditolak (403)', r.status === 403, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/newspaper', { name: 'KB' });
  check('Nama koran <3 karakter ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await A.post('/api/press/newspaper', { name: 'Kabar Warga Tes' });
  check('A mendirikan koran (5 emas)', r.status === 200 && !!r.data.newspaperId, `status=${r.status} ${r.data.error || ''}`);
  const paperId = r.data.newspaperId;
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Abcd', content: 'Isi artikel tes yang cukup panjang.' });
  check('Judul 4 karakter ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Judul Artikel Tes', content: 'Terlalu pendek.' });
  check('Isi <20 karakter ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Judul Artikel Tes', content: 'Ini adalah isi artikel tes yang panjangnya lebih dari dua puluh karakter.' });
  check('Artikel valid terbit + mengembalikan articleId', r.status === 200 && !!r.data.articleId, `status=${r.status} ${r.data.error || ''}`);
  const articleId = r.data.articleId;
  r = await B.post('/api/press/articles', { newspaper_id: paperId, title: 'Judul Artikel Tes', content: 'Ini adalah isi artikel tes yang panjangnya lebih dari dua puluh karakter.' });
  check('B tidak bisa menulis di koran A (403)', r.status === 403, `status=${r.status}`);
  r = await A.get('/api/press/articles?sort=new');
  check('Artikel muncul di daftar Pers', (r.data.articles || []).some((a) => a.id === articleId), `n=${(r.data.articles || []).length}`);
  r = await A.get(`/api/press/articles/${articleId}`);
  check('Artikel bisa dibuka: judul + isi cocok', r.status === 200 && r.data.article.title === 'Judul Artikel Tes' && r.data.article.content.startsWith('Ini adalah isi artikel'), `status=${r.status}`);
  check('Artikel dihitung 1x dibaca', r.data.article.views === 1, `views=${r.data.article.views}`);
  r = await B.post(`/api/press/articles/${articleId}/react`, { reaction: 'like' });
  check('B menyukai artikel', r.status === 200 && r.data.reaction === 'like', `status=${r.status}`);
  r = await B.post(`/api/press/articles/${articleId}/comment`, { content: 'Artikel yang bagus sekali!' });
  check('B mengomentari artikel', r.status === 200 && !!r.data.commentId, `status=${r.status}`);
  r = await A.get(`/api/press/articles/${articleId}`);
  check('Suka + komentar tampil di detail artikel', r.data.article.likes === 1 && r.data.comments.length === 1, `likes=${r.data.article.likes} komentar=${r.data.comments.length}`);

  console.log('  [24b] Penjaga duplikat koran + bubarkan koran (bug Vincent)');
  // Isi ulang emas A agar pembuatan koran tambahan tidak gagal karena saldo.
  const meA24 = (await A.get('/api/me')).data;
  const db24 = new DatabaseSync(DB_PATH);
  db24.prepare('UPDATE citizens SET gold = gold + 100 WHERE id = ?').run(meA24.citizen.id);
  db24.close();
  r = await A.post('/api/press/newspaper', { name: 'Kabar Warga Tes' });
  check('Nama koran sama (persis) ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/newspaper', { name: 'kabar warga tes' });
  check('Nama koran sama (beda huruf besar/kecil) ditolak (400)', r.status === 400, `status=${r.status}`);
  const tNp0 = performance.now();
  r = await A.post('/api/press/newspaper', { name: 'Kabar Kedua Tes' });
  const tNp = performance.now() - tNp0;
  check('Nama koran berbeda BOLEH (pemilik boleh punya >1 koran)', r.status === 200 && !!r.data.newspaperId, `status=${r.status} ${r.data.error || ''}`);
  check('Latensi POST /api/press/newspaper < 500ms (lokal hangat)', tNp < 500, `${tNp.toFixed(0)}ms`);
  const paper2 = r.data.newspaperId;
  // Double-submit bersamaan dengan nama yang sama → tepat satu lolos.
  const [d1, d2] = await Promise.all([
    A.post('/api/press/newspaper', { name: 'Kabar Kilat Tes' }),
    A.post('/api/press/newspaper', { name: 'Kabar Kilat Tes' }),
  ]);
  const okCount = [d1, d2].filter((x) => x.status === 200).length;
  check('Dua request bersamaan nama sama: tepat satu lolos, satu ditolak 400', okCount === 1 && [d1, d2].some((x) => x.status === 400), `status=${d1.status}/${d2.status}`);
  const paper3 = (d1.status === 200 ? d1 : d2).data.newspaperId;
  // Bubarkan: bukan pemilik ditolak; pemilik berhasil; artikel ikut hilang.
  r = await B.delete('/api/press/newspapers/' + paper2);
  check('B bukan pemilik: bubarkan ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await A.post('/api/press/articles', { newspaper_id: paper2, title: 'Artikel Koran Kedua', content: 'Isi artikel koran kedua yang panjangnya lebih dari dua puluh karakter.' });
  check('A menulis artikel di koran kedua', r.status === 200 && !!r.data.articleId, `status=${r.status}`);
  const article2 = r.data.articleId;
  r = await A.delete('/api/press/newspapers/' + paper2);
  check('A (pemilik) membubarkan koran kedua', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/press/newspapers/mine');
  check('Koran kedua hilang dari daftar koranku (koran pertama tetap ada)', !(r.data.newspapers || []).some((n) => n.id === paper2) && (r.data.newspapers || []).some((n) => n.id === paperId), `n=${(r.data.newspapers || []).length}`);
  r = await A.get(`/api/press/articles/${article2}`);
  check('Artikel koran yang dibubarkan ikut hilang (404)', r.status === 404, `status=${r.status}`);
  r = await A.delete('/api/press/newspapers/' + paper2);
  check('Bubarkan koran yang sudah tidak ada ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await A.get('/api/press/newspapers/mine');
  check('Koran hasil double-submit tetap ada 1 (bukan 0/2)', (r.data.newspapers || []).some((n) => n.id === paper3), `n=${(r.data.newspapers || []).length}`);

  console.log('\n[25] Jeda latihan (cooldown 2 menit × level atribut baru; v6.0.14: pengali kecepatan tanpa cap)');
  // Pakai A (tanpa daftar baru — pendaftaran di akhir suite kena
  // rate-limit 429): A belum pernah melatih Pendidikan/Ekonomi, jadi
  // keduanya tanpa jeda. Seksi ini terakhir, jadi perubahan emas/XP A
  // tidak memengaruhi asersi lain.
  // Ekspektasi jeda dihitung dari Pendidikan kota LOKASI A saat itu
  // (dibaca segar sebelum tiap latih — latih Pendidikan bisa mengubah
  // rata-rata wilayah asal A, jadi nilai dibaca ulang tiap kali).
  r = await A.get('/api/me');
  const cdA0 = r.data.citizen.trainCooldowns || {};
  check('/api/me: trainCooldowns Pendidikan & Ekonomi 0 sebelum dilatih', cdA0.strategy?.remainingMs === 0 && cdA0.charisma?.remainingMs === 0, JSON.stringify(cdA0));
  check('/api/me: trainCooldowns membawa regionEdu + regionSpeedMult + totalSpeedMult', Number.isFinite(cdA0.strategy?.regionEdu) && Number.isFinite(cdA0.strategy?.regionSpeedMult) && Number.isFinite(cdA0.strategy?.totalSpeedMult), JSON.stringify(cdA0.strategy));
  let regionEduA = r.data.region?.education ?? 0;
  r = await A.post('/api/train', { attr: 'edu' });
  check('A latih Pendidikan → LV 1 (biaya 1 emas, jeda = 2 mnt / (1 + 0,05×1 + 0,02×Pendidikan kota))', r.status === 200 && r.data.cost === 1 && r.data.level === 1 && r.data.cooldownMs === trainCooldownMs(1, 1, regionEduA), `status=${r.status} cooldownMs=${r.data.cooldownMs} regionEdu=${regionEduA} ${r.data.error || ''}`);
  r = await A.post('/api/train', { attr: 'edu' });
  check('Latih Pendidikan 2× beruntun ditolak 400 (masih jeda)', r.status === 400 && /jeda/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  check('Pesan 400 menyebut sisa waktu (mnt/dtk)', /mnt|dtk/.test(r.data.error || ''), r.data.error || '');
  r = await A.get('/api/me');
  const cdA = r.data.citizen.trainCooldowns || {};
  check('/api/me: trainCooldowns.strategy sisa > 0 dan ≤ 2 mnt', cdA.strategy?.remainingMs > 0 && cdA.strategy.remainingMs <= 120000, JSON.stringify(cdA.strategy));
  check('/api/me: trainCooldowns.charisma masih 0 (belum dilatih)', cdA.charisma?.remainingMs === 0, JSON.stringify(cdA));
  regionEduA = (await A.get('/api/me')).data.region?.education ?? 0;
  r = await A.post('/api/train', { attr: 'eco' });
  check('Atribut lain (Ekonomi) tetap bisa dilatih saat Pendidikan jeda (jeda ikut pengali Pendidikan + kota)', r.status === 200 && r.data.level === 1 && r.data.cooldownMs === trainCooldownMs(1, 1, regionEduA), `status=${r.status} cooldownMs=${r.data.cooldownMs} regionEdu=${regionEduA} ${r.data.error || ''}`);
  r = await A.post('/api/train', { attr: 'eco' });
  check('Latih Ekonomi 2× beruntun juga ditolak 400', r.status === 400 && /jeda/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/me');
  check('/api/me: strategy & charisma sama-sama jeda', r.data.citizen.trainCooldowns?.strategy?.remainingMs > 0 && r.data.citizen.trainCooldowns?.charisma?.remainingMs > 0, JSON.stringify(r.data.citizen.trainCooldowns));

  console.log('\n[26] Link Discord + ukuran tampilan avatar (Perbaikan 3 & 5)');
  const jsRes = await fetch(BASE + '/js/app.js');
  const jsText = await jsRes.text();
  check('Halaman utama 200 & app.js tersaji', jsRes.status === 200 && jsText.length > 10000, `status=${jsRes.status} len=${jsText.length}`);
  check('app.js memuat link Discord resmi', jsText.includes('https://discord.gg/JN78FBpsGF'));
  check('Link Discord dibuka di tab baru (target _blank)', jsText.includes('target="_blank"'));
  check('Avatar chat/DM tampil 48px (dulu 36px)', jsText.includes('avatarHtml(m.avatar, m.username, 48)') && jsText.includes('avatarHtml(m.from_avatar, m.from_name, 48)'));
  // (pecah app.js modul 1, 2 Des 2026: definisi profilePhotoHtml pindah ke
  // image-tools.js — call site tetap di app.js, class .profile-photo dicek di modulnya.)
  const imgToolsRes = await fetch(BASE + '/js/image-tools.js');
  const imgToolsText = await imgToolsRes.text();
  check('Foto hero profil memakai .profile-photo aspek asli (maks 220px, dulu 144px)', jsText.includes('profilePhotoHtml(pr.avatar, pr.username)') && imgToolsText.includes('class="profile-photo"'));
  const cssRes = await fetch(BASE + '/css/style.css');
  const cssText = await cssRes.text();
  check('CSS: wadah avatar chat 48px + gaya status/pesan-baru ada', cssText.includes('.msg-avatar { flex: none; width: 48px; height: 48px;') && cssText.includes('.chat-status') && cssText.includes('.chat-new-pill'));

  console.log('\n[27] Berita: gambar sampul + gambar di isi artikel');
  // TINY_JPEG (seksi [16]) = JPEG valid kecil; TINY_JPEG_SM = thumbnail.
  const imgContent = 'Berita bergambar: isi artikel ini cukup panjang untuk lolos aturan minimal. [gambar:' + TINY_JPEG + ']';
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Bergambar Tes', content: imgContent, cover: TINY_JPEG, cover_sm: TINY_JPEG_SM });
  check('Artikel dengan sampul + 1 gambar di isi terbit', r.status === 200 && !!r.data.articleId, `status=${r.status} ${r.data.error || ''}`);
  const coverArticleId = r.data.articleId;
  r = await A.get(`/api/press/articles/${coverArticleId}`);
  check('Detail artikel: sampul + thumbnail tersimpan utuh', r.status === 200 && r.data.article.cover === TINY_JPEG && r.data.article.cover_sm === TINY_JPEG_SM, `cover=${String(r.data.article.cover || '').slice(0, 30)}`);
  check('Detail artikel: isi membawa penanda gambar', r.data.article.content.includes('[gambar:data:image/jpeg;base64,'));
  r = await A.get('/api/press/articles?sort=new');
  const coverRow = (r.data.articles || []).find((a) => a.id === coverArticleId);
  check('Daftar artikel: sampul kecil (cover_sm) tampil', !!coverRow && coverRow.cover_sm === TINY_JPEG_SM, `cover_sm=${String(coverRow?.cover_sm || '').slice(0, 30)}`);
  check('Daftar artikel: TIDAK membawa cover penuh & isi (hemat bandwidth)', !!coverRow && coverRow.cover === undefined && coverRow.content === undefined, `keys=${Object.keys(coverRow || {}).join(',')}`);
  r = await A.get(`/api/press/articles/${articleId}`);
  check('Artikel lama tanpa sampul: cover null (bukan error)', r.status === 200 && r.data.article.cover == null, `cover=${r.data.article.cover}`);
  // Sampul kebesaran: 600 KB (batas 500 KB) → 400.
  const bigCoverBuf = Buffer.alloc(600 * 1024);
  bigCoverBuf[0] = 0xFF; bigCoverBuf[1] = 0xD8; bigCoverBuf[2] = 0xFF;
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Sampul Besar', content: 'Isi artikel ini cukup panjang untuk lolos aturan minimal dua puluh karakter.', cover: 'data:image/jpeg;base64,' + bigCoverBuf.toString('base64'), cover_sm: TINY_JPEG_SM });
  check('Sampul 600 KB ditolak 400 (batas 500 KB)', r.status === 400 && /500 KB/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // Thumbnail kebesaran: 60 KB (batas 50 KB) → 400.
  const bigCoverSmBuf = Buffer.alloc(60 * 1024);
  bigCoverSmBuf[0] = 0xFF; bigCoverSmBuf[1] = 0xD8; bigCoverSmBuf[2] = 0xFF;
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Thumb Besar', content: 'Isi artikel ini cukup panjang untuk lolos aturan minimal dua puluh karakter.', cover: TINY_JPEG, cover_sm: 'data:image/jpeg;base64,' + bigCoverSmBuf.toString('base64') });
  check('Thumbnail sampul 60 KB ditolak 400 (batas 50 KB)', r.status === 400 && /50 KB/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // Gambar di isi: 4 gambar → 400; 3 gambar → 200.
  const threeImgs = 'Teks pembuka yang cukup panjang untuk aturan minimal. ' + ('[gambar:' + TINY_JPEG + '] ').repeat(3);
  const fourImgs = threeImgs + '[gambar:' + TINY_JPEG + ']';
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Empat Gambar', content: fourImgs });
  check('4 gambar di isi ditolak 400 (maksimal 3)', r.status === 400 && /Maksimal 3/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Tiga Gambar', content: threeImgs });
  check('3 gambar di isi diterima', r.status === 200 && !!r.data.articleId, `status=${r.status} ${r.data.error || ''}`);
  // Injeksi lewat penanda gambar: javascript: dan SVG ditolak.
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Marker Jahat', content: 'Isi artikel ini cukup panjang untuk lolos aturan minimal. [gambar:javascript:alert(1)]' });
  check('Penanda [gambar:javascript:...] ditolak 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Sampul SVG', content: 'Isi artikel ini cukup panjang untuk lolos aturan minimal dua puluh karakter.', cover: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>').toString('base64') });
  check('Sampul SVG ditolak 400 (SVG bisa bawa script)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // <script> di isi teks tetap disimpan sebagai teks (client meng-escape
  // saat render — dites di chat-dom); isi total > 1,3 jt karakter ditolak.
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Script Teks', content: 'Berita penting hari ini, simak selengkapnya di bawah ini. <script>alert(1)</script> ' + 'x'.repeat(30) });
  check('Tag <script> di isi teks tetap terbit sebagai teks biasa', r.status === 200 && !!r.data.articleId, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/press/articles', { newspaper_id: paperId, title: 'Artikel Terlalu Panjang', content: 'x'.repeat(1300001) });
  check('Isi > 1,3 jt karakter ditolak 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);

  console.log('\n[5b] Profil publik, shift fleksibel & ADMIN tanpa batas');
  // Ditempatkan di AKHIR file dengan sengaja: seksi [12]/[14] mengandalkan
  // urutan pendaftaran + jumlah pemain yang tetap (B = user 2, R = user 3,
  // total 12 pemain) — pemain baru di sini tidak boleh menggeser ID itu.
  // Semua pemain di sini baru (J/K/L/M) dan tidak bergantung pada state A.
  const J = new Client();
  const K = new Client();
  const L = new Client();
  const M = new Client();
  // Batas registrasi 20/IP/24 jam sudah habis dipakai 20 pendaftaran
  // sebelumnya dalam suite ini — 4 akun ini memakai IP berbeda lewat
  // X-Forwarded-For (pola yang sama seperti [23b]/[28]).
  J.extraHeaders = { 'X-Forwarded-For': '127.0.0.5' };
  K.extraHeaders = { 'X-Forwarded-For': '127.0.0.6' };
  L.extraHeaders = { 'X-Forwarded-For': '127.0.0.7' };
  M.extraHeaders = { 'X-Forwarded-For': '127.0.0.8' };
  r = await J.post('/api/auth/register', { email: 'wargaJ@test.local', password: 'rahasia123', username: 'warga_j' });
  check('Daftar warga J berhasil', r.status === 200 && r.data.ok);
  r = await K.post('/api/auth/register', { email: 'wargaK@test.local', password: 'rahasia123', username: 'warga_k' });
  check('Daftar warga K berhasil', r.status === 200 && r.data.ok);
  r = await L.post('/api/auth/register', { email: 'wargaL@test.local', password: 'rahasia123', username: 'warga_l' });
  check('Daftar warga L berhasil', r.status === 200 && r.data.ok);
  r = await M.post('/api/auth/register', { email: 'wargaM@test.local', password: 'rahasia123', username: 'warga_m' });
  check('Daftar warga M berhasil', r.status === 200 && r.data.ok);

  // --- Lowongan ADMIN tanpa batas: J + K + M melamar lowongan yang SAMA
  // (ADMIN di wilayah lahir J) — ketiganya diterima, seats_taken tetap 0.
  r = await J.get('/api/jobs');
  const adminJobs5b = r.data.jobs.filter((x) => x.is_admin === 1);
  check('Lowongan ADMIN: 18 lowongan (satu per wilayah, Kepri 2)', adminJobs5b.length === 18, `ditemukan ${adminJobs5b.length}`);
  check('Lowongan ADMIN: ada di semua 17 wilayah', new Set(adminJobs5b.map((x) => x.region_id)).size === 17);
  check('Lowongan ADMIN: seats 1.000.000 (tanpa batas)', adminJobs5b.every((x) => x.seats === 1000000));
  const meJ = (await J.get('/api/me')).data;
  const jobJ = adminJobs5b.find((x) => x.region_id === meJ.citizen.region_id);
  check('Ada lowongan ADMIN di wilayah lahir J', !!jobJ, `region=${meJ.region?.name}`);
  const kId = (await K.get('/api/me')).data.citizen.id;
  const mId = (await M.get('/api/me')).data.citizen.id;
  const db5b = new DatabaseSync(DB_PATH);
  db5b.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(meJ.citizen.region_id, kId);
  db5b.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(meJ.citizen.region_id, mId);
  db5b.close();
  r = await J.post('/api/jobs/apply', { job_id: jobJ.id });
  check('J melamar lowongan ADMIN di wilayahnya', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await K.post('/api/jobs/apply', { job_id: jobJ.id });
  check('K melamar lowongan ADMIN yang sama dengan J (tanpa batas)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await M.post('/api/jobs/apply', { job_id: jobJ.id });
  check('M melamar lowongan ADMIN yang sama (pekerja ke-3, tetap diterima)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await J.get('/api/jobs');
  const jobAfter5b = r.data.jobs.find((x) => x.id === jobJ.id);
  const meJ3 = (await J.get('/api/me')).data.citizen;
  const meK3 = (await K.get('/api/me')).data.citizen;
  const meM3 = (await M.get('/api/me')).data.citizen;
  check('Lowongan ADMIN menampung J+K+M (tanpa batas), seats_taken tetap 0',
    jobAfter5b.workers >= 3 && jobAfter5b.seats_taken === 0 && meJ3.job_id === jobJ.id && meK3.job_id === jobJ.id && meM3.job_id === jobJ.id,
    `workers=${jobAfter5b.workers} seats_taken=${jobAfter5b.seats_taken}`);

  // --- Shift fleksibel: L melamar ADMIN di wilayahnya sendiri.
  const meL = (await L.get('/api/me')).data;
  const jobsL = (await L.get('/api/jobs')).data.jobs;
  const jobL = jobsL.find((x) => x.is_admin === 1 && x.region_id === meL.citizen.region_id);
  check('Ada lowongan ADMIN di wilayah lahir L', !!jobL, `region=${meL.region?.name}`);
  r = await L.post('/api/jobs/apply', { job_id: jobL.id });
  check('L melamar lowongan ADMIN di wilayahnya', r.status === 200 && r.data.ok);
  // effectiveQty = jumlah setelah pengali UU upah ADMIN (bila ada) — pakai
  // itu sebagai dasar ekspektasi supaya tes tidak rapuh terhadap UU.
  const baseQty = jobL.effectiveQty ?? jobL.pay_qty;
  // Tahap 6: minggu Festival Rakyat memberi XP shift +50% — ekspektasi XP
  // dihitung dari event yang sedang berlaku (bukan hardcode 10/20/1/2).
  // Boost level 1–9 (v7.0.13): L masih level 1, semua XP shift ×2.
  const festMult = meL.worldEvent?.key === 'festival' ? 1.5 : 1;
  const xp50ok = [Math.round(20 * festMult), Math.round(40 * festMult)];
  const xp1ok = [Math.round(1 * festMult) * 2, Math.round(2 * festMult) * 2];
  const dbL = new DatabaseSync(DB_PATH);
  dbL.prepare('UPDATE citizens SET energy = 50 WHERE id = ?').run(meL.citizen.id);
  dbL.close();
  r = await L.post('/api/jobs/shift');
  const expect50 = Math.floor(baseQty * 0.5);
  const got50 = r.data.goods ? Number(String(r.data.goods).split('×')[0]) : -1;
  check(`Shift 50 energi: dibayar ~50% (${expect50}× ${jobL.resource})`, r.status === 200 && got50 >= expect50 - 1 && got50 <= expect50 + 1, `goods=${r.data.goods} energyUsed=${r.data.energyUsed}`);
  check('Respons shift 50 energi: energyUsed 50, energyPct 50', r.data.energyUsed === 50 && r.data.energyPct === 50, `energyUsed=${r.data.energyUsed} energyPct=${r.data.energyPct}`);
  check('Respons shift 50 energi: xpGained 20 (proporsional, level 1–9 ×2)', xp50ok.includes(r.data.xpGained), `xpGained=${r.data.xpGained} doubleXp=${r.data.doubleXp} festivalXp=${r.data.festivalXp}`);
  const dbl50 = r.data.doubleXp === true;
  const dbL2 = new DatabaseSync(DB_PATH);
  dbL2.prepare('UPDATE citizens SET energy = 1 WHERE id = ?').run(meL.citizen.id);
  dbL2.close();
  r = await L.post('/api/jobs/shift');
  const got1 = r.data.goods ? Number(String(r.data.goods).split('×')[0]) : -1;
  check('Shift 1 energi: dibayar ~1% (maks 1 unit, bukan penuh)', r.status === 200 && got1 <= 1, `goods=${r.data.goods}`);
  check('Respons shift 1 energi: energyUsed 1, energyPct 1', r.data.energyUsed === 1 && r.data.energyPct === 1, `energyUsed=${r.data.energyUsed}`);
  check('Respons shift 1 energi: xpGained minimal 2 (level 1–9 ×2)', xp1ok.includes(r.data.xpGained), `xpGained=${r.data.xpGained} doubleXp=${r.data.doubleXp} festivalXp=${r.data.festivalXp}`);
  const dbl1 = r.data.doubleXp === true;
  const dbL3 = new DatabaseSync(DB_PATH);
  dbL3.prepare('UPDATE citizens SET energy = 0 WHERE id = ?').run(meL.citizen.id);
  dbL3.close();
  r = await L.post('/api/jobs/shift');
  check('Shift dengan energi 0 ditolak (400)', r.status === 400, `status=${r.status}`);
  const meL2 = (await L.get('/api/me')).data.citizen;
  // XP shift PROPORSIONAL (tiket #22, v3.1.0): 50 energi -> 10 XP, 1 energi
  // -> 1 XP (minimal 1, tetap nambah) — digandakan (level 1–9 ×2, v7.0.13):
  // 50 energi -> 20 XP, 1 energi -> 2 XP. Urutan pengali PENTING: Festival
  // ×1,5 membulatkan XP DASAR dulu (1 -> 2), baru addXp ×2 (2 -> 4) —
  // jadi total 22 XP tanpa festival, 34 XP saat festival (30 + 4); jam
  // ganda 16:00–20:00 WIB ×2 lagi per shift (flag doubleXp per respons).
  const expectXp = (dbl50 ? Math.round(40 * festMult) : Math.round(20 * festMult)) + (dbl1 ? Math.round(2 * festMult) * 2 : Math.round(1 * festMult) * 2);
  check(`Shift sebagian: XP proporsional total ${expectXp} XP`, meL2.xp === expectXp, `xp=${meL2.xp} dbl50=${dbl50} dbl1=${dbl1}`);
  check('Shift sebagian: counter shift tetap naik (2 giliran)', meL2.shifts === 2, `shifts=${meL2.shifts}`);
  const dbL4 = new DatabaseSync(DB_PATH);
  const chronL = dbL4.prepare('SELECT ckey FROM chronicle_done WHERE citizen_id = ?').all(meL.citizen.id).map((x) => x.ckey);
  dbL4.close();
  check('Shift sebagian TIDAK menyelesaikan tugas Kronik shift (anti-exploit)', !chronL.includes('shift'), `chronicle_done=${JSON.stringify(chronL)}`);

  // --- Profil publik: M baru; J melihat profilnya.
  const meM = (await M.get('/api/me')).data;
  r = await J.get('/api/profile/warga_m');
  check('Profil publik M: level + shifts + terakhir main tampil', r.status === 200 && r.data.profile.level === 1 && r.data.profile.shifts === 0 && typeof r.data.profile.last_seen_at === 'number' && r.data.profile.last_seen_at > 0, `last_seen_at=${r.data.profile.last_seen_at}`);
  check('Profil publik M: citizen_id cocok (target tombol Chat/DM)', r.data.profile.citizen_id === meM.citizen.id, `citizen_id=${r.data.profile.citizen_id}`);
  check('Profil publik TIDAK membocorkan emas/USD/energi/email/kelelahan',
    r.data.profile.gold === undefined && r.data.profile.usd === undefined && r.data.profile.email === undefined && r.data.profile.energy === undefined && r.data.profile.fatigue === undefined && r.data.profile.missions === undefined,
    `gold=${r.data.profile.gold} usd=${r.data.profile.usd}`);
  check('Profil orang lain: referral_code + referral disembunyikan', r.data.profile.referral_code == null && r.data.profile.referral == null, `referral_code=${r.data.profile.referral_code}`);
  r = await M.get('/api/profile/warga_m');
  check('Profil sendiri: referral_code + referral tampil', typeof r.data.profile.referral_code === 'string' && !!r.data.profile.referral, `code=${r.data.profile.referral_code}`);
  r = await M.post('/api/profile/bio', { bio: 'Halo, aku M.' });
  check('Edit bio dari profil berhasil', r.status === 200 && r.data.ok);
  r = await J.get('/api/profile/warga_m');
  check('Bio baru tampil di profil publik', r.data.profile.bio === 'Halo, aku M.', `bio=${r.data.profile.bio}`);
  r = await M.post('/api/profile/bio', { bio: 'x'.repeat(1001) });
  check('Bio > 1000 karakter ditolak (400)', r.status === 400);
  r = await J.get('/api/dms/' + meM.citizen.id);
  check('Buka DM ke M dari profil (citizen_id): 200', r.status === 200, `status=${r.status}`);
  r = await J.post('/api/dms/' + meM.citizen.id, { content: 'Halo M, salam kenal' });
  check('Kirim DM ke M berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const meJ2 = (await J.get('/api/me')).data.citizen;
  r = await M.get('/api/dms');
  check('M melihat percakapan dengan J di daftar DM', r.data.conversations.some((cv) => cv.other_id === meJ2.id), `convs=${r.data.conversations.length}`);

  console.log('\n[29] bcrypt di worker — login tidak memblokir request lain');
  // bcryptjs murni JS: satu hash/verify cost 10 menahan event loop ~100+ ms
  // (diukur: interval 10 ms hanya jalan 2x selama satu hash). Sejak v2.2.0
  // hash/compare jalan di pool worker_threads (2 worker), jadi login yang
  // berbarengan tidak boleh menahan /api/world (cache 30 dtk, trivial).
  // Ditempatkan di akhir seperti [5b]: tidak boleh menggeser ID pemain
  // seksi [12]/[14]; akun baru memakai IP berbeda (X-Forwarded-For).
  const W = new Client();
  W.extraHeaders = { 'X-Forwarded-For': '127.0.0.9' };
  r = await W.post('/api/auth/register', { email: 'wargaW@test.local', password: 'rahasia123', username: 'warga_w' });
  check('Daftar warga W berhasil (hash di worker)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const dbW = new DatabaseSync(DB_PATH);
  const hashW = dbW.prepare("SELECT pass_hash FROM users WHERE email = 'wargaw@test.local'").get().pass_hash;
  dbW.close();
  // bcryptjs 3.x: hash baru berformat $2b$10$ (dulu $2a$10$ di 2.x) — $2b$
  // varian bcrypt standar yang sama; cek hash LAMA $2a$ ada di bawah.
  check('Format hash tetap bcrypt standar ($2b$10$)', typeof hashW === 'string' && hashW.startsWith('$2b$10$'), `hash=${String(hashW).slice(0, 7)}...`);
  const W2 = new Client();
  W2.extraHeaders = { 'X-Forwarded-For': '127.0.0.9' };
  r = await W2.post('/api/auth/login', { email: 'wargaW@test.local', password: 'rahasia123' });
  check('Login W berhasil (verify di worker)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await W2.post('/api/auth/login', { email: 'wargaW@test.local', password: 'salah123' });
  check('Login password salah ditolak (400)', r.status === 400, `status=${r.status}`);
  // Hash LAMA (dibuat bcryptjs sebelum worker, fixture) tetap bisa login —
  // pemain lama tidak perlu reset password.
  const V = new Client();
  V.extraHeaders = { 'X-Forwarded-For': '127.0.0.10' };
  r = await V.post('/api/auth/register', { email: 'wargaV@test.local', password: 'rahasia123', username: 'warga_v' });
  check('Daftar warga V berhasil', r.status === 200 && r.data.ok);
  const dbV = new DatabaseSync(DB_PATH);
  dbV.prepare("UPDATE users SET pass_hash = ? WHERE email = 'wargav@test.local'")
    .run('$2a$10$fDDiCJrRF15.XhYPG.0wzOsqa8NZCqy8L.Qzr7MhLOK8/bVF4Fbu.');
  dbV.close();
  r = await V.post('/api/auth/login', { email: 'wargaV@test.local', password: 'rahasia123' });
  check('Hash lama (pre-worker) tetap bisa login', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // Bukti tidak memblokir: 6 login berbarengan + 6 /api/world di saat yang
  // sama — /api/world harus tetap cepat (maks < 100 ms). Kalibrasi di VM
  // dev: worker 9 ms vs fallback thread-utama 230 ms untuk beban yang sama.
  const t29 = Date.now();
  const logins29 = Array.from({ length: 6 }, () => {
    const c = new Client();
    c.extraHeaders = { 'X-Forwarded-For': '127.0.0.9' };
    return c.post('/api/auth/login', { email: 'wargaW@test.local', password: 'rahasia123' });
  });
  const worlds29 = Array.from({ length: 6 }, async () => {
    const s = Date.now();
    const rr = await fetch(BASE + '/api/world');
    return { ms: Date.now() - s, ok: rr.ok };
  });
  const [loginResults29, worldResults29] = await Promise.all([Promise.all(logins29), Promise.all(worlds29)]);
  const maxWorldMs29 = Math.max(...worldResults29.map((x) => x.ms));
  check('6 login berbarengan semuanya berhasil', loginResults29.every((x) => x.status === 200 && x.data.ok), `status=${loginResults29.map((x) => x.status).join(',')}`);
  check('/api/world tetap cepat saat 6 login berjalan (maks < 100 ms)', worldResults29.every((x) => x.ok) && maxWorldMs29 < 100, `maks=${maxWorldMs29} ms (total ${Date.now() - t29} ms)`);

  console.log('\n[22m] Kredit skor v3.0.0 — laporan terbukti, pulih +1/hari, batasan tier, ban 0');
  const dbK = new DatabaseSync(DB_PATH);
  const KA = new Client(); // penulis pesan (yang dilaporkan)
  const KB = new Client(); // pelapor
  KA.extraHeaders = { 'X-Forwarded-For': '127.0.0.14' };
  KB.extraHeaders = { 'X-Forwarded-For': '127.0.0.15' };
  r = await KA.post('/api/auth/register', { email: 'kredit_a@test.local', password: 'rahasia123', username: 'kredit_a' });
  check('Kredit: penulis KA mendaftar', r.status === 200 && r.data.ok);
  r = await KB.post('/api/auth/register', { email: 'kredit_b@test.local', password: 'rahasia123', username: 'kredit_b' });
  check('Kredit: pelapor KB mendaftar', r.status === 200 && r.data.ok);
  const meKA = (await KA.get('/api/me')).data;
  const meKB = (await KB.get('/api/me')).data;
  const kaId = meKA.citizen.id; const kbId = meKB.citizen.id;
  const kaUserId = meKA.user.id;
  check('Skor awal 100 + tier Baik + tanpa batasan', meKA.citizen.credit_score === 100 && meKA.credit?.tier === 'baik' && meKA.credit?.restrictions.length === 0, `skor=${meKA.citizen.credit_score} tier=${meKA.credit?.tier}`);
  check('Profil publik menampilkan skor kredit 100', (await KB.get('/api/profile/kredit_a')).data.profile.credit_score === 100);
  // (a) Laporan: KA kirim pesan, KB laporkan; tolak lapor diri + lapor admin.
  r = await KA.post('/api/chat/global', { content: 'Pesan kasar dari KA untuk tes kredit' });
  check('KA mengirim pesan global', r.status === 200 && !!r.data.messageId, `status=${r.status} ${r.data.error || ''}`);
  const kaMsgId = r.data.messageId;
  r = await KB.post('/api/chat/report', { message_id: kaMsgId, reason: 'Pelecehan', details: 'tes kredit' });
  check('KB melaporkan pesan KA', r.status === 200 && r.data.ok);
  dbK.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run(kbId);
  r = await KB.post('/api/chat/global', { content: 'Pesan KB sendiri' });
  check('KB mengirim pesan sendiri', r.status === 200 && !!r.data.messageId);
  r = await KB.post('/api/chat/report', { message_id: r.data.messageId, reason: 'Spam' });
  check('Laporan terhadap pesan sendiri ditolak (400)', r.status === 400, `status=${r.status}`);
  dbK.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run((await ADM.get('/api/me')).data.citizen.id);
  r = await ADM.post('/api/chat/global', { content: 'Pesan admin darurat' });
  check('Admin mengirim pesan global', r.status === 200 && !!r.data.messageId);
  r = await KB.post('/api/chat/report', { message_id: r.data.messageId, reason: 'Spam' });
  check('Laporan terhadap admin ditolak (400)', r.status === 400, `status=${r.status}`);
  // (b) Putusan admin: tanpa verdict 400; proven −10; tidak bisa diputus 2×.
  r = await ADM.get('/api/admin/reports');
  const repK = (r.data.reports || []).find((x) => x.message_id === kaMsgId && x.status === 'open');
  check('Admin melihat laporan KB atas KA (skor penulis 100)', !!repK && repK.author_credit_score === 100, `skor=${repK?.author_credit_score}`);
  r = await ADM.post(`/api/admin/reports/${repK.id}/review`, {});
  check('Putusan tanpa verdict ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/reports/${repK.id}/review`, { verdict: 'proven' });
  check("Putusan TERBUKTI: skor penulis 100 → 90", r.status === 200 && r.data.newScore === 90 && r.data.banned === false, JSON.stringify(r.data));
  r = await ADM.post(`/api/admin/reports/${repK.id}/review`, { verdict: 'proven' });
  check('Laporan yang sama tidak bisa diputus 2× (400)', r.status === 400, `status=${r.status}`);
  r = await KA.get('/api/me');
  check('KA: skor kini 90 setelah laporan terbukti', r.data.citizen.credit_score === 90, `skor=${r.data.citizen.credit_score}`);
  r = await KA.get('/api/notifications');
  check('KA: notifikasi Skor kredit berkurang', (r.data.notifications || []).some((n) => n.title === 'Skor kredit berkurang'));
  // (c) Pulih +1/hari (malas): jam dimundurkan 2 hari → 90 + 2 = 92.
  dbK.prepare('UPDATE citizens SET credit_updated_at = ? WHERE id = ?').run(Date.now() - 2 * 24 * 60 * 60 * 1000, kaId);
  r = await KA.get('/api/me');
  check('Pulih +1/hari: 90 → 92 setelah 2 hari', r.data.citizen.credit_score === 92, `skor=${r.data.citizen.credit_score}`);
  const setScoreK = (score) => dbK.prepare('UPDATE citizens SET credit_score = ?, credit_updated_at = ? WHERE id = ?').run(score, Date.now(), kaId);
  // (d) Batasan tier — 75: pers dibatasi; 55: partai; 35: pasar; 15: chat/DM.
  setScoreK(75);
  r = await KA.post('/api/press/newspaper', {});
  check('Skor 75: buat koran ditolak (403)', r.status === 403, `status=${r.status}`);
  r = await KA.post('/api/press/articles', {});
  check('Skor 75: terbitkan artikel ditolak (403)', r.status === 403, `status=${r.status}`);
  setScoreK(55);
  r = await KA.post('/api/parties', {});
  check('Skor 55: dirikan partai ditolak (403)', r.status === 403, `status=${r.status}`);
  r = await KA.post('/api/elections/999999/nominate', {});
  check('Skor 55: mencalonkan ditolak (403)', r.status === 403, `status=${r.status}`);
  setScoreK(35);
  r = await KA.post('/api/market/buy', {});
  check('Skor 35: beli di pasar ditolak (403)', r.status === 403, `status=${r.status}`);
  r = await KA.post('/api/market/sell', {});
  check('Skor 35: jual di pasar ditolak (403)', r.status === 403, `status=${r.status}`);
  // Pesan kedua dikirim SELAGI skor masih 35 (≥20, masih boleh chat) —
  // laporannya dipakai untuk menguji ban di skor 10 nanti.
  dbK.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run(kaId);
  r = await KA.post('/api/chat/global', { content: 'Pesan kedua KA untuk tes ban' });
  check('KA mengirim pesan kedua (skor 35, masih boleh chat)', r.status === 200 && !!r.data.messageId, `status=${r.status} ${r.data.error || ''}`);
  const kaMsgId2 = r.data.messageId;
  r = await KB.post('/api/chat/report', { message_id: kaMsgId2, reason: 'Ujaran kebencian' });
  check('KB melaporkan pesan kedua KA', r.status === 200 && r.data.ok);
  setScoreK(15);
  r = await KA.post('/api/chat/global', { content: 'tes skor 15' });
  check('Skor 15: kirim chat ditolak (403)', r.status === 403, `status=${r.status}`);
  r = await KA.post('/api/dms/' + kbId, { content: 'tes dm skor 15' });
  check('Skor 15: kirim DM ditolak (403)', r.status === 403, `status=${r.status}`);
  // (e) Skor 0 = ban otomatis; unban pulihkan ke 50.
  setScoreK(10);
  r = await ADM.get('/api/admin/reports');
  const repK2 = (r.data.reports || []).find((x) => x.status === 'open' && x.author_id === kaId);
  check('Laporan kedua masih open', !!repK2, `id=${repK2?.id}`);
  r = await ADM.post(`/api/admin/reports/${repK2.id}/review`, { verdict: 'proven' });
  check('Putusan TERBUKTI kedua: skor 10 → 0 + akun dibanned', r.status === 200 && r.data.newScore === 0 && r.data.banned === true, JSON.stringify(r.data));
  r = await KA.post('/api/auth/login', { email: 'kredit_a@test.local', password: 'rahasia123' });
  check('Login KA yang dibanned: banned=true (bisa buka layar banned + banding)', r.status === 200 && r.data.banned === true, `banned=${r.data.banned}`);
  r = await KA.get('/api/me');
  check('KA yang dibanned: /api/me tetap 200 (layar banned butuh status) + is_banned', r.status === 200 && r.data.user.is_banned === true, `status=${r.status} banned=${r.data.user.is_banned}`);
  r = await KA.post('/api/chat/global', { content: 'tes saat banned' });
  check('KA yang dibanned: API game diblokir (chat 403)', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/unban', { user_id: kaUserId });
  check('Admin unban KA', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await KA.get('/api/me');
  check('Setelah unban: skor dipulihkan ke 50', r.data.citizen.credit_score === 50, `skor=${r.data.citizen.credit_score}`);
  dbK.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run(kaId);
  r = await KA.post('/api/chat/global', { content: 'Aku kembali setelah unban' });
  check('KA bisa chat lagi setelah unban (skor 50 ≥ 20)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // (f) Putusan TIDAK TERBUKTI: skor tidak berubah.
  r = await KB.post('/api/chat/report', { message_id: r.data.messageId, reason: 'Spam' });
  check('KB melaporkan pesan ketiga KA', r.status === 200 && r.data.ok);
  r = await ADM.get('/api/admin/reports');
  const repK3 = (r.data.reports || []).find((x) => x.status === 'open' && x.author_id === kaId);
  r = await ADM.post(`/api/admin/reports/${repK3.id}/review`, { verdict: 'not_proven' });
  check('Putusan TIDAK TERBUKTI: newScore null, tanpa ban', r.status === 200 && r.data.newScore === null && r.data.banned === false, JSON.stringify(r.data));
  r = await KA.get('/api/me');
  check('Skor tetap 50 setelah putusan tidak terbukti', r.data.citizen.credit_score === 50, `skor=${r.data.citizen.credit_score}`);
  // (g) Riwayat skor + daftar pemain admin.
  r = await ADM.get('/api/admin/credit-history/' + kaUserId);
  check('Riwayat skor: 2 pengurangan + 1 pemulihan unban', (r.data.history || []).length === 3
    && r.data.history.some((h) => h.delta === -10 && h.score_after === 90)
    && r.data.history.some((h) => h.delta === -10 && h.score_after === 0)
    && r.data.history.some((h) => h.delta === 50 && h.score_after === 50),
    JSON.stringify((r.data.history || []).map((h) => `${h.delta}→${h.score_after}`)));
  r = await ADM.get('/api/admin/players?q=kredit_a');
  check('Daftar pemain admin menampilkan skor kredit 50', (r.data.players || [])[0]?.credit_score === 50, `skor=${(r.data.players || [])[0]?.credit_score}`);
  console.log('\n[22n] Fitur tiket v3.1.0 — ubah penawaran, XP proporsional/ratusan, jam ganda, konvoi bahan, minuman energi, blokir');
  const dbN = new DatabaseSync(DB_PATH);
  const T1 = new Client(); const T2 = new Client(); const T3 = new Client(); const T4 = new Client(); const T5 = new Client();
  T1.extraHeaders = { 'X-Forwarded-For': '127.0.0.21' };
  T2.extraHeaders = { 'X-Forwarded-For': '127.0.0.22' };
  T3.extraHeaders = { 'X-Forwarded-For': '127.0.0.23' };
  T4.extraHeaders = { 'X-Forwarded-For': '127.0.0.24' };
  T5.extraHeaders = { 'X-Forwarded-For': '127.0.0.25' };
  r = await T1.post('/api/auth/register', { email: 'tiket1@test.local', password: 'rahasia123', username: 'tiket_satu' });
  check('Tiket: T1 mendaftar', r.status === 200 && r.data.ok);
  r = await T2.post('/api/auth/register', { email: 'tiket2@test.local', password: 'rahasia123', username: 'tiket_dua' });
  check('Tiket: T2 mendaftar', r.status === 200 && r.data.ok);
  r = await T3.post('/api/auth/register', { email: 'tiket3@test.local', password: 'rahasia123', username: 'tiket_tiga' });
  check('Tiket: T3 mendaftar', r.status === 200 && r.data.ok);
  r = await T4.post('/api/auth/register', { email: 'tiket4@test.local', password: 'rahasia123', username: 'tiket_empat' });
  check('Tiket: T4 mendaftar', r.status === 200 && r.data.ok);
  r = await T5.post('/api/auth/register', { email: 'tiket5@test.local', password: 'rahasia123', username: 'tiket_lima' });
  check('Tiket: T5 mendaftar', r.status === 200 && r.data.ok);
  const meT1 = (await T1.get('/api/me')).data;
  const meT2 = (await T2.get('/api/me')).data;
  const meT3 = (await T3.get('/api/me')).data;
  const meT4 = (await T4.get('/api/me')).data;
  const comIdN = (name) => dbN.prepare('SELECT id FROM commodities WHERE name = ?').get(name)?.id;
  const besiN = comIdN('Besi Mentah');
  const gandumN = comIdN('Gandum Mentah');
  const invQtyN = (citizenId, commodityId) => dbN.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(citizenId, commodityId)?.qty || 0;

  // --- (a) #23 Ubah penawaran pasar.
  dbN.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?)').run(meT1.citizen.id, besiN, 20);
  r = await T1.post('/api/market/sell', { scope: 'local', commodity_id: besiN, tier: 1, qty: 10, price: await localPrice(T1, 9) });
  check('T1 pasang penawaran jual 10× Besi @9', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await T1.get('/api/market?scope=local');
  const offerN = (r.data.mine || []).find((o) => o.commodity_id === besiN);
  check('Penawaran T1 tampil di Penawaranku', !!offerN, JSON.stringify((r.data.mine || []).map((o) => o.id)));
  r = await T1.patch('/api/market/offers/' + offerN.id, { qty: 15 });
  check('Ubah penawaran: jumlah 10 → 15 (tambah 5 dari inventaris)', r.status === 200 && r.data.offer.qty === 15, `status=${r.status} qty=${r.data.offer?.qty} ${r.data.error || ''}`);
  check('Inventaris Besi berkurang 20 → 5', invQtyN(meT1.citizen.id, besiN) === 5, `besi=${invQtyN(meT1.citizen.id, besiN)}`);
  r = await T1.patch('/api/market/offers/' + offerN.id, { qty: 8 });
  check('Ubah penawaran di bawah min 10 ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await T1.patch('/api/market/offers/' + offerN.id, { qty: 12 });
  check('Ubah penawaran: jumlah 15 → 12 (3 kembali ke inventaris)', r.status === 200 && r.data.offer.qty === 12, `qty=${r.data.offer?.qty}`);
  check('Inventaris Besi kembali 5 → 8', invQtyN(meT1.citizen.id, besiN) === 8, `besi=${invQtyN(meT1.citizen.id, besiN)}`);
  r = await T1.patch('/api/market/offers/' + offerN.id, { price: await localPrice(T1, 10) });
  check('Ubah harga penawaran 9 → 10', r.status === 200 && eq(r.data.offer.price, 10), `price=${r.data.offer?.price}`);
  r = await T2.patch('/api/market/offers/' + offerN.id, { qty: 11 });
  check('Ubah penawaran orang lain ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await T1.patch('/api/market/offers/999999', { qty: 11 });
  check('Ubah penawaran yang tidak ada ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await T2.post('/api/market/buy-order', { scope: 'local', commodity_id: besiN, tier: 1, qty: 10, price: await localPrice(T2, 9) });
  check('T2 pasang order beli 10× Besi @9 (tanpa escrow v2.3.0)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await T2.get('/api/market?scope=local');
  const orderN = (r.data.myBuyOrders || []).find((o) => o.commodity_id === besiN);
  check('Order beli T2 tampil di Order Beliku', !!orderN);
  r = await T2.patch('/api/market/buy-orders/' + orderN.id, { qty: 20, price: await localPrice(T2, 10) });
  check('Ubah order beli: 10 → 20 @10', r.status === 200 && r.data.order.qty === 20 && eq(r.data.order.price, 10), `qty=${r.data.order?.qty} price=${r.data.order?.price}`);
  r = await T2.patch('/api/market/buy-orders/' + orderN.id, { qty: 5 });
  check('Ubah order beli di bawah min 10 ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await T1.patch('/api/market/buy-orders/' + orderN.id, { qty: 12 });
  check('Ubah order beli orang lain ditolak (404)', r.status === 404, `status=${r.status}`);

  // --- (b) #22 Threshold XP ratusan + XP shift proporsional.
  check('Threshold baru: Level 1 butuh 100 XP (dulu 5)', meT3.citizen.level === 1 && meT3.citizen.xp === 0 && meT3.xpNext === 100, `level=${meT3.citizen.level} xp=${meT3.citizen.xp} xpNext=${meT3.xpNext}`);
  r = await T3.post('/api/claim');
  check('T3 klaim: +80 XP (level 1–9 ×2)', r.status === 200 && r.data.reward.xp === 80);
  r = await T3.post('/api/train', { attr: 'str' });
  check('T3 latih: +40 XP (level 1–9 ×2)', r.status === 200);
  r = await T3.get('/api/me');
  check('120 XP → Level 2 (klaim 80 + latih 40; XP 20 di level 2)', r.data.citizen.level === 2 && r.data.citizen.xp === 20 && r.data.xpNext === 200, `level=${r.data.citizen.level} xp=${r.data.citizen.xp}`);
  const jobsT3 = (await T3.get('/api/jobs')).data.jobs;
  const jobT3 = jobsT3.find((x) => x.is_admin === 1 && x.region_id === meT3.citizen.region_id);
  check('Ada lowongan ADMIN di wilayah T3', !!jobT3);
  r = await T3.post('/api/jobs/apply', { job_id: jobT3.id });
  check('T3 melamar ADMIN', r.status === 200 && r.data.ok);
  dbN.prepare('UPDATE citizens SET energy = 50 WHERE id = ?').run(meT3.citizen.id);
  const wibHour = (new Date().getUTCHours() + 7) % 24;
  // Jam ganda = 16:00–20:00 WIB (isDoubleXpHour, src/game.js) — BUKAN
  // 00:00 seperti asumsi lama di tes ini (jendela lama sudah ditutup;
  // lihat ticket-dom.js). CI yang jalan 16:00–20:00 WIB gagal di sini
  // bila ekspektasinya memakai jam 0 (bug #102 PR #34, 4 Des 2026).
  const expectDouble = wibHour >= 16 && wibHour < 20;
  // Tahap 6: minggu Festival Rakyat memberi XP shift +50%.
  const festN = meT3.worldEvent?.key === 'festival' ? 1.5 : 1;
  const expectShiftXp = Math.round((expectDouble ? 40 : 20) * festN);
  r = await T3.post('/api/jobs/shift');
  check(`Shift 50 energi: xpGained ${expectShiftXp} (proporsional, level 1–9 ×2, ${expectDouble ? 'jam ganda ×2' : 'di luar jam ganda'}${festN > 1 ? ' + festival ×1,5' : ''})`, r.status === 200 && r.data.xpGained === expectShiftXp, `xpGained=${r.data.xpGained} doubleXp=${r.data.doubleXp} festivalXp=${r.data.festivalXp} jamWIB=${wibHour}`);
  check('Flag doubleXp shift cocok dengan jam WIB sekarang', r.data.doubleXp === expectDouble, `doubleXp=${r.data.doubleXp} jamWIB=${wibHour}`);
  r = await T3.get('/api/me');
  check(`XP T3: 20 (level 2) + shift = ${20 + expectShiftXp}`, r.data.citizen.xp === 20 + expectShiftXp, `xp=${r.data.citizen.xp}`);

  // --- (c) #20 Konvoi dibayar bahan, bukan emas.
  r = await T4.get('/api/convoy');
  const healthB = (r.data.buildings || []).find((b) => b.type === 'health');
  check('Resep RS Lapangan: 20 Gandum + 30 Besi (ditampilkan di API)', !!healthB && healthB.cost.length === 2
    && healthB.cost.some((c) => c.name === 'Gandum Mentah' && c.qty === 20)
    && healthB.cost.some((c) => c.name === 'Besi Mentah' && c.qty === 30),
    JSON.stringify(healthB?.cost));
  check('Resep menampilkan jumlah yang dimiliki (0/20, 0/30)', !!healthB && healthB.cost.every((c) => c.owned === 0));
  r = await T4.post('/api/convoy/build', { building: 'health' });
  check('Bangun konvoi tanpa bahan ditolak 400 + pesan jelas', r.status === 400 && /Bahan tidak cukup/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  dbN.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?)').run(meT4.citizen.id, gandumN, 20);
  dbN.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?)').run(meT4.citizen.id, besiN, 30);
  r = await T4.post('/api/convoy/build', { building: 'health' });
  check('Bangun RS Lapangan dengan bahan cukup berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await T4.get('/api/me');
  check('Emas T4 tetap 50 (konvoi tidak lagi pakai emas)', r.data.citizen.gold === 50, `emas=${r.data.citizen.gold}`);
  check('Bahan terpotong habis: Gandum 0, Besi 0', invQtyN(meT4.citizen.id, gandumN) === 0 && invQtyN(meT4.citizen.id, besiN) === 0,
    `gandum=${invQtyN(meT4.citizen.id, gandumN)} besi=${invQtyN(meT4.citizen.id, besiN)}`);
  r = await T4.get('/api/convoy');
  check('Konvoi RS Lapangan terdaftar di /api/convoy', (r.data.convoys || []).some((c) => c.building === 'health'));
  r = await T4.post('/api/convoy/build', { building: 'health' });
  check('Bangun jenis yang sama 2× ditolak (400)', r.status === 400, `status=${r.status}`);

  // --- (d) #17 Minuman Energi: beli 0,10 emas, minum +1, cap energi.
  r = await T4.post('/api/shop/energy-drink', { qty: 0 });
  check('Beli 0 kaleng ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await T4.post('/api/shop/energy-drink', { qty: -5 });
  check('Beli -5 kaleng ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await T4.post('/api/shop/energy-drink', { qty: 101 });
  check('Beli 101 kaleng: tanpa batas maksimal, bayar 10,1 emas', r.status === 200 && r.data.qty === 101 && eq(r.data.cost, 10.1), `status=${r.status} cost=${r.data.cost} ${r.data.error || ''}`);
  r = await T4.post('/api/shop/energy-drink', { qty: 10 });
  check('Beli 10 kaleng: bayar 1 emas (10 × 0,10)', r.status === 200 && r.data.qty === 10 && eq(r.data.cost, 1), `cost=${r.data.cost} ${r.data.error || ''}`);
  r = await T4.get('/api/me');
  check('Emas T4 50 → 38,9 setelah beli minuman', eq(r.data.citizen.gold, 38.9), `emas=${r.data.citizen.gold}`);
  r = await T4.get('/api/inventory');
  const drinkItem = (r.data.items || []).find((i) => i.name === 'Minuman Energi');
  check('Inventaris lengkap: 111× Minuman Energi tercatat', !!drinkItem && drinkItem.qty === 111, `qty=${drinkItem?.qty}`);
  check('Inventaris lengkap: barang awal (Makanan, Senjata, Tiket) tetap ada', ['Makanan', 'Senjata', 'Tiket'].every((n) => (r.data.items || []).some((i) => i.name === n)));
  // Cap energi T4 = 110 (100 + 10 RS Lapangan yang baru dibangun) — bukan
  // 100. Set energy_updated_at = sekarang supaya regen malas tidak
  // menambah energi sebelum request minum.
  dbN.prepare('UPDATE citizens SET energy = 109, energy_updated_at = ? WHERE id = ?').run(Date.now(), meT4.citizen.id);
  r = await T4.post('/api/inventory/drink', { qty: 5 });
  check('Minum 5 kaleng di energi 109: hanya +1 (cap 110), sisa 110 kaleng', r.status === 200 && r.data.gained === 1 && r.data.energy === 110 && r.data.remaining === 110,
    `gained=${r.data.gained} energy=${r.data.energy} remaining=${r.data.remaining}`);
  r = await T4.post('/api/inventory/drink', { qty: 1 });
  check('Minum saat energi penuh ditolak (400)', r.status === 400, `status=${r.status}`);
  // Jeda minum 2 menit (v7.0.84): habis minum, minum lagi langsung ditolak
  // walau energi sudah di bawah cap; setelah last_drink_at dimundurkan
  // 3 menit, minum berhasil lagi.
  dbN.prepare('UPDATE citizens SET energy = 50, energy_updated_at = ? WHERE id = ?').run(Date.now(), meT4.citizen.id);
  r = await T4.post('/api/inventory/drink', { qty: 1 });
  check('Minum lagi langsung setelah minum ditolak cooldown 2 menit (400)', r.status === 400 && /cooldown/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  dbN.prepare('UPDATE citizens SET last_drink_at = ? WHERE id = ?').run(Date.now() - 3 * 60 * 1000, meT4.citizen.id);
  r = await T4.post('/api/inventory/drink', { qty: 1 });
  check('Minum setelah jeda 3 menit berhasil (+1, energi 51)', r.status === 200 && r.data.gained === 1 && r.data.energy === 51, `status=${r.status} gained=${r.data.gained} energy=${r.data.energy} ${r.data.error || ''}`);
  dbN.prepare('UPDATE citizens SET energy = 50, energy_updated_at = ? WHERE id = ?').run(Date.now(), (await T5.get('/api/me')).data.citizen.id);
  r = await T5.post('/api/inventory/drink', { qty: 1 });
  check('Minum tanpa kaleng ditolak (400)', r.status === 400 && /Tidak ada Minuman Energi/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // Tanpa batas maksimal: 1000 kaleng sekaligus (permintaan Vincent).
  dbN.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(meT4.citizen.id);
  r = await T4.post('/api/shop/energy-drink', { qty: 1000 });
  check('Beli 1000 kaleng sekaligus: tanpa batas maksimal, bayar 100 emas', r.status === 200 && r.data.qty === 1000 && eq(r.data.cost, 100), `status=${r.status} cost=${r.data.cost} ${r.data.error || ''}`);
  r = await T4.post('/api/shop/energy-drink', { qty: 10000 });
  check('Beli 10000 kaleng dengan emas 900 ditolak (400, saldo tidak cukup)', r.status === 400, `status=${r.status}`);
  // Beli tanpa batas (perintah pemilik 3 Des 20:35 WIB, gabung jeda minum):
  // dengan emas cukup, 10000 kaleng sekaligus HARUS berhasil — tidak ada
  // batas maksimal pembelian, yang membatasi hanya saldo emas.
  dbN.prepare('UPDATE citizens SET gold = 2000 WHERE id = ?').run(meT4.citizen.id);
  r = await T4.post('/api/shop/energy-drink', { qty: 10000 });
  check('Beli 10000 kaleng dengan emas cukup berhasil (tanpa batas maksimal)', r.status === 200 && r.data.qty === 10000 && eq(r.data.cost, 1000), `status=${r.status} qty=${r.data.qty} cost=${r.data.cost} ${r.data.error || ''}`);

  // --- (e) #14 Daftar blokir + buka blokir.
  r = await T1.post('/api/chat/block', { citizen_id: meT2.citizen.id });
  check('T1 memblokir T2', r.status === 200 && r.data.ok);
  r = await T1.post('/api/chat/block', { citizen_id: meT2.citizen.id });
  check('Blokir 2× tetap 200 (idempotent)', r.status === 200);
  r = await T1.post('/api/chat/block', { citizen_id: meT1.citizen.id });
  check('Blokir diri sendiri ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await T1.get('/api/chat/blocked');
  check('Daftar blokir T1 berisi T2 (nama + id)', (r.data.blocked || []).some((b) => b.citizen_id === meT2.citizen.id && b.username === 'tiket_dua'),
    JSON.stringify(r.data.blocked));
  r = await T1.post('/api/chat/unblock', { citizen_id: meT2.citizen.id });
  check('T1 membuka blokir T2', r.status === 200 && r.data.ok);
  r = await T1.get('/api/chat/blocked');
  check('Daftar blokir kosong setelah buka blokir', (r.data.blocked || []).length === 0, `n=${(r.data.blocked || []).length}`);
  console.log('\n[22o] Tahap 6 v4.0.0 — militer, kepemilikan wilayah, rantai produksi, reputasi, demografi, event dunia');
  const dbS6 = new DatabaseSync(DB_PATH);
  const M1 = new Client(); const M2 = new Client(); const M3 = new Client(); const M4 = new Client();
  const M5 = new Client(); const M6 = new Client(); const M7 = new Client(); const M8 = new Client();
  M1.extraHeaders = { 'X-Forwarded-For': '127.0.0.31' };
  M2.extraHeaders = { 'X-Forwarded-For': '127.0.0.32' };
  M3.extraHeaders = { 'X-Forwarded-For': '127.0.0.33' };
  M4.extraHeaders = { 'X-Forwarded-For': '127.0.0.34' };
  M5.extraHeaders = { 'X-Forwarded-For': '127.0.0.35' };
  M6.extraHeaders = { 'X-Forwarded-For': '127.0.0.36' };
  M7.extraHeaders = { 'X-Forwarded-For': '127.0.0.37' };
  M8.extraHeaders = { 'X-Forwarded-For': '127.0.0.38' };
  for (const [i, C] of [[1, M1], [2, M2], [3, M3], [4, M4], [5, M5], [6, M6], [7, M7], [8, M8]]) {
    r = await C.post('/api/auth/register', { email: `tahap6m${i}@test.local`, password: 'rahasia123', username: `tahap6_m${i}` });
    check(`Tahap 6: M${i} mendaftar`, r.status === 200 && r.data.ok, `status=${r.status}`);
  }
  const meM1 = (await M1.get('/api/me')).data;
  const meM2 = (await M2.get('/api/me')).data;
  const meM3o = (await M3.get('/api/me')).data;
  const meM4 = (await M4.get('/api/me')).data;
  const meM5 = (await M5.get('/api/me')).data;
  const meM6 = (await M6.get('/api/me')).data;
  const meM7 = (await M7.get('/api/me')).data;
  const meM8 = (await M8.get('/api/me')).data;
  const m1Id = meM1.citizen.id; const m2Id = meM2.citizen.id; const m3Id = meM3o.citizen.id; const m4Id = meM4.citizen.id;
  const m5Id = meM5.citizen.id; const m6Id = meM6.citizen.id; const m7Id = meM7.citizen.id; const m8Id = meM8.citizen.id;
  const comIdO = (name) => dbS6.prepare('SELECT id FROM commodities WHERE name = ?').get(name)?.id;
  const senjataO = comIdO('Senjata'); const droneO = comIdO('Drone'); const bahanO = comIdO('Bahan Bangunan');
  const besiO = comIdO('Besi Mentah'); const gandumO = comIdO('Gandum Mentah'); const minyakO = comIdO('Minyak Mentah');
  const invQtyO = (citizenId, commodityId) => dbS6.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(citizenId, commodityId)?.qty || 0;
  const setInvO = (citizenId, commodityId, qty) => dbS6.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(citizenId, commodityId, qty, qty);
  // v4.6.0: baca isi stok bahan perusahaan (company_stock).
  const stockQtyO = (companyId, commodityId) => dbS6.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ?').get(companyId, commodityId)?.qty || 0;
  const setEnergyO = (citizenId, energy) => dbS6.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, Date.now(), citizenId);
  const setDayO = (day) => dbS6.prepare('UPDATE world SET day = ? WHERE id = 1').run(day);
  const unitsO = (citizenId) => dbS6.prepare('SELECT unit_type, qty FROM military_units WHERE citizen_id = ?').all(citizenId);
  const regionA = meM5.citizen.region_id;
  // Wilayah B harus berbeda dari A (registrasi acak bisa sama).
  const regionB = regionA === meM6.citizen.region_id ? (regionA % 17) + 1 : meM6.citizen.region_id;
  dbS6.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(regionB, regionB, m6Id);
  // Wilayah aman untuk M1: dibebaskan PAKSA via DB (seksi lama memaksa
  // semua 17 wilayah ke negara 1 lewat DB langsung, jadi tidak ada wilayah
  // yang benar-benar bebas) — supaya serangan (b)/(f) tidak kena bonus
  // lingkungan (mobilisasi, anggaran perang, ideologi) dari negara itu.
  const safeRegionO = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].find((x) => x !== regionA && x !== regionB);
  dbS6.prepare("UPDATE regions SET country_id = NULL, controller = 'bebas', controller_id = NULL WHERE id = ?").run(safeRegionO);
  dbS6.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(safeRegionO, safeRegionO, m1Id);
  // v7.0.48: saldo M1 disetel eksplisit 1000 USD dalam lokal @ kurs
  // safeRegionO — saldo awal registrasi (500 USD) dalam lokal bergantung
  // pada kurs acak wilayah registrasi (3,05 jt @ kurs 3 s.d. 45,75 jt @
  // kurs 0,2) dan tidak pasti cukup untuk total biaya rekrut (~380 USD).
  const rateSafeO0 = dbS6.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(safeRegionO).exchange_rate;
  dbS6.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(round2(1000 * 18300 / rateSafeO0), m1Id);

  // --- (a) Militer: rekrut / bubarkan / batas / biaya.
  setInvO(m1Id, senjataO, 100); setInvO(m1Id, droneO, 50); setInvO(m1Id, bahanO, 50);
  r = await M1.get('/api/military');
  check('GET /api/military: awal kosong, cap 60 (Lv 1 = 50+10), 4 jenis unit', r.status === 200 && r.data.power === 0 && r.data.mult === 1 && r.data.cap === 60 && Object.keys(r.data.defs || {}).length === 4, JSON.stringify({ power: r.data.power, cap: r.data.cap }));
  r = await M1.get('/api/me');
  check('GET /api/me: military.cap = 50+10×level (kartu dashboard tidak lagi undefined)', r.status === 200 && r.data.military && r.data.military.cap === 50 + 10 * r.data.citizen.level, JSON.stringify({ cap: r.data.military?.cap, level: r.data.citizen?.level }));
  r = await M1.post('/api/military/recruit', { type: 'kavaleri', qty: 1 });
  check('Rekrut jenis tak dikenal ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 0 });
  check('Rekrut 0 unit ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 51 });
  check('Rekrut 51 unit ditolak (400, maks 50)', r.status === 400, `status=${r.status}`);
  // v7.0.48: rekrut dibayar dalam unit lokal di kurs wilayah domisili
  // (safeRegionO) — baca kurs + saldo sebelum rekrut, bandingkan delta.
  const rateSafeO = dbS6.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(safeRegionO).exchange_rate;
  const usdM1BeforeRecruit = (await M1.get('/api/me')).data.citizen.usd;
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 10 });
  check('Rekrut 10 Infanteri: kekuatan 20, pengali 1,10, perawatan 10', r.status === 200 && r.data.power === 20 && r.data.mult === 1.1 && r.data.upkeep === 10 && r.data.count === 10, JSON.stringify({ power: r.data.power, mult: r.data.mult }));
  check('Rekrut 10 Infanteri: 10 Senjata + 50 USD terpotong (dalam lokal @ kurs domisili)', invQtyO(m1Id, senjataO) === 90 && eq((await M1.get('/api/me')).data.citizen.usd, usdM1BeforeRecruit - round2(50 * 18300 / rateSafeO)), `senjata=${invQtyO(m1Id, senjataO)} kurs=${rateSafeO}`);
  r = await M1.post('/api/military/recruit', { type: 'drone', qty: 10 });
  check('Rekrut 10 Drone: kekuatan 70, pengali 1,35, perawatan 30', r.status === 200 && r.data.power === 70 && r.data.mult === 1.35 && r.data.upkeep === 30, JSON.stringify({ power: r.data.power, mult: r.data.mult }));
  r = await M1.post('/api/military/recruit', { type: 'heavy', qty: 2 });
  check('Rekrut 2 Kendaraan Berat: kekuatan 94, pengali 1,47', r.status === 200 && r.data.power === 94 && r.data.mult === 1.47, JSON.stringify({ power: r.data.power, mult: r.data.mult }));
  check('Rekrut Kendaraan Berat: 4 Bahan Bangunan + 40 USD terpotong', invQtyO(m1Id, bahanO) === 46, `bahan=${invQtyO(m1Id, bahanO)}`);
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 50 });
  check('Rekrut melewati batas 60 unit ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 38 });
  check('Rekrut sampai batas persis 60 unit berhasil, pengali mentok 1,5', r.status === 200 && r.data.count === 60 && r.data.mult === 1.5, JSON.stringify({ count: r.data.count, mult: r.data.mult }));
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 1 });
  check('Rekrut di atas batas ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await M1.post('/api/military/disband', { type: 'drone', qty: 3 });
  check('Bubarkan 3 Drone: kekuatan 155, tetap ×1,5', r.status === 200 && r.data.power === 155 && r.data.mult === 1.5 && r.data.count === 57, JSON.stringify({ power: r.data.power, count: r.data.count }));
  r = await M1.post('/api/military/disband', { type: 'drone', qty: 99 });
  check('Bubarkan melebihi yang dimiliki ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await M1.post('/api/military/disband', { type: 'infantry', qty: 48 });
  check('Bubarkan 48 Infanteri: kekuatan 59, pengali 1,30', r.status === 200 && r.data.power === 59 && r.data.mult === 1.3, JSON.stringify({ power: r.data.power, mult: r.data.mult }));
  r = await M1.post('/api/military/disband', { type: 'drone', qty: 7 });
  r = await M1.post('/api/military/disband', { type: 'heavy', qty: 2 });
  check('Bubarkan semua: kekuatan 0, pengali 1', r.status === 200 && r.data.power === 0 && r.data.mult === 1 && r.data.count === 0, JSON.stringify(r.data));

  // --- (b) Serangan perang memakai pengali militer.

  setDayO(1); // minggu Panen Raya — bukan Darurat Militer, supaya pengali murni dari unit
  const warO = dbS6.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,0,0,'active','',?,?)")
    .run('Perang Tahap 6', safeRegionO, 'Pemberontak Tahap 6', 'Pembela Tahap 6', Date.now() + 7 * 86400000, Date.now());
  const warOId = Number(warO.lastInsertRowid);
  setInvO(m1Id, senjataO, 10); setEnergyO(m1Id, 100);
  r = await M1.post(`/api/wars/${warOId}/attack`, { side: 'defender', ammo: 'Senjata' });
  check('Serang tanpa unit: kerusakan dasar 20 × 1,15 (wilayah asal) = 23, tanpa bonus pasukan', r.status === 200 && r.data.damage === 23 && !(r.data.bonuses || []).some((b) => b.startsWith('Pasukan')), `damage=${r.data.damage} bonuses=${JSON.stringify(r.data.bonuses)}`);
  setInvO(m1Id, senjataO, 10); // serangan di atas memakai 1 Senjata — isi lagi 10 untuk rekrut
  r = await M1.post('/api/military/recruit', { type: 'infantry', qty: 10 });
  check('Rekrut 10 Infanteri lagi untuk perang', r.status === 200 && r.data.power === 20);
  setEnergyO(m1Id, 100); setInvO(m1Id, senjataO, 5); // amunisi untuk serangan
  r = await M1.post(`/api/wars/${warOId}/attack`, { side: 'defender', ammo: 'Senjata' });
  check('Serang dengan 10 Infanteri: kerusakan 23 → 25 (×1,10) + label Pasukan', r.status === 200 && r.data.damage === 25 && (r.data.bonuses || []).includes('Pasukan +10%'), `damage=${r.data.damage} bonuses=${JSON.stringify(r.data.bonuses)}`);
  r = await M1.get('/api/wars/' + warOId);
  check('Detail perang: militaryPower 20, militaryMult 1,1', r.data.militaryPower === 20 && r.data.militaryMult === 1.1, JSON.stringify({ p: r.data.militaryPower, m: r.data.militaryMult }));
  await M1.post('/api/military/disband', { type: 'infantry', qty: 10 });

  // --- (c) SATU tick: penutupan perang (kepemilikan) + perawatan + produksi.
  // M2: 5 Infanteri + 5 Drone (perawatan 15 USD/hari) tapi saldo hanya
  // 8 USD — Drone (termahal) desersi, Infanteri bertahan. v7.0.48: saldo
  // dalam unit lokal; tick menghitung ulang kurs SEBELUM perawatan, jadi
  // saldo 8 USD yang disetel di kurs PRA-tick bisa melebihi total
  // perawatan bila kurs naik ≥87,5% (terjadi di CI run #46580776316:
  // tidak ada desersi sama sekali). Karena itu DUA tick: tick 1 menutup
  // perang + produksi (M2 bayar perawatan dari saldo registrasi yang
  // besar, tanpa desersi) → baca kurs PASCA-tick 1 → setel saldo 8 USD
  // di kurs itu → tick 2 menjalankan perawatan yang mendesersikan Drone.
  // Perawatan tick 1 dibuktikan selesai lewat saldo M2 yang berkurang
  // (langkah 9, setelah hari naik di langkah 8) sebelum saldo disetel.
  setInvO(m2Id, senjataO, 5); setInvO(m2Id, droneO, 5);
  r = await M2.post('/api/military/recruit', { type: 'infantry', qty: 5 });
  check('M2 merekrut 5 Infanteri', r.status === 200 && r.data.power === 10);
  r = await M2.post('/api/military/recruit', { type: 'drone', qty: 5 });
  check('M2 merekrut 5 Drone', r.status === 200 && r.data.power === 35);
  const usdM2Tick1Before = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m2Id).usd;
  // M3: Industri Ringan + 5 Gandum -> produksi 5 Makanan (butuh 8, bahan 5).
  dbS6.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(m3Id);
  seedBuildMaterials(dbS6, m3Id, 100); // v6.0.31: bahan konstruksi pendirian
  r = await M3.post('/api/companies', { type: 'light', name: 'Dapur Enam' });
  check('M3 mendirikan Industri Ringan', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const dapurEnamId = r.data.companyId;
  setInvO(m3Id, gandumO, 5);
  // v4.6.0: produksi mengambil dari STOK perusahaan — isi stok dulu.
  r = await M3.post(`/api/companies/${dapurEnamId}/stock`, { commodity: 'Gandum Mentah', qty: 5 });
  check('M3 mengisi stok Dapur Enam: 5 Gandum', r.status === 200 && r.data.stock?.[0]?.qty === 5, `status=${r.status} ${r.data.error || ''}`);
  const makananM3Before = invQtyO(m3Id, comIdO('Makanan'));
  // M4: Industri Berat + 2 Besi + 2 Minyak -> produksi 2 Drone (butuh 3+3).
  dbS6.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(m4Id);
  seedBuildMaterials(dbS6, m4Id, 100); // v6.0.31: bahan konstruksi pendirian
  r = await M4.post('/api/companies', { type: 'heavy', name: 'Berat Enam' });
  check('M4 mendirikan Industri Berat', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const beratEnamId = r.data.companyId;
  setInvO(m4Id, besiO, 2); setInvO(m4Id, minyakO, 2);
  r = await M4.post(`/api/companies/${beratEnamId}/stock`, { commodity: 'Besi Mentah', qty: 2 });
  check('M4 mengisi stok Berat Enam: 2 Besi', r.status === 200 && r.data.stock?.[0]?.qty === 2, `status=${r.status} ${r.data.error || ''}`);
  r = await M4.post(`/api/companies/${beratEnamId}/stock`, { commodity: 'Minyak Mentah', qty: 2 });
  check('M4 mengisi stok Berat Enam: 2 Minyak', r.status === 200 && r.data.stock?.[0]?.qty === 2, `status=${r.status} ${r.data.error || ''}`);
  const droneM4Before = invQtyO(m4Id, droneO);
  // Perang A (penyerang menang): panglima = M1 (kerusakan terbanyak 60 vs 40).
  const warA = dbS6.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,'active','',?,?)")
    .run('Perang Rebut A', regionA, 'Pemberontak A', 'Pembela A', 100, 10, Date.now() - 1000, Date.now());
  const warAId = Number(warA.lastInsertRowid);
  dbS6.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)').run(warAId, m1Id, 'attacker', 60, 'Senjata', Date.now());
  dbS6.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)').run(warAId, m2Id, 'attacker', 40, 'Senjata', Date.now());
  dbS6.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)').run(warAId, m6Id, 'defender', 5, 'Senjata', Date.now());
  // Perang B (pembela menang): wilayah B sudah dikuasai pemberontak -> dibebaskan.
  dbS6.prepare("UPDATE regions SET controller = 'pemberontak', controller_id = ? WHERE id = ?").run(m1Id, regionB);
  const warB = dbS6.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,'active','',?,?)")
    .run('Perang Rebut B', regionB, 'Pemberontak B', 'Pembela B', 10, 100, Date.now() - 1000, Date.now());
  const warBId = Number(warB.lastInsertRowid);
  dbS6.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)').run(warBId, m1Id, 'attacker', 10, 'Senjata', Date.now());
  dbS6.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,?,?,?,?)').run(warBId, m6Id, 'defender', 50, 'Senjata', Date.now());
  // Paksa tick (pola [12]): mundurkan tanggal, picu, polling sampai hari 2.
  const ydayO = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  dbS6.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(ydayO);
  await M1.get('/api/me');
  let dayO = 0;
  for (let i = 0; i < 33; i++) {
    await sleep(2000);
    r = await M1.get('/api/world');
    dayO = r.data.day;
    if (dayO === 2) break;
  }
  check('Tick Tahap 6 berjalan: hari 1 → 2', dayO === 2, `day=${dayO}`);
  // Tunggu perawatan tick 1 selesai (saldo M2 berkurang — satu-satunya
  // yang mengubah saldo M2 di tick ini), baru baca kurs pasca-tick dan
  // setel saldo 8 USD di kurs itu. Bila saldo disetel sebelum langkah 9,
  // perawatan tick 1 memakai saldo rendah dan Infanteri ikut desersi di
  // tick 2 (sisa 3 USD < 5 USD).
  for (let i = 0; i < 20; i++) {
    const u = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m2Id).usd;
    if (u < usdM2Tick1Before) break;
    await sleep(500);
  }
  const rateM2O = dbS6.prepare('SELECT exchange_rate FROM regions WHERE id = (SELECT home_region_id FROM citizens WHERE id = ?)').get(m2Id).exchange_rate;
  const usdM2BeforeUpkeep = round2(8 * 18300 / rateM2O);
  dbS6.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(usdM2BeforeUpkeep, m2Id);
  // Tick 2: perawatan dengan saldo 8 USD di kurs pasca-tick 1 — Drone
  // (termahal) desersi, Infanteri (5 USD) bertahan dengan sisa 3 USD.
  dbS6.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(ydayO);
  await M1.get('/api/me');
  let dayO2 = 0;
  for (let i = 0; i < 33; i++) {
    await sleep(2000);
    r = await M1.get('/api/world');
    dayO2 = r.data.day;
    if (dayO2 === 3) break;
  }
  check('Tick Tahap 6 kedua berjalan: hari 2 → 3', dayO2 === 3, `day=${dayO2}`);
  // Tick berjalan async: hari naik di langkah 8, perawatan (langkah 9)
  // + pengumuman event (langkah 10) menyusul — tunggu sampai desersi M2
  // terlihat di DB sebelum memeriksa keadaan pasca-tick.
  for (let i = 0; i < 20; i++) {
    const droneLeft = dbS6.prepare("SELECT COUNT(*) AS n FROM military_units WHERE citizen_id = ? AND unit_type = 'drone'").get(m2Id).n;
    const usdLeft = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m2Id).usd;
    if (droneLeft === 0 && usdLeft < usdM2BeforeUpkeep) break;
    await sleep(500);
  }
  const warARow = dbS6.prepare('SELECT status, winner FROM wars WHERE id = ?').get(warAId);
  check('Perang A ditutup: penyerang menang', warARow.status === 'ended' && warARow.winner === 'attacker', JSON.stringify(warARow));
  const regA = dbS6.prepare('SELECT controller, controller_id, country_id FROM regions WHERE id = ?').get(regionA);
  check('Wilayah A dikuasai pemberontak oleh M1 (panglima, kerusakan terbanyak)', regA.controller === 'pemberontak' && regA.controller_id === m1Id && regA.country_id === null, JSON.stringify(regA));
  r = await M1.get('/api/regions/' + regionA);
  check('Detail wilayah A: controller_name = tahap6_m1', r.data.region?.controller_name === 'tahap6_m1', `controller_name=${r.data.region?.controller_name}`);
  r = await M1.get('/api/regions');
  const listA = (r.data.regions || []).find((x) => x.id === regionA);
  check('Daftar wilayah: A bertanda pemberontak + nama panglima', listA?.controller === 'pemberontak' && listA?.controller_name === 'tahap6_m1');
  const warBRow = dbS6.prepare('SELECT status, winner FROM wars WHERE id = ?').get(warBId);
  check('Perang B ditutup: pembela menang', warBRow.status === 'ended' && warBRow.winner === 'defender', JSON.stringify(warBRow));
  const regB = dbS6.prepare('SELECT controller, controller_id FROM regions WHERE id = ?').get(regionB);
  check('Wilayah B dibebaskan (bebas, tanpa penguasa)', regB.controller === 'bebas' && regB.controller_id === null, JSON.stringify(regB));
  r = await M1.get('/api/notifications');
  check('M1 diberitahu: Kamu menguasai wilayah A', (r.data.notifications || []).some((n) => n.title && n.title.startsWith('Kamu menguasai')), JSON.stringify((r.data.notifications || []).map((n) => n.title)));
  const m2Units = unitsO(m2Id);
  check('Perawatan: Drone M2 desersi (saldo kurang), Infanteri bertahan', m2Units.some((u) => u.unit_type === 'infantry' && u.qty === 5) && !m2Units.some((u) => u.unit_type === 'drone'), JSON.stringify(m2Units));
  check('Perawatan: saldo M2 berkurang (perawatan Infanteri 5 USD dibayar, sisa > 0)', (() => { const u = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m2Id).usd; return u > 0 && u < usdM2BeforeUpkeep; })(), `usd=${dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m2Id).usd} sebelum=${usdM2BeforeUpkeep}`);
  r = await M2.get('/api/notifications');
  check('M2 diberitahu: Pasukanmu desersi', (r.data.notifications || []).some((n) => n.title === 'Pasukanmu desersi'));
  check('Produksi Ringan: 5 Gandum -> 5 Makanan (bahan membatasi)', invQtyO(m3Id, comIdO('Makanan')) === makananM3Before + 5 && stockQtyO(dapurEnamId, gandumO) === 0, `makanan=${invQtyO(m3Id, comIdO('Makanan'))} stokGandum=${stockQtyO(dapurEnamId, gandumO)}`);
  check('Produksi Berat: 2 Besi + 2 Minyak -> 2 Drone (bahan membatasi)', invQtyO(m4Id, droneO) === droneM4Before + 2 && stockQtyO(beratEnamId, besiO) === 0 && stockQtyO(beratEnamId, minyakO) === 0, `drone=${invQtyO(m4Id, droneO)} stokBesi=${stockQtyO(beratEnamId, besiO)} stokMinyak=${stockQtyO(beratEnamId, minyakO)}`);
  r = await M1.get('/api/military');
  check('GET /api/military top: M2 teratas (kekuatan 10, sisa Infanteri)', (r.data.top || [])[0]?.username === 'tahap6_m2' && (r.data.top || [])[0]?.power === 10, JSON.stringify(r.data.top));

  // --- (d) Reputasi dagang: transaksi selesai + tier.
  setInvO(m5Id, besiO, 30);
  r = await M5.post('/api/market/sell', { scope: 'local', commodity_id: besiO, tier: 1, qty: 10, price: await localPrice(M5, 9) });
  check('M5 pasang penawaran 10× Besi @9', r.status === 200 && !!r.data.offerId, `status=${r.status}`);
  const offerO1 = r.data.offerId;
  r = await M6.post('/api/market/buy', { offer_id: offerO1, qty: 10 });
  check('M6 membeli penawaran M5', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('Reputasi: penjual + pembeli masing-masing +1 transaksi', dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m5Id).trades_completed === 1 && dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m6Id).trades_completed === 1, `m5=${dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m5Id).trades_completed} m6=${dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m6Id).trades_completed}`);
  r = await M5.get('/api/profile/tahap6_m5');
  check('Profil M5: reputasi Pedagang Baru, 1 transaksi', r.data.profile?.trade_reputation === 'Pedagang Baru' && r.data.profile?.trades_completed === 1, JSON.stringify({ rep: r.data.profile?.trade_reputation, n: r.data.profile?.trades_completed }));
  r = await M5.post('/api/market/sell', { scope: 'local', commodity_id: besiO, tier: 1, qty: 10, price: await localPrice(M5, 9) });
  const offerO2 = r.data.offerId;
  r = await M5.get('/api/market?scope=local');
  const offerRowO = (r.data.offers || []).find((o) => o.id === offerO2);
  check('Pasar: penawaran M5 menampilkan reputasi penjual', offerRowO?.seller_reputation === 'Pedagang Baru', `rep=${offerRowO?.seller_reputation}`);
  dbS6.prepare('UPDATE citizens SET trades_completed = 49 WHERE id = ?').run(m5Id);
  r = await M6.post('/api/market/buy', { offer_id: offerO2, qty: 10 });
  check('M6 membeli penawaran kedua M5', r.status === 200 && r.data.ok);
  r = await M5.get('/api/profile/tahap6_m5');
  check('Reputasi: 50 transaksi -> Pedagang Terpercaya', r.data.profile?.trade_reputation === 'Pedagang Terpercaya' && r.data.profile?.trades_completed === 50, JSON.stringify({ rep: r.data.profile?.trade_reputation, n: r.data.profile?.trades_completed }));
  r = await M6.post('/api/market/buy-order', { scope: 'local', commodity_id: besiO, tier: 1, qty: 10, price: await localPrice(M6, 9) });
  check('M6 pasang order beli 10× Besi @9', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
  r = await M5.post('/api/market/sell-to-order', { order_id: r.data.orderId, qty: 10 });
  check('M5 menjual ke order beli M6', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('Reputasi: jual ke order beli juga +1 untuk keduanya', dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m5Id).trades_completed === 51 && dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m6Id).trades_completed === 3, `m5=${dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m5Id).trades_completed} m6=${dbS6.prepare('SELECT trades_completed FROM citizens WHERE id = ?').get(m6Id).trades_completed}`);

  // --- (e) Demografi wilayah.
  r = await M1.get('/api/regions/' + regionA);
  const demoO = r.data.demographics || {};
  check('Demografi wilayah A: total = pemula+aktif+veteran, rata-rata ada', typeof demoO.total === 'number' && demoO.total >= 1 && (demoO.pemula + demoO.aktif + demoO.veteran) === demoO.total && typeof demoO.avgLevel === 'number', JSON.stringify(demoO));
  const expPowerO = dbS6.prepare('SELECT COALESCE(SUM(mu.qty * CASE mu.unit_type WHEN \'infantry\' THEN 2 WHEN \'drone\' THEN 5 WHEN \'heavy\' THEN 12 ELSE 0 END), 0) AS p FROM military_units mu JOIN citizens c ON c.id = mu.citizen_id WHERE c.home_region_id = ?').get(regionA).p;
  check('Demografi: regionPower cocok dengan hitungan DB', r.data.regionPower === expPowerO, `api=${r.data.regionPower} db=${expPowerO}`);

  // --- (f) Event dunia mingguan: rotasi + efek masing-masing.
  setDayO(1);
  r = await M1.get('/api/me');
  check('Event hari 1: Panen Raya (upah ADMIN +20%)', r.data.worldEvent?.key === 'panen' && r.data.worldEvent?.name === 'Panen Raya', JSON.stringify(r.data.worldEvent));
  check('Event hari 1: endsDay 7 + event berikutnya Festival Rakyat', r.data.worldEvent?.endsDay === 7 && r.data.worldEvent?.next?.key === 'festival' && r.data.worldEvent?.next?.name === 'Festival Rakyat', JSON.stringify(r.data.worldEvent));
  r = await M1.get('/api/world');
  check('/api/world ikut membawa event minggu ini', r.data.event?.key === 'panen', JSON.stringify(r.data.event));
  check('/api/world: event ikut membawa endsDay + next', r.data.event?.endsDay === 7 && r.data.event?.next?.key === 'festival', JSON.stringify(r.data.event));
  // Panen: upah ADMIN +20% — bandingkan effectiveQty vs pay_qty dasar.
  const jobsRespO = (await M1.get('/api/jobs')).data;
  const jobsM1 = jobsRespO.jobs;
  const adminJobO = jobsM1.find((x) => x.is_admin === 1 && x.region_id === safeRegionO);
  check('Panen: effectiveQty ADMIN = pay_qty × pengali UU ×1,2', !!adminJobO && adminJobO.effectiveQty === Math.max(1, Math.floor((adminJobO.pay_qty || 0) * (jobsRespO.adminPayMult || 1) * 1.2)), JSON.stringify({ pay: adminJobO?.pay_qty, eff: adminJobO?.effectiveQty, mult: jobsRespO.adminPayMult }));
  r = await M1.post('/api/jobs/apply', { job_id: adminJobO.id });
  check('M1 melamar ADMIN (panen)', r.status === 200 && r.data.ok, `status=${r.status}`);
  setEnergyO(m1Id, 100);
  dbS6.prepare('UPDATE citizens SET fatigue = 0, energy_spent_today = 0 WHERE id = ?').run(m1Id);
  r = await M1.post('/api/jobs/shift');
  const gotPanen = r.data.goods ? Number(String(r.data.goods).split('×')[0]) : -1;
  check('Panen: shift penuh dibayar effectiveQty (×1,2)', r.status === 200 && gotPanen === adminJobO.effectiveQty, `goods=${r.data.goods} eff=${adminJobO.effectiveQty}`);
  // Festival: XP shift +50%.
  setDayO(8);
  r = await M1.get('/api/me');
  check('Event hari 8: Festival Rakyat (XP shift +50%)', r.data.worldEvent?.key === 'festival', JSON.stringify(r.data.worldEvent));
  setEnergyO(m1Id, 100);
  dbS6.prepare('UPDATE citizens SET fatigue = 0, energy_spent_today = 0 WHERE id = ?').run(m1Id);
  const meBeforeO = (await M1.get('/api/me')).data.citizen;
  const xpBeforeO = meBeforeO.xp;
  const lvBeforeO = meBeforeO.level;
  const wibHourFest = (new Date().getUTCHours() + 7) % 24;
  const dblFest = wibHourFest >= 16 && wibHourFest < 20; // jam ganda 16:00–20:00 WIB (isDoubleXpHour), bukan 00:00
  r = await M1.post('/api/jobs/shift');
  // Boost level 1–9 (v7.0.13): M1 masih level rendah — ×2 bila level < 10.
  const lowFest = lvBeforeO < 10 ? 2 : 1;
  const expectFestXp = Math.round(20 * (dblFest ? 2 : 1) * 1.5 * lowFest);
  check(`Festival: shift penuh XP ${expectFestXp} (+50%${lowFest > 1 ? ', level 1–9 ×2' : ''})`, r.status === 200 && r.data.xpGained === expectFestXp && r.data.festivalXp === true, `xpGained=${r.data.xpGained} festivalXp=${r.data.festivalXp}`);
  // XP tersimpan adalah progres DALAM level (addXp memutar XP saat naik
  // level) — bandingkan XP TOTAL supaya cek tidak gagal saat shift ini
  // menaikkan level (terjadi saat jam ganda 16:00–20:00 WIB: +60 XP).
  // (Fix dari master b52f422 — flake pra-ada, bukan dari perubahan v6.)
  const meAfterO = (await M1.get('/api/me')).data.citizen;
  const totalXpO = (lv, x) => { let t = x; for (let l = 1; l < lv; l++) t += xpForLevel(l); return t; };
  check('Festival: XP warga bertambah sesuai', totalXpO(meAfterO.level, meAfterO.xp) - totalXpO(lvBeforeO, xpBeforeO) === expectFestXp, `level=${lvBeforeO}->${meAfterO.level} xp=${xpBeforeO}->${meAfterO.xp}`);
  // Badai: perjalanan +5 menit.
  setDayO(15);
  r = await M1.get('/api/me');
  check('Event hari 15: Badai Besar (perjalanan +5 mnt)', r.data.worldEvent?.key === 'badai', JSON.stringify(r.data.worldEvent));
  setDayO(1);
  const regsBase = (await M1.get('/api/regions')).data.regions;
  const targetO = regsBase.find((x) => x.id !== safeRegionO && x.id !== meM7.citizen.region_id);
  const baseMinO = targetO.travelMinutes;
  // Basis M7 sendiri: jarak dihitung dari wilayah masing-masing.
  const baseM7O = (await M7.get('/api/regions')).data.regions.find((x) => x.id === targetO.id).travelMinutes;
  setDayO(15);
  const regsStorm = (await M1.get('/api/regions')).data.regions;
  const stormMinO = regsStorm.find((x) => x.id === targetO.id).travelMinutes;
  check('Badai: travelMinutes di daftar wilayah +5', stormMinO === baseMinO + 5, `dasar=${baseMinO} badai=${stormMinO}`);
  r = await M7.post('/api/regions/travel', { region_id: targetO.id });
  check('Badai: POST travel ikut +5 menit', r.status === 200 && r.data.travelMinutes === baseM7O + 5, `minutes=${r.data.travelMinutes} dasar=${baseM7O}`);
  // Wabah: biaya latihan +2 emas.
  setDayO(22);
  r = await M8.get('/api/me');
  check('Event hari 22: Wabah Melanda (latihan +2 emas)', r.data.worldEvent?.key === 'wabah', JSON.stringify(r.data.worldEvent));
  check('Wabah: trainCosts.strength 1 → 3', r.data.citizen.trainCosts?.strength === 3, JSON.stringify(r.data.citizen.trainCosts));
  r = await M8.post('/api/train', { attr: 'str' });
  check('Wabah: latih str potong 3 emas (bukan 1)', r.status === 200 && r.data.cost === 3 && (await M8.get('/api/me')).data.citizen.gold === 47, `cost=${r.data.cost} ${r.data.error || ''}`);
  // Booming: pajak −1 poin — butuh negara (dirikan dulu, M6 Level 10).
  setDayO(29);
  r = await M6.get('/api/me');
  check('Event hari 29: Pasar Bergairah (pajak −1 poin)', r.data.worldEvent?.key === 'booming', JSON.stringify(r.data.worldEvent));
  // Ibu kota negara baru: wilayah lain yang dibebaskan paksa (alasan sama
  // seperti safeRegionO — semua wilayah dipaksa ke negara 1 oleh seksi lama).
  const freeRegionO = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].find((x) => x !== regionA && x !== regionB && x !== safeRegionO);
  dbS6.prepare("UPDATE regions SET country_id = NULL, controller = 'bebas', controller_id = NULL WHERE id = ?").run(freeRegionO);
  dbS6.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500 WHERE id = ?').run(freeRegionO, freeRegionO, m6Id);
  r = await M6.post('/api/countries', { name: 'Nusantara Enam', ideology: 'Konservatisme', system: 'presidensial' });
  check('M6 mendirikan negara Nusantara Enam (Lv 10)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const nusOId = r.data.countryId;
  check('Negara baru: wilayah ibu kota controller=negara', dbS6.prepare('SELECT controller, controller_id FROM regions WHERE id = ?').get(freeRegionO).controller === 'negara' && dbS6.prepare('SELECT controller_id FROM regions WHERE id = ?').get(freeRegionO).controller_id === nusOId);
  r = await M6.get('/api/market?scope=local');
  check('Booming: tarif pajak pasar 2% → 1%', r.data.taxRate === 1, `taxRate=${r.data.taxRate}`);
  setDayO(1);
  r = await M6.get('/api/market?scope=local');
  check('Di luar booming: tarif pajak kembali 2%', r.data.taxRate === 2, `taxRate=${r.data.taxRate}`);
  // Darurat: kerusakan perang +10%.
  setDayO(36);
  r = await M1.get('/api/me');
  check('Event hari 36: Darurat Militer (kerusakan +10%)', r.data.worldEvent?.key === 'darurat', JSON.stringify(r.data.worldEvent));
  setEnergyO(m1Id, 100); setInvO(m1Id, senjataO, 5);
  r = await M1.post(`/api/wars/${warOId}/attack`, { side: 'defender', ammo: 'Senjata' });
  check('Darurat: serangan 23 → 25 (+10%) + label', r.status === 200 && r.data.damage === 25 && (r.data.bonuses || []).includes('Darurat Militer +10%'), `damage=${r.data.damage} bonuses=${JSON.stringify(r.data.bonuses)}`);
  // Rotasi: hari 43 kembali ke Panen Raya.
  setDayO(43);
  r = await M1.get('/api/me');
  check('Event hari 43: kembali Panen Raya (rotasi 6 minggu)', r.data.worldEvent?.key === 'panen', JSON.stringify(r.data.worldEvent));
  check('Event hari 43: endsDay 49 + berikutnya tetap Festival Rakyat', r.data.worldEvent?.endsDay === 49 && r.data.worldEvent?.next?.key === 'festival', JSON.stringify(r.data.worldEvent));

  // --- (g) Pajak penjual di wilayah taklukan mengalir ke panglima perang.
  setDayO(1); // panen — tarif normal 2%, bukan minggu booming
  // M5: kewarganegaraan di ibu kota Nusantara Enam (pajak 2%), lokasi di wilayah A (taklukan M1).
  dbS6.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(freeRegionO, regionA, m5Id);
  setInvO(m5Id, besiO, 10);
  const m5UsdBefore = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m5Id).usd;
  const m1UsdBefore = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m1Id).usd;
  const treasuryBefore = dbS6.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(nusOId).treasury_usd;
  // v7.0.48: pajak 2 USD mengalir ke panglima dalam unit lokal panglima
  // (domisili safeRegionO); penjual terima 98 USD dalam unit lokalnya
  // (domisili freeRegionO) — baca kedua kurs dari DB.
  const rateM1O = dbS6.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(safeRegionO).exchange_rate;
  const rateM5O = dbS6.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(freeRegionO).exchange_rate;
  r = await M5.post('/api/market/sell', { scope: 'local', commodity_id: besiO, tier: 1, qty: 10, price: await localPrice(M5, 10) });
  check('M5 pasang penawaran 10× Besi @10 (dari wilayah taklukan)', r.status === 200 && !!r.data.offerId, `status=${r.status}`);
  r = await M6.post('/api/market/buy', { offer_id: r.data.offerId, qty: 10 });
  check('M6 membeli penawaran M5', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const m1UsdAfter = dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m1Id).usd;
  const treasuryAfter = dbS6.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(nusOId).treasury_usd;
  check('Pajak 2 USD (2% dari 100) mengalir ke panglima M1, bukan kas negara', eq(m1UsdAfter, m1UsdBefore + round2(2 * 18300 / rateM1O)) && treasuryAfter === treasuryBefore, `m1 usd ${m1UsdBefore} → ${m1UsdAfter}, kas ${treasuryBefore} → ${treasuryAfter}`);
  check('Penjual M5 menerima 98 USD (100 − pajak 2%)', eq(dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m5Id).usd, m5UsdBefore + round2(98 * 18300 / rateM5O)), `usd ${m5UsdBefore} → ${dbS6.prepare('SELECT usd FROM citizens WHERE id = ?').get(m5Id).usd}`);
  r = await M1.get('/api/notifications');
  check('M1 diberitahu: Pajak wilayah taklukan', (r.data.notifications || []).some((n) => n.title === 'Pajak wilayah taklukan'));

  // --- (h) /api/me: militer + event + reputasi; profil: militer.
  r = await M1.get('/api/me');
  check('/api/me: military + worldEvent + tradeReputation ada', !!r.data.military && !!r.data.worldEvent && !!r.data.tradeReputation && r.data.military.power === 0, JSON.stringify({ mil: !!r.data.military, ev: r.data.worldEvent?.key, rep: r.data.tradeReputation?.label }));
  r = await M1.get('/api/profile/tahap6_m2');
  check('Profil M2: military_power 10 + reputasi tampil', r.data.profile?.military_power === 10 && typeof r.data.profile?.trade_reputation === 'string', JSON.stringify({ pow: r.data.profile?.military_power, rep: r.data.profile?.trade_reputation }));
  r = await M1.get('/api/companies');
  const dapurO = (r.data.companies || []).find((x) => x.name === 'Dapur Enam');
  check('GET /api/companies: input_text Dapur (1× Gandum Mentah per unit)', dapurO?.input_text?.includes('Gandum Mentah'), `input_text=${dapurO?.input_text}`);
  const typesO = r.data.types || [];
  check('GET /api/companies: types membawa input_text tiap jenis', typesO.length === 4 && typesO.every((t) => typeof t.input_text === 'string' && t.input_text.length > 0), JSON.stringify(typesO.map((t) => t.input_text)));
  console.log('\n[22p] Tahap 7 v4.1.0 — integrasi: pajak impor negara, pajak shift ikut event, jeda latih Pendidikan, misi/kronik relasional');
  setDayO(1); // minggu Panen Raya — tarif normal, bukan booming
  // --- (a) Pajak impor = tarif NEGARA PEMBELI (dulu selalu konstanta 2%).
  dbS6.prepare('UPDATE country SET tax_import = 5 WHERE id = ?').run(nusOId);
  const m6GoldBefore = dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m6Id).gold;
  const m5GoldBefore = dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m5Id).gold;
  const treasGoldBefore = dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(nusOId).treasury;
  setInvO(m5Id, besiO, 10);
  r = await M5.post('/api/market/sell', { scope: 'global', commodity_id: besiO, tier: 1, qty: 10, price: 10 });
  check('M5 pasang penawaran global 10× Besi @10 emas', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  const offer7a = r.data.offerId;
  r = await M6.post('/api/market/buy', { offer_id: offer7a, qty: 10 });
  check('M6 beli global: total 105 emas (100 + pajak impor negara 5%)', r.status === 200 && r.data.total === 105, `status=${r.status} total=${r.data.total} ${r.data.error || ''}`);
  check('M6 beli global: penjual terima 98 emas (100 − pajak penghasilan 2%)', r.data.sellerReceives === 98, `sellerReceives=${r.data.sellerReceives}`);
  check('M6 beli global: saldo M6 −105, M5 +98', dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m6Id).gold === m6GoldBefore - 105 && dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m5Id).gold === m5GoldBefore + 98, `m6=${dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m6Id).gold} m5=${dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m5Id).gold}`);
  check('M6 beli global: kas negara +5 emas pajak impor', dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(nusOId).treasury === treasGoldBefore + 5, `treasury=${dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(nusOId).treasury}`);
  dbS6.prepare('UPDATE country SET tax_import = 2 WHERE id = ?').run(nusOId);
  // --- (b) Pajak shift ikut event Pasar Bergairah (−1 poin), seperti pajak pasar.
  // v5.0.0: lowongan tetap HARUS milik perusahaan (gaji dibayar pemilik) —
  // fixture ini dulu company_id NULL (gaji dicetak); kini ditempel ke
  // Dapur Enam (milik M3) dan saldo M3 dipastikan cukup untuk 2 shift.
  const dapur7Id = dbS6.prepare("SELECT id FROM companies WHERE name = 'Dapur Enam'").get().id;
  dbS6.prepare('UPDATE citizens SET usd = ? WHERE id = (SELECT owner_id FROM companies WHERE id = ?)').run(toLocal(10000), dapur7Id);
  const job7 = dbS6.prepare("INSERT INTO jobs (company_id, is_admin, title, salary, salary_type, resource, pay_qty, level_min, tier, seats, seats_taken, region_id, description, created_at) VALUES (?,0,'Pekerja Uji Shift',48,'fixed','',0,1,1,10,0,?, 'uji Tahap 7', ?)").run(dapur7Id, safeRegionO, Date.now());
  const job7Id = Number(job7.lastInsertRowid);
  dbS6.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(safeRegionO, freeRegionO, m2Id);
  r = await M2.post('/api/jobs/apply', { job_id: job7Id });
  check('M2 melamar Pekerja Uji Shift (gaji 48 USD)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  setEnergyO(m2Id, 100); setDayO(29); // booming
  r = await M2.post('/api/jobs/shift');
  check('Shift saat booming: pajak 0,48 (1% dari gaji 48)', r.status === 200 && r.data.tax === 0.48 && r.data.gross === 48, `status=${r.status} tax=${r.data.tax} gross=${r.data.gross} ${r.data.error || ''}`);
  setEnergyO(m2Id, 100); setDayO(1);
  r = await M2.post('/api/jobs/shift');
  check('Shift di luar booming: pajak kembali 0,96 (2% dari gaji 48)', r.status === 200 && r.data.tax === 0.96 && r.data.gross === 48, `status=${r.status} tax=${r.data.tax} gross=${r.data.gross} ${r.data.error || ''}`);
  // --- (c) Pembeli tanpa negara: pajak impor fallback 2% (konstanta), kas tidak bertambah.
  dbS6.prepare('UPDATE citizens SET home_region_id = ?, gold = 500 WHERE id = ?').run(safeRegionO, m2Id);
  setInvO(m5Id, besiO, 10);
  r = await M5.post('/api/market/sell', { scope: 'global', commodity_id: besiO, tier: 1, qty: 10, price: 10 });
  check('M5 pasang penawaran global kedua 10× Besi @10 emas', r.status === 200 && !!r.data.offerId, `status=${r.status}`);
  r = await M2.post('/api/market/buy', { offer_id: r.data.offerId, qty: 10 });
  check('M2 tanpa negara beli global: total 102 emas (fallback 2%)', r.status === 200 && r.data.total === 102 && dbS6.prepare('SELECT gold FROM citizens WHERE id = ?').get(m2Id).gold === 398, `status=${r.status} total=${r.data.total} ${r.data.error || ''}`);
  check('M2 tanpa negara: kas negara TIDAK bertambah (pajak impor tanpa negara)', dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(nusOId).treasury === treasGoldBefore + 5, `treasury=${dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(nusOId).treasury}`);
  // --- (d) Pendidikan mempercepat latihan: pengali kecepatan tanpa cap
  // (v6.0.14 — jeda = dasar / (1 + 0,05×Pendidikan + 0,02×Pendidikan kota)).
  let regionEduM8 = (await M8.get('/api/me')).data.region?.education ?? 0;
  r = await M8.post('/api/train', { attr: 'edu' });
  check('M8 latih Pendidikan → LV 1, jeda = 2 mnt / pengali (Pendidikan 1 + kota)', r.status === 200 && r.data.level === 1 && r.data.cooldownMs === trainCooldownMs(1, 1, regionEduM8), `status=${r.status} cooldownMs=${r.data.cooldownMs} regionEdu=${regionEduM8} ${r.data.error || ''}`);
  regionEduM8 = (await M8.get('/api/me')).data.region?.education ?? 0;
  r = await M8.post('/api/train', { attr: 'eco' });
  check('M8 latih Ekonomi (Pendidikan LV 1): jeda ikut pengali Pendidikan + kota', r.status === 200 && r.data.level === 1 && r.data.cooldownMs === trainCooldownMs(1, 1, regionEduM8), `status=${r.status} cooldownMs=${r.data.cooldownMs} regionEdu=${regionEduM8} ${r.data.error || ''}`);
  r = await M8.get('/api/me');
  check('/api/me M8: trainCooldowns.strategy sisa ≤ 120000 ms (jeda dasar, tanpa cap)', (r.data.citizen.trainCooldowns?.strategy?.remainingMs || 0) > 0 && r.data.citizen.trainCooldowns.strategy.remainingMs <= 120000, JSON.stringify(r.data.citizen.trainCooldowns?.strategy));
  // --- (e) Misi/kronik relasional: progres chat, klaim ganda ditolak.
  for (let i = 0; i < 5; i++) {
    dbS6.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run(m3Id);
    r = await M3.post('/api/chat/global', { content: 'halo semua apa kabar hari ini' });
    check(`M3 kirim pesan chat ${i + 1}/5`, r.status === 200 && !!r.data.messageId, `status=${r.status} ${r.data.error || ''}`);
  }
  r = await M3.get('/api/missions');
  const chatM = (r.data.missions || []).find((m) => m.key === 'chat');
  check('Misi chat: 5 pesan cepat hanya terhitung 1 (jeda 30 dtk, tabel relasional)', chatM?.progress === 1 && chatM?.claimed === false, JSON.stringify(chatM));
  dbS6.prepare('UPDATE citizens SET energy_spent_today = 500 WHERE id = ?').run(m3Id);
  r = await M3.post('/api/missions/claim', { key: 'energy' });
  check('M3 klaim misi energi (500/500) → +10 emas kotor, bersih 10−pajak (v7.0.1)', r.status === 200 && Math.abs(r.data.reward - (10 - Number(r.data.tax || 0))) < 0.01, `status=${r.status} ${r.data.error || ''}`);
  r = await M3.post('/api/missions/claim', { key: 'energy' });
  check('Klaim misi yang sama 2× ditolak 400 (tabel mission_claims)', r.status === 400, `status=${r.status}`);
  r = await M3.get('/api/missions');
  check('GET /api/missions: misi energi tercentang sudah diklaim', (r.data.missions || []).find((m) => m.key === 'energy')?.claimed === true, JSON.stringify(r.data.missions));
  for (const k of ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country']) {
    dbS6.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(m3Id, k, Date.now());
  }
  r = await M3.post('/api/chronicle/claim', { chapter: 1 });
  check('M3 klaim Kronik babak 1 (8/8 tugas) → +10 emas kotor, bersih 10−pajak (v7.0.1)', r.status === 200 && Math.abs(r.data.reward - (10 - Number(r.data.tax || 0))) < 0.01, `status=${r.status} ${r.data.error || ''}`);
  r = await M3.post('/api/chronicle/claim', { chapter: 1 });
  check('Klaim Kronik babak yang sama 2× ditolak 400 (tabel chronicle_claims)', r.status === 400, `status=${r.status}`);
  r = await M3.get('/api/chronicle');
  const ch1 = (r.data.chapters || []).find((c) => c.chapter === 1);
  check('GET /api/chronicle: babak 1 done 8/8 + sudah diklaim', ch1?.done === 8 && ch1?.total === 8 && ch1?.claimed === true, JSON.stringify(ch1));
  console.log('\n[22q] Tahap 8 v4.2.0 — stress test + QA: race pemilu, views artikel, skenario tick penuh, alur pemain baru');
  // --- (a) Race ensureElections: 12× paralel harus tanpa pemilu ganda.
  const race = await new Promise((resolve) => {
    const p = spawn('node', ['test/race-ensure-elections.mjs'], { cwd: ROOT, env: { ...process.env, DATABASE_PATH: DB_PATH } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
  check('Race ensureElections 12× paralel: tanpa pemilu ganda (maks 1/tipe, parlemen ada)', race.code === 0, race.out.trim().slice(0, 200));
  // --- (b) Views artikel: 1× per warga per artikel per hari.
  const myPapers = (await A.get('/api/press/newspapers/mine')).data.newspapers || [];
  const paperQ = myPapers[0]?.id;
  r = await A.post('/api/press/articles', { newspaper_id: paperQ, title: 'Artikel Uji Tahap 8', content: 'Isi artikel uji Tahap 8 yang panjangnya lebih dari dua puluh karakter.' });
  check('A menerbitkan artikel uji Tahap 8', r.status === 200 && !!r.data.articleId, `status=${r.status} ${r.data.error || ''}`);
  const articleQ = r.data.articleId;
  for (let i = 0; i < 3; i++) { r = await A.get(`/api/press/articles/${articleQ}`); }
  check('A membaca artikel sendiri 3× (refresh): views tetap 1', r.status === 200 && r.data.article.views === 1, `views=${r.data.article.views}`);
  for (let i = 0; i < 2; i++) { r = await B.get(`/api/press/articles/${articleQ}`); }
  check('B membaca artikel 2×: views naik 1 lagi (total 2, bukan 5)', r.status === 200 && r.data.article.views === 2, `views=${r.data.article.views}`);
  const viewRows = dbS6.prepare('SELECT COUNT(*) AS n FROM article_views WHERE article_id = ?').get(articleQ);
  check('Tabel article_views: tepat 2 baris unik (A + B, 1 hari)', Number(viewRows.n) === 2, `n=${viewRows.n}`);
  // --- (c) Skenario "hari tick" penuh: pemilu + perang + UU + anggaran tutup bersamaan.
  const meAQ = (await A.get('/api/me')).data.citizen;
  const meBQ = (await B.get('/api/me')).data.citizen;
  const nusQ = dbS6.prepare('SELECT id, treasury, tax_income FROM country ORDER BY id ASC LIMIT 1').get();
  const regionQ = dbS6.prepare('SELECT id FROM regions WHERE country_id = ? LIMIT 1').get(nusQ.id);
  const nowQ = Date.now();
  // (Tahap 8) Pemilu aktif hanya boleh 1 per (negara, tipe) — hapus dulu
  // jadwal aktif lama (bisa ada sisa dari seksi [28b]/[28c]), baru sisipkan
  // pemilu 'open' yang akan ditutup tick ini.
  dbS6.prepare("DELETE FROM elections WHERE country_id = ? AND type = 'president' AND status IN ('scheduled','open')").run(nusQ.id);
  const eidQ = dbS6.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(nowQ - 10000, nowQ - 1000, nusQ.id, nowQ).lastInsertRowid;
  dbS6.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,NULL,?)').run(eidQ, meAQ.id, 5);
  dbS6.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,NULL,?)').run(eidQ, meBQ.id, 3);
  const widQ = dbS6.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, ends_at, created_at) VALUES ('Perang Uji Tahap 8',?, 'Pemberontak','Nusantara',100,40,'active',?,?)").run(regionQ.id, nowQ - 1000, nowQ).lastInsertRowid;
  dbS6.prepare("INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?,?,'attacker',50,'Senjata',?)").run(widQ, meAQ.id, nowQ);
  const lawQ = dbS6.prepare("INSERT INTO laws (proposer_id, title, content, kind, value, status, yes, no, ends_at, country_id, created_at) VALUES (?,'UU Uji Tahap 8','Isi undang-undang uji.','tax_income',3,'voting',5,1,?,?,?)").run(meAQ.id, nowQ - 1000, nusQ.id, nowQ).lastInsertRowid;
  const treasuryBeforeQ = Number(nusQ.treasury);
  const bidQ = dbS6.prepare("INSERT INTO budgets (proposer_id, kind, amount, status, yes, no, ends_at, country_id, created_at) VALUES (?,'claim',50,'voting',5,1,?,?,?)").run(meAQ.id, nowQ - 1000, nusQ.id, nowQ).lastInsertRowid;
  const yesterdayQ = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  dbS6.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterdayQ);
  await A.get('/api/me'); // picu maybeTick
  let dayQ = 0;
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    r = await A.get('/api/world');
    dayQ = r.data.day;
    if (dayQ === 2) break;
  }
  check('Tick penuh: hari dunia 1 → 2 (tepat 1 hari, bukan 2×)', dayQ === 2, `day=${dayQ}`);
  const elQ = dbS6.prepare('SELECT status, winner_id FROM elections WHERE id = ?').get(eidQ);
  check('Pemilu presiden ditutup dalam tick: pemenang A (5 vs 3 suara)', elQ.status === 'closed' && Number(elQ.winner_id) === meAQ.id, JSON.stringify(elQ));
  const presQ = dbS6.prepare('SELECT president_id FROM country WHERE id = ?').get(nusQ.id);
  check('Presiden negara kini A', Number(presQ.president_id) === meAQ.id, `president_id=${presQ.president_id}`);
  const warQ = dbS6.prepare('SELECT status, winner FROM wars WHERE id = ?').get(widQ);
  check('Perang ditutup dalam tick: penyerang menang (100 vs 40)', warQ.status === 'ended' && warQ.winner === 'attacker', JSON.stringify(warQ));
  const regQ = dbS6.prepare('SELECT country_id, controller, controller_id FROM regions WHERE id = ?').get(regionQ.id);
  check('Wilayah lepas dari negara → dikuasai pemberontak (panglima perang = A)', regQ.country_id === null && regQ.controller === 'pemberontak' && Number(regQ.controller_id) === meAQ.id, JSON.stringify(regQ));
  const lawRowQ = dbS6.prepare('SELECT status, effect_applied FROM laws WHERE id = ?').get(lawQ);
  const taxQ = dbS6.prepare('SELECT tax_income FROM country WHERE id = ?').get(nusQ.id);
  check('UU pajak disahkan dalam tick: efek diterapkan, pajak 4% → 3%', lawRowQ.status === 'executed' && Number(lawRowQ.effect_applied) === 1 && Number(taxQ.tax_income) === 3, `status=${lawRowQ.status} pajak=${taxQ.tax_income}`);
  const budQ = dbS6.prepare('SELECT status FROM budgets WHERE id = ?').get(bidQ);
  const treasuryAfterQ = Number(dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(nusQ.id).treasury);
  const budExpected = treasuryBeforeQ >= 50 ? 'passed' : 'failed';
  check(`Anggaran ditutup dalam tick: ${budExpected} (kas ${treasuryBeforeQ} emas)`, budQ.status === budExpected, `status=${budQ.status} kas ${treasuryBeforeQ}→${treasuryAfterQ}`);
  if (budExpected === 'passed') check('Kas negara berkurang tepat 50 emas (anggaran)', treasuryAfterQ === treasuryBeforeQ - 50, `${treasuryBeforeQ}→${treasuryAfterQ}`);
  await sleep(2000);
  r = await A.get('/api/world');
  check('Hari tetap 2 setelah tick (tidak ada tick ganda)', r.data.day === 2, `day=${r.data.day}`);
  // --- (d) Alur pemain baru end-to-end (definisi selesai AUDIT Tahap 8):
  // daftar → klaim → lamar ADMIN → shift → jual → beli → chat.
  const NW = new Client();
  // Batas registrasi 20/IP/24 jam sudah habis dipakai pendaftaran seksi
  // sebelumnya — pakai IP berbeda via X-Forwarded-For (pola [28]/[23b]).
  NW.extraHeaders = { 'X-Forwarded-For': '127.0.0.21' };
  r = await NW.post('/api/auth/register', { email: 'warga8@test.local', password: 'rahasia123', username: 'warga_delapan' });
  check('Pemain baru NW mendaftar', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const meN = (await NW.get('/api/me')).data.citizen;
  r = await NW.post('/api/claim', {});
  check('NW klaim pasokan harian (+5 emas/+50 USD/+40 XP)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const jobsN = (await NW.get('/api/jobs')).data.jobs.filter((j) => j.is_admin === 1 && j.region_id === meN.region_id);
  check('Lowongan ADMIN ada di wilayah lahir NW', jobsN.length >= 1, `n=${jobsN.length}`);
  r = await NW.post('/api/jobs/apply', { job_id: jobsN[0].id });
  check('NW melamar pekerjaan ADMIN', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await NW.post('/api/jobs/shift', {});
  check('NW shift penuh (100 energi) dibayar bahan mentah', r.status === 200 && !!r.data.goods, `status=${r.status} goods=${r.data.goods}`);
  const invN = (await NW.get('/api/inventory')).data.items;
  const matN = invN.find((i) => i.qty >= 10 && i.tier === 1 && i.name !== 'Tiket');
  check('NW punya bahan hasil shift ≥10 unit untuk dijual', !!matN, JSON.stringify(invN.map((i) => `${i.name}×${i.qty}`)));
  const marketN = (await NW.get('/api/market?scope=local')).data;
  const comN = marketN.commodities.find((c) => c.name === matN.name);
  // Harga wajar (Tahap 4): bila ≥3 transaksi 14 hari terakhir, harga harus
  // 0,25×–4× median — jadi pakai median transaksi itu sendiri (fallback:
  // harga referensi bila pasar masih sepi).
  const fairPrice = (commodityId, scope, fallback) => {
    const txs = dbS6.prepare('SELECT price_each FROM market_tx WHERE commodity_id = ? AND scope = ? AND created_at > ? ORDER BY created_at DESC LIMIT 20').all(commodityId, scope, Date.now() - 14 * 86400000).map((x) => Number(x.price_each)).sort((a, b) => a - b);
    return txs.length >= 3 ? txs[Math.floor(txs.length / 2)] : fallback;
  };
  const priceN = fairPrice(comN.id, 'local', Math.max(1, Math.round(Number(comN.ref_usd) || 1)));
  r = await NW.post('/api/market/sell', { scope: 'local', commodity_id: comN.id, tier: 1, qty: 10, price: await localPrice(NW, priceN) });
  check(`NW memasang penawaran jual 10× ${matN.name} @ ${priceN}`, r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  const marketB = (await B.get('/api/market?scope=global')).data;
  const invB = (await B.get('/api/inventory')).data.items;
  let matB = invB.find((i) => i.qty >= 10 && i.tier === 1 && i.name !== 'Tiket');
  if (!matB) {
    // B kehabisan stok ≥10 (dipakai seksi sebelumnya) — isi ulang 20× Gandum
    // Mentah lewat DB agar skenario beli tetap berjalan.
    const gandumB = marketB.commodities.find((c) => c.name === 'Gandum Mentah');
    dbS6.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,20) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 20').run(meBQ.id, gandumB.id);
    matB = { name: 'Gandum Mentah' };
  }
  const comB = marketB.commodities.find((c) => c.name === matB.name);
  const priceB = fairPrice(comB.id, 'global', Math.max(0.01, Number(comB.ref_gold) || 0.01));
  r = await B.post('/api/market/sell', { scope: 'global', commodity_id: comB.id, tier: 1, qty: 10, price: priceB });
  check(`B memasang penawaran global 10× ${matB.name}`, r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  const offerB = r.data.offerId;
  const invNBefore = (await NW.get('/api/inventory')).data.items.find((i) => i.name === matB.name)?.qty || 0;
  r = await NW.post('/api/market/buy', { offer_id: offerB, qty: 10 });
  check(`NW membeli 10× ${matB.name} dari penawaran B`, r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const invNAfter = (await NW.get('/api/inventory')).data.items.find((i) => i.name === matB.name)?.qty || 0;
  check('Barang beli masuk inventaris NW (+10)', invNAfter === invNBefore + 10, `${invNBefore}→${invNAfter}`);
  r = await NW.post('/api/chat/global', { content: 'Halo, aku warga baru! Senang bergabung.' });
  check('NW mengirim pesan chat global', r.status === 200 && !!r.data.messageId, `status=${r.status} ${r.data.error || ''}`);

  console.log('\n[30] Iklan berhadiah AdinPlay (v4.4.0) — token satu kali pakai, tanpa cap harian');
  // Server e2e di-boot dengan ADINPLAY_PROPERTY_ID test (lihat startServer).
  r = await A.get('/api/me');
  const adsMe = r.data.ads || {};
  check('Iklan aktif di /api/me (enabled + hadiah 30 emas)', adsMe.enabled === true && adsMe.rewardGold === 30, JSON.stringify(adsMe));
  const adsId = r.data.citizen.id;
  const gold0 = r.data.citizen.gold;
  r = await A.post('/api/ads/start');
  check('POST /api/ads/start memberi token 64 hex + berlaku 5 menit', r.status === 200 && typeof r.data.token === 'string' && r.data.token.length === 64 && r.data.expiresAt > Date.now() && r.data.expiresAt - Date.now() <= 5 * 60 * 1000, `status=${r.status}`);
  const tok1 = r.data.token;
  r = await A.post('/api/ads/reward', { token: tok1 });
  check('Reward pertama: +30 emas', r.status === 200 && r.data.reward?.gold === 30, `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/me');
  check('Saldo emas naik 30', r.data.citizen.gold === gold0 + 30, `${gold0}→${r.data.citizen.gold}`);
  r = await A.post('/api/ads/reward', { token: tok1 });
  check('Token yang sama dipakai 2× ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/ads/reward', { token: 'token-palsu' });
  check('Token palsu ditolak', r.status === 400, `status=${r.status}`);
  r = await A.post('/api/ads/reward', {});
  check('Reward tanpa token ditolak', r.status === 400, `status=${r.status}`);
  // Token milik pemain lain tidak bisa dipakai A.
  r = await B.post('/api/ads/start');
  const tokB = r.data.token;
  r = await A.post('/api/ads/reward', { token: tokB });
  check('Token milik pemain lain ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Jeda minimum 30 detik: grant kedua langsung setelah yang pertama ditolak.
  r = await A.post('/api/ads/start');
  const tok2 = r.data.token;
  r = await A.post('/api/ads/reward', { token: tok2 });
  check('Grant kedua dalam 30 detik ditolak (jeda minimum anti-skrip)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Token kedaluwarsa: mundurkan expires_at lewat DB, lalu coba reward.
  r = await A.post('/api/ads/start');
  const tok3 = r.data.token;
  {
    const dbAds = new DatabaseSync(DB_PATH);
    dbAds.prepare('UPDATE ad_tokens SET expires_at = ? WHERE token = ?').run(Date.now() - 1000, tok3);
    dbAds.close();
  }
  r = await A.post('/api/ads/reward', { token: tok3 });
  check('Token kedaluwarsa ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Tanpa cap harian: grant ke-2..ke-7 tetap berhasil — jeda minimum
  // dilewati dengan memundurkan granted_at di ad_rewards (simulasi waktu).
  {
    const dbAds = new DatabaseSync(DB_PATH);
    let okCount = 0;
    for (let i = 0; i < 6; i++) {
      const st = await A.post('/api/ads/start');
      dbAds.prepare('UPDATE ad_rewards SET granted_at = 0 WHERE citizen_id = ?').run(adsId);
      const rw = await A.post('/api/ads/reward', { token: st.data.token });
      if (rw.status === 200 && rw.data.reward?.gold === 30) okCount++;
      else { check(`Grant tanpa cap #${i + 2} berhasil`, false, `status=${rw.status} ${rw.data.error || ''}`); break; }
    }
    check('Grant ke-2 sampai ke-7 (lebih dari 5/hari) tetap berhasil — tanpa cap harian', okCount === 6, `berhasil ${okCount}/6`);
    const n = dbAds.prepare('SELECT COUNT(*) AS n FROM ad_rewards WHERE citizen_id = ?').get(adsId);
    check('Tabel audit ad_rewards mencatat semua grant (7 baris)', Number(n.n) === 7, `n=${n.n}`);
    dbAds.close();
  }

  console.log('\n[31] v4.5.0 — roti Premium (bug cap + jatah 25) + kerja otomatis 24 jam');
  const dbAW = new DatabaseSync(DB_PATH);
  const setEnergyW = (id, energy) => dbAW.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, Date.now(), id);
  // --- (A) Warga Premium baru + pekerjaan ADMIN di wilayahnya.
  // Registrasi dari 127.0.0.1 sudah tepat 20 (batas anti multi-akun) —
  // AW + V2 memakai IP berbeda lewat X-Forwarded-For (pola [23b]/[28]).
  const AW = new Client();
  AW.extraHeaders = { 'X-Forwarded-For': '127.0.0.31' };
  r = await AW.post('/api/auth/register', { email: 'warga_aw@test.local', password: 'rahasia123', username: 'warga_aw' });
  check('Warga AW terdaftar', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  let meW = (await AW.get('/api/me')).data;
  const wUserId = meW.user.id;
  const wId = meW.citizen.id;
  dbAW.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(Date.now() + 86400000, wUserId);
  r = await AW.get('/api/me');
  check('AW Premium: cap energi 120 (100 + 20)', r.data.citizen.energyCap === 120, `cap=${r.data.citizen.energyCap}`);
  check('/api/me: breadLimit Premium = 25', r.data.citizen.breadLimit === 25, `breadLimit=${r.data.citizen.breadLimit}`);
  const jobsW = (await AW.get('/api/jobs')).data.jobs || [];
  const jobW = jobsW.find((j) => j.region_id === meW.citizen.region_id && j.is_admin === 1)
    || jobsW.find((j) => j.region_id === meW.citizen.region_id);
  check('Ada lowongan di wilayah AW', !!jobW, `jobs=${jobsW.length}`);
  r = await AW.post('/api/jobs/apply', { job_id: jobW.id });
  check('AW melamar pekerjaan', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // --- (A1) Bug roti Premium: makan di cap non-Premium (100) harus naik.
  await ADM.post('/api/admin/item', { user_id: wUserId, commodity: 'Makanan', tier: 1, qty: 40 });
  setEnergyW(wId, 100);
  r = await AW.post('/api/eat', { tier: 1 });
  check('Premium makan T1 di energi 100 → 110 (dulu mentok 100, roti hilang)', r.status === 200 && r.data.energy === 110 && r.data.gained === 10, `status=${r.status} energy=${r.data.energy} gained=${r.data.gained} ${r.data.error || ''}`);
  // --- (A2) Minum juga memakai cap Premium: 119 → 120.
  r = await AW.post('/api/shop/energy-drink', { qty: 2 });
  check('AW beli 2 kaleng minuman energi', r.status === 200 && r.data.qty === 2, `status=${r.status} ${r.data.error || ''}`);
  setEnergyW(wId, 119);
  r = await AW.post('/api/inventory/drink', { qty: 1 });
  check('Premium minum di energi 119 → 120 (gained 1, bukan 0)', r.status === 200 && r.data.energy === 120 && r.data.gained === 1, `status=${r.status} gained=${r.data.gained} energy=${r.data.energy} ${r.data.error || ''}`);
  // --- (B) Jatah roti Premium 25/hari; misi 'bread' tetap 10.
  dbAW.prepare('UPDATE citizens SET bread_today = 0 WHERE id = ?').run(wId);
  let eatOk = 0;
  for (let i = 0; i < 25; i++) { const er = await AW.post('/api/eat', { tier: 1 }); if (er.status === 200) eatOk++; }
  check('Premium makan 25 roti: semua lolos', eatOk === 25, `lolos ${eatOk}/25`);
  r = await AW.post('/api/eat', { tier: 1 });
  check('Roti ke-26 Premium ditolak (400, menyebut 25)', r.status === 400 && /\(25\)/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await AW.get('/api/missions');
  check("Misi harian 'bread' tetap target 10 (bukan 25)", (r.data.missions || []).find((m) => m.key === 'bread')?.target === 10, JSON.stringify((r.data.missions || []).find((m) => m.key === 'bread')));
  // --- (B2) Non-Premium tetap 10/hari + breadLimit 10.
  const V2 = new Client();
  V2.extraHeaders = { 'X-Forwarded-For': '127.0.0.32' };
  r = await V2.post('/api/auth/register', { email: 'warga_v2@test.local', password: 'rahasia123', username: 'warga_v2' });
  check('Warga V2 (non-Premium) terdaftar', r.status === 200 && r.data.ok);
  const meV2 = (await V2.get('/api/me')).data;
  check('/api/me: breadLimit non-Premium = 10', meV2.citizen.breadLimit === 10, `breadLimit=${meV2.citizen.breadLimit}`);
  await ADM.post('/api/admin/item', { user_id: meV2.user.id, commodity: 'Makanan', tier: 1, qty: 15 });
  let eatOk2 = 0;
  for (let i = 0; i < 10; i++) { const er = await V2.post('/api/eat', { tier: 1 }); if (er.status === 200) eatOk2++; }
  check('Non-Premium makan 10 roti: semua lolos', eatOk2 === 10, `lolos ${eatOk2}/10`);
  r = await V2.post('/api/eat', { tier: 1 });
  check('Roti ke-11 non-Premium ditolak (400, menyebut 10)', r.status === 400 && /\(10\)/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // --- (D) Kerja otomatis.
  r = await V2.post('/api/jobs/auto-work', { on: true });
  check('Non-Premium menyalakan auto-kerja → 403', r.status === 403, `status=${r.status}`);
  r = await AW.post('/api/jobs/auto-work', { on: true });
  check('Premium menyalakan auto-kerja (24 jam)', r.status === 200 && r.data.autoWork?.active === true, `status=${r.status} ${r.data.error || ''}`);
  // Pemicu runner: tunggu > interval (500 ms, env e2e) + GET /api/me,
  // lalu beri runner waktu jalan (fire-and-forget dari middleware).
  const triggerAutoWork = async () => { await sleep(700); await AW.get('/api/me'); await sleep(1200); };
  setEnergyW(wId, 100);
  const invBefore = (await AW.get('/api/inventory')).data.items.find((i) => i.name === jobW.resource)?.qty || 0;
  await triggerAutoWork();
  meW = (await AW.get('/api/me')).data;
  check('Auto-kerja: 1 shift jalan sendiri (energi 100 → 0, shifts=1)', meW.citizen.energy === 0 && meW.autoWork?.shifts === 1, `energi=${meW.citizen.energy} shifts=${meW.autoWork?.shifts}`);
  const invAfter = (await AW.get('/api/inventory')).data.items.find((i) => i.name === jobW.resource)?.qty || 0;
  check('Auto-kerja: bayaran shift masuk inventaris', invAfter > invBefore, `${invBefore} → ${invAfter}`);
  // Jeda kelelahan: fatigue 10.000 → dijeda, tidak ada shift baru.
  dbAW.prepare('UPDATE citizens SET fatigue = 10000 WHERE id = ?').run(wId);
  setEnergyW(wId, 100);
  await triggerAutoWork();
  meW = (await AW.get('/api/me')).data;
  check('Kelelahan 10.000: auto-kerja DIJEDA, shift tidak jalan', meW.autoWork?.paused === true && meW.autoWork?.shifts === 1 && meW.citizen.energy === 100, `paused=${meW.autoWork?.paused} shifts=${meW.autoWork?.shifts} energi=${meW.citizen.energy}`);
  // Pulih: fatigue 0 + energi 100 → lanjut, shifts=2.
  dbAW.prepare('UPDATE citizens SET fatigue = 0 WHERE id = ?').run(wId);
  setEnergyW(wId, 100);
  await triggerAutoWork();
  meW = (await AW.get('/api/me')).data;
  check('Kelelahan pulih: auto-kerja lanjut (shifts=2, tidak dijeda)', meW.autoWork?.paused === false && meW.autoWork?.shifts === 2, `paused=${meW.autoWork?.paused} shifts=${meW.autoWork?.shifts}`);
  // Kedaluwarsa: until di masa lalu → mati + notifikasi ringkasan.
  dbAW.prepare('UPDATE citizens SET auto_work_until = ? WHERE id = ?').run(Date.now() - 1000, wId);
  await triggerAutoWork();
  meW = (await AW.get('/api/me')).data;
  check('Masa 24 jam habis: auto-kerja mati', meW.autoWork?.active === false, `active=${meW.autoWork?.active}`);
  const notifs = (await AW.get('/api/notifications')).data.notifications || [];
  check('Notifikasi ringkasan "Kerja otomatis selesai" terkirim', notifs.some((n) => n.title === 'Kerja otomatis selesai'), `notif=${notifs.map((n) => n.title).slice(0, 5).join('|')}`);
  // Toggle off + quit mematikan.
  r = await AW.post('/api/jobs/auto-work', { on: true });
  check('Nyalakan lagi untuk tes mati', r.status === 200 && r.data.autoWork?.active === true);
  r = await AW.post('/api/jobs/auto-work', { on: false });
  check('Matikan via toggle → tidak aktif', r.status === 200 && r.data.autoWork?.active === false, `status=${r.status}`);
  r = await AW.post('/api/jobs/auto-work', { on: true });
  check('Nyalakan lagi untuk tes quit', r.status === 200 && r.data.autoWork?.active === true);
  r = await AW.post('/api/jobs/quit');
  check('Keluar pekerjaan berhasil', r.status === 200 && r.data.ok);
  meW = (await AW.get('/api/me')).data;
  check('Quit mematikan auto-kerja', meW.autoWork?.active === false && !meW.citizen.job_id, `active=${meW.autoWork?.active} job=${meW.citizen.job_id}`);
  dbAW.close();

  console.log('\n[32] v4.5.2 — hotfix bug shift: citizen id vs user id (LIO + Kenzz)');
  // Akar masalah: performShift dulu memanggil loadCitizen(citizenId)
  // padahal loadCitizen memakai `WHERE c.user_id = ?`. Selama
  // citizens.id == users.id tidak terlihat; begitu bergeser, shift memuat
  // WARGA YANG SALAH (yang user_id-nya = citizen id pemanggil) — bila
  // warga salah itu tidak bekerja, error "Kamu belum punya pekerjaan"
  // padahal pemanggil SUDAH bekerja (panel PEKERJAANMU benar karena
  // /api/me memakai user id — bukti Kenzz: panel menampilkan KERJA - PT
  // BESI JABAR Rp900.000.039/shift, tapi tombol KERJAKAN SEMUA ENERGI
  // melempar error itu). Regresi: dua warga baru; citizen id Q digeser
  // menjadi user id P (P tidak bekerja) — sebelum perbaikan, shift Q
  // melempar error itu; sesudahnya shift Q berhasil, shift P (tanpa
  // pekerjaan) tetap 400 dengan benar.
  const SH1 = new Client();
  const SH2 = new Client();
  // IP berbeda lewat X-Forwarded-For (pola [23b]/[28]/[31]): limit
  // pendaftaran per IP sudah habis untuk 127.0.0.1 di titik ini.
  SH1.extraHeaders = { 'X-Forwarded-For': '127.0.0.41' };
  SH2.extraHeaders = { 'X-Forwarded-For': '127.0.0.42' };
  r = await SH1.post('/api/auth/register', { email: 'shift_p@test.local', password: 'rahasia123', username: 'shift_p' });
  check('Warga P (tanpa pekerjaan) terdaftar', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || JSON.stringify(r.data).slice(0, 200)}`);
  r = await SH2.post('/api/auth/register', { email: 'shift_q@test.local', password: 'rahasia123', username: 'shift_q' });
  check('Warga Q terdaftar', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || JSON.stringify(r.data).slice(0, 200)}`);
  const meP = (await SH1.get('/api/me')).data;
  const meQ = (await SH2.get('/api/me')).data;
  // Q melamar lowongan ADMIN di wilayahnya (pola [23d]: set region via DB).
  const jobsSH = (await SH2.get('/api/jobs')).data;
  const adminSH = jobsSH.jobs.find((j) => j.is_admin);
  check('Lowongan ADMIN ada untuk Q', !!adminSH);
  const dbSH = new DatabaseSync(DB_PATH);
  // Geser PK citizens yang dirujuk baris anak (inventory, notifikasi,
  // dsb.) — matikan FK di koneksi tes ini saja supaya UPDATE id lolos;
  // baris anak yang yatim tidak dipakai tes ini (P/Q warga baru).
  dbSH.exec('PRAGMA foreign_keys = OFF');
  dbSH.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(adminSH.region_id, meQ.citizen.id);
  r = await SH2.post('/api/jobs/apply', { job_id: adminSH.id });
  check('Q melamar lowongan ADMIN', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Geser id: citizen P dipindah dulu (membebaskan id-nya), lalu citizen Q
  // dijadikan = user id P. Setelah ini Q.citizen.id == P.user_id, dan P
  // tidak bekerja — persis kondisi live LIO/Kenzz.
  dbSH.prepare('UPDATE citizens SET id = 900000 WHERE id = ?').run(meP.citizen.id);
  dbSH.prepare('UPDATE citizens SET id = ? WHERE id = ?').run(meP.user.id, meQ.citizen.id);
  dbSH.close();
  // Q: panel menampilkan pekerjaan (sumber benar), shift harus berhasil.
  const meQ2 = (await SH2.get('/api/me')).data;
  check('Panel Q tetap menampilkan pekerjaannya setelah geser id', !!meQ2.job && meQ2.job.id === adminSH.id, `job=${meQ2.job?.title}`);
  r = await SH2.post('/api/jobs/shift');
  check('Q yang SUDAH bekerja bisa shift (200, bukan "belum punya pekerjaan")', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // P: memang belum bekerja — error tetap muncul dengan benar.
  r = await SH1.post('/api/jobs/shift');
  check('P yang belum bekerja tetap ditolak 400 "belum punya pekerjaan"', r.status === 400 && /belum punya pekerjaan/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);

  console.log('\n[33] v4.6.0 — share link harian + stok/upah perusahaan + multi-shift + minum sekaligus + donasi + HEIC');
  const S1 = new Client(); const S2 = new Client(); const S3 = new Client(); const S4 = new Client();
  S1.extraHeaders = { 'X-Forwarded-For': '127.0.0.51' };
  S2.extraHeaders = { 'X-Forwarded-For': '127.0.0.52' };
  S3.extraHeaders = { 'X-Forwarded-For': '127.0.0.53' };
  S4.extraHeaders = { 'X-Forwarded-For': '127.0.0.54' };
  r = await S1.post('/api/auth/register', { email: 'share_s1@test.local', password: 'rahasia123', username: 'share_s1' });
  check('S1 (pemilik link) terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await S2.post('/api/auth/register', { email: 'share_s2@test.local', password: 'rahasia123', username: 'share_s2' });
  check('S2 terdaftar', r.status === 200 && r.data.ok);
  r = await S3.post('/api/auth/register', { email: 'share_s3@test.local', password: 'rahasia123', username: 'share_s3' });
  check('S3 (pemilik perusahaan) terdaftar', r.status === 200 && r.data.ok);
  r = await S4.post('/api/auth/register', { email: 'share_s4@test.local', password: 'rahasia123', username: 'share_s4' });
  check('S4 terdaftar', r.status === 200 && r.data.ok);
  const dbS33 = new DatabaseSync(DB_PATH);

  // --- (a) Share link: kode + klik publik + anti-fraud 1 IP/hari + cap 200.
  const meS1 = (await S1.get('/api/me')).data;
  const goldS1Before = meS1.citizen.gold;
  r = await S1.get('/api/share');
  check('GET /api/share: kode 10 karakter (tanpa 0/O/1/l)', r.status === 200 && /^[a-hj-km-np-z2-9]{10}$/.test(r.data.code || ''), `code=${r.data.code}`);
  check('GET /api/share: perClick 10, cap 200/hari (= 20 klik)', r.data.perClick === 10 && r.data.today?.cap === 200 && r.data.maxClicksPerDay === 20, JSON.stringify(r.data.today));
  const shareCode = r.data.code;
  // v7.0.1: komisi share kena pajak penghasilan negara pemilik — bersih per
  // klik = 10 − pajak (tarif dibaca dari /api/market, bukan hardcode).
  const rateS1 = (await S1.get('/api/market')).data.taxRate / 100;
  const shareNet = 10 - round2(10 * rateS1);
  const clickAs = async (ip) => fetch(BASE + '/s/' + shareCode, { headers: { 'X-Forwarded-For': ip }, redirect: 'manual' });
  await clickAs('203.0.113.1');
  let goldNow = (await S1.get('/api/me')).data.citizen.gold;
  check('Klik publik IP baru: pemilik +10 emas kotor, bersih 10−pajak (v7.0.1)', Math.abs(goldNow - (goldS1Before + shareNet)) < 0.02, `gold=${goldNow} (sebelum ${goldS1Before})`);
  await clickAs('203.0.113.1');
  goldNow = (await S1.get('/api/me')).data.citizen.gold;
  check('Klik kedua IP yang sama di hari yang sama: tidak ada emas tambahan', Math.abs(goldNow - (goldS1Before + shareNet)) < 0.02, `gold=${goldNow}`);
  await clickAs('203.0.113.2');
  goldNow = (await S1.get('/api/me')).data.citizen.gold;
  check('Klik IP berbeda: +10 lagi (bersih pajak)', Math.abs(goldNow - (goldS1Before + 2 * shareNet)) < 0.02, `gold=${goldNow}`);
  await S1.get('/s/' + shareCode);
  goldNow = (await S1.get('/api/me')).data.citizen.gold;
  check('Klik sendiri (login sebagai pemilik): tidak dihitung', Math.abs(goldNow - (goldS1Before + 2 * shareNet)) < 0.02, `gold=${goldNow}`);
  const badClick = await fetch(BASE + '/s/kode-salah-123', { redirect: 'manual' });
  check('Kode share salah → 404', badClick.status === 404, `status=${badClick.status}`);
  r = await S1.get('/api/share');
  check('Statistik share hari ini: 2 klik, 20 emas, sisa 180', r.data.today?.clicks === 2 && r.data.today?.gold === 20 && r.data.today?.remaining === 180, JSON.stringify(r.data.today));
  for (let i = 3; i <= 20; i++) await clickAs('203.0.113.' + i);
  goldNow = (await S1.get('/api/me')).data.citizen.gold;
  check('20 klik unik: total 200 emas kotor, bersih 20×(10−pajak) (v7.0.1)', Math.abs(goldNow - (goldS1Before + 20 * shareNet)) < 0.02, `gold=${goldNow}`);
  await clickAs('203.0.113.99');
  goldNow = (await S1.get('/api/me')).data.citizen.gold;
  check('Klik ke-21 (kuota habis): tidak ada emas tambahan', Math.abs(goldNow - (goldS1Before + 20 * shareNet)) < 0.02, `gold=${goldNow}`);
  r = await ADM.get('/api/admin/share');
  const s1Row = (r.data.rows || []).find((x) => x.username === 'share_s1');
  check('Admin: statistik share menampilkan S1 (20 klik, 200 emas hari ini)', r.status === 200 && s1Row?.clicksToday === 20 && s1Row?.goldToday === 200 && s1Row?.goldTotal === 200, `status=${r.status} ${JSON.stringify(s1Row)}`);
  r = await S1.get('/api/admin/share');
  check('Bukan admin: /api/admin/share → 403', r.status === 403, `status=${r.status}`);
  const clickRows = dbS33.prepare('SELECT COUNT(*) AS n, SUM(gold_given) AS g FROM share_clicks WHERE owner_id = ?').get(meS1.citizen.id);
  check('Audit share_clicks: 21 klik tercatat (20 terhitung + 1 di luar kuota), total emas 200', Number(clickRows.n) === 21 && Number(clickRows.g) === 200, `n=${clickRows.n} gold=${clickRows.g}`);

  // --- (b) Multi-shift: 140 energi → 2 shift dalam satu tekan.
  const meS2 = (await S2.get('/api/me')).data;
  dbS33.prepare('UPDATE citizens SET level = 9, energy = 140, energy_updated_at = ? WHERE id = ?').run(Date.now(), meS2.citizen.id);
  const jobsS2 = (await S2.get('/api/jobs')).data;
  const adminS2 = jobsS2.jobs.find((j) => j.is_admin);
  dbS33.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(adminS2.region_id, meS2.citizen.id);
  r = await S2.post('/api/jobs/apply', { job_id: adminS2.id });
  check('S2 melamar lowongan ADMIN', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await S2.post('/api/jobs/shift');
  check('Multi-shift: 140 energi → 2 shift, energyUsed 140', r.status === 200 && r.data.shifts === 2 && r.data.energyUsed === 140, `status=${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  check('Multi-shift: energyPct 70 (rata-rata fraksi shift penuh)', r.data.energyPct === 70, `energyPct=${r.data.energyPct}`);
  check('Multi-shift: energi habis (0)', (await S2.get('/api/me')).data.citizen.energy === 0);
  // --- (b2) Minum sekaligus: satu tekan sampai energi penuh.
  r = await S2.post('/api/shop/energy-drink', { qty: 100 });
  check('S2 beli 100 kaleng', r.status === 200 && r.data.qty === 100, `status=${r.status} ${r.data.error || ''}`);
  r = await S2.post('/api/shop/energy-drink', { qty: 100 });
  check('S2 beli 100 kaleng lagi (total 200)', r.status === 200 && r.data.qty === 100, `status=${r.status}`);
  r = await S2.post('/api/inventory/drink', {});
  check('Minum sekaligus: energi 0 → 140 (cap Level 9), sisa 60 kaleng', r.status === 200 && r.data.energy === 140 && r.data.gained === 140 && r.data.remaining === 60, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await S2.post('/api/inventory/drink', {});
  check('Minum saat energi penuh → 400 tanpa kaleng terpotong', r.status === 400 && r.data.error, `status=${r.status} ${r.data.error || ''}`);
  dbS33.prepare('UPDATE citizens SET energy = 139 WHERE id = ?').run(meS2.citizen.id);
  // Jeda minum 2 menit (v7.0.84): minum sekaligus di atas sudah mengisi
  // last_drink_at — mundurkan 3 menit supaya qty=1 eksplisit ini tidak
  // kena cooldown (cek cooldown-nya sendiri ada di seksi (d) #17).
  dbS33.prepare('UPDATE citizens SET last_drink_at = ? WHERE id = ?').run(Date.now() - 3 * 60 * 1000, meS2.citizen.id);
  r = await S2.post('/api/inventory/drink', { qty: 1 });
  check('Minum qty=1 eksplisit: energi 139 → 140, sisa 59 kaleng', r.status === 200 && r.data.energy === 140 && r.data.remaining === 59, `status=${r.status} ${JSON.stringify(r.data)}`);

  // --- (c) Stok + upah perusahaan.
  const meS3 = (await S3.get('/api/me')).data;
  dbS33.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(meS3.citizen.id);
  // v7.0.48: saldo pemilik 1000 USD dalam lokal @ kurs domisili S3 —
  // toLocal(1000) (kurs 1) tidak cukup bila kurs S3 < 0,5: upah 500 USD
  // = 9.150.000/kurs lokal > saldo 18.300.000 (flaky antar-run, kurs
  // wilayah registrasi acak).
  const rateS33 = dbS33.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(meS3.citizen.home_region_id).exchange_rate;
  dbS33.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(round2(1000 * 18300 / rateS33), meS3.citizen.id);
  seedBuildMaterials(dbS33, meS3.citizen.id, 100); // v6.0.31: bahan konstruksi 2 pendirian
  r = await S3.post('/api/companies', { type: 'factory', name: 'Pabrik 33' });
  check('S3 mendirikan Pabrik (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik33Id = r.data.companyId;
  r = await S3.post('/api/companies', { type: 'resource', name: 'Tambang 33', resource: 'Besi Mentah' });
  check('S3 mendirikan Tambang (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const tambang33Id = r.data.companyId;
  const besi33 = dbS33.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
  dbS33.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(meS3.citizen.id, besi33, 30, 30);
  r = await S3.post(`/api/companies/${pabrik33Id}/stock`, { commodity: 'Besi Mentah', qty: 10 });
  check('Pemilik isi stok Pabrik: 10 Besi', r.status === 200 && r.data.stock?.[0]?.qty === 10, `status=${r.status} ${r.data.error || ''}`);
  r = await S3.get('/api/companies');
  const pabrik33 = (r.data.companies || []).find((x) => x.id === pabrik33Id);
  check('GET /api/companies: stok + inputs Pabrik terlihat', pabrik33?.stock?.[0]?.commodity === 'Besi Mentah' && pabrik33?.stock?.[0]?.qty === 10 && pabrik33?.inputs?.includes('Besi Mentah'), JSON.stringify({ stock: pabrik33?.stock, inputs: pabrik33?.inputs }));
  r = await S4.post(`/api/companies/${pabrik33Id}/stock`, { commodity: 'Besi Mentah', qty: 1 });
  check('Bukan pemilik isi stok → 403', r.status === 403, `status=${r.status}`);
  r = await S3.post(`/api/companies/${pabrik33Id}/stock`, { commodity: 'Gandum Mentah', qty: 1 });
  check('Stok bahan yang bukan input Pabrik → 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await S3.post(`/api/companies/${pabrik33Id}/stock`, { commodity: 'Besi Mentah', qty: 999 });
  check('Stok melebihi inventaris → 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await S3.post(`/api/companies/${tambang33Id}/stock`, { commodity: 'Besi Mentah', qty: 1 });
  check('Tambang (tanpa input) isi stok → 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await S3.post(`/api/companies/${pabrik33Id}/job`, { title: 'Operator 33', salary: await localPrice(S3, 100), salary_type: 'fixed', seats: 4 });
  check('S3 membuka lowongan di Pabrik', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  const job33Id = r.data.jobId;
  r = await S3.patch(`/api/jobs/${job33Id}`, { salary: await localPrice(S3, 500) });
  check('Pemilik edit upah → 200 (500 USD)', r.status === 200 && Number(r.data.job?.salary) === 500, `status=${r.status} ${JSON.stringify(r.data.job)}`);
  r = await S4.patch(`/api/jobs/${job33Id}`, { salary: await localPrice(S4, 600) });
  check('Bukan pemilik edit upah → 403', r.status === 403, `status=${r.status}`);
  r = await S3.patch(`/api/jobs/${job33Id}`, { salary: 0 });
  check('Upah 0 → 400', r.status === 400, `status=${r.status}`);
  r = await S3.patch(`/api/jobs/${job33Id}`, { salary: await localPrice(S3, 1001) });
  check('Upah 1001 (> saldo pemilik 1000) → 400', r.status === 400, `status=${r.status}`);
  r = await S3.patch(`/api/jobs/${adminS2.id}`, { salary: 500 });
  check('Upah lowongan ADMIN → 403', r.status === 403, `status=${r.status}`);

  // --- (d) Donasi ke kas negara — S5 mendirikan negara dulu (A kehilangan
  // negaranya di tes Tahap 6: wilayahnya direbut pemberontak).
  const S5 = new Client();
  S5.extraHeaders = { 'X-Forwarded-For': '127.0.0.55' };
  r = await S5.post('/api/auth/register', { email: 'share_s5@test.local', password: 'rahasia123', username: 'share_s5' });
  check('S5 terdaftar', r.status === 200 && r.data.ok);
  const meS5 = (await S5.get('/api/me')).data;
  // Wilayah merdeka BUKAN wilayah asal S1 (supaya S1 tetap tanpa negara
  // untuk cek penolakan di bawah — kewarganegaraan mengikuti home region).
  const freeRegion = dbS33.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id != ? ORDER BY id LIMIT 1').get(meS1.citizen.home_region_id);
  dbS33.prepare('UPDATE citizens SET level = 10, gold = 1000, region_id = ?, home_region_id = ? WHERE id = ?').run(freeRegion.id, freeRegion.id, meS5.citizen.id);
  r = await S5.post('/api/countries', { name: 'Negara 33', ideology: 'Konservatisme', system: 'presidensial' });
  check('S5 mendirikan negara (Level 10 + 100 emas)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const ctryS5 = (await S5.get('/api/country')).data;
  check('S5 bernegara untuk tes donasi', !!ctryS5.country, `country=${ctryS5.country?.name}`);
  const treasBefore = ctryS5.country.treasury;
  const treasUsdBefore = ctryS5.country.treasury_usd;
  r = await S5.post('/api/country/donate', { type: 'gold', amount: 10 });
  check('Donasi 10 emas: kas negara +10', r.status === 200 && r.data.treasury === treasBefore + 10, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await S5.post('/api/country/donate', { type: 'gold', amount: 0 });
  check('Donasi 0 emas → 400', r.status === 400, `status=${r.status}`);
  r = await S5.post('/api/country/donate', { type: 'gold', amount: 99999999 });
  check('Donasi melebihi saldo emas → 400', r.status === 400, `status=${r.status}`);
  r = await S5.post('/api/country/donate', { type: 'usd', amount: await localPrice(S5, 183) });
  check('Donasi 183 USD: kas Rupiah +183', r.status === 200 && Math.abs(r.data.treasury_usd - (treasUsdBefore + 183)) < 0.01, `status=${r.status} ${JSON.stringify(r.data)}`);
  const besiA = dbS33.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
  const besiRef = dbS33.prepare('SELECT ref_usd FROM commodities WHERE id = ?').get(besiA).ref_usd;
  dbS33.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(meS5.citizen.id, besiA, 5, 5);
  r = await S5.post('/api/country/donate', { type: 'item', commodity: 'Besi Mentah', qty: 2 });
  check('Donasi 2× Besi: kas Rupiah + nilai acuan', r.status === 200 && Math.abs(r.data.amount - 2 * besiRef) < 0.01, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await S5.get('/api/country');
  check('Arus kas menampilkan 3 sumbangan', (r.data.treasuryTx || []).filter((t) => t.kind === 'sumbangan').length >= 3, `n=${(r.data.treasuryTx || []).filter((t) => t.kind === 'sumbangan').length}`);
  r = await S5.post('/api/country/donate', { type: 'item', commodity: 'Besi Mentah', qty: 999 });
  check('Donasi bahan melebihi inventaris → 400', r.status === 400, `status=${r.status}`);
  r = await S5.post('/api/country/donate', { type: 'nonsense', amount: 1 });
  check('Jenis donasi tidak dikenal → 400', r.status === 400, `status=${r.status}`);
  // Tanpa negara: S1 lahir di wilayah Nusantara — pindahkan dulu ke
  // wilayah merdeka (kewarganegaraan mengikuti home region).
  const freeForS1 = dbS33.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1').get();
  dbS33.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(freeForS1.id, freeForS1.id, meS1.citizen.id);
  r = await S1.post('/api/country/donate', { type: 'gold', amount: 1 });
  check('Tanpa negara: donasi ditolak 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);

  // --- (e) HEIC: foto profil HEIC ditolak dengan pesan khusus.
  const heicB64 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00]).toString('base64');
  r = await S1.post('/api/profile/avatar', { avatar: 'data:image/heic;base64,' + heicB64 });
  check('Avatar HEIC ditolak 400 dengan pesan HEIC (bukan format generik)', r.status === 400 && /HEIC/.test(r.data.error || '') && /JPG/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  const tinyJpeg33 = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9]).toString('base64');
  r = await S1.post('/api/profile/avatar', { avatar: tinyJpeg33 });
  check('Avatar JPEG mungil tetap diterima (hanya HEIC yang ditolak)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  dbS33.close();

  console.log('\n[34] v5.0.0 — rework upah perusahaan: gaji dari pemilik + bagi-hasil dari uang pemilik + ADMIN tak tersentuh');
  const G1 = new Client(); const G2 = new Client(); const G3 = new Client(); const G4 = new Client();
  G1.extraHeaders = { 'X-Forwarded-For': '127.0.0.61' };
  G2.extraHeaders = { 'X-Forwarded-For': '127.0.0.62' };
  G3.extraHeaders = { 'X-Forwarded-For': '127.0.0.63' };
  G4.extraHeaders = { 'X-Forwarded-For': '127.0.0.64' };
  r = await G1.post('/api/auth/register', { email: 'wage_t1@test.local', password: 'rahasia123', username: 'wage_t1' });
  check('G1 (pemilik perusahaan) terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await G2.post('/api/auth/register', { email: 'wage_t2@test.local', password: 'rahasia123', username: 'wage_t2' });
  check('G2 (pekerja tetap) terdaftar', r.status === 200 && r.data.ok);
  r = await G3.post('/api/auth/register', { email: 'wage_t3@test.local', password: 'rahasia123', username: 'wage_t3' });
  check('G3 (pekerja bagi hasil) terdaftar', r.status === 200 && r.data.ok);
  r = await G4.post('/api/auth/register', { email: 'wage_t4@test.local', password: 'rahasia123', username: 'wage_t4' });
  check('G4 (pekerja ADMIN) terdaftar', r.status === 200 && r.data.ok);
  const dbS34 = new DatabaseSync(DB_PATH);
  const meG1 = (await G1.get('/api/me')).data;
  // G1: Level 10 + 1000 emas + 10000 USD, pindah ke wilayah merdeka, dirikan
  // negara (supaya pajak gaji pekerja bisa dicek masuk kas negara).
  const free34 = dbS34.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1').get();
  // v7.0.48: semua saldo di seksi ini dalam unit lokal wilayah free34 —
  // L34(X) = X USD dalam unit lokal di kurs free34 (dibaca dari DB, tidak
  // ada tick di seksi ini jadi kurs tidak berubah).
  const rate34 = dbS34.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(free34.id).exchange_rate;
  const L34 = (usd) => round2(usd * 18300 / rate34);
  dbS34.prepare('UPDATE citizens SET level = 10, gold = 1000, usd = ?, region_id = ?, home_region_id = ? WHERE id = ?').run(L34(10000), free34.id, free34.id, meG1.citizen.id);
  seedBuildMaterials(dbS34, meG1.citizen.id, 100); // v6.0.31: bahan konstruksi 2 pendirian
  r = await G1.post('/api/countries', { name: 'Negara 34', ideology: 'Konservatisme', system: 'presidensial' });
  check('G1 mendirikan negara (untuk tes pajak gaji)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const capital34 = free34.id;
  r = await G1.post('/api/companies', { type: 'resource', name: 'Tambang 34', resource: 'Besi Mentah' });
  check('G1 mendirikan Tambang (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const tambang34Id = r.data.companyId;

  // --- (a) Buat lowongan: gaji > saldo pemilik ditolak (bukan cap tetap).
  r = await G1.post(`/api/companies/${tambang34Id}/job`, { title: 'Operator Mahal', salary: await localPrice(G1, 15000), salary_type: 'fixed', seats: 4 });
  check('Buka lowongan gaji 15000 (> saldo 10000) → 400', r.status === 400 && /maksimal/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await G1.post(`/api/companies/${tambang34Id}/job`, { title: 'Operator 34', salary: await localPrice(G1, 100), salary_type: 'fixed', seats: 4 });
  check('Buka lowongan gaji 100 (≤ saldo) → 200', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  const jobFixed34 = r.data.jobId;
  r = await G1.post(`/api/companies/${tambang34Id}/job`, { title: 'Bagi Hasil 34', salary: await localPrice(G1, 100), salary_type: 'share', seats: 4 });
  check('Buka lowongan bagi hasil gaji 100 → 200', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  const jobShare34 = r.data.jobId;
  r = await G1.post(`/api/companies/${tambang34Id}/job`, { title: 'Bagi Hasil Mahal', salary: await localPrice(G1, 15000), salary_type: 'share', seats: 4 });
  check('Buka lowongan bagi hasil 15000 (> saldo) → 400', r.status === 400, `status=${r.status}`);

  // --- (b) Edit upah: > saldo ditolak; di atas cap lama (1000) tapi ≤ saldo DIIZINKAN.
  r = await G1.patch(`/api/jobs/${jobFixed34}`, { salary: await localPrice(G1, 15000) });
  check('Edit upah 15000 (> saldo) → 400', r.status === 400, `status=${r.status}`);
  dbS34.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(L34(20000), meG1.citizen.id);
  r = await G1.patch(`/api/jobs/${jobFixed34}`, { salary: await localPrice(G1, 1500) });
  check('Edit upah 1500 (> cap lama 1000, ≤ saldo 20000) → 200: cap tetap HILANG', r.status === 200 && Number(r.data.job?.salary) === 1500, `status=${r.status} ${JSON.stringify(r.data.job)}`);
  r = await G1.patch(`/api/jobs/${jobFixed34}`, { salary: await localPrice(G1, 100) });
  check('Edit upah kembali 100 (untuk tes shift)', r.status === 200 && Number(r.data.job?.salary) === 100, `status=${r.status}`);
  dbS34.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(L34(10000), meG1.citizen.id);

  // Tarif pajak dari event dunia saat ini (hari 1 = Panen Raya → 2%;
  // bila minggu booming, −1 poin) — dihitung, bukan di-hardcode.
  const world34 = (await G1.get('/api/world')).data;
  const taxRate34 = 0.02 - (world34.event?.key === 'booming' ? 0.01 : 0);
  const expTax34 = Math.round(100 * taxRate34 * 100) / 100;
  const expNet34 = Math.round((100 - expTax34) * 100) / 100;

  // --- (c) Shift fixed: gaji dipotong pemilik (gross), pekerja terima net,
  // pajak ke kas negara, pemilik dapat bonus material (+50 Besi).
  const meG2 = (await G2.get('/api/me')).data;
  dbS34.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(capital34, capital34, meG2.citizen.id);
  r = await G2.post('/api/jobs/apply', { job_id: jobFixed34 });
  check('G2 melamar lowongan tetap Tambang 34', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const t1UsdB = (await G1.get('/api/me')).data.citizen.usd;
  const t2UsdB = (await G2.get('/api/me')).data.citizen.usd;
  const treasB = (await G1.get('/api/country')).data.country.treasury_usd;
  r = await G2.post('/api/jobs/shift');
  check('G2 shift penuh di perusahaan: 200', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('Shift fixed: gross 100 = net + pajak', r.data.gross === 100 && Math.abs(r.data.net + r.data.tax - 100) < 0.01 && Math.abs(r.data.tax - expTax34) < 0.01, `gross=${r.data.gross} net=${r.data.net} tax=${r.data.tax} (ekspektasi pajak ${expTax34})`);
  const t1UsdA = (await G1.get('/api/me')).data.citizen.usd;
  const t2UsdA = (await G2.get('/api/me')).data.citizen.usd;
  const treasA = (await G1.get('/api/country')).data.country.treasury_usd;
  check('Pemilik dipotong GROSS 100 (bukan cetak)', Math.abs(t1UsdA - (t1UsdB - L34(100))) < 0.01, `pemilik ${t1UsdB} -> ${t1UsdA}`);
  check('Pekerja terima NET (bukan gross)', Math.abs(t2UsdA - (t2UsdB + L34(expNet34))) < 0.01, `pekerja ${t2UsdB} -> ${t2UsdA} (net ${expNet34})`);
  check('Pajak masuk kas negara pekerja', Math.abs(treasA - (treasB + expTax34)) < 0.01, `kas ${treasB} -> ${treasA}`);
  check('Pemilik dapat bonus material +50 Besi Mentah', r.data.companyBonus?.qty === 50 && r.data.companyBonus?.product === 'Besi Mentah', JSON.stringify(r.data.companyBonus));
  check('Catatan shift: gaji dibayar dari uang pemilik', /dibayar dari uang pemilik/.test(r.data.note || ''), r.data.note);
  const besiId34 = dbS34.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
  const besiT1a = dbS34.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM inventory WHERE citizen_id = ? AND commodity_id = ?').get(meG1.citizen.id, besiId34).q;
  check('Bonus material benar-benar di inventaris PEMILIK', Number(besiT1a) >= 50, `qty=${besiT1a}`);

  // --- (d) Pemilik tidak mampu bayar: shift gagal rapi, tidak ada yang berubah.
  dbS34.prepare('UPDATE citizens SET usd = ?, energy = 100 WHERE id = ?').run(L34(50), meG1.citizen.id);
  dbS34.prepare('UPDATE citizens SET energy = 100 WHERE id = ?').run(meG2.citizen.id);
  const t2UsdBeforeFail = (await G2.get('/api/me')).data.citizen.usd;
  r = await G2.post('/api/jobs/shift');
  check('Pemilik saldo 50 < gaji 100: shift → 400 "tidak mampu membayar"', r.status === 400 && /tidak mampu membayar/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  const t2AfterFail = (await G2.get('/api/me')).data.citizen;
  const t1AfterFail = (await G1.get('/api/me')).data.citizen;
  check('Shift gagal: USD pekerja + energi pekerja + USD pemilik TIDAK berubah', Math.abs(t2AfterFail.usd - t2UsdBeforeFail) < 0.01 && t2AfterFail.energy === 100 && Math.abs(t1AfterFail.usd - L34(50)) < 0.01, `pekerja usd=${t2AfterFail.usd} energi=${t2AfterFail.energy} pemilik usd=${t1AfterFail.usd}`);
  dbS34.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(L34(10000), meG1.citizen.id);

  // --- (e) Pemilik bekerja di perusahaannya sendiri: net nol, bonus tetap jalan.
  r = await G1.post('/api/jobs/apply', { job_id: jobFixed34 });
  check('G1 (pemilik) melamar lowongan sendiri', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const t1UsdB2 = (await G1.get('/api/me')).data.citizen.usd;
  r = await G1.post('/api/jobs/shift');
  check('Pemilik shift di perusahaan sendiri: 200, net 0, pajak 0', r.status === 200 && r.data.net === 0 && r.data.tax === 0, `status=${r.status} net=${r.data.net} tax=${r.data.tax} ${r.data.error || ''}`);
  const t1UsdA2 = (await G1.get('/api/me')).data.citizen.usd;
  check('Pemilik kerja sendiri: USD TIDAK berubah (tidak ada transfer)', Math.abs(t1UsdA2 - t1UsdB2) < 0.01, `pemilik ${t1UsdB2} -> ${t1UsdA2}`);
  check('Pemilik kerja sendiri: bonus material +50 Besi tetap jalan', r.data.companyBonus?.qty === 50 && r.data.companyBonus?.product === 'Besi Mentah', JSON.stringify(r.data.companyBonus));
  check('Catatan shift pemilik: "perusahaan sendiri"', /perusahaan sendiri/.test(r.data.note || ''), r.data.note);

  // --- (f) Shift bagi hasil: pekerja dapat barang, pemilik membayar nilainya.
  const meG3 = (await G3.get('/api/me')).data;
  dbS34.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(capital34, capital34, meG3.citizen.id);
  r = await G3.post('/api/jobs/apply', { job_id: jobShare34 });
  check('G3 melamar lowongan bagi hasil Tambang 34', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const besiRef34 = dbS34.prepare("SELECT ref_usd FROM commodities WHERE name = 'Besi Mentah'").get().ref_usd;
  const expShareUnits = Math.floor(100 * 0.9 / besiRef34);
  const expShareCost = Math.round(expShareUnits * besiRef34 * 100) / 100;
  const t1UsdB3 = (await G1.get('/api/me')).data.citizen.usd;
  const t3UsdB = (await G3.get('/api/me')).data.citizen.usd;
  r = await G3.post('/api/jobs/shift');
  check('G3 shift bagi hasil: 200', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('Bagi hasil: pekerja dapat barang (90% × gaji / harga acuan)', r.data.goodsQty === expShareUnits && r.data.goodsName === 'Besi Mentah', `goods=${r.data.goodsQty}×${r.data.goodsName} (ekspektasi ${expShareUnits})`);
  const t1UsdA3 = (await G1.get('/api/me')).data.citizen.usd;
  const t3UsdA = (await G3.get('/api/me')).data.citizen.usd;
  check('Bagi hasil: pemilik membayar nilai barang (bukan cetak)', Math.abs(t1UsdA3 - (t1UsdB3 - L34(expShareCost))) < 0.01, `pemilik ${t1UsdB3} -> ${t1UsdA3} (biaya ${expShareCost})`);
  check('Bagi hasil: USD pekerja berkurang sebesar pajak upah natura (v7.0.1)', Math.abs((t3UsdB - t3UsdA) - L34(Number(r.data.tax || 0))) < 0.01, `pekerja ${t3UsdB} -> ${t3UsdA} pajak=${r.data.tax}`);
  const besiT3 = dbS34.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM inventory WHERE citizen_id = ? AND commodity_id = ?').get(meG3.citizen.id, besiId34).q;
  check('Bagi hasil: barang benar-benar di inventaris PEKERJA', Number(besiT3) === expShareUnits, `qty=${besiT3}`);
  check('Bagi hasil: pemilik juga dapat bonus +50 Besi', r.data.companyBonus?.qty === 50 && r.data.companyBonus?.product === 'Besi Mentah', JSON.stringify(r.data.companyBonus));

  // --- (f2) Bagi hasil saat pemilik tidak mampu bayar nilai barangnya.
  dbS34.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(L34(1), meG1.citizen.id);
  dbS34.prepare('UPDATE citizens SET energy = 100 WHERE id = ?').run(meG3.citizen.id);
  r = await G3.post('/api/jobs/shift');
  check('Bagi hasil, pemilik saldo 1: shift → 400 "tidak mampu membayar"', r.status === 400 && /tidak mampu membayar/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  const t3AfterFail2 = (await G3.get('/api/me')).data.citizen;
  check('Bagi hasil gagal: energi pekerja tetap 100, tidak ada barang', t3AfterFail2.energy === 100, `energi=${t3AfterFail2.energy}`);
  dbS34.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(L34(10000), meG1.citizen.id);

  // --- (f3) Bagi hasil Pabrik: tanpa stok bahan → gagal; dengan stok 12 Besi
  // → 5× Bahan Bangunan (90/17,85) dari 10 Besi + bonus 1× dari 2 Besi sisa.
  r = await G1.post('/api/companies', { type: 'factory', name: 'Pabrik 34', resource: 'Bahan Bangunan' });
  check('G1 mendirikan Pabrik (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik34Id = r.data.companyId;
  r = await G1.post(`/api/companies/${pabrik34Id}/job`, { title: 'Bagi Hasil Pabrik 34', salary: await localPrice(G1, 100), salary_type: 'share', seats: 4 });
  check('Buka lowongan bagi hasil Pabrik', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  const jobShareFab34 = r.data.jobId;
  r = await G3.post('/api/jobs/apply', { job_id: jobShareFab34 });
  check('G3 pindah ke lowongan bagi hasil Pabrik', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await G3.post('/api/jobs/shift');
  check('Bagi hasil Pabrik tanpa stok: shift → 400 "kehabisan bahan"', r.status === 400 && /kehabisan bahan/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  dbS34.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(meG1.citizen.id, besiId34, 10, 10);
  r = await G1.post(`/api/companies/${pabrik34Id}/stock`, { commodity: 'Besi Mentah', qty: 12 });
  check('Pemilik isi stok Pabrik: 12 Besi', r.status === 200 && r.data.stock?.[0]?.qty === 12, `status=${r.status} ${r.data.error || ''}`);
  const bbRef34 = dbS34.prepare("SELECT ref_usd FROM commodities WHERE name = 'Bahan Bangunan'").get().ref_usd;
  const expFabUnits = Math.min(Math.floor(100 * 0.9 / bbRef34), Math.floor(12 / 2));
  const expFabCost = Math.round(expFabUnits * bbRef34 * 100) / 100;
  const t1UsdB4 = (await G1.get('/api/me')).data.citizen.usd;
  r = await G3.post('/api/jobs/shift');
  check('Bagi hasil Pabrik dengan stok: 200', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('Bagi hasil Pabrik: unit dibatasi stok (5, bukan 40+)', r.data.goodsQty === expFabUnits && r.data.goodsName === 'Bahan Bangunan', `goods=${r.data.goodsQty}×${r.data.goodsName} (ekspektasi ${expFabUnits})`);
  const t1UsdA4 = (await G1.get('/api/me')).data.citizen.usd;
  check('Bagi hasil Pabrik: pemilik membayar nilai barang', Math.abs(t1UsdA4 - (t1UsdB4 - L34(expFabCost))) < 0.01, `pemilik ${t1UsdB4} -> ${t1UsdA4} (biaya ${expFabCost})`);
  check('Bagi hasil Pabrik: bonus 1× Bahan Bangunan dari sisa stok', r.data.companyBonus?.qty === 1 && r.data.companyBonus?.product === 'Bahan Bangunan', JSON.stringify(r.data.companyBonus));
  const fabStock = (await G1.get('/api/companies')).data.companies.find((x) => x.id === pabrik34Id);
  check('Stok Pabrik habis setelah shift (10 dipakai barang + 2 dipakai bonus)', ((fabStock?.stock || []).find((s) => s.commodity === 'Besi Mentah')?.qty || 0) === 0, JSON.stringify(fabStock?.stock));

  // --- (g) Lowongan ADMIN tidak terpengaruh aturan upah perusahaan.
  const meG4 = (await G4.get('/api/me')).data;
  const jobsT4 = (await G4.get('/api/jobs')).data;
  const adminT4 = jobsT4.jobs.find((j) => j.is_admin);
  dbS34.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(adminT4.region_id, meG4.citizen.id);
  r = await G4.post('/api/jobs/apply', { job_id: adminT4.id });
  check('G4 melamar lowongan ADMIN', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const t4UsdB = (await G4.get('/api/me')).data.citizen.usd;
  r = await G4.post('/api/jobs/shift');
  check('Shift ADMIN tetap dibayar BAHAN MENTAH (bukan USD pemilik)', r.status === 200 && (r.data.goodsQty || 0) > 0, `status=${r.status} goods=${r.data.goodsQty} ${r.data.error || ''}`);
  const t4UsdA = (await G4.get('/api/me')).data.citizen.usd;
  // v7.0.48: pajak upah natura (r.data.tax, acuan USD) dipotong dari saldo
  // lokal pekerja — G4 domisili di wilayah registrasi (bukan region ADMIN).
  const rateG4 = dbS34.prepare('SELECT exchange_rate FROM regions WHERE id = (SELECT home_region_id FROM citizens WHERE id = ?)').get(meG4.citizen.id).exchange_rate;
  check('Shift ADMIN: USD pekerja berkurang sebesar pajak upah natura (v7.0.1)', Math.abs((t4UsdB - t4UsdA) - round2(Number(r.data.tax || 0) * 18300 / rateG4)) < 0.01, `pekerja ${t4UsdB} -> ${t4UsdA} pajak=${r.data.tax}`);
  dbS34.close();

  console.log('\n[35] v5.0.1 — Bagikan artikel ke chat + lowongan duplikat ditolak (laporan Vincent)');
  const H1 = new Client(); const H2 = new Client();
  H1.extraHeaders = { 'X-Forwarded-For': '127.0.0.71' };
  H2.extraHeaders = { 'X-Forwarded-For': '127.0.0.72' };
  r = await H1.post('/api/auth/register', { email: 'h1@test.local', password: 'rahasia123', username: 'h_satu' });
  check('H1 terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await H2.post('/api/auth/register', { email: 'h2@test.local', password: 'rahasia123', username: 'h_dua' });
  check('H2 terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  const dbS35 = new DatabaseSync(DB_PATH);
  const meH1 = (await H1.get('/api/me')).data.citizen;
  const meH2 = (await H2.get('/api/me')).data.citizen;
  dbS35.prepare('UPDATE citizens SET gold = 1000, usd = ? WHERE id = ?').run(toLocal(10000), meH1.id);
  seedBuildMaterials(dbS35, meH1.id, 100); // v6.0.31: bahan konstruksi pendirian
  // H2 tinggal di wilayah H1 supaya bisa melamar lowongan perusahaan H1.
  dbS35.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(meH1.region_id, meH1.region_id, meH2.id);
  r = await H1.post('/api/press/newspaper', { name: 'Koran H1' });
  check('H1 mendirikan koran', r.status === 200 && !!r.data.newspaperId, `status=${r.status} ${r.data.error || ''}`);
  const npH = r.data.newspaperId;
  r = await H1.post('/api/press/articles', { newspaper_id: npH, title: 'Berita H1 Penting', content: 'Isi artikel H1 yang cukup panjang untuk lolos validasi minimal dua puluh karakter.', topic: 'Pengumuman' });
  check('H1 menerbitkan artikel', r.status === 200 && !!r.data.articleId, `status=${r.status} ${r.data.error || ''}`);
  const artH = r.data.articleId;
  r = await H1.post('/api/chat/global', { content: 'Baca artikel ini: Berita H1 Penting', article_id: artH });
  check('Bagikan artikel ke Global: 200', r.status === 200 && !!r.data.messageId, `status=${r.status} ${r.data.error || ''}`);
  r = await H1.get('/api/chat/global');
  const sharedH = (r.data.messages || []).find((m) => m.article_id === artH);
  check('Pesan share ada di Global + pratinjau (article_id + judul)', !!sharedH && sharedH.article_title === 'Berita H1 Penting', sharedH ? `judul=${sharedH.article_title}` : 'pesan tidak ditemukan');
  r = await H1.post('/api/chat/global', { content: 'Baca artikel ini: Berita H1 Penting', article_id: artH });
  check('Bagikan lagi <5 detik: 400 cooldown', r.status === 400 && /Tunggu sebentar/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await H1.post('/api/chat/global', { content: 'Baca artikel ini: Hantu', article_id: 999999 });
  check('Bagikan artikel tak ada: 400 "Artikel tidak ditemukan." (bukan diam-diam tanpa pratinjau)', r.status === 400 && /Artikel tidak ditemukan/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await H1.post('/api/companies', { type: 'resource', name: 'PT H1', resource: 'Besi Mentah' });
  check('H1 mendirikan perusahaan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const coH = r.data.companyId;
  r = await H1.post(`/api/companies/${coH}/job`, { title: 'Kerja', salary: await localPrice(H1, 100), salary_type: 'fixed', seats: 4 });
  check('Buka lowongan Kerja $100', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  const jobH1 = r.data.jobId;
  r = await H1.post(`/api/companies/${coH}/job`, { title: 'Kerja', salary: await localPrice(H1, 100), salary_type: 'fixed', seats: 4 });
  check('Buka lowongan identik: 400 sudah terbuka', r.status === 400 && /sudah terbuka/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await H1.post(`/api/companies/${coH}/job`, { title: 'Kerja', salary: await localPrice(H1, 150), salary_type: 'fixed', seats: 4 });
  check('Buka lowongan judul sama gaji beda: 200', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  const jobH2 = r.data.jobId;
  r = await H1.patch(`/api/jobs/${jobH2}`, { salary: await localPrice(H1, 100) });
  check('Edit upah jadi duplikat lowongan terbuka: 400', r.status === 400 && /sama dengan/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await H1.patch(`/api/jobs/${jobH2}`, { salary: await localPrice(H1, 120) });
  check('Edit upah jadi 120 (tidak duplikat): 200', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await H2.post('/api/jobs/apply', { job_id: jobH1 });
  check('H2 melamar lowongan pertama (pemegang tidak boleh hilang saat dedup)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const jobsAfter = (await H1.get('/api/jobs')).data.jobs || [];
  check('Lowongan pertama tetap ada setelah H2 melamar', jobsAfter.some((j) => j.id === jobH1), `jobH1=${jobH1}`);
  dbS35.close();

  console.log('\n[36] v5.2.0 — Tutorial awal: overlay pemain baru, skip, simpan server');
  const tut = new Client();
  // IP berbeda (seperti H1/H2 di [35]): registrasi dibatasi per IP —
  // tanpa ini, pendaftaran ke-40+ dari 127.0.0.1 kena 429.
  tut.extraHeaders = { 'X-Forwarded-For': '127.0.0.73' };
  r = await tut.post('/api/auth/register', { email: 'tut1@test.local', password: 'rahasia123', username: 'tut_satu' });
  check('tut terdaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meTut = (await tut.get('/api/me')).data.citizen;
  check('Warga baru: /api/me tutorial_done = 0', meTut?.tutorial_done === 0, `tutorial_done=${meTut?.tutorial_done}`);
  r = await tut.post('/api/tutorial/done', { via: 'skip' });
  check('POST /api/tutorial/done (skip): 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const meTut2 = (await tut.get('/api/me')).data.citizen;
  check('Sesudah skip: /api/me tutorial_done = 1', meTut2?.tutorial_done === 1, `tutorial_done=${meTut2?.tutorial_done}`);
  r = await tut.post('/api/tutorial/done', { via: 'complete' });
  check('POST /api/tutorial/done kedua: 200 (idempotent)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const tutAnon = new Client();
  r = await tutAnon.post('/api/tutorial/done', {});
  check('POST /api/tutorial/done tanpa login: 401', r.status === 401, `status=${r.status}`);

  console.log('\n[37] v5.3.0 — Banner iklan berhadiah (+15, tanpa batas harian, lihat 10 detik)');
  // Server e2e di-boot dengan ADSENSE_BANNER_SLOT test (lihat startServer).
  r = await A.get('/api/me');
  const bannerMe = r.data.ads?.banner || {};
  check('Banner aktif di /api/me (enabled + slot + hadiah 15 + provider adsense + zona Monetag + view 10 dtk)',
    bannerMe.enabled === true && bannerMe.slot === 'e2e-test-banner-slot' && bannerMe.rewardGold === 15 && bannerMe.provider === 'adsense' && bannerMe.monetagZone === '12375708' && bannerMe.viewMs === 10000 && bannerMe.dailyCap === undefined, JSON.stringify(bannerMe));
  const goldB0 = r.data.citizen.gold;
  r = await A.post('/api/ads/banner/start');
  check('POST /api/ads/banner/start memberi token 64 hex (tanpa remainingToday — cap dihapus)',
    r.status === 200 && typeof r.data.token === 'string' && r.data.token.length === 64 && r.data.remainingToday === undefined,
    `status=${r.status} remaining=${r.data.remainingToday}`);
  const btok1 = r.data.token;
  // Klaim langsung (belum 10 detik terlihat) ditolak.
  r = await A.post('/api/ads/banner/reward', { token: btok1 });
  check('Klaim banner sebelum 10 detik ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Mundurkan expires_at 11 detik (simulasi banner terlihat 11 detik) +
  // mundurkan granted_at (jeda 30 detik sejak grant terakhir di [30]).
  {
    const dbB = new DatabaseSync(DB_PATH);
    dbB.prepare('UPDATE ad_tokens SET expires_at = expires_at - 11000 WHERE token = ?').run(btok1);
    dbB.prepare('UPDATE ad_rewards SET granted_at = ? WHERE citizen_id = ?').run(Date.now() - 60000, adsId);
    dbB.close();
  }
  r = await A.post('/api/ads/banner/reward', { token: btok1 });
  check('Klaim banner setelah 10 detik: +15 emas, tanpa batas harian',
    r.status === 200 && r.data.reward?.gold === 15 && r.data.remainingToday === undefined, `status=${r.status} ${r.data.error || ''}`);
  r = await A.get('/api/me');
  check('Saldo emas naik 15 (banner)', r.data.citizen.gold === goldB0 + 15, `${goldB0}→${r.data.citizen.gold}`);
  // Token dipakai 2× ditolak.
  r = await A.post('/api/ads/banner/reward', { token: btok1 });
  check('Token banner dipakai 2× ditolak', r.status === 400, `status=${r.status}`);
  // Token video tidak bisa ditukar hadiah banner, dan sebaliknya.
  r = await A.post('/api/ads/start');
  const vtok = r.data.token;
  r = await A.post('/api/ads/banner/reward', { token: vtok });
  check('Token video di endpoint banner ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await A.post('/api/ads/banner/start');
  const btok2 = r.data.token;
  r = await A.post('/api/ads/reward', { token: btok2 });
  check('Token banner di endpoint video ditolak', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // TANPA batas harian (29 Nov 2026, perintah pemilik): grant ke-2..ke-11
  // semuanya berhasil — yang dulu dibatasi 10×/hari kini tanpa batas
  // (jeda 30 detik dilewati dengan memundurkan granted_at; waktu lihat
  // dilewati dengan memundurkan expires_at token 11 detik).
  {
    const dbB = new DatabaseSync(DB_PATH);
    let okCount = 0;
    for (let i = 0; i < 10; i++) {
      const st = await A.post('/api/ads/banner/start');
      dbB.prepare('UPDATE ad_rewards SET granted_at = ? WHERE citizen_id = ?').run(Date.now() - 60000, adsId);
      dbB.prepare('UPDATE ad_tokens SET expires_at = expires_at - 11000 WHERE token = ?').run(st.data.token);
      const rw = await A.post('/api/ads/banner/reward', { token: st.data.token });
      if (rw.status === 200 && rw.data.reward?.gold === 15) okCount++;
      else { check(`Grant banner #${i + 2} berhasil`, false, `status=${rw.status} ${rw.data.error || ''}`); break; }
    }
    check('Grant banner ke-2 sampai ke-11 berhasil (tanpa batas harian)', okCount === 10, `berhasil ${okCount}/10`);
    const nB = dbB.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE citizen_id = ? AND kind = 'banner'").get(adsId);
    check('Tabel audit mencatat 11 grant banner (kind=banner)', Number(nB.n) === 11, `n=${nB.n}`);
    const nV = dbB.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE citizen_id = ? AND kind = 'video'").get(adsId);
    check('Grant video tetap tercatat kind=video (7 baris dari [30])', Number(nV.n) === 7, `n=${nV.n}`);
    dbB.close();
  }

  console.log('\n[38] v5.5.0 — Lupa Password: minta → ACC admin → masuk sekali pakai → password baru');
  // Pemain baru WR (IP sendiri lewat X-Forwarded-For — registrasi dibatasi
  // 20/IP/24 jam, pola [23b]/[28]).
  const WR = new Client();
  WR.extraHeaders = { 'X-Forwarded-For': '127.0.0.201' };
  r = await WR.post('/api/auth/register', { email: 'lupa@test.local', password: 'lama12345', username: 'warga_lupa' });
  check('WR mendaftar (lupa@test.local)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const wrId = r.data.user?.id;
  r = await WR.post('/api/auth/login', { email: 'lupa@test.local', password: 'lama12345' });
  check('WR login dengan password lama berhasil', r.status === 200 && r.data.ok);
  // Email TIDAK terdaftar: balasan generik, tanpa baris di DB (tidak bocor).
  const anon = new Client();
  r = await anon.post('/api/auth/forgot-password', { email: 'tidakada@test.local' });
  check('Forgot email tak dikenal: 200 + pesan generik', r.status === 200 && typeof r.data.message === 'string' && r.data.message.length > 0, `status=${r.status}`);
  const genericMsg = r.data.message;
  // Minta reset (dengan keterangan) → pesan generik yang SAMA persis.
  r = await WR.post('/api/auth/forgot-password', { email: 'lupa@test.local', note: 'warga_lupa, lahir di Kepulauan Riau' });
  check('Forgot email terdaftar: pesan generik identik (tidak bocor)', r.status === 200 && r.data.message === genericMsg, `status=${r.status}`);
  // Minta 2× (masih aktif) → tetap generik, TIDAK duplikat baris.
  r = await WR.post('/api/auth/forgot-password', { email: 'lupa@test.local' });
  check('Forgot duplikat saat aktif: tetap generik', r.status === 200 && r.data.message === genericMsg);
  {
    const dbW = new DatabaseSync(DB_PATH);
    const n = dbW.prepare('SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ?').get(wrId);
    check('Satu baris permintaan aktif (tidak duplikat)', Number(n.n) === 1, `n=${n.n}`);
    dbW.close();
  }
  r = await anon.get('/api/auth/forgot-password/status?email=lupa@test.local');
  check('Status sebelum ACC: approved=false', r.status === 200 && r.data.approved === false, JSON.stringify(r.data));
  r = await anon.post('/api/auth/reset-login', { email: 'lupa@test.local' });
  check('Reset-login sebelum ACC ditolak (400)', r.status === 400, `status=${r.status}`);
  // Admin melihat permintaan di kotak masuk (digabung ke tiket).
  r = await ADM.get('/api/admin/tickets');
  const prRow = (r.data.tickets || []).find((t) => t.kind === 'password_reset' && t.username === 'warga_lupa');
  check('Permintaan muncul di kotak masuk admin (kind password_reset, status baru)', !!prRow && prRow.status === 'baru' && prRow.resetStatus === 'menunggu', prRow ? `id=${prRow.id} status=${prRow.status}` : 'tidak ketemu');
  r = await ADM.get('/api/admin/password-resets');
  check('Admin: daftar permintaan reset berisi 1 pending', r.status === 200 && r.data.requests?.length === 1 && r.data.requests[0].status === 'pending', `n=${r.data.requests?.length}`);
  const prId = r.data.requests[0].id;
  r = await B.post(`/api/admin/password-resets/${prId}/decide`, { decision: 'accept' });
  check('Non-admin: putuskan reset ditolak 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post(`/api/admin/password-resets/${prId}/decide`, { decision: 'mungkin' });
  check('Admin: keputusan tidak valid ditolak 400', r.status === 400, `status=${r.status}`);
  // Admin TOLAK dulu → status tetap false, reset-login tetap 400.
  r = await ADM.post(`/api/admin/password-resets/${prId}/decide`, { decision: 'reject' });
  check('Admin TOLAK permintaan', r.status === 200 && r.data.status === 'rejected', `status=${r.status}`);
  r = await anon.get('/api/auth/forgot-password/status?email=lupa@test.local');
  check('Status setelah TOLAK: approved=false', r.data.approved === false);
  r = await anon.post('/api/auth/reset-login', { email: 'lupa@test.local' });
  check('Reset-login setelah TOLAK ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/password-resets/${prId}/decide`, { decision: 'accept' });
  check('Putusan ganda pada permintaan yang sudah diputus ditolak (400)', r.status === 400, `status=${r.status}`);
  // Minta lagi (permintaan lama sudah diputus → boleh baris baru) → ACC.
  r = await WR.post('/api/auth/forgot-password', { email: 'lupa@test.local' });
  check('Minta lagi setelah ditolak: 200 generik', r.status === 200 && r.data.message === genericMsg);
  r = await ADM.get('/api/admin/password-resets');
  const prId2 = r.data.requests.find((x) => x.status === 'pending')?.id;
  check('Permintaan kedua tercatat pending', !!prId2, `id=${prId2}`);
  r = await ADM.post(`/api/admin/password-resets/${prId2}/decide`, { decision: 'accept' });
  check('Admin ACC permintaan kedua', r.status === 200 && r.data.status === 'approved', `status=${r.status}`);
  r = await anon.get('/api/auth/forgot-password/status?email=lupa@test.local');
  check('Status setelah ACC: approved=true', r.data.approved === true, JSON.stringify(r.data));
  r = await anon.post('/api/auth/reset-login', { email: 'salah@test.local' });
  check('Reset-login email lain ditolak (400)', r.status === 400, `status=${r.status}`);
  // Masuk sekali pakai (klien baru, tanpa sesi lama).
  const WR2 = new Client();
  r = await WR2.post('/api/auth/reset-login', { email: 'lupa@test.local' });
  check('Reset-login setelah ACC: 200 + mustChangePassword', r.status === 200 && r.data.mustChangePassword === true, `status=${r.status}`);
  r = await WR2.get('/api/auth/me');
  check('Sesi reset-login: /api/auth/me pw_reset_required=true', r.data.user?.pw_reset_required === true, JSON.stringify(r.data.user));
  // Token sekali pakai: klik kedua gagal.
  r = await anon.post('/api/auth/reset-login', { email: 'lupa@test.local' });
  check('Reset-login kedua (token sudah dipakai) ditolak (400)', r.status === 400, `status=${r.status}`);
  // Atur password baru: validasi dulu, lalu berhasil.
  r = await WR2.post('/api/auth/reset-password', { password: 'baru12345', password_confirm: 'beda12345' });
  check('Reset password konfirmasi beda ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await WR2.post('/api/auth/reset-password', { password: 'abc' });
  check('Reset password terlalu pendek ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await WR2.post('/api/auth/reset-password', { password: 'baru12345', password_confirm: 'baru12345' });
  check('Reset password baru berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await WR2.get('/api/auth/me');
  check('Setelah reset: pw_reset_required=false', r.data.user?.pw_reset_required === false, JSON.stringify(r.data.user));
  r = await WR2.post('/api/auth/reset-password', { password: 'lagi12345' });
  check('Reset password tanpa flag reset ditolak (400)', r.status === 400, `status=${r.status}`);
  // Login lama gagal, login baru berhasil.
  const WR3 = new Client();
  r = await WR3.post('/api/auth/login', { email: 'lupa@test.local', password: 'lama12345' });
  check('Login password LAMA setelah reset ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await WR3.post('/api/auth/login', { email: 'lupa@test.local', password: 'baru12345' });
  check('Login password BARU setelah reset berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  // Kedaluwarsa: permintaan ketiga di-ACC lalu expires_at dimundurkan.
  r = await WR.post('/api/auth/forgot-password', { email: 'lupa@test.local' });
  check('Permintaan ketiga: 200 generik', r.status === 200 && r.data.message === genericMsg);
  r = await ADM.get('/api/admin/password-resets');
  const prId3 = r.data.requests.find((x) => x.status === 'pending')?.id;
  r = await ADM.post(`/api/admin/password-resets/${prId3}/decide`, { decision: 'accept' });
  check('Admin ACC permintaan ketiga', r.status === 200 && r.data.status === 'approved');
  {
    const dbW = new DatabaseSync(DB_PATH);
    dbW.prepare("UPDATE password_resets SET expires_at = ? WHERE id = ?").run(Date.now() - 1000, prId3);
    dbW.close();
  }
  r = await anon.get('/api/auth/forgot-password/status?email=lupa@test.local');
  check('Status setelah kedaluwarsa: approved=false', r.data.approved === false, JSON.stringify(r.data));
  r = await anon.post('/api/auth/reset-login', { email: 'lupa@test.local' });
  check('Reset-login setelah kedaluwarsa ditolak (400)', r.status === 400, `status=${r.status}`);
  // Jejak audit di admin_actions: 2 ACC + 1 TOLAK.
  {
    const dbW = new DatabaseSync(DB_PATH);
    const acc = dbW.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE action = 'password_reset_accept'").get();
    const rej = dbW.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE action = 'password_reset_reject'").get();
    check('Log admin: 2 accept tercatat', Number(acc.n) === 2, `n=${acc.n}`);
    check('Log admin: 1 reject tercatat', Number(rej.n) === 1, `n=${rej.n}`);
    dbW.close();
  }

  console.log('\n[39] v5.6.0 — Manajemen partai: detail, sekretaris, lamaran');
  const PL = new Client(); const PM = new Client(); const PS = new Client();
  const PP = new Client(); const PO = new Client(); const PQ = new Client();
  // Batas daftar 20/IP/24 jam sudah habis oleh 20 pendaftaran 127.0.0.1
  // di section sebelumnya — pemain tambahan memakai IP berbeda lewat
  // X-Forwarded-For (pola yang sama seperti [23b]/[28]/[5b]).
  [PL, PM, PS, PP, PO, PQ].forEach((c, i) => { c.extraHeaders = { 'X-Forwarded-For': '127.0.0.' + (21 + i) }; });
  const partyUsers = [
    [PL, 'ketua@test.local', 'ketua_partai'], [PM, 'anggota@test.local', 'anggota_partai'],
    [PS, 'sekretaris@test.local', 'sekretaris_partai'], [PP, 'pelamar@test.local', 'pelamar_partai'],
    [PO, 'luar@test.local', 'luar_partai'], [PQ, 'pelamar2@test.local', 'pelamar2_partai'],
  ];
  const partyIds = {};
  for (const [c, email, username] of partyUsers) {
    r = await c.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`Daftar ${username}`, r.status === 200 && r.data.ok, `status=${r.status}`);
    partyIds[username] = (await c.get('/api/me')).data.citizen.id;
  }
  {
    const dbP = new DatabaseSync(DB_PATH);
    dbP.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(partyIds.ketua_partai);
    dbP.close();
  }
  r = await PL.post('/api/parties', { name: 'Partai Manajemen', tag: 'MNJ', ideology: 'Progresif', type: 'application' });
  check('Ketua dirikan partai (lamaran)', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  const partyId = r.data.partyId;
  r = await PL.get(`/api/parties/${partyId}`);
  check('Detail partai: 200, ketua + 1 member, myRole leader, pending kosong',
    r.status === 200 && r.data.party.name === 'Partai Manajemen' && r.data.members.length === 1
    && r.data.members[0].role === 'leader' && r.data.myRole === 'leader' && r.data.pending.length === 0,
    JSON.stringify(r.data.party));
  r = await PM.post(`/api/parties/${partyId}/join`, {});
  check('Anggota lamar (application → pending)', r.status === 200 && r.data.role === 'pending', `status=${r.status} role=${r.data.role}`);
  r = await PL.post(`/api/parties/${partyId}/approve`, { citizen_id: partyIds.anggota_partai });
  check('Ketua setujui lamaran anggota', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PS.post(`/api/parties/${partyId}/join`, {});
  check('Calon sekretaris lamar (pending)', r.status === 200 && r.data.role === 'pending');
  r = await PL.post(`/api/parties/${partyId}/approve`, { citizen_id: partyIds.sekretaris_partai });
  check('Ketua setujui lamaran calon sekretaris', r.status === 200 && r.data.ok);
  r = await PP.post(`/api/parties/${partyId}/join`, {});
  check('Pelamar lamar (pending)', r.status === 200 && r.data.role === 'pending');
  r = await PM.post(`/api/parties/${partyId}/approve`, { citizen_id: partyIds.pelamar_partai });
  check('Anggota biasa TIDAK bisa menyetujui lamaran (403)', r.status === 403, `status=${r.status}`);
  r = await PS.post(`/api/parties/${partyId}/approve`, { citizen_id: partyIds.pelamar_partai });
  check('Calon sekretaris (belum diangkat) TIDAK bisa menyetujui (403)', r.status === 403, `status=${r.status}`);
  r = await PM.post(`/api/parties/${partyId}/secretary`, { citizen_id: partyIds.sekretaris_partai, action: 'appoint' });
  check('Anggota biasa TIDAK bisa mengangkat sekretaris (403)', r.status === 403, `status=${r.status}`);
  r = await PL.post(`/api/parties/${partyId}/secretary`, { citizen_id: partyIds.sekretaris_partai, action: 'appoint' });
  check('Ketua angkat anggota jadi sekretaris', r.status === 200 && r.data.role === 'secretary', `status=${r.status}`);
  r = await PL.get('/api/parties');
  check('GET /api/parties (mine): members berisi sekretaris',
    (r.data.members || []).some((m) => m.role === 'secretary' && m.username === 'sekretaris_partai'), JSON.stringify(r.data.members));
  r = await PS.post(`/api/parties/${partyId}/approve`, { citizen_id: partyIds.pelamar_partai });
  check('Sekretaris bisa menyetujui lamaran sama seperti ketua', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PQ.post(`/api/parties/${partyId}/join`, {});
  check('Pelamar kedua lamar (pending)', r.status === 200 && r.data.role === 'pending');
  r = await PS.post(`/api/parties/${partyId}/reject`, { citizen_id: partyIds.pelamar2_partai });
  check('Sekretaris bisa menolak lamaran', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PQ.post(`/api/parties/${partyId}/join`, {});
  check('Setelah ditolak, pelamar bisa melamar lagi (pending)', r.status === 200 && r.data.role === 'pending', `status=${r.status}`);
  r = await PL.post(`/api/parties/${partyId}/secretary`, { citizen_id: partyIds.sekretaris_partai, action: 'remove' });
  check('Ketua copot sekretaris (kembali jadi anggota)', r.status === 200 && r.data.role === 'member', `status=${r.status}`);
  r = await PS.post(`/api/parties/${partyId}/approve`, { citizen_id: partyIds.pelamar2_partai });
  check('Mantan sekretaris TIDAK bisa lagi menyetujui (403)', r.status === 403, `status=${r.status}`);
  r = await PL.post(`/api/parties/${partyId}/secretary`, { citizen_id: partyIds.ketua_partai, action: 'appoint' });
  check('Ketua tidak bisa mengangkat dirinya jadi sekretaris (400)', r.status === 400, `status=${r.status}`);
  r = await PL.post(`/api/parties/${partyId}/secretary`, { citizen_id: partyIds.luar_partai, action: 'appoint' });
  check('Angkat warga luar partai ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await PL.post(`/api/parties/${partyId}/secretary`, { citizen_id: partyIds.anggota_partai, action: 'naikkan' });
  check('Aksi sekretaris tidak dikenal ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await PL.post(`/api/parties/${partyId}/reject`, { citizen_id: partyIds.pelamar2_partai });
  check('Ketua bisa menolak lamaran', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PO.get(`/api/parties/${partyId}`);
  check('Detail dilihat orang luar: member terlihat, pending disembunyikan, myRole null',
    r.status === 200 && r.data.members.length === 4 && r.data.pending.length === 0 && r.data.myRole === null
    && r.data.members.some((m) => m.role === 'leader') && r.data.members.some((m) => m.role === 'member'),
    `members=${r.data.members.length} pending=${r.data.pending.length} myRole=${r.data.myRole}`);
  r = await PO.get('/api/parties/999999');
  check('Detail partai tak ada ditolak (404)', r.status === 404, `status=${r.status}`);

  console.log('\n[40] v5.7.0 — Perang antar-negara, pendudukan, pemberontakan-di-jajahan, mosi nama/perang, rumus damage');
  const db40 = new DatabaseSync(DB_PATH);
  // Setup: D = presiden + Kemenhan negara 1 (Nusantara); target = negara
  // M6 (satu wilayah) dengan M6 sebagai presidennya. C ditegaskan lagi
  // sebagai anggota parlemen (PTL, 31 kursi di negara 1).
  const meM6b = (await M6.get('/api/me')).data;
  const targetRegionId = meM6b.citizen.home_region_id;
  const targetCountryId = db40.prepare('SELECT country_id FROM regions WHERE id = ?').get(targetRegionId).country_id;
  // Bersihkan perang aktif sisa seksi lama di wilayah target (mis. perang
  // tes [11] di Jakarta) supaya deklarasi perang baru bisa diuji.
  db40.prepare("UPDATE wars SET status = 'ended', winner = 'defender' WHERE region_id = ? AND status = 'active'").run(targetRegionId);
  db40.prepare('UPDATE country SET president_id = ?, minister_defense = ? WHERE id = 1').run(dId, dId);
  db40.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(m6Id, targetCountryId);
  db40.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id IN (?,?)').run(dId, m6Id);
  db40.prepare('UPDATE citizens SET level = 5, gold = 500 WHERE id = ?').run(cId);
  const ptlId = db40.prepare("SELECT id FROM parties WHERE tag = 'PTL'").get()?.id;
  if (ptlId) {
    db40.prepare('DELETE FROM party_seats WHERE country_id = 1').run();
    db40.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,31)').run(ptlId, 1);
    db40.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(ptlId, cId);
  }
  // C/D/E/F harus warga negara 1: wilayah asal mereka (gRegionId dari
  // [28a]) bisa saja dibebaskan lalu didirikan negara lain di [22o]
  // (spawn acak) — pindahkan mereka ke wilayah negara 1 yang pasti.
  const home40 = db40.prepare('SELECT id FROM regions WHERE country_id = 1 AND id != ? LIMIT 1').get(nusantaraCapitalId).id;
  db40.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?,?,?)').run(home40, home40, cId, dId, eId, fId);
  const ownRegionId = db40.prepare('SELECT id FROM regions WHERE country_id = 1 AND id != ? LIMIT 1').get(nusantaraCapitalId).id;

  // --- (a) Deklarasi perang: hanya Kemenhan.
  r = await C.post('/api/wars/declare', { region_id: targetRegionId });
  check('Bukan Kemenhan tidak bisa deklarasi perang (403)', r.status === 403, `status=${r.status}`);
  r = await D.post('/api/wars/declare', { region_id: ownRegionId });
  check('Menyerang wilayah sendiri ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/wars/declare', { region_id: targetRegionId });
  check('Kemenhan deklarasi perang antar-negara (200)', r.status === 200 && !!r.data.warId, `status=${r.status} ${r.data.error || ''}`);
  const war1Id = r.data.warId;
  const war1 = db40.prepare('SELECT * FROM wars WHERE id = ?').get(war1Id);
  check('Perang baru kind=country_war + negara penyerang/bertahan tercatat', war1.kind === 'country_war' && war1.attacker_country_id === 1 && war1.defender_country_id === targetCountryId, JSON.stringify({ kind: war1.kind, a: war1.attacker_country_id, d: war1.defender_country_id }));
  r = await D.post('/api/wars/declare', { region_id: targetRegionId });
  check('Deklarasi kedua di wilayah yang sudah berperang ditolak (400)', r.status === 400, `status=${r.status}`);

  // --- (b) Aliansi memblokir serangan.
  r = await D.post(`/api/countries/${targetCountryId}/ally`, {});
  check('Presiden mengusulkan aliansi (200)', r.status === 200 && !!r.data.allianceId, `status=${r.status} ${r.data.error || ''}`);
  const allyId = r.data.allianceId;
  r = await M6.post(`/api/alliances/${allyId}/respond`, { accept: true });
  check('Presiden target menyetujui aliansi (200)', r.status === 200 && r.data.status === 'active', `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await D.post('/api/wars/declare', { region_id: targetRegionId });
  check('Menyerang negara sekutu ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post(`/api/alliances/${allyId}/dissolve`, {});
  check('Presiden membubarkan aliansi (200)', r.status === 200 && r.data.ok, `status=${r.status}`);

  // --- (c) Menang perang -> wilayah DIJAJAH.
  db40.prepare('UPDATE wars SET score_a = 100, score_d = 10, ends_at = ? WHERE id = ?').run(Date.now() - 1000, war1Id);
  await forceTick(D);
  const occ = db40.prepare('SELECT country_id, occupied_by, occupied_from FROM regions WHERE id = ?').get(targetRegionId);
  check('Penyerang menang: wilayah dijajah (occupied_by=1, occupied_from=negara asal, country_id tetap)', occ.occupied_by === 1 && occ.occupied_from === targetCountryId && occ.country_id === targetCountryId, JSON.stringify(occ));
  r = await D.get('/api/regions/' + targetRegionId);
  check('Detail wilayah menampilkan penjajah (occupied_by_name)', r.data.region?.occupied_by === 1 && r.data.region?.occupied_by_name === 'Nusantara', JSON.stringify({ by: r.data.region?.occupied_by, name: r.data.region?.occupied_by_name }));

  // --- (d) Pemberontakan: gate + pembebasan.
  // Wilayah merdeka untuk tes gate: BUKAN wilayah asal C/D/E/F (mereka
  // harus tetap bernegara untuk mosi di bawah) dan bukan ibu kota.
  const free40 = db40.prepare('SELECT id FROM regions WHERE country_id = 1 AND id NOT IN (SELECT home_region_id FROM citizens WHERE id IN (?,?,?,?)) AND id NOT IN (?,?) LIMIT 1').get(cId, dId, eId, fId, nusantaraCapitalId, ownRegionId).id;
  db40.prepare("UPDATE regions SET country_id = NULL, controller = 'bebas', controller_id = NULL WHERE id = ?").run(free40);
  r = await D.post('/api/regions/rebel', { region_id: free40 });
  check('Pemberontakan di wilayah merdeka ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await D.post('/api/regions/rebel', { region_id: ownRegionId });
  check('Pemberontakan di wilayah bernegara yang damai ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // 4 pendukung via DB + M6 sebagai pendukung ke-5 (warga wilayah jajahan).
  for (const sid of [cId, dId, eId, fId]) {
    db40.prepare('INSERT INTO war_support (region_id, citizen_id) VALUES (?,?) ON CONFLICT DO NOTHING').run(targetRegionId, sid);
  }
  r = await M6.post('/api/regions/rebel', { region_id: targetRegionId });
  check('Pemberontakan di wilayah jajahan: perang pembebasan dimulai (5 pendukung)', r.status === 200 && r.data.warStarted === true, `status=${r.status} ${JSON.stringify(r.data)}`);
  const libWar = db40.prepare("SELECT * FROM wars WHERE region_id = ? AND status = 'active' ORDER BY id DESC").get(targetRegionId);
  check('Perang pemberontakan jajahan kind=liberation, pembela=penjajah', libWar.kind === 'liberation' && libWar.defender_country_id === 1, JSON.stringify({ kind: libWar.kind, d: libWar.defender_country_id }));
  db40.prepare('UPDATE wars SET score_a = 50, score_d = 5, ends_at = ? WHERE id = ?').run(Date.now() - 1000, libWar.id);
  await forceTick(M6);
  const freed = db40.prepare('SELECT country_id, occupied_by, occupied_from FROM regions WHERE id = ?').get(targetRegionId);
  check('Pemberontak menang: wilayah dibebaskan ke negara asal', freed.occupied_by === null && freed.occupied_from === null && freed.country_id === targetCountryId, JSON.stringify(freed));

  // --- (e) Mosi nama: parlemen menetapkan nama negara.
  // v5.7.10: hanya MP yang bisa mengusulkan (dulu D presiden bisa) — C yang MP.
  r = await C.post('/api/parliament/name', { name: 'Nusantara' });
  check('Mosi nama dengan nama yang sudah dipakai ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await C.post('/api/parliament/name', { name: 'Nusantara Baru' });
  check('Mosi nama diusulkan (200, gratis — C Menteri Ekonomi)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
  const nameMotionId = r.data.motionId;
  // v5.7.15: mosi yang sedang divoting muncul di /api/me (votingMotions).
  r = await C.get('/api/me');
  check('Mosi nama muncul di /api/me votingMotions (kind=name)',
    Array.isArray(r.data.votingMotions) && r.data.votingMotions.some((m) => m.kind === 'name' && m.target === 'Nusantara Baru'),
    JSON.stringify(r.data.votingMotions));
  r = await C.post('/api/parliament/name', { name: 'Nama Lain' });
  check('Mosi nama kedua saat masih aktif ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await E.post(`/api/parliament/name/${nameMotionId}/vote`, { vote: 'yes' });
  check('Bukan anggota parlemen tidak bisa vote mosi (403)', r.status === 403, `status=${r.status}`);
  r = await C.post(`/api/parliament/name/${nameMotionId}/vote`, { vote: 'yes' });
  check('Anggota parlemen vote YA mosi nama (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // v7.0.20: mayoritas mosi = YA > 50% suara yang masuk (bukan 31 tetap).
  // 1 YA lagi + 1 TIDAK via DB (total 2 YA vs 1 TIDAK = 67%) + tutup voting.
  const voters40 = db40.prepare('SELECT id FROM citizens WHERE id != ? LIMIT 2').all(cId).map((x) => x.id);
  db40.prepare("INSERT INTO name_motion_votes (motion_id, citizen_id, vote) VALUES (?,?, 'yes') ON CONFLICT DO NOTHING").run(nameMotionId, voters40[0]);
  db40.prepare("INSERT INTO name_motion_votes (motion_id, citizen_id, vote) VALUES (?,?, 'no') ON CONFLICT DO NOTHING").run(nameMotionId, voters40[1]);
  db40.prepare('UPDATE name_motions SET yes = 2, no = 1, ends_at = ? WHERE id = ?').run(Date.now() - 1000, nameMotionId);
  await forceTick(C);
  const nm = db40.prepare('SELECT status FROM name_motions WHERE id = ?').get(nameMotionId);
  const c1name = db40.prepare('SELECT name FROM country WHERE id = 1').get();
  check('Mosi nama lolos (2 YA vs 1 TIDAK = 67% > 50%, YA < 31): status passed + nama negara berubah', nm.status === 'passed' && c1name.name === 'Nusantara Baru', JSON.stringify({ status: nm.status, name: c1name.name }));
  r = await M6.post('/api/parliament/name', { name: 'Nusantara Baru' });
  check('M6 (bukan MP) tidak bisa mengusulkan mosi nama (403)', r.status === 403, `status=${r.status}`);
  // v7.0.20: mosi GAGAL bila YA <= 50% suara yang masuk — mosi nama kedua.
  r = await C.post('/api/parliament/name', { name: 'Nama Uji Gagal' });
  check('Mosi nama kedua diusulkan (200, gratis — C Menteri Ekonomi)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
  const nameMotion2Id = r.data.motionId;
  r = await C.post(`/api/parliament/name/${nameMotion2Id}/vote`, { vote: 'yes' });
  check('Anggota parlemen vote YA mosi nama kedua (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const voters40b = db40.prepare('SELECT id FROM citizens WHERE id != ? LIMIT 2').all(cId).map((x) => x.id);
  for (const vid of voters40b) db40.prepare("INSERT INTO name_motion_votes (motion_id, citizen_id, vote) VALUES (?,?, 'no') ON CONFLICT DO NOTHING").run(nameMotion2Id, vid);
  db40.prepare('UPDATE name_motions SET yes = 1, no = 2, ends_at = ? WHERE id = ?').run(Date.now() - 1000, nameMotion2Id);
  await forceTick(C);
  const nm2 = db40.prepare('SELECT status FROM name_motions WHERE id = ?').get(nameMotion2Id);
  const c1name2 = db40.prepare('SELECT name FROM country WHERE id = 1').get();
  check('Mosi nama gagal (1 YA vs 2 TIDAK = 33%): status failed + nama negara tetap', nm2.status === 'failed' && c1name2.name === 'Nusantara Baru', JSON.stringify({ status: nm2.status, name: c1name2.name }));
  // v7.0.20: 0 suara masuk = mosi tidak lolos — mosi nama ketiga tanpa vote.
  r = await C.post('/api/parliament/name', { name: 'Nama Tanpa Suara' });
  check('Mosi nama ketiga diusulkan (200)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
  const nameMotion3Id = r.data.motionId;
  db40.prepare('UPDATE name_motions SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, nameMotion3Id);
  await forceTick(C);
  const nm3 = db40.prepare('SELECT status FROM name_motions WHERE id = ?').get(nameMotion3Id);
  check('Mosi nama gagal (0 suara masuk): status failed', nm3.status === 'failed', JSON.stringify({ status: nm3.status }));

  // --- (f) Mosi perang: parlemen bisa mendeklarasikan perang.
  // v5.7.10: hanya MP yang bisa mengusulkan (dulu D presiden bisa) — C yang MP.
  r = await C.post('/api/parliament/war-motion', { region_id: targetRegionId });
  check('Mosi perang diusulkan (200, 5 emas)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
  const warMotionId = r.data.motionId;
  // v5.7.15: mosi perang yang sedang divoting muncul di /api/me (votingMotions).
  r = await C.get('/api/me');
  check('Mosi perang muncul di /api/me votingMotions (kind=war)',
    Array.isArray(r.data.votingMotions) && r.data.votingMotions.some((m) => m.kind === 'war'),
    JSON.stringify(r.data.votingMotions));
  r = await C.post('/api/parliament/war-motion', { region_id: targetRegionId });
  check('Mosi perang kedua saat masih aktif ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await E.post(`/api/parliament/war-motion/${warMotionId}/vote`, { vote: 'yes' });
  check('Bukan anggota parlemen tidak bisa vote mosi perang (403)', r.status === 403, `status=${r.status}`);
  r = await C.post(`/api/parliament/war-motion/${warMotionId}/vote`, { vote: 'yes' });
  check('Anggota parlemen vote YA mosi perang (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // v7.0.20: mayoritas mosi = YA > 50% suara yang masuk (bukan 31 tetap).
  // 1 YA lagi + 1 TIDAK via DB (total 2 YA vs 1 TIDAK = 67%) + tutup voting.
  const votersW = db40.prepare('SELECT id FROM citizens WHERE id != ? LIMIT 2').all(cId).map((x) => x.id);
  db40.prepare("INSERT INTO war_motion_votes (motion_id, citizen_id, vote) VALUES (?,?, 'yes') ON CONFLICT DO NOTHING").run(warMotionId, votersW[0]);
  db40.prepare("INSERT INTO war_motion_votes (motion_id, citizen_id, vote) VALUES (?,?, 'no') ON CONFLICT DO NOTHING").run(warMotionId, votersW[1]);
  db40.prepare('UPDATE war_motions SET yes = 2, no = 1, ends_at = ? WHERE id = ?').run(Date.now() - 1000, warMotionId);
  await forceTick(C);
  const wm = db40.prepare('SELECT status FROM war_motions WHERE id = ?').get(warMotionId);
  const war2 = db40.prepare("SELECT * FROM wars WHERE region_id = ? AND status = 'active' AND kind = 'country_war' ORDER BY id DESC").get(targetRegionId);
  check('Mosi perang lolos (2 YA vs 1 TIDAK = 67% > 50%, YA < 31): status passed + perang antar-negara dideklarasikan', wm.status === 'passed' && !!war2, JSON.stringify({ status: wm.status, war: !!war2 }));

  // --- (g) Rumus damage baru (Tugas 5): M6 bertarung di wilayah asalnya.
  // Hari dipaksa ke 1 (Panen Raya) supaya tidak ada bonus event dunia.
  db40.prepare('UPDATE world SET day = 1 WHERE id = 1').run();
  const senjata40Id = db40.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
  db40.prepare('UPDATE citizens SET attr_str = 0, energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), m6Id);
  db40.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(m6Id, senjata40Id, 5, 5);
  db40.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,3,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(m6Id, senjata40Id, 5, 5);
  r = await M6.post(`/api/wars/${war2.id}/attack`, { side: 'defender', ammo: 'Senjata', tier: 1, energy: 10 });
  check('Damage tier 1 + 10 energi di wilayah asal: 20 × 1,15 = 23', r.status === 200 && r.data.damage === 23 && r.data.breakdown?.home === true && r.data.energyUsed === 10, JSON.stringify(r.data));
  db40.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), m6Id);
  r = await M6.post(`/api/wars/${war2.id}/attack`, { side: 'defender', ammo: 'Senjata', tier: 3, energy: 30 });
  check('Damage tier 3 + 30 energi di wilayah asal: 20 × 1,3 × 1,4 × 1,15 = 42', r.status === 200 && r.data.damage === 42 && r.data.breakdown?.tier === 3 && r.data.energyUsed === 30, JSON.stringify(r.data));
  const meM6g = (await M6.get('/api/me')).data;
  check('Energi terpotong 30 (100 → 70)', meM6g.citizen.energy === 70, `energy=${meM6g.citizen.energy}`);
  check('Amunisi tier 3 berkurang 1 (5 → 4)', db40.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 3').get(m6Id, senjata40Id).qty === 4);
  r = await M6.post(`/api/wars/${war2.id}/attack`, { side: 'defender', ammo: 'Senjata', tier: 6, energy: 10 });
  check('Tier 6 ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await M6.post(`/api/wars/${war2.id}/attack`, { side: 'defender', ammo: 'Senjata', tier: 1, energy: 5 });
  check('Energi 5 ditolak (400, minimal 10)', r.status === 400, `status=${r.status}`);
  db40.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 3').run(m6Id, senjata40Id);
  r = await M6.post(`/api/wars/${war2.id}/attack`, { side: 'defender', ammo: 'Senjata', tier: 3, energy: 10 });
  check('Tier 3 tanpa stok ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  db40.close();

  console.log('\n[41] v5.7.0 — Pemilu parlemen: petisi 1 (pertama) / 5 (siklus berikut) + vote partai');
  const db41 = new DatabaseSync(DB_PATH);
  // Pemilu parlemen negara 1 (terjadwal, belum dibuka): petisi per wilayah.
  const elParl1 = db41.prepare("SELECT * FROM elections WHERE country_id = 1 AND type = 'parliament' AND status = 'scheduled'").get();
  r = await D.get(`/api/elections/${elParl1.id}/petition`);
  check('Status petisi: semua wilayah negara 1 terdaftar, hitungan 0/5', r.status === 200 && r.data.allMet === false && r.data.regions.length > 0 && r.data.regions.every((x) => x.count === 0 && x.needed === 5), `regions=${r.data.regions.length} allMet=${r.data.allMet}`);
  // v5.7.8: warga baru (Level 1) di wilayah negara target LANGSUNG bisa
  // mendukung — hak pilih/petisi dibuka untuk semua warga.
  const W41 = new Client();
  W41.extraHeaders = { 'X-Forwarded-For': '127.0.0.41' };
  r = await W41.post('/api/auth/register', { email: 'petisi@test.local', password: 'rahasia123', username: 'warga_petisi' });
  check('W41 mendaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  const w41Id = (await W41.get('/api/me')).data.citizen.id;
  db41.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(targetRegionId, targetRegionId, w41Id);
  const elParlT = db41.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(targetCountryId);
  // Gate: waktunya tiba tapi petisi belum lengkap (0/1) -> pemilu TIDAK dibuka.
  db41.prepare('UPDATE elections SET opens_at = ? WHERE id = ?').run(Date.now() - 1000, elParlT.id);
  await forceTick(W41);
  check('Gate petisi: pemilu parlemen TIDAK dibuka meski waktunya tiba (0/1)', db41.prepare("SELECT status FROM elections WHERE id = ?").get(elParlT.id).status === 'scheduled');
  r = await W41.post(`/api/elections/${elParlT.id}/petition`, {});
  check('Dukung petisi di Level 1 tercatat 1/1 — terpenuhi (pemilu PERTAMA negara target; hak pilih kini semua warga)', r.status === 200 && r.data.count === 1 && r.data.met === true, `status=${r.status} ${JSON.stringify(r.data)}`);
  const petIp = db41.prepare('SELECT ip FROM election_petitions WHERE election_id = ? AND citizen_id = ?').get(elParlT.id, w41Id);
  check('IP pendukung petisi tersimpan dari X-Forwarded-For (127.0.0.41)', petIp?.ip === '127.0.0.41', `ip=${petIp?.ip}`);
  db41.prepare('UPDATE citizens SET level = 10, gold = 500, created_at = ? WHERE id = ?').run(Date.now() - 4 * 86400000, w41Id);
  r = await W41.post(`/api/elections/${elParlT.id}/petition`, {});
  check('Dukung petisi kedua ditolak (400, satu warga satu dukungan)', r.status === 400, `status=${r.status}`);
  // Jeda: POST di atas memicu maybeTick -> processDueElections membuka
  // pemilu (v6.0.41, tiap request) + notifyCountry menulis notifikasi
  // secara async — beri server selesai menulis sebelum tulis DB langsung,
  // kalau tidak tabrakan "database is locked" (CI #46265825957).
  await sleep(1500);
  // 4 pendukung lagi via DB (warga yang dipindah ke wilayah target).
  const four41 = db41.prepare('SELECT id FROM citizens WHERE id NOT IN (?,?,?) LIMIT 4').all(w41Id, m6Id, cId).map((x) => x.id);
  for (const vid of four41) {
    db41.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, created_at = ? WHERE id = ?').run(targetRegionId, targetRegionId, Date.now() - 4 * 86400000, vid);
    db41.prepare('INSERT INTO election_petitions (election_id, region_id, citizen_id, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').run(elParlT.id, targetRegionId, vid, Date.now());
  }
  r = await W41.get(`/api/elections/${elParlT.id}/petition`);
  check('Petisi lengkap (5 pendukung, ambang 1) di satu-satunya wilayah -> allMet', r.status === 200 && r.data.allMet === true && r.data.regions[0].count === 5 && r.data.regions[0].needed === 1, JSON.stringify(r.data.regions));
  await forceTick(W41);
  check('Petisi lengkap: pemilu parlemen DIBUKA', db41.prepare("SELECT status FROM elections WHERE id = ?").get(elParlT.id).status === 'open');
  // Vote partai: W41 dirikan partai + daftarkan ke pemilu parlemen.
  r = await W41.post('/api/parties', { name: 'Partai Petisi', tag: 'PTI', ideology: 'Progresif', type: 'application' });
  check('W41 mendirikan partai (200)', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const partyX = r.data.partyId;
  r = await W41.post(`/api/elections/${elParlT.id}/register-party`, {});
  check('Partai terdaftar ke pemilu parlemen (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await W41.post(`/api/elections/${elParlT.id}/vote`, { party_id: partyX });
  check('Vote PARTAI di pemilu parlemen tercatat (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await W41.post(`/api/elections/${elParlT.id}/vote`, { candidate_id: w41Id });
  check('Vote KANDIDAT di pemilu parlemen ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await W41.post(`/api/elections/${elParlT.id}/vote`, { party_id: partyX });
  check('Vote ganda di pemilu parlemen ditolak (400)', r.status === 400, `status=${r.status}`);
  // Partai kedua + alokasi kursi proporsional via tick. W41 tidak bisa
  // memimpin 2 partai — partai kedua dibuat M6 (presiden, Level 10).
  // v7.0.31 pemilu wajib: M6 belum memilih di pemilu parlemen yang OPEN
  // (partai X sudah terdaftar = ada pilihan) sehingga TIDAK bisa
  // mendirikan partai sebelum memilih — M6 memilih dulu untuk X.
  r = await M6.post(`/api/elections/${elParlT.id}/vote`, { party_id: partyX });
  check('M6 memilih dulu sebelum mendirikan partai (pemilu wajib)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await M6.post('/api/parties', { name: 'Partai Kedua', tag: 'KED', ideology: 'Konservatif', type: 'application' });
  check('M6 mendirikan partai kedua (200)', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const partyY = r.data.partyId;
  r = await M6.post(`/api/elections/${elParlT.id}/register-party`, {});
  check('Partai kedua terdaftar ke pemilu parlemen (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // 4 suara lagi untuk X + 4 suara untuk Y via DB (total X=6: W41+M6+4,
  // Y=4) — M6 sudah memilih X lewat API di atas (pemilu wajib).
  const votePool = db41.prepare('SELECT id FROM citizens WHERE id NOT IN (?,?) LIMIT 8').all(w41Id, m6Id).map((x) => x.id);
  for (let i = 0; i < 4; i++) db41.prepare('INSERT INTO election_votes (election_id, citizen_id, candidate_id, party_id) VALUES (?,?,NULL,?) ON CONFLICT DO NOTHING').run(elParlT.id, votePool[i], partyX);
  for (let i = 4; i < 8; i++) db41.prepare('INSERT INTO election_votes (election_id, citizen_id, candidate_id, party_id) VALUES (?,?,NULL,?) ON CONFLICT DO NOTHING').run(elParlT.id, votePool[i], partyY);
  db41.prepare('UPDATE elections SET closes_at = ? WHERE id = ?').run(Date.now() - 1000, elParlT.id);
  await forceTick(W41);
  const seats41 = db41.prepare('SELECT party_id, seats FROM party_seats WHERE country_id = ? ORDER BY seats DESC').all(targetCountryId);
  check('Kursi terbagi proporsional dari suara partai (6:4 -> 36:24)', seats41.length === 2 && seats41[0].seats === 36 && seats41[1].seats === 24, JSON.stringify(seats41));
  // Pemilu presiden TIDAK kena gate petisi + tetap vote kandidat.
  const elPresT = db41.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(targetCountryId);
  db41.prepare('UPDATE elections SET opens_at = ? WHERE id = ?').run(Date.now() - 1000, elPresT.id);
  await forceTick(W41);
  check('Pemilu presiden DIBUKA tanpa petisi (tidak kena gate)', db41.prepare("SELECT status FROM elections WHERE id = ?").get(elPresT.id).status === 'open');
  // v5.7.8: usia akun tidak lagi membatasi hak pilih — M6 memilih apa adanya.
  r = await W41.post(`/api/elections/${elPresT.id}/nominate`, { citizen_id: w41Id });
  check('Kepala partai menominasikan dirinya jadi capres (200)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await M6.post(`/api/elections/${elPresT.id}/vote`, { candidate_id: w41Id });
  check('Pemilu presiden tetap vote KANDIDAT (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // v7.0.31 pemilu wajib: tutup pemilu presiden negara target di akhir
  // [41] supaya tidak bocor sebagai pemilu OPEN ke seksi-seksi berikut
  // (warga negara target yang belum memilih akan terblokir di semua POST).
  // Pemenang = W41 (1 suara M6). [71](d) membuat ulang pemilu presiden
  // segar untuk menguji penutupan lewat request biasa.
  db41.prepare('UPDATE elections SET closes_at = ? WHERE id = ?').run(Date.now() - 1000, elPresT.id);
  await forceTick(M6);
  check('Pemilu presiden negara target DITUTUP di akhir [41] (tidak bocor)', db41.prepare("SELECT status FROM elections WHERE id = ?").get(elPresT.id).status === 'closed');
  check('Pemenang pemilu presiden [41] = W41 (1 suara)', db41.prepare('SELECT winner_id FROM elections WHERE id = ?').get(elPresT.id).winner_id === w41Id && db41.prepare('SELECT president_id FROM country WHERE id = ?').get(targetCountryId).president_id === w41Id, `winner=${db41.prepare('SELECT winner_id FROM elections WHERE id = ?').get(elPresT.id).winner_id}`);
  db41.close();

  console.log('\n[42] v5.7.1 — Clueless: total upah bahan + kartu ajakan partai di chat');
  const db42 = new DatabaseSync(DB_PATH);
  // (a) Total upah bahan: warga baru W42 lamar ADMIN + shift. Shift ADMIN
  // dibayar bahan mentah — total_salary HARUS tetap 0 (bukan bug), dan
  // nilai setara Rupiah-nya tercatat di total_goods_usd (kasus
  // RudraSyailendra: 3 shift, "Total gaji Rp0").
  const W42 = new Client();
  W42.extraHeaders = { 'X-Forwarded-For': '127.0.0.42' };
  r = await W42.post('/api/auth/register', { email: 'clueless@test.local', password: 'rahasia123', username: 'warga_clueless' });
  check('W42 mendaftar', r.status === 200 && r.data.ok, `status=${r.status}`);
  const w42Id = (await W42.get('/api/me')).data.citizen.id;
  const me42 = await W42.get('/api/me');
  r = await W42.get('/api/jobs');
  const job42 = r.data.jobs.find((j) => j.is_admin === 1 && j.region_id === me42.data.citizen.region_id);
  check('Lowongan ADMIN ada di wilayah W42', !!job42, `region=${me42.data.citizen.region_id}`);
  r = await W42.post('/api/jobs/apply', { job_id: job42.id });
  check('W42 melamar ADMIN (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await W42.post('/api/jobs/shift');
  check('Shift ADMIN selesai dibayar bahan', r.status === 200 && (r.data.goodsQty || 0) > 0, `goods=${r.data.goods}`);
  const me42b = await W42.get('/api/me');
  check('Shift ADMIN: total_salary tetap 0 (bukan bug — dibayar bahan)', me42b.data.citizen.total_salary === 0, `total_salary=${me42b.data.citizen.total_salary}`);
  check('Shift ADMIN: total_goods_usd tercatat > 0', (me42b.data.citizen.total_goods_usd || 0) > 0, `total_goods_usd=${me42b.data.citizen.total_goods_usd}`);
  r = await W42.get('/api/profile/warga_clueless');
  check('Profil menampilkan total upah bahan', r.status === 200 && (r.data.profile.total_goods_usd || 0) > 0, `total_goods_usd=${r.data.profile?.total_goods_usd}`);
  // (b) Kartu ajakan partai: M6 (pemilik Partai Kedua dari [41]) bagikan
  // ke Obrolan Global — pesan membawa party_id + info partai.
  r = await M6.post('/api/chat/global', { content: 'Gabung partaiku: Partai Kedua [KED] — gabung langsung!', party_id: partyY });
  check('Bagikan partai ke Obrolan Global (200)', r.status === 200 && !!r.data.messageId, `status=${r.status} ${r.data.error || ''}`);
  r = await M6.get('/api/chat/global');
  const shared42 = r.data.messages.find((m) => m.party_id === partyY);
  check('Pesan chat membawa kartu partai (nama + tag + jenis)', !!shared42 && shared42.party_name === 'Partai Kedua' && shared42.party_tag_shared === 'KED', shared42 ? JSON.stringify({ name: shared42.party_name, tag: shared42.party_tag_shared, type: shared42.party_type, members: shared42.party_members }) : 'tidak ditemukan');
  // party_id tidak dikenal -> 400 (pola yang sama seperti article_id v5.0.1).
  r = await W41.post('/api/chat/global', { content: 'Partai palsu', party_id: 999999 });
  check('Bagikan party_id tidak dikenal ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Gabung langsung dari kartu: W42 join lewat endpoint yang sama dengan
  // tombol GABUNG di kartu (partai 'application' -> lamaran pending).
  r = await W42.post(`/api/parties/${partyY}/join`);
  check('W42 gabung partai dari kartu ajakan (200, lamaran pending)', r.status === 200 && r.data.role === 'pending', `status=${r.status} role=${r.data.role}`);
  db42.close();

  console.log('\n[43] v5.7.2 — Ketua partai: keluarkan anggota (kick) + bubarkan partai (dissolve)');
  const KX = new Client(); const KY = new Client(); const KZ = new Client();
  const KV = new Client(); const KW = new Client();
  [KX, KY, KZ, KV, KW].forEach((c, i) => { c.extraHeaders = { 'X-Forwarded-For': '127.0.0.' + (51 + i) }; });
  const kickUsers = [
    [KX, 'ketua-kick@test.local', 'ketua_kick'], [KY, 'anggota-kick@test.local', 'anggota_kick'],
    [KZ, 'anggota2-kick@test.local', 'anggota2_kick'], [KV, 'pelamar-kick@test.local', 'pelamar_kick'],
    [KW, 'luar-kick@test.local', 'luar_kick'],
  ];
  const kickIds = {};
  for (const [c, email, username] of kickUsers) {
    r = await c.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`Daftar ${username}`, r.status === 200 && r.data.ok, `status=${r.status}`);
    kickIds[username] = (await c.get('/api/me')).data.citizen.id;
  }
  {
    const dbP = new DatabaseSync(DB_PATH);
    dbP.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(kickIds.ketua_kick);
    dbP.close();
  }
  r = await KX.post('/api/parties', { name: 'Partai Kick', tag: 'KCK', ideology: 'Progresif', type: 'application' });
  check('Ketua dirikan partai KCK (lamaran)', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  const kickPartyId = r.data.partyId;
  r = await KY.post(`/api/parties/${kickPartyId}/join`, {});
  check('Anggota lamar KCK (pending)', r.status === 200 && r.data.role === 'pending');
  r = await KX.post(`/api/parties/${kickPartyId}/approve`, { citizen_id: kickIds.anggota_kick });
  check('Ketua setujui anggota', r.status === 200 && r.data.ok);
  r = await KZ.post(`/api/parties/${kickPartyId}/join`, {});
  check('Anggota kedua lamar KCK (pending)', r.status === 200 && r.data.role === 'pending');
  r = await KX.post(`/api/parties/${kickPartyId}/approve`, { citizen_id: kickIds.anggota2_kick });
  check('Ketua setujui anggota kedua', r.status === 200 && r.data.ok);
  r = await KV.post(`/api/parties/${kickPartyId}/join`, {});
  check('Pelamar lamar KCK (pending, dibiarkan)', r.status === 200 && r.data.role === 'pending');
  // Kursi partai di negara 1 (buatan, 10 kursi) — kick TIDAK boleh
  // mengubahnya; dissolve HARUS menghapusnya.
  {
    const dbS = new DatabaseSync(DB_PATH);
    dbS.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,10)').run(kickPartyId, 1);
    dbS.close();
  }
  // --- (a) Kick: hak akses + validasi target ---
  r = await KY.post(`/api/parties/${kickPartyId}/kick`, { citizen_id: kickIds.anggota2_kick });
  check('Anggota biasa TIDAK bisa kick (403)', r.status === 403, `status=${r.status}`);
  r = await KX.post(`/api/parties/${kickPartyId}/kick`, { citizen_id: kickIds.ketua_kick });
  check('Ketua TIDAK bisa kick dirinya sendiri (400)', r.status === 400, `status=${r.status}`);
  r = await KX.post(`/api/parties/${kickPartyId}/kick`, { citizen_id: kickIds.luar_kick });
  check('Kick warga luar partai ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await KX.post(`/api/parties/${kickPartyId}/kick`, { citizen_id: kickIds.pelamar_kick });
  check('Kick pelamar pending ditolak (404 — pakai reject)', r.status === 404, `status=${r.status}`);
  r = await KW.post(`/api/parties/${kickPartyId}/dissolve`, {});
  check('Orang luar TIDAK bisa bubarkan partai (403)', r.status === 403, `status=${r.status}`);
  // --- (b) Kick berhasil: anggota keluar, kursi tetap ---
  r = await KX.post(`/api/parties/${kickPartyId}/kick`, { citizen_id: kickIds.anggota2_kick });
  check('Ketua kick anggota kedua (200)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meKZ = await KZ.get('/api/me');
  check('Yang di-kick jadi tidak berpartai (party_id null)', meKZ.data.citizen.party_id === null, `party_id=${meKZ.data.citizen.party_id}`);
  r = await KX.get(`/api/parties/${kickPartyId}`);
  check('Detail partai: member tinggal 2 (ketua + anggota), yang di-kick hilang',
    r.status === 200 && r.data.members.length === 2 && !r.data.members.some((m) => m.username === 'anggota2_kick'),
    `members=${r.data.members.length}`);
  {
    const dbS = new DatabaseSync(DB_PATH);
    const seats = dbS.prepare('SELECT seats FROM party_seats WHERE party_id = ? AND country_id = 1').get(kickPartyId);
    dbS.close();
    check('Kick TIDAK mengubah kursi partai (tetap 10)', seats && seats.seats === 10, JSON.stringify(seats));
  }
  r = await KZ.get('/api/notifications');
  check('Yang di-kick dapat notifikasi dikeluarkan',
    (r.data.notifications || []).some((n) => n.title === 'Kamu dikeluarkan dari partai' && (n.content || '').includes('Partai Kick')),
    `notif=${(r.data.notifications || []).length}`);
  r = await KX.post(`/api/parties/${kickPartyId}/kick`, { citizen_id: kickIds.anggota2_kick });
  check('Kick warga yang sudah keluar ditolak (404)', r.status === 404, `status=${r.status}`);
  // --- (c) Dissolve DITOLAK selama partai punya kandidat di pemilu berjalan ---
  // Pemilu presiden negara 1 sudah ada (dibuat saat negara didirikan,
  // UNIQUE country+type — tidak bisa INSERT pemilu kedua). Pakai baris
  // itu: ubah status jadi 'open' + daftarkan kandidat KCK, lalu
  // kembalikan status asal setelah uji.
  let elPres1;
  let elPres1OrigStatus;
  {
    const dbE = new DatabaseSync(DB_PATH);
    // Pakai pemilu presiden negara 1 yang sudah 'open' bila ada ([28]
    // membuat satu); kalau tidak ada, buka yang 'scheduled'. Hanya SATU
    // baris scheduled/open per (country, type) yang boleh ada (partial
    // unique index idx_elections_one_active) — jadi flip hanya aman bila
    // tidak ada baris 'open' lain.
    elPres1 = dbE.prepare("SELECT * FROM elections WHERE country_id = 1 AND type = 'president' AND status = 'open'").get()
      || dbE.prepare("SELECT * FROM elections WHERE country_id = 1 AND type = 'president' AND status = 'scheduled'").get();
    elPres1OrigStatus = elPres1.status;
    if (elPres1OrigStatus !== 'open') dbE.prepare("UPDATE elections SET status = 'open' WHERE id = ?").run(elPres1.id);
    dbE.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,0)').run(elPres1.id, kickIds.anggota_kick, kickPartyId);
    // Deterministik soal kewarganegaraan KX: pendaratan saat registrasi
    // acak — KX bisa mendarat di luar negara 1 sehingga vote di pemilu
    // presiden negara 1 ditolak 403 "Pemilu ini bukan dari negaramu"
    // (getMyCountry mengikuti home_region_id; di CI run #46346018088
    // KX mendarat di luar negara 1). Pindahkan KX via DB ke wilayah
    // negara 1 (pola yang sama seperti [83] — UPDATE home_region_id +
    // region_id) supaya vote 200 dan dissolve mencapai logika 400.
    const c1Region43 = dbE.prepare('SELECT id FROM regions WHERE country_id = 1 ORDER BY id ASC LIMIT 1').get();
    check('Ada wilayah negara 1 untuk KX (deterministik)', !!c1Region43, `region=${c1Region43 && c1Region43.id}`);
    if (c1Region43) dbE.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(c1Region43.id, c1Region43.id, kickIds.ketua_kick);
    dbE.close();
  }
  {
    const dbV43 = new DatabaseSync(DB_PATH);
    const kxCountry43 = dbV43.prepare('SELECT r.country_id AS c FROM citizens ci JOIN regions r ON r.id = ci.home_region_id WHERE ci.id = ?').get(kickIds.ketua_kick);
    dbV43.close();
    check('KX kini warga negara 1 (deterministik)', kxCountry43 && kxCountry43.c === 1, `country=${kxCountry43 && kxCountry43.c}`);
  }
  // Pemilu Wajib (v7.0.31): pemilu presiden negara 1 (id elPres1, sistem
  // presidensial) sedang OPEN dan KX belum memilih — middleware memblokir
  // POST dissolve (403 must-vote) sebelum logika dissolve tercapai. KX
  // memilih dulu via API (kandidat yang baru didaftarkan di atas; KX
  // sudah dipindah ke wilayah negara 1 di atas, dan warga negara 1 boleh
  // memilih presiden di sistem presidensial), supaya dissolve mencapai
  // logika dissolve dan mengembalikan 400. Suara KX dibiarkan (tidak
  // dihapus di cleanup) supaya (d) juga lolos bila pemilu aslinya memang
  // sudah 'open'.
  r = await KX.post(`/api/elections/${elPres1.id}/vote`, { candidate_id: kickIds.anggota_kick });
  check('KX memilih di pemilu presiden yang terbuka (200, lolos blokir pemilu-wajib)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await KX.post(`/api/parties/${kickPartyId}/dissolve`, {});
  check('Dissolve DITOLAK saat partai punya kandidat di pemilu berjalan (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  {
    const dbE = new DatabaseSync(DB_PATH);
    dbE.prepare('DELETE FROM election_candidates WHERE election_id = ? AND party_id = ?').run(elPres1.id, kickPartyId);
    dbE.prepare('UPDATE elections SET status = ? WHERE id = ?').run(elPres1OrigStatus, elPres1.id);
    dbE.close();
  }
  // --- (d) Dissolve berhasil: partai hilang, anggota bebas, kursi hilang ---
  r = await KX.post(`/api/parties/${kickPartyId}/dissolve`, {});
  check('Ketua bubarkan partai (200)', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await KX.get(`/api/parties/${kickPartyId}`);
  check('Detail partai yang dibubarkan ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await KX.get('/api/parties');
  check('Daftar partai tidak lagi berisi KCK', !(r.data.parties || []).some((p) => p.tag === 'KCK'), `parties=${(r.data.parties || []).length}`);
  const meKX = await KX.get('/api/me');
  const meKY = await KY.get('/api/me');
  check('Mantan ketua jadi tidak berpartai (party_id null)', meKX.data.citizen.party_id === null, `party_id=${meKX.data.citizen.party_id}`);
  check('Mantan anggota jadi tidak berpartai (party_id null)', meKY.data.citizen.party_id === null, `party_id=${meKY.data.citizen.party_id}`);
  {
    const dbS = new DatabaseSync(DB_PATH);
    const seats = dbS.prepare('SELECT COUNT(*) AS n FROM party_seats WHERE party_id = ?').get(kickPartyId);
    const members = dbS.prepare('SELECT COUNT(*) AS n FROM party_members WHERE party_id = ?').get(kickPartyId);
    dbS.close();
    check('Dissolve menghapus party_seats partai itu (0 baris)', seats.n === 0, `n=${seats.n}`);
    check('Dissolve menghapus semua keanggotaan + lamaran pending (0 baris)', members.n === 0, `n=${members.n}`);
  }
  r = await KY.get('/api/notifications');
  check('Mantan anggota dapat notifikasi partai dibubarkan',
    (r.data.notifications || []).some((n) => n.title === 'Partaimu dibubarkan' && (n.content || '').includes('Partai Kick')),
    `notif=${(r.data.notifications || []).length}`);
  r = await KV.get('/api/notifications');
  check('Mantan pelamar pending juga dapat notifikasi dibubarkan',
    (r.data.notifications || []).some((n) => n.title === 'Partaimu dibubarkan' && (n.content || '').includes('Partai Kick')),
    `notif=${(r.data.notifications || []).length}`);
  r = await KX.post(`/api/parties/${kickPartyId}/dissolve`, {});
  check('Dissolve partai yang sudah dibubarkan ditolak (404)', r.status === 404, `status=${r.status}`);

  console.log('\n[44] v5.7.3 — Kronik: level5 ditandai saat naik level + visit market');
  const LV = new Client(); const LV2 = new Client();
  LV.extraHeaders = { 'X-Forwarded-For': '127.0.0.61' };
  LV2.extraHeaders = { 'X-Forwarded-For': '127.0.0.62' };
  r = await LV.post('/api/auth/register', { email: 'kronik-lv@test.local', password: 'rahasia123', username: 'kronik_lv' });
  check('Daftar kronik_lv', r.status === 200 && r.data.ok, `status=${r.status}`);
  const lvId = (await LV.get('/api/me')).data.citizen.id;
  // Baseline: level5 + market belum selesai untuk pemain baru.
  r = await LV.get('/api/chronicle');
  let chr1 = (r.data.chapters || []).find((x) => x.chapter === 1);
  let chr3 = (r.data.chapters || []).find((x) => x.chapter === 3);
  check('Baseline: level5 belum selesai (pemain baru)', chr3?.tasks.find((t) => t.key === 'level5')?.done === false, JSON.stringify(chr3));
  check('Baseline: market belum selesai (pemain baru)', chr1?.tasks.find((t) => t.key === 'market')?.done === false, JSON.stringify(chr1));
  // Visit kunci tidak dikenal tetap 400; 'map' tetap 200 (regresi endpoint).
  r = await LV.post('/api/chronicle/visit', { key: 'bukan-kunci' });
  check('Visit kunci tidak dikenal tetap 400', r.status === 400, `status=${r.status}`);
  r = await LV.post('/api/chronicle/visit', { key: 'map' });
  check("Visit 'map' tetap 200", r.status === 200 && r.data.ok, `status=${r.status}`);
  // 'explore' (ganti 'travel' Babak 2, 3 Des 2026 — saran Khangkoeng):
  // cukup buka peta, tidak lagi mengharuskan bepergian ke wilayah lain.
  r = await LV.post('/api/chronicle/visit', { key: 'explore' });
  check("Visit 'explore' 200", r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LV.get('/api/chronicle');
  const chr2 = (r.data.chapters || []).find((x) => x.chapter === 2);
  check("Visit 'explore' menandai tugas Babak 2 selesai (tanpa travel)", chr2?.tasks.find((t) => t.key === 'explore')?.done === true, JSON.stringify(chr2));
  check('Babak 2 tidak lagi punya tugas travel', !chr2?.tasks.some((t) => t.key === 'travel'), JSON.stringify(chr2));
  // 'market' menandai market done (Babak I).
  r = await LV.post('/api/chronicle/visit', { key: 'market' });
  check("Visit 'market' 200", r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LV.get('/api/chronicle');
  chr1 = (r.data.chapters || []).find((x) => x.chapter === 1);
  check("Visit 'market' menandai tugas market selesai", chr1?.tasks.find((t) => t.key === 'market')?.done === true, JSON.stringify(chr1));
  // BUG #12 (fix-queue, laporan KENZZ; keluhan pemilik 30 Nov 2026 08:35
  // WIB — Babak I stuck 7/8 padahal halaman negara sudah dibuka):
  // 'country' yatim seperti 'market' sebelum v5.7.3 — endpoint visit
  // hanya menerima 'map'/'market', dan satu-satunya penanda 'country'
  // ada di POST /api/countries (MENDIRIKAN negara, Level 10 + 100 emas),
  // bukan mengunjungi halaman negara. Jadi tugas ini mustahil selesai
  // untuk warga biasa (pemilik sendiri Level 4).
  check('Baseline: country belum selesai (pemain baru)', chr1?.tasks.find((t) => t.key === 'country')?.done === false, JSON.stringify(chr1));
  r = await LV.post('/api/chronicle/visit', { key: 'country' });
  check("Visit 'country' 200", r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LV.get('/api/chronicle');
  chr1 = (r.data.chapters || []).find((x) => x.chapter === 1);
  check("Visit 'country' menandai tugas country selesai", chr1?.tasks.find((t) => t.key === 'country')?.done === true, JSON.stringify(chr1));
  // Naik level 1 -> 5 dalam SATU addXp: XP 990 + 40 XP latihan (level 1–9
  // ×2, v7.0.13 — melompati level, persis kasus Vincent yang levelnya
  // sudah jauh di atas 5).
  {
    const dbL = new DatabaseSync(DB_PATH);
    dbL.prepare('UPDATE citizens SET xp = 990 WHERE id = ?').run(lvId);
    dbL.close();
  }
  r = await LV.post('/api/train', { attr: 'str' });
  check('Latihan str (+40 XP, level 1–9 ×2) 200', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meLV = await LV.get('/api/me');
  check('Satu latihan melompati level 1 -> 5 (XP 990 + 40)', meLV.data.citizen.level === 5, `level=${meLV.data.citizen.level} xp=${meLV.data.citizen.xp}`);
  r = await LV.get('/api/chronicle');
  chr3 = (r.data.chapters || []).find((x) => x.chapter === 3);
  check('Naik level menandai tugas level5 selesai (>= 5, bukan == 5)', chr3?.tasks.find((t) => t.key === 'level5')?.done === true, JSON.stringify(chr3));
  // Klaim Babak III DITOLAK selama 3 tugas lain belum selesai.
  r = await LV.post('/api/chronicle/claim', { chapter: 3 });
  check('Klaim Babak III ditolak 400 (company/fx/party belum selesai)', r.status === 400, `status=${r.status}`);
  // Idempotent: latihan atribut lain (+40 XP lagi, level 1–9 ×2) tidak mendobel baris.
  r = await LV.post('/api/train', { attr: 'edu' });
  check('Latihan edu kedua 200 (jeda per atribut)', r.status === 200 && r.data.ok, `status=${r.status}`);
  {
    const dbL = new DatabaseSync(DB_PATH);
    const n = dbL.prepare("SELECT COUNT(*) AS n FROM chronicle_done WHERE citizen_id = ? AND ckey = 'level5'").get(lvId);
    dbL.close();
    check('level5 tercatat tepat 1× (idempotent)', n.n === 1, `n=${n.n}`);
  }
  // Selesaikan 3 tugas Babak III lain lewat endpoint asli.
  {
    const dbL = new DatabaseSync(DB_PATH);
    dbL.prepare('UPDATE citizens SET gold = 300 WHERE id = ?').run(lvId);
    seedBuildMaterials(dbL, lvId, 100); // v6.0.31: bahan konstruksi pendirian
    dbL.close();
  }
  r = await LV.post('/api/companies', { type: 'resource', name: 'Tambang Kronik', resource: 'Besi Mentah' });
  check('Dirikan perusahaan resource (tugas company)', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LV.post('/api/fx/mint', { gold: 1 });
  check('Cetak Rupiah dari emas (tugas fx)', r.status === 200 && r.data.ok, `status=${r.status}`);
  // Partai: pemain kedua (level 10 via DB) dirikan partai open; LV gabung.
  r = await LV2.post('/api/auth/register', { email: 'kronik-pendiri@test.local', password: 'rahasia123', username: 'kronik_pendir' });
  check('Daftar pendiri partai', r.status === 200 && r.data.ok, `status=${r.status}`);
  const lv2Id = (await LV2.get('/api/me')).data.citizen.id;
  {
    const dbL = new DatabaseSync(DB_PATH);
    dbL.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(lv2Id);
    dbL.close();
  }
  r = await LV2.post('/api/parties', { name: 'Partai Kronik', tag: 'KRN', ideology: 'Progresif', type: 'open' });
  check('Pendiri dirikan partai open KRN', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  const krnPartyId = r.data.partyId;
  r = await LV.post(`/api/parties/${krnPartyId}/join`, {});
  check('kronik_lv gabung partai KRN (tugas party)', r.status === 200 && r.data.ok && r.data.role === 'member', `status=${r.status}`);
  r = await LV.get('/api/chronicle');
  chr3 = (r.data.chapters || []).find((x) => x.chapter === 3);
  check('Babak III 4/4 selesai', chr3?.done === 4 && chr3?.total === 4, JSON.stringify(chr3));
  // Klaim Babak III: +25 emas, sekali saja.
  const goldBefore = (await LV.get('/api/me')).data.citizen.gold;
  r = await LV.post('/api/chronicle/claim', { chapter: 3 });
  check('Klaim Babak III 200 (+25 emas kotor, bersih 25−pajak v7.0.1)', r.status === 200 && r.data.ok && Math.abs(r.data.reward - (25 - Number(r.data.tax || 0))) < 0.01, `status=${r.status} reward=${r.data.reward} tax=${r.data.tax}`);
  const goldAfter = (await LV.get('/api/me')).data.citizen.gold;
  check('Emas bertambah sebesar +25 − pajak dari klaim Babak III (v7.0.1)', Math.abs(goldAfter - goldBefore - (25 - Number(r.data.tax || 0))) < 0.01, `before=${goldBefore} after=${goldAfter}`);
  r = await LV.post('/api/chronicle/claim', { chapter: 3 });
  check('Klaim Babak III 2× ditolak 400', r.status === 400, `status=${r.status}`);

  console.log('\n[45] v5.7.10 — Usulan parlemen hanya MP + pemilu parlemen pertama dibuka sekarang');
  const db45 = new DatabaseSync(DB_PATH);
  // Parlemen sudah terbuka sejak [28e] (db_meta dibuka). Negara 1 =
  // Nusantara Baru; C = MP (PTL 31 kursi di negara 1) + Menteri Ekonomi;
  // D = presiden tapi BUKAN MP. MP45 = warga negara 1 yang jadi MP lewat
  // DB; NM45 = warga negara 1 Level 5+ yang bukan MP.
  const parOpensAt45 = Number(db45.prepare("SELECT value FROM db_meta WHERE key = 'parliament_opens_at'").get()?.value || 0);
  const c1Home45 = db45.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(cId).home_region_id;
  const mk45 = async (email, username, ip) => {
    const cl = new Client();
    cl.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await cl.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`${username} terdaftar`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await cl.get('/api/me')).data.citizen.id;
    db45.prepare('UPDATE citizens SET level = 5, gold = 500, region_id = ?, home_region_id = ? WHERE id = ?').run(c1Home45, c1Home45, id);
    return { cl, id };
  };
  const NM45 = await mk45('nm45@test.local', 'nm45', '127.0.0.63');
  const MP45 = await mk45('mp45@test.local', 'mp45', '127.0.0.64');

  // --- (a) Bukan MP: 403 di keempat jalur usulan.
  r = await NM45.cl.post('/api/parliament/law', { title: 'UU NM45', content: 'Isi UU tes NM45.', kind: 'general' });
  check('NM45 (bukan MP) tidak bisa mengusulkan UU (403)', r.status === 403 && /anggota parlemen/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  r = await NM45.cl.post('/api/parliament/name', { name: 'Negara NM45' });
  check('NM45 (bukan MP) tidak bisa mengusulkan mosi nama (403)', r.status === 403 && /anggota parlemen/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // Target perang: wilayah negara lain yang sah (bersihkan sisa perang/
  // jajahan/aliansi + mosi aktif negara 1 supaya target valid).
  const warTarget45 = db45.prepare('SELECT id, country_id FROM regions WHERE country_id IS NOT NULL AND country_id != 1 ORDER BY id LIMIT 1').get();
  db45.prepare("UPDATE wars SET status = 'ended' WHERE region_id = ? AND status = 'active'").run(warTarget45.id);
  db45.prepare('UPDATE regions SET occupied_by = NULL, occupied_from = NULL WHERE id = ?').run(warTarget45.id);
  db45.prepare("DELETE FROM country_alliances WHERE status = 'active' AND ((country_a_id = 1 AND country_b_id = ?) OR (country_a_id = ? AND country_b_id = 1))").run(warTarget45.country_id, warTarget45.country_id);
  db45.prepare("DELETE FROM war_motions WHERE country_id = 1 AND status = 'voting'").run();
  r = await NM45.cl.post('/api/parliament/war-motion', { region_id: warTarget45.id });
  check('NM45 (bukan MP) tidak bisa mengusulkan mosi perang (403)', r.status === 403 && /anggota parlemen/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  // Anggaran: NM45 diangkat Menteri Ekonomi dulu — tetap 403 karena bukan MP.
  db45.prepare('UPDATE country SET minister_economy = ? WHERE id = 1').run(NM45.id);
  r = await NM45.cl.post('/api/country/budget', { kind: 'claim', amount: 100 });
  check('NM45 (Menteri Ekonomi, bukan MP) tidak bisa mengusulkan anggaran (403)', r.status === 403 && /anggota parlemen/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);

  // --- (b) MP45 jadi MP lewat DB (partai 1 kursi di negara 1), lalu sukses.
  db45.prepare("INSERT INTO parties (name, tag, ideology, leader_id, type, seats, created_at) VALUES ('Partai MP45','MP5','Konservatif',?,'open',0,?)").run(MP45.id, Date.now());
  const mp45PartyId = db45.prepare("SELECT id FROM parties WHERE tag = 'MP5'").get().id;
  db45.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,1)').run(mp45PartyId, 1);
  db45.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(mp45PartyId, MP45.id);
  db45.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(mp45PartyId, MP45.id, 'leader', Date.now());
  r = await MP45.cl.post('/api/parliament/law', { title: 'UU MP45 Tes', content: 'Isi UU tes MP45.', kind: 'general' });
  check('MP45 mengusulkan UU umum (200, bayar 5 emas)', r.status === 200 && !!r.data.lawId && (await MP45.cl.get('/api/me')).data.citizen.gold === 495, `status=${r.status} emas=${(await MP45.cl.get('/api/me')).data.citizen.gold}`);
  // Nama duplikat (nama negara 1 saat ini) ditolak dulu, baru nama baru lolos.
  r = await MP45.cl.post('/api/parliament/name', { name: 'Nusantara Baru' });
  check('MP45: mosi nama duplikat (nama negara sendiri) ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await MP45.cl.post('/api/parliament/name', { name: 'Negara MP45' });
  check('MP45 mengusulkan mosi nama (200)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
  r = await MP45.cl.post('/api/parliament/war-motion', { region_id: warTarget45.id });
  check('MP45 mengusulkan mosi perang (200)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
  // Anggaran: MP45 diangkat Menteri Ekonomi — kini bisa mengusulkan.
  db45.prepare("DELETE FROM budgets WHERE country_id = 1 AND status = 'voting'").run();
  db45.prepare('UPDATE country SET minister_economy = ? WHERE id = 1').run(MP45.id);
  r = await MP45.cl.post('/api/country/budget', { kind: 'claim', amount: 100 });
  check('MP45 (Menteri Ekonomi + MP) mengusulkan anggaran (200)', r.status === 200 && !!r.data.budgetId, `status=${r.status} ${r.data.error || ''}`);
  db45.prepare('UPDATE country SET minister_economy = ? WHERE id = 1').run(cId);

  // --- (c) Pendirian negara baru: pemilu parlemen pertama langsung
  // max(parOpensAt, now); presiden tetap +7 hari.
  const NE45 = await mk45('ne45@test.local', 'ne45', '127.0.0.65');
  db45.prepare('UPDATE citizens SET level = 10 WHERE id = ?').run(NE45.id);
  let freeRegion45 = db45.prepare('SELECT id FROM regions WHERE country_id IS NULL LIMIT 1').get();
  if (!freeRegion45) {
    // Semua wilayah bernegara (setup [23] memasukkan semua ke negara 1) —
    // bebaskan satu wilayah negara lain lewat DB.
    freeRegion45 = db45.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL AND country_id != 1 ORDER BY id DESC LIMIT 1').get();
    db45.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id = ?').run(freeRegion45.id);
  }
  db45.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(freeRegion45.id, freeRegion45.id, NE45.id);
  const beforeFound45 = Date.now();
  r = await NE45.cl.post('/api/countries', { name: 'Negara NE45', ideology: 'Konservatisme', system: 'presidensial' });
  check('NE45 mendirikan negara di wilayah merdeka (200)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const newCountry45 = r.data.countryId;
  const newName45 = db45.prepare('SELECT name FROM country WHERE id = ?').get(newCountry45);
  check('Negara baru tanpa nama (NULL = Belum Dinamai)', newName45?.name == null, `name=${newName45?.name}`);
  const newParEl45 = db45.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(newCountry45);
  check('Pemilu parlemen pertama negara baru dibuka langsung (opens_at ≈ sekarang, bukan +3 hari)',
    !!newParEl45 && newParEl45.opens_at >= parOpensAt45 && Math.abs(newParEl45.opens_at - beforeFound45) < 120000 && newParEl45.closes_at - newParEl45.opens_at === 3 * 86400000,
    JSON.stringify({ opens_at: newParEl45?.opens_at, closes_at: newParEl45?.closes_at, parOpensAt: parOpensAt45 }));
  const newPresEl45 = db45.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(newCountry45);
  check('Pemilu presiden negara baru tetap +7 hari (tidak berubah)',
    !!newPresEl45 && Math.abs(newPresEl45.opens_at - (beforeFound45 + 7 * 86400000)) < 120000 && newPresEl45.closes_at - newPresEl45.opens_at === 3 * 86400000,
    JSON.stringify({ opens_at: newPresEl45?.opens_at }));

  // --- (d) Pemilu parlemen BERIKUTNYA tetap siklus 30 hari.
  db45.prepare("UPDATE elections SET status = 'closed', closes_at = ? WHERE country_id = 1 AND type = 'parliament' AND status IN ('scheduled','open')").run(Date.now() - 1000);
  const beforeTick45 = Date.now();
  await forceTick(C);
  const nextParEl45 = db45.prepare("SELECT * FROM elections WHERE country_id = 1 AND type = 'parliament' AND status = 'scheduled' ORDER BY opens_at ASC").all();
  check('Setelah pemilu pertama ditutup, pemilu parlemen berikutnya dijadwalkan +30 hari (tepat 1, tanpa duplikat)',
    nextParEl45.length === 1 && Math.abs(nextParEl45[0].opens_at - (beforeTick45 + 30 * 86400000)) < 5 * 60000 && nextParEl45[0].closes_at - nextParEl45[0].opens_at === 3 * 86400000,
    JSON.stringify(nextParEl45.map((x) => ({ opens_at: x.opens_at, closes_at: x.closes_at }))));

  // --- (e) Jadwal pemilu tampil di halaman Negara + Parlemen.
  const nextEl45 = db45.prepare("SELECT * FROM elections WHERE country_id = 1 AND status IN ('scheduled','open') ORDER BY opens_at ASC LIMIT 1").get();
  r = await C.get('/api/country');
  check('GET /api/country membawa nextElection sesuai baris pemilu di DB',
    r.data.nextElection?.opensAt === nextEl45?.opens_at && r.data.nextElection?.type === nextEl45?.type,
    JSON.stringify(r.data.nextElection));
  r = await C.get('/api/parliament');
  check('GET /api/parliament membawa nextElection sesuai baris pemilu di DB',
    r.data.nextElection?.opensAt === nextEl45?.opens_at && r.data.nextElection?.type === nextEl45?.type,
    JSON.stringify(r.data.nextElection));

  // --- (f) Populasi wilayah dihitung dari kewarganegaraan (home_region_id).
  const otherRegion45 = db45.prepare('SELECT id FROM regions WHERE id != ? LIMIT 1').get(c1Home45).id;
  db45.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(otherRegion45, NM45.id);
  const homeCount45 = (rid) => db45.prepare('SELECT COUNT(*) AS n FROM citizens WHERE home_region_id = ?').get(rid).n;
  r = await C.get('/api/regions');
  const regHome45 = (r.data.regions || []).find((x) => x.id === c1Home45);
  const regOther45 = (r.data.regions || []).find((x) => x.id === otherRegion45);
  check('Populasi wilayah asal NM45 tetap menghitungnya meski ia sedang berkunjung di wilayah lain',
    regHome45?.population === homeCount45(c1Home45), `api=${regHome45?.population} db=${homeCount45(c1Home45)}`);
  check('Populasi wilayah kunjungan TIDAK menghitung NM45 (bukan warga domisili)',
    regOther45?.population === homeCount45(otherRegion45), `api=${regOther45?.population} db=${homeCount45(otherRegion45)}`);
  console.log('\n[54] v6.0.14 — Pendidikan Kota: rata-rata Pendidikan warga + pengali kecepatan tanpa cap');
  const db54 = new DatabaseSync(DB_PATH);
  // Kandidat: warga tahap 6 (M1–M7) yang belum melatih Pendidikan — reset
  // jeda + emas via DB supaya latihnya deterministik.
  const cands54 = [[M1, m1Id], [M2, m2Id], [M3, m3Id], [M4, m4Id], [M5, m5Id], [M6, m6Id], [M7, m7Id]];
  let train54 = null;
  for (const [cl, id] of cands54) {
    db54.prepare('UPDATE citizens SET gold = 500, train_edu_at = 0 WHERE id = ?').run(id);
    const me = (await cl.get('/api/me')).data;
    const cur54 = me.region?.education ?? 0;
    const eduBefore54 = me.citizen.attr_edu;
    const rr = await cl.post('/api/train', { attr: 'edu' });
    if (rr.status !== 200) continue;
    train54 = { cl, id, me, cur54, eduBefore54, rr };
    break;
  }
  check('Salah satu kandidat M1–M7 berhasil melatih Pendidikan', !!train54, train54 ? '' : 'semua 400');
  if (train54) {
    const { cl, me, cur54, eduBefore54, rr } = train54;
    const newLevel54 = eduBefore54 + 1;
    check('Jeda latih = dasar / (1 + 0,05×Pendidikan baru + 0,02×Pendidikan kota lokasi)',
      rr.data.cooldownMs === trainCooldownMs(newLevel54, newLevel54, cur54),
      `cooldownMs=${rr.data.cooldownMs} expected=${trainCooldownMs(newLevel54, newLevel54, cur54)} regionEdu=${cur54}`);
    check('Respons latih membawa regionEdu + regionSpeedMult',
      rr.data.regionEdu === cur54 && rr.data.regionSpeedMult === Math.round((1 + 0.02 * cur54) * 100) / 100,
      JSON.stringify({ regionEdu: rr.data.regionEdu, regionSpeedMult: rr.data.regionSpeedMult }));
    // Rata-rata wilayah ASAL: hitung dari DB (semua warga domisili) —
    // latih barusan menaikkan attr_edu kandidat +1, jadi rata-rata baru
    // sudah termasuk kenaikan itu.
    const home54 = me.homeRegion?.id;
    const agg54 = db54.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(attr_edu), 0) AS s FROM citizens WHERE home_region_id = ?').get(home54);
    const expectedEdu54 = Math.max(0, Math.min(10, Math.round(Number(agg54.s) / Number(agg54.n))));
    const reg54 = (await cl.get('/api/regions/' + home54)).data.region;
    check('Pendidikan wilayah asal = rata-rata attr_edu warga domisili (cap 10, dibulatkan)',
      reg54?.education === expectedEdu54, `api=${reg54?.education} expected=${expectedEdu54} n=${agg54.n} sum=${agg54.s}`);
    check('Populasi wilayah asal = jumlah warga domisili (N untuk rata-rata)',
      Number(reg54?.population) === Number(agg54.n) && Number(agg54.n) > 0, `population=${reg54?.population} n=${agg54.n}`);
  }
  db54.close();

  db45.close();
  console.log('\n[47] v5.7.19 — Ticket batch: rename partai, emas naik level, timer travel, top online, kas negara');
  const db47 = new DatabaseSync(DB_PATH);
  // --- (a) Rename partai: hak akses + validasi + potong atomik 50 emas ---
  const R1 = new Client(); const R2 = new Client(); const R3 = new Client();
  [R1, R2, R3].forEach((c, i) => { c.extraHeaders = { 'X-Forwarded-For': '127.0.0.' + (61 + i) }; });
  const rUsers = [
    [R1, 'r1@test.local', 'r1_pemimpin'], [R2, 'r2@test.local', 'r2_anggota'], [R3, 'r3@test.local', 'r3_pemimpin2'],
  ];
  const rIds = {};
  for (const [c, email, username] of rUsers) {
    r = await c.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`Daftar ${username}`, r.status === 200 && r.data.ok, `status=${r.status}`);
    rIds[username] = (await c.get('/api/me')).data.citizen.id;
  }
  // R1 mendirikan negara dulu (dipakai tes kas negara (e) + kursi is_mp (f)).
  // Bila tidak ada wilayah merdeka tersisa di akhir suite, bebaskan satu
  // via DB (setup tes — [47] adalah seksi terakhir sebelum cleanup).
  // JANGAN bebaskan ibu kota Nusantara: seksi [48] (dan [22]/[22d]/[28])
  // menaruh warga di ibu kota dan mengasumsikan wilayah itu milik
  // Nusantara — membebaskannya membuat petisi/vote ditolak 403
  // ('Pemilu ini bukan dari negaramu'). Terjadi di CI bila ibu kota
  // adalah wilayah id 1 (spawn acak A jatuh di Kepulauan Riau, ~1/17).
  let free47 = db47.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1').get();
  if (!free47) {
    const anyR = db47.prepare('SELECT id FROM regions WHERE id != ? ORDER BY id LIMIT 1').get(nusantaraCapitalId);
    db47.prepare('UPDATE regions SET country_id = NULL WHERE id = ?').run(anyR.id);
    free47 = anyR;
  }
  db47.prepare('UPDATE citizens SET level = 10, gold = 1000, region_id = ?, home_region_id = ? WHERE id = ?').run(free47.id, free47.id, rIds.r1_pemimpin);
  r = await R1.post('/api/countries', { name: 'Negara 44', ideology: 'Konservatisme', system: 'presidensial' });
  check('R1 mendirikan Negara 44', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const country47 = r.data.countryId;
  r = await R1.post('/api/parties', { name: 'Partai Rename', tag: 'RNM', ideology: 'Progresif', type: 'open' });
  check('R1 dirikan Partai Rename (open)', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  const party47 = r.data.partyId;
  r = await R2.post(`/api/parties/${party47}/join`, {});
  check('R2 gabung langsung (partai open)', r.status === 200 && r.data.role === 'member', `status=${r.status} role=${r.data.role}`);
  // Kursi partai di Negara 44 (buatan, 5 kursi) — untuk is_mp (f).
  db47.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,5)').run(party47, country47);
  const in47 = db47.prepare('SELECT id FROM regions WHERE country_id = ? ORDER BY id LIMIT 1').get(country47);
  db47.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(in47.id, in47.id, rIds.r2_anggota);
  const goldR1Before = (await R1.get('/api/me')).data.citizen.gold;
  check('Emas R1 sebelum rename = 850 (1000 - 100 negara - 50 partai)', goldR1Before === 850, `emas=${goldR1Before}`);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'Partai Baru', tag: 'BRU' });
  check('Ketua rename partai (200, nama+tag baru, biaya 50)', r.status === 200 && r.data.name === 'Partai Baru' && r.data.tag === 'BRU' && r.data.cost === 50, `status=${r.status} ${JSON.stringify(r.data)}`);
  check('Rename memotong tepat 50 emas', (await R1.get('/api/me')).data.citizen.gold === goldR1Before - 50, `emas=${(await R1.get('/api/me')).data.citizen.gold}`);
  r = await R1.get(`/api/parties/${party47}`);
  check('Detail partai menampilkan nama+singkatan baru', r.status === 200 && r.data.party.name === 'Partai Baru' && r.data.party.tag === 'BRU', `nama=${r.data.party?.name} tag=${r.data.party?.tag}`);
  r = await R2.get('/api/notifications');
  check('Anggota dapat notifikasi nama partai diubah', (r.data.notifications || []).some((n) => n.title === 'Nama partai diubah' && (n.content || '').includes('Partai Baru')), `notif=${(r.data.notifications || []).length}`);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'Partai Baru', tag: 'BRU' });
  check('Rename tanpa perubahan ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'AB', tag: 'BRU' });
  check('Rename nama < 3 karakter ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'Partai Baru', tag: 'X' });
  check('Rename singkatan 1 huruf ditolak (400)', r.status === 400, `status=${r.status}`);
  db47.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(rIds.r3_pemimpin2);
  r = await R3.post('/api/parties', { name: 'Partai Lawan', tag: 'LWN', ideology: 'Konservatif', type: 'open' });
  check('R3 dirikan Partai Lawan', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'Partai Lawan', tag: 'BRU' });
  check('Rename ke nama partai lain ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'Partai Baru', tag: 'LWN' });
  check('Rename ke singkatan partai lain ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await R2.post(`/api/parties/${party47}/rename`, { name: 'Partai Coba', tag: 'CBA' });
  check('Anggota biasa TIDAK bisa rename (403)', r.status === 403, `status=${r.status}`);
  db47.prepare('UPDATE citizens SET gold = 30 WHERE id = ?').run(rIds.r1_pemimpin);
  r = await R1.post(`/api/parties/${party47}/rename`, { name: 'Partai Miskin', tag: 'MSK' });
  check('Rename saldo < 50 emas ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  check('Rename gagal: emas tetap 30 + nama tidak berubah',
    (await R1.get('/api/me')).data.citizen.gold === 30
    && (await R1.get(`/api/parties/${party47}`)).data.party.name === 'Partai Baru',
    `emas=${(await R1.get('/api/me')).data.citizen.gold}`);
  r = await R1.post('/api/parties/999999/rename', { name: 'Partai Hantu', tag: 'HNT' });
  check('Rename partai tidak ada ditolak (404)', r.status === 404, `status=${r.status}`);
  db47.prepare('UPDATE citizens SET gold = 800 WHERE id = ?').run(rIds.r1_pemimpin);
  // --- (b) Emas tiap naik level: 5 x level BARU (tidak berlaku surut) ---
  const LV47 = [];
  for (let i = 0; i < 4; i++) {
    const c = new Client(); c.extraHeaders = { 'X-Forwarded-For': '127.0.0.7' + i };
    r = await c.post('/api/auth/register', { email: `level${i}@test.local`, password: 'rahasia123', username: `naik_level_${i}` });
    check(`Daftar naik_level_${i}`, r.status === 200 && r.data.ok, `status=${r.status}`);
    LV47.push(c);
  }
  const lvIds = [];
  for (const c of LV47) lvIds.push((await c.get('/api/me')).data.citizen.id);
  db47.prepare('UPDATE citizens SET level = 1, xp = 99, gold = 50 WHERE id = ?').run(lvIds[0]);
  r = await LV47[0].post('/api/claim');
  check('Klaim LV0 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  // Hadiah klaim bisa +7 emas bila anggaran 'claim' sedang aktif (bukan
  // selalu +5) — baca dari respons klaim, bukan hardcode, supaya cek ini
  // tidak rapuh terhadap anggaran yang diaktifkan seksi sebelumnya.
  const cg0 = r.data.reward?.gold ?? 5;
  const meLV0 = (await LV47[0].get('/api/me')).data.citizen;
  check('Naik Lv1->Lv2: emas 50 + klaim + 10 level', meLV0.level === 2 && meLV0.xp === 79 && meLV0.gold === 50 + cg0 + 10, `level=${meLV0.level} xp=${meLV0.xp} emas=${meLV0.gold} klaim=${cg0}`);
  r = await LV47[0].get('/api/notifications');
  check('Notifikasi naik level menyebut +10 emas', (r.data.notifications || []).some((n) => n.title === 'Naik Level!' && (n.content || '').includes('+10 emas')), `notif=${(r.data.notifications || []).length}`);
  db47.prepare('UPDATE citizens SET level = 2, xp = 199, gold = 50 WHERE id = ?').run(lvIds[1]);
  r = await LV47[1].post('/api/claim');
  check('Klaim LV1 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const cg1 = r.data.reward?.gold ?? 5;
  const meLV1 = (await LV47[1].get('/api/me')).data.citizen;
  check('Naik Lv2->Lv3: emas 50 + klaim + 15 level', meLV1.level === 3 && meLV1.xp === 79 && meLV1.gold === 50 + cg1 + 15, `level=${meLV1.level} xp=${meLV1.xp} emas=${meLV1.gold} klaim=${cg1}`);
  db47.prepare('UPDATE citizens SET level = 1, xp = 299, gold = 50 WHERE id = ?').run(lvIds[2]);
  r = await LV47[2].post('/api/claim');
  check('Klaim LV2 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const cg2 = r.data.reward?.gold ?? 5;
  const meLV2 = (await LV47[2].get('/api/me')).data.citizen;
  check('Lompat Lv1->Lv3: emas 50 + klaim + 10 + 15 level', meLV2.level === 3 && meLV2.xp === 79 && meLV2.gold === 50 + cg2 + 25, `level=${meLV2.level} xp=${meLV2.xp} emas=${meLV2.gold} klaim=${cg2}`);
  r = await LV47[2].get('/api/notifications');
  check('Lompat 2 level: ada notifikasi +10 dan +15 emas', (r.data.notifications || []).some((n) => n.title === 'Naik Level!' && (n.content || '').includes('+10 emas')) && (r.data.notifications || []).some((n) => n.title === 'Naik Level!' && (n.content || '').includes('+15 emas')), `notif=${(r.data.notifications || []).length}`);
  db47.prepare('UPDATE citizens SET level = 3, xp = 0, gold = 50 WHERE id = ?').run(lvIds[3]);
  r = await LV47[3].post('/api/claim');
  check('Klaim LV3 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const cg3 = r.data.reward?.gold ?? 5;
  const meLV3 = (await LV47[3].get('/api/me')).data.citizen;
  check('Tanpa naik level: emas 50 + klaim saja (tanpa bonus; level lama tidak dibayar surut)', meLV3.level === 3 && meLV3.xp === 80 && meLV3.gold === 50 + cg3, `level=${meLV3.level} xp=${meLV3.xp} emas=${meLV3.gold} klaim=${cg3}`);
  // --- (c) Timer perjalanan: rute dari->ke + total + progres di /api/me ---
  const TV = new Client(); TV.extraHeaders = { 'X-Forwarded-For': '127.0.0.80' };
  r = await TV.post('/api/auth/register', { email: 'travel47@test.local', password: 'rahasia123', username: 'travel_timer' });
  check('Daftar travel_timer', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meTV0 = (await TV.get('/api/me')).data;
  const regionsTV = (await TV.get('/api/regions')).data.regions;
  const destTV = regionsTV.find((x) => x.id !== meTV0.citizen.region_id);
  r = await TV.post('/api/regions/travel', { region_id: destTV.id });
  check('Travel dimulai (200, inTransit)', r.status === 200 && r.data.inTransit === true, `status=${r.status} ${JSON.stringify(r.data)}`);
  const meTV = (await TV.get('/api/me')).data;
  check('/api/me travel: rute dari -> ke benar', !!meTV.travel && meTV.travel.fromRegionName === meTV0.region.name && meTV.travel.toRegionName === destTV.name, JSON.stringify(meTV.travel));
  check('/api/me travel: totalMs + remainingMs + progres konsisten',
    !!meTV.travel && meTV.travel.totalMs > 0 && meTV.travel.remainingMs > 0 && meTV.travel.remainingMs <= meTV.travel.totalMs
    && meTV.travel.progress > 0 && meTV.travel.progress < 1
    && Math.abs(meTV.travel.progress - (1 - meTV.travel.remainingMs / meTV.travel.totalMs)) < 0.05,
    JSON.stringify(meTV.travel));
  // --- (d) /api/stats: topOnline + inactive DIHAPUS (v8.0.11, perintah
  // pemilik 4 Des 2026 — panel PALING AKTIF + LAMA TIDAK AKTIF dihapus
  // dari Statistik): API tidak lagi mengembalikan kedua field itu.
  r = await TV.get('/api/stats');
  check('/api/stats: 200', r.status === 200, `status=${r.status}`);
  check('stats: topOnline + inactive sudah tidak dikembalikan API',
    r.data.topOnline === undefined && r.data.inactive === undefined,
    `topOnline=${r.data.topOnline} inactive=${r.data.inactive}`);
  check('stats: topLevel/topRegions/topParties tetap ada',
    Array.isArray(r.data.topLevel) && Array.isArray(r.data.topRegions) && Array.isArray(r.data.topParties),
    `topLevel=${(r.data.topLevel || []).length} topRegions=${(r.data.topRegions || []).length} topParties=${(r.data.topParties || []).length}`);
  // --- (e) Nominal kas negara: ringkasan dari buku kas yang sama ---
  const ctryBefore = (await R1.get('/api/country')).data;
  const sum0 = ctryBefore.treasurySummary;
  check('Ringkasan kas negara ada (emas+Rp, pemasukan/pengeluaran, sumbangan)', !!sum0 && typeof sum0.gold_in === 'number' && typeof sum0.usd_in === 'number' && typeof sum0.donated_gold === 'number' && typeof sum0.tx_count === 'number', JSON.stringify(sum0));
  r = await R1.post('/api/country/donate', { type: 'gold', amount: 10 });
  check('Donasi 10 emas ke Negara 44 (200)', r.status === 200 && r.data.treasury === ctryBefore.country.treasury + 10, `status=${r.status} ${JSON.stringify(r.data)}`);
  const makananRef = db47.prepare("SELECT ref_usd FROM commodities WHERE name = 'Makanan'").get().ref_usd;
  r = await R1.post('/api/country/donate', { type: 'item', commodity: 'Makanan', qty: 1 });
  check('Donasi 1x Makanan: nominal setara nilai acuan', r.status === 200 && Math.abs(r.data.amount - makananRef) < 0.01, `status=${r.status} amount=${r.data.amount} ref=${makananRef}`);
  const ctryAfter = (await R1.get('/api/country')).data;
  const sum1 = ctryAfter.treasurySummary;
  check('Ringkasan: sumbangan emas naik tepat 10', Math.abs(sum1.donated_gold - sum0.donated_gold - 10) < 0.01, `sebelum=${sum0.donated_gold} sesudah=${sum1.donated_gold}`);
  check('Ringkasan: sumbangan Rupiah naik sebesar nilai Makanan', Math.abs(sum1.donated_usd - sum0.donated_usd - makananRef) < 0.01, `sebelum=${sum0.donated_usd} sesudah=${sum1.donated_usd}`);
  check('Ringkasan: pemasukan emas naik tepat 10', Math.abs(sum1.gold_in - sum0.gold_in - 10) < 0.01, `sebelum=${sum0.gold_in} sesudah=${sum1.gold_in}`);
  const dbSum = db47.prepare(`SELECT COALESCE(SUM(CASE WHEN currency='gold' AND amount>0 THEN amount ELSE 0 END),0) AS gi, COALESCE(SUM(CASE WHEN currency='gold' AND amount<0 THEN amount ELSE 0 END),0) AS go, COALESCE(SUM(CASE WHEN currency='usd' AND amount>0 THEN amount ELSE 0 END),0) AS ui, COALESCE(SUM(CASE WHEN currency='usd' AND amount<0 THEN amount ELSE 0 END),0) AS uo, COALESCE(SUM(CASE WHEN kind='sumbangan' AND currency='gold' THEN amount ELSE 0 END),0) AS dg, COALESCE(SUM(CASE WHEN kind='sumbangan' AND currency='usd' THEN amount ELSE 0 END),0) AS du FROM treasury_tx WHERE country_id = ?`).get(country47);
  check('Ringkasan API = jumlah langsung dari treasury_tx (sumber sama)',
    eq(sum1.gold_in, dbSum.gi) && eq(sum1.gold_out, dbSum.go) && eq(sum1.usd_in, dbSum.ui) && eq(sum1.usd_out, dbSum.uo) && eq(sum1.donated_gold, dbSum.dg) && eq(sum1.donated_usd, dbSum.du),
    JSON.stringify({ api: sum1, db: dbSum }));
  // --- (f) Detail partai: anggota bertanda MP (is_mp dari party_seats) ---
  r = await R1.get(`/api/parties/${party47}`);
  const mR1 = (r.data.members || []).find((m) => m.username === 'r1_pemimpin');
  const mR2 = (r.data.members || []).find((m) => m.username === 'r2_anggota');
  check('Detail partai: ketua + anggota tampil', !!mR1 && !!mR2, `members=${(r.data.members || []).length}`);
  check('Detail partai: kursi partai di negaraku = 5', r.data.party.seats === 5, `seats=${r.data.party.seats}`);
  check('Detail partai: anggota di negara ini bertanda MP (is_mp true)', mR1?.is_mp === true && mR2?.is_mp === true, JSON.stringify({ ketua: mR1?.is_mp, anggota: mR2?.is_mp }));
  let free47b = db47.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id != ? ORDER BY id LIMIT 1').get(free47.id);
  if (!free47b) {
    const anyR2 = db47.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL AND country_id != ? ORDER BY id LIMIT 1').get(country47);
    db47.prepare('UPDATE regions SET country_id = NULL WHERE id = ?').run(anyR2.id);
    free47b = anyR2;
  }
  db47.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(free47b.id, free47b.id, rIds.r2_anggota);
  r = await R1.get(`/api/parties/${party47}`);
  const mR2b = (r.data.members || []).find((m) => m.username === 'r2_anggota');
  check('Detail partai: anggota yang pindah ke wilayah merdeka bukan MP (is_mp false)', mR2b?.is_mp === false, `is_mp=${mR2b?.is_mp}`);
  db47.close();

  // [46] v6.0.6 — Dilema Harian (Squad E, ala NationStates): pool statis
  // 14 isu, 1 isu per hari dunia (rotasi deterministik), 2–3 pilihan,
  // sekali pilih per warga per hari; hadiah emas/XP kecil + efek kecil
  // ke kas negara. Ditaruh sebelum [47] (anti-kunci) supaya 2 akun uji
  // baru di sini tidak menggeser hitungan populasi/ID yang di-assert
  // seksi-seksi sebelumnya — sama seperti alasan [47] ditaruh terakhir.
  console.log('\n[46] v6.0.6 — Dilema Harian: 1 isu/hari, sekali pilih, efek emas/XP + kas negara');  console.log('\n[56] v6.0.20 — Notifikasi push: status/subscribe/unsubscribe tanpa VAPID (not configured) + sw.js');
  const PU = new Client();
  r = await PU.get('/api/push/status');
  check('Status push tanpa login 401', r.status === 401, `status=${r.status}`);
  // Pakai LV (terdaftar di [44]) — daftar akun baru di akhir suite kena
  // rate limit register 429 per IP, jadi JANGAN daftar akun baru di sini.
  r = await LV.get('/api/push/status');
  check('Status: tanpa VAPID → configured:false + subscribed:false', r.status === 200 && r.data.configured === false && r.data.subscribed === false && r.data.vapidPublicKey === null, JSON.stringify(r.data));
  r = await LV.post('/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } });
  check('Subscribe tanpa VAPID → 503 not configured', r.status === 503, `status=${r.status}`);
  r = await LV.post('/api/push/unsubscribe', {});
  check('Unsubscribe tanpa VAPID tetap 200 (matikan selalu boleh)', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LV.get('/api/world');
  check('API /api/world: versi 8.0.65', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

  const swRes = await fetch(BASE + '/sw.js');
  const swText = await swRes.text();
  check('Server: /sw.js 200 + menangani push', swRes.status === 200 && swText.includes("addEventListener('push'"), `status=${swRes.status}`);
  check('Server: /sw.js TANPA fetch handler (tanpa caching)', !swText.includes("addEventListener('fetch'"));

  setDayO(1);
  // Klien uji pakai X-Forwarded-For sendiri (seperti [47]) supaya tidak
  // menabrak batas in-memory 30/menit/IP di app.js.
  const DI = new Client();
  DI.extraHeaders = { 'X-Forwarded-For': '203.0.113.96' };
  r = await DI.post('/api/auth/register', { email: 'warga_dilema@test.local', password: 'rahasia123', username: 'warga_dilema' });
  check('Dilema: daftar akun uji berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const DI2 = new Client();
  DI2.extraHeaders = { 'X-Forwarded-For': '203.0.113.96' };
  r = await DI2.get('/api/issues/today');
  check('Dilema: tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
  r = await DI2.post('/api/issues/pick', { issueId: 'pajak-roti', optionId: 'tolak' });
  check('Dilema: pilih tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
  const meDI0 = (await DI.get('/api/me')).data;
  const goldDI0 = meDI0.citizen.gold;
  r = await DI.get('/api/issues/today');
  check('Dilema hari 1: isu pajak-roti, 3 pilihan, belum memilih', r.status === 200 && r.data.day === 1 && r.data.issue?.id === 'pajak-roti' && (r.data.issue?.options || []).length === 3 && r.data.picked === null, JSON.stringify({ day: r.data.day, id: r.data.issue?.id, n: r.data.issue?.options?.length }));
  check('Dilema: angka efek TIDAK bocor ke klien (tanpa gold/xp/treasuryGold di opsi)', r.status === 200 && !(r.data.issue?.options || []).some((o) => 'gold' in o || 'xp' in o || 'treasuryGold' in o), JSON.stringify(r.data.issue?.options));
  r = await DI.post('/api/issues/pick', { issueId: 'wajib-militer', optionId: 'wajibkan' });
  check('Dilema: pilih isu yang bukan hari ini ditolak 400', r.status === 400, `status=${r.status}`);
  r = await DI.post('/api/issues/pick', { issueId: 'pajak-roti', optionId: 'tidak-ada' });
  check('Dilema: pilih opsi tak dikenal ditolak 400', r.status === 400, `status=${r.status}`);
  r = await DI.post('/api/issues/pick', { issueId: 'pajak-roti', optionId: 'tolak' });
  check('Dilema: pilih "tolak" pajak-roti berhasil (+5 emas, +30 XP — 15 ×2 level 1–9)', r.status === 200 && r.data.ok && r.data.gold === 5 && r.data.xp === 30, JSON.stringify(r.data));
  const meDI1 = (await DI.get('/api/me')).data;
  check('Dilema: emas warga benar-benar +5', meDI1.citizen.gold === goldDI0 + 5, `sebelum=${goldDI0} sesudah=${meDI1.citizen.gold}`);
  check('Dilema: XP warga benar-benar +30', meDI1.citizen.xp === meDI0.citizen.xp + 30, `sebelum=${meDI0.citizen.xp} sesudah=${meDI1.citizen.xp}`);
  const pickRow = dbS6.prepare('SELECT * FROM issue_picks WHERE citizen_id = ? AND day = 1').get(meDI1.citizen.id);
  check('Dilema: baris issue_picks tercatat (isu + opsi + hadiah)', !!pickRow && pickRow.issue_id === 'pajak-roti' && pickRow.option_id === 'tolak' && pickRow.gold === 5 && pickRow.xp === 30, JSON.stringify(pickRow));
  r = await DI.post('/api/issues/pick', { issueId: 'pajak-roti', optionId: 'naikkan' });
  check('Dilema: pilih kedua di hari yang sama ditolak 400', r.status === 400, `status=${r.status}`);
  r = await DI.get('/api/issues/today');
  check('Dilema: GET hari ini kini picked (opsi tolak, +5 emas)', r.status === 200 && r.data.picked?.optionId === 'tolak' && r.data.picked?.gold === 5, JSON.stringify(r.data.picked));
  // Hari 2: isu baru (wajib-militer), boleh memilih lagi.
  setDayO(2);
  r = await DI.get('/api/issues/today');
  check('Dilema hari 2: isu berganti jadi wajib-militer, belum memilih', r.status === 200 && r.data.day === 2 && r.data.issue?.id === 'wajib-militer' && r.data.picked === null, JSON.stringify({ day: r.data.day, id: r.data.issue?.id }));
  r = await DI.post('/api/issues/pick', { issueId: 'wajib-militer', optionId: 'wajibkan' });
  check('Dilema hari 2: pilih "wajibkan" berhasil (+0 emas, +50 XP — 25 ×2 level 1–9)', r.status === 200 && r.data.ok && r.data.gold === 0 && r.data.xp === 50, JSON.stringify(r.data));
  // Hari 15: rotasi kembali ke isu pertama (14 isu).
  setDayO(15);
  r = await DI.get('/api/issues/today');
  check('Dilema hari 15: rotasi kembali ke pajak-roti', r.status === 200 && r.data.issue?.id === 'pajak-roti', `id=${r.data.issue?.id}`);
  setDayO(1);
  // Efek kas negara: warga kedua yang bernegara memilih opsi subsidi
  // (treasury −15) — kas 100 → 85 + tercatat di treasury_tx.
  const DJ = new Client();
  DJ.extraHeaders = { 'X-Forwarded-For': '203.0.113.95' };
  r = await DJ.post('/api/auth/register', { email: 'warga_dilema2@test.local', password: 'rahasia123', username: 'warga_dilema2' });
  check('Dilema kas: daftar akun uji kedua berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meDJ = (await DJ.get('/api/me')).data;
  const homeDJ = dbS6.prepare('SELECT country_id FROM regions WHERE id = ?').get(meDJ.citizen.home_region_id);
  let countryDJ = homeDJ?.country_id || null;
  if (!countryDJ) {
    const ins = dbS6.prepare("INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES (NULL,'Konservatisme','presidensial',?,?,?,100,0,2,1,2,2)").run(meDJ.citizen.id, meDJ.citizen.home_region_id, Date.now());
    countryDJ = Number(ins.lastInsertRowid);
    dbS6.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryDJ, meDJ.citizen.home_region_id);
  } else {
    dbS6.prepare('UPDATE country SET treasury = 100 WHERE id = ?').run(countryDJ);
  }
  r = await DJ.post('/api/issues/pick', { issueId: 'pajak-roti', optionId: 'subsidi' });
  check('Dilema kas: pilih "subsidi" berhasil, treasuryGold −15', r.status === 200 && r.data.ok && r.data.treasuryGold === -15 && r.data.hasCountry === true, JSON.stringify(r.data));
  const treasuryDJ = dbS6.prepare('SELECT treasury FROM country WHERE id = ?').get(countryDJ);
  check('Dilema kas: kas negara 100 → 85', Number(treasuryDJ?.treasury) === 85, `treasury=${treasuryDJ?.treasury}`);
  const txDJ = dbS6.prepare("SELECT * FROM treasury_tx WHERE country_id = ? AND kind = 'issue' ORDER BY created_at DESC LIMIT 1").get(countryDJ);
  check('Dilema kas: tercatat di treasury_tx (kind issue, −15)', !!txDJ && Number(txDJ.amount) === -15, JSON.stringify(txDJ));

  // [47] v5.7.17 — Kunci brute-force login DICABUT (hotfix regresi 23:12 WIB;
  // perintah bos: tidak dipasang ulang, selamanya). Ditaruh PALING AKHIR
  // supaya 2 akun uji tidak menggeser hitungan populasi / ID publik yang
  // di-assert seksi-seksi sebelumnya. Perilaku yang diuji: gagal login
  // beruntun TIDAK PERNAH mengunci — percobaan ke-11+ dengan password salah
  // tetap 400, dan password benar setelah 12 gagal tetap login (200).
  // Klien uji pakai X-Forwarded-For sendiri supaya tidak menabrak batas
  // in-memory 30/menit/IP di app.js.
  console.log('\n[47] v5.7.17 — Kunci brute-force login dicabut (gagal beruntun tidak mengunci)');
  const BR = new Client();
  BR.extraHeaders = { 'X-Forwarded-For': '203.0.113.99' };
  r = await BR.post('/api/auth/register', { email: 'warga_brute@test.local', password: 'rahasia123', username: 'warga_brute' });
  check('Daftar akun uji brute-force berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const BR2 = new Client();
  BR2.extraHeaders = { 'X-Forwarded-For': '203.0.113.99' };
  let saw429 = false;
  for (let i = 1; i <= 12; i++) {
    r = await BR2.post('/api/auth/login', { email: 'warga_brute@test.local', password: 'salah123' });
    if (r.status === 429) saw429 = true;
    check(`Gagal login ke-${i} ditolak (400, tanpa kunci)`, r.status === 400, `status=${r.status}`);
  }
  check('Tidak ada 429 setelah 12 gagal beruntun', !saw429);
  r = await BR2.post('/api/auth/login', { email: 'warga_brute@test.local', password: 'rahasia123' });
  check('Password benar setelah 12 gagal tetap login (200)', r.status === 200 && r.data.ok, `status=${r.status}`);
  // Akun lain tetap tidak terpengaruh.
  const BR3 = new Client();
  BR3.extraHeaders = { 'X-Forwarded-For': '203.0.113.99' };
  r = await BR3.post('/api/auth/login', { email: 'warga1@test.local', password: 'rahasia123' });
  check('Akun lain tetap bisa login', r.status === 200 && r.data.ok, `status=${r.status}`);

  console.log('\n[50] v6.0.0 — "Buka Politik": angkat menteri, nama langsung, perang langsung, petisi 1 (pertama)');
  const db50 = new DatabaseSync(DB_PATH);
  // Dua wilayah paling sepi dibebaskan (supaya dua negara baru bisa
  // didirikan via API) + 4 warga baru dipindah ke sana, Level 10, umur 4 hari.
  const free50 = db50.prepare(`SELECT r.id FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id WHERE r.id NOT IN (SELECT region_id FROM wars WHERE status IN ('active','declared')) GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 2`).all().map((x) => x.id);
  const mk50 = async (email, username, ip) => {
    const cl = new Client();
    cl.extraHeaders = { 'X-Forwarded-For': ip };
    r = await cl.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`Daftar ${username}`, r.status === 200 && r.data.ok, `status=${r.status}`);
    return { cl, id: (await cl.get('/api/me')).data.citizen.id };
  };
  const PA = await mk50('v6_pres_a@test.local', 'v6_pres_a', '127.0.0.47');
  const PB = await mk50('v6_pres_b@test.local', 'v6_pres_b', '127.0.0.48');
  const MA = await mk50('v6_min_a@test.local', 'v6_min_a', '127.0.0.49');
  const SUP = await mk50('v6_sup_a@test.local', 'v6_sup_a', '127.0.0.50');
  db50.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id IN (?,?)').run(free50[0], free50[1]);
  for (const [u, reg] of [[PA, free50[0]], [PB, free50[1]], [MA, free50[0]], [SUP, free50[0]]]) {
    db50.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(reg, reg, Date.now() - 4 * 86400000, u.id);
  }
  r = await PA.cl.post('/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
  check('PA mendirikan negara A', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const countryA = r.data.countryId;
  r = await PB.cl.post('/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
  check('PB mendirikan negara B', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const countryB = r.data.countryId;
  const capA = free50[0];
  const capB = free50[1];
  // Presiden negara A/B = pendirinya sampai pemilu presiden pertama.
  db50.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(PA.id, countryA);
  db50.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(PB.id, countryB);

  // --- (0) Angkat menteri: endpoint lama, kini dipakai klien.
  r = await MA.cl.post('/api/country/appoint', { role: 'economy', citizen_id: MA.id });
  check('Bukan presiden tidak bisa mengangkat menteri (403)', r.status === 403, `status=${r.status}`);
  r = await PA.cl.post('/api/country/appoint', { role: 'ngawur', citizen_id: MA.id });
  check('Jabatan tidak dikenal ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await PA.cl.post('/api/country/appoint', { role: 'economy', citizen_id: 999999 });
  check('Warga tidak ditemukan ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await PA.cl.post('/api/country/appoint', { role: 'economy', citizen_id: MA.id });
  check('Presiden angkat MA jadi Menteri Ekonomi (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await PA.cl.get('/api/country');
  check('GET /api/country: Menteri Ekonomi = v6_min_a', r.data.ministers?.economy === 'v6_min_a', `ministers=${JSON.stringify(r.data.ministers)}`);
  r = await MA.cl.get('/api/country');
  check('MA melihat myMinisterRole = economy', r.data.myMinisterRole === 'economy', `role=${r.data.myMinisterRole}`);
  r = await PA.cl.get('/api/country');
  check('GET /api/country: members berisi warga negara A', Array.isArray(r.data.members) && r.data.members.some((m) => m.username === 'v6_min_a') && r.data.members.some((m) => m.username === 'v6_pres_a'), `members=${JSON.stringify(r.data.members)}`);

  // --- (1) Nama negara langsung (sekali, sebelum parlemen duduk).
  r = await MA.cl.post('/api/country/name', { name: 'Nusantara Raya' });
  check('Bukan presiden/pendiri tidak bisa menetapkan nama (403)', r.status === 403, `status=${r.status}`);
  r = await PA.cl.post('/api/country/name', { name: 'Nu' });
  check('Nama 2 karakter ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await PA.cl.post('/api/country/name', { name: 'Nusantara Raya' });
  check('Presiden tetapkan nama negara langsung (200)', r.status === 200 && r.data.name === 'Nusantara Raya', `status=${r.status} ${r.data.error || ''}`);
  check('DB: nama negara A = Nusantara Raya', db50.prepare('SELECT name FROM country WHERE id = ?').get(countryA).name === 'Nusantara Raya');
  r = await PA.cl.post('/api/country/name', { name: 'Nama Kedua' });
  check('Nama kedua ditolak (sekali saja, 400)', r.status === 400, `status=${r.status}`);
  // Negara B: parlemen "sudah pernah duduk" (pemilu parlemen closed via DB)
  // → penamaan langsung tertutup meski nama masih kosong.
  db50.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','closed',?,?,?,?)").run(Date.now() - 86400000, Date.now() - 1000, countryB, Date.now());
  r = await PB.cl.post('/api/country/name', { name: 'Negeri B' });
  check('Parlemen sudah pernah duduk: nama langsung ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  check('DB: nama negara B tetap NULL', db50.prepare('SELECT name FROM country WHERE id = ?').get(countryB).name === null);

  // --- (2) Perang langsung presiden (0 kursi) — 24 jam notice.
  // PB dirikan partai + isi kursi via DB → jalur langsung tertutup dulu.
  r = await PB.cl.post('/api/parties', { name: 'Partai B', tag: 'PAB', ideology: 'Progresif', type: 'open' });
  check('PB dirikan partai B', r.status === 200 && !!r.data.partyId, `status=${r.status}`);
  const partyB = r.data.partyId;
  db50.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,?)').run(partyB, countryB, 5);
  r = await PB.cl.post('/api/wars/declare', { region_id: capA });
  check('Ada MP duduk: deklarasi langsung presiden ditolak (403)', r.status === 403, `status=${r.status} ${r.data.error || ''}`);
  db50.prepare('DELETE FROM party_seats WHERE country_id = ?').run(countryB);
  const beforeDeclare = Date.now();
  r = await PB.cl.post('/api/wars/declare', { region_id: capA });
  check('0 kursi: presiden deklarasi perang langsung (200, delayed)', r.status === 200 && !!r.data.warId && r.data.delayed === true, `status=${r.status} ${JSON.stringify(r.data)}`);
  const war50 = r.data.warId;
  const warRow = db50.prepare('SELECT * FROM wars WHERE id = ?').get(war50);
  check("Perang berstatus 'declared' (belum aktif)", warRow.status === 'declared', `status=${warRow.status}`);
  check('startsAt ≈ 24 jam setelah deklarasi', Math.abs(r.data.startsAt - (beforeDeclare + 86400000)) < 120000, `startsAt=${r.data.startsAt} now=${beforeDeclare}`);
  check('ends_at = deklarasi + 24 jam notice + 24 jam durasi', Math.abs(warRow.ends_at - (warRow.created_at + 2 * 86400000)) < 120000, `ends_at-created_at=${warRow.ends_at - warRow.created_at}`);
  const notifDeclare = db50.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND category = 'PERANG' AND title LIKE '%24 jam%'").get(PA.id).n;
  check('Notifikasi 24 jam terkirim ke warga negara target', notifDeclare >= 1, `notif=${notifDeclare}`);
  r = await PA.cl.post(`/api/wars/${war50}/attack`, { side: 'defender', ammo: 'Senjata', tier: 1, energy: 10 });
  check('Serang perang declared ditolak (belum aktif, 404)', r.status === 404, `status=${r.status}`);
  // Mundurkan created_at 25 jam → request apa pun memicu maybeTick →
  // perang aktif + notifikasi "dimulai".
  db50.prepare('UPDATE wars SET created_at = ? WHERE id = ?').run(Date.now() - 25 * 3600000, war50);
  await PA.cl.get('/api/me');
  await sleep(1500);
  const warRow2 = db50.prepare('SELECT status FROM wars WHERE id = ?').get(war50);
  check('Setelah 24 jam: perang AKTIF', warRow2.status === 'active', `status=${warRow2.status}`);
  const notifStart = db50.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND category = 'PERANG' AND title LIKE '%dimulai%'").get(PA.id).n;
  check('Notifikasi perang dimulai terkirim', notifStart >= 1, `notif=${notifStart}`);
  db50.prepare("UPDATE wars SET status = 'ended', winner = 'defender' WHERE id = ?").run(war50);

  // --- (3) Petisi pemilu parlemen PERTAMA: ambang 1.
  const parElA = db50.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(countryA);
  r = await PA.cl.get(`/api/elections/${parElA.id}/petition`);
  check('Petisi pertama negara A: needed=1, 0/1', r.status === 200 && r.data.regions.length === 1 && r.data.regions[0].needed === 1 && r.data.regions[0].count === 0, JSON.stringify(r.data.regions));
  r = await PA.cl.post(`/api/elections/${parElA.id}/petition`, {});
  check('PA dukung petisi: 1/1 terpenuhi', r.status === 200 && r.data.count === 1 && r.data.needed === 1 && r.data.met === true, JSON.stringify(r.data));
  r = await MA.cl.post(`/api/elections/${parElA.id}/petition`, {});
  check('MA dukung petisi: DITOLAK 400 — pemilu sudah DIBUKA oleh request sesudah 1/1 (v6.0.41: buka tiap request, bukan tick harian)', r.status === 400 && (r.data.error || '').includes('sudah dibuka'), JSON.stringify(r.data));
  check('Pemilu parlemen langsung OPEN setelah petisi 1/1 (tanpa forceTick)', db50.prepare('SELECT status FROM elections WHERE id = ?').get(parElA.id).status === 'open');
  r = await SUP.cl.post(`/api/elections/${parElA.id}/petition`, {});
  check('SUP dukung petisi: DITOLAK 400 — petisi tidak lagi diperlukan (pemilu sudah dibuka)', r.status === 400 && (r.data.error || '').includes('sudah dibuka'), JSON.stringify(r.data));
  const notifPet = db50.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND category = 'POLITIK' AND title LIKE 'Petisi%'").get(PA.id).n;
  check('Notifikasi petisi wilayah terpenuhi terkirim', notifPet >= 1, `notif=${notifPet}`);
  db50.prepare('UPDATE elections SET opens_at = ? WHERE id = ?').run(Date.now() - 1000, parElA.id);
  await forceTick(PA.cl);
  check('Petisi 1/1: pemilu parlemen DIBUKA', db50.prepare('SELECT status FROM elections WHERE id = ?').get(parElA.id).status === 'open');
  const notifOpen = db50.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND category = 'POLITIK' AND title LIKE 'Pemilu parlemen dibuka%'").get(PA.id).n;
  check('Notifikasi pemilu parlemen dibuka terkirim', notifOpen >= 1, `notif=${notifOpen}`);

  // --- (3b) Siklus berikutnya: ambang kembali 5.
  db50.prepare("UPDATE elections SET status = 'closed' WHERE id = ?").run(parElA.id);
  await forceTick(PA.cl);
  const parElA2 = db50.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled' ORDER BY id DESC LIMIT 1").get(countryA);
  check('Siklus ke-2 dijadwalkan setelah pemilu pertama ditutup', !!parElA2, `id=${parElA2?.id}`);
  r = await PA.cl.get(`/api/elections/${parElA2.id}/petition`);
  check('Petisi siklus ke-2: needed=5', r.status === 200 && r.data.regions.length === 1 && r.data.regions[0].needed === 5, JSON.stringify(r.data.regions));

  // --- (5) Login tetap jalan (sanity: tidak ada perubahan login/sesi).
  const LG = new Client();
  LG.extraHeaders = { 'X-Forwarded-For': '127.0.0.51' };
  r = await LG.post('/api/auth/register', { email: 'v6_login@test.local', password: 'rahasia123', username: 'v6_login' });
  check('Daftar akun sanity login', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LG.post('/api/auth/login', { email: 'v6_login@test.local', password: 'rahasia123' });
  check('Login akun baru tetap 200', r.status === 200 && r.data.ok, `status=${r.status}`);
  db50.close();

  console.log('\n[48] v5.7.20 — Hak pilih Level 1 + deteksi IP voting (peringatan -> ban)');
  const db46 = new DatabaseSync(DB_PATH);
  const now46 = Date.now();
  // Wilayah pemilih: JANGAN percaya variabel ibu kota lama — [47] bisa
  // membebaskan wilayah bila tidak ada wilayah merdeka tersisa. Ambil
  // wilayah yang SAAT INI milik Nusantara (fallback ke ibu kota bila
  // entah kenapa tidak ada).
  const nusantaraRegion48 = db46.prepare('SELECT id FROM regions WHERE country_id = ? ORDER BY id LIMIT 1').get(nusantaraId)?.id || nusantaraCapitalId;
  // --- (a) Petisi: dua warga Level 1 dari 1 IP mendukung petisi yang sama.
  // Tutup dulu pemilu parlemen aktif Nusantara supaya idx_elections_one_active
  // (1 aktif per negara+tipe) tidak bentrok, lalu buat pemilu 'scheduled' baru.
  db46.prepare("UPDATE elections SET status = 'closed' WHERE country_id = ? AND type = 'parliament' AND status IN ('scheduled','open')").run(nusantaraId);
  const elParl46 = db46.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','scheduled',?,?,?,?)").run(now46 + 86400000, now46 + 4 * 86400000, nusantaraId, now46).lastInsertRowid;
  const P46 = new Client(); P46.extraHeaders = { 'X-Forwarded-For': '203.0.113.21' };
  const Q46 = new Client(); Q46.extraHeaders = { 'X-Forwarded-For': '203.0.113.25' };
  r = await P46.post('/api/auth/register', { email: 'p46@test.local', password: 'rahasia123', username: 'warga_p46' });
  check('P46 mendaftar (Level 1)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const p46Id = (await P46.get('/api/me')).data.citizen.id;
  db46.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(nusantaraRegion48, nusantaraRegion48, p46Id);
  r = await Q46.post('/api/auth/register', { email: 'q46@test.local', password: 'rahasia123', username: 'warga_q46' });
  check('Q46 mendaftar (Level 1)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const q46Id = (await Q46.get('/api/me')).data.citizen.id;
  db46.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(nusantaraRegion48, nusantaraRegion48, q46Id);
  // Anti-ganda (v7.0.75): registrasi kedua dari IP sama DITOLAK — Q46
  // daftar dari IP sendiri (.25), lalu "pindah" ke WiFi yang sama (.21)
  // sebelum memilih. Deteksi IP voting menguji SUARA dari IP sama, dan
  // skenario realistis pasca-anti-ganda memang akun lama di satu WiFi.
  P46.extraHeaders = { 'X-Forwarded-For': '203.0.113.21' };
  Q46.extraHeaders = { 'X-Forwarded-For': '203.0.113.21' };
  r = await P46.post(`/api/elections/${elParl46}/petition`, {});
  check('P46 (Level 1) dukung petisi tercatat 1/5', r.status === 200 && r.data.count === 1, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await Q46.post(`/api/elections/${elParl46}/petition`, {});
  check('Q46 (Level 1, IP sama) dukung petisi tercatat 2/5 — dukungan tetap dihitung', r.status === 200 && r.data.count === 2, `status=${r.status} ${JSON.stringify(r.data)}`);
  const warnP46 = db46.prepare('SELECT * FROM vote_ip_warnings WHERE citizen_id = ?').all(p46Id);
  const warnQ46 = db46.prepare('SELECT * FROM vote_ip_warnings WHERE citizen_id = ?').all(q46Id);
  // Aturan deteksi: SEMUA warga yang terlibat dalam pasangan duplikat
  // diproses (bukan hanya yang terakhir) — P46 + Q46 sama-sama peringatan
  // pertama; tidak ada yang dibanned di pelanggaran pertama.
  check('P46 + Q46 sama-sama 1 PERINGATAN petisi (bukan ban)', warnP46.length === 1 && warnP46[0].status === 'warned' && warnP46[0].kind === 'petition' && warnQ46.length === 1 && warnQ46[0].status === 'warned' && warnQ46[0].kind === 'petition', `P=${JSON.stringify(warnP46)} Q=${JSON.stringify(warnQ46)}`);
  check('Q46 menerima notifikasi peringatan di game', !!db46.prepare("SELECT 1 FROM notifications WHERE citizen_id = ? AND title LIKE '%Peringatan%'").get(q46Id));
  check('Q46 TIDAK dibanned di pelanggaran pertama', db46.prepare('SELECT is_banned FROM users WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').get(q46Id).is_banned === 0);
  // --- (b) Vote presiden: Level 1 bisa vote; IP tersimpan; IP berbeda aman.
  db46.prepare("UPDATE elections SET status = 'closed' WHERE country_id = ? AND type = 'president' AND status IN ('scheduled','open')").run(nusantaraId);
  const elPres46 = db46.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(now46 - 1000, now46 + 3 * 86400000, nusantaraId, now46).lastInsertRowid;
  db46.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,0)').run(elPres46, 2, party1Id);
  const X46 = new Client(); X46.extraHeaders = { 'X-Forwarded-For': '203.0.113.11' };
  const Y46 = new Client(); Y46.extraHeaders = { 'X-Forwarded-For': '203.0.113.26' };
  const Z46 = new Client(); Z46.extraHeaders = { 'X-Forwarded-For': '203.0.113.12' };
  for (const [cl, email, username] of [[X46, 'x46@test.local', 'warga_x46'], [Y46, 'y46@test.local', 'warga_y46'], [Z46, 'z46@test.local', 'warga_z46']]) {
    r = await cl.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`${username} mendaftar (Level 1)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    const cid = (await cl.get('/api/me')).data.citizen.id;
    db46.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(nusantaraRegion48, nusantaraRegion48, cid);
    cl.cid = cid;
  }
  // Anti-ganda (v7.0.75): Y46 daftar dari IP sendiri (.26), lalu pindah
  // ke IP X46 (.11) sebelum memilih — lihat komentar (a).
  X46.extraHeaders = { 'X-Forwarded-For': '203.0.113.11' };
  Y46.extraHeaders = { 'X-Forwarded-For': '203.0.113.11' };
  r = await X46.post(`/api/elections/${elPres46}/vote`, { candidate_id: 2 });
  check('X46 (Level 1) vote presiden tercatat (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const voteIpX = db46.prepare('SELECT ip FROM election_votes WHERE election_id = ? AND citizen_id = ?').get(elPres46, X46.cid);
  check('IP pemilih tersimpan dari X-Forwarded-For (203.0.113.11, bukan 127.0.0.1)', voteIpX?.ip === '203.0.113.11', `ip=${voteIpX?.ip}`);
  r = await Y46.post(`/api/elections/${elPres46}/vote`, { candidate_id: 2 });
  check('Y46 (IP sama, pilihan sama) vote TETAP tercatat (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('Suara kandidat bertambah jadi 2 (kedua suara dihitung)', db46.prepare('SELECT votes FROM election_candidates WHERE election_id = ? AND citizen_id = ?').get(elPres46, 2).votes === 2);
  const warnX1 = db46.prepare('SELECT * FROM vote_ip_warnings WHERE citizen_id = ?').all(X46.cid);
  const warnY1 = db46.prepare('SELECT * FROM vote_ip_warnings WHERE citizen_id = ?').all(Y46.cid);
  check('X46 + Y46 sama-sama 1 PERINGATAN vote (bukan ban)', warnX1.length === 1 && warnX1[0].status === 'warned' && warnY1.length === 1 && warnY1[0].status === 'warned', `X=${JSON.stringify(warnX1)} Y=${JSON.stringify(warnY1)}`);
  check('X46 + Y46 TIDAK dibanned di pelanggaran pertama', db46.prepare('SELECT is_banned FROM users WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').get(X46.cid).is_banned === 0 && db46.prepare('SELECT is_banned FROM users WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').get(Y46.cid).is_banned === 0);
  r = await Z46.post(`/api/elections/${elPres46}/vote`, { candidate_id: 2 });
  check('Z46 (IP BERBEDA, pilihan sama) vote tercatat (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('Z46 TIDAK dapat peringatan (IP berbeda = bukan duplikat)', db46.prepare('SELECT COUNT(*) AS n FROM vote_ip_warnings WHERE citizen_id = ?').get(Z46.cid).n === 0);
  // --- (c) Pelanggaran KEDUA warga yang sama (pemilu presiden baru) -> BAN + banding.
  db46.prepare('UPDATE elections SET status = ? WHERE id = ?').run('closed', elPres46);
  const elPres46b = db46.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(now46 - 1000, now46 + 3 * 86400000, nusantaraId, now46).lastInsertRowid;
  db46.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,0)').run(elPres46b, 2, party1Id);
  r = await X46.post(`/api/elections/${elPres46b}/vote`, { candidate_id: 2 });
  check('X46 vote di pemilu kedua tercatat (200, belum duplikat saat itu)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await Y46.post(`/api/elections/${elPres46b}/vote`, { candidate_id: 2 });
  check('Y46 vote di pemilu kedua TETAP tercatat (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const yUser = db46.prepare('SELECT is_banned, banned_reason FROM users WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').get(Y46.cid);
  const warnY2 = db46.prepare('SELECT * FROM vote_ip_warnings WHERE citizen_id = ? ORDER BY id').all(Y46.cid);
  check('Y46 DIBANNED di pelanggaran kedua (is_banned=1, alasan voting ganda)', yUser.is_banned === 1 && /Voting ganda/.test(yUser.banned_reason || ''), JSON.stringify(yUser));
  check('Y46 punya 2 baris peringatan: warned lalu banned', warnY2.length === 2 && warnY2[0].status === 'warned' && warnY2[1].status === 'banned', JSON.stringify(warnY2));
  check('X46 ikut DIBANNED (terlibat duplikat kedua kalinya)', db46.prepare('SELECT is_banned FROM users WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').get(X46.cid).is_banned === 1);
  check('Y46 menerima notifikasi ban di game', !!db46.prepare("SELECT 1 FROM notifications WHERE citizen_id = ? AND title LIKE '%dibanned%'").get(Y46.cid));
  r = await Y46.post('/api/appeals', { text: 'Saya dan kakak saya main dari WiFi yang sama, kami orang yang berbeda.' });
  check('Y46 (banned) BISA mengajukan banding (200)', r.status === 200 && !!r.data.appealId, `status=${r.status} ${JSON.stringify(r.data)}`);
  // --- (d) Endpoint admin: daftar peringatan terlihat admin.
  r = await C.get('/api/admin/vote-warnings');
  check('Pemain biasa ditolak dari /api/admin/vote-warnings (403)', r.status === 403, `status=${r.status}`);
  r = await ADM.get('/api/admin/vote-warnings');
  const bannedRows = (r.data.warnings || []).filter((w) => w.status === 'banned');
  check('GET /api/admin/vote-warnings: 6 baris (2 petisi + 2 vote + 2 ban)', r.status === 200 && (r.data.warnings || []).length === 6, `status=${r.status} n=${(r.data.warnings || []).length}`);
  check('Daftar admin memuat 2 baris BAN (X46 + Y46)', bannedRows.length === 2, JSON.stringify(bannedRows.map((w) => w.username)));
  // v7.0.31 pemilu wajib: tutup pemilu presiden kedua (elPres46b) supaya
  // tidak bocor sebagai pemilu OPEN ke seksi-seksi berikut — Nusantara
  // punya 11 dari 17 wilayah, jadi warga baru (region acak saat daftar)
  // hampir pasti mendarat di Nusantara dan terblokir di semua POST bila
  // pemilu ini masih open. Pemenang = B (citizen 2, 2 suara X46+Y46).
  db46.prepare('UPDATE elections SET closes_at = ? WHERE id = ?').run(Date.now() - 1000, elPres46b);
  await forceTick(P46);
  check('Pemilu presiden kedua [48] DITUTUP di akhir seksi (tidak bocor)', db46.prepare("SELECT status FROM elections WHERE id = ?").get(elPres46b).status === 'closed');
  db46.close();

  console.log('\n[49] v5.7.27 — Partai bercabang per wilayah: wilayah asal + cabang + backfill');
  const FB = new Client(); const MB = new Client(); const F2 = new Client();
  const AB = new Client(); const LB = new Client(); const ML = new Client();
  [FB, MB, F2, AB, LB, ML].forEach((c, i) => { c.extraHeaders = { 'X-Forwarded-For': '127.0.0.' + (61 + i) }; });
  const branchUsers = [
    [FB, 'ketua-cabang@test.local', 'ketua_cabang'], [MB, 'anggota-cabang@test.local', 'anggota_cabang'],
    [F2, 'ketua-lamaran@test.local', 'ketua_lamaran'], [AB, 'pelamar-cabang@test.local', 'pelamar_cabang'],
    [LB, 'ketua-lama@test.local', 'ketua_lama'], [ML, 'anggota-lama@test.local', 'anggota_lama'],
  ];
  const branchIds = {};
  for (const [c, email, username] of branchUsers) {
    r = await c.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`Daftar ${username}`, r.status === 200 && r.data.ok, `status=${r.status}`);
    branchIds[username] = (await c.get('/api/me')).data.citizen.id;
  }
  const db44 = new DatabaseSync(DB_PATH);
  const jakartaId = db44.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
  const riauId = db44.prepare("SELECT id FROM regions WHERE name = 'Kepulauan Riau'").get().id;
  check('Wilayah uji: Jakarta + Kepulauan Riau ada', jakartaId > 0 && riauId > 0 && jakartaId !== riauId, `jakarta=${jakartaId} riau=${riauId}`);
  db44.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id IN (?,?)').run(branchIds.ketua_cabang, branchIds.ketua_lamaran);
  db44.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?)').run(jakartaId, jakartaId, branchIds.ketua_cabang, branchIds.ketua_lamaran);
  db44.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?,?)').run(riauId, riauId, branchIds.anggota_cabang, branchIds.pelamar_cabang, branchIds.ketua_lama);
  db44.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(jakartaId, jakartaId, branchIds.anggota_lama);
  // --- (a) Pendirian mencatat wilayah asal ketua.
  r = await FB.post('/api/parties', { name: 'Partai Cabang', tag: 'CAB', ideology: 'Progresif', type: 'open' });
  check('Ketua di Jakarta dirikan partai (open)', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  const cabPartyId = r.data.partyId;
  const cabRow = db44.prepare('SELECT region_id FROM parties WHERE id = ?').get(cabPartyId);
  check('Partai baru: region_id = Jakarta (wilayah ketua)', cabRow?.region_id === jakartaId, `region_id=${cabRow?.region_id}`);
  const cabLeader = db44.prepare('SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ?').get(cabPartyId, branchIds.ketua_cabang);
  check('Ketua tercatat anggota cabang wilayah asal', cabLeader?.region_id === jakartaId, `region_id=${cabLeader?.region_id}`);
  // --- (b) Gabung dari Riau → cabang Riau.
  r = await MB.post(`/api/parties/${cabPartyId}/join`, {});
  check('Anggota di Riau gabung (member) + display cabang Riau', r.status === 200 && r.data.role === 'member'
    && r.data.display_name === 'Partai Cabang cabang Kepulauan Riau', `status=${r.status} display=${r.data.display_name}`);
  const cabMember = db44.prepare('SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ?').get(cabPartyId, branchIds.anggota_cabang);
  check('Anggota tercatat cabang Riau (bukan markas)', cabMember?.region_id === riauId, `region_id=${cabMember?.region_id}`);
  r = await MB.get('/api/parties');
  const cabForMb = (r.data.parties || []).find((x) => x.id === cabPartyId);
  check('Daftar partai dilihat dari Riau: "Partai Cabang cabang Kepulauan Riau"',
    cabForMb?.display_name === 'Partai Cabang cabang Kepulauan Riau' && cabForMb?.home_region_name === 'Jakarta'
    && cabForMb?.branch_region_name === 'Kepulauan Riau' && r.data.mine?.display_name === 'Partai Cabang cabang Kepulauan Riau',
    `display=${cabForMb?.display_name} home=${cabForMb?.home_region_name}`);
  r = await FB.get('/api/parties');
  const cabForFb = (r.data.parties || []).find((x) => x.id === cabPartyId);
  check('Daftar partai dilihat dari Jakarta (wilayah asal): nama polos "Partai Cabang"',
    cabForFb?.display_name === 'Partai Cabang' && cabForFb?.home_region_name === 'Jakarta',
    `display=${cabForFb?.display_name}`);
  r = await FB.get(`/api/parties/${cabPartyId}`);
  const mbRow = (r.data.members || []).find((m) => m.username === 'anggota_cabang');
  const fbRow = (r.data.members || []).find((m) => m.username === 'ketua_cabang');
  check('Detail: anggota Riau is_home=false + region Kepulauan Riau; ketua is_home=true + Markas',
    r.data.party.display_name === 'Partai Cabang' && mbRow?.is_home === false && mbRow?.region_name === 'Kepulauan Riau'
    && fbRow?.is_home === true && fbRow?.region_name === 'Jakarta',
    `mb=${JSON.stringify(mbRow)} fb=${JSON.stringify(fbRow)}`);
  r = await MB.get('/api/notifications');
  check('Notifikasi gabung memakai nama cabang Riau',
    (r.data.notifications || []).some((n) => (n.content || '').includes('Partai Cabang cabang Kepulauan Riau')),
    `notif=${(r.data.notifications || []).length}`);
  // --- (c) Kartu undangan partai di chat memakai display name pembaca.
  r = await FB.post('/api/chat/global', { content: 'Gabung partaiku: Partai Cabang!', party_id: cabPartyId });
  check('Ketua bagikan partai ke Global', r.status === 200, `status=${r.status}`);
  r = await MB.get('/api/chat/global');
  const cabCardMb = (r.data.messages || []).find((m) => m.party_id === cabPartyId);
  check('Kartu partai di chat dilihat dari Riau: "Partai Cabang cabang Kepulauan Riau"',
    cabCardMb?.party_name === 'Partai Cabang cabang Kepulauan Riau', `party_name=${cabCardMb?.party_name}`);
  r = await FB.get('/api/chat/global');
  const cabCardFb = (r.data.messages || []).find((m) => m.party_id === cabPartyId);
  check('Kartu partai di chat dilihat dari Jakarta: nama polos',
    cabCardFb?.party_name === 'Partai Cabang', `party_name=${cabCardFb?.party_name}`);
  // --- (d) Lamaran (application): cabang tercatat saat melamar, approve tidak mengubah.
  r = await F2.post('/api/parties', { name: 'Partai Lamaran', tag: 'LAM', ideology: 'Sosialis', type: 'application' });
  check('Ketua kedua dirikan partai lamaran di Jakarta', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status}`);
  const lamPartyId = r.data.partyId;
  r = await AB.post(`/api/parties/${lamPartyId}/join`, {});
  check('Pelamar di Riau melamar (pending) + display cabang Riau', r.status === 200 && r.data.role === 'pending'
    && r.data.display_name === 'Partai Lamaran cabang Kepulauan Riau', `status=${r.status} display=${r.data.display_name}`);
  const lamPending = db44.prepare("SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ? AND role = 'pending'").get(lamPartyId, branchIds.pelamar_cabang);
  check('Lamaran tercatat cabang Riau', lamPending?.region_id === riauId, `region_id=${lamPending?.region_id}`);
  r = await F2.get(`/api/parties/${lamPartyId}`);
  check('Ketua melihat lamaran dengan cabang Riau',
    (r.data.pending || []).some((x) => x.username === 'pelamar_cabang' && x.is_home === false && x.region_name === 'Kepulauan Riau'),
    `pending=${JSON.stringify(r.data.pending)}`);
  r = await F2.post(`/api/parties/${lamPartyId}/approve`, { citizen_id: branchIds.pelamar_cabang });
  check('Ketua setujui lamaran', r.status === 200 && r.data.ok, `status=${r.status}`);
  const lamMember = db44.prepare("SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ? AND role = 'member'").get(lamPartyId, branchIds.pelamar_cabang);
  check('Approve tidak mengubah cabang (tetap Riau)', lamMember?.region_id === riauId, `region_id=${lamMember?.region_id}`);
  r = await AB.get('/api/notifications');
  check('Notifikasi approve memakai nama cabang Riau',
    (r.data.notifications || []).some((n) => (n.content || '').includes('Partai Lamaran cabang Kepulauan Riau')),
    `notif=${(r.data.notifications || []).length}`);
  // --- (e) Pindah wilayah tidak mengubah cabang keanggotaan.
  db44.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(jakartaId, branchIds.anggota_cabang);
  r = await FB.get(`/api/parties/${cabPartyId}`);
  const mbRowMoved = (r.data.members || []).find((m) => m.username === 'anggota_cabang');
  check('Anggota pindah ke Jakarta: cabangnya tetap Riau',
    mbRowMoved?.region_id === riauId && mbRowMoved?.is_home === false && mbRowMoved?.region_name === 'Kepulauan Riau',
    `row=${JSON.stringify(mbRowMoved)}`);
  r = await MB.get('/api/parties');
  const cabForMbMoved = (r.data.parties || []).find((x) => x.id === cabPartyId);
  check('Setelah pindah ke Jakarta, ia melihat nama polos (wilayahnya kini = markas)',
    cabForMbMoved?.display_name === 'Partai Cabang', `display=${cabForMbMoved?.display_name}`);
  // --- (f) Backfill partai + anggota lama (region_id NULL) + idempotent 2×.
  const legacyParty = db44.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, seats, created_at) VALUES ('Partai Lama','LMA','Konservatif',?,NULL,'open',0,?)").run(branchIds.ketua_lama, Date.now());
  const legacyId = Number(legacyParty.lastInsertRowid);
  db44.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,NULL,?)').run(legacyId, branchIds.ketua_lama, 'leader', Date.now());
  db44.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,NULL,?)').run(legacyId, branchIds.anggota_lama, 'member', Date.now());
  db44.prepare('UPDATE citizens SET party_id = ? WHERE id IN (?,?)').run(legacyId, branchIds.ketua_lama, branchIds.anggota_lama);
  db44.prepare("DELETE FROM db_meta WHERE key IN ('schema_version', 'party_branches_2026_11_28')").run();
  db44.close();
  stop();
  await sleep(500);
  const upBf = await startServer();
  check('Server restart untuk migrasi backfill', upBf);
  const db44b = new DatabaseSync(DB_PATH);
  const legacyRow = db44b.prepare('SELECT region_id FROM parties WHERE id = ?').get(legacyId);
  check('Backfill: partai lama region_id = Riau (wilayah ketuanya)',
    legacyRow?.region_id === riauId, `region_id=${legacyRow?.region_id}`);
  const legacyLeader = db44b.prepare('SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ?').get(legacyId, branchIds.ketua_lama);
  const legacyMember = db44b.prepare('SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ?').get(legacyId, branchIds.anggota_lama);
  check('Backfill: anggota lama ikut wilayahnya masing-masing (ketua Riau, anggota Jakarta)',
    legacyLeader?.region_id === riauId && legacyMember?.region_id === jakartaId,
    `ketua=${legacyLeader?.region_id} anggota=${legacyMember?.region_id}`);
  const marker = db44b.prepare("SELECT value FROM db_meta WHERE key = 'party_branches_2026_11_28'").get();
  check('Penanda migrasi party-branches tersimpan', !!marker?.value, `marker=${marker?.value || ''}`);
  db44b.prepare("DELETE FROM db_meta WHERE key IN ('schema_version', 'party_branches_2026_11_28')").run();
  db44b.close();
  stop();
  await sleep(500);
  const upBf2 = await startServer();
  check('Server restart kedua (idempotent)', upBf2);
  const db44c = new DatabaseSync(DB_PATH);
  const legacyRow2 = db44c.prepare('SELECT region_id FROM parties WHERE id = ?').get(legacyId);
  const legacyMember2 = db44c.prepare('SELECT region_id FROM party_members WHERE party_id = ? AND citizen_id = ?').get(legacyId, branchIds.anggota_lama);
  check('Migrasi ke-2: backfill tidak mengubah apa pun',
    legacyRow2?.region_id === riauId && legacyMember2?.region_id === jakartaId,
    `partai=${legacyRow2?.region_id} anggota=${legacyMember2?.region_id}`);
  db44c.close();

  // [51] v6.0.5 — Teman & Sosial (Squad C): permintaan mutual, daftar
  // teman di profil, indikator online, DM cepat ke teman. Ditaruh PALING
  // AKHIR (seperti [46]) supaya 3 akun uji tidak menggeser hitungan
  // populasi / ID publik yang di-assert seksi-seksi sebelumnya. Klien uji
  // pakai X-Forwarded-For sendiri (batas 20 pendaftaran/IP/24 jam).
  console.log('\n[51] v6.0.5 — Teman: kirim/terima permintaan, daftar + online, DM cepat');
  const FR1 = new Client(); const FR2 = new Client(); const FR3 = new Client();
  // Anti-ganda (v7.0.75): tiap akun daftar dari IP sendiri (dulu ketiganya
  // berbagi .47 — kini registrasi kedua dari IP sama ditolak).
  FR1.extraHeaders = { 'X-Forwarded-For': '203.0.113.47' };
  FR2.extraHeaders = { 'X-Forwarded-For': '203.0.113.48' };
  FR3.extraHeaders = { 'X-Forwarded-For': '203.0.113.49' };  r = await FR1.post('/api/auth/register', { email: 'teman1@test.local', password: 'rahasia123', username: 'warga_teman1' });
  check('Daftar warga_teman1 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await FR2.post('/api/auth/register', { email: 'teman2@test.local', password: 'rahasia123', username: 'warga_teman2' });
  check('Daftar warga_teman2 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await FR3.post('/api/auth/register', { email: 'teman3@test.local', password: 'rahasia123', username: 'warga_teman3' });
  check('Daftar warga_teman3 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const fr1Id = (await FR1.get('/api/me')).data.citizen.id;
  const fr2Id = (await FR2.get('/api/me')).data.citizen.id;
  const fr3Id = (await FR3.get('/api/me')).data.citizen.id;
  r = await (await fetch(BASE + '/api/world')).json();
  check('Versi dunia 7.0.48', r.version === EXPECTED_VERSION, `version=${r.version}`);
  // Daftar awal kosong.
  r = await FR1.get('/api/friends');
  check('Daftar teman awal kosong', r.status === 200 && r.data.friends.length === 0 && r.data.incoming.length === 0 && r.data.outgoing.length === 0, `status=${r.status}`);
  // Validasi permintaan.
  r = await FR1.post('/api/friends/request', { username: 'tidak_ada_warga' });
  check('Minta teman ke username tak ada: 404', r.status === 404, `status=${r.status}`);
  r = await FR1.post('/api/friends/request', { username: 'warga_teman1' });
  check('Minta teman ke diri sendiri: 400', r.status === 400, `status=${r.status}`);
  // Alur utama: FR1 → FR2, FR2 terima.
  r = await FR1.post('/api/friends/request', { username: 'warga_teman2' });
  check('FR1 kirim permintaan ke FR2', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await FR1.get('/api/friends');
  check('FR1: outgoing berisi warga_teman2', r.data.outgoing.length === 1 && r.data.outgoing[0].username === 'warga_teman2');
  r = await FR2.get('/api/friends');
  check('FR2: incoming berisi warga_teman1', r.data.incoming.length === 1 && r.data.incoming[0].username === 'warga_teman1');
  r = await FR1.post('/api/friends/request', { username: 'warga_teman2' });
  check('Permintaan ganda ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await FR1.post('/api/friends/accept', { username: 'warga_teman2' });
  check('Pengirim TIDAK bisa menerima permintaannya sendiri (400)', r.status === 400, `status=${r.status}`);
  r = await FR2.post('/api/friends/accept', { username: 'warga_teman1' });
  check('FR2 terima permintaan FR1', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await FR1.get('/api/friends');
  check('FR1: berteman dengan warga_teman2', r.data.friends.length === 1 && r.data.friends[0].username === 'warga_teman2' && r.data.outgoing.length === 0);
  r = await FR2.get('/api/friends');
  check('FR2: berteman dengan warga_teman1', r.data.friends.length === 1 && r.data.friends[0].username === 'warga_teman1' && r.data.incoming.length === 0);
  r = await FR1.post('/api/friends/request', { username: 'warga_teman2' });
  check('Minta teman ke yang sudah berteman: 400', r.status === 400, `status=${r.status}`);
  // Indikator online: FR2 baru memanggil /api/me (heartbeat < 5 menit).
  r = await FR2.get('/api/me');
  check('Heartbeat FR2 (/api/me) 200', r.status === 200);
  r = await FR1.get('/api/friends');
  check('FR1 melihat FR2 online', r.data.friends[0].online === true, `online=${r.data.friends[0].online}`);
  // DM cepat ke teman (pakai citizen_id dari daftar teman).
  r = await FR1.post('/api/dms/' + fr2Id, { content: 'Halo teman!' });
  check('DM cepat FR1 → FR2 berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await FR2.get('/api/dms/' + fr1Id);
  check('FR2 membaca DM dari FR1', r.status === 200 && r.data.messages.some((m) => m.content === 'Halo teman!'));
  // Tolak: FR1 → FR3, FR3 tolak, lalu FR1 bisa kirim lagi.
  r = await FR1.post('/api/friends/request', { username: 'warga_teman3' });
  check('FR1 kirim permintaan ke FR3', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await FR3.post('/api/friends/decline', { username: 'warga_teman1' });
  check('FR3 tolak permintaan FR1', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await FR1.get('/api/friends');
  check('Setelah ditolak: outgoing FR1 kosong', r.data.outgoing.length === 0);
  r = await FR1.post('/api/friends/request', { username: 'warga_teman3' });
  check('Setelah ditolak: FR1 bisa kirim lagi', r.status === 200 && r.data.ok, `status=${r.status}`);
  // Batalkan: FR1 batalkan permintaan ke FR3.
  r = await FR1.post('/api/friends/cancel', { username: 'warga_teman3' });
  check('FR1 batalkan permintaan ke FR3', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await FR3.get('/api/friends');
  check('Setelah dibatalkan: incoming FR3 kosong', r.data.incoming.length === 0);
  // Blokir: FR2 blokir FR3 → FR3 tidak bisa minta teman ke FR2.
  r = await FR2.post('/api/chat/block', { citizen_id: fr3Id });
  check('FR2 blokir FR3', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await FR3.post('/api/friends/request', { username: 'warga_teman2' });
  check('Yang diblokir tidak bisa kirim permintaan (400)', r.status === 400, `status=${r.status}`);
  r = await FR2.post('/api/chat/unblock', { citizen_id: fr3Id });
  check('FR2 buka blokir FR3', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await FR3.post('/api/friends/request', { username: 'warga_teman2' });
  check('Setelah dibuka blokirnya: FR3 bisa kirim permintaan', r.status === 200 && r.data.ok, `status=${r.status}`);
  await FR2.post('/api/friends/decline', { username: 'warga_teman3' });
  // Hapus teman: FR1 hapus FR2 → kedua daftar kosong.
  r = await FR1.post('/api/friends/remove', { username: 'warga_teman2' });
  check('FR1 hapus FR2 dari teman', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await FR1.get('/api/friends');
  check('Setelah dihapus: daftar teman FR1 kosong', r.data.friends.length === 0);
  r = await FR2.get('/api/friends');
  check('Setelah dihapus: daftar teman FR2 kosong', r.data.friends.length === 0);
  r = await FR1.post('/api/friends/remove', { username: 'warga_teman2' });
  check('Hapus yang bukan teman: 400', r.status === 400, `status=${r.status}`);
  // Tanpa login: 401.
  const FANON = new Client();
  r = await FANON.get('/api/friends');
  check('GET /api/friends tanpa login: 401', r.status === 401, `status=${r.status}`);

  setDayO(1);

  console.log('\n[52] v6.0.5 — Harian Hidup (Squad D): rotasi misi, streak klaim, away, sensus, medali');
  const V6 = new Client();
  // IP sendiri (pola seksi lain): daftar di akhir suite dari IP default
  // bisa menabrak batas in-memory 30/menit/IP → 429.
  V6.extraHeaders = { 'X-Forwarded-For': '127.0.0.99' };
  r = await V6.post('/api/auth/register', { email: 'warga_v6@test.local', password: 'rahasia123', username: 'warga_v6' });
  check('Daftar warga V6 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meV6 = (await V6.get('/api/me')).data;
  check('/api/me warga baru: claim_streak 0', meV6.citizen.claim_streak === 0, `streak=${meV6.citizen.claim_streak}`);
  r = await V6.get('/api/missions');
  check('GET /api/missions hari 1: 6 misi (4 rotasi + 2 misi chat wajib)',
    r.data.worldDay === 1 && (r.data.missions || []).length === 6 &&
    (r.data.missions || []).map((m) => m.key).join(',') === 'energy,bread,chat,shift,chat_global,chat_indonesia',
    JSON.stringify((r.data.missions || []).map((m) => m.key)));
  r = await V6.post('/api/missions/claim', { key: 'trade' });
  check("klaim misi 'trade' di hari 1 ditolak 400 (bukan misi hari ini)", r.status === 400, `status=${r.status}`);
  r = await V6.post('/api/claim');
  // Hadiah klaim = emas streak (hari 1 = 5) + bonus anggaran/ideologi (+2)
  // bila negara asal V6 sedang memberlakukannya — dibaca dari respons
  // (budgetBonus), bukan diasumsikan 0: V6 spawn acak, bisa di negara
  // berideologi Sosialisme / beranggaran 'claim' dari seksi e2e sebelumnya.
  const streakGold = (streak, rc) => (streak === 7 ? 11 : 5) + (rc.budgetBonus ? 2 : 0);
  check('klaim hari 1: +5 emas kotor, bersih kotor−pajak (v7.0.1), claimStreak 1',
    r.status === 200 && Math.abs(r.data.reward.gold - (streakGold(1, r.data) - Number(r.data.tax?.goldTax || 0))) < 0.01 && r.data.claimStreak === 1, `gold=${r.data.reward?.gold} streak=${r.data.claimStreak} budgetBonus=${r.data.budgetBonus}`);
  const v6Id = meV6.citizen.id;
  const yesterdayV6 = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  dbS6.prepare('UPDATE citizens SET last_claim_date = ?, claim_streak = 6 WHERE id = ?').run(yesterdayV6, v6Id);
  r = await V6.post('/api/claim');
  check('klaim streak hari ke-7: +11 emas kotor, bersih kotor−pajak (v7.0.1), claimStreak 7',
    r.status === 200 && Math.abs(r.data.reward.gold - (streakGold(7, r.data) - Number(r.data.tax?.goldTax || 0))) < 0.01 && r.data.claimStreak === 7, `gold=${r.data.reward?.gold} streak=${r.data.claimStreak} budgetBonus=${r.data.budgetBonus}`);
  dbS6.prepare("UPDATE citizens SET last_claim_date = '2000-01-01', claim_streak = 7 WHERE id = ?").run(v6Id);
  r = await V6.post('/api/claim');
  check('klaim setelah bolong: reset streak 1, +5 emas kotor, bersih kotor−pajak (v7.0.1)',
    r.status === 200 && Math.abs(r.data.reward.gold - (streakGold(1, r.data) - Number(r.data.tax?.goldTax || 0))) < 0.01 && r.data.claimStreak === 1, `gold=${r.data.reward?.gold} streak=${r.data.claimStreak} budgetBonus=${r.data.budgetBonus}`);
  r = await V6.get('/api/away');
  check('GET /api/away: notifications, dms, sales, wars, elections, mentions',
    Array.isArray(r.data.notifications) && Array.isArray(r.data.dms) && !!r.data.sales &&
    Array.isArray(r.data.wars) && Array.isArray(r.data.elections) && Array.isArray(r.data.mentions),
    `keys=${Object.keys(r.data).join(',')}`);
  r = await V6.get('/api/census');
  check('GET /api/census: 6 ranking',
    Array.isArray(r.data.richest) && Array.isArray(r.data.strongest) && Array.isArray(r.data.press) &&
    Array.isArray(r.data.nightOwls) && Array.isArray(r.data.workers) && Array.isArray(r.data.traders),
    `keys=${Object.keys(r.data).join(',')}`);
  r = await V6.get('/api/achievements');
  const achKeys = (r.data.achievements || []).map((a) => a.key);
  check('medali v6 ada 6: war_hero, hard_worker, media_mogul, party_founder, diplomat, veteran',
    ['war_hero', 'hard_worker', 'media_mogul', 'party_founder', 'diplomat', 'veteran'].every((k) => achKeys.includes(k)),
    `total=${achKeys.length}`);
  check('medali media_mogul target 1000 pembaca',
    (r.data.achievements || []).find((a) => a.key === 'media_mogul')?.target === 1000);
  // Regresi login (pelajaran v5.7.16): setelah semua fitur v6, login tetap jalan.
  const V6L = new Client();
  V6L.extraHeaders = { 'X-Forwarded-For': '127.0.0.99' };
  r = await V6L.post('/api/auth/login', { email: 'warga_v6@test.local', password: 'rahasia123' });
  check('login warga V6 tetap berhasil setelah fitur v6 (200)', r.status === 200 && r.data.ok, `status=${r.status}`);

  // [53] v6.0.10 — Premium Emas + Bebas Iklan: beli Premium pakai emas
  // (100 emas/hari flat, cap total 365 hari), adsFree = Premium sisa
  // > 7 hari (server tolak /api/ads/*), statistik "Premium Laku Hari
  // Ini" di overview admin (pembelian emas + grant manual PEMBELIAN;
  // grant HADIAH tidak dihitung). Ditaruh PALING AKHIR (seperti [51]/[52])
  // supaya akun uji tidak menggeser hitungan populasi / ID publik seksi
  // sebelumnya. Catatan: premiumDaysLeft = floor — beli 30 hari lalu
  // langsung dicek = 29 (30 hari dikurangi selisih milidetik), jadi
  // assert memakai rentang, bukan angka mutlak.
  console.log('\n[53] v6.0.10 — Premium Emas + Bebas Iklan: 100 emas/hari, adsFree > 7 hari, statistik admin');
  const PR1 = new Client(); const PR2 = new Client();
  // Anti-ganda (v7.0.75): tiap akun daftar dari IP sendiri.
  PR1.extraHeaders = { 'X-Forwarded-For': '203.0.113.53' };
  PR2.extraHeaders = { 'X-Forwarded-For': '203.0.113.79' };
  r = await PR1.post('/api/auth/register', { email: 'premium1@test.local', password: 'rahasia123', username: 'warga_premium1' });
  check('Daftar warga_premium1 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PR2.post('/api/auth/register', { email: 'premium2@test.local', password: 'rahasia123', username: 'warga_premium2' });
  check('Daftar warga_premium2 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const pr1UserId = (await PR1.get('/api/me')).data.citizen.user_id;
  const pr2UserId = (await PR2.get('/api/me')).data.citizen.user_id;
  let mePr1 = (await PR1.get('/api/me')).data;
  check('/api/me: pemain baru adsFree false, premiumDaysLeft 0', mePr1.adsFree === false && mePr1.premiumDaysLeft === 0, `adsFree=${mePr1.adsFree} days=${mePr1.premiumDaysLeft}`);
  // Tanpa adsFree, /api/ads/start memberi token (server e2e di-boot
  // dengan ADINPLAY_PROPERTY_ID test) — kontrol positif: endpoint
  // berfungsi, jadi 403 di bawah memang penolakan adsFree, bukan
  // endpoint rusak.
  r = await PR1.post('/api/ads/start', {});
  check('Tanpa adsFree: /api/ads/start 200 + token 64 hex', r.status === 200 && typeof r.data.token === 'string' && r.data.token.length === 64, `status=${r.status}`);
  // Validasi pembelian.
  r = await PR1.post('/api/shop/premium-gold', { days: 0 });
  check('Beli Premium 0 hari ditolak 400', r.status === 400, `status=${r.status}`);
  r = await PR1.post('/api/shop/premium-gold', { days: -5 });
  check('Beli Premium -5 hari ditolak 400', r.status === 400, `status=${r.status}`);
  r = await PR1.post('/api/shop/premium-gold', { days: 1 });
  check('Beli 1 hari tanpa emas ditolak 400 (emas tidak cukup)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  // Isi emas via admin, lalu beli.
  r = await ADM.post('/api/admin/gold', { user_id: pr1UserId, amount: 1000 });
  check('Admin: beri +1000 emas ke PR1', r.status === 200 && r.data.ok, `status=${r.status}`);
  mePr1 = (await PR1.get('/api/me')).data;
  check('Emas PR1: 50 → 1050', mePr1.citizen.gold === 1050, `emas=${mePr1.citizen.gold}`);
  // Cap total 365 hari: beli 366 hari ditolak — pertama karena emas
  // kurang (1.050 < 36.600), lalu dengan emas cukup karena cap.
  r = await PR1.post('/api/shop/premium-gold', { days: 366 });
  check('Beli 366 hari ditolak 400 (emas kurang)', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/gold', { user_id: pr1UserId, amount: 40000 });
  check('Admin: beri +40000 emas ke PR1 (untuk uji cap)', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PR1.post('/api/shop/premium-gold', { days: 366 });
  check('Beli 366 hari dengan emas cukup ditolak 400 (cap 365 hari)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  mePr1 = (await PR1.get('/api/me')).data;
  check('Emas PR1 tidak berkurang setelah pembelian gagal (atomik)', mePr1.citizen.gold === 41050, `emas=${mePr1.citizen.gold}`);
  // Beli 30 hari (3.000 emas) — sukses.
  const ovBefore = (await ADM.get('/api/admin/overview')).data;
  r = await PR1.post('/api/shop/premium-gold', { days: 30 });
  check('Beli Premium 30 hari sukses: -3000 emas, premium_until +30 hari', r.status === 200 && r.data.ok && r.data.days === 30 && r.data.goldPaid === 3000 && r.data.premium_until > Date.now() + 29 * 86400000, `status=${r.status} ${JSON.stringify(r.data)}`);
  mePr1 = (await PR1.get('/api/me')).data;
  check('Emas PR1: 41050 → 38050 setelah beli 30 hari', mePr1.citizen.gold === 38050, `emas=${mePr1.citizen.gold}`);
  check('/api/me: adsFree true + premiumDaysLeft ~29 setelah beli 30 hari', mePr1.adsFree === true && mePr1.premiumDaysLeft >= 29 && mePr1.premiumDaysLeft <= 30, `adsFree=${mePr1.adsFree} days=${mePr1.premiumDaysLeft}`);
  // adsFree: keempat endpoint iklan ditolak 403.
  r = await PR1.post('/api/ads/start', {});
  check('adsFree: /api/ads/start ditolak 403', r.status === 403, `status=${r.status}`);
  r = await PR1.post('/api/ads/reward', { token: 'x' });
  check('adsFree: /api/ads/reward ditolak 403', r.status === 403, `status=${r.status}`);
  r = await PR1.post('/api/ads/banner/start', {});
  check('adsFree: /api/ads/banner/start ditolak 403', r.status === 403, `status=${r.status}`);
  r = await PR1.post('/api/ads/banner/reward', { token: 'x' });
  check('adsFree: /api/ads/banner/reward ditolak 403', r.status === 403, `status=${r.status}`);
  // Perpanjang dari sisa yang ada (bukan dari sekarang): beli 10 hari lagi.
  r = await PR1.post('/api/shop/premium-gold', { days: 10 });
  check('Perpanjang 10 hari sukses: -1000 emas', r.status === 200 && r.data.ok && r.data.goldPaid === 1000, `status=${r.status}`);
  mePr1 = (await PR1.get('/api/me')).data;
  check('/api/me: premiumDaysLeft ~39 setelah perpanjang (30+10)', mePr1.premiumDaysLeft >= 39 && mePr1.premiumDaysLeft <= 40, `days=${mePr1.premiumDaysLeft}`);
  check('Emas PR1: 38050 → 37050 setelah perpanjang 10 hari', mePr1.citizen.gold === 37050, `emas=${mePr1.citizen.gold}`);
  // Statistik admin: delta sejak ovBefore — 2 pembelian emas (30+10
  // hari, 4.000 emas). Grant manual PEMBELIAN dicatat, HADIAH tidak.
  let ovAfter = (await ADM.get('/api/admin/overview')).data;
  check('Overview: premiumSoldToday +2 setelah 2 pembelian emas', ovAfter.premiumSoldToday === ovBefore.premiumSoldToday + 2, `sebelum=${ovBefore.premiumSoldToday} sesudah=${ovAfter.premiumSoldToday}`);
  check('Overview: premiumDaysSoldToday +40 hari', ovAfter.premiumDaysSoldToday === ovBefore.premiumDaysSoldToday + 40, `sebelum=${ovBefore.premiumDaysSoldToday} sesudah=${ovAfter.premiumDaysSoldToday}`);
  check('Overview: premiumGoldToday +4000 emas', ovAfter.premiumGoldToday === ovBefore.premiumGoldToday + 4000, `sebelum=${ovBefore.premiumGoldToday} sesudah=${ovAfter.premiumGoldToday}`);
  // Grant manual: kind default server = 'hadiah' — PEMBELIAN harus
  // dikirim eksplisit (1 bulan = 30 hari, gold_paid 0).
  r = await ADM.post('/api/admin/premium', { user_id: pr2UserId, months: 1, kind: 'pembelian' });
  check('Admin: grant Premium PEMBELIAN 1 bulan ke PR2', r.status === 200 && r.data.ok, `status=${r.status}`);
  ovAfter = (await ADM.get('/api/admin/overview')).data;
  check('Overview: premiumSoldToday +1 setelah grant PEMBELIAN', ovAfter.premiumSoldToday === ovBefore.premiumSoldToday + 3, `sesudah=${ovAfter.premiumSoldToday}`);
  check('Overview: premiumDaysSoldToday +30 hari (grant PEMBELIAN)', ovAfter.premiumDaysSoldToday === ovBefore.premiumDaysSoldToday + 70, `sesudah=${ovAfter.premiumDaysSoldToday}`);
  check('Overview: premiumGoldToday tetap (grant manual tanpa emas)', ovAfter.premiumGoldToday === ovBefore.premiumGoldToday + 4000, `sesudah=${ovAfter.premiumGoldToday}`);
  r = await ADM.post('/api/admin/premium', { user_id: pr2UserId, months: 1, kind: 'hadiah' });
  check('Admin: grant Premium HADIAH 1 bulan ke PR2', r.status === 200 && r.data.ok, `status=${r.status}`);
  ovAfter = (await ADM.get('/api/admin/overview')).data;
  check('Overview: grant HADIAH TIDAK mengubah statistik penjualan', ovAfter.premiumSoldToday === ovBefore.premiumSoldToday + 3 && ovAfter.premiumDaysSoldToday === ovBefore.premiumDaysSoldToday + 70 && ovAfter.premiumGoldToday === ovBefore.premiumGoldToday + 4000, `sold=${ovAfter.premiumSoldToday} days=${ovAfter.premiumDaysSoldToday} gold=${ovAfter.premiumGoldToday}`);
  // PR2 kini premium ~60 hari → adsFree juga.
  const mePr2 = (await PR2.get('/api/me')).data;
  check('/api/me PR2: adsFree true setelah grant 2 bulan', mePr2.adsFree === true && mePr2.premiumDaysLeft >= 59, `adsFree=${mePr2.adsFree} days=${mePr2.premiumDaysLeft}`);

  console.log('\n[55] v6.0.19 — Customer Service: thread pemain + balas agen CS/admin + riwayat admin');
  const CS = new Client(); const CSB = new Client(); const CSA = new Client();
  CS.extraHeaders = { 'X-Forwarded-For': '127.0.0.66' };
  CSB.extraHeaders = { 'X-Forwarded-For': '127.0.0.67' };
  CSA.extraHeaders = { 'X-Forwarded-For': '127.0.0.68' };
  r = await CS.post('/api/auth/register', { email: 'cs-a@test.local', password: 'rahasia123', username: 'cs_a' });
  check('Daftar pemain CS A', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await CS.get('/api/cs/thread');
  check('Thread kosong sebelum pesan pertama', r.status === 200 && r.data.thread === null && (r.data.messages || []).length === 0, JSON.stringify(r.data));
  r = await CS.post('/api/cs/messages', { body: 'Halo, saya tidak bisa buka pasar. Tolong bantu.' });
  check('Kirim pesan CS pertama 200 (thread terbentuk)', r.status === 200 && r.data.ok && r.data.threadId, `status=${r.status}`);
  const csThreadId = r.data.threadId;
  r = await CS.get('/api/cs/thread');
  check('Thread milik sendiri berisi 1 pesan pemain', r.status === 200 && r.data.messages.length === 1 && r.data.messages[0].sender === 'player', `n=${r.data.messages.length}`);
  check('Status thread open', r.data.thread?.status === 'open', `status=${r.data.thread?.status}`);
  r = await CS.post('/api/cs/messages', { body: 'Pesan kedua terlalu cepat.' });
  check('Pesan kedua dalam 5 detik ditolak 400 (cooldown)', r.status === 400, `status=${r.status}`);
  r = await CS.post('/api/cs/messages', { body: '   ' });
  check('Pesan kosong ditolak 400', r.status === 400, `status=${r.status}`);
  r = await CS.post('/api/cs/messages', { body: 'x'.repeat(1001) });
  check('Pesan >1000 karakter ditolak 400', r.status === 400, `status=${r.status}`);
  // Pemain B: thread-nya sendiri kosong — TIDAK bisa membaca thread A.
  r = await CSB.post('/api/auth/register', { email: 'cs-b@test.local', password: 'rahasia123', username: 'cs_b' });
  check('Daftar pemain CS B', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await CSB.get('/api/cs/thread');
  check('Pemain B tidak melihat thread A (thread B kosong)', r.status === 200 && r.data.thread === null, JSON.stringify(r.data));
  r = await CSB.get('/api/admin/cs');
  check('Pemain biasa GET /api/admin/cs ditolak 403', r.status === 403, `status=${r.status}`);
  r = await CSB.post('/api/admin/cs/' + csThreadId + '/reply', { body: 'Saya bukan staf.' });
  check('Pemain biasa balas CS ditolak 403', r.status === 403, `status=${r.status}`);
  // Akun agen CS: daftar lalu set flag is_cs_agent via DB (akun dibuat
  // parent setelah merge; di tes flag di-set langsung).
  r = await CSA.post('/api/auth/register', { email: 'cs-agent@test.local', password: 'rahasia123', username: 'cs_agent' });
  check('Daftar akun agen CS', r.status === 200 && r.data.ok, `status=${r.status}`);
  const csAgentUserId = (await CSA.get('/api/me')).data.user.id;
  {
    const dbC = new DatabaseSync(DB_PATH);
    dbC.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(csAgentUserId);
    dbC.close();
  }
  r = await CSA.get('/api/admin/cs');
  check('Agen CS bisa baca daftar thread admin', r.status === 200 && Array.isArray(r.data.threads) && r.data.threads.length === 1, `n=${r.data.threads?.length}`);
  check('Daftar admin: thread A unread 1 (pesan pemain belum dibaca staf)', r.data.threads[0]?.unread === 1, `unread=${r.data.threads[0]?.unread}`);
  r = await CSA.get('/api/admin/players');
  check('Agen CS TIDAK bisa buka daftar pemain admin (403)', r.status === 403, `status=${r.status}`);
  r = await CSA.post('/api/admin/gold', { user_id: csAgentUserId, amount: 50 });
  check('Agen CS TIDAK bisa grant emas (403)', r.status === 403, `status=${r.status}`);
  r = await CSA.get('/api/admin/cs/' + csThreadId);
  check('Agen CS buka detail thread', r.status === 200 && r.data.messages.length === 1, `n=${r.data.messages?.length}`);
  r = await CSA.get('/api/admin/cs');
  check('Setelah dibuka staf, unread thread jadi 0', r.data.threads[0]?.unread === 0, `unread=${r.data.threads[0]?.unread}`);
  // Balasan agen CS → pemain melihatnya + dot belum-dibaca + notifikasi.
  r = await CSA.post('/api/admin/cs/' + csThreadId + '/reply', { body: 'Halo! Coba tutup lalu buka lagi halaman Pasar. Kalau masih error, kirim screenshot-nya di sini.' });
  check('Agen CS balas 200 (sender agent)', r.status === 200 && r.data.ok && r.data.sender === 'agent', `status=${r.status} sender=${r.data.sender}`);
  r = await CS.get('/api/cs/unread');
  check('Pemain: balasan belum dibaca = 1 (dot)', r.status === 200 && r.data.unread === 1, `unread=${r.data.unread}`);
  r = await CS.get('/api/cs/thread');
  check('Pemain melihat balasan agen CS', r.data.messages.length === 2 && r.data.messages[1].sender === 'agent', `n=${r.data.messages.length}`);
  r = await CS.get('/api/cs/unread');
  check('Setelah dibuka pemain, unread jadi 0', r.data.unread === 0, `unread=${r.data.unread}`);
  r = await CS.get('/api/notifications');
  const csNotif = (r.data.notifications || r.data.items || []).find((n) => n.title === 'Balasan Customer Service');
  check('Pemain dapat notifikasi "Balasan Customer Service"', !!csNotif, `n=${(r.data.notifications || r.data.items || []).length}`);
  // Admin tutup/buka lagi; agen CS TIDAK bisa tutup.
  r = await CSA.post('/api/admin/cs/' + csThreadId + '/close', {});
  check('Agen CS TIDAK bisa menutup thread (403)', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/cs/' + csThreadId + '/close', {});
  check('Admin menutup thread 200', r.status === 200 && r.data.ok && r.data.status === 'closed', `status=${r.status}`);
  r = await ADM.get('/api/admin/cs?status=closed');
  check('Filter closed menampilkan thread A', (r.data.threads || []).some((t) => t.id === csThreadId), `n=${r.data.threads?.length}`);
  r = await ADM.post('/api/admin/cs/' + csThreadId + '/reopen', {});
  check('Admin membuka lagi thread 200', r.status === 200 && r.data.ok && r.data.status === 'open', `status=${r.status}`);
  r = await ADM.post('/api/admin/cs/' + csThreadId + '/reply', { body: 'Ini balasan dari admin.' });
  check('Admin balas 200 (sender admin)', r.status === 200 && r.data.ok && r.data.sender === 'admin', `status=${r.status} sender=${r.data.sender}`);
  // Thread closed lalu pemain kirim lagi → otomatis terbuka lagi.
  await sleep(5100);
  r = await ADM.post('/api/admin/cs/' + csThreadId + '/close', {});
  check('Admin menutup lagi untuk uji auto-reopen', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await CS.post('/api/cs/messages', { body: 'Masih belum bisa, tolong bantu lagi.' });
  check('Pesan pemain ke thread tertutup membuka lagi (reopened)', r.status === 200 && r.data.ok && r.data.reopened === true, `status=${r.status} reopened=${r.data.reopened}`);
  r = await CS.get('/api/cs/thread');
  check('Thread kembali open setelah pesan pemain', r.data.thread?.status === 'open', `status=${r.data.thread?.status}`);
  r = await ADM.get('/api/admin/cs/999999');
  check('Thread tak dikenal 404', r.status === 404, `status=${r.status}`);

  console.log('\n[57] v6.0.21 — Klaim Hadiah Iklan Premium tanpa menonton (video +30, banner +15, 5×/hari + jeda 1 jam per jenis)');
  const PC1 = new Client(); const PC2 = new Client();
  // Anti-ganda (v7.0.75): tiap akun daftar dari IP sendiri.
  PC1.extraHeaders = { 'X-Forwarded-For': '203.0.113.56' };
  PC2.extraHeaders = { 'X-Forwarded-For': '203.0.113.69' };
  r = await PC1.post('/api/auth/register', { email: 'premiumclaim1@test.local', password: 'rahasia123', username: 'warga_pclaim1' });
  check('Daftar warga_pclaim1 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PC2.post('/api/auth/register', { email: 'premiumclaim2@test.local', password: 'rahasia123', username: 'warga_pclaim2' });
  check('Daftar warga_pclaim2 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const pc1Id = (await PC1.get('/api/me')).data.citizen.id;
  const pc1UserId = (await PC1.get('/api/me')).data.citizen.user_id;
  let mePc2 = (await PC2.get('/api/me')).data;
  check('/api/me PC2 (non-adsFree): premiumClaim null', mePc2.premiumClaim === null, `premiumClaim=${JSON.stringify(mePc2.premiumClaim)}`);
  r = await PC2.post('/api/ads/premium-claim', { kind: 'video' });
  check('PC2 (non-adsFree) klaim video ditolak 403', r.status === 403, `status=${r.status}`);
  r = await PC1.post('/api/ads/premium-claim', { kind: 'banner' });
  check('PC1 (belum adsFree) klaim banner ditolak 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/gold', { user_id: pc1UserId, amount: 5000 });
  check('Admin: beri +5000 emas ke PC1', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PC1.post('/api/shop/premium-gold', { days: 30 });
  check('PC1: beli Premium 30 hari pakai emas', r.status === 200 && r.data.ok, `status=${r.status}`);
  let mePc1 = (await PC1.get('/api/me')).data;
  check('/api/me PC1: adsFree true', mePc1.adsFree === true && mePc1.premiumDaysLeft >= 29, `adsFree=${mePc1.adsFree} days=${mePc1.premiumDaysLeft}`);
  check('/api/me PC1: premiumClaim.video 0/5 tanpa jeda',
    mePc1.premiumClaim?.video.usedToday === 0 && mePc1.premiumClaim.video.remaining === 5 && mePc1.premiumClaim.video.nextAvailableAt === null,
    JSON.stringify(mePc1.premiumClaim?.video));
  check('/api/me PC1: premiumClaim.banner 0/5 tanpa jeda',
    mePc1.premiumClaim?.banner.usedToday === 0 && mePc1.premiumClaim.banner.remaining === 5 && mePc1.premiumClaim.banner.nextAvailableAt === null,
    JSON.stringify(mePc1.premiumClaim?.banner));
  r = await PC1.post('/api/ads/premium-claim', { kind: 'x' });
  check('PC1 klaim kind tidak valid ditolak 400', r.status === 400, `status=${r.status}`);
  const goldPc1Before = (await PC1.get('/api/me')).data.citizen.gold;
  r = await PC1.post('/api/ads/premium-claim', { kind: 'video' });
  check('PC1 klaim video: 200, +30 emas', r.status === 200 && r.data.ok && r.data.reward?.gold === 30, `status=${r.status} gold=${r.data.reward?.gold}`);
  mePc1 = (await PC1.get('/api/me')).data;
  check('Saldo PC1 naik +30 emas', mePc1.citizen.gold === goldPc1Before + 30, `emas=${mePc1.citizen.gold} sebelum=${goldPc1Before}`);
  check('premiumClaim.video: 1/5, jeda terisi',
    mePc1.premiumClaim.video.usedToday === 1 && mePc1.premiumClaim.video.remaining === 4 && typeof mePc1.premiumClaim.video.nextAvailableAt === 'number',
    JSON.stringify(mePc1.premiumClaim.video));
  r = await PC1.post('/api/ads/premium-claim', { kind: 'video' });
  check('PC1 klaim video kedua langsung: 429 (jeda 1 jam)', r.status === 429, `status=${r.status}`);
  const goldPc1B = (await PC1.get('/api/me')).data.citizen.gold;
  r = await PC1.post('/api/ads/premium-claim', { kind: 'banner' });
  check('PC1 klaim banner: 200, +15 emas (independen dari jeda video)', r.status === 200 && r.data.ok && r.data.reward?.gold === 15, `status=${r.status} gold=${r.data.reward?.gold}`);
  mePc1 = (await PC1.get('/api/me')).data;
  check('Saldo PC1 naik +15 emas', mePc1.citizen.gold === goldPc1B + 15, `emas=${mePc1.citizen.gold} sebelum=${goldPc1B}`);
  check('premiumClaim.banner: 1/5, jeda terisi',
    mePc1.premiumClaim.banner.usedToday === 1 && mePc1.premiumClaim.banner.remaining === 4 && typeof mePc1.premiumClaim.banner.nextAvailableAt === 'number',
    JSON.stringify(mePc1.premiumClaim.banner));
  r = await PC1.post('/api/ads/premium-claim', { kind: 'banner' });
  check('PC1 klaim banner kedua langsung: 429 (jeda 1 jam)', r.status === 429, `status=${r.status}`);
  // Endpoint lama tetap 403 untuk adsFree.
  r = await PC1.post('/api/ads/start', {});
  check('PC1: /api/ads/start tetap 403', r.status === 403, `status=${r.status}`);
  r = await PC1.post('/api/ads/banner/start', {});
  check('PC1: /api/ads/banner/start tetap 403', r.status === 403, `status=${r.status}`);
  // Geser waktu klaim -61 menit lewat DB: jeda habis, klaim lagi bisa.
  // Catatan tengah malam UTC: bila tes jalan 00:00–01:00 UTC, baris yang
  // digeser jatuh ke kemarin, jadi usedToday sesudah klaim ulang bisa 1
  // (bukan 2) — asersi di sini toleran (1..2), angka pastinya dicek di
  // premium-claim-dom.js yang tidak melewati tengah malam.
  {
    const dbP = new DatabaseSync(DB_PATH);
    dbP.prepare("UPDATE ad_rewards SET granted_at = granted_at - 61*60*1000 WHERE citizen_id = ? AND kind IN ('premium-video','premium-banner')").run(pc1Id);
    dbP.close();
  }
  r = await PC1.post('/api/ads/premium-claim', { kind: 'video' });
  check('PC1 klaim video setelah jeda habis: 200', r.status === 200 && r.data.reward?.gold === 30, `status=${r.status}`);
  r = await PC1.post('/api/ads/premium-claim', { kind: 'banner' });
  check('PC1 klaim banner setelah jeda habis: 200', r.status === 200 && r.data.reward?.gold === 15, `status=${r.status}`);
  mePc1 = (await PC1.get('/api/me')).data;
  check('premiumClaim PC1 sesudah klaim ulang: video 1..2/5, banner 1..2/5',
    mePc1.premiumClaim.video.usedToday >= 1 && mePc1.premiumClaim.video.usedToday <= 2 && mePc1.premiumClaim.banner.usedToday >= 1 && mePc1.premiumClaim.banner.usedToday <= 2,
    JSON.stringify(mePc1.premiumClaim));
  // Cap harian: tanam 5 baris premium-video hari ini (UTC) — dicek
  // SEBELUM jeda supaya error yang keluar error cap, bukan error jeda.
  {
    const dbP = new DatabaseSync(DB_PATH);
    dbP.prepare("DELETE FROM ad_rewards WHERE citizen_id = ? AND kind = 'premium-video'").run(pc1Id);
    const nowMs = Date.now();
    for (let i = 0; i < 5; i++) dbP.prepare('INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (?,?,?,?)').run(pc1Id, 30, nowMs, 'premium-video');
    dbP.close();
  }
  r = await PC1.post('/api/ads/premium-claim', { kind: 'video' });
  check('PC1 klaim video ke-6 hari ini: 429 (cap harian)', r.status === 429 && /Batas klaim harian/.test(r.data.error || ''), `status=${r.status} err=${r.data.error || ''}`);
  {
    const dbP = new DatabaseSync(DB_PATH);
    dbP.prepare("UPDATE ad_rewards SET granted_at = granted_at - 61*60*1000 WHERE citizen_id = ? AND kind = 'premium-banner'").run(pc1Id);
    dbP.close();
  }
  r = await PC1.post('/api/ads/premium-claim', { kind: 'banner' });
  check('PC1 klaim banner tetap berhasil walau video cap (batas independen)', r.status === 200 && r.data.reward?.gold === 15, `status=${r.status}`);
  mePc1 = (await PC1.get('/api/me')).data;
  check('premiumClaim PC1: video 5/5 (sisa 0)', mePc1.premiumClaim.video.usedToday === 5 && mePc1.premiumClaim.video.remaining === 0, JSON.stringify(mePc1.premiumClaim.video));
  // Jejak audit: 5 baris premium-video + 3 baris premium-banner di ad_rewards.
  {
    const dbP = new DatabaseSync(DB_PATH);
    const nV = dbP.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE citizen_id = ? AND kind = 'premium-video'").get(pc1Id).n;
    const nB = dbP.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE citizen_id = ? AND kind = 'premium-banner'").get(pc1Id).n;
    dbP.close();
    check('Audit ad_rewards PC1: 5× premium-video + 3× premium-banner', nV === 5 && nB === 3, `video=${nV} banner=${nB}`);
  }

  // [58] Daftar yang Akan Dibenarkan (v6.0.23): nomor antrean + versi + jenis.
  console.log('\n[58] Daftar yang Akan Dibenarkan');
  r = await NOADM.get('/api/fix-queue');
  check('Pemain: daftar perbaikan awal kosong', r.status === 200 && Array.isArray(r.data.items) && r.data.items.length === 0, `n=${r.data.items?.length}`);
  r = await B.post('/api/admin/fix-queue', { kind: 'bug', title: 'X' });
  check('Non-admin buat item perbaikan → 403', r.status === 403, `status=${r.status}`);
  r = await B.get('/api/admin/fix-queue');
  check('Non-admin baca daftar admin → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/fix-queue', { kind: 'ngaco', title: 'X' });
  check('Validasi: kind di luar bug/fitur → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/fix-queue', { kind: 'bug', title: '' });
  check('Validasi: title kosong → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/fix-queue', { kind: 'bug', title: 'x'.repeat(121) });
  check('Validasi: title 121 karakter → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/fix-queue', { kind: 'bug', title: 'X', version: '6.0' });
  check('Validasi: versi "6.0" bukan X.Y.Z → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/fix-queue', { kind: 'bug', title: 'Chat CS macet', detail: 'Daftar chat tidak bisa di-scroll.' });
  check('Admin buat item bug tanpa versi → queue_no 1', r.status === 200 && r.data.queue_no === 1, `status=${r.status} queue_no=${r.data.queue_no}`);
  const fqBugId = r.data.id;
  r = await ADM.post('/api/admin/fix-queue', { kind: 'fitur', title: 'Peta pulau baru', detail: 'Pulau baru di timur.', version: '6.0.21' });
  check('Admin buat item fitur versi 6.0.21 → queue_no 2', r.status === 200 && r.data.queue_no === 2, `status=${r.status} queue_no=${r.data.queue_no}`);
  const fqFiturId = r.data.id;
  r = await NOADM.get('/api/fix-queue');
  check('Pemain melihat 2 item, urut nomor antrean menaik',
    r.status === 200 && r.data.items?.length === 2 && r.data.items[0].queue_no === 1 && r.data.items[1].queue_no === 2,
    `n=${r.data.items?.length}`);
  check('Item #1: kind bug, versi null, status antrean',
    r.data.items[0].kind === 'bug' && r.data.items[0].version === null && r.data.items[0].status === 'antrean');
  check('Item #2: kind fitur, versi 6.0.21', r.data.items[1].kind === 'fitur' && r.data.items[1].version === '6.0.21');
  r = await ADM.post('/api/admin/fix-queue/' + fqBugId, { status: 'dikerjakan', version: '6.0.22' });
  check('Admin ubah #1: status dikerjakan + versi 6.0.22', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await ADM.post('/api/admin/fix-queue/' + fqFiturId, { status: 'ngaco' });
  check('Validasi ubah: status di luar daftar → 400', r.status === 400, `status=${r.status}`);
  r = await NOADM.get('/api/fix-queue');
  check('Setelah ubah: #1 (dikerjakan) tampil pertama, versi 6.0.22',
    r.data.items[0].queue_no === 1 && r.data.items[0].status === 'dikerjakan' && r.data.items[0].version === '6.0.22',
    `first=${r.data.items[0]?.queue_no}/${r.data.items[0]?.status}`);
  r = await ADM.post('/api/admin/fix-queue/' + fqBugId + '/delete', {});
  check('Admin hapus #1 → 200', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await NOADM.get('/api/fix-queue');
  check('Setelah hapus: hanya #2 tersisa', r.data.items?.length === 1 && r.data.items[0].queue_no === 2, `n=${r.data.items?.length}`);
  r = await ADM.post('/api/admin/fix-queue', { kind: 'bug', title: 'Setelah hapus' });
  check('Hapus tidak memakai ulang nomor: item baru = #3', r.status === 200 && r.data.queue_no === 3, `queue_no=${r.data.queue_no}`);
  r = await ADM.post('/api/admin/fix-queue/999999', { status: 'selesai' });
  check('Ubah item tak dikenal → 404', r.status === 404, `status=${r.status}`);
  // [62] Admin + agen CS tidak masuk peringkat (v6.0.27 + v7.0.7): akun
  // ADMIN (is_admin = 1) dan akun CUSTOMER SERVICE (is_cs_agent = 1)
  // dikecualikan dari semua daftar peringkat publik — filter di server.
  console.log('\n[62] Admin tidak masuk peringkat');
  const ADM2 = new Client();
  const CS62 = new Client();
  const W62 = new Client();
  ADM2.extraHeaders = { 'X-Forwarded-For': '203.0.113.90' };
  CS62.extraHeaders = { 'X-Forwarded-For': '203.0.113.91' };
  W62.extraHeaders = { 'X-Forwarded-For': '203.0.113.92' };
  r = await ADM2.post('/api/auth/register', { email: 'admin2@e2e.local', password: 'rahasia123', username: 'admin_kedua', admin_code: 'e2e-bootstrap-code' });
  check('Daftar admin kedua (bootstrap code)', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await CS62.post('/api/auth/register', { email: 'cs62@e2e.local', password: 'rahasia123', username: 'cs_e2e' });
  check('Daftar cs_e2e (calon agen CS)', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await W62.post('/api/auth/register', { email: 'w62@e2e.local', password: 'rahasia123', username: 'warga_e2e' });
  check('Daftar warga_e2e', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meADM = (await ADM.get('/api/me')).data;
  const meADM2 = (await ADM2.get('/api/me')).data;
  const meCS62 = (await CS62.get('/api/me')).data;
  const meW62 = (await W62.get('/api/me')).data;
  check('ADM: /api/me mengirim is_admin', meADM.user.is_admin === true, `is_admin=${meADM.user.is_admin}`);
  check('ADM2: /api/me mengirim is_admin', meADM2.user.is_admin === true, `is_admin=${meADM2.user.is_admin}`);
  const db62 = new DatabaseSync(DB_PATH);
  const now62 = Date.now();
  const set62 = db62.prepare('UPDATE citizens SET level = ?, xp = ?, gold = ?, usd = ?, attr_str = ?, total_damage = ?, shifts = ?, trades_completed = ?, last_seen_at = ? WHERE id = ?');
  set62.run(99, 99000, 9999999, 9999999, 99, 99999, 999, 999, now62, meADM.citizen.id);
  set62.run(1, 0, 50, 500, 0, 0, 0, 0, 0, meADM2.citizen.id);
  set62.run(95, 95000, 900000, 900000, 95, 90000, 900, 900, now62, meCS62.citizen.id);
  set62.run(90, 90000, 800000, 800000, 90, 80000, 800, 800, now62, meW62.citizen.id);
  db62.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(meCS62.user.id);
  // Pesan begadang (jam 02:30 UTC — masuk jendela 00:00–04:59; admin
  // paling banyak, supaya tanpa filter dialah #1). Hitungan tetap
  // TIDAK dipakai untuk peringkat #1/#2: seksi chat sebelumnya sudah
  // memposting >100 pesan malam organik (warga_satu ~127) karena e2e
  // jalan di jam malam UTC — asersi nightOwls memakai keanggotaan:
  // warga_e2e tampil, admin + CS absen.
  const NIGHT62 = Date.UTC(2026, 0, 5, 2, 30, 0);
  const insMsg62 = db62.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 300; i++) insMsg62.run(meADM.citizen.id, 'global', 'begadang adm ' + i, NIGHT62);
  for (let i = 0; i < 100; i++) insMsg62.run(meCS62.citizen.id, 'global', 'begadang cs ' + i, NIGHT62);
  for (let i = 0; i < 80; i++) insMsg62.run(meW62.citizen.id, 'global', 'begadang w ' + i, NIGHT62);
  db62.close();
  const names62 = (rows) => (rows || []).map((x) => x.username);
  const noAdmin62 = (rows) => !(rows || []).some((x) => x.username === 'admin_darurat' || x.username === 'admin_kedua');
  const noHidden62 = (rows) => !(rows || []).some((x) => x.username === 'admin_darurat' || x.username === 'admin_kedua' || x.username === 'cs_e2e');
  r = await W62.get('/api/stats');
  check('stats: 200', r.status === 200, `status=${r.status}`);
  check('stats topLevel: admin + CS absen, warga_e2e #1',
    noHidden62(r.data.topLevel) && r.data.topLevel[0]?.username === 'warga_e2e',
    `topLevel=${names62(r.data.topLevel).join(',')}`);
  check('stats: topOnline + inactive sudah tidak dikembalikan API (v8.0.11)',
    r.data.topOnline === undefined && r.data.inactive === undefined,
    `topOnline=${r.data.topOnline} inactive=${r.data.inactive}`);
  r = await W62.get('/api/stats?full=level');
  check('stats ?full=level: admin + CS absen, warga_e2e #1',
    noHidden62(r.data.fullList) && r.data.fullList[0]?.username === 'warga_e2e',
    `full=${names62(r.data.fullList).slice(0, 4).join(',')}`);
  r = await W62.get('/api/census');
  check('census: 200', r.status === 200, `status=${r.status}`);
  check('census richest: admin + CS absen, warga_e2e #1',
    noHidden62(r.data.richest) && r.data.richest[0]?.username === 'warga_e2e',
    `richest=${names62(r.data.richest).join(',')}`);
  check('census strongest: admin + CS absen, warga_e2e #1',
    noHidden62(r.data.strongest) && r.data.strongest[0]?.username === 'warga_e2e',
    `strongest=${names62(r.data.strongest).join(',')}`);
  check('census press: admin + CS absen',
    noHidden62(r.data.press), `press=${names62(r.data.press).join(',')}`);
  check('census nightOwls: admin absen (300 pesan) + CS absen (100 pesan), warga_e2e tampil',
    noHidden62(r.data.nightOwls) && names62(r.data.nightOwls).includes('warga_e2e'),
    `nightOwls=${names62(r.data.nightOwls).join(',')}`);
  check('census workers: admin + CS absen, warga_e2e #1',
    noHidden62(r.data.workers) && r.data.workers[0]?.username === 'warga_e2e',
    `workers=${names62(r.data.workers).join(',')}`);
  check('census traders: admin + CS absen, warga_e2e #1',
    noHidden62(r.data.traders) && r.data.traders[0]?.username === 'warga_e2e',
    `traders=${names62(r.data.traders).join(',')}`);
  r = await W62.get('/api/profile/admin_darurat');
  check('Profil admin tetap bisa dibuka (bukan 404)', r.status === 200, `status=${r.status}`);
  r = await W62.get('/api/profile/cs_e2e');
  check('Profil agen CS tetap bisa dibuka (bukan 404)', r.status === 200, `status=${r.status}`);

  console.log('\n[59] v6.0.24 — Tingkat Perusahaan & Barang Bertingkat: resep naik × tingkat, hasil mentah turun ÷ tingkat');
  const MT = new Client(); const WT = new Client(); const WT2 = new Client();
  // Anti-ganda (v7.0.75): tiap akun daftar dari IP sendiri.
  MT.extraHeaders = { 'X-Forwarded-For': '203.0.113.59' };
  WT.extraHeaders = { 'X-Forwarded-For': '203.0.113.67' };
  WT2.extraHeaders = { 'X-Forwarded-For': '203.0.113.68' };
  r = await MT.post('/api/auth/register', { email: 'tiers59o@test.local', password: 'rahasia123', username: 'tiers59_owner' });
  check('Daftar tiers59_owner berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await WT.post('/api/auth/register', { email: 'tiers59w@test.local', password: 'rahasia123', username: 'tiers59_worker' });
  check('Daftar tiers59_worker berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await WT2.post('/api/auth/register', { email: 'tiers59w2@test.local', password: 'rahasia123', username: 'tiers59_worker2' });
  check('Daftar tiers59_worker2 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db59 = new DatabaseSync(DB_PATH);
  const meMT = (await MT.get('/api/me')).data;
  const meWT = (await WT.get('/api/me')).data;
  const meWT2 = (await WT2.get('/api/me')).data;
  const mtId = meMT.citizen.id;
  const mtRegion = meMT.citizen.region_id;
  db59.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id IN (?,?,?)').run(mtRegion, mtRegion, meWT.citizen.id, meWT2.citizen.id, mtId);
  db59.prepare('UPDATE citizens SET gold = 5000, usd = ? WHERE id = ?').run(toLocal(10000), mtId);
  // v7.0.48: delta saldo pemilik dalam unit lokal di kurs mtRegion.
  const rateMT59 = db59.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(mtRegion).exchange_rate;
  const L59 = (usd) => round2(usd * 18300 / rateMT59);
  const com59 = (name) => db59.prepare('SELECT id, ref_usd FROM commodities WHERE name = ?').get(name);
  const besi59 = com59('Besi Mentah'); const gandum59 = com59('Gandum Mentah');
  const give59 = (cid, tier, qty) => db59.prepare(
    'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = inventory.qty + excluded.qty'
  ).run(mtId, cid, tier, qty);
  give59(besi59.id, 3, 200);
  give59(gandum59.id, 2, 100);
  // v6.0.31: bahan konstruksi — 5 pendirian + 8 upgrade = 130 tiap bahan.
  // v7.0.81 + v7.0.95: lima bahan — Bahan Bangunan dan Elektronik ikut disiapkan 200×.
  const kayu59 = com59('Kayu'); const batu59 = com59('Batu Bara'); const bahan59 = com59('Bahan Bangunan'); const elek59 = com59('Elektronik');
  give59(besi59.id, 1, 200);
  give59(kayu59.id, 1, 200);
  give59(batu59.id, 1, 200);
  give59(bahan59.id, 1, 200);
  give59(elek59.id, 1, 200);
  const inv59 = (cid, tier) => db59.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(mtId, cid, tier)?.qty || 0;
  const stock59 = (coId, cid, tier) => db59.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = ?').get(coId, cid, tier)?.qty || 0;
  const jobId59 = (coId) => db59.prepare('SELECT id FROM jobs WHERE company_id = ? ORDER BY id LIMIT 1').get(coId)?.id;
  // (a) Pabrik Senjata → T3; biaya upgrade v6.0.31 = 50 emas FLAT + 10x bahan per tingkat.
  r = await MT.post('/api/companies', { type: 'factory', name: 'Pabrik 59', resource: 'Senjata' });
  check('Pabrik 59 (Senjata) didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik59Id = r.data.companyId;
  r = await MT.post(`/api/companies/${pabrik59Id}/upgrade`, {});
  check('Pabrik 59 → T2 (50 emas + bahan)', r.status === 200 && r.data.level === 2 && r.data.cost === 50, `level=${r.data.level} cost=${r.data.cost}`);
  r = await MT.post(`/api/companies/${pabrik59Id}/upgrade`, {});
  check('Pabrik 59 → T3 (50 emas + bahan), produk Senjata T3', r.status === 200 && r.data.level === 3 && r.data.product_label === 'Senjata T3', `level=${r.data.level} label=${r.data.product_label}`);
  let co59 = (await MT.get('/api/companies')).data.companies.find((x) => x.id === pabrik59Id);
  check('Pabrik 59 T3: input_text 6× Besi Mentah T3 per unit + catatan substitusi v7.0.16', co59?.input_text === 'Butuh: 6× Besi Mentah T3 per unit. Bahan 1 tingkat di atas bisa menggantikan (1× Besi Mentah T4 = 2× Besi Mentah T3).', co59?.input_text);
  // (b) Industri Ringan → T2; Industri Berat → T2 (teks resep saja).
  r = await MT.post('/api/companies', { type: 'light', name: 'Dapur 59' });
  check('Dapur 59 didirikan (250 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const dapur59Id = r.data.companyId;
  r = await MT.post(`/api/companies/${dapur59Id}/upgrade`, {});
  check('Dapur 59 → T2 (50 emas + bahan)', r.status === 200 && r.data.level === 2, `level=${r.data.level}`);
  r = await MT.post('/api/companies', { type: 'heavy', name: 'Berat 59' });
  check('Industri Berat 59 didirikan (500 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const berat59Id = r.data.companyId;
  r = await MT.post(`/api/companies/${berat59Id}/upgrade`, {});
  check('Industri Berat 59 → T2 (50 emas + bahan)', r.status === 200 && r.data.level === 2, `level=${r.data.level}`);
  co59 = (await MT.get('/api/companies')).data.companies;
  check('Dapur 59 T2: input_text 2× Gandum Mentah T2 per unit + catatan substitusi v7.0.16', co59.find((x) => x.id === dapur59Id)?.input_text === 'Butuh: 2× Gandum Mentah T2 per unit. Bahan 1 tingkat di atas bisa menggantikan (1× Gandum Mentah T3 = 2× Gandum Mentah T2).', co59.find((x) => x.id === dapur59Id)?.input_text);
  check('Berat 59 T2: input_text 2× Besi T2 + 2× Minyak T2 per unit + catatan substitusi v7.0.16', co59.find((x) => x.id === berat59Id)?.input_text === 'Butuh: 2× Besi Mentah T2 + 2× Minyak Mentah T2 per unit. Bahan 1 tingkat di atas bisa menggantikan (1× Besi Mentah T3 = 2× Besi Mentah T2).', co59.find((x) => x.id === berat59Id)?.input_text);
  // (c) Tambang: T1 vs T5 — hasil mentah turun ÷ tingkat; teks bonus ikut.
  r = await MT.post('/api/companies', { type: 'resource', name: 'Tambang 59', resource: 'Besi Mentah' });
  check('Tambang 59 didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const tambang59Id = r.data.companyId;
  r = await MT.post('/api/companies', { type: 'resource', name: 'Tambang Kapas 59', resource: 'Kapas Mentah' });
  check('Tambang Kapas 59 didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const kapas59Id = r.data.companyId;
  for (let lv = 2; lv <= 5; lv++) {
    r = await MT.post(`/api/companies/${kapas59Id}/upgrade`, {});
    check(`Tambang Kapas 59 → T${lv} (50 emas + bahan)`, r.status === 200 && r.data.level === lv && r.data.cost === 50, `level=${r.data.level} cost=${r.data.cost}`);
  }
  co59 = (await MT.get('/api/companies')).data.companies;
  check('Tambang Kapas 59 T5: bonus_text 10× Kapas Mentah T5 per shift', co59.find((x) => x.id === kapas59Id)?.bonus_text === '10× Kapas Mentah T5 per shift penuh', co59.find((x) => x.id === kapas59Id)?.bonus_text);
  // (d) Stok + bonus shift Pabrik T3: 1 unit Senjata T3 memakai 6× Besi T3.
  // v6.0.42: bonus per shift penuh = 25 unit (2,5× hasil harian 10) —
  // stok 174 Besi T3 memberi 25 unit (150 Besi), sisa 24 untuk tick (4 unit).
  r = await MT.post(`/api/companies/${pabrik59Id}/stock`, { commodity: 'Besi Mentah', tier: 3, qty: 174 });
  check('Stok Pabrik 59: 174× Besi Mentah T3', r.status === 200 && r.data.stock?.some((s) => s.tier === 3 && s.qty === 174), `status=${r.status}`);
  r = await WT.post('/api/jobs/apply', { job_id: jobId59(pabrik59Id) });
  check('WT melamar ke Pabrik 59', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await WT.post('/api/jobs/shift');
  check('Shift WT di Pabrik T3: bonus 25× Senjata T3', r.status === 200 && r.data.companyBonus?.qty === 25 && r.data.companyBonus?.product === 'Senjata T3', JSON.stringify(r.data.companyBonus));
  check('Bonus T3 memakai 6× Besi T3 dari stok (174 → 24)', stock59(pabrik59Id, besi59.id, 3) === 24, `stok=${stock59(pabrik59Id, besi59.id, 3)}`);
  // (e) Bagi hasil Dapur T2: pekerja dibayar Makanan T2 (ref ×2), 2× Gandum T2 per unit.
  // v6.0.42: shift yang sama juga memberi bonus pemilik 20× Makanan T2
  // (2,5× hasil harian 8) — stok 60 Gandum T2: 8 untuk bagi hasil + 40
  // untuk bonus, sisa 12 untuk tick (6 unit).
  r = await MT.post(`/api/companies/${dapur59Id}/stock`, { commodity: 'Gandum Mentah', tier: 2, qty: 60 });
  check('Stok Dapur 59: 60× Gandum Mentah T2', r.status === 200 && r.data.stock?.some((s) => s.tier === 2 && s.qty === 60), `status=${r.status}`);
  r = await MT.post(`/api/companies/${dapur59Id}/job`, { title: 'Bagi Hasil Dapur 59', salary: await localPrice(MT, 100), salary_type: 'share', seats: 4 });
  check('Buka lowongan bagi hasil Dapur 59', r.status === 200 && !!r.data.jobId, `status=${r.status}`);
  const jobShare59 = r.data.jobId;
  r = await WT2.post('/api/jobs/apply', { job_id: jobShare59 });
  check('WT2 melamar lowongan bagi hasil Dapur 59', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const makananRef59 = com59('Makanan').ref_usd * 2;
  const expShare59 = Math.floor(100 * 0.9 / makananRef59);
  const expCost59 = Math.round(expShare59 * makananRef59 * 100) / 100;
  const usdBefore59 = (await MT.get('/api/me')).data.citizen.usd;
  r = await WT2.post('/api/jobs/shift');
  check('WT2 shift bagi hasil Dapur T2: 200', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check('Bagi hasil T2: pekerja dapat Makanan T2 (ref ×2)', r.data.goodsQty === expShare59 && r.data.goodsName === 'Makanan T2', `goods=${r.data.goodsQty}×${r.data.goodsName} (ekspektasi ${expShare59})`);
  check('Bagi hasil T2: pemilik juga dapat bonus 20× Makanan T2', r.data.companyBonus?.qty === 20 && r.data.companyBonus?.product === 'Makanan T2', JSON.stringify(r.data.companyBonus));
  check('Bagi hasil T2: 2× Gandum T2 per unit dari stok (+ bonus 40)', stock59(dapur59Id, gandum59.id, 2) === 60 - expShare59 * 2 - 40, `stok=${stock59(dapur59Id, gandum59.id, 2)}`);
  const usdAfter59 = (await MT.get('/api/me')).data.citizen.usd;
  check('Bagi hasil T2: pemilik membayar nilai barang (ref ×2)', Math.abs(usdAfter59 - (usdBefore59 - L59(expCost59))) < 0.01, `pemilik ${usdBefore59} -> ${usdAfter59} (biaya ${expCost59})`);
  // (f) Tick: Pabrik T3 (stok 24 → 4 unit), Tambang T1 +20, Tambang T5 +4, Dapur T2 (stok sisa → 6 unit).
  // CATATAN: day dibaca LANGSUNG dari DB, bukan /api/world — endpoint itu
  // punya cache 30 detik dan seksi lain memanipulasi day via setDayO,
  // sehingga /api/world bisa menyajikan angka basi (pernah 3 → 2).
  const dayBefore59 = db59.prepare('SELECT day FROM world WHERE id = 1').get().day;
  const besiT1Before59 = inv59(besi59.id, 1);
  const dapurStockBefore59 = stock59(dapur59Id, gandum59.id, 2);
  db59.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  let day59 = dayBefore59;
  for (let i = 0; i < 35 && day59 === dayBefore59; i++) {
    await sleep(2000);
    await MT.get('/api/me'); // picu maybeTick (tanpa cache /api/world)
    day59 = db59.prepare('SELECT day FROM world WHERE id = 1').get().day;
  }
  check('Tick [59] berjalan: hari dunia maju 1', day59 === dayBefore59 + 1, `day ${dayBefore59} → ${day59}`);
  const senjata59 = com59('Senjata');
  const kapas59 = com59('Kapas Mentah');
  check('Tick: Pabrik T3 total 29× Senjata T3 (25 bonus + 4 produksi)', inv59(senjata59.id, 3) === 29, `Senjata T3=${inv59(senjata59.id, 3)}`);
  check('Tick: Tambang T1 +20× Besi Mentah T1', inv59(besi59.id, 1) === besiT1Before59 + 20, `Besi T1 ${besiT1Before59} → ${inv59(besi59.id, 1)}`);
  check('Tick: Tambang Kapas T5 → 4× Kapas Mentah T5 (20÷5)', inv59(kapas59.id, 5) === 4, `Kapas T5=${inv59(kapas59.id, 5)}`);
  check('Tick: Dapur T2 → 26× Makanan T2 (20 bonus + 6 produksi dari stok sisa 12÷2)', inv59(com59('Makanan').id, 2) === 26, `Makanan T2=${inv59(com59('Makanan').id, 2)}`);
  check('Tick: stok Gandum T2 Dapur habis', stock59(dapur59Id, gandum59.id, 2) === 0, `stok=${stock59(dapur59Id, gandum59.id, 2)} (sebelum tick ${dapurStockBefore59})`);
  db59.close();
  // [60] v6.0.25 — Buku Panduan masif: database 222 panduan terverifikasi dari kode.
  console.log('\n[60] v6.0.25 — Buku Panduan masif (233 entri, 17 kategori, pencarian + chip)');
  {
    const gRes = await fetch(BASE + '/js/guide-data.js');
    const gText = await gRes.text();
    check('GET /js/guide-data.js: 200', gRes.status === 200, `status=${gRes.status}`);
    const entryIds = (gText.match(/id: '[a-z]+-\d+'/g) || []);
    check('Database panduan: >= 200 entri unik', entryIds.length >= 200 && new Set(entryIds).size === entryIds.length, `entri=${entryIds.length}`);
    const cats = ['mulai', 'ekonomi', 'kerja', 'perusahaan', 'politik', 'negara', 'perang', 'pendidikan', 'sosial', 'pers', 'harian', 'travel', 'toko', 'keamanan', 'dunia', 'lainnya', 'hukum'];
    check('Database panduan: 17 kategori ada', cats.every((c) => gText.includes(`id: '${c}'`)), `kategori=${cats.length}`);
    check('Panduan tingkat perusahaan: ekonomi-13 menjelaskan sistem tier v6.0.24', gText.includes("id: 'ekonomi-13'") && gText.includes('perusahaan tingkat n menghasilkan barang tingkat n'), 'tier dijelaskan');
    const idxRes = await fetch(BASE + '/');
    const idxText = await idxRes.text();
    // Performa ringan: guide-data.js TIDAK lagi di-boot — lazy-load saat
    // #/book via loadGuideData (app.js); file-nya tetap harus 200.
    check('index.html TIDAK memuat guide-data.js di boot (lazy-load)', !idxText.includes('/js/guide-data.js'), 'tag guide-data tidak ada di index');
    const gFile = await fetch(BASE + '/js/guide-data.js');
    check('GET /js/guide-data.js tetap 200 (lazy-load)', gFile.status === 200, `status=${gFile.status}`);
    const appRes = await fetch(BASE + '/js/app.js');
    const appText = await appRes.text();
    check('ROUTES.book memakai GUIDE_DATA + pencarian + chip', appText.includes('GUIDE_DATA') && appText.includes('guide-search') && appText.includes('guide-chip'), 'book baru');
    check('app.js memuat panduan on-demand via loadGuideData', appText.includes('loadGuideData') && appText.includes("typeof GUIDE_DATA === 'undefined'"), 'loader ada');
  }
  // [61] Gelar Pemain (v6.0.26): admin memberi/mengubah/menghapus gelar; gelar mengalir ke profil, /api/me, chat, DM; non-admin 403; validasi 400.
  console.log('\n[61] Gelar Pemain');
  const T = new Client();
  // Batas registrasi 20/IP/24 jam sudah habis di 127.0.0.1 — pakai IP lain
  // lewat X-Forwarded-For (pola yang sama seperti [23b]/[28]/[5b]).
  T.extraHeaders = { 'X-Forwarded-For': '127.0.0.21' };
  r = await T.post('/api/auth/register', { email: 'gelar@test.local', password: 'rahasia123', username: 'warga_gelar' });
  check('Daftar pemain gelar berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meT = (await T.get('/api/me')).data;
  const tUserId = meT.user.id;
  check('Pemain baru tanpa gelar (title null)', meT.citizen.title === null, `title=${meT.citizen.title}`);
  r = await B.post('/api/admin/title', { user_id: tUserId, title: 'Sultan 1' });
  check('Non-admin beri gelar → 403', r.status === 403, `status=${r.status}`);
  r = await B.post('/api/admin/title/remove', { user_id: tUserId });
  check('Non-admin hapus gelar → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/title', { user_id: tUserId, title: '' });
  check('Validasi: gelar kosong → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/title', { user_id: tUserId, title: 'x'.repeat(31) });
  check('Validasi: gelar 31 karakter → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/title', { user_id: tUserId, title: '<script>alert(1)</script>' });
  check('Validasi: gelar berisi < > ditolak → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/title', { user_id: 999999, title: 'Sultan 1' });
  check('Beri gelar ke pemain tak dikenal → 404', r.status === 404, `status=${r.status}`);
  r = await ADM.post('/api/admin/title', { user_id: tUserId, title: '  Sultan 1  ' });
  check('Admin beri gelar "Sultan 1" (spasi dipangkas)', r.status === 200 && r.data.title === 'Sultan 1', `status=${r.status} title=${r.data.title}`);
  r = await T.get('/api/profile/warga_gelar');
  check('Profil membawa gelar', r.status === 200 && r.data.profile?.title === 'Sultan 1', `title=${r.data.profile?.title}`);
  r = await T.get('/api/me');
  check('/api/me membawa gelar', r.data.citizen.title === 'Sultan 1', `title=${r.data.citizen.title}`);
  r = await T.post('/api/chat/global', { content: 'Halo, aku Sultan 1!' });
  check('T kirim pesan global', r.status === 200 && !!r.data.messageId, `status=${r.status}`);
  r = await T.get('/api/chat/global');
  const tMsg = (r.data.messages || []).find((m) => m.content === 'Halo, aku Sultan 1!');
  check('Pesan chat membawa gelar pengirim', !!tMsg && tMsg.title === 'Sultan 1', `title=${tMsg?.title}`);
  const meB61 = (await B.get('/api/me')).data;
  r = await T.post('/api/dms/' + meB61.citizen.id, { content: 'Salam dari Sultan 1' });
  check('T kirim DM ke B', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await B.get('/api/dms');
  const convT = (r.data.conversations || []).find((c) => c.other_name === 'warga_gelar');
  check('Daftar DM B: lawan bicara membawa gelar', !!convT && convT.other_title === 'Sultan 1', `other_title=${convT?.other_title}`);
  r = await B.get('/api/dms/' + meT.citizen.id);
  check('Isi DM: pesan membawa from_title', (r.data.messages || []).some((m) => m.content === 'Salam dari Sultan 1' && m.from_title === 'Sultan 1'));
  r = await ADM.post('/api/admin/title', { user_id: tUserId, title: 'Legenda' });
  check('Admin ubah gelar jadi "Legenda"', r.status === 200 && r.data.title === 'Legenda', `title=${r.data.title}`);
  r = await T.get('/api/profile/warga_gelar');
  check('Profil mengikuti gelar baru', r.data.profile?.title === 'Legenda', `title=${r.data.profile?.title}`);
  const db61 = new DatabaseSync(DB_PATH);
  const log61 = db61.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE action = 'title' AND target_id = ?").get(tUserId);
  check('Pemberian gelar tercatat di log admin', Number(log61?.n) >= 2, `n=${log61?.n}`);
  db61.close();
  r = await ADM.post('/api/admin/title/remove', { user_id: tUserId });
  check('Admin hapus gelar', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await T.get('/api/profile/warga_gelar');
  check('Setelah hapus: profil title null', r.data.profile?.title === null, `title=${r.data.profile?.title}`);
  r = await T.get('/api/me');
  check('Setelah hapus: /api/me title null', r.data.citizen.title === null, `title=${r.data.citizen.title}`);
  r = await ADM.post('/api/admin/title/remove', { user_id: 999999 });
  check('Hapus gelar pemain tak dikenal → 404', r.status === 404, `status=${r.status}`);

  // [63] Moderator & Brand Ambassador (v6.0.28): peran, antrean persetujuan,
  // balasan saran langsung vs kritik via antrean, klik ambassador + anti-bot,
  // penarikan rupiah via WhatsApp admin. (Parent menomori ulang saat merge.)
  console.log('\n[63] Moderator & Brand Ambassador');
  async function shareClick63(code, ip, ua) {
    const res = await fetch(BASE + '/s/' + code, {
      method: 'GET', redirect: 'manual',
      headers: { 'X-Forwarded-For': ip, 'User-Agent': ua || 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36' },
    });
    return res.status;
  }
  const HUMAN_UA = 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36';
  const M63 = new Client(); M63.extraHeaders = { 'X-Forwarded-For': '127.0.0.22' };
  const A63 = new Client(); A63.extraHeaders = { 'X-Forwarded-For': '127.0.0.23' };
  const V63 = new Client(); V63.extraHeaders = { 'X-Forwarded-For': '127.0.0.24' };
  r = await M63.post('/api/auth/register', { email: 'mod63@test.local', password: 'rahasia123', username: 'warga_mod63' });
  check('Daftar calon moderator berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await A63.post('/api/auth/register', { email: 'amb63@test.local', password: 'rahasia123', username: 'warga_amb63' });
  check('Daftar calon ambassador berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await V63.post('/api/auth/register', { email: 'korban63@test.local', password: 'rahasia123', username: 'warga_korban63' });
  check('Daftar target ban berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meM63 = (await M63.get('/api/me')).data;
  const meA63 = (await A63.get('/api/me')).data;
  const meV63 = (await V63.get('/api/me')).data;
  r = await B.post('/api/admin/roles', { user_id: meM63.user.id, role: 'moderator', grant: true });
  check('Pemain biasa beri peran → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/roles', { user_id: meM63.user.id, role: 'moderator', grant: true });
  check('Admin beri peran moderator', r.status === 200 && r.data.granted === true, `status=${r.status} granted=${r.data.granted}`);
  r = await ADM.post('/api/admin/roles', { user_id: meA63.user.id, role: 'ambassador', grant: true });
  check('Admin beri peran ambassador', r.status === 200 && r.data.granted === true, `status=${r.status} granted=${r.data.granted}`);
  r = await M63.post('/api/admin/roles', { user_id: meV63.user.id, role: 'moderator', grant: true });
  check('Moderator TIDAK bisa memberi peran → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/roles', { user_id: meM63.user.id, role: 'ketua', grant: true });
  check('Peran tidak dikenal → 400', r.status === 400, `status=${r.status}`);
  r = await M63.get('/api/me');
  check('/api/me moderator: is_moderator true', r.data.user.is_moderator === true, `is_moderator=${r.data.user.is_moderator}`);
  r = await A63.get('/api/me');
  check('/api/me ambassador: is_brand_ambassador true', r.data.user.is_brand_ambassador === true, `is_brand_ambassador=${r.data.user.is_brand_ambassador}`);
  // --- Antrean ban ---
  r = await A63.post('/api/mod/request', { type: 'ban', target_user_id: meV63.user.id, reason: 'Spam' });
  check('Ambassador (bukan moderator) usulkan ban → 403', r.status === 403, `status=${r.status}`);
  r = await M63.post('/api/mod/request', { type: 'ban', target_user_id: meV63.user.id, body: 'Spam berulang' });
  check('Moderator usulkan ban → 200', r.status === 200 && !!r.data.id, `status=${r.status} id=${r.data.id}`);
  const banReqId = r.data.id;
  let db63 = new DatabaseSync(DB_PATH);
  let vBanned = db63.prepare('SELECT is_banned FROM users WHERE id = ?').get(meV63.user.id);
  check('Target BELUM dibanned sebelum approve', Number(vBanned?.is_banned) === 0, `is_banned=${vBanned?.is_banned}`);
  db63.close();
  r = await ADM.post(`/api/admin/mod-requests/${banReqId}/decision`, { decision: 'approve' });
  check('Admin setujui usulan ban', r.status === 200, `status=${r.status}`);
  db63 = new DatabaseSync(DB_PATH);
  vBanned = db63.prepare('SELECT is_banned FROM users WHERE id = ?').get(meV63.user.id);
  check('Target SUDAH dibanned setelah approve', Number(vBanned?.is_banned) === 1, `is_banned=${vBanned?.is_banned}`);
  db63.close();
  r = await ADM.post(`/api/admin/mod-requests/${banReqId}/decision`, { decision: 'approve' });
  check('Putuskan usulan yang sudah diputus → 400', r.status === 400, `status=${r.status}`);
  // --- Draf pengumuman ---
  const annBefore = (await ADM.get('/api/announcements')).data.announcements?.length || 0;
  r = await M63.post('/api/mod/request', { type: 'announcement', title: 'Draf 62', body: 'Isi draf 62' });
  check('Moderator ajukan draf pengumuman', r.status === 200 && !!r.data.id, `status=${r.status} id=${r.data.id}`);
  const draftId = r.data.id;
  let annNow = (await ADM.get('/api/announcements')).data.announcements?.length || 0;
  check('Draf BELUM terbit sebelum approve', annNow === annBefore, `n=${annNow}`);
  r = await ADM.post(`/api/admin/mod-requests/${draftId}/decision`, { decision: 'reject', note: 'Belum perlu' });
  check('Admin tolak draf', r.status === 200, `status=${r.status}`);
  r = await M63.post('/api/mod/request', { type: 'announcement', title: 'Draf 62b', body: 'Isi draf 62b' });
  const draftId2 = r.data.id;
  r = await ADM.post(`/api/admin/mod-requests/${draftId2}/decision`, { decision: 'approve' });
  check('Admin setujui draf kedua', r.status === 200, `status=${r.status}`);
  annNow = (await ADM.get('/api/announcements')).data.announcements?.length || 0;
  check('Draf disetujui: pengumuman terbit', annNow === annBefore + 1, `n=${annNow}`);
  // --- Tiket: saran langsung, kritik via antrean ---
  r = await A63.post('/api/support', { type: 'Saran', topic: 'Hal lain', details: 'Saran 62: tambah warna baru' });
  check('Ambassador kirim saran', r.status === 200, `status=${r.status}`);
  r = await A63.post('/api/support', { type: 'Kritik', topic: 'Hal lain', details: 'Kritik 62: harga terlalu mahal' });
  check('Ambassador kirim kritik (jenis baru)', r.status === 200, `status=${r.status}`);
  let tickets63 = (await M63.get('/api/mod/tickets')).data.tickets || [];
  const saran63 = tickets63.find((t) => t.type === 'Saran' && String(t.details || '').includes('Saran 62'));
  const kritik63 = tickets63.find((t) => t.type === 'Kritik' && String(t.details || '').includes('Kritik 62'));
  check('Tiket saran + kritik tercatat', !!saran63 && !!kritik63, `saran=${!!saran63} kritik=${!!kritik63}`);
  r = await M63.post(`/api/mod/tickets/${kritik63.id}/reply`, { text: 'Langsung saja' });
  check('Moderator balas kritik LANGSUNG → 400', r.status === 400, `status=${r.status}`);
  r = await M63.post(`/api/mod/tickets/${saran63.id}/reply`, { text: 'Terima kasih, dicatat!' });
  check('Moderator balas saran langsung → 200', r.status === 200, `status=${r.status}`);
  tickets63 = (await M63.get('/api/mod/tickets')).data.tickets || [];
  check('Tiket saran jadi dibaca setelah dibalas', tickets63.find((t) => t.id === saran63.id)?.status === 'dibaca');
  r = await M63.post('/api/mod/request', { type: 'critic_reply', ticket_id: kritik63.id, body: 'Maaf, harga sedang dievaluasi.' });
  check('Moderator ajukan balasan kritik', r.status === 200 && !!r.data.id, `status=${r.status} id=${r.data.id}`);
  const critReqId = r.data.id;
  tickets63 = (await M63.get('/api/mod/tickets')).data.tickets || [];
  check('Tiket kritik MASIH baru sebelum approve', tickets63.find((t) => t.id === kritik63.id)?.status === 'baru');
  r = await ADM.post(`/api/admin/mod-requests/${critReqId}/decision`, { decision: 'approve' });
  check('Admin setujui balasan kritik', r.status === 200, `status=${r.status}`);
  tickets63 = (await M63.get('/api/mod/tickets')).data.tickets || [];
  check('Tiket kritik jadi dibaca setelah approve', tickets63.find((t) => t.id === kritik63.id)?.status === 'dibaca');
  // --- Klik ambassador + anti-bot ---
  const share63 = (await A63.get('/api/share')).data;
  const code63 = share63.shareCode || share63.code;
  check('Ambassador punya link share', !!code63, `code=${code63}`);
  check('GET /api/share ambassador: saldo Rp0 awal', share63.ambassador?.rp === 0, `rp=${share63.ambassador?.rp}`);
  let sc = await shareClick63(code63, '203.0.113.21', HUMAN_UA);
  check('Klik 1 IP 203.0.113.21 → redirect', sc === 302, `status=${sc}`);
  let rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Klik valid pertama: saldo Rp10', rp63.rp === 10 && rp63.clicksValid === 1, `rp=${rp63.rp} valid=${rp63.clicksValid}`);
  sc = await shareClick63(code63, '203.0.113.21', HUMAN_UA);
  rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Klik 2 IP sama < 5 detik: invalid terlalu-cepat, saldo tetap Rp10', sc === 302 && rp63.rp === 10 && rp63.clicksInvalid === 1, `rp=${rp63.rp} invalid=${rp63.clicksInvalid}`);
  sc = await shareClick63(code63, '203.0.113.22', 'Googlebot/2.1 (+http://www.google.com/bot.html)');
  rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Klik UA bot: invalid, saldo tetap Rp10', sc === 302 && rp63.rp === 10 && rp63.clicksInvalid === 2, `rp=${rp63.rp} invalid=${rp63.clicksInvalid}`);
  sc = await shareClick63(code63, '203.0.113.23', HUMAN_UA);
  rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Klik IP berbeda: valid, saldo Rp20', sc === 302 && rp63.rp === 20 && rp63.clicksValid === 2, `rp=${rp63.rp} valid=${rp63.clicksValid}`);
  const shareM63 = (await M63.get('/api/share')).data;
  sc = await shareClick63(shareM63.shareCode || shareM63.code, '203.0.113.24', HUMAN_UA);
  const rpM63 = (await M63.get('/api/share')).data.ambassador;
  check('Non-ambassador diklik: saldo rupiah tetap null', sc === 302 && rpM63 === null, `ambassador=${rpM63}`);
  // --- Penarikan ---
  r = await A63.post('/api/ambassador/withdraw', { amount_rp: 35 });
  check('Tarik melebihi saldo (Rp35 > Rp20) → 400', r.status === 400, `status=${r.status}`);
  r = await A63.post('/api/ambassador/withdraw', { amount_rp: 15 });
  check('Tarik Rp15 → 200 + link WhatsApp admin', r.status === 200 && String(r.data.waUrl || '').includes('wa.me/6285220743283'), `status=${r.status}`);
  rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Saldo BELUM terpotong saat meminta (masih Rp20)', rp63.rp === 20, `rp=${rp63.rp}`);
  const wds63 = (await ADM.get('/api/admin/withdrawals')).data.withdrawals || [];
  check('Admin lihat 1 penarikan pending', wds63.filter((w) => w.status === 'pending').length === 1, `n=${wds63.filter((w) => w.status === 'pending').length}`);
  const wd63 = wds63.find((w) => w.status === 'pending');
  r = await ADM.post(`/api/admin/withdrawals/${wd63.id}/decision`, { decision: 'pay' });
  check('Admin bayar penarikan', r.status === 200, `status=${r.status}`);
  rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Saldo terpotong setelah dibayar (Rp20 → Rp5)', rp63.rp === 5, `rp=${rp63.rp}`);
  r = await ADM.post(`/api/admin/withdrawals/${wd63.id}/decision`, { decision: 'pay' });
  check('Bayar penarikan yang sudah diputus → 400', r.status === 400, `status=${r.status}`);
  r = await A63.post('/api/ambassador/withdraw', { amount_rp: 5 });
  const wd63b = (await ADM.get('/api/admin/withdrawals')).data.withdrawals.find((w) => w.status === 'pending');
  r = await ADM.post(`/api/admin/withdrawals/${wd63b.id}/decision`, { decision: 'reject' });
  check('Admin tolak penarikan kedua', r.status === 200, `status=${r.status}`);
  rp63 = (await A63.get('/api/share')).data.ambassador;
  check('Saldo utuh setelah ditolak (Rp5)', rp63.rp === 5, `rp=${rp63.rp}`);
  const amb63 = (await ADM.get('/api/admin/ambassadors')).data.ambassadors || [];
  const row63 = amb63.find((a) => a.username === 'warga_amb63');
  check('GET /api/admin/ambassadors: agregat valid 2, invalid 2, rupiah 20, saldo 5',
    !!row63 && row63.clicksValid === 2 && row63.clicksInvalid === 2 && row63.rpEarned === 20 && row63.balanceRp === 5,
    `valid=${row63?.clicksValid} invalid=${row63?.clicksInvalid} earned=${row63?.rpEarned} saldo=${row63?.balanceRp}`);
  check('Agregat: penarikan terakhir rejected Rp5', !!row63 && row63.lastWithdrawalStatus === 'rejected' && row63.lastWithdrawalAmount === 5,
    `status=${row63?.lastWithdrawalStatus} amount=${row63?.lastWithdrawalAmount}`);
  // --- Cabut peran ---
  r = await ADM.post('/api/admin/roles', { user_id: meM63.user.id, role: 'moderator', grant: false });
  check('Admin cabut peran moderator', r.status === 200 && r.data.granted === false, `status=${r.status} granted=${r.data.granted}`);
  r = await M63.get('/api/me');
  check('/api/me: is_moderator false setelah dicabut', r.data.user.is_moderator === false, `is_moderator=${r.data.user.is_moderator}`);

  console.log('\n[64] v6.0.31 — Pilih tingkat saat pendirian perusahaan: harga +50/tingkat + bahan konstruksi');
  const FT = new Client();
  FT.extraHeaders = { 'X-Forwarded-For': '203.0.113.60' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await FT.post('/api/auth/register', { email: 'found60@test.local', password: 'rahasia123', username: 'found60_owner' });
  check('Daftar found60_owner berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db60 = new DatabaseSync(DB_PATH);
  const ftId = (await FT.get('/api/me')).data.citizen.id;
  db60.prepare('UPDATE citizens SET gold = 5000 WHERE id = ?').run(ftId);
  seedBuildMaterials(db60, ftId, 200); // v6.0.31: bahan konstruksi
  const inv60 = (cid, tier) => db60.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(ftId, cid, tier)?.qty || 0;
  const besi60 = db60.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
  r = await FT.post('/api/companies', { type: 'heavy', name: 'Berat 60', level: 2 });
  check('Berat T2 didirikan (550 emas + 20x bahan)', r.status === 200 && r.data.level === 2 && r.data.cost === 550 && r.data.materials?.every((m) => m.qty === 20), `status=${r.status} cost=${r.data.cost}`);
  const berat60Id = r.data.companyId;
  r = await FT.post('/api/companies', { type: 'light', name: 'Dapur 60', level: 5 });
  check('Ringan T5 didirikan (450 emas + 50x bahan)', r.status === 200 && r.data.level === 5 && r.data.cost === 450 && r.data.materials?.every((m) => m.qty === 50), `status=${r.status} cost=${r.data.cost}`);
  r = await FT.post('/api/companies', { type: 'resource', name: 'Tambang 60', resource: 'Besi Mentah' });
  check('Tambang tanpa level → default T1 (100 emas)', r.status === 200 && r.data.level === 1 && r.data.cost === 100, `status=${r.status} level=${r.data.level} cost=${r.data.cost}`);
  const tambang60Id = r.data.companyId;
  r = await FT.post('/api/companies', { type: 'resource', name: 'Tambang Buruk 60', resource: 'Besi Mentah', level: 6 });
  check('Level 6 ditolak 400', r.status === 400, `status=${r.status}`);
  db60.prepare('UPDATE citizens SET gold = 50 WHERE id = ?').run(ftId);
  r = await FT.post('/api/companies', { type: 'light', name: 'Dapur Miskin 60' });
  check('Emas kurang (50 < 250) ditolak 400', r.status === 400, `status=${r.status}`);
  db60.prepare('UPDATE citizens SET gold = 5000 WHERE id = ?').run(ftId);
  const kayu60 = db60.prepare("SELECT id FROM commodities WHERE name = 'Kayu'").get().id;
  db60.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').run(ftId, kayu60);
  const goldBefore60 = (await FT.get('/api/me')).data.citizen.gold;
  r = await FT.post('/api/companies', { type: 'resource', name: 'Tambang Tanpa Kayu 60', resource: 'Besi Mentah', level: 1 });
  check('Bahan kurang (Kayu 0) ditolak 400 + emas tidak terpotong', r.status === 400 && /Bahan kurang/.test(r.data.error || '') && (await FT.get('/api/me')).data.citizen.gold === goldBefore60, `status=${r.status} err=${r.data.error || ''}`);
  db60.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100)').run(ftId, kayu60);
  r = await FT.post(`/api/companies/${berat60Id}/upgrade`, {});
  check('Upgrade Berat T2 → T3: 50 emas FLAT + 10x bahan', r.status === 200 && r.data.level === 3 && r.data.cost === 50 && r.data.materials?.every((m) => m.qty === 10), `status=${r.status} level=${r.data.level} cost=${r.data.cost}`);
  const co60 = (await FT.get('/api/companies')).data.companies;
  const tambang60 = co60.find((x) => x.id === tambang60Id);
  check('GET: Tambang T1 upgrade_cost 50 + upgrade_materials 10x', tambang60?.upgrade_cost === 50 && tambang60?.upgrade_materials?.length === 5 && tambang60.upgrade_materials.every((m) => m.qty === 10), `cost=${tambang60?.upgrade_cost}`);
  check('Bahan terpotong atomik: Besi T1 200 → 110 (20+50+10+10)', inv60(besi60, 1) === 110, `Besi T1=${inv60(besi60, 1)}`);
  db60.close();
  // [65] RS Lapangan menaikkan regen +10% (v6.0.32): 2,2/menit dengan RS
  // aktif, 2,0 tanpa RS; pecahan 0,2/menit terakumulasi (5× baca 1 menit
  // = +11, bukan +10); RS kedaluwarsa kembali 2,0; cap + tick harian
  // tidak berubah; bangunan konvoi lain tidak memengaruhi regen.
  console.log('\n[65] RS Lapangan: regen 2,2/menit');
  // IP sendiri: batas daftar 20/IP/hari dari 127.0.0.1 sudah penuh
  // (pola yang sama seperti [63]: 127.0.0.22–24).
  const R64 = new Client(); R64.extraHeaders = { 'X-Forwarded-For': '127.0.0.25' };
  r = await R64.post('/api/auth/register', { email: 'rs64@test.local', password: 'rahasia123', username: 'warga_rs64' });
  check('Daftar pemain regen berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meR64 = (await R64.get('/api/me')).data;
  const r64Id = meR64.citizen.id;
  const db64 = new DatabaseSync(DB_PATH);
  const setEnergy64 = (energy, updatedAt) => db64.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, updatedAt, r64Id);
  const addConvoy64 = (building, expiresAt) => db64.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)').run(r64Id, 1, building, 1, expiresAt, Date.now());
  const delConvoy64 = (building) => db64.prepare('DELETE FROM convoys WHERE citizen_id = ? AND building = ?').run(r64Id, building);
  const frac64 = () => Number(db64.prepare('SELECT energy_frac_milli FROM citizens WHERE id = ?').get(r64Id)?.energy_frac_milli || 0);
  const me64 = async () => (await R64.get('/api/me')).data.citizen;
  // (a) Tanpa RS: 10 menit → +20, laju 2,0.
  setEnergy64(50, Date.now() - 10 * 60000);
  let c64 = await me64();
  check('Tanpa RS: 50 + 10 mnt × 2,0 = 70', c64.energy === 70, `energi=${c64.energy}`);
  check('/api/me tanpa RS: regenPerMin 2', c64.regenPerMin === 2, `regenPerMin=${c64.regenPerMin}`);
  // (b) Dengan RS aktif: 10 menit → +22, laju 2,2.
  addConvoy64('health', Date.now() + 7 * 86400000);
  setEnergy64(50, Date.now() - 10 * 60000);
  c64 = await me64();
  check('Dengan RS: 50 + 10 mnt × 2,2 = 72', c64.energy === 72, `energi=${c64.energy}`);
  check('/api/me dengan RS: regenPerMin 2,2', c64.regenPerMin === 2.2, `regenPerMin=${c64.regenPerMin}`);
  // (c) Fraksi: 5× baca 1 menit dengan RS → total +11 (bukan +10).
  setEnergy64(50, Date.now() - 60000);
  db64.prepare('UPDATE citizens SET energy_frac_milli = 0 WHERE id = ?').run(r64Id);
  const seq64 = [];
  for (let i = 0; i < 5; i++) {
    if (i > 0) setEnergy64(seq64[i - 1], Date.now() - 60000);
    c64 = await me64();
    seq64.push(c64.energy);
  }
  check('Fraksi RS: 5× baca 1 mnt = 52,54,56,58,61 (total +11)', seq64.join(',') === '52,54,56,58,61', `seq=${seq64.join(',')}`);
  check('Fraksi RS: energy_frac_milli kembali 0 setelah genap', frac64() === 0, `frac=${frac64()}`);
  // (d) RS kedaluwarsa → kembali 2,0.
  db64.prepare("UPDATE convoys SET expires_at = ? WHERE citizen_id = ? AND building = 'health'").run(Date.now() - 1000, r64Id);
  setEnergy64(50, Date.now() - 10 * 60000);
  c64 = await me64();
  check('RS kedaluwarsa: 50 + 10 mnt × 2,0 = 70', c64.energy === 70, `energi=${c64.energy}`);
  check('/api/me RS kedaluwarsa: regenPerMin 2', c64.regenPerMin === 2, `regenPerMin=${c64.regenPerMin}`);
  delConvoy64('health');
  // (e) Cap tidak berubah: tanpa RS cap 100, dengan RS cap 110.
  setEnergy64(99, Date.now() - 10 * 60000);
  c64 = await me64();
  check('Tanpa RS: regen berhenti di cap 100', c64.energy === 100, `energi=${c64.energy}`);
  addConvoy64('health', Date.now() + 7 * 86400000);
  setEnergy64(108, Date.now() - 10 * 60000);
  c64 = await me64();
  check('Dengan RS: regen berhenti di cap 110', c64.energy === 110, `energi=${c64.energy}`);
  // (g) Regresi tick harian: tetap pulih sampai penuh (dengan RS: 110).
  setEnergy64(50, Date.now());
  await forceTick(R64);
  c64 = await me64();
  check('Tick harian dengan RS: energi penuh 110', c64.energy === 110, `energi=${c64.energy}`);
  delConvoy64('health');
  setEnergy64(50, Date.now());
  await forceTick(R64);
  c64 = await me64();
  check('Tick harian tanpa RS: energi penuh 100', c64.energy === 100, `energi=${c64.energy}`);
  // (h) Bangunan konvoi lain tidak mengubah regen.
  for (const [b64, name64] of [['education', 'Sekolah Keliling'], ['industry', 'Gudang Industri'], ['military', 'Pos Militer']]) {
    addConvoy64(b64, Date.now() + 7 * 86400000);
    setEnergy64(50, Date.now() - 10 * 60000);
    c64 = await me64();
    check(`${name64}: regen tetap 2,0 (50 + 10 mnt = 70)`, c64.energy === 70 && c64.regenPerMin === 2, `energi=${c64.energy} regenPerMin=${c64.regenPerMin}`);
    delConvoy64(b64);
  }
  // Migrasi: kolom energy_frac_milli ada + skema 60 (uang daerah pegangan;
  // kolom energy_frac_milli dari leaderboard chat skema 54).
  const cols64 = db64.prepare('PRAGMA table_info(citizens)').all().map((col) => col.name);
  check('Migrasi: kolom citizens.energy_frac_milli ada', cols64.includes('energy_frac_milli'), cols64.join(','));
  const ver64 = db64.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('Skema 75 setelah migrasi', Number(ver64?.value) === 75, `schema=${ver64?.value}`);

  db64.close();
  // [67] Transparansi donasi (v6.0.34): pop-up 3 jam (aturan klien — dicek
  // di donasi-transparansi-dom), pendapatan iklan (admin set angka, 30%
  // didonasikan), leaderboard donasi + top up (CRUD admin, publik baca).
  console.log('\n[67] Transparansi Donasi');
  const P67 = new Client(); P67.extraHeaders = { 'X-Forwarded-For': '127.0.0.25' };
  r = await P67.post('/api/auth/register', { email: 'donasi67@test.local', password: 'rahasia123', username: 'warga_donasi67' });
  check('Daftar pemain transparansi berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  // --- Pendapatan iklan: publik tanpa login ---
  const pub67 = await fetch(BASE + '/api/ad-revenue');
  check('GET /api/ad-revenue publik (tanpa login): 200', pub67.status === 200, `status=${pub67.status}`);
  const rev0 = await pub67.json();
  check('Pendapatan iklan awal jujur Rp0 (donated 0)', rev0.total_rp === 0 && rev0.donated_rp === 0, `total=${rev0.total_rp} donated=${rev0.donated_rp}`);
  check('GET /api/ad-revenue: tidak bocorkan data lain', Object.keys(rev0).sort().join(',') === 'donated_rp,total_rp,updated_at', Object.keys(rev0).join(','));
  r = await P67.get('/api/admin/ad-revenue');
  check('Pemain biasa baca panel ad-revenue → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.get('/api/admin/ad-revenue');
  check('Admin baca panel ad-revenue (total + donated + updated_at)', r.status === 200 && r.data.total_rp === 0 && r.data.donated_rp === 0, `status=${r.status}`);
  // --- Pendapatan iklan: hanya admin ---
  r = await P67.post('/api/admin/ad-revenue', { amount_rp: 1000000 });
  check('Pemain biasa set pendapatan iklan → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/ad-revenue', { amount_rp: -5 });
  check('Admin set angka negatif → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/ad-revenue', { amount_rp: 1000001 });
  check('Admin set pendapatan Rp1.000.001', r.status === 200 && r.data.total_rp === 1000001 && r.data.donated_rp === 300000, `status=${r.status} total=${r.data.total_rp} donated=${r.data.donated_rp}`);
  const rev1 = await (await fetch(BASE + '/api/ad-revenue')).json();
  check('Publik baca angka baru + donated = floor(30%) = Rp300.000', rev1.total_rp === 1000001 && rev1.donated_rp === 300000 && !!rev1.updated_at, `total=${rev1.total_rp} donated=${rev1.donated_rp}`);
  r = await ADM.post('/api/admin/ad-revenue', { amount_rp: 0 });
  check('Admin bisa reset ke Rp0', r.status === 200 && r.data.total_rp === 0 && r.data.donated_rp === 0, `status=${r.status}`);
  // --- Leaderboard: publik tanpa login, mulai kosong ---
  const lb0 = await (await fetch(BASE + '/api/leaderboards')).json();
  check('GET /api/leaderboards publik (tanpa login): 200 + kosong', Array.isArray(lb0.donasi) && Array.isArray(lb0.topup) && lb0.donasi.length === 0 && lb0.topup.length === 0, `donasi=${lb0.donasi?.length} topup=${lb0.topup?.length}`);
  r = await P67.get('/api/admin/leaderboards');
  check('Pemain biasa baca panel leaderboard → 403', r.status === 403, `status=${r.status}`);
  // --- Leaderboard: validasi ---
  r = await P67.post('/api/admin/leaderboard', { kind: 'donasi', name: 'X', amount_rp: 1000 });
  check('Pemain biasa tambah entri leaderboard → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/leaderboard', { kind: 'lain', name: 'X', amount_rp: 1000 });
  check('kind tidak dikenal → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/leaderboard', { kind: 'donasi', name: '', amount_rp: 1000 });
  check('nama kosong → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/leaderboard', { kind: 'donasi', name: 'A'.repeat(51), amount_rp: 1000 });
  check('nama 51 karakter → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post('/api/admin/leaderboard', { kind: 'donasi', name: 'Donatur A', amount_rp: -1 });
  check('amount negatif → 400', r.status === 400, `status=${r.status}`);
  // --- Leaderboard: CRUD admin ---
  r = await ADM.post('/api/admin/leaderboard', { kind: 'donasi', name: 'Donatur A', amount_rp: 500000, note: 'via QRIS' });
  check('Admin tambah entri donasi Rp500.000', r.status === 200 && Number.isInteger(r.data.id), `status=${r.status} id=${r.data.id}`);
  const lbIdA = r.data.id;
  r = await ADM.post('/api/admin/leaderboard', { kind: 'donasi', name: 'Donatur B', amount_rp: 750000 });
  check('Admin tambah entri donasi Rp750.000', r.status === 200 && Number.isInteger(r.data.id), `status=${r.status} id=${r.data.id}`);
  const lbIdB = r.data.id;
  r = await ADM.post('/api/admin/leaderboard', { kind: 'topup', name: 'TopUp C', amount_rp: 100000 });
  check('Admin tambah entri top up Rp100.000', r.status === 200 && Number.isInteger(r.data.id), `status=${r.status} id=${r.data.id}`);
  r = await ADM.get('/api/admin/leaderboards');
  check('Admin baca semua entri leaderboard (3)', r.status === 200 && r.data.entries?.length === 3, `status=${r.status} n=${r.data.entries?.length}`);
  const lb1 = await (await fetch(BASE + '/api/leaderboards')).json();
  check('Publik: urutan donasi DESC (B 750rb dulu, lalu A 500rb)', lb1.donasi.length === 2 && lb1.donasi[0].name === 'Donatur B' && lb1.donasi[1].name === 'Donatur A', lb1.donasi.map((e) => e.name).join(','));
  check('Publik: top up terpisah (1 entri)', lb1.topup.length === 1 && lb1.topup[0].name === 'TopUp C', lb1.topup.map((e) => e.name).join(','));
  r = await ADM.post(`/api/admin/leaderboard/${lbIdA}`, { kind: 'donasi', name: 'Donatur A', amount_rp: 900000 });
  check('Admin ubah entri A → Rp900.000', r.status === 200 && r.data.id === lbIdA, `status=${r.status} id=${r.data.id}`);
  const lb2 = await (await fetch(BASE + '/api/leaderboards')).json();
  check('Publik: urutan berubah setelah ubah (A 900rb dulu)', lb2.donasi[0].name === 'Donatur A' && lb2.donasi[1].name === 'Donatur B', lb2.donasi.map((e) => e.name).join(','));
  r = await P67.post(`/api/admin/leaderboard/${lbIdB}/delete`);
  check('Pemain biasa hapus entri → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post(`/api/admin/leaderboard/${lbIdB}/delete`);
  check('Admin hapus entri B', r.status === 200, `status=${r.status}`);
  const lb3 = await (await fetch(BASE + '/api/leaderboards')).json();
  check('Publik: B hilang, A tersisa', lb3.donasi.length === 1 && lb3.donasi[0].name === 'Donatur A', lb3.donasi.map((e) => e.name).join(','));
  r = await ADM.post('/api/admin/leaderboard/999999/delete');
  check('Hapus entri tak ada → 404', r.status === 404, `status=${r.status}`);
  // --- Panduan: toko-15 + toko-16 ada ---
  const g67 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check('guide-data.js: entri toko-15 (pendapatan iklan) ada', g67.includes("id: 'toko-15'") && g67.includes('30%'), 'toko-15');
  check('guide-data.js: entri toko-16 (leaderboard) ada', g67.includes("id: 'toko-16'") && g67.includes('Leaderboard'), 'toko-16');
  check('guide-data.js: toko-14 menyebut pop-up 3 jam', g67.includes("id: 'toko-14'") && g67.includes('3 jam'), 'toko-14 popup');
  // [68] Mode Brutal (v6.0.36): kerja otomatis mode brutal meminum
  // Minuman Energi dari inventaris (tier terendah dulu); beli dari ADMIN
  // 0,10 emas/kaleng; Pabrik bisa bikin Minuman Energi dari Gandum.
  // (Parent menomori ulang saat merge — rs-regen + donasi-transparansi
  // + ip-multi-account juga klaim [64].)
  // DISIPLIN ANTI-RACE: middleware /api/ memanggil runner fire-and-forget
  // di SETIAP request — jadi state pasca-trigger dibaca lewat DB langsung
  // (bukan /api/me), dan sebelum tiap panggilan API saat brutal aktif
  // energi dipastikan 100 (via DB) supaya runner no-op.
  console.log('\n[68] Mode Brutal — kerja otomatis minum Minuman Energi + Pabrik Gandum');
  const db68 = new DatabaseSync(DB_PATH);
  const setEnergy68 = (id, energy) => db68.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ? WHERE id = ?').run(energy, Date.now(), id);
  const cit68 = (id) => db68.prepare('SELECT * FROM citizens WHERE id = ?').get(id);
  const trigger68 = async (client) => { await sleep(700); await client.get('/api/me'); await sleep(1500); };
  const drinkId68 = db68.prepare('SELECT id FROM commodities WHERE name = ?').get('Minuman Energi')?.id;
  const gandumId68 = db68.prepare('SELECT id FROM commodities WHERE name = ?').get('Gandum Mentah')?.id;
  const inv68 = (cid, comId, tier) => db68.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(cid, comId, tier)?.qty || 0;
  const BR68 = new Client(); BR68.extraHeaders = { 'X-Forwarded-For': '127.0.0.26' };
  const NP68 = new Client(); NP68.extraHeaders = { 'X-Forwarded-For': '127.0.0.27' };
  const FO68 = new Client(); FO68.extraHeaders = { 'X-Forwarded-For': '127.0.0.28' };
  r = await BR68.post('/api/auth/register', { email: 'brutal68@test.local', password: 'rahasia123', username: 'warga_brutal68' });
  check('Daftar warga brutal berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await NP68.post('/api/auth/register', { email: 'nonprem68@test.local', password: 'rahasia123', username: 'warga_nonprem68' });
  check('Daftar warga non-Premium berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await FO68.post('/api/auth/register', { email: 'pabrik68@test.local', password: 'rahasia123', username: 'warga_pabrik68' });
  check('Daftar pemilik pabrik berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  let meBR = (await BR68.get('/api/me')).data;
  const brId = meBR.citizen.id; const brUserId = meBR.user.id;
  db68.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(Date.now() + 86400000, brUserId);
  const jobsBR = (await BR68.get('/api/jobs')).data.jobs || [];
  const jobBR = jobsBR.find((j) => j.region_id === meBR.citizen.region_id && j.is_admin === 1) || jobsBR.find((j) => j.region_id === meBR.citizen.region_id);
  check('Ada lowongan di wilayah warga brutal', !!jobBR, `jobs=${jobsBR.length}`);
  r = await BR68.post('/api/jobs/apply', { job_id: jobBR.id });
  check('Warga brutal melamar pekerjaan', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // --- (a) Brutal: energi 60 + 50 kaleng → minum 40 sampai 100 + shift.
  r = await BR68.post('/api/shop/energy-drink', { qty: 50 });
  check('Beli 50 kaleng dari ADMIN (0,10/kaleng = 5 emas)', r.status === 200 && r.data.qty === 50 && r.data.cost === 5, `status=${r.status} qty=${r.data.qty} cost=${r.data.cost}`);
  meBR = (await BR68.get('/api/me')).data;
  check('/api/me: stok kaleng 50 (energyDrinkQty)', meBR.citizen.energyDrinkQty === 50, `qty=${meBR.citizen.energyDrinkQty}`);
  r = await BR68.post('/api/jobs/auto-work', { on: true, mode: 'brutal' });
  check('Nyalakan auto-kerja mode brutal', r.status === 200 && r.data.autoWork?.active === true && r.data.autoWork?.mode === 'brutal', `status=${r.status} mode=${r.data.autoWork?.mode}`);
  setEnergy68(brId, 100);
  meBR = (await BR68.get('/api/me')).data;
  check('/api/me: mode brutal + drinks 0', meBR.autoWork?.mode === 'brutal' && meBR.autoWork?.drinks === 0, `mode=${meBR.autoWork?.mode} drinks=${meBR.autoWork?.drinks}`);
  // FLAKY CI run #46584699635: GET /api/me di atas memicu runner
  // fire-and-forget — di energi 100 runner MENJALANKAN 1 shift (bukan
  // no-op), sehingga penghitung shifts sudah 1 sebelum (a) dan total
  // jadi 2. Tunggu runner trailing selesai (tanpa request, runner tidak
  // jalan — pola yang sama dipakai (b)/(c) dengan sleep 1500), lalu
  // NOL-kan penghitung + setel energi 60 untuk (a).
  await sleep(1500);
  db68.prepare('UPDATE citizens SET auto_work_shifts = 0, auto_work_drinks = 0 WHERE id = ?').run(brId);
  setEnergy68(brId, 60);
  await trigger68(BR68);
  let c64r = cit68(brId);
  check('Brutal: 1 shift jalan (energi 60 → minum 40 → shift → 0)', c64r.energy === 0 && c64r.auto_work_shifts === 1, `energi=${c64r.energy} shifts=${c64r.auto_work_shifts}`);
  check('Brutal: penghitung drinks = 40', c64r.auto_work_drinks === 40, `drinks=${c64r.auto_work_drinks}`);
  check('Brutal: stok kaleng 50 → 10', inv68(brId, drinkId68, 1) === 10, `kaleng=${inv68(brId, drinkId68, 1)}`);
  // --- (b) Stok 0 → menunggu regen + notifikasi SEKALI per aktivasi.
  setEnergy68(brId, 100);
  r = await BR68.post('/api/jobs/auto-work', { on: false });
  check('Matikan auto-kerja', r.status === 200 && r.data.autoWork?.active === false);
  // Jeda: POST di atas memicu runner trailing (fire-and-forget) yang
  // masih bisa memegang tx tulis — tulis DB langsung setelahnya bisa
  // menabrak SQLITE_BUSY ("database is locked").
  await sleep(1500);
  db68.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ?').run(brId, drinkId68);
  const notifBefore68 = ((await BR68.get('/api/notifications')).data.notifications || []).filter((n) => n.title === 'Mode Brutal kehabisan Minuman Energi').length;
  r = await BR68.post('/api/jobs/auto-work', { on: true, mode: 'brutal' });
  check('Nyalakan lagi mode brutal (stok 0, drinks reset)', r.status === 200 && r.data.autoWork?.active === true && r.data.autoWork?.drinks === 0, `drinks=${r.data.autoWork?.drinks}`);
  setEnergy68(brId, 50);
  await trigger68(BR68);
  c64r = cit68(brId);
  check('Stok 0: tidak ada shift, energi tetap 50', c64r.auto_work_shifts === 0 && c64r.energy === 50, `shifts=${c64r.auto_work_shifts} energi=${c64r.energy}`);
  let notif68 = ((await BR68.get('/api/notifications')).data.notifications || []).filter((n) => n.title === 'Mode Brutal kehabisan Minuman Energi').length;
  check('Stok 0: notifikasi kaleng habis SEKALI', notif68 === notifBefore68 + 1, `notif ${notifBefore68} → ${notif68}`);
  await trigger68(BR68);
  notif68 = ((await BR68.get('/api/notifications')).data.notifications || []).filter((n) => n.title === 'Mode Brutal kehabisan Minuman Energi').length;
  check('Stok 0: trigger kedua tidak menambah notifikasi', notif68 === notifBefore68 + 1, `notif=${notif68}`);
  // --- (c) Ganti mode saat aktif TIDAK mereset jendela 24 jam / shift / drinks.
  setEnergy68(brId, 100);
  r = await BR68.post('/api/jobs/auto-work', { on: false });
  check('Matikan dulu sebelum isi ulang kaleng', r.status === 200 && r.data.autoWork?.active === false);
  await sleep(1500); // runner trailing dari POST di atas (lihat (b)).
  r = await BR68.post('/api/shop/energy-drink', { qty: 50 });
  check('Beli lagi 50 kaleng', r.status === 200 && r.data.qty === 50, `status=${r.status}`);
  r = await BR68.post('/api/jobs/auto-work', { on: true, mode: 'brutal' });
  check('Nyalakan lagi mode brutal', r.status === 200 && r.data.autoWork?.active === true && r.data.autoWork?.drinks === 0, `drinks=${r.data.autoWork?.drinks}`);
  setEnergy68(brId, 80);
  await trigger68(BR68);
  c64r = cit68(brId);
  check('Brutal: minum 20 + shift jalan (shifts=1, drinks=20)', c64r.auto_work_shifts === 1 && c64r.auto_work_drinks === 20, `shifts=${c64r.auto_work_shifts} drinks=${c64r.auto_work_drinks}`);
  const untilBefore68 = c64r.auto_work_until;
  setEnergy68(brId, 100);
  r = await BR68.post('/api/jobs/auto-work', { on: true, mode: 'normal' });
  check('Ganti mode brutal → normal saat aktif: until + shifts tidak reset', r.status === 200 && r.data.autoWork?.mode === 'normal' && r.data.autoWork?.until === untilBefore68 && r.data.autoWork?.shifts === 1, `mode=${r.data.autoWork?.mode} until sama=${r.data.autoWork?.until === untilBefore68} shifts=${r.data.autoWork?.shifts}`);
  meBR = (await BR68.get('/api/me')).data;
  check('/api/me: mode normal + drinks 20 tetap tercatat', meBR.autoWork?.mode === 'normal' && meBR.autoWork?.drinks === 20, `mode=${meBR.autoWork?.mode} drinks=${meBR.autoWork?.drinks}`);
  r = await BR68.post('/api/jobs/auto-work', { on: true, mode: 'aneh' });
  check('Mode tidak dikenal → diperlakukan sebagai normal', r.status === 200 && r.data.autoWork?.mode === 'normal', `mode=${r.data.autoWork?.mode}`);
  r = await BR68.post('/api/jobs/auto-work', { on: false });
  check('Matikan auto-kerja brutal', r.status === 200 && r.data.autoWork?.active === false);
  // --- (d) Non-Premium tetap 403 (mode apa pun).
  r = await NP68.post('/api/jobs/auto-work', { on: true, mode: 'brutal' });
  check('Non-Premium mode brutal → 403', r.status === 403, `status=${r.status}`);
  // --- (e) Beli dari ADMIN: validasi + harga tetap 0,10/kaleng.
  const goldBefore68 = (await BR68.get('/api/me')).data.citizen.gold;
  r = await BR68.post('/api/shop/energy-drink', { qty: 0 });
  check('Beli 0 kaleng → 400', r.status === 400, `status=${r.status}`);
  r = await BR68.post('/api/shop/energy-drink', { qty: 101 });
  check('Beli 101 kaleng: tanpa batas maksimal, bayar 10,1 emas', r.status === 200 && r.data.qty === 101 && eq(r.data.cost, 10.1), `status=${r.status} cost=${r.data.cost} ${r.data.error || ''}`);
  r = await BR68.post('/api/shop/energy-drink', { qty: 10 });
  check('Beli 10 kaleng = 1 emas', r.status === 200 && r.data.qty === 10 && r.data.cost === 1, `qty=${r.data.qty} cost=${r.data.cost}`);
  const goldAfter68 = (await BR68.get('/api/me')).data.citizen.gold;
  check('Emas berkurang tepat 11,1', Math.abs(goldAfter68 - (goldBefore68 - 11.1)) < 0.001, `emas ${goldBefore68} → ${goldAfter68}`);
  // --- (f) Minum tier-terendah-dulu (T1 habis dulu, baru T3).
  const meFO = (await FO68.get('/api/me')).data;
  const foId = meFO.citizen.id;
  db68.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = inventory.qty + excluded.qty').run(foId, drinkId68, 1, 3);
  db68.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = inventory.qty + excluded.qty').run(foId, drinkId68, 3, 5);
  setEnergy68(foId, 90);
  r = await FO68.post('/api/inventory/drink', { qty: 4 });
  check('Minum 4 kaleng dari T1+T3: gained 4, energi 94', r.status === 200 && r.data.gained === 4 && r.data.energy === 94, `status=${r.status} gained=${r.data.gained} energy=${r.data.energy}`);
  check('Tier-terendah-dulu: T1 habis (3→0), T3 berkurang 1 (5→4)', inv68(foId, drinkId68, 1) === 0 && inv68(foId, drinkId68, 3) === 4, `T1=${inv68(foId, drinkId68, 1)} T3=${inv68(foId, drinkId68, 3)}`);
  // --- (g) Pabrik Minuman Energi: produk baru + resep Gandum + produksi.
  // v6.0.31 (master): pendirian butuh bahan konstruksi — siapkan dulu.
  seedBuildMaterials(db68, foId, 100);
  db68.prepare('UPDATE citizens SET gold = 5000 WHERE id = ?').run(foId);
  r = await FO68.post('/api/companies', { type: 'factory', name: 'Pabrik Minum 68', resource: 'Bahan Bangunan' });
  check('Pabrik 68 didirikan (Bahan Bangunan)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik64Id = r.data.companyId;
  r = await FO68.patch(`/api/companies/${pabrik64Id}`, { resource: 'Minuman Energi' });
  check('Ganti produk Pabrik → Minuman Energi', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  let co68 = (await FO68.get('/api/companies')).data.companies.find((x) => x.id === pabrik64Id);
  check('Pabrik 68: produk Minuman Energi T1, resep 2× Gandum (T1 tanpa akhiran) + catatan substitusi v7.0.16', co68?.product === 'Minuman Energi' && co68?.input_text === 'Butuh: 2× Gandum Mentah per unit. Bahan 1 tingkat di atas bisa menggantikan (1× Gandum Mentah T2 = 2× Gandum Mentah).', `produk=${co68?.product} input=${co68?.input_text}`);
  r = await FO68.patch(`/api/companies/${pabrik64Id}`, { resource: 'Besi Mentah' });
  check('Ganti produk ke bukan-produk-pabrik → 400', r.status === 400, `status=${r.status}`);
  db68.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = inventory.qty + excluded.qty').run(foId, gandumId68, 1, 100);
  r = await FO68.post(`/api/companies/${pabrik64Id}/stock`, { commodity: 'Gandum Mentah', tier: 1, qty: 20 });
  check('Stok Pabrik 64: 20× Gandum Mentah T1', r.status === 200 && r.data.stock?.some((s) => s.tier === 1 && s.qty === 20), `status=${r.status} ${r.data.error || ''}`);
  const dayBefore68 = db68.prepare('SELECT day FROM world WHERE id = 1').get().day;
  const minumBefore68 = inv68(foId, drinkId68, 1);
  db68.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  let day68 = dayBefore68;
  for (let i = 0; i < 35 && day68 === dayBefore68; i++) {
    await sleep(2000);
    await FO68.get('/api/me');
    day68 = db68.prepare('SELECT day FROM world WHERE id = 1').get().day;
  }
  check('Tick [68] berjalan: hari dunia maju 1', day68 === dayBefore68 + 1, `day ${dayBefore68} → ${day68}`);
  check('Tick: Pabrik 64 produksi 10× Minuman Energi T1 (20 Gandum ÷ 2)', inv68(foId, drinkId68, 1) === minumBefore68 + 10, `kaleng T1 ${minumBefore68} → ${inv68(foId, drinkId68, 1)}`);
  const stockAfter68 = db68.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = ?').get(pabrik64Id, gandumId68, 1)?.qty || 0;
  check('Tick: stok Gandum T1 habis (20 → 0)', stockAfter68 === 0, `stok=${stockAfter68}`);
  // --- (h) Panduan baru ada (kerja-14 brutal + perusahaan-14 pabrik).
  {
    const gRes = await fetch(BASE + '/js/guide-data.js');
    const gText = await gRes.text();
    check('Panduan kerja-14 (mode brutal) ada', gText.includes("id: 'kerja-14'") && gText.includes('Mode Brutal'), 'kerja-14');
    check('Panduan perusahaan-14 (pabrik minuman) ada', gText.includes("id: 'perusahaan-14'") && gText.includes('Minuman Energi'), 'perusahaan-14');
  }
  db68.close();
  // --- [69] Landing pre-login: KEADAAN DUNIA live (v6.0.37) ---
  // GET /api/world TANPA login mengembalikan semua field yang dipakai seksi
  // KEADAAN DUNIA di landing; tanpa data pemain apa pun.
  const w64 = await (await fetch(BASE + '/api/world')).json();
  check('[69] /api/world tanpa login: version 7.0.48', w64.version === EXPECTED_VERSION, `version=${w64.version}`);
  check('[69] /api/world tanpa login: day + population + countries + regions angka', typeof w64.day === 'number' && typeof w64.population === 'number' && typeof w64.countries === 'number' && typeof w64.regions === 'number' && w64.regions === 17, `day=${w64.day} pop=${w64.population} countries=${w64.countries} regions=${w64.regions}`);
  check('[69] /api/world tanpa login: onlineCount angka', typeof w64.onlineCount === 'number', `online=${w64.onlineCount}`);
  check('[69] /api/world tanpa login: event punya name + icon + effect', typeof w64.event?.name === 'string' && typeof w64.event?.icon === 'string' && typeof w64.event?.effect === 'string', `event=${w64.event?.icon} ${w64.event?.name}`);
  check('[69] /api/world tanpa login: tanpa data pemain (tanpa users/me/leaderboard)', !('users' in w64) && !('me' in w64) && !('leaderboard' in w64) && !('citizens' in w64));
  const idx64 = await fetch(BASE + '/').then((x) => x.text());
  check('[69] landing memuat seksi KEADAAN DUNIA + cap "Memuat data dunia…"', idx64.includes('KEADAAN DUNIA') && idx64.includes('id="lw-day"') && idx64.includes('id="lw-event"') && idx64.includes('Memuat data dunia…'));
  const app64 = await fetch(BASE + '/js/app.js').then((x) => x.text());
  check('[69] app.js: refresh dunia tiap 60 detik + visibilitychange', app64.includes('LANDING_WORLD_INTERVAL_MS = 60 * 1000') && app64.includes("visibilitychange") && app64.includes('refreshLandingWorld'));

  console.log('\n[66] v6.0.38 — Bahasa Inggris (i18n fase 1): kerangka + landing/auth/menu/dashboard/Pengaturan');
  const i18nHtml = await (await fetch(BASE + '/')).text();
  check('i18n: index.html memuat /js/i18n.min.js SEBELUM /js/app.min.js (defer, v7.0.48)',
    // Bug #100: tag script kini ber-?v=VERSION (cache-busting) — cocokkan
    // awalan saja, bukan tag persis.
    i18nHtml.includes('<script src="/js/i18n.min.js') && i18nHtml.indexOf('<script src="/js/i18n.min.js') < i18nHtml.indexOf('<script src="/js/app.min.js') && i18nHtml.indexOf('<script src="/js/app.min.js') >= 0);
  check('i18n: toggle bahasa pre-login ada (id=lang-switch, tombol ID + EN)',
    i18nHtml.includes('id="lang-switch"') && i18nHtml.includes('data-lang="id"') && i18nHtml.includes('data-lang="en"'));
  check('i18n: CTA landing + menu memakai data-i18n (bukan hardcode mentah)',
    i18nHtml.includes('data-i18n="landing.cta.register"') && i18nHtml.includes('data-i18n="landing.cta.login"'));
  const i18nJs = await fetch(BASE + '/js/i18n.js');
  const i18nJsText = await i18nJs.text();
  check('i18n: /js/i18n.js tersaji 200 + kamus id/en + localStorage parlementer_lang',
    i18nJs.status === 200 && i18nJsText.includes('I18N_DICT') && i18nJsText.includes('parlementer_lang') && i18nJsText.includes('function t(') && i18nJsText.includes('function setLang('),
    `status=${i18nJs.status}`);
  const appJsText = await (await fetch(BASE + '/js/app.js')).text();
  check('i18n: app.js punya rerenderForLang + pemilih bahasa Pengaturan (settings.lang.title)',
    appJsText.includes('function rerenderForLang') && appJsText.includes("t('settings.lang.title')") && appJsText.includes("$$('#lang-switch [data-lang]')"));
  const guideJsText = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("i18n: panduan mulai-11 'Ganti bahasa game' ada (total 262 entri)",
    guideJsText.includes("id: 'mulai-11'") && (guideJsText.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `count=${(guideJsText.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const i18nCssText = await (await fetch(BASE + '/css/style.css')).text();
  check('i18n: CSS .lang-switch ada', i18nCssText.includes('.lang-switch') && i18nCssText.includes('.lang-switch button.active'));
  r = await new Client().get('/api/world');
  check('i18n: /api/world versi 8.0.65', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);


  console.log('\n[70] v6.0.40 — Overlay pemilu di dashboard: kartu saat ada pemilu AKTIF');
  const db70 = new DatabaseSync(DB_PATH);
  // Negara baru untuk overlay: 1 wilayah paling sepi dibebaskan, 1 warga
  // baru dipindah ke sana (Level 10 + emas) lalu mendirikan negara via API.
  const free70 = db70.prepare(`SELECT r.id FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id WHERE r.id NOT IN (SELECT region_id FROM wars WHERE status IN ('active','declared')) GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 1`).all().map((x) => x.id);
  const OV = new Client(); OV.extraHeaders = { 'X-Forwarded-For': '127.0.0.71' };
  r = await OV.post('/api/auth/register', { email: 'v6_overlay@test.local', password: 'rahasia123', username: 'warga_overlay' });
  check('[70] Daftar warga_overlay', r.status === 200 && r.data.ok, `status=${r.status}`);
  const ovId = (await OV.get('/api/me')).data.citizen.id;
  db70.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id = ?').run(free70[0]);
  db70.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(free70[0], free70[0], Date.now() - 4 * 86400000, ovId);
  r = await OV.post('/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
  check('[70] warga_overlay mendirikan negara', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const country70 = r.data.countryId;
  // Tutup pemilu terjadwal otomatis pendirian, lalu buka 2 pemilu langsung:
  // parlemen tutup +3 hari, presiden tutup +1 hari (paling cepat ditutup).
  db70.prepare("UPDATE elections SET status = 'closed' WHERE country_id = ? AND status IN ('scheduled','open')").run(country70);
  const now70 = Date.now();
  db70.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','open',?,?,?,?)").run(now70 - 1000, now70 + 3 * 86400000, country70, now70);
  db70.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(now70 - 1000, now70 + 1 * 86400000, country70, now70);
  const el70 = await OV.get('/api/elections');
  const open70 = (el70.data.elections || []).filter((e) => e.status === 'open');
  check('[70] GET /api/elections: 2 pemilu open di negara sendiri (arsip tutup ikut terdaftar)',
    el70.status === 200 && open70.length === 2 && open70.every((e) => e.status === 'open'),
    `status=${el70.status} open=${open70.length} total=${(el70.data.elections || []).length}`);
  const types70 = open70.map((e) => e.type).sort();
  check('[70] Pemilu aktif: 1 parlemen + 1 presiden', types70.join(',') === 'parliament,president', types70.join(','));
  check('[70] Pemilu aktif punya closes_at di masa depan + nama negara',
    open70.every((e) => Number(e.closes_at) > now70) && typeof el70.data.country?.name === 'string' && el70.data.country.name.length > 0,
    `country=${el70.data.country?.name}`);
  const earliest70 = [...open70].sort((a, b) => Number(a.closes_at) - Number(b.closes_at))[0];
  check('[70] Pemilu yang paling cepat ditutup = presiden (dipilih overlay)',
    earliest70.type === 'president', `type=${earliest70?.type}`);
  // Warga tanpa negara: tidak ada pemilu (overlay tidak boleh menampilkan
  // pemilu negara lain).
  const NV = new Client(); NV.extraHeaders = { 'X-Forwarded-For': '127.0.0.72' };
  r = await NV.post('/api/auth/register', { email: 'v6_overlay_nocountry@test.local', password: 'rahasia123', username: 'warga_overlay_nc' });
  check('[70] Daftar warga tanpa negara', r.status === 200 && r.data.ok, `status=${r.status}`);
  // Pastikan benar-benar tanpa negara: pendaftar baru mewarisi negara dari
  // wilayah domisilinya — pindahkan ke wilayah MERDEKA (paling sepi,
  // dibebaskan dulu bila perlu). Kewarganegaraan mengikuti home_region_id
  // → regions.country_id; tabel citizens TAK PUNYA kolom country_id.
  const nvId = (await NV.get('/api/me')).data.citizen.id;
  const freeNV = db70.prepare(`SELECT r.id FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id WHERE r.id != ? GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 1`).get(free70[0]);
  db70.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id = ?').run(freeNV.id);
  db70.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(freeNV.id, freeNV.id, nvId);
  const elNV = await NV.get('/api/elections');
  check('[70] Warga tanpa negara: GET /api/elections kosong (tanpa pemilu asing)',
    elNV.status === 200 && (elNV.data.elections || []).length === 0, `n=${(elNV.data.elections || []).length}`);
  // Kontrak client: hook overlay ada di app.js + i18n + panduan.
  const app70 = await fetch(BASE + '/js/app.js').then((x) => x.text());
  check('[70] app.js: slot + maybeShowElectionOverlay + pilih status open',
    app70.includes('id="election-overlay-slot"') && app70.includes('maybeShowElectionOverlay') && app70.includes("status === 'open'") && app70.includes('data-election-dismiss') && app70.includes('data-election-countdown') && app70.includes('data-goto="#/elections"'),
    'hook overlay');
  check('[70] app.js: tutup (X) hanya sesi ini — Set memori, bukan localStorage',
    app70.includes('dismissedElectionOverlays') && !/localStorage\.(setItem|getItem)\('parlementer_election/.test(app70),
    'dismiss sesi');
  const i18n70 = await fetch(BASE + '/js/i18n.js').then((x) => x.text());
  check('[70] i18n: kunci overlay ada di id + en',
    i18n70.includes("'dash.election.title'") && i18n70.includes("'dash.election.cta'") && i18n70.includes("'dash.election.closes'"),
    'kunci dash.election.*');
  check("[70] panduan politik-17 'Overlay pemilu di dashboard' ada (total 262 entri)",
    guideJsText.includes("id: 'politik-17'") && guideJsText.includes('Overlay pemilu di dashboard'),
    'politik-17');
  db70.close();

  console.log('\n[71] v6.0.41 — Buka pemilu cepat: buka/tutup tiap request (maybeTick), bukan tick harian');
  const db71 = new DatabaseSync(DB_PATH);
  // Pemilu parlemen negara target (siklus ke-2; [41] sudah menutup yang
  // pertama): pastikan ada yang 'scheduled' — bila belum ada, satu
  // forceTick memicu ensureElections di runDailyTick.
  let el71 = db71.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(targetCountryId);
  if (!el71) {
    await forceTick(W41);
    el71 = db71.prepare("SELECT * FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(targetCountryId);
  }
  check('[71] Pemilu parlemen siklus ke-2 negara target terjadwal', !!el71, `id=${el71?.id}`);
  db71.prepare('UPDATE elections SET opens_at = ? WHERE id = ?').run(Date.now() - 1000, el71.id);
  // (b) Gate petisi tetap: waktunya tiba tapi petisi 0/5 -> request biasa
  // (TANPA forceTick / tanpa tick harian) TIDAK membuka pemilu.
  await W41.get('/api/me');
  await sleep(1500);
  check('[71] (b) Petisi belum terpenuhi: pemilu TETAP scheduled meski waktunya tiba (request biasa, tanpa tick harian)', db71.prepare('SELECT status FROM elections WHERE id = ?').get(el71.id).status === 'scheduled');
  // 5 pendukung via DB (warga dipindah ke wilayah target, pola [41]).
  const five71 = db71.prepare('SELECT id FROM citizens WHERE id NOT IN (?,?,?) LIMIT 5').all(w41Id, m6Id, cId).map((x) => x.id);
  for (const vid of five71) {
    db71.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(targetRegionId, targetRegionId, vid);
    db71.prepare('INSERT INTO election_petitions (election_id, region_id, citizen_id, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').run(el71.id, targetRegionId, vid, Date.now());
  }
  // (c) Jendela waktu notifikasi HARUS dimulai SEBELUM request petition ini:
  // GET /api/elections/.../petition adalah request /api/ biasa dan ikut
  // memicu maybeTick — pemilu bisa dibuka + notifikasi terkirim oleh
  // request ini sendiri, sebelum t71 dicatat di langkah (a). Bila t71
  // dicatat setelahnya, notifikasi itu terlewat jendela (notif=0) padahal
  // fitur bekerja benar (tepat 1×, idempotent). Asersi tetap === 1.
  const t71 = Date.now();
  r = await W41.get(`/api/elections/${el71.id}/petition`);
  check('[71] Petisi lengkap (5 pendukung, ambang 5 siklus ke-2) -> allMet', r.status === 200 && r.data.allMet === true && r.data.regions[0].count === 5 && r.data.regions[0].needed === 5, JSON.stringify(r.data.regions));
  // (a) Petisi terpenuhi -> request biasa (TANPA forceTick) LANGSUNG buka.
  await W41.get('/api/me');
  await sleep(1500);
  check('[71] (a) Petisi terpenuhi: pemilu parlemen DIBUKA oleh request biasa (tanpa tick harian)', db71.prepare('SELECT status FROM elections WHERE id = ?').get(el71.id).status === 'open');
  // (c) Notifikasi pembukaan tepat 1× per warga meski request diulang.
  const notif71 = () => db71.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title = 'Pemilu parlemen dibuka!' AND created_at >= ?").get(w41Id, t71).n;
  check('[71] (c) Notifikasi pemilu dibuka terkirim 1× ke W41', notif71() === 1, `notif=${notif71()}`);
  await W41.get('/api/me');
  await sleep(1500);
  check('[71] (c) Request kedua: notifikasi TIDAK ganda (tetap 1×)', notif71() === 1, `notif=${notif71()}`);
  // (d) Penutupan + pemenang lewat jalur yang sama: pemilu presiden
  // negara target dibuat segar di sini (v7.0.31: [41] kini menutup
  // pemilu presidennya di akhir seksi supaya tidak bocor sebagai OPEN
  // ke seksi [42]-[70] — warga negara target yang belum memilih akan
  // terblokir di semua POST). Pola buat pemilu: tutup dulu yang
  // scheduled/open (idx_elections_one_active), lalu INSERT open.
  db71.prepare("UPDATE elections SET status = 'closed' WHERE country_id = ? AND type = 'president' AND status IN ('scheduled','open')").run(targetCountryId);
  const now71d = Date.now();
  const elPres71 = db71.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(now71d - 1000, now71d + 3 * 86400000, targetCountryId, now71d).lastInsertRowid;
  db71.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,0)').run(elPres71, w41Id, partyX);
  check('[71] (d) Pemilu presiden segar negara target OPEN', db71.prepare("SELECT status FROM elections WHERE id = ?").get(elPres71).status === 'open', `id=${elPres71}`);
  r = await M6.post(`/api/elections/${elPres71}/vote`, { candidate_id: w41Id });
  check('[71] (d) M6 memilih W41 di pemilu presiden segar (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const t71b = Date.now();
  db71.prepare('UPDATE elections SET closes_at = ? WHERE id = ?').run(Date.now() - 1000, elPres71);
  await W41.get('/api/me');
  await sleep(1500);
  check('[71] (d) Pemilu presiden DITUTUP oleh request biasa (tanpa tick harian)', db71.prepare('SELECT status FROM elections WHERE id = ?').get(elPres71).status === 'closed');
  check('[71] (d) Pemenang presiden = W41 (1 suara) + president_id negara = W41', db71.prepare('SELECT winner_id FROM elections WHERE id = ?').get(elPres71).winner_id === w41Id && db71.prepare('SELECT president_id FROM country WHERE id = ?').get(targetCountryId).president_id === w41Id, `winner=${db71.prepare('SELECT winner_id FROM elections WHERE id = ?').get(elPres71).winner_id}`);
  check('[71] (d) Notifikasi pemenang terkirim 1× ke W41', db71.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title LIKE '%terpilih%' AND created_at >= ?").get(w41Id, t71b).n === 1, `notif=${db71.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title LIKE '%terpilih%' AND created_at >= ?").get(w41Id, t71b).n}`);
  // Regresi: pemilu parlemen [41] yang sudah closed + kursinya tidak terusik.
  const el41closed = db71.prepare("SELECT status FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'closed'").get(targetCountryId);
  const seats71 = db71.prepare('SELECT party_id, seats FROM party_seats WHERE country_id = ? ORDER BY seats DESC').all(targetCountryId);
  check('[71] Regresi: pemilu parlemen [41] tetap closed + kursi tetap 36:24', !!el41closed && seats71.length === 2 && seats71[0].seats === 36 && seats71[1].seats === 24, JSON.stringify(seats71));
  db71.close();

  console.log('\n[72] v7.0.1 — Penegakan Hukum + Transportasi: korupsi, KPK, polisi, pajak, penjara, mobil, pesawat');
  const db72 = new DatabaseSync(DB_PATH);
  // v7.0.48: saldo dalam unit lokal — L72(X) = X USD dalam unit lokal di
  // kurs wilayah target (dibaca dari DB; tidak ada tick di seksi ini).
  const rateTarget72 = db72.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(targetRegionId).exchange_rate;
  const L72 = (usd) => round2(usd * 18300 / rateTarget72);
  // Negara target: tarif pajak 5% (maksimal) + kas Rp1.000.000 supaya cap
  // korupsi = min(5% kas, Rp50.000) = Rp50.000. W41 presiden negara target
  // (menang di [71](d)). Tarif efektif dibaca dari /api/market (bisa 4%
  // bila minggu ini Pasar Bergairah) — semua asersi pajak memakai tarif
  // itu, bukan angka hardcode.
  db72.prepare('UPDATE country SET tax_income = 5, treasury_usd = 1000000 WHERE id = ?').run(targetCountryId);
  const mk72 = async (suffix, ip) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `w72_${suffix}@test.local`, password: 'rahasia123', username: `w72_${suffix}` });
    check(`[72] Daftar w72_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await C.get('/api/me')).data.citizen.id;
    db72.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 5, gold = 3000, usd = ? WHERE id = ?').run(targetRegionId, targetRegionId, L72(100000), id);
    return { C, id };
  };
  const K72 = await mk72('kpk', '127.0.0.72');
  const P72 = await mk72('polisi', '127.0.0.73');
  const T72 = await mk72('pajak', '127.0.0.74');
  const V72 = await mk72('korban', '127.0.0.75');
  const C72 = await mk72('klaim', '127.0.0.76');
  const N72 = await mk72('luar', '127.0.0.77');
  db72.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(L72(20000), V72.id);
  // N72 tinggal di wilayah BEBAS (bukan negara target) — untuk uji
  // lintas-negara. Region 1 tidak aman (bisa milik negara target).
  const free72 = db72.prepare('SELECT id FROM regions WHERE id != ? AND (country_id IS NULL OR country_id != ?) LIMIT 1').get(targetRegionId, targetCountryId);
  db72.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(free72.id, free72.id, N72.id);
  const rate72 = (await P72.C.get('/api/market')).data.taxRate / 100;
  check('[72] Tarif pajak efektif negara target 4–5%', rate72 === 0.05 || rate72 === 0.04, `rate=${rate72}`);
  // (a) Lowongan hukum terdaftar di wilayah target.
  r = await K72.C.get('/api/jobs');
  const law72 = (r.data.jobs || []).filter((j) => j.region_id === targetRegionId && ['polisi', 'kpk', 'pajak'].includes(j.kind));
  check('[72] 3 lowongan hukum di wilayah target (state, Level 5)', law72.length === 3 && law72.every((j) => j.salary_type === 'state' && Number(j.level_min) === 5), `n=${law72.length}`);
  const jobId72 = (kind) => law72.find((j) => j.kind === kind).id;
  r = await K72.C.post('/api/jobs/apply', { job_id: jobId72('kpk') });
  check('[72] K72 melamar Agen KPK', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await P72.C.post('/api/jobs/apply', { job_id: jobId72('polisi') });
  check('[72] P72 melamar Polisi', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await T72.C.post('/api/jobs/apply', { job_id: jobId72('pajak') });
  check('[72] T72 melamar Petugas Pajak', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await K72.C.get('/api/law/status');
  check('[72] Status hukum K72: jobKind kpk', r.data.jobKind === 'kpk', `jobKind=${r.data.jobKind}`);
  // (b) Audit KPK SEBELUM korupsi (supaya jejak tersembunyi cuma satu).
  // created_at dibuat 25 jam lalu: baris seed ini TIDAK BOLEH memicu
  // cooldown korupsi 24 jam presiden (cooldown dibaca dari created_at
  // terakhir di corruption_acts).
  db72.prepare('INSERT INTO corruption_acts (official_id, country_id, amount_usd, detected, created_at) VALUES (?,?,?,?,?)').run(w41Id, targetCountryId, 7777, 0, Date.now() - 25 * 3600000);
  const energyBefore72 = db72.prepare('SELECT energy FROM citizens WHERE id = ?').get(K72.id).energy;
  r = await K72.C.post('/api/law/audit', {});
  check('[72] Audit KPK mengungkap SATU jejak tersembunyi', r.status === 200 && r.data.ok && r.data.revealed?.amount_usd === 7777, `status=${r.status} ${JSON.stringify(r.data.revealed)}`);
  check('[72] Audit KPK: energi −20', db72.prepare('SELECT energy FROM citizens WHERE id = ?').get(K72.id).energy === energyBefore72 - 20);
  check('[72] Jejak terungkap kini detected=1 di DB', db72.prepare('SELECT detected FROM corruption_acts WHERE amount_usd = 7777').get().detected === 1);
  r = await K72.C.post('/api/law/audit', {});
  check('[72] Audit kedua langsung DITOLAK (jeda 12 jam)', r.status === 400, `status=${r.status}`);
  r = await P72.C.post('/api/law/audit', {});
  check('[72] Polisi audit DITOLAK (hanya KPK)', r.status === 403, `status=${r.status}`);
  // (c) Korupsi presiden. v7.0.48: 10.000 USD dikreditkan sebagai unit
  // lokal di kurs domisili presiden — baca kurs W41 dari DB.
  const w41Before = db72.prepare('SELECT usd FROM citizens WHERE id = ?').get(w41Id).usd;
  const rateW41 = db72.prepare('SELECT exchange_rate FROM regions WHERE id = (SELECT home_region_id FROM citizens WHERE id = ?)').get(w41Id).exchange_rate;
  r = await W41.post('/api/law/corrupt', { amount_usd: 10000 });
  check('[72] Presiden korupsi Rp10.000 berhasil', r.status === 200 && r.data.ok && r.data.amount === 10000, `status=${r.status} ${r.data.error || ''}`);
  check('[72] Korupsi: kas negara −10.000', db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd === 990000);
  check('[72] Korupsi: Rupiah presiden +10.000 (dalam lokal @ kurs domisili)', Math.abs(db72.prepare('SELECT usd FROM citizens WHERE id = ?').get(w41Id).usd - (w41Before + round2(10000 * 18300 / rateW41))) < 0.01, `kurs=${rateW41}`);
  check('[72] Korupsi tercatat di corruption_acts', db72.prepare('SELECT COUNT(*) AS n FROM corruption_acts WHERE official_id = ? AND amount_usd = 10000').get(w41Id).n === 1);
  r = await W41.post('/api/law/corrupt', { amount_usd: 1000 });
  check('[72] Korupsi kedua langsung DITOLAK (jeda 24 jam)', r.status === 400, `status=${r.status}`);
  r = await K72.C.post('/api/law/corrupt', { amount_usd: 1000 });
  check('[72] Bukan pejabat (Agen KPK): korupsi DITOLAK (403)', r.status === 403, `status=${r.status}`);
  r = await N72.C.post('/api/law/corrupt', { amount_usd: 1000 });
  check('[72] Warga tanpa negara: korupsi DITOLAK (403)', r.status === 403, `status=${r.status}`);
  // (d) Penangkapan: pengajuan dulu, TIDAK langsung berlaku.
  r = await P72.C.post('/api/law/arrest', { target_id: V72.id, reason: 'Diduga korupsi kas negara' });
  check('[72] Polisi mengajukan penangkapan V72', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const req72 = db72.prepare("SELECT * FROM law_requests WHERE kind = 'tangkap' AND target_id = ?").get(V72.id);
  check('[72] Pengajuan tersimpan status menunggu', req72?.status === 'menunggu');
  check('[72] SEBELUM keputusan admin: target BELUM dipenjara', Number(db72.prepare('SELECT jailed_until FROM citizens WHERE id = ?').get(V72.id).jailed_until || 0) === 0);
  r = await N72.C.post('/api/law/arrest', { target_id: V72.id, reason: 'Diduga korupsi kas negara' });
  check('[72] Bukan Polisi/KPK: pengajuan penangkapan DITOLAK (403)', r.status === 403, `status=${r.status}`);
  r = await P72.C.post('/api/law/arrest', { target_id: V72.id, reason: 'pendek' });
  check('[72] Alasan <10 karakter DITOLAK (400)', r.status === 400, `status=${r.status}`);
  r = await P72.C.post('/api/law/arrest', { target_id: N72.id, reason: 'Diduga korupsi kas negara' });
  check('[72] Target beda negara DITOLAK (400)', r.status === 400, `status=${r.status}`);
  r = await K72.C.post(`/api/admin/law/requests/${req72.id}/decision`, { approve: true });
  check('[72] Bukan admin: keputusan DITOLAK (403)', r.status === 403, `status=${r.status}`);
  const jailBefore72 = Date.now();
  r = await ADM.post(`/api/admin/law/requests/${req72.id}/decision`, { approve: true });
  check('[72] Admin MENYETUJUI penangkapan', r.status === 200 && r.data.ok && r.data.status === 'disetujui', `status=${r.status} ${r.data.error || ''}`);
  const jailedUntil72 = Number(db72.prepare('SELECT jailed_until FROM citizens WHERE id = ?').get(V72.id).jailed_until || 0);
  check('[72] Target dipenjara 24 jam (jailed_until ≈ now+24 jam)',
    jailedUntil72 >= jailBefore72 + 24 * 3600000 - 60000 && jailedUntil72 <= jailBefore72 + 24 * 3600000 + 60000,
    `jailedUntil=${jailedUntil72}`);
  r = await V72.C.post('/api/jobs/shift');
  check('[72] Tahanan: shift DITOLAK (403 penjara)', r.status === 403, `status=${r.status} ${r.data.error || ''}`);
  r = await V72.C.post('/api/chat/global', { content: 'halo dari penjara' });
  check('[72] Tahanan: chat DITOLAK (403 penjara)', r.status === 403, `status=${r.status}`);
  r = await V72.C.post('/api/market/sell', { scope: 'local', commodity_id: 1, tier: 1, qty: 10, price: 1 });
  check('[72] Tahanan: jual di pasar DITOLAK (403 penjara)', r.status === 403, `status=${r.status}`);
  r = await ADM.post('/api/admin/law/release', { citizen_id: V72.id });
  check('[72] Admin membebaskan tahanan lebih awal', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('[72] Setelah dibebaskan: jailed_until = 0', Number(db72.prepare('SELECT jailed_until FROM citizens WHERE id = ?').get(V72.id).jailed_until || 0) === 0);
  r = await V72.C.post('/api/jobs/shift');
  check('[72] Setelah bebas: shift TIDAK lagi 403 penjara', r.status !== 403, `status=${r.status} ${r.data.error || ''}`);
  r = await P72.C.post('/api/law/arrest', { target_id: V72.id, reason: 'Diduga korupsi kas negara lagi' });
  check('[72] Polisi mengajukan penangkapan kedua', r.status === 200 && r.data.ok, `status=${r.status}`);
  const req72b = db72.prepare("SELECT * FROM law_requests WHERE kind = 'tangkap' AND target_id = ? AND status = 'menunggu'").get(V72.id);
  r = await ADM.post(`/api/admin/law/requests/${req72b.id}/decision`, { approve: false });
  check('[72] Admin MENOLAK penangkapan kedua', r.status === 200 && r.data.status === 'ditolak', `status=${r.status}`);
  check('[72] Penolakan admin: target TIDAK dipenjara', Number(db72.prepare('SELECT jailed_until FROM citizens WHERE id = ?').get(V72.id).jailed_until || 0) === 0);
  // (e) Penyitaan: pengajuan dulu, uang pindah hanya setelah admin setuju.
  r = await T72.C.post('/api/law/seize', { target_id: V72.id, amount_usd: 5000, reason: 'Tunggakan pajak perusahaan' });
  check('[72] Petugas Pajak mengajukan penyitaan Rp5.000', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[72] SEBELUM keputusan admin: saldo target + kas TIDAK berubah',
    db72.prepare('SELECT usd FROM citizens WHERE id = ?').get(V72.id).usd === L72(20000)
    && db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd === 990000);
  r = await P72.C.post('/api/law/seize', { target_id: V72.id, amount_usd: 1000, reason: 'Tunggakan pajak perusahaan' });
  check('[72] Bukan Petugas Pajak: penyitaan DITOLAK (403)', r.status === 403, `status=${r.status}`);
  r = await T72.C.post('/api/law/seize', { target_id: V72.id, amount_usd: 100001, reason: 'Tunggakan pajak perusahaan' });
  check('[72] Sitaan > Rp100.000 DITOLAK (400)', r.status === 400, `status=${r.status}`);
  const seize72 = db72.prepare("SELECT * FROM law_requests WHERE kind = 'sita' AND target_id = ? AND status = 'menunggu'").get(V72.id);
  r = await ADM.post(`/api/admin/law/requests/${seize72.id}/decision`, { approve: true });
  check('[72] Admin MENYETUJUI penyitaan', r.status === 200 && r.data.ok && r.data.status === 'disetujui', `status=${r.status}`);
  // Toleransi 0,011 (bukan 0,01): server menghitung L72(20000) −
  // usdToLocal(5000) sementara tes mengharapkan L72(15000) — dua jalur
  // round2 yang independen bisa selisih tepat 0,01 + noise float
  // (CI run #46670469775: selisih 0,01000004). Pola toleransi yang sama
  // sudah dipakai cek pajak di seksi ini. Server benar; ekspektasi tes
  // yang rapuh di batas pembulatan.
  check('[72] Penyitaan: saldo target −5.000 (dalam lokal)', Math.abs(db72.prepare('SELECT usd FROM citizens WHERE id = ?').get(V72.id).usd - L72(15000)) < 0.011, `usd=${db72.prepare('SELECT usd FROM citizens WHERE id = ?').get(V72.id).usd} ekspektasi=${L72(15000)}`);
  check('[72] Penyitaan: kas negara +5.000', db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd === 995000);
  // (f) Pajak atas SEMUA pemasukan (tarif efektif rate72).
  const treasBefore72 = db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd;
  r = await P72.C.post('/api/jobs/shift');
  check('[72] Shift Polisi (gaji negara) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[72] Pajak shift = tarif × gaji kotor', Math.abs(Number(r.data.tax) - round2(Number(r.data.gross) * rate72)) < 0.011, `tax=${r.data.tax} gross=${r.data.gross} rate=${rate72}`);
  check('[72] Gaji bersih = kotor − pajak', Math.abs(Number(r.data.net) - (Number(r.data.gross) - Number(r.data.tax))) < 0.011, `net=${r.data.net}`);
  check('[72] Pajak shift masuk kas negara', Math.abs(db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd - (treasBefore72 + Number(r.data.tax))) < 0.011);
  const treasClaim72 = db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd;
  r = await C72.C.post('/api/claim');
  check('[72] Klaim harian berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // Bonus klaim (+2 bila anggaran/ideologi — di sini Konservatisme = 0,
  // tapi anggaran bisa aktif) membuat emas kotor 5 ATAU 7: asersi memakai
  // kotor = bersih + pajak (bukan angka mutlak).
  const grossGold72 = Number(r.data.reward?.gold) + Number(r.data.tax?.goldTax);
  check('[72] Pajak klaim harian = tarif × pemasukan (emas kotor 5/7, Rupiah 50)',
    (grossGold72 === 5 || grossGold72 === 7)
    && Math.abs(Number(r.data.tax?.goldTax) - round2(grossGold72 * rate72)) < 0.011
    && Math.abs(Number(r.data.tax?.usdTax) - round2(50 * rate72)) < 0.011
    && Math.abs(Number(r.data.reward?.usd) - (50 - round2(50 * rate72))) < 0.011,
    `reward=${JSON.stringify(r.data.reward)} tax=${JSON.stringify(r.data.tax)} rate=${rate72}`);
  check('[72] Pajak Rupiah klaim masuk kas negara', Math.abs(db72.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountryId).treasury_usd - (treasClaim72 + Number(r.data.tax.usdTax))) < 0.011);
  // Hadiah misi: ambil satu misi hari ini yang progresnya di mission_progress.
  const missions72 = (await K72.C.get('/api/missions')).data.missions || [];
  const pick72 = missions72.find((m) => ['shift', 'trade', 'train', 'travel', 'read', 'vote'].includes(m.key));
  check('[72] Ada misi hari ini yang bisa diselesaikan via progres', !!pick72, `missions=${missions72.map((m) => m.key).join(',')}`);
  db72.prepare('INSERT OR REPLACE INTO mission_progress (citizen_id, mkey, value) VALUES (?,?,?)').run(K72.id, pick72.key, pick72.target);
  r = await K72.C.post('/api/missions/claim', { key: pick72.key });
  check('[72] Klaim hadiah misi berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[72] Pajak hadiah misi = 10×tarif, hadiah bersih 10−pajak',
    Math.abs(Number(r.data.tax) - round2(10 * rate72)) < 0.011 && Math.abs(Number(r.data.reward) - (10 - round2(10 * rate72))) < 0.011,
    `reward=${r.data.reward} tax=${r.data.tax} rate=${rate72}`);
  // (g) Kendaraan + travel.
  // Pindah LOKASI (region_id saja — bukan home/kewarganegaraan) ke Jakarta:
  // targetRegionId bisa di pulau berwilayah tunggal (Bali/Kepri/Papua)
  // tanpa tetangga satu pulau; travel memakai lokasi saat ini.
  const jkt72 = db72.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
  for (const c of [K72, P72, V72]) db72.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(jkt72, c.id);
  const regions72 = (await K72.C.get('/api/regions')).data.regions || [];
  const myIsland72 = regions72.find((x) => x.id === jkt72)?.island;
  const same72 = regions72.find((x) => x.id !== jkt72 && x.island === myIsland72);
  const other72 = regions72.find((x) => x.island !== myIsland72);
  check('[72] Ada wilayah satu pulau (Jawa) + wilayah pulau lain', !!same72 && !!other72, `sama=${same72?.name} lain=${other72?.name}`);
  const goldCarBefore72 = db72.prepare('SELECT gold FROM citizens WHERE id = ?').get(K72.id).gold;
  r = await K72.C.post('/api/shop/car', {});
  check('[72] Beli mobil 500 emas', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('[72] Emas K72 berkurang 500 setelah beli mobil', db72.prepare('SELECT gold FROM citizens WHERE id = ?').get(K72.id).gold === goldCarBefore72 - 500, `sebelum=${goldCarBefore72}`);
  // v7.0.26 (tiket Vincent + revisi harga 14:17 WIB 30 Nov 2026):
  // cost API bersatuan USD — tagihan Rupiah = cost × 18300. Bensin
  // Rp10.000/unit (dulu Rp3). Dulu tes ini menegaskan cost === 30
  // (angka USD mentah yang disangka Rp30 — bugnya sendiri: 10 Bensin
  // ditagih 30 USD).
  r = await K72.C.post('/api/shop/fuel', { kind: 'bensin', qty: 10 });
  check('[72] Beli 10 Bensin = Rp100.000', r.status === 200 && Math.abs(r.data.cost * 18300 - 100000) < 0.01, `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * 18300)})`);
  r = await K72.C.post('/api/regions/travel', { region_id: same72.id, mode: 'mobil' });
  check('[72] Travel MOBIL satu pulau tanpa tiket', r.status === 200 && r.data.mode === 'mobil', `status=${r.status} ${r.data.error || ''}`);
  check('[72] Travel mobil: Bensin = 1 unit/5 menit', r.data.fuelUsed?.name === 'Bensin' && r.data.fuelUsed?.qty === Math.max(1, Math.ceil(r.data.travelMinutes / 5)), `fuelUsed=${JSON.stringify(r.data.fuelUsed)}`);
  db72.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, K72.id);
  await K72.C.get('/api/me');
  r = await K72.C.post('/api/regions/travel', { region_id: other72.id, mode: 'mobil' });
  check('[72] Travel MOBIL lintas pulau DITOLAK', r.status === 400, `status=${r.status}`);
  r = await K72.C.post('/api/shop/plane', {});
  check('[72] Beli pesawat 2000 emas', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await K72.C.post('/api/shop/fuel', { kind: 'avtur', qty: 5 });
  check('[72] Beli 5 Avtur = Rp116.575', r.status === 200 && Math.abs(r.data.cost * 18300 - 116575) < 0.01, `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * 18300)})`);
  r = await K72.C.post('/api/regions/travel', { region_id: other72.id, mode: 'pesawat' });
  check('[72] Travel PESAWAT lintas pulau tanpa tiket', r.status === 200 && r.data.mode === 'pesawat', `status=${r.status} ${r.data.error || ''}`);
  check('[72] Travel pesawat: Avtur = 1 unit/5 menit', r.data.fuelUsed?.name === 'Avtur' && r.data.fuelUsed?.qty === Math.max(1, Math.ceil(r.data.travelMinutes / 5)), `fuelUsed=${JSON.stringify(r.data.fuelUsed)}`);
  db72.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, K72.id);
  await K72.C.get('/api/me');
  r = await K72.C.get('/api/me');
  check('[72] /api/me: vehicles car+plane + jailedUntil null',
    r.data.vehicles?.car === true && r.data.vehicles?.plane === true && (r.data.jailedUntil === null || r.data.jailedUntil === undefined),
    `vehicles=${JSON.stringify(r.data.vehicles)} jailedUntil=${r.data.jailedUntil}`);
  db72.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(P72.id);
  r = await P72.C.post('/api/shop/car', {});
  check('[72] P72 beli mobil (emas pas 500)', r.status === 200 && r.data.ok);
  r = await P72.C.post('/api/regions/travel', { region_id: same72.id, mode: 'mobil' });
  check('[72] Punya mobil tapi Bensin 0: travel mobil DITOLAK', r.status === 400, `status=${r.status}`);
  r = await V72.C.post('/api/regions/travel', { region_id: same72.id, mode: 'mobil' });
  check('[72] Tanpa mobil: travel mobil DITOLAK', r.status === 400, `status=${r.status}`);
  // (h) Statis: panduan + i18n + route.
  const guide72 = fs.readFileSync(path.join(ROOT, 'public/js/guide-data.js'), 'utf8');
  const guideIds72 = guide72.match(/id: '[a-z]+-\d+'/g) || [];
  check('[72] Panduan: 10 entri hukum-* (total 262)', guideIds72.filter((x) => x.includes("'hukum-")).length === 10 && guideIds72.length === 262, `total=${guideIds72.length}`);
  const i18n72 = fs.readFileSync(path.join(ROOT, 'public/js/i18n.js'), 'utf8');
  check("[72] i18n: 'nav.law' + 'law.title' ada di id + en",
    (i18n72.match(/'nav\.law'/g) || []).length >= 2 && (i18n72.match(/'law\.title'/g) || []).length >= 2);
  const app72 = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('[72] app.js: ROUTES.law + tombol travel kendaraan ada', app72.includes('ROUTES.law = async') && app72.includes('data-travel-mode'));
  db72.close();

  console.log('\n[73] v7.0.4 — Hapus perusahaan (saran LIO): pemilik hapus, karyawan dilepas, stok kembali');
  const db73 = new DatabaseSync(DB_PATH);
  const mk73 = async (suffix, ip) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `w73_${suffix}@test.local`, password: 'rahasia123', username: `w73_${suffix}` });
    check(`[73] Daftar w73_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await C.get('/api/me')).data.citizen.id;
    db73.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(id);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db73.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db73.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(id, cid);
    }
    return { C, id };
  };
  const O73 = await mk73('pemilik', '127.0.0.80');
  const W73 = await mk73('kerja', '127.0.0.81');
  // Samakan wilayah supaya karyawan bisa melamar.
  const oRegion73 = db73.prepare('SELECT region_id FROM citizens WHERE id = ?').get(O73.id).region_id;
  db73.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(oRegion73, W73.id);
  const besi73 = db73.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
  r = await O73.C.post('/api/companies', { type: 'factory', name: 'Pabrik 73', resource: 'Bahan Bangunan' });
  check('[73] Pemilik mendirikan Pabrik 73', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
  const co73 = r.data.companyId;
  r = await O73.C.post(`/api/companies/${co73}/stock`, { commodity: 'Besi Mentah', tier: 1, qty: 10 });
  check('[73] Isi stok 10× Besi Mentah T1', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await O73.C.post(`/api/companies/${co73}/job`, { title: 'Operator', salary: 10 });
  check('[73] Buka lowongan Operator', r.status === 200 && !!r.data.jobId, `status=${r.status}`);
  const job73 = r.data.jobId;
  r = await W73.C.post('/api/jobs/apply', { job_id: job73 });
  check('[73] Karyawan melamar DITERIMA', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // Guard: bukan pemilik + tidak ada.
  r = await W73.C.post(`/api/companies/${co73}/delete`, {});
  check('[73] Bukan pemilik hapus -> 403', r.status === 403, `status=${r.status}`);
  r = await O73.C.post('/api/companies/999999/delete', {});
  check('[73] Perusahaan tidak ada -> 404', r.status === 404, `status=${r.status}`);
  check('[73] Perusahaan tetap ada setelah 403/404', !!db73.prepare('SELECT id FROM companies WHERE id = ?').get(co73));
  // Hapus oleh pemilik.
  r = await O73.C.post(`/api/companies/${co73}/delete`, {});
  check('[73] Pemilik hapus -> 200 + 1 karyawan dilepas', r.status === 200 && r.data.ok && r.data.employees === 1, `status=${r.status} employees=${r.data.employees}`);
  check('[73] Respons: stok kembali 10× Besi Mentah T1', Array.isArray(r.data.returnedStock) && r.data.returnedStock.some((s) => s.commodity === 'Besi Mentah' && s.qty === 10 && s.tier === 1));
  check('[73] DB: perusahaan + lowongan + stok hilang', !db73.prepare('SELECT id FROM companies WHERE id = ?').get(co73) && !db73.prepare('SELECT id FROM jobs WHERE company_id = ?').get(co73) && !db73.prepare('SELECT id FROM company_stock WHERE company_id = ?').get(co73));
  check('[73] DB: job_id karyawan NULL', db73.prepare('SELECT job_id FROM citizens WHERE id = ?').get(W73.id).job_id === null);
  check('[73] DB: karyawan dapat notifikasi SISTEM penutupan', !!db73.prepare("SELECT id FROM notifications WHERE citizen_id = ? AND title LIKE '%ditutup%'").get(W73.id));
  check('[73] DB: stok kembali ke inventaris pemilik (80 -> 90)', db73.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(O73.id, besi73)?.qty === 90);
  r = await O73.C.get('/api/companies');
  check('[73] GET /api/companies: Pabrik 73 hilang', !(r.data.companies || []).some((c) => c.id === co73));
  // Statis: panduan + klien.
  const guide73 = fs.readFileSync(path.join(ROOT, 'public/js/guide-data.js'), 'utf8');
  const guideIds73 = guide73.match(/id: '[a-z]+-\d+'/g) || [];
  check("[73] Panduan: entri perusahaan-15 ada (total 262)", guide73.includes("id: 'perusahaan-15'") && guideIds73.length === 262, `total=${guideIds73.length}`);
  const app73 = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('[73] app.js: data-delco + endpoint delete ada', app73.includes('data-delco') && app73.includes('/api/companies/${id}/delete'));
  console.log('\n[74] v7.0.6 — Menu Freelance Brand Ambassador: apply + approve/reject + penjaga diri-sendiri');
  const db74 = new DatabaseSync(DB_PATH);
  const mk74 = async (suffix, ip) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `w74_${suffix}@test.local`, password: 'rahasia123', username: `w74_${suffix}` });
    check(`[74] Daftar w74_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await C.get('/api/me')).data.citizen.id;
    return { C, id };
  };
  const A74 = await mk74('pelamar', '127.0.0.84');
  const B74 = await mk74('pelamar2', '127.0.0.85');
  // (a) GET /api/freelance awal + validasi apply.
  r = await A74.C.get('/api/freelance');
  check('[74] GET /api/freelance: bukan ambassador + belum ada pengajuan', r.status === 200 && r.data.isAmbassador === false && r.data.myApplication === null, `status=${r.status}`);
  r = await A74.C.post('/api/freelance/apply', { reason: 'pendek' });
  check('[74] Apply alasan <10 karakter DITOLAK (400)', r.status === 400, `status=${r.status}`);
  r = await A74.C.post('/api/freelance/apply', { reason: 'Aku aktif di Threads dan sering main Parlementer, mau bantu sebarkan gamenya ke teman-temanku.', social: 'Threads @w74_pelamar' });
  check('[74] Apply valid → pending', r.status === 200 && r.data.ok && r.data.status === 'pending', `status=${r.status} ${r.data.error || ''}`);
  const appA74 = db74.prepare("SELECT * FROM ambassador_applications WHERE user_id = (SELECT user_id FROM citizens WHERE id = ?)").get(A74.id);
  check('[74] Pengajuan A tersimpan di DB (pending)', !!appA74 && appA74.status === 'pending');
  r = await A74.C.post('/api/freelance/apply', { reason: 'Apply kedua saat pending, alasannya cukup panjang.' });
  check('[74] Apply kedua saat pending DITOLAK (400)', r.status === 400, `status=${r.status}`);
  // (b) Gate admin + approve A.
  r = await B74.C.get('/api/admin/freelance-applications');
  check('[74] Non-admin GET antrean → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.get('/api/admin/freelance-applications?status=pending');
  check('[74] Admin GET antrean pending: 1 pengajuan (A)', r.status === 200 && (r.data.applications || []).length === 1 && r.data.applications[0].username === 'w74_pelamar', `n=${(r.data.applications || []).length}`);
  r = await ADM.post(`/api/admin/freelance-applications/${appA74.id}/approve`, {});
  check('[74] Admin approve A → 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[74] DB: A is_brand_ambassador = 1 + share_code terisi',
    db74.prepare('SELECT is_brand_ambassador FROM users WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').get(A74.id).is_brand_ambassador === 1
    && !!db74.prepare('SELECT share_code FROM citizens WHERE id = ?').get(A74.id).share_code);
  check('[74] Notifikasi approve terkirim ke A',
    db74.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title = 'Kamu jadi Brand Ambassador!'").get(A74.id).n === 1);
  r = await A74.C.get('/api/freelance');
  check('[74] GET /api/freelance A: ambassador + link /s/ + Rp10/klik',
    r.data.isAmbassador === true && String(r.data.share?.url || '').startsWith('/s/') && r.data.stats?.perClickRp === 10);
  r = await A74.C.post('/api/freelance/apply', { reason: 'Sudah ambassador tapi apply lagi, alasannya cukup panjang.' });
  check('[74] Ambassador apply lagi DITOLAK (400)', r.status === 400, `status=${r.status}`);
  // (c) Reject B + apply lagi.
  r = await B74.C.post('/api/freelance/apply', { reason: 'Aku punya banyak teman gamer dan sering bikin konten game di TikTok, mau jadi ambassador.' });
  check('[74] Apply B valid → pending', r.status === 200 && r.data.ok, `status=${r.status}`);
  const appB74 = db74.prepare("SELECT * FROM ambassador_applications WHERE user_id = (SELECT user_id FROM citizens WHERE id = ?) AND status = 'pending'").get(B74.id);
  r = await ADM.post(`/api/admin/freelance-applications/${appB74.id}/reject`, { note: 'Coba lagi nanti ya.' });
  check('[74] Admin reject B → 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[74] DB: B rejected + catatan tersimpan',
    db74.prepare("SELECT status FROM ambassador_applications WHERE id = ?").get(appB74.id).status === 'rejected'
    && db74.prepare("SELECT admin_note FROM ambassador_applications WHERE id = ?").get(appB74.id).admin_note === 'Coba lagi nanti ya.');
  r = await B74.C.post('/api/freelance/apply', { reason: 'Aku sudah lebih aktif sebulan terakhir dan punya lebih banyak teman yang main.' });
  check('[74] B yang ditolak BOLEH apply lagi', r.status === 200 && r.data.ok, `status=${r.status}`);
  // (d) Penjaga diri-sendiri: pengajuan atas nama admin (disisipkan di DB).
  const admMe74 = (await ADM.get('/api/me')).data;
  const self74 = db74.prepare("INSERT INTO ambassador_applications (user_id, citizen_id, reason, status, created_at) VALUES (?,?,?,?,?) RETURNING id")
    .get(admMe74.user.id, admMe74.citizen.id, 'Pengajuan palsu atas nama admin.', 'pending', Date.now());
  r = await ADM.post(`/api/admin/freelance-applications/${self74.id}/approve`, {});
  check('[74] Admin approve pengajuan diri sendiri DITOLAK (400)', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/freelance-applications/${self74.id}/reject`, {});
  check('[74] Admin reject pengajuan diri sendiri DITOLAK (400)', r.status === 400, `status=${r.status}`);
  db74.prepare('DELETE FROM ambassador_applications WHERE id = ?').run(self74.id);
  // (e) Statis: panduan + i18n + route.
  const guide74 = fs.readFileSync(path.join(ROOT, 'public/js/guide-data.js'), 'utf8');
  const guideIds74 = guide74.match(/id: '[a-z]+-\d+'/g) || [];
  check("[74] Panduan: entri sosial-16 'Freelance' ada (total 262)", guide74.includes("id: 'sosial-16'") && guideIds74.length === 262, `total=${guideIds74.length}`);
  const i18n74 = fs.readFileSync(path.join(ROOT, 'public/js/i18n.js'), 'utf8');
  check("[74] i18n: 'nav.freelance' ada di id + en", (i18n74.match(/'nav\.freelance'/g) || []).length >= 2);
  const app74 = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('[74] app.js: ROUTES.freelance + NAV freelance + template admin ada',
    app74.includes('ROUTES.freelance = async') && app74.includes("['freelance', 'nav.freelance', 'coins']") && app74.includes('FREELANCE_ADMIN_TEMPLATE'));
  db74.close();

  db73.close();

  console.log('\n[75] v7.0.8 — Misi harian wajib chat: Global 5× + Indonesia 5× per hari WIB');
  const MC = new Client();
  // IP sendiri (pola seksi lain): daftar di akhir suite dari IP default
  // bisa menabrak batas in-memory 30/menit/IP → 429.
  MC.extraHeaders = { 'X-Forwarded-For': '127.0.0.98' };
  // Penjaga: selisihkan users.id dari citizens.id (dummy tanpa warga)
  // supaya seksi ini membuktikan progres dibaca lewat user_id, bukan id warga.
  const db75g = new DatabaseSync(DB_PATH);
  db75g.prepare(`INSERT INTO users (email, username, pass_hash, created_at) VALUES ('dummy-guard75@test.local', 'dummy_guard75', 'x', 0)`).run();
  db75g.close();
  r = await MC.post('/api/auth/register', { email: 'misichat@test.local', password: 'rahasia123', username: 'misi_chat' });
  check('daftar warga misi-chat berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const mcMe = (await MC.get('/api/me')).data.citizen;
  // v7.0.1 (Dirjen Pajak): hadiah misi kena pajak penghasilan negara —
  // pindahkan MC ke wilayah tanpa negara supaya klaim bersih +10 emas
  // (di Jakarta, negara tarif 5% → neto 9.5, bukan 10).
  const db75r = new DatabaseSync(DB_PATH);
  const freeRegion75 = db75r.prepare('SELECT id FROM regions WHERE country_id IS NULL LIMIT 1').get();
  if (!freeRegion75) throw new Error('[75] tidak ada wilayah tanpa negara untuk MC');
  db75r.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(freeRegion75.id, freeRegion75.id, mcMe.id);
  db75r.close();
  const mcUserId = new DatabaseSync(DB_PATH).prepare('SELECT user_id FROM citizens WHERE id = ?').get(mcMe.id).user_id;
  const wibToday75 = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const wibYesterday75 = new Date(Date.now() - 86400000 + 7 * 3600_000).toISOString().slice(0, 10);
  const mcMissions = async () => (await MC.get('/api/missions')).data.missions || [];
  const mcProg = async (k) => (await mcMissions()).find((x) => x.key === k)?.progress;
  r = await MC.get('/api/missions');
  check('misi chat wajib tampil tiap hari (Global + Indonesia, 0/5, belum diklaim)',
    (r.data.missions || []).some((x) => x.key === 'chat_global' && x.progress === 0 && x.claimed === false) &&
    (r.data.missions || []).some((x) => x.key === 'chat_indonesia' && x.progress === 0 && x.claimed === false),
    JSON.stringify((r.data.missions || []).filter((x) => x.key.startsWith('chat_'))));
  r = await MC.post('/api/chat/global', { content: 'halo dunia parlementer' });
  check('kirim 1 pesan Global (3 kata) berhasil', r.status === 200, `status=${r.status}`);
  await sleep(6000); // jeda kirim 5 dtk
  r = await MC.post('/api/chat/indonesia', { content: 'selamat pagi semua warga' });
  check('kirim 1 pesan Indonesia (3 kata) berhasil', r.status === 200, `status=${r.status}`);
  check('progres per room terpisah: Global 1/5, Indonesia 1/5',
    (await mcProg('chat_global')) === 1 && (await mcProg('chat_indonesia')) === 1,
    `global=${await mcProg('chat_global')} indonesia=${await mcProg('chat_indonesia')}`);
  await sleep(6000);
  r = await MC.post('/api/chat/global', { content: 'dua kata' });
  check('pesan 2 kata terkirim tapi tidak dihitung (minimal 3 kata)',
    r.status === 200 && (await mcProg('chat_global')) === 1, `status=${r.status}`);
  await MC.post('/api/chat/global', { content: 'pesan cepat pertama sekali' });
  await MC.post('/api/chat/global', { content: 'pesan cepat kedua sekali' });
  check('pesan cepat beruntun tidak menambah progres (jeda 30 dtk)',
    (await mcProg('chat_global')) === 1, `global=${await mcProg('chat_global')}`);
  // Duplikat persis: tunggu jeda hitung 30 dtk lewat, kirim teks yang sama
  // persis di room yang sama → tetap tidak dihitung.
  await sleep(31000);
  r = await MC.post('/api/chat/global', { content: 'halo dunia parlementer' });
  check('duplikat persis dalam 1 jam tidak dihitung (walau jeda 30 dtk lewat)',
    r.status === 200 && (await mcProg('chat_global')) === 1, `status=${r.status} global=${await mcProg('chat_global')}`);
  // Seed 5/5 lewat DB, lalu klaim.
  const db75 = new DatabaseSync(DB_PATH);
  const now75 = Date.now();
  for (const room of ['global', 'indonesia']) {
    db75.prepare(`INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT (user_id, room, day_start) DO UPDATE SET count = 5, last_counted_at = ?`)
      .run(mcUserId, room, wibToday75, 5, now75, now75, now75);
  }
  db75.close();
  check('progres 5/5 setelah seed (Global + Indonesia)',
    (await mcProg('chat_global')) === 5 && (await mcProg('chat_indonesia')) === 5,
    `global=${await mcProg('chat_global')} indonesia=${await mcProg('chat_indonesia')}`);
  const gold75a = (await MC.get('/api/me')).data.citizen.gold;
  r = await MC.post('/api/missions/claim', { key: 'chat_global' });
  check("klaim misi 'chat_global' → +10 emas", r.status === 200 && r.data.reward === 10, `status=${r.status} reward=${r.data.reward}`);
  r = await MC.post('/api/missions/claim', { key: 'chat_global' });
  check("klaim misi 'chat_global' kedua ditolak 400", r.status === 400, `status=${r.status}`);
  r = await MC.post('/api/missions/claim', { key: 'chat_indonesia' });
  check("klaim misi 'chat_indonesia' → +10 emas", r.status === 200 && r.data.reward === 10, `status=${r.status} reward=${r.data.reward}`);
  r = await MC.post('/api/missions/claim', { key: 'chat_indonesia' });
  check("klaim misi 'chat_indonesia' kedua ditolak 400", r.status === 400, `status=${r.status}`);
  const gold75b = (await MC.get('/api/me')).data.citizen.gold;
  check('saldo emas naik 20 setelah 2 klaim misi chat', gold75b === gold75a + 20, `sebelum=${gold75a} sesudah=${gold75b}`);
  // Batas hari WIB: warga baru dengan baris kemarin saja → progres 0.
  const MC2 = new Client();
  MC2.extraHeaders = { 'X-Forwarded-For': '127.0.0.97' };
  r = await MC2.post('/api/auth/register', { email: 'misichat2@test.local', password: 'rahasia123', username: 'misi_chat2' });
  check('daftar warga misi-chat kedua berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const mc2Me = (await MC2.get('/api/me')).data.citizen;
  const mc2UserId = new DatabaseSync(DB_PATH).prepare('SELECT user_id FROM citizens WHERE id = ?').get(mc2Me.id).user_id;
  const db75b = new DatabaseSync(DB_PATH);
  db75b.prepare('INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?,?)')
    .run(mc2UserId, 'global', wibYesterday75, 5, now75, now75);
  db75b.close();
  const mc2Prog = ((await MC2.get('/api/missions')).data.missions || []).find((x) => x.key === 'chat_global')?.progress;
  check('baris kemarin tidak dihitung: progres Global warga baru hari ini 0', mc2Prog === 0, `progress=${mc2Prog}`);
  // Klaim sebelum target tercapai ditolak.
  r = await MC2.post('/api/missions/claim', { key: 'chat_global' });
  check("klaim misi 'chat_global' sebelum 5/5 ditolak 400", r.status === 400, `status=${r.status}`);

  // --- Denda misi chat wajib (sanksi 20 emas/hari, perintah bos 20:14 WIB).
  // MC: kemarin 0/0 (tidak selesai) + terdaftar sebelum kemarin dimulai
  //   → kena denda 20. MC2: kemarin Global 5 (sudah di-seed) + seed
  //   Indonesia 5 → selesai → tidak didenda. MC3: skor kredit 10 →
  //   exempt (tidak bisa chat). MC4: saldo 5 → floor 0 (potong 5).
  //   MC5: daftar hari ini → tidak dihitung untuk kemarin.
  const dayBefore75 = new Date(Date.now() - 2 * 86400000 + 7 * 3600_000).toISOString().slice(0, 10);
  const yStart75 = Date.parse(`${wibYesterday75}T00:00:00+07:00`);
  const db75f = new DatabaseSync(DB_PATH);
  db75f.prepare('INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?,?)')
    .run(mc2UserId, 'indonesia', wibYesterday75, 5, now75, now75);
  db75f.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(yStart75 - 3600000, mcUserId);
  db75f.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(yStart75 - 3600000, mc2UserId);
  const MC3 = new Client();
  MC3.extraHeaders = { 'X-Forwarded-For': '127.0.0.96' };
  r = await MC3.post('/api/auth/register', { email: 'misichat3@test.local', password: 'rahasia123', username: 'misi_chat3' });
  check('daftar warga misi-chat ketiga berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const mc3Me = (await MC3.get('/api/me')).data.citizen;
  const mc3UserId = new DatabaseSync(DB_PATH).prepare('SELECT user_id FROM citizens WHERE id = ?').get(mc3Me.id).user_id;
  db75f.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(yStart75 - 3600000, mc3UserId);
  db75f.prepare('UPDATE citizens SET credit_score = 10 WHERE id = ?').run(mc3Me.id);
  const MC4 = new Client();
  MC4.extraHeaders = { 'X-Forwarded-For': '127.0.0.95' };
  r = await MC4.post('/api/auth/register', { email: 'misichat4@test.local', password: 'rahasia123', username: 'misi_chat4' });
  check('daftar warga misi-chat keempat berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const mc4Me = (await MC4.get('/api/me')).data.citizen;
  const mc4UserId = new DatabaseSync(DB_PATH).prepare('SELECT user_id FROM citizens WHERE id = ?').get(mc4Me.id).user_id;
  db75f.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(yStart75 - 3600000, mc4UserId);
  db75f.prepare('UPDATE citizens SET gold = 5 WHERE id = ?').run(mc4Me.id);
  const MC5 = new Client();
  MC5.extraHeaders = { 'X-Forwarded-For': '127.0.0.94' };
  r = await MC5.post('/api/auth/register', { email: 'misichat5@test.local', password: 'rahasia123', username: 'misi_chat5' });
  check('daftar warga misi-chat kelima berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const mc5Me = (await MC5.get('/api/me')).data.citizen;
  const mc5UserId = new DatabaseSync(DB_PATH).prepare('SELECT user_id FROM citizens WHERE id = ?').get(mc5Me.id).user_id;
  db75f.close();
  const gold75 = {};
  for (const [k, c] of [['mc', MC], ['mc2', MC2], ['mc3', MC3], ['mc4', MC4], ['mc5', MC5]]) {
    gold75[k] = (await c.get('/api/me')).data.citizen.gold;
  }
  // Picu tick: mundurkan last_tick_date + watermark denda, lalu panggil
  // /api/me (maybeTick async) — polling hari dunia, maks ~30 dtk.
  const triggerTick75 = async () => {
    const dbT = new DatabaseSync(DB_PATH);
    const dayBefore = dbT.prepare('SELECT day FROM world WHERE id = 1').get().day;
    dbT.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
    dbT.prepare("INSERT INTO db_meta (key, value) VALUES ('chat_fine_settled_through', ?) ON CONFLICT(key) DO UPDATE SET value = ?").run(dayBefore75, dayBefore75);
    dbT.close();
    await MC.get('/api/me');
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      const dbP = new DatabaseSync(DB_PATH);
      const d = dbP.prepare('SELECT day FROM world WHERE id = 1').get().day;
      dbP.close();
      if (d !== dayBefore) return true;
    }
    return false;
  };
  check('tick berjalan (hari dunia maju)', await triggerTick75());
  const db75g2 = new DatabaseSync(DB_PATH);
  const fineOf = (uid) => db75g2.prepare('SELECT * FROM chat_mission_fines WHERE user_id = ? AND day_start = ?').get(uid, wibYesterday75);
  check('MC tidak selesai kemarin → denda 20 (baris denda amount 20)',
    fineOf(mcUserId)?.amount === 20, JSON.stringify(fineOf(mcUserId)));
  check('MC2 selesai kemarin → tidak ada baris denda', !fineOf(mc2UserId), JSON.stringify(fineOf(mc2UserId)));
  check('MC3 skor kredit 10 → exempt, tidak ada baris denda', !fineOf(mc3UserId), JSON.stringify(fineOf(mc3UserId)));
  check('MC4 saldo 5 → floor 0 (baris denda amount 5)', fineOf(mc4UserId)?.amount === 5, JSON.stringify(fineOf(mc4UserId)));
  check('MC5 daftar hari ini → tidak dihitung kemarin, tidak ada baris denda', !fineOf(mc5UserId), JSON.stringify(fineOf(mc5UserId)));
  const gold75b2 = {};
  for (const [k, c] of [['mc', MC], ['mc2', MC2], ['mc3', MC3], ['mc4', MC4], ['mc5', MC5]]) {
    gold75b2[k] = (await c.get('/api/me')).data.citizen.gold;
  }
  check('saldo: MC -20, MC2/MC3/MC5 tetap, MC4 → 0',
    gold75b2.mc === gold75.mc - 20 && gold75b2.mc2 === gold75.mc2 && gold75b2.mc3 === gold75.mc3 &&
    gold75b2.mc5 === gold75.mc5 && gold75b2.mc4 === 0,
    JSON.stringify({ sebelum: gold75, sesudah: gold75b2 }));
  const notif75 = db75g2.prepare("SELECT * FROM notifications WHERE citizen_id = ? AND category = 'EKONOMI' AND title LIKE '%Denda%'").get(mcMe.id);
  check('MC dapat notifikasi denda (EKONOMI, sebut denda 20 emas)',
    !!notif75 && notif75.content.includes('denda 20 emas'), notif75?.content || 'tidak ada');
  db75g2.close();
  // Idempotensi: tick diulang (watermark dimundurkan lagi supaya tick
  // memproses ulang hari kemarin — UNIQUE chat_mission_fines jadi
  // pengaman lapis kedua) → tidak ada denda kedua.
  check('tick kedua berjalan (hari dunia maju lagi)', await triggerTick75());
  const db75h = new DatabaseSync(DB_PATH);
  const finesAgain = db75h.prepare('SELECT COUNT(*) AS n FROM chat_mission_fines WHERE day_start = ?').get(wibYesterday75).n;
  const gold75c = (await MC.get('/api/me')).data.citizen.gold;
  const gold75c4 = (await MC4.get('/api/me')).data.citizen.gold;
  check('tidak ada denda ganda: tetap 2 baris denda untuk kemarin, saldo MC/MC4 tetap',
    finesAgain === 2 && gold75c === gold75b2.mc && gold75c4 === 0,
    `baris=${finesAgain} mc=${gold75c} mc4=${gold75c4}`);
  db75h.close();

  // [76] Overlay Kronik di dashboard (v7.0.10): kondisi tampil dihitung dari
  // GET /api/chronicle — overlay muncul bila ada babak yang belum selesai
  // (done < total) ATAU sudah selesai tapi hadiahnya belum diklaim; TIDAK
  // muncul bila semua babak selesai + diklaim. Render + tutup-per-sesi +
  // LEWATI dibuktikan suite DOM test/kronik-overlay-dom.js (port 3513).
  console.log('\n[76] Overlay Kronik di dashboard (v7.0.10): kondisi tampil dari /api/chronicle');
  {
    const KO = new Client();
    // Registrasi dibatasi 20/IP/24 jam; e2e sudah memakai tepat 20 dari
    // 127.0.0.1 — pemain [76] memakai IP berbeda lewat X-Forwarded-For
    // (pola yang sama seperti [23b]/[28]/[5b]).
    KO.extraHeaders = { 'X-Forwarded-For': '127.0.0.70' };
    r = await KO.post('/api/auth/register', { email: 'kro76@test.local', password: 'rahasia123', username: 'warga_kro76' });
    check('[76] Daftar warga_kro76 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meKo = (await KO.get('/api/me')).data;
    const koId = meKo.citizen.id;
    // (a) Pemain baru: Babak 1 belum selesai -> kondisi overlay BENAR.
    r = await KO.get('/api/chronicle');
    const koCh1 = (r.data.chapters || []).find((c) => c.chapter === 1);
    const koPendingFresh = (r.data.chapters || []).some((c) => c.done < c.total || !c.claimed);
    check('[76] Pemain baru: Babak 1 0/8 belum diklaim -> overlay tampil', koCh1?.done === 0 && koCh1?.total === 8 && koCh1?.claimed === false && koPendingFresh, JSON.stringify(koCh1));
    // (b) Babak 1 selesai tapi BELUM diklaim -> kondisi overlay TETAP benar.
    const KO_KEYS_1 = ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country'];
    for (const k of KO_KEYS_1) dbS6.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(koId, k, Date.now());
    r = await KO.get('/api/chronicle');
    const koCh1b = (r.data.chapters || []).find((c) => c.chapter === 1);
    check('[76] Babak 1 selesai 8/8 tapi belum diklaim -> overlay tetap tampil', koCh1b?.done === 8 && koCh1b?.total === 8 && koCh1b?.claimed === false, JSON.stringify(koCh1b));
    // (c) Semua babak selesai + diklaim -> kondisi overlay SALAH.
    const KO_KEYS_ALL = ['explore', 'buy', 'sell', 'chat5', 'company', 'fx', 'level5', 'party', 'law', 'vote', 'attack', 'article'];
    for (const k of KO_KEYS_ALL) dbS6.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(koId, k, Date.now());
    let claimOk = true;
    for (let ch = 1; ch <= 5; ch++) {
      const rc = await KO.post('/api/chronicle/claim', { chapter: ch });
      if (!(rc.status === 200 && rc.data.ok)) claimOk = false;
    }
    check('[76] Klaim 5 babak via API (semua tugas selesai)', claimOk);
    r = await KO.get('/api/chronicle');
    const koPendingDone = (r.data.chapters || []).some((c) => c.done < c.total || !c.claimed);
    check('[76] Semua babak done penuh + diklaim -> overlay tidak tampil', !koPendingDone && (r.data.chapters || []).length === 5,
      JSON.stringify((r.data.chapters || []).map((c) => `${c.chapter}:${c.done}/${c.total}${c.claimed ? '✓' : ''}`)));
    // (d) Kode klien: slot + fungsi overlay + tutup-per-sesi + CSS ada.
    const appKoText = await (await fetch(BASE + '/js/app.js')).text();
    check('[76] app.js: slot #kronik-overlay-slot + maybeShowChronicleOverlay + data-kronik-dismiss + Set sesi',
      appKoText.includes('id="kronik-overlay-slot"') && appKoText.includes('function maybeShowChronicleOverlay') && appKoText.includes('data-kronik-dismiss') && appKoText.includes('dismissedChronicleOverlays'),
      'slot/fungsi/dismiss ada');
    check('[76] app.js: overlay TIDAK membaca parlementer_kronik_hide (LEWATI tidak mematikan overlay)',
      !appKoText.split('maybeShowChronicleOverlay')[1].split('ROUTES.dashboard')[0].includes('parlementer_kronik_hide'),
      'overlay independen dari flag LEWATI');
    check('[76] app.js: CTA overlay "Selesaikan Kronikmu" memulai panduan (data-kronik-guide, v7.0.15)', appKoText.includes('data-kronik-guide') && appKoText.includes("t('dash.kronikGuide.cta')"), 'CTA panduan ada');
    const cssKoText = await (await fetch(BASE + '/css/style.css')).text();
    check('[76] CSS .kronik-overlay ada', cssKoText.includes('.kronik-overlay'), '.kronik-overlay ada');
    const guideKoText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check("[76] Panduan harian-14 'Overlay Kronik: wajib diselesaikan' ada (total 262 entri)",
      guideKoText.includes("id: 'harian-14'") && (guideKoText.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
      `count=${(guideKoText.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  }

  // [77] Komisi per klik per-ambassador (v7.0.11, skema 53): tarif default
  // Rp10, admin ubah tarif per-ambassador (0–10000) — klik valid memakai
  // tarif yang sedang berlaku; ambassador lain tidak terpengaruh.
  console.log('\n[77] Komisi per klik per-ambassador');
  async function shareClick77(code, ip, ua) {
    const res = await fetch(BASE + '/s/' + code, {
      method: 'GET', redirect: 'manual',
      headers: { 'X-Forwarded-For': ip, 'User-Agent': ua || 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36' },
    });
    return res.status;
  }
  const A77 = new Client(); A77.extraHeaders = { 'X-Forwarded-For': '203.0.113.71' };
  const B77 = new Client(); B77.extraHeaders = { 'X-Forwarded-For': '203.0.113.72' };
  const M77 = new Client(); M77.extraHeaders = { 'X-Forwarded-For': '203.0.113.73' };
  r = await A77.post('/api/auth/register', { email: 'amb77a@test.local', password: 'rahasia123', username: 'warga_amb77a' });
  check('Daftar ambassador A77 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await B77.post('/api/auth/register', { email: 'amb77b@test.local', password: 'rahasia123', username: 'warga_amb77b' });
  check('Daftar ambassador B77 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await M77.post('/api/auth/register', { email: 'warga77@test.local', password: 'rahasia123', username: 'warga_biasa77' });
  check('Daftar warga biasa M77 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meA77 = (await A77.get('/api/me')).data;
  const meB77 = (await B77.get('/api/me')).data;
  const meM77 = (await M77.get('/api/me')).data;
  r = await ADM.post('/api/admin/roles', { user_id: meA77.user.id, role: 'ambassador', grant: true });
  check('Admin jadikan A77 ambassador', r.status === 200 && r.data.granted === true, `status=${r.status}`);
  r = await ADM.post('/api/admin/roles', { user_id: meB77.user.id, role: 'ambassador', grant: true });
  check('Admin jadikan B77 ambassador', r.status === 200 && r.data.granted === true, `status=${r.status}`);
  const ambRow77 = async (name) => ((await ADM.get('/api/admin/ambassadors')).data.ambassadors || []).find((a) => a.username === name);
  let rowA77 = await ambRow77('warga_amb77a');
  let rowB77 = await ambRow77('warga_amb77b');
  check('Default: tarif Rp10 + bukan kustom untuk A77 dan B77',
    !!rowA77 && !!rowB77 && rowA77.clickRp === 10 && rowA77.clickRpCustom === false && rowB77.clickRp === 10 && rowB77.clickRpCustom === false,
    `A=${rowA77?.clickRp}/${rowA77?.clickRpCustom} B=${rowB77?.clickRp}/${rowB77?.clickRpCustom}`);
  let shareA77 = (await A77.get('/api/share')).data;
  check('GET /api/share A77: perClickRp default 10', shareA77.ambassador?.perClickRp === 10, `perClickRp=${shareA77.ambassador?.perClickRp}`);
  r = await ADM.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: 25 });
  check('Admin ubah tarif A77 jadi 25 → 200', r.status === 200 && r.data.clickRp === 25, `status=${r.status} clickRp=${r.data.clickRp}`);
  shareA77 = (await A77.get('/api/share')).data;
  const shareB77 = (await B77.get('/api/share')).data;
  check('GET /api/share: A77 perClickRp 25, B77 tetap 10', shareA77.ambassador?.perClickRp === 25 && shareB77.ambassador?.perClickRp === 10, `A=${shareA77.ambassador?.perClickRp} B=${shareB77.ambassador?.perClickRp}`);
  let sc77 = await shareClick77(shareA77.shareCode || shareA77.code, '203.0.113.74');
  let rpA77 = (await A77.get('/api/share')).data.ambassador;
  check('Klik valid A77 (tarif 25): saldo Rp25', sc77 === 302 && rpA77.rp === 25 && rpA77.clicksValid === 1, `status=${sc77} rp=${rpA77.rp} valid=${rpA77.clicksValid}`);
  sc77 = await shareClick77(shareB77.shareCode || shareB77.code, '203.0.113.75');
  const rpB77 = (await B77.get('/api/share')).data.ambassador;
  check('Klik valid B77 (tarif 10): saldo Rp10', sc77 === 302 && rpB77.rp === 10 && rpB77.clicksValid === 1, `status=${sc77} rp=${rpB77.rp} valid=${rpB77.clicksValid}`);
  rowA77 = await ambRow77('warga_amb77a');
  rowB77 = await ambRow77('warga_amb77b');
  check('Agregat admin: A77 tarif 25 + didapat 25, B77 tarif 10 + didapat 10',
    !!rowA77 && !!rowB77 && rowA77.clickRp === 25 && rowA77.clickRpCustom === true && rowA77.rpEarned === 25 && rowB77.clickRp === 10 && rowB77.rpEarned === 10,
    `A=${rowA77?.clickRp}/${rowA77?.rpEarned} B=${rowB77?.clickRp}/${rowB77?.rpEarned}`);
  const ambMe77 = (await A77.get('/api/ambassador/me')).data;
  check('GET /api/ambassador/me A77: perClickRp 25 + rpEarned 25 (ikut tarif baru)',
    ambMe77.perClickRp === 25 && ambMe77.rpEarned === 25 && ambMe77.clicksValid === 1 && ambMe77.balanceRp === 25,
    `perClickRp=${ambMe77.perClickRp} earned=${ambMe77.rpEarned} valid=${ambMe77.clicksValid} saldo=${ambMe77.balanceRp}`);
  r = await ADM.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: -1 });
  check('Tarif negatif ditolak 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: 10001 });
  check('Tarif > 10000 ditolak 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: 12.5 });
  check('Tarif bukan integer ditolak 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: 'abc' });
  check('Tarif bukan angka ditolak 400', r.status === 400, `status=${r.status}`);
  r = await A77.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: 30 });
  check('Non-admin ubah tarif → 403', r.status === 403, `status=${r.status}`);
  r = await ADM.post(`/api/admin/ambassadors/${meM77.citizen.id}/click-rp`, { clickRp: 30 });
  check('Bukan ambassador diubah tarifnya → 400', r.status === 400, `status=${r.status}`);
  r = await ADM.post(`/api/admin/ambassadors/${rowA77.citizenId}/click-rp`, { clickRp: 0 });
  check('Admin ubah tarif A77 jadi 0 → 200', r.status === 200 && r.data.clickRp === 0, `status=${r.status} clickRp=${r.data.clickRp}`);
  sc77 = await shareClick77(shareA77.shareCode || shareA77.code, '203.0.113.76');
  rpA77 = (await A77.get('/api/share')).data.ambassador;
  check('Klik valid A77 (tarif 0): tercatat valid tapi saldo tetap Rp25', sc77 === 302 && rpA77.rp === 25 && rpA77.clicksValid === 2, `status=${sc77} rp=${rpA77.rp} valid=${rpA77.clicksValid}`);
  rowA77 = await ambRow77('warga_amb77a');
  check('Agregat admin: A77 tarif 0 + didapat ikut tarif saat ini (0)', !!rowA77 && rowA77.clickRp === 0 && rowA77.rpEarned === 0 && rowA77.balanceRp === 25,
    `clickRp=${rowA77?.clickRp} earned=${rowA77?.rpEarned} saldo=${rowA77?.balanceRp}`);
  const ambMe77b = (await A77.get('/api/ambassador/me')).data;
  check('GET /api/ambassador/me A77 (tarif 0): perClickRp 0 + rpEarned 0, saldo tetap 25',
    ambMe77b.perClickRp === 0 && ambMe77b.rpEarned === 0 && ambMe77b.balanceRp === 25 && ambMe77b.clicksValid === 2,
    `perClickRp=${ambMe77b.perClickRp} earned=${ambMe77b.rpEarned} saldo=${ambMe77b.balanceRp} valid=${ambMe77b.clicksValid}`);
  const db77 = new DatabaseSync(DB_PATH);
  const colA77 = db77.prepare('SELECT ambassador_click_rp FROM citizens WHERE id = ?').get(rowA77.citizenId);
  const colB77 = db77.prepare('SELECT ambassador_click_rp FROM citizens WHERE id = ?').get(rowB77.citizenId);
  check('DB: A77 tersimpan 0 (bukan NULL), B77 tetap NULL (tidak pernah diubah)',
    Number(colA77?.ambassador_click_rp) === 0 && colB77?.ambassador_click_rp === null,
    `A=${colA77?.ambassador_click_rp} B=${colB77?.ambassador_click_rp}`);
  db77.close();
  console.log('\n[78] v7.0.13 — XP 2× untuk level 1–9 (semua sumber), level 10+ normal');
  // (a) Klaim + latih di level 1: keduanya 2× (40 -> 80, 20 -> 40).
  const XB = new Client();
  XB.extraHeaders = { 'X-Forwarded-For': '127.0.0.90' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await XB.post('/api/auth/register', { email: 'xpboost@test.local', password: 'rahasia123', username: 'xp_boost' });
  check('[78] (a) Daftar xp_boost', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await XB.post('/api/claim');
  check('[78] (a) Klaim level 1: +80 XP (40 ×2)', r.status === 200 && r.data.reward.xp === 80, `xp=${r.data.reward?.xp}`);
  r = await XB.post('/api/train', { attr: 'str' });
  check('[78] (a) Latih level 1: 200', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meXB1 = (await XB.get('/api/me')).data?.citizen || {};
  check('[78] (a) Klaim 80 + latih 40 = 120 XP → Level 2, XP 20', meXB1.level === 2 && meXB1.xp === 20, `level=${meXB1.level} xp=${meXB1.xp}`);
  // (b) Shift penuh di level 2 (masih < 10): 2×, flag lowLevelXp true.
  const jobsXB = (await XB.get('/api/jobs')).data.jobs;
  const jobXB = jobsXB.find((x) => x.is_admin === 1 && x.region_id === meXB1.region_id);
  check('[78] (b) Ada lowongan ADMIN di wilayah XB', !!jobXB);
  r = await XB.post('/api/jobs/apply', { job_id: jobXB.id });
  check('[78] (b) XB melamar ADMIN', r.status === 200 && r.data.ok);
  const meXB2 = (await XB.get('/api/me')).data;
  const festXB = meXB2.worldEvent?.key === 'festival' ? 1.5 : 1;
  const wibHourXB = (new Date().getUTCHours() + 7) % 24;
  const dblXB = wibHourXB >= 16 && wibHourXB < 20; // jam ganda 16:00–20:00 WIB (isDoubleXpHour), bukan 00:00
  const expectXB = Math.round(20 * (dblXB ? 2 : 1) * festXB * 2);
  const db78 = new DatabaseSync(DB_PATH);
  db78.prepare('UPDATE citizens SET energy = 100 WHERE id = ?').run(meXB1.id);
  db78.close();
  r = await XB.post('/api/jobs/shift');
  check(`[78] (b) Shift penuh level 2: xpGained ${expectXB} (20 ×2 level 1–9)`, r.status === 200 && r.data.xpGained === expectXB && r.data.lowLevelXp === true, `xpGained=${r.data.xpGained} lowLevelXp=${r.data.lowLevelXp} doubleXp=${r.data.doubleXp} festivalXp=${r.data.festivalXp}`);
  check('[78] (b) Catatan shift menyebut pengali level 1–9', String(r.data.note || '').includes('Level 1–9'), String(r.data.note || '').slice(0, 160));
  // (c) Batas 9 -> 10: pemberian dievaluasi dari level SAAT diberikan (9),
  // jadi shift ini tetap 2× walau berakhir di level 10.
  const db78b = new DatabaseSync(DB_PATH);
  db78b.prepare('UPDATE citizens SET level = 9, xp = 899, energy = 100 WHERE id = ?').run(meXB1.id);
  db78b.close();
  const meXB3 = (await XB.get('/api/me')).data?.citizen || {};
  const expectXB9 = Math.round(20 * (dblXB ? 2 : 1) * festXB * 2);
  r = await XB.post('/api/jobs/shift');
  check('[78] (c) Shift di level 9: tetap 2× + naik ke Level 10', r.status === 200 && r.data.xpGained === expectXB9 && r.data.lowLevelXp === true, `xpGained=${r.data.xpGained} lowLevelXp=${r.data.lowLevelXp}`);
  const meXB4 = (await XB.get('/api/me')).data?.citizen || {};
  check('[78] (c) Level 9, XP 899 + shift → Level 10, XP = granted − 1', meXB4.level === 10 && meXB4.xp === expectXB9 - 1, `level=${meXB4.level} xp=${meXB4.xp} granted=${expectXB9}`);
  // (d) Level 10: boost HILANG — shift penuh kembali 20 XP, latih +20 XP.
  const db78c = new DatabaseSync(DB_PATH);
  db78c.prepare('UPDATE citizens SET energy = 100 WHERE id = ?').run(meXB1.id);
  db78c.close();
  const expectXB10 = Math.round(20 * (dblXB ? 2 : 1) * festXB);
  r = await XB.post('/api/jobs/shift');
  check(`[78] (d) Shift penuh level 10: xpGained ${expectXB10} (tanpa ×2)`, r.status === 200 && r.data.xpGained === expectXB10 && r.data.lowLevelXp === false, `xpGained=${r.data.xpGained} lowLevelXp=${r.data.lowLevelXp}`);
  check('[78] (d) Catatan shift TIDAK menyebut pengali level 1–9', !String(r.data.note || '').includes('Level 1–9'), String(r.data.note || '').slice(0, 160));
  const meXB5 = (await XB.get('/api/me')).data?.citizen || {};
  r = await XB.post('/api/train', { attr: 'edu' });
  check('[78] (d) Latih level 10: 200', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meXB6 = (await XB.get('/api/me')).data?.citizen || {};
  check('[78] (d) Latih level 10: XP +20 saja (tanpa ×2)', meXB6.xp === meXB5.xp + 20 && meXB6.level === 10, `sebelum=${meXB5.xp} sesudah=${meXB6.xp}`);

  console.log('\n[79] v7.0.14 — Leaderboard Chat harian: hitung anti-spam + hadiah 300/200/100 otomatis');
  const LBA = new Client();
  LBA.extraHeaders = { 'X-Forwarded-For': '203.0.113.61' };
  const LBB = new Client();
  LBB.extraHeaders = { 'X-Forwarded-For': '203.0.113.62' };
  r = await LBA.post('/api/auth/register', { email: 'chatlb_a@test.local', password: 'rahasia123', username: 'chatlb_a' });
  check('Daftar chatlb_a berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LBB.post('/api/auth/register', { email: 'chatlb_b@test.local', password: 'rahasia123', username: 'chatlb_b' });
  check('Daftar chatlb_b berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const LBG = new Client();
  LBG.extraHeaders = { 'X-Forwarded-For': '203.0.113.63' };
  r = await LBG.post('/api/auth/register', { email: 'chatlb_g@test.local', password: 'rahasia123', username: 'chatlb_g' });
  check('Daftar chatlb_g berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const lbDb = new DatabaseSync(DB_PATH);
  const lbMeA = (await LBA.get('/api/me')).data;
  const lbMeB = (await LBB.get('/api/me')).data;
  const lbMeG = (await LBG.get('/api/me')).data;
  const lbAUid = lbMeA.user.id;
  const lbBUid = lbMeB.user.id;
  const lbGUid = lbMeG.user.id;
  const lbACid = lbMeA.citizen.id;
  const lbBCid = lbMeB.citizen.id;
  const lbGCid = lbMeG.citizen.id;
  const wibDay = (ts = Date.now()) => new Date(ts + 7 * 3600_000).toISOString().slice(0, 10);
  const lbToday = wibDay();
  const lbCount = (uid) => lbDb.prepare('SELECT count FROM chat_day_counts WHERE user_id = ? AND day_start = ?').get(uid, lbToday)?.count || 0;
  const lbSend = (c, text) => c.post('/api/chat/global', { content: text });
  const lbClear = (cid) => lbDb.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run(cid);
  const lbRewind = (uid) => lbDb.prepare('UPDATE chat_day_counts SET last_counted_at = ? WHERE user_id = ? AND day_start = ?').run(Date.now() - 31000, uid, lbToday);
  // Pesan pertama terhitung (cek duplikat mengecualikan pesan yang baru
  // dimasukkan — tanpanya pesan pertama menemukan dirinya sendiri).
  r = await lbSend(LBA, 'halo dunia chat global');
  check('Kirim pesan pertama lolos (200)', r.status === 200, `status=${r.status}`);
  check('Pesan pertama terhitung (count A = 1)', lbCount(lbAUid) === 1, `count=${lbCount(lbAUid)}`);
  lbClear(lbACid);
  r = await lbSend(LBA, 'hi');
  check('Kirim "hi" lolos (200)', r.status === 200, `status=${r.status}`);
  check('Pesan < 5 karakter tidak dihitung (tetap 1)', lbCount(lbAUid) === 1, `count=${lbCount(lbAUid)}`);
  lbClear(lbACid);
  r = await lbSend(LBA, 'pesan kedua yang panjang');
  check('Kirim pesan kedua lolos (200)', r.status === 200, `status=${r.status}`);
  check('Pesan < 30 detik tidak dihitung (tetap 1)', lbCount(lbAUid) === 1, `count=${lbCount(lbAUid)}`);
  lbClear(lbACid);
  lbRewind(lbAUid);
  r = await lbSend(LBA, 'halo dunia chat global');
  check('Kirim duplikat lolos (200)', r.status === 200, `status=${r.status}`);
  check('Duplikat 1 jam tidak dihitung (tetap 1)', lbCount(lbAUid) === 1, `count=${lbCount(lbAUid)}`);
  lbClear(lbACid);
  r = await lbSend(LBA, 'pesan ketiga yang berbeda');
  check('Kirim teks berbeda lolos (200)', r.status === 200, `status=${r.status}`);
  check('Teks berbeda dihitung (count A = 2)', lbCount(lbAUid) === 2, `count=${lbCount(lbAUid)}`);
  lbClear(lbBCid);
  r = await lbSend(LBB, 'salam dari pemain kedua');
  check('Kirim B lolos (200)', r.status === 200, `status=${r.status}`);
  check('Pesan B terhitung (count B = 1)', lbCount(lbBUid) === 1, `count=${lbCount(lbBUid)}`);
  lbDb.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(lbGUid);
  lbClear(lbGCid);
  r = await lbSend(LBG, 'pesan dari CS tidak dihitung');
  check('Kirim G (CS) lolos (200)', r.status === 200, `status=${r.status}`);
  check('Pesan CS tidak dihitung (count G = 0)', lbCount(lbGUid) === 0, `count=${lbCount(lbGUid)}`);
  r = await LBA.get('/api/chat-leaderboard');
  const lbTopA = r.data.top?.find((x) => x.name === 'chatlb_a');
  const lbSorted = r.data.top?.every((x, i, arr) => i === 0 || arr[i - 1].count >= x.count);
  // B (count 1, terkirim paling akhir) kalah tie-break dari 8 pemain
  // count-1 yang lebih dulu — di luar Top 10 (LIMIT 10). Hitungan B sudah
  // dicek langsung via DB di atas; di sini cukup A + urutan DESC.
  check('Endpoint publik: Top 10 memuat A (2), terurut jumlah DESC', r.status === 200 && lbTopA?.count === 2 && lbSorted && r.data.top.length <= 10, `status=${r.status} top=${JSON.stringify(r.data.top)}`);
  // Hadiah harian via tick: seed hitungan KEMARIN (WIB) lalu picu tick.
  // A=30 (08:00), B=20 (09:00), C=20 (10:00, tie-break kalah dari B),
  // D=5 (<10, tidak dapat), E=50 tapi admin (tidak dapat),
  // F=40 tapi ter-ban (tidak dapat).
  const LBC = new Client();
  LBC.extraHeaders = { 'X-Forwarded-For': '203.0.113.70' }; // Anti-ganda (v7.0.75): IP sendiri, bukan .63 milik LBG.
  const LBD = new Client();
  LBD.extraHeaders = { 'X-Forwarded-For': '203.0.113.64' };
  const LBE = new Client();
  LBE.extraHeaders = { 'X-Forwarded-For': '203.0.113.65' };
  const LBF = new Client();
  LBF.extraHeaders = { 'X-Forwarded-For': '203.0.113.66' };
  r = await LBC.post('/api/auth/register', { email: 'chatlb_c@test.local', password: 'rahasia123', username: 'chatlb_c' });
  check('Daftar chatlb_c berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LBD.post('/api/auth/register', { email: 'chatlb_d@test.local', password: 'rahasia123', username: 'chatlb_d' });
  check('Daftar chatlb_d berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LBE.post('/api/auth/register', { email: 'chatlb_e@test.local', password: 'rahasia123', username: 'chatlb_e' });
  check('Daftar chatlb_e berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await LBF.post('/api/auth/register', { email: 'chatlb_f@test.local', password: 'rahasia123', username: 'chatlb_f' });
  check('Daftar chatlb_f berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const lbMeC = (await LBC.get('/api/me')).data;
  const lbMeD = (await LBD.get('/api/me')).data;
  const lbMeE = (await LBE.get('/api/me')).data;
  const lbMeF = (await LBF.get('/api/me')).data;
  const lbCUid = lbMeC.user.id;
  const lbDUid = lbMeD.user.id;
  const lbEUid = lbMeE.user.id;
  const lbFUid = lbMeF.user.id;
  const lbCCid = lbMeC.citizen.id;
  const lbDCid = lbMeD.citizen.id;
  const lbECid = lbMeE.citizen.id;
  const lbFCid = lbMeF.citizen.id;
  const lbYesterday = wibDay(Date.now() - 86400_000);
  const lbAtHour = (h) => Date.parse(lbYesterday + 'T00:00:00+07:00') + h * 3600_000;
  const lbSeedDay = lbDb.prepare('INSERT INTO chat_day_counts (user_id, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?)');
  lbDb.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(lbEUid);
  lbDb.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(lbFUid);
  lbSeedDay.run(lbAUid, lbYesterday, 30, lbAtHour(8), lbAtHour(8));
  lbSeedDay.run(lbBUid, lbYesterday, 20, lbAtHour(9), lbAtHour(9));
  lbSeedDay.run(lbCUid, lbYesterday, 20, lbAtHour(10), lbAtHour(10));
  lbSeedDay.run(lbDUid, lbYesterday, 5, lbAtHour(11), lbAtHour(11));
  lbSeedDay.run(lbEUid, lbYesterday, 50, lbAtHour(7), lbAtHour(7));
  lbSeedDay.run(lbFUid, lbYesterday, 40, lbAtHour(6), lbAtHour(6));
  lbSeedDay.run(lbGUid, lbYesterday, 60, lbAtHour(5), lbAtHour(5));
  const lbGoldOf = (cid) => lbDb.prepare('SELECT gold FROM citizens WHERE id = ?').get(cid)?.gold;
  const lbGoldBefore = { a: lbGoldOf(lbACid), b: lbGoldOf(lbBCid), c: lbGoldOf(lbCCid), d: lbGoldOf(lbDCid), e: lbGoldOf(lbECid), f: lbGoldOf(lbFCid), g: lbGoldOf(lbGCid) };
  r = await LBA.get('/api/world'); // picu tick
  const lbRewards = lbDb.prepare('SELECT COUNT(*) AS n FROM chat_day_rewards WHERE day_start = ?').get(lbYesterday)?.n;
  check('Tick memberi 3 hadiah untuk kemarin', lbRewards === 3, `n=${lbRewards}`);
  check('Juara 1 = A +300 emas', lbGoldOf(lbACid) === lbGoldBefore.a + 300, `gold A=${lbGoldOf(lbACid)} (sebelum ${lbGoldBefore.a})`);
  check('Juara 2 = B +200 emas (tie-break: B lebih dulu dari C)', lbGoldOf(lbBCid) === lbGoldBefore.b + 200, `gold B=${lbGoldOf(lbBCid)} (sebelum ${lbGoldBefore.b})`);
  check('Juara 3 = C +100 emas', lbGoldOf(lbCCid) === lbGoldBefore.c + 100, `gold C=${lbGoldOf(lbCCid)} (sebelum ${lbGoldBefore.c})`);
  check('D (<10 pesan) tidak dapat hadiah', lbGoldOf(lbDCid) === lbGoldBefore.d, `gold D=${lbGoldOf(lbDCid)}`);
  check('E (admin, 50 pesan) tidak dapat hadiah', lbGoldOf(lbECid) === lbGoldBefore.e, `gold E=${lbGoldOf(lbECid)}`);
  check('F (ter-ban, 40 pesan) tidak dapat hadiah', lbGoldOf(lbFCid) === lbGoldBefore.f, `gold F=${lbGoldOf(lbFCid)}`);
  check('G (CS, 60 pesan) tidak dapat hadiah', lbGoldOf(lbGCid) === lbGoldBefore.g, `gold G=${lbGoldOf(lbGCid)}`);
  const lbNotifs = lbDb.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id IN (?,?,?) AND category = 'HADIAH' AND content LIKE '%chat global%'").get(lbACid, lbBCid, lbCCid)?.n;
  check('Notifikasi HADIAH terkirim ke 3 juara', lbNotifs === 3, `n=${lbNotifs}`);
  r = await LBA.get('/api/world'); // tick kedua
  const lbRewards2 = lbDb.prepare('SELECT COUNT(*) AS n FROM chat_day_rewards WHERE day_start = ?').get(lbYesterday)?.n;
  check('Tick kedua tidak mendobel hadiah (tetap 3 baris)', lbRewards2 === 3, `n=${lbRewards2}`);
  check('Emas juara tidak bertambah di tick kedua', lbGoldOf(lbACid) === lbGoldBefore.a + 300 && lbGoldOf(lbBCid) === lbGoldBefore.b + 200 && lbGoldOf(lbCCid) === lbGoldBefore.c + 100, `A=${lbGoldOf(lbACid)} B=${lbGoldOf(lbBCid)} C=${lbGoldOf(lbCCid)}`);
  r = await LBA.get('/api/chat-leaderboard');
  check('Endpoint: juara kemarin tampil (A 300, B 200, C 100)', r.status === 200 && r.data.yesterday?.winners?.length === 3 && r.data.yesterday.winners[0]?.name === 'chatlb_a' && r.data.yesterday.winners[0].gold === 300 && r.data.yesterday.winners[1]?.name === 'chatlb_b' && r.data.yesterday.winners[1].gold === 200 && r.data.yesterday.winners[2]?.name === 'chatlb_c' && r.data.yesterday.winners[2].gold === 100, `status=${r.status} winners=${JSON.stringify(r.data.yesterday?.winners)}`);
  lbDb.close();

  console.log('\n[80] v7.0.15 — Panduan Panah Kronik ("Selesaikan Kronikmu")');
  // (a) Kronik awal: 5 babak, 20 tugas, hadiah 10/25/25/25/30; tugas pertama 'claim'.
  const KG = new Client();
  KG.extraHeaders = { 'X-Forwarded-For': '127.0.0.79' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await KG.post('/api/auth/register', { email: 'kronikguide@test.local', password: 'rahasia123', username: 'kronik_guide' });
  check('[80] (a) Daftar kronik_guide', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meKG0 = (await KG.get('/api/me')).data?.citizen || {};
  r = await KG.get('/api/chronicle');
  const ch79 = r.data?.chapters || [];
  const total79 = ch79.reduce((n, c) => n + (c.total || 0), 0);
  check('[80] (a) Kronik: 5 babak, 20 tugas, hadiah 10/25/25/25/30',
    ch79.length === 5 && total79 === 20 && ch79.map((c) => c.reward).join(',') === '10,25,25,25,30',
    `babak=${ch79.length} total=${total79} reward=${ch79.map((c) => c.reward).join(',')}`);
  const firstTodo79 = ch79.flatMap((c) => c.tasks).find((t) => !t.done);
  check("[80] (a) Tugas pertama yang belum selesai = 'claim' (Babak 1)",
    firstTodo79?.key === 'claim', `key=${firstTodo79?.key}`);
  // (b) Klaim pasokan harian menandai 'claim' selesai → tugas berikutnya 'job'.
  r = await KG.post('/api/claim');
  check('[80] (b) Klaim pasokan harian 200', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await KG.get('/api/chronicle');
  const ch79b = r.data?.chapters || [];
  check("[80] (b) Setelah klaim: tugas 'claim' selesai (Babak 1: 1/8)",
    ch79b[0]?.tasks?.find((t) => t.key === 'claim')?.done === true && ch79b[0]?.done === 1,
    `done=${ch79b[0]?.done}/${ch79b[0]?.total}`);
  const next79 = ch79b.flatMap((c) => c.tasks).find((t) => !t.done);
  check("[80] (b) Tugas belum selesai berikutnya = 'job'",
    next79?.key === 'job', `key=${next79?.key}`);
  // (c) Statis: pemetaan tugas→route di KRONIK_GUIDE_TASKS, entri harian-15,
  // kunci i18n, dan CSS panah ada (mesin panduan dibuktikan DOM di kronik-panduan-dom.js).
  const appJs79 = await (await fetch(BASE + '/js/app.js')).text();
  const guideKeys79 = ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country', 'explore', 'buy', 'sell', 'chat5', 'company', 'fx', 'level5', 'party', 'law', 'vote', 'attack', 'article'];
  const missingMap79 = guideKeys79.filter((k) => !appJs79.includes(`${k}: {`));
  check('[80] (c) KRONIK_GUIDE_TASKS memetakan semua 20 tugas',
    missingMap79.length === 0, missingMap79.join(','));
  check('[80] (c) Pemetaan: claim → #/dashboard #btn-crate; job → #/jobs [data-apply]; buy → #/market [data-buy]; sell → #/market #btn-sell; attack → special #/war',
    appJs79.includes("claim: { route: '#/dashboard', sel: '#btn-crate' }")
    && appJs79.includes("job: { route: '#/jobs', sel: '[data-apply]' }")
    && appJs79.includes("buy: { route: '#/market', sel: '[data-buy]' }")
    && appJs79.includes("sell: { route: '#/market', sel: '#btn-sell' }")
    && appJs79.includes("attack: { special: 'attack' }")
    && appJs79.includes("kronikGuideWaitFor('#/war', '[data-goto^=\"#/war/\"]'"),
    'pemetaan kunci ada');
  const guideJs79 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[80] (c) Panduan harian-15 'Panduan Panah Kronik' ada (total 262 entri)",
    guideJs79.includes("id: 'harian-15'") && (guideJs79.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `count=${(guideJs79.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const i18n79 = await (await fetch(BASE + '/js/i18n.js')).text();
  check("[80] (c) i18n: dash.kronikGuide.cta '🧭 Selesaikan Kronikmu' (id) + '🧭 Finish Your Chronicle' (en)",
    i18n79.includes("'dash.kronikGuide.cta': '🧭 Selesaikan Kronikmu'") && i18n79.includes("'dash.kronikGuide.cta': '🧭 Finish Your Chronicle'"),
    'kunci cta ada');
  const css79 = await (await fetch(BASE + '/css/style.css')).text();
  check('[80] (c) CSS: .kronik-guide-target + #kronik-guide-bubble + kronikGuideBounce ada',
    css79.includes('.kronik-guide-target') && css79.includes('#kronik-guide-bubble') && css79.includes('kronikGuideBounce'),
    'css panduan ada');
  // (d) Tugas pasif: setelah Babak 1+2 + company + fx selesai, tugas
  // belum selesai pertama = level5 (pasif — panduan menjelaskan, bukan menunjuk).
  const db79 = new DatabaseSync(DB_PATH);
  const mark79 = (keys) => { for (const k of keys) db79.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(meKG0.id, k, Date.now()); };
  mark79(['job', 'shift', 'train', 'eat', 'map', 'market', 'country', 'explore', 'buy', 'sell', 'chat5', 'company', 'fx']);
  db79.close();
  r = await KG.get('/api/chronicle');
  const next79d = (r.data?.chapters || []).flatMap((c) => c.tasks).find((t) => !t.done);
  check("[80] (d) Tugas pasif: setelah Babak 1+2 + company + fx, pertama yang belum selesai = 'level5'",
    next79d?.key === 'level5', `key=${next79d?.key}`);
  check("[80] (d) level5 ditandai pasif di KRONIK_GUIDE_TASKS (passive: 'passiveLevel5')",
    appJs79.includes("level5: { passive: 'passiveLevel5' }"),
    'level5 pasif ada');
  // (e) Babak selesai → klaim: Babak 1 (8/8) belum diklaim; klaim +10 emas (kena pajak).
  r = await KG.get('/api/chronicle');
  check('[80] (e) Babak 1: 8/8 selesai, belum diklaim',
    r.data?.chapters?.[0]?.done === 8 && r.data?.chapters?.[0]?.claimed === false,
    `done=${r.data?.chapters?.[0]?.done} claimed=${r.data?.chapters?.[0]?.claimed}`);
  const goldBefore79 = (await KG.get('/api/me')).data?.citizen?.gold;
  r = await KG.post('/api/chronicle/claim', { chapter: 1 });
  check('[80] (e) Klaim Babak 1: ok, hadiah bersih + pajak = 10 emas',
    r.status === 200 && r.data.ok && (r.data.reward + r.data.tax) === 10, `reward=${r.data.reward} tax=${r.data.tax}`);
  const goldAfter79 = (await KG.get('/api/me')).data?.citizen?.gold;
  check('[80] (e) Emas bertambah sebesar hadiah bersih klaim',
    goldAfter79 === goldBefore79 + r.data.reward, `sebelum=${goldBefore79} sesudah=${goldAfter79} reward=${r.data.reward}`);
  r = await KG.post('/api/chronicle/claim', { chapter: 1 });
  check('[80] (e) Klaim Babak 1 kedua kali ditolak (sudah diklaim)', r.status === 400, `status=${r.status}`);
  // (f) Versi dunia 7.0.48.
  const w79 = await (await fetch(BASE + '/api/world')).json();
  check('[80] (f) /api/world: versi 8.0.65', w79.version === EXPECTED_VERSION, `version=${w79.version}`);

  console.log('\n[81] v7.0.16 — Bahan tingkat atas = produksi lebih murah (1× T+1 = 2× setingkat)');
  // (a) Tick Pabrik T1 stok 0× T1 + 5× Besi T2 → +5 Bahan Bangunan (nilai 10, 2/unit).
  const TD = new Client();
  TD.extraHeaders = { 'X-Forwarded-For': '127.0.113.80' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await TD.post('/api/auth/register', { email: 'tierdiskon@test.local', password: 'rahasia123', username: 'tier_diskon' });
  check('[81] (a) Daftar tier_diskon', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db80 = new DatabaseSync(DB_PATH);
  const meTD = (await TD.get('/api/me')).data.citizen;
  const tdId = meTD.id;
  db80.prepare('UPDATE citizens SET gold = 100000 WHERE id = ?').run(tdId);
  seedBuildMaterials(db80, tdId, 100);
  const com80 = (nm) => db80.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
  const besi80 = com80('Besi Mentah');
  const gandum80 = com80('Gandum Mentah');
  const minyak80 = com80('Minyak Mentah');
  const bahan80 = com80('Bahan Bangunan');
  const makanan80 = com80('Makanan');
  const drone80 = com80('Drone');
  const setInv80 = (citizenId, commodityId, tier, qty) => db80.prepare(
    'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?'
  ).run(citizenId, commodityId, tier, qty, qty);
  const inv80 = (citizenId, commodityId, tier = 1) => db80.prepare(
    'SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(citizenId, commodityId, tier)?.qty || 0;
  const stock80 = (companyId, commodityId, tier) => db80.prepare(
    'SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = ?').get(companyId, commodityId, tier)?.qty || 0;
  const jobId80 = (companyId) => db80.prepare('SELECT id FROM jobs WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId)?.id;
  const tick80 = async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    db80.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
    await TD.get('/api/me'); // memicu maybeTick (async)
    await sleep(1500);
  };
  r = await TD.post('/api/companies', { type: 'factory', name: 'Pabrik Tier Diskon' });
  check('[81] (a) Pabrik didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik80 = r.data.companyId;
  setInv80(tdId, besi80, 2, 5);
  r = await TD.post(`/api/companies/${pabrik80}/stock`, { commodity: 'Besi Mentah', qty: 5, tier: 2 });
  check('[81] (a) Stok 5× Besi T2 masuk', r.status === 200 && r.data.stock?.some((x) => x.commodity === 'Besi Mentah' && x.tier === 2 && x.qty === 5), `status=${r.status} ${r.data.error || ''}`);
  const bahanBefore80 = inv80(tdId, bahan80, 1);
  await tick80();
  check('[81] (a) Tick: 5× Besi T2 → +5 Bahan Bangunan', inv80(tdId, bahan80, 1) === bahanBefore80 + 5, `sebelum=${bahanBefore80} sesudah=${inv80(tdId, bahan80, 1)}`);
  check('[81] (a) Stok Besi T2 habis (5 → 0)', stock80(pabrik80, besi80, 2) === 0, `stokT2=${stock80(pabrik80, besi80, 2)}`);
  // (b) Prioritas setingkat dulu + unit utuh: 1× T1 + 1× T2 (nilai 3) → +1 unit.
  setInv80(tdId, besi80, 1, 1);
  setInv80(tdId, besi80, 2, 1);
  await TD.post(`/api/companies/${pabrik80}/stock`, { commodity: 'Besi Mentah', qty: 1, tier: 1 });
  await TD.post(`/api/companies/${pabrik80}/stock`, { commodity: 'Besi Mentah', qty: 1, tier: 2 });
  const bahanBefore80b = inv80(tdId, bahan80, 1);
  await tick80();
  check('[81] (b) Tick: 1× T1 + 1× T2 (nilai 3) → +1 Bahan Bangunan (1 nilai hangus)',
    inv80(tdId, bahan80, 1) === bahanBefore80b + 1, `sebelum=${bahanBefore80b} sesudah=${inv80(tdId, bahan80, 1)}`);
  check('[81] (b) Kedua stok habis', stock80(pabrik80, besi80, 1) === 0 && stock80(pabrik80, besi80, 2) === 0,
    `stokT1=${stock80(pabrik80, besi80, 1)} stokT2=${stock80(pabrik80, besi80, 2)}`);
  // (c) Komoditas beda TIDAK menggantikan: Industri Berat stok Minyak T2 saja → 0 Drone.
  // (b) di atas menimpa Besi T1 jadi 1 (lalu masuk stok) — isi ulang bahan dirikan untuk (c)+(d).
  seedBuildMaterials(db80, tdId, 100);
  r = await TD.post('/api/companies', { type: 'heavy', name: 'Berat Tier Diskon' });
  check('[81] (c) Industri Berat didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const berat80 = r.data.companyId;
  setInv80(tdId, minyak80, 2, 10);
  r = await TD.post(`/api/companies/${berat80}/stock`, { commodity: 'Minyak Mentah', qty: 10, tier: 2 });
  check('[81] (c) Stok 10× Minyak T2 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const droneBefore80 = inv80(tdId, drone80, 1);
  await tick80();
  check('[81] (c) Tick: Minyak T2 tidak menggantikan Besi → +0 Drone',
    inv80(tdId, drone80, 1) === droneBefore80, `sebelum=${droneBefore80} sesudah=${inv80(tdId, drone80, 1)}`);
  // (d) Bonus shift ikut substitusi: Dapur stok 5× Gandum T2 → bonus 10× Makanan.
  const TW = new Client();
  TW.extraHeaders = { 'X-Forwarded-For': '127.0.113.81' };
  r = await TW.post('/api/auth/register', { email: 'tierdiskon-w@test.local', password: 'rahasia123', username: 'tier_diskon_w' });
  check('[81] (d) Daftar pekerja tier_diskon_w', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meTW = (await TW.get('/api/me')).data.citizen;
  r = await TD.post('/api/companies', { type: 'light', name: 'Dapur Tier Diskon' });
  check('[81] (d) Dapur didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const dapur80 = r.data.companyId;
  // Pekerja harus berada di wilayah perusahaan untuk melamar (pola [22]).
  const fRegion80 = db80.prepare('SELECT region_id FROM companies WHERE id = ?').get(dapur80)?.region_id;
  db80.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(fRegion80, fRegion80, meTW.id);
  r = await TW.post('/api/jobs/apply', { job_id: jobId80(dapur80) });
  check('[81] (d) Pekerja melamar ke Dapur', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  setInv80(tdId, gandum80, 2, 5);
  r = await TD.post(`/api/companies/${dapur80}/stock`, { commodity: 'Gandum Mentah', qty: 5, tier: 2 });
  check('[81] (d) Stok 5× Gandum T2 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db80.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), meTW.id);
  const makananBefore80 = inv80(tdId, makanan80, 1);
  r = await TW.post('/api/jobs/shift');
  check('[81] (d) Shift: bonus 10× Makanan (5× Gandum T2 = 10 nilai)',
    r.status === 200 && r.data.companyBonus?.qty === 10 && r.data.companyBonus?.product === 'Makanan', JSON.stringify(r.data.companyBonus));
  check('[81] (d) Pemilik +10 Makanan, stok Gandum T2 habis',
    inv80(tdId, makanan80, 1) === makananBefore80 + 10 && stock80(dapur80, gandum80, 2) === 0,
    `makanan=${inv80(tdId, makanan80, 1)} stokT2=${stock80(dapur80, gandum80, 2)}`);
  // (e) TIDAK berlaku untuk naik tingkat: bahan T2 saja → 400.
  for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
    db80.prepare('UPDATE inventory SET qty = 0 WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').run(tdId, com80(nm));
    setInv80(tdId, com80(nm), 2, 100);
  }
  r = await TD.post(`/api/companies/${pabrik80}/upgrade`, {});
  check('[81] (e) Naik tingkat dengan bahan T2 saja → 400 (tetap butuh T1)',
    r.status === 400 && String(r.data.error || '').includes('Bahan kurang'), `status=${r.status} ${r.data.error || ''}`);
  // (f) Teks + panduan: input_text menyebut substitusi; ekonomi-21 ada (total 250).
  const cos80 = await TD.get('/api/companies');
  const pabrikApi80 = (cos80.data.companies || []).find((x) => x.id === pabrik80);
  check('[81] (f) GET /api/companies: input_text menyebut substitusi',
    String(pabrikApi80?.input_text || '').includes('1× Besi Mentah T2 = 2× Besi Mentah'), String(pabrikApi80?.input_text || ''));
  const guide80 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[81] (f) Panduan ekonomi-21 'Bahan tingkat atas' ada (total 262)",
    guide80.includes("id: 'ekonomi-21'") && (guide80.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide80.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  console.log('\n[82] v7.0.25 — Mata uang daerah (RRp/JRp/JWRp, kurs dari keadaan kota)');
  // (a) Kode mata uang: seed 17 wilayah.
  const T82 = new Client();
  T82.extraHeaders = { 'X-Forwarded-For': '127.0.113.82' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await T82.post('/api/auth/register', { email: 'matauang82@test.local', password: 'rahasia123', username: 'mata_uang_82' });
  check('[82] (a) Daftar mata_uang_82', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db82 = new DatabaseSync(DB_PATH);
  const me82 = (await T82.get('/api/me')).data;
  const id82 = me82.citizen.id;
  const home82 = me82.citizen.home_region_id;
  const codes82 = Object.fromEntries(db82.prepare('SELECT name, currency_code FROM regions ORDER BY id').all().map((x) => [x.name, x.currency_code]));
  check("[82] (a) Seed: Kepulauan Riau=RRp, Jakarta=JRp, Jawa Barat=JWRp",
    codes82['Kepulauan Riau'] === 'RRp' && codes82['Jakarta'] === 'JRp' && codes82['Jawa Barat'] === 'JWRp',
    JSON.stringify({ riau: codes82['Kepulauan Riau'], jkt: codes82['Jakarta'], jabar: codes82['Jawa Barat'] }));
  check('[82] (a) Seed: 17 kode unik (tabrakan diperpanjang: JaTRp/SuSRp/SuURp)',
    new Set(Object.values(codes82)).size === 17
    && codes82['Jawa Timur'] === 'JaTRp' && codes82['Sulawesi Selatan'] === 'SuSRp' && codes82['Sulawesi Utara'] === 'SuURp',
    Object.values(codes82).join(','));
  // (b) Tick menghitung kurs dari keadaan kota (paksa tick ulang: tick
  // pertama hari ini mungkin sudah jalan saat 0 warga). Tunggu sampai
  // faktor kurs terisi (tick berjalan async lewat maybeTick).
  const tick82 = async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    db82.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
    await T82.get('/api/me'); // memicu maybeTick (async)
  };
  await tick82();
  let curs82 = [];
  for (let i = 0; i < 50; i++) {
    const cur = await T82.get('/api/currencies');
    curs82 = cur.data.currencies || [];
    const mine = curs82.find((c) => c.regionId === home82);
    if (mine && mine.factors && Object.keys(mine.factors).length === 6) break;
    await sleep(200);
  }
  const cur82mine = curs82.find((c) => c.regionId === home82);
  check('[82] (b) GET /api/currencies: 17 wilayah, mine = domisili, faktor terisi',
    curs82.length === 17 && !!cur82mine && Object.keys(cur82mine.factors || {}).length === 6,
    `n=${curs82.length} mine=${cur82mine?.regionId} home=${home82}`);
  {
    // Matematika kurs — deterministik dari data API sendiri (populasi per
    // wilayah dikembalikan API; bobot dari CITY_INDEX_WEIGHTS).
    const w = CITY_INDEX_WEIGHTS;
    const avgPop82 = curs82.reduce((s, c) => s + (c.population || 0), 0) / curs82.length;
    let bad82 = [];
    for (const c of curs82) {
      if (Math.abs(Math.round(c.cityIndex / 100 * 10000) / 10000 - c.rate) > 0.0001) bad82.push(`${c.code}: rate ${c.rate} ≠ ${c.cityIndex}/100`);
      const sum = w.pop * c.factors.pop + w.production * c.factors.production + w.treasury * c.factors.treasury
        + w.market * c.factors.market + w.education * c.factors.education + w.cityScore * c.factors.cityScore;
      if (Math.abs(Math.round(sum * 100) / 100 - Math.round(c.cityIndex * 100) / 100) > 0.01) bad82.push(`${c.code}: indeks ${c.cityIndex} ≠ Σbobot ${Math.round(sum * 100) / 100}`);
      const popExp = avgPop82 > 0 ? Math.max(0, Math.min(200, (c.population || 0) / avgPop82 * 100)) : 100;
      if (Math.abs(popExp - c.factors.pop) > 0.001) bad82.push(`${c.code}: faktor populasi ${c.factors.pop} ≠ ${popExp} (pop ${c.population}, rata-rata ${avgPop82})`);
    }
    check('[82] (b) Matematika kurs: kurs = indeks/100, indeks = Σ bobot × faktor, faktor populasi = pop/rata-rata × 100',
      bad82.length === 0, bad82.join('; ') || 'semua cocok');
  }
  check('[82] (b) Kurs di [0,20 ... 3,00], indeks di [20, 300]',
    curs82.every((c) => c.rate >= 0.2 && c.rate <= 3 && c.cityIndex >= 20 && c.cityIndex <= 300),
    `rate ${Math.min(...curs82.map((c) => c.rate))}–${Math.max(...curs82.map((c) => c.rate))}`);
  // (c) /api/me: konversi saldo. v7.0.48: citizens.usd tersimpan dalam
  // unit lokal — balanceLocal = saldo lokal itu sendiri, balanceRp =
  // lokal × kurs (nilai Rupiah acuan).
  const me82b = (await T82.get('/api/me')).data;
  const mine82 = curs82.find((c) => c.regionId === home82);
  check('[82] (c) /api/me regionCurrency: kode domisili + balanceLocal = saldo lokal, balanceRp = lokal × kurs',
    me82b.regionCurrency?.code === mine82.code
    && Math.abs(round2(me82b.regionCurrency.balanceLocal) - round2(me82b.citizen.usd)) < 0.01
    && Math.abs(round2(me82b.regionCurrency.balanceRp) - round2(me82b.citizen.usd * me82b.regionCurrency.rate)) < 0.01,
    `code=${me82b.regionCurrency?.code} local=${me82b.regionCurrency?.balanceLocal} rp=${me82b.regionCurrency?.balanceRp}`);
  // (d) Pasar lokal: penawaran membawa mata uang daerah penjual (harga
  // 0,01 = termurah supaya masuk 100 teratas di DB e2e yang ramai).
  const besi82 = db82.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get()?.id;
  db82.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id82, 'local', besi82, 1, 10, 0.01, Date.now());
  const mkt82 = await T82.get('/api/market?scope=local');
  const offer82 = (mkt82.data.offers || []).find((o) => o.seller_id === id82 && o.commodity_id === besi82);
  check('[82] (d) GET /api/market: penawaran membawa seller_currency_code + rate penjual',
    offer82?.seller_currency_code === mine82.code && Number(offer82?.seller_exchange_rate) === Number(mine82.rate),
    `code=${offer82?.seller_currency_code} rate=${offer82?.seller_exchange_rate}`);
  // (e) Panduan ekonomi-22 (total 250) + /api/world 7.0.63.
  const guide82 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[82] (e) Panduan ekonomi-22 'Mata uang daerah' ada (total 262)",
    guide82.includes("id: 'ekonomi-22'") && (guide82.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide82.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const world82 = await (await fetch(BASE + '/api/world')).json();
  check('[82] (e) /api/world: versi 8.0.65', world82.version === EXPECTED_VERSION, `version=${world82.version}`);

  console.log('\n[83] v7.0.31 — Pemilu Wajib (belum memilih tidak bisa main)');
  // Deterministik soal wilayah merdeka: jumlah wilayah merdeka saat [83]
  // mulai tidak menentu (tergantung pendaratan acak + pendirian negara di
  // seksi sebelumnya; di CI pernah tersisa 1 sehingga (e)/(g) crash
  // xRegion80 undefined). Bebaskan paksa 3 wilayah via DB (pola
  // safeRegionO/freeRegionO) supaya (a)/(e)/(g) masing-masing kebagian
  // wilayah merdeka yang berbeda.
  const db80pre = new DatabaseSync(DB_PATH);
  const free80ids = db80pre.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL ORDER BY id ASC LIMIT 3').all().map((x) => x.id);
  for (const rid of free80ids) db80pre.prepare("UPDATE regions SET country_id = NULL, controller = 'bebas', controller_id = NULL WHERE id = ?").run(rid);
  const freeCount80 = db80pre.prepare('SELECT COUNT(*) AS n FROM regions WHERE country_id IS NULL').get().n;
  db80pre.close();
  check('[83] (a) Wilayah merdeka disiapkan: >=3 bebas (deterministik)', freeCount80 >= 3, `bebas=${freeCount80}`);
  // (a) Setup: negara baru 'Wajibraya' (presidensial) + pemilu parlemen
  // OPEN + partai terdaftar. IP sendiri per klien baru (hindari limit daftar).
  const WV = new Client();
  WV.extraHeaders = { 'X-Forwarded-For': '127.0.0.81' };
  r = await WV.post('/api/auth/register', { email: 'wajib@test.local', password: 'rahasia123', username: 'warga_wajib' });
  check('[83] (a) Daftar warga_wajib', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meW80 = (await WV.get('/api/me')).data?.citizen || {};
  const db83 = new DatabaseSync(DB_PATH);
  const wRegion80 = db83.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id ASC LIMIT 1').get()?.id;
  check('[83] (a) Ada wilayah merdeka untuk mendirikan negara', !!wRegion80, `region=${wRegion80}`);
  db83.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(wRegion80, wRegion80, meW80.id);
  db83.close();
  r = await WV.post('/api/countries', { name: 'Wajibraya', ideology: 'Konservatisme', system: 'presidensial' });
  check('[83] (a) warga_wajib mendirikan negara (presidensial)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const wajibCountry80 = r.data.countryId;
  const db80b = new DatabaseSync(DB_PATH);
  const parl80 = db80b.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(wajibCountry80);
  check('[83] (a) Pemilu parlemen terjadwal otomatis', !!parl80, `election=${parl80?.id}`);
  db80b.close();
  r = await WV.post('/api/parties', { name: 'Partai Wajib', tag: 'WAJIB', ideology: 'Konservatif', type: 'open' });
  check('[83] (a) warga_wajib mendirikan Partai Wajib', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const wajibParty80 = r.data.partyId;
  const db80c = new DatabaseSync(DB_PATH);
  db80c.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parl80.id);
  db80c.close();
  r = await WV.post(`/api/elections/${parl80.id}/register-party`, {});
  check('[83] (a) Partai Wajib terdaftar di pemilu parlemen', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // (b) /api/me: mustVote terisi 1 pemilu parlemen.
  const meW81 = (await WV.get('/api/me')).data;
  check('[83] (b) /api/me: mustVote terisi 1 pemilu parlemen',
    Array.isArray(meW81.mustVote?.elections) && meW81.mustVote.elections.length === 1 && meW81.mustVote.elections[0].type === 'parliament' && meW81.mustVote.elections[0].id === parl80.id,
    JSON.stringify(meW81.mustVote));
  // (c) Aksi gameplay ditolak server; yang dibolehkan lolos.
  r = await WV.post('/api/claim');
  check('[83] (c) POST /api/claim saat wajib-memilih ditolak 403 berisi wajib memilih',
    r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
  r = await WV.post('/api/train', { attr: 'strength' });
  check('[83] (c) POST /api/train saat wajib-memilih ditolak 403 berisi wajib memilih',
    r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
  r = await WV.post('/api/profile/bio', { bio: 'Warga Wajibraya.' });
  check('[83] (c) POST /api/profile/bio saat wajib-memilih TETAP 200 (profil dibolehkan)',
    r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await WV.get('/api/elections');
  check('[83] (c) GET /api/elections saat wajib-memilih TETAP 200 (baca dibolehkan)',
    r.status === 200 && Array.isArray(r.data.elections), `status=${r.status}`);
  // (d) Vote → blokir lepas tanpa login ulang.
  r = await WV.post(`/api/elections/${parl80.id}/vote`, { party_id: wajibParty80 });
  check('[83] (d) Vote partai di pemilu parlemen 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const meW82 = (await WV.get('/api/me')).data;
  check('[83] (d) /api/me setelah memilih: mustVote null', meW82.mustVote === null, JSON.stringify(meW82.mustVote));
  r = await WV.post('/api/claim');
  check('[83] (d) POST /api/claim setelah memilih 200 (blokir lepas)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (e) Warga tanpa negara: tidak kena. Pindah via DB ke wilayah merdeka
  // (region acak saat daftar bisa saja mendarat di Wajibraya — v7.0.31:
  // XW sempat mendarat di Wajibraya dan terblokir pemilu 43).
  const XW = new Client();
  XW.extraHeaders = { 'X-Forwarded-For': '127.0.0.82' };
  r = await XW.post('/api/auth/register', { email: 'tanpanegara@test.local', password: 'rahasia123', username: 'warga_tanpanegara' });
  check('[83] (e) Daftar warga_tanpanegara', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meXW0 = (await XW.get('/api/me')).data?.citizen || {};
  const db80x = new DatabaseSync(DB_PATH);
  const xRegion80 = db80x.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? ORDER BY id ASC LIMIT 1').get(wRegion80)?.id;
  check('[83] (e) Ada wilayah merdeka untuk warga tanpa negara', !!xRegion80, `region=${xRegion80}`);
  db80x.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(xRegion80, xRegion80, meXW0.id);
  db80x.close();
  const meXW = (await XW.get('/api/me')).data;
  check('[83] (e) /api/me warga tanpa negara: mustVote null', meXW.mustVote === null, JSON.stringify(meXW.mustVote));
  r = await XW.post('/api/claim');
  check('[83] (e) POST /api/claim warga tanpa negara 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (f) Admin di negara yang sama (pemilu OPEN, belum memilih): dikecualikan.
  const admCitizen80 = (await ADM.get('/api/me')).data?.citizen?.id;
  const db80d = new DatabaseSync(DB_PATH);
  db80d.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(wRegion80, wRegion80, admCitizen80);
  db80d.close();
  const meAdm80 = (await ADM.get('/api/me')).data;
  check('[83] (f) /api/me admin di negara Wajibraya: mustVote null (dikecualikan)',
    meAdm80.mustVote === null && meAdm80.country?.id === wajibCountry80, `mustVote=${JSON.stringify(meAdm80.mustVote)} countryId=${meAdm80.country?.id}`);
  r = await ADM.post('/api/claim');
  check('[83] (f) POST /api/claim admin 200 (dikecualikan)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (g) Negara sistem Parlementer + pemilu presiden OPEN + kandidat:
  // warga biasa (bukan MP) KENA wajib-memilih + BISA memilih presiden
  // (perintah pemilik 30 Nov 2026 11:07 WIB).
  const YW = new Client();
  YW.extraHeaders = { 'X-Forwarded-For': '127.0.0.83' };
  r = await YW.post('/api/auth/register', { email: 'parlementer@test.local', password: 'rahasia123', username: 'warga_parlementer' });
  check('[83] (g) Daftar warga_parlementer', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meYW0 = (await YW.get('/api/me')).data?.citizen || {};
  const db80e = new DatabaseSync(DB_PATH);
  const yRegion80 = db80e.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? AND id <> ? ORDER BY id ASC LIMIT 1').get(wRegion80, xRegion80)?.id;
  check('[83] (g) Ada wilayah merdeka ketiga untuk negara Parlementer', !!yRegion80, `region=${yRegion80}`);
  db80e.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(yRegion80, yRegion80, meYW0.id);
  db80e.close();
  r = await YW.post('/api/countries', { name: 'Parlementia', ideology: 'Konservatisme', system: 'parlementer' });
  check('[83] (g) warga_parlementer mendirikan negara (parlementer)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const parlCountry80 = r.data.countryId;
  const db80f = new DatabaseSync(DB_PATH);
  const pres80 = db80f.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(parlCountry80);
  check('[83] (g) Pemilu presiden terjadwal otomatis', !!pres80, `election=${pres80?.id}`);
  db80f.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, pres80.id);
  db80f.close();
  r = await YW.post('/api/parties', { name: 'Partai Parlementia', tag: 'PARL', ideology: 'Konservatif', type: 'open' });
  check('[83] (g) warga_parlementer mendirikan partai', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  r = await YW.post(`/api/elections/${pres80.id}/nominate`, { citizen_id: meYW0.id });
  check('[83] (g) Kepala partai menominasikan diri jadi capres (pemilu presiden punya kandidat)',
    r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Aturan baru (perintah pemilik 30 Nov 2026 11:07 WIB): SEMUA warga bisa
  // memilih presiden — termasuk di sistem Parlementer — dan pemilu presiden
  // OPEN juga wajib dipilih (blokir must-vote berlaku).
  const meYW1 = (await YW.get('/api/me')).data;
  check('[83] (g) /api/me warga biasa negara Parlementer (presiden OPEN): mustVote berisi pemilu presiden',
    meYW1.mustVote && (meYW1.mustVote.elections || []).some((e) => e.id === pres80.id && e.type === 'president'), JSON.stringify(meYW1.mustVote));
  r = await YW.post('/api/claim');
  check('[83] (g) POST /api/claim warga biasa negara Parlementer ditolak 403 wajib-memilih',
    r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
  r = await YW.post(`/api/elections/${pres80.id}/vote`, { candidate_id: meYW0.id });
  check('[83] (g) Warga biasa BISA memilih presiden di sistem Parlementer (200)',
    r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const meYW1b = (await YW.get('/api/me')).data;
  check('[83] (g) /api/me setelah memilih presiden: mustVote null', meYW1b.mustVote === null, JSON.stringify(meYW1b.mustVote));
  r = await YW.post('/api/claim');
  check('[83] (g) POST /api/claim warga biasa negara Parlementer 200 setelah memilih', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (h) Pemilu parlemen OPEN tanpa partai terdaftar: tidak mengunci.
  const db80g = new DatabaseSync(DB_PATH);
  const parlY80 = db80g.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(parlCountry80);
  db80g.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parlY80.id);
  db80g.close();
  const meYW2 = (await YW.get('/api/me')).data;
  check('[83] (h) /api/me: pemilu parlemen OPEN tanpa partai terdaftar → mustVote null',
    meYW2.mustVote === null, JSON.stringify(meYW2.mustVote));
  r = await YW.post('/api/claim');
  check('[83] (h) POST /api/claim saat pemilu tanpa pilihan TIDAK 403 wajib-memilih',
    r.status !== 403, `status=${r.status} ${r.data.error || ''}`);
  // (i) Statis: panduan politik-18 (total 250), kunci i18n, guard klien.
  const guideJs80 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[83] (i) Panduan politik-18 'Pemilu wajib' ada (total 262 entri)",
    guideJs80.includes("id: 'politik-18'") && (guideJs80.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `count=${(guideJs80.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const i18n80 = await (await fetch(BASE + '/js/i18n.js')).text();
  check("[83] (i) i18n: kunci mustVote.toast + mustVote.bannerTitle ada (id + en)",
    i18n80.includes("'mustVote.toast'") && i18n80.includes("'mustVote.bannerTitle'"), 'kunci ada');
  const appJs80 = await (await fetch(BASE + '/js/app.js')).text();
  check('[83] (i) app.js: route guard ME.mustVote → #/elections + spanduk #must-vote-banner ada',
    appJs80.includes('ME?.mustVote') && appJs80.includes("location.hash = '#/elections'") && appJs80.includes('must-vote-banner'),
    'guard ada');
  // (j) Versi dunia 7.0.48.
  const w80 = await (await fetch(BASE + '/api/world')).json();
  check('[83] (j) /api/world: versi 8.0.65', w80.version === EXPECTED_VERSION, `version=${w80.version}`);


  db82.close();

  db80.close();

  console.log('\n[84] v7.0.32 — Transfer Rupiah & Emas antar pemain lewat bank');
  // (a) Daftar bank + batas harian.
  const TT = new Client();
  TT.extraHeaders = { 'X-Forwarded-For': '127.0.113.84' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await TT.post('/api/auth/register', { email: 'transfer84@test.local', password: 'rahasia123', username: 'transfer_84' });
  check('[84] (a) Daftar transfer_84', r.status === 200 && r.data.ok, `status=${r.status}`);
  const TR = new Client();
  TR.extraHeaders = { 'X-Forwarded-For': '127.0.113.183' };
  r = await TR.post('/api/auth/register', { email: 'transfer84r@test.local', password: 'rahasia123', username: 'transfer_84_r' });
  check('[84] (a) Daftar transfer_84_r (penerima)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const TN = new Client();
  TN.extraHeaders = { 'X-Forwarded-For': '127.0.113.184' };
  r = await TN.post('/api/auth/register', { email: 'transfer84nc@test.local', password: 'rahasia123', username: 'transfer_84_nc' });
  check('[84] (a) Daftar transfer_84_nc (tanpa negara)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meTT = (await TT.get('/api/me')).data.citizen;
  const meTR = (await TR.get('/api/me')).data.citizen;
  const meTN = (await TN.get('/api/me')).data.citizen;
  const db84 = new DatabaseSync(DB_PATH);
  // Kewarganegaraan pengirim: pindah home_region ke wilayah bernegara
  // (dibuat seksi sebelumnya) — tanpa mendirikan negara baru.
  const owned84 = db84.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
  if (owned84) db84.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned84.id, meTT.id);
  // Tanpa negara: pindah home_region ke wilayah yang belum bernegara.
  const free84 = db84.prepare('SELECT id FROM regions WHERE country_id IS NULL LIMIT 1').get();
  if (free84) db84.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(free84.id, meTN.id);
  // v7.0.48: saldo dalam unit lokal — LTT84/LTR84 = X USD dalam unit lokal
  // pengirim/penerima (kurs dibaca dari DB; tidak ada tick di seksi ini).
  const rateTT84 = db84.prepare('SELECT exchange_rate FROM regions WHERE id = (SELECT home_region_id FROM citizens WHERE id = ?)').get(meTT.id).exchange_rate;
  const rateTR84 = db84.prepare('SELECT exchange_rate FROM regions WHERE id = (SELECT home_region_id FROM citizens WHERE id = ?)').get(meTR.id).exchange_rate;
  const LTT84 = (usd) => round2(usd * 18300 / rateTT84);
  const LTR84 = (usd) => round2(usd * 18300 / rateTR84);
  db84.prepare('UPDATE citizens SET gold = 5000, usd = ? WHERE id = ?').run(LTT84(5000), meTT.id);
  db84.prepare('UPDATE citizens SET gold = 100, usd = ? WHERE id = ?').run(LTR84(1000), meTR.id);
  const banks84 = await TT.get('/api/transfer/banks');
  const bl84 = banks84.data.banks || [];
  check('[84] (a) GET /api/transfer/banks: 3 bank + batas Rp5.000.000/500 emas',
    bl84.length === 3 && banks84.data.limits?.idrRp === 5000000 && banks84.data.limits?.gold === 500, `n=${bl84.length}`);
  const bank84 = Object.fromEntries(bl84.map((b) => [b.id, b]));
  check('[84] (a) Bank: Kilat instan 5%, Parlementer 1 jam 2%, Rakyat 6 jam 0,5%',
    bank84.kilat?.delayMs === 0 && bank84.kilat?.feePct === 0.05
    && bank84.parlementer?.delayMs === 3600_000 && bank84.parlementer?.feePct === 0.02
    && bank84.rakyat?.delayMs === 6 * 3600_000 && bank84.rakyat?.feePct === 0.005, JSON.stringify(bl84.map((b) => [b.id, b.feePct, b.delayMs])));
  check('[84] (a) Bank pilihan default = Parlementer',
    banks84.data.myBank?.id === 'parlementer', JSON.stringify(banks84.data.myBank));
  // (b) Cari penerima.
  const srch84 = await TT.get('/api/transfer/search?q=transfer_84_r');
  check('[84] (b) Cari penerima by nama: ketemu',
    (srch84.data.results || []).some((x) => x.id === meTR.id), JSON.stringify(srch84.data.results));
  const pl84 = 'PL-' + String(meTR.id).padStart(6, '0');
  const srchPl84 = await TT.get(`/api/transfer/search?q=${pl84}`);
  check('[84] (b) Cari penerima by PL-ID: ketemu', (srchPl84.data.results || []).some((x) => x.id === meTR.id), `q=${pl84}`);
  // (c) Validasi.
  const nc84 = await TN.post('/api/transfer', { currency: 'gold', bank: 'kilat', receiver_id: meTR.id, amount: 10 });
  check('[84] (c) Tanpa kewarganegaraan: DITOLAK 400', nc84.status === 400, `status=${nc84.status}`);
  const zero84 = await TT.post('/api/transfer', { currency: 'gold', receiver_id: meTR.id, amount: 0 });
  check('[84] (c) Jumlah 0: DITOLAK 400', zero84.status === 400, `status=${zero84.status}`);
  const self84 = await TT.post('/api/transfer', { currency: 'gold', receiver_id: meTT.id, amount: 10 });
  check('[84] (c) Ke diri sendiri: DITOLAK 400', self84.status === 400, `status=${self84.status}`);
  const noRecv84 = await TT.post('/api/transfer', { currency: 'gold', receiver_id: 999999, amount: 10 });
  check('[84] (c) Penerima tidak ada: 404', noRecv84.status === 404, `status=${noRecv84.status}`);
  const poor84 = await TT.post('/api/transfer', { currency: 'gold', receiver_id: meTR.id, amount: 99999 });
  check('[84] (c) Saldo tidak cukup: DITOLAK 400', poor84.status === 400, `status=${poor84.status}`);
  // (d) Transfer instan emas (bank pilihan Kilat, kecepatan kilat, 10 emas,
  // fee antar rekening 1% = 0,1; biaya kecepatan 5% = 0,5 ditanggung bank).
  // Field `bank` di body DIABAIKAN (v7.0.33) — buktinya: kirim dengan bank
  // palsu, tetap sukses memakai bank pilihan (Kilat).
  r = await TT.post('/api/transfer/bank', { bank: 'kilat' });
  check('[84] (d) Ganti bank pilihan ke Kilat: ok', r.status === 200 && r.data.bank?.id === 'kilat', `status=${r.status}`);
  const swBad84 = await TT.post('/api/transfer/bank', { bank: 'bank_palsu' });
  check('[84] (d) Ganti bank tidak dikenal: DITOLAK 400', swBad84.status === 400, `status=${swBad84.status}`);
  r = await TT.post('/api/transfer', { currency: 'gold', bank: 'bank_palsu', receiver_id: meTR.id, amount: 10, speed: 'kilat' });
  check('[84] (d) Transfer instan emas: ok, done, fee 0,1', r.status === 200 && r.data.status === 'done' && Math.abs(r.data.fee - 0.1) < 0.01, `status=${r.status} fee=${r.data.fee}`);
  const sD84 = (await TT.get('/api/me')).data.citizen;
  const rD84 = (await TR.get('/api/me')).data.citizen;
  check('[84] (d) Instan: pengirim emas 5000 − 10,1 = 4989,9', Math.abs(sD84.gold - 4989.9) < 0.01, `gold=${sD84.gold}`);
  check('[84] (d) Instan: penerima emas 100 + 10 = 110', Math.abs(rD84.gold - 110) < 0.01, `gold=${rD84.gold}`);
  const notif84 = await TR.get('/api/notifications');
  check('[84] (d) Instan: penerima dapat notifikasi TRANSFER',
    (notif84.data.notifications || []).some((n) => n.category === 'TRANSFER'), `n=${(notif84.data.notifications || []).length}`);
  // (e) Transfer tertunda emas (bank pilihan Parlementer, kecepatan default
  // = parlementer, 20 emas, fee 1% = 0,2; speedFee 2% ditanggung bank).
  r = await TT.post('/api/transfer/bank', { bank: 'parlementer' });
  check('[84] (e) Ganti bank pilihan ke Parlementer: ok', r.status === 200 && r.data.bank?.id === 'parlementer', `status=${r.status}`);
  r = await TT.post('/api/transfer', { currency: 'gold', receiver_id: meTR.id, amount: 20 });
  check('[84] (e) Transfer tertunda emas: ok, pending', r.status === 200 && r.data.status === 'pending', `status=${r.status}`);
  const sE84 = (await TT.get('/api/me')).data.citizen;
  const rE84 = (await TR.get('/api/me')).data.citizen;
  check('[84] (e) Tertunda: pengirim langsung dipotong (4989,9 − 20,2 = 4969,7)', Math.abs(sE84.gold - 4969.7) < 0.01, `gold=${sE84.gold}`);
  check('[84] (e) Tertunda: penerima BELUM bertambah (emas tetap 110)', Math.abs(rE84.gold - 110) < 0.01, `gold=${rE84.gold}`);
  db84.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, meTT.id);
  await TT.get('/api/me'); // picu maybeTick -> processDueTransfers
  await sleep(300);
  const rE82b = (await TR.get('/api/me')).data.citizen;
  check('[84] (e) Setelah jatuh tempo + tick: penerima emas 110 + 20 = 130', Math.abs(rE82b.gold - 130) < 0.01, `gold=${rE82b.gold}`);
  // (f) Transfer Rupiah instan (bank pilihan Kilat, kecepatan kilat, 10 USD,
  // fee antar rekening 1%).
  // v7.0.48: jumlah diketik dalam unit lokal pengirim (10 USD = LTT84(10));
  // penerima menerima nilai Rp-nya dalam unit lokalnya (respons
  // receiverAmount) — bukan 10 unit lokal mentah.
  r = await TT.post('/api/transfer/bank', { bank: 'kilat' });
  check('[84] (f) Ganti bank pilihan ke Kilat lagi: ok', r.status === 200 && r.data.bank?.id === 'kilat', `status=${r.status}`);
  const amtF84 = LTT84(10);
  r = await TT.post('/api/transfer', { currency: 'idr', receiver_id: meTR.id, amount: amtF84, speed: 'kilat' });
  check('[84] (f) Transfer Rupiah instan: ok, done', r.status === 200 && r.data.status === 'done', `status=${r.status}`);
  const sF84 = (await TT.get('/api/me')).data.citizen;
  const rF84 = (await TR.get('/api/me')).data.citizen;
  check('[84] (f) Rupiah: pengirim usd 5000 − 10,5 = 4989,5 (dalam lokal)', Math.abs(sF84.usd - (LTT84(5000) - amtF84 - Number(r.data.fee || 0))) < 0.01, `usd=${sF84.usd}`);
  check('[84] (f) Rupiah: penerima usd 1000 + 10 = 1010 (dalam lokal)', Math.abs(rF84.usd - (LTR84(1000) + Number(r.data.receiverAmount || 0))) < 0.01, `usd=${rF84.usd}`);
  // (g) Batas harian emas 500/hari (terpakai: 10 + 20 = 30).
  r = await TT.post('/api/transfer/bank', { bank: 'parlementer' });
  check('[84] (g) Ganti bank pilihan ke Parlementer lagi: ok', r.status === 200, `status=${r.status}`);
  r = await TT.post('/api/transfer', { currency: 'gold', receiver_id: meTR.id, amount: 300 });
  check('[84] (g) Batas harian: 300 emas ok (30 + 300 = 330 ≤ 500)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await TT.post('/api/transfer', { currency: 'gold', receiver_id: meTR.id, amount: 300 });
  check('[84] (g) Batas harian: 300 emas lagi DITOLAK 400 (330 + 300 > 500)', r.status === 400, `status=${r.status}`);
  // (h) Panduan + versi.
  const guide84 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[84] (h) Panduan ekonomi-23 'Transfer Rupiah & Emas' ada (total 262)",
    guide84.includes("id: 'ekonomi-23'") && (guide84.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide84.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const w84 = await (await fetch(BASE + '/api/world')).json();
  check('[84] (h) /api/world: versi 8.0.65', w84.version === EXPECTED_VERSION, `version=${w84.version}`);

  db84.close();

  console.log('\n[86] v7.0.33 — Deposito bank + pengawasan rekening KPK & Dirjen Pajak');
  // (a) Daftar pemain.
  const D86 = new Client();
  D86.extraHeaders = { 'X-Forwarded-For': '127.0.113.186' };
  r = await D86.post('/api/auth/register', { email: 'deposito86@test.local', password: 'rahasia123', username: 'deposito_86' });
  check('[86] (a) Daftar deposito_86 (penabung)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const R86 = new Client();
  R86.extraHeaders = { 'X-Forwarded-For': '127.0.113.187' };
  r = await R86.post('/api/auth/register', { email: 'deposito86r@test.local', password: 'rahasia123', username: 'deposito_86_r' });
  check('[86] (a) Daftar deposito_86_r (penerima)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const K86 = new Client();
  K86.extraHeaders = { 'X-Forwarded-For': '127.0.113.188' };
  r = await K86.post('/api/auth/register', { email: 'deposito86k@test.local', password: 'rahasia123', username: 'kpk_86' });
  check('[86] (a) Daftar kpk_86', r.status === 200 && r.data.ok, `status=${r.status}`);
  const P86 = new Client();
  P86.extraHeaders = { 'X-Forwarded-For': '127.0.113.189' };
  r = await P86.post('/api/auth/register', { email: 'deposito86p@test.local', password: 'rahasia123', username: 'pajak_86' });
  check('[86] (a) Daftar pajak_86', r.status === 200 && r.data.ok, `status=${r.status}`);
  const O86 = new Client();
  O86.extraHeaders = { 'X-Forwarded-For': '127.0.113.190' };
  r = await O86.post('/api/auth/register', { email: 'deposito86o@test.local', password: 'rahasia123', username: 'warga_86' });
  check('[86] (a) Daftar warga_86 (biasa)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const N86 = new Client();
  N86.extraHeaders = { 'X-Forwarded-For': '127.0.113.191' };
  r = await N86.post('/api/auth/register', { email: 'deposito86n@test.local', password: 'rahasia123', username: 'tanpanegara_86' });
  check('[86] (a) Daftar tanpanegara_86', r.status === 200 && r.data.ok, `status=${r.status}`);
  const X86 = new Client();
  X86.extraHeaders = { 'X-Forwarded-For': '127.0.113.192' };
  r = await X86.post('/api/auth/register', { email: 'deposito86x@test.local', password: 'rahasia123', username: 'luar_86' });
  check('[86] (a) Daftar luar_86 (negara lain)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meD86 = (await D86.get('/api/me')).data.citizen;
  const meR86 = (await R86.get('/api/me')).data.citizen;
  const meK86 = (await K86.get('/api/me')).data.citizen;
  const meP86 = (await P86.get('/api/me')).data.citizen;
  const meO86 = (await O86.get('/api/me')).data.citizen;
  const meN86 = (await N86.get('/api/me')).data.citizen;
  const meX86 = (await X86.get('/api/me')).data.citizen;
  const db86 = new DatabaseSync(DB_PATH);
  const owned86 = db86.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
  if (owned86) {
    // Lamaran kerja mensyaratkan warga BERADA di wilayah lowongan
    // (region_id, bukan hanya home_region_id — lihat [72] mk72).
    for (const u of [meD86, meR86, meK86, meP86, meO86]) {
      db86.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(owned86.id, owned86.id, u.id);
    }
  }
  const home86 = db86.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(meD86.id).home_region_id;
  const free86a = db86.prepare('SELECT id FROM regions WHERE country_id IS NULL LIMIT 1').get();
  if (free86a) db86.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(free86a.id, meN86.id);
  const free86b = db86.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id != ? LIMIT 1').get(free86a?.id || 0);
  if (free86b) db86.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(free86b.id, meX86.id);
  db86.prepare('UPDATE citizens SET gold = 5000, usd = 5000 WHERE id = ?').run(meD86.id);
  db86.prepare('UPDATE citizens SET gold = 100, usd = 1000 WHERE id = ?').run(meR86.id);
  // (b) Suku bunga + bank pilihan default.
  const depBanks86 = await D86.get('/api/deposit/banks');
  const dbk86 = Object.fromEntries((depBanks86.data.banks || []).map((b) => [b.id, b]));
  check('[86] (b) GET /api/deposit/banks: 3 bank + bank pilihan Parlementer',
    (depBanks86.data.banks || []).length === 3 && depBanks86.data.myBank?.id === 'parlementer',
    `n=${(depBanks86.data.banks || []).length} myBank=${depBanks86.data.myBank?.id}`);
  check('[86] (b) Suku bunga: Kilat 0,5/2/11,5 — Parlementer 1/2,5/12 — Rakyat 1,5/3/12,5',
    Math.abs(dbk86.kilat?.rates?.[3] - 0.005) < 1e-9 && Math.abs(dbk86.kilat?.rates?.[7] - 0.02) < 1e-9 && Math.abs(dbk86.kilat?.rates?.[30] - 0.115) < 1e-9
    && Math.abs(dbk86.parlementer?.rates?.[3] - 0.01) < 1e-9 && Math.abs(dbk86.parlementer?.rates?.[7] - 0.025) < 1e-9 && Math.abs(dbk86.parlementer?.rates?.[30] - 0.12) < 1e-9
    && Math.abs(dbk86.rakyat?.rates?.[3] - 0.015) < 1e-9 && Math.abs(dbk86.rakyat?.rates?.[7] - 0.03) < 1e-9 && Math.abs(dbk86.rakyat?.rates?.[30] - 0.125) < 1e-9,
    JSON.stringify({ kilat: dbk86.kilat?.rates, parlementer: dbk86.parlementer?.rates, rakyat: dbk86.rakyat?.rates }));
  // (c) KPK + pajak lamar lowongan hukum di wilayah penabung.
  for (const u of [meK86, meP86]) db86.prepare('UPDATE citizens SET level = 5 WHERE id = ?').run(u.id);
  const jobs86 = await K86.get('/api/jobs');
  const law86 = (jobs86.data.jobs || []).filter((j) => j.region_id === home86 && ['polisi', 'kpk', 'pajak'].includes(j.kind));
  check('[86] (c) 3 lowongan hukum di wilayah penabung', law86.length === 3, `n=${law86.length}`);
  const jobId86 = (kind) => law86.find((j) => j.kind === kind).id;
  r = await K86.post('/api/jobs/apply', { job_id: jobId86('kpk') });
  check('[86] (c) kpk_86 melamar Agen KPK', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await P86.post('/api/jobs/apply', { job_id: jobId86('pajak') });
  check('[86] (c) pajak_86 melamar Petugas Pajak', r.status === 200 && r.data.ok, `status=${r.status}`);
  const stK86 = await K86.get('/api/law/status');
  check('[86] (c) Status hukum KPK: jobKind kpk', stK86.data.jobKind === 'kpk', `jobKind=${stK86.data.jobKind}`);
  // (d) Validasi deposito.
  r = await N86.post('/api/deposit', { currency: 'gold', term_days: 7, amount: 10 });
  check('[86] (d) Tanpa kewarganegaraan: DITOLAK 400', r.status === 400, `status=${r.status}`);
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 5, amount: 10 });
  check('[86] (d) Jangka 5 hari: DITOLAK 400', r.status === 400, `status=${r.status}`);
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 7, amount: 0 });
  check('[86] (d) Jumlah 0: DITOLAK 400', r.status === 400, `status=${r.status}`);
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 7, amount: 1 });
  check('[86] (d) Di bawah minimum (1 emas < 5): DITOLAK 400', r.status === 400, `status=${r.status}`);
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 7, amount: 99999 });
  check('[86] (d) Saldo tidak cukup: DITOLAK 400', r.status === 400, `status=${r.status}`);
  // (e) Deposito emas 100, 7 hari (Parlementer, bunga 2,5) + tarik dini.
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 7, amount: 100 });
  check('[86] (e) Deposito emas 100/7 hari: ok, bunga 2,5, bank parlementer',
    r.status === 200 && r.data.ok && Math.abs(r.data.interest - 2.5) < 0.01 && r.data.bank?.id === 'parlementer' && Math.abs(r.data.rate - 0.025) < 1e-9,
    `status=${r.status} ${JSON.stringify(r.data)}`);
  const d86e = r.data.id;
  const sE86 = (await D86.get('/api/me')).data.citizen;
  check('[86] (e) Deposito: emas 5000 − 100 = 4900', Math.abs(sE86.gold - 4900) < 0.01, `gold=${sE86.gold}`);
  r = await D86.post(`/api/deposit/${d86e}/withdraw`, {});
  check('[86] (e) Tarik dini: ok, bunga hangus, kembali 100',
    r.status === 200 && r.data.matured === false && Math.abs(r.data.interest) < 0.01 && Math.abs(r.data.returned - 100) < 0.01,
    `status=${r.status} ${JSON.stringify(r.data)}`);
  const sE86b = (await D86.get('/api/me')).data.citizen;
  check('[86] (e) Tarik dini: emas kembali 5000', Math.abs(sE86b.gold - 5000) < 0.01, `gold=${sE86b.gold}`);
  // (f) Jatuh tempo + tick: deposito 50 emas 3 hari (bunga 0,5).
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 3, amount: 50 });
  check('[86] (f) Deposito emas 50/3 hari: ok, bunga 0,5', r.status === 200 && Math.abs(r.data.interest - 0.5) < 0.01, `status=${r.status}`);
  const d86f = r.data.id;
  db86.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d86f);
  await D86.get('/api/me'); // picu maybeTick -> processDueDeposits
  await sleep(500);
  const sF86 = (await D86.get('/api/me')).data.citizen;
  check('[86] (f) Setelah jatuh tempo + tick: emas 4950 + 50,5 = 5000,5', Math.abs(sF86.gold - 5000.5) < 0.01, `gold=${sF86.gold}`);
  const deps86 = await D86.get('/api/deposit');
  check('[86] (f) Deposito jatuh tempo berstatus matured',
    (deps86.data.deposits || []).some((x) => x.id === d86f && x.status === 'matured'));
  const notif86 = await D86.get('/api/notifications');
  check('[86] (f) Jatuh tempo: pemilik dapat notifikasi DEPOSIT',
    (notif86.data.notifications || []).some((n) => n.category === 'DEPOSIT'), `n=${(notif86.data.notifications || []).length}`);
  // (g) Bank pilihan: pindah ke Rakyat — deposito baru berbunga Rakyat,
  // deposito lama tetap di bank asal; transfer memakai bank pilihan.
  r = await D86.post('/api/transfer/bank', { bank: 'rakyat' });
  check('[86] (g) Ganti bank pilihan ke Rakyat: ok', r.status === 200 && r.data.bank?.id === 'rakyat', `status=${r.status}`);
  r = await D86.post('/api/deposit', { currency: 'gold', term_days: 30, amount: 100 });
  check('[86] (g) Deposito di Rakyat 30 hari: bunga 12,5% = 12,5',
    r.status === 200 && Math.abs(r.data.rate - 0.125) < 1e-9 && Math.abs(r.data.interest - 12.5) < 0.01 && r.data.bank?.id === 'rakyat',
    `status=${r.status} ${JSON.stringify(r.data)}`);
  const d86g = r.data.id;
  r = await D86.post('/api/transfer/bank', { bank: 'kilat' });
  check('[86] (g) Ganti bank pilihan ke Kilat: ok', r.status === 200 && r.data.bank?.id === 'kilat', `status=${r.status}`);
  const deps86g = await D86.get('/api/deposit');
  check('[86] (g) Deposito lama TETAP di bank Rakyat walau pemain pindah ke Kilat',
    (deps86g.data.deposits || []).some((x) => x.id === d86g && x.bank === 'rakyat' && x.status === 'active'));
  r = await D86.post('/api/transfer', { currency: 'gold', receiver_id: meR86.id, amount: 10, speed: 'kilat' });
  check('[86] (g) Transfer memakai bank pilihan Kilat: instan, fee 0,1',
    r.status === 200 && r.data.status === 'done' && Math.abs(r.data.fee - 0.1) < 0.01, `status=${r.status} fee=${r.data.fee}`);
  const sG86 = (await D86.get('/api/me')).data.citizen;
  const rG86 = (await R86.get('/api/me')).data.citizen;
  check('[86] (g) Transfer Kilat: pengirim emas 4900,5 − 10,1 = 4890,4', Math.abs(sG86.gold - 4890.4) < 0.01, `gold=${sG86.gold}`);
  check('[86] (g) Transfer Kilat: penerima emas 100 + 10 = 110', Math.abs(rG86.gold - 110) < 0.01, `gold=${rG86.gold}`);
  // (h) Pengawasan rekening — inspect memakai NOMOR PL (users.id, v7.0.42).
  const userD86 = (await D86.get('/api/me')).data.user;
  const userR86 = (await R86.get('/api/me')).data.user;
  const userX86 = (await X86.get('/api/me')).data.user;
  r = await K86.get('/api/law/inspect/' + userD86.id);
  check('[86] (h) KPK memeriksa rekening penabung: ok', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  // Negara 1 dinamai "Nusantara Baru" di [40] dan sejak v7.0.48 (bug #81)
  // nama itu BERTAHAN melewati restart server (dulu wipe migrasi me-resetnya
  // jadi NULL → tampil "Belum Dinamai").
  check('[86] (h) Hasil periksa: bank pilihan Kilat + saldo cocok + negara Nusantara Baru + plId = PL admin/CS',
    r.data.target?.username === 'deposito_86' && r.data.target?.bank?.id === 'kilat'
    && r.data.target?.country === 'Nusantara Baru'
    && Math.abs(r.data.target?.gold - sG86.gold) < 0.01 && Math.abs(r.data.target?.usd - sG86.usd) < 0.01
    && r.data.target?.plId === userD86.publicId,
    JSON.stringify(r.data.target));
  check('[86] (h) Hasil periksa: deposito Rakyat 30 hari terlihat',
    (r.data.deposits || []).some((x) => x.id === d86g && x.bank === 'rakyat'), `n=${(r.data.deposits || []).length}`);
  check('[86] (h) Hasil periksa: riwayat transfer keluar ke deposito_86_r terlihat + other_plId = PL penerima',
    (r.data.transfers || []).some((x) => x.direction === 'out' && x.other_name === 'deposito_86_r' && Math.abs(x.amount - 10) < 0.01 && x.other_plId === userR86.publicId),
    `n=${(r.data.transfers || []).length}`);
  r = await P86.get('/api/law/inspect/' + userD86.id);
  check('[86] (h) Petugas Pajak memeriksa rekening senegara: ok', r.status === 200, `status=${r.status}`);
  r = await O86.get('/api/law/inspect/' + userD86.id);
  check('[86] (h) Warga biasa memeriksa rekening: DITOLAK 403', r.status === 403, `status=${r.status}`);
  r = await K86.get('/api/law/inspect/' + userX86.id);
  check('[86] (h) KPK memeriksa warga negara lain: DITOLAK 400', r.status === 400, `status=${r.status}`);
  r = await K86.get('/api/law/inspect/999999');
  check('[86] (h) Periksa target tidak ada: 404', r.status === 404, `status=${r.status}`);
  r = await ADM.get('/api/law/inspect/' + userX86.id);
  check('[86] (h) ADMIN memeriksa warga negara lain: ok', r.status === 200, `status=${r.status}`);
  // (i) Audit log.
  const audit86 = await ADM.get('/api/law/inspections');
  const logged86 = (audit86.data.inspections || []).filter((x) => x.target_id === meD86.id || x.target_id === meX86.id);
  check('[86] (i) Audit log: pemeriksaan KPK + pajak + admin tercatat + target_plId = PL users.id',
    audit86.status === 200 && logged86.length >= 3
    && logged86.some((x) => x.inspector_kind === 'kpk' && x.target_id === meD86.id)
    && logged86.some((x) => x.inspector_kind === 'pajak' && x.target_id === meD86.id)
    && logged86.some((x) => x.inspector_kind === 'admin' && x.target_id === meX86.id)
    && logged86.some((x) => x.target_id === meD86.id && x.target_plId === userD86.publicId),
    `n=${logged86.length} ${JSON.stringify(logged86.map((x) => [x.inspector_kind, x.target_id, x.target_plId]))}`);
  r = await O86.get('/api/law/inspections');
  check('[86] (i) Audit log: warga biasa DITOLAK 403', r.status === 403, `status=${r.status}`);
  // (j) Panduan + versi.
  const guide86 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[86] (j) Panduan ekonomi-24 'Deposito Bank & Bank Pilihan' ada (total 262)",
    guide86.includes("id: 'ekonomi-24'") && (guide86.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide86.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const w86 = await (await fetch(BASE + '/api/world')).json();
  check('[86] (j) /api/world: versi 8.0.65', w86.version === EXPECTED_VERSION, `version=${w86.version}`);

  db86.close();

  console.log('\n[87] v7.0.38 — Pajak kendaraan mingguan: 3% nilai kendaraan, kurs tengah FX, bayar manual (Rupiah), jatuh tempo = terkunci');
  const db87 = new DatabaseSync(DB_PATH);
  // [40] menandai targetRegionId = Jakarta, tapi di titik ini Jakarta sudah
  // tak bernegara (country_id NULL) sehingga pajak tak punya kas tujuan —
  // pakai wilayah bernegara saat ini (ditentukan di awal seksi). Syarat
  // tambahan: negara itu TIDAK BOLEH punya pemilu OPEN — kalau tidak,
  // gate pemilu wajib (v7.0.31) memblokir semua POST warga uji (403)
  // sebelum sempat membeli/membayar (kejadian run-2: 21 gagal).
  const home87 = db87.prepare("SELECT id, country_id FROM regions WHERE country_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM elections WHERE country_id = regions.country_id AND status = 'open') ORDER BY id LIMIT 1").get();
  const targetRegion87 = home87.id;
  const targetCountry87 = home87.country_id;
  const mk87 = async (suffix, ip) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `w87_${suffix}@test.local`, password: 'rahasia123', username: `w87_${suffix}` });
    check(`[87] Daftar w87_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await C.get('/api/me')).data.citizen.id;
    db87.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 5, gold = 3000, usd = ? WHERE id = ?').run(targetRegion87, targetRegion87, toLocal(100000), id);
    return { C, id };
  };
  const V87 = await mk87('pajak', '127.0.0.87');
  const W87 = (await V87.C.get('/api/world')).data;
  check('[87] /api/world: versi 8.0.65', W87.version === EXPECTED_VERSION, `version=${W87.version}`);

  // (a) Beli kendaraan: minggu pertama pajak sudah termasuk.
  const tBuy87 = Date.now();
  r = await V87.C.post('/api/shop/car', {});
  check('[87] (a) Beli mobil 500 emas', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('[87] (a) Beli mobil: carTaxUntil ≈ beli + 7 hari',
    Math.abs(Number(r.data.carTaxUntil) - (tBuy87 + 7 * 86400000)) <= 120000, `carTaxUntil=${r.data.carTaxUntil}`);
  r = await V87.C.post('/api/shop/plane', {});
  check('[87] (a) Beli pesawat 2000 emas', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('[87] (a) Beli pesawat: planeTaxUntil ≈ beli + 7 hari',
    Math.abs(Number(r.data.planeTaxUntil) - (tBuy87 + 7 * 86400000)) <= 120000, `planeTaxUntil=${r.data.planeTaxUntil}`);
  r = await V87.C.get('/api/law/status');
  check('[87] (a) Status: carTaxUntil/planeTaxUntil > sekarang',
    Number(r.data.carTaxUntil) > Date.now() && Number(r.data.planeTaxUntil) > Date.now());
  check('[87] (a) Tanpa penawaran FX: kurs acuan 10 USD/emas, pajak mobil 150 USD/minggu (Rp2.745.000), pesawat 600 USD/minggu (Rp10.980.000)',
    r.data.goldFxRate === 10 && r.data.goldFxRateFallback === true
    && r.data.carTaxPerWeek === 150 && r.data.planeTaxPerWeek === 600
    && r.data.carValueUsd === 5000 && r.data.planeValueUsd === 20000,
    `rate=${r.data.goldFxRate} car=${r.data.carTaxPerWeek} plane=${r.data.planeTaxPerWeek}`);
  // (b) Bayar pajak: tarif + masuk kas negara. v7.0.48: pajak (acuan USD)
  // dibayar dalam unit lokal di kurs domisili — L87(X) = X USD lokal.
  const rate87 = db87.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(targetRegion87).exchange_rate;
  const L87 = (usd) => round2(usd * 18300 / rate87);
  const treasBefore87 = db87.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountry87).treasury_usd;
  const usdBefore87 = db87.prepare('SELECT usd FROM citizens WHERE id = ?').get(V87.id).usd;
  const carUntil87 = db87.prepare('SELECT car_tax_until FROM citizens WHERE id = ?').get(V87.id).car_tax_until;
  r = await V87.C.post('/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
  check('[87] (b) Bayar pajak mobil 1 minggu = 150 USD (Rp2.745.000)', r.status === 200 && r.data.ok && r.data.cost === 150, `status=${r.status} cost=${r.data.cost}`);
  check('[87] (b) Bayar mobil: paidUntil ≈ jatuh tempo lama + 7 hari',
    Math.abs(Number(r.data.paidUntil) - (carUntil87 + 7 * 86400000)) <= 120000, `paidUntil=${r.data.paidUntil}`);
  check('[87] (b) Bayar mobil: saldo −150, kas negara +150',
    Math.abs(db87.prepare('SELECT usd FROM citizens WHERE id = ?').get(V87.id).usd - (usdBefore87 - L87(150))) < 0.01
    && db87.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountry87).treasury_usd === treasBefore87 + 150);
  check('[87] (b) Pajak kendaraan tercatat di treasury_tx (kind pajak_kendaraan)',
    db87.prepare("SELECT COUNT(*) AS n FROM treasury_tx WHERE country_id = ? AND kind = 'pajak_kendaraan' AND amount = 150").get(targetCountry87).n === 1);
  r = await V87.C.post('/api/law/vehicle-tax/pay', { vehicle: 'plane', weeks: 2 });
  check('[87] (b) Bayar pajak pesawat 2 minggu = 1200 USD (Rp21.960.000)', r.status === 200 && r.data.ok && r.data.cost === 1200, `status=${r.status} cost=${r.data.cost}`);
  check('[87] (b) Bayar pesawat: kas negara +1200',
    // treasury_usd REAL: +150 lalu +1200 di SQL vs +1350 sekali di JS
    // bisa selisih 1 ulp di magnitudo besar (flake float keluarga [72]
    // — e2e fase 1 lolos, fase 2 gagal tanpa perubahan src/ sama sekali).
    // Toleransi 0,01 seperti cek saldo di atas; selisih nyata (>=1)
    // tetap tertangkap.
    Math.abs(db87.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(targetCountry87).treasury_usd - (treasBefore87 + 1350)) < 0.01);
  // (b2) Kurs tengah FX: pajak mengikuti pasar.
  const nowFx87 = Date.now();
  db87.prepare("INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, expires_at, created_at) VALUES (?,?,?,?,?,?)")
    .run(V87.id, 'sell', 14, 10, nowFx87 + 3600000, nowFx87);
  db87.prepare("INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, expires_at, created_at) VALUES (?,?,?,?,?,?)")
    .run(V87.id, 'buy', 10, 10, nowFx87 + 3600000, nowFx87);
  r = await V87.C.get('/api/law/status');
  check('[87] (b2) Kurs tengah FX: (14+10)/2 = 12 USD/emas, pajak mobil 180 USD/minggu',
    r.data.goldFxRate === 12 && r.data.goldFxRateFallback === false && r.data.carTaxPerWeek === 180 && r.data.planeTaxPerWeek === 720,
    `rate=${r.data.goldFxRate} car=${r.data.carTaxPerWeek} plane=${r.data.planeTaxPerWeek}`);
  r = await V87.C.post('/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
  check('[87] (b2) Bayar pajak mobil 1 minggu (kurs tengah 12) = 180 USD', r.status === 200 && r.data.cost === 180 && r.data.rate === 12 && r.data.rateFallback === false, `status=${r.status} cost=${r.data.cost} rate=${r.data.rate}`);
  db87.prepare('DELETE FROM fx_offers WHERE citizen_id = ?').run(V87.id);
  r = await V87.C.get('/api/law/status');
  check('[87] (b2) Tanpa penawaran: kurs kembali ke acuan 10 USD/emas',
    r.data.goldFxRate === 10 && r.data.goldFxRateFallback === true && r.data.carTaxPerWeek === 150, `rate=${r.data.goldFxRate} car=${r.data.carTaxPerWeek}`);
  // (c) Validasi bayar.
  r = await V87.C.post('/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 0 });
  check('[87] (c) Bayar 0 minggu DITOLAK (400)', r.status === 400, `status=${r.status}`);
  r = await V87.C.post('/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 13 });
  check('[87] (c) Bayar 13 minggu DITOLAK (400, maks 12)', r.status === 400, `status=${r.status}`);
  // (d) Kunci: jatuh tempo → travel kendaraan ditolak; tiket tetap bisa.
  const jkt87 = db87.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
  db87.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(jkt87, V87.id);
  const regions87 = (await V87.C.get('/api/regions')).data.regions || [];
  const myIsland87 = regions87.find((x) => x.id === jkt87)?.island;
  const same87 = regions87.find((x) => x.id !== jkt87 && x.island === myIsland87);
  const other87 = regions87.find((x) => x.island !== myIsland87);
  check('[87] (d) Ada wilayah satu pulau + pulau lain', !!same87 && !!other87, `sama=${same87?.name} lain=${other87?.name}`);
  db87.prepare('UPDATE citizens SET car_tax_until = ?, plane_tax_until = ? WHERE id = ?').run(Date.now() - 1000, Date.now() - 1000, V87.id);
  r = await V87.C.post('/api/regions/travel', { region_id: same87.id, mode: 'mobil' });
  check('[87] (d) Pajak mobil jatuh tempo: travel mobil DITOLAK 400 (pesan pajak Rp2.745.000/minggu)',
    r.status === 400 && String(r.data.error || '').includes('Pajak') && String(r.data.error || '').includes('Rp2.745.000'), `status=${r.status} ${r.data.error || ''}`);
  r = await V87.C.post('/api/regions/travel', { region_id: other87.id, mode: 'pesawat' });
  check('[87] (d) Pajak pesawat jatuh tempo: travel pesawat DITOLAK 400 (pesan pajak Rp10.980.000/minggu)',
    r.status === 400 && String(r.data.error || '').includes('Pajak') && String(r.data.error || '').includes('Rp10.980.000'), `status=${r.status} ${r.data.error || ''}`);
  // Tiket biasa tetap bisa (beri 5 Tiket dulu — warga baru tidak punya).
  const tiket87 = db87.prepare("SELECT id FROM commodities WHERE name = 'Tiket'").get();
  db87.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(V87.id, tiket87.id, 5, 5);
  r = await V87.C.post('/api/regions/travel', { region_id: same87.id });
  check('[87] (d) Tiket biasa TETAP bisa saat pajak kendaraan jatuh tempo',
    r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db87.prepare('UPDATE citizens SET travel_to_region_id = NULL, travel_arrives_at = 0, region_id = ? WHERE id = ?').run(jkt87, V87.id);
  // (e) Bayar telat → perpanjangan dari sekarang + travel mobil berhasil.
  r = await V87.C.post('/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
  check('[87] (e) Bayar telat berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('[87] (e) Bayar telat: paidUntil ≈ sekarang + 7 hari',
    Math.abs(Number(r.data.paidUntil) - (Date.now() + 7 * 86400000)) <= 120000, `paidUntil=${r.data.paidUntil}`);
  r = await V87.C.post('/api/shop/fuel', { kind: 'bensin', qty: 10 });
  check('[87] (e) Beli 10 Bensin = Rp100.000', r.status === 200 && Math.abs(r.data.cost * 18300 - 100000) < 0.01, `cost=${r.data.cost}`);
  r = await V87.C.post('/api/regions/travel', { region_id: same87.id, mode: 'mobil' });
  check('[87] (e) Setelah bayar: travel mobil BERHASIL', r.status === 200 && r.data.mode === 'mobil', `status=${r.status} ${r.data.error || ''}`);
  // (f) Panduan hukum-10 ada (total 250).
  const guide87 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[87] (f) Panduan hukum-10 'Pajak kendaraan' ada (total 262)",
    guide87.includes("id: 'hukum-10'") && (guide87.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide87.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  db87.close();

  console.log('\n[85] v7.0.43 — Tabel konversi mata uang daerah di halaman wilayah (1 JWRp = … RRp / Rp)');
  // Data yang dibutuhkan klien untuk blok 🔁 KONVERSI di panel MATA UANG
  // DAERAH (#/region/:id): /api/currencies (kode + kurs semua wilayah)
  // dan /api/regions/:id (kode + kurs wilayah ini) harus sepakat; rasio
  // antar mata uang = kurs_A ÷ kurs_B (1 unit A = rateA/rateB unit B).
  const T85 = new Client();
  T85.extraHeaders = { 'X-Forwarded-For': '127.0.0.85' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await T85.post('/api/auth/register', { email: 'konversi85@test.local', password: 'rahasia123', username: 'konversi_85' });
  check('[85] (a) Daftar konversi_85', r.status === 200 && r.data.ok, `status=${r.status}`);
  let curs85 = [];
  for (let i = 0; i < 50; i++) {
    const cur = await T85.get('/api/currencies');
    curs85 = cur.data.currencies || [];
    if (curs85.length === 17 && curs85.every((c) => c.code && Number(c.rate) > 0)) break;
    await sleep(200);
  }
  check('[85] (a) GET /api/currencies: 17 wilayah, semua punya kode + kurs > 0 (data blok konversi)',
    curs85.length === 17 && curs85.every((c) => c.code && Number(c.rate) > 0),
    `n=${curs85.length} tanpaKode=${curs85.filter((c) => !c.code).length}`);
  check('[85] (a) GET /api/currencies: kode unik (17 kode berbeda — kunci urut blok konversi)',
    new Set(curs85.map((c) => c.code)).size === 17,
    curs85.map((c) => c.code).join(','));
  // (b) Matematika rasio antar mata uang (contoh pemilik: 1 JWRp = … RRp).
  const jw85 = curs85.find((c) => c.regionName === 'Jawa Barat');
  const rr85 = curs85.find((c) => c.regionName === 'Kepulauan Riau');
  const round2_85 = (n) => Math.round(n * 100) / 100;
  check('[85] (b) Jawa Barat = JWRp, Kepulauan Riau = RRp (contoh pemilik)',
    jw85?.code === 'JWRp' && rr85?.code === 'RRp', `JWRp=${jw85?.code} RRp=${rr85?.code}`);
  {
    const ratio = jw85.rate / rr85.rate; // 1 JWRp = ratio RRp
    const back = ratio * rr85.rate; // bolak-balik harus kembali ke kurs JWRp
    check('[85] (b) 1 JWRp = kurs_JWRp ÷ kurs_RRp RRp (2 desimal; arah benar bila kurs beda)',
      round2_85(ratio) > 0 && (Math.abs(jw85.rate - rr85.rate) < 0.005
        || Math.abs(round2_85(ratio) - round2_85(rr85.rate / jw85.rate)) > 0.001),
      `1 JWRp = ${round2_85(ratio)} RRp (kurs ${jw85.rate} ÷ ${rr85.rate})`);
    check('[85] (b) Bolak-balik: (1 JWRp dalam RRp) × kurs_RRp ≈ kurs_JWRp',
      Math.abs(back - jw85.rate) < 0.0001, `bolak-balik=${back} kurs=${jw85.rate}`);
    // Rasio semua pasangan terdefinisi (kurs > 0) — klien tidak membagi nol.
    const bad85 = [];
    for (const a of curs85) for (const b of curs85) {
      if (a.regionId === b.regionId) continue;
      const v = a.rate / b.rate;
      if (!Number.isFinite(v) || v <= 0) bad85.push(`${a.code}/${b.code}`);
    }
    check('[85] (b) Rasio semua pasangan wilayah terdefinisi (terhingga, > 0)',
      bad85.length === 0, bad85.join('; ') || '16×17 rasio OK');
  }
  // (c) /api/regions/:id sepakat dengan /api/currencies untuk wilayah itu.
  const me85 = (await T85.get('/api/me')).data;
  const home85 = me85.citizen.home_region_id;
  const reg85 = (await T85.get('/api/regions/' + home85)).data.region;
  const curHome85 = curs85.find((c) => c.regionId === home85);
  check('[85] (c) /api/regions/:id: kode + kurs wilayah domisili = entri /api/currencies yang sama',
    reg85?.currency_code === curHome85?.code && Number(reg85?.exchange_rate) === Number(curHome85?.rate),
    `region=${reg85?.currency_code}/${reg85?.exchange_rate} currencies=${curHome85?.code}/${curHome85?.rate}`);
  check('[85] (c) /api/regions/:id: baris Rp (1 KODE = Rp kurs) tetap ada datanya',
    !!reg85?.currency_code && Number(reg85?.exchange_rate) > 0,
    `1 ${reg85?.currency_code} = Rp${reg85?.exchange_rate}`);

  console.log('\n[88] v7.0.42 — PL-ID modul hukum konsisten dengan users.id (fix #78)');
  const db88 = new DatabaseSync(DB_PATH);
  // (a) Paksa users.id ≠ citizens.id: satu baris users tanpa warga.
  // Semua pemain yang daftar sesudahnya punya users.id lebih besar dari
  // citizens.id-nya — persis kondisi live yang memunculkan bug #78
  // (GUMINTANG PL-000473 di admin/CS tapi PL-000466 di modul hukum).
  // created_at wajib diisi (kolom NOT NULL tanpa default).
  db88.prepare("INSERT INTO users (email, username, pass_hash, created_at) VALUES ('gap88@test.local', 'gap_88', 'x', ?)").run(Date.now());
  // Wilayah bernegara TANPA pemilu open (gate pemilu wajib v7.0.31
  // memblokir POST bila ada pemilu open — pola [87]).
  const home88 = db88.prepare("SELECT id, country_id FROM regions WHERE country_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM elections WHERE country_id = regions.country_id AND status = 'open') ORDER BY id LIMIT 1").get();
  const mk88 = async (suffix, ip) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `w88_${suffix}@test.local`, password: 'rahasia123', username: `w88_${suffix}` });
    check(`[88] Daftar w88_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const me = (await C.get('/api/me')).data;
    db88.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, gold = 5000, usd = 100000 WHERE id = ?').run(home88.id, home88.id, me.citizen.id);
    return { C, citizen: me.citizen, user: me.user };
  };
  const K88 = await mk88('kpk', '127.0.113.193');
  const T88 = await mk88('target', '127.0.113.194');
  const R88 = await mk88('penerima', '127.0.113.195');
  check('[88] (a) users.id ≠ citizens.id untuk pemain baru (selisih seragam)',
    T88.user.id !== T88.citizen.id && K88.user.id !== K88.citizen.id
    && (T88.user.id - T88.citizen.id) === (K88.user.id - K88.citizen.id)
    && (R88.user.id - R88.citizen.id) === (K88.user.id - K88.citizen.id),
    `kpk user=${K88.user.id} citizen=${K88.citizen.id}; target user=${T88.user.id} citizen=${T88.citizen.id}; penerima user=${R88.user.id} citizen=${R88.citizen.id}`);
  // (b) KPK melamar lowongan Agen KPK di wilayah target (pola [86] (c)).
  db88.prepare('UPDATE citizens SET level = 5 WHERE id = ?').run(K88.citizen.id);
  const jobs88 = await K88.C.get('/api/jobs');
  const kpkJob88 = (jobs88.data.jobs || []).find((j) => j.region_id === home88.id && j.kind === 'kpk');
  check('[88] (b) Ada lowongan Agen KPK di wilayah target', !!kpkJob88, `n=${(jobs88.data.jobs || []).length}`);
  r = await K88.C.post('/api/jobs/apply', { job_id: kpkJob88?.id });
  check('[88] (b) w88_kpk melamar Agen KPK', r.status === 200 && r.data.ok, `status=${r.status}`);
  const stK88 = await K88.C.get('/api/law/status');
  check('[88] (b) Status hukum w88_kpk = kpk', stK88.data.jobKind === 'kpk', `jobKind=${stK88.data.jobKind}`);
  // (c) Target transfer 10 emas ke penerima (kecepatan kilat, instan).
  r = await T88.C.post('/api/transfer/bank', { bank: 'kilat' });
  check('[88] (c) Target ganti bank pilihan ke Kilat: ok', r.status === 200 && r.data.bank?.id === 'kilat', `status=${r.status}`);
  r = await T88.C.post('/api/transfer', { currency: 'gold', receiver_id: R88.citizen.id, amount: 10, speed: 'kilat' });
  check('[88] (c) Transfer 10 emas ke penerima: instan', r.status === 200 && r.data.status === 'done', `status=${r.status}`);
  // (d) Inspect dengan NOMOR PL (users.id) → pemain yang benar + plId sama dengan profil.
  const profT88 = (await K88.C.get('/api/profile/w88_target')).data.profile;
  r = await K88.C.get('/api/law/inspect/' + T88.user.id);
  check('[88] (d) Inspect nomor PL target: ok + username benar',
    r.status === 200 && r.data.target?.username === 'w88_target', `status=${r.status} ${JSON.stringify(r.data.target)}`);
  check('[88] (d) target.plId SAMA dengan publicId profil (PL admin/CS)',
    r.data.target?.plId === T88.user.publicId && r.data.target?.plId === profT88.publicId,
    `plId=${r.data.target?.plId} profil=${profT88.publicId} me=${T88.user.publicId}`);
  check('[88] (d) Transfer keluar: other_plId SAMA dengan publicId penerima',
    (r.data.transfers || []).some((x) => x.direction === 'out' && x.other_name === 'w88_penerima' && x.other_plId === R88.user.publicId),
    `n=${(r.data.transfers || []).length} ${JSON.stringify((r.data.transfers || []).map((x) => [x.other_name, x.other_plId]))}`);
  // (e) Semantik lama SUDAH TIDAK berlaku: angka citizens.id kini dibaca
  // sebagai nomor PL — hasilnya pemilik users.id itu (atau 404 bila
  // users.id itu milik baris tanpa warga). Yang pasti: BUKAN target.
  const owner88 = db88.prepare('SELECT username FROM users WHERE id = ?').get(T88.citizen.id);
  r = await K88.C.get('/api/law/inspect/' + T88.citizen.id);
  check('[88] (e) Inspect angka citizens.id dibaca sebagai nomor PL (bukan target)',
    owner88
      ? (r.status === 200 && r.data.target?.username === owner88.username && r.data.target?.username !== 'w88_target')
      : r.status === 404,
    `status=${r.status} owner=${owner88?.username} target=${r.data.target?.username}`);
  // (f) Audit log: plId pemeriksa + target memakai users.id.
  const audit88 = await ADM.get('/api/law/inspections');
  const logged88 = (audit88.data.inspections || []).filter((x) => x.target_id === T88.citizen.id);
  check('[88] (f) Audit log: target_plId + inspector_plId = publicId users.id',
    audit88.status === 200 && logged88.some((x) => x.target_plId === T88.user.publicId && x.inspector_plId === K88.user.publicId),
    `n=${logged88.length} ${JSON.stringify(logged88.map((x) => [x.inspector_kind, x.target_plId, x.inspector_plId]))}`);
  r = await K88.C.get('/api/law/inspect/999999');
  check('[88] (f) Periksa PL tidak ada: 404', r.status === 404, `status=${r.status}`);
  // (g) Versi.
  const w88 = await (await fetch(BASE + '/api/world')).json();
  check('[88] (g) /api/world: versi 8.0.65', w88.version === EXPECTED_VERSION, `version=${w88.version}`);

  // [89] v7.0.48 — Sensus: TERKAYA tampil dalam mata uang daerah pemain.
  console.log('\n[89] v7.0.48 — Sensus TERKAYA dalam mata uang daerah masing-masing pemain');
  const db89 = new DatabaseSync(DB_PATH);
  const jkt89 = db89.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get();
  const jbr89 = db89.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get();
  db89.prepare("UPDATE regions SET currency_code = 'JRp', exchange_rate = 2 WHERE id = ?").run(jkt89.id);
  db89.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.5 WHERE id = ?").run(jbr89.id);
  const mk89 = async (suffix, ip, gold, homeRegion) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `kaya88_${suffix}@test.local`, password: 'rahasia123', username: `kaya88_${suffix}` });
    check(`[89] Daftar kaya88_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await C.get('/api/me')).data.citizen.id;
    db89.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, gold = ?, usd = ? WHERE id = ?').run(homeRegion, homeRegion, gold, 1000, id);
    return { C, id };
  };
  // Emas besar supaya ketiganya pasti 3 teratas (DB e2e sudah berisi
  // banyak warga kaya dari seksi sebelumnya).
  const K89a = await mk89('jkt', '127.0.0.88', 9000000, jkt89.id);
  const K89b = await mk89('jbr', '127.0.0.89', 8000000, jbr89.id);
  const K89c = await mk89('non', '127.0.0.90', 7000000, 9999);
  const W89 = (await K89a.C.get('/api/world')).data;
  check('[89] /api/world: versi 8.0.65', W89.version === EXPECTED_VERSION, `version=${W89.version}`);

  r = await K89a.C.get('/api/census');
  check('[89] GET /api/census: 200 + 6 ranking', r.status === 200
    && Array.isArray(r.data.richest) && Array.isArray(r.data.strongest) && Array.isArray(r.data.press)
    && Array.isArray(r.data.nightOwls) && Array.isArray(r.data.workers) && Array.isArray(r.data.traders),
    `status=${r.status} keys=${Object.keys(r.data || {}).join(',')}`);
  const rich89 = r.data.richest || [];
  check('[89] richest: urutan tetap (emas) jkt > jbr > non',
    rich89[0]?.username === 'kaya88_jkt' && rich89[1]?.username === 'kaya88_jbr' && rich89[2]?.username === 'kaya88_non',
    `top3=${rich89.slice(0, 3).map((x) => x.username).join(',')}`);
  check('[89] richest[0] kaya88_jkt: curCode JRp + curRate 2',
    rich89[0]?.curCode === 'JRp' && rich89[0]?.curRate === 2, `curCode=${rich89[0]?.curCode} curRate=${rich89[0]?.curRate}`);
  check('[89] richest[1] kaya88_jbr: curCode JWRp + curRate 1.5',
    rich89[1]?.curCode === 'JWRp' && rich89[1]?.curRate === 1.5, `curCode=${rich89[1]?.curCode} curRate=${rich89[1]?.curRate}`);
  check('[89] richest[2] kaya88_non: curCode/curRate null (tanpa wilayah)',
    rich89[2]?.curCode === null && rich89[2]?.curRate === null, `curCode=${rich89[2]?.curCode} curRate=${rich89[2]?.curRate}`);
  check('[89] richest: usd tetap apa adanya (konversi hanya tampilan)',
    rich89[0]?.usd === 1000 && rich89[1]?.usd === 1000 && rich89[2]?.usd === 1000,
    `usd=${rich89.slice(0, 3).map((x) => x.usd).join(',')}`);

  console.log('\n[90] v7.0.48 — Pemilu parlemen kosong bisa diisi partai negara lain');
  // (a) Setup: 3 negara baru (Kosongraya + Isiraya + Luaraya), pemilu
  // parlemen Kosongraya OPEN 0 kandidat. Bebaskan paksa 2 wilayah
  // merdeka supaya deterministik (pola [83]).
  const db90pre = new DatabaseSync(DB_PATH);
  const free90ids = db90pre.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL ORDER BY id ASC LIMIT 2').all().map((x) => x.id);
  for (const rid of free90ids) db90pre.prepare("UPDATE regions SET country_id = NULL, controller = 'bebas', controller_id = NULL WHERE id = ?").run(rid);
  db90pre.close();
  const K90A = new Client();
  K90A.extraHeaders = { 'X-Forwarded-For': '127.0.113.197' };
  r = await K90A.post('/api/auth/register', { email: 'kosong90@test.local', password: 'rahasia123', username: 'ketua_kosong90' });
  check('[90] (a) Daftar ketua_kosong90', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meKA0 = (await K90A.get('/api/me')).data?.citizen || {};
  const db90a = new DatabaseSync(DB_PATH);
  const aRegion90 = db90a.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id ASC LIMIT 1').get()?.id;
  check('[90] (a) Ada wilayah merdeka untuk Kosongraya', !!aRegion90, `region=${aRegion90}`);
  db90a.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(aRegion90, aRegion90, meKA0.id);
  db90a.close();
  r = await K90A.post('/api/countries', { name: 'Kosongraya', ideology: 'Konservatisme', system: 'presidensial' });
  check('[90] (a) ketua_kosong90 mendirikan negara Kosongraya', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const kosongCountry90 = r.data.countryId;
  r = await K90A.post('/api/parties', { name: 'Partai Kosong', tag: 'KSG90', ideology: 'Konservatif', type: 'open' });
  check('[90] (a) ketua_kosong90 mendirikan Partai Kosong', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const kosongParty90 = r.data.partyId;
  const db90b = new DatabaseSync(DB_PATH);
  const parlA90 = db90b.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(kosongCountry90);
  check('[90] (a) Pemilu parlemen Kosongraya terjadwal otomatis', !!parlA90, `election=${parlA90?.id}`);
  db90b.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parlA90.id);
  db90b.close();
  const W90A = new Client();
  W90A.extraHeaders = { 'X-Forwarded-For': '127.0.113.198' };
  r = await W90A.post('/api/auth/register', { email: 'warga90a@test.local', password: 'rahasia123', username: 'warga_kosong90' });
  check('[90] (a) Daftar warga_kosong90', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meWA0 = (await W90A.get('/api/me')).data?.citizen || {};
  const db90c = new DatabaseSync(DB_PATH);
  db90c.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(aRegion90, aRegion90, meWA0.id);
  db90c.close();
  const K90B = new Client();
  K90B.extraHeaders = { 'X-Forwarded-For': '127.0.113.199' };
  r = await K90B.post('/api/auth/register', { email: 'isi90@test.local', password: 'rahasia123', username: 'ketua_isi90' });
  check('[90] (a) Daftar ketua_isi90', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meKB0 = (await K90B.get('/api/me')).data?.citizen || {};
  const db90d = new DatabaseSync(DB_PATH);
  const bRegion90 = db90d.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? ORDER BY id ASC LIMIT 1').get(aRegion90)?.id;
  check('[90] (a) Ada wilayah merdeka untuk Isiraya', !!bRegion90, `region=${bRegion90}`);
  db90d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(bRegion90, bRegion90, meKB0.id);
  db90d.close();
  r = await K90B.post('/api/countries', { name: 'Isiraya', ideology: 'Konservatisme', system: 'presidensial' });
  check('[90] (a) ketua_isi90 mendirikan negara Isiraya', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  r = await K90B.post('/api/parties', { name: 'Partai Isi', tag: 'ISI90', ideology: 'Konservatif', type: 'open' });
  check('[90] (a) ketua_isi90 mendirikan Partai Isi', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const isiParty90 = r.data.partyId;
  const K90C = new Client();
  K90C.extraHeaders = { 'X-Forwarded-For': '127.0.113.200' };
  r = await K90C.post('/api/auth/register', { email: 'luar90@test.local', password: 'rahasia123', username: 'ketua_luar90' });
  check('[90] (a) Daftar ketua_luar90', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meKC0 = (await K90C.get('/api/me')).data?.citizen || {};
  const db90e = new DatabaseSync(DB_PATH);
  const cRegion90 = db90e.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? AND id <> ? ORDER BY id ASC LIMIT 1').get(aRegion90, bRegion90)?.id;
  check('[90] (a) Ada wilayah merdeka untuk Luaraya', !!cRegion90, `region=${cRegion90}`);
  db90e.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(cRegion90, cRegion90, meKC0.id);
  db90e.close();
  r = await K90C.post('/api/countries', { name: 'Luaraya', ideology: 'Konservatisme', system: 'presidensial' });
  check('[90] (a) ketua_luar90 mendirikan negara Luaraya', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  r = await K90C.post('/api/parties', { name: 'Partai Luar', tag: 'LUAR90', ideology: 'Konservatif', type: 'open' });
  check('[90] (a) ketua_luar90 mendirikan Partai Luar', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  // (b) Pemilu KOSONG: warga Kosongraya tidak diblokir pemilu-wajib
  // (pengecualian v7.0.31 — sudah dites di pemilu-wajib-dom (8)).
  const meWA1 = (await W90A.get('/api/me')).data;
  check('[90] (b) Pemilu 0 kandidat: mustVote warga Kosongraya null', meWA1.mustVote === null, JSON.stringify(meWA1.mustVote));
  r = await W90A.post('/api/claim');
  check('[90] (b) Pemilu 0 kandidat: POST /api/claim warga Kosongraya 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (c) Discovery: GET /api/elections/empty menampilkan pemilu Kosongraya
  // untuk ketua asing, tapi bukan untuk warga negara itu sendiri.
  const empty90 = await K90B.get('/api/elections/empty');
  check('[90] (c) GET /api/elections/empty: pemilu Kosongraya tampil untuk ketua Isiraya',
    empty90.status === 200 && (empty90.data.elections || []).some((x) => x.id === parlA90.id && x.country_id === kosongCountry90),
    `status=${empty90.status} n=${(empty90.data.elections || []).length}`);
  const emptyA90 = await W90A.get('/api/elections/empty');
  check('[90] (c) GET /api/elections/empty: pemilu negara sendiri TIDAK tampil',
    emptyA90.status === 200 && !(emptyA90.data.elections || []).some((x) => x.id === parlA90.id),
    `n=${(emptyA90.data.elections || []).length}`);
  // (d) Ketua asing BOLEH daftar ke pemilu 0 kandidat.
  r = await K90B.post(`/api/elections/${parlA90.id}/register-party`, {});
  check('[90] (d) Ketua Isiraya daftar ke pemilu Kosongraya (0 kandidat): 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (e) Setelah terisi: ketua asing lain DITOLAK; ketua senegara tetap boleh.
  r = await K90C.post(`/api/elections/${parlA90.id}/register-party`, {});
  check('[90] (e) Ketua Luaraya daftar setelah terisi (1 kandidat): DITOLAK 400', r.status === 400 && (r.data.error || '').includes('bukan dari negaramu'), `status=${r.status} ${r.data.error || ''}`);
  r = await K90A.post(`/api/elections/${parlA90.id}/register-party`, {});
  check('[90] (e) Ketua Kosongraya (senegara) daftar setelah terisi: 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (f) Daftar vote negara Kosongraya menampilkan partai pengisi; pemilu
  // kosong hilang dari /api/elections/empty setelah terisi.
  const elA90 = await W90A.get('/api/elections');
  const parlA90view = (elA90.data.elections || []).find((x) => x.id === parlA90.id);
  check('[90] (f) GET /api/elections warga Kosongraya: Partai Isi tampil di daftar vote',
    !!parlA90view && (parlA90view.parties || []).some((p) => p.id === isiParty90),
    `parties=${JSON.stringify((parlA90view?.parties || []).map((p) => p.name))}`);
  const empty90b = await K90B.get('/api/elections/empty');
  check('[90] (f) GET /api/elections/empty setelah terisi: pemilu Kosongraya hilang',
    !(empty90b.data.elections || []).some((x) => x.id === parlA90.id), `n=${(empty90b.data.elections || []).length}`);
  // (g) Warga Kosongraya kini wajib memilih (pemilu terisi) + bisa vote
  // partai pengisi.
  const meWA2 = (await W90A.get('/api/me')).data;
  check('[90] (g) Setelah terisi: mustVote warga Kosongraya terisi 1 pemilu parlemen',
    Array.isArray(meWA2.mustVote?.elections) && meWA2.mustVote.elections.length === 1 && meWA2.mustVote.elections[0].id === parlA90.id,
    JSON.stringify(meWA2.mustVote));
  r = await W90A.post(`/api/elections/${parlA90.id}/vote`, { party_id: isiParty90 });
  check('[90] (g) Warga Kosongraya vote Partai Isi: 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (f2) Daftar kosong membedakan negara tanpa nama (bug WNF, v7.0.52):
  // Isiraya + Luaraya dibuat tanpa nama (NULL) + pemilunya dibuka (masih
  // 0 kandidat) → GET /api/elections/empty harus menampilkan keduanya
  // dengan label berbeda "Belum Dinamai (<wilayah>)", bukan dua baris
  // identik "Belum Dinamai".
  const db90f = new DatabaseSync(DB_PATH);
  const isiCountry90 = db90f.prepare('SELECT country_id FROM regions WHERE id = ?').get(bRegion90)?.country_id;
  const luarCountry90 = db90f.prepare('SELECT country_id FROM regions WHERE id = ?').get(cRegion90)?.country_id;
  const parlB90 = db90f.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(isiCountry90);
  const parlC90 = db90f.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(luarCountry90);
  check('[90] (f2) Pemilu parlemen Isiraya + Luaraya terjadwal', !!parlB90 && !!parlC90, `isi=${parlB90?.id} luar=${parlC90?.id}`);
  db90f.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id IN (?, ?)").run(Date.now() - 3600000, Date.now() + 3600000, parlB90.id, parlC90.id);
  db90f.prepare('UPDATE country SET name = NULL WHERE id IN (?, ?)').run(isiCountry90, luarCountry90);
  const isiRegionName90 = db90f.prepare('SELECT name FROM regions WHERE id = ?').get(bRegion90)?.name;
  const luarRegionName90 = db90f.prepare('SELECT name FROM regions WHERE id = ?').get(cRegion90)?.name;
  db90f.close();
  const emptyF2 = await K90A.get('/api/elections/empty');
  check('[90] (f2) GET /api/elections/empty: Isiraya tanpa nama tampil "Belum Dinamai (<wilayah>)"',
    (emptyF2.data.elections || []).some((x) => x.id === parlB90.id && x.country_name === `Belum Dinamai (${isiRegionName90})`),
    `rows=${JSON.stringify((emptyF2.data.elections || []).map((x) => x.country_name))}`);
  check('[90] (f2) GET /api/elections/empty: Luaraya tanpa nama tampil "Belum Dinamai (<wilayah>)"',
    (emptyF2.data.elections || []).some((x) => x.id === parlC90.id && x.country_name === `Belum Dinamai (${luarRegionName90})`),
    `rows=${JSON.stringify((emptyF2.data.elections || []).map((x) => x.country_name))}`);
  check('[90] (f2) Kedua label negara tanpa nama BERBEDA (tidak identik)',
    isiRegionName90 !== luarRegionName90
    && (emptyF2.data.elections || []).filter((x) => (x.country_name || '').startsWith('Belum Dinamai')).length >= 2,
    `isi=${isiRegionName90} luar=${luarRegionName90}`);
  // Kembalikan nama supaya seksi berikutnya tidak kena negara tanpa nama.
  const db90f2 = new DatabaseSync(DB_PATH);
  db90f2.prepare("UPDATE country SET name = 'Isiraya' WHERE id = ?").run(isiCountry90);
  db90f2.prepare("UPDATE country SET name = 'Luaraya' WHERE id = ?").run(luarCountry90);
  db90f2.close();
  // (d2) Ketua yang kewarganegaraannya BEDA dari wilayah partainya BISA
  // daftar ke pemilu negara wilayah partainya (bug WNF, v7.0.52): ketua
  // baru mendirikan Partai Beda di wilayah Isiraya, lalu pindah
  // kewarganegaraan ke Luaraya (home_region_id) — partainya tetap
  // Isiraya. Pemilu Isiraya sudah terisi 1 kandidat (Partai Isi) → kode
  // lama menolak 400 (ketua "asing"), kode baru 200 (partai senegara).
  const K90D = new Client();
  K90D.extraHeaders = { 'X-Forwarded-For': '127.0.0.201' };
  r = await K90D.post('/api/auth/register', { email: 'beda90@test.local', password: 'rahasia123', username: 'ketua_beda90' });
  check('[90] (d2) Daftar ketua_beda90', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meKD0 = (await K90D.get('/api/me')).data?.citizen || {};
  const db90g = new DatabaseSync(DB_PATH);
  db90g.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(bRegion90, bRegion90, meKD0.id);
  db90g.close();
  r = await K90D.post('/api/parties', { name: 'Partai Beda', tag: 'BEDA90', ideology: 'Konservatif', type: 'open' });
  check('[90] (d2) ketua_beda90 mendirikan Partai Beda (wilayah Isiraya)', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const bedaParty90 = r.data.partyId;
  const db90h = new DatabaseSync(DB_PATH);
  db90h.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(cRegion90, cRegion90, meKD0.id);
  db90h.close();
  r = await K90B.post(`/api/elections/${parlB90.id}/register-party`, {});
  check('[90] (d2) Ketua Isiraya daftar ke pemilu Isiraya (terisi 1): 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await K90D.post(`/api/elections/${parlB90.id}/register-party`, {});
  check('[90] (d2) Ketua beda-kewarganegaraan daftar ke pemilu negara partainya (terisi): 200 + countryName Isiraya',
    r.status === 200 && r.data.ok && r.data.countryName === 'Isiraya', `status=${r.status} ${JSON.stringify(r.data)}`);
  // (e2) Setelah daftar asing, GET /api/elections menampilkan pemilu itu
  // ke ketua (flag registeredParty) — sebelumnya tidak terlihat.
  const elD90 = await K90D.get('/api/elections');
  const parlB90view = (elD90.data.elections || []).find((x) => x.id === parlB90.id);
  check('[90] (e2) GET /api/elections ketua_beda90: pemilu Isiraya tampil + registeredParty + Partai Beda di daftar vote',
    !!parlB90view && parlB90view.registeredParty === true && (parlB90view.parties || []).some((p) => p.id === bedaParty90),
    `registeredParty=${parlB90view?.registeredParty} parties=${JSON.stringify((parlB90view?.parties || []).map((p) => p.name))}`);
  const elC90 = await K90C.get('/api/elections');
  check('[90] (e2) GET /api/elections ketua_luar90: pemilu Isiraya TIDAK tampil (bukan partainya)',
    !(elC90.data.elections || []).some((x) => x.id === parlB90.id),
    `n=${(elC90.data.elections || []).length}`);
  // (h) Panduan + versi.
  const guide90 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[90] (h) Panduan politik-19 'Pemilu parlemen kosong bisa diisi partai negara lain' ada (total 262)",
    guide90.includes("id: 'politik-19'") && (guide90.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide90.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const w90 = await (await fetch(BASE + '/api/world')).json();
  check('[90] (h) /api/world: versi 8.0.65', w90.version === EXPECTED_VERSION, `version=${w90.version}`);


  console.log('\n[91] v7.0.48 — Uang daerah sebagai mata uang pegangan: saldo lokal, transfer via Rp, pindah konversi, kurs bergerak');
  // Jakarta kurs 2 (JRp) + Jawa Barat kurs 1,5 (JWRp) sudah disetel [89].
  const db91 = new DatabaseSync(DB_PATH);
  const mk91 = async (suffix, ip, homeRegion, usdLocal) => {
    const C = new Client(); C.extraHeaders = { 'X-Forwarded-For': ip };
    const rr = await C.post('/api/auth/register', { email: `uang91_${suffix}@test.local`, password: 'rahasia123', username: `uang91_${suffix}` });
    check(`[91] Daftar uang91_${suffix}`, rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const id = (await C.get('/api/me')).data.citizen.id;
    db91.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, usd = ? WHERE id = ?').run(homeRegion, homeRegion, usdLocal, id);
    return { C, id };
  };
  const A91 = await mk91('a', '127.0.0.91', jkt89.id, 10000000); // Jakarta, JRp, kurs 2
  const B91 = await mk91('b', '127.0.0.92', jbr89.id, 1000000); // Jawa Barat, JWRp, kurs 1,5
  // Transfer butuh kewarganegaraan (getMyCountry): wilayah [89] belum
  // punya negara — beri keduanya sebuah negara yang sudah ada.
  const anyCountry91 = db91.prepare('SELECT id FROM country LIMIT 1').get()?.id;
  if (anyCountry91) db91.prepare('UPDATE regions SET country_id = ? WHERE id IN (?, ?)').run(anyCountry91, jkt89.id, jbr89.id);
  // (a) Migrasi 1:1 — flag sekali jalan + nilai Rp = lokal × kurs.
  check('[91] (a) Migrasi lokal sudah jalan sekali (flag local_currency_migrated=1)',
    db91.prepare("SELECT value FROM db_meta WHERE key = 'local_currency_migrated'").get()?.value === '1');
  const meA91 = (await A91.C.get('/api/me')).data;
  check('[91] (a) /api/me A: balanceLocal = saldo lokal 10.000.000, balanceRp = lokal × kurs 2 = 20.000.000',
    meA91.regionCurrency?.code === 'JRp' && meA91.regionCurrency?.balanceLocal === 10000000
    && Math.abs(meA91.regionCurrency.balanceRp - 20000000) < 0.01,
    `code=${meA91.regionCurrency?.code} local=${meA91.regionCurrency?.balanceLocal} rp=${meA91.regionCurrency?.balanceRp}`);
  // (b) Transfer lintas wilayah via Rp (kecepatan kilat instan, fee 1%):
  // A kirim 1.830.000 JRp (= Rp3.660.000) → B terima 3.660.000 ÷ 1,5 = 2.440.000 JWRp.
  r = await A91.C.post('/api/transfer/bank', { bank: 'kilat' });
  check('[91] (b) A ganti bank pilihan ke Kilat', r.status === 200 && r.data.bank?.id === 'kilat', `status=${r.status}`);
  r = await A91.C.post('/api/transfer', { currency: 'idr', receiver_id: B91.id, amount: 1830000, speed: 'kilat' });
  check('[91] (b) Transfer 1.830.000 JRp instan: done, fee 18.300 (1%), amountRp 3.660.000, B terima 2.440.000 JWRp',
    r.status === 200 && r.data.status === 'done' && r.data.fee === 18300 && r.data.amountRp === 3660000 && r.data.receiverAmount === 2440000,
    `status=${r.status} ${JSON.stringify(r.data)}`);
  const aAfter91 = (await A91.C.get('/api/me')).data.citizen;
  const bAfter91 = (await B91.C.get('/api/me')).data.citizen;
  check('[91] (b) A dipotong 1.830.000 + fee 18.300 = 8.151.700', aAfter91.usd === 8151700, `usd=${aAfter91.usd}`);
  check('[91] (b) B bertambah 2.440.000 = 3.440.000', bAfter91.usd === 3440000, `usd=${bAfter91.usd}`);
  r = await A91.C.get('/api/transfer/history');
  const hist91 = (r.data.transfers || []).find((x) => x.amountRp === 3660000);
  check('[91] (b) Riwayat transfer: amountRp 3.660.000 + unit local', !!hist91 && hist91.unit === 'local', JSON.stringify(hist91));
  // (c) Pindah kewarganegaraan Jakarta → Jawa Barat: saldo dikonversi,
  // nilai Rp TIDAK berubah (8.151.700 × 2 = 16.303.400 Rp → ÷ 1,5).
  // Ekspektasi dihitung dengan round2 yang sama seperti server (hindari
  // selisih 0,01 dari pembulatan berantai).
  const expLocal91 = round2(16303400 / 1.5);
  const expRp91 = round2(expLocal91 * 1.5);
  db91.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(jbr89.id, A91.id); // simulasi tiba di Jawa Barat
  r = await A91.C.post('/api/regions/move', { region_id: jbr89.id });
  check('[91] (c) Pindah ke Jawa Barat: ok, balanceLocal ≈ 10.868.933,33, balanceRp tetap 16.303.400',
    r.status === 200 && Math.abs(r.data.balanceLocal - expLocal91) < 0.01 && Math.abs(r.data.balanceRp - expRp91) < 0.01 && r.data.currency?.code === 'JWRp',
    `status=${r.status} ${JSON.stringify(r.data)}`);
  const meA91b = (await A91.C.get('/api/me')).data;
  check('[91] (c) /api/me setelah pindah: kode JWRp, saldo lokal ≈ 10.868.933,33',
    meA91b.regionCurrency?.code === 'JWRp' && Math.abs(meA91b.citizen.usd - expLocal91) < 0.01,
    `code=${meA91b.regionCurrency?.code} usd=${meA91b.citizen.usd}`);
  // (d) Kurs bergerak: lokal tetap, nilai Rp menyusut/naik.
  db91.prepare('UPDATE regions SET exchange_rate = 1 WHERE id = ?').run(jbr89.id);
  const meA91c = (await A91.C.get('/api/me')).data;
  check('[91] (d) Kurs turun 1,5 → 1: lokal tetap ≈ 10.868.933,33, nilai Rp menyusut → ≈ 10.868.933,33',
    Math.abs(meA91c.citizen.usd - expLocal91) < 0.01 && Math.abs(meA91c.regionCurrency.balanceRp - round2(expLocal91 * 1)) < 0.01,
    `local=${meA91c.citizen.usd} rp=${meA91c.regionCurrency.balanceRp}`);
  db91.prepare('UPDATE regions SET exchange_rate = 3 WHERE id = ?').run(jbr89.id);
  const meA91d = (await A91.C.get('/api/me')).data;
  check('[91] (d) Kurs naik 1 → 3: lokal tetap, nilai Rp naik → ≈ 32.606.800',
    Math.abs(meA91d.citizen.usd - expLocal91) < 0.01 && Math.abs(meA91d.regionCurrency.balanceRp - round2(expLocal91 * 3)) < 0.01,
    `local=${meA91d.citizen.usd} rp=${meA91d.regionCurrency.balanceRp}`);
  // (e) Fallback Rp tanpa wilayah (K89c, home 9999): regionCurrency null.
  const meC89 = (await K89c.C.get('/api/me')).data;
  check('[91] (e) Tanpa wilayah: regionCurrency null (saldo = Rp apa adanya)',
    meC89.regionCurrency === null && meC89.citizen.usd === 1000, `rc=${JSON.stringify(meC89.regionCurrency)} usd=${meC89.citizen.usd}`);
  // (f) Sensus TERKAYA menampilkan A dalam JWRp (kurs 3) — beri emas besar
  // supaya A pasti teratas (DB e2e sudah berisi banyak warga kaya).
  db91.prepare('UPDATE citizens SET gold = 10000000 WHERE id = ?').run(A91.id);
  r = await A91.C.get('/api/census');
  const rich91 = (r.data.richest || []).find((x) => x.username === 'uang91_a');
  check('[91] (f) Sensus TERKAYA: uang91_a tampil curCode JWRp + curRate 3 + usd lokal',
    !!rich91 && rich91.curCode === 'JWRp' && rich91.curRate === 3 && Math.abs(rich91.usd - expLocal91) < 0.01,
    JSON.stringify(rich91));
  db91.close();
  db88.close();
  db89.close();

  console.log('\n[92] v7.0.49 — KTP: kartu identitas digital warga negara');
  // (a) Tanpa kewarganegaraan = tanpa KTP.
  const KT = new Client();
  KT.extraHeaders = { 'X-Forwarded-For': '127.0.113.196' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await KT.post('/api/auth/register', { email: 'ktp@test.local', password: 'rahasia123', username: 'ktp_warga' });
  check('[92] (a) Daftar ktp_warga', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db92 = new DatabaseSync(DB_PATH);
  // Lahir acak: wilayah asal bisa saja sudah bernegara (didirikan seksi
  // lain — mis. Nusantara di [6b]) — pindahkan home ke wilayah merdeka
  // lewat DB tes DULU supaya "tanpa negara" deterministik, lalu dirikan
  // negara di sana.
  const meKT0 = (await KT.get('/api/me')).data;
  const free92 = db92.prepare('SELECT id, name FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1').get();
  check('[92] (a) Ada wilayah merdeka untuk dirikan negara', !!free92, `free=${free92?.name}`);
  db92.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(free92.id, free92.id, meKT0.citizen.id);
  r = await KT.get('/api/ktp');
  check('[92] (a) Tanpa negara: GET /api/ktp → hasKtp false', r.status === 200 && r.data.hasKtp === false && r.data.ktp === null, JSON.stringify(r.data));
  db92.prepare('UPDATE citizens SET level = 10, gold = 100000 WHERE id = ?').run(meKT0.citizen.id);
  const meKT = (await KT.get('/api/me')).data;
  const homeName92 = meKT.homeRegion?.name || '';
  // (b) Dirikan negara → KTP terbit otomatis.
  r = await KT.post('/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
  check('[92] (b) Dirikan negara berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await KT.get('/api/ktp');
  const ktp1 = r.data.ktp;
  check('[92] (b) Setelah bernegara: KTP terbit (hasKtp true)', r.status === 200 && r.data.hasKtp === true && !!ktp1, JSON.stringify(r.data));
  check('[92] (b) Nomor KTP = PL-ID pemain', ktp1?.number === 'PL-' + String(meKT.citizen.user_id).padStart(6, '0'), `number=${ktp1?.number}`);
  check('[92] (b) KTP: nama + negara + wilayah + level benar', ktp1?.name === 'ktp_warga' && ktp1?.country === 'Belum Dinamai' && ktp1?.region === homeName92 && ktp1?.level === 10, JSON.stringify(ktp1));
  check('[92] (b) KTP punya tanggal terbit', Number.isFinite(ktp1?.issuedAt) && ktp1.issuedAt > 0, `issuedAt=${ktp1?.issuedAt}`);
  // (c) Idempotent: baca kedua kali → tanggal terbit sama.
  r = await KT.get('/api/ktp');
  check('[92] (c) Baca kedua: tanggal terbit tidak berubah (idempotent)', r.data.ktp?.issuedAt === ktp1.issuedAt, `issuedAt=${r.data.ktp?.issuedAt} vs ${ktp1.issuedAt}`);
  // (d) Profil memuat KTP yang sama.
  r = await KT.get('/api/profile/ktp_warga');
  check('[92] (d) GET /api/profile/:username memuat ktp yang sama', r.data.profile?.ktp?.number === ktp1.number && r.data.profile?.ktp?.issuedAt === ktp1.issuedAt, JSON.stringify(r.data.profile?.ktp));
  // (e) Pindah kewarganegaraan (jalur asli: travel → tiba → move):
  // ke wilayah merdeka → tanpa negara = tanpa KTP; kembali → KTP terbit
  // lagi dengan tanggal baru.
  let free292 = db92.prepare('SELECT id, name FROM regions WHERE country_id IS NULL AND id != ? ORDER BY id LIMIT 1').get(free92.id);
  if (!free292) {
    // Di akhir suite hampir semua wilayah sudah bernegara (seksi-seksi
    // sebelumnya mendirikan negara di mana-mana) — buat satu wilayah
    // merdeka baru supaya langkah (e) deterministik.
    const ins92 = db92.prepare("INSERT INTO regions (name, country_id) VALUES ('Wilayah KTP', NULL)").run();
    free292 = { id: Number(ins92.lastInsertRowid), name: 'Wilayah KTP' };
  }
  check('[92] (e) Ada wilayah merdeka tujuan pindah', !!free292, `free2=${free292?.name}`);
  r = await KT.post('/api/regions/travel', { region_id: free292.id });
  check('[92] (e) Bepergian ke wilayah merdeka tujuan pindah', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db92.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meKT.citizen.id);
  await KT.get('/api/me'); // selesaikan kedatangan
  r = await KT.post('/api/regions/move', { region_id: free292.id });
  check('[92] (e) Pindah ke wilayah merdeka berhasil', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await KT.get('/api/ktp');
  check('[92] (e) Setelah pindah ke wilayah merdeka: tanpa KTP (hasKtp false)', r.status === 200 && r.data.hasKtp === false && r.data.ktp === null, JSON.stringify(r.data));
  // Kembali: travel pulang + mundurkan jeda 7 hari + pindah.
  r = await KT.post('/api/regions/travel', { region_id: free92.id });
  check('[92] (e) Bepergian kembali ke wilayah asal', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  db92.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meKT.citizen.id);
  await KT.get('/api/me');
  db92.prepare('UPDATE citizens SET home_changed_at = ? WHERE id = ?').run(Date.now() - 8 * 24 * 60 * 60 * 1000, meKT.citizen.id);
  r = await KT.post('/api/regions/move', { region_id: free92.id });
  check('[92] (e) Setelah 7 hari: pindah kembali berhasil', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await KT.get('/api/ktp');
  check('[92] (e) Kembali bernegara: KTP terbit lagi dengan tanggal baru', r.status === 200 && r.data.hasKtp === true && r.data.ktp?.issuedAt > ktp1.issuedAt, `issuedAt=${r.data.ktp?.issuedAt} vs ${ktp1.issuedAt}`);
  check('[92] (e) KTP baru: negara + wilayah kembali benar', r.data.ktp?.country === 'Belum Dinamai' && r.data.ktp?.region === homeName92, JSON.stringify(r.data.ktp));
  // (f) Panduan + auth.
  const guide92 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[92] (f) Panduan negara-21 'KTP' ada (total 262)",
    guide92.includes("id: 'negara-21'") && (guide92.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide92.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const anon92 = new Client();
  r = await anon92.get('/api/ktp');
  check('[92] (f) Tanpa login: GET /api/ktp → 401', r.status === 401, `status=${r.status}`);
  db92.close();

  console.log('\n[93] v7.0.52 — Fix #84: batu bara T2 terhitung di konvoi (substitusi tier v7.0.16)');
  // Kasus asli (xiaofang, Discord #bugs 1 Des 2026): Batu Bara T2 ×14,
  // panel Bangun Konvoi menampilkan "BATU BARA 0/20" dan tombol BANGUN
  // mati — GET /api/convoy dan POST /api/convoy/build hanya menghitung
  // stok tier 1. Sekarang keduanya memakai nilai substitusi (1× T+1 =
  // 2× setingkat, komoditas sama), seperti produksi.
  const CV = new Client();
  CV.extraHeaders = { 'X-Forwarded-For': '127.0.113.197' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await CV.post('/api/auth/register', { email: 'konvoi93@test.local', password: 'rahasia123', username: 'konvoi_t2' });
  check('[93] (a) Daftar konvoi_t2', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meCV = (await CV.get('/api/me')).data;
  const db93 = new DatabaseSync(DB_PATH);
  const besi93 = db93.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
  const bara93 = db93.prepare("SELECT id FROM commodities WHERE name = 'Batu Bara'").get().id;
  const invQty93 = (commodityId, tier) => db93.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(meCV.citizen.id, commodityId, tier)?.qty || 0;
  const ind93 = async () => ((await CV.get('/api/convoy')).data.buildings || []).find((b) => b.type === 'industry');
  // (a) Tampilan: 14× Batu Bara T2 = 28 setingkat → panel menunjukkan 28/20, bukan 0/20.
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,?)').run(meCV.citizen.id, bara93, 14);
  let b93 = await ind93();
  check('[93] (a) Batu Bara T2 ×14 tampil 28/20 di panel konvoi (bukan 0/20)', !!b93 && b93.cost.find((c) => c.name === 'Batu Bara')?.owned === 28, JSON.stringify(b93?.cost));
  check('[93] (a) Besi Mentah masih 0/30 (belum punya)', b93.cost.find((c) => c.name === 'Besi Mentah')?.owned === 0, JSON.stringify(b93?.cost));
  // (b) Bangun hanya dengan bahan T2: 15× Besi T2 (=30) + 14× Batu Bara T2 (=28, butuh 20).
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,?)').run(meCV.citizen.id, besi93, 15);
  r = await CV.post('/api/convoy/build', { building: 'industry' });
  check('[93] (b) Bangun Gudang Industri hanya dengan bahan T2 berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[93] (b) Besi T2 terpotong habis (15 dipakai)', invQty93(besi93, 2) === 0, `besiT2=${invQty93(besi93, 2)}`);
  check('[93] (b) Batu Bara T2 tersisa 4 (10 dari 14 dipakai = 20 setingkat)', invQty93(bara93, 2) === 4, `baraT2=${invQty93(bara93, 2)}`);
  r = await CV.get('/api/convoy');
  check('[93] (b) Gudang Industri terdaftar di /api/convoy', (r.data.convoys || []).some((c) => c.building === 'industry'));
  // (c) Tidak cukup walau pakai substitusi: bongkar dulu, lalu 9× Batu Bara T2 (=18 < 20) + 30 Besi T1 → ditolak, bahan utuh.
  const cvId93 = (r.data.convoys || []).find((c) => c.building === 'industry')?.id;
  r = await CV.post('/api/convoy/demolish', { id: cvId93 });
  check('[93] (c) Bongkar Gudang Industri berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  db93.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ?').run(meCV.citizen.id, bara93);
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?)').run(meCV.citizen.id, besi93, 30);
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,?)').run(meCV.citizen.id, bara93, 9);
  b93 = await ind93();
  check('[93] (c) 9× Batu Bara T2 tampil 18/20 (kurang)', b93.cost.find((c) => c.name === 'Batu Bara')?.owned === 18, JSON.stringify(b93?.cost));
  r = await CV.post('/api/convoy/build', { building: 'industry' });
  check('[93] (c) Bangun dengan bahan kurang ditolak 400 + pesan jelas', r.status === 400 && /Bahan tidak cukup/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  check('[93] (c) Bahan tidak terpotong saat ditolak (Besi T1 30, Batu Bara T2 9)', invQty93(besi93, 1) === 30 && invQty93(bara93, 2) === 9, `besiT1=${invQty93(besi93, 1)} baraT2=${invQty93(bara93, 2)}`);
  // (d) Campuran tingkat: setingkat dulu, baru tingkat atas. Besi T1 10 + Besi T2 10 (=30) + Batu Bara T2 10 (=20) → bangun berhasil, semua habis.
  db93.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ?').run(meCV.citizen.id, besi93);
  db93.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ?').run(meCV.citizen.id, bara93);
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?)').run(meCV.citizen.id, besi93, 10);
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,?)').run(meCV.citizen.id, besi93, 10);
  db93.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,?)').run(meCV.citizen.id, bara93, 10);
  r = await CV.post('/api/convoy/build', { building: 'industry' });
  check('[93] (d) Bangun dengan campuran T1+T2 berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[93] (d) Konsumsi setingkat dulu: Besi T1 0, Besi T2 0 (10 + 10×2 = 30)', invQty93(besi93, 1) === 0 && invQty93(besi93, 2) === 0, `besiT1=${invQty93(besi93, 1)} besiT2=${invQty93(besi93, 2)}`);
  check('[93] (d) Batu Bara T2 habis (10 dipakai = 20 setingkat)', invQty93(bara93, 2) === 0, `baraT2=${invQty93(bara93, 2)}`);
  db93.close();

  // [94] Performa ringan (1 Des 2026): cache SWR + guide-data lazy-load.
  // Dulu [93] di cabang; jadi [94] saat merge karena #84 (v7.0.52) sudah memakai [93].
  console.log('\n[94] Performa ringan — cache SWR + guide-data lazy-load');
  const hApp = await fetch(BASE + '/js/app.js');
  const hAppCC = hApp.headers.get('cache-control') || '';
  check('[94] (a) app.js: Cache-Control stale-while-revalidate=86400', hAppCC.includes('stale-while-revalidate=86400'), hAppCC);
  check('[94] (a) app.js: ETag dikirim', !!hApp.headers.get('etag'), hApp.headers.get('etag') || 'tanpa etag');
  // v8.0.0: gambar latar dihapus — cek cache memakai logo SVG.
  const hSvg = await fetch(BASE + '/logo.svg');
  check('[94] (a) logo.svg: Cache-Control stale-while-revalidate', (hSvg.headers.get('cache-control') || '').includes('stale-while-revalidate=86400'), hSvg.headers.get('cache-control') || '');
  const hIdx = await fetch(BASE + '/');
  const hIdxCC = hIdx.headers.get('cache-control') || '';
  check('[94] (a) index.html: max-age=0 TANPA SWR', hIdxCC.includes('max-age=0') && !hIdxCC.includes('stale-while-revalidate'), hIdxCC);
  const hIdxText = await hIdx.text();
  check('[94] (b) index.html TIDAK memuat guide-data.js di boot', !hIdxText.includes('/js/guide-data.js'), 'tag guide-data tidak ada');
  const hGuide = await fetch(BASE + '/js/guide-data.js');
  check('[94] (b) GET /js/guide-data.js tetap 200 (lazy-load)', hGuide.status === 200, `status=${hGuide.status}`);
  const hAppText = await hApp.text();
  check('[94] (b) app.js: loadGuideData + guard typeof GUIDE_DATA', hAppText.includes('loadGuideData') && hAppText.includes("typeof GUIDE_DATA === 'undefined'"), 'loader ada');
  // v8.0.0: sistem latar + preload DIHAPUS — TIDAK ADA lagi
  // requestIdleCallback/preloadPageBgs di app.js.
  check('[94] (c) app.js: TANPA preload latar (requestIdleCallback/preloadPageBgs dihapus v8)', !hAppText.includes('requestIdleCallback') && !hAppText.includes('preloadPageBgs'), 'preload dihapus');
  check('[94] (c) app.js: mode hemat (applyHemat + hematAuto)', hAppText.includes('applyHemat') && hAppText.includes('hematAuto'), 'hemat ada');
  const hCss = await (await fetch(BASE + '/css/style.css')).text();
  check('[94] (c) style.css: aturan html.hemat mematikan backdrop-filter', hCss.includes('html.hemat') && hCss.includes('backdrop-filter: none !important'), 'aturan hemat ada');

  console.log('\n[95] v7.0.56 — fix #85: upah pekerja tersimpan + halaman perusahaan tidak lagi lambat (foto besar tidak dikirim untuk perusahaan orang lain)');
  // (a) PATCH upah tersimpan (mata uang daerah: 60000 JWRp → 5,69 USD acuan).
  const G95 = new Client();
  G95.extraHeaders = { 'X-Forwarded-For': '127.0.113.201' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await G95.post('/api/auth/register', { email: 'gaji95@test.local', password: 'rahasia123', username: 'gaji95' });
  check('[95] (a) Daftar gaji95', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db95 = new DatabaseSync(DB_PATH);
  const jabar95 = db95.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get();
  const me95 = (await G95.get('/api/me')).data.citizen;
  db95.prepare('UPDATE regions SET exchange_rate = 1.734 WHERE id = ?').run(jabar95.id);
  db95.prepare('UPDATE citizens SET home_region_id = ?, region_id = ?, usd = ?, gold = 500 WHERE id = ?').run(jabar95.id, jabar95.id, 671000000, me95.id);
  for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
    const cid = db95.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
    if (cid) db95.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(me95.id, cid);
  }
  r = await G95.post('/api/companies', { type: 'resource', name: 'Tambang Gaji95', resource: 'Besi Mentah' });
  check('[95] (a) Dirikan perusahaan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const co95 = r.data.companyId;
  const mine95 = (await G95.get('/api/companies')).data.mine.find((c) => c.id === co95);
  const job95 = mine95?.jobs?.[0];
  check('[95] (a) Lowongan default ada', !!job95, `job=${job95?.id} "${job95?.title}" gaji=${job95?.salary}`);
  r = await G95.patch(`/api/jobs/${job95.id}`, { salary: 60000 });
  check('[95] (a) PATCH upah 60000 JWRp → 200', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const after95 = (await G95.get('/api/companies')).data.mine.find((c) => c.id === co95).jobs.find((j) => j.id === job95.id);
  check('[95] (a) Upah tersimpan = 5,69 USD acuan', after95.salary === 5.69, `salary=${after95.salary}`);
  // (b) Upah di atas saldo → 400 + pesan jelas.
  r = await G95.patch(`/api/jobs/${job95.id}`, { salary: 999999999 });
  check('[95] (b) PATCH di atas saldo → 400 Upah maksimal', r.status === 400 && (r.data.error || '').includes('Upah maksimal'), `status=${r.status} ${r.data.error || ''}`);
  const still95 = (await G95.get('/api/companies')).data.mine.find((c) => c.id === co95).jobs.find((j) => j.id === job95.id);
  check('[95] (b) Gaji lama tetap 5,69 sesudah ditolak', still95.salary === 5.69, `salary=${still95.salary}`);
  // (c) Duplikat lowongan → 400. (Job kedua dibuat saat job pertama
  // masih di 5,69 — kalau dibalik, pembuatan job kedua ditolak duplikat.)
  r = await G95.post(`/api/companies/${co95}/job`, { title: job95.title, salary: 50000, salary_type: 'fixed', seats: 1 });
  check('[95] (c) Lowongan kedua (judul + upah 50000) dibuat', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
  r = await G95.patch(`/api/jobs/${job95.id}`, { salary: 50000 });
  check('[95] (c) PATCH ke upah duplikat → 400 sama dengan lowongan lain', r.status === 400 && (r.data.error || '').includes('sama dengan lowongan lain'), `status=${r.status} ${r.data.error || ''}`);
  // (d) Bukan pemilik → 403; upah tidak valid → 400.
  const H95 = new Client();
  H95.extraHeaders = { 'X-Forwarded-For': '127.0.113.202' };
  r = await H95.post('/api/auth/register', { email: 'gaji95b@test.local', password: 'rahasia123', username: 'gaji95b' });
  check('[95] (d) Daftar gaji95b', r.status === 200 && r.data.ok, `status=${r.status}`);
  const h95id = (await H95.get('/api/me')).data.citizen.id;
  r = await H95.patch(`/api/jobs/${job95.id}`, { salary: 100 });
  check('[95] (d) Bukan pemilik PATCH upah → 403', r.status === 403, `status=${r.status}`);
  r = await G95.patch(`/api/jobs/${job95.id}`, { salary: 0 });
  check('[95] (d) Upah 0 → 400', r.status === 400, `status=${r.status}`);
  // (e) Payload: foto besar TIDAK dikirim untuk perusahaan orang lain.
  const BIG95 = 'data:image/jpeg;base64,' + Buffer.alloc(375000, 0x41).toString('base64');
  db95.prepare('UPDATE companies SET photo = ?, photo_sm = ? WHERE id = ?').run(BIG95, BIG95.slice(0, 60000), co95);
  for (let i = 0; i < 4; i++) {
    db95.prepare("INSERT INTO companies (owner_id, name, about, type, region_id, resource, level, created_at, photo, photo_sm) VALUES (?,?,?,?,?,?,?,?,?,?)").run(h95id, 'Tambang Tetangga95 ' + i, '', 'resource', jabar95.id, 'Besi Mentah', 1, Date.now(), BIG95, BIG95.slice(0, 60000));
  }
  r = await G95.get('/api/companies');
  const payload95 = JSON.stringify(r.data).length;
  const others95 = (r.data.companies || []).filter((c) => c.id !== co95);
  check('[95] (e) 5 perusahaan termuat', (r.data.companies || []).length >= 5, `${r.data.companies?.length} perusahaan`);
  check('[95] (e) Daftar companies: foto besar orang lain = null', others95.length >= 4 && others95.every((c) => !c.photo), `photo: ${others95.map((c) => String(c.photo).slice(0, 12)).join(' | ')}`);
  check('[95] (e) Daftar companies: photo_sm tetap ada untuk 5 perusahaan berfoto', (() => { const w = (r.data.companies || []).filter((c) => c.id === co95 || (c.name || '').startsWith('Tambang Tetangga95')); return w.length === 5 && w.every((c) => typeof c.photo_sm === 'string' && c.photo_sm.startsWith('data:image/jpeg;base64,')); })(), `${(r.data.companies || []).filter((c) => c.id === co95 || (c.name || '').startsWith('Tambang Tetangga95')).length} berfoto`);
  const mine95b = (r.data.mine || []).find((c) => c.id === co95);
  check('[95] (e) mine: foto besar milik sendiri tetap dibawa', typeof mine95b?.photo === 'string' && mine95b.photo.startsWith('data:image/jpeg;base64,'), (mine95b?.photo || '').slice(0, 30));
  check('[95] (e) Payload 5 perusahaan berfoto < 1,2 MB (sebelum fix ~3,3 MB)', payload95 < 1200 * 1024, `${Math.round(payload95 / 1024)} KB`);
  db95.close();

  console.log('\n[96] v7.0.63 — Pilih tingkat produksi perusahaan (T1..tingkat perusahaan)');
  // (a) Setup: warga baru + 2 perusahaan T3 (Tambang Besi + Pabrik).
  const PT = new Client();
  PT.extraHeaders = { 'X-Forwarded-For': '127.0.113.203' }; // IP sendiri — hindari limit daftar (429) di akhir suite
  r = await PT.post('/api/auth/register', { email: 'prodtier@test.local', password: 'rahasia123', username: 'prod_tier' });
  check('[96] (a) Daftar prod_tier', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db96 = new DatabaseSync(DB_PATH);
  const mePT0 = (await PT.get('/api/me')).data;
  const ptId = mePT0.citizen.id;
  // (a0) Pemilu-wajib (2x merah run vehicle #46755658870, deterministik di
  // CI): [80]/[90] membuka pemilu parlemen +/-1 jam untuk sejumlah negara;
  // bila negara domisili PT sedang pemilu terbuka + ada kandidat partai,
  // SEMUA mutasi PT ditolak 403 sampai ia memilih — perusahaan tak pernah
  // didirikan, lalu stock96(undefined) melempar TypeError dan mematikan
  // seluruh run (seksi [97] tak sempat jalan). Pilih dulu bila wajib.
  for (const mv96 of (mePT0.mustVote?.elections || [])) {
    if (mv96.type === 'parliament') {
      const cand96 = db96.prepare('SELECT party_id FROM election_candidates WHERE election_id = ? AND party_id IS NOT NULL LIMIT 1').get(mv96.id);
      if (cand96) { r = await PT.post(`/api/elections/${mv96.id}/vote`, { party_id: cand96.party_id }); check('[96] (a0) Pilih di pemilu parlemen terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
    } else {
      const cand96 = db96.prepare('SELECT id FROM election_candidates WHERE election_id = ? LIMIT 1').get(mv96.id);
      if (cand96) { r = await PT.post(`/api/elections/${mv96.id}/vote`, { candidate_id: cand96.id }); check('[96] (a0) Pilih di pemilu terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
    }
  }
  db96.prepare('UPDATE citizens SET gold = 100000 WHERE id = ?').run(ptId);
  seedBuildMaterials(db96, ptId, 200);
  const besi96 = db96.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get();
  const bahan96 = db96.prepare("SELECT id FROM commodities WHERE name = 'Bahan Bangunan'").get();
  const inv96 = (commodityId, tier) => db96.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(ptId, commodityId, tier)?.qty || 0;
  // Guard: bila pendirian perusahaan gagal (mis. 403 pemilu-wajib), id
  // undefined — kembalikan 0 supaya run tidak mati TypeError (pelajaran
  // run vehicle #46755658870: crash di stock96 mematikan seksi [97]).
  const stock96 = (companyId, commodityId, tier) => companyId == null ? 0 : db96.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = ?').get(companyId, commodityId, tier)?.qty || 0;
  r = await PT.post('/api/companies', { type: 'resource', name: 'Tambang Tier', resource: 'Besi Mentah', level: 3 });
  check('[96] (a) Tambang T3 didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const tambang96 = r.data.companyId;
  r = await PT.post('/api/companies', { type: 'factory', name: 'Pabrik Tier', resource: 'Bahan Bangunan', level: 3 });
  check('[96] (a) Pabrik T3 didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik96 = r.data.companyId;
  // (b) Default: production_tier null = ikuti tingkat perusahaan.
  r = await PT.get('/api/companies');
  const t96 = (r.data.mine || []).find((x) => x.id === tambang96);
  const p96 = (r.data.mine || []).find((x) => x.id === pabrik96);
  check('[96] (b) Default: production_tier null + efektif = tingkat (3)', t96?.production_tier === null && t96?.production_tier_effective === 3 && p96?.production_tier === null && p96?.production_tier_effective === 3, JSON.stringify({ t: t96?.production_tier, te: t96?.production_tier_effective }));
  check('[96] (b) Default: label produk T3 + resep T3', t96?.product_label === 'Besi Mentah T3' && p96?.product_label === 'Bahan Bangunan T3' && (p96?.input_text || '').includes('6× Besi Mentah T3'), `${t96?.product_label} / ${p96?.product_label} / ${p96?.input_text}`);
  // (c) Validasi endpoint.
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 1 });
  check('[96] (c) Set tier produksi 1 → ok, efektif 1', r.status === 200 && r.data.production_tier === 1 && r.data.production_tier_effective === 1, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 4 });
  check('[96] (c) Tier 4 di atas tingkat perusahaan (3) → 400', r.status === 400, `status=${r.status}`);
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 0 });
  check('[96] (c) Tier 0 → 400', r.status === 400, `status=${r.status}`);
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 6 });
  check('[96] (c) Tier 6 → 400', r.status === 400, `status=${r.status}`);
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 'x' });
  check('[96] (c) Tier bukan angka → 400', r.status === 400, `status=${r.status}`);
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: null });
  check('[96] (c) Tier null = ikuti tingkat → ok, efektif kembali 3', r.status === 200 && r.data.production_tier === null && r.data.production_tier_effective === 3, `status=${r.status} ${JSON.stringify(r.data)}`);
  const PT2 = new Client();
  PT2.extraHeaders = { 'X-Forwarded-For': '127.0.113.204' };
  r = await PT2.post('/api/auth/register', { email: 'prodtier2@test.local', password: 'rahasia123', username: 'prod_tier2' });
  check('[96] (c) Daftar warga kedua', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await PT2.post(`/api/companies/${tambang96}/production-tier`, { tier: 1 });
  check('[96] (c) Bukan pemilik → 403', r.status === 403, `status=${r.status}`);
  r = await PT.post('/api/companies/999999/production-tier', { tier: 1 });
  check('[96] (c) Perusahaan tidak ada → 404', r.status === 404, `status=${r.status}`);
  const anon96 = new Client();
  r = await anon96.post(`/api/companies/${tambang96}/production-tier`, { tier: 1 });
  check('[96] (c) Tanpa login → 401', r.status === 401, `status=${r.status}`);
  // (d) Tick Tambang: tier produksi 1 → 20× Besi T1; tier 3 → 7× Besi T3.
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 1 });
  check('[96] (d) Set Tambang ke tier produksi 1', r.status === 200 && r.data.production_tier_effective === 1, `status=${r.status}`);
  const b1Before = inv96(besi96.id, 1); const b3Before = inv96(besi96.id, 3);
  await forceTick(PT);
  check('[96] (d) Tick: Tambang T3 @produksi T1 → +20 Besi T1, T3 tetap', inv96(besi96.id, 1) === b1Before + 20 && inv96(besi96.id, 3) === b3Before, `T1 ${b1Before}→${inv96(besi96.id, 1)} T3 ${b3Before}→${inv96(besi96.id, 3)}`);
  r = await PT.post(`/api/companies/${tambang96}/production-tier`, { tier: 3 });
  check('[96] (d) Set Tambang ke tier produksi 3', r.status === 200 && r.data.production_tier_effective === 3, `status=${r.status}`);
  const b1b = inv96(besi96.id, 1); const b3b = inv96(besi96.id, 3);
  await forceTick(PT);
  check('[96] (d) Tick: Tambang T3 @produksi T3 → +7 Besi T3, T1 tetap', inv96(besi96.id, 3) === b3b + 7 && inv96(besi96.id, 1) === b1b, `T1 ${b1b}→${inv96(besi96.id, 1)} T3 ${b3b}→${inv96(besi96.id, 3)}`);
  // (e) Tick Pabrik: resep + output mengikuti tingkat produksi.
  r = await PT.post(`/api/companies/${pabrik96}/production-tier`, { tier: 1 });
  check('[96] (e) Set Pabrik ke tier produksi 1', r.status === 200 && r.data.production_tier_effective === 1, `status=${r.status}`);
  r = await PT.post(`/api/companies/${pabrik96}/stock`, { commodity: 'Besi Mentah', tier: 1, qty: 20 });
  check('[96] (e) Stok Pabrik: 20 Besi T1 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const bb1Before = inv96(bahan96.id, 1); const bb3Before = inv96(bahan96.id, 3);
  await forceTick(PT);
  check('[96] (e) Tick: Pabrik T3 @produksi T1 → +10 Bahan Bangunan T1, stok Besi T1 habis', inv96(bahan96.id, 1) === bb1Before + 10 && inv96(bahan96.id, 3) === bb3Before && stock96(pabrik96, besi96.id, 1) === 0, `BB T1 ${bb1Before}→${inv96(bahan96.id, 1)} BB T3 ${bb3Before}→${inv96(bahan96.id, 3)} stok=${stock96(pabrik96, besi96.id, 1)}`);
  r = await PT.post(`/api/companies/${pabrik96}/production-tier`, { tier: 3 });
  check('[96] (e) Set Pabrik ke tier produksi 3', r.status === 200 && r.data.production_tier_effective === 3, `status=${r.status}`);
  db96.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,3,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(ptId, besi96.id, 60, 60);
  r = await PT.post(`/api/companies/${pabrik96}/stock`, { commodity: 'Besi Mentah', tier: 3, qty: 60 });
  check('[96] (e) Stok Pabrik: 60 Besi T3 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const bb1b = inv96(bahan96.id, 1); const bb3b = inv96(bahan96.id, 3);
  await forceTick(PT);
  check('[96] (e) Tick: Pabrik T3 @produksi T3 → +10 Bahan Bangunan T3, stok Besi T3 habis', inv96(bahan96.id, 3) === bb3b + 10 && inv96(bahan96.id, 1) === bb1b && stock96(pabrik96, besi96.id, 3) === 0, `BB T1 ${bb1b}→${inv96(bahan96.id, 1)} BB T3 ${bb3b}→${inv96(bahan96.id, 3)} stok=${stock96(pabrik96, besi96.id, 3)}`);
  // (f) Upgrade: pilihan eksplisit dipertahankan, default (null) ikut naik.
  r = await PT.post(`/api/companies/${pabrik96}/production-tier`, { tier: null });
  check('[96] (f) Pabrik kembali ke ikuti-tingkat', r.status === 200 && r.data.production_tier === null, `status=${r.status}`);
  r = await PT.post(`/api/companies/${tambang96}/upgrade`, {});
  check('[96] (f) Tambang naik ke T4', r.status === 200 && r.data.level === 4, `status=${r.status} ${r.data.error || ''}`);
  r = await PT.post(`/api/companies/${pabrik96}/upgrade`, {});
  check('[96] (f) Pabrik naik ke T4', r.status === 200 && r.data.level === 4, `status=${r.status} ${r.data.error || ''}`);
  r = await PT.get('/api/companies');
  const t96f = (r.data.mine || []).find((x) => x.id === tambang96);
  const p96f = (r.data.mine || []).find((x) => x.id === pabrik96);
  check('[96] (f) Pilihan eksplisit dipertahankan: Tambang T4 tetap produksi T3', t96f?.level === 4 && t96f?.production_tier === 3 && t96f?.production_tier_effective === 3, JSON.stringify({ level: t96f?.level, pt: t96f?.production_tier, eff: t96f?.production_tier_effective }));
  check('[96] (f) Default ikut naik: Pabrik T4 produksi T4', p96f?.level === 4 && p96f?.production_tier === null && p96f?.production_tier_effective === 4, JSON.stringify({ level: p96f?.level, pt: p96f?.production_tier, eff: p96f?.production_tier_effective }));
  // (g) Panduan + skema.
  const guide96 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[96] (g) Panduan perusahaan-16 'Pilih tingkat produksi' ada (total 262)",
    guide96.includes("id: 'perusahaan-16'") && (guide96.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide96.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const ver96 = db96.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[96] (g) Skema 75 setelah migrasi', Number(ver96?.value) === 75, `schema=${ver96?.value}`);

  db96.close();

  console.log('\n[97] v7.0.67 — Bank Pemain + Pinjaman (Hutang)');
  // (a) Daftar 3 pemain: pemilik, penabung, peminjam.
  const BK = new Client();
  BK.extraHeaders = { 'X-Forwarded-For': '127.0.113.97' };
  r = await BK.post('/api/auth/register', { email: 'bank97@test.local', password: 'rahasia123', username: 'bank_97' });
  check('[97] (a) Daftar bank_97 (pemilik)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const BD = new Client();
  BD.extraHeaders = { 'X-Forwarded-For': '127.0.113.205' };
  r = await BD.post('/api/auth/register', { email: 'bank97d@test.local', password: 'rahasia123', username: 'bank_97_d' });
  check('[97] (a) Daftar bank_97_d (penabung)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const BB = new Client();
  BB.extraHeaders = { 'X-Forwarded-For': '127.0.113.206' };
  r = await BB.post('/api/auth/register', { email: 'bank97b@test.local', password: 'rahasia123', username: 'bank_97_b' });
  check('[97] (a) Daftar bank_97_b (peminjam)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const BZ = new Client();
  BZ.extraHeaders = { 'X-Forwarded-For': '127.0.113.207' };
  r = await BZ.post('/api/auth/register', { email: 'bank97z@test.local', password: 'rahasia123', username: 'bank_97_z' });
  check('[97] (a) Daftar bank_97_z (kekayaan nol)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const meBK = (await BK.get('/api/me')).data.citizen;
  const meBD = (await BD.get('/api/me')).data.citizen;
  const meBB = (await BB.get('/api/me')).data.citizen;
  const meBZ = (await BZ.get('/api/me')).data.citizen;
  const db97 = new DatabaseSync(DB_PATH);
  // Kurs acuan deterministik: hapus penawaran FX (bila ada dari seksi
  // sebelumnya) supaya goldFxMidRate null → fallback 10 USD/emas.
  db97.prepare('DELETE FROM fx_offers').run();
  // (a0) Pemilu-wajib (pelajaran [96] di run vehicle #46755658870): bila
  // negara domisili salah satu warga sedang pemilu parlemen terbuka, semua
  // mutasi ditolak 403 sampai ia memilih — pilih dulu bila wajib.
  for (const cl97 of [BK, BD, BB, BZ]) {
    const meV97 = (await cl97.get('/api/me')).data;
    for (const mv97 of (meV97.mustVote?.elections || [])) {
      if (mv97.type === 'parliament') {
        const cand97 = db97.prepare('SELECT party_id FROM election_candidates WHERE election_id = ? AND party_id IS NOT NULL LIMIT 1').get(mv97.id);
        if (cand97) { r = await cl97.post(`/api/elections/${mv97.id}/vote`, { party_id: cand97.party_id }); check('[97] (a0) Pilih di pemilu parlemen terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      } else {
        const cand97 = db97.prepare('SELECT id FROM election_candidates WHERE election_id = ? LIMIT 1').get(mv97.id);
        if (cand97) { r = await cl97.post(`/api/elections/${mv97.id}/vote`, { candidate_id: cand97.id }); check('[97] (a0) Pilih di pemilu terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      }
    }
  }
  // v7.0.67: saldo dalam UNIT LOKAL. Wilayah negara ini kurs 1,83
  // (faktor tepat 10.000 lokal per USD): usd 10.000 lama = 100.000.000 lokal.
  db97.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(meBK.id);
  // Kewarganegaraan: pindah home_region ke wilayah bernegara (dibuat seksi
  // sebelumnya) — tanpa mendirikan negara baru (wilayah asal acak bisa
  // saja sudah bernegara, jadi founding tidak deterministik di e2e).
  const owned97 = db97.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
  if (owned97) {
    db97.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned97.id, meBK.id);
    db97.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned97.id, meBD.id);
    db97.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned97.id, meBB.id);
    db97.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned97.id, meBZ.id);
    db97.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned97.id);
  }
  db97.prepare('UPDATE citizens SET level = 10, gold = 100, usd = 10000000 WHERE id = ?').run(meBB.id);
  // Kaya-nol: Level 10 tapi saldo + emas 0 → kekayaan 0 → limit pinjam 0
  // (membuktikan limit ikut kekayaan, bukan level).
  db97.prepare('UPDATE citizens SET level = 10, gold = 0, usd = 0 WHERE id = ?').run(meBZ.id);
  db97.prepare('UPDATE citizens SET gold = 1000, usd = 100000000 WHERE id = ?').run(meBD.id);
  // (b) Daftar bank + dirikan bank pemain.
  const banks97 = await BK.get('/api/bank/list');
  const bl97 = banks97.data.banks || [];
  check('[97] (b) GET /api/bank/list: 3 bank sistem + default parlementer',
    bl97.length === 3 && banks97.data.myBank === 'parlementer', `n=${bl97.length} myBank=${banks97.data.myBank}`);
  const low97 = await BB.post('/api/bank/found', { name: 'Bank E2E', savings_rate: 0.02, loan_rate: 0.1 });
  check('[97] (b) Dirikan bank: peminjam (emas 100 < 500) DITOLAK 400', low97.status === 400, `status=${low97.status}`);
  const fb97 = await BK.post('/api/bank/found', { name: 'Bank E2E Delapan Tujuh', savings_rate: 0.02, loan_rate: 0.10 });
  check('[97] (b) Dirikan Bank E2E Delapan Tujuh: ok, kode pb_<id>', fb97.status === 200 && /^pb_\d+$/.test(fb97.data.code || ''), `status=${fb97.status} code=${fb97.data.code}`);
  const pb97 = fb97.data.code;
  const o97 = (await BK.get('/api/me')).data.citizen;
  check('[97] (b) Biaya 500 emas: pemilik emas 2000 − 500 = 1500', Math.abs(o97.gold - 1500) < 0.01, `gold=${o97.gold}`);
  // (c) Pilih bank + pinjam.
  r = await BD.post('/api/bank/choose', { bank_code: pb97 });
  check('[97] (c) Penabung pilih bank pemain: ok', r.status === 200 && r.data.bank_code === pb97, `status=${r.status}`);
  // (c2) Limit 10× kekayaan: peminjam usd 10.000.000 lokal (= 1.000 USD
  // kurs 1,83) + emas 100 × kurs 10 = kekayaan 2000 USD → limit 20000 USD
  // (200.000.000 lokal) / 2000 emas.
  r = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'gold', amount: 2100, term_days: 30 });
  check('[97] (c) Pinjam 2100 emas (> 10× kekayaan ≈ 2000): DITOLAK 400',
    r.status === 400 && (r.data.error || '').includes('2.000 emas'), `status=${r.status} ${r.data.error || ''}`);
  r = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'idr', amount: 250000000, term_days: 30 });
  check('[97] (c) Pinjam 250.000.000 lokal (> 10× kekayaan ≈ 200.000.000 lokal): DITOLAK 400',
    r.status === 400 && (r.data.error || '').includes('10× kekayaan'), `status=${r.status} ${r.data.error || ''}`);
  r = await BZ.post('/api/bank/loan', { bank_code: pb97, currency: 'gold', amount: 1, term_days: 30 });
  check('[97] (c) Kekayaan 0 (level 10): pinjam 1 emas DITOLAK 400 (limit 0)',
    r.status === 400 && (r.data.error || '').includes('10× kekayaan'), `status=${r.status} ${r.data.error || ''}`);
  r = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'gold', amount: 10, term_days: 30 });
  check('[97] (c) Pinjam 10 emas 30h: ok, bunga 1 emas', r.status === 200 && Math.abs(r.data.interest - 1) < 0.01, `status=${r.status} interest=${r.data.interest}`);
  const b97a = (await BB.get('/api/me')).data.citizen;
  check('[97] (c) Pokok masuk saldo: peminjam emas 100 + 10 = 110', Math.abs(b97a.gold - 110) < 0.01, `gold=${b97a.gold}`);
  const badTerm97 = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'gold', amount: 1, term_days: 10 });
  check('[97] (c) Jangka 10 hari: DITOLAK 400', badTerm97.status === 400, `status=${badTerm97.status}`);
  // (d) Lunasi + telat + denda.
  const loans97 = await BB.get('/api/bank/loans');
  const loan97 = (loans97.data.loans || [])[0];
  r = await BB.post(`/api/bank/loan/${loan97.id}/repay`, {});
  check('[97] (d) Lunasi tepat waktu: bayar 11 (pokok 10 + bunga 1)', r.status === 200 && Math.abs(r.data.paid - 11) < 0.01, `status=${r.status} paid=${r.data.paid}`);
  const o97b = (await BK.get('/api/me')).data.citizen;
  check('[97] (d) Bunga masuk pemilik: emas 1500 + 1 = 1501', Math.abs(o97b.gold - 1501) < 0.01, `gold=${o97b.gold}`);
  r = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'gold', amount: 10, term_days: 7 });
  check('[97] (d) Pinjam lagi 10 emas 7h: ok', r.status === 200, `status=${r.status}`);
  const loan97b = r.data.id;
  db97.prepare('UPDATE bank_loans SET due_at = ? WHERE id = ?').run(Date.now() - 3600_000, loan97b);
  await BB.get('/api/me'); // picu maybeTick -> processBankDaily
  await sleep(300);
  const loans97b = await BB.get('/api/bank/loans');
  check('[97] (d) Setelah jatuh tempo + tick: overdue + blocked=true',
    (loans97b.data.loans || []).find((x) => x.id === loan97b)?.status === 'overdue' && loans97b.data.blocked === true,
    JSON.stringify((loans97b.data.loans || []).map((x) => [x.id, x.status])));
  r = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'gold', amount: 1, term_days: 30 });
  check('[97] (d) Punya pinjaman telat: pinjam baru DITOLAK 400', r.status === 400, `status=${r.status}`);
  // Bunga 7h = 10 × 10% × 7/30 ≈ 0,23; telat 1 hari: denda 1% × 10,23 ≈ 0,10 → total ≈ 10,33.
  r = await BB.post(`/api/bank/loan/${loan97b}/repay`, {});
  check('[97] (d) Lunasi telat: bayar ≈ 10,33 (denda ≈ 0,10)', r.status === 200 && Math.abs(r.data.paid - 10.33) < 0.03, `status=${r.status} paid=${r.data.paid}`);
  // (e) Bunga tabungan harian (2 hari, 2%/30h): penabung usd 100.000.000
  // lokal (= 10.000 USD) → bunga acuan-USD 13,33 → dibayar lokal 133.300.
  db97.prepare('UPDATE citizens SET usd = 100000000, gold = 1000, savings_accrued_at = ? WHERE id = ?').run(Date.now() - 2 * 24 * 60 * 60 * 1000, meBD.id);
  await BD.get('/api/me');
  await sleep(300);
  const d97 = (await BD.get('/api/me')).data.citizen;
  check('[97] (e) Bunga tabungan 2 hari: penabung usd 100.000.000 + 133.300 = 100.133.300', Math.abs(d97.usd - 100133300) < 0.03, `usd=${d97.usd}`);
  const mine97 = await BK.get('/api/bank/mine');
  check('[97] (e) Panel pemilik: 2 pinjaman + bunga diterima emas ≈ 1,33',
    (mine97.data.loans || []).length === 2 && Math.abs((mine97.data.bank?.interest_earned_gold || 0) - 1.33) < 0.03,
    `n=${(mine97.data.loans || []).length} earned=${mine97.data.bank?.interest_earned_gold}`);
  // (f) Panduan + versi.
  const guide97 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[97] (f) Panduan ekonomi-25 'Bank pemain & pinjaman' ada (total 262)",
    guide97.includes("id: 'ekonomi-25'") && (guide97.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide97.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const w97 = await (await fetch(BASE + '/api/world')).json();
  check('[97] (f) /api/world: versi 8.0.65', w97.version === EXPECTED_VERSION, `version=${w97.version}`);

  // (g) Limit 10× kekayaan: pemain kaya bisa pinjam besar — 50.000.000 lokal
  // (= 5000 USD) jauh di atas batas LAMA (level 10 × Rp500.000 ≈ 273 USD),
  // masih dalam batas baru (kekayaan BB ≈ 1997 USD → limit ≈ 19867 USD).
  // Pagu bank pemain (simpanan usd ≈ 20013) juga cukup.
  r = await BB.post('/api/bank/loan', { bank_code: pb97, currency: 'idr', amount: 50000000, term_days: 30 });
  check('[97] (g) Pinjam 50.000.000 lokal 30h: ok, bunga 500 USD', r.status === 200 && Math.abs(r.data.interest - 500) < 0.01, `status=${r.status} interest=${r.data.interest}`);
  const big97 = r.data.id;
  r = await BB.post(`/api/bank/loan/${big97}/repay`, {});
  check('[97] (g) Lunasi 5000 USD: bayar 5500 USD / 55.000.000 lokal', r.status === 200 && Math.abs(r.data.paid - 5500) < 0.01 && Math.abs(r.data.paidLocal - 55000000) < 0.03, `status=${r.status} paid=${r.data.paid} paidLocal=${r.data.paidLocal}`);
  // (h) Mata uang daerah (v7.0.67): pemain JWRp 10.554.000 kurs 1,734
  // (≈ USD 1.000) limitnya ≈ 10.000,30 USD (≈ 105.539.498 lokal) — BUKAN
  // triliunan seperti di semantik lama (usd dibaca mentah sebagai USD).
  // Dilewati bila tidak ada wilayah bernegara (owned97 null — sama seperti
  // pindah home_region di atas).
  if (owned97) {
    const owned97Country = db97.prepare('SELECT country_id FROM regions WHERE id = ?').get(owned97.id);
    const jw97 = db97.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? LIMIT 1').get(owned97.id);
    if (jw97) db97.prepare("UPDATE regions SET country_id = ?, currency_code = 'JWRp', exchange_rate = 1.734 WHERE id = ?").run(owned97Country.country_id, jw97.id);
    const BJ = new Client();
    BJ.extraHeaders = { 'X-Forwarded-For': '127.0.113.208' };
    r = await BJ.post('/api/auth/register', { email: 'bank97j@test.local', password: 'rahasia123', username: 'bank_97_j' });
    check('[97] (h) Daftar bank_97_j (JWRp)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meBJ = (await BJ.get('/api/me')).data.citizen;
    if (jw97) db97.prepare('UPDATE citizens SET home_region_id = ?, level = 10, gold = 0, usd = 10554000 WHERE id = ?').run(jw97.id, meBJ.id);
    // (h0) Pemilu-wajib (pelajaran [96]): BJ kini berdomisili di negara
    // pemilik bank — pilih dulu bila negara itu sedang pemilu terbuka.
    for (const mv97 of (((await BJ.get('/api/me')).data.mustVote?.elections) || [])) {
      if (mv97.type === 'parliament') {
        const cand97 = db97.prepare('SELECT party_id FROM election_candidates WHERE election_id = ? AND party_id IS NOT NULL LIMIT 1').get(mv97.id);
        if (cand97) { r = await BJ.post(`/api/elections/${mv97.id}/vote`, { party_id: cand97.party_id }); check('[97] (h0) Pilih di pemilu parlemen terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      } else {
        const cand97 = db97.prepare('SELECT id FROM election_candidates WHERE election_id = ? LIMIT 1').get(mv97.id);
        if (cand97) { r = await BJ.post(`/api/elections/${mv97.id}/vote`, { candidate_id: cand97.id }); check('[97] (h0) Pilih di pemilu terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      }
    }
    r = await BJ.post('/api/bank/loan', { bank_code: pb97, currency: 'idr', amount: 200000000, term_days: 30 });
    check('[97] (h) JWRp 10.554.000: pinjam 200.000.000 lokal DITOLAK 400 (limit ≈ 105,5 jt)',
      r.status === 400 && (r.data.error || '').includes('10× kekayaan'), `status=${r.status} ${r.data.error || ''}`);
    r = await BJ.post('/api/bank/loan', { bank_code: pb97, currency: 'idr', amount: 50000000, term_days: 30 });
    check('[97] (h) JWRp 10.554.000: pinjam 50.000.000 lokal ok, principal ≈ 4737,7 USD',
      r.status === 200 && Math.abs(r.data.principal - 4737.7) < 0.03 && Math.abs(r.data.principalLocal - 50000000) < 0.03,
      `status=${r.status} principal=${r.data.principal} principalLocal=${r.data.principalLocal}`);
  }
  db97.close();

  console.log('\n[98] v7.0.68 — Bursa saham publik + dividen (adaptasi mata uang daerah v7.0.46)');
  // Uang: denominasi internal saham = acuan USD; konversi per pihak via
  // localToUsd/usdToLocal. Saldo seed dalam unit lokal skala pasca-46.
  // (a) Setup: pemilik + pembeli + pemain Jawa Barat (kurs dipatok 1,734).
  const SO = new Client();
  SO.extraHeaders = { 'X-Forwarded-For': '127.0.113.210' };
  const SB = new Client();
  SB.extraHeaders = { 'X-Forwarded-For': '127.0.113.211' };
  const SJ = new Client();
  SJ.extraHeaders = { 'X-Forwarded-For': '127.0.113.212' };
  r = await SO.post('/api/auth/register', { email: 'sahamowner@test.local', password: 'rahasia123', username: 'saham_owner' });
  check('[98] (a) Daftar pemilik saham', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await SB.post('/api/auth/register', { email: 'sahambuyer@test.local', password: 'rahasia123', username: 'saham_buyer' });
  check('[98] (a) Daftar pembeli saham', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await SJ.post('/api/auth/register', { email: 'sahamjawa@test.local', password: 'rahasia123', username: 'saham_jawa' });
  check('[98] (a) Daftar pemain Jawa Barat', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db98 = new DatabaseSync(DB_PATH);
  const cid98 = (u) => db98.prepare('SELECT c.id FROM citizens c JOIN users us ON us.id = c.user_id WHERE us.username = ?').get(u)?.id;
  const soId = cid98('saham_owner');
  const sbId = cid98('saham_buyer');
  const sjId = cid98('saham_jawa');
  const rateOf98 = (id) => Number(db98.prepare('SELECT r.exchange_rate AS rate FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE c.id = ?').get(id)?.rate || 1);
  const usdToLocal98 = (usd, rate) => Math.round(((Number(usd) || 0) * 18300 / (rate || 1)) * 100) / 100;
  const usdOf98 = async (client) => (await client.get('/api/me')).data?.citizen?.usd;
  // Pemilu wajib (v7.0.31): warga negara yang punya pemilu OPEN tidak bisa
  // POST apa pun sebelum memilih. Seksi [83] meninggalkan negara + pemilu —
  // warga baru [98] bisa mendarat di wilayah negara itu. Selesaikan kewajiban
  // memilih dulu (GET tidak diblokir, jadi /api/me + vote selalu bisa).
  const voteIfNeeded = async (client) => {
    const me = (await client.get('/api/me')).data;
    const pending = me?.mustVote?.elections || [];
    for (const e of pending) {
      if (e.type === 'parliament') {
        const cand = db98.prepare('SELECT party_id FROM election_candidates WHERE election_id = ? AND party_id IS NOT NULL LIMIT 1').get(e.id);
        if (cand?.party_id) await client.post(`/api/elections/${e.id}/vote`, { party_id: cand.party_id });
      } else {
        const cand = db98.prepare('SELECT citizen_id FROM election_candidates WHERE election_id = ? LIMIT 1').get(e.id);
        if (cand?.citizen_id) await client.post(`/api/elections/${e.id}/vote`, { candidate_id: cand.citizen_id });
      }
    }
  };
  db98.prepare('UPDATE citizens SET gold = 100000, usd = 100000000 WHERE id = ?').run(soId);
  db98.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(sbId);
  db98.prepare("UPDATE regions SET exchange_rate = 1.734 WHERE name = 'Jawa Barat'").run();
  db98.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jawa Barat'), usd = 100 WHERE id = ?").run(sjId);
  check('[98] (a) Pemain SJ domisili Jawa Barat kurs 1,734', rateOf98(sjId) === 1.734, `rate=${rateOf98(sjId)}`);
  // MERGE v7.0.68: domisili awal pemilik ACAK (ORDER BY RANDOM) — bila ia
  // mendarat di Jawa Barat, IPO priceUsd jadi 0,95 (bukan 0,55) lalu (g) beli
  // 10 lembar gagal (biaya 100.259 > top-up 100.000) + (h)/(i) ikut runtuh.
  // Patok pemilik di Jakarta kurs 1 supaya IPO deterministik 0,55.
  db98.prepare("UPDATE regions SET exchange_rate = 1 WHERE name = 'Jakarta'").run();
  db98.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jakarta') WHERE id = ?").run(soId);
  check('[98] (a) Pemilik domisili Jakarta kurs 1 (IPO deterministik)', rateOf98(soId) === 1, `rate=${rateOf98(soId)}`);
  await voteIfNeeded(SO);
  await voteIfNeeded(SB);
  await voteIfNeeded(SJ);
  check('[98] (a) Tidak ada kewajiban memilih yang tertunda (pemilu wajib)',
    (await SO.get('/api/me')).data?.mustVote == null && (await SB.get('/api/me')).data?.mustVote == null && (await SJ.get('/api/me')).data?.mustVote == null,
    `mustVote SO/SB/SJ dicek`);
  seedBuildMaterials(db98, soId, 200);
  const besi98 = db98.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get();
  db98.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(soId, besi98.id);
  r = await SO.post('/api/companies', { type: 'factory', name: 'Pabrik Saham98', level: 2 });
  check('[98] (b) Pemilik mendirikan Pabrik T2', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik98 = r.data.companyId;
  r = await SO.post('/api/companies', { type: 'resource', name: 'Tambang Saham98', resource: 'Besi Mentah' });
  check('[98] (b) Pemilik mendirikan Tambang T1', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const tambang98 = r.data.companyId;
  // (b) IPO: validasi + sukses (harga lokal pemilik, kurs 1 pra-tick).
  r = await SO.post(`/api/shares/${tambang98}/ipo`, { totalShares: 1000, priceLocal: 10000 });
  check('[98] (b) IPO perusahaan T1 DITOLAK (butuh T2+)', r.status === 400, `status=${r.status}`);
  r = await SO.post(`/api/shares/${pabrik98}/ipo`, { totalShares: 50, priceLocal: 10000 });
  check('[98] (b) IPO total 50 DITOLAK (min 100)', r.status === 400, `status=${r.status}`);
  r = await SO.post(`/api/shares/${pabrik98}/ipo`, { totalShares: 1000, priceLocal: 100 });
  check('[98] (b) IPO harga setara < Rp1.000 DITOLAK (min Rp1.000, deterministik di kurs berapa pun)', r.status === 400, `status=${r.status}`);
  r = await SB.post(`/api/shares/${pabrik98}/ipo`, { totalShares: 1000, priceLocal: 10000 });
  check('[98] (b) IPO oleh bukan pemilik DITOLAK (403)', r.status === 403, `status=${r.status}`);
  r = await SO.post(`/api/shares/${pabrik98}/ipo`, { totalShares: 1000, priceLocal: 10000, dividendPct: 30 });
  check('[98] (b) IPO sukses: 1000 lembar, dividen 30%, maks publik 490',
    r.status === 200 && r.data.ok && r.data.maxPublic === 490, `status=${r.status} priceUsd=${r.data.priceUsd}`);
  const ipoPriceUsd98 = r.data.priceUsd; // localToUsd(10000, 1) = 0,55
  r = await SO.post(`/api/shares/${pabrik98}/ipo`, { totalShares: 1000, priceLocal: 10000 });
  check('[98] (b) IPO kedua DITOLAK (sudah go public)', r.status === 400, `status=${r.status}`);
  // (c) Beli IPO: jatah + saldo lokal per pihak.
  const sbBefore98 = await usdOf98(SB);
  const soBefore98 = await usdOf98(SO);
  r = await SB.post(`/api/shares/${pabrik98}/buy`, { shares: 600 });
  check('[98] (c) Beli 600 DITOLAK (> jatah publik 490)', r.status === 400, `status=${r.status}`);
  r = await SB.post(`/api/shares/${pabrik98}/buy`, { shares: 100 });
  check('[98] (c) Beli 100 lembar IPO sukses', r.status === 200 && r.data.ok && r.data.holding === 100, `status=${r.status}`);
  check('[98] (c) Saldo pembeli berkurang usdToLocal(100 × priceUsd, kurs pembeli)',
    eq(await usdOf98(SB), sbBefore98 - usdToLocal98(100 * ipoPriceUsd98, rateOf98(sbId)), 0.05), `delta=${((await usdOf98(SB)) - sbBefore98).toFixed(2)}`);
  check('[98] (c) Saldo pemilik bertambah (dana IPO, kurs pemilik)',
    eq(await usdOf98(SO), soBefore98 + usdToLocal98(100 * ipoPriceUsd98, rateOf98(soId)), 0.05), `delta=${((await usdOf98(SO)) - soBefore98).toFixed(2)}`);
  r = await SO.post(`/api/shares/${pabrik98}/buy`, { shares: 1 });
  check('[98] (c) Pemilik beli saham sendiri DITOLAK (403)', r.status === 403, `status=${r.status}`);
  // (d) Order jual: harga dihitung dari priceUsd IPO + kurs penjual saat ini
  // (kurs e2e bukan 1 — harga lokal mentah Rp20.000 bisa di luar band).
  // Band 50–200% harga IPO; pakai 190% untuk terima (aman dari pembulatan).
  r = await SB.post(`/api/shares/${pabrik98}/sell`, { shares: 40, priceLocal: usdToLocal98(2.5 * ipoPriceUsd98, rateOf98(sbId)) });
  check('[98] (d) Order jual 250% harga IPO DITOLAK (> 200%)', r.status === 400, `status=${r.status}`);
  r = await SB.post(`/api/shares/${pabrik98}/sell`, { shares: 40, priceLocal: usdToLocal98(0.4 * ipoPriceUsd98, rateOf98(sbId)) });
  check('[98] (d) Order jual 40% harga IPO DITOLAK (< 50%)', r.status === 400, `status=${r.status}`);
  r = await SB.post(`/api/shares/${pabrik98}/sell`, { shares: 40, priceLocal: usdToLocal98(1.9 * ipoPriceUsd98, rateOf98(sbId)) });
  check('[98] (d) Order jual 40 @ 190% harga IPO sukses', r.status === 200 && !!r.data.orderId, `status=${r.status} priceUsd=${r.data.priceUsd}`);
  const order98 = r.data.orderId;
  const orderPriceUsd98 = r.data.priceUsd; // ≈ 1,9 × priceUsd IPO
  const SC = new Client();
  SC.extraHeaders = { 'X-Forwarded-For': '127.0.113.213' };
  r = await SC.post('/api/auth/register', { email: 'sahamketiga@test.local', password: 'rahasia123', username: 'saham_ketiga' });
  check('[98] (d) Daftar pemain ketiga', r.status === 200 && r.data.ok, `status=${r.status}`);
  const scId = cid98('saham_ketiga');
  db98.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(scId);
  await voteIfNeeded(SC);
  const sbSellBefore = await usdOf98(SB);
  const scBuyBefore = await usdOf98(SC);
  r = await SC.post(`/api/shares/orders/${order98}/buy`, {});
  check('[98] (d) Pemain ketiga membeli order utuh sukses', r.status === 200 && r.data.ok && r.data.shares === 40, `status=${r.status}`);
  check('[98] (d) Penjual dibayar penuh (kurs penjual)',
    eq(await usdOf98(SB), sbSellBefore + usdToLocal98(40 * orderPriceUsd98, rateOf98(sbId)), 0.05), `delta=${((await usdOf98(SB)) - sbSellBefore).toFixed(2)}`);
  check('[98] (d) Pembeli order membayar penuh (kurs pembeli)',
    eq(await usdOf98(SC), scBuyBefore - usdToLocal98(40 * orderPriceUsd98, rateOf98(scId)), 0.05), `delta=${((await usdOf98(SC)) - scBuyBefore).toFixed(2)}`);
  r = await SC.post(`/api/shares/orders/${order98}/buy`, {});
  check('[98] (d) Beli order yang sudah laku DITOLAK', r.status === 400, `status=${r.status}`);
  r = await SB.post(`/api/shares/${pabrik98}/sell`, { shares: 10, priceLocal: usdToLocal98(ipoPriceUsd98, rateOf98(sbId)) });
  check('[98] (d) Order jual kedua (10 @ 100% IPO) sukses', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
  const order98b = r.data.orderId;
  r = await SB.post(`/api/shares/orders/${order98b}/cancel`, {});
  check('[98] (d) Batal order mengembalikan lembar', r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await SC.post(`/api/shares/${pabrik98}/sell`, { shares: 10, priceLocal: usdToLocal98(1.5 * ipoPriceUsd98, rateOf98(scId)) });
  check('[98] (d) Pemain ketiga pasang order 10 @ 150% IPO', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
  const order98c = r.data.orderId;
  r = await SB.post(`/api/shares/orders/${order98c}/cancel`, {});
  check('[98] (d) Batal order orang lain DITOLAK (403)', r.status === 403, `status=${r.status}`);
  r = await SC.post(`/api/shares/orders/${order98c}/cancel`, {});
  check('[98] (d) Penjual membatalkan ordernya sendiri sukses', r.status === 200, `status=${r.status}`);
  // (e) % dividen (Client.patch — post() e2e mengabaikan argumen method).
  r = await SO.patch(`/api/shares/${pabrik98}/dividend-pct`, { dividendPct: 50 });
  check('[98] (e) Pemilik ubah % dividen 30→50 sukses', r.status === 200 && r.data.dividendPct === 50, `status=${r.status}`);
  r = await SB.patch(`/api/shares/${pabrik98}/dividend-pct`, { dividendPct: 30 });
  check('[98] (e) Bukan pemilik ubah % dividen DITOLAK (403)', r.status === 403, `status=${r.status}`);
  r = await SO.patch(`/api/shares/${pabrik98}/dividend-pct`, { dividendPct: 30 });
  check('[98] (e) % dividen dikembalikan ke 30', r.status === 200 && r.data.dividendPct === 30, `status=${r.status}`);
  // (f) Dividen tick#1: pool 107,1 USD — dikredit lokal per penerima (kurs pasca-tick dari DB).
  r = await SO.post(`/api/companies/${pabrik98}/stock`, { commodity: 'Besi Mentah', qty: 40, tier: 2 });
  check('[98] (f) Stok 40× Besi T2 masuk', r.status === 200, `status=${r.status}`);
  const sbPre1 = await usdOf98(SB);
  const soPre1 = await usdOf98(SO);
  await forceTick(SO);
  await sleep(1000);
  await voteIfNeeded(SO);
  await voteIfNeeded(SB);
  await voteIfNeeded(SJ);
  await voteIfNeeded(SC);
  const sbRate1 = rateOf98(sbId);
  const soRate1 = rateOf98(soId);
  const divSB = await SB.get('/api/shares/dividends');
  const divRowSB = divSB.data?.dividends?.find((x) => x.companyId === pabrik98);
  check('[98] (f) Dividen pembeli: 60 lembar → 6,42 USD, amountLocal = usdToLocal(6,42, kursnya)',
    !!divRowSB && eq(divRowSB.amount, 6.42, 0.01) && eq(divRowSB.amountLocal, usdToLocal98(6.42, sbRate1), 0.05) && eq(divRowSB.productionValue, 357, 0.05),
    `amount=${divRowSB?.amount} amountLocal=${divRowSB?.amountLocal} harap=${usdToLocal98(6.42, sbRate1)} rate=${sbRate1}`);
  check('[98] (f) Saldo pembeli bertambah sebesar dividen lokalnya',
    eq(await usdOf98(SB), sbPre1 + usdToLocal98(6.42, sbRate1), 0.05), `delta=${((await usdOf98(SB)) - sbPre1).toFixed(2)}`);
  const divSO = await SO.get('/api/shares/dividends');
  const divRowSO = divSO.data?.dividends?.find((x) => x.companyId === pabrik98);
  check('[98] (f) Dividen pemilik: 900 lembar + sisa → 96,40 USD → lokal',
    !!divRowSO && eq(divRowSO.amount, 96.40, 0.01) && eq(divRowSO.amountLocal, usdToLocal98(96.40, soRate1), 0.05),
    `amountLocal=${divRowSO?.amountLocal} harap=${usdToLocal98(96.40, soRate1)} rate=${soRate1}`);
  check('[98] (f) Saldo pemilik bertambah sebesar dividen lokalnya',
    eq(await usdOf98(SO), soPre1 + usdToLocal98(96.40, soRate1), 0.05), `delta=${((await usdOf98(SO)) - soPre1).toFixed(2)}`);
  // (g) (a) Jawa Barat: JWRp 100 tidak bisa beli saham Rp10.000/lembar.
  db98.prepare("UPDATE regions SET exchange_rate = 1.734 WHERE name = 'Jawa Barat'").run();
  const sjBefore = await usdOf98(SJ);
  r = await SJ.post(`/api/shares/${pabrik98}/buy`, { shares: 1 });
  check('[98] (g) JWRp 100 TIDAK bisa beli 1 lembar @ Rp10.000 (butuh ~5.767 JWRp)',
    r.status === 400 && eq(await usdOf98(SJ), sjBefore, 0.01),
    `status=${r.status} butuh=${usdToLocal98(ipoPriceUsd98, 1.734)} saldo=${sjBefore}`);
  db98.prepare('UPDATE citizens SET usd = 100000 WHERE id = ?').run(sjId);
  const sjTopup = await usdOf98(SJ);
  r = await SJ.post(`/api/shares/${pabrik98}/buy`, { shares: 10 });
  check('[98] (g) Setelah top-up, beli 10 lembar sukses — bayar usdToLocal(10 × priceUsd, 1,734)',
    r.status === 200 && r.data.ok && r.data.holding === 10 && eq(r.data.costLocal, usdToLocal98(10 * ipoPriceUsd98, 1.734), 0.05),
    `status=${r.status} costLocal=${r.data.costLocal}`);
  check('[98] (g) Saldo SJ berkurang sebesar biaya lokalnya',
    eq(await usdOf98(SJ), sjTopup - usdToLocal98(10 * ipoPriceUsd98, 1.734), 0.05), `delta=${((await usdOf98(SJ)) - sjTopup).toFixed(2)}`);
  // (h) (b) Dividen per penerima tick#2: SJ 10 lembar → 1,07 USD → lokal, bukan 1,07.
  r = await SO.post(`/api/companies/${pabrik98}/stock`, { commodity: 'Besi Mentah', qty: 40, tier: 2 });
  check('[98] (h) Stok 40× Besi T2 masuk lagi', r.status === 200, `status=${r.status}`);
  const sjPre2 = await usdOf98(SJ);
  await forceTick(SO);
  await sleep(1000);
  await voteIfNeeded(SO);
  await voteIfNeeded(SB);
  await voteIfNeeded(SJ);
  await voteIfNeeded(SC);
  const jbRate2 = rateOf98(sjId);
  const expectSJLocal = usdToLocal98(1.07, jbRate2);
  const divSJ = await SJ.get('/api/shares/dividends');
  const divRowSJ = divSJ.data?.dividends?.find((x) => x.companyId === pabrik98);
  check('[98] (h) Dividen SJ: 1,07 USD → amountLocal = usdToLocal(1,07, kurs JB pasca-tick), BUKAN 1,07',
    !!divRowSJ && eq(divRowSJ.amount, 1.07, 0.01) && eq(divRowSJ.amountLocal, expectSJLocal, 0.05) && Math.abs(expectSJLocal - 1.07) > 1000,
    `amount=${divRowSJ?.amount} amountLocal=${divRowSJ?.amountLocal} harap=${expectSJLocal} rateJB=${jbRate2}`);
  check('[98] (h) Saldo SJ bertambah sebesar dividen lokalnya',
    eq(await usdOf98(SJ), sjPre2 + expectSJLocal, 0.05), `delta=${((await usdOf98(SJ)) - sjPre2).toFixed(2)}`);
  // (i) (c) Buyback: hapus Dapur — saldo pemilik dicek dalam lokalnya.
  r = await SO.post('/api/companies', { type: 'light', name: 'Dapur Saham98', level: 2 });
  check('[98] (i) Pemilik mendirikan Dapur T2', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const dapur98 = r.data.companyId;
  const soRate2 = rateOf98(soId);
  const dapurPriceLocal = Math.floor((9999000 / soRate2) * 100) / 100;
  r = await SO.post(`/api/shares/${dapur98}/ipo`, { totalShares: 100, priceLocal: dapurPriceLocal });
  check('[98] (i) IPO Dapur: 100 lembar @ setara Rp9.999.000', r.status === 200 && r.data.ok, `status=${r.status} priceUsd=${r.data.priceUsd}`);
  const dapurPriceUsd98 = r.data.priceUsd;
  db98.prepare('UPDATE citizens SET usd = 1000000000000 WHERE id = ?').run(sbId);
  r = await SB.post(`/api/shares/${dapur98}/buy`, { shares: 49 });
  check('[98] (i) Pembeli membeli 49 lembar Dapur (jatah maks)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  db98.prepare('UPDATE citizens SET usd = 0 WHERE id = ?').run(soId);
  r = await SO.post(`/api/companies/${dapur98}/delete`, {});
  check('[98] (i) Hapus Dapur DITOLAK: saldo pemilik 0 < refund', r.status === 400, `status=${r.status}`);
  db98.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jawa Barat') WHERE id = ?").run(soId);
  db98.prepare("UPDATE regions SET exchange_rate = 1.734 WHERE name = 'Jawa Barat'").run();
  const refundUsd98 = 49 * dapurPriceUsd98;
  const refundLocal98 = usdToLocal98(refundUsd98, 1.734);
  db98.prepare('UPDATE citizens SET usd = 100000 WHERE id = ?').run(soId);
  r = await SO.post(`/api/companies/${dapur98}/delete`, {});
  check('[98] (i) Hapus Dapur DITOLAK: saldo JWRp 100.000 < refund lokal pemilik (logika lama akan lolos)',
    r.status === 400, `status=${r.status} refundLocal=${refundLocal98}`);
  db98.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(refundLocal98 + 50000000, soId);
  const sbPreDel = await usdOf98(SB);
  const soPreDel = await usdOf98(SO);
  r = await SO.post(`/api/companies/${dapur98}/delete`, {});
  check('[98] (i) Hapus Dapur sukses; refundedSharesLocal = usdToLocal(refund, 1,734)',
    r.status === 200 && r.data.ok && eq(r.data.refundedSharesLocal, refundLocal98, 0.05),
    `status=${r.status} refundedLocal=${r.data.refundedSharesLocal} harap=${refundLocal98}`);
  check('[98] (i) Pembeli dibayar kembali 49 lembar Dapur (lokalnya)',
    eq(await usdOf98(SB), sbPreDel + usdToLocal98(refundUsd98, rateOf98(sbId)), 0.05), `delta=${((await usdOf98(SB)) - sbPreDel).toFixed(2)}`);
  check('[98] (i) Saldo pemilik berkurang sebesar refund lokalnya',
    eq(await usdOf98(SO), soPreDel - refundLocal98, 0.05), `delta=${((await usdOf98(SO)) - soPreDel).toFixed(2)}`);
  r = await SO.post(`/api/companies/${pabrik98}/delete`, {});
  check('[98] (i) Hapus Pabrik sukses; refund 110 lembar publik',
    r.status === 200 && r.data.ok && eq(r.data.refundedSharesLocal, usdToLocal98(110 * ipoPriceUsd98, 1.734), 0.05),
    `status=${r.status} refundedLocal=${r.data.refundedSharesLocal}`);
  r = await SB.get('/api/shares');
  check('[98] (i) Holding pembeli kosong + tidak ada listing publik',
    (r.data.holdings || []).length === 0 && (r.data.listings || []).length === 0, `holdings=${r.data.holdings?.length} listings=${r.data.listings?.length}`);
  // (j) Panduan + skema.
  const guide98 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[98] (j) Panduan ekonomi-26 'Saham publik + dividen' ada (total 262)",
    guide98.includes("id: 'ekonomi-26'") && (guide98.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide98.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const ver98 = db98.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[98] (j) Skema 75 setelah migrasi', Number(ver98?.value) === 75, `schema=${ver98?.value}`);

  console.log('\n[99] v7.0.70 — Admin Atur Level Pemain');
  // Admin SEGAR (ADM99, bukan ADM): rate limit admin 120 POST/jam per admin —
  // ADM sudah dipakai ratusan kali sepanjang run dan nyaris habis kuotanya.
  const ADM99 = new Client();
  ADM99.extraHeaders = { 'X-Forwarded-For': '127.0.113.99' };
  r = await ADM99.post('/api/auth/register', { email: 'admin99@e2e.local', password: 'rahasia123', username: 'admin_99', admin_code: 'e2e-bootstrap-code' });
  check('[99] (a) Daftar admin_99 (bootstrap code)', r.status === 200 && r.data.ok, `status=${r.status}`);
  // (a) Pemain target: level 3, xp 150, emas 777.
  const AL99 = new Client();
  AL99.extraHeaders = { 'X-Forwarded-For': '127.0.113.98' };
  r = await AL99.post('/api/auth/register', { email: 'al99@test.local', password: 'rahasia123', username: 'al_99' });
  check('[99] (a) Daftar al_99', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db99 = new DatabaseSync(DB_PATH);
  const meAL0 = (await AL99.get('/api/me')).data;
  // :id endpoint = users.id (BUKAN citizens.id — keduanya beda urutan di e2e).
  const alId = meAL0.user.id;
  db99.prepare('UPDATE citizens SET level = 3, xp = 150, gold = 777 WHERE id = ?').run(meAL0.citizen.id);
  const w99 = (await AL99.get('/api/world')).data;
  check('[99] (a) /api/world: versi 8.0.65', w99.version === EXPECTED_VERSION, `version=${w99.version}`);
  const ver99 = db99.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[99] (a) Skema tetap 67', Number(ver99?.value) === 75, `schema=${ver99?.value}`);

  // (b) Admin naikkan 3 → 25 (tanpa emas level-up; jejak audit + notifikasi).
  r = await ADM99.post(`/api/admin/users/${alId}/level`, { level: 25 });
  check('[99] (b) Admin set level 3 → 25: ok, xp 0', r.status === 200 && r.data.ok && r.data.level === 25 && r.data.xp === 0, `status=${r.status} ${JSON.stringify(r.data)}`);
  const meAL25 = (await AL99.get('/api/me')).data.citizen;
  check('[99] (b) /api/me: level 25, xp 0, emas tetap 777', meAL25.level === 25 && meAL25.xp === 0 && meAL25.gold === 777, `level=${meAL25.level} xp=${meAL25.xp} gold=${meAL25.gold}`);
  const audit99 = db99.prepare("SELECT * FROM admin_actions WHERE target_id = ? AND action = 'level' ORDER BY id DESC LIMIT 1").get(alId);
  check('[99] (b) Jejak audit admin_actions "3 → 25"', !!audit99 && (audit99.detail || '').includes('3 → 25'), `detail=${audit99?.detail}`);
  const notif99 = db99.prepare("SELECT * FROM notifications WHERE citizen_id = ? AND category = 'ADMIN' ORDER BY id DESC LIMIT 1").get(meAL0.citizen.id);
  check('[99] (b) Notifikasi ADMIN ke pemain', !!notif99 && (notif99.title || '').includes('Levelmu diubah admin'), `title=${notif99?.title}`);
  // (c) Turun level 25 → 5 (koreksi level terinflasi).
  r = await ADM99.post(`/api/admin/users/${alId}/level`, { level: 5 });
  check('[99] (c) Admin set level 25 → 5: ok', r.status === 200 && r.data.level === 5 && r.data.xp === 0, `status=${r.status}`);
  // (d) ID bentuk PL-xxx.
  r = await ADM99.post(`/api/admin/users/PL-${String(alId).padStart(6, '0')}/level`, { level: 7 });
  check('[99] (d) ID PL-00000x diterima (level → 7)', r.status === 200 && r.data.level === 7, `status=${r.status}`);
  // (e) Validasi: semua ditolak 400, level tetap 7.
  for (const bad of [0, 101, -3, 5.5, 'abc', undefined, true]) {
    r = await ADM99.post(`/api/admin/users/${alId}/level`, bad === undefined ? {} : { level: bad });
    check(`[99] (e) Level ${String(bad)} → 400`, r.status === 400, `status=${r.status}`);
  }
  const meAL7 = (await AL99.get('/api/me')).data.citizen;
  check('[99] (e) Penolakan tidak mengubah level (tetap 7)', meAL7.level === 7 && meAL7.xp === 0, `level=${meAL7.level}`);
  // (f) User tak dikenal → 404.
  r = await ADM99.post('/api/admin/users/999999/level', { level: 10 });
  check('[99] (f) User tak dikenal (angka) → 404', r.status === 404, `status=${r.status}`);
  r = await ADM99.post('/api/admin/users/PL-999999/level', { level: 10 });
  check('[99] (f) User tak dikenal (PL-xxx) → 404', r.status === 404, `status=${r.status}`);
  r = await ADM99.post('/api/admin/users/xyz/level', { level: 10 });
  check("[99] (f) User tak dikenal ('xyz') → 404", r.status === 404, `status=${r.status}`);
  // (g) Otorisasi.
  r = await AL99.post(`/api/admin/users/${alId}/level`, { level: 10 });
  check('[99] (g) Non-admin → 403', r.status === 403, `status=${r.status}`);
  const anon99 = new Client();
  r = await anon99.post(`/api/admin/users/${alId}/level`, { level: 10 });
  check('[99] (g) Tanpa login → 401', r.status === 401, `status=${r.status}`);
  // (h) Statis: bank-menu menambah ekonomi-27 (total 250) + wiring UI.
  const guide99 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check('[99] (h) Panduan total 262 (bank-menu menambah ekonomi-27)',
    (guide99.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide99.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const appMin99 = await (await fetch(BASE + '/js/app.min.js')).text();
  check('[99] (h) app.min.js memanggil AdminLevel.wire', appMin99.includes('AdminLevel.wire'), 'wire ada di .min');
  const alJs99 = await fetch(BASE + '/js/admin-level.min.js');
  check('[99] (h) /js/admin-level.min.js tersaji (200)', alJs99.status === 200, `status=${alJs99.status}`);
  db99.close();
  console.log('\n[100] v7.0.71 — Menu Bank Pemain + batas 4 bank per negara');
  // (a) Daftar 7 pemain: Q1..Q5 (negara C100), Q6 (negara lain), QL (level 1).
  const Q1 = new Client();
  Q1.extraHeaders = { 'X-Forwarded-For': '127.0.113.214' };
  r = await Q1.post('/api/auth/register', { email: 'bank99a@test.local', password: 'rahasia123', username: 'bank_99_a' });
  check('[100] (a) Daftar bank_99_a (pendiri 1)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const Q2 = new Client();
  Q2.extraHeaders = { 'X-Forwarded-For': '127.0.113.215' };
  r = await Q2.post('/api/auth/register', { email: 'bank99b@test.local', password: 'rahasia123', username: 'bank_99_b' });
  check('[100] (a) Daftar bank_99_b (pendiri 2)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const Q3 = new Client();
  Q3.extraHeaders = { 'X-Forwarded-For': '127.0.113.216' };
  r = await Q3.post('/api/auth/register', { email: 'bank99c@test.local', password: 'rahasia123', username: 'bank_99_c' });
  check('[100] (a) Daftar bank_99_c (pendiri 3)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const Q4 = new Client();
  Q4.extraHeaders = { 'X-Forwarded-For': '127.0.113.217' };
  r = await Q4.post('/api/auth/register', { email: 'bank99d@test.local', password: 'rahasia123', username: 'bank_99_d' });
  check('[100] (a) Daftar bank_99_d (pendiri 4)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const Q5 = new Client();
  Q5.extraHeaders = { 'X-Forwarded-For': '127.0.113.218' };
  r = await Q5.post('/api/auth/register', { email: 'bank99e@test.local', password: 'rahasia123', username: 'bank_99_e' });
  check('[100] (a) Daftar bank_99_e (pendiri 5)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const Q6 = new Client();
  Q6.extraHeaders = { 'X-Forwarded-For': '127.0.113.219' };
  r = await Q6.post('/api/auth/register', { email: 'bank99f@test.local', password: 'rahasia123', username: 'bank_99_f' });
  check('[100] (a) Daftar bank_99_f (negara lain)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const QL = new Client();
  QL.extraHeaders = { 'X-Forwarded-For': '127.0.113.220' };
  r = await QL.post('/api/auth/register', { email: 'bank99g@test.local', password: 'rahasia123', username: 'bank_99_g' });
  check('[100] (a) Daftar bank_99_g (level 1)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const citQ1 = (await Q1.get('/api/me')).data.citizen;
  const citQ2 = (await Q2.get('/api/me')).data.citizen;
  const citQ3 = (await Q3.get('/api/me')).data.citizen;
  const citQ4 = (await Q4.get('/api/me')).data.citizen;
  const citQ5 = (await Q5.get('/api/me')).data.citizen;
  const citQ6 = (await Q6.get('/api/me')).data.citizen;
  const citQL = (await QL.get('/api/me')).data.citizen;
  const db100 = new DatabaseSync(DB_PATH);
  // (a0) Pemilu-wajib (pelajaran [96]/[97]): pilih dulu bila wajib — dua
  // kali (domisili awal, lalu domisili baru setelah pindah wilayah).
  const vote100 = async (cl100) => {
    const meV100 = (await cl100.get('/api/me')).data;
    for (const mv100 of (meV100.mustVote?.elections || [])) {
      if (mv100.type === 'parliament') {
        const cand100 = db100.prepare('SELECT party_id FROM election_candidates WHERE election_id = ? AND party_id IS NOT NULL LIMIT 1').get(mv100.id);
        if (cand100) { r = await cl100.post(`/api/elections/${mv100.id}/vote`, { party_id: cand100.party_id }); check('[100] (a0) Pilih di pemilu parlemen terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      } else {
        const cand100 = db100.prepare('SELECT id FROM election_candidates WHERE election_id = ? LIMIT 1').get(mv100.id);
        if (cand100) { r = await cl100.post(`/api/elections/${mv100.id}/vote`, { candidate_id: cand100.id }); check('[100] (a0) Pilih di pemilu terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      }
    }
  };
  for (const cl100 of [Q1, Q2, Q3, Q4, Q5, Q6, QL]) await vote100(cl100);
  for (const id100 of [citQ1.id, citQ2.id, citQ3.id, citQ4.id, citQ5.id, citQ6.id]) {
    db100.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(id100);
  }
  db100.prepare('UPDATE citizens SET level = 1, gold = 0 WHERE id = ?').run(citQL.id);
  // (a1) Negara C100: wilayah tanpa negara bila masih ada (Q1 mendirikan
  // negara baru); bila habis, pakai negara [97] (sudah ada 1 bank — dihitung
  // sebagai base, jadi hanya 3 bank baru sampai penuh).
  const c97row = db100.prepare('SELECT country_id FROM player_banks WHERE code = ?').get(pb97);
  const country97 = c97row?.country_id;
  check('[100] (a1) Negara [97] terbaca dari country_id banknya', country97 !== null && country97 !== undefined, `country97=${country97}`);
  const free100 = db100.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1').get();
  let region100id;
  let country100;
  let base100;
  if (free100) {
    region100id = free100.id;
    db100.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(region100id, citQ1.id);
    r = await Q1.post('/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('[100] (a1) Q1 mendirikan negara C100', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    country100 = db100.prepare('SELECT country_id FROM regions WHERE id = ?').get(region100id).country_id;
    base100 = 0;
  } else {
    region100id = db100.prepare('SELECT id FROM regions WHERE country_id = ? LIMIT 1').get(country97).id;
    country100 = country97;
    base100 = 1;
  }
  check('[100] (a1) Negara C100 terbentuk', country100 !== null && country100 !== undefined, `country100=${country100} base=${base100}`);
  // Negara lain untuk Q6: negara yang bukan C100 dengan bank < 4.
  const other100 = db100.prepare(`SELECT r.country_id AS cid, COUNT(pb.id) AS n FROM regions r LEFT JOIN player_banks pb ON pb.country_id = r.country_id WHERE r.country_id IS NOT NULL AND r.country_id <> ? GROUP BY r.country_id HAVING COUNT(pb.id) < 4 ORDER BY n ASC, r.country_id ASC LIMIT 1`).get(country100);
  check('[100] (a1) Ada negara lain dengan slot bank', !!other100, `cid=${other100?.cid} banks=${other100?.n}`);
  const regionOther100 = db100.prepare('SELECT id FROM regions WHERE country_id = ? LIMIT 1').get(other100.cid);
  for (const id100 of [citQ1.id, citQ2.id, citQ3.id, citQ4.id, citQ5.id, citQL.id]) {
    db100.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(region100id, id100);
  }
  db100.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(regionOther100.id, citQ6.id);
  for (const cl100 of [Q1, Q2, Q3, Q4, Q5, Q6, QL]) await vote100(cl100);
  // (b/c) Dirikan bank di C100: 4 − base100 sukses, sisanya DITOLAK 400.
  const founders100 = [Q1, Q2, Q3, Q4, Q5];
  const names100 = ['Bank E2E Satu', 'Bank E2E Dua', 'Bank E2E Tiga', 'Bank E2E Empat', 'Bank E2E Lima'];
  const q5goldBefore = (await Q5.get('/api/me')).data.citizen.gold;
  for (let i = 0; i < founders100.length; i++) {
    const fb100 = await founders100[i].post('/api/bank/found', { name: names100[i], savings_rate: 0.01, loan_rate: 0.08 });
    if (i < 4 - base100) {
      check(`[100] (b) Dirikan ${names100[i]} (C100): ok`, fb100.status === 200 && fb100.data.ok, `status=${fb100.status} ${fb100.data.error || ''}`);
    } else {
      check(`[100] (c) Pendiri ke-${i + 1 + base100} di C100: DITOLAK 400`, fb100.status === 400, `status=${fb100.status} ${fb100.data.error || ''}`);
      if (i === 4 - base100) check('[100] (c) Pesan penolakan menyebut "4 bank pemain"', (fb100.data.error || '').includes('4 bank'), `${fb100.data.error || ''}`);
    }
  }
  const cnt100 = db100.prepare('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?').get(country100);
  check('[100] (b) DB: tepat 4 bank pemain di C100', cnt100?.n === 4, `n=${cnt100?.n}`);
  const q5goldAfter = (await Q5.get('/api/me')).data.citizen.gold;
  check('[100] (c) Pendirian gagal: emas Q5 tidak berkurang', Math.abs(q5goldAfter - q5goldBefore) < 0.01, `gold=${q5goldAfter} (sebelum ${q5goldBefore})`);
  // (d) Aturan lama tetap: max 1 bank/pemain + level <10.
  const fb100dup = await Q1.post('/api/bank/found', { name: 'Bank E2E Satu Lagi', savings_rate: 0.01, loan_rate: 0.08 });
  check('[100] (d) Bank kedua untuk Q1: DITOLAK 400', fb100dup.status === 400, `status=${fb100dup.status}`);
  const fb100low = await QL.post('/api/bank/found', { name: 'Bank E2E Kecil', savings_rate: 0.01, loan_rate: 0.08 });
  check('[100] (d) Dirikan bank level 1: DITOLAK 400', fb100low.status === 400, `status=${fb100low.status} ${fb100low.data.error || ''}`);
  check('[100] (d) Pesan penolakan level menyebut "Level 10"', (fb100low.data.error || '').includes('Level 10'), `${fb100low.data.error || ''}`);
  // (e) Pendiri di negara lain → sukses.
  const beforeOther100 = db100.prepare('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?').get(other100.cid);
  const fb100f = await Q6.post('/api/bank/found', { name: 'Bank E2E Enam', savings_rate: 0.01, loan_rate: 0.08 });
  check('[100] (e) Dirikan Bank E2E Enam (negara lain): ok', fb100f.status === 200 && fb100f.data.ok, `status=${fb100f.status} ${fb100f.data.error || ''}`);
  const afterOther100 = db100.prepare('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?').get(other100.cid);
  check('[100] (e) DB: bank di negara lain bertambah 1', afterOther100?.n === (beforeOther100?.n || 0) + 1, `n=${beforeOther100?.n}→${afterOther100?.n}`);
  // (f) GET /api/bank/list: hitungan negara + /api/bank/mine.
  const list100 = await Q5.get('/api/bank/list');
  check('[100] (f) List (C100): myCountryBankCount = 4, limit = 4', list100.data.myCountryBankCount === 4 && list100.data.myCountryBankLimit === 4, `count=${list100.data.myCountryBankCount} limit=${list100.data.myCountryBankLimit}`);
  check('[100] (f) List (C100): myCountryId = C100', list100.data.myCountryId === country100, `myCountryId=${list100.data.myCountryId}`);
  const list100b = await Q6.get('/api/bank/list');
  check('[100] (f) List (negara lain): myCountryId = negara Q6', list100b.data.myCountryId === other100.cid, `myCountryId=${list100b.data.myCountryId}`);
  const mine100 = await Q1.get('/api/bank/mine');
  check('[100] (f) Mine Q1: country_id = C100', mine100.data.bank?.country_id === country100, `country_id=${mine100.data.bank?.country_id}`);
  // (g) Panduan + skema.
  const guide100 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[100] (g) Panduan ekonomi-27 'Menu Bank & batas 4 bank per negara' ada (total 262)",
    guide100.includes("id: 'ekonomi-27'") && (guide100.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide100.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const ver100 = db100.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[100] (g) Skema 75 setelah migrasi', Number(ver100?.value) === 75, `schema=${ver100?.value}`);
  db100.close();
  db98.close();

  console.log('\n[101] v7.0.81 — Paket Bank v2 (bunga tanpa batas, kecepatan transfer, deposito bank pemain)');
  // (a) Daftar 4 pemain: O101 (pemilik), S101 (pengirim), R101 (penerima), N101 (tanpa-negara).
  const db101 = new DatabaseSync(DB_PATH);
  const O101 = new Client();
  O101.extraHeaders = { 'X-Forwarded-For': '127.0.113.221' };
  r = await O101.post('/api/auth/register', { email: 'bank101a@test.local', password: 'rahasia123', username: 'bank_101_o' });
  check('[101] (a) Daftar bank_101_o (pemilik)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const S101 = new Client();
  S101.extraHeaders = { 'X-Forwarded-For': '127.0.113.222' };
  r = await S101.post('/api/auth/register', { email: 'bank101b@test.local', password: 'rahasia123', username: 'bank_101_s' });
  check('[101] (a) Daftar bank_101_s (pengirim)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const R101 = new Client();
  R101.extraHeaders = { 'X-Forwarded-For': '127.0.113.223' };
  r = await R101.post('/api/auth/register', { email: 'bank101c@test.local', password: 'rahasia123', username: 'bank_101_r' });
  check('[101] (a) Daftar bank_101_r (penerima)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const N101 = new Client();
  N101.extraHeaders = { 'X-Forwarded-For': '127.0.113.224' };
  r = await N101.post('/api/auth/register', { email: 'bank101d@test.local', password: 'rahasia123', username: 'bank_101_n' });
  check('[101] (a) Daftar bank_101_n (tanpa-negara)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const citO101 = (await O101.get('/api/me')).data.citizen;
  const citS101 = (await S101.get('/api/me')).data.citizen;
  const citR101 = (await R101.get('/api/me')).data.citizen;
  const citN101 = (await N101.get('/api/me')).data.citizen;
  // (a0) Pemilu-wajib (pelajaran [96]/[97]): pilih dulu bila wajib — dua
  // kali (domisili awal, lalu domisili baru setelah pindah wilayah).
  const vote101 = async (cl101) => {
    const meV101 = (await cl101.get('/api/me')).data;
    for (const mv101 of (meV101.mustVote?.elections || [])) {
      if (mv101.type === 'parliament') {
        const cand101 = db101.prepare('SELECT party_id FROM election_candidates WHERE election_id = ? AND party_id IS NOT NULL LIMIT 1').get(mv101.id);
        if (cand101) { r = await cl101.post(`/api/elections/${mv101.id}/vote`, { party_id: cand101.party_id }); check('[101] (a0) Pilih di pemilu parlemen terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      } else {
        const cand101 = db101.prepare('SELECT id FROM election_candidates WHERE election_id = ? LIMIT 1').get(mv101.id);
        if (cand101) { r = await cl101.post(`/api/elections/${mv101.id}/vote`, { candidate_id: cand101.id }); check('[101] (a0) Pilih di pemilu terbuka', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`); }
      }
    }
  };
  for (const cl101 of [O101, S101, R101, N101]) await vote101(cl101);
  db101.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(citO101.id);
  db101.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(citS101.id);
  // (a1) Negara C101: wilayah tanpa negara bila masih ada (O101 mendirikan
  // negara baru); bila habis, pakai negara lain dengan slot bank < 4 (pola [100]).
  const free101 = db101.prepare('SELECT id FROM regions WHERE country_id IS NULL ORDER BY id LIMIT 1').get();
  let region101id;
  let country101;
  let baseGold101;
  if (free101) {
    region101id = free101.id;
    db101.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(region101id, citO101.id);
    r = await O101.post('/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('[101] (a1) O101 mendirikan negara C101', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    country101 = db101.prepare('SELECT country_id FROM regions WHERE id = ?').get(region101id).country_id;
    baseGold101 = 1400;
  } else {
    const slot101 = db101.prepare(`SELECT r.country_id AS cid, COUNT(pb.id) AS n FROM regions r LEFT JOIN player_banks pb ON pb.country_id = r.country_id WHERE r.country_id IS NOT NULL GROUP BY r.country_id HAVING COUNT(pb.id) < 4 ORDER BY n ASC, r.country_id ASC LIMIT 1`).get();
    check('[101] (a1) Ada negara dengan slot bank (< 4)', !!slot101, `cid=${slot101?.cid} banks=${slot101?.n}`);
    region101id = db101.prepare('SELECT id FROM regions WHERE country_id = ? LIMIT 1').get(slot101.cid).id;
    country101 = slot101.cid;
    baseGold101 = 1500;
  }
  check('[101] (a1) Negara C101 terbentuk', country101 !== null && country101 !== undefined, `country101=${country101} baseGold=${baseGold101}`);
  // Pemilik + pengirim + penerima berdomisili di C101 (pemilik HARUS di sini:
  // negara bank = negara domisili pendiri; cabang fallback tidak mendirikan
  // negara baru, jadi domisili acak pemilik wajib dipindah ke sini).
  for (const id101 of [citO101.id, citS101.id, citR101.id]) {
    db101.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(region101id, id101);
  }
  // Tanpa-negara HARUS benar-benar tanpa negara (pelajaran v7.0.70): patok
  // ke wilayah merdeka; bila tidak ada lagi, lewati cek (i) dengan catatan.
  const freeN101 = db101.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? LIMIT 1').get(region101id);
  let stateless101 = false;
  if (freeN101) {
    db101.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(freeN101.id, citN101.id);
    stateless101 = true;
  }
  for (const cl101 of [O101, S101, R101, N101]) await vote101(cl101);
  // (a2) Bunga TANPA BATAS: dirikan bank tabungan 10% / pinjaman 50%.
  r = await O101.post('/api/bank/found', { name: 'Bank E2E V2', savings_rate: 0.10, loan_rate: 0.50 });
  check('[101] (a2) Dirikan Bank E2E V2 tabungan 10% / pinjaman 50%: ok (tanpa batas)', r.status === 200 && r.data.ok && /^pb_\d+$/.test(r.data.code || ''), `status=${r.status} code=${r.data.code} ${r.data.error || ''}`);
  const pb101 = r.data.code;
  const oGold101a = (await O101.get('/api/me')).data.citizen.gold;
  check('[101] (a2) Biaya pendirian: pemilik emas = base − 500', Math.abs(oGold101a - baseGold101) < 0.01, `gold=${oGold101a} base=${baseGold101}`);
  r = await O101.post('/api/bank/rates', { savings_rate: -0.01, loan_rate: 0.50 });
  check('[101] (a2) Bunga tabungan −1%: DITOLAK 400 (min 0)', r.status === 400, `status=${r.status}`);
  // (b) Perbaikan fallback: myBank = bank pemain di kedua endpoint.
  r = await S101.post('/api/transfer/bank', { bank: pb101 });
  check('[101] (b) Pengirim pilih Bank E2E V2: ok', r.status === 200 && r.data.bank?.id === pb101, `status=${r.status}`);
  const tb101 = await S101.get('/api/transfer/banks');
  check('[101] (b) /api/transfer/banks: myBank = bank pemain (BUKAN Parlementer)', tb101.data.myBank?.id === pb101, `myBank=${tb101.data.myBank?.id}`);
  check('[101] (b) /api/transfer/banks: speedTiers + accountFeePct 1%',
    (tb101.data.speedTiers || []).length === 3 && tb101.data.accountFeePct === 0.01, `tiers=${(tb101.data.speedTiers || []).length} fee=${tb101.data.accountFeePct}`);
  const dbk101 = await S101.get('/api/deposit/banks');
  const dpb101 = (dbk101.data.banks || []).find((x) => x.id === pb101);
  check('[101] (b) /api/deposit/banks: myBank = bank pemain, rate 30h 10%',
    dbk101.data.myBank?.id === pb101 && Math.abs((dpb101?.rates?.[30] || 0) - 0.10) < 0.001, `myBank=${dbk101.data.myBank?.id} rate30=${dpb101?.rates?.[30]}`);
  // (c) Transfer kilat via bank pemain, 10 emas: fee 0,1; speedFee 0,5.
  r = await S101.post('/api/transfer', { currency: 'gold', receiver_id: citR101.id, amount: 10, speed: 'kilat' });
  check('[101] (c) Transfer kilat 10 emas: done, fee 0,1 + speedFee 0,5',
    r.status === 200 && r.data.status === 'done' && Math.abs(r.data.fee - 0.1) < 0.02 && Math.abs(r.data.speedFee - 0.5) < 0.02 && r.data.speedTier === 'kilat',
    `status=${r.status} fee=${r.data.fee} speedFee=${r.data.speedFee}`);
  const sGold101c = (await S101.get('/api/me')).data.citizen.gold;
  const rGold101c = (await R101.get('/api/me')).data.citizen.gold;
  const oGold101c = (await O101.get('/api/me')).data.citizen.gold;
  check('[101] (c) Kilat: pengirim emas 1000 − 10,1 = 989,9', Math.abs(sGold101c - 989.9) < 0.02, `gold=${sGold101c}`);
  check('[101] (c) Kilat: penerima emas 50 + 10 = 60', Math.abs(rGold101c - 60) < 0.02, `gold=${rGold101c}`);
  check('[101] (c) Kilat: pemilik emas base − 0,4', Math.abs(oGold101c - (baseGold101 - 0.4)) < 0.02, `gold=${oGold101c} base=${baseGold101}`);
  const mine101c = await O101.get('/api/bank/mine');
  check('[101] (c) Kilat: fee_earned_gold pemilik = 0,1', Math.abs((mine101c.data.bank?.fee_earned_gold || 0) - 0.1) < 0.02, `fee_earned_gold=${mine101c.data.bank?.fee_earned_gold}`);
  // (d) Transfer rakyat via bank pemain, 20 emas: pending, lalu cair.
  r = await S101.post('/api/transfer', { currency: 'gold', receiver_id: citR101.id, amount: 20, speed: 'rakyat' });
  check('[101] (d) Transfer rakyat 20 emas: pending, fee 0,2 + speedFee 0,1',
    r.status === 200 && r.data.status === 'pending' && Math.abs(r.data.fee - 0.2) < 0.02 && Math.abs(r.data.speedFee - 0.1) < 0.02,
    `status=${r.status} fee=${r.data.fee} speedFee=${r.data.speedFee}`);
  const sGold101d = (await S101.get('/api/me')).data.citizen.gold;
  const oGold101d = (await O101.get('/api/me')).data.citizen.gold;
  check('[101] (d) Rakyat: pengirim emas 989,9 − 20,2 = 969,7', Math.abs(sGold101d - 969.7) < 0.02, `gold=${sGold101d}`);
  check('[101] (d) Rakyat: pemilik emas base − 0,3', Math.abs(oGold101d - (baseGold101 - 0.3)) < 0.02, `gold=${oGold101d} base=${baseGold101}`);
  db101.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, citS101.id);
  await S101.get('/api/me');
  await sleep(500);
  const rGold101d = (await R101.get('/api/me')).data.citizen.gold;
  check('[101] (d) Setelah jatuh tempo: penerima emas 60 + 20 = 80', Math.abs(rGold101d - 80) < 0.02, `gold=${rGold101d}`);
  // (e) Pemilik tidak cukup dana → 400; kecepatan lambat tetap jalan.
  db101.prepare('UPDATE citizens SET gold = 0 WHERE id = ?').run(citO101.id);
  r = await S101.post('/api/transfer', { currency: 'gold', receiver_id: citR101.id, amount: 10, speed: 'kilat' });
  check('[101] (e) Pemilik emas 0: transfer kilat DITOLAK 400',
    r.status === 400 && /lebih lambat/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  const sGold101e = (await S101.get('/api/me')).data.citizen.gold;
  check('[101] (e) Transfer ditolak: pengirim emas tetap 969,7', Math.abs(sGold101e - 969.7) < 0.02, `gold=${sGold101e}`);
  db101.prepare('UPDATE citizens SET gold = 100 WHERE id = ?').run(citO101.id);
  r = await S101.post('/api/transfer', { currency: 'gold', receiver_id: citR101.id, amount: 10, speed: 'rakyat' });
  check('[101] (e) Pemilik emas 100: transfer rakyat ok (speedFee 0,05)', r.status === 200 && r.data.status === 'pending' && Math.abs(r.data.speedFee - 0.05) < 0.02, `status=${r.status} speedFee=${r.data.speedFee}`);
  const oGold101e = (await O101.get('/api/me')).data.citizen.gold;
  check('[101] (e) Rakyat lambat: pemilik emas 100,05', Math.abs(oGold101e - 100.05) < 0.02, `gold=${oGold101e}`);
  db101.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, citS101.id);
  await S101.get('/api/me');
  await sleep(500);
  const rGold101e = (await R101.get('/api/me')).data.citizen.gold;
  check('[101] (e) Setelah jatuh tempo: penerima emas 80 + 10 = 90', Math.abs(rGold101e - 90) < 0.02, `gold=${rGold101e}`);
  // (f) Bank sistem: fee masuk kas negara; biaya kecepatan hangus.
  const tre101b = db101.prepare('SELECT treasury FROM country WHERE id = ?').get(country101);
  r = await S101.post('/api/transfer/bank', { bank: 'parlementer' });
  check('[101] (f) Pengirim pindah ke Parlementer: ok', r.status === 200 && r.data.bank?.id === 'parlementer', `status=${r.status}`);
  r = await S101.post('/api/transfer', { currency: 'gold', receiver_id: citR101.id, amount: 10, speed: 'kilat' });
  check('[101] (f) Transfer kilat via Parlementer: done, fee 0,1 + speedFee 0,5',
    r.status === 200 && r.data.status === 'done' && Math.abs(r.data.fee - 0.1) < 0.02 && Math.abs(r.data.speedFee - 0.5) < 0.02,
    `status=${r.status} fee=${r.data.fee} speedFee=${r.data.speedFee}`);
  const sGold101f = (await S101.get('/api/me')).data.citizen.gold;
  const rGold101f = (await R101.get('/api/me')).data.citizen.gold;
  const oGold101f = (await O101.get('/api/me')).data.citizen.gold;
  check('[101] (f) Sistem: pengirim emas 959,6 − 10,1 = 949,5', Math.abs(sGold101f - 949.5) < 0.02, `gold=${sGold101f}`);
  check('[101] (f) Sistem: penerima emas 90 + 10 = 100', Math.abs(rGold101f - 100) < 0.02, `gold=${rGold101f}`);
  check('[101] (f) Sistem: pemilik bank pemain TIDAK berubah (100,05)', Math.abs(oGold101f - 100.05) < 0.02, `gold=${oGold101f}`);
  const tre101a = db101.prepare('SELECT treasury FROM country WHERE id = ?').get(country101);
  check('[101] (f) Sistem: kas negara (emas) + 0,1 fee transfer', Math.abs(Number(tre101a.treasury) - Number(tre101b.treasury) - 0.1) < 0.02, `before=${tre101b.treasury} after=${tre101a.treasury}`);
  // (g) Deposito di bank pemain: bunga dibayar pemilik; bila tidak cukup → hangus.
  r = await S101.post('/api/transfer/bank', { bank: pb101 });
  check('[101] (g) Pengirim kembali ke Bank E2E V2: ok', r.status === 200 && r.data.bank?.id === pb101, `status=${r.status}`);
  r = await S101.post('/api/deposit', { currency: 'gold', term_days: 30, amount: 10 });
  check('[101] (g) Deposito 10 emas 30h di bank pemain: ok, rate 10%, bunga 1',
    r.status === 200 && r.data.bank?.id === pb101 && Math.abs(r.data.rate - 0.10) < 0.001 && Math.abs(r.data.interest - 1) < 0.02,
    `status=${r.status} rate=${r.data.rate} interest=${r.data.interest}`);
  const dep101a = r.data.id;
  db101.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, dep101a);
  await S101.get('/api/me');
  await sleep(500);
  const sGold101g = (await S101.get('/api/me')).data.citizen.gold;
  const oGold101g = (await O101.get('/api/me')).data.citizen.gold;
  check('[101] (g) Jatuh tempo: pengirim emas 939,5 + 11 = 950,5', Math.abs(sGold101g - 950.5) < 0.02, `gold=${sGold101g}`);
  check('[101] (g) Jatuh tempo: pemilik bayar bunga — emas 100,05 − 1 = 99,05', Math.abs(oGold101g - 99.05) < 0.02, `gold=${oGold101g}`);
  r = await S101.post('/api/deposit', { currency: 'gold', term_days: 30, amount: 10 });
  check('[101] (g) Deposito kedua 10 emas 30h: ok, bunga 1', r.status === 200 && Math.abs(r.data.interest - 1) < 0.02, `status=${r.status} interest=${r.data.interest}`);
  const dep101b = r.data.id;
  db101.prepare('UPDATE citizens SET gold = 0 WHERE id = ?').run(citO101.id);
  db101.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, dep101b);
  await S101.get('/api/me');
  await sleep(500);
  const sGold101h = (await S101.get('/api/me')).data.citizen.gold;
  const depRow101 = db101.prepare('SELECT interest, status FROM deposits WHERE id = ?').get(dep101b);
  check('[101] (g) Bunga hangus: pengirim terima pokok saja (950,5)', Math.abs(sGold101h - 950.5) < 0.02, `gold=${sGold101h}`);
  check('[101] (g) Bunga hangus: baris deposito interest = 0 + matured', depRow101?.status === 'matured' && Math.abs(Number(depRow101?.interest || 0)) < 0.02, `status=${depRow101?.status} interest=${depRow101?.interest}`);
  db101.prepare('UPDATE citizens SET gold = 100 WHERE id = ?').run(citO101.id);
  // (h) Versi + skema + panduan + statis.
  const w101 = (await (await fetch(BASE + '/api/world')).json());
  check('[101] (h) /api/world: versi 8.0.65', w101.version === EXPECTED_VERSION, `version=${w101.version}`);
  const ver101 = db101.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[101] (h) Skema 75 setelah migrasi', Number(ver101?.value) === 75, `schema=${ver101?.value}`);
  const guide101 = await (await fetch(BASE + '/js/guide-data.js')).text();
  check("[101] (h) Panduan ekonomi-28 'Paket bank v2' ada (total 262)",
    guide101.includes("id: 'ekonomi-28'") && (guide101.match(/\{ id: '[^']+', cat: '/g) || []).length === 262,
    `total=${(guide101.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
  const app101 = await (await fetch(BASE + '/js/app.js')).text();
  check('[101] (h) Statis: ROUTES.transfer punya tr-speed + BankTransfer.calc', app101.includes('id="tr-speed"') && app101.includes('BankTransfer.calc'), 'tr-speed + BankTransfer');
  const bt101 = await fetch(BASE + '/js/bank-transfer.js');
  check('[101] (h) /js/bank-transfer.js tersaji (200)', bt101.status === 200, `status=${bt101.status}`);
  const i18n101 = await (await fetch(BASE + '/js/i18n.js')).text();
  check("[101] (h) Statis: i18n transfer.speed + bank.feeEarned ada (id+en)",
    (i18n101.match(/'transfer\.speed'/g) || []).length >= 2 && (i18n101.match(/'bank\.feeEarned'/g) || []).length >= 2, 'i18n');
  // (i) Tanpa-negara: bank default Parlementer; transfer tetap 400.
  if (stateless101) {
    const tbN101 = await N101.get('/api/transfer/banks');
    check('[101] (i) Tanpa-negara: myBank default Parlementer', tbN101.data.myBank?.id === 'parlementer', `myBank=${tbN101.data.myBank?.id}`);
    r = await N101.post('/api/transfer', { currency: 'gold', receiver_id: citR101.id, amount: 10, speed: 'kilat' });
    check('[101] (i) Tanpa kewarganegaraan: transfer DITOLAK 400', r.status === 400, `status=${r.status}`);
  } else {
    check('[101] (i) Dilewati: tidak ada wilayah merdeka untuk pengguna tanpa negara', true, 'semua wilayah sudah bernegara');
  }
  db101.close();

  console.log('\n[102] v7.0.75 — Deteksi akun ganda (1 orang 1 akun)');
  // Device prioritas, IP pendukung. IP loopback/privat dilewati (bukti:
  // ratusan pendaftaran e2e dari 127.0.0.1 lolos — lihat (e) di bawah).
  const db102 = new DatabaseSync(DB_PATH);
  const D1 = new Client();
  D1.extraHeaders = { 'X-Forwarded-For': '203.0.113.51' };
  r = await D1.post('/api/auth/register', { email: 'ganda-a@test.local', password: 'rahasia123', username: 'ganda_a', deviceId: 'dev-101-aaaa', deviceFp: 'aabbccdd00112233' });
  check('[102] (a) Daftar ganda_a (IP 203.0.113.51 + device) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const D2 = new Client();
  D2.extraHeaders = { 'X-Forwarded-For': '203.0.113.51' };
  r = await D2.post('/api/auth/register', { email: 'ganda-b@test.local', password: 'rahasia123', username: 'ganda_b' });
  check('[102] (a) Daftar ganda_b dari IP sama ditolak 403', r.status === 403 && (r.data.error || '').includes('1 orang 1 akun'), `status=${r.status} ${r.data.error || ''}`);
  check('[102] (a) ganda_b tidak terbuat di DB', !db102.prepare('SELECT id FROM users WHERE email = ?').get('ganda-b@test.local'));
  const D3 = new Client();
  D3.extraHeaders = { 'X-Forwarded-For': '203.0.113.52' };
  r = await D3.post('/api/auth/register', { email: 'ganda-c@test.local', password: 'rahasia123', username: 'ganda_c', deviceId: 'dev-101-aaaa', deviceFp: 'aabbccdd00112233' });
  // ganda_c memakai device yang sama dengan ganda_a — TAPI dari IP yang
  // sama pula? Tidak: IP-nya 203.0.113.52 (beda). Yang diuji di sini adalah
  // penolakan via device; ganda_c sendiri HARUSNYA ditolak karena device
  // dev-101-aaaa sudah terikat ganda_a.
  check('[102] (b) Daftar ganda_c device sama (IP beda) ditolak 403', r.status === 403 && (r.data.error || '').includes('1 orang 1 akun'), `status=${r.status} ${r.data.error || ''}`);
  check('[102] (b) ganda_c tidak terbuat di DB', !db102.prepare('SELECT id FROM users WHERE email = ?').get('ganda-c@test.local'));
  const D5 = new Client();
  D5.extraHeaders = { 'X-Forwarded-For': '203.0.113.54' };
  r = await D5.post('/api/auth/register', { email: 'ganda-e@test.local', password: 'rahasia123', username: 'ganda_e' });
  check('[102] (c) Daftar ganda_e (IP baru) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  D5.extraHeaders = { 'X-Forwarded-For': '203.0.113.51' };
  r = await D5.post('/api/auth/login', { email: 'ganda-e@test.local', password: 'rahasia123' });
  check('[102] (c) Login ganda_e dari IP ganda_a TETAP berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  D5.extraHeaders = { 'X-Forwarded-For': '203.0.113.55' };
  r = await D5.post('/api/auth/login', { email: 'ganda-e@test.local', password: 'rahasia123', deviceId: 'dev-101-aaaa', deviceFp: 'aabbccdd00112233' });
  check('[102] (c) Login ganda_e dari device ganda_a TETAP berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const flagIp102 = db102.prepare("SELECT * FROM duplicate_flags WHERE kind = 'ip' AND key = '203.0.113.51' AND status = 'open'").all();
  const flagDev102 = db102.prepare("SELECT * FROM duplicate_flags WHERE kind = 'device' AND key = 'dev-101-aaaa' AND status = 'open'").all();
  check('[102] (c) Flag IP tercatat (open, 1 baris)', flagIp102.length === 1, `n=${flagIp102.length}`);
  check('[102] (c) Flag device tercatat (open, 1 baris)', flagDev102.length === 1, `n=${flagDev102.length}`);
  check('[102] (c) Flag menunjuk akun lain (other_user_id terisi)', !!flagIp102[0]?.other_user_id && !!flagDev102[0]?.other_user_id);
  r = await D5.get('/api/admin/duplicates');
  check('[102] (c) Non-admin ditolak dari /api/admin/duplicates (403)', r.status === 403, `status=${r.status}`);
  r = await ADM.get('/api/admin/duplicates');
  check('[102] (c) Admin baca /api/admin/duplicates (200)', r.status === 200, `status=${r.status}`);
  check('[102] (c) Cluster IP 203.0.113.51 ada (2 akun)', (r.data.ipClusters || []).some((c) => c.key === '203.0.113.51' && c.users.length === 2));
  check('[102] (c) Cluster device dev-101-aaaa ada (2 akun)', (r.data.deviceClusters || []).some((c) => c.key === 'dev-101-aaaa' && c.users.length === 2));
  // (d) Allowlist.
  r = await ADM.post('/api/admin/duplicates/allowlist', { kind: 'ip', value: '203.0.113.51', note: 'keluarga serumah (tes e2e)' });
  check('[102] (d) Tambah allowlist IP (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const D6 = new Client();
  D6.extraHeaders = { 'X-Forwarded-For': '203.0.113.51' };
  r = await D6.post('/api/auth/register', { email: 'ganda-f@test.local', password: 'rahasia123', username: 'ganda_f' });
  check('[102] (d) Daftar ganda_f dari IP allowlist berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  r = await ADM.post('/api/admin/duplicates/allowlist', { kind: 'device', value: 'dev-101-aaaa', note: 'HP keluarga (tes e2e)' });
  check('[102] (d) Tambah allowlist device (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const D7 = new Client();
  D7.extraHeaders = { 'X-Forwarded-For': '203.0.113.78' }; // IP segar — .56 dipakai PC1 di [57].
  r = await D7.post('/api/auth/register', { email: 'ganda-g@test.local', password: 'rahasia123', username: 'ganda_g', deviceId: 'dev-101-aaaa', deviceFp: 'aabbccdd00112233' });
  check('[102] (d) Daftar ganda_g dari device allowlist berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const openAfter102 = db102.prepare("SELECT * FROM duplicate_flags WHERE status = 'open' AND (key = '203.0.113.51' OR key = 'dev-101-aaaa')").all();
  check('[102] (d) Tidak ada flag open tersisa untuk IP/device yang di-allowlist', openAfter102.length === 0, `n=${openAfter102.length}`);
  // (e) Batasan: IP loopback tidak memblokir; sidik jari saja tidak memblokir.
  // (Loopback pakai XFF 127.0.0.201/202 — bucket rate-limit 127.0.0.1 sudah
  // penuh 20 pendaftaran di seksi awal, tapi keduanya tetap loopback.)
  const D8 = new Client();
  D8.extraHeaders = { 'X-Forwarded-For': '127.0.0.201' };
  r = await D8.post('/api/auth/register', { email: 'ganda-h@test.local', password: 'rahasia123', username: 'ganda_h' });
  check('[102] (e) Daftar ganda_h dari 127.0.0.201 berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const D9 = new Client();
  D9.extraHeaders = { 'X-Forwarded-For': '127.0.0.201' };
  r = await D9.post('/api/auth/register', { email: 'ganda-i@test.local', password: 'rahasia123', username: 'ganda_i' });
  check('[102] (e) Daftar ganda_i dari 127.0.0.201 JUGA berhasil (loopback dilewati)', r.status === 200 && r.data.ok, `status=${r.status}`);
  const D10 = new Client();
  D10.extraHeaders = { 'X-Forwarded-For': '203.0.113.57' };
  r = await D10.post('/api/auth/register', { email: 'ganda-j@test.local', password: 'rahasia123', username: 'ganda_j', deviceId: 'dev-101-bbbb', deviceFp: 'ffffffff00000000' });
  check('[102] (e) Daftar ganda_j (device baru, fp ffffffff...) berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
  const D11 = new Client();
  D11.extraHeaders = { 'X-Forwarded-For': '203.0.113.58' };
  r = await D11.post('/api/auth/register', { email: 'ganda-k@test.local', password: 'rahasia123', username: 'ganda_k', deviceId: 'dev-101-cccc', deviceFp: 'ffffffff00000000' });
  check('[102] (e) Daftar ganda_k (device beda, fp SAMA) berhasil — fp bukan kunci blokir', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // (f) Versi + skema.
  const w102 = (await ADM.get('/api/world')).data;
  check('[102] (f) /api/world: versi 8.0.65', w102.version === EXPECTED_VERSION, `version=${w102.version}`);
  const ver102 = db102.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[102] (f) Skema 75 setelah migrasi', Number(ver102?.value) === 75, `schema=${ver102?.value}`);
  db102.close();

  console.log('\n[104] v7.0.81 — Kegunaan Bahan Bangunan (perintah pemilik 3 Des 2026 17:59 WIB)');
  // (a) Pendirian perusahaan kini butuh Bahan Bangunan: tanpa itu → 400 + emas utuh.
  const B104 = new Client();
  B104.extraHeaders = { 'X-Forwarded-For': '127.0.0.211' };
  r = await B104.post('/api/auth/register', { email: 'bahan104@test.local', password: 'rahasia123', username: 'bahan_104' });
  check('[104] (a) Daftar bahan_104', r.status === 200 && r.data.ok, `status=${r.status}`);
  const db104 = new DatabaseSync(DB_PATH);
  const meB104 = (await B104.get('/api/me')).data.citizen;
  const bbId = meB104.id;
  // Flake (v8.0.21, Lane 8 — dibawa ke branch ini supaya CI #44 tidak
  // gugur oleh undian wilayah): seksi-seksi sebelum [104] meninggalkan
  // pemilu parlemen OPEN di sejumlah negara (force-open via DB, mis. [90])
  // — bila wilayah acak B104 jatuh di negara itu, guard mustVote memblokir
  // SEMUA mutasi (403) dan seluruh [104] gagal (20 cek; 2 run CI #44
  // 18:43 + 18:53 WIB). Jepit B104 ke wilayah yang negaranya TIDAK punya
  // pemilu OPEN (termasuk wilayah merdeka) supaya [104] menguji Bahan
  // Bangunan, bukan undian wilayah.
  const safeRegion104 = db104.prepare(`
    SELECT r.id FROM regions r
    WHERE NOT EXISTS (SELECT 1 FROM elections e WHERE e.country_id = r.country_id AND e.status = 'open')
    ORDER BY r.id LIMIT 1`).get();
  check('[104] (a) B104 dijepit ke wilayah tanpa pemilu OPEN', !!safeRegion104, `region=${safeRegion104?.id}`);
  if (safeRegion104) db104.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(safeRegion104.id, safeRegion104.id, bbId);
  db104.prepare('UPDATE citizens SET gold = 100000 WHERE id = ?').run(bbId);
  const com104 = (nm) => db104.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
  const besi104 = com104('Besi Mentah');
  const kayu104 = com104('Kayu');
  const bara104 = com104('Batu Bara');
  const bahan104 = com104('Bahan Bangunan');
  const elek104 = com104('Elektronik');
  const gandum104 = com104('Gandum Mentah');
  const makanan104 = com104('Makanan');
  const setInv104 = (citizenId, commodityId, tier, qty) => db104.prepare(
    'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?'
  ).run(citizenId, commodityId, tier, qty, qty);
  const inv104 = (commodityId, tier = 1) => db104.prepare(
    'SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(bbId, commodityId, tier)?.qty || 0;
  const gold104 = async () => (await B104.get('/api/me')).data.citizen.gold;
  const tick104 = async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    db104.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
    await B104.get('/api/me'); // memicu maybeTick (async)
    await sleep(1500);
  };
  // Seed trio saja (10×), tanpa Bahan Bangunan.
  setInv104(bbId, besi104, 1, 10);
  setInv104(bbId, kayu104, 1, 10);
  setInv104(bbId, bara104, 1, 10);
  setInv104(bbId, elek104, 1, 10);
  let goldBefore104 = await gold104();
  r = await B104.post('/api/companies', { type: 'resource', name: 'Tambang B104', resource: 'Besi Mentah' });
  check('[104] (a) Dirikan tanpa Bahan Bangunan → 400 + pesan bahan', r.status === 400 && /Bahan kurang/.test(r.data.error || ''), `status=${r.status} err=${r.data.error || ''}`);
  check('[104] (a) Emas utuh setelah gagal (atomik)', (await gold104()) === goldBefore104, `emas=${await gold104()}`);
  setInv104(bbId, bahan104, 1, 10);
  goldBefore104 = await gold104();
  r = await B104.post('/api/companies', { type: 'resource', name: 'Tambang B104', resource: 'Besi Mentah' });
  check('[104] (a) Dirikan T1: 100 emas + 10× kelima bahan', r.status === 200 && r.data.cost === 100 && r.data.materials?.length === 5 && r.data.materials?.every((m) => m.qty === 10), `status=${r.status} mats=${JSON.stringify(r.data.materials)}`);
  check('[104] (a) Emas terpotong 100', (await gold104()) === goldBefore104 - 100, `emas=${await gold104()}`);
  check('[104] (a) Kelima bahan habis (10 → 0)', inv104(besi104) === 0 && inv104(kayu104) === 0 && inv104(bara104) === 0 && inv104(bahan104) === 0 && inv104(elek104) === 0, `Besi=${inv104(besi104)} Kayu=${inv104(kayu104)} Batu=${inv104(bara104)} Bahan=${inv104(bahan104)} Elek=${inv104(elek104)}`);
  const tambang104 = r.data.companyId;
  // (b) Upgrade memotong 10× Bahan Bangunan.
  setInv104(bbId, besi104, 1, 10); setInv104(bbId, kayu104, 1, 10); setInv104(bbId, bara104, 1, 10); setInv104(bbId, bahan104, 1, 10); setInv104(bbId, elek104, 1, 10);
  goldBefore104 = await gold104();
  r = await B104.post(`/api/companies/${tambang104}/upgrade`, {});
  check('[104] (b) Upgrade → T2: 50 emas + 10× bahan', r.status === 200 && r.data.level === 2 && r.data.cost === 50 && r.data.materials?.length === 5, `status=${r.status}`);
  check('[104] (b) Bahan Bangunan terpotong 10× (upgrade)', inv104(bahan104) === 0, `Bahan=${inv104(bahan104)}`);
  check('[104] (b) Emas terpotong 50', (await gold104()) === goldBefore104 - 50, `emas=${await gold104()}`);
  // (c) Bangunan konvoi Bengkel Lapangan.
  const cv104 = (await B104.get('/api/convoy')).data;
  const workshop104 = (cv104.buildings || []).find((b) => b.type === 'workshop');
  check('[104] (c) GET /api/convoy: Bengkel Lapangan ada', !!workshop104, JSON.stringify((cv104.buildings || []).map((b) => b.type)));
  check('[104] (c) Bengkel: biaya 10× Bahan Bangunan + 20× Kayu', JSON.stringify((workshop104?.cost || []).map((c) => `${c.name}:${c.qty}`)) === '["Bahan Bangunan:10","Kayu:20"]', JSON.stringify(workshop104?.cost));
  setInv104(bbId, bahan104, 1, 10); setInv104(bbId, kayu104, 1, 20);
  r = await B104.post('/api/convoy/build', { building: 'workshop' });
  check('[104] (c) Bangun Bengkel Lapangan berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[104] (c) Bahan terpotong tepat (Bahan 10 → 0, Kayu 20 → 0)', inv104(bahan104) === 0 && inv104(kayu104) === 0, `Bahan=${inv104(bahan104)} Kayu=${inv104(kayu104)}`);
  r = await B104.post('/api/convoy/build', { building: 'workshop' });
  check('[104] (c) Bangun Bengkel kedua ditolak 400 (satu per jenis)', r.status === 400, `status=${r.status}`);
  // (d) Tick: Bengkel saja +10% (8 → 9); + Gudang Industri menumpuk +21% (8 → 10).
  // Dapur (Industri Ringan T1): 8 Makanan/hari dari 8 Gandum stok.
  setInv104(bbId, besi104, 1, 10); setInv104(bbId, kayu104, 1, 10); setInv104(bbId, bara104, 1, 10); setInv104(bbId, bahan104, 1, 10); setInv104(bbId, elek104, 1, 10);
  r = await B104.post('/api/companies', { type: 'light', name: 'Dapur B104' });
  check('[104] (d) Dapur didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const dapur104 = r.data.companyId;
  setInv104(bbId, gandum104, 1, 40);
  r = await B104.post(`/api/companies/${dapur104}/stock`, { commodity: 'Gandum Mentah', qty: 40 });
  check('[104] (d) Stok Dapur: 40 Gandum masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const foodBefore104 = inv104(makanan104);
  await tick104();
  check('[104] (d) Tick + Bengkel saja: Makanan +9 (8 ×1,1 = 8,8 → 9)', inv104(makanan104) === foodBefore104 + 9, `sebelum=${foodBefore104} sesudah=${inv104(makanan104)}`);
  // Tambah Gudang Industri (langsung via DB — slot Level 1 hanya 1, pola [20]).
  const region104 = db104.prepare('SELECT region_id FROM citizens WHERE id = ?').get(bbId).region_id;
  db104.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)')
    .run(bbId, 5, 'industry', region104, Date.now() + 7 * 86400000, Date.now());
  // (e) Pabrik tetap produksi 10× Bahan Bangunan/hari (tidak rusak).
  setInv104(bbId, besi104, 1, 10); setInv104(bbId, kayu104, 1, 10); setInv104(bbId, bara104, 1, 10); setInv104(bbId, bahan104, 1, 10); setInv104(bbId, elek104, 1, 10);
  r = await B104.post('/api/companies', { type: 'factory', name: 'Pabrik B104', resource: 'Bahan Bangunan' });
  check('[104] (e) Pabrik didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
  const pabrik104 = r.data.companyId;
  setInv104(bbId, besi104, 1, 20);
  r = await B104.post(`/api/companies/${pabrik104}/stock`, { commodity: 'Besi Mentah', qty: 20 });
  check('[104] (e) Stok Pabrik: 20 Besi masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  const foodBefore103b = inv104(makanan104);
  const bahanBefore104 = inv104(bahan104);
  await tick104();
  check('[104] (d) Tick + Bengkel + Gudang: Makanan +10 (8 ×1,21 = 9,68 → 10)', inv104(makanan104) === foodBefore103b + 10, `sebelum=${foodBefore103b} sesudah=${inv104(makanan104)}`);
  check('[104] (e) Tick: Pabrik +10 Bahan Bangunan (20 Besi → 10 unit)', inv104(bahan104) === bahanBefore104 + 10, `sebelum=${bahanBefore104} sesudah=${inv104(bahan104)}`);
  // (f) Pasar: Bahan Bangunan tetap bisa dijual.
  r = await B104.post('/api/market/sell', { scope: 'global', commodity_id: bahan104, tier: 1, qty: 10, price: 1 });
  check('[104] (f) Jual 10× Bahan Bangunan di pasar global berhasil', r.status === 200 && !!r.data.offerId, `status=${r.status} ${r.data.error || ''}`);
  check('[104] (f) Inventaris habis sesudah jual (10 → 0)', inv104(bahan104) === 0, `Bahan=${inv104(bahan104)}`);
  const mkt104 = (await B104.get('/api/market?scope=global')).data;
  check('[104] (f) Penawaran tercatat di /api/market (mine)', (mkt104.mine || []).some((o) => o.commodity_name === 'Bahan Bangunan' && o.qty === 10), `mine=${JSON.stringify((mkt104.mine || []).map((o) => o.commodity_name + ':' + o.qty))}`);
  // (g) Versi + skema.
  const w104 = (await B104.get('/api/world')).data;
  check('[104] (g) /api/world: versi 8.0.65', w104.version === EXPECTED_VERSION, `version=${w104.version}`);
  const ver104 = db104.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
  check('[104] (g) Skema 75 (migrasi komoditas mati)', Number(ver104?.value) === 75, `schema=${ver104?.value}`);
  db104.close();


  // [103] v7.0.81 — Fix #97: ketua partai bisa menunjuk anggota BUKAN
  // warga negara kursi untuk mengisi kursi kosong partainya di negara itu.
  // Skenario bug: partai punya kursi di Kepri, anggotanya warga Nusantara
  // (negara 1) — sebelum fix ia tidak pernah jadi MP dan tidak ada cara
  // mengisi kursi kosong itu (satu-satunya jalan, pindah kewarganegaraan,
  // pun tersembunyi — bug #94). Ditaruh terakhir: akun + negara + partai
  // baru di sini tidak menggeser hitungan seksi sebelumnya.
  console.log('\n[103] v7.0.81 — Fix #97: penunjukan kursi parlemen oleh ketua partai');
  const db103 = new DatabaseSync(DB_PATH);
  const free103 = db103.prepare(`SELECT r.id FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id WHERE r.id NOT IN (SELECT region_id FROM wars WHERE status IN ('active','declared')) GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 2`).all().map((x) => x.id);
  const mk103 = async (email, username, ip) => {
    const cl = new Client();
    cl.extraHeaders = { 'X-Forwarded-For': ip };
    r = await cl.post('/api/auth/register', { email, password: 'rahasia123', username });
    check(`[103] Daftar ${username}`, r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    return { cl, id: (await cl.get('/api/me')).data.citizen.id };
  };
  const KL = await mk103('kursi-ketua@test.local', 'kursi_ketua', '203.0.113.80');
  const K1 = await mk103('kursi-a1@test.local', 'kursi_a1', '203.0.113.81');
  const K2 = await mk103('kursi-a2@test.local', 'kursi_a2', '203.0.113.82');
  const K3 = await mk103('kursi-a3@test.local', 'kursi_a3', '203.0.113.83');
  const OUT = await mk103('kursi-luar@test.local', 'kursi_luar', '203.0.113.84');
  // Negara non-Kepri didirikan sendiri di wilayah bebas kedua (tidak
  // bergantung pada negara 1 — di DB segar belum ada negara sama sekali).
  check('[103] Dua wilayah bebas tersedia (Kepri + Nusantara)', free103.length === 2, `n=${free103.length}`);
  db103.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id IN (?,?)').run(free103[0], free103[1]);
  db103.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(free103[0], free103[0], Date.now() - 4 * 86400000, KL.id);
  db103.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(free103[1], free103[1], Date.now() - 4 * 86400000, K1.id);
  r = await K1.cl.post('/api/countries', { name: 'Nusantara', ideology: 'Konservatisme', system: 'presidensial' });
  check('[103] Anggota non-Kepri mendirikan negara Nusantara', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const nusId103 = r.data.countryId;
  // Nama negara ditetapkan pendiri (POST /api/countries mengabaikan name —
  // negara baru lahir tanpa nama, tampil 'Belum Dinamai').
  r = await K1.cl.post('/api/country/name', { name: 'Nusantara' });
  check('[103] Beri nama Nusantara', r.status === 200 && r.data.name === 'Nusantara', `status=${r.status} ${r.data.error || ''}`);
  for (const u of [K2, OUT]) {
    db103.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500 WHERE id = ?').run(free103[1], free103[1], u.id);
  }
  db103.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500 WHERE id = ?').run(free103[0], free103[0], K3.id);
  r = await KL.cl.post('/api/countries', { name: 'Kepri', ideology: 'Konservatisme', system: 'presidensial' });
  check('[103] Ketua mendirikan negara Kepri', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
  const kepriId = r.data.countryId;
  r = await KL.cl.post('/api/country/name', { name: 'Kepri' });
  check('[103] Beri nama Kepri', r.status === 200 && r.data.name === 'Kepri', `status=${r.status} ${r.data.error || ''}`);
  r = await KL.cl.post('/api/parties', { name: 'Partai Kursi Kepri', tag: 'PKK', ideology: 'Progresif', type: 'open' });
  check('[103] Ketua mendirikan partai (open)', r.status === 200 && r.data.ok && r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
  const party103 = r.data.partyId;
  for (const [u, nm] of [[K1, 'kursi_a1'], [K2, 'kursi_a2'], [K3, 'kursi_a3']]) {
    r = await u.cl.post(`/api/parties/${party103}/join`, {});
    check(`[103] ${nm} gabung partai (member)`, r.status === 200 && r.data.role === 'member', `status=${r.status} role=${r.data.role}`);
  }
  // Partai menang 3 kursi di Kepri (simulasi hasil pemilu parlemen).
  db103.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,3)').run(party103, kepriId);
  // --- (a) Anggota bukan warga Kepri BISA mengisi kursi kosong. ---
  r = await KL.cl.get(`/api/parties/${party103}`);
  const mK1pre = (r.data.members || []).find((m) => m.username === 'kursi_a1');
  const mK3pre = (r.data.members || []).find((m) => m.username === 'kursi_a3');
  const seatsKepriPre = (r.data.mp_seats || []).find((s) => s.country_id === kepriId);
  check('[103] (a) Sebelum ditunjuk: anggota non-Kepri BUKAN MP (repro bug #97)', mK1pre?.is_mp === false, `is_mp=${mK1pre?.is_mp}`);
  check('[103] (a) Detail partai: Kepri 3 kursi, 2 terisi (otomatis: ketua + warga Kepri), 1 kosong', seatsKepriPre?.seats === 3 && seatsKepriPre?.filled === 2 && seatsKepriPre?.available === 1, JSON.stringify(seatsKepriPre));
  check('[103] (a) Anggota warga Kepri SUDAH MP lewat jalur lama', mK3pre?.is_mp === true, `is_mp=${mK3pre?.is_mp}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K1.id, country_id: kepriId, action: 'assign' });
  check('[103] (a) Ketua menunjuk anggota non-Kepri mengisi kursi Kepri (200, 3/3 terisi)', r.status === 200 && r.data.filled === 3 && r.data.available === 0, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await KL.cl.get(`/api/parties/${party103}`);
  const mK1 = (r.data.members || []).find((m) => m.username === 'kursi_a1');
  check('[103] (a) Sesudah ditunjuk: anggota non-Kepri jadi MP (is_mp true, kursi Kepri)', mK1?.is_mp === true && mK1?.mp_country_id === kepriId, JSON.stringify({ is_mp: mK1?.is_mp, mp_country_id: mK1?.mp_country_id }));
  check('[103] (a) Detail partai mencatat penunjukan (mp_assignments)', (r.data.mp_assignments || []).some((a) => a.citizen_id === K1.id && a.country_id === kepriId), JSON.stringify(r.data.mp_assignments));
  r = await K1.cl.get('/api/parliament');
  check('[103] (a) Anggota yang ditunjuk melihat parlemen Kepri (isMp + negara Kepri)', r.status === 200 && r.data.isMp === true && r.data.country?.name === 'Kepri', `isMp=${r.data.isMp} negara=${r.data.country?.name}`);
  r = await K1.cl.post('/api/parliament/law', { title: 'UU Kursi Kepri Tes', content: 'Isi UU tes kursi Kepri.', kind: 'general' });
  check('[103] (a) Anggota yang ditunjuk bisa mengusulkan UU (200)', r.status === 200 && !!r.data.lawId, `status=${r.status} ${r.data.error || ''}`);
  const law103 = r.data.lawId;
  check('[103] (a) UU yang diusulkan tercatat di parlemen Kepri', db103.prepare('SELECT country_id FROM laws WHERE id = ?').get(law103)?.country_id === kepriId, `country_id=${db103.prepare('SELECT country_id FROM laws WHERE id = ?').get(law103)?.country_id}`);
  r = await K1.cl.post('/api/parliament/vote', { law_id: law103, vote: 'yes' });
  check('[103] (a) Anggota yang ditunjuk bisa memilih UU Kepri (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  // --- (b) Pengisian TIDAK melebihi seats. ---
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K2.id, country_id: kepriId, action: 'assign' });
  check('[103] (b) Kursi penuh (3/3): penunjukan kedua ditolak (400)', r.status === 400 && /penuh/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
  check('[103] (b) Penolakan tidak menambah baris penunjukan', db103.prepare('SELECT COUNT(*) AS n FROM party_mp_assignments WHERE party_id = ?').get(party103).n === 1, `n=${db103.prepare('SELECT COUNT(*) AS n FROM party_mp_assignments WHERE party_id = ?').get(party103).n}`);
  // --- (c) Bukan anggota / tanpa wewenang TIDAK bisa mengisi. ---
  r = await K1.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K2.id, country_id: kepriId, action: 'assign' });
  check('[103] (c) Anggota biasa (bukan ketua) tidak bisa menunjuk (403)', r.status === 403, `status=${r.status}`);
  r = await OUT.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K2.id, country_id: kepriId, action: 'assign' });
  check('[103] (c) Bukan anggota partai tidak bisa menunjuk (403)', r.status === 403, `status=${r.status}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: OUT.id, country_id: kepriId, action: 'assign' });
  check('[103] (c) Ketua menunjuk bukan-anggota ditolak (404)', r.status === 404, `status=${r.status}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K2.id, country_id: nusId103, action: 'assign' });
  check('[103] (c) Ketua menunjuk ke negara tanpa kursi partai ditolak (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K1.id, country_id: kepriId, action: 'assign' });
  check('[103] (c) Anggota yang sudah memegang kursi tidak bisa ditunjuk lagi (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K3.id, country_id: kepriId, action: 'assign' });
  check('[103] (c) Anggota yang sudah MP lewat kewarganegaraan tidak perlu ditunjuk (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K2.id, country_id: kepriId, action: 'ngawur' });
  check('[103] (c) Aksi tidak dikenal ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await KL.cl.post('/api/parties/999999/mp-assign', { citizen_id: K2.id, country_id: kepriId, action: 'assign' });
  check('[103] (c) Partai tidak ditemukan (404)', r.status === 404, `status=${r.status}`);
  r = await OUT.cl.post('/api/parliament/vote', { law_id: law103, vote: 'yes' });
  check('[103] (c) Bukan MP tidak bisa memilih UU Kepri (403)', r.status === 403, `status=${r.status}`);
  // --- (d) Anggota parlemen lama (warga negara sama) tidak berubah. ---
  r = await K3.cl.get('/api/parliament');
  check('[103] (d) MP lama tetap MP + parlemennya Kepri', r.status === 200 && r.data.isMp === true && r.data.country?.name === 'Kepri', `isMp=${r.data.isMp} negara=${r.data.country?.name}`);
  r = await K3.cl.post('/api/parliament/law', { title: 'UU MP Lama Tes', content: 'Isi UU tes MP lama.', kind: 'general' });
  check('[103] (d) MP lama tetap bisa mengusulkan UU (200)', r.status === 200 && !!r.data.lawId, `status=${r.status} ${r.data.error || ''}`);
  // --- Copot + kursi kosong lagi + keluar partai membersihkan penunjukan. ---
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K1.id, action: 'remove' });
  check('[103] Copot penunjukan K1 (200)', r.status === 200 && r.data.removed === true, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await K1.cl.get('/api/parliament');
  check('[103] Sesudah dicopot: K1 bukan MP lagi', r.status === 200 && r.data.isMp === false, `isMp=${r.data.isMp}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K1.id, action: 'remove' });
  check('[103] Copot penunjukan yang sudah tidak ada ditolak (400)', r.status === 400, `status=${r.status}`);
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K2.id, country_id: kepriId, action: 'assign' });
  check('[103] Kursi yang kosong bisa diisi anggota lain (K2, 200)', r.status === 200 && r.data.filled === 3, `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await K2.cl.post(`/api/parties/${party103}/leave`, {});
  check('[103] K2 keluar dari partai (200)', r.status === 200 && r.data.ok, `status=${r.status}`);
  check('[103] Keluar partai menghapus penunjukan kursinya', !db103.prepare('SELECT 1 AS x FROM party_mp_assignments WHERE party_id = ? AND citizen_id = ?').get(party103, K2.id), 'baris masih ada');
  r = await KL.cl.post(`/api/parties/${party103}/mp-assign`, { citizen_id: K1.id, country_id: kepriId, action: 'assign' });
  check('[103] Kursi yang ditinggal K2 bisa diisi lagi (K1, 200)', r.status === 200 && r.data.filled === 3, `status=${r.status} ${JSON.stringify(r.data)}`);
  // --- Penunjukan nonaktif otomatis bila partai kehilangan kursi. ---
  db103.prepare('UPDATE party_seats SET seats = 0 WHERE party_id = ? AND country_id = ?').run(party103, kepriId);
  r = await KL.cl.get(`/api/parties/${party103}`);
  const mK1zero = (r.data.members || []).find((m) => m.username === 'kursi_a1');
  check('[103] Partai 0 kursi di Kepri: anggota yang ditunjuk bukan MP lagi', mK1zero?.is_mp === false, `is_mp=${mK1zero?.is_mp}`);
  db103.prepare('UPDATE party_seats SET seats = 3 WHERE party_id = ? AND country_id = ?').run(party103, kepriId);
  r = await KL.cl.get(`/api/parties/${party103}`);
  const mK1back = (r.data.members || []).find((m) => m.username === 'kursi_a1');
  check('[103] Kursi kembali (3): penunjukan aktif lagi tanpa tunjuk ulang', mK1back?.is_mp === true, `is_mp=${mK1back?.is_mp}`);
  // --- Bubarkan partai: penunjukan ikut terhapus (FK ke parties — tanpa
  // ini DELETE FROM parties gagal 23503 di Postgres). ---
  r = await KL.cl.post(`/api/parties/${party103}/dissolve`, {});
  check('[103] Ketua membubarkan partai (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  check('[103] Bubarkan partai menghapus penunjukan kursinya', !db103.prepare('SELECT 1 AS x FROM party_mp_assignments WHERE party_id = ?').get(party103), 'baris masih ada');
  check('[103] Partai benar-benar hilang setelah dibubarkan', !db103.prepare('SELECT 1 AS x FROM parties WHERE id = ?').get(party103), 'partai masih ada');
  db103.close();


  dbS6.close();

  dbN.close();

  stop();
  console.log(`\n[e2e] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[e2e] ERROR:', e); process.exit(1); });
