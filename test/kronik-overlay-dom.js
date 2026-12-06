// Parlementer — tes DOM overlay Kronik di dashboard (v7.0.10, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) Bila masih ada babak Kronik yang belum selesai/diklaim: kartu overlay
//       tampil di ATAS dashboard (sebelum #dash-starter) — judul "KRONIKMU
//       WAJIB DISELESAIKAN", babak aktif pertama (Babak I "Roti dan Kerja"),
//       progres "0/8 tugas", hadiah "+10 emas", tombol "Selesaikan Kronikmu"
//       (data-kronik-guide — memulai Panduan Panah Kronik, v7.0.15);
//   (3) Tombol X menutup overlay untuk sesi itu;
//   (4) Setelah reload (boot jsdom baru, babak masih belum selesai): overlay
//       muncul LAGI (tutup hanya sesi ini — bukan flag permanen);
//   (5) Dengan bahasa Inggris aktif: judul + CTA overlay berbahasa Inggris;
//   (6) Walau kartu KRONIKMU disembunyikan via "LEWATI PELATIHAN"
//       (localStorage parlementer_kronik_hide='1'): overlay TETAP muncul
//       (keputusan bos 19:40 WIB — overlay pengingat wajib, bukan kartu);
//   (7) Bila semua babak sudah selesai DAN diklaim: overlay TIDAK muncul.
// Murni tampilan — suite ini tidak mengubah aturan/tugas/hadiah Kronik.
// Jalankan: node test/kronik-overlay-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3513);
const DB_PATH = testDbPath('/tmp/parlementer-kronik-overlay-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.74';
// Semua kunci tugas Kronik (Babak 1–5, 20 tugas) — untuk menandai selesai via DB.
const ALL_TASK_KEYS = ['claim', 'job', 'shift', 'train', 'eat', 'map', 'market', 'country',
  'explore', 'buy', 'sell', 'chat5', 'company', 'fx', 'level5', 'party', 'law', 'vote', 'attack', 'article'];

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
      if (presets.kronikHide) {
        try { window.localStorage.setItem('parlementer_kronik_hide', '1'); } catch {}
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[kronik-overlay-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'kronik-overlay-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domA2 = null;
  let domEn = null;
  let domHide = null;
  let domDone = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[kronik-overlay-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.74', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domKroA@test.local', password: 'rahasia123', username: 'warga_kro_a' });
    check('Daftar warga_kro_a (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);
    const meA = await (await jarA('/api/me')).json();
    const citizenA = meA.citizen.id;
    check('warga_kro_a punya citizen id', !!citizenA, `citizen=${citizenA}`);
    const ch0 = await (await jarA('/api/chronicle')).json();
    const ch1 = (ch0.chapters || []).find((c) => c.chapter === 1);
    check('GET /api/chronicle (baru): Babak 1 belum selesai (0/8, belum diklaim)',
      !!ch1 && ch1.done === 0 && ch1.total === 8 && ch1.claimed === false, JSON.stringify(ch1));

    // (2) Overlay tampil di atas dashboard (babak belum selesai).
    domA = await bootDom(BASE + '/#/dashboard', jarA);
    const ovA = await waitFor(() => domA.window.document.querySelector('#kronik-overlay'));
    check('Overlay tampil di dashboard saat ada babak belum selesai', !!ovA, ovA ? ovA.textContent.slice(0, 80) : 'tidak ada');
    const docA = domA.window.document;
    const txtA = ovA?.textContent || '';
    check('Overlay: judul "KRONIKMU WAJIB DISELESAIKAN"', txtA.includes('KRONIKMU WAJIB DISELESAIKAN'), txtA.slice(0, 60));
    check('Overlay: babak aktif Babak I "Roti dan Kerja"', txtA.includes('Roti dan Kerja'), txtA.slice(0, 80));
    check('Overlay: progres "0/8 tugas" + hadiah "+10 emas"', txtA.includes('0/8 tugas') && txtA.includes('+10 emas'), txtA.slice(0, 120));
    const cta = docA.querySelector('#kronik-overlay [data-kronik-guide]');
    check('Overlay: tombol "Selesaikan Kronikmu" (memulai panduan) ada', !!cta && (cta.textContent || '').includes('Selesaikan Kronikmu'), cta?.textContent || '');
    const slot = docA.querySelector('#kronik-overlay-slot');
    const starter = docA.querySelector('#dash-starter');
    // Slot overlay pemilu (#election-overlay-slot, v6.0.40) juga tinggal di
    // atas dashboard — slot Kronik tidak selalu bersebelahan langsung dengan
    // #dash-starter; yang ditegaskan: slot ADA dan berada SEBELUM
    // #dash-starter dalam urutan dokumen.
    check('Overlay: slot berada SEBELUM #dash-starter (paling atas dashboard)',
      !!slot && !!starter && (slot.compareDocumentPosition(starter) & domA.window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      `slot=${!!slot} starter=${!!starter}`);

    // (3) Tombol X menutup overlay untuk sesi itu.
    docA.querySelector('[data-kronik-dismiss]')?.click();
    await sleep(300);
    check('Tutup (X): overlay hilang dari dashboard', !docA.querySelector('#kronik-overlay'));

    // (4) Reload (boot jsdom baru, babak masih belum selesai): overlay muncul LAGI.
    domA2 = await bootDom(BASE + '/#/dashboard', jarA);
    const ovA2 = await waitFor(() => domA2.window.document.querySelector('#kronik-overlay'));
    check('Reload: overlay muncul LAGI selama babak belum selesai', !!ovA2);

    // (5) Bahasa Inggris: judul + CTA overlay berbahasa Inggris.
    domEn = await bootDom(BASE + '/#/dashboard', jarA, { lang: 'en' });
    const ovEn = await waitFor(() => domEn.window.document.querySelector('#kronik-overlay'));
    const ctaEn = domEn.window.document.querySelector('#kronik-overlay [data-kronik-guide]');
    check('EN: overlay berbahasa Inggris (YOUR CHRONICLE MUST BE FINISHED + Finish Your Chronicle)',
      !!ovEn && (ovEn.textContent || '').includes('YOUR CHRONICLE MUST BE FINISHED') && (ctaEn?.textContent || '').includes('Finish Your Chronicle'),
      ovEn?.textContent?.slice(0, 60) || '');

    // (6) Kartu disembunyikan via LEWATI: kartu hilang, overlay TETAP muncul.
    domHide = await bootDom(BASE + '/#/dashboard', jarA, { kronikHide: true });
    const ovHide = await waitFor(() => domHide.window.document.querySelector('#kronik-overlay'));
    check('LEWATI: kartu #kronik-card disembunyikan', !domHide.window.document.querySelector('#kronik-card'));
    check('LEWATI: overlay TETAP muncul walau kartu disembunyikan', !!ovHide);

    // (7) Semua babak selesai + diklaim: overlay TIDAK muncul.
    const db = new DatabaseSync(DB_PATH);
    for (const k of ALL_TASK_KEYS) {
      db.prepare('INSERT OR IGNORE INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?)').run(citizenA, k, Date.now());
    }
    for (let ch = 1; ch <= 5; ch++) {
      const r = await api(jarA, '/api/chronicle/claim', { chapter: ch });
      check(`Klaim Babak ${ch} (API)`, r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    }
    const chDone = await (await jarA('/api/chronicle')).json();
    check('GET /api/chronicle: semua babak done penuh + diklaim',
      (chDone.chapters || []).every((c) => c.done === c.total && c.claimed === true),
      JSON.stringify((chDone.chapters || []).map((c) => `${c.chapter}:${c.done}/${c.total}${c.claimed ? '✓' : ''}`)));
    db.close();
    domDone = await bootDom(BASE + '/#/dashboard', jarA);
    await sleep(2500);
    check('Semua babak selesai + diklaim: TIDAK ada overlay di dashboard', !domDone.window.document.querySelector('#kronik-overlay'));
  } finally {
    try { domA?.window.close(); } catch {}
    try { domA2?.window.close(); } catch {}
    try { domEn?.window.close(); } catch {}
    try { domHide?.window.close(); } catch {}
    try { domDone?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[kronik-overlay-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[kronik-overlay-dom] ERROR:', e); process.exitCode = 1; });
