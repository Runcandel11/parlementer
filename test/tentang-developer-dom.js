// Parlementer — tes DOM halaman Tentang Developer + SEO foto bos.
// Membuktikan (server sungguhan, jsdom):
//   (0) VERSION tetap 7.0.70 + skema tetap 65 (cabang ini TANPA perubahan
//       DB — parent yang renumber versi saat merge; JANGAN bump di sini).
//   (1) Meta description homepage menyebut developer Parlementer +
//       CEO Civitas Interactive.
//   (2) JSON-LD di homepage: VideoGame creator Person diperkaya (foto,
//       alternateName, knowsAbout) + blok @graph Person (nama lengkap,
//       jobTitle diperluas, image 2 foto, sameAs Instagram @nn_chlnt1 +
//       URL game, worksFor) + Organization Civitas Interactive (founder).
//   (3) Foto disajikan: 4:5 900×1125 + square 800×800, image/jpeg.
//   (4) sitemap.xml mendaftarkan #/tentang; robots.txt utuh.
//   (5) Tautan #/tentang ada di footer landing + footer drawer.
//   (6) i18n: kunci tentang.* ada di kamus id + en.
//   (7) Login → #/tentang render: foto 4:5 + alt, avatar square, nama,
//       peran, bio (frasa "developer Parlementer", "CEO Civitas
//       Interactive", "pengembang game Parlementer", "founder Civitas
//       Interactive"), 7 chip kategori, daftar "Temukan saya di" dengan
//       tautan Instagram @nn_chlnt1 (target _blank, rel noopener),
//       tombol kembali ke dashboard.
//   (8) Tamu (belum login) → #/tentang menampilkan overlay berisi foto
//       + nama + tautan Instagram; tombol tutup menyembunyikan overlay.
//   (9) .min segar: about-developer.min.js + i18n.min.js mengandung
//       string baru.
// Catatan jujur: tes ini membuktikan markup + struktur data yang
// MEMAKSIMALKAN peluang tampil di pencarian — Google yang memutuskan
// tampil/tidak + butuh waktu indeks (hari). Bukan jaminan tampil.
// Jalankan: node test/tentang-developer-dom.js  (atau: npm run test:tentang-developer)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3561);
const DB_PATH = testDbPath('/tmp/parlementer-tentang-developer-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.70';
const NAME = 'Khalid Talal Muhammad Zain Al-Ghunaim';
const IG = 'https://www.instagram.com/nn_chlnt1';
const PHOTO_4X5 = '/img/khalid-developer-parlementer-ceo-civitas-interactive-4x5.jpg';
const PHOTO_SQ = '/img/khalid-developer-parlementer-ceo-civitas-interactive-square.jpg';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Dimensi JPEG dari marker SOF0/SOF1/SOF2 (lebar/tinggi big-endian).
function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  let off = 2;
  while (off + 9 < buf.length) {
    if (buf[off] !== 0xFF) { off++; continue; }
    const marker = buf[off + 1];
    if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
    const len = buf.readUInt16BE(off + 2);
    if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
      return { h: buf.readUInt16BE(off + 5), w: buf.readUInt16BE(off + 7) };
    }
    off += 2 + len;
  }
  return null;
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

async function bootDom(url, jarFetchFn) {
  const html = await (await fetch(BASE + '/')).text();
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

  // --- (0) Sumber: kunci i18n + registrasi route + foto + skema ---
  const i18nSrc = fs.readFileSync(ROOT + 'public/js/i18n.js', 'utf8');
  for (const k of ['tentang.link', 'tentang.title', 'tentang.subtitle', 'tentang.name', 'tentang.role', 'tentang.bio1', 'tentang.bio2', 'tentang.keywords', 'tentang.findMe', 'tentang.alt', 'tentang.altAvatar', 'tentang.back', 'tentang.play']) {
    check(`i18n: kunci ${k} ada di kamus id + en`, i18nSrc.includes(`'${k}':`), k);
  }
  const aboutSrc = fs.readFileSync(ROOT + 'public/js/about-developer.js', 'utf8');
  check('modul: ROUTES.tentang didaftarkan (app.js tidak disentuh)', aboutSrc.includes('ROUTES.tentang = renderAboutDeveloper'));
  check('modul: URL foto 4:5 + square dipakai', aboutSrc.includes(PHOTO_4X5) && aboutSrc.includes(PHOTO_SQ));
  check('modul: URL Instagram @nn_chlnt1 dipakai', aboutSrc.includes(IG));
  const appJs = fs.readFileSync(ROOT + 'public/js/app.js', 'utf8');
  check('app.js DIBEKUKAN: tidak ada wiring tentang-developer di app.js (tanpa ROUTES.tentang / about-developer)',
    !appJs.includes('ROUTES.tentang') && !appJs.includes('about-developer'));
  check('skema tetap 65 (tanpa bump — tidak ada perubahan DB)', fs.readFileSync(ROOT + 'src/db.js', 'utf8').includes('SCHEMA_VERSION = 65'));

  console.log('[tentang-developer-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'tentang-developer-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  let domGuest = null;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[tentang-developer-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.70 (tanpa bump di cabang ini)', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (1–5) HTML statis + JSON-LD + sitemap + foto ---
    const html = await (await fetch(BASE + '/')).text();
    const meta = html.match(/<meta name="description" content="([^"]*)"/);
    check('meta description menyebut developer Parlementer + CEO Civitas Interactive',
      !!meta && meta[1].includes('developer Parlementer') && meta[1].includes('CEO Civitas Interactive'), meta?.[1]?.slice(0, 80));
    check('meta Monetag + AdSense + gtag tetap ada (jangan hapus)',
      html.includes('4027f5d844656331cbbdf3017ef33322') && html.includes('ca-pub-2013457230013617') && html.includes('AW-18546219743'));
    const ldBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
    check('JSON-LD: 2 blok (VideoGame + @graph Person/Organization)', ldBlocks.length === 2, `blok=${ldBlocks.length}`);
    const vg = ldBlocks.find((b) => b['@type'] === 'VideoGame');
    check('JSON-LD VideoGame tetap ada', !!vg);
    const vgCreator = vg?.creator?.find?.((c) => c.name === NAME);
    check('JSON-LD VideoGame creator: nama + foto square + alternateName + knowsAbout',
      !!vgCreator && vgCreator.alternateName === 'Khalid' && (vgCreator.image || '').includes(PHOTO_SQ)
      && (vgCreator.knowsAbout || []).includes('Pengembangan Game Indonesia'), JSON.stringify(vgCreator || {}).slice(0, 120));
    const graph = ldBlocks.find((b) => Array.isArray(b['@graph']));
    const person = graph?.['@graph']?.find?.((x) => x['@type'] === 'Person');
    const org = graph?.['@graph']?.find?.((x) => x['@type'] === 'Organization');
    check('JSON-LD @graph: Person nama lengkap + alternateName Khalid',
      !!person && person.name === NAME && person.alternateName === 'Khalid', person?.name);
    check('JSON-LD Person jobTitle diperluas (Game Developer, CEO, Founder, Indie Game Developer, Game Designer)',
      ['Game Developer', 'CEO', 'Founder', 'Indie Game Developer', 'Game Designer'].every((j) => (person?.jobTitle || []).includes(j)), JSON.stringify(person?.jobTitle || []));
    check('JSON-LD Person image: square + 4:5 (URL absolut)',
      (person?.image || []).includes('https://parlementer.my.id' + PHOTO_SQ)
      && (person?.image || []).includes('https://parlementer.my.id' + PHOTO_4X5), JSON.stringify(person?.image || []));
    check('JSON-LD Person sameAs: Instagram @nn_chlnt1 + URL game',
      (person?.sameAs || []).includes(IG) && (person?.sameAs || []).includes('https://parlementer.my.id/'), JSON.stringify(person?.sameAs || []));
    check('JSON-LD Person knowsAbout diperluas (8 kategori)',
      ['Game Development', 'Indie Game Development', 'Pengembangan Game Indonesia', 'Game Design', 'Parlementer', 'CEO', 'Founder', 'Civitas Interactive'].every((k) => (person?.knowsAbout || []).includes(k)), `jumlah=${(person?.knowsAbout || []).length}`);
    check('JSON-LD Organization Civitas Interactive + founder = Person',
      !!org && org.name === 'Civitas Interactive' && org.founder?.['@id'] === person?.['@id'] && person?.worksFor?.['@id'] === org?.['@id'], org?.name);
    check('HTML statis: script about-developer.min.js dimuat setelah shares-ui',
      html.indexOf('/js/about-developer.min.js') > html.indexOf('/js/shares-ui.min.js') && html.includes('/js/about-developer.min.js'));
    check('HTML statis: tautan #/tentang di footer landing', html.includes('href="#/tentang"') && html.includes('landing-footer-social'));
    check('HTML statis: tautan #/tentang di footer drawer', html.includes('drawer-version"><a href="#/tentang"'));
    check('HTML statis: kredit Civitas Interactive + Angelica tetap utuh',
      html.includes('Dibuat oleh Civitas Interactive') && html.includes('Angelica (Asisten Developer)'));

    const sitemap = await (await fetch(BASE + '/sitemap.xml')).text();
    check('sitemap.xml: homepage + #/tentang terdaftar',
      sitemap.includes('<loc>https://parlementer.my.id/</loc>') && sitemap.includes('<loc>https://parlementer.my.id/#/tentang</loc>'));
    const robots = await (await fetch(BASE + '/robots.txt')).text();
    check('robots.txt tetap ada (User-agent + Sitemap)', robots.includes('User-agent: *') && robots.includes('Sitemap:'));

    for (const [path, w, h] of [[PHOTO_4X5, 900, 1125], [PHOTO_SQ, 800, 800]]) {
      const res = await fetch(BASE + path);
      const buf = Buffer.from(await res.arrayBuffer());
      const size = jpegSize(buf);
      check(`GET ${path}: 200 image/jpeg ${w}×${h}`,
        res.status === 200 && (res.headers.get('content-type') || '').includes('image/jpeg') && size?.w === w && size?.h === h,
        `status=${res.status} size=${size?.w}×${size?.h}`);
    }

    // --- (9) .min segar ---
    const aboutMin = await (await fetch(BASE + '/js/about-developer.min.js')).text();
    check('.min: about-developer.min.js mengandung ROUTES.tentang + foto + Instagram',
      aboutMin.includes('ROUTES.tentang') && aboutMin.includes('khalid-developer-parlementer') && aboutMin.includes('nn_chlnt1'));
    const i18nMin = await (await fetch(BASE + '/js/i18n.min.js')).text();
    check('.min: i18n.min.js mengandung tentang.title + Temukan saya di',
      i18nMin.includes('tentang.title') && i18nMin.includes('Temukan saya di') && i18nMin.includes('Find me on'));

    // --- (7) Login → #/tentang ---
    const jar = makeJar(BASE);
    const r = await api(jar, '/api/auth/register', { email: 'domTentang@test.local', password: 'rahasia123', username: 'warga_tentang' });
    check('Daftar warga_tentang (API)', r.status === 200 && r.data.ok);

    dom = await bootDom(BASE + '/#/tentang', jar);
    const { document } = dom.window;
    const pageTxt = document.querySelector('#page')?.textContent || '';
    check('DOM login: #app tampil + #page ter-render', !document.querySelector('#app')?.hidden && pageTxt.length > 100);
    check('DOM login: nama lengkap tampil', pageTxt.includes(NAME));
    check('DOM login: peran tampil (Developer Parlementer · CEO & Founder Civitas Interactive)',
      pageTxt.includes('Developer Parlementer') && pageTxt.includes('CEO & Founder Civitas Interactive'));
    check('DOM login: bio mengandung frasa cari (developer Parlementer, CEO Civitas Interactive, pengembang game Parlementer, founder Civitas Interactive)',
      pageTxt.includes('developer Parlementer') && pageTxt.includes('CEO Civitas Interactive')
      && pageTxt.includes('pengembang game Parlementer') && pageTxt.includes('founder Civitas Interactive'));
    const photo = document.querySelector('#page img[src$="khalid-developer-parlementer-ceo-civitas-interactive-4x5.jpg"]');
    check('DOM login: foto 4:5 tampil + alt SEO', !!photo && (photo.alt || '').includes('Developer Parlementer dan CEO Civitas Interactive'), `alt=${photo?.alt || ''}`);
    const avatar = document.querySelector('#page img[src$="khalid-developer-parlementer-ceo-civitas-interactive-square.jpg"]');
    check('DOM login: avatar square tampil', !!avatar);
    const chips = [...document.querySelectorAll('#page .chip')].map((el) => el.textContent.trim());
    check('DOM login: 7 chip kategori tampil',
      ['Game Developer', 'Indie Game Developer', 'Pengembang Game Indonesia', 'Founder', 'CEO', 'Game Designer', 'Parlementer'].every((k) => chips.includes(k)), chips.join(', '));
    check('DOM login: label "Temukan saya di" tampil', pageTxt.includes('Temukan saya di'));
    const igLink = document.querySelector('#page a[href="https://www.instagram.com/nn_chlnt1"]');
    check('DOM login: tautan Instagram @nn_chlnt1 bisa diklik (target _blank, rel noopener)',
      !!igLink && igLink.textContent.includes('@nn_chlnt1') && igLink.target === '_blank' && (igLink.rel || '').includes('noopener'), `text=${igLink?.textContent || ''}`);
    const backBtn = document.querySelector('#tentang-back');
    check('DOM login: tombol kembali ada', !!backBtn);
    backBtn?.click();
    await sleep(600);
    check('DOM login: klik kembali → hash #/dashboard', dom.window.location.hash === '#/dashboard', `hash=${dom.window.location.hash}`);
    const drawerLink = document.querySelector('.drawer-footer a[href="#/tentang"]');
    check('DOM login: tautan #/tentang ada di footer drawer', !!drawerLink);
    const overlayLoggedIn = document.querySelector('#tentang-overlay');
    check('DOM login: overlay tamu TIDAK tampil saat sudah login', !overlayLoggedIn || !!overlayLoggedIn.hidden);

    // --- (8) Tamu → #/tentang (overlay) ---
    const guestJar = makeJar(BASE);
    domGuest = await bootDom(BASE + '/#/tentang', guestJar);
    const gDoc = domGuest.window.document;
    const ov = gDoc.querySelector('#tentang-overlay');
    check('DOM tamu: overlay #tentang-overlay tampil (landing tetap, #app hidden)',
      !!ov && !ov.hidden && !!gDoc.querySelector('#app')?.hidden, `hidden=${ov?.hidden}`);
    const ovTxt = ov?.textContent || '';
    check('DOM tamu: overlay berisi nama + peran', ovTxt.includes(NAME) && ovTxt.includes('Developer Parlementer'));
    check('DOM tamu: overlay berisi foto 4:5', !!ov?.querySelector('img[src$="khalid-developer-parlementer-ceo-civitas-interactive-4x5.jpg"]'));
    const ovIg = ov?.querySelector('a[href="https://www.instagram.com/nn_chlnt1"]');
    check('DOM tamu: overlay berisi tautan Instagram @nn_chlnt1', !!ovIg && (ovIg.textContent || '').includes('@nn_chlnt1'));
    ov?.querySelector('.tentang-overlay-close')?.click();
    await sleep(300);
    check('DOM tamu: klik ✕ menyembunyikan overlay', !!ov?.hidden);
  } finally {
    try { if (dom) dom.window.close(); } catch {}
    try { if (domGuest) domGuest.window.close(); } catch {}
    stop();
  }
  console.log(`\n[tentang-developer-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
