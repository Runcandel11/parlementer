// Parlementer — tes header Cache-Control: no-store di semua respons API
// (v8.0.60, poles backend Lane 1; state game berubah tiap detik, jadi
// GET /api/* tidak boleh di-cache browser/proxy secara heuristik).
// Memverifikasi:
//   [1] GET /api/world 200 membawa Cache-Control: no-store;
//   [2] GET /api/health 200 membawa Cache-Control: no-store;
//   [3] endpoint API tak dikenal (404 JSON) tetap membawa no-store;
//   [4] POST /api/auth/login (gagal, tanpa akun) membawa no-store;
//   [5] respons BUKAN API — halaman / — TIDAK membawa no-store
//       (Cache-Control-nya public, max-age=0);
//   [6] aset statis /js/app.js TIDAK membawa no-store
//       (stale-while-revalidate, bukan no-store);
//   [7] regresi: X-Request-Id v8.0.59 tetap ada di respons API.
// CATATAN: memakai http mentah (node:http) seperti
// test/rate-limit-retry-after.js, supaya header terlihat apa adanya.
// Jalankan: npm run test:api-no-store
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3573);
const DB_PATH = testDbPath('/tmp/parlementer-api-no-store.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.60';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah (JSON + header tambahan opsional) — header terlihat
// apa adanya.
function rawReq(p, method = 'GET', body = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(BASE + p, {
      method,
      headers: {
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
        ...extraHeaders,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const json = (r) => { try { return JSON.parse(r.text); } catch { return {}; } };
const cc = (r) => r.headers['cache-control'] || '';

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[api-no-store] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'api-no-store-test-secret' },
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
  const world = json(await rawReq('/api/world'));
  check('Versi server = ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

  // --- [1] GET /api/world membawa no-store ---
  const w = await rawReq('/api/world');
  check('GET /api/world 200', w.status === 200, `status=${w.status}`);
  check('GET /api/world membawa Cache-Control: no-store', cc(w) === 'no-store', `Cache-Control=${cc(w)}`);

  // --- [2] GET /api/health membawa no-store ---
  const h = await rawReq('/api/health');
  check('GET /api/health 200', h.status === 200, `status=${h.status}`);
  check('GET /api/health membawa Cache-Control: no-store', cc(h) === 'no-store', `Cache-Control=${cc(h)}`);

  // --- [3] 404 API tetap membawa no-store ---
  const nf = await rawReq('/api/endpoint-tidak-ada');
  check('GET /api/endpoint-tidak-ada 404', nf.status === 404, `status=${nf.status}`);
  check('404 API membawa Cache-Control: no-store', cc(nf) === 'no-store', `Cache-Control=${cc(nf)}`);

  // --- [4] POST API (login gagal) membawa no-store ---
  const login = await rawReq('/api/auth/login', 'POST', { email: 'tidak-ada@test.local', password: 'rahasia123' });
  check('POST /api/auth/login akun tak dikenal bukan 200', login.status !== 200, `status=${login.status}`);
  check('POST /api/auth/login membawa Cache-Control: no-store', cc(login) === 'no-store', `Cache-Control=${cc(login)}`);

  // --- [5] Halaman / TIDAK membawa no-store ---
  const home = await rawReq('/');
  check('GET / 200 (halaman)', home.status === 200, `status=${home.status}`);
  check('Halaman / TIDAK membawa no-store', cc(home) !== 'no-store', `Cache-Control=${cc(home)}`);
  check('Halaman / tetap public, max-age=0', cc(home).includes('public, max-age=0'), `Cache-Control=${cc(home)}`);

  // --- [6] Aset statis TIDAK membawa no-store ---
  const appJs = await rawReq('/js/app.js');
  check('GET /js/app.js 200', appJs.status === 200, `status=${appJs.status}`);
  check('app.js TIDAK membawa no-store', cc(appJs) !== 'no-store', `Cache-Control=${cc(appJs)}`);
  check('app.js tetap stale-while-revalidate', cc(appJs).includes('stale-while-revalidate=86400'), `Cache-Control=${cc(appJs)}`);

  // --- [7] Regresi: X-Request-Id tetap ada di respons API ---
  check('GET /api/world tetap membawa X-Request-Id', typeof w.headers['x-request-id'] === 'string' && w.headers['x-request-id'].length > 0, `id=${w.headers['x-request-id']}`);

  console.log(`\n[api-no-store] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
