// Parlementer — tes DOM bursa saham publik + dividen (v7.0.68, jsdom + server sungguhan).
// Diadaptasi ke model mata uang daerah v7.0.46: citizens.usd = UNIT LOKAL (bukan
// USD/Rupiah); denominasi internal saham = acuan USD; konversi per pihak via
// localToUsd/usdToLocal. Saldo seed dalam unit lokal skala pasca-46 (pemain baru
// lahir dengan ~9,15 jt unit lokal) — BUKAN angka USD lama.
// Membuktikan:
//   (1) IPO: perusahaan T1 DITOLAK (butuh T2+); total/harga di luar batas DITOLAK;
//       IPO sukses (total 1000 @ setara Rp10.000, dividen 30%, maks publik 490);
//       IPO kedua DITOLAK; bukan pemilik DITOLAK (403). priceUsd dibaca dari
//       respons (localToUsd membulatkan 2 desimal: Rp10.000 → 0,55 USD).
//   (2) BELI IPO: > jatah publik (600 > 490) DITOLAK; beli 100 sukses —
//       saldo pembeli berkurang sebesar usdToLocal(100 × priceUsd, kurs pembeli),
//       saldo pemilik bertambah sebesar usdToLocal(..., kurs pemilik);
//       pemilik beli saham sendiri DITOLAK.
//   (3) ORDER JUAL: harga di luar band 50–200% harga BERJALAN (v7.0.72;
//       dulu harga IPO) DITOLAK; order sukses (lembar dikunci dari holding);
//       penjual dibayar, pembeli memegang lembar; beli order yang sama
//       DITOLAK; batal order mengembalikan lembar; batal order orang
//       DITOLAK (403).
//   (4) % DIVIDEN: pemilik ubah 30→50 sukses; bukan pemilik DITOLAK;
//       51 DITOLAK; dikembalikan ke 30.
//   (5) DIVIDEN (tick#1): Pabrik T2 produksi 10× Bahan Bangunan (nilai 357 USD)
//       → pool 30% = 107,1; pemegang 60 lembar terima 6,42 USD, 40 lembar
//       terima 4,28, pemilik (900 lembar + sisa) terima 96,40 — SEMUA dikredit
//       dalam mata uang daerah masing-masing (usdToLocal dengan kurs pasca-tick
//       yang dibaca dari DB, bukan angka USD mentah); riwayat dividen tercatat.
//   (a) JAWA BARAT (kurs dipatok 1,734): pemain bersaldo JWRp 100 TIDAK bisa
//       membeli saham Rp10.000/lembar (butuh ~5.767 JWRp); setelah top-up
//       JWRp 100.000, beli 10 lembar membayar usdToLocal(10 × priceUsd, 1,734)
//       sementara pemilik menerima usdToLocal(..., kurs pemilik) — konversi
//       per pihak, bukan sekali.
//   (b) DIVIDEN PER PENERIMA (tick#2): pemegang Jawa Barat (10 lembar) menerima
//       1,07 USD sebagai usdToLocal(1,07, kurs JB pasca-tick) unit lokal —
//       BUKAN 1,07; riwayat amountLocal-nya sama; pemegang lain tetap terima
//       sesuai kursnya.
//   (c) BUYBACK (hapus Dapur): pemilik pindah ke Jawa Barat (kurs 1,734) —
//       saldo JWRp 100.000 DITOLAK hapusnya (refund butuh ~282 jt JWRp;
//       logika lama akan MELOLOSKAN karena 26.776 < 100.000); saldo cukup →
//       hapus sukses, refundedSharesLocal = usdToLocal(refund, 1,734),
//       pembeli dibayar dalam lokalnya.
//   (6) HAPUS PERUSAHAAN PUBLIK: saldo pemilik 0 → hapus DITOLAK (400);
//       saldo cukup → hapus sukses, pemegang dibayar kembali seharga IPO.
//   (7) DOM: #/saham menampilkan bursa (listing + tombol beli + form IPO /
//       % dividen), drawer berisi 'Bursa Saham', #/companies menyebut
//       'go public'; panduan ekonomi-26 ada (total 250); i18n saham.* id+en.
// Jalankan: node test/saham-publik-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3523);
const DB_PATH = testDbPath('/tmp/parlementer-saham-publik-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.72';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cermin helper konversi server (src/game.js) — ekspektasi tes dihitung dari
// rumus yang sama, dengan kurs yang dibaca dari DB (bukan asumsi).
const usdToLocal = (usd, rate) => Math.round(((Number(usd) || 0) * 18300 / (rate || 1)) * 100) / 100;
const localToUsd = (local, rate) => Math.round(((Number(local) || 0) * (rate || 1) / 18300) * 100) / 100;
const close = (a, b, tol = 0.05) => Math.abs(Number(a) - Number(b)) <= tol;

function makeJar() {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
      };
    },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1800);
  return dom;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[saham-publik-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'saham-publik-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domB = null;
  try {
    await sleep(1200);

    const jarO = makeJar();
    const jarB = makeJar();
    const jarC = makeJar();
    const jarD = makeJar();
    let r = await api(jarO, '/api/auth/register', { email: 'pemilikSaham@test.local', password: 'rahasia123', username: 'pemilik_saham' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pembeliSaham@test.local', password: 'rahasia123', username: 'pembeli_saham' });
    check('Daftar pembeli (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'ketigaSaham@test.local', password: 'rahasia123', username: 'ketiga_saham' });
    check('Daftar pemain ketiga (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarD, '/api/auth/register', { email: 'jawaSaham@test.local', password: 'rahasia123', username: 'jawa_saham' });
    check('Daftar pemain Jawa Barat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const db = new DatabaseSync(DB_PATH);
    const cid = (username) => db.prepare('SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?').get(username)?.id;
    const oId = cid('pemilik_saham');
    const bId = cid('pembeli_saham');
    const cId = cid('ketiga_saham');
    const dId = cid('jawa_saham');
    const rateOf = (id) => Number(db.prepare('SELECT r.exchange_rate AS rate FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE c.id = ?').get(id)?.rate || 1);
    // Saldo seed dalam UNIT LOKAL (pasca-46): 100 jt unit ≈ Rp100 jt di kurs 1.
    db.prepare('UPDATE citizens SET gold = 1000, usd = 100000000 WHERE id = ?').run(oId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(bId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(cId);
    // (a) Pemain D: domisili Jawa Barat, kurs dipatok 1,734, saldo JWRp 100.
    db.prepare("UPDATE regions SET exchange_rate = 1.734 WHERE name = 'Jawa Barat'").run();
    db.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jawa Barat'), usd = 100 WHERE id = ?").run(dId);
    check('(a) Pemain D domisili Jawa Barat kurs 1,734', rateOf(dId) === 1.734, `rate=${rateOf(dId)}`);
    const comId = (nm) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara']) {
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId(nm));
    }
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId('Besi Mentah'));

    const doTick = async () => {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
      await api(jarO, '/api/me'); // memicu maybeTick (async)
      await sleep(2500);
    };

    // --- (0) Versi + bursa kosong ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.72', world.version === EXPECTED_VERSION, `version=${world.version}`);
    r = await api(jarB, '/api/shares');
    check('GET /api/shares: batas IPO (T2+, maks publik 49%, dividen default 30%, harga acuan Rp1.000–Rp10.000.000)',
      r.status === 200 && r.data.limits?.ipoMinLevel === 2 && r.data.limits?.maxPublicPct === 49 && r.data.limits?.defaultDividendPct === 30
      && r.data.limits?.priceRpMin === 1000 && r.data.limits?.priceRpMax === 10000000 && typeof r.data.currencyCode === 'string',
      `status=${r.status} limits=${JSON.stringify(r.data.limits || {})} code=${r.data.currencyCode}`);
    check('GET /api/shares: belum ada listing', r.data.listings?.length === 0);

    // --- Pendirian: Pabrik T2 (langsung) + Tambang T1 ---
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Saham', level: 2 });
    check('Pemilik mendirikan Pabrik T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikId = r.data.companyId;
    r = await api(jarO, '/api/companies', { type: 'resource', name: 'Tambang Saham', resource: 'Besi Mentah' });
    check('Pemilik mendirikan Tambang T1 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const tambangId = r.data.companyId;

    // --- (1) IPO (harga diinput dalam mata uang daerah pemilik; kurs pemilik = 1 pra-tick) ---
    r = await api(jarO, `/api/shares/${tambangId}/ipo`, { totalShares: 1000, priceLocal: 10000 });
    check('(1) IPO perusahaan T1 DITOLAK (butuh T2+)', r.status === 400, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 50, priceLocal: 10000 });
    check('(1) IPO total 50 lembar DITOLAK (min 100)', r.status === 400, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 500 });
    check('(1) IPO harga setara Rp500 DITOLAK (min Rp1.000)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 10000 });
    check('(1) IPO oleh bukan pemilik DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 10000, dividendPct: 30 });
    check('(1) IPO sukses: 1000 lembar @ setara Rp10.000, dividen 30%, maks publik 490',
      r.status === 200 && r.data.ok && r.data.maxPublic === 490, `status=${r.status} maxPublic=${r.data.maxPublic} priceUsd=${r.data.priceUsd}`);
    const ipoPriceUsd = r.data.priceUsd; // localToUsd(10000, 1) = 0,55 — dipakai semua ekspektasi biaya
    check('(1) priceUsd IPO = localToUsd(10000, kurs pemilik 1)', close(ipoPriceUsd, 0.55, 0.001), `priceUsd=${ipoPriceUsd}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 10000 });
    check('(1) IPO kedua DITOLAK (sudah go public)', r.status === 400, `status=${r.status}`);

    // --- (2) Beli IPO ---
    const usdOf = async (jar) => (await api(jar, '/api/me')).data?.citizen?.usd;
    const buyerUsdBefore = await usdOf(jarB);
    const ownerUsdBefore = await usdOf(jarO);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 600 });
    check('(2) Beli 600 lembar DITOLAK (> jatah publik 490)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 100 });
    check('(2) Beli 100 lembar IPO sukses', r.status === 200 && r.data.ok && r.data.holding === 100, `status=${r.status} holding=${r.data.holding} costLocal=${r.data.costLocal}`);
    const cost100Local = usdToLocal(100 * ipoPriceUsd, rateOf(bId));
    check('(2) Saldo pembeli berkurang sebesar usdToLocal(100 × priceUsd, kurs pembeli)',
      close(await usdOf(jarB), buyerUsdBefore - cost100Local, 0.05), `delta=${((await usdOf(jarB)) - buyerUsdBefore).toFixed(2)} harap=${(-cost100Local).toFixed(2)}`);
    const ownerGainLocal = usdToLocal(100 * ipoPriceUsd, rateOf(oId));
    check('(2) Saldo pemilik bertambah (dana IPO masuk, kurs pemilik)',
      close(await usdOf(jarO), ownerUsdBefore + ownerGainLocal, 0.05), `delta=${((await usdOf(jarO)) - ownerUsdBefore).toFixed(2)} harap=${ownerGainLocal.toFixed(2)}`);
    r = await api(jarO, `/api/shares/${pabrikId}/buy`, { shares: 1 });
    check('(2) Pemilik beli saham sendiri DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarB, '/api/shares');
    check('(2) GET /api/shares: listing Pabrik — terjual 100, tersedia 390, 1 pemegang, harga lokal = usdToLocal(priceUsd)',
      r.data.listings?.[0]?.soldPublic === 100 && r.data.listings?.[0]?.available === 390 && r.data.listings?.[0]?.holders === 1
      && close(r.data.listings?.[0]?.priceLocal, usdToLocal(ipoPriceUsd, rateOf(bId)), 0.05),
      `sold=${r.data.listings?.[0]?.soldPublic} avail=${r.data.listings?.[0]?.available} priceLocal=${r.data.listings?.[0]?.priceLocal}`);

    // --- (3) Order jual (band 50–200% harga BERJALAN = 0,275–1,10 USD pasca-beli; kurs penjual = 1 pra-tick) ---
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceLocal: 25000 });
    check('(3) Order jual setara Rp25.000 DITOLAK (> 200% harga berjalan)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceLocal: 4000 });
    check('(3) Order jual setara Rp4.000 DITOLAK (< 50% harga berjalan)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceLocal: 20000 });
    check('(3) Order jual 40 lembar @ setara Rp20.000 sukses (batas 200%)', r.status === 200 && r.data.ok && !!r.data.orderId, `status=${r.status} priceUsd=${r.data.priceUsd}`);
    const orderId = r.data.orderId;
    const orderPriceUsd = r.data.priceUsd; // localToUsd(20000, 1) = 1,09
    r = await api(jarB, '/api/shares');
    check('(3) Holding pembeli tinggal 60 (40 dikunci di order)',
      r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 60, `holding=${r.data.holdings?.[0]?.shares}`);
    check('(3) Order muncul di listing bursa (harga lokal = usdToLocal(priceUsd))',
      r.data.listings?.[0]?.orders?.some((o) => o.id === orderId && o.shares === 40 && close(o.priceLocal, usdToLocal(orderPriceUsd, rateOf(bId)), 0.05)), `orders=${JSON.stringify(r.data.listings?.[0]?.orders || [])}`);
    const sellerUsdBefore = await usdOf(jarB);
    const buyer3UsdBefore = await usdOf(jarC);
    r = await api(jarC, `/api/shares/orders/${orderId}/buy`, {});
    check('(3) Pemain ketiga membeli order (utuh) sukses', r.status === 200 && r.data.ok && r.data.shares === 40, `status=${r.status} costLocal=${r.data.costLocal}`);
    const costOrderLocal = usdToLocal(40 * orderPriceUsd, rateOf(cId));
    check('(3) Penjual dibayar penuh harga order (kurs penjual)',
      close(await usdOf(jarB), sellerUsdBefore + usdToLocal(40 * orderPriceUsd, rateOf(bId)), 0.05), `delta=${((await usdOf(jarB)) - sellerUsdBefore).toFixed(2)}`);
    check('(3) Pembeli order membayar penuh (kurs pembeli)',
      close(await usdOf(jarC), buyer3UsdBefore - costOrderLocal, 0.05), `delta=${((await usdOf(jarC)) - buyer3UsdBefore).toFixed(2)} harap=${(-costOrderLocal).toFixed(2)}`);
    r = await api(jarC, `/api/shares/orders/${orderId}/buy`, {});
    check('(3) Beli order yang sudah laku DITOLAK', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 10, priceLocal: 10000 });
    check('(3) Order jual kedua (10 @ setara Rp10.000) sukses', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
    const order2 = r.data.orderId;
    r = await api(jarB, `/api/shares/orders/${order2}/cancel`, {});
    check('(3) Batal order mengembalikan lembar ke holding', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/shares');
    check('(3) Holding pembeli kembali 60 setelah batal', r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 60, `holding=${r.data.holdings?.[0]?.shares}`);
    r = await api(jarC, `/api/shares/${pabrikId}/sell`, { shares: 10, priceLocal: 15000 });
    check('(3) Pemain ketiga pasang order 10 @ setara Rp15.000', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
    const order3 = r.data.orderId;
    r = await api(jarB, `/api/shares/orders/${order3}/cancel`, {});
    check('(3) Batal order orang lain DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarC, `/api/shares/orders/${order3}/cancel`, {});
    check('(3) Penjual membatalkan ordernya sendiri sukses', r.status === 200, `status=${r.status}`);

    // --- (4) % dividen ---
    r = await api(jarO, `/api/shares/${pabrikId}/dividend-pct`, { dividendPct: 50 }, 'PATCH');
    check('(4) Pemilik ubah % dividen 30→50 sukses', r.status === 200 && r.data.dividendPct === 50, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/dividend-pct`, { dividendPct: 30 }, 'PATCH');
    check('(4) Bukan pemilik ubah % dividen DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/dividend-pct`, { dividendPct: 51 }, 'PATCH');
    check('(4) % dividen 51 DITOLAK (maks 50)', r.status === 400, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/dividend-pct`, { dividendPct: 30 }, 'PATCH');
    check('(4) % dividen dikembalikan ke 30', r.status === 200 && r.data.dividendPct === 30, `status=${r.status}`);

    // --- (5) Dividen via tick#1 (kurs dihitung ulang tick SEBELUM dividen — baca kurs pasca-tick dari DB) ---
    r = await api(jarO, `/api/companies/${pabrikId}/stock`, { commodity: 'Besi Mentah', qty: 40, tier: 2 });
    check('(5) Stok 40× Besi T2 masuk (bahan produksi hari ini)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const bUsdPreTick = await usdOf(jarB);
    const cUsdPreTick = await usdOf(jarC);
    const oUsdPreTick = await usdOf(jarO);
    await doTick();
    const bRate1 = rateOf(bId);
    const cRate1 = rateOf(cId);
    const oRate1 = rateOf(oId);
    const divB = await api(jarB, '/api/shares/dividends');
    const divRowB = divB.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(5) Dividen pembeli tercatat (60 lembar): nilai produksi 357 USD, terima 6,42 USD → lokal sesuai kursnya',
      !!divRowB && close(divRowB.productionValue, 357, 0.05) && close(divRowB.amount, 6.42, 0.01)
      && close(divRowB.amountLocal, usdToLocal(6.42, bRate1), 0.05)
      && close(divRowB.productionValueLocal, usdToLocal(357, bRate1), 0.05),
      `amount=${divRowB?.amount} amountLocal=${divRowB?.amountLocal} harapLocal=${usdToLocal(6.42, bRate1)} rateB=${bRate1}`);
    check('(5) Saldo pembeli bertambah sebesar dividen lokalnya (bukan 6,42 mentah)',
      close(await usdOf(jarB), bUsdPreTick + usdToLocal(6.42, bRate1), 0.05), `delta=${((await usdOf(jarB)) - bUsdPreTick).toFixed(2)} harap=${usdToLocal(6.42, bRate1)}`);
    const divC = await api(jarC, '/api/shares/dividends');
    const divRowC = divC.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(5) Dividen pemain ketiga tercatat (40 lembar → 4,28 USD → lokal)',
      !!divRowC && close(divRowC.amount, 4.28, 0.01) && close(divRowC.amountLocal, usdToLocal(4.28, cRate1), 0.05),
      `amountLocal=${divRowC?.amountLocal} harap=${usdToLocal(4.28, cRate1)} rateC=${cRate1}`);
    check('(5) Saldo pemain ketiga bertambah sebesar dividen lokalnya',
      close(await usdOf(jarC), cUsdPreTick + usdToLocal(4.28, cRate1), 0.05), `delta=${((await usdOf(jarC)) - cUsdPreTick).toFixed(2)}`);
    const divO = await api(jarO, '/api/shares/dividends');
    const divRowO = divO.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(5) Dividen pemilik tercatat (900 lembar + sisa pembulatan → 96,40 USD → lokal)',
      !!divRowO && close(divRowO.amount, 96.40, 0.01) && close(divRowO.amountLocal, usdToLocal(96.40, oRate1), 0.05),
      `amountLocal=${divRowO?.amountLocal} harap=${usdToLocal(96.40, oRate1)} rateO=${oRate1}`);
    check('(5) Saldo pemilik bertambah sebesar dividen pemilik (lokal)',
      close(await usdOf(jarO), oUsdPreTick + usdToLocal(96.40, oRate1), 0.05), `delta=${((await usdOf(jarO)) - oUsdPreTick).toFixed(2)}`);

    // --- (a) Jawa Barat: saldo JWRp 100 TIDAK bisa beli 1 lembar @ harga berjalan ---
    // (v7.0.72: beli IPO membayar HARGA BERJALAN, bukan harga IPO — harga
    // sudah naik pasca-tick#1 karena Pabrik berproduksi + ada pembelian.)
    db.prepare("UPDATE regions SET exchange_rate = 1.734 WHERE name = 'Jawa Barat'").run();
    check('(a) Kurs Jawa Barat dipatok lagi 1,734 pasca-tick', rateOf(dId) === 1.734, `rate=${rateOf(dId)}`);
    const listA = (await api(jarD, '/api/shares')).data?.listings?.find((x) => x.companyId === pabrikId);
    const curUsdA = listA?.currentPriceUsd ?? ipoPriceUsd;
    check('(a) Harga berjalan pasca-tick#1 NAIK dari IPO (produksi + beli)',
      curUsdA > ipoPriceUsd && listA?.changeVsIpoPct > 0 && listA?.dayChangePct > 0,
      `current=${curUsdA} ipo=${ipoPriceUsd} vsIPO=${listA?.changeVsIpoPct}% hari=${listA?.dayChangePct}%`);
    const dUsdBefore = await usdOf(jarD);
    r = await api(jarD, `/api/shares/${pabrikId}/buy`, { shares: 1 });
    const needLocal1 = usdToLocal(curUsdA, 1.734);
    check('(a) JWRp 100 TIDAK bisa beli 1 lembar @ harga berjalan (butuh ribuan JWRp)',
      r.status === 400 && close(await usdOf(jarD), dUsdBefore, 0.01),
      `status=${r.status} butuh=${needLocal1} saldo=${dUsdBefore} err=${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = 100000 WHERE id = ?').run(dId);
    const dUsdTopup = await usdOf(jarD);
    const oUsdPreD = await usdOf(jarO);
    r = await api(jarD, `/api/shares/${pabrikId}/buy`, { shares: 10 });
    // Server membulatkan costUsd = round2(10 × harga) DULU baru konversi
    // ke lokal (api-shares.js) — cerminkan pembulatan itu di harapan.
    const costUsd10 = Math.round(10 * curUsdA * 100) / 100;
    const cost10LocalD = usdToLocal(costUsd10, 1.734);
    check('(a) Setelah top-up JWRp 100.000, beli 10 lembar sukses — bayar usdToLocal(10 × harga berjalan, 1,734)',
      r.status === 200 && r.data.ok && r.data.holding === 10 && close(r.data.costLocal, cost10LocalD, 0.05),
      `status=${r.status} costLocal=${r.data.costLocal} harap=${cost10LocalD}`);
    check('(a) Saldo D berkurang sebesar biaya lokalnya',
      close(await usdOf(jarD), dUsdTopup - cost10LocalD, 0.05), `delta=${((await usdOf(jarD)) - dUsdTopup).toFixed(2)}`);
    check('(a) Pemilik menerima usdToLocal(10 × harga berjalan, kurs pemilik) — konversi per pihak',
      close(await usdOf(jarO), oUsdPreD + usdToLocal(costUsd10, oRate1), 0.05),
      `delta=${((await usdOf(jarO)) - oUsdPreD).toFixed(2)} harap=${usdToLocal(costUsd10, oRate1)} (pembeli bayar ${cost10LocalD} JWRp)`);

    // --- (b) Dividen per penerima via tick#2 ---
    r = await api(jarO, `/api/companies/${pabrikId}/stock`, { commodity: 'Besi Mentah', qty: 40, tier: 2 });
    check('(b) Stok 40× Besi T2 masuk lagi untuk tick#2', r.status === 200, `status=${r.status}`);
    const dUsdPreTick2 = await usdOf(jarD);
    const bUsdPreTick2 = await usdOf(jarB);
    await doTick();
    const jbRate2 = rateOf(dId);
    const bRate2 = rateOf(bId);
    const divD = await api(jarD, '/api/shares/dividends');
    const divRowD = divD.data?.dividends?.find((x) => x.companyId === pabrikId);
    const expectDLocal = usdToLocal(1.07, jbRate2);
    check('(b) Dividen D tercatat: 10 lembar → 1,07 USD → amountLocal = usdToLocal(1,07, kurs JB pasca-tick), BUKAN 1,07',
      !!divRowD && close(divRowD.amount, 1.07, 0.01) && close(divRowD.amountLocal, expectDLocal, 0.05)
      && Math.abs(expectDLocal - 1.07) > 1000,
      `amount=${divRowD?.amount} amountLocal=${divRowD?.amountLocal} harap=${expectDLocal} rateJB=${jbRate2}`);
    check('(b) Saldo D bertambah sebesar dividen lokalnya',
      close(await usdOf(jarD), dUsdPreTick2 + expectDLocal, 0.05), `delta=${((await usdOf(jarD)) - dUsdPreTick2).toFixed(2)} harap=${expectDLocal}`);
    const divB2 = await api(jarB, '/api/shares/dividends');
    const divRowB2 = divB2.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(b) Dividen kedua pembeli (60 lembar → 6,42 USD → lokal kursnya)',
      !!divRowB2 && close(divRowB2.amount, 6.42, 0.01) && close(divRowB2.amountLocal, usdToLocal(6.42, bRate2), 0.05),
      `amountLocal=${divRowB2?.amountLocal} harap=${usdToLocal(6.42, bRate2)} rateB=${bRate2}`);
    check('(b) Saldo pembeli bertambah sebesar dividen kedua (lokal)',
      close(await usdOf(jarB), bUsdPreTick2 + usdToLocal(6.42, bRate2), 0.05), `delta=${((await usdOf(jarB)) - bUsdPreTick2).toFixed(2)}`);

    // --- (6) Hapus perusahaan publik: refund + (c) buyback kurs pemilik ---
    r = await api(jarO, '/api/companies', { type: 'light', name: 'Dapur Saham', level: 2 });
    check('(6) Pemilik mendirikan Dapur T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const dapurId = r.data.companyId;
    const oRate2 = rateOf(oId);
    // Target setara Rp9.999.000 (bukan tepat 10 jt): localToUsd membulatkan
    // priceUsd ke 2 desimal — pembulatan ke atas bisa mendorong nilai acuan
    // melewati batas Rp10.000.000 (546,45 × 18300 = 10.000.035 > maks).
    const dapurPriceLocal = Math.floor((9999000 / oRate2) * 100) / 100;
    r = await api(jarO, `/api/shares/${dapurId}/ipo`, { totalShares: 100, priceLocal: dapurPriceLocal });
    check('(6) IPO Dapur: 100 lembar @ setara Rp9.999.000', r.status === 200 && r.data.ok, `status=${r.status} priceUsd=${r.data.priceUsd} rateO=${oRate2}`);
    const dapurPriceUsd = r.data.priceUsd;
    db.prepare('UPDATE citizens SET usd = 1000000000000 WHERE id = ?').run(bId);
    r = await api(jarB, `/api/shares/${dapurId}/buy`, { shares: 49 });
    check('(6) Pembeli membeli 49 lembar Dapur (jatah maks)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = 0 WHERE id = ?').run(oId);
    r = await api(jarO, `/api/companies/${dapurId}/delete`, {});
    check('(6) Hapus Dapur DITOLAK: saldo pemilik 0 < refund saham publik', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    // (c) Pemilik pindah ke Jawa Barat (kurs 1,734): refund 49 lembar butuh
    // usdToLocal(49 × priceUsd, 1,734) — JAUH di atas 100.000 JWRp, padahal
    // logika lama membandingkan angka USD mentah (49 × priceUsd < 100.000)
    // sehingga akan MELOLOSKAN hapus yang merugikan pemegang saham.
    db.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jawa Barat') WHERE id = ?").run(oId);
    db.prepare("UPDATE regions SET exchange_rate = 1.734 WHERE name = 'Jawa Barat'").run();
    const refundUsdDapur = 49 * dapurPriceUsd;
    const refundLocalDapur = usdToLocal(refundUsdDapur, 1.734);
    check('(c) Pemilik kini domisili Jawa Barat kurs 1,734', rateOf(oId) === 1.734, `rate=${rateOf(oId)}`);
    db.prepare('UPDATE citizens SET usd = 100000 WHERE id = ?').run(oId);
    const oUsdBeforeC = await usdOf(jarO);
    r = await api(jarO, `/api/companies/${dapurId}/delete`, {});
    check('(c) Hapus Dapur DITOLAK: saldo JWRp 100.000 < refund lokal pemilik (logika lama akan lolos)',
      r.status === 400 && close(await usdOf(jarO), oUsdBeforeC, 0.01),
      `status=${r.status} refundLocal=${refundLocalDapur} saldo=${oUsdBeforeC} err=${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(refundLocalDapur + 50000000, oId);
    const bUsdPreDel = await usdOf(jarB);
    const oUsdPreDel = await usdOf(jarO);
    r = await api(jarO, `/api/companies/${dapurId}/delete`, {});
    check('(c) Hapus Dapur sukses setelah saldo cukup; refundedSharesLocal = usdToLocal(refund, 1,734)',
      r.status === 200 && r.data.ok && close(r.data.refundedSharesLocal, refundLocalDapur, 0.05)
      && close(r.data.refundedSharesUsd, refundUsdDapur, 0.05),
      `status=${r.status} refundedLocal=${r.data.refundedSharesLocal} harap=${refundLocalDapur}`);
    check('(c) Pembeli dibayar kembali 49 lembar Dapur dalam lokalnya',
      close(await usdOf(jarB), bUsdPreDel + usdToLocal(refundUsdDapur, bRate2), 0.05),
      `delta=${((await usdOf(jarB)) - bUsdPreDel).toFixed(2)} harap=${usdToLocal(refundUsdDapur, bRate2)}`);
    check('(c) Saldo pemilik berkurang sebesar refund lokalnya',
      close(await usdOf(jarO), oUsdPreDel - refundLocalDapur, 0.05), `delta=${((await usdOf(jarO)) - oUsdPreDel).toFixed(2)}`);
    const bUsdPreDel2 = await usdOf(jarB);
    const cUsdPreDel2 = await usdOf(jarC);
    const dUsdPreDel2 = await usdOf(jarD);
    const publicPabrikUsd = 110 * ipoPriceUsd; // B 60 + C 40 + D 10
    const refundLocalPabrik = usdToLocal(publicPabrikUsd, 1.734);
    r = await api(jarO, `/api/companies/${pabrikId}/delete`, {});
    check('(6) Hapus Pabrik sukses; refund lokal pemilik = usdToLocal(110 × priceUsd, 1,734)',
      r.status === 200 && r.data.ok && close(r.data.refundedSharesLocal, refundLocalPabrik, 0.05),
      `status=${r.status} refundedLocal=${r.data.refundedSharesLocal} harap=${refundLocalPabrik}`);
    check('(6) Pembeli dibayar kembali 60 lembar Pabrik (lokalnya)',
      close(await usdOf(jarB), bUsdPreDel2 + usdToLocal(60 * ipoPriceUsd, bRate2), 0.05), `delta=${((await usdOf(jarB)) - bUsdPreDel2).toFixed(2)}`);
    check('(6) Pemain ketiga dibayar kembali 40 lembar Pabrik (lokalnya)',
      close(await usdOf(jarC), cUsdPreDel2 + usdToLocal(40 * ipoPriceUsd, rateOf(cId)), 0.05), `delta=${((await usdOf(jarC)) - cUsdPreDel2).toFixed(2)}`);
    check('(6) Pemain Jawa Barat dibayar kembali 10 lembar Pabrik (lokalnya)',
      close(await usdOf(jarD), dUsdPreDel2 + usdToLocal(10 * ipoPriceUsd, 1.734), 0.05), `delta=${((await usdOf(jarD)) - dUsdPreDel2).toFixed(2)}`);
    r = await api(jarB, '/api/shares');
    check('(6) Holding pembeli kosong setelah kedua perusahaan dihapus', (r.data.holdings || []).length === 0, `holdings=${r.data.holdings?.length}`);
    check('(6) Tidak ada lagi listing publik', (r.data.listings || []).length === 0);
    db.close();

    // --- (7) DOM: #/saham + drawer + panduan + i18n ---
    // (Perusahaan sudah dihapus di atas, jadi DOM dicek dengan bursa kosong
    // + panel Perusahaanku; keberadaan listing dibuktikan API di atas.)
    dom = await bootDom(BASE + '/#/shares', jarB);
    const { document } = dom.window;
    const pageTxt = document.querySelector('#page')?.textContent || '';
    check('(7) DOM #/saham: judul Bursa Saham tampil', pageTxt.includes('Bursa Saham'));
    check('(7) DOM #/saham: panel Perusahaan Publik tampil', pageTxt.includes('Perusahaan Publik'));
    check('(7) DOM #/saham: panel Saham Saya tampil', pageTxt.includes('Saham Saya'));
    check('(7) DOM #/saham: panel Riwayat Dividen tampil', pageTxt.includes('Riwayat Dividen'));
    check('(7) DOM #/saham: bursa kosong jujur (belum ada yang go public)', pageTxt.includes('Belum ada perusahaan yang go public'));
    check('(7) DOM #/saham: menyebut harga berjalan (v7.0.72)', pageTxt.includes('Harga berjalan'));
    const drawerTxt = document.body.textContent || '';
    check("(7) DOM: drawer berisi 'Bursa Saham'", drawerTxt.includes('Bursa Saham'));
    domB = await bootDom(BASE + '/#/companies', jarO);
    const pageTxtB = domB.window.document.querySelector('#page')?.textContent || '';
    check("(7) DOM #/companies: menyebut 'go public' + Bursa Saham", pageTxtB.includes('go public') && pageTxtB.includes('Bursa Saham'));
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    check("(7) Panduan ekonomi-26 'Saham publik + dividen' ada + ekonomi-27 'Harga saham naik-turun' (total 250 entri)",
      guideJs.includes("id: 'ekonomi-26'") && guideJs.includes("id: 'ekonomi-27'") && (guideJs.match(/\{ id: '[^']+', cat: '/g) || []).length === 250,
      `count=${(guideJs.match(/\{ id: '[^']+', cat: '/g) || []).length}`);
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("(7) i18n: saham.title 'Bursa Saham' (id) + 'Stock Exchange' (en)",
      i18nJs.includes("'saham.title': 'Bursa Saham'") && i18nJs.includes("'saham.title': 'Stock Exchange'"),
      'kunci saham.title ada');
  } catch (e) {
    failed++;
    console.log('  ✗ ERROR: ' + (e?.stack || e));
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    try { if (domB) domB.window.close(); } catch {}
    stop();
  }
  console.log(`\n[saham-publik-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
