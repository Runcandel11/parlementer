// Leaderboard Chat harian (v7.0.14, perintah pemilik 29 Nov 2026 14:36 WIB +
// koreksi 14:39 WIB "harian bro itu, gada batas pesan, asal pesan nya real").
//
// Aturan (keputusan pemilik):
// - Periode HARIAN, reset 00:00 WIB. Hari = tanggal kalender WIB.
// - TIDAK ADA batas jumlah pesan yang dihitung.
// - Pesan "real" (dihitung) bila: ≥5 karakter (setelah trim), jeda ≥30 detik
//   dari pesan terhitung sebelumnya pemain itu, dan teks yang sama persis
//   dari pemain yang sama dalam 1 jam tidak dihitung lagi. Admin & CS
//   tidak masuk leaderboard; pemain ter-ban tidak dihitung. Pesan tetap
//   terkirim normal
//   — hanya penghitungannya yang disaring.
// - Hadiah OTOMATIS untuk juara hari KEMARIN: 1 = 300 emas, 2 = 200 emas,
//   3 = 100 emas, via tick harian + notifikasi HADIAH. Syarat juara: ≥10
//   pesan terhitung/hari; peringkat kosong bila tidak ada yang memenuhi
//   syarat. Idempotent: tabel chat_day_rewards (UNIQUE ganda) + cek sebelum
//   grant; tick boleh jalan dua kali tanpa dobel hadiah.
// - Tie-break deterministik: jumlah DESC, lalu waktu pesan terhitung pertama
//   hari itu ASC.
// - Cakupan v1 = chat global (room 'global' di #/chat) saja. Chat partai /
//   DM / ruangan lain tidak dihitung (follow-up).
import { sql, one, tx } from './db.js';
import { CHAT_LB_MIN_CHARS, CHAT_LB_COOLDOWN_MS, CHAT_LB_DUP_MS, CHAT_LB_MIN_DAILY, CHAT_LB_PRIZES } from './game.js';

// Tanggal kalender WIB (YYYY-MM-DD) dari epoch ms. WIB = UTC+7, tanpa
// library tanggal — geser epoch lalu ambil tanggal UTC-nya.
export function wibDateStr(ts = Date.now()) {
  return new Date(ts + 7 * 3600_000).toISOString().slice(0, 10);
}

// Hitung satu pesan chat global untuk leaderboard. Dipanggil DI DALAM
// transaksi kirim pesan yang sama (atomic, anti-race) — t adalah handle tx.
// citizen = baris citizens yang SUDAH dikunci (forUpdate) oleh pemanggil;
// text sudah di-trim oleh pemanggil. Mengembalikan true bila dihitung.
export async function countChatForLeaderboard(t, { citizen, text, excludeId = -1, now = Date.now() }) {
  if (!text || text.length < CHAT_LB_MIN_CHARS) return false;
  const user = await t.one('SELECT is_admin, is_banned, is_cs_agent FROM users WHERE id = ?', [citizen.user_id]);
  if (user?.is_admin) return false;
  if (user?.is_banned) return false;
  if (user?.is_cs_agent) return false;
  const day = wibDateStr(now);
  const row = await t.one('SELECT * FROM chat_day_counts WHERE user_id = ? AND day_start = ?', [citizen.user_id, day]);
  // Cooldown penghitungan: < 30 detik dari pesan terhitung sebelumnya.
  if (row && now - Number(row.last_counted_at || 0) < CHAT_LB_COOLDOWN_MS) return false;
  // Duplikat: teks yang sama persis dari pemain yang sama dalam 1 jam.
  // excludeId = id pesan yang BARU SAJA dimasukkan dalam tx ini — tanpa
  // itu pesan ini menemukan dirinya sendiri sebagai "duplikat" (created_at
  // INSERT selalu < now helper yang dipanggil milidetik setelahnya) dan
  // pesan pertama tidak pernah terhitung.
  const dup = await t.one(
    "SELECT id FROM chat_messages WHERE citizen_id = ? AND room = 'global' AND content = ? AND created_at > ? AND created_at < ? AND id <> ? LIMIT 1",
    [citizen.id, text, now - CHAT_LB_DUP_MS, now, excludeId ?? -1]);
  if (dup) return false;
  if (!row) {
    await t.run('INSERT INTO chat_day_counts (user_id, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?)',
      [citizen.user_id, day, 1, now, now]);
  } else {
    await t.run('UPDATE chat_day_counts SET count = count + 1, last_counted_at = ? WHERE user_id = ? AND day_start = ?',
      [now, citizen.user_id, day]);
  }
  return true;
}

// Data untuk GET /api/chat-leaderboard: Top 10 hari berjalan (WIB) +
// juara hari kemarin. Tanpa data pribadi selain nama/gelar yang memang
// tampil publik di chat.
export async function getChatLeaderboard() {
  const today = wibDateStr();
  const yesterday = wibDateStr(Date.now() - 86400000);
  const topRows = await sql(
    `SELECT cdc.user_id, cdc.count, u.username, c.title
     FROM chat_day_counts cdc JOIN users u ON u.id = cdc.user_id JOIN citizens c ON c.user_id = cdc.user_id
     WHERE cdc.day_start = ? AND u.is_admin = 0 AND u.is_banned = 0 AND u.is_cs_agent = 0
     ORDER BY cdc.count DESC, cdc.first_counted_at ASC LIMIT 10`,
    [today]);
  const winnerRows = await sql(
    `SELECT cdr.rank, cdr.gold, u.username, cdc.count
     FROM chat_day_rewards cdr JOIN users u ON u.id = cdr.user_id
     LEFT JOIN chat_day_counts cdc ON cdc.user_id = cdr.user_id AND cdc.day_start = cdr.day_start
     WHERE cdr.day_start = ? AND u.is_cs_agent = 0 ORDER BY cdr.rank ASC`,
    [yesterday]);
  return {
    day: today,
    top: topRows.map((r, i) => ({ rank: i + 1, user_id: Number(r.user_id), name: r.username, title: r.title ?? null, count: Number(r.count) })),
    yesterday: {
      day: yesterday,
      winners: winnerRows.map((r) => ({ rank: Number(r.rank), name: r.username, gold: Number(r.gold), count: r.count == null ? null : Number(r.count) })),
    },
  };
}

// Berikan hadiah juara hari KEMARIN (dan hari-hari sebelumnya yang
// terlewat) — dipanggil tick harian. Untuk tiap hari yang sudah berakhir
// (day_start < hari WIB ini) dan belum ada baris hadiahnya: ambil top 3
// (syarat ≥10 pesan, admin/banned disaring), beri emas + catat reward +
// notifikasi HADIAH dalam SATU transaksi per hari. Hari tanpa yang
// memenuhi syarat: tidak ada hadiah, tidak ada baris — dicek lagi tick
// berikutnya (murah). Aman dipanggil dua kali: UNIQUE ganda di
// chat_day_rewards menolak dobel; balapan antar proses ditelan.
export async function grantChatDayRewards() {
  const today = wibDateStr();
  const days = await sql('SELECT DISTINCT day_start FROM chat_day_counts WHERE day_start < ? ORDER BY day_start ASC', [today]);
  for (const { day_start } of days) {
    try {
      const done = await one('SELECT 1 FROM chat_day_rewards WHERE day_start = ? LIMIT 1', [day_start]);
      if (done) continue;
      const top = await sql(
        `SELECT cdc.user_id, cdc.count, cdc.first_counted_at, c.id AS citizen_id
         FROM chat_day_counts cdc JOIN users u ON u.id = cdc.user_id JOIN citizens c ON c.user_id = cdc.user_id
         WHERE cdc.day_start = ? AND cdc.count >= ? AND u.is_admin = 0 AND u.is_banned = 0 AND u.is_cs_agent = 0
         ORDER BY cdc.count DESC, cdc.first_counted_at ASC LIMIT 3`,
        [day_start, CHAT_LB_MIN_DAILY]);
      if (!top.length) continue;
      const now = Date.now();
      await tx(async (t) => {
        for (let i = 0; i < top.length; i++) {
          const prize = CHAT_LB_PRIZES[i];
          await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [prize, top[i].citizen_id]);
          await t.run('INSERT INTO chat_day_rewards (day_start, user_id, rank, gold, granted_at) VALUES (?,?,?,?,?)',
            [day_start, top[i].user_id, i + 1, prize, now]);
          await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
            [top[i].citizen_id, 'HADIAH', `🏆 Juara #${i + 1} Chat Kemarin!`,
             `Kamu mengirim ${top[i].count} pesan di chat global kemarin — hadiah +${prize} emas sudah masuk.`, now]);
        }
      });
    } catch (e) {
      if (/UNIQUE constraint|23505/i.test(e.message || '')) continue;
      console.error('[chat-leaderboard] gagal grant hari ' + day_start + ':', e.message);
    }
  }
}
