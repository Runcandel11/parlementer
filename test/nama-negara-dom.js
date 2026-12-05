// Parlementer — tes DOM Nama Negara selamat dari migrasi (bug #81, v7.0.48,
// jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 7.0.64; panduan total 259
//       (tidak ada panduan baru);
//   (2) Migrasi boot (migrateV570Columns) terhadap SQLite sungguhan
//       — skrip terpisah test/nama-negara-check.mjs:
//       nama negara TIDAK dihapus saat initDb menempuh jalur migrasi
//       lambat (skema 59 -> 60), 7/7 lolos;
//   (3) Alur penamaan langsung end-to-end (kasus Vincent): pendiri
//       mendirikan negara di Kepulauan Riau (Sosialisme, Diktator) lalu
//       menetapkan nama "KERAJAAN MALAKA" via POST /api/country/name —
//       GET /api/country + /api/elections + /api/profile + notifikasi
//       semuanya menampilkan nama yang sama (bukan "Belum Dinamai");
//   (4) DOM #/country: judul <h2> = KERAJAAN MALAKA + sub
//       "Diktator · Sosialisme · Ibu kota Kepulauan Riau";
//   (5) DOM #/elections: panel NEGARAMU menampilkan KERAJAAN MALAKA;
//   (6) Penjaga keunikan + sekali saja: nama yang sama ditolak 400
//       untuk negara kedua; menamai ulang negara yang sudah bernama
//       ditolak 400.
// Jalankan: node test/nama-negara-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3542);
const DB_PATH = testDbPath('/tmp/parlementer-nama-negara-dom.db');
const MIGRATE_DB = testDbPath('/tmp/parlementer-nama-negara-migrate.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.54';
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

function runMigrationCheck() {
  return new Promise((resolve) => {
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(MIGRATE_DB + suffix); } catch {} }
    const child = spawn('node', ['test/nama-negara-check.mjs'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_PATH: MIGRATE_DB },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // ---------- (2) Migrasi boot di SQLite sungguhan ----------
  const mig = await runMigrationCheck();
  check('Migrasi (SQLite sungguhan): test/nama-negara-check.mjs 7/7 lolos',
    mig.code === 0 && mig.out.includes('7 lolos, 0 gagal'),
    mig.code === 0 ? 'exit 0' : `exit ${mig.code}: ${mig.out.slice(-400)}`);

  console.log('[nama-negara-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'nama-negara-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };
  let db = null;
  try {
    // Tunggu server siap.
    let ready = false;
    for (let i = 0; i < 50 && !ready; i++) {
      try { const r = await fetch(BASE + '/api/world'); if (r.ok) ready = true; } catch {}
      if (!ready) await sleep(200);
    }
    check('Server menyala: /api/world merespons', ready);

    // ---------- (1) Versi + panduan ----------
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.54', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const guideText = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideCount = (guideText.match(/\{ id: '[^']+', cat: '/g) || []).length;
    check('Panduan total 259 (bertambah 1: ekonomi-28 bank pemain v2)', guideCount === 259, `count=${guideCount}`);

    // ---------- (3) Alur penamaan langsung (kasus Vincent) ----------
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    const rA = await api(jarA, '/api/auth/register', { email: 'namaA@test.local', password: 'rahasia123', username: 'pendiri_malaka' });
    const rB = await api(jarB, '/api/auth/register', { email: 'namaB@test.local', password: 'rahasia123', username: 'pendiri_nusantara' });
    check('Registrasi pendiri A + B berhasil', rA.status === 200 && rB.status === 200, `A=${rA.status} B=${rB.status}`);
    db = new DatabaseSync(DB_PATH);
    const idA = db.prepare('SELECT id FROM citizens WHERE user_id = (SELECT id FROM users WHERE username = ?)').get('pendiri_malaka')?.id;
    const idB = db.prepare('SELECT id FROM citizens WHERE user_id = (SELECT id FROM users WHERE username = ?)').get('pendiri_nusantara')?.id;
    check('Warga A + B ada di DB', !!idA && !!idB, `idA=${idA} idB=${idB}`);
    // A di Kepulauan Riau (wilayah 1, ibu kota kasus Vincent), B di Jakarta (wilayah 2).
    db.prepare('UPDATE citizens SET level = 10, gold = 1000, home_region_id = 1, region_id = 1 WHERE id = ?').run(idA);
    db.prepare('UPDATE citizens SET level = 10, gold = 1000, home_region_id = 2, region_id = 2 WHERE id = ?').run(idB);
    const reg1 = db.prepare('SELECT name FROM regions WHERE id = 1').get();
    check('Wilayah 1 = Kepulauan Riau (ibu kota kasus Vincent)', reg1?.name === 'Kepulauan Riau', `name=${reg1?.name}`);

    const found = await api(jarA, '/api/countries', { ideology: 'Sosialisme', system: 'diktator' });
    check('A mendirikan negara (Sosialisme, Diktator)', found.status === 200 && !!found.data.countryId, `status=${found.status} ${JSON.stringify(found.data)}`);
    const named = await api(jarA, '/api/country/name', { name: 'KERAJAAN MALAKA' });
    check('A menetapkan nama langsung: KERAJAAN MALAKA', named.status === 200 && named.data.name === 'KERAJAAN MALAKA', `status=${named.status} ${JSON.stringify(named.data)}`);
    const country = await (await jarA('/api/country')).json();
    check('GET /api/country: countryFull.name = KERAJAAN MALAKA (nameUnset false)',
      country.countryFull?.name === 'KERAJAAN MALAKA' && country.countryFull?.nameUnset === false,
      `name=${country.countryFull?.name} nameUnset=${country.countryFull?.nameUnset}`);
    check('GET /api/country: sistem Diktator + ideologi Sosialisme + ibu kota Kepulauan Riau',
      country.countryFull?.system === 'diktator' && country.countryFull?.ideology === 'Sosialisme' && country.countryFull?.capital === 'Kepulauan Riau',
      `system=${country.countryFull?.system} ideology=${country.countryFull?.ideology} capital=${country.countryFull?.capital}`);
    const notifs = await (await jarA('/api/notifications')).json();
    const namingNotif = (notifs.notifications || []).find((x) => x.title === 'Negara resmi bernama');
    check('Notifikasi penamaan terkirim: "Negaramu kini bernama KERAJAAN MALAKA."',
      !!namingNotif && namingNotif.content === 'Negaramu kini bernama KERAJAAN MALAKA.',
      namingNotif ? JSON.stringify(namingNotif) : '(tidak ada)');
    const elections = await (await jarA('/api/elections')).json();
    check('GET /api/elections: country.name = KERAJAAN MALAKA (sumber panel NEGARAMU)',
      elections.country?.name === 'KERAJAAN MALAKA', `name=${elections.country?.name}`);
    const profile = await (await jarA('/api/profile/pendiri_malaka')).json();
    check('GET /api/profile: country_name = KERAJAAN MALAKA',
      profile.profile?.country_name === 'KERAJAAN MALAKA', `country_name=${profile.profile?.country_name}`);

    // ---------- (4) DOM #/country ----------
    const domCountry = track(await bootDom(BASE + '/#/country', jarA));
    const h2 = await waitFor(() => {
      // Judul halaman = <h2> di hero (atau <h2> polos bila tanpa
      // background) — tunggu sampai h2 yang bernama KERAJAAN MALAKA
      // muncul; h2 pertama bisa jadi heading lain ("DUNIA, SAAT INI")
      // sebelum route selesai render.
      const els = [...domCountry.window.document.querySelectorAll('h2')];
      const hit = els.find((e) => e.textContent.trim() === 'KERAJAAN MALAKA');
      return hit ? hit.textContent.trim() : null;
    });
    check('DOM #/country: judul <h2> = KERAJAAN MALAKA (bukan BELUM DINAMAI)', h2 === 'KERAJAAN MALAKA', `h2=${h2}`);
    const allH2 = [...domCountry.window.document.querySelectorAll('h2')].map((e) => e.textContent.trim()).join(' | ');
    check('DOM #/country: tidak ada judul BELUM DINAMAI di halaman', !allH2.includes('BELUM DINAMAI'), `h2s=${allH2}`);
    const sub = await waitFor(() => {
      const el = domCountry.window.document.querySelector('.page-sub');
      return el && el.textContent.includes('Ibu kota') ? el.textContent.trim() : null;
    });
    check('DOM #/country: sub = Diktator · Sosialisme · Ibu kota Kepulauan Riau',
      sub === 'Diktator · Sosialisme · Ibu kota Kepulauan Riau', `sub=${sub}`);

    // ---------- (5) DOM #/elections ----------
    const domElections = track(await bootDom(BASE + '/#/elections', jarA));
    const panelTxt = await waitFor(() => {
      const t = domElections.window.document.body.textContent || '';
      return t.includes('NEGARAMU') ? t : null;
    });
    check('DOM #/elections: panel NEGARAMU menampilkan KERAJAAN MALAKA',
      !!panelTxt && panelTxt.includes('NEGARAMU — KERAJAAN MALAKA'),
      panelTxt ? `cuplikan: ${panelTxt.slice(panelTxt.indexOf('NEGARAMU'), panelTxt.indexOf('NEGARAMU') + 60)}` : 'panel tidak muncul');

    // ---------- (6) Keunikan + sekali saja ----------
    const foundB = await api(jarB, '/api/countries', { ideology: 'Sosialisme', system: 'presidensial' });
    check('B mendirikan negara kedua (Jakarta)', foundB.status === 200 && !!foundB.data.countryId, `status=${foundB.status}`);
    const dup = await api(jarB, '/api/country/name', { name: 'KERAJAAN MALAKA' });
    check('Nama sama untuk negara kedua ditolak 400', dup.status === 400, `status=${dup.status} ${JSON.stringify(dup.data)}`);
    const namedB = await api(jarB, '/api/country/name', { name: 'REPUBLIK NUSANTARA' });
    check('B menetapkan nama sendiri: REPUBLIK NUSANTARA', namedB.status === 200 && namedB.data.name === 'REPUBLIK NUSANTARA', `status=${namedB.status}`);
    const renameA = await api(jarA, '/api/country/name', { name: 'NAMA LAIN' });
    check('Menamai ulang negara yang sudah bernama ditolak 400', renameA.status === 400, `status=${renameA.status} ${JSON.stringify(renameA.data)}`);
    const countryB = await (await jarB('/api/country')).json();
    check('GET /api/country (B): nama tetap REPUBLIK NUSANTARA', countryB.countryFull?.name === 'REPUBLIK NUSANTARA', `name=${countryB.countryFull?.name}`);

    try { db.close(); } catch {}
    db = null;
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { if (db) db.close(); } catch {}
    stop();
  }

  console.log(`\n[nama-negara-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[nama-negara-dom] ERROR:', e); process.exit(1); });
