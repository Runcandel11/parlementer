// Parlementer — tes header X-Response-Time di semua respons API
// (v8.0.73, poles backend Lane 1; waktu proses server per request,
// supaya laporan "API lemot" bisa didiagnosis tanpa menebak dari log).
// Memverifikasi:
//   [1] GET /api/world 200 membawa X-Response-Time format "<ms>ms";
//   [2] GET /api/health 200 membawa X-Response-Time yang valid;
//   [3] endpoint API tak dikenal (404 JSON) tetap membawa header;
//   [4] POST /api/auth/login (gagal, tanpa akun) membawa header;
//   [5] respons BUKAN API — halaman / — TIDAK membawa header;
//   [6] aset statis /js/app.js TIDAK membawa header;
//   [7] regresi: X-Request-Id v8.0.59 + Cache-Control: no-store v8.0.60
//       tetap ada di respons API;
//   [8] dua request berurutan sama-sama membawa nilai yang valid.
// CATATAN: memakai http mentah (node:http) seperti
// test/api-no-store.js, supaya header terlihat apa adanya.
// Jalankan: npm run test:response-time
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3575);
const DB_PATH = testDbPath('/tmp/parlementer-response-time.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.73';
const RT_RE = /^\d+\.\d{3}ms$/;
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
const rt = (r) => r.headers['x-response-time'] || '';
// Nilai valid: format "<ms>ms" 3 desimal, angka >= 0 dan < 10 detik
// (batas longgar — request lokal normal jauh di bawah 1 detik).
const rtValid = (r) => {
  const v = rt(r);
  if (!RT_RE.test(v)) return false;
  const n = parseFloat(v);
  return Number.isFinite(n) && n >= 0 && n < 10000;
};

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[response-time] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'response-time-test-secret' },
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

  // --- [1] GET /api/world membawa X-Response-Time valid ---
  const w = await rawReq('/api/world');
  check('GET /api/world 200', w.status === 200, `status=${w.status}`);
  check('GET /api/world membawa X-Response-Time', rt(w).length > 0, `X-Response-Time=${rt(w)}`);
  check('Nilai X-Response-Time valid (format + rentang)', rtValid(w), `X-Response-Time=${rt(w)}`);

  // --- [2] GET /api/health membawa X-Response-Time valid ---
  const h = await rawReq('/api/health');
  check('GET /api/health 200', h.status === 200, `status=${h.status}`);
  check('GET /api/health membawa X-Response-Time', rt(h).length > 0, `X-Response-Time=${rt(h)}`);
  check('Nilai X-Response-Time /api/health valid', rtValid(h), `X-Response-Time=${rt(h)}`);

  // --- [3] 404 API tetap membawa header ---
  const nf = await rawReq('/api/endpoint-tidak-ada');
  check('GET /api/endpoint-tidak-ada 404', nf.status === 404, `status=${nf.status}`);
  check('404 API membawa X-Response-Time', rt(nf).length > 0, `X-Response-Time=${rt(nf)}`);
  check('Nilai X-Response-Time 404 valid', rtValid(nf), `X-Response-Time=${rt(nf)}`);

  // --- [4] POST API (login gagal) membawa header ---
  const login = await rawReq('/api/auth/login', 'POST', { email: 'tidak-ada@test.local', password: 'rahasia123' });
  check('POST /api/auth/login akun tak dikenal bukan 200', login.status !== 200, `status=${login.status}`);
  check('POST /api/auth/login membawa X-Response-Time', rt(login).length > 0, `X-Response-Time=${rt(login)}`);
  check('Nilai X-Response-Time login gagal valid', rtValid(login), `X-Response-Time=${rt(login)}`);

  // --- [5] Halaman / TIDAK membawa header ---
  const home = await rawReq('/');
  check('GET / 200 (halaman)', home.status === 200, `status=${home.status}`);
  check('Halaman / TIDAK membawa X-Response-Time', rt(home) === '', `X-Response-Time=${rt(home)}`);

  // --- [6] Aset statis TIDAK membawa header ---
  const appJs = await rawReq('/js/app.js');
  check('GET /js/app.js 200', appJs.status === 200, `status=${appJs.status}`);
  check('app.js TIDAK membawa X-Response-Time', rt(appJs) === '', `X-Response-Time=${rt(appJs)}`);

  // --- [7] Regresi: X-Request-Id + no-store tetap ada ---
  check('GET /api/world tetap membawa X-Request-Id', typeof w.headers['x-request-id'] === 'string' && w.headers['x-request-id'].length > 0, `id=${w.headers['x-request-id']}`);
  check('GET /api/world tetap membawa Cache-Control: no-store', w.headers['cache-control'] === 'no-store', `Cache-Control=${w.headers['cache-control']}`);

  // --- [8] Dua request berurutan sama-sama valid ---
  const w2a = await rawReq('/api/world');
  const w2b = await rawReq('/api/world');
  check('Dua request berurutan sama-sama membawa nilai valid', rtValid(w2a) && rtValid(w2b), `a=${rt(w2a)} b=${rt(w2b)}`);

  console.log(`\n[response-time] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
