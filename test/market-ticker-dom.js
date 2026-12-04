// Parlementer — tes DOM pita harga berjalan di pasar (v7.0.66, poles Lane 2).
// Membuktikan (di jsdom + server sungguhan):
//   (1) CSS: .ticker-tape/.ticker-track + keyframes tickerScroll
//       (translateX(-50%)) + jeda saat hover + mask tepi memudar +
//       .ticker-delta.ticker-up/.ticker-down (hijau/merah) + blok
//       prefers-reduced-motion (animasi mati, pita bisa di-scroll);
//   (2) Pasar tanpa penawaran: TIDAK ada .ticker-tape (tidak ada strip
//       kosong), papan tetap tampil;
//   (3) Render pertama dengan 2 penawaran: pita tampil, aria-hidden,
//       tiap komoditas muncul 2× (isi digandakan untuk loop mulus),
//       harga tampil polos TANPA .ticker-delta;
//   (4) Harga Gandum naik 9 → 12 lalu render ulang: pita menampilkan
//       "▲ 33,3%" (class ticker-up); Besi yang tak berubah tetap polos;
//       Price Flash papan tetap jalan (peta pembanding pita terpisah);
//   (5) Render ulang tanpa perubahan harga: TIDAK ada .ticker-delta;
//   (6) prefers-reduced-motion: pita tetap tampil + harga tetap berubah.
// Catatan jujur: jsdom tidak menjalankan animasi CSS sungguhan, jadi
// "berjalan 30 dtk" dibuktikan lewat class/keyframes CSS + konten yang
// digandakan; periksa visual akhir tetap di browser.
// Adaptasi pasca-v7.0.46 (merge v7.0.66): harga lokal kini diketik dalam
// unit lokal penjual (PATCH /api/market/offers mengonversi via
// localPriceToUsd, minimum 0,01 USD) — harga acuan yang dipakai di sini
// (900/1200/600 USD) dihitung ke unit lokal dari kurs wilayah domisili
// warga tes (GET /api/currencies), supaya delta pita tetap 33,3% / -50%
// apa pun kurs wilayahnya (domisili acak saat daftar). Bug #93: sejak
// perbaikan, pita (tickerItemHtml) menampilkan harga terbaik dalam mata
// uang daerah seperti papan (marketBestText), bukan mentah USD — delta
// naik/turun tetap dihitung dari nilai mentah.
// Jalankan: node test/market-ticker-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3476);
const DB_PATH = testDbPath('/tmp/parlementer-market-ticker-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.92';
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

async function bootDom(url, jarFetchFn, stubReducedMotion = false) {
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
      if (stubReducedMotion) {
        window.matchMedia = (q) => ({
          matches: String(q).includes('prefers-reduced-motion'),
          media: q, addListener() {}, removeListener() {},
          addEventListener() {}, removeEventListener() {},
        });
      }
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

async function openMarket(dom) {
  const { window } = dom;
  window.location.hash = '#/market';
  window.route();
  await sleep(900);
}

function tape(doc) { return doc.querySelector('.ticker-tape'); }
function tapeItems(doc) { return [...doc.querySelectorAll('.ticker-tape .ticker-item')]; }
function tapeText(doc) { return tape(doc)?.textContent || ''; }

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-ticker-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-ticker-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domReduced = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[market-ticker-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.92', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) CSS disajikan + aturan pita berjalan ada di dalamnya.
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('CSS: .ticker-tape ada', css.includes('.ticker-tape'));
    check('CSS: .ticker-track ada', css.includes('.ticker-track'));
    check('CSS: keyframes tickerScroll ada', css.includes('@keyframes tickerScroll'));
    check('CSS: loop mulus translateX(-50%)', css.includes('translateX(-50%)'));
    check('CSS: jeda saat hover (.ticker-tape:hover ... paused)',
      css.includes('.ticker-tape:hover .ticker-track') && css.includes('animation-play-state: paused'));
    check('CSS: tepi memudar (mask-image)', css.includes('mask-image: linear-gradient(90deg, transparent'));
    check('CSS: .ticker-delta.ticker-up/.ticker-down ada',
      css.includes('.ticker-delta.ticker-up') && css.includes('.ticker-delta.ticker-down'));
    check('CSS: delta naik hijau + turun merah',
      css.includes('#4ade80') && css.includes('#f87171'));
    check('CSS: prefers-reduced-motion mematikan animasi .ticker-track + pita bisa di-scroll',
      css.includes('@media (prefers-reduced-motion: reduce)') && /\.ticker-track\s*\{\s*animation:\s*none/.test(css) && css.includes('overflow-x: auto'));

    // --- Warga tes (belum ada penawaran apa pun di DB segar).
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domTicker@test.local', password: 'rahasia123', username: 'warga_ticker' });
    check('Daftar warga_ticker (API)', r.status === 200 && r.data.ok);
    const me = await (await jar(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    // Kurs wilayah domisili warga tes (acak saat daftar) — untuk mengubah
    // harga acuan USD menjadi unit lokal yang diminta PATCH pasca-46
    // (cerminan usdToLocal di server: USD × 18300 / kurs).
    const curRes = await (await jar(BASE + '/api/currencies')).json();
    const myCur = (curRes.currencies || []).find((c) => c.regionId === curRes.mine) || { rate: 1, code: 'Rp' };
    const localFor = (usd) => Math.round(usd * 18300 / (myCur.rate || 1) * 100) / 100;
    // Bug #93: pita menampilkan harga terbaik dalam mata uang daerah
    // (marketBestText di app.js), bukan mentah USD acuan — cerminan
    // fmtLocal: USD × 18300 / kurs, maks 2 desimal + kode mata uang.
    const fmtId = (n, d = 0) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: d });
    const expLocal = (usd) => myCur?.code ? fmtId(usd * 18300 / (myCur.rate || 1), 2) + ' ' + myCur.code
      : 'Rp' + Math.round(usd * 18300).toLocaleString('id-ID');

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;

    // --- (2) Pasar tanpa penawaran: tidak ada pita, papan tetap tampil.
    await openMarket(dom);
    check('Tanpa penawaran: TIDAK ada .ticker-tape', !tape(doc));
    check('Tanpa penawaran: papan pasar tetap tampil', !!doc.querySelector('.board'));

    // --- Seed 2 penawaran: Gandum T1 harga 900, Besi T1 harga 500
    // (acuan USD, langsung ke DB — angka besar supaya PATCH pasca-46
    // yang memakai unit lokal tetap di atas minimum 0,01 USD).
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const besiId = db.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
    const now = Date.now();
    const offerG = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', gandumId, 1, 10, 900, now);
    const offerB = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', besiId, 1, 10, 500, now);
    db.close();
    check('Penawaran Gandum 900 + Besi 500 tersimpan', !!offerG?.id && !!offerB?.id, `gandum=${offerG?.id} besi=${offerB?.id}`);

    // --- (3) Render pertama: pita tampil, isi digandakan, harga polos.
    await openMarket(dom);
    check('Render pertama: .ticker-tape tampil', !!tape(doc));
    check('Pita aria-hidden (harga sama sudah ada di papan)',
      tape(doc)?.getAttribute('aria-hidden') === 'true');
    check('Render pertama: 2 komoditas × 2 salinan = 4 .ticker-item',
      tapeItems(doc).length === 4, `items=${tapeItems(doc).length}`);
    check('Render pertama: "Gandum Mentah" muncul 2× di pita',
      (tapeText(doc).match(/Gandum Mentah/g) || []).length === 2);
    check('Render pertama: "Besi Mentah" muncul 2× di pita',
      (tapeText(doc).match(/Besi Mentah/g) || []).length === 2);
    check('Render pertama: harga lokal 900/500 tampil di pita (' + expLocal(900) + ' / ' + expLocal(500) + ')',
      tapeText(doc).includes(expLocal(900)) && tapeText(doc).includes(expLocal(500)), tapeText(doc).slice(0, 120));
    check('Render pertama: TIDAK ada .ticker-delta', !doc.querySelector('.ticker-delta'));
    check('Render pertama: papan Gandum polos (tanpa .price-flash)',
      !doc.querySelector('.board-row .price-flash'));

    // --- (4) Gandum naik 900 → 1200 (acuan USD; dikirim dalam unit lokal
    // pasca-46): pita ▲ 33,3% (ticker-up); Besi polos.
    const up1 = await api(jar, '/api/market/offers/' + offerG.id, { qty: 10, price: localFor(1200) }, 'PATCH');
    check('Ubah harga Gandum 900 → 1200 (API)', up1.status === 200 && up1.data.ok, `status=${up1.status} ${up1.data.error || ''}`);
    await openMarket(dom);
    const deltas = [...doc.querySelectorAll('.ticker-delta')];
    check('Naik: pita menampilkan delta (2 salinan)',
      deltas.length === 2, `deltas=${deltas.length}`);
    check('Naik: delta "▲ 33,3%" + class ticker-up',
      deltas.every((d) => (d.textContent || '').includes('▲ 33,3%') && d.classList.contains('ticker-up')),
      deltas[0]?.textContent);
    check('Naik: Besi tanpa delta (harganya tidak berubah)',
      tapeItems(doc).filter((it) => it.textContent.includes('Besi Mentah') && it.querySelector('.ticker-delta')).length === 0);
    check('Naik: Price Flash papan tetap jalan (peta pembanding terpisah)',
      !!doc.querySelector('.board-row .price-flash.price-up'));

    // --- (5) Render ulang tanpa perubahan: tidak ada delta di pita.
    await openMarket(dom);
    check('Tanpa perubahan: TIDAK ada .ticker-delta di pita', !doc.querySelector('.ticker-delta'));

    // --- (6) prefers-reduced-motion: pita tetap tampil + harga berubah.
    domReduced = await bootDom(BASE + '/#/dashboard', jar, true);
    const doc2 = domReduced.window.document;
    await openMarket(domReduced);
    check('Reduced-motion: pita tampil, harga Gandum ' + expLocal(1200) + ' polos',
      !!tape(doc2) && tapeText(doc2).includes(expLocal(1200)) && !doc2.querySelector('.ticker-delta'),
      tapeText(doc2).slice(0, 120));
    const down1 = await api(jar, '/api/market/offers/' + offerG.id, { qty: 10, price: localFor(600) }, 'PATCH');
    check('Reduced-motion: ubah harga Gandum 1200 → 600 (API)', down1.status === 200 && down1.data.ok, `status=${down1.status}`);
    await openMarket(domReduced);
    const deltas2 = [...doc2.querySelectorAll('.ticker-delta')];
    check('Reduced-motion: delta "▼ 50%" + class ticker-down tetap tampil',
      deltas2.length === 2 && deltas2.every((d) => (d.textContent || '').includes('▼ 50%') && d.classList.contains('ticker-down')),
      deltas2[0]?.textContent);
  } finally {
    if (dom) dom.window.close();
    if (domReduced) domReduced.window.close();
    stop();
  }
  console.log(`\n[market-ticker-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
