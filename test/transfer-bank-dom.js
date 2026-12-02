// Parlementer — tes DOM Transfer Rupiah & Emas lewat bank (v7.0.33, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 30 Nov 2026 09:36 WIB — prioritas):
//   (1) /api/world melaporkan versi 7.0.48;
//   (2) GET /api/transfer/banks: 3 bank sistem (Kilat instan 5%, Parlementer
//       1 jam 2%, Rakyat 6 jam 0,5% — v7.0.72: angka itu kini BIAYA KECEPATAN
//       yang ditanggung bank, dipilih pengirim per transfer) + speedTiers +
//       accountFeePct 1% + batas harian Rp5.000.000 / 500 emas + bank
//       pilihan pemain (default Parlementer, v7.0.33);
//   (3) Cari penerima: nama + PL-ID ketemu, diri sendiri dikecualikan;
//   (4) Validasi server: tanpa kewarganegaraan 400, jumlah 0 → 400,
//       bank tidak dikenal 400, ke diri sendiri 400, penerima tak ada 404,
//       saldo tidak cukup 400;
//   (5) Transfer instan (Kilat, emas): saldo pengirim −(jumlah+fee 1%),
//       penerima +jumlah penuh, status done, notifikasi penerima;
//   (6) Transfer tertunda (Parlementer, emas): dana dipotong saat dibuat,
//       penerima BELUM bertambah, status pending; setelah deliver_at
//       dilewati + tick, dana masuk + status done;
//   (7) Transfer Rupiah instan (Kilat, 183.000 unit lokal = Rp183.000 = 10 USD @ kurs 1): usd bergerak;
//   (8) Batas harian emas 500/hari: 300 ok, 300 lagi ditolak 400;
//   (9) Statis: ROUTES.transfer + tautan drawer + panduan ekonomi-22
//       (total 250) + i18n nav.transfer & transfer.* id+en;
//   (10) Halaman #/transfer ter-render di browser (judul + nama bank).
// Aturan yang disengaja (lihat src/api-transfer.js): pengirim HARUS
// berkewarganegaraan (sejalan desain KTP v7.0.22); transfer masuk TIDAK kena
// pajak penghasilan (uang yang dipindah sudah milikmu — seperti Valas).
// Jalankan: node test/transfer-bank-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3524;
const DB_PATH = '/tmp/parlementer-transfer-bank-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.72';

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

  console.log('[transfer-bank-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'transfer-bank-test-secret' },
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
    if (!up) { console.log('[transfer-bank-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.72', world.version === EXPECTED_VERSION, `version=${world.version}`);
    // (1b) Skema 64: tabel transfers ada + db_meta = 63.
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 68: db_meta schema_version = 68', schemaRow?.value === '68', `schema=${schemaRow?.value}`);
    const trTable = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'transfers'").get();
    check('Skema 68: tabel transfers ada', !!trTable);

    // (2) Daftar bank + batas harian.
    const jarS = makeJar(BASE);
    const jarR = makeJar(BASE);
    const rs = await api(jarS, '/api/auth/register', { email: 'domTrS@test.local', password: 'rahasia123', username: 'pengirim_tr' });
    check('Daftar pengirim_tr (API)', rs.status === 200 && rs.data.ok, `status=${rs.status}`);
    const rr = await api(jarR, '/api/auth/register', { email: 'domTrR@test.local', password: 'rahasia123', username: 'penerima_tr' });
    check('Daftar penerima_tr (API)', rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const sender = await me(jarS);
    const receiver = await me(jarR);
    const banks = await api(jarS, '/api/transfer/banks');
    const bl = banks.data.banks || [];
    check('GET /api/transfer/banks: 3 bank', bl.length === 3, `n=${bl.length}`);
    const byId = Object.fromEntries(bl.map((b) => [b.id, b]));
    check('Bank Kilat Nusantara: instan, biaya 5%',
      byId.kilat?.name === 'Bank Kilat Nusantara' && byId.kilat?.feePct === 0.05 && byId.kilat?.delayMs === 0, JSON.stringify(byId.kilat));
    check('Bank Parlementer: 1 jam, biaya 2%',
      byId.parlementer?.name === 'Bank Parlementer' && byId.parlementer?.feePct === 0.02 && byId.parlementer?.delayMs === 3600_000, JSON.stringify(byId.parlementer));
    check('Bank Rakyat Bersatu: 6 jam, biaya 0,5%',
      byId.rakyat?.name === 'Bank Rakyat Bersatu' && byId.rakyat?.feePct === 0.005 && byId.rakyat?.delayMs === 6 * 3600_000, JSON.stringify(byId.rakyat));
    check('Batas harian: Rp5.000.000 / 500 emas',
      banks.data.limits?.idrRp === 5000000 && banks.data.limits?.gold === 500, JSON.stringify(banks.data.limits));
    check('v7.0.72: speedTiers kilat 5%/instan + parlementer 2%/1 jam + rakyat 0,5%/6 jam',
      (banks.data.speedTiers || []).find((x) => x.id === 'kilat')?.feePct === 0.05
      && (banks.data.speedTiers || []).find((x) => x.id === 'parlementer')?.feePct === 0.02
      && (banks.data.speedTiers || []).find((x) => x.id === 'rakyat')?.feePct === 0.005,
      JSON.stringify(banks.data.speedTiers));
    check('v7.0.72: accountFeePct = 1% (fee antar rekening flat)', banks.data.accountFeePct === 0.01, `accountFeePct=${banks.data.accountFeePct}`);
    check('Bank pilihan default pemain baru = Parlementer',
      banks.data.myBank?.id === 'parlementer', JSON.stringify(banks.data.myBank));

    // (3) Cari penerima.
    const searchName = await api(jarS, '/api/transfer/search?q=penerima_tr');
    check('Cari penerima by nama: ketemu penerima_tr',
      (searchName.data.results || []).some((x) => x.id === receiver.id && x.username === 'penerima_tr'), JSON.stringify(searchName.data.results));
    const plId = 'PL-' + String(receiver.id).padStart(6, '0');
    const searchPl = await api(jarS, `/api/transfer/search?q=${plId}`);
    check('Cari penerima by PL-ID: ketemu', (searchPl.data.results || []).some((x) => x.id === receiver.id), `q=${plId}`);
    const searchSelf = await api(jarS, '/api/transfer/search?q=pengirim_tr');
    check('Cari penerima: diri sendiri dikecualikan',
      !(searchSelf.data.results || []).some((x) => x.id === sender.id), JSON.stringify(searchSelf.data.results));

    // (4) Validasi (pengirim BELUM bernegara).
    const noCountry = await api(jarS, '/api/transfer', { currency: 'gold', bank: 'kilat', receiver_id: receiver.id, amount: 10 });
    check('Tanpa kewarganegaraan: transfer DITOLAK 400', noCountry.status === 400, `status=${noCountry.status} ${noCountry.data.error || ''}`);
    const zeroAmt = await api(jarS, '/api/transfer', { currency: 'gold', bank: 'kilat', receiver_id: receiver.id, amount: 0 });
    check('Jumlah 0: DITOLAK 400', zeroAmt.status === 400, `status=${zeroAmt.status}`);
    const selfTx = await api(jarS, '/api/transfer', { currency: 'gold', bank: 'kilat', receiver_id: sender.id, amount: 10 });
    check('Transfer ke diri sendiri: DITOLAK 400', selfTx.status === 400, `status=${selfTx.status}`);
    const noRecv = await api(jarS, '/api/transfer', { currency: 'gold', bank: 'kilat', receiver_id: 999999, amount: 10 });
    check('Penerima tidak ada: 404', noRecv.status === 404, `status=${noRecv.status}`);

    // (5) Dirikan negara untuk pengirim (Level 10 + 100 emas), lalu isi saldo.
    db.prepare('UPDATE citizens SET level = 10, gold = 1000, usd = 1000 WHERE id = ?').run(sender.id);
    const found = await api(jarS, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Pengirim mendirikan negara (syarat bank)', found.status === 200, `status=${found.status} ${found.data.error || ''}`);
    const afterFound = await me(jarS);
    check('Setelah dirikan negara: emas 900 (100 biaya), usd 1000',
      approx(afterFound.gold, 900) && approx(afterFound.usd, 1000), `gold=${afterFound.gold} usd=${afterFound.usd}`);
    const poor = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 5000 });
    check('Saldo tidak cukup: DITOLAK 400', poor.status === 400, `status=${poor.status}`);

    // (6) Transfer instan emas (bank pilihan Kilat, kecepatan kilat, 10 emas,
    // fee antar rekening 1% = 0,1; biaya kecepatan 5% = 0,5 ditanggung bank
    // sistem — hangus). Field `bank` di body DIABAIKAN — buktinya: kirim
    // dengan bank palsu, tetap sukses memakai bank pilihan (Kilat).
    const sw1 = await api(jarS, '/api/transfer/bank', { bank: 'kilat' });
    check('Ganti bank pilihan ke Kilat: ok', sw1.status === 200 && sw1.data.bank?.id === 'kilat', `status=${sw1.status} ${JSON.stringify(sw1.data.bank)}`);
    const t1 = await api(jarS, '/api/transfer', { currency: 'gold', bank: 'bank_palsu', receiver_id: receiver.id, amount: 10, speed: 'kilat' });
    check('Transfer instan emas: ok, status done', t1.status === 200 && t1.data.ok && t1.data.status === 'done' && approx(t1.data.fee, 0.1) && approx(t1.data.speedFee, 0.5), `status=${t1.status} fee=${t1.data.fee} speedFee=${t1.data.speedFee}`);
    const sAfter1 = await me(jarS);
    const rAfter1 = await me(jarR);
    check('Instan: pengirim emas 900 − 10,1 = 889,9', approx(sAfter1.gold, 889.9), `gold=${sAfter1.gold}`);
    check('Instan: penerima emas 50 + 10 penuh = 60', approx(rAfter1.gold, 60), `gold=${rAfter1.gold}`);
    const notifR = await api(jarR, '/api/notifications');
    check('Instan: penerima dapat notifikasi TRANSFER',
      (notifR.data.notifications || []).some((n) => n.category === 'TRANSFER'), `n=${(notifR.data.notifications || []).length}`);
    const histS1 = await api(jarS, '/api/transfer/history');
    check('Riwayat pengirim: 1 terkirim/done (emas 10, Kilat)',
      (histS1.data.transfers || []).some((x) => x.direction === 'out' && x.status === 'done' && x.currency === 'gold' && approx(x.amount, 10) && x.bank === 'kilat'),
      JSON.stringify((histS1.data.transfers || []).map((x) => [x.direction, x.status, x.amount])));
    const histR1 = await api(jarR, '/api/transfer/history');
    check('Riwayat penerima: 1 diterima/done',
      (histR1.data.transfers || []).some((x) => x.direction === 'in' && x.status === 'done' && approx(x.amount, 10)), `n=${(histR1.data.transfers || []).length}`);

    // (7) Transfer tertunda emas (bank pilihan Parlementer, kecepatan default
    // = parlementer, 20 emas, fee 1% = 0,2; speedFee 2% = 0,4 ditanggung bank).
    const sw2 = await api(jarS, '/api/transfer/bank', { bank: 'parlementer' });
    check('Ganti bank pilihan ke Parlementer: ok', sw2.status === 200 && sw2.data.bank?.id === 'parlementer', `status=${sw2.status}`);
    const swBad = await api(jarS, '/api/transfer/bank', { bank: 'bank_palsu' });
    check('Ganti bank tidak dikenal: DITOLAK 400', swBad.status === 400, `status=${swBad.status}`);
    const t2 = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 20 });
    check('Transfer tertunda emas: ok, status pending', t2.status === 200 && t2.data.status === 'pending' && approx(t2.data.fee, 0.2) && approx(t2.data.speedFee, 0.4), `status=${t2.status} fee=${t2.data.fee} speedFee=${t2.data.speedFee}`);
    const sAfter2 = await me(jarS);
    const rAfter2 = await me(jarR);
    check('Tertunda: dana pengirim langsung dipotong (889,9 − 20,2 = 869,7)', approx(sAfter2.gold, 869.7), `gold=${sAfter2.gold}`);
    check('Tertunda: penerima BELUM bertambah (emas tetap 60)', approx(rAfter2.gold, 60), `gold=${rAfter2.gold}`);
    // Paksa jatuh tempo + picu tick lewat /api/me.
    db.prepare("UPDATE transfers SET deliver_at = ? WHERE sender_id = ? AND status = 'pending'").run(Date.now() - 1000, sender.id);
    await api(jarS, '/api/me');
    await sleep(500);
    const rAfter2b = await me(jarR);
    check('Setelah jatuh tempo + tick: penerima emas 60 + 20 = 80', approx(rAfter2b.gold, 80), `gold=${rAfter2b.gold}`);
    const histS2 = await api(jarS, '/api/transfer/history');
    check('Setelah tick: transfer Parlementer jadi done',
      (histS2.data.transfers || []).some((x) => x.bank === 'parlementer' && x.status === 'done' && approx(x.amount, 20)), JSON.stringify((histS2.data.transfers || []).map((x) => [x.bank, x.status])));

    // (8) Transfer Rupiah instan (bank pilihan Kilat, kecepatan kilat,
    // 183.000 unit lokal = Rp183.000 = 10 USD @ kurs 1, fee 1% = 1.830 lokal;
    // speedFee 5% = 9.150 ditanggung bank). v7.0.48:
    // jumlah dikirim dalam unit lokal; pengirim diisi 1.000.000 lokal dulu
    // (saldo 1000 lokal dari (5) tidak cukup untuk 183.000).
    const sw3 = await api(jarS, '/api/transfer/bank', { bank: 'kilat' });
    check('Ganti bank pilihan ke Kilat lagi: ok', sw3.status === 200 && sw3.data.bank?.id === 'kilat', `status=${sw3.status}`);
    db.prepare('UPDATE citizens SET usd = 1000000 WHERE id = ?').run(sender.id);
    const t3 = await api(jarS, '/api/transfer', { currency: 'idr', receiver_id: receiver.id, amount: 183000, speed: 'kilat' });
    check('Transfer Rupiah instan: ok, status done', t3.status === 200 && t3.data.status === 'done' && approx(t3.data.fee, 1830), `status=${t3.status} fee=${t3.data.fee}`);
    const sAfter3 = await me(jarS);
    const rAfter3 = await me(jarR);
    check('Rupiah: pengirim usd 1.000.000 − 184.830 = 815.170', approx(sAfter3.usd, 815170), `usd=${sAfter3.usd}`);
    check('Rupiah: penerima usd 9.150.000 + 183.000 = 9.333.000', approx(rAfter3.usd, 9333000), `usd=${rAfter3.usd}`);

    // (9) Batas harian emas 500/hari (terpakai hari ini: 10 + 20 = 30).
    db.prepare('UPDATE citizens SET gold = 2000 WHERE id = ?').run(sender.id);
    const sw4 = await api(jarS, '/api/transfer/bank', { bank: 'parlementer' });
    check('Ganti bank pilihan ke Parlementer lagi: ok', sw4.status === 200, `status=${sw4.status}`);
    const lim1 = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 300 });
    check('Batas harian: 300 emas ok (30 + 300 = 330 ≤ 500)', lim1.status === 200, `status=${lim1.status} ${lim1.data.error || ''}`);
    const lim2 = await api(jarS, '/api/transfer', { currency: 'gold', receiver_id: receiver.id, amount: 300 });
    check('Batas harian: 300 emas lagi DITOLAK 400 (330 + 300 > 500)', lim2.status === 400, `status=${lim2.status}`);

    // (10) Statis: route + drawer + panduan + i18n.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: ROUTES.transfer ada + memanggil POST /api/transfer",
      appText.includes('ROUTES.transfer') && appText.includes("post('/api/transfer'"), 'ROUTES.transfer');
    check("Statis: halaman transfer memanggil POST /api/transfer/bank (ganti bank pilihan)",
      appText.includes("post('/api/transfer/bank'"), 'change-bank');
    check("Statis: halaman transfer menampilkan bank pilihan (radio my-bank)",
      appText.includes('name="my-bank"') && appText.includes("t('transfer.myBank')"), 'my-bank');
    check("Statis: drawer ekonomi berisi ['transfer', 'nav.transfer']",
      appText.includes("['transfer', 'nav.transfer'"), 'nav.transfer');
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("Statis: panduan ekonomi-23 ada (total 251)",
      guideJs.includes("id: 'ekonomi-23'") && guideIds.length === 251, `total=${guideIds.length}`);
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check("Statis: i18n nav.transfer + transfer.title ada (id+en)",
      (i18nJs.match(/'nav\.transfer'/g) || []).length >= 2 && (i18nJs.match(/'transfer\.title'/g) || []).length >= 2,
      `nav=${(i18nJs.match(/'nav\.transfer'/g) || []).length} title=${(i18nJs.match(/'transfer\.title'/g) || []).length}`);

    // (11) Halaman #/transfer ter-render di browser.
    const dom = await bootDom(BASE + '/#/transfer', jarS);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return (t.includes('TRANSFER KEKAYAAN') && t.includes('Bank Kilat Nusantara')) ? t : null;
    }, 12000);
    check('Halaman #/transfer ter-render (judul + Bank Kilat Nusantara)', !!rendered);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[transfer-bank-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[transfer-bank-dom] ERROR:', e); process.exitCode = 1; });
