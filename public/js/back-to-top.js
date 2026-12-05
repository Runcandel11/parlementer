// Parlementer — tombol "Kembali ke Atas" (v8.0.41, Lane 3).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): tombol tab
// mengambang di tepi kanan (di bawah tab Discord) yang muncul setelah
// halaman di-scroll > 600px; ketuk → gulir ke atas. Murni tampilan:
// tanpa ubah rute/API, tanpa migrasi skema. Inisialisasi sendiri saat
// skrip dimuat (defer → DOM sudah terurai); diekspos di window untuk
// tes + bila app.js perlu memanggil ulang.
const BACK_TO_TOP_SHOW_AFTER = 600;
function backToTopShouldShow(scrollY) {
  return scrollY > BACK_TO_TOP_SHOW_AFTER;
}
function initBackToTop() {
  const btn = document.querySelector('#btn-top');
  if (!btn || btn.__backToTopInit) return false;
  btn.__backToTopInit = true;
  const reduced = () => typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const onScroll = () => {
    btn.classList.toggle('show', backToTopShouldShow(window.scrollY || 0));
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  btn.addEventListener('click', () => {
    try { window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }); }
    catch { try { window.scrollTo(0, 0); } catch {} }
  });
  onScroll();
  return true;
}
if (typeof window !== 'undefined') {
  window.initBackToTop = initBackToTop;
  window.backToTopShouldShow = backToTopShouldShow;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBackToTop);
  } else {
    initBackToTop();
  }
}
