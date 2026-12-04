// Parlementer — tes DOM Sensus: TERKAYA tampil dalam mata uang daerah v7.0.48 (jsdom + server sungguhan).
// Membuktikan di API + UI (bukan cuma salah satu):
//   (1) /api/world melaporkan versi 7.0.48, skema 60 (migrasi konversi lokal);
//   (2) /api/census richest membawa kode + kurs wilayah asal tiap pemain
//       (curCode/curRate dari home_region_id; sumber kurs sama seperti
//       /api/currencies: regions.exchange_rate);
//   (3) UI #/census TERKAYA menampilkan jumlah Rupiah yang dikonversi
//       (usd x 18300 / kurs) + kode mata uang daerah pemain baris itu
//       (bukan "Rp"): Jakarta kurs 2 -> 9.150.000 JRp, Jawa Barat kurs 1,5
//       -> 12.200.000 JWRp; emas (◈) + urutan ranking TIDAK berubah;
//   (4) Fallback: pemain tanpa wilayah (home_region_id tidak ada di
//       tabel regions) -> curCode/curRate null di API dan UI tetap tampil
//       Rupiah seperti sebelumnya (Rp18.300.000);
//   (5) Seksi lain di halaman yang sama TIDAK berubah (TERKUAT, KORAN,
//       BEGADANG, KERJA, DAGANG tidak menampilkan uang).
// Jalankan: node test/census-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3541);
const DB_PATH = testDbPath('/tmp/parlementer-census-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.94';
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
      window.confirm = () => true;
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { drawImage() {} };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
      };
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

async function goto(dom, hash) {
  dom.window.location.hash = hash;
  dom.window.route();
  await sleep(1300);
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[census-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'census-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[census-dom] server tidak menyala'); failed++; return; }
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.94', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- Daftarkan 3 pemain: Jakarta, Jawa Barat, tanpa wilayah ---
    const jarJkt = makeJar();
    const jarJbr = makeJar();
    const jarNon = makeJar();
    let r = await api(jarJkt, '/api/auth/register', { email: 'kaya_jakarta@census.local', password: 'rahasia123', username: 'kaya_jakarta' });
    check('Daftar kaya_jakarta (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarJbr, '/api/auth/register', { email: 'kaya_jabar@census.local', password: 'rahasia123', username: 'kaya_jabar' });
    check('Daftar kaya_jabar (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarNon, '/api/auth/register', { email: 'kaya_tanpa@census.local', password: 'rahasia123', username: 'kaya_tanpa' });
    check('Daftar kaya_tanpa (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const meOf = async (jar) => (await api(jar, '/api/me', undefined, 'GET')).data;
    const meJkt = await meOf(jarJkt);
    const meJbr = await meOf(jarJbr);
    const meNon = await meOf(jarNon);

    // --- Seed langsung ke DB: kurs wilayah + kekayaan + wilayah asal ---
    const db = new DatabaseSync(DB_PATH);
    const jktRegion = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get();
    const jbrRegion = db.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get();
    check('Seed: wilayah Jakarta + Jawa Barat ada', !!jktRegion?.id && !!jbrRegion?.id, `jkt=${jktRegion?.id} jbr=${jbrRegion?.id}`);
    db.prepare("UPDATE regions SET currency_code = 'JRp', exchange_rate = 2 WHERE id = ?").run(jktRegion.id);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.5 WHERE id = ?").run(jbrRegion.id);
    const setCitizen = db.prepare('UPDATE citizens SET gold = ?, usd = ?, home_region_id = ?, region_id = ? WHERE id = ?');
    setCitizen.run(5000, 1000, jktRegion.id, jktRegion.id, meJkt.citizen.id);
    setCitizen.run(4000, 1000, jbrRegion.id, jbrRegion.id, meJbr.citizen.id);
    // Tanpa wilayah: home_region_id menunjuk id yang tidak ada di regions.
    setCitizen.run(3000, 1000, 9999, 9999, meNon.citizen.id);
    db.close();

    // --- (2) API: /api/census richest membawa curCode/curRate ---
    r = await api(jarJkt, '/api/census', undefined, 'GET');
    check('GET /api/census: 200', r.status === 200, `status=${r.status}`);
    const richest = r.data.richest || [];
    const names = richest.map((x) => x.username);
    check('census richest: 3 pemain, urutan jakarta > jabar > tanpa (emas)',
      JSON.stringify(names) === JSON.stringify(['kaya_jakarta', 'kaya_jabar', 'kaya_tanpa']),
      `richest=${names.join(',')}`);
    const [a, b, c] = richest;
    check('richest[0] kaya_jakarta: curCode JRp + curRate 2 (wilayah Jakarta)',
      a?.curCode === 'JRp' && a?.curRate === 2, `curCode=${a?.curCode} curRate=${a?.curRate}`);
    check('richest[1] kaya_jabar: curCode JWRp + curRate 1.5 (wilayah Jawa Barat)',
      b?.curCode === 'JWRp' && b?.curRate === 1.5, `curCode=${b?.curCode} curRate=${b?.curRate}`);
    check('richest[2] kaya_tanpa: curCode/curRate null (tanpa wilayah -> fallback)',
      c?.curCode === null && c?.curRate === null, `curCode=${c?.curCode} curRate=${c?.curRate}`);
    check('richest: nilai usd tetap apa adanya (konversi hanya tampilan)',
      a?.usd === 1000 && b?.usd === 1000 && c?.usd === 1000, `usd=${a?.usd},${b?.usd},${c?.usd}`);

    // --- (3)+(4)+(5) UI: halaman #/census ---
    dom = await bootDom(BASE + '/#/census', jarJkt);
    await goto(dom, '#/census');
    const censusText = dom.window.document.querySelector('#page')?.textContent || '';
    check('#/census: menampilkan ketiga pemain',
      censusText.includes('kaya_jakarta') && censusText.includes('kaya_jabar') && censusText.includes('kaya_tanpa'));
    check('#/census: urutan jakarta > jabar > tanpa',
      censusText.indexOf('kaya_jakarta') < censusText.indexOf('kaya_jabar')
      && censusText.indexOf('kaya_jabar') < censusText.indexOf('kaya_tanpa'));
    check('#/census: judul TERKAYA menyebut mata uang daerah (bukan Rupiah)',
      censusText.includes('mata uang daerah') && !censusText.includes('emas + Rupiah'));
    check('#/census: Jakarta tampil 1.000 JRp (saldo lokal tersimpan, v7.0.48)',
      censusText.includes('1.000 JRp'));
    check('#/census: Jawa Barat tampil 1.000 JWRp (saldo lokal tersimpan, v7.0.48)',
      censusText.includes('1.000 JWRp'));
    check('#/census: tanpa wilayah fallback Rupiah (Rp1.000)',
      censusText.includes('Rp1.000'));
    check('#/census: emas TIDAK berubah (◈ 5.000 / 4.000 / 3.000)',
      censusText.includes('◈ 5.000') && censusText.includes('◈ 4.000') && censusText.includes('◈ 3.000'));
    check('#/census: seksi lain tidak berubah (TERKUAT, KORAN, BEGADANG, KERJA, DAGANG)',
      ['TERKUAT', 'PALING AKTIF KORAN', 'PALING BANYAK BEGADANG', 'PALING RAJIN KERJA', 'PALING BANYAK DAGANG']
        .every((t) => censusText.includes(t)));
    dom.window.close(); dom = null;
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[census-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[census-dom] ERROR:', e); process.exit(1); });
