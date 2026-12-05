// Parlementer — daftar kata sandi umum yang ditolak server (v8.0.58, Lane 14).
// Celah yang ditutup: meter kekuatan kata sandi (public/js/password-meter.js,
// v8.0.21) selama ini MURNI saran tampilan — server tetap menerima kata sandi
// apa pun yang ≥ 6 karakter, jadi siapa pun yang memanggil API langsung bisa
// mendaftar / ganti / reset dengan 'password123'. Kini daftar yang sama
// ditegakkan server di ketiga jalur yang mengatur kata sandi:
//   POST /api/auth/register (src/api-core.js)
//   POST /api/auth/change-password (src/api-account.js)
//   POST /api/auth/reset-password (src/api-password-reset.js)
// Daftar ini SENGAJA identik dengan COMMON_PASSWORDS di password-meter.js
// (12 entri) supaya meter dan server selalu sepakat — bila menambah entri,
// ubah KEDUA tempat. Perbandingan case-insensitive (persis seperti meter);
// 'rahasia123' tetap lolos (bukan entri persis) — yang ditolak hanya kata
// sandi yang SAMA PERSIS dengan entri daftar. Tanpa migrasi skema.
export const COMMON_PASSWORDS = [
  'password', 'password123', '123456', '12345678', '12345', '123123',
  '111111', 'qwerty', 'abc123', 'rahasia', 'admin', 'parlementer',
];

export const COMMON_PASSWORD_ERROR = 'Kata sandi ini terlalu umum — pilih yang lain.';

export function isCommonPassword(pw) {
  return COMMON_PASSWORDS.includes(String(pw || '').toLowerCase());
}
