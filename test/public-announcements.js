// Parlementer — tes kabar publik API (v8.0.21, inovasi backend Lane 1;
// dihidupkan kembali dari v6.0.2 yang hilang saat reset 15 lane 5 Des 2026).
// Memverifikasi GET /api/public/announcements di src/api-core.js:
//   [1] menjawab 200 tanpa login (tanpa cookie/sesi) — endpoint publik;
//   [2] isi: { announcements: [...], total } — total = jumlah pengumuman
//       di tabel; tiap item HANYA { id, num, title, body, created_at }
//       (tanpa created_by / status baca / data pemain);
//   [3] nomor Update #N stabil: item terbaru punya num == total, nomor
//       turun berurutan (2, 1, ...) — penomoran dihitung dari SELURUH
//       tabel, bukan dinomori ulang per halaman (?limit=1 tetap num
//       global);
//   [4] ?limit= dibatasi 1..50 (default 10; tak valid → 10);
//   [5] idempotent: panggilan berulang hasil sama;
//   [6] method lain ditolak: POST /api/public/announcements → 404.
// CATATAN: memakai http mentah (node:http) seperti test/health.js,
// supaya header + status terlihat apa adanya. Port + path DB lewat
// test/test-env.js agar aman jalan paralel antar lane (TEST_LANE).
// Jalankan: npm run test:public-announcements
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3474);
const DB_PATH = testDbPath('/tmp/parlementer-public-announcements.db');
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah (tanpa cookie, tanpa auth).
function rawReq(p, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + p, { method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[public-announcements] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'public-announcements-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  process.on('exit', stop);

  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    await sleep(500);
    try { const r = await fetch(BASE + '/api/world'); ready = r.ok; } catch {}
  }
  check('Server menyala & /api/world merespons', ready);
  if (!ready) { console.log(serverLog); process.exit(1); }

  // [1] + [2] GET tanpa login.
  const r1 = await rawReq('/api/public/announcements');
  check('GET /api/public/announcements tanpa login: 200', r1.status === 200, `status=${r1.status}`);
  let body = null;
  try { body = JSON.parse(r1.body.toString('utf8')); } catch {}
  check('GET /api/public/announcements: JSON valid', body !== null);
  check('GET /api/public/announcements: announcements array', body !== null && Array.isArray(body.announcements), `type=${typeof body?.announcements}`);
  // DB baru di-seed pengumuman (Update Tahap 4 + Tahap 5).
  check('GET /api/public/announcements: total >= 1 (seed)', body !== null && Number.isInteger(body.total) && body.total >= 1, `total=${body?.total}`);
  check('GET /api/public/announcements: isi lengkap (panjang == min(total, 10))', body !== null && body.announcements.length === Math.min(body.total, 10), `len=${body?.announcements.length} total=${body?.total}`);

  // [2b] Bentuk tiap item — hanya 5 kunci, tanpa data pemain/secret.
  const first = body?.announcements?.[0] || null;
  const keys = first ? Object.keys(first).sort() : [];
  check('Item pengumuman: hanya 5 kunci (body, created_at, id, num, title)', JSON.stringify(keys) === JSON.stringify(['body', 'created_at', 'id', 'num', 'title']), `keys=${keys.join(',')}`);
  check('Item pengumuman: title + body string tak kosong', first !== null && typeof first.title === 'string' && first.title.length > 0 && typeof first.body === 'string' && first.body.length > 0, `title=${first?.title}`);
  check('Item pengumuman: created_at bilangan > 0', first !== null && Number.isInteger(first.created_at) && first.created_at > 0, `created_at=${first?.created_at}`);

  // [3] Nomor stabil: terbaru num == total, turun berurutan, terbaru dulu.
  const nums = body !== null ? body.announcements.map((a) => a.num) : [];
  check('Penomoran: item terbaru num == total', nums.length > 0 && nums[0] === body.total, `num[0]=${nums[0]} total=${body?.total}`);
  const descending = nums.every((n, i) => i === 0 || n === nums[i - 1] - 1);
  check('Penomoran: turun berurutan 1 per 1', descending, `nums=${nums.join(',')}`);
  const times = body !== null ? body.announcements.map((a) => a.created_at) : [];
  const timeDesc = times.every((t, i) => i === 0 || t <= times[i - 1]);
  check('Urutan: terbaru dulu (created_at menurun)', timeDesc, `created_at=${times.join(',')}`);

  // [4] ?limit=1 → tepat 1 item, num tetap global (bukan 1).
  let lim1 = null;
  try { lim1 = JSON.parse((await rawReq('/api/public/announcements?limit=1')).body.toString('utf8')); } catch {}
  check('?limit=1: tepat 1 item', lim1 !== null && lim1.announcements.length === 1, `len=${lim1?.announcements.length}`);
  check('?limit=1: num tetap global (== total)', lim1 !== null && lim1.announcements[0]?.num === lim1.total, `num=${lim1?.announcements[0]?.num} total=${lim1?.total}`);
  check('?limit=1: total tetap sama', lim1 !== null && lim1.total === body.total, `total=${lim1?.total}`);

  // ?limit=999 → dipotong 50 (panjang <= 50, total tidak berubah).
  let limBig = null;
  try { limBig = JSON.parse((await rawReq('/api/public/announcements?limit=999')).body.toString('utf8')); } catch {}
  check('?limit=999: panjang <= 50', limBig !== null && limBig.announcements.length <= 50, `len=${limBig?.announcements.length}`);
  check('?limit=999: total tetap sama', limBig !== null && limBig.total === body.total, `total=${limBig?.total}`);

  // ?limit=abc → default 10 (panjang == min(total, 10)).
  let limBad = null;
  try { limBad = JSON.parse((await rawReq('/api/public/announcements?limit=abc')).body.toString('utf8')); } catch {}
  check('?limit=abc: fallback default (panjang == min(total, 10))', limBad !== null && limBad.announcements.length === Math.min(limBad.total, 10), `len=${limBad?.announcements.length}`);

  // [5] Idempotent: panggilan kedua hasil sama.
  const r2 = await rawReq('/api/public/announcements');
  let body2 = null;
  try { body2 = JSON.parse(r2.body.toString('utf8')); } catch {}
  check('GET kedua: tetap 200 + total sama + judul pertama sama', r2.status === 200 && body2 !== null && body2.total === body.total && body2.announcements[0]?.title === body.announcements[0]?.title, `status=${r2.status} total=${body2?.total}`);

  // [6] Method lain ditolak.
  const post = await rawReq('/api/public/announcements', 'POST');
  check('POST /api/public/announcements: 404 (hanya GET terdaftar)', post.status === 404, `status=${post.status}`);

  console.log(`\n[public-announcements] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
