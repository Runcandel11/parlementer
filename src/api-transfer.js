// ---------- TRANSFER ANTAR PEMAIN LEWAT BANK (v7.0.32) ----------
// Kirim UNIT LOKAL mata uang daerah pengirim (kolom `usd` dipakai ulang
// untuk unit lokal, v7.0.46) atau emas ke pemain lain lewat 3 bank fiktif
// dalam game — tiap bank beda biaya admin + kecepatan:
//   Bank Kilat Nusantara — instan, biaya 5%.
//   Bank Parlementer      — 1 jam, biaya 2%.
//   Bank Rakyat Bersatu   — 6 jam, biaya 0,5%.
// BANK PILIHAN (v7.0.33): transfer memakai bank pilihan PENGIRIM
// (citizens.bank_code, default 'parlementer') — ganti bank lewat
// POST /api/transfer/bank di #/transfer; lihat src/api-deposit.js.
// Biaya admin DITAMBAHKAN di atas jumlah: pengirim membayar jumlah + biaya,
// penerima menerima jumlah PENUH (dalam mata uang daerahnya sendiri —
// konversi lintas wilayah VIA RUPIAH: lokal_A × kurs_A ÷ kurs_B).
// Dana pengirim dipotong saat transfer DIBUAT (bukan saat tiba) — saldo
// tidak bisa dipakai dua kali selama transfer tertunda menunggu. Transfer
// instan langsung commit dalam satu transaksi; transfer tertunda disimpan
// di tabel `transfers` (skema 56) dan dicairkan processDueTransfers()
// yang dipanggil maybeTick tiap request. Nilai Rupiah transfer disimpan
// di transfers.amount_rp (v7.0.46, skema 60): pencairan + limit harian
// dihitung dari nilai Rupiah itu — jadi bila kurs bergerak selama
// penundaan, penerima tetap menerima nilai Rupiah yang sama (bukan
// jumlah lokal yang sama).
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
import { localToRupiah, rupiahToLocal } from './game.js';

export const TRANSFER_BANKS = [
  { id: 'kilat', name: 'Bank Kilat Nusantara', feePct: 0.05, delayMs: 0, delayLabel: 'Instan' },
  { id: 'parlementer', name: 'Bank Parlementer', feePct: 0.02, delayMs: 3600_000, delayLabel: '1 jam' },
  { id: 'rakyat', name: 'Bank Rakyat Bersatu', feePct: 0.005, delayMs: 6 * 3600_000, delayLabel: '6 jam' },
];
// Batas harian (per pengirim, per mata uang, per hari WIB): Rp5.000.000
// dan 500 emas. v7.0.46: limit 'idr' dihitung dalam RUPIAH dari
// transfers.amount_rp (baris legacy: amount × 18300).
export const TRANSFER_DAILY_LIMIT_IDR_RP = 5_000_000;
export const TRANSFER_DAILY_LIMIT_GOLD = 500;
export const TRANSFER_DAILY_LIMIT_IDR = TRANSFER_DAILY_LIMIT_IDR_RP / RP_PER_USD;

const round2 = (x) => Math.round(Number(x) * 100) / 100;
export function transferFee(bank, amount) {
  return round2(amount * bank.feePct);
}
// v7.0.46: amount 'idr' = unit lokal (code = kode mata uang daerah
// pemilik jumlah itu); legacy (tanpa code) → tampil Rupiah.
function fmtAmount(currency, amount, code) {
  return currency === 'idr' ? fmtLocalMoney(amount, code) : `${Number(amount).toLocaleString('id-ID', { maximumFractionDigits: 2 })} emas`;
}

export function registerTransfer(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Daftar bank + batas harian + bank pilihan pemain (dipakai halaman #/transfer).
  app.get('/api/transfer/banks', authRequired, citizenRequired, r(async (req, res) => {
    const myBank = TRANSFER_BANKS.find((b) => b.id === (req.citizen.bank_code || 'parlementer')) || TRANSFER_BANKS[1];
    res.json({
      banks: TRANSFER_BANKS.map((b) => ({ id: b.id, name: b.name, feePct: b.feePct, delayMs: b.delayMs, delayLabel: b.delayLabel })),
      myBank: { id: myBank.id, name: myBank.name },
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
  // BANK PILIHAN (v7.0.33): transfer memakai bank pilihan PENGIRIM
  // (citizens.bank_code) — biaya + kecepatan bank itu yang berlaku. Field
  // `bank` di body diabaikan (dulu per-transfer; kini ganti bank lewat
  // POST /api/transfer/bank di halaman #/transfer).
  app.post('/api/transfer', authRequired, citizenRequired, r(async (req, res) => {
    const { currency, receiver_id, amount } = req.body || {};
    const c = req.citizen;
    if (!['idr', 'gold'].includes(currency)) return res.status(400).json({ error: 'Mata uang tidak dikenal.' });
    const bank = TRANSFER_BANKS.find((b) => b.id === (c.bank_code || 'parlementer')) || TRANSFER_BANKS[1];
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
    const fee = transferFee(bank, amt);
    const total = round2(amt + fee);
    const col = currency === 'idr' ? 'usd' : 'gold';
    const dayKey = wibDateStr();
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
    const deliverAt = now + bank.delayMs;
    const instant = bank.delayMs === 0;
    const amountRp = currency === 'idr' ? localToRupiah(amt, senderCur.rate) : null;
    const transferId = await tx(async (t) => {
      const upd = await t.run(`UPDATE citizens SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [total, c.id, total]);
      if (!upd.changes) throw Object.assign(new Error('Saldo tidak cukup (jumlah + biaya admin).'), { status: 400 });
      const ins = await t.run(`INSERT INTO transfers (sender_id, receiver_id, currency, amount, amount_rp, fee, bank, status, day_key, created_at, deliver_at, delivered_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        [c.id, receiver.id, currency, amt, amountRp, fee, bank.id, instant ? 'done' : 'pending', dayKey, now, deliverAt, instant ? now : 0]);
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
    if (instant) {
      await notify(receiver.id, 'TRANSFER', 'Transfer masuk',
        `${c.username || 'Seorang warga'} mengirimmu ${fmtAmount(currency, transferId.receiverAmount, transferId.receiverCode)} via ${bank.name} (biaya admin ditanggung pengirim).`);
    }
    res.json({ ok: true, id: transferId.id, status: instant ? 'done' : 'pending', fee, deliverAt, amountRp, receiverAmount: transferId.receiverAmount, receiverCode: transferId.receiverCode });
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
        fee: x.fee, bank: x.bank, status: x.status, created_at: x.created_at,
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
      const bank = TRANSFER_BANKS.find((b) => b.id === tr.bank);
      await notify(tr.receiver_id, 'TRANSFER', 'Transfer masuk',
        `${sender?.username || 'Seorang warga'} mengirimmu ${fmtAmount(tr.currency, creditAmount, creditCode)} via ${bank?.name || tr.bank} — dana sudah masuk.`);
    } catch (e) {
      console.error('[transfer] notifikasi gagal:', tr.id, e.message);
    }
  }
}
