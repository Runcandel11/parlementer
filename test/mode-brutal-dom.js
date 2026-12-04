// Parlementer — tes DOM Mode Brutal (v6.0.32).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 7.0.3;
//   (2) #/jobs: pemilih mode Normal / 🔥 Brutal ada di panel PEKERJAANMU,
//       lengkap dengan label "Beli dari ADMIN" + stok kaleng;
//   (3) klik 🔥 Brutal (Premium) → /api/me autoWork.mode = 'brutal' dan
//       status panel menampilkan "🔥 Brutal" + penghitung kaleng;
//   (4) #/inventory: label "Beli dari ADMIN — 0,10 emas/kaleng" +
//       tombol "BELI DARI ADMIN · 0,10 emas/kaleng" + stok semua tier;
//   (5) #/companies: selector produk Pabrik berisi 'Minuman Energi';
//   (6) guide-data.js: kerja-14 (mode brutal) + perusahaan-14
//       (pabrik minuman) ada.
// Jalankan: node test/mode-brutal-dom.js  (atau: npm run test:mode-brutal)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3502);
const DB_PATH = testDbPath('/tmp/parlementer-mode-brutal-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.28';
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

async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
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
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[mode-brutal-dom] Menyalakan server di port ' + PORT + ' ...');
  let server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'mode-brutal-dom-test-secret', AUTO_WORK_INTERVAL_MS: '500' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.28', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domBrutal@test.local', password: 'rahasia123', username: 'warga_brutal' });
    check('Daftar warga_brutal (API)', r.status === 200 && r.data.ok);
    let me = (await api(jar, '/api/me')).data;
    const db = new DatabaseSync(DB_PATH);
    db.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(Date.now() + 86400000, me.user.id);
    db.prepare('UPDATE citizens SET gold = 5000 WHERE id = ?').run(me.citizen.id);
    db.close();
    // Panel PEKERJAANMU (tempat pemilih mode) hanya tampil bila warga
    // sudah bekerja — lamar dulu ke lowongan ADMIN di wilayahnya.
    const jobs = (await api(jar, '/api/jobs')).data.jobs || [];
    const job = jobs.find((j) => j.region_id === me.citizen.region_id && j.is_admin === 1) || jobs.find((j) => j.region_id === me.citizen.region_id);
    const ap = await api(jar, '/api/jobs/apply', { job_id: job.id });
    check('Lamar pekerjaan ADMIN di wilayah sendiri (API)', ap.status === 200 && ap.data.ok, `status=${ap.status}`);

    // --- DOM: boot di #/jobs ---
    dom = await bootDom(BASE + '/#/jobs', jar, BASE);
    const { document } = dom.window;

    // (2) Pemilih mode di panel PEKERJAANMU.
    const btnNormal = document.querySelector('#btn-aw-normal');
    const btnBrutal = document.querySelector('#btn-aw-brutal');
    check('Panel PEKERJAANMU: tombol mode Normal ada', !!btnNormal, btnNormal?.textContent.trim());
    check('Panel PEKERJAANMU: tombol mode 🔥 Brutal ada', !!btnBrutal, btnBrutal?.textContent.trim());
    const jobsTxt = pageText(dom);
    check('Panel PEKERJAANMU: menyebut "Beli dari ADMIN"', jobsTxt.includes('Beli dari ADMIN'), jobsTxt.slice(0, 400));
    check('Panel PEKERJAANMU: menyebut stok kaleng pemain', jobsTxt.includes('kaleng'), jobsTxt.slice(0, 400));

    // (3) Klik 🔥 Brutal → mode brutal aktif + status menampilkan 🔥 Brutal.
    btnBrutal.click();
    await sleep(2000);
    me = (await api(jar, '/api/me')).data;
    check('Klik 🔥 Brutal: /api/me autoWork.mode = brutal', me.autoWork?.mode === 'brutal' && me.autoWork?.active === true, `mode=${me.autoWork?.mode} active=${me.autoWork?.active}`);
    const jobsTxt2 = pageText(dom);
    check('Status panel menampilkan "🔥 Brutal"', jobsTxt2.includes('🔥 Brutal'), jobsTxt2.slice(0, 400));
    // Penghitung kaleng hanya tampil bila runner sudah minum: beli 10
    // kaleng, turunkan energi ke 90, picu runner, lalu render ulang.
    const buy10 = await api(jar, '/api/shop/energy-drink', { qty: 10 });
    check('Beli 10 kaleng dari ADMIN (API)', buy10.status === 200 && buy10.data.qty === 10, `status=${buy10.status}`);
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('UPDATE citizens SET energy = 90, energy_updated_at = ? WHERE id = ?').run(Date.now(), me.citizen.id);
    db2.close();
    await sleep(700);
    await api(jar, '/api/me');
    await sleep(1500);
    // route() memakai ME yang di-cache — refresh dulu supaya penghitung
    // terbaru (di app asli refreshMe jalan tiap 30 detik).
    await dom.window.refreshMe();
    dom.window.route();
    await sleep(800);
    const jobsTxt3 = pageText(dom);
    check('Penghitung tampil setelah runner minum: "sudah diminum runner: 10 kaleng"', jobsTxt3.includes('sudah diminum runner: 10 kaleng'), jobsTxt3.slice(0, 600));

    // (4) Inventaris: label ADMIN + tombol beli.
    // Rombak v7.0.59: aksi minuman hidup di panel detail kartu Minuman
    // Energi (atau panel mandiri bila kaleng habis) — pilih dulu kartunya
    // bila ada, supaya panel detailnya tampil.
    dom.window.location.hash = '#/inventory';
    await sleep(1500);
    [...document.querySelectorAll('[data-inv]')].find((el) => el.textContent.includes('Minuman Energi'))?.click();
    await sleep(600);
    const invTxt = pageText(dom);
    check('Inventaris menyebut "Beli dari ADMIN — 0,10 emas/kaleng"', invTxt.includes('Beli dari ADMIN'), invTxt.slice(0, 500));
    const buyBtn = document.querySelector('#btn-drink-buy');
    check('Tombol beli minuman berlabel "BELI DARI ADMIN"', (buyBtn?.textContent || '').includes('BELI DARI ADMIN'), buyBtn?.textContent.trim());
    check('Inventaris menyebut minum tier terendah dulu', invTxt.includes('tier terendah'), invTxt.slice(0, 500));

    // (5) Pabrik: selector produk berisi Minuman Energi.
    // v6.0.31 (master, masuk setelah branch ini fork): mendirikan
    // perusahaan butuh bahan konstruksi 10× tiap bahan (Besi Mentah,
    // Kayu, Batu Bara, Bahan Bangunan) — siapkan dulu lewat DB seperti tes founding-tier.
    const db3 = new DatabaseSync(DB_PATH);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      const cid = db3.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
      if (cid) db3.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,20) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 20').run(me.citizen.id, cid);
    }
    db3.close();
    const fc = await api(jar, '/api/companies', { type: 'factory', name: 'Pabrik Brutal', resource: 'Bahan Bangunan' });
    check('Pabrik didirikan lewat API', fc.status === 200 && !!fc.data.companyId, `status=${fc.status}`);
    const coList = (await api(jar, '/api/companies')).data;
    check('GET /api/companies: factory_products berisi Minuman Energi', (coList.types?.find((t) => t.type === 'factory')?.factory_products || []).includes('Minuman Energi'), JSON.stringify(coList.types?.find((t) => t.type === 'factory')?.factory_products));
    dom.window.location.hash = '#/companies';
    await sleep(1500);
    const editBtn = document.querySelector(`[data-editco="${fc.data.companyId}"]`);
    check('Kartu PERUSAHAANKU punya tombol ✏️ EDIT', !!editBtn);
    editBtn.click();
    await sleep(1200);
    const sel = document.querySelector(`#co-resource-${fc.data.companyId}`);
    const opts = sel ? [...sel.querySelectorAll('option')].map((o) => o.textContent) : [];
    check('Selector produk Pabrik berisi "Minuman Energi"', opts.includes('Minuman Energi'), `opsi=${opts.join(', ')}`);

    // (6) Entri panduan baru ada di data mentah.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check('guide-data.js: entri kerja-14 (mode brutal) ada', gText.includes("id: 'kerja-14'") && gText.includes('Mode Brutal'), 'kerja-14');
    check('guide-data.js: entri perusahaan-14 (pabrik minuman) ada', gText.includes("id: 'perusahaan-14'") && gText.includes('Minuman Energi'), 'perusahaan-14');
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[mode-brutal-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
