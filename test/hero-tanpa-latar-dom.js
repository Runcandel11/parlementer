// Parlementer — tes DOM hero tanpa latar + banner UU tidak terbelah (bug #100,
// 4 Des 2026; laporan bos dari screenshot HP: hero DASHBOARD masih
// menampilkan foto latar terang (kabel langit pucat) dari JS lama yang
// ter-cache — teks putih tidak terbaca — sementara hero EKONOMI sudah
// panel gelap solid; banner "3 UNDANG-UNDANG SEDANG DIBAHAS · sisa 106j 29
// mnt" terbelah dengan "mnt" yatim di baris sendiri).
// Membuktikan (di jsdom + server sungguhan):
//   (1) CACHE-BUSTING: index.html memuat semua aset lokal dengan
//       ?v=<VERSION> yang sama dengan versi /api/world, supaya browser
//       pemain tidak berhari-hari memakai JS/CSS lama (server menyajikan
//       aset dengan stale-while-revalidate 1 hari);
//   (2) HERO TANPA LATAR: style.min.css memuat aturan .page-hero dengan
//       background-image: none !important — dan di DOM, walau hero
//       DIPASANGI inline background-image (simulasi JS lama ter-cache),
//       computed background-image tetap 'none', di #/dash maupun #/market;
//   (3) BANNER UU: saat ada UU yang sedang divoting, #law-banner
//       menampilkan bagian waktu "sisa ..." di dalam satu span.nowrap,
//       sehingga "106j 29 mnt" tidak pernah terbelah di tengah.
// Jalankan: scripts/test-lane.sh node test/hero-tanpa-latar-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3483);
const DB_PATH = testDbPath('/tmp/parlementer-hero-tanpa-latar-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.78';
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
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[hero-tanpa-latar-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'hero-tanpa-latar-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'hero-tanpa-latar-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'hero_a@test.local', password: 'rahasia123', username: 'warga_hero_a' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    r = await api(jar, '/api/world');
    check('API /api/world: versi 8.0.78', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) Cache-busting: semua aset lokal ber-?v= versi yang sama ---
    // 31 aset (dulu 30 — tambah election-seats.min.js, v8.0.78 Proyeksi kursi pemilu parlemen)..
    const indexHtml = await (await fetch(BASE + '/')).text();
    const versioned = (indexHtml.match(/\\?v=8.0.78/g) || []).length;
    check('index.html: 31 aset lokal ber-?v=8.0.78', versioned === 31, `ditemukan ${versioned}`);
    check('index.html: app.min.js ber-?v=8.0.78', indexHtml.includes('/js/app.min.js?v=8.0.78'));
    check('index.html: photo-gate.min.js ber-?v=8.0.78', indexHtml.includes('/js/photo-gate.min.js?v=8.0.78'));
    check('index.html: jobs-sort.min.js ber-?v=8.0.78', indexHtml.includes('/js/jobs-sort.min.js?v=8.0.78'));
    check('index.html: style.min.css ber-?v=8.0.78', indexHtml.includes('/css/style.min.css?v=8.0.78'));
    check('index.html: i18n.min.js ber-?v=8.0.78', indexHtml.includes('/js/i18n.min.js?v=8.0.78'));
    check('index.html: captcha.min.js ber-?v=8.0.78', indexHtml.includes('/js/captcha.min.js?v=8.0.78'));
    check('index.html: password-meter.min.js ber-?v=8.0.78', indexHtml.includes('/js/password-meter.min.js?v=8.0.78'));
    check('index.html: energy-regen.min.js ber-?v=8.0.78', indexHtml.includes('/js/energy-regen.min.js?v=8.0.78'));
    check('index.html: war-preview.min.js ber-?v=8.0.78', indexHtml.includes('/js/war-preview.min.js?v=8.0.78'));

    // --- (2) Aturan .page-hero di CSS ter-minify ---
    const css = await (await fetch(BASE + '/css/style.min.css')).text();
    const flat = css.replace(/\s+/g, '');
    const heroRules = flat.split('.page-hero{').slice(1).map((s) => s.slice(0, s.indexOf('}')));
    check('style.min.css: ada aturan .page-hero', heroRules.length >= 1, `${heroRules.length} aturan`);
    check('style.min.css: .page-hero background-image none !important',
      heroRules.some((rule) => rule.includes('background-image:none!important')),
      heroRules.length ? heroRules[heroRules.length - 1].slice(0, 120) : 'tidak ada aturan');

    // --- (3) Hero di #/dash: inline latar (JS lama) tetap kalah ---
    dom = await bootDom(BASE + '/#/dash', jar);
    let { window } = dom;
    let hero = window.document.querySelector('.page-hero');
    check('#/dash: hero tampil', !!hero);
    if (hero) {
      check('#/dash: hero segar tanpa inline background-image', !hero.style.backgroundImage, hero.style.backgroundImage || '(kosong)');
      // Simulasi JS lama yang ter-cache: pasang inline background-image.
      hero.style.backgroundImage = "url('/img/backgrounds/city-800.jpg')";
      const computed = window.getComputedStyle(hero).backgroundImage;
      check('#/dash: computed background-image tetap none meski ada inline latar (bug #100)',
        computed === 'none', `computed=${computed}`);
    }
    // Banner UU: 1 UU divoting, berakhir 106j 29 mnt lagi.
    // ME dideklarasi `let` di app.js (bukan properti window) — suntik lewat
    // window.eval supaya menyentuh binding leksikal global yang sama.
    // +30 dtk penyangga: fmtRemaining membulatkan ke bawah ke menit penuh,
    // jadi tanpa penyangga 29 mnt bisa tampil 28 mnt.
    window.eval('ME.votingLaws = [{ ends_at: Date.now() + (106 * 60 + 29) * 60000 + 30000 }]');
    window.renderHUD();
    const banner = window.document.querySelector('#law-banner');
    check('#law-banner: tampil saat ada UU divoting', !!banner && !banner.hidden);
    const nowrap = banner ? banner.querySelector('span.nowrap') : null;
    check('#law-banner: bagian waktu dibungkus span.nowrap', !!nowrap, nowrap ? `"${nowrap.textContent}"` : banner?.innerHTML.slice(0, 120) || '(tidak ada banner)');
    if (nowrap) {
      check('#law-banner: "106j 29 mnt" utuh dalam satu span', nowrap.textContent.includes('106j') && nowrap.textContent.includes('29') && nowrap.textContent.includes('mnt'), `"${nowrap.textContent}"`);
      check('#law-banner: span.nowrap diawali "sisa"', nowrap.textContent.trim().startsWith('sisa'), `"${nowrap.textContent}"`);
    }
    dom.window.close();

    // --- (4) Hero di #/market (ekonomi): sama, tanpa latar ---
    dom = await bootDom(BASE + '/#/market', jar);
    ({ window } = dom);
    hero = window.document.querySelector('.page-hero');
    check('#/market: hero tampil', !!hero);
    if (hero) {
      check('#/market: hero segar tanpa inline background-image', !hero.style.backgroundImage, hero.style.backgroundImage || '(kosong)');
      hero.style.backgroundImage = "url('/img/backgrounds/market-800.jpg')";
      const computed = window.getComputedStyle(hero).backgroundImage;
      check('#/market: computed background-image tetap none meski ada inline latar',
        computed === 'none', `computed=${computed}`);
    }
    dom.window.close();
    dom = null;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`[hero-tanpa-latar-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}
main();
