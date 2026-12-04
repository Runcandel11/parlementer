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
