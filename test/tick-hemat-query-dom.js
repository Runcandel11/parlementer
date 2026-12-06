// Parlementer — tes DOM tick harian hemat query (v8.0.78, Lane 8, jsdom + server sungguhan).
// Membuktikan tiga batching di jalur tick harian TIDAK mengubah perilaku:
//   (1) Produksi perusahaan memakai cache id komoditas (1 query, bukan
//       1 per bahan per perusahaan + 1 per hasil): Tambang T1 tetap
//       menghasilkan 20× Besi Mentah; 2 Pabrik Elektronik (bahan sama)
//       masing-masing tetap menghasilkan 10× Elektronik dari 20× Tembaga
//       Mentah stoknya;
//   (2) Pendidikan wilayah dihitung 1 query GROUP BY: rata-rata attr_edu
//       warga satu wilayah (8 + 6) / 2 = 7 tetap tersimpan di regions;
//   (3) ensureElections memakai 3 query himpunan (bukan 3 per negara):
//       negara baru tetap mendapat jadwal pemilu presiden + parlemen
//       berstatus 'scheduled'.
// Semua dicek lewat SATU tick harian yang dipicu /api/me (last_tick_date
// dimundurkan) — hari 1 -> 2, energi pulih ke cap.
// Jalankan: node test/tick-hemat-query-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3581);
const DB_PATH = testDbPath('/tmp/parlementer-tick-hemat-query-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.79';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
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
async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[tick-hemat-query-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'tick-hemat-query-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[tick-hemat-query-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (0) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.79', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 75: db_meta schema_version = 75', schemaRow?.value === '75', `schema=${schemaRow?.value}`);

    // Daftar dua pemain, satukan wilayah + isi attr_edu (8 dan 6).
    const jarA = makeJar(BASE);
    const jarB = makeJar(BASE);
    const reg = async (jar, email, username) => {
      const r = await api(jar, '/api/auth/register', { email, password: 'rahasia123', username });
      check(`Daftar ${username} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
    };
    await reg(jarA, 'domTickHQ_A@test.local', 'tick_hq_a');
    await reg(jarB, 'domTickHQ_B@test.local', 'tick_hq_b');
    const a = await me(jarA);
    const b = await me(jarB);
    const regionId = db.prepare('SELECT home_region_id FROM citizens WHERE id = ?').get(a.id).home_region_id;
    db.prepare('UPDATE citizens SET home_region_id = ?, attr_edu = 8 WHERE id = ?').run(regionId, a.id);
    db.prepare('UPDATE citizens SET home_region_id = ?, attr_edu = 6 WHERE id = ?').run(regionId, b.id);
    check('Dua warga satu wilayah (pendidikan 8 + 6)', Number(regionId) > 0, `region=${regionId}`);

    // Negara baru (presidensial, tanpa presiden) untuk uji ensureElections.
    const country = db.prepare("INSERT INTO country (name, system) VALUES (?,?) RETURNING id").get('Negeri Tes', 'presidensial');
    check('Negara uji dibuat', !!country?.id, `country=${country?.id}`);

    // Perusahaan: 1 Tambang Besi Mentah T1 + 2 Pabrik Elektronik T1.
    const now = Date.now();
    const besiId = db.prepare("SELECT id FROM commodities WHERE name = 'Besi Mentah'").get().id;
    const elektroId = db.prepare("SELECT id FROM commodities WHERE name = 'Elektronik'").get().id;
    const tembagaId = db.prepare("SELECT id FROM commodities WHERE name = 'Tembaga Mentah'").get().id;
    const mkCompany = (type, resource) => db.prepare(
      'INSERT INTO companies (owner_id, name, type, region_id, resource, level, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id'
    ).get(a.id, `Uji ${type} ${resource}`, type, regionId, resource, 1, now).id;
    mkCompany('resource', 'Besi Mentah');
    const fac1 = mkCompany('factory', 'Elektronik');
    const fac2 = mkCompany('factory', 'Elektronik');
    for (const fac of [fac1, fac2]) {
      db.prepare('INSERT INTO company_stock (company_id, commodity_id, tier, qty) VALUES (?,?,?,?)').run(fac, tembagaId, 1, 1000);
    }
    check('3 perusahaan + stok Tembaga 1000×2 disiapkan', true);

    const invQty = (comId) => db.prepare('SELECT qty FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1').get(a.id, comId)?.qty || 0;
    const stockQty = (fac) => db.prepare('SELECT qty FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = 1').get(fac, tembagaId)?.qty || 0;
    check('Inventaris awal kosong (Besi 0, Elektronik 0)', invQty(besiId) === 0 && invQty(elektroId) === 0,
      `besi=${invQty(besiId)} elektro=${invQty(elektroId)}`);

    // Picu tick harian: mundurkan last_tick_date, panggil /api/me.
    const yesterdayUtc = new Date(now - 86400000).toISOString().slice(0, 10);
    db.prepare('UPDATE world SET last_tick_date = ? WHERE id = 1').run(yesterdayUtc);
    await api(jarA, '/api/me');
    let day = 0;
    for (let i = 0; i < 60 && day !== 2; i++) {
      await sleep(500);
      day = db.prepare('SELECT day FROM world WHERE id = 1').get()?.day || 0;
    }
    check('Tick harian jalan: hari dunia 1 -> 2', day === 2, `day=${day}`);

    // (1) Produksi (cache komoditas): hasil + konsumsi stok tetap tepat.
    check('Tambang T1: +20× Besi Mentah ke inventaris', invQty(besiId) === 20, `besi=${invQty(besiId)}`);
    check('2 Pabrik Elektronik: +20× Elektronik ke inventaris', invQty(elektroId) === 20, `elektro=${invQty(elektroId)}`);
    check('Stok Tembaga tiap pabrik: 1000 -> 980 (20 terpakai)', stockQty(fac1) === 980 && stockQty(fac2) === 980,
      `fac1=${stockQty(fac1)} fac2=${stockQty(fac2)}`);

    // (2) Pendidikan wilayah (GROUP BY): (8 + 6) / 2 = 7.
    const edu = db.prepare('SELECT education FROM regions WHERE id = ?').get(regionId)?.education;
    check('Pendidikan wilayah: rata-rata 7 tersimpan', edu === 7, `education=${edu}`);

    // (3) ensureElections (himpunan): 2 jadwal 'scheduled' untuk negara baru.
    const els = db.prepare('SELECT type, status FROM elections WHERE country_id = ? ORDER BY type').all(country.id);
    check('Pemilu terjadwal: presiden + parlemen, status scheduled', els.length === 2
      && els.some((e) => e.type === 'president' && e.status === 'scheduled')
      && els.some((e) => e.type === 'parliament' && e.status === 'scheduled'),
      JSON.stringify(els));

    // Sanity: energi pulih penuh ke cap setelah tick.
    const aAfter = await me(jarA);
    check('Energi pulih penuh ke cap setelah tick', aAfter.energy === aAfter.energyCap,
      `energy=${aAfter.energy} cap=${aAfter.energyCap}`);
  } finally {
    stop();
    try { db.close(); } catch {}
  }

  console.log(`[tick-hemat-query-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
