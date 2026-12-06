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
// v8.0.69: + Retensi pemain baru H+1/H+7/H+30 — retention {d1,d7,d30}
// {total, kept} di API + 3 kartu KPI "Retensi H+1/H+7/H+30" di panel
// (kohort daftar tepat 1/7/30 hari lalu; kept = masih terlihat sejak hari
// daftarnya; banned tidak dihitung, sama seperti DAU/WAU/MAU).
// v8.0.79: + Distribusi level pemain — levelDist [{label, count} × 4
// rentang: Lv 1–4 / 5–9 / 10–19 / 20+] di API + grafik batang
// "Distribusi level pemain" di panel (banned tidak dihitung, sama seperti
// DAU/WAU/MAU/retensi).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: GET /api/admin/overview (admin) mengembalikan total pemain,
//       baru hari ini, banned, premium aktif, total emas/Rupiah beredar,
//       dan pemain per wilayah yang jumlahnya sama dengan total pemain,
//       plus newByDay: 7 entri harian (termasuk hari ini) yang jumlahnya
//       sama dengan total pemain; plus activeToday/active7d/active30d:
//       pemain yang last_seen_at-nya (heartbeat /api/me) masuk hari ini /
//       7 hari / 30 hari terakhir — pemain yang baru mendaftar tapi belum
//       pernah membuka game TIDAK terhitung; pemain yang terakhir aktif
//       20 hari lalu terhitung di MAU saja (bukan DAU/WAU); plus
//       retention.d1/d7/d30: tiap kohort 2 pemain (1 kept, 1 tidak) —
//       D1: daftar kemarin, kept bila terlihat sejak kemarin; D7: daftar
//       7 hari lalu, kept bila terlihat 7 hari terakhir; D30: daftar 30
//       hari lalu, kept bila terlihat 30 hari terakhir; plus levelDist:
//       4 rentang level yang jumlahnya sama dengan total pemain (Lv 1–4:
//       A + B + D7a = 3; Lv 5–9: C + D7b = 2; Lv 10–19: admin + D1a +
//       D30a = 3; Lv 20+: D1b + D30b = 2);
//   (2) PANEL ADMIN: halaman #/admin menampilkan panel #admin-overview
//       dengan 13 kartu KPI (Total Pemain, Baru Hari Ini, Aktif Hari Ini,
//       Aktif 7 Hari, Aktif 30 Hari, Retensi H+1, Retensi H+7, Retensi H+30,
//       Premium Aktif, Banned, Total Emas Beredar, Total Rupiah Beredar,
//       Premium Laku Hari Ini — v6.0.7) + grafik batang "Pemain per
//       wilayah" (17 baris, batang teramai lebar 100%) + grafik
//       "Pendaftaran 7 hari terakhir" (7 baris, jumlah = total) + grafik
//       "Distribusi level pemain" (4 baris, jumlah = total);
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
const EXPECTED_VERSION = '8.0.79';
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
    // Kohort retensi (v8.0.69): 2 pemain per kohort — 1 kept, 1 tidak.
    // D1: daftar kemarin; D7: daftar 7 hari lalu; D30: daftar 30 hari lalu.
    // created_at + last_seen_at dimundurkan lewat DB langsung (di bawah),
    // jadi mereka TIDAK memanggil /api/me.
    const cohortJars = [];
    for (const [tag, day] of [['d1a', 1], ['d1b', 1], ['d7a', 7], ['d7b', 7], ['d30a', 30], ['d30b', 30]]) {
      const jar = makeJar();
      cohortJars.push(jar);
      r = await api(jar, '/api/auth/register', { email: `ov_${tag}@test.local`, password: 'rahasia123', username: `warga_ov_${tag}` });
      check(`Daftar pemain kohort ${tag.toUpperCase()} (daftar ${day} hari lalu)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    }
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
    // Kohort retensi (v8.0.69): created_at dimundurkan ke hari daftarnya,
    // last_seen_at ke momen terakhir terlihat — kept = terlihat sejak hari
    // daftarnya (d1a hari ini, d7a 2 hari lalu, d30a 5 hari lalu); tidak
    // kept = terakhir terlihat sebelum jendela kohortnya (d1b 3 hari lalu,
    // d7b 10 hari lalu, d30b 40 hari lalu).
    const nowMs = Date.now();
    const setCreated = dbBackdate.prepare('UPDATE users SET created_at = ? WHERE username = ?');
    const setSeen = dbBackdate.prepare('UPDATE citizens SET last_seen_at = ? WHERE user_id = (SELECT id FROM users WHERE username = ?)');
    for (const [tag, createdAgo, seenAgo] of [
      ['d1a', 1, 0], ['d1b', 1, 3], ['d7a', 7, 2], ['d7b', 7, 10], ['d30a', 30, 5], ['d30b', 30, 40],
    ]) {
      setCreated.run(nowMs - createdAgo * 86400000, `warga_ov_${tag}`);
      setSeen.run(nowMs - seenAgo * 86400000, `warga_ov_${tag}`);
    }
    // Distribusi level (v8.0.79): level disetel langsung lewat DB (bukan
    // naik level normal — tanpa emas level-up, tanpa efek samping):
    // Lv 1–4: A(1) + B(2) + D7a(3) = 3; Lv 5–9: C(5) + D7b(7) = 2;
    // Lv 10–19: admin(10) + D1a(12) + D30a(15) = 3; Lv 20+: D1b(20) +
    // D30b(25) = 2. Total 10 = total pemain.
    const setLevel = dbBackdate.prepare('UPDATE citizens SET level = ? WHERE user_id = (SELECT id FROM users WHERE username = ?)');
    for (const [username, level] of [
      ['warga_ov_a', 1], ['warga_ov_b', 2], ['warga_ov_c', 5], ['admin_ov', 10],
      ['warga_ov_d1a', 12], ['warga_ov_d1b', 20], ['warga_ov_d7a', 3], ['warga_ov_d7b', 7],
      ['warga_ov_d30a', 15], ['warga_ov_d30b', 25],
    ]) setLevel.run(level, username);
    dbBackdate.close();
    check('Distribusi level: 10 pemain disetel levelnya (DB langsung)', true, 'Lv 1–4: 3, Lv 5–9: 2, Lv 10–19: 3, Lv 20+: 2');
    check('Pemain C dimundurkan last_seen_at 20 hari (DB langsung)', Number.isInteger(citizenC), `citizen=${citizenC}`);
    check('Kohort retensi: 6 pemain dimundurkan created_at + last_seen_at (DB langsung)', true, 'd1a/d1b 1 hari, d7a/d7b 7 hari, d30a/d30b 30 hari');

    r = await api(jarADM, '/api/world');
    check('API /api/world: versi 8.0.79', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);
    // --- (1) API overview ---
    r = await api(jarADM, '/api/admin/overview');
    const ov = r.data;
    check('Overview: total 10 pemain, 4 baru hari ini, 0 banned', r.status === 200 && ov.totalPlayers === 10 && ov.newToday === 4 && ov.banned === 0, `total=${ov.totalPlayers} baru=${ov.newToday} banned=${ov.banned}`);
    check('Overview: aktif hari ini 3 (A + admin + D1a)', ov.activeToday === 3, `aktifHariIni=${ov.activeToday}`);
    check('Overview: aktif 7 hari 6 (A + admin + D1a + D1b + D7a + D30a)', ov.active7d === 6, `aktif7hari=${ov.active7d}`);
    check('Overview: aktif 30 hari 8 (semua kecuali B yang belum buka game + D30b 40 hari lalu)', ov.active30d === 8, `aktif30hari=${ov.active30d}`);
    check('Overview: MAU >= WAU >= DAU (jendela bersarang)', Number.isInteger(ov.active30d) && ov.active30d >= ov.active7d && ov.active7d >= ov.activeToday, `mau=${ov.active30d} wau=${ov.active7d} dau=${ov.activeToday}`);
    check('Overview: retensi H+1 = 1 dari 2 (D1a kept, D1b tidak)', ov.retention?.d1?.total === 2 && ov.retention?.d1?.kept === 1, `d1=${JSON.stringify(ov.retention?.d1)}`);
    check('Overview: retensi H+7 = 1 dari 2 (D7a kept, D7b tidak)', ov.retention?.d7?.total === 2 && ov.retention?.d7?.kept === 1, `d7=${JSON.stringify(ov.retention?.d7)}`);
    check('Overview: retensi H+30 = 1 dari 2 (D30a kept, D30b tidak)', ov.retention?.d30?.total === 2 && ov.retention?.d30?.kept === 1, `d30=${JSON.stringify(ov.retention?.d30)}`);
    check('Overview: premium aktif 0', ov.premiumActive === 0, `premium=${ov.premiumActive}`);
    check('Overview: total emas 500 (10 × 50 awal)', ov.totalGold === 500, `emas=${ov.totalGold}`);
    check('Overview: total Rupiah >= 0', ov.totalUsd >= 0, `usd=${ov.totalUsd}`);
    check('Overview: 17 wilayah, jumlah pemain per wilayah = 10', Array.isArray(ov.byRegion) && ov.byRegion.length === 17 && ov.byRegion.reduce((s, x) => s + x.players, 0) === 10, `wilayah=${ov.byRegion?.length}`);
    check('Overview: newByDay 7 hari, jumlah = 6 (4 hari ini + 2 kemarin), hari ini = 4, kemarin = 2', Array.isArray(ov.newByDay) && ov.newByDay.length === 7 && ov.newByDay.reduce((s, x) => s + x.count, 0) === 6 && ov.newByDay[6].count === 4 && ov.newByDay[5].count === 2 && ov.newByDay[6].day === ov.day && ov.newByDay.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.day) && Number.isInteger(x.count)), `hari=${ov.newByDay?.length} jumlah=${ov.newByDay?.reduce((s, x) => s + x.count, 0)}`);
    check('Overview: levelDist 4 rentang, jumlah = 10 (Lv 1–4: 3, Lv 5–9: 2, Lv 10–19: 3, Lv 20+: 2)', Array.isArray(ov.levelDist) && ov.levelDist.length === 4 && ov.levelDist.map((x) => x.label).join('|') === 'Lv 1–4|Lv 5–9|Lv 10–19|Lv 20+' && ov.levelDist.map((x) => x.count).join(',') === '3,2,3,2' && ov.levelDist.reduce((s, x) => s + x.count, 0) === 10, `levelDist=${JSON.stringify(ov.levelDist)}`);

    // --- (2) DOM panel admin ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    const doc = dom.window.document;
    const panel = doc.querySelector('#admin-overview');
    check('Panel admin: #admin-overview tampil', !!panel);
    const panelTxt = panel?.textContent || '';
    for (const label of ['Total Pemain', 'Baru Hari Ini', 'Aktif Hari Ini', 'Aktif 7 Hari', 'Aktif 30 Hari', 'Retensi H+1', 'Retensi H+7', 'Retensi H+30', 'Premium Aktif', 'Banned', 'Total Emas Beredar', 'Total Rupiah Beredar', 'Premium Laku Hari Ini']) {
      check(`Ringkasan: kartu KPI "${label}" tampil`, panelTxt.includes(label));
    }
    const kpis = panel ? [...panel.querySelectorAll('[data-kpi]')] : [];
    check('Ringkasan: 13 kartu KPI', kpis.length === 13, `kpi=${kpis.length}`);
    const totalKpi = panel?.querySelector('[data-kpi="total"]');
    check('Ringkasan: Total Pemain bernilai 10', totalKpi && totalKpi.textContent.trim() === '10', totalKpi?.textContent?.trim());
    const dauKpi = panel?.querySelector('[data-kpi="activeToday"]');
    check('Ringkasan: Aktif Hari Ini bernilai 3', dauKpi && dauKpi.textContent.trim() === '3', dauKpi?.textContent?.trim());
    const wauKpi = panel?.querySelector('[data-kpi="active7d"]');
    check('Ringkasan: Aktif 7 Hari bernilai 6', wauKpi && wauKpi.textContent.trim() === '6', wauKpi?.textContent?.trim());
    const mauKpi = panel?.querySelector('[data-kpi="active30d"]');
    check('Ringkasan: Aktif 30 Hari bernilai 8', mauKpi && mauKpi.textContent.trim() === '8', mauKpi?.textContent?.trim());
    for (const k of ['retentionD1', 'retentionD7', 'retentionD30']) {
      const el = panel?.querySelector(`[data-kpi="${k}"]`);
      check(`Ringkasan: ${k} bernilai "1/2 · 50%"`, el && el.textContent.trim() === '1/2 · 50%', el?.textContent?.trim());
    }
    const rows = panel ? [...panel.querySelectorAll('#admin-byregion .region-bar-row')] : [];
    check('Ringkasan: 17 baris wilayah tampil', rows.length === 17, `baris=${rows.length}`);
    const widths = rows.map((row) => row.querySelector('.bar > i')?.style?.width || '');
    check('Ringkasan: batang wilayah teramai lebar 100%', widths.includes('100%'), widths.join(','));
    const shownSum = rows.reduce((s, row) => s + (Number((row.querySelector('.region-bar-head b')?.textContent || '0').replace(/\D/g, '')) || 0), 0);
    check('Ringkasan: jumlah pemain di batang = 10', shownSum === 10, `jumlah=${shownSum}`);
    const dayRows = panel ? [...panel.querySelectorAll('#admin-newbyday .region-bar-row')] : [];
    check('Ringkasan: 7 baris pendaftaran tampil', dayRows.length === 7, `baris=${dayRows.length}`);
    const daySum = dayRows.reduce((s, row) => s + (Number((row.querySelector('.region-bar-head b')?.textContent || '0').replace(/\D/g, '')) || 0), 0);
    check('Ringkasan: jumlah pendaftaran 7 hari = 6', daySum === 6, `jumlah=${daySum}`);
    const lastDayRow = dayRows[6];
    check('Ringkasan: baris hari ini bernilai 4', lastDayRow && lastDayRow.querySelector('.region-bar-head b')?.textContent.trim() === '4', lastDayRow?.querySelector('.region-bar-head b')?.textContent?.trim());
    check('Ringkasan: batang hari teramai lebar 100%', dayRows.map((row) => row.querySelector('.bar > i')?.style?.width || '').includes('100%'), dayRows.map((row) => row.querySelector('.bar > i')?.style?.width || '').join(','));
    const lvlRows = panel ? [...panel.querySelectorAll('#admin-leveldist .region-bar-row')] : [];
    check('Ringkasan: 4 baris distribusi level tampil', lvlRows.length === 4, `baris=${lvlRows.length}`);
    const lvlSum = lvlRows.reduce((s, row) => s + (Number((row.querySelector('.region-bar-head b')?.textContent || '0').replace(/\D/g, '')) || 0), 0);
    check('Ringkasan: jumlah pemain di distribusi level = 10', lvlSum === 10, `jumlah=${lvlSum}`);
    check('Ringkasan: batang rentang teramai lebar 100%', lvlRows.map((row) => row.querySelector('.bar > i')?.style?.width || '').includes('100%'), lvlRows.map((row) => row.querySelector('.bar > i')?.style?.width || '').join(','));
    const lvl20Row = lvlRows.find((row) => row.getAttribute('data-levelbucket') === 'Lv 20+');
    check('Ringkasan: baris Lv 20+ bernilai 2', lvl20Row && lvl20Row.querySelector('.region-bar-head b')?.textContent.trim() === '2', lvl20Row?.querySelector('.region-bar-head b')?.textContent?.trim());
    const lvlLabels = lvlRows.map((row) => row.querySelector('.region-bar-head span')?.textContent.trim());
    check('Ringkasan: label rentang level urut Lv 1–4 / 5–9 / 10–19 / 20+', lvlLabels.join('|') === 'Lv 1–4|Lv 5–9|Lv 10–19|Lv 20+', lvlLabels.join('|'));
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
