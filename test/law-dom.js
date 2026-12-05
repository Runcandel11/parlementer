// Parlementer — tes DOM Penegakan Hukum + Transportasi (v7.0.1, jsdom + server sungguhan).
// Membuktikan:
//   (1) Lowongan penegak hukum: 51 (17 wilayah × Polisi/KPK/Petugas Pajak),
//       salary_type 'state', level_min 5, gaji 55/70/60.
//   (2) Gate level: Level 1 melamar KPK ditolak; Level 5 diterima; shift
//       gaji negara masuk (tanpa negara pajak 0).
//   (3) Kendaraan: beli mobil 500 emas (kedua kali ditolak), beli pesawat
//       2000 emas; beli Bensin Rp10.000/unit + Pertamax Rp18.000/unit
//       + Avtur Rp23.315/unit (1 liter, harga dunia nyata 1 Nov 2026
//       — Kemenhub).
//   (4) Travel kendaraan: mobil satu pulau tanpa tiket (Bensin berkurang
//       sesuai 1 unit/5 menit); mobil lintas pulau ditolak; pesawat lintas
//       pulau tanpa tiket (Avtur berkurang); tanpa mobil ditolak; mobil
//       tanpa Bensin ditolak.
//   (5) Gate penegakan: warga biasa korupsi ditolak (403); bukan Polisi/KPK
//       mengajukan penangkapan ditolak (403); bukan Petugas Pajak mengajukan
//       penyitaan ditolak (403).
//   (6) DOM: halaman #/law memuat panel kendaraan + bahan bakar + tombol
//       beli; halaman #/jobs menampilkan lowongan hukum (⚖️ + 'Gaji negara').
//   (7) Statis: 10 entri panduan hukum-* (total panduan 250); kunci i18n
//       nav.law + law.* ada di id + en; ROUTES.law + data-travel-mode ada.
// Jalankan: node test/law-dom.js  (atau: npm run test:law-dom)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3516);
const DB_PATH = testDbPath('/tmp/parlementer-law-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.56';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const round2 = (n) => Math.round(n * 100) / 100;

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
  await sleep(2500);
  return dom;
}
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[law-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'law-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'law-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[law-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.56', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Lowongan penegak hukum ---
    const jar = makeJar(BASE);
    let r = await api(jar, '/api/auth/register', { email: 'warga_hukum@test.local', password: 'rahasia123', username: 'warga_hukum' });
    check('Daftar warga_hukum (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/tutorial/done', { via: 'test' });
    check('Tandai tutorial selesai (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/announcements/read', { all: true });
    check('Tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);
    const meId = (await jar('/api/me').then((x) => x.json())).citizen.id;
    const db = new DatabaseSync(DB_PATH);
    check('Skema 69: tabel corruption_acts + law_requests ada',
      db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('corruption_acts','law_requests')").get().n === 2);
    check('Skema 75: db_meta schema_version = 75',
      db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value === '75',      `schema_version=${db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value}`);
    r = await api(jar, '/api/jobs');
    const lawJobs = (r.data.jobs || []).filter((j) => j.kind === 'polisi' || j.kind === 'kpk' || j.kind === 'pajak');
    check('Ada 51 lowongan penegak hukum (17 wilayah × 3 peran)', lawJobs.length === 51, `ditemukan ${lawJobs.length}`);
    check('Semua lowongan hukum: salary_type state + level_min 5',
      lawJobs.every((j) => j.salary_type === 'state' && Number(j.level_min) === 5),
      `contoh=${JSON.stringify(lawJobs[0] && { kind: lawJobs[0].kind, salary_type: lawJobs[0].salary_type, level_min: lawJobs[0].level_min })}`);
    const salaries = Object.fromEntries(lawJobs.map((j) => [j.kind, j.salary]));
    check('Gaji hukum: Polisi 55, KPK 70, Pajak 60', salaries.polisi === 55 && salaries.kpk === 70 && salaries.pajak === 60, JSON.stringify(salaries));
    check('Lowongan hukum: company_id NULL (gaji negara, bukan perusahaan)',
      lawJobs.every((j) => j.company_id === null || j.company_id === undefined || j.company_id === 0));

    // --- (2) Gate level + lamar + shift gaji negara ---
    const myRegion = (await jar('/api/me').then((x) => x.json())).citizen.region_id;
    const kpkJob = lawJobs.find((j) => j.kind === 'kpk' && j.region_id === myRegion);
    check('Lowongan KPK ada di wilayah warga', !!kpkJob, `region=${myRegion}`);
    r = await api(jar, '/api/jobs/apply', { job_id: kpkJob.id });
    check('Level 1 melamar KPK DITOLAK (level_min 5)', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    db.prepare('UPDATE citizens SET level = 5, gold = 3000, usd = 100000 WHERE id = ?').run(meId);
    r = await api(jar, '/api/jobs/apply', { job_id: kpkJob.id });
    check('Level 5 melamar KPK DITERIMA', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jar, '/api/law/status');
    check('GET /api/law/status: jobKind kpk', r.data.jobKind === 'kpk', `jobKind=${r.data.jobKind}`);
    check('GET /api/law/status: belum punya kendaraan + belum dipenjara',
      r.data.hasCar === false && r.data.hasPlane === false && Number(r.data.jailedUntil || 0) === 0);
    const beforeUsd = db.prepare('SELECT usd FROM citizens WHERE id = ?').get(meId).usd;
    r = await api(jar, '/api/jobs/shift', {});
    check('Shift Agen KPK berhasil (gaji negara)', r.status === 200 && r.data.ok && Number(r.data.gross) > 0, `status=${r.status} gross=${r.data.gross}`);
    check('Shift gaji negara tanpa negara: pajak 0, net = gross', Number(r.data.tax) === 0 && Number(r.data.net) === Number(r.data.gross), `tax=${r.data.tax} net=${r.data.net} gross=${r.data.gross}`);
    // v7.0.48: respons shift negara membawa net acuan-USD; saldo DB
    // bertambah dalam unit lokal (net × 18300 ÷ kurs wilayah domisili).
    const rateLaw = db.prepare('SELECT exchange_rate FROM regions WHERE id = ?').get(db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(meId).home_region_id).exchange_rate;
    check('Shift gaji negara masuk saldo Rupiah', Math.abs(db.prepare('SELECT usd FROM citizens WHERE id = ?').get(meId).usd - (beforeUsd + Number(r.data.net) * 18300 / rateLaw)) < 0.01);

    // --- (3) Kendaraan + bahan bakar ---
    r = await api(jar, '/api/shop/car', {});
    check('Beli mobil 500 emas berhasil', r.status === 200 && r.data.ok && r.data.price === 500, `status=${r.status}`);
    check('Emas berkurang 500 setelah beli mobil', db.prepare('SELECT gold FROM citizens WHERE id = ?').get(meId).gold === 2500);
    r = await api(jar, '/api/shop/car', {});
    check('Beli mobil kedua DITOLAK', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'bensin', qty: 10 });
    check('Beli 10 Bensin = Rp100.000', r.status === 200 && r.data.ok && Math.abs(r.data.cost * 18300 - 100000) < 0.01, `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * 18300)})`);
    r = await api(jar, '/api/shop/plane', {});
    check('Beli pesawat 2000 emas berhasil', r.status === 200 && r.data.ok && r.data.price === 2000, `status=${r.status}`);
    r = await api(jar, '/api/shop/fuel', { kind: 'avtur', qty: 5 });
    check('Beli 5 Avtur = Rp116.575', r.status === 200 && r.data.ok && Math.abs(r.data.cost * 18300 - 116575) < 0.01, `cost=${r.data.cost} (≈Rp${Math.round(r.data.cost * 18300)})`);
    r = await api(jar, '/api/law/status');
    check('Status: punya mobil + pesawat, Bensin 10, Pertamax 0, Avtur 5',
      r.data.hasCar === true && r.data.hasPlane === true && r.data.bensin === 10 && r.data.pertamax === 0 && r.data.avtur === 5,
      `bensin=${r.data.bensin} pertamax=${r.data.pertamax} avtur=${r.data.avtur}`);
    r = await api(jar, '/api/me');
    check('/api/me: vehicles car+plane + stok bahan bakar',
      r.data.vehicles?.car === true && r.data.vehicles?.plane === true && r.data.vehicles?.bensin === 10 && r.data.vehicles?.avtur === 5,
      JSON.stringify(r.data.vehicles));

    // --- (4) Travel kendaraan ---
    // Pastikan warga di pulau dengan ≥2 wilayah (Jakarta/Jawa) supaya ada
    // tujuan satu pulau — spawn acak bisa di Bali/Kepri/Papua (pulau
    // sendiri, tanpa tetangga satu pulau). Pekerjaan KPK tetap melekat
    // (job_id tidak berubah saat pindah wilayah).
    const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
    db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(jakartaId, jakartaId, meId);
    const travelRegion = (await jar('/api/me').then((x) => x.json())).citizen.region_id;
    const regions = (await api(jar, '/api/regions')).data.regions || [];
    const myIsland = regions.find((x) => x.id === travelRegion)?.island;
    check('GET /api/regions: tiap wilayah punya island', regions.length === 17 && regions.every((x) => !!x.island), `island saya=${myIsland}`);
    const sameIsland = regions.find((x) => x.id !== travelRegion && x.island === myIsland);
    const otherIsland = regions.find((x) => x.island !== myIsland);
    check('Ada wilayah satu pulau + wilayah pulau lain', !!sameIsland && !!otherIsland, `sama=${sameIsland?.name} lain=${otherIsland?.name}`);
    const bensinBefore = db.prepare(`SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = 'Bensin')`).get(meId).n;
    r = await api(jar, '/api/regions/travel', { region_id: sameIsland.id, mode: 'mobil' });
    check('Travel MOBIL satu pulau TANPA tiket berhasil', r.status === 200 && r.data.ok && r.data.mode === 'mobil', `status=${r.status} ${r.data.error || ''}`);
    const fuelNeed = Math.max(1, Math.ceil(r.data.travelMinutes / 5));
    check('Travel mobil: Bensin terpakai = 1 unit/5 menit', r.data.fuelUsed?.name === 'Bensin' && r.data.fuelUsed?.qty === fuelNeed, `fuelUsed=${JSON.stringify(r.data.fuelUsed)} menit=${r.data.travelMinutes}`);
    check('Stok Bensin berkurang sesuai pemakaian',
      db.prepare(`SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = 'Bensin')`).get(meId).n === bensinBefore - fuelNeed);
    // Selesaikan perjalanan (set jam tiba ke masa lalu + baca /api/me).
    db.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meId);
    await jar('/api/me');
    check('Tiba di wilayah tujuan setelah jam tiba lewat',
      db.prepare('SELECT region_id FROM citizens WHERE id = ?').get(meId).region_id === sameIsland.id);
    r = await api(jar, '/api/regions/travel', { region_id: otherIsland.id, mode: 'mobil' });
    check('Travel MOBIL lintas pulau DITOLAK', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    const avturBefore = db.prepare(`SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = 'Avtur')`).get(meId).n;
    r = await api(jar, '/api/regions/travel', { region_id: otherIsland.id, mode: 'pesawat' });
    check('Travel PESAWAT lintas pulau TANPA tiket berhasil', r.status === 200 && r.data.ok && r.data.mode === 'pesawat', `status=${r.status} ${r.data.error || ''}`);
    check('Travel pesawat: Avtur terpakai = 1 unit/5 menit',
      r.data.fuelUsed?.name === 'Avtur' && r.data.fuelUsed?.qty === Math.max(1, Math.ceil(r.data.travelMinutes / 5)),
      `fuelUsed=${JSON.stringify(r.data.fuelUsed)}`);
    check('Stok Avtur berkurang sesuai pemakaian',
      db.prepare(`SELECT COALESCE(SUM(qty),0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = 'Avtur')`).get(meId).n === avturBefore - Math.max(1, Math.ceil(r.data.travelMinutes / 5)));
    db.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, meId);
    await jar('/api/me');
    // Tanpa mobil / tanpa Bensin.
    const jar2 = makeJar(BASE);
    r = await api(jar2, '/api/auth/register', { email: 'warga_tanpa_mobil@test.local', password: 'rahasia123', username: 'tanpa_mobil' });
    check('Daftar warga tanpa mobil (API)', r.status === 200 && r.data.ok);
    r = await api(jar2, '/api/regions/travel', { region_id: sameIsland.id, mode: 'mobil' });
    check('Tanpa mobil: travel mobil DITOLAK', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    const me2Id = (await jar2('/api/me').then((x) => x.json())).citizen.id;
    db.prepare('UPDATE citizens SET gold = 500 WHERE id = ?').run(me2Id);
    r = await api(jar2, '/api/shop/car', {});
    check('Warga kedua beli mobil (emas pas 500)', r.status === 200 && r.data.ok);
    // Pindah ke Jakarta supaya tujuan satu pulau tersedia (spawn acak bisa
    // di pulau tunggal) — penolakan harus karena Bensin 0, bukan pulau.
    db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(jakartaId, jakartaId, me2Id);
    const same2 = regions.find((x) => x.id !== jakartaId && x.island === 'Jawa');
    r = await api(jar2, '/api/regions/travel', { region_id: same2.id, mode: 'mobil' });
    check('Punya mobil tapi Bensin 0: travel mobil DITOLAK karena bensin', r.status === 400 && /Bensin/.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);

    // --- (5) Gate penegakan (tanpa admin, tanpa jabatan) ---
    r = await api(jar, '/api/law/corrupt', { amount_usd: 1000 });
    check('Bukan pejabat: korupsi DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jar, '/api/law/arrest', { target_id: me2Id, reason: 'Diduga korupsi kas negara' });
    check('Agen KPK mengajukan penangkapan (bukan Polisi tapi KPK boleh) — target beda negara: DITOLAK 400', r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    const jarADM = makeJar(BASE);
    r = await api(jarADM, '/api/auth/register', { email: 'admin@hukum.local', password: 'rahasia123', username: 'admin_hukum', admin_code: 'law-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    r = await api(jarADM, '/api/law/arrest', { target_id: me2Id, reason: 'Diduga korupsi kas negara' });
    check('Bukan Polisi/KPK (admin sekalipun): mengajukan penangkapan DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/law/seize', { target_id: me2Id, amount_usd: 1000, reason: 'Tunggakan pajak perusahaan' });
    check('Bukan Petugas Pajak: mengajukan penyitaan DITOLAK (403)', r.status === 403, `status=${r.status}`);
    r = await api(jar, '/api/law/requests');
    check('GET /api/law/requests: daftar pengajuan (kosong — belum ada yang lolos gate)', Array.isArray(r.data.requests) && r.data.requests.length === 0, `n=${r.data.requests?.length}`);
    r = await api(jarADM, '/api/admin/law/requests');
    check('Admin: antrean penegakan kosong', Array.isArray(r.data.requests) && r.data.requests.length === 0, `n=${r.data.requests?.length}`);

    // --- (6) DOM: halaman #/law + #/jobs ---
    const jar3 = makeJar(BASE);
    r = await api(jar3, '/api/auth/register', { email: 'warga_baru_hukum@test.local', password: 'rahasia123', username: 'warga_baru_hukum' });
    check('Daftar warga baru untuk DOM (API)', r.status === 200 && r.data.ok);
    await api(jar3, '/api/tutorial/done', { via: 'test' });
    await api(jar3, '/api/announcements/read', { all: true });
    const domLaw = track(await bootDom(BASE + '/#/law', jar3, BASE));
    check('Route #/law: hash jadi #/law', domLaw.window.location.hash === '#/law', `hash=${domLaw.window.location.hash}`);
    const lawTxt = pageText(domLaw);
    check('Halaman #/law: judul PENEGAKAN HUKUM', lawTxt.includes('PENEGAKAN HUKUM'), lawTxt.slice(0, 150));
    check('Halaman #/law: panel kendaraan + tombol beli mobil 500 emas', lawTxt.includes('Beli Mobil') && lawTxt.includes('500'), lawTxt.slice(0, 400));
    check('Halaman #/law: tombol beli pesawat 2000 emas', lawTxt.includes('Beli Pesawat') && lawTxt.includes('2000'));
    check('Halaman #/law: panel bahan bakar (Bensin/Avtur)', lawTxt.includes('Bensin') && lawTxt.includes('Avtur'));
    check('Halaman #/law: menyebut persetujuan admin', lawTxt.includes('admin'), lawTxt.slice(0, 300));
    const domJobs = track(await bootDom(BASE + '/#/jobs', jar3, BASE));
    const jobsTxt = pageText(domJobs);
    check('Halaman #/jobs: lowongan Polisi tampil', jobsTxt.includes('Polisi'), jobsTxt.slice(0, 300));
    check('Halaman #/jobs: lowongan Agen KPK tampil', jobsTxt.includes('Agen KPK'));
    check('Halaman #/jobs: lowongan Petugas Pajak tampil', jobsTxt.includes('Petugas Pajak'));
    check("Halaman #/jobs: label 'Gaji negara' untuk lowongan hukum", jobsTxt.includes('Gaji negara'));
    check('Halaman #/jobs: chip ⚖️ untuk lowongan hukum', jobsTxt.includes('⚖️'));

    // --- (7) Statis: panduan + i18n + route ---
    const guideSrc = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    const guideIds = guideSrc.match(/id: '[a-z]+-\d+'/g) || [];
    const hukumIds = guideIds.filter((x) => x.includes("'hukum-"));
    check('Panduan: 10 entri hukum-* (hukum-01..10)', hukumIds.length === 10, `ditemukan ${hukumIds.length}`);
    check('Panduan: total 259 entri (223 + 10 hukum + 1 hapus perusahaan + 1 freelance + 1 misi chat + 1 kronik overlay + 1 panduan kronik + 1 bahan tier diskon + 1 mata uang daerah + 1 pemilu wajib + 1 transfer bank + 1 pajak kendaraan + 1 KTP + 1 pilih tingkat produksi + 1 ekonomi-28 bank pemain v2 + 3 panduan baru v8.0.21: chat-gate, CAPTCHA, Sensus VALAS)', guideIds.length === 259, `total=${guideIds.length}`);
    const i18nSrc = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf8');
    check("i18n: kunci 'nav.law' ada di id + en", (i18nSrc.match(/'nav\.law'/g) || []).length >= 2);
    check("i18n: kunci 'law.title' + 'law.buyCar' + 'law.buyPlane' ada di id + en",
      (i18nSrc.match(/'law\.title'/g) || []).length >= 2 && (i18nSrc.match(/'law\.buyCar'/g) || []).length >= 2 && (i18nSrc.match(/'law\.buyPlane'/g) || []).length >= 2);
    const appSrc = fs.readFileSync(ROOT + 'public/js/app.js', 'utf8');
    check('app.js: ROUTES.law ada', appSrc.includes('ROUTES.law = async'));
    check('app.js: tombol travel kendaraan (data-travel-mode) ada', appSrc.includes('data-travel-mode'));
    check('app.js: menu drawer POLITIK berisi Penegakan Hukum', appSrc.includes("['law', 'nav.law', 'clipboard']"));
    const gameSrc = fs.readFileSync(ROOT + 'src/game.js', 'utf8');
    check('game.js: REGION_ISLAND + regionIslandOf ada', gameSrc.includes('REGION_ISLAND') && gameSrc.includes('regionIslandOf'));
    check('game.js: harga kendaraan + bahan bakar sesuai desain',
      gameSrc.includes('CAR_PRICE_GOLD = 500') && gameSrc.includes('PLANE_PRICE_GOLD = 2000')
      && gameSrc.includes('FUEL_BENSIN_PRICE_RP = 10000') && gameSrc.includes('FUEL_PERTAMAX_PRICE_RP = 18000')
      && gameSrc.includes('FUEL_AVTUR_PRICE_RP = 23315') && gameSrc.includes('PERTAMAX_SPEED_MULT = 0.75'));

    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[law-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[law-dom] ERROR:', e); process.exit(1); });
