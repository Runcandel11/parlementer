// Parlementer — tes DOM kursi kosong di daftar SEMUA PERUSAHAAN (v8.0.70).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/companies membawa open_seats per perusahaan — total
//       kursi kosong di semua lowongan terbuka (SUM(seats - seats_taken)
//       untuk lowongan yang seats_taken < seats) — 0 bila tidak ada.
//   (2) UI: baris perusahaan di daftar SEMUA PERUSAHAAN menampilkan
//       "💼 N lowongan · M kursi kosong" bila ada lowongan terbuka;
//       perusahaan yang semua lowongannya penuh TIDAK menampilkan
//       hitungan lowongan maupun kursi kosong.
// Jalankan: node test/company-open-seats-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3471);
const DB_PATH = testDbPath('/tmp/parlementer-company-open-seats-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.70';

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

  console.log('[company-open-seats-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-open-seats-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => { /* server log diabaikan kecuali crash */ });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const w = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.0.70', w.data.version === EXPECTED_VERSION, `version=${w.data.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domKursiA@test.local', password: 'rahasia123', username: 'warga_kursi_a' });
    check('Daftar pemilik A (API)', r.status === 200 && r.data.ok);
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'domKursiB@test.local', password: 'rahasia123', username: 'warga_kursi_b' });
    check('Daftar pemilik B (API)', r.status === 200 && r.data.ok);
    const jarWorker = makeJar();
    r = await api(jarWorker, '/api/auth/register', { email: 'domKursiW@test.local', password: 'rahasia123', username: 'pekerja_kursi' });
    check('Daftar pekerja (API)', r.status === 200 && r.data.ok);

    // Emas + saldo untuk mendirikan; bahan konstruksi.
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    for (const name of ['warga_kursi_a', 'warga_kursi_b']) {
      const oid = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?").get(name).id;
      db.prepare('UPDATE citizens SET gold = 500, usd = 1000000 WHERE id = ?').run(oid);
      for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
        const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
        if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oid, cid);
      }
    }
    db.close();

    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Kursi', resource: 'Besi Mentah' });
    check('Pemilik A mendirikan Tambang Kursi (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coA = r.data.companyId;
    r = await api(jarB, '/api/companies', { type: 'resource', name: 'Tambang Sempit', resource: 'Kayu' });
    check('Pemilik B mendirikan Tambang Sempit (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coB = r.data.companyId;

    // A buka 1 lowongan tambahan (4 kursi) di samping lowongan default (1 kursi).
    r = await api(jarA, `/api/companies/${coA}/job`, { title: 'Tukang Tambang', salary: 100, salary_type: 'fixed', seats: 4 });
    check('Pemilik A buka lowongan tambahan (API)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);

    // --- (1) API: open_jobs + open_seats ---
    let coData = (await api(jarA, '/api/companies')).data;
    const rowA = (coData.companies || []).find((x) => x.id === coA) || {};
    const rowB = (coData.companies || []).find((x) => x.id === coB) || {};
    check('API: Tambang Kursi open_jobs = 2 (default + tambahan)', rowA.open_jobs === 2, `open_jobs=${rowA.open_jobs}`);
    check('API: Tambang Kursi open_seats = 5 (1 default + 4 tambahan)', rowA.open_seats === 5, `open_seats=${rowA.open_seats}`);
    check('API: Tambang Sempit open_jobs = 1 (hanya default)', rowB.open_jobs === 1, `open_jobs=${rowB.open_jobs}`);
    check('API: Tambang Sempit open_seats = 1 (default 1 kursi)', rowB.open_seats === 1, `open_seats=${rowB.open_seats}`);

    // Pekerja melamar ke lowongan default B (1 kursi) sampai penuh.
    const coDataB = (await api(jarB, '/api/companies')).data;
    const defaultJobB = ((coDataB.mine || []).find((x) => x.id === coB)?.jobs || [])[0] || {};
    const regionB = (coDataB.mine || []).find((x) => x.id === coB)?.region_id;
    const db2 = new DatabaseSync(DB_PATH);
    db2.exec('PRAGMA busy_timeout = 30000;');
    const wid = db2.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'pekerja_kursi'").get().id;
    db2.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(regionB, wid);
    db2.close();
    r = await api(jarWorker, '/api/jobs/apply', { job_id: defaultJobB.id });
    check('Pekerja melamar ke lowongan default B (API)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    coData = (await api(jarA, '/api/companies')).data;
    const rowB2 = (coData.companies || []).find((x) => x.id === coB) || {};
    check('API: Tambang Sempit open_jobs = 0 setelah lowongan terisi', rowB2.open_jobs === 0, `open_jobs=${rowB2.open_jobs}`);
    check('API: Tambang Sempit open_seats = 0 setelah lowongan terisi', rowB2.open_seats === 0, `open_seats=${rowB2.open_seats}`);

    // --- (2) UI: daftar SEMUA PERUSAHAAN ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const doc = dom.window.document;
    const rows = [...doc.querySelectorAll('.kv')];
    const findRow = (name) => rows.find((el) => el.textContent.includes(name));
    const uiA = findRow('Tambang Kursi');
    const uiB = findRow('Tambang Sempit');
    check('UI: baris Tambang Kursi ada di daftar', !!uiA);
    check('UI: baris Tambang Kursi menampilkan "2 lowongan"', !!uiA && uiA.textContent.includes('2 lowongan'), uiA ? uiA.textContent.slice(0, 200) : 'baris tidak ada');
    check('UI: baris Tambang Kursi menampilkan "5 kursi kosong"', !!uiA && uiA.textContent.includes('5 kursi kosong'), uiA ? uiA.textContent.slice(0, 200) : 'baris tidak ada');
    check('UI: baris Tambang Sempit ada di daftar', !!uiB);
    check('UI: baris Tambang Sempit TIDAK menampilkan hitungan lowongan (penuh)', !!uiB && !uiB.textContent.includes('lowongan'), uiB ? uiB.textContent.slice(0, 200) : 'baris tidak ada');
    check('UI: baris Tambang Sempit TIDAK menampilkan "kursi kosong" (penuh)', !!uiB && !uiB.textContent.includes('kursi kosong'), uiB ? uiB.textContent.slice(0, 200) : 'baris tidak ada');
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[company-open-seats-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
