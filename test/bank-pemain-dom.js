// Parlementer — tes DOM Bank Pemain + Pinjaman (v7.0.67, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 30 Nov 2026 10:32–10:34 WIB):
//   (1) /api/world melaporkan versi 7.0.67; skema 64 (player_banks,
//       bank_loans, citizens.bank_code + savings_accrued_at,
//       regions.currency_code + exchange_rate — backfill v7.0.46);
//   (2) GET /api/bank/list: 3 bank sistem (Kilat 30h 8%, Parlementer 5%,
//       Rakyat 3%) + bank pemain sesudah didirikan; bank pilihan default
//       'parlementer';
//   (3) Dirikan bank: level <10 DITOLAK, nama pendek DITOLAK, bunga
//       NEGATIF DITOLAK, nama bank sistem DITOLAK, duplikat DITOLAK, max 1
//       bank; bunga di atas batas LAMA (5%/30%) kini DIIZINKAN (v7.0.72,
//       tanpa batas atas): dirikan tabungan 10% + ubah pinjaman ke 50% ok;
//       berhasil: biaya 500 emas, kode pb_<id>, pemilik jadi penabung;
//   (4) Pilih bank: pindah ke bank pemain (gratis, instan); tanpa negara 400;
//   (5) Pinjam: tanpa negara 400, jangka salah 400, bank tak dikenal 400,
//       di bawah minimum 400, di atas batas 10× kekayaan 400, bank tanpa simpanan
//       400 (pagu = total simpanan); berhasil: pokok masuk saldo, bunga
//       sesuai jangka (30h penuh, 7h = bunga×7/30);
//   (6) Lunasi lebih awal: pokok + bunga penuh; bunga masuk saldo pemilik
//       bank; pinjaman jadi 'repaid';
//   (7) Telat: setelah due_at + tick, status 'overdue' + blocked=true +
//       pinjam baru DITOLAK; pelunasan kena denda +1%/hari (maks +30%);
//   (8) Bunga tabungan harian (bank pemain saja): penabung +saldo×(bunga/30)
//       per hari, dibayar dari saldo pemilik; pemilik tidak dibungai;
//   (9) Panel pemilik: penabung + pinjaman + bunga diterima/dibayar;
//  (10) Statis: ROUTES.transfer memanggil /api/bank/list+loan+choose+repay
//       + panduan ekonomi-25 (total 250) + i18n bank.* id+en; halaman
//       #/transfer ter-render (DAFTAR BANK + Bank Nusantara Jaya +
//       PINJAMAN (HUTANG)). v7.0.69: pendirian + ubah bunga PINDAH ke
//       #/bank (public/js/bank-menu.js) — bukan lagi di ROUTES.transfer.
//  (12) MATA UANG DAERAH (v7.0.67 — adaptasi dari semantik lama):
//       pemain JWRp 10.554.000 kurs 1,734 (≈ USD 1.000) limitnya ≈ 10.000
//       USD (≈ 105,5 jt lokal) — BUKAN triliunan. Di semantik lama
//       (citizens.usd dibaca mentah sebagai USD), limitnya jadi
//       105.540.000 USD dan pinjaman 200.000.000 lokal akan LOLOS —
//       cek (12) membedakan keduanya (lihat kontrol negatif di laporan).
// SEMANTIK PASCA-v7.0.46 (lihat src/api-bank.js): citizens.usd = UNIT LOKAL
// mata uang daerah domisili; semua pinjaman tersimpan ACUAN USD; klien
// mengirim/menerima unit lokal. Fixture di sini memakai wilayah kurs 1,83
// (faktor tepat 10.000 lokal per USD — angka bulat): usd 10.000 lama → 100.000.000
// lokal; usd 1.000 → 10.000.000 lokal; pinjaman 5.000 USD → 50.000.000 lokal.
// Emas TIDAK berubah. deposits_idr (API) = acuan USD; deposits_idr_local =
// nilai itu dalam mata uang daerah pemanggil. Bunga tabungan: dihitung dari
// nilai acuan-USD simpanan (13,33 USD / 2 hari) lalu dibayar dalam lokal
// (133.300) — BUKAN 13.333,33 (pembulatan USD dulu, seperti deposito).
// Aturan yang disengaja (lihat src/api-bank.js): bunga flat per jangka
// (1 hari dunia = 24 jam nyata); pelunasan sekaligus; denda telat +1%/hari
// maks +30%; batas pinjaman 10× kekayaan (saldo lokal → acuan USD + emas ×
// kurs tengah FX), kekayaan 0 = tidak bisa pinjam;
// bank tidak boleh meminjamkan melebihi total simpanannya; bunga pinjaman
// bank pemain masuk ke pemilik, bank sistem masuk kas negara peminjam;
// memakai bank butuh kewarganegaraan (seperti transfer + KTP).
// Jalankan: node test/bank-pemain-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3525;
const DB_PATH = '/tmp/parlementer-bank-pemain-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.72';
const DAY_MS = 24 * 60 * 60 * 1000;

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

  console.log('[bank-pemain-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-pemain-test-secret' },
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
    if (!up) { console.log('[bank-pemain-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.72', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 68: db_meta schema_version = 68', schemaRow?.value === '68', `schema=${schemaRow?.value}`);
    for (const tbl of ['player_banks', 'bank_loans']) {
      const t = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(tbl);
      check(`Skema 68: tabel ${tbl} ada`, !!t);
    }
    const cols = db.prepare('PRAGMA table_info(citizens)').all().map((c) => c.name);
    check('Skema 68: citizens.bank_code ada', cols.includes('bank_code'));
    check('Skema 68: citizens.savings_accrued_at ada', cols.includes('savings_accrued_at'));
    const regionCols = db.prepare('PRAGMA table_info(regions)').all().map((c) => c.name);
    check('Skema 68: regions.currency_code + exchange_rate ada (backfill v7.0.46)', regionCols.includes('currency_code') && regionCols.includes('exchange_rate'));

    // (2) Daftar 4 pemain: pemilik, penabung, peminjam, tanpa-negara.
    const jarO = makeJar(BASE);
    const jarD = makeJar(BASE);
    const jarB = makeJar(BASE);
    const jarN = makeJar(BASE);
    const jarZ = makeJar(BASE);
    const rO = await api(jarO, '/api/auth/register', { email: 'domBkO@test.local', password: 'rahasia123', username: 'pemilik_bank' });
    check('Daftar pemilik_bank (API)', rO.status === 200 && rO.data.ok, `status=${rO.status}`);
    const rD = await api(jarD, '/api/auth/register', { email: 'domBkD@test.local', password: 'rahasia123', username: 'penabung_bank' });
    check('Daftar penabung_bank (API)', rD.status === 200 && rD.data.ok, `status=${rD.status}`);
    const rB = await api(jarB, '/api/auth/register', { email: 'domBkB@test.local', password: 'rahasia123', username: 'peminjam_bank' });
    check('Daftar peminjam_bank (API)', rB.status === 200 && rB.data.ok, `status=${rB.status}`);
    const rN = await api(jarN, '/api/auth/register', { email: 'domBkN@test.local', password: 'rahasia123', username: 'tanpa_negara_bank' });
    check('Daftar tanpa_negara_bank (API)', rN.status === 200 && rN.data.ok, `status=${rN.status}`);
    const rZ = await api(jarZ, '/api/auth/register', { email: 'domBkZ@test.local', password: 'rahasia123', username: 'miskin_bank' });
    check('Daftar miskin_bank (API)', rZ.status === 200 && rZ.data.ok, `status=${rZ.status}`);
    const owner = await me(jarO);
    const depos = await me(jarD);
    const borr = await me(jarB);
    const noCt = await me(jarN);
    const zeroW = await me(jarZ);

    // Pemilik: Level 10 + emas, lalu dirikan negara (syarat bank).
    // v7.0.67: saldo dalam UNIT LOKAL. Wilayah negara ini kurs 1,83
    // (faktor tepat 10.000 lokal per USD): usd 10.000 lama = 100.000.000 lokal.
    db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(owner.id);
    const found = await api(jarO, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Pemilik mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const owned = db.prepare('SELECT id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, owner.id);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned.id);
    // Penabung + peminjam jadi warga negara itu (pindah home_region).
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, depos.id);
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, borr.id);
    db.prepare('UPDATE citizens SET level = 10, gold = 100, usd = 10000000 WHERE id = ?').run(borr.id);
    // Kaya-nol: Level 10 tapi saldo + emas 0 → kekayaan 0 → limit pinjam 0
    // (membuktikan limit ikut kekayaan, bukan level).
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, zeroW.id);
    db.prepare('UPDATE citizens SET level = 10, gold = 0, usd = 0 WHERE id = ?').run(zeroW.id);
    db.prepare('UPDATE citizens SET gold = 1000, usd = 100000000 WHERE id = ?').run(depos.id);
    // v7.0.70: tanpa-negara HARUS benar-benar tanpa negara — domisili awal
    // acak (ORDER BY RANDOM saat registrasi) bisa kebetulan SAMA dengan
    // wilayah pendiri (1/17) sehingga diam-diam bernegara → pilih bank +
    // pinjam lolos (200) dan 7 cek runtuh (flake CI vehicle v7.0.70).
    // Patok ke wilayah merdeka mana pun (country_id NULL).
    const freeReg = db.prepare('SELECT id FROM regions WHERE country_id IS NULL LIMIT 1').get();
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(freeReg.id, noCt.id);
    // Pemilik: emas 2000 − 100 (negara) = 1900.
    const oAfter = await me(jarO);
    check('Setelah dirikan negara: pemilik emas 1900', approx(oAfter.gold, 1900), `gold=${oAfter.gold}`);

    // (2b) Daftar bank: 3 sistem, default 'parlementer'.
    const list1 = await api(jarO, '/api/bank/list');
    const bl1 = list1.data.banks || [];
    check('GET /api/bank/list: 3 bank sistem', bl1.length === 3, `n=${bl1.length}`);
    const byCode1 = Object.fromEntries(bl1.map((b) => [b.code, b]));
    check('Bank sistem: Kilat 30h 8%, Parlementer 5%, Rakyat 3%',
      byCode1.kilat?.loan_rates?.[30] === 0.08 && byCode1.parlementer?.loan_rates?.[30] === 0.05 && byCode1.rakyat?.loan_rates?.[30] === 0.03,
      JSON.stringify(bl1.map((b) => [b.code, b.loan_rates?.[30]])));
    check('Bank sistem: tabungan null (ranah deposito)', bl1.every((b) => b.savings_rate === null), JSON.stringify(bl1.map((b) => b.savings_rate)));
    check("Bank pilihan default 'parlementer'", list1.data.myBank === 'parlementer', `myBank=${list1.data.myBank}`);
    check('Bank Parlementer: penabung = semua warga (default)', (byCode1.parlementer?.depositors || 0) >= 4, `depositors=${byCode1.parlementer?.depositors}`);

    // (3) Validasi dirikan bank.
    // peminjam sudah Level 10 di DB — pakai tanpa-negara (level 1) untuk cek level.
    const lowLvl2 = await api(jarN, '/api/bank/found', { name: 'Bank Kecil', savings_rate: 0.01, loan_rate: 0.08 });
    check('Dirikan bank level 1: DITOLAK 400', lowLvl2.status === 400, `status=${lowLvl2.status} ${lowLvl2.data.error || ''}`);
    const shortName = await api(jarO, '/api/bank/found', { name: 'AB', savings_rate: 0.01, loan_rate: 0.08 });
    check('Nama bank 2 huruf: DITOLAK 400', shortName.status === 400, `status=${shortName.status}`);
    const negSav = await api(jarO, '/api/bank/found', { name: 'Bank Negatif', savings_rate: -0.01, loan_rate: 0.08 });
    check('Bunga tabungan −1%: DITOLAK 400 (min 0 tetap berlaku)', negSav.status === 400, `status=${negSav.status}`);
    const sysName = await api(jarO, '/api/bank/found', { name: 'Bank Parlementer', savings_rate: 0.01, loan_rate: 0.08 });
    check('Nama bank sistem: DITOLAK 400', sysName.status === 400, `status=${sysName.status}`);

    // (3b) Dirikan bank sukses: tabungan 10% (dulu DITOLAK — v7.0.72 tanpa
    // batas atas), pinjaman 8%; lalu ubah pinjaman ke 50% (dulu DITOLAK),
    // lalu kembalikan ke 2%/10% untuk perhitungan pinjaman di bawah.
    const fb = await api(jarO, '/api/bank/found', { name: 'Bank Nusantara Jaya', savings_rate: 0.10, loan_rate: 0.08 });
    check('Dirikan Bank Nusantara Jaya: ok, kode pb_<id> (tabungan 10% — tanpa batas)', fb.status === 200 && fb.data.ok && /^pb_\d+$/.test(fb.data.code || ''), `status=${fb.status} code=${fb.data.code}`);
    const pbCode = fb.data.code;
    const oAfterFound = await me(jarO);
    check('Biaya pendirian: pemilik emas 1900 − 500 = 1400', approx(oAfterFound.gold, 1400), `gold=${oAfterFound.gold}`);
    check('Setelah dirikan: bank_code pemilik = kode bank', oAfterFound.bank_code === pbCode, `bank_code=${oAfterFound.bank_code}`);
    const dupName = await api(jarO, '/api/bank/found', { name: 'bank nusantara jaya', savings_rate: 0.01, loan_rate: 0.08 });
    check('Nama duplikat (beda kapital): DITOLAK 400', dupName.status === 400, `status=${dupName.status}`);
    const secondBank = await api(jarO, '/api/bank/found', { name: 'Bank Kedua', savings_rate: 0.01, loan_rate: 0.08 });
    check('Bank kedua untuk pemilik sama: DITOLAK 400', secondBank.status === 400, `status=${secondBank.status}`);
    const uncappedLoan = await api(jarO, '/api/bank/rates', { savings_rate: 0.10, loan_rate: 0.50 });
    check('Ubah bunga pinjaman 50%: ok (tanpa batas)', uncappedLoan.status === 200 && uncappedLoan.data.ok, `status=${uncappedLoan.status}`);
    const backRate = await api(jarO, '/api/bank/rates', { savings_rate: 0.02, loan_rate: 0.10 });
    check('Kembalikan bunga ke 2%/10%: ok', backRate.status === 200 && backRate.data.ok, `status=${backRate.status}`);
    const list2 = await api(jarO, '/api/bank/list');
    const bl2 = list2.data.banks || [];
    const pb = bl2.find((b) => b.code === pbCode);
    check('Daftar bank kini 4 (3 sistem + 1 pemain)', bl2.length === 4, `n=${bl2.length}`);
    check('Bank pemain: nama + pemilik + bunga 2%/10% + 1 penabung (pemilik)',
      pb?.name === 'Bank Nusantara Jaya' && pb?.owner_name === 'pemilik_bank' && pb?.savings_rate === 0.02 && pb?.loan_rate === 0.10 && pb?.depositors === 1,
      JSON.stringify(pb));
    check('Bank pemain: loan_rates 7h = 10%×7/30 ≈ 2,33%, 30h = 10%',
      approx(pb?.loan_rates?.[7], 0.0233) && pb?.loan_rates?.[30] === 0.10, JSON.stringify(pb?.loan_rates));

    // (4) Pilih bank: penabung pindah ke bank pemain.
    const chN = await api(jarN, '/api/bank/choose', { bank_code: pbCode });
    check('Tanpa kewarganegaraan: pilih bank DITOLAK 400', chN.status === 400, `status=${chN.status}`);
    const chBad = await api(jarD, '/api/bank/choose', { bank_code: 'bank_palsu' });
    check('Bank tidak dikenal: pilih DITOLAK 400', chBad.status === 400, `status=${chBad.status}`);
    const chD = await api(jarD, '/api/bank/choose', { bank_code: pbCode });
    check('Penabung pilih Bank Nusantara Jaya: ok', chD.status === 200 && chD.data.bank_code === pbCode, `status=${chD.status}`);
    const dAfter = await me(jarD);
    check('Setelah pilih: bank_code penabung = pb', dAfter.bank_code === pbCode, `bank_code=${dAfter.bank_code}`);
    const list3 = await api(jarO, '/api/bank/list');
    const pb3 = (list3.data.banks || []).find((b) => b.code === pbCode);
    check('Bank pemain kini 2 penabung (pemilik + penabung)', pb3?.depositors === 2, `depositors=${pb3?.depositors}`);
    check('Total simpanan bank pemain: usd 100000000 + 100000000 lokal = 20000 USD, emas 1400 + 1000 = 2400',
      approx(pb3?.deposits_idr, 20000) && approx(pb3?.deposits_gold, 2400), `idr=${pb3?.deposits_idr} gold=${pb3?.deposits_gold}`);
    check('Total simpanan bank pemain (lokal): deposits_idr_local ≈ 200.000.000',
      approx(pb3?.deposits_idr_local, 200000000), `idr_local=${pb3?.deposits_idr_local}`);

    // (4b) Ubah bunga: pemilik naikkan tabungan 2% → 3% (pakai 2% untuk
    // perhitungan bunga di bawah — jadi kembalikan ke 2% dulu).
    const badRate = await api(jarO, '/api/bank/rates', { savings_rate: 0.5, loan_rate: 0.1 });
    check('Ubah bunga tabungan 50%: ok (tanpa batas v7.0.72)', badRate.status === 200 && badRate.data.ok, `status=${badRate.status}`);
    const notOwner = await api(jarD, '/api/bank/rates', { savings_rate: 0.02, loan_rate: 0.1 });
    check('Bukan pemilik: ubah bunga DITOLAK 404', notOwner.status === 404, `status=${notOwner.status}`);
    const okRate = await api(jarO, '/api/bank/rates', { savings_rate: 0.02, loan_rate: 0.10 });
    check('Pemilik ubah bunga: ok', okRate.status === 200 && okRate.data.ok, `status=${okRate.status}`);

    // (5) Validasi pinjam.
    const lnNoCt = await api(jarN, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 5, term_days: 30 });
    check('Tanpa kewarganegaraan: pinjam DITOLAK 400', lnNoCt.status === 400, `status=${lnNoCt.status}`);
    const lnTerm = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 5, term_days: 10 });
    check('Jangka 10 hari: DITOLAK 400', lnTerm.status === 400, `status=${lnTerm.status}`);
    const lnBank = await api(jarB, '/api/bank/loan', { bank_code: 'bank_palsu', currency: 'gold', amount: 5, term_days: 30 });
    check('Bank tidak dikenal: pinjam DITOLAK 400', lnBank.status === 400, `status=${lnBank.status}`);
    const lnMin = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 0.5, term_days: 30 });
    check('Pinjam 0,5 emas: DITOLAK 400 (min 1 emas)', lnMin.status === 400, `status=${lnMin.status}`);
    const lnCap = await api(jarB, '/api/bank/loan', { bank_code: 'rakyat', currency: 'gold', amount: 5, term_days: 30 });
    check('Pinjam dari Rakyat (simpanan 0): DITOLAK 400 (pagu bank)', lnCap.status === 400, `status=${lnCap.status} ${lnCap.data.error || ''}`);
    // Peminjam: usd 10.000.000 lokal (= 1.000 USD kurs 1,83) + emas 100 ×
    // kurs acuan 10 = kekayaan 2000 USD → limit 10× = 20000 USD
    // (200.000.000 lokal) / 2000 emas.
    const lnMinIdr = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 5000, term_days: 30 });
    check('Pinjam 5.000 lokal (= Rp9.150 < Rp100.000): DITOLAK 400 (min Rp100.000)', lnMinIdr.status === 400, `status=${lnMinIdr.status} ${lnMinIdr.data.error || ''}`);
    const lnLimitIdr = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 250000000, term_days: 30 });
    check('Pinjam 250.000.000 lokal (> 10× kekayaan ≈ 200.000.000 lokal): DITOLAK 400', lnLimitIdr.status === 400 && (lnLimitIdr.data.error || '').includes('10× kekayaan'), `status=${lnLimitIdr.status} ${lnLimitIdr.data.error || ''}`);
    const lnLimitGold = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 2100, term_days: 30 });
    check('Pinjam 2100 emas (> 10× kekayaan ≈ 2000 emas): DITOLAK 400', lnLimitGold.status === 400 && (lnLimitGold.data.error || '').includes('2.000 emas'), `status=${lnLimitGold.status} ${lnLimitGold.data.error || ''}`);
    const lnZero = await api(jarZ, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 1, term_days: 30 });
    check('Kekayaan 0 (level 10): pinjam 1 emas DITOLAK 400 (limit 0)', lnZero.status === 400 && (lnZero.data.error || '').includes('10× kekayaan'), `status=${lnZero.status} ${lnZero.data.error || ''}`);

    // (5b) Pinjam sukses: 10 emas 30 hari, bunga 10% = 1 emas.
    const l1 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 10, term_days: 30 });
    check('Pinjam 10 emas 30h: ok, bunga 1 emas, total 11', l1.status === 200 && l1.data.ok && approx(l1.data.interest, 1) && approx(l1.data.total_due, 11), `status=${l1.status} interest=${l1.data.interest}`);
    const bAfter1 = await me(jarB);
    check('Pokok masuk saldo: peminjam emas 100 + 10 = 110', approx(bAfter1.gold, 110), `gold=${bAfter1.gold}`);
    // Pinjam 7 hari: bunga = 10% × 7/30 ≈ 2,33% → 10 emas = 0,23.
    const l2 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 10, term_days: 7 });
    check('Pinjam 10 emas 7h: ok, bunga ≈ 0,23', l2.status === 200 && approx(l2.data.rate, 0.0233) && approx(l2.data.interest, 0.23), `status=${l2.status} rate=${l2.data.rate} interest=${l2.data.interest}`);
    const bAfter2 = await me(jarB);
    check('Peminjam emas kini 120', approx(bAfter2.gold, 120), `gold=${bAfter2.gold}`);
    // Pinjam 50.000.000 lokal (= 5000 USD kurs 1,83) 30h dari bank pemain
    // (bunga 10% = 500 USD): jauh di atas batas LAMA (level 10 × Rp500.000
    // ≈ 273 USD) tapi masih dalam batas BARU (10× kekayaan 2000 USD =
    // 20000 USD) — pemain kaya bisa pinjam besar. Pagu bank: simpanan
    // 20000 USD, masih cukup.
    const l3 = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 50000000, term_days: 30 });
    check('Pinjam 50.000.000 lokal 30h: ok, bunga 500 USD, principal 5000 USD', l3.status === 200 && approx(l3.data.interest, 500) && approx(l3.data.principal, 5000), `status=${l3.status} interest=${l3.data.interest} principal=${l3.data.principal}`);
    check('Pinjam lokal: principalLocal 50.000.000 + totalDueLocal 55.000.000', approx(l3.data.principalLocal, 50000000) && approx(l3.data.totalDueLocal, 55000000), `principalLocal=${l3.data.principalLocal} totalDueLocal=${l3.data.totalDueLocal}`);
    const bAfter3 = await me(jarB);
    check('Peminjam usd 10.000.000 + 50.000.000 = 60.000.000', approx(bAfter3.usd, 60000000), `usd=${bAfter3.usd}`);
    const loansB = await api(jarB, '/api/bank/loans');
    check('Riwayat peminjam: 3 pinjaman aktif, blocked=false', (loansB.data.loans || []).length === 3 && loansB.data.blocked === false, `n=${(loansB.data.loans || []).length} blocked=${loansB.data.blocked}`);

    // (6) Lunasi lebih awal (pinjaman 7 hari): pokok 10 + bunga 0,23.
    const repay2 = await api(jarB, `/api/bank/loan/${l2.data.id}/repay`, {});
    check('Lunasi 7h lebih awal: bayar 10,23', repay2.status === 200 && approx(repay2.data.paid, 10.23), `status=${repay2.status} paid=${repay2.data.paid}`);
    const bAfterR = await me(jarB);
    const oAfterR = await me(jarO);
    check('Setelah lunas: peminjam emas 120 − 10,23 = 109,77', approx(bAfterR.gold, 109.77), `gold=${bAfterR.gold}`);
    check('Bunga masuk pemilik: pemilik emas 1400 + 0,23 = 1400,23', approx(oAfterR.gold, 1400.23), `gold=${oAfterR.gold}`);
    const repayAgain = await api(jarB, `/api/bank/loan/${l2.data.id}/repay`, {});
    check('Lunasi pinjaman yang sudah lunas: DITOLAK 400', repayAgain.status === 400, `status=${repayAgain.status}`);
    const repayOther = await api(jarD, `/api/bank/loan/${l1.data.id}/repay`, {});
    check("Lunasi pinjaman orang lain: DITOLAK 403", repayOther.status === 403, `status=${repayOther.status}`);

    // (7) Telat: paksa pinjaman 30h lewat jatuh tempo + tick.
    db.prepare('UPDATE bank_loans SET due_at = ? WHERE id = ?').run(Date.now() - 3600_000, l1.data.id);
    await api(jarB, '/api/me'); // picu maybeTick -> processBankDaily
    await sleep(500);
    const loansB2 = await api(jarB, '/api/bank/loans');
    const l1row = (loansB2.data.loans || []).find((x) => x.id === l1.data.id);
    check("Setelah jatuh tempo + tick: pinjaman 30h jadi 'overdue'", l1row?.status === 'overdue', `status=${l1row?.status}`);
    check('Telat: blocked=true', loansB2.data.blocked === true, `blocked=${loansB2.data.blocked}`);
    const lnBlocked = await api(jarB, '/api/bank/loan', { bank_code: pbCode, currency: 'gold', amount: 1, term_days: 30 });
    check('Punya pinjaman telat: pinjam baru DITOLAK 400', lnBlocked.status === 400, `status=${lnBlocked.status}`);
    // Lunasi telat 1 hari: denda 1% × 11 = 0,11 → total 11,11.
    const repayLate = await api(jarB, `/api/bank/loan/${l1.data.id}/repay`, {});
    check('Lunasi telat 1 hari: bayar 11,11 (denda 0,11)', repayLate.status === 200 && approx(repayLate.data.paid, 11.11) && approx(repayLate.data.penalty, 0.11),
      `status=${repayLate.status} paid=${repayLate.data.paid} penalty=${repayLate.data.penalty}`);
    const bAfterLate = await me(jarB);
    const oAfterLate = await me(jarO);
    check('Setelah lunas telat: peminjam emas 109,77 − 11,11 = 98,66', approx(bAfterLate.gold, 98.66), `gold=${bAfterLate.gold}`);
    check('Pemilik terima bunga+denda: emas 1400,23 + 1,11 = 1401,34', approx(oAfterLate.gold, 1401.34), `gold=${oAfterLate.gold}`);
    const loansB3 = await api(jarB, '/api/bank/loans');
    check('Setelah lunas telat: blocked=false lagi', loansB3.data.blocked === false, `blocked=${loansB3.data.blocked}`);

    // (8) Bunga tabungan harian: penabung (usd 100.000.000 lokal = 10.000 USD,
    // emas 1000) 2 hari di bank pemain bunga 2%/30h → bunga acuan-USD 13,33
    // → dibayar dalam lokal 133.300 (pembulatan USD dulu); emas +1,33;
    // dibayar pemilik (lokalnya juga 133.300 — kurs sama di sini).
    db.prepare('UPDATE citizens SET usd = 100000000, gold = 1000, savings_accrued_at = ? WHERE id = ?').run(Date.now() - 2 * DAY_MS, depos.id);
    // Pemilik: usd 100.000.000, emas 1401,34 (cukup untuk membayar bunga).
    await api(jarD, '/api/me'); // picu tick
    await sleep(500);
    const dAfterSav = await me(jarD);
    const oAfterSav = await me(jarO);
    check('Bunga tabungan 2 hari: penabung usd 100.000.000 + 133.300 = 100.133.300', approx(dAfterSav.usd, 100133300), `usd=${dAfterSav.usd}`);
    check('Bunga tabungan 2 hari: penabung emas 1000 + 1,33 = 1001,33', approx(dAfterSav.gold, 1001.33), `gold=${dAfterSav.gold}`);
    check('Bunga dibayar pemilik: pemilik usd 100.000.000 − 133.300 = 99.866.700', approx(oAfterSav.usd, 99866700), `usd=${oAfterSav.usd}`);
    check('Bunga dibayar pemilik: pemilik emas 1401,34 − 1,33 = 1400,01', approx(oAfterSav.gold, 1400.01), `gold=${oAfterSav.gold}`);

    // (9) Panel pemilik.
    const mine = await api(jarO, '/api/bank/mine');
    check('Panel pemilik: nama bank benar', mine.data.bank?.name === 'Bank Nusantara Jaya', `name=${mine.data.bank?.name}`);
    check('Panel pemilik: penabung termasuk penabung_bank',
      (mine.data.depositors || []).some((d) => d.username === 'penabung_bank'), `n=${(mine.data.depositors || []).length}`);
    check('Panel pemilik: bunga diterima emas ≈ 1,34 (0,23 + 1,11)',
      approx(mine.data.bank?.interest_earned_gold, 1.34), `earned_gold=${mine.data.bank?.interest_earned_gold}`);
    check('Panel pemilik: bunga dibayar usd ≈ 13,33 (acuan USD), emas ≈ 1,33',
      approx(mine.data.bank?.interest_paid_idr, 13.33) && approx(mine.data.bank?.interest_paid_gold, 1.33),
      `paid_idr=${mine.data.bank?.interest_paid_idr} paid_gold=${mine.data.bank?.interest_paid_gold}`);
    check('Panel pemilik: deposits_idr ≈ 20000 USD + deposits_idr_local ≈ 200.000.000',
      approx(mine.data.deposits_idr, 20000) && approx(mine.data.deposits_idr_local, 200000000),
      `idr=${mine.data.deposits_idr} idr_local=${mine.data.deposits_idr_local}`);
    check('Panel pemilik: pinjaman di bankku = 3',
      (mine.data.loans || []).length === 3, `n=${(mine.data.loans || []).length}`);
    const mineNone = await api(jarD, '/api/bank/mine');
    check('Bukan pemilik: panel 404', mineNone.status === 404, `status=${mineNone.status}`);

    // (9b) Lunasi pinjaman idr (l3): pokok 5000 USD + bunga 500 USD = 5500 USD
    // → dibayar dalam lokal 55.000.000; bunga masuk pemilik dalam lokalnya
    // (500 USD = 5.000.000 lokal kurs 1,83).
    const repay3 = await api(jarB, `/api/bank/loan/${l3.data.id}/repay`, {});
    check('Lunasi pinjaman idr: bayar 5500 USD / 55.000.000 lokal', repay3.status === 200 && approx(repay3.data.paid, 5500) && approx(repay3.data.paidLocal, 55000000),
      `status=${repay3.status} paid=${repay3.data.paid} paidLocal=${repay3.data.paidLocal}`);
    const bAfterIdr = await me(jarB);
    const oAfterIdr = await me(jarO);
    check('Setelah lunas idr: peminjam usd 60.000.000 − 55.000.000 = 5.000.000', approx(bAfterIdr.usd, 5000000), `usd=${bAfterIdr.usd}`);
    check('Bunga idr masuk pemilik: pemilik usd 99.866.700 + 5.000.000 = 104.866.700', approx(oAfterIdr.usd, 104866700), `usd=${oAfterIdr.usd}`);

    // (10) Statis: route + panduan + i18n.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: ROUTES.transfer memanggil /api/bank/list + /api/bank/loan + /api/bank/choose",
      appText.includes("api('/api/bank/list')") && appText.includes("post('/api/bank/loan'") && appText.includes("post('/api/bank/choose'"),
      'bank API di app.js');
    check("Statis: ROUTES.transfer memanggil repay (pinjaman tetap di transfer)",
      appText.includes('/repay'),
      'repay');
    const menuJs = await (await fetch(BASE + '/js/bank-menu.js')).text();
    check("Statis (v7.0.69): pendirian + ubah bunga PINDAH ke #/bank (bank-menu.js)",
      menuJs.includes("post('/api/bank/found'") && menuJs.includes("post('/api/bank/rates'") && appText.includes('ROUTES.bank'),
      'found/rates di bank-menu.js');
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("Statis: panduan ekonomi-25 ada (total 251)",
      guideJs.includes("id: 'ekonomi-25'") && guideIds.length === 251, `total=${guideIds.length}`);
    check("Statis: form pinjam kirim jumlah LOKAL (amount: amtLocal, bukan rpToUsd)",
      appText.includes('amount: amtLocal') && !/ln-amount[\s\S]{0,400}rpToUsd/.test(appText),
      'loan form lokal');
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("Statis: i18n bank.title + bank.loans ada (id+en)",
      (i18nJs.match(/'bank\.title'/g) || []).length >= 2 && (i18nJs.match(/'bank\.loans'/g) || []).length >= 2,
      `title=${(i18nJs.match(/'bank\.title'/g) || []).length} loans=${(i18nJs.match(/'bank\.loans'/g) || []).length}`);

    // (11) Halaman #/transfer ter-render di browser.
    const dom = await bootDom(BASE + '/#/transfer', jarO);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return (t.includes('DAFTAR BANK') && t.includes('Bank Nusantara Jaya') && t.includes('PINJAMAN (HUTANG)')) ? t : null;
    }, 12000);
    check('Halaman #/transfer ter-render (DAFTAR BANK + Bank Nusantara Jaya + PINJAMAN (HUTANG))', !!rendered);

    // (12) MATA UANG DAERAH — contoh JWRp dari laporan merge (v7.0.67):
    // pemain JWRp 10.554.000 kurs 1,734 ≈ USD 1.000,03 → kekayaan ≈ 1.000,03 USD
    // → limit ≈ 10.000,30 USD (≈ 105.539.498 lokal). Di SEMANTIK LAMA
    // (usd dibaca mentah sebagai USD), kekayaannya dibaca USD 10.554.000 →
    // limit 105.540.000 USD dan pinjaman 200.000.000 lokal akan LOLOS.
    // Maka: 200.000.000 lokal HARUS 400, 50.000.000 lokal HARUS 200.
    const ownedCountry = db.prepare('SELECT country_id FROM regions WHERE id = ?').get(owned.id);
    const jwRegion = db.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? LIMIT 1').get(owned.id);
    db.prepare("UPDATE regions SET country_id = ?, currency_code = 'JWRp', exchange_rate = 1.734 WHERE id = ?").run(ownedCountry.country_id, jwRegion.id);
    const jarJ = makeJar(BASE);
    const rJ = await api(jarJ, '/api/auth/register', { email: 'domBkJ@test.local', password: 'rahasia123', username: 'jw_bank' });
    check('Daftar jw_bank (API)', rJ.status === 200 && rJ.data.ok, `status=${rJ.status}`);
    const jw = await me(jarJ);
    db.prepare('UPDATE citizens SET home_region_id = ?, level = 10, gold = 0, usd = 10554000 WHERE id = ?').run(jwRegion.id, jw.id);
    const lnJwHuge = await api(jarJ, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 200000000, term_days: 30 });
    check('JWRp 10.554.000: pinjam 200.000.000 lokal (> limit ≈ 105,5 jt) DITOLAK 400',
      lnJwHuge.status === 400 && (lnJwHuge.data.error || '').includes('10× kekayaan'),
      `status=${lnJwHuge.status} ${lnJwHuge.data.error || ''}`);
    check('JWRp: pesan batas menyebut limit lokal ≈ 105.539.498 (bukan triliunan)',
      (lnJwHuge.data.error || '').includes('105.539'),
      `${lnJwHuge.data.error || ''}`);
    const lnJwOk = await api(jarJ, '/api/bank/loan', { bank_code: pbCode, currency: 'idr', amount: 50000000, term_days: 30 });
    check('JWRp 10.554.000: pinjam 50.000.000 lokal (≈ 4.737,70 USD) ok, principal ≈ 4737,7 USD',
      lnJwOk.status === 200 && approx(lnJwOk.data.principal, 4737.7) && approx(lnJwOk.data.principalLocal, 50000000),
      `status=${lnJwOk.status} principal=${lnJwOk.data.principal} principalLocal=${lnJwOk.data.principalLocal}`);
    const jwAfter = await me(jarJ);
    check('JWRp: saldo 10.554.000 + 50.000.000 = 60.554.000', approx(jwAfter.usd, 60554000), `usd=${jwAfter.usd}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-pemain-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-pemain-dom] ERROR:', e); process.exitCode = 1; });
