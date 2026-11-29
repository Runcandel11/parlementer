// Parlementer — tes DOM animasi masuk pesan chat (v6.0.16, Lane 13).
// Membuktikan, dari file yang benar-benar disajikan server + jsdom:
//   (1) /api/world melaporkan versi 6.0.28;
//   (2) Pesan yang tiba lewat polling meluncur masuk: kelas .msg-new +
//       keyframes msgIn (opacity 0→1, translateY 10px→0, 0,25 dtk
//       ease-out) — pola slideIn pesan baru ala iMessage/WhatsApp
//       (nexus-ui.com + deepwiki Dify-WebUI: .message.new + slideIn);
//       hanya transform + opacity (GPU), tanpa properti layout;
//   (3) Muat awal TIDAK dianimasikan: membuka percakapan berisi pesan
//       lama tidak menganimasikan semuanya sekaligus (pola
//       AnimatePresence initial={false} di nexus-ui.com);
//   (4) Pesan lanjutan (msg-continued, pengirim sama < 60 dtk) yang
//       tiba lewat polling tetap dapat .msg-new — animasi tidak hilang
//       karena pengelompokan;
//   (5) Pesan sendiri yang baru dikirim (POST lalu render ulang) juga
//       meluncur masuk; prefers-reduced-motion mematikan animasi.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi
// "meluncur" dibuktikan lewat nilai CSS-nya + kelas yang ditempel JS.
// Periksa visual akhir tetap di HP pemilik.
// Jalankan: node test/chat-anim-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3482);
const DB_PATH = testDbPath('/tmp/parlementer-chat-anim-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.28';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-anim-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-anim-dom-test-secret' },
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
    if (!up) { console.log('[chat-anim-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.28', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2) CSS: keyframes + aturan .msg-new + reduced-motion ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    const kfLine = css.split('\n').find((l) => l.includes('@keyframes msgIn')) || '';
    check('keyframes msgIn ada', !!kfLine);
    check('keyframes msgIn: dari opacity 0 + translateY(10px)',
      /from\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(10px\);/.test(kfLine));
    check('keyframes msgIn: tanpa properti layout (tanpa left/top/margin)',
      !/left:|top:|margin/.test(kfLine));
    check('aturan .msg.msg-new: animasi msgIn .25s ease-out',
      /\.msg\.msg-new\s*\{\s*animation:\s*msgIn \.25s ease-out;/.test(css));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    check('reduced-motion: animasi pesan baru dimatikan',
      rm.join('\n').includes('.msg.msg-new { animation: none; }'));
    check('perilaku lama utuh: .msg tetap flex + margin-bottom 14px',
      /\.msg\s*\{\s*display:\s*flex;\s*gap:\s*10px;\s*margin-bottom:\s*14px;/.test(css));

    // --- jsdom: daftar, boot, buka #/chat ---
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chatanim@test.local', password: 'rahasia123', username: 'chat_anim' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    check('warga tes punya citizen id', !!citizenId, `citizen=${citizenId}`);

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

    window.location.hash = '#/chat';
    window.route();
    await sleep(800);
    check('halaman chat tampil (daftar pesan)', !!document.querySelector('#chat-list'));

    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?,?,?,?)');
    const base = Date.now() - 30000;
    for (let i = 1; i <= 3; i++) ins.run(citizenId, 'global', 'pesan lama #' + i, base + i * 1000);

    // --- (3) Muat awal: 3 pesan tampil, TANPA .msg-new ---
    await window.renderChatRoom('global');
    const first = [...document.querySelectorAll('#chat-list .msg')];
    check('muat awal menampilkan 3 pesan', first.length === 3, `n=${first.length}`);
    check('muat awal: TIDAK ada pesan yang dianimasikan (0 .msg-new)',
      document.querySelectorAll('#chat-list .msg.msg-new').length === 0,
      `n=${document.querySelectorAll('#chat-list .msg.msg-new').length}`);

    // --- (2)+(4) Polling: 2 pesan baru — keduanya .msg-new; yang kedua
    // dari pengirim sama < 60 dtk → sekaligus .msg-continued ---
    // (cap waktu di masa lalu tapi > pesan awal, supaya ?since= di
    // render berikutnya tidak menyaring pesan POST yang dibuat server
    // dengan jam nyata — cap masa depan sempat membuat pesan kiriman
    // tak kembali dari server.)
    const nowA = base + 4000;
    ins.run(citizenId, 'global', 'pesan baru A1', nowA);
    ins.run(citizenId, 'global', 'pesan baru A2', nowA + 1000);
    await window.renderChatRoom('global');
    const all = [...document.querySelectorAll('#chat-list .msg')];
    check('polling: total pesan kini 5', all.length === 5, `n=${all.length}`);
    const fresh = all.filter((m) => m.classList.contains('msg-new'));
    check('polling: tepat 2 pesan baru beranimasi (.msg-new)', fresh.length === 2, `n=${fresh.length}`);
    check('polling: 3 pesan lama tetap tanpa animasi',
      all.slice(0, 3).every((m) => !m.classList.contains('msg-new')));
    check('polling: pesan baru adalah 2 terakhir di daftar',
      fresh[0] === all[3] && fresh[1] === all[4]);
    check('polling: pesan lanjutan tetap beranimasi (msg-continued + msg-new)',
      all[4].classList.contains('msg-continued') && all[4].classList.contains('msg-new'));
    db.close();

    // --- (5) Pesan sendiri via API lalu render ulang → ikut meluncur ---
    const post = await jarFetch(BASE + '/api/chat/global', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'pesan kirimanku' }),
    });
    check('kirim pesan sendiri berhasil', post.status === 200, `status=${post.status}`);
    await window.renderChatRoom('global');
    const afterSend = [...document.querySelectorAll('#chat-list .msg')];
    const last = afterSend[afterSend.length - 1];
    check('pesan sendiri muncul di daftar', afterSend.length === 6, `n=${afterSend.length}`);
    check('pesan sendiri ikut meluncur masuk (.msg-new)',
      !!last && last.classList.contains('msg-new'));
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[chat-anim-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
