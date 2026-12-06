// Parlementer — tes DOM proyeksi kursi pemilu parlemen v8.0.79 (jsdom + server sungguhan).
// Lanjutan kerja kursi Lane 5 (v8.0.29 chip PETA KEKUATAN, v8.0.62 detail
// partai): halaman Pemilu (#/elections) selama ini hanya menampilkan "N
// suara" per partai di pemilu parlemen — pemilih tidak tahu berapa kursi
// yang akan didapat partainya bila pemilu ditutup sekarang. Kini tiap
// partai menampilkan proyeksi kursinya — "±N kursi" saat pemilu masih
// dibuka, "🏛️ N kursi" saat sudah ditutup (suara final, proyeksi = hasil).
// Rumus sama persis dengan alokasi tick.js saat penutupan: kursi =
// round(suara/totalSuara * 60), selisih pembulatan dikoreksi pada partai
// suara terbanyak supaya total tepat 60.
// Membuktikan:
//   (1) Fungsi murni projectParliamentSeats: 60/40 → 36/24; 50/30/20 →
//       30/18/12; 7 partai × 10 suara → koreksi −3 ke partai pertama
//       (6/9/9/9/9/9/9, total 60); 0 suara → semua 0; 1 partai → 60;
//       electionSeatsText: open → " · ±36 kursi", closed → " · 🏛️ 45 kursi";
//   (2) UI #/elections: pemilu parlemen OPEN (Alpha 60 suara, Beta 40)
//       menampilkan "±36 kursi" + "±24 kursi"; pemilu parlemen CLOSED
//       (Alpha 75, Beta 25) menampilkan "🏛️ 45 kursi" + "🏛️ 15 kursi";
//       teks "N suara" tetap tampil dan tombol PILIH PARTAI tetap ada.
// Jalankan: node test/election-seats-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3482);
const DB_PATH = testDbPath('/tmp/parlementer-election-seats-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.79';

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
  // --- (1) Fungsi murni (tanpa server) ---
  const modSrc = fs.readFileSync(new URL('../public/js/election-seats.js', import.meta.url), 'utf-8');
  const mod = new Function(`${modSrc}; return { projectParliamentSeats, electionSeatsText };`)();
  const seatsOf = (rows) => rows.map((r) => r.seats);
  check('Murni: 60/40 suara → 36/24 kursi (total 60)',
    JSON.stringify(seatsOf(mod.projectParliamentSeats([{ id: 1, votes: 60 }, { id: 2, votes: 40 }]))) === '[36,24]');
  check('Murni: 50/30/20 suara → 30/18/12 kursi',
    JSON.stringify(seatsOf(mod.projectParliamentSeats([{ id: 1, votes: 50 }, { id: 2, votes: 30 }, { id: 3, votes: 20 }]))) === '[30,18,12]');
  check('Murni: 7 partai × 10 suara → koreksi −3 ke partai pertama (6/9×6, total 60)',
    JSON.stringify(seatsOf(mod.projectParliamentSeats(Array.from({ length: 7 }, (_, i) => ({ id: i + 1, votes: 10 }))))) === '[6,9,9,9,9,9,9]');
  check('Murni: 0 suara → semua 0 kursi',
    JSON.stringify(seatsOf(mod.projectParliamentSeats([{ id: 1, votes: 0 }, { id: 2, votes: 0 }]))) === '[0,0]');
  check('Murni: 1 partai 100% suara → 60 kursi',
    JSON.stringify(seatsOf(mod.projectParliamentSeats([{ id: 1, votes: 5 }]))) === '[60]');
  check('Murni: daftar kosong → []',
    JSON.stringify(mod.projectParliamentSeats([])) === '[]');
  check('Murni: electionSeatsText open → " · ±36 kursi"',
    mod.electionSeatsText([{ id: 1, votes: 60 }, { id: 2, votes: 40 }], 1, 'open') === ' · ±36 kursi');
  check('Murni: electionSeatsText closed → " · 🏛️ 45 kursi"',
    mod.electionSeatsText([{ id: 1, votes: 75 }, { id: 2, votes: 25 }], 1, 'closed') === ' · 🏛️ 45 kursi');
  check('Murni: electionSeatsText partai tak dikenal → kosong',
    mod.electionSeatsText([{ id: 1, votes: 60 }], 99, 'open') === '');

  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[election-seats-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'election-seats-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'election-seats-dom-bootstrap' },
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
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (0) Dua pendiri partai + negara ---
    const jarA = makeJar(); const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'es-a@test.local', password: 'rahasia123', username: 'es_a' });
    check('Daftar es_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'es-b@test.local', password: 'rahasia123', username: 'es_b' });
    check('Daftar es_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const cidA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const cidB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id IN (?, ?)').run(cidA, cidB);
      db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
      db.close();
    }
    r = await api(jarA, '/api/countries', { name: 'Negara ES', ideology: 'Konservatisme', system: 'presidensial' });
    check('es_a mendirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status} countryId=${r.data.countryId}`);
    const countryId = r.data.countryId;
    r = await api(jarA, '/api/parties', { name: 'Partai Alpha', tag: 'ALFA', ideology: 'Progresif', type: 'open' });
    check('es_a dirikan Partai Alpha (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyAlpha = r.data.partyId;
    r = await api(jarB, '/api/parties', { name: 'Partai Beta', tag: 'BETA', ideology: 'Konservatif', type: 'open' });
    check('es_b dirikan Partai Beta (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyBeta = r.data.partyId;

    // --- Seed pemilu parlemen OPEN (60/40) + CLOSED (75/25), langsung ke DB ---
    const now = Date.now();
    let openId = 0; let closedId = 0;
    // (Indeks unik parsial: max 1 pemilu parlemen AKTIF per negara —
    // pendirian negara sudah membuat 1 baris 'scheduled'; baris itu
    // dipakai ulang jadi OPEN, bukan insert baru.)
    {
      const db = new DatabaseSync(DB_PATH);
      const sched = db.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(countryId);
      db.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ?, created_at = ? WHERE id = ?").run(now - 3600000, now + 86400000, now - 7200000, sched.id);
      openId = Number(sched.id);
      closedId = Number(db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','closed',?,?,?,?) RETURNING id")
        .get(now - 172800000, now - 86400000, countryId, now - 259200000).id);
      const ins = db.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?,?,?,?)');
      ins.run(openId, cidA, partyAlpha, 60);
      ins.run(openId, cidB, partyBeta, 40);
      ins.run(closedId, cidA, partyAlpha, 75);
      ins.run(closedId, cidB, partyBeta, 25);
      db.close();
    }
    check('Seed: pemilu OPEN + CLOSED + 4 baris kandidat', openId > 0 && closedId > 0 && openId !== closedId, `open=${openId} closed=${closedId}`);

    // --- (2) API /api/elections mengembalikan suara per partai ---
    const el = (await api(jarA, '/api/elections', undefined, 'GET')).data;
    const openEl = (el.elections || []).find((e) => e.id === openId);
    const closedEl = (el.elections || []).find((e) => e.id === closedId);
    check('API: pemilu OPEN tampil di /api/elections', !!openEl, `ids=${(el.elections || []).map((e) => e.id).join(',')}`);
    check('API: pemilu CLOSED tampil di /api/elections', !!closedEl);
    check('API: OPEN — Alpha 60 suara, Beta 40 suara',
      !!openEl && Array.isArray(openEl.parties)
      && openEl.parties.some((p) => p.id === partyAlpha && Number(p.votes) === 60)
      && openEl.parties.some((p) => p.id === partyBeta && Number(p.votes) === 40),
      `parties=${JSON.stringify(openEl?.parties)}`);
    check('API: CLOSED — Alpha 75 suara, Beta 25 suara',
      !!closedEl && Array.isArray(closedEl.parties)
      && closedEl.parties.some((p) => p.id === partyAlpha && Number(p.votes) === 75)
      && closedEl.parties.some((p) => p.id === partyBeta && Number(p.votes) === 25),
      `parties=${JSON.stringify(closedEl?.parties)}`);

    // --- (3) UI #/elections: proyeksi di OPEN, hasil di CLOSED ---
    dom = await bootDom(BASE + '/#/elections', jarA);
    const doc = dom.window.document;
    const text = doc.body.textContent || '';
    check('UI: panel PEMILU PARLEMEN — OPEN tampil', text.includes('PEMILU PARLEMEN — OPEN'), text.slice(0, 300));
    check('UI: panel PEMILU PARLEMEN — CLOSED tampil', text.includes('PEMILU PARLEMEN — CLOSED'), text.slice(0, 300));
    check('UI: OPEN — Alpha "60 suara" tetap tampil', text.includes('60 suara'));
    check('UI: OPEN — Alpha "±36 kursi" (proyeksi 60%) tampil', text.includes('±36 kursi'), text.slice(0, 500));
    check('UI: OPEN — Beta "±24 kursi" (proyeksi 40%) tampil', text.includes('±24 kursi'), text.slice(0, 500));
    check('UI: CLOSED — Alpha "🏛️ 45 kursi" (hasil 75%) tampil', text.includes('🏛️ 45 kursi'), text.slice(0, 500));
    check('UI: CLOSED — Beta "🏛️ 15 kursi" (hasil 25%) tampil', text.includes('🏛️ 15 kursi'), text.slice(0, 500));
    check('UI: tombol PILIH PARTAI tetap ada di pemilu OPEN', !!doc.querySelector('[data-pvote]'));
  } finally {
    if (dom) dom.window.close();
    stop();
    await sleep(500);
  }

  console.log(`\n[election-seats-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
