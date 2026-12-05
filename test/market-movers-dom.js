// Parlementer — tes DOM panel "Pergerakan Terbesar" di pasar (v8.0.39, poles Lane 2).
// Membuktikan (di jsdom + server sungguhan):
//   (1) CSS: .movers-panel/.movers-grid (2 kolom, 1 kolom di HP) +
//       .movers-row/.movers-pct.movers-up/.movers-down (hijau/merah) +
//       label jujur "vs harga pertama ... sesi ini";
//   (2) Pasar tanpa penawaran: TIDAK ada .movers-panel, papan tetap tampil;
//   (3) Render pertama dengan 2 penawaran: TIDAK ada panel (belum ada yang
//       bergerak — harga pertama baru dicatat sebagai pembanding sesi);
//   (4) Gandum naik 900 → 1200 lalu render ulang: panel tampil, kolom
//       "NAIK TERBESAR" berisi Gandum "▲ 33,3%" (class movers-up, peringkat
//       1); TIDAK ada kolom "TURUN TERBESAR"; Besi tidak ada di panel;
//   (5) Besi turun 500 → 250: kolom "TURUN TERBESAR" tampil dengan Besi
//       "▼ 50%" (class movers-down); Gandum tetap di kolom naik;
//   (6) Render ulang tanpa perubahan: panel TIDAK berubah (pembandingnya
//       harga PERTAMA sesi ini, bukan render sebelumnya — beda dengan
//       Price Flash / pita yang membandingkan render berurutan);
//   (7) Batas 3 besar + urutan: 3 komoditas lagi bergerak (+50% / +30% /
//       +10%) — kolom naik hanya 3 baris, urut % terbesar dulu (Kayu 50%,
//       Gandum 33,3%, Batu Bara 30%), Tembaga (+10%) TIDAK tampil.
// Adaptasi pasca-v7.0.46 (seperti market-ticker-dom.js): harga lokal kini
// diketik dalam unit lokal penjual (PATCH /api/market/offers mengonversi
// via localPriceToUsd, minimum 0,01 USD) — harga acuan yang dipakai di
// sini (900/1200/500/250/1000/1500/1300/1100 USD) dihitung ke unit lokal
// dari kurs wilayah domisili warga tes (GET /api/currencies), supaya %
// panel tetap 33,3% / -50% / +50% / +30% / +10% apa pun kurs wilayahnya
// (domisili acak saat daftar).
// Jalankan: node test/market-movers-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-market-movers-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.55';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar() {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body, method = 'POST') {
  const res = await jar(path, body === undefined ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

async function openMarket(dom) {
  const { window } = dom;
  window.location.hash = '#/market';
  window.route();
  await sleep(900);
}

function panel(doc) { return doc.querySelector('.movers-panel'); }
function panelText(doc) { return panel(doc)?.textContent || ''; }
function colRows(doc, title) {
  const cols = [...doc.querySelectorAll('.movers-panel .movers-col')];
  const col = cols.find((c) => (c.querySelector('.movers-col-title')?.textContent || '').includes(title));
  return col ? [...col.querySelectorAll('.movers-row')] : [];
}
function rowNames(rows) { return rows.map((r) => r.querySelector('.movers-name')?.textContent || ''); }

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[market-movers-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'market-movers-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[market-movers-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.55', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) CSS disajikan + aturan panel movers ada di dalamnya.
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('CSS: .movers-panel ada', css.includes('.movers-panel'));
    check('CSS: .movers-grid 2 kolom', css.includes('.movers-grid') && css.includes('grid-template-columns: 1fr 1fr'));
    check('CSS: 1 kolom di HP (max-width 640px)', css.includes('@media (max-width: 640px)') && /\.movers-grid\s*\{\s*grid-template-columns:\s*1fr/.test(css));
    check('CSS: .movers-row ada', css.includes('.movers-row'));
    check('CSS: .movers-pct.movers-up/.movers-down ada',
      css.includes('.movers-pct.movers-up') && css.includes('.movers-pct.movers-down'));
    check('CSS: naik hijau + turun merah',
      css.includes('#4ade80') && css.includes('#f87171'));

    // --- Warga tes (belum ada penawaran apa pun di DB segar).
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domMovers@test.local', password: 'rahasia123', username: 'warga_movers' });
    check('Daftar warga_movers (API)', r.status === 200 && r.data.ok);
    const me = await (await jar(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    // Kurs wilayah domisili warga tes (acak saat daftar) — untuk mengubah
    // harga acuan USD menjadi unit lokal yang diminta PATCH pasca-46
    // (cerminan usdToLocal di server: USD × 18300 / kurs).
    const curRes = await (await jar(BASE + '/api/currencies')).json();
    const myCur = (curRes.currencies || []).find((c) => c.regionId === curRes.mine) || { rate: 1, code: 'Rp' };
    const localFor = (usd) => Math.round(usd * 18300 / (myCur.rate || 1) * 100) / 100;

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;

    // --- (2) Pasar tanpa penawaran: tidak ada panel, papan tetap tampil.
    await openMarket(dom);
    check('Tanpa penawaran: TIDAK ada .movers-panel', !panel(doc));
    check('Tanpa penawaran: papan pasar tetap tampil', !!doc.querySelector('.board'));

    // --- Seed 2 penawaran: Gandum T1 harga 900, Besi T1 harga 500
    // (acuan USD, langsung ke DB — angka besar supaya PATCH pasca-46
    // yang memakai unit lokal tetap di atas minimum 0,01 USD).
    const db = new DatabaseSync(DB_PATH);
    const comId = (name) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(name).id;
    const gandumId = comId('Gandum Mentah');
    const besiId = comId('Besi Mentah');
    const kayuId = comId('Kayu');
    const batuId = comId('Batu Bara');
    const tembagaId = comId('Tembaga Mentah');
    const now = Date.now();
    const seedOffer = (cid, price) => db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', cid, 1, 10, price, now);
    const offerG = seedOffer(gandumId, 900);
    const offerB = seedOffer(besiId, 500);
    db.close();
    check('Penawaran Gandum 900 + Besi 500 tersimpan', !!offerG?.id && !!offerB?.id, `gandum=${offerG?.id} besi=${offerB?.id}`);

    // --- (3) Render pertama: belum ada yang bergerak — TIDAK ada panel.
    await openMarket(dom);
    check('Render pertama: TIDAK ada .movers-panel (pembanding sesi baru dicatat)', !panel(doc));
    check('Render pertama: pita tetap tampil (fitur lama tidak rusak)', !!doc.querySelector('.ticker-tape'));

    // --- (4) Gandum naik 900 → 1200 (acuan USD; dikirim dalam unit lokal
    // pasca-46): panel tampil, kolom naik berisi Gandum ▲ 33,3%.
    const up1 = await api(jar, '/api/market/offers/' + offerG.id, { qty: 10, price: localFor(1200) }, 'PATCH');
    check('Ubah harga Gandum 900 → 1200 (API)', up1.status === 200 && up1.data.ok, `status=${up1.status} ${up1.data.error || ''}`);
    await openMarket(dom);
    check('Naik: .movers-panel tampil', !!panel(doc));
    check('Naik: judul "PERGERAKAN TERBESAR"', panelText(doc).includes('PERGERAKAN TERBESAR'));
    check('Naik: label jujur "vs harga pertama ... sesi ini"',
      (panel(doc).querySelector('.movers-note')?.textContent || '').includes('vs harga pertama yang kamu lihat sesi ini'));
    const gainers1 = colRows(doc, 'NAIK TERBESAR');
    check('Naik: kolom naik berisi 1 baris (Gandum)', gainers1.length === 1, `rows=${gainers1.length}`);
    check('Naik: baris Gandum "▲ 33,3%" + class movers-up + peringkat 1',
      gainers1[0]?.textContent.includes('▲ 33,3%') && gainers1[0]?.querySelector('.movers-pct')?.classList.contains('movers-up')
      && gainers1[0]?.querySelector('.movers-rank')?.textContent === '1'
      && gainers1[0]?.querySelector('.movers-name')?.textContent === 'Gandum Mentah',
      gainers1[0]?.textContent);
    check('Naik: harga Gandum 1.200 tampil di baris', gainers1[0]?.textContent.includes('1.200'));
    check('Naik: TIDAK ada kolom "TURUN TERBESAR"', colRows(doc, 'TURUN TERBESAR').length === 0);
    check('Naik: Besi tidak ada di panel', !panelText(doc).includes('Besi Mentah'));

    // --- (5) Besi turun 500 → 250: kolom turun tampil dengan Besi ▼ 50%.
    const down1 = await api(jar, '/api/market/offers/' + offerB.id, { qty: 10, price: localFor(250) }, 'PATCH');
    check('Ubah harga Besi 500 → 250 (API)', down1.status === 200 && down1.data.ok, `status=${down1.status} ${down1.data.error || ''}`);
    await openMarket(dom);
    const losers1 = colRows(doc, 'TURUN TERBESAR');
    check('Turun: kolom turun berisi 1 baris (Besi)', losers1.length === 1, `rows=${losers1.length}`);
    check('Turun: baris Besi "▼ 50%" + class movers-down + peringkat 1',
      losers1[0]?.textContent.includes('▼ 50%') && losers1[0]?.querySelector('.movers-pct')?.classList.contains('movers-down')
      && losers1[0]?.querySelector('.movers-rank')?.textContent === '1',
      losers1[0]?.textContent);
    check('Turun: Gandum tetap di kolom naik (▲ 33,3%)',
      colRows(doc, 'NAIK TERBESAR').length === 1 && colRows(doc, 'NAIK TERBESAR')[0]?.textContent.includes('▲ 33,3%'));
    check('Turun: hanya SATU .movers-panel di halaman', doc.querySelectorAll('.movers-panel').length === 1);

    // --- (6) Render ulang tanpa perubahan: panel TIDAK berubah.
    await openMarket(dom);
    check('Tanpa perubahan: Gandum tetap ▲ 33,3%',
      colRows(doc, 'NAIK TERBESAR')[0]?.textContent.includes('▲ 33,3%'));
    check('Tanpa perubahan: Besi tetap ▼ 50%',
      colRows(doc, 'TURUN TERBESAR')[0]?.textContent.includes('▼ 50%'));

    // --- (7) Batas 3 besar + urutan: 3 komoditas lagi bergerak.
    const db2 = new DatabaseSync(DB_PATH);
    const offerK = db2.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', kayuId, 1, 10, 1000, Date.now());
    const offerBa = db2.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', batuId, 1, 10, 1000, Date.now());
    const offerT = db2.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
      .get(citizenId, 'local', tembagaId, 1, 10, 1000, Date.now());
    db2.close();
    check('Penawaran Kayu + Batu Bara + Tembaga 1000 tersimpan', !!offerK?.id && !!offerBa?.id && !!offerT?.id);
    await openMarket(dom); // render pencatat pembanding (1000) untuk ketiganya
    check('Pencatat: Tembaga belum bergerak — belum ada di panel', !panelText(doc).includes('Tembaga Mentah'));
    const pK = await api(jar, '/api/market/offers/' + offerK.id, { qty: 10, price: localFor(1500) }, 'PATCH');
    const pBa = await api(jar, '/api/market/offers/' + offerBa.id, { qty: 10, price: localFor(1300) }, 'PATCH');
    const pT = await api(jar, '/api/market/offers/' + offerT.id, { qty: 10, price: localFor(1100) }, 'PATCH');
    check('Ubah harga Kayu +50% / Batu Bara +30% / Tembaga +10% (API)',
      pK.status === 200 && pBa.status === 200 && pT.status === 200, `kayu=${pK.status} batu=${pBa.status} tembaga=${pT.status}`);
    await openMarket(dom);
    const gainers2 = colRows(doc, 'NAIK TERBESAR');
    check('Top-3: kolom naik HANYA 3 baris', gainers2.length === 3, `rows=${gainers2.length}`);
    check('Top-3: urutan Kayu 50% → Gandum 33,3% → Batu Bara 30%',
      JSON.stringify(rowNames(gainers2)) === JSON.stringify(['Kayu', 'Gandum Mentah', 'Batu Bara']),
      rowNames(gainers2).join(', '));
    check('Top-3: Kayu "▲ 50%" peringkat 1',
      gainers2[0]?.textContent.includes('▲ 50%') && gainers2[0]?.querySelector('.movers-rank')?.textContent === '1');
    check('Top-3: Batu Bara "▲ 30%" peringkat 3',
      gainers2[2]?.textContent.includes('▲ 30%') && gainers2[2]?.querySelector('.movers-rank')?.textContent === '3');
    check('Top-3: Tembaga (+10%, peringkat 4) TIDAK tampil', !panelText(doc).includes('Tembaga Mentah'));
    check('Top-3: kolom turun tetap 1 baris (Besi ▼ 50%)',
      colRows(doc, 'TURUN TERBESAR').length === 1 && colRows(doc, 'TURUN TERBESAR')[0]?.textContent.includes('▼ 50%'));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[market-movers-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
