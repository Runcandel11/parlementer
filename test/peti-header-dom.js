// Parlementer — tes DOM peti pasokan harian di header (v7.0.27, jsdom + server sungguhan).
// Latar: laporan prabodohsubantolol 30 Nov 2026 — "peti kecil dibawah header
// kenapa ga muncul ya? jadi bikin quest nya stuck". Akar masalah (terverifikasi):
//   (1) SERVER: /api/claim menandai tugas Kronik 'claim' SETELAH transaksi
//       pemberian pasokan commit (bersama addXp). Bila addXp melempar, hadiah
//       sudah cair + last_claim_date sudah tercatat tapi tugas TIDAK tertandai,
//       dan klaim ulang hari itu ditolak server — quest macet seharian.
//       Perbaikan: INSERT chronicle_done DI DALAM transaksi klaim yang sama.
//   (2) KLIEN: peti yang sudah diklaim di-render disabled + opacity .45
//       (abu-abu, nyaris tak terlihat di header gelap) — pemain membacanya
//       sebagai "peti tidak muncul"; tombol mati tidak memberi umpan balik
//       saat ditekan, dan panduan Kronik menunjuk panah ke tombol mati itu.
//       Perbaikan: peti TIDAK PERNAH disabled — tetap terlihat penuh dan
//       bisa ditekan; bila sudah diklaim, server menolak 400 dan toast
//       menjelaskan "Pasokan hari ini sudah diambil. Kembali besok."
//   (3) TEKS PANDUAN: TASK_HINTS.claim menyebut "tab kecil di bawah header"
//       — tidak ada tab seperti itu; peti ada di baris atas, di samping
//       tombol menu. Teks diperbaiki ke lokasi sebenarnya.
// Membuktikan:
//   (1) Pemain baru: peti ada, terlihat (display flex, opacity 1), aktif
//       (tidak disabled), class ready, badge tampil;
//   (2) Klik peti → emas 55, peti jadi 'claimed', badge hilang, peti TETAP
//       aktif + opacity 1, tugas Kronik 'claim' selesai (API + DB);
//   (3) Keadaan macet warisan (last_claim_date = hari ini TANPA
//       chronicle_done 'claim' — persis keadaan pemain yang kena jendela
//       (1)): peti tetap terlihat penuh + aktif, klik peti menampilkan
//       toast "sudah diambil" (bukan tombol mati tanpa respons), dan
//       panduan Kronik menunjuk panah ke peti yang AKTIF (bukan mati);
//   (4) Statis: CSS tidak lagi memudarkan peti disabled; renderHUD tidak
//       lagi men-disable peti; teks panduan menyebut lokasi sebenarnya;
//       penanda chronicle_done ada DI DALAM transaksi /api/claim.
// Murni tampilan + atomisitas penanda tugas — tidak mengubah hadiah,
// aturan quest, atau isi pasokan harian.
// Jalankan: node test/peti-header-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3533);
const DB_PATH = testDbPath('/tmp/parlementer-peti-header-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.80';
const TODAY = new Date().toISOString().slice(0, 10);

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

async function waitFor(fn, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await sleep(100);
  }
  return fn();
}

function claimDone(db, cid) {
  return !!db.prepare("SELECT 1 AS x FROM chronicle_done WHERE citizen_id = ? AND ckey = 'claim'").get(cid);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[peti-header-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'peti-header-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domA = null;
  let domB = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[peti-header-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.80', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1) Pemain baru: peti terlihat + aktif + berdenyut + badge tampil.
    const jarA = makeJar();
    const rA = await api(jarA, '/api/auth/register', { email: 'petiA@test.local', password: 'rahasia123', username: 'warga_peti_a' });
    check('Daftar warga_peti_a (API)', rA.status === 200 && rA.data.ok, `status=${rA.status}`);
    const meA = await (await jarA('/api/me')).json();
    const cidA = meA.citizen.id;
    check('warga_peti_a punya citizen id', !!cidA, `citizen=${cidA}`);
    domA = await bootDom(BASE + '/#/dashboard', jarA);
    const docA = domA.window.document;
    const winA = domA.window;
    // Tutorial pemain baru menutup dulu (bila muncul) supaya overlay tidak menumpuk.
    if (!docA.querySelector('#tutorial-modal')?.hidden) docA.querySelector('#tutorial-skip')?.click();
    await sleep(400);
    const crateA = docA.querySelector('#btn-crate');
    const csA = () => winA.getComputedStyle(crateA);
    check('Peti baru: #btn-crate ada di DOM', !!crateA);
    check('Peti baru: terlihat (display flex, visibility visible)',
      !!crateA && csA().display === 'flex' && csA().visibility === 'visible', `display=${csA().display} visibility=${csA().visibility}`);
    check('Peti baru: opacity penuh (1, bukan .45 yang nyaris hilang)',
      !!crateA && csA().opacity === '1', `opacity=${csA().opacity}`);
    check('Peti baru: aktif (tidak disabled) + class ready + badge tampil',
      !!crateA && !crateA.disabled && crateA.classList.contains('ready') && !docA.querySelector('#badge-crate').hidden,
      `disabled=${crateA?.disabled} class=${crateA?.className} badgeHidden=${docA.querySelector('#badge-crate')?.hidden}`);

    // --- (2) Klik peti: klaim berhasil, peti tetap aktif + terlihat, tugas selesai.
    crateA.click();
    const claimedA = await waitFor(() => (docA.querySelector('#hud-gold')?.textContent || '') === '55', 5000);
    check('Klaim via peti: emas 50 → 55', claimedA, `emas=${docA.querySelector('#hud-gold')?.textContent}`);
    await sleep(600); // refreshMe() selesai — renderHUD jalan ulang.
    check('Peti sesudah klaim: class claimed + badge hilang',
      crateA.classList.contains('claimed') && docA.querySelector('#badge-crate').hidden, `class=${crateA.className}`);
    check('Peti sesudah klaim: TETAP aktif (tidak disabled) + opacity penuh',
      !crateA.disabled && winA.getComputedStyle(crateA).opacity === '1',
      `disabled=${crateA.disabled} opacity=${winA.getComputedStyle(crateA).opacity}`);
    const chronA = await api(jarA, '/api/chronicle');
    const claimTaskA = chronA.data.chapters?.[0]?.tasks?.find((t) => t.key === 'claim');
    check('Klaim: tugas Kronik claim selesai (API /api/chronicle)', claimTaskA?.done === true, `done=${claimTaskA?.done}`);
    {
      const db = new DatabaseSync(DB_PATH);
      check('Klaim: chronicle_done berisi claim (DB)', cidA && claimDone(db, cidA), `citizen=${cidA}`);
      db.close();
    }

    // --- (3) Keadaan macet warisan: sudah klaim hari ini tapi tugas belum tertandai.
    const jarB = makeJar();
    const rB = await api(jarB, '/api/auth/register', { email: 'petiB@test.local', password: 'rahasia123', username: 'warga_peti_b' });
    check('Daftar warga_peti_b (API)', rB.status === 200 && rB.data.ok, `status=${rB.status}`);
    const meB = await (await jarB('/api/me')).json();
    const cidB = meB.citizen.id;
    check('warga_peti_b punya citizen id', !!cidB, `citizen=${cidB}`);
    {
      const db = new DatabaseSync(DB_PATH);
      // Simulasi jendela bug lama: hadiah cair (last_claim_date = hari ini)
      // tapi penanda tugas tidak pernah tertulis.
      db.prepare('UPDATE citizens SET last_claim_date = ? WHERE id = ?').run(TODAY, cidB);
      db.prepare("DELETE FROM chronicle_done WHERE citizen_id = ? AND ckey = 'claim'").run(cidB);
      check('Setup macet: last_claim_date hari ini + tugas claim belum tertandai',
        !claimDone(db, cidB), `citizen=${cidB}`);
      db.close();
    }
    domB = await bootDom(BASE + '/#/dashboard', jarB);
    const docB = domB.window.document;
    const winB = domB.window;
    if (!docB.querySelector('#tutorial-modal')?.hidden) docB.querySelector('#tutorial-skip')?.click();
    await sleep(400);
    const crateB = docB.querySelector('#btn-crate');
    check('Peti macet: tetap terlihat penuh (opacity 1, bukan abu-abu .45)',
      !!crateB && winB.getComputedStyle(crateB).opacity === '1', `opacity=${winB.getComputedStyle(crateB)?.opacity}`);
    check('Peti macet: class claimed + badge hilang (sudah diklaim hari ini)',
      !!crateB && crateB.classList.contains('claimed') && docB.querySelector('#badge-crate').hidden, `class=${crateB?.className}`);
    check('Peti macet: TETAP aktif (tidak disabled) — bisa ditekan untuk penjelasan',
      !!crateB && !crateB.disabled, `disabled=${crateB?.disabled}`);
    // Klik peti yang sudah diklaim: server menolak 400, toast menjelaskan.
    crateB.click();
    const toastSeen = await waitFor(() => {
      const t = docB.querySelector('#toast');
      return t && !t.hidden && /sudah diambil/i.test(t.textContent || '');
    }, 5000);
    check('Peti macet: klik menampilkan toast "Pasokan hari ini sudah diambil"',
      toastSeen, `toast=${docB.querySelector('#toast')?.textContent}`);
    // Tugas memang masih belum tertandai (keadaan warisan) — tapi pemain kini
    // diberi penjelasan, bukan tombol mati tanpa respons.
    {
      const db = new DatabaseSync(DB_PATH);
      check('Peti macet: tugas claim masih belum tertandai (keadaan warisan, pulih besok)',
        cidB && !claimDone(db, cidB), `citizen=${cidB}`);
      db.close();
    }
    // Panduan Kronik menunjuk panah ke peti yang AKTIF (bukan tombol mati).
    const overlayB = await waitFor(() => docB.querySelector('#kronik-overlay'), 5000);
    check('Peti macet: overlay Kronik tampil di dashboard', !!overlayB);
    docB.querySelector('#kronik-overlay [data-kronik-guide]')?.click();
    const targetB = await waitFor(() => docB.querySelector('#btn-crate.kronik-guide-target'), 8000);
    check('Peti macet: panduan menunjuk #btn-crate', !!targetB);
    check('Peti macet: target panduan AKTIF (tidak disabled)',
      !!targetB && !docB.querySelector('#btn-crate').disabled,
      `disabled=${docB.querySelector('#btn-crate')?.disabled}`);

    // --- (4) Statis: kode sudah diperbaiki.
    const css = await (await fetch(BASE + '/css/style.css')).text();
    check('CSS: tidak ada lagi .crate-btn:disabled { opacity: .45 }',
      !/\.crate-btn:disabled\s*\{\s*opacity:\s*\.45/.test(css));
    const js = fs.readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
    check('renderHUD: tidak lagi men-disable peti (crate.disabled = !canClaim hilang)',
      !/crate\.disabled\s*=\s*!canClaim/.test(js));
    const hintMatch = js.match(/claim:\s*'([^']+)'/);
    check('Panduan: teks claim tidak lagi menyebut "tab kecil di bawah header"',
      !!hintMatch && !/tab kecil di bawah header/.test(hintMatch[1]), hintMatch?.[1] || '(tidak ketemu)');
    check('Panduan: teks claim menyebut lokasi sebenarnya (di samping tombol menu)',
      !!hintMatch && /tombol menu/.test(hintMatch[1]), hintMatch?.[1] || '(tidak ketemu)');
    const core = fs.readFileSync(new URL('../src/api-core.js', import.meta.url), 'utf8');
    const claimStart = core.indexOf("app.post('/api/claim'");
    const claimEnd = core.indexOf('res.json({ ok: true, reward', claimStart);
    const claimSrc = claimStart >= 0 && claimEnd > claimStart ? core.slice(claimStart, claimEnd) : '';
    check('Server: INSERT chronicle_done ada DI DALAM transaksi /api/claim (sebelum res.json)',
      /INSERT INTO chronicle_done/.test(claimSrc) && /ON CONFLICT DO NOTHING/.test(claimSrc));
    check('Server: penanda pasca-tx (chronicleDone setelah commit) sudah dihapus',
      !/await chronicleDone\(locked\.row, 'claim'\)/.test(core));
  } finally {
    if (domA) domA.window.close();
    if (domB) domB.window.close();
    stop();
  }
  console.log(`\n[peti-header-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
