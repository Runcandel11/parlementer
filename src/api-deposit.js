// ---------- DEPOSITO BANK + BANK PILIHAN (v7.0.24) ----------
// Deposito: simpanan berjangka di bank pilihan pemain — dana TERKUNCI sampai
// jatuh tempo (3 / 7 / 30 hari dunia), lalu pokok + bunga kembali OTOMATIS
// lewat processDueDeposits() yang dipanggil maybeTick tiap request (pola
// processDueTransfers). Tarik dini: pokok kembali, bunga HANGUS.
//
// BANK PILIHAN (tambahan pemilik 30 Nov 2026 10:26 WIB): tiap pemain punya
// SATU bank pilihan (kolom citizens.bank_code, default 'parlementer' —
// bank tengah, netral) dan saldo Rupiah + emasnya "berada" di bank itu.
//   - Transfer keluar diambil dari bank pilihan pengirim (biaya + kecepatan
//     bank itu yang berlaku — pilihan bank per transfer dihapus; lihat
//     src/api-transfer.js). Transfer masuk diterima di bank pilihan penerima.
//   - Deposito dibuat di bank pilihan pemain; suku bunga bank itu berlaku.
//   - Ganti bank (POST /api/transfer/bank): saldo PINDAH ke bank baru —
//     gratis, instan, hanya perpindahan catatan (bukan transfer antar
//     pemain, tanpa biaya admin). Deposito yang sudah berjalan TETAP di bank
//     tempat deposito itu dibuat sampai jatuh tempo (kolom deposits.bank).
//   - Di mana pun saldo ditampilkan dalam fitur bank, nama bank pilihan
//     ikut ditampilkan (mis. "Saldo: RpX · Bank Parlementer").
//
// Aturan yang disengaja:
//   - Deposito butuh kewarganegaraan (sama seperti transfer — bank butuh
//     KTP; sejalan desain KTP v7.0.22).
//   - Deposito TIDAK kena pajak penghasilan: ini simpanan uang sendiri,
//     bukan pemasukan baru — sama seperti transfer masuk (uang yang dipindah
//     sudah milikmu). Bunga deposito JUGA tidak kena pajak (bagian dari
//     pengembalian simpanan, bukan gaji/penjualan).
//   - Bunga flat per jangka (bank Parlementer = dasar): 3 hari 1%,
//     7 hari 2,5%, 30 hari 12% dari pokok. Kilat −0,5pp (bank cepat, bunga
//     paling kecil), Rakyat +0,5pp (bank lambat, bunga paling besar):
//     3 hari 0,5% / 1% / 1,5%; 7 hari 2% / 2,5% / 3%; 30 hari 11,5% / 12% /
//     12,5%. Suku bunga DIKUNCI saat deposito dibuat (tidak berubah bila
//     pemain pindah bank setelahnya).
//   - Batas: min Rp50.000 / 5 emas per deposito; maks total deposito AKTIF
//     per pemain Rp50.000.000 / 5.000 emas (per mata uang).
//   - Pencairan jatuh tempo idempotent: UPDATE status='matured' bersyarat
//     `AND status='active'` — bila dua proses tick balapan, hanya satu yang
//     mengkredit pemilik. Penarikan dini juga bersyarat status='active'.
import { sql, one, tx } from './db.js';
import { authRequired, citizenRequired, RP_PER_USD, fmtRp, publicId } from './util.js';
import { TRANSFER_BANKS } from './api-transfer.js';
import { getMyCountry, notify } from './api-civic.js';
import { DAY_MS } from './game.js';

export const DEPOSIT_TERMS = [3, 7, 30];
// Bunga flat per jangka (dasar = Bank Parlementer). Penyesuaian per bank:
// Kilat −0,5pp, Rakyat +0,5pp.
export const DEPOSIT_BASE_RATES = { 3: 0.01, 7: 0.025, 30: 0.12 };
export const DEPOSIT_RATE_ADJUST = { kilat: -0.005, parlementer: 0, rakyat: 0.005 };
export function depositRate(bankId, termDays) {
  const base = DEPOSIT_BASE_RATES[termDays];
  if (base === undefined) return null;
  return Math.max(0, base + (DEPOSIT_RATE_ADJUST[bankId] ?? 0));
}
export function bankById(id) {
  return TRANSFER_BANKS.find((b) => b.id === id) || TRANSFER_BANKS.find((b) => b.id === 'parlementer');
}
// Batas deposito (Rupiah disimpan sebagai USD — batas Rp dikonversi di sini).
export const DEPOSIT_MIN_IDR_RP = 50_000;
export const DEPOSIT_MIN_GOLD = 5;
export const DEPOSIT_MIN_IDR = DEPOSIT_MIN_IDR_RP / RP_PER_USD;
export const DEPOSIT_MAX_TOTAL_IDR_RP = 50_000_000;
export const DEPOSIT_MAX_TOTAL_GOLD = 5000;
export const DEPOSIT_MAX_TOTAL_IDR = DEPOSIT_MAX_TOTAL_IDR_RP / RP_PER_USD;

const round2 = (x) => Math.round(Number(x) * 100) / 100;
function fmtAmount(currency, amount) {
  return currency === 'idr' ? fmtRp(amount) : `${Number(amount).toLocaleString('id-ID', { maximumFractionDigits: 2 })} emas`;
}
function mapDeposit(d) {
  return {
    id: d.id, currency: d.currency, amount: d.amount, bank: d.bank,
    bankName: bankById(d.bank).name, term_days: d.term_days, rate: d.rate,
    interest: d.interest, status: d.status, created_at: d.created_at,
    mature_at: d.mature_at, closed_at: d.closed_at,
  };
}

export function registerDeposit(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Daftar bank + suku bunga deposito per jangka + bank pilihan pemain.
  app.get('/api/deposit/banks', authRequired, citizenRequired, r(async (req, res) => {
    const myBank = bankById(req.citizen.bank_code || 'parlementer');
    res.json({
      banks: TRANSFER_BANKS.map((b) => ({
        id: b.id, name: b.name, feePct: b.feePct, delayMs: b.delayMs, delayLabel: b.delayLabel,
        rates: Object.fromEntries(DEPOSIT_TERMS.map((t) => [t, depositRate(b.id, t)])),
      })),
      myBank: { id: myBank.id, name: myBank.name },
      terms: DEPOSIT_TERMS,
      limits: { minIdrRp: DEPOSIT_MIN_IDR_RP, minGold: DEPOSIT_MIN_GOLD, maxTotalIdrRp: DEPOSIT_MAX_TOTAL_IDR_RP, maxTotalGold: DEPOSIT_MAX_TOTAL_GOLD },
    });
  }));

  // Ganti bank pilihan: saldo (Rupiah + emas) PINDAH ke bank baru — gratis,
  // instan, hanya perpindahan catatan. Deposito yang sudah berjalan tetap di
  // bank asal sampai jatuh tempo.
  app.post('/api/transfer/bank', authRequired, citizenRequired, r(async (req, res) => {
    const { bank: bankId } = req.body || {};
    const bank = TRANSFER_BANKS.find((b) => b.id === bankId);
    if (!bank) return res.status(400).json({ error: 'Bank tidak dikenal.' });
    await sql('UPDATE citizens SET bank_code = ? WHERE id = ?', [bank.id, req.citizen.id]);
    res.json({ ok: true, bank: { id: bank.id, name: bank.name } });
  }));

  // Deposito saya: aktif dulu, lalu yang sudah selesai — terbaru dulu.
  app.get('/api/deposit', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(`SELECT * FROM deposits WHERE citizen_id = ? ORDER BY
      CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC LIMIT 30`, [req.citizen.id]);
    res.json({ deposits: rows.map(mapDeposit) });
  }));

  // Buat deposito: potong saldo sekarang; dana terkunci sampai jatuh tempo.
  app.post('/api/deposit', authRequired, citizenRequired, r(async (req, res) => {
    const { currency, term_days, amount } = req.body || {};
    const c = req.citizen;
    if (!['idr', 'gold'].includes(currency)) return res.status(400).json({ error: 'Mata uang tidak dikenal.' });
    const term = Number(term_days);
    if (!DEPOSIT_TERMS.includes(term)) return res.status(400).json({ error: 'Jangka waktu harus 3, 7, atau 30 hari.' });
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ error: 'Jumlah harus lebih dari 0.' });
    const min = currency === 'idr' ? DEPOSIT_MIN_IDR : DEPOSIT_MIN_GOLD;
    if (amt + 1e-9 < min) {
      return res.status(400).json({ error: `Deposito minimal ${currency === 'idr' ? fmtRp(min) : `${min} emas`}.` });
    }
    // Syarat bank: butuh kewarganegaraan (lihat header file).
    const myCountry = await getMyCountry({ one }, c);
    if (!myCountry) return res.status(400).json({ error: 'Deposito bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    // Bank pilihan pemain saat ini — suku bunga bank itu yang berlaku.
    const bank = bankById(c.bank_code || 'parlementer');
    const rate = depositRate(bank.id, term);
    const interest = round2(amt * rate);
    const col = currency === 'idr' ? 'usd' : 'gold';
    const maxTotal = currency === 'idr' ? DEPOSIT_MAX_TOTAL_IDR : DEPOSIT_MAX_TOTAL_GOLD;
    const active = await one("SELECT COALESCE(SUM(amount),0) AS s FROM deposits WHERE citizen_id = ? AND currency = ? AND status = 'active'", [c.id, currency]);
    if (Number(active?.s || 0) + amt > maxTotal + 1e-9) {
      return res.status(400).json({ error: `Batas total deposito aktif terlampaui (${currency === 'idr' ? fmtRp(maxTotal) : `${maxTotal} emas`} per mata uang).` });
    }
    const now = Date.now();
    const depId = await tx(async (t) => {
      const upd = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [amt, c.id, amt]);
      if (!upd.changes) throw Object.assign(new Error('Saldo tidak cukup untuk deposito.'), { status: 400 });
      const ins = await t.run(`INSERT INTO deposits (citizen_id, currency, amount, bank, term_days, rate, interest, status, created_at, mature_at, closed_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        [c.id, currency, amt, bank.id, term, rate, interest, 'active', now, now + term * DAY_MS, 0]);
      return ins.id;
    });
    res.json({ ok: true, id: depId, bank: { id: bank.id, name: bank.name }, term_days: term, rate, interest, mature_at: now + term * DAY_MS });
  }));

  // Tarik deposito: bila sudah jatuh tempo, pokok + bunga kembali (klaim
  // jatuh tempo); bila belum, tarik dini — pokok kembali, bunga HANGUS.
  app.post('/api/deposit/:id/withdraw', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const dep = await one('SELECT * FROM deposits WHERE id = ?', [Number(req.params.id)]);
    if (!dep) return res.status(404).json({ error: 'Deposito tidak ditemukan.' });
    if (dep.citizen_id !== c.id) return res.status(403).json({ error: 'Deposito ini bukan milikmu.' });
    if (dep.status !== 'active') return res.status(400).json({ error: 'Deposito sudah tidak aktif.' });
    const matured = Number(dep.mature_at) <= Date.now();
    const col = dep.currency === 'idr' ? 'usd' : 'gold';
    const back = round2(Number(dep.amount) + (matured ? Number(dep.interest) : 0));
    const closed = await tx(async (t) => {
      const upd = await t.run("UPDATE deposits SET status = ?, closed_at = ? WHERE id = ? AND status = 'active'",
        [matured ? 'matured' : 'withdrawn', Date.now(), dep.id]);
      if (!upd.changes) return false;
      await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [back, c.id]);
      return true;
    });
    if (!closed) return res.status(400).json({ error: 'Deposito sudah tidak aktif.' });
    res.json({
      ok: true, matured, amount: dep.amount,
      interest: matured ? dep.interest : 0, returned: back,
      message: matured
        ? `Deposito jatuh tempo — kembali ${fmtAmount(dep.currency, back)} (pokok + bunga).`
        : `Tarik dini — kembali ${fmtAmount(dep.currency, back)} (pokok saja, bunga hangus).`,
    });
  }));
}

// Cairkan deposito yang sudah jatuh tempo (dipanggil maybeTick tiap request
// — pola processDueTransfers). Idempotent: hanya baris yang masih 'active'
// yang dikreditkan; balapan antar proses aman.
export async function processDueDeposits() {
  const due = await sql("SELECT * FROM deposits WHERE status = 'active' AND mature_at <= ? ORDER BY mature_at ASC LIMIT 50", [Date.now()]);
  for (const dep of due) {
    const col = dep.currency === 'idr' ? 'usd' : 'gold';
    const total = round2(Number(dep.amount) + Number(dep.interest));
    let settled = false;
    try {
      settled = await tx(async (t) => {
        const upd = await t.run("UPDATE deposits SET status = 'matured', closed_at = ? WHERE id = ? AND status = 'active'", [Date.now(), dep.id]);
        if (!upd.changes) return false;
        await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [total, dep.citizen_id]);
        return true;
      });
    } catch (e) {
      console.error('[deposit] gagal cairkan:', dep.id, e.message);
      continue;
    }
    if (!settled) continue;
    try {
      const bank = bankById(dep.bank);
      await notify(dep.citizen_id, 'DEPOSIT', 'Deposito jatuh tempo',
        `Deposito ${fmtAmount(dep.currency, dep.amount)} di ${bank.name} (${dep.term_days} hari) jatuh tempo — kembali ${fmtAmount(dep.currency, total)} (pokok + bunga ${fmtAmount(dep.currency, dep.interest)}).`);
    } catch (e) {
      console.error('[deposit] notifikasi gagal:', dep.id, e.message);
    }
  }
}
