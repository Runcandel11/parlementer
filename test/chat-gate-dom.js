// Parlementer — tes gate "chat dulu sebelum main" (v8.0.12, skema 73 → 74).
// Akun baru HARUS mengirim 1 pesan valid di chat global sebelum bisa main;
// sebelum itu semua aksi game (mutasi API) ditolak 403 + needsChat.
// v8.0.12 (perintah pemilik 4 Des 17:31 WIB): grandfathering DICABUT —
// pemain lama yang hanya terdaftar karena backfill v8.0.11
// (chat_verified_at = created_at) di-reset migrasi dan wajib chat 1× juga.
// Pemain lama yang SUDAH aktivasi lewat chat sungguhan
// (chat_verified_at > created_at) tidak kena reset.
//
// v8.0.13 (perintah pemilik 4 Des 18:09 WIB): menu TERKUNCI — akun belum
// chat hanya boleh Chat (+ Buku, baca pengumuman); rute lain dialihkan
// paksa ke #/chat, dan menu langsung terbuka sesudah aktivasi tanpa reload.
// Lubang GET /s/:code (emas share untuk pemilik yang belum chat) ikut
// ditutup di server (seksi h).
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

    // ---------- (g) Kunci menu (v8.0.13): akun belum chat hanya boleh Chat/Buku ----------
    const G = makeJar();
    r = await G.post('/api/auth/register', { email: 'gate_g@test.local', password: 'rahasia123', username: 'gate_g' });
    check('(g1) daftar warga G berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    dom = await bootDom(G.jarFetch, '#/dashboard');
    let redirected = false;
    for (let i = 0; i < 40 && !redirected; i++) {
      redirected = dom.window.location.hash === '#/chat';
      if (!redirected) await sleep(250);
    }
    check('(g2) buka #/dashboard saat belum chat → dilempar ke #/chat', redirected, `hash=${dom.window.location.hash}`);
    // Banner di halaman chat: render rute chat itu async (muat data room),
    // jadi polling seperti (a3)/(d4) — cek langsung sesudah hash berubah
    // bisa mendahului render dan gagal flaky di CI yang lambat.
    let bannerAfterRedirect = null;
    for (let i = 0; i < 40 && !bannerAfterRedirect; i++) {
      bannerAfterRedirect = dom.window.document.querySelector('#chat-gate-banner');
      if (!bannerAfterRedirect) await sleep(250);
    }
    check('(g3) banner tetap tampil di halaman chat', !!bannerAfterRedirect);
    const q = (sel) => dom.window.document.querySelector(sel);
    const marketBtn = q('#drawer-nav .nav-item[data-route="market"]');
    const chatBtn = q('#drawer-nav .nav-item[data-route="chat"]');
    const bookBtn = q('#drawer-nav .nav-item[data-route="book"]');
    const settingsBtn = q('#drawer-nav .nav-item[data-route="settings"]');
    const logoutBtn = q('#nav-logout');
    check('(g4) menu Pasar terkunci (disabled)', !!marketBtn?.disabled, `disabled=${marketBtn?.disabled}`);
    check('(g5) menu Chat tetap terbuka', !!chatBtn && !chatBtn.disabled, `disabled=${chatBtn?.disabled}`);
    check('(g6) menu Buku tetap terbuka (baca pengumuman)', !!bookBtn && !bookBtn.disabled, `disabled=${bookBtn?.disabled}`);
    check('(g7) menu Pengaturan terkunci', !!settingsBtn?.disabled, `disabled=${settingsBtn?.disabled}`);
    check('(g8) tombol Keluar tetap terbuka', !!logoutBtn && !logoutBtn.disabled, `disabled=${logoutBtn?.disabled}`);
    const bnMarket = q('#bottom-nav .bottom-nav-item[data-route="market"]');
    const bnChat = q('#bottom-nav .bottom-nav-item[data-route="chat"]');
    check('(g9) bottom nav Pasar terkunci, Chat terbuka', !!bnMarket?.disabled && !!bnChat && !bnChat.disabled, `market=${bnMarket?.disabled} chat=${bnChat?.disabled}`);
    const lockedHref = q('#drawer-nav .nav-item.locked[href]');
    check('(g10) tautan luar (Discord/Unduh) ikut terkunci', !!lockedHref, `locked-href=${!!lockedHref}`);
    // Coba paksa buka #/jobs lewat hash — harus mental ke #/chat.
    dom.window.location.hash = '#/jobs';
    let bounced = false;
    for (let i = 0; i < 40 && !bounced; i++) {
      bounced = dom.window.location.hash === '#/chat';
      if (!bounced) await sleep(250);
    }
    check('(g11) paksa buka #/jobs → mental kembali ke #/chat', bounced, `hash=${dom.window.location.hash}`);
    // Aktivasi lewat API lalu refreshMe() di DOM yang sama — menu harus
    // terbuka TANPA reload halaman.
    r = await G.post('/api/chat/global', { content: 'saya sudah chat' });
    check('(g12) 1 pesan global G → activated', r.status === 200 && r.data?.activated === true, `status=${r.status}`);
    const canRefresh = typeof dom.window.refreshMe === 'function';
    check('(g13) refreshMe tersedia di window', canRefresh);
    if (canRefresh) {
      await dom.window.refreshMe();
      await sleep(500);
      const marketBtn2 = q('#drawer-nav .nav-item[data-route="market"]');
      check('(g14) sesudah aktivasi + refreshMe: menu Pasar terbuka tanpa reload', !!marketBtn2 && !marketBtn2.disabled, `disabled=${marketBtn2?.disabled}`);
    }
    try { dom.window.close(); } catch {}
    dom = null;

    // ---------- (h) Klik share TIDAK memberi emas ke pemilik yang belum chat (v8.0.13) ----------
    const goldOf = (username) => {
      const dbx = new DatabaseSync(DB_PATH);
      const row = dbx.prepare('SELECT gold FROM citizens WHERE user_id = (SELECT id FROM users WHERE username = ?)').get(username);
      dbx.close();
      return Number(row?.gold || 0);
    };
    const E = makeJar();
    r = await E.post('/api/auth/register', { email: 'gate_e@test.local', password: 'rahasia123', username: 'gate_e' });
    check('(h1) daftar warga E berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await E.get('/api/share');
    const codeE = r.data?.code;
    check('(h2) E punya kode share', typeof codeE === 'string' && codeE.length > 0, `code=${codeE}`);
    const goldE0 = goldOf('gate_e');
    const clickE = await fetch(BASE + '/s/' + codeE, { redirect: 'manual' });
    check('(h3) klik link share E (belum chat) → redirect', [301, 302, 303, 307, 308].includes(clickE.status), `status=${clickE.status}`);
    check('(h4) emas E TIDAK bertambah (gate kunci share)', goldOf('gate_e') === goldE0, `emas ${goldE0} → ${goldOf('gate_e')}`);
    // Pemilik yang SUDAH chat tetap dapat emas share seperti biasa.
    const F = makeJar();
    r = await F.post('/api/auth/register', { email: 'gate_f@test.local', password: 'rahasia123', username: 'gate_f' });
    check('(h5) daftar warga F berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await F.post('/api/chat/global', { content: 'F sudah chat' });
    check('(h6) F aktivasi lewat chat global', r.status === 200 && r.data?.activated === true, `status=${r.status}`);
    r = await F.get('/api/share');
    const codeF = r.data?.code;
    check('(h7) F punya kode share', typeof codeF === 'string' && codeF.length > 0, `code=${codeF}`);
    const goldF0 = goldOf('gate_f');
    const clickF = await fetch(BASE + '/s/' + codeF, { redirect: 'manual' });
    check('(h8) klik link share F → redirect', [301, 302, 303, 307, 308].includes(clickF.status), `status=${clickF.status}`);
    check('(h9) emas F bertambah +10 (pemilik terverifikasi)', goldOf('gate_f') === goldF0 + 10, `emas ${goldF0} → ${goldOf('gate_f')}`);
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
