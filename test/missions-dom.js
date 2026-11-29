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
//   (6) dashboard menampilkan panel streak + "Selama Kamu Pergi" + 4 misi;
//       halaman #/census menampilkan 6 panel ranking.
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
const EXPECTED_VERSION = '6.0.20';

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
    check('API /api/world: versi 6.0.19', world.version === EXPECTED_VERSION, `version=${world.version}`);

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
    check('GET /api/missions hari 1: 4 misi (energy, bread, chat, shift)',
      m1.worldDay === 1 && (m1.missions || []).length === 4 &&
      (m1.missions || []).map((m) => m.key).join(',') === 'energy,bread,chat,shift',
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
    check('GET /api/missions hari 5: 4 misi (trade, train, travel, read)',
      m5.worldDay === 5 && (m5.missions || []).map((m) => m.key).join(',') === 'trade,train,travel,read',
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
    r = await jpost('/api/market/sell', { scope: 'local', commodity_id: makananId, tier: 1, qty: 10, price: 9 });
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
    check('dashboard: panel misi menampilkan 4 misi hari 5', missionRows.length === 4, `baris=${missionRows.length}`);
    window.location.hash = '#/census';
    window.route();
    await sleep(900);
    const censusText = document.querySelector('#page')?.textContent || '';
    check('halaman #/census: 6 panel ranking tampil',
      ['TERKAYA', 'TERKUAT', 'PALING AKTIF KORAN', 'PALING BANYAK BEGADANG', 'PALING RAJIN KERJA', 'PALING BANYAK DAGANG'].every((t) => censusText.includes(t)),
      censusText.slice(0, 120));
    check('halaman #/census: warga tes tampil di ranking pekerja',
      censusText.includes('missions_dom'), censusText.slice(0, 200));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[missions-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error('[missions-dom] ERROR:', e); process.exitCode = 1; });
