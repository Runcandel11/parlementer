// Utilitas bersama: JWT (cookie httpOnly + fallback header), validasi, format.
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { one, run, convoyBuildings } from './db.js';
import { energyCapFor, energyRegenMilliPerMin, ENERGY_REGEN_MS, CREDIT_START_SCORE, CREDIT_MAX_SCORE, CREDIT_RECOVERY_PER_DAY, CREDIT_DAY_MS, DAY_MS } from './game.js';

export const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
// Fail-closed: di production server MENOLAK start bila JWT_SECRET tidak
// disetel atau masih secret dev yang diketahui publik (audit §4.2).
if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev-secret-change-me')) {
  throw new Error('JWT_SECRET wajib disetel di production — server menolak start. Isi JWT_SECRET di Vercel (nilai acak 32 byte, mis. openssl rand -hex 32).');
}
if (!process.env.JWT_SECRET) {
  console.warn('[auth] PERINGATAN: JWT_SECRET tidak disetel — memakai secret dev. Setel JWT_SECRET di hosting!');
}

// Kode bootstrap admin darurat (env var ADMIN_BOOTSTRAP_CODE). Satu-satunya
// jalan membuat akun admin baru lewat registrasi sejak pemberian admin
// berbasis email dicabut (27 Nov 2026 — Khalid sudah menjadi admin).
// Bila env var kosong, registrasi TIDAK BISA membuat admin sama sekali.
// Peringatan saat kode tidak diset hanya ditulis di luar production
// (Tahap 5): di production, "tidak diset" adalah kondisi aman yang
// diinginkan (Khalid sudah admin), jadi memperingatkannya di setiap cold
// start serverless hanya membanjiri log. Statusnya tetap bisa dilihat
// admin lewat GET /api/admin/status (bootstrapActive).
export const ADMIN_BOOTSTRAP_CODE = process.env.ADMIN_BOOTSTRAP_CODE || '';
const bootstrapConfigured = Boolean(ADMIN_BOOTSTRAP_CODE);
if (bootstrapConfigured) {
  console.log('[security] ADMIN_BOOTSTRAP_CODE aktif — registrasi dengan kode bootstrap yang benar akan menjadi admin.');
} else if (process.env.NODE_ENV !== 'production') {
  console.warn('[security] PERINGATAN: ADMIN_BOOTSTRAP_CODE tidak diset — tidak ada jalan darurat membuat admin lewat registrasi.');
}
export function bootstrapActive() {
  return bootstrapConfigured;
}
export function bootstrapCodeMatches(code) {
  if (!ADMIN_BOOTSTRAP_CODE) {
    // Sinyal nyata (bukan noise): ada yang mencoba memakai jalan darurat
    // padahal tidak dikonfigurasi. Tetap ditolak.
    if (typeof code === 'string' && code) {
      console.warn('[security] Registrasi memakai kode bootstrap padahal ADMIN_BOOTSTRAP_CODE tidak diset — ditolak.');
    }
    return false;
  }
  if (typeof code !== 'string' || !code) return false;
  const a = Buffer.from(code);
  const b = Buffer.from(ADMIN_BOOTSTRAP_CODE);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const COOKIE_NAME = 'parlementer_token';

// Token berlaku 7 hari (dulu 30). Payload membawa tv (token_version user):
// naikkan token_version di DB untuk mencabut semua sesi user itu (logout,
// ban). Token lama tanpa tv dianggap tv=0.
export function signToken(userId, tokenVersion = 0) {
  return jwt.sign({ uid: userId, tv: tokenVersion }, JWT_SECRET, { expiresIn: '7d' });
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 7 * DAY_MS,
  };
}

export function readToken(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(new RegExp('(?:^|; )' + COOKIE_NAME + '=([^;]+)'));
  if (m) return decodeURIComponent(m[1]);
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return null;
}

export async function loadCitizen(userId) {
  const c = await one(
    `SELECT c.*, u.username, u.email, u.premium_until, u.is_admin, u.is_cs_agent, u.is_moderator, u.is_brand_ambassador, u.avatar,
       u.referral_code, u.is_banned, u.banned_reason, u.banned_at, u.pw_reset_required
     FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.user_id = ?`,
    [userId],
  );
  if (!c) return null;
  // Kedatangan malas (perjalanan 27 Nov 2026): bila waktu tempuh sudah
  // habis, warga resmi tiba di wilayah tujuan — diselesaikan di sini
  // supaya SETIAP pembacaan warga berikutnya sudah melihat lokasi baru.
  // Gagal menyelesaikan tidak boleh menggagalkan pembacaan data.
  let row = c;
  try { row = await settleTravel(row); }
  catch (e) { console.error('[travel] gagal menyelesaikan kedatangan:', e.message); }
  // Regen energi malas (Tahap 4): tiap kali data warga dibaca, pulihkan
  // +2/menit dari waktu yang berlalu — pemain offline pun pulih saat kembali.
  // Gagal regen tidak boleh menggagalkan pembacaan data.
  let afterEnergy;
  try { afterEnergy = await applyEnergyRegen(row); }
  catch (e) { console.error('[regen] gagal:', e.message); return row; }
  // Pulih skor kredit malas (v3.0.0): +1/hari dari waktu yang berlalu,
  // berhenti di 100. Pola yang sama seperti regen energi (UPDATE bersyarat
  // pada jam lama supaya dua request paralel tidak memulihkan dua kali).
  // Akun banned TIDAK pulih — ban hanya dicabut admin (unban) atau banding.
  try { return await settleCreditScore(afterEnergy); }
  catch (e) { console.error('[kredit] gagal memulihkan skor:', e.message); return afterEnergy; }
}

// Pulihkan skor kredit +1 per hari penuh sejak credit_updated_at (cap
// 100). Baris lama (credit_updated_at = 0): jangan beri windfall — cukup
// tandai jam terakhir = sekarang. Skor 100 atau belum sehari: hanya majukan
// jam bila sudah lewat sehari supaya hari tidak menumpuk.
export async function settleCreditScore(c) {
  const now = Date.now();
  if (c.is_banned) return c;
  const score = Math.max(0, Math.min(CREDIT_MAX_SCORE, Number(c.credit_score ?? CREDIT_START_SCORE)));
  const last = c.credit_updated_at || 0;
  if (!last) {
    await run('UPDATE citizens SET credit_updated_at = ? WHERE id = ?', [now, c.id]);
    return { ...c, credit_score: score, credit_updated_at: now };
  }
  const elapsed = now - last;
  if (elapsed < CREDIT_DAY_MS) return { ...c, credit_score: score };
  const days = Math.floor(elapsed / CREDIT_DAY_MS);
  const newTs = last + days * CREDIT_DAY_MS;
  if (score >= CREDIT_MAX_SCORE) {
    await run('UPDATE citizens SET credit_updated_at = ? WHERE id = ?', [newTs, c.id]);
    return { ...c, credit_score: score, credit_updated_at: newTs };
  }
  const newScore = Math.min(CREDIT_MAX_SCORE, score + days * CREDIT_RECOVERY_PER_DAY);
  const upd = await run(
    'UPDATE citizens SET credit_score = ?, credit_updated_at = ? WHERE id = ? AND credit_updated_at = ?',
    [newScore, newTs, c.id, last]);
  if (!upd.changes) {
    // Kalah race: baca ulang baris yang sudah dipulihkan request lain.
    const fresh = await one('SELECT * FROM citizens WHERE id = ?', [c.id]);
    return fresh ? { ...c, ...fresh } : { ...c, credit_score: score };
  }
  return { ...c, credit_score: newScore, credit_updated_at: newTs };
}

// Hitung skor setelah pemulihan malas TANPA menulis DB — dipakai tampilan
// publik (profil orang lain) yang tidak boleh menulis atas nama pemilik
// profil. Akun banned tidak pulih.
export function creditScoreSettled(score, updatedAt, isBanned, now = Date.now()) {
  const s = Math.max(0, Math.min(CREDIT_MAX_SCORE, Number(score ?? CREDIT_START_SCORE)));
  if (isBanned || !updatedAt) return s;
  const days = Math.floor((now - updatedAt) / CREDIT_DAY_MS);
  if (days <= 0) return s;
  return Math.min(CREDIT_MAX_SCORE, s + days * CREDIT_RECOVERY_PER_DAY);
}

// Penjaga batasan kredit skor (v3.0.0): dipakai sebagai middleware SETELAH
// citizenRequired (req.citizen sudah dipulihkan malas oleh loadCitizen).
// Admin dikecualikan — skor admin tidak pernah turun (laporan terhadap
// admin ditolak di /api/chat/report). Menolak 403 + pesan yang menjelaskan
// skor saat ini, skor minimal, dan cara pulih (+1/hari).
export function requireCredit(minScore, actionLabel) {
  return (req, res, next) => {
    if (req.citizen?.is_admin) return next();
    const s = Math.max(0, Math.min(CREDIT_MAX_SCORE, Number(req.citizen?.credit_score ?? CREDIT_START_SCORE)));
    if (s < minScore) {
      return res.status(403).json({ error: `Skor kreditmu ${s} — butuh minimal ${minScore} untuk ${actionLabel}. Skor pulih +1 setiap hari; jaga perilakumu di game.` });
    }
    next();
  };
}

// Selesaikan perjalanan yang waktunya sudah habis: pindahkan region_id ke
// wilayah tujuan + bersihkan status transit. UPDATE bersyarat (cocokkan
// tujuan + jam tiba lama) mencegah dua request paralel menyelesaikan
// perjalanan yang sama dua kali — pola yang sama seperti regen energi.
// Mengembalikan baris warga (yang sudah tiba) atau baris asli bila belum
// waktunya / tidak sedang bepergian.
export async function settleTravel(c) {
  if (!c.travel_to_region_id || !c.travel_arrives_at) return c;
  if (Date.now() < c.travel_arrives_at) return c;
  const upd = await run(
    'UPDATE citizens SET region_id = ?, travel_to_region_id = NULL, travel_arrives_at = 0 WHERE id = ? AND travel_to_region_id = ? AND travel_arrives_at = ?',
    [c.travel_to_region_id, c.id, c.travel_to_region_id, c.travel_arrives_at]);
  if (!upd.changes) {
    // Kalah race: baca ulang baris yang sudah diselesaikan request lain.
    const fresh = await one('SELECT * FROM citizens WHERE id = ?', [c.id]);
    return fresh ? { ...c, ...fresh } : c;
  }
  return { ...c, region_id: c.travel_to_region_id, travel_to_region_id: null, travel_arrives_at: 0 };
}

// Regen energi malas (Tahap 4): +2 tiap 1 menit sejak energy_updated_at,
// berhenti di batas maksimum (energyCapFor). Sisa menit yang belum genap
// dipertahankan (jam baru = jam lama + menit penuh). UPDATE bersyarat pada
// jam lama mencegah dua request paralel menghitung regen yang sama dua kali
// (pola Tahap 2: kunci + cek changes).
// (v6.0.32) RS Lapangan menaikkan laju +10% → 2,2/menit. Pecahan 0,2/menit
// TIDAK hilang: disimpan sebagai bilangan bulat mili-energi di
// citizens.energy_frac_milli (0–999) dan terakumulasi sampai genap 1
// energi — 5× baca 1 menit dengan RS memberi total +11, bukan +10.
// Aritmetika bilangan bulat (mili) supaya tidak ada drift float.
export async function applyEnergyRegen(c) {
  const now = Date.now();
  const last = c.energy_updated_at || 0;
  if (!last) {
    // Baris lama (sebelum kolom ini ada): jangan beri windfall energi —
    // cukup tandai jam terakhir = sekarang.
    await run('UPDATE citizens SET energy_updated_at = ? WHERE id = ?', [now, c.id]);
    return { ...c, energy_updated_at: now };
  }
  const elapsed = now - last;
  if (elapsed < ENERGY_REGEN_MS) return c;
  const minutes = Math.floor(elapsed / ENERGY_REGEN_MS);
  // Batas absolut (level + Premium + RS Lapangan): bila energi sudah di
  // atasnya, tidak ada regen yang mungkin — lewati query konvoi.
  // (Tahap 7) Dulu rumus ini ditulis ulang di sini sebagai
  // `100 + 5*(level−1) + 30` — angka 30 itu gabungan +20 Premium +10 RS
  // yang tidak bernama. Sekarang memakai energyCapFor (satu-satunya sumber
  // rumus batas energi) dengan kedua bonus dinyalakan = batas maksimum.
  const maxCap = energyCapFor(c.level, true, true);
  if (c.energy >= maxCap) {
    await run('UPDATE citizens SET energy_updated_at = ? WHERE id = ?', [now, c.id]);
    return { ...c, energy_updated_at: now };
  }
  const buildings = await convoyBuildings(c.id);
  const cap = energyCapFor(c.level, (c.premium_until || 0) > now, buildings.has('health'));
  if (c.energy >= cap) {
    await run('UPDATE citizens SET energy_updated_at = ? WHERE id = ?', [now, c.id]);
    return { ...c, energy_updated_at: now };
  }
  // Laju regen (mili-energi/menit): 2000 tanpa RS, 2200 dengan RS aktif.
  // total = sisa fraksi + menit penuh × laju; grant = bagian bulatnya,
  // sisanya (0–999 mili) disimpan lagi — tidak pernah dibulatkan pergi.
  const rateMilli = energyRegenMilliPerMin(buildings.has('health'));
  const fracMilli = c.energy_frac_milli || 0;
  const totalMilli = fracMilli + minutes * rateMilli;
  const gain = Math.floor(totalMilli / 1000);
  const newFracMilli = totalMilli - gain * 1000;
  if (gain <= 0) return c;
  const newEnergy = Math.min(cap, c.energy + gain);
  const newTs = last + minutes * ENERGY_REGEN_MS;
  const upd = await run(
    'UPDATE citizens SET energy = ?, energy_updated_at = ?, energy_frac_milli = ? WHERE id = ? AND energy_updated_at = ?',
    [newEnergy, newTs, newFracMilli, c.id, last]);
  if (!upd.changes) {
    // Kalah race: baca ulang baris yang sudah di-regen request lain.
    const fresh = await one('SELECT * FROM citizens WHERE id = ?', [c.id]);
    return fresh ? { ...c, ...fresh } : c;
  }
  return { ...c, energy: newEnergy, energy_updated_at: newTs, energy_frac_milli: newFracMilli };
}

// Ambil userId dari token sesi tanpa melempar error — untuk middleware yang
// hanya perlu tahu "siapa yang login" (mis. penjaga akun banned). Kembalikan
// null bila tidak ada token atau token tidak valid.
export function getUserIdFromReq(req) {
  const token = readToken(req);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return payload.uid;
  } catch {
    return null;
  }
}

// ID publik pemain: PL- + nomor urut 6 digit dari id database (mis. PL-000001).
// Stabil, unik, dan dipakai di tampilan publik — bukan email.
export function publicId(userId) {
  return 'PL-' + String(userId).padStart(6, '0');
}

// --- IP klien (deteksi akun ganda + deteksi IP voting, v5.7.8) ---
// IP diambil dari req.ip — Express `trust proxy: 1` (src/app.js) membuat
// req.ip = IP asli pemain dari X-Forwarded-For yang diteruskan nginx (VPS)
// / Render / Vercel. Tanpa itu semua pemain terlihat sebagai 127.0.0.1
// (IP proxy) dan deteksi ini akan salah massal. Dipindah ke sini dari
// api-civic.js (v7.0.69) supaya dipakai bersama deteksi akun ganda.
export function clientIp(req) {
  return String(req.ip || 'unknown').slice(0, 45);
}
// IP yang BISA dipakai deteksi: IP publik saja. Loopback / privat /
// 'unknown' dilewati — server tidak bisa membedakan pengguna di balik
// alamat itu (semua klien tes lokal berbagi 127.0.0.1; satu rumah yang
// berbagi WiFi juga berbagi satu IP publik — lihat risiko di ARSITEKTUR).
export function isDetectableIp(ip) {
  if (!ip || ip === 'unknown') return false;
  const v4 = ip.replace(/^::ffff:/, '');
  if (v4 === '::1') return false;
  if (/^127\./.test(v4)) return false;
  if (/^10\./.test(v4) || /^192\.168\./.test(v4) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(v4)) return false;
  return true;
}

export async function authRequired(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Harus login dulu.' });
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Sesi habis, silakan login lagi.' });
  }
  req.userId = payload.uid;
  // Cabut sesi: token_version di DB harus cocok dengan payload (tv).
  // Token lama tanpa tv dianggap tv=0 (tetap valid sampai kedaluwarsa).
  try {
    const u = await one('SELECT token_version FROM users WHERE id = ?', [payload.uid]);
    if (u && (u.token_version || 0) !== (payload.tv || 0)) {
      return res.status(401).json({ error: 'Sesi dicabut, silakan login lagi.' });
    }
  } catch { /* DB belum siap — biarkan route yang menangani. */ }
  next();
}

export async function citizenRequired(req, res, next) {
  const c = await loadCitizen(req.userId);
  if (!c) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
  req.citizen = c;
  next();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email || '');
}

export function isValidUsername(name) {
  return /^[A-Za-z0-9_]{3,24}$/.test(name || '');
}

export function todayStr(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

// Kurs tampilan Rupiah — SATU tempat: 1 USD = Rp18.300. Semua teks yang
// dilihat pemain memakai fmtRp; nilai acuan di database & API tetap USD.
// v7.0.46: saldo pemain (citizens.usd) BUKAN lagi USD — tersimpan dalam
// UNIT LOKAL mata uang daerah (lihat game.js). fmtRp tetap dipakai untuk
// jumlah ACUAN USD (harga, gaji, pajak, treasury); untuk saldo / jumlah
// lokal pakai fmtLocalMoney di bawah.
export const RP_PER_USD = 18300;
export function fmtRp(usd) {
  return 'Rp' + Math.round(Number(usd || 0) * RP_PER_USD).toLocaleString('id-ID');
}

// v7.0.46: format jumlah UNIT LOKAL: "1.234,56 JWRp" (2 desimal, kode
// mata uang daerah). Tanpa kode (pemain tanpa wilayah) → fallback Rupiah
// polos, karena unit lokal = Rupiah di sana.
export function fmtLocalMoney(local, code) {
  const n = Number(local || 0);
  if (!code) return fmtIDR(n);
  return n.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ' + code;
}

// v7.0.46: mata uang daerah domisili seorang warga: { code, rate }.
// t = transaksi/koneksi db (punya .one). Tanpa wilayah → { code: 'Rp',
// rate: 1 } (unit lokal = Rupiah). rate di-clamp > 0 supaya tidak pernah
// membagi nol. Dipakai semua endpoint yang memotong/mengredit saldo.
export async function homeCurrencyFor(t, citizen) {
  const homeId = citizen?.home_region_id ?? citizen?.region_id;
  if (!homeId) return { code: 'Rp', rate: 1 };
  const row = await t.one('SELECT currency_code AS code, exchange_rate FROM regions WHERE id = ?', [homeId]);
  if (!row) return { code: 'Rp', rate: 1 };
  const rate = Number(row.exchange_rate) || 1;
  return { code: row.code || 'Rp', rate: rate > 0 ? rate : 1 };
}

// Rupiah POLOS — untuk nilai yang memang sudah Rupiah di database (saldo
// ambassador, BUKAN USD). JANGAN pakai fmtRp di sini: fmtRp mengalikan
// dengan RP_PER_USD sehingga Rp15 akan tampil Rp274.500.
export function fmtIDR(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID');
}

export function fmtGold(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(ts) {
  return new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Pesan error khusus HEIC (v4.6.0, penyelidikan bug foto LIO): file HEIC
// dari galeri HP TIDAK BISA di-decode browser lewat <img> (Chrome Android
// tidak mendukung HEIC), jadi gagalnya di tahap decode — BUKAN karena
// ukuran atau karena file rusak. Pesan ini memberi jalan keluar yang
// konkret (ubah ke JPG dulu), bukan tuduhan format generik. Teks yang
// sama dipakai klien (public/js/app.js, IMAGE_ERROR_HEIC) — jaga agar
// keduanya selaras bila diubah.
export const HEIC_ERROR_MESSAGE = 'Foto ini berformat HEIC (dari galeri HP) — browser tidak bisa membacanya. Ubah ke JPG dulu (di galeri: bagikan → simpan sebagai JPG, atau ubah pengaturan kamera ke "Paling Kompatibel"), lalu upload lagi.';
// Deteksi HEIC dari data URL gambar: prefix MIME image/heic|heif, atau
// magic bytes kotak ftyp (....ftyp + brand heic/heix/hevc/heim/heis/
// heif/mif1/msf1) setelah decode base64. Dipakai endpoint foto profil &
// foto perusahaan supaya file HEIC yang lolos dari klien (atau dikirim
// langsung) mendapat pesan HEIC, bukan pesan format generik.
export function isHeicDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return false;
  if (/^data:image\/(heic|heif);base64,/.test(dataUrl)) return true;
  const m = dataUrl.match(/^data:image\/[a-z0-9]+;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return false;
  let buf;
  try { buf = Buffer.from(m[1], 'base64'); } catch { return false; }
  if (buf.length < 12) return false;
  if (buf.toString('ascii', 4, 8) !== 'ftyp') return false;
  const brand = buf.toString('ascii', 8, 12);
  return ['heic', 'heix', 'hevc', 'heim', 'heis', 'heif', 'mif1', 'msf1'].includes(brand);
}

// Validasi data URL gambar (JPEG/PNG/WebP) — dipakai foto profil
// (api-core.js) dan gambar artikel: sampul + gambar di isi (api-civic.js).
// Mengembalikan { bytes, dataUrl } atau null bila bukan gambar valid atau
// melebihi batas byte. Periksa magic bytes agar benar-benar file gambar:
// SVG sengaja DITOLAK (tidak ada di daftar tipe) karena SVG bisa membawa
// <script> — tidak boleh masuk lewat kolom gambar mana pun.
export function parseImageDataUrl(dataUrl, maxBytes) {
  if (typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return null; }
  if (buf.length === 0 || buf.length > maxBytes) return null;
  const isJpeg = buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
  const isWebp = buf.length > 11 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) return null;
  return { bytes: buf.length, dataUrl };
}
