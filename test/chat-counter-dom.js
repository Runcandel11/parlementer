// Parlementer — tes DOM penghitung karakter chat & DM (v8.0.45, Lane 10).
// Kolom chat global (#chat-text) dan DM (#dm-text) sama-sama maxlength=500
// tapi pemain tidak tahu sudah mengetik berapa. Modul mandiri
// public/js/chat-counter.js menampilkan "n/500" di samping kolom dan
// menandai merah saat mendekati batas (>= 450).
// Membuktikan di UI sungguhan (jsdom + server):
//   (1) VERSI: /api/world melaporkan 8.0.45;
//   (2) index.html memuat chat-counter.min.js ber-?v=8.0.58;
//   (3) chat global: penghitung muncul "0/500", ikut bertambah saat
//       mengetik, dan .near-limit aktif di >= 450 karakter;
//   (4) DM: penghitung yang sama muncul di #dm-text;
//   (5) CSS: aturan .chat-char-count + .near-limit ada di style.css.
// Jalankan: flock /tmp/parl-test.lock node test/chat-counter-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3569);
const DB_PATH = testDbPath('/tmp/parlementer-chat-counter-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.58';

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

  console.log('[chat-counter-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-counter-dom-test-secret' },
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
    if (!up) { console.log('[chat-counter-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.58', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: chat-counter.min.js ber-?v=8.0.58', indexHtml.includes('/js/chat-counter.min.js?v=8.0.58'));

    // Daftar 2 warga (cookie jar terpisah — warga kedua untuk DM).
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'counter1@test.local', password: 'rahasia123', username: 'counter_satu' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'counter2@test.local', password: 'rahasia123', username: 'counter_dua' }),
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
    check('modul penghitung termuat (window.__chatCounter, MAX 500)', !!window.__chatCounter && window.__chatCounter.MAX_LEN === 500, `MAX=${window.__chatCounter?.MAX_LEN}`);

    // [A] Chat global: penghitung muncul di samping kolom.
    window.location.hash = '#/chat';
    window.route();
    await sleep(1000);
    const chatInput = document.querySelector('#chat-text');
    check('halaman chat tampil (kolom #chat-text ada)', !!chatInput);
    const counter = chatInput?.nextElementSibling;
    check('penghitung muncul tepat setelah kolom chat', !!counter && counter.classList.contains('chat-char-count'), counter ? counter.className : 'tidak ada');
    check('penghitung awal "0/500"', counter?.textContent === '0/500', counter?.textContent || 'tidak ada');

    // [B] Mengetik memperbarui hitungan.
    const type = (el, text) => {
      el.value = text;
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    type(chatInput, 'halo semua');
    check('mengetik 10 karakter → "10/500"', counter.textContent === '10/500', counter.textContent);
    check('di bawah ambang: belum .near-limit', !counter.classList.contains('near-limit'));

    // [C] Mendekati batas: >= 450 → .near-limit + merah (via CSS).
    type(chatInput, 'x'.repeat(450));
    check('450 karakter → "450/500"', counter.textContent === '450/500', counter.textContent);
    check('450 karakter → .near-limit aktif', counter.classList.contains('near-limit'));
    type(chatInput, 'x'.repeat(500));
    check('500 karakter → "500/500"', counter.textContent === '500/500', counter.textContent);
    check('500 karakter → title menyebut batas tercapai', /Batas 500 karakter tercapai/.test(counter.title), counter.title);
    type(chatInput, 'pendek');
    check('dihapus ke 6 karakter → "6/500" + .near-limit hilang', counter.textContent === '6/500' && !counter.classList.contains('near-limit'), counter.textContent);

    // [D] DM: penghitung yang sama di #dm-text.
    const dmSend = await jarFetch2(BASE + '/api/dms/' + citizenId, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'halo, ini DM pertama' }),
    });
    check('warga kedua mengirim DM ke warga pertama', dmSend.status === 200, `status=${dmSend.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const dmInput = document.querySelector('#dm-text');
    check('halaman DM tampil (kolom #dm-text ada)', !!dmInput);
    const dmCounter = dmInput?.nextElementSibling;
    check('penghitung DM muncul tepat setelah kolom', !!dmCounter && dmCounter.classList.contains('chat-char-count'), dmCounter ? dmCounter.className : 'tidak ada');
    check('penghitung DM awal "0/500"', dmCounter?.textContent === '0/500', dmCounter?.textContent || 'tidak ada');
    type(dmInput, 'balasan DM yang cukup panjang');
    check('mengetik di DM → hitungan ikut berubah', dmCounter.textContent === '29/500', dmCounter.textContent);

    // [E] CSS: aturan penghitung ada (bukan lencana .chat-count yang sudah ada).
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: aturan .chat-char-count ada', cssText.includes('.chat-char-count'));
    check('CSS: aturan .chat-char-count.near-limit (merah) ada', cssText.includes('.chat-char-count.near-limit'));

    dom.window.close();
    console.log(`\n[chat-counter-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { dom?.window.close(); } catch {}
    stop();
  }
}

main().catch((e) => { console.error('[chat-counter-dom] ERROR:', e); process.exit(1); });
