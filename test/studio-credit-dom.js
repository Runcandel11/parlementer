// Parlementer — tes DOM nama studio "Civitas Interactive" (v7.0.18, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) ketiga baris kredit menampilkan nama studio "Civitas Interactive":
//       hero landing (#landing-credits), footer landing
//       (.landing-footer-credits), dan drawer (#drawer-credits);
//   (3) kredit orangnya TIDAK berubah: tetap Khalid Talal Muhammad Zain
//       Al-Ghunaim (CEO & Pengembang) & Angelica (Asisten Developer);
//   (4) label versi tetap "Parlementer v7.0.40" (nama studio tidak
//       diduplikasi ke baris versi — baris kredit di sebelahnya sudah
//       menyebut studio);
//   (5) kunci i18n landing.credits (id + en) menyebut Civitas Interactive,
//       dan TIDAK ada "ANIMORA" di kredit mana pun (ANIMORA Studio adalah
//       studio game lain milik pemilik — jangan dipakai di Parlementer).
// Jalankan: node test/studio-credit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3522);
const DB_PATH = testDbPath('/tmp/parlementer-studio-credit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.65';
const STUDIO = 'Civitas Interactive';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function bootDom(url) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = (u, o) => fetch(typeof u === 'string' && u.startsWith('/') ? BASE + u : u, o);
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

  console.log('[studio-credit-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'studio-credit-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[studio-credit-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.65', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- HTML statis: ketiga baris kredit mengandung nama studio ---
    const html = await (await fetch(BASE + '/')).text();
    check('HTML statis: #landing-credits menyebut Civitas Interactive', html.includes('id="landing-credits"') && html.includes(STUDIO));
    check('HTML statis: .landing-footer-credits menyebut Civitas Interactive', html.includes('landing-footer-credits') && html.includes(STUDIO));
    check('HTML statis: #drawer-credits menyebut Civitas Interactive', html.includes('id="drawer-credits"') && html.includes(STUDIO));
    check('HTML statis: tidak ada ANIMORA di halaman (bukan studio Parlementer)', !html.includes('ANIMORA'));

    // --- Kunci i18n (id + en) ---
    const i18nSrc = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf-8');
    check('i18n id: landing.credits menyebut Civitas Interactive', i18nSrc.includes(`'landing.credits': 'Dibuat oleh ${STUDIO} — Khalid Talal Muhammad Zain Al-Ghunaim (CEO & Pengembang) & Angelica (Asisten Developer)'`));
    check('i18n en: landing.credits menyebut Civitas Interactive', i18nSrc.includes(`'landing.credits': 'Created by ${STUDIO} — Khalid Talal Muhammad Zain Al-Ghunaim (CEO & Developer) & Angelica (Assistant Developer)'`));

    // --- Render jsdom (tamu): kredit ter-render dari i18n + HTML ---
    dom = await bootDom(BASE + '/');
    const { document } = dom.window;
    const heroCredits = document.querySelector('#landing-credits')?.textContent || '';
    check('tamu: #landing-credits ter-render menyebut Civitas Interactive', heroCredits.includes(STUDIO), heroCredits);
    check('tamu: #landing-credits tetap menyebut Khalid CEO & Pengembang', heroCredits.includes('Khalid Talal Muhammad Zain Al-Ghunaim') && heroCredits.includes('CEO & Pengembang'), heroCredits);
    check('tamu: #landing-credits tetap menyebut Angelica Asisten Developer', heroCredits.includes('Angelica') && heroCredits.includes('Asisten Developer'), heroCredits);
    const footerCredits = document.querySelector('.landing-footer-credits')?.textContent || '';
    check('tamu: .landing-footer-credits menyebut Civitas Interactive + Khalid', footerCredits.includes(STUDIO) && footerCredits.includes('Khalid Talal Muhammad Zain Al-Ghunaim'), footerCredits);
    const drawerCredits = document.querySelector('#drawer-credits')?.textContent || '';
    check('tamu: #drawer-credits menyebut Civitas Interactive + Angelica', drawerCredits.includes(STUDIO) && drawerCredits.includes('Angelica'), drawerCredits);
    check('tamu: #landing-version tetap "Parlementer v7.0.40" (tanpa duplikasi studio)', (document.querySelector('#landing-version')?.textContent || '') === 'Parlementer v' + EXPECTED_VERSION, document.querySelector('#landing-version')?.textContent);
  } catch (e) {
    console.log('[studio-credit-dom] ERROR:', e?.stack || e);
    process.exitCode = 1;
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[studio-credit-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
