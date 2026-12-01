// Parlementer — tes DOM Statistik Negara (atas) + Statistik Provinsi
// (bawah) di halaman wilayah (saran Vincent, v7.0.49; jsdom + server
// sungguhan):
//   (1) GET /api/regions/:id mengembalikan countryStats { regions,
//       population } untuk wilayah bernegara.
//   (2) Panel #region-country-stats ada di ATAS halaman (sebelum panel
//       MATA UANG DAERAH) dan menampilkan nama + jumlah wilayah +
//       total warga + kas negara.
//   (3) Panel #region-province-stats ada di BAWAH halaman (panel terakhir,
//       setelah PEMBERONTAKAN) dan menampilkan demografi + skor kota.
// Jalankan: flock /tmp/parl-test.lock node test/statistik-wilayah-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3545;
const DB_PATH = '/tmp/parlementer-statistik-wilayah-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.49';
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
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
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

async function waitFor(fn, label, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch {}
    await sleep(200);
  }
  return false;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[statistik-wilayah-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'statistik-wilayah-test-secret', ADMIN_BOOTSTRAP_CODE: 'statistik-wilayah-bootstrap' },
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
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'statwil@test.local', password: 'rahasia123', username: 'stat_wil' });
    check('Daftar pemain stat_wil (API)', r.status === 200 && r.data.ok);
    const me0 = (await api(jar, '/api/me', undefined, 'GET')).data;
    const cid = me0.citizen?.id;
    const homeRegion = me0.citizen?.home_region_id;
    check('Pemain terdaftar (citizen + wilayah asal)', !!cid && !!homeRegion, `citizen_id=${cid} home_region=${homeRegion}`);
    {
      // Tutorial dimatikan; satu negara disisipkan di DB dan wilayah asal
      // pemain digabungkan ke negara itu supaya panel negara terisi.
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET tutorial_done = 1 WHERE id = ?').run(cid);
      const info = db.prepare(`INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export, admin_pay_mult, travel_tickets)
        VALUES (?, 'Konservatisme', 'presidensial', ?, 'Jakarta', '2026-12-01', 100, 5000000, 2, 1, 2, 2, 1, 1)`)
        .run('Negara Tes', cid);
      const countryId = Number(info.lastInsertRowid);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryId, homeRegion);
      db.close();
    }

    // --- (1) API mengembalikan countryStats ---
    const reg = (await api(jar, '/api/regions/' + homeRegion, undefined, 'GET')).data;
    check('API /api/regions/:id: country bernama "Negara Tes"', reg.region?.country_name === 'Negara Tes' || reg.country?.name === 'Negara Tes', `country=${reg.country?.name} country_name=${reg.region?.country_name}`);
    check('API /api/regions/:id: countryStats ada', !!reg.countryStats, `countryStats=${JSON.stringify(reg.countryStats)}`);
    check('API: countryStats.regions >= 1', Number(reg.countryStats?.regions) >= 1, `regions=${reg.countryStats?.regions}`);
    check('API: countryStats.population >= 1', Number(reg.countryStats?.population) >= 1, `population=${reg.countryStats?.population}`);
    const demoTotal = Number(reg.demographics?.total ?? 0);

    dom = await bootDom(BASE + '/#/regions/' + homeRegion, jar);
    const { window } = dom;
    const { document } = window;
    const loaded = await waitFor(() => document.querySelector('#region-country-stats'), 'halaman wilayah termuat');
    check('Halaman Wilayah termuat (panel negara ada)', loaded);
    if (!loaded) { process.exitCode = 1; return; }

    // --- (2) Panel negara di ATAS ---
    const countryPanel = document.querySelector('#region-country-stats');
    const countryText = countryPanel?.textContent || '';
    check('Panel negara: nama "Negara Tes" tampil', countryText.includes('Negara Tes'));
    check('Panel negara: "Jumlah wilayah" tampil', countryText.includes('Jumlah wilayah'));
    check('Panel negara: "Total warga negara" tampil', countryText.includes('Total warga negara'));
    check('Panel negara: "Kas negara" tampil (100 emas)', countryText.includes('Kas negara') && countryText.includes('100'));
    const pageChildren = [...document.querySelector('#page').children];
    const idxCountry = pageChildren.findIndex((el) => el.id === 'region-country-stats');
    const idxCurrency = pageChildren.findIndex((el) => el.textContent.includes('MATA UANG DAERAH'));
    check('Panel negara ADA DI ATAS (sebelum panel Mata Uang Daerah)', idxCountry >= 0 && idxCurrency > idxCountry, `idxNegara=${idxCountry} idxMataUang=${idxCurrency}`);

    // --- (3) Panel provinsi di BAWAH ---
    const provPanel = document.querySelector('#region-province-stats');
    check('Panel provinsi #region-province-stats ada', !!provPanel);
    const provText = provPanel?.textContent || '';
    check('Panel provinsi: "Warga" + total demografi tampil', provText.includes('Warga') && provText.includes(String(demoTotal)), `demoTotal=${demoTotal}`);
    check('Panel provinsi: "Skor Kota" tampil', provText.includes('Skor Kota'));
    check('Panel provinsi: "Kekuatan Militer" tampil', provText.includes('Kekuatan Militer'));
    check('Panel provinsi: "Level rata-rata" tampil', provText.includes('Level rata-rata'));
    const idxProv = pageChildren.findIndex((el) => el.id === 'region-province-stats');
    const idxRebel = pageChildren.findIndex((el) => el.textContent.includes('PEMBERONTAKAN'));
    check('Panel provinsi ADA DI BAWAH (setelah panel Pemberontakan)', idxProv > idxRebel, `idxProvinsi=${idxProv} idxPemberontakan=${idxRebel}`);
    check('Panel provinsi adalah panel TERAKHIR di halaman', idxProv === pageChildren.length - 1, `idxProvinsi=${idxProv} jumlahPanel=${pageChildren.length}`);

    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[statistik-wilayah-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[statistik-wilayah-dom] ERROR:', e); process.exit(1); });
