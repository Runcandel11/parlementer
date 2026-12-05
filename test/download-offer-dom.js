// Parlementer — tes DOM penawaran unduh aplikasi (APK) saat login pertama (v7.0.64).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 7.0.64;
//   (2) Pemain BARU (UA browser): setelah tutorial dilewati, modal
//       #download-modal MUNCUL sekali; tombol unduh href-nya persis URL
//       Drive APK + target _blank; flag localStorage
//       parlementer_download_offered_<userId> tercatat; klik "Nanti dulu"
//       menutup modal;
//   (3) Boot kedua akun yang sama (flag sudah tercatat): modal TIDAK
//       muncul lagi;
//   (4) Pemain LAMA (tutorial_done=1) + UA browser: modal TIDAK muncul
//       saat boot, dan TIDAK muncul walau tutorial diputar ulang;
//   (5) Mode tes (UA jsdom): modal TIDAK muncul walau tutorial baru
//       saja dilewati;
//   (6) Tombol permanen "Unduh Aplikasi" ada di drawer (grup BANTUAN),
//       berupa anchor ke URL Drive yang sama (target _blank) + ikon SVG;
//   (7) Statis: kunci i18n download.* + nav.download ada di id+en;
//       panduan mulai-03 menyebut unduh aplikasi + APK (total tetap 250).
// Jalankan: node test/download-offer-dom.js  (atau: npm run test:download-offer)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3499);
const DB_PATH = testDbPath('/tmp/parlementer-download-offer-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.45';
const APK_URL = 'https://drive.google.com/file/d/1701V_InagaA09fZdUft3ft5TBqBLeC4H/view?usp=drivesdk';
const OFFER_KEY_PREFIX = 'parlementer_download_offered_';
const REAL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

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

// Boot DOM. opts.ua = UA palsu (null = UA jsdom asli); opts.lsSeed =
// { key, value } untuk mengisi localStorage sebelum boot.
async function bootDom(url, jarFetchFn, base, opts = {}) {
  const html = await (await fetch(base + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      if (opts.ua) {
        try { Object.defineProperty(window.navigator, 'userAgent', { value: opts.ua, configurable: true }); } catch { /* UA tetap jsdom */ }
      }
      if (opts.lsSeed) {
        try { window.localStorage.setItem(opts.lsSeed.key, opts.lsSeed.value); } catch { /* abaikan */ }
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
const offerVisible = (dom) => dom.window.document.querySelector('#download-modal')?.hidden === false;
const tutVisible = (dom) => dom.window.document.querySelector('#tutorial-modal')?.hidden === false;
function offerFlag(dom) {
  try {
    const ls = dom.window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(OFFER_KEY_PREFIX)) return { key: k, value: ls.getItem(k) };
    }
  } catch { /* abaikan */ }
  return null;
}
function closeDonationPopupIfAny(dom) {
  try { dom.window.document.querySelector('#donasi-modal-close')?.click(); } catch { /* abaikan */ }
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[download-offer-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'download-offer-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    // Tunggu server siap (poll hingga 30 detik).
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[download-offer-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2) PEMAIN BARU, UA browser: tutorial -> lewati -> penawaran muncul ---
    const jarA = makeJar(BASE);
    let r = await api(jarA, '/api/auth/register', { email: 'domDlA@test.local', password: 'rahasia123', username: 'warga_dl_a' });
    check('Daftar warga_dl_a (API)', r.status === 200 && r.data.ok);
    // Pengumuman dibaca dulu supaya modal pengumuman tidak mengganggu.
    r = await api(jarA, '/api/announcements/read', { all: true });
    check('warga_dl_a: tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);
    const meA = await (await jarA('/api/me')).json();
    const userIdA = meA?.user?.id;
    check('warga_dl_a: /api/me mengembalikan user.id', !!userIdA, `id=${userIdA}`);

    const domA = track(await bootDom(BASE + '/#/dashboard', jarA, BASE, { ua: REAL_UA }));
    check('UA palsu terpasang (Chrome, bukan jsdom)', domA.window.navigator.userAgent.includes('Chrome/126'));
    check('Pemain baru: overlay tutorial MUNCUL otomatis', tutVisible(domA));
    check('Pemain baru: modal unduh BELUM muncul selagi tutorial tampil', !offerVisible(domA));
    domA.window.document.querySelector('#tutorial-skip')?.click();
    await sleep(1500);
    check('Setelah tutorial dilewati: tutorial tertutup', !tutVisible(domA));
    check('Setelah tutorial dilewati: modal unduh MUNCUL', offerVisible(domA), `hidden=${domA.window.document.querySelector('#download-modal')?.hidden}`);
    const modalTxt = domA.window.document.querySelector('#download-modal')?.textContent || '';
    check('Modal unduh menyebut APLIKASI', modalTxt.includes('APLIKASI'), modalTxt.slice(0, 100));
    const go = domA.window.document.querySelector('#download-modal-go');
    check('Tombol unduh ada (#download-modal-go)', !!go);
    check('Tombol unduh href-nya PERSIS URL Drive APK', go?.getAttribute('href') === APK_URL, go?.getAttribute('href') || '');
    check('Tombol unduh target=_blank (tab baru)', go?.getAttribute('target') === '_blank', go?.getAttribute('target') || '');
    check('Modal unduh punya tombol "Nanti dulu"', !!domA.window.document.querySelector('#download-modal-later'));
    check('Modal unduh punya tombol tutup ✕', !!domA.window.document.querySelector('#download-modal-close'));
    const flagA = offerFlag(domA);
    check('Flag localStorage tercatat setelah penawaran tampil', !!flagA && flagA.value === '1', flagA ? `${flagA.key}=${flagA.value}` : 'tidak ada');
    check('Flag memakai user.id akun ini', !!flagA && flagA.key === OFFER_KEY_PREFIX + userIdA, flagA?.key || '');
    domA.window.document.querySelector('#download-modal-later')?.click();
    await sleep(400);
    check('Klik "Nanti dulu": modal tertutup', !offerVisible(domA));
    check('Setelah ditutup: flag tetap tercatat', offerFlag(domA)?.value === '1');

    // (6) Tombol permanen di drawer (grup BANTUAN).
    const drawerLink = domA.window.document.querySelector(`#drawer-nav a[href="${APK_URL}"]`);
    check('Drawer berisi anchor "Unduh Aplikasi" ke URL Drive', !!drawerLink, drawerLink?.textContent.trim());
    check('Anchor drawer target=_blank', drawerLink?.getAttribute('target') === '_blank');
    check('Anchor drawer memakai ikon SVG (bukan emoji)', !!drawerLink?.querySelector('.ico svg'));
    check('Anchor drawer berlabel "Unduh Aplikasi"', (drawerLink?.textContent || '').includes('Unduh Aplikasi'));

    // --- (3) Boot kedua akun yang sama (flag sudah tercatat): tidak muncul lagi ---
    const domA2 = track(await bootDom(BASE + '/#/dashboard', jarA, BASE, {
      ua: REAL_UA,
      lsSeed: flagA ? { key: flagA.key, value: '1' } : null,
    }));
    closeDonationPopupIfAny(domA2);
    await sleep(800);
    check('Boot kedua (flag tercatat): tutorial tidak muncul lagi', !tutVisible(domA2));
    check('Boot kedua (flag tercatat): modal unduh TIDAK muncul', !offerVisible(domA2), `hidden=${domA2.window.document.querySelector('#download-modal')?.hidden}`);

    // --- (4) PEMAIN LAMA (tutorial_done=1): tidak ditawari, termasuk saat replay ---
    const jarB = makeJar(BASE);
    r = await api(jarB, '/api/auth/register', { email: 'domDlB@test.local', password: 'rahasia123', username: 'warga_dl_b' });
    check('Daftar warga_dl_b (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/tutorial/done', { via: 'test' });
    check('warga_dl_b: tandai tutorial selesai (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/announcements/read', { all: true });
    check('warga_dl_b: tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);
    const domB = track(await bootDom(BASE + '/#/dashboard', jarB, BASE, { ua: REAL_UA }));
    closeDonationPopupIfAny(domB);
    await sleep(800);
    check('Pemain lama: tutorial tidak muncul saat boot', !tutVisible(domB));
    check('Pemain lama: modal unduh TIDAK muncul saat boot', !offerVisible(domB));
    // Putar ulang tutorial dari Buku Panduan -> lewati -> tetap tidak ditawari.
    domB.window.location.hash = '#/book';
    await sleep(1200);
    domB.window.document.querySelector('[data-replay-tutorial]')?.click();
    await sleep(800);
    check('Pemain lama: tutorial BISA diputar ulang dari Buku Panduan', tutVisible(domB));
    domB.window.document.querySelector('#tutorial-skip')?.click();
    await sleep(1200);
    check('Pemain lama: tutorial tertutup setelah dilewati (replay)', !tutVisible(domB));
    check('Pemain lama: modal unduh TETAP tidak muncul setelah replay tutorial', !offerVisible(domB));

    // --- (5) Mode tes (UA jsdom): tidak muncul walau tutorial baru dilewati ---
    const jarC = makeJar(BASE);
    r = await api(jarC, '/api/auth/register', { email: 'domDlC@test.local', password: 'rahasia123', username: 'warga_dl_c' });
    check('Daftar warga_dl_c (API)', r.status === 200 && r.data.ok);
    r = await api(jarC, '/api/announcements/read', { all: true });
    check('warga_dl_c: tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);
    const domC = track(await bootDom(BASE + '/#/dashboard', jarC, BASE));
    check('Mode tes: UA memang mengandung jsdom', /jsdom/i.test(domC.window.navigator.userAgent));
    check('Mode tes: tutorial muncul untuk pemain baru', tutVisible(domC));
    domC.window.document.querySelector('#tutorial-skip')?.click();
    await sleep(1500);
    check('Mode tes: tutorial tertutup setelah dilewati', !tutVisible(domC));
    check('Mode tes: modal unduh TIDAK muncul walau tutorial baru dilewati', !offerVisible(domC));

    // --- (7) Statis: i18n + panduan ---
    const i18nText = await (await fetch(BASE + '/js/i18n.js')).text();
    for (const k of ['download.title', 'download.sub', 'download.go', 'download.later', 'nav.download']) {
      const n = i18nText.split(`'${k}'`).length - 1;
      check(`i18n: kunci '${k}' ada di id+en (2×)`, n === 2, `ditemukan ${n}×`);
    }
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("panduan: mulai-03 menyebut 'Unduh Aplikasi' + APK", guideText.includes("id: 'mulai-03'") && guideText.includes('Unduh Aplikasi') && guideText.includes('APK'));
    check('panduan: total 259 entri (bertambah 1: ekonomi-28 bank pemain v2)', guideCount === 259, `count=${guideCount}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[download-offer-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
