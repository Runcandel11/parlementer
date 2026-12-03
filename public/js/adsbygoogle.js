// STUB AdSense — BUKAN pustaka AdSense asli (Google).
// Dipakai HANYA di mode tes: src/app.js menulis ulang tag <script> AdSense
// eksternal menjadi /js/adsbygoogle.js?client=... saat server jalan tanpa
// DATABASE_URL (mode SQLite / tes jsdom). Alasan: build show_ads_impl.js
// AdSense 1 Des 2026 memanggil document.elementFromPoint (tidak ada di
// jsdom) → uncaught TypeError → proses node mati (exit 1) → CI DOM shard
// merah di semua shard. Tag-nya TIDAK BOLEH dihapus utuh: app.js membaca
// client ID dari src tag itu (adsenseClientId()) untuk mengisi slot banner.
// Stub ini hanya mendefinisikan window.adsbygoogle sebagai array kosong
// (API push({}) yang dipakai viewBannerAd) — tidak memuat iklan apa pun.
// Produksi (VPS/Vercel, DATABASE_URL terisi) TIDAK PERNAH memakai file ini:
// tag asli pagead2.googlesyndication.com tetap disajikan utuh.
window.adsbygoogle = window.adsbygoogle || [];
