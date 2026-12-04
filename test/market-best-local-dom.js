// Parlementer — tes DOM Harga Terbaik pasar lokal (bug #93).
// Laporan CS cs-19 (RIZKYKOPLING PL-002257): Pasar Lokal menampilkan
// Harga Terbaik 0,01 untuk Kayu, padahal penawaran termurah 112,35 RRp/unit;
// Pasar Global benar: 1,45 emas/unit.
//
// Akar bug: API /api/market sudah benar — best = MIN(price) per scope
// (src/api-core.js) dalam USD acuan untuk lokal / emas untuk global.
// Tapi papan pasar (boardPriceHtml) + pita berjalan (tickerItemHtml) di
// public/js/app.js merender fmt(c.best, 2) MENTAH — tanpa konversi mata
// uang seperti semua harga lokal lain di halaman yang sama (money() /
// fmtLocal()). Di scope lokal, 0,01 USD acuan tampil "0,01" sementara
// kartu penawaran menampilkan 0,01 USD yang sama sebagai 112,35 RRp.
// Di scope global mentahnya memang emas, jadi global tidak kena.
//
// Membuktikan (di jsdom + server sungguhan), dengan seed kasus laporan:
//   penawaran lokal Kayu termurah 0,01 USD + penawaran global 1,45 emas:
//   (1) API lokal: best Kayu = 0,01 (API benar — bug ada di tampilan);
//   (2) API global: best Kayu = 1,45;
//   (3) Papan Pasar Lokal: Harga Terbaik Kayu = nilai lokal hasil konversi
//       (0,01 USD × 18300 / kurs wilayah = mis. 112,35 RRp), BUKAN "0,01";
//   (4) Papan Pasar Lokal: Harga Terbaik SAMA dengan harga termurah di
//       kartu penawaran (baris detail money(o.price));
//   (5) Pita berjalan lokal: harga Kayu juga dalam satuan lokal;
//   (6) Papan Pasar Global: Harga Terbaik Kayu tetap "1,45 emas".
// Jalankan: node test/market-best-local-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3486);
const DB_PATH = testDbPath('/tmp/parlementer-market-best-local-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.13';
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

  console.log('[market-best-local-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-best-local-dom-test-secret' },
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
    if (!up) { console.log('[market-best-local-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Warga tes + kurs wilayah domisilinya (acak saat daftar).
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domBestLocal@test.local', password: 'rahasia123', username: 'warga_bestlocal' });
    check('Daftar warga_bestlocal (API)', r.status === 200 && r.data.ok);
    const me = await (await jar(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const curRes = await (await jar(BASE + '/api/currencies')).json();
    const myCur = (curRes.currencies || []).find((c) => c.regionId === curRes.mine) || { rate: 1, code: 'Rp' };
    // Harga lokal yang BENAR untuk 0,01 USD acuan (cerminan fmtLocal di
    // app.js: USD × 18300 / kurs, 2 desimal + kode mata uang daerah).
    const expectedLocal = (0.01 * 18300 / (myCur.rate || 1)).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' ' + myCur.code;

    // --- Seed kasus laporan (langsung ke DB, acuan USD / emas):
    // Kayu lokal termurah 0,01 USD; Kayu global 1,45 emas.
    const db = new DatabaseSync(DB_PATH);
    const kayuId = db.prepare("SELECT id FROM commodities WHERE name = 'Kayu'").get().id;
    const now = Date.now();
    const offerLocal = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', kayuId, 1, 10, 0.01, now);
    const offerGlobal = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'global', kayuId, 1, 10, 1.45, now);
    db.close();
    check('Penawaran Kayu lokal 0,01 + global 1,45 tersimpan', !!offerLocal?.id && !!offerGlobal?.id, `lokal=${offerLocal?.id} global=${offerGlobal?.id}`);

    // --- (1)+(2) API sudah benar per scope — bug ada di tampilan.
    const mLocal = await (await jar(BASE + '/api/market?scope=local')).json();
    const kayuLocal = (mLocal.commodities || []).find((c) => c.name === 'Kayu');
    check('(1) API lokal: best Kayu = 0,01 USD acuan', kayuLocal?.best === 0.01, `best=${kayuLocal?.best}`);
    const mGlobal = await (await jar(BASE + '/api/market?scope=global')).json();
    const kayuGlobal = (mGlobal.commodities || []).find((c) => c.name === 'Kayu');
    check('(2) API global: best Kayu = 1,45 emas', kayuGlobal?.best === 1.45, `best=${kayuGlobal?.best}`);

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;

    // --- (3) Papan Pasar Lokal: Harga Terbaik dalam satuan lokal.
    await openMarket(dom, '#/market');
    check('Papan lokal: baris Kayu tampil', !!kayuRow(doc));
    check('(3) Papan lokal: Harga Terbaik Kayu = ' + expectedLocal + ' (bukan "0,01")',
      kayuPrice(doc).includes(expectedLocal), `papan="${kayuPrice(doc).trim()}"`);
    check('(3b) Papan lokal: Harga Terbaik Kayu TIDAK menampilkan mentah "0,01"',
      kayuPrice(doc).trim() !== '0,01', `papan="${kayuPrice(doc).trim()}"`);

    // --- (4) Harga Terbaik papan = harga termurah di kartu penawaran.
    kayuRow(doc).click();
    await sleep(700);
    const detail = doc.querySelector('#offer-detail')?.textContent || '';
    const firstDetail = doc.querySelector('#offer-detail .offer-card .detail')?.textContent || '';
    check('(4) Kartu penawaran Kayu menampilkan harga lokal ' + expectedLocal,
      detail.includes(expectedLocal), `detail="${firstDetail.trim()}"`);
    check('(4b) Papan = kartu penawaran (harga terbaik konsisten)',
      kayuPrice(doc).includes(expectedLocal) && firstDetail.includes(expectedLocal),
      `papan="${kayuPrice(doc).trim()}" kartu="${firstDetail.trim()}"`);

    // --- (5) Pita berjalan lokal: harga Kayu juga dalam satuan lokal.
    const ticker = kayuTickerItem(doc);
    check('(5) Pita lokal: harga Kayu = ' + expectedLocal,
      !!ticker && ticker.textContent.includes(expectedLocal), `pita="${ticker?.textContent.trim() || '—'}"`);

    // --- (6) Pasar Global tidak berubah: tetap "1,45 emas".
    await openMarket(dom, '#/global');
    check('(6) Papan global: Harga Terbaik Kayu tetap "1,45 emas"',
      kayuPrice(doc).includes('1,45') && kayuPrice(doc).includes('emas'), `papan="${kayuPrice(doc).trim()}"`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[market-best-local-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
