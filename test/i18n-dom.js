// Parlementer — tes DOM i18n fase 1 (v6.0.38, jsdom + server sungguhan).
// Membuktikan:
//   (a) ganti ke EN mengubah label landing/menu/dashboard/auth ke Inggris;
//   (b) kembali ke ID memulihkan Bahasa Indonesia;
//   (c) default = ID; (d) pilihan tersimpan di localStorage dan bertahan
//       setelah reload; (e) kunci yang belum diterjemahkan fallback ke
//       Indonesia, TIDAK PERNAH tampil kunci mentah; (f) login tetap jalan
//       dengan EN aktif; (g) pemilih bahasa ada di landing + Pengaturan;
//   (h) SETIAP kunci t('...') di app.js + data-i18n* di index.html ada di
//       kedua kamus (id + en) — pemindaian statis.
// Jalankan: node test/i18n-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3505);
const DB_PATH = testDbPath('/tmp/parlementer-i18n-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.51';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

let cookie = '';
async function jarFetch(url, opts = {}) {
  const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
  const res = await fetch(full, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return res;
}

// presetLang: nilai 'parlementer_lang' yang sudah tersimpan SEBELUM boot
// (simulasi reload: pilihan bahasa bertahan).
async function bootDom(url, presetLang = null) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetch;
      if (presetLang) {
        try { window.localStorage.setItem('parlementer_lang', presetLang); } catch {}
      }
    },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1500);
  return dom;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[i18n-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'i18n-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domEn = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[i18n-dom] server tidak menyala'); process.exitCode = 1; return; }

    // --- (h) Pemindaian statis: semua kunci terpakai ada di kedua kamus ---
    const html = await (await fetch(BASE + '/')).text();
    const i18nRes = await fetch(BASE + '/js/i18n.js');
    const i18nText = await i18nRes.text();
    check('/js/i18n.js tersaji 200', i18nRes.status === 200, `status=${i18nRes.status}`);
    // Bug #100: tag script kini ber-?v=VERSION (cache-busting) — cocokkan
    // awalan saja, bukan tag persis.
    check('index.html memuat i18n.min.js SEBELUM app.min.js (defer, v7.0.48)', html.includes('<script src="/js/i18n.min.js') && html.indexOf('<script src="/js/i18n.min.js') < html.indexOf('<script src="/js/app.min.js') && html.indexOf('<script src="/js/app.min.js') >= 0);
    check('i18n.js memakai localStorage parlementer_lang', i18nText.includes('parlementer_lang'));
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    const idBlock = i18nText.slice(i18nText.indexOf('id: {'), i18nText.indexOf('en: {'));
    const enBlock = i18nText.slice(i18nText.indexOf('en: {'));
    const keysOf = (block) => new Set([...block.matchAll(/'([a-z][a-z0-9]*(?:\.[a-z0-9_]+)+)':/g)].map((m) => m[1]));
    const idKeys = keysOf(idBlock);
    const enKeys = keysOf(enBlock);
    check('kamus id + en sama besar (tidak ada kunci yatim)', idKeys.size === enKeys.size && idKeys.size > 0, `id=${idKeys.size} en=${enKeys.size}`);
    const usedApp = [...new Set([...appText.matchAll(/[^a-zA-Z]t\('([a-z][a-z0-9]*(?:\.[a-z0-9_]+)+)'/g)].map((m) => m[1]))];
    const missingApp = usedApp.filter((k) => !idKeys.has(k) || !enKeys.has(k));
    check(`semua t('...') di app.js ada di kedua kamus (${usedApp.length} kunci)`, missingApp.length === 0, missingApp.join(','));
    const usedHtml = [...new Set([...html.matchAll(/data-i18n(?:-html|-ph|-title|-aria)?="([a-z][a-z0-9]*(?:\.[a-z0-9_]+)+)"/g)].map((m) => m[1]))];
    const missingHtml = usedHtml.filter((k) => !idKeys.has(k) || !enKeys.has(k));
    check(`semua data-i18n* di index.html ada di kedua kamus (${usedHtml.length} kunci)`, missingHtml.length === 0, missingHtml.join(','));
    // Panduan: entri bahasa baru ada, total 259.
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("panduan: entri mulai-11 'Ganti bahasa game' ada", guideText.includes("id: 'mulai-11'") && guideText.includes('Ganti bahasa game'));
    check('panduan: total 259 entri', guideCount === 259, `count=${guideCount}`);

    // --- (c) Default = ID ---
    dom = await bootDom(BASE + '/');
    const { window } = dom;
    const { document } = window;
    check('default: I18N tersedia + getLang() = id', !!window.I18N && window.I18N.getLang() === 'id', `lang=${window.I18N?.getLang()}`);
    check('default: CTA landing Indonesia (AMBIL KEWARGANEGARAAN + MASUK)',
      (document.querySelector('#landing-register')?.textContent || '') === 'AMBIL KEWARGANEGARAAN'
      && (document.querySelector('#landing-login')?.textContent || '') === 'MASUK');
    check('default: toggle bahasa ada (2 tombol ID/EN) + ID aktif',
      !!document.querySelector('#lang-switch')
      && document.querySelectorAll('#lang-switch [data-lang]').length === 2
      && document.querySelector('#lang-switch [data-lang="id"]')?.classList.contains('active') === true);
    check('default: html lang=id', document.documentElement.lang === 'id', document.documentElement.lang);

    // --- (a) Ganti ke EN via toggle landing ---
    document.querySelector('#lang-switch [data-lang="en"]').click();
    await sleep(1200);
    check('EN: CTA landing berubah (CLAIM CITIZENSHIP + LOG IN)',
      (document.querySelector('#landing-register')?.textContent || '') === 'CLAIM CITIZENSHIP'
      && (document.querySelector('#landing-login')?.textContent || '') === 'LOG IN');
    check('EN: localStorage parlementer_lang=en + html lang=en',
      window.localStorage.getItem('parlementer_lang') === 'en' && document.documentElement.lang === 'en',
      window.localStorage.getItem('parlementer_lang'));
    check('EN: tombol EN aktif, ID tidak aktif',
      document.querySelector('#lang-switch [data-lang="en"]')?.classList.contains('active') === true
      && document.querySelector('#lang-switch [data-lang="id"]')?.classList.contains('active') === false);
    check('EN: label statistik dunia Inggris (CITIZENS + COUNTRIES)',
      (document.querySelector('.landing-stats')?.textContent || '').includes('CITIZENS')
      && (document.querySelector('.landing-stats')?.textContent || '').includes('COUNTRIES'));
    check('EN: hero + pilar Inggris (ITS PLAYERS + ITSELF)',
      (document.querySelector('.landing-title')?.textContent || '').includes('ITS PLAYERS')
      && (document.querySelector('.landing-pillars')?.textContent || '').includes('ITSELF'));

    // --- (e) Fallback: kunci yang belum diterjemahkan -> Indonesia, bukan kunci mentah ---
    delete window.I18N.DICT.en['nav.jobs'];
    check('fallback: t() kunci hilang di en -> teks Indonesia (bukan kunci mentah)',
      window.I18N.t('nav.jobs') === 'Pekerjaan', window.I18N.t('nav.jobs'));
    check('fallback: t() kunci hilang di en TIDAK PERNAH tampil kunci mentah',
      !window.I18N.t('nav.jobs').includes('nav.jobs'));

    // --- (b) Kembali ke ID ---
    document.querySelector('#lang-switch [data-lang="id"]').click();
    await sleep(1200);
    check('ID: CTA landing kembali Indonesia (AMBIL KEWARGANEGARAAN + MASUK)',
      (document.querySelector('#landing-register')?.textContent || '') === 'AMBIL KEWARGANEGARAAN'
      && (document.querySelector('#landing-login')?.textContent || '') === 'MASUK');
    check('ID: localStorage parlementer_lang=id', window.localStorage.getItem('parlementer_lang') === 'id');

    // --- (d) Pilihan bertahan setelah reload (preset localStorage=en) ---
    domEn = await bootDom(BASE + '/', 'en');
    const docEn = domEn.window.document;
    check('reload: preset localStorage=en -> landing langsung Inggris',
      (docEn.querySelector('#landing-register')?.textContent || '') === 'CLAIM CITIZENSHIP'
      && (docEn.querySelector('#landing-login')?.textContent || '') === 'LOG IN');
    check('reload: getLang()=en di boot baru', domEn.window.I18N.getLang() === 'en');

    // --- (f) Login tetap jalan dengan EN aktif ---
    docEn.querySelector('#landing-register').click();
    await sleep(200);
    const form = docEn.querySelector('#form-register');
    form.querySelector('input[name="email"]').value = 'i18n@test.local';
    form.querySelector('input[name="password"]').value = 'rahasia123';
    form.querySelector('input[name="username"]').value = 'i18n_tes';
    form.dispatchEvent(new domEn.window.Event('submit', { cancelable: true }));
    // Tunggu dashboard ter-render + misi terisi (BUKAN sleep tetap: rantai
    // register → refreshMe → route kadang >2,5 dtk di VM berbagi CPU — flake
    // ini juga terjadi di master bersih tanpa overlay; asersi di bawah tetap
    // sama, hanya menunggu kondisi yang sama seperti yang dilihat pemain).
    for (let i = 0; i < 50; i++) {
      const t = docEn.querySelector('#page')?.textContent || '';
      if (t.includes('START HERE') && t.includes('DAILY MISSIONS')) break;
      await sleep(200);
    }
    check('login EN: aplikasi tampil (#app), landing tidak menghadang',
      docEn.querySelector('#app').hidden === false && docEn.querySelector('#auth-view').hidden === true);
    const drawerText = docEn.querySelector('#drawer-nav')?.textContent || '';
    check('login EN: drawer Inggris (Jobs + Market + Parties)',
      drawerText.includes('Jobs') && drawerText.includes('Market') && drawerText.includes('Parties'),
      drawerText.slice(0, 120));
    check('login EN: drawer TIDAK menampilkan label Indonesia (Pekerjaan/Ekonomi/Partai)',
      !drawerText.includes('Pekerjaan') && !drawerText.includes('Ekonomi') && !drawerText.includes('Partai'));
    const pageText = docEn.querySelector('#page')?.textContent || '';
    check('login EN: dashboard Inggris (START HERE + DAILY MISSIONS)',
      pageText.includes('START HERE') && pageText.includes('DAILY MISSIONS'));
    const bnText = docEn.querySelector('#bottom-nav')?.textContent || '';
    check('login EN: bottom nav Inggris (Jobs + Economy)',
      bnText.includes('Jobs') && bnText.includes('Economy'));

    // --- Pengaturan: panel bahasa + ganti dari dalam game ---
    domEn.window.location.hash = '#/settings';
    await sleep(2000);
    const pageEn = domEn.window.document.querySelector('#page');
    check('settings EN: panel 🌐 BAHASA / LANGUAGE ada (2 tombol)',
      !!pageEn.querySelector('.lang-switch-inline')
      && pageEn.querySelectorAll('.lang-switch-inline [data-lang]').length === 2);
    check('settings EN: judul + panel Inggris (SETTINGS + IDENTITY)',
      (pageEn.querySelector('h2')?.textContent || '') === 'SETTINGS'
      && (pageEn?.textContent || '').includes('IDENTITY'));
    pageEn.querySelector('.lang-switch-inline [data-lang="id"]').click();
    await sleep(2000);
    const pageId = domEn.window.document.querySelector('#page');
    check('settings: ganti ke ID dari Pengaturan -> judul PENGATURAN + IDENTITAS',
      (pageId.querySelector('h2')?.textContent || '') === 'PENGATURAN'
      && (pageId?.textContent || '').includes('IDENTITAS'));
    check('settings: localStorage ikut berubah ke id', domEn.window.localStorage.getItem('parlementer_lang') === 'id');
    const drawerId = domEn.window.document.querySelector('#drawer-nav')?.textContent || '';
    check('settings: drawer ikut kembali Indonesia (Pekerjaan + Partai)',
      drawerId.includes('Pekerjaan') && drawerId.includes('Partai'));

    // --- CSS: gaya .lang-switch ada ---
    const css = fs.readFileSync(ROOT + 'public/css/style.css', 'utf8');
    check('CSS: .lang-switch + tombol aktif emas ada', css.includes('.lang-switch') && css.includes('.lang-switch button.active'));
  } finally {
    stop();
    if (dom) dom.window.close();
    if (domEn) domEn.window.close();
  }

  console.log(`[i18n-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
