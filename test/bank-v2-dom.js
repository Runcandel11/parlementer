// Parlementer — tes DOM Paket Bank v2 (v7.0.72, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 2 Des 2026 08:21–08:25 WIB):
//   (1) Bunga bank pemain TANPA BATAS: dirikan + ubah bunga 10% tabungan /
//       50% pinjaman / 100% tabungan LOLOS (dulu 400); negatif tetap 400;
//       /api/bank/mine membawa fee_earned_idr/gold;
//   (2) Kecepatan transfer pilihan pengirim (kilat instan 5% / parlementer
//       1 jam 2% / rakyat 6 jam 0,5%): fee antar rekening flat 1% dibayar
//       pengirim → masuk bank; biaya kecepatan DITANGGUNG BANK. Bank pemain:
//       fee masuk saldo pemilik + fee_earned_*; biaya kecepatan dipotong
//       dari saldo pemilik (tidak cukup → 400, pengirim tidak dirugikan).
//       Bank sistem: fee masuk kas negara (treasury_tx fee_transfer);
//       biaya kecepatan hangus ke sistem (tidak ada yang membayar);
//   (3) Deposito di bank pemain: rate = bunga tabungan pemilik × jangka/30
//       (10% → 3h 1% / 7h 2,33% / 30h 10%); bunga dibayar dari saldo
//       pemilik saat jatuh tempo; bila pemilik tidak cukup → bunga hangus,
//       pokok tetap kembali penuh, interest baris = 0, pemilik diberitahu;
//   (4) Perbaikan fallback: /api/transfer/banks + /api/deposit/banks
//       me-resolve bank pemain (myBank = pb, BUKAN Parlementer);
//   (5) Statis: pemilih kecepatan di #/transfer (tr-speed + BankTransfer),
//       panduan ekonomi-28 (total 262), i18n transfer.speed + bank.feeEarned;
//   (6) Halaman #/transfer + #/bank ter-render (bank pemain + Kecepatan +
//       Pendapatan fee transfer).
// Fixture: semua pemain di satu wilayah (kurs JWRp 1,83, seperti
// bank-pemain-dom.js) + transfer/deposito EMAS saja (tanpa FX). Bunga
// tabungan harian tidak menggeser angka: processBankDaily hanya membayar
// per hari PENUH (floor), suite jalan hitungan menit.
// Jalankan: node test/bank-v2-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3530);
const DB_PATH = testDbPath('/tmp/parlementer-bank-v2-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.65';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b) => Math.abs(Number(a) - Number(b)) < 0.02;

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

  console.log('[bank-v2-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-v2-test-secret' },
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
    if (!up) { console.log('[bank-v2-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema 69.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.65', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75: db_meta schema_version = 75', schemaRow?.value === '75', `schema=${schemaRow?.value}`);
    const trCols = db.prepare('PRAGMA table_info(transfers)').all().map((c) => c.name);
    check('Skema 69: transfers.speed_fee ada', trCols.includes('speed_fee'));
    check('Skema 69: transfers.speed_tier ada', trCols.includes('speed_tier'));
    const pbCols = db.prepare('PRAGMA table_info(player_banks)').all().map((c) => c.name);
    check('Skema 69: player_banks.fee_earned_idr ada', pbCols.includes('fee_earned_idr'));
    check('Skema 69: player_banks.fee_earned_gold ada', pbCols.includes('fee_earned_gold'));

    // Daftar 4 pemain: pemilik, pengirim, penerima, tanpa-negara.
    const jarO = makeJar(BASE);
    const jarS = makeJar(BASE);
    const jarR = makeJar(BASE);
    const jarN = makeJar(BASE);
    const rO = await api(jarO, '/api/auth/register', { email: 'domV2O@test.local', password: 'rahasia123', username: 'pemilik_v2' });
    check('Daftar pemilik_v2 (API)', rO.status === 200 && rO.data.ok, `status=${rO.status}`);
    const rS = await api(jarS, '/api/auth/register', { email: 'domV2S@test.local', password: 'rahasia123', username: 'pengirim_v2' });
    check('Daftar pengirim_v2 (API)', rS.status === 200 && rS.data.ok, `status=${rS.status}`);
    const rR = await api(jarR, '/api/auth/register', { email: 'domV2R@test.local', password: 'rahasia123', username: 'penerima_v2' });
    check('Daftar penerima_v2 (API)', rR.status === 200 && rR.data.ok, `status=${rR.status}`);
    const rN = await api(jarN, '/api/auth/register', { email: 'domV2N@test.local', password: 'rahasia123', username: 'tanpa_negara_v2' });
    check('Daftar tanpa_negara_v2 (API)', rN.status === 200 && rN.data.ok, `status=${rN.status}`);
    const owner = await me(jarO);
    const sender = await me(jarS);
    const receiver = await me(jarR);
    const noCt = await me(jarN);

    // Pemilik: Level 10 + emas, dirikan negara, patok wilayah JWRp 1,83.
    db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(owner.id);
    const found = await api(jarO, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Pemilik mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const owned = db.prepare('SELECT id, country_id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, owner.id);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned.id);
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, sender.id);
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, receiver.id);
    db.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(sender.id);
    // Tanpa-negara HARUS benar-benar tanpa negara (domisili acak bisa
    // kebetulan sama dengan wilayah pendiri, 1/17 — pelajaran v7.0.70).
    const freeReg = db.prepare('SELECT id FROM regions WHERE country_id IS NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(freeReg.id, noCt.id);
    const oAfter = await me(jarO);
    check('Setelah dirikan negara: pemilik emas 1900', approx(oAfter.gold, 1900), `gold=${oAfter.gold}`);

    // (2) Bunga TANPA BATAS: dirikan bank tabungan 10% / pinjaman 50%.
    const fb = await api(jarO, '/api/bank/found', { name: 'Bank Nusantara Jaya', savings_rate: 0.10, loan_rate: 0.50 });
    check('Dirikan bank tabungan 10% / pinjaman 50%: ok (dulu 400)', fb.status === 200 && fb.data.ok && /^pb_\d+$/.test(fb.data.code || ''), `status=${fb.status} code=${fb.data.code} ${fb.data.error || ''}`);
    const pbCode = fb.data.code;
    const oAfterFound = await me(jarO);
    check('Biaya pendirian: pemilik emas 1900 − 500 = 1400', approx(oAfterFound.gold, 1400), `gold=${oAfterFound.gold}`);
    const negRate = await api(jarO, '/api/bank/rates', { savings_rate: -0.01, loan_rate: 0.50 });
    check('Bunga tabungan −1%: DITOLAK 400 (min 0 tetap berlaku)', negRate.status === 400, `status=${negRate.status}`);
    const hugeRate = await api(jarO, '/api/bank/rates', { savings_rate: 1.0, loan_rate: 0.80 });
    check('Ubah bunga tabungan 100% / pinjaman 80%: ok (tanpa batas atas)', hugeRate.status === 200 && hugeRate.data.ok, `status=${hugeRate.status} ${hugeRate.data.error || ''}`);
    const backRate = await api(jarO, '/api/bank/rates', { savings_rate: 0.10, loan_rate: 0.50 });
    check('Kembalikan bunga ke 10%/50%: ok', backRate.status === 200 && backRate.data.ok, `status=${backRate.status}`);
    const mine0 = await api(jarO, '/api/bank/mine');
    check('Panel pemilik: fee_earned_idr/gold ada (= 0)', mine0.data.bank?.fee_earned_idr === 0 && mine0.data.bank?.fee_earned_gold === 0,
      `idr=${mine0.data.bank?.fee_earned_idr} gold=${mine0.data.bank?.fee_earned_gold}`);
    check('Panel pemilik: bunga bank 10%/50%', approx(mine0.data.bank?.savings_rate, 0.10) && approx(mine0.data.bank?.loan_rate, 0.50),
      `sav=${mine0.data.bank?.savings_rate} loan=${mine0.data.bank?.loan_rate}`);

    // (3) Perbaikan fallback: pilih bank pemain, lalu myBank harus pb.
    const swPb = await api(jarS, '/api/transfer/bank', { bank: pbCode });
    check('Ganti bank pilihan ke bank pemain: ok', swPb.status === 200 && swPb.data.bank?.id === pbCode, `status=${swPb.status} ${JSON.stringify(swPb.data.bank)}`);
    const tb = await api(jarS, '/api/transfer/banks');
    const tbl = tb.data.banks || [];
    const pbRow = tbl.find((b) => b.id === pbCode);
    check('GET /api/transfer/banks: bank pemain tercantum (kind player + pemilik)', pbRow?.kind === 'player' && pbRow?.owner_name === 'pemilik_v2', JSON.stringify(pbRow));
    check('GET /api/transfer/banks: myBank = bank pemain (BUKAN Parlementer)', tb.data.myBank?.id === pbCode, `myBank=${tb.data.myBank?.id}`);
    const tiers = tb.data.speedTiers || [];
    check('GET /api/transfer/banks: speedTiers kilat 5%/instan + parlementer 2%/1 jam + rakyat 0,5%/6 jam',
      tiers.find((x) => x.id === 'kilat')?.feePct === 0.05 && tiers.find((x) => x.id === 'kilat')?.delayMs === 0
      && tiers.find((x) => x.id === 'parlementer')?.feePct === 0.02 && tiers.find((x) => x.id === 'parlementer')?.delayMs === 3600_000
      && tiers.find((x) => x.id === 'rakyat')?.feePct === 0.005 && tiers.find((x) => x.id === 'rakyat')?.delayMs === 6 * 3600_000,
      JSON.stringify(tiers));
    check('GET /api/transfer/banks: accountFeePct = 1%', tb.data.accountFeePct === 0.01, `accountFeePct=${tb.data.accountFeePct}`);
    const db2 = await api(jarS, '/api/deposit/banks');
    const dpb = (db2.data.banks || []).find((b) => b.id === pbCode);
    check('GET /api/deposit/banks: bank pemain tercantum, rate 3h 1% / 7h 2,33% / 30h 10% (= tabungan 10% × jangka/30)',
      dpb?.kind === 'player' && approx(dpb?.rates?.[3], 0.01) && approx(dpb?.rates?.[7], 0.0233) && approx(dpb?.rates?.[30], 0.10),
      JSON.stringify(dpb?.rates));
    check('GET /api/deposit/banks: myBank = bank pemain (BUKAN Parlementer)', db2.data.myBank?.id === pbCode, `myBank=${db2.data.myBank?.id}`);
    // Tanpa-negara: bank default tetap Parlementer, transfer tetap 400.
    const tbN = await api(jarN, '/api/transfer/banks');
    check('Tanpa-negara: myBank default Parlementer', tbN.data.myBank?.id === 'parlementer', `myBank=${tbN.data.myBank?.id}`);
    const noCtTx = await api(jarN, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 10, speed: 'kilat' });
    check('Tanpa kewarganegaraan: transfer DITOLAK 400', noCtTx.status === 400, `status=${noCtTx.status}`);

    // (4) Transfer kilat via bank pemain, 10 emas: fee 1% = 0,1 (pengirim),
    // biaya kecepatan 5% = 0,5 (bank/pemilik). Pemilik: 1400 − 0,5 + 0,1.
    const t1 = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 10, speed: 'kilat' });
    check('Transfer kilat via bank pemain: ok, done, fee 0,1 + speedFee 0,5',
      t1.status === 200 && t1.data.ok && t1.data.status === 'done' && approx(t1.data.fee, 0.1) && approx(t1.data.speedFee, 0.5)
      && t1.data.speedTier === 'kilat' && t1.data.speedBorneBy === 'Bank Nusantara Jaya',
      `status=${t1.status} fee=${t1.data.fee} speedFee=${t1.data.speedFee} tier=${t1.data.speedTier}`);
    const sAfter1 = await me(jarS);
    const rAfter1 = await me(jarR);
    const oAfter1 = await me(jarO);
    check('Kilat: pengirim emas 1000 − 10,1 = 989,9', approx(sAfter1.gold, 989.9), `gold=${sAfter1.gold}`);
    check('Kilat: penerima emas 50 + 10 penuh = 60', approx(rAfter1.gold, 60), `gold=${rAfter1.gold}`);
    check('Kilat: pemilik emas 1400 − 0,5 + 0,1 = 1399,6', approx(oAfter1.gold, 1399.6), `gold=${oAfter1.gold}`);
    const mine1 = await api(jarO, '/api/bank/mine');
    check('Kilat: fee_earned_gold pemilik = 0,1', approx(mine1.data.bank?.fee_earned_gold, 0.1), `fee_earned_gold=${mine1.data.bank?.fee_earned_gold}`);
    const hist1 = await api(jarS, '/api/transfer/history');
    check('Riwayat: speed_fee 0,5 + speed_tier kilat + bank pb',
      (hist1.data.transfers || []).some((x) => x.direction === 'out' && x.status === 'done' && approx(x.amount, 10) && approx(x.speedFee, 0.5) && x.speedTier === 'kilat' && x.bank === pbCode),
      JSON.stringify((hist1.data.transfers || []).map((x) => [x.amount, x.speedFee, x.speedTier, x.bank])));

    // (5) Transfer rakyat via bank pemain, 20 emas: fee 0,2; speedFee 0,1.
    const t2 = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 20, speed: 'rakyat' });
    check('Transfer rakyat via bank pemain: ok, pending, fee 0,2 + speedFee 0,1',
      t2.status === 200 && t2.data.status === 'pending' && approx(t2.data.fee, 0.2) && approx(t2.data.speedFee, 0.1) && t2.data.speedTier === 'rakyat',
      `status=${t2.status} fee=${t2.data.fee} speedFee=${t2.data.speedFee}`);
    const sAfter2 = await me(jarS);
    const rAfter2 = await me(jarR);
    const oAfter2 = await me(jarO);
    check('Rakyat: pengirim emas 989,9 − 20,2 = 969,7', approx(sAfter2.gold, 969.7), `gold=${sAfter2.gold}`);
    check('Rakyat: penerima BELUM bertambah (emas tetap 60)', approx(rAfter2.gold, 60), `gold=${rAfter2.gold}`);
    check('Rakyat: pemilik emas 1399,6 − 0,1 + 0,2 = 1399,7', approx(oAfter2.gold, 1399.7), `gold=${oAfter2.gold}`);
    const mine2 = await api(jarO, '/api/bank/mine');
    check('Rakyat: fee_earned_gold pemilik = 0,3', approx(mine2.data.bank?.fee_earned_gold, 0.3), `fee_earned_gold=${mine2.data.bank?.fee_earned_gold}`);
    db.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, sender.id);
    await api(jarS, '/api/me');
    await sleep(500);
    const rAfter2b = await me(jarR);
    check('Setelah jatuh tempo + tick: penerima emas 60 + 20 = 80', approx(rAfter2b.gold, 80), `gold=${rAfter2b.gold}`);

    // (6) Pemilik tidak cukup dana menanggung kecepatan → 400, pengirim utuh.
    db.prepare('UPDATE citizens SET gold = 0 WHERE id = ?').run(owner.id);
    const tPoor = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 10, speed: 'kilat' });
    check('Pemilik emas 0: transfer kilat DITOLAK 400 (pilih lebih lambat)',
      tPoor.status === 400 && /lebih lambat/.test(tPoor.data.error || ''), `status=${tPoor.status} ${tPoor.data.error || ''}`);
    const sAfterPoor = await me(jarS);
    check('Transfer ditolak: pengirim emas tetap 969,7', approx(sAfterPoor.gold, 969.7), `gold=${sAfterPoor.gold}`);
    db.prepare('UPDATE citizens SET gold = 100 WHERE id = ?').run(owner.id);
    const tSlow = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 10, speed: 'rakyat' });
    check('Pemilik emas 100: transfer rakyat ok (speedFee 0,05)', tSlow.status === 200 && tSlow.data.status === 'pending' && approx(tSlow.data.speedFee, 0.05),
      `status=${tSlow.status} speedFee=${tSlow.data.speedFee}`);
    const oAfterSlow = await me(jarO);
    const sAfterSlow = await me(jarS);
    check('Rakyat lambat: pengirim emas 969,7 − 10,1 = 959,6', approx(sAfterSlow.gold, 959.6), `gold=${sAfterSlow.gold}`);
    check('Rakyat lambat: pemilik emas 100 − 0,05 + 0,1 = 100,05', approx(oAfterSlow.gold, 100.05), `gold=${oAfterSlow.gold}`);
    const mine3 = await api(jarO, '/api/bank/mine');
    check('Rakyat lambat: fee_earned_gold pemilik = 0,4', approx(mine3.data.bank?.fee_earned_gold, 0.4), `fee_earned_gold=${mine3.data.bank?.fee_earned_gold}`);
    db.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, sender.id);
    await api(jarS, '/api/me');
    await sleep(500);
    const rAfterSlow = await me(jarR);
    check('Setelah jatuh tempo: penerima emas 80 + 10 = 90', approx(rAfterSlow.gold, 90), `gold=${rAfterSlow.gold}`);

    // (7) Bank sistem: fee masuk kas negara; biaya kecepatan hangus.
    const treBefore = db.prepare('SELECT treasury, treasury_usd FROM country WHERE id = ?').get(owned.country_id);
    const swSys = await api(jarS, '/api/transfer/bank', { bank: 'parlementer' });
    check('Ganti bank pilihan ke Parlementer: ok', swSys.status === 200 && swSys.data.bank?.id === 'parlementer', `status=${swSys.status}`);
    const tSys = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 10, speed: 'kilat' });
    check('Transfer kilat via Parlementer: ok, done, fee 0,1 + speedFee 0,5',
      tSys.status === 200 && tSys.data.status === 'done' && approx(tSys.data.fee, 0.1) && approx(tSys.data.speedFee, 0.5),
      `status=${tSys.status} fee=${tSys.data.fee} speedFee=${tSys.data.speedFee}`);
    const sAfterSys = await me(jarS);
    const rAfterSys = await me(jarR);
    const oAfterSys = await me(jarO);
    check('Sistem: pengirim emas 959,6 − 10,1 = 949,5', approx(sAfterSys.gold, 949.5), `gold=${sAfterSys.gold}`);
    check('Sistem: penerima emas 90 + 10 = 100', approx(rAfterSys.gold, 100), `gold=${rAfterSys.gold}`);
    check('Sistem: pemilik bank pemain TIDAK berubah (emas tetap 100,05)', approx(oAfterSys.gold, 100.05), `gold=${oAfterSys.gold}`);
    const treAfter = db.prepare('SELECT treasury, treasury_usd FROM country WHERE id = ?').get(owned.country_id);
    check('Sistem: kas negara (emas) + 0,1 fee transfer', approx(Number(treAfter.treasury) - Number(treBefore.treasury), 0.1),
      `before=${treBefore.treasury} after=${treAfter.treasury}`);
    const feeTx = db.prepare("SELECT COUNT(*) AS n FROM treasury_tx WHERE kind = 'fee_transfer' AND country_id = ?").get(owned.country_id);
    check('Sistem: treasury_tx fee_transfer tercatat', Number(feeTx.n) >= 1, `n=${feeTx.n}`);

    // (8) Deposito di bank pemain: 10 emas 30 hari, rate 10%, bunga 1.
    const swPb2 = await api(jarS, '/api/transfer/bank', { bank: pbCode });
    check('Ganti bank pilihan kembali ke bank pemain: ok', swPb2.status === 200 && swPb2.data.bank?.id === pbCode, `status=${swPb2.status}`);
    const d1 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 30, amount: 10 });
    check('Deposito 10 emas 30h di bank pemain: ok, bank pb, rate 10%, bunga 1',
      d1.status === 200 && d1.data.bank?.id === pbCode && approx(d1.data.rate, 0.10) && approx(d1.data.interest, 1),
      `status=${d1.status} bank=${d1.data.bank?.id} rate=${d1.data.rate} interest=${d1.data.interest}`);
    const sAfterD1 = await me(jarS);
    check('Deposito: pengirim emas 949,5 − 10 = 939,5', approx(sAfterD1.gold, 939.5), `gold=${sAfterD1.gold}`);
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d1.data.id);
    await api(jarS, '/api/me');
    await sleep(500);
    const sAfterM1 = await me(jarS);
    const oAfterM1 = await me(jarO);
    check('Jatuh tempo: pengirim emas 939,5 + 11 = 950,5', approx(sAfterM1.gold, 950.5), `gold=${sAfterM1.gold}`);
    check('Jatuh tempo: pemilik bayar bunga — emas 100,05 − 1 = 99,05', approx(oAfterM1.gold, 99.05), `gold=${oAfterM1.gold}`);
    const myDeps1 = await api(jarS, '/api/deposit');
    check('Deposito jatuh tempo berstatus matured',
      (myDeps1.data.deposits || []).some((x) => x.id === d1.data.id && x.status === 'matured' && approx(x.interest, 1)),
      JSON.stringify((myDeps1.data.deposits || []).map((x) => [x.id, x.status, x.interest])));

    // (8b) Bunga hangus: pemilik emas 0 saat deposito kedua jatuh tempo.
    const d2 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 30, amount: 10 });
    check('Deposito kedua 10 emas 30h: ok, bunga 1', d2.status === 200 && approx(d2.data.interest, 1), `status=${d2.status} interest=${d2.data.interest}`);
    db.prepare('UPDATE citizens SET gold = 0 WHERE id = ?').run(owner.id);
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d2.data.id);
    await api(jarS, '/api/me');
    await sleep(500);
    const sAfterM2 = await me(jarS);
    const oAfterM2 = await me(jarO);
    check('Bunga hangus: pengirim terima pokok saja (950,5 − 10 + 10 = 950,5)', approx(sAfterM2.gold, 950.5), `gold=${sAfterM2.gold}`);
    check('Bunga hangus: pemilik emas tetap 0', approx(oAfterM2.gold, 0), `gold=${oAfterM2.gold}`);
    const myDeps2 = await api(jarS, '/api/deposit');
    check('Bunga hangus: baris deposito interest = 0 (tidak bisa diklaim susulan)',
      (myDeps2.data.deposits || []).some((x) => x.id === d2.data.id && x.status === 'matured' && approx(x.interest, 0)),
      JSON.stringify((myDeps2.data.deposits || []).map((x) => [x.id, x.status, x.interest])));
    const notifO = await api(jarO, '/api/notifications');
    check('Bunga hangus: pemilik dapat notifikasi BANK',
      (notifO.data.notifications || []).some((n) => n.category === 'BANK' && /hangus/.test(n.title || '')), `n=${(notifO.data.notifications || []).length}`);
    db.prepare('UPDATE citizens SET gold = 100 WHERE id = ?').run(owner.id);

    // (9) Statis: pemilih kecepatan + modul bank-transfer + panduan + i18n.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: ROUTES.transfer punya pemilih kecepatan (tr-speed)",
      appText.includes('id="tr-speed"'), 'tr-speed');
    check("Statis: ROUTES.transfer memakai BankTransfer.calc + kirim speed",
      appText.includes('BankTransfer.calc') && appText.includes('speed: tier'), 'BankTransfer');
    const btJs = await (await fetch(BASE + '/js/bank-transfer.js')).text();
    check("Statis: public/js/bank-transfer.js tersaji (BankTransfer global)",
      btJs.includes('const BankTransfer') && btJs.includes('ACCOUNT_FEE_PCT'), 'bank-transfer.js');
    const menuJs = await (await fetch(BASE + '/js/bank-menu.js')).text();
    check('Statis: bank-menu.js tanpa max="5"/max="30" + hint tanpa batas atas',
      !menuJs.includes('max="5"') && !menuJs.includes('max="30"') && menuJs.includes('tanpa batas atas'), 'bank-menu.js');
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{\s*id: '[^']+', cat: '/g) || [];
    check('Statis: panduan ekonomi-28 ada (total 262)',
      guideJs.includes("id: 'ekonomi-28'") && guideIds.length === 262, `total=${guideIds.length}`);
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("Statis: i18n transfer.speed + bank.feeEarned ada (id+en)",
      (i18nJs.match(/'transfer\.speed'/g) || []).length >= 2 && (i18nJs.match(/'bank\.feeEarned'/g) || []).length >= 2,
      `speed=${(i18nJs.match(/'transfer\.speed'/g) || []).length} feeEarned=${(i18nJs.match(/'bank\.feeEarned'/g) || []).length}`);

    // (10) Halaman #/transfer + #/bank ter-render di browser.
    const domT = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(domT);
    const renderedT = await waitFor(() => {
      const t = domT.window.document.body?.textContent || '';
      return (t.includes('TRANSFER KEKAYAAN') && t.includes('Bank Nusantara Jaya') && t.includes('Kecepatan')) ? t : null;
    }, 12000);
    check('Halaman #/transfer ter-render (judul + Bank Nusantara Jaya + Kecepatan)', !!renderedT);
    const domB = await bootDom(BASE + '/#/bank', jarO);
    doms.push(domB);
    const renderedB = await waitFor(() => {
      const t = domB.window.document.body?.textContent || '';
      return (t.includes('Bank Nusantara Jaya') && t.includes('Pendapatan fee transfer')) ? t : null;
    }, 12000);
    check('Halaman #/bank ter-render (Bank Nusantara Jaya + Pendapatan fee transfer)', !!renderedB);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-v2-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-v2-dom] ERROR:', e); process.exitCode = 1; });
