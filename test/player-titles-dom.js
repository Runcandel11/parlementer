// Parlementer — tes DOM Gelar Pemain v6.0.26 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Admin memberi gelar lewat panel admin (preset + teks bebas) dan
//       menghapusnya; non-admin 403; validasi kosong / 31 karakter / < >
//       ditolak (400) — gelar tidak bisa jadi celah XSS.
//   (2) Name tag tampil di samping nama: HUD, profil, leaderboard #/stats,
//       chat global, daftar teman, dan DM.
//   (3) Gelar dengan karakter khusus (mis. &) dirender sebagai teks biasa
//       (escaped), tanpa elemen/script yang dieksekusi.
// Jalankan: node test/player-titles-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3488);
const DB_PATH = testDbPath('/tmp/parlementer-player-titles-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.12';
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[player-titles-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'player-titles-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'player-titles-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.12', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarP = makeJar();
    const jarADM = makeJar();
    let r = await api(jarP, '/api/auth/register', { email: 'ptdom@test.local', password: 'rahasia123', username: 'pt_dom' });
    check('Daftar pemain pt_dom (API)', r.status === 200 && r.data.ok);
    r = await api(jarADM, '/api/auth/register', { email: 'admin@ptdom.local', password: 'rahasia123', username: 'pt_admin', admin_code: 'player-titles-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    const meADM = (await api(jarADM, '/api/me', undefined, 'GET')).data;
    check('Admin darurat: /api/me mengirim is_admin', meADM.user.is_admin === true, `is_admin=${meADM.user.is_admin}`);
    const meP0 = (await api(jarP, '/api/me', undefined, 'GET')).data;
    const pUserId = meP0.user.id;
    const pCitizenId = meP0.citizen.id;
    const admCitizenId = meADM.citizen.id;
    check('Pemain baru tanpa gelar (title null)', meP0.citizen.title === null, `title=${meP0.citizen.title}`);

    // --- (1) API admin: 403 non-admin + validasi ---
    r = await api(jarP, '/api/admin/title', { user_id: pUserId, title: 'Sultan 1' });
    check('Non-admin beri gelar → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarP, '/api/admin/title/remove', { user_id: pUserId });
    check('Non-admin hapus gelar → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/title', { user_id: pUserId, title: '' });
    check('Validasi: gelar kosong → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/title', { user_id: pUserId, title: 'x'.repeat(31) });
    check('Validasi: gelar 31 karakter → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/title', { user_id: pUserId, title: '<img src=x onerror=alert(1)>' });
    check('Validasi: gelar berisi < > ditolak → 400', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/title', { user_id: 999999, title: 'Sultan 1' });
    check('Beri gelar ke pemain tak dikenal → 404', r.status === 404, `status=${r.status}`);

    // --- (2) Admin beri gelar "Sultan 1" lewat API; payload membawa gelar ---
    r = await api(jarADM, '/api/admin/title', { user_id: pUserId, title: 'Sultan 1' });
    check('Admin beri gelar "Sultan 1"', r.status === 200 && r.data.title === 'Sultan 1', `status=${r.status} title=${r.data.title}`);
    r = await api(jarP, '/api/profile/pt_dom', undefined, 'GET');
    check('Profil membawa gelar', r.status === 200 && r.data.profile?.title === 'Sultan 1', `title=${r.data.profile?.title}`);
    r = await api(jarP, '/api/me', undefined, 'GET');
    check('/api/me membawa gelar', r.data.citizen.title === 'Sultan 1', `title=${r.data.citizen.title}`);

    // --- (3) UI pemain: HUD + profil + leaderboard + chat ---
    dom = await bootDom(BASE + '/#/dashboard', jarP);
    let { window } = dom;
    let { document } = window;
    check('Pemain login: #app tampil', document.querySelector('#app')?.hidden === false);
    const hudTag = [...document.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Sultan 1');
    check('HUD: name tag "Sultan 1" tampil di samping nama', !!hudTag);
    await goto(dom, '#/profile');
    const profTag = [...document.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Sultan 1');
    check('Profil: name tag tampil di hero profil', !!profTag);
    check('Profil: pemain tanpa gelar lain tidak menampilkan tag kosong', ![...document.querySelectorAll('.title-tag')].some((el) => el.textContent.trim() === ''));
    await goto(dom, '#/stats');
    const statsText = document.querySelector('#page')?.textContent || '';
    const statsTag = [...document.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Sultan 1');
    check('Leaderboard #/stats: name tag tampil di samping pt_dom', !!statsTag, statsText.slice(0, 80));
    r = await api(jarP, '/api/chat/global', { content: 'Halo, aku Sultan 1!' });
    check('P kirim pesan global (API)', r.status === 200 && !!r.data.messageId, `status=${r.status}`);
    await goto(dom, '#/chat');
    const chatTag = [...document.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Sultan 1');
    check('Chat global: name tag tampil di samping nama pengirim', !!chatTag);

    // --- (4) Daftar teman + DM membawa gelar ---
    r = await api(jarADM, '/api/admin/title', { user_id: meADM.user.id, title: 'Pendiri' });
    check('Admin beri gelar "Pendiri" ke dirinya sendiri', r.status === 200 && r.data.title === 'Pendiri', `title=${r.data.title}`);
    r = await api(jarP, '/api/friends/request', { username: 'pt_admin' });
    check('P kirim permintaan teman ke admin', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarADM, '/api/friends/accept', { username: 'pt_dom' });
    check('Admin terima permintaan teman P', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarP, '/api/friends', undefined, 'GET');
    check('API /api/friends: teman membawa gelar', (r.data.friends || []).some((f) => f.username === 'pt_admin' && f.title === 'Pendiri'), `friends=${JSON.stringify(r.data.friends)}`);
    await goto(dom, '#/profile');
    const frPanel = document.querySelector('#friends-panel');
    const frTag = frPanel ? [...frPanel.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Pendiri') : null;
    check('Daftar teman di profil: name tag "Pendiri" tampil', !!frTag);
    r = await api(jarP, '/api/dms/' + admCitizenId, { content: 'Salam dari Sultan 1' });
    check('P kirim DM ke admin', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/dms', undefined, 'GET');
    const convP = (r.data.conversations || []).find((c) => c.other_name === 'pt_dom');
    check('API /api/dms admin: lawan bicara membawa gelar', !!convP && convP.other_title === 'Sultan 1', `other_title=${convP?.other_title}`);
    await goto(dom, '#/messages/' + admCitizenId);
    const dmTag = [...document.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Sultan 1');
    check('DM: name tag tampil di samping nama pengirim', !!dmTag);
    dom.window.close(); dom = null;

    // --- (5) Panel admin: form gelar + preset + hapus (UI sungguhan) ---
    dom = await bootDom(BASE + '/#/admin/pt_dom', jarADM);
    ({ window } = dom);
    ({ document } = window);
    await sleep(500);
    const card = document.querySelector('[data-player]');
    check('Panel admin: kartu pemain pt_dom terbuka', !!card);
    const cardTxt = card?.textContent || '';
    check('Panel admin: baris "Gelar" menampilkan "Sultan 1"', cardTxt.includes('Gelar') && cardTxt.includes('Sultan 1'));
    const presetSel = document.querySelector('.adm-title-preset');
    check('Panel admin: select preset gelar ada', !!presetSel);
    check('Panel admin: preset berisi Sultan 1/2/3 + Pendiri + Legenda + Veteran',
      !!presetSel && ['Sultan 1', 'Sultan 2', 'Sultan 3', 'Pendiri', 'Legenda', 'Veteran'].every((t) => [...presetSel.options].some((o) => o.value === t)));
    const titleInput = document.querySelector('.adm-title');
    check('Panel admin: input teks bebas gelar ada (maxlength 30)', !!titleInput && titleInput.maxLength === 30);
    const setBtn = document.querySelector('[data-act="title-set"]');
    check('Panel admin: tombol "Beri Gelar" ada', !!setBtn);
    if (presetSel && titleInput && setBtn) {
      presetSel.value = 'Sultan 2';
      titleInput.value = '';
      setBtn.click();
      await sleep(1500);
      r = await api(jarP, '/api/profile/pt_dom', undefined, 'GET');
      check('UI preset: gelar berubah jadi "Sultan 2"', r.data.profile?.title === 'Sultan 2', `title=${r.data.profile?.title}`);
    }
    // Teks bebas dengan karakter khusus — harus dirender sebagai teks (escaped).
    const presetSel2 = document.querySelector('.adm-title-preset');
    const titleInput2 = document.querySelector('.adm-title');
    const setBtn2 = document.querySelector('[data-act="title-set"]');
    if (presetSel2 && titleInput2 && setBtn2) {
      presetSel2.value = '';
      titleInput2.value = 'Sultan & Raja';
      setBtn2.click();
      await sleep(1500);
      r = await api(jarP, '/api/profile/pt_dom', undefined, 'GET');
      check('UI teks bebas: gelar "Sultan & Raja" tersimpan', r.data.profile?.title === 'Sultan & Raja', `title=${r.data.profile?.title}`);
    }
    await goto(dom, '#/profile/pt_dom');
    const escTag = [...document.querySelectorAll('.title-tag')].find((el) => el.textContent === 'Sultan & Raja');
    check('XSS: gelar "&" dirender sebagai teks biasa (textContent utuh)', !!escTag);
    check('XSS: tag gelar tidak mengandung elemen HTML (innerHTML ter-escape)',
      !!escTag && escTag.innerHTML === 'Sultan &amp; Raja', escTag?.innerHTML || '');
    check('XSS: tidak ada elemen img/script di dalam tag gelar',
      !!escTag && !escTag.querySelector('img, script'));
    // Hapus gelar lewat UI.
    await goto(dom, '#/admin/pt_dom');
    await sleep(800);
    const rmBtn = document.querySelector('[data-act="title-remove"]');
    check('Panel admin: tombol "Hapus Gelar" ada saat pemain bergelar', !!rmBtn);
    if (rmBtn) {
      rmBtn.click();
      await sleep(1500);
      r = await api(jarP, '/api/profile/pt_dom', undefined, 'GET');
      check('UI hapus: gelar kembali null', r.data.profile?.title === null, `title=${r.data.profile?.title}`);
    }
    dom.window.close(); dom = null;

    // --- (6) Non-admin tidak melihat form gelar ---
    dom = await bootDom(BASE + '/#/admin', jarP);
    ({ window } = dom);
    ({ document } = window);
    await sleep(500);
    check('Non-admin #/admin: form gelar tidak tampil', !document.querySelector('.adm-title-preset') && !document.querySelector('[data-act="title-set"]'));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[player-titles-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[player-titles-dom] ERROR:', e); process.exit(1); });
