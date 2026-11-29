// Parlementer — tes DOM partai bercabang per wilayah v5.7.25 + v6.0.31 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Daftar partai dilihat dari Riau: kartu partai tampil
//       "Partai Cabang cabang Kepulauan Riau"; panel PARTAIMU sama;
//   (2) Daftar partai dilihat dari Jakarta (wilayah asal): nama polos
//       "Partai Cabang" — tanpa embel-embel cabang;
//   (3) Halaman detail (#/parties/<id>) dilihat dari Riau: judul memakai
//       display name cabang, ada baris "Wilayah asal: Jakarta", tiap member
//       berlabel "· Markas" (ketua, Jakarta) atau "· cabang Kepulauan Riau".
//   (4) v6.0.31 — Halaman detail dilihat dari Jakarta (wilayah asal):
//       judul nama polos + TIDAK ADA tulisan "cabang Kepulauan Riau" di
//       mana pun (label cabang anggota HANYA di wilayah lain);
//   (5) v6.0.31 — Lamaran (pending) di Jakarta: pelamar dari Riau tampil
//       TANPA label "cabang" — di daftar #/parties (PARTAIMU) maupun di
//       detail (LAMARAN MASUK).
// Jalankan: node test/party-branch-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3476;
const DB_PATH = '/tmp/parlementer-party-branch-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXPECTED_VERSION = '6.0.31';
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
  let domL2 = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.31', world.version === EXPECTED_VERSION, `version=${world.version}`);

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

    // --- (4) v6.0.31 — Halaman detail dilihat dari Jakarta (wilayah asal):
    // nama polos + TIDAK ADA tulisan "cabang" di mana pun ---
    domL.window.document.querySelector('[data-goto="#/parties/' + partyId + '"]').click();
    await sleep(900);
    const txtLd = () => domL.window.document.querySelector('#page')?.textContent || '';
    check('Detail (Jakarta): hash #/parties/<id>', domL.window.location.hash === '#/parties/' + partyId, domL.window.location.hash);
    check('Detail (Jakarta): judul nama polos "Partai Cabang"',
      txtLd().includes('Partai Cabang') && !txtLd().includes('cabang Kepulauan Riau'));
    check('Detail (Jakarta): TIDAK ADA tulisan "cabang Kepulauan Riau" di mana pun',
      !txtLd().includes('cabang Kepulauan Riau'));
    check('Detail (Jakarta): ketua tetap berlabel "· Markas"',
      txtLd().includes('ketua_cabang_dom') && txtLd().includes('Markas'));
    check('Detail (Jakarta): anggota tampil TANPA label cabang',
      txtLd().includes('anggota_cabang_dom') && !txtLd().includes('cabang Kepulauan Riau'));

    // --- (5) v6.0.31 — Lamaran (pending): label cabang juga tunduk pada
    // aturan yang sama — di wilayah asal, pelamar dari Riau tampil TANPA
    // "cabang", baik di daftar #/parties (PARTAIMU) maupun detail ---
    const jarL2 = makeJar(); const jarA = makeJar();
    r = await api(jarL2, '/api/auth/register', { email: 'ketua-lamaran-dom@test.local', password: 'rahasia123', username: 'ketua_lamaran_dom' });
    check('Daftar ketua_lamaran_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/auth/register', { email: 'pelamar-cabang-dom@test.local', password: 'rahasia123', username: 'pelamar_cabang_dom' });
    check('Daftar pelamar_cabang_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const leader2Id = (await api(jarL2, '/api/me', undefined, 'GET')).data.citizen.id;
    const applierId = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
      const riauId = db.prepare("SELECT id FROM regions WHERE name = 'Kepulauan Riau'").get().id;
      db.prepare('UPDATE citizens SET level = 10, gold = 200, region_id = ?, home_region_id = ? WHERE id = ?').run(jakartaId, jakartaId, leader2Id);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(riauId, riauId, applierId);
      db.close();
    }
    r = await api(jarL2, '/api/parties', { name: 'Partai Lamaran', tag: 'LAM', ideology: 'Progresif', type: 'application' });
    check('Ketua di Jakarta dirikan Partai Lamaran (lamaran) (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const lamPartyId = r.data.partyId;
    r = await api(jarA, `/api/parties/${lamPartyId}/join`, {});
    check('Pelamar di Riau melamar (pending) (API)', r.status === 200 && r.data.role === 'pending', `status=${r.status} role=${r.data.role}`);
    domL2 = await bootDom(BASE + '/#/parties', jarL2);
    const txtL2 = () => domL2.window.document.querySelector('#page')?.textContent || '';
    check('Daftar partai (Jakarta, ketua lamaran): LAMARAN MASUK tampil pelamar',
      txtL2().includes('LAMARAN MASUK') && txtL2().includes('pelamar_cabang_dom'));
    check('Daftar partai (Jakarta): pelamar TANPA label "cabang Kepulauan Riau"',
      !txtL2().includes('cabang Kepulauan Riau'));
    domL2.window.document.querySelector('[data-goto="#/parties/' + lamPartyId + '"]').click();
    await sleep(900);
    check('Detail lamaran (Jakarta): hash #/parties/<id>', domL2.window.location.hash === '#/parties/' + lamPartyId, domL2.window.location.hash);
    check('Detail lamaran (Jakarta): LAMARAN MASUK tampil pelamar TANPA "cabang"',
      txtL2().includes('LAMARAN MASUK') && txtL2().includes('pelamar_cabang_dom') && !txtL2().includes('cabang Kepulauan Riau'));
    // --- (6) v6.0.31 — Cabang baru HANYA ke wilayah belum bernegara.
    // Contoh pemilik: partai dari Riau gabung ke Jakarta yang SUDAH
    // merdeka → ditolak; Jakarta BELUM merdeka → berhasil. ---
    const jarR = makeJar(); const jarJ = makeJar();
    r = await api(jarR, '/api/auth/register', { email: 'ketua-riau-dom@test.local', password: 'rahasia123', username: 'ketua_riau_dom' });
    check('Daftar ketua_riau_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarJ, '/api/auth/register', { email: 'pendatang-jakarta-dom@test.local', password: 'rahasia123', username: 'pendatang_jakarta_dom' });
    check('Daftar pendatang_jakarta_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const leaderRId = (await api(jarR, '/api/me', undefined, 'GET')).data.citizen.id;
    const pendatangId = (await api(jarJ, '/api/me', undefined, 'GET')).data.citizen.id;
    let riauCountryId = null; let jawaBaratId = null;
    {
      const db = new DatabaseSync(DB_PATH);
      const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
      const riauId = db.prepare("SELECT id FROM regions WHERE name = 'Kepulauan Riau'").get().id;
      jawaBaratId = db.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get().id;
      db.prepare('UPDATE citizens SET level = 10, gold = 200, region_id = ?, home_region_id = ? WHERE id = ?').run(riauId, riauId, leaderRId);
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(jakartaId, jakartaId, pendatangId);
      db.close();
    }
    r = await api(jarR, '/api/parties', { name: 'Partai Riau', tag: 'RIA', ideology: 'Progresif', type: 'open' });
    check('Ketua di Riau dirikan Partai Riau (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const riauPartyId = r.data.partyId;
    // Jakarta diberi negara "Nusantara" (sudah merdeka).
    let jakartaCountryId = null;
    {
      const db = new DatabaseSync(DB_PATH);
      const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
      const ins = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES ('Nusantara','Konservatisme','presidensial',?,?,?,100,0,2,1,2,2)").run(leaderId, jakartaId, Date.now());
      jakartaCountryId = Number(ins.lastInsertRowid);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(jakartaCountryId, jakartaId);
      db.close();
    }
    r = await api(jarJ, `/api/parties/${riauPartyId}/join`, {});
    check('Gabung Partai Riau dari Jakarta bernegara → 400',
      r.status === 400 && /Jakarta/.test(r.data.error || '') && /Nusantara/.test(r.data.error || ''),
      `status=${r.status} error=${r.data.error}`);
    {
      const db = new DatabaseSync(DB_PATH);
      const n = db.prepare('SELECT COUNT(*) AS n FROM party_members WHERE party_id = ? AND citizen_id = ?').get(riauPartyId, pendatangId).n;
      db.close();
      check('Gabung ditolak → tidak ada baris party_members', n === 0, `n=${n}`);
    }
    const domJ = await bootDom(BASE + '/#/parties', jarJ);
    const txtJ = () => domJ.window.document.querySelector('#page')?.textContent || '';
    check('Daftar partai (Jakarta bernegara): kartu Partai Riau tampil alasan penolakan',
      txtJ().includes('Partai Riau') && txtJ().includes('cabang partai hanya bisa dibuka di wilayah yang belum bernegara'));
    const domJd = await bootDom(BASE + '/#/parties/' + riauPartyId, jarJ);
    const txtJd = () => domJd.window.document.querySelector('#page')?.textContent || '';
    check('Detail Partai Riau (Jakarta bernegara): tombol gabung NONAKTIF + alasan',
      !!domJd.window.document.querySelector('#page button[disabled]')
      && txtJd().includes('cabang partai hanya bisa dibuka di wilayah yang belum bernegara'));
    domJ.window.close(); domJd.window.close();
    // Jakarta kehilangan negaranya (belum merdeka) → gabung berhasil.
    {
      const db = new DatabaseSync(DB_PATH);
      const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
      db.prepare('UPDATE regions SET country_id = NULL WHERE id = ?').run(jakartaId);
      db.prepare('DELETE FROM country WHERE id = ?').run(jakartaCountryId);
      db.close();
    }
    r = await api(jarJ, `/api/parties/${riauPartyId}/join`, {});
    check('Gabung Partai Riau dari Jakarta belum bernegara → 200 (cabang Jakarta)',
      r.status === 200 && r.data.role === 'member' && r.data.display_name === 'Partai Riau cabang Jakarta',
      `status=${r.status} display=${r.data.display_name}`);
    const domJ2 = await bootDom(BASE + '/#/parties', jarJ);
    const txtJ2 = () => domJ2.window.document.querySelector('#page')?.textContent || '';
    check('Daftar partai (Jakarta belum bernegara): kartu tampil "Partai Riau cabang Jakarta"',
      txtJ2().includes('Partai Riau cabang Jakarta'));
    domJ2.window.close();

    // --- (7) v6.0.31 — Mutasi cabang oleh ketua partai (anggota pejabat).
    // Fixture: Riau diberi negara "Riau Raya" + 1 kursi untuk Partai
    // Cabang → anggota_cabang_dom jadi MP (is_mp) di Riau. ---
    {
      const db = new DatabaseSync(DB_PATH);
      const riauId = db.prepare("SELECT id FROM regions WHERE name = 'Kepulauan Riau'").get().id;
      const ins = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES ('Riau Raya','Konservatisme','presidensial',?,?,?,100,0,2,1,2,2)").run(leaderRId, riauId, Date.now());
      riauCountryId = Number(ins.lastInsertRowid);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(riauCountryId, riauId);
      db.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,1)').run(partyId, riauCountryId);
      db.close();
    }
    const domLd = await bootDom(BASE + '/#/parties/' + partyId, jarL);
    const docLd = domLd.window.document;
    const txtLd2 = () => docLd.querySelector('#page')?.textContent || '';
    check('Detail (ketua): tombol "🔀 Mutasi" tampil pada anggota pejabat (MP)',
      txtLd2().includes('🔀 Mutasi'));
    const mutBtn = [...docLd.querySelectorAll('#page button')].find((b) => b.textContent.includes('Mutasi'));
    check('Detail (ketua): tombol Mutasi ditemukan', !!mutBtn);
    mutBtn?.click();
    await sleep(300);
    const mutForm = docLd.querySelector('#mutate-form-' + memberId);
    check('Klik Mutasi: form mutasi terbuka (select wilayah tampil)',
      !!mutForm && !!mutForm.querySelector('select'));
    const mutSel = mutForm?.querySelector('select');
    if (mutSel) {
      mutSel.value = String(jawaBaratId);
      mutForm.querySelector('[data-mutate-go]')?.click();
      await sleep(900);
    }
    const afterMut = await api(jarL, `/api/parties/${partyId}`, undefined, 'GET');
    const moved = (afterMut.data.members || []).find((m) => m.citizen_id === memberId);
    check('Mutasi ke Jawa Barat: cabang anggota berubah (API)',
      moved?.region_name === 'Jawa Barat', `region=${moved?.region_name}`);
    domLd.window.close();
    const domM = await bootDom(BASE + '/#/parties/' + partyId, jarM);
    const txtM = () => domM.window.document.querySelector('#page')?.textContent || '';
    check('Detail (bukan ketua): TIDAK ada tombol "🔀 Mutasi"',
      !txtM().includes('🔀 Mutasi'));
    domM.window.close();

    // --- (8) v6.0.31 — Pengangkatan menteri: pilihan yang sudah pejabat
    // di tempat lain ditandai + tombol ANGKAT nonaktif + alasan. ---
    {
      const db = new DatabaseSync(DB_PATH);
      const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get().id;
      // Jakarta kembali bernegara ("Nusantara", presiden = ketua_cabang_dom).
      const ins = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital, founded, treasury, treasury_usd, tax_income, tax_production, tax_import, tax_export) VALUES ('Nusantara','Konservatisme','presidensial',?,?,?,100,0,2,1,2,2)").run(leaderId, jakartaId, Date.now());
      jakartaCountryId = Number(ins.lastInsertRowid);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(jakartaCountryId, jakartaId);
      db.prepare('UPDATE country SET president_id = ? WHERE id = ?').run(leaderId, jakartaCountryId);
      // Pendatang (warga Jakarta) sudah jadi Menteri Ekonomi di Riau Raya.
      db.prepare('UPDATE country SET minister_economy = ? WHERE id = ?').run(pendatangId, riauCountryId);
      db.close();
    }
    const domC = await bootDom(BASE + '/#/country', jarL);
    const docC = domC.window.document;
    const selEco = docC.querySelector('#appoint-economy');
    const btnEco = docC.querySelector('[data-appoint-minister="economy"]');
    check('Halaman negara (presiden): dropdown pengangkatan tampil', !!selEco && !!btnEco);
    const setAppointee = async (cid) => {
      selEco.value = String(cid);
      selEco.dispatchEvent(new domC.window.Event('change', { bubbles: true }));
      await sleep(200);
    };
    await setAppointee(pendatangId);
    check('Pilih menteri negara lain: opsi berlabel jabatan + ANGKAT NONAKTIF + alasan',
      [...selEco.options].some((o) => o.textContent.includes('pendatang_jakarta_dom') && o.textContent.includes('Menteri Ekonomi'))
      && btnEco.disabled
      && (docC.querySelector('#appoint-note-economy')?.textContent || '').includes('sudah jadi Menteri Ekonomi di Riau Raya'));
    await setAppointee(leaderId);
    check('Pilih presiden: ANGKAT NONAKTIF + alasan presiden',
      btnEco.disabled
      && (docC.querySelector('#appoint-note-economy')?.textContent || '').includes('sudah jadi Presiden di Nusantara'));
    const cleanId = (await api(jarL2, '/api/me', undefined, 'GET')).data.citizen.id; // ketua_lamaran_dom, warga Jakarta tanpa jabatan
    await setAppointee(cleanId);
    check('Pilih warga tanpa jabatan: ANGKAT AKTIF + tanpa alasan',
      !btnEco.disabled && (docC.querySelector('#appoint-note-economy')?.textContent || '') === '');
    domC.window.close();
  } finally {
    if (dom) dom.window.close();
    if (domL) domL.window.close();
    if (domL2) domL2.window.close();
    stop();
  }
  console.log(`\n[party-branch-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[party-branch-dom] ERROR:', e); process.exit(1); });
