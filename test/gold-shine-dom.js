// Parlementer — tes DOM tombol primary datar (tema brand, 3 Des 2026).
// Pengganti tes kilau tombol emas (v6.0.13): sejak tema brand TanMalaka
// ("Early Modern Industrial") tombol primary adalah MARUN DATAR —
// kilau emas (pita sapuan goldShine, kilau atas ::before, gradasi
// 5 stop) SUDAH DICABUT dengan sengaja. Aturan kilau lama masih
// tersisa sebagai teks di file (seksi v7 tidak dihapus), tapi aturan
// EFEKTIF (kemunculan terakhir) di seksi brand menimpanya.
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.84;
//   (2) .btn-gold tetap position relative + overflow hidden;
//   (3) ::after EFEKTIF dimatikan (display none, tanpa goldShine);
//   (4) ::before EFEKTIF dimatikan (tanpa kilau atas putih);
//   (5) Tombol nonaktif + reduced-motion tetap aman;
//   (6) Perilaku tombol utuh: umpan balik tekan (scale .96 saat
//       :active) + hover marun gelap + latar marun datar (tanpa
//       gradasi emas, tanpa highlight inset putih).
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
const EXPECTED_VERSION = '7.0.96';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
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
    check('API /api/world: versi 7.0.96', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);

    // --- (2) .btn-gold tetap relatif + overflow hidden (struktur utuh) ---
    check('.btn-gold: position relative (jangkar ::after)',
      /\.btn-gold\s*\{[^}]*position:\s*relative;/.test(css));
    check('.btn-gold: overflow hidden (isi terpotong di dalam tombol)',
      /\.btn-gold\s*\{[^}]*overflow:\s*hidden;/.test(css));

    // --- (3) Pita kilau di ::after SUDAH DIMATIKAN (efektif) ---
    // Aturan dasar + v7 membawa struktur pita; seksi brand di akhir
    // CSS menimpanya dengan display: none. Nilai EFEKTIF = aturan
    // terakhir.
    const afterAll = [...css.matchAll(/\.btn-gold::after\s*\{([\s\S]*?)\}/g)];
    check('aturan .btn-gold::after ada', afterAll.length > 0);
    const afterLast = afterAll.length ? afterAll[afterAll.length - 1][1] : '';
    check('pita kilau: DIMATIKAN di aturan efektif (display none)',
      afterLast.includes('display: none;'));
    check('pita kilau: TIDAK ada lagi animasi goldShine (efektif)',
      !afterLast.includes('goldShine'));
    check('pita kilau: TIDAK ada lagi gradasi putih .38 (efektif)',
      !afterLast.includes('rgba(255,255,255,.38)'));

    // --- (4) Keyframes lama boleh tersisa tak terpakai, tapi TIDAK
    // dipakai lagi oleh aturan efektif tombol. ---
    check('keyframes goldShine TIDAK dipakai aturan efektif tombol',
      !afterLast.includes('goldShine'));

    // --- (5) Nonaktif + reduced motion ---
    check('tombol nonaktif tidak berkilau',
      css.includes('.btn-gold:disabled::after { animation: none; }'));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('reduced-motion: kilau dimatikan',
      rmAll.includes('.btn-gold::after { animation: none; }'));

    // --- (6) Perilaku tombol utuh, tampilan marun datar ---
    check('umpan balik tekan tetap ada (scale .96 saat :active)',
      css.includes(':active { transform: scale(.96); }'));
    check('tombol primary: latar marun datar (efektif)',
      /\.btn-gold\s*\{[^}]*background:\s*var\(--brand-maroon\);/.test(css));
    check('tombol primary: hover marun gelap (rust)',
      css.includes('.btn-gold:hover { background: var(--brand-rust);'));
    check('tombol primary: TANPA gradasi emas 5 stop (efektif)',
      !afterLast.includes('#ffe9a8') && !/\.btn-gold\s*\{[^}]*linear-gradient\(180deg, #ffe9a8/.test(css.split('EARLY MODERN INDUSTRIAL')[1] || ''));
    check('tombol primary: TANPA highlight dalam putih (efektif)',
      !/\.btn-gold\s*\{[^}]*inset 0 1px 0 rgba\(255,255,255/.test(css.split('EARLY MODERN INDUSTRIAL')[1] || ''));

    // --- (7) Kilau atas ::before SUDAH DIMATIKAN (efektif) ---
    // Aturan brand memakai selektor gabungan
    // ".btn-gold::before, .btn-gold::after { display: none; }" —
    // regex ::before biasa tidak cocok karena ada koma, jadi dicek
    // langsung teks aturan gabungannya (kemunculan terakhir
    // .btn-gold::before di file).
    const combinedIdx = css.indexOf('.btn-gold::before, .btn-gold::after { display: none; }');
    check('kilau atas ::before: DIMATIKAN di aturan efektif (display none)', combinedIdx !== -1);
    check('kilau atas: TIDAK ada aturan ::before lagi setelah penonaktifan',
      combinedIdx !== -1 && !css.slice(combinedIdx + 1).includes('.btn-gold::before {'));
  } finally {
    stop();
  }

  console.log(`[gold-shine-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
