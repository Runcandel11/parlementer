// Parlementer — tes DOM Pendidikan Kota (v6.0.14).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Pendidikan wilayah = rata-rata attr_edu warga domisili: warga baru
//       (attr_edu 0) → wilayahnya 0; setelah warga melatih Pendidikan LV 1
//       (sendirian di wilayah) → wilayahnya 1.
//   (2) Jeda latih memakai pengali kecepatan tanpa cap: latih Pendidikan
//       LV 1 di kota 0 → cooldown 120000/1,05 = 114286 ms.
//   (3) /api/me trainCooldowns membawa regionEdu + regionSpeedMult +
//       totalSpeedMult yang konsisten dengan Pendidikan kota lokasi.
//   (4) UI: panel LATIHAN menampilkan "Bonus wilayah … × lebih cepat";
//       halaman wilayah menampilkan "Pendidikan X/10 (rata-rata N warga)"
//       + "Y× lebih cepat"; Buku Panduan punya panel PENDIDIKAN KOTA.
// Jalankan: node test/region-education-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-region-edu-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.35';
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
  // --- (1) Cek statis dari sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('Statis: halaman wilayah menampilkan "(rata-rata" + "warga)"', appSrc.includes('(rata-rata') && appSrc.includes('warga)'));
  check('Statis: panel LATIHAN menampilkan "Bonus wilayah"', appSrc.includes('Bonus wilayah'));
  check('Statis: Buku Panduan punya panel PENDIDIKAN KOTA', appSrc.includes('PENDIDIKAN KOTA'));
  // v6.0.38 (i18n): deskripsi latihan kini di kamus ('dash.training.edu.desc'), dirender dashboard via t().
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'public/js/i18n.js'), 'utf8');
  check('Statis: deskripsi Pendidikan tanpa cap ("+5% kecepatan/level, tanpa batas")', i18nSrc.includes('+5% kecepatan/level, tanpa batas') && appSrc.includes("t('dash.training.edu.desc')"));
  check('Statis: tidak ada lagi teks cap "maks −50%" di app.js', !appSrc.includes('maks −50%'));
  const gameSrc = fs.readFileSync(path.join(ROOT, 'src/game.js'), 'utf8');
  check('Statis: game.js memakai trainSpeedMult (pengali, tanpa cap)', gameSrc.includes('trainSpeedMult') && !gameSrc.includes('TRAIN_COOLDOWN_DISCOUNT_MAX'));

  // --- Server ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[region-education-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'region-edu-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domEdu@test.local', password: 'rahasia123', username: 'warga_edu' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 8.0.35', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (2) Wilayah awal warga baru: rata-rata 0 (semua attr_edu 0) ---
    const me0 = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const homeId = me0.homeRegion?.id;
    const curEdu0 = me0.region?.education ?? -1;
    check('/api/me: regionEdu + regionSpeedMult + totalSpeedMult ada', Number.isFinite(me0.citizen?.trainCooldowns?.strength?.regionEdu) && Number.isFinite(me0.citizen?.trainCooldowns?.strength?.regionSpeedMult) && Number.isFinite(me0.citizen?.trainCooldowns?.strength?.totalSpeedMult), JSON.stringify(me0.citizen?.trainCooldowns?.strength));
    check('/api/me: regionSpeedMult = 1 + 0,02×Pendidikan kota', me0.citizen.trainCooldowns.strength.regionSpeedMult === Math.round((1 + 0.02 * curEdu0) * 100) / 100, `regionSpeedMult=${me0.citizen.trainCooldowns.strength.regionSpeedMult} regionEdu=${curEdu0}`);
    r = await api(jarA, '/api/regions/' + homeId, undefined, 'GET');
    check('Wilayah asal warga baru: Pendidikan 0 (rata-rata attr_edu 0)', r.data.region?.education === 0, `education=${r.data.region?.education} population=${r.data.region?.population}`);
    check('Wilayah asal: populasi 1 (hanya warga baru)', r.data.region?.population === 1, `population=${r.data.region?.population}`);

    // --- (3) Latih Pendidikan → wilayah asal jadi 1, jeda pakai pengali ---
    r = await api(jarA, '/api/train', { attr: 'edu' });
    check('Latih Pendidikan LV 1 (biaya 1 emas, jeda 120000/1,05 = 114286 ms)', r.status === 200 && r.data.cost === 1 && r.data.level === 1 && r.data.cooldownMs === 114286, `status=${r.status} cooldownMs=${r.data.cooldownMs} ${r.data.error || ''}`);
    check('Respons latih: regionEdu 0 + regionSpeedMult 1', r.data.regionEdu === 0 && r.data.regionSpeedMult === 1, JSON.stringify({ regionEdu: r.data.regionEdu, regionSpeedMult: r.data.regionSpeedMult }));
    r = await api(jarA, '/api/regions/' + homeId, undefined, 'GET');
    check('Setelah latih: Pendidikan wilayah asal = 1 (rata-rata 1 warga LV 1)', r.data.region?.education === 1, `education=${r.data.region?.education}`);
    // Lintas-cek dari DB langsung: rata-rata dihitung dari semua warga domisili.
    const db = new DatabaseSync(DB_PATH);
    const agg = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(attr_edu), 0) AS s FROM citizens WHERE home_region_id = ?').get(homeId);
    check('DB: rata-rata attr_edu warga domisili = 1', Math.round(Number(agg.s) / Number(agg.n)) === 1, `n=${agg.n} sum=${agg.s}`);
    db.close();

    // --- (4) UI di jsdom ---
    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const pageText = () => document.querySelector('#page')?.textContent || '';
    check('Dashboard: deskripsi Pendidikan "+5% kecepatan/level, tanpa batas"', pageText().includes('+5% kecepatan/level, tanpa batas'));
    check('Dashboard: baris "Bonus wilayah" tampil', pageText().includes('Bonus wilayah'));
    check('Dashboard: bonus wilayah "1,02× lebih cepat" (kota 1)', pageText().includes('1,02× lebih cepat'), pageText().slice(pageText().indexOf('Bonus wilayah'), pageText().indexOf('Bonus wilayah') + 140));
    check('Dashboard: kartu wilayah menyebut "rata-rata Pendidikan"', pageText().includes('rata-rata Pendidikan'));

    const go = async (hash) => { window.location.hash = hash; await sleep(1600); };
    await go('#/regions/' + homeId);
    check('Halaman wilayah: "Pendidikan 1/10 (rata-rata 1 warga)"', pageText().includes('(rata-rata 1 warga)'), pageText().slice(pageText().indexOf('Pendidikan'), pageText().indexOf('Pendidikan') + 80));
    check('Halaman wilayah: "1,02× lebih cepat di wilayah ini"', pageText().includes('1,02× lebih cepat di wilayah ini'));
    await go('#/book');
    check('Buku Panduan: panel PENDIDIKAN KOTA tampil', pageText().includes('PENDIDIKAN KOTA'));
    check('Buku Panduan: menyebut "tanpa batas"', pageText().includes('tanpa batas'));
  } catch (e) {
    console.error('[region-education-dom] ERROR:', e);
    failed++;
  } finally {
    try { dom?.window?.close(); } catch {}
    stop();
  }
  console.log(`\n[region-education-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
