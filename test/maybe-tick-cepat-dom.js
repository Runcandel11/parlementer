// Parlementer — tes DOM maybeTick hemat query (v8.0.29, Lane 8, jsdom + server sungguhan).
// Membuktikan maybeTick yang kini memakai SATU query gabungan (dueFlags di
// src/tick.js) tetap memicu SEMUA pekerjaan jatuh tempo lewat SATU request
// /api/ yang sama seperti sebelumnya — tanpa throttle waktu:
//   (1) /api/world: versi 8.0.47; skema 75;
//   (2) Deposito jatuh tempo dicairkan (pokok + bunga) oleh satu picu /api/me;
//   (3) Transfer tertunda jatuh tempo dikirim ke penerima oleh picu yang sama;
//   (4) Pinjaman aktif lewat jatuh tempo ditandai 'overdue' (processBankDaily);
//   (5) Pemilu presiden yang sudah waktunya dibuka (status 'scheduled' -> 'open');
//   (6) Perang 'declared' yang masa pemberitahuannya habis diaktifkan;
//   (7) Hadiah leaderboard chat kemarin diberikan (juara 1 +300 emas);
//   (8) Tick harian tetap jalan saat last_tick_date dimundurkan (hari 1 -> 2,
//       energi pulih penuh ke cap).
// Baris jatuh tempo disisipkan langsung lewat DB (bukan lewat API) supaya tes
// ini menguji gating-nya maybeTick, bukan pembuatan deposito/transfer/pinjaman
// (yang sudah diuji deposito-bank-dom.js, transfer-bank-dom.js, bank-pemain-dom.js).
// Jalankan: node test/maybe-tick-cepat-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3560);
const DB_PATH = testDbPath('/tmp/parlementer-maybe-tick-cepat-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.47';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;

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
async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[maybe-tick-cepat-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'maybe-tick-cepat-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[maybe-tick-cepat-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.47', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75: db_meta schema_version = 75', schemaRow?.value === '75', `schema=${schemaRow?.value}`);

    // Daftar dua pemain.
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    const reg = async (jar, email, username) => {
      const r = await api(jar, '/api/auth/register', { email, password: 'rahasia123', username });
      check(`Daftar ${username} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    };
    await reg(jarA, 'domTickA@test.local', 'tick_a');
    await reg(jarB, 'domTickB@test.local', 'tick_b');
    const a = await me(jarA);
    const b = await me(jarB);
    const aUid = db.prepare('SELECT user_id FROM citizens WHERE id = ?').get(a.id).user_id;
    db.prepare('UPDATE citizens SET gold = 5000 WHERE id = ?').run(a.id);
    const goldOf = (cid) => db.prepare('SELECT gold FROM citizens WHERE id = ?').get(cid)?.gold;
    const now = Date.now();
    const todayWib = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
    const yesterdayWib = new Date(now - 86400000 + 7 * 3600_000).toISOString().slice(0, 10);
    const yesterdayUtc = new Date(now - 86400000).toISOString().slice(0, 10);

    // Sisipkan SEMUA jenis pekerjaan jatuh tempo langsung lewat DB.
    const dep = db.prepare(
      'INSERT INTO deposits (citizen_id, currency, amount, bank, term_days, rate, interest, status, created_at, mature_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id'
    ).get(a.id, 'gold', 50, 'parlementer', 3, 0.01, 0.5, 'active', now - 1000, now - 1000);
    const tr = db.prepare(
      "INSERT INTO transfers (sender_id, receiver_id, currency, amount, amount_rp, fee, bank, status, day_key, created_at, deliver_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id"
    ).get(a.id, b.id, 'gold', 10, null, 0, 'parlementer', 'pending', todayWib, now - 1000, now - 1000);
    const loan = db.prepare(
      'INSERT INTO bank_loans (borrower_id, bank_code, currency, principal, rate, interest, term_days, status, created_at, due_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id'
    ).get(a.id, 'parlementer', 'gold', 11, 0, 0, 30, 'active', now - 1000, now - 1000);
    const el = db.prepare(
      "INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id"
    ).get('president', 'scheduled', now - 1000, now + 3 * 86400000, null, now);
    const war = db.prepare(
      "INSERT INTO wars (name, region_id, attacker_label, defender_label, kind, status, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id"
    ).get('Perang Uji', 1, 'Penyerang Uji', '', 'rebellion', 'declared', now + 86400000, now - 25 * 3600_000);
    db.prepare('INSERT INTO chat_day_counts (user_id, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?)')
      .run(aUid, yesterdayWib, 40, now - 86400000, now - 86400000);

    // SATU picu: satu request /api/me harus menjalankan semua yang jatuh tempo.
    // maybeTick jalan fire-and-forget — polling status DB sampai semua beres
    // (maks ~8 dtk) daripada sleep tetap.
    await api(jarA, '/api/me');
    const st = (table, id) => db.prepare(`SELECT status FROM ${table} WHERE id = ?`).get(id)?.status;
    let allDone = false;
    for (let i = 0; i < 40 && !allDone; i++) {
      await sleep(200);
      allDone = st('deposits', dep.id) === 'matured'
        && st('transfers', tr.id) === 'done'
        && st('bank_loans', loan.id) === 'overdue'
        && st('elections', el.id) === 'open'
        && st('wars', war.id) === 'active'
        && !!db.prepare('SELECT 1 AS x FROM chat_day_rewards WHERE day_start = ?').get(yesterdayWib);
    }
    check('Satu picu /api/me menyelesaikan semua pekerjaan jatuh tempo (maks 8 dtk)', allDone);

    // (2) Deposito: pokok 50 + bunga 0,5 kembali ke A.
    const depRow = db.prepare('SELECT status FROM deposits WHERE id = ?').get(dep.id);
    check('Deposito jatuh tempo: status matured', depRow?.status === 'matured', `status=${depRow?.status}`);
    // (3) Transfer: 10 emas sampai ke B.
    const trRow = db.prepare('SELECT status FROM transfers WHERE id = ?').get(tr.id);
    check('Transfer jatuh tempo: status done', trRow?.status === 'done', `status=${trRow?.status}`);
    check('Transfer jatuh tempo: B terima 10 emas (50 -> 60)', approx(goldOf(b.id), 60), `gold B=${goldOf(b.id)}`);
    // (4) Pinjaman telat ditandai.
    const loanRow = db.prepare('SELECT status FROM bank_loans WHERE id = ?').get(loan.id);
    check("Pinjaman lewat jatuh tempo: status 'overdue'", loanRow?.status === 'overdue', `status=${loanRow?.status}`);
    // (5) Pemilu dibuka.
    const elRow = db.prepare('SELECT status FROM elections WHERE id = ?').get(el.id);
    check("Pemilu presiden jatuh tempo: status 'open'", elRow?.status === 'open', `status=${elRow?.status}`);
    // (6) Perang diaktifkan.
    const warRow = db.prepare('SELECT status FROM wars WHERE id = ?').get(war.id);
    check("Perang 'declared' 25 jam: status 'active'", warRow?.status === 'active', `status=${warRow?.status}`);
    // (7) Hadiah chat kemarin: A juara 1 +300 emas (5000 + 50,5 + 300).
    const reward = db.prepare('SELECT * FROM chat_day_rewards WHERE day_start = ?').get(yesterdayWib);
    check('Hadiah chat kemarin: 1 baris, juara 1, +300 emas', !!reward && reward.rank === 1 && reward.gold === 300 && reward.user_id === aUid,
      JSON.stringify(reward));
    check('Emas A: 5000 + 50,5 deposito + 300 hadiah = 5350,5', approx(goldOf(a.id), 5350.5), `gold A=${goldOf(a.id)}`);

    // (8) Tick harian: mundurkan last_tick_date, picu lagi, hari harus maju.
    // /api/world di-cache 30 detik (api-core.js) — polling sampai ~50 dtk
    // seperti e2e (maks ~66 dtk) supaya cache kedaluwarsa dan hari baru terlihat.
    db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterdayUtc);
    await api(jarA, '/api/me');
    let day = 0;
    for (let i = 0; i < 25; i++) {
      await sleep(2000);
      const w = await (await fetch(BASE + '/api/world')).json();
      day = w.day;
      if (day === 2) break;
    }
    check('Tick harian jalan: hari dunia 1 -> 2', day === 2, `day=${day}`);
    const aAfter = await me(jarA);
    check('Energi pulih penuh ke cap setelah tick', aAfter.energy === aAfter.energyCap,
      `energi=${aAfter.energy} cap=${aAfter.energyCap}`);
  } finally {
    try { db.close(); } catch {}
    stop();
  }
  console.log(`\n[maybe-tick-cepat-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
