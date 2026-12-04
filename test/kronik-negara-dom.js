// Parlementer — tes DOM tugas Kronik 'country' (v7.0.17, jsdom + server sungguhan).
// Membuktikan perbaikan BUG #12 (fix-queue, laporan KENZZ; keluhan pemilik
// 30 Nov 2026 08:35 WIB — Babak I stuck 7/8 padahal halaman negara sudah dibuka):
//   (1) /api/world melaporkan versi 7.0.17;
//   (2) Baseline: tugas 'country' ("Kunjungi halaman negara") belum selesai
//       untuk pemain baru;
//   (3) Membuka halaman #/country di browser (tanpa negara — halaman
//       "BELUM BERNEGARA") menandai tugas 'country' selesai via
//       POST /api/chronicle/visit {key:'country'} — persis pola 'map'/'market';
//   (4) Kunjungan kedua idempotent (tetap selesai, tanpa error);
//   (5) Statis: ROUTES.country di app.js memanggil visit 'country'.
// Akar bug: endpoint /api/chronicle/visit hanya menerima 'map'/'market'
// (400 untuk kunci lain), dan satu-satunya penanda 'country' ada di
// POST /api/countries — yaitu MENDIRIKAN negara (Level 10 + 100 emas),
// bukan mengunjungi halaman negara. Jadi tugas ini mustahil selesai untuk
// warga biasa. Perbaikan: endpoint menerima 'country' + ROUTES.country
// memanggil visit saat render (cerminkan pola 'map' di ROUTES.map).
// Jalankan: node test/kronik-negara-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3522);
const DB_PATH = testDbPath('/tmp/parlementer-kronik-negara-dom.db');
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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function countryDone(jar) {
  const r = await api(jar, '/api/chronicle');
  const ch1 = (r.data.chapters || []).find((x) => x.chapter === 1);
  return ch1?.tasks.find((t) => t.key === 'country')?.done === true;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[kronik-negara-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'kronik-negara-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[kronik-negara-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.22', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Baseline: country belum selesai untuk pemain baru.
    const jar = makeJar(BASE);
    const rr = await api(jar, '/api/auth/register', { email: 'domKroNeg@test.local', password: 'rahasia123', username: 'warga_kro_neg' });
    check('Daftar warga_kro_neg (API)', rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    check("Baseline: tugas 'country' belum selesai (pemain baru)", !(await countryDone(jar)));

    // (3) Buka #/country di browser → tugas selesai.
    const dom = await bootDom(BASE + '/#/country', jar);
    doms.push(dom);
    const rendered = await waitFor(() => {
      const t = dom.window.document.body?.textContent || '';
      return t.includes('BELUM BERNEGARA') ? t : null;
    }, 10000);
    check('Halaman #/country ter-render (BELUM BERNEGARA, tanpa negara)', !!rendered);
    const doneAfterVisit = await waitFor(() => countryDone(jar).then((v) => (v ? true : null)), 10000);
    check("Buka #/country menandai tugas 'country' selesai (visit, BUG #12)", !!doneAfterVisit);

    // (4) Kunjungan kedua idempotent.
    const dom2 = await bootDom(BASE + '/#/country', jar);
    doms.push(dom2);
    await waitFor(() => {
      const t = dom2.window.document.body?.textContent || '';
      return t.includes('BELUM BERNEGARA') ? t : null;
    }, 10000);
    await sleep(800);
    check("Kunjungan #/country kedua: tugas tetap selesai (idempotent)", await countryDone(jar));

    // (5) Statis: ROUTES.country memanggil visit 'country'.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    const countryRoute = appText.slice(appText.indexOf('ROUTES.country'), appText.indexOf('ROUTES.country') + 2000);
    check("Statis: ROUTES.country memanggil POST /api/chronicle/visit {key:'country'}",
      countryRoute.includes('chronicle/visit') && countryRoute.includes("'country'"), countryRoute.slice(0, 120));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[kronik-negara-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[kronik-negara-dom] ERROR:', e); process.exitCode = 1; });
