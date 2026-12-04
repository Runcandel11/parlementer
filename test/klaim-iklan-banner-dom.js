// Parlementer — tes DOM regresi bug #102: klaim hadiah banner Monetag +15
// emas gagal padahal tombol KLAIM muncul (laporan AriAlfandi #bug-reports
// 4 Des 2026 13:58 WIB: "ga bisa klaim padahal dah muncul").
// Akar penyebab (di public/js/app.js, viewMonetagBannerAd): begitu hitung
// mundur 10 detik selesai, tombol klaim AKTIF dan interval hitungan
// DIHENTIKAN — tapi MutationObserver tetap aktif dengan watch.counting
// masih true. Bila kartu iklan Monetag lalu ditutup/berganti (kartu
// In-Page Push memang bisa hilang sendiri), observer memanggil
// resetCountdown() yang membatalkan token (watch.token = null) TANPA
// menonaktifkan tombol. Tombol tetap terlihat bisa diklik, tapi kliknya
// mengirim { token: null } → server 400 "Token banner tidak valid."
// Membuktikan (di jsdom + server sungguhan, iklan MOCK seperti ads-dom):
//   (1) Iklan mock tampil → 10 detik → tombol klaim AKTIF.
//   (2) Iklan mock DITUTUP (dihapus dari dokumen iframe) → tombol klaim
//       HARUS kembali NONAKTIF (sebelum perbaikan: tetap aktif = BUG).
//   (3) Klik tombol setelah iklan ditutup TIDAK BOLEH mengirim klaim
//       dengan token null ke server (sebelum perbaikan: satu POST
//       /api/ads/banner/reward dengan token null → 400; emas tetap).
//   (4) Pemulihan: iklan BARU tampil → hitung mundur 10 detik jalan lagi
//       → tombol AKTIF → klik memberi +15 emas (alur normal tidak rusak).
// Jalankan: scripts/test-lane.sh node test/klaim-iklan-banner-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3498);
const DB_PATH = testDbPath('/tmp/parlementer-klaim-iklan-banner-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.39';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '')
    .replace(/<script[^>]*src="[^\"]*(?:quge5\.com|5gvci\.com)[^\"]*"[^>]*>\s*<\/script>/g, '')
    .replace(/<script>(?:(?!<\/script>)[\s\S])*?dataset\.zone[\s\S]*?<\/script>/g, '');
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

async function waitFrameDoc(frameEl) {
  let frameDoc = null;
  for (let i = 0; i < 40 && !frameDoc; i++) {
    try { frameDoc = frameEl?.contentDocument?.body ? frameEl.contentDocument : null; } catch { frameDoc = null; }
    if (!frameDoc) await sleep(250);
  }
  return frameDoc;
}

function mockAdEl(frameDoc, side = 'right') {
  const el = frameDoc.createElement('div');
  el.className = 'monetag-inpage-push';
  el.setAttribute('style', `position:fixed;bottom:10px;${side}:10px;`);
  el.innerHTML = '<a href="https://example.com/iklan"><img src="https://example.com/i.png" alt="">Promo mock</a>';
  return el;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[klaim-iklan-banner-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'klaim-iklan-banner-dom-test-secret', ADINPLAY_PROPERTY_ID: '', ADSENSE_BANNER_SLOT: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.39', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar(BASE);
    // Mata-matai POST klaim banner: catat body tiap panggilan
    // /api/ads/banner/reward yang keluar dari DOM.
    const rewardCalls = [];
    const spyFetch = async (url, opts = {}) => {
      if (typeof url === 'string' && url.includes('/api/ads/banner/reward')) {
        try { rewardCalls.push(JSON.parse(opts.body || '{}')); } catch { rewardCalls.push({ unparsable: true }); }
      }
      return jar(url, opts);
    };
    let r = await api(jar, '/api/auth/register', { email: 'kib@test.local', password: 'rahasia123', username: 'warga_kib' });
    check('Daftar warga_kib (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const bn = (await api(jar, '/api/me')).data.ads?.banner || {};
    check('/api/me: banner Monetag aktif', bn.enabled === true && bn.provider === 'monetag', `provider=${bn.provider}`);

    dom = await bootDom(BASE + '/#/ads', spyFetch, BASE);
    const document = dom.window.document;
    const goldOf = async () => (await api(jar, '/api/me')).data.citizen?.gold;
    const goldBefore = await goldOf();

    // --- (1) Iklan tampil → tombol aktif setelah 10 detik ---
    const frameEl = document.querySelector('#ad-monetag-frame');
    check('Iframe #ad-monetag-frame ADA di #/ads', !!frameEl);
    const frameDoc = await waitFrameDoc(frameEl);
    check('Dokumen iframe iklan siap', !!frameDoc);
    const mockAd = mockAdEl(frameDoc, 'right');
    frameDoc.body.appendChild(mockAd);
    await sleep(13000);
    let claimBtn = document.querySelector('#btn-claim-banner');
    check('Iklan mock tampil: tombol klaim AKTIF setelah 10 detik', claimBtn?.disabled === false, `disabled=${claimBtn?.disabled}`);

    // --- (2) Iklan DITUTUP sebelum diklik → tombol HARUS nonaktif lagi ---
    mockAd.remove();
    await sleep(1500);
    claimBtn = document.querySelector('#btn-claim-banner');
    check('Iklan ditutup: tombol klaim kembali NONAKTIF', claimBtn?.disabled === true, `disabled=${claimBtn?.disabled}`);
    check('Iklan ditutup: status menyebut menunggu iklan lagi',
      (document.querySelector('#banner-status')?.textContent || '').includes('menunggu iklan Monetag'),
      document.querySelector('#banner-status')?.textContent);

    // --- (3) Klik setelah iklan ditutup: TIDAK BOLEH ada klaim token null ---
    const callsBefore = rewardCalls.length;
    claimBtn?.click();
    await sleep(1500);
    const nullTokenCalls = rewardCalls.slice(callsBefore).filter((c) => !c.token || typeof c.token !== 'string');
    check('Klik setelah iklan ditutup: tidak ada klaim token null ke server', nullTokenCalls.length === 0, `nullTokenCalls=${nullTokenCalls.length}`);
    check('Klik setelah iklan ditutup: emas tidak berubah', (await goldOf()) === goldBefore, `gold=${await goldOf()} (sebelum ${goldBefore})`);

    // --- (4) Pemulihan: iklan BARU tampil → hitung mundur lagi → klaim +15 ---
    const mockAd2 = mockAdEl(frameDoc, 'left');
    frameDoc.body.appendChild(mockAd2);
    await sleep(13000);
    claimBtn = document.querySelector('#btn-claim-banner');
    check('Iklan baru tampil: tombol klaim AKTIF lagi setelah 10 detik', claimBtn?.disabled === false, `disabled=${claimBtn?.disabled}`);
    claimBtn?.click();
    await sleep(1500);
    check('Klik klaim iklan baru: +15 emas', (await goldOf()) === goldBefore + 15, `gold=${await goldOf()} (sebelum ${goldBefore})`);
    const validCalls = rewardCalls.filter((c) => typeof c.token === 'string' && c.token.length === 64);
    check('Klaim yang terkirim memakai token 64 hex yang valid', validCalls.length >= 1, `validCalls=${validCalls.length}`);
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[klaim-iklan-banner-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
