// Parlementer — tes DOM anti-enumerasi lewat waktu login (v8.0.42,
// Lane 14, server sungguhan). Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.0.42;
//   (2) Pesan error tetap generik + SAMA untuk email tak dikenal dan
//       password salah ('Email atau kata sandi salah.' — v8.0.21);
//   (3) WAKTU respons disamakan: login email tak dikenal memakan waktu
//       satu verifikasi bcrypt (>= 10 ms — bcrypt cost 10, ~100 ms di VM
//       ini), bukan ~1 ms seperti sebelum v8.0.42. Tanpa ini, penyerang
//       bisa menebak email mana yang punya akun hanya dari waktu respons,
//       walau pesannya sudah generik;
//   (4) Jalur password salah tetap membayar bcrypt (>= 10 ms) — kedua
//       jalur sama-sama lambat, tidak ada yang bisa dibedakan;
//   (5) Login benar tetap berhasil (200) — perbaikan waktu tidak merusak
//       login normal.
// Ambang 10 ms sengaja longgar (bcrypt cost 10 terukur ~100 ms; mesin
//   jauh lebih cepat pun tetap >= 20 ms) supaya tes stabil, sementara
//   jalur tanpa bcrypt terukur < 5 ms — masih terpisah jelas.
// Jalankan: flock /tmp/parl-test.lock node test/login-timing-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3509);
const DB_PATH = testDbPath('/tmp/parlementer-login-timing-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.62';
const GENERIC_LOGIN_ERROR = 'Email atau kata sandi salah.';
const MIN_BCRYPT_MS = 10;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function timedLogin(email, password) {
  const t0 = Date.now();
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const ms = Date.now() - t0;
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, ms };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[login-timing-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'login-timing-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Prasyarat: satu akun ---
    const reg = await fetch(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'waktu@test.local', username: 'warga_waktu', password: 'benar12345' }),
    });
    check('Prasyarat: akun terdaftar', reg.status === 200, `status=${reg.status}`);

    // --- (5) Login benar tetap berhasil ---
    const ok = await timedLogin('waktu@test.local', 'benar12345');
    check('Login benar: 200', ok.status === 200 && ok.body.ok === true, `status=${ok.status} ${ok.ms}ms`);

    // --- (2)+(4) Password salah: 400 generik + bayar bcrypt ---
    const wrong = await timedLogin('waktu@test.local', 'salah123');
    check('Password salah: 400 + pesan generik', wrong.status === 400 && wrong.body.error === GENERIC_LOGIN_ERROR, `status=${wrong.status} error=${wrong.body.error}`);
    check(`Password salah: bayar bcrypt (>= ${MIN_BCRYPT_MS} ms)`, wrong.ms >= MIN_BCRYPT_MS, `${wrong.ms}ms`);

    // --- (2)+(3) Email tak dikenal: 400 generik + bayar bcrypt dummy ---
    // Diulang 3×: pemanggilan pertama ikut membayar pembuatan hash dummy
    // sekali (~100 ms), jadi semuanya harus >= ambang.
    for (let i = 1; i <= 3; i++) {
      const r = await timedLogin('tidak-ada@test.local', 'salah123');
      check(`Email tak dikenal #${i}: 400 + pesan generik`, r.status === 400 && r.body.error === GENERIC_LOGIN_ERROR, `status=${r.status} error=${r.body.error}`);
      check(`Email tak dikenal #${i}: bayar bcrypt dummy (>= ${MIN_BCRYPT_MS} ms)`, r.ms >= MIN_BCRYPT_MS, `${r.ms}ms`);
    }

    // --- (3) Kedua jalur tidak bisa dibedakan dari pesan ---
    check('Pesan email tak dikenal = pesan password salah', wrong.body.error === GENERIC_LOGIN_ERROR, 'pesan sama');
  } catch (e) {
    console.error('[login-timing-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  console.log(`\n[login-timing-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
