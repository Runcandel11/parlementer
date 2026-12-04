// Parlementer — tes DOM 3 entri panduan baru v8.0.21 (Lane 7, Konten).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.39;
//   (2) guide-data.js memuat mulai-12 (chat-gate v8.0.13), keamanan-11
//       (CAPTCHA gambar v8.0.16), sosial-19 (Sensus TERKAYA harga VALAS
//       dinamis v8.0.8) — masing-masing dengan isi yang cocok dengan kode
//       (chat_verified_at, token CAPTCHA 5 menit sekali pakai, goldPriceRp
//       VALAS + fallback Rp183.000) — total 256 entri, ID unik;
//   (3) guide-data.min.js hasil build juga memuat ketiganya (build jalan);
//   (4) ketiganya ter-render di #/book dan bisa ditemukan lewat pencarian.
// Jalankan: node test/guide-baru-8-0-21-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3557);
const DB_PATH = testDbPath('/tmp/parlementer-guide-baru-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.39';
const EXPECTED_ENTRIES = 256;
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
    beforeParse(window) {
      window.fetch = jarFetchFn;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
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

const visibleEntries = (doc) => [...doc.querySelectorAll('#guide-list .guide-entry')]
  .filter((el) => el.style.display !== 'none');

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[guide-baru-8-0-21-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-baru-dom-test-secret' },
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
    check('API /api/world: versi 8.0.39', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Data mentah: 3 entri baru + total 256 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 256 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (256 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: mulai-12 'Akun baru: kirim 1 pesan chat dulu' ada",
      gText.includes("id: 'mulai-12'") && gText.includes('kirim 1 pesan chat dulu'), 'mulai-12');
    check('guide-data.js: mulai-12 menyebut Obrolan Global + kunci lepas tanpa login ulang',
      gText.includes('Obrolan Global') && gText.includes('tanpa perlu login ulang'), 'isi mulai-12');
    check("guide-data.js: keamanan-11 'CAPTCHA gambar saat daftar' ada",
      gText.includes("id: 'keamanan-11'") && gText.includes('CAPTCHA gambar saat daftar'), 'keamanan-11');
    check('guide-data.js: keamanan-11 menyebut 6 huruf/angka + 5 menit + sekali pakai',
      gText.includes('6 huruf dan angka') && gText.includes('5 menit') && gText.includes('sekali pakai'), 'isi keamanan-11');
    check("guide-data.js: sosial-19 'Peringkat TERKAYA: emas dinilai harga VALAS' ada",
      gText.includes("id: 'sosial-19'") && gText.includes('emas dinilai harga VALAS'), 'sosial-19');
    check('guide-data.js: sosial-19 menyebut kurs tengah VALAS + acuan Rp183.000',
      gText.includes('kurs tengah') && gText.includes('Rp183.000'), 'isi sosial-19');
    check("guide-data.js: mulai-12 route '#/chat', sosial-19 route '#/census'",
      gText.includes("route: '#/chat'") && gText.includes("route: '#/census'"), 'route');

    // (3) Hasil build: min.js juga memuat ketiganya.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat mulai-12 + keamanan-11 + sosial-19',
      gMin.includes('mulai-12') && gMin.includes('keamanan-11') && gMin.includes('sosial-19'), 'min.js');

    // (4) DOM: ketiganya ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'guidebaru@test.local', password: 'rahasia123', username: 'guide_baru' });
    check('Daftar pemain guide_baru (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul mulai-12', bookTxt.includes('Akun baru: kirim 1 pesan chat dulu'), 'mulai-12');
    check('#/book menampilkan judul keamanan-11', bookTxt.includes('CAPTCHA gambar saat daftar'), 'keamanan-11');
    check('#/book menampilkan judul sosial-19', bookTxt.includes('Peringkat TERKAYA: emas dinilai harga VALAS'), 'sosial-19');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'CAPTCHA';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "CAPTCHA": keamanan-11 tampil', vis.length === 1 && vis[0].textContent.includes('CAPTCHA gambar saat daftar'), `visible=${vis.length}`);
    search.value = 'Sensus Dunia';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Sensus Dunia": sosial-19 tampil', vis.length === 1 && vis[0].textContent.includes('Peringkat TERKAYA'), `visible=${vis.length}`);
    search.value = 'chat dulu';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "chat dulu": mulai-12 tampil', vis.length === 1 && vis[0].textContent.includes('kirim 1 pesan chat dulu'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[guide-baru-8-0-21-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
