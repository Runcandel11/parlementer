// Parlementer — tes DOM perbaikan offside teks + tampilan roti Premium (v4.5.0).
// Membuktikan (di jsdom + server sungguhan, lebar visual default jsdom):
//   (1) Buku → Riwayat Update: span tanggal punya flex-shrink:0 (tidak
//       meluber/terpotong di tepi kanan);
//   (2) Notifikasi: span "Dibaca" punya white-space:nowrap + flex-shrink:0
//       (tidak terlipat jadi "Dib/aca") — sejak v7.0.49 pengumuman ada di
//       tab "Pengumuman", jadi tab itu diklik dulu sebelum memeriksa;
//   (3) Banner countdown parlemen: sebelum dibuka, tanggal dipisah ke
//       baris kedua (<br>) + "28 Nov 2026" tetap tampil; sesudah dibuka
//       (28 Nov 2026 20:00 WIB) countdown disembunyikan (sadar-waktu);
//   (4) Dashboard warga Premium: "Sisa roti hari ini …/25" (bukan /10);
//   (5) Halaman Pekerjaan: tombol #btn-autowork ada untuk warga Premium
//       yang sudah bekerja; warga non-Premium hanya melihat catatan
//       "khusus Premium".
//   (6) Warga baru tidak kena spam pengumuman lama (v7.0.39): pengumuman
//       terbit sebelum akun dibuat dianggap sudah dibaca — unreadCount 0,
//       /api/me unread = 1 (hanya sambutan), NOL tombol [data-ann-read]
//       (di tab "Pengumuman", v7.0.49), modal pengumuman hidden; pengumuman
//       baru setelah daftar tetap muncul belum dibaca (warga baru maupun
//       lama 0 → 1 → 0).
// Jalankan: node test/offside-dom.js  (atau: npm run test:offside)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3472;
const DB_PATH = '/tmp/parlementer-offside-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.49';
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
    beforeParse(window) { window.fetch = jarFetchFn; },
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
// v7.0.49: pengumuman pindah ke tab "Pengumuman" (dulu panel di bawah
// daftar notifikasi) — klik tab dulu sebelum memeriksa isi pengumuman.
const openAnnTab = (d) => { d.window.document.querySelector('#notif-tabs [data-ntab="pengumuman"]')?.click(); };
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[offside-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'offside-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'offside-dom-code' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.40', world.version === EXPECTED_VERSION, `version=${world.version}`);
    // --- Warga Premium (P) + admin untuk grant premium.
    const jarP = makeJar();
    const rp = await api(jarP, '/api/auth/register', { email: 'domOffP@test.local', password: 'rahasia123', username: 'warga_offp' });
    check('Daftar warga_offp (Premium, API)', rp.status === 200 && rp.data.ok);
    const meP = await api(jarP, '/api/me');
    const pUserId = meP.data.user.id;
    const jarA = makeJar();
    const ra = await api(jarA, '/api/auth/register', { email: 'admin_off@test.local', password: 'rahasia123', username: 'admin_off', admin_code: 'offside-dom-code' });
    check('Daftar admin_off (API)', ra.status === 200 && ra.data.ok);
    const prem = await api(jarA, '/api/admin/premium', { user_id: pUserId, months: 1 });
    check('Admin memberi Premium 1 bulan ke warga_offp', prem.status === 200, `status=${prem.status} ${prem.data.error || ''}`);
    const meP2 = await api(jarP, '/api/me');
    check('/api/me: warga_offp Premium + breadLimit 25', meP2.data.citizen.isPremium && meP2.data.citizen.breadLimit === 25, `breadLimit=${meP2.data.citizen.breadLimit}`);

    // Tandai satu pengumuman sebagai dibaca (untuk cek "Dibaca").
    const anns = await api(jarP, '/api/announcements');
    const seeded = (anns.data.announcements || [])[0];
    check('Ada pengumuman untuk ditandai dibaca', !!seeded, `n=${anns.data.announcements?.length}`);
    const rd = await api(jarP, '/api/announcements/read', { id: seeded?.id });
    check('Tandai pengumuman dibaca (API)', rd.status === 200, `status=${rd.status}`);

    // --- (3) Banner countdown: tanggal di baris kedua.
    // Sadar-waktu (parlemen dibuka 28 Nov 2026 20:00 WIB, epoch 1795870800000):
    // sebelum dibuka countdown tampil (tanggal di baris kedua + "28 Nov 2026");
    // sesudah dibuka countdown disembunyikan (pcd.hidden) — itu perilaku benar.
    dom = await bootDom(BASE + '/#/dashboard', jarP);
    const pcd = dom.window.document.querySelector('#parliament-countdown');
    check('Banner countdown parlemen ada', !!pcd);
    const parlOpen = Date.now() >= 1795870800000;
    if (parlOpen) {
      check('Countdown: tersembunyi setelah parlemen dibuka', pcd?.hidden === true, `hidden=${pcd?.hidden}`);
    } else {
      check('Countdown: tanggal dipisah ke baris kedua (<br>)', (pcd?.innerHTML || '').includes('<br>'), (pcd?.innerHTML || '').slice(0, 160));
      check('Countdown: tetap menyebut "28 Nov 2026"', (pcd?.textContent || '').includes('28 Nov 2026'), (pcd?.textContent || '').slice(0, 120));
    }

    // --- (4) Dashboard Premium: jatah roti /25.
    const foodHead = [...dom.window.document.querySelectorAll('#page .stat-head')].find((el) => el.textContent.includes('Sisa roti hari ini'));
    check('Dashboard: kartu MAKANAN menampilkan sisa roti', !!foodHead, foodHead?.textContent.trim());
    check('Dashboard Premium: sisa roti memakai /25', (foodHead?.textContent || '').includes('/25'), foodHead?.textContent.trim());
    dom.window.close(); dom = null;

    // --- (1) Buku → Riwayat Update: tanggal tidak meluber.
    dom = await bootDom(BASE + '/#/book', jarP);
    const dateSpans = [...dom.window.document.querySelectorAll('#page .v.small.muted')]
      .filter((el) => (el.getAttribute('style') || '').includes('white-space:nowrap'));
    check('Buku: ada span tanggal Riwayat Update (nowrap)', dateSpans.length >= 1, `ditemukan ${dateSpans.length}`);
    check('Buku: span tanggal punya flex-shrink:0', dateSpans.length >= 1 && dateSpans.every((el) => (el.getAttribute('style') || '').includes('flex-shrink:0')),
      dateSpans[0]?.getAttribute('style') || '');
    dom.window.close(); dom = null;

    // --- (2) Notifikasi: label "Dibaca" tidak terlipat.
    dom = await bootDom(BASE + '/#/notifications', jarP);
    openAnnTab(dom); // v7.0.49: pengumuman ada di tab "Pengumuman"
    const readSpan = [...dom.window.document.querySelectorAll('#page .v.small')]
      .find((el) => el.textContent.trim() === 'Dibaca');
    check('Notifikasi: label "Dibaca" tampil', !!readSpan);
    const readStyle = readSpan?.getAttribute('style') || '';
    check('Notifikasi: span "Dibaca" punya white-space:nowrap + flex-shrink:0',
      readStyle.includes('white-space:nowrap') && readStyle.includes('flex-shrink:0'), readStyle);
    dom.window.close(); dom = null;

    // --- (6) Warga baru tidak kena spam pengumuman lama (v7.0.39).
    // Aturan baru: pengumuman terbit SEBELUM akun dibuat dianggap sudah
    // dibaca — lencana 🔔, panel "APA YANG BARU", dan modal login diam
    // sampai ada pengumuman yang terbit SETELAH warga itu terdaftar.
    // (a) Warga baru (daftar SETELAH seed): semua pengumuman lama read.
    const jarB = makeJar();
    const rb = await api(jarB, '/api/auth/register', { email: 'domOffB@test.local', password: 'rahasia123', username: 'warga_offb' });
    check('Daftar warga_offb (baru, API)', rb.status === 200 && rb.data.ok, `status=${rb.status}`);
    const annsB = await api(jarB, '/api/announcements');
    const listB = annsB.data.announcements || [];
    check('Warga baru: semua pengumuman lama sudah Dibaca', listB.length >= 1 && listB.every((a) => a.read === true), `n=${listB.length} unread=${annsB.data.unreadCount}`);
    check('Warga baru: unreadCount = 0', annsB.data.unreadCount === 0, `unread=${annsB.data.unreadCount}`);
    const meB = await api(jarB, '/api/me');
    check('Warga baru: /api/me unread = 1 (hanya notifikasi sambutan)', meB.data.unread === 1, `unread=${meB.data.unread}`);
    // (c-awal) Warga lama (warga_offp): unreadCount juga 0 sebelum terbit baru.
    const annsP0 = await api(jarP, '/api/announcements');
    check('Warga lama: unreadCount = 0 sebelum pengumuman baru', annsP0.data.unreadCount === 0, `unread=${annsP0.data.unreadCount}`);
    // DOM: halaman Notifikasi warga baru — NOL tombol "Tandai Dibaca".
    dom = await bootDom(BASE + '/#/notifications', jarB);
    openAnnTab(dom); // v7.0.49: pengumuman ada di tab "Pengumuman"
    check('Notifikasi warga baru: NOL tombol [data-ann-read]', dom.window.document.querySelectorAll('[data-ann-read]').length === 0,
      `tombol=${dom.window.document.querySelectorAll('[data-ann-read]').length}`);
    dom.window.close(); dom = null;
    // DOM: dashboard warga baru — modal pengumuman tetap tersembunyi.
    dom = await bootDom(BASE + '/#/dashboard', jarB);
    check('Dashboard warga baru: #announce-modal tetap hidden', dom.window.document.querySelector('#announce-modal')?.hidden === true);
    dom.window.close(); dom = null;
    // (b) Admin terbitkan pengumuman BARU setelah warga baru terdaftar.
    const pub = await api(jarA, '/api/admin/announcements', { title: 'Update Tes Offside', body: 'Isi tes offside.' });
    check('Admin membuat pengumuman tes offside', pub.status === 200 && !!pub.data.id, `status=${pub.status}`);
    const annOffId = pub.data.id;
    const annsB2 = await api(jarB, '/api/announcements');
    const freshB = (annsB2.data.announcements || []).find((a) => a.id === annOffId);
    check('Warga baru: pengumuman baru belum dibaca', !!freshB && freshB.read === false, `read=${freshB?.read}`);
    check('Warga baru: unreadCount = 1 setelah pengumuman baru', annsB2.data.unreadCount === 1, `unread=${annsB2.data.unreadCount}`);
    const meB2 = await api(jarB, '/api/me');
    check('Warga baru: /api/me unread = 2 (sambutan + pengumuman baru)', meB2.data.unread === 2, `unread=${meB2.data.unread}`);
    // (c) Warga lama: unreadCount 0 → 1 saat pengumuman baru terbit.
    const annsP2 = await api(jarP, '/api/announcements');
    check('Warga lama: unreadCount = 1 setelah pengumuman baru', annsP2.data.unreadCount === 1, `unread=${annsP2.data.unreadCount}`);
    // DOM: halaman Notifikasi warga baru kini punya 1 tombol "Tandai Dibaca".
    dom = await bootDom(BASE + '/#/notifications', jarB);
    openAnnTab(dom); // v7.0.49: pengumuman ada di tab "Pengumuman"
    check('Notifikasi warga baru: 1 tombol [data-ann-read] setelah pengumuman baru', dom.window.document.querySelectorAll('[data-ann-read]').length === 1,
      `tombol=${dom.window.document.querySelectorAll('[data-ann-read]').length}`);
    dom.window.close(); dom = null;
    // Tandai dibaca → kembali 0 untuk keduanya.
    const rdB = await api(jarB, '/api/announcements/read', { id: annOffId });
    check('Warga baru: tandai pengumuman baru dibaca', rdB.status === 200, `status=${rdB.status}`);
    const annsB3 = await api(jarB, '/api/announcements');
    check('Warga baru: unreadCount kembali 0', annsB3.data.unreadCount === 0, `unread=${annsB3.data.unreadCount}`);
    const rdP = await api(jarP, '/api/announcements/read', { id: annOffId });
    check('Warga lama: tandai pengumuman baru dibaca', rdP.status === 200, `status=${rdP.status}`);
    const annsP3 = await api(jarP, '/api/announcements');
    check('Warga lama: unreadCount kembali 0', annsP3.data.unreadCount === 0, `unread=${annsP3.data.unreadCount}`);
    const delOff = await api(jarA, `/api/admin/announcements/${annOffId}/delete`, {});
    check('Admin menghapus pengumuman tes offside', delOff.status === 200, `status=${delOff.status}`);

    // --- (5) Halaman Pekerjaan: toggle auto-kerja.
    // Premium + bekerja → tombol ada.
    const meP3 = await api(jarP, '/api/me');
    const jobsP = (await api(jarP, '/api/jobs')).data.jobs || [];
    const jobP = jobsP.find((j) => j.region_id === meP3.data.citizen.region_id && j.is_admin === 1)
      || jobsP.find((j) => j.region_id === meP3.data.citizen.region_id);
    check('Ada lowongan di wilayah warga_offp', !!jobP);
    const ap = await api(jarP, '/api/jobs/apply', { job_id: jobP.id });
    check('warga_offp melamar pekerjaan (API)', ap.status === 200 && ap.data.ok, `status=${ap.status} ${ap.data.error || ''}`);
    dom = await bootDom(BASE + '/#/jobs', jarP);
    const btnAw = dom.window.document.querySelector('#btn-autowork');
    check('Pekerjaan (Premium + bekerja): tombol #btn-autowork ada', !!btnAw, btnAw?.textContent.trim());
    check('Pekerjaan (Premium): tombol menawarkan NYALAKAN', (btnAw?.textContent || '').includes('NYALAKAN'));
    dom.window.close(); dom = null;

    // Non-Premium → hanya catatan "khusus Premium", tanpa tombol.
    // (Catatan tampil di panel PEKERJAANMU — warga ini juga melamar dulu.)
    const jarN = makeJar();
    const rn = await api(jarN, '/api/auth/register', { email: 'domOffN@test.local', password: 'rahasia123', username: 'warga_offn' });
    check('Daftar warga_offn (non-Premium, API)', rn.status === 200 && rn.data.ok);
    const meN = await api(jarN, '/api/me');
    const jobsN = (await api(jarN, '/api/jobs')).data.jobs || [];
    const jobN = jobsN.find((j) => j.region_id === meN.data.citizen.region_id && j.is_admin === 1)
      || jobsN.find((j) => j.region_id === meN.data.citizen.region_id);
    const an = await api(jarN, '/api/jobs/apply', { job_id: jobN.id });
    check('warga_offn melamar pekerjaan (API)', an.status === 200 && an.data.ok, `status=${an.status} ${an.data.error || ''}`);
    dom = await bootDom(BASE + '/#/jobs', jarN);
    check('Pekerjaan (non-Premium): TIDAK ada tombol #btn-autowork', !dom.window.document.querySelector('#btn-autowork'));
    check('Pekerjaan (non-Premium): catatan "khusus Premium" tampil', pageText(dom).includes('khusus Premium'), pageText(dom).slice(0, 200));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[offside-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
