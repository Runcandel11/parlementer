// Parlementer — tes gate "foto profil wajib" (v8.0.33, anti-bot).
// Perintah pemilik 5 Des 2026 11:55 WIB: SEMUA pemain, lama maupun baru,
// WAJIB punya foto profil — tanpa foto, akun terkunci di bagian foto
// profil dan tidak bisa main/mutasi sampai foto dipasang. TIDAK ada
// grandfathering.
//
// (a) Akun baru tanpa foto: /api/me hasPhoto=false, mutasi ditolak
//     403 + needsPhoto (termasuk kirim chat — foto dulu, baru chat).
// (b) Upload avatar (POST /api/profile/avatar) membuka kunci: mutasi OK,
//     banner hilang, route tidak redirect lagi.
// (c) Pemain LAMA tanpa foto juga terkunci (created_at lama + tanpa avatar).
// (d) Admin dikecualikan (tanpa foto tetap bisa mutasi + tidak redirect).
// (e) Hapus foto mengunci lagi.
// (f) Kunci menu (cermin chat-gate v8.0.13): akun tanpa foto hanya boleh
//     Profil (+ Buku); rute lain dilempar ke #/profile; sesudah upload +
//     refreshMe, menu terbuka tanpa reload.
// (g) Foto dulu, baru chat — kedua gate AKTIF bersamaan: tidak ada
//     dead-lock #/chat ↔ #/profile (kelas bug #105); urutan paksa
//     #/profile → #/chat → bebas.
//
// PENTING: file ini TIDAK memakai gate-off foto dari test-env.js —
// variabel PHOTO_GATE_OFF yang disetel test-env.js dihapus di sini sebelum
// server dinyalakan, supaya yang dites adalah perilaku gate yang sebenarnya
// (seperti di produksi). CHAT_GATE_OFF dari test-env.js SENGAJA dibiarkan
// di seksi (a)–(f) supaya gate foto dites terisolasi; seksi (g) menyalakan
// server kedua dengan KEDUA gate aktif.
// Jalankan: node test/photo-gate-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

// Hapus gate-off foto: server yang dites harus menegakkan gate seperti live.
delete process.env.PHOTO_GATE_OFF;

const EXPECTED_VERSION = '8.0.67';
const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3486);
const DB_PATH = testDbPath('/tmp/parlementer-photo-gate.db');
const BASE = `http://127.0.0.1:${PORT}`;
// Server kedua (seksi g): kedua gate aktif — port + DB berbeda.
const PORT2 = testPort(3488);
const DB_PATH2 = testDbPath('/tmp/parlementer-photo-gate-2.db');
const BASE2 = `http://127.0.0.1:${PORT2}`;

// PNG 1×1 valid (magic bytes 89 50 4E 47 — lolos parseImageDataUrl).
const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Satu cookie jar per warga (node fetch tidak menyimpan cookie sendiri).
function makeJar(base) {
  let cookie = '';
  async function jarFetch(url, opts = {}) {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  }
  async function post(path, body) {
    const r = await jarFetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, data };
  }
  async function get(path) {
    const r = await jarFetch(base + path);
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, data };
  }
  return { jarFetch, post, get };
}

async function bootDom(base, jarFetch, hash) {
  const html = await (await fetch(base + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url: base + '/' + (hash || ''),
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

function startServer(port, dbPath, extraEnv = {}) {
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATABASE_PATH: dbPath, JWT_SECRET: 'photo-gate-test-secret', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return server;
}

async function waitUp(base) {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + '/'); if (r.status === 200) return true; } catch { /* belum menyala */ }
    await sleep(250);
  }
  return false;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix); } catch {}
    try { fs.unlinkSync(DB_PATH2 + suffix); } catch {}
  }

  console.log('[photo-gate] Menyalakan server di port ' + PORT + ' (gate foto AKTIF, gate chat OFF) ...');
  const server = startServer(PORT, DB_PATH);
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let server2 = null;

  try {
    const up = await waitUp(BASE);
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[photo-gate] server tidak menyala'); process.exitCode = 1; return; }

    const w = await (await fetch(BASE + '/api/world')).json().catch(() => null);
    check('API /api/world: versi 8.0.67', w?.version === EXPECTED_VERSION, `version=${w?.version}`);

    // ---------- (a) Akun baru tanpa foto: terkunci ----------
    const A = makeJar(BASE);
    let r = await A.post('/api/auth/register', { email: 'photo_a@test.local', password: 'rahasia123', username: 'photo_a' });
    check('(a1) daftar warga A berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await A.get('/api/me');
    check('(a2) /api/me: hasPhoto = false + photoGateEnforced = true untuk akun baru', r.data?.hasPhoto === false && r.data?.photoGateEnforced === true, `hasPhoto=${r.data?.hasPhoto} enforced=${r.data?.photoGateEnforced}`);
    r = await A.post('/api/notifications/read', {});
    check('(a3) aksi game ditolak 403 + needsPhoto (tandai notifikasi dibaca)', r.status === 403 && r.data?.needsPhoto === true, `status=${r.status} ${r.data?.error || ''}`);
    r = await A.post('/api/chat/global', { content: 'halo' });
    check('(a4) kirim chat global ditolak 403 + needsPhoto (foto dulu, baru chat)', r.status === 403 && r.data?.needsPhoto === true, `status=${r.status}`);

    // ---------- (b) Upload avatar membuka kunci ----------
    r = await A.post('/api/profile/avatar', { avatar: PNG_1X1 });
    check('(b1) upload foto profil berhasil (200)', r.status === 200 && r.data?.ok, `status=${r.status} ${r.data?.error || ''}`);
    r = await A.get('/api/me');
    check('(b2) /api/me: hasPhoto = true setelah upload', r.data?.hasPhoto === true, `hasPhoto=${r.data?.hasPhoto}`);
    r = await A.post('/api/notifications/read', {});
    check('(b3) aksi game kini boleh (200)', r.status === 200, `status=${r.status}`);
    r = await A.post('/api/chat/global', { content: 'halo dunia' });
    check('(b4) kirim chat global kini boleh (200)', r.status === 200, `status=${r.status} ${r.data?.error || ''}`);

    // Banner hilang setelah foto terpasang (jsdom baru).
    dom = await bootDom(BASE, A.jarFetch, '#/dashboard');
    let hero = null; let bannerGone = false;
    for (let i = 0; i < 40 && !hero; i++) {
      hero = dom.window.document.querySelector('#page .page-hero');
      if (!hero) await sleep(250);
    }
    bannerGone = !!hero && !dom.window.document.querySelector('#photo-gate-banner');
    check('(b5) banner hilang setelah foto terpasang (halaman ter-render)', !!hero && bannerGone, `hero=${!!hero} banner=${!!dom.window.document.querySelector('#photo-gate-banner')}`);
    try { dom.window.close(); } catch {}
    dom = null;

    // ---------- (c) Pemain LAMA tanpa foto juga terkunci (tanpa grandfathering) ----------
    const C = makeJar(BASE);
    r = await C.post('/api/auth/register', { email: 'photo_c@test.local', password: 'rahasia123', username: 'photo_kakek' });
    check('(c1) daftar warga C berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    // Tiru pemain lama: mundurkan created_at ke 1 Nov 2026 di kedua tabel.
    const oldTs = new Date('2026-11-01T00:00:00+07:00').getTime();
    const dbC = new DatabaseSync(DB_PATH);
    dbC.exec('PRAGMA busy_timeout = 30000;');
    dbC.prepare("UPDATE users SET created_at = ? WHERE username = 'photo_kakek'").run(oldTs);
    dbC.prepare("UPDATE citizens SET created_at = ? WHERE user_id = (SELECT id FROM users WHERE username = 'photo_kakek')").run(oldTs);
    dbC.close();
    r = await C.get('/api/me');
    check('(c2) /api/me: pemain lama tanpa foto hasPhoto = false', r.data?.hasPhoto === false, `hasPhoto=${r.data?.hasPhoto}`);
    r = await C.post('/api/notifications/read', {});
    check('(c3) pemain lama ditolak 403 + needsPhoto sampai pasang foto', r.status === 403 && r.data?.needsPhoto === true, `status=${r.status}`);
    // Banner tampil untuk pemain lama yang belum pasang foto.
    dom = await bootDom(BASE, C.jarFetch, '#/dashboard');
    let banner = null;
    for (let i = 0; i < 40 && !banner; i++) {
      banner = dom.window.document.querySelector('#photo-gate-banner');
      if (!banner) await sleep(250);
    }
    check('(c4) banner #photo-gate-banner tampil untuk pemain lama', !!banner);
    try { dom.window.close(); } catch {}
    dom = null;
    r = await C.post('/api/profile/avatar', { avatar: PNG_1X1 });
    check('(c5) pemain lama upload foto → berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await C.post('/api/notifications/read', {});
    check('(c6) pemain lama kini bisa beraksi (200)', r.status === 200, `status=${r.status}`);

    // ---------- (d) Admin dikecualikan ----------
    const D = makeJar(BASE);
    r = await D.post('/api/auth/register', { email: 'photo_d@test.local', password: 'rahasia123', username: 'photo_admin' });
    check('(d1) daftar warga D berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    const dbD = new DatabaseSync(DB_PATH);
    dbD.exec('PRAGMA busy_timeout = 30000;');
    dbD.prepare("UPDATE users SET is_admin = 1 WHERE username = 'photo_admin'").run();
    dbD.close();
    r = await D.get('/api/me');
    check('(d2) /api/me: admin tanpa foto hasPhoto = true (dianggap punya foto)', r.data?.hasPhoto === true, `hasPhoto=${r.data?.hasPhoto}`);
    r = await D.post('/api/notifications/read', {});
    check('(d3) admin tanpa foto tetap bisa beraksi (200)', r.status === 200, `status=${r.status}`);
    dom = await bootDom(BASE, D.jarFetch, '#/dashboard');
    let stayed = false;
    for (let i = 0; i < 40 && !stayed; i++) {
      stayed = dom.window.location.hash === '#/dashboard' && !!dom.window.document.querySelector('#page .page-hero');
      if (!stayed) await sleep(250);
    }
    check('(d4) admin tidak dilempar ke #/profile + tidak ada banner', stayed && !dom.window.document.querySelector('#photo-gate-banner'), `hash=${dom.window.location.hash} banner=${!!dom.window.document.querySelector('#photo-gate-banner')}`);
    try { dom.window.close(); } catch {}
    dom = null;

    // ---------- (e) Hapus foto mengunci lagi ----------
    r = await A.post('/api/profile/avatar/delete', {});
    check('(e1) hapus foto profil berhasil (200)', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await A.get('/api/me');
    check('(e2) /api/me: hasPhoto = false lagi setelah hapus', r.data?.hasPhoto === false, `hasPhoto=${r.data?.hasPhoto}`);
    r = await A.post('/api/notifications/read', {});
    check('(e3) aksi game ditolak lagi 403 + needsPhoto', r.status === 403 && r.data?.needsPhoto === true, `status=${r.status}`);
    dom = await bootDom(BASE, A.jarFetch, '#/dashboard');
    let redirected = false;
    for (let i = 0; i < 40 && !redirected; i++) {
      redirected = dom.window.location.hash === '#/profile';
      if (!redirected) await sleep(250);
    }
    check('(e4) buka #/dashboard sesudah hapus foto → dilempar ke #/profile', redirected, `hash=${dom.window.location.hash}`);
    try { dom.window.close(); } catch {}
    dom = null;
    // Pasang lagi supaya A kembali normal untuk seksi berikut.
    r = await A.post('/api/profile/avatar', { avatar: PNG_1X1 });
    check('(e5) A pasang foto lagi → berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);

    // ---------- (f) Kunci menu: akun tanpa foto hanya boleh Profil (+ Buku) ----------
    const G = makeJar(BASE);
    r = await G.post('/api/auth/register', { email: 'photo_g@test.local', password: 'rahasia123', username: 'photo_g' });
    check('(f1) daftar warga G berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    dom = await bootDom(BASE, G.jarFetch, '#/dashboard');
    redirected = false;
    for (let i = 0; i < 40 && !redirected; i++) {
      redirected = dom.window.location.hash === '#/profile';
      if (!redirected) await sleep(250);
    }
    check('(f2) buka #/dashboard saat tanpa foto → dilempar ke #/profile', redirected, `hash=${dom.window.location.hash}`);
    let bannerAfterRedirect = null;
    for (let i = 0; i < 40 && !bannerAfterRedirect; i++) {
      bannerAfterRedirect = dom.window.document.querySelector('#photo-gate-banner');
      if (!bannerAfterRedirect) await sleep(250);
    }
    check('(f3) banner tetap tampil di halaman profil', !!bannerAfterRedirect);
    let notice = null;
    for (let i = 0; i < 40 && !notice; i++) {
      notice = dom.window.document.querySelector('#photo-gate-notice');
      if (!notice) await sleep(250);
    }
    check('(f4) panel penjelasan #photo-gate-notice tampil di atas baris foto', !!notice);
    const q = (sel) => dom.window.document.querySelector(sel);
    const profileBtn = q('#drawer-nav .nav-item[data-route="profile"]');
    const marketBtn = q('#drawer-nav .nav-item[data-route="market"]');
    const bookBtn = q('#drawer-nav .nav-item[data-route="book"]');
    const settingsBtn = q('#drawer-nav .nav-item[data-route="settings"]');
    const logoutBtn = q('#nav-logout');
    check('(f5) menu Profil tetap terbuka', !!profileBtn && !profileBtn.disabled, `disabled=${profileBtn?.disabled}`);
    check('(f6) menu Pasar terkunci (disabled)', !!marketBtn?.disabled, `disabled=${marketBtn?.disabled}`);
    check('(f7) menu Buku tetap terbuka (baca pengumuman)', !!bookBtn && !bookBtn.disabled, `disabled=${bookBtn?.disabled}`);
    check('(f8) menu Pengaturan terkunci', !!settingsBtn?.disabled, `disabled=${settingsBtn?.disabled}`);
    check('(f9) tombol Keluar tetap terbuka', !!logoutBtn && !logoutBtn.disabled, `disabled=${logoutBtn?.disabled}`);
    const bnProfile = q('#bottom-nav .bottom-nav-item[data-route="profile"]');
    const bnMarket = q('#bottom-nav .bottom-nav-item[data-route="market"]');
    const bnChat = q('#bottom-nav .bottom-nav-item[data-route="chat"]');
    check('(f10) bottom nav Profil terbuka, Pasar + Chat terkunci', !!bnProfile && !bnProfile.disabled && !!bnMarket?.disabled && !!bnChat?.disabled, `profile=${bnProfile?.disabled} market=${bnMarket?.disabled} chat=${bnChat?.disabled}`);
    // Coba paksa buka #/jobs lewat hash — harus mental ke #/profile.
    dom.window.location.hash = '#/jobs';
    let bounced = false;
    for (let i = 0; i < 40 && !bounced; i++) {
      bounced = dom.window.location.hash === '#/profile';
      if (!bounced) await sleep(250);
    }
    check('(f11) paksa buka #/jobs → mental kembali ke #/profile', bounced, `hash=${dom.window.location.hash}`);
    // Upload lewat API lalu refreshMe() di DOM yang sama — menu harus
    // terbuka TANPA reload halaman.
    r = await G.post('/api/profile/avatar', { avatar: PNG_1X1 });
    check('(f12) G upload foto lewat API', r.status === 200 && r.data?.ok, `status=${r.status}`);
    const canRefresh = typeof dom.window.refreshMe === 'function';
    check('(f13) refreshMe tersedia di window', canRefresh);
    if (canRefresh) {
      await dom.window.refreshMe();
      await sleep(500);
      const marketBtn2 = q('#drawer-nav .nav-item[data-route="market"]');
      check('(f14) sesudah upload + refreshMe: menu Pasar terbuka tanpa reload', !!marketBtn2 && !marketBtn2.disabled, `disabled=${marketBtn2?.disabled}`);
      dom.window.route();
      // Tunggu render ulang profil selesai (tombol hapus foto muncul bila
      // pr.avatar terisi) baru cek banner — cek terlalu dini masih melihat
      // render lama yang berbanner.
      let rerendered = false;
      for (let i = 0; i < 40 && !rerendered; i++) {
        rerendered = !!q('#btn-avatar-delete');
        if (!rerendered) await sleep(250);
      }
      check('(f15) sesudah route(): profil ter-render ulang + banner foto hilang', rerendered && !dom.window.document.querySelector('#photo-gate-banner'), `rerendered=${rerendered} banner=${!!dom.window.document.querySelector('#photo-gate-banner')}`);
    }
    try { dom.window.close(); } catch {}
    dom = null;

    // ---------- (g) Foto dulu, baru chat — KEDUA gate aktif, tanpa dead-lock ----------
    // Server kedua: hapus KEDUA gate-off (foto + chat) supaya perilaku
    // produksinya penuh yang dites.
    delete process.env.CHAT_GATE_OFF;
    console.log('[photo-gate] Menyalakan server kedua di port ' + PORT2 + ' (KEDUA gate AKTIF) ...');
    server2 = startServer(PORT2, DB_PATH2);
    const stop2 = () => { try { server2.kill('SIGTERM'); } catch {} };
    const up2 = await waitUp(BASE2);
    check('(g1) server kedua menyala', up2);
    if (up2) {
      const H = makeJar(BASE2);
      r = await H.post('/api/auth/register', { email: 'photo_h@test.local', password: 'rahasia123', username: 'photo_h' });
      check('(g2) daftar warga H berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
      r = await H.post('/api/chat/global', { content: 'halo' });
      check('(g3) chat global tanpa foto ditolak 403 + needsPhoto (foto dulu)', r.status === 403 && r.data?.needsPhoto === true, `status=${r.status} ${r.data?.error || ''}`);
      r = await H.post('/api/profile/avatar', { avatar: PNG_1X1 });
      check('(g4) upload foto tetap boleh walau belum chat (200)', r.status === 200 && r.data?.ok, `status=${r.status} ${r.data?.error || ''}`);
      r = await H.post('/api/chat/global', { content: 'halo dunia' });
      check('(g5) sesudah foto, chat global pertama mengaktifkan (200 + activated)', r.status === 200 && r.data?.activated === true, `status=${r.status} activated=${r.data?.activated}`);
      r = await H.post('/api/notifications/read', {});
      check('(g6) sesudah foto + chat, aksi game boleh (200)', r.status === 200, `status=${r.status}`);
      // Klien: tanpa foto + tanpa chat, buka #/dashboard → harus mendarat
      // di #/profile (bukan #/chat, bukan dead-lock).
      const H2 = makeJar(BASE2);
      r = await H2.post('/api/auth/register', { email: 'photo_h2@test.local', password: 'rahasia123', username: 'photo_h2' });
      check('(g7) daftar warga H2 berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
      dom = await bootDom(BASE2, H2.jarFetch, '#/dashboard');
      let landedProfile = false;
      for (let i = 0; i < 40 && !landedProfile; i++) {
        landedProfile = dom.window.location.hash === '#/profile';
        if (!landedProfile) await sleep(250);
      }
      check('(g8) tanpa foto + tanpa chat, #/dashboard → mendarat di #/profile (bukan #/chat)', landedProfile, `hash=${dom.window.location.hash}`);
      // Upload foto → refreshMe + route() → kini giliran chat-gate: #/chat.
      r = await H2.post('/api/profile/avatar', { avatar: PNG_1X1 });
      check('(g9) H2 upload foto', r.status === 200 && r.data?.ok, `status=${r.status}`);
      await dom.window.refreshMe();
      dom.window.route();
      let landedChat = false;
      for (let i = 0; i < 40 && !landedChat; i++) {
        landedChat = dom.window.location.hash === '#/chat';
        if (!landedChat) await sleep(250);
      }
      check('(g10) sesudah foto + refreshMe + route(): dilempar ke #/chat (giliran chat-gate)', landedChat, `hash=${dom.window.location.hash}`);
      // Chat 1× → refreshMe + route() → bebas, tetap di #/chat, banner hilang.
      r = await H2.post('/api/chat/global', { content: 'akhirnya chat' });
      check('(g11) H2 chat global pertama → activated', r.status === 200 && r.data?.activated === true, `status=${r.status}`);
      await dom.window.refreshMe();
      dom.window.route();
      // Poll HILANGNYA banner (bukan munculnya #chat-list — daftar itu
      // sudah ada dari render lama, jadi poll-nya langsung lolos sebelum
      // route() selesai render ulang dengan ME yang baru).
      let bannersGone = false;
      for (let i = 0; i < 40 && !bannersGone; i++) {
        bannersGone = !dom.window.document.querySelector('#photo-gate-banner') && !dom.window.document.querySelector('#chat-gate-banner');
        if (!bannersGone) await sleep(250);
      }
      check('(g12) sesudah chat + refreshMe + route(): tetap di #/chat, kedua banner hilang',
        bannersGone && dom.window.location.hash === '#/chat',
        `gone=${bannersGone} hash=${dom.window.location.hash} photoBanner=${!!dom.window.document.querySelector('#photo-gate-banner')} chatBanner=${!!dom.window.document.querySelector('#chat-gate-banner')}`);
      try { dom.window.close(); } catch {}
      dom = null;
    }
    stop2();
    server2 = null;
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
    try { if (server2) server2.kill('SIGTERM'); } catch {}
  }
}

main().then(() => {
  console.log(`\n[photo-gate] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}).catch((e) => {
  console.log('[photo-gate] EXCEPTION:', e?.message || e);
  console.log(e?.stack || '');
  process.exitCode = 1;
});
