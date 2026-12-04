// Parlementer — tes DOM Pilih Tingkat Saat Pendirian Perusahaan (v6.0.31,
// koreksi pemilik 29 Nov 2026 10:55 WIB — harga lama ×n(n+1)/2 DIBATALKAN:
// +50 emas per tingkat + bahan konstruksi 10× per tingkat).
// Membuktikan (jsdom + server sungguhan + SQLite):
//   (1) /api/world melaporkan versi 7.0.3; GET /api/companies membawa
//       founding_costs per jenis (Tambang/Pabrik 100/150/200/250/300;
//       Ringan 250/300/350/400/450; Berat 500/550/600/650/700) +
//       build_materials (Besi Mentah, Kayu, Batu Bara, Bahan Bangunan, Elektronik) +
//       build_material_per_level (10) + upgrade_cost 50 +
//       upgrade_materials (10× tiap bahan) per perusahaan.
//   (2) Pendirian langsung di T3/T5/T2: level + biaya emas + bahan
//       terpotong atomik; tanpa level → default T1 (100 emas).
//   (3) Validasi: level 0/6/1,5/'abc' → 400; emas kurang → 400;
//       bahan kurang → 400 DAN emas TIDAK terpotong (atomik).
//   (4) Upgrade: satu tingkat = 50 emas FLAT + 10× bahan (bukan lagi
//       biaya pendirian × tingkat tujuan); tingkat maks (5) → 400;
//       upgrade bahan kurang → 400, emas + level tidak berubah.
//   (5) Render #/companies: form pendirian punya pemilih TINGKAT AWAL
//       (5 opsi + harga), harga + kebutuhan bahan berubah langsung saat
//       pilihan diganti; submit via UI mendirikan perusahaan di tingkat
//       yang dipilih; tombol NAIK TINGKAT menyebut 50 emas + 10× bahan.
//   (6) Bug #37 (v6.0.43 — DAMIANEL): pemain ber-emas cukup tapi tanpa
//       bahan konstruksi — klik DIRIKAN menggulung ke form (scrollIntoView),
//       form menampilkan stok bahan pemain ("punya 0") + peringatan bahan
//       belum cukup, submit gagal menampilkan pesan MENETAP di form
//       (#f-error) selain toast; perusahaan TIDAK terbuat, emas utuh.
//       Setelah bahan diisi, peringatan hilang dan submit berhasil.
// Jalankan: node test/company-founding-tier-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3491);
const DB_PATH = testDbPath('/tmp/parlementer-company-founding-tier-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.17';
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
      // Bug #37: catat panggilan scrollIntoView supaya tes bisa memastikan
      // klik DIRIKAN menggulung ke form (jsdom tidak menggulung sungguhan).
      window.HTMLElement.prototype.scrollIntoView = function () { window.__scrolledTo = this; };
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

  console.log('[company-founding-tier-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'founding-tier-test-secret', ADMIN_BOOTSTRAP_CODE: 'founding-tier-bootstrap' },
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
    check('API /api/world: versi 8.0.17', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Klien memuat pemilih tingkat + bahan ---
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('Klien: pemilih tingkat pendirian (f-level)', appJs.includes('f-level'));
    check('Klien: baris kebutuhan bahan (f-mats)', appJs.includes('f-mats'));
    check('Klien: harga dari server (founding_costs)', appJs.includes('founding_costs'));
    check('Klien: bahan konstruksi dari server (build_materials)', appJs.includes('build_materials'));
    check('Klien: tombol NAIK TINGKAT menyebut 10× bahan', appJs.includes('NAIK TINGKAT') && appJs.includes('10× bahan'));

    // --- Setup pemain ---
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'foundA@test.local', password: 'rahasia123', username: 'found_a' });
    check('Daftar pemilik found_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const aId = meA.citizen.id;
    const invQty = (name, tier = 1) => dbRun((db) => {
      const com = db.prepare('SELECT id FROM commodities WHERE name = ?').get(name);
      if (!com) return 0;
      return db.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(aId, com.id, tier)?.qty || 0;
    });
    const goldOf = async () => (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.gold;
    dbRun((db) => {
      db.prepare('UPDATE citizens SET gold = 10000 WHERE id = ?').run(aId);
      for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
        const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
        if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,200) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 200').run(aId, cid);
      }
    });

    // --- (1b) GET /api/companies: harga + bahan dari server ---
    let list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const typeOf = (t) => list.types.find((x) => x.type === t);
    check('GET: founding_costs Tambang 100/150/200/250/300', JSON.stringify(typeOf('resource')?.founding_costs) === '[100,150,200,250,300]', JSON.stringify(typeOf('resource')?.founding_costs));
    check('GET: founding_costs Pabrik 100/150/200/250/300', JSON.stringify(typeOf('factory')?.founding_costs) === '[100,150,200,250,300]', JSON.stringify(typeOf('factory')?.founding_costs));
    check('GET: founding_costs Ringan 250/300/350/400/450', JSON.stringify(typeOf('light')?.founding_costs) === '[250,300,350,400,450]', JSON.stringify(typeOf('light')?.founding_costs));
    check('GET: founding_costs Berat 500/550/600/650/700', JSON.stringify(typeOf('heavy')?.founding_costs) === '[500,550,600,650,700]', JSON.stringify(typeOf('heavy')?.founding_costs));
    check('GET: build_materials lima bahan + 10 per tingkat', JSON.stringify(list.build_materials) === '["Besi Mentah","Kayu","Batu Bara","Bahan Bangunan","Elektronik"]' && list.build_material_per_level === 10, JSON.stringify({ m: list.build_materials, p: list.build_material_per_level }));

    // --- (2) Pendirian langsung di tingkat yang dipilih ---
    let goldBefore = await goldOf();
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang T3', resource: 'Besi Mentah', level: 3 });
    check('Dirikan Tambang T3: 200 emas + 30× bahan', r.status === 200 && r.data.level === 3 && r.data.cost === 200 && r.data.materials?.every((m) => m.qty === 30), `status=${r.status} cost=${r.data.cost} mats=${JSON.stringify(r.data.materials)}`);
    check('Emas terpotong 200', (await goldOf()) === goldBefore - 200, `emas ${goldBefore} → ${await goldOf()}`);
    check('Bahan terpotong 30× tiap bahan (200 → 170)', invQty('Besi Mentah') === 170 && invQty('Kayu') === 170 && invQty('Batu Bara') === 170 && invQty('Bahan Bangunan') === 170 && invQty('Elektronik') === 170, `Besi=${invQty('Besi Mentah')} Kayu=${invQty('Kayu')} Batu=${invQty('Batu Bara')} BahanBangunan=${invQty('Bahan Bangunan')} Elektronik=${invQty('Elektronik')}`);
    const tambangT3Id = r.data.companyId;
    goldBefore = await goldOf();
    r = await api(jarA, '/api/companies', { type: 'heavy', name: 'Berat T5', level: 5 });
    check('Dirikan Industri Berat T5: 700 emas + 50× bahan', r.status === 200 && r.data.level === 5 && r.data.cost === 700 && r.data.materials?.every((m) => m.qty === 50), `status=${r.status} cost=${r.data.cost}`);
    check('Emas terpotong 700', (await goldOf()) === goldBefore - 700);
    const beratT5Id = r.data.companyId;
    r = await api(jarA, '/api/companies', { type: 'light', name: 'Dapur T2', level: 2 });
    check('Dirikan Dapur T2: 300 emas + 20× bahan', r.status === 200 && r.data.level === 2 && r.data.cost === 300, `status=${r.status} cost=${r.data.cost}`);
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Default', resource: 'Bahan Bangunan' });
    check('Dirikan tanpa level → default T1 (100 emas)', r.status === 200 && r.data.level === 1 && r.data.cost === 100, `status=${r.status} level=${r.data.level} cost=${r.data.cost}`);
    const pabrikT1Id = r.data.companyId;

    // --- (3) Validasi ---
    goldBefore = await goldOf();
    for (const bad of [0, 6, 1.5, 'abc']) {
      r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Buruk', resource: 'Besi Mentah', level: bad });
      check(`Level tidak valid (${bad}) ditolak 400`, r.status === 400, `status=${r.status}`);
    }
    check('Emas tidak berubah setelah 4x level tidak valid', (await goldOf()) === goldBefore, `emas=${await goldOf()}`);
    dbRun((db) => db.prepare('UPDATE citizens SET gold = 10 WHERE id = ?').run(aId));
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Miskin', resource: 'Besi Mentah', level: 1 });
    check('Emas kurang (10 < 100) ditolak 400', r.status === 400, `status=${r.status} err=${r.data.error || ''}`);
    check('Emas tetap 10 setelah gagal', (await goldOf()) === 10, `emas=${await goldOf()}`);
    dbRun((db) => db.prepare('UPDATE citizens SET gold = 10000 WHERE id = ?').run(aId));
    // Bahan kurang: habiskan Kayu, lalu dirikan — emas TIDAK boleh terpotong.
    dbRun((db) => {
      const cid = db.prepare("SELECT id FROM commodities WHERE name = 'Kayu'").get().id;
      db.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').run(aId, cid);
    });
    check('Setup: Kayu habis (0)', invQty('Kayu') === 0, `Kayu=${invQty('Kayu')}`);
    goldBefore = await goldOf();
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Tanpa Kayu', resource: 'Besi Mentah', level: 1 });
    check('Bahan kurang (Kayu 0) ditolak 400 + pesan bahan', r.status === 400 && /Bahan kurang/.test(r.data.error || ''), `status=${r.status} err=${r.data.error || ''}`);
    check('Emas TIDAK terpotong saat bahan kurang (atomik)', (await goldOf()) === goldBefore, `emas ${goldBefore} → ${await goldOf()}`);
    dbRun((db) => {
      const cid = db.prepare("SELECT id FROM commodities WHERE name = 'Kayu'").get().id;
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100)').run(aId, cid);
    });

    // --- (4) Upgrade: 50 emas FLAT + 10× bahan ---
    list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    const t3 = list.mine.find((c) => c.id === tambangT3Id);
    check('GET: Tambang T3 upgrade_cost 50 + upgrade_materials 10×', t3?.upgrade_cost === 50 && t3?.upgrade_materials?.length === 5 && t3.upgrade_materials.every((m) => m.qty === 10), `cost=${t3?.upgrade_cost} mats=${JSON.stringify(t3?.upgrade_materials)}`);
    goldBefore = await goldOf();
    const kayuBefore = invQty('Kayu');
    const bahanBefore = invQty('Bahan Bangunan');
    r = await api(jarA, `/api/companies/${tambangT3Id}/upgrade`, {});
    check('Upgrade Tambang T3 → T4: 50 emas + 10× bahan', r.status === 200 && r.data.level === 4 && r.data.cost === 50 && r.data.materials?.every((m) => m.qty === 10), `status=${r.status} level=${r.data.level} cost=${r.data.cost}`);
    check('Emas terpotong 50 (bukan 400 ala rumus lama)', (await goldOf()) === goldBefore - 50, `emas ${goldBefore} → ${await goldOf()}`);
    check('Kayu terpotong 10× (upgrade)', invQty('Kayu') === kayuBefore - 10, `Kayu ${kayuBefore} → ${invQty('Kayu')}`);
    check('Bahan Bangunan terpotong 10× (upgrade, v7.0.81)', invQty('Bahan Bangunan') === bahanBefore - 10, `Bahan Bangunan ${bahanBefore} → ${invQty('Bahan Bangunan')}`);
    r = await api(jarA, `/api/companies/${beratT5Id}/upgrade`, {});
    check('Upgrade di tingkat maks (5) ditolak 400', r.status === 400, `status=${r.status} err=${r.data.error || ''}`);
    // Upgrade bahan kurang: habiskan Batu Bara — emas + level tidak berubah.
    dbRun((db) => {
      const cid = db.prepare("SELECT id FROM commodities WHERE name = 'Batu Bara'").get().id;
      db.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').run(aId, cid);
    });
    goldBefore = await goldOf();
    r = await api(jarA, `/api/companies/${pabrikT1Id}/upgrade`, {});
    check('Upgrade bahan kurang (Batu Bara 0) ditolak 400 + pesan bahan', r.status === 400 && /Bahan kurang/.test(r.data.error || ''), `status=${r.status} err=${r.data.error || ''}`);
    check('Emas TIDAK terpotong saat upgrade gagal', (await goldOf()) === goldBefore, `emas=${await goldOf()}`);
    list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    check('Level Pabrik tetap 1 setelah upgrade gagal', list.mine.find((c) => c.id === pabrikT1Id)?.level === 1);
    dbRun((db) => {
      const cid = db.prepare("SELECT id FROM commodities WHERE name = 'Batu Bara'").get().id;
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100)').run(aId, cid);
    });

    // --- (5) Render #/companies: pemilih tingkat + harga/bahan live + submit UI ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const { window } = dom;
    const { document } = window;
    const pageText = document.body.textContent || '';
    check('Render #/companies: tombol NAIK TINGKAT menyebut 50 emas + 10× bahan', /NAIK TINGKAT \(50 emas \+ 10× bahan\)/.test(pageText), pageText.slice(pageText.indexOf('NAIK TINGKAT'), pageText.indexOf('NAIK TINGKAT') + 60));
    const foundBtns = [...document.querySelectorAll('[data-found]')];
    const resourceBtn = foundBtns.find((b) => b.dataset.found === 'resource');
    check('Render #/companies: tombol DIRIKAN Tambang ada', !!resourceBtn);
    if (resourceBtn) {
      resourceBtn.click();
      await sleep(600);
      const sel = document.querySelector('#f-level');
      const opts = sel ? [...sel.options].map((o) => o.value) : [];
      check('Form: pemilih TINGKAT AWAL ada, 5 opsi (1–5)', !!sel && opts.join(',') === '1,2,3,4,5', `options=${opts.join(',')}`);
      const priceEl = document.querySelector('#f-price');
      const matsEl = document.querySelector('#f-mats');
      check('Form: harga awal T1 = 100 emas', !!priceEl && /100/.test(priceEl.textContent), priceEl?.textContent);
      check('Form: bahan awal T1 = 10× tiap bahan', !!matsEl && /10× Besi Mentah/.test(matsEl.textContent) && /10× Kayu/.test(matsEl.textContent) && /10× Batu Bara/.test(matsEl.textContent) && /10× Bahan Bangunan/.test(matsEl.textContent), matsEl?.textContent);
      check('Form: opsi T3 menyebut 200 emas', !!sel && [...sel.options].some((o) => o.value === '3' && /200/.test(o.textContent)), [...(sel?.options || [])].map((o) => o.textContent).join(' | '));
      if (sel) {
        sel.value = '3';
        sel.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(300);
        check('Form: ganti ke T3 → harga jadi 200 emas', /200/.test(document.querySelector('#f-price')?.textContent || ''));
        check('Form: ganti ke T3 → bahan jadi 30× tiap bahan', /30× Besi Mentah/.test(document.querySelector('#f-mats')?.textContent || '') && /30× Kayu/.test(document.querySelector('#f-mats')?.textContent || ''));
        sel.value = '5';
        sel.dispatchEvent(new window.Event('change', { bubbles: true }));
        await sleep(300);
        check('Form: ganti ke T5 → harga jadi 300 emas', /300/.test(document.querySelector('#f-price')?.textContent || ''));
        check('Form: ganti ke T5 → bahan jadi 50× tiap bahan', /50× Besi Mentah/.test(document.querySelector('#f-mats')?.textContent || ''));
        const nameInput = document.querySelector('#f-name');
        if (nameInput) nameInput.value = 'Tambang DOM T5';
        const submit = document.querySelector('#f-submit');
        check('Form: tombol DIRIKAN BARU ada', !!submit);
        if (submit) {
          submit.click();
          await sleep(1500);
          list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
          const domCo = list.mine.find((c) => c.name === 'Tambang DOM T5');
          check('Submit UI: Tambang DOM T5 terbuat di tingkat 5', !!domCo && domCo.level === 5, JSON.stringify({ level: domCo?.level }));
        }
      }
    }

    // --- (6) Bug #37 (v6.0.43): pemain ber-emas cukup TANPA bahan ---
    // Tutup DOM pemain A, buka DOM pemain B (baru, emas 500, tanpa bahan).
    if (dom) { try { dom.window.close(); } catch {} dom = null; }
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'foundB@test.local', password: 'rahasia123', username: 'found_b' });
    check('Daftar pemain found_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meB = (await api(jarB, '/api/me', undefined, 'GET')).data;
    const bId = meB.citizen.id;
    const goldB = async () => (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.gold;
    dbRun((db) => db.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(bId));
    check('Setup: found_b emas 500, tanpa bahan konstruksi', (await goldB()) === 500);
    dom = await bootDom(BASE + '/#/companies', jarB);
    const winB = dom.window;
    const docB = winB.document;
    const btnB = [...docB.querySelectorAll('[data-found]')].find((x) => x.dataset.found === 'resource');
    check('Bug #37: tombol DIRIKAN Tambang ada (pemain B)', !!btnB);
    if (btnB) {
      btnB.click();
      await sleep(600);
      check('Bug #37: form terbuka setelah klik DIRIKAN', !!docB.querySelector('#f-submit'));
      check('Bug #37: klik DIRIKAN menggulung ke form (scrollIntoView)', winB.__scrolledTo?.id === 'found-form', `scrolledTo=${winB.__scrolledTo?.id || '(tidak ada)'}`);
      await sleep(1200); // tunggu GET /api/inventory mengisi stok di form
      const matsB = docB.querySelector('#f-mats')?.textContent || '';
      check('Bug #37: form menampilkan stok bahan (punya 0)', /10× Besi Mentah \(punya 0\)/.test(matsB) && /10× Kayu \(punya 0\)/.test(matsB) && /10× Batu Bara \(punya 0\)/.test(matsB) && /10× Bahan Bangunan \(punya 0\)/.test(matsB), matsB);
      const warnB = docB.querySelector('#f-warn')?.textContent || '';
      check('Bug #37: peringatan bahan belum cukup tampil', /Bahan belum cukup/.test(warnB) && /Besi Mentah kurang 10/.test(warnB), warnB);
      const submitB = docB.querySelector('#f-submit');
      if (submitB) {
        submitB.click();
        await sleep(1500);
        const toastB = docB.querySelector('#toast');
        check('Bug #37: toast menampilkan alasan penolakan (Bahan kurang)', !!toastB && !toastB.hidden && /Bahan kurang/.test(toastB.textContent || ''), toastB?.textContent);
        const errB = docB.querySelector('#f-error');
        check('Bug #37: pesan MENETAP di form (#f-error) setelah gagal', !!errB && !errB.hidden && /Bahan kurang/.test(errB.textContent || ''), errB?.textContent);
        const listB = (await api(jarB, '/api/companies', undefined, 'GET')).data;
        check('Bug #37: perusahaan TIDAK terbuat saat bahan kurang', (listB.mine || []).length === 0, `mine=${JSON.stringify((listB.mine || []).map((c) => c.name))}`);
        check('Bug #37: emas tetap 500 setelah gagal', (await goldB()) === 500, `emas=${await goldB()}`);
        // Isi bahan → buka form lagi → peringatan hilang → submit berhasil.
        dbRun((db) => {
          for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
            const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
            if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = 100').run(bId, cid);
          }
        });
        btnB.click();
        await sleep(1500);
        const warnB2 = docB.querySelector('#f-warn')?.textContent || '';
        check('Bug #37: setelah bahan diisi, peringatan jadi cukup', /Bahan konstruksi cukup/.test(warnB2), warnB2);
        const submitB2 = docB.querySelector('#f-submit');
        if (submitB2) {
          submitB2.click();
          await sleep(1500);
          const listB2 = (await api(jarB, '/api/companies', undefined, 'GET')).data;
          check('Bug #37: setelah bahan cukup, perusahaan terbuat', (listB2.mine || []).length === 1, `mine=${JSON.stringify((listB2.mine || []).map((c) => c.name))}`);
        }
      }
    }
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[company-founding-tier-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[company-founding-tier-dom] ERROR:', e); process.exit(1); });
