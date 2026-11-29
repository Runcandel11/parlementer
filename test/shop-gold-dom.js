// Parlementer — tes DOM emas terpisah di Toko (v6.0.42 tentatif, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 6.0.42;
//   (2) GET /api/shop mengembalikan `gold`: 5 tingkat (100/500/1.000/5.000/
//       10.000 emas) dengan tarif flat Rp10/emas (price = gold × 10);
//   (3) #/shop menampilkan seksi "BELI EMAS — TANPA PREMIUM" dengan 5 kartu
//       (jumlah emas + harga Rp) + tombol "BELI EMAS" per tingkat;
//   (4) Semua link WhatsApp di #/shop berjumlah 12 (3 paket + 4 premium +
//       5 emas) dan teks tiap link emas memuat jumlah + harga + nama + ID pemain;
//   (5) Panduan toko-17 "Emas dijual terpisah di Toko" ada (total 224 entri).
// Alur beli SAMA dengan paket lain (WhatsApp manual, grant admin) — tidak ada
// plumbing pembayaran baru; suite ini tidak mengubah saldo/harga pemain.
// Tarif Rp10/emas = tarif implisit Paket Pemula — MENUNGGU KONFIRMASI BOS
// sebelum merge (lihat SHOP_GOLD_RATE di src/game.js).
// Jalankan: node test/shop-gold-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3515;
const DB_PATH = '/tmp/parlementer-shop-gold-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.42';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar(base) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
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
    beforeParse(window) { window.fetch = jarFetchFn; },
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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[shop-gold-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'shop-gold-test-secret' },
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
    if (!up) { console.log('[shop-gold-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.42', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar(BASE);
    const reg = await api(jar, '/api/auth/register', { email: 'domGold@test.local', password: 'rahasia123', username: 'warga_gold' });
    check('Daftar warga_gold (API)', reg.status === 200 && reg.data.ok, `status=${reg.status}`);
    const me = await (await jar('/api/me')).json();
    const publicId = me?.user?.publicId || '';
    check('warga_gold punya publicId', !!publicId, `publicId=${publicId}`);

    // (2) GET /api/shop: emas terpisah ada + tarif flat Rp10/emas.
    const shop = await api(jar, '/api/shop');
    check('GET /api/shop 200', shop.status === 200, `status=${shop.status}`);
    const gold = shop.data.gold;
    check('Toko: `gold` 5 tingkat', Array.isArray(gold) && gold.length === 5, JSON.stringify(gold));
    const tiersOk = Array.isArray(gold) &&
      gold.map((g) => g.gold).join(',') === '100,500,1000,5000,10000';
    check('Toko: tingkat emas 100/500/1.000/5.000/10.000', tiersOk, (gold || []).map((g) => g.gold).join(','));
    const rateOk = Array.isArray(gold) && gold.every((g) => g.price === g.gold * 10);
    check('Toko: tarif flat Rp10/emas (price = gold × 10)', rateOk, JSON.stringify(gold));
    check('Toko: 1.000 emas Rp10.000 dan 10.000 emas Rp100.000',
      gold?.find((g) => g.gold === 1000)?.price === 10000 && gold?.find((g) => g.gold === 10000)?.price === 100000);
    check('Toko: paket + premium lama tidak berubah (3 paket, 4 premium)',
      (shop.data.packages || []).length === 3 && (shop.data.premium || []).length === 4);

    // (3) #/shop menampilkan seksi emas + 5 kartu.
    dom = await bootDom(BASE + '/#/shop', jar);
    const doc = dom.window.document;
    const goldHead = await waitFor(() => [...doc.querySelectorAll('h3')].find((h) => h.textContent.includes('BELI EMAS')));
    check('Seksi "BELI EMAS — TANPA PREMIUM" tampil di #/shop', !!goldHead, goldHead?.textContent || '');
    check('Seksi emas menyebut tarif Rp10/emas',
      (goldHead?.parentElement?.textContent || '').includes('Rp10/emas'));
    const goldCards = [...doc.querySelectorAll('h4')].filter((h) => /EMAS$/.test(h.textContent.trim()) && h.textContent.includes('🪙'));
    check('5 kartu emas tampil (100–10.000 EMAS)', goldCards.length === 5, goldCards.map((h) => h.textContent.trim()).join(' | '));
    const pageText = doc.querySelector('#page')?.textContent || '';
    check('Harga kartu emas tampil (Rp1.000 … Rp100.000)',
      pageText.includes('Rp1.000') && pageText.includes('Rp5.000') && pageText.includes('Rp10.000') &&
      pageText.includes('Rp50.000') && pageText.includes('Rp100.000'));

    // (4) Link WhatsApp: 12 total; tiap link emas memuat jumlah + harga + nama + ID.
    const waLinks = [...doc.querySelectorAll('a[href*="wa.me"]')];
    check('12 link WhatsApp di #/shop (3 paket + 4 premium + 5 emas)', waLinks.length === 12, `${waLinks.length} link`);
    const goldLinks = waLinks.filter((a) => (a.textContent || '').includes('BELI EMAS'));
    check('5 tombol "BELI EMAS" (satu per tingkat)', goldLinks.length === 5, `${goldLinks.length} tombol`);
    const goldWaOk = goldLinks.length === 5 && goldLinks.every((a) => {
      const text = decodeURIComponent(a.href.split('text=')[1] || '');
      return text.includes(`Nama warga: warga_gold (ID: ${publicId})`) && text.startsWith('Halo, saya mau top-up Parlementer: Emas ');
    });
    check('Semua link emas: teks top-up + nama + ID pemain', goldWaOk, goldLinks[0]?.href || '');
    const gold1000 = goldLinks.find((a) => {
      const text = decodeURIComponent(a.href.split('text=')[1] || '');
      return text.includes('Emas 1.000 Rp10.000');
    });
    check('Link emas 1.000 memuat "Emas 1.000 Rp10.000"', !!gold1000, gold1000?.href || '');

    // (5) Panduan toko-17 ada; total 224 entri.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check("guide-data.js: entri toko-17 'Emas dijual terpisah di Toko' ada",
      gText.includes("id: 'toko-17'") && gText.includes('Rp10/emas'), 'toko-17');
    const guideCount = (gText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check('guide-data.js: total 224 entri', guideCount === 224, `count=${guideCount}`);

    // Statis: konstanta SHOP_GOLD_RATE = 10 di src/game.js (satu sumber kebenaran).
    const gameJs = fs.readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
    check('src/game.js: SHOP_GOLD_RATE = 10 (Rp/emas)', /SHOP_GOLD_RATE = 10/.test(gameJs));
    check('src/game.js: SHOP_GOLD 5 tingkat', (gameJs.match(/id: 'emas-/g) || []).length === 5);
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[shop-gold-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
