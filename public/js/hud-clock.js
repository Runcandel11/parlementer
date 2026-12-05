// Parlementer — jam WIB live di HUD (v8.0.58, Lane 3).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): pill jam di
// dompet HUD yang menampilkan waktu Indonesia Barat saat ini (HH:MM:SS,
// zona Asia/Jakarta eksplisit — jangan pakai jam lokal perangkat, bisa
// beda zona) dan berdetak tiap detik; saat jam ganda XP (16:00–20:00 WIB,
// aturan sama dengan isDoubleXpHour di src/game.js) pill beraksen emas +
// lencana ×2 supaya pemain langsung tahu shift memberi XP dua kali lipat.
// Tooltip pill HIDUP (v8.0.59): tiap tick, title diisi tanggal lengkap
// Indonesia + status jam ganda beserta hitung mundur ke batas berikutnya
// (berakhir 20:00 saat aktif, mulai 16:00 sebelum/sesudahnya) — pemain
// yang mengarahkan kursor ke jam langsung tahu kapan ×2 berakhir/mulai,
// tanpa membuka panduan. Bahasa ikut I18N.getLang() (id/en).
// Murni tampilan: tanpa ubah rute/API, tanpa migrasi skema. Inisialisasi
// sendiri saat skrip dimuat (defer → DOM sudah terurai); diekspos di
// window untuk tes + bila app.js perlu memanggil ulang.
const HUD_CLOCK_DOUBLE_XP_START = 16; // jam ganda XP mulai 16:00 WIB
const HUD_CLOCK_DOUBLE_XP_END = 20; // jam ganda XP berakhir 20:00 WIB
function hudClockLang(lang) {
  if (lang === 'id' || lang === 'en') return lang;
  try {
    const g = window.I18N && typeof window.I18N.getLang === 'function' ? window.I18N.getLang() : 'id';
    return g === 'en' ? 'en' : 'id';
  } catch { return 'id'; }
}
function hudClockTitle(date, lang) {
  const d = date instanceof Date ? date : new Date(date);
  const lg = hudClockLang(lang);
  const locale = lg === 'en' ? 'en-GB' : 'id-ID';
  const dateStr = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  const p = hudClockParts(d);
  const nowMin = p.hour * 60 + Number(p.minute);
  const dbl = hudClockIsDoubleXp(d);
  let diffMin;
  let status;
  if (dbl) {
    diffMin = HUD_CLOCK_DOUBLE_XP_END * 60 - nowMin;
    status = lg === 'en' ? 'Double XP active · ends 20:00 WIB' : 'Jam ganda XP aktif · berakhir 20:00 WIB';
  } else if (p.hour < HUD_CLOCK_DOUBLE_XP_START) {
    diffMin = HUD_CLOCK_DOUBLE_XP_START * 60 - nowMin;
    status = lg === 'en' ? 'Double XP starts 16:00 WIB' : 'Jam ganda XP mulai 16:00 WIB';
  } else {
    diffMin = HUD_CLOCK_DOUBLE_XP_START * 60 + 1440 - nowMin;
    status = lg === 'en' ? 'Double XP tomorrow 16:00 WIB' : 'Jam ganda XP besok 16:00 WIB';
  }
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  const left = lg === 'en'
    ? (dbl ? `(${h}h ${m}m left)` : `(in ${h}h ${m}m)`)
    : (dbl ? `(tersisa ${h} j ${m} mnt)` : `(${h} j ${m} mnt lagi)`);
  return `${dateStr} — ${status} ${left}`;
}
function hudClockParts(date) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return { hour: Number(get('hour')), minute: get('minute'), second: get('second') };
}
function hudClockFormat(date) {
  const p = hudClockParts(date);
  return `${String(p.hour).padStart(2, '0')}:${p.minute}:${p.second}`;
}
function hudClockIsDoubleXp(date) {
  const h = hudClockParts(date).hour;
  return h >= HUD_CLOCK_DOUBLE_XP_START && h < HUD_CLOCK_DOUBLE_XP_END;
}
function hudClockTick(now) {
  const pill = document.querySelector('#hud-clock');
  if (!pill) return null;
  const date = now || new Date();
  const p = hudClockParts(date);
  const hh = String(p.hour).padStart(2, '0');
  const hm = pill.querySelector('#hud-clock-hm');
  const s = pill.querySelector('#hud-clock-s');
  if (hm) hm.textContent = `${hh}:${p.minute}`;
  if (s) s.textContent = `:${p.second}`;
  const dbl = hudClockIsDoubleXp(date);
  pill.classList.toggle('is-double-xp', dbl);
  const x2 = pill.querySelector('#hud-clock-x2');
  if (x2) x2.hidden = !dbl;
  pill.title = hudClockTitle(date);
  return hudClockFormat(date);
}
function initHudClock() {
  const pill = document.querySelector('#hud-clock');
  if (!pill || pill.__hudClockInit) return false;
  pill.__hudClockInit = true;
  hudClockTick();
  window.setInterval(() => hudClockTick(), 1000);
  return true;
}
if (typeof window !== 'undefined') {
  window.initHudClock = initHudClock;
  window.hudClockTick = hudClockTick;
  window.hudClockFormat = hudClockFormat;
  window.hudClockTitle = hudClockTitle;
  window.hudClockIsDoubleXp = hudClockIsDoubleXp;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHudClock);
  } else {
    initHudClock();
  }
}
