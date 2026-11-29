// Parlementer — tes DOM penghapusan iklan (29 Nov 2026, perintah pemilik).
// Iklan video (AdinPlay), banner AdSense, dan banner Monetag In-Page Push
// SEMUA dihapus dari game: banner Monetag bocor ke semua halaman (tag
// sekali dimuat tidak bisa di-unload dari memori browser), jadi iklan
// muncul di mana-mana, bukan hanya saat pemain ingin mengambil hadiah.
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world versi 6.0.25 (tanpa bump — perbaikan statis);
//   (2) CSP TIDAK lagi memuat host iklan apa pun di script-src/connect-src;
//   (3) keempat endpoint hadiah tontonan menolak 410:
//       POST /api/ads/start, /api/ads/reward, /api/ads/banner/start,
//       /api/ads/banner/reward (dengan token apa pun, maupun tanpa token);
//   (4) POST /api/ads/premium-claim untuk pemain non-adsFree tetap 403
//       (klaim hadiah Premium tanpa menonton TETAP ada — hanya untuk
//       pemain bebas iklan; alurnya diuji test/premium-claim-dom.js);
//   (5) di disk: public/js/app.js TIDAK mengandung host/zona/fungsi iklan
//       apa pun; public/index.html TIDAK mengandung meta Monetag maupun
//       skrip adsbygoogle (gtag Google Ads TETAP ada — itu conversion
//       tracking kampanye berbayar, bukan iklan dalam game);
//       public/sw_2_gy1q.js (file service worker Monetag) TIDAK ada;
//   (6) DOM (jsdom): menu drawer "🎬 Iklan" (data-route=ads) mengarah ke
//       #/ads; kartu dashboard #dash-ads menyebut "Iklan sudah dihapus";
//       halaman #/ads menampilkan "IKLAN DIHAPUS" + TIDAK ada tombol
//       tonton/klaim banner, TIDAK ada slot banner, TIDAK ada skrip
//       iklan yang dimuat; klik menu drawer → hash #/ads.
// Jalankan: node test/ads-dom.js  (atau: npm run test:ads)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3471;
const DB_PATH = '/tmp/parlementer-ads-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.25';
const AD_HOSTS = ['nap5k.com', 'quge5.com', 'al5sm.com', '5gvci.com', 'jhnwr.com', 'my.rtmark.net', 'api.adinplay.com'];
const AD_ZONES = ['12375708', '12375573', '12375605', '317348'];
const AD_SYMBOLS = ['maybeLoadMonetag', 'unloadMonetagInPage', 'loadAdinPlay', 'watchRewardedAd',
  'viewBannerAd', 'viewMonetagBannerAd', 'stopMonetagBannerWatch', 'MONETAG_MARKER',
  'monetagLoaded', 'monetagInPageScript', 'AIP_REWARDEDGRANTED', 'adsbygoogle', 'adsenseClientId'];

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

  console.log('[ads-dom] Menyalakan server di port ' + PORT + ' (iklan dihapus) ...');
  let server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ads-dom-test-secret', ADINPLAY_PROPERTY_ID: '', ADSENSE_BANNER_SLOT: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    // (1) Versi dulu (tanpa login) — tanpa bump.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.25 (tanpa bump)', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) CSP: TIDAK ada host iklan di script-src/connect-src.
    const csp = (await fetch(BASE + '/')).headers.get('content-security-policy') || '';
    const scriptSrc = (csp.split('script-src')[1] || '').split(';')[0];
    const connectSrc = (csp.split('connect-src')[1] || '').split(';')[0];
    for (const h of AD_HOSTS) {
      check(`CSP script-src TIDAK memuat ${h}`, !scriptSrc.includes(h));
      check(`CSP connect-src TIDAK memuat ${h}`, !connectSrc.includes(h));
    }

    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domAds@test.local', password: 'rahasia123', username: 'warga_ads' });
    check('Daftar warga_ads (API)', r.status === 200 && r.data.ok);

    // (3) Keempat endpoint hadiah tontonan menolak 410.
    for (const [path, body, label] of [
      ['/api/ads/start', {}, 'video start'],
      ['/api/ads/reward', { token: 'token-apa-saja' }, 'video reward'],
      ['/api/ads/reward', {}, 'video reward tanpa token'],
      ['/api/ads/banner/start', {}, 'banner start'],
      ['/api/ads/banner/reward', { token: 'token-apa-saja' }, 'banner reward'],
      ['/api/ads/banner/reward', {}, 'banner reward tanpa token'],
    ]) {
      const res = await api(jar, path, body);
      check(`POST ${path} (${label}) ditolak 410 (iklan dihapus)`, res.status === 410, `status=${res.status} ${res.data.error || ''}`);
    }

    // (4) Klaim Premium untuk non-adsFree tetap 403 (fitur tetap ada).
    const pc = await api(jar, '/api/ads/premium-claim', { kind: 'video' });
    check('POST /api/ads/premium-claim (non-adsFree) tetap 403', pc.status === 403, `status=${pc.status}`);

    // (5) Ketidakhadiran di disk.
    const appJsOnDisk = fs.readFileSync(`${ROOT}public/js/app.js`, 'utf8');
    for (const h of [...AD_HOSTS, ...AD_ZONES]) {
      check(`public/js/app.js di disk TIDAK mengandung ${h}`, !appJsOnDisk.includes(h));
    }
    for (const sym of AD_SYMBOLS) {
      check(`public/js/app.js di disk TIDAK mengandung ${sym}`, !appJsOnDisk.includes(sym));
    }
    const indexOnDisk = fs.readFileSync(`${ROOT}public/index.html`, 'utf8');
    check('public/index.html di disk TIDAK mengandung meta Monetag', !indexOnDisk.includes('name="monetag"'));
    check('public/index.html di disk TIDAK mengandung adsbygoogle', !indexOnDisk.includes('adsbygoogle'));
    for (const h of AD_HOSTS) {
      check(`public/index.html di disk TIDAK mengandung ${h}`, !indexOnDisk.includes(h));
    }
    check('public/index.html di disk TETAP memuat gtag Google Ads (AW-18546219743)',
      indexOnDisk.includes('AW-18546219743'));
    check('public/index.html di disk TETAP memuat og:image', indexOnDisk.includes('og:image'));
    check('public/sw_2_gy1q.js (SW Monetag) TIDAK ada di repo',
      !fs.existsSync(`${ROOT}public/sw_2_gy1q.js`));

    // (6) DOM: boot di dashboard.
    dom = await bootDom(BASE + '/#/dashboard', jar, BASE);
    const { document } = dom.window;

    const navItem = document.querySelector('#drawer-nav .nav-item[data-route="ads"]');
    check('Drawer berisi menu "Iklan" (data-route=ads)', !!navItem && (navItem?.textContent || '').includes('Iklan'), navItem?.textContent.trim());
    check('Menu drawer memakai ikon 🎬', (navItem?.textContent || '').includes('🎬'));
    check('Menu drawer TIDAK lagi bernama "Nonton Iklan"', !(navItem?.textContent || '').includes('Nonton Iklan'));

    const card = document.querySelector('#dash-ads');
    check('Dashboard berisi kartu #dash-ads', !!card);
    check('Kartu dashboard menyebut "Iklan sudah dihapus"', (card?.textContent || '').includes('Iklan sudah dihapus'), (card?.textContent || '').slice(0, 120));
    check('Kartu dashboard TIDAK punya tombol tonton iklan', !document.querySelector('#btn-watch-ad'));

    check('Tidak ada <script> iklan yang dimuat di dashboard',
      !document.querySelector('script[src*="adinplay"], script[src*="nap5k.com"], script[src*="quge5.com"]'));

    // Halaman #/ads: pemberitahuan penghapusan, tanpa tombol/slot iklan.
    dom.window.location.hash = '#/ads';
    await sleep(1500);
    check('Route #/ads: hash jadi #/ads', dom.window.location.hash === '#/ads', `hash=${dom.window.location.hash}`);
    check('Halaman #/ads menampilkan "IKLAN DIHAPUS"', pageText(dom).includes('IKLAN DIHAPUS'), pageText(dom).slice(0, 200));
    check('Halaman #/ads menyebut "Iklan sudah dihapus"', pageText(dom).includes('Iklan sudah dihapus'), pageText(dom).slice(0, 200));
    check('Halaman #/ads TIDAK punya tombol tonton iklan', !document.querySelector('#btn-watch-ad'));
    check('Halaman #/ads TIDAK punya tombol klaim banner', !document.querySelector('#btn-claim-banner'));
    check('Halaman #/ads TIDAK punya slot banner', !document.querySelector('#ad-banner-slot'));
    check('Halaman #/ads TIDAK punya <ins> AdSense', !document.querySelector('ins.adsbygoogle'));
    check('Halaman #/ads TIDAK memuat skrip iklan',
      !document.querySelector('script[src*="adinplay"], script[src*="nap5k.com"], script[src*="quge5.com"]'));

    // Klik menu drawer "Iklan" → pindah ke #/ads.
    dom.window.location.hash = '#/dashboard';
    await sleep(1200);
    document.querySelector('#drawer-nav .nav-item[data-route="ads"]')?.click();
    await sleep(1200);
    check('Klik menu drawer: hash jadi #/ads', dom.window.location.hash === '#/ads', `hash=${dom.window.location.hash}`);
    check('Klik menu drawer: halaman penghapusan iklan termuat', pageText(dom).includes('IKLAN DIHAPUS'));
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[ads-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
