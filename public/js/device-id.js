// Parlementer — identitas perangkat untuk deteksi akun ganda (v7.0.69,
// 1 orang 1 akun, perintah pemilik 2 Des 2026 06:39 WIB; device prioritas).
// Skrip klasik global (seperti shares-ui.js / inventory-ui.js).
//
// - getDeviceId(): UUID acak persisten di localStorage ('parlementer_device_id').
//   Satu perangkat = satu ID, stabil antar sesi; hapus data browser = ID baru.
//   Bila localStorage tidak tersedia (mode privat ketat), ID hanya hidup
//   selama sesi berjalan (variabel modul) — tetap terkirim saat itu.
// - getDeviceFingerprint(): HASH (cyrb53, sinkron) dari sidik jari ringan:
//   userAgent + ukuran layar + zona waktu + bahasa + platform. Yang dikirim
//   ke server HANYA hash-nya — detail mentah tidak pernah keluar dari
//   perangkat. Hash yang sama bisa dimiliki banyak orang (model HP + layar
//   + bahasa yang sama), jadi server TIDAK PERNAH memakainya sebagai kunci
//   blokir — hanya bukti pendukung di panel admin.
const DEVICE_ID_KEY = 'parlementer_device_id';
let _sessionDeviceId = null;

function _randomUuid() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch { /* jatuh ke fallback di bawah */ }
  const hex = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${hex()}-${hex()}${hex()}${hex()}`;
}

function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
      id = _randomUuid();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    if (!_sessionDeviceId) _sessionDeviceId = _randomUuid();
    return _sessionDeviceId;
  }
}

// cyrb53 — hash string cepat (publik domain, bukan kriptografis). Cukup
// untuk sidik jari pendukung; BUKAN untuk keamanan (device_id-lah yang
// mengikat akun, dan itu UUID acak).
function _hash53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function getDeviceFingerprint() {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const scr = typeof screen !== 'undefined' ? screen : {};
    const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
    const parts = [
      nav.userAgent || '',
      `${scr.width || 0}x${scr.height || 0}`,
      tz,
      nav.language || '',
      nav.platform || '',
    ];
    return _hash53(parts.join('|'));
  } catch {
    return '';
  }
}

function getDeviceInfo() {
  return { deviceId: getDeviceId(), deviceFp: getDeviceFingerprint() };
}
