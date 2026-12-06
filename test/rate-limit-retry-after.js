// Parlementer — tes header Retry-After di semua respons 429 (v8.0.44,
// poles backend Lane 1; RFC 9110 §10.2.3 — klien tahu kapan boleh mencoba
// lagi tanpa menebak, penting saat badai reconnect pasca-deploy).
// Memverifikasi:
//   [1] limiter auth in-memory (src/app.js, 30 req/menit/IP): login
//       beruntun → 429 + header Retry-After 1..60 detik;
//   [2] limiter berbasis DB (src/rate-limit.js, dipakai forgot-password
//       10/jam/IP): 11× POST → 429 + Retry-After 1..3600 detik;
//   [3] klaim premium (src/api-core.js, error handler src/app.js):
//       batas harian 5× → 429 + Retry-After 1..86400 (sampai tengah malam
//       UTC); jeda 1 jam → 429 + Retry-After 1..3600;
//   [4] klaim berhasil bila tidak kena batas (kontrol: 429 di atas memang
//       dari limiter, bukan setup rusak) + respons normal tanpa header.
// CATATAN: memakai http mentah (node:http) seperti test/health.js, supaya
// header terlihat apa adanya; tulis DB langsung via node:sqlite (server
// memakai WAL, jadi koneksi kedua aman) untuk seed premium + ad_rewards.
// Jalankan: npm run test:rate-limit-retry-after
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3479);
const DB_PATH = testDbPath('/tmp/parlementer-rate-limit-retry-after.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.63';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah (JSON + cookie opsional) — header terlihat apa adanya.
function rawReq(p, method = 'GET', body = null, cookie = '') {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(BASE + p, {
      method,
      headers: {
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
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
// Nilai header Retry-After: harus ada, bilangan bulat, dalam rentang.
function retryAfterOk(r, min, max) {
  const v = r.headers['retry-after'];
  if (v === undefined) return { ok: false, detail: 'header Retry-After tidak ada' };
  const n = Number(v);
  if (!Number.isInteger(n)) return { ok: false, detail: `Retry-After bukan bilangan bulat: ${v}` };
  if (n < min || n > max) return { ok: false, detail: `Retry-After ${n} di luar ${min}..${max}` };
  return { ok: true, detail: `Retry-After: ${n}` };
}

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

  console.log('[rate-limit-retry-after] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'rate-limit-retry-after-test-secret' },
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

  // --- Setup: warga premium (CAPTCHA_OFF=1 via test-env.js) ---
  const reg = await rawReq('/api/auth/register', 'POST', { email: 'retry-premium@test.local', password: 'rahasia123', username: 'retry_premium' });
  check('Daftar warga premium-tes berhasil', reg.status === 200, `status=${reg.status} ${reg.text.slice(0, 120)}`);
  const login = await rawReq('/api/auth/login', 'POST', { email: 'retry-premium@test.local', password: 'rahasia123' });
  const cookie = (login.headers['set-cookie'] || [''])[0].split(';')[0];
  check('Login berhasil + cookie sesi', login.status === 200 && cookie.length > 0, `status=${login.status}`);
  if (login.status !== 200 || !cookie) { console.log(serverLog); process.exit(1); }

  // Seed premium: premium_until +30 hari (> 7 hari syarat adsFreeFor).
  const now = Date.now();
  const ids = dbWrite((db) => {
    db.prepare('UPDATE users SET premium_until = ? WHERE email = ?').run(now + 30 * 24 * 60 * 60 * 1000, 'retry-premium@test.local');
    const row = db.prepare('SELECT c.id AS cid FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.email = ?').get('retry-premium@test.local');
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

  // --- [3a] Batas harian klaim premium: 5 klaim hari ini -> 429 ---
  seedRewards(5, now);
  const cap = await rawReq('/api/ads/premium-claim', 'POST', { kind: 'video' }, cookie);
  check('Klaim ke-6 hari ini ditolak 429', cap.status === 429, `status=${cap.status} ${cap.text.slice(0, 100)}`);
  const capRa = retryAfterOk(cap, 1, 86400);
  check('429 batas harian membawa Retry-After 1..86400 (sampai tengah malam UTC)', capRa.ok, capRa.detail);
  check('Pesan 429 batas harian menyebut batas harian', /Batas klaim harian/.test(cap.text));

  // --- [3b] Jeda klaim 1 jam: 1 klaim barusan -> 429 ---
  seedRewards(1, Date.now());
  const cool = await rawReq('/api/ads/premium-claim', 'POST', { kind: 'video' }, cookie);
  check('Klaim dalam jeda 1 jam ditolak 429', cool.status === 429, `status=${cool.status} ${cool.text.slice(0, 100)}`);
  const coolRa = retryAfterOk(cool, 1, 3600);
  check('429 jeda membawa Retry-After 1..3600', coolRa.ok, coolRa.detail);
  check('Pesan 429 jeda menyebut jeda klaim', /jeda klaim/.test(cool.text));

  // --- [4] Kontrol: tanpa klaim hari ini, klaim berhasil (200) ---
  seedRewards(0, 0);
  const okClaim = await rawReq('/api/ads/premium-claim', 'POST', { kind: 'video' }, cookie);
  check('Klaim tanpa batas berhasil 200 (kontrol)', okClaim.status === 200, `status=${okClaim.status} ${okClaim.text.slice(0, 100)}`);
  check('Respons sukses tidak membawa Retry-After', okClaim.headers['retry-after'] === undefined);

  // --- [2] Limiter DB via forgot-password (10/jam/IP) ---
  let forgotOk = 0;
  let forgot429 = null;
  for (let i = 0; i < 11; i++) {
    const r = await rawReq('/api/auth/forgot-password', 'POST', { email: 'tidak-ada@test.local' });
    if (r.status === 200) forgotOk++;
    else if (r.status === 429) { forgot429 = r; break; }
    else { console.log(`  (forgot ${i + 1}: status tak terduga ${r.status})`); }
  }
  check('10 permintaan reset pertama lolos 200', forgotOk === 10, `lolos=${forgotOk}`);
  check('Permintaan reset ke-11 ditolak 429', !!forgot429, forgot429 ? `status=${forgot429.status}` : 'tidak ada 429');
  if (forgot429) {
    const fRa = retryAfterOk(forgot429, 1, 3600);
    check('429 forgot-password membawa Retry-After 1..3600', fRa.ok, fRa.detail);
  } else { check('429 forgot-password membawa Retry-After 1..3600', false, 'tidak ada respons 429'); }

  // --- [1] Limiter auth in-memory (30/menit/IP): login beruntun ---
  // (Hit /api/auth/ sejauh ini: daftar 1 + login 1 + forgot 11 = 13, jadi
  // ~18 login gagal lagi sudah cukup untuk melewati 30 — loop sampai 429.)
  let auth429 = null;
  for (let i = 0; i < 40 && !auth429; i++) {
    const r = await rawReq('/api/auth/login', 'POST', { email: 'tidak-ada@test.local', password: 'salah123' });
    if (r.status === 429) auth429 = r;
  }
  check('Login beruntun akhirnya ditolak 429', !!auth429, auth429 ? '429 tercapai' : 'tidak ada 429 dalam 40 percobaan');
  if (auth429) {
    const aRa = retryAfterOk(auth429, 1, 60);
    check('429 auth membawa Retry-After 1..60', aRa.ok, aRa.detail);
  } else { check('429 auth membawa Retry-After 1..60', false, 'tidak ada respons 429'); }

  // --- Negatif: respons normal tidak membawa Retry-After ---
  const w2 = await rawReq('/api/world');
  check('GET /api/world 200 tanpa Retry-After', w2.status === 200 && w2.headers['retry-after'] === undefined, `status=${w2.status}`);

  console.log(`\n[rate-limit-retry-after] ${passed} lolos, ${failed} gagal`);
  stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
