// Parlementer — tes DOM Chat Partai v5.7.16 (jsdom + server sungguhan).
// Membuktikan di API + UI:
//   (1) anggota bisa kirim + membaca pesan partai (ruangan party_<id>);
//   (2) bukan anggota TIDAK bisa membaca/mengirim (server 404);
//   (3) pesan partai tidak bocor ke chat global;
//   (4) lencana unread partai ikut /api/chat/unread + /api/chat/read;
//   (5) tombol 💬 CHAT PARTAI tampil di halaman partai (anggota) + tab
//       PARTAI tampil di halaman chat; tanpa partai, tombol/tab tidak ada.
//   (6) kirim pesan dari UI chat partai muncul di daftar.
// Jalankan: node test/party-chat-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3458);
const DB_PATH = testDbPath('/tmp/parlementer-party-chat-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.28';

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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.confirm = () => true;
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
      };
    },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1800);
  return dom;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[party-chat-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'party-chat-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'party-chat-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domM = null;
  let domX = null;

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[party-chat-dom] server tidak menyala'); process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarL = makeJar(); const jarM = makeJar(); const jarX = makeJar();
    let r = await api(jarL, '/api/auth/register', { email: 'ketua-pc@test.local', password: 'rahasia123', username: 'ketua_pc' });
    check('Daftar ketua_pc (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarM, '/api/auth/register', { email: 'anggota-pc@test.local', password: 'rahasia123', username: 'anggota_pc' });
    check('Daftar anggota_pc (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarX, '/api/auth/register', { email: 'luar-pc@test.local', password: 'rahasia123', username: 'luar_pc' });
    check('Daftar luar_pc (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const leaderId = (await api(jarL, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(leaderId);
      db.close();
    }
    r = await api(jarL, '/api/parties', { name: 'Partai Chat', tag: 'PCHAT', ideology: 'Progresif', type: 'open' });
    check('Ketua dirikan partai terbuka (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const partyId = r.data.partyId;
    const room = 'party_' + partyId;
    r = await api(jarM, `/api/parties/${partyId}/join`, {});
    check('anggota_pc gabung partai terbuka (langsung member)', r.status === 200 && r.data.role === 'member', `status=${r.status}`);

    // --- (1) API: kirim + baca antar anggota ---
    r = await api(jarL, '/api/chat/' + room, { content: 'Rapat partai malam ini jam delapan' });
    check('Ketua kirim pesan ke chat partai (API)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarM, '/api/chat/' + room, undefined, 'GET');
    check('Anggota membaca pesan partai ketua (API)', r.status === 200 && r.data.messages.some((m) => m.content === 'Rapat partai malam ini jam delapan'), `n=${r.data.messages?.length}`);
    r = await api(jarM, '/api/chat/' + room, { content: 'Siap hadir rapat partai' });
    check('Anggota kirim balasan ke chat partai (API)', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarL, '/api/chat/' + room, undefined, 'GET');
    check('Ketua membaca balasan anggota (API)', r.status === 200 && r.data.messages.some((m) => m.content === 'Siap hadir rapat partai'), `n=${r.data.messages?.length}`);

    // --- (2) API: bukan anggota ditolak + tidak bocor ke global ---
    r = await api(jarX, '/api/chat/' + room, undefined, 'GET');
    check('Bukan anggota TIDAK bisa membaca chat partai (404)', r.status === 404, `status=${r.status}`);
    r = await api(jarX, '/api/chat/' + room, { content: 'Mau ikut rapat' });
    check('Bukan anggota TIDAK bisa mengirim ke chat partai (404)', r.status === 404, `status=${r.status}`);
    r = await api(jarL, '/api/chat/global', undefined, 'GET');
    check('Pesan partai TIDAK bocor ke chat global', !r.data.messages.some((m) => m.content === 'Rapat partai malam ini jam delapan'));

    // --- (3) API: lencana unread partai ---
    r = await api(jarM, '/api/chat/unread', undefined, 'GET');
    check('Unread: anggota punya pesan partai belum dibaca', (r.data.unread?.partai || 0) >= 1, JSON.stringify(r.data.unread));
    r = await api(jarM, '/api/chat/read', { room });
    check('Anggota tandai chat partai sudah dibaca', r.status === 200, `status=${r.status}`);
    r = await api(jarM, '/api/chat/unread', undefined, 'GET');
    check('Unread partai anggota jadi 0 setelah dibaca', (r.data.unread?.partai || 0) === 0, JSON.stringify(r.data.unread));

    // --- (4) UI: tombol CHAT PARTAI di halaman partai + buka ruangannya ---
    dom = await bootDom(BASE + '/#/parties', jarL);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    check('Daftar partai (ketua): tombol 💬 CHAT PARTAI tampil', !!document.querySelector('[data-goto="#/chat/partai"]'));
    document.querySelector('[data-goto="#/chat/partai"]').click();
    await sleep(1200);
    check('Klik CHAT PARTAI: hash #/chat/partai', window.location.hash === '#/chat/partai', window.location.hash);
    check('Chat partai: judul OBROLAN PARTAI tampil', txt().includes('OBROLAN PARTAI'));
    check('Chat partai: tab PARTAI aktif', !!document.querySelector('.chat-tab[data-room="partai"].active'));
    check('Chat partai: pesan ketua tampil di daftar', txt().includes('Rapat partai malam ini jam delapan'));
    // Jeda anti-spam 5 detik (ketua terakhir kirim via API di atas).
    await sleep(6000);
    const input = document.querySelector('#chat-text');
    input.value = 'Pesan dari UI ketua partai';
    document.querySelector('#btn-send').click();
    await sleep(1500);
    check('Kirim dari UI: pesan muncul di daftar chat partai', txt().includes('Pesan dari UI ketua partai'));

    // --- (5) UI: tab PARTAI tampil untuk anggota; tanpa partai tidak ada ---
    domM = await bootDom(BASE + '/#/chat', jarM);
    check('Chat (anggota): tab PARTAI tampil', !!domM.window.document.querySelector('[data-room="partai"]'));
    domM.window.close(); domM = null;
    domX = await bootDom(BASE + '/#/chat/partai', jarX);
    await sleep(600);
    check('Tanpa partai: buka #/chat/partai dilempar ke #/parties', domX.window.location.hash === '#/parties', domX.window.location.hash);
    check('Tanpa partai: tombol CHAT PARTAI tidak tampil', !domX.window.document.querySelector('[data-goto="#/chat/partai"]'));
    domX.window.close(); domX = null;
  } finally {
    if (dom) dom.window.close();
    if (domM) domM.window.close();
    if (domX) domX.window.close();
    stop();
  }
  console.log(`\n[party-chat-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
