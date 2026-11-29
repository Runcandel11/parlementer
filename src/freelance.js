// API Menu Freelance — Brand Ambassador (v7.0.2, perintah pemilik 30 Nov 2026).
// Menu sendiri (#/freelance) di luar panel Ambassador: ambassador melihat
// link + statistik + template kata-kata; yang belum ambassador bisa APPLY;
// admin menyetujui/menolak; admin bisa membagikan link freelance.
// ATURAN MUTLAK modul ini:
//  - Hanya admin yang bisa menyetujui/menolak (adminOnly + logAction).
//  - Admin TIDAK BISA menyetujui pengajuannya sendiri (pengajuan dengan
//    user_id = admin peninjau ditolak 400 — penjaga defense-in-depth;
//    admin memang tidak bisa apply, tapi baris bisa ada via DB).
//  - TIDAK ADA pemberian emas/item otomatis dari fitur ini — yang disetujui
//    hanya mendapat PERAN is_brand_ambassador (link + komisi klik yang
//    sudah ada); penarikan tetap lewat jalur WhatsApp yang sudah ada.
//  - Anti-bot klik TIDAK diubah (BA_CLICK_RP + aturan di game.js/api-core).
import crypto from 'node:crypto';
import { sql, one, run, tx } from './db.js';
import { authRequired, citizenRequired, publicId } from './util.js';
import { adminOnly, logAction, notifyCitizen } from './api-admin.js';
import { BA_CLICK_RP, SHARE_CODE_CHARS } from './game.js';

const REASON_MIN = 10;
const REASON_MAX = 500;
const SOCIAL_MAX = 120;
const NOTE_MAX = 300;

// Kode share dibuat persis seperti ensureShareCode di api-core.js
// (dipakai saat approve: pelamar mungkin belum pernah buka #/share,
// jadi share_code-nya bisa masih NULL). Di dalam transaksi approve.
async function ensureShareCodeTx(t, citizenId) {
  const row = await t.one('SELECT share_code FROM citizens WHERE id = ?', [citizenId]);
  if (row?.share_code) return row.share_code;
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.randomBytes(10);
    let code = '';
    for (const b of bytes) code += SHARE_CODE_CHARS[b % SHARE_CODE_CHARS.length];
    const upd = await t.run('UPDATE citizens SET share_code = ? WHERE id = ? AND share_code IS NULL', [code, citizenId]);
    if (upd.changes) return code;
    const again = await t.one('SELECT share_code FROM citizens WHERE id = ?', [citizenId]);
    if (again?.share_code) return again.share_code;
  }
  throw Object.assign(new Error('Gagal membuat kode share. Coba lagi.'), { status: 500 });
}

export function registerFreelance(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- HALAMAN FREELANCE (pemain) ----------
  // GET /api/freelance — status ambassador + link/statistik (bila
  // ambassador) + pengajuan terakhir (bila ada). Satu panggilan untuk
  // seluruh halaman #/freelance.
  app.get('/api/freelance', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const isAmb = !!c.is_brand_ambassador;
    let share = null;
    let stats = null;
    if (isAmb) {
      const code = await (async () => {
        // ensureShareCode di luar transaksi (baca biasa) — sama seperti
        // GET /api/share di api-core.js.
        const row = await one('SELECT share_code FROM citizens WHERE id = ?', [c.id]);
        if (row?.share_code) return row.share_code;
        for (let attempt = 0; attempt < 5; attempt++) {
          const bytes = crypto.randomBytes(10);
          let sc = '';
          for (const b of bytes) sc += SHARE_CODE_CHARS[b % SHARE_CODE_CHARS.length];
          const upd = await run('UPDATE citizens SET share_code = ? WHERE id = ? AND share_code IS NULL', [sc, c.id]);
          if (upd.changes) return sc;
          const again = await one('SELECT share_code FROM citizens WHERE id = ?', [c.id]);
          if (again?.share_code) return again.share_code;
        }
        throw Object.assign(new Error('Gagal membuat kode share. Coba lagi.'), { status: 500 });
      })();
      const clicks = await one('SELECT COUNT(*) AS n, COALESCE(SUM(valid), 0) AS v FROM ambassador_clicks WHERE citizen_id = ?', [c.id]);
      const wds = await sql('SELECT * FROM ambassador_withdrawals WHERE citizen_id = ? ORDER BY created_at DESC, id DESC LIMIT 5', [c.id]);
      const valid = Number(clicks?.v || 0);
      stats = {
        rp: Number(c.ambassador_rp || 0),
        clicksValid: valid,
        clicksInvalid: Number(clicks?.n || 0) - valid,
        perClickRp: BA_CLICK_RP,
        rpEarned: valid * BA_CLICK_RP,
        withdrawals: wds,
      };
      share = { code, url: '/s/' + code };
    }
    const myApp = await one(
      'SELECT * FROM ambassador_applications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      [req.userId]);
    res.json({ ok: true, isAmbassador: isAmb, share, stats, myApplication: myApp || null });
  }));

  // POST /api/freelance/apply { reason, social? } — ajukan diri jadi
  // ambassador. Satu pengajuan pending per pemain (apply kedua saat masih
  // pending ditolak); yang sudah ambassador / admin tidak bisa apply;
  // yang pernah ditolak BOLEH apply lagi.
  app.post('/api/freelance/apply', authRequired, citizenRequired, r(async (req, res) => {
    const u = await one('SELECT is_admin FROM users WHERE id = ?', [req.userId]);
    if (u?.is_admin) return res.status(400).json({ error: 'Akun admin sudah punya semua kuasa.' });
    if (req.citizen.is_brand_ambassador) return res.status(400).json({ error: 'Kamu sudah jadi Brand Ambassador.' });
    const reason = String(req.body?.reason || '').trim();
    const social = String(req.body?.social || '').trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
      return res.status(400).json({ error: `Tulis alasanmu ${REASON_MIN}–${REASON_MAX} karakter.` });
    }
    if (social.length > SOCIAL_MAX) return res.status(400).json({ error: `Akun sosmed maksimal ${SOCIAL_MAX} karakter.` });
    const pending = await one(
      "SELECT id FROM ambassador_applications WHERE user_id = ? AND status = 'pending' LIMIT 1", [req.userId]);
    if (pending) return res.status(400).json({ error: 'Pengajuanmu masih menunggu keputusan admin.' });
    const ins = await run(
      'INSERT INTO ambassador_applications (user_id, citizen_id, reason, social, status, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
      [req.userId, req.citizen.id, reason, social || null, 'pending', Date.now()]);
    res.json({ ok: true, id: ins.id, status: 'pending' });
  }));

  // ---------- ANTREAN PENGAJUAN (admin) ----------
  // GET /api/admin/freelance-applications?status=pending|approved|rejected|all
  app.get('/api/admin/freelance-applications', authRequired, adminOnly, r(async (req, res) => {
    const status = String(req.query.status || 'pending');
    const where = status === 'all' ? '' : ['pending', 'approved', 'rejected'].includes(status) ? 'WHERE aa.status = ?' : 'WHERE aa.status = ?';
    const params = status === 'all' ? [] : [['pending', 'approved', 'rejected'].includes(status) ? status : 'pending'];
    const rows = await sql(
      `SELECT aa.*, u.username FROM ambassador_applications aa
       JOIN users u ON u.id = aa.user_id ${where}
       ORDER BY aa.created_at DESC, aa.id DESC LIMIT 100`, params);
    res.json({
      ok: true,
      applications: rows.map((a) => ({ ...a, publicId: publicId(a.user_id) })),
    });
  }));

  // POST /api/admin/freelance-applications/:id/approve — setujui: pelamar
  // resmi jadi ambassador (is_brand_ambassador = 1 + share_code dipastikan
  // ada), pengajuan ditandai approved, pelamar diberi notifikasi.
  app.post('/api/admin/freelance-applications/:id/approve', authRequired, adminOnly, r(async (req, res) => {
    const id = Number(req.params.id);
    const done = await tx(async (t) => {
      const row = await t.one('SELECT * FROM ambassador_applications WHERE id = ?', [id]);
      if (!row) throw Object.assign(new Error('Pengajuan tidak ditemukan.'), { status: 404 });
      if (row.status !== 'pending') throw Object.assign(new Error('Pengajuan ini sudah diputuskan.'), { status: 400 });
      if (Number(row.user_id) === Number(req.userId)) {
        throw Object.assign(new Error('Admin tidak bisa menyetujui pengajuannya sendiri.'), { status: 400 });
      }
      const target = await t.one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [row.user_id]);
      if (!target) throw Object.assign(new Error('Pelamar tidak ditemukan.'), { status: 404 });
      if (target.is_admin) throw Object.assign(new Error('Akun admin tidak bisa jadi ambassador.'), { status: 400 });
      if (target.is_brand_ambassador) throw Object.assign(new Error('Pemain ini sudah jadi Brand Ambassador.'), { status: 400 });
      await ensureShareCodeTx(t, target.citizen_id);
      await t.run('UPDATE users SET is_brand_ambassador = 1 WHERE id = ?', [target.id]);
      await t.run("UPDATE ambassador_applications SET status = 'approved', decided_by = ?, decided_at = ?, admin_note = ? WHERE id = ?",
        [req.userId, Date.now(), null, id]);
      await logAction(t, req.userId, target.id, 'freelance_approve', `Pengajuan Freelance #${id} disetujui — ${target.username} jadi Brand Ambassador.`);
      await notifyCitizen(t, target.citizen_id, 'Kamu jadi Brand Ambassador!',
        'Pengajuan Freelance-mu disetujui admin. Bagikan link pribadimu di halaman Freelance — tiap klik valid dapat Rp10, bisa ditarik lewat WhatsApp admin.');
      return true;
    });
    if (!done) return res.status(400).json({ error: 'Pengajuan tidak dapat disetujui.' });
    res.json({ ok: true, status: 'approved' });
  }));

  // POST /api/admin/freelance-applications/:id/reject { note? } — tolak
  // dengan sopan: pelamar diberi notifikasi + boleh apply lagi nanti.
  app.post('/api/admin/freelance-applications/:id/reject', authRequired, adminOnly, r(async (req, res) => {
    const id = Number(req.params.id);
    const note = String(req.body?.note || '').trim().slice(0, NOTE_MAX);
    const done = await tx(async (t) => {
      const row = await t.one('SELECT * FROM ambassador_applications WHERE id = ?', [id]);
      if (!row) throw Object.assign(new Error('Pengajuan tidak ditemukan.'), { status: 404 });
      if (row.status !== 'pending') throw Object.assign(new Error('Pengajuan ini sudah diputuskan.'), { status: 400 });
      if (Number(row.user_id) === Number(req.userId)) {
        throw Object.assign(new Error('Admin tidak bisa menolak pengajuannya sendiri.'), { status: 400 });
      }
      const target = await t.one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [row.user_id]);
      if (!target) throw Object.assign(new Error('Pelamar tidak ditemukan.'), { status: 404 });
      await t.run("UPDATE ambassador_applications SET status = 'rejected', decided_by = ?, decided_at = ?, admin_note = ? WHERE id = ?",
        [req.userId, Date.now(), note || null, id]);
      await logAction(t, req.userId, target.id, 'freelance_reject', `Pengajuan Freelance #${id} ditolak${note ? `: ${note}` : ''}.`);
      await notifyCitizen(t, target.citizen_id, 'Pengajuan Freelance belum disetujui',
        `Terima kasih sudah mengajukan diri jadi Brand Ambassador. Pengajuanmu belum disetujui admin kali ini — kamu boleh mengajukan lagi nanti.${note ? ` Catatan admin: ${note}` : ''}`);
      return true;
    });
    if (!done) return res.status(400).json({ error: 'Pengajuan tidak dapat ditolak.' });
    res.json({ ok: true, status: 'rejected' });
  }));
}
