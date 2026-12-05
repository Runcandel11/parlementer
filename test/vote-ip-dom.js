// Parlementer — tes DOM v5.7.20: hak pilih Level 1 + deteksi IP voting.
// Membuktikan di UI (bukan cuma API):
//   (1) Halaman Pemilu (#/elections): warga Level 1 (baru daftar, tanpa
//       edit DB) melihat subtitle "Semua warga bisa memilih", baris Hak
//       pilih "Kamu bisa memilih ✓", panel PETISI PEMBUKA PEMILU +
//       tombol DUKUNG PEMBUKAAN PEMILU; klik tombol → progres jadi 1/1
//       (pemilu parlemen PERTAMA: ambang 1 — dulu 1/3, ambang 3 v6.0.0).
//   (2) Panel Admin (#/admin/vote-warnings): daftar peringatan deteksi
//       IP tampil (baris PERINGATAN + IP + pilihan yang diduplikasi);
//       tab "Deteksi IP" tampil di Panel Admin; non-admin ditolak 403.
// Jalankan: node test/vote-ip-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-vote-ip-dom.db');
const EXPECTED_VERSION = '8.0.54';const BASE = `http://127.0.0.1:${PORT}`;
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

  console.log('[vote-ip-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'vote-ip-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'vote-ip-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.54', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Pendiri negara (Level 10 + emas via DB — syarat mendirikan negara).
    const jarF = makeJar();
    let r = await api(jarF, '/api/auth/register', { email: 'pendiri-vip@test.local', password: 'rahasia123', username: 'pendiri_vip' });
    check('Daftar pendiri_vip (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const founderId = (await api(jarF, '/api/me', undefined, 'GET')).data.citizen.id;
    const founderHome = (await api(jarF, '/api/me', undefined, 'GET')).data.citizen.home_region_id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id = ?').run(founderId);
      db.close();
    }
    r = await api(jarF, '/api/countries', { name: 'Negara VIP', ideology: 'Konservatisme', system: 'presidensial' });
    check('pendiri_vip mendirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    const countryId = r.data.countryId;

    // Warga Level 1 murni (tanpa edit level/umur) di wilayah ibu kota.
    const jarL1 = makeJar();
    r = await api(jarL1, '/api/auth/register', { email: 'warga-l1@test.local', password: 'rahasia123', username: 'warga_l1' });
    check('Daftar warga_l1 Level 1 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const l1Id = (await api(jarL1, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(founderHome, founderHome, l1Id);
      db.close();
    }

    // --- (1) Halaman Pemilu sebagai warga Level 1 ---
    dom = await bootDom(BASE + '/#/elections', jarL1);
    let { window } = dom;
    let document = window.document;
    let txt = () => document.querySelector('#page')?.textContent || '';
    check('Pemilu: subtitle "Semua warga bisa memilih" tampil', txt().includes('Semua warga bisa memilih'), txt().slice(0, 200));
    check('Pemilu: tidak ada lagi teks "Level 5" sebagai syarat memilih', !txt().includes('Warga Level 5 yang sudah 3 hari'), txt().slice(0, 200));
    check('Pemilu: baris Hak pilih "Kamu bisa memilih ✓"', txt().includes('Kamu bisa memilih'));
    check('Pemilu: panel PETISI PEMBUKA PEMILU tampil', txt().includes('PETISI PEMBUKA PEMILU'));
    const supportBtn = document.querySelector('[data-petition]');
    check('Pemilu: tombol DUKUNG PEMBUKAAN PEMILU tampil untuk Level 1', !!supportBtn);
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
    check('Setelah Dukung: progres petisi jadi 1/1 atau pemilu terbuka (pemilu PERTAMA: ambang 1, perintah pemilik 29 Nov 2026)', txt().includes('1/1') || txt().includes('PARLEMEN — OPEN'), txt().slice(0, 300));
    check('Setelah Dukung: tampil "Kamu sudah mendukung petisi ini" atau pemilu OPEN', txt().includes('Kamu sudah mendukung petisi ini') || txt().includes('PARLEMEN — OPEN'));
    const petAfter = await api(jarL1, `/api/elections/${petitionId}/petition`, undefined, 'GET');
    check('Setelah Dukung (API): petisi 1/1 dan wilayahku tercatat', petAfter.status === 200 && petAfter.data?.regions?.[0]?.count === 1 && !!petAfter.data?.myRegionId, `status=${petAfter.status}`);
    dom.window.close();

    // --- (2) Panel Admin: daftar peringatan deteksi IP ---
    // Seed satu baris peringatan untuk warga_l1 (simulasi hasil deteksi).
    let elParlId;
    {
      const db = new DatabaseSync(DB_PATH);
      elParlId = db.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status IN ('scheduled','open')").get(countryId)?.id;
      db.prepare('INSERT INTO vote_ip_warnings (citizen_id, ip, kind, election_id, choice, status, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(l1Id, '203.0.113.21', 'petition', elParlId || 0, `petition:region_id:${founderHome}`, 'warned', Date.now());
      db.close();
    }
    check('Seed: pemilu parlemen ada untuk negara baru (scheduled/open — v6.0.41: petisi terpenuhi langsung OPEN)', !!elParlId, `elParlId=${elParlId}`);
    r = await api(jarL1, '/api/admin/vote-warnings', undefined, 'GET');
    check('Non-admin ditolak dari /api/admin/vote-warnings (403)', r.status === 403, `status=${r.status}`);
    const jarA = makeJar();
    r = await api(jarA, '/api/auth/register', { email: 'admin-vip@test.local', password: 'rahasia123', username: 'admin_vip', admin_code: 'vote-ip-dom-bootstrap' });
    check('Daftar admin_vip via bootstrap code (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/admin/vote-warnings', undefined, 'GET');
    check('Admin bisa baca /api/admin/vote-warnings (200, 1 baris)', r.status === 200 && (r.data.warnings || []).length === 1, `status=${r.status} n=${(r.data.warnings || []).length}`);
    dom = await bootDom(BASE + '/#/admin', jarA);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Panel Admin: tab "Deteksi IP" tampil', txt().includes('Deteksi IP'));
    dom.window.close();
    dom = await bootDom(BASE + '/#/admin/vote-warnings', jarA);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Deteksi IP: judul "PERINGATAN & BAN VOTING GANDA" tampil', txt().includes('PERINGATAN & BAN VOTING GANDA'));
    check('Deteksi IP: nama warga_l1 tampil', txt().includes('warga_l1'));
    check('Deteksi IP: IP 203.0.113.21 tampil', txt().includes('203.0.113.21'));
    check('Deteksi IP: chip PERINGATAN tampil', txt().includes('PERINGATAN'));
    dom.window.close();
    dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[vote-ip-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[vote-ip-dom] ERROR:', e); process.exit(1); });
