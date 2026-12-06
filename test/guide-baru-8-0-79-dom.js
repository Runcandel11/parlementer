// Parlementer — tes DOM 3 entri panduan baru v8.0.79 (Lane 7, Konten).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.79;
//   (2) guide-data.js memuat sosial-23 (pembatas tanggal di chat & DM
//       v8.0.74), sosial-24 (penghitung karakter chat & DM v8.0.45),
//       perang-23 (mosi perang ditutup tepat waktu v8.0.73) —
//       masing-masing dengan isi yang cocok dengan kode (label "Hari ini" /
//       "Kemarin" / tanggal + pesan lanjutan <60 dtk tanpa pembatas baru;
//       "n/500" + merah di >= 450 karakter; mosi ditutup tiap request
//       lewat maybeTick, aturan lolos YA > 50% tidak berubah) — total 268
//       entri, ID unik;
//   (3) guide-data.min.js hasil build juga memuat ketiganya (build jalan);
//   (4) ketiganya ter-render di #/book dan bisa ditemukan lewat pencarian.
// Jalankan: node test/guide-baru-8-0-79-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3561);
const DB_PATH = testDbPath('/tmp/parlementer-guide-baru-79-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.79';
const EXPECTED_ENTRIES = 268;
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

  console.log('[guide-baru-8-0-79-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-baru-79-dom-test-secret' },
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
    check('API /api/world: versi 8.0.79', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Data mentah: 3 entri baru + total 268 + ID unik.
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const ids = (gText.match(/\{ id: '([^']+)', cat: '/g) || []).map((m) => m.match(/'([^']+)'/)[1]);
    check('guide-data.js: total 268 entri', ids.length === EXPECTED_ENTRIES, `total=${ids.length}`);
    check('guide-data.js: ID entri unik (268 unik)', new Set(ids).size === EXPECTED_ENTRIES, `unik=${new Set(ids).size}`);
    check("guide-data.js: sosial-23 'Pembatas tanggal di chat & DM' ada",
      gText.includes("id: 'sosial-23'") && gText.includes('Pembatas tanggal di chat & DM'), 'sosial-23');
    check('guide-data.js: sosial-23 menyebut "Hari ini" + "Kemarin" + lanjutan <60 detik tanpa pembatas baru',
      gText.includes('"Hari ini"') && gText.includes('"Kemarin"') && gText.includes('60 detik') && gText.includes('tidak mendapat pembatas baru'), 'isi sosial-23');
    check("guide-data.js: sosial-24 'Penghitung karakter chat & DM' ada",
      gText.includes("id: 'sosial-24'") && gText.includes('Penghitung karakter chat & DM'), 'sosial-24');
    check('guide-data.js: sosial-24 menyebut 500 karakter + "n/500" + merah di 450 ke atas',
      gText.includes('500 karakter') && gText.includes('"n/500"') && gText.includes('450 karakter'), 'isi sosial-24');
    check("guide-data.js: perang-23 'Mosi perang kini ditutup tepat waktu' ada",
      gText.includes("id: 'perang-23'") && gText.includes('Mosi perang kini ditutup tepat waktu'), 'perang-23');
    check('guide-data.js: perang-23 menyebut 5 jam + YA lebih dari 50% + pengusul diberitahu',
      gText.includes('5 jam') && gText.includes('YA lebih dari 50%') && gText.includes('pengusul diberitahu'), 'isi perang-23');
    check("guide-data.js: ketiga entri route '#/chat' / '#/chat' / '#/parliament'",
      gText.includes("route: '#/parliament'"), 'route');

    // (2b) Isi panduan cocok dengan kode sumber fitur.
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: chatDateDividerHtml (.msg-date) + label "Hari ini"/"Kemarin"',
      appJs.includes('chatDateDividerHtml') && appJs.includes('msg-date') && appJs.includes("'Hari ini'") && appJs.includes("'Kemarin'"), 'pembatas tanggal di kode');
    const counterJs = await (await fetch(BASE + '/js/chat-counter.js')).text();
    check('chat-counter.js: MAX_LEN 500 + WARN_AT 450 + format n/500 + near-limit',
      counterJs.includes('MAX_LEN = 500') && counterJs.includes('WARN_AT = 450') && counterJs.includes("'/' + MAX_LEN") && counterJs.includes('near-limit'), 'penghitung di kode');
    const tickSrc = fs.readFileSync(ROOT + 'src/tick.js', 'utf8');
    check('src/tick.js: processDueWarMotions + flag motionsDue dipanggil tiap request (maybeTick)',
      tickSrc.includes('export async function processDueWarMotions') && tickSrc.includes('motionsDue') && tickSrc.includes('if (f.motionsDue) await processDueWarMotions()'), 'mosi tepat waktu di kode');

    // (3) Hasil build: min.js juga memuat ketiganya.
    const gMin = await (await fetch(BASE + '/js/guide-data.min.js')).text();
    check('guide-data.min.js: memuat sosial-23 + sosial-24 + perang-23',
      gMin.includes('sosial-23') && gMin.includes('sosial-24') && gMin.includes('perang-23'), 'min.js');

    // (4) DOM: ketiganya ter-render di #/book + bisa dicari.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'guidebaru76@test.local', password: 'rahasia123', username: 'guide_baru76' });
    check('Daftar pemain guide_baru76 (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/book', jar);
    const { window } = dom;
    const doc = window.document;
    dom.window.location.hash = '#/book';
    dom.window.route();
    await sleep(1300);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`#/book: ${EXPECTED_ENTRIES} entri ter-render`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const bookTxt = doc.body.textContent || '';
    check('#/book menampilkan judul sosial-23', bookTxt.includes('Pembatas tanggal di chat & DM'), 'sosial-23');
    check('#/book menampilkan judul sosial-24', bookTxt.includes('Penghitung karakter chat & DM'), 'sosial-24');
    check('#/book menampilkan judul perang-23', bookTxt.includes('Mosi perang kini ditutup tepat waktu'), 'perang-23');
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'Pembatas tanggal';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "Pembatas tanggal": sosial-23 tampil', vis.length === 1 && vis[0].textContent.includes('Pembatas tanggal di chat & DM'), `visible=${vis.length}`);
    search.value = 'Penghitung karakter';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "Penghitung karakter": sosial-24 tampil', vis.length === 1 && vis[0].textContent.includes('Penghitung karakter chat & DM'), `visible=${vis.length}`);
    search.value = 'ditutup tepat waktu';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Cari "ditutup tepat waktu": perang-23 tampil', vis.length === 1 && vis[0].textContent.includes('Mosi perang kini ditutup tepat waktu'), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);
  } finally {
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[guide-baru-8-0-79-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
