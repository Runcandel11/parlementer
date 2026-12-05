// Misi harian wajib chat (v7.0.8): hitung pesan per room per hari WIB.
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
// Mengembalikan { counted, reason }: counted true bila pesan ini menaikkan
// hitungan (cap 5); reason 'ok' bila terhitung, selain itu salah satu dari
// 'wrong_room' (bukan global/indonesia), 'too_short' (<3 kata), 'too_fast'
// (<30 dtk dari pesan terhitung terakhir), 'duplicate' (teks sama dalam
// 1 jam), 'cap' (sudah 5/5 hari ini). Alasan dipakai API untuk umpan balik
// toast ke pemain (v8.0.34) — tanpa itu pesan yang tidak terhitung terlihat
// "gak nambah" tanpa penjelasan.
export async function countChatRoom(t, { citizen, room, text, excludeId = -1, now = Date.now() }) {
  if (room !== 'global' && room !== 'indonesia') return { counted: false, reason: 'wrong_room' };
  const words = (text || '').split(/\s+/).filter(Boolean).length;
  if (words < CHAT_COUNT_MIN_WORDS) return { counted: false, reason: 'too_short' };
  const day = wibDateStr(now);
  const row = await t.one('SELECT * FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [citizen.user_id, room, day]);
  // Cooldown penghitungan: < 30 detik dari pesan terhitung sebelumnya.
  if (row && now - Number(row.last_counted_at || 0) < CHAT_COUNT_WINDOW_MS) return { counted: false, reason: 'too_fast' };
  // Duplikat: teks yang sama persis dari pemain yang sama di room yang sama
  // dalam 1 jam.
  const dup = await t.one(
    'SELECT id FROM chat_messages WHERE citizen_id = ? AND room = ? AND content = ? AND created_at > ? AND created_at < ? AND id <> ? LIMIT 1',
    [citizen.id, room, text, now - CHAT_MISSION_DUP_MS, now, excludeId ?? -1]);
  if (dup) return { counted: false, reason: 'duplicate' };
  if (Number(row?.count || 0) >= 5) return { counted: false, reason: 'cap' };
  if (!row) {
    await t.run('INSERT INTO chat_room_counts (user_id, room, day_start, count, first_counted_at, last_counted_at) VALUES (?,?,?,?,?,?)',
      [citizen.user_id, room, day, 1, now, now]);
  } else {
    await t.run('UPDATE chat_room_counts SET count = count + 1, last_counted_at = ? WHERE user_id = ? AND room = ? AND day_start = ?',
      [now, citizen.user_id, room, day]);
  }
  return { counted: true, reason: 'ok' };
}

// Hitung progres misi room hari WIB ini (0 bila belum ada baris).
export async function roomCountFor(t, userId, room, day = wibDateStr()) {
  const row = t
    ? await t.one('SELECT count FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [userId, room, day])
    : await one('SELECT count FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [userId, room, day]);
  return row ? Number(row.count) : 0;
}

// --- Denda misi harian wajib chat (v7.0.8, perintah pemilik 20:14 WIB) ---
// Denda 20 emas SEKALI per hari WIB bila pemain belum menyelesaikan KEDUA
// misi chat hari itu (Global 5× DAN Indonesia 5×). Dievaluasi per hari WIB
// yang berakhir, diterapkan di tick harian berikutnya (00:00 UTC = 07:00
// WIB) — 7 jam setelah reset 00:00 WIB, tapi penilaiannya per hari WIB
// yang sudah lewat, jadi tidak ada yang lolos karena telat tick.
//
// Idempotensi BERLAPIS (denda yang sama tidak boleh 2× walau tick/check
// jalan berkali-kali):
//   (1) watermark db_meta 'chat_fine_settled_through' (tanggal WIB): hari
//       yang sudah diselesaikan tidak diproses lagi; watermark maju PER
//       hari yang diproses (bukan sekaligus di akhir) supaya crash di
//       tengah jalan tidak mengulang hari yang sudah selesai. Bila tick
//       tertinggal > 7 hari, sisanya menyusul di tick berikutnya (maks 7
//       hari per tick — satu tick tidak boleh jadi terlalu berat).
//   (2) baris tabel chat_mission_fines UNIQUE(user_id, day_start):
//       INSERT ... ON CONFLICT DO NOTHING; potongan emas HANYA dilakukan
//       bila INSERT benar-benar masuk (changes === 1). Bila proses crash
//       di antara INSERT dan potongan, pemain lolos dari denda itu (fail
//       open — menguntungkan pemain, bukan sebaliknya).
// Watermark diinisialisasi migrasi skema 52 = hari WIB saat migrasi jalan:
// hari-hari SEBELUM fitur ini live tidak pernah didenda (fitur belum ada).
// Pengecualian (TIDAK didenda): banned; skor kredit < 20 (tidak bisa chat);
// terdaftar SETELAH hari itu dimulai (created_at >= 00:00 WIB hari itu).
// Emas floor 0: potong = min(saldo, 20); bila saldo 0, baris denda tetap
// dicatat (amount 0, penanda idempotensi) tapi notifikasi dilewati — tidak
// ada yang benar-benar dipotong.
import { CHAT_MISSION_FINE_GOLD, CHAT_MISSION_FINE_EXEMPT_CREDIT } from './game.js';

export const CHAT_FINE_SETTLED_KEY = 'chat_fine_settled_through';
const CHAT_FINE_MAX_DAYS_PER_TICK = 7;

// Hari kalender sebelumnya dari 'YYYY-MM-DD' (aritmetika tanggal UTC
// murni — tidak bergantung zona server).
export function prevWibDay(dayStr) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function nextWibDay(dayStr) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Terapkan denda misi chat untuk hari-hari WIB yang berakhir dan belum
// diselesaikan. db = { one, sql, run } (pola declareCountryWar). Dipanggil
// dari runDailyTick; JANGAN dilempar — pemanggil membungkus try/catch
// supaya kegagalan denda tidak menggagalkan tick. Mengembalikan jumlah
// denda yang dikenakan.
export async function settleChatMissionFines(db, now = Date.now()) {
  const yesterday = prevWibDay(wibDateStr(now));
  let mark = await db.one('SELECT value FROM db_meta WHERE key = ?', [CHAT_FINE_SETTLED_KEY]);
  if (!mark) {
    // Migrasi belum menginisialisasi (DB lama yang naik versi tanpa jalan
    // migrasi 50?) — anggap hari-hari lalu sudah selesai, jangan denda
    // retroaktif; mulai dari kemarin.
    await db.run('INSERT INTO db_meta (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING', [CHAT_FINE_SETTLED_KEY, yesterday]);
    return { fined: 0, days: [] };
  }
  const settledThrough = mark.value;
  if (settledThrough >= yesterday) return { fined: 0, days: [] };
  const days = [];
  for (let d = nextWibDay(settledThrough); d <= yesterday && days.length < CHAT_FINE_MAX_DAYS_PER_TICK; d = nextWibDay(d)) days.push(d);
  const people = await db.sql(
    `SELECT c.id AS citizen_id, c.user_id, c.gold, c.credit_score, u.created_at, u.is_banned
     FROM citizens c JOIN users u ON u.id = c.user_id`);
  let fined = 0;
  for (const day of days) {
    const dayStartMs = Date.parse(`${day}T00:00:00+07:00`);
    for (const p of people) {
      if (Number(p.created_at || 0) >= dayStartMs) continue; // daftar di tengah hari itu — tidak dihitung
      if (Number(p.is_banned || 0)) continue;
      if (Number(p.credit_score ?? 100) < CHAT_MISSION_FINE_EXEMPT_CREDIT) continue;
      const g = await db.one('SELECT count FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [p.user_id, 'global', day]);
      if (Number(g?.count || 0) >= 5) {
        const idn = await db.one('SELECT count FROM chat_room_counts WHERE user_id = ? AND room = ? AND day_start = ?', [p.user_id, 'indonesia', day]);
        if (Number(idn?.count || 0) >= 5) continue; // kedua misi selesai — tidak didenda
      }
      const deduct = Math.min(Math.max(Number(p.gold || 0), 0), CHAT_MISSION_FINE_GOLD);
      const ins = await db.run(
        'INSERT INTO chat_mission_fines (user_id, day_start, amount, fined_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING',
        [p.user_id, day, deduct, now]);
      if (!ins.changes) continue; // sudah pernah didenda hari itu — lewati
      if (deduct > 0) {
        await db.run('UPDATE citizens SET gold = gold - ? WHERE id = ?', [deduct, p.citizen_id]);
        // Saldo lokal ikut dikurangi: bila satu tick mendenda hari yang
        // sama berturut-turut, hitungan hari berikutnya memakai saldo
        // terbaru (tanpa ini UPDATE kedua bisa membuat emas negatif dan
        // menabrak CHECK gold >= 0).
        p.gold = Math.max(0, Number(p.gold || 0) - deduct);
        await db.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?)',
          [p.citizen_id, 'EKONOMI', 'Denda misi chat harian',
            `Misi chat harian kemarin (${day}) belum selesai — kamu kena denda ${deduct} emas. Selesaikan Global 5× + Indonesia 5× tiap hari sebelum 00:00 WIB supaya tidak kena denda lagi.`, now]);
      }
      fined++;
    }
    const ex = await db.one('SELECT value FROM db_meta WHERE key = ?', [CHAT_FINE_SETTLED_KEY]);
    if (ex) await db.run('UPDATE db_meta SET value = ? WHERE key = ?', [day, CHAT_FINE_SETTLED_KEY]);
    else await db.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [CHAT_FINE_SETTLED_KEY, day]);
  }
  return { fined, days };
}
