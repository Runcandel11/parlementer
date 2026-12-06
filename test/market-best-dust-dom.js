// Parlementer — tes DOM Harga Terbaik pasar abaikan sisa debu (Lane 2,
// poles berkelanjutan v8.0.69, kelanjutan v8.0.65 untuk VALAS).
//
// Masalah: pembelian sebagian di pasar meninggalkan sisa penawaran yang
// tinggal < MIN_OFFER_QTY (10 unit) — mis. 3 unit Kayu @ 0,01 USD, sisa
// dari 97/100 unit yang terbeli. Sisa itu tidak pernah bisa dipasang ulang
// sebagai penawaran baru (minimum 10 unit), tapi MIN(price) di
// GET /api/market menghitungnya — "Harga Terbaik" Kayu jadi 0,01 padahal
// penawaran utuh termurah 1,00 USD. Sama seperti debu VALAS di v8.0.65,
// hanya beda tabel (market_offers.qty, bukan fx_offers qty_gold).
//
// Fix (src/api-core.js): query best pasar kini `AND qty >= MIN_OFFER_QTY`.
// Daftar penawaran + hitungan TIDAK berubah — debu tetap tampil dan tetap
// bisa dibeli, hanya tidak menentukan harga terbaik.
//
// Membuktikan (di jsdom + server sungguhan), seed Kayu:
//   lokal: debu 3 unit @ 0,01 USD + utuh 10 unit @ 1,00 USD + utuh 50 @ 1,20;
//   global: debu 2 unit @ 0,50 emas + utuh 10 unit @ 1,45 emas:
//   (1) API lokal: best Kayu = 1,00 (debu 0,01 diabaikan);
//   (2) API global: best Kayu = 1,45 (debu 0,50 diabaikan);
//   (3) Daftar penawaran lokal TETAP memuat debu 3 unit @ 0,01;
//   (4) Papan Pasar Lokal: Harga Terbaik Kayu = konversi lokal 1,00 USD;
//   (5) Pita berjalan lokal: harga Kayu juga konversi lokal 1,00 USD;
//   (6) Bila hanya debu tersisa (penawaran utuh dihapus): best = null dan
//       papan menampilkan "—" (fallback, bukan 0,01).
// Jalankan: node test/market-best-dust-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3487);
const DB_PATH = testDbPath('/tmp/parlementer-market-best-dust-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.69';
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
async function api(jar, path, body, method = 'POST') {
  const res = await jar(path, body === undefined ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

async function openMarket(dom, hash) {
  const { window } = dom;
  window.location.hash = hash;
  window.route();
  await sleep(900);
}

function kayuRow(doc) {
  return [...doc.querySelectorAll('.board-row')].find((r) => r.textContent.includes('Kayu'));
}
function kayuPrice(doc) {
  return kayuRow(doc)?.querySelector('.board-price')?.textContent || '';
}
function kayuTickerItem(doc) {
  return [...doc.querySelectorAll('.ticker-tape .ticker-item')].find((it) => it.textContent.includes('Kayu'));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-best-dust-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-best-dust-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[market-best-dust-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Warga tes + kurs wilayah domisilinya (acak saat daftar).
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domBestDust@test.local', password: 'rahasia123', username: 'warga_bestdust' });
    check('Daftar warga_bestdust (API)', r.status === 200 && r.data.ok);
    const me = await (await jar(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const curRes = await (await jar(BASE + '/api/currencies')).json();
    const myCur = (curRes.currencies || []).find((c) => c.regionId === curRes.mine) || { rate: 1, code: 'Rp' };
    // Harga lokal yang BENAR untuk 1,00 USD acuan (cerminan fmtLocal di
    // app.js: USD × 18300 / kurs, 2 desimal + kode mata uang daerah).
    const expectedLocal = (1.00 * 18300 / (myCur.rate || 1)).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' ' + myCur.code;

    // --- Seed: debu + penawaran utuh, lokal dan global.
    const db = new DatabaseSync(DB_PATH);
    const kayuId = db.prepare("SELECT id FROM commodities WHERE name = 'Kayu'").get().id;
    const now = Date.now();
    const ins = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id');
    const dustLocal = ins.get(citizenId, 'local', kayuId, 1, 3, 0.01, now);
    const wholeLocal = ins.get(citizenId, 'local', kayuId, 1, 10, 1.00, now);
    const wholeLocal2 = ins.get(citizenId, 'local', kayuId, 1, 50, 1.20, now);
    const dustGlobal = ins.get(citizenId, 'global', kayuId, 1, 2, 0.50, now);
    const wholeGlobal = ins.get(citizenId, 'global', kayuId, 1, 10, 1.45, now);
    db.close();
    check('Penawaran debu + utuh tersimpan (lokal + global)',
      !![dustLocal, wholeLocal, wholeLocal2, dustGlobal, wholeGlobal].every((o) => o?.id),
      `lokal debu=${dustLocal?.id} utuh=${wholeLocal?.id},${wholeLocal2?.id} global debu=${dustGlobal?.id} utuh=${wholeGlobal?.id}`);

    // --- (1)+(2) API: debu diabaikan di kedua scope.
    const mLocal = await (await jar(BASE + '/api/market?scope=local')).json();
    const kayuLocal = (mLocal.commodities || []).find((c) => c.name === 'Kayu');
    check('(1) API lokal: best Kayu = 1,00 (debu 0,01 diabaikan)', kayuLocal?.best === 1.00, `best=${kayuLocal?.best}`);
    const mGlobal = await (await jar(BASE + '/api/market?scope=global')).json();
    const kayuGlobal = (mGlobal.commodities || []).find((c) => c.name === 'Kayu');
    check('(2) API global: best Kayu = 1,45 (debu 0,50 diabaikan)', kayuGlobal?.best === 1.45, `best=${kayuGlobal?.best}`);

    // --- (3) Debu tetap ada di daftar penawaran (tetap bisa dibeli).
    const dustStillListed = (mLocal.offers || []).find((o) => o.id === dustLocal.id);
    check('(3) Daftar lokal TETAP memuat debu 3 unit @ 0,01', !!dustStillListed && dustStillListed.qty === 3 && dustStillListed.price === 0.01,
      `qty=${dustStillListed?.qty} price=${dustStillListed?.price}`);

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;

    // --- (4)+(5) Papan + pita lokal memakai harga utuh termurah.
    await openMarket(dom, '#/market');
    check('Papan lokal: baris Kayu tampil', !!kayuRow(doc));
    check('(4) Papan lokal: Harga Terbaik Kayu = ' + expectedLocal + ' (bukan 0,01)',
      kayuPrice(doc).includes(expectedLocal), `papan="${kayuPrice(doc).trim()}"`);
    const ticker = kayuTickerItem(doc);
    check('(5) Pita lokal: harga Kayu = ' + expectedLocal,
      !!ticker && ticker.textContent.includes(expectedLocal), `pita="${ticker?.textContent.trim() || '—'}"`);

    // --- (6) Hanya debu tersisa: best = null, papan "—".
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('DELETE FROM market_offers WHERE id IN (?, ?)').run(wholeLocal.id, wholeLocal2.id);
    db2.close();
    const mLocal2 = await (await jar(BASE + '/api/market?scope=local')).json();
    const kayuLocal2 = (mLocal2.commodities || []).find((c) => c.name === 'Kayu');
    check('(6a) API lokal: best Kayu = null bila hanya debu tersisa', kayuLocal2?.best == null, `best=${kayuLocal2?.best}`);
    await openMarket(dom, '#/market');
    check('(6b) Papan lokal: Harga Terbaik Kayu = "—" bila hanya debu tersisa',
      kayuPrice(doc).trim() === '—', `papan="${kayuPrice(doc).trim()}"`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[market-best-dust-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
