// Parlementer — tes DOM fix #85: gaji pekerja tidak ke-update + halaman
// perusahaan lambat (v7.0.56).
//
// Membuktikan (di jsdom + server sungguhan):
//   (1) PAYLOAD: GET /api/companies TIDAK LAGI mengirim foto besar (data
//       URL ≤500 KB) untuk perusahaan MILIK ORANG LAIN — daftar SEMUA
//       PERUSAHAAN hanya memakai photo_sm. Foto besar hanya dibawa kartu
//       PERUSAHAANKU (data.mine). Terukur: 5 perusahaan berfoto (1 milik
//       pemanggil + 4 milik orang lain) = ~845 KB, dari ~3,3 MB sebelum
//       fix (terukur di kontrol negatif; skenario ekstrem 1 pemilik
//       dengan 5 perusahaan berfoto: ~5,4 MB → ~3,0 MB) — di HP lambat
//       unduhan sebesar itu melewati timeout API 10 detik + 2 retry,
//       sehingga halaman tidak pernah termuat; sesudah SIMPAN UPAH pun
//       halaman tidak me-render ulang sehingga gaji tampak "tidak ke
//       update" padahal PATCH-nya berhasil.
//   (2) UPAH LEWAT UI: klik SIMPAN UPAH di halaman perusahaan mengubah
//       gaji di server (PATCH /api/jobs/:id) dan tampilan "sekarang"
//       ikut berubah.
//   (3) PENOLAKAN TERLIHAT: upah di atas saldo / duplikat lowongan lain
//       menampilkan pesan persisten di baris lowongan (#wage-err-<id>),
//       bukan hanya toast 3,5 detik — dan gaji lama tetap tersimpan.
// Jalankan: node test/gaji-perusahaan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3545);
const DB_PATH = testDbPath('/tmp/parlementer-gaji-perusahaan-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

// Foto besar 500 KB (data URL) — seperti foto perusahaan asli.
const BIG_PHOTO = 'data:image/jpeg;base64,' + Buffer.alloc(375000, 0x41).toString('base64');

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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[gaji-perusahaan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'gaji-perusahaan-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarA = makeJar();
    const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'gajiPemilik@test.local', password: 'rahasia123', username: 'gaji_pemilik' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'gajiLain@test.local', password: 'rahasia123', username: 'gaji_lain' });
    check('Daftar pemain lain (API)', r.status === 200 && r.data.ok);

    const db = new DatabaseSync(DB_PATH);
    // Tiru Gumintang: domisili Jawa Barat, kurs 1.734 (live), saldo lokal besar.
    const jabar = db.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get();
    db.prepare('UPDATE regions SET exchange_rate = 1.734 WHERE id = ?').run(jabar.id);
    const aId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'gaji_pemilik'").get().id;
    const bId = db.prepare("SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = 'gaji_lain'").get().id;
    db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ?, usd = ?, gold = 500 WHERE id = ?').run(jabar.id, jabar.id, 671000000, aId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(aId, cid);
    }
    r = await api(jarA, '/api/companies', { type: 'resource', name: 'Tambang Gaji', resource: 'Besi Mentah' });
    check('Pemilik mendirikan Tambang Gaji (API)', r.status === 200 && !!r.data.companyId, `status=${r.status}`);
    const companyId = r.data.companyId;
    // Foto besar di perusahaan pemilik + 4 perusahaan milik pemain lain.
    db.prepare('UPDATE companies SET photo = ?, photo_sm = ? WHERE id = ?').run(BIG_PHOTO, BIG_PHOTO.slice(0, 60000), companyId);
    for (let i = 0; i < 4; i++) {
      db.prepare("INSERT INTO companies (owner_id, name, about, type, region_id, resource, level, created_at, photo, photo_sm) VALUES (?,?,?,?,?,?,?,?,?,?)").run(bId, 'Tambang Tetangga ' + i, '', 'resource', jabar.id, 'Besi Mentah', 1, Date.now(), BIG_PHOTO, BIG_PHOTO.slice(0, 60000));
    }
    db.close();

    // --- (1) Payload GET /api/companies ---
    const t0 = Date.now();
    r = await api(jarA, '/api/companies');
    const ms = Date.now() - t0;
    const payloadKb = Math.round(JSON.stringify(r.data).length / 1024);
    const others = (r.data.companies || []).filter((c) => c.id !== companyId);
    check('Payload: 5 perusahaan termuat', (r.data.companies || []).length === 5, `${r.data.companies?.length} perusahaan, ${payloadKb} KB, ${ms} ms`);
    check('Payload: foto besar TIDAK dikirim untuk perusahaan orang lain', others.length === 4 && others.every((c) => !c.photo), `foto orang lain: ${others.map((c) => String(c.photo).slice(0, 20)).join(' | ')}`);
    check('Payload: thumbnail (photo_sm) tetap ada untuk semua perusahaan', (r.data.companies || []).every((c) => typeof c.photo_sm === 'string' && c.photo_sm.startsWith('data:image/jpeg;base64,')));
    const mine = (r.data.mine || []).find((c) => c.id === companyId);
    check('Payload: foto besar TETAP dibawa kartu PERUSAHAANKU (mine)', typeof mine?.photo === 'string' && mine.photo.startsWith('data:image/jpeg;base64,'), (mine?.photo || '').slice(0, 30));
    check('Payload: total < 1,2 MB (sebelum fix ~3,3 MB)', payloadKb < 1200, `${payloadKb} KB`);
    const jobId = mine?.jobs?.[0]?.id;
    const jobTitle = mine?.jobs?.[0]?.title;
    check('Lowongan default perusahaan ada', !!jobId, `job=${jobId} "${jobTitle}" gaji awal=${mine?.jobs?.[0]?.salary}`);

    // --- (2)+(3) Alur upah lewat UI ---
    dom = await bootDom(BASE + '/#/companies', jarA);
    const { window } = dom;
    const { document } = window;
    const pageTxt = () => document.querySelector('#page')?.textContent || '';
    check('UI: halaman perusahaan termuat (kartu PERUSAHAANKU)', pageTxt().includes('Tambang Gaji'));
    const wageInput = () => document.querySelector('#wage-' + jobId);
    const wageBtn = () => document.querySelector(`[data-wagejob="${jobId}"]`);
    const wageErr = () => document.querySelector('#wage-err-' + jobId);

    // (3a) Upah di atas saldo → ditolak + pesan persisten terlihat.
    check('UI: input upah ada', !!wageInput());
    check('UI: tombol SIMPAN UPAH ada', !!wageBtn());
    check('UI: elemen error upah ada (tersembunyi dulu)', !!wageErr() && wageErr().hidden);
    if (wageInput() && wageBtn()) {
      wageInput().value = '999999999';
      wageBtn().click();
      await sleep(1500);
      const errEl = wageErr();
      check('UI tolak: pesan error persisten tampil (Upah maksimal)', !!errEl && !errEl.hidden && errEl.textContent.includes('Upah maksimal'), `"${errEl?.textContent || ''}"`);
      const afterCap = (await api(jarA, '/api/companies')).data.mine.find((c) => c.id === companyId).jobs.find((j) => j.id === jobId);
      check('UI tolak: gaji lama TIDAK berubah', afterCap.salary === mine.jobs[0].salary, `gaji=${afterCap.salary}`);
    }

    // (2) Upah valid 60000 JWRp → tersimpan + tampilan berubah.
    // (Job kedua dibuat DULU di bawah, sebelum upah diset ke 50000 —
    // kalau dibalik, pembuatan job kedua ditolak duplikat.)
    if (wageInput() && wageBtn()) {
      wageInput().value = '60000';
      wageBtn().click();
      await sleep(1800);
      const afterOk = (await api(jarA, '/api/companies')).data.mine.find((c) => c.id === companyId).jobs.find((j) => j.id === jobId);
      check('UI simpan: gaji tersimpan di server (60000 JWRp → 5,69 USD)', afterOk.salary === 5.69, `gaji=${afterOk.salary}`);
      check('UI simpan: tampilan "sekarang" berubah ke 60.050 JWRp', pageTxt().includes('60.050'), pageTxt().match(/Pekerja Pabrik Sumber Daya[^·]*· sekarang [^\n]*/)?.[0] || '(tidak ketemu)');
    }

    // (3b) Duplikat: buat lowongan kedua dengan judul + upah 50000, lalu
    // ubah lowongan pertama ke upah itu → ditolak + pesan persisten.
    r = await api(jarA, `/api/companies/${companyId}/job`, { title: jobTitle, salary: 50000, salary_type: 'fixed', seats: 1 });
    check('API: lowongan kedua (judul + upah 50000) dibuat', r.status === 200 && !!r.data.jobId, `status=${r.status}`);
    if (wageInput() && wageBtn()) {
      wageInput().value = '50000';
      wageBtn().click();
      await sleep(1500);
      const errEl = wageErr();
      check('UI duplikat: pesan error persisten tampil (sama dengan lowongan lain)', !!errEl && !errEl.hidden && errEl.textContent.includes('sama dengan lowongan lain'), `"${errEl?.textContent || ''}"`);
      const afterDup = (await api(jarA, '/api/companies')).data.mine.find((c) => c.id === companyId).jobs.find((j) => j.id === jobId);
      check('UI duplikat: gaji pertama tetap 5,69', afterDup.salary === 5.69, `gaji=${afterDup.salary}`);
    }
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[gaji-perusahaan-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
