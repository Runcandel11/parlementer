// Parlementer — tes DOM Bot Defense BAGIAN 2 (v7.0.81, jsdom + server sungguhan).
// Membuktikan "sembunyikan akun ter-ban + keraskan pendaftaran" (perintah
// pemilik 2 Des 2026: "bot udah pasti, banned and hide seluruh akun nya"):
//   (1) Blocklist domain: @test.com/@example.com/@example.org/@example.net
//       ditolak 400 (termasuk huruf besar); kontrol @test.local + domain
//       mirip test.com.evil.com lolos 200 (cocok persis, bukan substring).
//   (2) Limit daftar 5/IP/24 jam: 5 pendaftaran dari 1 IP lolos, ke-6 429;
//       IP lain masih bisa daftar.
//   (3) Hide: akun ter-ban hilang dari /api/world + /api/stats + /api/me +
//       /api/regions + topLevel + census; admin tetap melihat (total +
//       label BANNED, tidak eligible); setelah unban, semua kembali.
//   (4) UI kartu admin: baris "IP Daftar" menampilkan IP pendaftaran
//       (dari account_ips, v7.0.75) untuk akun dari IP terdeteksi; '—'
//       untuk akun dari loopback (tidak direkam anti-ganda).
//   (5) Statis: app.min.js berisi 'IP Daftar'; versi 7.0.81; skema 67.
// Jalankan: node test/bot-defense-2-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3555;
const DB_PATH = '/tmp/parlementer-bot-defense-2-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.81';
const BOOTSTRAP_CODE = 'bot-defense-2-test-code';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// v7.0.81 (bot-defense bagian 2): batas daftar 5/IP/24 jam — tiap jar
// memakai IP loopback sendiri supaya pendaftaran suite ini tidak saling
// menghabiskan bucket rate-limit 127.0.0.1.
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

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return fn();
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[bot-defense-2-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'bot-defense-2-test-secret', ADMIN_BOOTSTRAP_CODE: BOOTSTRAP_CODE },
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
    if (!up) { console.log('[bot-defense-2-dom] server tidak menyala'); process.exitCode = 1; return; }

    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi 7.0.81', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (0) Setup: admin + helper daftar.
    const jarA = makeJar(BASE, '127.0.0.201');
    const rA = await api(jarA, '/api/auth/register', { email: 'adm-bot2@test.local', password: 'rahasia123', username: 'admin_bot2', admin_code: BOOTSTRAP_CODE });
    const meA = (await api(jarA, '/api/me')).data;
    check('Daftar admin (bootstrap code)', rA.status === 200 && rA.data.ok && meA.user?.is_admin === true, `status=${rA.status} is_admin=${meA.user?.is_admin}`);
    const mk = async (email, username, ip) => {
      const jar = makeJar(BASE, ip);
      const r = await api(jar, '/api/auth/register', { email, password: 'rahasia123', username });
      return { jar, id: r.data?.user?.id, status: r.status, data: r.data };
    };
    // /api/world di-cache 30 detik — polling sampai populasinya cocok
    // dengan DB (= respons segar), pola yang sama seperti e2e [23].
    const publicPop = () => Number(db.prepare('SELECT COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.is_banned = 0').get().n);
    const pollWorld = async (want) => {
      let w = null;
      for (let i = 0; i < 12; i++) { w = (await api(jarA, '/api/world')).data; if (w.population === want) break; await sleep(3000); }
      return w;
    };

    // (1) Blocklist domain.
    const blockCases = [
      ['block_a', 'blocka@test.com', 400, '127.0.0.210'],
      ['block_b', 'blockb@example.com', 400, '127.0.0.211'],
      ['block_c', 'blockc@example.org', 400, '127.0.0.212'],
      ['block_d', 'blockd@example.net', 400, '127.0.0.213'],
      ['block_e', 'blocke@TEST.COM', 400, '127.0.0.214'],
      ['block_ok', 'blockok@test.local', 200, '127.0.0.215'],
      ['block_evil', 'blockevil@test.com.evil.com', 200, '127.0.0.216'],
    ];
    for (const [un, em, want, ip] of blockCases) {
      const u = await mk(em, un, ip);
      check(`Blocklist: daftar ${em} → ${want}`, u.status === want, `status=${u.status} ${u.data.error || ''}`);
    }
    const bm = await mk('blockmsg@test.com', 'block_msg', '127.0.0.217');
    check('Blocklist: pesan menyebut domain tidak bisa dipakai', bm.status === 400 && String(bm.data.error || '').includes('Domain email ini tidak bisa dipakai'), `status=${bm.status} err=${bm.data.error || ''}`);

    // (2) Limit 5/IP/24 jam.
    let rlOk = 0;
    for (let i = 1; i <= 5; i++) {
      const u = await mk(`ratelimit${i}@test.local`, `ratelimit_${i}`, '127.0.0.220');
      if (u.status === 200) rlOk++;
    }
    check('Limit: 5 pendaftaran dari 127.0.0.220 lolos', rlOk === 5, `ok=${rlOk}`);
    const rc6 = await mk('ratelimit6@test.local', 'ratelimit_6', '127.0.0.220');
    check('Limit: pendaftaran ke-6 dari IP sama → 429', rc6.status === 429, `status=${rc6.status}`);
    check('Limit: pesan 429 menyebut batas pendaftaran', String(rc6.data.error || '').includes('pendaftaran'), `err=${rc6.data.error || ''}`);
    const rc7 = await mk('ratelimit7@test.local', 'ratelimit_7', '127.0.0.221');
    check('Limit: IP lain masih bisa daftar (batas per IP)', rc7.status === 200, `status=${rc7.status}`);

    // (3) Hide: akun ter-ban hilang dari tampilan publik.
    const hb = await mk('hide1@test.local', 'hide_h1', '127.0.0.222');
    check('Hide: HB mendaftar', hb.status === 200, `status=${hb.status}`);
    const hc = await mk('hide2@test.local', 'hide_h2', '127.0.0.223');
    check('Hide: kontrol mendaftar', hc.status === 200, `status=${hc.status}`);
    // Jadikan HB #1 level + #1 terkaya (DB) supaya muncul di topLevel + census.
    db.prepare('UPDATE citizens SET level = 99, gold = 999999999 WHERE user_id = ?').run(hb.id);
    const hbRegion = (await api(hb.jar, '/api/me')).data.citizen.home_region_id;
    const totalCitizens = Number(db.prepare('SELECT COUNT(*) AS n FROM citizens').get().n);
    const popBefore = publicPop();
    check('Hide: baseline populasi publik = total warga', popBefore === totalCitizens, `pop=${popBefore} total=${totalCitizens}`);
    const regionPopOf = async (regionId) => {
      const regs = (await api(jarA, '/api/regions')).data.regions || [];
      return Number((regs.find((x) => x.id === regionId) || {}).population);
    };
    const wBefore = await pollWorld(popBefore);
    check('Hide: /api/world populasi = baseline', wBefore.population === popBefore, `pop=${wBefore.population}`);
    const sBefore = (await api(hc.jar, '/api/stats')).data;
    check('Hide: /api/stats populasi = baseline', sBefore.world.population === popBefore, `pop=${sBefore.world.population}`);
    const mBefore = (await api(hc.jar, '/api/me')).data;
    check('Hide: /api/me populasi = baseline', mBefore.population === popBefore, `pop=${mBefore.population}`);
    const rBefore = await regionPopOf(hbRegion);
    check('Hide: topLevel memuat HB (level 99)', (sBefore.topLevel || []).some((x) => x.username === 'hide_h1'));
    const cenBefore = (await api(hc.jar, '/api/census')).data;
    check('Hide: census terkaya memuat HB', (cenBefore.richest || []).some((x) => x.username === 'hide_h1'));
    const ban = await api(jarA, '/api/admin/ban', { user_id: hb.id, reason: 'tes hide bot-defense-2' });
    check('Hide: admin ban HB', ban.status === 200 && ban.data.ok, `status=${ban.status} ${ban.data.error || ''}`);
    const popAfter = publicPop();
    check('Hide: populasi publik turun 1 setelah ban', popAfter === popBefore - 1, `pop=${popAfter} sebelum=${popBefore}`);
    const wAfter = await pollWorld(popAfter);
    check('Hide: /api/world populasi turun 1 setelah ban', wAfter.population === popAfter, `pop=${wAfter.population}`);
    const sAfter = (await api(hc.jar, '/api/stats')).data;
    check('Hide: /api/stats populasi turun 1 setelah ban', sAfter.world.population === popAfter, `pop=${sAfter.world.population}`);
    const mAfter = (await api(hc.jar, '/api/me')).data;
    check('Hide: /api/me populasi turun 1 setelah ban', mAfter.population === popAfter, `pop=${mAfter.population}`);
    const rAfter = await regionPopOf(hbRegion);
    check('Hide: populasi wilayah HB turun 1 setelah ban', rAfter === rBefore - 1, `pop=${rAfter} sebelum=${rBefore}`);
    check('Hide: topLevel TIDAK lagi memuat HB', !(sAfter.topLevel || []).some((x) => x.username === 'hide_h1'));
    const cenAfter = (await api(hc.jar, '/api/census')).data;
    check('Hide: census terkaya TIDAK lagi memuat HB', !(cenAfter.richest || []).some((x) => x.username === 'hide_h1'));
    const paBan = (await api(jarA, '/api/admin/players?q=hide_h1')).data;
    check('Hide: admin tetap melihat HB (total 1, ter-ban)', paBan.total === 1 && !!paBan.players[0]?.is_banned, `total=${paBan.total} banned=${paBan.players[0]?.is_banned}`);
    check('Hide: admin — HB tidak eligible selagi ter-ban', paBan.eligible === 0, `eligible=${paBan.eligible}`);
    const unban = await api(jarA, '/api/admin/unban', { user_id: hb.id });
    check('Hide: admin unban HB', unban.status === 200 && unban.data.ok, `status=${unban.status} ${unban.data.error || ''}`);
    const wBack = await pollWorld(popBefore);
    check('Hide: /api/world populasi kembali setelah unban', wBack.population === popBefore, `pop=${wBack.population}`);
    const sBack = (await api(hc.jar, '/api/stats')).data;
    check('Hide: /api/stats populasi kembali setelah unban', sBack.world.population === popBefore, `pop=${sBack.world.population}`);
    check('Hide: topLevel memuat HB lagi setelah unban', (sBack.topLevel || []).some((x) => x.username === 'hide_h1'));
    const cenBack = (await api(hc.jar, '/api/census')).data;
    check('Hide: census terkaya memuat HB lagi setelah unban', (cenBack.richest || []).some((x) => x.username === 'hide_h1'));

    // (4) UI kartu admin: baris "IP Daftar".
    const ipUser = await mk('ipuser@test.local', 'ip_user', '203.0.113.93');
    check('Kartu IP: IP-user mendaftar dari 203.0.113.93', ipUser.status === 200, `status=${ipUser.status}`);
    const paIp = (await api(jarA, '/api/admin/players?q=ip_user')).data;
    check('Kartu IP: API mengembalikan register_ip 203.0.113.93', paIp.players[0]?.register_ip === '203.0.113.93', `ip=${paIp.players[0]?.register_ip}`);
    const paHb = (await api(jarA, '/api/admin/players?q=hide_h1')).data;
    check('Kartu IP: API register_ip loopback = null (tidak direkam)', paHb.players[0]?.register_ip == null, `ip=${paHb.players[0]?.register_ip}`);
    const dom = await bootDom(BASE + '/#/admin', jarA);
    doms.push(dom);
    const doc = dom.window.document;
    const ipRowValue = (card) => {
      const rows = [...card.querySelectorAll('.kv')];
      const row = rows.find((r) => (r.querySelector('.k')?.textContent || '').trim() === 'IP Daftar');
      return row ? (row.querySelector('.v')?.textContent || '').trim() : null;
    };
    const cardIp = await waitFor(() => doc.querySelector(`[data-player="${ipUser.id}"]`));
    check('UI: kartu ip_user tampil di #/admin', !!cardIp);
    if (cardIp) check('UI: kartu ip_user menampilkan IP daftar 203.0.113.93', ipRowValue(cardIp) === '203.0.113.93', `ip=${ipRowValue(cardIp)}`);
    const cardHb = await waitFor(() => doc.querySelector(`[data-player="${hb.id}"]`));
    check('UI: kartu HB tampil di #/admin', !!cardHb);
    if (cardHb) check('UI: kartu HB (loopback) menampilkan IP Daftar —', ipRowValue(cardHb) === '—', `ip=${ipRowValue(cardHb)}`);

    // (5) Statis: .min berisi string baru + skema tetap.
    const appMin = await (await fetch(BASE + '/js/app.min.js')).text();
    check("Statis: app.min.js berisi 'IP Daftar'", appMin.includes('IP Daftar'), 'string ada di .min');
    const ver = db.prepare("SELECT value FROM db_meta WHERE key = 'schema_version'").get();
    check('Statis: skema tetap 67 (tanpa objek skema baru)', Number(ver?.value) === 67, `schema=${ver?.value}`);
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    try { db.close(); } catch {}
    stop();
  }

  console.log(`\n[bot-defense-2-dom] SELESAI: ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('[bot-defense-2-dom] ERROR:', e); process.exit(1); });
