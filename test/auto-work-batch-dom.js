// Parlementer — tes DOM kerja otomatis batch (v8.0.63, Lane 8).
// Membuktikan (server sungguhan + DB langsung):
//   (1) Runner kerja otomatis tetap menjalankan 1 shift penuh untuk
//       tiap warga Premium yang memenuhi syarat (energi 100, pekerjaan
//       ada, masa aktif jalan) — hasil akhir SAMA seperti sebelum
//       optimasi: shifts +1, energi 100 → 0.
//   (2) Warga yang lowongannya DIHAPUS admin tetap dimatikan kerja
//       otomatisnya (auto_work_until = 0 + notifikasi 'Kerja otomatis
//       berhenti') — jalur berhenti tidak rusak oleh batching.
//   (3) Hemat query (cek statis): src/auto-work.js TIDAK LAGI berisi
//       query per kandidat (`SELECT user_id FROM citizens WHERE id`
//       dan `SELECT id FROM jobs WHERE id`) — user_id ikut diambil di
//       query daftar kandidat, daftar lowongan diambil SEKALI.
//   (4) /api/world tetap 200 + versi 8.0.63.
// Runner dipicu lewat GET /api/me (middleware /api/ memanggil
// maybeAutoWork fire-and-forget); throttle dipersingkat lewat env
// AUTO_WORK_INTERVAL_MS=1000 supaya trigger deterministik.
// Jalankan: TEST_LANE=8 node test/auto-work-batch-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3482);
const DB_PATH = testDbPath('/tmp/parlementer-auto-work-batch-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.63';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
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

async function setupCitizen(tag, db) {
  const jar = makeJar();
  const r = await api(jar, '/api/auth/register', { email: `awb${tag}@test.local`, password: 'rahasia123', username: `warga_awb${tag}` });
  check(`Daftar warga_awb${tag} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
  const me = (await api(jar, '/api/me')).data;
  const cid = me.citizen.id;
  const uid = me.user.id;
  db.prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(Date.now() + 86400000, uid);
  const jobs = (await api(jar, '/api/jobs')).data.jobs || [];
  const job = jobs.find((j) => j.region_id === me.citizen.region_id && j.is_admin === 1)
    || jobs.find((j) => j.region_id === me.citizen.region_id && Number(j.level_min || 0) <= 1);
  check(`Ada lowongan di wilayah warga_awb${tag}`, !!job, `jobs=${jobs.length}`);
  const ap = await api(jar, '/api/jobs/apply', { job_id: job.id });
  check(`warga_awb${tag} melamar pekerjaan`, ap.status === 200 && ap.data.ok, `status=${ap.status} ${ap.data.error || ''}`);
  const on = await api(jar, '/api/jobs/auto-work', { on: true, mode: 'normal' });
  check(`warga_awb${tag} menyalakan kerja otomatis`, on.status === 200 && on.data.autoWork?.active === true, `status=${on.status}`);
  return { jar, cid, jobId: job.id };
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[auto-work-batch-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'auto-work-batch-test-secret', AUTO_WORK_INTERVAL_MS: '1000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    await sleep(1200);
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout = 30000;');
    const cit = (id) => db.prepare('SELECT * FROM citizens WHERE id = ?').get(id);

    // (4) Versi tetap benar setelah renumber.
    const world = await (await fetch(BASE + '/api/world')).json().catch(() => ({}));
    check('/api/world 200 + versi 8.0.63', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (1) Dua warga siap shift; (2) satu warga yang lowongannya dihapus.
    const A = await setupCitizen('a', db);
    const B = await setupCitizen('b', db);
    const C = await setupCitizen('c', db);

    // Lowongan C dihapus admin → runner harus mematikan auto-work C.
    db.prepare('DELETE FROM jobs WHERE id = ?').run(C.jobId);

    // DISIPLIN ANTI-RACE (pola e2e [68]): runner fire-and-forget di
    // tiap request /api/ — selama setup A/B/C bisa sudah shift 1×.
    // Nol-kan penghitung + setel energi 100, lalu tunggu jendela
    // throttle (1000 ms) lewat sebelum trigger yang diukur.
    for (const x of [A, B]) {
      db.prepare('UPDATE citizens SET auto_work_shifts = 0, energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), x.cid);
    }
    db.prepare('UPDATE citizens SET energy = 100, energy_updated_at = ? WHERE id = ?').run(Date.now(), C.cid);
    await sleep(1500);

    // Trigger: satu GET /api/me → runner jalan sekali di background.
    await api(A.jar, '/api/me');
    await sleep(2500);

    const a = cit(A.cid);
    const b = cit(B.cid);
    const c = cit(C.cid);
    check('A: 1 shift jalan (energi 100 → 0)', a.energy === 0 && a.auto_work_shifts === 1, `energi=${a.energy} shifts=${a.auto_work_shifts}`);
    check('B: 1 shift jalan (energi 100 → 0)', b.energy === 0 && b.auto_work_shifts === 1, `energi=${b.energy} shifts=${b.auto_work_shifts}`);
    check('C: auto-work dimatikan (lowongan dihapus)', c.auto_work_until === 0, `until=${c.auto_work_until}`);
    const notifC = db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND title = 'Kerja otomatis berhenti'").get(C.cid).n;
    check('C: notifikasi berhenti 1×', notifC === 1, `notif=${notifC}`);

    // (3) Cek statis: tidak ada lagi query per kandidat.
    const src = fs.readFileSync(ROOT + 'src/auto-work.js', 'utf8');
    check('Statis: tanpa SELECT user_id per kandidat', !src.includes("one('SELECT user_id FROM citizens WHERE id"));
    check('Statis: tanpa SELECT jobs per kandidat', !src.includes("one('SELECT id FROM jobs WHERE id"));
    check('Statis: daftar kandidat membawa user_id', src.includes('SELECT id, user_id FROM citizens WHERE auto_work_until > 0'));
    check('Statis: daftar lowongan diambil sekali', src.includes("SELECT id FROM jobs')).map"));

    db.close();
  } finally {
    stop();
  }
  console.log(`\n[auto-work-batch-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
