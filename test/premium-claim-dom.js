// Parlementer — tes DOM Klaim Hadiah Iklan Premium (v6.0.21).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: /api/me — adsFree mengirim premiumClaim per jenis
//       { usedToday, remaining, nextAvailableAt }; non-adsFree null;
//   (2) API: POST /api/ads/premium-claim — non-adsFree 403, kind
//       tidak valid 400, klaim video +30 / banner +15 (saldo naik),
//       klaim kedua sejenis langsung 429 (jeda 1 jam); setelah baris
//       ad_rewards digeser -61 menit, klaim sejenis berhasil lagi;
//   (3) API: cap harian — 5 baris premium-video hari ini → klaim
//       video 429 ("Batas klaim harian"), banner TIDAK ikut
//       terpengaruh (klaim banner tetap berhasil — batas independen);
//   (4) API lama: /api/ads/start + /api/ads/banner/start kini 410
//       untuk semua pemain (iklan dihapus 29 Nov 2026, perintah pemilik);
//   (5) DOM #/ads (adsFree): dua tombol klaim + penghitung x/5 +
//       status jeda tampil; klik tombol → emas masuk + penghitung
//       berubah; DOM #/ads non-adsFree: TIDAK ada tombol klaim.
// Jalankan: flock /tmp/parl-test.lock node test/premium-claim-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3485);
const DB_PATH = testDbPath('/tmp/parlementer-premium-claim-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.33';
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
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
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

  console.log('[premium-claim-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'premium-claim-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'premium-claim-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[premium-claim-dom] server tidak menyala'); process.exitCode = 1; return; }

    const jarA = makeJar();
    const jarB = makeJar();
    const jarC = makeJar();
    const jarADM = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'pc_a@test.local', password: 'rahasia123', username: 'warga_pc_a' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pc_b@test.local', password: 'rahasia123', username: 'warga_pc_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/auth/register', { email: 'pc_c@test.local', password: 'rahasia123', username: 'warga_pc_c' });
    check('Daftar pemain C (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/auth/register', { email: 'pc_admin@test.local', password: 'rahasia123', username: 'admin_pc', admin_code: 'premium-claim-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const aId = (await api(jarA, '/api/me')).data.citizen.id;
    const aUserId = (await api(jarA, '/api/me')).data.citizen.user_id;
    const cUserId = (await api(jarC, '/api/me')).data.citizen.user_id;

    r = await api(jarA, '/api/world');
    check('API /api/world: versi 6.0.33', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (0) Siapkan A jadi adsFree: +5000 emas, beli Premium 30 hari ---
    r = await api(jarADM, '/api/admin/gold', { user_id: aUserId, amount: 5000 });
    check('Admin: beri +5000 emas ke A', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/shop/premium-gold', { days: 30 });
    check('A: beli Premium 30 hari pakai emas', r.status === 200 && r.data.ok, `status=${r.status}`);
    let meA = (await api(jarA, '/api/me')).data;
    check('/api/me A: adsFree true, premiumDaysLeft 29..30 (floor, selisih ms)', meA.adsFree === true && meA.premiumDaysLeft >= 29 && meA.premiumDaysLeft <= 30, `adsFree=${meA.adsFree} days=${meA.premiumDaysLeft}`);

    // --- (1) /api/me: status premiumClaim per jenis ---
    check('/api/me A: premiumClaim.video awal 0/5, tanpa jeda',
      meA.premiumClaim && meA.premiumClaim.video.usedToday === 0 && meA.premiumClaim.video.remaining === 5 && meA.premiumClaim.video.nextAvailableAt === null,
      JSON.stringify(meA.premiumClaim?.video));
    check('/api/me A: premiumClaim.banner awal 0/5, tanpa jeda',
      meA.premiumClaim && meA.premiumClaim.banner.usedToday === 0 && meA.premiumClaim.banner.remaining === 5 && meA.premiumClaim.banner.nextAvailableAt === null,
      JSON.stringify(meA.premiumClaim?.banner));
    const meB = (await api(jarB, '/api/me')).data;
    check('/api/me B (non-adsFree): premiumClaim null', meB.premiumClaim === null, `premiumClaim=${JSON.stringify(meB.premiumClaim)}`);

    // --- (2) Penolakan: bukan adsFree + kind tidak valid ---
    r = await api(jarB, '/api/ads/premium-claim', { kind: 'video' });
    check('B (non-adsFree) klaim video ditolak 403', r.status === 403, `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'x' });
    check('A klaim kind tidak valid ditolak 400', r.status === 400, `status=${r.status}`);

    // --- (3) Klaim video +30, lalu jeda 1 jam ---
    const goldBefore = (await api(jarA, '/api/me')).data.citizen.gold;
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'video' });
    check('A klaim video: 200, +30 emas', r.status === 200 && r.data.ok && r.data.reward?.gold === 30, `status=${r.status} gold=${r.data.reward?.gold}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Saldo A naik +30 emas', meA.citizen.gold === goldBefore + 30, `gold=${meA.citizen.gold} sebelum=${goldBefore}`);
    check('premiumClaim.video: 1/5, jeda terisi',
      meA.premiumClaim.video.usedToday === 1 && meA.premiumClaim.video.remaining === 4 && typeof meA.premiumClaim.video.nextAvailableAt === 'number',
      JSON.stringify(meA.premiumClaim.video));
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'video' });
    check('A klaim video kedua langsung: 429 (jeda 1 jam)', r.status === 429, `status=${r.status} err=${r.data.error || ''}`);

    // --- (4) Klaim banner +15, independen dari jeda video ---
    const goldBeforeB = (await api(jarA, '/api/me')).data.citizen.gold;
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'banner' });
    check('A klaim banner: 200, +15 emas', r.status === 200 && r.data.ok && r.data.reward?.gold === 15, `status=${r.status} gold=${r.data.reward?.gold}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Saldo A naik +15 emas', meA.citizen.gold === goldBeforeB + 15, `gold=${meA.citizen.gold} sebelum=${goldBeforeB}`);
    check('premiumClaim.banner: 1/5, jeda terisi',
      meA.premiumClaim.banner.usedToday === 1 && meA.premiumClaim.banner.remaining === 4 && typeof meA.premiumClaim.banner.nextAvailableAt === 'number',
      JSON.stringify(meA.premiumClaim.banner));
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'banner' });
    check('A klaim banner kedua langsung: 429 (jeda 1 jam)', r.status === 429, `status=${r.status}`);

    // --- (5) Endpoint lama kini 410 untuk semua pemain (iklan dihapus
    // 29 Nov 2026, perintah pemilik — bukan lagi 403 khusus adsFree) ---
    r = await api(jarA, '/api/ads/start', {});
    check('A: /api/ads/start kini 410 (iklan dihapus)', r.status === 410, `status=${r.status}`);
    r = await api(jarA, '/api/ads/banner/start', {});
    check('A: /api/ads/banner/start kini 410 (iklan dihapus)', r.status === 410, `status=${r.status}`);

    // --- (6) Geser waktu -61 menit: jeda habis, klaim lagi bisa ---
    const db = new DatabaseSync(DB_PATH);
    db.prepare("UPDATE ad_rewards SET granted_at = granted_at - 61*60*1000 WHERE citizen_id = ? AND kind IN ('premium-video','premium-banner')").run(aId);
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'video' });
    check('A klaim video setelah jeda habis: 200', r.status === 200 && r.data.reward?.gold === 30, `status=${r.status}`);
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'banner' });
    check('A klaim banner setelah jeda habis: 200', r.status === 200 && r.data.reward?.gold === 15, `status=${r.status}`);
    meA = (await api(jarA, '/api/me')).data;
    // Catatan tengah malam UTC: bila tes jalan 00:00–01:00 UTC, baris
    // yang digeser -61 menit jatuh ke kemarin, jadi usedToday sesudah
    // klaim ulang bisa 1 (bukan 2) — asersi toleran 1..2. Yang penting
    // (dan anti-flake): klaim sesudah jeda BERHASIL (200 di atas).
    check('premiumClaim A: video 1..2/5, banner 1..2/5',
      meA.premiumClaim.video.usedToday >= 1 && meA.premiumClaim.video.usedToday <= 2 && meA.premiumClaim.banner.usedToday >= 1 && meA.premiumClaim.banner.usedToday <= 2,
      JSON.stringify(meA.premiumClaim));

    // --- (7) Cap harian: 5 klaim video hari ini → video 429, banner tetap bisa ---
    db.prepare("DELETE FROM ad_rewards WHERE citizen_id = ? AND kind = 'premium-video'").run(aId);
    const now = Date.now();
    for (let i = 0; i < 5; i++) db.prepare('INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (?,?,?,?)').run(aId, 30, now, 'premium-video');
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'video' });
    check('A klaim video ke-6 hari ini: 429 (cap harian)', r.status === 429 && /Batas klaim harian/.test(r.data.error || ''), `status=${r.status} err=${r.data.error || ''}`);
    db.prepare("UPDATE ad_rewards SET granted_at = granted_at - 61*60*1000 WHERE citizen_id = ? AND kind = 'premium-banner'").run(aId);
    r = await api(jarA, '/api/ads/premium-claim', { kind: 'banner' });
    check('A klaim banner tetap berhasil walau video cap (batas independen)', r.status === 200 && r.data.reward?.gold === 15, `status=${r.status}`);
    meA = (await api(jarA, '/api/me')).data;
    // Banner 1..3 (bukan persis 3): baris banner lama yang digeser dua
    // kali -61 menit bisa jatuh ke kemarin bila tes jalan dekat tengah
    // malam UTC — lihat catatan di atas. Video persis 5/5 karena 5
    // barisnya ditanam di "sekarang", jadi anti-flake.
    check('premiumClaim A: video 5/5 (sisa 0), banner 1..3/5',
      meA.premiumClaim.video.usedToday === 5 && meA.premiumClaim.video.remaining === 0 && meA.premiumClaim.banner.usedToday >= 1 && meA.premiumClaim.banner.usedToday <= 3,
      JSON.stringify(meA.premiumClaim));
    db.close();

    // --- (8) DOM #/ads pemain C (adsFree segar): dua tombol + penghitung 0/5 ---
    r = await api(jarADM, '/api/admin/gold', { user_id: cUserId, amount: 5000 });
    check('Admin: beri +5000 emas ke C', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarC, '/api/shop/premium-gold', { days: 30 });
    check('C: beli Premium 30 hari pakai emas', r.status === 200 && r.data.ok, `status=${r.status}`);
    const domC = await bootDom(BASE + '/#/ads', jarC);
    doms.push(domC);
    const docC = domC.window.document;
    const pageC = () => docC.querySelector('#page')?.textContent || '';
    check('DOM C: state "KAMU BEBAS IKLAN" tampil', pageC().includes('KAMU BEBAS IKLAN'));
    const btnVideoC = docC.querySelector('#btn-claim-premium-video');
    const btnBannerC = docC.querySelector('#btn-claim-premium-banner');
    check('DOM C: tombol klaim video ada + aktif', !!btnVideoC && !btnVideoC.disabled);
    check('DOM C: tombol klaim banner ada + aktif', !!btnBannerC && !btnBannerC.disabled);
    check('DOM C: status video "Klaim hari ini: 0/5"',
      (docC.querySelector('#premium-claim-status-video')?.textContent || '').includes('Klaim hari ini: 0/5'));
    check('DOM C: status banner "Klaim hari ini: 0/5"',
      (docC.querySelector('#premium-claim-status-banner')?.textContent || '').includes('Klaim hari ini: 0/5'));
    const goldCBefore = (await api(jarC, '/api/me')).data.citizen.gold;
    btnVideoC.click();
    await sleep(2000);
    const goldCAfter = (await api(jarC, '/api/me')).data.citizen.gold;
    check('DOM C: klik klaim video → saldo +30 emas', goldCAfter === goldCBefore + 30, `gold=${goldCAfter} sebelum=${goldCBefore}`);
    // Sesudah klaim, status menampilkan hitung mundur jeda (bukan
    // penghitung x/5 — penghitung tampil saat TIDAK jeda, sudah dicek
    // di atas sebagai "Klaim hari ini: 0/5").
    check('DOM C: status video jadi hitung mundur "Bisa klaim lagi dalam"',
      (docC.querySelector('#premium-claim-status-video')?.textContent || '').includes('Bisa klaim lagi dalam'),
      docC.querySelector('#premium-claim-status-video')?.textContent || '(kosong)');
    check('DOM C: tombol video nonaktif sesudah klaim (jeda)',
      !!docC.querySelector('#btn-claim-premium-video') && docC.querySelector('#btn-claim-premium-video').disabled);
    const btnBannerC2 = docC.querySelector('#btn-claim-premium-banner');
    check('DOM C: tombol banner masih aktif setelah klaim video', !!btnBannerC2 && !btnBannerC2.disabled);
    btnBannerC2.click();
    await sleep(2000);
    const goldCAfterB = (await api(jarC, '/api/me')).data.citizen.gold;
    check('DOM C: klik klaim banner → saldo +15 emas', goldCAfterB === goldCAfter + 15, `gold=${goldCAfterB} sebelum=${goldCAfter}`);

    // --- (9) DOM #/ads pemain B (non-adsFree): TIDAK ada tombol klaim ---
    const domB = await bootDom(BASE + '/#/ads', jarB);
    doms.push(domB);
    const docB = domB.window.document;
    check('DOM B: tidak ada tombol klaim video', !docB.querySelector('#btn-claim-premium-video'));
    check('DOM B: tidak ada tombol klaim banner', !docB.querySelector('#btn-claim-premium-banner'));

    // --- (10) DOM #/ads pemain A (video cap, banner jeda): tombol nonaktif + status benar ---
    const domA = await bootDom(BASE + '/#/ads', jarA);
    doms.push(domA);
    const docA = domA.window.document;
    const btnVideoA = docA.querySelector('#btn-claim-premium-video');
    const btnBannerA = docA.querySelector('#btn-claim-premium-banner');
    check('DOM A: tombol klaim video nonaktif (cap 5/5)', !!btnVideoA && btnVideoA.disabled);
    check('DOM A: status video "Batas harian tercapai"',
      (docA.querySelector('#premium-claim-status-video')?.textContent || '').includes('Batas harian tercapai'));
    check('DOM A: tombol klaim banner nonaktif (jeda)', !!btnBannerA && btnBannerA.disabled);
    check('DOM A: status banner "Bisa klaim lagi dalam"',
      (docA.querySelector('#premium-claim-status-banner')?.textContent || '').includes('Bisa klaim lagi dalam'),
      docA.querySelector('#premium-claim-status-banner')?.textContent || '(kosong)');
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[premium-claim-dom] ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
