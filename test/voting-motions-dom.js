// Parlementer — tes DOM mosi parlemen di dashboard v5.7.16 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) /api/me mengembalikan votingMotions: mosi perang + mosi nama yang
//       sedang divoting di negara pemain (kind, target, yes/no, endsAt);
//   (2) Dashboard menampilkan panel "🗳 SEDANG DIVOTING" berisi baris mosi
//       perang ("Mosi perang ke <negara>") + mosi nama ("Mosi nama negara");
//   (3) Pemain tanpa negara: votingMotions kosong + panel tidak tampil;
//   (4) Mosi yang sudah lewat ends_at TIDAK muncul lagi.
// Referensi ide: eRepublik — kongres mengusulkan + memvoting UU, deklarasi
// perang (Natural Enemy), dsb. (https://en.wikipedia.org/wiki/ERepublik) —
// voting sepenting perang sebelumnya tidak terlihat di beranda Parlementer.
// Jalankan: node test/voting-motions-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-voting-motions-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.31';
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
      window.confirm = () => true;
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

  console.log('[voting-motions-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'voting-motions-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'voting-motions-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domB = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(); const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'vm-a@test.local', password: 'rahasia123', username: 'vm_a' });
    check('Daftar vm_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'vm-b@test.local', password: 'rahasia123', username: 'vm_b' });
    check('Daftar vm_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA0 = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const citizenA = meA0.citizen.id;
    const homeRegion = meA0.citizen.home_region_id;
    let countryId; let targetCountryId;
    {
      const db = new DatabaseSync(DB_PATH);
      countryId = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Nusantara Tes', ?) RETURNING id").get(citizenA).id);
      targetCountryId = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Negara Tetangga', ?) RETURNING id").get(citizenA).id);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryId, homeRegion);
      const now = Date.now();
      db.prepare("INSERT INTO war_motions (proposer_id, country_id, target_country_id, region_id, yes, no, status, ends_at, created_at) VALUES (?,?,?,?,5,2,'voting',?,?)")
        .run(citizenA, countryId, targetCountryId, homeRegion, now + 86400000, now);
      db.prepare("INSERT INTO name_motions (proposer_id, country_id, name, yes, no, status, ends_at, created_at) VALUES (?,?,?,3,1,'voting',?,?)")
        .run(citizenA, countryId, 'Nusantara Baru', now + 86400000, now);
      db.close();
    }
    check('Negara + 2 mosi voting di-seed (DB)', !!countryId && !!targetCountryId, `country=${countryId} target=${targetCountryId}`);

    // --- (1) /api/me: votingMotions berisi mosi perang + mosi nama ---
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    check('API /api/me: votingMotions array', Array.isArray(meA.votingMotions), JSON.stringify(meA.votingMotions));
    const war = (meA.votingMotions || []).find((m) => m.kind === 'war');
    const nm = (meA.votingMotions || []).find((m) => m.kind === 'name');
    check('API /api/me: mosi perang ada (target Negara Tetangga, 5 Ya / 2 Tidak)',
      !!war && war.target === 'Negara Tetangga' && war.yes === 5 && war.no === 2, JSON.stringify(war));
    check('API /api/me: mosi nama ada (nama Nusantara Baru, 3 Ya / 1 Tidak)',
      !!nm && nm.target === 'Nusantara Baru' && nm.yes === 3 && nm.no === 1, JSON.stringify(nm));

    // --- (2) Dashboard vm_a: panel SEDANG DIVOTING tampil ---
    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    check('Dashboard: panel SEDANG DIVOTING tampil', txt().includes('SEDANG DIVOTING'));
    check('Dashboard: baris mosi perang tampil', txt().includes('Mosi perang ke Negara Tetangga'));
    check('Dashboard: skor mosi perang 5 Ya / 2 Tidak tampil', txt().includes('5 Ya / 2 Tidak'));
    check('Dashboard: baris mosi nama tampil', txt().includes('Mosi nama negara') && txt().includes('Nusantara Baru'));
    check('Dashboard: skor mosi nama 3 Ya / 1 Tidak tampil', txt().includes('3 Ya / 1 Tidak'));
    check('Dashboard: tombol Buka Parlemen tampil', txt().includes('Buka Parlemen'));

    // --- (3) Pemain tanpa negara: votingMotions kosong + panel absen ---
    // (deterministik: register memakai wilayah awal acak — vm_b bisa spawn
    //  di wilayah yang sama dengan vm_a dan ikut "punya negara". Pindahkan
    //  domisili vm_b ke wilayah tanpa negara sebelum dicek.)
    {
      const meB0 = (await api(jarB, '/api/me', undefined, 'GET')).data;
      const db = new DatabaseSync(DB_PATH);
      const freeRegion = db.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id != ? LIMIT 1').get(homeRegion);
      db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(freeRegion.id, freeRegion.id, meB0.citizen.id);
      db.close();
    }
    const meB = (await api(jarB, '/api/me', undefined, 'GET')).data;
    check('API /api/me (tanpa negara): votingMotions kosong', Array.isArray(meB.votingMotions) && meB.votingMotions.length === 0, JSON.stringify(meB.votingMotions));
    domB = await bootDom(BASE + '/#/dashboard', jarB);
    const txtB = () => domB.window.document.querySelector('#page')?.textContent || '';
    check('Dashboard (tanpa negara): panel SEDANG DIVOTING tidak tampil', !txtB().includes('SEDANG DIVOTING'));

    // --- (4) Mosi lewat ends_at tidak muncul lagi ---
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE war_motions SET ends_at = ? WHERE country_id = ?').run(Date.now() - 1000, countryId);
      db.close();
    }
    const meA2 = (await api(jarA, '/api/me', undefined, 'GET')).data;
    check('API /api/me: mosi perang kedaluwarsa hilang, mosi nama tetap',
      (meA2.votingMotions || []).length === 1 && meA2.votingMotions[0].kind === 'name',
      JSON.stringify(meA2.votingMotions));
    // route() memakai ME yang di-cache — segarkan dulu dari /api/me.
    await window.eval('refreshMe()');
    window.eval('route()');
    await sleep(1500);
    check('Dashboard: setelah kedaluwarsa, baris mosi perang hilang', !txt().includes('Mosi perang ke Negara Tetangga'));
    check('Dashboard: setelah kedaluwarsa, baris mosi nama tetap tampil', txt().includes('Nusantara Baru'));
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    if (domB) { try { domB.window.close(); } catch {} }
    stop();
    await sleep(500);
  }

  console.log(`\n[voting-motions-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
