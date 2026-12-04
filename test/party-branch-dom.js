// Parlementer — tes DOM partai bercabang per wilayah v6.0.5 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Daftar partai dilihat dari Riau: kartu partai tampil
//       "Partai Cabang cabang Kepulauan Riau"; panel PARTAIMU sama;
//   (2) Daftar partai dilihat dari Jakarta (wilayah asal): nama polos
//       "Partai Cabang" — tanpa embel-embel cabang;
//   (3) Halaman detail (#/parties/<id>) dilihat dari Riau: judul memakai
//       display name cabang, ada baris "Wilayah asal: Jakarta", tiap member
//       berlabel "· Markas" (ketua, Jakarta) atau "· cabang Kepulauan Riau".
// Jalankan: node test/party-branch-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3476);
const DB_PATH = testDbPath('/tmp/parlementer-party-branch-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXPECTED_VERSION = '8.0.17';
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
      window.confirm = () => true;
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

  console.log('[party-branch-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'party-branch-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'party-branch-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domL = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.17', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarL = makeJar(); const jarM = makeJar();
    let r = await api(jarL, '/api/auth/register', { email: 'ketua-cabang-dom@test.local', password: 'rahasia123', username: 'ketua_cabang_dom' });
    check('Daftar ketua_cabang_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarM, '/api/auth/register', { email: 'anggota-cabang-dom@test.local', password: 'rahasia123', username: 'anggota_cabang_dom' });
    check('Daftar anggota_cabang_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const leaderId = (await api(jarL, '/api/me', undefined, 'GET')).data.citizen.id;
    const memberId = (await api(jarM, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
      const riauId = db.prepare("SELECT id FROM regions WHERE name = 'Kepulauan Riau'").get().id;
      db.prepare('UPDATE citizens SET level = 10, gold = 200, region_id = ?, home_region_id = ? WHERE id = ?').run(jakartaId, jakartaId, leaderId);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(riauId, riauId, memberId);
      db.close();
    }
    r = await api(jarL, '/api/parties', { name: 'Partai Cabang', tag: 'CAB', ideology: 'Progresif', type: 'open' });
    check('Ketua di Jakarta dirikan Partai Cabang (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const partyId = r.data.partyId;
    r = await api(jarM, `/api/parties/${partyId}/join`, {});
    check('Anggota di Riau gabung (API, display cabang Riau)', r.status === 200 && r.data.role === 'member'
      && r.data.display_name === 'Partai Cabang cabang Kepulauan Riau', `display=${r.data.display_name}`);

    // --- (1) Daftar partai dilihat dari Riau: nama cabang ---
    dom = await bootDom(BASE + '/#/parties', jarM);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    check('Daftar partai (Riau): judul PARTAI-PARTAI tampil', txt().includes('PARTAI-PARTAI'));
    check('Daftar partai (Riau): kartu tampil "Partai Cabang cabang Kepulauan Riau"',
      txt().includes('Partai Cabang cabang Kepulauan Riau'));
    check('Daftar partai (Riau): panel PARTAIMU tampil nama cabang',
      txt().includes('PARTAIMU') && txt().includes('Partai Cabang cabang Kepulauan Riau'));

    // --- (2) Daftar partai dilihat dari Jakarta: nama polos ---
    domL = await bootDom(BASE + '/#/parties', jarL);
    const txtL = () => domL.window.document.querySelector('#page')?.textContent || '';
    check('Daftar partai (Jakarta): kartu tampil nama polos "Partai Cabang"',
      txtL().includes('Partai Cabang') && !txtL().includes('cabang Kepulauan Riau'));

    // --- (3) Halaman detail dilihat dari Riau: judul cabang + wilayah asal + label member ---
    document.querySelector('[data-goto="#/parties/' + partyId + '"]').click();
    await sleep(900);
    check('Klik LIHAT DETAIL: hash #/parties/<id>', window.location.hash === '#/parties/' + partyId, window.location.hash);
    check('Detail (Riau): judul memakai display name cabang',
      txt().includes('Partai Cabang cabang Kepulauan Riau'));
    check('Detail (Riau): baris "Wilayah asal" = Jakarta',
      txt().includes('Wilayah asal') && txt().includes('Jakarta'));
    check('Detail (Riau): ketua berlabel "· Markas"',
      txt().includes('ketua_cabang_dom') && txt().includes('Markas'));
    check('Detail (Riau): anggota berlabel "· cabang Kepulauan Riau"',
      txt().includes('anggota_cabang_dom') && txt().includes('cabang Kepulauan Riau'));
  } finally {
    if (dom) dom.window.close();
    if (domL) domL.window.close();
    stop();
  }
  console.log(`\n[party-branch-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[party-branch-dom] ERROR:', e); process.exit(1); });
