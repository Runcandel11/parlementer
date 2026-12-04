// Parlementer — tes DOM Panduan Panah Kronik (v7.0.15, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) CTA overlay Kronik kini "Selesaikan Kronikmu" (data-kronik-guide,
//       BUKAN "Lanjutkan Kronik" lagi); menekannya MEMULAI panduan: lapisan
//       panduan muncul, panah berdenyut menunjuk #btn-crate (tugas pertama
//       yang belum selesai: 'claim' — "Ambil pasokan harian"), gelembung
//       menampilkan "Babak I · Ambil pasokan harian";
//   (3) Setelah tugas selesai (klaim pasokan via API): panduan OTOMATIS
//       lanjut ke tugas berikutnya ('job' — "Dapatkan pekerjaan"),
//       navigasi ke #/jobs, panah menunjuk tombol LAMAR [data-apply];
//   (4) "Lewati panduan" menghentikan panduan (lapisan hilang, tidak ada
//       lagi target ber-outline emas);
//   (5) Tugas pasif (level5 — belum Level 5) TIDAK ditunjuk ke tempat
//       kosong: gelembung penjelasan di tengah layar (tanpa panah) +
//       tombol "Lanjut ke tugas berikut"; menekannya lanjut ke tugas
//       berikutnya ('party');
//   (6) Babak selesai tapi belum diklaim: panah menunjuk tombol
//       KLAIM +10 EMAS di #/chronicle;
//   (7) Semua babak selesai + diklaim: panduan berakhir dengan gelembung
//       ucapan selesai (dipanggil langsung karena tidak ada tombol mulai
//       bila tidak ada pekerjaan tersisa);
//   (8) Bahasa Inggris: CTA overlay "Finish Your Chronicle";
//   (9) Statis: entri panduan harian-15 ada (total 252); kunci i18n
//       dash.kronikGuide.* ada di kamus id + en; CSS panduan ada;
//       halaman #/chronicle punya tombol "Selesaikan Kronikmu" saat
//       masih ada pekerjaan tersisa.
//   (11) EXPLORE (ganti 'travel' 3 Des 2026, saran Khangkoeng): panduan
//       tugas 'explore' (Babak II pertama) menunjuk peta besar di #/map —
//       tidak lagi mengharuskan bepergian ke wilayah lain, cukup melihat peta.
// Murni tampilan + navigasi — suite ini tidak mengubah aturan/tugas/hadiah Kronik.
// Jalankan: node test/kronik-panduan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3520);
const DB_PATH = testDbPath('/tmp/parlementer-kronik-panduan-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.20';
const ALL_TASK_KEYS = ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country',
  'explore', 'buy', 'sell', 'chat5', 'company', 'fx', 'level5', 'party', 'law', 'vote', 'attack', 'article'];
const CH1_KEYS = ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country'];
const CH2_KEYS = ['explore', 'buy', 'sell', 'chat5'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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

async function bootDom(url, jarFetchFn, presets = {}) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      if (presets.lang) {
        try { window.localStorage.setItem('parlementer_lang', presets.lang); } catch {}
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
  return dom;
}

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

function guideBubbleText(dom) {
  return dom.window.document.querySelector('#kronik-guide-bubble')?.textContent || '';
}
function guideLayerVisible(dom) {
  const layer = dom.window.document.querySelector('#kronik-guide-layer');
  return !!layer && !layer.hidden;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[kronik-panduan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'kronik-panduan-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[kronik-panduan-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.20', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (9a) Statis: panduan + i18n + CSS + kode mesin panduan.
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("Panduan harian-15 'Panduan Panah Kronik' ada (total 252 entri)",
      guideText.includes("id: 'harian-15'") && guideCount === 252, `count=${guideCount}`);
    const i18nText = await (await fetch(BASE + '/js/i18n.js')).text();
    const idBlock = i18nText.slice(i18nText.indexOf('id: {'), i18nText.indexOf('en: {'));
    const enBlock = i18nText.slice(i18nText.indexOf('en: {'));
    const guideKeys = ['dash.kronikGuide.cta', 'dash.kronikGuide.step', 'dash.kronikGuide.skip',
      'dash.kronikGuide.next', 'dash.kronikGuide.done', 'dash.kronikGuide.claimStep',
      'dash.kronikGuide.taskDone', 'dash.kronikGuide.passiveLevel5', 'dash.kronikGuide.passiveLaw',
      'dash.kronikGuide.passiveVote', 'dash.kronikGuide.passiveAttack', 'dash.kronikGuide.passiveFront',
      'dash.kronikGuide.notFound', 'dash.kronikGuide.allSkipped'];
    const missingKeys = guideKeys.filter((k) => !idBlock.includes(`'${k}':`) || !enBlock.includes(`'${k}':`));
    check(`i18n: ${guideKeys.length} kunci dash.kronikGuide.* ada di kamus id + en`, missingKeys.length === 0, missingKeys.join(','));
    const cssText = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: .kronik-guide-target + #kronik-guide-bubble + kronikGuideBounce ada',
      cssText.includes('.kronik-guide-target') && cssText.includes('#kronik-guide-bubble') && cssText.includes('kronikGuideBounce'),
      'css panduan ada');
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: mesin panduan (startKronikGuide + KRONIK_GUIDE_TASKS + data-kronik-guide) ada',
      appText.includes('function startKronikGuide') && appText.includes('KRONIK_GUIDE_TASKS')
      && appText.includes('data-kronik-guide') && appText.includes('kronik-guide-layer'),
      'mesin panduan ada');

    const jarA = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domKroP@test.local', password: 'rahasia123', username: 'warga_kro_pa' });
    check('Daftar warga_kro_pa (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);
    const meA = await (await jarA('/api/me')).json();
    const citizenA = meA.citizen.id;
    check('warga_kro_pa punya citizen id', !!citizenA, `citizen=${citizenA}`);

    // (2) CTA overlay "Selesaikan Kronikmu" memulai panduan (tugas 'claim').
    const domA = track(await bootDom(BASE + '/#/dashboard', jarA));
    const ovA = await waitFor(() => domA.window.document.querySelector('#kronik-overlay'));
    check('Overlay tampil di dashboard (babak belum selesai)', !!ovA);
    const docA = domA.window.document;
    const ctaA = docA.querySelector('#kronik-overlay [data-kronik-guide]');
    check('Overlay: tombol "Selesaikan Kronikmu" (data-kronik-guide) ada',
      !!ctaA && (ctaA.textContent || '').includes('Selesaikan Kronikmu'), ctaA?.textContent || '');
    check('Overlay: TIDAK ada lagi tombol "Lanjutkan Kronik"',
      !(docA.querySelector('#kronik-overlay')?.textContent || '').includes('Lanjutkan Kronik'));
    ctaA?.click();
    const bubbleClaim = await waitFor(() => {
      const t = guideBubbleText(domA);
      return t.includes('Ambil pasokan harian') ? t : null;
    }, 10000);
    check('Panduan mulai: lapisan terlihat + gelembung "Babak I · Ambil pasokan harian"',
      guideLayerVisible(domA) && !!bubbleClaim, bubbleClaim?.slice(0, 80) || '');
    const crateTarget = docA.querySelector('#btn-crate.kronik-guide-target');
    check('Panduan: panah menunjuk #btn-crate (outline emas .kronik-guide-target)', !!crateTarget);
    const arrowA = docA.querySelector('#kronik-guide-arrow');
    check('Panduan: panah berdenyut terlihat', !!arrowA && arrowA.style.display !== 'none');

    // (3) Tugas selesai → otomatis lanjut ke tugas berikutnya ('job').
    const rc = await api(jarA, '/api/claim', {});
    check('Klaim pasokan harian via API (tugas claim selesai)', rc.status === 200 && rc.data.ok, `status=${rc.status}`);
    const bubbleJob = await waitFor(() => {
      const t = guideBubbleText(domA);
      return t.includes('Dapatkan pekerjaan') ? t : null;
    }, 12000);
    check("Panduan lanjut OTOMATIS ke 'job' setelah claim selesai",
      !!bubbleJob, bubbleJob?.slice(0, 80) || '');
    check('Panduan: navigasi ke #/jobs untuk tugas job',
      domA.window.location.hash === '#/jobs', `hash=${domA.window.location.hash}`);
    const applyTarget = await waitFor(() => domA.window.document.querySelector('[data-apply].kronik-guide-target'), 8000);
    check('Panduan: panah menunjuk tombol LAMAR [data-apply] di #/jobs', !!applyTarget);

    // (4) "Lewati panduan" menghentikan panduan.
    docA.querySelector('#kronik-guide-bubble [data-kg-skip]')?.click();
    await sleep(400);
    check('Lewati panduan: lapisan hilang + tidak ada target ber-outline',
      !guideLayerVisible(domA) && !docA.querySelector('.kronik-guide-target'));

    // (5) Tugas pasif level5: gelembung penjelasan (tanpa panah) + Lanjut.
    const db = new DatabaseSync(DB_PATH);
    const markDone = (cid, keys) => {
      for (const k of keys) db.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(cid, k, Date.now());
    };
    markDone(citizenA, [...CH1_KEYS.filter((k) => k !== 'claim'), ...CH2_KEYS, 'company', 'fx']);
    // Babak 1 (8/8) dan Babak 2 (4/4) kini selesai — klaim dulu hadiah
    // keduanya, supaya langkah panduan pertama benar-benar 'level5'
    // (bukan klaim babak yang didahulukan mesin panduan: babak selesai
    // tapi belum diklaim selalu didahulukan).
    const rc1 = await api(jarA, '/api/chronicle/claim', { chapter: 1 });
    check('Setup level5: klaim hadiah Babak 1 (8/8) via API', rc1.status === 200 && rc1.data.ok, `status=${rc1.status}`);
    const rc2 = await api(jarA, '/api/chronicle/claim', { chapter: 2 });
    check('Setup level5: klaim hadiah Babak 2 (4/4) via API', rc2.status === 200 && rc2.data.ok, `status=${rc2.status}`);
    const domA5 = track(await bootDom(BASE + '/#/dashboard', jarA));
    const docA5 = domA5.window.document;
    const ovA5 = await waitFor(() => docA5.querySelector('#kronik-overlay'));
    check('Setup level5: overlay tampil lagi (Babak 3 aktif)', !!ovA5);
    docA5.querySelector('#kronik-overlay [data-kronik-guide]')?.click();
    const bubbleLv5 = await waitFor(() => {
      const t = guideBubbleText(domA5);
      return t.includes('Capai Level 5') ? t : null;
    }, 10000);
    check('Tugas pasif level5: gelembung menampilkan tugas "Capai Level 5"',
      !!bubbleLv5, bubbleLv5?.slice(0, 100) || '');
    const arrowA5 = docA5.querySelector('#kronik-guide-arrow');
    check('Tugas pasif level5: TIDAK ada panah (gelembung penjelasan saja)',
      !arrowA5 || arrowA5.style.display === 'none');
    check('Tugas pasif level5: tombol "Lanjut ke tugas berikut" ada',
      !!docA5.querySelector('#kronik-guide-bubble [data-kg-next]'));
    docA5.querySelector('#kronik-guide-bubble [data-kg-next]')?.click();
    const bubbleParty = await waitFor(() => {
      const t = guideBubbleText(domA5);
      return t.includes('Gabung atau dirikan partai') ? t : null;
    }, 12000);
    check("Lanjut: panduan pindah ke tugas 'party' setelah level5 dilewati",
      !!bubbleParty, bubbleParty?.slice(0, 80) || '');
    db.close();

    // (6) Babak selesai tapi belum diklaim: panah menunjuk tombol KLAIM.
    const jarB = makeJar(BASE);
    const rb = await api(jarB, '/api/auth/register', { email: 'domKroPb@test.local', password: 'rahasia123', username: 'warga_kro_pb' });
    check('Daftar warga_kro_pb (API)', rb.status === 200 && rb.data.ok, `status=${rb.status}`);
    const meB = await (await jarB('/api/me')).json();
    const citizenB = meB.citizen.id;
    const db2 = new DatabaseSync(DB_PATH);
    for (const k of CH1_KEYS) db2.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(citizenB, k, Date.now());
    db2.close();
    const domB = track(await bootDom(BASE + '/#/dashboard', jarB));
    const docB = domB.window.document;
    const ovB = await waitFor(() => docB.querySelector('#kronik-overlay'));
    check('Setup klaim: overlay tampil (Babak 1 selesai, belum diklaim)', !!ovB);
    docB.querySelector('#kronik-overlay [data-kronik-guide]')?.click();
    const claimTarget = await waitFor(() => docB.querySelector('[data-chronicle="1"].kronik-guide-target'), 12000);
    check('Panduan klaim: navigasi ke #/chronicle + panah menunjuk KLAIM Babak 1',
      !!claimTarget && domB.window.location.hash === '#/chronicle', `hash=${domB.window.location.hash}`);
    const bubbleClaimB = guideBubbleText(domB);
    check('Panduan klaim: gelembung "Klaim hadiah +10 emas"',
      bubbleClaimB.includes('Klaim hadiah +10 emas'), bubbleClaimB.slice(0, 100));
    docB.querySelector('#kronik-guide-bubble [data-kg-skip]')?.click();
    await sleep(300);

    // (10) Halaman #/chronicle punya tombol panduan saat masih ada pekerjaan.
    const domBCh = track(await bootDom(BASE + '/#/chronicle', jarB));
    const chronBtn = await waitFor(() => domBCh.window.document.querySelector('#page [data-kronik-guide]'), 8000);
    check('Halaman #/chronicle: tombol "Selesaikan Kronikmu" ada saat masih ada pekerjaan',
      !!chronBtn && (chronBtn.textContent || '').includes('Selesaikan Kronikmu'));

    // (7) Semua babak selesai + diklaim: gelembung ucapan selesai.
    for (const k of ALL_TASK_KEYS.filter((k) => !CH1_KEYS.includes(k))) {
      const db3 = new DatabaseSync(DB_PATH);
      db3.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(citizenB, k, Date.now());
      db3.close();
    }
    for (let ch = 1; ch <= 5; ch++) {
      const r = await api(jarB, '/api/chronicle/claim', { chapter: ch });
      check(`Klaim Babak ${ch} warga_kro_pb (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    }
    const domBDone = track(await bootDom(BASE + '/#/dashboard', jarB));
    check('Semua babak selesai + diklaim: overlay TIDAK muncul',
      !domBDone.window.document.querySelector('#kronik-overlay'));
    check('window.startKronikGuide tersedia untuk dipanggil tes',
      typeof domBDone.window.startKronikGuide === 'function');
    domBDone.window.startKronikGuide();
    const bubbleDone = await waitFor(() => {
      const t = guideBubbleText(domBDone);
      return t.includes('Semua babak Kronik selesai') ? t : null;
    }, 8000);
    check('Panduan: semua selesai → gelembung ucapan selesai',
      !!bubbleDone, bubbleDone?.slice(0, 80) || '');

    // (8) Bahasa Inggris: CTA overlay berbahasa Inggris.
    const domEn = track(await bootDom(BASE + '/#/dashboard', jarA, { lang: 'en' }));
    const ovEn = await waitFor(() => domEn.window.document.querySelector('#kronik-overlay'));
    const ctaEn = domEn.window.document.querySelector('#kronik-overlay [data-kronik-guide]');
    check('EN: CTA overlay "Finish Your Chronicle"',
      !!ovEn && (ctaEn?.textContent || '').includes('Finish Your Chronicle'), ctaEn?.textContent || '');

    // (11) EXPLORE (ganti 'travel' 3 Des 2026, saran Khangkoeng): panduan
    // tugas 'explore' (Babak 2) menunjuk peta besar di #/map — tidak lagi
    // mengharuskan bepergian ke wilayah lain, cukup melihat peta.
    const jarC = makeJar(BASE);
    const rc3 = await api(jarC, '/api/auth/register', { email: 'domKroPc@test.local', password: 'rahasia123', username: 'warga_kro_pc' });
    check('Daftar warga_kro_pc (API)', rc3.status === 200 && rc3.data.ok, `status=${rc3.status}`);
    const meC = await (await jarC('/api/me')).json();
    const citizenC = meC.citizen.id;
    const dbC = new DatabaseSync(DB_PATH);
    for (const k of CH1_KEYS) dbC.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(citizenC, k, Date.now());
    dbC.close();
    const rcC1 = await api(jarC, '/api/chronicle/claim', { chapter: 1 });
    check('Setup explore: klaim hadiah Babak 1 (8/8) via API', rcC1.status === 200 && rcC1.data.ok, `status=${rcC1.status}`);
    const domC = track(await bootDom(BASE + '/#/dashboard', jarC));
    const docC = domC.window.document;
    const ovC = await waitFor(() => docC.querySelector('#kronik-overlay'));
    check('Setup explore: overlay tampil (Babak 2 aktif, tugas explore pertama)', !!ovC);
    docC.querySelector('#kronik-overlay [data-kronik-guide]')?.click();
    // Satu snapshot konsisten (gelembung + target + hash) dalam satu
    // waitFor: begitu peta dimuat, kunjungan 'explore' langsung tercatat
    // dan poller panduan (2 detik) akan lanjut ke tugas berikutnya — jadi
    // ketiga fakta harus dibaca selagi langkah 'explore' masih aktif.
    const snapExplore = await waitFor(() => {
      const t = guideBubbleText(domC);
      const tgt = docC.querySelector('#big-map.kronik-guide-target');
      if (t.includes('Lihat peta dunia dan wilayah lain') && tgt && domC.window.location.hash === '#/map') return { t, tgt };
      return null;
    }, 12000);
    check('Panduan explore: gelembung "Babak II · Lihat peta dunia dan wilayah lain"',
      !!snapExplore, snapExplore?.t?.slice(0, 100) || '');
    check('Panduan explore: navigasi ke #/map + panah menunjuk peta besar [#big-map]',
      !!snapExplore?.tgt && domC.window.location.hash === '#/map', `hash=${domC.window.location.hash}`);
    check('Panduan explore: TIDAK ada pesan "Mungkin syaratnya belum terpenuhi"',
      !(guideBubbleText(domC) || '').includes('Mungkin syaratnya belum terpenuhi'));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[kronik-panduan-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[kronik-panduan-dom] ERROR:', e); process.exitCode = 1; });
