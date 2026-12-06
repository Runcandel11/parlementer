// Parlementer — tes DOM legenda peta besar (v8.0.21, poles Lane 4).
// Membuktikan (di jsdom + server sungguhan):
//   (1) LEGENDA: <details id="map-legend"> tampil di bawah peta besar,
//       ringkasan "Legenda peta", tertutup bawaan (tidak menggeser peta).
//   (2) ISI: 7 butir — Belum bernegara, Bernegara, Sedang berperang,
//       Lokasi saya, Wilayah terpilih, Rute perjalanan, Negaraku — masing-masing
//       dengan contoh visual (.lg-sw).
//   (3) BUKA/TUTUP: membuka <details> menampilkan daftar; CSS berisi
//       aturan .map-legend + .lg-sw (termasuk 2 kolom di layar ≥560px).
//   (4) VERSI: /api/world melaporkan EXPECTED_VERSION.
// Jalankan: node test/map-legend-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3471);
const DB_PATH = testDbPath('/tmp/parlementer-map-legend-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.73';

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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[map-legend-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'map-legend-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { console.log('[map-legend-dom] server tidak menyala'); process.exitCode = 1; return; }

    const r0 = await fetch(BASE + '/api/world');
    const w0 = await r0.json().catch(() => ({}));
    check('API /api/world: versi ' + EXPECTED_VERSION, w0.version === EXPECTED_VERSION, `version=${w0.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domLegenda@test.local', password: 'rahasia123', username: 'warga_legenda' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // Paksa spawn = Kepulauan Riau (id 1) supaya deterministik — pola
    // yang sama seperti map-dom.js (register acak bisa jatuh di Jakarta).
    {
      const dbSpawn = new DatabaseSync(DB_PATH);
      dbSpawn.prepare("UPDATE citizens SET region_id = 1, home_region_id = 1 WHERE user_id = (SELECT id FROM users WHERE username = 'warga_legenda')").run();
      dbSpawn.close();
    }

    // --- (1)(2) LEGENDA: tampil di bawah peta, 7 butir + contoh visual ---
    dom = await bootDom(BASE + '/#/map', jarA);
    const { window } = dom;
    const { document } = window;
    for (let i = 0; i < 30 && !document.querySelector('#big-map'); i++) await sleep(200);
    check('Peta: SVG #big-map tampil', !!document.querySelector('#big-map'));
    const legend = document.querySelector('#map-legend');
    check('Legenda: <details id="map-legend"> ada', !!legend, legend ? `tag=${legend.tagName}` : '');
    const summary = legend?.querySelector('summary');
    check('Legenda: ringkasan "Legenda peta"', !!summary && (summary.textContent || '').includes('Legenda peta'), summary?.textContent?.trim());
    check('Legenda: tertutup bawaan (details belum open)', !!legend && legend.open === false);
    const items = [...(legend?.querySelectorAll('li') || [])];
    check('Legenda: 7 butir', items.length === 7, `n=${items.length}`);
    const text = items.map((li) => li.textContent || '').join(' | ');
    for (const kata of ['Belum bernegara', 'Bernegara', 'berperang', 'Lokasi saya', 'terpilih', 'Rute perjalanan', 'Negaraku']) {
      check(`Legenda: butir "${kata}" ada`, text.includes(kata));
    }
    check('Legenda: tiap butir punya contoh visual (.lg-sw)', items.length === 7 && items.every((li) => li.querySelector('.lg-sw')));
    const swClasses = items.map((li) => li.querySelector('.lg-sw')?.className || '');
    for (const cls of ['lg-free', 'lg-owned', 'lg-war', 'lg-you', 'lg-selected', 'lg-route', 'lg-mine']) {
      check(`Legenda: contoh visual .${cls} ada`, swClasses.some((c) => c.includes(cls)));
    }
    // --- (3) BUKA/TUTUP + CSS ---
    if (legend) {
      legend.open = true;
      check('Legenda: bisa dibuka (open = true)', legend.open === true);
      check('Legenda: daftar tetap ada setelah dibuka', legend.querySelectorAll('li').length === 7);
      legend.open = false;
      check('Legenda: bisa ditutup lagi (open = false)', legend.open === false);
    }
    const css = fs.readFileSync(ROOT + 'public/css/style.css', 'utf8');
    check('Legenda: CSS .map-legend ada', /\.map-legend \{/.test(css));
    check('Legenda: CSS .lg-sw ada', /\.lg-sw \{/.test(css));
    check('Legenda: CSS 2 kolom di layar ≥560px', /@media \(min-width: 560px\) \{ \.map-legend ul \{ grid-template-columns: 1fr 1fr; \} \}/.test(css));
    check('Legenda: CSS contoh perang merah', /\.lg-war \{[^}]*#ef4444/.test(css));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`[map-legend-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
