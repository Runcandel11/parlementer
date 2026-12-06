// Parlementer — tes DOM pita skor daftar perang (v8.0.69, Lane 6).
// Membuktikan (server sungguhan + daftar perang di jsdom):
//   Daftar perang (#/war):
//     (1) tiap kartu perang aktif menampilkan pita skor dua sisi
//         [data-war-score] — lebar segmen = pangsa skor (300 vs 100 =
//         75%/25%, 0 vs 0 = 50/50, 50 vs 200 = 20%/80%);
//     (2) label pemimpin [data-war-leader] benar: "Penyerang memimpin
//         75%" / "Skor imbang" / "Pembela memimpin 80%";
//     (3) kartu menampilkan sisa waktu perang ("sisa 5j …" / "sisa 31 mnt")
//         dari fmtRemaining(ends_at - now);
//     (4) perang berakhir tetap tampil di panel PERANG BERAKHIR.
//   Perang dunia (#/war-world):
//     (5) kartu perang di sana juga membawa pita skor yang sama.
//   Statis:
//     (6) style.min.css memuat .war-score-bar + war-preview.min.js
//         memuat scoreBar.
// Jalankan: node test/war-list-score-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3572);
const DB_PATH = testDbPath('/tmp/parlementer-war-list-score.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.69';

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
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
      };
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

  console.log('[war-list-score-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-list-score-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domWorld = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.69', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'war-list@test.local', password: 'war12345', username: 'warga_war_list' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Tiga perang aktif dengan skor berbeda + satu perang berakhir
    // (sisip langsung ke DB, pola e2e). ends_at diberi margin +2 mnt
    // supaya fmtRemaining tidak melintasi batas jam/menit saat render.
    const now = Date.now();
    const db = new DatabaseSync(DB_PATH);
    const ins = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
    const idA = Number(ins.run('Perang Pita A', me.region_id, 'Pemberontak A', 'Republik Indonesia', 300, 100, 'active', '', now + 5 * 3600000 + 120000, now).lastInsertRowid);
    const idB = Number(ins.run('Perang Pita B', me.region_id, 'Pemberontak B', 'Republik Indonesia', 0, 0, 'active', '', now + 2 * 3600000 + 120000, now).lastInsertRowid);
    const idC = Number(ins.run('Perang Pita C', me.region_id, 'Pemberontak C', 'Republik Indonesia', 50, 200, 'active', '', now + 32 * 60000, now).lastInsertRowid);
    const idD = Number(ins.run('Perang Pita D', me.region_id, 'Pemberontak D', 'Republik Indonesia', 100, 400, 'ended', 'Pembela', now - 3600000, now - 86400000).lastInsertRowid);
    db.close();
    check('Empat perang tes dibuat', idA > 0 && idB > 0 && idC > 0 && idD > 0, `ids=${idA},${idB},${idC},${idD}`);

    // ---- DOM: daftar perang (#/war) ----
    dom = await bootDom(BASE + '/#/war', jarA);
    const { window } = dom;
    const doc = window.document;
    // Daftar dirender async (fetch /api/wars) — tunggu pita skor muncul.
    let bars = [];
    for (let i = 0; i < 20; i++) {
      bars = [...doc.querySelectorAll('[data-war-score]')];
      if (bars.length >= 3) break;
      await sleep(500);
    }
    check('DOM daftar perang: 3 pita skor perang aktif tampil', bars.length === 3, `n=${bars.length}`);
    const seg = (id, cls) => doc.querySelector(`[data-war-score="${id}"] i.${cls}`)?.style?.width || '';
    const leader = (id) => doc.querySelector(`[data-war-leader="${id}"]`)?.textContent || '';
    // (1) lebar segmen = pangsa skor.
    check('Pita A (300 vs 100): segmen 75% / 25%', seg(idA, 'a') === '75%' && seg(idA, 'd') === '25%', `a=${seg(idA, 'a')} d=${seg(idA, 'd')}`);
    check('Pita B (0 vs 0): segmen 50% / 50%', seg(idB, 'a') === '50%' && seg(idB, 'd') === '50%', `a=${seg(idB, 'a')} d=${seg(idB, 'd')}`);
    check('Pita C (50 vs 200): segmen 20% / 80%', seg(idC, 'a') === '20%' && seg(idC, 'd') === '80%', `a=${seg(idC, 'a')} d=${seg(idC, 'd')}`);
    // (2) label pemimpin benar.
    check('Pemimpin A: "Penyerang memimpin 75%"', leader(idA).includes('Penyerang memimpin 75%'), `teks="${leader(idA)}"`);
    check('Pemimpin B: "Skor imbang"', leader(idB).includes('Skor imbang'), `teks="${leader(idB)}"`);
    check('Pemimpin C: "Pembela memimpin 80%"', leader(idC).includes('Pembela memimpin 80%'), `teks="${leader(idC)}"`);
    // (3) sisa waktu perang tampil di kartu.
    const pageText = doc.querySelector('#page')?.textContent || '';
    check('Kartu A menampilkan sisa waktu ~5 jam', /sisa 5j \d+ mnt/.test(pageText), 'cek regex "sisa 5j N mnt"');
    check('Kartu C menampilkan sisa waktu ~31 mnt', /sisa 3[12] mnt/.test(pageText), 'cek regex "sisa 31/32 mnt"');
    // (4) perang berakhir tetap di panel PERANG BERAKHIR.
    check('Panel PERANG BERAKHIR memuat Perang Pita D', pageText.includes('PERANG BERAKHIR') && pageText.includes('Perang Pita D'), 'panel + nama ada');

    // ---- DOM: perang dunia (#/war-world) ----
    domWorld = await bootDom(BASE + '/#/war-world', jarA);
    const docW = domWorld.window.document;
    let barsW = [];
    for (let i = 0; i < 20; i++) {
      barsW = [...docW.querySelectorAll('[data-war-score]')];
      if (barsW.length >= 3) break;
      await sleep(500);
    }
    check('DOM perang dunia: pita skor tampil untuk perang aktif', barsW.length >= 3, `n=${barsW.length}`);
    const segW = (id, cls) => docW.querySelector(`[data-war-score="${id}"] i.${cls}`)?.style?.width || '';
    check('Perang dunia: pita A 75% / 25%', segW(idA, 'a') === '75%' && segW(idA, 'd') === '25%', `a=${segW(idA, 'a')} d=${segW(idA, 'd')}`);

    // ---- Statis ----
    const cssMin = await (await fetch(BASE + '/css/style.min.css')).text();
    check('Statis: style.min.css memuat .war-score-bar', cssMin.includes('.war-score-bar'), 'class ada di .min');
    const wpMin = await (await fetch(BASE + '/js/war-preview.min.js')).text();
    check('Statis: war-preview.min.js memuat scoreBar', wpMin.includes('scoreBar'), 'fungsi ada di .min');
  } catch (e) {
    console.error('[war-list-score-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    if (domWorld) domWorld.window.close();
    stop();
  }
  console.log(`\n[war-list-score-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
