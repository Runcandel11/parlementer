// Parlementer — tes DOM Deposito Bank + Pengawasan Rekening (v7.0.33, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 30 Nov 2026 10:25 WIB + tambahan bank pilihan 10:26 WIB):
//   (1) /api/world melaporkan versi 7.0.48; skema 60 (tabel deposits +
//       account_inspections ada; citizens.bank_code ada; db_meta = 62);
//   (2) GET /api/deposit/banks: 3 bank + suku bunga deposito per jangka
//       (Kilat 0,5%/2%/11,5%; Parlementer 1%/2,5%/12%; Rakyat 1,5%/3%/12,5%)
//       + bank pilihan pemain (default Parlementer) + batas;
//   (3) Bank pilihan: ganti bank gratis + instan (POST /api/transfer/bank),
//       bank tidak dikenal → 400; transfer memakai bank pilihan;
//   (4) Validasi deposito: tanpa kewarganegaraan 400, jangka salah 400,
//       jumlah 0 → 400, di bawah minimum 400, saldo tidak cukup 400,
//       total aktif melebihi batas 400;
//   (5) Deposito emas: saldo dipotong saat dibuat, bunga dikunci, tercatat
//       aktif di bank pembuat; tarik dini = pokok kembali, bunga hangus;
//   (6) Jatuh tempo + tick: pokok + bunga kembali otomatis + notifikasi
//       DEPOSIT; klaim manual setelah jatuh tempo juga berbunga;
//   (7) Deposito Rupiah (183.000 unit lokal = Rp183.000 = 10 USD @ kurs 1) ikut jalan;
//   (8) Deposito lama TETAP di bank asal walau pemain pindah bank;
//   (9) Pengawasan rekening: Agen KPK + Petugas Pajak bisa memeriksa
//       rekening warga negaranya (saldo, bank, deposito, riwayat transfer
//       dari-siapa-ke-siapa); warga biasa DITOLAK 403; lintas negara 400;
//       target tidak ada 404; ADMIN bisa memeriksa siapa saja;
//       setiap pemeriksaan tercatat di audit log (GET /api/law/inspections);
//   (10) Statis: ROUTES.law memanggil /api/law/inspect, panduan
//       ekonomi-24 (total 262), i18n deposit.* + law.inspect.* id+en;
//   (11) Halaman #/transfer ter-render (panel DEPOSITO) + #/law ter-render
//       (panel Periksa Rekening untuk KPK).
// Aturan yang disengaja (lihat src/api-deposit.js + src/api-law.js):
// deposito butuh kewarganegaraan; deposito TIDAK kena pajak; bunga flat
// per jangka (Parlementer dasar, Kilat −0,5pp, Rakyat +0,5pp) dan DIKUNCI
// saat dibuat; tarik dini = bunga hangus; pengawasan hanya KPK/pajak
// (satu negara) + admin, dan setiap pemeriksaan masuk audit log.
// Jalankan: node test/deposito-bank-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3525);
const DB_PATH = testDbPath('/tmp/parlementer-deposito-bank-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.70';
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

  console.log('[deposito-bank-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'deposito-bank-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);
  // (v8.0.29, PR #51) Koneksi tes menulis langsung ke DB yang sama dengan
  // server yang sedang jalan (WAL). Server menahan kunci tulis saat
  // maybeTick/tick berjalan — di runner CI yang lambat, kunci itu bisa
  // bertahan lebih dari busy_timeout bawaan (5 dtk) sehingga UPDATE tes
  // gagal "database is locked" (3× gagal beruntun di CI PR #51, lokal
  // selalu hijau 70/70). Naikkan ke 30 dtk: tulis tes menunggu, bukan gagal.
  db.exec('PRAGMA busy_timeout = 30000;');

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[deposito-bank-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.70', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75: db_meta schema_version = 75', schemaRow?.value === '75', `schema=${schemaRow?.value}`);
    check('Skema 69: tabel deposits ada',
      !!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'deposits'").get());
    check('Skema 69: tabel account_inspections ada',
      !!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'account_inspections'").get());
    check('Skema 69: kolom citizens.bank_code ada',      db.prepare('PRAGMA table_info(citizens)').all().some((c) => c.name === 'bank_code'));

    // (2) Daftar pemain.
    const jarS = makeJar(BASE); // pengirim + pemilik deposito
    const jarR = makeJar(BASE); // penerima transfer
    const jarK = makeJar(BASE); // agen KPK
    const jarP = makeJar(BASE); // petugas pajak
    const jarO = makeJar(BASE); // warga biasa (bukan penegak hukum)
    const jarN = makeJar(BASE); // tanpa kewarganegaraan
    const jarX = makeJar(BASE); // warga negara lain (lintas negara)
    const jarA = makeJar(BASE); // admin
    const reg = async (jar, email, username) => {
      const r = await api(jar, '/api/auth/register', { email, password: 'rahasia123', username });
      check(`Daftar ${username} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    };
    await reg(jarS, 'domDepS@test.local', 'penabung_dep');
    await reg(jarR, 'domDepR@test.local', 'penerima_dep');
    await reg(jarK, 'domDepK@test.local', 'kpk_dep');
    await reg(jarP, 'domDepP@test.local', 'pajak_dep');
    await reg(jarO, 'domDepO@test.local', 'warga_dep');
    await reg(jarN, 'domDepN@test.local', 'tanpanegara_dep');
    await reg(jarX, 'domDepX@test.local', 'luar_dep');
    await reg(jarA, 'domDepA@test.local', 'admin_dep');
    const sender = await me(jarS);
    const receiver = await me(jarR);
    const kpkU = await me(jarK);
    const pajakU = await me(jarP);
    const biasaU = await me(jarO);
    const noCountryU = await me(jarN);
    const luarU = await me(jarX);
    const adminU = await me(jarA);
    // Admin: jadikan admin via DB (register biasa tidak memberi is_admin).
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = (SELECT user_id FROM citizens WHERE id = ?)').run(adminU.id);

    // (2b) Suku bunga + bank pilihan default.
    const depBanks = await api(jarS, '/api/deposit/banks');
    const dbk = Object.fromEntries((depBanks.data.banks || []).map((b) => [b.id, b]));
    check('GET /api/deposit/banks: 3 bank',
      (depBanks.data.banks || []).length === 3, `n=${(depBanks.data.banks || []).length}`);
    check('Suku bunga Kilat: 0,5% / 2% / 11,5%',
      approx(dbk.kilat?.rates?.[3], 0.005) && approx(dbk.kilat?.rates?.[7], 0.02) && approx(dbk.kilat?.rates?.[30], 0.115),
      JSON.stringify(dbk.kilat?.rates));
    check('Suku bunga Parlementer: 1% / 2,5% / 12%',
      approx(dbk.parlementer?.rates?.[3], 0.01) && approx(dbk.parlementer?.rates?.[7], 0.025) && approx(dbk.parlementer?.rates?.[30], 0.12),
      JSON.stringify(dbk.parlementer?.rates));
    check('Suku bunga Rakyat: 1,5% / 3% / 12,5%',
      approx(dbk.rakyat?.rates?.[3], 0.015) && approx(dbk.rakyat?.rates?.[7], 0.03) && approx(dbk.rakyat?.rates?.[30], 0.125),
      JSON.stringify(dbk.rakyat?.rates));
    check('Bank pilihan default = Parlementer',
      depBanks.data.myBank?.id === 'parlementer', JSON.stringify(depBanks.data.myBank));
    check('Batas deposito: min Rp50.000/5 emas, maks total Rp50.000.000/5000 emas',
      depBanks.data.limits?.minIdrRp === 50000 && depBanks.data.limits?.minGold === 5
      && depBanks.data.limits?.maxTotalIdrRp === 50000000 && depBanks.data.limits?.maxTotalGold === 5000,
      JSON.stringify(depBanks.data.limits));

    // (3) Kewarganegaraan: pengirim dirikan negara; yang lain pindah ke wilayahnya.
    db.prepare('UPDATE citizens SET level = 10, gold = 1000, usd = 1000 WHERE id = ?').run(sender.id);
    const found = await api(jarS, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Pengirim mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const homeRegion = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(sender.id).home_region_id;
    for (const u of [receiver, kpkU, pajakU, biasaU]) {
      db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(homeRegion, homeRegion, u.id);
    }
    const freeRegion = db.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id != ? LIMIT 1').get(homeRegion);
    db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(freeRegion.id, freeRegion.id, luarU.id);
    // tanpanegara: kunci ke wilayah tanpa negara supaya cek (4) deterministik —
    // registrasi memberi wilayah acak (ORDER BY RANDOM); bila kebetulan sama
    // dengan wilayah pengirim, pendirian negara di atas memberinya
    // kewarganegaraan dan deposito lolos 200 (flake CI run #46584011931).
    db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(freeRegion.id, freeRegion.id, noCountryU.id);
    db.prepare('UPDATE citizens SET gold = 5000, usd = 5000 WHERE id = ?').run(sender.id);
    db.prepare('UPDATE citizens SET gold = 100, usd = 1000 WHERE id = ?').run(receiver.id);
    // KPK + pajak: level 5 + lamar lowongan hukum di wilayah pengirim.
    for (const u of [kpkU, pajakU]) db.prepare('UPDATE citizens SET level = 5 WHERE id = ?').run(u.id);
    const jobsK = await api(jarK, '/api/jobs');
    const lawJobs = (jobsK.data.jobs || []).filter((j) => j.region_id === homeRegion && ['polisi', 'kpk', 'pajak'].includes(j.kind));
    check('3 lowongan hukum di wilayah pengirim', lawJobs.length === 3, `n=${lawJobs.length}`);
    const jobId = (kind) => lawJobs.find((j) => j.kind === kind).id;
    const apK = await api(jarK, '/api/jobs/apply', { job_id: jobId('kpk') });
    check('KPK melamar Agen KPK', apK.status === 200 && apK.data.ok, `status=${apK.status}`);
    const apP = await api(jarP, '/api/jobs/apply', { job_id: jobId('pajak') });
    check('Pajak melamar Petugas Pajak', apP.status === 200 && apP.data.ok, `status=${apP.status}`);
    const stK = await api(jarK, '/api/law/status');
    check('Status hukum KPK: jobKind kpk', stK.data.jobKind === 'kpk', `jobKind=${stK.data.jobKind}`);

    // (4) Validasi deposito.
    const nc = await api(jarN, '/api/deposit', { currency: 'gold', term_days: 7, amount: 10 });
    check('Tanpa kewarganegaraan: deposito DITOLAK 400', nc.status === 400, `status=${nc.status}`);
    const badTerm = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 5, amount: 10 });
    check('Jangka 5 hari: DITOLAK 400', badTerm.status === 400, `status=${badTerm.status}`);
    const zeroAmt = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 7, amount: 0 });
    check('Jumlah 0: DITOLAK 400', zeroAmt.status === 400, `status=${zeroAmt.status}`);
    const belowMin = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 7, amount: 1 });
    check('Di bawah minimum (1 emas < 5): DITOLAK 400', belowMin.status === 400, `status=${belowMin.status}`);
    const poor = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 7, amount: 99999 });
    check('Saldo tidak cukup: DITOLAK 400', poor.status === 400, `status=${poor.status}`);

    // (5) Deposito emas 100, 7 hari, bank Parlementer (default): bunga 2,5.
    const d1 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 7, amount: 100 });
    check('Deposito emas 100/7 hari: ok, bunga 2,5, bank parlementer',
      d1.status === 200 && d1.data.ok && approx(d1.data.interest, 2.5) && d1.data.bank?.id === 'parlementer' && approx(d1.data.rate, 0.025),
      `status=${d1.status} ${JSON.stringify(d1.data)}`);
    const sAfterD1 = await me(jarS);
    check('Deposito: saldo pengirim langsung dipotong (emas 900 − 100 = 800 — setelah dirikan negara emas 900, lalu isi 5000)',
      approx(sAfterD1.gold, 4900), `gold=${sAfterD1.gold}`);
    const myDeps1 = await api(jarS, '/api/deposit');
    check('Deposito tercatat aktif (bank Parlementer, 7 hari)',
      (myDeps1.data.deposits || []).some((x) => x.status === 'active' && x.bank === 'parlementer' && x.term_days === 7 && approx(x.amount, 100)),
      JSON.stringify((myDeps1.data.deposits || []).map((x) => [x.bank, x.term_days, x.amount, x.status])));
    // Tarik dini: pokok kembali, bunga hangus.
    const wd1 = await api(jarS, '/api/deposit/' + d1.data.id + '/withdraw', {});
    check('Tarik dini: ok, matured=false, bunga 0, kembali 100',
      wd1.status === 200 && wd1.data.matured === false && approx(wd1.data.interest, 0) && approx(wd1.data.returned, 100),
      `status=${wd1.status} ${JSON.stringify(wd1.data)}`);
    const sAfterWd1 = await me(jarS);
    check('Tarik dini: saldo kembali 5000', approx(sAfterWd1.gold, 5000), `gold=${sAfterWd1.gold}`);
    const wdAgain = await api(jarS, '/api/deposit/' + d1.data.id + '/withdraw', {});
    check('Tarik deposito yang sudah ditarik: DITOLAK 400', wdAgain.status === 400, `status=${wdAgain.status}`);

    // (6) Jatuh tempo + tick: deposito 50 emas 3 hari (bunga 0,5).
    const d2 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 3, amount: 50 });
    check('Deposito emas 50/3 hari: ok, bunga 0,5', d2.status === 200 && approx(d2.data.interest, 0.5), `status=${d2.status}`);
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d2.data.id);
    await api(jarS, '/api/me'); // picu maybeTick -> processDueDeposits
    await sleep(500);
    const sAfterD2 = await me(jarS);
    check('Setelah jatuh tempo + tick: emas 4950 + 50,5 = 5000,5', approx(sAfterD2.gold, 5000.5), `gold=${sAfterD2.gold}`);
    const myDeps2 = await api(jarS, '/api/deposit');
    check('Deposito jatuh tempo berstatus matured',
      (myDeps2.data.deposits || []).some((x) => x.id === d2.data.id && x.status === 'matured'),
      JSON.stringify((myDeps2.data.deposits || []).map((x) => [x.id, x.status])));
    const notifS = await api(jarS, '/api/notifications');
    check('Jatuh tempo: pemilik dapat notifikasi DEPOSIT',
      (notifS.data.notifications || []).some((n) => n.category === 'DEPOSIT'), `n=${(notifS.data.notifications || []).length}`);

    // Klaim manual setelah jatuh tempo: deposito 20 emas 3 hari (bunga 0,2).
    const d3 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 3, amount: 20 });
    check('Deposito emas 20/3 hari: ok', d3.status === 200, `status=${d3.status}`);
    db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d3.data.id);
    const wd3 = await api(jarS, '/api/deposit/' + d3.data.id + '/withdraw', {});
    check('Klaim manual setelah jatuh tempo: matured=true, bunga 0,2, kembali 20,2',
      wd3.status === 200 && wd3.data.matured === true && approx(wd3.data.interest, 0.2) && approx(wd3.data.returned, 20.2),
      `status=${wd3.status} ${JSON.stringify(wd3.data)}`);

    // (7) Deposito Rupiah: 183.000 unit lokal (= Rp183.000 = 10 USD @ kurs 1),
    // 3 hari, bunga 0,1 USD. v7.0.48: jumlah dikirim dalam unit lokal;
    // pengirim diisi 1.000.000 lokal dulu (saldo 5000 lokal dari (3) tidak
    // cukup untuk 183.000). `interest`/`returned` respons tetap acuan-USD.
    db.prepare('UPDATE citizens SET usd = 1000000 WHERE id = ?').run(sender.id);
    const d4 = await api(jarS, '/api/deposit', { currency: 'idr', term_days: 3, amount: 183000 });
    check('Deposito Rupiah 10 USD/3 hari: ok, bunga 0,1', d4.status === 200 && approx(d4.data.interest, 0.1), `status=${d4.status}`);
    const sAfterD4 = await me(jarS);
    check('Deposito Rupiah: usd 1.000.000 − 183.000 = 817.000', approx(sAfterD4.usd, 817000), `usd=${sAfterD4.usd}`);
    const wd4 = await api(jarS, '/api/deposit/' + d4.data.id + '/withdraw', {});
    check('Tarik dini Rupiah: kembali 10 USD, bunga hangus', wd4.status === 200 && approx(wd4.data.returned, 10), `status=${wd4.status}`);

    // (8) Bank pilihan: pindah ke Rakyat — deposito baru berbunga Rakyat,
    // deposito lama tetap di bank asal; transfer memakai bank pilihan.
    const swR = await api(jarS, '/api/transfer/bank', { bank: 'rakyat' });
    check('Ganti bank pilihan ke Rakyat: ok', swR.status === 200 && swR.data.bank?.id === 'rakyat', `status=${swR.status}`);
    const swBad = await api(jarS, '/api/transfer/bank', { bank: 'bank_palsu' });
    check('Ganti bank tidak dikenal: DITOLAK 400', swBad.status === 400, `status=${swBad.status}`);
    const d5 = await api(jarS, '/api/deposit', { currency: 'gold', term_days: 30, amount: 100 });
    check('Deposito di Rakyat 30 hari: bunga 12,5% = 12,5',
      d5.status === 200 && approx(d5.data.rate, 0.125) && approx(d5.data.interest, 12.5) && d5.data.bank?.id === 'rakyat',
      `status=${d5.status} ${JSON.stringify(d5.data)}`);
    const swK = await api(jarS, '/api/transfer/bank', { bank: 'kilat' });
    check('Ganti bank pilihan ke Kilat: ok', swK.status === 200 && swK.data.bank?.id === 'kilat', `status=${swK.status}`);
    const myDeps5 = await api(jarS, '/api/deposit');
    check('Deposito lama TETAP di bank Rakyat walau pemain pindah ke Kilat',
      (myDeps5.data.deposits || []).some((x) => x.id === d5.data.id && x.bank === 'rakyat' && x.status === 'active'),
      JSON.stringify((myDeps5.data.deposits || []).map((x) => [x.id, x.bank, x.status])));
    // Transfer kini memakai speed kilat di body (instan; fee rekening 1% =
    // 0,1 dibayar pengirim, biaya kecepatan 5% = 0,5 DITANGGUNG BANK).
    const tK = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 10, speed: 'kilat' });
    check('Transfer memakai speed Kilat: instan, fee 0,1 + speedFee 0,5',
      tK.status === 200 && tK.data.status === 'done' && approx(tK.data.fee, 0.1) && approx(tK.data.speedFee, 0.5), `status=${tK.status} fee=${tK.data.fee} speedFee=${tK.data.speedFee}`);
    const sAfterTK = await me(jarS);
    const rAfterTK = await me(jarR);
    check('Transfer Kilat: pengirim emas berkurang 10,1', approx(sAfterTK.gold, 4890.6), `gold=${sAfterTK.gold}`);
    check('Transfer Kilat: penerima emas 100 + 10 = 110', approx(rAfterTK.gold, 110), `gold=${rAfterTK.gold}`);

    // (9) Pengawasan rekening — inspect memakai NOMOR PL (users.id, v7.0.42).
    const profS = (await api(jarS, '/api/profile/penabung_dep')).data?.profile?.publicId;
    const profR = (await api(jarR, '/api/profile/penerima_dep')).data?.profile?.publicId;
    const inspK = await api(jarK, '/api/law/inspect/' + sender.user_id);
    check('KPK memeriksa rekening pengirim: ok', inspK.status === 200, `status=${inspK.status} ${inspK.data.error || ''}`);
    check('Hasil periksa: nama + bank pilihan Kilat + saldo cocok DB + negara Belum Dinamai + plId = PL admin/CS',
      inspK.data.target?.username === 'penabung_dep' && inspK.data.target?.bank?.id === 'kilat'
      && inspK.data.target?.country === 'Belum Dinamai'
      && approx(inspK.data.target?.usd, sAfterTK.usd) && approx(inspK.data.target?.gold, sAfterTK.gold)
      && inspK.data.target?.plId === profS,
      JSON.stringify(inspK.data.target));
    check('Hasil periksa: deposito Rakyat 30 hari terlihat',
      (inspK.data.deposits || []).some((x) => x.id === d5.data.id && x.bank === 'rakyat'),
      `n=${(inspK.data.deposits || []).length}`);
    check('Hasil periksa: riwayat transfer dari pengirim ke penerima terlihat + other_plId = PL penerima',
      (inspK.data.transfers || []).some((x) => x.direction === 'out' && x.other_name === 'penerima_dep' && approx(x.amount, 10) && x.other_plId === profR),
      `n=${(inspK.data.transfers || []).length}`);
    const inspP = await api(jarP, '/api/law/inspect/' + sender.user_id);
    check('Petugas Pajak memeriksa rekening senegara: ok', inspP.status === 200, `status=${inspP.status}`);
    const inspO = await api(jarO, '/api/law/inspect/' + sender.user_id);
    check('Warga biasa memeriksa rekening: DITOLAK 403', inspO.status === 403, `status=${inspO.status}`);
    const inspX = await api(jarK, '/api/law/inspect/' + luarU.user_id);
    check('KPK memeriksa warga negara lain: DITOLAK 400', inspX.status === 400, `status=${inspX.status}`);
    const insp404 = await api(jarK, '/api/law/inspect/999999');
    check('Periksa target tidak ada: 404', insp404.status === 404, `status=${insp404.status}`);
    const inspA = await api(jarA, '/api/law/inspect/' + luarU.user_id);
    check('ADMIN memeriksa warga negara lain: ok', inspA.status === 200, `status=${inspA.status}`);
    // Audit log: 3 pemeriksaan berhasil tercatat (KPK, pajak, admin).
    const audit = await api(jarA, '/api/law/inspections');
    const logged = (audit.data.inspections || []).filter((x) => x.target_id === sender.id || x.target_id === luarU.id);
    check('Audit log: pemeriksaan KPK + pajak + admin tercatat',
      audit.status === 200 && logged.length >= 3
      && logged.some((x) => x.inspector_kind === 'kpk' && x.target_id === sender.id)
      && logged.some((x) => x.inspector_kind === 'pajak' && x.target_id === sender.id)
      && logged.some((x) => x.inspector_kind === 'admin' && x.target_id === luarU.id),
      `n=${logged.length} ${JSON.stringify(logged.map((x) => [x.inspector_kind, x.target_id]))}`);
    const auditO = await api(jarO, '/api/law/inspections');
    check('Audit log: warga biasa DITOLAK 403', auditO.status === 403, `status=${auditO.status}`);

    // (10) Statis: route + panduan + i18n.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: ROUTES.law memanggil /api/law/inspect/",
      appText.includes("api('/api/law/inspect/'") && appText.includes("t('law.inspect')"), 'law.inspect');
    check("Statis: ROUTES.transfer memanggil POST /api/deposit + GET /api/deposit",
      appText.includes("post('/api/deposit'") && appText.includes("api('/api/deposit')"), 'deposit');
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("Statis: panduan ekonomi-24 ada (total 262)",
      guideJs.includes("id: 'ekonomi-24'") && guideIds.length === 262, `total=${guideIds.length}`);
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("Statis: i18n deposit.title + law.inspect ada (id+en)",
      (i18nJs.match(/'deposit\.title'/g) || []).length >= 2 && (i18nJs.match(/'law\.inspect'/g) || []).length >= 2,
      `deposit=${(i18nJs.match(/'deposit\.title'/g) || []).length} inspect=${(i18nJs.match(/'law\.inspect'/g) || []).length}`);

    // (11) Halaman ter-render.
    const domT = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(domT);
    const renderedT = await waitFor(() => {
      const t = domT.window.document.body?.textContent || '';
      return (t.includes('TRANSFER KEKAYAAN') && t.includes('DEPOSITO') && t.includes('Bank Kilat Nusantara')) ? t : null;
    }, 12000);
    check('Halaman #/transfer ter-render (judul + panel DEPOSITO + bank)', !!renderedT);
    const domL = await bootDom(BASE + '/#/law', jarK);
    doms.push(domL);
    const renderedL = await waitFor(() => {
      const t = domL.window.document.body?.textContent || '';
      return (t.includes('PENEGAKAN HUKUM') && t.includes('Periksa Rekening')) ? t : null;
    }, 12000);
    check('Halaman #/law ter-render (judul + panel Periksa Rekening untuk KPK)', !!renderedL);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[deposito-bank-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[deposito-bank-dom] ERROR:', e); process.exitCode = 1; });
