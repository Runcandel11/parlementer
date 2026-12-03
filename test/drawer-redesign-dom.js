// Parlementer — tes DOM re-design drawer + badge level (v7.0.1).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.5, skema tetap 50 (tanpa migrasi);
//   (2) Semua ikon drawer + nav bawah + HUD berupa SVG inline satu set
//       (stroke 1.8px, viewBox 24) — TIDAK ada lagi emoji campur-aduk
//       (🎬💝💰🏆☰📦💬🔔🔗⚙️🚪🛡️); ukuran SVG = glyph lama (drawer
//       18px, nav bawah 20px, HUD 19px) supaya tinggi baris tidak berubah;
//   (3) Ikon aktif berkilau emas — selektor BENAR ".bottom-nav-item.active
//       .bn-ico svg" (v7 sempat salah ketik ".bottom-nav .bn-item.active
//       .bn-ico" — kelas .bn-item tidak ada — jadi bingkai emas aktif
//       tidak pernah tampil); nav bawah punya garis kilau emas ::before;
//   (4) Footer drawer (v7.0.22): footer BUKAN LAGI sticky di dalam drawer
//       yang ikut di-scroll — #drawer-nav yang jadi scroll container dan
//       .drawer-footer sibling tetap di bawah (tiket LIO 30 Nov 2026:
//       footer kredit tidak diam di bawah Pengaturan/Akun); blok
//       glass-gold + sapuan drawerSheen 5 dtk tetap; "#drawer-version"
//       teks gradasi emas;
//   (5) Badge level header: hexagon emas metalik (bukan emas datar) +
//       sorot diagonal + angka ber-glow; pil XP gradasi emas + sapuan
//       goldShine; angka level + "XP/total" tetap tampil (fungsi utuh);
//   (6) Kilau baru mati bila prefers-reduced-motion; animasi lama utuh.
// Catatan jujur: jsdom tidak merender visual sungguhan — "mengkilap"
// dibuktikan lewat nilai CSS-nya. Periksa visual akhir di browser
// sungguhan (desktop + HP) sebelum dianggap selesai.
// Jalankan: node test/drawer-redesign-dom.js  (atau: npm run test:drawer-redesign)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3516);
const DB_PATH = testDbPath('/tmp/parlementer-drawer-redesign-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.78';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
// Aturan EFEKTIF = kemunculan TERAKHIR selector itu di file CSS
// (seksi v7.0.1 di akhir menimpa aturan dasar dengan spesifisitas sama).
function lastRule(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  const all = [...css.matchAll(re)];
  return all.length ? all[all.length - 1][1] : '';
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
  // Tag Monetag asli di-strip dari DOM tes: tag sungguhan memuat skrip
  // dari jaringan + butuh lelang live untuk menampilkan iklan — tidak
  // deterministik di jsdom (pola yang sama dipakai test/ads-dom.js).
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '')
    .replace(/<script[^>]*src="[^"]*(?:quge5\.com|5gvci\.com)[^"]*"[^>]*>\s*<\/script>/g, '')
    .replace(/<script>(?:(?!<\/script>)[\s\S])*?dataset\.zone[\s\S]*?<\/script>/g, '');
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

  console.log('[drawer-redesign-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'drawer-redesign-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[drawer-redesign-dom] server tidak menyala'); process.exitCode = 1; return; }

    // --- (1) Versi + skema ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.75', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 60 (mata uang daerah + transfer bank, dari src/db.js)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 67'));

    // --- (2) CSS: seksi v7.0.1 + ukuran SVG ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('seksi v7.0.1 ada di CSS', css.includes('re-design drawer + badge level (v7.0.1)'));
    check('SVG drawer 18px', css.includes('.nav-item .ico svg { width: 18px; height: 18px;'));
    check('SVG nav bawah 20px', css.includes('.bottom-nav .bn-ico svg { width: 20px; height: 20px;'));
    check('SVG HUD 19px', css.includes('.hud-icon svg, .crate-btn svg { width: 19px; height: 19px;'));
    check('peta ikon app.js memuat bell (baru, untuk lonceng HUD)',
      fs.readFileSync(ROOT + 'public/js/app.js', 'utf8').includes("bell: '<path d=\"M18 9.5a6 6"));

    // --- (3) Ikon aktif + garis kilau nav bawah ---
    check('ikon aktif berkilau emas (selektor benar .bottom-nav-item.active .bn-ico svg)',
      css.includes('.nav-item.active .ico svg, .bottom-nav-item.active .bn-ico svg { filter: drop-shadow(0 0 6px rgba(242,193,78,.55)); }'));
    check('selektor salah ketik v7 ".bottom-nav .bn-item.active .bn-ico" TIDAK ada sebagai aturan',
      !/\.bottom-nav\s+\.bn-item\.active\s+\.bn-ico\s*\{/.test(css));
    check('nav bawah: garis kilau emas ::before',
      lastRule(css, '.bottom-nav::before').includes('linear-gradient(90deg, transparent, rgba(255,233,168,.85)'));

    // --- (4) Footer drawer (v7.0.22): nav yang scroll, footer sibling tetap ---
    check('drawer: kolom flex (footer bisa terdorong ke bawah)',
      lastRule(css, '.drawer').includes('display: flex; flex-direction: column;'));
    check('drawer: TIDAK lagi jadi scroll container (overflow-y hidden, padding bawah 12px)',
      css.includes('overflow-y: hidden; padding: 16px 14px 12px;'));
    check('#drawer-nav: scroll container (flex 1 + min-height 0 + overflow-y auto)',
      lastRule(css, '#drawer-nav').includes('flex: 1 1 auto') && lastRule(css, '#drawer-nav').includes('min-height: 0') && lastRule(css, '#drawer-nav').includes('overflow-y: auto'));
    check('footer drawer: BUKAN sticky lagi (tanpa position sticky / margin-top auto)',
      !lastRule(css, '.drawer-footer').includes('position: sticky') && !lastRule(css, '.drawer-footer').includes('margin-top: auto') && lastRule(css, '.drawer-footer').includes('flex: none'));
    check('footer drawer: blok glass-gold + border emas',
      lastRule(css, '.drawer-footer').includes('rgba(26,18,6,.92)') && lastRule(css, '.drawer-footer').includes('rgba(242,193,78,.35)'));
    check('footer drawer: sapuan kilau drawerSheen 5 dtk',
      css.includes('@keyframes drawerSheen') && lastRule(css, '.drawer-footer::after').includes('animation: drawerSheen 5s ease-in-out infinite;'));
    check('#drawer-version: teks gradasi emas (background-clip text)',
      lastRule(css, '.drawer-footer #drawer-version').includes('background-clip: text') && lastRule(css, '.drawer-footer #drawer-version').includes('linear-gradient(180deg, #ffe9a8, #f2c14e 45%, #d9a441)'));

    // --- (5) Badge level header ---
    check('badge: hexagon emas metalik 5 stop (bukan emas datar)',
      lastRule(css, '.hud-shield::before').includes('linear-gradient(160deg, #ffe9a8, #f2c14e 30%, #d9a441 55%, #a97a24 78%, #c08a2e)'));
    check('badge: sorot diagonal di isi kaca',
      lastRule(css, '.hud-shield::after').includes('rgba(255,255,255,.22)'));
    check('badge: glow emas di sekeliling hexagon',
      lastRule(css, '.hud-shield').includes('drop-shadow(0 0 14px rgba(242,193,78,.28))'));
    check('badge: angka level ber-glow emas',
      lastRule(css, '.hud-shield-big').includes('text-shadow: 0 1px 0 rgba(0,0,0,.65), 0 0 12px rgba(242,193,78,.4);'));
    check('pil XP: gradasi emas + border terang + glow',
      lastRule(css, '.hud-shield-badge').includes('linear-gradient(180deg, #ffe9a8, #f2c14e 55%, #d9a441)'));
    check('pil XP: sapuan kilau goldShine 3.5 dtk',
      lastRule(css, '.hud-shield-badge::after').includes('animation: goldShine 3.5s ease-in-out infinite;'));

    // --- (6) Reduced motion ---
    check('reduced-motion: kilau footer + pil XP dimatikan',
      css.includes('.drawer-footer::after, .hud-shield-badge::after { animation: none; }'));
    check('animasi lama utuh: goldShine 3.5s masih ada',
      css.includes('@keyframes goldShine'));

    // --- HTML statis: 8 SVG inline (7 tombol HUD + tombol Discord mengambang v7.0.55, tanpa JS) ---
    const htmlRes = await fetch(BASE + '/');
    const html = await htmlRes.text();
    check('HTML statis: 8 ikon HUD berupa SVG inline',
      (html.match(/<svg viewBox="0 0 24 24"/g) || []).length === 8,
      `svg=${(html.match(/<svg viewBox="0 0 24 24"/g) || []).length}`);

    // --- DOM login: daftar + boot dashboard ---
    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domDrawer@test.local', password: 'rahasia123', username: 'warga_drawer' });
    check('Daftar warga_drawer (API)', r.status === 200 && r.data.ok);

    dom = await bootDom(BASE + '/#/dashboard', jar, BASE);
    const { document } = dom.window;

    // --- (2) Drawer: semua ikon SVG, tanpa emoji ---
    const icos = [...document.querySelectorAll('#drawer-nav .nav-item .ico')];
    check('drawer: semua ikon berupa SVG (bukan emoji)',
      icos.length >= 17 && icos.every((el) => el.querySelector('svg')),
      `ikon=${icos.length}`);
    check('drawer: tidak ada teks emoji tersisa di dalam .ico',
      icos.every((el) => el.textContent.trim() === ''));
    const navRoute = (slug) => document.querySelector(`#drawer-nav .nav-item[data-route="${slug}"]`);
    check('drawer: menu Partai berikon SVG', !!navRoute('parties')?.querySelector('.ico svg'));
    check('drawer: menu Nonton Iklan berikon SVG', !!navRoute('ads')?.querySelector('.ico svg'));
    check('drawer: menu Donasi berikon SVG', !!navRoute('donasi')?.querySelector('.ico svg'));
    check('drawer: menu Pengaturan berikon SVG', !!navRoute('settings')?.querySelector('.ico svg'));
    check('drawer: menu Keluar berikon SVG', !!document.querySelector('#nav-logout .ico svg'));

    // --- Nav bawah ---
    const bnIcos = [...document.querySelectorAll('.bottom-nav .bn-ico')];
    check('nav bawah: semua ikon berupa SVG',
      bnIcos.length === 6 && bnIcos.every((el) => el.querySelector('svg')),
      `ikon=${bnIcos.length}`);
    check('nav bawah: tombol MENU berikon SVG', !!document.querySelector('#bottom-nav-menu .bn-ico svg'));

    // --- HUD: 7 tombol berikon SVG, lencana tetap ada ---
    const hudIcons = [...document.querySelectorAll('header.hud .hud-icon')];
    check('HUD: 6 tombol .hud-icon berikon SVG',
      hudIcons.length === 6 && hudIcons.every((el) => el.querySelector('svg')),
      `tombol=${hudIcons.length}`);
    check('HUD: tombol peti berikon SVG + lencana tetap ada',
      !!document.querySelector('#btn-crate svg') && !!document.querySelector('#badge-crate'));
    check('HUD: tombol chat berikon SVG + lencana tetap ada',
      !!document.querySelector('#btn-chat svg') && !!document.querySelector('#badge-chat'));
    check('HUD: tombol lonceng berikon SVG + lencana tetap ada',
      !!document.querySelector('#btn-notif svg') && !!document.querySelector('#badge-notif'));

    // --- (5) Badge level: angka + XP tetap tampil ---
    check('badge level: elemen #hud-shield ada', !!document.querySelector('#hud-shield'));
    check('badge level: angka level tampil', /^\d+$/.test(document.querySelector('#hud-lv')?.textContent.trim() || ''),
      `lv=${document.querySelector('#hud-lv')?.textContent.trim()}`);
    check('badge level: pil XP tampil "angka/angka"',
      /^\d+\/\d+$/.test(document.querySelector('#hud-xp')?.textContent.trim() || ''),
      `xp=${document.querySelector('#hud-xp')?.textContent.trim()}`);

    // --- (4) Footer drawer di DOM ---
    check('footer drawer: .drawer-footer ada', !!document.querySelector('.drawer-footer'));
    check('footer drawer: berisi #drawer-version + #drawer-credits',
      !!document.querySelector('.drawer-footer #drawer-version') && !!document.querySelector('.drawer-footer #drawer-credits'));
    check('footer drawer: versi tampil "Parlementer"',
      (document.querySelector('#drawer-version')?.textContent || '').includes('Parlementer'));
    check('footer drawer: .drawer-footer saudara SETELAH #drawer-nav (di luar area scroll)',
      (() => { const kids = [...document.querySelectorAll('#drawer > *')]; const navI = kids.findIndex((el) => el.id === 'drawer-nav'); const footI = kids.findIndex((el) => el.classList.contains('drawer-footer')); return navI >= 0 && footI > navI; })());

    // --- (7) Drawer bisa di-collapse di desktop (bug #95) ---
    // JonMoxley (laptop Firefox): drawer tidak bisa ditutup di desktop,
    // tidak ada ikon menu — CSS >=900px menyembunyikan #btn-menu dan
    // .drawer-close, drawer jadi sidebar permanen tanpa jalan keluar.
    check('desktop: hamburger #btn-menu TIDAK disembunyikan CSS di >=900px',
      !css.includes('.drawer-close, #btn-menu { display: none; }'));
    check('desktop: aturan collapse ada (#app.drawer-collapsed 1 kolom)',
      css.includes('#app.drawer-collapsed { grid-template-columns: 1fr; }'));
    check('desktop: drawer collapse geser keluar (translateX(-105%))',
      css.includes('#app.drawer-collapsed .drawer { transform: translateX(-105%); }'));
    check('desktop: konten pindah ke kolom 1 saat collapse',
      css.includes('#app.drawer-collapsed #page { grid-column: 1; }'));
    // Perilaku: jsdom pretendToBeVisual lebar 1024 (>=900) → klik
    // hamburger toggle collapse dan tersimpan di localStorage.
    const appEl = document.querySelector('#app');
    const btnMenu = document.querySelector('#btn-menu');
    check('desktop: #btn-menu ada di DOM', !!btnMenu);
    btnMenu.click();
    await sleep(300);
    check('desktop: klik hamburger collapse drawer (class drawer-collapsed di #app)',
      appEl.classList.contains('drawer-collapsed'));
    check('desktop: collapse tersimpan di localStorage',
      dom.window.localStorage.getItem('parlementer_drawer_collapsed') === '1');
    btnMenu.click();
    await sleep(300);
    check('desktop: klik lagi membuka drawer (class hilang)',
      !appEl.classList.contains('drawer-collapsed'));
    check('desktop: localStorage ter-update (0)',
      dom.window.localStorage.getItem('parlementer_drawer_collapsed') === '0');

    // --- Fungsi utuh: pindah route dari drawer tetap jalan ---
    dom.window.location.hash = '#/ads';
    await sleep(1500);
    check('route #/ads dari drawer tetap render "Segera hadir"',
      (document.querySelector('#page')?.textContent || '').includes('Segera hadir'));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[drawer-redesign-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
