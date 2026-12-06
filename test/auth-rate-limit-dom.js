// Parlementer — tes DOM rate limit auth berbasis DB (v8.0.57,
// Lane 14, server sungguhan). Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.0.57;
//   (2) 30 request /api/auth/* pertama dari satu IP lolos (200);
//   (3) Request ke-31 dari IP yang sama ditolak 429 dengan pesan yang
//       sama seperti sebelumnya ('Terlalu banyak percobaan. Tunggu
//       sebentar.');
//   (4) Batas BERTAHAN melewati restart server (DB-backed, bukan
//       in-memory): sesudah server dimatikan + dinyalakan lagi dengan
//       DB yang sama, request berikutnya dari IP yang sama TETAP 429
//       — inilah yang diperbaiki v8.0.57 (limiter lama hilang tiap
//       restart/deploy, penyerang mendapat jatah segar berkali-kali);
//   (5) Batas PER IP: IP lain yang belum memakai jatahnya tetap 200;
//   (6) BUKAN kunci akun (perintah bos v5.7.17): 12 login gagal
//       beruntun dari IP lain TIDAK kena 429 — semuanya tetap 400
//       generik, dan password benar sesudahnya tetap login (200).
// Penyelarasan jendela: limiter memakai jendela tetap 60 detik dari
// epoch (lihat src/rate-limit.js) — tes menunggu sampai sisa jendela
// >= 15 detik supaya fase palu + restart muat dalam satu jendela yang
// sama (bila sisa < 15 detik, tunggu pergantian jendela dulu).
// Jalankan: flock /tmp/parl-test.lock node test/auth-rate-limit-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3571);
const DB_PATH = testDbPath('/tmp/parlementer-auth-rate-limit-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.73';
const LIMIT_MESSAGE = 'Terlalu banyak percobaan. Tunggu sebentar.';
const WINDOW_MS = 60_000;
const LIMIT = 30;
// IP TEST-NET-3 (203.0.113.0/24, RFC 5737) — pola yang sama seperti
// bot-defense-2-dom.js: X-Forwarded-For dihormati Express (trust proxy 1).
const IP_A = '203.0.113.201';
const IP_B = '203.0.113.202';
const IP_C = '203.0.113.203';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function startServer() {
  return spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'auth-rate-limit-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitUp(server) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/api/world'); if (r.ok) return true; } catch { /* belum nyala */ }
    await sleep(250);
  }
  return false;
}

async function getCaptcha(ip) {
  const res = await fetch(BASE + '/api/auth/captcha', { headers: { 'X-Forwarded-For': ip } });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function timedLogin(email, password, ip) {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // --- Penyelarasan jendela: pastikan sisa jendela >= 15 detik ---
  const remain = WINDOW_MS - (Date.now() % WINDOW_MS);
  if (remain < 15_000) {
    console.log(`[auth-rate-limit-dom] Menunggu pergantian jendela (${Math.ceil(remain / 1000)} dtk) ...`);
    await sleep(remain + 500);
  }

  console.log('[auth-rate-limit-dom] Menyalakan server di port ' + PORT + ' ...');
  let server = startServer();
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    const up = await waitUp(server);
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2)+(3) Palu 31× captcha dari IP_A: 30 lolos, ke-31 kena 429 ---
    let okCount = 0;
    let saw429 = null;
    for (let i = 1; i <= LIMIT + 1; i++) {
      const r = await getCaptcha(IP_A);
      if (r.status === 200 && r.body.token) okCount++;
      else if (r.status === 429) saw429 = r;
      else check(`Captcha #${i} dari IP_A: 200 atau 429`, false, `status=${r.status}`);
    }
    check(`30 captcha pertama dari IP_A: 200`, okCount === LIMIT, `ok=${okCount}`);
    check('Captcha ke-31 dari IP_A: 429', !!saw429, saw429 ? `status=429` : 'tidak ada 429');
    check('Pesan 429 sama seperti sebelumnya', saw429?.body?.error === LIMIT_MESSAGE, `error=${saw429?.body?.error}`);

    // --- (4) Restart server (DB sama) — batas harus tetap 429 ---
    console.log('[auth-rate-limit-dom] Restart server (DB sama) ...');
    stop();
    await sleep(800);
    server = startServer();
    const up2 = await waitUp(server);
    check('server menyala lagi sesudah restart', up2);
    if (!up2) { process.exitCode = 1; return; }
    const afterRestart = await getCaptcha(IP_A);
    check('Sesudah restart: IP_A tetap 429 (batas bertahan di DB)', afterRestart.status === 429 && afterRestart.body.error === LIMIT_MESSAGE, `status=${afterRestart.status} error=${afterRestart.body?.error}`);

    // --- (5) IP lain tidak kena imbas ---
    const other = await getCaptcha(IP_B);
    check('IP_B (belum pakai jatah): 200', other.status === 200 && !!other.body.token, `status=${other.status}`);

    // --- (6) Bukan kunci akun: 12 login gagal dari IP_C tanpa 429 ---
    const reg = await fetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': IP_C },
      body: JSON.stringify({ email: 'batas@test.local', username: 'warga_batas', password: 'benar12345' }),
    });
    check('Prasyarat: akun terdaftar (IP_C)', reg.status === 200, `status=${reg.status}`);
    let saw429Login = false;
    let allGeneric = true;
    for (let i = 1; i <= 12; i++) {
      const r = await timedLogin('batas@test.local', 'salah123', IP_C);
      if (r.status === 429) saw429Login = true;
      if (!(r.status === 400 && r.body.error === 'Email atau kata sandi salah.')) allGeneric = false;
    }
    check('12 login gagal beruntun: tanpa 429', !saw429Login);
    check('12 login gagal beruntun: semua 400 generik', allGeneric);
    const ok = await timedLogin('batas@test.local', 'benar12345', IP_C);
    check('Login benar sesudah 12 gagal: 200', ok.status === 200 && ok.body.ok === true, `status=${ok.status}`);
  } catch (e) {
    console.error('[auth-rate-limit-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  console.log(`\n[auth-rate-limit-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
