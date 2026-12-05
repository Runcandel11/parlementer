// Parlementer — ganti email & password dari Pengaturan (v7.0.84).
// Perintah pemilik 3 Des 2026 20:02 WIB ("tambahkan mode ganti email dan
// password di menu (prioritas)") — menutup item Daftar Perbaikan #92
// (FITUR GANTI PASSWORD, dari cs-18 setanbajingan PL-002209 + tiket
// JonMoxley PL-002279) dan menambah ganti email yang selama ini tidak ada.
// Sebelum ini pemain yang lupa/ingin ganti password HANYA bisa lewat alur
// "Lupa Password" yang butuh persetujuan admin (api-password-reset.js);
// ganti email sama sekali tidak ada jalurnya.
//   POST /api/auth/change-password { current_password, password, password_confirm? }
//   POST /api/auth/change-email { email, current_password }
// Keduanya HARUS login (authRequired) dan HARUS menyertakan password saat
// ini — supaya sesi yang tertinggal di HP orang lain tidak bisa membajak
// akun hanya karena pemain sedang login. Ganti password mencabut semua
// sesi lain (token_version naik, sesi saat ini diterbitkan ulang); ganti
// email tidak mencabut sesi (token tidak berisi email). Validasi sama
// dengan register/reset: password baru 6–72 karakter (bcrypt memotong di
// atas 72 byte), email format valid + unik (lowercase). Dibatasi 10
// percobaan / 10 menit / akun (DB-backed) supaya password saat ini tidak
// bisa ditebak brute-force.
import { one, run } from './db.js';
import { authRequired, isValidEmail, signToken, cookieOptions, COOKIE_NAME } from './util.js';
import { dbRateLimit } from './rate-limit.js';
import { hashPassword, verifyPassword } from './bcrypt-pool.js';
import { isCommonPassword, COMMON_PASSWORD_ERROR } from './common-passwords.js';

const MAX_PASSWORD_BYTES = 72; // bcrypt memotong password di atas 72 byte

export function registerAccount(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // 10 percobaan / 10 menit / akun — cukup untuk salah ketik, terlalu
  // sedikit untuk menebak password saat ini secara brute-force.
  const changeRateLimit = dbRateLimit({
    keyFn: (req) => 'account-change:' + (req.userId || 'unknown'),
    max: 10,
    windowMs: 10 * 60 * 1000,
    message: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.',
  });

  // ---------- Pemain: ganti password ----------
  // POST /api/auth/change-password { current_password, password, password_confirm? }
  app.post('/api/auth/change-password', authRequired, changeRateLimit, r(async (req, res) => {
    const current = req.body?.current_password;
    const password = req.body?.password;
    const confirm = req.body?.password_confirm;
    if (!current || typeof current !== 'string') return res.status(400).json({ error: 'Password saat ini wajib diisi.' });
    if (!password || password.length < 6) return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) return res.status(400).json({ error: 'Password baru maksimal 72 karakter.' });
    if (confirm !== undefined && confirm !== password) return res.status(400).json({ error: 'Konfirmasi password tidak sama.' });
    // Kata sandi umum ditolak server (v8.0.58, Lane 14 — daftar yang sama
    // dengan meter klien, src/common-passwords.js).
    if (isCommonPassword(password)) return res.status(400).json({ error: COMMON_PASSWORD_ERROR });
    const user = await one('SELECT id, pass_hash, token_version FROM users WHERE id = ?', [req.userId]);
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    if (!await verifyPassword(current, user.pass_hash)) return res.status(400).json({ error: 'Password saat ini salah.' });
    if (await verifyPassword(password, user.pass_hash)) return res.status(400).json({ error: 'Password baru sama dengan password lama.' });
    const hash = await hashPassword(password);
    const newTv = (user.token_version || 0) + 1;
    await run('UPDATE users SET pass_hash = ?, pw_reset_required = 0, token_version = ? WHERE id = ?',
      [hash, newTv, user.id]);
    res.cookie(COOKIE_NAME, signToken(user.id, newTv), cookieOptions());
    res.json({ ok: true });
  }));

  // ---------- Pemain: ganti email ----------
  // POST /api/auth/change-email { email, current_password }
  app.post('/api/auth/change-email', authRequired, changeRateLimit, r(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const current = req.body?.current_password;
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Format email tidak valid.' });
    if (!current || typeof current !== 'string') return res.status(400).json({ error: 'Password saat ini wajib diisi.' });
    const user = await one('SELECT id, email, pass_hash FROM users WHERE id = ?', [req.userId]);
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    if (!await verifyPassword(current, user.pass_hash)) return res.status(400).json({ error: 'Password saat ini salah.' });
    if (email === user.email) return res.status(400).json({ error: 'Email baru sama dengan email saat ini.' });
    const taken = await one('SELECT id FROM users WHERE email = ?', [email]);
    if (taken) return res.status(400).json({ error: 'Email ini sudah dipakai akun lain.' });
    await run('UPDATE users SET email = ? WHERE id = ?', [email, user.id]);
    res.json({ ok: true, email });
  }));
}
