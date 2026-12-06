// Parlementer — tes DOM rombak Inventaris v7.0.59 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Header INVENTARIS + lencana emas + tombol TOKO (#/shop);
//   (2) Tab SEMUA/PERBEKALAN/SENJATA/BAHAN MENTAH dengan jumlah unit nyata;
//   (3) Grid 2×2: Unit Dimiliki, Rak Terpenuh, Nilai Pasar (emas, harga
//       terbaik global bila ada, bila tidak harga acuan emas per tingkat),
//       Minuman Energi;
//   (4) Kartu item: ikon, lencana tier, jumlah, bilah "N / M unit",
//       status penawaran ("tidak ada penawaran" vs "harga terbaik X emas");
//   (5) Klik kartu → panel detail ("Kamu memegang N dari M unit");
//   (6) Aksi lama tetap jalan: MAKAN roti, BELI kaleng dari admin,
//       MINUM SAMPAI PENUH.
// Fixture: pemain baru mendapat STARTER KIT (Makanan T1 ×3, Senjata T1 ×3,
//   Tiket T1 ×3 — dari registrasi) + yang di-seed tes ini: Makanan T2 ×40,
//   Minuman Energi T1 ×5, Senjata T2 ×1, Batu Bara T1 ×90 → total 145 unit,
//   7 jenis. Penawaran global: Senjata 0,5 emas (harga terbaik per komoditas).
//   Semua angka harapan DIHITUNG dari /api/inventory + /api/market di tes
//   (bukan hardcode), supaya starter kit tidak merusak tes.
//   Nilai Pasar = Σ qty × (best global bila ada, bila tidak ref_gold per
//   tingkat): 3×0,56 + 40×1,12 + 5×0,10 + 3×0,5 + 1×0,5 + 90×0,07 + 3×1,32
//   = 59,24 → tampil 59. Rak Terpenuh = 7/19 jenis ≈ 37%.
// Jalankan: node test/inventory-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3544);
const DB_PATH = testDbPath('/tmp/parlementer-inventory-dom.db');
const EXPECTED_VERSION = '8.0.69';const BASE = `http://127.0.0.1:${PORT}`;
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.confirm = () => true;
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
      };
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[inventory-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'inventory-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'inventory-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(); const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'inv-dom@test.local', password: 'rahasia123', username: 'inv_dom' });
    check('Daftar inv_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'penjual-dom@test.local', password: 'rahasia123', username: 'penjual_dom' });
    check('Daftar penjual_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const aId = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const bId = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;

    // --- Fixture: isi inventaris A + satu penawaran global Senjata ---
    const db = new DatabaseSync(DB_PATH);
    const comId = (name) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(name).id;
    const makanan = comId('Makanan'); const drink = comId('Minuman Energi');
    const senjata = comId('Senjata'); const bara = comId('Batu Bara');
    const totalTypes = db.prepare('SELECT COUNT(*) AS n FROM commodities').get().n;
    const ins = db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?)');
    ins.run(aId, makanan, 2, 40);
    ins.run(aId, drink, 1, 5);
    ins.run(aId, senjata, 2, 1);
    ins.run(aId, bara, 1, 90);
    // v8.0.69: penawaran HARUS cair (>= MIN_OFFER_QTY 10 unit) agar
    // dihitung sebagai harga terbaik — seed lama qty 1 adalah "sisa debu"
    // yang kini diabaikan best pasar (lihat market-best-dust-dom.js).
    db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(bId, 'global', senjata, 1, 10, 0.5, Date.now());
    db.prepare('UPDATE citizens SET energy = 50 WHERE id = ?').run(aId);
    db.close();
    // Harapan dihitung dari data nyata (starter kit ikut terhitung).
    const invApi = (await api(jarA, '/api/inventory', undefined, 'GET')).data;
    const marketApi = (await api(jarA, '/api/market?scope=global', undefined, 'GET')).data;
    const bestByCom = new Map(marketApi.commodities.map((c) => [c.id, c.best]));
    const unitPrice = (it) => { const b = bestByCom.get(it.commodity_id); return b !== null && b !== undefined ? Number(b) : Number(it.ref_gold || 0); };
    const expTotal = invApi.totalQty;
    const expJenis = invApi.items.length;
    const expRack = Math.round((expJenis / totalTypes) * 100);
    const expValue = Math.round(invApi.items.reduce((sum, it) => sum + it.qty * unitPrice(it), 0));
    const catSum = (cat) => invApi.items.filter((x) => x.category === cat).reduce((sum, x) => sum + x.qty, 0);
    const expPerbekalan = catSum('Perbekalan'); const expSenjata = catSum('Senjata'); const expBahan = catSum('Bahan Mentah');
    const expDrink = invApi.items.filter((x) => x.name === 'Minuman Energi').reduce((sum, x) => sum + x.qty, 0);

    dom = await bootDom(BASE + '/#/inventory', jarA);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    const cardKeys = () => [...document.querySelectorAll('[data-inv]')].map((el) => el.dataset.inv);
    const invOf = async () => (await api(jarA, '/api/inventory', undefined, 'GET')).data;
    const invItems = await invOf();
    const keyFor = (name, tier) => { const it = invItems.items.find((x) => x.name === name && (tier === undefined || x.tier === tier)); return it.commodity_id + ':' + it.tier; };

    // --- (1) Header + lencana emas + tombol toko ---
    check('Header INVENTARIS tampil', txt().includes('INVENTARIS'));
    check('Lencana emas tampil (50 emas awal)', !!document.querySelector('.inv-gold') && txt().includes('50 emas'));
    check('Tombol TOKO tampil (#/shop)', !!document.querySelector('[data-goto="#/shop"]'));

    // --- (2) Tab dengan jumlah nyata ---
    const tabTxt = (key) => document.querySelector(`[data-inv-tab="${key}"]`)?.textContent || '';
    check(`Tab SEMUA ${expTotal}`, tabTxt('semua').includes(String(expTotal)), tabTxt('semua'));
    check(`Tab PERBEKALAN ${expPerbekalan}`, tabTxt('Perbekalan').includes(String(expPerbekalan)), tabTxt('Perbekalan'));
    check(`Tab SENJATA ${expSenjata}`, tabTxt('Senjata').includes(String(expSenjata)), tabTxt('Senjata'));
    check(`Tab BAHAN MENTAH ${expBahan}`, tabTxt('Bahan Mentah').includes(String(expBahan)), tabTxt('Bahan Mentah'));

    // --- (3) Grid statistik 2×2 ---
    const stats = [...document.querySelectorAll('.stat-cell')].map((el) => el.textContent);
    check(`Stat UNIT DIMILIKI ${expTotal} + ${expJenis} jenis barang`, stats.some((s) => s.includes(String(expTotal)) && s.includes(expJenis + ' jenis barang')), stats.join(' | '));
    check(`Stat RAK TERPENUH ${expRack}% (${expJenis} dari ${totalTypes} jenis)`, stats.some((s) => s.includes(expRack + '%') && s.includes(`${expJenis} dari ${totalTypes} jenis`)), stats.join(' | '));
    check(`Stat NILAI PASAR ${expValue} emas (harga terbaik hari ini)`, stats.some((s) => s.includes(String(expValue)) && s.includes('dengan harga terbaik hari ini')), stats.join(' | '));
    check(`Stat MINUMAN ENERGI ${expDrink} + +1 energi per botol`, stats.some((s) => s.includes(String(expDrink)) && s.includes('+1 energi per botol')), stats.join(' | '));

    // --- (4) Kartu item ---
    check(`${expJenis} kartu tampil di tab SEMUA`, cardKeys().length === expJenis, cardKeys().join(','));
    const cardTxt = (key) => document.querySelector(`[data-inv="${key}"]`)?.textContent || '';
    check(`Kartu Senjata T2: lencana T2 + jumlah 1 + bilah 1 / ${expTotal} unit`, cardTxt(keyFor('Senjata', 2)).includes('T2') && cardTxt(keyFor('Senjata', 2)).includes(`1 / ${expTotal} unit`));
    check('Kartu Senjata: harga terbaik 0,5 emas', cardTxt(keyFor('Senjata', 2)).includes('harga terbaik') && cardTxt(keyFor('Senjata', 2)).includes('0,5 emas'), cardTxt(keyFor('Senjata', 2)));
    check('Kartu Makanan: tidak ada penawaran', cardTxt(keyFor('Makanan', 2)).includes('tidak ada penawaran'));
    check('Bilah kartu memakai .bar.gold', !!document.querySelector('.inv-card .bar.gold > i'));

    // --- (5) Panel detail ---
    document.querySelector(`[data-inv="${keyFor('Senjata', 2)}"]`).click();
    await sleep(600);
    check(`Klik kartu Senjata T2: panel detail muncul`, !!document.querySelector('#inv-detail') && txt().includes(`Kamu memegang 1 dari ${expTotal} unit di inventaris`));
    check('Panel detail Senjata: header + lencana T2', document.querySelector('#inv-detail')?.textContent.includes('SENJATA') && !!document.querySelector('#inv-detail .inv-tier'));

    // --- Tab memfilter kartu ---
    document.querySelector('[data-inv-tab="Senjata"]').click();
    await sleep(600);
    check('Tab SENJATA: hanya 2 kartu Senjata tampil (T1+T2)', cardKeys().length === 2 && cardKeys().includes(keyFor('Senjata', 1)) && cardKeys().includes(keyFor('Senjata', 2)), cardKeys().join(','));
    document.querySelector('[data-inv-tab="semua"]').click();
    await sleep(600);
    check(`Tab SEMUA: ${expJenis} kartu tampil lagi`, cardKeys().length === expJenis);

    // --- (6a) MAKAN roti T2: energi 50 → 70 ---
    document.querySelector(`[data-inv="${keyFor('Makanan', 2)}"]`).click();
    await sleep(600);
    check('Detail Makanan: tombol MAKAN tampil', !!document.querySelector('[data-eat="2"]'));
    check('Detail Makanan: sisa roti hari ini tampil', txt().includes('Sisa roti hari ini'));
    document.querySelector('[data-eat="2"]').click();
    await sleep(900);
    let me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Setelah MAKAN: energi 50 → 70', me.energy === 70, `energy=${me.energy}`);
    let invAfterEat = await invOf();
    check('Setelah MAKAN: Makanan T2 tinggal 39', invAfterEat.items.find((x) => x.name === 'Makanan' && x.tier === 2)?.qty === 39);

    // --- (6b) BELI 2 kaleng dari admin: emas 50 → 49,8; kaleng 5 → 7 ---
    document.querySelector(`[data-inv="${keyFor('Minuman Energi')}"]`).click();
    await sleep(600);
    check('Detail Minuman Energi: tombol BELI DARI ADMIN + MINUM tampil', !!document.querySelector('#btn-drink-buy') && !!document.querySelector('#btn-drink'));
    document.querySelector('#drink-buy-qty').value = '2';
    document.querySelector('#btn-drink-buy').click();
    await sleep(900);
    me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Setelah BELI: emas 50 → 49,8', Math.abs(me.gold - 49.8) < 0.001, `gold=${me.gold}`);
    let invAfterBuy = await invOf();
    check('Setelah BELI: Minuman Energi 5 → 7', invAfterBuy.items.find((x) => x.name === 'Minuman Energi')?.qty === 7);

    // --- (6c) MINUM SAMPAI PENUH: energi 70 → 77, kaleng 7 → 0 ---
    document.querySelector(`[data-inv="${keyFor('Minuman Energi')}"]`).click();
    await sleep(600);
    document.querySelector('#btn-drink').click();
    await sleep(900);
    me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Setelah MINUM: energi 70 → 77', me.energy === 77, `energy=${me.energy}`);
    const invAfterDrink = await invOf();
    check('Setelah MINUM: Minuman Energi habis dari inventaris', !invAfterDrink.items.some((x) => x.name === 'Minuman Energi'));

    // --- Tombol toko berpindah ke #/shop ---
    document.querySelector('[data-goto="#/shop"]').click();
    await sleep(900);
    check('Klik TOKO: hash #/shop', window.location.hash === '#/shop', window.location.hash);

    // --- Layout lama sudah tidak ada ---
    dom = dom; // halaman sudah di #/shop; muat ulang inventaris untuk cek akhir
    const dom2 = await bootDom(BASE + '/#/inventory', jarA);
    const txt2 = () => dom2.window.document.querySelector('#page')?.textContent || '';
    check('Layout lama (panel SEMUA BARANG + tabel) sudah tidak ada', !txt2().includes('SEMUA BARANG'));
    dom2.window.close();
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[inventory-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[inventory-dom] ERROR:', e); process.exit(1); });
