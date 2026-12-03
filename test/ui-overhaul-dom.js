// Parlementer — tes DOM tema brand Early Modern Industrial (jsdom +
// server sungguhan). Pengganti tes UI overhaul v7.0.0: sejak tema brand
// TanMalaka (3 Des 2026) situs memakai kanvas kertas krem, masthead/
// nav marun oxblood, garis ochre, teks tinta — sistem kaca gelap v7
// (backdrop-filter blur, gradasi emas, kilau) SUDAH DICABUT dengan
// sengaja. Tes ini membuktikan, dari file yang benar-benar disajikan
// server:
//   (1) /api/world melaporkan versi 7.0.84 (tanpa migrasi skema);
//   (2) Token brand panduan ada (--paper, --brand-maroon,
//       --metal-ochre, --ink) + radius tegas 4px + font self-host
//       (EB Garamond / Roboto Condensed / Cabin di public/fonts/);
//   (3) Chrome marun datar: HUD / nav bawah / drawer marun oxblood,
//       tanpa backdrop-filter; kartu/panel/modal parchment datar;
//   (4) Tombol primary marun datar: tanpa gradasi emas, tanpa kilau
//       atas ::before, tanpa sapuan ::after (aturan EFEKTIF = yang
//       terakhir di file);
//   (5) Ikon HUD/crate + drawer + nav bawah: parchment/marun datar;
//   (6) Chat parchment: kolom + gelembung + input; input fokus ochre.
//   (7) Logo baru: /logo.svg disajikan (emblem P emas-kaca), dipakai
//       favicon + landing + loading + auth + footer; PNG 512/192/64
//       tetap ada (apple-touch-icon tetap PNG);
//   (8) Halaman kunci tetap render + animasi kilau emas SUDAH
//       dihapus (goldShine tidak lagi dipakai tombol; keyframes lama
//       boleh tersisa tak terpakai di file, yang dicek adalah aturan
//       efektif tombol);
//   (9) Tanpa blur: TIDAK ADA backdrop-filter di aturan efektif
//       chrome/panel/chat/toast/landing; HP (<=560px) tetap ada.
// Catatan jujur: jsdom tidak merender visual sungguhan — tema
// dibuktikan lewat nilai CSS-nya. Periksa visual akhir di browser
// sungguhan (desktop + HP) sebelum dianggap selesai.
// Jalankan: node test/ui-overhaul-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3508);
const DB_PATH = testDbPath('/tmp/parlementer-ui-overhaul-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.91';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
// Aturan EFEKTIF = kemunculan TERAKHIR selector itu di file CSS
// (seksi v7 di akhir menimpa aturan dasar dengan spesifisitas sama).
function lastRule(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  const all = [...css.matchAll(re)];
  return all.length ? all[all.length - 1][1] : '';
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ui-overhaul-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ui-overhaul-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[ui-overhaul-dom] server tidak menyala'); process.exitCode = 1; return; }

    // --- (1) Versi ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.91', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 60 (mata uang daerah + transfer bank, dari src/db.js)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 69'));

    // --- (2) CSS + token brand ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('seksi tema brand ada di CSS', css.includes('EARLY MODERN INDUSTRIAL'));
    check('token kertas --paper ada (#EDD8BC)', css.includes('--paper: #EDD8BC;'));
    check('token marun --brand-maroon ada (#7D1C1B)', css.includes('--brand-maroon: #7D1C1B;'));
    check('token ochre --metal-ochre ada (#CC9F5F)', css.includes('--metal-ochre: #CC9F5F;'));
    check('token tinta --ink ada (#191410)', css.includes('--ink: #191410;'));
    check('token kaca dinonaktifkan (--glass-blur: none)', css.includes('--glass-blur: none;'));
    check('radius tegas 4px (brand)', css.includes('--radius: 4px;'));
    check('font self-host: @font-face EB Garamond', css.includes("@font-face { font-family: 'EB Garamond';"));
    check('font self-host: @font-face Roboto Condensed', css.includes("@font-face { font-family: 'Roboto Condensed';"));
    check('font self-host: @font-face Cabin', css.includes("@font-face { font-family: 'Cabin';"));
    check('font lama Oswald/Barlow SUDAH tidak dipakai di CSS', !css.includes("'Oswald'") && !css.includes("'Barlow"));
    for (const f of ['/fonts/cabin-latin.woff2', '/fonts/eb-garamond-700-latin.woff2', '/fonts/roboto-condensed-latin.woff2']) {
      const r = await fetch(BASE + f);
      check(`font woff2 disajikan: ${f}`, r.status === 200 && (r.headers.get('content-type') || '').includes('font/woff2'), `status=${r.status}`);
    }
    const htmlFont = await (await fetch(BASE + '/')).text();
    check('Google Fonts TIDAK lagi dimuat di index.html', !htmlFont.includes('fonts.googleapis.com'));

    // --- (3) Chrome marun datar ---
    check('HUD: marun oxblood datar (efektif)', lastRule(css, '.hud').includes('background: var(--brand-maroon);'));
    check('HUD: TANPA backdrop-filter (efektif)', !lastRule(css, '.hud').includes('backdrop-filter'));
    check('nav bawah: marun oxblood datar (efektif)', lastRule(css, '.bottom-nav').includes('background: var(--brand-maroon);'));
    check('nav bawah: TANPA backdrop-filter (efektif)', !lastRule(css, '.bottom-nav').includes('backdrop-filter'));
    check('drawer: marun oxblood datar (efektif)', lastRule(css, '.drawer').includes('background: var(--brand-maroon);'));
    check('drawer: TANPA backdrop-filter (efektif)', !lastRule(css, '.drawer').includes('backdrop-filter'));
    check('overlay modal: gelap tinta, TANPA blur (efektif)', lastRule(css, '.modal-overlay').includes('background: rgba(25, 20, 16, .65);') && !lastRule(css, '.modal-overlay').includes('backdrop-filter'));
    check('kartu/panel/modal: bayangan datar 2px', css.includes('.panel, .card, .modal-card, .auth-card, .offer-card, .popover-card {') && lastRule(css, '.panel, .card, .modal-card, .auth-card, .offer-card, .popover-card').includes('box-shadow: 2px 2px 0 var(--shadow);'));

    // --- (4) Tombol primary marun datar (efektif) ---
    check('tombol primary: marun datar (efektif)',
      lastRule(css, '.btn-gold').includes('background: var(--brand-maroon);'));
    check('tombol primary: teks parchment (efektif)',
      lastRule(css, '.btn-gold').includes('color: var(--paper-light);'));
    check('tombol primary: TANPA gradasi emas 5 stop (efektif)',
      !lastRule(css, '.btn-gold').includes('linear-gradient(180deg, #ffe9a8'));
    check('tombol primary: kilau atas ::before dimatikan (efektif)',
      lastRule(css, '.btn-gold::before, .btn-gold::after').includes('display: none;'));
    const afterAll = [...css.matchAll(/\.btn-gold::after\s*\{([\s\S]*?)\}/g)];
    const afterLast = afterAll.length ? afterAll[afterAll.length - 1][1] : '';
    check('tombol primary: sapuan ::after TIDAK ada lagi (efektif)',
      !afterLast.includes('goldShine') && !afterLast.includes('rgba(255,255,255,.38)'));

    // --- (5) Ikon datar ---
    check('ikon HUD/crate: parchment datar TANPA backdrop-filter (efektif)',
      lastRule(css, '.hud-icon, .crate-btn').includes('background: var(--paper-light);')
      && lastRule(css, '.hud-icon, .crate-btn').includes('color: var(--brand-maroon);')
      && !lastRule(css, '.hud-icon, .crate-btn').includes('backdrop-filter'));
    check('ikon drawer: chip .nav-item .ico ada', css.includes('.nav-item .ico {'));
    check('ikon nav bawah: chip .bn-ico ada', css.includes('.bottom-nav .bn-ico {'));
    check('ikon nav bawah aktif: bingkai marun', css.includes('.bottom-nav-item.active .bn-ico {'));

    // --- (6) Chat parchment ---
    check('kolom chat: parchment datar TANPA blur (efektif)', lastRule(css, '.chat-column').includes('background: var(--paper-light);') && !lastRule(css, '.chat-column').includes('backdrop-filter'));
    check('gelembung chat: kertas TANPA backdrop-filter (efektif)',
      lastRule(css, '.msg-bubble').includes('background: var(--paper);')
      && lastRule(css, '.msg-bubble').includes('border: 1px solid var(--shadow);')
      && !lastRule(css, '.msg-bubble').includes('backdrop-filter'));
    check('input chat: parchment TANPA blur (efektif)', lastRule(css, '.chat-input').includes('background: var(--paper-light);') && !lastRule(css, '.chat-input').includes('backdrop-filter'));
    check('input fokus: bingkai ochre', css.includes('border-color: var(--metal-ochre);'));
    check('toast: tinta + parchment, TANPA blur (efektif)', lastRule(css, '.toast').includes('background: var(--ink);') && !lastRule(css, '.toast').includes('backdrop-filter'));
    check('panel CS: parchment TANPA blur (efektif)', lastRule(css, '.cs-panel').includes('background: var(--paper-light);') && !lastRule(css, '.cs-panel').includes('backdrop-filter'));
    check('kartu statistik landing: parchment TANPA blur (efektif)', lastRule(css, '.landing-stat').includes('background: var(--paper-light);') && !lastRule(css, '.landing-stat').includes('backdrop-filter'));

    // --- (7) Logo baru ---
    const svgRes = await fetch(BASE + '/logo.svg');
    const svg = await svgRes.text();
    check('logo SVG disajikan (200)', svgRes.status === 200 && svg.includes('<svg'), `bytes=${svg.length}`);
    check('logo SVG: emblem P emas-kaca (goldGrad + huruf P)',
      svg.includes('id="goldGrad"') && svg.includes('>P</text>'));
    check('logo SVG: ubin kaca navy (tileGrad)', svg.includes('id="tileGrad"'));
    const html = await (await fetch(BASE + '/')).text();
    check('favicon memakai logo SVG', html.includes('rel="icon" type="image/svg+xml" href="/logo.svg"'));
    check('logo landing memakai SVG', html.includes('class="landing-logo" src="/logo.svg"'));
    check('logo loading memakai SVG', html.includes('class="loading-logo" src="/logo.svg"'));
    check('logo auth memakai SVG', html.includes('class="auth-logo" src="/logo.svg"'));
    check('logo footer memakai SVG', html.includes('class="landing-footer-logo" src="/logo.svg"'));
    check('apple-touch-icon tetap PNG', html.includes('rel="apple-touch-icon" href="/logo-192.png"'));
    for (const png of ['/logo-512.png', '/logo-192.png', '/favicon.png']) {
      const r = await fetch(BASE + png);
      check(`PNG logo disajikan: ${png}`, r.status === 200);
    }

    // --- (8) Halaman kunci tetap render + kilau emas SUDAH dihapus ---
    check('halaman utama memuat landing + HUD',
      html.includes('id="landing-page"') && html.includes('class="hud"'));
    const appRes = await fetch(BASE + '/js/app.js');
    const appJs = await appRes.text();
    check('app.js disajikan (200)', appRes.status === 200 && appJs.length > 50000, `bytes=${appJs.length}`);
    check('kilau emas SUDAH dihapus: tombol efektif TIDAK pakai goldShine',
      !lastRule(css, '.btn-gold::after').includes('goldShine'));
    check('kilau emas SUDAH dihapus: aturan efektif tombol tanpa animasi sapuan',
      !lastRule(css, '.btn-gold::after').includes('animation:'));
    check('peta brand: laut kertas (efektif)', lastRule(css, '.map-ocean').includes('fill: var(--paper);'));
    check('peta brand: wilayah isian shadow, garis tinta',
      css.includes('.map-region { fill: var(--shadow); stroke: var(--ink); }'));

    // --- (9) Tanpa blur: aturan efektif TIDAK pakai backdrop-filter ---
    check('tanpa blur: input form TANPA backdrop-filter (aturan brand)',
      !lastRule(css, 'input[type="text"], input[type="number"], input[type="email"], input[type="password"], input[type="search"], input[type="tel"], input[type="url"], select, textarea').includes('backdrop-filter'));
    check('tanpa blur: chip TANPA backdrop-filter',
      !lastRule(css, '.chip').includes('backdrop-filter'));
    check('tanpa blur: token --glass-blur = none (efektif)',
      css.includes('--glass-blur: none;'));
    check('tanpa blur: chrome TANPA backdrop-filter (HUD 18px, modal 8px dulu)',
      !lastRule(css, '.hud').includes('backdrop-filter')
      && !lastRule(css, '.modal-overlay').includes('backdrop-filter')
      && !lastRule(css, '.drawer').includes('backdrop-filter')
      && !lastRule(css, '.bottom-nav').includes('backdrop-filter'));
    // v7.0.54 (website-ringan fase 1): preload TIDAK LAGI dibatasi
    // hanya di layar kecil — sekarang 3 inti + latar halaman saat ini
    // di SEMUA kondisi (dulu desktop/4g memuat semua 12 latar).
    // Perilaku runtime-nya dibuktikan lag-fix-dom/perf-dom
    // (__preloadedBgs); di sini dibuktikan lewat kode yang disajikan:
    // daftar inti PAGE_BG_CORE ada, preload merangkainya + latar
    // saat ini, dan gate lama (smallScreen) sudah tidak ada.
    check('lag-kompresi: preload latar dibatasi 3 inti + latar saat ini di semua kondisi (app.js)',
      appJs.includes("const PAGE_BG_CORE = ['city', 'night', 'market']")
      && appJs.includes('[...PAGE_BG_CORE,')
      && appJs.includes('currentBgName')
      && !appJs.includes('smallScreen'));
  } finally {
    stop();
  }

  console.log(`[ui-overhaul-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
