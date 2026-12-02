// Parlementer — logika transfer v7.0.72 (paket bank v2).
// Dipisah dari app.js (aturan app.js dibekukan 1 Des 2026): hitung fee
// transfer antar rekening + biaya kecepatan + cari tier kecepatan.
// Dipakai ROUTES.transfer di public/js/app.js (wiring minimal).
// Memakai global klasik bersama seperti modul bank-menu.js.
// Model v7.0.72: pengirim memilih kecepatan per transfer (tier instan 5% /
// 1 jam 2% / 6 jam 0,5%); fee antar rekening flat 1% dibayar pengirim dan
// masuk ke bank; biaya kecepatan DITANGGUNG BANK (bukan pengirim).
const BankTransfer = (() => {
  const ACCOUNT_FEE_PCT = 0.01; // selaras TRANSFER_ACCOUNT_FEE_PCT server
  function tierById(tiers, id) {
    const list = Array.isArray(tiers) ? tiers : [];
    return list.find((x) => x.id === id) || list.find((x) => x.id === 'parlementer') || list[0] || null;
  }
  function accountFee(amount) {
    return Math.round(Number(amount || 0) * ACCOUNT_FEE_PCT * 100) / 100;
  }
  function speedFee(tier, amount) {
    return Math.round(Number(amount || 0) * Number(tier?.feePct || 0) * 100) / 100;
  }
  function calc(amount, tier) {
    const fee = accountFee(amount);
    const sFee = speedFee(tier, amount);
    return { fee, speedFee: sFee, total: Math.round((Number(amount || 0) + fee) * 100) / 100 };
  }
  return { ACCOUNT_FEE_PCT, tierById, accountFee, speedFee, calc };
})();
