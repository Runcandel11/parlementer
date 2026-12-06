// Parlementer — tes DOM pecah app.js modul 1: image-tools.js.
// Membuktikan (di jsdom + server sungguhan):
//   (1) Modul gambar pindah dari app.js ke public/js/image-tools.js —
//       app.js BERKURANG (10.433 -> ~10.021 baris), fungsi-fungsi gambar
//       TIDAK lagi didefinisikan di app.js, tapi tetap global dan berperilaku
//       identik (isHeicFile, imageErrorMessage, processAvatarFile).
//   (2) index.html memuat /js/image-tools.min.js (defer) SEBELUM
//       /js/app.min.js; i18n.min.js tetap sebelum app.min.js.
//   (3) toast() TETAP di app.js (dipakai 400+ tempat; modul ini tidak
//       memanggilnya) — pemisah yang salah di sini akan merusak seluruh game.
//   (4) Perilaku: HEIC dikenali dari MIME/ekstensi/magic bytes, JPEG biasa
//       tidak ditandai HEIC, processAvatarFile menolak HEIC dengan 'heic'.
// Jalankan: node test/image-tools-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3553);
const DB_PATH = testDbPath('/tmp/parlementer-image-tools-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function bootDom(url) {
  const html = await (await fetch(BASE + '/')).text();
  const htmlNoFonts = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '');
  const dom = new JSDOM(htmlNoFonts, {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      // jsdom: URL.createObjectURL tidak ada (dipakai processAvatarFile) +
      // Image tidak bisa decode blob — stub keduanya supaya rantai decode
      // jatuh ke deteksi HEIC (pola sama seperti photo-upload-dom/share-dom).
      window.URL.createObjectURL = () => 'blob:stub';
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 0; this.height = 0; this._src = ''; }
        set src(v) { this._src = v; setTimeout(() => { if (typeof this.onerror === 'function') this.onerror(new Error('stub gagal baca')); }, 0); }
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

async function main() {
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + suffix); } catch {} }

  // --- (0) Statis: berkas + sumber ---
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  // Modul boleh hilang (kontrol negatif: revert ekstraksi) — jangan crash,
  // biarkan cek-cek di bawah yang gagal satu per satu.
  let modSrc = '';
  try { modSrc = fs.readFileSync(path.join(ROOT, 'public/js/image-tools.js'), 'utf8'); } catch { modSrc = ''; }
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const appLines = appSrc.split('\n').length;
  const modLines = modSrc ? modSrc.split('\n').length : 0;
  check('image-tools.js ada + > 400 baris', fs.existsSync(path.join(ROOT, 'public/js/image-tools.js')) && modLines > 400, `${modLines} baris`);
  // Ambang 10.375 (naik dari 10.350): fix drawer #95 (PR #5) menambah
  // ~17 baris net di app.js (toggleDrawer + simpan state collapse +
  // pulihkan di showApp) — penambahan fitur bugfix yang sah, bukan
  // kembalinya fungsi yang sudah dipecah (cek-cek di bawah yang menjaga
  // pemecahan itu). Bila app.js tumbuh lagi tanpa alasan, turunkan ambang
  // ini hanya setelah memindahkan kode baru ke modul.
  // Ambang 10.395 (naik dari 10.375): fix #97 (PR #8) menambah +20 baris
  // net di app.js — UI penunjukan kursi parlemen di partyDetail (ringkasan
  // kursi per negara + dropdown negara + tombol Duduki/Copot kursi +
  // handler assign/remove). Penambahan fitur bugfix yang sah, sama seperti
  // PR #5; fungsi gambar tetap dipecah (cek-cek di bawah).
  // Ambang 10.445 (naik dari 10.395): fix bug #104 (PR #40) menambah +46
  // baris net di app.js — kunci menu chat-gate di route() (redirect paksa
  // ke #/chat) + buildNav() (item terkunci) + refreshMe() (buka kunci
  // sesudah aktivasi) + helper chatGateLocked(). Penambahan fitur bugfix
  // yang sah di inti routing/nav (tidak bisa pindah ke modul tanpa
  // memecah route/buildNav), sama seperti PR #5/#8; fungsi gambar tetap
  // dipecah (cek-cek di bawah).
  // Ambang 10.479 (naik dari 10.445): pembatas tanggal chat/DM (PR #96)
  // menambah +34 baris net di app.js — helper chatDayKey/chatDayLabel/
  // chatDateDividerHtml (bergantung pada toDate/fmtDate/esc di app.js) +
  // sisipan di loop renderChatRoom dan ROUTES.messages. Tidak bisa pindah
  // ke modul tanpa menduplikasi helper inti atau memecah loop render,
  // sama seperti PR #5/#8/#40; fungsi gambar tetap dipecah (cek di bawah).
  // Ambang 10.596 (naik dari 10.479): DM diperbarui otomatis (v8.0.76,
  // Lane 10) menambah +116 baris net di app.js — state dmTimer/dmSince/
  // dmNewCount/dmLoading + dmNearBottom/hideDmNewPill/showDmNewPill/
  // dmMessageHtml/renderDmMessages + refactor ROUTES.messages (polling 5
  // detik ?since= + tombol "pesan baru"; muat awal tetap inline karena
  // race double-route v5.7.28). Tidak bisa pindah ke modul tanpa
  // menduplikasi helper inti (esc/highlightMentions/avatarHtml/chatDayKey/
  // CHAT_GROUP_WINDOW_MS/api) atau memecah ROUTES.messages, sama seperti
  // PR #5/#8/#40/#96; fungsi gambar tetap dipecah (cek di bawah).
  check('app.js BERKURANG setelah pecah (< 10.596 baris, dulu 10.443)', appLines < 10596, `${appLines} baris`);
  const movedFns = ['profilePhotoHtml', 'imageErrorMessage', 'isHeicFile', 'loadScriptOnce', 'isJpegFile', 'diagnoseJpegFile', 'loadJpegDecoder', 'decodeJpegPureJs', 'loadLibHeif', 'decodeHeicFile', 'pixelsToCanvas', 'decodeImageSource', 'processAvatarFile', 'processCoverFile', 'processInlineImageFile'];
  const stillInApp = movedFns.filter((f) => new RegExp(`function ${f}\\(`).test(appSrc));
  check('app.js TIDAK lagi mendefinisikan fungsi gambar', stillInApp.length === 0, stillInApp.join(','));
  const missingInMod = movedFns.filter((f) => !new RegExp(`function ${f}\\(`).test(modSrc));
  check('image-tools.js mendefinisikan semua fungsi gambar', missingInMod.length === 0, missingInMod.join(','));
  const modNoComments = modSrc.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  check('image-tools.js TIDAK memanggil toast() (toast tetap di app.js)', !/\btoast\s*\(/.test(modNoComments));
  check('app.js tetap mendefinisikan toast()', /function toast\(msg\)/.test(appSrc));
  // Bug #100: tag script kini ber-?v=VERSION (cache-busting) — cocokkan
  // awalan saja, bukan tag persis.
  check('index.html memuat image-tools.min.js (defer) SEBELUM app.min.js',
    indexHtml.includes('<script src="/js/image-tools.min.js')
    && indexHtml.indexOf('/js/image-tools.min.js') < indexHtml.indexOf('/js/app.min.js'));
  check('index.html tetap memuat i18n.min.js SEBELUM app.min.js',
    indexHtml.includes('<script src="/js/i18n.min.js')
    && indexHtml.indexOf('/js/i18n.min.js') < indexHtml.indexOf('/js/app.min.js'));

  console.log('[image-tools-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'image-tools-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const minRes = await fetch(BASE + '/js/image-tools.min.js');
    const minText = await minRes.text();
    check('image-tools.min.js disajikan (200)', minRes.status === 200, `status=${minRes.status}`);
    check('image-tools.min.js berisi processAvatarFile + isHeicFile (minify)', minText.includes('processAvatarFile') && minText.includes('isHeicFile'));

    dom = await bootDom(BASE + '/');
    const win = dom.window;
    for (const f of movedFns) check(`window.${f} tersedia (global)`, typeof win[f] === 'function');
    check('window.toast tersedia (tetap di app.js)', typeof win.toast === 'function');

    // --- Perilaku identik pasca-pindah (subset share-dom/photo-upload) ---
    const heicByType = new win.File(['x'], 'foto', { type: 'image/heic' });
    check('HEIC: MIME image/heic dikenali', (await win.isHeicFile(heicByType)) === true);
    const heicByName = new win.File(['x'], 'FOTO.HEIC', { type: '' });
    check('HEIC: ekstensi .heic dikenali', (await win.isHeicFile(heicByName)) === true);
    const heicBytes = new win.File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99])], 'foto', { type: '' });
    check('HEIC: magic bytes ftyp+heic dikenali', (await win.isHeicFile(heicBytes)) === true);
    const jpegFile = new win.File(['x'], 'foto.jpg', { type: 'image/jpeg' });
    check('HEIC: JPEG biasa TIDAK ditandai HEIC', (await win.isHeicFile(jpegFile)) === false);
    check('HEIC: pesan error memberi jalan keluar (ubah ke JPG)',
      (win.imageErrorMessage('heic') || '').includes('HEIC') && (win.imageErrorMessage('heic') || '').includes('JPG'));
    check('Pesan ukuran menyebut ukuran file (KB)',
      (win.imageErrorMessage('size', 2344) || '').includes('2.344 KB') && (win.imageErrorMessage('size', 2344) || '').includes('500 KB'));
    check('Foto profil: HTML memakai .profile-photo',
      (win.profilePhotoHtml('data:image/jpeg;base64,xxx', 'warga_tes') || '').includes('profile-photo'));
    check('Foto profil tanpa foto: inisial avatar',
      (win.profilePhotoHtml(null, 'warga_tes') || '').includes('avatar-initial'));
    const heicResult = await win.processAvatarFile(heicByType);
    check('HEIC: processAvatarFile menolak HEIC dengan error heic',
      heicResult?.error === 'heic', JSON.stringify(heicResult));
  } finally {
    if (dom) dom.window.close();
    stop();
  }
  console.log(`\n[image-tools-dom] ${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
