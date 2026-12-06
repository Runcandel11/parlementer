// Parlementer — tes DOM VALAS: harga terbaik abaikan "sisa debu" (v8.0.65).
// Membuktikan di API + UI (bukan cuma salah satu):
//   (1) Tanpa penawaran: bestSell/bestBuy null, hitungan 0, Sensus fallback
//       Rp183.000, pajak kendaraan kurs acuan 10 USD/emas.
//   (2) Penawaran yang sisanya di bawah 1 emas ("debu", mis. 0,05 emas di
//       harga ekstrem 1 USD jual / 100 USD beli) TIDAK menentukan harga
//       terbaik maupun kurs tengah — bestSell/bestBuy tetap null, Sensus
//       tetap fallback, pajak tetap acuan; TAPI buku pesanan (daftar
//       penawaran) tetap menampilkan penawaran debu itu apa adanya.
//   (3) Dengan penawaran cair (sisa >= 1 emas) jual 20 + beli 20 USD:
//       bestSell/bestBuy 20, spread 0, hitungan 1/1, Sensus Rp366.000
//       (kurs VALAS), pajak mengikuti kurs tengah 20.
//   (4) Debu yang harganya "menang" (jual 1 USD sisa 0,01; beli 999 USD
//       sisa 0,5) TIDAK menggeser bestSell/bestBuy/hitungan/Sensus.
//   (5) Batas: penawaran dengan sisa TEPAT 1 emas MASIH dihitung
//       (jual 15 USD sisa 1 -> bestSell 15, kurs tengah (15+20)/2 = 17,5,
//       Sensus Rp320.250).
//   (6) UI #/fx: "Jual Terbaik" menampilkan harga cair (366.000 dalam
//       mata uang daerah pemain, bukan 18.300 dari debu), sub "1 penawaran
//       menjual emas", dan daftar penawaran tetap menunjukkan debu
//       ("sisa 0,05 emas").
// Jalankan: node test/fx-best-dust-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3542);
const DB_PATH = testDbPath('/tmp/parlementer-fx-best-dust-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.75';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[fx-best-dust-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'fx-best-dust-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[fx-best-dust-dom] server tidak menyala'); failed++; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.75', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftarkan 2 pemain: penjual + pembeli ---
    const jarJual = makeJar();
    const jarBeli = makeJar();
    let r = await api(jarJual, '/api/auth/register', { email: 'penjual@fxdust.local', password: 'rahasia123', username: 'penjual_dust' });
    check('Daftar penjual_dust (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarBeli, '/api/auth/register', { email: 'pembeli@fxdust.local', password: 'rahasia123', username: 'pembeli_dust' });
    check('Daftar pembeli_dust (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meOf = async (jar) => (await api(jar, '/api/me', undefined, 'GET')).data;
    const meJual = await meOf(jarJual);
    const meBeli = await meOf(jarBeli);

    const fxOf = async () => (await api(jarJual, '/api/fx', undefined, 'GET')).data;
    const censusOf = async () => (await api(jarJual, '/api/census', undefined, 'GET')).data;
    const lawOf = async () => (await api(jarJual, '/api/law/status', undefined, 'GET')).data;
    const seedFx = (citizenId, direction, price, qty, filled) => {
      const db = new DatabaseSync(DB_PATH);
      const now = Date.now();
      db.prepare('INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, qty_filled, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(citizenId, direction, price, qty, filled, now + 3600000, now);
      db.close();
    };

    // --- (1) Tanpa penawaran: semua fallback ---
    let fx = await fxOf();
    check('FX kosong: bestSell/bestBuy null, hitungan 0/0',
      fx.bestSell == null && fx.bestBuy == null && fx.sellCount === 0 && fx.buyCount === 0,
      `bestSell=${fx.bestSell} bestBuy=${fx.bestBuy} sell=${fx.sellCount} buy=${fx.buyCount}`);
    let census = await censusOf();
    check('Sensus kosong: goldPriceRp 183000 (fallback)',
      census.goldPriceRp === 183000 && census.goldPriceSource === 'fallback',
      `goldPriceRp=${census.goldPriceRp} source=${census.goldPriceSource}`);
    let law = await lawOf();
    check('Pajak kosong: kurs acuan 10 USD/emas (fallback)',
      law.goldFxRate === 10 && law.goldFxRateFallback === true,
      `rate=${law.goldFxRate} fallback=${law.goldFxRateFallback}`);

    // --- (2) Debu saja: jual 1 USD sisa 0,05; beli 100 USD sisa 0,01 ---
    seedFx(meJual.citizen.id, 'sell', 1, 10, 9.95);
    seedFx(meBeli.citizen.id, 'buy', 100, 10, 9.99);
    fx = await fxOf();
    check('FX debu saja: bestSell/bestBuy tetap null, hitungan tetap 0/0',
      fx.bestSell == null && fx.bestBuy == null && fx.sellCount === 0 && fx.buyCount === 0,
      `bestSell=${fx.bestSell} bestBuy=${fx.bestBuy} sell=${fx.sellCount} buy=${fx.buyCount}`);
    check('FX debu saja: buku pesanan TETAP menampilkan debu (jual + beli)',
      (fx.sells || []).length === 1 && (fx.buys || []).length === 1,
      `sells=${(fx.sells || []).length} buys=${(fx.buys || []).length}`);
    census = await censusOf();
    check('Sensus debu saja: goldPriceRp tetap 183000 (fallback)',
      census.goldPriceRp === 183000 && census.goldPriceSource === 'fallback',
      `goldPriceRp=${census.goldPriceRp} source=${census.goldPriceSource}`);
    law = await lawOf();
    check('Pajak debu saja: kurs tetap acuan 10 (fallback)',
      law.goldFxRate === 10 && law.goldFxRateFallback === true,
      `rate=${law.goldFxRate} fallback=${law.goldFxRateFallback}`);

    // --- (3) Penawaran cair: jual 20 + beli 20 USD, sisa penuh ---
    seedFx(meJual.citizen.id, 'sell', 20, 5, 0);
    seedFx(meBeli.citizen.id, 'buy', 20, 5, 0);
    fx = await fxOf();
    check('FX cair: bestSell 20, bestBuy 20, spread 0, hitungan 1/1',
      fx.bestSell === 20 && fx.bestBuy === 20 && fx.spread === 0 && fx.sellCount === 1 && fx.buyCount === 1,
      `bestSell=${fx.bestSell} bestBuy=${fx.bestBuy} spread=${fx.spread} sell=${fx.sellCount} buy=${fx.buyCount}`);
    census = await censusOf();
    check('Sensus cair: goldPriceRp 366000 (mid 20 USD x 18300), source valas',
      census.goldPriceRp === 366000 && census.goldPriceSource === 'valas',
      `goldPriceRp=${census.goldPriceRp} source=${census.goldPriceSource}`);
    law = await lawOf();
    check('Pajak cair: kurs tengah 20 USD/emas (bukan fallback)',
      law.goldFxRate === 20 && law.goldFxRateFallback === false,
      `rate=${law.goldFxRate} fallback=${law.goldFxRateFallback}`);

    // --- (4) Debu "menang": jual 1 USD sisa 0,01; beli 999 USD sisa 0,5 ---
    seedFx(meJual.citizen.id, 'sell', 1, 1, 0.99);
    seedFx(meBeli.citizen.id, 'buy', 999, 1, 0.5);
    fx = await fxOf();
    check('FX debu menang: bestSell tetap 20, bestBuy tetap 20, hitungan tetap 1/1',
      fx.bestSell === 20 && fx.bestBuy === 20 && fx.sellCount === 1 && fx.buyCount === 1,
      `bestSell=${fx.bestSell} bestBuy=${fx.bestBuy} sell=${fx.sellCount} buy=${fx.buyCount}`);
    census = await censusOf();
    check('Sensus debu menang: goldPriceRp tetap 366000 (valas)',
      census.goldPriceRp === 366000 && census.goldPriceSource === 'valas',
      `goldPriceRp=${census.goldPriceRp} source=${census.goldPriceSource}`);

    // --- (6) UI #/fx: harga terbaik = harga cair, debu tetap di daftar ---
    dom = await bootDom(BASE + '/#/fx', jarJual);
    await goto(dom, '#/fx');
    const fxText = dom.window.document.querySelector('#page')?.textContent || '';
    const statNums = [...dom.window.document.querySelectorAll('.stat-cell .stat-num')].map((el) => el.textContent.trim());
    check('#/fx: Jual Terbaik menampilkan 366.000 (harga cair 20 USD, bukan 18.300 debu)',
      statNums[0].includes('366.000') && !statNums[0].includes('18.300'), `stat=${JSON.stringify(statNums)}`);
    check('#/fx: sub "1 penawaran menjual emas" (debu tidak dihitung)',
      fxText.includes('1 penawaran menjual emas') && fxText.includes('1 penawaran membeli emas'));
    check('#/fx: daftar penawaran tetap menunjukkan debu ("sisa 0,05 emas")',
      fxText.includes('0,05 emas'));
    dom.window.close(); dom = null;

    // --- (5) Batas: sisa TEPAT 1 emas masih dihitung ---
    seedFx(meJual.citizen.id, 'sell', 15, 2, 1);
    fx = await fxOf();
    check('FX batas: jual 15 USD sisa 1 emas -> bestSell 15, hitungan jual 2',
      fx.bestSell === 15 && fx.sellCount === 2,
      `bestSell=${fx.bestSell} sell=${fx.sellCount}`);
    census = await censusOf();
    check('Sensus batas: kurs tengah (15+20)/2 = 17,5 -> goldPriceRp 320250',
      census.goldPriceRp === 320250 && census.goldPriceSource === 'valas',
      `goldPriceRp=${census.goldPriceRp} source=${census.goldPriceSource}`);
    law = await lawOf();
    check('Pajak batas: kurs tengah 17,5 USD/emas (bukan fallback)',
      law.goldFxRate === 17.5 && law.goldFxRateFallback === false,
      `rate=${law.goldFxRate} fallback=${law.goldFxRateFallback}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[fx-best-dust-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[fx-best-dust-dom] ERROR:', e); process.exit(1); });
