// Parlementer — tes DOM halaman Donasi (v6.0.30).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 7.0.3;
//   (2) GET /qris-donasi.jpg: 200 + image/jpeg (gambar QRIS asli pemilik,
//       merchant GOLD PARLAMENTUM — file JPEG, jangan diubah isinya);
//   (3) menu "💝 Donasi" ada di drawer (grup BANTUAN, dekat Toko) +
//       mengarah ke route #/donasi;
//   (4) kartu #dash-donasi ada di dashboard + mengarah ke #/donasi;
//   (5) halaman #/donasi menampilkan gambar QRIS (img src
//       /qris-donasi.jpg), teks GOLD PARLAMENTUM + NMID ID1026623127978
//       + kode A01, teks "berapapun" + "tanpa batas minimum", tautan
//       WhatsApp wa.me/6285220743283, dan penegasan donasi TIDAK memberi
//       emas/Premium/item;
//   (6) entri panduan toko-14 tentang donasi ada di guide-data.js.
// Jalankan: node test/donasi-dom.js  (atau: npm run test:donasi)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3493);
const DB_PATH = testDbPath('/tmp/parlementer-donasi-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.96';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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

async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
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
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[donasi-dom] Menyalakan server di port ' + PORT + ' ...');
  let server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'donasi-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.96', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Gambar QRIS disajikan server.
    const qris = await fetch(BASE + '/qris-donasi.jpg');
    check('GET /qris-donasi.jpg: 200', qris.status === 200, `status=${qris.status}`);
    check('GET /qris-donasi.jpg: image/jpeg', (qris.headers.get('content-type') || '').includes('image/jpeg'), qris.headers.get('content-type') || '');
    const qrisBuf = Buffer.from(await qris.arrayBuffer());
    check('File QRIS: data JPEG valid (magic JFIF)', qrisBuf[0] === 0xFF && qrisBuf[1] === 0xD8 && qrisBuf[2] === 0xFF, `magic=${qrisBuf.subarray(0, 3).toString('hex')}`);
    check('File QRIS: ukuran 217.781 byte (sama dengan file asli pemilik)', qrisBuf.length === 217781, `len=${qrisBuf.length}`);

    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domDonasi@test.local', password: 'rahasia123', username: 'warga_donasi' });
    check('Daftar warga_donasi (API)', r.status === 200 && r.data.ok);

    // --- DOM: boot di dashboard ---
    dom = await bootDom(BASE + '/#/dashboard', jar, BASE);
    const { document } = dom.window;

    // (3) Menu drawer.
    const navItem = document.querySelector('#drawer-nav .nav-item[data-route="donasi"]');
    check('Drawer berisi menu "Donasi" (data-route=donasi)', !!navItem, navItem?.textContent.trim());
    check('Menu drawer memakai ikon SVG (bukan emoji)', !!navItem?.querySelector('.ico svg'));

    // (4) Kartu dashboard.
    const card = document.querySelector('#dash-donasi');
    check('Dashboard berisi kartu #dash-donasi', !!card);
    check('Kartu dashboard menyebut "tanpa batas minimum"', (card?.textContent || '').includes('tanpa batas minimum'), (card?.textContent || '').slice(0, 120));
    check('Kartu dashboard punya tombol ke #/donasi', !!document.querySelector('#dash-donasi [data-goto="#/donasi"]'));

    // (5) Halaman #/donasi.
    dom.window.location.hash = '#/donasi';
    await sleep(1500);
    check('Route #/donasi: hash jadi #/donasi', dom.window.location.hash === '#/donasi', `hash=${dom.window.location.hash}`);
    const img = document.querySelector('#page img[src="/qris-donasi.jpg"]');
    check('Halaman #/donasi menampilkan gambar QRIS (/qris-donasi.jpg)', !!img);
    check('Gambar QRIS dibatasi lebar maks 360px (CSS, tetap bisa di-scan)', (img?.getAttribute('style') || '').includes('max-width:360px'), img?.getAttribute('style') || '');
    const txt = pageText(dom);
    check('Halaman #/donasi menyebut GOLD PARLAMENTUM', txt.includes('GOLD PARLAMENTUM'), txt.slice(0, 200));
    check('Halaman #/donasi menyebut NMID ID1026623127978', txt.includes('ID1026623127978'), txt.slice(0, 300));
    check('Halaman #/donasi menyebut kode A01', txt.includes('A01'), txt.slice(0, 300));
    check('Halaman #/donasi menyebut "berapapun"', txt.toLowerCase().includes('berapapun'), txt.slice(0, 300));
    check('Halaman #/donasi menyebut "tanpa batas minimum"', txt.toLowerCase().includes('tanpa batas minimum'), txt.slice(0, 300));
    check('Halaman #/donasi menyebut e-wallet/bank (GoPay, BCA, Mandiri, BNI, BRI)', ['GoPay', 'BCA', 'Mandiri', 'BNI', 'BRI'].every((w) => txt.includes(w)), txt.slice(0, 500));
    const waBtn = document.querySelector('#btn-donasi-wa');
    check('Tombol kirim bukti WhatsApp ada', !!waBtn);
    check('Tombol WhatsApp mengarah ke wa.me/6285220743283', (waBtn?.getAttribute('href') || '').includes('wa.me/6285220743283'), waBtn?.getAttribute('href') || '');
    check('Halaman #/donasi menegaskan donasi TIDAK memberi emas/Premium/item', txt.includes('TIDAK memberi emas'), txt.slice(0, 600));

    // (3b) Klik menu drawer "Donasi" → pindah ke #/donasi.
    dom.window.location.hash = '#/dashboard';
    await sleep(1200);
    document.querySelector('#drawer-nav .nav-item[data-route="donasi"]')?.click();
    await sleep(1200);
    check('Klik menu drawer: hash jadi #/donasi', dom.window.location.hash === '#/donasi', `hash=${dom.window.location.hash}`);
    check('Klik menu drawer: halaman donasi termuat', pageText(dom).includes('GOLD PARLAMENTUM'));

    // (6) Entri panduan toko-14 ada di data mentah.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check('guide-data.js: entri toko-14 ada', gText.includes("id: 'toko-14'"), 'toko-14');
    check('guide-data.js: toko-14 menyebut donasi + QRIS + tanpa batas minimum',
      gText.includes("id: 'toko-14'") && gText.includes('tanpa batas minimum') && gText.includes('ID1026623127978'),
      'isi toko-14');
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[donasi-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
