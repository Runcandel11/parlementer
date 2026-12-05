// Parlementer — tes DOM tombol pindah kewarganegaraan (bug #94, v7.0.82).
// Laporan RIZKYKOPLING PL-002257 (cs-19, 3 Des 2026; CS Angelica juga
// tidak menemukannya): tombol PINDAH KEWARGANEGARAAN tidak terlihat saat
// melihat wilayah dari jauh — tombol #btn-move hanya dirender di cabang
// d.mine (sudah berada di wilayah itu), sementara dari jauh yang tampil
// hanya BEPERGIAN + catatan "Bepergian hanya kunjungan". Pemain tidak tahu
// pindah kewarganegaraan bisa dilakukan setelah tiba.
// Membuktikan (di jsdom + server sungguhan):
//   (1) DARI JAUH (belum bepergian): petunjuk pindah HARUS terlihat —
//       tombol #btn-move nonaktif + penjelasan "Bepergian dulu ke sini";
//       tombol BEPERGIAN tetap ada;
//   (2) Tombol nonaktif dari jauh TIDAK memanggil API: klik #btn-move
//       (disabled) tidak menghasilkan satu pun POST /api/regions/move,
//       dan server tetap menolak POST /api/regions/move dari jauh (400);
//   (3) ALUR NORMAL tetap jalan: klik BEPERGIAN → dalam perjalanan →
//       tiba (jam tiba dimajukan lewat DB, seperti e2e [9]) → tombol
//       #btn-move AKTIF → klik → pindah kewarganegaraan berhasil,
//       home_region_id berubah, halaman menandai wilayah kewarganegaraan;
//   (4) Buku Panduan + panel partai menjelaskan syaratnya: entri
//       travel-04 di guide-data.js dan panel "GABUNG PARTAI ≠ PINDAH
//       WILAYAH" menyebut tombol pindah baru aktif setelah TIBA.
// Jalankan: node test/pindah-kewarganegaraan-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3555);
const DB_PATH = testDbPath('/tmp/parlementer-pindah-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.35';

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

// Hitung tiap POST /api/regions/move yang lewat fetch halaman (untuk
// membuktikan tombol nonaktif tidak memanggil API sama sekali).
// Dihitung saat fetch RESOLVE (bukan saat dipanggil): api() di app.js
// mencoba fetch dengan AbortSignal jsdom dulu — Node fetch menolaknya
// (TypeError signal lintas-realm) sebelum request terkirim, lalu api()
// mengulang tanpa sinyal. Menghitung pemanggilan akan menggandakan tiap
// POST logis; menghitung resolve hanya menghitung request yang sampai.
let moveCalls = 0;
function countingFetch(jar) {
  return (url, opts = {}) => {
    const u = typeof url === 'string' ? url : url.url;
    const isMove = (opts.method || 'GET') === 'POST' && u.includes('/api/regions/move');
    const p = jar(u, opts);
    if (isMove) return p.then((res) => { moveCalls++; return res; });
    return p;
  };
}

async function bootDom(url, fetchFn) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = fetchFn;
      window.confirm = () => true; // setujui dialog pindah kewarganegaraan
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
const pageText = (dom) => dom.window.document.querySelector('#page')?.textContent || '';

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[pindah-kewarganegaraan-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'pindah-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jar = makeJar();
    let r = await api(jar, '/api/auth/register', { email: 'domPindah@test.local', password: 'rahasia123', username: 'warga_pindah' });
    check('Daftar warga_pindah (API)', r.status === 200 && r.data.ok);
    const me = (await api(jar, '/api/me')).data;
    const homeId = me.citizen.home_region_id;
    const world = (await api(jar, '/api/world')).data;
    check('API /api/world: versi 8.0.35', world.version === EXPECTED_VERSION, `version=${world.version}`);

    const regions = (await api(jar, '/api/regions')).data.regions || [];
    const target = regions.find((x) => x.id !== homeId && x.id !== me.citizen.region_id);
    check('Ada wilayah tujuan (bukan wilayah asal)', !!target, `target=${target?.name} asal=${me.region?.name} n=${regions.length}`);

    // --- DOM: halaman wilayah tujuan, dilihat dari jauh ---
    dom = await bootDom(BASE + '/#/regions/' + target.id, countingFetch(jar));
    const { document } = dom.window;

    // (1) Petunjuk pindah HARUS terlihat dari jauh (ini inti bug #94).
    const btnMoveFar = document.querySelector('#btn-move');
    check('Dari jauh: tombol pindah kewarganegaraan TERLIHAT', !!btnMoveFar, btnMoveFar ? btnMoveFar.textContent.trim().slice(0, 60) : 'tidak ada #btn-move');
    check('Dari jauh: tombol pindah NONAKTIF (disabled)', !!btnMoveFar && btnMoveFar.disabled === true, btnMoveFar ? `disabled=${btnMoveFar.disabled}` : 'tidak ada tombol');
    check('Dari jauh: ada penjelasan harus bepergian dulu', pageText(dom).includes('Bepergian dulu ke sini'), pageText(dom).slice(0, 120));
    check('Dari jauh: tombol BEPERGIAN tetap ada', !!document.querySelector('#btn-travel'), 'BEPERGIAN = kunjungan, pindah = setelah tiba');

    // (2) Tombol nonaktif tidak memanggil API walau diklik.
    const callsBefore = moveCalls;
    btnMoveFar?.click();
    await sleep(800);
    check('Klik tombol nonaktif: TIDAK ada POST /api/regions/move', moveCalls === callsBefore, `moveCalls=${moveCalls} (sebelum ${callsBefore})`);
    r = await api(jar, '/api/regions/move', { region_id: target.id });
    check('Server: pindah dari jauh TETAP ditolak 400', r.status === 400 && /harus berada di/i.test(r.data.error || ''), `status=${r.status} ${r.data.error || ''}`);
    check('POST langsung dari jauh tidak menambah hitungan UI', moveCalls === callsBefore, `moveCalls=${moveCalls}`);

    // (3) Alur normal: BEPERGIAN → tiba → tombol aktif → pindah.
    const btnTravel = document.querySelector('#btn-travel');
    check('Tombol BEPERGIAN bisa diklik (punya 3 Tiket awal)', !!btnTravel);
    btnTravel?.click();
    await sleep(1500);
    const meTravel = (await api(jar, '/api/me')).data;
    check('Klik BEPERGIAN: perjalanan dimulai', !!meTravel.travel && meTravel.travel.toRegionId === target.id, meTravel.travel ? `ke ${meTravel.travel.toRegionName}` : 'tidak ada travel');
    check('Saat transit: panel menulis dalam perjalanan ke sini', pageText(dom).includes('Dalam perjalanan ke sini'));
    // Tiba: majukan jam tiba lewat DB (pola e2e [9]), lalu baca /api/me
    // supaya settleTravel menyelesaikan kedatangan.
    const dbT = new DatabaseSync(DB_PATH);
    dbT.prepare('UPDATE citizens SET travel_arrives_at = ? WHERE id = ?').run(Date.now() - 1000, me.citizen.id);
    dbT.close();
    const meArrived = (await api(jar, '/api/me')).data;
    check('Setelah jam tiba: pemain TIBA di wilayah tujuan', meArrived.region?.name === target.name && meArrived.citizen.home_region_id === homeId, `region=${meArrived.region?.name} home=${meArrived.homeRegion?.name}`);
    check('Kewarganegaraan tetap wilayah asal selama hanya berkunjung', meArrived.citizen.home_region_id === homeId);
    dom.window.route();
    await sleep(1500);
    const btnMoveHere = document.querySelector('#btn-move');
    check('Setelah tiba: tombol pindah AKTIF (tidak disabled)', !!btnMoveHere && btnMoveHere.disabled === false, btnMoveHere ? `disabled=${btnMoveHere.disabled}` : 'tidak ada #btn-move');
    check('Setelah tiba: penjelasan "bepergian dulu" sudah hilang', !pageText(dom).includes('Bepergian dulu ke sini'));
    const callsBeforeMove = moveCalls;
    btnMoveHere?.click();
    await sleep(1500);
    check('Klik tombol aktif: POST /api/regions/move terpanggil', moveCalls === callsBeforeMove + 1, `moveCalls=${moveCalls} (sebelum ${callsBeforeMove})`);
    const meMoved = (await api(jar, '/api/me')).data;
    check('Pindah berhasil: home_region_id = wilayah tujuan', meMoved.citizen.home_region_id === target.id, `home=${meMoved.homeRegion?.name} harapan=${target.name}`);
    check('Setelah pindah: halaman menandai wilayah kewarganegaraan', pageText(dom).includes('Ini wilayah kewarganegaraanmu'));

    // (4) Panduan + panel partai menjelaskan syarat tiba dulu.
    const guide = fs.readFileSync(ROOT + 'public/js/guide-data.js', 'utf8');
    check('Panduan travel-04: menyebut tombol pindah baru aktif setelah TIBA',
      guide.includes('travel-04') && /Pindah kewarganegaraan[\s\S]{0,200}TIBA/.test(guide),
      'travel-04 harus menyebut syarat tiba dulu');
    dom.window.location.hash = '#/parties';
    await sleep(1500);
    check('Panel partai: menyebut tombol pindah aktif setelah tiba di wilayah itu',
      pageText(dom).includes('setelah kamu tiba') || pageText(dom).includes('setelah tiba'),
      pageText(dom).slice(0, 140));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[pindah-kewarganegaraan-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
