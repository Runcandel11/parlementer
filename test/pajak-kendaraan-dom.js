// Parlementer — tes DOM Pajak Kendaraan mingguan (v7.0.38, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.48; skema 60 (kolom car_tax_until,
//       plane_tax_until, car_tax_notified_at, plane_tax_notified_at ada).
//   (2) Beli mobil/pesawat SUDAH termasuk minggu pertama pajak: jatuh tempo
//       ≈ sekarang + 7 hari (GET /api/law/status: carTaxUntil/planeTaxUntil).
//   (3) Bayar pajak manual (Rupiah): tarif = 3% dari nilai kendaraan
//       (harga emas × kurs emas→Rupiah). Tanpa penawaran FX, kurs acuan
//       10 USD/emas (Rp183.000): mobil 500 emas → 150 USD/minggu
//       (Rp2.745.000), pesawat 2000 emas → 600 USD/minggu (Rp10.980.000).
//       Bayar 1 minggu → +7 hari dari jatuh tempo lama, bayar 2 minggu →
//       +14 hari; saldo Rupiah berkurang sesuai biaya. Dengan penawaran
//       FX (jual 14 + beli 10), kurs tengah = 12 → pajak mobil 180 USD.
//   (4) Validasi: minggu 0 / 13 ditolak, kendaraan tidak dikenal ditolak,
//       belum punya kendaraan ditolak, saldo kurang ditolak.
//   (5) Kunci: pajak jatuh tempo → travel mobil/pesawat DITOLAK 400 dengan
//       pesan pajak; setelah bayar, travel mobil berhasil (Bensin terpakai).
//   (6) Notifikasi jatuh tempo: sekali per periode (GET /api/law/status
//       memicu 1 notifikasi PAJAK; baca kedua tidak menduplikasi).
//   (7) DOM: halaman #/law menampilkan status pajak + tombol Bayar Pajak;
//       halaman wilayah menampilkan tombol kendaraan TERKUNCI saat pajak
//       jatuh tempo.
//   (8) Statis: entri panduan hukum-10 ada (total 246); kunci i18n
//       law.vehicleTax* ada di id + en; app.js memanggil endpoint bayar.
//   (9) Kurs tengah FX: dengan penawaran jual 14 + beli 10, kurs tengah
//       = 12 USD/emas → pajak mobil 180 USD/minggu; tanpa penawaran,
//       kurs kembali ke acuan 10 USD/emas (Rp183.000).
// Jalankan: node test/pajak-kendaraan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3523);
const DB_PATH = testDbPath('/tmp/parlementer-pajak-kendaraan-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.52';
const WEEK_MS = 7 * 24 * 3600 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, tol = 120000) => Math.abs(Number(a || 0) - Number(b || 0)) <= tol;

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[pajak-kendaraan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pajak-kendaraan-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'pajak-kendaraan-dom-bootstrap' },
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
    if (!up) { console.log('[pajak-kendaraan-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.48', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const db = new DatabaseSync(DB_PATH);
    check('Skema 61: db_meta schema_version = 61',
      db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value === '61',
      `schema_version=${db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value}`);
    const cols = db.prepare('PRAGMA table_info(citizens)').all().map((c) => c.name);
    check('Skema 61: kolom pajak kendaraan ada',
      ['car_tax_until', 'plane_tax_until', 'car_tax_notified_at', 'plane_tax_notified_at'].every((c) => cols.includes(c)), cols.join(','));

    // --- Warga P: beli kendaraan, pajak minggu pertama termasuk ---
    const jar = makeJar(BASE);
    let r = await api(jar, '/api/auth/register', { email: 'warga_pajak@test.local', password: 'rahasia123', username: 'warga_pajak' });
    check('Daftar warga_pajak (API)', r.status === 200 && r.data.ok);
    await api(jar, '/api/tutorial/done', { via: 'test' });
    await api(jar, '/api/announcements/read', { all: true });
    const meId = (await jar('/api/me').then((x) => x.json())).citizen.id;
    // v7.0.48: saldo dalam unit lokal — 50.000.000 lokal @ kurs 1 cukup
    // untuk pajak mobil 1 minggu (Rp2.745.000) + pesawat 2 minggu
    // (Rp21.960.000) + bayar lagi nanti (Rp2.745.000).
    db.prepare('UPDATE citizens SET level = 5, gold = 3000, usd = 50000000 WHERE id = ?').run(meId);
    const jktId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
    db.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(jktId, meId);
    const regions = (await jar('/api/regions').then((x) => x.json())).regions || [];
    const myIsland = regions.find((x) => x.id === jktId)?.island;
    const same = regions.find((x) => x.id !== jktId && x.island === myIsland);
    const other = regions.find((x) => x.island !== myIsland);
    check('Ada wilayah satu pulau + wilayah pulau lain', !!same && !!other, `sama=${same?.name} lain=${other?.name}`);

    const tBuy = Date.now();
    r = await api(jar, '/api/shop/car', {});
    check('Beli mobil 500 emas', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Beli mobil: carTaxUntil ≈ beli + 7 hari (minggu pertama termasuk)',
      approx(r.data.carTaxUntil, tBuy + WEEK_MS), `carTaxUntil=${r.data.carTaxUntil}`);
    r = await api(jar, '/api/shop/plane', {});
    check('Beli pesawat 2000 emas', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Beli pesawat: planeTaxUntil ≈ beli + 7 hari',
      approx(r.data.planeTaxUntil, tBuy + WEEK_MS), `planeTaxUntil=${r.data.planeTaxUntil}`);
    r = await api(jar, '/api/law/status');
    check('GET /api/law/status: carTaxUntil/planeTaxUntil > sekarang',
      Number(r.data.carTaxUntil) > Date.now() && Number(r.data.planeTaxUntil) > Date.now(),
      `car=${r.data.carTaxUntil} plane=${r.data.planeTaxUntil}`);
    check('Tanpa penawaran FX: kurs acuan 10 USD/emas (Rp183.000), pajak mobil 150 USD/minggu (Rp2.745.000), pesawat 600 USD/minggu (Rp10.980.000)',
      r.data.goldFxRate === 10 && r.data.goldFxRateFallback === true
      && r.data.carTaxPerWeek === 150 && r.data.planeTaxPerWeek === 600
      && r.data.carValueUsd === 5000 && r.data.planeValueUsd === 20000,
      `rate=${r.data.goldFxRate} fallback=${r.data.goldFxRateFallback} car=${r.data.carTaxPerWeek} plane=${r.data.planeTaxPerWeek} carVal=${r.data.carValueUsd} planeVal=${r.data.planeValueUsd}`);

    // --- (3) Bayar pajak: tarif + perpanjangan ---
    const usdBefore = db.prepare('SELECT usd FROM citizens WHERE id = ?').get(meId).usd;
    const carUntilBefore = db.prepare('SELECT car_tax_until FROM citizens WHERE id = ?').get(meId).car_tax_until;
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
    check('Bayar pajak mobil 1 minggu = 150 USD (Rp2.745.000)', r.status === 200 && r.data.ok && r.data.cost === 150, `status=${r.status} cost=${r.data.cost}`);
    check('Bayar pajak mobil: paidUntil ≈ jatuh tempo lama + 7 hari',
      approx(r.data.paidUntil, carUntilBefore + WEEK_MS), `paidUntil=${r.data.paidUntil}`);
    check('Bayar pajak mobil: saldo Rupiah −Rp2.745.000 (lokal @ kurs 1)',
      db.prepare('SELECT usd FROM citizens WHERE id = ?').get(meId).usd === usdBefore - 2745000);
    const planeUntilBefore = db.prepare('SELECT plane_tax_until FROM citizens WHERE id = ?').get(meId).plane_tax_until;
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'plane', weeks: 2 });
    check('Bayar pajak pesawat 2 minggu = 1200 USD (Rp21.960.000)', r.status === 200 && r.data.ok && r.data.cost === 1200, `status=${r.status} cost=${r.data.cost}`);
    check('Bayar pajak pesawat: paidUntil ≈ jatuh tempo lama + 14 hari',
      approx(r.data.paidUntil, planeUntilBefore + 2 * WEEK_MS), `paidUntil=${r.data.paidUntil}`);

    // --- (4) Validasi ---
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 0 });
    check('Bayar 0 minggu DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 13 });
    check('Bayar 13 minggu DITOLAK (400, maks 12)', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'motor', weeks: 1 });
    check('Kendaraan tidak dikenal DITOLAK (400)', r.status === 400, `status=${r.status}`);
    const jarQ = makeJar(BASE);
    await api(jarQ, '/api/auth/register', { email: 'warga_tanpa_kendaraan@test.local', password: 'rahasia123', username: 'warga_tanpa_kendaraan' });
    r = await api(jarQ, '/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
    check('Belum punya mobil: bayar pajak DITOLAK (400)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = 500 WHERE id = ?').run(meId);
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'plane', weeks: 1 });
    check('Saldo kurang (500 lokal < Rp10.980.000): bayar DITOLAK (400)', r.status === 400 && String(r.data.error || '').includes('Butuh'), `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = 10000000 WHERE id = ?').run(meId);

    // --- (5) Kunci: pajak jatuh tempo → travel ditolak ---
    db.prepare('UPDATE citizens SET car_tax_until = ?, plane_tax_until = ? WHERE id = ?').run(Date.now() - 1000, Date.now() - 1000, meId);
    r = await api(jar, '/api/regions/travel', { region_id: same.id, mode: 'mobil' });
    check('Pajak mobil jatuh tempo: travel mobil DITOLAK 400 (pesan pajak Rp2.745.000/minggu)',
      r.status === 400 && String(r.data.error || '').includes('Pajak') && String(r.data.error || '').includes('Rp2.745.000'), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jar, '/api/regions/travel', { region_id: other.id, mode: 'pesawat' });
    check('Pajak pesawat jatuh tempo: travel pesawat DITOLAK 400 (pesan pajak Rp10.980.000/minggu)',
      r.status === 400 && String(r.data.error || '').includes('Pajak') && String(r.data.error || '').includes('Rp10.980.000'), `status=${r.status} ${r.data.error || ''}`);
    // Tiket untuk uji travel biasa: warga baru tidak punya Tiket.
    const tiketCom = db.prepare("SELECT id FROM commodities WHERE name = 'Tiket'").get();
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(meId, tiketCom.id, 5, 5);
    r = await api(jar, '/api/regions/travel', { region_id: same.id });
    check('Tiket biasa TETAP bisa saat pajak kendaraan jatuh tempo (hanya kendaraan yang terkunci)',
      r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    // Kembalikan lokasi (travel tiket di atas memindahkan tujuan): batalkan
    // perjalanan + kembalikan region supaya langkah berikut deterministik.
    db.prepare('UPDATE citizens SET travel_to_region_id = NULL, travel_arrives_at = 0, region_id = ? WHERE id = ?').run(jktId, meId);

    // --- (6) Notifikasi jatuh tempo: sekali per periode ---
    r = await api(jar, '/api/law/status');
    await sleep(300);
    const notifCount = () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND category = 'PAJAK' AND title LIKE 'Pajak % jatuh tempo'").get(meId).n;
    check('Notifikasi jatuh tempo terkirim (2× — mobil + pesawat, kategori PAJAK)', notifCount() === 2, `n=${notifCount()}`);
    await api(jar, '/api/law/status');
    await sleep(300);
    check('Baca status kedua: notifikasi TIDAK diduplikasi', notifCount() === 2, `n=${notifCount()}`);

    // --- (7) DOM: panel #/law + tombol travel terkunci ---
    const domLaw = track(await bootDom(BASE + '/#/law', jar, BASE));
    const lawTxt = pageText(domLaw);
    check('DOM #/law: menampilkan status pajak kendaraan',
      lawTxt.includes('Pajak Kendaraan') && lawTxt.includes('JATUH TEMPO'), lawTxt.slice(0, 200));
    check('DOM #/law: tombol Bayar Pajak ada',
      !!domLaw.window.document.querySelector('#btn-pay-car-tax') && !!domLaw.window.document.querySelector('#btn-pay-plane-tax'));
    const domRegion = track(await bootDom(BASE + '/#/regions/' + same.id, jar, BASE));
    const regionTxt = pageText(domRegion);
    check('DOM halaman wilayah: tombol mobil TERKUNCI saat pajak jatuh tempo',
      regionTxt.includes('PAJAK JATUH TEMPO'), regionTxt.slice(0, 300));

    // --- Bayar lagi → travel mobil berhasil (Bensin terpakai) ---
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
    check('Bayar pajak mobil setelah jatuh tempo berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    check('Bayar telat: paidUntil ≈ sekarang + 7 hari (bukan jatuh tempo lama + 7 hari)',
      approx(r.data.paidUntil, Date.now() + WEEK_MS), `paidUntil=${r.data.paidUntil}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 10 });
    check('Beli 10 Bensin = Rp100.000', r.status === 200 && r.data.ok && Math.abs(r.data.cost * 18300 - 100000) < 0.01, `cost=${r.data.cost}`);
    const bensinBefore = db.prepare("SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = 'Bensin')").get(meId).n;
    r = await api(jar, '/api/regions/travel', { region_id: same.id, mode: 'mobil' });
    check('Setelah bayar: travel mobil BERHASIL', r.status === 200 && r.data.mode === 'mobil', `status=${r.status} ${r.data.error || ''}`);
    const fuelNeed = Math.max(1, Math.ceil(r.data.travelMinutes / 5));
    check('Travel mobil: Bensin terpakai = 1 unit/5 menit',
      r.data.fuelUsed?.name === 'Bensin' && r.data.fuelUsed?.qty === fuelNeed, `fuelUsed=${JSON.stringify(r.data.fuelUsed)}`);
    check('Stok Bensin berkurang sesuai pemakaian',
      db.prepare("SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = 'Bensin')").get(meId).n === bensinBefore - fuelNeed);

    // --- Pesawat: warga kedua, kunci → bayar → travel berhasil ---
    const jarR = makeJar(BASE);
    await api(jarR, '/api/auth/register', { email: 'warga_pesawat@test.local', password: 'rahasia123', username: 'warga_pesawat' });
    await api(jarR, '/api/tutorial/done', { via: 'test' });
    const rId = (await jarR('/api/me').then((x) => x.json())).citizen.id;
    // v7.0.48: saldo lokal — 20.000.000 cukup untuk pajak pesawat 1 minggu
    // (Rp10.980.000) + Avtur 10 (Rp233.150).
    db.prepare('UPDATE citizens SET level = 5, gold = 3000, usd = 20000000, region_id = ? WHERE id = ?').run(jktId, rId);
    r = await api(jarR, '/api/shop/plane', {});
    check('Warga kedua beli pesawat', r.status === 200 && r.data.ok, `status=${r.status}`);
    db.prepare('UPDATE citizens SET plane_tax_until = ? WHERE id = ?').run(Date.now() - 1000, rId);
    r = await api(jarR, '/api/regions/travel', { region_id: other.id, mode: 'pesawat' });
    check('Warga kedua: pajak pesawat jatuh tempo → travel DITOLAK 400', r.status === 400 && String(r.data.error || '').includes('Pajak'), `status=${r.status}`);
    r = await api(jarR, '/api/law/vehicle-tax/pay', { vehicle: 'plane', weeks: 1 });
    check('Warga kedua bayar pajak pesawat 1 minggu = 600 USD (Rp10.980.000)', r.status === 200 && r.data.cost === 600, `cost=${r.data.cost}`);
    r = await api(jarR, '/api/shop/fuel', { kind: 'avtur', qty: 10 });
    check('Warga kedua beli 10 Avtur = Rp233.150', r.status === 200 && Math.abs(r.data.cost * 18300 - 233150) < 0.01, `cost=${r.data.cost}`);
    r = await api(jarR, '/api/regions/travel', { region_id: other.id, mode: 'pesawat' });
    check('Warga kedua setelah bayar: travel pesawat BERHASIL', r.status === 200 && r.data.mode === 'pesawat', `status=${r.status} ${r.data.error || ''}`);

    // --- (9) Kurs tengah FX: pajak mengikuti pasar ---
    const nowFx = Date.now();
    db.prepare("INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, expires_at, created_at) VALUES (?,?,?,?,?,?)")
      .run(meId, 'sell', 14, 10, nowFx + 3600000, nowFx);
    db.prepare("INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, expires_at, created_at) VALUES (?,?,?,?,?,?)")
      .run(meId, 'buy', 10, 10, nowFx + 3600000, nowFx);
    r = await api(jar, '/api/law/status');
    check('Kurs tengah FX: (14+10)/2 = 12 USD/emas (bukan fallback)',
      r.data.goldFxRate === 12 && r.data.goldFxRateFallback === false, `rate=${r.data.goldFxRate} fallback=${r.data.goldFxRateFallback}`);
    check('Kurs tengah: pajak mobil/minggu = 3% × 500 × 12 = 180 USD, pesawat 720 USD',
      r.data.carTaxPerWeek === 180 && r.data.planeTaxPerWeek === 720, `car=${r.data.carTaxPerWeek} plane=${r.data.planeTaxPerWeek}`);
    r = await api(jar, '/api/law/vehicle-tax/pay', { vehicle: 'car', weeks: 1 });
    check('Bayar pajak mobil 1 minggu (kurs tengah 12) = 180 USD', r.status === 200 && r.data.cost === 180 && r.data.rate === 12 && r.data.rateFallback === false, `status=${r.status} cost=${r.data.cost} rate=${r.data.rate}`);
    db.prepare('DELETE FROM fx_offers WHERE citizen_id = ?').run(meId);
    r = await api(jar, '/api/law/status');
    check('Tanpa penawaran: kurs kembali ke acuan 10 USD/emas (Rp183.000)',
      r.data.goldFxRate === 10 && r.data.goldFxRateFallback === true && r.data.carTaxPerWeek === 150, `rate=${r.data.goldFxRate} car=${r.data.carTaxPerWeek}`);

    // --- (8) Statis: panduan + i18n + wiring ---
    const guideText = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("Panduan hukum-10 'Pajak kendaraan' ada (total 246 entri)",
      guideText.includes("id: 'hukum-10'") && guideCount === 246, `count=${guideCount}`);
    const i18nText = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf8');
    check('i18n: kunci law.vehicleTax* ada di id + en',
      ['law.vehicleTax', 'law.vehicleValue', 'law.goldRate', 'law.fxRateFallback', 'law.fxRateMid', 'law.payTax', 'law.taxPaidUntil', 'law.taxOverdue', 'law.vehicleTaxNote'].every((k) => i18nText.includes(`'${k}'`)));
    const appSrc = fs.readFileSync(ROOT + 'public/js/app.js', 'utf8');
    check('app.js: memanggil POST /api/law/vehicle-tax/pay', appSrc.includes('/api/law/vehicle-tax/pay'));
    check('app.js: tombol travel terkunci menampilkan PAJAK JATUH TEMPO', appSrc.includes('PAJAK JATUH TEMPO'));
    const gameSrc = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
    check('game.js: tarif pajak kendaraan sesuai desain (3% nilai, kurs acuan 10)',
      gameSrc.includes('VEHICLE_TAX_PCT = 0.03') && gameSrc.includes('GOLD_FX_FALLBACK_RATE_USD = 10')
      && gameSrc.includes('VEHICLE_TAX_WEEK_MS = 7 * DAY_MS') && gameSrc.includes('VEHICLE_TAX_MAX_WEEKS = 12')
      && gameSrc.includes('vehicleTaxWeeklyUsd') && gameSrc.includes('vehicleTaxValueUsd'));

    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[pajak-kendaraan-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[pajak-kendaraan-dom] ERROR:', e); process.exit(1); });
