// Parlementer — tes DOM pelengkapan otomatis @mention di chat & DM (v8.0.61, Lane 10).
// Mengetik @ di kolom chat/DM selama ini mengharuskan pemain menghafal nama
// pengguna persis — salah satu huruf saja membuat mention tidak tersorot.
// Modul mandiri public/js/chat-mention.js menampilkan daftar nama warga yang
// sedang tampil di ruangan begitu @ diketik, dan menyisipkan nama terpilih.
// Membuktikan di UI sungguhan (jsdom + server):
//   (1) VERSI: /api/world melaporkan 8.0.61;
//   (2) index.html memuat chat-mention.min.js ber-?v=8.0.63;
//   (3) chat global: ketik @ → daftar muncul berisi nama warga lain (nama
//       sendiri TIDAK ditawarkan); ketik @men → tersaring; @zzz → daftar hilang;
//   (4) pilih lewat panah + Enter → kolom terisi "@mention_dua " dan daftar hilang;
//   (5) pilih lewat Tab → nama pertama tersisip; Esc menutup daftar;
//   (6) DM: daftar yang sama muncul di #dm-text;
//   (7) CSS: aturan .chat-mention-list + .chat-mention-item ada di style.css.
// Jalankan: flock /tmp/parl-test.lock node test/chat-mention-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3570);
const DB_PATH = testDbPath('/tmp/parlementer-chat-mention-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.63';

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-mention-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-mention-dom-test-secret' },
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
    if (!up) { console.log('[chat-mention-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.63', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: chat-mention.min.js ber-?v=8.0.63', indexHtml.includes('/js/chat-mention.min.js?v=8.0.63'));

    // Daftar 2 warga; keduanya mengirim pesan global supaya namanya tampil
    // di ruangan (kandidat mention diambil dari .msg-name yang dirender).
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mention1@test.local', password: 'rahasia123', username: 'mention_satu' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mention2@test.local', password: 'rahasia123', username: 'mention_dua' }),
    });
    check('daftar warga tes 2 berhasil', reg2.status === 200, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;
    check('warga tes punya citizen id', !!citizenId && !!citizen2, `c1=${citizenId} c2=${citizen2}`);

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
    check('modul mention termuat (window.__chatMention, maks 5 saran)', !!window.__chatMention && window.__chatMention.MAX_SUGGESTIONS === 5, `MAX=${window.__chatMention?.MAX_SUGGESTIONS}`);

    // [A] Chat global: ketik @ → daftar muncul, nama sendiri tidak ditawarkan.
    window.location.hash = '#/chat';
    window.route();
    await sleep(1200);
    // Pesan dikirim SETELAH rute (pola chat-dom.js): render awal ruangan
    // kosong membuat chatSince tetap 0, jadi render eksplisit memuat semua
    // pesan. (Kirim sebelum rute + route() ganda via hashchange membuat
    // render pertama menempel di daftar lama yang sudah diganti — .msg-name
    // 0 meski API mengembalikan pesan; terdiagnosis lewat skrip debug 5 Des malam.)
    const post2 = await jarFetch2(BASE + '/api/chat/global', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'halo dari mention_dua' }),
    });
    check('warga kedua mengirim pesan global', post2.status === 200, `status=${post2.status}`);
    const post1 = await jarFetch(BASE + '/api/chat/global', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'halo dari mention_satu' }),
    });
    check('warga pertama mengirim pesan global', post1.status === 200, `status=${post1.status}`);
    // Render eksplisit dengan retry — polling 5 detik bisa menahan
    // chatLoading sesaat; ulangi sampai nama tampil (maks ~2,4 detik).
    for (let i = 0; i < 8 && !document.querySelectorAll('.msg-name').length; i++) {
      await window.renderChatRoom('global');
      await sleep(300);
    }
    const chatInput = document.querySelector('#chat-text');
    check('halaman chat tampil (kolom #chat-text ada)', !!chatInput);
    const list = () => chatInput?.parentElement?.querySelector('.chat-mention-list');
    const items = () => [...(list()?.querySelectorAll('.chat-mention-item') || [])].map((el) => el.dataset.name);
    const type = (el, text) => {
      el.value = text;
      try { el.setSelectionRange(text.length, text.length); } catch {}
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const key = (el, k) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

    check('dua nama tampil di ruangan (.msg-name)', document.querySelectorAll('.msg-name').length >= 2, `n=${document.querySelectorAll('.msg-name').length}`);
    type(chatInput, '@');
    check('ketik @ → daftar muncul', !!list() && !list().hidden, list() ? `hidden=${list().hidden}` : 'tidak ada');
    check('daftar berisi warga lain saja (bukan nama sendiri)', JSON.stringify(items()) === JSON.stringify(['mention_dua']), JSON.stringify(items()));

    // [B] Penyaringan awalan + tidak ada yang cocok.
    type(chatInput, '@men');
    check('ketik @men → tetap 1 saran mention_dua', JSON.stringify(items()) === JSON.stringify(['mention_dua']), JSON.stringify(items()));
    type(chatInput, '@zzz');
    check('ketik @zzz → daftar hilang', !list() || list().hidden);

    // [C] Pilih lewat panah + Enter.
    type(chatInput, 'halo @men');
    check('ketik "halo @men" → daftar muncul lagi', !!list() && !list().hidden);
    key(chatInput, 'ArrowDown');
    check('ArrowDown → saran pertama aktif', !!list()?.querySelector('.chat-mention-item.active'));
    key(chatInput, 'Enter');
    check('Enter → kolom terisi "@mention_dua "', chatInput.value === 'halo @mention_dua ', JSON.stringify(chatInput.value));
    check('sesudah memilih → daftar hilang', !list() || list().hidden);

    // [D] Pilih lewat Tab + Esc menutup.
    type(chatInput, '@');
    key(chatInput, 'Tab');
    check('Tab → nama pertama tersisip', chatInput.value === '@mention_dua ', JSON.stringify(chatInput.value));
    type(chatInput, '@');
    check('ketik @ lagi → daftar muncul', !!list() && !list().hidden);
    key(chatInput, 'Escape');
    check('Esc → daftar hilang', !list() || list().hidden);

    // [E] DM: daftar yang sama muncul di #dm-text.
    const dmSend = await jarFetch2(BASE + '/api/dms/' + citizenId, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'halo, ini DM pertama' }),
    });
    check('warga kedua mengirim DM ke warga pertama', dmSend.status === 200, `status=${dmSend.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1200);
    const dmInput = document.querySelector('#dm-text');
    check('halaman DM tampil (kolom #dm-text ada)', !!dmInput);
    const dmList = () => dmInput?.parentElement?.querySelector('.chat-mention-list');
    const dmItems = () => [...(dmList()?.querySelectorAll('.chat-mention-item') || [])].map((el) => el.dataset.name);
    type(dmInput, '@men');
    check('DM: ketik @men → saran mention_dua muncul', !!dmList() && !dmList().hidden && JSON.stringify(dmItems()) === JSON.stringify(['mention_dua']), JSON.stringify(dmItems()));

    // [F] CSS: aturan daftar mention ada.
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: aturan .chat-mention-list ada', cssText.includes('.chat-mention-list'));
    check('CSS: aturan .chat-mention-item ada', cssText.includes('.chat-mention-item'));

    dom.window.close();
    console.log(`\n[chat-mention-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }
}

main().catch((e) => { console.error('[chat-mention-dom] ERROR:', e); process.exit(1); });
