# Vendor — decoder gambar pihak ketiga (lazy-load, v5.7.5)

File-file di sini dimuat MALAS (lazy) hanya saat pengguna memilih foto yang
gagal di-decode browser — TIDAK dimuat saat halaman dibuka, jadi tidak
memperlambat load game.

| File | Asal | Versi | Lisensi | Ukuran | Dipakai untuk |
| --- | --- | --- | --- | --- | --- |
| `jpeg-decoder.js` | npm `jpeg-js`, `lib/decoder.js` (https://github.com/eugeneware/jpeg-js) | 0.4.4 | BSD-3-Clause (header Apache-2.0 di dalam file) | ~40 KB | Decode JPEG murni-JS: CMYK + progresif + baseline yang Chrome tolak. TIDAK bisa arithmetic-coded (SOF9) — terverifikasi gagal. |
| `libheif-bundle.mjs` | npm `libheif-js`, `libheif-wasm/libheif-bundle.mjs` (https://github.com/strukturag/libheif-js) | 1.23.5 | LGPL-3.0 (libheif) | ~2,0 MB (WASM sudah tertanam base64) | Decode HEIC/HEIF (foto iPhone) via WASM, dimuat via dynamic `import()` hanya saat file HEIC dipilih. Butuh CSP `script-src 'wasm-unsafe-eval'` (hanya mengizinkan kompilasi WASM, bukan `eval()` JS). |

Cara update: `npm install jpeg-js@x` / `libheif-js@x` di direktori sementara,
lalu salin lagi file yang sama ke sini dan perbarui tabel + catatan di
`public/js/app.js` (blok "Rantai decode gambar").
