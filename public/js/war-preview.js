// Parlementer — modul pratinjau serangan perang (modul terpisah, v8.0.40).
// Halaman perang (#/war/:id) menampilkan perkiraan kerusakan SEBELUM pemain
// menyerang — diambil dari GET /api/wars/:id/preview (rumus yang sama persis
// dengan serangan nyata, jadi angka pratinjau = angka serangan), diperbarui
// tiap ganti senjata/tier/energi. Bila serangan belum bisa dilakukan
// (bukan di garis depan / tidak ada amunisi / energi kurang), alasannya
// ikut ditampilkan supaya pemain tahu apa yang kurang.
// Skrip klasik seperti app.js: window.WarPreview dipakai app.js (wire
// dipanggil setelah halaman perang dirender).
// Global luar yang dipakai (dari app.js, hanya dipanggil saat runtime,
// setelah semua skrip defer termuat): window.api().
window.WarPreview = {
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
      const parts = [`Perkiraan kerusakan: ${Number(d.damage || 0).toLocaleString('id-ID')}`];
      if (d.bonuses && d.bonuses.length) parts.push('(' + d.bonuses.join(', ') + ')');
      if (!d.canAttack && d.reasons && d.reasons.length) parts.push('— ' + d.reasons.join(' '));
      box.textContent = parts.join(' ');
    };
    [ammoEl, tierEl, energyEl].forEach((el) => el.addEventListener('change', refresh));
    refresh();
  },
};
