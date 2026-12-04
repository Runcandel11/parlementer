// Parlementer — tes DOM jam + detik di daftar klik ambassador (v6.0.35).
// Perintah pemilik 29 Nov 2026 13:56 WIB (screenshot HP): baris KLIK
// TERAKHIR hanya menampilkan tanggal ("29 NOV 2026") tanpa jam — harus
// "29 NOV 2026 · 13:42:07" (tanggal sama + HH:MM:SS WIB).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 7.0.3;
//   (2) API TIDAK berubah: GET /api/admin/ambassadors tetap mengembalikan
//       timestamp mentah (lastClickAt + recentClicks[].createdAt, ms epoch)
//       — yang diperbaiki hanya format tampilannya di klien;
//   (3) panel #/admin/roles: baris KLIK TERAKHIR menampilkan tanggal +
//       jam lengkap "29 Nov 2026 · 13:42:07" (klik valid) dan
//       "29 Nov 2026 · 09:05:33" (klik tidak valid, alasan bot-ua);
//   (4) baris "Klik terakhir" per ambassador juga menampilkan jam lengkap;
//   (5) chip valid/tidak-valid + alasan tidak berubah.
// Jalankan: node test/ambclick-time-dom.js  (atau: npm run test:ambclick-time)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3503);
const DB_PATH = testDbPath('/tmp/parlementer-ambclick-time-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.41';
// Klik pada waktu TETAP (bukan Date.now) supaya string yang diharapkan
// bisa ditulis eksplisit: 29 Nov 2026 · 13:42:07 dan 29 Nov 2026 · 09:05:33.
const CLICK_VALID_AT = Date.parse('2026-11-29T13:42:07+07:00');
const CLICK_BOT_AT = Date.parse('2026-11-29T09:05:33+07:00');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
function makeJar(base) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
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

async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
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
// Teks satu panel admin berdasarkan judul h3-nya (mis. 'KLIK TERAKHIR').
const panelText = (document, heading) => {
  const panel = [...document.querySelectorAll('#page .panel')].find((p) =>
    (p.querySelector('h3')?.textContent || '').includes(heading));
  return panel ? panel.textContent : '';
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ambclick-time-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ambclick-time-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'ambclick-time-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.41', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarADM = makeJar(BASE);
    let r = await api(jarADM, '/api/auth/register', { email: 'admin@ambclick.local', password: 'rahasia123', username: 'ac_admin', admin_code: 'ambclick-time-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const jarA = makeJar(BASE);
    r = await api(jarA, '/api/auth/register', { email: 'amb@ambclick.local', password: 'rahasia123', username: 'amb_click' });
    check('Daftar ambassador (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const aUserId = (await api(jarA, '/api/me', undefined, 'GET')).data.user.id;
    r = await api(jarADM, '/api/admin/roles', { user_id: aUserId, role: 'ambassador', grant: true });
    check('Admin jadikan ambassador', r.status === 200 && r.data.granted === true, `status=${r.status}`);

    // Citizen id ambassador (dari agregat admin) untuk sisip klik manual.
    r = await api(jarADM, '/api/admin/ambassadors', undefined, 'GET');
    const ambRow0 = (r.data.ambassadors || []).find((a) => a.username === 'amb_click');
    check('GET /api/admin/ambassadors: 1 ambassador, belum ada klik', r.status === 200 && r.data.ambassadors.length === 1 && ambRow0 && ambRow0.lastClickAt === null, `n=${r.data.ambassadors?.length} lastClickAt=${ambRow0?.lastClickAt}`);
    const citizenId = ambRow0.citizenId;

    // Sisip 2 klik pada WAKTU TETAP langsung ke DB (server tidak mengubah
    // created_at saat mencatat klik, jadi sisip manual = data yang sama
    // seperti bila klik sungguhan terjadi pada jam itu).
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare('INSERT INTO ambassador_clicks (citizen_id, ip_hash, day, valid, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run(citizenId, 'testhash-bot', '2026-11-29', 0, 'bot-ua', CLICK_BOT_AT);
    ins.run(citizenId, 'testhash-valid', '2026-11-29', 1, null, CLICK_VALID_AT);
    db.close();

    // (2) API TIDAK berubah: timestamp mentah tetap dikembalikan.
    r = await api(jarADM, '/api/admin/ambassadors', undefined, 'GET');
    const ambRow = (r.data.ambassadors || []).find((a) => a.username === 'amb_click');
    check('API: lastClickAt = timestamp mentah klik terakhir (ms epoch)', ambRow && ambRow.lastClickAt === CLICK_VALID_AT, `lastClickAt=${ambRow?.lastClickAt} expected=${CLICK_VALID_AT}`);
    check('API: lastClickValid true + alasan null (klik terakhir valid)', ambRow && ambRow.lastClickValid === true && ambRow.lastClickReason === null, `valid=${ambRow?.lastClickValid} reason=${ambRow?.lastClickReason}`);
    const recent = r.data.recentClicks || [];
    check('API: recentClicks[0] = klik valid 13:42:07 (terbaru dulu)', recent[0] && recent[0].createdAt === CLICK_VALID_AT && recent[0].valid === true, `createdAt=${recent[0]?.createdAt}`);
    check('API: recentClicks[1] = klik bot-ua 09:05:33', recent[1] && recent[1].createdAt === CLICK_BOT_AT && recent[1].valid === false && recent[1].reason === 'bot-ua', `createdAt=${recent[1]?.createdAt} reason=${recent[1]?.reason}`);

    // --- DOM: panel admin #/admin/roles ---
    dom = await bootDom(BASE + '/#/admin/roles', jarADM, BASE);
    const { document } = dom.window;

    const recentTxt = panelText(document, 'KLIK TERAKHIR');
    check('Panel KLIK TERAKHIR tampil', recentTxt.length > 0, recentTxt.slice(0, 80));
    // (3) Jam lengkap tampil di daftar klik.
    check('Daftar klik: klik valid menampilkan "29 Nov 2026 · 13:42:07"', recentTxt.includes('29 Nov 2026 · 13:42:07'), recentTxt.slice(0, 200));
    check('Daftar klik: klik bot menampilkan "29 Nov 2026 · 09:05:33"', recentTxt.includes('29 Nov 2026 · 09:05:33'), recentTxt.slice(0, 300));
    check('Daftar klik: TIDAK ada lagi baris tanggal saja (tanpa jam)', !/29 Nov 2026(?!\s*·\s*\d{2}:\d{2}:\d{2})/.test(recentTxt), recentTxt.slice(0, 300));
    // (5) Chip + alasan tidak berubah.
    check('Daftar klik: chip ✅ valid tetap ada', recentTxt.includes('✅ valid'), recentTxt.slice(0, 300));
    check('Daftar klik: chip ❌ tidak valid (bot-ua) tetap ada', recentTxt.includes('❌ tidak valid (bot-ua)'), recentTxt.slice(0, 300));

    const summaryTxt = panelText(document, 'RINGKASAN PER AMBASSADOR');
    check('Panel RINGKASAN PER AMBASSADOR tampil', summaryTxt.length > 0, summaryTxt.slice(0, 80));
    // (4) Klik terakhir per ambassador juga berjam.
    check('Ringkasan ambassador: "Klik terakhir" menampilkan "29 Nov 2026 · 13:42:07"', summaryTxt.includes('29 Nov 2026 · 13:42:07'), summaryTxt.slice(0, 400));
    check('Ringkasan ambassador: chip ✅ valid pada klik terakhir', summaryTxt.includes('✅ valid'), summaryTxt.slice(0, 400));
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[ambclick-time-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
