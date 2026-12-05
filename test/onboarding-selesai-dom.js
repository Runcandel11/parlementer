// Parlementer — tes DOM kartu onboarding "Mulai di Sini" hilang saat 3/3 (v7.0.19, jsdom + server sungguhan).
// Membuktikan (perintah pemilik 30 Nov 2026 — kartu memenuhi dashboard padahal sudah "3 dari 3 langkah selesai"):
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) Warga baru (1/3 — roti dari paket awal): kartu #dash-starter TAMPIL
//       ("1 dari 3 langkah selesai", bilah 33%) + tombol tutup ✕
//       [data-starter-close] + baris parlemen #dash-parliament-note ada;
//   (3) Klik ✕ → kartu hilang + flag localStorage parlementer_starter_hide='1'
//       + setelah route() kartu TETAP hilang (tutup manual persisten);
//   (4) Warga 3/3 (kerja + roti + partai, via DB): kartu TIDAK dirender sama
//       sekali, tapi baris parlemen #dash-parliament-note tetap ada;
//   (5) Kasus tepi — langkah tercopot sesudahnya (keluar partai, 3/3 → 2/3):
//       kartu MUNCUL LAGI ("2 dari 3 langkah selesai");
//   (6) Tutup manual mengalahkan tercopotnya langkah: sesudah ✕, lalu
//       dibuat 3/3 lagi + route() → kartu TETAP hilang;
//   (7) Flag persisten antar sesi (preset localStorage): kartu tidak tampil
//       sejak awal walau baru 1/3;
//   (8) Live-hide (skenario persis laporan bos): warga 2/3 di render
//       (kerja + partai, roti hanya di inventaris) → saat inventaris
//       termuat dan roti melengkapi 3/3, kartu langsung dihapus dari DOM;
//   (9) Bahasa Inggris: judul + aria-label tombol tutup berbahasa Inggris.
// Murni tampilan — suite ini tidak mengubah logika hitung 3 langkah.
// Jalankan: node test/onboarding-selesai-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3523);
const DB_PATH = testDbPath('/tmp/parlementer-onboarding-selesai-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.32';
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn, presets = {}) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      if (presets.lang) {
        try { window.localStorage.setItem('parlementer_lang', presets.lang); } catch {}
      }
      if (presets.starterHide) {
        try { window.localStorage.setItem('parlementer_starter_hide', '1'); } catch {}
      }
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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[onboarding-selesai-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'onboarding-selesai-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domA2 = null;
  let domB = null;
  let domB2 = null;
  let domD = null;
  let domEn = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[onboarding-selesai-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.32', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Warga baru A (1/3 — roti dari paket awal): kartu tampil + tombol ✕.
    const jarA = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domStA@test.local', password: 'rahasia123', username: 'warga_st_a' });
    check('Daftar warga_st_a (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);
    domA = await bootDom(BASE + '/#/dashboard', jarA);
    const docA = domA.window.document;
    const starterA = docA.querySelector('#dash-starter');
    check('(2) Warga 1/3: kartu #dash-starter TAMPIL', !!starterA, starterA ? starterA.textContent.slice(0, 60) : 'tidak ada');
    const labelA = await waitFor(() => (docA.querySelector('#starter-progress-label')?.textContent || '').includes('1 dari 3 langkah selesai') ? docA.querySelector('#starter-progress-label').textContent : '');
    check('(2) Warga 1/3: label progres "1 dari 3 langkah selesai"', !!labelA, labelA || 'tidak ada');
    check('(2) Warga 1/3: bilah progres 33%', docA.querySelector('#starter-progress-fill')?.style.width === '33%', docA.querySelector('#starter-progress-fill')?.outerHTML || 'tidak ada');
    const closeBtn = docA.querySelector('[data-starter-close]');
    check('(2) Warga 1/3: tombol tutup ✕ ada + aria-label', !!closeBtn && closeBtn.textContent.trim() === '✕' && (closeBtn.getAttribute('aria-label') || '').includes('Sembunyikan'), closeBtn?.outerHTML || 'tidak ada');
    check('(2) Warga 1/3: baris parlemen #dash-parliament-note ada', !!docA.querySelector('#dash-parliament-note'), docA.querySelector('#dash-parliament-note')?.textContent?.slice(0, 60) || 'tidak ada');

    // (3) Klik ✕ → kartu hilang + flag tersimpan + route() tetap hilang.
    closeBtn?.click();
    await waitFor(() => !docA.querySelector('#dash-starter'));
    check('(3) Klik ✕: kartu hilang dari DOM', !docA.querySelector('#dash-starter'));
    check('(3) Klik ✕: flag localStorage parlementer_starter_hide=1',
      domA.window.localStorage.getItem('parlementer_starter_hide') === '1',
      `flag=${domA.window.localStorage.getItem('parlementer_starter_hide')}`);
    domA.window.route();
    await sleep(2000);
    check('(3) Setelah route(): kartu TETAP hilang (tutup manual persisten)', !docA.querySelector('#dash-starter'));

    // (4) Warga B 3/3 via DB: kartu TIDAK dirender, baris parlemen tetap ada.
    const jarB = makeJar(BASE);
    const rb = await api(jarB, '/api/auth/register', { email: 'domStB@test.local', password: 'rahasia123', username: 'warga_st_b' });
    check('Daftar warga_st_b (API)', rb.status === 200 && rb.data.ok, `status=${rb.status}`);
    const meB = await (await jarB('/api/me')).json();
    const citizenB = meB.citizen.id;
    const regionB = meB.citizen.region_id || meB.region?.id;
    const db = new DatabaseSync(DB_PATH);
    const partyB = db.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, created_at) VALUES ('Partai Tes Onboarding','TES','Konservatif',?,?, 'open', ?)").run(citizenB, regionB, Date.now()).lastInsertRowid;
    db.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)').run(partyB, citizenB, 'member', regionB, Date.now());
    db.prepare('UPDATE citizens SET shifts = 1, bread_today = 1, party_id = ? WHERE id = ?').run(partyB, citizenB);
    db.close();
    domB = await bootDom(BASE + '/#/dashboard', jarB);
    const docB = domB.window.document;
    await sleep(1000);
    check('(4) Warga 3/3: kartu #dash-starter TIDAK dirender', !docB.querySelector('#dash-starter'));
    check('(4) Warga 3/3: baris parlemen #dash-parliament-note tetap ada (info tidak hilang)', !!docB.querySelector('#dash-parliament-note'));

    // (5) Kasus tepi — B keluar partai (3/3 → 2/3): kartu MUNCUL LAGI.
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('UPDATE citizens SET party_id = NULL WHERE id = ?').run(citizenB);
    db2.prepare('DELETE FROM party_members WHERE citizen_id = ?').run(citizenB);
    db2.close();
    domB2 = await bootDom(BASE + '/#/dashboard', jarB);
    const docB2 = domB2.window.document;
    const labelB2 = await waitFor(() => (docB2.querySelector('#starter-progress-label')?.textContent || '').includes('2 dari 3 langkah selesai') ? docB2.querySelector('#starter-progress-label').textContent : '');
    check('(5) Keluar partai (2/3): kartu MUNCUL LAGI', !!docB2.querySelector('#dash-starter'), labelB2 || 'tidak ada');
    check('(5) Keluar partai (2/3): label "2 dari 3 langkah selesai"', !!labelB2, labelB2 || 'tidak ada');

    // (6) Tutup manual mengalahkan tercopotnya langkah: ✕ di 2/3, lalu
    // dibuat 3/3 lagi + route() → kartu TETAP hilang.
    docB2.querySelector('[data-starter-close]')?.click();
    await waitFor(() => !docB2.querySelector('#dash-starter'));
    check('(6) Klik ✕ di 2/3: kartu hilang', !docB2.querySelector('#dash-starter'));
    const db3 = new DatabaseSync(DB_PATH);
    db3.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)').run(partyB, citizenB, 'member', regionB, Date.now());
    db3.prepare('UPDATE citizens SET party_id = ? WHERE id = ?').run(partyB, citizenB);
    db3.close();
    domB2.window.route();
    await sleep(2000);
    check('(6) Dibuat 3/3 lagi + route(): kartu TETAP hilang (tutup manual menang)', !docB2.querySelector('#dash-starter'));

    // (7) Flag persisten antar sesi (preset localStorage): A baru 1/3 tapi
    // kartu tidak tampil sejak awal.
    domA2 = await bootDom(BASE + '/#/dashboard', jarA, { starterHide: true });
    check('(7) Preset flag: kartu tidak tampil sejak awal walau 1/3', !domA2.window.document.querySelector('#dash-starter'));

    // (8) Live-hide (skenario laporan bos): D 2/3 di render (kerja +
    // partai, roti hanya di inventaris) → inventaris termuat → 3/3 → kartu
    // langsung dihapus dari DOM.
    const jarD = makeJar(BASE);
    const rd = await api(jarD, '/api/auth/register', { email: 'domStD@test.local', password: 'rahasia123', username: 'warga_st_d' });
    check('Daftar warga_st_d (API)', rd.status === 200 && rd.data.ok, `status=${rd.status}`);
    const meD = await (await jarD('/api/me')).json();
    const citizenD = meD.citizen.id;
    const regionD = meD.citizen.region_id || meD.region?.id;
    const db4 = new DatabaseSync(DB_PATH);
    const partyD = db4.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, created_at) VALUES ('Partai Tes Live','TLV','Konservatif',?,?, 'open', ?)").run(citizenD, regionD, Date.now()).lastInsertRowid;
    db4.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)').run(partyD, citizenD, 'member', regionD, Date.now());
    db4.prepare('UPDATE citizens SET shifts = 1, party_id = ? WHERE id = ?').run(partyD, citizenD);
    db4.close();
    domD = await bootDom(BASE + '/#/dashboard', jarD);
    const docD = domD.window.document;
    const sawCardFirst = !!docD.querySelector('#dash-starter');
    await waitFor(() => !docD.querySelector('#dash-starter'));
    check('(8) Live-hide: kartu hilang setelah inventaris memuat roti (3/3)', !docD.querySelector('#dash-starter'), `kartu sempat terlihat saat render: ${sawCardFirst}`);

    // (9) Bahasa Inggris: judul + aria-label tombol tutup berbahasa Inggris.
    domEn = await bootDom(BASE + '/#/dashboard', jarA, { lang: 'en' });
    const docEn = domEn.window.document;
    // A sudah menutup manual di sesi ini, tapi domEn = window baru (flag
    // kosong) → kartu tampil lagi; yang dicek bahasa tampilannya.
    const starterEn = docEn.querySelector('#dash-starter');
    check('(9) EN: judul "START HERE — YOUR FIRST 3 STEPS"', !!starterEn && (starterEn.textContent || '').includes('START HERE — YOUR FIRST 3 STEPS'), starterEn?.textContent?.slice(0, 60) || 'tidak ada');
    const closeEn = docEn.querySelector('[data-starter-close]');
    check('(9) EN: aria-label tombol tutup "Hide starter card"', !!closeEn && (closeEn.getAttribute('aria-label') || '') === 'Hide starter card', closeEn?.outerHTML || 'tidak ada');
  } finally {
    try { domA?.window.close(); } catch {}
    try { domA2?.window.close(); } catch {}
    try { domB?.window.close(); } catch {}
    try { domB2?.window.close(); } catch {}
    try { domD?.window.close(); } catch {}
    try { domEn?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[onboarding-selesai-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[onboarding-selesai-dom] ERROR:', e); process.exitCode = 1; });
