// Parlementer — CAPTCHA gambar di form daftar (bot defense bagian 2).
// Bos 4 Des 2026 19:40 WIB: "buat yang bot gabisa baca/klik" — kode
// dirender server sebagai GAMBAR PNG terdistorsi (bukan soal hitung teks).
// Modul ini hanya menampilkan gambar + mengirim token/jawaban; jawabannya
// tidak pernah ada di DOM (hanya di gambar), jadi bot tidak bisa membaca
// kode dari HTML. Dipanggil app.js saat tab daftar dibuka (refreshCaptcha)
// dan saat submit (getCaptchaFields). Skrip klasik, fungsi global, pola
// yang sama seperti account-change.js.
let captchaToken = null;

// Ambil tantangan baru dari server, tampilkan gambarnya. Dipanggil saat
// tab daftar dibuka + tiap kali submit gagal (token sekali pakai — setelah
// satu percobaan, gambar yang tampil sudah tidak berlaku lagi).
async function refreshCaptcha() {
  const img = document.getElementById('captcha-img');
  const tok = document.getElementById('captcha-token');
  const ans = document.getElementById('captcha-answer');
  try {
    const d = await api('/api/auth/captcha');
    captchaToken = d.token;
    if (img) img.src = d.image || '';
    if (tok) tok.value = d.token || '';
    if (ans) ans.value = '';
  } catch (e) {
    // Gagal ambil tantangan (mis. jaringan putus): biarkan gambar lama;
    // server akan menolak bila token tidak ada / jawaban kosong.
  }
}

// Field CAPTCHA untuk dikirim bersama data daftar. Token dibaca dari
// input tersembunyi (sumber kebenaran tunggal — tes UI boleh menimpanya
// dengan token tantangan yang diambil lewat API). Jawaban kosong dikirim
// sebagai undefined supaya server membalas pesan "wajib diisi".
function getCaptchaFields() {
  const tokEl = document.getElementById('captcha-token');
  const ansEl = document.getElementById('captcha-answer');
  const hpEl = document.getElementById('captcha-honeypot');
  return {
    captchaToken: (tokEl && tokEl.value) || captchaToken || undefined,
    captchaAnswer: (ansEl && ansEl.value ? ansEl.value.trim() : '') || undefined,
    website: (hpEl && hpEl.value) || '',
  };
}

// Tombol "gambar baru" — di-bind saat modul dimuat (skrip defer: DOM
// sudah ada, dan modul ini dimuat sesudah app.min.js).
(function () {
  const btn = document.getElementById('captcha-refresh');
  if (btn) btn.addEventListener('click', function (e) { e.preventDefault(); refreshCaptcha(); });
})();
