// Parlementer — CAPTCHA gambar self-hosted (bot defense bagian 2).
// Bos 4 Des 2026 19:40 WIB: "buat yang bot gabisa baca/klik" — CAPTCHA
// HARUS gambar, bukan soal hitung teks (bot bisa baca + jawab teks).
//
// DESAIN (tanpa kunci eksternal, tanpa layanan pihak ketiga, tanpa
// dependensi native — server tidak punya canvas):
// - Kode acak 6 karakter (huruf + angka, tanpa I/O/0/1 yang membingungkan)
//   dirender dari font bitmap 5×7 yang disematkan di kode ini, lalu
//   dirasterisasi sendiri ke PNG (encoder PNG pure-JS; kompresi memakai
//   node:zlib bawaan Node — bukan dependensi eksternal).
// - Distorsi: tiap huruf digeser miring (shear) + naik-turun acak,
//   warna gelap acak per huruf, garis pengecoh, titik-titik noise, latar
//   bergradasi — manusia bisa baca, OCR sederhana tidak bisa.
// - Jawaban TIDAK PERNAH dikirim ke klien: server hanya menyimpan HASH
//   SHA-256 jawaban (token acak 32 hex, kedaluwarsa 5 menit, SEKALI PAKAI).
//   Klien menerima { token, image: 'data:image/png;base64,...' }.
// - CAPTCHA_OFF=1 (hanya tes, pola yang sama seperti CHAT_GATE_OFF di
//   test/test-env.js): validasi dilewati — ~150 suite lama mendaftar lewat
//   API tanpa CAPTCHA. Produksi TIDAK PERNAH menyetelnya.
// - CAPTCHA_TEST_MODE=1 (hanya tes): GET /api/auth/captcha ikut
//   mengembalikan jawaban di JSON supaya tes bisa mendaftar dengan jawaban
//   benar (tes tidak bisa OCR gambar). TIDAK PERNAH disetel di produksi.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { deflateSync } from 'node:zlib';

export const CAPTCHA_TTL_MS = 5 * 60 * 1000;
export const CAPTCHA_CODE_LEN = 6;
const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ENTRIES = 5000;

// ---------- Font bitmap 5×7 ----------
// Tiap huruf = 7 baris, tiap baris 5 bit (bit 4 = kolom kiri).
// Font standar 5×7 — tiap glif berbeda jelas satu sama lain.
const FONT = {
  '0': [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
  '2': [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
  '3': [0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E],
  '4': [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
  '5': [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
  '6': [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
  '7': [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
  '9': [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
  A: [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
  B: [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
  C: [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
  D: [0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E],
  E: [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
  F: [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
  G: [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
  H: [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
  M: [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  P: [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
  Q: [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D],
  R: [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
  S: [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
  T: [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11],
  X: [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
};

// ---------- Encoder PNG (RGB 8-bit, tanpa interlace) ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}
function encodePng(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + width * 3) + 1, y * width * 3, (y + 1) * width * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Render kode jadi gambar ----------
const SCALE = 4;
const CHAR_W = 5 * SCALE;
const CHAR_H = 7 * SCALE;
const ADVANCE = CHAR_W + 4;
const MARGIN_X = 10;
const MARGIN_Y = 9;

function renderCaptchaPng(code) {
  const width = MARGIN_X * 2 + code.length * ADVANCE;
  const height = MARGIN_Y * 2 + CHAR_H + 6;
  const px = Buffer.alloc(width * height * 3);
  // Latar bergradasi vertikal (dua warna pastel acak).
  const cTop = [200 + randomInt(56), 200 + randomInt(56), 190 + randomInt(66)];
  const cBot = [170 + randomInt(60), 180 + randomInt(60), 200 + randomInt(56)];
  for (let y = 0; y < height; y++) {
    const f = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3;
      px[o] = Math.round(cTop[0] + (cBot[0] - cTop[0]) * f);
      px[o + 1] = Math.round(cTop[1] + (cBot[1] - cTop[1]) * f);
      px[o + 2] = Math.round(cTop[2] + (cBot[2] - cTop[2]) * f);
    }
  }
  const set = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 3;
    px[o] = r; px[o + 1] = g; px[o + 2] = b;
  };
  // Garis pengecoh (di belakang huruf).
  for (let i = 0; i < 3; i++) {
    const x0 = randomInt(width);
    const y0 = randomInt(height);
    const x1 = randomInt(width);
    const y1 = randomInt(height);
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    const gr = 90 + randomInt(80);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + ((x1 - x0) * s) / steps);
      const y = Math.round(y0 + ((y1 - y0) * s) / steps);
      set(x, y, gr, gr, gr + 20);
      set(x + 1, y, gr, gr, gr + 20);
    }
  }
  // Huruf: miring (shear per baris) + naik-turun acak + warna gelap acak.
  for (let ci = 0; ci < code.length; ci++) {
    const glyph = FONT[code[ci]];
    if (!glyph) continue;
    const baseX = MARGIN_X + ci * ADVANCE + randomInt(3) - 1;
    const baseY = MARGIN_Y + randomInt(7) - 3;
    const fr = randomInt(70);
    const fg = randomInt(70);
    const fb = 40 + randomInt(80);
    for (let row = 0; row < 7; row++) {
      const shear = Math.floor((6 - row) * 0.5);
      for (let col = 0; col < 5; col++) {
        if ((glyph[row] >> (4 - col)) & 1) {
          for (let sy = 0; sy < SCALE; sy++) {
            for (let sx = 0; sx < SCALE; sx++) {
              set(baseX + shear + col * SCALE + sx, baseY + row * SCALE + sy, fr, fg, fb);
            }
          }
        }
      }
    }
  }
  // Titik-titik noise (di atas huruf, kecil — manusia tetap bisa baca).
  for (let i = 0; i < 130; i++) {
    const gr = 60 + randomInt(140);
    set(randomInt(width), randomInt(height), gr, gr, gr);
  }
  return encodePng(width, height, px);
}

// ---------- Penyimpanan tantangan (in-memory, sekali pakai) ----------
const store = new Map(); // token -> { hash, exp }
export function captchaStoreSize() {
  return store.size;
}

function newCode() {
  let s = '';
  for (let i = 0; i < CAPTCHA_CODE_LEN; i++) s += CHARSET[randomInt(CHARSET.length)];
  return s;
}
function hashAnswer(answer) {
  return createHash('sha256').update(String(answer || '').trim().toUpperCase()).digest('hex');
}

// Buat tantangan baru. `answer` HANYA dikembalikan bila
// CAPTCHA_TEST_MODE=1 (tes — lihat header file). Di produksi jawabannya
// tidak pernah keluar dari server.
export function createCaptcha() {
  const code = newCode();
  const token = randomBytes(16).toString('hex');
  if (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest) store.delete(oldest);
  }
  store.set(token, { hash: hashAnswer(code), exp: Date.now() + CAPTCHA_TTL_MS });
  const out = { token, image: 'data:image/png;base64,' + renderCaptchaPng(code).toString('base64') };
  if (process.env.CAPTCHA_TEST_MODE === '1') out.answer = code;
  return out;
}

// Verifikasi jawaban: token dihapus apa pun hasilnya (sekali pakai) —
// jawaban salah / token kedaluwarsa / token tidak dikenal = false.
export function verifyCaptcha(token, answer) {
  if (typeof token !== 'string' || !token) return false;
  const rec = store.get(token);
  store.delete(token);
  if (!rec) return false;
  if (Date.now() > rec.exp) return false;
  if (!answer || typeof answer !== 'string') return false;
  return rec.hash === hashAnswer(answer);
}
