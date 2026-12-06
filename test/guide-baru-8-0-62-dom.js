// Parlementer — tes DOM 3 entri panduan baru v8.0.78 (Lane 7, Konten).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.78;
//   (2) guide-data.js memuat perusahaan-17 (kursi lowongan X/Y di kartu
//       PERUSAHAANKU v8.0.55), perang-22 (pratinjau serangan + proyeksi skor
//       perang v8.0.54), sosial-22 (autocomplete @mention v8.0.61) —
//       masing-masing dengan isi yang cocok dengan kode (X/Y kursi +
//       "Tanpa batas kursi" untuk ADMIN; kerusakan pratinjau = rumus serangan
//       nyata + vonis membalikkan/memperlebar/tertinggal/seri; sampai 5 nama
//       + Tab/panah+Enter + Esc + nama sendiri tidak ditawarkan) — total 265
//       entri, ID unik;
//   (3) guide-data.min.js hasil build juga memuat ketiganya (build jalan);
//   (4) ketiganya ter-render di #/book dan bisa ditemukan lewat pencarian.
// Jalankan: node test/guide-baru-8-0-62-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3560);
const DB_PATH = testDbPath('/tmp/parlementer-guide-baru-62-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.78';
const EXPECTED_ENTRIES = 265;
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

  console.log('[guide-baru-8-0-62-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-baru-62-dom-test-secret' },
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
    check('API /api/world: versi 8.0.78', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Data mentah: 3 entri baru + total 265 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 265 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (265 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: perusahaan-17 'Kursi lowongan X/Y di kartu PERUSAHAANKU' ada",
      gText.includes("id: 'perusahaan-17'") && gText.includes('Kursi lowongan X/Y di kartu PERUSAHAANKU'), 'perusahaan-17');
    check('guide-data.js: perusahaan-17 menyebut "2/4 kursi" + "Tanpa batas kursi" untuk ADMIN',
      gText.includes('2/4 kursi') && gText.includes('Tanpa batas kursi'), 'isi perusahaan-17');
    check("guide-data.js: perang-22 'Pratinjau serangan' ada",
      gText.includes("id: 'perang-22'") && gText.includes('Pratinjau serangan: lihat kerusakan + proyeksi skor dulu'), 'perang-22');
    check('guide-data.js: perang-22 menyebut vonis membalikkan / memperlebar / masih tertinggal / seri',
      gText.includes('membalikkan skor') && gText.includes('memperlebar keunggulan') && gText.includes('masih tertinggal') && gText.includes('atau seri'), 'isi perang-22');
    check("guide-data.js: sosial-22 'Autocomplete @mention' ada",
      gText.includes("id: 'sosial-22'") && gText.includes('Autocomplete @mention: ketik @ lalu pilih nama'), 'sosial-22');
    check('guide-data.js: sosial-22 menyebut sampai 5 nama + Tab + Esc + nama sendiri tidak ditawarkan',
      gText.includes('sampai 5 warga') && gText.includes('Tab') && gText.includes('Esc') && gText.includes('Nama sendiri tidak ditawarkan'), 'isi sosial-22');
    check("guide-data.js: perusahaan-17 route '#/companies', sosial-22 route '#/chat'",
      gText.includes("route: '#/companies'") && gText.includes("route: '#/chat'"), 'route');

    // (2b) Isi panduan cocok dengan kode sumber fitur.
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: kartu PERUSAHAANKU merender "pekerja/kursi kursi" + meter seat-bar',
      appJs.includes('j.seats || 0)} kursi') && appJs.includes('seat-bar'), 'kursi X/Y di kode');
    const warJs = await (await fetch(BASE + '/js/war-preview.js')).text();
    check('war-preview.js: proyeksi skor Penyerang/Pembela + vonis membalikkan/memperlebar/seri',
      warJs.includes('projected') && warJs.includes('membalikkan') && warJs.includes('memperlebar') && warJs.includes('masih tertinggal'), 'pratinjau di kode');
    const civicSrc = fs.readFileSync(ROOT + 'src/api-civic.js', 'utf8');
    check('src/api-civic.js: endpoint GET /api/wars/:id/preview mengembalikan scores + projected',
      civicSrc.includes('/api/wars/:id/preview') && civicSrc.includes('projected'), 'endpoint preview di kode');
    const mentionJs = await (await fetch(BASE + '/js/chat-mention.js')).text();
    check('chat-mention.js: sampai 5 saran, chat + DM, Tab/Enter/Escape/panah',
      mentionJs.includes('MAX_SUGGESTIONS = 5') && mentionJs.includes("'chat-text'") && mentionJs.includes("'dm-text'") && mentionJs.includes("'Tab'") && mentionJs.includes("'Escape'"), 'autocomplete di kode');

    // (3) Hasil build: min.js juga memuat ketiganya.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat perusahaan-17 + perang-22 + sosial-22',
      gMin.includes('perusahaan-17') && gMin.includes('perang-22') && gMin.includes('sosial-22'), 'min.js');

    // (4) DOM: ketiganya ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'guidebaru62@test.local', password: 'rahasia123', username: 'guide_baru62' });
    check('Daftar pemain guide_baru62 (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul perusahaan-17', bookTxt.includes('Kursi lowongan X/Y di kartu PERUSAHAANKU'), 'perusahaan-17');
    check('#/book menampilkan judul perang-22', bookTxt.includes('Pratinjau serangan: lihat kerusakan + proyeksi skor dulu'), 'perang-22');
    check('#/book menampilkan judul sosial-22', bookTxt.includes('Autocomplete @mention: ketik @ lalu pilih nama'), 'sosial-22');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'Kursi lowongan X/Y';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "Kursi lowongan X/Y": perusahaan-17 tampil', vis.length === 1 && vis[0].textContent.includes('Kursi lowongan X/Y di kartu PERUSAHAANKU'), `visible=${vis.length}`);
    search.value = 'proyeksi skor';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "proyeksi skor": perang-22 tampil', vis.length === 1 && vis[0].textContent.includes('Pratinjau serangan: lihat kerusakan + proyeksi skor dulu'), `visible=${vis.length}`);
    search.value = 'Autocomplete @mention';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Autocomplete @mention": sosial-22 tampil', vis.length === 1 && vis[0].textContent.includes('Autocomplete @mention: ketik @ lalu pilih nama'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[guide-baru-8-0-62-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
