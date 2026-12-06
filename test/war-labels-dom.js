// Parlementer — tes DOM label pihak perang (v8.0.76, fix-war-labels).
// Regresi laporan Discord #meja-bantuan 6 Des 2026 21:38 WIB (Vincent):
// halaman detail perang (#/war/:id) hanya menampilkan "🔥 Penyerang /
// 🛡️ Pembela" + skor — TANPA nama negara di kedua pihak — sehingga
// pemain tidak tahu siapa menyerang siapa ("Bingung cok, gak ada
// bendera nya gitu"). Daftar Perang Dunia (#/war-world) juga hanya
// menampilkan wilayah + skor. Membuktikan (server sungguhan + jsdom):
//   (1) API /api/wars/:id mengembalikan attacker_label + defender_label;
//   (2) halaman detail menampilkan nama penyerang ("Kerajaan Malaka")
//       dan nama pembela ("Belum Dinamai", negara tanpa nama — kasus
//       live perang Sumatera Utara) di sel statistik;
//   (3) baris konteks "🔥 Penyerang: … · 🛡️ Pembela: … — pilih
//       pihakmu." tampil di panel Komando Serangan;
//   (4) daftar Perang Dunia menampilkan "Kerajaan Malaka vs Belum
//       Dinamai" di kartu perang.
// Jalankan: node test/war-labels-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3571);
const DB_PATH = testDbPath('/tmp/parlementer-war-labels.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.76';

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

  console.log('[war-labels-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-labels-dom-test-secret' },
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

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'war-label@test.local', password: 'war12345', username: 'warga_war_label' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Perang aktif di wilayah pemain A, meniru kasus live: penyerang
    // bernama, pembela negara tanpa nama ("Belum Dinamai").
    const db = new DatabaseSync(DB_PATH);
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Sumatera Utara', me.region_id, 'Kerajaan Malaka', 'Belum Dinamai', 120, 45, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    // ---- (1) API mengembalikan label kedua pihak ----
    r = await api(jarA, `/api/wars/${warId}`, undefined, 'GET');
    check('API /api/wars/:id: attacker_label = Kerajaan Malaka', r.data.war?.attacker_label === 'Kerajaan Malaka', `label=${r.data.war?.attacker_label}`);
    check('API /api/wars/:id: defender_label = Belum Dinamai', r.data.war?.defender_label === 'Belum Dinamai', `label=${r.data.war?.defender_label}`);

    // ---- (2)+(3) Halaman detail menampilkan nama kedua pihak ----
    // (boot DOM dengan jar pemain yang sudah login — halaman perang
    // butuh sesi warga, jar anonimus ditolak 401 dan halamannya kosong.)
    dom = await bootDom(BASE + `/#/war/${warId}`, jarA);
    const text = dom.window.document.body.textContent;
    check('Detail perang: nama penyerang tampil', text.includes('Kerajaan Malaka'));
    check('Detail perang: nama pembela tampil', text.includes('Belum Dinamai'));
    check('Detail perang: baris konteks pihak tampil', text.includes('Penyerang: Kerajaan Malaka') && text.includes('Pembela: Belum Dinamai'), 'cari "Penyerang: Kerajaan Malaka · Pembela: Belum Dinamai"');
    check('Detail perang: skor kedua pihak tetap tampil', text.includes('120') && text.includes('45'));
    dom.window.close(); dom = null;

    // ---- (4) Daftar Perang Dunia menampilkan kedua pihak ----
    dom = await bootDom(BASE + '/#/war-world', jarA);
    const wwText = dom.window.document.body.textContent;
    check('Perang Dunia: kartu menampilkan kedua pihak', wwText.includes('Kerajaan Malaka vs Belum Dinamai'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[war-labels-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
