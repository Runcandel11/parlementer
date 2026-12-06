// Parlementer — tes DOM Admin Atur Level Pemain (v7.0.70, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 2 Des 2026 06:03 WIB, "prioritas sekarang"):
//   (1) /api/world melaporkan versi 7.0.71; skema tetap 66 (tanpa migrasi);
//   (2) POST /api/admin/users/:id/level (admin): level 3 → 25 ok, xp direset
//       ke 0, emas TIDAK berubah (tanpa emas level-up), jejak di admin_actions
//       + notifikasi ADMIN ke pemain; turun level 25 → 5 juga ok;
//   (3) Validasi: level 0 / 101 / 5.5 / 'abc' / kosong → 400; user tak dikenal
//       (angka, PL-xxx, string acak) → 404; non-admin → 403; tanpa login → 401;
//       :id bentuk PL-xxx diterima;
//   (4) UI Panel Admin (#/admin): kartu pemain menampilkan baris "Ubah Level"
//       (input angka + tombol) tepat setelah baris Level; isi 10 + klik +
//       confirm → level pemain jadi 10 (terverifikasi via API); input di luar
//       rentang ditolak di klien (tanpa request ke server).
//   (5) Statis: app.js hanya memanggil AdminLevel.wire (app.js DIBEKUKAN);
//       admin-level.js + admin-level.min.js tersaji; index.html memuatnya.
// Semantik level ↔ XP (lihat src/api-admin.js + docs/ARSITEKTUR.md): level =
// kolom citizens.level; XP tersimpan = sisa dalam level berjalan
// (xpForLevel(L) = L*100); set level L => xp = 0 (awal level L).
// Jalankan: node test/admin-level-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3546);
const DB_PATH = testDbPath('/tmp/parlementer-admin-level-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.77';
const BOOTSTRAP_CODE = 'admin-level-test-code';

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

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

// :id endpoint = users.id (BUKAN citizens.id — di DB segar keduanya kebetulan
// sama, tapi urutannya berbeda; di e2e keduanya sudah berbeda).
async function userId(jar) {
  return (await api(jar, '/api/me')).data?.user?.id;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[admin-level-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'admin-level-test-secret', ADMIN_BOOTSTRAP_CODE: BOOTSTRAP_CODE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[admin-level-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.77', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema tetap 67: db_meta schema_version = 75', schemaRow?.value === '75', `schema=${schemaRow?.value}`);

    // (2) Daftar admin + pemain biasa.
    const jarA = makeJar(BASE);
    const jarP = makeJar(BASE);
    const jarQ = makeJar(BASE);
    const rA = await api(jarA, '/api/auth/register', { email: 'adm-lvl@test.local', password: 'rahasia123', username: 'admin_level', admin_code: BOOTSTRAP_CODE });
    const meA = (await api(jarA, '/api/me')).data;
    check('Daftar admin (bootstrap code)', rA.status === 200 && rA.data.ok && meA.user?.is_admin === true, `status=${rA.status} is_admin=${meA.user?.is_admin}`);
    const rP = await api(jarP, '/api/auth/register', { email: 'pemain-lvl@test.local', password: 'rahasia123', username: 'pemain_level' });
    check('Daftar pemain_level (API)', rP.status === 200 && rP.data.ok, `status=${rP.status}`);
    const rQ = await api(jarQ, '/api/auth/register', { email: 'pemain-lvl2@test.local', password: 'rahasia123', username: 'pemain_level2' });
    check('Daftar pemain_level2 (API, untuk cek UI)', rQ.status === 200 && rQ.data.ok, `status=${rQ.status}`);
    const target = await me(jarP);
    const target2 = await me(jarQ);
    const targetUserId = await userId(jarP);
    const target2UserId = await userId(jarQ);
    // Pemain: level 3, xp 150 (sisa dalam level 3), emas 777 (pembuktian tanpa grant).
    db.prepare('UPDATE citizens SET level = 3, xp = 150, gold = 777 WHERE id = ?').run(target.id);
    db.prepare('UPDATE citizens SET level = 3, xp = 150, gold = 777 WHERE id = ?').run(target2.id);
    const meBefore = await me(jarP);
    check('Kondisi awal: level 3, xp 150, emas 777', meBefore.level === 3 && meBefore.xp === 150 && meBefore.gold === 777, `level=${meBefore.level} xp=${meBefore.xp} gold=${meBefore.gold}`);

    // (2b) Admin naikkan level 3 → 25.
    const up25 = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: 25 });
    check('Admin set level 3 → 25: ok, respons level 25 xp 0', up25.status === 200 && up25.data.ok && up25.data.level === 25 && up25.data.xp === 0, `status=${up25.status} ${JSON.stringify(up25.data)}`);
    const me25 = await me(jarP);
    check('Sesudah set: level 25, xp 0', me25.level === 25 && me25.xp === 0, `level=${me25.level} xp=${me25.xp}`);
    check('Sesudah set: emas tetap 777 (tanpa emas level-up)', me25.gold === 777, `gold=${me25.gold}`);
    const audit25 = db.prepare("SELECT * FROM admin_actions WHERE target_id = ? AND action = 'level' ORDER BY id DESC LIMIT 1").get(targetUserId);
    check('Jejak audit: admin_actions level "3 → 25"', !!audit25 && (audit25.detail || '').includes('3 → 25'), `detail=${audit25?.detail}`);
    const notif25 = db.prepare("SELECT * FROM notifications WHERE citizen_id = ? AND category = 'ADMIN' ORDER BY id DESC LIMIT 1").get(target.id);
    check('Notifikasi ADMIN ke pemain ada', !!notif25 && (notif25.title || '').includes('Levelmu diubah admin'), `title=${notif25?.title}`);

    // (2c) Admin TURUNKAN level 25 → 5 (koreksi level terinflasi).
    const down5 = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: 5 });
    check('Admin set level 25 → 5: ok', down5.status === 200 && down5.data.level === 5 && down5.data.xp === 0, `status=${down5.status} ${JSON.stringify(down5.data)}`);
    const me5 = await me(jarP);
    check('Sesudah turun: level 5, xp 0, emas tetap 777', me5.level === 5 && me5.xp === 0 && me5.gold === 777, `level=${me5.level} xp=${me5.xp} gold=${me5.gold}`);

    // (2d) :id bentuk PL-xxx diterima.
    const plForm = await api(jarA, `/api/admin/users/PL-${String(targetUserId).padStart(6, '0')}/level`, { level: 7 });
    check('ID bentuk PL-00000x diterima (level → 7)', plForm.status === 200 && plForm.data.level === 7, `status=${plForm.status} ${JSON.stringify(plForm.data)}`);

    // (3) Validasi + otorisasi.
    const bad0 = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: 0 });
    check('Level 0 → 400', bad0.status === 400, `status=${bad0.status}`);
    const bad101 = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: 101 });
    check('Level 101 → 400', bad101.status === 400, `status=${bad101.status}`);
    const badNeg = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: -3 });
    check('Level -3 → 400', badNeg.status === 400, `status=${badNeg.status}`);
    const badFrac = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: 5.5 });
    check('Level 5.5 → 400', badFrac.status === 400, `status=${badFrac.status}`);
    const badStr = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: 'abc' });
    check("Level 'abc' → 400", badStr.status === 400, `status=${badStr.status}`);
    const badMissing = await api(jarA, `/api/admin/users/${targetUserId}/level`, {});
    check('Level kosong → 400', badMissing.status === 400, `status=${badMissing.status}`);
    const badBool = await api(jarA, `/api/admin/users/${targetUserId}/level`, { level: true });
    check('Level boolean → 400', badBool.status === 400, `status=${badBool.status}`);
    const still7 = await me(jarP);
    check('Semua penolakan tidak mengubah level (tetap 7)', still7.level === 7 && still7.xp === 0, `level=${still7.level}`);
    const noUser = await api(jarA, '/api/admin/users/999999/level', { level: 10 });
    check('User tak dikenal (angka) → 404', noUser.status === 404, `status=${noUser.status}`);
    const noUserPl = await api(jarA, '/api/admin/users/PL-999999/level', { level: 10 });
    check('User tak dikenal (PL-xxx) → 404', noUserPl.status === 404, `status=${noUserPl.status}`);
    const noUserStr = await api(jarA, '/api/admin/users/xyz/level', { level: 10 });
    check("User tak dikenal ('xyz') → 404", noUserStr.status === 404, `status=${noUserStr.status}`);
    const nonAdmin = await api(jarP, `/api/admin/users/${target2UserId}/level`, { level: 10 });
    check('Non-admin ubah level → 403', nonAdmin.status === 403, `status=${nonAdmin.status}`);
    const anonRes = await fetch(BASE + `/api/admin/users/${target2UserId}/level`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: 10 }) });
    check('Tanpa login → 401', anonRes.status === 401, `status=${anonRes.status}`);

    // (4) UI Panel Admin (#/admin): baris "Ubah Level" + klik mengubah level.
    const dom = await bootDom(BASE + '/#/admin', jarA);
    doms.push(dom);
    const doc = dom.window.document;
    // Cari pemain_level2 lewat kotak cari panel admin. Panel dicari BERDASARKAN
    // nama (bukan panels[0]) — daftar awal tanpa query menampilkan semua pemain
    // (termasuk admin level 1) dan pencarian me-render ulang secara async.
    const foundPanel = await waitFor(() => {
      const q = doc.querySelector('#adm-q');
      if (q && !q.value) {
        q.value = 'pemain_level2';
        doc.querySelector('#adm-search')?.click();
      }
      const panels = [...doc.querySelectorAll('#page [data-player]')];
      return panels.find((p) => (p.querySelector('h3')?.textContent || '').includes('pemain_level2')) || null;
    }, 15000);
    check('Panel admin: kartu pemain_level2 ditemukan lewat pencarian', !!foundPanel, `panel=${!!foundPanel}`);
    let levelInput = null;
    let levelBtn = null;
    if (foundPanel) {
      levelInput = foundPanel.querySelector('.adm-level');
      levelBtn = foundPanel.querySelector('[data-act="level-set"]');
      const levelRow = [...foundPanel.querySelectorAll('.kv')].find((r) => r.querySelector('.k')?.textContent.trim() === 'Level');
      const afterLevel = levelRow && levelRow.nextElementSibling;
      check('UI: input .adm-level ada, nilai awal = level saat ini (3)', !!levelInput && Number(levelInput.value) === 3, `value=${levelInput?.value}`);
      check('UI: tombol "Ubah Level" ada', !!levelBtn && (levelBtn.textContent || '').includes('Ubah Level'), `text=${levelBtn?.textContent?.trim()}`);
      check('UI: baris Ubah Level tepat setelah baris Level', !!afterLevel && afterLevel.contains(levelInput), 'posisi setelah kv Level');
    }
    if (levelInput && levelBtn) {
      // Input di luar rentang ditolak di klien (tanpa request): level tetap 3.
      levelInput.value = '150';
      levelBtn.click();
      await sleep(800);
      const still3 = await me(jarQ);
      check('UI: input 150 ditolak di klien (level tetap 3)', still3.level === 3, `level=${still3.level}`);
      // Input valid 10 → confirm (stub true) → POST → panel me-render ulang
      // dengan baris Level menampilkan 10.
      const panel10 = await waitFor(() => {
        const p = [...doc.querySelectorAll('#page [data-player]')].find((x) => (x.querySelector('h3')?.textContent || '').includes('pemain_level2'));
        if (!p) return null;
        const lvlKv = [...p.querySelectorAll('.kv')].find((r) => r.querySelector('.k')?.textContent.trim() === 'Level');
        if ((lvlKv?.querySelector('.v')?.textContent || '').trim() === '10') return p;
        const inp = p.querySelector('.adm-level');
        if (inp && Number(inp.value) !== 10) {
          inp.value = '10';
          p.querySelector('[data-act="level-set"]')?.click();
        }
        return null;
      }, 15000);
      const me10 = await me(jarQ);
      check('UI: isi 10 + klik Ubah Level → level pemain jadi 10', me10.level === 10 && me10.xp === 0, `level=${me10.level} xp=${me10.xp}`);
      check('UI: sesudah sukses, panel me-render ulang (baris Level = 10)', !!panel10, 'panel ter-render ulang');
      const toastEl = doc.querySelector('#toast');
      // toast() menyimpan textContent meski sudah auto-hide (3,5 dtk).
      check('UI: toast sukses tampil', (toastEl?.textContent || '').includes('berhasil'), `toast=${(toastEl?.textContent || '').trim()}`);
    }

    // (5) Statis: wiring minimal + file tersaji.
    const appText = await (await fetch(BASE + '/js/app.min.js')).text();
    check('Statis: app.min.js memanggil AdminLevel.wire (1 baris wiring)', appText.includes('AdminLevel.wire'), 'wire ada di .min');
    check('Statis: app.js sumber memanggil AdminLevel.wire', (await (await fetch(BASE + '/js/app.js')).text()).includes('AdminLevel.wire'), 'wire ada di sumber');
    const adminLevelJs = await fetch(BASE + '/js/admin-level.js');
    check('Statis: /js/admin-level.js tersaji (200)', adminLevelJs.status === 200, `status=${adminLevelJs.status}`);
    const adminLevelMin = await fetch(BASE + '/js/admin-level.min.js');
    check('Statis: /js/admin-level.min.js tersaji (200)', adminLevelMin.status === 200, `status=${adminLevelMin.status}`);
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('Statis: index.html memuat admin-level.min.js', indexHtml.includes('admin-level.min.js'), 'script tag ada');
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[admin-level-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[admin-level-dom] ERROR:', e); process.exitCode = 1; });
