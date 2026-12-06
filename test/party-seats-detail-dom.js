// Parlementer — tes DOM total kursi partai di DETAIL partai v8.0.62 (jsdom + server sungguhan).
// Lanjutan v8.0.47 (Lane 5): chip PETA KEKUATAN sudah memakai seats_total,
// tapi halaman DETAIL partai (#/parties/<id>) + panel PARTAIMU masih memakai
// `seats` = kursi di negara PEMANGGIL saja — penonton di wilayah merdeka /
// negara lain melihat "0 kursi di parlemen negaramu" meski partainya memegang
// kursi di negara lain. Kini /api/parties/:id mengembalikan seats_total +
// seats_by_country, dan detail + PARTAIMU menampilkan total + rincian.
// Membuktikan di API + UI:
//   (1) /api/parties/:id mengembalikan seats_total + seats_by_country per
//       partai (baris party_seats 0 kursi TIDAK dihitung); `seats` (negara
//       pemanggil) TIDAK berubah;
//   (2) Detail Partai Biru (8 Nusantara + 4 Kepri) sebagai penonton wilayah
//       merdeka menampilkan "12 kursi di parlemen" + rincian
//       "Nusantara 8 · Kepri 4" + baris "memegang 12 kursi", TANPA teks
//       "0 kursi di parlemen negaramu";
//   (3) Detail Partai Kuning (5 kursi Nusantara saja) menampilkan
//       "5 kursi di parlemen" TANPA rincian per negara dan TANPA "Kepri";
//   (4) Panel PARTAIMU di #/parties untuk pendiri Biru menampilkan
//       "12 kursi" (total), bukan "0 kursi".
// Jalankan: node test/party-seats-detail-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-party-seats-detail-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.72';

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

  console.log('[party-seats-detail-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'party-seats-detail-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'party-seats-detail-dom-bootstrap' },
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

    // --- (0) Dua pendiri partai + satu penonton di wilayah merdeka ---
    const jarA = makeJar(); const jarB = makeJar(); const jarV = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'psd-a@test.local', password: 'rahasia123', username: 'psd_a' });
    check('Daftar psd_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'psd-b@test.local', password: 'rahasia123', username: 'psd_b' });
    check('Daftar psd_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarV, '/api/auth/register', { email: 'psd-v@test.local', password: 'rahasia123', username: 'psd_v' });
    check('Daftar psd_v — penonton wilayah merdeka (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const cidA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const cidB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id IN (?, ?)').run(cidA, cidB);
      db.close();
    }
    r = await api(jarA, '/api/parties', { name: 'Partai Biru', tag: 'PBIR', ideology: 'Progresif', type: 'open' });
    check('psd_a dirikan Partai Biru (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyBiru = r.data.partyId;
    r = await api(jarB, '/api/parties', { name: 'Partai Kuning', tag: 'PKUN', ideology: 'Konservatif', type: 'open' });
    check('psd_b dirikan Partai Kuning (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyKuning = r.data.partyId;

    // --- Seed kursi lintas negara (langsung ke DB, pola e2e/mosi-perang) ---
    let countryNus = 0; let countryKep = 0;
    {
      const db = new DatabaseSync(DB_PATH);
      countryNus = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Nusantara', ?) RETURNING id").get(cidA).id);
      countryKep = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Kepri', ?) RETURNING id").get(cidA).id);
      const ins = db.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,?)');
      ins.run(partyBiru, countryNus, 8);
      ins.run(partyBiru, countryKep, 4);
      ins.run(partyKuning, countryNus, 5);
      ins.run(partyKuning, countryKep, 0);
      db.close();
    }
    check('Seed: 2 negara + 4 baris party_seats', countryNus > 0 && countryKep > 0 && countryNus !== countryKep, `nus=${countryNus} kep=${countryKep}`);

    // --- (1) API /api/parties/:id sebagai penonton wilayah merdeka ---
    const detBiru = (await api(jarV, `/api/parties/${partyBiru}`, undefined, 'GET')).data;
    const detKuning = (await api(jarV, `/api/parties/${partyKuning}`, undefined, 'GET')).data;
    check('API detail: Partai Biru ada', !!detBiru.party, `party=${detBiru.party?.name}`);
    check('API detail: Biru seats = 0 (penonton wilayah merdeka, tidak berubah)', detBiru.party && detBiru.party.seats === 0, `seats=${detBiru.party?.seats}`);
    check('API detail: Biru seats_total = 12 (8 + 4 lintas negara)', detBiru.party && detBiru.party.seats_total === 12, `seats_total=${detBiru.party?.seats_total}`);
    check('API detail: Biru seats_by_country = Nusantara 8 + Kepri 4',
      detBiru.party && Array.isArray(detBiru.party.seats_by_country) && detBiru.party.seats_by_country.length === 2
      && detBiru.party.seats_by_country.some((x) => x.country === 'Nusantara' && x.seats === 8)
      && detBiru.party.seats_by_country.some((x) => x.country === 'Kepri' && x.seats === 4),
      `by_country=${JSON.stringify(detBiru.party?.seats_by_country)}`);
    check('API detail: Kuning seats_total = 5 (baris 0 kursi tidak dihitung)', detKuning.party && detKuning.party.seats_total === 5, `seats_total=${detKuning.party?.seats_total}`);
    check('API detail: Kuning seats_by_country hanya 1 entri (Nusantara 5)',
      detKuning.party && Array.isArray(detKuning.party.seats_by_country) && detKuning.party.seats_by_country.length === 1
      && detKuning.party.seats_by_country[0].country === 'Nusantara' && detKuning.party.seats_by_country[0].seats === 5,
      `by_country=${JSON.stringify(detKuning.party?.seats_by_country)}`);
    check('API detail: mp_seats Biru tetap 2 negara (tidak berubah)', Array.isArray(detBiru.mp_seats) && detBiru.mp_seats.length === 2, `mp_seats=${JSON.stringify(detBiru.mp_seats)}`);

    // --- (2) UI detail Partai Biru sebagai penonton wilayah merdeka ---
    dom = await bootDom(BASE + `/#/parties/${partyBiru}`, jarV);
    let doc = dom.window.document;
    let text = doc.body.textContent || '';
    check('UI detail Biru: judul partai tampil', text.includes('PARTAI BIRU') || text.includes('Partai Biru'));
    check('UI detail Biru: "12 kursi di parlemen" (bukan "0 kursi")', text.includes('12 kursi di parlemen'), text.slice(0, 300));
    check('UI detail Biru: rincian "Nusantara 8" + "Kepri 4" tampil', text.includes('Nusantara 8') && text.includes('Kepri 4'), text.slice(0, 400));
    check('UI detail Biru: baris "memegang 12 kursi" tampil', text.includes('memegang 12 kursi'), text.slice(0, 400));
    check('UI detail Biru: TANPA teks "0 kursi di parlemen negaramu"', !text.includes('0 kursi di parlemen negaramu'));
    dom.window.close(); dom = null;

    // --- (3) UI detail Partai Kuning (satu negara) ---
    dom = await bootDom(BASE + `/#/parties/${partyKuning}`, jarV);
    doc = dom.window.document;
    text = doc.body.textContent || '';
    check('UI detail Kuning: "5 kursi di parlemen"', text.includes('5 kursi di parlemen'), text.slice(0, 300));
    check('UI detail Kuning: baris "memegang 5 kursi" tampil', text.includes('memegang 5 kursi'));
    check('UI detail Kuning: TANPA rincian per negara (tanpa "Kepri")', !text.includes('Kepri'), text.slice(0, 300));
    check('UI detail Kuning: TANPA teks "0 kursi"', !text.includes('0 kursi'));
    dom.window.close(); dom = null;

    // --- (4) UI #/parties — panel PARTAIMU pendiri Biru menampilkan total ---
    dom = await bootDom(BASE + '/#/parties', jarA);
    doc = dom.window.document;
    const panelMine = [...doc.querySelectorAll('.panel')].find((p) => p.querySelector('h3')?.textContent.includes('PARTAIMU'));
    check('UI: panel PARTAIMU tampil', !!panelMine);
    check('UI: PARTAIMU pendiri Biru "12 kursi" (total, bukan "0 kursi")',
      !!panelMine && panelMine.textContent.includes('12 kursi') && !panelMine.textContent.includes('0 kursi'),
      (panelMine?.textContent || '').slice(0, 200));
    check('UI: PARTAIMU merinci "Nusantara 8" + "Kepri 4"',
      !!panelMine && panelMine.textContent.includes('Nusantara 8') && panelMine.textContent.includes('Kepri 4'));
  } finally {
    if (dom) dom.window.close();
    stop();
    await sleep(500);
  }

  console.log(`\n[party-seats-detail-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
