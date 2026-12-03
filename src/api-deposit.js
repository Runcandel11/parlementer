// ---------- DEPOSITO BANK + BANK PILIHAN (v7.0.33) ----------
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
//   - v7.0.72: deposito juga bisa di BANK PEMAIN — bunganya = bunga
//     tabungan pemilik × jangka/30 (tanpa batas atas bila pemilik memasang
//     bunga besar), dan bunga itu DIBAYAR DARI SALDO PEMILIK saat jatuh
//     tempo (pola bunga tabungan); bila saldo pemilik tidak cukup, bunga
//     hangus, pokok tetap kembali penuh.
//   - Batas: min Rp50.000 / 5 emas per deposito; maks total deposito AKTIF
//     per pemain Rp50.000.000 / 5.000 emas (per mata uang).
//   - Pencairan jatuh tempo idempotent: UPDATE status='matured' bersyarat
//     `AND status='active'` — bila dua proses tick balapan, hanya satu yang
//     mengkredit pemilik. Penarikan dini juga bersyarat status='active'.
import { sql, one, tx } from './db.js';
import { authRequired, citizenRequired, RP_PER_USD, fmtRp, fmtIDR, fmtLocalMoney, homeCurrencyFor, publicId } from './util.js';
import { TRANSFER_BANKS } from './banks.js';
import { resolveBank } from './banks.js';
import { getMyCountry, notify } from './api-civic.js';
import { DAY_MS, usdToLocal, localToUsd, localToRupiah } from './game.js';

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
// v7.0.72: bunga deposito per jangka untuk satu bank — sistem = tabel
// tetap; pemain = bunga tabungan pemilik × jangka/30 (cermin pola
// loanRatesForBank di api-bank.js: bunga deposito bank pemain diturunkan
// dari bunga tabungannya sendiri, jadi deposito mengikuti keputusan
// pemilik bank — termasuk bila pemilik memasang bunga tanpa batas).
const round4 = (x) => Math.round(Number(x) * 10000) / 10000;
export function depositRatesForBank(bank) {
  if (!bank || bank.kind === 'system') {
    const id = bank?.code || bank?.id || 'parlementer';
    return Object.fromEntries(DEPOSIT_TERMS.map((t) => [t, depositRate(id, t)]));
  }
  const s = Number(bank.savings_rate) || 0;
  return Object.fromEntries(DEPOSIT_TERMS.map((t) => [t, round4(s * t / 30)]));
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
// v7.0.46: amount 'idr' = unit lokal (code = kode mata uang daerah
// pemilik); legacy (tanpa code) → tampil Rupiah.
function fmtAmount(currency, amount, code) {
  return currency === 'idr' ? fmtLocalMoney(amount, code) : `${Number(amount).toLocaleString('id-ID', { maximumFractionDigits: 2 })} emas`;
}
// v7.0.46: pokok + bunga deposito disimpan dalam ACUAN USD (nilai Rupiah
// dipertahankan — lokalnya mengambang mengikuti kurs), jadi amountLocal /
// interestLocal dihitung di kurs SAAT DIBACA dengan kurs pemilik saat ini.
function mapDeposit(d, cur, bankNames) {
  const amountLocal = d.currency === 'idr' ? usdToLocal(d.amount, cur?.rate || 1) : d.amount;
  const interestLocal = d.currency === 'idr' ? usdToLocal(d.interest, cur?.rate || 1) : d.interest;
  return {
    id: d.id, currency: d.currency, amount: d.amount, bank: d.bank,
    bankName: (bankNames && bankNames[d.bank]) || bankById(d.bank).name, term_days: d.term_days, rate: d.rate,
    interest: d.interest, status: d.status, created_at: d.created_at,
    mature_at: d.mature_at, closed_at: d.closed_at,
    amountLocal, interestLocal, amountRp: d.currency === 'idr' ? d.amount * 18300 : null,
    curCode: d.currency === 'idr' ? (cur?.code || null) : null,
  };
}

// Respons "sudah dicairkan tick" untuk withdraw yang kalah balapan dengan
// maybeTick: pokok + bunga SUDAH masuk saldo (processDueDeposits), jadi
// laporkan angkanya tanpa mengkredit lagi.
async function alreadySettledDeposit(c, dep) {
  const myCur = await homeCurrencyFor({ one }, c);
  const back = round2(Number(dep.amount) + Number(dep.interest));
  const backLocal = dep.currency === 'idr' ? usdToLocal(back, myCur.rate) : back;
  return {
    ok: true, matured: true, amount: dep.amount, amountLocal: dep.currency === 'idr' ? usdToLocal(dep.amount, myCur.rate) : dep.amount,
    interest: dep.interest, interestLocal: dep.currency === 'idr' ? usdToLocal(dep.interest, myCur.rate) : dep.interest,
    returned: back, returnedLocal: backLocal, curCode: dep.currency === 'idr' ? myCur.code : null,
    alreadySettled: true,
    message: `Deposito sudah dicairkan otomatis saat jatuh tempo — kembali ${fmtAmount(dep.currency, backLocal, myCur.code)} (pokok + bunga).`,
  };
}

export function registerDeposit(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Daftar bank + suku bunga deposito per jangka + bank pilihan pemain.
  // v7.0.72: menyertakan BANK PEMAIN (bunga deposito = bunga tabungan
  // pemilik × jangka/30) dan myBank di-resolve via resolveBank (bukan
  // fallback Parlementer).
  app.get('/api/deposit/banks', authRequired, citizenRequired, r(async (req, res) => {
    const myBank = (await resolveBank(req.citizen.bank_code || 'parlementer')) || { code: 'parlementer', name: 'Bank Parlementer', kind: 'system' };
    const rows = await sql(`SELECT pb.*, u.username AS owner_name FROM player_banks pb
      JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = pb.owner_id) ORDER BY pb.created_at ASC`);
    const banks = TRANSFER_BANKS.map((b) => ({
      id: b.id, name: b.name, kind: 'system', owner_name: null,
      feePct: b.feePct, delayMs: b.delayMs, delayLabel: b.delayLabel,
      rates: Object.fromEntries(DEPOSIT_TERMS.map((t) => [t, depositRate(b.id, t)])),
    }));
    for (const row of rows) {
      const pb = { code: row.code, name: row.name, kind: 'player', owner_id: row.owner_id, savings_rate: Number(row.savings_rate) };
      banks.push({
        id: row.code, name: row.name, kind: 'player', owner_name: row.owner_name,
        feePct: null, delayMs: null, delayLabel: null,
        rates: depositRatesForBank(pb),
      });
    }
    res.json({
      banks,
      myBank: { id: myBank.code, name: myBank.name, kind: myBank.kind },
      terms: DEPOSIT_TERMS,
      limits: { minIdrRp: DEPOSIT_MIN_IDR_RP, minGold: DEPOSIT_MIN_GOLD, maxTotalIdrRp: DEPOSIT_MAX_TOTAL_IDR_RP, maxTotalGold: DEPOSIT_MAX_TOTAL_GOLD },
    });
  }));

  // Ganti bank pilihan: saldo (Rupiah + emas) PINDAH ke bank baru — gratis,
  // instan, hanya perpindahan catatan. Deposito yang sudah berjalan tetap di
  // bank asal sampai jatuh tempo.
  app.post('/api/transfer/bank', authRequired, citizenRequired, r(async (req, res) => {
    const { bank: bankId } = req.body || {};
    const bank = await resolveBank(bankId);
    if (!bank) return res.status(400).json({ error: 'Bank tidak dikenal.' });
    await sql('UPDATE citizens SET bank_code = ? WHERE id = ?', [bank.code, req.citizen.id]);
    res.json({ ok: true, bank: { id: bank.code, name: bank.name, kind: bank.kind } });
  }));

  // Deposito saya: aktif dulu, lalu yang sudah selesai — terbaru dulu.
  app.get('/api/deposit', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(`SELECT * FROM deposits WHERE citizen_id = ? ORDER BY
      CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC LIMIT 30`, [req.citizen.id]);
    const cur = await homeCurrencyFor({ one }, req.citizen);
    const bankNames = {};
    for (const b of TRANSFER_BANKS) bankNames[b.id] = b.name;
    for (const row of await sql('SELECT code, name FROM player_banks')) bankNames[row.code] = row.name;
    res.json({ deposits: rows.map((d) => mapDeposit(d, cur, bankNames)) });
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
    // v7.0.46: klien mengirim jumlah dalam UNIT LOKAL; pokok + bunga
    // disimpan sebagai ACUAN USD (nilai Rupiah dipertahankan), dipotong
    // dari saldo dalam lokal. Batas min/maks dicek dalam Rupiah.
    const myCur = await homeCurrencyFor({ one }, c);
    const amtRp = currency === 'idr' ? localToRupiah(amt, myCur.rate) : null;
    const minRp = currency === 'idr' ? DEPOSIT_MIN_IDR_RP : null;
    if (currency === 'idr' && amtRp + 1e-9 < minRp) {
      return res.status(400).json({ error: `Deposito minimal ${fmtIDR(minRp)}.` });
    }
    if (currency === 'gold' && amt + 1e-9 < DEPOSIT_MIN_GOLD) {
      return res.status(400).json({ error: `Deposito minimal ${DEPOSIT_MIN_GOLD} emas.` });
    }
    // Syarat bank: butuh kewarganegaraan (lihat header file).
    const myCountry = await getMyCountry({ one }, c);
    if (!myCountry) return res.status(400).json({ error: 'Deposito bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    // Bank pilihan pemain saat ini — suku bunga bank itu yang berlaku.
    // v7.0.72: bank pemain di-resolve (bukan fallback Parlementer); bunga
    // deposito bank pemain = bunga tabungan pemilik × jangka/30.
    const bank = (await resolveBank(c.bank_code || 'parlementer')) || { code: 'parlementer', name: 'Bank Parlementer', kind: 'system' };
    const rate = depositRatesForBank(bank)[term];
    const amountUsd = currency === 'idr' ? localToUsd(amt, myCur.rate) : amt;
    const interest = round2(amountUsd * rate);
    const col = currency === 'idr' ? 'usd' : 'gold';
    const maxTotalRp = currency === 'idr' ? DEPOSIT_MAX_TOTAL_IDR_RP : null;
    const active = await one("SELECT COALESCE(SUM(amount),0) AS s FROM deposits WHERE citizen_id = ? AND currency = ? AND status = 'active'", [c.id, currency]);
    if (currency === 'idr') {
      const activeRp = Number(active?.s || 0) * 18300;
      if (activeRp + amtRp > maxTotalRp + 1e-9) {
        return res.status(400).json({ error: `Batas total deposito aktif terlampaui (${fmtIDR(maxTotalRp)} per mata uang).` });
      }
    } else if (Number(active?.s || 0) + amt > DEPOSIT_MAX_TOTAL_GOLD + 1e-9) {
      return res.status(400).json({ error: `Batas total deposito aktif terlampaui (${DEPOSIT_MAX_TOTAL_GOLD} emas per mata uang).` });
    }
    const now = Date.now();
    const depId = await tx(async (t) => {
      const upd = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [amt, c.id, amt]);
      if (!upd.changes) throw Object.assign(new Error('Saldo tidak cukup untuk deposito.'), { status: 400 });
      const ins = await t.run(`INSERT INTO deposits (citizen_id, currency, amount, bank, term_days, rate, interest, status, created_at, mature_at, closed_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        [c.id, currency, amountUsd, bank.code, term, rate, interest, 'active', now, now + term * DAY_MS, 0]);
      return ins.id;
    });
    res.json({ ok: true, id: depId, bank: { id: bank.code, name: bank.name, kind: bank.kind }, term_days: term, rate, interest, interestLocal: currency === 'idr' ? usdToLocal(interest, myCur.rate) : interest, amountLocal: amt, mature_at: now + term * DAY_MS });
  }));

  // Tarik deposito: bila sudah jatuh tempo, pokok + bunga kembali (klaim
  // jatuh tempo); bila belum, tarik dini — pokok kembali, bunga HANGUS.
  app.post('/api/deposit/:id/withdraw', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const dep = await one('SELECT * FROM deposits WHERE id = ?', [Number(req.params.id)]);
    if (!dep) return res.status(404).json({ error: 'Deposito tidak ditemukan.' });
    if (dep.citizen_id !== c.id) return res.status(403).json({ error: 'Deposito ini bukan milikmu.' });
    if (dep.status === 'matured') {
      // v7.0.46: tick (maybeTick jalan di tiap request /api) bisa mendahului
      // klik Tarik — pokok + bunga SUDAH dikreditkan otomatis saat jatuh
      // tempo. Jangan 400: laporkan pencairan yang sudah terjadi, TANPA
      // kredit ganda (uang sudah masuk saldo + notifikasi DEPOSIT terkirim).
      return res.json(await alreadySettledDeposit(c, dep));
    }
    if (dep.status !== 'active') return res.status(400).json({ error: 'Deposito sudah tidak aktif.' });
    const matured = Number(dep.mature_at) <= Date.now();
    const col = dep.currency === 'idr' ? 'usd' : 'gold';
    const back = round2(Number(dep.amount) + (matured ? Number(dep.interest) : 0));
    // v7.0.46: pokok + bunga (acuan USD) kembali sebagai unit lokal di
    // kurs SAAT INI — nilai Rupiah dipertahankan, lokalnya mengambang.
    const myCur = await homeCurrencyFor({ one }, c);
    const backLocal = dep.currency === 'idr' ? usdToLocal(back, myCur.rate) : back;
    const closed = await tx(async (t) => {
      const upd = await t.run("UPDATE deposits SET status = ?, closed_at = ? WHERE id = ? AND status = 'active'",
        [matured ? 'matured' : 'withdrawn', Date.now(), dep.id]);
      if (!upd.changes) return false;
      await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [backLocal, c.id]);
      return true;
    });
    if (!closed) {
      // Balapan dengan tick: deposito bisa berubah 'active' → 'matured'
      // DI ANTARA baca di atas dan UPDATE ini. Bila tick yang
      // memenangkannya, laporkan pencairan otomatis itu (tanpa kredit
      // ganda); hanya bila statusnya BUKAN 'matured' (mis. 'withdrawn'
      // oleh request lain) tolak 400.
      const fresh = await one('SELECT * FROM deposits WHERE id = ?', [dep.id]);
      if (fresh?.status === 'matured') return res.json(await alreadySettledDeposit(c, fresh));
      return res.status(400).json({ error: 'Deposito sudah tidak aktif.' });
    }
    res.json({
      ok: true, matured, amount: dep.amount, amountLocal: dep.currency === 'idr' ? usdToLocal(dep.amount, myCur.rate) : dep.amount,
      interest: matured ? dep.interest : 0, interestLocal: matured ? (dep.currency === 'idr' ? usdToLocal(dep.interest, myCur.rate) : dep.interest) : 0,
      returned: back, returnedLocal: backLocal, curCode: dep.currency === 'idr' ? myCur.code : null,
      message: matured
        ? `Deposito jatuh tempo — kembali ${fmtAmount(dep.currency, backLocal, myCur.code)} (pokok + bunga).`
        : `Tarik dini — kembali ${fmtAmount(dep.currency, backLocal, myCur.code)} (pokok saja, bunga hangus).`,
    });
  }));
}

// Cairkan deposito yang sudah jatuh tempo (dipanggil maybeTick tiap request
// — pola processDueTransfers). Idempotent: hanya baris yang masih 'active'
// yang dikreditkan; balapan antar proses aman.
// v7.0.46: pokok + bunga (acuan USD) kembali sebagai unit lokal pemilik di
// kurs SAAT CAIR — nilai Rupiah dipertahankan.
// v7.0.72: bunga deposito di BANK PEMAIN dibayar dari saldo PEMILIK bank
// (pola bunga tabungan di processBankDaily): bila saldo pemilik tidak
// cukup, bunga HANGUS (pokok tetap kembali penuh; kolom interest baris
// ditulis 0 supaya penarikan susulan tidak mengklaim bunga yang tidak
// dibayar) dan pemilik diberitahu sekali. Bank sistem: bunga tetap dari
// sistem seperti sebelumnya.
export async function processDueDeposits() {
  const due = await sql("SELECT * FROM deposits WHERE status = 'active' AND mature_at <= ? ORDER BY mature_at ASC LIMIT 50", [Date.now()]);
  for (const dep of due) {
    const col = dep.currency === 'idr' ? 'usd' : 'gold';
    const bank = await resolveBank(dep.bank).catch(() => null);
    let settled = false;
    let creditLocal = 0, creditCode = null, interestPaid = Number(dep.interest) || 0, interestForfeited = false;
    try {
      settled = await tx(async (t) => {
        const upd = await t.run("UPDATE deposits SET status = 'matured', closed_at = ? WHERE id = ? AND status = 'active'", [Date.now(), dep.id]);
        if (!upd.changes) return false;
        const depCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [dep.citizen_id]))?.home_region_id });
        if (bank?.kind === 'player' && interestPaid > 0) {
          const ownerRow = await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [bank.owner_id]);
          const ownerCur = await homeCurrencyFor(t, ownerRow || {});
          const interestOwnerLocal = dep.currency === 'idr' ? usdToLocal(interestPaid, ownerCur.rate) : interestPaid;
          const paid = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [interestOwnerLocal, bank.owner_id, interestOwnerLocal]);
          if (!paid.changes) {
            // Pemilik tidak cukup saldo: bunga hangus (pola processBankDaily).
            interestPaid = 0;
            interestForfeited = true;
            await t.run('UPDATE deposits SET interest = 0 WHERE id = ?', [dep.id]);
          } else {
            await t.run(`UPDATE player_banks SET ${dep.currency === 'idr' ? 'interest_paid_idr' : 'interest_paid_gold'} = ${dep.currency === 'idr' ? 'interest_paid_idr' : 'interest_paid_gold'} + ? WHERE code = ?`, [Number(dep.interest) || 0, bank.code]);
          }
        }
        const total = round2(Number(dep.amount) + interestPaid);
        if (dep.currency === 'idr') {
          creditLocal = usdToLocal(total, depCur.rate);
          creditCode = depCur.code;
        } else {
          creditLocal = total;
        }
        await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [creditLocal, dep.citizen_id]);
        return true;
      });
    } catch (e) {
      console.error('[deposit] gagal cairkan:', dep.id, e.message);
      continue;
    }
    if (!settled) continue;
    try {
      const bankName = bank?.name || dep.bank;
      await notify(dep.citizen_id, 'DEPOSIT', 'Deposito jatuh tempo',
        interestForfeited
          ? `Deposito di ${bankName} (${dep.term_days} hari) jatuh tempo — kembali ${fmtAmount(dep.currency, creditLocal, creditCode)} (pokok saja; bunga hangus karena bank tidak cukup dana).`
          : `Deposito di ${bankName} (${dep.term_days} hari) jatuh tempo — kembali ${fmtAmount(dep.currency, creditLocal, creditCode)} (pokok + bunga).`);
      if (interestForfeited && bank?.kind === 'player') {
        await notify(bank.owner_id, 'BANK', 'Bunga deposito hangus',
          `Deposito di ${bankName} jatuh tempo tapi saldomu tidak cukup membayar bunganya — bunga hangus, pokok tetap kembali ke penabung.`);
      }
    } catch (e) {
      console.error('[deposit] notifikasi gagal:', dep.id, e.message);
    }
  }
}
