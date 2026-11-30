// ---------- BANK PEMAIN + PINJAMAN (v7.0.25) ----------
// Pemain Level 10+ bisa mendirikan bank sendiri; pemain lain bisa memilih
// bank itu sebagai bank pilihan + menabung di sana. Pemilik bank mengatur
// bunga tabungan + bunga pinjaman sendiri dan untung dari selisihnya
// (spread): bunga pinjaman yang dibayar peminjam masuk ke pemilik bank,
// bunga tabungan dibayar pemilik bank ke penabung.
//
// MODEL BANK PILIHAN (titik integrasi — baca sebelum merge):
//   - citizens.bank_code TEXT DEFAULT 'parlementer' (skema 56): bank
//     pilihan pemain. Nilai: 'kilat' | 'parlementer' | 'rakyat' (bank
//     sistem, dari TRANSFER_BANKS) atau 'pb_<id>' (bank pemain, id =
//     player_banks.id). Saldo (kolom usd/gold) TIDAK pindah tabel — yang
//     pindah hanya atribusi bank_code (gratis, instan). Branch
//     deposito-bank menambahkan kolom bank_code yang SAMA (nama + makna +
//     default identik) — saat merge, migrasi ini tinggal digabung, bukan
//     kolom kedua. Deposito (branch lain) tetap di bank asal sampai jatuh
//     tempo; pindah bank pilihan tidak memindahkan deposito.
//   - Total simpanan bank = SUM saldo warga yang bank_code-nya bank itu.
//     Bank TIDAK BOLEH meminjamkan melebihi total simpanan (per mata uang).
//
// BUNGA (flat per jangka, bukan per tahun — 1 hari dunia = 24 jam nyata):
//   - Bank sistem (tetap): Kilat 7h 3% / 14h 5% / 30h 8%; Parlementer
//     2% / 3,5% / 5%; Rakyat 1% / 2% / 3%.
//   - Bank pemain: pemilik mengatur SATU bunga pinjaman per 30 hari
//     (0–30%) + SATU bunga tabungan per 30 hari (0–5%). Jangka 7/14 hari
//     = bunga 30 hari × jangka/30. Perubahan bunga hanya berlaku untuk
//     pinjaman/tabungan BARU; yang sudah berjalan pakai bunga saat dibuat.
//   - Bunga tabungan HANYA di bank pemain (bank sistem tidak memberi bunga
//     saldo biasa — itu ranah deposito berjangka, branch lain). Diakru
//     harian lewat processBankDaily: penabung dapat saldo × (bunga/30)
//     per hari dunia, dibayar DARI saldo pemilik bank; bila saldo pemilik
//     tidak cukup, bunga hari itu hangus (tidak terutang). Pemilik tidak
//     mendapat bunga dari saldonya sendiri di banknya.
//   - Pelunasan sekaligus di jatuh tempo (pokok + bunga penuh; bayar lebih
//     awal tetap bunga penuh — sederhana, terdokumentasi). Telat = denda
//     +1% dari (pokok+bunga) per hari dunia telat, maks +30%; peminjam yang
//     telat DIBLOKIR dari pinjaman baru sampai lunas; pemilik bank
//     diberitahu sekali saat pinjaman jadi telat.
//
// LIMIT PINJAMAN (per pemain, pokok yang masih berjalan, per mata uang):
//   - Maks = 10× KEKAYAAN pemain (perintah pemilik 30 Nov 2026 12:12 WIB:
//     "limit pinjaman itu 10× kekayaan pemain") — menggantikan aturan lama
//     level-based (Rupiah level × Rp500.000, emas level × 5).
//   - KEKAYAAN = total kekayaan LIKUID = saldo Rupiah + emas × kurs tengah
//     FX (goldFxMidRate; bila belum ada penawaran FX, kurs acuan MINT_RATE
//     = 10 USD/emas = Rp183.000/emas — sama nilainya dengan
//     GOLD_FX_FALLBACK_RATE_USD di branch pajak-kendaraan). Game BELUM
//     punya konsep kekayaan/net worth sebelum ini (grep 'kekayaan' hanya
//     menemukan teks flavor sensus) — jadi definisi ini baru di sini:
//     likuid saja; TIDAK termasuk saham, perusahaan, atau barang inventaris.
//   - Limit dihitung PER MATA UANG pinjaman: Rupiah = 10 × kekayaan (USD);
//     emas = 10 × kekayaan (USD) ÷ kurs (USD/emas). Kekayaan 0 → limit 0
//     (tidak bisa pinjam sama sekali). Minimum pinjam Rp100.000 / 1 emas.
//     Tanpa agunan.
//   - Bunga pinjaman bank pemain masuk ke saldo pemilik bank; bunga bank
//     sistem masuk ke kas negara peminjam (treasury_tx 'bunga_pinjaman');
//     tanpa negara (tak mungkin — pinjam butuh kewarganegaraan) = hangus.
//   - Pokok pinjaman TIDAK kena pajak penghasilan (utang, bukan pemasukan
//     — sama seperti transfer masuk); bunga yang diterima pemilik bank
//     JUGA tidak dipajak (pendapatan bank dicatat, bukan gaji/penjualan).
//   - Syarat memakai bank (pilih bank / dirikan / pinjam): HARUS
//     berkewarganegaraan — sejalan dengan transfer + desain KTP.
import { sql, one, run, tx } from './db.js';
import { authRequired, citizenRequired, RP_PER_USD, fmtRp, publicId } from './util.js';
import { getMyCountry, notify, goldFxMidRate } from './api-civic.js';
import { TRANSFER_BANKS } from './api-transfer.js';
import { DAY_MS, MINT_RATE } from './game.js';

export const BANK_FOUND_FEE_GOLD = 500; // biaya pendirian bank pemain (emas) — perusahaan biasa 100 emas, bank lebih mahal
export const BANK_MIN_LEVEL = 10;
export const BANK_SAVINGS_RATE_MIN = 0;
export const BANK_SAVINGS_RATE_MAX = 0.05; // 5% per 30 hari dunia
export const BANK_LOAN_RATE_MIN = 0;
export const BANK_LOAN_RATE_MAX = 0.30; // 30% per 30 hari dunia
export const BANK_DEFAULT_SAVINGS_RATE = 0.01; // 1% / 30 hari
export const BANK_DEFAULT_LOAN_RATE = 0.08; // 8% / 30 hari
// Bunga pinjaman bank sistem: flat per jangka (7 / 14 / 30 hari dunia).
export const SYSTEM_LOAN_RATES = {
  kilat: { 7: 0.03, 14: 0.05, 30: 0.08 },
  parlementer: { 7: 0.02, 14: 0.035, 30: 0.05 },
  rakyat: { 7: 0.01, 14: 0.02, 30: 0.03 },
};
export const LOAN_TERMS_DAYS = [7, 14, 30];
export const LOAN_MIN_IDR_RP = 100_000;
export const LOAN_MIN_GOLD = 1;
export const LOAN_LIMIT_WEALTH_MULT = 10; // maks pinjam = 10× kekayaan pemain
export const LOAN_LATE_PENALTY_PER_DAY = 0.01; // +1% per hari telat
export const LOAN_LATE_PENALTY_CAP = 0.30; // maks +30%
export const LOAN_MIN_IDR = LOAN_MIN_IDR_RP / RP_PER_USD;

// Kekayaan likuid pemain (USD) + limit pinjaman per mata uang.
// wealthUsd = saldo Rupiah (kolom usd) + emas × kurs tengah FX
// (goldFxMidRate; tanpa penawaran FX → MINT_RATE = 10 USD/emas).
// limit: Rupiah = 10 × wealthUsd; emas = 10 × wealthUsd ÷ kurs.
// Kekayaan 0 → limit 0. Dipakai endpoint POST /api/bank/loan.
export async function loanLimit(citizen, currency) {
  const mid = await goldFxMidRate(null);
  const rate = mid ?? MINT_RATE;
  const wealthUsd = Number(citizen.usd || 0) + Number(citizen.gold || 0) * rate;
  const limit = currency === 'idr'
    ? LOAN_LIMIT_WEALTH_MULT * wealthUsd
    : (LOAN_LIMIT_WEALTH_MULT * wealthUsd) / rate;
  return { limit, wealthUsd, rate };
}

const round2 = (x) => Math.round(Number(x) * 100) / 100;
const round4 = (x) => Math.round(Number(x) * 10000) / 10000;
const colOf = (currency) => (currency === 'idr' ? 'usd' : 'gold');
const fmtAmount = (currency, amount) => (currency === 'idr' ? fmtRp(amount) : `${Number(amount).toLocaleString('id-ID', { maximumFractionDigits: 2 })} emas`);

export function playerBankCode(id) { return `pb_${id}`; }
function isPlayerBankCode(code) { return typeof code === 'string' && /^pb_\d+$/.test(code); }

// Bunga pinjaman per jangka untuk satu bank (sistem = tabel tetap,
// pemain = bunga 30 hari pemilik × jangka/30).
export function loanRatesForBank(bank) {
  if (bank.kind === 'system') return { ...SYSTEM_LOAN_RATES[bank.code] };
  const r30 = Number(bank.loan_rate) || 0;
  return { 7: round4(r30 * 7 / 30), 14: round4(r30 * 14 / 30), 30: round4(r30) };
}

// Cari bank dari kodenya: sistem (TRANSFER_BANKS) atau pemain (tabel).
// Mengembalikan null bila kode tidak dikenal.
export async function resolveBank(code) {
  const sys = TRANSFER_BANKS.find((b) => b.id === code);
  if (sys) return { code: sys.id, name: sys.name, kind: 'system', owner_id: null, savings_rate: null, loan_rate: SYSTEM_LOAN_RATES[sys.id][30] };
  if (!isPlayerBankCode(code)) return null;
  const row = await one('SELECT * FROM player_banks WHERE code = ?', [code]);
  if (!row) return null;
  return { code: row.code, name: row.name, kind: 'player', owner_id: row.owner_id, savings_rate: Number(row.savings_rate), loan_rate: Number(row.loan_rate), id: row.id };
}

// Total simpanan di satu bank (per mata uang) = SUM saldo warga yang
// bank_code-nya bank itu. Dipakai sebagai pagu pinjaman bank.
async function bankDeposits(code, currency) {
  const col = colOf(currency);
  const row = await one(`SELECT COALESCE(SUM(${col}),0) AS s FROM citizens WHERE bank_code = ?`, [code]);
  return Number(row?.s || 0);
}

// Total pokok pinjaman yang masih berjalan di satu bank (per mata uang).
async function bankOutstanding(code, currency) {
  const row = await one(`SELECT COALESCE(SUM(principal),0) AS s FROM bank_loans WHERE bank_code = ? AND currency = ? AND status IN ('active','overdue')`, [code, currency]);
  return Number(row?.s || 0);
}

// Total pokok pinjaman yang masih berjalan milik satu pemain (per mata uang).
async function playerOutstanding(citizenId, currency) {
  const row = await one(`SELECT COALESCE(SUM(principal),0) AS s FROM bank_loans WHERE borrower_id = ? AND currency = ? AND status IN ('active','overdue')`, [citizenId, currency]);
  return Number(row?.s || 0);
}

async function hasOverdueLoan(citizenId) {
  const row = await one(`SELECT 1 AS x FROM bank_loans WHERE borrower_id = ? AND status = 'overdue' LIMIT 1`, [citizenId]);
  return !!row;
}

// Jumlah yang harus dibayar untuk satu pinjaman pada saat `now`:
// pokok + bunga + denda telat (bila lewat jatuh tempo).
export function loanAmountDue(loan, now = Date.now()) {
  const base = Number(loan.principal) + Number(loan.interest);
  if (Number(loan.due_at) >= now) return { total: round2(base), principal: Number(loan.principal), interest: Number(loan.interest), penalty: 0, daysLate: 0 };
  const daysLate = Math.floor((now - Number(loan.due_at)) / DAY_MS) + 1;
  const penalty = round2(base * Math.min(LOAN_LATE_PENALTY_CAP, daysLate * LOAN_LATE_PENALTY_PER_DAY));
  return { total: round2(base + penalty), principal: Number(loan.principal), interest: Number(loan.interest), penalty, daysLate };
}

function loanPublic(x) {
  return {
    id: x.id, borrower_id: x.borrower_id, borrower_name: x.borrower_name, borrower_plId: x.borrower_plId,
    bank_code: x.bank_code, bank_name: x.bank_name, currency: x.currency, principal: x.principal,
    rate: x.rate, interest: x.interest, term_days: x.term_days, status: x.status,
    created_at: x.created_at, due_at: x.due_at, repaid_at: x.repaid_at,
  };
}

export function registerBank(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Daftar semua bank (sistem + pemain) + bank pilihan saya.
  app.get('/api/bank/list', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen;
    const rows = await sql(`SELECT pb.*, u.username AS owner_name FROM player_banks pb
      JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = pb.owner_id) ORDER BY pb.created_at ASC`);
    const banks = [];
    for (const sys of TRANSFER_BANKS) {
      const bank = { code: sys.id, name: sys.name, kind: 'system', owner_name: null, savings_rate: null, loan_rate: SYSTEM_LOAN_RATES[sys.id][30] };
      bank.loan_rates = loanRatesForBank(bank);
      bank.depositors = Number((await one('SELECT COUNT(*) AS n FROM citizens WHERE bank_code = ?', [sys.id]))?.n || 0);
      bank.deposits_idr = round2(await bankDeposits(sys.id, 'idr'));
      bank.deposits_gold = round2(await bankDeposits(sys.id, 'gold'));
      banks.push(bank);
    }
    for (const row of rows) {
      const bank = {
        code: row.code, name: row.name, kind: 'player', owner_name: row.owner_name,
        owner_id: row.owner_id, savings_rate: Number(row.savings_rate), loan_rate: Number(row.loan_rate),
        interest_earned_idr: Number(row.interest_earned_idr || 0), interest_earned_gold: Number(row.interest_earned_gold || 0),
        interest_paid_idr: Number(row.interest_paid_idr || 0), interest_paid_gold: Number(row.interest_paid_gold || 0),
      };
      bank.loan_rates = loanRatesForBank(bank);
      bank.depositors = Number((await one('SELECT COUNT(*) AS n FROM citizens WHERE bank_code = ?', [row.code]))?.n || 0);
      bank.deposits_idr = round2(await bankDeposits(row.code, 'idr'));
      bank.deposits_gold = round2(await bankDeposits(row.code, 'gold'));
      banks.push(bank);
    }
    res.json({ myBank: me.bank_code || 'parlementer', banks });
  }));

  // Pilih bank (bank pilihan — saldo ikut pindah atribusi, gratis instan).
  app.post('/api/bank/choose', authRequired, citizenRequired, r(async (req, res) => {
    const { bank_code } = req.body || {};
    const bank = await resolveBank(bank_code);
    if (!bank) return res.status(400).json({ error: 'Bank tidak dikenal.' });
    const myCountry = await getMyCountry({ one }, req.citizen);
    if (!myCountry) return res.status(400).json({ error: 'Memilih bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    await sql('UPDATE citizens SET bank_code = ? WHERE id = ?', [bank.code, req.citizen.id]);
    res.json({ ok: true, bank_code: bank.code, bank_name: bank.name });
  }));

  // Dirikan bank pemain (Level 10+, biaya 500 emas, nama unik, max 1).
  app.post('/api/bank/found', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const { name, savings_rate, loan_rate } = req.body || {};
    if (Number(c.level || 0) < BANK_MIN_LEVEL) return res.status(400).json({ error: `Mendirikan bank butuh Level ${BANK_MIN_LEVEL} (levelmu ${c.level}).` });
    const myCountry = await getMyCountry({ one }, c);
    if (!myCountry) return res.status(400).json({ error: 'Mendirikan bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    const cleanName = String(name || '').trim();
    if (!/^[\p{L}\p{N} .&'’\-]{3,30}$/u.test(cleanName)) return res.status(400).json({ error: 'Nama bank 3–30 karakter (huruf, angka, spasi, . & \' -).' });
    if (TRANSFER_BANKS.some((b) => b.name.toLowerCase() === cleanName.toLowerCase())) {
      return res.status(400).json({ error: 'Nama itu sudah dipakai bank sistem.' });
    }
    const sRate = savings_rate === undefined ? BANK_DEFAULT_SAVINGS_RATE : Number(savings_rate);
    const lRate = loan_rate === undefined ? BANK_DEFAULT_LOAN_RATE : Number(loan_rate);
    if (!Number.isFinite(sRate) || sRate < BANK_SAVINGS_RATE_MIN || sRate > BANK_SAVINGS_RATE_MAX) {
      return res.status(400).json({ error: `Bunga tabungan 0–${BANK_SAVINGS_RATE_MAX * 100}% per 30 hari.` });
    }
    if (!Number.isFinite(lRate) || lRate < BANK_LOAN_RATE_MIN || lRate > BANK_LOAN_RATE_MAX) {
      return res.status(400).json({ error: `Bunga pinjaman 0–${BANK_LOAN_RATE_MAX * 100}% per 30 hari.` });
    }
    const dup = await one('SELECT 1 AS x FROM player_banks WHERE LOWER(name) = LOWER(?) LIMIT 1', [cleanName]);
    if (dup) return res.status(400).json({ error: 'Nama bank sudah dipakai pemain lain.' });
    const owned = await one('SELECT 1 AS x FROM player_banks WHERE owner_id = ? LIMIT 1', [c.id]);
    if (owned) return res.status(400).json({ error: 'Kamu sudah punya bank — satu pemain max 1 bank.' });
    const now = Date.now();
    let code;
    try {
      code = await tx(async (t) => {
        const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [BANK_FOUND_FEE_GOLD, c.id, BANK_FOUND_FEE_GOLD]);
        if (!upd.changes) throw Object.assign(new Error(`Saldo emas tidak cukup — biaya pendirian ${BANK_FOUND_FEE_GOLD} emas.`), { status: 400 });
        const ins = await t.run(`INSERT INTO player_banks (owner_id, code, name, savings_rate, loan_rate, created_at)
          VALUES (?,?,?,?,?,?) RETURNING id`, [c.id, 'tmp', cleanName, sRate, lRate, now]);
        const newCode = playerBankCode(ins.id);
        await t.run('UPDATE player_banks SET code = ? WHERE id = ?', [newCode, ins.id]);
        await t.run('UPDATE citizens SET bank_code = ? WHERE id = ?', [newCode, c.id]);
        return newCode;
      });
    } catch (e) {
      if (e.status === 400) return res.status(400).json({ error: e.message });
      throw e;
    }
    await notify(c.id, 'BANK', 'Bankmu didirikan', `Bank ${cleanName} resmi berdiri! Biaya ${BANK_FOUND_FEE_GOLD} emas. Atur bunga dan sambut penabung di #/transfer.`);
    res.json({ ok: true, code, name: cleanName, savings_rate: sRate, loan_rate: lRate, fee_gold: BANK_FOUND_FEE_GOLD });
  }));

  // Ubah bunga bank sendiri (berlaku untuk pinjaman/tabungan baru saja).
  app.post('/api/bank/rates', authRequired, citizenRequired, r(async (req, res) => {
    const { savings_rate, loan_rate } = req.body || {};
    const sRate = Number(savings_rate);
    const lRate = Number(loan_rate);
    if (!Number.isFinite(sRate) || sRate < BANK_SAVINGS_RATE_MIN || sRate > BANK_SAVINGS_RATE_MAX) {
      return res.status(400).json({ error: `Bunga tabungan 0–${BANK_SAVINGS_RATE_MAX * 100}% per 30 hari.` });
    }
    if (!Number.isFinite(lRate) || lRate < BANK_LOAN_RATE_MIN || lRate > BANK_LOAN_RATE_MAX) {
      return res.status(400).json({ error: `Bunga pinjaman 0–${BANK_LOAN_RATE_MAX * 100}% per 30 hari.` });
    }
    const upd = await run('UPDATE player_banks SET savings_rate = ?, loan_rate = ? WHERE owner_id = ?', [sRate, lRate, req.citizen.id]);
    if (!upd.changes) return res.status(404).json({ error: 'Kamu belum punya bank.' });
    res.json({ ok: true, savings_rate: sRate, loan_rate: lRate });
  }));

  // Panel pemilik bank: info bank + daftar penabung + pinjaman di bankku.
  app.get('/api/bank/mine', authRequired, citizenRequired, r(async (req, res) => {
    const bank = await one('SELECT * FROM player_banks WHERE owner_id = ?', [req.citizen.id]);
    if (!bank) return res.status(404).json({ error: 'Kamu belum punya bank.' });
    const depositors = await sql(`SELECT c.id, c.usd, c.gold, c.bank_code, u.username FROM citizens c
      JOIN users u ON u.id = c.user_id WHERE c.bank_code = ? ORDER BY c.usd DESC LIMIT 50`, [bank.code]);
    const loans = await sql(`SELECT bl.*, u.username AS borrower_name FROM bank_loans bl
      JOIN citizens c ON c.id = bl.borrower_id JOIN users u ON u.id = c.user_id
      WHERE bl.bank_code = ? ORDER BY bl.created_at DESC LIMIT 50`, [bank.code]);
    res.json({
      bank: {
        code: bank.code, name: bank.name, savings_rate: Number(bank.savings_rate), loan_rate: Number(bank.loan_rate),
        interest_earned_idr: Number(bank.interest_earned_idr || 0), interest_earned_gold: Number(bank.interest_earned_gold || 0),
        interest_paid_idr: Number(bank.interest_paid_idr || 0), interest_paid_gold: Number(bank.interest_paid_gold || 0),
        created_at: bank.created_at,
      },
      depositors: depositors.map((d) => ({ id: d.id, username: d.username, plId: publicId(d.id), usd: d.usd, gold: d.gold })),
      deposits_idr: round2(depositors.reduce((a, d) => a + Number(d.usd || 0), 0)),
      deposits_gold: round2(depositors.reduce((a, d) => a + Number(d.gold || 0), 0)),
      loans: loans.map((x) => loanPublic({ ...x, borrower_plId: publicId(x.borrower_id), bank_name: bank.name })),
    });
  }));

  // Pinjam dari bank mana saja (sistem atau pemain).
  app.post('/api/bank/loan', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const { bank_code, currency, amount, term_days } = req.body || {};
    if (!['idr', 'gold'].includes(currency)) return res.status(400).json({ error: 'Mata uang tidak dikenal.' });
    const term = Number(term_days);
    if (!LOAN_TERMS_DAYS.includes(term)) return res.status(400).json({ error: 'Jangka waktu pinjaman: 7, 14, atau 30 hari dunia.' });
    const bank = await resolveBank(bank_code);
    if (!bank) return res.status(400).json({ error: 'Bank tidak dikenal.' });
    const amt = Number(amount);
    const minAmt = currency === 'idr' ? LOAN_MIN_IDR : LOAN_MIN_GOLD;
    if (!Number.isFinite(amt) || amt < minAmt) {
      return res.status(400).json({ error: `Jumlah pinjaman minimal ${currency === 'idr' ? fmtRp(LOAN_MIN_IDR_RP) : `${LOAN_MIN_GOLD} emas`}.` });
    }
    const myCountry = await getMyCountry({ one }, c);
    if (!myCountry) return res.status(400).json({ error: 'Pinjaman bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    if (await hasOverdueLoan(c.id)) {
      return res.status(400).json({ error: 'Kamu punya pinjaman telat — lunasi dulu sebelum pinjam lagi.' });
    }
    const { limit, wealthUsd, rate: fxRate } = await loanLimit(c, currency);
    const outstanding = await playerOutstanding(c.id, currency);
    if (outstanding + amt > limit + 1e-9) {
      return res.status(400).json({ error: `Batas pinjamanmu ${fmtAmount(currency, limit)} (10× kekayaanmu ${fmtRp(wealthUsd)} — saldo + emas × kurs ${fxRate} USD/emas) — yang masih berjalan ${fmtAmount(currency, outstanding)}.` });
    }
    const bankCap = await bankDeposits(bank.code, currency);
    const bankOut = await bankOutstanding(bank.code, currency);
    if (bankOut + amt > bankCap + 1e-9) {
      return res.status(400).json({ error: `Bank ${bank.name} hanya bisa meminjamkan sampai total simpanannya (${fmtAmount(currency, bankCap)}; sudah dipinjamkan ${fmtAmount(currency, bankOut)}).` });
    }
    const rate = loanRatesForBank(bank)[term];
    const interest = round2(amt * rate);
    const now = Date.now();
    const dueAt = now + term * DAY_MS;
    const col = colOf(currency);
    const loanId = await tx(async (t) => {
      await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [amt, c.id]);
      const ins = await t.run(`INSERT INTO bank_loans (borrower_id, bank_code, currency, principal, rate, interest, term_days, status, created_at, due_at, repaid_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        [c.id, bank.code, currency, round2(amt), rate, interest, term, 'active', now, dueAt, 0]);
      return ins.id;
    });
    res.json({ ok: true, id: loanId, bank_name: bank.name, principal: round2(amt), rate, interest, due_at: dueAt, total_due: round2(amt + interest) });
  }));

  // Lunasi pinjaman (pokok + bunga + denda bila telat).
  app.post('/api/bank/loan/:id/repay', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const loanId = Number(req.params.id);
    const loan = await one('SELECT * FROM bank_loans WHERE id = ?', [loanId]);
    if (!loan) return res.status(404).json({ error: 'Pinjaman tidak ditemukan.' });
    if (loan.borrower_id !== c.id) return res.status(403).json({ error: 'Ini bukan pinjamanmu.' });
    if (loan.status === 'repaid') return res.status(400).json({ error: 'Pinjaman ini sudah lunas.' });
    const now = Date.now();
    const due = loanAmountDue(loan, now);
    const col = colOf(loan.currency);
    const bank = await resolveBank(loan.bank_code);
    const myCountry = await getMyCountry({ one }, c);
    try {
      await tx(async (t) => {
        const upd = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [due.total, c.id, due.total]);
        if (!upd.changes) throw Object.assign(new Error(`Saldo tidak cukup — butuh ${fmtAmount(loan.currency, due.total)} untuk melunasi.`), { status: 400 });
        const done = await t.run("UPDATE bank_loans SET status = 'repaid', repaid_at = ? WHERE id = ? AND status IN ('active','overdue')", [now, loan.id]);
        if (!done.changes) throw Object.assign(new Error('Pinjaman sudah dilunasi (balapan).'), { status: 400 });
        const gain = round2(due.interest + due.penalty);
        if (gain > 0) {
          if (bank?.kind === 'player') {
            await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [gain, bank.owner_id]);
            await t.run(`UPDATE player_banks SET ${loan.currency === 'idr' ? 'interest_earned_idr' : 'interest_earned_gold'} = ${loan.currency === 'idr' ? 'interest_earned_idr' : 'interest_earned_gold'} + ? WHERE code = ?`, [gain, loan.bank_code]);
          } else if (myCountry) {
            const tcol = loan.currency === 'idr' ? 'treasury_usd' : 'treasury';
            await t.run(`UPDATE country SET ${tcol} = ${tcol} + ? WHERE id = ?`, [gain, myCountry.id]);
            await t.run("INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id",
              ['bunga_pinjaman', loan.currency === 'idr' ? 'usd' : 'gold', gain, `Bunga pinjaman ${c.username || ''} (${bank?.name || loan.bank_code})`, myCountry.id, now]);
          }
        }
      });
    } catch (e) {
      if (e.status === 400) return res.status(400).json({ error: e.message });
      throw e;
    }
    if (bank?.kind === 'player') {
      try {
        await notify(bank.owner_id, 'BANK', 'Pinjaman dilunasi', `${c.username || 'Seorang warga'} melunasi pinjaman ${fmtAmount(loan.currency, loan.principal)} di ${bank.name} — bunga ${fmtAmount(loan.currency, round2(due.interest + due.penalty))} masuk ke saldomu.`);
      } catch {}
    }
    res.json({ ok: true, paid: due.total, principal: due.principal, interest: due.interest, penalty: due.penalty });
  }));

  // Riwayat pinjamanku + status blokir (punya pinjaman telat?).
  app.get('/api/bank/loans', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen;
    const rows = await sql(`SELECT bl.*, u.username AS borrower_name FROM bank_loans bl
      JOIN citizens c ON c.id = bl.borrower_id JOIN users u ON u.id = c.user_id
      WHERE bl.borrower_id = ? ORDER BY bl.created_at DESC LIMIT 30`, [me.id]);
    const bankNames = {};
    for (const x of rows) {
      if (!bankNames[x.bank_code]) {
        const b = await resolveBank(x.bank_code);
        bankNames[x.bank_code] = b ? b.name : x.bank_code;
      }
    }
    const blocked = await hasOverdueLoan(me.id);
    res.json({
      blocked,
      loans: rows.map((x) => {
        const d = loanAmountDue(x);
        return { ...loanPublic({ ...x, borrower_plId: publicId(x.borrower_id), bank_name: bankNames[x.bank_code] }), amount_due: d.total, penalty: d.penalty, days_late: d.daysLate };
      }),
    });
  }));
}

// Tick harian bank (dipanggil maybeTick tiap request — ringan + idempotent):
// (1) pinjaman aktif yang lewat jatuh tempo jadi 'overdue' + beri tahu
// peminjam dan pemilik bank (sekali, saat status berubah);
// (2) bunga tabungan harian untuk penabung di bank PEMAIN (lihat header).
export async function processBankDaily() {
  const now = Date.now();
  // (1) Tandai telat.
  const overdue = await sql("SELECT * FROM bank_loans WHERE status = 'active' AND due_at <= ? ORDER BY due_at ASC LIMIT 50", [now]);
  for (const ln of overdue) {
    const marked = await tx(async (t) => {
      const upd = await t.run("UPDATE bank_loans SET status = 'overdue' WHERE id = ? AND status = 'active'", [ln.id]);
      return !!upd.changes;
    }).catch(() => false);
    if (!marked) continue;
    try {
      const bank = await resolveBank(ln.bank_code);
      await notify(ln.borrower_id, 'BANK', 'Pinjaman jatuh tempo!',
        `Pinjamanmu ${fmtAmount(ln.currency, ln.principal)} di ${bank?.name || ln.bank_code} sudah jatuh tempo — denda +1% per hari (maks +30%) dan kamu diblokir pinjam baru sampai lunas.`);
      if (bank?.kind === 'player') {
        await notify(bank.owner_id, 'BANK', 'Peminjam telat bayar',
          `Pinjaman ${fmtAmount(ln.currency, ln.principal)} di ${bank.name} telat dibayar — denda berjalan +1% per hari.`);
      }
    } catch (e) { console.error('[bank] notifikasi telat gagal:', ln.id, e.message); }
  }
  // (2) Bunga tabungan harian (bank pemain saja).
  const banks = await sql('SELECT * FROM player_banks');
  if (!banks.length) return;
  const byCode = Object.fromEntries(banks.map((b) => [b.code, b]));
  const depositors = await sql(`SELECT c.* FROM citizens c WHERE c.bank_code LIKE 'pb_%' AND (c.usd > 0 OR c.gold > 0) LIMIT 500`);
  for (const dep of depositors) {
    const bank = byCode[dep.bank_code];
    if (!bank) continue;
    if (Number(bank.owner_id) === Number(dep.id)) continue; // pemilik tidak dibungai saldonya sendiri
    const rate = Number(bank.savings_rate) || 0;
    if (rate <= 0) continue;
    const last = Number(dep.savings_accrued_at) || 0;
    if (!last) {
      // Pertama kali: tandai jamnya tanpa backpay (tanpa windfall).
      await sql('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]).catch(() => {});
      continue;
    }
    const days = Math.min(30, Math.floor((now - last) / DAY_MS));
    if (days < 1) continue;
    const idrInterest = round2(Number(dep.usd || 0) * rate / 30 * days);
    const goldInterest = round2(Number(dep.gold || 0) * rate / 30 * days);
    if (idrInterest <= 0 && goldInterest <= 0) {
      await sql('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]).catch(() => {});
      continue;
    }
    // Bayar dari saldo pemilik; bila tidak cukup, bunga hari itu hangus
    // (jam tetap dimajukan — tidak terutang).
    try {
      await tx(async (t) => {
        const owner = await t.one('SELECT usd, gold FROM citizens WHERE id = ?', [bank.owner_id]);
        if (!owner) throw new Error('pemilik tidak ada');
        if (idrInterest > 0 && Number(owner.usd) < idrInterest) throw new Error('saldo pemilik kurang (idr)');
        if (goldInterest > 0 && Number(owner.gold) < goldInterest) throw new Error('saldo pemilik kurang (gold)');
        if (idrInterest > 0) {
          await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [idrInterest, dep.id]);
          await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [idrInterest, bank.owner_id]);
        }
        if (goldInterest > 0) {
          await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [goldInterest, dep.id]);
          await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ?', [goldInterest, bank.owner_id]);
        }
        await t.run('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]);
        if (idrInterest > 0) await t.run('UPDATE player_banks SET interest_paid_idr = interest_paid_idr + ? WHERE id = ?', [idrInterest, bank.id]);
        if (goldInterest > 0) await t.run('UPDATE player_banks SET interest_paid_gold = interest_paid_gold + ? WHERE id = ?', [goldInterest, bank.id]);
      });
    } catch (e) {
      // Pemilik tidak cukup saldo (atau balapan): majukan jam — bunga hangus.
      await sql('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]).catch(() => {});
    }
  }
}
