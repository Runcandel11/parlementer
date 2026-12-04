// Parlementer — tes DOM pilih tingkat produksi perusahaan (v7.0.63, jsdom + server sungguhan).
// Membuktikan:
//   (1) Statis: SCHEMA_VERSION = 66 di src/db.js + migrateProductionTier ada;
//       entri panduan perusahaan-16 ada (total 252); companyProductionTierOf ada.
//   (2) API: perusahaan T3 baru → production_tier null, efektif 3, label T3;
//       set tier 1 → ok; tier di atas tingkat → 400; bukan pemilik → 403.
//   (3) UI pemilik (#/companies): select TIER PRODUKSI ada di kartu milik
//       sendiri dengan opsi Ikuti + T1..T3 (tanpa T4/T5); ubah lewat UI →
//       server berubah (label + bonus ikut tier produksi).
//   (4) UI pemain lain: TIDAK ada pemilih tier produksi.
// Jalankan: node test/produksi-tier-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3475);
const DB_PATH = testDbPath('/tmp/parlementer-produksi-tier-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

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

  // (1) Statis.
  const dbJs = fs.readFileSync(ROOT + 'src/db.js', 'utf8');
  check('Statis: SCHEMA_VERSION = 75', dbJs.includes('SCHEMA_VERSION = 75'));
  check('Statis: migrateProductionTier ada', dbJs.includes('migrateProductionTier'));
  const guideJs = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
  const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
  check("Statis: panduan perusahaan-16 ada (total 252)", guideJs.includes("id: 'perusahaan-16'") && guideIds.length === 252, `total=${guideIds.length}`);
  const gameJs = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
  check('Statis: companyProductionTierOf ada di game.js', gameJs.includes('companyProductionTierOf'));

  console.log('[produksi-tier-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'produksi-tier-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[produksi-tier-dom] server tidak menyala'); process.exitCode = 1; return; }

    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    let r = await api(jarA, '/api/auth/register', { email: 'domTier@test.local', password: 'rahasia123', username: 'warga_tier' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'domTierLain@test.local', password: 'rahasia123', username: 'warga_tier_lain' });
    check('Daftar pemain lain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const db = new DatabaseSync(DB_PATH);
    const aId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_tier'").get().id;
    db.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(aId);
    // v6.0.31: pendirian butuh bahan konstruksi (10× tiap bahan per tingkat).
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(aId, cid);
    }
    db.close();
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Tier', resource: 'Besi Mentah', level: 3 });
    check('Pemilik mendirikan Tambang T3 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const tambangId = r.data.companyId;
    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Tier', resource: 'Bahan Bangunan' });
    check('Pemilik mendirikan Pabrik T1 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikId = r.data.companyId;

    // (2) API: default + validasi.
    r = await api(jarA, '/api/companies');
    const mine = r.data.mine || [];
    const t = mine.find((x) => x.id === tambangId);
    check('API: Tambang default production_tier null + efektif 3', t?.production_tier === null && t?.production_tier_effective === 3, JSON.stringify({ pt: t?.production_tier, eff: t?.production_tier_effective }));
    check('API: Tambang label Besi Mentah T3 + bonus 17,5×', t?.product_label === 'Besi Mentah T3' && (t?.bonus_text || '').includes('17,5× Besi Mentah T3'), `${t?.product_label} / ${t?.bonus_text}`);
    r = await api(jarA, `/api/companies/${tambangId}/production-tier`, { tier: 4 });
    check('API: tier 4 di atas tingkat (3) → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarB, `/api/companies/${tambangId}/production-tier`, { tier: 1 });
    check('API: bukan pemilik → 403', r.status === 403, `status=${r.status}`);

    // (3) UI pemilik: pemilih tier ada dengan opsi yang benar.
    const dom = await bootDom(BASE + '/#/companies', jarA);
    doms.push(dom);
    const doc = dom.window.document;
    const sel = await waitFor(() => doc.querySelector('#prod-tier-' + tambangId));
    check('UI: select TIER PRODUKSI ada di kartu Tambang', !!sel);
    if (sel) {
      const vals = [...sel.querySelectorAll('option')].map((o) => o.value);
      check('UI: opsi select = Ikuti + T1..T3 (tanpa T4/T5)', JSON.stringify(vals) === JSON.stringify(['', '1', '2', '3']), `opsi=${JSON.stringify(vals)}`);
      const selP = doc.querySelector('#prod-tier-' + pabrikId);
      const valsP = selP ? [...selP.querySelectorAll('option')].map((o) => o.value) : [];
      check('UI: Pabrik T1 opsinya cuma Ikuti + T1', JSON.stringify(valsP) === JSON.stringify(['', '1']), `opsi=${JSON.stringify(valsP)}`);
      // Ubah lewat UI ke T1 + SIMPAN.
      sel.value = '1';
      doc.querySelector(`[data-prodtier="${tambangId}"]`)?.click();
      await sleep(1200);
      const cos = (await api(jarA, '/api/companies')).data.companies || [];
      const t2 = cos.find((x) => x.id === tambangId);
      check('UI: pilih T1 + SIMPAN → server production_tier 1', t2?.production_tier === 1 && t2?.production_tier_effective === 1, JSON.stringify({ pt: t2?.production_tier, eff: t2?.production_tier_effective }));
      // tieredName: T1 tanpa sufiks (konvensi lama — label T1 = nama polos).
      check('UI: label + bonus ikut tier produksi (Besi Mentah, 50×, product_tier 1)', t2?.product_label === 'Besi Mentah' && t2?.product_tier === 1 && (t2?.bonus_text || '').includes('50× Besi Mentah'), `${t2?.product_label} / ${t2?.bonus_text} / tier=${t2?.product_tier}`);
    }

    // (4) UI pemain lain: tidak ada pemilih tier.
    const domB = await bootDom(BASE + '/#/companies', jarB);
    doms.push(domB);
    const docB = domB.window.document;
    await waitFor(() => (docB.querySelector('#page')?.textContent || '').includes('Tambang Tier'));
    check('Pemain lain: TIDAK ada pemilih tier produksi', !docB.querySelector('[data-prodtier]') && !docB.querySelector('[id^="prod-tier-"]'));
    check('Pemain lain: melihat Tambang Tier di SEMUA PERUSAHAAN', (docB.querySelector('#page')?.textContent || '').includes('Tambang Tier'));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[produksi-tier-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
