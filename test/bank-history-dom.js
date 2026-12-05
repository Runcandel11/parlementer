// Parlementer — tes DOM Riwayat Transaksi Bank (v8.0.48, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 5 Des 2026 — URGENT):
//   (1) GET /api/bank/:code/transactions menggabungkan transfer + deposito +
//       pinjaman yang melewati bank itu, terbaru dulu (tanpa migrasi skema —
//       ketiga sumber sudah ada: transfers.bank, deposits.bank,
//       bank_loans.bank_code);
//   (2) Akses: hanya ADMIN dan PEMILIK bank (bank sistem → hanya admin);
//       bukan pemilik → 403; bank tak dikenal → 404;
//   (3) Filter ?type=transfer|deposit|loan;
//   (4) Halaman #/bank: pemilik melihat panel "Riwayat Transaksi" berisi
//       baris-baris riwayat; admin melihat panel "Riwayat Bank (Admin)".
// Jalankan: node test/bank-history-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3553);
const DB_PATH = testDbPath('/tmp/parlementer-bank-history-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.60';
const DAY_MS = 24 * 60 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bank-history-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-history-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 30000;');

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bank-history-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema (tanpa migrasi — fitur ini read-only atas tabel lama).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.60', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75: db_meta schema_version = 75', schemaRow?.value === '75', `schema=${schemaRow?.value}`);
    for (const tbl of ['transfers', 'deposits', 'bank_loans', 'player_banks']) {
      const t = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(tbl);
      check(`Tabel ${tbl} ada`, !!t);
    }

    // (2) Daftar 3 pemain: pemilik bank, nasabah, admin.
    const jarO = makeJar(BASE);
    const jarN = makeJar(BASE);
    const jarA = makeJar(BASE);
    const rO = await api(jarO, '/api/auth/register', { email: 'domHistO@test.local', password: 'rahasia123', username: 'pemilik_hist' });
    check('Daftar pemilik_hist (API)', rO.status === 200 && rO.data.ok, `status=${rO.status}`);
    const rN = await api(jarN, '/api/auth/register', { email: 'domHistN@test.local', password: 'rahasia123', username: 'nasabah_hist' });
    check('Daftar nasabah_hist (API)', rN.status === 200 && rN.data.ok, `status=${rN.status}`);
    const rA = await api(jarA, '/api/auth/register', { email: 'domHistA@test.local', password: 'rahasia123', username: 'admin_hist' });
    check('Daftar admin_hist (API)', rA.status === 200 && rA.data.ok, `status=${rA.status}`);
    const owner = await me(jarO);
    const nasabah = await me(jarN);
    const admin = await me(jarA);
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(admin.user_id);

    // Pemilik: Level 10 + emas, lalu dirikan negara + bank.
    db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(owner.id);
    const found = await api(jarO, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Pemilik mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const owned = db.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, owner.id);
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, nasabah.id);
    const foundBank = await api(jarO, '/api/bank/found', { name: 'Bank Hist Jaya', savings_rate: 0.01, loan_rate: 0.08 });
    check('Pemilik mendirikan bank (API)', foundBank.status === 200, `status=${foundBank.status} ${foundBank.data.error || ''}`);
    const mine = await api(jarO, '/api/bank/mine');
    const bankCode = mine.data?.bank?.code || '';
    check('Bank pemain berkode pb_<id>', /^pb_\d+$/.test(bankCode), `code=${bankCode}`);

    // (3) Seed riwayat langsung di DB (3 jenis + 1 transfer bank sistem).
    const now = Date.now();
    const dayKey = new Date(now).toISOString().slice(0, 10);
    db.prepare(`INSERT INTO transfers (sender_id, receiver_id, currency, amount, amount_rp, fee, speed_fee, speed_tier, bank, status, day_key, created_at, deliver_at, delivered_at)
      VALUES (?, ?, 'idr', 1000, 1830000, 10, 0, 'parlementer', ?, 'delivered', ?, ?, ?, ?)`).run(nasabah.id, owner.id, bankCode, dayKey, now - 1000, now - 1000, now - 1000);
    db.prepare(`INSERT INTO transfers (sender_id, receiver_id, currency, amount, amount_rp, fee, speed_fee, speed_tier, bank, status, day_key, created_at, deliver_at, delivered_at)
      VALUES (?, ?, 'idr', 500, 915000, 5, 0, 'parlementer', 'parlementer', 'delivered', ?, ?, ?, ?)`).run(nasabah.id, owner.id, dayKey, now - 500, now - 500, now - 500);
    db.prepare(`INSERT INTO deposits (citizen_id, currency, amount, bank, term_days, rate, interest, status, created_at, mature_at, closed_at)
      VALUES (?, 'idr', 500, ?, 7, 0.01, 5, 'active', ?, ?, 0)`).run(nasabah.id, bankCode, now - 2000, now + 7 * DAY_MS);
    db.prepare(`INSERT INTO bank_loans (borrower_id, bank_code, currency, principal, rate, interest, term_days, status, created_at, due_at, repaid_at)
      VALUES (?, ?, 'idr', 2000, 0.08, 160, 30, 'active', ?, ?, 0)`).run(nasabah.id, bankCode, now - 3000, now + 30 * DAY_MS);

    // (4) Endpoint — pemilik bank.
    const hist = await api(jarO, `/api/bank/${bankCode}/transactions`);
    check('Pemilik: GET riwayat bank sendiri 200', hist.status === 200, `status=${hist.status} ${hist.data.error || ''}`);
    const txs = hist.data.transactions || [];
    check('Riwayat: 3 transaksi (transfer+deposito+pinjaman)', txs.length === 3, `n=${txs.length}`);
    check('Riwayat: berisi 3 jenis', new Set(txs.map((x) => x.kind)).size === 3, JSON.stringify(txs.map((x) => x.kind)));
    check('Riwayat: terbaru dulu (transfer paling baru)', txs[0]?.kind === 'transfer' && txs[2]?.kind === 'loan', JSON.stringify(txs.map((x) => x.kind)));
    check('Riwayat: transfer bank sistem TIDAK ikut', !txs.some((x) => x.kind === 'transfer' && Number(x.amount) === 500), JSON.stringify(txs.map((x) => [x.kind, x.amount])));
    check('Riwayat: nama pengirim/penerima terisi', txs.find((x) => x.kind === 'transfer')?.sender_name === 'nasabah_hist', JSON.stringify(txs.find((x) => x.kind === 'transfer')));
    check('Riwayat: info bank terisi', hist.data.bank?.name === 'Bank Hist Jaya' && hist.data.bank?.kind === 'player', JSON.stringify(hist.data.bank));
    const onlyT = await api(jarO, `/api/bank/${bankCode}/transactions?type=transfer`);
    check('Filter ?type=transfer: hanya 1 transfer', onlyT.status === 200 && onlyT.data.transactions?.length === 1 && onlyT.data.transactions[0].kind === 'transfer', `n=${onlyT.data.transactions?.length}`);
    const onlyD = await api(jarO, `/api/bank/${bankCode}/transactions?type=deposit`);
    check('Filter ?type=deposit: hanya 1 deposito', onlyD.status === 200 && onlyD.data.transactions?.length === 1 && onlyD.data.transactions[0].kind === 'deposit', `n=${onlyD.data.transactions?.length}`);
    const onlyL = await api(jarO, `/api/bank/${bankCode}/transactions?type=loan`);
    check('Filter ?type=loan: hanya 1 pinjaman', onlyL.status === 200 && onlyL.data.transactions?.length === 1 && onlyL.data.transactions[0].kind === 'loan', `n=${onlyL.data.transactions?.length}`);

    // (5) Akses — bukan pemilik, admin, bank tak dikenal.
    const forbidden = await api(jarN, `/api/bank/${bankCode}/transactions`);
    check('Bukan pemilik: GET riwayat DITOLAK 403', forbidden.status === 403, `status=${forbidden.status}`);
    const sysAsOwner = await api(jarO, '/api/bank/parlementer/transactions');
    check('Pemilik bank pemain: riwayat bank sistem DITOLAK 403', sysAsOwner.status === 403, `status=${sysAsOwner.status}`);
    const unknown = await api(jarO, '/api/bank/pb_999999/transactions');
    check('Bank tak dikenal: 404', unknown.status === 404, `status=${unknown.status}`);
    const adminHist = await api(jarA, `/api/bank/${bankCode}/transactions`);
    check('Admin: GET riwayat bank pemain 200', adminHist.status === 200 && (adminHist.data.transactions || []).length === 3, `status=${adminHist.status} n=${adminHist.data.transactions?.length}`);
    const adminSys = await api(jarA, '/api/bank/parlementer/transactions');
    check('Admin: GET riwayat bank sistem 200 + transfer sistem ada', adminSys.status === 200 && (adminSys.data.transactions || []).some((x) => x.kind === 'transfer' && Number(x.amount) === 500), `status=${adminSys.status} n=${adminSys.data.transactions?.length}`);

    // (6) DOM #/bank — pemilik melihat panel riwayat; admin melihat panel admin.
    const domO = await bootDom(BASE + '/#/bank', jarO);
    doms.push(domO);
    const txtO = await waitFor(() => {
      const t = domO.window.document.querySelector('#page')?.textContent || '';
      return t.includes('Riwayat Transaksi') && t.includes('nasabah_hist') ? t : null;
    });
    check('DOM #/bank pemilik: panel Riwayat Transaksi + nama nasabah tampil', !!txtO, txtO ? 'ok' : 'tidak ketemu');
    const domA = await bootDom(BASE + '/#/bank', jarA);
    doms.push(domA);
    const txtA = await waitFor(() => {
      const t = domA.window.document.querySelector('#page')?.textContent || '';
      return t.includes('Riwayat Bank (Admin)') ? t : null;
    });
    check('DOM #/bank admin: panel Riwayat Bank (Admin) tampil', !!txtA, txtA ? 'ok' : 'tidak ketemu');
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
    try { db.close(); } catch {}
  }

  console.log(`\n[bank-history-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
