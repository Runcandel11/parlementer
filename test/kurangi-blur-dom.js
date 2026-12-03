// Parlementer — tes DOM kurangi blur kaca v7.0.41 (jsdom + server sungguhan).
// Membuktikan, dari file CSS yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.48, skema 60 (CSS saja,
//       tanpa migrasi);
//   (2) Kaca TIDAK dihapus: backdrop-filter masih ada di banyak tempat;
//   (3) TIDAK ADA blur() backdrop-filter yang melebihi 8px di seluruh
//       CSS (dulu 18/16/14/12/10px) — token --glass-blur dasar 16px ->
//       8px, override HP 10px -> 8px;
//   (4) saturate(...) dibiarkan apa adanya (1.4/1.35/1.3/1.25/1.2);
//   (5) Yang sudah <= 8px tidak diubah (map-overlay 8px, lang-switch 6px);
//   (6) Halaman landing tetap render dengan CSS baru.
// Catatan jujur: jsdom tidak merender visual sungguhan — "kaca"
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
const EXPECTED_VERSION = '7.0.80';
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
    check('API /api/world: versi 7.0.80', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema tetap 59 (CSS saja, tanpa migrasi)',
      fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 69'));

    // --- (2)-(5) CSS yang disajikan server ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);

    const backdropCount = (css.match(/backdrop-filter:/g) || []).length;
    check('kaca TIDAK dihapus: backdrop-filter masih ada di banyak tempat',
      backdropCount >= 10, `kemunculan=${backdropCount}`);

    const blurs = [...css.matchAll(/blur\(([\d.]+)px\)/g)].map((m) => parseFloat(m[1]));
    const maxBlur = blurs.length ? Math.max(...blurs) : 0;
    check('blur maksimum di seluruh CSS <= 8px', blurs.length > 0 && maxBlur <= 8,
      `jumlah=${blurs.length}, maks=${maxBlur}px`);
    check('tidak ada blur 9px-30px di CSS',
      !blurs.some((n) => n > 8 && n <= 30));

    check('token --glass-blur dasar: blur(8px) saturate(1.35)',
      css.includes('--glass-blur: blur(8px) saturate(1.35);'));
    check('token --glass-blur HP (<=560px): blur(8px) saturate(1.25)',
      css.includes('@media (max-width: 560px)') && css.includes('--glass-blur: blur(8px) saturate(1.25);'));

    check('HUD (efektif): blur(8px) saturate(1.4)',
      lastRule(css, '.hud').includes('backdrop-filter: blur(8px) saturate(1.4);'));
    check('nav bawah (efektif): blur(8px) saturate(1.4)',
      lastRule(css, '.bottom-nav').includes('backdrop-filter: blur(8px) saturate(1.4);'));
    check('drawer (efektif): blur(8px) saturate(1.4)',
      lastRule(css, '.drawer').includes('backdrop-filter: blur(8px) saturate(1.4);'));
    check('overlay modal tetap: blur(8px) saturate(1.2)',
      lastRule(css, '.modal-overlay').includes('backdrop-filter: blur(8px) saturate(1.2);'));
    check('input chat: blur(8px) saturate(1.3)',
      lastRule(css, '.chat-input').includes('backdrop-filter: blur(8px) saturate(1.3);'));
    check('toast: blur(8px) saturate(1.3)',
      lastRule(css, '.toast').includes('backdrop-filter: blur(8px) saturate(1.3);'));
    check('kartu statistik landing: blur(8px) saturate(1.3)',
      lastRule(css, '.landing-stat').includes('backdrop-filter: blur(8px) saturate(1.3);'));
    check('panel/kartu dasar: blur(8px)',
      css.includes('backdrop-filter: blur(8px);'));
    // lastRule('.map-overlay') tidak bisa dipakai: kemunculan TERAKHIR
    // selector itu ada di @media (.map-toolbar .map-overlay, tanpa blur).
    // Pakai aturan dasar (awal baris) sebagai gantinya.
    const mapOverlayBase = (css.match(/^\.map-overlay \{([^}]*)\}/m) || [])[1] || '';
    check('yang sudah <= 8px tidak diubah (map-overlay 8px, lang-switch 6px)',
      mapOverlayBase.includes('backdrop-filter: blur(8px);')
      && css.includes('.lang-switch {') && css.includes('backdrop-filter: blur(6px);'));
    check('saturate dibiarkan apa adanya (1.4/1.35/1.3/1.25/1.2 masih ada)',
      css.includes('saturate(1.4)') && css.includes('saturate(1.35)')
      && css.includes('saturate(1.3)') && css.includes('saturate(1.25)')
      && css.includes('saturate(1.2)'));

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
    check('HUD memakai backdrop-filter (kaca) di CSS',
      /\.hud \{[^}]*backdrop-filter/.test(css));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[kurangi-blur-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
