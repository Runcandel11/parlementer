// Parlementer — legenda peta besar (v8.0.46, Lane 4).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): <details>
// legenda di bawah peta besar (#/map), 7 butir dengan contoh visual.
// Dipanggil dari app.js (render halaman peta) — skrip ini dimuat SEBELUM
// app.min.js di index.html supaya fungsinya sudah ada saat app.js berjalan.
function mapLegendHtml() {
  return `<details class="map-legend" id="map-legend">
      <summary>🗺️ Legenda peta</summary>
      <ul>
        <li><span class="lg-sw lg-free" aria-hidden="true">?</span> Belum bernegara — bisa didirikan negara baru</li>
        <li><span class="lg-sw lg-owned" aria-hidden="true"></span> Bernegara — warna = negara pemiliknya</li>
        <li><span class="lg-sw lg-war" aria-hidden="true">⚔️</span> Sedang berperang — garis merah berdenyut</li>
        <li><span class="lg-sw lg-you" aria-hidden="true"></span> Lokasi saya — 📍 KAMU</li>
        <li><span class="lg-sw lg-selected" aria-hidden="true"></span> Wilayah terpilih — garis emas</li>
        <li><span class="lg-sw lg-route" aria-hidden="true"></span> Rute perjalanan — garis emas putus-putus (saat bepergian)</li>
        <li><span class="lg-sw lg-mine" aria-hidden="true"></span> Negaraku — sorot wilayah negaramu (tombol ★ Negaraku di Lapisan Peta)</li>
      </ul>
    </details>`;
}
