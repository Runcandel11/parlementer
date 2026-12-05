// Parlementer — tes DOM Admin + agen CS tidak masuk peringkat v6.0.27/v7.0.7 (jsdom + server sungguhan).
// Membuktikan di API + UI (bukan cuma salah satu):
//   (1) /api/stats: topLevel, ?full=level — admin DAN
//       agen CS TIDAK muncul walau nilainya paling tinggi; pemain biasa
//       tetap tampil berurutan. (v8.0.11: topOnline + inactive DIHAPUS dari
//       /api/stats — panel PALING AKTIF + LAMA TIDAK AKTIF dihapus dari #/stats.)
//   (2) /api/census: keenam daftar (terkaya, terkuat, pers, begadang,
//       pekerja, pedagang) — admin DAN agen CS TIDAK muncul.
//   (3) /api/press/league: jurnalis + koran — artikel/koran milik admin
//       TIDAK muncul.
//   (4) /api/wars/:id: pejuang 20 teratas — admin TIDAK muncul walau
//       damage-nya paling besar; agen CS juga TIDAK muncul.
//   (5) Yang SENGAJA tidak berubah: profil admin + profil agen CS tetap
//       bisa dibuka; panel admin /api/admin/players tetap menampilkan
//       admin + agen CS (analitik internal).
//   (6) UI: halaman #/stats + #/census tidak menampilkan nama admin maupun
//       nama agen CS.
// Dua admin dipakai: adm_satu (nilai tertinggi + terakhir online —
// membuktikan topLevel/full/census/league/fighters) dan adm_dua
// (last_seen_at = 0).
// Jalankan: node test/admin-leaderboard-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3489);
const DB_PATH = testDbPath('/tmp/parlementer-admin-leaderboard-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.43';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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

  console.log('[admin-leaderboard-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'admin-leaderboard-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'admin-leaderboard-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.43', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftarkan 5 akun: 2 admin, 1 agen CS, 2 pemain biasa ---
    const jarA1 = makeJar();
    const jarA2 = makeJar();
    const jarCS = makeJar();
    const jarW1 = makeJar();
    const jarW2 = makeJar();
    let r = await api(jarA1, '/api/auth/register', { email: 'admin1@albdom.local', password: 'rahasia123', username: 'adm_satu', admin_code: 'admin-leaderboard-dom-bootstrap' });
    check('Daftar admin adm_satu (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA2, '/api/auth/register', { email: 'admin2@albdom.local', password: 'rahasia123', username: 'adm_dua', admin_code: 'admin-leaderboard-dom-bootstrap' });
    check('Daftar admin adm_dua (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarCS, '/api/auth/register', { email: 'cs@albdom.local', password: 'rahasia123', username: 'cs_angel' });
    check('Daftar cs_angel (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarW1, '/api/auth/register', { email: 'w1@albdom.local', password: 'rahasia123', username: 'warga_satu' });
    check('Daftar warga_satu (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarW2, '/api/auth/register', { email: 'w2@albdom.local', password: 'rahasia123', username: 'warga_dua' });
    check('Daftar warga_dua (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // Ambil id warga + id user tiap akun (sebelum seeding — /api/me punya
    // heartbeat yang menyentuh last_seen_at, jadi semua /api/me di sini).
    const meOf = async (jar) => (await api(jar, '/api/me', undefined, 'GET')).data;
    const meA1 = await meOf(jarA1);
    const meA2 = await meOf(jarA2);
    const meCS = await meOf(jarCS);
    const meW1 = await meOf(jarW1);
    const meW2 = await meOf(jarW2);
    check('adm_satu: /api/me mengirim is_admin', meA1.user.is_admin === true, `is_admin=${meA1.user.is_admin}`);
    check('adm_dua: /api/me mengirim is_admin', meA2.user.is_admin === true, `is_admin=${meA2.user.is_admin}`);
    check('cs_angel: bukan admin', meCS.user.is_admin === false, `is_admin=${meCS.user.is_admin}`);

    // --- Seed langsung ke DB: admin dibuat PALING TINGGI di semua ukuran ---
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const db = new DatabaseSync(DB_PATH);
    const setCitizen = db.prepare('UPDATE citizens SET level = ?, xp = ?, gold = ?, usd = ?, attr_str = ?, total_damage = ?, shifts = ?, trades_completed = ?, last_seen_at = ? WHERE id = ?');
    setCitizen.run(50, 90000, 900000, 900000, 99, 99999, 900, 900, now, meA1.citizen.id);
    // adm_dua: tidak pernah terlihat online (last_seen_at 0) — kandidat #1
    // daftar "Lama Tidak Aktif" bila tidak difilter.
    setCitizen.run(1, 0, 50, 500, 0, 0, 0, 0, 0, meA2.citizen.id);
    setCitizen.run(20, 5000, 5000, 5000, 50, 500, 100, 50, now - 3600 * 1000, meCS.citizen.id);
    setCitizen.run(10, 1000, 1000, 1000, 20, 100, 50, 20, now - 2 * 3600 * 1000, meW1.citizen.id);
    setCitizen.run(5, 500, 500, 500, 10, 50, 10, 5, now - 8 * DAY, meW2.citizen.id);
    db.prepare('UPDATE users SET is_cs_agent = 1 WHERE id = ?').run(meCS.user.id);
    // Pesan begadang (jam 02:30 UTC — masuk jendela 00:00–04:59 di semua
    // dialek SQL; tanggalnya sembarang karena query hanya menyaring jam).
    const NIGHT_TS = Date.UTC(2026, 0, 5, 2, 30, 0);
    const insMsg = db.prepare('INSERT INTO chat_messages (citizen_id, room, content, created_at) VALUES (?, ?, ?, ?)');
    for (let i = 0; i < 5; i++) insMsg.run(meA1.citizen.id, 'global', 'begadang admin ' + i, NIGHT_TS);
    for (let i = 0; i < 3; i++) insMsg.run(meCS.citizen.id, 'global', 'begadang cs ' + i, NIGHT_TS);
    for (let i = 0; i < 2; i++) insMsg.run(meW1.citizen.id, 'global', 'begadang w1 ' + i, NIGHT_TS);
    // Pers: koran + artikel milik admin (skor jauh lebih tinggi) vs warga.
    const paperAdmin = db.prepare("INSERT INTO newspapers (owner_id, name, created_at) VALUES (?, ?, ?) RETURNING id").get(meA1.citizen.id, 'Koran Admin', now).id;
    const paperWarga = db.prepare("INSERT INTO newspapers (owner_id, name, created_at) VALUES (?, ?, ?) RETURNING id").get(meW1.citizen.id, 'Koran Warga', now).id;
    const insArt = db.prepare('INSERT INTO articles (newspaper_id, author_id, title, content, topic, views, likes, dislikes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    insArt.run(paperAdmin, meA1.citizen.id, 'Berita Admin', 'Isi berita admin.', 'Pengumuman', 10000, 500, 0, now);
    insArt.run(paperWarga, meW1.citizen.id, 'Berita Warga', 'Isi berita warga.', 'Pengumuman', 100, 5, 0, now);
    // Perang: admin damage paling besar.
    const warId = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, status, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id").get('Perang Uji', 1, 'Penyerang', 'Pembela', 'active', now + DAY, now).id;
    const insAtk = db.prepare('INSERT INTO war_attacks (war_id, citizen_id, side, damage, ammo, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    insAtk.run(warId, meA1.citizen.id, 'attacker', 9999, 'Senjata', now);
    insAtk.run(warId, meCS.citizen.id, 'attacker', 500, 'Senjata', now);
    insAtk.run(warId, meW1.citizen.id, 'defender', 100, 'Senjata', now);
    db.close();

    const names = (rows) => (rows || []).map((x) => x.username);

    // --- (1) /api/stats ---
    r = await api(jarW1, '/api/stats', undefined, 'GET');
    check('GET /api/stats: 200', r.status === 200, `status=${r.status}`);
    check('stats topLevel: admin + CS absen, urutan w1 > w2',
      JSON.stringify(names(r.data.topLevel)) === JSON.stringify(['warga_satu', 'warga_dua']),
      `topLevel=${names(r.data.topLevel).join(',')}`);
    // (v8.0.11) Panel PALING AKTIF + LAMA TIDAK AKTIF dihapus dari #/stats
    // (perintah pemilik 4 Des 2026): /api/stats tidak lagi mengembalikan
    // topOnline/inactive.
    check('stats: topOnline + inactive sudah tidak dikembalikan API',
      r.data.topOnline === undefined && r.data.inactive === undefined,
      `topOnline=${r.data.topOnline} inactive=${r.data.inactive}`);
    r = await api(jarW1, '/api/stats?full=level', undefined, 'GET');
    check('stats ?full=level: kedua admin + CS absen, urutan w1 > w2',
      JSON.stringify(names(r.data.fullList)) === JSON.stringify(['warga_satu', 'warga_dua']),
      `full=${names(r.data.fullList).join(',')}`);

    // --- (2) /api/census (keenam daftar) ---
    r = await api(jarW1, '/api/census', undefined, 'GET');
    check('GET /api/census: 200', r.status === 200, `status=${r.status}`);
    const noAdmin = (rows) => !(rows || []).some((x) => x.username === 'adm_satu' || x.username === 'adm_dua');
    const noHidden = (rows) => !(rows || []).some((x) => x.username === 'adm_satu' || x.username === 'adm_dua' || x.username === 'cs_angel');
    check('census richest: admin + CS absen, warga_satu pertama',
      noHidden(r.data.richest) && r.data.richest[0]?.username === 'warga_satu',
      `richest=${names(r.data.richest).join(',')}`);
    check('census strongest: admin + CS absen, warga_satu pertama',
      noHidden(r.data.strongest) && r.data.strongest[0]?.username === 'warga_satu',
      `strongest=${names(r.data.strongest).join(',')}`);
    check('census press: admin absen, hanya warga_satu (punya artikel)',
      noAdmin(r.data.press) && JSON.stringify(names(r.data.press)) === JSON.stringify(['warga_satu']),
      `press=${names(r.data.press).join(',')}`);
    check('census nightOwls: admin + CS absen, hanya warga_satu',
      noHidden(r.data.nightOwls) && JSON.stringify(names(r.data.nightOwls)) === JSON.stringify(['warga_satu']),
      `nightOwls=${names(r.data.nightOwls).join(',')}`);
    check('census workers: admin + CS absen, warga_satu pertama',
      noHidden(r.data.workers) && r.data.workers[0]?.username === 'warga_satu',
      `workers=${names(r.data.workers).join(',')}`);
    check('census traders: admin + CS absen, warga_satu pertama',
      noHidden(r.data.traders) && r.data.traders[0]?.username === 'warga_satu',
      `traders=${names(r.data.traders).join(',')}`);

    // --- (3) /api/press/league ---
    r = await api(jarW1, '/api/press/league', undefined, 'GET');
    check('GET /api/press/league: 200', r.status === 200, `status=${r.status}`);
    check('league journalists: admin absen, hanya warga_satu',
      noAdmin(r.data.journalists) && JSON.stringify(names(r.data.journalists)) === JSON.stringify(['warga_satu']),
      `journalists=${names(r.data.journalists).join(',')}`);
    check('league papers: koran milik admin absen, hanya Koran Warga',
      JSON.stringify((r.data.papers || []).map((p) => p.name)) === JSON.stringify(['Koran Warga']),
      `papers=${(r.data.papers || []).map((p) => p.name).join(',')}`);

    // --- (4) /api/wars/:id (pejuang) ---
    r = await api(jarW1, '/api/wars/' + warId, undefined, 'GET');
    check('GET /api/wars/:id: 200', r.status === 200, `status=${r.status}`);
    check('war fighters: admin + CS absen, hanya warga_satu',
      noHidden(r.data.fighters) && JSON.stringify(names(r.data.fighters)) === JSON.stringify(['warga_satu']),
      `fighters=${names(r.data.fighters).join(',')}`);

    // --- (5) Yang sengaja TIDAK berubah ---
    r = await api(jarW1, '/api/profile/adm_satu', undefined, 'GET');
    check('Profil admin tetap bisa dibuka (bukan 404)', r.status === 200, `status=${r.status}`);
    r = await api(jarW1, '/api/profile/cs_angel', undefined, 'GET');
    check('Profil agen CS tetap bisa dibuka (bukan 404)', r.status === 200, `status=${r.status}`);
    r = await api(jarA1, '/api/admin/players', undefined, 'GET');
    check('Panel admin /api/admin/players tetap menampilkan kedua admin + agen CS',
      r.status === 200 && (r.data.players || []).some((p) => p.username === 'adm_satu') && (r.data.players || []).some((p) => p.username === 'adm_dua') && (r.data.players || []).some((p) => p.username === 'cs_angel'),
      `total=${r.data.total}`);

    // --- (6) UI: #/stats + #/census tanpa nama admin ---
    dom = await bootDom(BASE + '/#/stats', jarW1);
    let { document } = dom.window;
    let statsText = document.querySelector('#page')?.textContent || '';
    check('#/stats: menampilkan warga_satu',
      statsText.includes('warga_satu'));
    check('#/stats: TIDAK menampilkan adm_satu / adm_dua / cs_angel',
      !statsText.includes('adm_satu') && !statsText.includes('adm_dua') && !statsText.includes('cs_angel'));
    await goto(dom, '#/census');
    const censusText = document.querySelector('#page')?.textContent || '';
    check('#/census: menampilkan warga_satu',
      censusText.includes('warga_satu'));
    check('#/census: TIDAK menampilkan adm_satu / adm_dua / cs_angel',
      !censusText.includes('adm_satu') && !censusText.includes('adm_dua') && !censusText.includes('cs_angel'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[admin-leaderboard-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[admin-leaderboard-dom] ERROR:', e); process.exit(1); });
