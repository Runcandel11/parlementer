// Parlementer — tes DOM Bot Defense BAGIAN BAN (v7.0.74, jsdom + server sungguhan).
// Membuktikan perbaikan tombol BAN + bulk-ban (perintah pemilik 2 Des 2026):
//   (1) AKAR MASALAH (bug #91): tombol "⛔ Ban" panel admin mati total karena
//       handler-nya memakai window.confirm() — di browser otomatis (dan di
//       jsdom) confirm() diam-diam mengembalikan false tanpa jejak apa pun:
//       tanpa dialog, tanpa error, tanpa request. Endpoint
//       POST /api/admin/ban SEHAT selama ini (cek [0] di bawah: 200).
//       Perbaikan: konfirmasi DUA LANGKAH tanpa dialog native (klik pertama
//       mempersenjatai tombol, klik kedua mengeksekusi).
//   (2) POST /api/admin/ban: admin + alasan → 200 + is_banned=1 + jejak
//       admin_actions 'ban' + notifikasi; tanpa alasan → 400; sudah banned
//       → 400; target admin → 400; tak dikenal → 404; non-admin → 403;
//       tanpa login → 401.
//   (3) Bulk-ban pola email: GET /api/admin/ban-bulk/preview (validasi pola
//       ≥3 karakter, tolak %/_) + POST /api/admin/ban-bulk (satu aksi ban
//       semua akun cocok pola; admin + sudah-banned dilewati; ringkasan
//       'ban_bulk' di admin_actions; batas 500/aksi).
//   (4) UI (TANPA stub window.confirm — ini inti regresinya): klik BAN tanpa
//       alasan → toast 'Alasan ban wajib diisi.'; isi alasan + klik 1× →
//       tombol mempersenjatai diri (teks berubah, BELUM banned); klik 2× →
//       banned. UI bulk-ban: isi pola + alasan + klik 1× → pratinjau jumlah;
//       klik 2× → semua akun cocok pola banned.
//   (5) Statis: app.min.js berisi string baru; admin-bulk-ban.min.js
//       tersaji; index.html memuatnya.
// Jalankan: node test/bot-defense-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3547;
const DB_PATH = '/tmp/parlementer-bot-defense-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.81';
const BOOTSTRAP_CODE = 'bot-defense-test-code';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// v7.0.81 (bot-defense bagian 2): batas daftar 5/IP/24 jam — tiap jar
// memakai IP loopback sendiri supaya 8 pendaftaran suite ini tidak
// saling menghabiskan bucket rate-limit 127.0.0.1.
function makeJar(base, ip) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// SENGAJA tanpa window.confirm = () => true (beda dari suite lain):
// regresi bug #91 justru membuktikan tombol BAN bekerja TANPA dialog native.
async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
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

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bot-defense-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bot-defense-test-secret', ADMIN_BOOTSTRAP_CODE: BOOTSTRAP_CODE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bot-defense-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.75', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (0) Setup: admin + korban + 3 bot @test.com + 1 legit + 1 pre-banned.
    const jarA = makeJar(BASE, '127.0.0.31');
    const rA = await api(jarA, '/api/auth/register', { email: 'adm-bot@test.local', password: 'rahasia123', username: 'admin_bot', admin_code: BOOTSTRAP_CODE });
    const meA = (await api(jarA, '/api/me')).data;
    check('Daftar admin (bootstrap code)', rA.status === 200 && rA.data.ok && meA.user?.is_admin === true, `status=${rA.status} is_admin=${meA.user?.is_admin}`);
    const adminId = meA.user.id;
    const mk = async (email, username, ip) => {
      const jar = makeJar(BASE, ip);
      const r = await api(jar, '/api/auth/register', { email, password: 'rahasia123', username });
      return { jar, id: r.data?.user?.id, status: r.status };
    };
    // v7.0.81 (bot-defense bagian 2): @test.com DIBLOKIR saat daftar, jadi
    // akun bot @test.com untuk tes bulk-ban TIDAK BISA dibuat lewat API —
    // di-seed langsung ke DB (cerminkan realita: 131 bot @test.com terdaftar
    // SEBELUM blocklist ada; target ban di sini tidak pernah login, hanya
    // dicek is_banned-nya). Kolom diisi seperti registrasi (level 1, gold
    // 50, usd 500, region acak, credit 100).
    const mkDb = (email, username, ip) => {
      const now = Date.now();
      const regionId = db.prepare('SELECT id FROM regions ORDER BY RANDOM() LIMIT 1').get().id;
      const u = db.prepare('INSERT INTO users (email, username, pass_hash, referred_by, referral_code, premium_until, is_admin, created_at) VALUES (?,?,?,?,NULL,0,0,?)').run(email.toLowerCase(), username, 'seeded-test-hash', null, now);
      const uid = Number(u.lastInsertRowid);
      db.prepare('INSERT INTO citizens (user_id, level, xp, energy, energy_updated_at, gold, usd, region_id, home_region_id, home_changed_at, credit_score, credit_updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(uid, 1, 0, 100, now, 50, 500, regionId, regionId, 0, 100, now, now);
      return { jar: makeJar(BASE, ip), id: uid, status: 200 };
    };
    const v1 = await mk('korban1@test.local', 'korban_satu', '127.0.0.32');
    const v2 = await mk('korban2@test.local', 'korban_dua', '127.0.0.33');
    const b1 = mkDb('bot1@test.com', 'bot_satu', '127.0.0.34');
    const b2 = mkDb('bot2@test.com', 'bot_dua', '127.0.0.35');
    const b3 = mkDb('bot3@test.com', 'bot_tiga', '127.0.0.36');
    const lg = await mk('legit@gmail.com', 'pemain_legit', '127.0.0.37');
    const pb = mkDb('prebanned@test.com', 'bot_sudah_banned', '127.0.0.38');
    check('7 akun uji terdaftar', [v1, v2, b1, b2, b3, lg, pb].every((u) => u.status === 200 && u.id), `ids=${[v1, v2, b1, b2, b3, lg, pb].map((u) => u.id).join(',')}`);
    const isBanned = (id) => db.prepare('SELECT is_banned FROM users WHERE id = ?').get(id)?.is_banned;

    // (1) Endpoint ban SEHAT (bukti bug #91 hanya di tombol, bukan server).
    const direct = await api(jarA, '/api/admin/ban', { user_id: v1.id, reason: 'tes langsung' });
    check('[0] POST /api/admin/ban langsung → 200 + is_banned=1', direct.status === 200 && direct.data.ok && isBanned(v1.id) === 1, `status=${direct.status} is_banned=${isBanned(v1.id)}`);
    const auditBan = db.prepare("SELECT * FROM admin_actions WHERE target_id = ? AND action = 'ban' ORDER BY id DESC LIMIT 1").get(v1.id);
    check('Jejak audit: admin_actions ban untuk korban1', !!auditBan && (auditBan.detail || '').includes('tes langsung'), `detail=${auditBan?.detail}`);
    const notifBan = db.prepare("SELECT * FROM notifications WHERE citizen_id = ? AND category = 'ADMIN' ORDER BY id DESC LIMIT 1").get(v1.id);
    check('Notifikasi ADMIN ke korban ada', !!notifBan && (notifBan.title || '').includes('banned'), `title=${notifBan?.title}`);

    // (2) Validasi + otorisasi endpoint ban.
    const noReason = await api(jarA, '/api/admin/ban', { user_id: v2.id });
    check('Ban tanpa alasan → 400, korban2 tetap tidak banned', noReason.status === 400 && isBanned(v2.id) === 0, `status=${noReason.status}`);
    const already = await api(jarA, '/api/admin/ban', { user_id: v1.id, reason: 'lagi' });
    check('Ban akun sudah banned → 400', already.status === 400, `status=${already.status}`);
    const banAdmin = await api(jarA, '/api/admin/ban', { user_id: adminId, reason: 'iseng' });
    check('Ban akun admin → 400', banAdmin.status === 400, `status=${banAdmin.status}`);
    const banGhost = await api(jarA, '/api/admin/ban', { user_id: 999999, reason: 'hantu' });
    check('Ban user tak dikenal → 404', banGhost.status === 404, `status=${banGhost.status}`);
    const nonAdminBan = await api(v2.jar, '/api/admin/ban', { user_id: v2.id, reason: 'iseng' });
    check('Non-admin ban → 403', nonAdminBan.status === 403, `status=${nonAdminBan.status}`);
    const anonBan = await fetch(BASE + '/api/admin/ban', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: v2.id, reason: 'anon' }) });
    check('Tanpa login ban → 401', anonBan.status === 401, `status=${anonBan.status}`);
    const unban = await api(jarA, '/api/admin/unban', { user_id: v1.id });
    check('Unban korban1 → 200 + is_banned=0 (reset untuk tes UI)', unban.status === 200 && isBanned(v1.id) === 0, `status=${unban.status} is_banned=${isBanned(v1.id)}`);

    // (3) Bulk-ban: pratinjau + eksekusi.
    const preBan = await api(jarA, '/api/admin/ban', { user_id: pb.id, reason: 'bot lama' });
    check('Setup: pre-banned bot_sudah_banned', preBan.status === 200 && isBanned(pb.id) === 1, `status=${preBan.status}`);
    const prev = await api(jarA, '/api/admin/ban-bulk/preview?pattern=%40test.com');
    check('Preview @test.com: total 4, sudah banned 1, akan di-ban 3', prev.status === 200 && prev.data.total === 4 && prev.data.alreadyBanned === 1 && prev.data.toBan === 3, `status=${prev.status} ${JSON.stringify(prev.data)}`);
    check('Preview berisi sample username bot', Array.isArray(prev.data.sample) && prev.data.sample.some((s) => s.username === 'bot_satu'), `sample=${JSON.stringify(prev.data.sample)}`);
    const prevShort = await api(jarA, '/api/admin/ban-bulk/preview?pattern=ab');
    check('Preview pola <3 karakter → 400', prevShort.status === 400, `status=${prevShort.status}`);
    const prevWild = await api(jarA, '/api/admin/ban-bulk/preview?pattern=%25');
    check('Preview pola mengandung % → 400', prevWild.status === 400, `status=${prevWild.status}`);
    const prevNonAdmin = await api(v2.jar, '/api/admin/ban-bulk/preview?pattern=%40test.com');
    check('Preview non-admin → 403', prevNonAdmin.status === 403, `status=${prevNonAdmin.status}`);
    const bulkNoReason = await api(jarA, '/api/admin/ban-bulk', { pattern: '@test.com' });
    check('Bulk-ban tanpa alasan → 400, tidak ada yang ter-ban', bulkNoReason.status === 400 && isBanned(b1.id) === 0 && isBanned(b2.id) === 0 && isBanned(b3.id) === 0, `status=${bulkNoReason.status}`);
    const bulk = await api(jarA, '/api/admin/ban-bulk', { pattern: '@test.com', reason: 'akun bot' });
    check('Bulk-ban @test.com → 200, banned=3', bulk.status === 200 && bulk.data.ok && bulk.data.banned === 3, `status=${bulk.status} ${JSON.stringify(bulk.data)}`);
    check('Sesudah bulk: bot1/2/3 banned, legit + korban tidak tersentuh', isBanned(b1.id) === 1 && isBanned(b2.id) === 1 && isBanned(b3.id) === 1 && isBanned(lg.id) === 0 && isBanned(v2.id) === 0, `b1=${isBanned(b1.id)} b2=${isBanned(b2.id)} b3=${isBanned(b3.id)} legit=${isBanned(lg.id)}`);
    const auditBulk = db.prepare("SELECT * FROM admin_actions WHERE action = 'ban_bulk' ORDER BY id DESC LIMIT 1").get();
    check("Jejak audit: admin_actions 'ban_bulk' (3 akun, pola @test.com)", !!auditBulk && (auditBulk.detail || '').includes('@test.com') && (auditBulk.detail || '').includes('3 akun'), `detail=${auditBulk?.detail}`);
    const bulkAgain = await api(jarA, '/api/admin/ban-bulk', { pattern: '@test.com', reason: 'ulang' });
    check('Bulk-ban ulang pola sama → banned=0, alreadyBanned=4', bulkAgain.status === 200 && bulkAgain.data.banned === 0 && bulkAgain.data.alreadyBanned === 4, `status=${bulkAgain.status} ${JSON.stringify(bulkAgain.data)}`);
    const bulkNonAdmin = await api(v2.jar, '/api/admin/ban-bulk', { pattern: '@test.com', reason: 'iseng' });
    check('Bulk-ban non-admin → 403', bulkNonAdmin.status === 403, `status=${bulkNonAdmin.status}`);

    // (4) UI panel admin — TANPA stub window.confirm (regresi bug #91).
    const dom = await bootDom(BASE + '/#/admin', jarA);
    doms.push(dom);
    const { window } = dom;
    const doc = window.document;
    const panel1 = await waitFor(() => doc.querySelector(`[data-player="${v1.id}"]`));
    check('UI: kartu korban1 tampil di #/admin', !!panel1);
    if (panel1) {
      const btn = panel1.querySelector('[data-act="ban"]');
      const input = panel1.querySelector('.adm-reason');
      check('UI: tombol Ban + input alasan ada di kartu', !!btn && !!input);
      if (btn && input) {
        // Tanpa alasan → toast, tidak ter-ban.
        btn.click();
        await sleep(600);
        const toastEl = doc.querySelector('#toast');
        check("UI: klik BAN tanpa alasan → toast 'Alasan ban wajib diisi.'", (toastEl?.textContent || '').includes('Alasan ban wajib diisi'), `toast=${(toastEl?.textContent || '').trim()}`);
        check('UI: tanpa alasan, korban1 tetap tidak banned', isBanned(v1.id) === 0, `is_banned=${isBanned(v1.id)}`);
        // Isi alasan + klik 1× → tombol mempersenjatai diri, BELUM banned.
        input.value = 'bot uji';
        btn.click();
        await sleep(600);
        check('UI: klik ke-1 (alasan terisi) → tombol berubah jadi konfirmasi', (btn.textContent || '').includes('Yakin BAN'), `text=${(btn.textContent || '').trim()}`);
        check('UI: klik ke-1 belum mem-ban', isBanned(v1.id) === 0, `is_banned=${isBanned(v1.id)}`);
        // Klik 2× → ter-ban.
        btn.click();
        await sleep(1500);
        check('UI: klik ke-2 → korban1 banned (tanpa dialog native)', isBanned(v1.id) === 1, `is_banned=${isBanned(v1.id)}`);
        const toastOk = doc.querySelector('#toast');
        check('UI: toast sukses tampil', (toastOk?.textContent || '').includes('berhasil'), `toast=${(toastOk?.textContent || '').trim()}`);
      }
    }
    // UI bulk-ban: 2 bot baru @test.com (di-seed DB — @test.com diblokir
    // saat daftar sejak v7.0.81, lihat mkDb di atas).
    const nb1 = mkDb('baru1@test.com', 'bot_baru_satu', '127.0.0.39');
    const nb2 = mkDb('baru2@test.com', 'bot_baru_dua', '127.0.0.40');
    check('2 bot baru @test.com untuk tes UI bulk', nb1.status === 200 && nb2.status === 200, `ids=${nb1.id},${nb2.id}`);
    // Panel me-render ulang sesudah ban UI di atas; muat ulang DOM admin.
    dom.window.close();
    doms.splice(doms.indexOf(dom), 1);
    const dom2 = await bootDom(BASE + '/#/admin', jarA);
    doms.push(dom2);
    const doc2 = dom2.window.document;
    const bulkPanel = await waitFor(() => doc2.querySelector('#admin-bulk-ban'));
    check('UI: panel BAN MASSAL tampil di tab pemain', !!bulkPanel);
    if (bulkPanel) {
      const pat = bulkPanel.querySelector('#adm-bulk-pattern');
      const rsn = bulkPanel.querySelector('#adm-bulk-reason');
      const btnB = bulkPanel.querySelector('#adm-bulk-btn');
      const resEl = bulkPanel.querySelector('#adm-bulk-result');
      check('UI bulk: input pola + alasan + tombol ada', !!pat && !!rsn && !!btnB && !!resEl);
      if (pat && rsn && btnB && resEl) {
        pat.value = '@test.com';
        btnB.click();
        await sleep(600);
        const toastEl = doc2.querySelector('#toast');
        check("UI bulk: klik tanpa alasan → toast 'Alasan ban wajib diisi.'", (toastEl?.textContent || '').includes('Alasan ban wajib diisi'), `toast=${(toastEl?.textContent || '').trim()}`);
        check('UI bulk: tanpa alasan, bot baru tetap tidak banned', isBanned(nb1.id) === 0 && isBanned(nb2.id) === 0, `nb1=${isBanned(nb1.id)} nb2=${isBanned(nb2.id)}`);
        rsn.value = 'bot uji massal';
        btnB.click();
        await waitFor(() => (resEl.textContent || '').includes('Ditemukan 2 akun'), 8000);
        check('UI bulk: klik ke-1 → pratinjau "Ditemukan 2 akun akan di-ban"', (resEl.textContent || '').includes('Ditemukan 2 akun'), `result=${(resEl.textContent || '').trim()}`);
        check('UI bulk: klik ke-1 belum mem-ban', isBanned(nb1.id) === 0 && isBanned(nb2.id) === 0, `nb1=${isBanned(nb1.id)} nb2=${isBanned(nb2.id)}`);
        btnB.click();
        await sleep(2000);
        check('UI bulk: klik ke-2 → kedua bot baru banned', isBanned(nb1.id) === 1 && isBanned(nb2.id) === 1, `nb1=${isBanned(nb1.id)} nb2=${isBanned(nb2.id)}`);
      }
    }

    // (5) Statis: .min berisi string baru + file tersaji.
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('Statis: app.min.js berisi konfirmasi dua langkah BAN', appMin.includes('Yakin BAN'), 'string ada di .min');
    check('Statis: app.min.js memanggil AdminBulkBan.wire', appMin.includes('AdminBulkBan.wire'), 'wire ada di .min');
    const bulkJs = await fetch(BASE + '/js/admin-bulk-ban.js');
    check('Statis: /js/admin-bulk-ban.js tersaji (200)', bulkJs.status === 200, `status=${bulkJs.status}`);
    const bulkMin = await fetch(BASE + '/js/admin-bulk-ban.min.js');
    check('Statis: /js/admin-bulk-ban.min.js tersaji (200)', bulkMin.status === 200, `status=${bulkMin.status}`);
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('Statis: index.html memuat admin-bulk-ban.min.js', indexHtml.includes('admin-bulk-ban.min.js'), 'script tag ada');
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bot-defense-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[bot-defense-dom] ERROR:', e); process.exit(1); });
