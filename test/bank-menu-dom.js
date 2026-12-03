// Parlementer — tes DOM Menu Bank Pemain + batas 4 bank per negara (v7.0.71, jsdom + server sungguhan).
// Membuktikan fitur BARU (perintah pemilik 2 Des 2026 06:06 WIB):
//   (1) /api/world melaporkan versi 7.0.71; skema 66 (player_banks.country_id
//       + index idx_player_banks_country; backfill dari negara pemilik saat
//       migrasi);
//   (2) Menu "Bank" di drawer Ekonomi muncul untuk SEMUA pemain (level 1+);
//       halaman #/bank terkunci di bawah Level 10 (pesan syarat + tanpa form
//       pendirian + tanpa tombol PILIH di daftar bank — read-only);
//   (3) Batas 4 bank pemain per negara: pendiri ke-5 di negara yang sama
//       DITOLAK 400 ("Negaramu sudah punya 4 bank pemain (maksimal)");
//       pendiri di negara lain LOLOS; 1 pemain tetap max 1 bank; level <10
//       DITOLAK 400 (pesan menyebut Level 10);
//   (4) GET /api/bank/list mengembalikan myCountryId/myCountryName/
//       myCountryBankCount/myCountryBankLimit + country_id per bank pemain;
//       GET /api/bank/mine membawa country_id;
//   (5) Judul halaman #/bank = nama bank bila pemain sudah punya bank;
//       form pendirian tampil untuk level 10+ (tombol nonaktif + peringatan
//       bila negara sudah 4/4); #/transfer tetap render (DAFTAR BANK +
//       PINJAMAN) TANPA panel pemilik/form pendirian (pindah ke #/bank);
//   (6) Statis: ROUTES.bank + renderBankPage + NAV bank + PAGE_BG bank +
//       i18n bank.* baru id+en + panduan ekonomi-27 (total 250).
// Jalankan: node test/bank-menu-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3528;
const DB_PATH = '/tmp/parlementer-bank-menu-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.81';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const approx = (a, b) => Math.abs(Number(a) - Number(b)) < 0.02;

// v7.0.81 (bot-defense bagian 2): batas daftar 5/IP/24 jam — tiap jar
// memakai IP loopback sendiri supaya 8 pendaftaran suite ini tidak
// saling menghabiskan bucket rate-limit 127.0.0.1.
function makeJar(base, ip) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? base + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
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

async function waitFor(fn, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function me(jar) {
  return (await api(jar, '/api/me')).data?.citizen || {};
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bank-menu-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bank-menu-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  const doms = [];
  const db = new DatabaseSync(DB_PATH);

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[bank-menu-dom] server tidak menyala'); process.exitCode = 1; return; }

    // (1) Versi + skema.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.75', world.version === EXPECTED_VERSION, `version=${world.version}`);
    const schemaRow = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Skema 67: db_meta schema_version = 67', schemaRow?.value === '67', `schema=${schemaRow?.value}`);
    const pbCols = db.prepare('PRAGMA table_info(player_banks)').all().map((c) => c.name);
    check('Skema 66: player_banks.country_id ada', pbCols.includes('country_id'), `cols=${pbCols.join(',')}`);
    const idx = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'index' AND name = 'idx_player_banks_country'").get();
    check('Skema 66: index idx_player_banks_country ada', !!idx);

    // (2) Daftar 8 pemain: F1..F5 (negara A), F6 (negara B), L1 (level 1,
    // negara A), N1 (level 10 tanpa bank, negara A).
    const jars = {};
    const ids = {};
    const users8 = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'l1', 'n1'];
    for (let i = 0; i < users8.length; i++) {
      const u = users8[i];
      jars[u] = makeJar(BASE, `127.0.0.${11 + i}`);
      const r = await api(jars[u], '/api/auth/register', { email: `domBm${u}@test.local`, password: 'rahasia123', username: `menu_${u}` });
      check(`Daftar menu_${u} (API)`, r.status === 200 && r.data.ok, `status=${r.status}`);
      ids[u] = (await me(jars[u])).id;
    }

    // F1: Level 10 + emas, lalu dirikan negara A (syarat bank).
    db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(ids.f1);
    const foundA = await api(jars.f1, '/api/countries', { ideology: 'Konservatisme', system: 'presidensial' });
    check('F1 mendirikan negara A (syarat bank)', foundA.status === 200, `status=${foundA.status} ${foundA.data.error || ''}`);
    const owned = db.prepare('SELECT id, country_id FROM regions WHERE country_id IS NOT NULL LIMIT 1').get();
    const countryA = owned.country_id;
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, ids.f1);
    db.prepare("UPDATE regions SET currency_code = 'JWRp', exchange_rate = 1.83 WHERE id = ?").run(owned.id);
    // F2..F5, L1, N1 jadi warga negara A.
    for (const u of ['f2', 'f3', 'f4', 'f5', 'l1', 'n1']) {
      db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(owned.id, ids[u]);
    }
    for (const u of ['f2', 'f3', 'f4', 'f5', 'n1']) {
      db.prepare('UPDATE citizens SET level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(ids[u]);
    }
    db.prepare('UPDATE citizens SET level = 1, gold = 0 WHERE id = ?').run(ids.l1);
    // F6: negara B di wilayah lain (tanpa negara).
    const regionB = db.prepare('SELECT id FROM regions WHERE country_id IS NULL AND id <> ? LIMIT 1').get(owned.id);
    db.prepare('UPDATE citizens SET home_region_id = ?, level = 10, gold = 2000, usd = 100000000 WHERE id = ?').run(regionB.id, ids.f6);
    const foundB = await api(jars.f6, '/api/countries', { ideology: 'Liberalisme', system: 'presidensial' });
    check('F6 mendirikan negara B (syarat bank)', foundB.status === 200, `status=${foundB.status} ${foundB.data.error || ''}`);
    const countryB = db.prepare('SELECT country_id FROM regions WHERE id = ?').get(regionB.id).country_id;
    check('Negara A dan B berbeda', countryA !== null && countryB !== null && countryA !== countryB, `A=${countryA} B=${countryB}`);

    // (3) Dirikan 4 bank di negara A → semua sukses.
    const names = { f1: 'Bank Satu', f2: 'Bank Dua', f3: 'Bank Tiga', f4: 'Bank Empat' };
    const codes = {};
    for (const u of ['f1', 'f2', 'f3', 'f4']) {
      const fb = await api(jars[u], '/api/bank/found', { name: names[u], savings_rate: 0.01, loan_rate: 0.08 });
      check(`Dirikan ${names[u]} (negara A): ok, kode pb_<id>`, fb.status === 200 && fb.data.ok && /^pb_\d+$/.test(fb.data.code || ''), `status=${fb.status} code=${fb.data.code} ${fb.data.error || ''}`);
      codes[u] = fb.data.code;
    }
    const rowsA = db.prepare('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?').get(countryA);
    check('DB: 4 bank pemain tercatat di negara A', rowsA?.n === 4, `n=${rowsA?.n}`);
    const rowF1 = db.prepare('SELECT country_id FROM player_banks WHERE owner_id = ?').get(ids.f1);
    check('DB: bank F1 punya country_id = negara A', rowF1?.country_id === countryA, `country_id=${rowF1?.country_id}`);

    // (3b) Pendiri ke-5 di negara A → DITOLAK 400.
    const f5goldBefore = (await me(jars.f5)).gold;
    const fb5 = await api(jars.f5, '/api/bank/found', { name: 'Bank Lima', savings_rate: 0.01, loan_rate: 0.08 });
    check('Pendiri ke-5 di negara A: DITOLAK 400', fb5.status === 400, `status=${fb5.status} ${fb5.data.error || ''}`);
    check('Pesan penolakan menyebut "4 bank pemain"', (fb5.data.error || '').includes('4 bank'), `${fb5.data.error || ''}`);
    const f5goldAfter = (await me(jars.f5)).gold;
    check('Pendirian gagal: emas F5 tidak berkurang', approx(f5goldAfter, f5goldBefore), `gold=${f5goldAfter} (sebelum ${f5goldBefore})`);

    // (3c) Aturan lama tetap: max 1 bank/pemain + level <10.
    const secondBank = await api(jars.f1, '/api/bank/found', { name: 'Bank Satu Lagi', savings_rate: 0.01, loan_rate: 0.08 });
    check('Bank kedua untuk F1: DITOLAK 400', secondBank.status === 400, `status=${secondBank.status}`);
    const lowLvl = await api(jars.l1, '/api/bank/found', { name: 'Bank Kecil', savings_rate: 0.01, loan_rate: 0.08 });
    check('Dirikan bank level 1 (punya negara): DITOLAK 400', lowLvl.status === 400, `status=${lowLvl.status} ${lowLvl.data.error || ''}`);
    check('Pesan penolakan level menyebut "Level 10"', (lowLvl.data.error || '').includes('Level 10'), `${lowLvl.data.error || ''}`);

    // (3d) Pendiri di negara B → sukses (slot negara B masih kosong).
    const fb6 = await api(jars.f6, '/api/bank/found', { name: 'Bank Enam', savings_rate: 0.01, loan_rate: 0.08 });
    check('Dirikan Bank Enam (negara B): ok', fb6.status === 200 && fb6.data.ok, `status=${fb6.status} ${fb6.data.error || ''}`);
    const rowsB = db.prepare('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?').get(countryB);
    check('DB: 1 bank pemain tercatat di negara B', rowsB?.n === 1, `n=${rowsB?.n}`);

    // (4) GET /api/bank/list: hitungan negara + country_id per bank.
    const listA = await api(jars.f5, '/api/bank/list');
    check('List (negara A): myCountryId = negara A', listA.data.myCountryId === countryA, `myCountryId=${listA.data.myCountryId}`);
    check('List (negara A): myCountryBankCount = 4', listA.data.myCountryBankCount === 4, `count=${listA.data.myCountryBankCount}`);
    check('List (negara A): myCountryBankLimit = 4', listA.data.myCountryBankLimit === 4, `limit=${listA.data.myCountryBankLimit}`);
    check('List (negara A): myCountryName terisi', typeof listA.data.myCountryName === 'string' && listA.data.myCountryName.length > 0, `name=${listA.data.myCountryName}`);
    const playerBanks = (listA.data.banks || []).filter((b) => b.kind === 'player');
    check('List: 5 bank pemain total (4 negara A + 1 negara B)', playerBanks.length === 5, `n=${playerBanks.length}`);
    check('List: 4 bank pemain country_id = negara A', playerBanks.filter((b) => b.country_id === countryA).length === 4,
      JSON.stringify(playerBanks.map((b) => [b.name, b.country_id])));
    check('List: 1 bank pemain country_id = negara B', playerBanks.filter((b) => b.country_id === countryB).length === 1, '');
    const listB = await api(jars.f6, '/api/bank/list');
    check('List (negara B): myCountryBankCount = 1', listB.data.myCountryBankCount === 1, `count=${listB.data.myCountryBankCount}`);
    check('List (negara B): myCountryId = negara B', listB.data.myCountryId === countryB, `myCountryId=${listB.data.myCountryId}`);
    const mineF1 = await api(jars.f1, '/api/bank/mine');
    check('GET /api/bank/mine F1: country_id = negara A', mineF1.data.bank?.country_id === countryA, `country_id=${mineF1.data.bank?.country_id}`);
    const listL1 = await api(jars.l1, '/api/bank/list');
    check('List (level 1, negara A): myCountryBankCount = 4', listL1.data.myCountryBankCount === 4, `count=${listL1.data.myCountryBankCount}`);

    // (5) Statis: route + drawer + i18n + panduan + file baru.
    const appText = await (await fetch(BASE + '/js/app.js')).text();
    check("Statis: ROUTES.bank memanggil renderBankPage",
      appText.includes('ROUTES.bank') && appText.includes('renderBankPage'), 'ROUTES.bank');
    check("Statis: NAV Ekonomi berisi ['bank', 'nav.bank', 'coins']",
      appText.includes("['bank', 'nav.bank', 'coins']"), 'NAV bank');
    check('Statis: PAGE_BG bank = market', appText.includes("bank: 'market'") || appText.includes('bank: "market"'), 'PAGE_BG');
    check("Statis: ROUTES.transfer TIDAK lagi memanggil /api/bank/found + /api/bank/rates",
      !appText.includes("post('/api/bank/found'") && !appText.includes("post('/api/bank/rates'"), 'found/rates pindah');
    check("Statis: ROUTES.transfer MASIH memanggil /api/bank/choose (pilih bank)",
      appText.includes("post('/api/bank/choose'"), 'choose tetap');
    const menuJs = await (await fetch(BASE + '/js/bank-menu.js')).text();
    check('Statis: bank-menu.js memuat renderBankPage + found + rates',
      menuJs.includes('function renderBankPage') && menuJs.includes("post('/api/bank/found'") && menuJs.includes("post('/api/bank/rates'"), 'bank-menu.js');
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('Statis: index.html memuat bank-menu.min.js', indexHtml.includes('bank-menu.min.js'), 'index.html');
    const guideJs = await (await fetch(BASE + '/js/guide-data.js')).text();
    const guideIds = guideJs.match(/\{ id: '[^']+', cat: '/g) || [];
    check("Statis: panduan ekonomi-27 ada (total 250)",
      guideJs.includes("id: 'ekonomi-27'") && guideIds.length === 250, `total=${guideIds.length}`);
    const i18nJs = await (await fetch(BASE + '/js/i18n.js')).text();
    for (const k of ['nav.bank', 'bank.lockedTitle', 'bank.lockedDesc', 'bank.countrySlots', 'bank.countryFull', 'bank.noCountry', 'bank.noCountryShort']) {
      check(`Statis: i18n ${k} ada (id+en)`, (i18nJs.match(new RegExp(`'${k.replace('.', '\\.')}'`, 'g')) || []).length >= 2, `n=${(i18nJs.match(new RegExp(`'${k.replace('.', '\\.')}'`, 'g')) || []).length}`);
    }

    // (6a) DOM #/bank sebagai level 1 (L1): menu muncul, halaman TERKUNCI.
    const domL1 = await bootDom(BASE + '/#/bank', jars.l1);
    doms.push(domL1);
    const drawerBtn = await waitFor(() => domL1.window.document.querySelector('[data-route="bank"]'), 12000);
    check('DOM level 1: entri drawer "Bank" muncul', !!drawerBtn && (drawerBtn.textContent || '').includes('Bank'), drawerBtn ? drawerBtn.textContent.trim() : 'tidak ada');
    const lockedText = await waitFor(() => {
      const t = domL1.window.document.body?.textContent || '';
      return (t.includes('BANK TERKUNCI') && t.includes('Level 10')) ? t : null;
    }, 12000);
    check('DOM level 1: #/bank terkunci (BANK TERKUNCI + Level 10)', !!lockedText);
    check('DOM level 1: pesan syarat menyebut 500 emas', (lockedText || '').includes('500 emas'), '');
    check('DOM level 1: form pendirian TIDAK ada (#bk-name)', !domL1.window.document.getElementById('bk-name'));
    check('DOM level 1: tombol PILIH tidak ada di daftar bank (read-only)', !domL1.window.document.querySelector('[data-bank-pick]'));
    check('DOM level 1: daftar bank tetap tampil (Bank Satu)', (domL1.window.document.body?.textContent || '').includes('Bank Satu'));

    // (6b) DOM #/bank sebagai level 10 tanpa bank di negara penuh (N1):
    // form tampil, tombol nonaktif, peringatan 4/4.
    const domN1 = await bootDom(BASE + '/#/bank', jars.n1);
    doms.push(domN1);
    const formN1 = await waitFor(() => domN1.window.document.getElementById('bk-name'), 12000);
    check('DOM level 10 (negara penuh): form pendirian tampil (#bk-name)', !!formN1);
    const foundBtn = domN1.window.document.getElementById('btn-bk-found');
    check('DOM level 10 (negara penuh): tombol dirikan NONAKTIF', !!foundBtn && foundBtn.disabled === true, foundBtn ? `disabled=${foundBtn.disabled}` : 'tidak ada');
    const n1Text = domN1.window.document.body?.textContent || '';
    check('DOM level 10 (negara penuh): slot tampil "4/4"', n1Text.includes('4/4'), '');
    check('DOM level 10 (negara penuh): peringatan "sudah punya 4 bank pemain"', n1Text.includes('sudah punya 4 bank pemain'), '');

    // (6c) DOM #/bank sebagai pemilik (F1): judul = nama bank + panel pemilik.
    const domF1 = await bootDom(BASE + '/#/bank', jars.f1);
    doms.push(domF1);
    const titleF1 = await waitFor(() => {
      const t = domF1.window.document.body?.textContent || '';
      return t.includes('Bank Satu') ? t : null;
    }, 12000);
    check('DOM pemilik: judul halaman = nama bank (Bank Satu)', !!titleF1);
    check('DOM pemilik: panel pemilik tampil (BANKKU (PANEL PEMILIK))', (domF1.window.document.body?.textContent || '').includes('BANKKU (PANEL PEMILIK)'));
    check('DOM pemilik: form ubah bunga tampil (#bk-sav)', !!domF1.window.document.getElementById('bk-sav'));
    check('DOM pemilik: slot negara tampil "4/4"', (domF1.window.document.body?.textContent || '').includes('4/4'));

    // (7) DOM #/transfer sebagai pemilik: tetap render, TANPA panel pemilik/form.
    const domT = await bootDom(BASE + '/#/transfer', jars.f1);
    doms.push(domT);
    const transferText = await waitFor(() => {
      const t = domT.window.document.body?.textContent || '';
      return (t.includes('DAFTAR BANK') && t.includes('PINJAMAN (HUTANG)')) ? t : null;
    }, 12000);
    check('DOM #/transfer: tetap render (DAFTAR BANK + PINJAMAN (HUTANG))', !!transferText);
    check('DOM #/transfer: form pendirian TIDAK ada (#bk-name)', !domT.window.document.getElementById('bk-name'));
    check('DOM #/transfer: panel pemilik TIDAK ada (#bk-sav)', !domT.window.document.getElementById('bk-sav'));
    check('DOM #/transfer: bank pemain tetap tampil di daftar (Bank Satu)', (domT.window.document.body?.textContent || '').includes('Bank Satu'));
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bank-menu-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('[bank-menu-dom] ERROR:', e); process.exitCode = 1; });
