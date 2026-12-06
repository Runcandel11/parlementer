// Parlementer — tes DOM Pemilu Wajib (v7.0.31, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) Statis: entri panduan politik-18 ada (total 262); kunci i18n
//       mustVote.* ada di kamus id + en; guard di app.js ada (route guard
//       + redirect refreshMe + spanduk #must-vote-banner + refreshMe
//       setelah vote);
//   (3) API: warga negara dengan pemilu parlemen OPEN + partai terdaftar
//       yang belum memilih — /api/me mustVote terisi; POST /api/claim dan
//       POST /api/train ditolak 403 berisi 'wajib memilih'; POST
//       /api/profile/bio TETAP 200 (profil dibolehkan); GET /api/elections
//       TETAP 200 (baca dibolehkan); POST /api/auth/logout TETAP 200, lalu
//       login lagi bisa;
//   (4) jsdom: buka #/dashboard saat wajib-memilih langsung redirect ke
//       #/elections + spanduk #must-vote-banner tampil; klik PILIH PARTAI
//       → spanduk hilang + '✓ Kamu sudah memilih'; lalu #/dashboard bisa
//       dibuka (tidak redirect lagi) dan POST /api/claim 200 (blokir lepas);
//   (5) Warga tanpa negara: mustVote null, klaim 200;
//   (6) Admin di negara yang sama (pemilu OPEN, belum memilih):
//       mustVote null, klaim 200 (dikecualikan);
//   (7) Negara sistem Parlementer + pemilu presiden OPEN + kandidat:
//       warga biasa (BUKAN anggota parlemen) KENA wajib-memilih
//       (mustVote berisi pemilu presiden, klaim 403) dan BISA memilih
//       presiden (200) — perintah pemilik 30 Nov 2026 11:07 WIB;
//       setelah memilih, mustVote null + klaim 200.
//   (8) Pemilu parlemen OPEN tanpa partai terdaftar: tidak mengunci
//       (mustVote null, klaim 200).
// Jalankan: node test/pemilu-wajib-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3522);
const DB_PATH = testDbPath('/tmp/parlementer-pemilu-wajib-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.67';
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
// Wilayah merdeka (belum bernegara) untuk mendirikan negara baru.
function freeRegionId(excludeIds = []) {
  const d = db();
  const row = d.prepare(`SELECT id FROM regions WHERE country_id IS NULL ${excludeIds.length ? 'AND id NOT IN (' + excludeIds.map(() => '?').join(',') + ')' : ''} ORDER BY id ASC LIMIT 1`).get(...excludeIds);
  d.close();
  return row?.id || null;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[pemilu-wajib-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pemilu-wajib-test-secret', ADMIN_BOOTSTRAP_CODE: 'pemilu-wajib-bootstrap' },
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
    if (!up) { console.log('[pemilu-wajib-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.67', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Statis: panduan + i18n + guard klien.
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check("Panduan politik-18 'Pemilu wajib' ada (total 262 entri)",
      guideText.includes("id: 'politik-18'") && guideCount === 262, `count=${guideCount}`);
    const i18nText = await (await fetch(BASE + '/js/i18n.js')).text();
    const idBlock = i18nText.slice(i18nText.indexOf('id: {'), i18nText.indexOf('en: {'));
    const enBlock = i18nText.slice(i18nText.indexOf('en: {'));
    const mvKeys = ['mustVote.toast', 'mustVote.bannerTitle', 'mustVote.bannerBody', 'mustVote.bannerCta'];
    const missingKeys = mvKeys.filter((k) => !idBlock.includes(`'${k}':`) || !enBlock.includes(`'${k}':`));
    check(`i18n: ${mvKeys.length} kunci mustVote.* ada di kamus id + en`, missingKeys.length === 0, missingKeys.join(','));
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check('app.js: route guard pemilu wajib ada (ME.mustVote → #/elections)',
      appText.includes('ME?.mustVote') && appText.includes("location.hash = '#/elections'") && appText.includes("t('mustVote.toast')"),
      'guard ada');
    check('app.js: spanduk #must-vote-banner + refreshMe setelah vote ada',
      appText.includes('must-vote-banner') && appText.includes("t('mustVote.bannerTitle')")
      && appText.includes('await refreshMe(); route();'),
      'spanduk + refresh ada');

    // (3) Setup W: warga negara 'Wajibraya' (presidensial) + pemilu
    // parlemen OPEN + partai terdaftar.
    const jarW = makeJar(BASE);
    const rw = await api(jarW, '/api/auth/register', { email: 'wajib@test.local', password: 'rahasia123', username: 'warga_wajib' });
    check('Daftar warga_wajib (API)', rw.status === 200 && rw.data.ok, `status=${rw.status}`);
    const meW0 = await (await jarW('/api/me')).json();
    const wCitizenId = meW0.citizen?.id;
    check('warga_wajib punya citizen id', !!wCitizenId, `citizen=${wCitizenId}`);
    const wRegion = freeRegionId();
    check('Ada wilayah merdeka untuk mendirikan negara', !!wRegion, `region=${wRegion}`);
    {
      const d = db();
      d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(wRegion, wRegion, wCitizenId);
      d.close();
    }
    let r = await api(jarW, '/api/countries', { name: 'Wajibraya', ideology: 'Konservatisme', system: 'presidensial' });
    check('warga_wajib mendirikan negara Wajibraya (presidensial)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const wajibCountryId = r.data.countryId;
    let parlElId = null;
    {
      const d = db();
      const el = d.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(wajibCountryId);
      check('Pemilu parlemen terjadwal otomatis untuk negara baru', !!el, `election=${el?.id}`);
      parlElId = el?.id;
      d.close();
    }
    r = await api(jarW, '/api/parties', { name: 'Partai Wajib', tag: 'WAJIB', ideology: 'Konservatif', type: 'open' });
    check('warga_wajib mendirikan Partai Wajib', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
    const wajibPartyId = r.data.partyId;
    {
      const d = db();
      d.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, parlElId);
      d.close();
    }
    r = await api(jarW, `/api/elections/${parlElId}/register-party`, {});
    check('Partai Wajib terdaftar di pemilu parlemen', r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const meW1 = await (await jarW('/api/me')).json();
    check('/api/me: mustVote terisi 1 pemilu parlemen',
      Array.isArray(meW1.mustVote?.elections) && meW1.mustVote.elections.length === 1 && meW1.mustVote.elections[0].type === 'parliament' && meW1.mustVote.elections[0].id === parlElId,
      JSON.stringify(meW1.mustVote));

    // (3b) Penegakan server: aksi gameplay ditolak, yang dibolehkan lolos.
    r = await api(jarW, '/api/claim', {});
    check('POST /api/claim saat wajib-memilih ditolak 403 berisi wajib memilih',
      r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarW, '/api/train', { attr: 'strength' });
    check('POST /api/train saat wajib-memilih ditolak 403 berisi wajib memilih',
      r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarW, '/api/profile/bio', { bio: 'Warga Wajibraya.' });
    check('POST /api/profile/bio saat wajib-memilih TETAP 200 (profil dibolehkan)',
      r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarW, '/api/elections', undefined);
    check('GET /api/elections saat wajib-memilih TETAP 200 (baca dibolehkan)',
      r.status === 200 && Array.isArray(r.data.elections), `status=${r.status}`);
    r = await api(jarW, '/api/auth/logout', {});
    check('POST /api/auth/logout saat wajib-memilih TETAP 200 (logout dibolehkan)',
      r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarW, '/api/auth/login', { email: 'wajib@test.local', password: 'rahasia123' });
    check('Login lagi setelah logout (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    // (4) jsdom: buka #/dashboard → redirect ke #/elections + spanduk.
    const domW = track(await bootDom(BASE + '/#/dashboard', jarW));
    const hashEl = await waitFor(() => domW.window.location.hash === '#/elections' ? '#/elections' : null);
    check('jsdom: buka #/dashboard saat wajib-memilih → hash jadi #/elections', hashEl === '#/elections', `hash=${domW.window.location.hash}`);
    const banner = await waitFor(() => domW.window.document.querySelector('#must-vote-banner'));
    check('jsdom: spanduk #must-vote-banner tampil di #/elections',
      !!banner && (banner.textContent || '').includes('PEMILU WAJIB'), (banner?.textContent || '').slice(0, 60));
    const docW = domW.window.document;
    const voteBtn = docW.querySelector('[data-pvote]');
    check('jsdom: tombol PILIH PARTAI ada di pemilu parlemen', !!voteBtn, voteBtn?.textContent || '');
    voteBtn?.click();
    const votedTxt = await waitFor(() => {
      const t = domW.window.document.querySelector('#page')?.textContent || '';
      return t.includes('Kamu sudah memilih di pemilu ini') ? t : null;
    }, 12000);
    check('jsdom: klik PILIH PARTAI → suara tercatat (teks sudah memilih tampil)',
      !!votedTxt, (votedTxt || '').slice(0, 80));
    const bannerGone = await waitFor(() => !domW.window.document.querySelector('#must-vote-banner') ? true : null, 5000);
    check('jsdom: spanduk wajib-memilih hilang setelah memilih', bannerGone === true);
    domW.window.location.hash = '#/dashboard';
    const dashOk = await waitFor(() => domW.window.document.querySelector('#dash-starter') ? true : null, 10000);
    check('jsdom: setelah memilih, #/dashboard bisa dibuka (tidak redirect lagi)',
      dashOk === true && domW.window.location.hash === '#/dashboard', `hash=${domW.window.location.hash}`);
    r = await api(jarW, '/api/claim', {});
    check('POST /api/claim setelah memilih 200 (blokir lepas)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const meW2 = await (await jarW('/api/me')).json();
    check('/api/me setelah memilih: mustVote null', meW2.mustVote === null, JSON.stringify(meW2.mustVote));

    // (5) Warga tanpa negara: tidak kena.
    const jarX = makeJar(BASE);
    r = await api(jarX, '/api/auth/register', { email: 'tanpanegara@test.local', password: 'rahasia123', username: 'warga_tanpanegara' });
    check('Daftar warga_tanpanegara (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    // Registrasi memberi wilayah awal ACAK (ORDER BY RANDOM) — sematkan ke
    // wilayah merdeka supaya "tanpa negara" deterministik, bukan untung-
    // untungan 16/17 (flake CI run #46403976435: wilayah acak = Wajibraya
    // → mustVote terisi + claim 403).
    {
      const meX0 = await (await jarX('/api/me')).json();
      const xRegion = freeRegionId();
      const d = db();
      d.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(xRegion, xRegion, meX0.citizen.id);
      d.close();
    }
    const meX = await (await jarX('/api/me')).json();
    check('/api/me warga tanpa negara: mustVote null', meX.mustVote === null, JSON.stringify(meX.mustVote));
    r = await api(jarX, '/api/claim', {});
    check('POST /api/claim warga tanpa negara 200', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // (6) Admin di negara yang sama (pemilu OPEN, belum memilih): dikecualikan.
    const jarA = makeJar(BASE);
    r = await api(jarA, '/api/auth/register', { email: 'adminwajib@test.local', password: 'rahasia123', username: 'admin_wajib', admin_code: 'pemilu-wajib-bootstrap' });
    check('Daftar admin_wajib dengan kode bootstrap', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meAdm0 = await (await jarA('/api/me')).json();
    check('Akun dengan kode bootstrap benar menjadi admin', meAdm0.user?.is_admin === true, `admin=${meAdm0.user?.is_admin}`);
    const meA0 = meAdm0;
    {
      const d = db();
      d.prepare('UPDATE citizens SET region_id = ?, home_region_id = ? WHERE id = ?').run(wRegion, wRegion, meA0.citizen.id);
      d.close();
    }
    const meA1 = await (await jarA('/api/me')).json();
    check('/api/me admin di negara Wajibraya: mustVote null (dikecualikan)',
      meA1.mustVote === null && meA1.country?.id === wajibCountryId, `mustVote=${JSON.stringify(meA1.mustVote)} countryId=${meA1.country?.id}`);
    r = await api(jarA, '/api/claim', {});
    check('POST /api/claim admin 200 (dikecualikan)', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // (7) Negara sistem Parlementer + pemilu presiden OPEN + kandidat:
    // warga biasa (bukan MP) KENA wajib-memilih + BISA memilih presiden
    // (perintah pemilik 30 Nov 2026 11:07 WIB).
    const jarY = makeJar(BASE);
    r = await api(jarY, '/api/auth/register', { email: 'parlementer@test.local', password: 'rahasia123', username: 'warga_parlementer' });
    check('Daftar warga_parlementer (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meY0 = await (await jarY('/api/me')).json();
    const yRegion = freeRegionId([wRegion]);
    check('Ada wilayah merdeka kedua untuk negara Parlementer', !!yRegion, `region=${yRegion}`);
    {
      const d = db();
      d.prepare('UPDATE citizens SET level = 10, gold = 300, region_id = ?, home_region_id = ? WHERE id = ?').run(yRegion, yRegion, meY0.citizen.id);
      d.close();
    }
    r = await api(jarY, '/api/countries', { name: 'Parlementia', ideology: 'Konservatisme', system: 'parlementer' });
    check('warga_parlementer mendirikan negara Parlementia (parlementer)', r.status === 200 && !!r.data.countryId, `status=${r.status} ${r.data.error || ''}`);
    const parlCountryId = r.data.countryId;
    let presElId = null;
    {
      const d = db();
      const el = d.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'president' AND status = 'scheduled'").get(parlCountryId);
      check('Pemilu presiden terjadwal otomatis untuk negara Parlementer', !!el, `election=${el?.id}`);
      presElId = el?.id;
      d.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, presElId);
      d.close();
    }
    r = await api(jarY, '/api/parties', { name: 'Partai Parlementia', tag: 'PARL', ideology: 'Konservatif', type: 'open' });
    check('warga_parlementer mendirikan partai', r.status === 200 && !!r.data.partyId, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarY, `/api/elections/${presElId}/nominate`, { citizen_id: meY0.citizen.id });
    check('Kepala partai menominasikan diri jadi capres (pemilu presiden punya kandidat)',
      r.status === 200, `status=${r.status} ${r.data.error || ''}`);
    const meY1 = await (await jarY('/api/me')).json();
    check('/api/me warga biasa di negara Parlementer (presiden OPEN): mustVote berisi pemilu presiden',
      meY1.mustVote && (meY1.mustVote.elections || []).some((e) => e.id === presElId && e.type === 'president'), JSON.stringify(meY1.mustVote));
    r = await api(jarY, '/api/claim', {});
    check('POST /api/claim warga biasa negara Parlementer ditolak 403 wajib-memilih',
      r.status === 403 && (r.data.error || '').includes('wajib memilih'), `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarY, `/api/elections/${presElId}/vote`, { candidate_id: meY0.citizen.id });
    check('Warga biasa BISA memilih presiden di sistem Parlementer (200)',
      r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const meY1b = await (await jarY('/api/me')).json();
    check('/api/me setelah memilih presiden: mustVote null', meY1b.mustVote === null, JSON.stringify(meY1b.mustVote));
    r = await api(jarY, '/api/claim', {});
    check('POST /api/claim warga biasa negara Parlementer 200 setelah memilih', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // (8) Pemilu parlemen OPEN tanpa partai terdaftar: tidak mengunci.
    {
      const d = db();
      const el = d.prepare("SELECT id FROM elections WHERE country_id = ? AND type = 'parliament' AND status = 'scheduled'").get(parlCountryId);
      check('Pemilu parlemen terjadwal ada di negara Parlementer', !!el, `election=${el?.id}`);
      d.prepare("UPDATE elections SET status = 'open', opens_at = ?, closes_at = ? WHERE id = ?").run(Date.now() - 3600000, Date.now() + 3600000, el.id);
      d.close();
    }
    const meY2 = await (await jarY('/api/me')).json();
    check('/api/me: pemilu parlemen OPEN tanpa partai terdaftar → mustVote null',
      meY2.mustVote === null, JSON.stringify(meY2.mustVote));
    r = await api(jarY, '/api/claim', {});
    check('POST /api/claim saat pemilu tanpa pilihan 200 (sudah klaim? 400 sudah-diambil tetap bukan 403)',
      r.status === 200 || r.status === 400, `status=${r.status} ${r.data.error || ''}`);
    check('POST /api/claim saat pemilu tanpa pilihan TIDAK 403 wajib-memilih',
      r.status !== 403, `status=${r.status} ${r.data.error || ''}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[pemilu-wajib-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[pemilu-wajib-dom] ERROR:', e); process.exit(1); });
