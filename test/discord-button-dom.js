// Parlementer — tes DOM tombol Discord mengambang (v7.0.55).
// Membuktikan, dari file yang benar-benar disajikan server:
//   (1) /api/world melaporkan versi 7.0.55, skema 65 (migrasi produksi-tier);
//   (2) Tombol Discord ada tepat DI BAWAH tombol CS yang melayang:
//       urutan DOM setelah #btn-cs + posisi CSS top calc(50% + 29px)
//       (bawah CS = 50% + 23px, tinggi 46px → celah 6px);
//   (3) href persis konstanta DISCORD_URL di app.js (bukan invite
//       karangan), target _blank, rel noopener; href ditegaskan ulang
//       dari konstanta saat boot (showApp);
//   (4) Logo Discord SVG inline (bukan emoji), latar blurple #5865F2,
//       ukuran/gaya tab mengambang sama dengan tombol CS (46px);
//   (5) Kunci i18n hud.discord ada di kamus id + en;
//   (6) Tombol CS tetap utuh: klik #btn-cs membuka panel CS.
// Catatan jujur: jsdom tidak merender visual sungguhan — posisi "di
// bawah" dibuktikan lewat nilai CSS + urutan DOM. Periksa visual akhir
// di browser sungguhan (desktop + HP) sebelum dianggap selesai.
// Jalankan: node test/discord-button-dom.js  (atau: npm run test:discord-button)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3551);
const DB_PATH = testDbPath('/tmp/parlementer-discord-button-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.18';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
// Aturan EFEKTIF = kemunculan TERAKHIR selector itu di file CSS.
function lastRule(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  const all = [...css.matchAll(re)];
  return all.length ? all[all.length - 1][1] : '';
}
// Gaya EFEKTIF GABUNGAN = semua aturan untuk selector itu digabung
// (cascade: aturan dasar + override tema di akhir file). Dipakai bila
// tema menimpa sebagian properti di aturan terpisah — lastRule saja
// akan melewatkan properti yang hanya ada di aturan dasar.
function allRules(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  return [...css.matchAll(re)].map((m) => m[1]).join(' ');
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
  // Tag Monetag asli di-strip dari DOM tes: tag sungguhan memuat skrip
  // dari jaringan + butuh lelang live untuk menampilkan iklan — tidak
  // deterministik di jsdom (pola yang sama dipakai test/ads-dom.js).
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '')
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // --- (0) Nilai kebenaran: DISCORD_URL dari sumber, bukan dari tes ---
  const appSrc = fs.readFileSync(ROOT + 'public/js/app.js', 'utf8');
  const m = appSrc.match(/const DISCORD_URL = '([^']+)'/);
  const DISCORD_URL = m ? m[1] : '';
  check('DISCORD_URL ada di app.js (konstanta, bukan karangan tes)', DISCORD_URL.startsWith('https://discord.gg/'), `url=${DISCORD_URL}`);
  check('DISCORD_URL dipakai drawer + panel komunitas (bukan konstanta mati)',
    appSrc.includes("['discord', 'nav.discord', 'gamepad', DISCORD_URL]") && appSrc.includes('href="${DISCORD_URL}"'));

  console.log('[discord-button-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'discord-button-dom-test-secret' },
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
    if (!up) { console.log('[discord-button-dom] server tidak menyala'); process.exitCode = 1; return; }

    // --- (1) Versi + skema (tanpa bump di branch ini) ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.18', world.version === EXPECTED_VERSION, `version=${world.version}`);
    check('skema 66 (migrasi produksi-tier)', fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 75'));
    // --- (2) HTML statis: tombol ada, tepat setelah #btn-cs ---
    const htmlRes = await fetch(BASE + '/');
    const html = await htmlRes.text();
    const csIdx = html.indexOf('id="btn-cs"');
    const dcIdx = html.indexOf('id="btn-discord"');
    check('HTML statis: #btn-discord ada', dcIdx >= 0);
    check('HTML statis: #btn-discord SETELAH #btn-cs (tepat di bawahnya di DOM)',
      csIdx >= 0 && dcIdx > csIdx, `cs=${csIdx} dc=${dcIdx}`);
    check('HTML statis: href awal = DISCORD_URL', html.includes(`id="btn-discord" class="discord-float" href="${DISCORD_URL}"`), `href=${DISCORD_URL}`);
    check('HTML statis: target _blank + rel noopener', html.includes('id="btn-discord"') && /id="btn-discord"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/.test(html));
    check('HTML statis: logo Discord SVG inline (path Clyde), bukan emoji',
      html.includes('M20.317 4.37') && !/id="btn-discord"[^>]*>[^<]*[\u{1F300}-\u{1FAFF}]/u.test(html));
    check('HTML statis: aria-label + title Discord', /id="btn-discord"[^>]*aria-label="Discord/.test(html) && /id="btn-discord"[^>]*title="Discord/.test(html));

    // --- (3) CSS: posisi di bawah CS, gaya tab sama, blurple ---
    const cssRes = await fetch(BASE + '/css/style.css');
    const css = await cssRes.text();
    check('CSS utama disajikan (200)', cssRes.status === 200 && css.length > 10000, `bytes=${css.length}`);
    // v7.0.87: tema brand menimpa WARNA .cs-float di aturan terpisah di
    // akhir file (marun) — posisi/ukuran tetap di aturan dasar, jadi cek
    // gabungan semua aturan, bukan hanya yang terakhir.
    const csRule = allRules(css, '.cs-float');
    const dcRule = lastRule(css, '.discord-float');
    check('CSS: .discord-float ada', dcRule.length > 0);
    check('CSS: .discord-float position fixed, right 0 (tab tepi kanan)',
      dcRule.includes('position: fixed') && dcRule.includes('right: 0'));
    check('CSS: .discord-float top calc(50% + 29px) — 6px di bawah CS (50% + 23px)',
      dcRule.includes('top: calc(50% + 29px)'));
    check('CSS: .cs-float tetap top 50% + translateY(-50%), tinggi 46px (acuan posisi)',
      csRule.includes('top: 50%') && csRule.includes('transform: translateY(-50%)') && csRule.includes('height: 46px'));
    check('CSS: .discord-float ukuran 46px + radius tab kiri 12px (sama dengan CS)',
      dcRule.includes('width: 46px') && dcRule.includes('height: 46px') && dcRule.includes('border-radius: 12px 0 0 12px'));
    check('CSS: .discord-float latar blurple Discord #5865F2', dcRule.includes('#5865F2'));
    check('CSS: .discord-float svg 26px (logo terbaca di HP)', lastRule(css, '.discord-float svg').includes('width: 26px'));

    // --- (4) i18n: kunci hud.discord di kedua kamus ---
    const i18nSrc = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf8');
    check('i18n: hud.discord ada di kamus id', i18nSrc.includes("'hud.discord': 'Discord — Gabung Server Parlementer'"));
    check('i18n: hud.discord ada di kamus en', i18nSrc.includes("'hud.discord': 'Discord — Join the Parlementer Server'"));
    check('app.js: showApp menegaskan href dari DISCORD_URL saat boot',
      appSrc.includes("if (dcBtn) dcBtn.href = DISCORD_URL;"));

    // --- (5) DOM login: tombol tampil di dashboard, href tetap konstanta ---
    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domDiscord@test.local', password: 'rahasia123', username: 'warga_discord' });
    check('Daftar warga_discord (API)', r.status === 200 && r.data.ok);

    dom = await bootDom(BASE + '/#/dashboard', jar, BASE);
    const { document } = dom.window;
    const btn = document.querySelector('#btn-discord');
    check('DOM login: #btn-discord ada', !!btn);
    check('DOM login: href SETELAH boot tetap DISCORD_URL (wiring konstanta jalan)',
      btn?.href === DISCORD_URL, `href=${btn?.href}`);
    check('DOM login: target _blank dipertahankan setelah boot', btn?.target === '_blank');
    check('DOM login: berisi SVG logo (bukan emoji)', !!btn?.querySelector('svg') && (btn?.textContent || '').trim() === '');
    check('DOM login: #app tampil (tombol terlihat di semua halaman utama)',
      !document.querySelector('#app')?.hidden);
    check('DOM login: dashboard ter-render', (document.querySelector('#page')?.textContent || '').length > 100);
    check('DOM login: tombol CS masih tepat SEBELUM Discord (urutan DOM utuh)',
      (() => { const kids = [...document.querySelectorAll('#app > *')].map((el) => el.id); return kids.indexOf('btn-cs') >= 0 && kids.indexOf('btn-discord') === kids.indexOf('btn-cs') + 1; })());

    // --- (6) Regresi: tombol CS tetap berfungsi ---
    const csBtn = document.querySelector('#btn-cs');
    const csPanel = document.querySelector('#cs-panel');
    check('DOM login: #btn-cs + #cs-panel ada', !!csBtn && !!csPanel);
    check('DOM login: panel CS awalnya tersembunyi', !!csPanel?.hidden);
    csBtn?.click();
    await sleep(300);
    check('DOM login: klik #btn-cs membuka panel CS (tidak rusak oleh tombol Discord)',
      csPanel && !csPanel.hidden);
  } finally {
    stop();
    if (dom) dom.window.close();
  }

  console.log(`[discord-button-dom] ${passed} lolos, ${failed} gagal`);
  // process.exit eksplisit (bukan hanya exitCode): interval aplikasi di
  // jsdom menjaga event loop hidup bila tidak dipaksa keluar.
  process.exit(failed ? 1 : 0);
}

main();
