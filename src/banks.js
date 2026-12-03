// ---------- BANK BERSAMA (v7.0.72, paket bank v2) ----------
// Modul kecil tanpa ketergantungan ke api-*.js — supaya api-transfer.js
// dan api-deposit.js bisa me-resolve bank PEMAIN tanpa import siklus
// (api-bank.js mengimpor TRANSFER_BANKS; bila api-transfer.js mengimpor
// resolveBank dari api-bank.js, terbentuk siklus api-bank ↔ api-transfer).
// TRANSFER_BANKS + SYSTEM_LOAN_RATES pindah ke sini dari api-transfer.js
// / api-bank.js (isinya tidak berubah); api-transfer.js mengekspor ulang
// TRANSFER_BANKS untuk importir lama.
import { one } from './db.js';

export const TRANSFER_BANKS = [
  { id: 'kilat', name: 'Bank Kilat Nusantara', feePct: 0.05, delayMs: 0, delayLabel: 'Instan' },
  { id: 'parlementer', name: 'Bank Parlementer', feePct: 0.02, delayMs: 3600_000, delayLabel: '1 jam' },
  { id: 'rakyat', name: 'Bank Rakyat Bersatu', feePct: 0.005, delayMs: 6 * 3600_000, delayLabel: '6 jam' },
];
// Bunga pinjaman bank sistem: flat per jangka (7 / 14 / 30 hari dunia).
export const SYSTEM_LOAN_RATES = {
  kilat: { 7: 0.03, 14: 0.05, 30: 0.08 },
  parlementer: { 7: 0.02, 14: 0.035, 30: 0.05 },
  rakyat: { 7: 0.01, 14: 0.02, 30: 0.03 },
};

export function playerBankCode(id) { return `pb_${id}`; }
function isPlayerBankCode(code) { return typeof code === 'string' && /^pb_\d+$/.test(code); }

// Cari bank dari kodenya: sistem (TRANSFER_BANKS) atau pemain (tabel).
// Mengembalikan null bila kode tidak dikenal. Dipakai transfer, deposito,
// pinjaman, dan daftar bank — JANGAN fallback diam-diam ke Parlementer
// untuk kode bank pemain (pelajaran v7.0.72: fallback itu yang membuat
// radio BANK PILIHANMU menampilkan Parlementer padahal bank pilihan
// pemain adalah bank pemain).
export async function resolveBank(code) {
  const sys = TRANSFER_BANKS.find((b) => b.id === code);
  if (sys) return { code: sys.id, name: sys.name, kind: 'system', owner_id: null, savings_rate: null, loan_rate: SYSTEM_LOAN_RATES[sys.id][30] };
  if (!isPlayerBankCode(code)) return null;
  const row = await one('SELECT * FROM player_banks WHERE code = ?', [code]);
  if (!row) return null;
  return { code: row.code, name: row.name, kind: 'player', owner_id: row.owner_id, savings_rate: Number(row.savings_rate), loan_rate: Number(row.loan_rate), id: row.id };
}
