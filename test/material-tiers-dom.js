// Parlementer — tes DOM Tingkat Perusahaan & Barang Bertingkat (v6.0.24,
// perintah pemilik 29 Nov 2026 — perusahaan tingkat 1–5 menghasilkan
// barang setingkatnya).
// Membuktikan (jsdom + server sungguhan + SQLite):
//   (1) /api/world melaporkan versi 7.0.3; klien memuat tombol naik
//       tingkat, pilih tingkat stok, dan pilih produk Pabrik.
//   (2) Perusahaan baru = tingkat 1; upgrade menaikkan tingkat dengan
//       biaya 50 emas FLAT + 10× bahan konstruksi per tingkat (v6.0.31),
//       dipotong atomik dari emas + inventaris; bukan pemilik → 403;
//       sudah maks (5) → 400; produk Pabrik bisa 'Bahan Bangunan' atau
//       'Senjata' (disimpan di resource).
//   (3) Stok BERTINGKAT: (perusahaan, bahan, tingkat) unik — T1 dan T3
//       berdampingan; tanpa tingkat → T1; tingkat > 5 dijepit ke 5.
//   (4) Produksi harian (tick): Pabrik T3 + 30× Besi Mentah T3 → 5×
//       Senjata T3 (resep naik × tingkat: 6× per unit); Pabrik T2 yang
//       stoknya hanya T1 → 0 (tanpa fallback); Tambang T1 → 20× Besi
//       Mentah T1; Tambang T5 → 4× Kapas Mentah T5 (hasil mentah turun
//       ÷ tingkat: 20/10/7/5/4).
//   (5) Harga acuan bertingkat: ref_usd Senjata T3 = 3 × ref_usd T1.
//   (6) Rekrut militer: tier eksplisit memakai tingkat itu; tanpa tier
//       memakai tingkat TERENDAH yang stoknya cukup; tier tanpa stok → 400.
//   (7) Render #/companies: kartu menampilkan TINGKAT + tombol NAIK
//       TINGKAT + pilih tingkat stok (default = tingkat perusahaan);
//       form dirikan Pabrik menampilkan pilih PRODUK (Senjata).
// Jalankan: node test/material-tiers-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3487);
const DB_PATH = testDbPath('/tmp/parlementer-material-tiers-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.10';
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
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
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

function dbRun(fn) {
  const db = new DatabaseSync(DB_PATH);
  try { return fn(db); } finally { db.close(); }
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[material-tiers-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'material-tiers-test-secret', ADMIN_BOOTSTRAP_CODE: 'material-tiers-bootstrap' },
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
    check('API /api/world: versi 8.0.10', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Klien memuat UI tingkat ---
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('Klien: tombol NAIK TINGKAT (data-upgradeco)', appJs.includes('data-upgradeco'));
    check('Klien: pilih tingkat stok (stock-tier-)', appJs.includes('stock-tier-'));
    check('Klien: panduan tingkat perusahaan v6.0.24', appJs.includes('Tingkat perusahaan (v6.0.24)'));
    check('Klien: form dirikan Pabrik punya pilih PRODUK', appJs.includes('PRODUK') && appJs.includes('factory_products'));

    // --- Setup pemain ---
    const jarA = makeJar();
    const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'tiersA@test.local', password: 'rahasia123', username: 'tiers_a' });
    check('Daftar pemilik tiers_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'tiersB@test.local', password: 'rahasia123', username: 'tiers_b' });
    check('Daftar warga tiers_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const aId = meA.citizen.id;
    dbRun((db) => {
      // v7.0.48: saldo dalam unit lokal — 10.000.000 lokal cukup untuk
      // rekrut Infanteri 5 USD di kurs berapa pun (maks 5×18300÷0,2 =
      // 457.500 lokal); saldo lama 10.000 lokal (≈0,55 USD) tidak cukup.
      db.prepare('UPDATE citizens SET gold = 5000, usd = 10000000 WHERE id = ?').run(aId);
      const comId = (name) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(name)?.id;
      const give = (name, tier, qty) => {
        const cid = comId(name);
        if (cid) db.prepare(`INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?)
          ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = inventory.qty + excluded.qty`).run(aId, cid, tier, qty);
      };
      give('Besi Mentah', 1, 200);
      give('Kayu', 1, 200);
      give('Batu Bara', 1, 200);
      // v7.0.81 + v7.0.95: pendirian/upgrade juga butuh 10× Bahan Bangunan
      // dan 10× Elektronik per tingkat (5 pendirian + upgrade di suite ini).
      give('Bahan Bangunan', 1, 200);
      give('Elektronik', 1, 200);
      give('Besi Mentah', 3, 100);
      give('Besi Mentah', 5, 10);
      give('Gandum Mentah', 1, 100);
      give('Gandum Mentah', 3, 100);
      give('Minyak Mentah', 3, 100);
      give('Senjata', 1, 10);
    });

    // --- (2) Pendirian + upgrade ---
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Tiers', resource: 'Besi Mentah' });
    check('Dirikan Tambang (Besi Mentah): 200', r.status === 200 && r.data.ok, `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Senjata Tiers', resource: 'Senjata' });
    check('Dirikan Pabrik produk Senjata: 200', r.status === 200 && r.data.ok, `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Salah', resource: 'Makanan' });
    check('Dirikan Pabrik produk Makanan ditolak 400', r.status === 400, `status=${r.status}`);
    let list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const mine = list.mine.find((c) => c.name === 'Pabrik Senjata Tiers');
    const tambang = list.mine.find((c) => c.name === 'Tambang Tiers');
    check('Pabrik baru: tingkat 1 + produk Senjata', mine?.level === 1 && mine?.product === 'Senjata' && mine?.product_label === 'Senjata', JSON.stringify({ level: mine?.level, product: mine?.product }));
    check('Pabrik baru: biaya naik ke T2 = 50 emas + 10x bahan', mine?.upgrade_cost === 50 && mine?.upgrade_materials?.length === 5 && mine.upgrade_materials.every((m) => m.qty === 10), `upgrade_cost=${mine?.upgrade_cost} mats=${JSON.stringify(mine?.upgrade_materials)}`);
    check('Tambang baru: tingkat 1 + produk Besi Mentah', tambang?.level === 1 && tambang?.product === 'Besi Mentah', JSON.stringify({ level: tambang?.level, product: tambang?.product }));
    check('GET /api/companies: input_text Pabrik T1 menyebut Besi Mentah', /Besi Mentah/.test(mine?.input_text || ''), mine?.input_text);

    const goldBefore = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.gold;
    r = await api(jarA, `/api/companies/${mine.id}/upgrade`, {});
    check('Upgrade Pabrik → T2: 50 emas + bahan, level 2', r.status === 200 && r.data.level === 2 && r.data.cost === 50 && r.data.materials?.length === 5, `status=${r.status} level=${r.data.level} cost=${r.data.cost}`);
    check('Upgrade Pabrik → T2: label produk Senjata T2', r.data.product_label === 'Senjata T2', `label=${r.data.product_label}`);
    check('Upgrade Pabrik → T2: biaya lanjut 50', r.data.next_cost === 50, `next_cost=${r.data.next_cost}`);
    const goldAfter2 = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.gold;
    check('Emas terpotong 50 atomik', goldAfter2 === goldBefore - 50, `emas ${goldBefore} → ${goldAfter2}`);
    r = await api(jarA, `/api/companies/${mine.id}/upgrade`, {});
    check('Upgrade Pabrik → T3: 50 emas, level 3', r.status === 200 && r.data.level === 3, `status=${r.status} level=${r.data.level}`);
    r = await api(jarB, `/api/companies/${mine.id}/upgrade`, {});
    check('Upgrade oleh bukan pemilik ditolak 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/companies/999999/upgrade', {});
    check('Upgrade perusahaan tak ada ditolak 404', r.status === 404, `status=${r.status}`);
    dbRun((db) => db.prepare('UPDATE companies SET level = 5 WHERE id = ?').run(mine.id));
    r = await api(jarA, `/api/companies/${mine.id}/upgrade`, {});
    check('Upgrade di tingkat maks (5) ditolak 400', r.status === 400, `status=${r.status} err=${r.data.error || ''}`);
    dbRun((db) => db.prepare('UPDATE companies SET level = 3 WHERE id = ?').run(mine.id));

    // Pabrik kedua (Bahan Bangunan) untuk uji ketegasan tingkat stok.
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Bangunan Tiers', resource: 'Bahan Bangunan' });
    check('Dirikan Pabrik Bahan Bangunan: 200', r.status === 200 && r.data.ok, `status=${r.status}`);
    list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const pabrik2 = list.mine.find((c) => c.name === 'Pabrik Bangunan Tiers');
    r = await api(jarA, `/api/companies/${pabrik2.id}/upgrade`, {});
    check('Pabrik Bangunan → T2', r.status === 200 && r.data.level === 2, `level=${r.data.level}`);

    // Tambang kedua (Kapas Mentah) untuk uji hasil mentah turun ÷ tingkat.
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Kapas Tiers', resource: 'Kapas Mentah' });
    check('Dirikan Tambang Kapas (100 emas)', r.status === 200 && r.data.ok, `status=${r.status}`);
    list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const tambangKapas = list.mine.find((c) => c.name === 'Tambang Kapas Tiers');
    for (let lv = 2; lv <= 5; lv++) {
      r = await api(jarA, `/api/companies/${tambangKapas.id}/upgrade`, {});
      check(`Tambang Kapas → T${lv} (biaya 50 emas + 10x bahan)`, r.status === 200 && r.data.level === lv && r.data.cost === 50, `status=${r.status} level=${r.data.level} cost=${r.data.cost}`);
    }
    // Resep naik × tingkat: Pabrik T3 butuh 6× Besi Mentah T3 per unit.
    list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const mineT3 = list.mine.find((c) => c.id === mine.id);
    check('GET /api/companies: input_text Pabrik T3 = 6× Besi Mentah T3 + catatan substitusi v7.0.16', mineT3?.input_text === 'Butuh: 6× Besi Mentah T3 per unit. Bahan 1 tingkat di atas bisa menggantikan (1× Besi Mentah T4 = 2× Besi Mentah T3).', mineT3?.input_text);

    // --- (3) Stok bertingkat ---
    r = await api(jarA, `/api/companies/${mine.id}/stock`, { commodity: 'Besi Mentah', tier: 3, qty: 30 });
    check('Isi stok Pabrik Senjata: 30× Besi Mentah T3', r.status === 200 && r.data.stock?.some((s) => s.commodity === 'Besi Mentah' && s.tier === 3 && s.qty === 30), `status=${r.status} stock=${JSON.stringify(r.data.stock)}`);
    r = await api(jarA, `/api/companies/${mine.id}/stock`, { commodity: 'Besi Mentah', tier: 1, qty: 10 });
    check('Isi stok T1 berdampingan dengan T3 (UNIQUE per tingkat)', r.status === 200 && r.data.stock?.length >= 2, `stock=${JSON.stringify(r.data.stock)}`);
    r = await api(jarA, `/api/companies/${mine.id}/stock`, { commodity: 'Besi Mentah', qty: 5 });
    check('Isi stok tanpa tingkat → masuk T1', r.status === 200 && r.data.stock?.find((s) => s.tier === 1)?.qty === 15, `stock=${JSON.stringify(r.data.stock)}`);
    r = await api(jarA, `/api/companies/${mine.id}/stock`, { commodity: 'Besi Mentah', tier: 99, qty: 1 });
    check('Isi stok tingkat 99 dijepit ke T5', r.status === 200 && r.data.stock?.some((s) => s.tier === 5 && s.qty === 1), `stock=${JSON.stringify(r.data.stock)}`);
    r = await api(jarA, `/api/companies/${pabrik2.id}/stock`, { commodity: 'Besi Mentah', tier: 1, qty: 10 });
    check('Isi stok Pabrik Bangunan T2: 10× Besi Mentah T1 (sengaja salah tingkat)', r.status === 200, `status=${r.status}`);
    r = await api(jarB, `/api/companies/${mine.id}/stock`, { commodity: 'Besi Mentah', tier: 3, qty: 1 });
    check('Isi stok oleh bukan pemilik ditolak 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, `/api/companies/${tambang.id}/stock`, { commodity: 'Besi Mentah', qty: 1 });
    check('Isi stok Tambang (tanpa bahan) ditolak 400', r.status === 400, `status=${r.status}`);

    // --- (4) Produksi harian via tick ---
    const dayBefore = (await api(jarA, '/api/world', undefined, 'GET')).data.day;
    const invBefore = (await api(jarA, '/api/inventory', undefined, 'GET')).data.items;
    const qtyOf = (items, name, tier) => items.find((i) => i.name === name && Number(i.tier) === tier)?.qty || 0;
    const besiT1Before = qtyOf(invBefore, 'Besi Mentah', 1);
    // Bahan konstruksi terpotong atomik: 4 pendirian + 7 upgrade = 11x 10 = 110.
    check('Bahan konstruksi terpotong: Kayu T1 200 → 90', qtyOf(invBefore, 'Kayu', 1) === 90, `Kayu T1=${qtyOf(invBefore, 'Kayu', 1)}`);
    check('Bahan konstruksi terpotong: Batu Bara T1 200 → 90', qtyOf(invBefore, 'Batu Bara', 1) === 90, `Batu Bara T1=${qtyOf(invBefore, 'Batu Bara', 1)}`);
    dbRun((db) => {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
    });
    let day = dayBefore;
    for (let i = 0; i < 35 && day === dayBefore; i++) {
      await sleep(2000);
      day = (await api(jarA, '/api/world', undefined, 'GET')).data.day;
    }
    check('Tick berjalan: hari dunia maju 1', day === dayBefore + 1, `day ${dayBefore} → ${day}`);
    const invAfter = (await api(jarA, '/api/inventory', undefined, 'GET')).data.items;
    check('Produksi: Pabrik T3 + 30× Besi T3 → 5× Senjata T3 (6× per unit)', qtyOf(invAfter, 'Senjata', 3) === 5, `Senjata T3=${qtyOf(invAfter, 'Senjata', 3)}`);
    check('Produksi: Pabrik T2 stok hanya T1 → 0× Bahan Bangunan T2 (tanpa fallback)', qtyOf(invAfter, 'Bahan Bangunan', 2) === 0, `Bahan Bangunan T2=${qtyOf(invAfter, 'Bahan Bangunan', 2)}`);
    check('Produksi: Tambang T1 → +20× Besi Mentah T1', qtyOf(invAfter, 'Besi Mentah', 1) === besiT1Before + 20, `Besi T1 ${besiT1Before} → ${qtyOf(invAfter, 'Besi Mentah', 1)}`);
    check('Produksi: Tambang Kapas T5 → 4× Kapas Mentah T5 (20÷5)', qtyOf(invAfter, 'Kapas Mentah', 5) === 4, `Kapas T5=${qtyOf(invAfter, 'Kapas Mentah', 5)}`);
    // Stok T3 habis dipakai produksi (20 → 0).
    list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const mineAfter = list.mine.find((c) => c.id === mine.id);
    check('Stok T3 habis setelah produksi', !mineAfter.stock.some((s) => s.commodity === 'Besi Mentah' && s.tier === 3), JSON.stringify(mineAfter.stock));

    // --- (5) Harga acuan bertingkat ---
    const senjataT1 = invAfter.find((i) => i.name === 'Senjata' && Number(i.tier) === 1);
    const senjataT3 = invAfter.find((i) => i.name === 'Senjata' && Number(i.tier) === 3);
    check('ref_usd Senjata T3 = 3 × ref_usd T1', senjataT1 && senjataT3 && Math.abs(senjataT3.ref_usd - senjataT1.ref_usd * 3) < 0.001, `T1=${senjataT1?.ref_usd} T3=${senjataT3?.ref_usd}`);

    // --- (6) Rekrut militer bertingkat ---
    const senjataT1Before = qtyOf((await api(jarA, '/api/inventory', undefined, 'GET')).data.items, 'Senjata', 1);
    r = await api(jarA, '/api/military/recruit', { type: 'infantry', qty: 1, tier: 3 });
    check('Rekrut Infanteri tier 3: 200', r.status === 200 && r.data.tier === 3, `status=${r.status} tier=${r.data.tier}`);
    let invM = (await api(jarA, '/api/inventory', undefined, 'GET')).data.items;
    check('Senjata T3 berkurang 1 setelah rekrut T3', qtyOf(invM, 'Senjata', 3) === 4, `Senjata T3=${qtyOf(invM, 'Senjata', 3)}`);
    r = await api(jarA, '/api/military/recruit', { type: 'infantry', qty: 1 });
    check('Rekrut Infanteri tanpa tier: 200 (pakai terendah = T1)', r.status === 200 && r.data.tier === 1, `status=${r.status} tier=${r.data.tier}`);
    invM = (await api(jarA, '/api/inventory', undefined, 'GET')).data.items;
    check('Senjata T1 berkurang 1 setelah rekrut tanpa tier', qtyOf(invM, 'Senjata', 1) === senjataT1Before - 1, `Senjata T1 ${senjataT1Before} → ${qtyOf(invM, 'Senjata', 1)}`);
    r = await api(jarA, '/api/military/recruit', { type: 'infantry', qty: 1, tier: 5 });
    check('Rekrut Infanteri tier 5 tanpa stok ditolak 400', r.status === 400, `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarA, '/api/military/recruit', { type: 'infantry', qty: 1, tier: 9 });
    check('Rekrut Infanteri tier 9 ditolak 400', r.status === 400, `status=${r.status}`);

    // --- (7) Render #/companies ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const { window } = dom;
    const { document } = window;
    const pageText = document.body.textContent || '';
    check('Render #/companies: kartu menampilkan TINGKAT 3', /TINGKAT 3/.test(pageText), pageText.slice(0, 200));
    check('Render #/companies: tombol NAIK TINGKAT ada', !!document.querySelector('[data-upgradeco]'));
    const tierSel = document.querySelector('#stock-tier-' + mine.id);
    check('Render #/companies: pilih tingkat stok ada, default = tingkat perusahaan', !!tierSel && tierSel.value === '3', `value=${tierSel?.value}`);
    check('Render #/companies: daftar SEMUA PERUSAHAAN menampilkan T3', /T3/.test(pageText));
    // Form dirikan Pabrik: klik DIRIKAN pada kartu Pabrik, pilih produk muncul.
    const foundBtns = [...document.querySelectorAll('[data-found]')];
    const factoryBtn = foundBtns.find((b) => b.dataset.found === 'factory');
    check('Render #/companies: tombol DIRIKAN Pabrik ada', !!factoryBtn);
    if (factoryBtn) {
      factoryBtn.click();
      await sleep(600);
      const prodSel = document.querySelector('#f-resource');
      const opts = prodSel ? [...prodSel.options].map((o) => o.value) : [];
      check('Form dirikan Pabrik: pilih PRODUK berisi Senjata', opts.includes('Senjata'), `options=${opts.join(',')}`);
    }
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[material-tiers-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[material-tiers-dom] ERROR:', e); process.exit(1); });
