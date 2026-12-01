// Parlementer — modul pengolahan gambar (pecah app.js, modul 1, 2 Des 2026).
// Dipindah verbatim dari public/js/app.js (baris 176-599, v7.0.57) KECUALI
// toast() yang tetap di app.js — modul ini TIDAK memanggil toast().
// Isi: HTML foto profil, pesan error upload, deteksi HEIC/JPEG, rantai
// decode (<img> → createImageBitmap → jpeg-js → libheif-js), resize avatar
// (sisi terpanjang 256px), sampul artikel (1200×630), gambar inline
// (sisi terpanjang 1024px, ≤ 400 KB).
// Skrip klasik seperti app.js: semua fungsi di sini global dan dipakai
// app.js (processAvatarFile/processCoverFile/processInlineImageFile dari
// halaman profil/artikel/chat). Satu-satunya global luar yang dipakai modul
// ini adalah esc() (app.js baris 4) — hanya dipanggil saat runtime, setelah
// semua skrip defer termuat, jadi urutan load tidak masalah.
// JANGAN ubah perilaku di sini tanpa menjalankan test/photo-upload-dom.js.
function profilePhotoHtml(avatar, username) {
  return avatar
    ? `<img src="${esc(avatar)}" class="profile-photo" alt="Foto profil ${esc(username || '')}">`
    : `<span class="avatar-initial" style="width:144px;height:144px;font-size:65px">${esc((username || '?')[0].toUpperCase())}</span>`;
}

// Foto: TIDAK ada gerbang tipe/ekstensi di depan — picker Android sering
// memberi file.type kosong DAN nama tanpa ekstensi yang dikenali (tanpa
// ekstensi, .gif, .jfif, dsb.) padahal isinya JPEG valid yang bisa dibaca
// browser (kasus 28 Nov 2026: JPG < 500 KB ditolak pesan format, ronde 2).
// Satu-satunya penjaga format adalah decode lewat <img> di dalam tiap
// process*File: berhasil decode → lanjut resize; gagal decode → 'format'.
// File yang benar-benar tidak bisa di-decode browser (mis. HEIC berlabel
// .jpg) tetap ditolak — itu batasan browser, bukan bug alur ini.

// Pesan error upload foto — dibedakan per penyebab supaya tidak lagi menuduh
// ukuran padahal masalahnya format.
const IMAGE_ERROR_FORMAT = 'Format foto tidak didukung atau file rusak. Coba simpan ulang sebagai JPG, PNG, atau WebP biasa — atau screenshot fotonya lalu upload hasil screenshot.';
// (v5.7.5) JPEG CMYK & arithmetic-coded: Chrome tidak bisa decode keduanya
// (terverifikasi: jpeg-js + pdf.js + mozjpeg semuanya gagal untuk SOF9;
// jpeg-js BISA CMYK — jadi CMYK kini lolos lewat decoder murni-JS, dan
// pesan CMYK hanya muncul bila decoder cadangan itu pun gagal).
const IMAGE_ERROR_CMYK = 'Foto ini JPEG CMYK — browser tidak bisa membacanya dan decoder cadangan juga gagal. Simpan ulang sebagai JPG biasa (sRGB) atau screenshot fotonya, lalu upload hasil screenshot.';
const IMAGE_ERROR_ARITHMETIC = 'Foto ini JPEG arithmetic-coded — browser dan decoder cadangan tidak bisa membacanya. Simpan ulang sebagai JPG biasa atau screenshot fotonya, lalu upload hasil screenshot.';
const IMAGE_ERROR_SIZE = 'Foto terlalu besar (maks 500 KB setelah diperkecil).';
// (v4.6.0, penyelidikan bug foto LIO): file HEIC dari galeri HP tidak bisa
// di-decode browser (Chrome Android tidak mendukung HEIC di <img>) — pesan
// ini memberi jalan keluar konkret, bukan tuduhan format generik. Teks
// yang sama dipakai server (src/util.js, HEIC_ERROR_MESSAGE) — jaga agar
// keduanya selaras bila diubah.
const IMAGE_ERROR_HEIC = 'Foto ini berformat HEIC (dari galeri HP) — browser tidak bisa membacanya. Ubah ke JPG dulu (di galeri: bagikan → simpan sebagai JPG, atau ubah pengaturan kamera ke "Paling Kompatibel"), lalu upload lagi.';
// Ukuran file (KB) disisipkan bila diketahui (v5.7.5) — pemilik harus
// tahu seberapa besar fotonya, bukan cuma "terlalu besar": mis.
// "Foto 2.340 KB — maks 500 KB (setelah diperkecil).". Tanpa sizeKb,
// pesan lama dipakai (kompatibel tes lama).
function imageErrorMessage(err, sizeKb) {
  if (err === 'size') return sizeKb ? `Foto ${Number(sizeKb).toLocaleString('id-ID')} KB — maks 500 KB (setelah diperkecil).` : IMAGE_ERROR_SIZE;
  if (err === 'heic') return IMAGE_ERROR_HEIC;
  if (err === 'cmyk') return IMAGE_ERROR_CMYK;
  if (err === 'arithmetic') return IMAGE_ERROR_ARITHMETIC;
  return IMAGE_ERROR_FORMAT;
}

// Deteksi HEIC/HEIF SEBELUM decode (v4.6.0, penyelidikan bug foto LIO):
// browser gagal decode HEIC lewat <img> tanpa memberi tahu alasannya,
// jadi kenali dulu dari tiga sinyal — tipe MIME, ekstensi nama, dan magic
// bytes kotak ftyp (....ftyp + brand heic/heix/hevc/heim/heis/heif/mif1/
// msf1). Mengembalikan true bila HEIC. File tanpa sinyal apa pun (mis.
// JPEG dengan tipe kosong — kasus ronde 2) TETAP lanjut ke decode seperti
// biasa; deteksi ini hanya menangkap HEIC, bukan mengembalikan gerbang
// tipe/ekstensi yang sudah dihapus.
async function isHeicFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  if (type.includes('heic') || type.includes('heif')) return true;
  const name = String(file.name || '').toLowerCase();
  if (name.endsWith('.heic') || name.endsWith('.heif')) return true;
  try {
    const buf = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (buf.length < 12) return false;
    const ascii = (a, b) => String.fromCharCode(...buf.slice(a, b));
    if (ascii(4, 8) !== 'ftyp') return false;
    const brand = ascii(8, 12);
    // Merek HEIC/HEIF yang dikenal (v4.6.0) + varian lain (mif2, hevm,
    // hevs). Merek ftyp yang TIDAK dikenal — kecuali AVIF dan merek video
    // (isom/mp4/dash) — juga dianggap HEIF: hampir pasti varian HEIF dari
    // galeri HP yang lolos dari daftar (kasus bos 28 Nov 21:06 WIB: pesan
    // generik padahal file dari galeri HP). AVIF dikecualikan karena
    // browser bisa men-decode-nya; video dikecualikan supaya pesannya
    // tetap jujur (format, bukan HEIC).
    if (['heic', 'heix', 'hevc', 'heim', 'heis', 'heif', 'mif1', 'mif2', 'msf1', 'hevm', 'hevs'].includes(brand)) return true;
    if (['avif', 'avis', 'isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'msdh', 'msix'].includes(brand)) return false;
    return true;
  } catch {
    return false;
  }
}


// ===== Rantai decode gambar (v5.7.5, "kompatibel banyak foto") =====
// Masalah: Chrome Android gagal decode beberapa varian JPEG yang sah —
// JPEG CMYK (4 komponen) dan JPEG arithmetic-coded (SOF9) — lewat <img>,
// padahal file-nya JPG valid di bawah 500 KB (kasus bos 28 Nov 21:10 WIB).
// HEIC (foto iPhone) juga tidak bisa di-decode browser sama sekali.
// Solusi: coba berurutan sampai satu berhasil —
//   1) <img> (jalur cepat, semua yang Chrome bisa: baseline, progresif,
//      PNG, WebP, AVIF),
//   2) createImageBitmap (decoder kedua milik browser),
//   3) decoder JPEG murni-JS (jpeg-js 0.4.4, di-vendor di
//      public/js/vendor/jpeg-decoder.js, lazy-load) — bisa CMYK +
//      progresif + baseline; TIDAK bisa arithmetic (terverifikasi:
//      jpeg-js, pdf.js, dan mozjpeg/@jsquash semuanya gagal/melempar
//      untuk SOF9) — arithmetic tetap pesan spesifik + jalan keluar
//      screenshot,
//   4) HEIC: libheif-js 1.23.5 (WASM, di-vendor sebagai
//      public/js/vendor/libheif-bundle.mjs, lazy-load via dynamic
//      import — TIDAK dimuat saat halaman dibuka, hanya saat pengguna
//      memilih file HEIC; butuh CSP 'wasm-unsafe-eval').
// Batas keluar TIDAK berubah: hasil resize ≤ 500 KB, thumbnail ≤ 25 KB.

function loadScriptOnce(src) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

// Deteksi JPEG dari magic bytes FF D8 FF.
async function isJpegFile(file) {
  try {
    const buf = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    return buf.length === 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  } catch {
    return false;
  }
}

// Diagnosis header JPEG SETELAH semua decoder gagal (v5.7.5): berjalan
// di marker SOF — SOF9 (0xFFC9) = arithmetic-coded, jumlah komponen 4
// di SOF0/SOF1/SOF2 = CMYK. Mengembalikan 'cmyk' | 'arithmetic' |
// 'format' (bukan JPEG / SOF tak ditemukan / rusak).
async function diagnoseJpegFile(file) {
  try {
    const buf = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return 'format';
    let off = 2;
    while (off + 1 < buf.length) {
      if (buf[off] !== 0xff) return 'format';
      let m = off + 1;
      while (m < buf.length && buf[m] === 0xff) m++; // byte padding 0xFF
      if (m >= buf.length) return 'format';
      const marker = buf[m];
      if (marker === 0x00) return 'format'; // byte stuffing di luar scan
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off = m + 1; continue; }
      if (marker === 0xd9 || marker === 0xda) return 'format'; // EOI / SOS
      if (m + 3 >= buf.length) return 'format';
      const len = (buf[m + 1] << 8) | buf[m + 2];
      if (len < 2 || m + 1 + len > buf.length) return 'format';
      if (marker === 0xc9) return 'arithmetic';
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (m + 8 >= buf.length) return 'format';
        return buf[m + 8] === 4 ? 'cmyk' : 'format';
      }
      off = m + 1 + len;
    }
    return 'format';
  } catch {
    return 'format';
  }
}

let jpegDecoderPromise = null;
function loadJpegDecoder() {
  if (window['jpeg-js'] && typeof window['jpeg-js'].decode === 'function') return Promise.resolve(window['jpeg-js'].decode);
  if (jpegDecoderPromise) return jpegDecoderPromise;
  jpegDecoderPromise = loadScriptOnce('/js/vendor/jpeg-decoder.js').then(() => (
    (window['jpeg-js'] && typeof window['jpeg-js'].decode === 'function') ? window['jpeg-js'].decode : null
  ));
  return jpegDecoderPromise;
}

// Decode JPEG dengan jpeg-js (murni-JS). Mengembalikan { width, height,
// data } (RGBA) atau null bila gagal / bukan JPEG yang bisa didecode.
async function decodeJpegPureJs(file) {
  const decode = await loadJpegDecoder();
  if (!decode) return null;
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const out = decode(buf, { useTArray: true, maxMemoryUsageInMB: 512 });
    if (!out || !out.width || !out.height || !out.data) return null;
    if (out.width * out.height > 100 * 1000 * 1000) return null; // >100 MP: tolak
    return out;
  } catch {
    return null;
  }
}

let libheifFactoryPromise = null;
function loadLibHeif() {
  // Stub tes (jsdom tidak bisa jalanin WASM/ESM): pabrik sudah disiapkan.
  if (window.__libheifFactory) return Promise.resolve(window.__libheifFactory);
  if (libheifFactoryPromise) return libheifFactoryPromise;
  libheifFactoryPromise = (async () => {
    try {
      const m = await import('/js/vendor/libheif-bundle.mjs');
      const f = (m && m.default) || null;
      if (f) window.__libheifFactory = f;
      return f;
    } catch {
      return null;
    }
  })();
  return libheifFactoryPromise;
}

// Decode HEIC/HEIF dengan libheif-js (WASM, lazy). Mengembalikan canvas
// berisi piksel hasil decode, atau null bila gagal / libheif tak termuat.
async function decodeHeicFile(file) {
  const factory = await loadLibHeif();
  if (!factory) return null;
  try {
    const mod = await factory();
    if (!mod || typeof mod.HeifDecoder !== 'function') return null;
    const buf = new Uint8Array(await file.arrayBuffer());
    const decoder = new mod.HeifDecoder();
    const data = decoder.decode(buf);
    if (!data || !data.length) return null;
    const image = data[0];
    const w = image.get_width(), h = image.get_height();
    if (!w || !h || w * h > 100 * 1000 * 1000) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const imageData = ctx.createImageData(w, h);
    const displayed = await new Promise((resolve) => {
      try {
        image.display(imageData, (d) => resolve(!!d));
      } catch {
        resolve(false);
      }
    });
    if (!displayed) return null;
    ctx.putImageData(imageData, 0, 0);
    return canvas;
  } catch {
    return null;
  }
}

function pixelsToCanvas(decoded) {
  const c = document.createElement('canvas');
  c.width = decoded.width; c.height = decoded.height;
  const ctx = c.getContext('2d');
  const imageData = ctx.createImageData(decoded.width, decoded.height);
  imageData.data.set(new Uint8ClampedArray(decoded.data));
  ctx.putImageData(imageData, 0, 0);
  return c;
}

// Rantai decode gambar (lihat blok komentar di atas).
// Mengembalikan { src, bitmap } — src bisa digambar ke canvas
// (HTMLImageElement | ImageBitmap | HTMLCanvasElement); bitmap non-null
// hanya bila src adalah ImageBitmap (pemanggil wajib .close()).
// Melempar Error dengan .code = 'cmyk' | 'arithmetic' | 'heic' |
// 'format' bila semua jalur gagal.
async function decodeImageSource(file, url) {
  const fail = (code) => { const e = new Error('gagal decode gambar: ' + code); e.code = code; throw e; };
  // 1) <img> — jalur cepat.
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('gagal membaca gambar'));
      i.src = url;
    });
    return { src: img, bitmap: null };
  } catch {}
  // 2) createImageBitmap — decoder kedua milik browser.
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      return { src: bmp, bitmap: bmp };
    }
  } catch {}
  // 3) JPEG murni-JS — selamatkan CMYK (dan varian lain yang Chrome tolak).
  if (await isJpegFile(file)) {
    const decoded = await decodeJpegPureJs(file);
    if (decoded) return { src: pixelsToCanvas(decoded), bitmap: null };
    fail(await diagnoseJpegFile(file));
  }
  // 4) HEIC — decoder WASM (lazy).
  if (await isHeicFile(file)) {
    const canvas = await decodeHeicFile(file);
    if (canvas) return { src: canvas, bitmap: null };
    fail('heic');
  }
  fail('format');
}

// Baca file gambar → resize mengikuti aspek asli (sisi terpanjang 256px)
// lewat canvas → data URL JPEG, plus thumbnail 48px untuk daftar chat/DM
// (Tahap 3, §6.3; aspek dipertahankan sejak v3.1.0, tiket #11).
// Mengembalikan { avatar, avatarSm } atau { error: 'format' | 'size' |
// 'heic' | 'cmyk' | 'arithmetic', sizeKb } — 'format' = bukan gambar /
// tidak bisa dibaca semua decoder, 'size' = hasil resize tetap > 500 KB
// (thumbnail > 25 KB); sizeKb = ukuran file asli (KB) untuk pesan error
// (v5.7.5). 'heic'/'cmyk'/'arithmetic' = penyebab spesifik dari rantai
// decode (lihat decodeImageSource).
async function processAvatarFile(file) {
  if (!file) return { error: 'format' };
  const url = URL.createObjectURL(file);
  let bitmap = null;
  try {
    // (v5.7.5) Rantai decode: <img> → createImageBitmap → decoder JPEG
    // murni-JS (CMYK) → libheif-js (HEIC). Error membawa .code supaya
    // pesannya spesifik (cmyk/arithmetic/heic), bukan tuduhan generik.
    const decoded = await decodeImageSource(file, url);
    const src = decoded.src;
    bitmap = decoded.bitmap;
    // Foto profil mengikuti ASPEK ASLI galeri (tiket #11 LIO, v3.1.0):
    // diperkecil sampai sisi terpanjang 256px TANPA crop persegi —
    // sebelumnya foto dipotong jadi kotak 256×256 di tengah, jadi foto
    // vertikal/horizontal terpotong dan terlihat kecil/burem.
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 256 / Math.max(src.width, src.height));
    canvas.width = Math.max(1, Math.round(src.width * scale));
    canvas.height = Math.max(1, Math.round(src.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    let avatar = null;
    for (const q of [0.85, 0.6, 0.4]) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      // Data URL base64 ≈ 4/3 ukuran biner; 500 KB biner ≈ 682.667 karakter.
      if (dataUrl.length <= 682667) { avatar = dataUrl; break; }
    }
    if (!avatar) return { error: 'size', sizeKb: Math.round(file.size / 1024) };
    // Thumbnail 48px (sisi terpanjang) dari canvas yang sama, aspek ikut.
    const sm = document.createElement('canvas');
    const smScale = Math.min(1, 48 / Math.max(canvas.width, canvas.height));
    sm.width = Math.max(1, Math.round(canvas.width * smScale));
    sm.height = Math.max(1, Math.round(canvas.height * smScale));
    sm.getContext('2d').drawImage(canvas, 0, 0, sm.width, sm.height);
    const avatarSm = sm.toDataURL('image/jpeg', 0.8);
    if (avatarSm.length > 34100) return { error: 'size', sizeKb: Math.round(file.size / 1024) };
    return { avatar, avatarSm };
  } catch (err) {
    return { error: (err && err.code) || 'format' };
  } finally {
    URL.revokeObjectURL(url);
    if (bitmap) { try { bitmap.close(); } catch {} }
  }
}

// Sampul artikel: baca file gambar → crop tengah 1200×630 (rasio 40:21,
// seperti gambar pratinjau) lewat canvas → data URL JPEG, plus thumbnail
// 400×210 untuk daftar artikel. Mengembalikan { cover, coverSm } atau
// { error: 'format' | 'size' | 'heic' | 'cmyk' | 'arithmetic', sizeKb } (sama seperti processAvatarFile).
async function processCoverFile(file) {
  if (!file) return { error: 'format' };
  const url = URL.createObjectURL(file);
  let bitmap = null;
  try {
    // (v5.7.5) Rantai decode: <img> → createImageBitmap → decoder JPEG
    // murni-JS (CMYK) → libheif-js (HEIC). Error membawa .code supaya
    // pesannya spesifik (cmyk/arithmetic/heic), bukan tuduhan generik.
    const decoded = await decodeImageSource(file, url);
    const src = decoded.src;
    bitmap = decoded.bitmap;
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 630;
    const ctx = canvas.getContext('2d');
    const targetRatio = 1200 / 630;
    const imgRatio = src.width / src.height;
    let sw, sh, sx, sy;
    if (imgRatio > targetRatio) { sh = src.height; sw = Math.floor(sh * targetRatio); sx = Math.floor((src.width - sw) / 2); sy = 0; }
    else { sw = src.width; sh = Math.floor(sw / targetRatio); sx = 0; sy = Math.floor((src.height - sh) / 2); }
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 1200, 630);
    let cover = null;
    for (const q of [0.85, 0.6, 0.4]) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      // 500 KB biner ≈ 682.667 karakter base64.
      if (dataUrl.length <= 682667) { cover = dataUrl; break; }
    }
    if (!cover) return { error: 'size', sizeKb: Math.round(file.size / 1024) };
    // Thumbnail 400×210 dari canvas yang sama (50 KB biner ≈ 68.266 karakter).
    const sm = document.createElement('canvas');
    sm.width = 400; sm.height = 210;
    sm.getContext('2d').drawImage(canvas, 0, 0, 400, 210);
    let coverSm = null;
    for (const q of [0.75, 0.6, 0.45]) {
      const dataUrl = sm.toDataURL('image/jpeg', q);
      if (dataUrl.length <= 68266) { coverSm = dataUrl; break; }
    }
    if (!coverSm) return { error: 'size', sizeKb: Math.round(file.size / 1024) };
    return { cover, coverSm };
  } catch (err) {
    return { error: (err && err.code) || 'format' };
  } finally {
    URL.revokeObjectURL(url);
    if (bitmap) { try { bitmap.close(); } catch {} }
  }
}

// Gambar di dalam isi artikel: muat dalam lebar maks 1024px (rasio asli
// dipertahankan) → data URL JPEG. Mengembalikan data URL atau null bila
// file bukan gambar atau hasil akhirnya tetap > 300 KB biner
// (≈ 409.600 karakter base64).
async function processInlineImageFile(file) {
  if (!file) return null;
  const url = URL.createObjectURL(file);
  let bitmap = null;
  try {
    // (v5.7.5) Rantai decode yang sama seperti avatar/sampul.
    const decoded = await decodeImageSource(file, url);
    const src = decoded.src;
    bitmap = decoded.bitmap;
    const scale = Math.min(1, 1024 / Math.max(src.width, src.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(src.width * scale));
    canvas.height = Math.max(1, Math.round(src.height * scale));
    canvas.getContext('2d').drawImage(src, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.65, 0.45]) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= 409600) return dataUrl;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
    if (bitmap) { try { bitmap.close(); } catch {} }
  }
}
