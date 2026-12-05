// Parlementer — Total kursi partai lintas negara (v8.0.47, Lane 5).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): chip "N kursi"
// di PETA KEKUATAN (#/parties) memakai TOTAL kursi partai di SEMUA negara
// (seats_total dari /api/parties), bukan cuma kursi di negara pemanggil
// (seats) — partai besar di negara lain tidak lagi terbaca "0 kursi" oleh
// pemain di wilayah merdeka. v8.0.48: dipakai juga di detail partai
// (#/parties/<id>) + panel PARTAIMU, karena /api/parties/:id kini
// mengembalikan seats_total juga. Rincian per negara hanya tampil bila partai
// memegang kursi di >1 negara (kasus umum 1 negara sudah jelas dari
// totalnya). Fungsi murni (string HTML) supaya bisa diuji langsung dari
// tes DOM. Memakai global esc() dari app.js (ada saat fungsi ini dipanggil).
// Bila API lama/tanpa seats_total (fallback defensif), pakai seats.
function partySeatsTotal(p) {
  if (!p) return 0;
  if (typeof p.seats_total === 'number') return p.seats_total;
  if (Array.isArray(p.seats_by_country) && p.seats_by_country.length) {
    return p.seats_by_country.reduce((s, x) => s + (Number(x.seats) || 0), 0);
  }
  return Number(p.seats) || 0;
}
function partySeatsChip(p) {
  return `${partySeatsTotal(p)} kursi`;
}
function partySeatsBreakdown(p) {
  const rows = Array.isArray(p?.seats_by_country) ? p.seats_by_country : [];
  if (rows.length <= 1) return '';
  const parts = rows
    .filter((r) => r && (Number(r.seats) || 0) > 0)
    .map((r) => `${esc(r.country)} ${Number(r.seats) || 0}`);
  if (parts.length <= 1) return '';
  return ` · 🏛️ ${parts.join(' · ')}`;
}
