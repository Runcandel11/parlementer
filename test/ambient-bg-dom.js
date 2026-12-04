// Parlementer — tes DOM tanpa latar ambient (v8.0.0).
// Pengganti tes latar ambient v6.0.5: sejak tema Dark Gold (4 Des
// 2026, perintah pemilik 10:20 WIB) latar belakang DIHAPUS —
// animasi ambient-drift + tiga lapis radial-gradient body SUDAH
// DICABUT dengan sengaja. Permukaan jadi solid gelap (#070b14).
// Membuktikan (server sungguhan + CSS yang disajikan):
//   (1) VERSI: /api/world melaporkan 8.0.0;
//   (2) body EFEKTIF: background solid var(--bg), TANPA
//       background-image, TANPA animasi;
//   (3) TIDAK ADA keyframes ambient-drift di CSS;
//   (4) TIDAK ADA radial-gradient di aturan body manapun.
// Jalankan: node test/ambient-bg-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3476);
const DB_PATH = testDbPath('/tmp/parlementer-ambient-bg-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.27';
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ambient-bg-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ambient-bg-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[ambient-bg-dom] server tidak menyala'); return; }

    // --- (1) Versi.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 8.0.27', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2)-(4) CSS yang disajikan server.
    const cssRes = await fetch(BASE + '/css/style.css');
    check('CSS disajikan (200)', cssRes.status === 200, `status=${cssRes.status}`);
    const css = await cssRes.text();

    const bodyEff = lastRule(css, 'body');
    check('body efektif: background solid var(--bg)',
      bodyEff.includes('background: var(--bg);'), bodyEff.slice(0, 120).replace(/\s+/g, ' '));
    check('body efektif: TANPA background-image',
      bodyEff.includes('background-image: none;'));
    check('body efektif: TANPA animasi',
      bodyEff.includes('animation: none;'));
    check('body efektif: TANPA radial-gradient',
      !bodyEff.includes('radial-gradient'));
    check('TIDAK ADA keyframes ambient-drift di CSS',
      !css.includes('@keyframes ambient-drift'));
    check('TIDAK ADA referensi animasi ambient-drift di aturan CSS',
      !/animation:\s*ambient-drift/.test(css));
    check('seksi tema Dark Gold ada di CSS', css.includes('DARK GOLD'));
  } finally {
    stop();
  }
  console.log(`\n[ambient-bg-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
