// Parlementer — tes DOM panel TERKAYA di HP (bug #106, jsdom + server sungguhan).
// Panel "💰 TERKAYA" di #/census terpotong di HP/APK: nilai "◈ emas · mata uang
// daerah" sangat panjang, dan .leader-val yang nowrap + flex:none merampas
// seluruh lebar baris sampai nama pemain tinggal ~20px (tidak kelihatan,
// tidak bisa diklik). Fix: panel TERKAYA memakai class census-richest dan
// aturan mobile (max-width 560px) membiarkan nilai mengecil + membungkus
// dua baris rata kanan (max-width 45%) supaya nama tetap punya ruang.
//
// Membuktikan:
//   (1) /api/world melaporkan versi 8.0.33;
//   (2) /api/census richest berisi 3 pemain kaya (nama panjang, angka besar)
//       dengan urutan yang benar;
//   (3) UI #/census: panel TERKAYA memakai class census-richest;
//   (4) UI: nama lengkap pemain ada di DOM (.leader-name berisi username
//       utuh, bukan terpotong di sisi server) + data-goto ke profilnya
//       (bisa diklik);
//   (5) UI: nilai emas + mata uang daerah tetap tampil;
//   (6) style.css berisi aturan mobile .census-richest .leader-val dengan
//       white-space: normal (jsdom tidak menerapkan @media berdasarkan
//       lebar viewport, jadi aturan dicek dari sumber CSS — bukti layout
//       sebenarnya ada di render headless Chromium, lihat laporan PR);
//   (7) Panel Sensus lain TIDAK memakai class census-richest (fix tidak
//       bocor ke panel lain).
// Jalankan: node test/terkaya-mobile-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3548);
const DB_PATH = testDbPath('/tmp/parlementer-terkaya-mobile-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.33';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
      window.confirm = () => true;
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
      // Viewport HP (390px, lebar APK/WebView) — jsdom tidak menerapkan
      // @media berdasarkan lebar, tapi route() + logika lain membaca ini.
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[terkaya-mobile-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'terkaya-mobile-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[terkaya-mobile-dom] server tidak menyala'); failed++; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.33', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftarkan 3 pemain kaya (nama panjang, angka besar seperti live) ---
    const jar = makeJar();
    const players = [
      { email: 'vincent_panjang@terkaya.local', username: 'VincentPanjangSekali', gold: 1234567, usd: 12345678 },
      { email: 'raja_emas@terkaya.local', username: 'RajaEmasNusantara99', gold: 987654, usd: 9876543 },
      { email: 'sultan_kaya@terkaya.local', username: 'SultanKayaRayaBanget', gold: 500000, usd: 5000000 },
    ];
    const ids = [];
    for (const p of players) {
      const r = await api(jar, '/api/auth/register', { email: p.email, password: 'rahasia123', username: p.username });
      check(`Daftar ${p.username} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
      ids.push((await api(jar, '/api/me', undefined, 'GET')).data.citizen.id);
    }

    // --- Seed langsung ke DB: kurs wilayah + kekayaan + wilayah asal ---
    const db = new DatabaseSync(DB_PATH);
    const jktRegion = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get();
    const jbrRegion = db.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get();
    check('Seed: wilayah Jakarta + Jawa Barat ada', !!jktRegion?.id && !!jbrRegion?.id, `jkt=${jktRegion?.id} jbr=${jbrRegion?.id}`);
    db.prepare("UPDATE regions SET currency_code = 'JRp', exchange_rate = 2 WHERE id = ?").run(jktRegion.id);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.5 WHERE id = ?").run(jbrRegion.id);
    const setCitizen = db.prepare('UPDATE citizens SET gold = ?, usd = ?, home_region_id = ?, region_id = ? WHERE id = ?');
    setCitizen.run(players[0].gold, players[0].usd, jktRegion.id, jktRegion.id, ids[0]);
    setCitizen.run(players[1].gold, players[1].usd, jbrRegion.id, jbrRegion.id, ids[1]);
    // Tanpa wilayah: home_region_id menunjuk id yang tidak ada di regions.
    setCitizen.run(players[2].gold, players[2].usd, 9999, 9999, ids[2]);
    db.close();

    // --- (2) API: /api/census richest ---
    const r = await api(jar, '/api/census', undefined, 'GET');
    check('GET /api/census: 200', r.status === 200, `status=${r.status}`);
    const richest = r.data.richest || [];
    const names = richest.map((x) => x.username);
    check('census richest: 3 pemain, urutan emas terbanyak dulu',
      JSON.stringify(names) === JSON.stringify(['VincentPanjangSekali', 'RajaEmasNusantara99', 'SultanKayaRayaBanget']),
      `richest=${names.join(',')}`);

    // --- (3)+(4)+(5) UI: halaman #/census di viewport HP ---
    dom = await bootDom(BASE + '/#/census', jar);
    await goto(dom, '#/census');
    const doc = dom.window.document;
    const panel = doc.querySelector('.panel.census-richest');
    check('#/census: panel TERKAYA memakai class census-richest', !!panel);
    check('#/census: panel TERKAYA berjudul TERKAYA',
      !!panel && (panel.querySelector('h3')?.textContent || '').includes('TERKAYA'));
    const rows = panel ? [...panel.querySelectorAll('.leader-row')] : [];
    check('#/census: panel TERKAYA menampilkan 3 baris', rows.length === 3, `rows=${rows.length}`);
    for (const p of players) {
      const row = rows.find((x) => (x.querySelector('.leader-name')?.textContent || '').includes(p.username));
      check(`#/census: nama lengkap ${p.username} ada di DOM (tidak terpotong sisi server)`, !!row);
      const nameEl = row?.querySelector('.leader-name');
      check(`#/census: nama ${p.username} bisa diklik (data-goto ke profil)`,
        !!nameEl && nameEl.getAttribute('data-goto') === `#/profile/${encodeURIComponent(p.username)}`,
        `data-goto=${nameEl?.getAttribute('data-goto')}`);
      const val = row?.querySelector('.leader-val')?.textContent || '';
      check(`#/census: nilai ${p.username} tampil (◈ emas + mata uang)`,
        val.includes('◈') && val.includes(new Intl.NumberFormat('id-ID').format(p.gold)), `val=${val.trim()}`);
    }
    check('#/census: baris TERKAYA membawa bar proporsional', rows.every((x) => !!x.querySelector('.leader-bar')));

    // --- (6) Aturan mobile ada di sumber CSS (jsdom tidak menerapkan @media
    //     berdasarkan lebar viewport — bukti layout sebenarnya dari render
    //     headless Chromium di laporan PR). ---
    const css = fs.readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
    const mobileRule = /\.census-richest\s+\.leader-val\s*\{[^}]*white-space:\s*normal[^}]*\}/.test(css);
    check('style.css: aturan mobile .census-richest .leader-val membungkus (white-space: normal)', mobileRule);
    const capped = /\.census-richest\s+\.leader-val\s*\{[^}]*max-width:\s*45%[^}]*\}/.test(css);
    check('style.css: aturan mobile membatasi lebar nilai (max-width: 45%) supaya nama punya ruang', capped);
    const inMobileBlock = /@media\s*\(max-width:\s*560px\)\s*\{[\s\S]*?\.census-richest\s+\.leader-val/.test(css);
    check('style.css: aturan hanya berlaku di layar sempit (dalam @media max-width: 560px)', inMobileBlock);
    // REGRESI #106 (Vincent 5 Des 05:11 WIB): aturan nilai saja tidak cukup —
    // nama tetap nowrap + ellipsis ("VincentPanjan…") di 360px. Nama wajib
    // membungkus 2 baris penuh (white-space: normal, tanpa ellipsis).
    const nameRule = /\.census-richest\s+\.leader-name\s*\{[^}]*white-space:\s*normal[^}]*\}/.test(css);
    check('style.css: aturan mobile .census-richest .leader-name membungkus (white-space: normal)', nameRule);
    const nameNoEllipsis = /\.census-richest\s+\.leader-name\s*\{[^}]*overflow:\s*visible[^}]*\}/.test(css);
    check('style.css: aturan mobile .census-richest .leader-name tanpa ellipsis (overflow: visible)', nameNoEllipsis);
    const minCss = fs.readFileSync(new URL('../public/css/style.min.css', import.meta.url), 'utf8');
    check('style.min.css: hasil build segar memuat census-richest', minCss.includes('census-richest'));

    // --- (7) Panel Sensus lain tidak ikut kena class ---
    const otherPanels = [...doc.querySelectorAll('#page .panel')].filter((x) => !x.classList.contains('census-richest'));
    check('#/census: panel lain (TERKUAT, KORAN, dst.) tidak memakai class census-richest',
      otherPanels.length >= 5 && otherPanels.every((x) => !x.querySelector('.census-richest')),
      `panel lain=${otherPanels.length}`);
    const censusText = doc.querySelector('#page')?.textContent || '';
    check('#/census: seksi lain tidak berubah (TERKUAT, KORAN, BEGADANG, KERJA, DAGANG)',
      ['TERKUAT', 'PALING AKTIF KORAN', 'PALING BANYAK BEGADANG', 'PALING RAJIN KERJA', 'PALING BANYAK DAGANG']
        .every((t) => censusText.includes(t)));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[terkaya-mobile-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[terkaya-mobile-dom] ERROR:', e); process.exit(1); });
