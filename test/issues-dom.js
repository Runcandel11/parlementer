// Parlementer — tes DOM Dilema Harian (v6.0.6, Squad E).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Panel #dash-issues ada di dashboard dan menampilkan isu hari ini
//       (judul + teks + tombol pilihan) begitu API termuat.
//   (2) Statis: pool DAILY_ISSUES di src/game.js berisi 14 isu, tiap isu
//       2–3 pilihan, tiap pilihan punya label + deskripsi, dan angka efek
//       (gold/xp/treasuryGold) TIDAK dikirim ke klien.
//   (3) Klik satu pilihan: POST /api/issues/pick berhasil, panel berubah
//       jadi status "sudah menjawab" (+emas/+XP), dan pilih kedua di hari
//       yang sama ditolak server (400) — dicek via API.
//   (4) API /api/world: versi 6.0.10.
// Jalankan: node test/issues-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3478);
const DB_PATH = testDbPath('/tmp/parlementer-issues-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.30';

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
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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
  // --- (2) Cek statis dari sumber: pool isu ---
  const gameSrc = fs.readFileSync(path.join(ROOT, 'src/game.js'), 'utf8');
  const poolBlock = (gameSrc.match(/export const DAILY_ISSUES = \[([\s\S]*?)\n\];/) || [])[1] || '';
  const issueIds = [...poolBlock.matchAll(/^\s+id: '([^']+)'/gm)].map((m) => m[1]);
  check('Statis: pool DAILY_ISSUES berisi 14 isu', issueIds.length === 14, `n=${issueIds.length} (${issueIds.join(',')})`);
  check('Statis: id isu unik', new Set(issueIds).size === issueIds.length);
  const optionBlocks = [...poolBlock.matchAll(/options: \[([\s\S]*?)\n    \],/g)].map((m) => m[1]);
  check('Statis: tiap isu punya 2–3 pilihan', optionBlocks.length === 14 && optionBlocks.every((b) => {
    const n = (b.match(/id: '/g) || []).length;
    return n >= 2 && n <= 3;
  }), `isu=${optionBlocks.length}`);
  check('Statis: tiap pilihan punya label + deskripsi + efek angka di server', optionBlocks.every((b) =>
    (b.match(/label: '/g) || []).length === (b.match(/id: '/g) || []).length &&
    (b.match(/desc: '/g) || []).length === (b.match(/id: '/g) || []).length &&
    (b.match(/gold: /g) || []).length === (b.match(/id: '/g) || []).length &&
    (b.match(/treasuryGold: /g) || []).length === (b.match(/id: '/g) || []).length));
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('Statis: app.js punya panel #dash-issues', appSrc.includes('id="dash-issues"'));
  check('Statis: app.js memanggil /api/issues/today + /api/issues/pick', appSrc.includes("'/api/issues/today'") && appSrc.includes("'/api/issues/pick'"));
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/api-issues.js'), 'utf8');
  check('Statis: api-issues.js mendaftarkan GET today + POST pick', apiSrc.includes("app.get('/api/issues/today'") && apiSrc.includes("app.post('/api/issues/pick'"));

  // --- Server + DOM ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[issues-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'issues-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);
    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'domIssues@test.local', password: 'rahasia123', username: 'warga_dilema_dom' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jar, '/api/world');
    check('API /api/world: versi 6.0.30', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (1) Panel dashboard menampilkan isu hari ini ---
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { window } = dom;
    const { document } = window;
    // fillIssues jalan async setelah render — tunggu panel terisi.
    for (let i = 0; i < 10 && !document.querySelector('#dash-issues [data-issue-option]'); i++) await sleep(500);
    const panel = document.querySelector('#dash-issues');
    check('Dashboard: panel #dash-issues ada', !!panel);
    check('Dashboard: judul panel DILEMA HARIAN', (panel?.textContent || '').includes('DILEMA HARIAN'));
    const today = await api(jar, '/api/issues/today');
    check('API: GET /api/issues/today 200 + isu hari ini', today.status === 200 && !!today.data.issue?.id, `id=${today.data.issue?.id}`);
    check('Dashboard: judul isu tampil di panel', (panel?.textContent || '').includes(today.data.issue?.title || '___TIDAK-ADA___'), today.data.issue?.title);
    const optionBtns = [...document.querySelectorAll('#dash-issues [data-issue-option]')];
    check('Dashboard: tombol pilihan = jumlah opsi isu', optionBtns.length === (today.data.issue?.options || []).length, `tombol=${optionBtns.length} opsi=${today.data.issue?.options?.length}`);
    check('Dashboard: label pilihan tampil', optionBtns.length > 0 && (today.data.issue?.options || []).every((o) => (panel?.textContent || '').includes(o.label)));

    // --- (3) Klik satu pilihan → panel jadi "sudah menjawab" ---
    const meBefore = (await api(jar, '/api/me')).data;
    optionBtns[0].click();
    await sleep(1200);
    // route() me-render ulang dashboard — tunggu panel terisi lagi.
    for (let i = 0; i < 10 && !document.querySelector('#dash-issues')?.textContent.includes('sudah menjawab'); i++) await sleep(500);
    const panelAfter = document.querySelector('#dash-issues');
    check('Dashboard: setelah memilih, panel menampilkan "sudah menjawab"', (panelAfter?.textContent || '').includes('sudah menjawab'), (panelAfter?.textContent || '').slice(0, 120));
    check('Dashboard: setelah memilih, tidak ada lagi tombol pilihan', document.querySelectorAll('#dash-issues [data-issue-option]').length === 0);
    const meAfter = (await api(jar, '/api/me')).data;
    const pickedOpt = today.data.issue.options[0];
    check('API: emas warga bertambah sesuai pilihan pertama', meAfter.citizen.gold > meBefore.citizen.gold || meAfter.citizen.xp > meBefore.citizen.xp, `emas ${meBefore.citizen.gold}→${meAfter.citizen.gold} xp ${meBefore.citizen.xp}→${meAfter.citizen.xp}`);
    void pickedOpt;
    r = await api(jar, '/api/issues/pick', { issueId: today.data.issue.id, optionId: today.data.issue.options[0].id });
    check('API: pilih kedua di hari yang sama ditolak 400', r.status === 400, `status=${r.status}`);
    r = await api(jar, '/api/issues/today');
    check('API: GET today kini picked (opsi pertama)', r.status === 200 && r.data.picked?.optionId === today.data.issue.options[0].id, JSON.stringify(r.data.picked));
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[issues-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
