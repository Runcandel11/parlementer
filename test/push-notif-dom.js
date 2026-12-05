// Parlementer — tes DOM notifikasi push (v5.7.19).
// Membuktikan (di jsdom + server sungguhan + server penangkap push lokal):
//   (1) Statis: public/sw.js ada, menangani push + notificationclick,
//       TANPA fetch handler / caching (game SPA — sw yang men-cache bisa
//       merusak load).
//   (2) Endpoint: GET /api/push/status (401 tanpa login; configured:true +
//       subscribed:false setelah login; vapidPublicKey dikirim); POST
//       /api/push/subscribe menyimpan langganan (400 bila data tidak valid;
//       401 tanpa login); POST /api/push/unsubscribe menghapus.
//   (3) Kartu izin (aturan tampil, perintah pemilik 28 Nov 2026 21:16 WIB):
//       tampil otomatis di dashboard untuk pemain LAMA yang belum
//       memutuskan (tanpa langganan, izin default, tanpa snooze); TIDAK
//       tampil bila sudah langganan; TIDAK tampil bila izin browser denied;
//       tombol NANTI menutup kartu + mencatat snooze (tidak tampil lagi di
//       hari yang sama; tampil lagi setelah 1 hari; berhenti total setelah
//       3× NANTI); tombol AKTIFKAN memanggil requestPermission (mock)
//       lalu subscribe (mock PushManager) — prompt asli HANYA dari gestur.
//   (4) Toggle Pengaturan: menampilkan status + mengubah langganan;
//       bila denied, menampilkan cara mengaktifkan manual.
//   (5) Pengirim offline: maybeSendOfflineReminders hanya mengirim ke
//       pemain offline >= 3 jam yang punya langganan (push tertangkap
//       server lokal), tidak ke yang online / yang belum pernah terlihat /
//       yang terakhir aktif > 7 hari lalu; cooldown 1/hari (panggilan ke-2
//       tidak mengirim lagi); langganan kedaluwarsa (410) dihapus dari DB.
// Jalankan: node test/push-notif-dom.js
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { generateVAPIDKeys } from 'web-push';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

// web-push v4 HANYA memakai node:https (tidak ada jalur http sama sekali),
// jadi server penangkap push lokal HARUS https — dengan sertifikat
// self-signed + NODE_TLS_REJECT_UNAUTHORIZED=0 (HANYA di proses tes ini).
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-push-notif-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '8.0.58';
const HOUR = 60 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const vapid = generateVAPIDKeys();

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
  const m = method || (body === undefined ? 'GET' : 'POST');
  const opts = (m === 'GET' || m === 'HEAD') ? undefined : { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  const res = await jar(path, opts);
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// Kunci push ASLI (ECDH P-256 + auth) — dibutuhkan supaya web-push bisa
// mengenkripsi sungguhan ke server penangkap. Kunci palsu (format saja)
// cukup untuk alur subscribe client, tapi pengirim akan gagal enkripsi.
function realPushKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
}
function fakePushKeys() {
  return { p256dh: crypto.randomBytes(65).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
}

// Mock Notification + PushManager + serviceWorker untuk jsdom (jsdom tidak
// punya ketiganya). Permission + panggilan dikendalikan lewat window.__pushMock.
function installPushMocks(window, captureEndpoint) {
  window.__pushMock = {
    permission: 'default',
    nextPermission: 'granted',
    requestPermissionCalls: 0,
    subscribeCalls: 0,
    registerCalls: 0,
    existingSub: null,
    keys: fakePushKeys(),
  };
  window.Notification = {
    get permission() { return window.__pushMock.permission; },
    requestPermission: async () => {
      window.__pushMock.requestPermissionCalls++;
      window.__pushMock.permission = window.__pushMock.nextPermission;
      return window.__pushMock.permission;
    },
  };
  const sub = {
    endpoint: captureEndpoint,
    keys: window.__pushMock.keys,
    toJSON() { return { endpoint: this.endpoint, keys: this.keys }; },
    unsubscribe: async () => true,
  };
  window.__pushMock.mockSub = sub;
  const reg = {
    pushManager: {
      subscribe: async () => { window.__pushMock.subscribeCalls++; return sub; },
      getSubscription: async () => window.__pushMock.existingSub,
    },
  };
  Object.defineProperty(window.navigator, 'serviceWorker', {
    value: {
      register: async () => { window.__pushMock.registerCalls++; return reg; },
      getRegistration: async () => reg,
    },
    configurable: true,
  });
  window.PushManager = class PushManager {};
}

async function bootDom(url, jarFetchFn, mockOpts = {}) {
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
      if (mockOpts.push !== false) installPushMocks(window, mockOpts.captureEndpoint || 'https://127.0.0.1:1/push/x');
      if (mockOpts.permission && window.__pushMock) window.__pushMock.permission = mockOpts.permission;
    },
  });
  const { window } = dom;
  await new Promise((resolve) => {
    if (window.document.readyState === 'complete') resolve();
    else window.addEventListener('load', resolve);
    setTimeout(resolve, 5000);
  });
  await sleep(2000);
  return dom;
}

async function main() {
  // --- (1) Cek statis ---
  const swSrc = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  check('Statis: sw.js menangani push', /addEventListener\('push'/.test(swSrc));
  check('Statis: sw.js menangani notificationclick', /addEventListener\('notificationclick'/.test(swSrc));
  check('Statis: sw.js menampilkan notifikasi', /showNotification/.test(swSrc));
  check('Statis: sw.js TANPA fetch handler (tanpa caching)', !/addEventListener\('fetch'/.test(swSrc));
  check('Statis: sw.js TANPA caches API', !/caches\.open|caches\.match/.test(swSrc));
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/api-push.js'), 'utf8');
  check('Statis: threshold offline = 3 jam', /OFFLINE_THRESHOLD_MS = 3 \* 60 \* 60 \* 1000/.test(apiSrc));
  check('Statis: cooldown offline = 1 hari', /OFFLINE_COOLDOWN_MS = 24 \* 60 \* 60 \* 1000/.test(apiSrc));
  check('Statis: kunci privat TIDAK di-hardcode di api-push.js', !/VAPID_PRIVATE_KEY = '[^']/.test(apiSrc) && apiSrc.includes('process.env.VAPID_PRIVATE_KEY'));
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  check('Statis: requestPermission hanya dari handler tombol', (appSrc.match(/requestPermission\(\)/g) || []).length === 1 && /btn-push-enable/.test(appSrc));
  check('Statis: kartu memakai aturan NANTI 3x + 1 hari', appSrc.includes('PUSH_SNOOZE_MAX = 3') && appSrc.includes('PUSH_SNOOZE_MS = 24 * 60 * 60 * 1000'));

  // --- Server penangkap push lokal (HTTPS self-signed — web-push v4
  // hanya berbicara TLS, lihat catatan di atas file) ---
  const captures = [];
  let captureStatus = 201;
  const certDir = testDbPath('/tmp/parlementer-push-notif-dom-certs');
  fs.mkdirSync(certDir, { recursive: true });
  execSync(`openssl req -x509 -newkey rsa:2048 -keyout ${certDir}/key.pem -out ${certDir}/cert.pem -days 1 -nodes -subj /CN=127.0.0.1`, { stdio: 'ignore' });
  const captureServer = https.createServer(
    { key: fs.readFileSync(`${certDir}/key.pem`), cert: fs.readFileSync(`${certDir}/cert.pem`) },
    (req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        captures.push({ url: req.url, encoding: req.headers['content-encoding'], body });
        res.writeHead(captureStatus);
        res.end();
      });
    },
  );
  await new Promise((r) => captureServer.listen(0, '127.0.0.1', r));
  const capturePort = captureServer.address().port;
  // Satu endpoint = satu baris langganan (UNIQUE + upsert): bila dua akun
  // memakai endpoint yang sama, langganan PINDAH ke akun terakhir. Karena
  // itu tiap pemain di tes ini memakai endpoint BERBEDA — mock jsdom
  // memakai /push/ui-<huruf>, langganan API memakai /push/<huruf>.
  const ep = (s) => `https://127.0.0.1:${capturePort}/push/${s}`;
  const captureEndpoint = ep('test');

  // --- Server game ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[push-notif-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'push-notif-dom-test-secret', VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  const doms = [];
  const trackDom = (d) => { doms.push(d); return d; };
  try {
    await sleep(1200);
    const anon = makeJar();
    let r = await api(anon, '/api/world');
    check('API /api/world: versi 8.0.58', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    // --- (2) Endpoint tanpa login + validasi ---
    r = await api(anon, '/api/push/status', undefined, 'GET');
    check('Status tanpa login 401', r.status === 401, `status=${r.status}`);
    r = await api(anon, '/api/push/subscribe', { endpoint: captureEndpoint, keys: realPushKeys() });
    check('Subscribe tanpa login 401', r.status === 401, `status=${r.status}`);

    const jarA = makeJar();
    r = await api(jarA, '/api/auth/register', { email: 'pushA@test.local', password: 'rahasia123', username: 'push_a' });
    check('Daftar pemain A (lama, tanpa langganan)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const idA = (await api(jarA, '/api/me')).data.citizen.id;
    r = await api(jarA, '/api/push/status', undefined, 'GET');
    check('Status A: configured + belum langganan + kunci publik dikirim', r.status === 200 && r.data.configured === true && r.data.subscribed === false && r.data.vapidPublicKey === vapid.publicKey, JSON.stringify(r.data));
    r = await api(jarA, '/api/push/subscribe', { endpoint: 'bukan-url', keys: realPushKeys() });
    check('Subscribe endpoint tidak valid 400', r.status === 400, `status=${r.status}`);
    r = await api(jarA, '/api/push/subscribe', { endpoint: captureEndpoint, keys: { p256dh: 'xx', auth: 'yy' } });
    check('Subscribe kunci tidak valid 400', r.status === 400, `status=${r.status}`);
    const keysA = realPushKeys();
    r = await api(jarA, '/api/push/subscribe', { endpoint: captureEndpoint, keys: keysA });
    check('Subscribe A (kunci asli) 200', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/push/status', undefined, 'GET');
    check('Status A: sudah langganan', r.data.subscribed === true, JSON.stringify(r.data));
    r = await api(jarA, '/api/push/subscribe', { endpoint: captureEndpoint, keys: keysA });
    check('Subscribe ulang endpoint sama tetap 200 (upsert)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/push/unsubscribe', {});
    check('Unsubscribe A 200', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/push/status', undefined, 'GET');
    check('Status A: tidak langganan lagi', r.data.subscribed === false, JSON.stringify(r.data));
    // A langganan lagi (untuk tes pengirim offline nanti).
    r = await api(jarA, '/api/push/subscribe', { endpoint: captureEndpoint, keys: keysA });
    check('Subscribe A lagi (persiapan tes offline) 200', r.status === 200, `status=${r.status}`);

    // --- (3) Kartu izin: pemain LAMA tanpa langganan ---
    const jarB = makeJar();
    r = await api(jarB, '/api/auth/register', { email: 'pushB@test.local', password: 'rahasia123', username: 'push_b' });
    check('Daftar pemain B (lama, tanpa langganan)', r.status === 200 && r.data.ok, `status=${r.status}`);
    dom = trackDom(await bootDom(BASE + '/#/dashboard', jarB, { captureEndpoint: ep('ui-b') }));
    let doc = dom.window.document;
    check('Kartu: tampil otomatis untuk pemain lama yang belum memutuskan', !!doc.querySelector('#btn-push-enable') && !!doc.querySelector('#btn-push-later'), doc.querySelector('#push-card')?.innerHTML.slice(0, 80) || 'kosong');
    check('Kartu: prompt browser BELUM dipanggil saat load', dom.window.__pushMock.requestPermissionCalls === 0, `calls=${dom.window.__pushMock.requestPermissionCalls}`);

    // NANTI: tutup kartu + snooze; tidak tampil lagi di hari yang sama.
    doc.querySelector('#btn-push-later').click();
    await sleep(300);
    check('NANTI: kartu tertutup', !doc.querySelector('#btn-push-enable'));
    const snooze1 = JSON.parse(dom.window.localStorage.getItem('parlementer_push_snooze') || '{}');
    check('NANTI: snooze tercatat (count=1)', snooze1.count === 1 && snooze1.lastAt > 0, JSON.stringify(snooze1));
    const go = async (hash) => { dom.window.location.hash = hash; await sleep(1600); };
    await go('#/settings');
    await go('#/dashboard');
    await sleep(800);
    check('NANTI: kartu TIDAK tampil lagi di hari yang sama', !doc.querySelector('#btn-push-enable'));
    // Lompat 25 jam: kartu tampil lagi.
    dom.window.localStorage.setItem('parlementer_push_snooze', JSON.stringify({ count: 1, lastAt: Date.now() - 25 * HOUR }));
    await go('#/settings');
    await go('#/dashboard');
    await sleep(800);
    check('NANTI: kartu tampil lagi setelah 1 hari', !!doc.querySelector('#btn-push-enable'));
    // NANTI ke-2 lalu ke-3 → berhenti total walau sudah 1 hari.
    doc.querySelector('#btn-push-later').click();
    await sleep(300);
    dom.window.localStorage.setItem('parlementer_push_snooze', JSON.stringify({ count: 2, lastAt: Date.now() - 25 * HOUR }));
    await go('#/settings');
    await go('#/dashboard');
    await sleep(800);
    check('NANTI ke-2: kartu tampil lagi setelah 1 hari', !!doc.querySelector('#btn-push-enable'));
    doc.querySelector('#btn-push-later').click();
    await sleep(300);
    const snooze3 = JSON.parse(dom.window.localStorage.getItem('parlementer_push_snooze') || '{}');
    check('NANTI ke-3: snooze count=3', snooze3.count === 3, JSON.stringify(snooze3));
    dom.window.localStorage.setItem('parlementer_push_snooze', JSON.stringify({ count: 3, lastAt: Date.now() - 25 * HOUR }));
    await go('#/settings');
    await go('#/dashboard');
    await sleep(800);
    check('NANTI ke-3: kartu BERHENTI tampil otomatis walau sudah 1 hari', !doc.querySelector('#btn-push-enable'));

    // AKTIFKAN: prompt hanya dari ketukan; subscribe mock; kartu hilang.
    const jarC = makeJar();
    r = await api(jarC, '/api/auth/register', { email: 'pushC@test.local', password: 'rahasia123', username: 'push_c' });
    check('Daftar pemain C', r.status === 200 && r.data.ok, `status=${r.status}`);
    const domC = trackDom(await bootDom(BASE + '/#/dashboard', jarC, { captureEndpoint: ep('ui-c') }));
    const docC = domC.window.document;
    check('Kartu C tampil', !!docC.querySelector('#btn-push-enable'));
    docC.querySelector('#btn-push-enable').click();
    await sleep(1200);
    check('AKTIFKAN: requestPermission dipanggil tepat 1× (dari gestur)', domC.window.__pushMock.requestPermissionCalls === 1, `calls=${domC.window.__pushMock.requestPermissionCalls}`);
    check('AKTIFKAN: PushManager.subscribe dipanggil', domC.window.__pushMock.subscribeCalls === 1, `calls=${domC.window.__pushMock.subscribeCalls}`);
    r = await api(jarC, '/api/push/status', undefined, 'GET');
    check('AKTIFKAN: status jadi langganan', r.data.subscribed === true, JSON.stringify(r.data));
    r = await api(jarA, '/api/push/status', undefined, 'GET');
    check('AKTIFKAN C: langganan A TIDAK tercuri (endpoint berbeda)', r.data.subscribed === true, JSON.stringify(r.data));
    check('AKTIFKAN: kartu hilang setelah berhasil', !docC.querySelector('#btn-push-enable'));
    // Dashboard ulang: kartu TIDAK tampil bila sudah langganan.
    domC.window.location.hash = '#/settings';
    await sleep(1600);
    domC.window.location.hash = '#/dashboard';
    await sleep(2000);
    check('Kartu: TIDAK tampil bila sudah langganan', !docC.querySelector('#btn-push-enable'));

    // --- (4) Toggle Pengaturan + denied ---
    // C sudah langganan → Pengaturan menampilkan MATIKAN.
    domC.window.location.hash = '#/settings';
    await sleep(1600);
    check('Pengaturan C: tombol MATIKAN tampil (sudah langganan)', !!domC.window.document.querySelector('#btn-push-toggle') && domC.window.document.querySelector('#btn-push-toggle').textContent.includes('MATIKAN'));
    domC.window.document.querySelector('#btn-push-toggle').click();
    await sleep(1200);
    r = await api(jarC, '/api/push/status', undefined, 'GET');
    check('MATIKAN: status jadi tidak langganan', r.data.subscribed === false, JSON.stringify(r.data));
    // Denied: kartu tidak tampil; Pengaturan menampilkan cara manual.
    const jarD = makeJar();
    r = await api(jarD, '/api/auth/register', { email: 'pushD@test.local', password: 'rahasia123', username: 'push_d' });
    check('Daftar pemain D', r.status === 200 && r.data.ok, `status=${r.status}`);
    const domD = trackDom(await bootDom(BASE + '/#/dashboard', jarD, { captureEndpoint: ep('ui-d'), permission: 'denied' }));
    await sleep(500);
    check('Kartu: TIDAK tampil bila izin browser denied', !domD.window.document.querySelector('#btn-push-enable'));
    domD.window.location.hash = '#/settings';
    await sleep(1600);
    const setHtml = domD.window.document.querySelector('#page')?.textContent || '';
    check('Pengaturan denied: menampilkan cara mengaktifkan manual (gembok)', setHtml.includes('gembok'), setHtml.slice(0, 200));
    // Browser tanpa dukungan push: kartu tidak tampil; Pengaturan menjelaskan.
    const domE = trackDom(await bootDom(BASE + '/#/dashboard', jarD, { push: false }));
    await sleep(500);
    check('Kartu: TIDAK tampil bila browser tidak mendukung push', !domE.window.document.querySelector('#btn-push-enable'));
    domE.window.location.hash = '#/settings';
    await sleep(1600);
    const setHtmlE = domE.window.document.querySelector('#page')?.textContent || '';
    check('Pengaturan unsupported: menjelaskan browser tidak mendukung', setHtmlE.includes('tidak mendukung notifikasi push'), setHtmlE.slice(0, 200));

    // --- (5) Pengirim offline ---
    // A: langganan asli + offline 4 jam. B: langganan asli + online (5 mnt).
    // C: tanpa langganan + offline 4 jam. D: langganan asli + offline 10 hari.
    const jarE = makeJar();
    r = await api(jarE, '/api/auth/register', { email: 'pushE@test.local', password: 'rahasia123', username: 'push_e' });
    check('Daftar pemain E (online)', r.status === 200 && r.data.ok, `status=${r.status}`);
    const idE = (await api(jarE, '/api/me')).data.citizen.id;
    const keysE = realPushKeys();
    const endpointE = ep('e');
    r = await api(jarE, '/api/push/subscribe', { endpoint: endpointE, keys: keysE });
    check('Subscribe E 200', r.status === 200, `status=${r.status}`);
    const idC = (await api(jarC, '/api/me')).data.citizen.id;
    const idD = (await api(jarD, '/api/me')).data.citizen.id;
    const keysD = realPushKeys();
    const endpointD = ep('d');
    r = await api(jarD, '/api/push/subscribe', { endpoint: endpointD, keys: keysD });
    check('Subscribe D 200', r.status === 200, `status=${r.status}`);
    const now = Date.now();
    {
      const dbL = new DatabaseSync(DB_PATH);
      dbL.prepare('UPDATE citizens SET last_seen_at = ?, last_offline_notif_at = 0 WHERE id = ?').run(now - 4 * HOUR, idA);
      dbL.prepare('UPDATE citizens SET last_seen_at = ?, last_offline_notif_at = 0 WHERE id = ?').run(now - 5 * 60 * 1000, idE);
      dbL.prepare('UPDATE citizens SET last_seen_at = ?, last_offline_notif_at = 0 WHERE id = ?').run(now - 4 * HOUR, idC);
      dbL.prepare('UPDATE citizens SET last_seen_at = ?, last_offline_notif_at = 0 WHERE id = ?').run(now - 10 * 24 * HOUR, idD);
      dbL.close();
    }
    // Impor modul pengirim di proses tes (DATABASE_PATH + VAPID disetel dulu —
    // kunci VAPID tes ini HANYA hidup di proses tes, tidak pernah di-commit).
    process.env.DATABASE_PATH = DB_PATH;
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    const pushMod = await import('../src/api-push.js');
    captures.length = 0;
    captureStatus = 201;
    let res = await pushMod.maybeSendOfflineReminders(now);
    check('Pengirim: hanya 1 push terkirim (hanya A)', res.sent === 1 && captures.length === 1, `sent=${res.sent} captures=${captures.length}`);
    check('Pengirim: push ke endpoint A (bukan E/C/D)', captures[0]?.url === '/push/test', `url=${captures[0]?.url}`);
    check('Pengirim: enkripsi Web Push (aes128gcm)', captures[0]?.encoding === 'aes128gcm', `encoding=${captures[0]?.encoding}`);
    {
      const dbL = new DatabaseSync(DB_PATH);
      const rowA = dbL.prepare('SELECT last_offline_notif_at FROM citizens WHERE id = ?').get(idA);
      const rowE = dbL.prepare('SELECT last_offline_notif_at FROM citizens WHERE id = ?').get(idE);
      dbL.close();
      check('Pengirim: cooldown A tercatat', (rowA?.last_offline_notif_at || 0) > 0, `last=${rowA?.last_offline_notif_at}`);
      check('Pengirim: cooldown E TIDAK tercatat (online)', (rowE?.last_offline_notif_at || 0) === 0, `last=${rowE?.last_offline_notif_at}`);
    }
    res = await pushMod.maybeSendOfflineReminders(now + 60 * 1000);
    check('Pengirim: panggilan ke-2 tidak mengirim lagi (cooldown 1/hari)', res.sent === 0 && captures.length === 1, `sent=${res.sent} captures=${captures.length}`);
    // Langganan kedaluwarsa (410) dihapus dari DB.
    {
      const dbL = new DatabaseSync(DB_PATH);
      dbL.prepare('UPDATE citizens SET last_offline_notif_at = 0 WHERE id = ?').run(idA);
      dbL.close();
    }
    captureStatus = 410;
    res = await pushMod.maybeSendOfflineReminders(now + 2 * 60 * 1000);
    check('Pengirim: 410 tidak dihitung terkirim', res.sent === 0, `sent=${res.sent}`);
    {
      const dbL = new DatabaseSync(DB_PATH);
      const n = dbL.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE citizen_id = ?').get(idA);
      dbL.close();
      check('Pengirim: langganan 410 dihapus dari DB', Number(n?.n || 0) === 0, `n=${n?.n}`);
    }
    // Tanpa VAPID → no-op.
    const savedPub = process.env.VAPID_PUBLIC_KEY;
    const savedPriv = process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const pushMod2 = await import('../src/api-push.js?novapid=1');
    const res2 = await pushMod2.maybeSendOfflineReminders(now);
    check('Pengirim: tanpa VAPID → no-op (skipped)', res2.skipped === true, JSON.stringify(res2));
    process.env.VAPID_PUBLIC_KEY = savedPub;
    process.env.VAPID_PRIVATE_KEY = savedPriv;
  } finally {
    for (const d of doms) { try { d.window.close(); } catch {} }
    stop();
    captureServer.close();
  }

  console.log(`\n[push-notif-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
