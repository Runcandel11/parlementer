// API Moderator & Brand Ambassador (v6.0.28, skema 46).
// Moderator BOLEH: membalas SARAN langsung; mengusulkan ban / draf
// pengumuman / balasan kritik lewat antrean persetujuan admin. Moderator
// TIDAK bisa: grant, ban langsung, terbitkan pengumuman, ubah data pemain
// (semua route admin lama tetap adminOnly — moderator TIDAK boleh
// mengaksesnya).
// Ambassador: statistik klik + saldo rupiah + tarik dana (saldo dipotong
// atomik saat admin menandai 'Sudah Dibayar', bukan saat meminta).
import { sql, one, run, tx, forUpdate } from './db.js';
import { authRequired, citizenRequired, publicId, fmtIDR } from './util.js';
import { adminOnly, logAction, notifyCitizen } from './api-admin.js';
import { ambassadorClickRp, WA_TOPUP_URL } from './game.js';

// Penjaga moderator: login + (is_moderator = 1 ATAU is_admin = 1) — admin
// boleh memakai semua endpoint moderator (supaya admin bisa menguji +
// membalas dari jalur yang sama).
export async function moderatorOrAdmin(req, res, next) {
  const u = await one('SELECT is_admin, is_moderator FROM users WHERE id = ?', [req.userId]);
  if (!u || (!u.is_admin && !u.is_moderator)) return res.status(403).json({ error: 'Hanya moderator atau admin.' });
  next();
}

export function registerMod(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const mod = async (req, res, next) => {
    try {
      await moderatorOrAdmin(req, res, () => {});
      if (res.headersSent) return; // moderatorOrAdmin sudah menolak (403)
    } catch (e) { return next(e); }
    next();
  };

  // GET /api/mod/tickets — tiket Meja Bantuan (tanpa permintaan reset
  // password — itu tetap admin saja).
  app.get('/api/mod/tickets', authRequired, mod, r(async (req, res) => {
    const status = (req.query.status || '').trim();
    const where = ['baru', 'dibaca', 'selesai'].includes(status) ? 'WHERE st.status = ?' : '';
    const params = where ? [status] : [];
    const rows = await sql(
      `SELECT st.*, u.id AS user_id, u.username, u.email
       FROM support_tickets st
       JOIN citizens c ON c.id = st.citizen_id
       JOIN users u ON u.id = c.user_id
       ${where} ORDER BY st.created_at DESC, st.id DESC LIMIT 200`,
      params);
    res.json({ tickets: rows.map((t) => ({ ...t, publicId: publicId(t.user_id) })) });
  }));

  // POST /api/mod/tickets/:id/reply — balasan LANGSUNG, HANYA untuk tiket
  // jenis 'Saran'. Kritik + Laporan bug WAJIB lewat antrean (POST
  // /api/mod/request type critic_reply) — 400 bila dicoba langsung.
  app.post('/api/mod/tickets/:id/reply', authRequired, mod, r(async (req, res) => {
    const id = Number(req.params.id);
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'Balasan tidak boleh kosong.' });
    if (text.length > 1000) return res.status(400).json({ error: 'Balasan maksimal 1000 karakter.' });
    const ticket = await one('SELECT * FROM support_tickets WHERE id = ?', [id]);
    if (!ticket) return res.status(404).json({ error: 'Tiket tidak ditemukan.' });
    if (ticket.type !== 'Saran') return res.status(400).json({ error: 'Balasan untuk kritik/laporan bug harus diajukan ke admin dulu (antrean persetujuan).' });
    const owner = await one('SELECT user_id FROM citizens WHERE id = ?', [ticket.citizen_id]);
    await tx(async (t) => {
      await notifyCitizen(t, ticket.citizen_id, 'Balasan dari Moderator', text);
      await t.run("UPDATE support_tickets SET status = 'dibaca' WHERE id = ? AND status = 'baru'", [id]);
      if (owner) await logAction(t, req.userId, owner.user_id, 'mod_ticket_reply', `Moderator balas saran #${id}: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`);
    });
    res.json({ ok: true });
  }));

  // POST /api/mod/request — usulkan ban / draf pengumuman / balasan kritik.
  // Semua masuk antrean 'pending'; TIDAK ada yang langsung dieksekusi.
  app.post('/api/mod/request', authRequired, mod, r(async (req, res) => {
    const { type, target_user_id, ticket_id, title, body } = req.body || {};
    if (!['ban', 'announcement', 'critic_reply'].includes(type)) return res.status(400).json({ error: 'Jenis usulan harus ban, announcement, atau critic_reply.' });
    const cleanBody = String(body || '').trim();
    if (type === 'ban') {
      const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(target_user_id)]);
      if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
      if (target.is_admin) return res.status(400).json({ error: 'Akun admin tidak bisa dibanned.' });
      if (target.is_banned) return res.status(400).json({ error: 'Pemain ini sudah dibanned.' });
      if (!cleanBody) return res.status(400).json({ error: 'Alasan ban wajib diisi.' });
      const ins = await run('INSERT INTO mod_requests (type, moderator_id, target_user_id, body, status, created_at) VALUES (?,?,?,?,?,?) RETURNING id', ['ban', req.userId, target.id, cleanBody.slice(0, 200), 'pending', Date.now()]);
      res.json({ ok: true, id: ins.id });
    } else if (type === 'announcement') {
      const cleanTitle = String(title || '').trim();
      if (!cleanTitle) return res.status(400).json({ error: 'Judul pengumuman wajib diisi.' });
      if (!cleanBody) return res.status(400).json({ error: 'Isi pengumuman wajib diisi.' });
      const ins = await run('INSERT INTO mod_requests (type, moderator_id, title, body, status, created_at) VALUES (?,?,?,?,?,?) RETURNING id', ['announcement', req.userId, cleanTitle.slice(0, 120), cleanBody.slice(0, 5000), 'pending', Date.now()]);
      res.json({ ok: true, id: ins.id });
    } else {
      const ticket = await one('SELECT * FROM support_tickets WHERE id = ?', [Number(ticket_id)]);
      if (!ticket) return res.status(404).json({ error: 'Tiket tidak ditemukan.' });
      if (ticket.type === 'Saran') return res.status(400).json({ error: 'Saran dibalas langsung saja, tidak perlu antrean.' });
      if (!cleanBody) return res.status(400).json({ error: 'Balasan tidak boleh kosong.' });
      const ins = await run('INSERT INTO mod_requests (type, moderator_id, ticket_id, body, status, created_at) VALUES (?,?,?,?,?,?) RETURNING id', ['critic_reply', req.userId, ticket.id, cleanBody.slice(0, 1000), 'pending', Date.now()]);
      res.json({ ok: true, id: ins.id });
    }
  }));

  // GET /api/mod/requests — usulan moderator sendiri (lihat status putusan).
  app.get('/api/mod/requests', authRequired, mod, r(async (req, res) => {
    const rows = await sql(
      `SELECT mr.*, tu.username AS target_name, st.topic AS ticket_topic
       FROM mod_requests mr
       LEFT JOIN users tu ON tu.id = mr.target_user_id
       LEFT JOIN support_tickets st ON st.id = mr.ticket_id
       WHERE mr.moderator_id = ? ORDER BY mr.created_at DESC, mr.id DESC LIMIT 100`, [req.userId]);
    res.json({ requests: rows });
  }));

  // GET /api/mod/players?q= — cari pemain untuk usulan ban (nama/email/ID).
  app.get('/api/mod/players', authRequired, mod, r(async (req, res) => {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ players: [] });
    const s = q.toUpperCase();
    const m = s.match(/^PL-?(\d{1,6})$/);
    const targetId = m ? Number(m[1]) : /^\d+$/.test(s) ? Number(s) : null;
    const rows = targetId
      ? await sql('SELECT u.id, u.username, u.email, u.is_banned FROM users u WHERE u.id = ? LIMIT 10', [targetId])
      : await sql('SELECT u.id, u.username, u.email, u.is_banned FROM users u WHERE u.username LIKE ? OR u.email LIKE ? ORDER BY u.id ASC LIMIT 10', [`%${q}%`, `%${q}%`]);
    res.json({ players: rows.map((p) => ({ ...p, publicId: publicId(p.id) })) });
  }));

  // GET /api/mod/fix-queue — Daftar Perbaikan BACA SAJA untuk moderator
  // (v7.0.33, menu moderator). Kolom sama seperti endpoint admin; tidak
  // ada field sensitif di tabel fix_queue. Menambah / mengubah status /
  // mengedit / menghapus item tetap adminOnly (endpoint
  // /api/admin/fix-queue-* di src/api-admin.js).
  app.get('/api/mod/fix-queue', authRequired, mod, r(async (req, res) => {
    const rows = await sql(`SELECT id, queue_no, kind, title, detail, status, version, source_thread_id, created_at, updated_at FROM fix_queue ORDER BY CASE status WHEN 'dikerjakan' THEN 0 WHEN 'antrean' THEN 1 ELSE 2 END, queue_no ASC, id ASC`);
    res.json({ items: rows });
  }));

  // ---------- BRAND AMBASSADOR ----------
  // GET /api/ambassador/me — statistik + penarikan ambassador sendiri.
  app.get('/api/ambassador/me', authRequired, citizenRequired, r(async (req, res) => {
    if (!req.citizen.is_brand_ambassador) return res.status(403).json({ error: 'Hanya Brand Ambassador.' });
    const clicks = await one('SELECT COUNT(*) AS n, COALESCE(SUM(valid), 0) AS v FROM ambassador_clicks WHERE citizen_id = ?', [req.citizen.id]);
    const wds = await sql('SELECT * FROM ambassador_withdrawals WHERE citizen_id = ? ORDER BY created_at DESC, id DESC LIMIT 10', [req.citizen.id]);
    res.json({
      ok: true,
      balanceRp: Number(req.citizen.ambassador_rp || 0),
      clicksValid: Number(clicks?.v || 0),
      clicksInvalid: Number(clicks?.n || 0) - Number(clicks?.v || 0),
      rpEarned: Number(clicks?.v || 0) * ambassadorClickRp(req.citizen),
      perClickRp: ambassadorClickRp(req.citizen),
      withdrawals: wds,
    });
  }));

  // POST /api/ambassador/withdraw { amount_rp } — buat permintaan tarik
  // dana (tanpa batas minimum). Saldo TIDAK dipotong di sini — dipotong
  // atomik saat admin menandai 'Sudah Dibayar'. Respons membawa link
  // WhatsApp admin dengan pesan terisi (nama + ID + jumlah).
  app.post('/api/ambassador/withdraw', authRequired, citizenRequired, r(async (req, res) => {
    if (!req.citizen.is_brand_ambassador) return res.status(403).json({ error: 'Hanya Brand Ambassador.' });
    const amount = Number(req.body?.amount_rp);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) return res.status(400).json({ error: 'Jumlah penarikan harus bilangan bulat lebih dari 0.' });
    if (amount > Number(req.citizen.ambassador_rp || 0)) return res.status(400).json({ error: 'Jumlah melebihi saldo rupiahmu.' });
    const ins = await run('INSERT INTO ambassador_withdrawals (citizen_id, amount_rp, status, created_at) VALUES (?,?,?,?) RETURNING id', [req.citizen.id, amount, 'pending', Date.now()]);
    res.json({
      ok: true, id: ins.id, amount_rp: amount,
      waUrl: `${WA_TOPUP_URL}?text=${encodeURIComponent(`Halo Admin, saya ${req.citizen.username} (${publicId(req.citizen.user_id)}) mau menarik dana Brand Ambassador sebesar ${fmtIDR(amount)}. Mohon dibayar. Terima kasih!`)}`,
    });
  }));
}
