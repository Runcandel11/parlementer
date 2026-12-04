// Parlementer — tes DOM edit komisi per klik ambassador (v6.0.40).
// Perintah pemilik 29 Nov 2026 19:13 WIB: di gaji ambassador, admin bisa
// mengedit komisi per klik untuk SETIAP ambassador (per-orang, bukan satu
// tarif global). Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) API: GET /api/admin/ambassadors mengembalikan clickRp default 10
//       + clickRpCustom false untuk ambassador yang belum diubah;
//   (3) panel #/admin/roles: kartu ambassador menampilkan "Rp10"
//       + penanda (default) + input angka + tombol "Simpan Tarif";
//   (4) interaksi: ubah input jadi 25 + klik Simpan Tarif → API clickRp 25
//       + clickRpCustom true, panel menampilkan "Rp25";
//   (5) interaksi tidak valid: isi -5 + klik Simpan Tarif → API TIDAK
//       berubah (tetap 25) karena validasi klien menolak;
//   (6) tampilan ambassador sendiri (#/share) ikut tarif baru (Rp25).
// Jalankan: node test/ambassador-click-rp-dom.js  (atau: npm run test:ambassador-click-rp)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3510);
const DB_PATH = testDbPath('/tmp/parlementer-ambassador-click-rp-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.46';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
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
// Teks satu panel admin berdasarkan judul h3-nya (mis. 'RINGKASAN PER AMBASSADOR').
const panelText = (document, heading) => {
  const panel = [...document.querySelectorAll('#page .panel')].find((p) =>
    (p.querySelector('h3')?.textContent || '').includes(heading));
  return panel ? panel.textContent : '';
};

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ambassador-click-rp-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ambassador-click-rp-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'ambassador-click-rp-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domAmb = null;
  try {
    // Tunggu server siap (boot DB baru + migrasi bisa > 1 detik di VM
    // bersama; polling jauh lebih tahan daripada sleep tetap).
    for (let i = 0; i < 30; i++) {
      try { const w = await fetch(BASE + '/api/world'); if (w.status === 200) break; } catch {}
      await sleep(500);
    }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.46', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarADM = makeJar(BASE);
    let r = await api(jarADM, '/api/auth/register', { email: 'admin@ambclickrp.local', password: 'rahasia123', username: 'acr_admin', admin_code: 'ambassador-click-rp-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const jarA = makeJar(BASE);
    r = await api(jarA, '/api/auth/register', { email: 'amb@ambclickrp.local', password: 'rahasia123', username: 'amb_clickrp' });
    check('Daftar ambassador (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const aUserId = (await api(jarA, '/api/me', undefined, 'GET')).data.user.id;
    r = await api(jarADM, '/api/admin/roles', { user_id: aUserId, role: 'ambassador', grant: true });
    check('Admin jadikan ambassador', r.status === 200 && r.data.granted === true, `status=${r.status}`);

    // (2) API: tarif default.
    const ambRow = async () => ((await api(jarADM, '/api/admin/ambassadors', undefined, 'GET')).data.ambassadors || []).find((a) => a.username === 'amb_clickrp');
    let row = await ambRow();
    check('API: clickRp default 10 + clickRpCustom false', !!row && row.clickRp === 10 && row.clickRpCustom === false && row.rpEarned === 0,
      `clickRp=${row?.clickRp} custom=${row?.clickRpCustom} earned=${row?.rpEarned}`);
    const citizenId = row.citizenId;

    // --- DOM: panel admin #/admin/roles ---
    dom = await bootDom(BASE + '/#/admin/roles', jarADM, BASE);
    const { document } = dom.window;

    const summaryTxt = panelText(document, 'RINGKASAN PER AMBASSADOR');
    check('Panel RINGKASAN PER AMBASSADOR tampil', summaryTxt.length > 0, summaryTxt.slice(0, 80));
    // (3) Tarif default tampil + kontrol edit ada.
    check('Ringkasan: tarif default tampil "Rp10" + penanda (default)', summaryTxt.includes('Rp10') && summaryTxt.includes('(default)'), summaryTxt.slice(0, 400));
    const input = document.querySelector('input[data-amb-citizen]');
    check('Ringkasan: input angka tarif ada (value 10, min 0, max 10000)',
      !!input && input.value === '10' && input.min === '0' && input.max === '10000',
      `value=${input?.value} min=${input?.min} max=${input?.max}`);
    const saveBtn = document.querySelector('[data-amb-save]');
    check('Ringkasan: tombol "Simpan Tarif" ada', !!saveBtn && (saveBtn.textContent || '').includes('Simpan Tarif'));

    // (4) Interaksi: ubah jadi 25 + simpan.
    input.value = '25';
    saveBtn.click();
    await sleep(2000);
    row = await ambRow();
    check('API setelah simpan: clickRp 25 + clickRpCustom true', !!row && row.clickRp === 25 && row.clickRpCustom === true,
      `clickRp=${row?.clickRp} custom=${row?.clickRpCustom}`);
    const summaryTxt2 = panelText(document, 'RINGKASAN PER AMBASSADOR');
    check('Panel setelah simpan: menampilkan "Rp25" dan tidak lagi (default)', summaryTxt2.includes('Rp25') && !summaryTxt2.includes('(default)'), summaryTxt2.slice(0, 400));

    // (5) Interaksi tidak valid: -5 → API tidak berubah.
    const input2 = document.querySelector('input[data-amb-citizen]');
    const saveBtn2 = document.querySelector('[data-amb-save]');
    input2.value = '-5';
    saveBtn2.click();
    await sleep(1500);
    row = await ambRow();
    check('Simpan -5 ditolak klien: API tetap clickRp 25', !!row && row.clickRp === 25, `clickRp=${row?.clickRp}`);

    // (6) Tampilan ambassador sendiri ikut tarif baru.
    domAmb = await bootDom(BASE + '/#/share', jarA, BASE);
    const shareTxt = domAmb.window.document.querySelector('#page')?.textContent || '';
    check('Halaman #/share ambassador: menampilkan "Rp25" per klik valid', shareTxt.includes('Rp25'), shareTxt.slice(0, 300));
    const ambMe = (await api(jarA, '/api/ambassador/me', undefined, 'GET')).data;
    check('GET /api/ambassador/me: perClickRp 25 + rpEarned 0 (belum ada klik valid)',
      ambMe.perClickRp === 25 && ambMe.rpEarned === 0 && ambMe.balanceRp === 0,
      `perClickRp=${ambMe.perClickRp} earned=${ambMe.rpEarned} saldo=${ambMe.balanceRp}`);
    void citizenId;
  } finally {
    if (domAmb) { domAmb.window.close(); domAmb = null; }
    if (dom) { dom.window.close(); dom = null; }
    stop();
  }
  console.log(`\n[ambassador-click-rp-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
