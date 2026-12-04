// Parlementer — tes DOM kontras teks + latar pasar (v5.7.5).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Teks sekunder (--muted/--muted2) punya kontras >= 4.5:1
//       terhadap latar panel gelap (#0e1626) — perbaikan laporan bos
//       28 Nov 2026 21:04 WIB (screenshot HP: teks abu-abu #8b98ad/#5c6b84
//       tidak terbaca di atas kartu kaca + foto latar, di dashboard,
//       halaman Perang, dan ubin wilayah). Sejak tema brand Early Modern
//       Industrial (v7.0.88): permukaan jadi parchment terang, jadi teks
//       sekunder dirender GELAP (ink-soft #382D24) — kontras ~8:1
//       terhadap parchment, tetap >= 4.5:1.
//   (2) Runtime: computed color teks .muted di dashboard, .page-sub hero,
//       dan .empty .muted di halaman Perang mendekati GELAP (ink-soft).
//   (3) Latar Pasar BERBEDA dari dashboard: dashboard city.jpg, pasar
//       market.jpg (URL berbeda) + overlay pasar lebih terang
//       (#page-bg[data-bg="market"]::after, alpha lebih kecil dari overlay
//       default) supaya bedanya kelihatan — perintah bos yang sama.
//   (4) Lencana "?" ubin wilayah tidak menumpuk nama: .mt-q absolute di
//       sudut kanan atas + .mt-name ubin bebas punya padding-right (ruang
//       untuk "?"), jadi ellipsis memotong nama sebelum "?".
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
const EXPECTED_VERSION = '7.0.96';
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
  check('Statis: .page-hero-text .page-sub putih (#ffffff)',
    /\.page-hero-text\s+\.page-sub\s*\{[^}]*color:\s*#ffffff;/.test(css));
  const mkt = (css.match(/#page-bg\[data-bg="market"\]::after\s*\{([^}]*)\}/) || [])[1] || '';
  check('Statis: overlay khusus pasar ada (#page-bg[data-bg="market"]::after)', !!mkt, mkt.slice(0, 60));
  if (mkt) {
    const alphas = [...mkt.matchAll(/rgba\(7,11,20,([\d.]+)\)/g)].map((m) => Number(m[1]));
    check('Statis: overlay pasar LEBIH TERANG dari overlay default (.86/.70/.84)',
      alphas.length === 3 && alphas[0] < 0.86 && alphas[1] < 0.7 && alphas[2] < 0.84,
      `alpha pasar=${alphas.join('/')}`);
  }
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
    check('API /api/world: versi 7.0.96', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const cs = (el) => (el ? window.getComputedStyle(el) : null);
    const bgEl = document.querySelector('#page-bg');
    const bgOf = () => (bgEl?.style?.backgroundImage || '');

    // --- (2) Runtime: teks sekunder dashboard GELAP (tema brand) ---
    const heroSub = document.querySelector('.page-hero-text .page-sub');
    check('Dashboard: sub hero (.page-sub) computed gelap (tema brand)',
      cs(heroSub)?.color === 'rgb(56, 45, 36)', cs(heroSub)?.color || '(tidak ada)');
    const starterMuted = document.querySelector('#dash-starter .muted');
    check('Dashboard: teks sekunder starter (.muted) computed gelap (tema brand)',
      cs(starterMuted)?.color === 'rgb(56, 45, 36)', cs(starterMuted)?.color || '(tidak ada)');
    const kvK = document.querySelector('#dash-starter .kv .k');
    check('Dashboard: deskripsi langkah (.kv .k) computed gelap (tema brand)',
      cs(kvK)?.color === 'rgb(56, 45, 36)', cs(kvK)?.color || '(tidak ada)');
    check('Dashboard: latar city.jpg', bgOf().includes('city.jpg'), bgOf());
    check('Dashboard: #page-bg data-bg=city', bgEl?.dataset?.bg === 'city', bgEl?.dataset?.bg || '');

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
      check('Ubin bebas: label "Belum Bernegara" (.mt-sub) computed gelap (tema brand)',
        cs(sub)?.color === 'rgb(92, 74, 56)', cs(sub)?.color || '(tidak ada)');
    }

    const go = async (hash) => {
      window.location.hash = hash;
      await sleep(1600);
    };

    // --- (2) Runtime: halaman Perang (teks GELAP, tema brand) ---
    await go('#/war');
    const warSub = document.querySelector('.page-hero-text .page-sub');
    check('Perang: sub hero (.page-sub) computed gelap (tema brand)',
      cs(warSub)?.color === 'rgb(56, 45, 36)', cs(warSub)?.color || '(tidak ada)');
    const warEmpty = document.querySelector('.empty .muted');
    check('Perang: penjelasan "tidak ada perang aktif" (.empty .muted) computed gelap (tema brand)',
      cs(warEmpty)?.color === 'rgb(56, 45, 36)', cs(warEmpty)?.color || '(tidak ada)');

    // --- (3) Runtime: latar Pasar berbeda dari dashboard ---
    await go('#/market');
    check('Pasar: latar market.jpg (beda dari dashboard city.jpg)',
      bgOf().includes('market.jpg'), bgOf());
    check('Pasar: #page-bg data-bg=market (overlay terang aktif)',
      bgEl?.dataset?.bg === 'market', bgEl?.dataset?.bg || '');
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[text-contrast-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
