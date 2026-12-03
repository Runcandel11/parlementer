// Parlementer — tes DOM kilau tombol emas (v6.0.13, Lane 13).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.3;
//   (2) .btn-gold diposisikan relatif + overflow hidden supaya pita
//       kilau terpotong rapi di dalam tombol (pola shine sweep:
//       Shopify community + Effect.Labs "Shine Sweep");
//   (3) ::after membawa pita gradasi putih miring (105deg, 38% putih
//       sejak v7.0.0, lebar 45%, skewX -20deg) yang digerakkan pakai
//       transform (lapisan GPU, bukan left) — tidak memicu layout tiap
//       frame; ::before (baru v7) memberi kilau atas statis;
//   (4) Animasi goldShine 3.5s: sapuan masuk 0%→25% lalu istirahat
//   (4) Animasi goldShine 3.5s: sapuan masuk 0%→25% lalu istirahat
//       sampai 100%, jadi kilau terasa sesekali, bukan berkedip terus;
//   (5) Tombol nonaktif tidak berkilau; prefers-reduced-motion
//       mematikan kilau;
//   (6) Perilaku lama tombol emas tidak berubah: umpan balik tekan
//       (scale .96 saat :active) + bayangan hover tetap ada.
//   (7) v7.0.0 (UI overhaul): gradasi dasar jadi glass-gold 5 stop
//       (#ffe9a8 → #c08a2e) + highlight dalam (inset) + sapuan lebih
//       terang (.38). Aturan dasar lama MASIH ada di file CSS tapi
//       ditimpa seksi v7 di akhir file — tes ini menegaskan nilai
//       EFEKTIF (aturan terakhir), bukan nilai dasar yang sudah mati.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "kilau" dibuktikan lewat nilai CSS-nya (keyframes, durasi, aturan
// reduced-motion). Periksa visual akhir tetap di HP pemilik.
// Jalankan: node test/gold-shine-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-gold-shine-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.80';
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
    check('API /api/world: versi 7.0.80', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);

    // --- (2) .btn-gold siap menampung pita kilau ---
    check('.btn-gold: position relative (jangkar ::after)',
      /\.btn-gold\s*\{[^}]*position:\s*relative;/.test(css));
    check('.btn-gold: overflow hidden (pita terpotong di dalam tombol)',
      /\.btn-gold\s*\{[^}]*overflow:\s*hidden;/.test(css));

    // --- (3) Pita kilau di ::after ---
    // Aturan dasar membawa struktur pita; seksi v7 di akhir CSS hanya
    // menimpa background (alpha .28 → .38). Nilai EFEKTIF = aturan terakhir.
    const afterAll = [...css.matchAll(/\.btn-gold::after\s*\{([\s\S]*?)\}/g)];
    check('aturan .btn-gold::after ada', afterAll.length > 0);
    const afterBody = afterAll.length ? afterAll[0][1] : '';
    const afterLast = afterAll.length ? afterAll[afterAll.length - 1][1] : '';
    check('pita: gradasi 105deg transparan–putih 38%–transparan (v7, efektif)',
      afterLast.includes('linear-gradient(105deg, transparent, rgba(255,255,255,.38) 50%, transparent)'));
    check('pita: lebar 45% dari tombol', afterBody.includes('width: 45%;'));
    check('pita: miring skewX(-20deg)', afterBody.includes('skewX(-20deg)'));
    check('pita: pointer-events none (tidak menghalangi klik)',
      afterBody.includes('pointer-events: none;'));
    check('pita: digerakkan pakai transform (GPU), bukan left',
      afterBody.includes('transform: translateX(-220%) skewX(-20deg);') && !afterBody.includes('left: -'));
    check('pita: animasi goldShine 3.5s ease-in-out infinite',
      afterBody.includes('animation: goldShine 3.5s ease-in-out infinite;'));

    // --- (4) Keyframes: sapu 0%→25%, istirahat sampai 100% ---
    const kf = css.match(/@keyframes goldShine\s*\{([\s\S]*?)\n\}/);
    check('keyframes goldShine ada', !!kf);
    const kfBody = kf ? kf[1] : '';
    check('keyframes: 0% pita di luar kiri (-220%)',
      /0%\s*\{\s*transform:\s*translateX\(-220%\) skewX\(-20deg\);/.test(kfBody));
    check('keyframes: 25% pita sudah di luar kanan (480%)',
      /25%\s*\{\s*transform:\s*translateX\(480%\) skewX\(-20deg\);/.test(kfBody));
    check('keyframes: 100% tetap di kanan (istirahat, bukan balik)',
      /100%\s*\{\s*transform:\s*translateX\(480%\) skewX\(-20deg\);/.test(kfBody));

    // --- (5) Nonaktif + reduced motion ---
    check('tombol nonaktif tidak berkilau',
      css.includes('.btn-gold:disabled::after { animation: none; }'));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    const rmAll = rm.join('\n');
    check('reduced-motion: kilau dimatikan',
      rmAll.includes('.btn-gold::after { animation: none; }'));

    // --- (6) Perilaku lama tombol emas utuh ---
    check('umpan balik tekan tetap ada (scale .96 saat :active)',
      css.includes(':active { transform: scale(.96); }'));
    check('bayangan hover tombol emas v7 (lebih dalam + highlight)',
      css.includes('.btn-gold:hover {') &&
      css.includes('box-shadow: 0 10px 28px rgba(217,164,65,.55), inset 0 1px 0 rgba(255,255,255,.7), inset 0 -2px 0 rgba(120,80,10,.35);'));
    check('tombol emas v7: gradasi glass-gold 5 stop (efektif)',
      css.includes('background: linear-gradient(180deg, #ffe9a8 0%, #f7cd62 26%, #f2c14e 52%, #d9a441 78%, #c08a2e 100%);'));
    check('tombol emas v7: highlight dalam (inset) di bayangan',
      css.includes('inset 0 1px 0 rgba(255,255,255,.65)'));

    // --- (7) Kilau atas statis ::before (baru v7) ---
    const before = css.match(/\.btn-gold::before\s*\{([\s\S]*?)\}/);
    check('aturan .btn-gold::before ada (kilau atas v7)', !!before);
    const beforeBody = before ? before[1] : '';
    check('kilau atas: gradasi putih .55 → transparan',
      beforeBody.includes('linear-gradient(180deg, rgba(255,255,255,.55), rgba(255,255,255,0))'));
    check('kilau atas: tidak menghalangi klik (pointer-events none)',
      beforeBody.includes('pointer-events: none;'));
  } finally {
    stop();
  }

  console.log(`[gold-shine-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
