// API Deteksi Akun Ganda — 1 orang 1 akun (v7.0.75, perintah
// pemilik 2 Des 2026 06:39 WIB; device prioritas, IP pendukung).
//
// ATURAN:
// - Device: klien membuat UUID persisten (localStorage, public/js/device-id.js)
//   + hash sidik jari ringan (userAgent + ukuran layar + zona waktu + bahasa
//   + platform). Server menyimpan device_id + HASH sidik jari saja — detail
//   mentah TIDAK PERNAH disimpan/dikirim mentah.
// - Kunci blokir = device_id (UUID, unik per perangkat) dan IP publik.
//   device_fp TIDAK PERNAH dipakai sebagai kunci blokir: sidik jari yang
//   sama bisa dimiliki banyak orang (model HP + layar + bahasa yang sama) —
//   fp hanya bukti pendukung di panel admin.
// - Registrasi BARU dari IP/device yang sudah terikat akun AKTIF lain
//   (is_banned = 0) → DITOLAK 403, kecuali nilai itu di-allowlist admin.
//   IP loopback/privat/'unknown' dilewati (isDetectableIp — pola yang sama
//   dengan deteksi IP pemilu v5.7.8): tes lokal + WiFi bersama tidak bisa
//   dibedakan di balik alamat itu.
// - Akun LAMA tidak pernah auto-blokir/ban: login dari IP/device akun lain
//   hanya dicatat sebagai flag (duplicate_flags) untuk ditinjau admin —
//   login tetap berhasil. Alasan: WiFi bersama, CGNAT operator seluler,
//   dan HP keluarga berbagi IP/device adalah false positive nyata.
// - Registrasi dengan kode bootstrap admin yang VALID dikecualikan dari
//   penolakan (jalan darurat membuat admin — lihat api-core.js).
// - Akun banned TIDAK mengikat: akun yang sudah dibanned tidak memblokir
//   registrasi baru dari IP/device yang sama (akun tidak aktif).
// - Kegagalan pencatatan/deteksi TIDAK PERNAH merusak login/registrasi —
//   pemanggil membungkus dengan try/catch (pola checkVoteIpFraud).
import { sql, one, run, tx } from './db.js';
import { authRequired, isDetectableIp, isValidEmail } from './util.js';
import { adminOnly, logAction } from './api-admin.js';

export const DUPLICATE_REJECT_MESSAGE =
  '1 orang 1 akun — IP/perangkat ini sudah terdaftar. Hubungi admin/CS bila ini perangkat bersama (mis. keluarga serumah).';

// Bot defense bagian 2 — batas keras akun AKTIF per IP/perangkat yang
// di-allowlist (lihat checkRegistrationSignals): allowlist membebaskan dari
// blokir 1-akun, tapi tanpa batas, satu IP bersama yang di-allowlist bisa
// dipakai mendaftar tanpa batas. Batas 5 (bukan 1) karena bukti IP itu
// LEMAH (CGNAT / WiFi bersama) — pemain sah di IP bersama tidak boleh
// terblokir total. Hanya akun AKTIF (is_banned = 0) yang dihitung.
export const MAX_ACTIVE_ACCOUNTS_PER_IP = 5;

export const IP_LIMIT_REJECT_MESSAGE =
  'Batas akun di alamat/perangkat bersama ini sudah penuh (maks 5 akun aktif). Hubungi admin/CS bila ini perangkat bersama.';

export const BLOCKLIST_REJECT_MESSAGE =
  'Alamat / perangkat / email ini diblokir. Hubungi admin/CS bila ini keliru.';

// Validasi device dari body: deviceId UUID/acak 8–64 karakter
// (huruf/angka/dash saja), deviceFp hash hex 8–64 karakter. Nilai yang
// tidak lolos = "tidak ada info perangkat" (cek device dilewati —
// klien lama / API langsung tanpa device tidak kena imbas).
export function normalizeDevice(body) {
  const rawId = typeof body?.deviceId === 'string' ? body.deviceId.trim() : '';
  const rawFp = typeof body?.deviceFp === 'string' ? body.deviceFp.trim() : '';
  const deviceId = /^[A-Za-z0-9-]{8,64}$/.test(rawId) ? rawId : '';
  const deviceFp = /^[0-9a-fA-F]{8,64}$/.test(rawFp) ? rawFp.toLowerCase() : '';
  return { deviceId, deviceFp };
}

async function isAllowlisted(t, kind, value) {
  const row = await t.one('SELECT id FROM duplicate_allowlist WHERE kind = ? AND value = ?', [kind, value]);
  return !!row;
}

// Catat IP + device akun (registrasi + login) lalu deteksi berbagi dengan
// akun aktif lain → flag untuk ditinjau admin. `t` = objek akses db
// ({ run, one, sql }) — SELALU akses top-level (di luar tx): pencatatan
// di dalam tx registrasi pernah meracuni transaksi Postgres (upsert
// account_ips 42702, v7.0.75) sehingga COMMIT diam-diam rollback dan user
// hilang — bug registrasi 2 Des 2026 (hotfix v7.0.77). Di login juga
// top-level (pola lama, tidak berubah).
export async function recordLoginSignals(t, userId, ip, deviceId, deviceFp) {
  const now = Date.now();
  if (isDetectableIp(ip)) {
    await t.run(
      `INSERT INTO account_ips (user_id, ip, first_seen_at, last_seen_at, seen_count) VALUES (?,?,?,?,1)
       ON CONFLICT (user_id, ip) DO UPDATE SET last_seen_at = excluded.last_seen_at, seen_count = account_ips.seen_count + 1`,
      [userId, ip, now, now]);
  }
  if (deviceId) {
    await t.run(
      `INSERT INTO account_devices (user_id, device_id, device_fp, ip, first_seen_at, last_seen_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (user_id, device_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, device_fp = excluded.device_fp, ip = excluded.ip`,
      [userId, deviceId, deviceFp || '', ip || '', now, now]);
  }
  // Deteksi berbagi — satu flag per (kind, key, akun) yang masih open;
  // bila sudah ada flag open yang sama, jangan duplikasi (tidak spam).
  // IP/device yang SUDAH di-allowlist tidak lagi di-flag: berbagi itu
  // sudah dinyatakan sah oleh admin (mis. keluarga serumah).
  const flagIfShared = async (kind, key, table, col) => {
    if (await isAllowlisted(t, kind, key)) return;
    const others = await t.sql(
      `SELECT DISTINCT user_id FROM ${table} WHERE ${col} = ? AND user_id <> ?`, [key, userId]);
    for (const o of others) {
      const other = await t.one('SELECT is_banned FROM users WHERE id = ?', [o.user_id]);
      if (!other || other.is_banned) continue;
      const existing = await t.one(
        "SELECT id FROM duplicate_flags WHERE kind = ? AND key = ? AND user_id = ? AND status = 'open'",
        [kind, key, userId]);
      if (existing) continue;
      await t.run(
        'INSERT INTO duplicate_flags (kind, key, user_id, other_user_id, status, created_at, resolved_at, resolved_by) VALUES (?,?,?,?,?,?,?,?) RETURNING id',
        [kind, key, userId, Number(o.user_id), 'open', now, 0, 0]);
    }
  };
  if (isDetectableIp(ip)) await flagIfShared('ip', ip, 'account_ips', 'ip');
  if (deviceId) await flagIfShared('device', deviceId, 'account_devices', 'device_id');
}

// Cek registrasi baru: IP/device sudah terikat akun AKTIF lain?
// Kembalikan { blocked: true } bila ya (dan tidak di-allowlist).
// TEMUAN (bot defense bagian 2, 4 Des 2026): kode v7.0.75 ini SUDAH
// menolak akun ke-2 di IP/device yang sama (blokir 1-akun) — jadi batas
// "5/IP" yang diminta TIDAK diterapkan sebagai pelonggaran (itu akan
// melemahkan pertahanan live + melanggar "1 orang 1 akun"). Sebagai gantinya
// batas 5 dipakai sebagai BATAS KERAS untuk nilai yang di-allowlist:
// IP/perangkat yang ditandai sah boleh mendaftar sampai 5 akun AKTIF,
// akun ke-6 tetap ditolak (via 'ip-limit' / 'device-limit').
export async function checkRegistrationSignals(ip, deviceId) {
  if (isDetectableIp(ip)) {
    if (await isAllowlisted({ one }, 'ip', ip)) {
      const r = await one(
        `SELECT COUNT(DISTINCT ai.user_id) AS n FROM account_ips ai JOIN users u ON u.id = ai.user_id
         WHERE ai.ip = ? AND u.is_banned = 0`, [ip]);
      if (Number(r?.n || 0) >= MAX_ACTIVE_ACCOUNTS_PER_IP) return { blocked: true, via: 'ip-limit' };
    } else {
      const row = await one(
        `SELECT ai.user_id FROM account_ips ai JOIN users u ON u.id = ai.user_id
         WHERE ai.ip = ? AND u.is_banned = 0 LIMIT 1`, [ip]);
      if (row) return { blocked: true, via: 'ip' };
    }
  }
  if (deviceId) {
    if (await isAllowlisted({ one }, 'device', deviceId)) {
      const r = await one(
        `SELECT COUNT(DISTINCT ad.user_id) AS n FROM account_devices ad JOIN users u ON u.id = ad.user_id
         WHERE ad.device_id = ? AND u.is_banned = 0`, [deviceId]);
      if (Number(r?.n || 0) >= MAX_ACTIVE_ACCOUNTS_PER_IP) return { blocked: true, via: 'device-limit' };
    } else {
      const row = await one(
        `SELECT ad.user_id FROM account_devices ad JOIN users u ON u.id = ad.user_id
         WHERE ad.device_id = ? AND u.is_banned = 0 LIMIT 1`, [deviceId]);
      if (row) return { blocked: true, via: 'device' };
    }
  }
  return { blocked: false };
}

// Bot defense bagian 2 — blocklist admin (tabel admin_blocklist):
// kind 'ip' | 'device' | 'email' (alamat lengkap, lowercase) |
// 'email_domain' (domain setelah @, lowercase). Dipakai saat registrasi
// (ketiga sinyal) dan saat login (IP + perangkat saja — email akun sudah
// terikat ke akun itu sendiri). Nilai yang tidak lolos validasi diabaikan
// oleh pemanggil (cek dilewati), bukan error.
export async function checkBlocklist(ip, deviceId, email) {
  if (isDetectableIp(ip)) {
    const row = await one('SELECT id FROM admin_blocklist WHERE kind = ? AND value = ?', ['ip', ip]);
    if (row) return { blocked: true, via: 'ip' };
  }
  if (deviceId) {
    const row = await one('SELECT id FROM admin_blocklist WHERE kind = ? AND value = ?', ['device', deviceId]);
    if (row) return { blocked: true, via: 'device' };
  }
  if (email) {
    const em = String(email).toLowerCase();
    const row = await one('SELECT id FROM admin_blocklist WHERE kind = ? AND value = ?', ['email', em]);
    if (row) return { blocked: true, via: 'email' };
    const domain = em.split('@')[1] || '';
    if (domain) {
      const rowD = await one('SELECT id FROM admin_blocklist WHERE kind = ? AND value = ?', ['email_domain', domain]);
      if (rowD) return { blocked: true, via: 'email_domain' };
    }
  }
  return { blocked: false };
}

export function registerAntiGanda(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const admin = adminOnly;

  // ---------- PANEL ADMIN: daftar cluster + flag + allowlist ----------
  app.get('/api/admin/duplicates', authRequired, admin, r(async (req, res) => {
    const ipRows = await sql(
      `SELECT ai.*, u.username AS username FROM account_ips ai
       JOIN users u ON u.id = ai.user_id ORDER BY ai.ip, ai.last_seen_at DESC`);
    const ipClusters = [];
    {
      const byIp = new Map();
      for (const row of ipRows) {
        if (!byIp.has(row.ip)) byIp.set(row.ip, []);
        byIp.get(row.ip).push(row);
      }
      for (const [ip, rows] of byIp) {
        const users = [...new Map(rows.map((x) => [x.user_id, x])).values()];
        if (users.length < 2) continue;
        ipClusters.push({
          kind: 'ip', key: ip,
          users: users.map((x) => ({ userId: Number(x.user_id), username: x.username })),
          firstSeenAt: Math.min(...rows.map((x) => Number(x.first_seen_at))),
          lastSeenAt: Math.max(...rows.map((x) => Number(x.last_seen_at))),
          appearances: rows.reduce((s, x) => s + Number(x.seen_count || 0), 0),
        });
      }
    }
    const devRows = await sql(
      `SELECT ad.*, u.username AS username FROM account_devices ad
       JOIN users u ON u.id = ad.user_id ORDER BY ad.device_id, ad.last_seen_at DESC`);
    const deviceClusters = [];
    {
      const byDev = new Map();
      for (const row of devRows) {
        if (!byDev.has(row.device_id)) byDev.set(row.device_id, []);
        byDev.get(row.device_id).push(row);
      }
      for (const [deviceId, rows] of byDev) {
        const users = [...new Map(rows.map((x) => [x.user_id, x])).values()];
        if (users.length < 2) continue;
        deviceClusters.push({
          kind: 'device', key: deviceId,
          users: users.map((x) => ({ userId: Number(x.user_id), username: x.username })),
          fingerprint: rows[0]?.device_fp || '',
          firstSeenAt: Math.min(...rows.map((x) => Number(x.first_seen_at))),
          lastSeenAt: Math.max(...rows.map((x) => Number(x.last_seen_at))),
          appearances: rows.length,
        });
      }
    }
    const flagRows = await sql(
      `SELECT f.*, u.username AS username, ou.username AS other_username
       FROM duplicate_flags f JOIN users u ON u.id = f.user_id
       LEFT JOIN users ou ON ou.id = f.other_user_id
       ORDER BY f.created_at DESC LIMIT 100`);
    const allowRows = await sql(
      `SELECT a.*, u.username AS created_by_name FROM duplicate_allowlist a
       LEFT JOIN users u ON u.id = a.created_by ORDER BY a.created_at DESC`);
    res.json({
      ipClusters, deviceClusters,
      flags: flagRows.map((f) => ({
        id: f.id, kind: f.kind, key: f.key,
        userId: Number(f.user_id), username: f.username,
        otherUserId: f.other_user_id ? Number(f.other_user_id) : null, otherUsername: f.other_username || null,
        status: f.status, createdAt: Number(f.created_at),
        resolvedAt: Number(f.resolved_at || 0), resolvedBy: Number(f.resolved_by || 0),
      })),
      allowlist: allowRows.map((a) => ({
        id: a.id, kind: a.kind, value: a.value, note: a.note || '',
        createdBy: Number(a.created_by || 0), createdByName: a.created_by_name || null,
        createdAt: Number(a.created_at),
      })),
    });
  }));

  // ---------- ALLOWLIST: tandai IP/device sebagai sah ----------
  app.post('/api/admin/duplicates/allowlist', authRequired, admin, r(async (req, res) => {
    const kind = req.body?.kind === 'device' ? 'device' : req.body?.kind === 'ip' ? 'ip' : '';
    const value = typeof req.body?.value === 'string' ? req.body.value.trim().slice(0, 64) : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    if (!kind || !value) return res.status(400).json({ error: 'Jenis (ip/device) dan nilai wajib diisi.' });
    if (kind === 'ip' && !isDetectableIp(value)) return res.status(400).json({ error: 'IP itu tidak bisa dipakai deteksi (loopback/privat).' });
    if (kind === 'device' && !/^[A-Za-z0-9-]{8,64}$/.test(value)) return res.status(400).json({ error: 'ID perangkat tidak valid.' });
    const now = Date.now();
    const ins = await run(
      `INSERT INTO duplicate_allowlist (kind, value, note, created_by, created_at) VALUES (?,?,?,?,?)
       ON CONFLICT (kind, value) DO UPDATE SET note = excluded.note RETURNING id`,
      [kind, value, note, req.userId, now]);
    await tx(async (t) => {
      await t.run(
        "UPDATE duplicate_flags SET status = 'allowlisted', resolved_at = ?, resolved_by = ? WHERE kind = ? AND key = ? AND status = 'open'",
        [now, req.userId, kind, value]);
      await logAction(t, req.userId, 0, 'duplicate_allowlist',
        `Allowlist ${kind} ${value}${note ? ` — ${note}` : ''}. Flag terkait ditandai sah.`);
    });
    res.json({ ok: true, id: ins.id });
  }));

  // ---------- ALLOWLIST: hapus entri ----------
  app.post('/api/admin/duplicates/allowlist/:id/delete', authRequired, admin, r(async (req, res) => {
    const row = await one('SELECT * FROM duplicate_allowlist WHERE id = ?', [Number(req.params.id)]);
    if (!row) return res.status(404).json({ error: 'Entri allowlist tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('DELETE FROM duplicate_allowlist WHERE id = ?', [row.id]);
      await logAction(t, req.userId, 0, 'duplicate_allowlist_delete', `Hapus allowlist ${row.kind} ${row.value}.`);
    });
    res.json({ ok: true });
  }));

  // ---------- BOT DEFENSE BAGIAN 2 — BLOCKLIST (IP / perangkat / email / domain) ----------
  // Daftar blokir yang dikelola admin. Entri ditolak saat registrasi
  // (semua kind) dan saat login (IP + perangkat). Penolakan berlaku
  // seketika — tidak perlu restart. Semua aksi dicatat di LOG ADMIN.
  app.get('/api/admin/blocklist', authRequired, admin, r(async (req, res) => {
    const rows = await sql(
      `SELECT b.*, u.username AS created_by_name FROM admin_blocklist b
       LEFT JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC`);
    res.json({
      entries: rows.map((b) => ({
        id: b.id, kind: b.kind, value: b.value, note: b.note || '',
        createdBy: Number(b.created_by || 0), createdByName: b.created_by_name || null,
        createdAt: Number(b.created_at),
      })),
    });
  }));
  app.post('/api/admin/blocklist', authRequired, admin, r(async (req, res) => {
    const kind = ['ip', 'device', 'email', 'email_domain'].includes(req.body?.kind) ? req.body.kind : '';
    const rawValue = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    if (!kind || !rawValue) return res.status(400).json({ error: 'Jenis (ip/perangkat/email/domain email) dan nilai wajib diisi.' });
    let value = rawValue;
    if (kind === 'ip' && !isDetectableIp(value)) return res.status(400).json({ error: 'IP itu tidak bisa dipakai blokir (loopback/privat).' });
    if (kind === 'device' && !/^[A-Za-z0-9-]{8,64}$/.test(value)) return res.status(400).json({ error: 'ID perangkat tidak valid.' });
    if (kind === 'email') {
      if (!isValidEmail(value)) return res.status(400).json({ error: 'Format email tidak valid.' });
      value = value.toLowerCase();
    }
    if (kind === 'email_domain') {
      value = value.toLowerCase().replace(/^@/, '');
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(value)) return res.status(400).json({ error: 'Domain email tidak valid.' });
    }
    const now = Date.now();
    const ins = await run(
      `INSERT INTO admin_blocklist (kind, value, note, created_by, created_at) VALUES (?,?,?,?,?)
       ON CONFLICT (kind, value) DO UPDATE SET note = excluded.note RETURNING id`,
      [kind, value, note, req.userId, now]);
    await tx(async (t) => {
      await logAction(t, req.userId, 0, 'blocklist_add',
        `Blocklist ${kind} ${value}${note ? ` — ${note}` : ''}. Registrasi (dan login, untuk IP/perangkat) dari nilai ini ditolak.`);
    });
    res.json({ ok: true, id: ins.id });
  }));
  app.post('/api/admin/blocklist/:id/delete', authRequired, admin, r(async (req, res) => {
    const row = await one('SELECT * FROM admin_blocklist WHERE id = ?', [Number(req.params.id)]);
    if (!row) return res.status(404).json({ error: 'Entri blocklist tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('DELETE FROM admin_blocklist WHERE id = ?', [row.id]);
      await logAction(t, req.userId, 0, 'blocklist_delete', `Hapus blocklist ${row.kind} ${row.value}.`);
    });
    res.json({ ok: true });
  }));

  // ---------- FLAG: bersihkan tanpa allowlist (sudah ditinjau, bukan pelanggaran) ----------
  app.post('/api/admin/duplicates/flags/:id/clear', authRequired, admin, r(async (req, res) => {
    const row = await one('SELECT * FROM duplicate_flags WHERE id = ?', [Number(req.params.id)]);
    if (!row) return res.status(404).json({ error: 'Flag tidak ditemukan.' });
    if (row.status !== 'open') return res.status(400).json({ error: 'Flag ini sudah diselesaikan.' });
    await tx(async (t) => {
      await t.run(
        "UPDATE duplicate_flags SET status = 'cleared', resolved_at = ?, resolved_by = ? WHERE id = ?",
        [Date.now(), req.userId, row.id]);
      await logAction(t, req.userId, row.user_id, 'duplicate_flag_clear',
        `Flag akun ganda dibersihkan (ditinjau, bukan pelanggaran): ${row.kind} ${row.key}.`);
    });
    res.json({ ok: true });
  }));
}
