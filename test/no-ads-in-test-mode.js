// Parlementer — tes penjaga: TIDAK ADA skrip/host iklan di mana pun.
// Dulu (v6.0.7–6.0.25): tag iklan di-strip dari sajian tes supaya jsdom
// tidak crash; tes ini menjaga strip itu. Sejak 29 Nov 2026 (perintah
// pemilik): SELURUH sistem iklan dihapus dari game (banner bocor ke
// semua halaman), jadi tidak ada lagi yang perlu di-strip — tes ini kini
// membuktikan ketidakhadiran total:
//   [1] sajian GET / + SPA fallback TIDAK mengandung host/zona iklan;
//   [2] file di disk (public/js/app.js, public/index.html, src/app.js,
//       src/api-core.js, public/js/guide-data.js) TIDAK mengandung
//       host/zona iklan; public/sw_2_gy1q.js (SW Monetag) TIDAK ada;
//   [3] aset lain tetap jalan: /js/app.js 200, /api/world versi 6.0.34.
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
const EXPECTED_VERSION = '6.0.34';
const AD_HOSTS = ['nap5k.com', 'quge5.com', 'al5sm.com', '5gvci.com', 'jhnwr.com', 'my.rtmark.net', 'api.adinplay.com'];
const AD_ZONES = ['12375708', '12375573', '12375605', '317348'];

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

  // [1] Sajian GET / + SPA fallback bersih dari host/zona iklan.
  const served = await (await fetch(BASE + '/')).text();
  for (const h of [...AD_HOSTS, ...AD_ZONES]) {
    check(`GET / tidak mengandung ${h}`, !served.includes(h));
  }
  check('GET / tidak mengandung adsbygoogle', !served.includes('adsbygoogle'));
  check('GET / tidak mengandung meta Monetag', !served.includes('name="monetag"'));
  check('GET / tetap HTML lengkap (mengandung id="app")', served.includes('id="app"'));
  check('GET / tetap memuat /js/app.js', served.includes('/js/app.js'));

  const fallback = await (await fetch(BASE + '/rute-tidak-ada-xyz')).text();
  for (const h of [...AD_HOSTS, ...AD_ZONES]) {
    check(`GET /rute-tidak-ada-xyz tidak mengandung ${h}`, !fallback.includes(h));
  }

  // [2] File di disk bersih dari host/zona iklan.
  const diskFiles = [
    ['public/js/app.js', fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8')],
    ['public/index.html', fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')],
    ['src/app.js', fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8')],
    ['src/api-core.js', fs.readFileSync(path.join(ROOT, 'src', 'api-core.js'), 'utf8')],
    ['public/js/guide-data.js', fs.readFileSync(path.join(ROOT, 'public', 'js', 'guide-data.js'), 'utf8')],
  ];
  for (const [name, content] of diskFiles) {
    for (const h of [...AD_HOSTS, ...AD_ZONES]) {
      check(`${name} di disk TIDAK mengandung ${h}`, !content.includes(h));
    }
    check(`${name} di disk TIDAK mengandung adsbygoogle`, !content.includes('adsbygoogle'));
  }
  // Kata "Monetag" (nama layanan) hanya boleh muncul sebagai catatan
  // penghapusan di komentar server — TIDAK di klien/index/CSP.
  for (const [name, content] of diskFiles.slice(0, 3)) {
    check(`${name} di disk TIDAK mengandung kata Monetag`, !content.includes('Monetag'));
  }
  check('public/sw_2_gy1q.js (SW Monetag) TIDAK ada di repo',
    !fs.existsSync(path.join(ROOT, 'public', 'sw_2_gy1q.js')));

  // [3] Aset lain tetap jalan.
  const appJs = await fetch(BASE + '/js/app.js');
  check('GET /js/app.js tetap 200', appJs.status === 200, `status=${appJs.status}`);
  const appJsText = await appJs.text();
  for (const h of [...AD_HOSTS, ...AD_ZONES]) {
    check(`GET /js/app.js tidak mengandung ${h}`, !appJsText.includes(h));
  }

  console.log(`\n[no-ads-in-test-mode] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
