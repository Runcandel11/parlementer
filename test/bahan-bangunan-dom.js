// Parlementer — tes DOM Kegunaan Bahan Bangunan (v7.0.81, perintah
// pemilik 3 Des 2026 17:59 WIB — "tambah kegunaan Bahan Bangunan").
// Membuktikan (jsdom + server sungguhan + SQLite):
//   (1) GET /api/companies: build_materials lima bahan (Besi Mentah, Kayu,
//       Batu Bara, Bahan Bangunan, Elektronik) + build_material_per_level 10;
//       pendirian T1 memotong tepat 10× Bahan Bangunan.
//   (2) GET /api/convoy: Bengkel Lapangan (workshop) ada dengan biaya
//       10× Bahan Bangunan + 20× Kayu; bangun via UI #/convoy memotong
//       tepat bahan itu; bangun kedua ditolak 400.
//   (3) Render #/companies: form pendirian menampilkan "10× Bahan
//       Bangunan"; panduan tetap 259 entri (travel-08 kini "5 bangunan
//       konvoi", perusahaan-11 menyebut konstruksi + Bengkel).
// Jalankan: node test/bahan-bangunan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3563);
const DB_PATH = testDbPath('/tmp/parlementer-bahan-bangunan-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.59';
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

  console.log('[bahan-bangunan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bahan-bangunan-test-secret', ADMIN_BOOTSTRAP_CODE: 'bahan-bangunan-bootstrap' },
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
    check('API /api/world: versi 8.0.59', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Setup pemain ---
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'bahanA@test.local', password: 'rahasia123', username: 'bahan_a' });
    check('Daftar pemilik bahan_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const aId = meA.citizen.id;
    const invQty = (name, tier = 1) => dbRun((db) => {
      const com = db.prepare('SELECT id FROM commodities WHERE name = ?').get(name);
      if (!com) return 0;
      return db.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(aId, com.id, tier)?.qty || 0;
    });
    dbRun((db) => {
      db.prepare('UPDATE citizens SET gold = 10000 WHERE id = ?').run(aId);
      for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
        const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
        if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,200) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 200').run(aId, cid);
      }
    });

    // --- (1) Perusahaan: lima bahan bahan konstruksi ---
    const list = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    check('GET: build_materials lima bahan + 10 per tingkat', JSON.stringify(list.build_materials) === '["Besi Mentah","Kayu","Batu Bara","Bahan Bangunan","Elektronik"]' && list.build_material_per_level === 10, JSON.stringify({ m: list.build_materials, p: list.build_material_per_level }));
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang BB', resource: 'Besi Mentah' });
    check('Dirikan Tambang T1: 100 emas + 10× kelima bahan', r.status === 200 && r.data.cost === 100 && r.data.materials?.length === 5 && r.data.materials?.some((m) => m.name === 'Bahan Bangunan' && m.qty === 10), `status=${r.status} mats=${JSON.stringify(r.data.materials)}`);
    check('Bahan Bangunan terpotong 10× (200 → 190)', invQty('Bahan Bangunan') === 190, `Bahan Bangunan=${invQty('Bahan Bangunan')}`);

    // --- (2) Konvoi: Bengkel Lapangan di API ---
    let cv = (await api(jarA, '/api/convoy', undefined, 'GET')).data;
    const workshop = (cv.buildings || []).find((b) => b.type === 'workshop');
    check('GET /api/convoy: Bengkel Lapangan ada', !!workshop, JSON.stringify((cv.buildings || []).map((b) => b.type)));
    check('Bengkel: nama + biaya 10× Bahan Bangunan + 20× Kayu', workshop?.name === 'Bengkel Lapangan' && JSON.stringify((workshop?.cost || []).map((c) => `${c.name}:${c.qty}`)) === '["Bahan Bangunan:10","Kayu:20"]', JSON.stringify(workshop?.cost));
    check('Bengkel: stok tampil (punya 190 Bahan Bangunan, 190 Kayu)', (workshop?.cost || []).every((c) => c.owned === 190), JSON.stringify(workshop?.cost));
    check('Bengkel: efek menumpuk disebut di deskripsi', /menumpuk dengan Gudang Industri/.test(workshop?.desc || ''), workshop?.desc);

    // --- (2b) Bangun Bengkel via UI #/convoy ---
    dom = await bootDom(BASE + '/#/convoy', jarA);
    const { window } = dom;
    const { document } = window;
    const pageText = document.body.textContent || '';
    check('Render #/convoy: Bengkel Lapangan tampil', /Bengkel Lapangan/.test(pageText));
    check('Render #/convoy: resep Bahan Bangunan 190/10 tampil', /Bahan Bangunan 190\/10/.test(pageText), pageText.slice(pageText.indexOf('Bengkel Lapangan'), pageText.indexOf('Bengkel Lapangan') + 200));
    const buildBtn = document.querySelector('[data-build="workshop"]');
    check('Render #/convoy: tombol BANGUN Bengkel ada + aktif', !!buildBtn && !buildBtn.disabled);
    if (buildBtn) {
      buildBtn.click();
      await sleep(1500);
      check('Klik BANGUN: Bahan Bangunan terpotong 10× (190 → 180)', invQty('Bahan Bangunan') === 180, `Bahan Bangunan=${invQty('Bahan Bangunan')}`);
      check('Klik BANGUN: Kayu terpotong 20× (190 → 170)', invQty('Kayu') === 170, `Kayu=${invQty('Kayu')}`);
      const pageText2 = document.body.textContent || '';
      check('Klik BANGUN: status jadi ✓ Dibangun', /✓ Dibangun/.test(pageText2));
    }
    r = await api(jarA, '/api/convoy/build', { building: 'workshop' });
    check('Bangun Bengkel kedua via API ditolak 400', r.status === 400, `status=${r.status}`);

    // --- (3) Form perusahaan menampilkan Bahan Bangunan ---
    if (dom) { try { dom.window.close(); } catch {} dom = null; }
    dom = await bootDom(BASE + '/#/companies', jarA);
    const docC = dom.window.document;
    const foundBtn = [...docC.querySelectorAll('[data-found]')].find((b) => b.dataset.found === 'resource');
    check('Render #/companies: tombol DIRIKAN Tambang ada', !!foundBtn);
    if (foundBtn) {
      foundBtn.click();
      await sleep(600);
      const matsEl = docC.querySelector('#f-mats');
      check('Form: bahan awal T1 memuat 10× Bahan Bangunan', !!matsEl && /10× Bahan Bangunan/.test(matsEl.textContent), matsEl?.textContent);
    }

    // --- Panduan: tetap 259 entri, teks baru ---
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = (guideJs.match(/\{ id: '[^']+', cat: '/g) || []);
    check("Panduan: entri travel-08 '5 bangunan konvoi' ada (total 259)", guideJs.includes("id: 'travel-08'") && guideJs.includes('5 bangunan konvoi') && guideIds.length === 259, `total=${guideIds.length}`);
    check('Panduan: perusahaan-11 menyebut konstruksi + Bengkel', guideJs.includes("id: 'perusahaan-11'") && guideJs.includes('membangun perusahaan (10× per tingkat') && guideJs.includes('Bengkel Lapangan (10×)'), '');
    check('Panduan: perusahaan-06 menyebut penumpukan Bengkel', guideJs.includes('Menumpuk dengan Bengkel Lapangan'), '');
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[bahan-bangunan-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[bahan-bangunan-dom] ERROR:', e); process.exit(1); });
