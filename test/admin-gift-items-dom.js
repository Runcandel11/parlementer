// Parlementer — tes DOM hadiah admin: Bahan Bangunan + Elektronik (bug #99).
// Penyebab: GRANT_ITEMS di src/api-admin.js + dua dropdown barang di
// public/js/app.js (beri barang tunggal + hadiah massal) masih berisi
// 10 barang lama — 'Bahan Bangunan' (v7.0.93) dan 'Elektronik' (v7.0.95)
// tidak ada, jadi admin tidak bisa memberikannya (400) dan barangnya
// tidak muncul di pilihan.
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: POST /api/admin/item memberi 5× Bahan Bangunan T1 + 7×
//       Elektronik T1 ke satu pemain (200) dan masuk inventarisnya;
//   (2) API: POST /api/admin/gift-all kind=item memberi 3× Bahan
//       Bangunan + 2× Elektronik ke SEMUA pemain (200);
//   (3) Non-admin tidak bisa memberi barang (403);
//   (4) PANEL ADMIN: kedua dropdown barang menampilkan opsi
//       'Bahan Bangunan' dan 'Elektronik'.
// Jalankan: scripts/test-lane.sh node test/admin-gift-items-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-admin-gift-items-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.31';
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[admin-gift-items-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'admin-gift-items-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'admin-gift-items-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarB = makeJar();
    const jarADM = makeJar();
    let r = await api(jarB, '/api/auth/register', { email: 'gi_b@test.local', password: 'rahasia123', username: 'warga_gi_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/auth/register', { email: 'gi_admin@test.local', password: 'rahasia123', username: 'admin_gi', admin_code: 'admin-gift-items-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/me');
    check('Akun bootstrap menjadi admin', r.data.user.is_admin === true, `is_admin=${r.data.user.is_admin}`);
    r = await api(jarB, '/api/me');
    const userIdB = r.data.user.id;
    check('Pemain B punya user_id', Number.isInteger(userIdB), `id=${userIdB}`);

    r = await api(jarADM, '/api/world');
    check('API /api/world: versi 8.0.31', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) Beri barang tunggal: Bahan Bangunan + Elektronik ---
    r = await api(jarADM, '/api/admin/item', { user_id: userIdB, commodity: 'Bahan Bangunan', tier: 1, qty: 5 });
    check('Admin: beri 5× Bahan Bangunan T1 (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarB, '/api/inventory');
    const bb = r.data.items.find((i) => i.name === 'Bahan Bangunan');
    check('Inventaris B: 5× Bahan Bangunan T1', bb && bb.qty === 5, `qty=${bb?.qty}`);
    r = await api(jarADM, '/api/admin/item', { user_id: userIdB, commodity: 'Elektronik', tier: 1, qty: 7 });
    check('Admin: beri 7× Elektronik T1 (200)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarB, '/api/inventory');
    const el = r.data.items.find((i) => i.name === 'Elektronik');
    check('Inventaris B: 7× Elektronik T1', el && el.qty === 7, `qty=${el?.qty}`);

    // --- (2) Hadiah massal: Bahan Bangunan + Elektronik ---
    r = await api(jarADM, '/api/admin/gift-all', { kind: 'item', commodity: 'Bahan Bangunan', tier: 1, amount: 3 });
    check('Hadiah massal 3× Bahan Bangunan terkirim (2 penerima)', r.status === 200 && r.data.ok && r.data.recipients === 2, `status=${r.status} recipients=${r.data.recipients}`);
    r = await api(jarB, '/api/inventory');
    const bb2 = r.data.items.find((i) => i.name === 'Bahan Bangunan');
    check('Inventaris B: Bahan Bangunan jadi 8 (5+3)', bb2 && bb2.qty === 8, `qty=${bb2?.qty}`);
    r = await api(jarADM, '/api/admin/gift-all', { kind: 'item', commodity: 'Elektronik', tier: 1, amount: 2 });
    check('Hadiah massal 2× Elektronik terkirim (2 penerima)', r.status === 200 && r.data.ok && r.data.recipients === 2, `status=${r.status} recipients=${r.data.recipients}`);
    r = await api(jarB, '/api/inventory');
    const el2 = r.data.items.find((i) => i.name === 'Elektronik');
    check('Inventaris B: Elektronik jadi 9 (7+2)', el2 && el2.qty === 9, `qty=${el2?.qty}`);

    // --- (3) Non-admin tidak bisa memberi barang ---
    r = await api(jarB, '/api/admin/item', { user_id: userIdB, commodity: 'Bahan Bangunan', tier: 1, qty: 1 });
    check('Non-admin tidak bisa beri barang (403)', r.status === 403, `status=${r.status}`);

    // --- (4) DOM: kedua dropdown barang menampilkan opsi baru ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    const doc = dom.window.document;
    const singleSel = doc.querySelector('.adm-item');
    const singleOpts = singleSel ? [...singleSel.querySelectorAll('option')].map((o) => o.textContent.trim()) : [];
    check('Dropdown beri barang: opsi Bahan Bangunan ada', singleOpts.includes('Bahan Bangunan'), singleOpts.join(','));
    check('Dropdown beri barang: opsi Elektronik ada', singleOpts.includes('Elektronik'), singleOpts.join(','));
    dom.window.close(); dom = null;
    // Hadiah massal ada di tab sendiri (#/admin/gift-all).
    dom = await bootDom(BASE + '/#/admin/gift-all', jarADM);
    const doc2 = dom.window.document;
    const massSel = doc2.querySelector('#ga-commodity');
    const massOpts = massSel ? [...massSel.querySelectorAll('option')].map((o) => o.textContent.trim()) : [];
    check('Dropdown hadiah massal: opsi Bahan Bangunan ada', massOpts.includes('Bahan Bangunan'), massOpts.join(','));
    check('Dropdown hadiah massal: opsi Elektronik ada', massOpts.includes('Elektronik'), massOpts.join(','));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[admin-gift-items-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
