// Parlementer — tes SEO/logo (fix logo Google, v7.0.52+).
// Membuktikan (server sungguhan, tanpa login):
//   (1) /api/world melaporkan versi live (sanity);
//   (2) /robots.txt → 200 text/plain, berisi User-agent + Sitemap;
//   (3) /sitemap.xml → 200 XML, berisi urlset + homepage;
//   (4) /favicon.png → 200 image/png, dimensi 96×96 (kelipatan 48,
//       pedoman Google — sebelumnya 64×64, bukan kelipatan 48);
//   (5) /favicon-48.png → 200 image/png, dimensi 48×48;
//   (6) /logo.svg → 200 image/svg+xml (favicon utama, tetap link pertama);
//   (7) /og-image.jpg → 200 image/jpeg;
//   (8) index.html: link icon SVG + PNG 96 + PNG 48 + apple-touch 192,
//       tanpa lagi sizes="64x64";
//   (9) index.html: og:image + JSON-LD VideoGame tetap ada;
//   (10) index.html TIDAK mengandung "5.6.0" (snippet basi Google berasal
//       dari cache lama, bukan dari teks terlihat — footer memakai VERSION
//       dinamis dari /api/me, jadi ikut update sendiri setelah re-crawl);
//   (11) SPA fallback tetap jalan: path tak dikenal → 200 text/html.
// Jalankan: node test/seo-dom.js
import { spawn } from 'node:child_process';
import { testPort, testDbPath } from './test-env.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3543);
const DB_PATH = testDbPath('/tmp/parlementer-seo-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.93';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Dimensi PNG dari header IHDR (lebar di byte 16–19, tinggi 20–23, big-endian).
function pngSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

async function main() {
  const { default: fs } = await import('node:fs');
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[seo-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'seo-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    await sleep(1200);

    // (1) Sanity versi.
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi live', world.version === EXPECTED_VERSION, `version=${world.version}`);

    // (2) robots.txt — harus text/plain, BUKAN HTML fallback.
    const robots = await fetch(BASE + '/robots.txt');
    const robotsText = await robots.text();
    check('GET /robots.txt: 200 text/plain', robots.status === 200 && (robots.headers.get('content-type') || '').includes('text/plain'), `status=${robots.status} ct=${robots.headers.get('content-type')}`);
    check('robots.txt: User-agent * + Sitemap', robotsText.includes('User-agent: *') && robotsText.includes('Sitemap: https://parlementer.my.id/sitemap.xml'), robotsText.trim().split('\n').join(' | '));

    // (3) sitemap.xml — harus XML, BUKAN HTML fallback.
    const sitemap = await fetch(BASE + '/sitemap.xml');
    const sitemapText = await sitemap.text();
    check('GET /sitemap.xml: 200 XML', sitemap.status === 200 && (sitemap.headers.get('content-type') || '').includes('xml'), `status=${sitemap.status} ct=${sitemap.headers.get('content-type')}`);
    check('sitemap.xml: urlset + homepage', sitemapText.includes('<urlset') && sitemapText.includes('<loc>https://parlementer.my.id/</loc>'), 'homepage terdaftar');

    // (4) favicon 96×96 — kelipatan 48.
    const fav96 = await fetch(BASE + '/favicon.png');
    const fav96Buf = Buffer.from(await fav96.arrayBuffer());
    const fav96Size = pngSize(fav96Buf);
    check('GET /favicon.png: 200 image/png 96×96', fav96.status === 200 && (fav96.headers.get('content-type') || '').includes('image/png') && fav96Size?.w === 96 && fav96Size?.h === 96, `status=${fav96.status} ${fav96Size?.w}×${fav96Size?.h}`);

    // (5) favicon 48×48.
    const fav48 = await fetch(BASE + '/favicon-48.png');
    const fav48Buf = Buffer.from(await fav48.arrayBuffer());
    const fav48Size = pngSize(fav48Buf);
    check('GET /favicon-48.png: 200 image/png 48×48', fav48.status === 200 && (fav48.headers.get('content-type') || '').includes('image/png') && fav48Size?.w === 48 && fav48Size?.h === 48, `status=${fav48.status} ${fav48Size?.w}×${fav48Size?.h}`);

    // (6) logo SVG.
    const svg = await fetch(BASE + '/logo.svg');
    const svgText = await svg.text();
    check('GET /logo.svg: 200 image/svg+xml', svg.status === 200 && (svg.headers.get('content-type') || '').includes('image/svg+xml') && svgText.includes('<svg') && svgText.includes('viewBox="0 0 512 512"'), `status=${svg.status}`);

    // (7) og-image.
    const og = await fetch(BASE + '/og-image.jpg');
    check('GET /og-image.jpg: 200 image/jpeg', og.status === 200 && (og.headers.get('content-type') || '').includes('image/jpeg'), `status=${og.status}`);

    // (8–10) index.html.
    const indexHtml = await (await fetch(BASE + '/')).text();
    check('index.html: link icon SVG pertama + PNG 96 + PNG 48 + apple-touch 192',
      indexHtml.includes('<link rel="icon" type="image/svg+xml" href="/logo.svg">')
      && indexHtml.includes('sizes="96x96" href="/favicon.png"')
      && indexHtml.includes('sizes="48x48" href="/favicon-48.png"')
      && indexHtml.includes('<link rel="apple-touch-icon" href="/logo-192.png">'));
    check('index.html: tidak ada lagi sizes="64x64"', !indexHtml.includes('sizes="64x64"'));
    check('index.html: og:image + JSON-LD VideoGame',
      indexHtml.includes('og:image" content="https://parlementer.my.id/og-image.jpg')
      && indexHtml.includes('"@type": "VideoGame"'));
    check('index.html: tidak mengandung "5.6.0" (versi basi hanya di komentar kode)', !indexHtml.includes('5.6.0'));

    // (11) SPA fallback tetap jalan.
    const fallback = await fetch(BASE + '/rute-yang-tidak-ada');
    const fallbackText = await fallback.text();
    check('SPA fallback: path tak dikenal → 200 text/html', fallback.status === 200 && (fallback.headers.get('content-type') || '').includes('text/html') && fallbackText.toLowerCase().includes('<!doctype html>'), `status=${fallback.status}`);

    console.log(`\n[seo-dom] ${passed} lolos, ${failed} gagal`);
    stop();
    process.exit(failed ? 1 : 0);
  } catch (e) {
    stop();
    throw e;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
