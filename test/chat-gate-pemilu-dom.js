// Parlementer — tes DOM Double Lock chat-gate × pemilu wajib (BUG #105).
// Laporan AriAlfandi, Discord #global-chat 4 Des 2026 20:49–20:57 WIB:
// pemain baru tidak bisa buka chat global "karena pemilu", tidak bisa buka
// pemilu, tidak bisa scroll, tidak bisa kirim pesan.
//
// Akar (terkonfirmasi di origin/master v8.0.17): dua guard di route()
// public/js/app.js saling melempar — chat-gate v8.0.13 (slug selain
// chat/book/reset-password → #/chat) dan pemilu wajib v7.0.31 (slug selain
// elections/profile/settings/reset-password → #/elections, 'chat' TIDAK
// dikecualikan). Sekali hash berubah, hashchange memanggil route() lagi →
// loop tak berujung, halaman tidak pernah render. Polling refreshMe()
// (30 detik) ikut menarik ke #/elections. Di server, middleware pemilu
// wajib juga menolak POST /api/chat/global (403 mustVote) — jadi pesan
// aktivasi tidak pernah bisa terkirim, dan voting sendiri ditolak
// chat-gate 403 needsChat. Deadlock total di kedua lapis.
//
// Fix (BUG #105): 'chat' dikecualikan dari guard mustVote SELAMA akun
// belum terverifikasi — di route(), di polling refreshMe(), dan di
// middleware server (POST /api/chat/global dibolehkan). Begitu akun aktif,
// guard pemilu berlaku penuh lagi: chat dulu, baru pemilu. 'elections'
// TIDAK dikecualikan dari chat-gate (voting tetap butuh akun terverifikasi).
//
// Membuktikan:
//   (a) Statis: versi 8.0.24 + penanda fix ada di app.js (route +
//       refreshMe) dan src/app.js (middleware mustVote membebaskan
//       /chat/global).
//   (b) Setup: pendiri F (sudah chat → terverifikasi) mendirikan negara +
//       partai + pemilu parlemen OPEN; korban N (baru, belum chat) pindah
//       ke wilayah F → /api/me: chatVerified false + mustVote 1 pemilu.
//   (c) API: vote sebelum chat ditolak 403 needsChat (tetap); klaim
//       ditolak 403 mustVote (tetap); pesan global pertama N TERKIRIM +
//       activated (SEBELUM fix: 403 mustVote — kunci repro server);
//       setelah chat, vote 200 + mustVote null + klaim 200.
//   (d) jsdom (korban baru N2): buka #/dashboard → hash menetap #/chat;
//       simpul #chat-text STABIL 1,6 detik (SEBELUM fix: loop render ulang
//       mengganti simpul berkali-kali — kunci repro klien); ketik + KIRIM
//       lewat UI → toast 'Akunmu sudah aktif' → hash pindah #/elections →
//       klik PILIH PARTAI → sudah memilih → #/dashboard bisa dibuka.
// Jalankan: node test/chat-gate-pemilu-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

// Hapus gate-off tes: server yang dites harus menegakkan chat-gate seperti
// live (pola yang sama seperti test/chat-gate-dom.js). CAPTCHA_OFF dari
// test-env.js tetap aktif supaya registrasi lewat API tidak butuh CAPTCHA.
delete process.env.CHAT_GATE_OFF;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3530);
const DB_PATH = testDbPath('/tmp/parlementer-chat-gate-pemilu.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.24';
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
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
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
  await sleep(1800);
  return dom;
}

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

function db() { return new DatabaseSync(DB_PATH); }
// Wilayah merdeka (belum bernegara) untuk mendirikan negara baru.
function freeRegionId(excludeIds = []) {
  const d = db();
  const row = d.prepare(`SELECT id FROM regions WHERE country_id IS NULL ${excludeIds.length ? 'AND id NOT IN (' + excludeIds.map(() => '?').join(',') + ')' : ''} ORDER BY id ASC LIMIT 1`).get(...excludeIds);
  d.close();
  return row?.id || null;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-gate-pemilu] Menyalakan server di port ' + PORT + ' (gate AKTIF) ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-gate-pemilu-test-secret' },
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
    if (!up) { console.log('[chat-gate-pemilu] server tidak menyala'); process.exitCode = 1; return; }

    // ---------- (a) Statis: versi + penanda fix ----------
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.24', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const appText = fs.readFileSync(ROOT + '/public/js/app.js', 'utf8');
    check("app.js route(): guard mustVote membebaskan 'chat' saat gate terkunci (BUG #105)",
      appText.includes("if (chatGateLocked()) mustVoteFree.push('chat')") &&
      appText.includes('if (ME?.mustVote && !mustVoteFree.includes(slug))'),
      'penanda fix ada');
    check('app.js refreshMe(): polling mustVote ikut membebaskan chat saat gate terkunci',
      appText.includes('if (!mustVoteFree.includes(cur))'),
      'penanda fix ada');
    const serverText = fs.readFileSync(ROOT + '/src/app.js', 'utf8');
    check("src/app.js: middleware pemilu wajib membebaskan POST /chat/global (BUG #105)",
      serverText.includes("p === '/chat/global'") &&
      serverText.slice(0, serverText.indexOf("p === '/chat/global'")).includes('BUG #105'),
      'penanda fix ada');

    // ---------- (b) Setup: pendiri F + negara + partai + pemilu OPEN ----------
    const F = makeJar();
    let r = await F.post('/api/auth/register', { email: 'pendiri@test.local', password: 'rahasia123', username: 'pendiri_chat' });
    check('(b1) daftar pendiri F berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    r = await F.post('/api/chat/global', { content: 'Halo dunia, saya pendiri negara' });
    check('(b2) F kirim 1 pesan global → activated (pendiri terverifikasi dulu)', r.status === 200 && r.data?.activated === true, `status=${r.status} activated=${r.data?.activated}`);
    const meF0 = await (await F.jarFetch(BASE + '/api/me')).json();
    const fCitizenId = meF0.citizen?.id;
    const fRegion = freeRegionId();
    check('(b3) ada wilayah merdeka untuk mendirikan negara', !!fRegion, `region=${fRegion}`);
    {
      const d = db();
      d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(fRegion, fRegion, fCitizenId);
      d.close();
    }
    r = await F.post('/api/countries', { name: 'Chatpemilu', ideology: 'Konservatisme', system: 'presidensial' });
    check('(b4) F mendirikan negara Chatpemilu (presidensial)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const countryId = r.data.countryId;
    let parlElId = null;
    {
      const d = db();
      const el = d.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(countryId);
      check('(b5) pemilu parlemen terjadwal otomatis untuk negara baru', !!el, `election=${el?.id}`);
      parlElId = el?.id;
      d.close();
    }
    r = await F.post('/api/parties', { name: 'Partai Chat', tag: 'CHAT', ideology: 'Konservatif', type: 'open' });
    check('(b6) F mendirikan Partai Chat', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
    const partyId = r.data.partyId;
    {
      const d = db();
      d.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parlElId);
      d.close();
    }
    r = await F.post(`/api/elections/${parlElId}/register-party`, {});
    check('(b7) Partai Chat terdaftar di pemilu parlemen', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const meF1 = await (await F.jarFetch(BASE + '/api/me')).json();
    check('(b8) /api/me F: mustVote terisi 1 pemilu parlemen (sanity setup)',
      Array.isArray(meF1.mustVote?.elections) && meF1.mustVote.elections.length === 1 && meF1.mustVote.elections[0].id === parlElId,
      JSON.stringify(meF1.mustVote));

    // ---------- (c) Korban N: baru, belum chat, wajib memilih ----------
    const N = makeJar();
    r = await N.post('/api/auth/register', { email: 'korban@test.local', password: 'rahasia123', username: 'korban_baru' });
    check('(c1) daftar korban N berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    {
      const meN0 = await (await N.jarFetch(BASE + '/api/me')).json();
      const d = db();
      d.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(fRegion, fRegion, meN0.citizen.id);
      d.close();
    }
    const meN1 = await (await N.jarFetch(BASE + '/api/me')).json();
    check('(c2) /api/me N: chatVerified false + mustVote 1 pemilu (kondisi double lock)',
      meN1.chatVerified === false && Array.isArray(meN1.mustVote?.elections) && meN1.mustVote.elections.length === 1 && meN1.mustVote.elections[0].id === parlElId,
      `chatVerified=${meN1.chatVerified} mustVote=${JSON.stringify(meN1.mustVote)}`);

    // ---------- (d) API: urutan chat dulu, baru pemilu ----------
    r = await N.post(`/api/elections/${parlElId}/vote`, { party_id: partyId });
    check('(d1) vote SEBELUM chat ditolak 403 needsChat (voting tetap butuh akun aktif)',
      r.status === 403 && r.data?.needsChat === true, `status=${r.status} ${r.data?.error || ''}`);
    r = await N.post('/api/claim', {});
    check('(d2) klaim SEBELUM memilih ditolak 403 mustVote (blokir pemilu tetap jalan)',
      r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
    r = await N.post('/api/chat/global', { content: 'Halo semua, saya warga baru!' });
    check('(d3) pesan global pertama N TERKIRIM + activated (SEBELUM fix: 403 mustVote)',
      r.status === 200 && r.data?.activated === true, `status=${r.status} activated=${r.data?.activated} ${r.data?.error || ''}`);
    const meN2 = await (await N.jarFetch(BASE + '/api/me')).json();
    check('(d4) /api/me N setelah chat: terverifikasi, mustVote MASIH 1 (chat tidak menghapus kewajiban memilih)',
      meN2.chatVerified === true && Array.isArray(meN2.mustVote?.elections) && meN2.mustVote.elections.length === 1,
      `chatVerified=${meN2.chatVerified} mustVote=${JSON.stringify(meN2.mustVote)}`);
    r = await N.post(`/api/elections/${parlElId}/vote`, { party_id: partyId });
    check('(d5) vote SETELAH chat berhasil 200', r.status === 200, `status=${r.status} ${r.data?.error || ''}`);
    const meN3 = await (await N.jarFetch(BASE + '/api/me')).json();
    check('(d6) /api/me N setelah memilih: mustVote null', meN3.mustVote === null, JSON.stringify(meN3.mustVote));
    r = await N.post('/api/claim', {});
    check('(d7) klaim setelah memilih 200 (blokir lepas)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // ---------- (e) jsdom: korban baru N2, alur penuh lewat UI ----------
    const N2 = makeJar();
    r = await N2.post('/api/auth/register', { email: 'korban2@test.local', password: 'rahasia123', username: 'korban_baru2' });
    check('(e1) daftar korban N2 berhasil', r.status === 200 && r.data?.ok, `status=${r.status}`);
    {
      const meN20 = await (await N2.jarFetch(BASE + '/api/me')).json();
      const d = db();
      d.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(fRegion, fRegion, meN20.citizen.id);
      d.close();
    }
    const meN21 = await (await N2.jarFetch(BASE + '/api/me')).json();
    check('(e2) /api/me N2: chatVerified false + mustVote 1 pemilu',
      meN21.chatVerified === false && Array.isArray(meN21.mustVote?.elections) && meN21.mustVote.elections.length === 1,
      `chatVerified=${meN21.chatVerified} mustVote=${JSON.stringify(meN21.mustVote)}`);
    dom = await bootDom(N2.jarFetch, '#/dashboard');
    const hashChat = await waitFor(() => dom.window.location.hash === '#/chat' ? '#/chat' : null);
    check('(e3) buka #/dashboard saat double lock → hash menetap #/chat (bukan pemilu)',
      hashChat === '#/chat', `hash=${dom.window.location.hash}`);
    // Kunci repro klien: SEBELUM fix, loop route() me-render ulang #page
    // tanpa henti sehingga simpul #chat-text diganti berkali-kali; sesudah
    // fix simpul yang sama bertahan selama 1,6 detik.
    const seen = new Set();
    for (let i = 0; i < 8; i++) {
      const el = dom.window.document.querySelector('#chat-text');
      if (el) seen.add(el);
      await sleep(200);
    }
    check('(e4) simpul #chat-text STABIL 1,6 detik (SEBELUM fix: diganti berulang oleh loop render)',
      seen.size === 1, `simpul berbeda=${seen.size}`);
    const doc = dom.window.document;
    const input = doc.querySelector('#chat-text');
    const sendBtn = doc.querySelector('#btn-send');
    check('(e5) kolom chat + tombol KIRIM ada dan aktif di #/chat',
      !!input && !input.disabled && !!sendBtn && !sendBtn.disabled,
      `input=${!!input} send=${!!sendBtn}`);
    input.value = 'Halo semua, saya warga baru!';
    sendBtn.click();
    // Bukti UI: pesan yang dikirim lewat KIRIM mengaktifkan akun — dicek
    // lewat /api/me (bukan lewat toast 'Akunmu sudah aktif': toast itu
    // hanya tampil sepersekian detik lalu langsung ditimpa toast pemilu
    // wajib saat refreshMe() menarik pemain ke #/elections — perilaku yang
    // benar, tapi terlalu singkat untuk disampling andal).
    const meAfterSend = await waitFor(async () => {
      const m = await (await N2.jarFetch(BASE + '/api/me')).json();
      return m.chatVerified === true ? m : null;
    }, 10000);
    check("(e6) kirim lewat UI → akun langsung aktif (/api/me chatVerified true; SEBELUM fix: tetap false)",
      !!meAfterSend, `chatVerified=${meAfterSend?.chatVerified}`);
    const hashEl = await waitFor(() => dom.window.location.hash === '#/elections' ? '#/elections' : null, 10000);
    check('(e7) sesudah aktivasi, pemain diarahkan ke #/elections (giliran memilih)',
      hashEl === '#/elections', `hash=${dom.window.location.hash}`);
    const banner = await waitFor(() => dom.window.document.querySelector('#must-vote-banner'));
    check('(e8) spanduk #must-vote-banner tampil di #/elections',
      !!banner && (banner.textContent || '').includes('PEMILU WAJIB'), (banner?.textContent || '').slice(0, 60));
    const voteBtn = doc.querySelector('[data-pvote]');
    check('(e9) tombol PILIH PARTAI ada di pemilu parlemen', !!voteBtn, voteBtn?.textContent || '');
    voteBtn?.click();
    const votedTxt = await waitFor(() => {
      const t = dom.window.document.querySelector('#page')?.textContent || '';
      return t.includes('Kamu sudah memilih di pemilu ini') ? t : null;
    }, 12000);
    check('(e10) klik PILIH PARTAI → suara tercatat (teks sudah memilih tampil)',
      !!votedTxt, (votedTxt || '').slice(0, 80));
    dom.window.location.hash = '#/dashboard';
    const dashOk = await waitFor(() => dom.window.document.querySelector('#dash-starter') ? true : null, 10000);
    check('(e11) setelah memilih, #/dashboard bisa dibuka (tidak redirect lagi)',
      dashOk === true && dom.window.location.hash === '#/dashboard', `hash=${dom.window.location.hash}`);
    const meN22 = await (await N2.jarFetch(BASE + '/api/me')).json();
    check('(e12) /api/me N2 akhir: terverifikasi + mustVote null',
      meN22.chatVerified === true && meN22.mustVote === null,
      `chatVerified=${meN22.chatVerified} mustVote=${JSON.stringify(meN22.mustVote)}`);
    try { dom.window.close(); } catch {}
    dom = null;
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
  }
}

main().then(() => {
  console.log(`\n[chat-gate-pemilu] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}).catch((e) => {
  console.log('[chat-gate-pemilu] EXCEPTION:', e?.message || e);
  console.log(e?.stack || '');
  process.exitCode = 1;
});
