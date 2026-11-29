// Parlementer — tes DOM kilau tombol emas (v6.0.13, Lane 13).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 6.0.28;
//   (2) .btn-gold diposisikan relatif + overflow hidden supaya pita
//       kilau terpotong rapi di dalam tombol (pola shine sweep:
//       Shopify community + Effect.Labs "Shine Sweep");
//   (3) ::after membawa pita gradasi putih miring (105deg, 28% putih,
//       lebar 45%, skewX -20deg) yang digerakkan pakai transform
//       (lapisan GPU, bukan left) — tidak memicu layout tiap frame;
//   (4) Animasi goldShine 3.5s: sapuan masuk 0%→25% lalu istirahat
//       sampai 100%, jadi kilau terasa sesekali, bukan berkedip terus;
//   (5) Tombol nonaktif tidak berkilau; prefers-reduced-motion
//       mematikan kilau;
//   (6) Perilaku lama tombol emas tidak berubah: umpan balik tekan
//       (scale .96 saat :active) + bayangan hover tetap ada.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "kilau" dibuktikan lewat nilai CSS-nya (keyframes, durasi, aturan
// reduced-motion). Periksa visual akhir tetap di HP pemilik.
// Jalankan: node test/gold-shine-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3481;
const DB_PATH = '/tmp/parlementer-gold-shine-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.32';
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
    check('API /api/world: versi 6.0.32', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);

    // --- (2) .btn-gold siap menampung pita kilau ---
    check('.btn-gold: position relative (jangkar ::after)',
      /\.btn-gold\s*\{[^}]*position:\s*relative;/.test(css));
    check('.btn-gold: overflow hidden (pita terpotong di dalam tombol)',
      /\.btn-gold\s*\{[^}]*overflow:\s*hidden;/.test(css));

    // --- (3) Pita kilau di ::after ---
    const after = css.match(/\.btn-gold::after\s*\{([\s\S]*?)\}/);
    check('aturan .btn-gold::after ada', !!after);
    const afterBody = after ? after[1] : '';
    check('pita: gradasi 105deg transparan–putih 28%–transparan',
      afterBody.includes('linear-gradient(105deg, transparent, rgba(255,255,255,.28), transparent)'));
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
    check('bayangan hover tombol emas tetap ada',
      css.includes('.btn-gold:hover { box-shadow: 0 4px 18px rgba(217,164,65,.35); }'));
    check('warna tombol emas tidak berubah (gradasi gold-bright → gold)',
      css.includes('background: linear-gradient(180deg, var(--gold-bright), var(--gold));'));
  } finally {
    stop();
  }

  console.log(`[gold-shine-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
