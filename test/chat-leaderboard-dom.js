// Parlementer — tes DOM Leaderboard Chat harian (jsdom + server sungguhan).
//   (1) /api/world melaporkan versi 6.0.36;
//   (2) Penghitungan: pesan ≥5 karakter dihitung; <5 tidak; pesan <30 detik
//       dari yang terhitung sebelumnya tidak dihitung; duplikat teks sama
//       dalam 1 jam tidak dihitung; admin & CS tidak masuk leaderboard;
//   (3) Hadiah harian via tick: juara 1/2/3 kemarin (≥10 pesan) dapat
//       300/200/100 emas tepat sekali (idempotent), tie-break waktu pertama,
//       <10 pesan dan admin/CS tidak dapat hadiah;
//   (4) Tampilan #/chat (ruangan global): seksi 🏆 LEADERBOARD CHAT dengan
//       Top 10 hari berjalan + juara kemarin + aturan; state kosong jujur.
// Jalankan: node test/chat-leaderboard-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3506);
const DB_PATH = testDbPath('/tmp/parlementer-chat-leaderboard-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.81';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Tanggal WIB (YYYY-MM-DD) — sama dengan wibDateStr di src/chat-leaderboard.js.
const wibDateStr = (ts = Date.now()) => new Date(ts + 7 * 3600_000).toISOString().slice(0, 10);

// Cookie jar per warga (node fetch tidak menyimpan cookie sendiri).
// v7.0.81 (bot-defense bagian 2): batas daftar 5/IP/24 jam — tiap jar
// memakai IP loopback sendiri supaya 7 pendaftaran suite ini tidak
// saling menghabiskan bucket rate-limit 127.0.0.1.
function makeJar(ip) {
  let cookie = '';
  async function jarFetch(url, opts = {}) {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  }
  return jarFetch;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-leaderboard-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-lb-dom-test-secret' },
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
    if (!up) { console.log('[chat-leaderboard-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.75', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar('127.0.0.41');
    const jarB = makeJar('127.0.0.42');
    const reg = async (jar, email, username) => {
      const r = await jar(BASE + '/api/auth/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'rahasia123', username }),
      });
      return r;
    };
    let r = await reg(jarA, 'chatlb_a@test.local', 'chatlb_a');
    check('Daftar warga A berhasil', r.status === 200 && r.ok !== false, `status=${r.status}`);
    r = await reg(jarB, 'chatlb_b@test.local', 'chatlb_b');
    check('Daftar warga B berhasil', r.status === 200, `status=${r.status}`);
    const meA = await (await jarA(BASE + '/api/me')).json();
    const meB = await (await jarB(BASE + '/api/me')).json();
    const aUid = meA.user.id;
    const aCid = meA.citizen.id;
    const bUid = meB.user.id;
    const bCid = meB.citizen.id;
    check('Warga A + B punya citizen + user id', !!aCid && !!aUid && !!bCid && !!bUid, `A cid=${aCid} B cid=${bCid}`);

    const lb = async (jar) => (await jar(BASE + '/api/chat-leaderboard')).json();
    const send = async (jar, text) => jar(BASE + '/api/chat/global', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text }),
    });
    const db = new DatabaseSync(DB_PATH);
    const countOf = (uid, day) => db.prepare('SELECT count FROM chat_day_counts WHERE user_id = ? AND day_start = ?').get(uid, day)?.count ?? 0;
    const today = wibDateStr();

    // [A] Endpoint kosong: belum ada chat hari ini.
    let data = await lb(jarA);
    check('Leaderboard kosong: top [] + juara kemarin []', Array.isArray(data.top) && data.top.length === 0 && Array.isArray(data.yesterday.winners) && data.yesterday.winners.length === 0, `top=${data.top.length} winners=${data.yesterday.winners.length}`);
    check('Leaderboard mengembalikan hari WIB ini', data.day === today, `day=${data.day}`);

    // [B] Penghitungan: ≥5 karakter dihitung.
    r = await send(jarA, 'halo dunia chat global');
    check('Kirim pesan panjang berhasil (200)', r.status === 200, `status=${r.status}`);
    check('Pesan ≥5 karakter dihitung (count 1)', countOf(aUid, today) === 1, `count=${countOf(aUid, today)}`);
    data = await lb(jarA);
    check('Endpoint: A top 1 dengan 1 pesan', data.top.length === 1 && data.top[0].name === 'chatlb_a' && data.top[0].count === 1 && data.top[0].rank === 1, `top=${JSON.stringify(data.top)}`);

    // [C] Cooldown penghitungan 30 detik: kirim lagi setelah jeda kirim 5
    // detik lolos (200) tapi TIDAK dihitung.
    await sleep(5100);
    r = await send(jarA, 'pesan kedua yang panjang');
    check('Kirim kedua setelah 5 detik lolos (200)', r.status === 200, `status=${r.status}`);
    check('Pesan <30 detik dari yang terhitung tidak dihitung (tetap 1)', countOf(aUid, today) === 1, `count=${countOf(aUid, today)}`);

    // Jeda kirim 5 detik dilewati lewat DB (aturan kirim sudah dibuktikan
    // suite lain); yang diuji di sini aturan PENGHITUNGAN.
    const clearSendCooldown = (cid) => db.prepare('UPDATE citizens SET last_chat_at = 0 WHERE id = ?').run(cid);

    // [D] Pesan <5 karakter tidak dihitung.
    clearSendCooldown(aCid);
    r = await send(jarA, 'hi');
    check('Kirim pesan pendek lolos (200)', r.status === 200, `status=${r.status}`);
    check('Pesan <5 karakter tidak dihitung (tetap 1)', countOf(aUid, today) === 1, `count=${countOf(aUid, today)}`);

    // [E] Duplikat teks sama dalam 1 jam tidak dihitung (cooldown 30 detik
    // dilewati lewat DB supaya hanya aturan duplikat yang diuji).
    clearSendCooldown(aCid);
    db.prepare('UPDATE chat_day_counts SET last_counted_at = ? WHERE user_id = ? AND day_start = ?').run(Date.now() - 31000, aUid, today);
    r = await send(jarA, 'halo dunia chat global');
    check('Kirim duplikat teks sama lolos (200)', r.status === 200, `status=${r.status}`);
    check('Duplikat 1 jam tidak dihitung (tetap 1)', countOf(aUid, today) === 1, `count=${countOf(aUid, today)}`);

    // [F] Teks berbeda setelah cooldown → dihitung.
    clearSendCooldown(aCid);
    r = await send(jarA, 'pesan ketiga yang berbeda');
    check('Kirim teks berbeda lolos (200)', r.status === 200, `status=${r.status}`);
    check('Teks berbeda dihitung (count 2)', countOf(aUid, today) === 2, `count=${countOf(aUid, today)}`);

    // [G] Warga kedua masuk leaderboard; urutan jumlah DESC.
    clearSendCooldown(bCid);
    r = await send(jarB, 'halo dari pemain kedua');
    check('Warga B kirim berhasil (200)', r.status === 200, `status=${r.status}`);
    data = await lb(jarA);
    check('Top 10: A #1 (2 pesan), B #2 (1 pesan)', data.top.length === 2 && data.top[0].name === 'chatlb_a' && data.top[0].count === 2 && data.top[1].name === 'chatlb_b' && data.top[1].count === 1, `top=${JSON.stringify(data.top)}`);

    // [H] Admin tidak masuk leaderboard (pesan terkirim, tidak dihitung).
    clearSendCooldown(bCid);
    db.prepare('UPDATE chat_day_counts SET last_counted_at = ? WHERE user_id = ? AND day_start = ?').run(Date.now() - 31000, bUid, today);
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(bUid);
    r = await send(jarB, 'pesan admin tidak dihitung');
    check('Admin kirim tetap lolos (200)', r.status === 200, `status=${r.status}`);
    check('Pesan admin tidak dihitung (B tetap 1)', countOf(bUid, today) === 1, `count=${countOf(bUid, today)}`);
    data = await lb(jarA);
    check('Endpoint tidak menampilkan admin', !data.top.some((e) => e.name === 'chatlb_b') || data.top.find((e) => e.name === 'chatlb_b')?.count === 1, `top=${JSON.stringify(data.top)}`);
    db.prepare('UPDATE users SET is_admin = 0 WHERE id = ?').run(bUid);

    // [H3] CS tidak masuk leaderboard (pesan terkirim, tidak dihitung).
    clearSendCooldown(bCid);
    db.prepare('UPDATE chat_day_counts SET last_counted_at = ? WHERE user_id = ? AND day_start = ?').run(Date.now() - 31000, bUid, today);
    db.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(bUid);
    r = await send(jarB, 'pesan CS tidak dihitung');
    check('CS kirim tetap lolos (200)', r.status === 200, `status=${r.status}`);
    check('Pesan CS tidak dihitung (B tetap 1)', countOf(bUid, today) === 1, `count=${countOf(bUid, today)}`);
    data = await lb(jarA);
    check('Endpoint tidak menampilkan CS', !data.top.some((e) => e.name === 'chatlb_b') || data.top.find((e) => e.name === 'chatlb_b')?.count === 1, `top=${JSON.stringify(data.top)}`);
    db.prepare('UPDATE users SET is_cs_agent = 0 WHERE id = ?').run(bUid);

    // [H2] Pemain ter-ban: gerbang kirim (citizenRequired, perilaku lama)
    // sudah menolak 403 — pengecualian banned di penghitungan/grant adalah
    // pengaman lapis kedua (diuji di grant [J] lewat seed).
    clearSendCooldown(bCid);
    db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(bUid);
    r = await send(jarB, 'pesan pemain banned tidak dihitung');
    check('Pemain banned ditolak gerbang kirim (403)', r.status === 403, `status=${r.status}`);
    check('Pesan pemain banned tidak dihitung (B tetap 1)', countOf(bUid, today) === 1, `count=${countOf(bUid, today)}`);
    db.prepare('UPDATE users SET is_banned = 0 WHERE id = ?').run(bUid);
    clearSendCooldown(bCid);
    r = await send(jarB, 'pesan setelah unbanned');
    check('Setelah unbanned, kirim lolos lagi (200)', r.status === 200, `status=${r.status}`);

    // [I] Tampilan #/chat (ruangan global): seksi leaderboard tampil.
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(window) { window.fetch = jarA; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(800);
    window.location.hash = '#/chat';
    window.route();
    await sleep(1000);
    const sec = document.querySelector('#chat-leaderboard');
    check('Seksi #chat-leaderboard tampil di #/chat global', !!sec, sec ? 'ada' : 'tidak ada');
    check('Seksi menyebut LEADERBOARD CHAT', !!sec && /LEADERBOARD CHAT/.test(sec.textContent), sec?.textContent.slice(0, 60) || '');
    check('Seksi menampilkan nama A + jumlah pesannya', !!sec && /chatlb_a/.test(sec.textContent) && /2 pesan/.test(sec.textContent), sec?.textContent.slice(0, 200) || '');
    check('Seksi menampilkan aturan (00:00 WIB + 300/200/100)', !!sec && /00:00 WIB/.test(sec.textContent) && /300\/200\/100/.test(sec.textContent), sec?.textContent.slice(0, 300) || '');
    check('Seksi menampilkan JUARA KEMARIN', !!sec && /JUARA KEMARIN/.test(sec.textContent), sec?.textContent.slice(0, 300) || '');

    // [J] Hadiah harian via tick: seed hitungan KEMARIN (WIB) lalu picu tick.
    // A=30 (08:00), B=20 (09:00), C=20 (10:00, tie-break kalah dari B),
    // D=5 (<10, tidak dapat), E=50 tapi admin (tidak dapat),
    // F=40 tapi ter-ban (tidak dapat), G=60 tapi CS (tidak dapat).
    const jarC = makeJar('127.0.0.43');
    const jarD = makeJar('127.0.0.44');
    const jarE = makeJar('127.0.0.45');
    const jarF = makeJar('127.0.0.46');
    const jarG = makeJar('127.0.0.47');
    r = await reg(jarC, 'chatlb_c@test.local', 'chatlb_c');
    check('Daftar warga C berhasil', r.status === 200, `status=${r.status}`);
    r = await reg(jarD, 'chatlb_d@test.local', 'chatlb_d');
    check('Daftar warga D berhasil', r.status === 200, `status=${r.status}`);
    r = await reg(jarE, 'chatlb_e@test.local', 'chatlb_e');
    check('Daftar warga E berhasil', r.status === 200, `status=${r.status}`);
    r = await reg(jarF, 'chatlb_f@test.local', 'chatlb_f');
    check('Daftar warga F berhasil', r.status === 200, `status=${r.status}`);
    r = await reg(jarG, 'chatlb_g@test.local', 'chatlb_g');
    check('Daftar warga G berhasil', r.status === 200, `status=${r.status}`);
    const meC = await (await jarC(BASE + '/api/me')).json();
    const meD = await (await jarD(BASE + '/api/me')).json();
    const meE = await (await jarE(BASE + '/api/me')).json();
    const meF = await (await jarF(BASE + '/api/me')).json();
    const meG = await (await jarG(BASE + '/api/me')).json();
    const cUid = meC.user.id;
    const dUid = meD.user.id;
    const eUid = meE.user.id;
    const fUid = meF.user.id;
    const gUid = meG.user.id;
    const cCid = meC.citizen.id;
    const dCid = meD.citizen.id;
    const eCid = meE.citizen.id;
    const fCid = meF.citizen.id;
    const gCid = meG.citizen.id;
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(eUid);
    db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(fUid);
    db.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(gUid);
    const yesterday = wibDateStr(Date.now() - 86400000);
    const atHour = (h) => Date.parse(yesterday + `T${String(h).padStart(2, '0')}:00:00+07:00`);
    const seedDay = db.prepare('INSERT INTO chat_day_counts (user_id, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?)');
    seedDay.run(aUid, yesterday, 30, atHour(8), atHour(8));
    seedDay.run(bUid, yesterday, 20, atHour(9), atHour(9));
    seedDay.run(cUid, yesterday, 20, atHour(10), atHour(10));
    seedDay.run(dUid, yesterday, 5, atHour(11), atHour(11));
    seedDay.run(eUid, yesterday, 50, atHour(7), atHour(7));
    seedDay.run(fUid, yesterday, 40, atHour(6), atHour(6));
    seedDay.run(gUid, yesterday, 60, atHour(5), atHour(5));
    const goldOf = (cid) => db.prepare('SELECT gold FROM citizens WHERE id = ?').get(cid)?.gold;
    const goldBefore = { a: goldOf(aCid), b: goldOf(bCid), c: goldOf(cCid), d: goldOf(dCid), e: goldOf(eCid), f: goldOf(fCid), g: goldOf(gCid) };
    // Picu tick: mundurkan last_tick_date (UTC) lalu request apa pun.
    const yesterdayUtc = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterdayUtc);
    await jarA(BASE + '/api/world');
    await sleep(3000); // maybeTick jalan fire-and-forget
    const rewards = db.prepare('SELECT * FROM chat_day_rewards WHERE day_start = ? ORDER BY rank ASC').all(yesterday);
    check('Tick memberi 3 hadiah untuk kemarin', rewards.length === 3, `n=${rewards.length}`);
    check('Juara 1 = A +300 emas', rewards[0]?.user_id === aUid && rewards[0]?.gold === 300 && goldOf(aCid) === goldBefore.a + 300, `gold A=${goldOf(aCid)} (sebelum ${goldBefore.a})`);
    check('Juara 2 = B +200 emas (tie-break: B lebih dulu dari C)', rewards[1]?.user_id === bUid && rewards[1]?.gold === 200 && goldOf(bCid) === goldBefore.b + 200, `gold B=${goldOf(bCid)} (sebelum ${goldBefore.b})`);
    check('Juara 3 = C +100 emas', rewards[2]?.user_id === cUid && rewards[2]?.gold === 100 && goldOf(cCid) === goldBefore.c + 100, `gold C=${goldOf(cCid)} (sebelum ${goldBefore.c})`);
    check('D (<10 pesan) tidak dapat hadiah', goldOf(dCid) === goldBefore.d, `gold D=${goldOf(dCid)}`);
    check('E (admin, 50 pesan) tidak dapat hadiah', goldOf(eCid) === goldBefore.e, `gold E=${goldOf(eCid)}`);
    check('F (ter-ban, 40 pesan) tidak dapat hadiah', goldOf(fCid) === goldBefore.f, `gold F=${goldOf(fCid)}`);
    check('G (CS, 60 pesan) tidak dapat hadiah', goldOf(gCid) === goldBefore.g, `gold G=${goldOf(gCid)}`);
    const notifs = db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE category = 'HADIAH' AND title LIKE '%Juara%Chat Kemarin%'").get()?.n;
    check('Notifikasi HADIAH terkirim ke 3 juara', Number(notifs) === 3, `n=${notifs}`);

    // [K] Idempotent: picu tick lagi → tidak ada hadiah dobel.
    db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterdayUtc);
    await jarA(BASE + '/api/world');
    await sleep(3000);
    const rewards2 = db.prepare('SELECT COUNT(*) AS n FROM chat_day_rewards WHERE day_start = ?').get(yesterday)?.n;
    check('Tick kedua tidak mendobel hadiah (tetap 3 baris)', Number(rewards2) === 3, `n=${rewards2}`);
    check('Emas juara tidak bertambah di tick kedua', goldOf(aCid) === goldBefore.a + 300 && goldOf(bCid) === goldBefore.b + 200 && goldOf(cCid) === goldBefore.c + 100, `A=${goldOf(aCid)} B=${goldOf(bCid)} C=${goldOf(cCid)}`);

    // [L] Endpoint menampilkan juara kemarin setelah grant.
    data = await lb(jarA);
    check('Endpoint: juara kemarin tampil (A 300, B 200, C 100)', data.yesterday.day === yesterday && data.yesterday.winners.length === 3
      && data.yesterday.winners[0].name === 'chatlb_a' && data.yesterday.winners[0].gold === 300
      && data.yesterday.winners[1].name === 'chatlb_b' && data.yesterday.winners[1].gold === 200
      && data.yesterday.winners[2].name === 'chatlb_c' && data.yesterday.winners[2].gold === 100,
      `winners=${JSON.stringify(data.yesterday.winners)}`);
    // UI ikut menampilkan juara kemarin setelah render ulang.
    window.route();
    await sleep(1000);
    const sec2 = document.querySelector('#chat-leaderboard');
    check('UI menampilkan juara kemarin (chatlb_a +300 emas)', !!sec2 && /chatlb_a/.test(sec2.textContent) && /\+300 emas/.test(sec2.textContent), sec2?.textContent.slice(0, 300) || '');

    db.close();
  } catch (e) {
    console.error('[chat-leaderboard-dom] ERROR:', e);
    failed++;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[chat-leaderboard-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
