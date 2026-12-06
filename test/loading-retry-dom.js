// Parlementer — tes DOM timeout + retry + error state halaman (v5.7.22).
// Membuktikan (di jsdom + server sungguhan):
//   (1) api() me-retry GET yang gagal (2x, backoff) lalu berhasil —
//       halaman Aktivitas akhirnya tampil (bukan macet di skeleton).
//   (2) api() meng-abort request yang menggantung (timeout) lalu retry —
//       tidak pernah menggantung selamanya.
//   (3) Bila semua percobaan gagal, skeleton HILANG dan tampil error state
//       "Gagal memuat halaman" + tombol COBA LAGI; ketuk COBA LAGI saat
//       server sudah pulih → konten tampil.
//   (4) Load normal tetap tampil seperti biasa (tanpa error).
//   (5) POST tidak di-retry otomatis (cek statis — hindari double-submit).
//   (6) /api/world tetap 200 + versi 5.7.22 setelah paralelisasi query.
// Waktu dipercepat lewat window.__API_TIMEOUT_MS__ /
// window.__API_RETRY_DELAYS_MS__ (hook khusus tes di app.js).
// Jalankan: node test/loading-retry-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-loading-retry-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.75';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
async function waitFor(fn, timeoutMs = 5000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { if (fn()) return true; } catch {}
    await sleep(50);
  }
  console.log(`  (timeout menunggu: ${label})`);
  return false;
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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// Perilaku mock untuk /api/activity — diubah tiap skenario dari tes.
const activityMock = {
  mode: 'ok', // 'ok' | 'fail' | 'hang'
  failTimes: 0, // mode 'fail': gagal dulu N kali, lalu sukses
  calls: 0,
};
const activityPayload = {
  transactions: [{ direction: 'jual', commodity_name: 'Besi', tier: 1, qty: 5, price_each: 12, scope: 'global', total: 60, created_at: Date.now() }],
  events: [{ category: 'SISTEM', title: 'Selamat datang', content: 'Akunmu sudah aktif.', created_at: Date.now() }],
};
function mockActivityResponse() {
  return { ok: true, status: 200, json: async () => structuredClone(activityPayload) };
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
      // Percepat waktu retry/timeout khusus tes (hook di app.js).
      window.__API_TIMEOUT_MS__ = 120;
      window.__API_RETRY_DELAYS_MS__ = [15, 25];
      window.fetch = async (input, opts = {}) => {
        const u = typeof input === 'string' ? input : input.url;
        if (u.includes('/api/activity')) {
          activityMock.calls++;
          if (activityMock.mode === 'fail' && activityMock.calls <= activityMock.failTimes) {
            throw new TypeError('Failed to fetch');
          }
          if (activityMock.mode === 'hang') {
            // Tidak pernah selesai sendiri — hanya abort yang membebaskan.
            return new Promise((_, rej) => {
              const sig = opts.signal;
              if (sig) {
                if (sig.aborted) { const e = new Error('Aborted'); e.name = 'AbortError'; rej(e); return; }
                sig.addEventListener('abort', () => { const e = new Error('Aborted'); e.name = 'AbortError'; rej(e); });
              }
            });
          }
          return mockActivityResponse();
        }
        // Delegasi ke fetch asli TANPA strip sinyal — sengaja: ini
        // membuktikan fallback lintas-realm di api() (fetch Node menolak
        // sinyal AbortController jsdom → api() mengulang tanpa sinyal).
        return jarFetchFn(input, opts);
      };
    },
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
  // --- Cek statis dari sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('Statis: api() memakai AbortController (timeout)', appSrc.includes('new AbortController()'));
  check('Statis: api() retry 2x (API_MAX_RETRIES = 2)', /const API_MAX_RETRIES = 2;/.test(appSrc));
  check('Statis: POST tidak di-retry otomatis (hanya GET / retry eksplisit)', /const retriable = method === 'GET' \|\| retryOpt === true;/.test(appSrc));
  check('Statis: route() catch menampilkan tombol COBA LAGI (data-retry)', appSrc.includes('data-retry="1"') && appSrc.includes('COBA LAGI'));
  check('Statis: klik [data-retry] memanggil route() lagi (tanpa reload penuh)', /closest\?\.\('\[data-retry\]'\)\) \{ route\(\); return;/.test(appSrc));
  const coreSrc = fs.readFileSync(path.join(ROOT, 'src/api-core.js'), 'utf8');
  check('Statis: /api/world memakai Promise.all (query paralel saat cache dingin)', /const \[world, population, regions, countries, regionsOwned, activeFronts, warsTotal, tx24h, frontRow, warRows, elRows, txRows, artRows, lastTx, onlineCount, activeToday\] = await Promise\.all/.test(coreSrc));
  const dbSrc = fs.readFileSync(path.join(ROOT, 'src/db.js'), 'utf8');
  check('Statis: indeks idx_market_tx_created ada', dbSrc.includes('idx_market_tx_created ON market_tx(created_at)'));
  check('Statis: indeks idx_wars_created ada', dbSrc.includes('idx_wars_created ON wars(created_at)'));
  check('Statis: indeks idx_elections_created ada', dbSrc.includes('idx_elections_created ON elections(created_at)'));

  // --- Server + DOM ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[loading-retry-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'loading-retry-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    // Tunggu server siap (polling, bukan sleep tetap — di VM ramai boot bisa
    // >1,2 dtk; sleep tetap membuat tes flake ECONNREFUSED, pola motion-dom).
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[loading-retry-dom] server tidak menyala'); process.exitCode = 1; return; }
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domRetry@test.local', password: 'rahasia123', username: 'warga_retry' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 8.0.75 + field lengkap', r.data.version === EXPECTED_VERSION && typeof r.data.population === 'number' && Array.isArray(r.data.feed), `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const pageHtml = () => document.querySelector('#page')?.innerHTML || '';
    const go = async (hash) => { window.location.hash = hash; await sleep(300); };

    check('Dashboard tampil normal (tanpa error)', pageHtml().includes('DASHBOARD') && !pageHtml().includes('Gagal memuat halaman'));

    // --- (1) GET gagal 2x lalu berhasil → retry jalan, konten tampil ---
    activityMock.mode = 'fail';
    activityMock.failTimes = 2;
    activityMock.calls = 0;
    await go('#/activity');
    const ok1 = await waitFor(() => pageHtml().includes('Besi') && pageHtml().includes('TRANSAKSI PASAR'), 5000, 'aktivitas tampil setelah retry');
    check('(1) Retry: gagal 2x lalu berhasil → konten tampil', ok1, `activityCalls=${activityMock.calls}`);
    check('(1) Retry: tepat 3 percobaan (2 gagal + 1 berhasil)', activityMock.calls === 3, `calls=${activityMock.calls}`);
    check('(1) Retry: skeleton sudah hilang', !document.querySelector('#page .skel'));

    // --- (2) Gagal total → error state + COBA LAGI; ketuk saat pulih → tampil ---
    activityMock.mode = 'fail';
    activityMock.failTimes = 999;
    activityMock.calls = 0;
    await go('#/dashboard');
    await sleep(300);
    await go('#/activity');
    const ok2 = await waitFor(() => pageHtml().includes('Gagal memuat halaman') && !!document.querySelector('#page [data-retry]'), 5000, 'error state tampil');
    check('(2) Gagal total: skeleton hilang, error state + tombol COBA LAGI tampil', ok2, `activityCalls=${activityMock.calls}`);
    check('(2) Gagal total: sudah mencoba 3x sebelum menyerah', activityMock.calls === 3, `calls=${activityMock.calls}`);
    activityMock.mode = 'ok';
    document.querySelector('#page [data-retry]').click();
    const ok2b = await waitFor(() => pageHtml().includes('Besi') && pageHtml().includes('TRANSAKSI PASAR'), 5000, 'konten tampil setelah COBA LAGI');
    check('(2) COBA LAGI: konten tampil setelah server pulih', ok2b);

    // --- (3) Request menggantung (hang) → timeout + retry → error state ---
    activityMock.mode = 'hang';
    activityMock.calls = 0;
    await go('#/dashboard');
    await sleep(300);
    await go('#/activity');
    const ok3 = await waitFor(() => pageHtml().includes('Gagal memuat halaman') && !!document.querySelector('#page [data-retry]'), 5000, 'error state setelah hang');
    check('(3) Hang: timeout membebaskan request, error state tampil (tidak macet selamanya)', ok3, `activityCalls=${activityMock.calls}`);
    check('(3) Hang: 3 percobaan timeout sebelum menyerah', activityMock.calls === 3, `calls=${activityMock.calls}`);
    check('(3) Hang: pesan menyebut koneksi lambat', pageHtml().includes('Koneksi lambat'));
    activityMock.mode = 'ok';
    document.querySelector('#page [data-retry]').click();
    const ok3b = await waitFor(() => pageHtml().includes('Besi'), 5000, 'konten tampil setelah COBA LAGI (hang)');
    check('(3) COBA LAGI setelah hang: konten tampil', ok3b);

    // --- (4) Load normal tetap tampil ---
    activityMock.mode = 'ok';
    await go('#/dashboard');
    await sleep(300);
    await go('#/activity');
    const ok4 = await waitFor(() => pageHtml().includes('Besi') && !pageHtml().includes('Gagal memuat halaman'), 5000, 'load normal');
    check('(4) Load normal: konten tampil tanpa error', ok4);
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[loading-retry-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
