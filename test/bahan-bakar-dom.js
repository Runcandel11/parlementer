// Parlementer — tes DOM toko bahan bakar: harga Bensin/Avtur (v7.0.26, jsdom + server sungguhan).
// Membuktikan (tiket Vincent PL-000038, 30 Nov 2026):
//   (1) /api/world melaporkan versi 7.0.26, skema tetap 54 (tanpa migrasi).
//   (2) ref_usd seed Bensin/Avtur = harga Rupiah ÷ 18300 (3/18300, 8/18300),
//       BUKAN 3.00/8.00 USD; ref_gold tidak berubah (0,02/0,05).
//   (3) Beli 10 Bensin → tagihan Rp30; saldo usd berkurang persis 30/18300;
//       beli 1000 Bensin (kasus Vincent) → Rp3.000, BUKAN Rp54,9 jt.
//   (4) Beli 100 Avtur → Rp800; saldo berkurang persis 800/18300.
//   (5) Validasi: kind tidak dikenal / qty 0 / qty 1001 ditolak 400;
//       saldo tidak cukup → 400 + pesan error menampilkan Rp3.000.
//   (6) Arbitrase sumbangan TERTUTUP: sumbang 1000 Bensin → kas negara
//       +0,16 USD (≈Rp2.928), BUKAN +3000 USD (Rp54,9 jt).
//   (7) DOM: halaman #/law menampilkan Rp3/unit + Rp8/unit; panduan
//       hukum-08/09 menyebut harga yang sama; konstanta game.js _RP.
// Jalankan: node test/bahan-bakar-dom.js  (atau: npm run test:bahan-bakar)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3533);
const DB_PATH = testDbPath('/tmp/parlementer-bahan-bakar-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.26';
const RP_PER_USD = 18300;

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
  await sleep(2500);
  return dom;
}
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';
const usdOf = (db, id) => db.prepare('SELECT usd FROM citizens WHERE id = ?').get(id).usd;
const stockOf = (db, id, name) => db.prepare(
  'SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = ?)',
).get(id, name).n;

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bahan-bakar-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bahan-bakar-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bahan-bakar-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.26', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const db = new DatabaseSync(DB_PATH);
    check('Skema 54: db_meta schema_version = 54 (tanpa migrasi)',
      db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value === '54',
      `schema_version=${db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value}`);

    // --- (2) ref_usd seed: harga Rupiah ÷ 18300, bukan angka Rupiah mentah ---
    const refBensin = db.prepare("SELECT ref_usd, ref_gold FROM commodities WHERE name = 'Bensin'").get();
    const refAvtur = db.prepare("SELECT ref_usd, ref_gold FROM commodities WHERE name = 'Avtur'").get();
    check('Seed: ref_usd Bensin = 3/18300 USD (≈Rp3)',
      refBensin && Math.abs(refBensin.ref_usd - 3 / RP_PER_USD) < 1e-12, `ref_usd=${refBensin?.ref_usd}`);
    check('Seed: ref_usd Avtur = 8/18300 USD (≈Rp8)',
      refAvtur && Math.abs(refAvtur.ref_usd - 8 / RP_PER_USD) < 1e-12, `ref_usd=${refAvtur?.ref_usd}`);
    check('Seed: ref_gold TIDAK berubah (Bensin 0,02 / Avtur 0,05)',
      refBensin?.ref_gold === 0.02 && refAvtur?.ref_gold === 0.05,
      `gold=${refBensin?.ref_gold}/${refAvtur?.ref_gold}`);

    // --- Setup warga ---
    const jar = makeJar(BASE);
    let r = await api(jar, '/api/auth/register', { email: 'warga_bensin@test.local', password: 'rahasia123', username: 'bensin_tester' });
    check('Daftar bensin_tester (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/tutorial/done', { via: 'test' });
    check('Tandai tutorial selesai (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/announcements/read', { all: true });
    check('Tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);
    const meId = (await jar('/api/me').then((x) => x.json())).citizen.id;
    // Saldo awal diketahui persis (100 USD = Rp1.830.000) supaya delta saldo
    // bisa ditegaskan sampai 9 desimal — bukan sekadar "berkurang".
    db.prepare('UPDATE citizens SET level = 10, gold = 3000, usd = 100 WHERE id = ?').run(meId);

    // --- (3) Beli Bensin: 10 unit = Rp30, 1000 unit = Rp3.000 (kasus Vincent) ---
    let before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 10 });
    check('Beli 10 Bensin = Rp30 (bukan 30 USD)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 30) < 0.01,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis 30/18300 setelah 10 Bensin',
      Math.abs(usdOf(db, meId) - (before - 30 / RP_PER_USD)) < 1e-9, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Bensin = 10 setelah beli 10', stockOf(db, meId, 'Bensin') === 10, `stok=${stockOf(db, meId, 'Bensin')}`);
    before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 1000 });
    check('KASUS VINCENT: beli 1000 Bensin = Rp3.000 (bukan Rp54,9 jt)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 3000) < 0.01 && r.data.cost < 1,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis 3000/18300 setelah 1000 Bensin',
      Math.abs(usdOf(db, meId) - (before - 3000 / RP_PER_USD)) < 1e-9, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Bensin = 1010 setelah beli 1000 lagi', stockOf(db, meId, 'Bensin') === 1010, `stok=${stockOf(db, meId, 'Bensin')}`);

    // --- (4) Avtur: 100 unit = Rp800 ---
    before = usdOf(db, meId);
    r = await api(jar, '/api/shop/fuel', { kind: 'avtur', qty: 100 });
    check('Beli 100 Avtur = Rp800 (bukan 800 USD)',
      r.status === 200 && r.data.ok && Math.abs(r.data.cost * RP_PER_USD - 800) < 0.01,
      `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * RP_PER_USD)})`);
    check('Saldo usd berkurang persis 800/18300 setelah 100 Avtur',
      Math.abs(usdOf(db, meId) - (before - 800 / RP_PER_USD)) < 1e-9, `sebelum=${before} sesudah=${usdOf(db, meId)}`);
    check('Stok Avtur = 100 setelah beli 100', stockOf(db, meId, 'Avtur') === 100, `stok=${stockOf(db, meId, 'Avtur')}`);

    // --- (5) Validasi + saldo tidak cukup (pesan error ber-Rupiah yang benar) ---
    r = await api(jar, '/api/shop/fuel', { kind: 'solar', qty: 10 });
    check('Jenis bahan bakar tidak dikenal DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 0 });
    check('Jumlah 0 DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 1001 });
    check('Jumlah 1001 (di atas maks 1000) DITOLAK (400)', r.status === 400, `status=${r.status}`);
    db.prepare('UPDATE citizens SET usd = 0.0001 WHERE id = ?').run(meId); // ≈Rp1,83
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 1000 });
    check('Saldo tidak cukup: beli 1000 Bensin DITOLAK (400) + pesan Rp3.000',
      r.status === 400 && typeof r.data.error === 'string' && r.data.error.includes('Rp3.000'),
      `status=${r.status} error=${r.data.error || ''}`);
    check('Saldo TIDAK berubah setelah pembelian gagal', Math.abs(usdOf(db, meId) - 0.0001) < 1e-9, `usd=${usdOf(db, meId)}`);
    db.prepare('UPDATE citizens SET usd = 100 WHERE id = ?').run(meId);

    // --- (6) Arbitrase sumbangan TERTUTUP (ref_usd ikut diperbaiki) ---
    r = await api(jar, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Dirikan negara (Level 10, 100 emas) berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const country = db.prepare('SELECT id, treasury_usd FROM country').get();
    check('Negara tercatat di DB', !!country, `country_id=${country?.id}`);
    const treasuryBefore = Number(country?.treasury_usd || 0);
    r = await api(jar, '/api/country/donate', { type: 'item', commodity: 'Bensin', qty: 1000 });
    // Nilai sumbangan = round(1000 × 3/18300 × 100)/100 = 0,16 USD (≈Rp2.928).
    // Sebelum fix: 1000 × 3.00 = 3000 USD (Rp54,9 jt) masuk kas negara.
    check('Sumbang 1000 Bensin: nilai ≈Rp2.928 (bukan Rp54,9 jt)',
      r.status === 200 && r.data.ok && Math.abs(Number(r.data.amount) - 0.16) < 0.011,
      `amount=${r.data.amount} status=${r.status} ${r.data.error || ''}`);
    const treasuryAfter = Number(db.prepare('SELECT treasury_usd FROM country WHERE id = ?').get(country.id).treasury_usd);
    check('Kas negara bertambah 0,16 USD saja',
      Math.abs(treasuryAfter - treasuryBefore - 0.16) < 0.011, `sebelum=${treasuryBefore} sesudah=${treasuryAfter}`);
    check('Stok Bensin berkurang 1000 setelah disumbang', stockOf(db, meId, 'Bensin') === 10, `stok=${stockOf(db, meId, 'Bensin')}`);

    // --- (7) DOM + statis: yang ditampilkan = yang ditagih ---
    const jar3 = makeJar(BASE);
    r = await api(jar3, '/api/auth/register', { email: 'warga_baru_bensin@test.local', password: 'rahasia123', username: 'warga_baru_bensin' });
    check('Daftar warga baru untuk DOM (API)', r.status === 200 && r.data.ok);
    await api(jar3, '/api/tutorial/done', { via: 'test' });
    await api(jar3, '/api/announcements/read', { all: true });
    const domLaw = track(await bootDom(BASE + '/#/law', jar3, BASE));
    const lawTxt = pageText(domLaw);
    check('Halaman #/law: Bensin Rp3/unit tampil', lawTxt.includes('Rp3/unit'), lawTxt.slice(0, 400));
    check('Halaman #/law: Avtur Rp8/unit tampil', lawTxt.includes('Rp8/unit'), lawTxt.slice(0, 400));
    const guideSrc = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    check('Panduan hukum-08: Bensin Rp3/unit', guideSrc.includes('Bensin (Rp3/unit'));
    check('Panduan hukum-09: Avtur Rp8/unit', guideSrc.includes('Avtur (Rp8/unit'));
    const gameSrc = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
    check('game.js: konstanta harga bahan bakar _RP (bukan _USD)',
      gameSrc.includes('FUEL_BENSIN_PRICE_RP = 3') && gameSrc.includes('FUEL_AVTUR_PRICE_RP = 8')
      && !gameSrc.includes('FUEL_BENSIN_PRICE_USD') && !gameSrc.includes('FUEL_AVTUR_PRICE_USD'));

    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[bahan-bakar-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[bahan-bakar-dom] ERROR:', e); process.exit(1); });
