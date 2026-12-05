// ---------- BANK PEMAIN + PINJAMAN (v7.0.25; adaptasi v7.0.67) ----------
// Pemain Level 10+ bisa mendirikan bank sendiri; pemain lain bisa memilih
// bank itu sebagai bank pilihan + menabung di sana. Pemilik bank mengatur
// bunga tabungan + bunga pinjaman sendiri dan untung dari selisihnya
// (spread): bunga pinjaman yang dibayar peminjam masuk ke pemilik bank,
// bunga tabungan dibayar pemilik bank ke penabung.
//
// ADAPTASI v7.0.67 KE MODEL MATA UANG DAERAH (v7.0.46 — perintah parent,
// mengikuti preseden deposito yang sudah live): sejak v7.0.46,
// citizens.usd BUKAN lagi saldo Rupiah/acuan USD — tersimpan dalam UNIT
// LOKAL mata uang daerah domisili pemain. Cabang ini (fork v7.0.20) masih
// memakai semantik lama dan itu BERBAHAYA: loanLimit() membaca unit lokal
// sebagai USD → limit pinjaman ~10.000× terlalu besar (contoh: JWRp
// 10.554.000 kurs 1,734 ≈ USD 1.000 dibaca kekayaan USD 10.554.000 → limit
// ~Rp1,93 triliun); bunga bank sistem masuk treasury_usd mencampur unit
// lokal ke kas USD. Perbaikan (pola deposito persis):
//   - Denominasi INTERNAL semua pinjaman = ACUAN USD (pokok, bunga, denda,
//     limit, pagu bank, interest_earned/paid). Klien mengirim + menerima
//     UNIT LOKAL; konversi HANYA di boundary transaksi via localToUsd /
//     usdToLocal + homeCurrencyFor (kurs domisili masing-masing pihak).
//   - KEKAYAAN = localToUsd(saldo lokal, kurs domisili) + emas × kurs tengah
//     FX. Limit 10× kekayaan TETAP (perintah pemilik 30 Nov 2026).
//   - PAGU BANK (total simpanan ≤ pinjaman) dihitung dalam acuan USD:
//     jumlahkan localToUsd(tabungan tiap penabung, kurs domisili penabung)
//     — tiap penabung kursnya beda, konversi per penabung.
//   - Bunga tabungan harian: dihitung dari nilai acuan-USD simpanan;
//     penabung menerima dalam lokalnya, pemilik membayar dalam lokalnya
//     (kurs masing-masing — bisa beda wilayah).
//   - Bunga bank sistem masuk treasury_usd dalam acuan USD (sudah benar —
//     yang diperbaiki adalah nilai gain-nya kini acuan USD, bukan lokal).
//   - Respons API mengembalikan BOTH: nilai acuan USD (field lama, stabil)
//     + nilai lokal penampil (field *_local + curCode) — klien tampilkan
//     yang lokal. Minimum pinjam Rp100.000 dicek dalam Rupiah
//     (localToRupiah), bukan dalam unit lokal mentah.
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
//     + SATU bunga tabungan per 30 hari — TANPA BATAS ATAS (v7.0.72,
//     perintah pemilik 2 Des 2026; sebelumnya 0–30% / 0–5%). Jangka 7/14
//     hari = bunga 30 hari × jangka/30. Perubahan bunga hanya berlaku
//     untuk pinjaman/tabungan BARU; yang sudah berjalan pakai bunga saat dibuat.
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
//   - KEKAYAAN = total kekayaan LIKUID = saldo (unit lokal domisili,
//     dikonversi ke acuan USD via kurs wilayah — v7.0.67) + emas × kurs
//     tengah FX (goldFxMidRate; bila belum ada penawaran FX, kurs acuan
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
import { authRequired, citizenRequired, RP_PER_USD, fmtRp, fmtIDR, fmtLocalMoney, homeCurrencyFor, publicId } from './util.js';
import { getMyCountry, countryDisplayName, notify, goldFxMidRate } from './api-civic.js';
import { TRANSFER_BANKS, SYSTEM_LOAN_RATES, resolveBank, playerBankCode } from './banks.js';
export { resolveBank, playerBankCode } from './banks.js';
export { SYSTEM_LOAN_RATES } from './banks.js';
import { DAY_MS, MINT_RATE, usdToLocal, localToUsd, localToRupiah } from './game.js';

export const BANK_FOUND_FEE_GOLD = 500; // biaya pendirian bank pemain (emas) — perusahaan biasa 100 emas, bank lebih mahal
export const BANK_MIN_LEVEL = 10;
export const BANK_MAX_PER_COUNTRY = 4; // v7.0.69 (perintah pemilik 2 Des 2026): tiap negara max 4 bank pemain
export const BANK_SAVINGS_RATE_MIN = 0;
export const BANK_LOAN_RATE_MIN = 0;
// v7.0.72 (perintah pemilik 2 Des 2026): bunga tabungan + pinjaman bank
// pemain TANPA BATAS ATAS — konstanta BANK_*_RATE_MAX dicabut beserta
// penegakannya di /api/bank/found + /api/bank/rates. Min tetap 0,
// default tetap 1%/8%. Risiko ditanggung pemilik sendiri: bunga tabungan
// (harian, processBankDaily) + bunga deposito bank pemain dibayar dari
// saldo pemilik — pemilik yang memasang bunga raksasa wajib punya saldo
// raksasa, bila tidak bunga hangus hari itu (tidak terutang).
export const BANK_DEFAULT_SAVINGS_RATE = 0.01; // 1% / 30 hari
export const BANK_DEFAULT_LOAN_RATE = 0.08; // 8% / 30 hari
export const LOAN_TERMS_DAYS = [7, 14, 30];
export const LOAN_MIN_IDR_RP = 100_000;
export const LOAN_MIN_GOLD = 1;
export const LOAN_LIMIT_WEALTH_MULT = 10; // maks pinjam = 10× kekayaan pemain
export const LOAN_LATE_PENALTY_PER_DAY = 0.01; // +1% per hari telat
export const LOAN_LATE_PENALTY_CAP = 0.30; // maks +30%
export const LOAN_MIN_IDR = LOAN_MIN_IDR_RP / RP_PER_USD; // LEGACY pra-v7.0.46: Rp100.000 dinyatakan dalam acuan USD. JANGAN dipakai untuk cek minimum — pasca-v7.0.46 klien mengirim unit lokal, jadi cek minimum memakai LOAN_MIN_IDR_RP via localToRupiah (lihat POST /api/bank/loan). Dipertahankan sebagai export supaya import lama tidak pecah.

// Kekayaan likuid pemain (USD) + limit pinjaman per mata uang.
// v7.0.67: wealthUsd = localToUsd(saldo LOKAL, kurs domisili) + emas ×
// kurs tengah FX (goldFxMidRate; tanpa penawaran FX → MINT_RATE =
// 10 USD/emas). Sebelum adaptasi, citizen.usd dibaca mentah sebagai USD —
// pasca-v7.0.46 itu unit lokal, jadi limit bisa ~10.000× terlalu besar
// (JWRp 10.554.000 kurs 1,734 ≈ USD 1.000 dibaca USD 10.554.000).
// limit: Rupiah = 10 × wealthUsd (acuan USD); emas = 10 × wealthUsd ÷ kurs.
// Kekayaan 0 → limit 0. Dipakai endpoint POST /api/bank/loan.
export async function loanLimit(citizen, currency) {
  const mid = await goldFxMidRate(null);
  const rate = mid ?? MINT_RATE;
  const myCur = await homeCurrencyFor({ one }, citizen);
  const wealthUsd = localToUsd(citizen.usd, myCur.rate) + Number(citizen.gold || 0) * rate;
  const limit = currency === 'idr'
    ? LOAN_LIMIT_WEALTH_MULT * wealthUsd
    : (LOAN_LIMIT_WEALTH_MULT * wealthUsd) / rate;
  return { limit, wealthUsd, rate, cur: myCur };
}

const round2 = (x) => Math.round(Number(x) * 100) / 100;
const round4 = (x) => Math.round(Number(x) * 10000) / 10000;
const colOf = (currency) => (currency === 'idr' ? 'usd' : 'gold');
// v7.0.67: amount 'idr' di sini = nilai LOKAL untuk ditampilkan
// (code = kode mata uang daerah penampil); jumlah acuan USD diformat Rp.
const fmtAmount = (currency, amount, code) => (currency === 'idr' ? fmtLocalMoney(amount, code) : `${Number(amount).toLocaleString('id-ID', { maximumFractionDigits: 2 })} emas`);

// Bunga pinjaman per jangka untuk satu bank (sistem = tabel tetap,
// pemain = bunga 30 hari pemilik × jangka/30).
export function loanRatesForBank(bank) {
  if (bank.kind === 'system') return { ...SYSTEM_LOAN_RATES[bank.code] };
  const r30 = Number(bank.loan_rate) || 0;
  return { 7: round4(r30 * 7 / 30), 14: round4(r30 * 14 / 30), 30: round4(r30) };
}

// Total simpanan di satu bank (per mata uang) = SUM saldo warga yang
// bank_code-nya bank itu. Dipakai sebagai pagu pinjaman bank.
// v7.0.67: nilai kembalian SELALU acuan USD. Emas = emas (tanpa konversi).
// 'idr': tiap penabung dikonversi localToUsd(saldo lokal, kurs domisili
// penabung) lalu dijumlah — kurs tiap penabung bisa beda wilayah, jadi
// TIDAK BOLEH sekadar SUM(citizens.usd) mentah (itu mencampur unit lokal
// beda kurs — dan sebelum adaptasi, nilai itu juga disamakan dengan USD).
async function bankDeposits(code, currency) {
  if (currency === 'gold') {
    const row = await one(`SELECT COALESCE(SUM(gold),0) AS s FROM citizens WHERE bank_code = ?`, [code]);
    return Number(row?.s || 0);
  }
  const rows = await sql(`SELECT c.usd, r.exchange_rate AS rate FROM citizens c
    LEFT JOIN regions r ON r.id = c.home_region_id WHERE c.bank_code = ?`, [code]);
  let total = 0;
  for (const d of rows) total += localToUsd(d.usd, Number(d.rate) || 1);
  return round2(total);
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
    // v7.0.67: deposits_idr = acuan USD (stabil, dipakai pagu bank);
    // deposits_idr_local = nilai itu dalam mata uang daerah pemanggil.
    const myCur = await homeCurrencyFor({ one }, me);
    const rows = await sql(`SELECT pb.*, u.username AS owner_name FROM player_banks pb
      JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = pb.owner_id) ORDER BY pb.created_at ASC`);
    const banks = [];
    for (const sys of TRANSFER_BANKS) {
      const bank = { code: sys.id, name: sys.name, kind: 'system', owner_name: null, savings_rate: null, loan_rate: SYSTEM_LOAN_RATES[sys.id][30] };
      bank.loan_rates = loanRatesForBank(bank);
      bank.depositors = Number((await one('SELECT COUNT(*) AS n FROM citizens WHERE bank_code = ?', [sys.id]))?.n || 0);
      bank.deposits_idr = round2(await bankDeposits(sys.id, 'idr'));
      bank.deposits_idr_local = usdToLocal(bank.deposits_idr, myCur.rate);
      bank.deposits_gold = round2(await bankDeposits(sys.id, 'gold'));
      banks.push(bank);
    }
    for (const row of rows) {
      const bank = {
        code: row.code, name: row.name, kind: 'player', owner_name: row.owner_name,
        owner_id: row.owner_id, country_id: row.country_id ?? null,
        savings_rate: Number(row.savings_rate), loan_rate: Number(row.loan_rate),
        interest_earned_idr: Number(row.interest_earned_idr || 0), interest_earned_gold: Number(row.interest_earned_gold || 0),
        interest_paid_idr: Number(row.interest_paid_idr || 0), interest_paid_gold: Number(row.interest_paid_gold || 0),
      };
      bank.loan_rates = loanRatesForBank(bank);
      bank.depositors = Number((await one('SELECT COUNT(*) AS n FROM citizens WHERE bank_code = ?', [row.code]))?.n || 0);
      bank.deposits_idr = round2(await bankDeposits(row.code, 'idr'));
      bank.deposits_idr_local = usdToLocal(bank.deposits_idr, myCur.rate);
      bank.deposits_gold = round2(await bankDeposits(row.code, 'gold'));
      banks.push(bank);
    }
    // v7.0.69: negara pemanggil + jumlah bank pemain di negaranya (untuk
    // form pendirian di #/bank: "Bank di negaramu: X/4").
    const myCountry = await getMyCountry({ one }, me);
    const myCountryBankCount = myCountry ? rows.filter((x) => Number(x.country_id) === Number(myCountry.id)).length : 0;
    res.json({ myBank: me.bank_code || 'parlementer', banks, curCode: myCur.code,
      myCountryId: myCountry?.id ?? null, myCountryName: myCountry ? countryDisplayName(myCountry) : null,
      myCountryBankCount, myCountryBankLimit: BANK_MAX_PER_COUNTRY });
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
    if (!Number.isFinite(sRate) || sRate < BANK_SAVINGS_RATE_MIN) {
      return res.status(400).json({ error: 'Bunga tabungan minimal 0% per 30 hari (tanpa batas atas).' });
    }
    if (!Number.isFinite(lRate) || lRate < BANK_LOAN_RATE_MIN) {
      return res.status(400).json({ error: 'Bunga pinjaman minimal 0% per 30 hari (tanpa batas atas).' });
    }
    const dup = await one('SELECT 1 AS x FROM player_banks WHERE LOWER(name) = LOWER(?) LIMIT 1', [cleanName]);
    if (dup) return res.status(400).json({ error: 'Nama bank sudah dipakai pemain lain.' });
    const owned = await one('SELECT 1 AS x FROM player_banks WHERE owner_id = ? LIMIT 1', [c.id]);
    if (owned) return res.status(400).json({ error: 'Kamu sudah punya bank — satu pemain max 1 bank.' });
    // v7.0.69: tiap negara max 4 bank pemain (perintah pemilik 2 Des 2026).
    // country_id bank = negara pendiri SAAT pendirian (disimpan di baris —
    // pindah kewarganegaraan pemilik sesudahnya tidak memindahkan bank).
    const countryCount = await one('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?', [myCountry.id]);
    if (Number(countryCount?.n || 0) >= BANK_MAX_PER_COUNTRY) return res.status(400).json({ error: `Negaramu sudah punya ${BANK_MAX_PER_COUNTRY} bank pemain (maksimal).` });
    const now = Date.now();
    let code;
    try {
      code = await tx(async (t) => {
        const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [BANK_FOUND_FEE_GOLD, c.id, BANK_FOUND_FEE_GOLD]);
        if (!upd.changes) throw Object.assign(new Error(`Saldo emas tidak cukup — biaya pendirian ${BANK_FOUND_FEE_GOLD} emas.`), { status: 400 });
        // Cek ulang di DALAM transaksi (dua pendirian bersamaan tidak boleh
        // sama-sama lolos batas 4).
        const inTx = await t.one('SELECT COUNT(*) AS n FROM player_banks WHERE country_id = ?', [myCountry.id]);
        if (Number(inTx?.n || 0) >= BANK_MAX_PER_COUNTRY) throw Object.assign(new Error(`Negaramu sudah punya ${BANK_MAX_PER_COUNTRY} bank pemain (maksimal).`), { status: 400 });
        const ins = await t.run(`INSERT INTO player_banks (owner_id, code, name, savings_rate, loan_rate, country_id, created_at)
          VALUES (?,?,?,?,?,?,?) RETURNING id`, [c.id, 'tmp', cleanName, sRate, lRate, myCountry.id, now]);
        const newCode = playerBankCode(ins.id);
        await t.run('UPDATE player_banks SET code = ? WHERE id = ?', [newCode, ins.id]);
        await t.run('UPDATE citizens SET bank_code = ? WHERE id = ?', [newCode, c.id]);
        return newCode;
      });
    } catch (e) {
      if (e.status === 400) return res.status(400).json({ error: e.message });
      throw e;
    }
    await notify(c.id, 'BANK', 'Bankmu didirikan', `Bank ${cleanName} resmi berdiri! Biaya ${BANK_FOUND_FEE_GOLD} emas. Atur bunga dan sambut penabung di #/bank.`);
    res.json({ ok: true, code, name: cleanName, savings_rate: sRate, loan_rate: lRate, fee_gold: BANK_FOUND_FEE_GOLD, country_id: myCountry.id });
  }));

  // Ubah bunga bank sendiri (berlaku untuk pinjaman/tabungan baru saja).
  app.post('/api/bank/rates', authRequired, citizenRequired, r(async (req, res) => {
    const { savings_rate, loan_rate } = req.body || {};
    const sRate = Number(savings_rate);
    const lRate = Number(loan_rate);
    if (!Number.isFinite(sRate) || sRate < BANK_SAVINGS_RATE_MIN) {
      return res.status(400).json({ error: 'Bunga tabungan minimal 0% per 30 hari (tanpa batas atas).' });
    }
    if (!Number.isFinite(lRate) || lRate < BANK_LOAN_RATE_MIN) {
      return res.status(400).json({ error: 'Bunga pinjaman minimal 0% per 30 hari (tanpa batas atas).' });
    }
    const upd = await run('UPDATE player_banks SET savings_rate = ?, loan_rate = ? WHERE owner_id = ?', [sRate, lRate, req.citizen.id]);
    if (!upd.changes) return res.status(404).json({ error: 'Kamu belum punya bank.' });
    res.json({ ok: true, savings_rate: sRate, loan_rate: lRate });
  }));

  // Panel pemilik bank: info bank + daftar penabung + pinjaman di bankku.
  app.get('/api/bank/mine', authRequired, citizenRequired, r(async (req, res) => {
    const bank = await one('SELECT * FROM player_banks WHERE owner_id = ?', [req.citizen.id]);
    if (!bank) return res.status(404).json({ error: 'Kamu belum punya bank.' });
    // v7.0.67: saldo penabung (usd) = unit LOKAL masing-masing; total
    // simpanan dijumlah dalam acuan USD (localToUsd per penabung) lalu
    // ditampilkan juga dalam lokal pemilik.
    const ownerCur = await homeCurrencyFor({ one }, req.citizen);
    const depositors = await sql(`SELECT c.id, c.usd, c.gold, c.bank_code, c.home_region_id, r.currency_code AS cur_code, r.exchange_rate AS rate, u.username FROM citizens c
      JOIN users u ON u.id = c.user_id LEFT JOIN regions r ON r.id = c.home_region_id WHERE c.bank_code = ? ORDER BY c.usd DESC LIMIT 50`, [bank.code]);
    const loans = await sql(`SELECT bl.*, u.username AS borrower_name FROM bank_loans bl
      JOIN citizens c ON c.id = bl.borrower_id JOIN users u ON u.id = c.user_id
      WHERE bl.bank_code = ? ORDER BY bl.created_at DESC LIMIT 50`, [bank.code]);
    let depositsUsd = 0;
    for (const d of depositors) depositsUsd += localToUsd(d.usd, Number(d.rate) || 1);
    depositsUsd = round2(depositsUsd);
    const bankOut = {
      code: bank.code, name: bank.name, country_id: bank.country_id ?? null,
      savings_rate: Number(bank.savings_rate), loan_rate: Number(bank.loan_rate),
      interest_earned_idr: Number(bank.interest_earned_idr || 0), interest_earned_gold: Number(bank.interest_earned_gold || 0),
      interest_paid_idr: Number(bank.interest_paid_idr || 0), interest_paid_gold: Number(bank.interest_paid_gold || 0),
      fee_earned_idr: Number(bank.fee_earned_idr || 0), fee_earned_gold: Number(bank.fee_earned_gold || 0),
      fee_earned_idr_local: usdToLocal(Number(bank.fee_earned_idr || 0), ownerCur.rate),
      interest_earned_idr_local: usdToLocal(Number(bank.interest_earned_idr || 0), ownerCur.rate),
      interest_paid_idr_local: usdToLocal(Number(bank.interest_paid_idr || 0), ownerCur.rate),
      created_at: bank.created_at,
    };
    res.json({
      bank: bankOut,
      depositors: depositors.map((d) => ({ id: d.id, username: d.username, plId: publicId(d.id), usd: d.usd, gold: d.gold, curCode: d.cur_code || 'Rp' })),
      deposits_idr: depositsUsd,
      deposits_idr_local: usdToLocal(depositsUsd, ownerCur.rate),
      deposits_gold: round2(depositors.reduce((a, d) => a + Number(d.gold || 0), 0)),
      curCode: ownerCur.code,
      loans: loans.map((x) => {
        const pub = loanPublic({ ...x, borrower_plId: publicId(x.borrower_id), bank_name: bank.name });
        // v7.0.67: pokok/bunga pinjaman tersimpan acuan USD; tampilkan juga
        // dalam mata uang daerah pemilik bank.
        if (x.currency === 'idr') {
          pub.principalLocal = usdToLocal(x.principal, ownerCur.rate);
          pub.interestLocal = usdToLocal(x.interest, ownerCur.rate);
        } else { pub.principalLocal = x.principal; pub.interestLocal = x.interest; }
        return pub;
      }),
    });
  }));

  // Pinjam dari bank mana saja (sistem atau pemain).
  // v7.0.67 — ALUR UANG (model mata uang daerah, preseden deposito):
  // klien mengirim jumlah dalam UNIT LOKAL domisilinya (idr) / emas (gold).
  // Internal SEMUA acuan USD: amountUsd = localToUsd(amt, kurs peminjam);
  // limit, pokok, bunga, pagu bank dibandingkan dalam acuan USD; saldo
  // peminjam dikredit unit LOKAL (amt mentah); principal tersimpan acuan
  // USD; respons membawa *_local untuk tampilan.
  app.post('/api/bank/loan', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const { bank_code, currency, amount, term_days } = req.body || {};
    if (!['idr', 'gold'].includes(currency)) return res.status(400).json({ error: 'Mata uang tidak dikenal.' });
    const term = Number(term_days);
    if (!LOAN_TERMS_DAYS.includes(term)) return res.status(400).json({ error: 'Jangka waktu pinjaman: 7, 14, atau 30 hari dunia.' });
    const bank = await resolveBank(bank_code);
    if (!bank) return res.status(400).json({ error: 'Bank tidak dikenal.' });
    const amt = Number(amount); // idr: unit LOKAL peminjam; gold: emas
    const myCur = await homeCurrencyFor({ one }, c);
    // v7.0.67: minimum Rp100.000 dicek dalam RUPIAH (localToRupiah) —
    // LOAN_MIN_IDR lama (= 100.000/18300 ≈ 5,46) membandingkan unit lokal
    // mentah dengan nilai acuan USD, jadi minimumnya jadi 5,46 unit lokal.
    // (Juga diperbaiki: pesan error lama memakai fmtRp(LOAN_MIN_IDR_RP)
    // yang menampilkan Rp1.830.000.000 — fmtRp mengalikan 18300; kini
    // fmtIDR, karena nilainya memang sudah Rupiah.)
    if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ error: 'Jumlah pinjaman tidak valid.' });
    if (currency === 'idr' && localToRupiah(amt, myCur.rate) < LOAN_MIN_IDR_RP) {
      return res.status(400).json({ error: `Jumlah pinjaman minimal ${fmtIDR(LOAN_MIN_IDR_RP)} (Rp100.000).` });
    }
    if (currency === 'gold' && amt < LOAN_MIN_GOLD) {
      return res.status(400).json({ error: `Jumlah pinjaman minimal ${LOAN_MIN_GOLD} emas.` });
    }
    const amountUsd = currency === 'idr' ? localToUsd(amt, myCur.rate) : amt;
    const myCountry = await getMyCountry({ one }, c);
    if (!myCountry) return res.status(400).json({ error: 'Pinjaman bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    if (await hasOverdueLoan(c.id)) {
      return res.status(400).json({ error: 'Kamu punya pinjaman telat — lunasi dulu sebelum pinjam lagi.' });
    }
    const { limit, wealthUsd, rate: fxRate } = await loanLimit(c, currency);
    const outstanding = await playerOutstanding(c.id, currency);
    if (outstanding + amountUsd > limit + 1e-9) {
      const limitLocal = currency === 'idr' ? usdToLocal(limit, myCur.rate) : limit;
      const outLocal = currency === 'idr' ? usdToLocal(outstanding, myCur.rate) : outstanding;
      return res.status(400).json({ error: `Batas pinjamanmu ${fmtAmount(currency, limitLocal, myCur.code)} (10× kekayaanmu ${fmtRp(wealthUsd)} — saldo + emas × kurs ${fxRate} USD/emas) — yang masih berjalan ${fmtAmount(currency, outLocal, myCur.code)}.` });
    }
    const bankCap = await bankDeposits(bank.code, currency);
    const bankOut = await bankOutstanding(bank.code, currency);
    if (bankOut + amountUsd > bankCap + 1e-9) {
      const capLocal = currency === 'idr' ? usdToLocal(bankCap, myCur.rate) : bankCap;
      const outLocal = currency === 'idr' ? usdToLocal(bankOut, myCur.rate) : bankOut;
      return res.status(400).json({ error: `Bank ${bank.name} hanya bisa meminjamkan sampai total simpanannya (${fmtAmount(currency, capLocal, myCur.code)}; sudah dipinjamkan ${fmtAmount(currency, outLocal, myCur.code)}).` });
    }
    const rate = loanRatesForBank(bank)[term];
    const interest = round2(amountUsd * rate);
    const now = Date.now();
    const dueAt = now + term * DAY_MS;
    const col = colOf(currency);
    const loanId = await tx(async (t) => {
      // Kredit ke saldo peminjam: UNIT LOKAL untuk idr (amt mentah),
      // emas untuk gold. Principal tersimpan ACUAN USD.
      await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [amt, c.id]);
      const ins = await t.run(`INSERT INTO bank_loans (borrower_id, bank_code, currency, principal, rate, interest, term_days, status, created_at, due_at, repaid_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        [c.id, bank.code, currency, round2(amountUsd), rate, interest, term, 'active', now, dueAt, 0]);
      return ins.id;
    });
    res.json({ ok: true, id: loanId, bank_name: bank.name, principal: round2(amountUsd), principalLocal: currency === 'idr' ? amt : round2(amountUsd), rate, interest, interestLocal: currency === 'idr' ? round2(amt * rate) : interest, due_at: dueAt, total_due: round2(amountUsd + interest), totalDueLocal: currency === 'idr' ? round2(amt + amt * rate) : round2(amountUsd + interest), curCode: myCur.code });
  }));

  // Lunasi pinjaman (pokok + bunga + denda bila telat).
  // v7.0.67: due.* tersimpan ACUAN USD. Peminjam membayar dalam UNIT
  // LOKALnya (dueLocal = usdToLocal(due.total, kurs peminjam)); gain
  // (bunga+denda, acuan USD) masuk ke pemilik bank dalam LOKAL pemilik
  // (usdToLocal(gain, kurs pemilik)) — interest_earned_* tetap acuan USD.
  // Bank sistem: gain masuk treasury_usd dalam acuan USD (sudah benar —
  // yang diperbaiki adalah nilai gain-nya kini acuan USD, bukan lokal).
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
    const borrowerCur = await homeCurrencyFor({ one }, c);
    const dueLocal = loan.currency === 'idr' ? usdToLocal(due.total, borrowerCur.rate) : due.total;
    let ownerCur = borrowerCur;
    if (bank?.kind === 'player') {
      const ownerRow = await one('SELECT home_region_id FROM citizens WHERE id = ?', [bank.owner_id]);
      ownerCur = await homeCurrencyFor({ one }, ownerRow || {});
    }
    try {
      await tx(async (t) => {
        const upd = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [dueLocal, c.id, dueLocal]);
        if (!upd.changes) throw Object.assign(new Error(`Saldo tidak cukup — butuh ${fmtAmount(loan.currency, dueLocal, borrowerCur.code)} untuk melunasi.`), { status: 400 });
        const done = await t.run("UPDATE bank_loans SET status = 'repaid', repaid_at = ? WHERE id = ? AND status IN ('active','overdue')", [now, loan.id]);
        if (!done.changes) throw Object.assign(new Error('Pinjaman sudah dilunasi (balapan).'), { status: 400 });
        const gain = round2(due.interest + due.penalty);
        if (gain > 0) {
          if (bank?.kind === 'player') {
            const gainLocal = loan.currency === 'idr' ? usdToLocal(gain, ownerCur.rate) : gain;
            await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [gainLocal, bank.owner_id]);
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
        const princLocal = loan.currency === 'idr' ? usdToLocal(loan.principal, ownerCur.rate) : loan.principal;
        const gainLocal = loan.currency === 'idr' ? usdToLocal(round2(due.interest + due.penalty), ownerCur.rate) : round2(due.interest + due.penalty);
        await notify(bank.owner_id, 'BANK', 'Pinjaman dilunasi', `${c.username || 'Seorang warga'} melunasi pinjaman ${fmtAmount(loan.currency, princLocal, ownerCur.code)} di ${bank.name} — bunga ${fmtAmount(loan.currency, gainLocal, ownerCur.code)} masuk ke saldomu.`);
      } catch {}
    }
    res.json({ ok: true, paid: due.total, paidLocal: dueLocal, curCode: borrowerCur.code, principal: due.principal, interest: due.interest, penalty: due.penalty });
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
    // v7.0.67: amount_due/principal/interest tersimpan acuan USD; tambahkan
    // *_local dalam mata uang daerah peminjam untuk tampilan.
    const myCur = await homeCurrencyFor({ one }, me);
    res.json({
      blocked,
      curCode: myCur.code,
      loans: rows.map((x) => {
        const d = loanAmountDue(x);
        const pub = { ...loanPublic({ ...x, borrower_plId: publicId(x.borrower_id), bank_name: bankNames[x.bank_code] }), amount_due: d.total, penalty: d.penalty, days_late: d.daysLate };
        if (x.currency === 'idr') {
          pub.principalLocal = usdToLocal(x.principal, myCur.rate);
          pub.interestLocal = usdToLocal(x.interest, myCur.rate);
          pub.amountDueLocal = usdToLocal(d.total, myCur.rate);
          pub.penaltyLocal = usdToLocal(d.penalty, myCur.rate);
        } else {
          pub.principalLocal = x.principal;
          pub.interestLocal = x.interest;
          pub.amountDueLocal = d.total;
          pub.penaltyLocal = d.penalty;
        }
        return pub;
      }),
    });
  }));

  // Riwayat transaksi bank (v8.0.48, perintah pemilik 5 Des 2026 — URGENT):
  // gabungan transfer + deposito + pinjaman yang melewati bank ini, terbaru
  // dulu. Hanya ADMIN dan PEMILIK bank yang boleh melihat (bank sistem tidak
  // punya pemilik → hanya admin). Tanpa migrasi skema — ketiga sumber sudah
  // ada di DB (transfers.bank, deposits.bank, bank_loans.bank_code).
  app.get('/api/bank/:code/transactions', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen;
    const bank = await resolveBank(req.params.code);
    if (!bank) return res.status(404).json({ error: 'Bank tidak dikenal.' });
    const isAdmin = !!me.is_admin;
    const isOwner = bank.kind === 'player' && Number(bank.owner_id) === Number(me.id);
    if (!isAdmin && !isOwner) return res.status(403).json({ error: 'Hanya admin dan pemilik bank yang bisa melihat riwayat transaksi bank ini.' });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const type = String(req.query.type || 'all');
    const items = [];
    if (type === 'all' || type === 'transfer') {
      const rows = await sql(`SELECT t.*, su.username AS sender_name, ru.username AS receiver_name FROM transfers t
        JOIN citizens sc ON sc.id = t.sender_id JOIN users su ON su.id = sc.user_id
        JOIN citizens rc ON rc.id = t.receiver_id JOIN users ru ON ru.id = rc.user_id
        WHERE t.bank = ? ORDER BY t.created_at DESC LIMIT 100`, [bank.code]);
      for (const x of rows) items.push({ kind: 'transfer', id: x.id, created_at: x.created_at, sender_name: x.sender_name, sender_plId: publicId(x.sender_id), receiver_name: x.receiver_name, receiver_plId: publicId(x.receiver_id), currency: x.currency, amount: x.amount, amount_rp: x.amount_rp, fee: x.fee, speed_fee: x.speed_fee, speed_tier: x.speed_tier, status: x.status });
    }
    if (type === 'all' || type === 'deposit') {
      const rows = await sql(`SELECT d.*, u.username AS citizen_name FROM deposits d
        JOIN citizens c ON c.id = d.citizen_id JOIN users u ON u.id = c.user_id
        WHERE d.bank = ? ORDER BY d.created_at DESC LIMIT 100`, [bank.code]);
      for (const x of rows) items.push({ kind: 'deposit', id: x.id, created_at: x.created_at, citizen_name: x.citizen_name, citizen_plId: publicId(x.citizen_id), currency: x.currency, amount: x.amount, term_days: x.term_days, rate: x.rate, interest: x.interest, status: x.status });
    }
    if (type === 'all' || type === 'loan') {
      const rows = await sql(`SELECT bl.*, u.username AS borrower_name FROM bank_loans bl
        JOIN citizens c ON c.id = bl.borrower_id JOIN users u ON u.id = c.user_id
        WHERE bl.bank_code = ? ORDER BY bl.created_at DESC LIMIT 100`, [bank.code]);
      for (const x of rows) items.push({ kind: 'loan', id: x.id, created_at: x.created_at, borrower_name: x.borrower_name, borrower_plId: publicId(x.borrower_id), currency: x.currency, principal: x.principal, rate: x.rate, interest: x.interest, term_days: x.term_days, status: x.status, due_at: x.due_at });
    }
    items.sort((a, b) => Number(b.created_at) - Number(a.created_at));
    let ownerName = null;
    if (bank.kind === 'player') {
      const o = await one('SELECT u.username FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [bank.owner_id]);
      ownerName = o?.username || null;
    }
    res.json({ bank: { code: bank.code, name: bank.name, kind: bank.kind, owner_name: ownerName }, transactions: items.slice(0, limit) });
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
      // v7.0.67: principal tersimpan acuan USD — tampilkan dalam lokal
      // masing-masing penerima notifikasi (peminjam / pemilik bank).
      const borrRow = await one('SELECT home_region_id FROM citizens WHERE id = ?', [ln.borrower_id]);
      const borrCur = await homeCurrencyFor({ one }, borrRow || {});
      const princBorr = ln.currency === 'idr' ? usdToLocal(ln.principal, borrCur.rate) : ln.principal;
      await notify(ln.borrower_id, 'BANK', 'Pinjaman jatuh tempo!',
        `Pinjamanmu ${fmtAmount(ln.currency, princBorr, borrCur.code)} di ${bank?.name || ln.bank_code} sudah jatuh tempo — denda +1% per hari (maks +30%) dan kamu diblokir pinjam baru sampai lunas.`);
      if (bank?.kind === 'player') {
        const ownerRow = await one('SELECT home_region_id FROM citizens WHERE id = ?', [bank.owner_id]);
        const ownerCur = await homeCurrencyFor({ one }, ownerRow || {});
        const princOwner = ln.currency === 'idr' ? usdToLocal(ln.principal, ownerCur.rate) : ln.principal;
        await notify(bank.owner_id, 'BANK', 'Peminjam telat bayar',
          `Pinjaman ${fmtAmount(ln.currency, princOwner, ownerCur.code)} di ${bank.name} telat dibayar — denda berjalan +1% per hari.`);
      }
    } catch (e) { console.error('[bank] notifikasi telat gagal:', ln.id, e.message); }
  }
  // (2) Bunga tabungan harian (bank pemain saja).
  // v7.0.67: bunga dihitung dari nilai ACUAN USD simpanan penabung
  // (localToUsd(saldo lokal, kurs penabung)); penabung menerima bunga
  // dalam LOKALnya, pemilik membayar dalam LOKALnya (kurs masing-masing —
  // bisa beda wilayah). interest_paid_idr tetap ACUAN USD. Emas: tanpa
  // konversi (jumlah emas sama di kedua sisi, seperti sebelumnya).
  const banks = await sql('SELECT * FROM player_banks');
  if (!banks.length) return;
  const byCode = Object.fromEntries(banks.map((b) => [b.code, b]));
  const depositors = await sql(`SELECT c.*, r.exchange_rate AS rate FROM citizens c
    LEFT JOIN regions r ON r.id = c.home_region_id
    WHERE c.bank_code LIKE 'pb_%' AND (c.usd > 0 OR c.gold > 0) LIMIT 500`);
  const ownerCurCache = {};
  async function ownerCurFor(bank) {
    if (!ownerCurCache[bank.code]) {
      const ownerRow = await one('SELECT home_region_id FROM citizens WHERE id = ?', [bank.owner_id]);
      ownerCurCache[bank.code] = await homeCurrencyFor({ one }, ownerRow || {});
    }
    return ownerCurCache[bank.code];
  }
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
    const depRate = Number(dep.rate) || 1;
    const ownerCur = await ownerCurFor(bank);
    const idrInterestUsd = round2(localToUsd(dep.usd, depRate) * rate / 30 * days);
    const idrInterestDep = usdToLocal(idrInterestUsd, depRate); // diterima penabung (lokal penabung)
    const idrInterestOwner = usdToLocal(idrInterestUsd, ownerCur.rate); // dibayar pemilik (lokal pemilik)
    const goldInterest = round2(Number(dep.gold || 0) * rate / 30 * days);
    if (idrInterestUsd <= 0 && goldInterest <= 0) {
      await sql('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]).catch(() => {});
      continue;
    }
    // Bayar dari saldo pemilik; bila tidak cukup, bunga hari itu hangus
    // (jam tetap dimajukan — tidak terutang).
    try {
      await tx(async (t) => {
        const owner = await t.one('SELECT usd, gold FROM citizens WHERE id = ?', [bank.owner_id]);
        if (!owner) throw new Error('pemilik tidak ada');
        if (idrInterestUsd > 0 && Number(owner.usd) < idrInterestOwner) throw new Error('saldo pemilik kurang (idr)');
        if (goldInterest > 0 && Number(owner.gold) < goldInterest) throw new Error('saldo pemilik kurang (gold)');
        if (idrInterestUsd > 0) {
          await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [idrInterestDep, dep.id]);
          await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [idrInterestOwner, bank.owner_id]);
        }
        if (goldInterest > 0) {
          await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [goldInterest, dep.id]);
          await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ?', [goldInterest, bank.owner_id]);
        }
        await t.run('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]);
        if (idrInterestUsd > 0) await t.run('UPDATE player_banks SET interest_paid_idr = interest_paid_idr + ? WHERE id = ?', [idrInterestUsd, bank.id]);
        if (goldInterest > 0) await t.run('UPDATE player_banks SET interest_paid_gold = interest_paid_gold + ? WHERE id = ?', [goldInterest, bank.id]);
      });
    } catch (e) {
      // Pemilik tidak cukup saldo (atau balapan): majukan jam — bunga hangus.
      await sql('UPDATE citizens SET savings_accrued_at = ? WHERE id = ?', [now, dep.id]).catch(() => {});
    }
  }
}
