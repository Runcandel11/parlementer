// Parlementer — tes DOM penanda tab aktif di bar bawah HP (v6.0.18, Lane 13).
// Membuktikan (di jsdom + server sungguhan):
//   (1) /api/world melaporkan versi 6.0.19;
//   (2) Tab aktif punya pil emas di atasnya: .bottom-nav-item::before
//       (pil 26×3px, gradasi emas, scaleX 0 + opacity 0 saat tidak aktif)
//       dan .bottom-nav-item.active::before mengembang ke scaleX(1) +
//       opacity 1 — pola "sliding indicator" navigasi bawah ala Magic
//       Navigation (logicalpython.com/magic-navigation) + Mobile Tab Bar
//       (motion.vibeboxph.com — pil aksen meluncur antar tab, 280 ms ease);
//       di sini pil per-item (tanpa JS ukur posisi) supaya tetap aman
//       saat lebar layar berubah / rotasi HP; hanya transform + opacity
//       (GPU), tanpa properti layout yang dianimasikan;
//   (3) Ikon tab aktif terangkat 2px (.bottom-nav-item.active .bn-ico
//       translateY(-2px)) — pola icon lift Magic Navigation;
//   (4) Pil TIDAK muncul di tombol Menu (tidak pernah .active) dan tidak
//       menghalangi ketukan (pointer-events: none);
//   (5) prefers-reduced-motion mematikan transisi pil + ikon (tetap tampil
//       instan, tanpa gerakan);
//   (6) Perilaku lama utuh: 6 tombol, tab aktif mengikuti route saat klik.
// Catatan jujur: jsdom tidak menjalankan animasi sungguhan, jadi "pil
// mengembang" dibuktikan lewat nilai CSS-nya + kelas .active yang ditempel
// JS (pola yang sama seperti chat-anim-dom). Periksa visual akhir di HP.
// Jalankan: node test/bottom-nav-indicator-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3483);
const DB_PATH = testDbPath('/tmp/parlementer-bottom-nav-indicator-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.20';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

let cookie = '';
async function jarFetch(url, opts = {}) {
  const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
  const res = await fetch(full, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return res;
}

async function bootDom(url) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = jarFetch; },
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
const activeTab = (dom) => dom.window.document.querySelector('#bottom-nav .bottom-nav-item.active')?.dataset.route || null;

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bottom-nav-indicator-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bottom-nav-indicator-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bottom-nav-indicator-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 6.0.19', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2)+(3)+(4)+(5) CSS yang disajikan server ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    check('CSS: .bottom-nav-item position:relative (jangkar pil)',
      /\.bottom-nav-item\s*\{[^}]*position:\s*relative;/.test(css));
    const pill = css.match(/\.bottom-nav-item::before\s*\{[^}]*\}/);
    check('CSS: aturan pil .bottom-nav-item::before ada', !!pill);
    check('CSS: pil 26×3px, sudut membulat, gradasi emas',
      !!pill && /width:\s*26px;[^}]*height:\s*3px;[^}]*border-radius:\s*999px;[^}]*background:\s*linear-gradient\(90deg,\s*var\(--gold-bright\),\s*var\(--gold\)\)/.test(pill[0]), pill ? '' : 'aturan pil tidak ditemukan');
    check('CSS: pil tidak aktif scaleX(0) + opacity 0',
      !!pill && /transform:\s*translateX\(-50%\)\s*scaleX\(0\);[^}]*opacity:\s*0;/.test(pill[0]));
    check('CSS: transisi pil hanya transform + opacity (GPU, tanpa layout)',
      !!pill && /transition:\s*transform var\(--motion-card\) var\(--motion-ease-out\), opacity var\(--motion-hover\) ease;/.test(pill[0]));
    check('CSS: pil tidak menghalangi ketukan (pointer-events: none)',
      !!pill && /pointer-events:\s*none;/.test(pill[0]));
    check('CSS: .bottom-nav-item.active::before mengembang scaleX(1) + opacity 1',
      /\.bottom-nav-item\.active::before\s*\{\s*transform:\s*translateX\(-50%\)\s*scaleX\(1\);\s*opacity:\s*1;\s*\}/.test(css));
    check('CSS: ikon tab aktif terangkat 2px (translateY(-2px))',
      /\.bottom-nav-item\.active\s+\.bn-ico\s*\{\s*color:\s*var\(--gold-bright\);\s*transform:\s*translateY\(-2px\);\s*\}/.test(css));
    check('CSS: .bn-ico punya transisi transform (ikon naik dengan halus)',
      /\.bottom-nav-item\s+\.bn-ico\s*\{[^}]*transition:\s*transform var\(--motion-hover\) ease/.test(css));
    const rm = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g) || [];
    check('reduced-motion: transisi pil + ikon dimatikan',
      rm.join('\n').includes('.bottom-nav-item::before, .bottom-nav-item .bn-ico { transition: none; }'));

    // --- (6) jsdom: daftar, boot, klik tab ---
    const reg = await jarFetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'navind@test.local', password: 'rahasia123', username: 'nav_ind' }),
    });
    check('daftar warga tes berhasil', reg.status === 200 && !!cookie, `status=${reg.status}`);

    dom = await bootDom(BASE + '/#/dashboard');
    const { document } = dom.window;
    const tabs = [...document.querySelectorAll('#bottom-nav .bottom-nav-item')];
    check('bar bawah berisi 6 tombol (5 tab + Menu)', tabs.length === 6, `tombol=${tabs.length}`);
    check('route #/dashboard: tab Dashboard aktif', activeTab(dom) === 'dashboard', `aktif=${activeTab(dom)}`);
    check('tombol Menu tidak punya data-route (tidak pernah jadi tab aktif)',
      !!document.querySelector('#bottom-nav-menu') && !document.querySelector('#bottom-nav-menu').dataset.route);

    document.querySelector('#bottom-nav .bottom-nav-item[data-route="jobs"]')?.click();
    await sleep(1500);
    check('klik Pekerjaan: tab Pekerjaan jadi aktif (pil pindah)', activeTab(dom) === 'jobs', `aktif=${activeTab(dom)}`);
    check('klik Pekerjaan: Dashboard tidak lagi aktif',
      !document.querySelector('#bottom-nav .bottom-nav-item[data-route="dashboard"]').classList.contains('active'));
    check('klik Pekerjaan: Menu tetap tidak aktif',
      !document.querySelector('#bottom-nav-menu').classList.contains('active'));

    document.querySelector('#bottom-nav .bottom-nav-item[data-route="market"]')?.click();
    await sleep(1500);
    check('klik Ekonomi: tab Ekonomi jadi aktif (pil pindah lagi)', activeTab(dom) === 'market', `aktif=${activeTab(dom)}`);
    check('klik Ekonomi: Pekerjaan tidak lagi aktif',
      !document.querySelector('#bottom-nav .bottom-nav-item[data-route="jobs"]').classList.contains('active'));
    check('tab aktif selalu tepat satu', document.querySelectorAll('#bottom-nav .bottom-nav-item.active').length === 1,
      `n=${document.querySelectorAll('#bottom-nav .bottom-nav-item.active').length}`);
  } finally {
    if (dom) { try { dom.window.close(); } catch {} }
    stop();
  }

  console.log(`[bottom-nav-indicator-dom] ${passed} lolos, ${failed} gagal`);
  if (failed) process.exitCode = 1;
}

main();
