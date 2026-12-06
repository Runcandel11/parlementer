// Parlementer — tes DOM kursi lowongan di kartu PERUSAHAANKU (v8.0.55).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: lowongan yang dibuka pemilik membawa seats + workers +
//       seats_taken (GET /api/companies → mine[].jobs[]).
//   (2) UI: baris lowongan di kartu PERUSAHAANKU menampilkan "X/Y kursi"
//       — "0/4 kursi" saat belum ada yang melamar — bukan cuma jumlah
//       pekerja ("0 pekerja") seperti sebelumnya, supaya pemilik langsung
//       tahu lowongannya masih ada kursi kosong atau sudah penuh.
//   (3) UI: setelah 4 pekerja melamar (seats = 4), barisnya menampilkan
//       "4/4 kursi"; pelamar ke-5 ditolak server (400, kursi penuh).
// Jalankan: node test/company-job-seats-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3469);
const DB_PATH = testDbPath('/tmp/parlementer-company-job-seats-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.75';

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

  console.log('[company-job-seats-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-job-seats-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const w = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.0.75', w.data.version === EXPECTED_VERSION, `version=${w.data.version}`);

    const jarOwner = makeJar();
    let r = await api(jarOwner, '/api/auth/register', { email: 'domKursi@test.local', password: 'rahasia123', username: 'warga_kursi' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok);
    const workers = [];
    for (let i = 1; i <= 5; i++) {
      const jar = makeJar();
      r = await api(jar, '/api/auth/register', { email: `domKursi${i}@test.local`, password: 'rahasia123', username: `pekerja_kursi_${i}` });
      check(`Daftar pekerja ${i} (API)`, r.status === 200 && r.data.ok);
      workers.push({ jar, name: `pekerja_kursi_${i}` });
    }
    // Emas + saldo untuk mendirikan + buka lowongan; bahan konstruksi.
    const db = new DatabaseSync(DB_PATH);
    const ownerId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_kursi'").get().id;
    db.prepare('UPDATE citizens SET gold = 500, usd = 1000000 WHERE id = ?').run(ownerId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(ownerId, cid);
    }
    db.close();
    r = await api(jarOwner, '/api/companies', { type: 'resource', name: 'Tambang Kursi', resource: 'Besi Mentah' });
    check('Pemilik mendirikan Tambang Kursi (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const coId = r.data.companyId;

    // --- (1) Buka lowongan 4 kursi; API membawa seats/workers ---
    r = await api(jarOwner, `/api/companies/${coId}/job`, { title: 'Tukang Tambang', salary: 100, salary_type: 'fixed', seats: 4 });
    check('Pemilik buka lowongan 4 kursi (API)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
    const jobId = r.data.jobId;
    const coData = (await api(jarOwner, '/api/companies')).data;
    // Pendirian perusahaan otomatis membuat lowongan default "Pekerja …"
    // (1 kursi) — jadi cari lowongan yang baru dibuka berdasarkan id,
    // bukan jobs[0].
    const myJob = ((coData.mine || []).find((x) => x.id === coId)?.jobs || []).find((j) => j.id === jobId) || {};
    const coRegion = (coData.mine || []).find((x) => x.id === coId)?.region_id;
    check('API /api/companies: lowongan membawa seats = 4', myJob.seats === 4, `seats=${myJob.seats}`);
    check('API /api/companies: lowongan membawa workers = 0', (myJob.workers || 0) === 0, `workers=${myJob.workers}`);
    check('API /api/companies: lowongan membawa seats_taken = 0', (myJob.seats_taken || 0) === 0, `seats_taken=${myJob.seats_taken}`);

    // --- (2) UI pemilik: "0/4 kursi" sebelum ada yang melamar ---
    dom = await bootDom(BASE + '/#/companies', jarOwner);
    let pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('UI: baris lowongan menampilkan "0/4 kursi"', pageTxt.includes('Tukang Tambang') && pageTxt.includes('0/4 kursi'), pageTxt.includes('Tukang Tambang') ? 'judul ada' : 'judul tidak ada');
    check('UI: lowongan default perusahaan menampilkan "0/1 kursi"', pageTxt.includes('Pekerja Pabrik Sumber Daya') && pageTxt.includes('0/1 kursi'));
    dom.window.close(); dom = null;

    // Pekerja harus berada di wilayah perusahaan untuk melamar.
    const db2 = new DatabaseSync(DB_PATH);
    for (const wk of workers) {
      const wid = db2.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?").get(wk.name).id;
      db2.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(coRegion, wid);
    }
    db2.close();

    // --- (3) 4 pekerja melamar; pelamar ke-5 ditolak (penuh) ---
    for (let i = 0; i < 4; i++) {
      r = await api(workers[i].jar, '/api/jobs/apply', { job_id: jobId });
      check(`Pekerja ${i + 1} melamar (API)`, r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    }
    r = await api(workers[4].jar, '/api/jobs/apply', { job_id: jobId });
    check('Pelamar ke-5 ditolak: kursi penuh (API)', r.status === 400 && /penuh/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
    const coData2 = (await api(jarOwner, '/api/companies')).data;
    const myJob2 = ((coData2.mine || []).find((x) => x.id === coId)?.jobs || []).find((j) => j.id === jobId) || {};
    check('API: workers = 4 setelah 4 lamaran', (myJob2.workers || 0) === 4, `workers=${myJob2.workers}`);
    check('API: seats_taken = 4 setelah 4 lamaran', (myJob2.seats_taken || 0) === 4, `seats_taken=${myJob2.seats_taken}`);

    dom = await bootDom(BASE + '/#/companies', jarOwner);
    pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('UI: baris lowongan menampilkan "4/4 kursi" saat penuh', pageTxt.includes('4/4 kursi'));
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[company-job-seats-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
