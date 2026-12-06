// Parlementer — tes DOM toast "3 langkah awal selesai" hanya SEKALI (v7.0.24, jsdom + server sungguhan).
// Membuktikan (laporan pemilik 30 Nov 2026 12:38 WIB + screenshot — toast muncul BERKALI-KALI):
//   Akar masalah: langkah roti render-time memakai bread_today harian
//   (reset tiap hari dunia), sedangkan cek live di fillInventory memakai
//   isi inventaris — selama pemain masih punya Makanan tapi bread_today
//   masih 0, kondisi pemicu toast tidak pernah berubah sendiri, jadi
//   toast(t('dash.starter.done')) terpanggil di SETIAP render dashboard.
//   (1) /api/world melaporkan versi 7.0.40;
//   (2) Kontrol negatif — warga baru 1/3 live (roti paket awal saja):
//       toast TIDAK muncul, flag parlementer_starter_done_shown TIDAK ada;
//   (3) Penyelesaian pertama — warga 2/3 di render (kerja + partai, roti
//       hanya di inventaris) → inventaris termuat → toast muncul TEPAT
//       1 kali, flag tersimpan, kartu #dash-starter hilang dari DOM;
//   (4) Render kedua (route() lagi, tetap 3/3 live) → toast TIDAK muncul
//       lagi, flag tetap '1', kartu tetap hilang;
//   (5) Reload simulasi — window baru dengan flag preset '1' → toast
//       TIDAK muncul selama boot, flag tetap '1';
//   (6) Penyelesaian ulang — roti dihapus dari inventaris → route() →
//       flag DIBERSIHKAN + kartu muncul lagi (2/3); roti dimasukkan lagi
//       → route() → toast muncul lagi TEPAT 1 kali + flag tersimpan lagi.
// Pengamatan toast: MutationObserver (edge-deteksi tampil) dipasang di
// beforeParse, mencatat tiap kali #toast menampilkan teks starter ke
// window.__starterToasts — deterministik, tidak bergantung timing
// sembunyi-otomatis 3500ms. Murni tampilan — suite ini tidak mengubah
// logika hitung 3 langkah maupun perilaku sembunyi kartu.
// Jalankan: node test/toast-sekali-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3532);
const DB_PATH = testDbPath('/tmp/parlementer-toast-sekali-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.79';
const STARTER_FLAG = 'parlementer_starter_done_shown';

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

// Spy toast: catat tiap transisi #toast MENAMPILKAN teks starter
// ("3 langkah awal selesai") ke window.__starterToasts.
function installToastSpy(window) {
  window.__starterToasts = [];
  let lastSeen = false;
  const checkNow = () => {
    const t = window.document.querySelector('#toast');
    const now = !!t && !t.hidden && (t.textContent || '').includes('3 langkah awal selesai');
    if (now && !lastSeen) window.__starterToasts.push(Date.now());
    lastSeen = now;
  };
  const start = () => {
    try {
      const obs = new window.MutationObserver(checkNow);
      obs.observe(window.document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
      checkNow();
    } catch {}
  };
  if (window.document.documentElement) start();
  else window.addEventListener('DOMContentLoaded', start);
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
      installToastSpy(window);
      if (presets.starterDoneShown) {
        try { window.localStorage.setItem(STARTER_FLAG, '1'); } catch {}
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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

function starterToastCount(dom) {
  return (dom.window.__starterToasts || []).length;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[toast-sekali-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'toast-sekali-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domU = null;
  let domT = null;
  let domT2 = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[toast-sekali-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.79', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) Kontrol negatif — warga baru U (roti paket awal saja, 1/3 live):
    // toast TIDAK muncul, flag TIDAK ada.
    const jarU = makeJar(BASE);
    const ru = await api(jarU, '/api/auth/register', { email: 'domTsU@test.local', password: 'rahasia123', username: 'warga_ts_u' });
    check('Daftar warga_ts_u (API)', ru.status === 200 && ru.data.ok, `status=${ru.status}`);
    domU = await bootDom(BASE + '/#/dashboard', jarU);
    const docU = domU.window.document;
    await waitFor(() => docU.querySelector('#dash-food .food-card'));
    await sleep(1200);
    check('(2) Warga 1/3 live: toast starter TIDAK muncul', starterToastCount(domU) === 0, `toast=${starterToastCount(domU)}`);
    check('(2) Warga 1/3 live: flag starter_done_shown TIDAK ada', domU.window.localStorage.getItem(STARTER_FLAG) === null, `flag=${domU.window.localStorage.getItem(STARTER_FLAG)}`);

    // (3) Penyelesaian pertama — warga T 2/3 di render (kerja + partai,
    // roti hanya di inventaris, bread_today=0): toast TEPAT 1 kali.
    const jarT = makeJar(BASE);
    const rt = await api(jarT, '/api/auth/register', { email: 'domTsT@test.local', password: 'rahasia123', username: 'warga_ts_t' });
    check('Daftar warga_ts_t (API)', rt.status === 200 && rt.data.ok, `status=${rt.status}`);
    const meT = await (await jarT('/api/me')).json();
    const citizenT = meT.citizen.id;
    const regionT = meT.citizen.region_id || meT.region?.id;
    const db = new DatabaseSync(DB_PATH);
    const partyT = db.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, created_at) VALUES ('Partai Tes Toast','TST','Konservatif',?,?, 'open', ?)").run(citizenT, regionT, Date.now()).lastInsertRowid;
    db.prepare('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)').run(partyT, citizenT, 'member', regionT, Date.now());
    db.prepare('UPDATE citizens SET shifts = 1, party_id = ? WHERE id = ?').run(partyT, citizenT);
    const foodRow = db.prepare("SELECT id FROM commodities WHERE name = 'Makanan'").get();
    db.close();
    check('DB: komoditas Makanan ada', !!foodRow, `id=${foodRow?.id}`);
    domT = await bootDom(BASE + '/#/dashboard', jarT);
    const docT = domT.window.document;
    const toastOnce = await waitFor(() => starterToastCount(domT) === 1 ? 1 : 0);
    check('(3) Penyelesaian pertama: toast starter muncul TEPAT 1 kali', toastOnce === 1, `toast=${starterToastCount(domT)}`);
    check('(3) Penyelesaian pertama: teks #toast = pesan starter', (docT.querySelector('#toast')?.textContent || '').includes('3 langkah awal selesai'), docT.querySelector('#toast')?.textContent?.slice(0, 60) || 'tidak ada');
    check('(3) Penyelesaian pertama: flag starter_done_shown=1 tersimpan',
      domT.window.localStorage.getItem(STARTER_FLAG) === '1',
      `flag=${domT.window.localStorage.getItem(STARTER_FLAG)}`);
    check('(3) Penyelesaian pertama: kartu #dash-starter hilang (live-hide)', !docT.querySelector('#dash-starter'));

    // (4) Render kedua (route() lagi, tetap 3/3 live): toast TIDAK muncul lagi.
    domT.window.route();
    await waitFor(() => docT.querySelector('#dash-food .food-card'));
    await sleep(1500);
    check('(4) Render kedua: toast starter TIDAK muncul lagi', starterToastCount(domT) === 1, `toast=${starterToastCount(domT)}`);
    check('(4) Render kedua: flag starter_done_shown tetap 1', domT.window.localStorage.getItem(STARTER_FLAG) === '1');
    check('(4) Render kedua: kartu #dash-starter tetap hilang', !docT.querySelector('#dash-starter'));

    // (5) Reload simulasi — window baru, flag preset '1': toast TIDAK muncul.
    domT2 = await bootDom(BASE + '/#/dashboard', jarT, { starterDoneShown: true });
    const docT2 = domT2.window.document;
    await waitFor(() => docT2.querySelector('#dash-food .food-card'));
    await sleep(1500);
    check('(5) Reload (flag preset): toast starter TIDAK muncul', starterToastCount(domT2) === 0, `toast=${starterToastCount(domT2)}`);
    check('(5) Reload (flag preset): teks #toast bukan pesan starter', !(docT2.querySelector('#toast')?.textContent || '').includes('3 langkah awal selesai'), docT2.querySelector('#toast')?.textContent?.slice(0, 60) || '(kosong)');
    check('(5) Reload (flag preset): flag starter_done_shown tetap 1', domT2.window.localStorage.getItem(STARTER_FLAG) === '1');

    // (6) Penyelesaian ulang — roti dihapus dari inventaris → route() →
    // flag DIBERSIHKAN + kartu muncul lagi (2/3); roti dimasukkan lagi →
    // route() → toast muncul lagi TEPAT 1 kali + flag tersimpan lagi.
    const db2 = new DatabaseSync(DB_PATH);
    db2.prepare('DELETE FROM inventory WHERE citizen_id = ? AND commodity_id = ?').run(citizenT, foodRow.id);
    db2.close();
    domT.window.route();
    await waitFor(() => (docT.querySelector('#starter-progress-label')?.textContent || '').includes('2 dari 3 langkah selesai') ? 1 : 0);
    check('(6) Roti dihapus + route(): flag DIBERSIHKAN', domT.window.localStorage.getItem(STARTER_FLAG) === null, `flag=${domT.window.localStorage.getItem(STARTER_FLAG)}`);
    check('(6) Roti dihapus + route(): kartu MUNCUL LAGI (2/3)', !!docT.querySelector('#dash-starter'));
    check('(6) Roti dihapus + route(): toast TIDAK muncul', starterToastCount(domT) === 1, `toast=${starterToastCount(domT)}`);
    const db3 = new DatabaseSync(DB_PATH);
    db3.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,3)').run(citizenT, foodRow.id);
    db3.close();
    domT.window.route();
    const toastAgain = await waitFor(() => starterToastCount(domT) === 2 ? 1 : 0);
    check('(6) Roti dimasukkan lagi + route(): toast muncul lagi TEPAT 1 kali', toastAgain === 1, `toast=${starterToastCount(domT)}`);
    check('(6) Roti dimasukkan lagi: flag starter_done_shown=1 lagi', domT.window.localStorage.getItem(STARTER_FLAG) === '1');
    check('(6) Roti dimasukkan lagi: kartu #dash-starter hilang lagi', !docT.querySelector('#dash-starter'));
  } finally {
    try { domU?.window.close(); } catch {}
    try { domT?.window.close(); } catch {}
    try { domT2?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[toast-sekali-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[toast-sekali-dom] ERROR:', e); process.exitCode = 1; });
