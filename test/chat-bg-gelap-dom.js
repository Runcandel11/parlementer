// Parlementer — tes DOM latar chat gelap/plain (perintah bos 3 Des 2026):
// keluhan pemain di #/chat — "tampilan UI terlalu rame, bikin warna yg
// plain aja malah elegan, background warna warni gak perlu". Latar chat
// (dan messages/music yang juga pakai 'night') harus jadi latar POLOS
// GELAP: foto neon (night.jpg) hampir tidak terlihat, permukaan chat
// berlatar solid gelap, teks kontras.
// Membuktikan (server sungguhan + CSS/JS yang disajikan):
//   (1) VERSI: /api/world melaporkan 7.0.82;
//   (2) Overlay khusus night ada (#page-bg[data-bg="night"]::after +
//       #page-bg-next[...]) dengan SEMUA alpha >= 0,94 — foto neon
//       praktis tidak terlihat (plain), dan LEBIH GELAP dari overlay
//       default (alpha tengah default cuma 0,70);
//   (3) Overlay default (.86/.70/.84) dan overlay pasar (.55/.40/.62)
//       TIDAK berubah — halaman lain tidak kena;
//   (4) Permukaan chat solid gelap: .chat-column var(--panel) #0e1626,
//       .msg-bubble #101828, .chat-input var(--bg2) — semuanya TANPA
//       backdrop-filter (kaca dicabut);
//   (5) Banner hero halaman night ikut digelapkan
//       (.page-hero[data-bg="night"] .page-hero-shade, alpha >= 0,72)
//       dan page() memasang data-bg pada hero;
//   (6) PAGE_BG memetakan chat/messages/music ke 'night'.
// Jalankan: node test/chat-bg-gelap-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3534);
const DB_PATH = testDbPath('/tmp/parlementer-chat-bg-gelap-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.82';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Aturan terakhir untuk sebuah selektor (pola ui-overhaul-dom.js).
function lastRule(css, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}', 'g');
  const all = [...css.matchAll(re)];
  return all.length ? all[all.length - 1][1] : '';
}

// Semua alpha rgba(7,11,20,X) di dalam sebuah isi aturan.
function nightAlphas(ruleBody) {
  return [...ruleBody.matchAll(/rgba\(7,11,20,([\d.]+)\)/g)].map((m) => parseFloat(m[1]));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[chat-bg-gelap-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'chat-bg-gelap-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[chat-bg-gelap-dom] server tidak menyala'); return; }

    // --- (1) Versi.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.82', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // --- (2)-(5) CSS yang disajikan server.
    const cssRes = await fetch(BASE + '/css/style.css');
    check('CSS disajikan (200)', cssRes.status === 200, `status=${cssRes.status}`);
    const css = await cssRes.text();

    const nightRule = (css.match(/#page-bg\[data-bg="night"\]::after\s*\{([^}]*)\}/) || [])[1] || '';
    const nightNextRule = (css.match(/#page-bg-next\[data-bg="night"\]::after\s*\{([^}]*)\}/) || [])[1] || '';
    const nightA = nightAlphas(nightRule);
    check('overlay khusus night ada (#page-bg[data-bg="night"]::after)',
      !!nightRule, nightRule.slice(0, 80));
    check('overlay night: semua alpha >= 0,94 (foto neon praktis tak terlihat = plain)',
      nightA.length === 3 && nightA.every((a) => a >= 0.94), `alpha=[${nightA.join(', ')}]`);
    check('overlay night juga di lapisan crossfade (#page-bg-next)',
      !!nightNextRule && nightAlphas(nightNextRule).every((a) => a >= 0.94),
      `alpha=[${nightAlphas(nightNextRule).join(', ')}]`);

    const defRule = (css.match(/#page-bg::after\s*\{([^}]*)\}/) || [])[1] || '';
    const defA = nightAlphas(defRule);
    check('overlay night LEBIH GELAP dari default (tengah 0,95 vs 0,70)',
      defA.length === 3 && nightA.length === 3 && Math.min(...nightA) > Math.min(...defA),
      `night-min=${Math.min(...nightA)}, default-min=${Math.min(...defA)}`);

    // --- (3) Halaman lain tidak kena.
    check('overlay default TIDAK berubah (.86/.70/.84)',
      JSON.stringify(defA) === JSON.stringify([0.86, 0.7, 0.84]), `alpha=[${defA.join(', ')}]`);
    const mktRule = (css.match(/#page-bg\[data-bg="market"\]::after\s*\{([^}]*)\}/) || [])[1] || '';
    check('overlay pasar TIDAK berubah (.55/.40/.62)',
      JSON.stringify(nightAlphas(mktRule)) === JSON.stringify([0.55, 0.4, 0.62]),
      `alpha=[${nightAlphas(mktRule).join(', ')}]`);

    // --- (4) Permukaan chat solid gelap, tanpa kaca/blur.
    const panelHex = (css.match(/--panel:\s*(#[0-9a-fA-F]{6})/) || [])[1] || '';
    check('token --panel solid gelap (#0e1626)', panelHex.toLowerCase() === '#0e1626', panelHex);
    const colRule = lastRule(css, '.chat-column');
    check('kolom chat: solid var(--panel), TANPA backdrop-filter',
      colRule.includes('background: var(--panel);') && !colRule.includes('backdrop-filter'),
      colRule.replace(/\s+/g, ' ').slice(0, 100));
    const bubRule = lastRule(css, '.msg-bubble');
    check('gelembung chat: solid #101828, TANPA backdrop-filter',
      bubRule.includes('background: #101828;') && !bubRule.includes('backdrop-filter'),
      bubRule.replace(/\s+/g, ' ').slice(0, 100));
    const inpRule = lastRule(css, '.chat-input');
    check('input chat: solid var(--bg2), TANPA backdrop-filter',
      inpRule.includes('background: var(--bg2);') && !inpRule.includes('backdrop-filter'),
      inpRule.replace(/\s+/g, ' ').slice(0, 100));

    // --- (5) Banner hero halaman night ikut digelapkan.
    const heroRule = (css.match(/\.page-hero\[data-bg="night"\]\s+\.page-hero-shade\s*\{([^}]*)\}/) || [])[1] || '';
    const heroA = nightAlphas(heroRule);
    check('shade hero night ada dan gelap (alpha >= 0,72, maks >= 0,90)',
      heroA.length === 2 && Math.min(...heroA) >= 0.72 && Math.max(...heroA) >= 0.90,
      `alpha=[${heroA.join(', ')}]`);

    // --- (6) JS yang disajikan: pemetaan latar + data-bg hero.
    const jsRes = await fetch(BASE + '/js/app.js');
    check('app.js disajikan (200)', jsRes.status === 200, `status=${jsRes.status}`);
    const appJs = await jsRes.text();
    check("PAGE_BG: chat/messages/music memakai 'night'",
      /chat:\s*'night'/.test(appJs) && /messages:\s*'night'/.test(appJs) && /music:\s*'night'/.test(appJs));
    check('page(): hero memasang data-bg (shade night aktif)',
      appJs.includes('data-bg="${currentBgName'));
  } finally {
    stop();
  }
  console.log(`\n[chat-bg-gelap-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
