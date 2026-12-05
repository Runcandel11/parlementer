// Parlementer — tes header X-Request-Id di semua respons API (v8.0.59,
// poles backend Lane 1; ID korelasi per request supaya laporan pemain
// bisa dilacak ke baris log server yang tepat).
// Memverifikasi:
//   [1] GET /api/world 200 membawa X-Request-Id format UUID v4;
//   [2] dua request berurutan mendapat ID berbeda;
//   [3] ID valid yang dikirim klien di-echo apa adanya;
//   [4] ID klien tidak valid (spasi) diganti UUID server;
//   [5] endpoint API tak dikenal (404 JSON) tetap membawa header;
//   [6] respons BUKAN API (halaman /) TIDAK membawa header (ruang lingkup);
//   [7] error handler (429 klaim premium): header ada + badan JSON membawa
//       requestId yang sama dengan header (+ Retry-After v8.0.44 utuh);
//   [8] kontrol: klaim sukses 200 membawa header, badan TANPA requestId.
// CATATAN: memakai http mentah (node:http) seperti
// test/rate-limit-retry-after.js, supaya header terlihat apa adanya; tulis
// DB langsung via node:sqlite (server memakai WAL, jadi koneksi kedua aman).
// Jalankan: npm run test:request-id
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-request-id.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.60';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah (JSON + cookie + header tambahan opsional) — header
// terlihat apa adanya.
function rawReq(p, method = 'GET', body = null, cookie = '', extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(BASE + p, {
      method,
      headers: {
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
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

// Tulis DB langsung (server memakai WAL — koneksi kedua aman). Ulang bila
// SQLITE_BUSY (server sedang menulis di saat bersamaan).
function dbWrite(fn) {
  const db = new DatabaseSync(DB_PATH);
  try {
    for (let i = 0; i < 20; i++) {
      try { return fn(db); } catch (e) {
        if (String(e.code || e.message).includes('BUSY') && i < 19) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); continue; }
        throw e;
      }
    }
  } finally { db.close(); }
  throw new Error('dbWrite: gagal setelah 20 percobaan');
}

async function main() {
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}

  console.log('[request-id] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'request-id-test-secret' },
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

  // --- [1] Header ada + format UUID v4 ---
  const w1 = await rawReq('/api/world');
  const id1 = w1.headers['x-request-id'];
  check('GET /api/world membawa X-Request-Id', typeof id1 === 'string' && id1.length > 0, `id=${id1}`);
  check('X-Request-Id format UUID v4', UUID_RE.test(id1 || ''), `id=${id1}`);

  // --- [2] ID unik per request ---
  const w2 = await rawReq('/api/world');
  const id2 = w2.headers['x-request-id'];
  check('Dua request mendapat ID berbeda', UUID_RE.test(id2 || '') && id2 !== id1, `id1=${id1} id2=${id2}`);

  // --- [3] ID klien valid di-echo ---
  const supplied = 'klien-test-123.ABC_def';
  const w3 = await rawReq('/api/world', 'GET', null, '', { 'X-Request-Id': supplied });
  check('ID klien valid di-echo apa adanya', w3.headers['x-request-id'] === supplied, `id=${w3.headers['x-request-id']}`);

  // --- [4] ID klien tidak valid diganti UUID server ---
  const w4 = await rawReq('/api/world', 'GET', null, '', { 'X-Request-Id': 'id dengan spasi' });
  const id4 = w4.headers['x-request-id'];
  check('ID klien berisi spasi diganti UUID server', UUID_RE.test(id4 || '') && id4 !== 'id dengan spasi', `id=${id4}`);

  // --- [5] Endpoint API tak dikenal (404) tetap membawa header ---
  const nf = await rawReq('/api/endpoint-tidak-ada');
  check('GET /api/endpoint-tidak-ada 404', nf.status === 404, `status=${nf.status}`);
  check('404 API membawa X-Request-Id UUID', UUID_RE.test(nf.headers['x-request-id'] || ''), `id=${nf.headers['x-request-id']}`);

  // --- [6] Respons bukan API tidak membawa header ---
  const home = await rawReq('/');
  check('GET / 200 (halaman)', home.status === 200, `status=${home.status}`);
  check('Halaman / TIDAK membawa X-Request-Id', home.headers['x-request-id'] === undefined);

  // --- Setup warga premium untuk jalur error handler (429 klaim) ---
  const reg = await rawReq('/api/auth/register', 'POST', { email: 'reqid-premium@test.local', password: 'rahasia123', username: 'reqid_premium' });
  check('Daftar warga premium-tes berhasil', reg.status === 200, `status=${reg.status} ${reg.text.slice(0, 120)}`);
  const login = await rawReq('/api/auth/login', 'POST', { email: 'reqid-premium@test.local', password: 'rahasia123' });
  const cookie = (login.headers['set-cookie'] || [''])[0].split(';')[0];
  check('Login berhasil + cookie sesi', login.status === 200 && cookie.length > 0, `status=${login.status}`);
  if (login.status !== 200 || !cookie) { console.log(serverLog); process.exit(1); }
  const now = Date.now();
  const ids = dbWrite((db) => {
    db.prepare('UPDATE users SET premium_until = ? WHERE email = ?').run(now + 30 * 24 * 60 * 60 * 1000, 'reqid-premium@test.local');
    const row = db.prepare('SELECT c.id AS cid FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.email = ?').get('reqid-premium@test.local');
    return { citizenId: row?.cid };
  });
  check('Seed premium + warga ditemukan di DB', Number.isInteger(ids.citizenId), `citizen_id=${ids.citizenId}`);
  if (!Number.isInteger(ids.citizenId)) { console.log(serverLog); process.exit(1); }
  const seedRewards = (n, grantedAt) => dbWrite((db) => {
    db.prepare('DELETE FROM ad_rewards WHERE citizen_id = ?').run(ids.citizenId);
    for (let i = 0; i < n; i++) {
      db.prepare('INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (?,?,?,?)').run(ids.citizenId, 10, grantedAt, 'premium-video');
    }
  });

  // --- [7] Error handler: 429 klaim premium membawa header + requestId di badan ---
  seedRewards(5, now);
  const cap = await rawReq('/api/ads/premium-claim', 'POST', { kind: 'video' }, cookie);
  check('Klaim ke-6 hari ini ditolak 429', cap.status === 429, `status=${cap.status} ${cap.text.slice(0, 100)}`);
  const capId = cap.headers['x-request-id'];
  check('429 membawa X-Request-Id UUID', UUID_RE.test(capId || ''), `id=${capId}`);
  const capBody = json(cap);
  check('Badan JSON 429 membawa requestId = header', capBody.requestId === capId, `requestId=${capBody.requestId}`);
  check('Retry-After v8.0.44 tetap ada di 429', cap.headers['retry-after'] !== undefined, `Retry-After=${cap.headers['retry-after']}`);

  // --- [8] Kontrol: klaim sukses 200 membawa header, badan tanpa requestId ---
  seedRewards(0, 0);
  const okClaim = await rawReq('/api/ads/premium-claim', 'POST', { kind: 'video' }, cookie);
  check('Klaim tanpa batas berhasil 200 (kontrol)', okClaim.status === 200, `status=${okClaim.status} ${okClaim.text.slice(0, 100)}`);
  check('Respons sukses membawa X-Request-Id', UUID_RE.test(okClaim.headers['x-request-id'] || ''), `id=${okClaim.headers['x-request-id']}`);
  check('Badan sukses TANPA requestId (hanya error yang membawa)', json(okClaim).requestId === undefined);

  console.log(`\n[request-id] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
