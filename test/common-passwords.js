// Parlementer — tes kata sandi umum ditolak server (v8.0.70, Lane 14).
// Celah yang ditutup: meter kekuatan kata sandi (v8.0.21) selama ini MURNI
// saran tampilan — server menerima kata sandi apa pun yang ≥ 6 karakter,
// jadi API langsung bisa daftar/ganti/reset dengan 'password123'. Kini
// daftar yang sama (src/common-passwords.js, identik dengan daftar meter)
// ditegakkan server di ketiga jalur yang mengatur kata sandi:
//   [1] POST /api/auth/register — daftar umum + varian huruf besar ditolak
//       400 'terlalu umum'; mirip-tapi-bukan-entri ('rahasia123') lolos;
//   [2] POST /api/auth/change-password — ganti ke kata sandi umum ditolak
//       400, ganti ke yang kuat berhasil + sesi lama dicabut;
//   [3] POST /api/auth/reset-password — reset ke kata sandi umum ditolak
//       400 (flag pw_reset_required tetap), reset ke yang kuat berhasil.
// Registrasi memakai X-Forwarded-For + deviceId berbeda per akun supaya
// tidak kena deteksi akun ganda (1 orang 1 akun, v7.0.75).
// Jalankan: npm run test:common-passwords
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = testPort(3514);
const DB_PATH = testDbPath('/tmp/parlementer-common-passwords.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.73';
const COMMON_ERROR = 'Kata sandi ini terlalu umum — pilih yang lain.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Request mentah (JSON + cookie + X-Forwarded-For opsional).
function rawReq(p, method = 'GET', body = null, cookie = '', xff = '') {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(BASE + p, {
      method,
      headers: {
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(xff ? { 'X-Forwarded-For': xff } : {}),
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
const cookieOf = (r) => (r.headers['set-cookie'] || [''])[0].split(';')[0];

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
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[common-passwords] Menyalakan server di port ' + PORT + ' ...');
  let server = null;
  let serverLog = '';
  server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'common-passwords-test-secret' },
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

  // --- [1] REGISTER: kata sandi umum ditolak, mirip-tapi-bukan lolos ---
  const regCommon = await rawReq('/api/auth/register', 'POST',
    { email: 'umum1@test.local', password: 'password123', username: 'umum_satu', deviceId: 'common-pw-dev-01' }, '', '127.0.0.101');
  check('[1] Daftar password123 ditolak 400', regCommon.status === 400, `status=${regCommon.status}`);
  check('[1] Pesan penolakan = kata sandi terlalu umum', json(regCommon).error === COMMON_ERROR, `error=${json(regCommon).error || ''}`);
  const regCase = await rawReq('/api/auth/register', 'POST',
    { email: 'umum2@test.local', password: 'Password123', username: 'umum_dua', deviceId: 'common-pw-dev-02' }, '', '127.0.0.102');
  check('[1] Daftar Password123 (varian huruf besar) ditolak 400', regCase.status === 400, `status=${regCase.status}`);
  check('[1] Pesan varian huruf besar sama', json(regCase).error === COMMON_ERROR, `error=${json(regCase).error || ''}`);
  const regRahasia = await rawReq('/api/auth/register', 'POST',
    { email: 'umum3@test.local', password: 'rahasia', username: 'umum_tiga', deviceId: 'common-pw-dev-03' }, '', '127.0.0.103');
  check('[1] Daftar rahasia ditolak 400', regRahasia.status === 400, `status=${regRahasia.status}`);
  const regAdmin = await rawReq('/api/auth/register', 'POST',
    { email: 'umum4@test.local', password: 'admin', username: 'umum_empat', deviceId: 'common-pw-dev-04' }, '', '127.0.0.104');
  check('[1] Daftar admin ditolak 400', regAdmin.status === 400, `status=${regAdmin.status}`);
  // Kontrol: mirip-tapi-bukan-entri tetap lolos (bukti pencocokan persis,
  // bukan substring — 'rahasia123' dipakai puluhan suite lain).
  const regNear = await rawReq('/api/auth/register', 'POST',
    { email: 'dekat@test.local', password: 'rahasia123', username: 'dekat_satu', deviceId: 'common-pw-dev-05' }, '', '127.0.0.105');
  check('[1] Kontrol: daftar rahasia123 berhasil 200', regNear.status === 200, `status=${regNear.status} ${regNear.text.slice(0, 100)}`);
  const regStrong = await rawReq('/api/auth/register', 'POST',
    { email: 'kuat@test.local', password: 'KuatSekali-2026!', username: 'kuat_satu', deviceId: 'common-pw-dev-06' }, '', '127.0.0.106');
  check('[1] Kontrol: daftar kata sandi kuat berhasil 200', regStrong.status === 200, `status=${regStrong.status} ${regStrong.text.slice(0, 100)}`);
  if (regStrong.status !== 200) { console.log(serverLog); process.exit(1); }

  const loginStrong = await rawReq('/api/auth/login', 'POST',
    { email: 'kuat@test.local', password: 'KuatSekali-2026!' }, '', '127.0.0.106');
  let cookie = cookieOf(loginStrong);
  check('Login akun kuat berhasil + cookie sesi', loginStrong.status === 200 && cookie.length > 0, `status=${loginStrong.status}`);
  if (loginStrong.status !== 200 || !cookie) { console.log(serverLog); process.exit(1); }

  // --- [2] CHANGE-PASSWORD: umum ditolak, kuat berhasil + sesi lama dicabut ---
  const chCommon = await rawReq('/api/auth/change-password', 'POST',
    { current_password: 'KuatSekali-2026!', password: 'qwerty', password_confirm: 'qwerty' }, cookie, '127.0.0.106');
  check('[2] Ganti ke qwerty ditolak 400', chCommon.status === 400, `status=${chCommon.status}`);
  check('[2] Pesan ganti ke umum sama', json(chCommon).error === COMMON_ERROR, `error=${json(chCommon).error || ''}`);
  const chStrong = await rawReq('/api/auth/change-password', 'POST',
    { current_password: 'KuatSekali-2026!', password: 'BaruKuat-2027!', password_confirm: 'BaruKuat-2027!' }, cookie, '127.0.0.106');
  check('[2] Ganti ke kata sandi kuat berhasil 200', chStrong.status === 200, `status=${chStrong.status} ${chStrong.text.slice(0, 100)}`);
  cookie = cookieOf(chStrong) || cookie;
  const loginOld = await rawReq('/api/auth/login', 'POST',
    { email: 'kuat@test.local', password: 'KuatSekali-2026!' }, '', '127.0.0.106');
  check('[2] Login kata sandi lama sesudah ganti ditolak 400', loginOld.status === 400, `status=${loginOld.status}`);
  const loginNew = await rawReq('/api/auth/login', 'POST',
    { email: 'kuat@test.local', password: 'BaruKuat-2027!' }, '', '127.0.0.106');
  check('[2] Login kata sandi baru berhasil 200', loginNew.status === 200, `status=${loginNew.status}`);
  cookie = cookieOf(loginNew) || cookie;

  // --- [3] RESET-PASSWORD: umum ditolak (flag tetap), kuat berhasil ---
  dbWrite((db) => { db.prepare('UPDATE users SET pw_reset_required = 1 WHERE email = ?').run('kuat@test.local'); });
  const flagBefore = dbWrite((db) => db.prepare('SELECT pw_reset_required FROM users WHERE email = ?').get('kuat@test.local'));
  check('[3] Prasyarat: flag pw_reset_required = 1', flagBefore?.pw_reset_required === 1, `flag=${flagBefore?.pw_reset_required}`);
  const rsCommon = await rawReq('/api/auth/reset-password', 'POST',
    { password: '123456', password_confirm: '123456' }, cookie, '127.0.0.106');
  check('[3] Reset ke 123456 ditolak 400', rsCommon.status === 400, `status=${rsCommon.status}`);
  check('[3] Pesan reset ke umum sama', json(rsCommon).error === COMMON_ERROR, `error=${json(rsCommon).error || ''}`);
  const flagAfterReject = dbWrite((db) => db.prepare('SELECT pw_reset_required FROM users WHERE email = ?').get('kuat@test.local'));
  check('[3] Flag tetap 1 sesudah reset ditolak', flagAfterReject?.pw_reset_required === 1, `flag=${flagAfterReject?.pw_reset_required}`);
  const rsStrong = await rawReq('/api/auth/reset-password', 'POST',
    { password: 'ResetKuat-2028!', password_confirm: 'ResetKuat-2028!' }, cookie, '127.0.0.106');
  check('[3] Reset ke kata sandi kuat berhasil 200', rsStrong.status === 200, `status=${rsStrong.status} ${rsStrong.text.slice(0, 100)}`);
  const flagAfterOk = dbWrite((db) => db.prepare('SELECT pw_reset_required FROM users WHERE email = ?').get('kuat@test.local'));
  check('[3] Flag dibersihkan (0) sesudah reset berhasil', flagAfterOk?.pw_reset_required === 0, `flag=${flagAfterOk?.pw_reset_required}`);
  const loginReset = await rawReq('/api/auth/login', 'POST',
    { email: 'kuat@test.local', password: 'ResetKuat-2028!' }, '', '127.0.0.106');
  check('[3] Login kata sandi hasil reset berhasil 200', loginReset.status === 200, `status=${loginReset.status}`);

  console.log(`\n[common-passwords] ${passed} lolos, ${failed} gagal`);
  stop();
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error('[common-passwords] ERROR:', e); process.exit(1); });
