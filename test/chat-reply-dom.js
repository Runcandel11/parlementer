// Parlementer — tes DOM reply chat (v6.0.40).
// Membuktikan, dari file yang benar-benar disajikan server + jsdom:
//   (1) /api/world melaporkan versi 6.0.40;
//   (2) tiap pesan punya tombol ↩️ Balas (data-reply, aria-label 'Balas');
//   (3) klik Balas → bar kutipan muncul di atas kotak ketik (nama pengirim
//       + cuplikan isi pesan asli); tombol X membatalkan balasan;
//   (4) kirim balasan → pesan baru tampil dengan kutipan pesan asli di
//       atas isinya; input dikosongkan + bar hilang;
//   (5) ketuk kutipan balasan → lompat ke pesan asli (id msg-<id> + kilau
//       .msg-quote-highlight);
//   (6) balasan yang pesan aslinya sudah tidak ada → kutipan placeholder
//       "Pesan asli tidak tersedia" (bukan crash / halaman blank);
//   (7) reply bekerja di room Indonesia; pindah room membatalkan balasan
//       tertunda; label EN 'Reply' setelah ganti bahasa.
// Jalankan: node test/chat-reply-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3514);
const DB_PATH = testDbPath('/tmp/parlementer-chat-reply-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.40';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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

// Tunggu daftar chat terisi (race route ganda: hashchange + route()
// eksplisit bisa membuat render pertama menempel di #chat-list lama
// yang sudah ditimpa — pola yang sama dicatat di chat-dom.js [G]).
// Kuncinya: reset chatSince = 0 sebelum render ulang — tanpa itu,
// render pertama yang "berhasil" ke daftar lepas sudah memajukan
// chatSince melewati pesan, sehingga render ulang (polling ?since=)
// tidak pernah mengembalikan pesan itu lagi.
async function waitForChat(win, selector, room, tries = 10) {
  const doc = win.document;
  for (let i = 0; i < tries; i++) {
    if (doc.querySelector(selector)) return true;
    try { win.eval('chatSince = 0'); await win.renderChatRoom(room); } catch {}
    await sleep(500);
  }
  return !!doc.querySelector(selector);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-reply-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-reply-dom-test-secret' },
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
    if (!up) { console.log('[chat-reply-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.40', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (A) Statis: CSS + i18n + panduan ---
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: .msg-quote ada (border emas kiri)', /\.msg-quote\s*\{[^}]*border-left:\s*3px solid var\(--gold\)/.test(cssText));
    check('CSS: .chat-reply-bar ada', cssText.includes('.chat-reply-bar'));
    check('CSS: keyframes msgQuoteFlash ada', cssText.includes('@keyframes msgQuoteFlash'));
    check('CSS: .msg-quote-highlight memakai msgQuoteFlash', /\.msg-quote-highlight\s*\{\s*animation:\s*msgQuoteFlash/.test(cssText));
    const i18nText = await (await fetch(BASE + '/js/i18n.js')).text();
    const replyKeys = ['chat.reply.reply', 'chat.reply.replyingTo', 'chat.reply.cancel', 'chat.reply.originalUnavailable', 'chat.reply.originalNotLoaded', 'chat.reply.jumpToOriginal'];
    check('i18n: 6 kunci chat.reply.* ada di kamus id+en', replyKeys.every((k) => i18nText.includes(`'${k}':`)), replyKeys.filter((k) => !i18nText.includes(`'${k}':`)).join(',') || 'semua ada');
    check('i18n: label Balas (id) + Reply (en) ada', i18nText.includes("'chat.reply.reply': 'Balas'") && i18nText.includes("'chat.reply.reply': 'Reply'"));
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check("panduan sosial-16 'Balas chat orang lain (reply)' ada", guideText.includes("id: 'sosial-16'") && guideText.includes('Balas chat orang lain'), 'sosial-16');
    check('panduan: total 223 entri', (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length === 223, `count=${(guideText.match(/\{ id: '[^']+', cat: '/g) || []).length}`);

    // --- (B) Dua warga + boot jsdom ---
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chatreply@test.local', password: 'rahasia123', username: 'warga_satu' }),
    });
    check('daftar warga pertama berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chatreply2@test.local', password: 'rahasia123', username: 'warga_dua' }),
    });
    check('daftar warga kedua berhasil', reg2.status === 200 && !!cookie2, `status=${reg2.status}`);
    const me2 = await (await jarFetch2(BASE + '/api/me')).json();
    const citizen2 = me2.citizen.id;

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
    check('fungsi setChatReply tersedia di window', typeof window.setChatReply === 'function');
    check('fungsi scrollToChatMessage tersedia di window', typeof window.scrollToChatMessage === 'function');

    // Sisipkan pesan via DB (hindari cooldown kirim 5 detik antar pesan).
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const now = Date.now();
    ins.run(citizenId, 'global', 'pesan asli A untuk dibalas', now - 5000);
    ins.run(citizen2, 'global', 'pesan B biasa tanpa balasan', now - 4000);
    ins.run(citizenId, 'indonesia', 'pesan asli A di indonesia', now - 3000);
    const origRow = db.prepare("SELECT id FROM chat_messages WHERE content = 'pesan asli A untuk dibalas'").get();
    const origId = origRow.id;
    db.close();

    // Buka halaman chat Global.
    window.location.hash = '#/chat';
    window.route();
    await sleep(900);
    await waitForChat(window, '#chat-list .msg', 'global');
    const bar = document.querySelector('#chat-reply-bar');
    check('halaman chat tampil (daftar + input + bar balas)', !!document.querySelector('#chat-list') && !!document.querySelector('#chat-text') && !!bar);
    check('bar balas ada tapi tersembunyi di awal', !!bar && bar.style.display === 'none', bar ? `display=${bar.style.display}` : 'tidak ada bar');
    const msgs = [...document.querySelectorAll('#chat-list .msg')];
    check('2 pesan tampil di Global', msgs.length === 2, `n=${msgs.length}`);
    check('pesan asli punya id DOM msg-<id> (target lompat kutipan)', !!document.getElementById('msg-' + origId), `msg-${origId}`);
    const replyBtns = [...document.querySelectorAll('#chat-list .msg [data-reply]')];
    check('tiap pesan punya tombol Balas (data-reply)', replyBtns.length === 2, `n=${replyBtns.length}`);
    check("tombol Balas berlabel 'Balas' (aria-label i18n)", replyBtns.every((b) => b.getAttribute('aria-label') === 'Balas'), replyBtns.map((b) => b.getAttribute('aria-label')).join(','));

    // --- (C) Klik Balas → bar kutipan muncul; X membatalkan ---
    const origMsgEl = document.getElementById('msg-' + origId);
    origMsgEl.querySelector('[data-reply]').click();
    await sleep(200);
    const barAfter = document.querySelector('#chat-reply-bar');
    check('klik Balas: bar kutipan tampil', barAfter.style.display === 'flex', `display=${barAfter.style.display}`);
    check('bar kutipan menyebut "Membalas warga_satu"', barAfter.textContent.includes('Membalas warga_satu'), barAfter.textContent.slice(0, 80));
    check('bar kutipan membawa cuplikan isi asli', barAfter.textContent.includes('pesan asli A untuk dibalas'), barAfter.textContent.slice(0, 80));
    check('state chatReplyTo menunjuk pesan asli', window.eval('chatReplyTo && chatReplyTo.id') === origId, `id=${window.eval('chatReplyTo && chatReplyTo.id')}`);
    barAfter.querySelector('.chat-reply-cancel').click();
    await sleep(200);
    check('klik X: bar hilang + state batal', document.querySelector('#chat-reply-bar').style.display === 'none' && window.eval('chatReplyTo') === null);

    // --- (D) Kirim balasan lewat UI → tampil dengan kutipan ---
    origMsgEl.querySelector('[data-reply]').click();
    await sleep(200);
    document.querySelector('#chat-text').value = 'ini balasan untuk pesan aslimu kawan';
    document.querySelector('#btn-send').click();
    await sleep(1500);
    check('setelah kirim: input dikosongkan', document.querySelector('#chat-text').value === '');
    check('setelah kirim: bar balas hilang', document.querySelector('#chat-reply-bar').style.display === 'none');
    const allMsgs = [...document.querySelectorAll('#chat-list .msg')];
    check('balasan tampil (3 pesan)', allMsgs.length === 3, `n=${allMsgs.length}`);
    const replyEl = allMsgs.find((m) => m.textContent.includes('ini balasan untuk pesan aslimu kawan'));
    check('balasan ditemukan di daftar', !!replyEl);
    const quote = replyEl?.querySelector('.msg-quote');
    check('balasan membawa kutipan pesan asli', !!quote && quote.textContent.includes('warga_satu') && quote.textContent.includes('pesan asli A untuk dibalas'), quote?.textContent.slice(0, 80) || 'tidak ada kutipan');
    const plainEl = allMsgs.find((m) => m.textContent.includes('pesan B biasa tanpa balasan'));
    check('pesan biasa tidak punya kutipan', !!plainEl && !plainEl.querySelector('.msg-quote'));

    // --- (E) Ketuk kutipan → pesan asli berkilau ---
    quote.click();
    await sleep(300);
    check('ketuk kutipan: pesan asli dapat kilau .msg-quote-highlight', document.getElementById('msg-' + origId).classList.contains('msg-quote-highlight'));

    // --- (F) Balasan ke pesan yang sudah tidak ada → placeholder ---
    const dbF = new DatabaseSync(DB_PATH);
    dbF.prepare('INSERT INTO chat_messages (citizen_id, room, content, reply_to, created_at) VALUES (?,?,?,?,?)')
      .run(citizen2, 'global', 'balasan ke pesan yang sudah dihapus', 999999999, Date.now() + 1000);
    dbF.close();
    window.eval('chatSince = 0');
    await window.renderChatRoom('global');
    await waitForChat(window, '#chat-list .msg', 'global');
    await sleep(300);
    const ghostEl = [...document.querySelectorAll('#chat-list .msg')].find((m) => m.textContent.includes('balasan ke pesan yang sudah dihapus'));
    check('balasan ke pesan hapus tampil', !!ghostEl);
    const ghostQuote = ghostEl?.querySelector('.msg-quote');
    check('kutipan pesan hilang: placeholder "Pesan asli tidak tersedia"', !!ghostQuote && ghostQuote.textContent.includes('Pesan asli tidak tersedia'), ghostQuote?.textContent.slice(0, 80) || 'tidak ada kutipan');
    const countBefore = document.querySelectorAll('#chat-list .msg').length;
    ghostQuote.click(); // pesan asli tidak ada di DOM → toast, bukan crash
    await sleep(300);
    check('ketuk kutipan placeholder: tidak crash, daftar tetap utuh', document.querySelectorAll('#chat-list .msg').length === countBefore, `n=${document.querySelectorAll('#chat-list .msg').length}`);

    // --- (G) Pindah room membatalkan balasan tertunda; Indonesia bisa reply ---
    const anyMsg = document.querySelector('#chat-list .msg');
    anyMsg.querySelector('[data-reply]').click();
    await sleep(200);
    check('balasan tertunda aktif sebelum pindah room', window.eval('chatReplyTo') !== null && document.querySelector('#chat-reply-bar').style.display === 'flex');
    window.location.hash = '#/chat/indonesia';
    window.route();
    await sleep(1000);
    await waitForChat(window, '#chat-list .msg', 'indonesia');
    check('pindah room: balasan tertunda batal (state null)', window.eval('chatReplyTo') === null);
    check('pindah room: bar balas tersembunyi lagi', document.querySelector('#chat-reply-bar').style.display === 'none');
    const indoMsgs = [...document.querySelectorAll('#chat-list .msg')];
    check('room Indonesia menampilkan pesannya', indoMsgs.some((m) => m.textContent.includes('pesan asli A di indonesia')), `n=${indoMsgs.length}`);
    const indoBtn = document.querySelector('#chat-list .msg [data-reply]');
    check('room Indonesia: tombol Balas juga ada', !!indoBtn);
    indoBtn.click();
    await sleep(200);
    check('room Indonesia: klik Balas menampilkan bar kutipan', document.querySelector('#chat-reply-bar').style.display === 'flex' && document.querySelector('#chat-reply-bar').textContent.includes('Membalas warga_satu'));
    document.querySelector('#chat-reply-bar .chat-reply-cancel').click();
    await sleep(200);

    // --- (H) Bahasa Inggris: label ikut berubah ---
    // setLang memicu route() latar (rerenderForLang) — tunggu render itu
    // selesai dulu sebelum berinteraksi, supaya bar yang diklik adalah
    // bar final, bukan bar yang akan ditimpa render latar.
    window.setLang('en');
    await sleep(1200);
    window.eval('chatSince = 0');
    await window.renderChatRoom('indonesia');
    await waitForChat(window, '#chat-list .msg [data-reply]', 'indonesia');
    const enBtn = document.querySelector('#chat-list .msg [data-reply]');
    check("EN: tombol Balas berlabel 'Reply'", !!enBtn && enBtn.getAttribute('aria-label') === 'Reply', enBtn?.getAttribute('aria-label') || 'tidak ada tombol');
    enBtn.click();
    await sleep(200);
    check("EN: bar kutipan 'Replying to warga_satu'", document.querySelector('#chat-reply-bar').textContent.includes('Replying to warga_satu'), document.querySelector('#chat-reply-bar').textContent.slice(0, 80));
    window.setLang('id');

    dom.window.close();
    console.log(`\n[chat-reply-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }
}

main().catch((e) => { console.error('[chat-reply-dom] ERROR:', e); process.exit(1); });
