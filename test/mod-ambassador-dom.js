// Parlementer — tes DOM Moderator & Brand Ambassador v6.0.28 (jsdom + server sungguhan).
// Membuktikan di API + UI:
//   (1) Peran: admin beri/cabut Moderator & Ambassador; non-admin 403;
//       moderator tidak bisa memberi peran; peran tidak bisa diberikan ke admin.
//   (2) Antrean moderator: usulan ban TIDAK langsung jalan sebelum approve +
//       jalan setelah approve; draf pengumuman tidak terbit sebelum approve;
//       tolak = tidak ada efek.
//   (3) Tiket: moderator balas SARAN langsung; balas kritik langsung 400;
//       kritik lewat antrean + terbit setelah approve.
//   (4) Ambassador: klik valid +Rp10; klik kedua IP sama < 5 detik invalid
//       (terlalu-cepat); UA bot invalid; klik valid kedua IP sama di hari
//       yang sama invalid (duplikat-hari-ini); IP berbeda valid; 11 klik
//       1 IP dalam 1 jam → klik ke-11 invalid (rate-limit); non-ambassador +0.
//   (5) Penarikan: buat request + link WhatsApp benar; admin bayar potong
//       saldo; tolak tidak potong; melebihi saldo 400.
//   (6) UI: tab "Moderator & Ambassador" di #/admin; kotak masuk moderator;
//       kartu ambassador di #/share.
// Jalankan: node test/mod-ambassador-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3496);
const DB_PATH = testDbPath('/tmp/parlementer-mod-ambassador-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.25';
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
// Klik link share tanpa sesi (anonim): IP + UA eksplisit, jangan ikuti redirect.
async function clickShare(code, ip, ua) {
  const res = await fetch(BASE + '/s/' + code, { redirect: 'manual', headers: { 'X-Forwarded-For': ip, 'User-Agent': ua } });
  return res.status;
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

  console.log('[mod-ambassador-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'mod-ambassador-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'mod-ambassador-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.25', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarADM = makeJar();
    const jarM = makeJar();
    const jarA = makeJar();
    const jarT = makeJar();
    const jarB = makeJar();
    let r = await api(jarADM, '/api/auth/register', { email: 'admin@madom.local', password: 'rahasia123', username: 'ma_admin', admin_code: 'mod-ambassador-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    r = await api(jarM, '/api/auth/register', { email: 'mod@madom.local', password: 'rahasia123', username: 'ma_mod' });
    check('Daftar calon moderator (API)', r.status === 200 && r.data.ok);
    r = await api(jarA, '/api/auth/register', { email: 'amb@madom.local', password: 'rahasia123', username: 'ma_amb' });
    check('Daftar calon ambassador (API)', r.status === 200 && r.data.ok);
    r = await api(jarT, '/api/auth/register', { email: 'target@madom.local', password: 'rahasia123', username: 'ma_target' });
    check('Daftar pemain target ban (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'biasa@madom.local', password: 'rahasia123', username: 'ma_biasa' });
    check('Daftar pemain biasa (API)', r.status === 200 && r.data.ok);
    const meADM = (await api(jarADM, '/api/me', undefined, 'GET')).data;
    const meM = (await api(jarM, '/api/me', undefined, 'GET')).data;
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const meT = (await api(jarT, '/api/me', undefined, 'GET')).data;
    const mUserId = meM.user.id;
    const aUserId = meA.user.id;
    const tUserId = meT.user.id;
    const aCitizenId = meA.citizen.id;

    // --- (1) Peran ---
    r = await api(jarB, '/api/admin/roles', { user_id: mUserId, role: 'moderator', grant: true });
    check('Pemain biasa beri peran → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: mUserId, role: 'ketua', grant: true });
    check('Peran tidak dikenal → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: 999999, role: 'moderator', grant: true });
    check('Beri peran ke pemain tak dikenal → 404', r.status === 404, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: meADM.user.id, role: 'moderator', grant: true });
    check('Beri peran ke akun admin → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: mUserId, role: 'moderator', grant: true });
    check('Admin jadikan moderator', r.status === 200 && r.data.granted === true, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: aUserId, role: 'ambassador', grant: true });
    check('Admin jadikan ambassador', r.status === 200 && r.data.granted === true, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: mUserId, role: 'moderator', grant: true });
    check('Beri peran yang sudah dimiliki → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarM, '/api/me', undefined, 'GET');
    check('/api/me moderator: is_moderator true', r.data.user.is_moderator === true, `is_moderator=${r.data.user.is_moderator}`);
    r = await api(jarA, '/api/me', undefined, 'GET');
    check('/api/me ambassador: is_brand_ambassador true', r.data.user.is_brand_ambassador === true, `is_brand_ambassador=${r.data.user.is_brand_ambassador}`);
    r = await api(jarM, '/api/admin/roles', { user_id: aUserId, role: 'moderator', grant: true });
    check('Moderator memberi peran → 403 (bukan admin)', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/roles', undefined, 'GET');
    check('GET /api/admin/roles: 1 moderator + 1 ambassador', r.status === 200 && r.data.moderators.length === 1 && r.data.ambassadors.length === 1, `mod=${r.data.moderators?.length} amb=${r.data.ambassadors?.length}`);

    // --- (2) Antrean moderator: usulan ban ---
    r = await api(jarM, '/api/mod/request', { type: 'ban', target_user_id: tUserId, body: 'Spam di chat global' });
    check('Moderator usulkan ban → pending', r.status === 200 && !!r.data.id, `status=${r.status} id=${r.data.id}`);
    const banReqId = r.data.id;
    r = await api(jarT, '/api/me', undefined, 'GET');
    check('Target BELUM dibanned sebelum approve', r.data.user.is_banned === false, `is_banned=${r.data.user.is_banned}`);
    r = await api(jarM, '/api/mod/request', { type: 'ban', target_user_id: meADM.user.id, body: 'Coba ban admin' });
    check('Usulan ban admin → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarB, '/api/mod/request', { type: 'ban', target_user_id: tUserId, body: 'Bukan moderator' });
    check('Pemain biasa usulkan ban → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/mod-requests?status=pending', undefined, 'GET');
    check('Admin lihat antrean: 1 pending', r.status === 200 && r.data.requests.length === 1, `n=${r.data.requests?.length}`);
    r = await api(jarM, '/api/admin/mod-requests?status=pending', undefined, 'GET');
    check('Moderator lihat antrean admin → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/mod-requests/' + banReqId + '/decision', { decision: 'approve' });
    check('Admin setujui usulan ban', r.status === 200 && r.data.decision === 'approve', `status=${r.status}`);
    r = await api(jarADM, '/api/admin/players?q=ma_target', undefined, 'GET');
    check('Target SUDAH dibanned setelah approve', (r.data.players || [])[0]?.is_banned === 1, `is_banned=${(r.data.players || [])[0]?.is_banned}`);
    r = await api(jarADM, '/api/admin/mod-requests/' + banReqId + '/decision', { decision: 'approve' });
    check('Putuskan usulan yang sudah diputus → 400', r.status === 400, `status=${r.status}`);

    // --- (2b) Draf pengumuman: tolak = tidak terbit; setuju = terbit ---
    const annBefore = (await api(jarADM, '/api/announcements', undefined, 'GET')).data.announcements.length;
    r = await api(jarM, '/api/mod/request', { type: 'announcement', title: 'Draf Tolak', body: 'Isi draf yang ditolak.' });
    check('Moderator ajukan draf pengumuman', r.status === 200 && !!r.data.id, `status=${r.status}`);
    const draftRejectId = r.data.id;
    r = await api(jarM, '/api/mod/request', { type: 'announcement', title: 'Draf Terbit', body: 'Isi draf yang disetujui.' });
    check('Moderator ajukan draf kedua', r.status === 200 && !!r.data.id, `status=${r.status}`);
    const draftApproveId = r.data.id;
    let annNow = (await api(jarADM, '/api/announcements', undefined, 'GET')).data.announcements.length;
    check('Draf BELUM terbit sebelum approve', annNow === annBefore, `n=${annNow}`);
    r = await api(jarADM, '/api/admin/mod-requests/' + draftRejectId + '/decision', { decision: 'reject', note: 'Belum waktunya' });
    check('Admin tolak draf pertama', r.status === 200 && r.data.decision === 'reject', `status=${r.status}`);
    annNow = (await api(jarADM, '/api/announcements', undefined, 'GET')).data.announcements.length;
    check('Draf ditolak: tetap tidak terbit', annNow === annBefore, `n=${annNow}`);
    r = await api(jarADM, '/api/admin/mod-requests/' + draftApproveId + '/decision', { decision: 'approve' });
    check('Admin setujui draf kedua', r.status === 200, `status=${r.status}`);
    annNow = (await api(jarADM, '/api/announcements', undefined, 'GET')).data.announcements.length;
    check('Draf disetujui: pengumuman terbit', annNow === annBefore + 1, `n=${annNow}`);

    // --- (3) Tiket: saran langsung, kritik via antrean ---
    r = await api(jarB, '/api/support', { type: 'Saran', topic: 'Hal lain', details: 'Tambahkan mode malam di peta, biar seru.' });
    check('Pemain biasa kirim saran', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/support', { type: 'Kritik', topic: 'Hal lain', details: 'Harga pasar terlalu mahal untuk pemula.' });
    check('Pemain biasa kirim kritik (jenis baru)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const tickets = (await api(jarADM, '/api/admin/tickets', undefined, 'GET')).data.tickets;
    const saran = tickets.find((t) => t.type === 'Saran');
    const kritik = tickets.find((t) => t.type === 'Kritik');
    check('Tiket saran + kritik tercatat', !!saran && !!kritik, `saran=${!!saran} kritik=${!!kritik}`);
    r = await api(jarM, '/api/mod/tickets/' + kritik.id + '/reply', { text: 'Terima kasih, kami tampung.' });
    check('Moderator balas kritik LANGSUNG → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarM, '/api/mod/tickets/' + saran.id + '/reply', { text: 'Ide bagus, diteruskan ke tim!' });
    check('Moderator balas saran langsung → 200', r.status === 200 && r.data.ok, `status=${r.status}`);
    let ticketsAfter = (await api(jarADM, '/api/admin/tickets', undefined, 'GET')).data.tickets;
    check('Tiket saran jadi dibaca setelah dibalas', ticketsAfter.find((t) => t.id === saran.id)?.status === 'dibaca');
    r = await api(jarM, '/api/mod/request', { type: 'critic_reply', ticket_id: kritik.id, body: 'Kami turunkan harga pasar pemula minggu depan.' });
    check('Moderator ajukan balasan kritik', r.status === 200 && !!r.data.id, `status=${r.status}`);
    const criticReqId = r.data.id;
    ticketsAfter = (await api(jarADM, '/api/admin/tickets', undefined, 'GET')).data.tickets;
    check('Tiket kritik MASIH baru sebelum approve', ticketsAfter.find((t) => t.id === kritik.id)?.status === 'baru');
    r = await api(jarM, '/api/mod/request', { type: 'critic_reply', ticket_id: saran.id, body: 'Salah jalur.' });
    check('Balasan kritik untuk tiket SARAN → 400 (balas langsung saja)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/mod-requests/' + criticReqId + '/decision', { decision: 'approve' });
    check('Admin setujui balasan kritik', r.status === 200, `status=${r.status}`);
    ticketsAfter = (await api(jarADM, '/api/admin/tickets', undefined, 'GET')).data.tickets;
    check('Tiket kritik jadi dibaca setelah approve', ticketsAfter.find((t) => t.id === kritik.id)?.status === 'dibaca');

    // --- (4) Ambassador: klik + anti-bot ---
    r = await api(jarA, '/api/share', undefined, 'GET');
    check('Ambassador punya link share', r.status === 200 && !!r.data.code, `code=${r.data.code}`);
    check('GET /api/share ambassador: saldo Rp0 awal', r.data.ambassador && r.data.ambassador.rp === 0, `rp=${r.data.ambassador?.rp}`);
    const code = r.data.code;
    const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36';
    let st = await clickShare(code, '203.0.113.1', UA);
    check('Klik 1 IP 203.0.113.1 (UA manusia) → redirect', st === 302, `status=${st}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Klik valid pertama: saldo Rp10', r.data.balanceRp === 10 && r.data.clicksValid === 1, `rp=${r.data.balanceRp} valid=${r.data.clicksValid}`);
    st = await clickShare(code, '203.0.113.1', UA);
    check('Klik 2 IP sama < 5 detik → redirect (tetap dicatat)', st === 302, `status=${st}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Klik terlalu-cepat: saldo tetap Rp10', r.data.balanceRp === 10 && r.data.clicksInvalid === 1, `rp=${r.data.balanceRp} invalid=${r.data.clicksInvalid}`);
    st = await clickShare(code, '203.0.113.2', 'Googlebot/2.1 (+http://www.google.com/bot.html)');
    check('Klik UA bot (IP baru) → redirect (tetap dicatat)', st === 302, `status=${st}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Klik bot: saldo tetap Rp10', r.data.balanceRp === 10 && r.data.clicksInvalid === 2, `rp=${r.data.balanceRp} invalid=${r.data.clicksInvalid}`);
    st = await clickShare(code, '203.0.113.2', '');
    check('Klik UA kosong → redirect (tetap dicatat)', st === 302, `status=${st}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Klik UA kosong: saldo tetap Rp10', r.data.balanceRp === 10 && r.data.clicksInvalid === 3, `rp=${r.data.balanceRp} invalid=${r.data.clicksInvalid}`);
    await sleep(5100);
    st = await clickShare(code, '203.0.113.1', UA);
    check('Klik IP sama setelah > 5 detik (hari sama) → redirect', st === 302, `status=${st}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Klik valid kedua IP sama di hari sama: invalid duplikat, saldo tetap Rp10', r.data.balanceRp === 10 && r.data.clicksInvalid === 4, `rp=${r.data.balanceRp} invalid=${r.data.clicksInvalid}`);
    st = await clickShare(code, '203.0.113.4', UA);
    check('Klik IP berbeda → redirect', st === 302, `status=${st}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Klik IP berbeda: valid, saldo Rp20', r.data.balanceRp === 20 && r.data.clicksValid === 2, `rp=${r.data.balanceRp} valid=${r.data.clicksValid}`);
    // Rate-limit: 11 klik 1 IP dalam 1 jam → klik ke-11 invalid 'rate-limit'.
    for (let i = 0; i < 11; i++) await clickShare(code, '203.0.113.5', UA);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('11 klik 1 IP: hanya 1 valid (sisanya invalid)', r.data.clicksValid === 3 && r.data.clicksInvalid === 14, `valid=${r.data.clicksValid} invalid=${r.data.clicksInvalid}`);
    const db = new DatabaseSync(DB_PATH);
    const reasons = db.prepare("SELECT reason FROM ambassador_clicks WHERE citizen_id = ? ORDER BY id").all(aCitizenId).map((x) => x.reason);
    check('Alasan invalid tercatat (bot-ua, terlalu-cepat, duplikat-hari-ini, rate-limit)',
      reasons.includes('bot-ua') && reasons.includes('terlalu-cepat') && reasons.includes('duplikat-hari-ini') && reasons.includes('rate-limit'),
      `reasons=${[...new Set(reasons)].join(',')}`);
    check('Semua klik tercatat (valid + invalid)', reasons.length === 17, `rows=${reasons.length}`);
    db.close();
    // Non-ambassador: klik linknya tidak menambah rupiah.
    r = await api(jarB, '/api/share', undefined, 'GET');
    const codeB = r.data.code;
    check('Pemain biasa: /api/share ambassador null', r.data.ambassador === null, `ambassador=${r.data.ambassador}`);
    await clickShare(codeB, '203.0.113.9', UA);
    r = await api(jarB, '/api/ambassador/me', undefined, 'GET');
    check('Pemain biasa: /api/ambassador/me → 403', r.status === 403, `status=${r.status}`);

    // --- (5) Penarikan ---
    r = await api(jarA, '/api/ambassador/withdraw', { amount_rp: 35 });
    check('Tarik melebihi saldo (Rp35 > Rp30) → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/ambassador/withdraw', { amount_rp: 15 });
    check('Tarik Rp15 → 200 + link WhatsApp admin', r.status === 200 && r.data.waUrl.includes('wa.me/6285220743283') && r.data.waUrl.includes('15'), `status=${r.status} wa=${(r.data.waUrl || '').slice(0, 40)}`);
    const wdId = r.data.id;
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Saldo BELUM terpotong saat meminta (masih Rp30)', r.data.balanceRp === 30, `rp=${r.data.balanceRp}`);
    r = await api(jarADM, '/api/admin/withdrawals?status=pending', undefined, 'GET');
    check('Admin lihat 1 penarikan pending', r.status === 200 && r.data.withdrawals.length === 1, `n=${r.data.withdrawals?.length}`);
    r = await api(jarM, '/api/admin/withdrawals/' + wdId + '/decision', { decision: 'pay' });
    check('Moderator putuskan penarikan → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/withdrawals/' + wdId + '/decision', { decision: 'pay' });
    check('Admin bayar penarikan', r.status === 200 && r.data.decision === 'pay', `status=${r.status}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Saldo terpotong setelah dibayar (Rp30 → Rp15)', r.data.balanceRp === 15, `rp=${r.data.balanceRp}`);
    r = await api(jarADM, '/api/admin/withdrawals/' + wdId + '/decision', { decision: 'pay' });
    check('Bayar penarikan yang sudah diputus → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/ambassador/withdraw', { amount_rp: 5 });
    check('Tarik sisa Rp5', r.status === 200 && !!r.data.id, `status=${r.status}`);
    const wdId2 = r.data.id;
    r = await api(jarADM, '/api/admin/withdrawals/' + wdId2 + '/decision', { decision: 'reject' });
    check('Admin tolak penarikan kedua', r.status === 200 && r.data.decision === 'reject', `status=${r.status}`);
    r = await api(jarA, '/api/ambassador/me', undefined, 'GET');
    check('Saldo utuh setelah ditolak (Rp15)', r.data.balanceRp === 15, `rp=${r.data.balanceRp}`);

    // --- (6) Agregat per-ambassador (admin) ---
    r = await api(jarADM, '/api/admin/ambassadors', undefined, 'GET');
    const ambRow = (r.data.ambassadors || []).find((a) => a.username === 'ma_amb');
    check('GET /api/admin/ambassadors: 1 ambassador', r.status === 200 && r.data.ambassadors.length === 1, `n=${r.data.ambassadors?.length}`);
    check('Agregat: klik valid 3, invalid 14, rupiah 30, saldo 15',
      ambRow && ambRow.clicksValid === 3 && ambRow.clicksInvalid === 14 && ambRow.rpEarned === 30 && ambRow.balanceRp === 15,
      `valid=${ambRow?.clicksValid} invalid=${ambRow?.clicksInvalid} earned=${ambRow?.rpEarned} saldo=${ambRow?.balanceRp}`);
    check('Agregat: penarikan terakhir rejected Rp5 (yang terbaru)', ambRow && ambRow.lastWithdrawalStatus === 'rejected' && ambRow.lastWithdrawalAmount === 5,
      `status=${ambRow?.lastWithdrawalStatus} amount=${ambRow?.lastWithdrawalAmount}`);
    check('Agregat: klik terakhir tercatat (alasan rate-limit)', ambRow && ambRow.lastClickReason === 'rate-limit', `reason=${ambRow?.lastClickReason}`);

    // --- (7) UI (jsdom) ---
    dom = await bootDom(BASE + '/#/admin/roles', jarADM);
    let { window } = dom;
    let { document } = window;
    check('Admin #/admin/roles: panel Moderator & Ambassador tampil', (document.querySelector('#page')?.textContent || '').includes('MODERATOR AKTIF'));
    check('Admin #/admin/roles: antrean + ringkasan ambassador tampil',
      (document.querySelector('#page')?.textContent || '').includes('ANTREAN PERSETUJUAN') && (document.querySelector('#page')?.textContent || '').includes('RINGKASAN PER AMBASSADOR'));
    check('Admin #/admin/roles: ada kolom cari pemain', !!document.querySelector('#roles-search'));
    dom.window.close(); dom = null;

    dom = await bootDom(BASE + '/#/admin/inbox', jarM);
    ({ window } = dom);
    ({ document } = window);
    check('Moderator #/admin/inbox: panel USULKAN BAN tampil', (document.querySelector('#page')?.textContent || '').includes('USULKAN BAN'));
    check('Moderator #/admin/inbox: tiket saran + kritik tampil',
      (document.querySelector('#page')?.textContent || '').includes('Tambahkan mode malam') || (document.querySelector('#page')?.textContent || '').includes('Harga pasar terlalu mahal'));
    check('Moderator #/admin/inbox: TIDAK ada tombol grant/ban langsung', ![...document.querySelectorAll('button')].some((b) => /BERI EMAS|BANNED|GRANT/i.test(b.textContent)));
    dom.window.close(); dom = null;

    dom = await bootDom(BASE + '/#/share', jarA);
    ({ window } = dom);
    ({ document } = window);
    check('Ambassador #/share: kartu BRAND AMBASSADOR tampil', (document.querySelector('#page')?.textContent || '').includes('BRAND AMBASSADOR'));
    check('Ambassador #/share: saldo rupiah tampil (Rp15)', (document.querySelector('#page')?.textContent || '').includes('Rp15'));
    check('Ambassador #/share: tombol TARIK DANA tampil', !!document.querySelector('#btn-amb-withdraw'));
    dom.window.close(); dom = null;

    // --- (8) Cabut peran ---
    r = await api(jarADM, '/api/admin/roles', { user_id: mUserId, role: 'moderator', grant: false });
    check('Admin cabut peran moderator', r.status === 200 && r.data.granted === false, `status=${r.status}`);
    r = await api(jarM, '/api/me', undefined, 'GET');
    check('/api/me: is_moderator false setelah dicabut', r.data.user.is_moderator === false, `is_moderator=${r.data.user.is_moderator}`);
    r = await api(jarM, '/api/mod/request', { type: 'announcement', title: 'X', body: 'Y' });
    check('Mantan moderator usulkan draf → 403', r.status === 403, `status=${r.status}`);
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[mod-ambassador-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[mod-ambassador-dom] ERROR:', e); process.exit(1); });
