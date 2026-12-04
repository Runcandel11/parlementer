// Parlementer — tes DOM label "Ekonomi" + grup Sosial & Politik.
// Membuktikan (di jsdom + server sungguhan):
//   (1) SARAN PEMAIN Vincent (PL-000038, tiket Meja Bantuan 28 Nov 2026,
//       DITERIMA bos 21:59 WIB): label menu "Pasar" diganti "Ekonomi" —
//       di drawer (grup EKONOMI) dan bottom nav; route #/market TETAP;
//   (2) label "Pasar" tidak lagi tampil sebagai label menu (nama "Pasar
//       Global" / "Pasar Lokal" sebagai nama dagang tetap ada — yang
//       dicek: tidak ada item navigasi berlabel persis "Pasar");
//   (3) grup "SOSIAL" baru di drawer berisi tautan DM: Pesan (#/messages)
//       + Obrolan (#/chat) — pindahan dari KOMUNITAS, tanpa sistem baru;
//   (4) grup "POLITIK" berisi tautan Parlemen (#/parliament) + Pemilu
//       (#/elections) — sudah ada sejak lama, hanya diverifikasi;
//   (5) KOMUNITAS tidak lagi berisi Pesan/Obrolan (tinggal Pers, Dirikan
//       Koran, Discord);
//   (6) klik item Ekonomi di drawer → route #/market terbuka, judul
//       halaman "EKONOMI"; halaman #/global tetap berjudul "PASAR GLOBAL";
//   (7) VERSI: /api/world melaporkan 6.0.10.
// Jalankan: node test/economy-tabs-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3478);
const DB_PATH = testDbPath('/tmp/parlementer-economy-tabs-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.22';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
// Label item navigasi = teks di luar ikon (node teks setelah <span class="ico">).
const itemLabel = (b) => [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
const drawerGroups = (dom) => [...dom.window.document.querySelectorAll('#drawer-nav .nav-group')].map((g) => ({
  name: g.textContent.trim(),
  items: [...(g.nextElementSibling?.querySelectorAll('.nav-item') || [])].map((b) => ({
    route: b.dataset.route || null,
    href: b.getAttribute('href') || null,
    label: itemLabel(b),
  })),
}));
const pageTitle = (dom) => dom.window.document.querySelector('#page h2')?.textContent?.trim() || '';
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[economy-tabs-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'economy-tabs-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    // Tunggu server siap (boot bisa >1,2 dtk saat VM sibuk — fetch sekali
    // lalu crash ECONNREFUSED; pola sama seperti vote-ip-dom).
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/api/world'); up = r.ok; } catch { await sleep(250); }
    }
    check('server menyala dan /api/world merespons', up);
    if (!up) return;

    // (7) Versi dulu (tanpa login).
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.22', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const jar = makeJar();
    const r = await api(jar, '/api/auth/register', { email: 'domEco@test.local', password: 'rahasia123', username: 'warga_eco' });
    check('Daftar warga_eco (API)', r.status === 200 && r.data.ok);

    // --- DOM: boot di dashboard, buka drawer ---
    dom = await bootDom(BASE + '/#/dashboard', jar);
    const { document } = dom.window;
    document.querySelector('#bottom-nav-menu')?.click();
    await sleep(400);
    check('Drawer terbuka setelah klik Menu', !!document.querySelector('#drawer')?.classList.contains('open'));

    const groups = drawerGroups(dom);
    const names = groups.map((g) => g.name);
    check('Drawer punya grup SOSIAL', names.includes('SOSIAL'), `grup=${names.join(',')}`);
    check('Drawer punya grup POLITIK', names.includes('POLITIK'), `grup=${names.join(',')}`);
    check('Drawer punya grup EKONOMI', names.includes('EKONOMI'), `grup=${names.join(',')}`);
    const byName = (n) => groups.find((g) => g.name === n) || { items: [] };
    const allLabels = groups.flatMap((g) => g.items.map((i) => i.label));

    // (1)+(2) Label Ekonomi + tidak ada label menu "Pasar".
    const eco = byName('EKONOMI').items.find((i) => i.route === 'market');
    check('Grup EKONOMI: item market berlabel "Ekonomi"', eco?.label === 'Ekonomi', `label=${eco?.label}`);
    check('Tidak ada item navigasi berlabel persis "Pasar"', !allLabels.includes('Pasar'), `label=${allLabels.join(',')}`);
    check('Menu "Pasar Global" tetap ada (nama dagang, bukan label menu Pasar)',
      byName('EKONOMI').items.some((i) => i.route === 'global' && i.label === 'Pasar Global'));

    // (3) Grup SOSIAL berisi DM: Pesan + Obrolan.
    const sosial = byName('SOSIAL').items;
    check('Grup SOSIAL: ada Pesan (#/messages, DM)', sosial.some((i) => i.route === 'messages' && i.label === 'Pesan'), `isi=${sosial.map((i) => i.label).join(',')}`);
    check('Grup SOSIAL: ada Obrolan (#/chat)', sosial.some((i) => i.route === 'chat' && i.label === 'Obrolan'), `isi=${sosial.map((i) => i.label).join(',')}`);

    // (4) Grup POLITIK berisi Parlemen + Pemilu.
    const politik = byName('POLITIK').items;
    check('Grup POLITIK: ada Parlemen (#/parliament)', politik.some((i) => i.route === 'parliament' && i.label === 'Parlemen'), `isi=${politik.map((i) => i.label).join(',')}`);
    check('Grup POLITIK: ada Pemilu (#/elections)', politik.some((i) => i.route === 'elections' && i.label === 'Pemilu'), `isi=${politik.map((i) => i.label).join(',')}`);

    // (5) KOMUNITAS tinggal Pers, Dirikan Koran, Discord.
    const komunitas = byName('KOMUNITAS').items;
    check('Grup KOMUNITAS: tidak lagi berisi Pesan/Obrolan',
      !komunitas.some((i) => i.route === 'messages' || i.route === 'chat'), `isi=${komunitas.map((i) => i.label).join(',')}`);
    check('Grup KOMUNITAS: masih ada Pers + Dirikan Koran + Discord',
      komunitas.some((i) => i.route === 'press') && komunitas.some((i) => i.route === 'newspaper') && komunitas.some((i) => i.href && i.href.includes('discord')), `isi=${komunitas.map((i) => i.label).join(',')}`);

    // (1) Bottom nav ikut berganti label.
    const bnLabels = [...document.querySelectorAll('#bottom-nav .bottom-nav-item')].map((b) => (b.getAttribute('aria-label') || '').trim());
    check('Bottom nav: label "Ekonomi" tampil (bukan "Pasar")',
      bnLabels.includes('Ekonomi') && !bnLabels.includes('Pasar'), `label=${bnLabels.join(',')}`);

    // (6) Klik item Ekonomi di drawer → #/market, judul EKONOMI.
    document.querySelector('#drawer-nav .nav-item[data-route="market"]')?.click();
    await sleep(1500);
    check('Klik Ekonomi di drawer: hash jadi #/market', dom.window.location.hash === '#/market', `hash=${dom.window.location.hash}`);
    check('Halaman #/market: judul "EKONOMI"', pageTitle(dom) === 'EKONOMI', `judul=${pageTitle(dom)}`);
    check('Halaman #/market: papan pasar termuat (route lama tetap jalan)', pageText(dom).includes('PAPAN PASAR'));

    // (6) #/global tetap berjudul PASAR GLOBAL.
    dom.window.location.hash = '#/global';
    await sleep(1500);
    check('Halaman #/global: judul tetap "PASAR GLOBAL"', pageTitle(dom) === 'PASAR GLOBAL', `judul=${pageTitle(dom)}`);
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[economy-tabs-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
