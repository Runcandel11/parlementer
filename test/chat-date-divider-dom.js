// Parlementer — tes DOM pembatas tanggal di chat & DM (v8.0.73, Lane 10).
// Obrolan lintas hari selama ini tampil sebagai satu aliran tanpa jeda —
// pemain harus mengintip jam tiap pesan untuk tahu mana yang kemarin.
// Kini pesan dipisah garis + label hari ("Hari ini" / "Kemarin" / tanggal)
// saat hari berganti, di ruangan chat maupun thread DM.
// Membuktikan di UI sungguhan (jsdom + server):
//   (1) VERSI: /api/world melaporkan 8.0.73;
//   (2) index.html memuat app.min.js ber-?v=8.0.73;
//   (3) chat global: pesan 3 hari lalu + kemarin + hari ini (2 pesan,
//       yang kedua lanjutan <60 dtk) → TEPAT 3 pembatas .msg-date berlabel
//       [tanggal, "Kemarin", "Hari ini"] dalam urutan kronologis, pesan
//       lanjutan tetap .msg-continued tanpa pembatas baru;
//   (4) polling: pesan baru hari ini lewat API + render ulang → jumlah
//       pembatas TETAP 3 (tidak ada duplikat "Hari ini");
//   (5) DM: pesan kemarin + hari ini → 2 pembatas ["Kemarin", "Hari ini"];
//   (6) CSS: aturan .msg-date ada di style.css.
// Jalankan: flock /tmp/parl-test.lock node test/chat-date-divider-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3572);
const DB_PATH = testDbPath('/tmp/parlementer-chat-date-divider-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.73';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar() {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
const jarFetch = makeJar();
const jarFetch2 = makeJar();

// Pukul 20:00 lokal N hari lalu — aman dari batas tengah malam (bukan
// "kemarin 23:59" yang rawan geser hari karena jeda eksekusi tes).
const atDay = (daysAgo) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(20, 0, 0, 0);
  return d.getTime();
};
const fmtDateId = (ts) => new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-date-divider-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-date-divider-dom-test-secret' },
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
    if (!up) { console.log('[chat-date-divider-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.73', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: app.min.js ber-?v=8.0.73', indexHtml.includes('/js/app.min.js?v=8.0.73'));

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'divider1@test.local', password: 'rahasia123', username: 'divider_satu' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'divider2@test.local', password: 'rahasia123', username: 'divider_dua' }),
    });
    check('daftar warga tes 2 berhasil', reg2.status === 200, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;
    check('warga tes punya citizen id', !!citizenId && !!citizen2, `c1=${citizenId} c2=${citizen2}`);

    const t3 = atDay(3);
    const t1 = atDay(1);
    const t0 = Date.now();

    const htmlNoFonts = indexHtml
      .replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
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

    // [A] Chat global: 3 pembatas dalam urutan kronologis.
    window.location.hash = '#/chat';
    window.route();
    await sleep(1200);
    // Seed langsung ke DB SETELAH rute (pola chat-mention-dom.js): seed
    // sebelum rute + route() ganda via hashchange membuat render pertama
    // menempel di daftar lama yang sudah diganti — .msg-name 0 meski API
    // mengembalikan pesan. Pesan lintas hari tidak bisa dibuat lewat API
    // yang selalu memakai Date.now(), jadi seed via DatabaseSync.
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    ins.run(citizen2, 'global', 'pesan tiga hari lalu', t3);
    ins.run(citizen2, 'global', 'pesan kemarin', t1);
    ins.run(citizen2, 'global', 'pesan hari ini pertama', t0);
    ins.run(citizen2, 'global', 'pesan hari ini lanjutan', t0 + 30000);
    db.close();
    check('seed 4 pesan chat lintas hari ke DB', true);
    for (let i = 0; i < 8 && !document.querySelectorAll('.msg-name').length; i++) {
      await window.renderChatRoom('global');
      await sleep(300);
    }
    const chatList = document.querySelector('#chat-list');
    check('halaman chat tampil (daftar #chat-list ada)', !!chatList);
    const dividers = [...(chatList?.querySelectorAll('.msg-date') || [])].map((el) => el.textContent.trim());
    const expectedLabels = [fmtDateId(t3), 'Kemarin', 'Hari ini'];
    check('chat: TEPAT 3 pembatas tanggal', dividers.length === 3, `n=${dividers.length} labels=${JSON.stringify(dividers)}`);
    check('chat: label pembatas [tanggal, Kemarin, Hari ini]', JSON.stringify(dividers) === JSON.stringify(expectedLabels), JSON.stringify(dividers));
    const msgs = [...(chatList?.querySelectorAll('.msg') || [])];
    check('chat: 4 pesan tampil', msgs.length === 4, `n=${msgs.length}`);
    check('chat: pesan lanjutan hari ini tetap .msg-continued', msgs[3]?.classList.contains('msg-continued') === true);
    // Urutan anak daftar: pembatas → pesan, pembatas → pesan, pembatas →
    // pesan, pesan (lanjutan) — pembatas selalu tepat sebelum harinya.
    const seq = [...(chatList?.children || [])].map((el) => (el.classList.contains('msg-date') ? 'D' : 'M')).join('');
    check('chat: urutan elemen D-M-D-M-D-M-M', seq === 'DMDMDMM', seq);

    // [B] Polling: pesan baru hari ini → tidak ada pembatas duplikat.
    const postNew = await jarFetch2(BASE + '/api/chat/global', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'pesan baru hari ini via polling' }),
    });
    check('warga kedua mengirim pesan baru hari ini', postNew.status === 200, `status=${postNew.status}`);
    await window.renderChatRoom('global');
    await sleep(300);
    const dividers2 = [...(chatList?.querySelectorAll('.msg-date') || [])].map((el) => el.textContent.trim());
    check('polling: jumlah pembatas TETAP 3', dividers2.length === 3, `n=${dividers2.length}`);
    check('polling: label tetap [tanggal, Kemarin, Hari ini]', JSON.stringify(dividers2) === JSON.stringify(expectedLabels), JSON.stringify(dividers2));

    // [C] DM: pesan kemarin + hari ini → 2 pembatas.
    const db2 = new DatabaseSync(DB_PATH);
    db2.exec('PRAGMA busy_timeout = 30000;');
    const insDm = db2.prepare('INSERT INTO dms (from_id, to_id, content, created_at) VALUES (?,?,?,?)');
    insDm.run(citizen2, citizenId, 'DM kemarin', t1);
    insDm.run(citizen2, citizenId, 'DM hari ini', t0);
    db2.close();
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1200);
    const dmList = document.querySelector('#dm-list');
    check('halaman DM tampil (daftar #dm-list ada)', !!dmList);
    const dmDividers = [...(dmList?.querySelectorAll('.msg-date') || [])].map((el) => el.textContent.trim());
    check('DM: TEPAT 2 pembatas tanggal', dmDividers.length === 2, `n=${dmDividers.length} labels=${JSON.stringify(dmDividers)}`);
    check('DM: label pembatas [Kemarin, Hari ini]', JSON.stringify(dmDividers) === JSON.stringify(['Kemarin', 'Hari ini']), JSON.stringify(dmDividers));
    const dmSeq = [...(dmList?.children || [])].map((el) => (el.classList.contains('msg-date') ? 'D' : 'M')).join('');
    check('DM: urutan elemen D-M-D-M', dmSeq === 'DMDM', dmSeq);

    // [D] CSS: aturan pembatas tanggal ada.
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: aturan .msg-date ada', cssText.includes('.msg-date'));

    dom.window.close();
    console.log(`\n[chat-date-divider-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }
}

main().catch((e) => { console.error('[chat-date-divider-dom] ERROR:', e); process.exit(1); });
