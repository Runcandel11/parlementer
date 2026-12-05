// Parlementer — tes DOM tombol emas kembali (tema Dark Gold v8.0.0).
// Pengganti tes tombol marun datar (tema brand v7.0.88): sejak tema
// Dark Gold (4 Des 2026, perintah pemilik 10:20 WIB) tombol primary
// KEMBALI emas — gradasi 5 stop + kilau atas ::before + pita sapuan
// goldShine 3,5 dtk di ::after, persis seperti semula (v7).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 8.0.43;
//   (2) .btn-gold tetap position relative + overflow hidden;
//   (3) ::after EFEKTIF: pita sapuan goldShine AKTIF (bukan display none);
//   (4) ::before EFEKTIF: kilau atas putih AKTIF;
//   (5) Tombol nonaktif + reduced-motion tetap aman;
//   (6) Perilaku tombol utuh: umpan balik tekan (scale .96 saat
//       :active) + hover kilau emas + gradasi emas 5 stop + highlight
//       inset putih.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// tema dibuktikan lewat nilai CSS-nya. Periksa visual akhir tetap
// di HP pemilik.
// Jalankan: node test/gold-shine-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-gold-shine-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.43';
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[gold-shine-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'gold-shine-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[gold-shine-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.43', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);

    // --- (2) .btn-gold tetap relatif + overflow hidden (struktur utuh) ---
    check('.btn-gold: position relative (jangkar ::after)',
      /\.btn-gold\s*\{[^}]*position:\s*relative;/.test(css));
    check('.btn-gold: overflow hidden (isi terpotong di dalam tombol)',
      /\.btn-gold\s*\{[^}]*overflow:\s*hidden;/.test(css));

    // --- (3) Pita kilau di ::after AKTIF lagi (efektif) ---
    // Aturan dasar membawa struktur pita + animasi goldShine 3,5 dtk;
    // seksi v7 menimpa latarnya ke gradasi putih .38; seksi v8 TIDAK
    // mematikannya — jadi aturan efektif = pita menyapu (bukan none).
    const afterAll = [...css.matchAll(/\.btn-gold::after\s*\{([\s\S]*?)\}/g)];
    check('aturan .btn-gold::after ada', afterAll.length > 0);
    const afterLast = afterAll.length ? afterAll[afterAll.length - 1][1] : '';
    const afterFirst = afterAll.length ? afterAll[0][1] : '';
    check('pita kilau: TIDAK dimatikan (tanpa display none di aturan efektif)',
      !afterLast.includes('display: none;'));
    check('pita kilau: gradasi putih .38 (efektif, v7)',
      afterLast.includes('rgba(255,255,255,.38)'));
    check('pita kilau: animasi goldShine 3,5 dtk AKTIF (aturan dasar)',
      afterFirst.includes('animation: goldShine 3.5s'));
    check('keyframes goldShine ada di CSS',
      css.includes('@keyframes goldShine'));

    // --- (4) Kilau atas ::before AKTIF (efektif) ---
    const beforeLast = lastRule(css, '.btn-gold::before');
    check('kilau atas ::before: gradasi putih .55 (efektif, v7)',
      beforeLast.includes('rgba(255,255,255,.55)'));
    check('kilau atas ::before: TIDAK dimatikan (tanpa display none)',
      !beforeLast.includes('display: none;'));

    // --- (5) Nonaktif + reduced motion ---
    check('tombol nonaktif tidak berkilau',
      css.includes('.btn-gold:disabled::after { animation: none; }'));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('reduced-motion: kilau dimatikan',
      rmAll.includes('.btn-gold::after { animation: none; }'));

    // --- (6) Perilaku tombol utuh, tampilan EMAS (efektif) ---
    check('umpan balik tekan tetap ada (scale .96 saat :active)',
      css.includes(':active { transform: scale(.96); }'));
    check('tombol primary: gradasi emas 5 stop (efektif)',
      lastRule(css, '.btn-gold').includes('linear-gradient(180deg, #ffe9a8 0%, #f7cd62 26%, #f2c14e 52%, #d9a441 78%, #c08a2e 100%)'));
    check('tombol primary: highlight inset putih (efektif)',
      lastRule(css, '.btn-gold').includes('inset 0 1px 0 rgba(255,255,255,.65)'));
    check('tombol primary: teks gelap di atas emas (efektif)',
      lastRule(css, '.btn-gold').includes('color: var(--gold-ink);'));
    check('tombol primary: hover kilau emas (efektif)',
      lastRule(css, '.btn-gold:hover').includes('rgba(217,164,65,.55)'));
  } finally {
    stop();
  }

  console.log(`[gold-shine-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
