// Parlementer — tes DOM Pakaian dari Kapas Mentah (v8.0.53, Lane 2).
// Poles sink Kapas: sebelum ini Kapas Mentah hanya terserap sekali per
// perusahaan lewat upgrade Sekolah Keliling (20× Kapas) — selebihnya
// cuma bisa dijual di pasar. Kini Pabrik bisa memproduksi Pakaian dari
// 2× Kapas Mentah per unit (resep mengikuti pola Elektronik v7.0.84).
// Membuktikan (server sungguhan + halaman di jsdom):
//   (1) Pasar: 19 komoditas — 'Pakaian' ada (Komponen, 9,00 USD / 0,32 emas);
//   (2) GET /api/companies: factory_products memuat 'Pakaian' (enam produk);
//   (3) Mendirikan Pabrik produk 'Pakaian' berhasil; produk tak dikenal
//       tetap ditolak 400;
//   (4) Tick: Pabrik Pakaian (stok 20 Kapas Mentah) → 10 Pakaian,
//       stok Kapas perusahaan habis terpakai;
//   (5) DOM: halaman #/companies menampilkan pilihan produk 'Pakaian';
//   (6) Statis: panduan ekonomi-02 '19 komoditas', perusahaan-03/04/14
//       menyebut Pakaian; COMMODITY_ICONS memuat 'Pakaian'.
// Jalankan: node test/pakaian-kapas-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3571);
const DB_PATH = testDbPath('/tmp/parlementer-pakaian-kapas.db');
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

  console.log('[pakaian-kapas-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pakaian-kapas-dom-test-secret' },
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
    check('API /api/world: versi 8.0.55', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'pakaian-dom@test.local', password: 'rahasia123', username: 'warga_pakaian_dom' });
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
    const stockQty = (companyId, name) => dbRun((db) => {
      const com = db.prepare('SELECT id FROM commodities WHERE name = ?').get(name);
      if (!com) return 0;
      return db.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(companyId, com.id)?.qty || 0;
    });
    const forceTick = async () => {
      dbRun((db) => {
        const yd = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yd);
      });
      await api(jarA, '/api/me', undefined, 'GET');
      await sleep(1500);
    };

    // --- (1) Pasar: 19 komoditas, Pakaian ada dengan harga acuan benar ---
    r = await api(jarA, '/api/market?scope=local', undefined, 'GET');
    const names = (r.data.commodities || []).map((c) => c.name);
    check('Pasar: 19 komoditas terdaftar', names.length === 19, `jumlah=${names.length}`);
    const pakaian = (r.data.commodities || []).find((c) => c.name === 'Pakaian');
    check("Pasar: 'Pakaian' ada (Komponen, 9,00 USD / 0,32 emas)", !!pakaian && pakaian.category === 'Komponen' && Number(pakaian.ref_usd) === 9 && Number(pakaian.ref_gold) === 0.32, JSON.stringify(pakaian));
    check('Pasar: Kapas Mentah tetap ada (bahan baku Pakaian)', names.includes('Kapas Mentah'));

    // --- (2) Daftar perusahaan: enam produk Pabrik ---
    r = await api(jarA, '/api/companies', undefined, 'GET');
    const factoryType = (r.data.types || []).find((t) => t.type === 'factory');
    check('GET /api/companies: factory_products memuat Pakaian', (factoryType?.factory_products || []).includes('Pakaian'), JSON.stringify(factoryType?.factory_products));
    check('GET /api/companies: factory_products enam produk', (factoryType?.factory_products || []).length === 6, JSON.stringify(factoryType?.factory_products));

    // --- Setup: emas + bahan konstruksi + Kapas ---
    dbRun((db) => { db.prepare('UPDATE citizens SET gold = 10000 WHERE id = ?').run(aId); });
    for (const [nm, qty] of [['Besi Mentah', 200], ['Kayu', 200], ['Batu Bara', 200], ['Bahan Bangunan', 200], ['Elektronik', 200], ['Kapas Mentah', 200]]) seedInv(nm, qty);
    check('Setup: 200× tiap bahan konstruksi + Kapas', invQty('Elektronik') === 200 && invQty('Kapas Mentah') === 200);

    // --- (3) Dirikan Pabrik Pakaian ---
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Pakaian Tes', resource: 'Pakaian' });
    check('Dirikan Pabrik Pakaian berhasil', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pakaianFactoryId = r.data.companyId;
    check('Dirikan Pabrik Pakaian memotong 10× Elektronik (200 → 190)', invQty('Elektronik') === 190, `Elektronik=${invQty('Elektronik')}`);
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Aneh Tes', resource: 'Baju Zirah' });
    check("Dirikan Pabrik produk 'Baju Zirah' ditolak 400", r.status === 400, `status=${r.status}`);

    // --- (4) Tick: produksi Pakaian dari Kapas ---
    r = await api(jarA, `/api/companies/${pakaianFactoryId}/stock`, { commodity: 'Kapas Mentah', qty: 20 });
    check('Stok Pabrik Pakaian: 20 Kapas masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    check('Stok perusahaan tercatat 20× Kapas Mentah', stockQty(pakaianFactoryId, 'Kapas Mentah') === 20, `stok=${stockQty(pakaianFactoryId, 'Kapas Mentah')}`);
    await forceTick();
    check('Tick: Pabrik Pakaian → 10 Pakaian (20 Kapas)', invQty('Pakaian') === 10, `Pakaian=${invQty('Pakaian')}`);
    check('Tick: stok Kapas perusahaan habis (20 → 0)', stockQty(pakaianFactoryId, 'Kapas Mentah') === 0, `stok=${stockQty(pakaianFactoryId, 'Kapas Mentah')}`);

    // --- (5) DOM: halaman perusahaan ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const pageText = dom.window.document.querySelector('#page')?.textContent || '';
    check("DOM Perusahaan: pilihan produk memuat 'Pakaian'", pageText.includes('Pakaian'), pageText.slice(0, 150));
    dom.window.close(); dom = null;

    // --- (6) Statis: panduan + ikon ---
    const guideSrc = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    check("Statis: panduan '19 komoditas yang diperdagangkan'", guideSrc.includes('19 komoditas yang diperdagangkan'));
    check("Statis: panduan perusahaan-03 menyebut 'Pakaian'", guideSrc.includes("id: 'perusahaan-03'") && guideSrc.includes('ATAU Pakaian'));
    check("Statis: panduan perusahaan-04 resep 'Kapas Mentah per Pakaian'", guideSrc.includes('Kapas Mentah per Pakaian'));
    check("Statis: panduan perusahaan-14 'enam pilihan produk'", guideSrc.includes('enam pilihan produk'));
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: COMMODITY_ICONS memuat 'Pakaian'", appJs.includes("'Pakaian'"));
  } catch (e) {
    console.error('[pakaian-kapas-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[pakaian-kapas-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
