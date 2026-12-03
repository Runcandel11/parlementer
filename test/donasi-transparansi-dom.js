// Parlementer — tes DOM transparansi donasi (v6.0.34, jsdom + server sungguhan).
// Membuktikan:
//   (1) Pop-up donasi: TIDAK muncul di mode tes (UA jsdom) — bahkan bila
//       dipanggil langsung; muncul di UA browser sungguhan bila sudah ≥3 jam
//       sejak terakhir tampil/ditutup; TIDAK muncul bila <3 jam; TIDAK
//       muncul di #/donasi; tombol "Donasi Sekarang" menutup + pindah ke
//       #/donasi; tombol "Nanti" menutup + me-reset timer 3 jam.
//   (2) Halaman #/pendapatan-iklan publik: total Rp0 jujur + keterangan
//       "30% dari pendapatan ini didonasikan" + jumlah 30%-nya.
//   (3) Halaman #/peringkat publik: dua seksi (Donasi + Top Up) + keadaan
//       kosong jujur "Belum ada data — admin akan mengisinya."
//   (4) Panel admin: tab "Pendapatan Iklan" + "Leaderboard" di #/admin;
//       halaman #/admin/ad-revenue (input + Simpan) dan
//       #/admin/leaderboards (form tambah per jenis) termuat.
//   (5) Menu drawer (BANTUAN) berisi "Pendapatan Iklan" + "Peringkat";
//       halaman #/donasi menautkan ke kedua halaman baru.
//   (6) Statis: kedua route baru punya entri PAGE_BG; modal #donasi-modal
//       ada di index.html dengan kedua tombolnya.
// Jalankan: node test/donasi-transparansi-dom.js  (atau: npm run test:donasi-transparansi)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3501);
const DB_PATH = testDbPath('/tmp/parlementer-donasi-transparansi.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.82';
// UA browser sungguhan (Chrome desktop) — dipakai untuk membuktikan pop-up
// HANYA nonaktif di mode tes (jsdom), bukan di browser biasa.
const REAL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const POPUP_KEY = 'parlementer_donasi_popup_last';
const HOUR_MS = 3600 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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

// Boot DOM. opts.ua = UA palsu (null = UA jsdom asli); opts.lsSeedMs =
// timestamp awal localStorage untuk key pop-up (null = kosong).
async function bootDom(url, jarFetchFn, base, opts = {}) {
  const html = await (await fetch(base + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      if (opts.ua) {
        try { Object.defineProperty(window.navigator, 'userAgent', { value: opts.ua, configurable: true }); } catch { /* UA tetap jsdom */ }
      }
      if (opts.lsSeedMs !== null && opts.lsSeedMs !== undefined) {
        try { window.localStorage.setItem(POPUP_KEY, String(opts.lsSeedMs)); } catch { /* abaikan */ }
      }
    },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1800);
  // Rantai pop-up (boot → /api/me → pengumuman → pop-up) butuh sedikit waktu.
  await sleep(800);
  return dom;
}
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';
const popupVisible = (dom) => dom.window.document.querySelector('#donasi-modal')?.hidden === false;
const popupLast = (dom) => Number(dom.window.localStorage.getItem(POPUP_KEY) || 0);

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[donasi-transparansi-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'donasi-transparansi-test-secret', ADMIN_BOOTSTRAP_CODE: 'donasi-transparansi-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    // Tunggu server siap (poll hingga 30 detik — start bisa lambat saat
    // 2 full suite paralel di 1,5 CPU).
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[donasi-transparansi-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (0) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.82', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Pemain biasa + admin; keduanya pemain "returning" (tutorial selesai,
    // pengumuman sudah dibaca) supaya pop-up donasi jadi satu-satunya modal
    // yang mungkin muncul saat boot.
    const jar = makeJar(BASE);
    let r = await api(jar, '/api/auth/register', { email: 'domTransparansi@test.local', password: 'rahasia123', username: 'warga_transp' });
    check('Daftar warga_transp (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/tutorial/done', { via: 'test' });
    check('Tandai tutorial selesai (API)', r.status === 200 && r.data.ok);
    r = await api(jar, '/api/announcements/read', { all: true });
    check('Tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);

    const jarADM = makeJar(BASE);
    r = await api(jarADM, '/api/auth/register', { email: 'admin@transp.local', password: 'rahasia123', username: 'tr_admin', admin_code: 'donasi-transparansi-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    r = await api(jarADM, '/api/tutorial/done', { via: 'test' });
    check('Admin: tandai tutorial selesai (API)', r.status === 200 && r.data.ok);
    r = await api(jarADM, '/api/announcements/read', { all: true });
    check('Admin: tandai semua pengumuman dibaca (API)', r.status === 200 && r.data.ok);

    // --- (1) POP-UP: mode tes (UA jsdom) — tidak muncul ---
    const dom1 = track(await bootDom(BASE + '/#/dashboard', jar, BASE));
    check('Mode tes (UA jsdom): UA memang mengandung jsdom', /jsdom/i.test(dom1.window.navigator.userAgent), dom1.window.navigator.userAgent.slice(0, 60));
    check('Mode tes: pop-up TIDAK muncul saat boot', !popupVisible(dom1), `hidden=${dom1.window.document.querySelector('#donasi-modal')?.hidden}`);
    dom1.window.eval('maybeShowDonationPopup()');
    await sleep(300);
    check('Mode tes: pop-up TIDAK muncul walau dipanggil langsung', !popupVisible(dom1));

    // --- (1b) POP-UP: UA browser sungguhan, belum pernah tampil → muncul ---
    const dom2 = track(await bootDom(BASE + '/#/dashboard', jar, BASE, { ua: REAL_UA }));
    check('UA palsu terpasang (Chrome, bukan jsdom)', dom2.window.navigator.userAgent.includes('Chrome/126'), dom2.window.navigator.userAgent.slice(0, 60));
    check('UA browser + pertama kali: pop-up MUNCUL saat boot', popupVisible(dom2), `hidden=${dom2.window.document.querySelector('#donasi-modal')?.hidden}`);
    const modalTxt = dom2.window.document.querySelector('#donasi-modal')?.textContent || '';
    check('Isi pop-up menyebut QRIS', modalTxt.includes('QRIS'), modalTxt.slice(0, 120));
    check('Pop-up punya tombol "Donasi Sekarang"', !!dom2.window.document.querySelector('#donasi-modal-go'));
    check('Pop-up punya tombol "Nanti"', !!dom2.window.document.querySelector('#donasi-modal-later'));
    check('Pop-up mencatat timestamp saat DITAMPILKAN', Math.abs(popupLast(dom2) - Date.now()) < 60 * 1000, `last=${popupLast(dom2)} now=${Date.now()}`);
    // Tombol "Nanti" menutup + me-reset timer; pemanggilan ulang tidak memunculkan lagi.
    const lastBefore = popupLast(dom2);
    dom2.window.document.querySelector('#donasi-modal-later').click();
    await sleep(300);
    check('Tombol "Nanti" menutup pop-up', !popupVisible(dom2));
    check('Tombol "Nanti" me-reset timer (timestamp diperbarui)', popupLast(dom2) >= lastBefore, `before=${lastBefore} after=${popupLast(dom2)}`);
    dom2.window.eval('maybeShowDonationPopup()');
    await sleep(300);
    check('Pop-up TIDAK muncul lagi di boot yang sama (<3 jam)', !popupVisible(dom2));

    // --- (1c) POP-UP: terakhir tampil 1 jam lalu → tidak muncul ---
    const dom3 = track(await bootDom(BASE + '/#/dashboard', jar, BASE, { ua: REAL_UA, lsSeedMs: Date.now() - 1 * HOUR_MS }));
    check('Terakhir tampil 1 jam lalu: pop-up TIDAK muncul', !popupVisible(dom3));
    check('Tanpa tampil: timestamp lama TIDAK diubah', Math.abs(popupLast(dom3) - (Date.now() - 1 * HOUR_MS)) < 60 * 1000, `last=${popupLast(dom3)}`);

    // --- (1d) POP-UP: terakhir tampil 4 jam lalu → muncul; "Donasi Sekarang" → #/donasi ---
    const dom4 = track(await bootDom(BASE + '/#/dashboard', jar, BASE, { ua: REAL_UA, lsSeedMs: Date.now() - 4 * HOUR_MS }));
    check('Terakhir tampil 4 jam lalu: pop-up MUNCUL', popupVisible(dom4));
    dom4.window.document.querySelector('#donasi-modal-go').click();
    await sleep(1200);
    check('Tombol "Donasi Sekarang" menutup pop-up', !popupVisible(dom4));
    check('Tombol "Donasi Sekarang" pindah ke #/donasi', dom4.window.location.hash === '#/donasi', `hash=${dom4.window.location.hash}`);
    check('Halaman #/donasi termuat setelah klik', pageText(dom4).includes('GOLD PARLAMENTUM'));

    // --- (1e) POP-UP: boot langsung di #/donasi (4 jam lalu) → tidak muncul ---
    const dom5 = track(await bootDom(BASE + '/#/donasi', jar, BASE, { ua: REAL_UA, lsSeedMs: Date.now() - 4 * HOUR_MS }));
    check('Boot di #/donasi: pop-up TIDAK muncul', !popupVisible(dom5));

    // --- (2) HALAMAN #/pendapatan-iklan (publik, pakai dom2 yang sudah login) ---
    dom2.window.location.hash = '#/pendapatan-iklan';
    await sleep(1200);
    check('Route #/pendapatan-iklan: hash jadi #/pendapatan-iklan', dom2.window.location.hash === '#/pendapatan-iklan', `hash=${dom2.window.location.hash}`);
    const revTxt = pageText(dom2);
    check('Halaman pendapatan iklan menampilkan total Rp0 (jujur)', revTxt.includes('Rp0'), revTxt.slice(0, 200));
    check('Halaman pendapatan iklan menyebut "30% dari pendapatan ini didonasikan"', revTxt.includes('30% dari pendapatan ini didonasikan'), revTxt.slice(0, 300));
    check('Halaman pendapatan iklan menautkan ke #/donasi', !!dom2.window.document.querySelector('#page a[href="#/donasi"]'));
    check('Halaman pendapatan iklan menautkan ke #/peringkat', !!dom2.window.document.querySelector('#page a[href="#/peringkat"]'));

    // --- (3) HALAMAN #/peringkat (publik) ---
    dom2.window.location.hash = '#/peringkat';
    await sleep(1200);
    check('Route #/peringkat: hash jadi #/peringkat', dom2.window.location.hash === '#/peringkat', `hash=${dom2.window.location.hash}`);
    const rankTxt = pageText(dom2);
    check('Halaman peringkat punya seksi Leaderboard Donasi', rankTxt.includes('LEADERBOARD DONASI'), rankTxt.slice(0, 300));
    check('Halaman peringkat punya seksi Leaderboard Top Up', rankTxt.includes('LEADERBOARD TOP UP'), rankTxt.slice(0, 300));
    check('Keadaan kosong jujur (2× "Belum ada data")', (rankTxt.match(/Belum ada data — admin akan mengisinya\./g) || []).length === 2, rankTxt.slice(0, 400));
    check('Halaman peringkat menautkan ke #/donasi', !!dom2.window.document.querySelector('#page a[href="#/donasi"]'));

    // --- (4) PANEL ADMIN ---
    const domA = track(await bootDom(BASE + '/#/admin/ad-revenue', jarADM, BASE));
    const admTxt = pageText(domA);
    check('Panel #/admin/ad-revenue termuat', admTxt.includes('PENDAPATAN WEBSITE DARI IKLAN'), admTxt.slice(0, 200));
    check('Panel ad-revenue punya input angka', !!domA.window.document.querySelector('#ad-rev-amount'));
    check('Panel ad-revenue punya tombol Simpan', !!domA.window.document.querySelector('#btn-ad-rev-save'));
    check('Panel ad-revenue menampilkan total saat ini (Rp0)', admTxt.includes('Rp0'), admTxt.slice(0, 300));
    domA.window.location.hash = '#/admin/leaderboards';
    await sleep(1200);
    const lbTxt = pageText(domA);
    check('Panel #/admin/leaderboards termuat', lbTxt.includes('LEADERBOARD DONASI') && lbTxt.includes('LEADERBOARD TOP UP'), lbTxt.slice(0, 300));
    check('Panel leaderboard punya form tambah Donasi', !!domA.window.document.querySelector('[data-lb-add="donasi"]'));
    check('Panel leaderboard punya form tambah Top Up', !!domA.window.document.querySelector('[data-lb-add="topup"]'));
    // Tab admin di halaman utama #/admin.
    domA.window.location.hash = '#/admin';
    await sleep(1200);
    check('Tab "Pendapatan Iklan" ada di #/admin', !!domA.window.document.querySelector('#page [data-goto="#/admin/ad-revenue"]'));
    check('Tab "Leaderboard" ada di #/admin', !!domA.window.document.querySelector('#page [data-goto="#/admin/leaderboards"]'));

    // --- (5) MENU DRAWER + TAUTAN DARI #/donasi ---
    const navRev = dom2.window.document.querySelector('#drawer-nav .nav-item[data-route="pendapatan-iklan"]');
    check('Drawer berisi menu "Pendapatan Iklan" (data-route=pendapatan-iklan)', !!navRev, navRev?.textContent.trim());
    check('Menu drawer Pendapatan Iklan memakai ikon SVG (bukan emoji)', !!navRev?.querySelector('.ico svg'));
    const navRank = dom2.window.document.querySelector('#drawer-nav .nav-item[data-route="peringkat"]');
    check('Drawer berisi menu "Peringkat" (data-route=peringkat)', !!navRank, navRank?.textContent.trim());
    check('Menu drawer Peringkat memakai ikon SVG (bukan emoji)', !!navRank?.querySelector('.ico svg'));
    dom2.window.location.hash = '#/donasi';
    await sleep(1200);
    check('Halaman #/donasi menautkan ke #/pendapatan-iklan', !!dom2.window.document.querySelector('#page a[href="#/pendapatan-iklan"]'));
    check('Halaman #/donasi menautkan ke #/peringkat', !!dom2.window.document.querySelector('#page a[href="#/peringkat"]'));

    // --- (6) STATIS ---
    const appJs = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('PAGE_BG: route pendapatan-iklan ada', appJs.includes("'pendapatan-iklan': 'shop'"), 'pendapatan-iklan');
    check('PAGE_BG: route peringkat ada', appJs.includes("peringkat: 'city'"), 'peringkat');
    const idxHtml = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    check('index.html: modal #donasi-modal ada', idxHtml.includes('id="donasi-modal"'));
    check('index.html: tombol #donasi-modal-go ada', idxHtml.includes('id="donasi-modal-go"'));
    check('index.html: tombol #donasi-modal-later ada', idxHtml.includes('id="donasi-modal-later"'));
    const gText = await (await fetch(BASE + '/js/guide-data.js')).text();
    check('guide-data.js: entri toko-15 ada', gText.includes("id: 'toko-15'"));
    check('guide-data.js: entri toko-16 ada', gText.includes("id: 'toko-16'"));
    check('guide-data.js: toko-14 menyebut pop-up 3 jam', gText.includes("id: 'toko-14'") && gText.includes('3 jam'));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[donasi-transparansi-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
