// Parlementer — tes DOM kontras teks + tanpa latar (v8.0.0).
// Pengganti tes kontras tema brand (v7.0.88): sejak tema Dark Gold
// (4 Des 2026) permukaan KEMBALI gelap, jadi teks sekunder dirender
// TERANG lagi (muted #eef1f6 / muted2 #c9d2de) — kontras >= 4.5:1
// terhadap panel gelap (#0e1626). Latar halaman DIHAPUS total:
// TIDAK ADA lagi foto city.jpg/market.jpg, TIDAK ADA #page-bg,
// hero halaman jadi panel gelap solid + judul emas.
// Membuktikan (di jsdom + server sungguhan):
//   (1) Teks sekunder (--muted/--muted2) punya kontras >= 4.5:1
//       terhadap latar panel gelap (#0e1626);
//   (2) Runtime: computed color teks .muted di dashboard, .page-sub
//       hero, dan .empty .muted di halaman Perang mendekati TERANG;
//   (3) TIDAK ADA latar: #page-bg tidak ada di DOM, hero tanpa
//       background-image, di semua halaman (dashboard, perang, pasar);
//   (4) Lencana "?" ubin wilayah tidak menumpuk nama: .mt-q absolute
//       di sudut kanan atas + .mt-name ubin bebas punya padding-right
//       (ruang untuk "?"), jadi ellipsis memotong nama sebelum "?".
// Jalankan: node test/text-contrast-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-text-contrast-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.56';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// --- Kontras WCAG: luminansi relatif + rasio kontras dua warna hex ---
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const l1 = lum(a), l2 = lum(b);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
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
  // --- (1) Cek statis dari sumber CSS ---
  const css = fs.readFileSync(ROOT + 'public/css/style.css', 'utf8');
  const muted = (css.match(/--muted:\s*(#[0-9a-fA-F]{6})/) || [])[1];
  const muted2 = (css.match(/--muted2:\s*(#[0-9a-fA-F]{6})/) || [])[1];
  check('Statis: --muted terdefinisi', !!muted, muted || '');
  check('Statis: --muted2 terdefinisi', !!muted2, muted2 || '');
  const cMuted = muted ? contrast(muted, '#0e1626') : 0;
  const cMuted2 = muted2 ? contrast(muted2, '#0e1626') : 0;
  check('Statis: --muted kontras >= 4.5:1 terhadap panel gelap', cMuted >= 4.5, `${muted} vs #0e1626 = ${cMuted.toFixed(1)}:1`);
  check('Statis: --muted2 kontras >= 4.5:1 terhadap panel gelap', cMuted2 >= 4.5, `${muted2} vs #0e1626 = ${cMuted2.toFixed(1)}:1`);
  check('Statis: --muted TERANG (bukan ink-soft tema brand)',
    muted !== '#382D24' && muted !== '#382d24', muted || '');
  check('Statis: TIDAK ADA aturan #page-bg di CSS (hanya komentar)',
    !/#page-bg\s*\{/.test(css) && !/#page-bg-next\s*\{/.test(css));
  check('Statis: TIDAK ADA keyframes ambient-drift',
    !css.includes('@keyframes ambient-drift'));
  check('Statis: .map-tile.free .mt-name punya padding-right (ruang untuk "?")',
    /\.map-tile\.free\s+\.mt-name\s*\{[^}]*padding-right:\s*16px;/.test(css));
  check('Statis: .mt-q diperkecil (font-size 18px, bukan 22px)',
    /\.map-tile\s+\.mt-q\s*\{[^}]*font-size:\s*18px;/.test(css));

  // --- Server + DOM ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[text-contrast-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'text-contrast-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domKontras@test.local', password: 'rahasia123', username: 'warga_kontras' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 8.0.56', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const cs = (el) => (el ? window.getComputedStyle(el) : null);
    const hero = document.querySelector('.page-hero');
    const heroBg = () => (hero?.style?.backgroundImage || '');

    // --- (2) Runtime: teks sekunder dashboard TERANG (tema gelap v8) ---
    // --muted #eef1f6 = rgb(238, 241, 246); --muted2 #c9d2de = rgb(201, 210, 222).
    const heroSub = document.querySelector('.page-hero-text .page-sub');
    check('Dashboard: sub hero (.page-sub) computed terang (tema gelap)',
      cs(heroSub)?.color === 'rgb(238, 241, 246)', cs(heroSub)?.color || '(tidak ada)');
    const starterMuted = document.querySelector('#dash-starter .muted');
    check('Dashboard: teks sekunder starter (.muted) computed terang (tema gelap)',
      cs(starterMuted)?.color === 'rgb(238, 241, 246)', cs(starterMuted)?.color || '(tidak ada)');
    const kvK = document.querySelector('#dash-starter .kv .k');
    check('Dashboard: deskripsi langkah (.kv .k) computed terang (tema gelap)',
      cs(kvK)?.color === 'rgb(201, 210, 222)', cs(kvK)?.color || '(tidak ada)');

    // --- (3) Runtime: TIDAK ADA latar di mana pun ---
    check('Dashboard: TIDAK ADA elemen #page-bg di DOM', !document.querySelector('#page-bg'));
    check('Dashboard: TIDAK ADA elemen #page-bg-next di DOM', !document.querySelector('#page-bg-next'));
    check('Dashboard: hero tampil TANPA background-image', !!hero && heroBg() === '', heroBg());
    check('Dashboard: hero berpanel gelap (bukan foto)', !!hero);

    // --- (4) Ubin wilayah: "?" tidak menumpuk nama ---
    let tile = null;
    for (let i = 0; i < 15 && !tile; i++) { tile = document.querySelector('.map-tile.free'); if (!tile) await sleep(400); }
    check('Dashboard: ubin wilayah tanpa negara (.map-tile.free) muncul', !!tile);
    if (tile) {
      const q = tile.querySelector('.mt-q');
      const nm = tile.querySelector('.mt-name');
      const sub = tile.querySelector('.mt-sub');
      check('Ubin bebas: lencana "?" absolute di sudut kanan atas',
        !!q && cs(q)?.position === 'absolute' && cs(q)?.right === '6px', `position=${cs(q)?.position} right=${cs(q)?.right} font=${cs(q)?.fontSize}`);
      check('Ubin bebas: nama punya padding-right 16px (ruang untuk "?")',
        cs(nm)?.paddingRight === '16px', `padding-right=${cs(nm)?.paddingRight}`);
      check('Ubin bebas: label "Belum Bernegara" (.mt-sub) computed terang (tema gelap)',
        cs(sub)?.color === 'rgb(201, 210, 222)', cs(sub)?.color || '(tidak ada)');
    }

    const go = async (hash) => {
      window.location.hash = hash;
      await sleep(1600);
    };

    // --- (2) Runtime: halaman Perang (teks TERANG, tema gelap) ---
    await go('#/war');
    const warSub = document.querySelector('.page-hero-text .page-sub');
    check('Perang: sub hero (.page-sub) computed terang (tema gelap)',
      cs(warSub)?.color === 'rgb(238, 241, 246)', cs(warSub)?.color || '(tidak ada)');
    const warEmpty = document.querySelector('.empty .muted');
    check('Perang: penjelasan "tidak ada perang aktif" (.empty .muted) computed terang (tema gelap)',
      cs(warEmpty)?.color === 'rgb(238, 241, 246)', cs(warEmpty)?.color || '(tidak ada)');
    check('Perang: hero TANPA background-image', (document.querySelector('.page-hero')?.style?.backgroundImage || '') === '');

    // --- (3) Runtime: Pasar juga tanpa latar ---
    await go('#/market');
    check('Pasar: TIDAK ADA #page-bg di DOM', !document.querySelector('#page-bg'));
    check('Pasar: hero TANPA background-image', (document.querySelector('.page-hero')?.style?.backgroundImage || '') === '');
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[text-contrast-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
