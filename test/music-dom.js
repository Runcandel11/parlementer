// Parlementer — tes DOM menu Musik (v6.0.12).
// Membuktikan (di jsdom + server sungguhan):
//   (1) Statis: ROUTES.music ada; NAV memuat Musik; PAGE_BG memuat music;
//       TRENDING_MUSIC punya 2 kelompok (🎧 DJ / Remix, 💔 Galau) × 7 lagu,
//       semua dengan previewUrl iTunes (bukan file penuh); batas 15 MB;
//       TIDAK ADA endpoint /api/music (lagu tidak pernah diunggah ke server);
//       IndexedDB 'parlementer_music' + fallback memori; CSS mini-player
//       + prefers-reduced-motion.
//   (2) Halaman #/music merender: panel LAGU KAMU (MP3) + LAGU TREN TIKTOK
//       (2 kelompok, 14 lagu, label "Preview 30 dtk", tautan TikTok).
//   (3) Tambah MP3 (File tiruan) → muncul di playlist; play → audio.src =
//       blob URL; pause mengubah status; next/prev pindah lagu; hapus
//       menghilangkan dari playlist; volume tersimpan di localStorage.
//   (4) File bukan-audio ditolak dengan pesan; file >15 MB ditolak dengan
//       pesan yang menyebut ukurannya.
//   (5) Lagu tren: play → audio.src = previewUrl iTunes; preview yang
//       habis (30 dtk) otomatis lanjut ke lagu berikutnya.
//   (6) Pemutar PERSISTEN: elemen Audio yang sama + mini-player tetap
//       terlihat setelah pindah route (dashboard).
//   (7) Toggle "Musik latar" di Pengaturan mematikan pemutaran.
// PENDEKATAN TES (jsdom tidak punya IndexedDB maupun decoder audio):
//   - IndexedDB tidak ada di jsdom → store otomatis memakai backend
//     memori (jalur fallback yang sama dengan browser yang memblokir
//     IndexedDB); tes membuktikan jalur itu berfungsi end-to-end.
//   - window.Audio diganti FakeAudio (di beforeParse): mensimulasikan
//     loadedmetadata/error, play/pause, durasi (180 dtk MP3 / 30 dtk
//     preview), timeupdate/ended, plus helper __tick(detik). Hasil decode
//     dikontrol flag decodeOk (false = file tidak bisa di-decode).
//   - URL.createObjectURL diganti stub (jsdom tidak menyediakan blob URL
//     yang bisa diputar); kode aplikasi tidak diubah untuk tes.
// Jalankan: scripts/test-lane.sh node test/music-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { DatabaseSync } from 'node:sqlite';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3477);
const DB_PATH = testDbPath('/tmp/parlementer-music-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;
const EXPECTED_VERSION = '7.0.80';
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
async function api(jar, path, body, method) {
  const res = await jar(path, body === undefined && !method ? undefined : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// --- FakeAudio: pengganti window.Audio di jsdom ---
let decodeOk = true;
let blobCounter = 0;
class FakeAudio {
  constructor() {
    this._listeners = {};
    this._src = '';
    this.currentTime = 0;
    this.duration = 0;
    this.volume = 1;
    this.paused = true;
    this.preload = '';
  }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this._listeners[type] = (this._listeners[type] || []).filter((f) => f !== fn); }
  _emit(type) { for (const fn of (this._listeners[type] || [])) fn.call(this); }
  set src(v) {
    this._src = String(v);
    // Preview iTunes = 30 detik; blob MP3 pemain = 180 detik.
    this.duration = this._src.includes('itunes.apple.com') ? 30 : 180;
    this.currentTime = 0;
    setTimeout(() => {
      if (this._src.startsWith('blob:') && !decodeOk) this._emit('error');
      else this._emit('loadedmetadata');
    }, 0);
  }
  get src() { return this._src; }
  play() {
    this.paused = false;
    setTimeout(() => this._emit('play'), 0);
    return Promise.resolve();
  }
  pause() { this.paused = true; setTimeout(() => this._emit('pause'), 0); }
  load() {}
  canPlayType() { return 'probably'; }
  // Helper tes: majukan waktu, picu timeupdate; bila habis → ended.
  __tick(sec) {
    this.currentTime = Math.min(this.duration, this.currentTime + sec);
    this._emit('timeupdate');
    if (this.currentTime >= this.duration) { this.paused = true; this._emit('ended'); }
  }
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
      window.Audio = FakeAudio;
      window.URL.createObjectURL = () => 'blob:music-test/' + (++blobCounter);
      window.URL.revokeObjectURL = () => {};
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

async function main() {
  // --- (1) Cek statis dari sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'public/js/i18n.js'), 'utf8');
  check('Statis: ROUTES.music ada', /ROUTES\.music\s*=/.test(appSrc));
  // v6.0.38 (i18n): label NAV kini kunci kamus ('nav.music'), diterjemahkan t() → 'Musik' (id) / 'Music' (en).
  // v7.0.1: ikon NAV kini kunci peta ICONS ('music'), bukan emoji 🎵 —
  // drawer me-render navIcon('music') sebagai SVG inline.
  check('Statis: NAV memuat Musik', appSrc.includes("['music', 'nav.music', 'music']") && i18nSrc.includes("'nav.music': 'Musik'"));
  check('Statis: PAGE_BG memuat music: night', /music:\s*'night'/.test(appSrc));
  check("Statis: batas lagu 15 MB (MUSIC_MAX_BYTES = 15 * 1024 * 1024)", appSrc.includes('const MUSIC_MAX_BYTES = 15 * 1024 * 1024'));
  check('Statis: TIDAK ADA endpoint /api/music (tanpa upload server)', !appSrc.includes('/api/music'));
  check("Statis: IndexedDB 'parlementer_music' + store 'tracks'", appSrc.includes("const MUSIC_DB = 'parlementer_music'") && appSrc.includes("const MUSIC_STORE = 'tracks'"));
  check('Statis: fallback memori bila IndexedDB tidak ada', appSrc.includes("if (!('indexedDB' in window)) return Promise.resolve(null)"));
  check('Statis: tanggal kurasi tren 28 Nov 2026', appSrc.includes("const TRENDING_CURATED = '28 Nov 2026'"));
  check('Statis: kelompok tren DJ / Remix ada', appSrc.includes("label: '🎧 DJ / Remix'"));
  check('Statis: kelompok tren Galau ada', appSrc.includes("label: '💔 Galau'"));
  const previews = [...appSrc.matchAll(/preview: '(https:\/\/[^']+)'/g)].map((m) => m[1]);
  check('Statis: 14 lagu tren dengan previewUrl iTunes', previews.length === 14 && previews.every((u) => u.startsWith('https://audio-ssl.itunes.apple.com/')), `n=${previews.length}`);
  check('Statis: index.html punya <div id="music-mini">', indexHtml.includes('id="music-mini"'));
  check('Statis: CSS .music-mini fixed', /\.music-mini\s*\{[^}]*position:\s*fixed;/.test(css));
  check('Statis: CSS hormat prefers-reduced-motion (musik)', /@media \(prefers-reduced-motion: reduce\) \{\s*\.music-playing \{ animation: none;/.test(css));
  check('Statis: Pengaturan punya toggle Musik Latar', appSrc.includes('id="btn-music-toggle"'));

  // --- Server + DOM ---
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }
  console.log('[music-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'music-dom-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);
    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domMusic@test.local', password: 'rahasia123', username: 'warga_music' });
    check('Daftar pemain (API)', r.status === 200 && r.data.ok, `status=${r.status}`);
    r = await api(jarA, '/api/world');
    check('API /api/world: versi 7.0.80', r.data.version === EXPECTED_VERSION, `version=${r.data.version}`);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const ev = (expr) => window.eval(expr);
    const go = async (hash) => { window.location.hash = hash; await sleep(1600); };

    // --- (2) Halaman Musik merender ---
    await go('#/music');
    check('Musik: judul h2 MUSIK', !!document.querySelector('.page-hero h2') && document.querySelector('.page-hero h2').textContent.includes('MUSIK'));
    const pageText = () => document.querySelector('#page').textContent;
    check('Musik: panel LAGU KAMU (MP3) ada', pageText().includes('LAGU KAMU (MP3)'));
    check('Musik: penjelasan import MP3 sendiri jelas', pageText().includes('Import lagu sendiri dari perangkatmu'));
    check('Musik: panel LAGU TREN TIKTOK ada', pageText().includes('LAGU TREN TIKTOK'));
    check('Musik: kelompok DJ / Remix tampil', pageText().includes('DJ / Remix'));
    check('Musik: kelompok Galau tampil', pageText().includes('Galau'));
    const trendBadges = [...document.querySelectorAll('#page .music-badge')].filter((b) => b.textContent.includes('Preview 30 dtk'));
    check('Musik: 14 lagu tren berlabel "Preview 30 dtk"', trendBadges.length === 14, `n=${trendBadges.length}`);
    const tiktokLinks = [...document.querySelectorAll('#page a[href*="tiktok.com/search"]')];
    check('Musik: tiap lagu tren punya tautan TikTok', tiktokLinks.length === 14, `n=${tiktokLinks.length}`);
    const fileInput = document.querySelector('#music-file');
    check('Musik: input file terima audio + multi', !!fileInput && fileInput.accept.includes('audio/') && fileInput.multiple);

    // --- (3) Tambah MP3 → play/pause/next/prev/hapus/volume ---
    const mp3 = new window.File([new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00])], 'lagu-test.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(fileInput, 'files', { value: [mp3], configurable: true });
    fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
    await sleep(400);
    check('MP3: lagu muncul di playlist', pageText().includes('lagu-test') && pageText().includes('MP3 kamu'));
    check('MP3: store berisi 1 lagu', ev('musicTracks.size') === 1, `n=${ev('musicTracks.size')}`);
    const playBtn = document.querySelector('#music-user-list [data-music-kind="user"]');
    playBtn.click();
    await sleep(300);
    check('MP3: play → audio.src = blob URL', ev('MUSIC.audio.src').startsWith('blob:'), ev('MUSIC.audio.src'));
    check('MP3: status playing = true', ev('MUSIC.playing') === true);
    check('MP3: mini-player terlihat saat memutar', !document.querySelector('#music-mini').hidden && document.querySelector('#music-mini').textContent.includes('lagu-test'));
    ev('MUSIC.audio.__tick(10)');
    await sleep(150);
    check('MP3: progress/waktu jalan (0:10)', (document.querySelector('#music-time-cur')?.textContent || '') === '0:10', document.querySelector('#music-time-cur')?.textContent);
    document.querySelector('#music-mini-toggle').click();
    await sleep(200);
    check('MP3: pause via mini-player → playing = false', ev('MUSIC.playing') === false);
    document.querySelector('#music-toggle').click();
    await sleep(200);
    check('MP3: play lagi via halaman → playing = true', ev('MUSIC.playing') === true);
    document.querySelector('#music-next').click();
    await sleep(300);
    check('MP3: next → lagu tren pertama (Boom Clap)', ev('musicCurrent().title') === 'Boom Clap', ev('musicCurrent() && musicCurrent().title'));
    check('Tren: audio.src = previewUrl iTunes', ev('MUSIC.audio.src').includes('itunes.apple.com'), ev('MUSIC.audio.src').slice(0, 60));
    document.querySelector('#music-prev').click();
    await sleep(300);
    check('MP3: prev → kembali ke lagu MP3', ev('musicCurrent().kind') === 'user' && ev('musicCurrent().title') === 'lagu-test');
    const slider = document.querySelector('#music-volume');
    slider.value = '0.3';
    slider.dispatchEvent(new window.Event('input', { bubbles: true }));
    await sleep(150);
    check('MP3: volume tersimpan di localStorage', window.localStorage.getItem('parlementer_music_volume') === '0.3', window.localStorage.getItem('parlementer_music_volume'));
    check('MP3: volume diterapkan ke audio', ev('MUSIC.audio.volume') === 0.3, String(ev('MUSIC.audio.volume')));
    const delBtn = document.querySelector('#music-user-list [data-music-del]');
    delBtn.click();
    await sleep(300);
    check('MP3: hapus → hilang dari playlist', !pageText().includes('lagu-test') && ev('musicTracks.size') === 0);

    // --- (4) File bukan-audio + file >15 MB ditolak dengan pesan ---
    decodeOk = false;
    const bad = new window.File([new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f])], 'bukan-audio.txt', { type: 'text/plain' });
    Object.defineProperty(fileInput, 'files', { value: [bad], configurable: true });
    fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
    await sleep(400);
    check('Tolak: file bukan-audio → pesan jelas', (document.querySelector('#toast')?.textContent || '').includes('bukan audio yang bisa diputar'), document.querySelector('#toast')?.textContent);
    check('Tolak: file bukan-audio tidak masuk playlist', ev('musicTracks.size') === 0);
    decodeOk = true;
    const big = new window.File([new Uint8Array(16 * 1024 * 1024)], 'lagu-besar.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(fileInput, 'files', { value: [big], configurable: true });
    fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
    await sleep(400);
    check('Tolak: file >15 MB → pesan menyebut ukuran + batas', (document.querySelector('#toast')?.textContent || '').includes('terlalu besar') && (document.querySelector('#toast')?.textContent || '').includes('15 MB'), document.querySelector('#toast')?.textContent);
    check('Tolak: file >15 MB tidak masuk playlist', ev('musicTracks.size') === 0);

    // --- (5) Preview habis → lanjut otomatis ke lagu tren berikutnya ---
    const trendBtn = document.querySelector('#page [data-music-kind="trend"]');
    trendBtn.click();
    await sleep(300);
    check('Tren: play lagu tren pertama → Boom Clap', ev('musicCurrent().title') === 'Boom Clap');
    ev('MUSIC.audio.__tick(30)');
    await sleep(300);
    check('Tren: preview habis (30 dtk) → lanjut ke Stereo Love', ev('musicCurrent().title') === 'Stereo Love', ev('musicCurrent() && musicCurrent().title'));

    // --- (6) Pemutar PERSISTEN saat pindah route ---
    const audioBefore = ev('MUSIC.audio');
    check('Persisten: sedang memutar sebelum pindah', ev('MUSIC.playing') === true);
    await go('#/dashboard');
    check('Persisten: elemen Audio yang SAMA setelah pindah halaman', ev('MUSIC.audio') === audioBefore);
    check('Persisten: masih memutar setelah pindah halaman', ev('MUSIC.playing') === true);
    check('Persisten: mini-player tetap terlihat di dashboard', !document.querySelector('#music-mini').hidden);
    document.querySelector('#music-mini-close').click();
    await sleep(200);
    check('Persisten: tombol ✕ mini-player menghentikan + menyembunyikan', ev('MUSIC.playing') === false && document.querySelector('#music-mini').hidden);

    // --- (7) Toggle Musik Latar di Pengaturan ---
    await go('#/settings');
    const toggle = document.querySelector('#btn-music-toggle');
    check('Pengaturan: tombol toggle Musik Latar ada', !!toggle);
    toggle.click();
    await sleep(200);
    check('Pengaturan: toggle OFF → localStorage off', window.localStorage.getItem('parlementer_music') === 'off');
    toggle.click();
    await sleep(200);
    check('Pengaturan: toggle ON lagi → localStorage on', window.localStorage.getItem('parlementer_music') === 'on');
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[music-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
