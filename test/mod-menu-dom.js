// Parlementer — tes DOM Menu Moderator v7.0.33 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (a) Moderator melihat grup menu 🛡️ MODERATOR di drawer dengan 5 item
//       (Laporan & Saran, Usulkan Ban, Draf Pengumuman, Usulanku,
//       Daftar Perbaikan); pemain biasa TIDAK melihatnya; admin TIDAK
//       mendapat grup ganda (hanya ADMIN); moderator TIDAK melihat grup
//       CUSTOMER SERVICE.
//   (b) Halaman #/admin/mod-ban merender form + pencarian pemain; usulan
//       ban terkirim ke antrean (bukan eksekusi langsung) dan tampil di
//       #/admin/mod-requests dengan status MENUNGGU ADMIN.
//   (c) #/admin/mod-fix-queue BACA SAJA: item tampil, TANPA form tambah,
//       TANPA dropdown status, TANPA tombol edit/hapus; API moderator
//       200, pemain biasa 403, admin 200.
//   (d) Moderator yang membuka rute admin lain (#/admin/fix-queue,
//       #/admin/cs) dialihkan ke #/admin/inbox; pemain biasa yang
//       membuka #/admin/mod-ban dialihkan ke #/dashboard.
// Jalankan: flock /tmp/parl-test.lock node test/mod-menu-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3498;
const DB_PATH = '/tmp/parlementer-mod-menu-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.33';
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
      };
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

function navGroups(dom) {
  return [...dom.window.document.querySelectorAll('#drawer-nav .nav-group')].map((e) => e.textContent.trim());
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[mod-menu-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'mod-menu-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'mod-menu-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.33', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarADM = makeJar();
    const jarMOD = makeJar();
    const jarA = makeJar();
    let r = await api(jarADM, '/api/auth/register', { email: 'admin@modmenu.local', password: 'rahasia123', username: 'mm_admin', admin_code: 'mod-menu-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    r = await api(jarMOD, '/api/auth/register', { email: 'mod@modmenu.local', password: 'rahasia123', username: 'mod_menu' });
    check('Daftar calon moderator mod_menu (API)', r.status === 200 && r.data.ok);
    r = await api(jarA, '/api/auth/register', { email: 'pemain@modmenu.local', password: 'rahasia123', username: 'pemain_biasa' });
    check('Daftar pemain biasa (API)', r.status === 200 && r.data.ok);
    const jarT = makeJar();
    r = await api(jarT, '/api/auth/register', { email: 'target@modmenu.local', password: 'rahasia123', username: 'target_ban' });
    check('Daftar pemain target_ban (API)', r.status === 200 && r.data.ok);

    // Admin mengangkat mod_menu jadi Moderator.
    r = await api(jarADM, '/api/admin/players?q=mod_menu', undefined, 'GET');
    const modUser = (r.data.players || []).find((p) => p.username === 'mod_menu');
    check('Admin cari mod_menu → dapat user id', !!modUser?.id, `id=${modUser?.id}`);
    r = await api(jarADM, '/api/admin/roles', { user_id: modUser.id, role: 'moderator', grant: true });
    check('Admin grant peran Moderator', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meMOD = (await api(jarMOD, '/api/me', undefined, 'GET')).data;
    check('/api/me moderator: is_moderator true', meMOD.user?.is_moderator === true || meMOD.citizen?.is_moderator === true,
      `user=${meMOD.user?.is_moderator} citizen=${meMOD.citizen?.is_moderator}`);

    // --- API: guard endpoint fix-queue moderator ---
    r = await api(jarA, '/api/mod/fix-queue', undefined, 'GET');
    check('Pemain biasa GET /api/mod/fix-queue → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarMOD, '/api/mod/fix-queue', undefined, 'GET');
    check('Moderator GET /api/mod/fix-queue → 200, daftar kosong', r.status === 200 && Array.isArray(r.data.items) && r.data.items.length === 0, `status=${r.status} n=${r.data.items?.length}`);
    r = await api(jarADM, '/api/mod/fix-queue', undefined, 'GET');
    check('Admin GET /api/mod/fix-queue → 200 (moderatorOrAdmin)', r.status === 200, `status=${r.status}`);
    r = await api(jarA, '/api/mod/request', { type: 'ban', target_user_id: 1, body: 'x' });
    check('Pemain biasa POST /api/mod/request → 403', r.status === 403, `status=${r.status}`);

    // Admin buat 2 item Daftar Perbaikan.
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'Chat CS macet', detail: 'Daftar chat tidak bisa di-scroll.' });
    check('Admin buat item bug #1', r.status === 200 && r.data.queue_no === 1, `queue_no=${r.data.queue_no}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'fitur', title: 'Peta pulau baru', detail: 'Pulau baru di timur.', version: '6.0.21' });
    check('Admin buat item fitur #2 versi 6.0.21', r.status === 200 && r.data.queue_no === 2, `queue_no=${r.data.queue_no}`);
    r = await api(jarMOD, '/api/mod/fix-queue', undefined, 'GET');
    check('Moderator baca fix-queue: 2 item, urut nomor', r.status === 200 && r.data.items?.length === 2 && r.data.items[0].queue_no === 1 && r.data.items[1].queue_no === 2, `n=${r.data.items?.length}`);

    // --- (a) Grup menu per peran ---
    dom = await bootDom(BASE + '/#/dashboard', jarMOD);
    let { window } = dom;
    let { document } = window;
    check('Moderator login: #app tampil', document.querySelector('#app')?.hidden === false);
    const modGroups = navGroups(dom);
    check('Moderator: grup MODERATOR ada di drawer', modGroups.includes('MODERATOR'), `groups=${modGroups.join('|')}`);
    for (const route of ['admin/inbox', 'admin/mod-ban', 'admin/announcements', 'admin/mod-requests', 'admin/mod-fix-queue']) {
      check(`Moderator: menu data-route="${route}" ada`, !!document.querySelector(`#drawer-nav [data-route="${route}"]`));
    }
    check('Moderator: grup CUSTOMER SERVICE TIDAK ada', !modGroups.includes('CUSTOMER SERVICE'));
    check('Moderator: grup ADMIN TIDAK ada (bukan admin)', !modGroups.includes('ADMIN'));
    dom.window.close(); dom = null;

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    ({ window } = dom);
    ({ document } = window);
    const playerGroups = navGroups(dom);
    check('Pemain biasa: grup MODERATOR TIDAK ada', !playerGroups.includes('MODERATOR'), `groups=${playerGroups.join('|')}`);
    check('Pemain biasa: grup ADMIN TIDAK ada', !playerGroups.includes('ADMIN'));
    dom.window.close(); dom = null;

    dom = await bootDom(BASE + '/#/dashboard', jarADM);
    ({ window } = dom);
    ({ document } = window);
    const adminGroups = navGroups(dom);
    check('Admin: grup ADMIN ada', adminGroups.includes('ADMIN'), `groups=${adminGroups.join('|')}`);
    check('Admin: grup MODERATOR TIDAK ganda (hanya ADMIN)', !adminGroups.includes('MODERATOR'));
    dom.window.close(); dom = null;

    // --- (b) Halaman Usulkan Ban + Usulanku (moderator) ---
    dom = await bootDom(BASE + '/#/admin/mod-ban', jarMOD);
    ({ window } = dom);
    ({ document } = window);
    await sleep(500);
    let pageText = document.querySelector('#page')?.textContent || '';
    check('#/admin/mod-ban: judul PANEL MODERATOR', pageText.includes('PANEL MODERATOR'));
    check('#/admin/mod-ban: form cari pemain ada', !!document.querySelector('#mod-ban-q') && !!document.querySelector('#btn-mod-ban-search'));
    check('#/admin/mod-ban: 5 tab moderator tampil', ['Laporan & Saran', 'Usulkan Ban', 'Pengumuman (Draf)', 'Usulanku', 'Daftar Perbaikan'].every((t) => pageText.includes(t)));
    document.querySelector('#mod-ban-q').value = 'target_ban';
    document.querySelector('#btn-mod-ban-search').click();
    await sleep(1500);
    pageText = document.querySelector('#page')?.textContent || '';
    check('Cari "target_ban": hasil menampilkan target_ban', pageText.includes('target_ban'));
    const reasonInput = document.querySelector('.mod-ban-reason');
    check('Cari: input alasan ban ada', !!reasonInput);
    const proposeBtn = document.querySelector('[data-ban-propose]');
    check('Cari: tombol Ajukan Usulan Ban ada', !!proposeBtn);
    reasonInput.value = 'Spam di chat global.';
    proposeBtn.click();
    await sleep(1500);
    r = await api(jarMOD, '/api/mod/requests', undefined, 'GET');
    const banReq = (r.data.requests || []).find((x) => x.type === 'ban');
    check('Usulan ban masuk antrean (pending, target target_ban)',
      !!banReq && banReq.status === 'pending' && banReq.target_name === 'target_ban',
      `n=${r.data.requests?.length} status=${banReq?.status}`);
    r = await api(jarADM, '/api/admin/mod-requests?status=pending', undefined, 'GET');
    check('Admin melihat usulan ban di antrean', (r.data.requests || []).some((x) => x.type === 'ban' && x.target_name === 'target_ban'));

    await goto(dom, '#/admin/mod-requests');
    pageText = document.querySelector('#page')?.textContent || '';
    check('#/admin/mod-requests: judul USULANKU', pageText.includes('USULANKU'));
    check('#/admin/mod-requests: usulan ban target_ban tampil', pageText.includes('Ban target_ban'));
    check('#/admin/mod-requests: status MENUNGGU ADMIN tampil', pageText.includes('MENUNGGU ADMIN'));

    // --- (c) Daftar Perbaikan BACA SAJA (moderator) ---
    await goto(dom, '#/admin/mod-fix-queue');
    pageText = document.querySelector('#page')?.textContent || '';
    check('#/admin/mod-fix-queue: judul DAFTAR PERBAIKAN', pageText.includes('DAFTAR PERBAIKAN'));
    check('Mod fix-queue: #1 dan #2 tampil', pageText.includes('#1 — Chat CS macet') && pageText.includes('#2 — Peta pulau baru'));
    check('Mod fix-queue: versi v6.0.21 tampil untuk #2', pageText.includes('v6.0.21'));
    check('Mod fix-queue: TIDAK ada form tambah', !document.querySelector('#fq-kind') && !document.querySelector('#fq-title') && !document.querySelector('#fq-detail') && !document.querySelector('#fq-version') && !document.querySelector('#btn-fq-save'));
    check('Mod fix-queue: TIDAK ada dropdown status', !document.querySelector('[data-fq-status]'));
    check('Mod fix-queue: TIDAK ada tombol edit/hapus', !document.querySelector('[data-fq-edit]') && !document.querySelector('[data-fq-del]'));

    // --- (d) Redirect rute admin untuk moderator ---
    await goto(dom, '#/admin/fix-queue');
    await sleep(500);
    dom.window.route();
    await sleep(800);
    check('Moderator buka #/admin/fix-queue → dialihkan ke #/admin/inbox', dom.window.location.hash === '#/admin/inbox', `hash=${dom.window.location.hash}`);
    await goto(dom, '#/admin/cs');
    await sleep(500);
    dom.window.route();
    await sleep(800);
    check('Moderator buka #/admin/cs → dialihkan ke #/admin/inbox', dom.window.location.hash === '#/admin/inbox', `hash=${dom.window.location.hash}`);
    // Tab di kotak masuk moderator kini lengkap (5 tab).
    await goto(dom, '#/admin/inbox');
    pageText = document.querySelector('#page')?.textContent || '';
    check('Moderator inbox: panel USULKAN BAN tetap tampil', pageText.includes('USULKAN BAN'));
    check('Moderator inbox: tab Usulanku + Daftar Perbaikan tampil', pageText.includes('Usulanku') && pageText.includes('Daftar Perbaikan'));
    dom.window.close(); dom = null;

    // --- (d2) Pemain biasa tidak bisa buka halaman moderator ---
    dom = await bootDom(BASE + '/#/admin/mod-ban', jarA);
    ({ window } = dom);
    ({ document } = window);
    await sleep(500);
    dom.window.route();
    await sleep(800);
    check('Pemain biasa buka #/admin/mod-ban → dialihkan ke #/dashboard', dom.window.location.hash === '#/dashboard', `hash=${dom.window.location.hash}`);
    check('Pemain biasa: form usulan ban TIDAK tampil', !document.querySelector('#mod-ban-q'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[mod-menu-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[mod-menu-dom] ERROR:', e); process.exit(1); });
