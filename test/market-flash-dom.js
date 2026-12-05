// Parlementer — tes DOM harga berkedip di papan pasar (v6.0.15, poles Lane 2).
// Membuktikan (di jsdom + server sungguhan):
//   (1) CSS: .price-flash.price-up/.price-down + keyframes priceFlashUp /
//       priceFlashDown + .price-delta ada; blok prefers-reduced-motion
//       mematikan animasi .price-flash (panah + warna teks tetap);
//   (2) Render pertama papan: harga terbaik tampil polos, TANPA
//       .price-flash (belum ada pembanding). Sejak bug #93, harga
//       terbaik tampil dalam mata uang daerah (marketBestText — sama
//       seperti kartu penawaran), bukan mentah USD acuan; panah +
//       rasio delta tidak berubah.
//   (3) Harga naik 9 → 12 lalu render ulang: sel harga dapat class
//       price-flash price-up + panah "▲ 33,3%";
//   (4) Harga turun 12 → 6 lalu render ulang: class price-flash
//       price-down + panah "▼ 50%";
//   (5) Render ulang tanpa perubahan harga: TIDAK ada .price-flash;
//   (6) prefers-reduced-motion: harga tetap berubah + panah tetap tampil
//       (warna teks sebagai pengganti kedip — animasi dimatikan CSS).
// Catatan jujur: jsdom tidak menjalankan animasi CSS sungguhan, jadi
// "berkedip 0,6 dtk" dibuktikan lewat class/keyframes CSS + panah yang
// ditambah JS saat harga berubah; periksa visual akhir tetap di browser.
// Jalankan: node test/market-flash-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3462);
const DB_PATH = testDbPath('/tmp/parlementer-market-flash-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.36';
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

function gandumRow(doc) {
  return [...doc.querySelectorAll('.board-row')].find((r) => r.textContent.includes('Gandum Mentah'));
}
function gandumPrice(doc) {
  return gandumRow(doc)?.querySelector('.board-price') || null;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-flash-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-flash-dom-test-secret' },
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
    if (!up) { console.log('[market-flash-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.36', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) CSS disajikan + aturan harga berkedip ada di dalamnya.
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('CSS: .price-flash.price-up ada', css.includes('.price-flash.price-up'));
    check('CSS: .price-flash.price-down ada', css.includes('.price-flash.price-down'));
    check('CSS: keyframes priceFlashUp ada', css.includes('@keyframes priceFlashUp'));
    check('CSS: keyframes priceFlashDown ada', css.includes('@keyframes priceFlashDown'));
    check('CSS: .price-delta ada', css.includes('.price-delta'));
    check('CSS: kedip naik hijau + turun merah',
      css.includes('rgba(34,197,94,') && css.includes('rgba(239,68,68,'));
    check('CSS: blok prefers-reduced-motion mematikan animasi .price-flash',
      css.includes('@media (prefers-reduced-motion: reduce)') && /\.price-flash\s*\{\s*animation:\s*none/.test(css));

    // --- Warga tes + satu penawaran Gandum T1 harga 9 (harga terbaik 9).
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domFlash@test.local', password: 'rahasia123', username: 'warga_flash' });
    check('Daftar warga_flash (API)', r.status === 200 && r.data.ok);
    const me = await (await jar(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    // Bug #93: papan menampilkan Harga Terbaik dalam mata uang daerah
    // (marketBestText di app.js — sama seperti kartu penawaran), bukan
    // mentah USD acuan. Cerminan fmtLocal: USD × 18300 / kurs, maks
    // 2 desimal + kode mata uang; tanpa wilayah → Rupiah polos (fmtRp).
    const fmtId = (n, d = 0) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: d });
    const curF = me.regionCurrency || null;
    const expLocal = (usd) => curF ? fmtId(usd * 18300 / (curF.rate || 1), 2) + ' ' + curF.code
      : 'Rp' + Math.round(usd * 18300).toLocaleString('id-ID');
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const now = Date.now();
    const offer = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', gandumId, 1, 10, 9, now);
    db.close();
    check('Penawaran Gandum T1 harga 9 tersimpan', !!offer?.id, `offer=${offer?.id}`);

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;

    // --- (2) Render pertama: harga polos, tanpa kedip.
    await openMarket(dom);
    check('Papan: baris Gandum Mentah tampil', !!gandumRow(doc));
    check('Render pertama: harga terbaik 9 USD tampil lokal ' + expLocal(9) + ' polos',
      (gandumPrice(doc)?.textContent || '').trim() === expLocal(9), gandumPrice(doc)?.textContent);
    check('Render pertama: TIDAK ada .price-flash', !doc.querySelector('.price-flash'));

    // --- (3) Harga naik 9 → 12: kedip hijau + ▲ 33,3%.
    // v7.0.48: harga PATCH dikirim dalam unit lokal (12 USD = 219.600
    // lokal @ kurs 1). Bug #93: papan menampilkan harga terbaik dalam
    // mata uang daerah (expLocal), bukan mentah USD; rasio delta tidak
    // berubah.
    const rateF = me.regionCurrency?.rate || 1;
    const lpF = (usd) => Math.round(usd * 18300 / rateF);
    const up1 = await api(jar, '/api/market/offers/' + offer.id, { qty: 10, price: lpF(12) }, 'PATCH');
    check('Ubah harga penawaran 9 → 12 (API)', up1.status === 200 && up1.data.ok, `status=${up1.status} ${up1.data.error || ''}`);
    await openMarket(dom);
    const pUp = gandumPrice(doc);
    check('Naik: harga terbaik kini ' + expLocal(12), (pUp?.textContent || '').includes(expLocal(12)), pUp?.textContent);
    check('Naik: sel harga dapat class price-flash price-up',
      pUp?.classList.contains('price-flash') && pUp?.classList.contains('price-up'), pUp?.className);
    check('Naik: panah "▲ 33,3%" tampil',
      (pUp?.textContent || '').includes('▲ 33,3%'), pUp?.textContent);
    check('Naik: panah aria-hidden (screen reader cukup membaca harga)',
      pUp?.querySelector('.price-delta')?.getAttribute('aria-hidden') === 'true');

    // --- (4) Harga turun 12 → 6: kedip merah + ▼ 50%.
    const down1 = await api(jar, '/api/market/offers/' + offer.id, { qty: 10, price: lpF(6) }, 'PATCH');
    check('Ubah harga penawaran 12 → 6 (API)', down1.status === 200 && down1.data.ok, `status=${down1.status} ${down1.data.error || ''}`);
    await openMarket(dom);
    const pDown = gandumPrice(doc);
    check('Turun: harga terbaik kini ' + expLocal(6), (pDown?.textContent || '').includes(expLocal(6)), pDown?.textContent);
    check('Turun: sel harga dapat class price-flash price-down',
      pDown?.classList.contains('price-flash') && pDown?.classList.contains('price-down'), pDown?.className);
    check('Turun: panah "▼ 50%" tampil',
      (pDown?.textContent || '').includes('▼ 50%'), pDown?.textContent);

    // --- (5) Render ulang tanpa perubahan: tidak ada kedip.
    await openMarket(dom);
    const pSame = gandumPrice(doc);
    check('Tanpa perubahan: harga tetap ' + expLocal(6), (pSame?.textContent || '').trim() === expLocal(6), pSame?.textContent);
    check('Tanpa perubahan: TIDAK ada .price-flash', !doc.querySelector('.price-flash'));

    // --- (6) prefers-reduced-motion: harga berubah + panah tetap tampil.
    domReduced = await bootDom(BASE + '/#/dashboard', jar, true);
    const doc2 = domReduced.window.document;
    await openMarket(domReduced);
    check('Reduced-motion: render pertama polos (harga ' + expLocal(6) + ', tanpa kedip)',
      (gandumPrice(doc2)?.textContent || '').trim() === expLocal(6) && !doc2.querySelector('.price-flash'),
      gandumPrice(doc2)?.textContent);
    const up2 = await api(jar, '/api/market/offers/' + offer.id, { qty: 10, price: lpF(9) }, 'PATCH');
    check('Reduced-motion: ubah harga 6 → 9 (API)', up2.status === 200 && up2.data.ok, `status=${up2.status}`);
    await openMarket(domReduced);
    const pRed = gandumPrice(doc2);
    check('Reduced-motion: harga kini ' + expLocal(9) + ' + panah "▲ 50%" tetap tampil',
      (pRed?.textContent || '').includes(expLocal(9)) && (pRed?.textContent || '').includes('▲ 50%'), pRed?.textContent);
    check('Reduced-motion: class arah tetap ada (warna teks pengganti kedip)',
      pRed?.classList.contains('price-flash') && pRed?.classList.contains('price-up'), pRed?.className);
  } finally {
    if (dom) dom.window.close();
    if (domReduced) domReduced.window.close();
    stop();
  }
  console.log(`\n[market-flash-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
