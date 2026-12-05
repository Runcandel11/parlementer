// Parlementer — tes DOM komoditas mati (v7.0.83).
// Keputusan pemilik 3 Des 2026 20:26 WIB (dari audit kegunaan): Kapal
// jadi Armada Laut, Elektronik produk Pabrik dari Tembaga, Bahan Bakar
// dihapus.
// Membuktikan (server sungguhan + halaman di jsdom):
//   (1) Pasar: 19 komoditas (dulu 18 — v8.0.53: + Pakaian) — 'Bahan Bakar' tidak ada, Kapal
//       + Elektronik tetap ada;
//   (2) GET /api/companies: factory_products memuat Kapal + Elektronik,
//       build_materials memuat Elektronik (lima bahan);
//   (3) Mendirikan Pabrik produk Kapal / Elektronik berhasil; produk
//       'Bahan Bakar' ditolak 400;
//   (4) Pendirian memotong Elektronik 10× (sink Elektronik);
//   (5) Tick: Pabrik Kapal (stok 20 Kayu + 10 Besi) → 10 Kapal;
//       Pabrik Elektronik (stok 20 Tembaga) → 10 Elektronik;
//   (6) Rekrut Armada Laut: tanpa Kapal ditolak 400; dengan Kapal
//       berhasil — power 8, upkeep 3, USD 15; GET /api/military
//       memuat defs.navy;
//   (7) DOM: halaman #/military menampilkan 'Armada Laut'; halaman
//       #/companies menampilkan pilihan produk Kapal + Elektronik;
//   (8) Statis: panduan ekonomi-02 '19 komoditas', entri perang-21
//       'Armada Laut', dan tidak ada lagi referensi 'Bahan Bakar'
//       sebagai komoditas di guide-data.js / COMMODITY_ICONS.
// Jalankan: node test/komoditas-mati-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3567);
const DB_PATH = testDbPath('/tmp/parlementer-komoditas-mati.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.56';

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

function dbRun(fn) {
  const db = new DatabaseSync(DB_PATH);
  try { return fn(db); } finally { db.close(); }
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

  console.log('[komoditas-mati-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'komoditas-mati-dom-test-secret' },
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
    check('API /api/world: versi 8.0.56', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'kapal-dom@test.local', password: 'rahasia123', username: 'warga_kapal_dom' });
    check('Daftar pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const aId = meA.citizen.id;
    const invQty = (name, tier = 1) => dbRun((db) => {
      const com = db.prepare('SELECT id FROM commodities WHERE name = ?').get(name);
      if (!com) return 0;
      return db.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(aId, com.id, tier)?.qty || 0;
    });
    const seedInv = (name, qty) => dbRun((db) => {
      const com = db.prepare('SELECT id FROM commodities WHERE name = ?').get(name);
      if (!com) throw new Error('commodity tidak ada: ' + name);
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?').run(aId, com.id, qty, qty);
    });
    const forceTick = async () => {
      dbRun((db) => {
        const yd = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yd);
      });
      await api(jarA, '/api/me', undefined, 'GET');
      await sleep(1500);
    };

    // --- (1) Pasar: 19 komoditas, tanpa Bahan Bakar ---
    r = await api(jarA, '/api/market?scope=local', undefined, 'GET');
    const names = (r.data.commodities || []).map((c) => c.name);
    check('Pasar: 19 komoditas terdaftar', names.length === 19, `jumlah=${names.length}`);
    check('Pasar: Bahan Bakar TIDAK ada', !names.includes('Bahan Bakar'), names.join(','));
    check('Pasar: Kapal + Elektronik ada', names.includes('Kapal') && names.includes('Elektronik'));

    // --- (2) Daftar perusahaan: produk + bahan konstruksi ---
    r = await api(jarA, '/api/companies', undefined, 'GET');
    const factoryType = (r.data.types || []).find((t) => t.type === 'factory');
    check('GET /api/companies: factory_products memuat Kapal + Elektronik', (factoryType?.factory_products || []).includes('Kapal') && (factoryType?.factory_products || []).includes('Elektronik'), JSON.stringify(factoryType?.factory_products));
    check('GET /api/companies: build_materials lima bahan (ada Elektronik)', JSON.stringify(r.data.build_materials) === '["Besi Mentah","Kayu","Batu Bara","Bahan Bangunan","Elektronik"]', JSON.stringify(r.data.build_materials));

    // --- Setup: emas + bahan ---
    dbRun((db) => { db.prepare('UPDATE citizens SET gold = 10000 WHERE id = ?').run(aId); });
    for (const [nm, qty] of [['Besi Mentah', 200], ['Kayu', 200], ['Batu Bara', 200], ['Bahan Bangunan', 200], ['Elektronik', 200], ['Tembaga Mentah', 200]]) seedInv(nm, qty);
    check('Setup: 200× tiap bahan konstruksi + Tembaga', invQty('Elektronik') === 200 && invQty('Tembaga Mentah') === 200);

    // --- (3) Dirikan Pabrik Kapal + Elektronik ---
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Galangan Tes', resource: 'Kapal' });
    check('Dirikan Pabrik Kapal berhasil', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const kapalFactoryId = r.data.companyId;
    check('Dirikan Pabrik Kapal memotong 10× Elektronik (200 → 190)', invQty('Elektronik') === 190, `Elektronik=${invQty('Elektronik')}`);
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Elektronik Tes', resource: 'Elektronik' });
    check('Dirikan Pabrik Elektronik berhasil', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const elektronikFactoryId = r.data.companyId;
    check('Dirikan Pabrik Elektronik memotong 10× Elektronik lagi (190 → 180)', invQty('Elektronik') === 180, `Elektronik=${invQty('Elektronik')}`);
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Bakar Tes', resource: 'Bahan Bakar' });
    check("Dirikan Pabrik produk 'Bahan Bakar' ditolak 400", r.status === 400, `status=${r.status}`);

    // --- (5) Tick: produksi Kapal + Elektronik ---
    r = await api(jarA, `/api/companies/${kapalFactoryId}/stock`, { commodity: 'Kayu', qty: 20 });
    check('Stok Pabrik Kapal: 20 Kayu masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, `/api/companies/${kapalFactoryId}/stock`, { commodity: 'Besi Mentah', qty: 10 });
    check('Stok Pabrik Kapal: 10 Besi masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    await forceTick();
    check('Tick: Pabrik Kapal → 10 Kapal (20 Kayu + 10 Besi)', invQty('Kapal') === 10, `Kapal=${invQty('Kapal')}`);
    r = await api(jarA, `/api/companies/${elektronikFactoryId}/stock`, { commodity: 'Tembaga Mentah', qty: 20 });
    check('Stok Pabrik Elektronik: 20 Tembaga masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    await forceTick();
    check('Tick: Pabrik Elektronik → 10 Elektronik (20 Tembaga)', invQty('Elektronik') === 190, `Elektronik=${invQty('Elektronik')}`);

    // --- (6) Rekrut Armada Laut ---
    r = await api(jarA, '/api/military', undefined, 'GET');
    check('GET /api/military: defs.navy ada (power 8, upkeep 3, 1× Kapal + 15 USD)', r.data.defs?.navy?.power === 8 && r.data.defs?.navy?.upkeep === 3 && r.data.defs?.navy?.commodity === 'Kapal' && r.data.defs?.navy?.commodityQty === 1 && r.data.defs?.navy?.usd === 15, JSON.stringify(r.data.defs?.navy));
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'kapal-dom-b@test.local', password: 'rahasia123', username: 'warga_kapal_b' });
    check('Daftar pemain B berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/military/recruit', { type: 'navy', qty: 1 });
    check('Rekrut Armada Laut tanpa Kapal ditolak 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, '/api/military/recruit', { type: 'navy', qty: 1 });
    check('Rekrut Armada Laut dengan Kapal: 200, power 8', r.status === 200 && r.data.ok && r.data.power === 8, `status=${r.status} power=${r.data.power}`);
    check('Rekrut Armada Laut memotong 1 Kapal (10 → 9)', invQty('Kapal') === 9, `Kapal=${invQty('Kapal')}`);

    // --- (7) DOM: halaman militer + perusahaan ---
    dom = await bootDom(BASE + '/#/military', jarA);
    let pageText = dom.window.document.querySelector('#page')?.textContent || '';
    check("DOM Militer: 'Armada Laut' tampil", pageText.includes('Armada Laut'), pageText.slice(0, 150));
    check("DOM Militer: 'Kapal perang' tampil", pageText.includes('Kapal perang'));
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/companies', jarA);
    pageText = dom.window.document.querySelector('#page')?.textContent || '';
    check("DOM Perusahaan: pilihan produk memuat 'Kapal'", pageText.includes('Kapal'));
    check("DOM Perusahaan: pilihan produk memuat 'Elektronik'", pageText.includes('Elektronik'));

    // --- (8) Statis: panduan + tidak ada referensi Bahan Bakar ---
    const guideSrc = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    check("Statis: panduan '19 komoditas yang diperdagangkan'", guideSrc.includes('19 komoditas yang diperdagangkan'));
    check("Statis: panduan entri perang-21 'Armada Laut'", guideSrc.includes("id: 'perang-21'") && guideSrc.includes('Armada Laut: 1× Kapal + 15 USD'));
    check("Statis: guide tidak lagi menyebut 'Bahan Bakar' sebagai komoditas", !guideSrc.includes('Bahan Bakar'));
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: COMMODITY_ICONS tidak lagi memuat 'Bahan Bakar'", !appJs.includes("'Bahan Bakar'"));
  } catch (e) {
    console.error('[komoditas-mati-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[komoditas-mati-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
