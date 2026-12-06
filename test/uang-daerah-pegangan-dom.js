// Parlementer — tes DOM Uang Daerah sebagai mata uang pegangan (v7.0.48,
// jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.64; panduan total 262
//       (tidak ada panduan baru); app.js memakai fmtMoney + menampilkan
//       dompet dalam mata uang daerah + "≈ Rp";
//   (2) Fungsi murni src/game.js: usdToLocal/localToUsd bolak-balik,
//       rupiahToLocal/localToRupiah bolak-balik, pembulatan 2 desimal;
//   (3) Migrasi boot (migrateLocalCurrency) terhadap SQLite sungguhan
//       — skrip terpisah test/migrate-local-currency-check.mjs:
//       1:1 di kurs migrasi, fallback kurs 1 (kurs 0 / wilayah hilang),
//       idempotent, kolom transfers.amount_rp ada, skema 60;
//   (4) Saldo awal 500 USD acuan tersimpan lokal (9.150.000 @ kurs 1);
//       /api/me regionCurrency: balanceLocal = saldo apa adanya,
//       balanceRp = lokal × kurs (kurs 2 → Rp18.300.000, kurs 0,5 →
//       Rp4.575.000);
//   (5) Transfer instan lintas wilayah via Rupiah: pengirim kurs 2
//       kirim 1.000.000 lokal → penerima kurs 0,5 terima 4.000.000
//       lokal (nilai Rupiah sama Rp2.000.000); biaya Kilat 5% lokal;
//       respons + riwayat membawa amountRp + unit 'local';
//   (6) Transfer tertunda (escrow): dana ditahan dalam Rupiah
//       (amount_rp); kurs penerima berubah SEBELUM cair → pencairan
//       memakai kurs SAAT CAIR (1.000.000 Rp ÷ kurs 1,0 = 1.000.000
//       lokal, bukan 2.000.000 di kurs lama 0,5);
//   (7) Kurs turun → nilai Rp menyusut (lokal tetap); kurs naik →
//       nilai Rp naik (lokal tetap);
//   (8) Deposito dalam lokal: buka 1.830.000 lokal (200 USD acuan @ kurs
//       2, 3 hari, bank Parlementer 1%) → amountLocal/interestLocal/
//       amountRp benar; jatuh tempo + tick → pokok + bunga kembali
//       dalam lokal di kurs saat cair;
//   (9) Pindah kewarganegaraan (POST /api/regions/move) mengonversi
//       saldo via Rupiah: nilai Rupiah TIDAK berubah;
//  (10) DOM #/dashboard: dompet menampilkan saldo lokal + "≈ Rp";
//  (11) Fallback Rp tanpa wilayah: regionCurrency null, pill header
//       menampilkan Rupiah polos (fmtIDR);
//  (12) Sensus TERKAYA: /api/census + DOM #/census menampilkan saldo
//       lokal + kode mata uang daerah.
// Jalankan: node test/uang-daerah-pegangan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
import {
  usdToLocal, localToUsd, rupiahToLocal, localToRupiah,
} from '../src/game.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3527);
const DB_PATH = testDbPath('/tmp/parlementer-uang-daerah-dom.db');
const MIGRATE_DB = testDbPath('/tmp/parlementer-uang-daerah-migrate.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.74';
// Saldo awal: 500 USD acuan @ kurs 1 = 9.150.000 unit lokal.
const START_LOCAL = 9150000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) <= tol;
const fmtId = (n) => Number(n).toLocaleString('id-ID', { maximumFractionDigits: 2 });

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
const me = async (jar) => (await (await jar('/api/me')).json());

async function bootDom(url, jarFetchFn, presets = {}) {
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
      if (presets.lang) {
        try { window.localStorage.setItem('parlementer_lang', presets.lang); } catch {}
      }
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

function runMigrationCheck() {
  return new Promise((resolve) => {
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(MIGRATE_DB + suffix); } catch {} }
    const child = spawn('node', ['test/migrate-local-currency-check.mjs'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_PATH: MIGRATE_DB },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // ---------- (2) Fungsi murni: konversi ----------
  check('usdToLocal: 500 USD @ kurs 1 → 9.150.000 lokal', usdToLocal(500, 1) === 9150000, String(usdToLocal(500, 1)));
  check('usdToLocal: 500 USD @ kurs 2 → 4.575.000 lokal', usdToLocal(500, 2) === 4575000);
  check('usdToLocal: 500 USD @ kurs 0,5 → 18.300.000 lokal', usdToLocal(500, 0.5) === 18300000);
  check('localToUsd bolak-balik: 4.575.000 lokal @ 2 → 500 USD', localToUsd(4575000, 2) === 500);
  check('localToUsd bolak-balik: 18.300.000 lokal @ 0,5 → 500 USD', localToUsd(18300000, 0.5) === 500);
  check('rupiahToLocal: Rp2.000.000 @ kurs 0,5 → 4.000.000 lokal', rupiahToLocal(2000000, 0.5) === 4000000);
  check('localToRupiah: 4.000.000 lokal @ kurs 0,5 → Rp2.000.000', localToRupiah(4000000, 0.5) === 2000000);
  check('Pembulatan 2 desimal: usdToLocal(1, 3) = 6.100', usdToLocal(1, 3) === 6100);
  check('Pembulatan 2 desimal: localToUsd(100, 3) = 0,02', localToUsd(100, 3) === 0.02, String(localToUsd(100, 3)));

  // ---------- (3) Migrasi boot di SQLite sungguhan ----------
  const mig = await runMigrationCheck();
  check('Migrasi (SQLite sungguhan): test/migrate-local-currency-check.mjs 11/11 lolos',
    mig.code === 0 && mig.out.includes('11 lolos, 0 gagal'),
    mig.code === 0 ? 'exit 0' : `exit ${mig.code}: ${mig.out.slice(-400)}`);

  console.log('[uang-daerah-pegangan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'uang-daerah-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[uang-daerah-pegangan-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + statis.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.74', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check('Panduan total 262 (bertambah 1: ekonomi-28 bank pemain v2)', guideCount === 262, `count=${guideCount}`);
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: fmtMoney + dompet lokal + "≈ " + regionCurrency.balanceRp ada',
      appText.includes('const fmtMoney') && appText.includes('Uang Daerahmu')
      && appText.includes('balanceRp') && appText.includes('≈ '),
      'penanda client tidak lengkap');
    check('app.js: transfer/deposito kirim jumlah lokal apa adanya (tanpa rpToUsd)',
      !/btn-tr-send[\s\S]{0,600}rpToUsd/.test(appText) && !/btn-dep-create[\s\S]{0,600}rpToUsd/.test(appText),
      'masih ada rpToUsd di handler transfer/deposito');
    const i18nText = await (await fetch(BASE + '/js/i18n.js')).text();
    check('i18n: kunci dash.wallet.local ada', i18nText.includes("'dash.wallet.local':"));

    // Skema: transfers.amount_rp + schema 60.
    const db = new DatabaseSync(DB_PATH);
    const tCols = db.prepare('PRAGMA table_info(transfers)').all().map((c) => c.name);
    check('Skema: transfers punya amount_rp', tCols.includes('amount_rp'), tCols.join(','));
    const schemaVer = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value;
    check('Skema: schema_version = 75', schemaVer === '75', `value=${schemaVer}`);
    // ---------- (4) Daftar A + B; A dirikan negara (syarat transfer) ----------
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    const rA = await api(jarA, '/api/auth/register', { email: 'domUangA@test.local', password: 'rahasia123', username: 'warga_uang_a' });
    check('Daftar warga_uang_a (API)', rA.status === 200 && rA.data.ok, `status=${rA.status}`);
    const rB = await api(jarB, '/api/auth/register', { email: 'domUangB@test.local', password: 'rahasia123', username: 'warga_uang_b' });
    check('Daftar warga_uang_b (API)', rB.status === 200 && rB.data.ok, `status=${rB.status}`);
    let meA = await me(jarA);
    let meB = await me(jarB);
    const idA = meA.citizen.id;
    const idB = meB.citizen.id;
    let homeA = meA.citizen.home_region_id;
    let homeB = meB.citizen.home_region_id;
    if (homeA === homeB) {
      // Paksa B ke wilayah lain supaya lintas-wilayah benar-benar teruji.
      const other = db.prepare('SELECT id FROM regions WHERE id != ? ORDER BY id LIMIT 1').get(homeA)?.id;
      db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(other, other, idB);
      homeB = other;
      meB = await me(jarB);
    }
    const codeA = db.prepare('SELECT currency_code FROM regions WHERE id = ?').get(homeA)?.currency_code;
    const codeB = db.prepare('SELECT currency_code FROM regions WHERE id = ?').get(homeB)?.currency_code;
    check('A dan B beda wilayah domisili', homeA !== homeB, `A=${homeA} (${codeA}) B=${homeB} (${codeB})`);
    // Saldo awal tersimpan lokal (9.150.000 @ kurs 1).
    check('(4) Saldo awal tersimpan lokal: 9.150.000 unit (500 USD @ kurs 1)',
      approx(meA.citizen.usd, START_LOCAL) && approx(meB.citizen.usd, START_LOCAL),
      `A=${meA.citizen.usd} B=${meB.citizen.usd}`);
    // Naikkan level + emas A supaya bisa dirikan negara (syarat transfer).
    db.prepare('UPDATE citizens SET level = 10, gold = 1000 WHERE id = ?').run(idA);
    const found = await api(jarA, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('A mendirikan negara (syarat transfer bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    // Kurs buatan: A = 2,00 — B = 0,50 (tanpa tick, kurs diam).
    db.prepare('UPDATE regions SET exchange_rate = 2 WHERE id = ?').run(homeA);
    db.prepare('UPDATE regions SET exchange_rate = 0.5 WHERE id = ?').run(homeB);
    meA = await me(jarA);
    meB = await me(jarB);
    check('(4) /api/me A: balanceLocal = saldo apa adanya, balanceRp = lokal × kurs 2',
      approx(meA.regionCurrency.balanceLocal, START_LOCAL) && approx(meA.regionCurrency.balanceRp, START_LOCAL * 2)
      && meA.regionCurrency.code === codeA,
      `local=${meA.regionCurrency.balanceLocal} rp=${meA.regionCurrency.balanceRp} code=${meA.regionCurrency.code}`);
    check('(4) /api/me B: balanceRp = lokal × kurs 0,5',
      approx(meB.regionCurrency.balanceLocal, START_LOCAL) && approx(meB.regionCurrency.balanceRp, START_LOCAL * 0.5)
      && meB.regionCurrency.code === codeB,
      `local=${meB.regionCurrency.balanceLocal} rp=${meB.regionCurrency.balanceRp} code=${meB.regionCurrency.code}`);

    // ---------- (5) Transfer instan lintas wilayah via Rupiah ----------
    const swK = await api(jarA, '/api/transfer/bank', { bank: 'kilat' });
    check('Ganti bank pilihan A ke Kilat (instan)', swK.status === 200 && swK.data.bank?.id === 'kilat', `status=${swK.status}`);
    const t1 = await api(jarA, '/api/transfer', { currency: 'idr', receiver_id: idB, amount: 1000000, speed: 'kilat' });
    check('(5) Transfer instan 1.000.000 lokal A→B: ok, done, fee 10.000 (1%) + speedFee 50.000 (5%, ditanggung bank), amountRp 2.000.000',
      t1.status === 200 && t1.data.status === 'done' && approx(t1.data.fee, 10000) && approx(t1.data.speedFee, 50000) && approx(t1.data.amountRp, 2000000),
      `status=${t1.status} ${JSON.stringify(t1.data)}`);
    check('(5) Penerima terima nilai Rupiah yang sama: 4.000.000 lokal (2.000.000 ÷ 0,5)',
      approx(t1.data.receiverAmount, 4000000) && t1.data.receiverCode === codeB,
      `receiverAmount=${t1.data.receiverAmount} code=${t1.data.receiverCode}`);
    meA = await me(jarA);
    meB = await me(jarB);
    check('(5) Saldo A: 9.150.000 − 1.010.000 = 8.140.000 lokal', approx(meA.citizen.usd, 8140000), `usd=${meA.citizen.usd}`);
    check('(5) Saldo B: 9.150.000 + 4.000.000 = 13.150.000 lokal', approx(meB.citizen.usd, 13150000), `usd=${meB.citizen.usd}`);
    const histA = await api(jarA, '/api/transfer/history');
    const rowOut = (histA.data.transfers || []).find((x) => x.direction === 'out' && x.status === 'done');
    check('(5) Riwayat pengirim: amountRp 2.000.000 + unit local',
      rowOut && approx(rowOut.amountRp, 2000000) && rowOut.unit === 'local' && approx(rowOut.amount, 1000000),
      JSON.stringify(rowOut));
    const histB = await api(jarB, '/api/transfer/history');
    const rowIn = (histB.data.transfers || []).find((x) => x.direction === 'in' && x.status === 'done');
    check('(5) Riwayat penerima: amount 1.000.000 (lokal pengirim) + amountRp 2.000.000',
      rowIn && approx(rowIn.amount, 1000000) && approx(rowIn.amountRp, 2000000),
      JSON.stringify(rowIn));

    // ---------- (6) Transfer tertunda: escrow Rupiah, cair di kurs SAAT CAIR ----------
    const swP = await api(jarA, '/api/transfer/bank', { bank: 'parlementer' });
    check('Ganti bank pilihan A ke Parlementer (tertunda 1 jam)', swP.status === 200 && swP.data.bank?.id === 'parlementer', `status=${swP.status}`);
    const t2 = await api(jarA, '/api/transfer', { currency: 'idr', receiver_id: idB, amount: 500000, speed: 'parlementer' });
    check('(6) Transfer tertunda 500.000 lokal: ok, pending, fee 5.000 (1%) + speedFee 10.000 (2%, ditanggung bank), amountRp 1.000.000',
      t2.status === 200 && t2.data.status === 'pending' && approx(t2.data.fee, 5000) && approx(t2.data.speedFee, 10000) && approx(t2.data.amountRp, 1000000),
      `status=${t2.status} ${JSON.stringify(t2.data)}`);
    meA = await me(jarA);
    meB = await me(jarB);
    check('(6) Tertunda: dana A langsung dipotong (8.140.000 − 505.000 = 7.635.000)', approx(meA.citizen.usd, 7635000), `usd=${meA.citizen.usd}`);
    check('(6) Tertunda: B BELUM bertambah (13.150.000)', approx(meB.citizen.usd, 13150000), `usd=${meB.citizen.usd}`);
    // Kurs B berubah SEBELUM pencairan: 0,5 → 1,0.
    db.prepare('UPDATE regions SET exchange_rate = 1 WHERE id = ?').run(homeB);
    db.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, idA);
    await api(jarA, '/api/me'); // picu maybeTick -> processDueTransfers
    await sleep(500);
    meB = await me(jarB);
    check('(6) Cair di kurs SAAT CAIR: B terima 1.000.000 Rp ÷ 1,0 = 1.000.000 lokal (bukan 2.000.000)',
      approx(meB.citizen.usd, 14150000), `usd=${meB.citizen.usd}`);
    const histA2 = await api(jarA, '/api/transfer/history');
    check('(6) Setelah cair: transfer Parlementer jadi done',
      (histA2.data.transfers || []).some((x) => x.bank === 'parlementer' && x.status === 'done' && approx(x.amount, 500000)),
      JSON.stringify((histA2.data.transfers || []).map((x) => [x.bank, x.status, x.amount])));

    // ---------- (7) Kurs bergerak → nilai Rp bergerak, lokal diam ----------
    db.prepare('UPDATE regions SET exchange_rate = 1 WHERE id = ?').run(homeA);
    meA = await me(jarA);
    check('(7) Kurs turun 2 → 1: lokal tetap 7.635.000, nilai Rp menyusut 15.180.000 → 7.635.000',
      approx(meA.citizen.usd, 7635000) && approx(meA.regionCurrency.balanceRp, 7635000),
      `local=${meA.citizen.usd} rp=${meA.regionCurrency.balanceRp}`);
    db.prepare('UPDATE regions SET exchange_rate = 3 WHERE id = ?').run(homeA);
    meA = await me(jarA);
    check('(7) Kurs naik 1 → 3: lokal tetap 7.635.000, nilai Rp naik → 22.905.000',
      approx(meA.citizen.usd, 7635000) && approx(meA.regionCurrency.balanceRp, 22905000),
      `local=${meA.citizen.usd} rp=${meA.regionCurrency.balanceRp}`);
    db.prepare('UPDATE regions SET exchange_rate = 2 WHERE id = ?').run(homeA);

    // ---------- (8) Deposito dalam lokal (SEBELUM pindah — A masih ----------
    // bernegara di wilayah A; pindah kewarganegaraan melepas negara lama,
    // dan deposito butuh kewarganegaraan, jadi urutan ini yang benar.)
    // A di wilayah A (kurs 2,0), bank Parlementer: 1.830.000 lokal
    // (= 200 USD acuan), 3 hari, bunga 1% → 2 USD = 18.300 lokal.
    const d1 = await api(jarA, '/api/deposit', { currency: 'idr', term_days: 3, amount: 1830000 });
    check('(8) Deposito 1.830.000 lokal/3 hari: ok, bunga 2 USD, interestLocal 18.300, amountLocal 1.830.000',
      d1.status === 200 && approx(d1.data.interest, 2) && approx(d1.data.interestLocal, 18300) && approx(d1.data.amountLocal, 1830000),
      `status=${d1.status} ${JSON.stringify(d1.data)}`);
    meA = await me(jarA);
    check('(8) Deposito: saldo A dipotong (7.635.000 − 1.830.000 = 5.805.000)', approx(meA.citizen.usd, 5805000), `usd=${meA.citizen.usd}`);
    const myDeps = await api(jarA, '/api/deposit');
    const depRow = (myDeps.data.deposits || []).find((x) => x.id === d1.data.id);
    check('(8) GET /api/deposit: amountLocal 1.830.000 + interestLocal 18.300 + amountRp 3.660.000 + curCode',
      depRow && approx(depRow.amountLocal, 1830000) && approx(depRow.interestLocal, 18300)
      && approx(depRow.amountRp, 3660000) && depRow.curCode === codeA,
      JSON.stringify(depRow));
    if (d1.status === 200) {
      db.prepare('UPDATE deposits SET mature_at = ? WHERE id = ?').run(Date.now() - 1000, d1.data.id);
      await api(jarA, '/api/me'); // picu maybeTick -> processDueDeposits
      await sleep(500);
      meA = await me(jarA);
      check('(8) Jatuh tempo + tick: pokok + bunga kembali lokal (5.805.000 + 1.848.300 = 7.653.300)',
        approx(meA.citizen.usd, 7653300), `usd=${meA.citizen.usd}`);
      const myDeps2 = await api(jarA, '/api/deposit');
      check('(8) Deposito jatuh tempo berstatus matured',
        (myDeps2.data.deposits || []).some((x) => x.id === d1.data.id && x.status === 'matured'),
        JSON.stringify((myDeps2.data.deposits || []).map((x) => [x.id, x.status])));
    } else {
      check('(8) Jatuh tempo + tick: pokok + bunga kembali lokal (5.805.000 + 1.848.300 = 7.653.300)', false, 'deposito gagal dibuat — lewati');
      check('(8) Deposito jatuh tempo berstatus matured', false, 'deposito gagal dibuat — lewati');
    }

    // ---------- (9) Pindah kewarganegaraan: saldo dikonversi, Rp tetap ----------
    db.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(homeB, idA); // simulasi tiba di wilayah B
    const mv = await api(jarA, '/api/regions/move', { region_id: homeB });
    check('(9) Pindah ke wilayah B: ok, balanceLocal 15.306.600 (7.653.300 × 2 ÷ 1,0), balanceRp tetap 15.306.600',
      mv.status === 200 && approx(mv.data.balanceLocal, 15306600) && approx(mv.data.balanceRp, 15306600)
      && mv.data.currency?.code === codeB,
      `status=${mv.status} ${JSON.stringify(mv.data)}`);
    meA = await me(jarA);
    check('(9) /api/me setelah pindah: kode mata uang = kode wilayah B, saldo lokal 15.306.600',
      meA.regionCurrency?.code === codeB && approx(meA.citizen.usd, 15306600),
      `code=${meA.regionCurrency?.code} usd=${meA.citizen.usd}`);

    // ---------- (10) DOM dashboard: dompet lokal + ≈ Rp ----------
    const domA = track(await bootDom(BASE + '/#/dashboard', jarA));
    const dashTxt = await waitFor(() => {
      const t = domA.window.document.body.textContent || '';
      return t.includes(codeB) && t.includes('15.306.600') ? t : null;
    });
    check('(10) DOM #/dashboard: dompet menampilkan saldo lokal + kode mata uang daerah',
      !!dashTxt && dashTxt.includes('15.306.600') && dashTxt.includes(codeB),
      dashTxt ? dashTxt.slice(0, 200) : 'dompet tidak muncul');
    check('(10) DOM #/dashboard: ada acuan "≈ Rp" di samping saldo lokal',
      !!dashTxt && dashTxt.includes('≈ Rp15.306.600'),
      'acuan Rp tidak ditemukan');
    const hudA = domA.window.document.querySelector('#hud-usd')?.textContent || '';
    check('(10) DOM header: pill #hud-usd = kode + saldo lokal',
      hudA === codeB + '15.306.600', `pill=${hudA} harap=${codeB + '15.306.600'}`);

    // ---------- (11) Fallback Rp tanpa wilayah ----------
    db.prepare('UPDATE citizens SET home_region_id = 9999 WHERE id = ?').run(idA);
    meA = await me(jarA);
    check('(11) Tanpa wilayah: /api/me regionCurrency null (saldo = Rupiah)',
      meA.regionCurrency === null, `regionCurrency=${JSON.stringify(meA.regionCurrency)}`);
    const domF = track(await bootDom(BASE + '/#/dashboard', jarA));
    const hudF = await waitFor(() => {
      const el = domF.window.document.querySelector('#hud-usd');
      return el && el.textContent.includes('Rp') ? el.textContent : null;
    });
    check('(11) DOM header fallback: pill menampilkan Rupiah polos (Rp15.306.600)',
      hudF === 'Rp15.306.600', `pill=${hudF}`);
    // Kembalikan domisili A supaya sensus + DOM berikutnya konsisten.
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(homeB, idA);

    // ---------- (12) Sensus TERKAYA dalam lokal ----------
    const census = await (await jarA('/api/census')).json();
    const richA = (census.richest || []).find((x) => x.username === 'warga_uang_a');
    const richB = (census.richest || []).find((x) => x.username === 'warga_uang_b');
    check('(12) /api/census TERKAYA: A tampil 15.306.600 + kode wilayah B',
      richA && approx(richA.usd, 15306600) && richA.curCode === codeB,
      JSON.stringify(richA));
    check('(12) /api/census TERKAYA: B tampil 14.150.000 + kode wilayah B',
      richB && approx(richB.usd, 14150000) && richB.curCode === codeB,
      JSON.stringify(richB));
    check('(12) /api/census TERKAYA: A lebih kaya dari B (diurutkan nilai Rp)',
      richA && richB && (census.richest || []).indexOf(richA) < (census.richest || []).indexOf(richB),
      `urutan A=${(census.richest || []).indexOf(richA)} B=${(census.richest || []).indexOf(richB)}`);
    const domC = track(await bootDom(BASE + '/#/census', jarA));
    const censusTxt = await waitFor(() => {
      const t = domC.window.document.body.textContent || '';
      return t.includes('TERKAYA') && t.includes(codeB) ? t : null;
    });
    check('(12) DOM #/census: TERKAYA menampilkan saldo lokal + kode mata uang daerah',
      !!censusTxt && censusTxt.includes('15.306.600') && censusTxt.includes(codeB),
      censusTxt ? censusTxt.slice(censusTxt.indexOf('TERKAYA'), censusTxt.indexOf('TERKAYA') + 150) : 'panel tidak muncul');

    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[uang-daerah-pegangan-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[uang-daerah-pegangan-dom] ERROR:', e); process.exit(1); });
