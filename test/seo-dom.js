// Parlementer — tes DOM SEO Google (server sungguhan + HTML statis).
// Membuktikan:
//   (1) /robots.txt disajikan sebagai TEKS (bukan fallback HTML SPA) dan
//       memuat "Sitemap: https://parlementer.my.id/sitemap.xml";
//   (2) /sitemap.xml disajikan sebagai XML, memuat URL beranda, dan TIDAK
//       memuat URL hash (#/...) — hash-route SPA tidak bisa di-crawl;
//   (3) fallback SPA tetap utuh (path tak dikenal tetap menyajikan index);
//   (4) <link rel="canonical"> ada di <head>;
//   (5) <title> + meta description Bahasa Indonesia mengandung kata kunci
//       target ("game simulasi politik", "Indonesia", "gratis", "tanpa bot");
//   (6) JSON-LD VideoGame parse valid + isAccessibleForFree + offers gratis
//       (price 0 IDR) + operatingSystem "Web browser", creator tetap ada;
//   (7) seksi FAQ tampil di landing (#landing-faq, 5 Q&A) dan isinya SAMA
//       PERSIS dengan JSON-LD FAQPage;
//   (8) penjaga: AdSense, gtag AW-18546219743, meta Monetag, ads.txt, dan
//       OG/Twitter Card tidak rusak oleh perubahan ini.
// Jalankan: node test/seo-dom.js  (atau: npm run test:seo)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pkg from 'jsdom';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3509;
const DB_PATH = '/tmp/parlementer-seo-dom.db';
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '6.0.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const EXPECTED_FAQ = [
  ['Apa itu Parlementer?', 'Parlementer adalah game simulasi politik dan negara online yang dimainkan langsung di browser. Kamu hidup sebagai warga: bekerja, berdagang, mendirikan partai, ikut pemilu, memerintah negara, sampai berperang. Semua negara, harga pasar, dan undang-undang dibuat oleh pemain asli — bukan oleh komputer.'],
  ['Apakah Parlementer gratis?', 'Ya, Parlementer gratis dimainkan langsung di browser, tanpa unduhan dan tanpa instalasi. Ada fitur Premium dan pembelian emas yang sifatnya opsional, tapi semua bisa didapat dengan bermain.'],
  ['Bagaimana cara main Parlementer?', 'Daftar gratis, pilih wilayah tempat tinggalmu, lalu jadi warga: ambil shift kerja untuk mendapat upah dan bahan, jual hasilmu di pasar, gabung atau dirikan partai, dan ikuti pemilu untuk merebut kursi parlemen atau kursi presiden.'],
  ['Apakah Parlementer bisa dimainkan di HP?', 'Bisa. Parlementer berjalan di browser HP maupun komputer, tanpa perlu menginstal aplikasi. Cukup buka parlementer.my.id dan masuk dengan akunmu.'],
  ['Apa bedanya Parlementer dengan game simulasi lain?', 'Parlementer 100% online dan tanpa bot: setiap presiden, menteri, harga pasar, undang-undang, dan perang adalah hasil keputusan pemain asli. Tidak ada penguasa AI — dunia berjalan oleh para pemain.'],
];

function parseJsonLd(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return blocks.map((b) => JSON.parse(b[1]));
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  console.log('[seo-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'seo-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      try { const r = await fetch(BASE + '/'); up = r.status === 200; } catch { await sleep(250); }
    }
    check('server menyala dan halaman utama 200', up);
    if (!up) { console.log('[seo-dom] server tidak menyala'); process.exitCode = 1; return; }

    const html = await (await fetch(BASE + '/')).text();

    // --- (1) robots.txt sungguhan, bukan fallback HTML ---
    const robotsRes = await fetch(BASE + '/robots.txt');
    const robots = await robotsRes.text();
    const robotsCt = robotsRes.headers.get('content-type') || '';
    check('robots: /robots.txt 200', robotsRes.status === 200, `status=${robotsRes.status}`);
    check('robots: content-type text/plain', robotsCt.includes('text/plain'), robotsCt);
    check('robots: BUKAN HTML (bukan fallback SPA)', !robots.includes('<!DOCTYPE') && !robots.includes('<html'), robots.slice(0, 60).replace(/\n/g, ' '));
    check('robots: User-agent * + Allow /', robots.includes('User-agent: *') && robots.includes('Allow: /'));
    check('robots: memuat Sitemap https://parlementer.my.id/sitemap.xml', robots.includes('Sitemap: https://parlementer.my.id/sitemap.xml'));

    // --- (2) sitemap.xml sungguhan ---
    const smRes = await fetch(BASE + '/sitemap.xml');
    const sm = await smRes.text();
    const smCt = smRes.headers.get('content-type') || '';
    check('sitemap: /sitemap.xml 200', smRes.status === 200, `status=${smRes.status}`);
    check('sitemap: content-type XML', smCt.includes('xml'), smCt);
    check('sitemap: diawali deklarasi XML, bukan HTML', sm.trimStart().startsWith('<?xml') && !sm.includes('<!DOCTYPE'), sm.slice(0, 50).replace(/\n/g, ' '));
    check('sitemap: memuat URL beranda https://parlementer.my.id/', sm.includes('<loc>https://parlementer.my.id/</loc>'));
    check('sitemap: changefreq weekly + priority 1.0 + lastmod', sm.includes('<changefreq>weekly</changefreq>') && sm.includes('<priority>1.0</priority>') && /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(sm));
    check('sitemap: TIDAK memuat URL hash (#/...)', !sm.includes('#/') && !sm.includes('#'));

    // --- (3) fallback SPA tetap utuh ---
    const missRes = await fetch(BASE + '/halaman-yang-tidak-ada');
    const miss = await missRes.text();
    check('fallback SPA: path tak dikenal tetap menyajikan index.html', missRes.status === 200 && miss.includes('id="landing-page"'), `status=${missRes.status}`);

    // --- (4) canonical ---
    check('canonical: <link rel="canonical" href="https://parlementer.my.id/"> ada', html.includes('<link rel="canonical" href="https://parlementer.my.id/">'));

    // --- (5) title + description ---
    const dom = new JSDOM(html);
    const doc = dom.window.document;
    const title = (doc.querySelector('title')?.textContent || '');
    const desc = (doc.querySelector('meta[name="description"]')?.getAttribute('content') || '');
    check('title: mengandung "Game Simulasi Politik"', title.includes('Game Simulasi Politik'), title);
    check('title: mengandung "Indonesia" + "Gratis"', title.includes('Indonesia') && title.includes('Gratis'), title);
    check('title: Bahasa Indonesia, panjang wajar (<= 80 karakter)', title.length > 0 && title.length <= 80, `${title.length} karakter`);
    check('description: mengandung "game simulasi politik"', desc.toLowerCase().includes('game simulasi politik'), desc.slice(0, 80));
    check('description: menyebut gratis + tanpa bot + browser', desc.toLowerCase().includes('gratis') && desc.includes('tanpa bot') && desc.toLowerCase().includes('browser'));

    // --- (6) JSON-LD VideoGame ---
    let ld = [];
    try { ld = parseJsonLd(html); check('JSON-LD: semua blok parse valid', ld.length >= 2, `${ld.length} blok`); }
    catch (e) { check('JSON-LD: semua blok parse valid', false, String(e)); }
    const game = ld.find((j) => j['@type'] === 'VideoGame');
    check('JSON-LD: VideoGame ada', !!game);
    if (game) {
      check('JSON-LD VideoGame: isAccessibleForFree true', game.isAccessibleForFree === true);
      check('JSON-LD VideoGame: offers gratis (price 0, IDR)', game.offers && game.offers['@type'] === 'Offer' && String(game.offers.price) === '0' && game.offers.priceCurrency === 'IDR', JSON.stringify(game.offers));
      check('JSON-LD VideoGame: operatingSystem "Web browser"', game.operatingSystem === 'Web browser');
      check('JSON-LD VideoGame: creator tetap Khalid + Angelica', Array.isArray(game.creator) && game.creator.some((c) => c.name && c.name.includes('Khalid')) && game.creator.some((c) => c.name === 'Angelica'));
      check('JSON-LD VideoGame: TIDAK ada aggregateRating palsu', game.aggregateRating === undefined);
    }

    // --- (7) FAQ tampil + sama persis dengan JSON-LD FAQPage ---
    const faqSection = doc.querySelector('#landing-faq');
    check('FAQ: seksi #landing-faq ada di landing', !!faqSection);
    const qEls = [...doc.querySelectorAll('#landing-faq .landing-faq-q')];
    const aEls = [...doc.querySelectorAll('#landing-faq .landing-faq-a')];
    check('FAQ: 5 pertanyaan + 5 jawaban tampil', qEls.length === 5 && aEls.length === 5, `${qEls.length} Q / ${aEls.length} A`);
    let faqMatch = qEls.length === EXPECTED_FAQ.length && aEls.length === EXPECTED_FAQ.length;
    if (faqMatch) {
      for (let i = 0; i < EXPECTED_FAQ.length; i++) {
        if (qEls[i].textContent.trim() !== EXPECTED_FAQ[i][0] || aEls[i].textContent.trim() !== EXPECTED_FAQ[i][1]) { faqMatch = false; break; }
      }
    }
    check('FAQ: teks tampil sama dengan Q&A yang diharapkan', faqMatch);
    const faqLd = ld.find((j) => j['@type'] === 'FAQPage');
    check('JSON-LD: FAQPage ada', !!faqLd);
    let ldMatch = false;
    if (faqLd && Array.isArray(faqLd.mainEntity) && faqLd.mainEntity.length === EXPECTED_FAQ.length) {
      ldMatch = faqLd.mainEntity.every((q, i) =>
        q['@type'] === 'Question' && q.name === EXPECTED_FAQ[i][0] &&
        q.acceptedAnswer && q.acceptedAnswer['@type'] === 'Answer' && q.acceptedAnswer.text === EXPECTED_FAQ[i][1]);
    }
    check('JSON-LD FAQPage: 5 Q&A sama persis dengan FAQ tampil', ldMatch);

    // --- (8) penjaga: iklan + OG tidak rusak ---
    check('penjaga: script AdSense tetap ada (ca-pub-2013457230013617)', html.includes('pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2013457230013617'));
    check('penjaga: gtag AW-18546219743 tetap ada', html.includes('gtag/js?id=AW-18546219743') && html.includes("gtag('config', 'AW-18546219743')"));
    check('penjaga: meta verifikasi Monetag tetap ada', html.includes('name="monetag" content="4027f5d844656331cbbdf3017ef33322"'));
    check('penjaga: OG + Twitter Card tetap ada (og-image.jpg?v=2)', html.includes('og:image" content="https://parlementer.my.id/og-image.jpg?v=2') && html.includes('twitter:card" content="summary_large_image'));
    const adsTxtRes = await fetch(BASE + '/ads.txt');
    const adsTxt = await adsTxtRes.text();
    check('penjaga: /ads.txt tetap tersaji 200 + isi utuh', adsTxtRes.status === 200 && adsTxt.trim() === 'google.com, pub-2013457230013617, DIRECT, f08c47fec0942fa0', adsTxt.trim());

    // --- versi ---
    const world = await (await fetch(BASE + '/api/world')).json();
    check('API /api/world: versi ' + EXPECTED_VERSION, world.version === EXPECTED_VERSION, `version=${world.version}`);
  } finally {
    stop();
  }

  console.log(`[seo-dom] ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
