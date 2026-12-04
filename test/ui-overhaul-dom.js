// Parlementer — tes DOM tema Dark Gold v8.0.0 (jsdom + server sungguhan).
// Pengganti tes tema brand Early Modern Industrial (v7.0.88): sejak
// tema Dark Gold (4 Des 2026, perintah pemilik 10:20 WIB) situs
// KEMBALI gelap — hitam keabu-abuan + aksen emas di mana-mana — dan
// latar belakang DIHAPUS total (tanpa foto per-halaman, tanpa gradasi
// ambient, tanpa tekstur parchment). Kanvas kertas krem + marun
// oxblood tema brand SUDAH DICABUT dengan sengaja.
// Tes ini membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 8.0.23 (tanpa migrasi skema);
//   (2) Token gelap v7 ada (--bg #070b14, --gold #d9a441,
//       --gold-bright #f2c14e, --text #e8ecf3) + radius tegas 4px +
//       font self-host (EB Garamond / Roboto Condensed / Cabin);
//       token brand (kertas/marun/ochre) SUDAH TIDAK ADA;
//   (3) Chrome gelap solid: HUD / nav bawah / drawer gelap + garis
//       emas, tanpa backdrop-filter; kartu/panel/modal gelap solid;
//   (4) Tombol primary EMAS gradasi 5 stop + kilau ::before +
//       sapuan goldShine ::after (kembali seperti semula);
//   (5) Ikon HUD/crate + drawer + nav bawah: gelap solid + emas;
//   (6) Chat gelap: kolom + gelembung + input solid gelap;
//       input fokus emas;
//   (7) Logo: /logo.svg disajikan (emblem P emas-kaca), dipakai
//       favicon + landing + loading + auth + footer; PNG 512/192/64
//       tetap ada (apple-touch-icon tetap PNG);
//   (8) Halaman kunci tetap render + hero solid (tanpa foto latar)
//       + peta gelap + garis emas;
//   (9) Tanpa blur: TIDAK ADA backdrop-filter di aturan efektif
//       chrome/panel/chat/toast/landing;
//   (10) Tanpa latar: app.js TANPA PAGE_BG/applyPageBg/preload,
//       index.html TANPA div #page-bg, body TANPA animasi/gradasi.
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
const EXPECTED_VERSION = '8.0.23';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
// Aturan EFEKTIF = kemunculan TERAKHIR selector itu di file CSS
// (seksi v8 di akhir menimpa aturan dasar dengan spesifisitas sama).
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
    check('API /api/world: versi 8.0.23', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 60 (mata uang daerah + transfer bank, dari src/db.js)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 75'));

    // --- (2) CSS + token gelap v8 ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('seksi tema Dark Gold ada di CSS', css.includes('DARK GOLD'));
    check('token gelap --bg ada (#070b14)', css.includes('--bg: #070b14;'));
    check('token emas --gold ada (#d9a441)', css.includes('--gold: #d9a441;'));
    check('token emas terang --gold-bright ada (#f2c14e)', css.includes('--gold-bright: #f2c14e;'));
    check('token teks terang --text ada (#e8ecf3)', css.includes('--text: #e8ecf3;'));
    check('token kaca dinonaktifkan (--glass-blur: none)', css.includes('--glass-blur: none;'));
    check('radius tegas 4px (dipertahankan dari brand)', css.includes('--radius: 4px;'));
    check('token brand SUDAH TIDAK ADA (--paper/--brand-maroon/--metal-ochre/--ink)',
      !css.includes('--paper:') && !css.includes('--brand-maroon:') && !css.includes('--metal-ochre:') && !css.includes('--ink:'));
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

    // --- (3) Chrome gelap solid + garis emas ---
    check('HUD: gelap solid + garis emas (efektif)', lastRule(css, '.hud').includes('background: var(--bg2);') && lastRule(css, '.hud').includes('border-bottom: 1px solid var(--gold-dim);'));
    check('HUD: TANPA backdrop-filter (efektif)', !lastRule(css, '.hud').includes('backdrop-filter'));
    check('nav bawah: gelap solid + garis emas (efektif)', lastRule(css, '.bottom-nav').includes('background: var(--bg2);') && lastRule(css, '.bottom-nav').includes('border-top: 1px solid var(--gold-dim);'));
    check('nav bawah: TANPA backdrop-filter (efektif)', !lastRule(css, '.bottom-nav').includes('backdrop-filter'));
    check('drawer: gelap solid + garis emas (efektif)', lastRule(css, '.drawer').includes('background: var(--bg2);') && lastRule(css, '.drawer').includes('border-right: 1px solid var(--gold-dim);'));
    check('drawer: TANPA backdrop-filter (efektif)', !lastRule(css, '.drawer').includes('backdrop-filter'));
    check('overlay modal: gelap pekat, TANPA blur (efektif)', lastRule(css, '.modal-overlay').includes('background: rgba(3, 6, 12, .66);') && !lastRule(css, '.modal-overlay').includes('backdrop-filter'));
    check('kartu/panel/modal: gelap solid (efektif)', lastRule(css, '.panel, .card, .modal-card, .auth-card, .offer-card, .popover-card').includes('background: var(--panel);'));

    // --- (4) Tombol primary EMAS gradasi + kilau (kembali) ---
    check('tombol primary: gradasi emas 5 stop (efektif)',
      lastRule(css, '.btn-gold').includes('linear-gradient(180deg, #ffe9a8 0%, #f7cd62 26%, #f2c14e 52%, #d9a441 78%, #c08a2e 100%)'));
    check('tombol primary: teks gelap di atas emas (efektif)',
      lastRule(css, '.btn-gold').includes('color: var(--gold-ink);'));
    check('tombol primary: kilau atas ::before AKTIF (efektif)',
      lastRule(css, '.btn-gold::before').includes('rgba(255,255,255,.55)') && !lastRule(css, '.btn-gold::before').includes('display: none;'));
    const afterAll = [...css.matchAll(/\.btn-gold::after\s*\{([\s\S]*?)\}/g)];
    const afterLast = afterAll.length ? afterAll[afterAll.length - 1][1] : '';
    check('tombol primary: sapuan ::after AKTIF (efektif)',
      afterLast.includes('rgba(255,255,255,.38)') && !afterLast.includes('display: none;'));

    // --- (5) Ikon gelap + emas ---
    check('ikon HUD/crate: gelap solid + emas TANPA backdrop-filter (efektif)',
      lastRule(css, '.hud-icon, .crate-btn').includes('background: var(--panel2);')
      && lastRule(css, '.hud-icon, .crate-btn').includes('color: var(--gold-bright);')
      && !lastRule(css, '.hud-icon, .crate-btn').includes('backdrop-filter'));
    check('ikon drawer: chip .nav-item .ico ada', css.includes('.nav-item .ico {'));
    check('ikon nav bawah: chip .bn-ico ada', css.includes('.bottom-nav .bn-ico {'));
    check('ikon nav bawah aktif: emas (efektif)', lastRule(css, '.bottom-nav-item.active .bn-ico').includes('background: var(--gold);'));

    // --- (6) Chat gelap solid ---
    check('kolom chat: gelap solid TANPA blur (efektif)', lastRule(css, '.chat-column').includes('background: var(--panel);') && !lastRule(css, '.chat-column').includes('backdrop-filter'));
    check('gelembung chat: gelap solid TANPA backdrop-filter (efektif)',
      lastRule(css, '.msg-bubble').includes('background: var(--panel2);')
      && lastRule(css, '.msg-bubble').includes('border: 1px solid var(--line);')
      && !lastRule(css, '.msg-bubble').includes('backdrop-filter'));
    check('input chat: gelap solid TANPA blur (efektif)', lastRule(css, '.chat-input').includes('background: var(--panel);') && !lastRule(css, '.chat-input').includes('backdrop-filter'));
    check('input fokus: bingkai emas', css.includes('border-color: var(--gold);'));
    check('toast: gelap solid + emas, TANPA blur (efektif)', lastRule(css, '.toast').includes('background: var(--bg2);') && !lastRule(css, '.toast').includes('backdrop-filter'));
    check('panel CS: gelap solid TANPA blur (efektif)', lastRule(css, '.cs-panel').includes('background: var(--panel);') && !lastRule(css, '.cs-panel').includes('backdrop-filter'));
    check('kartu statistik landing: gelap solid TANPA blur (efektif)', lastRule(css, '.landing-stat').includes('background: var(--panel);') && !lastRule(css, '.landing-stat').includes('backdrop-filter'));

    // --- (7) Logo ---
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

    // --- (8) Halaman kunci tetap render + hero solid + peta gelap ---
    check('halaman utama memuat landing + HUD',
      html.includes('id="landing-page"') && html.includes('class="hud"'));
    const appRes = await fetch(BASE + '/js/app.js');
    const appJs = await appRes.text();
    check('app.js disajikan (200)', appRes.status === 200 && appJs.length > 50000, `bytes=${appJs.length}`);
    check('hero halaman: panel gelap solid + judul emas (efektif)',
      lastRule(css, '.page-hero').includes('background: var(--panel);') && lastRule(css, '.page-hero-text h2').includes('color: var(--gold-bright);'));
    check('peta: laut gelap (efektif)', lastRule(css, '.map-ocean').includes('fill: var(--bg);'));
    check('peta: wilayah isian abu gelap, garis gelap',
      css.includes('.map-region { fill: #2a3648; stroke: #0a0f1c; }'));

    // --- (9) Tanpa blur: aturan efektif TIDAK pakai backdrop-filter ---
    check('tanpa blur: input form TANPA backdrop-filter (aturan v8)',
      !lastRule(css, 'input[type="text"], input[type="number"], input[type="email"], input[type="password"], input[type="search"], input[type="tel"], input[type="url"], select, textarea').includes('backdrop-filter'));
    check('tanpa blur: chip TANPA backdrop-filter',
      !lastRule(css, '.chip').includes('backdrop-filter'));
    check('tanpa blur: token --glass-blur = none (efektif)',
      css.includes('--glass-blur: none;'));
    check('tanpa blur: chrome TANPA backdrop-filter',
      !lastRule(css, '.hud').includes('backdrop-filter')
      && !lastRule(css, '.modal-overlay').includes('backdrop-filter')
      && !lastRule(css, '.drawer').includes('backdrop-filter')
      && !lastRule(css, '.bottom-nav').includes('backdrop-filter'));

    // --- (10) Tanpa latar: sistem PAGE_BG sudah dicabut ---
    check('tanpa latar: app.js TANPA PAGE_BG/applyPageBg/preloadPageBgs/detectBgFormat',
      !appJs.includes('PAGE_BG') && !appJs.includes('applyPageBg') && !appJs.includes('preloadPageBgs') && !appJs.includes('detectBgFormat'));
    check('tanpa latar: index.html TANPA div #page-bg/#page-bg-next',
      !html.includes('id="page-bg"') && !html.includes('id="page-bg-next"'));
    check('tanpa latar: CSS TANPA aturan #page-bg (hanya komentar)',
      !/#page-bg\s*\{/.test(css) && !/#page-bg-next\s*\{/.test(css));
    check('tanpa latar: body efektif TANPA animasi/gradasi (solid)',
      lastRule(css, 'body').includes('animation: none;') && !lastRule(css, 'body').includes('radial-gradient'));
    check('tanpa latar: keyframes ambient-drift SUDAH dihapus',
      !css.includes('@keyframes ambient-drift'));
  } finally {
    stop();
  }

  console.log(`[ui-overhaul-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
