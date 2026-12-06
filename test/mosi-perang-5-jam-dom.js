// Parlementer — tes DOM mosi perang 5 jam (perintah pemilik 4 Des 2026).
// Membuktikan di UI + API (bukan cuma konstanta):
//   (1) WAR_MOTION_VOTE_MS = 5 jam (dulu WAR_MOTION_VOTE_DAYS = 3 hari) dan
//       WAR_DURATION_MS tetap 24 jam (perang tidak ikut dipersingkat);
//   (2) POST /api/parliament/war-motion membuat mosi dengan
//       ends_at - created_at = 5 jam (bukan 3 hari);
//   (3) Halaman Parlemen (#/parliament) menulis "Voting parlemen 5 jam"
//       dan tidak lagi "Voting parlemen 3 hari";
//   (4) Buku Panduan (guide-data.min.js hasil build) menulis
//       "Mosi perang divoting 5 jam";
//   (5) Mosi yang sudah lewat ends_at (5 jam berlalu) hilang dari /api/me.
//   (6) REGRESI BUG 6 Des 2026 (v8.0.73): mosi kedaluwarsa DITUTUP (bukan
//       cuma disembunyikan) meski tick harian sudah jalan hari itu.
// Referensi keluhan: Vincent di chat dunia 4 Des 2026 16:10 WIB —
// "Lama ah nunggu 3 hari, gak kek sebelah sehari doang".
// Jalankan: node test/mosi-perang-5-jam-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
import * as game from '../src/game.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3540);
const DB_PATH = testDbPath('/tmp/parlementer-mosi-perang-5-jam-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.75';
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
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
  // --- (1) Konstanta: voting 5 jam, perang tetap 24 jam ---
  check('Konstanta WAR_MOTION_VOTE_MS = 5 jam', game.WAR_MOTION_VOTE_MS === FIVE_HOURS_MS, `WAR_MOTION_VOTE_MS=${game.WAR_MOTION_VOTE_MS}`);
  check('Konstanta lama WAR_MOTION_VOTE_DAYS sudah dihapus', !('WAR_MOTION_VOTE_DAYS' in game));
  check('Konstanta WAR_DURATION_MS tetap 24 jam (perang tidak dipersingkat)', game.WAR_DURATION_MS === DAY_MS, `WAR_DURATION_MS=${game.WAR_DURATION_MS}`);
  check('Konstanta WAR_DECLARE_NOTICE_MS tetap 24 jam', game.WAR_DECLARE_NOTICE_MS === DAY_MS, `WAR_DECLARE_NOTICE_MS=${game.WAR_DECLARE_NOTICE_MS}`);
  check('Konstanta NAME_MOTION_VOTE_DAYS tetap 7 hari', game.NAME_MOTION_VOTE_DAYS === 7, `NAME_MOTION_VOTE_DAYS=${game.NAME_MOTION_VOTE_DAYS}`);

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[mosi-perang-5-jam-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'mosi-perang-5-jam-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'mosi-perang-5-jam-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'mp5-a@test.local', password: 'rahasia123', username: 'mp5_a' });
    check('Daftar mp5_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA0 = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const citizenA = meA0.citizen.id;
    const homeRegion = meA0.citizen.home_region_id;

    // --- Seed: parlemen dibuka + negara + negara target + MP (kursi partai) ---
    let countryId; let targetCountryId; let targetRegionId;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
      countryId = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Nusantara Tes', ?) RETURNING id").get(citizenA).id);
      targetCountryId = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Negara Tetangga', ?) RETURNING id").get(citizenA).id);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryId, homeRegion);
      const targetRegion = db.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id != ? LIMIT 1').get(homeRegion);
      targetRegionId = targetRegion.id;
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(targetCountryId, targetRegionId);
      const partyId = Number(db.prepare("INSERT INTO parties (name, tag, ideology, leader_id, type, seats, created_at) VALUES ('Partai Lima Jam','LIMA','Konservatif',?,'open',0,?) RETURNING id").get(citizenA, Date.now()).id);
      db.prepare('INSERT INTO party_members (party_id, citizen_id, role, joined_at) VALUES (?,?,?,?)').run(partyId, citizenA, 'leader', Date.now());
      db.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,?)').run(partyId, countryId, 31);
      // Syarat usul mosi perang: Level 5 + 5 emas.
      db.prepare('UPDATE citizens SET level = 5, gold = 100, party_id = ? WHERE id = ?').run(partyId, citizenA);
      db.close();
    }
    check('Negara + negara target + partai berkursi di-seed (DB)', !!countryId && !!targetCountryId && !!targetRegionId,
      `country=${countryId} target=${targetCountryId} region=${targetRegionId}`);

    // --- (2) API: mosi perang dibuat dengan ends_at = created_at + 5 jam ---
    r = await api(jarA, '/api/parliament/war-motion', { region_id: targetRegionId });
    check('Mosi perang diusulkan (200, 5 emas)', r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
    const motionId = r.data.motionId;
    let spanMs = null;
    {
      const db = new DatabaseSync(DB_PATH);
      const row = db.prepare('SELECT ends_at, created_at FROM war_motions WHERE id = ?').get(motionId);
      spanMs = row ? Number(row.ends_at) - Number(row.created_at) : null;
      db.close();
    }
    check('Mosi perang ends_at - created_at = 5 jam (toleransi ±60 dtk)',
      spanMs !== null && Math.abs(spanMs - FIVE_HOURS_MS) <= 60000, `span=${spanMs} ms (${spanMs === null ? '?' : (spanMs / 3600000).toFixed(3) + ' jam'})`);
    check('Mosi perang BUKAN 3 hari (kontrol negatif: span < 6 jam)',
      spanMs !== null && spanMs < 6 * 60 * 60 * 1000, `span=${spanMs} ms`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    check('Mosi perang muncul di /api/me votingMotions (kind=war)',
      Array.isArray(meA.votingMotions) && meA.votingMotions.some((m) => m.kind === 'war'),
      JSON.stringify(meA.votingMotions));

    // --- (3) UI: halaman Parlemen menulis "Voting parlemen 5 jam" ---
    dom = await bootDom(BASE + '/#/parliament', jarA);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    check('Parlemen: teks "Voting parlemen 5 jam" tampil', txt().includes('Voting parlemen 5 jam'));
    check('Parlemen: teks lama "Voting parlemen 3 hari" sudah hilang', !txt().includes('Voting parlemen 3 hari'));

    // --- (4) Buku Panduan (guide-data.min.js hasil build) ---
    const guide = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('Panduan: "Mosi perang divoting 5 jam" tampil', guide.includes('Mosi perang divoting 5 jam'));
    check('Panduan: "Mosi perang divoting 3 hari" sudah hilang', !guide.includes('Mosi perang divoting 3 hari'));
    check('Panduan: mosi nama tetap "divoting 7 hari" (tidak ikut berubah)', guide.includes('Mosi nama negara divoting 7 hari'));

    // --- (5) Mosi lewat ends_at (5 jam berlalu) hilang dari /api/me ---
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE war_motions SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, motionId);
      db.close();
    }
    const meA2 = (await api(jarA, '/api/me', undefined, 'GET')).data;
    check('API /api/me: mosi perang kedaluwarsa hilang setelah ends_at lewat',
      Array.isArray(meA2.votingMotions) && !meA2.votingMotions.some((m) => m.kind === 'war'),
      JSON.stringify(meA2.votingMotions));

    // --- (6) REGRESI BUG 6 Des 2026: mosi kedaluwarsa DITUTUP meski tick harian sudah jalan ---
    // Akar: penutupan mosi hanya di runDailyTick (1x/hari, guard
    // last_tick_date) — mosi 5 jam yang berakhir siang hari tetap 'voting'
    // sampai tick besok. Kasus nyata: mosi Vincent (Malaka, atas Sumatera
    // Utara) diusulkan ~08 WIB, berakhir ~13 WIB, masih 'Sedang Voting'
    // 20:37 WIB (YA 1 / TIDAK 0, belum ada perang). Kini maybeTick
    // menutupnya lewat processDueWarMotions begitu ada request.
    // Mosi kedua: mosi pertama sudah ditutup maybeTick saat seksi (5)
    // (0 suara = gagal), jadi usul baru diizinkan. Di master (tanpa fix)
    // mosi pertama masih 'voting' sehingga usul kedua ditolak 400.
    await sleep(2000);
    r = await api(jarA, '/api/parliament/war-motion', { region_id: targetRegionId });
    if (r.status !== 200) { await sleep(1500); r = await api(jarA, '/api/parliament/war-motion', { region_id: targetRegionId }); }
    check('REGRESI: mosi perang kedua bisa diusulkan (mosi pertama tidak lagi menggantung)',
      r.status === 200 && !!r.data.motionId, `status=${r.status} ${r.data.error || ''}`);
    const motion2Id = r.data.motionId;
    if (motion2Id) {
      const db = new DatabaseSync(DB_PATH);
      // Simulasi "tick hari ini sudah jalan": last_tick_date = hari ini (UTC).
      const todayUtc = new Date().toISOString().slice(0, 10);
      db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(todayUtc);
      // Suara: 2 YA vs 1 TIDAK (67% > 50%) supaya mosi LOLOS, lalu
      // majukan ends_at ke masa lalu (5 jam berlalu).
      db.prepare('UPDATE war_motions SET yes = 2, no = 1, ends_at = ? WHERE id = ?').run(Date.now() - 1000, motion2Id);
      db.close();
      // Request ini memicu maybeTick (fire-and-forget) — beri waktu jalan.
      await api(jarA, '/api/me', undefined, 'GET');
      await sleep(2000);
      const db2 = new DatabaseSync(DB_PATH);
      const row2 = db2.prepare('SELECT status FROM war_motions WHERE id = ?').get(motion2Id);
      const war2 = db2.prepare("SELECT * FROM wars WHERE region_id = ? AND status = 'active' AND kind = 'country_war' ORDER BY id DESC").get(targetRegionId);
      db2.close();
      check('REGRESI: mosi kedaluwarsa ditutup (status passed) meski tick harian sudah jalan hari ini',
        row2 && row2.status === 'passed', `status=${row2 && row2.status}`);
      check('REGRESI: perang antar-negara dideklarasikan begitu mosi lolos',
        !!war2, `war=${war2 ? war2.id : null}`);
    }
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
    await sleep(500);
  }

  console.log(`\n[mosi-perang-5-jam-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
