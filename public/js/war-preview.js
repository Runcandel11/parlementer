// Parlementer — modul pratinjau serangan perang (modul terpisah, v8.0.41).
// Halaman perang (#/war/:id) menampilkan perkiraan kerusakan SEBELUM pemain
// menyerang — diambil dari GET /api/wars/:id/preview (rumus yang sama persis
// dengan serangan nyata, jadi angka pratinjau = angka serangan), diperbarui
// tiap ganti senjata/tier/energi. Bila serangan belum bisa dilakukan
// (bukan di garis depan / tidak ada amunisi / energi kurang), alasannya
// ikut ditampilkan supaya pemain tahu apa yang kurang.
// v8.0.41: pratinjau juga menampilkan dampak terhadap skor perang — skor
// kini + proyeksi sesudah satu serangan sebagai Penyerang / Pembela
// (membalikkan skor / memperlebar keunggulan / masih tertinggal / seri).
// v8.0.67: pratinjau juga menampilkan berapa serangan seukuran ini yang
// dibutuhkan pihak yang tertinggal untuk membalikkan skor (catchUp dari
// API: 0 = sudah memimpin, n>=1 = butuh n serangan, null = tidak bisa).
// v8.0.69: pita skor untuk DAFTAR perang — dipakai ROUTES.war + war-world
// supaya pemain melihat sekilas siapa memimpin (tanpa membuka front):
// dua segmen (penyerang emas / pembela teal, lebar = pangsa skor) +
// label pemimpin. Skor 0 vs 0 = 50/50 + "Skor imbang".
// Skrip klasik seperti app.js: window.WarPreview dipakai app.js (wire
// dipanggil setelah halaman perang dirender).
// Global luar yang dipakai (dari app.js, hanya dipanggil saat runtime,
// setelah semua skrip defer termuat): window.api().
window.WarPreview = {
  // Pita skor dua sisi untuk kartu daftar perang (v8.0.69): segmen emas =
  // pangsa penyerang, segmen teal = pangsa pembela; label pemimpin di
  // bawahnya. Dipakai ROUTES.war + war-world; w dari GET /api/wars.
  scoreBar(w) {
    const a = Number(w.score_a) || 0;
    const d = Number(w.score_d) || 0;
    const total = a + d;
    const pctA = total ? Math.round((a / total) * 100) : 50;
    const leader = total === 0 || a === d ? 'Skor imbang'
      : a > d ? `🔥 Penyerang memimpin ${pctA}%`
      : `🛡️ Pembela memimpin ${100 - pctA}%`;
    return `<div class="war-score-bar" data-war-score="${w.id}"><i class="a" style="width:${pctA}%"></i><i class="d" style="width:${100 - pctA}%"></i></div>`
      + `<div class="kv"><span class="k">Pemimpin</span><span class="v" data-war-leader="${w.id}">${leader}</span></div>`;
  },
  wire(warId) {
    const box = document.querySelector('#attack-preview');
    const ammoEl = document.querySelector('#attack-ammo');
    const tierEl = document.querySelector('#attack-tier');
    const energyEl = document.querySelector('#attack-energy');
    if (!box || !ammoEl || !tierEl || !energyEl) return;
    let seq = 0;
    const refresh = async () => {
      const mySeq = ++seq;
      const q = new URLSearchParams({ ammo: ammoEl.value, tier: tierEl.value, energy: energyEl.value });
      let d;
      try { d = await window.api(`/api/wars/${warId}/preview?${q}`); }
      catch (e) { if (mySeq === seq) box.textContent = 'Pratinjau kerusakan tidak tersedia.'; return; }
      if (mySeq !== seq || !d || d.ok === false) return;
      const fmt = (n) => Number(n || 0).toLocaleString('id-ID');
      const verdictLabel = (p) => (p.verdict === 'membalikkan' ? 'membalikkan skor'
        : p.verdict === 'memperlebar' ? 'memperlebar keunggulan'
        : p.verdict === 'seri' ? 'seri'
        : `masih tertinggal ${fmt(p.gap)}`);
      const parts = [`Perkiraan kerusakan: ${fmt(d.damage)}`];
      if (d.bonuses && d.bonuses.length) parts.push('(' + d.bonuses.join(', ') + ')');
      if (!d.canAttack && d.reasons && d.reasons.length) parts.push('— ' + d.reasons.join(' '));
      if (d.scores && d.projected && d.projected.attacker && d.projected.defender) {
        const pa = d.projected.attacker;
        const pd = d.projected.defender;
        parts.push(`Skor kini ${fmt(d.scores.a)} vs ${fmt(d.scores.d)}. Sebagai Penyerang: ${fmt(pa.a)} vs ${fmt(pa.d)} (${verdictLabel(pa)}). Sebagai Pembela: ${fmt(pd.a)} vs ${fmt(pd.d)} (${verdictLabel(pd)}).`);
        if (d.catchUp) {
          if (Number(d.catchUp.attacker) > 0) parts.push(`Butuh ${fmt(d.catchUp.attacker)} serangan seperti ini agar Penyerang membalikkan skor.`);
          if (Number(d.catchUp.defender) > 0) parts.push(`Butuh ${fmt(d.catchUp.defender)} serangan seperti ini agar Pembela membalikkan skor.`);
        }
      }
      box.textContent = parts.join(' ');
    };
    [ammoEl, tierEl, energyEl].forEach((el) => el.addEventListener('change', refresh));
    refresh();
  },
};
