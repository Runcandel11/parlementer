// Parlementer — panel "Pergerakan Terbesar" di pasar (v8.0.39, Lane 2 —
// poles berkelanjutan).
// Pola "Top Gainers / Top Losers" ala bursa saham (Deepvue Top Movers —
// deepvue.com/features/research/top-movers: peringkat % perubahan harian,
// gainers di atas + losers di bawah, hijau naik / merah turun; FI Handbook
// Top S&P 500 gainers/losers — fihandbook.com/markets; Money365 Top
// Gainer / Top Loser / Biggest Move — money365.market/markets/stocks):
// tiap pasar menampilkan 3 komoditas yang harganya paling naik + 3 yang
// paling turun, diurutkan % perubahan.
// ADAPTASI + KEJUJURAN DATA: Parlementer TIDAK PUNYA riwayat harga harian
// (tidak ada tabel riwayat — itu IDE besar "Grafik riwayat harga +
// Pergerakan Terbesar" yang masih menunggu parent, butuh migrasi skema +
// job snapshot). Panel ini memakai pembanding SESI: harga terbaik pertama
// yang dilihat pemain sejak membuka halaman ini (peta `moversFirstPrice`,
// hidup selama sesi halaman, tidak disimpan). Label panel menyebut itu
// secara eksplisit ("vs harga pertama yang kamu lihat sesi ini") supaya
// tidak ada yang mengira ini pergerakan 24 jam. Bila belum ada yang
// bergerak sejak pertama dilihat, panel disembunyikan (tidak ada panel
// kosong). Harga yang dipakai = harga terbaik papan (`c.best`, acuan USD
// yang sama seperti Price Flash + pita — bukan harga lokal yang diketik).
// Murni klien (modul terpisah, bukan app.js — supaya app.js tetap di bawah ambang baris;
// hook 1 baris di marketPage memanggil marketMoversHtml, dijaga typeof
// supaya pasar tetap tampil bila modul gagal dimuat), tanpa ubah
// aturan/harga, tanpa migrasi skema, tanpa endpoint baru. Tanpa animasi —
// daftar statis, jadi tidak ada yang perlu dimatikan untuk
// prefers-reduced-motion.
// File ini dimuat SETELAH app.min.js (defer, urutan terjaga) dan memakai
// global dari app.js: esc/fmt.

const moversFirstPrice = new Map();
const MOVERS_TOP_N = 3;

// Mengembalikan HTML panel "Pergerakan Terbesar" untuk satu scope pasar
// ('local' / 'global'), atau '' bila belum ada komoditas yang bergerak
// sejak pertama dilihat sesi ini.
function marketMoversHtml(scope, commodities) {
  const moved = [];
  for (const c of commodities || []) {
    if (c.best == null) continue;
    const key = scope + ':' + c.id;
    const first = moversFirstPrice.get(key);
    if (first == null) { moversFirstPrice.set(key, c.best); continue; }
    if (first === 0 || first === c.best) continue;
    const pct = (c.best - first) / first * 100;
    if (pct === 0) continue;
    moved.push({ name: c.name, best: c.best, pct });
  }
  const gainers = moved.filter((m) => m.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, MOVERS_TOP_N);
  const losers = moved.filter((m) => m.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, MOVERS_TOP_N);
  if (!gainers.length && !losers.length) return '';
  const row = (m, i, up) => `<div class="movers-row"><span class="movers-rank">${i + 1}</span><span class="movers-name">${esc(m.name)}</span><span class="movers-price">${fmt(m.best, 2)}</span><span class="movers-pct ${up ? 'movers-up' : 'movers-down'}">${up ? '▲' : '▼'} ${fmt(Math.abs(m.pct), 1)}%</span></div>`;
  const col = (title, list, up) => list.length
    ? `<div class="movers-col"><h4 class="movers-col-title ${up ? 'movers-up' : 'movers-down'}">${title}</h4>${list.map((m, i) => row(m, i, up)).join('')}</div>`
    : '';
  return `<section class="movers-panel" aria-label="Pergerakan terbesar sesi ini">
    <div class="movers-head"><h3>📈 PERGERAKAN TERBESAR</h3><span class="movers-note">vs harga pertama yang kamu lihat sesi ini</span></div>
    <div class="movers-grid">${col('🔺 NAIK TERBESAR', gainers, true)}${col('🔻 TURUN TERBESAR', losers, false)}</div>
  </section>`;
}
