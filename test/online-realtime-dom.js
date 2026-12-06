// Parlementer — tes DOM angka online dashboard real-time (v7.0.35, jsdom + server sungguhan).
// Membuktikan (bug: angka online dashboard BEKU — laporan pemilik 30 Nov 2026):
//   (1) /api/world + /api/me melaporkan versi 7.0.40;
//   (2) Dashboard pertama tampil: subtitle + kartu stat Online = angka REAL
//       persis dari API (boost 5× + wobble ±2 DIHAPUS TOTAL atas perintah
//       pemilik 30 Nov 2026 17:56 WIB); "aktif hari ini" = angka asli;
//   (3) refreshMe() dengan /api/me yang berubah (mock: onlineCount 5, lalu 7,
//       lalu 0) TANPA navigasi memperbarui KEDUA tampilan + aktif hari ini —
//       hash tidak berubah, dashboard tidak di-render ulang.
// Jalankan: node test/online-realtime-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3534);
const DB_PATH = testDbPath('/tmp/parlementer-online-realtime-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.69';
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

async function bootDom(url) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetch; },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(1500);
  return dom;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[online-realtime-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'online-realtime-test-secret' },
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
    if (!up) { console.log('[online-realtime-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.69', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftar dari form landing → langsung ke dashboard ---
    dom = await bootDom(BASE + '/');
    const { window } = dom;
    const { document } = window;
    document.querySelector('#landing-register').click();
    await sleep(200);
    const form = document.querySelector('#form-register');
    form.querySelector('input[name="email"]').value = 'online@test.local';
    form.querySelector('input[name="password"]').value = 'rahasia123';
    form.querySelector('input[name="username"]').value = 'online_tes';
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await sleep(2500);
    check('daftar dari landing: aplikasi tampil (#app), landing tidak menghadang', document.querySelector('#app').hidden === false && document.querySelector('#auth-view').hidden === true);
    check('setelah daftar: route di dashboard', (window.location.hash || '').includes('dashboard'), window.location.hash);

    // Grid statistik diisi async oleh fillStats (/api/stats) — tunggu kartu Online ada.
    let statReady = false;
    for (let i = 0; i < 20 && !statReady; i++) {
      statReady = !!document.querySelector('#dash-online-stat');
      if (!statReady) await sleep(250);
    }
    check('dashboard: kartu stat Online terisi (id dash-online-stat)', statReady);

    // --- (2) Tampilan awal = angka REAL persis, aktif hari ini = angka asli ---
    const fmtId = (n) => Number(n || 0).toLocaleString('id-ID');
    const me = await (await jarFetch('/api/me')).json();
    check('API /api/me: membawa onlineCount + activeToday', typeof me.onlineCount === 'number' && typeof me.activeToday === 'number', `online=${me.onlineCount} aktif=${me.activeToday}`);
    check('dashboard: subtitle online tampil angka REAL persis (tanpa boost)', (document.querySelector('#dash-online-num')?.textContent || '') === fmtId(me.onlineCount), document.querySelector('#dash-online-num')?.textContent);
    check('dashboard: subtitle aktif hari ini tampil angka asli', (document.querySelector('#dash-active-num')?.textContent || '') === fmtId(me.activeToday), document.querySelector('#dash-active-num')?.textContent);
    check('dashboard: kartu stat Online tampil angka REAL persis (tanpa boost)', (document.querySelector('#dash-online-stat')?.textContent || '') === fmtId(me.onlineCount), document.querySelector('#dash-online-stat')?.textContent);
    check('dashboard: kartu stat aktif hari ini tampil angka asli', (document.querySelector('#dash-online-stat-active')?.textContent || '') === fmtId(me.activeToday), document.querySelector('#dash-online-stat-active')?.textContent);

    // --- (3) refreshMe() dengan /api/me berubah, TANPA navigasi ---
    const hashBefore = window.location.hash;
    const origFetch = window.fetch;
    const mockMe = (onlineCount, activeToday) => {
      const m = { ...me, onlineCount, activeToday };
      window.fetch = (u, o) => (String(u).includes('/api/me')
        ? Promise.resolve({ ok: true, status: 200, json: async () => m })
        : origFetch(u, o));
    };
    mockMe(5, 20);
    await window.refreshMe();
    check('refreshMe onlineCount 5: subtitle tampil 5 (tanpa navigasi)', (document.querySelector('#dash-online-num')?.textContent || '') === '5', document.querySelector('#dash-online-num')?.textContent);
    check('refreshMe onlineCount 5: kartu stat tampil 5', (document.querySelector('#dash-online-stat')?.textContent || '') === '5', document.querySelector('#dash-online-stat')?.textContent);
    check('refreshMe activeToday 20: subtitle + stat ikut berubah', (document.querySelector('#dash-active-num')?.textContent || '') === '20' && (document.querySelector('#dash-online-stat-active')?.textContent || '') === '20', `${document.querySelector('#dash-active-num')?.textContent} / ${document.querySelector('#dash-online-stat-active')?.textContent}`);

    mockMe(7, 33);
    await window.refreshMe();
    check('refreshMe onlineCount 7: subtitle tampil 7 (tanpa navigasi)', (document.querySelector('#dash-online-num')?.textContent || '') === '7', document.querySelector('#dash-online-num')?.textContent);
    check('refreshMe onlineCount 7: kartu stat tampil 7', (document.querySelector('#dash-online-stat')?.textContent || '') === '7', document.querySelector('#dash-online-stat')?.textContent);
    check('refreshMe activeToday 33: subtitle + stat ikut berubah', (document.querySelector('#dash-active-num')?.textContent || '') === '33' && (document.querySelector('#dash-online-stat-active')?.textContent || '') === '33', `${document.querySelector('#dash-active-num')?.textContent} / ${document.querySelector('#dash-online-stat-active')?.textContent}`);

    mockMe(0, 0);
    await window.refreshMe();
    check('refreshMe onlineCount 0: subtitle + stat tampil 0', (document.querySelector('#dash-online-num')?.textContent || '') === '0' && (document.querySelector('#dash-online-stat')?.textContent || '') === '0', `${document.querySelector('#dash-online-num')?.textContent} / ${document.querySelector('#dash-online-stat')?.textContent}`);

    check('refreshMe: hash tidak berubah (tidak ada navigasi)', window.location.hash === hashBefore, `${hashBefore} → ${window.location.hash}`);
    check('refreshMe: dashboard tidak di-render ulang (grid statistik tetap ada)', !!document.querySelector('#dash-numbers-grid'));
    window.fetch = origFetch;
  } finally {
    stop();
    // WAJIB tutup jendela jsdom (interval aplikasi, mis. refreshMe 30 dtk,
    // menjaga event loop hidup) — tanpa ini proses menggantung selamanya
    // dan CI shard kehabisan waktu 12 menit (insiden 30 Nov 2026).
    try { dom?.window.close(); } catch {}
  }

  console.log(`\n[online-realtime-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
