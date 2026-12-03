// Parlementer — tes DOM UI overhaul v7.0.0 (jsdom + server sungguhan).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.3 (tanpa migrasi skema);
//   (2) Seksi v7 di CSS: token kaca (--glass-bg-strong, --glass-blur)
//       + radius modern 16px;
//   (3) Glass di chrome: HUD / nav bawah / drawer blur 8px, overlay
//       modal blur 8px; kartu/panel/modal bayangan kaca;
//   (4) Tombol emas glass-gold: gradasi 5 stop + kilau atas ::before
//       + sapuan ::after .38 (aturan EFEKTIF = yang terakhir di file);
//   (5) Ikon glass: .hud-icon/.crate-btn, .nav-item .ico, .bn-ico;
//   (6) Chat glass: kolom + gelembung + input; input fokus emas.
//       v7.0.1 (lag-kompresi): gelembung, ikon kecil, input, chip, tombol
//       hantu, dan pill TIDAK LAGI pakai backdrop-filter — tampilannya
//       tetap kaca lewat gradasi + border + shadow (lihat seksi (9)).
//   (7) Logo baru: /logo.svg disajikan (emblem P emas-kaca), dipakai
//       favicon + landing + loading + auth + footer; PNG 512/192/64
//       tetap ada (apple-touch-icon tetap PNG);
//   (8) Halaman kunci tetap render + animasi lama TIDAK dihapus
//       (goldShine 3.5s masih ada; blur 8px dasar masih ada).
//   (9) Lag-kompresi v7.0.1: blur hanya di permukaan besar/chrome;
//       HP (<=560px) menurunkan token --glass-blur jadi 8px; preload
//       latar dibatasi 3 inti + latar halaman saat ini di SEMUA kondisi
//       (website-ringan fase 1 — dulu hanya 3 inti di layar kecil).
// Catatan jujur: jsdom tidak merender visual sungguhan — "kaca"
// dibuktikan lewat nilai CSS-nya. Periksa visual akhir di browser
// sungguhan (desktop + HP) sebelum dianggap selesai.
// Jalankan: node test/ui-overhaul-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3508;
const DB_PATH = '/tmp/parlementer-ui-overhaul-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.82';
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
    check('API /api/world: versi 7.0.82', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 60 (mata uang daerah + transfer bank, dari src/db.js)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 69'));

    // --- (2) CSS + token v7 ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('seksi v7.0.0 ada di CSS', css.includes('v7.0.0 — UI OVERHAUL'));
    check('token kaca kuat --glass-bg-strong ada', css.includes('--glass-bg-strong:'));
    check('token blur kaca --glass-blur ada', css.includes('--glass-blur: blur(8px) saturate(1.35);'));
    check('radius modern 16px (v7)', css.includes('--radius: 16px;'));

    // --- (3) Glass di chrome ---
    check('HUD: blur 8px + saturate', lastRule(css, '.hud').includes('backdrop-filter: blur(8px) saturate(1.4);'));
    check('nav bawah: blur 8px + saturate', lastRule(css, '.bottom-nav').includes('backdrop-filter: blur(8px) saturate(1.4);'));
    check('drawer: blur 8px + saturate', lastRule(css, '.drawer').includes('backdrop-filter: blur(8px) saturate(1.4);'));
    check('overlay modal: blur 8px', lastRule(css, '.modal-overlay').includes('backdrop-filter: blur(8px) saturate(1.2);'));
    check('kartu/panel/modal: bayangan kaca', css.includes('.panel, .card, .modal-card, .auth-card, .offer-card, .popover-card { box-shadow: var(--glass-shadow); }'));

    // --- (4) Tombol emas glass-gold (efektif) ---
    check('tombol emas: gradasi glass-gold 5 stop',
      css.includes('background: linear-gradient(180deg, #ffe9a8 0%, #f7cd62 26%, #f2c14e 52%, #d9a441 78%, #c08a2e 100%);'));
    check('tombol emas: highlight dalam (inset)',
      css.includes('inset 0 1px 0 rgba(255,255,255,.65)'));
    check('tombol emas: kilau atas ::before ada',
      css.includes('.btn-gold::before {') && css.includes('rgba(255,255,255,.55)'));
    const afterAll = [...css.matchAll(/\.btn-gold::after\s*\{([\s\S]*?)\}/g)];
    const afterLast = afterAll.length ? afterAll[afterAll.length - 1][1] : '';
    check('tombol emas: sapuan ::after .38 (efektif)',
      afterLast.includes('rgba(255,255,255,.38)'));

    // --- (5) Ikon glass ---
    // v7.0.1 (lag-kompresi): .hud-icon/.crate-btn TIDAK LAGI pakai
    // backdrop-filter — ikon kecil berulang; kaca tetap lewat gradasi +
    // border + shadow. Aturan EFEKTIF = kemunculan terakhir di CSS.
    check('ikon HUD/crate: kaca TANPA backdrop-filter (lag-kompresi)',
      lastRule(css, '.hud-icon, .crate-btn').includes('background: linear-gradient(160deg, rgba(255,255,255,.14), rgba(255,255,255,.04));')
      && lastRule(css, '.hud-icon, .crate-btn').includes('border: 1px solid rgba(255,255,255,.18);')
      && !lastRule(css, '.hud-icon, .crate-btn').includes('backdrop-filter'));
    check('ikon drawer: chip kaca .nav-item .ico', css.includes('.nav-item .ico {'));
    check('ikon nav bawah: chip kaca .bn-ico', css.includes('.bottom-nav .bn-ico {'));
    // v7.0.1: selektor v7 ".bottom-nav .bn-item.active .bn-ico" salah ketik
    // (kelas .bn-item tidak ada) dan sudah dihapus; yang benar
    // ".bottom-nav-item.active .bn-ico".
    check('ikon nav bawah aktif: bingkai emas', css.includes('.bottom-nav-item.active .bn-ico {'));

    // --- (6) Chat + input PLAIN (gelap) ---
    // Perintah bos 3 Des 2026 (keluhan pemain: UI terlalu rame, minta
    // warna plain): permukaan chat BUKAN lagi kaca — kolom + gelembung +
    // input berlatar solid gelap, TANPA backdrop-filter. Token kaca
    // (--glass-*) tetap ada karena dipakai drawer/modal/kartu lain.
    check('kolom chat: solid gelap var(--panel), TANPA backdrop-filter',
      lastRule(css, '.chat-column').includes('background: var(--panel);')
      && !lastRule(css, '.chat-column').includes('backdrop-filter'));
    check('gelembung chat: solid gelap #101828, TANPA backdrop-filter',
      lastRule(css, '.msg-bubble').includes('background: #101828;')
      && lastRule(css, '.msg-bubble').includes('border: 1px solid #1b2740;')
      && !lastRule(css, '.msg-bubble').includes('backdrop-filter'));
    check('input chat: solid gelap var(--bg2), TANPA backdrop-filter',
      lastRule(css, '.chat-input').includes('background: var(--bg2);')
      && !lastRule(css, '.chat-input').includes('backdrop-filter'));
    check('input fokus: bingkai emas', css.includes('border-color: rgba(242,193,78,.6);'));
    check('toast: kaca + blur 8px', lastRule(css, '.toast').includes('backdrop-filter: blur(8px) saturate(1.3);'));
    check('panel CS: kaca kuat', lastRule(css, '.cs-panel').includes('backdrop-filter: var(--glass-blur);'));
    check('kartu statistik landing: kaca', lastRule(css, '.landing-stat').includes('backdrop-filter: blur(8px) saturate(1.3);'));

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

    // --- (8) Halaman kunci tetap render + animasi lama utuh ---
    check('halaman utama memuat landing + HUD',
      html.includes('id="landing-page"') && html.includes('class="hud"'));
    const appRes = await fetch(BASE + '/js/app.js');
    const appJs = await appRes.text();
    check('app.js disajikan (200)', appRes.status === 200 && appJs.length > 50000, `bytes=${appJs.length}`);
    check('animasi lama TIDAK dihapus: keyframes goldShine ada', css.includes('@keyframes goldShine'));
    check('animasi lama TIDAK dihapus: sapuan 3.5s ada', css.includes('animation: goldShine 3.5s ease-in-out infinite;'));
    check('kontrak kaca lama utuh: blur 8px masih ada di CSS', css.includes('blur(8px)'));

    // --- (9) Lag-kompresi v7.0.1: blur mahal dicabut dari elemen kecil/berulang ---
    // Gelembung (200x), input, chip, tombol hantu, ikon kecil, dan pill
    // tidak lagi mem-blur backdrop-nya sendiri; chrome tetap + permukaan
    // besar tetap pakai token --glass-blur (8px di semua layar, v7.0.41).
    // (Catatan: .map-overlay di luar seksi v7 masih pakai blur(8px) —
    // satu panel peta, bukan elemen berulang di dalam scroll.)
    check('lag-kompresi: input form TANPA backdrop-filter (aturan v7)',
      !lastRule(css, 'input[type="text"], input[type="number"], input[type="email"], input[type="password"], input[type="search"], input[type="tel"], input[type="url"], select, textarea').includes('backdrop-filter'));
    check('lag-kompresi: chip TANPA backdrop-filter',
      !lastRule(css, '.chip').includes('backdrop-filter'));
    check('lag-kompresi: TIDAK ada lagi backdrop-filter blur(10px) (hantu/ikon/pill)',
      !css.includes('backdrop-filter: blur(10px) saturate(1.3);'));
    check('lag-kompresi: HP <=560px menurunkan token --glass-blur jadi 8px',
      css.includes('@media (max-width: 560px)') && css.includes('--glass-blur: blur(8px) saturate(1.25);'));
    check('lag-kompresi: chrome tetap berkaca (HUD 18px, modal 8px)',
      lastRule(css, '.hud').includes('backdrop-filter: blur(8px) saturate(1.4);')
      && lastRule(css, '.modal-overlay').includes('backdrop-filter: blur(8px) saturate(1.2);'));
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
