// Parlementer — tes DOM 3 entri panduan baru v8.0.60 (Lane 7, Konten).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.65;
//   (2) guide-data.js memuat mulai-13 (tombol Kembali tutorial v8.0.30),
//       politik-20 (nominasi pilpres oleh ketua partai v8.0.32), sosial-21
//       (foto profil wajib v8.0.33) — masing-masing dengan isi yang cocok
//       dengan kode (tombol Kembali mulai langkah 2 + titik langkah bisa
//       diklik; calon tidak bisa daftar sendiri + satu kandidat per partai +
//       tombol NOMINASIKAN hanya saat open; mutasi ditolak 403 needsPhoto +
//       pasang lewat Profil "Ubah Foto" + admin dikecualikan) — total 262
//       entri, ID unik;
//   (3) guide-data.min.js hasil build juga memuat ketiganya (build jalan);
//   (4) ketiganya ter-render di #/book dan bisa ditemukan lewat pencarian.
// Jalankan: node test/guide-baru-8-0-44-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3559);
const DB_PATH = testDbPath('/tmp/parlementer-guide-baru-44-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.65';
const EXPECTED_ENTRIES = 262;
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

  console.log('[guide-baru-8-0-44-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-baru-44-dom-test-secret' },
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
    check('API /api/world: versi 8.0.65', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Data mentah: 3 entri baru + total 262 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 262 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (262 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: mulai-13 'Tutorial awal: tombol Kembali' ada",
      gText.includes("id: 'mulai-13'") && gText.includes('Tutorial awal: tombol Kembali'), 'mulai-13');
    check('guide-data.js: mulai-13 menyebut Kembali mulai langkah 2 + titik langkah bisa diklik',
      gText.includes('mulai langkah 2') && gText.includes('Titik langkah yang sudah dilewati juga bisa diklik'), 'isi mulai-13');
    check("guide-data.js: politik-20 'Pilpres: calon presiden dinominasikan ketua partai' ada",
      gText.includes("id: 'politik-20'") && gText.includes('Pilpres: calon presiden dinominasikan ketua partai'), 'politik-20');
    check('guide-data.js: politik-20 menyebut tidak bisa daftar sendiri + satu kandidat per partai + NOMINASIKAN saat dibuka',
      gText.includes('TIDAK bisa mendaftar sendiri') && gText.includes('satu kandidat per partai') && gText.includes('Tombol NOMINASIKAN hanya muncul setelah pemilu dibuka'), 'isi politik-20');
    check("guide-data.js: sosial-21 'Foto profil wajib' ada",
      gText.includes("id: 'sosial-21'") && gText.includes('Foto profil wajib'), 'sosial-21');
    check('guide-data.js: sosial-21 menyebut pesan wajib foto + Ubah Foto + admin dikecualikan',
      gText.includes('Wajib pasang foto profil dulu untuk main') && gText.includes('Ubah Foto') && gText.includes('Admin dikecualikan'), 'isi sosial-21');
    check("guide-data.js: politik-20 route '#/elections', sosial-21 route '#/profile'",
      gText.includes("route: '#/elections'") && gText.includes("route: '#/profile'"), 'route');

    // (2b) Isi panduan cocok dengan kode sumber fitur.
    const tutJs = await (await fetch(BASE + '/js/tutorial.js')).text();
    check('tutorial.js: tombol Kembali disembunyikan di langkah 1 + titik langkah bisa diklik',
      tutJs.includes("tutorial-back')") && tutJs.includes('tutorialStep === 0') && tutJs.includes('data-step'), 'tutorial di kode');
    const civicJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: petunjuk pilpres terjadwal + tombol NOMINASIKAN saat open',
      civicJs.includes('belum dibuka — dibuka') && civicJs.includes('NOMINASIKAN CALON PRESIDEN'), 'pilpres di kode');
    const appSrc = fs.readFileSync(ROOT + 'src/app.js', 'utf8');
    check('src/app.js: penjaga foto wajib 403 needsPhoto + pesan wajib foto',
      appSrc.includes('needsPhoto') && appSrc.includes('Wajib pasang foto profil dulu untuk main'), 'foto-gate di kode');

    // (3) Hasil build: min.js juga memuat ketiganya.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat mulai-13 + politik-20 + sosial-21',
      gMin.includes('mulai-13') && gMin.includes('politik-20') && gMin.includes('sosial-21'), 'min.js');

    // (4) DOM: ketiganya ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'guidebaru44@test.local', password: 'rahasia123', username: 'guide_baru44' });
    check('Daftar pemain guide_baru44 (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul mulai-13', bookTxt.includes('Tutorial awal: tombol Kembali'), 'mulai-13');
    check('#/book menampilkan judul politik-20', bookTxt.includes('Pilpres: calon presiden dinominasikan ketua partai'), 'politik-20');
    check('#/book menampilkan judul sosial-21', bookTxt.includes('Foto profil wajib: tanpa foto tidak bisa main'), 'sosial-21');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'tombol Kembali';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "tombol Kembali": mulai-13 tampil', vis.length === 1 && vis[0].textContent.includes('Tutorial awal: tombol Kembali'), `visible=${vis.length}`);
    search.value = 'dinominasikan ketua partai';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "dinominasikan ketua partai": politik-20 tampil', vis.length === 1 && vis[0].textContent.includes('Pilpres: calon presiden dinominasikan ketua partai'), `visible=${vis.length}`);
    search.value = 'Foto profil wajib';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Foto profil wajib": sosial-21 tampil', vis.length === 1 && vis[0].textContent.includes('Foto profil wajib'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[guide-baru-8-0-44-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
