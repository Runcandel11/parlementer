// Parlementer — label regenerasi energi (v8.0.21, Lane 3).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): laju regen dari
// /api/me (c.regenPerMin — 2 tanpa RS, 2,2 dengan RS Lapangan aktif,
// v6.0.32; bukan lagi angka 2 yang di-hardcode seperti v5.7.25).
// Estimasi menit sampai penuh = ceil((cap − energi) / laju); null bila
// sudah penuh. Murni tampilan. Dipanggil dari app.js (renderHUD,
// showEnergyPopover, ROUTES.dashboard) — skrip ini dimuat SEBELUM
// app.min.js di index.html supaya fungsinya sudah ada saat app.js berjalan.
// Dihidupkan kembali dari v5.7.25 pasca-reset 15 lane 5 Des 00:05 WIB.
function energyMinutesToFull(energy, cap, rate) {
  if (energy >= cap) return null;
  const r = rate > 0 ? rate : 2;
  return Math.ceil((cap - energy) / r);
}
function energyRegenLabel(c) {
  const cap = c.energyCap || 100;
  if (c.energy >= cap) return t('dash.energy.full');
  const rate = c.regenPerMin || 2;
  return t('dash.energy.regen', { r: String(rate).replace('.', ','), m: energyMinutesToFull(c.energy, cap, rate) });
}

// Jejak energi terakhir untuk toast "Energi penuh!" — SEKALI per siklus
// pengisian (dipindah dari app.js saat rebase v8.0.22 — ambang 10.445
// baris): null = belum ada pembacaan.
let _lastEnergy = null;
let _lastEnergyCap = null;
// Perbarui HUD energi: tooltip bilah + toast SEKALI saat mencapai penuh
// selagi dashboard terbuka + label regen di blok ENERGI. Dipanggil dari
// renderHUD di app.js tiap refresh. Toast hanya pada transisi belum-penuh
// → penuh (muat pertama dengan energi penuh BUKAN transisi); setelah penuh,
// refresh berikutnya tidak men-toast lagi sampai energi terpakai lalu penuh
// kembali. Dashboard terbuka = hash kosong / #/dashboard.
function updateEnergyHud(c) {
  const cap = c.energyCap || 100;
  const energyNum = document.querySelector('#energy-num');
  if (energyNum) energyNum.title = energyRegenLabel(c);
  const wasFull = _lastEnergy !== null && _lastEnergy >= (_lastEnergyCap || 100);
  const slug = (location.hash || '').replace(/^#\/?/, '').split('/')[0] || 'dashboard';
  if (_lastEnergy !== null && !wasFull && c.energy >= cap && slug === 'dashboard') toast('\u26a1 Energi penuh!');
  _lastEnergy = c.energy; _lastEnergyCap = cap;
  const regenLabel = document.querySelector('.energy-regen-label');
  if (regenLabel) regenLabel.textContent = energyRegenLabel(c);
}
