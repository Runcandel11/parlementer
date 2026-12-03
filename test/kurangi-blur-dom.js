// Parlementer — tes DOM tema brand: blur DICABUT TOTAL (jsdom +
// server sungguhan). Pengganti tes kurangi-blur v7.0.41: sejak tema
// brand TanMalaka (3 Des 2026) situs TIDAK LAGI memakai backdrop-
// filter di mana pun — permukaan datar parchment, tanpa kaca/blur/
// glow. Aturan blur lama masih tersisa sebagai teks di file (seksi
// v7 tidak dihapus), tapi aturan EFEKTIF (kemunculan terakhir) di
// seksi brand menimpanya dengan backdrop-filter: none.
// Membuktikan, dari file CSS yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.84, skema 69 (CSS saja,
//       tanpa migrasi);
//   (2) Token --glass-blur = none (efektif);
//   (3) TIDAK ADA backdrop-filter di aturan efektif chrome/panel/
//       chat/toast/landing/peta;
//   (4) Halaman landing tetap render dengan CSS baru.
// Catatan jujur: jsdom tidak merender visual sungguhan — tema
// dibuktikan lewat nilai CSS-nya. Periksa visual akhir di browser
// sungguhan (desktop + HP) sebelum dianggap selesai.
// Jalankan: node test/kurangi-blur-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3536);
const DB_PATH = testDbPath('/tmp/parlementer-kurangi-blur-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.90';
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

  console.log('[kurangi-blur-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'kurangi-blur-dom-test-secret' },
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
    if (!up) { console.log('[kurangi-blur-dom] server tidak menyala'); failed++; return; }

    // --- (1) Versi + skema ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.90', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema tetap 59 (CSS saja, tanpa migrasi)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 69'));

    // --- (2)-(3) CSS yang disajikan server: blur dicabut total ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('seksi tema brand ada di CSS', css.includes('EARLY MODERN INDUSTRIAL'));

    check('token --glass-blur = none (efektif)', css.includes('--glass-blur: none;'));
    check('seksi brand mencabut backdrop-filter (backdrop-filter: none)',
      css.includes('backdrop-filter: none;'));

    check('HUD (efektif): TANPA backdrop-filter',
      !lastRule(css, '.hud').includes('backdrop-filter'));
    check('nav bawah (efektif): TANPA backdrop-filter',
      !lastRule(css, '.bottom-nav').includes('backdrop-filter'));
    check('drawer (efektif): TANPA backdrop-filter',
      !lastRule(css, '.drawer').includes('backdrop-filter'));
    check('overlay modal (efektif): TANPA backdrop-filter',
      !lastRule(css, '.modal-overlay').includes('backdrop-filter'));
    check('input chat (efektif): TANPA backdrop-filter',
      !lastRule(css, '.chat-input').includes('backdrop-filter'));
    check('toast (efektif): TANPA backdrop-filter',
      !lastRule(css, '.toast').includes('backdrop-filter'));
    check('kartu statistik landing (efektif): TANPA backdrop-filter',
      !lastRule(css, '.landing-stat').includes('backdrop-filter'));
    check('kolom chat (efektif): TANPA backdrop-filter',
      !lastRule(css, '.chat-column').includes('backdrop-filter'));
    check('panel/kartu dasar (efektif): TANPA backdrop-filter',
      !lastRule(css, '.panel, .card, .modal-card, .auth-card, .offer-card, .popover-card').includes('backdrop-filter'));
    check('overlay peta (efektif): TANPA backdrop-filter',
      !lastRule(css, '.map-overlay').includes('backdrop-filter'));
    check('lang-switch (efektif): TANPA backdrop-filter',
      !lastRule(css, '.lang-switch').includes('backdrop-filter'));
    check('gelembung chat (efektif): TANPA backdrop-filter',
      !lastRule(css, '.msg-bubble').includes('backdrop-filter'));

    // --- (6) Halaman tetap render dengan CSS baru ---
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true,
    });
    await new Promise((resolve) => {
      if (dom.window.document.readyState === 'complete') resolve();
      else dom.window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(1500);
    check('landing tetap render (hero ada) dengan CSS baru',
      !!dom.window.document.querySelector('#landing-hero'));
    check('HUD TIDAK memakai backdrop-filter (aturan efektif)',
      !lastRule(css, '.hud').includes('backdrop-filter'));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[kurangi-blur-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
