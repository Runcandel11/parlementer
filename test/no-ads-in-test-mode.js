// Parlementer — tes penjaga: skrip iklan eksternal tidak disajikan di mode tes.
// Latar: tag Monetag (nap5k.com dkk.) melempar uncaught TypeError di jsdom
// dan membunuh proses node (exit 1) — CI DOM shard merah deterministik
// sejak tag 12375708 masuk master (29 Nov 2026). Perbaikan: src/app.js
// men-strip <script> Monetag dari index.html HANYA saat server jalan tanpa
// DATABASE_URL (mode SQLite = tes + lokal); produksi (Postgres) tidak kena.
// Tes ini membuktikan dua arah:
//   [1] sajian GET / dari server tes TIDAK mengandung host Monetag;
//   [2] file public/index.html di disk TETAP mengandung semua tag Monetag
//       (perbaikan tidak boleh "menyelesaikan" masalah dengan menghapus tag);
//   [3] hanya skrip iklan yang hilang — app.js + /api/world tetap jalan.
// Jalankan: npm run test:no-ads
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3475);
const DB_PATH = testDbPath('/tmp/parlementer-no-ads.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.7';
const AD_HOSTS = ['nap5k.com', 'quge5.com', 'al5sm.com', '5gvci.com'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[no-ads-in-test-mode] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'no-ads-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  process.on('exit', stop);

  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    await sleep(500);
    try { const r = await fetch(BASE + '/api/world'); ready = r.ok; } catch {}
  }
  check('Server menyala & /api/world merespons', ready);
  if (!ready) process.exit(1);
  const world = await (await fetch(BASE + '/api/world')).json();
  check(`Versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

  // [1] Sajian GET / bersih dari host Monetag.
  const served = await (await fetch(BASE + '/')).text();
  for (const h of AD_HOSTS) {
    check(`GET / tidak mengandung ${h}`, !served.includes(h));
  }
  check('GET / tidak mengandung tag <script> Monetag (src maupun inline loader)',
    !/<script\b[^>]*>[\s\S]*?(nap5k\.com|quge5\.com|al5sm\.com|5gvci\.com)[\s\S]*?<\/script\s*>/i.test(served));
  check('GET / tetap HTML lengkap (mengandung id="app")', served.includes('id="app"'));
  check('GET / tetap memuat /js/app.js', served.includes('/js/app.js'));

  // [1b] Jalur SPA fallback juga bersih (path tak dikenal → index.html).
  const fallback = await (await fetch(BASE + '/rute-tidak-ada-xyz')).text();
  for (const h of AD_HOSTS) {
    check(`GET /rute-tidak-ada-xyz tidak mengandung ${h}`, !fallback.includes(h));
  }

  // [2] File di disk TETAP berisi semua tag (jangan "perbaiki" dengan menghapus).
  const onDisk = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  for (const h of AD_HOSTS) {
    check(`public/index.html di disk tetap mengandung ${h}`, onDisk.includes(h));
  }
  check('public/index.html di disk tetap mengandung meta verifikasi Monetag',
    onDisk.includes('name="monetag"'));

  // [3] Aset lain tidak ikut ter-strip.
  const appJs = await fetch(BASE + '/js/app.js');
  check('GET /js/app.js tetap 200', appJs.status === 200, `status=${appJs.status}`);

  console.log(`\n[no-ads-in-test-mode] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
