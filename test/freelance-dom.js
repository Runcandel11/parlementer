// Parlementer — tes DOM Menu Freelance Brand Ambassador (v7.0.6, jsdom + server sungguhan).
// Membuktikan:
//   (1) Skema 66: tabel ambassador_applications ada + db_meta = 63.
//   (2) Apply: alasan <10 karakter ditolak; alasan valid → pending;
//       apply kedua saat pending ditolak; sosmed >120 karakter ditolak;
//       admin tidak bisa apply; yang sudah ambassador tidak bisa apply.
//   (3) Admin: non-admin 403 di antrean + approve; admin melihat antrean;
//       approve → peran is_brand_ambassador = 1 + share_code terisi +
//       notifikasi "Kamu jadi Brand Ambassador!"; approve kedua ditolak.
//   (4) Tolak: status rejected + catatan tersimpan + notifikasi sopan;
//       yang ditolak BOLEH apply lagi.
//   (5) Penjaga diri-sendiri: admin tidak bisa menyetujui/menolak
//       pengajuan atas namanya sendiri (baris disisipkan langsung di DB).
//   (6) DOM: #/freelance ambassador (link + 4 template + statistik);
//       #/freelance non-ambassador (form apply → kirim → panel ditinjau);
//       #/admin/roles (seksi pengajuan + blok bagikan link freelance).
//   (7) Statis: panduan sosial-16 (total 250); i18n nav.freelance id+en;
//       ROUTES.freelance + NAV freelance + FREELANCE_TEMPLATES.
// Jalankan: node test/freelance-dom.js  (atau: npm run test:freelance-dom)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3519);
const DB_PATH = testDbPath('/tmp/parlementer-freelance-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.74';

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
async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[freelance-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'freelance-dom-test-secret', ADMIN_BOOTSTRAP_CODE: 'freelance-dom-bootstrap' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const track = (d) => { doms.push(d); return d; };

  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[freelance-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.74', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarADM = makeJar();
    const jarA = makeJar();
    const jarB = makeJar();
    const jarC = makeJar();
    let r = await api(jarADM, '/api/auth/register', { email: 'admin@fldom.local', password: 'rahasia123', username: 'fl_admin', admin_code: 'freelance-dom-bootstrap' });
    check('Daftar admin darurat (API)', r.status === 200 && r.data.ok);
    const meADM = (await api(jarADM, '/api/me', undefined, 'GET')).data;
    r = await api(jarA, '/api/auth/register', { email: 'a@fldom.local', password: 'rahasia123', username: 'fl_amb_a' });
    check('Daftar pelamar A (API)', r.status === 200 && r.data.ok);
    r = await api(jarB, '/api/auth/register', { email: 'b@fldom.local', password: 'rahasia123', username: 'fl_amb_b' });
    check('Daftar pelamar B (API)', r.status === 200 && r.data.ok);
    r = await api(jarC, '/api/auth/register', { email: 'c@fldom.local', password: 'rahasia123', username: 'fl_amb_c' });
    check('Daftar warga C (API)', r.status === 200 && r.data.ok);
    for (const jar of [jarADM, jarA, jarB, jarC]) {
      await api(jar, '/api/tutorial/done', { via: 'test' });
      await api(jar, '/api/announcements/read', { all: true });
    }
    const meA = (await api(jarA, '/api/me', undefined, 'GET')).data;
    const meB = (await api(jarB, '/api/me', undefined, 'GET')).data;

    // --- (1) Skema 66 ---
    const db = new DatabaseSync(DB_PATH);
    check('Skema 66: tabel ambassador_applications ada',
      db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='ambassador_applications'").get().n === 1);
    check('Skema 66: db_meta schema_version = 66',
      db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value === '66',
      `schema_version=${db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get()?.value}`);

    // --- (2) Apply: validasi + pending ---
    r = await api(jarA, '/api/freelance', undefined, 'GET');
    check('GET /api/freelance A: bukan ambassador + belum ada pengajuan', r.status === 200 && r.data.isAmbassador === false && r.data.myApplication === null, `status=${r.status}`);
    r = await api(jarA, '/api/freelance/apply', { reason: 'pendek' });
    check('Apply alasan <10 karakter DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, '/api/freelance/apply', { reason: 'Aku aktif di Threads dan sering main Parlementer, mau bantu sebarkan gamenya.', social: 'x'.repeat(121) });
    check('Apply sosmed >120 karakter DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/freelance/apply', { reason: 'Aku aktif di Threads dan sering main Parlementer, mau bantu sebarkan gamenya ke teman-temanku.', social: 'Threads @fl_amb_a' });
    check('Apply A valid → pending', r.status === 200 && r.data.ok && r.data.status === 'pending', `status=${r.status} ${r.data.error || ''}`);
    r = await api(jarA, '/api/freelance/apply', { reason: 'Aku aktif di Threads dan sering main Parlementer, mau bantu sebarkan gamenya ke teman-temanku.' });
    check('Apply kedua saat pending DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarB, '/api/freelance/apply', { reason: 'Aku punya banyak teman gamer dan sering bikin konten game di TikTok, mau jadi ambassador.', social: 'TikTok @fl_amb_b' });
    check('Apply B valid → pending', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarADM, '/api/freelance/apply', { reason: 'Admin mau jadi ambassador juga, alasannya cukup panjang.' });
    check('Admin apply DITOLAK (400)', r.status === 400, `status=${r.status}`);

    // --- (3) Antrean admin: 403 non-admin, approve A ---
    r = await api(jarA, '/api/admin/freelance-applications', undefined, 'GET');
    check('Non-admin GET antrean → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarA, '/api/admin/freelance-applications/1/approve', {});
    check('Non-admin approve → 403', r.status === 403, `status=${r.status}`);
    r = await api(jarADM, '/api/admin/freelance-applications?status=pending', undefined, 'GET');
    check('Admin GET antrean pending: 2 pengajuan', r.status === 200 && (r.data.applications || []).length === 2, `n=${(r.data.applications || []).length}`);
    const appA = (r.data.applications || []).find((a) => a.username === 'fl_amb_a');
    const appB = (r.data.applications || []).find((a) => a.username === 'fl_amb_b');
    check('Antrean berisi A + B dengan alasan + sosmed', !!appA && !!appB && appA.reason.includes('Threads') && appB.social === 'TikTok @fl_amb_b');
    r = await api(jarADM, `/api/admin/freelance-applications/${appA.id}/approve`, {});
    check('Admin approve A → 200', r.status === 200 && r.data.ok && r.data.status === 'approved', `status=${r.status} ${r.data.error || ''}`);
    check('DB: A kini is_brand_ambassador = 1',
      db.prepare('SELECT is_brand_ambassador FROM users WHERE id = ?').get(meA.user.id).is_brand_ambassador === 1);
    check('DB: pengajuan A status approved',
      db.prepare("SELECT status FROM ambassador_applications WHERE id = ?").get(appA.id).status === 'approved');
    check('DB: share_code A terisi setelah approve',
      !!db.prepare('SELECT share_code FROM citizens WHERE id = ?').get(meA.citizen.id).share_code);
    check('Notifikasi approve terkirim ke A',
      db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title = 'Kamu jadi Brand Ambassador!'").get(meA.citizen.id).n === 1);
    r = await api(jarADM, `/api/admin/freelance-applications/${appA.id}/approve`, {});
    check('Approve pengajuan yang sudah diputuskan DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/freelance', undefined, 'GET');
    check('GET /api/freelance A: kini ambassador + link /s/ + statistik',
      r.status === 200 && r.data.isAmbassador === true && String(r.data.share?.url || '').startsWith('/s/') && r.data.stats?.perClickRp === 10,
      `share=${JSON.stringify(r.data.share)}`);
    r = await api(jarA, '/api/freelance/apply', { reason: 'Sudah ambassador tapi apply lagi, alasannya cukup panjang.' });
    check('Ambassador apply lagi DITOLAK (400)', r.status === 400, `status=${r.status}`);

    // --- (4) Tolak B + apply lagi ---
    r = await api(jarADM, `/api/admin/freelance-applications/${appB.id}/reject`, { note: 'Coba lagi bulan depan ya.' });
    check('Admin reject B → 200', r.status === 200 && r.data.ok && r.data.status === 'rejected', `status=${r.status} ${r.data.error || ''}`);
    check('DB: pengajuan B rejected + catatan tersimpan',
      db.prepare("SELECT status, admin_note FROM ambassador_applications WHERE id = ?").get(appB.id).status === 'rejected'
      && db.prepare("SELECT admin_note FROM ambassador_applications WHERE id = ?").get(appB.id).admin_note === 'Coba lagi bulan depan ya.');
    check('Notifikasi tolak (sopan, bawa catatan) terkirim ke B',
      db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title = 'Pengajuan Freelance belum disetujui' AND content LIKE '%Coba lagi bulan depan ya.%'").get(meB.citizen.id).n === 1);
    r = await api(jarB, '/api/freelance/apply', { reason: 'Aku sudah lebih aktif sebulan terakhir dan punya lebih banyak teman yang main.' });
    check('B yang ditolak BOLEH apply lagi → pending baru', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);

    // --- (5) Penjaga diri-sendiri (baris disisipkan langsung di DB) ---
    const selfApp = db.prepare("INSERT INTO ambassador_applications (user_id, citizen_id, reason, status, created_at) VALUES (?,?,?,?,?) RETURNING id")
      .get(meADM.user.id, meADM.citizen.id, 'Pengajuan palsu atas nama admin.', 'pending', Date.now());
    r = await api(jarADM, `/api/admin/freelance-applications/${selfApp.id}/approve`, {});
    check('Admin approve pengajuan diri sendiri DITOLAK (400)', r.status === 400, `status=${r.status}`);
    r = await api(jarADM, `/api/admin/freelance-applications/${selfApp.id}/reject`, {});
    check('Admin reject pengajuan diri sendiri DITOLAK (400)', r.status === 400, `status=${r.status}`);
    db.prepare('DELETE FROM ambassador_applications WHERE id = ?').run(selfApp.id);

    // --- (6) DOM ---
    const domA2 = track(await bootDom(BASE + '/#/freelance', jarA));
    await goto(domA2, '#/freelance');
    check('DOM #/freelance ambassador: input link #fl-share-url ada',
      !!domA2.window.document.querySelector('#fl-share-url'));
    check('DOM #/freelance ambassador: 4 tombol salin template',
      domA2.window.document.querySelectorAll('[data-fl-tpl]').length === 4);
    check('DOM #/freelance ambassador: teks statistik + saldo rupiah tampil',
      pageText(domA2).includes('STATISTIK AMBASSADOR') && pageText(domA2).includes('Saldo rupiah'));
    check('DOM drawer: item menu Freelance ada',
      domA2.window.document.querySelector('#drawer-nav')?.textContent.includes('Freelance'));
    const domB = track(await bootDom(BASE + '/#/freelance', jarB));
    await goto(domB, '#/freelance');
    check('DOM #/freelance B (pending baru): panel SEDANG DITINJAU tampil',
      pageText(domB).includes('SEDANG DITINJAU'));
    const domC = track(await bootDom(BASE + '/#/freelance', jarC));
    await goto(domC, '#/freelance');
    check('DOM #/freelance C (belum apply): form #fl-reason + tombol kirim ada',
      !!domC.window.document.querySelector('#fl-reason') && !!domC.window.document.querySelector('#btn-fl-apply'));
    domC.window.document.querySelector('#fl-reason').value = 'Aku suka game ini dan punya banyak teman yang mau kuajak main bareng.';
    domC.window.document.querySelector('#fl-social').value = 'Threads @fl_amb_c';
    domC.window.document.querySelector('#btn-fl-apply').click();
    await sleep(1500);
    check('DOM #/freelance C: kirim form → panel SEDANG DITINJAU',
      pageText(domC).includes('SEDANG DITINJAU'));
    check('DB: pengajuan C tersimpan via form DOM',
      db.prepare("SELECT COUNT(*) AS n FROM ambassador_applications WHERE user_id = ? AND status = 'pending'").get((await api(jarC, '/api/me', undefined, 'GET')).data.user.id).n === 1);
    const domADM = track(await bootDom(BASE + '/#/admin/roles', jarADM));
    await goto(domADM, '#/admin/roles');
    check('DOM #/admin/roles: seksi PENGAJUAN FREELANCE ada',
      pageText(domADM).includes('PENGAJUAN FREELANCE'));
    check('DOM #/admin/roles: blok BAGIKAN LINK FREELANCE + template admin ada',
      pageText(domADM).includes('BAGIKAN LINK FREELANCE')
      && (domADM.window.document.querySelector('#fl-admin-tpl')?.value || '').includes('Brand Ambassador PARLEMENTER'));
    check('DOM #/admin/roles: pengajuan C tampil di antrean',
      pageText(domADM).includes('fl_amb_c'));

    // --- (7) Statis: panduan + i18n + route ---
    const guide = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    const guideIds = guide.match(/id: '[a-z]+-\d+'/g) || [];
    check("Panduan: entri sosial-16 'Freelance' ada (total 250)",
      guide.includes("id: 'sosial-16'") && guideIds.length === 250, `total=${guideIds.length}`);
    const i18n = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf8');
    check("i18n: 'nav.freelance' ada di id + en",
      (i18n.match(/'nav\.freelance'/g) || []).length >= 2);
    const appJs = fs.readFileSync(ROOT + 'public/js/app.js', 'utf8');
    check('app.js: ROUTES.freelance + NAV freelance + FREELANCE_TEMPLATES ada',
      appJs.includes('ROUTES.freelance = async') && appJs.includes("['freelance', 'nav.freelance', 'coins']") && appJs.includes('FREELANCE_TEMPLATES'));
    db.close();
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
  }
  console.log(`\n[freelance-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[freelance-dom] ERROR:', e); process.exit(1); });
