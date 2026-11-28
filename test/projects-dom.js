// Parlementer — tes DOM v6.0.0: Proyek Nasional (Squad J).
// Membuktikan di UI (bukan cuma API):
//   (1) Halaman Negara (#/country): panel "PROYEK NASIONAL" tampil dengan
//       3 pilihan proyek + tombol MULAI PROYEK (pendiri); klik mulai ->
//       proyek muncul dengan status "Pengumpulan iuran".
//   (2) Iuran lewat UI (input emas + Rupiah) sampai target -> status
//       "Sedang dibangun"; setelah masa bangun dipercepat via DB, panel
//       menampilkan "Selesai" + efek proyek.
//   (3) Tick harian: Bendungan Raksasa yang selesai memberi +5 Makanan
//       ke inventaris tiap warga negara (pendiri 3 -> 8).
// Jalankan: node test/projects-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3485;
const DB_PATH = '/tmp/parlementer-projects-dom.db';
const EXPECTED_VERSION = '6.0.0';
const BASE = `http://127.0.0.1:${PORT}`;
// Kurs hardcode yang sama dengan klien (RP_PER_USD di public/js/app.js).
const RP_PER_USD = 18300;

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

  console.log('[projects-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'projects-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'projects-dom-bootstrap' },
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
    check('API /api/world: versi 6.0.0', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Pendiri negara (Level 10 + dana via DB) + warga kedua di ibu kota.
    const jarF = makeJar();
    let r = await api(jarF, '/api/auth/register', { email: 'pendiri-pj@test.local', password: 'rahasia123', username: 'pendiri_pj' });
    check('Daftar pendiri_pj (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const founder = (await api(jarF, '/api/me', undefined, 'GET')).data.citizen;
    const jarW = makeJar();
    r = await api(jarW, '/api/auth/register', { email: 'warga-pj@test.local', password: 'rahasia123', username: 'warga_pj' });
    check('Daftar warga_pj (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const warga = (await api(jarW, '/api/me', undefined, 'GET')).data.citizen;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 5000, usd = 300000 WHERE id = ?').run(founder.id);
      db.prepare('UPDATE citizens SET home_region_id = ?, gold = 5000, usd = 300000 WHERE id = ?').run(founder.home_region_id, warga.id);
      db.close();
    }
    r = await api(jarF, '/api/countries', { name: 'Negara PJ', ideology: 'Konservatisme', system: 'presidensial' });
    check('pendiri_pj mendirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);

    // --- (1) Panel Proyek Nasional di halaman Negara (pendiri) ---
    dom = await bootDom(BASE + '/#/country', jarF);
    let { window } = dom;
    let document = window.document;
    let txt = () => document.querySelector('#page')?.textContent || '';
    check('Negara: panel "PROYEK NASIONAL" tampil', txt().includes('PROYEK NASIONAL'), txt().slice(0, 300));
    check('Negara: 3 pilihan proyek tampil (Bendungan/Pusat Riset/Monumen)',
      txt().includes('Bendungan Raksasa') && txt().includes('Pusat Riset Nasional') && txt().includes('Monumen Nasional'));
    check('Negara: stat Prestise tampil (0)', txt().includes('Prestise'));
    const kindSel = document.querySelector('#project-kind');
    check('Negara: dropdown pilih proyek tampil', !!kindSel && kindSel.options.length === 3, `options=${kindSel?.options.length}`);
    const startBtn = document.querySelector('#btn-project-start');
    check('Negara: tombol MULAI PROYEK tampil untuk pendiri', !!startBtn);

    // --- (2) Mulai Pusat Riset lewat UI, iuran sampai target ---
    kindSel.value = 'research';
    startBtn.click();
    await sleep(1500);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah mulai: "Pusat Riset Nasional" + "Pengumpulan iuran" tampil',
      txt().includes('Pusat Riset Nasional') && txt().includes('Pengumpulan iuran'), txt().slice(0, 400));
    const goldInput = document.querySelector('#project-gold');
    const rpInput = document.querySelector('#project-rp');
    check('Setelah mulai: input iuran emas + Rupiah tampil', !!goldInput && !!rpInput);
    goldInput.value = '600';
    rpInput.value = String(60000 * RP_PER_USD);
    document.querySelector('#btn-project-contribute').click();
    await sleep(1500);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah iuran penuh: status "Sedang dibangun" tampil', txt().includes('Sedang dibangun'), txt().slice(0, 400));
    check('Setelah iuran penuh: progres 100% tampil', txt().includes('100%'));
    dom.window.close();

    // Percepat masa bangun via DB, buka lagi -> proyek selesai + efek tampil.
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare("UPDATE national_projects SET completes_at = ? WHERE status = 'building'").run(Date.now() - 1000);
      db.close();
    }
    dom = await bootDom(BASE + '/#/country', jarF);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Setelah masa bangun: "Selesai" + efek XP tampil',
      txt().includes('Selesai') && txt().includes('XP shift & latihan +10%'), txt().slice(0, 500));
    check('Setelah selesai: dropdown proyek tampil lagi (bisa mulai proyek berikut)', !!document.querySelector('#project-kind'));
    dom.window.close();

    // --- (3) Bendungan lewat UI + tick harian memberi +5 Makanan ---
    dom = await bootDom(BASE + '/#/country', jarF);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    document.querySelector('#project-kind').value = 'dam';
    document.querySelector('#btn-project-start').click();
    await sleep(1500);
    document.querySelector('#project-gold').value = '800';
    document.querySelector('#project-rp').value = String(80000 * RP_PER_USD);
    document.querySelector('#btn-project-contribute').click();
    await sleep(1500);
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Bendungan: iuran penuh -> "Sedang dibangun"', txt().includes('Sedang dibangun'));
    dom.window.close();
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare("UPDATE national_projects SET completes_at = ? WHERE status = 'building'").run(Date.now() - 1000);
      // Mundurkan tanggal tick supaya request berikut menjalankan tick harian.
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
      db.close();
    }
    // Picu tick (pola e2e §12: polling sampai hari bertambah, maks ~80 dtk).
    let day = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(2000);
      r = await api(jarF, '/api/world', undefined, 'GET');
      day = r.data.day;
      if (day === 2) break;
    }
    check('Tick berjalan: hari dunia 1 -> 2', day === 2, `day=${day}`);
    const invF = (await api(jarF, '/api/inventory', undefined, 'GET')).data.items;
    const foodF = invF.find((x) => x.name === 'Makanan' && x.tier === 1);
    check('Bendungan: pendiri menerima +5 Makanan dari tick (3 -> 8)', foodF?.qty === 8, `qty=${foodF?.qty}`);
    const invW = (await api(jarW, '/api/inventory', undefined, 'GET')).data.items;
    const foodW = invW.find((x) => x.name === 'Makanan' && x.tier === 1);
    check('Bendungan: warga kedua juga menerima +5 Makanan (3 -> 8)', foodW?.qty === 8, `qty=${foodW?.qty}`);
    dom = await bootDom(BASE + '/#/country', jarF);
    window = dom.window;
    document = window.document;
    txt = () => document.querySelector('#page')?.textContent || '';
    check('Negara: kedua proyek selesai tampil (Riset + Bendungan)',
      txt().includes('Pusat Riset Nasional') && txt().includes('Bendungan Raksasa'));
    dom.window.close();
    dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[projects-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[projects-dom] ERROR:', e); process.exit(1); });
