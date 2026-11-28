// Parlementer — tes DOM upload foto (avatar + sampul artikel + inline).
// Membuktikan (di jsdom + server sungguhan):
//   (1) RONDE 2 (28 Nov 2026): gerbang tipe/ekstensi DIHAPUS — decode lewat
//       <img> jadi satu-satunya penjaga format. JPEG valid dengan file.type
//       KOSONG dan nama TANPA ekstensi (atau .gif/.jfif) HARUS diterima;
//       file yang benar-benar bukan gambar HARUS tetap gagal 'format'.
//   (2) REGRESI RONDE 1: foto JPEG 120 KB dengan file.type KOSONG tetap
//       diterima (kasus logo Khalid); file .png tipe octet-stream diterima.
//   (3) PESAN ERROR JUJUR: file bukan gambar / tidak bisa di-decode → pesan
//       format ("Format foto tidak didukung atau file rusak..."), BUKAN
//       tuduhan ukuran; hasil resize tetap > 500 KB → pesan ukuran
//       ("Foto terlalu besar (maks 500 KB setelah diperkecil).");
//   (4) UJI TINGKAT UI: di halaman profil sendiri, memilih file .txt
//       menampilkan toast pesan format; memilih .jpg tanpa tipe MIME
//       menampilkan pratinjau foto.
// Stub: jsdom tidak bisa decode gambar sungguhan, jadi window.Image +
// canvas di-stub di beforeParse (onload palsu 800×600; toDataURL palsu
// pendek, atau raksasa bila window.__stubDataUrlBig). Karena stub tidak
// memeriksa isi byte, "gagal decode" disimulasikan lewat
// window.__decodeFail (nama file yang pura-pura gagal di-decode) —
// pengganti decoder browser sungguhan.
//   (5) v5.7.5 RANTAI DECODE: <img> gagal bukan akhir — createImageBitmap,
//       lalu decoder JPEG murni-JS (jpeg-js, lazy) untuk CMYK, lalu
//       libheif-js (WASM, lazy) untuk HEIC. Fixture ASLI di test/fixtures/:
//       CMYK asli lolos, arithmetic asli -> error 'arithmetic', HEIC asli
//       -> error 'heic' tanpa libheif / lolos dengan stub pabrik.
//       Pesan format generik kini menyebut jalan keluar screenshot;
//       pesan ukuran menyebut ukuran file (KB).
// Jalankan: node test/photo-upload-dom.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pkg from 'jsdom';
import { testPort, testDbPath } from './test-env.js';
const { JSDOM } = pkg;

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = testPort(3464);
const DB_PATH = testDbPath('/tmp/parlementer-photo-upload-dom.db');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Cookie jar per pemain (node fetch tidak menyimpan cookie sendiri).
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
async function api(jar, path, body) {
  const res = await jar(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
      // --- Stub Image + canvas (jsdom tidak decode gambar) ---
      window.__stubImageFail = false;
      window.__stubDataUrlBig = false;
      window.__lastObjectURLFile = null;
      window.__decodeFail = new Set();
      window.createImageBitmap = undefined; // paksa jalur fallback (jsdom tak punya decoder ini)
      window.URL.createObjectURL = (file) => { window.__lastObjectURLFile = file; return 'blob:stub'; };
      window.URL.revokeObjectURL = () => {};
      window.Image = class {
        constructor() { this.width = 800; this.height = 600; this._src = ''; }
        set src(v) {
          this._src = v;
          setTimeout(() => {
            const f = window.__lastObjectURLFile;
            if (window.__stubImageFail || (f && window.__decodeFail.has(f.name))) { if (typeof this.onerror === 'function') this.onerror(new Error('stub gagal baca')); }
            else if (typeof this.onload === 'function') this.onload();
          }, 0);
        }
        get src() { return this._src; }
      };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return {
          drawImage() {},
          createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; },
          putImageData() {},
        };
      };
      window.HTMLCanvasElement.prototype.toDataURL = function () {
        if (window.__stubDataUrlBig) return 'data:image/jpeg;base64,' + 'x'.repeat(700000);
        return 'data:image/jpeg;base64,' + 'x'.repeat(100);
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

  console.log('[photo-upload-dom] Menyalakan server di port ' + PORT + ' ...');
  const server = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: DB_PATH, JWT_SECRET: 'photo-upload-test-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => { try { server.kill('SIGTERM'); } catch {} };
  let dom = null;
  try {
    await sleep(1200);

    const jarA = makeJar();
    let r = await api(jarA, '/api/auth/register', { email: 'domFoto@test.local', password: 'rahasia123', username: 'warga_foto' });
    check('Daftar warga_foto (API)', r.status === 200 && r.data.ok);

    dom = await bootDom(BASE + '/#/dashboard', jarA);
    const { window } = dom;
    const { document } = window;
    const mkFile = (name, type) => new window.File(['isi-palsu'], name, { type });
    const hasResult = (res, key) => res && typeof res[key] === 'string' && res[key].startsWith('data:image/jpeg;base64,');

    // --- (1) Ronde 2: gerbang tipe/ekstensi dihapus — decode yang bicara ---
    check('looksLikeImageFile sudah dihapus (tidak ada kode mati)', typeof window.looksLikeImageFile === 'undefined');
    const failDecode = (name) => window.__decodeFail.add(name);
    let res = await window.processAvatarFile(mkFile('foto', ''));
    check('Avatar (ronde 2): JPEG tanpa tipe MIME DAN tanpa ekstensi DITERIMA', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'), JSON.stringify(res)?.slice(0, 60));
    res = await window.processAvatarFile(mkFile('foto.gif', ''));
    check('Avatar (ronde 2): JPEG bernama .gif tanpa tipe MIME DITERIMA', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'));
    res = await window.processAvatarFile(mkFile('foto.jfif', ''));
    check('Avatar (ronde 2): JPEG bernama .jfif tanpa tipe MIME DITERIMA', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'));
    res = await window.processAvatarFile(mkFile('FOTO.JPEG', ''));
    check('Avatar (ronde 2): JPEG .JPEG kapital tanpa tipe MIME DITERIMA', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'));
    failDecode('catatan.txt');
    res = await window.processAvatarFile(mkFile('catatan.txt', ''));
    check('Avatar (ronde 2): blob teks (bukan gambar) → error format', res && res.error === 'format', JSON.stringify(res));
    res = await window.processAvatarFile(null);
    check('Avatar: file null → error format', res && res.error === 'format', JSON.stringify(res));

    // --- (1) Avatar: kasus Khalid — JPEG tanpa tipe MIME diterima ---
    res = await window.processAvatarFile(mkFile('logo.jpg', ''));
    check('Avatar: file .jpg tanpa tipe MIME DITERIMA (kasus 120 KB)', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'), JSON.stringify(res)?.slice(0, 60));
    res = await window.processAvatarFile(mkFile('foto.png', 'application/octet-stream'));
    check('Avatar: file .png tipe octet-stream DITERIMA', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'));
    res = await window.processAvatarFile(mkFile('foto.jpg', 'image/jpeg'));
    check('Avatar: file image/jpeg normal tetap DITERIMA', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'));

    // --- (2) Avatar: penyebab gagal dibedakan ---
    res = await window.processAvatarFile(mkFile('catatan.txt', ''));
    check('Avatar: file .txt tanpa tipe → error format (bukan size)', res && res.error === 'format', JSON.stringify(res));
    failDecode('dokumen.pdf');
    res = await window.processAvatarFile(mkFile('dokumen.pdf', 'application/pdf'));
    check('Avatar: file .pdf → error format', res && res.error === 'format');
    window.__stubImageFail = true;
    res = await window.processAvatarFile(mkFile('rusak.jpg', 'image/jpeg'));
    check('Avatar: gambar gagal di-decode → error format (bukan size)', res && res.error === 'format', JSON.stringify(res));
    window.__stubImageFail = false;
    window.__stubDataUrlBig = true;
    res = await window.processAvatarFile(mkFile('besar.jpg', 'image/jpeg'));
    check('Avatar: hasil resize tetap > 500 KB → error size', res && res.error === 'size', JSON.stringify(res));
    window.__stubDataUrlBig = false;
    // --- (2b) Pesan ukuran menyebut ukuran file (v5.7.5) ---
    const bigFile = new window.File(['x'.repeat(2400000)], 'besar2.jpg', { type: 'image/jpeg' });
    window.__stubDataUrlBig = true;
    res = await window.processAvatarFile(bigFile);
    check('Avatar: file > 500 KB → error size + sizeKb terisi', res && res.error === 'size' && typeof res.sizeKb === 'number', JSON.stringify(res));
    check('Pesan size ber-KB: menyebut ukuran file + batas 500 KB',
      window.imageErrorMessage('size', res && res.sizeKb).includes('2.344 KB') && window.imageErrorMessage('size', res && res.sizeKb).includes('500 KB'),
      window.imageErrorMessage('size', res && res.sizeKb));
    window.__stubDataUrlBig = false;

    // --- (2c) Diagnosis header JPEG langsung (v5.7.5) ---
    const jpegHeader = (sofMarker, components) => {
      const len = 8 + 3 * components;
      const specs = [];
      for (let i = 1; i <= components; i++) specs.push(i, 0x11, 0x00);
      return new Uint8Array([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
        0xff, sofMarker, (len >> 8) & 0xff, len & 0xff, 0x08, 0x00, 0x64, 0x00, 0x64, components,
        ...specs,
      ]);
    };
    const diagFile = (bytes, name) => new window.File([bytes], name, { type: 'image/jpeg' });
    check('Diagnosis: header JPEG 4-komponen (SOF0) → cmyk',
      (await window.diagnoseJpegFile(diagFile(jpegHeader(0xc0, 4), 'cmyk.jpg'))) === 'cmyk');
    check('Diagnosis: header JPEG SOF9 (3-komponen) → arithmetic',
      (await window.diagnoseJpegFile(diagFile(jpegHeader(0xc9, 3), 'arit.jpg'))) === 'arithmetic');
    check('Diagnosis: header JPEG 3-komponen normal (SOF0) → format (bukan cmyk/arithmetic)',
      (await window.diagnoseJpegFile(diagFile(jpegHeader(0xc0, 3), 'normal.jpg'))) === 'format');
    check('Diagnosis: bukan JPEG (teks) → format',
      (await window.diagnoseJpegFile(mkFile('bukan.jpg', 'image/jpeg'))) === 'format');

    // --- (2d) Rantai decode dengan fixture ASLI (v5.7.5) ---
    // <img> stub dibuat gagal untuk semua fixture ini (failDecode) +
    // createImageBitmap dimatikan (undefined) -> jalur fallback yang bicara.
    const readFixture = (name) => fs.readFileSync(path.join(ROOT, 'test/fixtures', name));
    const fixtureFile = (name, type) => new window.File([new Uint8Array(readFixture(name))], name, { type });
    failDecode('cmyk.jpg'); failDecode('arithmetic.jpg'); failDecode('baseline.jpg'); failDecode('foto.heic');
    res = await window.processAvatarFile(fixtureFile('cmyk.jpg', 'image/jpeg'));
    check('Avatar: JPEG CMYK asli LOLOS lewat decoder murni-JS (jpeg-js)', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'), JSON.stringify(res)?.slice(0, 80));
    res = await window.processAvatarFile(fixtureFile('arithmetic.jpg', 'image/jpeg'));
    check('Avatar: JPEG arithmetic asli → error arithmetic (bukan format generik)', res && res.error === 'arithmetic', JSON.stringify(res));
    res = await window.processAvatarFile(fixtureFile('baseline.jpg', 'image/jpeg'));
    check('Avatar: JPEG baseline asli LOLOS lewat fallback (jalur cepat dimatikan)', hasResult(res, 'avatar'), JSON.stringify(res)?.slice(0, 80));
    // HEIC asli: tanpa libheif -> pesan HEIC spesifik; dengan stub pabrik -> lolos.
    const heicFile = fixtureFile('foto.heic', 'image/heic');
    res = await window.processAvatarFile(heicFile);
    check('Avatar: HEIC asli tanpa libheif → error heic (bukan format generik)', res && res.error === 'heic', JSON.stringify(res));
    window.__libheifFactory = async () => ({
      HeifDecoder: class {
        decode() {
          return [{ get_width: () => 64, get_height: () => 48,
            display: (imageData, cb) => { imageData.data.fill(200); cb(imageData); } }];
        }
      },
    });
    res = await window.processAvatarFile(heicFile);
    check('Avatar: HEIC asli LOLOS dengan libheif (stub pabrik WASM)', hasResult(res, 'avatar') && hasResult(res, 'avatarSm'), JSON.stringify(res)?.slice(0, 80));
    delete window.__libheifFactory;


    // --- (1)+(2) Sampul: pola sama seperti avatar ---
    res = await window.processCoverFile(mkFile('sampul.jpeg', ''));
    check('Sampul: file .jpeg tanpa tipe MIME DITERIMA', hasResult(res, 'cover') && hasResult(res, 'coverSm'), JSON.stringify(res)?.slice(0, 60));
    res = await window.processCoverFile(mkFile('sampul', ''));
    check('Sampul (ronde 2): JPEG tanpa tipe MIME DAN tanpa ekstensi DITERIMA', hasResult(res, 'cover') && hasResult(res, 'coverSm'));
    res = await window.processCoverFile(mkFile('sampul.jfif', ''));
    check('Sampul (ronde 2): JPEG bernama .jfif tanpa tipe MIME DITERIMA', hasResult(res, 'cover') && hasResult(res, 'coverSm'));
    res = await window.processCoverFile(mkFile('dokumen.pdf', ''));
    check('Sampul: file .pdf tanpa tipe → error format', res && res.error === 'format');
    res = await window.processCoverFile(null);
    check('Sampul: file null → error format', res && res.error === 'format');
    window.__stubDataUrlBig = true;
    res = await window.processCoverFile(mkFile('besar.jpg', 'image/jpeg'));
    check('Sampul: hasil resize tetap > 500 KB → error size', res && res.error === 'size', JSON.stringify(res));
    window.__stubDataUrlBig = false;

    // --- (1) Gambar inline artikel: gerbang ketat lama juga dihapus ---
    res = await window.processInlineImageFile(mkFile('foto', ''));
    check('Inline (ronde 2): JPEG tanpa tipe MIME DAN tanpa ekstensi DITERIMA', typeof res === 'string' && res.startsWith('data:image/jpeg;base64,'), String(res)?.slice(0, 60));
    res = await window.processInlineImageFile(mkFile('foto.jfif', ''));
    check('Inline (ronde 2): JPEG bernama .jfif tanpa tipe MIME DITERIMA', typeof res === 'string' && res.startsWith('data:image/jpeg;base64,'));
    res = await window.processInlineImageFile(mkFile('foto.jpg', 'image/jpeg'));
    check('Inline: file image/jpeg normal tetap DITERIMA', typeof res === 'string' && res.startsWith('data:image/jpeg;base64,'));
    res = await window.processInlineImageFile(mkFile('catatan.txt', ''));
    check('Inline (ronde 2): blob teks → null (bukan data URL)', res === null, String(res)?.slice(0, 60));
    res = await window.processInlineImageFile(null);
    check('Inline: file null → null', res === null);

    // --- (2) Pesan error: jujur + berbeda per penyebab ---
    check('Pesan format: sebut JPG/PNG/WebP + jalan keluar screenshot',
      window.imageErrorMessage('format') === 'Format foto tidak didukung atau file rusak. Coba simpan ulang sebagai JPG, PNG, atau WebP biasa — atau screenshot fotonya lalu upload hasil screenshot.',
      window.imageErrorMessage('format'));
    check('Pesan size: sebut batas 500 KB setelah diperkecil',
      window.imageErrorMessage('size') === 'Foto terlalu besar (maks 500 KB setelah diperkecil).',
      window.imageErrorMessage('size'));
    check('Pesan size ≠ pesan format', window.imageErrorMessage('size') !== window.imageErrorMessage('format'));
    check('Pesan format: menyebut jalan keluar screenshot',
      window.imageErrorMessage('format').includes('screenshot'));
    check('Pesan CMYK: sebut CMYK + jalan keluar screenshot',
      window.imageErrorMessage('cmyk').includes('CMYK') && window.imageErrorMessage('cmyk').includes('screenshot'),
      window.imageErrorMessage('cmyk'));
    check('Pesan arithmetic: sebut arithmetic + jalan keluar screenshot',
      window.imageErrorMessage('arithmetic').includes('arithmetic') && window.imageErrorMessage('arithmetic').includes('screenshot'),
      window.imageErrorMessage('arithmetic'));
    check('Pesan HEIC: sebut HEIC (bukan pesan generik)',
      window.imageErrorMessage('heic').includes('HEIC'), window.imageErrorMessage('heic').slice(0, 40));

    // --- (3) Uji tingkat UI: halaman profil sendiri ---
    dom = await bootDom(BASE + '/#/profile/warga_foto', jarA);
    const doc2 = dom.window.document;
    // Tunggu input avatar muncul (profil sendiri).
    let input = null;
    for (let i = 0; i < 20 && !input; i++) { input = doc2.querySelector('#avatar-file'); if (!input) await sleep(300); }
    check('Profil sendiri: input #avatar-file ada', !!input);
    if (input) {
      const setFiles = (file) => {
        // jsdom tidak punya DataTransfer — timpa properti files langsung.
        Object.defineProperty(input, 'files', { value: [file], configurable: true });
        input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      };
      // File buruk → toast pesan format.
      dom.window.__decodeFail.add('catatan.txt');
      setFiles(new dom.window.File(['x'], 'catatan.txt', { type: '' }));
      await sleep(700);
      const toastTxt = doc2.querySelector('#toast')?.textContent || '';
      check('UI: file .txt → toast pesan FORMAT (bukan tuduh ukuran)',
        toastTxt === 'Format foto tidak didukung atau file rusak. Coba simpan ulang sebagai JPG, PNG, atau WebP biasa — atau screenshot fotonya lalu upload hasil screenshot.', toastTxt);
      // File bagus tanpa tipe MIME → pratinjau muncul.
      setFiles(new dom.window.File(['x'], 'logo.jpg', { type: '' }));
      await sleep(700);
      check('UI: file .jpg tanpa tipe MIME → pratinjau foto muncul',
        !!doc2.querySelector('#avatar-preview img'), doc2.querySelector('#avatar-preview')?.innerHTML?.slice(0, 80) || '(kosong)');
    }
  } finally {
    if (dom) dom.window.close();
    stop();
  }

  console.log(`\n[photo-upload-dom] ${passed} lolos, ${failed} gagal.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
