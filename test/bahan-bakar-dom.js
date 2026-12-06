// Parlementer — tes DOM toko bahan bakar: harga Bensin/Pertamax/Avtur (v7.0.26 + Avtur v7.0.30, jsdom + server sungguhan).
// Membuktikan (tiket Vincent PL-000038, 30 Nov 2026 + perintah pemilik
// 14:17 WIB 30 Nov 2026 — Bensin Rp3 → Rp10.000, Pertamax BARU Rp18.000
// + perintah pemilik 14:40 WIB 30 Nov 2026 — Avtur Rp8 → Rp23.315/liter,
// harga dunia nyata rata-rata nasional per 1 Nov 2026, Kemenhub):
//   (1) /api/world melaporkan versi 7.0.40, skema tetap 55 (tanpa migrasi).
//   (2) ref_usd seed Bensin/Pertamax/Avtur = harga Rupiah ÷ 18300
//       (10000/18300, 18000/18300, 23315/18300), BUKAN 3.00/8.00 USD;
//       ref_gold Bensin 0,02 / Pertamax 0,10 / Avtur 0,13.
//   (3) Beli 10 Bensin → tagihan Rp100.000; saldo usd berkurang persis
//       100000/18300; beli 1000 Bensin (kasus Vincent) → Rp10.000.000,
//       BUKAN Rp54,9 jt.
//   (4) Beli 100 Pertamax → Rp1.800.000; saldo berkurang persis
//       1800000/18300.
//   (5) Beli 100 Avtur → Rp2.331.500; saldo berkurang persis 2331500/18300.
//   (6) Validasi: kind tidak dikenal / qty 0 / qty 1001 ditolak 400;
//       saldo tidak cukup → 400 + pesan error menampilkan Rp10.000.000.
//   (7) Arbitrase sumbangan TERTUTUP: sumbang 1000 Bensin → kas negara
//       +546,45 USD (≈Rp10.000.000), BUKAN +3000 USD (Rp54,9 jt);
//       sumbang 10 Avtur → +12,74 USD (≈Rp233.150, harga dunia nyata).
//   (8) Travel mobil: Bensin = waktu dasar, Pertamax = 75% waktu dasar
//       + bahan bakar Pertamax ikut waktu aktual; tanpa fuel = Bensin;
//       fuel tidak dikenal → 400.
//   (9) DOM: halaman #/law menampilkan Rp10.000/unit + Rp18.000/unit +
//       Rp23.315/unit; panduan hukum-08 (Bensin Rp10.000 / Pertamax Rp18.000)
//       + hukum-09 (Avtur Rp23.315/liter, harga dunia nyata 1 Nov 2026 —
//       Kemenhub) + ekonomi-02 (19 komoditas — v7.0.84: Bahan Bakar dihapus; v8.0.53: + Pakaian); konstanta game.js _RP +
//       Pertamax; halaman #/regions/:id tampil tombol MOBIL + MOBIL · PERTAMAX.
// Jalankan: node test/bahan-bakar-dom.js  (atau: npm run test:bahan-bakar)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3533);
const DB_PATH = testDbPath('/tmp/parlementer-bahan-bakar-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.70';
const RP_PER_USD = 18300;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar(base) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(2500);
  return dom;
}
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';
const usdOf = (db, id) => db.prepare('SELECT usd FROM citizens WHERE id = ?').get(id).usd;
const stockOf = (db, id, name) => db.prepare(
  'SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = ?)',
).get(id, name).n;

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bahan-bakar-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bahan-bakar-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bahan-bakar-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.70', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const db = new DatabaseSync(DB_PATH);
    check('Skema 75: db_meta schema_version = 75',
      db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value === '75',      `schema_version=${db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value}`);

    // --- (2) ref_usd seed: harga Rupiah ÷ 18300, bukan angka Rupiah mentah ---
    const refBensin = db.prepare("SELECT ref_usd, ref_gold FROM commodities WHERE name = 'Bensin'").get();
    const refPertamax = db.prepare("SELECT ref_usd, ref_gold FROM commodities WHERE name = 'Pertamax'").get();
    const refAvtur = db.prepare("SELECT ref_usd, ref_gold FROM commodities WHERE name = 'Avtur'").get();
    check('Seed: ref_usd Bensin = 10000/18300 USD (≈Rp10.000)',
      refBensin && Math.abs(refBensin.ref_usd - 10000 / RP_PER_USD) < 1e-12, `ref_usd=${refBensin?.ref_usd}`);
    check('Seed: komoditas Pertamax ADA, ref_usd = 18000/18300 USD (≈Rp18.000)',
      refPertamax && Math.abs(refPertamax.ref_usd - 18000 / RP_PER_USD) < 1e-12, `ref_usd=${refPertamax?.ref_usd}`);
    check('Seed: ref_usd Avtur = 23315/18300 USD (≈Rp23.315)',
      refAvtur && Math.abs(refAvtur.ref_usd - 23315 / RP_PER_USD) < 1e-12, `ref_usd=${refAvtur?.ref_usd}`);
    check('Seed: ref_gold (Bensin 0,02 / Pertamax 0,10 / Avtur 0,13)',
      refBensin?.ref_gold === 0.02 && refPertamax?.ref_gold === 0.10 && refAvtur?.ref_gold === 0.13,
      `gold=${refBensin?.ref_gold}/${refPertamax?.ref_gold}/${refAvtur?.ref_gold}`);

    // --- Setup warga ---
    const jar = makeJar(BASE);
    let r = await api(jar, '/api/auth/register', { email: 'warga_bensin@test.local', password: 'rahasia123', username: 'bensin_tester' });
    check('Daftar bensin_tester (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/tutorial/done', { via: 'test' });
    check('Tandai tutorial selesai (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/announcements/read', { all: true });
    check('Tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);
    const meId = (await jar('/api/me').then((x) => x.json())).citizen.id;
    // Saldo awal diketahui persis (20.000.000 unit lokal @ kurs 1 =
    // Rp20.000.000) supaya delta saldo bisa ditegaskan — bukan sekadar
    // "berkurang". Cukup untuk 1000 Bensin Rp10.000.000 + 100 Pertamax
    // Rp1.800.000 + 100 Avtur Rp2.331.500, plus perjalanan tes. v7.0.48:
    // saldo tersimpan lokal — delta tagihan = harga Rp ÷ kurs (kurs 1 di
    // sini, tanpa tick), BUKAN harga Rp ÷ 18300.
    db.prepare('UPDATE citizens SET level = 10, gold = 3000, usd = 20000000 WHERE id = ?').run(meId);

    // --- (3) Beli Bensin: 10 unit = Rp100.000, 1000 unit = Rp10.000.000 (kasus Vincent) ---
    let before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 10 });
    check('Beli 10 Bensin = Rp100.000 (bukan 10 USD)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 100000) < 0.01,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis Rp100.000 (lokal @ kurs 1) setelah 10 Bensin',
      Math.abs(usdOf(db, meId) - (before - 100000)) < 0.01, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Bensin = 10 setelah beli 10', stockOf(db, meId, 'Bensin') === 10, `stok=${stockOf(db, meId, 'Bensin')}`);
    before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 1000 });
    check('KASUS VINCENT: beli 1000 Bensin = Rp10.000.000 (bukan Rp54,9 jt)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 10000000) < 0.01,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis Rp10.000.000 (lokal @ kurs 1) setelah 1000 Bensin',
      Math.abs(usdOf(db, meId) - (before - 10000000)) < 0.01, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Bensin = 1010 setelah beli 1000 lagi', stockOf(db, meId, 'Bensin') === 1010, `stok=${stockOf(db, meId, 'Bensin')}`);

    // --- (4) Pertamax: 100 unit = Rp1.800.000 ---
    before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'pertamax', qty: 100 });
    check('Beli 100 Pertamax = Rp1.800.000 (bukan 100 USD)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 1800000) < 0.01,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis Rp1.800.000 (lokal @ kurs 1) setelah 100 Pertamax',
      Math.abs(usdOf(db, meId) - (before - 1800000)) < 0.01, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Pertamax = 100 setelah beli 100', stockOf(db, meId, 'Pertamax') === 100, `stok=${stockOf(db, meId, 'Pertamax')}`);
    r = await api(jar, '/api/law/status', undefined);
    check('GET /api/law/status: stok pertamax = 100',
      r.status === 200 && r.data.pertamax === 100, `pertamax=${r.data.pertamax}`);

    // --- (5) Avtur: 100 unit = Rp2.331.500 ---
    before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'avtur', qty: 100 });
    check('Beli 100 Avtur = Rp2.331.500 (bukan 2331500 USD)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 2331500) < 0.01,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis Rp2.331.500 (lokal @ kurs 1) setelah 100 Avtur',
      Math.abs(usdOf(db, meId) - (before - 2331500)) < 0.01, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Avtur = 100 setelah beli 100', stockOf(db, meId, 'Avtur') === 100, `stok=${stockOf(db, meId, 'Avtur')}`);

    // --- (6) Validasi + saldo tidak cukup (pesan error ber-Rupiah yang benar) ---
    r = await api(jar, '/api/shop/fuel', { kind: 'solar', qty: 10 });
    check('Jenis bahan bakar tidak dikenal DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 0 });
    check('Jumlah 0 DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 1001 });
    check('Jumlah 1001 (di atas maks 1000) DITOLAK (400)', r.status === 400, `status=${r.status}`);
    db.prepare('UPDATE citizens SET usd = 0.0001 WHERE id = ?').run(meId); // ≈Rp0,0001 (lokal)
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 1000 });
    // v7.0.48: pesan kekurangan saldo menyebut kebutuhan dalam unit lokal
    // (kode mata uang daerah wilayah domisili — acak di suite ini), bukan
    // Rupiah: "Butuh 10.000.000 SBRp ..." di kurs 1.
    check('Saldo tidak cukup: beli 1000 Bensin DITOLAK (400) + pesan butuh 10.000.000 (lokal)',
      r.status === 400 && typeof r.data.error === 'string' && r.data.error.includes('10.000.000'),
      `status=${r.status} error=${r.data.error || ''}`);
    check('Saldo TIDAK berubah setelah pembelian gagal', Math.abs(usdOf(db, meId) - 0.0001) < 1e-9, `usd=${usdOf(db, meId)}`);
    db.prepare('UPDATE citizens SET usd = 1000000 WHERE id = ?').run(meId);

    // --- (7) Arbitrase sumbangan TERTUTUP (ref_usd ikut diperbaiki) ---
    r = await api(jar, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Dirikan negara (Level 10, 100 emas) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const country = db.prepare('SELECT id, treasury_usd FROM country').get();
    check('Negara tercatat di DB', !!country, `country_id=${country?.id}`);
    const treasuryBefore = Number(country?.treasury_usd || 0);
    r = await api(jar, '/api/country/donate', { type: 'item', commodity: 'Bensin', qty: 1000 });
    // Nilai sumbangan = round(1000 × 10000/18300 × 100)/100 = 546,45 USD
    // (≈Rp10.000.000 — harga wajar). Sebelum fix: 1000 × 3.00 = 3000 USD
    // (Rp54,9 jt) masuk kas negara.
    check('Sumbang 1000 Bensin: nilai ≈Rp10.000.000 (bukan Rp54,9 jt)',
      r.status === 200 && r.data.ok && Math.abs(Number(r.data.amount) - 546.45) < 0.011,
      `amount=${r.data.amount} status=${r.status} ${r.data.error || ''}`);
    const treasuryAfter = Number(db.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(country.id).treasury_usd);
    check('Kas negara bertambah 546,45 USD saja',
      Math.abs(treasuryAfter - treasuryBefore - 546.45) < 0.011, `sebelum=${treasuryBefore} sesudah=${treasuryAfter}`);
    check('Stok Bensin berkurang 1000 setelah disumbang', stockOf(db, meId, 'Bensin') === 10, `stok=${stockOf(db, meId, 'Bensin')}`);
    // Sumbang Avtur ikut harga baru: 10 × 23315/18300 = 12,74 USD.
    const treasuryBeforeAvtur = Number(db.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(country.id).treasury_usd);
    r = await api(jar, '/api/country/donate', { type: 'item', commodity: 'Avtur', qty: 10 });
    check('Sumbang 10 Avtur: nilai ≈Rp233.150 (harga dunia nyata)',
      r.status === 200 && r.data.ok && Math.abs(Number(r.data.amount) - 12.74) < 0.011,
      `amount=${r.data.amount} status=${r.status} ${r.data.error || ''}`);
    const treasuryAfterAvtur = Number(db.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(country.id).treasury_usd);
    check('Kas negara bertambah 12,74 USD saja (Avtur)',
      Math.abs(treasuryAfterAvtur - treasuryBeforeAvtur - 12.74) < 0.011, `sebelum=${treasuryBeforeAvtur} sesudah=${treasuryAfterAvtur}`);
    check('Stok Avtur berkurang 10 setelah disumbang', stockOf(db, meId, 'Avtur') === 90, `stok=${stockOf(db, meId, 'Avtur')}`);

    // --- (8) Travel mobil: Bensin = waktu dasar, Pertamax = 75% waktu dasar ---
    // Beli mobil dulu (500 emas; emas tersisa 3000 − 100 negara = 2900).
    r = await api(jar, '/api/shop/car', {});
    check('Beli mobil (500 emas) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    // Isi Bensin lagi (stok tinggal 10 setelah disumbang; dua trip Bensin
    // butuh sampai 12 unit) — saldo 1.000.000 lokal cukup (20 × Rp10.000).
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 20 });
    check('Isi 20 Bensin untuk travel (Rp200.000)', r.status === 200 && r.data.ok, `status=${r.status}`);
    // Cari target satu pulau dengan waktu dasar ≥ 8 menit (supaya selisih
    // 25% terlihat jelas: base 8 → Pertamax 6). Lahir acak: bila tidak
    // ada, pindahkan warga ke Jakarta dulu (pola yang sama dipakai e2e).
    let meNow = (await jar('/api/me').then((x) => x.json())).citizen;
    let originId = meNow.region_id;
    let regions = (await jar('/api/regions').then((x) => x.json())).regions || [];
    let origin = regions.find((x) => x.id === originId) || {};
    let target = regions.find((x) => x.id !== originId && x.island && x.island === origin.island && (x.travelMinutes || 0) >= 8);
    if (!target) {
      const jakarta = regions.find((x) => x.name === 'Jakarta');
      db.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(jakarta.id, meId);
      meNow = (await jar('/api/me').then((x) => x.json())).citizen;
      originId = meNow.region_id;
      regions = (await jar('/api/regions').then((x) => x.json())).regions || [];
      origin = regions.find((x) => x.id === originId) || {};
      target = regions.find((x) => x.id !== originId && x.island && x.island === origin.island && (x.travelMinutes || 0) >= 8);
    }
    check('Ada target satu pulau dengan waktu dasar ≥ 8 menit', !!target, `asal=${origin.name} target=${target?.name} base=${target?.travelMinutes}`);
    const base = target.travelMinutes;
    const pertamaxMins = Math.max(1, Math.round(base * 0.75));
    const bensinQty = Math.max(1, Math.ceil(base / 5));
    const pertamaxQty = Math.max(1, Math.ceil(pertamaxMins / 5));
    const forceArrive = () => db.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meId);
    const bensinBefore = stockOf(db, meId, 'Bensin');
    const pertamaxBefore = stockOf(db, meId, 'Pertamax');
    // Trip 1 — Bensin: waktu = dasar, bahan bakar Bensin ikut waktu dasar.
    r = await api(jar, '/api/regions/travel', { region_id: target.id, mode: 'mobil', fuel: 'bensin' });
    check('Trip Bensin: travelMinutes = waktu dasar',
      r.status === 200 && r.data.travelMinutes === base, `travelMinutes=${r.data.travelMinutes} base=${base} ${r.data.error || ''}`);
    check('Trip Bensin: fuelUsed = Bensin, qty = ceil(base/5)',
      r.data.fuelUsed?.name === 'Bensin' && r.data.fuelUsed?.qty === bensinQty, `fuelUsed=${JSON.stringify(r.data.fuelUsed)}`);
    check('Stok Bensin berkurang sesuai trip 1', stockOf(db, meId, 'Bensin') === bensinBefore - bensinQty, `stok=${stockOf(db, meId, 'Bensin')}`);
    forceArrive();
    meNow = (await jar('/api/me').then((x) => x.json())).citizen;
    check('Tiba di wilayah tujuan setelah trip Bensin', meNow.region_id === target.id, `region_id=${meNow.region_id}`);
    // Trip 2 — Pertamax kembali: waktu = 75% dasar, bahan bakar Pertamax
    // ikut waktu AKTUAL (lebih hemat di trip panjang).
    r = await api(jar, '/api/regions/travel', { region_id: originId, mode: 'mobil', fuel: 'pertamax' });
    check('Trip Pertamax: travelMinutes = 75% waktu dasar',
      r.status === 200 && r.data.travelMinutes === pertamaxMins, `travelMinutes=${r.data.travelMinutes} harapkan=${pertamaxMins} base=${base} ${r.data.error || ''}`);
    check('Trip Pertamax: fuelUsed = Pertamax, qty = ceil(waktu aktual/5)',
      r.data.fuelUsed?.name === 'Pertamax' && r.data.fuelUsed?.qty === pertamaxQty, `fuelUsed=${JSON.stringify(r.data.fuelUsed)}`);
    check('Stok Pertamax berkurang sesuai trip 2', stockOf(db, meId, 'Pertamax') === pertamaxBefore - pertamaxQty, `stok=${stockOf(db, meId, 'Pertamax')}`);
    forceArrive();
    meNow = (await jar('/api/me').then((x) => x.json())).citizen;
    check('Kembali ke wilayah asal setelah trip Pertamax', meNow.region_id === originId, `region_id=${meNow.region_id}`);
    // Trip 3 — tanpa field fuel: default Bensin.
    r = await api(jar, '/api/regions/travel', { region_id: target.id, mode: 'mobil' });
    check('Trip tanpa fuel: default Bensin, waktu = dasar',
      r.status === 200 && r.data.travelMinutes === base && r.data.fuelUsed?.name === 'Bensin',
      `travelMinutes=${r.data.travelMinutes} fuelUsed=${JSON.stringify(r.data.fuelUsed)} ${r.data.error || ''}`);
    forceArrive();
    // Fuel tidak dikenal ditolak 400 (bukan diam-diam jadi Bensin).
    r = await api(jar, '/api/regions/travel', { region_id: originId, mode: 'mobil', fuel: 'solar' });
    check('Trip mobil fuel tidak dikenal DITOLAK (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);

    // --- (9) DOM + statis: yang ditampilkan = yang ditagih ---
    const jar3 = makeJar(BASE);
    r = await api(jar3, '/api/auth/register', { email: 'warga_baru_bensin@test.local', password: 'rahasia123', username: 'warga_baru_bensin' });
    check('Daftar warga baru untuk DOM (API)', r.status === 200 && r.data.ok);
    await api(jar3, '/api/tutorial/done', { via: 'test' });
    await api(jar3, '/api/announcements/read', { all: true });
    const domLaw = track(await bootDom(BASE + '/#/law', jar3, BASE));
    const lawTxt = pageText(domLaw);
    check('Halaman #/law: Bensin Rp10.000/unit tampil', lawTxt.includes('Rp10.000/unit'), lawTxt.slice(0, 400));
    check('Halaman #/law: Pertamax Rp18.000/unit tampil', lawTxt.includes('Rp18.000/unit'), lawTxt.slice(0, 400));
    check('Halaman #/law: Avtur Rp23.315/unit tampil', lawTxt.includes('Rp23.315/unit'), lawTxt.slice(0, 400));
    check('Halaman #/law: tombol Beli Pertamax tampil', lawTxt.includes('Beli Pertamax'), lawTxt.slice(0, 400));
    const guideSrc = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    check('Panduan hukum-08: Bensin Rp10.000 + Pertamax Rp18.000 25% lebih cepat',
      guideSrc.includes('Bensin (Rp10.000/unit)') && guideSrc.includes('Pertamax (Rp18.000/unit, 25% lebih cepat'));
    check('Panduan hukum-09: Avtur Rp23.315/unit', guideSrc.includes('Avtur (Rp23.315/unit'));
    check('Panduan ekonomi-02: 19 komoditas, tambah Pertamax',
      guideSrc.includes('19 komoditas yang diperdagangkan') && guideSrc.includes('Bensin, Pertamax, Avtur'));
    const gameSrc = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
    check('game.js: konstanta harga bahan bakar _RP (bukan _USD) + Pertamax 25% lebih cepat',
      gameSrc.includes('FUEL_BENSIN_PRICE_RP = 10000') && gameSrc.includes('FUEL_PERTAMAX_PRICE_RP = 18000')
      && gameSrc.includes('FUEL_AVTUR_PRICE_RP = 23315') && gameSrc.includes('PERTAMAX_SPEED_MULT = 0.75')
      && gameSrc.includes('carTravelMinutes') && !gameSrc.includes('FUEL_BENSIN_PRICE_USD')
      && !gameSrc.includes('FUEL_AVTUR_PRICE_USD'));
    // Halaman wilayah asal (pemain sedang di wilayah tujuan setelah trip 3)
    // menampilkan DUA tombol mobil: Bensin + Pertamax.
    const domRegion = track(await bootDom(BASE + '/#/regions/' + originId, jar, BASE));
    const regionTxt = pageText(domRegion);
    check('Halaman #/regions: tombol MOBIL (Bensin) tampil', regionTxt.includes('MOBIL (~'), regionTxt.slice(0, 600));
    check('Halaman #/regions: tombol MOBIL · PERTAMAX tampil', regionTxt.includes('MOBIL · PERTAMAX'), regionTxt.slice(0, 600));

    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[bahan-bakar-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[bahan-bakar-dom] ERROR:', e); process.exit(1); });
