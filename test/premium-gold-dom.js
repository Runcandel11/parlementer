// Parlementer — tes DOM Premium Emas + Bebas Iklan (v6.0.10).
// Membuktikan (di jsdom + server sungguhan):
//   (1) API: POST /api/shop/premium-gold — validasi (0/-5 hari, emas
//       kurang), cap total 365 hari, pembelian 30 hari (-3000 emas,
//       premium_until +30 hari), perpanjangan 10 hari; /api/me adsFree +
//       premiumDaysLeft; /api/ads/* kini 410 untuk semua (iklan dihapus
//       29 Nov 2026 — dulu 403 untuk adsFree);
//   (2) API ADMIN: GET /api/admin/overview — premiumSoldToday /
//       premiumDaysSoldToday / premiumGoldToday (delta pembelian emas +
//       grant manual PEMBELIAN; grant HADIAH tidak dihitung);
//   (3) DOM #/shop: kartu "BELI PREMIUM PAKAI EMAS" + input hari +
//       total harga hidup + tombol beli (klik → emas terpotong, Premium
//       diperpanjang);
//   (4) DOM #/ads (pemain adsFree): state "KAMU BEBAS IKLAN";
//   (5) DOM #/admin: kartu KPI "Premium Laku Hari Ini" tampil.
// Jalankan: flock /tmp/parl-test.lock node test/premium-gold-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3480;
const DB_PATH = '/tmp/parlementer-premium-gold-dom.db';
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
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = jarFetchFn;
      // Tombol beli memakai confirm() — jsdom mengembalikan false;
      // setujui selalu di tes ini.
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

  console.log('[premium-gold-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'premium-gold-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'premium-gold-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarA = makeJar();
    const jarB = makeJar();
    const jarADM = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'pg_a@test.local', password: 'rahasia123', username: 'warga_pg_a' });
    check('Daftar pemain A (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'pg_b@test.local', password: 'rahasia123', username: 'warga_pg_b' });
    check('Daftar pemain B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/auth/register', { email: 'pg_admin@test.local', password: 'rahasia123', username: 'admin_pg', admin_code: 'premium-gold-dom-bootstrap' });
    check('Daftar admin (kode bootstrap)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/me');
    check('Akun bootstrap menjadi admin', r.data.user.is_admin === true, `is_admin=${r.data.user.is_admin}`);
    const aUserId = (await api(jarA, '/api/me')).data.citizen.user_id;
    const bUserId = (await api(jarB, '/api/me')).data.citizen.user_id;

    r = await api(jarA, '/api/world');
    check('API /api/world: versi 6.0.7', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) API pembelian Premium pakai emas ---
    let meA = (await api(jarA, '/api/me')).data;
    check('/api/me A: adsFree false, premiumDaysLeft 0', meA.adsFree === false && meA.premiumDaysLeft === 0, `adsFree=${meA.adsFree} days=${meA.premiumDaysLeft}`);
    r = await api(jarA, '/api/shop/premium-gold', { days: 0 });
    check('Beli 0 hari ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/shop/premium-gold', { days: -5 });
    check('Beli -5 hari ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/shop/premium-gold', { days: 1 });
    check('Beli 1 hari tanpa emas ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/gold', { user_id: aUserId, amount: 5000 });
    check('Admin: beri +5000 emas ke A', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/shop/premium-gold', { days: 366 });
    check('Beli 366 hari ditolak 400 (cap 365 hari)', r.status === 400, `status=${r.status}`);
    const ovBefore = (await api(jarADM, '/api/admin/overview')).data;
    r = await api(jarA, '/api/shop/premium-gold', { days: 30 });
    check('Beli 30 hari sukses: -3000 emas, premium_until +30 hari', r.status === 200 && r.data.ok && r.data.days === 30 && r.data.goldPaid === 3000 && r.data.premium_until > Date.now() + 29 * 86400000, `status=${r.status} ${JSON.stringify(r.data)}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Emas A: 5050 → 2050 setelah beli 30 hari', meA.citizen.gold === 2050, `emas=${meA.citizen.gold}`);
    check('/api/me A: adsFree true, premiumDaysLeft ~29', meA.adsFree === true && meA.premiumDaysLeft >= 29 && meA.premiumDaysLeft <= 30, `adsFree=${meA.adsFree} days=${meA.premiumDaysLeft}`);
    r = await api(jarA, '/api/ads/start', {});
    check('Iklan dihapus: /api/ads/start ditolak 410 (dulu 403 untuk adsFree)', r.status === 410, `status=${r.status}`);
    r = await api(jarA, '/api/ads/banner/start', {});
    check('Iklan dihapus: /api/ads/banner/start ditolak 410 (dulu 403 untuk adsFree)', r.status === 410, `status=${r.status}`);
    r = await api(jarA, '/api/shop/premium-gold', { days: 10 });
    check('Perpanjang 10 hari sukses: -1000 emas', r.status === 200 && r.data.ok && r.data.goldPaid === 1000, `status=${r.status}`);
    meA = (await api(jarA, '/api/me')).data;
    check('Emas A: 2050 → 1050 setelah perpanjang', meA.citizen.gold === 1050, `emas=${meA.citizen.gold}`);

    // --- (2) API statistik admin ---
    let ovAfter = (await api(jarADM, '/api/admin/overview')).data;
    check('Overview: premiumSoldToday +2 setelah 2 pembelian emas', ovAfter.premiumSoldToday === ovBefore.premiumSoldToday + 2, `sebelum=${ovBefore.premiumSoldToday} sesudah=${ovAfter.premiumSoldToday}`);
    check('Overview: premiumDaysSoldToday +40 hari', ovAfter.premiumDaysSoldToday === ovBefore.premiumDaysSoldToday + 40, `sebelum=${ovBefore.premiumDaysSoldToday} sesudah=${ovAfter.premiumDaysSoldToday}`);
    check('Overview: premiumGoldToday +4000 emas', ovAfter.premiumGoldToday === ovBefore.premiumGoldToday + 4000, `sebelum=${ovBefore.premiumGoldToday} sesudah=${ovAfter.premiumGoldToday}`);
    r = await api(jarADM, '/api/admin/premium', { user_id: bUserId, months: 1, kind: 'pembelian' });
    check('Admin: grant Premium PEMBELIAN 1 bulan ke B', r.status === 200 && r.data.ok, `status=${r.status}`);
    ovAfter = (await api(jarADM, '/api/admin/overview')).data;
    check('Overview: premiumSoldToday +1 setelah grant PEMBELIAN', ovAfter.premiumSoldToday === ovBefore.premiumSoldToday + 3, `sesudah=${ovAfter.premiumSoldToday}`);
    check('Overview: premiumDaysSoldToday +30 hari (grant PEMBELIAN)', ovAfter.premiumDaysSoldToday === ovBefore.premiumDaysSoldToday + 70, `sesudah=${ovAfter.premiumDaysSoldToday}`);
    check('Overview: premiumGoldToday tetap (grant manual tanpa emas)', ovAfter.premiumGoldToday === ovBefore.premiumGoldToday + 4000, `sesudah=${ovAfter.premiumGoldToday}`);
    r = await api(jarADM, '/api/admin/premium', { user_id: bUserId, months: 1, kind: 'hadiah' });
    check('Admin: grant Premium HADIAH 1 bulan ke B', r.status === 200 && r.data.ok, `status=${r.status}`);
    ovAfter = (await api(jarADM, '/api/admin/overview')).data;
    check('Overview: grant HADIAH TIDAK mengubah statistik penjualan', ovAfter.premiumSoldToday === ovBefore.premiumSoldToday + 3 && ovAfter.premiumDaysSoldToday === ovBefore.premiumDaysSoldToday + 70 && ovAfter.premiumGoldToday === ovBefore.premiumGoldToday + 4000, `sold=${ovAfter.premiumSoldToday} days=${ovAfter.premiumDaysSoldToday} gold=${ovAfter.premiumGoldToday}`);

    // --- (3) DOM #/shop: kartu beli Premium pakai emas ---
    dom = await bootDom(BASE + '/#/shop', jarA);
    const shopDoc = dom.window.document;
    const shopTxt = shopDoc.querySelector('#page')?.textContent || '';
    check('Toko: kartu "BELI PREMIUM PAKAI EMAS" tampil', shopTxt.includes('BELI PREMIUM PAKAI EMAS'));
    check('Toko: harga "100 emas/hari" tampil', shopTxt.includes('100 emas/hari'));
    const daysInput = shopDoc.querySelector('#prem-gold-days');
    check('Toko: input jumlah hari ada (default 30)', !!daysInput && daysInput.value === '30', `value=${daysInput?.value}`);
    const totalEl = shopDoc.querySelector('#prem-gold-total');
    check('Toko: total awal "3.000 emas untuk 30 hari"', !!totalEl && totalEl.textContent.includes('3.000 emas') && totalEl.textContent.includes('30 hari'), totalEl?.textContent?.trim());
    // Ubah ke 7 hari → total hidup berubah.
    daysInput.value = '7';
    daysInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await sleep(300);
    check('Toko: total berubah jadi "700 emas untuk 7 hari"', totalEl.textContent.includes('700 emas') && totalEl.textContent.includes('7 hari'), totalEl?.textContent?.trim());
    // Klik BELI (confirm sudah di-stub true) → emas terpotong, Premium +7 hari.
    const goldBeforeClick = (await api(jarA, '/api/me')).data.citizen.gold;
    shopDoc.querySelector('#btn-buy-premium-gold')?.click();
    await sleep(1500);
    const meAfterClick = (await api(jarA, '/api/me')).data;
    check('Toko: klik BELI 7 hari → emas -700', meAfterClick.citizen.gold === goldBeforeClick - 700, `sebelum=${goldBeforeClick} sesudah=${meAfterClick.citizen.gold}`);
    check('Toko: klik BELI 7 hari → premiumDaysLeft ~46 (39+7)', meAfterClick.premiumDaysLeft >= 45 && meAfterClick.premiumDaysLeft <= 47, `days=${meAfterClick.premiumDaysLeft}`);
    dom.window.close(); dom = null;

    // --- (4) DOM #/ads (pemain adsFree): state bebas-iklan ---
    dom = await bootDom(BASE + '/#/ads', jarA);
    const adsTxt = dom.window.document.querySelector('#page')?.textContent || '';
    check('Iklan (adsFree): tampil "KAMU BEBAS IKLAN"', adsTxt.includes('KAMU BEBAS IKLAN'), adsTxt.slice(0, 120));
    check('Iklan (adsFree): tidak ada tombol video/banner', !adsTxt.includes('TONTON VIDEO') && !adsTxt.includes('LIHAT BANNER'), adsTxt.slice(0, 120));
    dom.window.close(); dom = null;

    // --- (5) DOM #/admin: kartu KPI "Premium Laku Hari Ini" ---
    dom = await bootDom(BASE + '/#/admin', jarADM);
    const adminDoc = dom.window.document;
    const panel = adminDoc.querySelector('#admin-overview');
    check('Panel admin: #admin-overview tampil', !!panel);
    const panelTxt = panel?.textContent || '';
    check('Ringkasan: kartu KPI "Premium Laku Hari Ini" tampil', panelTxt.includes('Premium Laku Hari Ini'));
    const soldKpi = panel?.querySelector('[data-kpi="premium-sold"]');
    // Total penjualan hari ini: 2 pembelian API (40 hari, 4000 emas) +
    // 1 pembelian DOM (7 hari, 700 emas) + 1 grant PEMBELIAN (30 hari) =
    // 4× · 77 hari · 4.700 emas.
    check('Ringkasan: KPI premium laku "4× · 77 hari · 4.700 emas"', !!soldKpi && soldKpi.textContent.includes('4×') && soldKpi.textContent.includes('77 hari') && soldKpi.textContent.includes('4.700 emas'), soldKpi?.textContent?.trim());
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[premium-gold-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
