// Parlementer — Riwayat Voting Partai (v8.0.27, Lane 5).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): rincian suara
// per partai untuk satu UU.
// rows: [{ partyId, name, yes, abstain, no }] dari /api/parliament
// (lawPartyVotes). Fungsi murni (string HTML) supaya bisa diuji langsung
// dari tes DOM. Referensi ide: eRepublik — anggota kongres mempublikasikan
// catatan suara mereka (https://www.erepublik.com/en/article/847496);
// di Parlementer rincian ini dihitung server dari law_votes, jadi selalu
// jujur dari data nyata. Mengembalikan '' bila belum ada suara.
// Dipanggil dari app.js (halaman parlemen) — skrip ini dimuat SEBELUM
// app.min.js di index.html supaya fungsinya sudah ada saat app.js berjalan.
// Memakai global esc() dari app.js (ada saat fungsi ini dipanggil).
function renderPartyVotes(rows) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const total = rows.reduce((s, r) => s + (Number(r.yes) || 0) + (Number(r.abstain) || 0) + (Number(r.no) || 0), 0);
  if (!total) return '';
  const body = rows.map((r) => {
    const t = (Number(r.yes) || 0) + (Number(r.abstain) || 0) + (Number(r.no) || 0);
    const yesPct = t ? Math.round((Number(r.yes) || 0) / t * 100) : 0;
    return `<div class="kv"><span class="k">${esc(r.name)}</span><span class="v">Ya ${Number(r.yes) || 0} · Abstain ${Number(r.abstain) || 0} · Tidak ${Number(r.no) || 0} (${yesPct}% Ya)</span></div>`;
  }).join('');
  return `<details class="party-votes small"><summary>📊 Suara per partai (${total} suara)</summary>${body}<p class="muted small">Dikelompokkan menurut partai anggota parlemen saat ini.</p></details>`;
}
