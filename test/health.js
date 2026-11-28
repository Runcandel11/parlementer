// Parlementer — tes endpoint kesehatan API (v5.7.27, inovasi backend Lane 1).
// Memverifikasi GET /api/health di src/api-core.js:
//   [1] menjawab 200 tanpa login (tanpa cookie/sesi) — endpoint publik;
//   [2] isi: { ok: true, version: '5.7.28', uptimeSeconds: bilangan ≥ 0,
//       db: 'ok' } — version sama dengan /api/world;
//   [3] TIDAK membocorkan data pemain/secret: hanya 4 kunci itu;
//   [4] idempotent: panggilan berulang tetap 200 + ok true;
//   [5] method lain ditolak: POST /api/health → 404 (hanya GET terdaftar).
// CATATAN: memakai http mentah (node:http) seperti test/compression.js,
// supaya header + status terlihat apa adanya (fetch Node menyembunyikan
// sebagian perilaku). Port + path DB lewat test/test-env.js agar aman
// jalan paralel antar lane (TEST_LANE).
// Jalankan: npm run test:health
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3475);
const DB_PATH = testDbPath('/tmp/parlementer-health.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '5.7.28';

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

  console.log('[health] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'health-test-secret' },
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

  // [1] + [2] GET /api/health tanpa login.
  const h1 = await rawReq('/api/health');
  check('GET /api/health tanpa login: 200', h1.status === 200, `status=${h1.status}`);
  let body = null;
  try { body = JSON.parse(h1.body.toString('utf8')); } catch {}
  check('GET /api/health: JSON valid + ok true', body !== null && body.ok === true, `ok=${body?.ok}`);
  check(`GET /api/health: version ${EXPECTED_VERSION}`, body !== null && body.version === EXPECTED_VERSION, `version=${body?.version}`);
  check('GET /api/health: db ok', body !== null && body.db === 'ok', `db=${body?.db}`);
  check('GET /api/health: uptimeSeconds bilangan ≥ 0', body !== null && Number.isInteger(body.uptimeSeconds) && body.uptimeSeconds >= 0, `uptimeSeconds=${body?.uptimeSeconds}`);

  // [2b] Version konsisten dengan /api/world.
  let world = null;
  try { world = JSON.parse((await rawReq('/api/world')).body.toString('utf8')); } catch {}
  check('GET /api/health: version sama dengan /api/world', body !== null && world !== null && body.version === world.version, `health=${body?.version} world=${world?.version}`);

  // [3] Hanya 4 kunci — tanpa data pemain/secret.
  const keys = body ? Object.keys(body).sort() : [];
  check('GET /api/health: hanya 4 kunci (ok, version, uptimeSeconds, db)', JSON.stringify(keys) === JSON.stringify(['db', 'ok', 'uptimeSeconds', 'version']), `keys=${keys.join(',')}`);

  // [4] Idempotent: panggilan kedua tetap 200 + ok.
  const h2 = await rawReq('/api/health');
  let body2 = null;
  try { body2 = JSON.parse(h2.body.toString('utf8')); } catch {}
  check('GET /api/health kedua: tetap 200 + ok true', h2.status === 200 && body2 !== null && body2.ok === true, `status=${h2.status} ok=${body2?.ok}`);

  // [5] Method lain ditolak.
  const post = await rawReq('/api/health', 'POST');
  check('POST /api/health: 404 (hanya GET terdaftar)', post.status === 404, `status=${post.status}`);

  console.log(`\n[health] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
