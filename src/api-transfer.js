// ---------- TRANSFER ANTAR PEMAIN LEWAT BANK (v7.0.32; v7.0.72 paket bank v2) ----------
// Kirim UNIT LOKAL mata uang daerah pengirim (kolom `usd` dipakai ulang
// untuk unit lokal, v7.0.46) atau emas ke pemain lain lewat bank —
// kecepatan transfer DIPILIH PENGIRIM per transfer (bukan lagi kecepatan
// bank pilihannya): tiga tier mengikuti bank sistem:
//   Instan (Kilat) — 1 jam (Parlementer) — 6 jam (Rakyat).
// ALUR UANG v7.0.72 (perintah pemilik 2 Des 2026):
//   - FEE TRANSFER ANTAR REKENING: flat 1% dari jumlah, DIBAYAR PENGIRIM
//     di atas jumlah; masuk ke BANK sebagai pendapatan (bank pemain → saldo
//     pemilik bank, kolom player_banks.fee_earned_*; bank sistem → kas
//     negara pengirim / treasury, pola yang sama dengan bunga pinjaman).
//   - BIAYA KECEPATAN: tier.feePct × jumlah (instan 5% / 1 jam 2% /
//     6 jam 0,5%), DITANGGUNG BANK — dipotong dari saldo pemilik bank
//     (bank pemain) atau hangus ke sistem (bank sistem). Bila saldo pemilik
//     tidak cukup menanggung kecepatan yang dipilih, transfer DITOLAK
//     (pilih kecepatan lebih lambat) — tidak ada utang.
//   - Penerima tetap menerima jumlah PENUH (dalam mata uang daerahnya
//     sendiri — konversi lintas wilayah VIA RUPIAH).
// Dana pengirim dipotong saat transfer DIBUAT (bukan saat tiba) — saldo
// tidak bisa dipakai dua kali selama transfer tertunda menunggu. Transfer
// instan langsung commit dalam satu transaksi; transfer tertunda disimpan
// di tabel `transfers` (skema 56; v7.0.72: + kolom speed_fee/speed_tier,
// skema 68) dan dicairkan processDueTransfers() yang dipanggil maybeTick
// tiap request. Nilai Rupiah transfer disimpan di transfers.amount_rp
// (v7.0.46, skema 60): pencairan + limit harian dihitung dari nilai
// Rupiah itu — jadi bila kurs bergerak selama penundaan, penerima tetap
// menerima nilai Rupiah yang sama (bukan jumlah lokal yang sama).
//
// Aturan yang disengaja:
//   - Pengirim HARUS berkewarganegaraan (punya negara). Sejalan dengan
//     desain KTP (v7.0.22): tanpa kewarganegaraan = tanpa KTP = tidak bisa
//     memakai bank. Penerima cukup warga biasa (uang tinggal masuk).
//   - Transfer masuk TIDAK kena pajak penghasilan: ini pemindahan uang yang
//     sudah dimiliki, bukan pemasukan baru — sama seperti Valas yang
//     dibebaskan pajak. (Pajak penghasilan hanya memotong pemasukan baru:
//     gaji, penjualan pasar, hadiah misi, dst.)
//   - Batas harian per pengirim per mata uang (jumlah saja, tanpa biaya):
//     Rp5.000.000 dan 500 emas per hari WIB. Hitungannya memakai day_key
//     (tanggal WIB) — transfer tertunda ikut terhitung sejak dibuat karena
//     dananya sudah dipotong.
//   - Anti-abuse: semua transfer tercatat di tabel `transfers` (log),
//     tidak bisa ke diri sendiri, saldo dicek atomik (UPDATE bersyarat
//     `... AND <kolom> >= ?`, pola fx/offer) supaya dua transfer paralel
//     tidak bisa menguras saldo yang sama.
//   - Pencairan tertunda idempotent: UPDATE status='done' bersyarat
//     `AND status='pending'` — bila dua proses tick balapan, hanya satu
//     yang berhasil mengkredit penerima.
import { sql, one, tx } from './db.js';
import { authRequired, citizenRequired, RP_PER_USD, fmtRp, fmtIDR, fmtLocalMoney, homeCurrencyFor, publicId } from './util.js';
import { getMyCountry, notify } from './api-civic.js';
import { wibDateStr } from './chat-missions.js';
import { localToRupiah, rupiahToLocal, localToUsd, usdToLocal } from './game.js';
import { TRANSFER_BANKS, resolveBank } from './banks.js';
export { TRANSFER_BANKS } from './banks.js';

// v7.0.72: kecepatan transfer = TIER yang dipilih pengirim per transfer
// (id tier = id bank sistem yang namanya dipakai: kilat/parlementer/
// rakyat). feePct tier = BIAYA KECEPATAN yang ditanggung bank, BUKAN
// pengirim. Fee yang dibayar pengirim = flat TRANSFER_ACCOUNT_FEE_PCT.
export const TRANSFER_ACCOUNT_FEE_PCT = 0.01; // 1% flat per transfer antar rekening
export function speedTierFor(id) {
  return TRANSFER_BANKS.find((b) => b.id === id) || TRANSFER_BANKS[1];
}
export function transferAccountFee(amount) {
  return round2(amount * TRANSFER_ACCOUNT_FEE_PCT);
}
export function transferSpeedFee(tier, amount) {
  return round2(amount * tier.feePct);
}
// Batas harian (per pengirim, per mata uang, per hari WIB): Rp5.000.000
// dan 500 emas. v7.0.46: limit 'idr' dihitung dalam RUPIAH dari
// transfers.amount_rp (baris legacy: amount × 18300).
export const TRANSFER_DAILY_LIMIT_IDR_RP = 5_000_000;
export const TRANSFER_DAILY_LIMIT_GOLD = 500;
export const TRANSFER_DAILY_LIMIT_IDR = TRANSFER_DAILY_LIMIT_IDR_RP / RP_PER_USD;

const round2 = (x) => Math.round(Number(x) * 100) / 100;
// v7.0.46: amount 'idr' = unit lokal (code = kode mata uang daerah
// pemilik jumlah itu); legacy (tanpa code) → tampil Rupiah.
function fmtAmount(currency, amount, code) {
  return currency === 'idr' ? fmtLocalMoney(amount, code) : `${Number(amount).toLocaleString('id-ID', { maximumFractionDigits: 2 })} emas`;
}

export function registerTransfer(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Daftar bank + batas harian + bank pilihan pemain (dipakai halaman #/transfer).
  // v7.0.72: `banks` = SEMUA bank (sistem + pemain) supaya radio BANK
  // PILIHANMU menampilkan bank pemain yang sebenarnya dipilih (bukan
  // fallback Parlementer); `speedTiers` = 3 tier kecepatan transfer;
  // `accountFeePct` = fee transfer antar rekening (flat, dibayar pengirim).
  app.get('/api/transfer/banks', authRequired, citizenRequired, r(async (req, res) => {
    const myBank = (await resolveBank(req.citizen.bank_code || 'parlementer')) || TRANSFER_BANKS[1];
    const rows = await sql(`SELECT pb.*, u.username AS owner_name FROM player_banks pb
      JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = pb.owner_id) ORDER BY pb.created_at ASC`);
    const banks = TRANSFER_BANKS.map((b) => ({ id: b.id, name: b.name, kind: 'system', owner_name: null, feePct: b.feePct, delayMs: b.delayMs, delayLabel: b.delayLabel }));
    for (const row of rows) {
      banks.push({ id: row.code, name: row.name, kind: 'player', owner_name: row.owner_name, feePct: null, delayMs: null, delayLabel: null });
    }
    res.json({
      banks,
      myBank: { id: myBank.code, name: myBank.name, kind: myBank.kind },
      speedTiers: TRANSFER_BANKS.map((b) => ({ id: b.id, name: b.name, feePct: b.feePct, delayMs: b.delayMs, delayLabel: b.delayLabel })),
      accountFeePct: TRANSFER_ACCOUNT_FEE_PCT,
      limits: { idrRp: TRANSFER_DAILY_LIMIT_IDR_RP, gold: TRANSFER_DAILY_LIMIT_GOLD },
    });
  }));

  // Cari penerima: nama pemain (LIKE) atau PL-ID (PL-000123 / 123).
  app.get('/api/transfer/search', authRequired, citizenRequired, r(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ results: [] });
    const plMatch = q.match(/^PL-?0*(\d+)$/i);
    let rows;
    if (plMatch) {
      rows = await sql(`SELECT c.id, c.level, u.username FROM citizens c JOIN users u ON u.id = c.user_id
        WHERE c.id = ? AND u.is_banned = 0 LIMIT 1`, [Number(plMatch[1])]);
    } else {
      rows = await sql(`SELECT c.id, c.level, u.username FROM citizens c JOIN users u ON u.id = c.user_id
        WHERE u.username LIKE ? AND u.is_banned = 0 ORDER BY u.username ASC LIMIT 10`, [`%${q}%`]);
    }
    const me = req.citizen.id;
    res.json({ results: rows.filter((x) => x.id !== me).map((x) => ({ id: x.id, username: x.username, plId: publicId(x.id), level: x.level })) });
  }));

  // Buat transfer: potong saldo pengirim sekarang; kredit penerima langsung
  // (instan) atau saat jatuh tempo (tertunda, lewat processDueTransfers).
  // v7.0.72: kecepatan DIPILIH PENGIRIM per transfer (body.speed =
  // 'kilat' | 'parlementer' | 'rakyat'; default 'parlementer' bila tidak
  // dikirim — klien lama tetap jalan). Bank pilihan pengirim (resolveBank,
  // BUKAN fallback Parlementer untuk bank pemain) menentukan SIAPA yang
  // menanggung biaya kecepatan + menerima fee transfer. Field `bank` di
  // body tetap diabaikan.
  app.post('/api/transfer', authRequired, citizenRequired, r(async (req, res) => {
    const { currency, receiver_id, amount, speed } = req.body || {};
    const c = req.citizen;
    if (!['idr', 'gold'].includes(currency)) return res.status(400).json({ error: 'Mata uang tidak dikenal.' });
    const bank = (await resolveBank(c.bank_code || 'parlementer')) || { code: 'parlementer', name: 'Bank Parlementer', kind: 'system', owner_id: null };
    const tier = speedTierFor(speed);
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ error: 'Jumlah harus lebih dari 0.' });
    const receiver = await one('SELECT c.*, u.username FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [Number(receiver_id)]);
    if (!receiver) return res.status(404).json({ error: 'Penerima tidak ditemukan.' });
    if (receiver.id === c.id) return res.status(400).json({ error: 'Tidak bisa transfer ke diri sendiri.' });
    // Syarat bank: pengirim harus berkewarganegaraan (lihat header file).
    const myCountry = await getMyCountry({ one }, c);
    if (!myCountry) return res.status(400).json({ error: 'Transfer bank butuh kewarganegaraan — dirikan atau gabung negara dulu.' });
    // v7.0.46: jumlah + biaya dalam UNIT LOKAL pengirim; nilai Rupiah
    // transfer disimpan di amount_rp (dipakai pencairan + limit harian).
    const senderCur = await homeCurrencyFor({ one }, c);
    // v7.0.72: fee antar rekening (flat 1%) dibayar PENGIRIM di atas
    // jumlah; biaya kecepatan (tier) DITANGGUNG BANK.
    const fee = transferAccountFee(amt);
    const speedFee = transferSpeedFee(tier, amt);
    const total = round2(amt + fee);
    const col = currency === 'idr' ? 'usd' : 'gold';
    const dayKey = wibDateStr();
    // Kurs pemilik bank (untuk konversi fee + biaya kecepatan, pola yang
    // sama dengan bunga tabungan di processBankDaily).
    let ownerCur = senderCur;
    if (bank.kind === 'player') {
      const ownerRow = await one('SELECT home_region_id FROM citizens WHERE id = ?', [bank.owner_id]);
      if (!ownerRow) return res.status(400).json({ error: 'Pemilik bank tidak ditemukan.' });
      ownerCur = await homeCurrencyFor({ one }, ownerRow);
    }
    if (currency === 'idr') {
      const used = await one("SELECT COALESCE(SUM(COALESCE(amount_rp, amount * 18300)),0) AS s FROM transfers WHERE sender_id = ? AND currency = 'idr' AND day_key = ?", [c.id, dayKey]);
      const amtRp = localToRupiah(amt, senderCur.rate);
      if (Number(used?.s || 0) + amtRp > TRANSFER_DAILY_LIMIT_IDR_RP + 1e-9) {
        return res.status(400).json({ error: `Batas transfer harian terlampaui (${fmtIDR(TRANSFER_DAILY_LIMIT_IDR_RP)} per hari).` });
      }
    } else {
      const used = await one('SELECT COALESCE(SUM(amount),0) AS s FROM transfers WHERE sender_id = ? AND currency = ? AND day_key = ?', [c.id, currency, dayKey]);
      if (Number(used?.s || 0) + amt > TRANSFER_DAILY_LIMIT_GOLD + 1e-9) {
        return res.status(400).json({ error: `Batas transfer harian terlampaui (${TRANSFER_DAILY_LIMIT_GOLD} emas per hari).` });
      }
    }
    const now = Date.now();
    const deliverAt = now + tier.delayMs;
    const instant = tier.delayMs === 0;
    const amountRp = currency === 'idr' ? localToRupiah(amt, senderCur.rate) : null;
    // v7.0.72 ALUR UANG (semua dalam SATU transaksi): pengirim membayar
    // jumlah + fee antar rekening (1%); fee masuk ke BANK (pemilik bank /
    // kas negara bila bank sistem); biaya kecepatan dipotong dari BANK
    // (pemilik bank; bank sistem = hangus ke sistem). Bila pemilik bank
    // tidak cukup saldo menanggung kecepatan yang dipilih → 400 (tidak
    // ada utang; pengirim bisa pilih tier lebih lambat).
    const feeUsd = currency === 'idr' ? localToUsd(fee, senderCur.rate) : fee;
    const speedFeeUsd = currency === 'idr' ? localToUsd(speedFee, senderCur.rate) : speedFee;
    const feeOwnerLocal = currency === 'idr' ? usdToLocal(feeUsd, ownerCur.rate) : fee;
    const speedOwnerLocal = currency === 'idr' ? usdToLocal(speedFeeUsd, ownerCur.rate) : speedFee;
    let transferId;
    try {
      transferId = await tx(async (t) => {
        const upd = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [total, c.id, total]);
        if (!upd.changes) throw Object.assign(new Error('Saldo tidak cukup (jumlah + fee transfer).'), { status: 400 });
        if (bank.kind === 'player') {
          if (fee > 0) {
            await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [feeOwnerLocal, bank.owner_id]);
            await t.run(`UPDATE player_banks SET ${currency === 'idr' ? 'fee_earned_idr' : 'fee_earned_gold'} = ${currency === 'idr' ? 'fee_earned_idr' : 'fee_earned_gold'} + ? WHERE code = ?`, [feeUsd, bank.code]);
          }
          if (speedFee > 0) {
            const paid = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [speedOwnerLocal, bank.owner_id, speedOwnerLocal]);
            if (!paid.changes) throw Object.assign(new Error(`Bank ${bank.name} tidak cukup dana menanggung biaya kecepatan ${tier.delayLabel} (${fmtAmount(currency, speedFee, senderCur.code)}) — pilih kecepatan lebih lambat.`), { status: 400 });
          }
        } else if (fee > 0 && myCountry) {
          // Bank sistem: fee masuk kas negara pengirim (pola bunga pinjaman).
          const tcol = currency === 'idr' ? 'treasury_usd' : 'treasury';
          await t.run(`UPDATE country SET ${tcol} = ${tcol} + ? WHERE id = ?`, [feeUsd, myCountry.id]);
          await t.run("INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id",
            ['fee_transfer', currency === 'idr' ? 'usd' : 'gold', feeUsd, `Fee transfer ${c.username || ''} via ${bank.name}`, myCountry.id, now]);
        }
        const ins = await t.run(`INSERT INTO transfers (sender_id, receiver_id, currency, amount, amount_rp, fee, bank, status, day_key, created_at, deliver_at, delivered_at, speed_fee, speed_tier)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
          [c.id, receiver.id, currency, amt, amountRp, fee, bank.code, instant ? 'done' : 'pending', dayKey, now, deliverAt, instant ? now : 0, speedFee, tier.id]);
        let receiverAmount = null, receiverCode = null;
        if (instant) {
          // v7.0.46: penerima menerima nilai Rupiah yang sama, dalam mata
          // uang daerahnya sendiri (via Rp: lokal_A × kurs_A ÷ kurs_B).
          const receiverCur = await homeCurrencyFor(t, receiver);
          receiverAmount = currency === 'idr' ? rupiahToLocal(amountRp, receiverCur.rate) : amt;
          receiverCode = currency === 'idr' ? receiverCur.code : null;
          await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [receiverAmount, receiver.id]);
        }
        return { id: ins.id, receiverAmount, receiverCode };
      });
    } catch (e) {
      if (e.status === 400) return res.status(400).json({ error: e.message });
      throw e;
    }
    if (instant) {
      await notify(receiver.id, 'TRANSFER', 'Transfer masuk',
        `${c.username || 'Seorang warga'} mengirimmu ${fmtAmount(currency, transferId.receiverAmount, transferId.receiverCode)} via ${bank.name} (${tier.delayLabel}).`);
    }
    res.json({ ok: true, id: transferId.id, status: instant ? 'done' : 'pending', fee, speedTier: tier.id, speedFee, speedBorneBy: bank.name, deliverAt, amountRp, receiverAmount: transferId.receiverAmount, receiverCode: transferId.receiverCode });
  }));

  // Riwayat: terkirim + diterima, terbaru dulu (maks 30).
  app.get('/api/transfer/history', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen.id;
    const sent = await sql(`SELECT t.*, u.username AS other_name FROM transfers t
      JOIN citizens c ON c.id = t.receiver_id JOIN users u ON u.id = c.user_id
      WHERE t.sender_id = ? ORDER BY t.created_at DESC LIMIT 30`, [me]);
    const received = await sql(`SELECT t.*, u.username AS other_name FROM transfers t
      JOIN citizens c ON c.id = t.sender_id JOIN users u ON u.id = c.user_id
      WHERE t.receiver_id = ? ORDER BY t.created_at DESC LIMIT 30`, [me]);
    const all = [
      ...sent.map((x) => ({ ...x, direction: 'out' })),
      ...received.map((x) => ({ ...x, direction: 'in' })),
    ].sort((a, b) => b.created_at - a.created_at).slice(0, 30)
      .map((x) => ({
        id: x.id, direction: x.direction, currency: x.currency, amount: x.amount,
        // v7.0.46: amount 'idr' = unit lokal PENGIRIM saat dibuat;
        // amountRp = nilai Rupiah-nya (NULL = baris legacy pra-7.0.46,
        // amount dihitung sebagai USD). Klien menampilkan: keluar →
        // fmtMoney(amount, kode sendiri); masuk →
        // fmtMoney(amountRp ÷ kurs sendiri, kode sendiri).
        amountRp: x.amount_rp ?? (x.currency === 'idr' ? x.amount * 18300 : null),
        unit: x.currency === 'gold' ? 'gold' : (x.amount_rp != null ? 'local' : 'usd'),
        fee: x.fee, speedFee: x.speed_fee ?? null, speedTier: x.speed_tier ?? null,
        bank: x.bank, status: x.status, created_at: x.created_at,
        deliver_at: x.deliver_at, delivered_at: x.delivered_at,
        other_name: x.other_name, other_plId: publicId(x.direction === 'out' ? x.receiver_id : x.sender_id),
      }));
    res.json({ transfers: all });
  }));
}

// Cairkan transfer tertunda yang sudah jatuh tempo (dipanggil maybeTick
// tiap request — pola grantChatDayRewards). Idempotent: hanya baris yang
// masih 'pending' yang dikreditkan; balapan antar proses aman.
// v7.0.46: penerima menerima nilai RUPIAH transfer (amount_rp; legacy:
// amount × 18300) dalam mata uang daerahnya di kurs SAAT CAIR — bukan
// jumlah lokal pengirim. Emas tidak berubah.
export async function processDueTransfers() {
  const due = await sql("SELECT * FROM transfers WHERE status = 'pending' AND deliver_at <= ? ORDER BY deliver_at ASC LIMIT 50", [Date.now()]);
  for (const tr of due) {
    const col = tr.currency === 'idr' ? 'usd' : 'gold';
    let delivered = false;
    let creditAmount = tr.amount, creditCode = null;
    try {
      delivered = await tx(async (t) => {
        const upd = await t.run("UPDATE transfers SET status = 'done', delivered_at = ? WHERE id = ? AND status = 'pending'", [Date.now(), tr.id]);
        if (!upd.changes) return false;
        if (tr.currency === 'idr') {
          const receiverCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [tr.receiver_id]))?.home_region_id });
          const amountRp = tr.amount_rp ?? tr.amount * 18300;
          creditAmount = rupiahToLocal(amountRp, receiverCur.rate);
          creditCode = receiverCur.code;
        }
        await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [creditAmount, tr.receiver_id]);
        return true;
      });
    } catch (e) {
      console.error('[transfer] gagal cairkan:', tr.id, e.message);
      continue;
    }
    if (!delivered) continue;
    try {
      const sender = await one('SELECT u.username FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [tr.sender_id]);
      const bank = await resolveBank(tr.bank);
      await notify(tr.receiver_id, 'TRANSFER', 'Transfer masuk',
        `${sender?.username || 'Seorang warga'} mengirimmu ${fmtAmount(tr.currency, creditAmount, creditCode)} via ${bank?.name || tr.bank} — dana sudah masuk.`);
    } catch (e) {
      console.error('[transfer] notifikasi gagal:', tr.id, e.message);
    }
  }
}
