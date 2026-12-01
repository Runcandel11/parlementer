// Parlementer — tes DOM tab Pengumuman di Notifikasi (saran Vincent,
// v7.0.49; jsdom + server sungguhan):
//   (1) Tab "Pengumuman" ada di #notif-tabs dengan angka = pengumuman
//       BELUM dibaca (bukan total).
//   (2) Panel lama #notif-announcements sudah TIDAK ada — pengumuman
//       kini hanya tampil lewat tab (tidak duplikat di halaman).
//   (3) Klik tab Pengumuman → daftar pengumuman tampil di #notif-list
//       (judul + isi + tombol "Tandai Dibaca").
//   (4) Klik "Tandai Dibaca" → pengumuman jadi "Dibaca", angka tab 0.
//   (5) Tab lain (Terbaru) tetap menampilkan notifikasi pribadi.
// Jalankan: flock /tmp/parl-test.lock node test/notif-pengumuman-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3543;
const DB_PATH = '/tmp/parlementer-notif-pengumuman-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.49';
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

async function waitFor(fn, label, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch {}
    await sleep(200);
  }
  return false;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[notif-pengumuman-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'notif-pengumuman-test-secret', ADMIN_BOOTSTRAP_CODE: 'notif-pengumuman-bootstrap' },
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

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'notifpeng@test.local', password: 'rahasia123', username: 'notif_peng' });
    check('Daftar pemain notif_peng (API)', r.status === 200 && r.data.ok);
    const me0 = (await api(jar, '/api/me', undefined, 'GET')).data;
    const cid = me0.citizen?.id;
    check('Pemain terdaftar (citizen id ada)', !!cid, `citizen_id=${cid}`);
    {
      // Tutorial dimatikan supaya modal tidak mengganggu klik.
      // Pengumuman tes diterbitkan SETELAH akun dibuat (created_at > joined)
      // supaya statusnya BELUM dibaca; satu notifikasi pribadi disisipkan
      // untuk tab Terbaru.
      const db = new DatabaseSync(DB_PATH);
      db.prepare('UPDATE citizens SET tutorial_done = 1 WHERE id = ?').run(cid);
      const now = Date.now();
      db.prepare('INSERT INTO announcements (title, body, created_at, created_by) VALUES (?, ?, ?, NULL)')
        .run('Update Tes Pengumuman', 'Isi pengumuman tes untuk tab baru.', now);
      db.prepare('INSERT INTO notifications (citizen_id, category, title, content, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)')
        .run(cid, 'SISTEM', 'Notifikasi Tes', 'Isi notifikasi pribadi tes.', now);
      db.close();
    }
    const annApi = (await api(jar, '/api/announcements', undefined, 'GET')).data;
    check('API: 1 pengumuman belum dibaca', annApi.unreadCount === 1, `unreadCount=${annApi.unreadCount}`);

    dom = await bootDom(BASE + '/#/notifications', jar);
    const { window } = dom;
    const { document } = window;
    const loaded = await waitFor(() => document.querySelector('#notif-tabs [data-ntab="pengumuman"]'), 'halaman notifikasi termuat');
    check('Halaman Notifikasi termuat (tab Pengumuman ada)', loaded);
    if (!loaded) { process.exitCode = 1; return; }

    const tabBtn = document.querySelector('#notif-tabs [data-ntab="pengumuman"]');
    check('Tab "Pengumuman" ada di #notif-tabs', !!tabBtn);
    check('Tab Pengumuman: angka = 1 belum dibaca', /Pengumuman\s*\(1\)/.test(tabBtn?.textContent || ''), `label=${(tabBtn?.textContent || '').trim()}`);
    check('Panel lama #notif-announcements SUDAH TIDAK ADA (pindah ke tab)', !document.querySelector('#notif-announcements'));
    const listBefore = document.querySelector('#notif-list')?.textContent || '';
    check('Tab default Terbaru: daftar TIDAK menampilkan pengumuman', !listBefore.includes('Update Tes Pengumuman'), `list=${listBefore.slice(0, 60)}`);
    check('Tab default Terbaru: notifikasi pribadi tampil', listBefore.includes('Notifikasi Tes'));

    // --- (3) Klik tab Pengumuman ---
    tabBtn.click();
    await sleep(300);
    const listAfter = document.querySelector('#notif-list')?.textContent || '';
    check('Klik tab Pengumuman: judul pengumuman tampil', listAfter.includes('Update Tes Pengumuman'));
    check('Klik tab Pengumuman: isi pengumuman tampil', listAfter.includes('Isi pengumuman tes untuk tab baru.'));
    check('Klik tab Pengumuman: tab jadi aktif', document.querySelector('#notif-tabs [data-ntab="pengumuman"]')?.classList.contains('active'));
    const readBtn = document.querySelector('#notif-list [data-ann-read]');
    check('Klik tab Pengumuman: tombol "Tandai Dibaca" ada', !!readBtn);

    // --- (4) Tandai dibaca ---
    if (readBtn) {
      readBtn.click();
      const marked = await waitFor(() => {
        const t = document.querySelector('#notif-list')?.textContent || '';
        return t.includes('Dibaca') && !document.querySelector('#notif-list [data-ann-read]');
      }, 'pengumuman jadi Dibaca');
      check('Klik "Tandai Dibaca": status jadi "Dibaca"', marked);
      const tabAfter = document.querySelector('#notif-tabs [data-ntab="pengumuman"]')?.textContent || '';
      check('Sesudah dibaca: angka tab Pengumuman jadi 0', /Pengumuman\s*\(0\)/.test(tabAfter), `label=${tabAfter.trim()}`);
    }

    // --- (5) Kembali ke tab Terbaru ---
    const newestBtn = document.querySelector('#notif-tabs [data-ntab="terbaru"]');
    newestBtn.click();
    await sleep(300);
    const listNewest = document.querySelector('#notif-list')?.textContent || '';
    check('Kembali ke Terbaru: notifikasi pribadi tampil lagi', listNewest.includes('Notifikasi Tes'));
    check('Kembali ke Terbaru: pengumuman tidak tampil', !listNewest.includes('Update Tes Pengumuman'));

    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[notif-pengumuman-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[notif-pengumuman-dom] ERROR:', e); process.exit(1); });
