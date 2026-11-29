// Parlementer — tes DOM Teman & Sosial v6.0.5 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Profil sendiri: panel 👥 TEMAN tampil (awal: "Belum ada teman")
//       + input tambah teman;
//   (2) Kirim permintaan dari UI (input nama + tombol Tambah) → panel
//       "Menunggu jawaban" berisi nama yang diminta + tombol Batalkan;
//   (3) Profil penerima: permintaan masuk tampil + tombol Terima/Tolak;
//   (4) Setelah Terima: kedua profil menampilkan teman + indikator
//       ● Online + tombol 💬 DM (data-goto #/messages/<id>);
//   (5) Klik DM: hash pindah ke #/messages/<id>;
//   (6) Profil teman (dari sudut penerima): tombol "Hapus Teman" tampil.
// Jalankan: node test/friends-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3474);
const DB_PATH = testDbPath('/tmp/parlementer-friends-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.32';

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
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.confirm = () => true;
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[friends-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'friends-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'friends-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domB = null;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) { process.exitCode = 1; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.26', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar(); const jarB = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'teman-a-dom@test.local', password: 'rahasia123', username: 'teman_a_dom' });
    check('Daftar teman_a_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'teman-b-dom@test.local', password: 'rahasia123', username: 'teman_b_dom' });
    check('Daftar teman_b_dom (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const idA = (await api(jarA, '/api/me', undefined, 'GET')).data.citizen.id;
    const idB = (await api(jarB, '/api/me', undefined, 'GET')).data.citizen.id;

    // --- (1) Profil sendiri A: panel TEMAN tampil, masih kosong ---
    dom = await bootDom(BASE + '/#/profile', jarA);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    check('Profil A: panel 👥 TEMAN tampil', !!document.querySelector('#friends-panel') && txt().includes('TEMAN (0)'), txt().slice(0, 200));
    check('Profil A: teks "Belum ada teman" tampil', txt().includes('Belum ada teman'));
    check('Profil A: input tambah teman tampil', !!document.querySelector('#friend-add-input'));

    // --- (2) A kirim permintaan ke B lewat UI ---
    document.querySelector('#friend-add-input').value = 'teman_b_dom';
    document.querySelector('#btn-friend-add-by-name').click();
    await sleep(1200);
    check('Setelah kirim: panel "Menunggu jawaban (1)" tampil', txt().includes('Menunggu jawaban (1)') && txt().includes('teman_b_dom'), txt().slice(0, 300));
    check('Setelah kirim: tombol Batalkan tampil', !!document.querySelector('[data-friend-cancel="teman_b_dom"]'));

    // --- (3) Profil B: permintaan masuk + tombol Terima ---
    domB = await bootDom(BASE + '/#/profile', jarB);
    const docB = domB.window.document;
    const txtB = () => docB.querySelector('#page')?.textContent || '';
    check('Profil B: "Permintaan masuk (1)" tampil', txtB().includes('Permintaan masuk (1)') && txtB().includes('teman_a_dom'), txtB().slice(0, 300));
    check('Profil B: tombol Terima tampil', !!docB.querySelector('[data-friend-accept="teman_a_dom"]'));

    // --- (4) B terima → kedua profil menampilkan teman + Online + DM ---
    docB.querySelector('[data-friend-accept="teman_a_dom"]').click();
    await sleep(1200);
    check('Setelah Terima: B melihat teman_a_dom di daftar teman', txtB().includes('TEMAN (1)') && txtB().includes('teman_a_dom'), txtB().slice(0, 300));
    check('Setelah Terima: B melihat indikator ● Online untuk teman_a_dom', txtB().includes('Online'), txtB().slice(0, 300));
    check('Setelah Terima: B melihat tombol 💬 DM ke teman_a_dom', !!docB.querySelector(`[data-goto="#/messages/${idA}"]`));
    // A muat ulang profil (DOM baru — klik data-goto ke hash yang sama
    // tidak me-re-route) → melihat B sebagai teman + Online + DM.
    dom.window.close();
    dom = await bootDom(BASE + '/#/profile', jarA);
    const documentA = dom.window.document;
    const txtA = () => documentA.querySelector('#page')?.textContent || '';
    check('Setelah Terima: A melihat teman_b_dom di daftar teman', txtA().includes('TEMAN (1)') && txtA().includes('teman_b_dom'), txtA().slice(0, 300));
    check('Setelah Terima: A melihat tombol 💬 DM ke teman_b_dom', !!documentA.querySelector(`[data-goto="#/messages/${idB}"]`));

    // --- (5) Klik DM di profil B → hash #/messages/<idA> ---
    docB.querySelector(`[data-goto="#/messages/${idA}"]`).click();
    await sleep(900);
    check('Klik DM: hash pindah ke #/messages/<idA>', domB.window.location.hash === '#/messages/' + idA, domB.window.location.hash);

    // --- (6) B buka profil A → tombol Hapus Teman tampil ---
    domB.window.location.hash = '#/profile/teman_a_dom';
    domB.window.dispatchEvent(new domB.window.Event('hashchange'));
    await sleep(1200);
    check('Profil teman (B melihat A): tombol Hapus Teman tampil', !!docB.querySelector('[data-friend-remove="teman_a_dom"]'), txtB().slice(0, 300));
    check('Profil teman (B melihat A): tombol Chat tampil', !!docB.querySelector(`[data-goto="#/messages/${idA}"]`));
  } finally {
    if (dom) dom.window.close();
    if (domB) domB.window.close();
    stop();
  }
  console.log(`\n[friends-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[friends-dom] ERROR:', e); process.exit(1); });
