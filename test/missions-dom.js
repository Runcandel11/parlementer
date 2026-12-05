// Parlementer — tes DOM misi harian v6.0.0 (Squad D "Harian Hidup", jsdom +
// server sungguhan). Membuktikan:
//   (1) rotasi misi deterministik: hari dunia 1 tampil 4 misi
//       (energy, bread, chat, shift); hari 5 tampil (trade, train, travel,
//       read); klaim misi yang bukan misi hari ini ditolak 400;
//   (2) streak klaim harian: klaim pertama streak 1 (+5 emas); klaim
//       beruntun hari ke-7 memberi +11 emas; bolong sehari reset ke 1;
//   (3) progres misi baru terisi dari aksi nyata: latih → train, jual di
//       pasar → trade, bepergian → travel, baca artikel → read;
//   (4) medali profil baru (war_hero, hard_worker, veteran, media_mogul,
//       party_founder, diplomat) tampil di /api/achievements + bisa diklaim
//       sekali saja (klaim kedua 400);
//   (5) GET /api/away + GET /api/census merespons dengan bentuk yang benar;
//   (6) dashboard menampilkan panel streak + "Selama Kamu Pergi" + 6 misi;
//       halaman #/census menampilkan 6 panel ranking; halaman #/chat
//       menampilkan strip progres misi Global/Indonesia.
//   (7) Misi harian wajib chat (v7.0.8): Global 5× + Indonesia 5× per
//       hari WIB — progres per room terpisah, pesan <3 kata tidak dihitung,
//       pesan cepat tidak menambah (jeda 30 dtk), klaim +10 emas sekali saja,
//       baris kemarin tidak dihitung hari ini; aturan denda 20 emas tampil
//       di panel misi dashboard + strip #/chat.
//   (7b) Umpan balik toast (v8.0.34): POST /api/chat/:room mengembalikan
//       roomCounted.reason ('too_short'/'too_fast'/'duplicate'/'cap') dan
//       klien menampilkan toast saat pesan tidak terhitung misi.
// Jalankan: node test/missions-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
import { dailyMissionsFor, claimStreakGold } from '../src/game.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3473);
const DB_PATH = testDbPath('/tmp/parlementer-missions-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.57';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar: node fetch tidak menyimpan cookie sendiri — simpan set-cookie
// dari register dan kirim lagi, supaya boot() di jsdom login.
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
async function jget(p) { return (await jarFetch(BASE + p)).json(); }
async function jpost(p, body) {
  return jarFetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // --- (0) Rotasi misi murni (tanpa server): deterministik per hari dunia.
  check('rotasi hari 1 = energy, bread, chat, shift',
    dailyMissionsFor(1).map((m) => m.key).join(',') === 'energy,bread,chat,shift',
    dailyMissionsFor(1).map((m) => m.key).join(','));
  check('rotasi hari 5 = trade, train, travel, read',
    dailyMissionsFor(5).map((m) => m.key).join(',') === 'trade,train,travel,read',
    dailyMissionsFor(5).map((m) => m.key).join(','));
  check('rotasi hari 10 kembali ke hari 1 (periode 9 hari)',
    dailyMissionsFor(10).map((m) => m.key).join(',') === dailyMissionsFor(1).map((m) => m.key).join(','));
  check('streak emas: hari 1 = 5, hari 4 = 8, hari 7 = 11, hari 9 mentok 11',
    claimStreakGold(1) === 5 && claimStreakGold(4) === 8 && claimStreakGold(7) === 11 && claimStreakGold(9) === 11,
    `1→${claimStreakGold(1)} 4→${claimStreakGold(4)} 7→${claimStreakGold(7)} 9→${claimStreakGold(9)}`);

  console.log('[missions-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'missions-dom-test-secret' },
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
    if (!up) { console.log('[missions-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.57', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Penjaga: selisihkan users.id dari citizens.id (dummy tanpa warga)
    // supaya seksi (7) membuktikan progres misi chat dibaca lewat user_id,
    // bukan citizen id — keduanya sama di DB segar tanpa penjaga ini.
    // initDb bisa belum selesai saat server sudah merespons 200 → retry.
    let guardOk = false;
    for (let i = 0; i < 60 && !guardOk; i++) {
      try {
        const dbGuard = new DatabaseSync(DB_PATH);
        dbGuard.prepare(`INSERT INTO users (email, username, pass_hash, created_at) VALUES ('dummy-guard@test.local', 'dummy_guard', 'x', 0)`).run();
        dbGuard.close();
        guardOk = true;
      } catch { await sleep(500); }
    }
    check('penjaga dummy-user tersisip (users.id selisih citizens.id)', guardOk);
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missionsdom@test.local', password: 'rahasia123', username: 'missions_dom' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me0 = await jget('/api/me');
    const citizenId = me0.citizen.id;
    check('warga tes punya citizen id + claim_streak 0', !!citizenId && me0.citizen.claim_streak === 0, `citizen=${citizenId} streak=${me0.citizen.claim_streak}`);

    // --- (1) Misi hari dunia 1: 4 tampil, klaim misi luar hari ditolak.
    const m1 = await jget('/api/missions');
    check('GET /api/missions hari 1: 6 misi (4 rotasi + 2 misi chat wajib)',
      m1.worldDay === 1 && (m1.missions || []).length === 6 &&
      (m1.missions || []).map((m) => m.key).join(',') === 'energy,bread,chat,shift,chat_global,chat_indonesia',
      JSON.stringify((m1.missions || []).map((m) => m.key)));
    const notToday = await jpost('/api/missions/claim', { key: 'trade' });
    check("klaim misi 'trade' di hari 1 ditolak 400 (bukan misi hari ini)",
      notToday.status === 400, `status=${notToday.status} ${(await notToday.json()).error || ''}`);

    // --- (2) Streak klaim: hari 1 → +5 emas, streak 1.
    let r = await jpost('/api/claim', {});
    let rc = await r.json();
    check('klaim hari 1: +5 emas, claimStreak 1',
      r.status === 200 && rc.reward.gold === 5 && rc.claimStreak === 1, `status=${r.status} gold=${rc.reward?.gold} streak=${rc.claimStreak}`);
    const me1 = await jget('/api/me');
    check('/api/me: claim_streak tersimpan = 1', me1.citizen.claim_streak === 1, `streak=${me1.citizen.claim_streak}`);
    // Simulasi klaim beruntun: kemarin sudah klaim + streak 6 → hari ini
    // streak 7 → +11 emas (mentok). Lalu bolong sehari → reset ke 1 (+5).
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const db = new DatabaseSync(DB_PATH);
    db.prepare("UPDATE citizens SET last_claim_date = ?, claim_streak = 6 WHERE id = ?").run(yesterday, citizenId);
    db.close();
    r = await jpost('/api/claim', {});
    rc = await r.json();
    check('klaim streak hari ke-7: +11 emas, claimStreak 7',
      r.status === 200 && rc.reward.gold === 11 && rc.claimStreak === 7, `status=${r.status} gold=${rc.reward?.gold} streak=${rc.claimStreak}`);
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare("UPDATE citizens SET last_claim_date = '2000-01-01', claim_streak = 7 WHERE id = ?").run(citizenId);
    db2.close();
    r = await jpost('/api/claim', {});
    rc = await r.json();
    check('klaim setelah bolong: reset streak 1, +5 emas',
      r.status === 200 && rc.reward.gold === 5 && rc.claimStreak === 1, `status=${r.status} gold=${rc.reward?.gold} streak=${rc.claimStreak}`);

    // --- (3) Misi hari 5 (trade, train, travel, read) dari aksi nyata.
    const db3 = new DatabaseSync(DB_PATH);
    db3.prepare('UPDATE world SET day = 5 WHERE id = 1').run();
    db3.close();
    const m5 = await jget('/api/missions');
    check('GET /api/missions hari 5: 6 misi (4 rotasi + 2 misi chat wajib)',
      m5.worldDay === 5 && (m5.missions || []).map((m) => m.key).join(',') === 'trade,train,travel,read,chat_global,chat_indonesia',
      JSON.stringify((m5.missions || []).map((m) => m.key)));
    // Latih → progres train 1 → klaim +10 emas.
    r = await jpost('/api/train', { attr: 'str' });
    check('latih Kekuatan berhasil', r.status === 200, `status=${r.status}`);
    let m = await jget('/api/missions');
    check("misi 'train': progres 1/1 setelah latihan",
      (m.missions || []).find((x) => x.key === 'train')?.progress === 1, JSON.stringify((m.missions || []).find((x) => x.key === 'train')));
    r = await jpost('/api/missions/claim', { key: 'train' });
    rc = await r.json();
    check("klaim misi 'train' → +10 emas", r.status === 200 && rc.reward === 10, `status=${r.status} reward=${rc.reward}`);
    // Jual di pasar → progres trade 1 → klaim +10 emas. (Penawaran minimum
    // 10 unit — stok Makanan ditambah lewat DB tes seperti di e2e [7].)
    const dbM = new DatabaseSync(DB_PATH);
    const makananId = dbM.prepare("SELECT id FROM commodities WHERE name = 'Makanan'").get().id;
    dbM.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,20) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 20').run(citizenId, makananId);
    dbM.close();
    // v7.0.48: harga dikirim dalam unit lokal (9 USD di kurs domisili).
    const rateM = me0.regionCurrency?.rate || 1;
    r = await jpost('/api/market/sell', { scope: 'local', commodity_id: makananId, tier: 1, qty: 10, price: Math.round(9 * 18300 / rateM) });
    check('pasang penawaran jual berhasil', r.status === 200, `status=${r.status}`);
    m = await jget('/api/missions');
    check("misi 'trade': progres 1/1 setelah jual",
      (m.missions || []).find((x) => x.key === 'trade')?.progress === 1, JSON.stringify((m.missions || []).find((x) => x.key === 'trade')));
    r = await jpost('/api/missions/claim', { key: 'trade' });
    rc = await r.json();
    check("klaim misi 'trade' → +10 emas", r.status === 200 && rc.reward === 10, `status=${r.status} reward=${rc.reward}`);
    // Bepergian → progres travel 1.
    const regions = (await jget('/api/regions')).regions || [];
    const other = regions.find((x) => x.id !== me0.citizen.region_id);
    r = await jpost('/api/regions/travel', { region_id: other.id });
    check('bepergian ke wilayah lain berhasil', r.status === 200, `status=${r.status}`);
    m = await jget('/api/missions');
    check("misi 'travel': progres 1/1 setelah bepergian",
      (m.missions || []).find((x) => x.key === 'travel')?.progress === 1, JSON.stringify((m.missions || []).find((x) => x.key === 'travel')));
    // Baca artikel → progres read 1.
    r = await jpost('/api/press/newspaper', { name: 'Kabar Misi Tes' });
    const paper = await r.json();
    check('dirikan koran berhasil', r.status === 200 && !!paper.newspaperId, `status=${r.status}`);
    r = await jpost('/api/press/articles', { newspaper_id: paper.newspaperId, title: 'Judul Artikel Tes Misi', content: 'Isi artikel tes yang cukup panjang untuk lolos validasi.' });
    const art = await r.json();
    check('terbitkan artikel berhasil', r.status === 200 && !!art.articleId, `status=${r.status}`);
    const read = await jget(`/api/press/articles/${art.articleId}`);
    check('baca artikel berhasil', !!read.article, `views=${read.article?.views}`);
    m = await jget('/api/missions');
    check("misi 'read': progres 1/1 setelah baca artikel",
      (m.missions || []).find((x) => x.key === 'read')?.progress === 1, JSON.stringify((m.missions || []).find((x) => x.key === 'read')));

    // --- (7) Misi harian wajib chat (v7.0.8): Global 5× + Indonesia 5×.
    // Muncul SETIAP hari di luar rotasi; progres per room per hari WIB.
    const wibToday = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const wibYesterday = new Date(Date.now() - 86400000 + 7 * 3600_000).toISOString().slice(0, 10);
    const dbM7 = new DatabaseSync(DB_PATH);
    const userId = dbM7.prepare('SELECT user_id FROM citizens WHERE id = ?').get(citizenId).user_id;
    dbM7.close();
    m = await jget('/api/missions');
    const cg0 = (m.missions || []).find((x) => x.key === 'chat_global');
    const ci0 = (m.missions || []).find((x) => x.key === 'chat_indonesia');
    check('misi chat wajib tampil tiap hari (progress 0/5, belum diklaim)',
      cg0?.progress === 0 && cg0?.claimed === false && ci0?.progress === 0 && ci0?.claimed === false,
      JSON.stringify({ cg0, ci0 }));
    r = await jpost('/api/chat/global', { content: 'halo dunia parlementer' });
    check('kirim 1 pesan Global (3 kata) berhasil', r.status === 200, `status=${r.status}`);
    await sleep(5200); // jeda kirim 5 dtk (CHAT_COOLDOWN_MS)
    r = await jpost('/api/chat/indonesia', { content: 'selamat pagi semua warga' });
    check('kirim 1 pesan Indonesia (3 kata) berhasil', r.status === 200, `status=${r.status}`);
    m = await jget('/api/missions');
    check('progres per room terpisah: Global 1/5, Indonesia 1/5',
      (m.missions || []).find((x) => x.key === 'chat_global')?.progress === 1 &&
      (m.missions || []).find((x) => x.key === 'chat_indonesia')?.progress === 1,
      JSON.stringify((m.missions || []).filter((x) => x.key.startsWith('chat_'))));
    await sleep(5200);
    r = await jpost('/api/chat/global', { content: 'dua kata' });
    const twoWords = await r.json();
    check('pesan 2 kata terkirim tapi tidak dihitung (minimal 3 kata)',
      r.status === 200 && (await jget('/api/missions')).missions.find((x) => x.key === 'chat_global')?.progress === 1,
      `status=${r.status}`);
    check("umpan balik misi (v8.0.34): pesan 2 kata → roomCounted.reason 'too_short'",
      twoWords.roomCounted?.counted === false && twoWords.roomCounted?.reason === 'too_short',
      JSON.stringify(twoWords.roomCounted));
    // Pesan cepat beruntun: sebagian kena cooldown kirim 5 dtk — apa pun
    // itu, progres tetap 1 (jeda hitung 30 dtk).
    await jpost('/api/chat/global', { content: 'pesan cepat pertama sekali' });
    await jpost('/api/chat/global', { content: 'pesan cepat kedua sekali' });
    await jpost('/api/chat/global', { content: 'pesan cepat ketiga sekali' });
    m = await jget('/api/missions');
    check('pesan cepat beruntun tidak menambah progres (jeda 30 dtk)',
      (m.missions || []).find((x) => x.key === 'chat_global')?.progress === 1,
      JSON.stringify((m.missions || []).find((x) => x.key === 'chat_global')));
    // --- (7b) Umpan balik misi chat (v8.0.34): alasan pesan tidak
    // terhitung dikembalikan API sebagai roomCounted.reason.
    await sleep(5200); // lewati cooldown kirim 5 dtk; jeda hitung 30 dtk masih jalan
    r = await jpost('/api/chat/global', { content: 'pesan cepat yang terhitung' });
    const tooFast = await r.json();
    check("umpan balik misi: pesan <30 dtk dari yang terhitung → reason 'too_fast'",
      r.status === 200 && tooFast.roomCounted?.reason === 'too_fast' &&
      (await jget('/api/missions')).missions.find((x) => x.key === 'chat_global')?.progress === 1,
      `status=${r.status} ${JSON.stringify(tooFast.roomCounted)}`);
    // Duplikat: seed pesan identik + mundurkan last_counted_at supaya
    // cooldown hitung lolos, lalu kirim teks yang sama.
    const dbDup = new DatabaseSync(DB_PATH);
    const dupNow = Date.now();
    dbDup.prepare('INSERT INTO chat_messages (room, citizen_id, content, created_at) VALUES (?,?,?,?)')
      .run('global', citizenId, 'pesan duplikat tiga kata', dupNow);
    dbDup.prepare('UPDATE chat_room_counts SET last_counted_at = ? WHERE user_id = ? AND room = ? AND day_start = ?')
      .run(dupNow - 40000, userId, 'global', wibToday);
    dbDup.close();
    await sleep(5200);
    r = await jpost('/api/chat/global', { content: 'pesan duplikat tiga kata' });
    const dup = await r.json();
    check("umpan balik misi: teks sama dalam 1 jam → reason 'duplicate'",
      r.status === 200 && dup.roomCounted?.reason === 'duplicate' &&
      (await jget('/api/missions')).missions.find((x) => x.key === 'chat_global')?.progress === 1,
      `status=${r.status} ${JSON.stringify(dup.roomCounted)}`);
    // Seed 5/5 lewat DB (menunggu 30 dtk × 4 pesan terlalu lama untuk tes).
    const dbS7 = new DatabaseSync(DB_PATH);
    const nowMs = Date.now();
    for (const room of ['global', 'indonesia']) {
      dbS7.prepare(`INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at)
        VALUES (?,?,?,?,?,?) ON CONFLICT (user_id, room, day_start) DO UPDATE SET count = 5, last_counted_at = ?`)
        .run(userId, room, wibToday, 5, nowMs, nowMs, nowMs);
    }
    dbS7.close();
    m = await jget('/api/missions');
    check('progres 5/5 setelah seed (Global + Indonesia)',
      (m.missions || []).find((x) => x.key === 'chat_global')?.progress === 5 &&
      (m.missions || []).find((x) => x.key === 'chat_indonesia')?.progress === 5,
      JSON.stringify((m.missions || []).filter((x) => x.key.startsWith('chat_'))));
    // Cap 5/5: mundurkan last_counted_at supaya cooldown hitung lolos,
    // lalu kirim — harus 'cap', bukan 'too_fast'.
    const dbCap = new DatabaseSync(DB_PATH);
    dbCap.prepare('UPDATE chat_room_counts SET last_counted_at = ? WHERE user_id = ? AND day_start = ?')
      .run(Date.now() - 40000, userId, wibToday);
    dbCap.close();
    await sleep(5200);
    r = await jpost('/api/chat/global', { content: 'pesan cap tiga kata' });
    const cap = await r.json();
    check("umpan balik misi: sudah 5/5 → reason 'cap'",
      r.status === 200 && cap.roomCounted?.reason === 'cap' &&
      (await jget('/api/missions')).missions.find((x) => x.key === 'chat_global')?.progress === 5,
      `status=${r.status} ${JSON.stringify(cap.roomCounted)}`);
    const goldBefore = (await jget('/api/me')).citizen.gold;
    r = await jpost('/api/missions/claim', { key: 'chat_global' });
    rc = await r.json();
    check("klaim misi 'chat_global' → +10 emas (hadiah standar misi harian)",
      r.status === 200 && rc.reward === 10, `status=${r.status} reward=${rc.reward}`);
    r = await jpost('/api/missions/claim', { key: 'chat_global' });
    check("klaim misi 'chat_global' kedua ditolak 400", r.status === 400, `status=${r.status}`);
    r = await jpost('/api/missions/claim', { key: 'chat_indonesia' });
    rc = await r.json();
    check("klaim misi 'chat_indonesia' → +10 emas", r.status === 200 && rc.reward === 10, `status=${r.status} reward=${rc.reward}`);
    r = await jpost('/api/missions/claim', { key: 'chat_indonesia' });
    check("klaim misi 'chat_indonesia' kedua ditolak 400", r.status === 400, `status=${r.status}`);
    const goldAfter = (await jget('/api/me')).citizen.gold;
    check('saldo emas naik 20 setelah 2 klaim misi chat', goldAfter === goldBefore + 20, `sebelum=${goldBefore} sesudah=${goldAfter}`);
    // Batas hari WIB: baris kemarin (5 pesan) tidak dihitung hari ini.
    const dbY = new DatabaseSync(DB_PATH);
    dbY.prepare('DELETE FROM chat_room_counts WHERE user_id = ?').run(userId);
    dbY.prepare('INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?,?)')
      .run(userId, 'global', wibYesterday, 5, nowMs, nowMs);
    dbY.close();
    m = await jget('/api/missions');
    check('baris kemarin tidak dihitung: progres Global hari ini 0',
      (m.missions || []).find((x) => x.key === 'chat_global')?.progress === 0,
      JSON.stringify((m.missions || []).find((x) => x.key === 'chat_global')));
    // Kembalikan baris hari ini (5/5, sudah diklaim) untuk cek strip DOM.
    const dbY2 = new DatabaseSync(DB_PATH);
    dbY2.prepare('DELETE FROM chat_room_counts WHERE user_id = ?').run(userId);
    for (const room of ['global', 'indonesia']) {
      dbY2.prepare('INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?,?)')
        .run(userId, room, wibToday, 5, nowMs, nowMs);
    }
    dbY2.close();

    // --- (4) Medali profil baru: tampil + bisa diklaim sekali saja.
    const db4 = new DatabaseSync(DB_PATH);
    const fortyDaysAgo = Date.now() - 40 * 86400000;
    db4.prepare('UPDATE citizens SET total_damage = 5000, shifts = 30, created_at = ? WHERE id = ?').run(fortyDaysAgo, citizenId);
    db4.prepare('UPDATE articles SET views = 1000 WHERE author_id = ?').run(citizenId);
    db4.close();
    const ach = await jget('/api/achievements');
    const byKey = (k) => (ach.achievements || []).find((a) => a.key === k);
    check('medali baru ada: 6 lencana (war_hero, hard_worker, media_mogul, party_founder, diplomat, veteran)',
      ['war_hero', 'hard_worker', 'media_mogul', 'party_founder', 'diplomat', 'veteran'].every((k) => !!byKey(k)),
      `total=${(ach.achievements || []).length}`);
    check('medali war_hero target 5000 + siap diklaim (total_damage 5000)',
      byKey('war_hero')?.target === 5000 && byKey('war_hero')?.ready === true, JSON.stringify(byKey('war_hero')));
    check('medali hard_worker target 30 + siap (shifts 30)',
      byKey('hard_worker')?.target === 30 && byKey('hard_worker')?.ready === true, JSON.stringify(byKey('hard_worker')));
    check('medali veteran target 30 hari + siap (umur akun 40 hari)',
      byKey('veteran')?.target === 30 && byKey('veteran')?.ready === true, JSON.stringify(byKey('veteran')));
    check('medali media_mogul target 1000 + siap (views 1000)',
      byKey('media_mogul')?.target === 1000 && byKey('media_mogul')?.ready === true, JSON.stringify(byKey('media_mogul')));
    check('medali party_founder + diplomat belum siap (bukan pendiri, 0 vote)',
      byKey('party_founder')?.ready === false && byKey('diplomat')?.ready === false,
      `founder=${JSON.stringify(byKey('party_founder'))} diplomat=${JSON.stringify(byKey('diplomat'))}`);
    r = await jpost('/api/achievements/claim', { key: 'war_hero' });
    rc = await r.json();
    check("klaim medali 'war_hero' → +50 emas sekali saja", r.status === 200 && rc.reward === 50, `status=${r.status} reward=${rc.reward}`);
    r = await jpost('/api/achievements/claim', { key: 'war_hero' });
    check("klaim medali 'war_hero' kedua ditolak 400", r.status === 400, `status=${r.status}`);

    // --- (5) /api/away + /api/census: bentuk respons benar.
    const away = await jget('/api/away');
    check('GET /api/away: ada notifications, dms, sales, wars, elections, mentions',
      Array.isArray(away.notifications) && Array.isArray(away.dms) && !!away.sales && Array.isArray(away.wars) && Array.isArray(away.elections) && Array.isArray(away.mentions),
      `keys=${Object.keys(away).join(',')}`);
    const census = await jget('/api/census');
    check('GET /api/census: 6 ranking (richest, strongest, press, nightOwls, workers, traders)',
      Array.isArray(census.richest) && Array.isArray(census.strongest) && Array.isArray(census.press) &&
      Array.isArray(census.nightOwls) && Array.isArray(census.workers) && Array.isArray(census.traders),
      `keys=${Object.keys(census).join(',')}`);
    check('sensus: warga tes masuk ranking pekerja (30 shift)',
      (census.workers || []).some((x) => x.username === 'missions_dom' && Number(x.shifts) === 30),
      JSON.stringify(census.workers?.slice(0, 2)));

    // --- (6) DOM: dashboard (streak + away + misi) + halaman sensus.
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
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
    await sleep(1200);
    const streakText = document.querySelector('#dash-streak')?.textContent || '';
    check('dashboard: panel streak klaim tampil ("hari beruntun")', streakText.includes('hari beruntun'), streakText.trim().slice(0, 80));
    check('dashboard: panel "Selama Kamu Pergi" tampil', !!document.querySelector('#dash-away'), document.querySelector('#dash-away h3')?.textContent || '');
    const missionRows = document.querySelectorAll('#dash-missions .kv');
    check('dashboard: panel misi menampilkan 6 misi hari 5 (4 rotasi + 2 chat wajib)', missionRows.length === 6, `baris=${missionRows.length}`);
    const missionText = document.querySelector('#dash-missions')?.textContent || '';
    check('dashboard: panel misi menampilkan aturan denda (denda 20 emas)', missionText.includes('denda 20 emas'), missionText.trim().slice(0, 200));
    window.location.hash = '#/census';
    window.route();
    await sleep(900);
    const censusText = document.querySelector('#page')?.textContent || '';
    check('halaman #/census: 6 panel ranking tampil',
      ['TERKAYA', 'TERKUAT', 'PALING AKTIF KORAN', 'PALING BANYAK BEGADANG', 'PALING RAJIN KERJA', 'PALING BANYAK DAGANG'].every((t) => censusText.includes(t)),
      censusText.slice(0, 120));
    check('halaman #/census: warga tes tampil di ranking pekerja',
      censusText.includes('missions_dom'), censusText.slice(0, 200));
    // Umpan balik toast (v8.0.34): seed cap 5/5 dengan last_counted_at
    // lampau supaya kirim lewat UI mengembalikan reason 'cap' — plus
    // mundurkan last_chat_at supaya cooldown kirim 5 dtk tidak menelan
    // kirim UI ini (di CI seksi (4)-(6) jalan <5 dtk setelah kirim cap
    // lewat API, toast malah menampilkan "Tunggu sebentar...").
    const dbToast = new DatabaseSync(DB_PATH);
    dbToast.prepare('UPDATE chat_room_counts SET last_counted_at = ? WHERE user_id = ? AND day_start = ?')
      .run(Date.now() - 60000, userId, wibToday);
    dbToast.prepare('UPDATE citizens SET last_chat_at = ? WHERE id = ?')
      .run(Date.now() - 10000, citizenId);
    dbToast.close();
    window.location.hash = '#/chat';
    window.route();
    await sleep(1500);
    const chatStrip = document.querySelector('#chat-missions')?.textContent || '';
    check('halaman #/chat: strip misi tampil (Global 5/5 ✓ · Indonesia 5/5 ✓)',
      chatStrip.includes('Global 5/5') && chatStrip.includes('Indonesia 5/5'), chatStrip.trim().slice(0, 140));
    check('halaman #/chat: strip misi menampilkan aturan denda (denda 20 emas)',
      chatStrip.includes('denda 20 emas'), chatStrip.trim().slice(0, 200));
    // Kirim lewat UI dalam keadaan cap → toast "sudah 5/5" tampil.
    const chatInput = document.querySelector('#chat-text');
    chatInput.value = 'pesan toast tiga kata';
    document.querySelector('#btn-send').click();
    await sleep(1200);
    const toastEl = document.querySelector('#toast');
    check('halaman #/chat: kirim saat cap → toast umpan balik "sudah 5/5" tampil',
      !!toastEl && toastEl.hidden === false && (toastEl.textContent || '').includes('sudah 5/5'),
      `toast=${JSON.stringify(toastEl?.textContent)} hidden=${toastEl?.hidden}`);
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[missions-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error('[missions-dom] ERROR:', e); process.exitCode = 1; });
