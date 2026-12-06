// Parlementer — tes DOM Daftar yang Akan Dibenarkan v6.0.20 (jsdom + server sungguhan).
// Membuktikan di UI (bukan cuma API):
//   (1) Halaman #/perbaikan tampil kosong dengan jujur saat daftar kosong
//       (tanpa item contoh/palsu); tautan masuk ada di MENU (grup BANTUAN),
//       di panel CS, dan di #/help; route terdaftar (tidak jatuh ke dashboard).
//   (2) Item bug + fitur tampil dengan nomor antrean (#N), versi
//       (vX.Y.Z / "versi menyusul"), jenis, dan lencana status; urutan
//       berubah saat status diubah (Dikerjakan dulu, lalu Antrean, Selesai).
//   (3) Admin bisa tambah item lewat panel (nomor antrean naik otomatis),
//       ubah status (dropdown), edit (termasuk versi), hapus (nomor tidak
//       dipakai ulang); non-admin 403 di endpoint admin; validasi kind
//       salah / title kosong / versi bukan pola X.Y.Z ditolak.
// Jalankan: node test/fix-queue-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3486);
const DB_PATH = testDbPath('/tmp/parlementer-fix-queue-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.78';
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

  console.log('[fix-queue-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'fix-queue-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'fix-queue-dom-bootstrap' },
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
    check('API /api/world: versi 8.0.78', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarA = makeJar();
    const jarADM = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'fqdom@test.local', password: 'rahasia123', username: 'fq_dom' });
    check('Daftar pemain fq_dom (API)', r.status === 200 && r.data.ok);
    r = await api(jarADM, '/api/auth/register', { email: 'admin@fqdom.local', password: 'rahasia123', username: 'fq_admin', admin_code: 'fix-queue-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    const meADM = (await api(jarADM, '/api/me', undefined, 'GET')).data;
    check('Admin darurat: /api/me mengirim is_admin', meADM.user.is_admin === true, `is_admin=${meADM.user.is_admin}`);

    // --- (1) Daftar kosong: halaman publik jujur, tautan masuk ada ---
    dom = await bootDom(BASE + '/#/dashboard', jarA);
    let { window } = dom;
    let { document } = window;
    check('Pemain login: #app tampil', document.querySelector('#app')?.hidden === false);
    check('MENU: tautan "Yang Dibenarkan" ada di drawer (data-route=perbaikan)',
      !!document.querySelector('[data-route="perbaikan"]'));
    check('Panel CS: tautan "Lihat yang sedang dibenarkan" ada',
      !!document.querySelector('#cs-fix-queue-link'));
    await goto(dom, '#/help');
    const helpText = document.querySelector('#page')?.textContent || '';
    check('#/help: panel "Yang Sedang Dibenarkan" + tombol ke #/perbaikan',
      helpText.includes('YANG SEDANG DIBENARKAN') && !!document.querySelector('[data-goto="#/perbaikan"]'));
    await goto(dom, '#/perbaikan');
    const emptyText = document.querySelector('#page')?.textContent || '';
    check('#/perbaikan: judul "DAFTAR YANG AKAN DIBENARKAN"',
      emptyText.includes('DAFTAR YANG AKAN DIBENARKAN'));
    check('#/perbaikan kosong: "Antrean kosong" (tanpa item palsu)',
      emptyText.includes('Antrean kosong'));
    check('#/perbaikan kosong: tidak ada nomor antrean sama sekali',
      !/#\d+ —/.test(emptyText));

    // --- (2) API admin: 403 non-admin + validasi ---
    r = await api(jarA, '/api/admin/fix-queue', { kind: 'bug', title: 'X' });
    check('Non-admin buat item → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/admin/fix-queue', undefined, 'GET');
    check('Non-admin baca daftar admin → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/admin/fix-queue/1', { status: 'selesai' });
    check('Non-admin ubah item → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/admin/fix-queue/1/delete', {});
    check('Non-admin hapus item → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'ngaco', title: 'X' });
    check('Validasi: kind di luar bug/fitur ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: '' });
    check('Validasi: title kosong ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'x'.repeat(121) });
    check('Validasi: title 121 karakter ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'X', detail: 'y'.repeat(1001) });
    check('Validasi: detail 1001 karakter ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'X', version: '6.0' });
    check('Validasi: versi "6.0" (bukan X.Y.Z) ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'X', version: 'abc' });
    check('Validasi: versi "abc" ditolak (400)', r.status === 400, `status=${r.status}`);

    // --- (3) Admin buat 2 item: nomor naik otomatis, versi opsional ---
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'Chat CS macet', detail: 'Daftar chat di panel tidak bisa di-scroll.' });
    check('Admin buat item bug tanpa versi → queue_no 1', r.status === 200 && r.data.queue_no === 1, `status=${r.status} queue_no=${r.data.queue_no}`);
    const bugId = r.data.id;
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'fitur', title: 'Peta pulau baru', detail: 'Pulau baru di timur.', version: '6.0.21' });
    check('Admin buat item fitur versi 6.0.21 → queue_no 2', r.status === 200 && r.data.queue_no === 2, `status=${r.status} queue_no=${r.data.queue_no}`);
    const fiturId = r.data.id;
    r = await api(jarA, '/api/fix-queue', undefined, 'GET');
    check('GET /api/fix-queue: 2 item, urut nomor antrean menaik',
      r.status === 200 && r.data.items?.length === 2 && r.data.items[0].queue_no === 1 && r.data.items[1].queue_no === 2,
      `n=${r.data.items?.length}`);
    check('Item #1: kind bug, versi null (menyusul)', r.data.items[0].kind === 'bug' && r.data.items[0].version === null);
    check('Item #2: kind fitur, versi 6.0.21', r.data.items[1].kind === 'fitur' && r.data.items[1].version === '6.0.21');

    // --- (4) Halaman publik menampilkan nomor + versi + jenis + status ---
    await goto(dom, '#/perbaikan');
    const pageText = document.querySelector('#page')?.textContent || '';
    check('Publik: "#1 — Chat CS macet" tampil', pageText.includes('#1 — Chat CS macet'));
    check('Publik: "#2 — Peta pulau baru" tampil', pageText.includes('#2 — Peta pulau baru'));
    check('Publik: versi v6.0.21 tampil untuk #2', pageText.includes('v6.0.21'));
    check('Publik: "versi menyusul" tampil untuk #1 (tanpa versi)', pageText.includes('versi menyusul'));
    check('Publik: jenis "🐞 Bug" dan "✨ Penambahan" tampil',
      pageText.includes('🐞 Bug') && pageText.includes('✨ Penambahan'));
    check('Publik: lencana "📋 ANTREAN" tampil', pageText.includes('📋 ANTREAN'));

    // --- (5) Ubah status → urutan berubah (Dikerjakan dulu) ---
    r = await api(jarADM, '/api/admin/fix-queue/' + bugId, { status: 'dikerjakan', version: '6.0.22' });
    check('Admin ubah #1: status dikerjakan + versi 6.0.22', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue/' + fiturId, { status: 'ngaco' });
    check('Validasi ubah: status di luar daftar ditolak (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/fix-queue/999999', { status: 'selesai' });
    check('Ubah item tak dikenal → 404', r.status === 404, `status=${r.status}`);
    await goto(dom, '#/perbaikan');
    const pageText2 = document.querySelector('#page')?.textContent || '';
    check('Publik setelah ubah: #1 di bawah "SEDANG DIKERJAKAN", sebelum "ANTREAN"',
      pageText2.indexOf('SEDANG DIKERJAKAN') < pageText2.indexOf('#1 — Chat CS macet')
      && pageText2.indexOf('#1 — Chat CS macet') < pageText2.indexOf('📋 ANTREAN'),
      `idx=${pageText2.indexOf('#1 — Chat CS macet')}`);
    check('Publik setelah ubah: versi #1 kini v6.0.22', pageText2.includes('v6.0.22'));
    check('Publik setelah ubah: lencana "🔧 DIKERJAKAN" tampil', pageText2.includes('🔧 DIKERJAKAN'));
    dom.window.close(); dom = null;

    // --- (6) Panel admin: tambah lewat form, ubah status, edit, hapus ---
    dom = await bootDom(BASE + '/#/admin/fix-queue', jarADM);
    ({ window } = dom);
    ({ document } = window);
    await sleep(500);
    const adminPage = document.querySelector('#page')?.textContent || '';
    check('Admin #/admin/fix-queue: judul DAFTAR PERBAIKAN', adminPage.includes('DAFTAR PERBAIKAN'));
    check('Admin: form tambah (jenis/judul/detail/versi) ada',
      !!document.querySelector('#fq-kind') && !!document.querySelector('#fq-title')
      && !!document.querySelector('#fq-detail') && !!document.querySelector('#fq-version'));
    check('Admin: daftar menampilkan #1 dan #2', adminPage.includes('#1 — Chat CS macet') && adminPage.includes('#2 — Peta pulau baru'));
    check('Admin: tab "Daftar Perbaikan" ada di panel admin', !!document.querySelector('[data-goto="#/admin/fix-queue"], .tab.active'));
    document.querySelector('#fq-kind').value = 'fitur';
    document.querySelector('#fq-title').value = 'Mode Gelap Otomatis';
    document.querySelector('#fq-detail').value = 'Tema gelap mengikuti jam.';
    document.querySelector('#fq-version').value = '6.0.23';
    document.querySelector('#btn-fq-save').click();
    await sleep(1500);
    const adminPage2 = document.querySelector('#page')?.textContent || '';
    check('Admin form: item baru tampil sebagai #3', adminPage2.includes('#3 — Mode Gelap Otomatis'), adminPage2.slice(0, 200));
    r = await api(jarADM, '/api/admin/fix-queue', undefined, 'GET');
    const item3 = (r.data.items || []).find((i) => i.queue_no === 3);
    check('Admin form: #3 tersimpan (kind fitur, versi 6.0.23)', !!item3 && item3.kind === 'fitur' && item3.version === '6.0.23');
    const sel3 = document.querySelector(`[data-fq-status="${item3.id}"]`);
    check('Admin: dropdown status item #3 ada', !!sel3);
    sel3.value = 'dikerjakan';
    sel3.dispatchEvent(new window.Event('change', { bubbles: true }));
    await sleep(1500);
    r = await api(jarADM, '/api/admin/fix-queue', undefined, 'GET');
    const item3b = (r.data.items || []).find((i) => i.queue_no === 3);
    check('Admin dropdown: status #3 berubah jadi dikerjakan', item3b?.status === 'dikerjakan', `status=${item3b?.status}`);
    const editBtn = document.querySelector(`[data-fq-edit="${item3.id}"]`);
    check('Admin: tombol Edit item #3 ada', !!editBtn);
    editBtn.click();
    await sleep(300);
    check('Admin edit: form terisi judul lama', document.querySelector('#fq-title')?.value === 'Mode Gelap Otomatis');
    check('Admin edit: tombol simpan berubah jadi SIMPAN PERUBAHAN',
      document.querySelector('#btn-fq-save')?.textContent === 'SIMPAN PERUBAHAN');
    document.querySelector('#fq-title').value = 'Mode Gelap Otomatis v2';
    document.querySelector('#btn-fq-save').click();
    await sleep(1500);
    const adminPage3 = document.querySelector('#page')?.textContent || '';
    check('Admin edit: judul baru tampil', adminPage3.includes('#3 — Mode Gelap Otomatis v2'));
    // Hapus #1 (BUKAN nomor tertinggi) — nomornya tidak boleh dipakai
    // ulang: item baru berikutnya harus #4 (MAX+1). Catatan: rumus yang
    // diresepkan brief adalah MAX(queue_no)+1, jadi bila yang dihapus
    // adalah nomor tertinggi saat itu, nomor itu memang dipakai lagi —
    // sama seperti penomoran pengumuman yang bergeser saat dihapus.
    const delBtn = document.querySelector(`[data-fq-del="${bugId}"]`);
    check('Admin: tombol Hapus item #1 ada', !!delBtn);
    delBtn.click();
    await sleep(1500);
    const adminPage4 = document.querySelector('#page')?.textContent || '';
    check('Admin hapus: #1 hilang dari daftar', !adminPage4.includes('#1 — Chat CS macet'));
    r = await api(jarADM, '/api/admin/fix-queue', { kind: 'bug', title: 'Setelah hapus', detail: '' });
    check('Hapus tidak memakai ulang nomor: item baru = #4 (MAX+1)', r.status === 200 && r.data.queue_no === 4, `queue_no=${r.data.queue_no}`);
    r = await api(jarADM, '/api/admin/fix-queue/999999/delete', {});
    check('Hapus item tak dikenal → 404', r.status === 404, `status=${r.status}`);
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[fix-queue-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[fix-queue-dom] ERROR:', e); process.exit(1); });
