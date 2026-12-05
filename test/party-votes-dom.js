// Parlementer — tes DOM riwayat voting partai v8.0.27 (jsdom + server sungguhan).
// Implementasi ulang di atas master v8.0.20: fitur v5.7.25 Lane 5 yang sama
// (commit 37d39cbf) hilang saat parent me-reset 15 branch lane ke master
// (5 Des 2026 ~00:05 WIB) — dihidupkan kembali tanpa mengubah perilaku.
// Membuktikan di UI (bukan cuma API):
//   (1) /api/parliament mengembalikan lawPartyVotes: per UU, rincian suara
//       Ya/Abstain/Tidak dari tiap partai (dihitung dari law_votes +
//       citizens.party_id);
//   (2) Halaman #/parliament menampilkan rincian itu di kartu UU
//       ("📊 Suara per partai (N suara)": Partai Biru Ya 1, Partai Kuning
//       Tidak 1);
//   (3) UU tanpa suara TIDAK menampilkan rincian;
//   (4) Pemilih yang keluar partai setelah memilih masuk bucket
//       "Tanpa Partai" (atribusi pakai keanggotaan saat ini);
//   (5) Fungsi murni renderPartyVotes: '' bila kosong, aman dari XSS
//       (nama partai di-escape).
// Referensi ide: eRepublik — anggota kongres mempublikasikan catatan suara
// mereka (https://www.erepublik.com/en/article/847496); di Parlementer
// rincian dihitung server dari law_votes sehingga selalu jujur.
// Jalankan: node test/party-votes-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3480);
const DB_PATH = testDbPath('/tmp/parlementer-party-votes-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.57';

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

  console.log('[party-votes-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'party-votes-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'party-votes-dom-bootstrap' },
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

//   (6) REGRESI BUG #102 (5 Des 2026): query lawPartyVotes di
//       src/api-civic.js TIDAK BOLEH memakai alias kolom di dalam
//       ekspresi ORDER BY (mis. "(yes + abstain + no)") — Postgres asli
//       menolaknya ("column \"yes\" does not exist") sehingga
//       GET /api/parliament 500 di live, SEMENTARA pg-mem/SQLite
//       menerimanya dan semua tes tetap hijau. ORDER BY wajib mengulang
//       ekspresi SUM-nya. Cek statis di bawah (tanpa server) menangkap
//       regresi ini di CI.
const srcCivic = fs.readFileSync(ROOT + 'src/api-civic.js', 'utf8');
const pvQuery = srcCivic.match(/SELECT lv\.law_id AS law_id,[\s\S]*?party_name ASC`/);
check('REGRESI #102: query lawPartyVotes ada di src/api-civic.js', !!pvQuery);
check('REGRESI #102: ORDER BY TIDAK memakai alias (yes/abstain/no) dalam ekspresi — Postgres asli menolaknya', !!pvQuery && !/ORDER BY[^`]*\(\s*yes\s*\+/.test(pvQuery[0]) && /ORDER BY[^`]*SUM\(CASE WHEN lv\.vote/.test(pvQuery[0]), pvQuery ? pvQuery[0].match(/ORDER BY[^`]*/)?.[0]?.slice(0, 80) : '');
if (!pvQuery) { process.exitCode = 1; return; }

    const jarA = makeJar(); const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'pv-a@test.local', password: 'rahasia123', username: 'pv_a' });
    check('Daftar pv_a (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pv-b@test.local', password: 'rahasia123', username: 'pv_b' });
    check('Daftar pv_b (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const citizenA = meA.citizen.id;
    const homeRegion = meA.citizen.home_region_id;
    const citizenB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;
    let countryId;
    let party1Id; let party2Id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 500 WHERE id IN (?, ?)').run(citizenA, citizenB);
      // B pindah ke wilayah asal A supaya satu negara (kewarganegaraan =
      // home_region_id; pola e2e [7]).
      db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(homeRegion, homeRegion, citizenB);
      countryId = Number(db.prepare("INSERT INTO country (name, founder_id) VALUES ('Nusantara Tes', ?) RETURNING id").get(citizenA).id);
      db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryId, homeRegion);
      db.prepare("UPDATE db_meta SET value = ? WHERE key = 'parliament_opens_at'").run(String(Date.now() - 1000));
      db.close();
    }
    check('Negara seed + parlemen dibuka (DB)', !!countryId && !!homeRegion, `country=${countryId} region=${homeRegion}`);
    r = await api(jarA, '/api/parties', { name: 'Partai Biru', tag: 'BRU', ideology: 'Konservatif', type: 'application' });
    check('pv_a dirikan Partai Biru (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    party1Id = r.data.partyId;
    r = await api(jarB, '/api/parties', { name: 'Partai Kuning', tag: 'KNG', ideology: 'Progresif', type: 'application' });
    check('pv_b dirikan Partai Kuning (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    party2Id = r.data.partyId;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,?)').run(party1Id, countryId, 40);
      db.prepare('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,?)').run(party2Id, countryId, 20);
      db.close();
    }
    // --- (1) Usul + voting UU: Biru YA, Kuning TIDAK ---
    r = await api(jarA, '/api/parliament/law', { title: 'UU Tes Suara Partai', content: 'Undang-undang tes untuk rincian suara per partai.', kind: 'general' });
    check('pv_a usulkan UU Tes Suara Partai (API)', r.status === 200 && r.data.ok, `status=${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    const lawId = r.data.lawId || r.data.id;
    r = await api(jarA, '/api/parliament/vote', { law_id: lawId, vote: 'yes' });
    check('pv_a (Biru) memilih YA', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/parliament/vote', { law_id: lawId, vote: 'no' });
    check('pv_b (Kuning) memilih TIDAK', r.status === 200 && r.data.ok, `status=${r.status}`);
    // UU kedua tanpa suara apa pun.
    r = await api(jarA, '/api/parliament/law', { title: 'UU Tanpa Suara', content: 'Undang-undang tes kedua yang belum dipilih siapa pun.', kind: 'general' });
    check('pv_a usulkan UU Tanpa Suara (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const law2Id = r.data.lawId || r.data.id;

    r = await api(jarA, '/api/parliament', undefined, 'GET');
    const pv = r.data.lawPartyVotes || {};
    const rows1 = pv[lawId] || pv[String(lawId)] || [];
    const biru = rows1.find((x) => x.name === 'Partai Biru');
    const kuning = rows1.find((x) => x.name === 'Partai Kuning');
    check('API /api/parliament: lawPartyVotes UU 1 = Biru Ya 1 + Kuning Tidak 1',
      r.status === 200 && biru && biru.yes === 1 && biru.abstain === 0 && biru.no === 0
      && kuning && kuning.yes === 0 && kuning.abstain === 0 && kuning.no === 1,
      `lawPartyVotes=${JSON.stringify(pv[lawId] || pv[String(lawId)])}`);
    check('API /api/parliament: lawPartyVotes UU 2 (tanpa suara) kosong/tidak ada',
      !(pv[law2Id] || pv[String(law2Id)] || []).length, `uu2=${JSON.stringify(pv[law2Id] || pv[String(law2Id)])}`);

    // --- (2–3) UI halaman parlemen ---
    dom = await bootDom(BASE + '/#/parliament', jarA);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    // Tunggu render kartu UU (server lambat saat VM padat).
    for (let i = 0; i < 16 && !txt().includes('UU Tes Suara Partai'); i++) await sleep(500);
    check('Parlemen: judul PARLEMEN tampil', txt().includes('PARLEMEN'));
    check('Parlemen: kartu UU Tes Suara Partai tampil', txt().includes('UU Tes Suara Partai'));
    const details = [...document.querySelectorAll('details.party-votes')];
    check('Parlemen: tepat 1 rincian "Suara per partai" (UU tanpa suara tidak punya)', details.length === 1, `details=${details.length}`);
    const dTxt = details[0] ? details[0].textContent : '';
    check('Parlemen: rincian berisi "Suara per partai (2 suara)"', dTxt.includes('Suara per partai (2 suara)'), dTxt.slice(0, 120));
    check('Parlemen: rincian berisi Partai Biru — Ya 1', dTxt.includes('Partai Biru') && dTxt.includes('Ya 1'), dTxt.slice(0, 160));
    check('Parlemen: rincian berisi Partai Kuning — Tidak 1', dTxt.includes('Partai Kuning') && dTxt.includes('Tidak 1'), dTxt.slice(0, 160));
    check('Parlemen: rincian berisi "100% Ya" untuk Biru', dTxt.includes('100% Ya'));
    check('Parlemen: rincian berisi "0% Ya" untuk Kuning', dTxt.includes('0% Ya'));

    // --- (4) Pemilih keluar partai -> "Tanpa Partai" ---
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('DELETE FROM party_members WHERE party_id = ? AND citizen_id = ?').run(party1Id, citizenA);
      db.prepare('UPDATE citizens SET party_id = NULL WHERE id = ?').run(citizenA);
      db.close();
    }
    r = await api(jarA, '/api/parliament', undefined, 'GET');
    const pv2 = r.data.lawPartyVotes || {};
    const rows2 = pv2[lawId] || pv2[String(lawId)] || [];
    const tanpa = rows2.find((x) => x.name === 'Tanpa Partai');
    const kuning2 = rows2.find((x) => x.name === 'Partai Kuning');
    check('API: setelah pv_a keluar partai, suaranya masuk "Tanpa Partai" (Ya 1)',
      tanpa && tanpa.yes === 1 && tanpa.abstain === 0 && tanpa.no === 0
      && kuning2 && kuning2.no === 1 && !rows2.some((x) => x.name === 'Partai Biru'),
      `rows=${JSON.stringify(rows2)}`);

    // --- (5) Fungsi murni renderPartyVotes (tanpa server) ---
    check('renderPartyVotes([]) = string kosong', window.eval('renderPartyVotes([])') === '');
    check('renderPartyVotes(null) = string kosong', window.eval('renderPartyVotes(null)') === '');
    const html1 = window.eval("renderPartyVotes([{name:'P Biru',yes:2,abstain:1,no:0},{name:'P Kuning',yes:0,abstain:0,no:3}])");
    const tmp1 = new JSDOM(`<body>${html1}</body>`);
    const t1 = tmp1.window.document.body.textContent;
    check('renderPartyVotes: summary "Suara per partai (6 suara)"', t1.includes('Suara per partai (6 suara)'), t1.slice(0, 100));
    check('renderPartyVotes: P Biru "Ya 2 · Abstain 1 · Tidak 0 (67% Ya)"', t1.includes('P Biru') && t1.includes('Ya 2 · Abstain 1 · Tidak 0 (67% Ya)'), t1.slice(0, 160));
    check('renderPartyVotes: P Kuning "Ya 0 · Abstain 0 · Tidak 3 (0% Ya)"', t1.includes('P Kuning') && t1.includes('Ya 0 · Abstain 0 · Tidak 3 (0% Ya)'), t1.slice(0, 160));
    const htmlX = window.eval("renderPartyVotes([{name:'<script>alert(1)</script>',yes:1,abstain:0,no:0}])");
    check('renderPartyVotes: nama partai di-escape (tanpa tag script hidup)', !htmlX.includes('<script>alert') && htmlX.includes('&lt;script&gt;'), htmlX.slice(0, 120));
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
    await sleep(500);
  }

  console.log(`\n[party-votes-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
