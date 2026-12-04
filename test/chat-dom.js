// Parlementer — tes DOM chat (jsdom + server sungguhan).
// Perbaikan 1 & 4 (laporan Orang_solo + Khalid):
//   (1) auto-scroll hanya bila sudah di dekat bawah; sedang baca pesan lama
//       ke atas → posisi dipertahankan + tombol "pesan baru" muncul;
//       posisi di bawah → tetap lompat ke bawah.
//   (2) gagal load menampilkan status error yang jelas + retry backoff
//       (bukan diam-diam menampilkan data basi).
//   (3) muat awal memuat pesan TERBARU (server, dites di e2e) — di sini
//       dites sisi DOM: muat awal scroll ke bawah + avatar chat 48px.
// Jalankan: node test/chat-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3459);
const DB_PATH = testDbPath('/tmp/parlementer-chat-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar: node fetch tidak menyimpan cookie sendiri — simpan set-cookie
// dari register/login dan kirim lagi, supaya boot() di jsdom login.
// Node fetch juga tidak bisa mem-parse URL relatif ('/api/...') — resolve
// dulu ke absolut terhadap BASE (di browser ini dilakukan otomatis).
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

// Jar kedua (warga kedua — untuk pesan belum dibaca + DM): cookie terpisah.
let cookie2 = '';
async function jarFetch2(url, opts = {}) {
  const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
  const res = await fetch(full, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie2 ? { Cookie: cookie2 } : {}) },
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie2 = sc.split(';')[0];
  return res;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    // Tunggu server siap: 120x250ms = 30 detik (start bisa lambat saat 2 full suite paralel di 1,5 CPU — v5.7.4).
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[chat-dom] server tidak menyala'); process.exitCode = 1; return; }

    // Daftar 1 warga (cookie jar) — dipakai boot() di jsdom + posting pesan.
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chatdom@test.local', password: 'rahasia123', username: 'chat_dom' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const userId = me.user.id;
    check('warga tes punya citizen + user id', !!citizenId && !!userId, `citizen=${citizenId} user=${userId}`);

    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
      resources: 'usable',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) { window.fetch = jarFetch; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(800);

    check('aplikasi tampil setelah boot (login lewat cookie)', document.querySelector('#app').hidden === false);
    check('fungsi renderChatRoom tersedia di window', typeof window.renderChatRoom === 'function');

    // Buka halaman chat (masih kosong).
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    const list0 = document.querySelector('#chat-list');
    check('halaman chat tampil (daftar + status + tombol pesan baru)', !!list0 && !!document.querySelector('#chat-status') && !!document.querySelector('#chat-new-pill'));
    check('status error tersembunyi saat load berhasil', document.querySelector('#chat-status').hidden === true);
    check('tombol pesan baru tersembunyi saat tidak ada pesan baru', document.querySelector('#chat-new-pill').hidden === true);

    // jsdom tidak punya layout (scrollHeight selalu 0) — palsukan metrik
    // scroll supaya perilaku auto-scroll bisa diuji secara deterministik.
    const list = document.querySelector('#chat-list');
    let st = 0;
    Object.defineProperty(list, 'scrollHeight', { get: () => 3000, configurable: true });
    Object.defineProperty(list, 'clientHeight', { get: () => 500, configurable: true });
    Object.defineProperty(list, 'scrollTop', { get: () => st, set: (v) => { st = v; }, configurable: true });

    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    // 30 pesan awal (chatSince masih 0 → render berikutnya = muat awal).
    const base = Date.now() - 30000;
    for (let i = 1; i <= 30; i++) ins.run(citizenId, 'global', 'pesan awal #' + i, base + i * 1000);

    // [A] Muat awal: 30 pesan terbaru tampil + scroll ke bawah.
    await window.renderChatRoom('global');
    check('muat awal menampilkan 30 pesan', document.querySelectorAll('#chat-list .msg').length === 30, `n=${document.querySelectorAll('#chat-list .msg').length}`);
    check('muat awal scroll ke bawah', st === 3000, `scrollTop=${st}`);

    // [B] Sedang baca ke atas + 2 pesan baru → posisi tetap, penanda muncul.
    st = 100;
    const nowA = Date.now() + 1000;
    ins.run(citizenId, 'global', 'pesan baru A1', nowA);
    ins.run(citizenId, 'global', 'pesan baru A2', nowA + 1000);
    await window.renderChatRoom('global');
    check('baca ke atas: posisi scroll dipertahankan (tidak lompat ke bawah)', st === 100, `scrollTop=${st}`);
    const pill = document.querySelector('#chat-new-pill');
    check('baca ke atas: tombol pesan baru muncul', pill.hidden === false, `hidden=${pill.hidden}`);
    check('tombol pesan baru menyebut jumlah (2 pesan baru)', /2 pesan baru/.test(pill.textContent), pill.textContent);
    check('pesan baru tetap ditambahkan ke daftar (32 pesan)', document.querySelectorAll('#chat-list .msg').length === 32);
    // Klik tombol → lompat ke bawah + penanda hilang.
    pill.click();
    check('klik tombol pesan baru: lompat ke bawah', st === 3000, `scrollTop=${st}`);
    check('klik tombol pesan baru: penanda hilang', pill.hidden === true);

    // [C] Posisi di bawah + 1 pesan baru → tetap scroll ke bawah.
    st = 2450; // 3000 - 2450 - 500 = 50px dari bawah (≤ ambang 80px)
    ins.run(citizenId, 'global', 'pesan baru B1', Date.now() + 3000);
    await window.renderChatRoom('global');
    check('di bawah: pesan baru membuat scroll ke bawah', st === 3000, `scrollTop=${st}`);
    check('di bawah: tombol pesan baru tidak muncul', pill.hidden === true);
    check('total pesan kini 33', document.querySelectorAll('#chat-list .msg').length === 33);

    // [C2] v5.7.5 (Lane 10) — pengelompokan pesan beruntun: 30 pesan awal +
    // A1/A2/B1 semuanya dari warga yang sama, selisih ~1 detik → pesan
    // pertama utuh, 32 sisanya .msg-continued (tanpa avatar/nama berulang);
    // gelembung lanjutan membawa jam via title.
    const allMsgs = [...document.querySelectorAll('#chat-list .msg')];
    const continued = allMsgs.filter((m) => m.classList.contains('msg-continued'));
    check('pengelompokan: 32/33 pesan beruntun jadi lanjutan', continued.length === 32, `n=${continued.length}`);
    check('pengelompokan: pesan pertama bukan lanjutan', allMsgs.length === 33 && !allMsgs[0].classList.contains('msg-continued'));
    check('pengelompokan: gelembung lanjutan membawa jam (title JJ:MM/JJ.MM)', continued.length > 0 && /^\d{2}[:.]\d{2}$/.test(continued[0].querySelector('.msg-bubble')?.getAttribute('title') || ''), continued[0]?.querySelector('.msg-bubble')?.getAttribute('title') || 'tanpa title');
    const cssRes = await fetch(BASE + '/css/style.css');
    const cssText = await cssRes.text();
    check('CSS: gaya .msg-continued ada (avatar tersembunyi + nama hilang)', cssText.includes('.msg-continued .msg-avatar') && cssText.includes('.msg-continued .msg-head'), 'css ' + (cssRes.status === 200 ? '200' : 'gagal'));

    // [D] Gagal load → status error jelas + retry backoff 2 detik.
    const scheduled = [];
    const origSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      const id = origSetTimeout(fn, ms, ...args);
      scheduled.push({ fn, ms, id });
      return id;
    };
    const realFetch = window.fetch;
    window.fetch = async () => { throw new Error('koneksi putus (simulasi)'); };
    await window.renderChatRoom('global');
    const statusEl = document.querySelector('#chat-status');
    check('gagal load: status error tampil', statusEl.hidden === false, `hidden=${statusEl.hidden}`);
    check('status error menyebut gagal memuat chat', /Gagal memuat chat/.test(statusEl.textContent), statusEl.textContent.slice(0, 80));
    check('status error punya tombol Coba lagi', !!document.querySelector('#chat-retry'));
    const retry = scheduled.find((s) => s.ms === 2000);
    check('retry dijadwalkan dengan backoff awal 2 detik', !!retry, `jadwal=${scheduled.map((s) => s.ms).join(',')}`);
    // Batalkan timer asli (supaya tidak mengganggu), lalu jalankan callback
    // retry secara manual setelah fetch dipulihkan → status hilang.
    if (retry) window.clearTimeout(retry.id);
    window.setTimeout = origSetTimeout;
    window.fetch = realFetch;
    if (retry) { retry.fn(); await sleep(600); }
    check('setelah retry berhasil: status error hilang', document.querySelector('#chat-status').hidden === true);

    // [E] Avatar chat tampil 48px (Perbaikan 5).
    const TINY_JPEG_SM = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9]).toString('base64');
    db.prepare('UPDATE users SET avatar_sm = ? WHERE id = ?').run(TINY_JPEG_SM, userId);
    db.close();
    window.route(); // render ulang chat (muat awal) dengan avatar terisi
    await sleep(800);
    const avatarImg = document.querySelector('#chat-list .msg-avatar img');
    check('pesan chat memakai foto avatar (img)', !!avatarImg);
    check('avatar chat tampil 48×48px', !!avatarImg && avatarImg.style.width === '48px' && avatarImg.style.height === '48px', avatarImg ? `${avatarImg.style.width}×${avatarImg.style.height}` : 'tidak ada img');

    // [F] Berita: sampul + gambar di isi (Orang_solo).
    const npRes = await jarFetch(BASE + '/api/press/newspaper', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Kabar ChatDom' }),
    });
    const npJson = await npRes.json();
    check('dirikan koran untuk tes gambar artikel', npRes.status === 200 && !!npJson.newspaperId, `status=${npRes.status} ${npJson.error || ''}`);
    const artRes = await jarFetch(BASE + '/api/press/articles', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newspaper_id: npJson.newspaperId, title: 'Artikel Gambar ChatDom',
        content: 'Isi artikel bergambar yang cukup panjang untuk aturan minimal. [gambar:' + TINY_JPEG_SM + ']',
        cover: TINY_JPEG_SM, cover_sm: TINY_JPEG_SM,
      }),
    });
    const artJson = await artRes.json();
    check('terbitkan artikel bergambar (sampul + 1 gambar isi)', artRes.status === 200 && !!artJson.articleId, `status=${artRes.status} ${artJson.error || ''}`);
    window.location.hash = '#/press/' + artJson.articleId;
    window.route();
    await sleep(800);
    const coverImg = document.querySelector('.article-cover');
    check('halaman artikel: sampul penuh tampil', !!coverImg && (coverImg.getAttribute('src') || '').startsWith('data:image/jpeg'), coverImg ? coverImg.getAttribute('src').slice(0, 30) : 'tidak ada img');
    const bodyImg = document.querySelector('.article-img');
    check('halaman artikel: gambar di isi dirender sebagai <img>', !!bodyImg && (bodyImg.getAttribute('src') || '').startsWith('data:image/jpeg'), bodyImg ? bodyImg.getAttribute('src').slice(0, 30) : 'tidak ada img');
    window.location.hash = '#/press';
    window.route();
    await sleep(800);
    const listThumb = document.querySelector('.article-thumb');
    check('daftar artikel: thumbnail sampul tampil', !!listThumb && (listThumb.getAttribute('src') || '').startsWith('data:image/jpeg'));
    // Render isi: <script> + penanda jahat jadi teks biasa (bukan elemen).
    const evil = window.renderArticleContent('teks <script>alert(1)</script> [gambar:javascript:alert(2)]');
    check('render isi: <script> di-escape (tidak ada tag script)', !evil.includes('<script>') && evil.includes('&lt;script&gt;'), evil.slice(0, 80));
    check('render isi: penanda javascript: tidak jadi <img>', !evil.includes('<img'), evil.slice(0, 80));
    const good = window.renderArticleContent('teks [gambar:' + TINY_JPEG_SM + '] akhir');
    check('render isi: penanda valid jadi <img> data URL', good.includes('<img src="data:image/jpeg;base64,') && good.includes('class="article-img"'), good.slice(0, 80));
    // Editor: kontrol sampul + sisipkan gambar ada.
    window.location.hash = '#/press/new';
    window.route();
    await sleep(600);
    check('editor artikel: input sampul + tombol sisipkan gambar tampil', !!document.querySelector('#art-cover-file') && !!document.querySelector('#btn-art-inline'));

    // [H] v5.0.1 (laporan Vincent, Discord #bugs 28 Nov 2026): bagikan
    // artikel → langsung masuk Obrolan Global dan pesan + pratinjau
    // artikelnya langsung terlihat di sana (dulu hanya toast, pemain harus
    // membuka chat sendiri dan tidak menemukan pesannya).
    window.location.hash = '#/press/' + artJson.articleId;
    window.route();
    await sleep(800);
    check('halaman artikel tampil lagi (tombol bagikan ada)', !!document.querySelector('#btn-share-article'));
    check('tidak ada id ganda: 1 #btn-share (HUD) + 1 #btn-share-article', document.querySelectorAll('#btn-share').length === 1 && !!document.querySelector('#btn-share-article'));
    document.querySelector('#btn-share-article')?.click();
    await sleep(1200);
    check('klik Bagikan: langsung pindah ke Obrolan Global', window.location.hash === '#/chat', `hash=${window.location.hash}`);
    const sharedMsgs = [...document.querySelectorAll('#chat-list .msg')].map((m) => m.textContent);
    check('pesan share tampil di chat Global', sharedMsgs.some((t) => t.includes('Baca artikel ini:')), `n=${sharedMsgs.length}`);
    const preview = document.querySelector('#chat-list .msg .article-preview');
    check('pesan share membawa pratinjau artikel (judul + ARTIKEL)', !!preview && /ARTIKEL/.test(preview.textContent) && preview.textContent.includes('Artikel Gambar ChatDom'), preview?.textContent.slice(0, 80) || 'tidak ada pratinjau');

    // [G] Redesain dunia: tab WILAYAH (bukan NEGARA) + room region_<id>.
    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    // Label tab dibersihkan dari lencana jumlah (v5.4.0) sebelum dibandingkan.
    const tabLabels = [...document.querySelectorAll('.chat-tabs .tab')].map((t) => t.textContent.replace(/\+?\d+/g, '').trim());
    check('tab chat: WILAYAH tampil (ganti NEGARA)', tabLabels.includes('WILAYAH'), tabLabels.join(','));
    check('tab chat: NEGARA sudah tidak ada', !tabLabels.includes('NEGARA'), tabLabels.join(','));
    const dbG = new DatabaseSync(DB_PATH);
    const myRegionId = me.citizen.region_id;
    const myRoom = 'region_' + myRegionId;
    dbG.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)').run(citizenId, myRoom, 'pesan wilayah satu', Date.now() - 1000);
    dbG.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)').run(citizenId, myRoom, 'pesan wilayah dua', Date.now());
    dbG.close();
    // Navigasi via hash SAJA (tanpa window.route() langsung — hashchange
    // sudah memicu route; memanggil route() dua kali bersamaan membuat
    // renderChatRoom pertama menempel di #chat-list yang sudah ditimpa
    // eksekusi kedua sehingga daftar tampak kosong).
    window.location.hash = '#/chat/wilayah';
    await sleep(1200);
    if (!document.querySelectorAll('#chat-list .msg').length) {
      await window.renderChatRoom(myRoom);
      await sleep(500);
    }
    const wilayahTitle = document.querySelector('.chat-title')?.textContent || '';
    check('halaman chat wilayah: judul OBROLAN WILAYAH', /OBROLAN WILAYAH/.test(wilayahTitle), wilayahTitle);
    const wilayahMsgs = [...document.querySelectorAll('#chat-list .msg')].map((m) => m.textContent);
    check('room wilayah sendiri menampilkan pesannya', wilayahMsgs.some((t) => t.includes('pesan wilayah satu')) && wilayahMsgs.some((t) => t.includes('pesan wilayah dua')), `n=${wilayahMsgs.length}`);
    const activeTab = document.querySelector('.chat-tabs .tab.active')?.textContent.replace(/\+?\d+/g, '').trim();
    check('tab WILAYAH aktif di room wilayah', activeTab === 'WILAYAH', `aktif=${activeTab}`);
    const regionsG = await (await jarFetch(BASE + '/api/regions')).json();
    const otherRegion = (regionsG.regions || []).find((x) => x.id !== myRegionId);
    const getOther = await jarFetch(BASE + '/api/chat/region_' + otherRegion.id);
    check('baca room wilayah orang lain ditolak (404)', getOther.status === 404, `status=${getOther.status}`);
    const postOther = await jarFetch(BASE + '/api/chat/region_' + otherRegion.id, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'pesan ke wilayah orang lain tes' }),
    });
    check('kirim ke room wilayah orang lain ditolak (404)', postOther.status === 404, `status=${postOther.status}`);
    const getNegara = await jarFetch(BASE + '/api/chat/negara');
    check("room 'negara' lama ditolak (404)", getNegara.status === 404, `status=${getNegara.status}`);

    // [I] v5.4.0 — kolom chat ala Parlementum (bukan full 1 layar).
    const col = document.querySelector('.chat-column');
    check('chat dibungkus kolom (.chat-column)', !!col, col ? 'ada' : 'tidak ada');
    check('daftar chat berada di dalam kolom', !!col && !!col.querySelector('#chat-list'));
    check('input + tombol KIRIM berada di dalam kolom', !!col && !!col.querySelector('#chat-text') && !!col.querySelector('#btn-send'));
    check('tab chat memakai kelas chat-tab', document.querySelectorAll('.chat-tabs .chat-tab').length === 3, `n=${document.querySelectorAll('.chat-tabs .chat-tab').length}`);
    const msgRow = document.querySelector('#chat-list .msg-row');
    check('pesan memakai baris gelembung + aksi (.msg-row)', !!msgRow);
    const repBtn = document.querySelector('#chat-list .msg [data-report]');
    const blkBtn = document.querySelector('#chat-list .msg [data-block]');
    check('ikon laporkan/blokir tetap ada (ikon saja, aria-label)', !!repBtn && !!blkBtn && repBtn.getAttribute('aria-label') === 'Laporkan pesan' && blkBtn.getAttribute('aria-label') === 'Blokir warga', `${repBtn?.textContent.trim()} / ${blkBtn?.textContent.trim()}`);
    check('nama pengirim tampil (kelas msg-name)', !!document.querySelector('#chat-list .msg-name'));

    // [J] v5.4.0 — lencana pesan belum dibaca di tab (ala Parlementum).
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chatdom2@test.local', password: 'rahasia123', username: 'chat_dom2' }),
    });
    check('warga kedua terdaftar (untuk pesan belum dibaca)', reg2.status === 200 && !!cookie2, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;
    // Sisipkan langsung via DB (hindari cooldown kirim 5 detik antar pesan).
    const dbJ = new DatabaseSync(DB_PATH);
    const insJ = dbJ.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const nowJ = Date.now();
    insJ.run(citizen2, 'global', 'pesan belum dibaca global', nowJ);
    insJ.run(citizen2, 'indonesia', 'pesan belum dibaca indonesia', nowJ + 1000);
    dbJ.close();
    // Pesan sendiri tidak dihitung + endpoint unread mengembalikan angka nyata.
    const unread1 = await (await jarFetch(BASE + '/api/chat/unread')).json();
    check('GET /api/chat/unread: global 1 + indonesia 1 (pesan sendiri tidak dihitung)', unread1.unread?.global === 1 && unread1.unread?.indonesia === 1 && unread1.unread?.wilayah === 0, JSON.stringify(unread1.unread));
    // Buka chat Global: lencana Global hilang (sudah dibaca), Indonesia tetap 1.
    window.location.hash = '#/chat';
    window.route();
    await sleep(1200);
    const tabGlobal = document.querySelector('.chat-tabs .tab[data-room="global"]');
    const tabIndo = document.querySelector('.chat-tabs .tab[data-room="indonesia"]');
    check('tab Global: lencana hilang setelah dibuka (sudah dibaca)', !!tabGlobal && !tabGlobal.querySelector('.chat-count'), tabGlobal?.textContent.trim());
    check('tab Indonesia: lencana 1 tetap tampil', !!tabIndo && tabIndo.querySelector('.chat-count')?.textContent === '1', tabIndo?.textContent.trim());
    const unread2 = await (await jarFetch(BASE + '/api/chat/unread')).json();
    check('setelah dibuka: unread global 0, indonesia tetap 1', unread2.unread?.global === 0 && unread2.unread?.indonesia === 1, JSON.stringify(unread2.unread));
    // [J2] v5.7.5 (Lane 10) — pengelompokan: pesan warga kedua (pengirim
    // lain) memutus giliran — tampil utuh, bukan lanjutan. Catatan: [J]
    // membuka chat via hash + route() sekaligus — race renderChatRoom
    // (lihat komentar [G]) bisa membuat daftar tampak kosong sesaat;
    // navigasi ulang via hash SAJA (satu route()) supaya daftar terisi.
    window.location.hash = '#/chat/wilayah';
    await sleep(900);
    window.location.hash = '#/chat';
    await sleep(1200);
    const unreadMsgs = [...document.querySelectorAll('#chat-list .msg')];
    const lastUnreadMsg = unreadMsgs[unreadMsgs.length - 1];
    check('pengelompokan: pesan pengirim lain memutus giliran (bukan lanjutan)', !!lastUnreadMsg && !lastUnreadMsg.classList.contains('msg-continued') && lastUnreadMsg.textContent.includes('pesan belum dibaca global'), lastUnreadMsg?.textContent.slice(0, 60) || 'tidak ada pesan');
    // Endpoint read menolak ruangan yang bukan tab / bukan milik sendiri.
    const badRead = await jarFetch(BASE + '/api/chat/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: 'negara' }) });
    check('POST /api/chat/read ruangan tidak dikenal ditolak (400)', badRead.status === 400, `status=${badRead.status}`);

    // [K] v5.4.0 — bug DM (tiket LIO #47): pesan menumpuk di atas karena
    // tidak pernah di-scroll ke bawah saat dibuka.
    // Palsukan metrik scroll di prototype (jsdom tidak punya layout).
    const elProto = window.Element.prototype;
    const origSH = Object.getOwnPropertyDescriptor(elProto, 'scrollHeight');
    const origST = Object.getOwnPropertyDescriptor(elProto, 'scrollTop');
    let dmSt = -1;
    Object.defineProperty(elProto, 'scrollHeight', { get() { return this.id === 'dm-list' ? 3000 : (origSH?.get ? origSH.get.call(this) : 0); }, configurable: true });
    Object.defineProperty(elProto, 'scrollTop', { get() { return this.id === 'dm-list' ? dmSt : (origST?.get ? origST.get.call(this) : 0); }, set(v) { if (this.id === 'dm-list') dmSt = v; else if (origST?.set) origST.set.call(this, v); }, configurable: true });
    // Warga kedua mengirim DM ke warga pertama (DM tidak kena cooldown kirim).
    const dmSend = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'halo, ini DM pertama' }) });
    check('warga kedua mengirim DM ke warga pertama', dmSend.status === 200, `status=${dmSend.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    check('buka DM: scroll turun ke pesan terbaru', dmSt === 3000, `scrollTop=${dmSt}`);
    check('DM tampil di daftar (isi pesan terlihat)', [...document.querySelectorAll('#dm-list .msg')].some((m) => m.textContent.includes('halo, ini DM pertama')));
    check('DM dibungkus kolom yang sama (.chat-column)', !!document.querySelector('.chat-column #dm-list'));
    // Kirim balasan → render ulang → scroll lagi ke bawah.
    dmSt = -1;
    document.querySelector('#dm-text').value = 'balasan DM';
    document.querySelector('#btn-dm-send')?.click();
    await sleep(1200);
    check('kirim DM: render ulang + scroll ke bawah lagi', dmSt === 3000, `scrollTop=${dmSt}`);
    check('balasan DM tampil', [...document.querySelectorAll('#dm-list .msg')].some((m) => m.textContent.includes('balasan DM')));
    // [K2] v5.7.5 (Lane 10) — pengelompokan DM: balasan kedua dari pengirim
    // yang sama dalam 60 detik jadi lanjutan (tanpa avatar/nama berulang);
    // balasan pertama bukan lanjutan karena pengirimnya berganti.
    dmSt = -1;
    document.querySelector('#dm-text').value = 'balasan DM kedua';
    document.querySelector('#btn-dm-send')?.click();
    await sleep(1200);
    const dmMsgs = [...document.querySelectorAll('#dm-list .msg')];
    check('DM: 3 pesan tampil setelah balasan kedua', dmMsgs.length === 3, `n=${dmMsgs.length}`);
    check('DM: balasan kedua jadi lanjutan (msg-continued)', dmMsgs.length === 3 && dmMsgs[2].classList.contains('msg-continued') && dmMsgs[2].textContent.includes('balasan DM kedua'));
    check('DM: balasan pertama bukan lanjutan (pengirim berganti)', dmMsgs.length === 3 && !dmMsgs[1].classList.contains('msg-continued'));
    // Kembalikan descriptor prototype.
    if (origSH) Object.defineProperty(elProto, 'scrollHeight', origSH); else delete elProto.scrollHeight;
    if (origST) Object.defineProperty(elProto, 'scrollTop', origST); else delete elProto.scrollTop;

    // [O] v8.0.21 (Lane 10) — sorotan @mention di isi chat + DM: "@nama"
    // jadi tautan emas ke profil; sebutan ke diri sendiri (ME.username =
    // chat_dom) memakai kelas mention-self; isi tetap di-escape dulu
    // (tag HTML kiriman tidak jadi markup); alamat email tidak disorot.
    check('fungsi highlightMentions tersedia di window', typeof window.highlightMentions === 'function');
    const hmOther = window.highlightMentions('halo @chat_dom2, gabung yuk');
    check('mention warga lain jadi tautan .mention ke profilnya', hmOther.includes('<a class="mention"') && hmOther.includes('data-goto="#/profile/chat_dom2"') && hmOther.includes('>@chat_dom2</a>'), hmOther.slice(0, 120));
    const hmSelf = window.highlightMentions('@chat_dom halo bos');
    check('mention diri sendiri memakai kelas mention-self', hmSelf.includes('class="mention mention-self"') && hmSelf.includes('>@chat_dom</a>'), hmSelf.slice(0, 120));
    const hmXss = window.highlightMentions('<script>alert(1)</script> @chat_dom2');
    check('mention: isi tetap di-escape (tidak ada tag script)', !hmXss.includes('<script>') && hmXss.includes('&lt;script&gt;') && hmXss.includes('>@chat_dom2</a>'), hmXss.slice(0, 100));
    const hmMail = window.highlightMentions('kirim ke a@b.com ya');
    check('mention: alamat email tidak disorot', !hmMail.includes('class="mention'), hmMail);
    const hmShort = window.highlightMentions('hai @ab, apa kabar');
    check('mention: nama < 3 karakter tidak disorot', !hmShort.includes('class="mention'), hmShort);
    // Ter-render di chat Global: sisipkan via DB (hindari cooldown 5 dtk).
    // CATATAN race (temuan v5.7.28): hash + route() eksplisit bisa jalan
    // DOBEL — renderChatRoom kedua ditolak guard chatLoading sementara
    // daftar pertama sudah terlepas dari DOM → daftar tampak kosong.
    // Jadi navigasi HANYA via hash (seperti [J2]), lalu poll sampai
    // daftar terisi (maks ~10 dtk).
    const dbO = new DatabaseSync(DB_PATH);
    dbO.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)').run(citizen2, 'global', 'halo @chat_dom, gabung partaiku yuk', Date.now());
    dbO.close();
    window.location.hash = '#/chat';
    let mentionLink = null;
    for (let i = 0; i < 20 && !mentionLink; i++) {
      await sleep(500);
      const chatMsgsO = [...document.querySelectorAll('#chat-list .msg')];
      mentionLink = chatMsgsO[chatMsgsO.length - 1]?.querySelector('.msg-bubble .mention') || null;
    }
    check('chat Global: pesan berisi @mention ter-render sebagai tautan', !!mentionLink && mentionLink.textContent === '@chat_dom', mentionLink?.outerHTML.slice(0, 120) || 'tidak ada .mention');
    check('chat Global: mention diri sendiri ter-render mention-self', !!mentionLink && mentionLink.classList.contains('mention-self'));
    // Ter-render di DM: warga kedua mengirim DM berisi mention (DM tidak
    // kena cooldown kirim).
    const dmMention = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'dm buat @chat_dom ya' }) });
    check('DM berisi mention terkirim', dmMention.status === 200, `status=${dmMention.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1200);
    const dmMentionLink = [...document.querySelectorAll('#dm-list .msg-bubble .mention')].pop();
    check('DM: @mention ter-render sebagai tautan mention-self', !!dmMentionLink && dmMentionLink.textContent === '@chat_dom' && dmMentionLink.classList.contains('mention-self'), dmMentionLink?.outerHTML.slice(0, 120) || 'tidak ada .mention');
    // CSS: gaya .mention + .mention-self ada.
    const cssO = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: gaya .mention + .mention-self ada', cssO.includes('.msg-bubble .mention') && cssO.includes('.msg-bubble .mention-self'), 'css ' + cssO.length + ' karakter');

    // [L] v5.4.0 — bug kartu MILITER dashboard "0/undefined unit": /api/me
    // kini mengirim cap (50 + 10×level).
    const meL = await (await jarFetch(BASE + '/api/me')).json();
    const expCap = 50 + 10 * meL.citizen.level;
    check('/api/me: military.cap = 50+10×level', meL.military?.cap === expCap, `cap=${meL.military?.cap} level=${meL.citizen.level}`);
    window.location.hash = '#/dashboard';
    window.route();
    await sleep(1000);
    const milCard = document.querySelector('#dash-military')?.textContent || '';
    check('dashboard: kartu MILITER menampilkan jumlah/batas unit', new RegExp(`0/${expCap} unit`).test(milCard), milCard.slice(0, 120));
    check('dashboard: kartu MILITER tidak menampilkan undefined', !/undefined/.test(milCard), milCard.slice(0, 120));

    // [M] v5.7.1 — Clueless: checklist "Mulai di Sini" di ATAS dashboard +
    // tombol CARA MAIN. Warga tes Level 1 tanpa pekerjaan/partai — TAPI
    // langkah roti SUDAH selesai: paket awal pendaftaran memberi 3 Makanan
    // T1 (src/api-core.js), jadi fillInventory async mencoret langkah 2
    // dan (v5.7.5) menggerakkan progres ke 1 dari 3. Komentar lama yang
    // bilang warga tes "tanpa roti" keliru — roti itu dari paket awal.
    // [M2] v5.7.5 (Freya, Lane 9): checklist punya bilah progres emas +
    // label "X dari 3 langkah selesai"; baris parlemen DINAMIS — teks
    // hardcode "malam ini 28 Nov jam 20.00 WIB" sudah kedaluwarsa sejak
    // parlemen dibuka 28 Nov 20:00 WIB, kini tampil "sudah dibuka" (atau
    // countdown bila belum dibuka). Cek lama yang menegaskan tanggal
    // hardcode itu ikut diubah karena batch ini mengubah barisnya.
    const starter = document.querySelector('#dash-starter')?.textContent || '';
    // v7.0.19: baris parlemen PINDAH ke luar kartu #dash-starter
    // (jadi #dash-parliament-note) supaya infonya tidak hilang saat
    // kartu auto-hilang 3/3 — cek di teks dashboard, bukan teks kartu.
    const pageTxt = document.querySelector('#page')?.textContent || '';
    check('dashboard: kartu MULAI DI SINI tampil di atas', starter.includes('MULAI DI SINI') && starter.includes('3 LANGKAH PERTAMA'), starter.slice(0, 120));
    check('dashboard: tombol CARA MAIN ada', !!document.querySelector('#dash-starter [data-goto="#/book"]'), starter.slice(0, 120));
    check('dashboard: checklist menampilkan 3 langkah (kerja/roti/partai)', starter.includes('1. Kerja') && starter.includes('2. Makan roti') && starter.includes('3. Gabung partai'), starter.slice(0, 300));
    check('dashboard: langkah roti tercoret dari paket awal (3 Makanan T1)', starter.includes('✅ 2. Makan roti'), starter.slice(0, 300));
    // v6.0.0 (Squad F): nama tombol benar + langkah partai menjelaskan
    // status lamaran "Menunggu" (bukan janji pindah wilayah).
    check('dashboard: checklist pakai nama tombol benar "KERJAKAN SEMUA ENERGI" (bukan SATU GILIRAN)', starter.includes('KERJAKAN SEMUA ENERGI') && !starter.includes('KERJAKAN SATU GILIRAN'), starter.slice(0, 300));
    check('dashboard: langkah partai menjelaskan status "Menunggu" (lamaran)', starter.includes('Menunggu'), starter.slice(0, 400));
    check('dashboard: checklist punya label progres "1 dari 3 langkah selesai"', starter.includes('1 dari 3 langkah selesai'), starter.slice(0, 200));
    check('dashboard: checklist punya bilah progres emas 33%', document.querySelector('#starter-progress-fill')?.style.width === '33%' && !!document.querySelector('.starter-progress.bar.gold'), document.querySelector('#starter-progress-fill')?.outerHTML || 'tidak ada');
    check('dashboard: bilah progres punya role progressbar + aria 1/3', document.querySelector('.starter-progress')?.getAttribute('role') === 'progressbar' && document.querySelector('.starter-progress')?.getAttribute('aria-valuenow') === '1', document.querySelector('.starter-progress')?.outerHTML || 'tidak ada');
    check('dashboard: baris parlemen dinamis — tanpa tanggal kedaluwarsa "malam ini 28 Nov" / "2 Des"', !pageTxt.includes('malam ini 28 Nov') && !pageTxt.includes('2 Des'), pageTxt.slice(0, 200));
    check('dashboard: baris parlemen dinamis — "sudah dibuka" (parlemen buka 28 Nov 20.00 WIB) atau countdown bila belum', pageTxt.includes('Parlemen sudah dibuka') || pageTxt.includes('Parlemen dibuka'), pageTxt.slice(0, 200));

    // [N] v5.7.1 — Clueless: FAQ di atas Obrolan Global + kartu ajakan
    // partai + penjelasan partai ≠ pindah wilayah (halaman Partai & Peta).
    window.location.hash = '#/chat';
    window.route();
    await sleep(1000);
    const faq = document.querySelector('.chat-faq')?.textContent || '';
    check('chat Global: kartu FAQ tampil di atas chat', faq.includes('PERTANYAAN YANG SERING DITANYA'), faq.slice(0, 100));
    check('chat Global: FAQ menjawab cara main + beli roti + cara kerja', faq.includes('Baru main') && faq.includes('Beli roti') && faq.includes('Cara kerja'), faq.slice(0, 200));
    // v6.0.0 (Squad F): FAQ pakai nama tombol yang benar.
    check('chat Global: FAQ pakai nama tombol benar "KERJAKAN SEMUA ENERGI"', faq.includes('KERJAKAN SEMUA ENERGI') && !faq.includes('KERJAKAN SATU GILIRAN'), faq.slice(0, 300));
    // Partai: naikkan level warga tes via DB, dirikan partai, bagikan ke chat.
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id = ?').run(citizenId);
      db.close();
    }
    const partyRes = await (await jarFetch(BASE + '/api/parties', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Partai ChatDom', tag: 'CHD', ideology: 'Progresif', type: 'open' }) })).json();
    check('dirikan partai tes (200)', !!partyRes.partyId, JSON.stringify(partyRes));
    // Cooldown chat 5 detik (bagikan artikel di atas memakai warga yang
    // sama) — tunggu lewat dulu supaya bagikan partai tidak kena 400.
    await sleep(6000);
    const shareRes = await jarFetch(BASE + '/api/chat/global', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'Gabung partaiku: Partai ChatDom [CHD]!', party_id: partyRes.partyId }) });
    check('bagikan partai ke Obrolan Global (200)', shareRes.status === 200, `status=${shareRes.status}`);
    // Cek ini menguji tombol GABUNG untuk penonton BUKAN anggota — tapi
    // warga tes ini pendiri partainya, dan interval refreshMe 30 dtk bisa
    // menyegarkan ME.party sebelum render sehingga tombol benar
    // disembunyikan (cek jadi bergantung waktu — gagal 2x beruntun setelah
    // sync Lane 10 menggeser fase waktunya). Bekukan ME.party = null
    // supaya cek deterministik; perilaku anggota (tombol tersembunyi)
    // sudah terbukti oleh kegagalan itu sendiri.
    window.eval('ME.party = null');
    await window.renderChatRoom('global');
    await sleep(300);
    const partyCard = document.querySelector('#chat-list .msg .article-preview');
    check('chat: kartu ajakan partai tampil dengan nama partai', !!partyCard && partyCard.textContent.includes('Partai ChatDom'), partyCard?.textContent.slice(0, 120) || '');
    check('chat: kartu partai punya tombol GABUNG PARTAI', !!document.querySelector('#chat-list [data-join-party]'), (document.querySelector('#chat-list')?.textContent || '').slice(-200));
    window.location.hash = '#/parties';
    window.route();
    await sleep(1000);
    const partiesTxt = document.querySelector('#page')?.textContent || '';
    check('halaman Partai: penjelasan gabung partai ≠ pindah wilayah', partiesTxt.includes('GABUNG PARTAI ≠ PINDAH WILAYAH'), partiesTxt.slice(0, 200));
    window.location.hash = '#/map';
    window.route();
    await sleep(1000);
    const mapTxt = document.querySelector('#page')?.textContent || '';
    check('halaman Peta: penjelasan pindah ke Jakarta (bepergian vs pindah kewarganegaraan)', mapTxt.includes('MAU PINDAH KE JAKARTA?') && mapTxt.includes('Bepergian') && mapTxt.includes('Pindah kewarganegaraan'), mapTxt.slice(0, 200));

    // [O] v6.0.0 (Squad F): slug tak dikenal → halaman 404, bukan
    // dashboard diam-diam.
    window.location.hash = '#/tidak-ada';
    window.route();
    await sleep(1000);
    const nfTxt = document.querySelector('#page')?.textContent || '';
    check('404: slug tak dikenal menampilkan HALAMAN TIDAK DITEMUKAN', nfTxt.includes('HALAMAN TIDAK DITEMUKAN') && nfTxt.includes('#/tidak-ada'), nfTxt.slice(0, 200));
    check('404: ada tombol kembali ke Dashboard', !!document.querySelector('#page [data-goto="#/dashboard"]'), nfTxt.slice(0, 200));

    dom.window.close();
    console.log(`\n[chat-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }
}

main().catch((e) => { console.error('[chat-dom] ERROR:', e); process.exit(1); });
