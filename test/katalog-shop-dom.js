// Parlementer — tes DOM Katalog Shop (v7.0.83, perintah pemilik 3 Des 2026: SEMUA).
// Membuktikan (di jsdom + server sungguhan):
//   (0) Statis/murni: 6 paket (3 lama utuh + WARGA/PERINTIS/BANGSAWAN),
//       6 durasi Premium (4 lama + 2/9 bulan), 3 boost, 3 paket emas,
//       registry 18 produk (tanpa Brutal Mode), fungsi cap Level 10
//       (boostXpResult/boostLevelResult: efek dipotong tepat di Level 10);
//   (1) API: GET /api/shop menampilkan katalog baru + harga benar;
//   (2) API: skema 70 + tabel shop_purchases ada;
//   (3) API: POST /api/shop/fulfill ADMIN-ONLY — non-admin 403, tanpa
//       login 401, pemain tak dikenal 404, produk tak dikenal 404,
//       'brutal-mode' 400 (punya endpoint sendiri, tidak diduplikasi);
//   (4) API: pemenuhan paket WARGA — Premium +30 hari + 500 emas,
//       tercatat di leaderboard top-up (Rp10.000);
//   (5) API: pemenuhan paket emas + Premium 2 bulan — efek + leaderboard;
//   (6) API: boost NAIK 1 LEVEL — Level 1 → 2, xp 0, emas TIDAK berubah
//       (tanpa emas level-up), pembelian KEDUA ditolak 400 (sekali-beli),
//       TIDAK ada entri leaderboard ganda, 1 baris shop_purchases;
//   (7) API: ATURAN MENTOK LEVEL 10 — XP instan dari Level 9 (xp 0)
//       berhenti TEPAT di Level 10, xp 0 (900 XP terpakai, 100 hangus);
//   (8) API: ATURAN MENTOK LEVEL 10 — LOMPAT 3 LEVEL dari Level 9 hanya
//       naik 1 tingkat (Level 10, efek 'mentok Level 10');
//   (9) API: pemain Level 10 ditolak untuk SEMUA boost (400, tanpa efek,
//       tanpa catatan leaderboard);
//  (10) API: pemain LAIN tidak tersentuh;
//  (11) DOM #/shop: panel boost + paket emas + harga + tombol WA;
//  (12) DOM #/admin: dropdown produk + klik "Penuhi Top-Up" memenuhi
//       pembelian untuk pemain itu.
// Jalankan: flock /tmp/parl-test.lock node test/katalog-shop-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;
import { DatabaseSync } from 'node:sqlite';
// Chat-gate (v8.0.13): suite ini memakai warga baru yang langsung membuka
// #/shop — tanpa gate-off dari test-env.js, kunci menu chat-gate akan
// mengalihkan mereka ke #/chat dan panel toko tidak pernah ter-render.
// Perilaku gate yang sebenarnya dibuktikan test/chat-gate-dom.js (yang
// menghapus flag ini sebelum menyalakan servernya).
import './test-env.js';
import {
  VERSION, SHOP_PACKAGES, SHOP_PREMIUM, SHOP_BOOSTS, SHOP_GOLD_PACKS,
  SHOP_TOPUP_PRODUCTS, shopTopupProduct, SHOP_BOOST_MAX_LEVEL,
  boostXpResult, boostLevelResult,
} from '../src/game.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3566;
const DB_PATH = '/tmp/parlementer-katalog-shop-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.25';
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      // Tombol admin memakai confirm() — jsdom mengembalikan false;
      // setujui selalu di tes ini.
      window.confirm = () => true;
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

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function main() {
  // --- (0) Statis / fungsi murni ---
  check('Statis: VERSION 8.0.25', VERSION === EXPECTED_VERSION, `version=${VERSION}`);
  check('Statis: SHOP_BOOST_MAX_LEVEL = 10 (aturan pemilik)', SHOP_BOOST_MAX_LEVEL === 10, `max=${SHOP_BOOST_MAX_LEVEL}`);
  check('Statis: 6 paket (3 lama + 3 baru)', SHOP_PACKAGES.length === 6, `n=${SHOP_PACKAGES.length}`);
  const old3 = [['pemula', 15000, 1, 1000], ['deluxe', 50000, 6, 5000], ['ultimate', 100000, 12, 20000]];
  check('Statis: 3 paket lama utuh (harga + bulan + emas)', old3.every(([id, price, m, g]) => {
    const p = SHOP_PACKAGES.find((x) => x.id === id);
    return p && p.price === price && p.premiumMonths === m && p.gold === g;
  }));
  check('Statis: DELUXE tetap best', SHOP_PACKAGES.find((p) => p.id === 'deluxe')?.best === true);
  const warga = SHOP_PACKAGES.find((p) => p.id === 'warga');
  check('Statis: PAKET WARGA Rp10.000, 1 bln + 500 emas', warga?.price === 10000 && warga?.premiumMonths === 1 && warga?.gold === 500, JSON.stringify(warga || null));
  const perintis = SHOP_PACKAGES.find((p) => p.id === 'perintis');
  check('Statis: PAKET PERINTIS Rp25.000, 3 bln + 2500 emas', perintis?.price === 25000 && perintis?.premiumMonths === 3 && perintis?.gold === 2500, JSON.stringify(perintis || null));
  const bangsawan = SHOP_PACKAGES.find((p) => p.id === 'bangsawan');
  check('Statis: PAKET BANGSAWAN Rp75.000, 9 bln + 12000 emas', bangsawan?.price === 75000 && bangsawan?.premiumMonths === 9 && bangsawan?.gold === 12000, JSON.stringify(bangsawan || null));
  check('Statis: 6 durasi Premium (4 lama + 2/9 bulan)', SHOP_PREMIUM.length === 6, `n=${SHOP_PREMIUM.length}`);
  check('Statis: Premium 2 bln Rp9.000 + 9 bln Rp35.000', SHOP_PREMIUM.find((p) => p.months === 2)?.price === 9000 && SHOP_PREMIUM.find((p) => p.months === 9)?.price === 35000);
  check('Statis: 3 boost (1 XP + 2 level)', SHOP_BOOSTS.length === 3, `n=${SHOP_BOOSTS.length}`);
  const xpB = SHOP_BOOSTS.find((b) => b.id === 'xp-1000');
  check('Statis: XP INSTAN +1.000 Rp10.000 (bisa dibeli berulang)', xpB?.price === 10000 && xpB?.xp === 1000 && xpB?.once !== true, JSON.stringify(xpB || null));
  const n1 = SHOP_BOOSTS.find((b) => b.id === 'naik-1-level');
  check('Statis: NAIK 1 LEVEL Rp25.000, sekali-beli', n1?.price === 25000 && n1?.levels === 1 && n1?.once === true, JSON.stringify(n1 || null));
  const l3 = SHOP_BOOSTS.find((b) => b.id === 'lompat-3-level');
  check('Statis: LOMPAT 3 LEVEL Rp50.000, sekali-beli', l3?.price === 50000 && l3?.levels === 3 && l3?.once === true, JSON.stringify(l3 || null));
  check('Statis: 3 paket emas (1000/5000/15000)', SHOP_GOLD_PACKS.length === 3, `n=${SHOP_GOLD_PACKS.length}`);
  const e15 = SHOP_GOLD_PACKS.find((g) => g.id === 'emas-15000');
  check('Statis: PAKET EMAS 15.000 Rp90.000', e15?.price === 90000 && e15?.gold === 15000, JSON.stringify(e15 || null));
  check('Statis: registry 18 produk (6+6+3+3)', SHOP_TOPUP_PRODUCTS.length === 18, `n=${SHOP_TOPUP_PRODUCTS.length}`);
  check('Statis: Brutal Mode TIDAK di registry (endpoint sendiri)', shopTopupProduct('brutal-mode') === null);
  check('Statis: registry emas-5000 kind gold', shopTopupProduct('emas-5000')?.kind === 'gold');
  // Fungsi cap Level 10 (murni).
  const capXp = boostXpResult(9, 0, 1000);
  check('Murni: XP 1000 dari Lv9 xp0 → Lv10 xp0 (900 terpakai, 100 hangus)', capXp.level === 10 && capXp.xp === 0 && capXp.xpApplied === 900 && capXp.xpWasted === 100 && capXp.capped === true, JSON.stringify(capXp));
  const capXp2 = boostXpResult(9, 850, 1000);
  check('Murni: XP 1000 dari Lv9 xp850 → Lv10 (50 terpakai, 950 hangus)', capXp2.level === 10 && capXp2.xp === 0 && capXp2.xpApplied === 50 && capXp2.xpWasted === 950, JSON.stringify(capXp2));
  const noCap = boostXpResult(1, 0, 1000);
  check('Murni: XP 1000 dari Lv1 → Lv5 xp0 (tanpa cap)', noCap.level === 5 && noCap.xp === 0 && noCap.xpApplied === 1000 && noCap.capped === false, JSON.stringify(noCap));
  const capLv = boostLevelResult(9, 3);
  check('Murni: +3 level dari Lv9 → Lv10 (naik 1, capped)', capLv.level === 10 && capLv.levelsGained === 1 && capLv.capped === true, JSON.stringify(capLv));
  const noCapLv = boostLevelResult(8, 1);
  check('Murni: +1 level dari Lv8 → Lv9 (tanpa cap)', noCapLv.level === 9 && noCapLv.levelsGained === 1 && noCapLv.capped === false, JSON.stringify(noCapLv));

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[katalog-shop-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'katalog-shop-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'katalog-shop-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarA = makeJar(); const jarB = makeJar(); const jarC = makeJar();
    const jarD = makeJar(); const jarE = makeJar(); const jarADM = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'ks_a@test.local', password: 'rahasia123', username: 'warga_ks_a' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'ks_b@test.local', password: 'rahasia123', username: 'warga_ks_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'ks_c@test.local', password: 'rahasia123', username: 'warga_ks_c' });
    check('Daftar pemain C (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarD, '/api/auth/register', { email: 'ks_d@test.local', password: 'rahasia123', username: 'warga_ks_d' });
    check('Daftar pemain D (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarE, '/api/auth/register', { email: 'ks_e@test.local', password: 'rahasia123', username: 'warga_ks_e' });
    check('Daftar pemain E (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/auth/register', { email: 'ks_admin@test.local', password: 'rahasia123', username: 'admin_ks', admin_code: 'katalog-shop-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/me');
    check('Akun bootstrap menjadi admin', r.data.user.is_admin === true, `is_admin=${r.data.user.is_admin}`);
    const aUserId = (await api(jarA, '/api/me')).data.user.id;
    const bUserId = (await api(jarB, '/api/me')).data.user.id;
    const cUserId = (await api(jarC, '/api/me')).data.user.id;
    const dUserId = (await api(jarD, '/api/me')).data.user.id;
    const eUserId = (await api(jarE, '/api/me')).data.user.id;

    r = await api(jarA, '/api/world');
    check('API /api/world: versi 8.0.25', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (2) Skema 75 + tabel shop_purchases ---
    const db = new DatabaseSync(DB_PATH);
    const verRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75: db_meta schema_version = 75', verRow?.value === '75', `schema=${verRow?.value}`);
    const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shop_purchases'").get();
    check('Skema 75: tabel shop_purchases ada', !!tbl);
    db.close();

    // --- (1) Katalog tampil di Shop ---
    const shop = (await api(jarA, '/api/shop')).data;
    check('GET /api/shop: 6 paket', (shop.packages || []).length === 6, `n=${(shop.packages || []).length}`);
    check('GET /api/shop: 6 durasi Premium', (shop.premium || []).length === 6, `n=${(shop.premium || []).length}`);
    check('GET /api/shop: 3 boost', (shop.boosts || []).length === 3, `n=${(shop.boosts || []).length}`);
    check('GET /api/shop: 3 paket emas', (shop.goldPacks || []).length === 3, `n=${(shop.goldPacks || []).length}`);
    check('GET /api/shop: boostMaxLevel 10', shop.boostMaxLevel === 10, `max=${shop.boostMaxLevel}`);
    check('GET /api/shop: 18 produk top-up (admin)', (shop.topupProducts || []).length === 18, `n=${(shop.topupProducts || []).length}`);
    check('GET /api/shop: PAKET WARGA Rp10.000', shop.packages.find((p) => p.id === 'warga')?.price === 10000);
    check('GET /api/shop: PAKET BANGSAWAN Rp75.000', shop.packages.find((p) => p.id === 'bangsawan')?.price === 75000);
    check('GET /api/shop: Premium 2 bln Rp9.000', shop.premium.find((p) => p.months === 2)?.price === 9000);
    check('GET /api/shop: LOMPAT 3 LEVEL Rp50.000', shop.boosts.find((b) => b.id === 'lompat-3-level')?.price === 50000);
    check('GET /api/shop: PAKET EMAS 15.000 Rp90.000', shop.goldPacks.find((g) => g.id === 'emas-15000')?.price === 90000);
    check('GET /api/shop: paket lama utuh (Deluxe best Rp50.000)', shop.packages.find((p) => p.id === 'deluxe')?.best === true && shop.packages.find((p) => p.id === 'deluxe')?.price === 50000);

    // --- (3) Otorisasi endpoint pemenuhan ---
    r = await api(jarA, '/api/shop/fulfill', { user_id: aUserId, product_id: 'warga' });
    check('Pemain biasa memenuhi sendiri → 403', r.status === 403, `status=${r.status}`);
    const anonRes = await fetch(BASE + '/api/shop/fulfill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: aUserId, product_id: 'warga' }) });
    check('Tanpa login → 401', anonRes.status === 401, `status=${anonRes.status}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: 999999, product_id: 'warga' });
    check('Admin: pemain tak dikenal → 404', r.status === 404, `status=${r.status}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'tidak-ada' });
    check('Admin: produk tak dikenal → 404', r.status === 404, `status=${r.status}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'brutal-mode' });
    check("Admin: 'brutal-mode' → 400 (endpoint sendiri, bukan diduplikasi)", r.status === 400 && (r.data.error || '').includes('/api/shop/brutal-mode'), `status=${r.status} ${r.data.error || ''}`);

    // Kondisi awal: semua Level 1; catat emas awal.
    let meA = (await api(jarA, '/api/me')).data;
    let meB = (await api(jarB, '/api/me')).data;
    check('Kondisi awal: A + B Level 1', meA.citizen.level === 1 && meB.citizen.level === 1, `A=${meA.citizen.level} B=${meB.citizen.level}`);
    const goldABefore = meA.citizen.gold;
    const goldBBefore = meB.citizen.gold;

    // --- (4) Pemenuhan paket WARGA untuk A ---
    const t0 = Date.now();
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'warga' });
    check('Admin penuhi PAKET WARGA untuk A: 200, harga 10000', r.status === 200 && r.data.ok && r.data.price === 10000 && r.data.kind === 'package', `status=${r.status} ${JSON.stringify(r.data)}`);
    check('PAKET WARGA: Premium +30 hari', Math.abs(Number(r.data.premium_until) - (t0 + 30 * 86400000)) < 120000, `premium_until=${r.data.premium_until}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Sesudah WARGA: A emas +500, Premium aktif', meA.citizen.gold === goldABefore + 500 && meA.citizen.isPremium === true, `emas=${meA.citizen.gold} premium=${meA.citizen.isPremium}`);
    let lb = (await api(jarA, '/api/leaderboards')).data;
    let entryA = (lb.topup || []).find((x) => x.name === 'warga_ks_a' && (x.note || '').includes('PAKET WARGA'));
    check('Leaderboard top-up: PAKET WARGA A Rp10.000', !!entryA && entryA.amount_rp === 10000, `topup=${JSON.stringify(lb.topup || [])}`);

    // --- (5) Pemenuhan paket emas + Premium 2 bulan untuk A ---
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'emas-5000' });
    check('Admin penuhi PAKET EMAS 5.000 untuk A: 200, harga 35000', r.status === 200 && r.data.ok && r.data.price === 35000 && r.data.kind === 'gold', `status=${r.status} ${JSON.stringify(r.data)}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Sesudah EMAS: A emas +5000 lagi', meA.citizen.gold === goldABefore + 500 + 5000, `emas=${meA.citizen.gold}`);
    const premUntilAfterWarga = Number(meA.citizen.premium_until) || 0;
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'premium-2bulan' });
    check('Admin penuhi PREMIUM 2 BULAN untuk A: 200, harga 9000', r.status === 200 && r.data.ok && r.data.price === 9000 && r.data.kind === 'premium', `status=${r.status} ${JSON.stringify(r.data)}`);
    check('PREMIUM 2 BULAN: Premium diperpanjang +60 hari', Math.abs(Number(r.data.premium_until) - (premUntilAfterWarga + 60 * 86400000)) < 120000, `premium_until=${r.data.premium_until}`);
    lb = (await api(jarA, '/api/leaderboards')).data;
    const entriesA = (lb.topup || []).filter((x) => x.name === 'warga_ks_a');
    check('Leaderboard top-up: A punya 3 entri (WARGA + EMAS + PREMIUM)', entriesA.length === 3, `jumlah=${entriesA.length} total=${entriesA.reduce((s, x) => s + (x.amount_rp || 0), 0)}`);
    check('Leaderboard top-up: total A Rp54.000', entriesA.reduce((s, x) => s + (x.amount_rp || 0), 0) === 54000, `total=${entriesA.reduce((s, x) => s + (x.amount_rp || 0), 0)}`);

    // --- (6) Boost NAIK 1 LEVEL sekali-beli untuk A ---
    const goldBeforeBoost = (await api(jarA, '/api/me')).data.citizen.gold;
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'naik-1-level' });
    check('Admin penuhi NAIK 1 LEVEL untuk A: 200, Level 1 → 2, xp 0', r.status === 200 && r.data.ok && r.data.old_level === 1 && r.data.level === 2 && r.data.xp === 0, `status=${r.status} ${JSON.stringify(r.data)}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Sesudah boost: A Level 2, emas TIDAK berubah (tanpa emas level-up)', meA.citizen.level === 2 && meA.citizen.gold === goldBeforeBoost, `level=${meA.citizen.level} emas=${meA.citizen.gold}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: aUserId, product_id: 'naik-1-level' });
    check('Penuhi NAIK 1 LEVEL kedua untuk A → 400 (sekali-beli)', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Sesudah tolak: A tetap Level 2', meA.citizen.level === 2, `level=${meA.citizen.level}`);
    lb = (await api(jarA, '/api/leaderboards')).data;
    const boostEntriesA = (lb.topup || []).filter((x) => x.name === 'warga_ks_a' && (x.note || '').includes('NAIK 1 LEVEL'));
    check('Sesudah tolak: TIDAK ada entri leaderboard ganda (NAIK 1 LEVEL = 1)', boostEntriesA.length === 1, `jumlah=${boostEntriesA.length}`);
    const db2 = new DatabaseSync(DB_PATH);
    const spRow = db2.prepare('SELECT COUNT(*) AS n FROM shop_purchases WHERE user_id = ? AND product_id = ?').get(aUserId, 'naik-1-level');
    check('shop_purchases: 1 baris A + naik-1-level', Number(spRow?.n) === 1, `n=${spRow?.n}`);
    db2.close();

    // --- (7) ATURAN MENTOK LEVEL 10: XP instan dari Level 9 ---
    r = await api(jarADM, '/api/admin/users/' + cUserId + '/level', { level: 9 });
    check('Set C ke Level 9 (endpoint admin)', r.status === 200 && r.data.level === 9, `status=${r.status} ${JSON.stringify(r.data)}`);
    const goldCBefore = (await api(jarC, '/api/me')).data.citizen.gold;
    r = await api(jarADM, '/api/shop/fulfill', { user_id: cUserId, product_id: 'xp-1000' });
    check('Penuhi XP +1.000 untuk C (Lv9): 200, berhenti TEPAT di Lv10 xp0', r.status === 200 && r.data.ok && r.data.level === 10 && r.data.xp === 0, `status=${r.status} ${JSON.stringify(r.data)}`);
    let meC = (await api(jarC, '/api/me')).data;
    check('Sesudah XP: C Level 10, xp 0, emas TIDAK berubah', meC.citizen.level === 10 && meC.citizen.xp === 0 && meC.citizen.gold === goldCBefore, `level=${meC.citizen.level} xp=${meC.citizen.xp} emas=${meC.citizen.gold}`);
    lb = (await api(jarC, '/api/leaderboards')).data;
    check('Leaderboard top-up: XP C Rp10.000 tercatat', (lb.topup || []).some((x) => x.name === 'warga_ks_c' && x.amount_rp === 10000 && (x.note || '').includes('XP INSTAN')), `topup=${JSON.stringify(lb.topup || [])}`);

    // --- (8) ATURAN MENTOK LEVEL 10: LOMPAT 3 LEVEL dari Level 9 ---
    r = await api(jarADM, '/api/admin/users/' + dUserId + '/level', { level: 9 });
    check('Set D ke Level 9 (endpoint admin)', r.status === 200 && r.data.level === 9, `status=${r.status}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: dUserId, product_id: 'lompat-3-level' });
    check('Penuhi LOMPAT 3 LEVEL untuk D (Lv9): 200, hanya naik ke Lv10', r.status === 200 && r.data.ok && r.data.old_level === 9 && r.data.level === 10 && r.data.xp === 0, `status=${r.status} ${JSON.stringify(r.data)}`);
    check('LOMPAT 3 LEVEL: efek menyebut mentok Level 10', (r.data.effect || '').includes('mentok Level 10'), `effect=${r.data.effect}`);

    // --- (9) Pemain Level 10 ditolak untuk SEMUA boost ---
    r = await api(jarADM, '/api/admin/users/' + eUserId + '/level', { level: 10 });
    check('Set E ke Level 10 (endpoint admin)', r.status === 200 && r.data.level === 10, `status=${r.status}`);
    const goldEBefore = (await api(jarE, '/api/me')).data.citizen.gold;
    r = await api(jarADM, '/api/shop/fulfill', { user_id: eUserId, product_id: 'xp-1000' });
    check('Penuhi XP +1.000 untuk E (sudah Lv10) → 400', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: eUserId, product_id: 'lompat-3-level' });
    check('Penuhi LOMPAT 3 LEVEL untuk E (sudah Lv10) → 400', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);
    r = await api(jarADM, '/api/shop/fulfill', { user_id: eUserId, product_id: 'naik-1-level' });
    check('Penuhi NAIK 1 LEVEL untuk E (sudah Lv10) → 400', r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);
    let meE = (await api(jarE, '/api/me')).data;
    check('Sesudah tolak: E tetap Level 10, xp 0, emas tetap', meE.citizen.level === 10 && meE.citizen.xp === 0 && meE.citizen.gold === goldEBefore, `level=${meE.citizen.level} emas=${meE.citizen.gold}`);
    lb = (await api(jarE, '/api/leaderboards')).data;
    check('Sesudah tolak: TIDAK ada entri leaderboard untuk E', !(lb.topup || []).some((x) => x.name === 'warga_ks_e'), `topup=${JSON.stringify(lb.topup || [])}`);

    // --- (10) Pemain lain tidak tersentuh ---
    meB = (await api(jarB, '/api/me')).data;
    check('B tidak tersentuh: tetap Level 1, emas tetap', meB.citizen.level === 1 && meB.citizen.gold === goldBBefore, `level=${meB.citizen.level} emas=${meB.citizen.gold}`);

    // --- (11) DOM #/shop ---
    dom = await bootDom(BASE + '/#/shop', jarA);
    const shopDoc = dom.window.document;
    const shopTxt = shopDoc.querySelector('#page')?.textContent || '';
    check('Toko: panel "PAKET WARGA" tampil', shopTxt.includes('PAKET WARGA'));
    check('Toko: panel "PAKET BANGSAWAN" tampil', shopTxt.includes('PAKET BANGSAWAN'));
    check('Toko: panel "LOMPAT 3 LEVEL" tampil', shopTxt.includes('LOMPAT 3 LEVEL'));
    check('Toko: panel "PAKET EMAS 15.000" tampil', shopTxt.includes('PAKET EMAS 15.000'));
    check('Toko: catatan "MENTOK LEVEL 10" tampil', shopTxt.includes('MENTOK LEVEL 10'));
    check('Toko: harga "Rp10.000" tampil', shopTxt.includes('Rp10.000'));
    check('Toko: harga "Rp90.000" tampil', shopTxt.includes('Rp90.000'));
    check('Toko: Premium "2 BULAN" tampil', shopTxt.includes('2 BULAN'));
    // Tombol "AMBIL BOOST" ada tiga (satu per boost) — ambil yang pesannya
    // LOMPAT 3 LEVEL, bukan yang pertama (XP INSTAN +1.000).
    const waBoost = [...shopDoc.querySelectorAll('#page a')].find((a) => (a.textContent || '').includes('AMBIL BOOST') && decodeURIComponent(a.href || '').includes('LOMPAT 3 LEVEL'));
    check('Toko: tombol "AMBIL BOOST" ada', !!waBoost);
    check('Toko: tombol WA boost mengarah ke wa.me + pesan LOMPAT 3 LEVEL', !!waBoost && (waBoost.href || '').includes('wa.me/') && decodeURIComponent(waBoost.href || '').includes('LOMPAT 3 LEVEL'), waBoost?.href?.slice(0, 120));
    const waGold = [...shopDoc.querySelectorAll('#page a')].find((a) => (a.textContent || '').includes('AMBIL EMAS'));
    check('Toko: tombol "AMBIL EMAS" ada + wa.me', !!waGold && (waGold.href || '').includes('wa.me/'), waGold?.href?.slice(0, 120));
    check('Toko: paket lama tetap tampil (DELUXE + PALING DIMINATI)', shopTxt.includes('PAKET DELUXE') && shopTxt.includes('PALING DIMINATI'));
    dom.window.close(); dom = null;

    // --- (12) DOM #/admin: dropdown + klik Penuhi Top-Up untuk B ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    const doc = dom.window.document;
    const foundPanel = await waitFor(() => {
      const q = doc.querySelector('#adm-q');
      if (q && !q.value) {
        q.value = 'warga_ks_b';
        doc.querySelector('#adm-search')?.click();
      }
      const panels = [...doc.querySelectorAll('#page [data-player]')];
      return panels.find((p) => (p.querySelector('h3')?.textContent || '').includes('warga_ks_b')) || null;
    }, 15000);
    check('Panel admin: kartu warga_ks_b ditemukan lewat pencarian', !!foundPanel, `panel=${!!foundPanel}`);
    if (foundPanel) {
      const sel = foundPanel.querySelector('.adm-shop-product');
      check('Panel admin: dropdown produk top-up ada', !!sel, `select=${!!sel}`);
      const btn = foundPanel.querySelector('[data-act="shop-fulfill"]');
      check('Panel admin: tombol "Penuhi Top-Up" ada di kartu B', !!btn, `tombol=${!!btn}`);
      if (sel && btn) {
        const hasOpt = await waitFor(() => {
          const opts = [...sel.querySelectorAll('option')].map((o) => o.value);
          return opts.includes('emas-1000') ? opts : null;
        }, 10000);
        check('Panel admin: dropdown berisi produk (emas-1000)', !!hasOpt, `opsi=${(hasOpt || []).join(',')}`);
        if (hasOpt) {
          sel.value = 'emas-1000';
          btn.click();
          const ok = await waitFor(async () => {
            const m = (await api(jarB, '/api/me')).data;
            return m.citizen.gold === goldBBefore + 1000 ? m : null;
          }, 10000);
          check('UI: klik Penuhi Top-Up (emas-1000) → emas B +1000', !!ok, `emas=${ok?.citizen?.gold}`);
          const lbB = (await api(jarB, '/api/leaderboards')).data;
          check('UI: pembelian B tercatat di leaderboard top-up (Rp10.000)', (lbB.topup || []).some((x) => x.name === 'warga_ks_b' && x.amount_rp === 10000 && (x.note || '').includes('PAKET EMAS 1.000')), `topup=${JSON.stringify(lbB.topup || [])}`);
        }
      }
    }
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[katalog-shop-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
