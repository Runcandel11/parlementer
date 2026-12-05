// Parlementer — tes DOM Buku Panduan masif v6.0.25 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma data):
//   (1) #/book memuat database 255 panduan + 17 kategori + penghitung.
//   (2) Kotak pencarian memfilter live (judul + isi); chip kategori memfilter.
//   (3) Entri bisa dibuka/tutup (details/summary); tautan halaman terkait ada.
//   (4) Panel Tutorial + Riwayat Update tetap ada dan berfungsi.
//   (5) Entri tingkat perusahaan & barang v6.0.24 (sistem tier nyata).
// Jalankan: node test/guide-massive-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3490);
const DB_PATH = testDbPath('/tmp/parlementer-guide-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.34';
const EXPECTED_ENTRIES = 255;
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
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
      };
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

const visibleEntries = (doc) => [...doc.querySelectorAll('#guide-list .guide-entry')]
  .filter((el) => el.style.display !== 'none');

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[guide-massive-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'guide-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'guide-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.34', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'guidedom@test.local', password: 'rahasia123', username: 'guide_dom' });
    check('Daftar pemain guide_dom (API)', r.status === 200 && r.data.ok);

    dom = await bootDom(BASE + '/#/book', jarA);
    const { window } = dom;
    const doc = window.document;
    await goto(dom, '#/book');

    // (1) Struktur dasar halaman panduan.
    check('Kotak pencarian #guide-search ada', !!doc.querySelector('#guide-search'));
    const chips = [...doc.querySelectorAll('#guide-chips .guide-chip')];
    check('Chip kategori: 18 tombol (Semua + 17 kategori)', chips.length === 18, `chips=${chips.length}`);
    const entries = [...doc.querySelectorAll('#guide-list .guide-entry')];
    check(`Entri panduan: ${EXPECTED_ENTRIES}`, entries.length === EXPECTED_ENTRIES, `entries=${entries.length}`);
    const count = doc.querySelector('#guide-count')?.textContent || '';
    check('Penghitung menampilkan jumlah panduan', count.includes(`${EXPECTED_ENTRIES} panduan`), count);
    check('Panel Tutorial tetap ada', !!doc.querySelector('[data-replay-tutorial]'));
    check('Panel Riwayat Update tetap ada', doc.body.textContent.includes('RIWAYAT UPDATE'));

    // (2) Pencarian live: "pajak" menyaring sebagian, bukan semua/nol.
    const search = doc.querySelector('#guide-search');
    const fireInput = () => search.dispatchEvent(new window.Event('input', { bubbles: true }));
    search.value = 'pajak';
    fireInput();
    await sleep(100);
    let vis = visibleEntries(doc);
    check('Cari "pajak": hasil tersaring (0 < n < total)', vis.length > 0 && vis.length < EXPECTED_ENTRIES, `visible=${vis.length}`);
    check('Cari "pajak": semua hasil mengandung "pajak"', vis.every((el) => (el.textContent || '').toLowerCase().includes('pajak')));
    check('Penghitung berubah saat mencari', (doc.querySelector('#guide-count')?.textContent || '').startsWith('Menampilkan'));

    // (3) Kata kunci yang tidak ada → 0 hasil.
    search.value = 'zzzznomatch';
    fireInput();
    await sleep(100);
    check('Cari kata tak ada: 0 hasil', visibleEntries(doc).length === 0);

    // (4) Bersihkan pencarian → semua kembali.
    search.value = '';
    fireInput();
    await sleep(100);
    check('Bersihkan pencarian: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES, `visible=${visibleEntries(doc).length}`);

    // (5) Chip kategori: perang = 21 entri (v7.0.84: +perang-21 Armada Laut); Semua = semua entri.
    const chipWar = chips.find((b) => b.dataset.cat === 'perang');
    check('Chip "perang" ada', !!chipWar);
    chipWar.click();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Chip perang: 21 entri tampil', vis.length === 21, `visible=${vis.length}`);
    check('Chip perang: semua hasil berkategori perang', vis.every((el) => el.dataset.cat === 'perang'));
    const chipAll = chips.find((b) => (b.dataset.cat || '') === '');
    chipAll.click();
    await sleep(100);
    check('Chip Semua: semua entri kembali', visibleEntries(doc).length === EXPECTED_ENTRIES);

    // (6) Chip + pencarian digabung: ekonomi + "pajak".
    const chipEco = chips.find((b) => b.dataset.cat === 'ekonomi');
    chipEco.click();
    search.value = 'pajak';
    fireInput();
    await sleep(100);
    vis = visibleEntries(doc);
    check('Chip ekonomi + cari "pajak": hasil subset ekonomi', vis.length > 0 && vis.length < 20 && vis.every((el) => el.dataset.cat === 'ekonomi'), `visible=${vis.length}`);
    chipAll.click();
    search.value = '';
    fireInput();
    await sleep(100);

    // (6b) Tombol cepat: "PENDIDIKAN KOTA" mengisi pencarian + menyaring.
    const quickEdu = doc.querySelector('.guide-quick[data-q="pendidikan kota"]');
    check('Tombol cepat PENDIDIKAN KOTA ada', !!quickEdu);
    quickEdu.click();
    await sleep(100);
    check('Tombol cepat mengisi kotak pencarian', search.value === 'pendidikan kota', `value=${search.value}`);
    vis = visibleEntries(doc);
    check('Tombol cepat menyaring ke entri pendidikan', vis.length > 0 && vis.length < EXPECTED_ENTRIES && vis.every((el) => (el.textContent || '').toLowerCase().includes('pendidikan kota')), `visible=${vis.length}`);
    search.value = '';
    fireInput();
    await sleep(100);
    check('Setelah tombol cepat dibersihkan: semua kembali', visibleEntries(doc).length === EXPECTED_ENTRIES);

    // (7) Entri bisa dibuka/tutup + tautan halaman terkait.
    const first = doc.querySelector('#guide-list .guide-entry');
    check('Entri pertama tertutup awalnya', first && first.open === false);
    first.querySelector('summary').click();
    await sleep(100);
    check('Klik judul entri: entri terbuka', first.open === true);
    check('Tautan halaman terkait ada (mis. #/market)', !!doc.querySelector('#guide-list a[href="#/market"]'));

    // (8) Entri tingkat perusahaan & barang (v6.0.24 — dulu penyangkalan, kini sistem nyata).
    const tierEntry = entries.find((el) => (el.textContent || '').includes('Tingkat perusahaan & barang (v6.0.24)'));
    check('Entri tingkat perusahaan & barang ada', !!tierEntry);
    check('Entri menjelaskan perusahaan tingkat n → barang tingkat n', !!(tierEntry?.textContent || '').includes('perusahaan tingkat n menghasilkan barang tingkat n'));

    // (9) Data mentah: file guide-data.js termuat (const top-level = binding
    // global leksikal, BUKAN properti window — cek lewat eval di konteks window).
    check('GUIDE_DATA termuat (255 entri)', window.eval('typeof GUIDE_DATA') === 'object' && window.eval('GUIDE_DATA.length') === EXPECTED_ENTRIES, `len=${window.eval('GUIDE_DATA.length')}`);
    check('GUIDE_CATEGORIES termuat (17 kategori)', window.eval('typeof GUIDE_CATEGORIES') === 'object' && window.eval('GUIDE_CATEGORIES.length') === 17, `len=${window.eval('GUIDE_CATEGORIES.length')}`);
  } catch (e) {
    console.error('[guide-massive-dom] ERROR:', e);
    failed++;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[guide-massive-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
