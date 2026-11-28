// Parlementer — tes DOM Regu Militer + war-room live (v6.0.0, Squad B).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Halaman #/military menampilkan panel REGU MILITER: buat regu,
//       daftar regu + tombol GABUNG, dan reguku setelah bergabung.
//   (2) Halaman #/war menampilkan TIMELINE PERANG + panel WILAYAH TERJAJAH
//       — PEMBEBASAN (resistance).
//   (3) Halaman detail perang #/war/:id menampilkan bar HP front
//       (.war-hpbar), countdown perang, tombol SERANG CEPAT + preset
//       energi, feed 20 terakhir, dan status regu; klik SERANG CEPAT
//       benar-benar mencatat serangan (feed menampilkan penyerang).
//   (4) API /api/world: versi 6.0.0.
// Jalankan: node test/war-units-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3478);
const DB_PATH = testDbPath('/tmp/parlementer-war-units-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.0';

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
  // --- (0) Cek statis dari sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('Statis: ROUTES.war + ROUTES.military ada', /ROUTES\.war\s*=/.test(appSrc) && /ROUTES\.military\s*=/.test(appSrc));
  check('Statis: bar HP front (.war-hpbar) di app.js', appSrc.includes('war-hpbar'));
  check('Statis: tombol SERANG CEPAT (data-quick-attack) di app.js', appSrc.includes('data-quick-attack'));
  check('Statis: preset energi (data-energy-preset) di app.js', appSrc.includes('data-energy-preset'));
  check('Statis: panel REGU MILITER di app.js', appSrc.includes('REGU MILITER'));
  check('Statis: TIMELINE PERANG di app.js', appSrc.includes('TIMELINE PERANG'));
  check('Statis: panel WILAYAH TERJAJAH di app.js', appSrc.includes('WILAYAH TERJAJAH'));
  check('Statis: helper warTimelineHtml di app.js', appSrc.includes('function warTimelineHtml'));
  const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  check('Statis: CSS .war-hpbar ada', /\.war-hpbar\s*\{/.test(css));
  check('Statis: CSS .war-hpbar-atk/.war-hpbar-def ada', /\.war-hpbar-atk\s*\{/.test(css) && /\.war-hpbar-def\s*\{/.test(css));

  // --- Server ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[war-units-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-units-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      await sleep(500);
      try { const r = await fetch(BASE + '/api/world'); ready = r.ok; } catch {}
    }
    check('Server menyala & /api/world merespons', ready);
    if (!ready) { console.log('server tidak siap'); process.exitCode = 1; return; }

    const jar1 = makeJar();
    const jar2 = makeJar();
    let r = await api(jar1, '/api/auth/register', { email: 'domWar1@test.local', password: 'rahasia123', username: 'dom_war1' });
    check('Daftar pemain 1 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar2, '/api/auth/register', { email: 'domWar2@test.local', password: 'rahasia123', username: 'dom_war2' });
    check('Daftar pemain 2 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar1, '/api/world');
    check('API /api/world: versi 6.0.0', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) Regu via API: W1 buat (Level 5 + 25 emas), W2 gabung ---
    const db = new DatabaseSync(DB_PATH);
    const me1 = (await api(jar1, '/api/me')).data.citizen;
    db.prepare('UPDATE citizens SET level = 5, gold = 25 WHERE id = ?').run(me1.id);
    r = await api(jar1, '/api/units', { name: 'Regu DOM' });
    check('API: buat regu "Regu DOM"', r.status === 200 && r.data.myUnit?.name === 'Regu DOM', JSON.stringify(r.data));
    const unitId = r.data.unitId;
    r = await api(jar2, `/api/units/${unitId}/join`, {});
    check('API: pemain 2 gabung regu', r.status === 200 && r.data.myUnit?.member_count === 2, JSON.stringify(r.data.myUnit));

    // --- (2) Halaman #/military: panel regu ---
    dom = await bootDom(BASE + '/#/military', jar1);
    const { window } = dom;
    const { document } = window;
    const text = () => document.body.textContent || '';
    check('Militer: panel REGU MILITER tampil', text().includes('REGU MILITER'));
    check('Militer: nama reguku tampil', text().includes('Regu DOM'));
    check('Militer: peran Pemimpin tampil', text().includes('Pemimpin'));
    check('Militer: tombol KELUAR DARI REGU tampil', !!document.querySelector('[data-unit-leave]'));

    // --- (3) Halaman #/war: timeline + wilayah terjajah ---
    // Buat satu wilayah terjajah (DB langsung) supaya panel Pembebasan terisi.
    const occ = db.prepare("INSERT INTO country (name, ideology, system, capital, founded) VALUES (?,?,?,?,?)")
      .run('Negara DOM Tes', 'Konservatisme', 'presidensial', 'Seed', '2026-11-28');
    const occId = Number(occ.lastInsertRowid);
    const occRegion = db.prepare("SELECT id FROM regions WHERE name != 'Jakarta' LIMIT 1").get().id;
    db.prepare('UPDATE regions SET country_id = ?, occupied_by = ? WHERE id = ?').run(occId, occId, occRegion);
    const go = async (hash) => {
      window.location.hash = hash;
      await sleep(1600);
    };
    await go('#/war');
    check('Perang: panel TIMELINE PERANG tampil', text().includes('TIMELINE PERANG'));
    check('Perang: panel WILAYAH TERJAJAH tampil', text().includes('WILAYAH TERJAJAH'));
    check('Perang: wilayah terjajah + tombol DUKUNG PEMBEBASAN tampil', text().includes('0/5 pendukung') && !!document.querySelector('[data-liberate]'));

    // --- (4) Detail perang: war-room live + klik SERANG CEPAT ---
    // Perang aktif di wilayah W1 + energi + amunisi (DB langsung).
    db.prepare("UPDATE regions SET country_id = NULL, occupied_by = NULL, controller = 'bebas', controller_id = NULL WHERE id = ?").run(me1.region_id);
    db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, energy = 100, energy_updated_at = ? WHERE id = ?')
      .run(me1.region_id, me1.region_id, Date.now(), me1.id);
    const senjataId = db.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?')
      .run(me1.id, senjataId, 5, 5);
    const war = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,0,0,'active','',?,?)")
      .run('Perang DOM Tes', me1.region_id, 'Pemberontak DOM', 'Pembela DOM', Date.now() + 3600000, Date.now());
    const warId = Number(war.lastInsertRowid);
    await go('#/war/' + warId);
    check('Detail perang: bar HP front (.war-hpbar) tampil', !!document.querySelector('.war-hpbar'));
    check('Detail perang: countdown tampil (jam/mnt lagi)', /lagi/.test(text()), text().match(/\d+ (jam|mnt) lagi/)?.[0] || '');
    check('Detail perang: tombol SERANG CEPAT tampil', !!document.querySelector('[data-quick-attack]'));
    check('Detail perang: preset energi tampil (3 tombol)', document.querySelectorAll('[data-energy-preset]').length === 3, `n=${document.querySelectorAll('[data-energy-preset]').length}`);
    check('Detail perang: feed 20 TERAKHIR tampil', text().includes('20 TERAKHIR'));
    check('Detail perang: status regu tampil (Regu DOM)', text().includes('Regu DOM'));
    // Klik SERANG CEPAT → serangan tercatat, feed menampilkan penyerang.
    document.querySelector('[data-quick-attack]').click();
    await sleep(2000);
    check('Detail perang: klik SERANG CEPAT mencatat serangan (feed menampilkan dom_war1)', text().includes('dom_war1'), 'feed belum menampilkan penyerang');
    db.close();
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-units-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[war-units-dom] ERROR:', e); process.exit(1); });
