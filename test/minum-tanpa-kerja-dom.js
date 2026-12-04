// Parlementer — tes DOM tombol MINUM SAMPAI PENUH untuk pemain TANPA pekerjaan
// (bug #103, laporan Vincent 4 Des 2026 14:00 WIB "Mana tombol minum nya??"):
// kedua tombol minum hanya dirender di dalam panel yang mensyaratkan
// pekerjaan aktif (dashboard: panel #dash-shift bila ME.job; Pekerjaan:
// panel PEKERJAANMU bila myJob) — pemain tanpa pekerjaan aktif tidak
// melihat tombol di mana pun kecuali Inventaris. Perbaikan: panel fallback
// di dashboard (#dash-drink) dan di #/jobs bila tanpa pekerjaan, dengan
// tombol + id yang sama sehingga fillInventory / handler yang sama berlaku.
// Membuktikan (di jsdom + server sungguhan):
//   (1) DASHBOARD tanpa pekerjaan: tombol #btn-dash-drink ada + aktif bila
//       ada kaleng (panel #dash-shift tidak ada, panel #dash-drink ada);
//       klik mengisi energi 0 → 100 dan menghabiskan 100 kaleng.
//   (2) PEKERJAAN tanpa pekerjaan: tombol #btn-drink-jobs ada + aktif bila
//       ada kaleng; klik mengisi energi 0 → 100.
//   (3) Tanpa pekerjaan + 0 kaleng: kedua tombol ada tapi NONAKTIF.
//   (4) Regresi: pemain DENGAN pekerjaan tetap melihat tombol di dalam
//       panel #dash-shift (bukan panel fallback).
// Jalankan: scripts/test-lane.sh node test/minum-tanpa-kerja-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3496);
const DB_PATH = testDbPath('/tmp/parlementer-minum-tanpa-kerja-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.12';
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
async function hasJob(jar) {
  const r = await api(jar, '/api/me');
  return !!r.data.job;
}

// Daftar + beli kaleng + lamar lowongan ADMIN + shift (energi 100 → 0)
// + BERHENTI kerja — hasilnya pemain TANPA pekerjaan, energi 0.
async function setupJoblessPlayer(jar, email, username, cans) {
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
  r = await api(jar, '/api/jobs/quit', {});
  check(`${username}: berhenti kerja berhasil`, r.status === 200, `status=${r.status} ${r.data.error || ''}`);
  check(`${username}: tanpa pekerjaan sesudah berhenti`, (await hasJob(jar)) === false);
  check(`${username}: energi tetap 0 sesudah berhenti`, (await energyOf(jar)) === 0, `energy=${await energyOf(jar)}`);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[minum-tanpa-kerja-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'minum-tanpa-kerja-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    let r = await api(makeJar(), '/api/world');
    check('API /api/world: versi 8.0.12', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) DASHBOARD tanpa pekerjaan: tombol ada + aktif, klik isi energi ---
    const jarA = makeJar();
    await setupJoblessPlayer(jarA, 'mtk_a@test.local', 'warga_mtk_a', 100);
    check('A: 100 kaleng di inventaris', (await cansOf(jarA)) === 100, `cans=${await cansOf(jarA)}`);
    dom = await bootDom(BASE + '/#/dash', jarA);
    let doc = dom.window.document;
    const dashBtn = doc.querySelector('#btn-dash-drink');
    check('Dashboard tanpa kerja: tombol #btn-dash-drink ada', !!dashBtn);
    check('Dashboard tanpa kerja: label tombol MINUM SAMPAI PENUH', dashBtn?.textContent.trim() === 'MINUM SAMPAI PENUH', dashBtn?.textContent.trim());
    check('Dashboard tanpa kerja: panel #dash-shift TIDAK ada', !doc.querySelector('#dash-shift'));
    check('Dashboard tanpa kerja: panel fallback #dash-drink ada', !!doc.querySelector('#dash-drink'));
    const dashEnabled = await waitFor(() => !doc.querySelector('#btn-dash-drink')?.disabled);
    check('Dashboard tanpa kerja: tombol aktif bila ada kaleng', dashEnabled, `disabled=${doc.querySelector('#btn-dash-drink')?.disabled}`);
    dashBtn.click();
    await sleep(2000);
    check('Dashboard tanpa kerja: klik minum → energi 100', (await energyOf(jarA)) === 100, `energy=${await energyOf(jarA)}`);
    check('Dashboard tanpa kerja: 100 kaleng habis terpakai', (await cansOf(jarA)) === 0, `cans=${await cansOf(jarA)}`);
    dom.window.close(); dom = null;

    // --- (2) PEKERJAAN tanpa pekerjaan: tombol ada + aktif, klik isi energi ---
    const jarB = makeJar();
    await setupJoblessPlayer(jarB, 'mtk_b@test.local', 'warga_mtk_b', 100);
    dom = await bootDom(BASE + '/#/jobs', jarB);
    doc = dom.window.document;
    const jobsBtn = doc.querySelector('#btn-drink-jobs');
    check('Pekerjaan tanpa kerja: tombol #btn-drink-jobs ada', !!jobsBtn);
    check('Pekerjaan tanpa kerja: label tombol MINUM SAMPAI PENUH', jobsBtn?.textContent.trim() === 'MINUM SAMPAI PENUH', jobsBtn?.textContent.trim());
    check('Pekerjaan tanpa kerja: tombol KERJAKAN SEMUA ENERGI tidak ada', !doc.querySelector('#btn-shift'));
    check('Pekerjaan tanpa kerja: tombol aktif bila ada kaleng', jobsBtn && !jobsBtn.disabled, `disabled=${jobsBtn?.disabled}`);
    jobsBtn.click();
    await sleep(2000);
    check('Pekerjaan tanpa kerja: klik minum → energi 100', (await energyOf(jarB)) === 100, `energy=${await energyOf(jarB)}`);
    check('Pekerjaan tanpa kerja: 100 kaleng habis terpakai', (await cansOf(jarB)) === 0, `cans=${await cansOf(jarB)}`);
    dom.window.close(); dom = null;

    // --- (3) Tanpa pekerjaan + 0 kaleng: kedua tombol ada tapi nonaktif ---
    const jarC = makeJar();
    r = await api(jarC, '/api/auth/register', { email: 'mtk_c@test.local', password: 'rahasia123', username: 'warga_mtk_c' });
    check('Daftar warga_mtk_c (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    check('C: tanpa pekerjaan', (await hasJob(jarC)) === false);
    dom = await bootDom(BASE + '/#/dash', jarC);
    doc = dom.window.document;
    const dashBtnC = doc.querySelector('#btn-dash-drink');
    check('Dashboard 0 kaleng tanpa kerja: tombol ada', !!dashBtnC);
    await sleep(1500);
    check('Dashboard 0 kaleng tanpa kerja: tombol nonaktif', dashBtnC && dashBtnC.disabled === true, `disabled=${dashBtnC?.disabled}`);
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/jobs', jarC);
    doc = dom.window.document;
    const jobsBtnC = doc.querySelector('#btn-drink-jobs');
    check('Pekerjaan 0 kaleng tanpa kerja: tombol ada', !!jobsBtnC);
    check('Pekerjaan 0 kaleng tanpa kerja: tombol nonaktif', jobsBtnC && jobsBtnC.disabled === true, `disabled=${jobsBtnC?.disabled}`);
    dom.window.close(); dom = null;

    // --- (4) Regresi: DENGAN pekerjaan, tombol tetap di panel #dash-shift ---
    const jarD = makeJar();
    r = await api(jarD, '/api/auth/register', { email: 'mtk_d@test.local', password: 'rahasia123', username: 'warga_mtk_d' });
    check('Daftar warga_mtk_d (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meD = await api(jarD, '/api/me');
    const jobsD = await api(jarD, '/api/jobs');
    const adminJobD = (jobsD.data.jobs || []).find((j) => j.is_admin === 1 && j.region_id === meD.data.citizen?.region_id);
    r = await api(jarD, '/api/jobs/apply', { job_id: adminJobD.id });
    check('D: lamar lowongan ADMIN berhasil', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    check('D: punya pekerjaan', (await hasJob(jarD)) === true);
    dom = await bootDom(BASE + '/#/dash', jarD);
    doc = dom.window.document;
    const dashPanelD = doc.querySelector('#dash-shift');
    check('Dashboard dengan kerja: panel #dash-shift ada', !!dashPanelD);
    check('Dashboard dengan kerja: panel fallback #dash-drink TIDAK ada', !doc.querySelector('#dash-drink'));
    check('Dashboard dengan kerja: tombol di dalam #dash-shift', !!dashPanelD?.querySelector('#btn-dash-drink'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[minum-tanpa-kerja-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
