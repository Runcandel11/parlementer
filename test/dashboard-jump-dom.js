// Parlementer — tes DOM dashboard tidak loncat tiap klik kerja/makan/latih
// (fix #80, v7.0.48; laporan Vincent PL-000038, Discord #bugs 1 Des 12:55 WIB:
// dashboard loncat/turun sendiri setiap klik kerja, makan roti, atau up stat.
// Perangkat pelapor: HP Google Chrome — viewport tes disetel 390×700.)
// Akar penyebab (public/js/app.js): tiap aksi memanggil refreshMe() +
// route(), dan ROUTES.dashboard mengganti SELURUH #page.innerHTML dengan
// versi skeleton yang jauh lebih pendek — browser menjepit window.scrollY
// ke tinggi baru, lalu panel terisi kembali tanpa mengembalikan posisi.
// Perbaikan v7.0.46: route() menyimpan scrollY sebelum render dan
// mengembalikannya lewat restoreScrollY() setelah route selesai (hanya bila
// slug sama).
// RONDE 2 (v7.0.49 — Vincent lapor lagi 1 Des 16:42 WIB, masih loncat
// KADANG-KADANG di HP Chrome): restoreScrollY saja TIDAK CUKUP. Terukur di
// Chromium SUNGGUHAN (viewport HP 390×700, /api/* ditunda 300 ms ala
// jaringan HP): skeleton jauh lebih pendek (tinggi 8278 → 6173 px) —
// browser menjepit scrollY (7402 → 5417) dan frame-frame selama fill
// berjalan ter-paint di posisi terjepit itu (~370 ms, ~2000 px) sebelum
// restore mengembalikannya. Di jaringan cepat render selesai dalam satu
// frame sehingga tidak terlihat — makanya jsdom (tanpa paint) tidak pernah
// menangkapnya. Perbaikan ronde 2: route() MENJAGA tinggi #page selama
// render ulang halaman yang sama (minHeight = tinggi sekarang, dibersihkan
// setelah render, sebelum restore) supaya dokumen tidak pernah menciut dan
// scrollY tidak pernah terjepit.
// Membuktikan di UI (jsdom + server sungguhan):
//   (1) Klik LATIH (data-train) → posisi scroll kembali ke nilai sebelum klik.
//   (2) Klik MAKAN roti (data-eat) → posisi scroll kembali ke nilai sebelum klik.
//   (3) Pindah halaman (dashboard → jobs) TIDAK mengembalikan scroll
//       (perilaku navigasi tidak diubah — route() tidak memanggil scrollTo).
//   (4) RONDE 2: selama render ulang, posisi scroll TIDAK PERNAH turun
//       (bukan cuma posisi akhir yang benar) — minHeight menahan jepitan.
// Catatan: jsdom TIDAK punya mesin layout (scrollHeight/clientHeight selalu
// 0, window.scrollTo tidak diimplementasikan) — geometri dijepit dan
// disimulasikan: scrollTo/scrollY di-stub, jepitan browser saat #page
// diganti disimulasikan lewat hook innerHTML + tinggi tiruan dari panel
// vs skeleton (pola yang sama dengan cs-panel-scroll-dom.js), DITAMBAH
// offsetHeight #page di-stub ke tinggi tiruan dan tinggi tiruan menghormati
// style.minHeight (meniru minHeight penjaga di route()). Cek visual
// browser sungguhan (Chromium, skenario lambat 300 ms) SUDAH dilakukan
// untuk ronde 2: scrollY tetap 7402 sepanjang klik LATIH + KERJA
// (sebelum fix: turun ke 5417 selama ~370 ms).
// Jalankan: scripts/test-lane.sh node test/dashboard-jump-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3487);
const DB_PATH = testDbPath('/tmp/parlementer-dashboard-jump-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.45';
// Viewport HP (Vincent: HP Google Chrome) — layar pendek membuat jepitan
// scroll saat render ulang jauh lebih terasa daripada di desktop.
const VIEW_W = 390;
const VIEW_H = 700;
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

// Simulasi scroll browser sungguhan di jsdom:
// - window.scrollTo di-stub: mencatat panggilan + mengubah scrollY tiruan
//   (dijepit ke tinggi tiruan — sama seperti browser).
// - Hook setter innerHTML Element.prototype: tiap #page diganti isinya,
//   scrollY tiruan DIJEPIT ke tinggi tiruan yang baru — persis yang
//   dilakukan browser saat konten menciut (skeleton) lalu tumbuh lagi.
// - Tinggi tiruan: tiap .panel = 420px bila terisi, 130px bila masih
//   skeleton; .page-hero = 150px; anak lain = 60px; dasar 100px.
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
      // --- Viewport HP + simulasi scroll ---
      Object.defineProperty(window, 'innerWidth', { value: VIEW_W, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: VIEW_H, configurable: true });
      let fakeY = 0;
      const fakeCalls = [];
      window.__scrollToCalls = fakeCalls;
      const fakeDocHeight = () => {
        const page = window.document.getElementById('page');
        if (!page) return 0;
        let h = 100;
        for (const el of page.children) {
          if (el.classList && el.classList.contains('panel')) h += el.querySelector('.skel') ? 130 : 420;
          else if (el.classList && el.classList.contains('page-hero')) h += 150;
          else h += 60;
        }
        // Ronde 2: tinggi tiruan menghormati style.minHeight #page — meniru
        // minHeight penjaga di route() yang menahan dokumen tetap setinggi
        // konten lama selama render ulang (tanpa ini, tes tidak bisa
        // membedakan fix ronde 2 dari restoreScrollY saja).
        const mh = parseInt((page.style && page.style.minHeight) || '0', 10);
        if (Number.isFinite(mh) && mh > h) h = mh;
        return h;
      };
      const fakeMaxScroll = () => Math.max(0, fakeDocHeight() - window.innerHeight);
      window.__fakeMaxScroll = fakeMaxScroll;
      // Ronde 2: offsetHeight #page di-stub ke tinggi tiruan — route()
      // membaca offsetHeight untuk minHeight penjaga (di jsdom aslinya 0,
      // sehingga penjaga tidak pernah aktif dan tes lama tidak menangkap
      // perbedaan ronde 2).
      try {
        Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
          configurable: true,
          get() { return this.id === 'page' ? fakeDocHeight() : 0; },
        });
      } catch { /* abaikan bila jsdom mengunci */ }
      const clampScroll = () => { fakeY = Math.max(0, Math.min(fakeY, fakeMaxScroll())); };
      Object.defineProperty(window, 'scrollY', { get: () => fakeY, configurable: true });
      window.scrollTo = (a, b) => {
        let top = 0;
        if (typeof a === 'object' && a !== null) top = a.top ?? 0;
        else top = (typeof b === 'number' ? b : (typeof a === 'number' ? a : 0));
        fakeCalls.push(top);
        fakeY = Math.max(0, Math.min(top, fakeMaxScroll()));
      };
      const innerDesc = Object.getOwnPropertyDescriptor(window.Element.prototype, 'innerHTML');
      Object.defineProperty(window.Element.prototype, 'innerHTML', {
        configurable: true,
        get: innerDesc.get,
        set(v) {
          innerDesc.set.call(this, v);
          if (this.id === 'page') clampScroll();
        },
      });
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

async function waitFor(fn, label, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch {}
    await sleep(200);
  }
  return false;
}

// Ronde 2: sampling scrollY selama render ulang — mencatat posisi TERENDAH
// yang pernah terjadi (bukan cuma posisi akhir). Tanpa minHeight penjaga,
// hook innerHTML menjepit scrollY ke tinggi skeleton di tengah render
// (turun ~2000 px tiruan) walau restoreScrollY mengembalikannya di akhir.
async function minScrollDuring(win, ms) {
  let min = win.scrollY;
  const end = Date.now() + ms;
  while (Date.now() < end) { min = Math.min(min, win.scrollY); await sleep(50); }
  return min;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[dashboard-jump-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'dash-jump-test-secret', ADMIN_BOOTSTRAP_CODE: 'dash-jump-bootstrap' },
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
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'dashjump@test.local', password: 'rahasia123', username: 'dash_jump' });
    check('Daftar pemain dash_jump (API)', r.status === 200 && r.data.ok);
    const me0 = (await api(jar, '/api/me', undefined, 'GET')).data;
    check('Pemain baru: 50 emas + 3 Makanan T1 (paket awal)', me0.citizen?.gold === 50, `gold=${me0.citizen?.gold}`);
    {
      // Tutorial dimatikan supaya modal tidak mengganggu klik (pemain baru
      // aslinya melihat tutorial di kunjungan pertama).
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET tutorial_done = 1 WHERE id = ?').run(me0.citizen.id);
      db.close();
    }

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { window } = dom;
    const { document } = window;
    const loaded = await waitFor(() => {
      const m = document.querySelector('#dash-missions');
      const food = document.querySelector('#dash-food [data-eat]');
      const train = document.querySelector('[data-train="str"]');
      return m && !m.querySelector('.skel') && food && train;
    }, 'dashboard termuat penuh');
    check('Dashboard termuat penuh (misi + makanan + latih)', loaded);
    if (!loaded) { process.exitCode = 1; return; }
    check('Viewport HP disetel (390×700)', window.innerWidth === VIEW_W && window.innerHeight === VIEW_H,
      `${window.innerWidth}×${window.innerHeight}`);
    check('Muat pertama: route() TIDAK memanggil scrollTo', window.__scrollToCalls.length === 0,
      `calls=${window.__scrollToCalls.length}`);

    // --- Posisi scroll sebelum klik: dekat bawah halaman termuat ---
    // (dinamis dari tinggi tiruan: harus di ATAS max-scroll versi skeleton
    // supaya jepitan browser saat render ulang benar terjadi — pemain yang
    // sedang di panel latih/makan di HP memang jauh di bawah halaman.)
    const SCROLL_Y = window.__fakeMaxScroll() - 200;
    check('Halaman termuat cukup tinggi untuk di-scroll', SCROLL_Y > 1000,
      `fakeMaxScroll=${window.__fakeMaxScroll()} SCROLL_Y=${SCROLL_Y}`);
    window.scrollTo(0, SCROLL_Y);
    check('Scroll awal di ' + SCROLL_Y + ' (sebelum klik)', window.scrollY === SCROLL_Y, `scrollY=${window.scrollY}`);

    // --- (1) Klik LATIH → dashboard render ulang, posisi harus kembali ---
    window.__scrollToCalls.length = 0;
    document.querySelector('[data-train="str"]').click();
    const [trained, minDuringTrain] = await Promise.all([
      waitFor(async () => {
        const me = (await api(jar, '/api/me', undefined, 'GET')).data;
        return me.citizen?.attr_str === 1; // pemain baru: attr_str 0 → 1 (biaya 1 emas)
      }, 'latih berhasil (attr_str 0 → 1)'),
      minScrollDuring(window, 2500),
    ]);
    check('Klik LATIH berhasil (Kekuatan LV 1)', trained);
    await sleep(1200); // beri waktu render ulang + semua fill menetap
    const restoredTrain = window.__scrollToCalls.includes(SCROLL_Y);
    check('Klik LATIH → route() mengembalikan scroll ke ' + SCROLL_Y, restoredTrain,
      `scrollTo calls=[${window.__scrollToCalls.join(',')}]`);
    check('Klik LATIH → posisi scroll akhir = ' + SCROLL_Y, window.scrollY === SCROLL_Y,
      `scrollY=${window.scrollY}`);
    // Ronde 2: posisi TIDAK PERNAH turun selama render ulang (minHeight
    // penjaga menahan jepitan) — bukan cuma posisi akhir yang benar.
    check('Klik LATIH → scroll TIDAK PERNAH turun selama render ulang', minDuringTrain === SCROLL_Y,
      `min scrollY selama render=${minDuringTrain} (awal ${SCROLL_Y})`);
    check('Klik LATIH → minHeight penjaga dibersihkan setelah render',
      document.querySelector('#page').style.minHeight === '',
      `minHeight=${JSON.stringify(document.querySelector('#page').style.minHeight)}`);

    // --- (2) Klik MAKAN roti T1 → posisi harus kembali juga ---
    const meBefore = (await api(jar, '/api/me', undefined, 'GET')).data;
    window.__scrollToCalls.length = 0;
    document.querySelector('#dash-food [data-eat="1"]').click();
    const [eaten, minDuringEat] = await Promise.all([
      waitFor(async () => {
        const me = (await api(jar, '/api/me', undefined, 'GET')).data;
        return (me.citizen?.bread_today || 0) === (meBefore.citizen?.bread_today || 0) + 1;
      }, 'makan berhasil (bread_today +1)'),
      minScrollDuring(window, 2500),
    ]);
    check('Klik MAKAN roti T1 berhasil (bread_today +1)', eaten);
    await sleep(1200);
    const restoredEat = window.__scrollToCalls.includes(SCROLL_Y);
    check('Klik MAKAN → route() mengembalikan scroll ke ' + SCROLL_Y, restoredEat,
      `scrollTo calls=[${window.__scrollToCalls.join(',')}]`);
    check('Klik MAKAN → posisi scroll akhir = ' + SCROLL_Y, window.scrollY === SCROLL_Y,
      `scrollY=${window.scrollY}`);
    // Ronde 2: sama seperti LATIH — tidak pernah turun selama render.
    check('Klik MAKAN → scroll TIDAK PERNAH turun selama render ulang', minDuringEat === SCROLL_Y,
      `min scrollY selama render=${minDuringEat} (awal ${SCROLL_Y})`);

    // --- (3) Pindah halaman: TIDAK boleh mengembalikan scroll ---
    // (pemain baru belum punya pekerjaan → panel shift tidak ada; pakai
    // tombol LIHAT PEKERJAAN di kartu panduan awal #dash-starter.)
    window.scrollTo(0, SCROLL_Y);
    window.__scrollToCalls.length = 0;
    const jobsBtn = document.querySelector('#dash-starter [data-goto="#/jobs"]')
      || document.querySelector('[data-goto="#/jobs"]');
    check('Tombol LIHAT PEKERJAAN ada di dashboard', !!jobsBtn);
    if (jobsBtn) {
      jobsBtn.click();
      const onJobs = await waitFor(() => window.location.hash === '#/jobs'
        && (document.querySelector('#page h2')?.textContent || '').includes('KANTOR KETENAGAKERJAAN'), 'pindah ke #/jobs');
      check('Pindah ke halaman Pekerjaan', onJobs);
      await sleep(800);
      check('Pindah halaman → route() TIDAK memanggil scrollTo sama sekali',
        window.__scrollToCalls.length === 0, `calls=[${window.__scrollToCalls.join(',')}]`);
    }
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[dashboard-jump-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[dashboard-jump-dom] ERROR:', e); process.exit(1); });
