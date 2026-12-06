// Parlementer — tes DOM pratinjau serangan perang (v8.0.40, Lane 6).
// Membuktikan (server sungguhan + halaman perang di jsdom):
//   API GET /api/wars/:id/preview:
//     (1) tanpa login ditolak 401;
//     (2) damage pratinjau = damage serangan nyata dgn parameter sama;
//     (3) pratinjau TIDAK memotong energi;
//     (4) tier 6 / energi 5 ditolak 400; perang tidak ada ditolak 404.
//     (8) pratinjau mengembalikan skor kini + proyeksi sesudah satu
//         serangan sebagai Penyerang / Pembela (verdict membalikkan /
//         memperlebar / tertinggal + gap) — dari seri dan dari skor timpang.
//     (10) pratinjau mengembalikan catchUp: berapa serangan seukuran ini
//         yang dibutuhkan pihak yang tertinggal untuk membalikkan skor
//         (0 = sudah memimpin; dari seri = 1 untuk kedua pihak; dari
//         timpang 100 vs 5000 = floor(4900/damage)+1 untuk penyerang,
//         0 untuk pembela) — dan DOM menampilkannya sebagai kalimat
//         "Butuh N serangan seperti ini agar … membalikkan skor."
//   Statis (modul terpisah, pecah app.js):
//     (5) /js/war-preview.min.js tersaji (200) + index.html memuatnya
//         + berisi WarPreview + attack-preview.
//   DOM halaman perang (#/war/:id):
//     (6) elemen #attack-preview tampil berisi "Perkiraan kerusakan: X"
//         yang sama dengan angka API;
//     (7) ganti tier/energi di form memperbarui pratinjau (angka berubah
//         mengikuti API untuk parameter baru).
//     (9) pratinjau di DOM menampilkan "Skor kini … Sebagai Penyerang:
//         … Sebagai Pembela: …" dengan label verdict yang benar.
// Jalankan: node test/war-preview-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3569);
const DB_PATH = testDbPath('/tmp/parlementer-war-preview.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.74';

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

  console.log('[war-preview-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'war-preview-dom-test-secret' },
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
    check('API /api/world: versi 8.0.74', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    const jarAnon = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'war-prev@test.local', password: 'war12345', username: 'warga_war_prev' });
    check('Register pemain A berhasil', r.status === 200 && r.data.ok, `status=${r.status}`);
    const me = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen;
    check('Pemain A punya warga + wilayah', !!me && !!me.region_id, `region_id=${me?.region_id}`);

    // Perang aktif di wilayah pemain A (sisip langsung ke DB, pola e2e).
    const db = new DatabaseSync(DB_PATH);
    const warIns = db.prepare("INSERT INTO wars (name, region_id, attacker_label, defender_label, score_a, score_d, status, winner, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run('Perang Tes Pratinjau', me.region_id, 'Pemberontak Tes', 'Republik Indonesia', 0, 0, 'active', '', Date.now() + 7 * 86400000, Date.now());
    const warId = Number(warIns.lastInsertRowid);
    db.close();
    check('Perang tes dibuat di wilayah pemain', warId > 0, `warId=${warId}`);

    // ---- API: pratinjau ----
    r = await api(jarAnon, `/api/wars/${warId}/preview`, undefined, 'GET');
    check('Pratinjau tanpa login ditolak 401', r.status === 401, `status=${r.status}`);
    const energyBefore = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.energy;
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('Pratinjau default: 200 + damage angka + bisa menyerang', r.status === 200 && typeof r.data.damage === 'number' && r.data.canAttack === true, `damage=${r.data.damage} canAttack=${r.data.canAttack} ${r.data.error || ''}`);
    const previewDamage = r.data.damage;
    const energyAfter = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.energy;
    check('Pratinjau TIDAK memotong energi', energyAfter === energyBefore, `energy=${energyBefore}→${energyAfter}`);
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=3&energy=30`, undefined, 'GET');
    check('Pratinjau tier 3 + energi 30: damage lebih besar dari default', r.status === 200 && r.data.damage > previewDamage, `damage=${r.data.damage} vs ${previewDamage}`);
    const previewDamage32 = r.data.damage;
    // ---- (8) Dampak terhadap skor perang (v8.0.54) ----
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('Pratinjau: skor kini 0 vs 0 + proyeksi kedua pihak', r.status === 200 && r.data.scores?.a === 0 && r.data.scores?.d === 0
      && r.data.projected?.attacker?.a === r.data.damage && r.data.projected?.attacker?.d === 0
      && r.data.projected?.defender?.a === 0 && r.data.projected?.defender?.d === r.data.damage,
      `scores=${JSON.stringify(r.data.scores)} projA=${JSON.stringify(r.data.projected?.attacker)} projD=${JSON.stringify(r.data.projected?.defender)}`);
    check('Pratinjau: dari seri, satu serangan membalikkan skor (kedua pihak)', r.data.projected?.attacker?.verdict === 'membalikkan' && r.data.projected?.defender?.verdict === 'membalikkan' && r.data.projected?.attacker?.gap === r.data.damage,
      `verdictA=${r.data.projected?.attacker?.verdict} verdictD=${r.data.projected?.defender?.verdict}`);
    // ---- (10) catchUp: berapa serangan untuk membalikkan skor (v8.0.69) ----
    check('Pratinjau catchUp: dari seri, kedua pihak butuh 1 serangan', r.data.catchUp?.attacker === 1 && r.data.catchUp?.defender === 1,
      `catchUp=${JSON.stringify(r.data.catchUp)}`);
    // Skor timpang 100 vs 5000 (damage T1/10 pemain baru pasti < 4900):
    // penyerang masih tertinggal, pembela memperlebar keunggulan.
    const dbW = new DatabaseSync(DB_PATH);
    dbW.prepare('UPDATE wars SET score_a = 100, score_d = 5000 WHERE id = ?').run(warId);
    dbW.close();
    r = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    const dmg1 = r.data.damage;
    check('Pratinjau skor timpang: penyerang masih tertinggal + gap benar', r.status === 200 && r.data.scores?.a === 100 && r.data.scores?.d === 5000
      && r.data.projected?.attacker?.verdict === 'tertinggal' && r.data.projected?.attacker?.a === 100 + dmg1
      && r.data.projected?.attacker?.gap === 5000 - (100 + dmg1), `projA=${JSON.stringify(r.data.projected?.attacker)} dmg=${dmg1}`);
    check('Pratinjau skor timpang: pembela memperlebar keunggulan', r.data.projected?.defender?.verdict === 'memperlebar' && r.data.projected?.defender?.d === 5000 + dmg1,
      `projD=${JSON.stringify(r.data.projected?.defender)}`);
    check('Pratinjau catchUp timpang: penyerang butuh floor(4900/dmg)+1, pembela 0', r.data.catchUp?.attacker === Math.floor(4900 / dmg1) + 1 && r.data.catchUp?.defender === 0,
      `catchUp=${JSON.stringify(r.data.catchUp)} dmg=${dmg1}`);
    // Kembalikan skor 0 vs 0 supaya sisa tes tidak berubah.
    const dbW2 = new DatabaseSync(DB_PATH);
    dbW2.prepare('UPDATE wars SET score_a = 0, score_d = 0 WHERE id = ?').run(warId);
    dbW2.close();
    // Serangan nyata butuh stok tier 3 — beri dulu lewat DB (pola e2e).
    const dbS = new DatabaseSync(DB_PATH);
    const senjataId = dbS.prepare("SELECT id FROM commodities WHERE name = 'Senjata'").get().id;
    dbS.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,3,?) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = ?').run(me.id, senjataId, 5, 5);
    dbS.close();
    r = await api(jarA, `/api/wars/${warId}/attack`, { side: 'defender', ammo: 'Senjata', tier: 3, energy: 30 });
    check('Serangan nyata tier 3 + energi 30 = pratinjau', r.status === 200 && r.data.damage === previewDamage32, `damage=${r.data.damage} vs pratinjau ${previewDamage32}`);
    r = await api(jarA, `/api/wars/${warId}/preview?tier=6`, undefined, 'GET');
    check('Pratinjau tier 6 ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarA, `/api/wars/${warId}/preview?energy=5`, undefined, 'GET');
    check('Pratinjau energi 5 ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/wars/999999/preview', undefined, 'GET');
    check('Pratinjau perang tidak ada ditolak (404)', r.status === 404, `status=${r.status}`);

    // ---- Statis: modul terpisah ----
    const indexHtml = await (await fetch(BASE + '/')).text();
    const wpMin = await fetch(BASE + '/js/war-preview.min.js');
    check('Statis: /js/war-preview.min.js tersaji (200)', wpMin.status === 200, `status=${wpMin.status}`);
    check('Statis: index.html memuat war-preview.min.js', indexHtml.includes('war-preview.min.js'), 'script tag ada');
    const wpSrc = await wpMin.text();
    check('Statis: modul memuat WarPreview + attack-preview', wpSrc.includes('WarPreview') && wpSrc.includes('attack-preview'), 'fungsi + id ada di .min');

    // ---- DOM: halaman perang ----
    // Energi dipulihkan dulu supaya serangan kedua di DOM tidak kehabisan.
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), me.id);
    db2.close();
    dom = await bootDom(BASE + '/#/war/' + warId, jarA);
    const { window } = dom;
    const doc = window.document;
    // Pratinjau dihitung async (fetch) — tunggu sampai teksnya muncul.
    let previewText = '';
    for (let i = 0; i < 20; i++) {
      previewText = doc.querySelector('#attack-preview')?.textContent || '';
      if (previewText.includes('Perkiraan kerusakan:')) break;
      await sleep(500);
    }
    check('DOM perang: elemen #attack-preview tampil', !!doc.querySelector('#attack-preview'), `teks="${previewText}"`);
    const apiNow = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=1&energy=10`, undefined, 'GET');
    check('DOM perang: pratinjau tampil = angka API (default T1/10 energi)', previewText.includes('Perkiraan kerusakan:') && previewText.includes(String(apiNow.data.damage)), `teks="${previewText}" api=${apiNow.data.damage}`);
    // (9) Dampak skor di DOM: skor kini sudah tidak 0 vs 0 (serangan nyata
    // tadi menambah score_d) — penyerang masih tertinggal, pembela
    // memperlebar; yang dicek: ketiga frasa tampil + label verdict benar.
    check('DOM perang: pratinjau menampilkan skor kini + proyeksi kedua pihak', previewText.includes('Skor kini') && previewText.includes('Sebagai Penyerang:') && previewText.includes('Sebagai Pembela:'), `teks="${previewText}"`);
    check('DOM perang: label verdict dampak skor benar (tertinggal / memperlebar)', previewText.includes('masih tertinggal') && previewText.includes('memperlebar keunggulan'), `teks="${previewText}"`);
    // (10) catchUp di DOM: penyerang tertinggal sebesar damage serangan
    // nyata tadi (previewDamage32) — butuh floor(dmg32/dmgT1)+1 serangan
    // seukuran pratinjau kini (apiNow) untuk membalikkan skor.
    const catchUpA = Math.floor(previewDamage32 / apiNow.data.damage) + 1;
    check('DOM perang: kalimat "Butuh N serangan" untuk penyerang yang tertinggal', previewText.includes(`Butuh ${catchUpA} serangan seperti ini agar Penyerang membalikkan skor.`), `teks="${previewText}" N=${catchUpA}`);
    // Ganti tier + energi lewat form → pratinjau harus ikut berubah.
    const tierSel = doc.querySelector('#attack-tier');
    const energySel = doc.querySelector('#attack-energy');
    check('DOM perang: select tier + energi tampil', !!tierSel && !!energySel);
    tierSel.value = '3';
    tierSel.dispatchEvent(new window.Event('change', { bubbles: true }));
    energySel.value = '30';
    energySel.dispatchEvent(new window.Event('change', { bubbles: true }));
    let previewText2 = '';
    for (let i = 0; i < 20; i++) {
      previewText2 = doc.querySelector('#attack-preview')?.textContent || '';
      // Cari angka damage TEPAT sesudah label (bukan angka lain di baris
      // skor — v8.0.54: proyeksi skor juga memuat angka yang sama).
      if (previewText2.includes(`Perkiraan kerusakan: ${previewDamage32}`)) break;
      await sleep(500);
    }
    const api32 = await api(jarA, `/api/wars/${warId}/preview?ammo=Senjata&tier=3&energy=30`, undefined, 'GET');
    check('DOM perang: ganti tier 3 + energi 30 memperbarui pratinjau', previewText2.includes(`Perkiraan kerusakan: ${api32.data.damage}`), `teks="${previewText2}" api=${api32.data.damage}`);
  } catch (e) {
    console.error('[war-preview-dom] ERROR:', e);
    process.exitCode = 1;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[war-preview-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : process.exitCode || 0;
}

main();
