// Parlementer — tes DOM tombol MINUM SAMPAI PENUH di dashboard + halaman
// Pekerjaan (perintah pemilik 3 Des 22:26 WIB): pemain harus bolak-balik
// ke Inventaris untuk minum, jadi tombolnya diduplikasi di bawah tombol
// KERJAKAN SEMUA ENERGI di dua tempat — panel #dash-shift dashboard dan
// panel PEKERJAANMU di #/jobs. Perilaku sama persis dengan tombol
// Inventaris (POST /api/inventory/drink sekali → minum sampai penuh /
// kaleng habis; cooldown 2 menit ditegakkan server, v8.0.4).
// Membuktikan (di jsdom + server sungguhan):
//   (1) DASHBOARD: tombol #btn-dash-drink ada + aktif bila ada kaleng;
//       klik mengisi energi 0 → 100 dan menghabiskan 100 kaleng.
//   (2) PEKERJAAN: tombol #btn-drink-jobs ada + aktif bila ada kaleng;
//       klik mengisi energi 0 → 100.
//   (3) Kedua tombol NONAKTIF bila 0 kaleng.
//   (4) Tombol MINUM SAMPAI PENUH di Inventaris tetap ada (tidak dihapus).
// Jalankan: scripts/test-lane.sh node test/tombol-minum-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3494);
const DB_PATH = testDbPath('/tmp/parlementer-tombol-minum-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.17';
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

// Tunggu hingga predikat benar (maks timeoutMs), untuk pengisian async
// (mis. fillInventory dashboard yang mengaktifkan tombol minum).
async function waitFor(fn, timeoutMs = 5000) {
  const t0 = Date.now();
  for (;;) {
    if (fn()) return true;
    if (Date.now() - t0 > timeoutMs) return false;
    await sleep(200);
  }
}

async function energyOf(jar) {
  const r = await api(jar, '/api/me');
  return r.data.citizen?.energy;
}
async function cansOf(jar) {
  const r = await api(jar, '/api/inventory');
  return (r.data.items || []).filter((i) => i.name === 'Minuman Energi').reduce((s, i) => s + (i.qty || 0), 0);
}

// Daftar + beli kaleng + lamar lowongan ADMIN + shift (energi 100 → 0).
async function setupWorkingPlayer(jar, email, username, cans) {
  let r = await api(jar, '/api/auth/register', { email, password: 'rahasia123', username });
  check(`Daftar ${username} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
  r = await api(jar, '/api/shop/energy-drink', { qty: cans });
  check(`${username}: beli ${cans} kaleng (200)`, r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
  const me = await api(jar, '/api/me');
  const myRegion = me.data.citizen?.region_id;
  const jobs = await api(jar, '/api/jobs');
  const adminJob = (jobs.data.jobs || []).find((j) => j.is_admin === 1 && j.region_id === myRegion);
  check(`${username}: lowongan ADMIN tersedia di wilayahnya`, !!adminJob, `region=${myRegion}`);
  r = await api(jar, '/api/jobs/apply', { job_id: adminJob.id });
  check(`${username}: lamar lowongan ADMIN berhasil`, r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  r = await api(jar, '/api/jobs/shift', {});
  check(`${username}: shift memakai semua energi`, r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check(`${username}: energi 0 sesudah shift`, (await energyOf(jar)) === 0, `energy=${await energyOf(jar)}`);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[tombol-minum-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'tombol-minum-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    let r = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.0.17', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) DASHBOARD: tombol ada + aktif, klik isi energi 0 → 100 ---
    const jarA = makeJar();
    await setupWorkingPlayer(jarA, 'tm_a@test.local', 'warga_tm_a', 100);
    check('A: 100 kaleng di inventaris', (await cansOf(jarA)) === 100, `cans=${await cansOf(jarA)}`);
    // Boot ulang: ME di DOM lama masih job=null dari sebelum melamar.
    dom = await bootDom(BASE + '/#/dash', jarA);
    let doc = dom.window.document;
    const dashBtn = doc.querySelector('#btn-dash-drink');
    check('Dashboard: tombol #btn-dash-drink ada', !!dashBtn);
    check('Dashboard: label tombol MINUM SAMPAI PENUH', dashBtn?.textContent.trim() === 'MINUM SAMPAI PENUH', dashBtn?.textContent.trim());
    const dashEnabled = await waitFor(() => !doc.querySelector('#btn-dash-drink')?.disabled);
    check('Dashboard: tombol aktif bila ada kaleng', dashEnabled, `disabled=${doc.querySelector('#btn-dash-drink')?.disabled}`);
    // Tombol di bawah tombol shift (bukan di atas / di tempat lain).
    const dashPanel = doc.querySelector('#dash-shift');
    const shiftIdx = dashPanel?.innerHTML.indexOf('btn-dash-shift') ?? -1;
    const drinkIdx = dashPanel?.innerHTML.indexOf('btn-dash-drink') ?? -1;
    check('Dashboard: tombol minum di bawah tombol shift', shiftIdx >= 0 && drinkIdx > shiftIdx, `shift=${shiftIdx} drink=${drinkIdx}`);
    dashBtn.click();
    await sleep(2000);
    check('Dashboard: klik minum → energi 100', (await energyOf(jarA)) === 100, `energy=${await energyOf(jarA)}`);
    check('Dashboard: 100 kaleng habis terpakai', (await cansOf(jarA)) === 0, `cans=${await cansOf(jarA)}`);
    dom.window.close(); dom = null;

    // --- (2) PEKERJAAN: tombol ada + aktif, klik isi energi 0 → 100 ---
    const jarB = makeJar();
    await setupWorkingPlayer(jarB, 'tm_b@test.local', 'warga_tm_b', 100);
    dom = await bootDom(BASE + '/#/jobs', jarB);
    doc = dom.window.document;
    const jobsBtn = doc.querySelector('#btn-drink-jobs');
    check('Pekerjaan: tombol #btn-drink-jobs ada', !!jobsBtn);
    check('Pekerjaan: label tombol MINUM SAMPAI PENUH', jobsBtn?.textContent.trim() === 'MINUM SAMPAI PENUH', jobsBtn?.textContent.trim());
    check('Pekerjaan: tombol aktif bila ada kaleng', jobsBtn && !jobsBtn.disabled, `disabled=${jobsBtn?.disabled}`);
    const jobPanel = doc.querySelector('#page')?.innerHTML || '';
    check('Pekerjaan: tombol minum di bawah tombol shift', jobPanel.indexOf('btn-shift') >= 0 && jobPanel.indexOf('btn-drink-jobs') > jobPanel.indexOf('btn-shift'));
    jobsBtn.click();
    await sleep(2000);
    check('Pekerjaan: klik minum → energi 100', (await energyOf(jarB)) === 100, `energy=${await energyOf(jarB)}`);
    check('Pekerjaan: 100 kaleng habis terpakai', (await cansOf(jarB)) === 0, `cans=${await cansOf(jarB)}`);
    dom.window.close(); dom = null;

    // --- (3) 0 kaleng: kedua tombol nonaktif ---
    const jarC = makeJar();
    r = await api(jarC, '/api/auth/register', { email: 'tm_c@test.local', password: 'rahasia123', username: 'warga_tm_c' });
    check('Daftar warga_tm_c (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meC = await api(jarC, '/api/me');
    const jobsC = await api(jarC, '/api/jobs');
    const adminJobC = (jobsC.data.jobs || []).find((j) => j.is_admin === 1 && j.region_id === meC.data.citizen?.region_id);
    r = await api(jarC, '/api/jobs/apply', { job_id: adminJobC.id });
    check('C: lamar lowongan ADMIN berhasil', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    dom = await bootDom(BASE + '/#/dash', jarC);
    doc = dom.window.document;
    const dashBtnC = doc.querySelector('#btn-dash-drink');
    check('Dashboard 0 kaleng: tombol ada', !!dashBtnC);
    await sleep(1500);
    check('Dashboard 0 kaleng: tombol nonaktif', dashBtnC && dashBtnC.disabled === true, `disabled=${dashBtnC?.disabled}`);
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/jobs', jarC);
    doc = dom.window.document;
    const jobsBtnC = doc.querySelector('#btn-drink-jobs');
    check('Pekerjaan 0 kaleng: tombol ada', !!jobsBtnC);
    check('Pekerjaan 0 kaleng: tombol nonaktif', jobsBtnC && jobsBtnC.disabled === true, `disabled=${jobsBtnC?.disabled}`);
    dom.window.close(); dom = null;

    // --- (4) Tombol Inventaris tetap ada (tidak dihapus) ---
    // Panel detail hanya tampil sesudah kartu dipilih (atau panel
    // mandiri bila 0 kaleng) — tunggu lalu pilih kartu Minuman Energi
    // bila tombol belum muncul.
    dom = await bootDom(BASE + '/#/inventory', jarA);
    doc = dom.window.document;
    let invBtn = doc.querySelector('#btn-drink');
    if (!invBtn) {
      const card = [...doc.querySelectorAll('[data-inv]')].find((b) => b.textContent.includes('Minuman Energi'));
      card?.click();
      await waitFor(() => !!doc.querySelector('#btn-drink'), 5000);
      invBtn = doc.querySelector('#btn-drink');
    }
    check('Inventaris: tombol #btn-drink tetap ada', !!invBtn);
    check('Inventaris: tombol nonaktif saat 0 kaleng', invBtn && invBtn.disabled === true, `disabled=${invBtn?.disabled}`);
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[tombol-minum-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
