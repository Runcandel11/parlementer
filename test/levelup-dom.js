// Parlementer — tes DOM perayaan naik level (v6.0.9, poles Lane 13).
// Membuktikan (di jsdom + server sungguhan):
//   (1) CSS: #levelup-overlay fixed full-screen (z-index 95, di atas
//       toast 90) + .levelup-card + .levelup-num besar + keyframes
//       levelupPop + levelupConfettiFall + levelupGlow + siklus
//       nth-child konfeti (warna 8, bentuk 5, durasi 7, jeda 11) +
//       blok prefers-reduced-motion;
//   (2) Render awal: #hud-lv '1' dan TIDAK ada overlay (perayaan hanya
//       saat level NAIK, bukan saat pertama tampil);
//   (3) Naik level sungguhan (XP 70 + klaim pasokan +40 XP → 110 XP =
//       level 2): overlay muncul + .levelup-num 'LEVEL 2' + #hud-lv '2'
//       + 24 potong konfeti;
//   (4) Overlay menutup saat diketuk; perayaan kedua saat overlay masih
//       terbuka hanya memperbarui angka (tidak menumpuk overlay);
//       overlay menutup sendiri setelah ~3 detik;
//   (5) refreshMe saat level tidak berubah TIDAK memunculkan overlay;
//   (6) prefers-reduced-motion: overlay tetap muncul + level benar,
//       tapi NOL potong konfeti.
// Catatan jujur: jsdom tidak menjalankan animasi CSS sungguhan, jadi
// "pop + konfeti jatuh" dibuktikan lewat class/keyframes CSS + elemen
// yang ditambah/dihapus JS; periksa visual akhir tetap di browser.
// Jalankan: node test/levelup-dom.js  (atau: npm run test:levelup)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3481);
const DB_PATH = testDbPath('/tmp/parlementer-levelup-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.47';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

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

// Set XP warga langsung di SQLite (level 1 → 2 butuh 100 XP; klaim
// pasokan memberi +40 XP, jadi XP 70 + klaim = 110 XP = naik level).
function setXp(username, xp) {
  const db = new DatabaseSync(DB_PATH);
  try {
    const row = db.prepare('SELECT c.id AS id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?').get(username);
    if (!row) return false;
    db.prepare('UPDATE citizens SET xp = ? WHERE id = ?').run(xp, row.id);
    return true;
  } finally { db.close(); }
}

async function bootDom(url, jarFetchFn, stubReducedMotion = false) {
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
      if (stubReducedMotion) {
        window.matchMedia = (q) => ({
          matches: String(q).includes('prefers-reduced-motion'),
          media: q, addListener() {}, removeListener() {},
          addEventListener() {}, removeEventListener() {},
        });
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

// Polling kecil: overlay muncul setelah refreshMe pasca-klaim — tunggu
// sampai kondisi benar (maks 3 detik).
async function waitFor(fn, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await sleep(100);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[levelup-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'levelup-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domReduced = null;
  try {
    await sleep(1200);

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.47', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) CSS disajikan + aturan perayaan naik level ada.
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('CSS: #levelup-overlay fixed full-screen, z-index 95',
      /#levelup-overlay\s*\{[^}]*position:\s*fixed[^}]*z-index:\s*95/.test(css));
    check('CSS: .levelup-card + .levelup-num ada',
      css.includes('.levelup-card {') && css.includes('.levelup-num {'));
    check('CSS: keyframes levelupPop ada', css.includes('@keyframes levelupPop'));
    check('CSS: keyframes levelupConfettiFall ada', css.includes('@keyframes levelupConfettiFall'));
    check('CSS: keyframes levelupGlow ada', css.includes('@keyframes levelupGlow'));
    check('CSS: siklus nth-child konfeti (warna/bentuk/durasi/jeda)',
      css.includes('.levelup-confetti i:nth-child(8n+1)') && css.includes('.levelup-confetti i:nth-child(5n+1)')
      && css.includes('.levelup-confetti i:nth-child(7n+1)') && css.includes('.levelup-confetti i:nth-child(11n+1)'));
    check('CSS: blok prefers-reduced-motion mematikan animasi level-up',
      css.includes('@media (prefers-reduced-motion: reduce)') && /#levelup-overlay[^{]*\{[^}]*animation:\s*none/.test(css));

    // --- (2) Warga baru, boot dashboard: level 1, tanpa overlay.
    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domLevel@test.local', password: 'rahasia123', username: 'warga_level' });
    check('Daftar warga_level (API)', r.status === 200 && r.data.ok);
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const doc = dom.window.document;
    const lvEl = () => doc.querySelector('#hud-lv');
    const overlay = () => doc.querySelector('#levelup-overlay');
    check('HUD: level awal warga baru 1', (lvEl()?.textContent || '') === '1', lvEl()?.textContent);
    check('HUD: render awal TIDAK memunculkan overlay naik level', !overlay());

    // --- (3) Naik level sungguhan: XP 70 + klaim pasokan (+40 XP).
    check('Set XP warga ke 70 via DB (100 XP = level 2)', setXp('warga_level', 70));
    const crate = doc.querySelector('#btn-crate');
    check('HUD: tombol peti pasokan #btn-crate ada', !!crate);
    crate.click();
    const overlaySeen = await waitFor(() => !!overlay() && (lvEl()?.textContent || '') === '2');
    check('Klaim: #hud-lv langsung 2 (level naik, sinkron)',
      (lvEl()?.textContent || '') === '2', lvEl()?.textContent);
    check('Klaim: overlay naik level muncul', !!overlay());
    check('Klaim: angka overlay "LEVEL 2"',
      (overlay()?.querySelector('.levelup-num')?.textContent || '') === 'LEVEL 2',
      overlay()?.querySelector('.levelup-num')?.textContent || '(tidak ada)');
    check('Klaim: judul overlay "🎉 NAIK LEVEL!"',
      (overlay()?.querySelector('.levelup-title')?.textContent || '').includes('NAIK LEVEL'));
    check('Klaim: 24 potong konfeti di overlay',
      overlay()?.querySelectorAll('.levelup-confetti i').length === 24,
      String(overlay()?.querySelectorAll('.levelup-confetti i').length || 0));
    check('Klaim: overlay role=dialog + tombol Lanjutkan ada',
      overlay()?.getAttribute('role') === 'dialog' && !!overlay()?.querySelector('.levelup-btn'));
    void overlaySeen;

    // --- (4) Tutup saat diketuk; perayaan ganda tidak menumpuk.
    overlay().click();
    await sleep(200);
    check('Ketuk overlay: overlay menutup', !overlay());
    dom.window.celebrateLevelUp(3);
    dom.window.celebrateLevelUp(3);
    await sleep(200);
    check('Perayaan ganda: tetap SATU overlay (tidak menumpuk)',
      doc.querySelectorAll('#levelup-overlay').length === 1);
    check('Perayaan ganda: angka diperbarui ke LEVEL 3',
      (overlay()?.querySelector('.levelup-num')?.textContent || '') === 'LEVEL 3');
    await sleep(3400);
    check('Overlay menutup sendiri setelah ~3 detik', !overlay());

    // --- (5) refreshMe saat level tidak berubah: tanpa overlay.
    await dom.window.refreshMe();
    await sleep(400);
    check('Level tidak berubah: refreshMe TIDAK memunculkan overlay', !overlay());

    // --- (6) prefers-reduced-motion: overlay muncul, tanpa konfeti.
    const jar2 = makeJar();
    const r2 = await api(jar2, '/api/auth/register', { email: 'domLevel2@test.local', password: 'rahasia123', username: 'warga_level2' });
    check('Daftar warga_level2 (API)', r2.status === 200 && r2.data.ok);
    domReduced = await bootDom(BASE + '/#/dashboard', jar2, true);
    const doc2 = domReduced.window.document;
    const lvEl2 = () => doc2.querySelector('#hud-lv');
    const overlay2 = () => doc2.querySelector('#levelup-overlay');
    check('Reduced-motion: level awal 1', (lvEl2()?.textContent || '') === '1', lvEl2()?.textContent);
    check('Reduced-motion: set XP warga ke 70 via DB', setXp('warga_level2', 70));
    doc2.querySelector('#btn-crate').click();
    const overlay2Seen = await waitFor(() => !!overlay2() && (lvEl2()?.textContent || '') === '2');
    check('Reduced-motion: overlay tetap muncul + level 2',
      !!overlay2() && (lvEl2()?.textContent || '') === '2', lvEl2()?.textContent);
    check('Reduced-motion: NOL potong konfeti',
      overlay2()?.querySelectorAll('.levelup-confetti i').length === 0,
      String(overlay2()?.querySelectorAll('.levelup-confetti i').length || 0));
    void overlay2Seen;
  } finally {
    if (dom) dom.window.close();
    if (domReduced) domReduced.window.close();
    stop();
  }
  console.log(`\n[levelup-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
