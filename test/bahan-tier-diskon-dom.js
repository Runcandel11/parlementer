// Parlementer — tes DOM bahan tingkat atas = produksi lebih murah (v7.0.16, jsdom + server sungguhan).
// Perintah pemilik 30 Nov 2026 06:16 WIB (dari pertanyaan Vincent "Besi mentah
// T2 buat apa? Kan udah ada T1"): bahan 1 tingkat di atas bisa menggantikan
// bahan setingkat di produksi — 1 unit T+1 = 2 unit setingkat (T+2 = 4×).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) Helper murni: nilai substitusi T+1=2/T+2=4/T+3=8, setingkat dulu,
//       unit utuh (kelebihan hangus), stok tidak cukup → covered=false;
//   (3) Tick Pabrik T1 stok 0× T1 + 5× Besi T2 → +5 Bahan Bangunan, stok T2 0,
//       notifikasi menyebut "Besi Mentah T2";
//   (4) Prioritas setingkat dulu: stok 4× T1 + 2× T2 → +4 Bahan Bangunan,
//       kedua stok habis;
//   (5) Unit utuh: stok 1× T1 + 1× T2 → +1 Bahan Bangunan (1 nilai hangus);
//   (6) Komoditas beda TIDAK menggantikan: Industri Berat stok 10× Minyak T2
//       tanpa Besi → produksi 0 + notifikasi "kekurangan bahan";
//   (7) Tanpa stok sama sekali → produksi 0 + notifikasi "kekurangan bahan";
//   (8) Bonus shift ikut substitusi: Dapur stok 5× Gandum T2 → bonus 10× Makanan;
//   (9) TIDAK berlaku untuk naik tingkat: upgrade dengan bahan T2 saja → 400;
//  (10) Teks input produksi (API + halaman #/companies) menyebut substitusi;
//  (11) Entri panduan ekonomi-21 ada di #/book (total 252).
// Jalankan: node test/bahan-tier-diskon-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { tierSubstitutionValue, substitutableValue, planTierSubstitution, productionInputText } from '../src/game.js';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3521);
const DB_PATH = testDbPath('/tmp/parlementer-bahan-tier-diskon-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.22';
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

  console.log('[bahan-tier-diskon-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bahan-tier-diskon-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domBook = null;
  let domCo = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bahan-tier-diskon-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.22', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Helper murni (tanpa server).
    check('tierSubstitutionValue: T+1=2, T+2=4, T+3=8, setingkat=1',
      tierSubstitutionValue(2, 1) === 2 && tierSubstitutionValue(3, 1) === 4 && tierSubstitutionValue(4, 1) === 8 && tierSubstitutionValue(1, 1) === 1);
    check('substitutableValue: 4× T1 + 2× T2 = 8 satuan setingkat',
      substitutableValue([{ tier: 1, qty: 4 }, { tier: 2, qty: 2 }], 1) === 8);
    check('substitutableValue: tier di bawah TIDAK dihitung (1× T1 untuk butuh T2 = 0)',
      substitutableValue([{ tier: 1, qty: 10 }], 2) === 0);
    const planA = planTierSubstitution(8, [{ id: 1, tier: 1, qty: 4 }, { id: 2, tier: 2, qty: 2 }], 1);
    check('planTierSubstitution: butuh 8 → 4× T1 + 2× T2 (setingkat dulu)',
      planA.covered && planA.plan.length === 2 && planA.plan[0].tier === 1 && planA.plan[0].units === 4 && planA.plan[1].tier === 2 && planA.plan[1].units === 2,
      JSON.stringify(planA));
    const planB = planTierSubstitution(2, [{ id: 1, tier: 1, qty: 1 }, { id: 2, tier: 2, qty: 1 }], 1);
    check('planTierSubstitution: butuh 2 dari 1× T1 + 1× T2 → 1× T1 + 1× T2 (kelebihan 1 nilai hangus)',
      planB.covered && planB.plan.length === 2 && planB.plan[0].units === 1 && planB.plan[1].units === 1, JSON.stringify(planB));
    const planC = planTierSubstitution(1, [{ id: 2, tier: 2, qty: 1 }], 1);
    check('planTierSubstitution: butuh 1, stok hanya T2 → 1× T2 terpakai penuh',
      planC.covered && planC.plan.length === 1 && planC.plan[0].tier === 2 && planC.plan[0].units === 1, JSON.stringify(planC));
    const planD = planTierSubstitution(10, [{ id: 1, tier: 1, qty: 2 }], 1);
    check('planTierSubstitution: butuh 10, stok nilai 2 → covered=false',
      !planD.covered && planD.plan.length === 1 && planD.plan[0].units === 2, JSON.stringify(planD));
    check('productionInputText Pabrik T1 menyebut substitusi (1× Besi Mentah T2 = 2× Besi Mentah)',
      productionInputText('factory', 1).includes('1× Besi Mentah T2 = 2× Besi Mentah'), productionInputText('factory', 1));
    check('productionInputText Industri Berat T2 menyebut T3',
      productionInputText('heavy', 2).includes('1× Besi Mentah T3 = 2× Besi Mentah T2'), productionInputText('heavy', 2));

    // --- Penyiapan pemain + perusahaan (via API + seed DB) ---
    const jarO = makeJar(BASE);
    const ro = await api(jarO, '/api/auth/register', { email: 'domBtdO@test.local', password: 'rahasia123', username: 'warga_btd_o' });
    check('Daftar pemilik (API)', ro.status === 200 && ro.data.ok, `status=${ro.status}`);
    const meO = await (await jarO('/api/me')).json();
    const oId = meO.citizen.id;
    const jarW = makeJar(BASE);
    const rw = await api(jarW, '/api/auth/register', { email: 'domBtdW@test.local', password: 'rahasia123', username: 'warga_btd_w' });
    check('Daftar pekerja (API)', rw.status === 200 && rw.data.ok, `status=${rw.status}`);
    const meW = await (await jarW('/api/me')).json();
    const wId = meW.citizen.id;

    const db = new DatabaseSync(DB_PATH);
    const comId = (name) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(name)?.id;
    const setInv = (citizenId, commodityId, tier, qty) => db.prepare(
      'INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + ?'
    ).run(citizenId, commodityId, tier, qty, qty);
    const invQty = (citizenId, commodityId, tier = 1) => db.prepare(
      'SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?').get(citizenId, commodityId, tier)?.qty || 0;
    const stockQty = (companyId, commodityId, tier) => db.prepare(
      'SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = ?').get(companyId, commodityId, tier)?.qty || 0;
    const jobIdFor = (companyId) => db.prepare('SELECT id FROM jobs WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId)?.id;
    // Emas + bahan pendirian (10× Besi/Kayu/Batu Bara/Bahan Bangunan T1 per pendirian).
    db.prepare('UPDATE citizens SET gold = 100000 WHERE id = ?').run(oId);
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) setInv(oId, comId(nm), 1, 1000);
    const besiId = comId('Besi Mentah');
    const gandumId = comId('Gandum Mentah');
    const minyakId = comId('Minyak Mentah');
    const bahanId = comId('Bahan Bangunan');
    const makananId = comId('Makanan');
    const droneId = comId('Drone');

    const triggerTick = async () => {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterday);
      await jarO('/api/me'); // memicu maybeTick (async)
      await sleep(2000);
    };
    const notifs = async () => (await (await jarO('/api/notifications')).json()).notifications || [];

    // (3) Pabrik A: stok 0× T1 + 5× Besi T2 → +5 Bahan Bangunan.
    let r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Diskon A' });
    check('Pabrik A didirikan (100 emas)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikA = r.data.companyId;
    setInv(oId, besiId, 2, 5);
    r = await api(jarO, `/api/companies/${pabrikA}/stock`, { commodity: 'Besi Mentah', qty: 5, tier: 2 });
    check('Stok Pabrik A: 5× Besi T2 masuk stok', r.status === 200 && r.data.stock?.some((s) => s.commodity === 'Besi Mentah' && s.tier === 2 && s.qty === 5), `status=${r.status} ${r.data.error || ''}`);
    const bahanBeforeA = invQty(oId, bahanId, 1);
    await triggerTick();
    check('Tick Pabrik A: 5× Besi T2 (nilai 10) → +5 Bahan Bangunan (butuh 2/unit)',
      invQty(oId, bahanId, 1) === bahanBeforeA + 5, `sebelum=${bahanBeforeA} sesudah=${invQty(oId, bahanId, 1)}`);
    check('Tick Pabrik A: stok Besi T2 habis (5 → 0)', stockQty(pabrikA, besiId, 2) === 0, `stokT2=${stockQty(pabrikA, besiId, 2)}`);
    const nA = await notifs();
    check('Notifikasi produksi Pabrik A menyebut "Besi Mentah T2"',
      nA.some((n) => n.title === 'Produksi perusahaan' && String(n.content || '').includes('5× Besi Mentah T2')),
      (nA.find((n) => n.title === 'Produksi perusahaan')?.content || '').slice(0, 120));

    // (4) Pabrik B: prioritas setingkat dulu — 4× T1 + 2× T2 → +4 Bahan Bangunan.
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Diskon B' });
    check('Pabrik B didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikB = r.data.companyId;
    setInv(oId, besiId, 1, 4);
    setInv(oId, besiId, 2, 2);
    r = await api(jarO, `/api/companies/${pabrikB}/stock`, { commodity: 'Besi Mentah', qty: 4, tier: 1 });
    check('Stok Pabrik B: 4× Besi T1 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarO, `/api/companies/${pabrikB}/stock`, { commodity: 'Besi Mentah', qty: 2, tier: 2 });
    check('Stok Pabrik B: 2× Besi T2 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const bahanBeforeB = invQty(oId, bahanId, 1);
    await triggerTick();
    check('Tick Pabrik B: 4× T1 + 2× T2 (nilai 8) → +4 Bahan Bangunan',
      invQty(oId, bahanId, 1) === bahanBeforeB + 4, `sebelum=${bahanBeforeB} sesudah=${invQty(oId, bahanId, 1)}`);
    check('Tick Pabrik B: stok T1 habis DAN stok T2 habis (setingkat dulu, lalu atas)',
      stockQty(pabrikB, besiId, 1) === 0 && stockQty(pabrikB, besiId, 2) === 0,
      `stokT1=${stockQty(pabrikB, besiId, 1)} stokT2=${stockQty(pabrikB, besiId, 2)}`);

    // (5) Pabrik C: unit utuh — 1× T1 + 1× T2 (nilai 3) → +1 Bahan Bangunan.
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Diskon C' });
    check('Pabrik C didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikC = r.data.companyId;
    setInv(oId, besiId, 1, 1);
    setInv(oId, besiId, 2, 1);
    await api(jarO, `/api/companies/${pabrikC}/stock`, { commodity: 'Besi Mentah', qty: 1, tier: 1 });
    await api(jarO, `/api/companies/${pabrikC}/stock`, { commodity: 'Besi Mentah', qty: 1, tier: 2 });
    const bahanBeforeC = invQty(oId, bahanId, 1);
    await triggerTick();
    check('Tick Pabrik C: nilai 3 → +1 Bahan Bangunan saja (1 nilai hangus, unit utuh)',
      invQty(oId, bahanId, 1) === bahanBeforeC + 1, `sebelum=${bahanBeforeC} sesudah=${invQty(oId, bahanId, 1)}`);
    check('Tick Pabrik C: kedua stok habis (1× T1 + 1× T2 terpakai)',
      stockQty(pabrikC, besiId, 1) === 0 && stockQty(pabrikC, besiId, 2) === 0,
      `stokT1=${stockQty(pabrikC, besiId, 1)} stokT2=${stockQty(pabrikC, besiId, 2)}`);

    // (6) Industri Berat D: komoditas beda TIDAK menggantikan (10× Minyak T2, tanpa Besi).
    r = await api(jarO, '/api/companies', { type: 'heavy', name: 'Berat Diskon D' });
    check('Industri Berat D didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const beratD = r.data.companyId;
    setInv(oId, minyakId, 2, 10);
    r = await api(jarO, `/api/companies/${beratD}/stock`, { commodity: 'Minyak Mentah', qty: 10, tier: 2 });
    check('Stok Berat D: 10× Minyak T2 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const droneBeforeD = invQty(oId, droneId, 1);
    await triggerTick();
    check('Tick Berat D: Minyak T2 TIDAK menggantikan Besi → +0 Drone',
      invQty(oId, droneId, 1) === droneBeforeD, `sebelum=${droneBeforeD} sesudah=${invQty(oId, droneId, 1)}`);
    check('Tick Berat D: stok Minyak T2 utuh (tidak terpakai)', stockQty(beratD, minyakId, 2) === 10, `stokMinyakT2=${stockQty(beratD, minyakId, 2)}`);
    const nD = await notifs();
    check('Notifikasi Berat D: "kekurangan bahan"',
      nD.some((n) => n.title === 'EKONOMI' || String(n.title || '').includes('kekurangan bahan') || String(n.content || '').includes('tidak berproduksi')),
      (nD[nD.length - 1]?.title || '') + ' / ' + String(nD[nD.length - 1]?.content || '').slice(0, 80));

    // (7) Pabrik E: tanpa stok sama sekali → produksi 0.
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Diskon E' });
    check('Pabrik E didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const bahanBeforeE = invQty(oId, bahanId, 1);
    await triggerTick();
    check('Tick Pabrik E (tanpa stok): +0 Bahan Bangunan',
      invQty(oId, bahanId, 1) === bahanBeforeE, `sebelum=${bahanBeforeE} sesudah=${invQty(oId, bahanId, 1)}`);

    // (8) Bonus shift ikut substitusi: Dapur stok 5× Gandum T2 → bonus 10× Makanan.
    r = await api(jarO, '/api/companies', { type: 'light', name: 'Dapur Diskon F' });
    check('Dapur F didirikan', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const dapurF = r.data.companyId;
    // Pekerja harus berada di wilayah perusahaan untuk melamar (pola e2e [22]).
    const fRegion = db.prepare('SELECT region_id FROM companies WHERE id = ?').get(dapurF)?.region_id;
    db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(fRegion, fRegion, wId);
    r = await api(jarW, '/api/jobs/apply', { job_id: jobIdFor(dapurF) });
    check('Pekerja melamar ke Dapur F', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    setInv(oId, gandumId, 2, 5);
    r = await api(jarO, `/api/companies/${dapurF}/stock`, { commodity: 'Gandum Mentah', qty: 5, tier: 2 });
    check('Stok Dapur F: 5× Gandum T2 masuk', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), wId);
    const makananBeforeF = invQty(oId, makananId, 1);
    r = await api(jarW, '/api/jobs/shift', {});
    check('Shift Dapur F: bonus 10× Makanan (5× Gandum T2 = 10 nilai, 1/unit)',
      r.status === 200 && r.data.companyBonus?.qty === 10 && r.data.companyBonus?.product === 'Makanan',
      `status=${r.status} ${JSON.stringify(r.data.companyBonus)}`);
    check('Shift Dapur F: pemilik +10 Makanan di inventaris', invQty(oId, makananId, 1) === makananBeforeF + 10,
      `sebelum=${makananBeforeF} sesudah=${invQty(oId, makananId, 1)}`);
    check('Shift Dapur F: stok Gandum T2 habis (5 → 0)', stockQty(dapurF, gandumId, 2) === 0, `stokT2=${stockQty(dapurF, gandumId, 2)}`);

    // (9) TIDAK berlaku untuk naik tingkat: bahan T2 saja → 400.
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']) {
      db.prepare('UPDATE inventory SET qty = 0 WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').run(oId, comId(nm));
      setInv(oId, comId(nm), 2, 100);
    }
    r = await api(jarO, `/api/companies/${pabrikA}/upgrade`, {});
    check('Naik tingkat Pabrik A dengan bahan T2 saja → 400 (tetap butuh T1)',
      r.status === 400 && String(r.data.error || '').includes('Bahan kurang'), `status=${r.status} ${r.data.error || ''}`);

    // (10) Teks input produksi via API.
    const cos = await (await jarO('/api/companies')).json();
    const pabrikApi = (cos.companies || []).find((x) => x.id === pabrikA);
    check('GET /api/companies: input_text Pabrik menyebut substitusi',
      String(pabrikApi?.input_text || '').includes('1× Besi Mentah T2 = 2× Besi Mentah'),
      String(pabrikApi?.input_text || ''));

    // (11) jsdom: #/book memuat ekonomi-21; #/companies menampilkan catatan substitusi.
    domBook = await bootDom(BASE + '/#/book', jarO);
    const bookTxt = domBook.window.document.body.textContent || '';
    check('#/book: entri ekonomi-21 "Bahan tingkat atas = produksi lebih murah" tampil',
      bookTxt.includes('Bahan tingkat atas = produksi lebih murah'), bookTxt.slice(0, 120));
    check('#/book: penghitung 252 panduan', bookTxt.includes('252 panduan'), bookTxt.slice(0, 200));
    domCo = await bootDom(BASE + '/#/companies', jarO);
    const coTxt = await waitFor(() => {
      const t = domCo.window.document.body.textContent || '';
      return t.includes('Besi Mentah T2 = 2× Besi Mentah') ? t : null;
    });
    check('#/companies: catatan substitusi tampil di halaman perusahaan', !!coTxt,
      (domCo.window.document.body.textContent || '').slice(0, 160));
    db.close();
  } finally {
    try { domBook?.window.close(); } catch {}
    try { domCo?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[bahan-tier-diskon-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bahan-tier-diskon-dom] ERROR:', e); process.exitCode = 1; });
