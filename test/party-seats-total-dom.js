// Parlementer — tes DOM total kursi partai lintas negara v8.0.47 (jsdom + server sungguhan).
// Masalah yang diperbaiki (Lane 5, poles berkelanjutan): chip "N kursi" di
// PETA KEKUATAN (#/parties) memakai `seats` = kursi di negara PEMANGGIL saja,
// sehingga pemain di wilayah merdeka (countryId -1) melihat SEMUA partai
// "0 kursi" — peta kekuatan jadi tidak berguna, dan partai besar di negara
// lain terbaca lemah. Kini chip memakai `seats_total` (total di semua negara)
// + rincian per negara bila kursi tersebar di >1 negara.
// Membuktikan di API + UI:
//   (1) /api/parties mengembalikan seats_total + seats_by_country per partai
//       (baris party_seats 0 kursi TIDAK dihitung);
//   (2) `seats` (negara pemanggil) TIDAK berubah — Pemilu/e2e tetap pakai itu;
//   (3) Kartu Partai Biru (8 Nusantara + 4 Kepri) menampilkan chip
//       "12 kursi" + rincian "Nusantara 8 · Kepri 4" meski penonton di wilayah
//       merdeka (seats = 0);
//   (4) Kartu satu negara (Partai Kuning, 5 kursi Nusantara) menampilkan
//       "5 kursi" TANPA rincian per negara;
//   (5) Fungsi murni partySeatsChip/partySeatsBreakdown: fallback ke `seats`
//       bila API lama, '' bila kosong/satu negara, nama negara di-escape (XSS).
// Jalankan: node test/party-seats-total-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3480);
const DB_PATH = testDbPath('/tmp/parlementer-party-seats-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.56';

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

  console.log('[party-seats-total-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'party-seats-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'party-seats-dom-bootstrap' },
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
    let r = await api(jarA, '/api/auth/register', { email: 'ps-a@test.local', password: 'rahasia123', username: 'ps_a' });
    check('Daftar ps_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'ps-b@test.local', password: 'rahasia123', username: 'ps_b' });
    check('Daftar ps_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarV, '/api/auth/register', { email: 'ps-v@test.local', password: 'rahasia123', username: 'ps_v' });
    check('Daftar ps_v — penonton wilayah merdeka (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const cidA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const cidB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 200 WHERE id IN (?, ?)').run(cidA, cidB);
      db.close();
    }
    r = await api(jarA, '/api/parties', { name: 'Partai Biru', tag: 'PBIR', ideology: 'Progresif', type: 'open' });
    check('ps_a dirikan Partai Biru (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyBiru = r.data.partyId;
    r = await api(jarB, '/api/parties', { name: 'Partai Kuning', tag: 'PKUN', ideology: 'Konservatif', type: 'open' });
    check('ps_b dirikan Partai Kuning (API)', r.status === 200 && r.data.ok && !!r.data.partyId, `status=${r.status} partyId=${r.data.partyId}`);
    const partyKuning = r.data.partyId;

    // --- Seed kursi lintas negara (langsung ke DB, pola e2e/mosi-perang) ---
    // Biru: Nusantara 8 + Kepri 4 = total 12. Kuning: Nusantara 5 + Kepri 0
    // (baris 0 kursi harus TIDAK muncul di rincian/total).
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

    // --- (1)+(2) API /api/parties sebagai penonton wilayah merdeka ---
    const listV = (await api(jarV, '/api/parties', undefined, 'GET')).data;
    const biru = (listV.parties || []).find((p) => p.name === 'Partai Biru');
    const kuning = (listV.parties || []).find((p) => p.name === 'Partai Kuning');
    check('API: Partai Biru ada di daftar', !!biru);
    check('API: Partai Kuning ada di daftar', !!kuning);
    check('API: Biru seats = 0 (penonton di wilayah merdeka)', biru && biru.seats === 0, `seats=${biru?.seats}`);
    check('API: Biru seats_total = 12 (8 + 4 lintas negara)', biru && biru.seats_total === 12, `seats_total=${biru?.seats_total}`);
    check('API: Biru seats_by_country = Nusantara 8 + Kepri 4',
      biru && Array.isArray(biru.seats_by_country) && biru.seats_by_country.length === 2
      && biru.seats_by_country.some((x) => x.country === 'Nusantara' && x.seats === 8)
      && biru.seats_by_country.some((x) => x.country === 'Kepri' && x.seats === 4),
      `by_country=${JSON.stringify(biru?.seats_by_country)}`);
    check('API: Kuning seats_total = 5 (baris 0 kursi tidak dihitung)', kuning && kuning.seats_total === 5, `seats_total=${kuning?.seats_total}`);
    check('API: Kuning seats_by_country hanya 1 entri (Nusantara 5)',
      kuning && Array.isArray(kuning.seats_by_country) && kuning.seats_by_country.length === 1
      && kuning.seats_by_country[0].country === 'Nusantara' && kuning.seats_by_country[0].seats === 5,
      `by_country=${JSON.stringify(kuning?.seats_by_country)}`);
    // mine pendiri Biru ikut membawa total (konsistensi API).
    const listA = (await api(jarA, '/api/parties', undefined, 'GET')).data;
    check('API: mine pendiri Biru seats_total = 12', listA.mine && listA.mine.seats_total === 12, `mine_total=${listA.mine?.seats_total}`);

    // --- (3)+(4) UI #/parties sebagai penonton wilayah merdeka ---
    dom = await bootDom(BASE + '/#/parties', jarV);
    const { window } = dom;
    const doc = window.document;
    const panel = [...doc.querySelectorAll('.panel')].find((p) => p.querySelector('h3')?.textContent.includes('PETA KEKUATAN'));
    check('UI: panel PETA KEKUATAN tampil', !!panel);
    check('UI: keterangan kursi total tampil', !!panel?.textContent.includes('total kursi partai di semua negara'));
    const cardOf = (name) => panel ? [...panel.querySelectorAll('.card')].find((c) => c.querySelector('h4')?.textContent.includes(name)) : null;
    const cardBiru = cardOf('Partai Biru');
    const cardKuning = cardOf('Partai Kuning');
    check('UI: kartu Partai Biru ada', !!cardBiru);
    check('UI: kartu Partai Kuning ada', !!cardKuning);
    check('UI: chip Partai Biru "12 kursi" (bukan "0 kursi")', !!cardBiru?.querySelector('.chip')?.textContent.includes('12 kursi'), cardBiru?.querySelector('.chip')?.textContent || '(tanpa chip)');
    check('UI: kartu Biru merinci "Nusantara 8" + "Kepri 4"', !!cardBiru && cardBiru.textContent.includes('Nusantara 8') && cardBiru.textContent.includes('Kepri 4'), (cardBiru?.textContent || '').slice(0, 200));
    check('UI: chip Partai Kuning "5 kursi"', !!cardKuning?.querySelector('.chip')?.textContent.includes('5 kursi'), cardKuning?.querySelector('.chip')?.textContent || '(tanpa chip)');
    check('UI: kartu Kuning TANPA rincian per negara (satu negara)', !!cardKuning && !cardKuning.textContent.includes('🏛️'), (cardKuning?.textContent || '').slice(0, 200));

    // --- (5) Fungsi murni partySeatsChip/partySeatsBreakdown (tanpa server) ---
    check('partySeatsChip total 12', window.eval("partySeatsChip({seats:0,seats_total:12})") === '12 kursi');
    check('partySeatsChip fallback ke seats (API lama)', window.eval("partySeatsChip({seats:3})") === '3 kursi');
    check('partySeatsChip(null) = "0 kursi"', window.eval('partySeatsChip(null)') === '0 kursi');
    check('partySeatsBreakdown 1 negara = string kosong', window.eval("partySeatsBreakdown({seats_by_country:[{country:'Nusantara',seats:5}]})") === '');
    const bd = window.eval("partySeatsBreakdown({seats_by_country:[{country:'Nusantara',seats:8},{country:'Kepri',seats:4}]})");
    check('partySeatsBreakdown 2 negara "🏛️ Nusantara 8 · Kepri 4"', typeof bd === 'string' && bd.includes('🏛️ Nusantara 8 · Kepri 4'), bd);
    const bdX = window.eval("partySeatsBreakdown({seats_by_country:[{country:'<script>alert(1)</script>',seats:2},{country:'Kepri',seats:1}]})");
    check('partySeatsBreakdown: nama negara di-escape (tanpa tag script hidup)', !bdX.includes('<script>alert') && bdX.includes('&lt;script&gt;'), bdX.slice(0, 120));
  } finally {
    if (dom) dom.window.close();
    stop();
    await sleep(500);
  }

  console.log(`\n[party-seats-total-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
