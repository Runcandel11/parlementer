// Parlementer — tes DOM indikator regenerasi energi (v8.0.21, Lane 3).
// Dihidupkan kembali dari v5.7.25 (29 Nov 2026, perintah bos 00:12 WIB)
// yang hilang saat reset 15 lane 5 Des 00:05 WIB — kini memakai laju
// server (regenPerMin dari /api/me), bukan angka 2 yang di-hardcode:
//   (1) Label "+2/mnt · penuh dalam ±X mnt" di blok ENERGI dashboard —
//       X = ceil((cap − energi) / laju), diverifikasi server: regen
//       +2/mnt (ENERGY_REGEN_PER_MIN, src/game.js) dan cap
//       100 + 5×(level−1) (energyCapFor; level 1 → 100, tanpa Premium/RS);
//   (2) Estimasi benar untuk beberapa nilai energi: 0 → ±50 mnt,
//       10 → ±45 mnt, 99 → ±1 mnt (ceil, bukan floor);
//   (3) Label hilang bila energi penuh — diganti "Penuh — gunakan untuk
//       bekerja" (teks lama yang sama, dipertahankan);
//   (4) Tooltip bilah energi HUD (#energy-num) memuat laju + estimasi;
//   (5) Popover REGENERASI ENERGI memuat baris "Penuh dalam ±X mnt";
//   (6) SATU toast "⚡ Energi penuh!" saat energi mencapai penuh selagi
//       dashboard terbuka — dan TIDAK muncul lagi pada refresh berikutnya.
//   (7) BARU v8.0.21: dengan RS Lapangan aktif, laju jadi 2,2/mnt dan
//       cap +10 (110) — label "+2,2/mnt · penuh dalam ±10 mnt" untuk
//       energi 90/110 (ceil(20/2,2) = 10); laju kembali 2,0 begitu RS
//       dicabut.
// Energi diubah lewat DB tes (node:sqlite, pola yang sama seperti e2e.js
// yang memundurkan travel_arrives_at) + energy_updated_at di-set ke
// sekarang supaya regen malas tidak menambah energi di tengah tes.
// Jalankan: node test/energy-regen-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3480);
const DB_PATH = testDbPath('/tmp/parlementer-energy-regen-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.30';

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

// Atur energi warga langsung di DB tes (jam regen ikut di-set ke sekarang
// supaya applyEnergyRegen tidak menambah energi sebelum dibaca; pecahan
// mili-energi di-nol-kan supaya tidak ada carry-over dari baca sebelumnya).
function setEnergy(citizenId, energy) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.prepare('UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = 0 WHERE id = ?')
      .run(energy, Date.now(), citizenId);
  } finally { db.close(); }
}
function dbRun(fn) {
  const db = new DatabaseSync(DB_PATH);
  try { return fn(db); } finally { db.close(); }
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[energy-regen-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'energy-regen-dom-test-secret' },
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
    if (!up) return;

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domRegen@test.local', password: 'rahasia123', username: 'warga_regen' });
    check('Daftar warga_regen (API)', r.status === 200 && r.data.ok);
    const me = await api(jar, '/api/me');
    const citizenId = me.data.citizen.id;
    check('Warga baru: energi 100/100 (cap level 1)', me.data.citizen.energy === 100 && me.data.citizen.energyCap === 100,
      `energy=${me.data.citizen.energy} cap=${me.data.citizen.energyCap}`);
    check('/api/me tanpa RS: regenPerMin 2', me.data.citizen.regenPerMin === 2, `regenPerMin=${me.data.citizen.regenPerMin}`);

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { document, Event } = dom.window;
    const label = () => document.querySelector('.energy-regen-label')?.textContent?.trim() || '';
    const hudTitle = () => document.querySelector('#energy-num')?.getAttribute('title') || '';
    const toastEl = () => document.querySelector('#toast');
    // Pemicu refreshMe deterministik: listener visibilitychange di app.js
    // memanggil refreshMe() saat tab terlihat (jsdom pretendToBeVisual:
    // document.hidden false). Lebih cepat + stabil daripada menunggu
    // interval polling 30 detik.
    const refresh = async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await sleep(900);
    };

    // (3) Penuh saat muat pertama: label penuh, tanpa toast.
    check('Dashboard penuh: label "Penuh — gunakan untuk bekerja"', label() === 'Penuh — gunakan untuk bekerja', `label=${label()}`);
    check('Dashboard penuh: label TIDAK memuat estimasi', !label().includes('penuh dalam'));
    check('Muat pertama dengan energi penuh: TIDAK ada toast', toastEl().hidden === true, `hidden=${toastEl().hidden} text=${toastEl().textContent}`);
    check('HUD penuh: tooltip "Penuh — gunakan untuk bekerja"', hudTitle() === 'Penuh — gunakan untuk bekerja', `title=${hudTitle()}`);

    // (1)+(2) Energi 0 → estimasi ±50 mnt.
    setEnergy(citizenId, 0);
    await refresh();
    check('Energi 0/100: label "+2/mnt · penuh dalam ±50 mnt"', label() === '+2/mnt · penuh dalam ±50 mnt', `label=${label()}`);
    check('Energi 0/100: tooltip HUD memuat estimasi', hudTitle().includes('±50 mnt'), `title=${hudTitle()}`);

    // Makan roti T1 lewat UI (+10 energi, paket awal berisi 3× Makanan T1):
    // label ikut bergerak 0 → 10 → ±45 mnt.
    let eatBtn = null;
    for (let i = 0; i < 10 && !eatBtn; i++) {
      eatBtn = document.querySelector('[data-eat="1"]:not([disabled])');
      if (!eatBtn) await sleep(400);
    }
    check('Kartu Makanan T1 tampil di dashboard', !!eatBtn);
    if (eatBtn) {
      eatBtn.click();
      await sleep(1200);
      check('Setelah makan 1 roti: label "penuh dalam ±45 mnt" (energi 10)', label() === '+2/mnt · penuh dalam ±45 mnt', `label=${label()}`);
    }

    // (2) Ujung ceil: 99/100 → ±1 mnt (bukan 0).
    setEnergy(citizenId, 99);
    await refresh();
    check('Energi 99/100: label "penuh dalam ±1 mnt" (ceil)', label() === '+2/mnt · penuh dalam ±1 mnt', `label=${label()}`);

    // (5) Popover memuat baris estimasi saat belum penuh.
    const energyBtn = document.querySelector('[data-popover="energy"]');
    check('Tombol blok ENERGI membuka popover', !!energyBtn);
    if (energyBtn) {
      energyBtn.click();
      await sleep(500);
      const pop = document.querySelector('#popover-root')?.textContent || '';
      check('Popover REGENERASI ENERGI tampil', pop.includes('REGENERASI ENERGI'));
      check('Popover memuat "Penuh dalam ±1 mnt"', pop.includes('Penuh dalam') && pop.includes('±1 mnt'), pop.slice(0, 120));
      document.querySelector('#popover-close')?.click();
      await sleep(300);
    }

    // (7) RS Lapangan aktif: laju 2,2/mnt, cap 110 — estimasi ikut laju.
    dbRun((db) => db.prepare('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?)').run(citizenId, 1, 'health', 1, Date.now() + 7 * 86400000, Date.now()));
    await refresh();
    const meRs = (await api(jar, '/api/me')).data;
    check('/api/me dengan RS: regenPerMin 2,2 + cap 110', meRs.citizen.regenPerMin === 2.2 && meRs.citizen.energyCap === 110,
      `regenPerMin=${meRs.citizen.regenPerMin} cap=${meRs.citizen.energyCap}`);
    setEnergy(citizenId, 90);
    await refresh();
    check('RS aktif, energi 90/110: label "+2,2/mnt · penuh dalam ±10 mnt"', label() === '+2,2/mnt · penuh dalam ±10 mnt', `label=${label()}`);
    if (energyBtn) {
      energyBtn.click();
      await sleep(500);
      const pop = document.querySelector('#popover-root')?.textContent || '';
      check('Popover dengan RS memuat "Penuh dalam ±10 mnt"', pop.includes('Penuh dalam') && pop.includes('±10 mnt'), pop.slice(0, 120));
      document.querySelector('#popover-close')?.click();
      await sleep(300);
    }

    // RS dicabut: laju kembali 2,0 — estimasi kembali mengikuti laju lama.
    dbRun((db) => db.prepare("DELETE FROM convoys WHERE citizen_id = ? AND building = 'health'").run(citizenId));
    setEnergy(citizenId, 99);
    await refresh();
    check('RS dicabut, energi 99/100: label kembali "+2/mnt · ±1 mnt"', label() === '+2/mnt · penuh dalam ±1 mnt', `label=${label()}`);

    // (6) Transisi 99 → 100 selagi dashboard terbuka: SATU toast penuh.
    setEnergy(citizenId, 100);
    await refresh();
    check('Energi penuh lagi: label kembali "Penuh — gunakan untuk bekerja"', label() === 'Penuh — gunakan untuk bekerja', `label=${label()}`);
    check('Toast "⚡ Energi penuh!" tampil saat mencapai penuh', toastEl().hidden === false && toastEl().textContent === '⚡ Energi penuh!',
      `hidden=${toastEl().hidden} text=${toastEl().textContent}`);

    // (6) Toast TIDAK terulang pada refresh berikutnya.
    await sleep(4000); // toast bersembunyi sendiri setelah 3,5 detik
    check('Toast bersembunyi sendiri setelah 3,5 detik', toastEl().hidden === true);
    await refresh();
    check('Refresh berikutnya: TIDAK ada toast penuh kedua', toastEl().hidden === true);
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[energy-regen-dom] ${passed} lolos, ${failed} gagal.`);
  process.exitCode = failed ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
