// Parlementer — tes DOM skeleton dashboard (v5.7.8).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) Placeholder tiap panel dashboard mengikuti bentuk kartu aslinya
//       (ubin makanan 96px, ubin peta 52px, kartu inventaris 78px,
//       sel stat, bar misi 8px) — bukan lagi teks "Memuat…" polos;
//   (2) Teks "Memuat…" tetap ada tapi disembunyikan visual
//       (.visually-hidden) supaya pembaca layar + tes progresif tetap
//       membacanya, dan panel non-grid memakai role="status";
//   (3) Skeleton tampil selagi API panel tertahan, lalu hilang total
//       begitu data tiba (diganti konten asli) — tanpa lompatan kelas
//       (tile skeleton BUKAN .food-card/.map-tile, jadi tidak dihitung
//       sebagai konten);
//   (4) Shimmer memakai animasi skeleton halaman yang sama (1.2s) dan
//       dimatikan oleh prefers-reduced-motion.
// Referensi (bukan karangan): https://www.frontendhelpers.com/css-skeleton-loader
// dan https://www.fatcowwebdesign.com/how-to-design-a-skeleton-loading-screen-css-techniques-and-ux-best-practices/
// (cocokkan bentuk akhir; 3–5 item per daftar; aria-busy/role status;
//  shimmer lambat ~1.4–2 dtk; diam bila reduced-motion).
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi shimmer
// dibuktikan lewat nilai CSS-nya. Periksa visual akhir tetap di HP pemilik.
// Jalankan: node test/skeleton-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-skeleton-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.90';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[skeleton-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'skeleton-dom-test-secret' },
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
    if (!up) { console.log('[skeleton-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.90', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1+4) Statis: CSS skeleton dashboard ---
    const css = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: ubin skeleton makanan 96px (setinggi .food-card)', css.includes('.skel-tile { height: 96px; margin: 0; }'));
    check('CSS: ubin skeleton peta 52px (setinggi .map-tile)', css.includes('.skel-map { height: 52px; margin: 0; }'));
    check('CSS: kartu skeleton inventaris 78px (setinggi .inv-card)', css.includes('.skel-inv { height: 78px; margin: 0; }'));
    check('CSS: bar skeleton misi 8px (setinggi .bar progres)', css.includes('.skel-bar { height: 8px; margin: 4px 0 10px; }'));
    check('CSS: .visually-hidden menyembunyikan teks tapi tetap terbaca', /\.visually-hidden\s*\{[^}]*position:\s*absolute;[^}]*clip:\s*rect\(0 0 0 0\)/.test(css));
    check('CSS: shimmer skeleton 1.2s (sama dengan skeleton halaman)', css.includes('animation: skel-shimmer 1.2s ease-in-out infinite;'));
    check('CSS: reduced-motion mematikan shimmer skeleton', /@media \(prefers-reduced-motion: reduce\) \{\s*\.skel \{ animation: none; \}\s*\}/.test(css));

    // --- (2) Statis: app.js — tiap panel dashboard punya skeleton ---
    const js = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    const count = (re) => (js.match(re) || []).length;
    check('app.js: 5 ubin skeleton makanan (T1–T5)', count(/skel-tile/g) === 5, `${count(/skel-tile/g)} ubin`);
    check('app.js: 8 ubin skeleton peta (2 baris)', count(/skel-map/g) === 8, `${count(/skel-map/g)} ubin`);
    check('app.js: 3 kartu skeleton inventaris', count(/skel-inv/g) === 3, `${count(/skel-inv/g)} kartu`);
    check('app.js: 3 bar skeleton misi', count(/skel-bar/g) === 3, `${count(/skel-bar/g)} bar`);
    check('app.js: 10 teks "Memuat…" tersembunyi visual (satu per panel)', count(/class="visually-hidden">Memuat…/g) === 10, `${count(/class="visually-hidden">Memuat…/g)} teks`);
    // 5 panel dashboard + 1 skeleton halaman yang sudah ada (app.js: "Memuat halaman")
    // + 1 log inspeksi rekening (deposito v7.0.33).
    // Panel ke-5: "Selama Kamu Pergi" (v6.0.5, Squad D) — placeholder skeleton, bukan teks polos.
    check('app.js: 7 role="status" total (5 panel dashboard + 1 skeleton halaman + 1 log inspeksi)', count(/role="status" aria-label="Memuat/g) === 7, `${count(/role="status" aria-label="Memuat/g)} panel`);
    for (const label of ['Memuat kartu wilayah', 'Memuat konvoi', 'Memuat misi harian', 'Memuat kronik', 'Memuat ringkasan kepergian']) {
      check(`app.js: panel dashboard punya role="status" ("${label}")`, js.includes(`role="status" aria-label="${label}"`));
    }
    check('app.js: grid angka dunia berisi 4 sel skeleton', count(/<div class="stat-cell"><div class="skel skel-p"/g) === 4, `${count(/<div class="stat-cell"><div class="skel skel-p"/g)} sel`);
    for (const id of ['dash-food', 'dash-map-tiles', 'dash-numbers-grid', 'dash-region-body', 'dash-inv-grid', 'dash-convoy-body', 'dash-missions', 'kronik-card', 'dash-away']) {
      const i = js.indexOf(`id="${id}"`);
      const slice = i >= 0 ? js.slice(i, i + 2500) : '';
      check(`app.js: panel #${id} placeholder-nya skeleton (bukan teks polos)`, slice.includes('skel'));
    }
    // Panel peta #/map kini skeleton juga (UI fluid v5.7.22 ganti
    // <p>Memuat…</p> jadi .skel) — tidak ada lagi "Memuat…" polos.
    check('app.js: 0 "Memuat…" polos tersisa (panel peta #/map kini skeleton)',
      count(/Memuat…<\/p>/g) === 0 && js.slice(js.indexOf('map-panel-body'), js.indexOf('map-panel-body') + 200).includes('skel'),
      `${count(/Memuat…<\/p>/g)} tersisa`);

    // --- (3) Live: skeleton tampil selagi API tertahan, hilang saat data tiba ---
    const html = await (await fetch(BASE + '/')).text();
    const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
    dom = new JSDOM(htmlNoFonts, {
      url: BASE + '/',
 // agar fetch relatif & script/style lokal dimuat dari server
      resources: 'usable',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) { window.fetch = fetch; },
    });
    const { window } = dom;
    const { document } = window;
    await new Promise((resolve) => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve);
      setTimeout(resolve, 5000);
    });
    await sleep(500);

    const meRevamp = {
      user: { id: 1, username: 'warga_tes', publicId: 'PL-000099', is_banned: false },
      citizen: { id: 1, user_id: 1, username: 'warga_tes', energy: 100, energyCap: 100, gold: 500, usd: 500, xp: 0, level: 1, fatigue: 0, energy_spent_today: 0, bread_today: 0, last_claim_date: '2000-01-01', attr_str: 0, attr_edu: 0, attr_eco: 0, isPremium: false },
      region: { id: 1, name: 'Jakarta' }, party: null, job: null, activeWars: [],
      votingLaws: [], unread: 0, unreadDm: 0, xpNext: 5, world: { day: 3 }, population: 9,
    };
    const chronicleMock = { chapters: [
      { chapter: 1, title: 'Roti dan Kerja', reward: 10, done: 0, total: 8, claimed: false, tasks: [
        { key: 'claim', label: 'Ambil pasokan harian', done: false },
        { key: 'job', label: 'Dapatkan pekerjaan', done: false },
        { key: 'shift', label: 'Kerjakan satu giliran', done: false },
        { key: 'eat', label: 'Isi ulang energi dengan roti', done: false },
        { key: 'map', label: 'Jelajahi peta', done: false },
        { key: 'market', label: 'Lihat pasar', done: false },
        { key: 'country', label: 'Kunjungi halaman negara', done: false },
        { key: 'train', label: 'Latih satu atribut', done: false },
      ] },
      { chapter: 2, title: 'Warga Aktif', reward: 25, done: 0, total: 4, claimed: false, tasks: [
        { key: 'bread', label: 'Makan jatah roti harian (10)', done: false },
        { key: 'chat', label: 'Tulis 5 pesan obrolan', done: false },
        { key: 'buy', label: 'Beli sesuatu di pasar', done: false },
        { key: 'sell', label: 'Pasang penawaran jual', done: false },
      ] },
      { chapter: 3, title: 'Pebisnis Muda', reward: 25, done: 0, total: 4, claimed: false, tasks: [
        { key: 'company', label: 'Dirikan perusahaan', done: false },
        { key: 'fx', label: 'Cetak Rupiah dari emas', done: false },
        { key: 'level5', label: 'Capai Level 5', done: false },
        { key: 'party', label: 'Gabung atau dirikan partai', done: false },
      ] },
      { chapter: 4, title: 'Politisi', reward: 25, done: 0, total: 2, claimed: false, tasks: [
        { key: 'law', label: 'Usulkan undang-undang', done: false },
        { key: 'vote', label: 'Ikut memilih dalam pemilu', done: false },
      ] },
      { chapter: 5, title: 'Pejuang', reward: 30, done: 0, total: 2, claimed: false, tasks: [
        { key: 'attack', label: 'Serang di garis depan perang', done: false },
        { key: 'article', label: 'Tulis satu artikel pers', done: false },
      ] },
    ] };
    const regionsMock = { mine: 1, regions: Array.from({ length: 17 }, (_, i) => ({
      id: i + 1, name: i === 0 ? 'Jakarta' : `Wilayah ${i + 1}`, population: 2, country_name: null,
    })) };
    window.eval('ME = ' + JSON.stringify(meRevamp));
    window.eval('window.__holdPanels = true');
    window.eval('window.__releasers = []');
    window.api = async (path, opts) => {
      const panelPaths = ['/api/missions', '/api/chronicle', '/api/inventory', '/api/stats', '/api/regions', '/api/convoy'];
      if (panelPaths.includes(path) && window.__holdPanels) {
        await new Promise((resolve) => { window.__releasers.push(resolve); });
      }
      if (path === '/api/me') return meRevamp;
      if (path === '/api/missions') return { missions: [
        { key: 'energy', label: 'Habiskan 500 energi', progress: 0, target: 500, claimed: false },
        { key: 'bread', label: 'Makan jatah roti harian (10)', progress: 0, target: 10, claimed: false },
        { key: 'chat', label: 'Tulis 5 pesan obrolan', progress: 0, target: 5, claimed: false },
      ] };
      if (path === '/api/chronicle') return chronicleMock;
      if (path === '/api/inventory') return { items: [{ name: 'Makanan', tier: 1, qty: 3, ref_usd: 9 }], totalQty: 3, marketValue: 27 };
      if (path === '/api/stats') return { world: { population: 2, countries: 0, regions: 17, freeRegions: 17 },
        myRegion: { id: 1, name: 'Jakarta', population: 2, country_name: null, city_score: 5, rank: 1, health: 5, education: 5, military: 5, industry: 5, electricity: 5, capacity: 100, resource_bonus: null, rebellion: 0, warActive: false, mySupport: false } };
      if (path === '/api/regions') return regionsMock;
      if (path === '/api/convoy') return { used: 1, slots: 1, convoys: [{ building: 'hospital', expires_at: Date.now() + 86400000 }], buildings: [{ type: 'hospital', name: 'Rumah Sakit Lapangan' }] };
      if (opts?.method === 'POST') return { ok: true };
      throw new Error('api tak terduga: ' + path);
    };
    window.location.hash = '#/dashboard';
    window.eval('route()');
    // Tunggu cangkang dashboard tampil (hero), selagi API panel tertahan.
    let hero = false;
    for (let i = 0; i < 40 && !hero; i++) { await sleep(50); hero = !!document.querySelector('.profile-hero-name'); }
    check('dashboard: cangkang tampil selagi API panel tertahan', hero);

    const q = (sel) => document.querySelectorAll(sel).length;
    check('skeleton: 5 ubin makanan tampil selagi API tertahan', q('#dash-food .skel-tile') === 5, `${q('#dash-food .skel-tile')} ubin`);
    check('skeleton: 8 ubin peta tampil selagi API tertahan', q('#dash-map-tiles .skel-map') === 8, `${q('#dash-map-tiles .skel-map')} ubin`);
    check('skeleton: 4 sel angka dunia tampil selagi API tertahan', q('#dash-numbers-grid .stat-cell .skel') === 12, `${q('#dash-numbers-grid .stat-cell .skel')} blok`);
    check('skeleton: kartu wilayah skeleton tampil selagi API tertahan', q('#dash-region-body [role="status"] .skel') >= 3, `${q('#dash-region-body [role="status"] .skel')} blok`);
    check('skeleton: 3 kartu inventaris tampil selagi API tertahan', q('#dash-inv-grid .skel-inv') === 3, `${q('#dash-inv-grid .skel-inv')} kartu`);
    check('skeleton: konvoi skeleton tampil selagi API tertahan', q('#dash-convoy-body [role="status"] .skel') === 2, `${q('#dash-convoy-body [role="status"] .skel')} blok`);
    check('skeleton: 3 baris misi skeleton tampil selagi API tertahan', q('#dash-missions .skel-bar') === 3, `${q('#dash-missions .skel-bar')} bar`);
    check('skeleton: kronik skeleton tampil selagi API tertahan', q('#kronik-card [role="status"] .skel') === 4, `${q('#kronik-card [role="status"] .skel')} blok`);
    check('skeleton: belum ada kartu makanan asli selagi API tertahan', q('#dash-food .food-card') === 0);
    check('skeleton: belum ada ubin peta asli selagi API tertahan', q('#dash-map-tiles .map-tile') === 0);
    check('skeleton: teks "Memuat…" masih terbaca (tersembunyi visual) selagi API tertahan',
      document.querySelector('#dash-missions')?.textContent.includes('Memuat'));

    // Lepas API panel, tunggu isi.
    window.eval('window.__holdPanels = false; (window.__releasers || []).forEach((r) => r()); window.__releasers = []');
    await sleep(800);
    check('skeleton: tidak ada lagi .skel di dashboard setelah data tiba', q('#page .skel') === 0, `${q('#page .skel')} sisa`);
    check('skeleton: 5 kartu makanan asli tampil setelah data tiba', q('#dash-food .food-card') === 5, `${q('#dash-food .food-card')} kartu`);
    check('skeleton: 17 ubin peta asli tampil setelah data tiba', q('#dash-map-tiles .map-tile') === 17, `${q('#dash-map-tiles .map-tile')} ubin`);
    check('skeleton: angka dunia terisi (Populasi Dunia) setelah data tiba', (document.querySelector('#dash-numbers-grid')?.textContent || '').includes('Populasi Dunia'));
    check('skeleton: kartu wilayah terisi (DITEMPATKAN DI) setelah data tiba', (document.querySelector('#dash-region-body')?.textContent || '').includes('DITEMPATKAN DI'));
    check('skeleton: inventaris terisi setelah data tiba', (document.querySelector('#dash-inv-grid')?.textContent || '').includes('Makanan'));
    check('skeleton: konvoi terisi (1/1 slot) setelah data tiba', (document.querySelector('#dash-convoy-body')?.textContent || '').includes('1/1 slot'));
    check('skeleton: misi terisi (Habiskan 500 energi) setelah data tiba', (document.querySelector('#dash-missions')?.textContent || '').includes('Habiskan 500 energi'));
    check('skeleton: kronik terisi (0/20) setelah data tiba', (document.querySelector('#kronik-card')?.textContent || '').includes('0/20'));
    check('skeleton: teks "Memuat…" hilang setelah data tiba', !(document.querySelector('#dash-missions')?.textContent || '').includes('Memuat'));
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[skeleton-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
