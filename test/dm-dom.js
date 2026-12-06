// Parlementer — tes DOM DM diperbarui otomatis (v8.0.76, Lane 10).
// Balasan lawan bicara selama ini baru muncul bila halaman DM dibuka ulang
// / pesan dikirim — kini thread DM di-polling tiap 5 detik seperti ruangan
// chat (?since=dmSince, hanya pesan baru) + tombol "pesan baru" bila sedang
// membaca ke atas. Membuktikan di UI sungguhan (jsdom + server):
//   (1) VERSI: /api/world melaporkan 8.0.76;
//   (2) index.html memuat app.min.js ber-?v=8.0.76;
//   (3) muat awal: 2 DM tampil + scroll ke bawah + pill tersembunyi;
//   (4) polling saat baca ke atas: posisi dipertahankan + pill "1 pesan
//       baru" muncul + pesan ditambahkan tanpa duplikat; klik pill →
//       lompat ke bawah + pill hilang;
//   (5) di bawah + pesan baru → tetap scroll ke bawah, pill tidak muncul;
//   (6) server: GET /api/dms/:id?since= hanya mengembalikan pesan baru;
//   (7) timer polling 5 detik dijadwalkan saat thread dibuka dan
//       dibersihkan saat pindah halaman;
//   (8) kirim balasan via UI → render ulang + scroll ke bawah lagi;
//   (9) CSS: aturan .chat-new-pill dipakai ulang untuk DM.
// Jalankan: flock /tmp/parl-test.lock node test/dm-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3574);
const DB_PATH = testDbPath('/tmp/parlementer-dm-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.76';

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

  console.log('[dm-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'dm-dom-test-secret' },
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
    if (!up) { console.log('[dm-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.76', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: app.min.js ber-?v=8.0.76', indexHtml.includes('/js/app.min.js?v=8.0.76'));

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dm1@test.local', password: 'rahasia123', username: 'dm_dom_a' }),
    });
    check('daftar warga tes 1 berhasil', reg.status === 200, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    const reg2 = await jarFetch2(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dm2@test.local', password: 'rahasia123', username: 'dm_dom_b' }),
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
    check('fungsi renderDmMessages tersedia di window', typeof window.renderDmMessages === 'function');

    // Catat timer yang dijadwalkan (untuk seksi [E]): interval polling DM
    // 5 detik harus muncul saat thread dibuka.
    const scheduledIntervals = [];
    const clearedIntervals = [];
    const origSetInterval = window.setInterval.bind(window);
    const origClearInterval = window.clearInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      scheduledIntervals.push({ id, ms });
      return id;
    };
    window.clearInterval = (id) => { clearedIntervals.push(id); return origClearInterval(id); };

    // jsdom tidak punya layout (scrollHeight selalu 0) — palsukan metrik
    // scroll di prototype supaya perilaku auto-scroll DM bisa diuji secara
    // deterministik (pola chat-dom.js [K]).
    const elProto = window.Element.prototype;
    const origSH = Object.getOwnPropertyDescriptor(elProto, 'scrollHeight');
    const origCH = Object.getOwnPropertyDescriptor(elProto, 'clientHeight');
    const origST = Object.getOwnPropertyDescriptor(elProto, 'scrollTop');
    let dmSt = -1;
    Object.defineProperty(elProto, 'scrollHeight', { get() { return this.id === 'dm-list' ? 3000 : (origSH?.get ? origSH.get.call(this) : 0); }, configurable: true });
    Object.defineProperty(elProto, 'clientHeight', { get() { return this.id === 'dm-list' ? 500 : (origCH?.get ? origCH.get.call(this) : 0); }, configurable: true });
    Object.defineProperty(elProto, 'scrollTop', { get() { return this.id === 'dm-list' ? dmSt : (origST?.get ? origST.get.call(this) : 0); }, set(v) { if (this.id === 'dm-list') dmSt = v; else if (origST?.set) origST.set.call(this, v); }, configurable: true });

    // [A] Muat awal: B mengirim 2 DM ke A, lalu A membuka thread.
    // Jeda 15 mdtk antar kirim supaya created_at berbeda (polling ?since=
    // memakai created_at > dmSince — dua pesan dalam 1 mdtk yang sama bisa
    // lolos dari polling berikutnya).
    const dm1 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM awal satu' }) });
    check('B mengirim DM 1 ke A', dm1.status === 200, `status=${dm1.status}`);
    await sleep(15);
    const dm2 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM awal dua' }) });
    check('B mengirim DM 2 ke A', dm2.status === 200, `status=${dm2.status}`);
    window.location.hash = '#/messages/' + citizen2;
    window.route();
    await sleep(1000);
    const list = document.querySelector('#dm-list');
    check('halaman DM tampil (daftar + tombol pesan baru + input)', !!list && !!document.querySelector('#dm-new-pill') && !!document.querySelector('#dm-text'));
    check('tombol pesan baru tersembunyi saat tidak ada pesan baru', document.querySelector('#dm-new-pill').hidden === true);
    check('muat awal menampilkan 2 pesan', document.querySelectorAll('#dm-list .msg').length === 2, `n=${document.querySelectorAll('#dm-list .msg').length}`);
    check('muat awal scroll ke bawah', dmSt === 3000, `scrollTop=${dmSt}`);
    const msgsA = [...document.querySelectorAll('#dm-list .msg')];
    check('pengelompokan: pesan ke-2 dari pengirim sama jadi lanjutan', msgsA.length === 2 && msgsA[1].classList.contains('msg-continued') && !msgsA[0].classList.contains('msg-continued'));

    // [E] Timer polling 5 detik dijadwalkan saat thread dibuka.
    const dmInterval = scheduledIntervals.find((s) => s.ms === 5000);
    check('timer polling DM 5 detik dijadwalkan saat thread dibuka', !!dmInterval, `interval=${scheduledIntervals.map((s) => s.ms).join(',')}`);
    // Bekukan polling otomatis supaya seksi [B]/[C] deterministik (hanya
    // pemanggilan renderDmMessages manual yang mengambil pesan baru).
    // route() nanti tetap memanggil clearInterval dengan id ini (dicek [E2]).
    if (dmInterval) window.clearInterval(dmInterval.id);

    // [B] Sedang baca ke atas + 1 pesan baru lewat polling → posisi tetap,
    // penanda muncul, pesan ditambahkan tanpa duplikat.
    dmSt = 100;
    await sleep(15);
    const dm3 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM baru tiga' }) });
    check('B mengirim DM 3 ke A', dm3.status === 200, `status=${dm3.status}`);
    await window.renderDmMessages(citizen2);
    check('baca ke atas: posisi scroll dipertahankan (tidak lompat ke bawah)', dmSt === 100, `scrollTop=${dmSt}`);
    const pill = document.querySelector('#dm-new-pill');
    check('baca ke atas: tombol pesan baru muncul', pill.hidden === false, `hidden=${pill.hidden}`);
    check('tombol pesan baru menyebut jumlah (1 pesan baru)', /1 pesan baru/.test(pill.textContent), pill.textContent);
    const msgsB = [...document.querySelectorAll('#dm-list .msg')];
    check('pesan baru ditambahkan tanpa duplikat (3 pesan)', msgsB.length === 3, `n=${msgsB.length}`);
    check('tidak ada duplikat isi DM awal', msgsB.filter((m) => m.textContent.includes('DM awal satu')).length === 1 && msgsB.filter((m) => m.textContent.includes('DM awal dua')).length === 1);
    check('pesan baru tampil isinya', msgsB.some((m) => m.textContent.includes('DM baru tiga')));
    // Klik tombol → lompat ke bawah + penanda hilang.
    pill.click();
    check('klik tombol pesan baru: lompat ke bawah', dmSt === 3000, `scrollTop=${dmSt}`);
    check('klik tombol pesan baru: penanda hilang', pill.hidden === true);

    // [C] Posisi di bawah + 1 pesan baru → tetap scroll ke bawah.
    dmSt = 2450; // 3000 - 2450 - 500 = 50px dari bawah (≤ ambang 80px)
    await sleep(15);
    const dm4 = await jarFetch2(BASE + '/api/dms/' + citizenId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'DM baru empat' }) });
    check('B mengirim DM 4 ke A', dm4.status === 200, `status=${dm4.status}`);
    await window.renderDmMessages(citizen2);
    check('di bawah: pesan baru membuat scroll ke bawah', dmSt === 3000, `scrollTop=${dmSt}`);
    check('di bawah: tombol pesan baru tidak muncul', pill.hidden === true);
    check('total pesan kini 4', document.querySelectorAll('#dm-list .msg').length === 4);

    // [D] Server: ?since= hanya mengembalikan pesan baru.
    const all = await (await jarFetch(BASE + '/api/dms/' + citizen2)).json();
    const created = all.messages.map((m) => Number(m.created_at));
    check('GET /api/dms tanpa since mengembalikan 4 pesan', all.messages.length === 4, `n=${all.messages.length}`);
    const since2 = await (await jarFetch(BASE + '/api/dms/' + citizen2 + '?since=' + created[1])).json();
    check('GET ?since=created_at DM 2 hanya mengembalikan DM 3+4', since2.messages.length === 2 && since2.messages.every((m) => m.content.includes('DM baru')), `n=${since2.messages.length}`);
    const since4 = await (await jarFetch(BASE + '/api/dms/' + citizen2 + '?since=' + created[3])).json();
    check('GET ?since=created_at DM 4 mengembalikan 0 pesan', since4.messages.length === 0, `n=${since4.messages.length}`);

    // [F] Kirim balasan via UI → render ulang + scroll ke bawah lagi.
    dmSt = -1;
    document.querySelector('#dm-text').value = 'balasan DM A';
    document.querySelector('#btn-dm-send')?.click();
    await sleep(1200);
    check('kirim DM: render ulang + scroll ke bawah lagi', dmSt === 3000, `scrollTop=${dmSt}`);
    check('balasan DM tampil', [...document.querySelectorAll('#dm-list .msg')].some((m) => m.textContent.includes('balasan DM A')));
    check('total pesan kini 5 (balasan ikut terhitung)', document.querySelectorAll('#dm-list .msg').length === 5, `n=${document.querySelectorAll('#dm-list .msg').length}`);

    // [E2] Pindah halaman → timer polling DM dibersihkan route().
    window.location.hash = '#/dashboard';
    window.route();
    await sleep(800);
    check('pindah halaman: timer polling DM dibersihkan', !!dmInterval && clearedIntervals.includes(dmInterval.id), `cleared=${clearedIntervals.join(',')}`);

    // [G] CSS: aturan .chat-new-pill dipakai ulang untuk DM.
    const cssRes = await fetch(BASE + '/css/style.css');
    const cssText = await cssRes.text();
    check('CSS: gaya .chat-new-pill ada (dipakai ulang tombol DM)', cssText.includes('.chat-new-pill'), 'css ' + (cssRes.status === 200 ? '200' : 'gagal'));

    // Kembalikan descriptor prototype + timer asli.
    if (origSH) Object.defineProperty(elProto, 'scrollHeight', origSH); else delete elProto.scrollHeight;
    if (origCH) Object.defineProperty(elProto, 'clientHeight', origCH); else delete elProto.clientHeight;
    if (origST) Object.defineProperty(elProto, 'scrollTop', origST); else delete elProto.scrollTop;
    window.setInterval = origSetInterval;
    window.clearInterval = origClearInterval;
  } catch (e) {
    failed++;
    console.log('  ✗ ERROR: ' + (e && e.stack ? e.stack : e));
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
  }
  console.log(`[dm-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main();
