// Parlementer — Proyeksi kursi pemilu parlemen (v8.0.63, Lane 5).
// Halaman Pemilu (#/elections) selama ini hanya menampilkan "N suara" per
// partai — pemilih tidak tahu berapa kursi yang akan didapat partainya bila
// pemilu ditutup sekarang. Kini tiap partai di pemilu parlemen menampilkan
// proyeksi kursinya: "±N kursi" saat pemilu masih dibuka/terjadwal, dan
// "🏛️ N kursi" saat sudah ditutup (suara final — proyeksi = hasil).
// Rumus PERSIS sama dengan alokasi kursi saat penutupan di src/tick.js
// (closeElections): kursi = round(suara/totalSuara * 60), lalu selisih
// pembulatan dikoreksi pada partai suara terbanyak supaya total tepat 60.
// Modul terpisah (bukan di app.js — ambang 10.445 baris): fungsi murni
// supaya bisa diuji langsung dari tes DOM. Urutan partai dipertahankan
// (API /api/elections sudah mengurutkan suara DESC, nama ASC) — partai
// pertama = suara terbanyak = penerima koreksi pembulatan, sama seperti
// tick.js yang mengoreksi partai terbesar.
function projectParliamentSeats(parties, totalSeats) {
  const total = Math.max(0, Number(totalSeats) || 60);
  const list = (Array.isArray(parties) ? parties : []).map((p) => ({
    id: p.id,
    name: p.name,
    tag: p.tag,
    votes: Math.max(0, Number(p.votes) || 0),
    seats: 0,
  }));
  const sumVotes = list.reduce((s, p) => s + p.votes, 0);
  if (!list.length || sumVotes <= 0) return list;
  let assigned = 0;
  for (const p of list) {
    p.seats = Math.round((p.votes / sumVotes) * total);
    assigned += p.seats;
  }
  // Koreksi pembulatan ke `total` kursi pada partai suara terbanyak
  // (elemen pertama — API mengurutkan suara DESC).
  if (assigned !== total) list[0].seats = Math.max(0, list[0].seats + (total - assigned));
  return list;
}
function electionSeatsText(parties, partyId, status) {
  const proj = projectParliamentSeats(parties);
  const row = proj.find((p) => p.id === partyId);
  if (!row) return '';
  if (status === 'closed') return ` · 🏛️ ${row.seats} kursi`;
  return ` · ±${row.seats} kursi`;
}
