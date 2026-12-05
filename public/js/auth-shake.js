// Parlementer — goyang penolakan kartu auth (v8.0.57, Lane 13).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): saat login /
// daftar / lupa password DITOLAK server, kartu auth bergoyang 300ms
// (animasi authShake di style.css, --motion-card) — sinyal visual bahwa
// kredensial salah, tanpa perlu membaca pesan error. Dipanggil dari
// catch handler form auth di app.js (guard typeof, seperti
// wirePasswordMeter). Kelas dilepas via timer 350ms — jsdom tidak
// memicu animationend, jadi timer satu-satunya pelepas yang bisa dites.
// Bila pemain menekan submit berulang, kelas dicabut + reflow dulu
// supaya goyang bisa diulang dari awal.
function shakeAuthCard() {
  const card = document.querySelector('.auth-card');
  if (!card) return;
  card.classList.remove('shake');
  void card.offsetWidth; // paksa reflow supaya animasi bisa diulang
  card.classList.add('shake');
  setTimeout(() => card.classList.remove('shake'), 350);
}
