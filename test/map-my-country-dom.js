// Parlementer — tes DOM "Sorot Negaraku" di peta besar (v8.0.46, poles Lane 4).
// Membuktikan (di jsdom + server sungguhan):
//   (1) TOMBOL: tombol "★ Negaraku" (#map-highlight-mine) ada di panel
//       Lapisan Peta; aktif (tidak disabled) bila pemain berkewarganegaraan,
//       nonaktif bila pemain belum bernegara.
//   (2) TANDA: wilayah negara pemain (kewarganegaraan = ME.country, dari
//       home_region_id) memakai kelas .my-country di .map-region-g;
//       label nama negaraku juga .my-country + data-country-id;
//       wilayah + label negara lain TANPA kelas itu.
//   (3) SOROT: klik tombol menambah kelas .map-hl-mine di #big-map-wrap +
//       .active di tombol; klik lagi melepas keduanya (pola lapisan lain).
//   (4) CSS: aturan sorot ada di style.css (redupkan bukan-negaraku,
//       garis emas wilayah negaraku, redupkan label negara lain,
//       tombol nonaktif meredup).
//   (5) VERSI: /api/world melaporkan EXPECTED_VERSION.
// Jalankan: node test/map-my-country-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3471);
const DB_PATH = testDbPath('/tmp/parlementer-map-my-country-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.55';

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

  console.log('[map-my-country-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'map-my-country-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { console.log('[map-my-country-dom] server tidak menyala'); process.exitCode = 1; return; }

    const r0 = await fetch(BASE + '/api/world');
    const w0 = await r0.json().catch(() => ({}));
    check('API /api/world: versi ' + EXPECTED_VERSION, w0.version === EXPECTED_VERSION, `version=${w0.version}`);

    // --- Pemain A: berkewarganegaraan (Kepri + Jakarta = Nusantara Raya) ---
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domNegaraku@test.local', password: 'rahasia123', username: 'warga_negaraku' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    // Paksa spawn = Kepulauan Riau (id 1) supaya deterministik — pola
    // yang sama seperti map-dom.js (register acak bisa jatuh di Jakarta).
    let myCountryId = 0;
    let otherCountryId = 0;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare("UPDATE citizens SET region_id = 1, home_region_id = 1 WHERE user_id = (SELECT id FROM users WHERE username = 'warga_negaraku')").run();
      const aId = db.prepare("SELECT id FROM users WHERE username = 'warga_negaraku'").get().id;
      const ins = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital) VALUES ('Nusantara Raya','Konservatisme','presidensial',?, 'Jakarta')").run(aId);
      myCountryId = Number(ins.lastInsertRowid);
      db.prepare("UPDATE regions SET country_id = ? WHERE name IN ('Kepulauan Riau','Jakarta')").run(myCountryId);
      const ins2 = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital) VALUES ('Sumatera Bersatu','Konservatisme','presidensial',?, 'Medan')").run(aId);
      otherCountryId = Number(ins2.lastInsertRowid);
      db.prepare("UPDATE regions SET country_id = ? WHERE name IN ('Sumatera Utara','Aceh')").run(otherCountryId);
      db.close();
    }
    check('Negara pemain A dibuat (DB)', myCountryId > 0 && otherCountryId > 0 && myCountryId !== otherCountryId, `milikku=${myCountryId} lain=${otherCountryId}`);

    // --- (1)(2) TOMBOL + TANDA: 2 wilayah .my-country, label ikut ---
    dom = await bootDom(BASE + '/#/map', jarA);
    const { window } = dom;
    const { document } = window;
    for (let i = 0; i < 30 && !document.querySelector('#big-map'); i++) await sleep(200);
    check('Peta: SVG #big-map tampil', !!document.querySelector('#big-map'));
    const btn = document.querySelector('#map-highlight-mine');
    check('Sorot: tombol #map-highlight-mine ada', !!btn);
    check('Sorot: label tombol "Negaraku"', !!btn && (btn.textContent || '').includes('Negaraku'), btn?.textContent?.trim());
    check('Sorot: tombol AKTIF untuk pemain bernegara (tidak disabled)', !!btn && btn.disabled === false);
    check('Sorot: tombol ada di panel Lapisan Peta', !!btn?.closest('.map-layers'));
    const mineGroups = [...document.querySelectorAll('.map-region-g.my-country')];
    check('Sorot: tepat 2 wilayah negaraku (.my-country)', mineGroups.length === 2, `n=${mineGroups.length}`);
    const mineNames = mineGroups.map((g) => (g.dataset.name || '').toLowerCase());
    check('Sorot: wilayah negaraku = Kepri + Jakarta', mineNames.includes('kepulauan riau') && mineNames.includes('jakarta'), mineNames.join(','));
    const otherGroups = [...document.querySelectorAll('.map-region-g')].filter((g) => !g.classList.contains('my-country'));
    check('Sorot: 15 wilayah lain TANPA .my-country', otherGroups.length === 15, `n=${otherGroups.length}`);
    const myLabel = [...document.querySelectorAll('.map-country-label')].find((t) => (t.textContent || '').includes('NUSANTARA RAYA'));
    check('Sorot: label NUSANTARA RAYA tampil', !!myLabel, myLabel?.textContent?.trim());
    check('Sorot: label negaraku kelas .my-country', !!myLabel && myLabel.classList.contains('my-country'));
    check('Sorot: label negaraku data-country-id = id negaraku', !!myLabel && Number(myLabel.dataset.countryId) === myCountryId, `data-country-id=${myLabel?.dataset.countryId}`);
    const otherLabel = [...document.querySelectorAll('.map-country-label')].find((t) => (t.textContent || '').includes('SUMATERA BERSATU'));
    check('Sorot: label negara lain tampil', !!otherLabel, otherLabel?.textContent?.trim());
    check('Sorot: label negara lain TANPA .my-country', !!otherLabel && !otherLabel.classList.contains('my-country'));

    // --- (3) SOROT: klik nyala, klik lagi mati ---
    const wrap = document.querySelector('#big-map-wrap');
    check('Sorot: wadah #big-map-wrap ada', !!wrap);
    check('Sorot: sebelum klik, wadah TANPA .map-hl-mine', !!wrap && !wrap.classList.contains('map-hl-mine'));
    btn.click();
    check('Sorot: klik 1× → wadah .map-hl-mine', wrap.classList.contains('map-hl-mine'));
    check('Sorot: klik 1× → tombol .active', btn.classList.contains('active'));
    btn.click();
    check('Sorot: klik 2× → wadah TANPA .map-hl-mine', !wrap.classList.contains('map-hl-mine'));
    check('Sorot: klik 2× → tombol TANPA .active', !btn.classList.contains('active'));

    // --- (4) CSS ---
    const css = fs.readFileSync(ROOT + 'public/css/style.css', 'utf8');
    check('Sorot: CSS meredupkan wilayah bukan-negaraku', /\.big-map-wrap\.map-hl-mine \.map-region-g:not\(\.my-country\) \{[^}]*opacity: \.3/.test(css));
    check('Sorot: CSS garis emas wilayah negaraku', /\.big-map-wrap\.map-hl-mine \.map-region-g\.my-country \.map-region \{[^}]*stroke: var\(--gold-bright\)/.test(css));
    check('Sorot: CSS meredupkan label negara lain', /\.big-map-wrap\.map-hl-mine \.map-country-label:not\(\.my-country\) \{[^}]*opacity: \.3/.test(css));
    check('Sorot: CSS tombol nonaktif meredup', /\.map-layers button:disabled \{[^}]*opacity: \.45/.test(css));
    dom.window.close();
    dom = null;

    // --- Pemain B: belum bernegara — tombol nonaktif, tanpa .my-country ---
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'domTanpaNegara@test.local', password: 'rahasia123', username: 'warga_tanpa_negara' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    {
      const db = new DatabaseSync(DB_PATH);
      // Bali masih bebas (bukan wilayah kedua negara di atas).
      db.prepare("UPDATE citizens SET region_id = (SELECT id FROM regions WHERE name = 'Bali'), home_region_id = (SELECT id FROM regions WHERE name = 'Bali') WHERE user_id = (SELECT id FROM users WHERE username = 'warga_tanpa_negara')").run();
      db.close();
    }
    dom = await bootDom(BASE + '/#/map', jarB);
    const docB = dom.window.document;
    for (let i = 0; i < 30 && !docB.querySelector('#big-map'); i++) await sleep(200);
    const btnB = docB.querySelector('#map-highlight-mine');
    check('Tanpa negara: tombol #map-highlight-mine tetap ada', !!btnB);
    check('Tanpa negara: tombol NONAKTIF (disabled)', !!btnB && btnB.disabled === true);
    check('Tanpa negara: tombol punya penjelasan (title)', !!btnB && (btnB.getAttribute('title') || '').includes('belum berkewarganegaraan'), btnB?.getAttribute('title') || '');
    check('Tanpa negara: TIDAK ada wilayah .my-country', docB.querySelectorAll('.map-region-g.my-country').length === 0, `n=${docB.querySelectorAll('.map-region-g.my-country').length}`);
    check('Tanpa negara: label negara lain tetap tampil (2 label)', docB.querySelectorAll('.map-country-label').length === 2, `n=${docB.querySelectorAll('.map-country-label').length}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[map-my-country-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
