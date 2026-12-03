// Parlementer — REPRODUKSI bug beli IPO non-owner (laporan LIO/Khalid 2 Des 2026).
// "intinya orang lain ga bisa beli IPO" — pemain selain pemilik perusahaan
// tidak bisa membeli saham saat IPO. Suite ini menguji SEMUA jalur yang
// dicurigai terhadap master v7.0.71, sebelum perbaikan apa pun:
//   (R1) Beli IPO pertama sebagai non-owner (baseline — sudah dicover
//        saham-publik-dom, harus lolos).
//   (R2) Beli IPO KEDUA sebagai pembeli yang sama (jalur ON CONFLICT
//        upsert share_holdings — BELUM PERNAH dites di suite mana pun).
//   (R3) Beli kedua lintas kurs (pembeli Jawa Barat 1,734, upsert).
//   (R4) Beli dengan saldo TEPAT sebesar biaya (tepi floating point).
//   (R5) Beli saat pembeli WAJIB memilih (pemilu parlemen OPEN di negaranya
//        + belum memilih) — gate mustVote di src/app.js:189 menolak SEMUA
//        mutasi POST dengan 403; lalu memilih → beli lolos lagi.
//   (R6) DOM: klik tombol BELI IPO di #/shares sebagai non-owner
//        (alur tombol + input qty + toast — BELUM PERNAH dites dengan
//        listing hidup; saham-publik-dom (7) hanya mengecek bursa kosong).
//   (R7) DOM: pemain mustVote membuka #/shares — klien melemparnya ke
//        #/elections (jebakan yang terlihat seperti "bug"); SEJAK
//        perbaikan fix-ipo-beli, lemparan itu DISERTAI toast pemilu wajib
//        (refreshMe memberitahu alasannya — sebelumnya lemparan diam-diam:
//        toast kosong saat dicek, pemain tidak tahu kenapa ia tidak bisa
//        membuka #/shares / membeli IPO).
// Jalankan: flock /tmp/parl-test.lock node test/ipo-buy-repro-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3549);
const DB_PATH = testDbPath('/tmp/parlementer-ipo-buy-repro-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.81';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const usdToLocal = (usd, rate) => Math.round(((Number(usd) || 0) * 18300 / (rate || 1)) * 100) / 100;
const close = (a, b, tol = 0.05) => Math.abs(Number(a) - Number(b)) <= tol;

// v7.0.81 (bot-defense bagian 2): batas daftar 5/IP/24 jam — tiap jar
// memakai IP loopback sendiri supaya 6 pendaftaran suite ini tidak
// saling menghabiskan bucket rate-limit 127.0.0.1.
function makeJar(ip) {
  let cookie = '';
  return async (url, opts = {}) => {
    const full = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const res = await fetch(full, {
      ...opts,
      headers: { ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
}
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0); }
        get src() { return this._src; }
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

async function waitFor(fn, timeoutMs = 6000, stepMs = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[ipo-buy-repro-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'ipo-buy-repro-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let domF = null;
  let domH = null;
  try {
    await sleep(1200);

    const jarO = makeJar('127.0.0.11');
    const jarB = makeJar('127.0.0.12');
    const jarD = makeJar('127.0.0.13');
    const jarE = makeJar('127.0.0.14');
    const jarF = makeJar('127.0.0.15');
    const jarH = makeJar('127.0.0.16');
    let r = await api(jarO, '/api/auth/register', { email: 'ipoOwner@test.local', password: 'rahasia123', username: 'ipo_owner' });
    check('Daftar pemilik (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarB, '/api/auth/register', { email: 'ipoBuyer@test.local', password: 'rahasia123', username: 'ipo_buyer' });
    check('Daftar pembeli B (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarD, '/api/auth/register', { email: 'ipoJawa@test.local', password: 'rahasia123', username: 'ipo_jawa' });
    check('Daftar pembeli D Jawa Barat (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarE, '/api/auth/register', { email: 'ipoExact@test.local', password: 'rahasia123', username: 'ipo_exact' });
    check('Daftar pembeli E saldo-pas (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarF, '/api/auth/register', { email: 'ipoDom@test.local', password: 'rahasia123', username: 'ipo_dom' });
    check('Daftar pembeli F DOM (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarH, '/api/auth/register', { email: 'ipoMust@test.local', password: 'rahasia123', username: 'ipo_must' });
    check('Daftar pembeli H mustVote (API)', r.status === 200 && r.data.ok, `status=${r.status}`);

    const db = new DatabaseSync(DB_PATH);
    const cid = (username) => db.prepare('SELECT c.id FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?').get(username)?.id;
    const oId = cid('ipo_owner');
    const bId = cid('ipo_buyer');
    const dId = cid('ipo_jawa');
    const eId = cid('ipo_exact');
    const fId = cid('ipo_dom');
    const hId = cid('ipo_must');
    const jakartaId = db.prepare("SELECT id FROM regions WHERE name = 'Jakarta'").get()?.id;
    const jawaId = db.prepare("SELECT id FROM regions WHERE name = 'Jawa Barat'").get()?.id;
    // Patok domisili + kurs: pemilik & B/E/F/H di Jakarta kurs 1; D di Jawa Barat 1,734.
    db.prepare('UPDATE regions SET exchange_rate = 1 WHERE id = ?').run(jakartaId);
    db.prepare('UPDATE regions SET exchange_rate = 1.734 WHERE id = ?').run(jawaId);
    for (const id of [oId, bId, eId, fId, hId]) db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(jakartaId, id);
    db.prepare('UPDATE citizens SET home_region_id = ? WHERE id = ?').run(jawaId, dId);
    db.prepare('UPDATE citizens SET gold = 1000, usd = 100000000 WHERE id = ?').run(oId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(bId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(dId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(fId);
    db.prepare('UPDATE citizens SET usd = 100000000 WHERE id = ?').run(hId);
    const rateOf = (id) => Number(db.prepare('SELECT r.exchange_rate AS rate FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE c.id = ?').get(id)?.rate || 1);
    check('Kurs dipatok: Jakarta 1, Jawa Barat 1,734', rateOf(oId) === 1 && rateOf(dId) === 1.734, `rateO=${rateOf(oId)} rateD=${rateOf(dId)}`);
    const comId = (nm) => db.prepare('SELECT id FROM commodities WHERE name = ?').get(nm)?.id;
    for (const nm of ['Besi Mentah', 'Kayu', 'Batu Bara']) {
      db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,1,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId(nm));
    }
    db.prepare('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,2,100) ON CONFLICT (citizen_id, commodity_id, tier) DO UPDATE SET qty = qty + 100').run(oId, comId('Besi Mentah'));

    const usdOf = async (jar) => (await api(jar, '/api/me')).data?.citizen?.usd;
    const holdingOf = async (jar, companyId) => {
      const d = await api(jar, '/api/shares');
      return d.data?.holdings?.find((h) => h.companyId === companyId)?.shares || 0;
    };

    // --- Pendirian + IPO ---
    r = await api(jarO, '/api/companies', { type: 'factory', name: 'Pabrik Repro', level: 2 });
    check('Pemilik mendirikan Pabrik T2 (API)', r.status === 200 && !!r.data.companyId, `status=${r.status} ${r.data.error || ''}`);
    const pabrikId = r.data.companyId;
    r = await api(jarO, `/api/shares/${pabrikId}/ipo`, { totalShares: 1000, priceLocal: 10000, dividendPct: 30 });
    check('IPO sukses: 1000 lembar @ Rp10.000, maks publik 490', r.status === 200 && r.data.ok && r.data.maxPublic === 490, `status=${r.status} maxPublic=${r.data.maxPublic} priceUsd=${r.data.priceUsd}`);
    const ipoPriceUsd = r.data.priceUsd; // 0,55

    // --- (R1) baseline ---
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 100 });
    check('(R1) Beli IPO pertama 100 lembar sukses (non-owner)', r.status === 200 && r.data.ok && r.data.holding === 100, `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);

    // --- (R2) beli KEDUA, pembeli sama (jalur ON CONFLICT upsert) ---
    const bBefore2 = await usdOf(jarB);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 50 });
    check('(R2) Beli IPO KEDUA 50 lembar sukses (upsert holding)', r.status === 200 && r.data.ok && r.data.holding === 150, `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);
    check('(R2) Saldo B berkurang sebesar biaya 50 lembar',
      close(await usdOf(jarB), bBefore2 - usdToLocal(50 * ipoPriceUsd, 1), 0.05), `delta=${((await usdOf(jarB)) - bBefore2).toFixed(2)}`);

    // --- (R3) beli kedua lintas kurs ---
    r = await api(jarD, `/api/shares/${pabrikId}/buy`, { shares: 10 });
    check('(R3) Pembeli Jawa Barat beli 10 lembar sukses', r.status === 200 && r.data.ok && r.data.holding === 10, `status=${r.status} err=${r.data.error || ''}`);
    r = await api(jarD, `/api/shares/${pabrikId}/buy`, { shares: 10 });
    check('(R3) Pembeli Jawa Barat beli 10 lembar KEDUA sukses (upsert lintas kurs)', r.status === 200 && r.data.ok && r.data.holding === 20, `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);

    // --- (R4) saldo tepat sebesar biaya ---
    const cost5 = usdToLocal(5 * ipoPriceUsd, 1);
    db.prepare('UPDATE citizens SET usd = ? WHERE id = ?').run(cost5, eId);
    check('(R4) Saldo E dipatok tepat = biaya 5 lembar', close(await usdOf(jarE), cost5, 0.01), `saldo=${await usdOf(jarE)} biaya=${cost5}`);
    r = await api(jarE, `/api/shares/${pabrikId}/buy`, { shares: 5 });
    check('(R4) Beli 5 lembar dengan saldo TEPAT sukses', r.status === 200 && r.data.ok && r.data.holding === 5, `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);

    // --- (R6) DOM: klik BELI IPO sebagai non-owner (SEBELUM pemilu dibuat) ---
    domF = await bootDom(BASE + '/#/shares', jarF);
    const docF = domF.window.document;
    const buyBtn = await waitFor(() => docF.querySelector(`[data-buyshare="${pabrikId}"]`));
    check('(R6) DOM #/shares: tombol BELI IPO tampil untuk non-owner', !!buyBtn, `btn=${!!buyBtn}`);
    check('(R6) DOM #/shares: tombol BELI IPO tidak disabled (tersedia 315 lembar)', buyBtn ? !buyBtn.disabled : false, `disabled=${buyBtn?.disabled}`);
    const qtyInput = docF.querySelector(`#buy-qty-${pabrikId}`);
    check('(R6) DOM #/shares: input jumlah lembar ada', !!qtyInput, `input=${!!qtyInput}`);
    if (buyBtn && qtyInput) {
      qtyInput.value = '5';
      buyBtn.click();
      const toastOk = await waitFor(() => {
        const t = docF.querySelector('#toast')?.textContent || '';
        return t.includes('Berhasil membeli') ? t : null;
      });
      check('(R6) DOM: klik BELI IPO → toast "Berhasil membeli"', !!toastOk, `toast=${(docF.querySelector('#toast')?.textContent || '').slice(0, 80)}`);
      check('(R6) DOM: holding F menjadi 5 lembar setelah klik', (await holdingOf(jarF, pabrikId)) === 5, `holding=${await holdingOf(jarF, pabrikId)}`);
    }

    // --- (R5) mustVote: negara + pemilu parlemen OPEN + kandidat ---
    const countryIns = db.prepare("INSERT INTO country (name, ideology, system, founder_id, capital) VALUES (NULL, 'Nasionalisme', 'presidensial', ?, 'Jakarta')").run(oId);
    const countryId = Number(countryIns.lastInsertRowid);
    db.prepare('UPDATE regions SET country_id = ? WHERE id = ?').run(countryId, jakartaId);
    const partyIns = db.prepare("INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, seats, created_at) VALUES ('Partai Repro', 'REPRO', 'Nasionalis', ?, ?, 'open', 0, ?)").run(oId, jakartaId, Date.now());
    const partyId = Number(partyIns.lastInsertRowid);
    const now = Date.now();
    const elIns = db.prepare("INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at) VALUES ('parliament', 'open', ?, ?, ?, ?)").run(now - 3600000, now + 3600000, countryId, now);
    const electionId = Number(elIns.lastInsertRowid);
    db.prepare('INSERT INTO election_candidates (election_id, citizen_id, party_id, votes) VALUES (?, ?, ?, 0)').run(electionId, oId, partyId);
    const meB = await api(jarB, '/api/me');
    check('(R5) /api/me pembeli B: mustVote terisi saat pemilu OPEN belum dipilih',
      !!meB.data?.mustVote && Array.isArray(meB.data.mustVote.elections) && meB.data.mustVote.elections.length === 1,
      `mustVote=${JSON.stringify(meB.data?.mustVote || null)}`);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 10 });
    check('(R5) Pembeli mustVote: beli IPO DITOLAK 403 "Pemilu sedang berlangsung"',
      r.status === 403 && (r.data.error || '').includes('Pemilu') && !!r.data.mustVote,
      `status=${r.status} err=${(r.data.error || '').slice(0, 90)}`);
    r = await api(jarB, `/api/elections/${electionId}/vote`, { party_id: partyId });
    check('(R5) Pembeli memilih di pemilu parlemen', r.status === 200 && r.data.ok, `status=${r.status} ${r.data.error || ''}`);
    const meB2 = await api(jarB, '/api/me');
    check('(R5) /api/me pembeli B: mustVote hilang setelah memilih', !meB2.data?.mustVote, `mustVote=${JSON.stringify(meB2.data?.mustVote || null)}`);
    r = await api(jarB, `/api/shares/${pabrikId}/buy`, { shares: 10 });
    check('(R5) Setelah memilih: beli IPO 10 lembar sukses lagi', r.status === 200 && r.data.ok && r.data.holding === 160, `status=${r.status} holding=${r.data.holding} err=${r.data.error || ''}`);

    // --- (R7) DOM: pemain mustVote (H, belum memilih) membuka #/shares ---
    domH = await bootDom(BASE + '/#/shares', jarH);
    const bounced = await waitFor(() => domH.window.location.hash === '#/elections' ? true : null, 8000);
    check('(R7) DOM: pemain mustVote dibuka #/shares → klien melempar ke #/elections',
      bounced === true, `hash=${domH.window.location.hash}`);
    const toastH = domH.window.document.querySelector('#toast')?.textContent || '';
    check('(R7) DOM: toast pemilu wajib tampil saat dilempar', toastH.includes('Pemilu'), `toast=${toastH.slice(0, 80)}`);

    db.close();
  } catch (e) {
    failed++;
    console.log('  ✗ ERROR: ' + (e?.stack || e));
  } finally {
    try { if (domF) domF.window.close(); } catch {}
    try { if (domH) domH.window.close(); } catch {}
    stop();
  }
  console.log(`\n[ipo-buy-repro-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main();
