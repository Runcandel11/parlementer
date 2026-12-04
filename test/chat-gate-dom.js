// Parlementer — tes gate "chat dulu sebelum main" (v8.0.12, skema 73 → 74).
// Akun baru HARUS mengirim 1 pesan valid di chat global sebelum bisa main;
// sebelum itu semua aksi game (mutasi API) ditolak 403 + needsChat.
// v8.0.12 (perintah pemilik 4 Des 17:31 WIB): grandfathering DICABUT —
// pemain lama yang hanya terdaftar karena backfill v8.0.11
// (chat_verified_at = created_at) di-reset migrasi dan wajib chat 1× juga.
// Pemain lama yang SUDAH aktivasi lewat chat sungguhan
// (chat_verified_at > created_at) tidak kena reset.
//
// PENTING: file ini TIDAK memakai gate-off dari test-env.js — variabel
// CHAT_GATE_OFF yang disetel test-env.js dihapus di sini sebelum server
// dinyalakan, supaya yang dites adalah perilaku gate yang sebenarnya
// (seperti di produksi). Suite lain tetap memakai gate-off.
// Jalankan: node test/chat-gate-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

// Hapus gate-off tes: server yang dites harus menegakkan gate seperti live.
delete process.env.CHAT_GATE_OFF;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3484);
const DB_PATH = testDbPath('/tmp/parlementer-chat-gate.db');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Satu cookie jar per warga (node fetch tidak menyimpan cookie sendiri).
function makeJar() {
  let cookie = '';
  async function jarFetch(url, opts = {}) {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  }
  async function post(path, body) {
    const r = await jarFetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, data };
  }
  async function get(path) {
    const r = await jarFetch(BASE + path);
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, data };
  }
  return { jarFetch, post, get };
}

async function bootDom(jarFetch, hash) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url: BASE + '/' + (hash || ''),
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetch; },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  return dom;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-gate] Menyalakan server di port ' + PORT + ' (gate AKTIF) ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-gate-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[chat-gate] server tidak menyala'); process.exitCode = 1; return; }

    // ---------- (a) Akun baru belum terdaftar: banner + aksi ditolak ----------
    const A = makeJar();
    let r = await A.post('/api/auth/register', { email: 'gate_a@test.local', password: 'rahasia123', username: 'gate_a' });
    check('(a1) daftar warga A berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await A.get('/api/me');
    check('(a2) /api/me: chatVerified = false untuk akun baru', r.data?.chatVerified === false, `chatVerified=${r.data?.chatVerified}`);

    // Banner "akun belum aktif" tampil di dashboard (jsdom).
    dom = await bootDom(A.jarFetch, '#/dashboard');
    let banner = null;
    for (let i = 0; i < 40 && !banner; i++) {
      banner = dom.window.document.querySelector('#chat-gate-banner');
      if (!banner) await sleep(250);
    }
    check('(a3) banner #chat-gate-banner tampil di dashboard akun baru', !!banner);
    try { dom.window.close(); } catch {}
    dom = null;

    r = await A.post('/api/notifications/read', {});
    check('(a4) aksi game ditolak 403 + needsChat (tandai notifikasi dibaca)', r.status === 403 && r.data?.needsChat === true, `status=${r.status} ${r.data?.error || ''}`);
    r = await A.post('/api/chat/indonesia', { content: 'halo' });
    check('(a5) kirim ke room selain global ditolak 403 + needsChat', r.status === 403 && r.data?.needsChat === true, `status=${r.status}`);

    // ---------- (e) Pesan kosong tidak mengaktifkan ----------
    r = await A.post('/api/chat/global', { content: '   ' });
    check('(e1) pesan kosong ditolak 400', r.status === 400, `status=${r.status}`);
    r = await A.get('/api/me');
    check('(e2) setelah pesan kosong: tetap belum terdaftar', r.data?.chatVerified === false, `chatVerified=${r.data?.chatVerified}`);

    // ---------- (b) Satu pesan global valid → terdaftar, aksi terbuka ----------
    r = await A.post('/api/chat/global', { content: 'halo dunia' });
    check('(b1) pesan global pertama terkirim + activated', r.status === 200 && r.data?.activated === true, `status=${r.status} activated=${r.data?.activated}`);
    r = await A.get('/api/me');
    check('(b2) /api/me: chatVerified = true setelah 1 pesan', r.data?.chatVerified === true, `chatVerified=${r.data?.chatVerified}`);
    // Cooldown chat 5 detik: pesan global barusan masih dalam jeda —
    // tunggu supaya (b3) menguji gate, bukan cooldown.
    await sleep(5500);
    r = await A.post('/api/chat/indonesia', { content: 'halo juga' });
    check('(b3) kirim ke room Indonesia kini boleh (200)', r.status === 200, `status=${r.status} ${r.data?.error || ''}`);
    r = await A.post('/api/notifications/read', {});
    check('(b4) aksi game kini boleh (200)', r.status === 200, `status=${r.status}`);

    // Banner hilang setelah terdaftar (jsdom baru).
    dom = await bootDom(A.jarFetch, '#/dashboard');
    let hero = null; let bannerGone = false;
    for (let i = 0; i < 40 && !hero; i++) {
      hero = dom.window.document.querySelector('#page .page-hero');
      if (!hero) await sleep(250);
    }
    bannerGone = !!hero && !dom.window.document.querySelector('#chat-gate-banner');
    check('(b5) banner hilang setelah akun aktif (halaman ter-render)', !!hero && bannerGone, `hero=${!!hero} banner=${!!dom.window.document.querySelector('#chat-gate-banner')}`);
    try { dom.window.close(); } catch {}
    dom = null;

    // ---------- (d) Pemain lama (grandfathered) kini WAJIB chat 1× (v8.0.12) ----------
    // v8.0.11 me-grandfather warga lama (chat_verified_at = created_at);
    // v8.0.12 mencabutnya: migrasi migrateChatVerifiedAll me-reset mereka ke 0.
    const B = makeJar();
    r = await B.post('/api/auth/register', { email: 'gate_b@test.local', password: 'rahasia123', username: 'gate_kakek' });
    check('(d1) daftar warga B berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    // Tiru hasil migrasi v8.0.11: warga lama punya chat_verified_at = created_at...
    const db = new DatabaseSync(DB_PATH);
    db.prepare("UPDATE citizens SET chat_verified_at = created_at WHERE user_id = (SELECT id FROM users WHERE username = 'gate_kakek')").run();
    // ...lalu migrasi v8.0.12 me-reset kelompok backfill itu ke 0 (SQL yang sama).
    db.prepare('UPDATE citizens SET chat_verified_at = 0 WHERE chat_verified_at = created_at AND created_at > 0').run();
    db.close();
    r = await B.get('/api/me');
    check('(d2) /api/me: warga lama (ex-grandfathered) chatVerified = false', r.data?.chatVerified === false, `chatVerified=${r.data?.chatVerified}`);
    r = await B.post('/api/notifications/read', {});
    check('(d3) warga lama ditolak 403 + needsChat sampai chat 1×', r.status === 403 && r.data?.needsChat === true, `status=${r.status}`);
    // Banner tampil untuk warga lama yang belum chat.
    dom = await bootDom(B.jarFetch, '#/dashboard');
    banner = null;
    for (let i = 0; i < 40 && !banner; i++) {
      banner = dom.window.document.querySelector('#chat-gate-banner');
      if (!banner) await sleep(250);
    }
    check('(d4) banner #chat-gate-banner tampil untuk warga lama', !!banner);
    try { dom.window.close(); } catch {}
    dom = null;
    r = await B.post('/api/chat/global', { content: 'akhirnya saya chat' });
    check('(d5) 1 pesan global warga lama → activated', r.status === 200 && r.data?.activated === true, `status=${r.status} activated=${r.data?.activated}`);
    r = await B.get('/api/me');
    check('(d6) /api/me: warga lama chatVerified = true setelah 1 pesan', r.data?.chatVerified === true, `chatVerified=${r.data?.chatVerified}`);
    r = await B.post('/api/notifications/read', {});
    check('(d7) warga lama kini bisa beraksi (200)', r.status === 200, `status=${r.status}`);

    // ---------- (e2) Spam/cooldown tidak mengaktifkan & tidak merusak ----------
    const C = makeJar();
    r = await C.post('/api/auth/register', { email: 'gate_c@test.local', password: 'rahasia123', username: 'gate_c' });
    check('(e3) daftar warga C berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await C.post('/api/chat/global', { content: 'halo' });
    check('(e4) pesan pertama C mengaktifkan', r.status === 200 && r.data?.activated === true, `status=${r.status}`);
    r = await C.post('/api/chat/global', { content: 'spam cepat' });
    check('(e5) pesan kedua dalam 5 detik ditolak cooldown 400', r.status === 400, `status=${r.status} ${r.data?.error || ''}`);
    r = await C.get('/api/me');
    check('(e6) C tetap terdaftar setelah spam ditolak', r.data?.chatVerified === true, `chatVerified=${r.data?.chatVerified}`);

    // ---------- (f) Warga yang aktivasi lewat chat sungguhan TIDAK di-reset ----------
    const D = makeJar();
    r = await D.post('/api/auth/register', { email: 'gate_d@test.local', password: 'rahasia123', username: 'gate_d' });
    check('(f1) daftar warga D berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await D.post('/api/chat/global', { content: 'saya sudah chat duluan' });
    check('(f2) pesan global D mengaktifkan', r.status === 200 && r.data?.activated === true, `status=${r.status}`);
    // Jalankan ulang SQL migrasi v8.0.12 (seolah initDb boot ulang): D tidak
    // tersentuh karena chat_verified_at-nya (jam pesan) > created_at (jam daftar).
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('UPDATE citizens SET chat_verified_at = 0 WHERE chat_verified_at = created_at AND created_at > 0').run();
    db2.close();
    r = await D.get('/api/me');
    check('(f3) D tetap terverifikasi setelah migrasi reset', r.data?.chatVerified === true, `chatVerified=${r.data?.chatVerified}`);
    r = await D.post('/api/notifications/read', {});
    check('(f4) D tetap bisa beraksi (200)', r.status === 200, `status=${r.status}`);
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
  }
}

main().then(() => {
  console.log(`\n[chat-gate] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}).catch((e) => {
  console.log('[chat-gate] EXCEPTION:', e?.message || e);
  console.log(e?.stack || '');
  process.exitCode = 1;
});
