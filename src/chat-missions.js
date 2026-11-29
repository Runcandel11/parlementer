// Misi harian wajib chat (v6.0.39): hitung pesan per room per hari WIB.
//
// Perintah pemilik 29 Nov 2026: kirim 5 pesan di Obrolan Global + 5 pesan
// di Obrolan Indonesia per hari, reset 00:00 WIB. Pola mengikuti
// chat_day_counts milik leaderboard chat (tabel per-hari keyed tanggal WIB,
// hitung di dalam transaksi kirim pesan yang sama) — tapi per room, dan
// dengan aturan hitung misi 'chat' yang sudah ada (bukan aturan leaderboard):
//   - minimal 3 kata (CHAT_COUNT_MIN_WORDS);
//   - jeda ≥30 detik dari pesan terhitung sebelumnya di room itu
//     (CHAT_COUNT_WINDOW_MS);
//   - teks yang sama persis dari pemain yang sama di room yang sama dalam
//     1 jam tidak dihitung lagi (CHAT_MISSION_DUP_MS);
//   - cap 5 per room per hari (target misi).
// Room lain (wilayah/partai/sidang/perang) tidak dihitung. Admin tidak
// dikecualikan (konsisten dengan misi 'chat' yang sudah ada — misi itu
// personal, bukan kompetisi).
import { one } from './db.js';
import { CHAT_COUNT_MIN_WORDS, CHAT_COUNT_WINDOW_MS, CHAT_MISSION_DUP_MS } from './game.js';

// Tanggal kalender WIB (YYYY-MM-DD) dari epoch ms. WIB = UTC+7, tanpa
// library tanggal — geser epoch lalu ambil tanggal UTC-nya.
export function wibDateStr(ts = Date.now()) {
  return new Date(ts + 7 * 3600_000).toISOString().slice(0, 10);
}

// Kunci klaim misi tetap di mission_claims — day-scoped supaya hapusan
// mission_claims oleh tick harian (07:00 WIB, tanggal UTC) tidak
// memungkinkan klaim ganda di hari WIB yang sama.
export function fixedMissionClaimKey(key, day = wibDateStr()) {
  return `${key}:${day}`;
}

// Hitung satu pesan untuk misi chat room-nya. Dipanggil DI DALAM transaksi
// kirim pesan yang sama (atomic, anti-race) — t adalah handle tx.
// citizen = baris citizens pemanggil; text sudah di-trim oleh pemanggil.
// excludeId = id pesan yang BARU SAJA dimasukkan dalam tx ini (tanpa itu
// pesan ini menemukan dirinya sendiri sebagai "duplikat" dan pesan pertama
// tidak pernah terhitung — pelajaran leaderboard chat).
// Mengembalikan true bila pesan ini menaikkan hitungan (cap 5).
export async function countChatRoom(t, { citizen, room, text, excludeId = -1, now = Date.now() }) {
  if (room !== 'global' && room !== 'indonesia') return false;
  const words = (text || '').split(/\s+/).filter(Boolean).length;
  if (words < CHAT_COUNT_MIN_WORDS) return false;
  const day = wibDateStr(now);
  const row = await t.one('SELECT * FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [citizen.user_id, room, day]);
  // Cooldown penghitungan: < 30 detik dari pesan terhitung sebelumnya.
  if (row && now - Number(row.last_counted_at || 0) < CHAT_COUNT_WINDOW_MS) return false;
  // Duplikat: teks yang sama persis dari pemain yang sama di room yang sama
  // dalam 1 jam.
  const dup = await t.one(
    'SELECT id FROM chat_messages WHERE citizen_id = ? AND room = ? AND content = ? AND created_at > ? AND created_at < ? AND id <> ? LIMIT 1',
    [citizen.id, room, text, now - CHAT_MISSION_DUP_MS, now, excludeId ?? -1]);
  if (dup) return false;
  if (Number(row?.count || 0) >= 5) return false;
  if (!row) {
    await t.run('INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?,?)',
      [citizen.user_id, room, day, 1, now, now]);
  } else {
    await t.run('UPDATE chat_room_counts SET count = count + 1, last_counted_at = ? WHERE user_id = ? AND room = ? AND day_start = ?',
      [now, citizen.user_id, room, day]);
  }
  return true;
}

// Hitung progres misi room hari WIB ini (0 bila belum ada baris).
export async function roomCountFor(t, userId, room, day = wibDateStr()) {
  const row = t
    ? await t.one('SELECT count FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [userId, room, day])
    : await one('SELECT count FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [userId, room, day]);
  return row ? Number(row.count) : 0;
}
