// Parlementer — NOTIFIKASI PUSH browser / Web Push (v5.7.5).
// Perintah pemilik (28 Nov 2026 21:14 WIB): "buatkan izin notifikasi, biar
// game otomatis kirim notifikasi ke pemain (kalau dia offline 3 jam dll)".
//
// Cara kerja:
//   (1) Pemain mengetuk "AKTIFKAN NOTIFIKASI" (kartu di dashboard / toggle
//       di Pengaturan) → browser meminta izin (HANYA dari gestur user —
//       aturan browser: prompt asli tidak boleh muncul otomatis saat load)
//       → langganan PushManager disimpan di push_subscriptions.
//   (2) Service worker public/sw.js menampilkan notifikasi saat push masuk
//       dan membuka game saat notifikasi diketuk.
//   (3) Scheduler server (server.js, tiap 15 menit, HANYA di proses server
//       VPS — serverless Vercel tidak punya proses yang jalan terus)
//       mengirim pengingat ke pemain yang offline >= 3 jam, maks 1/hari.
//
// Kunci VAPID (identitas pengirim push):
//   - Produksi: dari env VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY (+ subjek
//     mailto di bawah). KUNCI PRIVAT TIDAK BOLEH masuk repo/kode — parent
//     yang men-set env saat deploy; tanpa env, fitur nonaktif dengan rapi
//     (GET /api/push/status → configured:false, subscribe → 503).
//   - Tes: kunci digenerate di tes (web-push generateVAPIDKeys) dan
//     disuntik lewat env — tidak ada kunci apa pun yang di-commit.
// Trigger lain (perang, pemilu, balasan CS, barang terjual) BELUM dibangun
// di batch ini — pakai sendPushToCitizen(citizenId, payload) yang sama.
import { setVapidDetails, sendNotification } from 'web-push';
import { one, sql, run } from './db.js';
import { authRequired, loadCitizen } from './util.js';
import { dbRateLimit } from './rate-limit.js';

// Pengingat offline: kirim bila pemain tidak aktif >= 3 jam, maks 1×/hari,
// dan hanya bila terakhir aktif dalam 7 hari terakhir (pemain yang sudah
// berhenti berbulan-bulan tidak di-spam tiap hari — keputusan desain,
// didokumentasikan di ARSITEKTUR.md).
export const OFFLINE_THRESHOLD_MS = 3 * 60 * 60 * 1000;
export const OFFLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const OFFLINE_MAX_SILENT_MS = 7 * 24 * 60 * 60 * 1000;
export const OFFLINE_PUSH_TITLE = 'Parlementer memanggilmu, Bos!';
export const OFFLINE_PUSH_BODY = 'Kamu sudah 3 jam tidak main — kotamu menunggumu. Buka game dan lanjutkan perjuanganmu!';
export const OFFLINE_PUSH_URL = '/#/dashboard';
export const VAPID_SUBJECT = 'mailto:admin@parlementer.my.id';

const MAX_ENDPOINT_CHARS = 1000;
const B64URL = /^[A-Za-z0-9_-]+$/;

// VAPID siap dipakai bila kedua kunci ada di env dan valid. setVapidDetails
// melempar bila kunci tidak valid — tangkap dan anggap tidak terkonfigurasi
// (fitur nonaktif rapi, bukan crash saat boot).
let vapidReady = false;
let vapidBroken = false;
export function isPushConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) && !vapidBroken;
}
export function ensureVapid() {
  if (vapidReady) return true;
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return false;
  try {
    setVapidDetails(VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  } catch (e) {
    vapidBroken = true;
    console.error('[push] kunci VAPID tidak valid — notifikasi push nonaktif:', e?.message || e);
    return false;
  }
  vapidReady = true;
  return true;
}

// Kirim satu payload push ke SEMUA endpoint langganan seorang warga.
// Langganan kedaluwarsa (push service menjawab 404/410) dihapus dari DB.
// Mengembalikan {sent, removed}. Tanpa VAPID → {sent:0, removed:0, skipped:true}.
export async function sendPushToCitizen(citizenId, payload) {
  if (!ensureVapid()) return { sent: 0, removed: 0, skipped: true };
  const subs = await sql('SELECT * FROM push_subscriptions WHERE citizen_id = ?', [citizenId]);
  let sent = 0;
  let removed = 0;
  for (const s of subs) {
    try {
      await sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
      );
      sent++;
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await run('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
        removed++;
      } else {
        console.error('[push] kirim gagal (citizen ' + citizenId + '):', e?.statusCode || e?.message || e);
      }
    }
  }
  return { sent, removed };
}

// Scheduler pengingat offline (dipanggil tiap 15 menit dari server.js).
// Syarat kirim: punya langganan aktif + last_seen_at > 0 + offline >= 3 jam
// + terakhir aktif <= 7 hari lalu + belum dikirimi pengingat dalam 24 jam
// terakhir + tidak di-banned. "Offline" = last_seen_at, yang disentuh
// heartbeat /api/me (throttle 60 detik) — tidak ada pelacakan baru.
// Cooldown ditulis (last_offline_notif_at) bila ada pengiriman yang berhasil
// atau ada langganan kedaluwarsa yang dibersihkan; gagal sementara (error
// jaringan dsb.) dicoba lagi di tick berikutnya.
export async function maybeSendOfflineReminders(now = Date.now()) {
  if (!ensureVapid()) return { checked: 0, sent: 0, skipped: true };
  const rows = await sql(
    `SELECT c.id, c.last_seen_at, c.last_offline_notif_at
     FROM citizens c JOIN users u ON u.id = c.user_id
     WHERE c.last_seen_at > 0 AND c.last_seen_at <= ? AND c.last_seen_at > ?
     AND (c.last_offline_notif_at IS NULL OR c.last_offline_notif_at <= ?)
     AND u.is_banned = 0`,
    [now - OFFLINE_THRESHOLD_MS, now - OFFLINE_MAX_SILENT_MS, now - OFFLINE_COOLDOWN_MS],
  );
  let sent = 0;
  for (const row of rows) {
    const subs = await sql('SELECT id FROM push_subscriptions WHERE citizen_id = ?', [row.id]);
    if (!subs.length) continue;
    const res = await sendPushToCitizen(row.id, {
      title: OFFLINE_PUSH_TITLE,
      body: OFFLINE_PUSH_BODY,
      url: OFFLINE_PUSH_URL,
      tag: 'offline-reminder',
    });
    if (res.sent > 0 || res.removed > 0) {
      await run('UPDATE citizens SET last_offline_notif_at = ? WHERE id = ?', [now, row.id]);
      sent += res.sent;
    }
  }
  return { checked: rows.length, sent };
}

function validSubscription(body) {
  const endpoint = String(body?.endpoint || '');
  const p256dh = String(body?.keys?.p256dh || '');
  const auth = String(body?.keys?.auth || '');
  // Endpoint push asli selalu https://. http:// localhost HANYA diizinkan
  // di luar production (untuk tes lokal dengan server penangkap push) —
  // kalau tidak, endpoint sembarang bisa dipakai membuat server POST ke
  // alamat internal (SSRF).
  const isLocalTest = process.env.NODE_ENV !== 'production'
    && (endpoint.startsWith('http://127.0.0.1') || endpoint.startsWith('http://localhost'));
  if (!endpoint.startsWith('https://') && !isLocalTest) return null;
  if (endpoint.length > MAX_ENDPOINT_CHARS) return null;
  if (!B64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) return null;
  if (!B64URL.test(auth) || auth.length < 16 || auth.length > 32) return null;
  return { endpoint, p256dh, auth };
}

export function registerPush(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const pushRateLimit = dbRateLimit({
    keyFn: (req) => 'push:' + (req.userId || req.ip || 'unknown'),
    max: 10,
    windowMs: 60 * 60 * 1000,
    message: 'Terlalu banyak perubahan langganan notifikasi. Coba lagi nanti.',
  });

  // Status langganan pemain ini + kunci publik VAPID (publik — aman
  // dikirim ke client; dibutuhkan PushManager.subscribe).
  app.get('/api/push/status', authRequired, r(async (req, res) => {
    const c = await loadCitizen(req.userId);
    if (!c) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const configured = isPushConfigured();
    const sub = configured
      ? await one('SELECT 1 AS x FROM push_subscriptions WHERE citizen_id = ? LIMIT 1', [c.id])
      : null;
    res.json({ configured, subscribed: Boolean(sub), vapidPublicKey: configured ? process.env.VAPID_PUBLIC_KEY : null });
  }));

  // Simpan/upsert langganan (satu baris per endpoint; warga boleh punya
  // beberapa perangkat). Tanpa VAPID → 503 "not configured".
  app.post('/api/push/subscribe', authRequired, pushRateLimit, r(async (req, res) => {
    if (!isPushConfigured()) return res.status(503).json({ error: 'Notifikasi push belum dikonfigurasi di server.' });
    const c = await loadCitizen(req.userId);
    if (!c) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const sub = validSubscription(req.body || {});
    if (!sub) return res.status(400).json({ error: 'Data langganan push tidak valid.' });
    const now = Date.now();
    const existing = await one('SELECT id FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]);
    if (existing) {
      await run('UPDATE push_subscriptions SET citizen_id = ?, p256dh = ?, auth = ?, updated_at = ? WHERE id = ?',
        [c.id, sub.p256dh, sub.auth, now, existing.id]);
    } else {
      await run('INSERT INTO push_subscriptions (citizen_id, endpoint, p256dh, auth, created_at, updated_at) VALUES (?,?,?,?,?,?)',
        [c.id, sub.endpoint, sub.p256dh, sub.auth, now, now]);
    }
    res.json({ ok: true });
  }));

  // Hapus langganan: bila endpoint dikirim, hapus endpoint itu saja;
  // bila tidak, hapus semua langganan warga ini (tombol MATIKAN).
  app.post('/api/push/unsubscribe', authRequired, pushRateLimit, r(async (req, res) => {
    const c = await loadCitizen(req.userId);
    if (!c) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    const endpoint = String(req.body?.endpoint || '');
    if (endpoint) {
      await run('DELETE FROM push_subscriptions WHERE citizen_id = ? AND endpoint = ?', [c.id, endpoint]);
    } else {
      await run('DELETE FROM push_subscriptions WHERE citizen_id = ?', [c.id]);
    }
    res.json({ ok: true });
  }));
}
