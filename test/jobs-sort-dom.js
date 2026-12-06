// Parlementer — tes DOM urutan lowongan di halaman Pekerjaan (v8.0.35).
//
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/jobs?sort=salary mengembalikan lowongan urut gaji
//       menurun; ?sort=level mengurut level_min menaik; tanpa sort =
//       terbaru dulu; ?sort=bogus fallback ke terbaru (tetap 200).
//   (2) UI: halaman Pekerjaan punya pemilih urutan #jobs-sort (Terbaru /
//       Gaji tertinggi / Level terendah), default Terbaru.
//   (3) UI: ganti ke "Gaji tertinggi" memuat ulang daftar lewat
//       /api/jobs?sort=salary dan kartu lowongan perusahaan sendiri
//       tampil urut gaji menurun (Besar → Sedang → Kecil).
//   (4) UI: ganti ke "Level terendah" memuat /api/jobs?sort=level dan
//       kartu lokal tampil urut level menaik.
//   (5) Pilihan bertahan selama sesi: setelah ganti urutan + render ulang,
//       #jobs-sort tetap menampilkan pilihan terakhir.
// Latar: server SUDAH mendukung ?sort=salary|level sejak lama, tapi klien
// tidak pernah memakainya — pemilih urutan ini mengaktifkan fitur mati itu.
// Jalankan: node test/jobs-sort-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3550);
const DB_PATH = testDbPath('/tmp/parlementer-jobs-sort-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.62';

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

  console.log('[jobs-sort-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'jobs-sort-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    // Tunggu server siap (migrasi awal bisa >1,2 dtk) — polling /api/health
    // sampai 20 dtk, bukan sleep tetap.
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const h = await fetch(BASE + '/api/health'); up = h.ok; } catch {}
      if (!up) await sleep(500);
    }
    check('Server tes menyala (/api/health)', up);

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'urutJob@test.local', password: 'rahasia123', username: 'warga_urut' });
    check('Daftar warga_urut (API)', r.status === 200 && r.data.ok);
    const me = (await api(jar, '/api/me')).data;
    check('Pemain punya wilayah lahir', !!me.citizen?.region_id, `region=${me.region?.name}`);

    // Versi server harus cocok dengan EXPECTED_VERSION.
    const world = (await api(jar, '/api/world')).data;
    check('API /api/world: versi 8.0.62', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Bekali pemilik (pola gaji-perusahaan-dom.js): emas + saldo besar +
    // bahan konstruksi supaya bisa mendirikan perusahaan + buka lowongan.
    const db = new DatabaseSync(DB_PATH);
    const myId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'warga_urut'").get().id;
    db.prepare('UPDATE citizens SET usd = ?, gold = 500 WHERE id = ?').run(671000000, myId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(myId, cid);
    }
    db.close();

    r = await api(jar, '/api/companies', { type: 'resource', name: 'Tambang Urut', resource: 'Besi Mentah' });
    check('Pemilik mendirikan Tambang Urut (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const companyId = r.data.companyId;

    // Tiga lowongan dengan gaji berbeda (satuan lokal; konversi ke USD
    // monoton dalam satu wilayah, jadi urutan gaji tetap terjaga).
    const mine = [];
    for (const [title, salary] of [['Kerja Gaji Kecil', 10000], ['Kerja Gaji Sedang', 50000], ['Kerja Gaji Besar', 90000]]) {
      r = await api(jar, `/api/companies/${companyId}/job`, { title, salary, salary_type: 'fixed', seats: 1 });
      check(`API: lowongan "${title}" dibuat (gaji ${salary})`, r.status === 200 && !!r.data.jobId, `status=${r.status}`);
      mine.push({ title, jobId: r.data.jobId });
    }

    // --- (1) API: urutan sort ---
    const all = (await api(jar, '/api/jobs')).data.jobs;
    const mineRows = all.filter((j) => j.company_id === companyId && mine.some((m) => m.title === j.title));
    check('API default: 3 lowongan sendiri termuat', mineRows.length === 3, `ditemukan=${mineRows.length}`);

    const bySalary = (await api(jar, '/api/jobs?sort=salary')).data.jobs;
    const salMono = bySalary.every((j, i) => i === 0 || Number(bySalary[i - 1].salary) >= Number(j.salary));
    const mineSal = bySalary.filter((j) => j.company_id === companyId && mine.some((m) => m.title === j.title)).map((j) => j.title);
    check('API sort=salary: gaji menurun di seluruh daftar', salMono, `n=${bySalary.length}`);
    check('API sort=salary: lowongan sendiri Besar → Sedang → Kecil',
      JSON.stringify(mineSal) === JSON.stringify(['Kerja Gaji Besar', 'Kerja Gaji Sedang', 'Kerja Gaji Kecil']), mineSal.join(' > '));

    const byLevel = (await api(jar, '/api/jobs?sort=level')).data.jobs;
    const lvlMono = byLevel.every((j, i) => i === 0 || Number(byLevel[i - 1].level_min) <= Number(j.level_min));
    check('API sort=level: level_min menaik di seluruh daftar', lvlMono, `n=${byLevel.length} level=${[...new Set(byLevel.map((j) => j.level_min))].join(',')}`);

    r = await api(jar, '/api/jobs?sort=bogus');
    check('API sort=bogus: fallback terbaru, tetap 200', r.status === 200 && Array.isArray(r.data.jobs) && r.data.jobs.length > 0, `status=${r.status}`);

    // --- (2)-(5) DOM: pemilih urutan ---
    const seenJobsUrls = [];
    const jarSpy = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/api/jobs')) seenJobsUrls.push(url);
      return jar(url, opts);
    };
    dom = await bootDom(BASE + '/#/jobs', jarSpy);
    const { document } = dom.window;
    const localText = () => document.querySelector('#jobs-local-list')?.textContent || '';
    const sortSel = () => document.querySelector('#jobs-sort');

    check('UI: pemilih urutan #jobs-sort ada', !!sortSel());
    const opts = sortSel() ? [...sortSel().options].map((o) => o.value) : [];
    check('UI: opsi urutan = Terbaru / Gaji tertinggi / Level terendah',
      JSON.stringify(opts) === JSON.stringify(['new', 'salary', 'level']), opts.join(','));
    check('UI: default urutan = Terbaru', sortSel()?.value === 'new', `value=${sortSel()?.value}`);

    const titleIdx = (t) => localText().indexOf(t);
    check('UI default: 3 lowongan sendiri tampil di daftar lokal',
      mine.every((m) => titleIdx(m.title) >= 0), `kecil=${titleIdx('Kerja Gaji Kecil')} sedang=${titleIdx('Kerja Gaji Sedang')} besar=${titleIdx('Kerja Gaji Besar')}`);

    // (3) Ganti ke Gaji tertinggi.
    seenJobsUrls.length = 0;
    sortSel().value = 'salary';
    sortSel().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(1500);
    check('UI sort=salary: request /api/jobs?sort=salary terkirim', seenJobsUrls.some((u) => u.includes('sort=salary')), seenJobsUrls.join(' | ') || '(tidak ada)');
    check('UI sort=salary: kartu urut Besar → Sedang → Kecil',
      titleIdx('Kerja Gaji Besar') < titleIdx('Kerja Gaji Sedang') && titleIdx('Kerja Gaji Sedang') < titleIdx('Kerja Gaji Kecil'),
      `besar=${titleIdx('Kerja Gaji Besar')} sedang=${titleIdx('Kerja Gaji Sedang')} kecil=${titleIdx('Kerja Gaji Kecil')}`);
    check('UI sort=salary: pilihan bertahan setelah render ulang', sortSel()?.value === 'salary', `value=${sortSel()?.value}`);

    // (4) Ganti ke Level terendah.
    seenJobsUrls.length = 0;
    sortSel().value = 'level';
    sortSel().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(1500);
    check('UI sort=level: request /api/jobs?sort=level terkirim', seenJobsUrls.some((u) => u.includes('sort=level')), seenJobsUrls.join(' | ') || '(tidak ada)');
    const cardLevels = [...document.querySelectorAll('#jobs-local-list .job-card')].map((c) => {
      const m = (c.textContent || '').match(/Level (\d+)\+/);
      return m ? Number(m[1]) : null;
    });
    const lvlOk = cardLevels.length > 0 && cardLevels.every((v) => v !== null) && cardLevels.every((v, i) => i === 0 || cardLevels[i - 1] <= v);
    check('UI sort=level: kartu lokal urut level menaik', lvlOk, `level=${cardLevels.join(',')}`);
    check('UI sort=level: pilihan bertahan setelah render ulang', sortSel()?.value === 'level', `value=${sortSel()?.value}`);

    // (5) Kembali ke Terbaru.
    seenJobsUrls.length = 0;
    sortSel().value = 'new';
    sortSel().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await sleep(1500);
    check('UI sort=new: request /api/jobs tanpa sort terkirim', seenJobsUrls.some((u) => u === '/api/jobs'), seenJobsUrls.join(' | ') || '(tidak ada)');
    check('UI sort=new: pilihan bertahan setelah render ulang', sortSel()?.value === 'new', `value=${sortSel()?.value}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[jobs-sort-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
