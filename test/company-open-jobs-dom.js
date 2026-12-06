// Parlementer — tes DOM lowongan terbuka di daftar SEMUA PERUSAHAAN (v8.0.69).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/companies membawa open_jobs per perusahaan — jumlah
//       lowongan yang kursinya masih kosong (seats_taken < seats) — dan
//       product_label (produk yang dihasilkan perusahaan).
//   (2) UI: baris perusahaan di daftar SEMUA PERUSAHAAN menampilkan
//       "Produksi: <produk>" + "💼 N lowongan" bila ada lowongan terbuka;
//       perusahaan yang semua lowongannya penuh TIDAK menampilkan
//       hitungan lowongan, supaya pemain langsung tahu ke mana melamar.
// Jalankan: node test/company-open-jobs-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3470);
const DB_PATH = testDbPath('/tmp/parlementer-company-open-jobs-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.71';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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
    beforeParse(window) { window.fetch = jarFetchFn; },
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

  console.log('[company-open-jobs-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-open-jobs-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const w = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.0.71', w.data.version === EXPECTED_VERSION, `version=${w.data.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domLowongA@test.local', password: 'rahasia123', username: 'warga_lowong_a' });
    check('Daftar pemilik A (API)', r.status === 200 && r.data.ok);
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'domLowongB@test.local', password: 'rahasia123', username: 'warga_lowong_b' });
    check('Daftar pemilik B (API)', r.status === 200 && r.data.ok);
    const jarWorker = makeJar();
    r = await api(jarWorker, '/api/auth/register', { email: 'domLowongW@test.local', password: 'rahasia123', username: 'pekerja_lowong' });
    check('Daftar pekerja (API)', r.status === 200 && r.data.ok);

    // Emas + saldo untuk mendirikan; bahan konstruksi.
    const db = new DatabaseSync(DB_PATH);
    for (const name of ['warga_lowong_a', 'warga_lowong_b']) {
      const oid = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?").get(name).id;
      db.prepare('UPDATE citizens SET gold = 500, usd = 1000000 WHERE id = ?').run(oid);
      for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
        const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
        if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oid, cid);
      }
    }
    db.close();

    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Lowong', resource: 'Besi Mentah' });
    check('Pemilik A mendirikan Tambang Lowong (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coA = r.data.companyId;
    r = await api(jarB, '/api/companies', { type: 'resource', name: 'Tambang Penuh', resource: 'Kayu' });
    check('Pemilik B mendirikan Tambang Penuh (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coB = r.data.companyId;

    // A buka 1 lowongan tambahan (4 kursi) di samping lowongan default.
    r = await api(jarA, `/api/companies/${coA}/job`, { title: 'Tukang Tambang', salary: 100, salary_type: 'fixed', seats: 4 });
    check('Pemilik A buka lowongan tambahan (API)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);

    // --- (1) API: open_jobs + product_label ---
    let coData = (await api(jarA, '/api/companies')).data;
    const rowA = (coData.companies || []).find((x) => x.id === coA) || {};
    const rowB = (coData.companies || []).find((x) => x.id === coB) || {};
    check('API: Tambang Lowong open_jobs = 2 (default + tambahan)', rowA.open_jobs === 2, `open_jobs=${rowA.open_jobs}`);
    check('API: Tambang Penuh open_jobs = 1 (hanya default)', rowB.open_jobs === 1, `open_jobs=${rowB.open_jobs}`);
    check('API: Tambang Lowong product_label = Besi Mentah', rowA.product_label === 'Besi Mentah', `product_label=${rowA.product_label}`);
    check('API: Tambang Penuh product_label = Kayu', rowB.product_label === 'Kayu', `product_label=${rowB.product_label}`);

    // Pekerja melamar ke lowongan default B (1 kursi) sampai penuh.
    const coDataB = (await api(jarB, '/api/companies')).data;
    const defaultJobB = ((coDataB.mine || []).find((x) => x.id === coB)?.jobs || [])[0] || {};
    const regionB = (coDataB.mine || []).find((x) => x.id === coB)?.region_id;
    const db2 = new DatabaseSync(DB_PATH);
    const wid = db2.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'pekerja_lowong'").get().id;
    db2.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(regionB, wid);
    db2.close();
    r = await api(jarWorker, '/api/jobs/apply', { job_id: defaultJobB.id });
    check('Pekerja melamar ke lowongan default B (API)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    coData = (await api(jarA, '/api/companies')).data;
    const rowB2 = (coData.companies || []).find((x) => x.id === coB) || {};
    check('API: Tambang Penuh open_jobs = 0 setelah lowongan terisi', rowB2.open_jobs === 0, `open_jobs=${rowB2.open_jobs}`);

    // --- (2) UI: daftar SEMUA PERUSAHAAN ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const doc = dom.window.document;
    const rows = [...doc.querySelectorAll('.kv')];
    const findRow = (name) => rows.find((el) => el.textContent.includes(name));
    const uiA = findRow('Tambang Lowong');
    const uiB = findRow('Tambang Penuh');
    check('UI: baris Tambang Lowong ada di daftar', !!uiA);
    check('UI: baris Tambang Lowong menampilkan produk "Besi Mentah"', !!uiA && uiA.textContent.includes('Besi Mentah'));
    check('UI: baris Tambang Lowong menampilkan "2 lowongan"', !!uiA && uiA.textContent.includes('2 lowongan'), uiA ? uiA.textContent.slice(0, 160) : 'baris tidak ada');
    check('UI: baris Tambang Penuh ada di daftar', !!uiB);
    check('UI: baris Tambang Penuh menampilkan produk "Kayu"', !!uiB && uiB.textContent.includes('Kayu'));
    check('UI: baris Tambang Penuh TIDAK menampilkan hitungan lowongan (penuh)', !!uiB && !uiB.textContent.includes('lowongan'), uiB ? uiB.textContent.slice(0, 160) : 'baris tidak ada');
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[company-open-jobs-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
