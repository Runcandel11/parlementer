// Parlementer — tes regresi bug #90 "number shares ambigous" (GUMINTANG, 2 Des 2026).
// Beli saham IPO perusahaan lain GAGAL di live (Postgres) dengan
// `column reference "shares" is ambiguous` (42702) — SEMUA pembelian, bukan
// hanya pembelian kedua: Postgres menganalisis klausa ON CONFLICT DO UPDATE
// saat statement di-plan, jadi `SET shares = shares + ?` (tanpa kualifikasi)
// ditolak bahkan sebelum ada konflik. SQLite lokal menyelesaikan nama itu
// ke tabel target, jadi seluruh jalur beli lolos di semua tes lokal.
// Perbaikan (src/api-shares.js, 3 tempat — beli IPO, beli order, batal order):
// `DO UPDATE SET shares = share_holdings.shares + excluded.shares`
// (cermin pola api-military.js `military_units.qty + excluded.qty`).
// Suite ini membuktikan:
//   (0) Bentuk query di kode SUDAH terkualifikasi (penjaga sumber — SQLite
//       tidak bisa membedakan bentuk lama vs baru secara fungsional).
//   (1) Beli IPO sebagai non-owner sukses (100 lembar, holding 100).
//   (2) Beli KEDUA oleh pembeli yang sama sukses — jalur upsert ON CONFLICT
//       (holding 100 → 150). Jalur inilah yang meledak di Postgres.
//   (3) Beli order oleh pemain yang SUDAH memegang saham perusahaan itu
//       sukses — upsert kedua (holding 40 → 50).
//   (4) Batal order mengembalikan lembar ke holding yang sudah ada —
//       upsert ketiga (holding 90 → 100).
//   (5) Saldo kedua pihak + listing bursa konsisten setelah semua itu.
// Domisili O/B/C dipatok kurs 1 (UPDATE exchange_rate wilayahnya) supaya
// ekspektasi biaya tidak runtuh oleh domisili acak (pelajaran flake
// saham-publik-dom di CI tentang-developer).
// Jalankan: node test/ipo-ambig-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3549);
const DB_PATH = testDbPath('/tmp/parlementer-ipo-ambig-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.47';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const usdToLocal = (usd, rate) => Math.round(((Number(usd) || 0) * 18300 / (rate || 1)) * 100) / 100;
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

  // --- (0) Penjaga bentuk query: tiga upsert saham HARUS terkualifikasi ---
  const sharesSrc = fs.readFileSync(path.join(ROOT, 'src', 'api-shares.js'), 'utf8');
  const badForms = (sharesSrc.match(/DO UPDATE SET shares = shares \+/g) || []).length;
  const goodForms = (sharesSrc.match(/DO UPDATE SET shares = share_holdings\.shares \+ excluded\.shares/g) || []).length;
  check('(0) Tidak ada lagi `DO UPDATE SET shares = shares +` tanpa kualifikasi di api-shares.js',
    badForms === 0, `ditemukan ${badForms}`);
  check('(0) Tiga upsert saham memakai `share_holdings.shares + excluded.shares` (beli IPO, beli order, batal order)',
    goodForms === 3, `ditemukan ${goodForms}`);

  console.log('[ipo-ambig-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ipo-ambig-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarO = makeJar();
    const jarB = makeJar();
    const jarC = makeJar();
    let r = await api(jarO, '/api/auth/register', { email: 'pemilikAmbig@test.local', password: 'rahasia123', username: 'pemilik_ambig' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pembeliAmbig@test.local', password: 'rahasia123', username: 'pembeli_ambig' });
    check('Daftar pembeli (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'ketigaAmbig@test.local', password: 'rahasia123', username: 'ketiga_ambig' });
    check('Daftar pemain ketiga (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const db = new DatabaseSync(DB_PATH);
    const cid = (username) => db.prepare('SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?').get(username)?.id;
    const oId = cid('pemilik_ambig');
    const bId = cid('pembeli_ambig');
    const cId = cid('ketiga_ambig');
    const rateOf = (id) => Number(db.prepare('SELECT r.exchange_rate AS rate FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE c.id = ?').get(id)?.rate || 1);
    db.prepare('UPDATE citizens SET gold = 1000, usd = 100000000 WHERE id = ?').run(oId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(bId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(cId);
    // Patok kurs 1 untuk ketiga wilayah domisili (anti-flake domisili acak).
    db.prepare('UPDATE regions SET exchange_rate = 1 WHERE id IN (SELECT home_region_id FROM citizens WHERE id IN (?,?,?))').run(oId, bId, cId);
    check('Kurs O/B/C dipatok 1', rateOf(oId) === 1 && rateOf(bId) === 1 && rateOf(cId) === 1,
      `rates=${rateOf(oId)}/${rateOf(bId)}/${rateOf(cId)}`);
    const comId = (nm) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId(nm));
    }
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId('Besi Mentah'));

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.47', world.version === EXPECTED_VERSION, `version=${world.version}`);

    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Ambig', level: 2 });
    check('Pemilik mendirikan Pabrik T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikId = r.data.companyId;
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 10000, dividendPct: 30 });
    check('(1) IPO sukses: 1000 lembar @ setara Rp10.000, maks publik 490',
      r.status === 200 && r.data.ok && r.data.maxPublic === 490, `status=${r.status} maxPublic=${r.data.maxPublic}`);
    const ipoPriceUsd = r.data.priceUsd; // localToUsd(10000, 1) = 0,55
    check('(1) priceUsd IPO = 0,55', close(ipoPriceUsd, 0.55, 0.001), `priceUsd=${ipoPriceUsd}`);

    const usdOf = async (jar) => (await api(jar, '/api/me')).data?.citizen?.usd;
    const noAmbig = (rr) => !/ambigu/i.test(rr.data?.error || '');
    // --- (1) Beli pertama sebagai non-owner (Gumintang: perusahaan lain) ---
    const buyerUsdBefore = await usdOf(jarB);
    const ownerUsdBefore = await usdOf(jarO);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 100 });
    check('(1) Beli IPO pertama (100 lbr, non-owner) sukses — TIDAK ada error ambiguitas',
      r.status === 200 && r.data.ok && r.data.holding === 100 && noAmbig(r),
      `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);
    check('(1) Saldo pembeli berkurang usdToLocal(100 × 0,55, 1)',
      close(await usdOf(jarB), buyerUsdBefore - usdToLocal(100 * ipoPriceUsd, 1), 0.05),
      `delta=${((await usdOf(jarB)) - buyerUsdBefore).toFixed(2)}`);
    check('(1) Saldo pemilik bertambah usdToLocal(100 × 0,55, 1)',
      close(await usdOf(jarO), ownerUsdBefore + usdToLocal(100 * ipoPriceUsd, 1), 0.05),
      `delta=${((await usdOf(jarO)) - ownerUsdBefore).toFixed(2)}`);

    // --- (2) Beli KEDUA oleh pembeli yang sama — jalur upsert ON CONFLICT ---
    const buyerUsdBefore2 = await usdOf(jarB);
    const ownerUsdBefore2 = await usdOf(jarO);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 50 });
    check('(2) Beli IPO kedua (50 lbr, pembeli sama) sukses — jalur upsert, TIDAK ada error ambiguitas',
      r.status === 200 && r.data.ok && r.data.holding === 150 && noAmbig(r),
      `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);
    check('(2) Saldo pembeli berkurang usdToLocal(50 × 0,55, 1)',
      close(await usdOf(jarB), buyerUsdBefore2 - usdToLocal(50 * ipoPriceUsd, 1), 0.05),
      `delta=${((await usdOf(jarB)) - buyerUsdBefore2).toFixed(2)}`);
    check('(2) Saldo pemilik bertambah usdToLocal(50 × 0,55, 1)',
      close(await usdOf(jarO), ownerUsdBefore2 + usdToLocal(50 * ipoPriceUsd, 1), 0.05),
      `delta=${((await usdOf(jarO)) - ownerUsdBefore2).toFixed(2)}`);

    // --- (3) Beli order: pemain ketiga yang SUDAH memegang saham ---
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 40, priceLocal: 20000 });
    check('(3) Pembeli pasang order jual 40 @ setara Rp20.000', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
    const order1 = r.data.orderId;
    const order1PriceUsd = r.data.priceUsd; // localToUsd(20000, 1) = 1,09
    r = await api(jarC, `/api/shares/orders/${order1}/buy`, {});
    check('(3) Pemain ketiga membeli order (40 lbr) sukses — holding pertamanya',
      r.status === 200 && r.data.ok && r.data.shares === 40 && noAmbig(r), `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 10, priceLocal: 10000 });
    check('(3) Pembeli pasang order jual kedua (10 @ setara Rp10.000)', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
    const order2 = r.data.orderId;
    const cUsdBefore2 = await usdOf(jarC);
    r = await api(jarC, `/api/shares/orders/${order2}/buy`, {});
    check('(3) Pemain ketiga membeli order kedua sukses — upsert (holding 40 → 50), TIDAK ada error ambiguitas',
      r.status === 200 && r.data.ok && r.data.shares === 10 && noAmbig(r), `status=${r.status} err=${r.data.error || ''}`);
    check('(3) Saldo pemain ketiga berkurang usdToLocal(10 × priceUsd order, 1)',
      close(await usdOf(jarC), cUsdBefore2 - usdToLocal(10 * ipoPriceUsd, 1), 0.05),
      `delta=${((await usdOf(jarC)) - cUsdBefore2).toFixed(2)}`);
    r = await api(jarC, '/api/shares');
    check('(3) Holding pemain ketiga = 50 lembar',
      r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 50,
      `holding=${r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares}`);

    // --- (4) Batal order: lembar kembali ke holding yang sudah ada ---
    r = await api(jarB, `/api/shares/${pabrikId}/sell`, { shares: 10, priceLocal: 10000 });
    check('(4) Pembeli pasang order jual ketiga (10 @ setara Rp10.000)', r.status === 200 && !!r.data.orderId, `status=${r.status}`);
    const order3 = r.data.orderId;
    r = await api(jarB, '/api/shares');
    check('(4) Holding pembeli tinggal 90 (40+10 sudah terjual ke C, 10 dikunci di order 3)',
      r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 90,
      `holding=${r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares}`);
    r = await api(jarB, `/api/shares/orders/${order3}/cancel`, {});
    check('(4) Batal order sukses — upsert, TIDAK ada error ambiguitas',
      r.status === 200 && r.data.ok && noAmbig(r), `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarB, '/api/shares');
    check('(4) Holding pembeli kembali 100 setelah batal (90 + 10)',
      r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares === 100,
      `holding=${r.data.holdings?.find((h) => h.companyId === pabrikId)?.shares}`);

    // --- (5) Konsistensi bursa ---
    r = await api(jarB, '/api/shares');
    check('(5) Listing: terjual 150, tersedia 340, 2 pemegang',
      r.data.listings?.[0]?.soldPublic === 150 && r.data.listings?.[0]?.available === 340 && r.data.listings?.[0]?.holders === 2,
      `sold=${r.data.listings?.[0]?.soldPublic} avail=${r.data.listings?.[0]?.available} holders=${r.data.listings?.[0]?.holders}`);
    db.close();

    // --- DOM: #/shares menampilkan holding pembeli ---
    dom = await bootDom(BASE + '/#/shares', jarB);
    const pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('DOM #/saham: judul Bursa Saham tampil', pageTxt.includes('Bursa Saham'));
    check('DOM #/saham: holding pembeli 100 lembar tampil', pageTxt.includes('100'));
  } catch (e) {
    failed++;
    console.log('  ✗ ERROR: ' + (e?.stack || e));
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
  }
  console.log(`\n[ipo-ambig-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
