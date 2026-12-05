// Parlementer — meter kekuatan kata sandi (v8.0.21, Lane 14).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): umpan balik
// langsung saat pemain mengetik kata sandi di form daftar / buat password
// baru — pola NIST SP 800-63B: panjang paling menentukan, ragam karakter
// hanya bonus, tanpa aturan komposisi wajib. Meter ini MURNI saran tampilan
// (UX) dan TIDAK PERNAH memblokir submit — TAPI sejak v8.0.58 server ikut
// menolak daftar kata sandi umum yang sama (src/common-passwords.js, dipakai
// /api/auth/register + change-password + reset-password). Daftar di bawah
// HARUS identik dengan daftar server; bila menambah entri, ubah keduanya.
// https://www.exodeui.com/learn/password-strength-meter-ux/
// https://medium.com/@iosapps/password-strength-meter-ui-design-free-code-examples-best-practices-for-2027-603a55a7c0de
const COMMON_PASSWORDS = ['password', 'password123', '123456', '12345678', '12345', '123123', '111111', 'qwerty', 'abc123', 'rahasia', 'admin', 'parlementer'];
// Nilai 0 Lemah / 1 Sedang / 2 Baik / 3 Kuat + saran perbaikan.
function passwordStrength(pw) {
  const s = String(pw || '');
  if (s.length < 6) return { level: 0, label: 'Lemah', hint: 'Terlalu pendek — minimal 6 karakter.' };
  if (COMMON_PASSWORDS.includes(s.toLowerCase())) return { level: 0, label: 'Lemah', hint: 'Kata sandi ini terlalu umum — pilih yang lain.' };
  let score = s.length >= 16 ? 3 : s.length >= 12 ? 2 : s.length >= 8 ? 1 : 0;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(s)).length;
  if (classes >= 3) score += 1;
  if (score <= 0) return { level: 0, label: 'Lemah', hint: 'Terlalu mudah ditebak — buat lebih panjang.' };
  if (score === 1) return { level: 1, label: 'Sedang', hint: 'Lumayan — tambah panjang atau ragam karakter biar lebih kuat.' };
  if (score === 2) return { level: 2, label: 'Baik', hint: 'Bagus — frasa yang lebih panjang lebih aman lagi.' };
  return { level: 3, label: 'Kuat', hint: 'Kuat — jangan dipakai ulang di situs lain.' };
}
// Pasang meter pada satu input password: perbarui bilah + label tiap
// ketikan; meter disembunyikan saat input kosong.
function wirePasswordMeter(inputEl, meterEl) {
  if (!inputEl || !meterEl) return;
  const bar = meterEl.querySelector('.pw-meter-fill');
  const text = meterEl.querySelector('.pw-meter-text');
  const update = () => {
    const v = inputEl.value || '';
    if (!v) { meterEl.hidden = true; return; }
    const r = passwordStrength(v);
    meterEl.hidden = false;
    meterEl.dataset.level = String(r.level);
    if (bar) bar.style.width = ((r.level + 1) * 25) + '%';
    if (text) text.textContent = r.label + ' — ' + r.hint;
  };
  inputEl.addEventListener('input', update);
}
