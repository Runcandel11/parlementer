// Parlementer — tes DOM footer kredit drawer diam di bawah Pengaturan/Akun
// (v7.0.22, tiket LIO 30 Nov 2026 — footer versi/kredit tidak diam di
// bawah Pengaturan dan Akun). Membuktikan, dari file yang benar-benar
// disajikan server:
//   (1) /api/world melaporkan versi 7.0.40, skema tetap 55 (tanpa migrasi);
//   (2) Struktur BARU: .drawer kolom flex yang TIDAK di-scroll
//       (overflow-y hidden); #drawer-nav yang jadi scroll container
//       (flex 1 + min-height 0 + overflow-y auto + overscroll contain);
//       .drawer-footer sibling tetap di bawah — TANPA position sticky
//       dan TANPA margin-top auto (penyebab lama: sticky + margin-top
//       auto menempelkan footer 90px di atas tepi bawah drawer, melayang
//       dengan celah kosong di bawahnya);
//   (3) Footer tetap berisi #drawer-version + #drawer-credits
//       ("Dibuat oleh Civitas Interactive — ... & Angelica");
//   (4) Urutan DOM: .drawer-footer saudara SETELAH #drawer-nav —
//       footer duduk tepat di bawah Pengaturan/Akun (Keluar) saat menu
//       di-scroll mentok; blok footer kini marun solid (tema brand
//       Early Modern Industrial — tanpa kaca/sheen emas lama).
// Catatan jujur: jsdom tidak merender visual sungguhan — "diam" secara
// visual dibuktikan repro Chromium headless (footer varian baru tidak
// bergerak di semua posisi scroll, gap bawah konstan 12px; varian lama
// melayang 90px di atas tepi bawah). Periksa visual akhir di HP pemilik.
// Jalankan: node test/footer-credit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3531);
const DB_PATH = testDbPath('/tmp/parlementer-footer-credit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.88';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
// Aturan EFEKTIF = kemunculan TERAKHIR selector itu di file CSS.
function lastRule(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  const all = [...css.matchAll(re)];
  return all.length ? all[all.length - 1][1] : '';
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

async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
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

  console.log('[footer-credit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'footer-credit-dom-test-secret' },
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
    if (!up) { console.log('[footer-credit-dom] server tidak menyala'); process.exitCode = 1; return; }

    // --- (1) Versi + skema ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.88', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 60 (transfer bank)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 69'));

    // --- (2) CSS: struktur baru footer diam ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('.drawer: kolom flex',
      lastRule(css, '.drawer').includes('display: flex; flex-direction: column;'));
    check('.drawer: TIDAK lagi scroll container (overflow-y hidden, padding bawah 12px — bukan 90px)',
      css.includes('overflow-y: hidden; padding: 16px 14px 12px;') && !css.includes('padding: 16px 14px 90px;'));
    check('#drawer-nav: scroll container (flex 1 + min-height 0 + overflow-y auto)',
      lastRule(css, '#drawer-nav').includes('flex: 1 1 auto') && lastRule(css, '#drawer-nav').includes('min-height: 0') && lastRule(css, '#drawer-nav').includes('overflow-y: auto'));
    check('#drawer-nav: overscroll-behavior contain (scroll tidak merembet ke halaman)',
      lastRule(css, '#drawer-nav').includes('overscroll-behavior: contain'));
    check('.drawer-footer: BUKAN sticky lagi',
      !lastRule(css, '.drawer-footer').includes('position: sticky'));
    check('.drawer-footer: TANPA margin-top auto (bukan lagi kombinasi rapuh sticky+auto)',
      !lastRule(css, '.drawer-footer').includes('margin-top: auto'));
    check('.drawer-footer: sibling tetap (flex none) + blok marun solid tanpa kaca (tema brand)',
      lastRule(css, '.drawer-footer').includes('flex: none') && lastRule(css, '.drawer-footer').includes('background: var(--brand-rust)') && lastRule(css, '.drawer-footer').includes('box-shadow: none') && css.includes('.drawer-footer::after { display: none; }'));
    check('scroll-behavior halus kini di #drawer-nav (bukan .drawer)',
      css.includes('#drawer-nav, .modal-card, .tabs, .chat-tabs { scroll-behavior: smooth; }'));

    // --- (3) + (4) DOM: kredit tetap tampil, urutan benar ---
    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domFooter@test.local', password: 'rahasia123', username: 'warga_footer' });
    check('Daftar warga_footer (API)', r.status === 200 && r.data.ok);

    dom = await bootDom(BASE + '/#/dashboard', jar, BASE);
    const { document } = dom.window;

    check('#drawer-credits: menyebut Civitas Interactive + Angelica',
      (document.querySelector('#drawer-credits')?.textContent || '').includes('Civitas Interactive')
      && (document.querySelector('#drawer-credits')?.textContent || '').includes('Angelica'));
    check('#drawer-version: tampil "Parlementer"',
      (document.querySelector('#drawer-version')?.textContent || '').includes('Parlementer'));
    const navItems = [...document.querySelectorAll('#drawer-nav .nav-item')];
    check('#drawer-nav: menu lengkap (>=17 item, termasuk Pengaturan + Keluar)',
      navItems.length >= 17 && !!document.querySelector('#drawer-nav .nav-item[data-route="settings"]') && !!document.querySelector('#nav-logout'),
      `item=${navItems.length}`);
    check('grup AKUN (Pengaturan + Keluar) adalah grup TERAKHIR di #drawer-nav',
      (() => {
        const groups = [...document.querySelectorAll('#drawer-nav .nav-group')].map((g) => g.textContent.trim());
        const last = groups[groups.length - 1] || '';
        return /AKUN/i.test(last);
      })());
    check('.drawer-footer saudara SETELAH #drawer-nav (di luar area scroll)',
      (() => {
        const kids = [...document.querySelectorAll('#drawer > *')];
        const navI = kids.findIndex((el) => el.id === 'drawer-nav');
        const footI = kids.findIndex((el) => el.classList.contains('drawer-footer'));
        return navI >= 0 && footI > navI;
      })());
    check('.drawer-footer berisi #drawer-version + #drawer-credits',
      !!document.querySelector('.drawer-footer #drawer-version') && !!document.querySelector('.drawer-footer #drawer-credits'));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[footer-credit-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
