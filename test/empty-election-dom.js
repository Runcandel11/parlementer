// Parlementer — tes DOM Pemilu Parlemen Kosong Bisa Diisi Partai Negara
// Lain (v7.0.48, jsdom + server sungguhan). Membuktikan:
//   (1) /api/world melaporkan versi 7.0.48;
//   (2) Statis: entri panduan politik-19 ada (total 252 entri); endpoint
//       GET /api/elections/empty ada di src/api-civic.js; seksi
//       #empty-elections + label "PEMILU PARLEMEN KOSONG DI NEGARA LAIN"
//       ada di app.js;
//   (3) API: negara Kosongraya pemilu parlemen OPEN 0 kandidat — warga
//       Kosongraya mustVote null + klaim 200 (pengecualian v7.0.31);
//       GET /api/elections/empty menampilkan pemilu Kosongraya untuk
//       ketua Isiraya, tapi TIDAK untuk warga Kosongraya sendiri;
//   (4) jsdom: ketua Isiraya buka #/elections → seksi #empty-elections
//       tampil + tombol DAFTARKAN PARTAIKU ada; klik → partai terdaftar +
//       seksi hilang; GET /api/elections warga Kosongraya menampilkan
//       Partai Isi di daftar vote;
//   (5) API setelah terisi: ketua Luaraya (negara ketiga) DITOLAK 400
//       ('bukan dari negaramu'); ketua Kosongraya (senegara) tetap 200;
//       warga Kosongraya kini mustVote terisi + bisa vote Partai Isi 200.
// Jalankan: node test/empty-election-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3535);
const DB_PATH = testDbPath('/tmp/parlementer-empty-election-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.11';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeJar(base) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn, presets = {}) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      if (presets.lang) {
        try { window.localStorage.setItem('parlementer_lang', presets.lang); } catch {}
      }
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

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

function db() { return new DatabaseSync(DB_PATH); }
function freeRegionId(excludeIds = []) {
  const d = db();
  const row = d.prepare(`SELECT id FROM regions WHERE country_id IS NULL ${excludeIds.length ? 'AND id NOT IN (' + excludeIds.map(() => '?').join(',') + ')' : ''} ORDER BY id ASC LIMIT 1`).get(...excludeIds);
  d.close();
  return row?.id || null;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[empty-election-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'empty-election-test-secret', ADMIN_BOOTSTRAP_CODE: 'empty-election-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[empty-election-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.11', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Statis: panduan + endpoint + seksi klien.
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("Panduan politik-19 'Pemilu parlemen kosong bisa diisi partai negara lain' ada (total 252 entri)",
      guideText.includes("id: 'politik-19'") && guideCount === 252, `count=${guideCount}`);
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("app.js: seksi pemilu kosong ada (#empty-elections + label + fetch /api/elections/empty)",
      appText.includes('empty-elections') && appText.includes('PEMILU PARLEMEN KOSONG DI NEGARA LAIN') && appText.includes("api('/api/elections/empty')"),
      'seksi ada');
    const civicText = fs.readFileSync(ROOT + 'src/api-civic.js', 'utf8');
    check("src/api-civic.js: endpoint GET /api/elections/empty ada",
      civicText.includes("app.get('/api/elections/empty'") && civicText.includes('Pemilu kosong boleh diisi partai negara lain'),
      'endpoint ada');

    // (3) Setup: Kosongraya (pemilu parlemen OPEN 0 kandidat) + warga A.
    const jarA = makeJar(BASE);
    let r = await api(jarA, '/api/auth/register', { email: 'kosong@test.local', password: 'rahasia123', username: 'ketua_kosong' });
    check('Daftar ketua_kosong (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meA0 = await (await jarA('/api/me')).json();
    const aRegion = freeRegionId();
    check('Ada wilayah merdeka untuk Kosongraya', !!aRegion, `region=${aRegion}`);
    {
      const d = db();
      d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(aRegion, aRegion, meA0.citizen.id);
      d.close();
    }
    r = await api(jarA, '/api/countries', { name: 'Kosongraya', ideology: 'Konservatisme', system: 'presidensial' });
    check('ketua_kosong mendirikan negara Kosongraya', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const kosongCountryId = r.data.countryId;
    {
      // v7.0.52: negara didirikan TANPA nama (NULL, "Belum Dinamai" —
      // nama ditetapkan pendiri/parlemen belakangan, POST /api/countries
      // mengabaikan field name); beri nama lewat DB supaya toast +
      // panel pemilu bisa diuji menyebut negara.
      const d = db();
      d.prepare("UPDATE country SET name = 'Kosongraya' WHERE id = ?").run(kosongCountryId);
      d.close();
    }
    r = await api(jarA, '/api/parties', { name: 'Partai Kosong', tag: 'KSG', ideology: 'Konservatif', type: 'open' });
    check('ketua_kosong mendirikan Partai Kosong', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
    let parlElId = null;
    {
      const d = db();
      const el = d.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(kosongCountryId);
      check('Pemilu parlemen terjadwal otomatis untuk Kosongraya', !!el, `election=${el?.id}`);
      parlElId = el?.id;
      d.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parlElId);
      d.close();
    }
    const jarWA = makeJar(BASE);
    r = await api(jarWA, '/api/auth/register', { email: 'warga_kosong@test.local', password: 'rahasia123', username: 'warga_kosong' });
    check('Daftar warga_kosong (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meWA0 = await (await jarWA('/api/me')).json();
    {
      const d = db();
      d.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(aRegion, aRegion, meWA0.citizen.id);
      d.close();
    }
    const meWA1 = await (await jarWA('/api/me')).json();
    check('Pemilu 0 kandidat: mustVote warga Kosongraya null', meWA1.mustVote === null, JSON.stringify(meWA1.mustVote));
    r = await api(jarWA, '/api/claim', {});
    check('Pemilu 0 kandidat: POST /api/claim warga Kosongraya 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // Setup: Isiraya (ketua asing pengisi) + Luaraya (ketua asing ketiga).
    const jarB = makeJar(BASE);
    r = await api(jarB, '/api/auth/register', { email: 'isi@test.local', password: 'rahasia123', username: 'ketua_isi' });
    check('Daftar ketua_isi (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meB0 = await (await jarB('/api/me')).json();
    const bRegion = freeRegionId([aRegion]);
    check('Ada wilayah merdeka untuk Isiraya', !!bRegion, `region=${bRegion}`);
    {
      const d = db();
      d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(bRegion, bRegion, meB0.citizen.id);
      d.close();
    }
    r = await api(jarB, '/api/countries', { name: 'Isiraya', ideology: 'Konservatisme', system: 'presidensial' });
    check('ketua_isi mendirikan negara Isiraya', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarB, '/api/parties', { name: 'Partai Isi', tag: 'ISI', ideology: 'Konservatif', type: 'open' });
    check('ketua_isi mendirikan Partai Isi', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
    const isiPartyId = r.data.partyId;
    const jarC = makeJar(BASE);
    r = await api(jarC, '/api/auth/register', { email: 'luar@test.local', password: 'rahasia123', username: 'ketua_luar' });
    check('Daftar ketua_luar (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meC0 = await (await jarC('/api/me')).json();
    const cRegion = freeRegionId([aRegion, bRegion]);
    check('Ada wilayah merdeka untuk Luaraya', !!cRegion, `region=${cRegion}`);
    {
      const d = db();
      d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(cRegion, cRegion, meC0.citizen.id);
      d.close();
    }
    r = await api(jarC, '/api/countries', { name: 'Luaraya', ideology: 'Konservatisme', system: 'presidensial' });
    check('ketua_luar mendirikan negara Luaraya', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarC, '/api/parties', { name: 'Partai Luar', tag: 'LUAR', ideology: 'Konservatif', type: 'open' });
    check('ketua_luar mendirikan Partai Luar', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);

    // (3) Discovery via API sebelum terisi.
    let emptyRes = await api(jarB, '/api/elections/empty', undefined);
    check('GET /api/elections/empty: pemilu Kosongraya tampil untuk ketua Isiraya',
      emptyRes.status === 200 && (emptyRes.data.elections || []).some((x) => x.id === parlElId && x.country_id === kosongCountryId),
      `status=${emptyRes.status} n=${(emptyRes.data.elections || []).length}`);
    emptyRes = await api(jarWA, '/api/elections/empty', undefined);
    check('GET /api/elections/empty: pemilu negara sendiri TIDAK tampil untuk warga Kosongraya',
      emptyRes.status === 200 && !(emptyRes.data.elections || []).some((x) => x.id === parlElId),
      `n=${(emptyRes.data.elections || []).length}`);

    // (4) jsdom: ketua Isiraya buka #/elections → seksi kosong tampil.
    const domB = track(await bootDom(BASE + '/#/elections', jarB));
    const section = await waitFor(() => domB.window.document.querySelector('#empty-elections'));
    check('jsdom: seksi #empty-elections tampil untuk ketua Isiraya',
      !!section && (section.textContent || '').includes('PEMILU PARLEMEN KOSONG DI NEGARA LAIN'),
      (section?.textContent || '').slice(0, 80));
    const regBtn = domB.window.document.querySelector('#empty-elections [data-register-party]');
    check('jsdom: tombol DAFTARKAN PARTAIKU ada di seksi pemilu kosong',
      !!regBtn && (regBtn.textContent || '').includes('DAFTARKAN PARTAIKU'), regBtn?.textContent || '');
    check('jsdom: tombol menunjuk pemilu Kosongraya',
      !!regBtn && Number(regBtn.getAttribute('data-register-party')) === parlElId,
      `election=${regBtn?.getAttribute('data-register-party')}`);
    regBtn?.click();
    const sectionGone = await waitFor(() => !domB.window.document.querySelector('#empty-elections') ? true : null, 12000);
    check('jsdom: klik DAFTARKAN PARTAIKU → seksi pemilu kosong hilang (partai terdaftar)',
      sectionGone === true);
    // v7.0.52 (bug WNF): toast menyebut negara pemilu + pemilu asing
    // tempat partai terdaftar tampil read-only untuk ketua.
    const toastEl = domB.window.document.querySelector('#toast');
    check('jsdom: toast menyebut negara pemilu (Kosongraya)',
      !!toastEl && (toastEl.textContent || '').includes('Kosongraya'),
      toastEl?.textContent || '');
    const pageTextB = domB.window.document.body.textContent || '';
    check('jsdom: pemilu Kosongraya tampil read-only untuk ketua Isiraya (catatan partainya terdaftar)',
      pageTextB.includes('Partaimu terdaftar di pemilu parlemen negara ini') && pageTextB.includes('KOSONGRAYA'),
      pageTextB.slice(0, 160));
    const elA = await api(jarWA, '/api/elections', undefined);
    const parlView = (elA.data.elections || []).find((x) => x.id === parlElId);
    check('GET /api/elections warga Kosongraya: Partai Isi tampil di daftar vote',
      !!parlView && (parlView.parties || []).some((p) => p.id === isiPartyId),
      `parties=${JSON.stringify((parlView?.parties || []).map((p) => p.name))}`);

    // (5) Setelah terisi: ketua asing ketiga DITOLAK, ketua senegara tetap boleh.
    r = await api(jarC, `/api/elections/${parlElId}/register-party`, {});
    check('Ketua Luaraya daftar setelah terisi (1 kandidat): DITOLAK 400',
      r.status === 400 && (r.data.error || '').includes('bukan dari negaramu'), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, `/api/elections/${parlElId}/register-party`, {});
    check('Ketua Kosongraya (senegara) daftar setelah terisi: 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const meWA2 = await (await jarWA('/api/me')).json();
    check('Setelah terisi: mustVote warga Kosongraya terisi 1 pemilu parlemen',
      Array.isArray(meWA2.mustVote?.elections) && meWA2.mustVote.elections.length === 1 && meWA2.mustVote.elections[0].id === parlElId,
      JSON.stringify(meWA2.mustVote));
    r = await api(jarWA, `/api/elections/${parlElId}/vote`, { party_id: isiPartyId });
    check('Warga Kosongraya vote Partai Isi: 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    emptyRes = await api(jarB, '/api/elections/empty', undefined);
    check('GET /api/elections/empty setelah terisi: pemilu Kosongraya hilang',
      !(emptyRes.data.elections || []).some((x) => x.id === parlElId), `n=${(emptyRes.data.elections || []).length}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[empty-election-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[empty-election-dom] ERROR:', e); process.exit(1); });
