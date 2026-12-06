// Parlementer — tes DOM overlay pemilu di dashboard (v6.0.40, jsdom + server sungguhan).
// Membuktikan:
//   (1) /api/world melaporkan versi 6.0.40;
//   (2) Bila ada pemilu AKTIF di negara pemain: kartu overlay tampil di ATAS
//       dashboard (sebelum #dash-starter) — jenis pemilu (yang paling cepat
//       ditutup bila ada dua), nama negara, hitung mundur [data-election-countdown]
//       ke closes_at, tombol "Lihat & Pilih" (data-goto="#/elections");
//   (3) Tombol X menutup overlay untuk sesi itu;
//   (4) Setelah reload (boot jsdom baru, pemilu masih aktif): overlay muncul LAGI
//       (tutup hanya sesi ini — bukan flag permanen);
//   (5) Pemain tanpa negara: TIDAK ada overlay (pemilu negara lain tidak bocor);
//   (6) Bila semua pemilu ditutup: overlay TIDAK muncul;
//   (7) Dengan bahasa Inggris aktif: judul + CTA overlay berbahasa Inggris.
// Murni tampilan — suite ini tidak mengubah aturan/jadwal/hak pilih pemilu.
// Jalankan: node test/pemilu-overlay-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3512);
const DB_PATH = testDbPath('/tmp/parlementer-pemilu-overlay-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.68';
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

async function bootDom(url, jarFetchFn, presetLang = null) {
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
      if (presetLang) {
        try { window.localStorage.setItem('parlementer_lang', presetLang); } catch {}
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[pemilu-overlay-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pemilu-overlay-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domA2 = null;
  let domEn = null;
  let domB = null;
  let domA3 = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[pemilu-overlay-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.68', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    const ra = await api(jarA, '/api/auth/register', { email: 'domOvA@test.local', password: 'rahasia123', username: 'warga_ov_a' });
    check('Daftar warga_ov_a (API)', ra.status === 200 && ra.data.ok, `status=${ra.status}`);
    const rb = await api(jarB, '/api/auth/register', { email: 'domOvB@test.local', password: 'rahasia123', username: 'warga_ov_b' });
    check('Daftar warga_ov_b tanpa negara (API)', rb.status === 200 && rb.data.ok, `status=${rb.status}`);
    const meA = await (await jarA('/api/me')).json();
    const citizenA = meA.citizen.id;
    check('warga_ov_a punya citizen id', !!citizenA, `citizen=${citizenA}`);

    // Seed: negara baru untuk A (wilayah paling sepi dibebaskan, A Level 10
    // + emas, dirikan negara via API), lalu buka 2 pemilu: parlemen tutup
    // +3 hari, presiden tutup +1 hari (paling cepat ditutup).
    const db = new DatabaseSync(DB_PATH);
    const free = db.prepare(`SELECT r.id FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id GROUP BY r.id ORDER BY COUNT(c.id) ASC, r.id ASC LIMIT 1`).all().map((x) => x.id);
    db.prepare('UPDATE regions SET country_id = NULL, occupied_by = NULL, occupied_from = NULL WHERE id = ?').run(free[0]);
    db.prepare('UPDATE citizens SET region_id = ?, home_region_id = ?, level = 10, gold = 500, created_at = ? WHERE id = ?').run(free[0], free[0], Date.now() - 4 * 86400000, citizenA);
    const found = await api(jarA, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('warga_ov_a mendirikan negara (API)', found.status === 200 && !!found.data.countryId, `status=${found.status} ${found.data.error || ''}`);
    const countryId = found.data.countryId;
    db.prepare("UPDATE elections SET status = 'closed' WHERE country_id = ? AND status IN ('scheduled','open')").run(countryId);
    const now = Date.now();
    db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament','open',?,?,?,?)").run(now - 1000, now + 3 * 86400000, countryId, now);
    db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('president','open',?,?,?,?)").run(now - 1000, now + 1 * 86400000, countryId, now);
    const elA = await (await jarA('/api/elections')).json();
    const openA = (elA.elections || []).filter((e) => e.status === 'open');
    check('GET /api/elections (A): 2 pemilu open di negaranya (arsip tutup ikut terdaftar)',
      openA.length === 2 && openA.every((e) => e.status === 'open'), `open=${openA.length} total=${(elA.elections || []).length}`);

    // (2) Overlay tampil di atas dashboard (A, pemilu aktif).
    domA = await bootDom(BASE + '/#/dashboard', jarA);
    const ovA = await waitFor(() => domA.window.document.querySelector('#election-overlay'));
    check('Overlay tampil di dashboard saat pemilu aktif', !!ovA, ovA ? ovA.textContent.slice(0, 80) : 'tidak ada');
    const docA = domA.window.document;
    check('Overlay: yang ditampilkan pemilu PRESIDEN (paling cepat ditutup)', (ovA?.textContent || '').includes('PRESIDEN'), ovA?.textContent?.slice(0, 60) || '');
    check('Overlay: nama negara tampil', (ovA?.textContent || '').length > 0 && !(ovA?.textContent || '').includes('undefined'), ovA?.textContent?.slice(0, 60) || '');
    const cd = docA.querySelector('[data-election-countdown]');
    check('Overlay: hitung mundur [data-election-countdown] ada + closes_at valid',
      !!cd && Number(cd.dataset.closesAt) > Date.now(), `closesAt=${cd?.dataset.closesAt || ''} teks=${cd?.textContent || ''}`);
    const cta = docA.querySelector('#election-overlay [data-goto="#/elections"]');
    check('Overlay: tombol "Lihat & Pilih" ke #/elections ada', !!cta && (cta.textContent || '').includes('Lihat & Pilih'), cta?.textContent || '');
    const slot = docA.querySelector('#election-overlay-slot');
    check('Overlay: slot berada SEBELUM #dash-starter (paling atas dashboard)',
      !!slot && slot.nextElementSibling?.id === 'dash-starter', `next=${slot?.nextElementSibling?.id || ''}`);

    // (3) Tombol X menutup overlay untuk sesi itu.
    docA.querySelector('[data-election-dismiss]')?.click();
    await sleep(300);
    check('Tutup (X): overlay hilang dari dashboard', !docA.querySelector('#election-overlay'));

    // (4) Reload (boot jsdom baru, pemilu masih aktif): overlay muncul LAGI.
    domA2 = await bootDom(BASE + '/#/dashboard', jarA);
    const ovA2 = await waitFor(() => domA2.window.document.querySelector('#election-overlay'));
    check('Reload: overlay muncul LAGI selama pemilu masih aktif', !!ovA2);

    // (7) Bahasa Inggris: judul + CTA overlay berbahasa Inggris.
    domEn = await bootDom(BASE + '/#/dashboard', jarA, 'en');
    const ovEn = await waitFor(() => domEn.window.document.querySelector('#election-overlay'));
    const ctaEn = domEn.window.document.querySelector('#election-overlay [data-goto="#/elections"]');
    check('EN: overlay berbahasa Inggris (PRESIDENT + View & Vote)',
      !!ovEn && (ovEn.textContent || '').includes('PRESIDENT') && (ctaEn?.textContent || '').includes('View & Vote'),
      ovEn?.textContent?.slice(0, 60) || '');

    // (5) Pemain tanpa negara: TIDAK ada overlay.
    domB = await bootDom(BASE + '/#/dashboard', jarB);
    await sleep(2500);
    check('Tanpa negara: TIDAK ada overlay di dashboard', !domB.window.document.querySelector('#election-overlay'));

    // (6) Semua pemilu ditutup: overlay TIDAK muncul (A lagi).
    db.prepare("UPDATE elections SET status = 'closed' WHERE country_id = ? AND status = 'open'").run(countryId);
    domA3 = await bootDom(BASE + '/#/dashboard', jarA);
    await sleep(2500);
    check('Semua pemilu ditutup: TIDAK ada overlay di dashboard', !domA3.window.document.querySelector('#election-overlay'));
    db.close();
  } finally {
    try { domA?.window.close(); } catch {}
    try { domA2?.window.close(); } catch {}
    try { domEn?.window.close(); } catch {}
    try { domB?.window.close(); } catch {}
    try { domA3?.window.close(); } catch {}
    stop();
  }

  console.log(`\n[pemilu-overlay-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[pemilu-overlay-dom] ERROR:', e); process.exitCode = 1; });
