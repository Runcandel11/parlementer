// Parlementer — tes DOM 3 entri panduan baru v8.0.43 (Lane 7, Konten).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.74;
//   (2) guide-data.js memuat kerja-15 (indikator regenerasi energi v8.0.22),
//       sosial-20 (sorotan @mention v8.0.24), keamanan-12 (meter kekuatan
//       kata sandi v8.0.21) — masing-masing dengan isi yang cocok dengan kode
//       (label "+{r}/mnt · penuh dalam ±{m} mnt" + toast "Energi penuh!",
//       highlightMentions 3–24 karakter + tautan emas, passwordStrength
//       Lemah/Sedang/Baik/Kuat + server terima ≥ 6 karakter) — total 262
//       entri, ID unik;
//   (3) guide-data.min.js hasil build juga memuat ketiganya (build jalan);
//   (4) ketiganya ter-render di #/book dan bisa ditemukan lewat pencarian.
// Jalankan: node test/guide-baru-8-0-26-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3558);
const DB_PATH = testDbPath('/tmp/parlementer-guide-baru-26-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.74';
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

  console.log('[guide-baru-8-0-26-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-baru-26-dom-test-secret' },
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
    check('API /api/world: versi 8.0.74', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Data mentah: 3 entri baru + total 262 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 262 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (262 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: kerja-15 'Indikator regenerasi energi' ada",
      gText.includes("id: 'kerja-15'") && gText.includes('Indikator regenerasi energi'), 'kerja-15');
    check('guide-data.js: kerja-15 menyebut laju +2/mnt, 2,2/menit RS, toast Energi penuh!',
      gText.includes('penuh dalam') && gText.includes('2,2/menit') && gText.includes('Energi penuh!'), 'isi kerja-15');
    check("guide-data.js: sosial-20 'Sorotan @mention di chat & DM' ada",
      gText.includes("id: 'sosial-20'") && gText.includes('Sorotan @mention'), 'sosial-20');
    check('guide-data.js: sosial-20 menyebut 3–24 karakter + tautan emas + disebut di chat',
      gText.includes('3–24 karakter') && gText.includes('tautan emas') && gText.includes('Kamu disebut di chat'), 'isi sosial-20');
    check("guide-data.js: keamanan-12 'Meter kekuatan kata sandi' ada",
      gText.includes("id: 'keamanan-12'") && gText.includes('Meter kekuatan kata sandi'), 'keamanan-12');
    check('guide-data.js: keamanan-12 menyebut 4 tingkat + 16 Kuat + minimal 6 karakter',
      gText.includes('Lemah, Sedang, Baik, Kuat') && gText.includes('16 Kuat') && gText.includes('minimal 6 karakter'), 'isi keamanan-12');
    check("guide-data.js: kerja-15 route '#/dashboard', sosial-20 route '#/chat'",
      gText.includes("route: '#/dashboard'") && gText.includes("route: '#/chat'"), 'route');

    // (2b) Isi panduan cocok dengan kode sumber fitur.
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    check('i18n: label regen "+{r}/mnt · penuh dalam ±{m} mnt" ada',
      i18nJs.includes('penuh dalam ±{m} mnt'), 'i18n regen');
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: highlightMentions + kelas mention-self ada',
      appJs.includes('highlightMentions') && appJs.includes('mention-self'), 'mention di kode');
    const meterJs = await (await fetch(BASE + '/js/password-meter.js')).text();
    check("password-meter.js: 4 tingkat Lemah/Sedang/Baik/Kuat + ambang 16",
      meterJs.includes("label: 'Kuat'") && meterJs.includes('s.length >= 16'), 'meter di kode');

    // (3) Hasil build: min.js juga memuat ketiganya.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat kerja-15 + sosial-20 + keamanan-12',
      gMin.includes('kerja-15') && gMin.includes('sosial-20') && gMin.includes('keamanan-12'), 'min.js');

    // (4) DOM: ketiganya ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'guidebaru26@test.local', password: 'rahasia123', username: 'guide_baru26' });
    check('Daftar pemain guide_baru26 (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul kerja-15', bookTxt.includes('Indikator regenerasi energi'), 'kerja-15');
    check('#/book menampilkan judul sosial-20', bookTxt.includes('Sorotan @mention di chat & DM'), 'sosial-20');
    check('#/book menampilkan judul keamanan-12', bookTxt.includes('Meter kekuatan kata sandi'), 'keamanan-12');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'regenerasi';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "regenerasi": kerja-15 tampil', vis.length === 1 && vis[0].textContent.includes('Indikator regenerasi energi'), `visible=${vis.length}`);
    search.value = 'Sorotan';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Sorotan": sosial-20 tampil', vis.length === 1 && vis[0].textContent.includes('Sorotan @mention'), `visible=${vis.length}`);
    search.value = 'Meter kekuatan';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Meter kekuatan": keamanan-12 tampil', vis.length === 1 && vis[0].textContent.includes('Meter kekuatan kata sandi'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[guide-baru-8-0-26-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
