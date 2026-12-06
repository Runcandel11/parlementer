// Parlementer — tes DOM jam WIB live di HUD (v8.0.58, Lane 3).
// Pill jam di dompet HUD menampilkan waktu Indonesia Barat saat ini
// (HH:MM:SS, zona Asia/Jakarta) dan berdetak tiap detik; saat jam ganda
// XP (16:00–20:00 WIB) pill beraksen emas + lencana ×2:
//   (1) #hud-clock ada di dalam #app (tidak muncul di layar login),
//       role="timer", berlabel "Jam WIB saat ini" (i18n hud.clock, id + en),
//       berisi ikon 🕐 + span #hud-clock-hm / #hud-clock-s / #hud-clock-x2;
//   (2) hudClockFormat memakai zona Asia/Jakarta (UTC+7): 09:08:07 UTC
//       → "16:08:07"; batas hari: 16:59:59 UTC → "23:59:59",
//       17:00:00 UTC → "00:00:00";
//   (3) hudClockIsDoubleXp: 15:59:59 WIB false, 16:00:00 true,
//       19:59:59 true, 20:00:00 false;
//   (4) hudClockTick(waktu): mengisi #hud-clock-hm / #hud-clock-s,
//       menempel/melepas .is-double-xp + hidden lencana ×2, mengembalikan
//       string "HH:MM:SS";
//   (5) Live: setelah boot, isi pill cocok pola HH:MM:SS dan detiknya
//       BERUBAH dalam ~2 detik (interval 1 detik jalan);
//   (6) Aset hud-clock.min.js tersaji + terdaftar ?v=8.0.71;
//   (7) CSS .hud-pill-clock + .is-double-xp + .hud-clock-x2 ada di
//       style ter-minify; detik disembunyikan di layar ≤480px;
//   (8) initHudClock idempotent (panggil kedua → false);
//   (9) Kunci i18n hud.clock + hud.clock.title ada di id + en.
//   (10) v8.0.71 — tooltip pill HIDUP (hudClockTitle, ikut I18N.getLang):
//        tanggal lengkap id-ID + status jam ganda + hitung mundur menit
//        ke batas berikutnya: 16:30 WIB → "Sabtu, 5 Desember 2026 —
//        Jam ganda XP aktif · berakhir 20:00 WIB (tersisa 3 j 30 mnt)";
//        10:00 WIB → "…mulai 16:00 WIB (6 j 0 mnt lagi)"; 21:00 WIB →
//        "…besok 16:00 WIB (19 j 0 mnt lagi)"; 15:59 WIB → "0 j 1 mnt";
//        en: "Saturday, 5 December 2026 — Double XP active · ends 20:00
//        WIB (3h 30m left)"; hudClockTick mengisi pill.title tiap tick.
// Jalankan: TEST_LANE=3 node test/hud-clock-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3515);
const DB_PATH = testDbPath('/tmp/parlementer-hud-clock-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.71';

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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetchFn; },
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[hud-clock-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'hud-clock-dom-test-secret' },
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
    if (!up) return;

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domClock@test.local', password: 'rahasia123', username: 'warga_jam' });
    check('Daftar warga_jam (API)', r.status === 200 && r.data.ok);

    // (6) Aset modul tersaji + terdaftar dengan ?v= versi saat ini.
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: hud-clock.min.js ber-?v=8.0.71', indexHtml.includes('/js/hud-clock.min.js?v=8.0.71'));
    const modRes = await fetch(BASE + '/js/hud-clock.min.js');
    check('/js/hud-clock.min.js tersaji 200', modRes.status === 200, `status=${modRes.status}`);
    const modText = await modRes.text();
    check('hud-clock.min.js memuat initHudClock', modText.includes('initHudClock'));

    // (7) CSS jam ada di style ter-minify.
    const css = await (await fetch(BASE + '/css/style.min.css')).text();
    check('style.min.css: aturan .hud-pill-clock ada', css.includes('.hud-pill-clock'));
    check('style.min.css: .is-double-xp beraksen emas', css.includes('.hud-pill-clock.is-double-xp'));
    check('style.min.css: lencana .hud-clock-x2 ada', css.includes('.hud-clock-x2'));
    check('style.min.css: detik disembunyikan ≤480px', css.includes('.hud-clock-s') && /max-width:\s*480px/.test(css));

    // (9) Kunci i18n ada di id + en (cek sumber i18n.js).
    const i18nSrc = await (await fetch(BASE + '/js/i18n.js')).text();
    check("i18n: kunci 'hud.clock' ada", i18nSrc.includes("'hud.clock'"));
    check("i18n: kunci 'hud.clock.title' ada", i18nSrc.includes("'hud.clock.title'"));
    check("i18n: 'Jam WIB saat ini' (id)", i18nSrc.includes('Jam WIB saat ini'));
    check("i18n: 'Current Western Indonesia Time' (en)", i18nSrc.includes('Current Western Indonesia Time'));

    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { window, document } = dom.window;

    // (1) Pill ada di dalam #app, berlabel i18n, berisi ikon + 3 span.
    const pill = document.querySelector('#hud-clock');
    check('#hud-clock ada di dalam #app', !!pill && !!pill.closest('#app'));
    check('#hud-clock role="timer"', pill?.getAttribute('role') === 'timer', `role=${pill?.getAttribute('role')}`);
    check('aria-label "Jam WIB saat ini" (i18n id)', pill?.getAttribute('aria-label') === 'Jam WIB saat ini', `aria-label=${pill?.getAttribute('aria-label')}`);
    check('#hud-clock berisi ikon 🕐', (pill?.textContent || '').includes('🕐'));
    const hm = document.querySelector('#hud-clock-hm');
    const s = document.querySelector('#hud-clock-s');
    const x2 = document.querySelector('#hud-clock-x2');
    check('#hud-clock-hm ada', !!hm);
    check('#hud-clock-s ada', !!s);
    check('#hud-clock-x2 ada', !!x2);

    // (8) initHudClock idempotent: sudah jalan saat boot → false.
    check('window.initHudClock terekspos + idempotent', typeof window.initHudClock === 'function' && window.initHudClock() === false);

    // (2) Format memakai zona Asia/Jakarta (UTC+7), bukan jam lokal.
    const fmt = window.hudClockFormat;
    check('(2) 09:08:07 UTC → "16:08:07" WIB', fmt(new Date('2026-12-05T09:08:07Z')) === '16:08:07', `dapat=${fmt(new Date('2026-12-05T09:08:07Z'))}`);
    check('(2) 16:59:59 UTC → "23:59:59" WIB', fmt(new Date('2026-12-05T16:59:59Z')) === '23:59:59');
    check('(2) 17:00:00 UTC → "00:00:00" WIB (ganti hari)', fmt(new Date('2026-12-05T17:00:00Z')) === '00:00:00');

    // (3) Batas jam ganda XP 16:00–20:00 WIB (09:00–13:00 UTC).
    const dbl = window.hudClockIsDoubleXp;
    check('(3) 15:59:59 WIB bukan jam ganda', dbl(new Date('2026-12-05T08:59:59Z')) === false);
    check('(3) 16:00:00 WIB jam ganda', dbl(new Date('2026-12-05T09:00:00Z')) === true);
    check('(3) 19:59:59 WIB jam ganda', dbl(new Date('2026-12-05T12:59:59Z')) === true);
    check('(3) 20:00:00 WIB bukan jam ganda', dbl(new Date('2026-12-05T13:00:00Z')) === false);

    // (4) hudClockTick mengisi span + menempel/melepas aksen ×2.
    const tick = window.hudClockTick;
    check('(4) tick 16:30 WIB → "16:30:00"', tick(new Date('2026-12-05T09:30:00Z')) === '16:30:00');
    check('(4) tick 16:30: #hud-clock-hm "16:30"', hm.textContent === '16:30', `hm=${hm.textContent}`);
    check('(4) tick 16:30: #hud-clock-s ":00"', s.textContent === ':00', `s=${s.textContent}`);
    check('(4) tick 16:30: pill .is-double-xp + ×2 tampil', pill.classList.contains('is-double-xp') && x2.hidden === false);
    check('(4) tick 10:00 WIB → "10:00:00"', tick(new Date('2026-12-05T03:00:00Z')) === '10:00:00');
    check('(4) tick 10:00: .is-double-xp lepas + ×2 sembunyi', !pill.classList.contains('is-double-xp') && x2.hidden === true);

    // (10) Tooltip pill hidup: tanggal + status jam ganda + hitung mundur.
    const titleFn = window.hudClockTitle;
    check('(10) window.hudClockTitle terekspos', typeof titleFn === 'function');
    check('(10) 16:30 WIB id: aktif, tersisa 3 j 30 mnt', titleFn(new Date('2026-12-05T09:30:00Z'), 'id') === 'Sabtu, 5 Desember 2026 — Jam ganda XP aktif · berakhir 20:00 WIB (tersisa 3 j 30 mnt)', `dapat=${titleFn(new Date('2026-12-05T09:30:00Z'), 'id')}`);
    check('(10) 10:00 WIB id: mulai 16:00, 6 j 0 mnt lagi', titleFn(new Date('2026-12-05T03:00:00Z'), 'id') === 'Sabtu, 5 Desember 2026 — Jam ganda XP mulai 16:00 WIB (6 j 0 mnt lagi)');
    check('(10) 21:00 WIB id: besok 16:00, 19 j 0 mnt lagi', titleFn(new Date('2026-12-05T14:00:00Z'), 'id') === 'Sabtu, 5 Desember 2026 — Jam ganda XP besok 16:00 WIB (19 j 0 mnt lagi)');
    check('(10) 15:59 WIB id: 0 j 1 mnt lagi', titleFn(new Date('2026-12-05T08:59:00Z'), 'id') === 'Sabtu, 5 Desember 2026 — Jam ganda XP mulai 16:00 WIB (0 j 1 mnt lagi)');
    check('(10) 16:30 WIB en: Double XP active, 3h 30m left', titleFn(new Date('2026-12-05T09:30:00Z'), 'en') === 'Saturday, 5 December 2026 — Double XP active · ends 20:00 WIB (3h 30m left)', `dapat=${titleFn(new Date('2026-12-05T09:30:00Z'), 'en')}`);
    check('(10) 10:00 WIB en: starts 16:00, in 6h 0m', titleFn(new Date('2026-12-05T03:00:00Z'), 'en') === 'Saturday, 5 December 2026 — Double XP starts 16:00 WIB (in 6h 0m)');
    check('(10) 21:00 WIB en: tomorrow 16:00, in 19h 0m', titleFn(new Date('2026-12-05T14:00:00Z'), 'en') === 'Saturday, 5 December 2026 — Double XP tomorrow 16:00 WIB (in 19h 0m)');
    tick(new Date('2026-12-05T09:30:00Z'));
    check('(10) tick 16:30 mengisi pill.title (id, bahasa aktif)', pill.title === 'Sabtu, 5 Desember 2026 — Jam ganda XP aktif · berakhir 20:00 WIB (tersisa 3 j 30 mnt)', `title=${pill.title}`);
    tick(new Date('2026-12-05T03:00:00Z'));
    check('(10) tick 10:00 mengisi pill.title (mulai 16:00)', pill.title === 'Sabtu, 5 Desember 2026 — Jam ganda XP mulai 16:00 WIB (6 j 0 mnt lagi)', `title=${pill.title}`);

    // (5) Live: isi pill cocok pola + detik BERUBAH (interval 1 detik).
    tick(); // kembalikan ke jam berjalan
    const reHm = /^\d{2}:\d{2}$/;
    const reS = /^:\d{2}$/;
    check('(5) live: #hud-clock-hm cocok HH:MM', reHm.test(hm.textContent), `hm=${hm.textContent}`);
    check('(5) live: #hud-clock-s cocok :SS', reS.test(s.textContent), `s=${s.textContent}`);
    const s0 = s.textContent;
    let changed = false;
    for (let i = 0; i < 2 && !changed; i++) {
      await sleep(1200);
      changed = s.textContent !== s0;
    }
    check('(5) live: detik berubah dalam ~2 detik (interval jalan)', changed, `awal=${s0} akhir=${s.textContent}`);
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[hud-clock-dom] ${passed} lolos, ${failed} gagal.`);
  process.exitCode = failed ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
