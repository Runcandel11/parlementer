// Parlementer — penjaga foto profil wajib (v8.0.33, anti-bot).
// Perintah pemilik 5 Des 2026 11:55 WIB: SEMUA pemain, lama maupun baru,
// WAJIB punya foto profil — tanpa foto, akun terkunci di bagian foto
// profil dan tidak bisa main/mutasi sampai foto dipasang. TIDAK ada
// grandfathering. Modul ini dimuat SEBELUM app.min.js (lihat index.html);
// app.js memanggil fungsi-fungsi di sini dengan guard
// `typeof ... === 'function'` (pola yang sama seperti tutorial.js).
// Memakai global ME dari app.js (seperti chatGateLocked) — semua akses
// ME hanya di dalam fungsi, jadi aman walau modul ini dimuat lebih dulu.

// Foto profil wajib (v8.0.33): terkunci bila /api/me melaporkan tidak
// punya foto DAN gate sedang ditegakkan. Admin selalu dianggap punya foto
// (server mengembalikan hasPhoto true untuk admin — selaras dengan
// pengecualian admin di penjaga foto profil, src/app.js). Di suite tes
// lama (PHOTO_GATE_OFF=1) photoGateEnforced = false sehingga klien tidak
// mengunci — perilaku gate yang sebenarnya dibuktikan test/photo-gate-dom.js.
function photoGateLocked() { return ME?.hasPhoto === false && ME?.photoGateEnforced !== false; }

// Banner kunci untuk template page() di app.js — tampil di SEMUA halaman
// selama akun terkunci, dengan tombol langsung ke #/profile.
function photoGateBannerHtml() {
  if (!photoGateLocked()) return '';
  return `<div class="photo-gate-banner" id="photo-gate-banner" role="alert"><b>🔒 WAJIB FOTO PROFIL</b> — pasang foto profilmu untuk mulai main. <button class="btn-gold btn-sm" type="button" data-goto="#/profile">PASANG FOTO</button></div>`;
}

// Sorotan di halaman #/profile saat akun terkunci: sisipkan panel
// penjelasan tepat di atas baris foto + gulir ke sana, supaya pemain yang
// dilempar ke profil langsung tahu harus menekan "Ubah Foto". No-op bila
// tidak terkunci, bukan profil sendiri, atau elemen belum ada.
function enhancePhotoGateProfile() {
  if (!photoGateLocked()) return;
  const row = document.querySelector('.profile-avatar-row');
  if (!row || document.querySelector('#photo-gate-notice')) return;
  const notice = document.createElement('div');
  notice.id = 'photo-gate-notice';
  notice.className = 'photo-gate-banner';
  notice.setAttribute('role', 'alert');
  notice.innerHTML = `<b>🔒 AKUNMU TERKUNCI</b> — kamu belum punya foto profil. Tekan tombol <b>"📷 Ubah Foto"</b> di bawah, pilih foto dari galeri/kamera, lalu tekan <b>"Simpan Foto"</b>. Setelah foto tersimpan, kunci langsung terbuka dan kamu bisa main.`;
  row.before(notice);
  try { row.scrollIntoView({ block: 'center' }); } catch { /* abaikan */ }
}
