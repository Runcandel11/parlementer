// Parlementer — tes DOM bursa saham publik + dividen (v7.0.26, jsdom + server sungguhan).
// Membuktikan:
//   (1) IPO: perusahaan T1 DITOLAK (butuh T2+); total/harga di luar batas DITOLAK;
//       IPO sukses (total 1000 @ Rp10.000, dividen 30%, maks publik 490);
//       IPO kedua DITOLAK; bukan pemilik DITOLAK (403).
//   (2) BELI IPO: > jatah publik (600 > 490) DITOLAK; beli 100 sukses —
//       saldo pembeli berkurang, saldo pemilik bertambah (dana IPO);
//       pemilik beli saham sendiri DITOLAK.
//   (3) ORDER JUAL: harga di luar band 50–200% IPO DITOLAK; order sukses
//       (lembar dikunci dari holding); order dibeli pemain lain (utuh) —
//       penjual dibayar, pembeli memegang lembar; beli order yang sama
//       DITOLAK; batal order mengembalikan lembar; batal order orang
//       DITOLAK (403).
//   (4) % DIVIDEN: pemilik ubah 30→50 sukses; bukan pemilik DITOLAK;
//       51 DITOLAK; dikembalikan ke 30.
//   (5) DIVIDEN: tick harian — Pabrik T2 produksi 10× Bahan Bangunan
//       (nilai 357) → pool 30% = 107,1; pemegang 60 lembar terima 6,42,
//       40 lembar terima 4,28, pemilik (900 lembar + sisa) terima 96,40;
//       riwayat dividen tercatat + saldo bertambah.
//   (6) HAPUS PERUSAHAAN PUBLIK: saldo pemilik 0 → hapus DITOLAK (400,
//       saham publik tidak boleh dirugikan); saldo cukup → hapus sukses,
//       pemegang dibayar kembali seharga IPO (refundedSharesRp) + holding hilang.
//   (7) DOM: #/saham menampilkan bursa (listing + tombol beli + form IPO /
//       % dividen), drawer berisi 'Bursa Saham', #/companies menyebut
//       'go public'; panduan ekonomi-22 ada (total 240); i18n saham.* id+en.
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
const EXPECTED_VERSION = '7.0.26';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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
    let r = await api(jarO, '/api/auth/register', { email: 'pemilikSaham@test.local', password: 'rahasia123', username: 'pemilik_saham' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pembeliSaham@test.local', password: 'rahasia123', username: 'pembeli_saham' });
    check('Daftar pembeli (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'ketigaSaham@test.local', password: 'rahasia123', username: 'ketiga_saham' });
    check('Daftar pemain ketiga (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const db = new DatabaseSync(DB_PATH);
    const cid = (username) => db.prepare('SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?').get(username)?.id;
    const oId = cid('pemilik_saham');
    const bId = cid('pembeli_saham');
    const cId = cid('ketiga_saham');
    db.prepare('UPDATE citizens SET gold = 1000, usd = 100 WHERE id = ?').run(oId);
    db.prepare('UPDATE citizens SET usd = 5000 WHERE id = ?').run(bId);
    db.prepare('UPDATE citizens SET usd = 5000 WHERE id = ?').run(cId);
    const comId = (nm) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara']) {
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId(nm));
    }
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId('Besi Mentah'));

    // --- (0) Versi + bursa kosong ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.26', world.version === EXPECTED_VERSION, `version=${world.version}`);
    r = await api(jarB, '/api/shares');
    check('GET /api/shares: batas IPO (T2+, maks publik 49%, dividen default 30%)',
      r.status === 200 && r.data.limits?.ipoMinLevel === 2 && r.data.limits?.maxPublicPct === 49 && r.data.limits?.defaultDividendPct === 30,
      `status=${r.status} limits=${JSON.stringify(r.data.limits || {})}`);
    check('GET /api/shares: belum ada listing', r.data.listings?.length === 0);

    // --- Pendirian: Pabrik T2 (langsung) + Tambang T1 ---
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Saham', level: 2 });
    check('Pemilik mendirikan Pabrik T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikId = r.data.companyId;
    r = await api(jarO, '/api/companies', { type: 'resource', name: 'Tambang Saham', resource: 'Besi Mentah' });
    check('Pemilik mendirikan Tambang T1 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const tambangId = r.data.companyId;

    // --- (1) IPO ---
    r = await api(jarO, `/api/shares/${tambangId}/ipo`, { totalShares: 1000, priceRp: 10000 });
    check('(1) IPO perusahaan T1 DITOLAK (butuh T2+)', r.status === 400, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 50, priceRp: 10000 });
    check('(1) IPO total 50 lembar DITOLAK (min 100)', r.status === 400, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceRp: 500 });
    check('(1) IPO harga Rp500 DITOLAK (min Rp1.000)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceRp: 10000 });
    check('(1) IPO oleh bukan pemilik DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceRp: 10000, dividendPct: 30 });
    check('(1) IPO sukses: 1000 lembar @ Rp10.000, dividen 30%, maks publik 490',
      r.status === 200 && r.data.ok && r.data.maxPublic === 490, `status=${r.status} maxPublic=${r.data.maxPublic}`);
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceRp: 10000 });
    check('(1) IPO kedua DITOLAK (sudah go public)', r.status === 400, `status=${r.status}`);

    // --- (2) Beli IPO ---
    const usdOf = async (jar) => (await api(jar, '/api/me')).data?.citizen?.usd;
    const buyerUsdBefore = await usdOf(jarB);
    const ownerUsdBefore = await usdOf(jarO);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 600 });
    check('(2) Beli 600 lembar DITOLAK (> jatah publik 490)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 100 });
    check('(2) Beli 100 lembar IPO sukses', r.status === 200 && r.data.ok && r.data.holding === 100, `status=${r.status} holding=${r.data.holding}`);
    const cost100 = 100 * 10000 / 18300;
    check('(2) Saldo pembeli berkurang sebesar harga 100 lembar',
      Math.abs((await usdOf(jarB)) - (buyerUsdBefore - cost100)) < 0.02, `delta=${((await usdOf(jarB)) - buyerUsdBefore).toFixed(4)} harap=${(-cost100).toFixed(4)}`);
    check('(2) Saldo pemilik bertambah (dana IPO masuk)',
      Math.abs((await usdOf(jarO)) - (ownerUsdBefore + cost100)) < 0.02, `delta=${((await usdOf(jarO)) - ownerUsdBefore).toFixed(4)}`);
    r = await api(jarO, `/api/shares/${pabrikId}/buy`, { shares: 1 });
    check('(2) Pemilik beli saham sendiri DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarB, '/api/shares');
    check('(2) GET /api/shares: listing Pabrik — terjual 100, tersedia 390, 1 pemegang',
      r.data.listings?.[0]?.soldPublic === 100 && r.data.listings?.[0]?.available === 390 && r.data.listings?.[0]?.holders === 1,
      `sold=${r.data.listings?.[0]?.soldPublic} avail=${r.data.listings?.[0]?.available}`);

    // --- (3) Order jual ---
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceRp: 20001 });
    check('(3) Order jual Rp20.001 DITOLAK (> 200% harga IPO)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceRp: 4999 });
    check('(3) Order jual Rp4.999 DITOLAK (< 50% harga IPO)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceRp: 20000 });
    check('(3) Order jual 40 lembar @ Rp20.000 sukses (batas 200%)', r.status === 200 && r.data.ok && !!r.data.orderId, `status=${r.status}`);
    const orderId = r.data.orderId;
    r = await api(jarB, '/api/shares');
    check('(3) Holding pembeli tinggal 60 (40 dikunci di order)',
      r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 60, `holding=${r.data.holdings?.[0]?.shares}`);
    check('(3) Order muncul di listing bursa',
      r.data.listings?.[0]?.orders?.some((o) => o.id === orderId && o.shares === 40 && o.priceRp === 20000), `orders=${JSON.stringify(r.data.listings?.[0]?.orders || [])}`);
    const sellerUsdBefore = await usdOf(jarB);
    const buyer3UsdBefore = await usdOf(jarC);
    r = await api(jarC, `/api/shares/orders/${orderId}/buy`, {});
    check('(3) Pemain ketiga membeli order (utuh) sukses', r.status === 200 && r.data.ok && r.data.shares === 40, `status=${r.status}`);
    const costOrder = 40 * 20000 / 18300;
    check('(3) Penjual dibayar penuh harga order',
      Math.abs((await usdOf(jarB)) - (sellerUsdBefore + costOrder)) < 0.02, `delta=${((await usdOf(jarB)) - sellerUsdBefore).toFixed(4)}`);
    check('(3) Pembeli order membayar penuh',
      Math.abs((await usdOf(jarC)) - (buyer3UsdBefore - costOrder)) < 0.02, `delta=${((await usdOf(jarC)) - buyer3UsdBefore).toFixed(4)}`);
    r = await api(jarC, `/api/shares/orders/${orderId}/buy`, {});
    check('(3) Beli order yang sudah laku DITOLAK', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 10, priceRp: 10000 });
    check('(3) Order jual kedua (10 @ Rp10.000) sukses', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
    const order2 = r.data.orderId;
    r = await api(jarB, `/api/shares/orders/${order2}/cancel`, {});
    check('(3) Batal order mengembalikan lembar ke holding', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/shares');
    check('(3) Holding pembeli kembali 60 setelah batal', r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 60, `holding=${r.data.holdings?.[0]?.shares}`);
    r = await api(jarC, `/api/shares/${pabrikId}/sell`, { shares: 10, priceRp: 15000 });
    check('(3) Pemain ketiga pasang order 10 @ Rp15.000', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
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

    // --- (5) Dividen via tick ---
    r = await api(jarO, `/api/companies/${pabrikId}/stock`, { commodity: 'Besi Mentah', qty: 40, tier: 2 });
    check('(5) Stok 40× Besi T2 masuk (bahan produksi hari ini)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const bUsdPreTick = await usdOf(jarB);
    const cUsdPreTick = await usdOf(jarC);
    const oUsdPreTick = await usdOf(jarO);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
    await api(jarO, '/api/me'); // memicu maybeTick (async)
    await sleep(2000);
    const divB = await api(jarB, '/api/shares/dividends');
    const divRowB = divB.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(5) Dividen pembeli tercatat (60 lembar): nilai produksi 357, terima 6,42',
      !!divRowB && Math.abs(divRowB.productionValueRp - 357 * 18300) < 200 && Math.abs(divRowB.amountRp - 6.42 * 18300) < 200,
      `amountRp=${divRowB?.amountRp} prodRp=${divRowB?.productionValueRp}`);
    check('(5) Saldo pembeli bertambah sebesar dividen',
      Math.abs((await usdOf(jarB)) - (bUsdPreTick + 6.42)) < 0.03, `delta=${((await usdOf(jarB)) - bUsdPreTick).toFixed(4)}`);
    const divC = await api(jarC, '/api/shares/dividends');
    const divRowC = divC.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(5) Dividen pemain ketiga tercatat (40 lembar → 4,28)',
      !!divRowC && Math.abs(divRowC.amountRp - 4.28 * 18300) < 200, `amountRp=${divRowC?.amountRp}`);
    check('(5) Saldo pemain ketiga bertambah sebesar dividen',
      Math.abs((await usdOf(jarC)) - (cUsdPreTick + 4.28)) < 0.03, `delta=${((await usdOf(jarC)) - cUsdPreTick).toFixed(4)}`);
    const divO = await api(jarO, '/api/shares/dividends');
    const divRowO = divO.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(5) Dividen pemilik tercatat (900 lembar + sisa pembulatan → 96,40)',
      !!divRowO && Math.abs(divRowO.amountRp - 96.40 * 18300) < 200, `amountRp=${divRowO?.amountRp}`);
    check('(5) Saldo pemilik bertambah sebesar dividen pemilik',
      Math.abs((await usdOf(jarO)) - (oUsdPreTick + 96.40)) < 0.03, `delta=${((await usdOf(jarO)) - oUsdPreTick).toFixed(4)}`);

    // --- (6) Hapus perusahaan publik: refund ---
    r = await api(jarO, '/api/companies', { type: 'light', name: 'Dapur Saham', level: 2 });
    check('(6) Pemilik mendirikan Dapur T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const dapurId = r.data.companyId;
    r = await api(jarO, `/api/shares/${dapurId}/ipo`, { totalShares: 100, priceRp: 10000000 });
    check('(6) IPO Dapur: 100 lembar @ Rp10.000.000', r.status === 200 && r.data.ok, `status=${r.status}`);
    db.prepare('UPDATE citizens SET usd = 50000 WHERE id = ?').run(bId);
    r = await api(jarB, `/api/shares/${dapurId}/buy`, { shares: 49 });
    check('(6) Pembeli membeli 49 lembar Dapur (jatah maks)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = 0 WHERE id = ?').run(oId);
    r = await api(jarO, `/api/companies/${dapurId}/delete`, {});
    check('(6) Hapus Dapur DITOLAK: saldo pemilik 0 < refund saham publik', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET usd = 50000 WHERE id = ?').run(oId);
    const bUsdPreDel = await usdOf(jarB);
    r = await api(jarO, `/api/companies/${dapurId}/delete`, {});
    check('(6) Hapus Dapur sukses setelah saldo cukup; refund ≈ Rp490.000.000',
      r.status === 200 && r.data.ok && Math.abs((r.data.refundedSharesRp || 0) - 490000000) < 1000,
      `status=${r.status} refunded=${r.data.refundedSharesRp}`);
    check('(6) Pembeli dibayar kembali seharga IPO (49 lembar)',
      Math.abs((await usdOf(jarB)) - (bUsdPreDel + 49 * 10000000 / 18300)) < 0.05, `delta=${((await usdOf(jarB)) - bUsdPreDel).toFixed(2)}`);
    const bUsdPreDel2 = await usdOf(jarB);
    r = await api(jarO, `/api/companies/${pabrikId}/delete`, {});
    check('(6) Hapus Pabrik sukses; refund ≈ Rp1.000.000 (100 lembar publik)',
      r.status === 200 && r.data.ok && Math.abs((r.data.refundedSharesRp || 0) - 1000000) < 1000,
      `status=${r.status} refunded=${r.data.refundedSharesRp}`);
    check('(6) Pembeli dibayar kembali 60 lembar Pabrik',
      Math.abs((await usdOf(jarB)) - (bUsdPreDel2 + 60 * 10000 / 18300)) < 0.05, `delta=${((await usdOf(jarB)) - bUsdPreDel2).toFixed(2)}`);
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
    const drawerTxt = document.body.textContent || '';
    check("(7) DOM: drawer berisi 'Bursa Saham'", drawerTxt.includes('Bursa Saham'));
    domB = await bootDom(BASE + '/#/companies', jarO);
    const pageTxtB = domB.window.document.querySelector('#page')?.textContent || '';
    check("(7) DOM #/companies: menyebut 'go public' + Bursa Saham", pageTxtB.includes('go public') && pageTxtB.includes('Bursa Saham'));
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    check("(7) Panduan ekonomi-22 'Saham publik + dividen' ada (total 240 entri)",
      guideJs.includes("id: 'ekonomi-22'") && (guideJs.match(/\{ id: '[^']+', cat: '/g) || []).length === 240,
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
