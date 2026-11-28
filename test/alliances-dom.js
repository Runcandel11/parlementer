// Parlementer — tes DOM aliansi + treaty web + bank bersama v6.0.0
// (jsdom + server sungguhan). Membuktikan di UI (bukan cuma API):
//   (1) Halaman #/alliances: judul + daftar publik + form dirikan aliansi
//       tampil untuk presiden;
//   (2) Dirikan aliansi lewat UI (nama + tag) → kartu ALIANSIKU muncul,
//       emas presiden berkurang 50;
//   (3) Presiden lain melamar gabung lewat UI → panel lamaran menunggu;
//   (4) Pemimpin menyetujui lamaran dari halaman detail → anggota jadi 2;
//   (5) Usulkan NAP lewat UI → presiden target menerima lewat UI → AKTIF;
//   (6) Iuran bank lewat UI → kas + log transparan tampil; grant lewat UI
//       (pakai nama warga) → kas berkurang + log grant tampil;
//   (7) Anggota keluar lewat UI → anggota tinggal 1.
// Jalankan: node test/alliances-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3478;
const DB_PATH = '/tmp/parlementer-alliances-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.0';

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

  console.log('[alliances-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'alliances-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'alliances-dom-bootstrap' },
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
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar1 = makeJar(); const jar2 = makeJar(); const jar3 = makeJar();
    let r = await api(jar1, '/api/auth/register', { email: 'pres1-dom@test.local', password: 'rahasia123', username: 'pres_dom1' });
    check('Daftar pres_dom1 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar2, '/api/auth/register', { email: 'pres2-dom@test.local', password: 'rahasia123', username: 'pres_dom2' });
    check('Daftar pres_dom2 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar3, '/api/auth/register', { email: 'pres3-dom@test.local', password: 'rahasia123', username: 'pres_dom3' });
    check('Daftar pres_dom3 (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const id1 = (await api(jar1, '/api/me', undefined, 'GET')).data.citizen.id;
    const id2 = (await api(jar2, '/api/me', undefined, 'GET')).data.citizen.id;
    const id3 = (await api(jar3, '/api/me', undefined, 'GET')).data.citizen.id;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET level = 10, gold = 500, home_region_id = 1 WHERE id = ?').run(id1);
      db.prepare('UPDATE citizens SET level = 10, gold = 500, home_region_id = 2 WHERE id = ?').run(id2);
      db.prepare('UPDATE citizens SET level = 10, gold = 500, home_region_id = 3 WHERE id = ?').run(id3);
      db.close();
    }
    r = await api(jar1, '/api/countries', { name: 'Negara Satu', ideology: 'Konservatisme', system: 'presidensial' });
    check('pres_dom1 dirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    const c1 = r.data.countryId;
    r = await api(jar2, '/api/countries', { name: 'Negara Dua', ideology: 'Konservatisme', system: 'presidensial' });
    check('pres_dom2 dirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    const c2 = r.data.countryId;
    r = await api(jar3, '/api/countries', { name: 'Negara Tiga', ideology: 'Konservatisme', system: 'presidensial' });
    check('pres_dom3 dirikan negara (API)', r.status === 200 && !!r.data.countryId, `status=${r.status}`);
    const c3 = r.data.countryId;
    {
      const db = new DatabaseSync(DB_PATH);
      db.prepare("UPDATE country SET name = 'Negara Satu', president_id = ? WHERE id = ?").run(id1, c1);
      db.prepare("UPDATE country SET name = 'Negara Dua', president_id = ? WHERE id = ?").run(id2, c2);
      db.prepare("UPDATE country SET name = 'Negara Tiga', president_id = ? WHERE id = ?").run(id3, c3);
      db.close();
    }

    // --- (1) Halaman aliansi: judul + form dirikan tampil ---
    dom = await bootDom(BASE + '/#/alliances', jar1);
    const { window } = dom;
    const { document } = window;
    const txt = () => document.querySelector('#page')?.textContent || '';
    check('Halaman aliansi: judul ALIANSI & TREATY WEB tampil', txt().includes('ALIANSI & TREATY WEB'));
    check('Halaman aliansi: daftar publik kosong tampil', txt().includes('Belum ada aliansi'));
    check('Halaman aliansi: form DIRIKAN ALIANSI tampil untuk presiden', !!document.querySelector('#ally-name') && !!document.querySelector('#btn-create-ally'));
    check('Halaman aliansi: panel TREATY WEB PUBLIK tampil', txt().includes('TREATY WEB PUBLIK'));

    // --- (2) Dirikan aliansi lewat UI ---
    document.querySelector('#ally-name').value = 'Pakta DOM';
    document.querySelector('#ally-tag').value = 'DOM';
    document.querySelector('#btn-create-ally').click();
    await sleep(1200);
    check('Setelah dirikan: kartu ALIANSIKU tampil', txt().includes('ALIANSIKU') && txt().includes('Pakta DOM'));
    check('Setelah dirikan: daftar publik menampilkan Pakta DOM', txt().includes('Pakta DOM') && txt().includes('DOM'));
    const gold1 = (await api(jar1, '/api/me', undefined, 'GET')).data.citizen.gold;
    check('Setelah dirikan: emas presiden 400 → 350 (100 biaya negara + 50 aliansi)', gold1 === 350, `gold=${gold1}`);
    const alId = (await api(jar1, '/api/alliances', undefined, 'GET')).data.myAlliance.id;

    // --- (3) Presiden lain melamar gabung lewat UI ---
    const dom2 = await bootDom(BASE + '/#/alliances', jar2);
    const doc2 = dom2.window.document;
    const txt2 = () => doc2.querySelector('#page')?.textContent || '';
    check('Presiden lain: tombol LAMAR GABUNG tampil di kartu aliansi', !!doc2.querySelector('[data-ally-join="' + alId + '"]'));
    doc2.querySelector('[data-ally-join="' + alId + '"]').click();
    await sleep(1200);
    check('Setelah lamar: panel LAMARAN / UNDANGAN MENUNGGU tampil', txt2().includes('LAMARAN / UNDANGAN MENUNGGU'));
    check('Setelah lamar: form dirikan hilang (sudah melamar)', !txt2().includes('DIRIKAN ALIANSI'));
    dom2.window.close();

    // --- (4) Pemimpin menyetujui lamaran dari halaman detail ---
    document.querySelector('[data-goto="#/alliances/' + alId + '"]').click();
    await sleep(1200);
    check('Detail: judul aliansi + pemimpin tampil', txt().includes('Pakta DOM') && txt().includes('Negara Satu'));
    check('Detail: lamaran Negara Dua tampil menunggu jawaban', txt().includes('Negara Dua') && txt().includes('Lamaran menunggu jawaban'));
    const approveBtn = document.querySelector('[data-member-respond="' + alId + '|' + c2 + '|yes"]');
    check('Detail: tombol TERIMA lamaran tampil', !!approveBtn);
    approveBtn.click();
    await sleep(1200);
    check('Setelah Setujui: NEGARA ANGGOTA (2)', txt().includes('NEGARA ANGGOTA (2)'), txt().slice(0, 300));
    check('Setelah Setujui: bank bersama tampil untuk anggota', txt().includes('BANK BERSAMA'));

    // --- (5) Usulkan NAP lewat UI, diterima presiden target lewat UI ---
    document.querySelector('#treaty-from').value = 'country:' + c1;
    document.querySelector('#treaty-kind').value = 'nap';
    document.querySelector('#treaty-to').value = 'country:' + c3;
    document.querySelector('#btn-treaty').click();
    await sleep(1200);
    check('Setelah usul NAP: kartu Pakta Non-Agresi tampil (menunggu)', txt().includes('Pakta Non-Agresi') && txt().includes('Menunggu jawaban'));
    const dom3 = await bootDom(BASE + '/#/alliances', jar3);
    const doc3 = dom3.window.document;
    const txt3 = () => doc3.querySelector('#page')?.textContent || '';
    const trId = (await api(jar3, '/api/treaties', undefined, 'GET')).data.treaties[0].id;
    const acceptBtn = doc3.querySelector('[data-treaty-respond="' + trId + '|yes"]');
    check('Presiden target: tombol TERIMA perjanjian tampil', !!acceptBtn);
    acceptBtn.click();
    await sleep(1200);
    check('Setelah terima: NAP tampil AKTIF', txt3().includes('Pakta Non-Agresi') && txt3().includes('AKTIF'));
    dom3.window.close();

    // --- (6) Iuran + grant bank lewat UI (masih di halaman detail) ---
    await sleep(300);
    document.querySelector('#bank-gold').value = '10';
    document.querySelector('#bank-usd').value = '100';
    document.querySelector('#bank-note').value = 'iuran DOM';
    document.querySelector('#btn-contribute').click();
    await sleep(1200);
    check('Setelah iuran: kas tampil 10 emas', txt().includes('Kas: 10 emas'), txt().slice(0, 300));
    check('Setelah iuran: log transparan menampilkan iuran pres_dom1', txt().includes('Iuran') && txt().includes('pres_dom1') && txt().includes('iuran DOM'));
    document.querySelector('#grant-user').value = 'pres_dom2';
    document.querySelector('#grant-gold').value = '5';
    document.querySelector('#grant-note').value = 'bantuan DOM';
    document.querySelector('#btn-grant').click();
    await sleep(1200);
    check('Setelah grant: kas tampil 5 emas', txt().includes('Kas: 5 emas'), txt().slice(0, 300));
    check('Setelah grant: log menampilkan grant ke pres_dom2', txt().includes('Grant') && txt().includes('bantuan DOM'));
    const gold2 = (await api(jar2, '/api/me', undefined, 'GET')).data.citizen.gold;
    check('Setelah grant: emas pres_dom2 bertambah 5 (400 → 405)', gold2 === 405, `gold=${gold2}`);

    // --- (7) Anggota keluar lewat UI ---
    const dom2b = await bootDom(BASE + '/#/alliances/' + alId, jar2);
    const doc2b = dom2b.window.document;
    const txt2b = () => doc2b.querySelector('#page')?.textContent || '';
    check('Anggota: tombol Keluar dari Aliansi tampil', !!doc2b.querySelector('#btn-leave'));
    doc2b.querySelector('#btn-leave').click();
    await sleep(1200);
    check('Setelah keluar: anggota tinggal 1', txt2b().includes('NEGARA ANGGOTA (1)'), txt2b().slice(0, 300));
    dom2b.window.close();
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[alliances-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[alliances-dom] ERROR:', e); process.exit(1); });
