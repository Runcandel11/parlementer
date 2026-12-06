// Parlementer — tes DOM ringkasan analitik Panel Admin (v8.0.37, Lane 15;
// v6.0.5: + tren pendaftaran 7 hari — newByDay di API + grafik batang
// "Pendaftaran 7 hari terakhir" di panel;
// v8.0.37: + DAU/WAU — activeToday/active7d di API + 2 kartu KPI "Aktif
// Hari Ini" / "Aktif 7 Hari" di panel (re-implementasi bersih dari master:
// pekerjaan Lane 15 v6.0.6 yang sama hilang saat reset 15 lane ke master
// v8.0.37, 5 Des 2026).
// v8.0.51: + MAU — active30d di API + kartu KPI "Aktif 30 Hari" di panel
// (jendela 30 hari, termasuk hari ini; MAU >= WAU >= DAU selalu berlaku
// karena jendelanya bersarang).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/admin/overview (admin) mengembalikan total pemain,
//       baru hari ini, banned, premium aktif, total emas/Rupiah beredar,
//       dan pemain per wilayah yang jumlahnya sama dengan total pemain,
//       plus newByDay: 7 entri harian (termasuk hari ini) yang jumlahnya
//       sama dengan total pemain; plus activeToday/active7d/active30d:
//       pemain yang last_seen_at-nya (heartbeat /api/me) masuk hari ini /
//       7 hari / 30 hari terakhir — pemain yang baru mendaftar tapi belum
//       pernah membuka game TIDAK terhitung; pemain yang terakhir aktif
//       20 hari lalu terhitung di MAU saja (bukan DAU/WAU);
//   (2) PANEL ADMIN: halaman #/admin menampilkan panel #admin-overview
//       dengan 10 kartu KPI (Total Pemain, Baru Hari Ini, Aktif Hari Ini,
//       Aktif 7 Hari, Aktif 30 Hari, Premium Aktif, Banned, Total Emas
//       Beredar, Total Rupiah Beredar, Premium Laku Hari Ini — v6.0.7) +
//       grafik batang "Pemain per wilayah" (17 baris, batang teramai lebar
//       100%) + grafik "Pendaftaran 7 hari terakhir" (7 baris, jumlah =
//       total);
//   (3) NON-ADMIN: warga biasa membuka #/admin tidak melihat ringkasan.
// Jalankan: scripts/test-lane.sh node test/admin-overview-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-admin-overview-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.65';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
    beforeParse(window) { window.fetch = jarFetchFn; },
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

  console.log('[admin-overview-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'admin-overview-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'admin-overview-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarA = makeJar();
    const jarB = makeJar();
    const jarC = makeJar();
    const jarADM = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'ov_a@test.local', password: 'rahasia123', username: 'warga_ov_a' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'ov_b@test.local', password: 'rahasia123', username: 'warga_ov_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'ov_c@test.local', password: 'rahasia123', username: 'warga_ov_c' });
    check('Daftar pemain C (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/auth/register', { email: 'ov_admin@test.local', password: 'rahasia123', username: 'admin_ov', admin_code: 'admin-overview-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/me');
    check('Akun bootstrap menjadi admin', r.data.user.is_admin === true, `is_admin=${r.data.user.is_admin}`);
    // A + admin memanggil /api/me → heartbeat menyentuh last_seen_at
    // (keduanya terhitung aktif). B TIDAK memanggil /api/me — baru
    // mendaftar saja (last_seen_at 0) → TIDAK terhitung aktif, tapi
    // tetap terhitung di total + baru hari ini + newByDay. C memanggil
    // /api/me lalu last_seen_at-nya dimundurkan 20 hari lewat DB
    // langsung (pola yang sama dengan profile-admin-dom.js) → terhitung
    // di MAU saja, bukan DAU/WAU — membuktikan jendela 30 hari.
    r = await api(jarA, '/api/me');
    check('Pemain A membuka /api/me (heartbeat aktif)', r.status === 200 && r.data.ok !== false, `status=${r.status}`);
    r = await api(jarC, '/api/me');
    check('Pemain C membuka /api/me (heartbeat aktif)', r.status === 200 && r.data.ok !== false, `status=${r.status}`);
    const citizenC = r.data.citizen?.id;
    const dbBackdate = new DatabaseSync(DB_PATH);
    dbBackdate.exec('PRAGMA busy_timeout = 30000;');
    dbBackdate.prepare('UPDATE citizens SET last_seen_at = ? WHERE id = ?').run(Date.now() - 20 * 86400000, citizenC);
    dbBackdate.close();
    check('Pemain C dimundurkan last_seen_at 20 hari (DB langsung)', Number.isInteger(citizenC), `citizen=${citizenC}`);

    r = await api(jarADM, '/api/world');
    check('API /api/world: versi 8.0.65', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);
    // --- (1) API overview ---
    r = await api(jarADM, '/api/admin/overview');
    const ov = r.data;
    check('Overview: total 4 pemain, 4 baru hari ini, 0 banned', r.status === 200 && ov.totalPlayers === 4 && ov.newToday === 4 && ov.banned === 0, `total=${ov.totalPlayers} baru=${ov.newToday} banned=${ov.banned}`);
    check('Overview: aktif hari ini 2 (A + admin; B belum buka game, C dimundurkan)', ov.activeToday === 2, `aktifHariIni=${ov.activeToday}`);
    check('Overview: aktif 7 hari 2 (sama dengan aktif hari ini)', ov.active7d === 2, `aktif7hari=${ov.active7d}`);
    check('Overview: aktif 30 hari 3 (A + admin + C 20 hari lalu)', ov.active30d === 3, `aktif30hari=${ov.active30d}`);
    check('Overview: MAU >= WAU >= DAU (jendela bersarang)', Number.isInteger(ov.active30d) && ov.active30d >= ov.active7d && ov.active7d >= ov.activeToday, `mau=${ov.active30d} wau=${ov.active7d} dau=${ov.activeToday}`);
    check('Overview: premium aktif 0', ov.premiumActive === 0, `premium=${ov.premiumActive}`);
    check('Overview: total emas 200 (4 × 50 awal)', ov.totalGold === 200, `emas=${ov.totalGold}`);
    check('Overview: total Rupiah >= 0', ov.totalUsd >= 0, `usd=${ov.totalUsd}`);
    check('Overview: 17 wilayah, jumlah pemain per wilayah = 4', Array.isArray(ov.byRegion) && ov.byRegion.length === 17 && ov.byRegion.reduce((s, x) => s + x.players, 0) === 4, `wilayah=${ov.byRegion?.length}`);
    check('Overview: newByDay 7 hari, jumlah = 4, hari ini = 4', Array.isArray(ov.newByDay) && ov.newByDay.length === 7 && ov.newByDay.reduce((s, x) => s + x.count, 0) === 4 && ov.newByDay[6].count === 4 && ov.newByDay[6].day === ov.day && ov.newByDay.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.day) && Number.isInteger(x.count)), `hari=${ov.newByDay?.length} jumlah=${ov.newByDay?.reduce((s, x) => s + x.count, 0)}`);

    // --- (2) DOM panel admin ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    const doc = dom.window.document;
    const panel = doc.querySelector('#admin-overview');
    check('Panel admin: #admin-overview tampil', !!panel);
    const panelTxt = panel?.textContent || '';
    for (const label of ['Total Pemain', 'Baru Hari Ini', 'Aktif Hari Ini', 'Aktif 7 Hari', 'Aktif 30 Hari', 'Premium Aktif', 'Banned', 'Total Emas Beredar', 'Total Rupiah Beredar', 'Premium Laku Hari Ini']) {
      check(`Ringkasan: kartu KPI "${label}" tampil`, panelTxt.includes(label));
    }
    const kpis = panel ? [...panel.querySelectorAll('[data-kpi]')] : [];
    check('Ringkasan: 10 kartu KPI', kpis.length === 10, `kpi=${kpis.length}`);
    const totalKpi = panel?.querySelector('[data-kpi="total"]');
    check('Ringkasan: Total Pemain bernilai 4', totalKpi && totalKpi.textContent.trim() === '4', totalKpi?.textContent?.trim());
    const dauKpi = panel?.querySelector('[data-kpi="activeToday"]');
    check('Ringkasan: Aktif Hari Ini bernilai 2', dauKpi && dauKpi.textContent.trim() === '2', dauKpi?.textContent?.trim());
    const wauKpi = panel?.querySelector('[data-kpi="active7d"]');
    check('Ringkasan: Aktif 7 Hari bernilai 2', wauKpi && wauKpi.textContent.trim() === '2', wauKpi?.textContent?.trim());
    const mauKpi = panel?.querySelector('[data-kpi="active30d"]');
    check('Ringkasan: Aktif 30 Hari bernilai 3', mauKpi && mauKpi.textContent.trim() === '3', mauKpi?.textContent?.trim());
    const rows = panel ? [...panel.querySelectorAll('#admin-byregion .region-bar-row')] : [];
    check('Ringkasan: 17 baris wilayah tampil', rows.length === 17, `baris=${rows.length}`);
    const widths = rows.map((row) => row.querySelector('.bar > i')?.style?.width || '');
    check('Ringkasan: batang wilayah teramai lebar 100%', widths.includes('100%'), widths.join(','));
    const shownSum = rows.reduce((s, row) => s + (Number((row.querySelector('.region-bar-head b')?.textContent || '0').replace(/\D/g, '')) || 0), 0);
    check('Ringkasan: jumlah pemain di batang = 4', shownSum === 4, `jumlah=${shownSum}`);
    const dayRows = panel ? [...panel.querySelectorAll('#admin-newbyday .region-bar-row')] : [];
    check('Ringkasan: 7 baris pendaftaran tampil', dayRows.length === 7, `baris=${dayRows.length}`);
    const daySum = dayRows.reduce((s, row) => s + (Number((row.querySelector('.region-bar-head b')?.textContent || '0').replace(/\D/g, '')) || 0), 0);
    check('Ringkasan: jumlah pendaftaran 7 hari = 4', daySum === 4, `jumlah=${daySum}`);
    const lastDayRow = dayRows[6];
    check('Ringkasan: baris hari ini bernilai 4', lastDayRow && lastDayRow.querySelector('.region-bar-head b')?.textContent.trim() === '4', lastDayRow?.querySelector('.region-bar-head b')?.textContent?.trim());
    check('Ringkasan: batang hari teramai lebar 100%', dayRows.map((row) => row.querySelector('.bar > i')?.style?.width || '').includes('100%'), dayRows.map((row) => row.querySelector('.bar > i')?.style?.width || '').join(','));
    dom.window.close(); dom = null;

    // --- (3) NON-ADMIN tidak melihat ringkasan ---
    dom = await bootDom(BASE + '/#/admin', jarA);
    check('Non-admin: #admin-overview tidak tampil', !dom.window.document.querySelector('#admin-overview'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[admin-overview-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
