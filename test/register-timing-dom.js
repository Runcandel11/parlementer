// Parlementer — tes DOM anti-enumerasi lewat waktu register (v8.0.71,
// Lane 14, server sungguhan). Pelengkap anti-enumerasi login v8.0.42:
// login sudah menyamakan waktu respons (email tak dikenal membayar bcrypt
// dummy), tapi register masih bocor: email/nama yang sudah dipakai dijawab
// dalam ~1 ms (hanya lookup DB), sementara pendaftaran baru membayar satu
// hash bcrypt (~100 ms) — selisih itu cukup menebak email/nama mana yang
// sudah terdaftar hanya dari waktu, walau CAPTCHA menghalangi probe massal.
// Membuktikan di API:
//   (1) VERSI: /api/world melaporkan 8.0.71;
//   (2) Email sudah dipakai: 400 + pesan spesifik tetap ('Email ini sudah
//       terdaftar. Silakan masuk.') + bayar bcrypt dummy (>= 10 ms);
//   (3) Nama sudah dipakai: 400 + pesan spesifik tetap ('Nama warga ini
//       sudah dipakai orang lain.') + bayar bcrypt dummy (>= 10 ms);
//   (4) Pendaftaran baru tetap berhasil (200) + membayar bcrypt (>= 10 ms)
//       — perbaikan waktu tidak merusak pendaftaran normal.
// Ambang 10 ms sengaja longgar (bcrypt cost 10 terukur ~100 ms; mesin
// jauh lebih cepat pun tetap >= 20 ms) supaya tes stabil, sementara
// jalur tanpa bcrypt terukur < 5 ms — masih terpisah jelas.
// Jalankan: flock /tmp/parl-test.lock node test/register-timing-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3511);
const DB_PATH = testDbPath('/tmp/parlementer-register-timing-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.71';
const EMAIL_TAKEN_ERROR = 'Email ini sudah terdaftar. Silakan masuk.';
const NAME_TAKEN_ERROR = 'Nama warga ini sudah dipakai orang lain.';
const MIN_BCRYPT_MS = 10;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function timedRegister(email, username, password) {
  const t0 = Date.now();
  const res = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, username, password }),
  });
  const ms = Date.now() - t0;
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, ms };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[register-timing-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'register-timing-dom-test-secret' },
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
    const seed = await timedRegister('waktu@test.local', 'warga_waktu', 'benar12345');
    check('Prasyarat: akun terdaftar', seed.status === 200, `status=${seed.status} ${seed.ms}ms`);

    // --- (2) Email sudah dipakai: 400 spesifik + bayar bcrypt dummy ---
    // Diulang 3×: pemanggilan pertama ikut membayar pembuatan hash dummy
    // sekali (~100 ms), jadi semuanya harus >= ambang.
    for (let i = 1; i <= 3; i++) {
      const r = await timedRegister('waktu@test.local', 'nama_baru_' + i, 'benar12345');
      check(`Email sudah dipakai #${i}: 400 + pesan spesifik`, r.status === 400 && r.body.error === EMAIL_TAKEN_ERROR, `status=${r.status} error=${r.body.error}`);
      check(`Email sudah dipakai #${i}: bayar bcrypt dummy (>= ${MIN_BCRYPT_MS} ms)`, r.ms >= MIN_BCRYPT_MS, `${r.ms}ms`);
    }

    // --- (3) Nama sudah dipakai: 400 spesifik + bayar bcrypt dummy ---
    for (let i = 1; i <= 2; i++) {
      const r = await timedRegister('lain' + i + '@test.local', 'warga_waktu', 'benar12345');
      check(`Nama sudah dipakai #${i}: 400 + pesan spesifik`, r.status === 400 && r.body.error === NAME_TAKEN_ERROR, `status=${r.status} error=${r.body.error}`);
      check(`Nama sudah dipakai #${i}: bayar bcrypt dummy (>= ${MIN_BCRYPT_MS} ms)`, r.ms >= MIN_BCRYPT_MS, `${r.ms}ms`);
    }

    // --- (4) Pendaftaran baru tetap berhasil ---
    const fresh = await timedRegister('baru@test.local', 'warga_baru', 'benar12345');
    check('Pendaftaran baru: 200', fresh.status === 200 && fresh.body.ok === true, `status=${fresh.status} ${fresh.ms}ms`);
    check(`Pendaftaran baru: bayar bcrypt (>= ${MIN_BCRYPT_MS} ms)`, fresh.ms >= MIN_BCRYPT_MS, `${fresh.ms}ms`);
  } catch (e) {
    console.error('[register-timing-dom] ERROR:', e);
    failed++;
  } finally {
    stop();
    await sleep(500);
  }

  console.log(`\n[register-timing-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
