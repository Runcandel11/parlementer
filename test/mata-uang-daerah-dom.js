// Parlementer — tes DOM Mata Uang Daerah (v7.0.25, tampilan v7.0.28, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.48;
//   (2) Statis (fungsi murni src/game.js): aturan kode mata uang —
//       Riau→RRp, Jakarta→JRp, Jawa Barat→JWRp (contoh pemilik), peta
//       lengkap 17 wilayah, tabrakan diperpanjang (Jawa Timur→JaTRp,
//       Sulawesi Selatan→SuSRp, Sulawesi Utara→SuURp), nama kosong→'Rp';
//       rumus indeks kota (bobot + normalisasi + jepit) dan kurs
//       (indeks/100, jepit [0,20 ... 3,00]) serta konversi Rupiah↔lokal;
//   (3) Skema: kolom currency_code / exchange_rate / city_index /
//       currency_factors ada di tabel regions (PRAGMA);
//   (4) GET /api/currencies: 17 wilayah, kode sesuai peta + unik, kurs
//       di [0,2 ... 3,00], indeks di [20, 300], faktor lengkap, kurs =
//       indeks/100 dan indeks = jumlah berbobot faktor;
//   (5) Kurs mengikuti keadaan kota: wilayah domisili satu-satunya warga
//       (populasi 1 dari rata-rata 1/17) punya faktor populasi 200 dan
//       kurs tertinggi; pindah domisili + tick ulang → faktor populasi
//       pindah dan kurs ikut berubah;
//   (6) GET /api/me: regionCurrency (domisili) + currentRegionCurrency —
//       kode cocok wilayah domisili, balanceLocal = saldo lokal tersimpan,
//       balanceRp = lokal × kurs (v7.0.48: saldo dipegang dalam lokal);
//   (7) Pasar lokal: penawaran membawa seller_currency_code +
//       seller_exchange_rate (mata uang daerah penjual); kartu penawaran
//       di #/market menampilkan harga lokal (≈ ... RRp); form jual
//       menampilkan konversi harga ketikan secara live (#sell-local-hint);
//   (8) Dompet dashboard menampilkan saldo dalam mata uang daerah;
//       halaman wilayah (#/region) menampilkan panel MATA UANG DAERAH
//       (kode + kurs + indeks + faktor); halaman negara (#/country)
//       menampilkan kurs semua 17 wilayah;
//   (9) Statis: entri panduan ekonomi-22 ada (total 262); kunci i18n
//       dash.wallet.local ada di kamus id + en.
// (10) Tampilan mata uang daerah (v7.0.28): pill dompet header (#hud-usd)
//   tampil dalam mata uang daerah domisili (kode + saldo lokal, fallback
//   Rp bila regionCurrency tidak ada); harga BESAR kartu pasar lokal =
//   mata uang daerah penjual, Rupiah hanya catatan kecil (Rp…/unit),
//   tanpa baris "mata uang … penjual" yang duplikat; nama penjual tampil
//   utuh + CSS .offer-top membungkus supaya tidak terhimpit vertikal.
// (11) Tabel konversi di halaman wilayah (v7.0.43): blok 🔁 KONVERSI di
//   panel MATA UANG DAERAH — 1 unit mata uang wilayah ini = rasio kurs di
//   tiap mata uang daerah lain (diurutkan kode), baris Rp tetap ada,
//   wilayah sendiri tidak masuk daftar; data kurs lain kosong → blok
//   hilang tapi halaman tetap jalan.
// Murni tampilan + konversi — suite ini tidak mengubah saldo, pajak,
// atau aturan pasar apa pun (ledger tetap Rupiah).
// Jalankan: node test/mata-uang-daerah-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
import {
  regionCurrencyCode, normalizeCityFactor, computeCityIndex,
  regionRateFromIndex, rupiahToLocal, localToRupiah, CITY_INDEX_WEIGHTS,
} from '../src/game.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3523);
const DB_PATH = testDbPath('/tmp/parlementer-mata-uang-daerah-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.66';
// Peta kode yang diharapkan (aturan regionCurrencyCode, id menaik).
const EXPECTED_CODES = {
  'Kepulauan Riau': 'RRp', 'Jakarta': 'JRp', 'Jawa Barat': 'JWRp',
  'Jawa Tengah': 'JTRp', 'Jawa Timur': 'JaTRp', 'Sumatera Utara': 'SURp',
  'Sumatera Barat': 'SBRp', 'Sumatera Selatan': 'SSRp',
  'Kalimantan Barat': 'KBRp', 'Kalimantan Timur': 'KTRp',
  'Kalimantan Selatan': 'KSRp', 'Sulawesi Selatan': 'SuSRp',
  'Sulawesi Utara': 'SuURp', 'Bali': 'BRp',
  'Nusa Tenggara Barat': 'NTBRp', 'Nusa Tenggara Timur': 'NTTRp',
  'Papua': 'PRp',
};
const FACTOR_KEYS = ['pop', 'production', 'treasury', 'market', 'education', 'cityScore'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 10000) / 10000;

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // ---------- (2) Fungsi murni: kode mata uang ----------
  check("Kode: 'Kepulauan Riau' → RRp (contoh pemilik: Riau)",
    regionCurrencyCode('Kepulauan Riau') === 'RRp', regionCurrencyCode('Kepulauan Riau'));
  check("Kode: 'Jakarta' → JRp", regionCurrencyCode('Jakarta') === 'JRp');
  check("Kode: 'Jawa Barat' → JWRp", regionCurrencyCode('Jawa Barat') === 'JWRp');
  {
    const taken = new Set();
    const got = {};
    let bad = [];
    for (const name of Object.keys(EXPECTED_CODES)) {
      const code = regionCurrencyCode(name, taken);
      taken.add(code);
      got[name] = code;
      if (code !== EXPECTED_CODES[name]) bad.push(`${name}: ${code} ≠ ${EXPECTED_CODES[name]}`);
    }
    check('Kode: peta lengkap 17 wilayah sesuai aturan (id menaik)', bad.length === 0 && taken.size === 17, bad.join('; ') || '17 kode unik');
  }
  check("Kode tabrakan: 'Jawa Timur' → JaTRp bila JTRp sudah dipakai",
    regionCurrencyCode('Jawa Timur', new Set(['JTRp'])) === 'JaTRp');
  check("Kode tabrakan: 'Sulawesi Selatan' → SuSRp bila SSRp sudah dipakai",
    regionCurrencyCode('Sulawesi Selatan', new Set(['SSRp'])) === 'SuSRp');
  check("Kode tabrakan: 'Sulawesi Utara' → SuURp bila SURp sudah dipakai",
    regionCurrencyCode('Sulawesi Utara', new Set(['SURp'])) === 'SuURp');
  check("Kode: nama kosong → 'Rp'", regionCurrencyCode('') === 'Rp' && regionCurrencyCode('Kepulauan') === 'Rp');

  // ---------- (2) Fungsi murni: rumus indeks + kurs + konversi ----------
  check('Normalisasi: rata-rata 0 → netral 100', normalizeCityFactor(5, 0) === 100);
  check('Normalisasi: 2× rata-rata → 200 (dijepit)', normalizeCityFactor(200, 100) === 200);
  check('Normalisasi: 0,5× rata-rata → 50', normalizeCityFactor(50, 100) === 50);
  check('Normalisasi: 3× rata-rata → 200 (dijepit)', normalizeCityFactor(300, 100) === 200);
  check('Indeks: semua faktor 100 → 100',
    computeCityIndex({ pop: 100, production: 100, treasury: 100, market: 100, education: 100, cityScore: 100 }) === 100);
  check('Indeks: semua faktor 200 → 200',
    computeCityIndex({ pop: 200, production: 200, treasury: 200, market: 200, education: 200, cityScore: 200 }) === 200);
  check('Indeks: populasi 200, sisanya 100 → 125 (bobot pop 25%)',
    computeCityIndex({ pop: 200, production: 100, treasury: 100, market: 100, education: 100, cityScore: 100 }) === 125);
  check('Indeks: semua faktor 0 → 20 (dijepit bawah)',
    computeCityIndex({ pop: 0, production: 0, treasury: 0, market: 0, education: 0, cityScore: 0 }) === 20);
  check('Indeks: semua faktor 300 → 300 (dijepit atas)',
    computeCityIndex({ pop: 300, production: 300, treasury: 300, market: 300, education: 300, cityScore: 300 }) === 300);
  check('Kurs: indeks 100 → 1,00 (paritas)', regionRateFromIndex(100) === 1);
  check('Kurs: indeks 125 → 1,25', regionRateFromIndex(125) === 1.25);
  check('Kurs: indeks 20 → 0,20 (batas bawah)', regionRateFromIndex(20) === 0.2);
  check('Kurs: indeks 300 → 3,00 (batas atas)', regionRateFromIndex(300) === 3);
  check('Kurs: indeks 500 → 3,00 (dijepit)', regionRateFromIndex(500) === 3);
  check('Kurs: indeks 0 → 0,20 (dijepit)', regionRateFromIndex(0) === 0.2);
  check('Konversi: Rp183.000 @ kurs 1 → 183.000 unit lokal', rupiahToLocal(183000, 1) === 183000);
  check('Konversi: Rp183.000 @ kurs 1,5 → 122.000 unit lokal', rupiahToLocal(183000, 1.5) === 122000);
  check('Konversi bolak-balik: 122.000 lokal @ 1,5 → Rp183.000', localToRupiah(122000, 1.5) === 183000);
  check('Konversi: Rp0 → 0 unit lokal', rupiahToLocal(0, 2) === 0);

  console.log('[mata-uang-daerah-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'mata-uang-daerah-test-secret' },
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
    if (!up) { console.log('[mata-uang-daerah-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.66', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (9) Statis: panduan + i18n + penanda client.
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("Panduan ekonomi-22 'Mata uang daerah' ada (total 262 entri)",
      guideText.includes("id: 'ekonomi-22'") && guideCount === 262, `count=${guideCount}`);
    check("Panduan ekonomi-22 menyebut RRp/JRp/JWRp + 'keadaan kota'",
      guideText.includes('RRp') && guideText.includes('JWRp') && guideText.includes('keadaan kota'));
    const i18nText = await (await fetch(BASE + '/js/i18n.js')).text();
    const idBlock = i18nText.slice(i18nText.indexOf('id: {'), i18nText.indexOf('en: {'));
    const enBlock = i18nText.slice(i18nText.indexOf('en: {'));
    check('i18n: kunci dash.wallet.local ada di kamus id + en',
      idBlock.includes("'dash.wallet.local':") && enBlock.includes("'dash.wallet.local':"));
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: fmtLocal + panel MATA UANG DAERAH + regionCurrency + seller_currency_code ada',
      appText.includes('const fmtLocal') && appText.includes('MATA UANG DAERAH')
      && appText.includes('ME.regionCurrency') && appText.includes('seller_currency_code'));
    check("app.js (v7.0.43): blok KONVERSI di panel wilayah ada (fetch /api/currencies + rasio kurs)",
      appText.includes('KONVERSI') && appText.includes("api('/api/currencies')"),
      'blok konversi tidak ditemukan');

    // (3) Skema: kolom mata uang daerah di tabel regions.
    const db = new DatabaseSync(DB_PATH);
    const regionCols = db.prepare('PRAGMA table_info(regions)').all().map((c) => c.name);
    check('Skema: regions punya currency_code / exchange_rate / city_index / currency_factors',
      ['currency_code', 'exchange_rate', 'city_index', 'currency_factors'].every((c) => regionCols.includes(c)),
      regionCols.join(','));
    const seededCodes = db.prepare('SELECT name, currency_code FROM regions ORDER BY id').all();
    const seedBad = seededCodes.filter((r) => EXPECTED_CODES[r.name] !== r.currency_code);
    check('Seed: 17 wilayah punya kode mata uang sesuai aturan',
      seededCodes.length === 17 && seedBad.length === 0,
      seedBad.map((r) => `${r.name}=${r.currency_code}`).join('; ') || '17/17');

    // Daftar warga A — tick pertama mungkin sudah jalan saat 0 warga
    // (maybeTick di middleware /api/), jadi paksa tick ulang setelah
    // warga ada supaya kurs dihitung dari keadaan kota yang sebenarnya.
    const jarA = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domMataUang@test.local', password: 'rahasia123', username: 'warga_matauang' });
    check('Daftar warga_matauang (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);
    const meA0 = await (await jarA('/api/me')).json();
    const citizenA = meA0.citizen.id;
    const homeIdA = meA0.citizen.home_region_id;
    check('warga_matauang punya citizen id + wilayah domisili', !!citizenA && !!homeIdA, `citizen=${citizenA} home=${homeIdA}`);
    const homeNameA = db.prepare('SELECT name FROM regions WHERE id = ?').get(homeIdA)?.name;
    const homeCodeA = EXPECTED_CODES[homeNameA];

    const forceTick = async () => {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
      await jarA('/api/me'); // memicu maybeTick (async)
      await sleep(1500);
    };
    await forceTick();

    // (4) GET /api/currencies setelah tick.
    const curRes = await (await jarA('/api/currencies')).json();
    const curs = curRes.currencies || [];
    check('GET /api/currencies: 17 wilayah', curs.length === 17, `n=${curs.length}`);
    const codeBad = curs.filter((c) => EXPECTED_CODES[c.regionName] !== c.code);
    check('GET /api/currencies: kode semua wilayah sesuai peta + unik',
      codeBad.length === 0 && new Set(curs.map((c) => c.code)).size === 17,
      codeBad.map((c) => `${c.regionName}=${c.code}`).join('; ') || '17 kode unik');
    check('GET /api/currencies: kurs di [0,20 ... 3,00] dan indeks di [20, 300]',
      curs.every((c) => c.rate >= 0.2 && c.rate <= 3 && c.cityIndex >= 20 && c.cityIndex <= 300),
      `rate ${Math.min(...curs.map((c) => c.rate))}–${Math.max(...curs.map((c) => c.rate))}`);
    check('GET /api/currencies: rincian faktor lengkap (6 kunci)',
      curs.every((c) => FACTOR_KEYS.every((k) => typeof c.factors?.[k] === 'number')),
      JSON.stringify(curs[0]?.factors));
    {
      // Kurs = indeks/100 dan indeks = jumlah berbobot faktor.
      const w = CITY_INDEX_WEIGHTS;
      let badMath = [];
      for (const c of curs) {
        if (round4(c.cityIndex / 100) !== round4(c.rate)) badMath.push(`${c.code}: rate ${c.rate} ≠ ${c.cityIndex}/100`);
        const sum = w.pop * c.factors.pop + w.production * c.factors.production + w.treasury * c.factors.treasury
          + w.market * c.factors.market + w.education * c.factors.education + w.cityScore * c.factors.cityScore;
        if (Math.abs(round2(sum) - round2(c.cityIndex)) > 0.01) badMath.push(`${c.code}: indeks ${c.cityIndex} ≠ Σbobot ${round2(sum)}`);
      }
      check('GET /api/currencies: kurs = indeks/100 dan indeks = Σ bobot × faktor', badMath.length === 0, badMath.join('; ') || 'matematika cocok');
    }
    // (5) Kurs mengikuti keadaan kota: 1 warga → domisilinya faktor
    // populasi 200 (1 dari rata-rata 1/17 → dijepit 200), lainnya 0.
    const mineCur = curs.find((c) => c.regionId === homeIdA);
    const others = curs.filter((c) => c.regionId !== homeIdA);
    check('Kurs mengikuti kota: wilayah domisili faktor populasi 200, lainnya 0',
      mineCur?.factors.pop === 200 && others.every((c) => c.factors.pop === 0),
      `mine.pop=${mineCur?.factors.pop} others=${[...new Set(others.map((c) => c.factors.pop))].join(',')}`);
    check('Kurs mengikuti kota: kurs wilayah domisili > semua wilayah kosong',
      mineCur && others.every((c) => mineCur.rate > c.rate),
      `mine=${mineCur?.code} ${mineCur?.rate} vs maks lain ${Math.max(...others.map((c) => c.rate))}`);
    check('GET /api/currencies: mine = wilayah domisili pemanggil', curRes.mine === homeIdA, `mine=${curRes.mine}`);

    // (6) GET /api/me: konversi saldo.
    const meA = await (await jarA('/api/me')).json();
    const rc = meA.regionCurrency;
    check('GET /api/me: regionCurrency kode = kode wilayah domisili',
      rc?.code === homeCodeA, `code=${rc?.code} home=${homeNameA} (${homeCodeA})`);
    check('GET /api/me: balanceLocal = saldo lokal tersimpan (citizens.usd), balanceRp = lokal × kurs',
      rc && Math.abs(round2(rc.balanceLocal) - round2(meA.citizen.usd)) < 0.01 && Math.abs(round2(rc.balanceRp) - round2(meA.citizen.usd * rc.rate)) < 0.01,
      `usd=${meA.citizen.usd} rate=${rc?.rate} local=${rc?.balanceLocal} rp=${rc?.balanceRp}`);
    check('GET /api/me: currentRegionCurrency ada (lokasi saat ini)',
      !!meA.currentRegionCurrency?.code && meA.currentRegionCurrency.regionId === meA.citizen.region_id,
      `code=${meA.currentRegionCurrency?.code}`);

    // (5b) Pindah domisili + tick ulang → faktor populasi + kurs pindah.
    const otherRegion = curs.find((c) => c.regionId !== homeIdA);
    const rateBeforeOld = mineCur.rate;
    const rateBeforeNew = otherRegion.rate;
    db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(otherRegion.regionId, otherRegion.regionId, citizenA);
    await forceTick();
    const curRes2 = await (await jarA('/api/currencies')).json();
    const curs2 = curRes2.currencies || [];
    const newMine = curs2.find((c) => c.regionId === otherRegion.regionId);
    const oldHome = curs2.find((c) => c.regionId === homeIdA);
    check('Pindah domisili + tick: faktor populasi pindah ke wilayah baru (200) dan lama jadi 0',
      newMine?.factors.pop === 200 && oldHome?.factors.pop === 0,
      `baru=${newMine?.factors.pop} lama=${oldHome?.factors.pop}`);
    check('Pindah domisili + tick: kurs wilayah baru naik, wilayah lama turun',
      newMine && oldHome && newMine.rate > rateBeforeNew && oldHome.rate < rateBeforeOld,
      `baru ${rateBeforeNew}→${newMine?.rate}, lama ${rateBeforeOld}→${oldHome?.rate}`);
    const meA2 = await (await jarA('/api/me')).json();
    check('Pindah domisili: /api/me regionCurrency ikut wilayah baru',
      meA2.regionCurrency?.code === otherRegion.code && meA2.regionCurrency?.regionId === otherRegion.regionId,
      `code=${meA2.regionCurrency?.code}`);

    // (7) Pasar lokal: penawaran membawa mata uang daerah penjual.
    const besiId = db.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get()?.id;
    db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(citizenA, 'local', besiId, 1, 10, 1.10, Date.now());
    const mkt = await (await jarA('/api/market?scope=local')).json();
    const myOffer = (mkt.offers || []).find((o) => o.seller_id === citizenA && o.commodity_id === besiId);
    check('GET /api/market: penawaran membawa seller_currency_code + seller_exchange_rate',
      myOffer?.seller_currency_code === otherRegion.code && Number(myOffer?.seller_exchange_rate) === Number(newMine.rate),
      `code=${myOffer?.seller_currency_code} rate=${myOffer?.seller_exchange_rate}`);

    // (8a) DOM dashboard: dompet menampilkan saldo dalam mata uang daerah.
    const domA = track(await bootDom(BASE + '/#/dashboard', jarA));
    const dashTxt = await waitFor(() => {
      const t = domA.window.document.body.textContent || '';
      return t.includes('Mata uang daerah') ? t : null;
    });
    const localFmt = Number(meA2.regionCurrency.balanceLocal).toLocaleString('id-ID', { maximumFractionDigits: 2 });
    check('DOM #/dashboard: dompet menampilkan saldo dalam mata uang daerah',
      !!dashTxt && dashTxt.includes(`(${otherRegion.code})`) && dashTxt.includes(localFmt),
      `code ${otherRegion.code} saldo ${localFmt} tampil`);

    // (8b) DOM halaman wilayah: panel MATA UANG DAERAH.
    const domR = track(await bootDom(BASE + '/#/region/' + otherRegion.regionId, jarA));
    const regionTxt = await waitFor(() => {
      const t = domR.window.document.body.textContent || '';
      return t.includes('MATA UANG DAERAH') ? t : null;
    });
    check('DOM #/region: panel MATA UANG DAERAH (kode + kurs + indeks)',
      !!regionTxt && regionTxt.includes(otherRegion.code) && regionTxt.includes('Kurs') && regionTxt.includes('Indeks kota'),
      regionTxt ? regionTxt.slice(regionTxt.indexOf('MATA UANG DAERAH'), regionTxt.indexOf('MATA UANG DAERAH') + 120) : 'panel tidak muncul');

    // (11) Tabel konversi (v7.0.43): blok 🔁 KONVERSI di panel yang sama.
    {
      const target = curs2.filter((c) => c.regionId !== otherRegion.regionId)
        .sort((a, b) => String(a.code).localeCompare(String(b.code)))[0];
      const ratioFmt = (newMine.rate / Number(target.rate)).toLocaleString('id-ID', { maximumFractionDigits: 2 });
      const rowCount = (regionTxt.match(new RegExp('1 ' + otherRegion.code + ' = ', 'g')) || []).length;
      check('DOM #/region (11a): blok 🔁 KONVERSI muncul dengan nilai rasio kurs yang benar',
        !!regionTxt && regionTxt.includes('KONVERSI') && regionTxt.includes(`1 ${otherRegion.code} = ${ratioFmt} ${target.code}`),
        `harap 1 ${otherRegion.code} = ${ratioFmt} ${target.code}`);
      check('DOM #/region (11b): baris Rp lama tetap ada (1 KODE = Rp…)',
        !!regionTxt && regionTxt.includes(`1 ${otherRegion.code} = Rp`),
        'baris Rp hilang');
      check('DOM #/region (11c): wilayah sendiri tidak masuk daftar konversi (16 baris + 1 baris Rp = 17)',
        rowCount === 17 && !regionTxt.includes(`1 ${otherRegion.code} = 1,00 ${otherRegion.code}`),
        `baris "1 ${otherRegion.code} = " = ${rowCount}`);
    }
    // (11d) Data kurs lain kosong → blok konversi hilang, halaman tetap jalan.
    const jarNoCur = async (url, opts = {}) => {
      if (String(url).includes('/api/currencies')) {
        return new Response(JSON.stringify({ currencies: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return jarA(url, opts);
    };
    const domNC = track(await bootDom(BASE + '/#/region/' + otherRegion.regionId, jarNoCur));
    const noCurTxt = await waitFor(() => {
      const t = domNC.window.document.body.textContent || '';
      return t.includes('MATA UANG DAERAH') ? t : null;
    });
    check('DOM #/region (11d): kurs lain kosong → blok KONVERSI hilang, panel + baris Rp tetap ada',
      !!noCurTxt && !noCurTxt.includes('KONVERSI') && noCurTxt.includes(`1 ${otherRegion.code} = Rp`),
      noCurTxt ? noCurTxt.slice(noCurTxt.indexOf('MATA UANG DAERAH'), noCurTxt.indexOf('MATA UANG DAERAH') + 150) : 'panel tidak muncul');

    // (8c) DOM halaman negara: kurs semua 17 wilayah.
    const domC = track(await bootDom(BASE + '/#/country', jarA));
    const countryTxt = await waitFor(() => {
      const t = domC.window.document.body.textContent || '';
      return t.includes('MATA UANG DAERAH') ? t : null;
    });
    const codesShown = countryTxt ? ['RRp', 'JRp', 'JWRp', 'JaTRp', 'SuSRp', 'NTBRp', 'PRp'].filter((c) => countryTxt.includes(c)) : [];
    check('DOM #/country: panel kurs 17 wilayah (RRp/JRp/JWRp/dst.)',
      codesShown.length === 7, `tampil ${codesShown.length}/7 sampel`);

    // (7b) DOM pasar: kartu penawaran menampilkan harga lokal penjual +
    // form jual menampilkan konversi harga ketikan secara live.
    const domM = track(await bootDom(BASE + '/#/market', jarA));
    const docM = domM.window.document;
    await waitFor(() => docM.querySelector(`[data-com="${besiId}"]`));
    docM.querySelector(`[data-com="${besiId}"]`)?.click();
    // (v7.0.28) Harga besar kartu kini = mata uang daerah penjual, jadi
    // tunggu string harga lokalnya (bukan lagi frasa "mata uang").
    const localPriceStr = (1.10 * 18300 / Number(newMine.rate)).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' ' + otherRegion.code;
    const offerTxt = await waitFor(() => {
      const t = docM.querySelector('#offer-detail')?.textContent || '';
      return t.includes(localPriceStr) ? t : null;
    }, 8000);
    check('DOM #/market: kartu penawaran menampilkan harga dalam mata uang daerah penjual',
      !!offerTxt && offerTxt.includes(otherRegion.code) && offerTxt.includes(localPriceStr),
      offerTxt ? offerTxt.slice(0, 200) : 'tidak ada harga lokal');
    const sellPrice = docM.querySelector('#sell-price');
    sellPrice.value = '197640';
    sellPrice.dispatchEvent(new domM.window.Event('input', { bubbles: true }));
    const hintTxt = await waitFor(() => {
      const t = docM.querySelector('#sell-local-hint')?.textContent || '';
      return t.includes(otherRegion.code) ? t : null;
    }, 5000);
    check('DOM #/market: form jual menampilkan konversi live harga ketikan ke mata uang daerah',
      !!hintTxt && hintTxt.includes(otherRegion.code),
      hintTxt || 'hint kosong');

    // (10) Tampilan mata uang daerah (v7.0.28).
    const hudUsdM = docM.querySelector('#hud-usd')?.textContent || '';
    check('DOM header (v7.0.28): pill #hud-usd tampil dalam mata uang daerah domisili (kode + saldo lokal)',
      hudUsdM === otherRegion.code + localFmt,
      `pill=${hudUsdM} harap=${otherRegion.code + localFmt}`);
    const bigEl = docM.querySelector('.offer-price .big');
    const bigTxt = bigEl?.textContent || '';
    check('DOM #/market (v7.0.28): harga BESAR kartu lokal = mata uang daerah penjual, bukan Rp',
      bigTxt.trim() === localPriceStr && !bigTxt.startsWith('Rp'),
      `big=${bigTxt}`);
    const detailTxt = [...docM.querySelectorAll('.offer-price .detail')].map((e) => e.textContent).join(' | ');
    check('DOM #/market (v7.0.28): Rupiah hanya catatan kecil (Rp…/unit), tanpa baris duplikat "mata uang … penjual"',
      detailTxt.includes('Rp') && detailTxt.includes('/unit') && !(offerTxt || '').includes('mata uang ' + otherRegion.code + ' penjual'),
      detailTxt || 'tidak ada .detail');
    const sellerEl = docM.querySelector('.offer-seller');
    check('DOM #/market (v7.0.28): nama penjual tampil utuh dalam satu elemen',
      !!sellerEl && sellerEl.textContent.includes('warga_matauang'),
      sellerEl?.textContent || 'tidak ada .offer-seller');
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS (v7.0.28): .offer-top boleh membungkus + .offer-mid punya lebar minimum (nama penjual tidak terhimpit)',
      /\.offer-top\s*\{[^}]*flex-wrap:\s*wrap/.test(cssText) && /\.offer-mid\s*\{[^}]*min-width:\s*80px/.test(cssText),
      'offer-top/offer-mid');
    check('app.js (v7.0.28, v7.0.48): pill header punya fallback Rp bila regionCurrency tidak ada',
      appText.includes("$('#hud-usd').textContent = ME.regionCurrency") && appText.includes(': fmtIDR(c.usd)'),
      'fallback Rp ada');

    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[mata-uang-daerah-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[mata-uang-daerah-dom] ERROR:', e); process.exit(1); });
