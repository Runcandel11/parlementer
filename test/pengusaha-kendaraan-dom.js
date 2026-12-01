// Parlementer — tes DOM tab Pengusaha di Profil + menu Kendaraan
// (saran Vincent, v7.0.49; jsdom + server sungguhan):
//   (1) Halaman profil punya tab "Profil" | "Pengusaha (N)"; default
//       Profil aktif, tab Pengusaha tersembunyi.
//   (2) Klik tab Pengusaha → panel #profile-pengusaha tampil: perusahaan
//       yang dimiliki + catatan kerja (shift, total gaji).
//   (3) Menu drawer DUNIA punya item "Kendaraan" (#/vehicles).
//   (4) Halaman #/vehicles tanpa kendaraan: "Belum punya" mobil +
//       pesawat, stok bahan bakar 0, tombol ke Penegakan Hukum.
//   (5) Sesudah diberi mobil via DB: #/vehicles menampilkan "Dimiliki"
//       + "Lunas sampai" untuk mobil; pesawat tetap "Belum punya".
// Jalankan: flock /tmp/parl-test.lock node test/pengusaha-kendaraan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3544;
const DB_PATH = '/tmp/parlementer-pengusaha-kendaraan-dom.db';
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

  console.log('[pengusaha-kendaraan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pengusaha-kendaraan-test-secret', ADMIN_BOOTSTRAP_CODE: 'pengusaha-kendaraan-bootstrap' },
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
    let r = await api(jar, '/api/auth/register', { email: 'usaha@test.local', password: 'rahasia123', username: 'usaha_tes' });
    check('Daftar pemain usaha_tes (API)', r.status === 200 && r.data.ok);
    const me0 = (await api(jar, '/api/me', undefined, 'GET')).data;
    const cid = me0.citizen?.id;
    const homeRegion = me0.citizen?.home_region_id;
    check('Pemain terdaftar (citizen + wilayah asal)', !!cid && !!homeRegion, `citizen_id=${cid} home_region=${homeRegion}`);
    {
      // Tutorial dimatikan; satu perusahaan disisipkan langsung di DB
      // (mendirikan lewat API butuh bahan — isi panel yang dites sama).
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET tutorial_done = 1 WHERE id = ?').run(cid);
      db.prepare('INSERT INTO companies (owner_id, name, about, type, region_id, resource, level, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
        .run(cid, 'PT Tes Makmur', '', 'resource', homeRegion, 'Besi Mentah', Date.now());
      db.close();
    }

    dom = await bootDom(BASE + '/#/profile', jar);
    let { window } = dom;
    let { document } = window;
    const loaded = await waitFor(() => document.querySelector('#profile-tabs [data-ptab="pengusaha"]'), 'halaman profil termuat');
    check('Halaman Profil termuat (tab Pengusaha ada)', loaded);
    if (!loaded) { process.exitCode = 1; return; }

    // --- (1) Tab default Profil ---
    const tabProfil = document.querySelector('#profile-tabs [data-ptab="profil"]');
    const tabPengusaha = document.querySelector('#profile-tabs [data-ptab="pengusaha"]');
    check('Tab "Profil" ada', !!tabProfil);
    check('Tab "Pengusaha (1)" ada (1 perusahaan)', /Pengusaha\s*\(1\)/.test(tabPengusaha?.textContent || ''), `label=${(tabPengusaha?.textContent || '').trim()}`);
    check('Default: tab Profil aktif', tabProfil?.classList.contains('active'));
    check('Default: konten Profil tampil, Pengusaha tersembunyi',
      !document.querySelector('#profile-tab-profil')?.hidden && document.querySelector('#profile-tab-pengusaha')?.hidden === true);
    check('Panel lama CATATAN KERJA sudah pindah (tidak ada di tab Profil)',
      !(document.querySelector('#profile-tab-profil')?.textContent || '').includes('Shift dikerjakan'));

    // --- (2) Klik tab Pengusaha ---
    tabPengusaha.click();
    await sleep(300);
    const pengusaha = document.querySelector('#profile-pengusaha');
    check('Klik tab Pengusaha: tab jadi aktif', tabPengusaha.classList.contains('active'));
    check('Klik tab Pengusaha: konten tampil', document.querySelector('#profile-tab-pengusaha')?.hidden === false);
    check('Tab Pengusaha: perusahaan "PT Tes Makmur" tampil', (pengusaha?.textContent || '').includes('PT Tes Makmur'));
    check('Tab Pengusaha: "Shift dikerjakan" tampil', (pengusaha?.textContent || '').includes('Shift dikerjakan'));
    check('Tab Pengusaha: tombol "Lihat Perusahaanku" ada', !!document.querySelector('#profile-pengusaha [data-goto="#/companies"]'));
    check('Tab Pengusaha: tombol "Cari Pekerjaan" ada', !!document.querySelector('#profile-pengusaha [data-goto="#/jobs"]'));

    // Kembali ke Profil.
    tabProfil.click();
    await sleep(300);
    check('Kembali ke Profil: konten Profil tampil lagi', document.querySelector('#profile-tab-profil')?.hidden === false);

    // --- (3) Menu drawer Kendaraan ---
    const navVehicles = document.querySelector('#drawer-nav [data-route="vehicles"]');
    check('Menu drawer: item "Kendaraan" ada', !!navVehicles, `teks=${(navVehicles?.textContent || '').trim()}`);
    check('Menu drawer: item Kendaraan di grup DUNIA', !!navVehicles?.closest('.nav-grid')?.previousElementSibling
      && /DUNIA/.test(navVehicles.closest('.nav-grid').previousElementSibling.textContent || ''));

    // --- (4) Halaman #/vehicles tanpa kendaraan ---
    window.location.hash = '#/vehicles';
    const onVehicles = await waitFor(() => (document.querySelector('#page h2')?.textContent || '').includes('KENDARAAN'), 'pindah ke #/vehicles');
    check('Pindah ke halaman Kendaraan', onVehicles);
    const vehText = document.querySelector('#page')?.textContent || '';
    check('#/vehicles: mobil "Belum punya"', /Mobil[\s\S]*Belum punya/.test(vehText));
    check('#/vehicles: pesawat "Belum punya"', /Pesawat[\s\S]*Belum punya/.test(vehText));
    check('#/vehicles: stok Bensin 0 unit', vehText.includes('Bensin (mobil)') && /0 unit/.test(vehText));
    check('#/vehicles: tombol ke Penegakan Hukum ada', !!document.querySelector('#page [data-goto="#/law"]'));

    // --- (5) Beri mobil via DB, muat ulang halaman ---
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET has_car = 1, car_tax_until = ? WHERE id = ?').run(Date.now() + 7 * 24 * 3600 * 1000, cid);
      db.close();
    }
    dom.window.close(); dom = null;
    dom = await bootDom(BASE + '/#/vehicles', jar);
    ({ window } = dom);
    ({ document } = window);
    const loaded2 = await waitFor(() => (document.querySelector('#page h2')?.textContent || '').includes('KENDARAAN'), 'halaman kendaraan termuat ulang');
    check('Muat ulang #/vehicles (sesudah diberi mobil)', loaded2);
    const vehText2 = document.querySelector('#page')?.textContent || '';
    check('#/vehicles: mobil "Dimiliki"', /Mobil[\s\S]*Dimiliki/.test(vehText2));
    check('#/vehicles: pajak mobil "Lunas sampai"', vehText2.includes('Lunas sampai'));
    check('#/vehicles: pesawat tetap "Belum punya"', /Pesawat[\s\S]*Belum punya/.test(vehText2));

    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[pengusaha-kendaraan-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[pengusaha-kendaraan-dom] ERROR:', e); process.exit(1); });
