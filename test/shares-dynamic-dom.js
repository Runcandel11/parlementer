// Parlementer — tes DOM harga saham DINAMIS (v7.0.72, jsdom + server sungguhan).
// Perintah pemilik 2 Des 2026 (prioritas): harga/lembar saham NAIK-TURUN,
// dihitung dari market perusahaan + kondisi pasar + sell & buy.
// Membuktikan:
//   (0) Skema 67: 4 kolom harga baru ada di company_shares (current_price_usd,
//       day_open_usd, price_day, buys_today); /api/world versi 7.0.72.
//   (1) IPO: harga berjalan awal = harga IPO (change 0%). Beli 100 lembar →
//       harga naik (nudge min(1%, 100/490×5%) = +1% → 0,55 → 0,5555 USD);
//       nilai holdings memakai harga berjalan (100 × 0,5555). Band jual
//       di-rebase: order 250% IPO DITOLAK, order 201% IPO DITERIMA (di bawah
//       200% harga berjalan = 202% IPO) — bukti band bukan lagi vs IPO.
//   (2) Tick: Pabrik berproduksi + ada beli + sedikit jual terbuka → harga
//       naik +3,01% hari itu (produksi +2% + tekanan +0,73% + tren +0,28%);
//       |dayChange| ≤ 10%; buys_today direset 0; dividen tetap jalan.
//   (3) Circuit breaker (nudge): harga sudah 1,0995× buka hari → beli 100
//       lembar (nudge +1%) dijepit TEPAT di 1,1× buka hari (bukan 1,1105×).
//   (4) DOM: #/shares menampilkan 'Harga berjalan' + 'vs IPO' + 'hari ini'.
//   (5) Migrasi (pola bursa-schema-recovery): DROP 4 kolom + penanda kembali
//       65 → boot ulang → kolom ADA LAGI + backfill current = day_open = IPO,
//       GET /api/shares 200.
// Jalankan: node test/shares-dynamic-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3543);
const DB_PATH = testDbPath('/tmp/parlementer-shares-dynamic-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.72';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cermin helper konversi server (src/game.js).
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

function bootServer() {
  return spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'shares-dynamic-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
async function waitUp() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/api/world'); if (r.ok) return true; } catch {}
    await sleep(300);
  }
  return false;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  let server = bootServer();
  const stop = () => { try { if (server) server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    check('Boot: server menyala', await waitUp());

    const jarO = makeJar();
    const jarB = makeJar();
    let r = await api(jarO, '/api/auth/register', { email: 'pemilikDinamis@test.local', password: 'rahasia123', username: 'pemilik_dinamis' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pembeliDinamis@test.local', password: 'rahasia123', username: 'pembeli_dinamis' });
    check('Daftar pembeli (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const db = new DatabaseSync(DB_PATH);
    const cid = (username) => db.prepare('SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?').get(username)?.id;
    const oId = cid('pemilik_dinamis');
    const bId = cid('pembeli_dinamis');
    const rateOf = (id) => Number(db.prepare('SELECT r.exchange_rate AS rate FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE c.id = ?').get(id)?.rate || 1);
    // Domisili dipatok Jakarta kurs 1 (IPO deterministik 0,55 USD) — pola [98].
    db.prepare("UPDATE regions SET exchange_rate = 1 WHERE name = 'Jakarta'").run();
    db.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jakarta'), gold = 1000, usd = 100000000 WHERE id = ?").run(oId);
    db.prepare("UPDATE citizens SET home_region_id = (SELECT id FROM regions WHERE name = 'Jakarta'), usd = 100000000 WHERE id = ?").run(bId);
    check('(0) Pemilik + pembeli domisili Jakarta kurs 1', rateOf(oId) === 1 && rateOf(bId) === 1, `rateO=${rateOf(oId)} rateB=${rateOf(bId)}`);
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
    const listingOf = async (jar, companyId) => (await api(jar, '/api/shares')).data?.listings?.find((x) => x.companyId === companyId);
    const rowOf = (companyId) => db.prepare('SELECT * FROM company_shares WHERE company_id = ?').get(companyId);

    // --- (0) Versi + skema + kolom baru ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('(0) API /api/world: versi 7.0.72', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const verRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('(0) Penanda skema = 67', verRow?.value === '67', `schema=${verRow?.value}`);
    const cols = db.prepare('PRAGMA table_info(company_shares)').all().map((c) => c.name);
    check('(0) Kolom harga dinamis ada (current_price_usd, day_open_usd, price_day, buys_today)',
      ['current_price_usd', 'day_open_usd', 'price_day', 'buys_today'].every((c) => cols.includes(c)), `cols=${cols.join(',')}`);

    // --- Pendirian + IPO ---
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Dinamis', level: 2 });
    check('Pemilik mendirikan Pabrik T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikId = r.data.companyId;
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 10000, dividendPct: 30 });
    check('(1) IPO sukses: 1000 lembar @ setara Rp10.000', r.status === 200 && r.data.ok, `status=${r.status} priceUsd=${r.data.priceUsd}`);
    const ipoPriceUsd = r.data.priceUsd; // 0,55
    let row = rowOf(pabrikId);
    check('(1) IPO: current = day_open = harga IPO, buys_today 0',
      close(row.current_price_usd, ipoPriceUsd, 0.0001) && close(row.day_open_usd, ipoPriceUsd, 0.0001) && row.buys_today === 0,
      `current=${row.current_price_usd} open=${row.day_open_usd} buys=${row.buys_today}`);
    let listing = await listingOf(jarB, pabrikId);
    check('(1) GET /api/shares: harga berjalan awal = IPO (change 0%)',
      close(listing?.currentPriceUsd, ipoPriceUsd, 0.0001) && listing?.changeVsIpoPct === 0 && listing?.dayChangePct === 0,
      `current=${listing?.currentPriceUsd} vsIPO=${listing?.changeVsIpoPct}% hari=${listing?.dayChangePct}%`);

    // --- (1) Beli IPO 100 → nudge +1% ---
    const bUsdBefore = (await api(jarB, '/api/me')).data?.citizen?.usd;
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 100 });
    check('(1) Beli 100 lembar IPO sukses; bayar 100 × harga IPO (pra-nudge)',
      r.status === 200 && r.data.ok && r.data.holding === 100 && close(r.data.costLocal, usdToLocal(100 * ipoPriceUsd, 1), 0.05),
      `status=${r.status} costLocal=${r.data.costLocal} harap=${usdToLocal(100 * ipoPriceUsd, 1)}`);
    check('(1) Respons beli: priceUsd = IPO, currentPriceUsd = 0,5555 (nudge +1%)',
      close(r.data.priceUsd, 0.55, 0.0001) && close(r.data.currentPriceUsd, 0.5555, 0.0001),
      `priceUsd=${r.data.priceUsd} current=${r.data.currentPriceUsd}`);
    check('(1) Saldo pembeli berkurang sebesar biaya IPO (bukan harga sesudah nudge)',
      close((await api(jarB, '/api/me')).data?.citizen?.usd, bUsdBefore - usdToLocal(100 * ipoPriceUsd, 1), 0.05), `delta=${(((await api(jarB, '/api/me')).data?.citizen?.usd - bUsdBefore)).toFixed(2)}`);
    listing = await listingOf(jarB, pabrikId);
    check('(1) Listing: current 0,5555 (+1% vs IPO), hari +1%',
      close(listing?.currentPriceUsd, 0.5555, 0.0001) && close(listing?.changeVsIpoPct, 1, 0.01) && close(listing?.dayChangePct, 1, 0.01),
      `current=${listing?.currentPriceUsd} vsIPO=${listing?.changeVsIpoPct}% hari=${listing?.dayChangePct}%`);
    const holdings = (await api(jarB, '/api/shares')).data?.holdings || [];
    const h = holdings.find((x) => x.companyId === pabrikId);
    check('(1) Holdings: nilai = 100 × harga berjalan (55,55 USD), bukan 100 × IPO',
      h?.shares === 100 && close(h?.valueUsd, 55.55, 0.01) && close(h?.currentPriceUsd, 0.5555, 0.0001),
      `valueUsd=${h?.valueUsd} current=${h?.currentPriceUsd}`);

    // --- (1) Band jual di-rebase ke harga berjalan ---
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 10, priceLocal: 27500 });
    check('(1) Order jual 250% IPO DITOLAK (> 200% harga berjalan)',
      r.status === 400 && (r.data.error || '').includes('harga berjalan'), `status=${r.status} err=${r.data.error || ''}`);
    const proofLocal = usdToLocal(2.01 * ipoPriceUsd, 1); // 201% IPO — di luar band lama, di dalam band baru (maks 202% IPO)
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 10, priceLocal: proofLocal });
    check('(1) Order jual 201% IPO DITERIMA (bukti band vs harga berjalan, maks 202% IPO)',
      r.status === 200 && !!r.data.orderId && close(r.data.priceUsd, 1.11, 0.001),
      `status=${r.status} priceUsd=${r.data.priceUsd} err=${r.data.error || ''}`);
    const orderId = r.data.orderId;
    listing = await listingOf(jarB, pabrikId);
    check('(1) Band jual di listing: min–maks = 50–200% harga berjalan',
      close(listing?.sellBandMinUsd, 0.5555 * 0.5, 0.001) && close(listing?.sellBandMaxUsd, 0.5555 * 2, 0.001),
      `min=${listing?.sellBandMinUsd} maks=${listing?.sellBandMaxUsd}`);

    // --- (2) Tick: produksi + beli + jual terbuka → harga naik ---
    r = await api(jarO, `/api/companies/${pabrikId}/stock`, { commodity: 'Besi Mentah', qty: 40, tier: 2 });
    check('(2) Stok 40× Besi T2 masuk (bahan produksi hari ini)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    await doTick();
    listing = await listingOf(jarB, pabrikId);
    // Rumus: produksi +2% + tekanan (100−10)/490×4% = +0,73% + tren sama ×1,5% = +0,28% → +3,01%.
    check('(2) Tick: harga naik +3,01% hari itu (0,5555 → 0,5722)',
      close(listing?.currentPriceUsd, 0.5722, 0.0002) && close(listing?.dayChangePct, 3.01, 0.05) && close(listing?.changeVsIpoPct, 4.04, 0.05),
      `current=${listing?.currentPriceUsd} hari=${listing?.dayChangePct}% vsIPO=${listing?.changeVsIpoPct}%`);
    check('(2) |dayChange| ≤ 10% (circuit breaker)', Math.abs(listing?.dayChangePct || 0) <= 10, `hari=${listing?.dayChangePct}%`);
    row = rowOf(pabrikId);
    check('(2) DB: day_open = 0,5555 (harga tutup kemarin), buys_today direset 0',
      close(row.day_open_usd, 0.5555, 0.0001) && row.buys_today === 0,
      `open=${row.day_open_usd} buys=${row.buys_today}`);
    const divs = await api(jarB, '/api/shares/dividends');
    const divRow = divs.data?.dividends?.find((x) => x.companyId === pabrikId);
    check('(2) Dividen tetap jalan di tick yang sama (90 lembar → 9,63 USD)',
      !!divRow && close(divRow.productionValue, 357, 0.05) && close(divRow.amount, 9.63, 0.01),
      `amount=${divRow?.amount} prod=${divRow?.productionValue}`);

    // --- (3) Circuit breaker (nudge): harga sudah 1,0995× buka hari ---
    const dayNow = db.prepare('SELECT day FROM world WHERE id = 1').get()?.day;
    row = rowOf(pabrikId);
    const nearCap = Math.round(row.day_open_usd * 1.0995 * 10000) / 10000;
    db.prepare('UPDATE company_shares SET current_price_usd = ? WHERE company_id = ?').run(nearCap, pabrikId);
    check('(3) Setup: harga dipatok 1,0995× buka hari (day sama, tanpa reset)',
      close(rowOf(pabrikId).current_price_usd, nearCap, 0.0001) && rowOf(pabrikId).price_day === dayNow,
      `current=${rowOf(pabrikId).current_price_usd} day=${rowOf(pabrikId).price_day}`);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 100 });
    const capped = Math.round(row.day_open_usd * 1.1 * 10000) / 10000;
    check('(3) Beli 100 lembar (nudge +1%) DIJEPIT tepat di 1,1× buka hari',
      r.status === 200 && close(r.data.currentPriceUsd, capped, 0.0001),
      `current=${r.data.currentPriceUsd} cap=${capped} (tanpa jepit: ${(nearCap * 1.01).toFixed(4)})`);
    listing = await listingOf(jarB, pabrikId);
    check('(3) dayChange ≈ +10% (jepit aktif, toleransi pembulatan 4 desimal)',
      (listing?.dayChangePct ?? 0) >= 9.99 && (listing?.dayChangePct ?? 0) <= 10.01,
      `hari=${listing?.dayChangePct}%`);

    // --- (4) DOM: #/shares menampilkan harga berjalan ---
    dom = await bootDom(BASE + '/#/shares', jarB);
    const pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('(4) DOM #/shares: menyebut Harga berjalan', pageTxt.includes('Harga berjalan'));
    check('(4) DOM #/shares: listing Pabrik Dinamis tampil + vs IPO + hari ini',
      pageTxt.includes('Pabrik Dinamis') && pageTxt.includes('vs IPO') && pageTxt.includes('hari ini'));
    check('(4) DOM #/shares: band jual 50–200% harga berjalan tampil', pageTxt.includes('harga berjalan'));
    db.close();

    // --- (5) Migrasi: DROP 4 kolom + penanda 65 → boot ulang ---
    stop(); server = null;
    await sleep(800);
    {
      const db2 = new DatabaseSync(DB_PATH);
      db2.exec('ALTER TABLE company_shares DROP COLUMN current_price_usd; ALTER TABLE company_shares DROP COLUMN day_open_usd; ALTER TABLE company_shares DROP COLUMN price_day; ALTER TABLE company_shares DROP COLUMN buys_today;');
      db2.prepare("UPDATE db_meta SET value = '65' WHERE key = 'schema_version'").run();
      const cols2 = db2.prepare('PRAGMA table_info(company_shares)').all().map((c) => c.name);
      check('(5) Simulasi live pra-7.0.72: 4 kolom TIDAK ada, penanda 65',
        !cols2.includes('current_price_usd') && !cols2.includes('day_open_usd') && !cols2.includes('price_day') && !cols2.includes('buys_today')
        && db2.prepare("SELECT value FROM db_meta WHERE key='schema_version'").get()?.value === '65',
        `cols=${cols2.join(',')}`);
      db2.close();
    }
    console.log('[shares-dynamic-dom] Boot 2 — simulasi boot live pasca-7.0.72 ...');
    server = bootServer();
    check('Boot 2: server menyala', await waitUp());
    {
      const db3 = new DatabaseSync(DB_PATH);
      const cols3 = db3.prepare('PRAGMA table_info(company_shares)').all().map((c) => c.name);
      check('(5) Sesudah boot ulang: 4 kolom ADA LAGI (migrasi jalur lambat)',
        ['current_price_usd', 'day_open_usd', 'price_day', 'buys_today'].every((c) => cols3.includes(c)), `cols=${cols3.join(',')}`);
      check('(5) Sesudah boot ulang: penanda skema = 67',
        db3.prepare("SELECT value FROM db_meta WHERE key='schema_version'").get()?.value === '67',
        `schema=${db3.prepare("SELECT value FROM db_meta WHERE key='schema_version'").get()?.value}`);
      const row3 = db3.prepare('SELECT * FROM company_shares WHERE company_id = ?').get(pabrikId);
      check('(5) Backfill: current = day_open = harga IPO untuk listing lama',
        close(row3?.current_price_usd, ipoPriceUsd, 0.0001) && close(row3?.day_open_usd, ipoPriceUsd, 0.0001),
        `current=${row3?.current_price_usd} open=${row3?.day_open_usd} ipo=${ipoPriceUsd}`);
      db3.close();
    }
    r = await api(jarB, '/api/shares');
    check('(5) GET /api/shares 200 sesudah pemulihan', r.status === 200 && r.data.ok === true, `status=${r.status}`);
    const world2 = await (await fetch(BASE + '/api/world')).json();
    check('(5) /api/world versi 7.0.72 sesudah pemulihan', world2.version === EXPECTED_VERSION, `version=${world2.version}`);
  } catch (e) {
    failed++;
    console.log('  ✗ ERROR: ' + (e?.stack || e));
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
  }
  console.log(`\n[shares-dynamic-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
