// Parlementer — tes DOM v6.0.0 "Buka Politik": jalur bootstrap parlemen di UI.
// Membuktikan di UI (bukan cuma API):
//   (1) Halaman Negara (#/country) sebagai presiden: panel ANGKAT MENTERI
//       tampil (4 dropdown + tombol ANGKAT); angkat Menteri Ekonomi via
//       klik → baris Menteri Ekonomi menampilkan nama yang diangkat.
//   (2) Halaman Negara: form TETAPKAN NAMA NEGARA tampil selagi parlemen
//       kosong; tetapkan nama via klik → judul halaman jadi nama itu.
//   (3) Halaman Parlemen (#/parliament): catatan jalur langsung tampil
//       (presiden bisa deklarasi perang langsung selagi 0 kursi).
//   (4) Halaman Negara: tombol DEKLARASIKAN PERANG (presiden, aktif 24
//       jam lagi) tampil; klik → perang 'declared', halaman perang
//       menampilkan "Deklarasi perang — dimulai ...".
//   (5) Halaman Pemilu (#/elections): panel petisi pemilu PERTAMA
//       menampilkan progres 0/1 (bukan 0/5); klik Dukung → 1/1.
// Jalankan: node test/parliament-bootstrap-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3478);
const DB_PATH = testDbPath('/tmp/parlementer-parliament-bootstrap-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.70';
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
      window.confirm = () => true;
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[parliament-bootstrap-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'parliament-bootstrap-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'parliament-bootstrap-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.70', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Setup: pendiri A (presiden negara A) + calon menteri + pendiri B
    // (negara B, target perang). DB segar: semua wilayah merdeka.
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'pendiri-a@test.local', password: 'rahasia123', username: 'pendiri_a' });
    check('Daftar pendiri_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const founderAId = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const jarM = makeJar();
    r = await api(jarM, '/api/auth/register', { email: 'calon-menteri@test.local', password: 'rahasia123', username: 'calon_menteri' });
    check('Daftar calon_menteri (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const ministerId = (await api(jarM, '/api/me', undefined, 'GET')).data.citizen.id;
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'pendiri-b@test.local', password: 'rahasia123', username: 'pendiri_b' });
    check('Daftar pendiri_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const founderBId = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;
    let regionA;
    let regionB;
    {
      const db = new DatabaseSync(DB_PATH);
      const homeA = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(founderAId).home_region_id;
      const other = db.prepare('SELECT id FROM regions WHERE id != ? AND country_id IS NULL LIMIT 1').get(homeA).id;
      db.prepare('UPDATE citizens SET level = 10, gold = 500, created_at = ? WHERE id IN (?,?,?)').run(Date.now() - 4 * 86400000, founderAId, ministerId, founderBId);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(homeA, homeA, ministerId);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(other, other, founderBId);
      db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
      db.close();
      regionA = homeA;
      regionB = other;
    }
    r = await api(jarA, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('pendiri_a mendirikan negara A (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    const countryA = r.data.countryId;
    r = await api(jarB, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('pendiri_b mendirikan negara B (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(founderAId, countryA);
      db.close();
    }

    // --- (1) Halaman Negara: angkat menteri via UI ---
    dom = await bootDom(BASE + '/#/country', jarA);
    let { window } = dom;
    let document = window.document;
    let txt = () => document.querySelector('#page')?.textContent || '';
    check('Negara: panel ANGKAT MENTERI tampil', txt().includes('ANGKAT MENTERI'), txt().slice(0, 300));
    check('Negara: dropdown Menteri Ekonomi tampil', !!document.querySelector('#appoint-economy'));
    check('Negara: 4 tombol ANGKAT tampil', document.querySelectorAll('[data-appoint-minister]').length === 4);
    document.querySelector('#appoint-economy').value = String(ministerId);
    document.querySelector('[data-appoint-minister="economy"]').click();
    await sleep(1800);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah angkat: Menteri Ekonomi = calon_menteri', txt().includes('calon_menteri'), txt().slice(0, 400));
    // --- (2) Tetapkan nama negara langsung via UI ---
    check('Negara: form TETAPKAN NAMA NEGARA tampil', !!document.querySelector('#country-name-direct'));
    document.querySelector('#country-name-direct').value = 'Federasi Nusantara';
    document.querySelector('#btn-set-name-direct').click();
    await sleep(1800);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah tetapkan nama: judul halaman = FEDERASI NUSANTARA', txt().includes('FEDERASI NUSANTARA'), txt().slice(0, 300));
    check('Setelah tetapkan nama: form nama langsung hilang (sekali saja)', !document.querySelector('#country-name-direct'));
    // --- (4) Tombol perang langsung presiden tampil ---
    check('Negara: tombol perang langsung presiden tampil', !!document.querySelector('#btn-declare-war-direct'));
    check('Negara: tombol perang langsung menyebut 24 jam', (document.querySelector('#btn-declare-war-direct')?.textContent || '').includes('24 JAM'));
    dom.window.close();

    // --- (3) Halaman Parlemen: catatan jalur langsung ---
    dom = await bootDom(BASE + '/#/parliament', jarA);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Parlemen: catatan deklarasi perang langsung presiden tampil', txt().includes('Presiden bisa mendeklarasikan perang langsung'), txt().slice(0, 400));
    check('Parlemen: kartu kursi 0/60 tampil', txt().includes('0/60') || txt().includes('0 dari 60 kursi terisi'), txt().slice(0, 300));
    dom.window.close();

    // --- (4b) Deklarasi perang langsung via UI → halaman perang 'declared' ---
    dom = await bootDom(BASE + '/#/country', jarA);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    document.querySelector('#declare-region-direct').value = String(regionB);
    document.querySelector('#btn-declare-war-direct').click();
    await sleep(2500);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah deklarasi: halaman perang menampilkan "Deklarasi perang"', txt().includes('Deklarasi perang'), txt().slice(0, 400));
    check('Setelah deklarasi: perang belum aktif (serangan belum dibuka)', txt().includes('baru AKTIF') || txt().includes('24 jam setelah deklarasi'), txt().slice(0, 400));
    dom.window.close();
    dom = null;
    {
      const db = new DatabaseSync(DB_PATH);
      const w = db.prepare("SELECT status FROM wars WHERE attacker_country_id = ? ORDER BY id DESC LIMIT 1").get(countryA);
      check("DB: perang presiden berstatus 'declared'", w?.status === 'declared', `status=${w?.status}`);
      db.close();
    }

    // --- (5) Halaman Pemilu: petisi pertama 0/1 → Dukung → 1/1 ---
    dom = await bootDom(BASE + '/#/elections', jarA);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Pemilu: panel PETISI PEMBUKA PEMILU tampil', txt().includes('PETISI PEMBUKA PEMILU'));
    check('Pemilu: progres petisi wilayah tampil 0/1 (ambang pertama)', txt().includes('0/1'), txt().slice(0, 300));
    check('Pemilu: teks ambang pertama (cukup 1) tampil', txt().includes('cukup 1'), txt().slice(0, 300));
    const supportBtn = document.querySelector('[data-petition]');
    check('Pemilu: tombol DUKUNG PEMBUKAAN PEMILU tampil', !!supportBtn);
    const petitionId = supportBtn?.dataset?.petition;
    supportBtn.click();
    // (v8.0.29, PR #51) Sama seperti mp-elections-dom: dukungan tercatat
    // → maybeTick (fire-and-forget) langsung membuka pemilu, panel petisi
    // bisa hilang sebelum render — terima 1/1 ATAU kartu OPEN, lalu
    // verifikasi dukungan lewat API.
    let settled = false;
    for (let i = 0; i < 40 && !settled; i++) {
      await sleep(200);
      settled = txt().includes('1/1') || txt().includes('PARLEMEN — OPEN');
    }
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah Dukung: progres petisi jadi 1/1 atau pemilu terbuka', txt().includes('1/1') || txt().includes('PARLEMEN — OPEN'), txt().slice(0, 300));
    check('Setelah Dukung: tampil "Kamu sudah mendukung petisi ini" atau pemilu OPEN', txt().includes('Kamu sudah mendukung petisi ini') || txt().includes('PARLEMEN — OPEN'));
    const petAfter = await api(jarA, `/api/elections/${petitionId}/petition`, undefined, 'GET');
    check('Setelah Dukung (API): petisi 1/1 dan wilayahku tercatat', petAfter.status === 200 && petAfter.data?.regions?.[0]?.count === 1 && !!petAfter.data?.myRegionId, `status=${petAfter.status}`);
    dom.window.close();
    dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[parliament-bootstrap-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[parliament-bootstrap-dom] ERROR:', e); process.exit(1); });
