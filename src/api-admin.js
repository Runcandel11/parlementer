// API Admin Parlementer — hanya untuk akun admin.
// Semua route di sini WAJIB lewat adminOnly: sesi login + is_admin = 1,
// selain itu 403. Tidak ada endpoint promosi admin: satu-satunya cara jadi
// admin adalah mendaftar dengan kode bootstrap ADMIN_BOOTSTRAP_CODE yang
// benar (lihat api-core.js), atau migrasi initDb yang menjaga akun admin
// Khalid yang sudah ada (koboijuniorkhalid@gmail.com).
import { sql, one, run, tx, forUpdate, convoyBuildings } from './db.js';
import { authRequired, publicId, bootstrapActive, fmtRp, fmtIDR, creditScoreSettled, todayStr, homeCurrencyFor } from './util.js';
import { checkRateLimit } from './rate-limit.js';
import { energyCapFor, CREDIT_DEDUCTION_PROVEN_REPORT, CREDIT_UNBAN_RESET_SCORE, SHARE_GOLD_PER_CLICK, TITLE_MAX_LEN, BA_CLICK_RP, BA_CLICK_RP_MAX, ambassadorClickRp, regionCurrencyCode, usdToLocal } from './game.js';

const PREMIUM_MONTHS = [1, 3, 6, 12];
const DAY_MS = 24 * 60 * 60 * 1000;
const GRANT_ITEMS = ['Makanan', 'Senjata', 'Tiket',
  'Gandum Mentah', 'Besi Mentah', 'Minyak Mentah', 'Kapas Mentah', 'Kayu', 'Batu Bara', 'Tembaga Mentah',
  'Bahan Bangunan', 'Elektronik', 'Pakaian'];
const MAX_GRANT = 1000000;

// Jenis pemberian tunggal: 'hadiah' (default) atau 'pembelian'.
// Alur yang benar: pemain beli emas/premium di Toko resmi (bayar via
// WhatsApp) → admin memenuhi pembelian itu manual lewat form grant.
// Karena itu notifikasi + log admin WAJIB membedakan keduanya: pembelian
// TIDAK BOLEH berbunyi "hadiah".
function grantKind(body) {
  return body?.kind === 'pembelian' ? 'pembelian' : 'hadiah';
}

export async function adminOnly(req, res, next) {
  const u = await one('SELECT is_admin FROM users WHERE id = ?', [req.userId]);
  if (!u || !u.is_admin) return res.status(403).json({ error: 'Hanya admin yang bisa mengakses ini.' });
  next();
}

export async function logAction(t, adminId, targetId, action, detail) {
  await t.run('INSERT INTO admin_actions (admin_id, target_id, action, detail, created_at) VALUES (?,?,?,?,?) RETURNING id',
    [adminId, targetId, action, detail, Date.now()]);
}

export async function notifyCitizen(t, citizenId, title, content) {
  await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
    [citizenId, 'ADMIN', title, content, Date.now()]);
}

// Eksekusi ban di dalam transaksi (dipakai POST /api/admin/ban DAN saat
// admin menyetujui usulan ban moderator — logika yang sama persis, satu
// sumber kebenaran, termasuk penjaga race `WHERE is_admin = 0`). Target
// sudah divalidasi pemanggil (ada, bukan admin, belum dibanned, alasan
// tidak kosong).
// token_version TIDAK dinaikkan di sini: sesi akun banned memang sengaja
// dibiarkan hidup agar pemain bisa membuka layar banned + mengajukan
// banding; semua API game diblokir middleware penjaga banned (lihat
// src/app.js). Pencabutan sesi lewat token_version hanya terjadi saat
// logout (lihat api-core.js).
export async function banUserTx(t, adminId, target, cleanReason) {
  const r = await t.run(
    'UPDATE users SET is_banned = 1, banned_reason = ?, banned_at = ? WHERE id = ? AND is_admin = 0',
    [cleanReason, Date.now(), target.id]);
  if (!r.changes) throw new Error('Akun admin tidak bisa dibanned.');
  await logAction(t, adminId, target.id, 'ban', `Ban: ${cleanReason}`);
  await notifyCitizen(t, target.citizen_id, 'Akun dibanned', `Akunmu dibanned oleh admin. Alasan: ${cleanReason}`);
}

async function addItemTx(t, citizenId, commodityId, tier, qty) {
  const row = await t.one('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?',
    [citizenId, commodityId, tier]);
  if (row) await t.run('UPDATE inventory SET qty = qty + ? WHERE id = ?', [qty, row.id]);
  else await t.run('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) RETURNING id',
    [citizenId, commodityId, tier, qty]);
}

function parseTargetId(q) {
  if (!q) return null;
  const s = String(q).trim().toUpperCase();
  const m = s.match(/^PL-?(\d{1,6})$/);
  if (m) return Number(m[1]);
  if (/^\d+$/.test(s)) return Number(s);
  return null;
}

export function registerAdmin(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  // adminOnly + rate limit aksi admin (maks 120 POST/jam per admin,
  // DB-backed agar konsisten antar instance serverless). GET tidak dibatasi.
  const admin = async (req, res, next) => {
    try {
      await adminOnly(req, res, () => {});
      if (res.headersSent) return; // adminOnly sudah menolak (403)
    } catch (e) { return next(e); }
    if (req.method === 'POST') {
      try {
        const lim = await checkRateLimit('admin-grant:' + req.userId, 120, 60 * 60 * 1000);
        if (!lim.allowed) {
          res.setHeader('Retry-After', String(lim.retryAfterSec ?? 3600));
          return res.status(429).json({ error: 'Terlalu banyak aksi admin. Coba lagi nanti.' });
        }
      } catch (e) {
        console.error('[rate-limit] admin gagal:', e.message);
      }
    }
    next();
  };

  // ---------- STATUS ADMIN ---------- (Tahap 5)
  // Apakah jalan darurat bootstrap (ADMIN_BOOTSTRAP_CODE) aktif. Nilai
  // kode TIDAK PERNAH dikirim — hanya boolean. Sebelumnya status ini hanya
  // terlihat lewat peringatan berisik di log server; kini admin melihatnya
  // di Panel Admin.
  app.get('/api/admin/status', authRequired, admin, r(async (req, res) => {
    res.json({ bootstrapActive: bootstrapActive() });
  }));

  // ---------- RINGKASAN ANALITIK (v5.7.5) ----------
  // Angka-angka Panel Admin dalam satu panggilan, HANYA BACA (tidak ada
  // aksi ubah dari statistik ini). Semua angka dihitung dari tabel yang
  // SAMA dengan sumbernya di tempat lain, dengan definisi yang SAMA:
  // total pemain = COUNT(users); baru hari ini = created_at >= awal hari
  // ini (UTC, definisi hari yang sama dengan statistik share: todayStr);
  // tren 7 hari = pendaftaran per hari UTC 7 hari terakhir (termasuk hari
  // ini) dari users.created_at — dikelompokkan per hari di JS supaya
  // SQL-nya tetap sama di SQLite (e2e) dan Postgres (live) tanpa fungsi
  // tanggal khusus DB;
  // premium aktif = premium_until > sekarang; banned = is_banned = 1;
  // aktif hari ini / 7 hari (v8.0.38) = last_seen_at >= awal hari ini
  // (UTC) / awal 6 hari lalu, akun banned tidak dihitung (lihat komentar
  // DAU/WAU di bawah); aktif 30 hari (v8.0.38) = last_seen_at >= awal
  // 29 hari lalu — MAU, jendela bulanan yang sama polanya;
  // total emas/Rupiah = SUM(citizens.gold/usd); pemain per wilayah =
  // COUNT(citizens) per regions.name lewat region_id SAAT INI (LEFT JOIN
  // supaya wilayah kosong tetap tampil 0 — grafik batang butuh semua
  // wilayah dengan skala yang sama). COUNT/SUM Postgres mengembalikan
  // string → Number() seperti di tempat lain.
  app.get('/api/admin/overview', authRequired, admin, r(async (req, res) => {
    const now = Date.now();
    const dayStart = Date.parse(todayStr() + 'T00:00:00.000Z');
    const totalRow = await one('SELECT COUNT(*) AS n FROM users');
    const newRow = await one('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', [dayStart]);
    const bannedRow = await one('SELECT COUNT(*) AS n FROM users WHERE is_banned = 1');
    const premRow = await one('SELECT COUNT(*) AS n FROM users WHERE premium_until > ?', [now]);
    // Penjualan Premium hari ini (v6.0.10): dari premium_sales (pembelian
    // emas + grant manual PEMBELIAN); batas hari UTC — todayStr, sama
    // seperti statistik harian lain di overview ini.
    const salesToday = await one('SELECT COUNT(*) AS n, COALESCE(SUM(days), 0) AS days, COALESCE(SUM(gold_paid), 0) AS gold FROM premium_sales WHERE created_at >= ?', [dayStart]);
    // v7.0.46: citizens.usd kini UNIT LOKAL per wilayah — SUM(usd) lintas
    // mata uang tidak ada artinya. Total Rupiah = Σ(lokal × kurs wilayah
    // domisili); totalUsd = padanan USD-nya (÷18300, untuk kompatibilitas
    // klien yang menampilkan fmtRp(totalUsd)).
    const sums = await one('SELECT COALESCE(SUM(gold), 0) AS gold, COALESCE(SUM(c.usd * COALESCE(r.exchange_rate, 1)), 0) AS totalRp FROM citizens c LEFT JOIN regions r ON r.id = c.home_region_id');
    const byRegion = await sql(
      `SELECT r.name AS name, COUNT(c.id) AS players
       FROM regions r LEFT JOIN citizens c ON c.region_id = r.id
       GROUP BY r.id, r.name ORDER BY players DESC, r.name ASC`);
    // Tren pendaftaran 7 hari (v5.7.13, Lane 15 — inovasi dari pola
    // "new players / daily trend" di dashboard analitik game: Analyse
    // (https://analyse.net/en/product) menampilkan pemain baru + kurva
    // harian, dan NationStates (https://browsergames.top/blog/nation-building-browser-games/)
    // menampilkan counter "dibuat hari ini" di homepage-nya. Satu query
    // ambil created_at 7 hari terakhir, lalu dikelompokkan per hari UTC
    // di JS (bucket ke-i = hari ke-i dari 7 hari terakhir, indeks 6 =
    // hari ini). Hanya-baca, tanpa migrasi skema.
    const weekStart = dayStart - 6 * 86400000;
    const recentRegs = await sql('SELECT created_at FROM users WHERE created_at >= ?', [weekStart]);
    const newByDay = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(dayStart - i * 86400000);
      newByDay.push({ day: d.toISOString().slice(0, 10), count: 0 });
    }
    for (const r of recentRegs) {
      const idx = Math.floor((Number(r.created_at) - weekStart) / 86400000);
      if (idx >= 0 && idx < 7) newByDay[idx].count++;
    }
    // Aktif harian/mingguan — DAU/WAU (v8.0.38, Lane 15, re-implementasi
    // bersih dari master: pekerjaan Lane 15 v6.0.6 yang sama hilang saat
    // reset 15 lane ke master v8.0.20, 5 Des 2026). Definisi mengikuti
    // standar industri (AccelByte AIS,
    // https://docs.accelbyte.io/gaming-services/services/ais/ais-metrics/ —
    // "Daily Active Users = pemain aktif hari itu", "Weekly Active Users
    // = aktif hari itu dan 6 hari sebelumnya, 7 hari total"; Unity
    // Analytics,
    // https://learn.unity.com/tutorial/create-and-interpret-basic-analytics-reports
    // — "WAU = pemain aktif dalam 7 hari terakhir dari hari tertentu"):
    // DAU = last_seen_at >= awal hari ini (UTC) — dayStart yang sama
    // dengan "Baru Hari Ini" + newByDay; WAU = last_seen_at >= awal 6
    // hari lalu — weekStart yang sama dengan tren 7 hari. "Aktif" =
    // heartbeat /api/me pernah menyentuh last_seen_at dalam jendela itu
    // — pemain yang baru mendaftar tapi belum pernah membuka game
    // (last_seen_at 0) TIDAK terhitung; akun banned tidak dihitung
    // (definisi yang sama dengan penghitung online countOnline() +
    // daftar "Tidak aktif" di api-core.js). Pola query sama dengan
    // countOnline() (JOIN users … WHERE last_seen_at >= ? AND
    // is_banned = 0). Catatan: DAU panel ini memakai awal hari UTC
    // seperti statistik lain di panel ini, sedangkan activeToday di
    // /api/world + /api/me memakai awal hari WIB (countActiveToday di
    // api-core.js) — keduanya "aktif hari ini", batas harinya saja
    // berbeda (UTC vs WIB). Hanya-baca, tanpa migrasi skema.
    const dauRow = await one(
      `SELECT COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id
       WHERE c.last_seen_at >= ? AND u.is_banned = 0`, [dayStart]);
    const wauRow = await one(
      `SELECT COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id
       WHERE c.last_seen_at >= ? AND u.is_banned = 0`, [weekStart]);
    // MAU (v8.0.38, Lane 15) — Monthly Active Users: last_seen_at >=
    // awal 29 hari lalu (monthStart), jendela 30 hari termasuk hari ini,
    // pola query yang sama persis dengan DAU/WAU di atas (JOIN users,
    // banned tidak dihitung). MAU >= WAU >= DAU selalu berlaku karena
    // jendelanya bersarang (30 hari mencakup 7 hari mencakup hari ini).
    const monthStart = dayStart - 29 * 86400000;
    const mauRow = await one(
      `SELECT COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id
       WHERE c.last_seen_at >= ? AND u.is_banned = 0`, [monthStart]);
    // Retensi pemain baru H+1 / H+7 / H+30 (v8.0.66, Lane 15) — kohort
    // pendaftaran per hari: dari pemain yang daftar tepat 1 / 7 / 30 hari
    // lalu, berapa yang MASIH terlihat (last_seen_at) sejak hari daftarnya
    // — ukuran "apakah pemain baru betah", pelengkap DAU/WAU/MAU yang hanya
    // menghitung siapa yang aktif tanpa peduli kapan daftarnya. Kohort d1 =
    // created_at dalam [awal kemarin, awal hari ini), kept bila last_seen_at
    // >= awal kemarin; d7 = daftar [awal 7 hari lalu, awal 6 hari lalu),
    // kept bila terlihat dalam 7 hari terakhir; d30 = daftar [awal 30 hari
    // lalu, awal 29 hari lalu), kept bila terlihat dalam 30 hari terakhir.
    // Akun banned tidak dihitung (sama seperti DAU/WAU/MAU). Hanya-baca,
    // tanpa migrasi skema; satu query per kohort mengikuti pola DAU/WAU/MAU.
    const retQuery = `SELECT COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN c.last_seen_at >= ? THEN 1 ELSE 0 END), 0) AS kept
       FROM users u JOIN citizens c ON c.user_id = u.id
       WHERE u.created_at >= ? AND u.created_at < ? AND u.is_banned = 0`;
    const retD1 = await one(retQuery, [dayStart - 86400000, dayStart - 86400000, dayStart]);
    const retD7 = await one(retQuery, [dayStart - 6 * 86400000, dayStart - 7 * 86400000, dayStart - 6 * 86400000]);
    const retD30 = await one(retQuery, [dayStart - 29 * 86400000, dayStart - 30 * 86400000, dayStart - 29 * 86400000]);
    // Distribusi level pemain (v8.0.67, Lane 15) — berapa pemain di tiap
    // rentang level (Lv 1–4 / 5–9 / 10–19 / 20+, mengikuti tonggak
    // achievement level 10/20 di game + rentang koreksi admin 1–100):
    // admin melihat apakah pemain naik level atau mentok di level rendah.
    // Satu query GROUP BY level lalu dikelompokkan per rentang di JS
    // (pola yang sama dengan newByDay di atas); banned tidak dihitung.
    // Hanya-baca, tanpa migrasi skema.
    const levelRows = await sql(
      `SELECT c.level AS level, COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id
       WHERE u.is_banned = 0 GROUP BY c.level ORDER BY c.level`);
    const levelDist = [
      { label: 'Lv 1–4', count: 0 },
      { label: 'Lv 5–9', count: 0 },
      { label: 'Lv 10–19', count: 0 },
      { label: 'Lv 20+', count: 0 },
    ];
    for (const row of levelRows) {
      const lv = Number(row.level);
      const idx = lv < 5 ? 0 : lv < 10 ? 1 : lv < 20 ? 2 : 3;
      levelDist[idx].count += Number(row.n);
    }
    res.json({
      day: todayStr(),
      totalPlayers: Number(totalRow.n),
      newToday: Number(newRow.n),
      banned: Number(bannedRow.n),
      premiumActive: Number(premRow.n),
      activeToday: Number(dauRow.n),
      active7d: Number(wauRow.n),
      active30d: Number(mauRow.n),
      retention: {
        d1: { total: Number(retD1.total), kept: Number(retD1.kept) },
        d7: { total: Number(retD7.total), kept: Number(retD7.kept) },
        d30: { total: Number(retD30.total), kept: Number(retD30.kept) },
      },
      levelDist,
      premiumSoldToday: Number(salesToday.n),
      premiumDaysSoldToday: Number(salesToday.days),
      premiumGoldToday: Number(salesToday.gold),
      totalGold: Number(sums.gold),
      totalUsd: Number(sums.totalRp) / 18300,
      totalRp: Number(sums.totalRp),
      newByDay,
      byRegion: byRegion.map((x) => ({ name: x.name, players: Number(x.players) })),
    });
  }));

  // ---------- DAFTAR PEMAIN ----------
  app.get('/api/admin/players', authRequired, admin, r(async (req, res) => {
    const q = (req.query.q || '').trim();
    const params = [];
    let where = '1=1';
    const targetId = parseTargetId(q);
    if (targetId) { where += ' AND u.id = ?'; params.push(targetId); }
    else if (q) { where += ' AND (u.username LIKE ? OR u.email LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
    const rows = await sql(
      `SELECT u.id, u.username, u.email, u.avatar, u.is_admin, u.is_banned, u.banned_reason,
         u.premium_until, u.created_at, u.is_moderator, u.is_brand_ambassador, c.level, c.gold, c.usd, c.credit_score, c.title,
         r.currency_code AS cur_code, r.exchange_rate AS cur_rate, r.name AS home_region_name
       FROM users u JOIN citizens c ON c.user_id = u.id
       LEFT JOIN regions r ON r.id = c.home_region_id
       WHERE ${where} ORDER BY u.id ASC LIMIT 100`,
      params);
    // Hitung total di atas LIMIT 100 (bug Khalid 28 Nov 2026: panel Hadiah
    // Massal menampilkan "99 dari 100" padahal populasi 216 — daftar
    // terpotong 100 baris, tapi total/eligible harus menghitung SEMUA
    // pemain yang cocok filter). COUNT(*) di Postgres mengembalikan
    // string → Number() seperti di tempat lain.
    const totalRow = await one(
      `SELECT COUNT(*) AS n FROM users u JOIN citizens c ON c.user_id = u.id WHERE ${where}`,
      params);
    const eligRow = await one(
      `SELECT COUNT(*) AS n FROM users u JOIN citizens c ON c.user_id = u.id WHERE ${where} AND u.is_banned = 0`,
      params);
    res.json({
      total: Number(totalRow.n),
      eligible: Number(eligRow.n),
      players: rows.map((p) => ({
        ...p,
        // v7.0.46: c.usd = unit lokal pemain; klien menampilkan fmtMoney
        // dengan kode/kurs wilayah domisili ini (fallback Rp bila tanpa
        // wilayah: cur_code null → tampil Rupiah).
        curCode: p.home_region_name ? (p.cur_code || regionCurrencyCode(p.home_region_name)) : null,
        curRate: p.home_region_name ? (Number(p.cur_rate) || 1) : null,
        publicId: publicId(p.id),
        isPremium: p.premium_until > Date.now(),
      })),
    });
  }));

  // ---------- STATISTIK SHARE LINK (v4.6.0) ----------
  // Admin HANYA MELIHAT — tidak ada aksi ubah dari statistik ini.
  // Data dari tabel yang SAMA dengan fitur share (share_clicks) dengan
  // definisi yang SAMA: klik terhitung = gold_given > 0; emas = klik × 10
  // (bukan hitung ulang dengan cara berbeda). Urutan: emas total
  // terbanyak dulu (lalu klik total). Pemain yang belum pernah membagikan
  // link (belum ada baris share_clicks) tidak muncul — wajar, karena
  // statistik ini tentang yang membagikan.
  app.get('/api/admin/share', authRequired, admin, r(async (req, res) => {
    const day = todayStr();
    const rows = await sql(
      `SELECT c.id AS citizen_id, u.id AS user_id, u.username,
         SUM(CASE WHEN sc.day = ? AND sc.gold_given > 0 THEN 1 ELSE 0 END) AS clicks_today,
         SUM(CASE WHEN sc.gold_given > 0 THEN 1 ELSE 0 END) AS clicks_total,
         SUM(CASE WHEN sc.day = ? THEN sc.gold_given ELSE 0 END) AS gold_today,
         SUM(sc.gold_given) AS gold_total
       FROM share_clicks sc
       JOIN citizens c ON c.id = sc.owner_id
       JOIN users u ON u.id = c.user_id
       GROUP BY c.id, u.id, u.username
       ORDER BY gold_total DESC, clicks_total DESC, u.username ASC`,
      [day, day]);
    const summary = rows.reduce((s, r) => ({
      players: s.players + 1,
      clicksToday: s.clicksToday + Number(r.clicks_today),
      clicksTotal: s.clicksTotal + Number(r.clicks_total),
      goldToday: s.goldToday + Number(r.gold_today),
      goldTotal: s.goldTotal + Number(r.gold_total),
    }), { players: 0, clicksToday: 0, clicksTotal: 0, goldToday: 0, goldTotal: 0 });
    res.json({
      day,
      perClick: SHARE_GOLD_PER_CLICK,
      summary,
      rows: rows.map((r) => ({
        citizenId: Number(r.citizen_id),
        userId: Number(r.user_id),
        username: r.username,
        publicId: publicId(Number(r.user_id)),
        clicksToday: Number(r.clicks_today),
        clicksTotal: Number(r.clicks_total),
        goldToday: Number(r.gold_today),
        goldTotal: Number(r.gold_total),
      })),
    });
  }));

  // ---------- LOG ADMIN ----------
  // Deteksi IP voting (v5.7.8): daftar peringatan + ban otomatis dari
  // sistem deteksi voting ganda — admin memeriksa sebelum ban manual.
  app.get('/api/admin/vote-warnings', authRequired, admin, r(async (req, res) => {
    const rows = await sql(`SELECT w.*, u.username AS username FROM vote_ip_warnings w
      JOIN citizens c ON c.id = w.citizen_id JOIN users u ON u.id = c.user_id
      ORDER BY w.created_at DESC LIMIT 100`, []);
    res.json({ warnings: rows.map((w) => ({
      id: w.id, citizenId: w.citizen_id, username: w.username, ip: w.ip,
      kind: w.kind, electionId: w.election_id, choice: w.choice,
      status: w.status, createdAt: w.created_at,
    })) });
  }));

  app.get('/api/admin/actions', authRequired, admin, r(async (req, res) => {
    const rows = await sql(
      `SELECT a.*, au.username AS admin_name, tu.username AS target_name
       FROM admin_actions a
       LEFT JOIN users au ON au.id = a.admin_id
       JOIN users tu ON tu.id = a.target_id
       ORDER BY a.created_at DESC LIMIT 100`);
    res.json({ actions: rows });
  }));

  // ---------- BAN / UNBAN ----------
  app.post('/api/admin/ban', authRequired, admin, r(async (req, res) => {
    const { user_id, reason } = req.body || {};
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    if (target.is_admin) return res.status(400).json({ error: 'Akun admin tidak bisa dibanned.' });
    if (target.is_banned) return res.status(400).json({ error: 'Pemain ini sudah dibanned.' });
    const cleanReason = (reason || '').trim().slice(0, 200);
    if (!cleanReason) return res.status(400).json({ error: 'Alasan ban wajib diisi.' });
    await tx(async (t) => { await banUserTx(t, req.userId, target, cleanReason); });
    res.json({ ok: true });
  }));

  app.post('/api/admin/unban', authRequired, admin, r(async (req, res) => {
    const { user_id } = req.body || {};
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    if (!target.is_banned) return res.status(400).json({ error: 'Pemain ini tidak sedang dibanned.' });
    await tx(async (t) => {
      await t.run("UPDATE users SET is_banned = 0, banned_reason = '', banned_at = 0 WHERE id = ?", [target.id]);
      await logAction(t, req.userId, target.id, 'unban', 'Unban: akses dipulihkan');
      await notifyCitizen(t, target.citizen_id, 'Ban dicabut', 'Admin mencabut ban akunmu. Kamu bisa masuk kembali.');
      // Ban karena skor kredit 0 → skor dikembalikan ke 50 (kesempatan
      // kedua, v3.0.0) supaya pemain tidak langsung bermain dengan skor 0.
      // Ban manual (alasan lain) tidak menyentuh skor.
      if ((target.banned_reason || '').startsWith('Skor kredit')) {
        const now = Date.now();
        await t.run('UPDATE citizens SET credit_score = ?, credit_updated_at = ? WHERE id = ?', [CREDIT_UNBAN_RESET_SCORE, now, target.citizen_id]);
        await t.run('INSERT INTO credit_history (citizen_id, delta, score_after, reason, created_at) VALUES (?,?,?,?,?) RETURNING id',
          [target.citizen_id, CREDIT_UNBAN_RESET_SCORE, CREDIT_UNBAN_RESET_SCORE, 'Unban: skor dipulihkan ke 50 (kesempatan kedua)', now]);
        await logAction(t, req.userId, target.id, 'credit_restore', `Skor kredit dipulihkan ke ${CREDIT_UNBAN_RESET_SCORE} (unban)`);
      }
    });
    res.json({ ok: true });
  }));

  // ---------- BAN MASSAL BERDASARKAN POLA EMAIL (bot-defense, v7.0.74) ----------
  // Perintah pemilik 2 Des 2026: 113+ akun bot @test.com tidak waras
  // di-ban satu-satu. Satu aksi mem-ban semua akun yang emailnya cocok
  // pola (mis. "@test.com"), diawali pratinjau jumlah (GET preview) +
  // konfirmasi dua langkah di klien (tanpa dialog native — lihat bug #91).
  // Tiap akun di-ban lewat banUserTx (log 'ban' + notifikasi per akun) +
  // satu ringkasan 'ban_bulk' di admin_actions. Pola dicocokkan sebagai
  // substring pada email huruf kecil; karakter LIKE (%/_) ditolak supaya
  // pola tidak melebar diam-diam. Akun admin + yang sudah banned dilewati.
  // Batas 500 akun/aksi supaya satu klik tidak pernah meledak.
  const BULK_BAN_MAX = 500;
  app.get('/api/admin/ban-bulk/preview', authRequired, admin, r(async (req, res) => {
    const pattern = String(req.query.pattern || '').trim().toLowerCase();
    if (pattern.length < 3) return res.status(400).json({ error: 'Pola minimal 3 karakter.' });
    if (/[%_]/.test(pattern)) return res.status(400).json({ error: 'Pola tidak boleh mengandung % atau _.' });
    const like = `%${pattern}%`;
    const totalRow = await one('SELECT COUNT(*) AS n FROM users WHERE email LIKE ? AND is_admin = 0', [like]);
    const bannedRow = await one('SELECT COUNT(*) AS n FROM users WHERE email LIKE ? AND is_admin = 0 AND is_banned = 1', [like]);
    const sample = await sql('SELECT username, email FROM users WHERE email LIKE ? AND is_admin = 0 AND is_banned = 0 ORDER BY id ASC LIMIT 5', [like]);
    const total = Number(totalRow?.n || 0);
    const alreadyBanned = Number(bannedRow?.n || 0);
    res.json({ ok: true, pattern, total, alreadyBanned, toBan: total - alreadyBanned, sample });
  }));

  app.post('/api/admin/ban-bulk', authRequired, admin, r(async (req, res) => {
    const pattern = String(req.body?.pattern || '').trim().toLowerCase();
    const cleanReason = String(req.body?.reason || '').trim().slice(0, 200);
    if (pattern.length < 3) return res.status(400).json({ error: 'Pola minimal 3 karakter.' });
    if (/[%_]/.test(pattern)) return res.status(400).json({ error: 'Pola tidak boleh mengandung % atau _.' });
    if (!cleanReason) return res.status(400).json({ error: 'Alasan ban wajib diisi.' });
    const like = `%${pattern}%`;
    const targets = await sql(
      `SELECT u.id, u.username, u.email, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id
       WHERE u.email LIKE ? AND u.is_admin = 0 AND u.is_banned = 0 ORDER BY u.id ASC LIMIT ?`,
      [like, BULK_BAN_MAX]);
    const alreadyRow = await one('SELECT COUNT(*) AS n FROM users WHERE email LIKE ? AND is_admin = 0 AND is_banned = 1', [like]);
    const banned = [];
    await tx(async (t) => {
      for (const target of targets) {
        await banUserTx(t, req.userId, target, cleanReason);
        banned.push(target.username);
      }
      await logAction(t, req.userId, req.userId, 'ban_bulk', `Ban massal pola "${pattern}": ${banned.length} akun (alasan: ${cleanReason})`);
    });
    res.json({ ok: true, pattern, banned: banned.length, alreadyBanned: Number(alreadyRow?.n || 0), sample: banned.slice(0, 5) });
  }));

  // ---------- BERI PREMIUM ----------
  app.post('/api/admin/premium', authRequired, admin, r(async (req, res) => {
    const { user_id, months } = req.body || {};
    const m = Number(months);
    if (!PREMIUM_MONTHS.includes(m)) return res.status(400).json({ error: 'Durasi premium harus 1, 3, 6, atau 12 bulan.' });
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const now = Date.now();
    const until = Math.max(now, target.premium_until || 0) + m * 30 * DAY_MS;
    const kind = grantKind(req.body);
    await tx(async (t) => {
      await t.run('UPDATE users SET premium_until = ? WHERE id = ?', [until, target.id]);
      await logAction(t, req.userId, target.id, 'premium', `Premium ${m} bulan (sampai ${new Date(until).toLocaleDateString('id-ID')}) (${kind})`);
      // Penjualan Premium (v6.0.10): grant manual kind PEMBELIAN (top-up
      // WhatsApp yang dipenuhi admin) dicatat sebagai penjualan — 1 bulan
      // = 30 hari, gold_paid 0 (dibayar Rupiah, bukan emas). Grant HADIAH
      // TIDAK dicatat (bukan penjualan).
      if (kind === 'pembelian') {
        await t.run("INSERT INTO premium_sales (user_id, days, gold_paid, kind, created_at) VALUES (?,?,0,'manual',?)", [target.id, m * 30, now]);
      }
      const note = kind === 'pembelian'
        ? { title: 'Pembelian diterima', content: `Premium ${m} bulan diterima dari pembelian.` }
        : { title: 'Kamu mendapat Premium!', content: `Admin memberimu Premium ${m} bulan. Nikmati keuntungannya!` };
      await notifyCitizen(t, target.citizen_id, note.title, note.content);
    });
    res.json({ ok: true, premium_until: until });
  }));

  // ---------- GELAR PEMAIN / NAME TAG (v6.0.26) ----------
  // Gelar = teks kosmetik yang ditetapkan ADMIN secara manual per pemain
  // (mis. "Sultan 1" untuk yang top-up banyak) — tanpa efek statistik,
  // hadiah, atau gameplay apa pun. Validasi di server (defense in depth;
  // render client pun selalu lewat esc()): trim, 1–30 karakter, tolak
  // '<' dan '>' supaya gelar tidak bisa membawa HTML/script.
  function cleanTitle(raw) {
    const t = String(raw ?? '').trim();
    if (!t) return { error: 'Gelar tidak boleh kosong.' };
    if (t.length > TITLE_MAX_LEN) return { error: `Gelar maksimal ${TITLE_MAX_LEN} karakter.` };
    if (/[<>]/.test(t)) return { error: 'Gelar tidak boleh mengandung < atau >.' };
    return { title: t };
  }
  async function findTitleTarget(userId) {
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(userId)]);
    return target || null;
  }
  app.post('/api/admin/title', authRequired, admin, r(async (req, res) => {
    const { user_id, title } = req.body || {};
    const checked = cleanTitle(title);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const target = await findTitleTarget(user_id);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('UPDATE citizens SET title = ? WHERE id = ?', [checked.title, target.citizen_id]);
      await logAction(t, req.userId, target.id, 'title', `Gelar diberikan: "${checked.title}"`);
      await notifyCitizen(t, target.citizen_id, 'Kamu mendapat gelar!', `Admin memberimu gelar "${checked.title}". Gelar ini tampil di samping namamu.`);
    });
    res.json({ ok: true, title: checked.title });
  }));

  app.post('/api/admin/title/remove', authRequired, admin, r(async (req, res) => {
    const { user_id } = req.body || {};
    const target = await findTitleTarget(user_id);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('UPDATE citizens SET title = NULL WHERE id = ?', [target.citizen_id]);
      await logAction(t, req.userId, target.id, 'title_remove', 'Gelar dihapus');
      await notifyCitizen(t, target.citizen_id, 'Gelarmu dicabut', 'Admin mencabut gelarmu.');
    });
    res.json({ ok: true });
  }));

  // ---------- ATUR LEVEL PEMAIN (v7.0.68, perintah pemilik 2 Des 2026) ----------
  // Admin mengubah level seorang pemain lewat Panel Admin (#/admin, kartu
  // pemain). Level = kolom citizens.level; XP tersimpan = sisa dalam level
  // berjalan (xpForLevel(L) = L*100, game.js). TIDAK ADA LEVEL_MAX di kode
  // game — achievement tertinggi level_50 — jadi rentang admin 1–100
  // (cukup di atas semua konten level, mencegah angka absurd seperti
  // 999999). Set level L => level = L, xp = 0 (awal level L, konsisten
  // dengan model sisa-XP: xp selalu dalam [0, L*100)). BUKAN naik level
  // normal: TANPA emas level-up, TANPA payout referral, TANPA penanda
  // kronik — murni alat koreksi admin (mis. perbaiki level hasil exploit).
  // Pemain tetap bisa mengklaim achievement level (10/20/35/50) lewat
  // alur klaim normal karena kini memenuhi syarat levelnya. Jejak di
  // admin_actions + notifikasi ADMIN ke pemain.
  const ADMIN_LEVEL_MIN = 1;
  const ADMIN_LEVEL_MAX = 100;
  app.post('/api/admin/users/:id/level', authRequired, admin, r(async (req, res) => {
    const rawLevel = (req.body || {}).level;
    if (typeof rawLevel !== 'number' && typeof rawLevel !== 'string') {
      return res.status(400).json({ error: `Level harus bilangan bulat ${ADMIN_LEVEL_MIN}–${ADMIN_LEVEL_MAX}.` });
    }
    const level = Number(rawLevel);
    if (!Number.isInteger(level) || level < ADMIN_LEVEL_MIN || level > ADMIN_LEVEL_MAX) {
      return res.status(400).json({ error: `Level harus bilangan bulat ${ADMIN_LEVEL_MIN}–${ADMIN_LEVEL_MAX}.` });
    }
    const targetId = parseTargetId(req.params.id);
    if (!targetId) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const target = await one('SELECT u.*, c.id AS citizen_id, c.level AS old_level FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [targetId]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('UPDATE citizens SET level = ?, xp = 0 WHERE id = ?', [level, target.citizen_id]);
      await logAction(t, req.userId, target.id, 'level', `Level ${target.old_level} → ${level} (XP direset ke 0)`);
      await notifyCitizen(t, target.citizen_id, 'Levelmu diubah admin', `Admin mengubah levelmu dari ${target.old_level} menjadi ${level}.`);
    });
    res.json({ ok: true, user_id: target.id, level, xp: 0 });
  }));

  // ---------- MODERATOR & BRAND AMBASSADOR (v6.0.28, skema 46) ----------
  // Peran diberikan admin lewat Panel Admin (tidak ada endpoint promosi
  // diri). Moderator TIDAK mendapat kuasa admin: semua route admin lama
  // tetap adminOnly — moderator hanya bisa mengusulkan lewat antrean
  // (mod_requests) + membalas saran langsung (endpoint /api/mod/*).
  const ROLE_COLS = { moderator: 'is_moderator', ambassador: 'is_brand_ambassador' };
  const ROLE_LABELS = { moderator: 'Moderator', ambassador: 'Brand Ambassador' };
  app.post('/api/admin/roles', authRequired, admin, r(async (req, res) => {
    const { user_id, role, grant } = req.body || {};
    if (!ROLE_COLS[role]) return res.status(400).json({ error: 'Peran harus moderator atau ambassador.' });
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    if (target.is_admin) return res.status(400).json({ error: 'Akun admin sudah punya semua kuasa.' });
    const want = grant === true || grant === 'true' || grant === 1;
    if (!!target[ROLE_COLS[role]] === want) {
      return res.status(400).json({ error: want ? `Pemain ini sudah jadi ${ROLE_LABELS[role]}.` : `Pemain ini bukan ${ROLE_LABELS[role]}.` });
    }
    await tx(async (t) => {
      await t.run(`UPDATE users SET ${ROLE_COLS[role]} = ? WHERE id = ?`, [want ? 1 : 0, target.id]);
      await logAction(t, req.userId, target.id, want ? 'role_grant' : 'role_revoke', `${ROLE_LABELS[role]} ${want ? 'diberikan ke' : 'dicabut dari'} ${target.username}`);
      await notifyCitizen(t, target.citizen_id,
        want ? `Kamu jadi ${ROLE_LABELS[role]}!` : `Peran ${ROLE_LABELS[role]} dicabut`,
        want
          ? (role === 'moderator' ? 'Admin menjadikanmu Moderator. Kamu bisa membalas saran langsung, dan mengusulkan ban / draf pengumuman / balasan kritik untuk disetujui admin.' : 'Admin menjadikanmu Brand Ambassador. Bagikan link pribadimu — tiap klik valid dapat Rp10, bisa ditarik lewat WhatsApp admin.')
          : `Admin mencabut peran ${ROLE_LABELS[role]} dari akunmu.`);
    });
    res.json({ ok: true, role, granted: want });
  }));

  // GET /api/admin/roles — daftar moderator + ambassador aktif.
  app.get('/api/admin/roles', authRequired, admin, r(async (req, res) => {
    const rows = await sql(
      `SELECT u.id, u.username, u.email, u.is_moderator, u.is_brand_ambassador, c.id AS citizen_id
       FROM users u JOIN citizens c ON c.user_id = u.id
       WHERE u.is_moderator = 1 OR u.is_brand_ambassador = 1 ORDER BY u.username ASC`);
    res.json({
      moderators: rows.filter((x) => x.is_moderator).map((x) => ({ ...x, publicId: publicId(x.id) })),
      ambassadors: rows.filter((x) => x.is_brand_ambassador).map((x) => ({ ...x, publicId: publicId(x.id) })),
    });
  }));

  // GET /api/admin/mod-requests?status=pending — antrean usulan moderator.
  app.get('/api/admin/mod-requests', authRequired, admin, r(async (req, res) => {
    const status = (req.query.status || '').trim();
    const where = ['pending', 'approved', 'rejected'].includes(status) ? 'WHERE mr.status = ?' : '';
    const params = where ? [status] : [];
    const rows = await sql(
      `SELECT mr.*, mu.username AS moderator_name, tu.username AS target_name,
         st.topic AS ticket_topic, st.type AS ticket_type
       FROM mod_requests mr
       JOIN users mu ON mu.id = mr.moderator_id
       LEFT JOIN users tu ON tu.id = mr.target_user_id
       LEFT JOIN support_tickets st ON st.id = mr.ticket_id
       ${where} ORDER BY mr.created_at DESC, mr.id DESC LIMIT 200`,
      params);
    res.json({ requests: rows });
  }));

  // POST /api/admin/mod-requests/:id/decision { decision: 'approve'|'reject', note? }
  // Saat approve, server MENGEKSEKUSI aksinya sendiri (ban / terbitkan
  // pengumuman / kirim balasan kritik) — moderator tidak pernah mengeksekusi
  // langsung. Reject = tidak ada efek selain pemberitahuan ke moderator.
  app.post('/api/admin/mod-requests/:id/decision', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const decision = req.body?.decision;
    const note = String(req.body?.note || '').trim().slice(0, 500);
    if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Keputusan harus approve atau reject.' });
    const mr = await one('SELECT * FROM mod_requests WHERE id = ?', [id]);
    if (!mr) return res.status(404).json({ error: 'Usulan tidak ditemukan.' });
    if (mr.status !== 'pending') return res.status(400).json({ error: 'Usulan ini sudah diputuskan.' });
    const mod = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [mr.moderator_id]);
    if (decision === 'approve') {
      // Validasi ulang SEBELUM mengubah status — bila target sudah tidak
      // valid (mis. sudah dibanned / tiket hilang), tolak dengan 400 dan
      // biarkan usulan tetap pending untuk ditinjau ulang.
      if (mr.type === 'ban') {
        const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [mr.target_user_id]);
        if (!target) return res.status(400).json({ error: 'Pemain target tidak ditemukan.' });
        if (target.is_admin) return res.status(400).json({ error: 'Akun admin tidak bisa dibanned.' });
        if (target.is_banned) return res.status(400).json({ error: 'Pemain ini sudah dibanned.' });
      }
      if (mr.type === 'critic_reply') {
        const ticket = await one('SELECT * FROM support_tickets WHERE id = ?', [mr.ticket_id]);
        if (!ticket) return res.status(400).json({ error: 'Tiket tidak ditemukan.' });
      }
      await tx(async (t) => {
        await t.run("UPDATE mod_requests SET status = 'approved', decided_by = ?, decided_at = ?, admin_note = ? WHERE id = ?", [req.userId, Date.now(), note || null, id]);
        if (mr.type === 'ban') {
          const target = await t.one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [mr.target_user_id]);
          await banUserTx(t, req.userId, target, String(mr.body || '').trim().slice(0, 200));
          await logAction(t, req.userId, mr.moderator_id, 'mod_request_approve', `Usulan ban #${id} disetujui (oleh moderator ${mod?.username || '?'})`);
        } else if (mr.type === 'announcement') {
          const ins = await t.run('INSERT INTO announcements (title, body, created_at, created_by) VALUES (?,?,?,?) RETURNING id',
            [String(mr.title || '').trim().slice(0, 120), String(mr.body || '').trim().slice(0, 5000), Date.now(), req.userId]);
          await logAction(t, req.userId, req.userId, 'announcement_create', `Pengumuman dibuat (draf moderator #${id}): "${String(mr.title || '').trim().slice(0, 80)}"`);
          await logAction(t, req.userId, mr.moderator_id, 'mod_request_approve', `Draf pengumuman #${id} disetujui → pengumuman #${ins.id}`);
        } else if (mr.type === 'critic_reply') {
          const ticket = await t.one('SELECT * FROM support_tickets WHERE id = ?', [mr.ticket_id]);
          await notifyCitizen(t, ticket.citizen_id, 'Balasan dari Admin', String(mr.body || '').trim());
          await t.run("UPDATE support_tickets SET status = 'dibaca' WHERE id = ? AND status = 'baru'", [mr.ticket_id]);
          await logAction(t, req.userId, mr.moderator_id, 'mod_request_approve', `Balasan kritik #${id} (tiket #${mr.ticket_id}) disetujui + dikirim`);
        }
        if (mod) await notifyCitizen(t, mod.citizen_id, 'Usulanmu disetujui', `Usulan ${mr.type === 'ban' ? 'ban' : mr.type === 'announcement' ? 'pengumuman' : 'balasan kritik'} #${id} disetujui admin dan sudah dijalankan.`);
      });
      res.json({ ok: true, decision: 'approve' });
    } else {
      await tx(async (t) => {
        await t.run("UPDATE mod_requests SET status = 'rejected', decided_by = ?, decided_at = ?, admin_note = ? WHERE id = ?", [req.userId, Date.now(), note || null, id]);
        await logAction(t, req.userId, mr.moderator_id, 'mod_request_reject', `Usulan ${mr.type} #${id} ditolak${note ? `: ${note}` : ''}`);
        if (mod) await notifyCitizen(t, mod.citizen_id, 'Usulanmu ditolak', `Usulan ${mr.type === 'ban' ? 'ban' : mr.type === 'announcement' ? 'pengumuman' : 'balasan kritik'} #${id} ditolak admin.${note ? ` Catatan admin: ${note}` : ''}`);
      });
      res.json({ ok: true, decision: 'reject' });
    }
  }));

  // GET /api/admin/ambassadors — satu baris per ambassador: nama + ID,
  // link, klik valid, klik tidak valid, rupiah didapat (valid × tarif
  // per-ambassador saat ini, default Rp10), saldo, status penarikan
  // terakhir, klik terakhir (waktu/valid/alasan). Tarif per-ambassador
  // (clickRp) + penanda tarif kustom (clickRpCustom) dikembalikan supaya
  // panel admin bisa menampilkan + mengeditnya (v6.0.40, skema 50).
  app.get('/api/admin/ambassadors', authRequired, admin, r(async (req, res) => {
    const rows = await sql(
      `SELECT u.id AS user_id, u.username, c.id AS citizen_id, c.share_code, c.ambassador_rp, c.ambassador_click_rp,
         COALESCE(SUM(CASE WHEN ac.valid = 1 THEN 1 ELSE 0 END), 0) AS clicks_valid,
         COALESCE(SUM(CASE WHEN ac.valid = 0 THEN 1 ELSE 0 END), 0) AS clicks_invalid,
         (SELECT status FROM ambassador_withdrawals w WHERE w.citizen_id = c.id ORDER BY w.created_at DESC, w.id DESC LIMIT 1) AS last_withdrawal_status,
         (SELECT amount_rp FROM ambassador_withdrawals w WHERE w.citizen_id = c.id ORDER BY w.created_at DESC, w.id DESC LIMIT 1) AS last_withdrawal_amount,
         (SELECT created_at FROM ambassador_clicks k WHERE k.citizen_id = c.id ORDER BY k.created_at DESC, k.id DESC LIMIT 1) AS last_click_at,
         (SELECT valid FROM ambassador_clicks k WHERE k.citizen_id = c.id ORDER BY k.created_at DESC, k.id DESC LIMIT 1) AS last_click_valid,
         (SELECT reason FROM ambassador_clicks k WHERE k.citizen_id = c.id ORDER BY k.created_at DESC, k.id DESC LIMIT 1) AS last_click_reason
       FROM citizens c JOIN users u ON u.id = c.user_id
       LEFT JOIN ambassador_clicks ac ON ac.citizen_id = c.id
       WHERE u.is_brand_ambassador = 1
       GROUP BY u.id, u.username, c.id, c.share_code, c.ambassador_rp, c.ambassador_click_rp
       ORDER BY clicks_valid DESC, u.username ASC`);
    const recent = await sql(
      `SELECT ac.*, u.username AS ambassador_name FROM ambassador_clicks ac
       JOIN citizens c ON c.id = ac.citizen_id JOIN users u ON u.id = c.user_id
       ORDER BY ac.created_at DESC, ac.id DESC LIMIT 20`);
    res.json({
      ambassadors: rows.map((a) => {
        const clickRp = ambassadorClickRp(a);
        return {
          userId: Number(a.user_id), username: a.username, publicId: publicId(Number(a.user_id)),
          citizenId: Number(a.citizen_id), shareCode: a.share_code || null,
          clicksValid: Number(a.clicks_valid), clicksInvalid: Number(a.clicks_invalid),
          clickRp, clickRpCustom: a.ambassador_click_rp !== null && a.ambassador_click_rp !== undefined,
          rpEarned: Number(a.clicks_valid) * clickRp, balanceRp: Number(a.ambassador_rp || 0),
          lastWithdrawalStatus: a.last_withdrawal_status || null,
          lastWithdrawalAmount: a.last_withdrawal_amount == null ? null : Number(a.last_withdrawal_amount),
          lastClickAt: a.last_click_at == null ? null : Number(a.last_click_at),
          lastClickValid: a.last_click_valid == null ? null : Number(a.last_click_valid) === 1,
          lastClickReason: a.last_click_reason || null,
        };
      }),
      recentClicks: recent.map((k) => ({
        ambassadorName: k.ambassador_name, valid: Number(k.valid) === 1,
        reason: k.reason || null, createdAt: Number(k.created_at),
      })),
    });
  }));

  // POST /api/admin/ambassadors/:citizenId/click-rp { clickRp } — ubah
  // komisi per klik SATU ambassador (v6.0.40, skema 50). Nilai disimpan
  // apa adanya di citizens.ambassador_click_rp (bukan NULL): 10 = sama
  // dengan tarif default, 0 = ambassador itu tidak dapat komisi per klik.
  // Validasi: harus bilangan bulat 0–BA_CLICK_RP_MAX; hanya warga yang
  // berstatus Brand Ambassador aktif; dicatat via logAction.
  app.post('/api/admin/ambassadors/:citizenId/click-rp', authRequired, admin, r(async (req, res) => {
    const citizenId = Number(req.params.citizenId);
    const raw = req.body?.clickRp;
    const okShape = typeof raw === 'number' || (typeof raw === 'string' && /^-?\d+$/.test(raw.trim()));
    if (!okShape) return res.status(400).json({ error: 'Komisi per klik harus bilangan bulat.' });
    const clickRp = Number(raw);
    if (!Number.isInteger(clickRp) || clickRp < 0 || clickRp > BA_CLICK_RP_MAX) {
      return res.status(400).json({ error: `Komisi per klik harus bilangan bulat 0–${BA_CLICK_RP_MAX}.` });
    }
    const target = await one('SELECT c.id AS citizen_id, u.id AS user_id, u.username, u.is_brand_ambassador FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [citizenId]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    if (!target.is_brand_ambassador) return res.status(400).json({ error: 'Pemain ini bukan Brand Ambassador aktif.' });
    await tx(async (t) => {
      await t.run('UPDATE citizens SET ambassador_click_rp = ? WHERE id = ?', [clickRp, citizenId]);
      await logAction(t, req.userId, target.user_id, 'ambassador_click_rp', `Komisi klik ${target.username} diubah jadi Rp${clickRp}/klik${clickRp === BA_CLICK_RP ? ' (sama dengan tarif default)' : ''}`);
    });
    res.json({ ok: true, clickRp });
  }));

  // GET /api/admin/withdrawals?status=pending — permintaan tarik dana.
  app.get('/api/admin/withdrawals', authRequired, admin, r(async (req, res) => {
    const status = (req.query.status || '').trim();
    const where = ['pending', 'paid', 'rejected'].includes(status) ? 'WHERE w.status = ?' : '';
    const params = where ? [status] : [];
    const rows = await sql(
      `SELECT w.*, u.username, u.id AS user_id FROM ambassador_withdrawals w
       JOIN citizens c ON c.id = w.citizen_id JOIN users u ON u.id = c.user_id
       ${where} ORDER BY w.created_at DESC, w.id DESC LIMIT 200`, params);
    res.json({ withdrawals: rows.map((w) => ({ ...w, publicId: publicId(w.user_id) })) });
  }));

  // POST /api/admin/withdrawals/:id/decision { decision: 'pay'|'reject' }
  // 'pay': potong saldo secara atomik dalam transaksi (saldo kurang → 400,
  // permintaan tetap pending). 'reject': saldo utuh.
  app.post('/api/admin/withdrawals/:id/decision', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const decision = req.body?.decision;
    if (!['pay', 'reject'].includes(decision)) return res.status(400).json({ error: 'Keputusan harus pay atau reject.' });
    const w = await one('SELECT w.*, u.id AS user_id, u.username FROM ambassador_withdrawals w JOIN citizens c ON c.id = w.citizen_id JOIN users u ON u.id = c.user_id WHERE w.id = ?', [id]);
    if (!w) return res.status(404).json({ error: 'Permintaan penarikan tidak ditemukan.' });
    if (w.status !== 'pending') return res.status(400).json({ error: 'Permintaan ini sudah diputuskan.' });
    if (decision === 'pay') {
      const done = await tx(async (t) => {
        const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [w.citizen_id]);
        if (Number(locked.ambassador_rp || 0) < Number(w.amount_rp)) return false;
        await t.run('UPDATE citizens SET ambassador_rp = ambassador_rp - ? WHERE id = ?', [w.amount_rp, w.citizen_id]);
        await t.run("UPDATE ambassador_withdrawals SET status = 'paid', decided_by = ? WHERE id = ?", [req.userId, id]);
        await logAction(t, req.userId, locked.user_id, 'ambassador_withdraw_pay', `Penarikan ambassador ${w.username}: ${fmtIDR(w.amount_rp)} dibayar`);
        await notifyCitizen(t, w.citizen_id, 'Penarikanmu dibayar', `Penarikan ${fmtIDR(w.amount_rp)} sudah dibayar admin via WhatsApp. Terima kasih sudah membagikan Parlementer!`);
        return true;
      });
      if (!done) return res.status(400).json({ error: 'Saldo ambassador kurang dari jumlah penarikan.' });
      res.json({ ok: true, decision: 'pay' });
    } else {
      await tx(async (t) => {
        await t.run("UPDATE ambassador_withdrawals SET status = 'rejected', decided_by = ? WHERE id = ?", [req.userId, id]);
        await logAction(t, req.userId, w.user_id, 'ambassador_withdraw_reject', `Penarikan ambassador ${w.username}: ${fmtIDR(w.amount_rp)} ditolak (saldo utuh)`);
        await notifyCitizen(t, w.citizen_id, 'Penarikanmu ditolak', `Penarikan ${fmtIDR(w.amount_rp)} ditolak admin. Saldo rupiahmu tetap utuh — hubungi admin bila ada pertanyaan.`);
      });
      res.json({ ok: true, decision: 'reject' });
    }
  }));

  // ---------- TRANSPARANSI DONASI (v6.0.34) ----------
  // Pendapatan website dari iklan (angka diatur manual admin) + leaderboard
  // donasi/top up (entri manual admin). Semua tulis adminOnly + logAction.
  // 30% didonasikan adalah kebijakan pemilik yang TETAP — bukan setelan.
  // logAction butuh target_id NOT NULL: targetnya admin sendiri (pengaturan
  // milik admin, bukan pemain).
  const AD_REVENUE_DONATE_PCT = 30;
  async function upsertMeta(t, key, value) {
    const existing = await t.one('SELECT value FROM db_meta WHERE key = ?', [key]);
    if (existing) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [String(value), key]);
    else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [key, String(value)]);
  }
  app.get('/api/admin/ad-revenue', authRequired, admin, r(async (req, res) => {
    const totalRow = await one("SELECT value FROM db_meta WHERE key = 'ad_revenue_total_rp'");
    const atRow = await one("SELECT value FROM db_meta WHERE key = 'ad_revenue_updated_at'");
    const total = Math.max(0, Math.floor(Number(totalRow?.value || 0)) || 0);
    res.json({ total_rp: total, donated_rp: Math.floor(total * AD_REVENUE_DONATE_PCT / 100), updated_at: atRow ? (Number(atRow.value) || null) : null });
  }));
  app.post('/api/admin/ad-revenue', authRequired, admin, r(async (req, res) => {
    const amount = Number(req.body?.amount_rp);
    if (!Number.isInteger(amount) || amount < 0) return res.status(400).json({ error: 'Jumlah pendapatan harus bilangan bulat ≥ 0 (Rupiah).' });
    const now = Date.now();
    await tx(async (t) => {
      await upsertMeta(t, 'ad_revenue_total_rp', amount);
      await upsertMeta(t, 'ad_revenue_updated_at', now);
      await logAction(t, req.userId, req.userId, 'ad_revenue', `Pendapatan iklan diatur: ${fmtIDR(amount)} (30% didonasikan = ${fmtIDR(Math.floor(amount * AD_REVENUE_DONATE_PCT / 100))})`);
    });
    res.json({ ok: true, total_rp: amount, donated_rp: Math.floor(amount * AD_REVENUE_DONATE_PCT / 100), updated_at: now });
  }));
  app.get('/api/admin/leaderboards', authRequired, admin, r(async (req, res) => {
    const rows = await sql(`SELECT id, kind, name, amount_rp, note, created_at, updated_at FROM leaderboards ORDER BY kind ASC, amount_rp DESC, created_at ASC, id ASC`);
    res.json({ entries: rows.map((x) => ({ id: Number(x.id), kind: x.kind, name: x.name, amount_rp: Number(x.amount_rp), note: x.note || null, created_at: Number(x.created_at), updated_at: Number(x.updated_at) })) });
  }));
  function cleanLeaderboardEntry(body) {
    const kind = body?.kind;
    if (kind !== 'donasi' && kind !== 'topup') return { error: 'Jenis harus donasi atau topup.' };
    const name = String(body?.name || '').trim();
    if (name.length < 1 || name.length > 50) return { error: 'Nama harus 1–50 karakter.' };
    const amount = Number(body?.amount_rp);
    if (!Number.isInteger(amount) || amount < 0) return { error: 'Jumlah harus bilangan bulat ≥ 0 (Rupiah).' };
    const note = String(body?.note || '').trim();
    if (note.length > 200) return { error: 'Catatan maksimal 200 karakter.' };
    return { kind, name, amount_rp: amount, note: note || null };
  }
  app.post('/api/admin/leaderboard', authRequired, admin, r(async (req, res) => {
    const checked = cleanLeaderboardEntry(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const now = Date.now();
    const ins = await tx(async (t) => {
      const r2 = await t.run('INSERT INTO leaderboards (kind, name, amount_rp, note, created_at, updated_at) VALUES (?,?,?,?,?,?) RETURNING id', [checked.kind, checked.name, checked.amount_rp, checked.note, now, now]);
      await logAction(t, req.userId, req.userId, 'leaderboard_add', `Leaderboard ${checked.kind}: "${checked.name}" ${fmtIDR(checked.amount_rp)}`);
      return r2;
    });
    res.json({ ok: true, id: Number(ins.id) });
  }));
  app.post('/api/admin/leaderboard/:id', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const checked = cleanLeaderboardEntry(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const now = Date.now();
    const ok = await tx(async (t) => {
      const r2 = await t.run('UPDATE leaderboards SET kind = ?, name = ?, amount_rp = ?, note = ?, updated_at = ? WHERE id = ?', [checked.kind, checked.name, checked.amount_rp, checked.note, now, id]);
      if (!r2.changes) return false;
      await logAction(t, req.userId, req.userId, 'leaderboard_edit', `Leaderboard ${checked.kind}: "${checked.name}" diubah jadi ${fmtIDR(checked.amount_rp)}`);
      return true;
    });
    if (!ok) return res.status(404).json({ error: 'Entri leaderboard tidak ditemukan.' });
    res.json({ ok: true, id });
  }));
  app.post('/api/admin/leaderboard/:id/delete', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const row = await one('SELECT kind, name FROM leaderboards WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Entri leaderboard tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('DELETE FROM leaderboards WHERE id = ?', [id]);
      await logAction(t, req.userId, req.userId, 'leaderboard_delete', `Leaderboard ${row.kind}: "${row.name}" dihapus`);
    });
    res.json({ ok: true });
  }));

  // ---------- BERI EMAS / USD ----------
  app.post('/api/admin/gold', authRequired, admin, r(async (req, res) => {
    const { user_id, amount } = req.body || {};
    const amt = Number(amount);
    if (!amt || amt <= 0 || amt > MAX_GRANT || !Number.isFinite(amt)) {
      return res.status(400).json({ error: `Jumlah emas harus 1–${MAX_GRANT}.` });
    }
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const kind = grantKind(req.body);
    await tx(async (t) => {
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [amt, target.citizen_id]);
      await logAction(t, req.userId, target.id, 'gold', `+${amt} emas (${kind})`);
      const note = kind === 'pembelian'
        ? { title: 'Pembelian diterima', content: `${amt} emas diterima dari pembelian.` }
        : { title: 'Hadiah dari admin', content: `Admin memberimu +${amt} emas.` };
      await notifyCitizen(t, target.citizen_id, note.title, note.content);
    });
    res.json({ ok: true });
  }));

  app.post('/api/admin/usd', authRequired, admin, r(async (req, res) => {
    const { user_id, amount } = req.body || {};
    const amt = Number(amount);
    if (!amt || amt <= 0 || amt > MAX_GRANT || !Number.isFinite(amt)) {
      return res.status(400).json({ error: `Jumlah Rupiah harus ${fmtRp(1)}–${fmtRp(MAX_GRANT)}.` });
    }
    const target = await one('SELECT u.*, c.id AS citizen_id, c.home_region_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const kind = grantKind(req.body);
    await tx(async (t) => {
      // v7.0.46: admin mengirim acuan USD (klien Rp→USD); dikreditkan
      // sebagai unit lokal di kurs domisili target. Log/notif tetap
      // menampilkan nilai Rupiah-nya.
      const targetCur = await homeCurrencyFor(t, target);
      await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(amt, targetCur.rate), target.citizen_id]);
      await logAction(t, req.userId, target.id, 'usd', `+${fmtRp(amt)} (${kind})`);
      const note = kind === 'pembelian'
        ? { title: 'Pembelian diterima', content: `${fmtRp(amt)} diterima dari pembelian.` }
        : { title: 'Hadiah dari admin', content: `Admin memberimu +${fmtRp(amt)}.` };
      await notifyCitizen(t, target.citizen_id, note.title, note.content);
    });
    res.json({ ok: true });
  }));

  // ---------- BERI BARANG (termasuk bahan mentah) ----------
  app.post('/api/admin/item', authRequired, admin, r(async (req, res) => {
    const { user_id, commodity, tier, qty } = req.body || {};
    if (!GRANT_ITEMS.includes(commodity)) return res.status(400).json({ error: 'Barang harus Makanan, Senjata, Tiket, bahan mentah (Gandum/Besi/Minyak/Kapas Mentah, Kayu, Batu Bara, Tembaga Mentah), Bahan Bangunan, Elektronik, atau Pakaian.' });
    const t = Math.max(1, Math.min(5, Number(tier) || 1));
    // Tahap 4: hadiah barang TANPA batas jumlah — syarat hanya bilangan
    // bulat positif yang valid (emas/USD tetap maks 1.000.000).
    const qRaw = Number(qty);
    if (!Number.isSafeInteger(qRaw) || qRaw <= 0) return res.status(400).json({ error: 'Jumlah barang harus bilangan bulat lebih dari 0.' });
    const q = qRaw;
    const target = await one('SELECT u.*, c.id AS citizen_id FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const com = await one('SELECT id FROM commodities WHERE name = ?', [commodity]);
    const kind = grantKind(req.body);
    await tx(async (tt) => {
      await addItemTx(tt, target.citizen_id, com.id, t, q);
      await logAction(tt, req.userId, target.id, 'item', `+${q}× ${commodity} T${t} (${kind})`);
      const note = kind === 'pembelian'
        ? { title: 'Pembelian diterima', content: `${q}× ${commodity} T${t} diterima dari pembelian.` }
        : { title: 'Hadiah dari admin', content: `Admin memberimu ${q}× ${commodity} T${t}.` };
      await notifyCitizen(tt, target.citizen_id, note.title, note.content);
    });
    res.json({ ok: true });
  }));

  // ---------- ISI ENERGI ----------
  app.post('/api/admin/energy', authRequired, admin, r(async (req, res) => {
    const { user_id } = req.body || {};
    const target = await one('SELECT u.*, c.id AS citizen_id, c.level FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(user_id)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    // Tahap 4: isi sampai batas energi pemain (100 + 5×(level−1), +20
    // Premium, +10 RS Lapangan) — bukan lagi hardcode 100/120.
    const buildings = await convoyBuildings(target.citizen_id);
    const cap = energyCapFor(target.level, target.premium_until > Date.now(), buildings.has('health'));
    const kind = grantKind(req.body);
    await tx(async (t) => {
      await t.run('UPDATE citizens SET energy = ? WHERE id = ?', [cap, target.citizen_id]);
      await logAction(t, req.userId, target.id, 'energy', `Energi diisi penuh (${cap}) (${kind})`);
      const note = kind === 'pembelian'
        ? { title: 'Pembelian diterima', content: `Energi diisi penuh (${cap}) dari pembelian.` }
        : { title: 'Energi diisi admin', content: `Admin mengisi energimu sampai penuh (${cap}).` };
      await notifyCitizen(t, target.citizen_id, note.title, note.content);
    });
    res.json({ ok: true, energy: cap });
  }));

  // ---------- HADIAH MASSAL KE SEMUA PEMAIN ----------
  // POST /api/admin/gift-all { kind: 'gold'|'usd'|'item'|'premium'|'energy', amount, commodity?, tier?, message? }
  // Diterapkan ke SEMUA pemain yang TIDAK di-ban, dalam satu transaksi
  // database (semua berhasil atau semua batal). Tiap pemain dapat notifikasi
  // hadiah; aksi dicatat sekali di log admin. Batas jumlah: emas/USD maks
  // 1.000.000; barang TANPA batas jumlah (Tahap 4); premium 1–365 hari.
  // Notifikasi selalu berbunyi hadiah ("Hadiah dari admin") — karena memang hadiah.
  app.post('/api/admin/gift-all', authRequired, admin, r(async (req, res) => {
    const { kind, amount, commodity, tier, message } = req.body || {};
    if (!['gold', 'usd', 'item', 'premium', 'energy'].includes(kind)) {
      return res.status(400).json({ error: 'Jenis hadiah harus emas, Rupiah, barang, premium, atau isi energi.' });
    }
    // Rupiah dikirim sebagai pecahan USD (rpToUsd di client) — jangan
    // dibulatkan ke bawah, kalau tidak hadiah kehilangan sampai Rp18.299
    // per pemain. Emas tetap bilangan bulat.
    const amt = kind === 'usd' ? Number(amount) || 0 : Math.floor(Number(amount) || 0);
    let t = 1;
    let com = null;
    if (kind === 'gold' || kind === 'usd') {
      if (amt <= 0 || amt > MAX_GRANT) return res.status(400).json({ error: `Jumlah harus 1–${MAX_GRANT}.` });
    } else if (kind === 'item') {
      if (!GRANT_ITEMS.includes(commodity)) return res.status(400).json({ error: 'Barang harus Makanan, Senjata, Tiket, bahan mentah, Bahan Bangunan, Elektronik, atau Pakaian.' });
      t = Math.max(1, Math.min(5, Number(tier) || 1));
      // Tahap 4: hadiah barang TANPA batas jumlah — syarat hanya bilangan
      // bulat positif yang valid (emas/USD tetap maks 1.000.000).
      const rawAmt = Number(amount);
      if (!Number.isSafeInteger(rawAmt) || rawAmt <= 0) return res.status(400).json({ error: 'Jumlah barang harus bilangan bulat lebih dari 0.' });
      com = await one('SELECT id FROM commodities WHERE name = ?', [commodity]);
      if (!com) return res.status(400).json({ error: 'Barang tidak ditemukan.' });
    } else if (kind === 'premium') {
      if (amt <= 0 || amt > 365) return res.status(400).json({ error: 'Hari premium harus 1–365.' });
    }
    const msg = String(message || '').trim().slice(0, 200);
    const now = Date.now();
    const recipients = await sql(
      'SELECT u.id AS user_id, u.premium_until, c.id AS citizen_id, c.level, c.home_region_id, COALESCE(r.exchange_rate, 1) AS rate FROM users u JOIN citizens c ON c.user_id = u.id LEFT JOIN regions r ON r.id = c.home_region_id WHERE u.is_banned = 0');
    if (!recipients.length) return res.status(400).json({ error: 'Tidak ada pemain yang bisa menerima hadiah.' });
    // Pemilik RS Lapangan (untuk batas energi per pemain, Tahap 4).
    const healthOwners = new Set((await sql("SELECT citizen_id FROM convoys WHERE building = 'health' AND expires_at > ?", [now]))
      .map((x) => x.citizen_id));
    const label = kind === 'gold' ? `+${amt} emas`
      : kind === 'usd' ? `+${fmtRp(amt)}`
      : kind === 'item' ? `+${amt}× ${commodity} T${t}`
      : kind === 'premium' ? `Premium ${amt} hari`
      : 'Isi energi penuh';
    await tx(async (tt) => {
      for (const rc of recipients) {
        if (kind === 'gold') await tt.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [amt, rc.citizen_id]);
        // v7.0.46: hadiah massal Rupiah (acuan USD) dikreditkan sebagai
        // unit lokal masing-masing penerima di kurs domisilinya.
        else if (kind === 'usd') await tt.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(amt, Number(rc.rate) || 1), rc.citizen_id]);
        else if (kind === 'item') await addItemTx(tt, rc.citizen_id, com.id, t, amt);
        else if (kind === 'premium') {
          const until = Math.max(now, rc.premium_until || 0) + amt * DAY_MS;
          await tt.run('UPDATE users SET premium_until = ? WHERE id = ?', [until, rc.user_id]);
        } else {
          // Tahap 4: isi sampai batas energi masing-masing pemain
          // (100 + 5×(level−1), +20 Premium, +10 RS Lapangan).
          const cap = energyCapFor(rc.level, rc.premium_until > now, healthOwners.has(rc.citizen_id));
          await tt.run('UPDATE citizens SET energy = ? WHERE id = ?', [cap, rc.citizen_id]);
        }
        const content = kind === 'energy'
          ? `Admin mengisi energimu sampai penuh.${msg ? ' Pesan admin: ' + msg : ''}`
          : `Admin memberimu ${label}.${msg ? ' Pesan admin: ' + msg : ''}`;
        await notifyCitizen(tt, rc.citizen_id, 'Hadiah dari admin', content);
      }
      await logAction(tt, req.userId, req.userId, 'gift_all',
        `Hadiah massal: ${label} ke ${recipients.length} pemain${msg ? ` — "${msg}"` : ''}`);
    });
    res.json({ ok: true, recipients: recipients.length });
  }));

  // ---------- INBOX ADMIN: TIKET MEJA BANTUAN ----------
  // Form Meja Bantuan sudah menyimpan ke support_tickets, tapi selama ini
  // tidak ada yang membacanya. Di sini admin melihat, mengubah status,
  // dan membalas (balasan dikirim sebagai notifikasi ke pemain).
  // GET /api/admin/tickets?status=baru|dibaca|selesai — terbaru dulu.
  // Lupa Password (v5.5.0): permintaan reset ikut muncul di kotak masuk
  // ini (kind 'password_reset', id string 'pr-<n>') supaya admin melihat
  // dan memutusnya dari satu tempat. Pemetaan status: pending yang belum
  // kedaluwarsa → 'baru'; yang sudah diputus/dipakai/kedaluwarsa →
  // 'selesai'. Tiket biasa tetap kind 'ticket' + id angka seperti dulu.
  app.get('/api/admin/tickets', authRequired, admin, r(async (req, res) => {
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
    const tickets = rows.map((t) => ({ ...t, kind: 'ticket', publicId: publicId(t.user_id) }));
    const now = Date.now();
    const resetRows = await sql(
      `SELECT pr.*, u.username, u.email
       FROM password_resets pr JOIN users u ON u.id = pr.user_id
       ORDER BY pr.created_at DESC, pr.id DESC LIMIT 200`);
    const resets = resetRows.map((row) => {
      const expired = (row.status === 'pending' || row.status === 'approved') && Number(row.expires_at) <= now;
      const resetStatus = expired ? 'kedaluwarsa'
        : row.status === 'pending' ? 'menunggu'
        : row.status === 'approved' ? 'disetujui'
        : row.status === 'rejected' ? 'ditolak' : 'dipakai';
      return {
        id: 'pr-' + row.id,
        kind: 'password_reset',
        resetId: row.id,
        resetStatus,
        type: 'Lupa Password',
        topic: 'Reset password — ' + row.username,
        details: row.note ? `Keterangan pemain: "${row.note}"` : 'Pemain lupa password dan meminta reset lewat layar login.',
        status: resetStatus === 'menunggu' ? 'baru' : 'selesai',
        created_at: row.created_at,
        expires_at: row.expires_at,
        decided_at: row.decided_at,
        user_id: row.user_id,
        username: row.username,
        email: row.email,
        publicId: publicId(row.user_id),
      };
    });
    const filtered = status === 'baru' ? resets.filter((x) => x.status === 'baru')
      : status === 'dibaca' ? []
      : status === 'selesai' ? resets.filter((x) => x.status === 'selesai')
      : resets;
    const merged = [...tickets, ...filtered]
      .sort((a, b) => (b.created_at - a.created_at) || (String(b.id).localeCompare(String(a.id))))
      .slice(0, 200);
    res.json({ tickets: merged });
  }));

  // POST /api/admin/tickets/:id/status { status: 'baru'|'dibaca'|'selesai' }
  app.post('/api/admin/tickets/:id/status', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!['baru', 'dibaca', 'selesai'].includes(status)) {
      return res.status(400).json({ error: 'Status harus baru, dibaca, atau selesai.' });
    }
    const ticket = await one('SELECT * FROM support_tickets WHERE id = ?', [id]);
    if (!ticket) return res.status(404).json({ error: 'Tiket tidak ditemukan.' });
    const owner = await one('SELECT user_id FROM citizens WHERE id = ?', [ticket.citizen_id]);
    await tx(async (t) => {
      await t.run('UPDATE support_tickets SET status = ? WHERE id = ?', [status, id]);
      if (owner) await logAction(t, req.userId, owner.user_id, 'ticket_status', `Tiket #${id} → ${status}`);
    });
    res.json({ ok: true, status });
  }));

  // POST /api/admin/tickets/:id/reply { text } — balasan sebagai notifikasi
  // ke pemain (judul "Balasan dari Admin"). Tiket yang masih 'baru' otomatis
  // menjadi 'dibaca' setelah dibalas.
  app.post('/api/admin/tickets/:id/reply', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'Balasan tidak boleh kosong.' });
    if (text.length > 1000) return res.status(400).json({ error: 'Balasan maksimal 1000 karakter.' });
    const ticket = await one('SELECT * FROM support_tickets WHERE id = ?', [id]);
    if (!ticket) return res.status(404).json({ error: 'Tiket tidak ditemukan.' });
    const owner = await one('SELECT user_id FROM citizens WHERE id = ?', [ticket.citizen_id]);
    await tx(async (t) => {
      await notifyCitizen(t, ticket.citizen_id, 'Balasan dari Admin', text);
      await t.run("UPDATE support_tickets SET status = 'dibaca' WHERE id = ? AND status = 'baru'", [id]);
      if (owner) await logAction(t, req.userId, owner.user_id, 'ticket_reply', `Tiket #${id}: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`);
    });
    res.json({ ok: true });
  }));

  // ---------- INBOX ADMIN: LAPORAN CHAT ----------
  // GET /api/admin/reports — laporan chat (chat_reports) terbaru dulu,
  // lengkap dengan isi pesan yang dilaporkan + pelapor + alasan + skor
  // kredit penulis pesan saat ini (untuk putusan admin).
  app.get('/api/admin/reports', authRequired, admin, r(async (req, res) => {
    const rows = await sql(
      `SELECT cr.*, cm.content AS message_content, cm.citizen_id AS author_id, au.username AS author_name,
        cc.credit_score AS author_credit_score,
        ru.username AS reporter_name
       FROM chat_reports cr
       LEFT JOIN chat_messages cm ON cm.id = cr.message_id
       LEFT JOIN citizens cc ON cc.id = cm.citizen_id
       LEFT JOIN users au ON au.id = cc.user_id
       JOIN citizens rc ON rc.id = cr.reporter_id
       JOIN users ru ON ru.id = rc.user_id
       ORDER BY cr.created_at DESC, cr.id DESC LIMIT 200`);
    res.json({ reports: rows });
  }));

  // GET /api/admin/credit-history/:userId — riwayat skor kredit pemain
  // (siapa, berapa, kenapa, kapan), terbaru dulu, maks 50 baris.
  app.get('/api/admin/credit-history/:userId', authRequired, admin, r(async (req, res) => {
    const target = await one('SELECT c.id AS citizen_id, c.credit_score FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [Number(req.params.userId)]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const rows = await sql('SELECT * FROM credit_history WHERE citizen_id = ? ORDER BY created_at DESC, id DESC LIMIT 50', [target.citizen_id]);
    res.json({ credit_score: target.credit_score, history: rows });
  }));

  // POST /api/admin/reports/:id/review — putuskan laporan chat (v3.0.0).
  // Body { verdict: 'proven' | 'not_proven' } — WAJIB. 'proven' = laporan
  // TERBUKTI benar: skor kredit penulis pesan yang dilaporkan −10
  // (CREDIT_DEDUCTION_PROVEN_REPORT), dicatat di credit_history + log
  // admin + notifikasi ke penulis. Bila skor mencapai 0, akun otomatis
  // dibanned (mesin ban yang sudah ada; pemain bisa banding). 'not_proven'
  // = tidak terbukti: skor tidak berubah. Satu laporan hanya bisa diputus
  // SEKALI (status open → reviewed) — tidak ada pengurangan ganda.
  app.post('/api/admin/reports/:id/review', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const { verdict } = req.body || {};
    if (verdict !== 'proven' && verdict !== 'not_proven') {
      return res.status(400).json({ error: 'Putusan wajib diisi: terbukti (proven) atau tidak terbukti (not_proven).' });
    }
    const rep = await one('SELECT * FROM chat_reports WHERE id = ?', [id]);
    if (!rep) return res.status(404).json({ error: 'Laporan tidak ditemukan.' });
    if (rep.status !== 'open') return res.status(400).json({ error: 'Laporan ini sudah ditinjau.' });
    const result = await tx(async (t) => {
      // Kunci baris laporan supaya dua admin tidak memutus laporan yang
      // sama bersamaan (pola forUpdate seperti saldo/stok).
      const locked = await t.one(forUpdate('SELECT * FROM chat_reports WHERE id = ?'), [id]);
      if (locked.status !== 'open') throw Object.assign(new Error('Laporan ini sudah ditinjau.'), { status: 400 });
      await t.run("UPDATE chat_reports SET status = 'reviewed', verdict = ? WHERE id = ?", [verdict, id]);
      const reporter = await t.one('SELECT user_id FROM citizens WHERE id = ?', [rep.reporter_id]);
      if (reporter) await logAction(t, req.userId, reporter.user_id, 'report_review', `Laporan chat #${id} diputus: ${verdict === 'proven' ? 'TERBUKTI' : 'TIDAK TERBUKTI'} (${rep.reason})`);
      if (verdict !== 'proven') return { newScore: null, banned: false };
      // Penulis pesan yang dilaporkan (bukan pelapor).
      const msg = await t.one('SELECT citizen_id FROM chat_messages WHERE id = ?', [rep.message_id]);
      if (!msg) return { newScore: null, banned: false };
      const author = await t.one(forUpdate('SELECT c.*, u.is_admin FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?'), [msg.citizen_id]);
      if (!author || author.is_admin) return { newScore: null, banned: false };
      // Pulihkan dulu skor yang sudah berhak pulih (+1/hari), baru kurangi
      // — supaya pemain tidak dihukum dua kali untuk hari yang sama.
      const now = Date.now();
      const settled = creditScoreSettled(author.credit_score, author.credit_updated_at, author.is_banned, now);
      const newScore = Math.max(0, settled - CREDIT_DEDUCTION_PROVEN_REPORT);
      await t.run('UPDATE citizens SET credit_score = ?, credit_updated_at = ? WHERE id = ?', [newScore, now, author.id]);
      await t.run('INSERT INTO credit_history (citizen_id, delta, score_after, reason, created_at) VALUES (?,?,?,?,?) RETURNING id',
        [author.id, -CREDIT_DEDUCTION_PROVEN_REPORT, newScore, `Laporan chat #${id} terbukti (${rep.reason})`, now]);
      await logAction(t, req.userId, author.user_id, 'credit_deduct', `Skor kredit -${CREDIT_DEDUCTION_PROVEN_REPORT} menjadi ${newScore} (laporan chat #${id} terbukti: ${rep.reason})`);
      if (newScore === 0) {
        // Skor 0 = BAN otomatis (mesin ban yang sudah ada: layar banned +
        // banding tetap bisa dibuka; semua API game diblokir).
        await t.run("UPDATE users SET is_banned = 1, banned_reason = ?, banned_at = ? WHERE id = ? AND is_admin = 0",
          ['Skor kredit mencapai 0 karena laporan terbukti.', now, author.user_id]);
        await notifyCitizen(t, author.id, 'Skor kredit 0 — akun dibanned',
          'Skor kreditmu mencapai 0 karena laporan yang terbukti benar. Akunmu dibanned. Kamu bisa mengajukan banding lewat menu Banding.');
        return { newScore, banned: true };
      }
      await notifyCitizen(t, author.id, 'Skor kredit berkurang',
        `Skor kreditmu -${CREDIT_DEDUCTION_PROVEN_REPORT} menjadi ${newScore} karena laporan yang terbukti benar (${rep.reason}). Skor pulih +1 setiap hari.`);
      return { newScore, banned: false };
    });
    res.json({ ok: true, status: 'reviewed', verdict, ...result });
  }));

  // ---------- PENGUMUMAN UPDATE ("Apa yang Baru", Tahap 4) ----------
  // Hanya admin (middleware `admin`: adminOnly + rate limit 120 POST/jam).
  // Nomor update dihitung pemain dari urutan terbit — admin tidak mengisinya.
  app.get('/api/admin/announcements', authRequired, admin, r(async (req, res) => {
    const rows = await sql('SELECT * FROM announcements ORDER BY created_at DESC, id DESC');
    res.json({ announcements: rows });
  }));
  app.post('/api/admin/announcements', authRequired, admin, r(async (req, res) => {
    const { title, body } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Judul pengumuman wajib diisi.' });
    if (!body || !String(body).trim()) return res.status(400).json({ error: 'Isi pengumuman wajib diisi.' });
    const a = await tx(async (t) => {
      const ins = await t.run('INSERT INTO announcements (title, body, created_at, created_by) VALUES (?,?,?,?) RETURNING id',
        [String(title).trim().slice(0, 120), String(body).trim().slice(0, 5000), Date.now(), req.userId]);
      await logAction(t, req.userId, req.userId, 'announcement_create', `Pengumuman dibuat: "${String(title).trim().slice(0, 80)}"`);
      return ins;
    });
    res.json({ ok: true, id: a.id });
  }));
  app.post('/api/admin/announcements/:id/delete', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const a = await one('SELECT * FROM announcements WHERE id = ?', [id]);
    if (!a) return res.status(404).json({ error: 'Pengumuman tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('DELETE FROM announcement_reads WHERE announcement_id = ?', [id]);
      await t.run('DELETE FROM announcements WHERE id = ?', [id]);
      await logAction(t, req.userId, req.userId, 'announcement_delete', `Pengumuman dihapus: "${(a.title || '').slice(0, 80)}"`);
    });
    res.json({ ok: true });
  }));

  // ---------- DAFTAR YANG AKAN DIBENARKAN (v6.0.23, skema 43) ----------
  // Nomor antrean ditetapkan server (MAX(queue_no)+1 dalam transaksi —
  // tidak dipakai ulang bila item dihapus, pola penomoran pengumuman).
  // Versi teks X.Y.Z boleh kosong (tampil "menyusul" di halaman publik).
  const FIX_QUEUE_KINDS = ['bug', 'fitur'];
  const FIX_QUEUE_STATUSES = ['antrean', 'dikerjakan', 'selesai'];
  const FIX_QUEUE_VERSION_RE = /^\d+\.\d+\.\d+$/;
  function fixQueueError(body, partial) {
    if (!partial || body.kind !== undefined) {
      if (!FIX_QUEUE_KINDS.includes(body?.kind)) return 'Jenis harus bug atau fitur.';
    }
    if (!partial || body.title !== undefined) {
      const t = String(body?.title ?? '').trim();
      if (!t) return 'Judul item wajib diisi.';
      if (t.length > 120) return 'Judul maksimal 120 karakter.';
    }
    if (body.detail !== undefined && String(body.detail).length > 1000) return 'Detail maksimal 1000 karakter.';
    if (body.status !== undefined && !FIX_QUEUE_STATUSES.includes(body.status)) return 'Status tidak dikenal.';
    if (body.version !== undefined && body.version !== null && String(body.version).trim() !== '' && !FIX_QUEUE_VERSION_RE.test(String(body.version).trim())) return 'Versi harus pola X.Y.Z (mis. 6.0.21).';
    return null;
  }
  app.get('/api/admin/fix-queue', authRequired, admin, r(async (req, res) => {
    const rows = await sql(`SELECT * FROM fix_queue ORDER BY CASE status WHEN 'dikerjakan' THEN 0 WHEN 'antrean' THEN 1 ELSE 2 END, queue_no ASC, id ASC`);
    res.json({ items: rows });
  }));
  app.post('/api/admin/fix-queue', authRequired, admin, r(async (req, res) => {
    const err = fixQueueError(req.body || {}, false);
    if (err) return res.status(400).json({ error: err });
    const { kind, title, detail, version, source_thread_id } = req.body;
    const ins = await tx(async (t) => {
      const maxRow = await t.one('SELECT COALESCE(MAX(queue_no), 0) AS m FROM fix_queue');
      const queueNo = Number(maxRow?.m || 0) + 1;
      const row = await t.run('INSERT INTO fix_queue (queue_no, kind, title, detail, status, version, source_thread_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
        [queueNo, kind, String(title).trim(), String(detail || '').trim().slice(0, 1000), 'antrean', version && String(version).trim() ? String(version).trim() : null, Number.isInteger(source_thread_id) ? source_thread_id : null, Date.now(), Date.now()]);
      await logAction(t, req.userId, req.userId, 'fix_queue_create', `Item perbaikan #${queueNo} dibuat: "${String(title).trim().slice(0, 80)}"`);
      return { id: row?.id, queue_no: queueNo };
    });
    res.json({ ok: true, id: ins.id, queue_no: ins.queue_no });
  }));
  app.post('/api/admin/fix-queue/:id', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const cur = await one('SELECT * FROM fix_queue WHERE id = ?', [id]);
    if (!cur) return res.status(404).json({ error: 'Item tidak ditemukan.' });
    const err = fixQueueError(req.body || {}, true);
    if (err) return res.status(400).json({ error: err });
    const b = req.body || {};
    const next = {
      kind: b.kind !== undefined ? b.kind : cur.kind,
      title: b.title !== undefined ? String(b.title).trim() : cur.title,
      detail: b.detail !== undefined ? String(b.detail).trim().slice(0, 1000) : cur.detail,
      status: b.status !== undefined ? b.status : cur.status,
      version: b.version !== undefined ? (b.version && String(b.version).trim() ? String(b.version).trim() : null) : cur.version,
    };
    await tx(async (t) => {
      await t.run('UPDATE fix_queue SET kind = ?, title = ?, detail = ?, status = ?, version = ?, updated_at = ? WHERE id = ?',
        [next.kind, next.title, next.detail, next.status, next.version, Date.now(), id]);
      await logAction(t, req.userId, req.userId, 'fix_queue_update', `Item perbaikan #${cur.queue_no} diubah (${next.status})`);
    });
    res.json({ ok: true });
  }));
  app.post('/api/admin/fix-queue/:id/delete', authRequired, admin, r(async (req, res) => {
    const id = Number(req.params.id);
    const cur = await one('SELECT * FROM fix_queue WHERE id = ?', [id]);
    if (!cur) return res.status(404).json({ error: 'Item tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('DELETE FROM fix_queue WHERE id = ?', [id]);
      await logAction(t, req.userId, req.userId, 'fix_queue_delete', `Item perbaikan #${cur.queue_no} dihapus: "${(cur.title || '').slice(0, 80)}"`);
    });
    res.json({ ok: true });
  }));

  // ---------- TANDA PASAR (Tahap 4) ----------
  // Daftar pola wash trading, terbaru dulu. Hanya log untuk ditinjau —
  // bukan bukti pelanggaran otomatis. (v7.0.21: tanda 'price_band' tidak
  // lagi dibuat — band median harga pasar dihapus, harga sepenuhnya bebas.)
  app.get('/api/admin/market-flags', authRequired, admin, r(async (req, res) => {
    const rows = await sql(
      `SELECT f.*, c.name AS commodity_name,
         bu.username AS buyer_name, su.username AS seller_name
       FROM market_flags f
       LEFT JOIN commodities c ON c.id = f.commodity_id
       LEFT JOIN citizens bc ON bc.id = f.buyer_id LEFT JOIN users bu ON bu.id = bc.user_id
       LEFT JOIN citizens sc ON sc.id = f.seller_id LEFT JOIN users su ON su.id = sc.user_id
       ORDER BY f.created_at DESC, f.id DESC LIMIT 100`);
    res.json({ flags: rows });
  }));
}
