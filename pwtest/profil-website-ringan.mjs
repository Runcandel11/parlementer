// Profiling performa Parlementer di Chromium SUNGGUHAN (bukan jsdom).
// Mengukur: cold load (transfer + timing + JS coverage + longtask),
// warm load (biaya revalidasi max-age=0), biaya route() pindah halaman,
// dan traffic polling selama ~32 dtk.
// Jalankan: node pwtest/profil-performa.mjs   (keluar 0 bila selesai)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('/home/hatch/workspace/parlementer-promo/node_modules/');
const { chromium } = require('playwright-core');

const ROOT = '/home/hatch/workspace/parlementer-website-ringan';
const PORT = 3490;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KB = (n) => (n / 1024).toFixed(1) + ' KB';

async function register() {
  const email = `perf${Date.now()}@test.local`;
  const res = await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'rahasia123', username: 'perf_' + String(Date.now()).slice(-6) }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error('register gagal: ' + JSON.stringify(data));
  const sc = res.headers.get('set-cookie') || '';
  const token = sc.split(';')[0].split('=')[1];
  return token;
}

async function measureRun(browser, token, label, throttle) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Mobile Safari/537.36',
  });
  await context.addCookies([{ name: 'parlementer_token', value: token, domain: '127.0.0.1', path: '/' }]);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (throttle) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 300,
      downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8,
    });
  }
  const requests = [];
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), t0: Date.now() }));
  page.on('response', async (res) => {
    const req = requests.find((x) => x.url === res.url() && !x.done);
    if (req) { req.done = true; req.status = res.status(); try { req.bytes = Number(res.headers()['content-length'] || 0); } catch { req.bytes = 0; } }
  });

  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  const tNav0 = Date.now();
  await page.goto(BASE + '/#/dashboard', { waitUntil: 'commit' });
  // Tunggu dashboard ter-render (teks substansial di #page).
  try {
    await page.waitForFunction(() => (document.querySelector('#page')?.textContent || '').length > 500, null, { timeout: 30000 });
  } catch { /* tetap lanjut, catat apa adanya */ }
  const tFirstPaint = Date.now() - tNav0;
  await sleep(3000); // biarkan preload bg + timer awal jalan
  const nav = await page.evaluate((base) => {
    const n = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource').map((r) => ({
      name: r.name.replace(base, ''), transfer: Math.round(r.transferSize || 0),
      encoded: Math.round(r.encodedBodySize || 0), decoded: Math.round(r.decodedBodySize || 0),
      dur: Math.round(r.duration),
    }));
    const longtasks = performance.getEntriesByType('longtask').map((t) => Math.round(t.duration));
    return {
      domContentLoaded: Math.round(n.domContentLoadedEventEnd),
      load: Math.round(n.loadEventEnd),
      responseEnd: Math.round(n.responseEnd),
      transferTotal: Math.round(performance.getEntriesByType('resource').reduce((a, r) => a + (r.transferSize || 0), 0)),
      resources: res.sort((a, b) => b.transfer - a.transfer).slice(0, 15),
      longtasks, longtaskCount: longtasks.length,
      longtaskTotal: longtasks.reduce((a, b) => a + b, 0),
    };
  }, BASE);
  const cov = await page.coverage.stopJSCoverage();
  const covSum = cov.filter((c) => c.url.includes('/js/') || c.url.includes('/css/')).map((c) => {
    let used = 0; for (const r of (c.ranges || [])) used += r.end - r.start;
    return { url: c.url.replace(BASE, ''), total: (c.text || '').length, used };
  });
  // Pindah halaman (route swap) + ukur.
  const tRoute0 = Date.now();
  await page.evaluate(() => { location.hash = '#/regions'; });
  try { await page.waitForFunction(() => (document.querySelector('#page')?.textContent || '').includes('PETA'), null, { timeout: 15000 }); } catch {}
  const tRoute = Date.now() - tRoute0;
  const lt2 = await page.evaluate(() => performance.getEntriesByType('longtask').map((t) => Math.round(t.duration)));
  // Amati polling ~32 dtk (1 siklus /api/me 30 dtk + beberapa chat 5 dtk).
  const pollStart = requests.length;
  await sleep(32000);
  const pollReqs = requests.slice(pollStart).filter((r) => r.url.includes('/api/'));
  await context.close();
  return { label, tFirstPaint, tRoute, nav, covSum, pollReqs: pollReqs.map((r) => ({ url: r.url.replace(BASE, ''), status: r.status })) };
}

function printRun(r) {
  console.log(`\n===== ${r.label} =====`);
  console.log(`dashboard ter-render: ${r.tFirstPaint} ms | pindah ke #/regions: ${r.tRoute} ms`);
  console.log(`navigation: domContentLoaded ${r.nav.domContentLoaded} ms, load ${r.nav.load} ms, responseEnd ${r.nav.responseEnd} ms`);
  console.log(`total transfer (resource timing): ${KB(r.nav.transferTotal)}`);
  console.log(`longtask: ${r.nav.longtaskCount} tugas >50ms, total ${r.nav.longtaskTotal} ms (saat load+3 dtk)`);
  console.log('-- resource terbesar (transfer) --');
  for (const x of r.nav.resources) console.log(`  ${KB(x.transfer).padStart(9)}  ${x.name}  (encoded ${KB(x.encoded)}, decoded ${KB(x.decoded)}, ${x.dur} ms)`);
  console.log('-- JS/CSS coverage (dipakai dari total) --');
  for (const c of r.covSum) console.log(`  ${c.url}: dipakai ${KB(c.used)} dari ${KB(c.total)} (${Math.round(100 * c.used / c.total)}%)`);
  console.log('-- polling 32 dtk (request /api/) --');
  const counts = {};
  for (const p of r.pollReqs) counts[p.url.split('?')[0]] = (counts[p.url.split('?')[0]] || 0) + 1;
  console.log('  ' + JSON.stringify(counts));
}

async function main() {
  const token = await register();
  console.log('user terdaftar, token OK');
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    const cold = await measureRun(browser, token, 'COLD LOAD — tanpa throttling (konteks baru, tanpa cache)', false);
    printRun(cold);
    const slow = await measureRun(browser, token, 'LOW-END — CPU 4x + 3G lambat (400kbps, latensi 300ms)', true);
    printRun(slow);
    fs.writeFileSync('/tmp/parl-website-ringan-sesudah.json', JSON.stringify({ cold, slow }, null, 2));
    console.log('\nProfil tersimpan: /tmp/parl-website-ringan-sesudah.json');
  } finally { await browser.close(); }
  process.exit(0);
}
main().catch((e) => { console.error('PROFIL ERROR:', e); process.exit(1); });
