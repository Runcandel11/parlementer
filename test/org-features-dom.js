// Parlementer — tes DOM Fitur Organisasi (v6.0.44).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 6.0.44;
//   (2) #/orgs: tombol "AJUKAN GABUNG" tampil untuk warga yang belum
//       mengajukan; setelah mengajukan tampil chip "Pengajuanmu menunggu
//       ketua" + tombol "Batalkan";
//   (3) #/orgs (ketua): panel "PENGAJUAN GABUNG — TERIMA ANGGOTA" memuat
//       nama pemohon; klik TERIMA → panel hilang, pemohon jadi anggota;
//   (4) #/orgs: tombol "👥 Anggota (n)" membuka daftar anggota (nama +
//       peran + level, ketua bermahkota 👑) tanpa data privat;
//   (5) yang bukan ketua tidak bisa menerima pengajuan (403, via API);
//   (6) guide-data.js: sosial-17 (Anggota organisasi & Terima Anggota) ada.
// Jalankan: node test/org-features-dom.js  (atau: npm run test:org-features)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3511;
const DB_PATH = '/tmp/parlementer-org-features-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.44';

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

async function bootDom(url, jarFetchFn, base) {
  const html = await (await fetch(base + '/')).text();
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
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[org-features-dom] Menyalakan server di port ' + PORT + ' ...');
  let server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'org-features-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    // (1) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.44', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jarKetua = makeJar(BASE);
    const jarPemohon = makeJar(BASE);
    const jarPengamat = makeJar(BASE);
    let r = await api(jarKetua, '/api/auth/register', { email: 'domOrgKetua@test.local', password: 'rahasia123', username: 'ketua_org' });
    check('Daftar ketua_org (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarPemohon, '/api/auth/register', { email: 'domOrgPemohon@test.local', password: 'rahasia123', username: 'pemohon_org' });
    check('Daftar pemohon_org (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarPengamat, '/api/auth/register', { email: 'domOrgPengamat@test.local', password: 'rahasia123', username: 'pengamat_org' });
    check('Daftar pengamat_org (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const meKetua = (await api(jarKetua, '/api/me')).data;
    const db = new DatabaseSync(DB_PATH);
    db.prepare('UPDATE citizens SET gold = 1000 WHERE id = ?').run(meKetua.citizen.id);
    db.close();
    r = await api(jarKetua, '/api/orgs', { name: 'Org Dom Tes', tag: 'ODM', type: 'Kerja Sama' });
    check('Ketua mendirikan Org Dom Tes (API)', r.status === 200 && !!r.data.orgId, `status=${r.status}`);
    const orgId = r.data.orgId;
    r = await api(jarPemohon, `/api/orgs/${orgId}/join`, {});
    check('Pemohon mengajukan gabung (API, pending)', r.status === 200 && r.data.status === 'pending', `status=${r.status}`);

    // (2) DOM pengamat: belum mengajukan → tombol AJUKAN GABUNG.
    dom = await bootDom(BASE + '/#/orgs', jarPengamat, BASE);
    check('#/orgs pengamat: tombol AJUKAN GABUNG tampil', !!dom.window.document.querySelector('[data-org-join]'), pageText(dom).slice(0, 80));
    dom.window.close();

    // (3) DOM pemohon: chip menunggu + Batalkan + daftar anggota (1 orang).
    dom = await bootDom(BASE + '/#/orgs', jarPemohon, BASE);
    check('#/orgs pemohon: chip "Pengajuanmu menunggu ketua" tampil', pageText(dom).includes('Pengajuanmu menunggu ketua'));
    check('#/orgs pemohon: tombol Batalkan tampil', !!dom.window.document.querySelector('[data-req-cancel]'));
    const membersBtn1 = dom.window.document.querySelector('[data-org-members]');
    check('#/orgs pemohon: tombol Anggota tampil', !!membersBtn1, membersBtn1?.textContent || '');
    membersBtn1.click();
    await sleep(1000);
    const box1 = dom.window.document.querySelector('#org-members-' + orgId);
    check('#/orgs pemohon: daftar anggota memuat ketua_org (Ketua, 👑)', !!box1 && box1.textContent.includes('ketua_org') && box1.textContent.includes('Ketua') && box1.textContent.includes('👑'), box1?.textContent.slice(0, 120) || '');
    check('#/orgs pemohon: daftar anggota tanpa email', !!box1 && !box1.textContent.includes('@'), box1?.textContent.slice(0, 120) || '');
    dom.window.close();

    // (4) DOM ketua: panel pengajuan + klik TERIMA.
    dom = await bootDom(BASE + '/#/orgs', jarKetua, BASE);
    check('#/orgs ketua: panel PENGAJUAN GABUNG — TERIMA ANGGOTA tampil', pageText(dom).includes('PENGAJUAN GABUNG') && pageText(dom).includes('TERIMA ANGGOTA'));
    check('#/orgs ketua: nama pemohon_org tampil di panel', pageText(dom).includes('pemohon_org'));
    const acceptBtn = dom.window.document.querySelector('[data-req-accept]');
    check('#/orgs ketua: tombol TERIMA tampil', !!acceptBtn);
    acceptBtn.click();
    await sleep(1200);
    check('#/orgs ketua: setelah TERIMA, panel pengajuan hilang', !pageText(dom).includes('PENGAJUAN GABUNG'));
    const members = (await api(jarKetua, `/api/orgs/${orgId}/members`)).data.members || [];
    check('API: setelah diterima, anggota = ketua + pemohon', members.length === 2 && members[0].role === 'Ketua' && members[1].role === 'Anggota', JSON.stringify(members));
    dom.window.close();

    // (5) DOM pemohon (kini anggota): chip anggota + daftar 2 orang.
    dom = await bootDom(BASE + '/#/orgs', jarPemohon, BASE);
    check('#/orgs anggota: chip "Anggotamu" tampil', pageText(dom).includes('Anggotamu'));
    const membersBtn2 = dom.window.document.querySelector('[data-org-members]');
    membersBtn2.click();
    await sleep(1000);
    const box2 = dom.window.document.querySelector('#org-members-' + orgId);
    check('#/orgs anggota: daftar memuat ketua_org + pemohon_org', !!box2 && box2.textContent.includes('ketua_org') && box2.textContent.includes('pemohon_org'), box2?.textContent.slice(0, 160) || '');
    dom.window.close();

    // (6) Bukan ketua tidak bisa menerima (API) + tolak oleh ketua.
    r = await api(jarPengamat, `/api/orgs/${orgId}/join`, {});
    check('Pengamat mengajukan gabung (API)', r.status === 200 && !!r.data.requestId, `status=${r.status}`);
    const reqPengamat = r.data.requestId;
    r = await api(jarPemohon, `/api/orgs/requests/${reqPengamat}/accept`, {});
    check('Anggota (bukan ketua) tidak bisa menerima pengajuan (403)', r.status === 403, `status=${r.status}`);
    r = await api(jarKetua, `/api/orgs/requests/${reqPengamat}/reject`, {});
    check('Ketua menolak pengajuan pengamat (API)', r.status === 200, `status=${r.status}`);

    // (7) Panduan.
    const guide = await (await fetch(BASE + '/js/guide-data.js')).text();
    check('guide-data.js: entri sosial-17 (Anggota organisasi & Terima Anggota)', guide.includes("id: 'sosial-17'") && guide.includes('Terima Anggota'), `len=${guide.length}`);
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    stop();
  }
  console.log(`\n[org-features-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[org-features-dom] ERROR:', e); process.exit(1); });
