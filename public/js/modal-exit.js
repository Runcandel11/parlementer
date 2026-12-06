// Parlementer — modal menutup beranimasi (v8.0.70, Lane 13).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): modal sebelumnya
// hilang MENDAKAK saat ditutup (hidden = true langsung), padahal membukanya
// beranimasi (modalFade + popIn). Kini menutup dulu 150ms (--motion-pop):
// overlay memudar + kartu mengecil (kelas .modal-out di style.css), baru
// disembunyikan setelah animasi. Dipanggil dari app.js (guard typeof,
// seperti shakeAuthCard) di semua jalur tutup modal: tombol batal/✕,
// Escape, klik backdrop, dan submit sukses — untuk modal laporan,
// pengumuman, referral, donasi, dan unduh aplikasi.
//   Bila modal dibuka lagi di tengah animasi keluar, penutupan dibatalkan
// (timer dibersihkan, kelas dicabut) supaya modal tidak ikut tersembunyi.
//   Pengguna prefers-reduced-motion: sembunyikan langsung tanpa animasi
// (timer tetap tidak dipakai — modul juga mematikan animasi di CSS).
//   Tutorial-modal DIKECUALIKAN (tutup instan di finishTutorial):
// maybeShowDownloadOffer membaca .hidden tutorial secara sinkron sesudah
// tutorial selesai — animasi 150ms akan membuat penawaran unduh gagal
// muncul di login pertama.
// jsdom tidak menjalankan animasi sungguhan, jadi "menutup beranimasi"
// dibuktikan lewat kelas + timing sembunyi (pola yang sama seperti
// toast-exit-dom). Periksa visual akhir di HP.
const MODAL_EXIT_MS = 150;
function modalExitReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}
function openModalAnimated(el) {
  if (!el) return;
  if (el._closeT) { clearTimeout(el._closeT); el._closeT = null; }
  el.classList.remove('modal-out');
  el.hidden = false;
}
function closeModalAnimated(el) {
  if (!el || el.hidden) return;
  if (el._closeT) return; // sudah dalam animasi keluar — jangan timer ganda
  if (modalExitReducedMotion()) { el.hidden = true; return; }
  el.classList.add('modal-out');
  el._closeT = setTimeout(() => { el.hidden = true; el.classList.remove('modal-out'); el._closeT = null; }, MODAL_EXIT_MS);
}
