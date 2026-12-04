// Parlementer — tes DOM bot defense bagian 2 (jsdom + server sungguhan).
// Membuktikan di API + UI (bukan cuma salah satu):
//   (1) /api/stats: akun TER-BAN tidak muncul di Level Tertinggi (topLevel
//       + ?full=level) walau levelnya paling tinggi; hitungan warga wilayah
//       (topRegions) dan anggota partai (topParties) tidak menghitung bot
//       yang di-ban. Pemain biasa tetap tampil.
//   (2) Blocklist admin: tambah (IP / email / domain email) → registrasi
//       dari nilai itu ditolak 403; login dari IP yang diblokir ditolak 403;
//       entri duplikat di-upsert; nilai tidak valid ditolak 400; hapus entri
//       → registrasi dari IP itu bisa lagi.
//   (3) Batas 5 akun AKTIF per IP yang di-allowlist: 5 pendaftaran dari IP
//       yang ditandai sah berhasil, yang ke-6 ditolak 403 (pesan maks 5).
//   (4) Admin TETAP melihat akun ter-ban di /api/admin/players (is_banned).
//   (5) UI: panel "DAFTAR BLOKIR (BLOCKLIST)" tampil di #/admin/duplicates
//       beserta entrinya; halaman #/stats tidak menampilkan nama bot.
// Kontrol negatif: semua cek (1)–(3) gagal di master murni (tanpa fitur ini)
// — /api/stats menampilkan bot, registrasi dari IP/email blocklist lolos,
// akun ke-6 di IP allowlist lolos.
// Jalankan: node test/bot-defense-2-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3491);
const DB_PATH = testDbPath('/tmp/parlementer-bot-defense-2-dom.db');
const EXPECTED_VERSION = '8.0.14';
const BASE = `http://127.0.0.1:${PORT}`;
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
async function api(jar, path, body, method, extraHeaders = {}) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body) });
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
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bot-defense-2-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bot-defense-2-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'bot-defense-2-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let dom2 = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.14', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const dbVer = new DatabaseSync(DB_PATH).prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75 setelah migrasi', dbVer?.value === '75', `schema=${dbVer?.value}`);

    // --- Daftarkan admin + warga biasa + bot (bot dari IP publik sendiri) ---
    const jarAdmin = makeJar();
    const jarWarga = makeJar();
    const jarBot = makeJar();
    let r = await api(jarAdmin, '/api/auth/register', { email: 'admin@bd2.local', password: 'rahasia123', username: 'admin_bd2', admin_code: 'bot-defense-2-dom-bootstrap' });
    check('Daftar admin (API)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarWarga, '/api/auth/register', { email: 'warga@bd2.local', password: 'rahasia123', username: 'warga_satu' });
    check('Daftar warga_satu (API)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarBot, '/api/auth/register', { email: 'bot@bd2.local', password: 'rahasia123', username: 'bot_satu', deviceId: 'dev-bd2-bot0001', deviceFp: 'aabbccdd00112233' }, 'POST', { 'X-Forwarded-For': '203.0.113.50' });
    check('Daftar bot_satu (API, IP 203.0.113.50)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    const meOf = async (jar) => (await api(jar, '/api/me', undefined, 'GET')).data;
    const meAdmin = await meOf(jarAdmin);
    const meWarga = await meOf(jarWarga);
    const meBot = await meOf(jarBot);

    // --- Seed: bot PALING TINGGI (level 50), warga level 10, admin level 1;
    //     bot + warga di wilayah 1, admin di wilayah 2; satu partai berisi
    //     bot + warga (2 anggota). ---
    const now = Date.now();
    const db = new DatabaseSync(DB_PATH);
    const setCitizen = db.prepare('UPDATE citizens SET level = ?, xp = ?, home_region_id = ?, region_id = ? WHERE id = ?');
    setCitizen.run(1, 0, 2, 2, meAdmin.citizen.id);
    setCitizen.run(10, 1000, 1, 1, meWarga.citizen.id);
    setCitizen.run(50, 90000, 1, 1, meBot.citizen.id);
    const partyId = db.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .get('Partai Bot', 'BOT', 'Konservatif', meWarga.citizen.id, 1, 'open', 0, now).id;
    const addMember = db.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?, ?, ?, ?, ?)');
    addMember.run(partyId, meBot.citizen.id, 'member', 1, now);
    addMember.run(partyId, meWarga.citizen.id, 'member', 1, now);

    // --- Ban bot ---
    r = await api(jarAdmin, '/api/admin/ban', { user_id: meBot.user.id, reason: 'Akun bot — farm emas share-link' });
    check('Ban bot_satu (API admin)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // --- (1) /api/stats: bot ter-ban hilang dari semua daftar publik ---
    const stats = (await api(jarWarga, '/api/stats', undefined, 'GET')).data;
    const topNames = (stats.topLevel || []).map((x) => x.username);
    check('(1a) topLevel: bot_satu TIDAK muncul walau level 50', !topNames.includes('bot_satu'), `top=${topNames.join(',')}`);
    check('(1b) topLevel: warga_satu jadi teratas', topNames[0] === 'warga_satu', `top=${topNames.join(',')}`);
    const full = (await api(jarWarga, '/api/stats?full=level', undefined, 'GET')).data;
    const fullNames = (full.fullList || []).map((x) => x.username);
    check('(1c) ?full=level: bot_satu TIDAK muncul', !fullNames.includes('bot_satu'), `n=${fullNames.length}`);
    check('(1d) ?full=level: warga_satu muncul', fullNames.includes('warga_satu'));
    const reg1 = (stats.topRegions || []).find((x) => Number(x.id) === 1);
    check('(1e) topRegions: wilayah 1 hanya 1 warga (bot tidak dihitung)', Number(reg1?.citizens) === 1, `citizens=${reg1?.citizens}`);
    const partyRow = (stats.topParties || []).find((x) => Number(x.id) === Number(partyId));
    check('(1f) topParties: partai hanya 1 anggota (bot tidak dihitung)', Number(partyRow?.members) === 1, `members=${partyRow?.members}`);

    // --- (4) Admin TETAP melihat akun ter-ban ---
    const players = (await api(jarAdmin, '/api/admin/players?q=bot_satu', undefined, 'GET')).data;
    const botRow = (players.players || []).find((x) => x.username === 'bot_satu');
    check('(4) /api/admin/players: admin tetap melihat bot_satu (is_banned)', !!botRow && botRow.is_banned === 1, `is_banned=${botRow?.is_banned}`);

    // --- (2) Blocklist admin: CRUD + penolakan registrasi/login ---
    const bl0 = (await api(jarAdmin, '/api/admin/blocklist', undefined, 'GET')).data;
    check('(2a) GET /api/admin/blocklist: awalnya kosong', Array.isArray(bl0.entries) && bl0.entries.length === 0, `n=${bl0.entries?.length}`);
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'ip', value: '203.0.113.60', note: 'farm bot' });
    check('(2b) Tambah blocklist IP 203.0.113.60', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'ip', value: '203.0.113.60', note: 'catatan baru' });
    check('(2c) Entri duplikat di-upsert (bukan error)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'ip', value: '10.0.0.1', note: 'privat' });
    check('(2d) IP privat ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'foo', value: 'x', note: '' });
    check('(2e) Kind tidak dikenal ditolak 400', r.status === 400, `status=${r.status}`);
    const bl1 = (await api(jarAdmin, '/api/admin/blocklist', undefined, 'GET')).data;
    const ipEntry = (bl1.entries || []).find((x) => x.kind === 'ip' && x.value === '203.0.113.60');
    check('(2f) GET blocklist menampilkan entri IP (catatan terbaru)', !!ipEntry && ipEntry.note === 'catatan baru', `note=${ipEntry?.note}`);
    r = await api(makeJar(), '/api/auth/register', { email: 'blocked1@bd2.local', password: 'rahasia123', username: 'blocked_satu' }, 'POST', { 'X-Forwarded-For': '203.0.113.60' });
    check('(2g) Registrasi dari IP blocklist ditolak 403', r.status === 403 && /diblokir/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'email', value: 'botmail@bd2.local', note: 'email bot' });
    check('(2h) Tambah blocklist email', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(makeJar(), '/api/auth/register', { email: 'botmail@bd2.local', password: 'rahasia123', username: 'blocked_dua' }, 'POST', { 'X-Forwarded-For': '203.0.113.61' });
    check('(2i) Registrasi dengan email blocklist ditolak 403', r.status === 403, `status=${r.status}`);
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'email_domain', value: 'spamdomain.test', note: 'domain bot' });
    check('(2j) Tambah blocklist domain email', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(makeJar(), '/api/auth/register', { email: 'siapa@spamdomain.test', password: 'rahasia123', username: 'blocked_tiga' }, 'POST', { 'X-Forwarded-For': '203.0.113.62' });
    check('(2k) Registrasi dengan domain blocklist ditolak 403', r.status === 403, `status=${r.status}`);
    // Login dari IP blocklist ditolak — akun bersih dulu dari IP lain.
    const jarClean = makeJar();
    r = await api(jarClean, '/api/auth/register', { email: 'bersih@bd2.local', password: 'rahasia123', username: 'warga_bersih', deviceId: 'dev-bd2-clean01' }, 'POST', { 'X-Forwarded-For': '203.0.113.61' });
    check('(2l) Daftar akun bersih (IP 203.0.113.61)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(makeJar(), '/api/auth/login', { email: 'bersih@bd2.local', password: 'rahasia123' }, 'POST', { 'X-Forwarded-For': '203.0.113.60' });
    check('(2m) Login dari IP blocklist ditolak 403', r.status === 403 && /diblokir/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
    r = await api(makeJar(), '/api/auth/login', { email: 'bersih@bd2.local', password: 'rahasia123' }, 'POST', { 'X-Forwarded-For': '203.0.113.61' });
    check('(2n) Login dari IP bersih tetap berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    // Hapus entri IP → registrasi dari IP itu bisa lagi.
    r = await api(jarAdmin, `/api/admin/blocklist/${ipEntry.id}/delete`, {});
    check('(2o) Hapus entri blocklist IP', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const bl2 = (await api(jarAdmin, '/api/admin/blocklist', undefined, 'GET')).data;
    check('(2p) GET blocklist: entri IP sudah hilang', !(bl2.entries || []).some((x) => x.kind === 'ip' && x.value === '203.0.113.60'));
    r = await api(makeJar(), '/api/auth/register', { email: 'bebas@bd2.local', password: 'rahasia123', username: 'warga_bebas' }, 'POST', { 'X-Forwarded-For': '203.0.113.60' });
    check('(2q) Registrasi dari IP yang sudah dihapus blocklist-nya berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // --- (3) Batas 5 akun AKTIF per IP yang di-allowlist ---
    r = await api(jarAdmin, '/api/admin/duplicates/allowlist', { kind: 'ip', value: '203.0.113.70', note: 'IP bersama (tes)' });
    check('(3a) Allowlist IP 203.0.113.70', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    let fiveOk = true;
    for (let i = 1; i <= 5; i++) {
      r = await api(makeJar(), '/api/auth/register', { email: `cap${i}@bd2.local`, password: 'rahasia123', username: `cap_satu_${i}`, deviceId: `dev-bd2-cap000${i}` }, 'POST', { 'X-Forwarded-For': '203.0.113.70' });
      if (!(r.status === 200 && r.data.ok)) { fiveOk = false; console.log(`    akun cap ke-${i} gagal: status=${r.status} ${r.data.error || ''}`); }
    }
    check('(3b) 5 pendaftaran dari IP allowlist berhasil', fiveOk);
    r = await api(makeJar(), '/api/auth/register', { email: 'cap6@bd2.local', password: 'rahasia123', username: 'cap_satu_6', deviceId: 'dev-bd2-cap0006' }, 'POST', { 'X-Forwarded-For': '203.0.113.70' });
    check('(3c) Pendaftaran ke-6 dari IP allowlist ditolak 403 (maks 5)', r.status === 403 && /maks 5/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);

    // --- (5) UI: panel blocklist + #/stats tanpa bot ---
    r = await api(jarAdmin, '/api/admin/blocklist', { kind: 'ip', value: '203.0.113.80', note: 'cek UI' });
    check('(5a) Tambah entri blocklist untuk cek UI', r.status === 200 && r.data.ok, `status=${r.status}`);
    dom = await bootDom(BASE + '/#/admin/duplicates', jarAdmin);
    await goto(dom, '#/admin/duplicates');
    const dupText = dom.window.document.body.textContent || '';
    check('(5b) UI #/admin/duplicates: panel DAFTAR BLOKIR tampil', dupText.includes('DAFTAR BLOKIR (BLOCKLIST)'));
    check('(5c) UI #/admin/duplicates: entri 203.0.113.80 tampil', dupText.includes('203.0.113.80'));
    dom2 = await bootDom(BASE + '/#/stats', jarWarga);
    await goto(dom2, '#/stats');
    const statsText = dom2.window.document.body.textContent || '';
    check('(5d) UI #/stats: nama bot_satu TIDAK tampil', !statsText.includes('bot_satu'));
    check('(5e) UI #/stats: daftar LEVEL TERTINGGI tampil', statsText.includes('LEVEL TERTINGGI'));
  } catch (e) {
    failed++;
    console.log(`  ✗ EXCEPTION: ${e?.message || e}`);
    console.log(e?.stack || '');
  } finally {
    try { dom?.window?.close(); } catch {}
    try { dom2?.window?.close(); } catch {}
    stop();
  }
  console.log(`\n[bot-defense-2-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
