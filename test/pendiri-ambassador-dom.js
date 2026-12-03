// Parlementer — tes DOM bug "pendiri x ambassador" hilang saat LIHAT SEMUA
// diklik di LEVEL TERTINGGI (v7.0.23, jsdom + server sungguhan).
// Membuktikan perbaikan BUG (laporan LIO, PL-000026, tiket BARU 29 Nov 2026 —
// "di bagian PEMIMPIN TIAP DAFTAR — LEVEL TERTINGGI itu kan ada pendiri x
// ambassador nah pas di klik lihat semua malah ilang pendiri x ambassador
// nya"):
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) Baseline: daftar ringkas /api/stats (topLevel) membawa gelar
//       pemain — warga bergelar "Pendiri" tampil dengan gelar itu;
//   (3) Daftar lengkap /api/stats?full=level JUGA membawa gelar pemain
//       yang sama (SEBELUM perbaikan: SELECT full=level tidak memuat
//       c.title, jadi titleTag(x.title) merender kosong dan gelar hilang);
//   (4) UI: halaman #/stats menampilkan gelar "Pendiri" di #leaders-level,
//       lalu SETELAH tombol LIHAT SEMUA diklik, gelar TETAP tampil di
//       daftar yang diperluas (bukan hilang);
//   (5) Statis: blok `if (full === 'level')` di src/api-core.js memuat
//       c.title di SELECT-nya, sama seperti topLevel.
// Akar bug: query topLevel memuat `c.title`, query full=level tidak —
// dua query untuk daftar yang sama, kolomnya beda. Perbaikan: tambah
// `c.title` ke SELECT full=level (satu kolom, tanpa ubah data pemain).
// Jalankan: node test/pendiri-ambassador-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3526);
const DB_PATH = testDbPath('/tmp/parlementer-pendiri-ambassador-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.80';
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

async function bootDom(url, jarFetchFn) {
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

async function waitFor(fn, timeoutMs = 10000) {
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

  console.log('[pendiri-ambassador-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pendiri-ambassador-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[pendiri-ambassador-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.80', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // Pemain bergelar "Pendiri" + Brand Ambassador (cerminan pemain yang
    // dilaporkan LIO) di level tertinggi, + satu warga biasa tanpa gelar.
    const jarA = makeJar(BASE);
    const rr = await api(jarA, '/api/auth/register', { email: 'domPendiri@test.local', password: 'rahasia123', username: 'warga_pendiri' });
    check('Daftar warga_pendiri (API)', rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    const meA = (await api(jarA, '/api/me')).data;
    const db = new DatabaseSync(DB_PATH);
    db.prepare('UPDATE citizens SET level = ?, xp = ?, title = ? WHERE id = ?').run(10, 500, 'Pendiri', meA.citizen.id);
    db.prepare('UPDATE users SET is_brand_ambassador = 1 WHERE id = ?').run(meA.user.id);
    db.close();
    const jarB = makeJar(BASE);
    const rrB = await api(jarB, '/api/auth/register', { email: 'domBiasa@test.local', password: 'rahasia123', username: 'warga_biasa' });
    check('Daftar warga_biasa (API)', rrB.status === 200 && rrB.data.ok, `status=${rrB.status}`);

    // (2) Baseline: daftar ringkas membawa gelar.
    const stats = (await api(jarA, '/api/stats')).data;
    const topRow = (stats.topLevel || []).find((x) => x.username === 'warga_pendiri');
    check('Daftar ringkas topLevel: warga_pendiri #1 + gelar "Pendiri"',
      stats.topLevel?.[0]?.username === 'warga_pendiri' && topRow?.title === 'Pendiri',
      `top=${(stats.topLevel || []).map((x) => x.username + ':' + (x.title || '-')).join(',')}`);

    // (3) Daftar lengkap membawa gelar yang sama (BUG: dulu title undefined).
    const full = (await api(jarA, '/api/stats?full=level')).data;
    const fullRow = (full.fullList || []).find((x) => x.username === 'warga_pendiri');
    check('LIHAT SEMUA ?full=level: warga_pendiri tetap #1 + gelar "Pendiri"',
      full.fullList?.[0]?.username === 'warga_pendiri' && fullRow?.title === 'Pendiri',
      `full0=${full.fullList?.[0]?.username}:${full.fullList?.[0]?.title}`);
    const fullBiasa = (full.fullList || []).find((x) => x.username === 'warga_biasa');
    check('LIHAT SEMUA: warga tanpa gelar tetap tampil (title kosong, tidak crash)',
      !!fullBiasa && (fullBiasa.title === null || fullBiasa.title === undefined || fullBiasa.title === ''),
      `title=${fullBiasa?.title}`);

    // (4) UI: gelar tampil di ringkas, lalu TETAP tampil setelah LIHAT SEMUA.
    const dom = await bootDom(BASE + '/#/stats', jarA);
    doms.push(dom);
    const doc = dom.window.document;
    const compact = await waitFor(() => {
      const el = doc.querySelector('#leaders-level');
      return el && el.textContent.includes('Pendiri') ? el : null;
    });
    check('UI #/stats ringkas: gelar "Pendiri" tampil di #leaders-level', !!compact);
    const tagBefore = doc.querySelector('#leaders-level .title-tag');
    check('UI ringkas: .title-tag berisi "Pendiri"', tagBefore?.textContent === 'Pendiri', `tag=${tagBefore?.textContent}`);
    const btn = doc.querySelector('button[data-full="level"]');
    check('UI: tombol LIHAT SEMUA (data-full=level) ada', !!btn);
    if (btn) {
      btn.click();
      const expanded = await waitFor(() => {
        const el = doc.querySelector('#leaders-level');
        return btn.hidden && el && el.textContent.includes('Pendiri') ? el : null;
      });
      check('UI setelah LIHAT SEMUA diklik: gelar "Pendiri" TETAP tampil (BUG LIO)', !!expanded);
      const tagAfter = doc.querySelector('#leaders-level .title-tag');
      check('UI diperluas: .title-tag tetap berisi "Pendiri"', tagAfter?.textContent === 'Pendiri', `tag=${tagAfter?.textContent}`);
    }

    // (5) Statis: SELECT full=level memuat c.title.
    const core = fs.readFileSync(ROOT + 'src/api-core.js', 'utf8');
    const idx = core.indexOf("if (full === 'level')");
    const block = idx >= 0 ? core.slice(idx, idx + 900) : '';
    check("Statis: blok `if (full === 'level')` di src/api-core.js memuat c.title",
      block.includes('c.title'), block.slice(0, 120));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[pendiri-ambassador-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[pendiri-ambassador-dom] ERROR:', e); process.exitCode = 1; });
