// Parlementer — tes DOM Hapus Perusahaan (v7.0.4, jsdom + server sungguhan).
// Membuktikan:
//   (1) Pemilik mendirikan Pabrik + isi stok bahan 10× Besi Mentah T1.
//   (2) Lowongan dibuka, karyawan melamar + diterima (job_id menempel).
//   (3) DOM: pemilik melihat tombol HAPUS ([data-delco]) di kartu
//       PERUSAHAANKU + penjelasan hapus di panel CARA KERJA; pemain lain
//       TIDAK melihat tombol HAPUS.
//   (4) Guard: bukan pemilik hapus -> 403; perusahaan tidak ada -> 404;
//       perusahaan tetap ada setelah kedua penolakan itu.
//   (5) Pemilik hapus -> 200: perusahaan + lowongan + stok hilang;
//       karyawan dilepas bersih (job_id NULL) + dapat notifikasi SISTEM;
//       stok bahan kembali ke inventaris pemilik (80 -> 90);
//       pemilik bisa mendirikan perusahaan baru lagi.
//   (6) Statis: entri panduan perusahaan-15 ada (total panduan 250);
//       app.js memuat data-delco + endpoint /api/companies/:id/delete.
// Jalankan: node test/company-delete-dom.js  (atau: npm run test:company-delete-dom)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3517);
const DB_PATH = testDbPath('/tmp/parlementer-company-delete-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.72';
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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

  console.log('[company-delete-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'company-delete-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domB = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[company-delete-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.72', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Daftarkan pemilik + karyawan; siapkan emas + bahan konstruksi ---
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    let r = await api(jarA, '/api/auth/register', { email: 'domHapus@test.local', password: 'rahasia123', username: 'warga_hapus' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'domKerja@test.local', password: 'rahasia123', username: 'warga_kerja' });
    check('Daftar karyawan (API)', r.status === 200 && r.data.ok);
    const db = new DatabaseSync(DB_PATH);
    const aId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_hapus'").get().id;
    const bId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_kerja'").get().id;
    db.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(aId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(aId, cid);
    }
    // Karyawan harus berada di wilayah perusahaan untuk melamar.
    const aRegion = db.prepare('SELECT region_id FROM citizens WHERE id = ?').get(aId).region_id;
    db.prepare('UPDATE citizens SET region_id = ? WHERE id = ?').run(aRegion, bId);
    db.close();

    r = await api(jarA, '/api/companies', { type: 'factory', name: 'Pabrik Hapus', resource: 'Bahan Bangunan' });
    check('Pemilik mendirikan Pabrik Hapus (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const coId = r.data.companyId;
    const db2 = new DatabaseSync(DB_PATH);
    const besiId = db2.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
    const invAfterFound = db2.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(aId, besiId)?.qty;
    check('Pendirian memotong 10× Besi Mentah (100 -> 90)', invAfterFound === 90, `qty=${invAfterFound}`);
    db2.close();

    r = await api(jarA, `/api/companies/${coId}/stock`, { commodity: 'Besi Mentah', tier: 1, qty: 10 });
    check('Isi stok 10× Besi Mentah T1', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // v7.0.48: gaji dikirim dalam unit lokal (10 USD di kurs domisili).
    const rateDel = (await api(jarA, '/api/me', undefined, 'GET')).data.regionCurrency?.rate || 1;
    r = await api(jarA, `/api/companies/${coId}/job`, { title: 'Operator', salary: Math.round(10 * 18300 / rateDel) });
    check('Buka lowongan Operator (gaji 10 USD)', r.status === 200 && !!r.data.jobId, `status=${r.status} ${r.data.error || ''}`);
    const jobId = r.data.jobId;

    // --- (2) Karyawan melamar ---
    r = await api(jarB, '/api/jobs/apply', { job_id: jobId });
    check('Karyawan melamar Operator DITERIMA', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const db3 = new DatabaseSync(DB_PATH);
    check('DB: job_id karyawan menempel ke lowongan', db3.prepare('SELECT job_id FROM citizens WHERE id = ?').get(bId).job_id === jobId);
    check('DB: seats_taken lowongan = 1', db3.prepare('SELECT seats_taken FROM jobs WHERE id = ?').get(jobId).seats_taken === 1);
    check('DB: stok perusahaan 10× Besi T1', db3.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(coId, besiId)?.qty === 10);
    check('DB: inventaris pemilik tinggal 80× Besi T1', db3.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(aId, besiId)?.qty === 80);
    db3.close();

    // --- (3) DOM: tombol HAPUS hanya untuk pemilik ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const pageTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('Pemilik: tombol HAPUS ada di kartunya', !!dom.window.document.querySelector('[data-delco]'));
    check('Pemilik: penjelasan hapus ada di CARA KERJA', pageTxt.includes('menghapus') && pageTxt.includes('HAPUS'));
    check('Pemilik: melihat Pabrik Hapus di PERUSAHAANKU', pageTxt.includes('Pabrik Hapus'));
    domB = await bootDom(BASE + '/#/companies', jarB);
    const docB = domB.window.document;
    const pageTxtB = docB.querySelector('#page')?.textContent || '';
    check('Pemain lain: TIDAK ada tombol HAPUS', !docB.querySelector('[data-delco]'));
    check('Pemain lain: melihat Pabrik Hapus di SEMUA PERUSAHAAN', pageTxtB.includes('Pabrik Hapus'));

    // --- (4) Guard: 403 + 404 ---
    r = await api(jarB, `/api/companies/${coId}/delete`, {});
    check('Bukan pemilik hapus -> 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/companies/999999/delete', {});
    check('Perusahaan tidak ada -> 404', r.status === 404, `status=${r.status}`);
    const stillThere = (await api(jarA, '/api/companies', undefined, 'GET')).data.companies || [];
    check('Perusahaan tetap ada setelah penolakan 403/404', stillThere.some((c) => c.id === coId));

    // --- (5) Pemilik menghapus ---
    r = await api(jarA, `/api/companies/${coId}/delete`, {});
    check('Pemilik hapus -> 200 + 1 karyawan dilepas', r.status === 200 && r.data.ok && r.data.employees === 1, `status=${r.status} employees=${r.data.employees}`);
    check('Respons: stok kembali 10× Besi Mentah T1', Array.isArray(r.data.returnedStock) && r.data.returnedStock.some((s) => s.commodity === 'Besi Mentah' && s.qty === 10 && s.tier === 1), JSON.stringify(r.data.returnedStock));
    const db4 = new DatabaseSync(DB_PATH);
    check('DB: perusahaan hilang', !db4.prepare('SELECT id FROM companies WHERE id = ?').get(coId));
    check('DB: lowongan perusahaan hilang', !db4.prepare('SELECT id FROM jobs WHERE company_id = ?').get(coId));
    check('DB: stok perusahaan hilang', !db4.prepare('SELECT id FROM company_stock WHERE company_id = ?').get(coId));
    check('DB: job_id karyawan jadi NULL (lepas bersih)', db4.prepare('SELECT job_id FROM citizens WHERE id = ?').get(bId).job_id === null);
    check('DB: kerja otomatis karyawan mati', db4.prepare('SELECT auto_work_until FROM citizens WHERE id = ?').get(bId).auto_work_until === 0);
    check('DB: karyawan dapat notifikasi SISTEM penutupan', !!db4.prepare("SELECT id FROM notifications WHERE citizen_id = ? AND title LIKE '%ditutup%'").get(bId));
    check('DB: stok kembali ke inventaris pemilik (80 -> 90)', db4.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(aId, besiId)?.qty === 90);
    db4.close();
    const afterList = (await api(jarA, '/api/companies', undefined, 'GET')).data;
    check('GET /api/companies: Pabrik Hapus hilang dari daftar', !(afterList.companies || []).some((c) => c.name === 'Pabrik Hapus'));
    check('GET /api/companies: mine pemilik kosong', (afterList.mine || []).length === 0);

    // Pemilik bebas mendirikan perusahaan baru.
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Baru', resource: 'Besi Mentah' });
    check('Pemilik bisa mendirikan perusahaan baru setelah hapus', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);

    // --- (6) Statis ---
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/id: '[a-z]+-\d+'/g) || [];
    check("Panduan: entri perusahaan-15 'Hapus perusahaanmu sendiri' ada (total 262)", guideJs.includes("id: 'perusahaan-15'") && guideIds.length === 262, `total=${guideIds.length}`);
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: tombol data-delco + endpoint delete ada', appJs.includes('data-delco') && appJs.includes('/api/companies/${id}/delete'));
    check('app.js: konfirmasi hapus menyebut biaya tidak kembali', appJs.includes('TIDAK dikembalikan') || appJs.includes('tidak dikembalikan'));
  } finally {
    if (dom) dom.window.close();
    if (domB) domB.window.close();
    stop();
  }

  console.log(`\n[company-delete-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[company-delete-dom] ERROR:', e); process.exit(1); });
