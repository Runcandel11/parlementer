// API Teman & Sosial (v6.0.0, Squad C): permintaan teman mutual (kedua
// belah pihak setuju), daftar teman + indikator online, tombol DM cepat.
// DM-nya sendiri sudah ada (api-civic.js /api/dms) — tombol di profil
// memakai route #/messages/<citizen_id> yang sudah ada, tanpa endpoint baru.
import { sql, one, run, isPg } from './db.js';
import { authRequired, citizenRequired } from './util.js';
import { onlineStatus } from './game.js';

export function registerSocial(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Notifikasi SOSIAL ke satu warga (pola notify() api-civic.js).
  async function notify(citizenId, title, content = '') {
    await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
      [citizenId, 'SOSIAL', title, content, Date.now()]);
  }

  // Cari warga lain dari username (case-insensitive, pola /api/profile).
  async function findTarget(username) {
    const name = (username || '').trim();
    if (!name) return null;
    let row = await one(
      `SELECT c.id AS citizen_id, u.id AS user_id, u.username, u.is_banned FROM users u
       JOIN citizens c ON c.user_id = u.id WHERE u.username = ?`, [name]);
    if (!row) row = await one(
      `SELECT c.id AS citizen_id, u.id AS user_id, u.username, u.is_banned FROM users u
       JOIN citizens c ON c.user_id = u.id WHERE LOWER(u.username) = LOWER(?)`, [name]);
    return row || null;
  }

  // Pasangan terurut (a < b) — satu baris per pasangan, berlaku dua arah.
  function pairOf(me, other) {
    return me < other ? [me, other] : [other, me];
  }

  // ---------- DAFTAR TEMAN ----------
  // friends = diterima (mutual); incoming = permintaan masuk yang menunggu
  // jawabanku; outgoing = permintaanku yang menunggu jawaban. Tiap item:
  // nama + avatar + level + wilayah + status online (onlineStatus dari
  // last_seen_at yang sama dengan heartbeat /api/me — tanpa sistem paralel).
  app.get('/api/friends', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen.id;
    const rows = await sql(
      `SELECT f.status, f.requested_by, f.created_at, f.responded_at,
        CASE WHEN f.citizen_a_id = ? THEN f.citizen_b_id ELSE f.citizen_a_id END AS other_id,
        u.username, u.avatar, c.level, c.title, c.last_seen_at, r.name AS region_name
       FROM friendships f
       JOIN citizens c ON c.id = (CASE WHEN f.citizen_a_id = ? THEN f.citizen_b_id ELSE f.citizen_a_id END)
       JOIN users u ON u.id = c.user_id
       LEFT JOIN regions r ON r.id = c.home_region_id
       WHERE f.citizen_a_id = ? OR f.citizen_b_id = ? ORDER BY f.created_at DESC`,
      [me, me, me, me]);
    const friends = [];
    const incoming = [];
    const outgoing = [];
    for (const row of rows) {
      const item = {
        citizen_id: Number(row.other_id), username: row.username, avatar: row.avatar || null,
        level: row.level, title: row.title ?? null, region_name: row.region_name || null,
        last_seen_at: row.last_seen_at,
        ...onlineStatus(row.last_seen_at),
        requested_at: row.created_at, since: row.responded_at || row.created_at,
      };
      if (row.status === 'accepted') friends.push(item);
      else if (Number(row.requested_by) === me) outgoing.push(item);
      else incoming.push(item);
    }
    res.json({ friends, incoming, outgoing });
  }));

  // ---------- KIRIM PERMINTAAN ----------
  app.post('/api/friends/request', authRequired, citizenRequired, r(async (req, res) => {
    const target = await findTarget(req.body?.username);
    if (!target) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    if (target.citizen_id === req.citizen.id) return res.status(400).json({ error: 'Tidak bisa berteman dengan diri sendiri.' });
    if (target.is_banned) return res.status(400).json({ error: 'Warga ini tidak bisa menerima permintaan teman.' });
    // Blokir dua arah (tabel blocked): yang diblokir / yang memblokir tidak
    // bisa saling mengirim permintaan teman.
    const blocked = await one(
      'SELECT 1 AS x FROM blocked WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      [req.citizen.id, target.citizen_id, target.citizen_id, req.citizen.id]);
    if (blocked) return res.status(400).json({ error: 'Tidak bisa mengirim permintaan teman ke warga ini.' });
    const [a, b] = pairOf(req.citizen.id, target.citizen_id);
    const existing = await one('SELECT status, requested_by FROM friendships WHERE citizen_a_id = ? AND citizen_b_id = ?', [a, b]);
    if (existing) {
      if (existing.status === 'accepted') return res.status(400).json({ error: 'Kalian sudah berteman.' });
      if (Number(existing.requested_by) === req.citizen.id) return res.status(400).json({ error: 'Permintaan teman sudah terkirim. Tunggu jawabannya.' });
      return res.status(400).json({ error: `${target.username} sudah mengirimmu permintaan teman — terima dari daftar masuk.` });
    }
    // Penjaga balapan: dua permintaan berlawanan yang datang bersamaan
    // hanya satu yang lolos UNIQUE (pola INSERT ... ON CONFLICT di /s/:code).
    const insSql = isPg
      ? 'INSERT INTO friendships (citizen_a_id, citizen_b_id, requested_by, status, created_at) VALUES (?,?,?,?,?) ON CONFLICT (citizen_a_id, citizen_b_id) DO NOTHING RETURNING citizen_a_id'
      : 'INSERT OR IGNORE INTO friendships (citizen_a_id, citizen_b_id, requested_by, status, created_at) VALUES (?,?,?,?,?)';
    const ins = await run(insSql, [a, b, req.citizen.id, 'pending', Date.now()]);
    if (!ins.changes) return res.status(400).json({ error: 'Permintaan teman sudah ada.' });
    await notify(target.citizen_id, 'Permintaan pertemanan', `${req.citizen.username} ingin berteman denganmu.`);
    res.json({ ok: true });
  }));

  // ---------- TERIMA PERMINTAAN ----------
  // Hanya yang DIMINTA (requested_by = pengirim) bisa menerima — pengirim
  // tidak bisa menerima permintaannya sendiri (UPDATE bersyarat + cek changes).
  app.post('/api/friends/accept', authRequired, citizenRequired, r(async (req, res) => {
    const target = await findTarget(req.body?.username);
    if (!target) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const [a, b] = pairOf(req.citizen.id, target.citizen_id);
    const upd = await run(
      "UPDATE friendships SET status = 'accepted', responded_at = ? WHERE citizen_a_id = ? AND citizen_b_id = ? AND status = 'pending' AND requested_by = ?",
      [Date.now(), a, b, target.citizen_id]);
    if (!upd.changes) return res.status(400).json({ error: 'Tidak ada permintaan teman dari warga ini.' });
    await notify(target.citizen_id, 'Permintaan pertemanan diterima', `${req.citizen.username} menerima permintaan temanmu. Sekarang kalian berteman!`);
    res.json({ ok: true });
  }));

  // ---------- TOLAK PERMINTAAN ----------
  // Hanya yang diminta bisa menolak (requested_by = pengirim). Baris dihapus
  // — penolakan tidak meninggalkan jejak, pengirim bisa mengirim lagi nanti.
  app.post('/api/friends/decline', authRequired, citizenRequired, r(async (req, res) => {
    const target = await findTarget(req.body?.username);
    if (!target) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const [a, b] = pairOf(req.citizen.id, target.citizen_id);
    const del = await run(
      "DELETE FROM friendships WHERE citizen_a_id = ? AND citizen_b_id = ? AND status = 'pending' AND requested_by = ?",
      [a, b, target.citizen_id]);
    if (!del.changes) return res.status(400).json({ error: 'Tidak ada permintaan teman dari warga ini.' });
    res.json({ ok: true });
  }));

  // ---------- BATALKAN PERMINTAAN KELUAR ----------
  // Hanya pengirim bisa membatalkan (requested_by = aku).
  app.post('/api/friends/cancel', authRequired, citizenRequired, r(async (req, res) => {
    const target = await findTarget(req.body?.username);
    if (!target) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const [a, b] = pairOf(req.citizen.id, target.citizen_id);
    const del = await run(
      "DELETE FROM friendships WHERE citizen_a_id = ? AND citizen_b_id = ? AND status = 'pending' AND requested_by = ?",
      [a, b, req.citizen.id]);
    if (!del.changes) return res.status(400).json({ error: 'Tidak ada permintaan teman terkirim ke warga ini.' });
    res.json({ ok: true });
  }));

  // ---------- HAPUS TEMAN ----------
  app.post('/api/friends/remove', authRequired, citizenRequired, r(async (req, res) => {
    const target = await findTarget(req.body?.username);
    if (!target) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const [a, b] = pairOf(req.citizen.id, target.citizen_id);
    const del = await run(
      "DELETE FROM friendships WHERE citizen_a_id = ? AND citizen_b_id = ? AND status = 'accepted'",
      [a, b]);
    if (!del.changes) return res.status(400).json({ error: 'Kalian belum berteman.' });
    res.json({ ok: true });
  }));
}
