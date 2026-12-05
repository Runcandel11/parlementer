// Parlementer — tes regresi bug #98: detail partai + parlemen harus CEPAT.
// Bug: GET /api/parties/:id (~12 await berurutan + loop mpFilledCount per
// negara) dan GET /api/parliament (~20 await berurutan) butuh 10–20 detik
// di live — pool Postgres max 3, tiap await mengantre koneksi dan antrean
// itu menumpuk. Fix: query independen dijalankan paralel (Promise.all) +
// terisi kursi dihitung 1 query agregasi (mpFilledCounts) untuk semua negara.
// Tes ini membuktikan:
//   (1) ANGKA BENAR — mp_seats (terisi/sisa) hasil agregasi sama persis
//       dengan hitungan independen di JS (anggota lewat kewarganegaraan
//       ATAU penunjukan; yang memenuhi keduanya tetap terhitung sekali);
//       is_mp tiap anggota benar; /api/parliament mengembalikan kursi +
//       status yang sama seperti sebelum fix;
//   (2) CEPAT — kedua endpoint merespons < 5 detik (lokal ~50 md; batas
//       longgar supaya tidak flaky di CI) + 30 request paralel selesai
//       < 10 detik.
// Jalankan: node test/partai-parlemen-cepat-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3495);
const DB_PATH = testDbPath('/tmp/parlementer-partai-parlemen-cepat.db');
const EXPECTED_VERSION = '8.0.57';
const BASE = `http://127.0.0.1:${PORT}`;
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
async function timed(jar, path) {
  const t0 = Date.now();
  const r = await api(jar, path, undefined, 'GET');
  return { ...r, ms: Date.now() - t0 };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[partai-parlemen-cepat-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'cepat-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'cepat-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.57', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Seed: ketua + 5 anggota, sebar kewarganegaraan ke 5 wilayah ---
    const jarL = makeJar();
    const jars = [makeJar(), makeJar(), makeJar(), makeJar(), makeJar()];
    let r = await api(jarL, '/api/auth/register', { email: 'ketua-cepat@test.local', password: 'rahasia123', username: 'ketua_cepat' });
    check('Daftar ketua_cepat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const names = ['anggota_cepat_1', 'anggota_cepat_2', 'anggota_cepat_3', 'anggota_cepat_4', 'anggota_cepat_5'];
    for (let i = 0; i < 5; i++) {
      r = await api(jars[i], '/api/auth/register', { email: `anggota-cepat-${i + 1}@test.local`, password: 'rahasia123', username: names[i] });
      check(`Daftar ${names[i]} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    }
    const leaderId = (await api(jarL, '/api/me', undefined, 'GET')).data.citizen.id;
    const memberIds = [];
    for (const j of jars) memberIds.push((await api(j, '/api/me', undefined, 'GET')).data.citizen.id);

    // Wilayah + negara langsung di DB: negara A = wilayah 1-2, negara B =
    // wilayah 3-4; wilayah 5 tetap merdeka (tanpa negara). Ketua + 2 anggota
    // berkewarganegaraan di A, 2 anggota di B, 1 anggota di wilayah merdeka.
    const db = new DatabaseSync(DB_PATH);
    const regionIds = db.prepare('SELECT id FROM regions ORDER BY id').all().map((x) => x.id);
    check('Dunia punya ≥5 wilayah', regionIds.length >= 5, `n=${regionIds.length}`);
    const [rA1, rA2, rB1, rB2, rFree] = regionIds;
    const homes = [rA1, rA1, rA2, rB1, rB2, rFree]; // ketua + 5 anggota
    const allIds = [leaderId, ...memberIds];
    db.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id = ?').run(leaderId);
    allIds.forEach((cid, i) => {
      db.prepare('UPDATE citizens SET home_region_id = ?, region_id = ? WHERE id = ?').run(homes[i], homes[i], cid);
    });
    const cA = db.prepare("INSERT INTO country (name,ideology,system,founder_id,capital,founded,treasury,treasury_usd,tax_income,tax_production,tax_import,tax_export,president_id,admin_pay_mult,travel_tickets,mobilization_until,budget_kind,budget_until,holiday_at) VALUES ('Negara A','Konservatisme','presidensial',?,'Jakarta','2026-09-23',0,0,2,1,2,2,?,1,1,0,'',0,0) RETURNING id").get(leaderId, leaderId);
    const cB = db.prepare("INSERT INTO country (name,ideology,system,founder_id,capital,founded,treasury,treasury_usd,tax_income,tax_production,tax_import,tax_export,president_id,admin_pay_mult,travel_tickets,mobilization_until,budget_kind,budget_until,holiday_at) VALUES ('Negara B','Konservatisme','presidensial',?,'Jakarta','2026-09-23',0,0,2,1,2,2,?,1,1,0,'',0,0) RETURNING id").get(leaderId, leaderId);
    const countryA = cA.id, countryB = cB.id;
    db.prepare('UPDATE regions SET country_id = ? WHERE id IN (?,?)').run(countryA, rA1, rA2);
    db.prepare('UPDATE regions SET country_id = ? WHERE id IN (?,?)').run(countryB, rB1, rB2);
    db.close();

    r = await api(jarL, '/api/parties', { name: 'Partai Cepat', tag: 'CPT', ideology: 'Progresif', type: 'open' });
    check('Ketua dirikan partai Cepat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const partyId = r.data.partyId;
    for (let i = 0; i < 5; i++) {
      r = await api(jars[i], `/api/parties/${partyId}/join`, {});
      check(`${names[i]} gabung partai (API)`, r.status === 200 && r.data.role === 'member', `status=${r.status}`);
    }

    // Kursi + penunjukan langsung di DB: partai 5 kursi di A, 3 kursi di B.
    // Penunjukan: anggota_cepat_5 (wilayah merdeka) ditunjuk ke A; anggota
    // _cepat_1 (sudah warga A) ditunjuk juga ke A — keduanya menguji cabang
    // UNION agregasi (yang kedua harus tetap terhitung SEKALI di A).
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('INSERT INTO party_seats (party_id,country_id,seats) VALUES (?,?,?)').run(partyId, countryA, 5);
    db2.prepare('INSERT INTO party_seats (party_id,country_id,seats) VALUES (?,?,?)').run(partyId, countryB, 3);
    db2.prepare('INSERT INTO party_mp_assignments (party_id,country_id,citizen_id,assigned_by,assigned_at) VALUES (?,?,?,?,?)')
      .run(partyId, countryA, memberIds[4], leaderId, Date.now());
    db2.prepare('INSERT INTO party_mp_assignments (party_id,country_id,citizen_id,assigned_by,assigned_at) VALUES (?,?,?,?,?)')
      .run(partyId, countryA, memberIds[0], leaderId, Date.now());
    db2.close();

    // Hitungan independen (JS, dari DB): terisi = anggota yang home region-
    // nya di negara itu ATAU punya penunjukan aktif di negara itu.
    const db3 = new DatabaseSync(DB_PATH);
    const membersDb = db3.prepare('SELECT pm.citizen_id, c.home_region_id FROM party_members pm JOIN citizens c ON c.id = pm.citizen_id WHERE pm.party_id = ? AND pm.role IN (\'leader\',\'secretary\',\'member\')').all(partyId);
    const regionCountry = new Map(db3.prepare('SELECT id, country_id FROM regions').all().map((x) => [x.id, x.country_id]));
    const assignsDb = db3.prepare('SELECT citizen_id, country_id FROM party_mp_assignments a WHERE a.party_id = ? AND EXISTS (SELECT 1 FROM party_seats ps WHERE ps.party_id = a.party_id AND ps.country_id = a.country_id AND ps.seats > 0)').all(partyId);
    db3.close();
    const expectedFilled = new Map();
    for (const m of membersDb) {
      const homeCountry = regionCountry.get(m.home_region_id);
      if (homeCountry != null) {
        if (!expectedFilled.has(homeCountry)) expectedFilled.set(homeCountry, new Set());
        expectedFilled.get(homeCountry).add(m.citizen_id);
      }
    }
    for (const a of assignsDb) {
      if (!expectedFilled.has(a.country_id)) expectedFilled.set(a.country_id, new Set());
      expectedFilled.get(a.country_id).add(a.citizen_id);
    }

    // --- (1) Detail partai: angka + kecepatan ---
    const d = await timed(jarL, `/api/parties/${partyId}`);
    check('Detail partai: HTTP 200', d.status === 200, `status=${d.status}`);
    check('Detail partai: < 5 detik (bug #98: dulu 10–15 dtk di live)', d.ms < 5000, `${d.ms} ms`);
    const mpSeats = Object.fromEntries((d.data.mp_seats || []).map((s) => [s.country_id, s]));
    check('Detail partai: mp_seats negara A terisi = hitungan independen',
      mpSeats[countryA] && mpSeats[countryA].filled === (expectedFilled.get(countryA)?.size || 0) && mpSeats[countryA].seats === 5 && mpSeats[countryA].available === 5 - (expectedFilled.get(countryA)?.size || 0),
      `filled=${mpSeats[countryA]?.filled} (harap ${(expectedFilled.get(countryA)?.size || 0)})`);
    check('Detail partai: mp_seats negara B terisi = hitungan independen',
      mpSeats[countryB] && mpSeats[countryB].filled === (expectedFilled.get(countryB)?.size || 0) && mpSeats[countryB].seats === 3 && mpSeats[countryB].available === 3 - (expectedFilled.get(countryB)?.size || 0),
      `filled=${mpSeats[countryB]?.filled} (harap ${(expectedFilled.get(countryB)?.size || 0)})`);
    const byId = Object.fromEntries((d.data.members || []).map((m) => [m.citizen_id, m]));
    check('Detail partai: anggota warga A is_mp=true', byId[memberIds[0]]?.is_mp === true && byId[memberIds[1]]?.is_mp === true);
    check('Detail partai: anggota warga B is_mp=true', byId[memberIds[2]]?.is_mp === true && byId[memberIds[3]]?.is_mp === true);
    check('Detail partai: anggota wilayah merdeka + ditunjuk ke A is_mp=true, mp_country_id=A',
      byId[memberIds[4]]?.is_mp === true && byId[memberIds[4]]?.mp_country_id === countryA,
      `mp_country_id=${byId[memberIds[4]]?.mp_country_id}`);
    check('Detail partai: 6 anggota tampil', (d.data.members || []).length === 6, `n=${(d.data.members || []).length}`);

    // --- (2) Parlemen: isi + kecepatan ---
    const p = await timed(jarL, '/api/parliament');
    check('Parlemen: HTTP 200', p.status === 200, `status=${p.status}`);
    check('Parlemen: < 5 detik (bug #98: dulu 15–20 dtk di live)', p.ms < 5000, `${p.ms} ms`);
    check('Parlemen: filledSeats = 5 (kursi negara A saja — parlemen per negara)', p.data.filledSeats === 5, `filledSeats=${p.data.filledSeats}`);
    check('Parlemen: partySeats memuat Partai Cepat 5 kursi di negara A',
      (p.data.partySeats || []).some((x) => x.id === partyId && x.seats === 5),
      JSON.stringify(p.data.partySeats));
    check('Parlemen: ketua isMp=true', p.data.isMp === true);
    check('Parlemen: negara = Negara A', p.data.country?.name === 'Negara A', `country=${p.data.country?.name}`);
    check('Parlemen: nextElection null (belum ada pemilu)', p.data.nextElection === null);

    // --- (3) Beban paralel: 30 request serentak harus selesai cepat ---
    const t0 = Date.now();
    const batch = await Promise.all(Array.from({ length: 30 }, (_, i) =>
      api(i % 2 === 0 ? jarL : jars[0], i % 2 === 0 ? `/api/parties/${partyId}` : '/api/parliament', undefined, 'GET')));
    const batchMs = Date.now() - t0;
    check('Paralel 30 request: semua HTTP 200', batch.every((x) => x.status === 200), `gagal=${batch.filter((x) => x.status !== 200).length}`);
    check('Paralel 30 request: total < 10 detik', batchMs < 10000, `${batchMs} ms`);

    console.log(`\n[partai-parlemen-cepat-dom] ${passed} lolos, ${failed} gagal`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    stop();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
