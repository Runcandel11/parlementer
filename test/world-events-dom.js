// Parlementer — tes DOM Kalender Event Dunia v8.0.36 (jsdom + server sungguhan).
// Membuktikan di UI + API:
//   (1) worldEventCycle: 6 entri mulai minggu berjalan, urutan rotasi benar,
//       rentang hari bersambung tanpa jeda, dan membungkus (minggu ke-6 →
//       kembali ke Panen Raya);
//   (2) /api/world + /api/me: event.cycle 6 entri, entri pertama = event
//       berjalan, rentang bersambung;
//   (3) Dashboard: panel EVENT DUNIA menampilkan kalender siklus
//       (#dash-event-cycle, 6 baris, rentang "Hari 1–7" s.d. "Hari 36–42",
//       baris pertama "Minggu ini", baris kedua "Berikutnya", tiap baris
//       menampilkan efek event itu — v8.0.52).
// Jalankan: node test/world-events-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
import { worldEventCycle, worldEventFor, WORLD_EVENTS } from '../src/game.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3504);
const DB_PATH = testDbPath('/tmp/parlementer-world-events-dom.db');
const EXPECTED_VERSION = '8.0.76';
const BASE = `http://127.0.0.1:${PORT}`;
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
      window.confirm = () => true;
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

const cycleKeys = (day) => worldEventCycle(day).map((e) => e.key).join('/');
const cycleRangesContiguous = (day) => {
  const c = worldEventCycle(day);
  return c.every((e, i) => e.endDay - e.startDay === 6 && (i === 0 || e.startDay === c[i - 1].endDay + 1));
};

async function main() {
  // --- (1) Unit murni: worldEventCycle ---
  check('worldEventCycle(1): 6 entri panen→darurat, rentang 1–7 s.d. 36–42',
    cycleKeys(1) === 'panen/festival/badai/wabah/booming/darurat'
    && worldEventCycle(1)[0].startDay === 1 && worldEventCycle(1)[0].endDay === 7
    && worldEventCycle(1)[5].startDay === 36 && worldEventCycle(1)[5].endDay === 42,
    cycleKeys(1));
  check('worldEventCycle(1): rentang bersambung tanpa jeda', cycleRangesContiguous(1));
  check('worldEventCycle(1): entri pertama = worldEventFor(1)',
    worldEventCycle(1)[0].key === worldEventFor(1).key);
  check('worldEventCycle(8): mulai festival 8–14, berakhir booming 43–49',
    cycleKeys(8) === 'festival/badai/wabah/booming/darurat/panen'
    && worldEventCycle(8)[0].startDay === 8 && worldEventCycle(8)[0].endDay === 14
    && worldEventCycle(8)[5].startDay === 43 && worldEventCycle(8)[5].endDay === 49,
    cycleKeys(8));
  check('worldEventCycle(40) (minggu darurat): membungkus — terakhir booming 71–77',
    cycleKeys(40) === 'darurat/panen/festival/badai/wabah/booming'
    && worldEventCycle(40)[0].startDay === 36 && worldEventCycle(40)[0].endDay === 42
    && worldEventCycle(40)[5].startDay === 71 && worldEventCycle(40)[5].endDay === 77,
    cycleKeys(40));
  check('worldEventCycle(40): rentang bersambung tanpa jeda', cycleRangesContiguous(40));
  check('worldEventCycle(0/negatif): dijepit ke hari 1 (panen 1–7)',
    cycleKeys(0) === 'panen/festival/badai/wabah/booming/darurat' && cycleKeys(-5) === cycleKeys(1));

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[world-events-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'world-events-dom-test-secret' },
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
    check('API /api/world: versi 8.0.76', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2) API: cycle di /api/world + /api/me ---
    const wc = world.event?.cycle;
    check('/api/world: event.cycle 6 entri', Array.isArray(wc) && wc.length === 6, `len=${wc?.length}`);
    check('/api/world: cycle[0] = event berjalan (panen, hari 1–7)',
      wc?.[0]?.key === world.event?.key && wc?.[0]?.startDay === 1 && wc?.[0]?.endDay === 7,
      `${wc?.[0]?.key} ${wc?.[0]?.startDay}–${wc?.[0]?.endDay}`);
    check('/api/world: cycle rentang bersambung 1–7 s.d. 36–42',
      Array.isArray(wc) && wc.every((e, i) => e.endDay - e.startDay === 6 && (i === 0 || e.startDay === wc[i - 1].endDay + 1))
      && wc[5].startDay === 36 && wc[5].endDay === 42,
      wc?.map((e) => `${e.key}:${e.startDay}–${e.endDay}`).join(' '));
    check('/api/world: cycle memuat keenam nama event',
      ['Panen Raya', 'Festival Rakyat', 'Badai Besar', 'Wabah Melanda', 'Pasar Bergairah', 'Darurat Militer']
        .every((n) => wc?.some((e) => e.name === n)));

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domEvent@test.local', password: 'rahasia123', username: 'warga_event' });
    check('Daftar warga_event (API)', r.status === 200 && r.data.ok);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const mc = meA.worldEvent?.cycle;
    check('/api/me: worldEvent.cycle 6 entri, [0] = Panen Raya hari 1–7',
      Array.isArray(mc) && mc.length === 6 && mc[0].key === 'panen' && mc[0].startDay === 1 && mc[0].endDay === 7,
      mc?.map((e) => `${e.key}:${e.startDay}–${e.endDay}`).join(' '));

    // --- (3) DOM: kalender siklus di panel event dashboard ---
    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { document } = dom.window;
    const dashEvent = document.querySelector('#dash-event');
    check('Dashboard: panel event dunia ada', !!dashEvent);
    const cycleEl = document.querySelector('#dash-event-cycle');
    check('Dashboard: kalender siklus #dash-event-cycle ada', !!cycleEl, cycleEl?.textContent?.slice(0, 120) || '');
    const cycleText = cycleEl?.textContent || '';
    const rows = cycleEl ? cycleEl.querySelectorAll('.kv').length : 0;
    check('Dashboard: kalender menampilkan 6 baris (satu per event)', rows === 6, `rows=${rows}`);
    check('Dashboard: kalender menyebut keenam nama event',
      ['Panen Raya', 'Festival Rakyat', 'Badai Besar', 'Wabah Melanda', 'Pasar Bergairah', 'Darurat Militer']
        .every((n) => cycleText.includes(n)), cycleText.slice(0, 200));
    check('Dashboard: kalender menampilkan rentang Hari 1–7 s.d. Hari 36–42',
      cycleText.includes('Hari 1–7') && cycleText.includes('Hari 36–42'), cycleText.slice(0, 200));
    check('Dashboard: baris pertama ditandai "Minggu ini", kedua "Berikutnya"',
      cycleText.includes('Minggu ini') && cycleText.includes('Berikutnya'), cycleText.slice(0, 200));
    check('Dashboard: tiap baris kalender menampilkan efek event itu (v8.0.52)',
      WORLD_EVENTS.every((e) => cycleText.includes(e.effect)), cycleText.slice(0, 300));
    check('Dashboard: efek baris pertama = efek event berjalan (Panen Raya)',
      cycleText.includes('Upah bahan ADMIN +20%'), cycleText.slice(0, 200));
    check('Dashboard: panel event lama tetap utuh (progres + event berikutnya)',
      /Hari ke 1 dari 7/.test(dashEvent?.textContent || '') && (dashEvent?.textContent || '').includes('Festival Rakyat'),
      dashEvent?.textContent?.slice(0, 200) || '');
  } catch (e) {
    failed++;
    console.log('  ✗ world-events-dom crash: ' + (e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : e));
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[world-events-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main();
