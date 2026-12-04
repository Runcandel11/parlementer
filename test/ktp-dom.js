// Parlementer — tes DOM KTP (v7.0.22, jsdom + server sungguhan).
// Membuktikan fitur KTP — Kartu Tanda Penduduk digital:
//   (1) /api/world melaporkan versi 7.0.67;
//   (2) Tanpa kewarganegaraan: GET /api/ktp → hasKtp false; kartu KTP di
//       #/profile menampilkan "Belum punya KTP";
//   (3) Dirikan negara → GET /api/ktp terbit (hasKtp true): nomor KTP =
//       PL-ID pemain, nama + negara + wilayah + level benar, tanggal
//       terbit terisi; baca kedua idempotent (tanggal sama);
//   (4) Kartu KTP tampil di #/profile (#ktp-card, #ktp-number) setelah
//       bernegara; profil publik /api/profile/:username memuat ktp yang sama;
//   (5) Statis: entri panduan negara-21 ada (total 251); kunci i18n ktp.*
//       ada di kamus id + en; ROUTES.profile merender #ktp-card.
// Jalankan: node test/ktp-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3523);
const DB_PATH = testDbPath('/tmp/parlementer-ktp-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.93';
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

async function bootDom(url, jarFetchFn) {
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ktp-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ktp-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[ktp-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.93', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Tanpa kewarganegaraan = tanpa KTP.
    const jar = makeJar(BASE);
    const rr = await api(jar, '/api/auth/register', { email: 'domKtp@test.local', password: 'rahasia123', username: 'warga_ktp' });
    check('Daftar warga_ktp (API)', rr.status === 200 && rr.data.ok, `status=${rr.status}`);
    let r = await api(jar, '/api/ktp');
    check('Tanpa negara: GET /api/ktp → hasKtp false', r.status === 200 && r.data.hasKtp === false && r.data.ktp === null, JSON.stringify(r.data));
    const me0 = (await api(jar, '/api/me')).data;
    const expectedNumber = 'PL-' + String(me0.citizen.user_id).padStart(6, '0');
    const dom0 = await bootDom(BASE + '/#/profile', jar);
    doms.push(dom0);
    const emptyCard = await waitFor(() => {
      const el = dom0.window.document.querySelector('#ktp-card');
      return el && el.querySelector('#ktp-empty') ? el : null;
    });
    check('Profil tanpa negara: kartu KTP tampil dengan "Belum punya KTP"', !!emptyCard && (emptyCard.textContent || '').includes('Belum punya KTP'), (emptyCard?.textContent || '').slice(0, 120));

    // (3) Dirikan negara → KTP terbit otomatis.
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(DB_PATH);
    db.prepare('UPDATE citizens SET level = 10, gold = 100000 WHERE id = ?').run(me0.citizen.id);
    db.close();
    r = await api(jar, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('Dirikan negara berhasil', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jar, '/api/ktp');
    const ktp1 = r.data.ktp;
    check('Setelah bernegara: KTP terbit (hasKtp true)', r.status === 200 && r.data.hasKtp === true && !!ktp1, JSON.stringify(r.data));
    check('Nomor KTP = PL-ID pemain', ktp1?.number === expectedNumber, `number=${ktp1?.number} expected=${expectedNumber}`);
    const me1 = (await api(jar, '/api/me')).data;
    check('KTP: nama + negara + wilayah + level benar',
      ktp1?.name === 'warga_ktp' && ktp1?.country === 'Belum Dinamai' && ktp1?.region === me1.homeRegion?.name && ktp1?.level === 10,
      JSON.stringify(ktp1));
    check('KTP punya tanggal terbit', Number.isFinite(ktp1?.issuedAt) && ktp1.issuedAt > 0, `issuedAt=${ktp1?.issuedAt}`);
    r = await api(jar, '/api/ktp');
    check('Baca kedua: tanggal terbit tidak berubah (idempotent)', r.data.ktp?.issuedAt === ktp1.issuedAt, `issuedAt=${r.data.ktp?.issuedAt} vs ${ktp1.issuedAt}`);

    // (4) Kartu KTP tampil di #/profile; profil publik memuat ktp.
    const dom1 = await bootDom(BASE + '/#/profile', jar);
    doms.push(dom1);
    const card = await waitFor(() => {
      const el = dom1.window.document.querySelector('#ktp-number');
      return el && el.textContent.trim() === expectedNumber ? el : null;
    });
    check('Profil bernegara: #ktp-number tampil = PL-ID pemain', !!card, `number=${dom1.window.document.querySelector('#ktp-number')?.textContent}`);
    const cardTxt = dom1.window.document.querySelector('#ktp-card')?.textContent || '';
    check('Kartu KTP: negara + wilayah + level tampil', cardTxt.includes('Belum Dinamai') && cardTxt.includes(me1.homeRegion?.name || '') && cardTxt.includes('Diterbitkan'), cardTxt.slice(0, 200));
    r = await api(jar, '/api/profile/warga_ktp');
    check('Profil publik /api/profile/:username memuat ktp yang sama', r.data.profile?.ktp?.number === expectedNumber && r.data.profile?.ktp?.issuedAt === ktp1.issuedAt, JSON.stringify(r.data.profile?.ktp));

    // (5) Statis: panduan + i18n + render profil.
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("Panduan negara-21 'KTP' ada (total 251)", guideJs.includes("id: 'negara-21'") && guideIds.length === 251, `total=${guideIds.length}`);
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    const idBlock = i18nJs.slice(i18nJs.indexOf('id: {'), i18nJs.indexOf('en: {'));
    const enBlock = i18nJs.slice(i18nJs.indexOf('en: {'));
    check('i18n: kunci ktp.* ada di kamus id + en',
      ['ktp.title', 'ktp.number', 'ktp.name', 'ktp.country', 'ktp.region', 'ktp.level', 'ktp.issued', 'ktp.empty', 'ktp.note']
        .every((k) => idBlock.includes(`'${k}':`) && enBlock.includes(`'${k}':`)));
    const appJs = await (await fetch(BASE + '/js/app.js')).text();
    const profileRoute = appJs.slice(appJs.indexOf('ROUTES.profile'), appJs.indexOf('ROUTES.profile') + 12000);
    check("Statis: ROUTES.profile merender #ktp-card dari pr.ktp", profileRoute.includes('ktp-card') && profileRoute.includes('pr.ktp'), profileRoute.slice(0, 120));

    // (6) #87: tanggal habis Premium tampil di profil sendiri, tidak di profil orang lain.
    const until30 = Date.now() + 30 * 86400000;
    const expectedDate = new Date(until30).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(until30, me0.citizen.user_id);
      db.close();
    }
    const dom2 = await bootDom(BASE + '/#/profile', jar);
    doms.push(dom2);
    const premRow = await waitFor(() => dom2.window.document.querySelector('#profile-premium-row'));
    check('Profil sendiri Premium: baris Premium tampil dengan "Aktif sampai" + tanggal', !!premRow && (premRow.textContent || '').includes('Aktif sampai ' + expectedDate), (premRow?.textContent || '').trim());
    // Tanpa Premium → baris tetap ada, "Tidak aktif", tanpa tanggal.
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE users SET premium_until = 0 WHERE id = ?').run(me0.citizen.user_id);
      db.close();
    }
    const dom3 = await bootDom(BASE + '/#/profile', jar);
    doms.push(dom3);
    const premRow2 = await waitFor(() => dom3.window.document.querySelector('#profile-premium-row'));
    check('Profil sendiri non-Premium: baris Premium "Tidak aktif", tanpa tanggal', !!premRow2 && (premRow2.textContent || '').includes('Tidak aktif') && !(premRow2.textContent || '').includes('Aktif sampai'), (premRow2?.textContent || '').trim());
    // Privasi: profil pemain LAIN yang Premium tidak menampilkan tanggal habisnya.
    const jar2 = makeJar(BASE);
    const rr2 = await api(jar2, '/api/auth/register', { email: 'domKtp2@test.local', password: 'rahasia123', username: 'warga_ktp2' });
    check('Daftar warga_ktp2 (API)', rr2.status === 200 && rr2.data.ok, `status=${rr2.status}`);
    const me2 = (await api(jar2, '/api/me')).data;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(until30, me2.citizen.user_id);
      db.close();
    }
    const dom4 = await bootDom(BASE + '/#/profile/warga_ktp2', jar);
    doms.push(dom4);
    await waitFor(() => dom4.window.document.querySelector('#ktp-card'));
    const otherTxt = dom4.window.document.querySelector('#page')?.textContent || '';
    check('Profil pemain lain: tanggal habis Premium TIDAK tampil (privasi)', !otherTxt.includes('Aktif sampai') && !dom4.window.document.querySelector('#profile-premium-row'), otherTxt.slice(0, 200));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }

  console.log(`\n[ktp-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[ktp-dom] ERROR:', e); process.exitCode = 1; });
