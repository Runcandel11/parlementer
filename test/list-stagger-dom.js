// Parlementer — tes DOM stagger kartu penawaran pasar (v8.0.38, Lane 13).
// Poles dari pola stagger kartu lowongan v5.7.5: kartu penawaran di
// #/market masuk berurutan (50 ms/kartu, delay dibatasi 12 kartu pertama
// lewat --i) supaya daftar panjang tidak butuh 5 detik. Membuktikan
// (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 8.0.41;
//   (2) 15 penawaran Gandum T1 yang di-seed tampil sebagai 15 .offer-card
//       setelah baris papan diklik;
//   (3) tiap kartu membawa style="--i:N" dengan N = min(indeks, 12)
//       (kartu ke-1 --i:0 … kartu ke-12 --i:11, kartu ke-13/14/15 --i:12);
//   (4) CSS sumber memuat keyframes cardListIn + animasi .offer-card
//       (delay calc(var(--i, 0) * 50ms)) + override prefers-reduced-motion
//       (.offer-card animation none) + hover lama tetap ada;
//   (5) aset min yang disajikan server sudah segar (style.min.css memuat
//       cardListIn, app.min.js memuat --i: — tanpa npm run build, job
//       build-minified CI merah dan tes ini gagal di sini).
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "masuk
// berurutan" dibuktikan lewat nilai CSS-nya + --i yang ditempel JS (pola
// yang sama seperti bottom-nav-indicator-dom). Periksa visual akhir di HP.
// Jalankan: node test/list-stagger-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3504);
const DB_PATH = testDbPath('/tmp/parlementer-list-stagger-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.41';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar: node fetch tidak menyimpan cookie sendiri — simpan set-cookie
// dari register dan kirim lagi, supaya boot() di jsdom login.
let cookie = '';
async function jarFetch(url, opts = {}) {
  const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
  const res = await fetch(full, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return res;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[list-stagger-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'list-stagger-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    // Tunggu server siap: 120x250ms = 30 detik (start bisa lambat saat 2 full suite paralel di 1,5 CPU — v5.7.4).
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[list-stagger-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check(`API /api/world: versi ${EXPECTED_VERSION}`, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'liststagger@test.local', password: 'rahasia123', username: 'list_stagger' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);
    const me = await (await jarFetch(BASE + '/api/me')).json();
    const citizenId = me.citizen.id;
    check('warga tes punya citizen id', !!citizenId, `citizen=${citizenId}`);

    // Seed 15 penawaran Gandum Mentah T1 (harga 1..15 emas — urutan tampil
    // = termurah dulu, jadi indeks kartu = urutan harga).
    const db = new DatabaseSync(DB_PATH);
    const gandumId = db.prepare("SELECT id FROM commodities WHERE name = 'Gandum Mentah'").get().id;
    const now = Date.now();
    const insOffer = db.prepare('INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?)');
    for (let p = 1; p <= 15; p++) insOffer.run(citizenId, 'local', gandumId, 1, 10, p, now + p);
    db.close();
    check('15 penawaran Gandum T1 di-seed', true, 'harga 1..15 emas');

    // --- CSS sumber: aturan stagger ada + perilaku lama utuh ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    check('CSS: keyframes cardListIn ada', css.includes('@keyframes cardListIn'));
    check('CSS: .offer-card memakai animasi cardListIn', /\.offer-card\s*\{[^}]*animation:\s*cardListIn/.test(css));
    check('CSS: delay stagger dari --i (50 ms/kartu)', css.includes('animation-delay: calc(var(--i, 0) * 50ms)'));
    check('CSS: prefers-reduced-motion mematikan animasi .offer-card', /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.offer-card\s*\{\s*animation:\s*none;/.test(css));
    check('CSS: hover .offer-card tetap terangkat (perilaku lama)', css.includes('.offer-card:hover { transform: translateY(-2px);') || /\.offer-card:hover/.test(css));

    // --- Aset min yang disajikan server sudah segar dari sumber ---
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('aset sajian: style.min.css memuat cardListIn (build segar)', cssMin.includes('cardListIn'));
    const jsMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check('aset sajian: app.min.js memuat --i: (build segar)', jsMin.includes('--i:'));

    // --- Render sungguhan di jsdom: kartu membawa --i ---
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
      resources: 'usable',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) { window.fetch = jarFetch; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(800);

    check('aplikasi tampil setelah boot (login lewat cookie)', document.querySelector('#app').hidden === false);

    window.location.hash = '#/market';
    window.route();
    // Tunggu papan render (poll, bukan sleep tetap): route() jalan dua kali
    // (hashchange + panggilan eksplisit) dan render terakhir bisa datang
    // belakangan saat CPU sibuk — klik sebelum itu berisiko kena timpa.
    let rows = [];
    for (let i = 0; i < 40 && rows.length === 0; i++) { await sleep(250); rows = [...document.querySelectorAll('.board-row')]; }
    const gandumRow = rows.find((r) => r.textContent.includes('Gandum Mentah'));
    check('papan pasar tampil + baris Gandum ada', !!gandumRow, `baris=${rows.length}`);

    // Klik baris → kartu penawaran. Poll sampai 15 kartu tampil; bila
    // render ulang route yang telat menimpa detail (placeholder "Pilih
    // komoditas…"), cari barisnya lagi (DOM lama sudah dilepas) lalu klik
    // sekali lagi dan poll lagi.
    let cards = [];
    for (let attempt = 0; attempt < 2 && cards.length !== 15; attempt++) {
      const row = [...document.querySelectorAll('.board-row')].find((r) => r.textContent.includes('Gandum Mentah'));
      row.click();
      for (let i = 0; i < 20 && cards.length !== 15; i++) {
        await sleep(250);
        cards = [...document.querySelectorAll('#offer-detail .offer-card')];
      }
    }
    check('kartu penawaran: 15 kartu tampil', cards.length === 15, `kartu=${cards.length}`);
    const idxOf = (el) => {
      const m = (el.getAttribute('style') || '').match(/--i:\s*(\d+)/);
      return m ? Number(m[1]) : null;
    };
    check('stagger: kartu ke-1 --i:0', idxOf(cards[0]) === 0, `--i=${idxOf(cards[0])}`);
    check('stagger: kartu ke-6 --i:5', idxOf(cards[5]) === 5, `--i=${idxOf(cards[5])}`);
    check('stagger: kartu ke-12 --i:11', idxOf(cards[11]) === 11, `--i=${idxOf(cards[11])}`);
    check('stagger: kartu ke-13/14/15 dibatasi --i:12', idxOf(cards[12]) === 12 && idxOf(cards[13]) === 12 && idxOf(cards[14]) === 12,
      `--i=${[12, 13, 14].map((k) => idxOf(cards[k])).join('/')}`);
    check('stagger: semua kartu membawa --i (tidak ada yang tanpa delay)', cards.every((c) => idxOf(c) !== null));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[list-stagger-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
