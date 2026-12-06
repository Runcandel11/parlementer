// Parlementer — aplikasi web (SPA vanilla JS, tema gelap navy-hitam aksen emas).
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Sorotan @mention di isi chat/DM (v8.0.21, Lane 10 — poles berkelanjutan):
// "@nama" jadi tautan emas ke profil warga itu (data-goto, didelegasikan
// seperti nama pengirim); sebutan ke diri sendiri (ME.username) memakai
// kelas mention-self (sorot lebih kuat). Murni tampilan klien: isi di-escape
// DULU lalu @mention dibungkus — tag HTML kiriman pemain tidak pernah jadi
// markup. Nama warga 3–24 karakter [A-Za-z0-9_] (validasi register,
// src/api-core.js), jadi pola {3,24} aman; "@" yang menempel huruf/angka di
// depannya (mis. alamat email a@b.com) TIDAK disorot. Menghidupkan kembali
// fitur v5.7.28 (Lane 10) yang hilang saat reset branch lane ke master.
function highlightMentions(text) {
  const meName = (typeof ME !== 'undefined' && ME?.citizen?.username) || '';
  return esc(text).replace(/(^|[^\w@])@([A-Za-z0-9_]{3,24})/g, (m, pre, name) => {
    const self = meName && name.toLowerCase() === meName.toLowerCase();
    return `${pre}<a class="mention${self ? ' mention-self' : ''}" data-goto="#/profile/${encodeURIComponent(name)}" title="Lihat profil ${esc(name)}">@${name}</a>`;
  });
}
// Gelar pemain / name tag (v6.0.26): badge pill emas di samping nama.
// Gelar SELALU dirender lewat esc() di sini — server juga menolak '<'
// dan '>' saat gelar ditetapkan, jadi gelar tidak bisa membawa HTML/script.
// t falsy (null/''/undefined) = tanpa gelar → string kosong.
const titleTag = (t) => (t ? `<span class="title-tag">${esc(t)}</span>` : '');
// Preset gelar cepat di panel admin — CERMIN dari TITLE_PRESETS di
// src/game.js (app.js skrip klasik, bukan modul — jaga keduanya sama).
const TITLE_PRESETS = ['Sultan 1', 'Sultan 2', 'Sultan 3', 'Pendiri', 'Legenda', 'Veteran'];
const fmt = (n, d = 0) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: d });

// Angka online tampil REAL (jumlah asli dari API, tanpa pengali).
// Riwayat: sempat di-boost 5× (perintah pemilik 30 Nov 2026 15:03 WIB,
// TANPA pengumuman publik), lalu + wobble sinus ±2 (17:51 WIB) — keduanya
// DIHAPUS TOTAL atas perintah pemilik 30 Nov 2026 17:56 WIB. "Aktif hari
// ini" (activeToday) selalu angka asli. API/server + panel admin/CS tidak
// pernah berubah (selalu real).
const fmtIDR = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');
// Kurs tampilan Rupiah — SATU tempat: 1 USD = Rp18.300. Jumlah ACUAN USD
// (harga, gaji, kas negara, hadiah, tarif) ditampilkan sebagai Rupiah;
// database & API tetap dalam USD acuan (tidak ada migrasi saldo acuan).
// v7.0.46: SALDO pemain (citizen.usd) BUKAN lagi USD — tersimpan dalam
// UNIT LOKAL mata uang daerah (lihat server: game.js). fmtRp tetap untuk
// jumlah acuan USD; untuk saldo / jumlah lokal pakai fmtMoney di bawah.
const RP_PER_USD = 18300;
const fmtRp = (usd) => fmtIDR(Math.round(Number(usd || 0) * RP_PER_USD));
const rpToUsd = (rp) => Number(rp || 0) / RP_PER_USD;
// Mata uang daerah (v7.0.25 tampilan, v7.0.46 pegangan): format jumlah USD
// ACUAN dalam mata uang daerah wilayahnya (cur = { code, rate }; kurs =
// Rupiah per 1 unit lokal; Rupiah tampilan = USD × 18300, lalu dibagi kurs).
const fmtLocal = (usd, cur) => {
  if (!cur || !cur.code) return '—';
  const v = (Number(usd || 0) * RP_PER_USD) / (Number(cur.rate) || 1);
  return fmt(v, 2) + ' ' + cur.code;
};
// v7.0.46: format jumlah yang SUDAH dalam unit lokal: "1.234,56 JWRp".
// Tanpa kode (pemain tanpa wilayah) → Rupiah polos, karena unit lokal =
// Rupiah di sana. localToUsd = kebalikan fmtLocal untuk input pengguna:
// jumlah lokal yang diketik → acuan USD untuk server.
const fmtMoney = (local, code) => {
  if (!code) return fmtIDR(Number(local || 0));
  return fmt(Number(local || 0), 2) + ' ' + code;
};
const localToUsd = (local, cur) => (Number(local || 0) * (Number(cur?.rate) || 1)) / RP_PER_USD;
const fmtTime = (ts) => { const d = toDate(ts); return d ? d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '—'; };
const fmtDate = (ts) => { const d = toDate(ts); return d ? d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'; };
// Pembatas tanggal chat/DM (v8.0.62, Lane 10): pesan dari hari yang berbeda
// dipisah garis + label hari — "Hari ini" / "Kemarin" / tanggal — supaya
// obrolan lintas hari mudah dibaca tanpa mengintip jam tiap pesan. Kunci
// hari memakai zona waktu lokal, sama seperti fmtTime yang sudah tampil di
// tiap pesan (bukan Asia/Jakarta paksa seperti fmtDateTime).
const chatDayKey = (ts) => { const d = toDate(ts); return d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : ''; };
const chatDayLabel = (ts) => {
  const d = toDate(ts);
  if (!d) return '—';
  const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((dayStart(new Date()) - dayStart(d)) / 86400000);
  if (diff === 0) return 'Hari ini';
  if (diff === 1) return 'Kemarin';
  return fmtDate(ts);
};
const chatDateDividerHtml = (ts) => `<div class="msg-date" data-day="${chatDayKey(ts)}"><span>${esc(chatDayLabel(ts))}</span></div>`;
const fmtDateTime = (ts) => {
  const d = toDate(ts);
  if (!d) return '—';
  const date = d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric' });
  // Jam via formatToParts (bukan toLocaleTimeString): locale id-ID memakai
  // titik sebagai pemisah jam ("13.42.07"), sedangkan format yang diminta
  // memakai titik dua ("13:42:07").
  const parts = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${date} · ${get('hour')}:${get('minute')}:${get('second')}`;
};
// Jam WIB lengkap dengan detik (v6.0.37, cap "Diperbarui" landing): zona
// eksplisit Asia/Jakarta — jangan pakai jam lokal perangkat (bisa beda zona).
// toLocaleTimeString('id-ID') memakai titik ("14.08.08"), jadi rakit dari
// formatToParts dengan pemisah ':' agar tampil "14:08:08" (HH:MM:SS).
const wibTime = (ts) => {
  const parts = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ts || Date.now()));
  const p = (t) => parts.find((x) => x.type === t)?.value || '00';
  return `${p('hour')}:${p('minute')}:${p('second')}`;
};
// Normalisasi timestamp ke Date — menerima number MAUPUN string angka
// (driver Postgres mengembalikan BIGINT sebagai string; tanpa Number() di
// sini, new Date("1793...") = Invalid Date — bug 27 Nov 2026). null/kosong/
// bukan-angka → null (ditampilkan '—', bukan "Invalid Date").
const toDate = (ts) => {
  if (ts == null || ts === '') return null;
  const d = new Date(Number(ts));
  return Number.isNaN(d.getTime()) ? null : d;
};
const ago = (ts) => {
  const d = toDate(ts);
  if (!d) return '—';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'baru saja';
  if (s < 3600) return Math.floor(s / 60) + ' mnt lalu';
  if (s < 86400) return Math.floor(s / 3600) + ' jam lalu';
  return Math.floor(s / 86400) + ' hari lalu';
};

let ME = null; // hasil /api/me
let chatTimer = null;
let chatRoom = null; // ruangan chat yang sedang dibuka (untuk refresh saat tab kembali aktif)
let chatSince = 0;
// DM diperbarui otomatis (v8.0.76, Lane 10 — poles berkelanjutan): balasan
// lawan bicara selama ini baru muncul bila halaman dibuka ulang / pesan
// dikirim — kini thread DM di-polling tiap 5 detik seperti ruangan chat
// (dmSince = created_at pesan terakhir, pola chatSince) + tombol
// "pesan baru" bila sedang membaca ke atas. Timer dibersihkan route()
// bersama chatTimer supaya tidak jalan di halaman lain.
let dmTimer = null;
let dmSince = 0;
let dmNewCount = 0; // pesan baru yang masuk selagi membaca ke atas
let dmLoading = false; // pengaman: jangan tumpuk fetch (polling + kirim)
// Overlay pemilu di dashboard (v6.0.40): id pemilu yang sudah ditutup
// pemain dicatat di memori sesi SAJA (bukan localStorage) — reload/login
// berikutnya overlay muncul lagi selama pemilu masih aktif.
const dismissedElectionOverlays = new Set();
// Overlay Kronik di dashboard (v6.0.40): babak yang sudah ditutup pemain
// dicatat di memori sesi SAJA (bukan localStorage) — reload/login
// berikutnya overlay muncul lagi selama masih ada babak yang belum
// selesai/diklaim. Pola yang sama dengan overlay pemilu (Set sesi).
const dismissedChronicleOverlays = new Set();
// Jendela pengelompokan pesan beruntun (v5.7.5, Lane 10): pesan dari
// pengirim yang sama dalam 60 detik tampil sebagai satu giliran bicara
// (pola WhatsApp/Discord/Telegram — rujukan: ethora.com/blog/chat-app-ui-ux-design
// dan raft-design.botiverse.build/patterns/conversation).
const CHAT_GROUP_WINDOW_MS = 60000;

// Harga terbaik terakhir yang dilihat di papan pasar, per scope+komoditas
// (v6.0.15, Lane 2 — Price Flash / Tick Highlight): render pertama per
// komoditas tidak berkedip (belum ada pembanding); render berikutnya
// membandingkan harga baru dengan yang terakhir dilihat. Peta ini hidup
// selama sesi halaman (tidak disimpan — harga kemarin bukan pembanding
// yang jujur untuk "baru berubah").
const lastBestPrice = new Map();
// Mengembalikan HTML sel harga papan: harga polos, atau harga + panah
// ▲/▼ dan % perubahan dengan class price-up / price-down (kedip 0,6 dtk
// via CSS; panah aria-hidden — screen reader cukup membaca harganya).
// Teks Harga Terbaik di papan + pita pasar (bug #93): nilai API
// adalah USD acuan untuk scope lokal (emas untuk global) — tampilkan
// seperti harga lain di halaman pasar (money() di marketPage): lokal =
// mata uang daerah pemain, global = emas. Sebelumnya fmt() mentah →
// 0,01 USD tampil "0,01" di Pasar Lokal padahal penawaran termurahnya
// 183 KTRp (kasus cs-19: 112,35 RRp). Perbandingan naik/turun di
// boardPriceHtml/tickerItemHtml tetap memakai nilai mentah (rasio tidak
// berubah oleh konversi).
function marketBestText(scope, v) {
  if (v == null) return '—';
  return scope === 'global' ? fmt(v, 2) + ' emas' : (ME.regionCurrency ? fmtLocal(v, ME.regionCurrency) : fmtRp(v));
}
function boardPriceHtml(scope, c) {
  if (c.best == null) return '<span class="board-price">—</span>';
  const key = scope + ':' + c.id;
  const prev = lastBestPrice.get(key);
  lastBestPrice.set(key, c.best);
  if (prev == null || prev === c.best) return `<span class="board-price">${marketBestText(scope, c.best)}</span>`;
  const pct = Math.abs((c.best - prev) / prev * 100);
  const up = c.best > prev;
  return `<span class="board-price price-flash ${up ? 'price-up' : 'price-down'}">${marketBestText(scope, c.best)} <span class="price-delta" aria-hidden="true">${up ? '▲' : '▼'} ${fmt(pct, 1)}%</span></span>`;
}

// Harga terbaik terakhir yang dilihat pita berjalan pasar, per
// scope+komoditas (v7.0.32, Lane 2 — Market Ticker Tape): pita memakai
// peta sendiri supaya tidak mengganggu Price Flash di papan (keduanya
// membandingkan harga render ini dengan render sebelumnya, jadi arah
// panah pita selalu sama dengan arah kedip papan).
const lastTickerPrice = new Map();
function tickerItemHtml(scope, c) {
  if (c.best == null) return '';
  const key = scope + ':' + c.id;
  const prev = lastTickerPrice.get(key);
  lastTickerPrice.set(key, c.best);
  const delta = (prev == null || prev === c.best) ? ''
    : (() => { const pct = Math.abs((c.best - prev) / prev * 100); const up = c.best > prev;
      return ` <span class="ticker-delta ${up ? 'ticker-up' : 'ticker-down'}" aria-hidden="true">${up ? '▲' : '▼'} ${fmt(pct, 1)}%</span>`; })();
  return `<span class="ticker-item"><span class="ticker-name">${esc(c.name)}</span> <span class="ticker-price">${marketBestText(scope, c.best)}</span>${delta}</span>`;
}
// Pita harga berjalan di atas papan pasar: nama + harga terbaik tiap
// komoditas yang punya penawaran. Isi digandakan 2× supaya animasi CSS
// translateX(-50%) berputar mulus tanpa lompatan. aria-hidden — harga
// yang sama sudah tampil (dan terbaca screen reader) di papan pasar.
// Bila belum ada penawaran sama sekali, pita disembunyikan (tidak ada
// strip kosong).
function marketTickerHtml(scope, commodities) {
  const items = (commodities || []).map((c) => tickerItemHtml(scope, c)).filter(Boolean);
  if (!items.length) return '';
  const list = items.join('');
  return `<div class="ticker-tape" aria-hidden="true"><div class="ticker-track">${list}${list}</div></div>`;
}

// Avatar bulat: foto (data URL) bila ada, huruf awal nama bila tidak.
const avatarHtml = (avatar, username, size = 40) => avatar
  ? `<img src="${esc(avatar)}" class="avatar-img" style="width:${size}px;height:${size}px" alt="">`
  : `<span class="avatar-initial" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px">${esc((username || '?')[0].toUpperCase())}</span>`;

// Jam ganda XP (tiket #21, v3.1.0): 16:00–20:00 WIB shift memberi XP ×2.
// Server memakai aturan yang sama (isDoubleXpHour di src/game.js — jam UTC
// + 7); di sini dihitung dari zona Asia/Jakarta supaya chip tampil tepat
// walau jam perangkat pemain melenceng dari WIB.
function wibHourNow() {
  try {
    const h = Number(new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: 'numeric', hour12: false }).format(new Date()));
    return h === 24 ? 0 : h; // beberapa implementasi Intl menulis tengah malam sebagai 24
  } catch { return new Date().getHours(); }
}
function isDoubleXpNow() { const h = wibHourNow(); return h >= 16 && h < 20; }
function doubleXpChip() { return isDoubleXpNow() ? `<p class="small" style="color:#ffd700">🌇 <b>JAM GANDA XP ×2</b> — sekarang (16:00–20:00 WIB)! Shift apa pun memberi XP dua kali lipat.</p>` : ''; }

// Blok toggle kerja otomatis 24 jam (v4.5.0, Premium): tampil di panel
// PEKERJAANMU bila sudah bekerja. Non-Premium hanya melihat catatan
// bahwa fitur ini khusus Premium.
// v6.0.32 (mode brutal): pemilih mode Normal / 🔥 Brutal di bawah
// toggle. Brutal = runner otomatis meminum Minuman Energi dari
// inventaris saat energi < 100 supaya shift penuh tetap jalan (tidak
// pernah membeli otomatis; jeda kelelahan tetap berlaku).
function autoWorkBlock() {
  const aw = ME.autoWork || { active: false, until: 0, shifts: 0, paused: false, lastAt: 0, mode: 'normal', drinks: 0 };
  if (!ME.citizen.isPremium) return `<p class="muted small">🤖 Kerja otomatis 24 jam (jalan walau aplikasi ditutup) khusus Premium — shift berjalan otomatis di server selama 24 jam.</p>`;
  const mode = aw.mode || 'normal';
  const drinks = aw.drinks || 0;
  const stock = ME.citizen.energyDrinkQty ?? 0;
  const status = !aw.active ? 'Mati — nyalakan untuk kerja otomatis 24 jam.'
    : aw.paused ? `Aktif, DIJEDA — kelelahan ≥ 10.000, lanjut otomatis saat pulih di bawah 10.000. ${aw.shifts} shift otomatis sejauh ini.`
    : `Aktif${mode === 'brutal' ? ' · 🔥 Brutal' : ''} · sisa ${fmtRemaining(aw.until - Date.now())} · ${aw.shifts} shift otomatis · shift jalan tiap energi penuh (100).`;
  return `<div class="kv"><span class="k">🤖 Kerja otomatis 24 jam</span><span class="v">${aw.active ? (aw.paused ? 'DIJEDA' : 'AKTIF') : 'MATI'}</span></div>
  <p class="muted small">${status}</p>
  <div class="row" style="gap:6px">
    <button class="btn-sm ${mode === 'normal' ? 'btn-gold' : 'btn-ghost'}" id="btn-aw-normal" type="button">🙂 Normal</button>
    <button class="btn-sm ${mode === 'brutal' ? 'btn-gold' : 'btn-ghost'}" id="btn-aw-brutal" type="button">🔥 Brutal</button>
  </div>
  <p class="muted small">🔥 <b>Brutal:</b> runner otomatis meminum Minuman Energi dari inventarismu saat energi kurang dari 100, supaya shift penuh tetap jalan. Tidak pernah membeli otomatis — hanya memakai stokmu. Stok kalengmu: <b>×${stock}</b>${drinks ? ` · sudah diminum runner: ${drinks} kaleng` : ''}. Beli dari ADMIN — 0,10 emas/kaleng (di Inventaris), atau bikin di Pabrik dari Gandum Mentah.</p>
  <div class="row"><button class="btn-gold btn-sm" id="btn-autowork" type="button">${aw.active ? 'MATIKAN KERJA OTOMATIS' : 'NYALAKAN KERJA OTOMATIS (24 JAM)'}</button></div>`;
}

// Foto profil: tampil BESAR dengan aspek asli (tiket #11 LIO, v3.1.0) —
// bukan lingkaran kecil yang memotong foto. Avatar lama (kotak 256×256)
// tetap tampil normal sebagai kotak. Bila belum ada foto, inisial 144px.
// ---------- MODUL GAMBAR (pecah app.js, modul 1 — 2 Des 2026) ----------
// Pengolahan gambar (avatar/sampul/inline + rantai decode JPEG/HEIC) pindah
// ke public/js/image-tools.js — fungsi yang sama, tetap global (skrip
// klasik). toast() tetap di sini (dipakai 400+ tempat di file ini).

function toast(msg) {
  const t = $('#toast'); t.textContent = msg;
  t.classList.remove('toast-out'); // v8.0.56 (Lane 13): batalkan animasi keluar lama.
  t.hidden = false; clearTimeout(t._h); clearTimeout(t._h2);
  t._h = setTimeout(() => { t.classList.add('toast-out'); t._h2 = setTimeout(() => { t.hidden = true; t.classList.remove('toast-out'); }, 200); }, 3500);
}

// ---------- SUARA KETUKAN (Tahap 4) ----------
// Ketukan halus disintesis Web Audio API (tanpa file audio, tanpa
// dependensi). AudioContext dibuat malas saat interaksi pertama — browser
// melarang autoplay, jadi suara HANYA muncul dari ketukan pengguna. Bila
// Web Audio tidak tersedia, diam saja (jangan ganggu permainan).
// Preferensi tersimpan di localStorage ('parlementer_sound' = on/off).
const SOUND_KEY = 'parlementer_sound';
function soundEnabled() {
  try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
}
function setSoundEnabled(on) {
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* abaikan */ }
}

// ---------- NOTIFIKASI PUSH (v5.7.5, Web Push) ----------
// Aturan tampil kartu izin (perintah pemilik 28 Nov 2026 21:16 WIB):
//   - Kartu MUNCUL OTOMATIS di dashboard saat pemain pertama kali buka
//     game setelah fitur live — untuk SEMUA pemain (baru + lama, sistem
//     baru). Kriteria tampil: push didukung browser + izin browser belum
//     diputuskan/ditolak + belum langganan + belum mengetuk "NANTI" 3×
//     + "NANTI" terakhir sudah > 1 hari lalu.
//   - Prompt ASLI browser (Notification.requestPermission + subscribe)
//     HANYA dipanggil saat pemain mengetuk "AKTIFKAN NOTIFIKASI" — aturan
//     browser: prompt asli butuh gestur user, tidak boleh muncul otomatis
//     saat load. Kartu game-nya yang muncul otomatis; prompt browser-nya
//     menyusul setelah ketukan.
//   - "NANTI SAJA": tutup kartu; tampil lagi di login berikutnya setelah
//     1 hari. Setelah 3× NANTI, berhenti tampil otomatis (hanya via
//     Pengaturan). Keadaan tunda disimpan di localStorage per perangkat
//     (izin push memang per-browser) — bukan di server.
//   - Bila pemain MENOLAK di prompt browser (denied): kartu tidak pernah
//     tampil otomatis lagi; Pengaturan hanya menampilkan status + cara
//     mengaktifkan manual (ikon gembok di address bar → izin situs).
const PUSH_SNOOZE_KEY = 'parlementer_push_snooze';
const PUSH_SNOOZE_MAX = 3;
const PUSH_SNOOZE_MS = 24 * 60 * 60 * 1000;
function pushSupported() {
  return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
}
function getPushSnooze() {
  try { return JSON.parse(localStorage.getItem(PUSH_SNOOZE_KEY) || 'null') || { count: 0, lastAt: 0 }; }
  catch { return { count: 0, lastAt: 0 }; }
}
function setPushSnooze(s) {
  try { localStorage.setItem(PUSH_SNOOZE_KEY, JSON.stringify(s)); } catch { /* abaikan */ }
}
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
// Alur aktifkan (dipanggil HANYA dari ketukan tombol — prompt browser
// butuh gestur user). Mengembalikan {ok:true} atau {ok:false, reason}.
async function enablePushNotifications() {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  let status;
  try { status = await api('/api/push/status'); }
  catch (e) { return { ok: false, reason: 'error', message: e.message }; }
  if (!status.configured) return { ok: false, reason: 'not-configured' };
  if (status.subscribed) return { ok: true, already: true };
  let reg;
  try { reg = await navigator.serviceWorker.register('/sw.js'); }
  catch (e) { return { ok: false, reason: 'error', message: 'Gagal mendaftarkan service worker: ' + e.message }; }
  let permission = Notification.permission;
  if (permission === 'default') {
    try { permission = await Notification.requestPermission(); }
    catch (e) { return { ok: false, reason: 'error', message: e.message }; }
  }
  if (permission !== 'granted') return { ok: false, reason: permission === 'denied' ? 'denied' : 'dismissed' };
  let sub;
  try {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(status.vapidPublicKey) });
  } catch (e) { return { ok: false, reason: 'error', message: 'Gagal berlangganan push: ' + e.message }; }
  const subJson = typeof sub.toJSON === 'function' ? sub.toJSON() : sub;
  try { await post('/api/push/subscribe', { endpoint: subJson.endpoint, keys: subJson.keys }); }
  catch (e) { return { ok: false, reason: 'error', message: e.message }; }
  return { ok: true };
}
async function disablePushNotifications() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) { try { await sub.unsubscribe(); } catch { /* abaikan */ } }
  } catch { /* abaikan — tetap hapus di server */ }
  try { await post('/api/push/unsubscribe', {}); }
  catch (e) { return { ok: false, reason: 'error', message: e.message }; }
  return { ok: true };
}
// Kartu izin otomatis di dashboard (lihat aturan di atas). Dipanggil
// fire-and-forget setelah dashboard dirender; gagal diam-diam (jangan
// ganggu dashboard bila API/status bermasalah).
async function maybeShowPushCard() {
  const slot = document.querySelector('#push-card');
  if (!slot || !pushSupported()) return;
  if (Notification.permission === 'denied') return;
  const snooze = getPushSnooze();
  if (snooze.count >= PUSH_SNOOZE_MAX) return;
  if (snooze.lastAt && Date.now() - snooze.lastAt < PUSH_SNOOZE_MS) return;
  let status;
  try { status = await api('/api/push/status'); } catch { return; }
  if (!status.configured || status.subscribed) return;
  slot.innerHTML = `<div class="panel push-card">
    <div class="panel-head"><h3>🔔 NYALAKAN NOTIFIKASI</h3></div>
    <p class="muted small" style="margin:0 0 10px">Dapat kabar perang, pemilu, dan pengingat main — bahkan saat game ditutup. Kalau kamu offline 3 jam, game akan mengingatkanmu.</p>
    <div class="row"><button class="btn-gold" id="btn-push-enable" type="button">🔔 AKTIFKAN NOTIFIKASI</button>
    <button class="btn-ghost" id="btn-push-later" type="button">NANTI SAJA</button></div>
  </div>`;
  $('#btn-push-later').onclick = () => {
    const s = getPushSnooze();
    const next = (s.count || 0) + 1;
    setPushSnooze({ count: next, lastAt: Date.now() });
    slot.innerHTML = '';
    toast(next >= PUSH_SNOOZE_MAX
      ? 'Oke — kartu tidak akan muncul lagi. Notifikasi bisa diaktifkan di Pengaturan.'
      : 'Oke, diingatkan lagi besok.');
  };
  $('#btn-push-enable').onclick = async () => {
    const btn = $('#btn-push-enable');
    if (btn) btn.disabled = true;
    const res = await enablePushNotifications();
    if (res.ok) {
      slot.innerHTML = '';
      toast(res.already ? 'Notifikasi sudah aktif.' : 'Notifikasi aktif — kamu akan menerima kabar penting game.');
    } else if (res.reason === 'denied') {
      slot.innerHTML = '';
      toast('Notifikasi ditolak di browser. Aktifkan manual lewat ikon gembok di address bar bila berubah pikiran.');
    } else if (res.reason === 'not-configured') {
      toast('Notifikasi push belum diaktifkan di server.');
      if (btn) btn.disabled = false;
    } else if (res.reason === 'unsupported') {
      toast('Browser ini tidak mendukung notifikasi push. Kalau kamu buka game dari dalam aplikasi lain (TikTok/Discord/dll), buka di Chrome/Firefox terbaru lalu aktifkan lagi.');
      if (btn) btn.disabled = false;
    } else if (res.reason === 'dismissed') {
      if (btn) btn.disabled = false;
    } else {
      toast(res.message || 'Gagal mengaktifkan notifikasi.');
      if (btn) btn.disabled = false;
    }
  };
}
let __audioCtx = null;
function playTap() {
  if (!soundEnabled()) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    __audioCtx = __audioCtx || new AC();
    if (__audioCtx.state === 'suspended') void __audioCtx.resume();
    const t0 = __audioCtx.currentTime;
    const osc = __audioCtx.createOscillator();
    const gain = __audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1400, t0);
    osc.frequency.exponentialRampToValueAtTime(700, t0 + 0.06);
    gain.gain.setValueAtTime(0.06, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
    osc.connect(gain).connect(__audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.08);
  } catch { /* suara gagal: jangan ganggu permainan */ }
}
// Ketukan kedua — "thock" yang sedikit lebih rendah/dalam untuk tombol
// UTAMA/konfirmasi (BELI, KIRIM, SIMPAN, tombol emas). Ketukan halus di
// atas tetap dipakai untuk ketukan biasa. Sama-sama disintesis Web Audio
// (tanpa file audio, tanpa dependensi), hormat 'parlementer_sound', diam
// bila Web Audio tidak tersedia, volume dijaga pelan (≤0.08) agar tidak
// mengganggu. Nada: triangle 340→150 Hz + sub sine 130→70 Hz.
function playThock() {
  if (!soundEnabled()) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    __audioCtx = __audioCtx || new AC();
    if (__audioCtx.state === 'suspended') void __audioCtx.resume();
    const t0 = __audioCtx.currentTime;
    const osc = __audioCtx.createOscillator();
    const gain = __audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, t0);
    osc.frequency.exponentialRampToValueAtTime(150, t0 + 0.08);
    gain.gain.setValueAtTime(0.08, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    osc.connect(gain).connect(__audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.12);
    const sub = __audioCtx.createOscillator();
    const subGain = __audioCtx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130, t0);
    sub.frequency.exponentialRampToValueAtTime(70, t0 + 0.09);
    subGain.gain.setValueAtTime(0.05, t0);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.1);
    sub.connect(subGain).connect(__audioCtx.destination);
    sub.start(t0);
    sub.stop(t0 + 0.11);
  } catch { /* suara gagal: jangan ganggu permainan */ }
}

// ================= MUSIK (v5.7.5) =================
// Menu #/music: (1) lagu MP3 pemain sendiri — dipilih dari perangkatnya,
// disimpan sebagai blob di IndexedDB perangkat itu (TIDAK PERNAH diunggah
// ke server: tanpa biaya penyimpanan, tanpa risiko hak cipta lagu
// berlisensi); (2) lagu tren TikTok yang disediakan admin — daftar statis
// di kode (dengan tanggal kurasi), diputar lewat preview 30 detik legal
// dari iTunes Search API (gratis, tanpa kunci; bukan file penuh, bukan
// unduhan — streaming preview saja). Bila preview suatu lagu tidak
// ketemu, lagu itu tampil dengan tautan "Dengar di TikTok", bukan pemutar
// yang rusak.
// Kategori tren mengikuti permintaan pemain LIO (28 Nov 2026, via chat):
// "lagu DJ sama yang galau" + "lagunya admin yang sediain" → dua kelompok
// 🎧 DJ / Remix dan 💔 Galau, masing-masing 7 lagu.
// Pemutar PERSISTEN: satu elemen Audio dibuat sekali (di luar #page) —
// musik tidak berhenti saat pemain pindah halaman. Pemutaran HANYA dari
// ketukan pengguna (browser melarang autoplay bersuara sebelum interaksi).
// Satu antrean yang sama memutar MP3 pemain dan preview tren.
// Batas per lagu 50 MB (hindari IndexedDB membengkak).
// Fallback IndexedDB: bila tidak tersedia (mis. mode privat yang
// memblokirnya), lagu tersimpan di memori saja — bisa diputar selama sesi,
// hilang saat refresh, pemain diminta memilih ulang file-nya.
const MUSIC_MAX_BYTES = 50 * 1024 * 1024;
const MUSIC_ENABLED_KEY = 'parlementer_music';
const MUSIC_VOLUME_KEY = 'parlementer_music_volume';
const MUSIC_DB = 'parlementer_music';
const MUSIC_STORE = 'tracks';
const TRENDING_CURATED = '28 Nov 2026';
// Daftar tren: semua previewUrl diverifikasi HEAD 200 pada 28 Nov 2026
// (iTunes Search API, country=ID kecuali dicatat). Perbarui di batch
// berikut bila tren berganti — tanggal kurasi ikut diperbarui.
const TRENDING_MUSIC = [
  { id: 'dj', label: '🎧 DJ / Remix', tracks: [
    { title: 'Boom Clap', artist: 'Charli xcx', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/c4/c9/a6/c4c9a6d9-e2d4-74bb-44f8-2b59ba0d8625/mzaf_7854499606797496111.plus.aac.p.m4a' },
    { title: 'Stereo Love', artist: 'Edward Maya & Vika Jigulina', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/bd/08/02/bd0802a2-3fdb-c3d8-91fe-30f3d49a3f4f/mzaf_3422423638098444278.plus.aac.p.m4a' },
    { title: 'Gandeng Dua', artist: 'MasdanRimex', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/02/be/1b/02be1be4-27d9-adf9-9853-30dbc676c4de/mzaf_12421234258956905690.plus.aac.p.m4a' },
    { title: 'Negoro Angin', artist: 'Wahyu DTX', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/af/a5/d1/afa5d10b-6ea7-68d2-c25b-22691038a166/mzaf_5217840775684381563.plus.aac.p.m4a' },
    { title: 'Ramalama (Bang Bang)', artist: 'Róisín Murphy', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/92/5d/b5/925db500-e072-d26f-b3c2-26a7cf76c799/mzaf_1142569863162970932.plus.aac.p.m4a' },
    { title: 'Soda Pop', artist: 'Saja Boys', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/9c/77/47/9c77475f-bbd8-a691-d45e-b759a8a52912/mzaf_7746732510469093884.plus.aac.p.m4a' },
    { title: 'Golden', artist: 'HUNTR/X', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/4a/9d/a1/4a9da1c4-096f-8f45-4a3b-c883c45ca451/mzaf_3059921854949935161.plus.aac.p.m4a' },
  ]},
  { id: 'galau', label: '💔 Galau', tracks: [
    { title: 'Terbelah Jadi Dua', artist: 'Gloria Jessica & Ade Govinda', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/c8/48/b9/c848b9c4-25b4-8c80-9f43-23e855ad925f/mzaf_258376326209799772.plus.aac.p.m4a' },
    { title: 'Kok Masih Rindu?', artist: 'Mingse & Akbar Chalay', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/0a/70/3b/0a703b49-8790-7638-98ae-23dde5a628fc/mzaf_121778328052436634.plus.aac.p.m4a' },
    { title: 'Berbagi Rasa', artist: 'Alves DOs Santos', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/bf/43/9f/bf439f34-0c74-2128-988a-41e6433df54c/mzaf_3959741303121499523.plus.aac.p.m4a' },
    { title: 'Stop The Wedding!', artist: 'Ashe', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/f2/5b/f7/f25bf72b-3eaa-4f4e-76bd-00d5fd9ea2b9/mzaf_15368875546218592546.plus.aac.p.m4a' },
    { title: 'Teh Hijau', artist: 'Tulus', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/88/fe/74/88fe7468-da1c-ad60-2080-f88563e38040/mzaf_5665775858853510745.plus.aac.p.m4a' },
    { title: "Iqro'", artist: 'Raim Laode', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/33/94/07/3394075f-3def-721b-0d50-bdd91714e97e/mzaf_17153796042547154909.plus.aac.p.m4a' },
    { title: 'kota ini tak sama tanpamu', artist: 'Nadhif Basalamah', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/2b/d8/ae/2bd8ae14-f573-9cf6-6174-a97635ae4087/mzaf_760508910811340009.plus.aac.p.m4a' },
  ]},
];
function tiktokSearchUrl(title, artist) {
  return 'https://www.tiktok.com/search?q=' + encodeURIComponent(title + ' ' + artist);
}
function fmtMusicSize(n) {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}
function fmtDur(s) {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
}

// --- Penyimpanan lagu: sumber kebenaran sesi = Map di memori;
// IndexedDB hanya persistensi. Bila IndexedDB tidak ada (jsdom di tes,
// mode privat yang memblokirnya) → fallback memori.
const musicTracks = new Map(); // id -> {id,name,size,type,addedAt,blob}
let musicLoaded = false;
let musicIdbPromise = null;
function musicIdb() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (!musicIdbPromise) {
    musicIdbPromise = new Promise((res) => {
      let req;
      try { req = window.indexedDB.open(MUSIC_DB, 1); } catch { res(null); return; }
      req.onupgradeneeded = () => { try { req.result.createObjectStore(MUSIC_STORE, { keyPath: 'id' }); } catch {} };
      req.onsuccess = () => res(req.result);
      req.onerror = () => res(null);
    });
  }
  return musicIdbPromise;
}
async function musicInit() {
  if (musicLoaded) return;
  musicLoaded = true;
  const db = await musicIdb();
  if (!db) return; // fallback memori
  try {
    const rows = await new Promise((res, rej) => {
      const tx = db.transaction(MUSIC_STORE, 'readonly');
      const req = tx.objectStore(MUSIC_STORE).getAll();
      req.onsuccess = () => res(req.result || []);
      req.onerror = () => rej(req.error);
    });
    for (const r of rows) if (r && r.id) musicTracks.set(r.id, r);
    if (location.hash === '#/music') renderMusicList();
  } catch { /* IndexedDB gagal baca: jalan dengan memori */ }
}
async function musicStorePut(rec) {
  musicTracks.set(rec.id, rec);
  const db = await musicIdb();
  if (!db) return;
  try {
    await new Promise((res, rej) => {
      const tx = db.transaction(MUSIC_STORE, 'readwrite');
      const req = tx.objectStore(MUSIC_STORE).put(rec);
      req.onsuccess = () => res();
      req.onerror = () => rej(req.error);
    });
  } catch { /* persistensi gagal: lagu tetap ada di memori sesi ini */ }
}
async function musicStoreDel(id) {
  musicTracks.delete(id);
  const db = await musicIdb();
  if (!db) return;
  try {
    await new Promise((res, rej) => {
      const tx = db.transaction(MUSIC_STORE, 'readwrite');
      const req = tx.objectStore(MUSIC_STORE).delete(id);
      req.onsuccess = () => res();
      req.onerror = () => rej(req.error);
    });
  } catch { /* abaikan */ }
}

// --- Preferensi ---
function musicEnabled() {
  try { return localStorage.getItem(MUSIC_ENABLED_KEY) !== 'off'; } catch { return true; }
}
function setMusicEnabled(on) {
  try { localStorage.setItem(MUSIC_ENABLED_KEY, on ? 'on' : 'off'); } catch {}
  if (!on) musicPause();
}

// ---------- MODE HEMAT (performa ringan, 1 Des 2026) ----------
// Mematikan backdrop-filter + animasi dekoratif berulang (CSS: class
// `hemat` di <html>, lihat akhir style.css) — kemenangan terbesar yang
// tersisa untuk HP low-end setelah blur dikurangi (v7.0.41) dan LIO
// bilang "sama aja". Manual: toggle di Pengaturan (localStorage
// 'parlementer_hemat' = '1' paksa nyala / '0' paksa mati). Otomatis:
// (a) hemat-data aktif (navigator.connection.saveData) — pemain itu
// SUDAH memilih ringan, jadi mode hemat menyala sendiri dan TIDAK bisa
// dimatikan manual; (b) sejak v7.0.81, pemain BARU (belum ada pilihan
// manual tersimpan) — keputusan pemilik 3 Des 18:07: default NYALA,
// termasuk HP; (c) perluasan pemilik 3 Des 18:09: pemain LAMA yang dulu
// menyimpan '0' (mati) JUGA ikut NYALA — pilihan '0' lama diabaikan
// SEKALI lewat migrasi di bawah (diubah jadi '1' saat pertama kali
// membuka v7.0.81); sesudah migrasi, toggle Pengaturan berlaku normal
// dan pilihan pemain yang baru selalu dihormati. Aturan desktop lebar
// >1024px (v7.0.58, keputusan pemilik 2 Des 00:03 — profiler PC:
// scroll ~2,7 fps vs 60 fps mode hemat) kini tercakup default ini.
const HEMAT_KEY = 'parlementer_hemat';
// Penanda migrasi satu-kali v7.0.81 (localStorage): bila sudah ada,
// '0' yang tersimpan adalah pilihan pemain SESUDAH migrasi dan
// dihormati penuh.
const HEMAT_MIGRATED_KEY = 'parlementer_hemat_migrated_7081';
function migrateHematOnce() {
  // v7.0.81 (perintah pemilik 3 Des 18:09): '0' lama → '1' SEKALI.
  // Tanpa penanda ini, '0' lama akan menyala-matikan hemat di tiap
  // load berikutnya; dengan menimpa tersimpan jadi '1', pemain lama
  // mendarat NYALA dan TETAP nyala sampai ia sendiri mematikan lewat
  // toggle — pilihan baru itu lalu tersimpan sebagai '0' dan dihormati.
  try {
    if (localStorage.getItem(HEMAT_MIGRATED_KEY) !== null) return;
    localStorage.setItem(HEMAT_MIGRATED_KEY, '1');
    if (localStorage.getItem(HEMAT_KEY) === '0') localStorage.setItem(HEMAT_KEY, '1');
  } catch { /* abaikan */ }
}
function hematAuto() {
  try {
    const c = navigator.connection;
    if (c && c.saveData === true) return true;
  } catch { /* abaikan */ }
  // Default NYALA (v7.0.81): pemain baru tanpa pilihan tersimpan
  // mendapat mode hemat — HP, tablet, maupun desktop.
  return true;
}
function hematManual() {
  // Tri-state: true = paksa nyala, false = paksa mati (mengalahkan
  // default nyala v7.0.81), null = tidak ada pilihan → ikut default.
  try { const v = localStorage.getItem(HEMAT_KEY); return v === '1' ? true : v === '0' ? false : null; } catch { return null; }
}
function hematEnabled() {
  // Migrasi satu-kali dulu (v7.0.81): '0' lama → '1' sekali.
  migrateHematOnce();
  // hemat-data selalu menang; selain itu manual mengalahkan default
  // (default = nyala bila belum ada pilihan tersimpan, v7.0.81).
  try { const c = navigator.connection; if (c && c.saveData === true) return true; } catch { /* abaikan */ }
  const m = hematManual();
  return m !== null ? m : hematAuto();
}
function setHematManual(on) {
  try { localStorage.setItem(HEMAT_KEY, on ? '1' : '0'); } catch { /* abaikan */ }
}
function applyHemat() {
  try { document.documentElement.classList.toggle('hemat', hematEnabled()); } catch { /* abaikan */ }
}
function musicVolume() {
  try {
    const v = parseFloat(localStorage.getItem(MUSIC_VOLUME_KEY));
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7;
  } catch { return 0.7; }
}
function setMusicVolume(v) {
  v = Math.min(1, Math.max(0, Number(v) || 0));
  try { localStorage.setItem(MUSIC_VOLUME_KEY, String(v)); } catch {}
  if (MUSIC.audio) MUSIC.audio.volume = v;
  const slider = $('#music-volume');
  if (slider) slider.value = String(v);
}

// --- Antrean + pemutar (satu elemen Audio, dibuat sekali, di luar #page) ---
const MUSIC = { audio: null, index: -1, playing: false };
const musicUrls = new Map(); // id lagu user -> object URL (dibuat malas)
function musicTrendTracks() {
  const out = [];
  for (const g of TRENDING_MUSIC) for (const t of g.tracks) out.push({ kind: 'trend', id: 't:' + g.id + ':' + t.title, title: t.title, artist: t.artist, preview: t.preview, group: g.label });
  return out;
}
function musicQueue() {
  const user = [...musicTracks.values()].sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))
    .map((t) => ({ kind: 'user', id: t.id, title: t.name, artist: 'MP3 kamu', size: t.size }));
  return [...user, ...musicTrendTracks()];
}
function musicCurrent() {
  const q = musicQueue();
  return (MUSIC.index >= 0 && MUSIC.index < q.length) ? q[MUSIC.index] : null;
}
function musicAudio() {
  if (MUSIC.audio) return MUSIC.audio;
  const a = new Audio();
  a.volume = musicVolume();
  a.preload = 'auto';
  a.addEventListener('ended', () => musicNext(true));
  a.addEventListener('error', () => {
    const cur = musicCurrent();
    if (cur) toast(`Tidak bisa memutar “${cur.title}” — coba lagu lain.`);
    musicNext(true);
  });
  a.addEventListener('timeupdate', musicTickUI);
  a.addEventListener('play', () => { MUSIC.playing = true; renderMusicMini(); renderMusicNowPlaying(); renderMusicList(); });
  a.addEventListener('pause', () => { MUSIC.playing = false; renderMusicMini(); renderMusicNowPlaying(); renderMusicList(); });
  MUSIC.audio = a;
  return a;
}
function musicUserSrc(id) {
  if (musicUrls.has(id)) return musicUrls.get(id);
  const rec = musicTracks.get(id);
  if (!rec || !rec.blob) return '';
  let url = '';
  try { url = URL.createObjectURL(rec.blob); } catch { url = ''; }
  if (url) musicUrls.set(id, url);
  return url;
}
function musicPlayAt(i) {
  const q = musicQueue();
  if (i < 0 || i >= q.length) return false;
  if (!musicEnabled()) { toast('Musik latar dimatikan di Pengaturan — nyalakan dulu.'); return false; }
  const item = q[i];
  const src = item.kind === 'user' ? musicUserSrc(item.id) : item.preview;
  if (!src) { toast('Lagu ini belum bisa diputar — pilih ulang filenya di halaman Musik.'); return false; }
  MUSIC.index = i;
  const a = musicAudio();
  if (a.src !== src) a.src = src;
  const p = a.play();
  if (p && p.catch) p.catch(() => { /* autoplay diblokir: pengguna harus mengetuk play */ });
  renderMusicMini(); renderMusicNowPlaying(); renderMusicList();
  return true;
}
function musicPlayTrack(kind, id) {
  const q = musicQueue();
  const i = q.findIndex((t) => t.kind === kind && t.id === id);
  if (i < 0) return false;
  if (i === MUSIC.index && MUSIC.playing) { musicPause(); return true; }
  return musicPlayAt(i);
}
function musicToggle() {
  if (MUSIC.playing) musicPause();
  else if (MUSIC.index >= 0) musicPlayAt(MUSIC.index);
  else musicPlayAt(0);
}
function musicPause() {
  if (MUSIC.audio) MUSIC.audio.pause();
  MUSIC.playing = false;
  renderMusicMini(); renderMusicNowPlaying(); renderMusicList();
}
function musicNext(auto) {
  const q = musicQueue();
  if (MUSIC.index + 1 < q.length) musicPlayAt(MUSIC.index + 1);
  else {
    if (MUSIC.audio) MUSIC.audio.pause();
    MUSIC.playing = false;
    renderMusicMini(); renderMusicNowPlaying(); renderMusicList();
  }
}
function musicPrev() {
  if (MUSIC.audio && MUSIC.audio.currentTime > 3) { MUSIC.audio.currentTime = 0; return; }
  if (MUSIC.index > 0) musicPlayAt(MUSIC.index - 1);
}
function musicSeek(frac) {
  const a = MUSIC.audio;
  if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return;
  a.currentTime = Math.min(1, Math.max(0, frac)) * a.duration;
  musicTickUI();
}

// --- Validasi file: ukuran dulu, lalu coba decode lewat elemen Audio
// (browser yang memutuskan — TANPA gerbang tipe/ekstensi, mengikuti
// pelajaran upload foto v4.6.0: picker Android sering memberi type kosong).
function musicCanDecode(file) {
  return new Promise((res) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; res(ok); } };
    try {
      const a = new Audio();
      let url = '';
      try { url = URL.createObjectURL(file); } catch { finish(false); return; }
      const to = setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} finish(false); }, 5000);
      a.addEventListener('loadedmetadata', () => { clearTimeout(to); try { URL.revokeObjectURL(url); } catch {} finish(true); });
      a.addEventListener('error', () => { clearTimeout(to); try { URL.revokeObjectURL(url); } catch {} finish(false); });
      a.preload = 'metadata';
      a.src = url;
    } catch { finish(false); }
  });
}
async function musicAddFiles(fileList) {
  const files = [...(fileList || [])];
  let added = 0;
  const rejected = [];
  for (const f of files) {
    if (f.size > MUSIC_MAX_BYTES) { rejected.push(`${f.name}: terlalu besar (${fmtMusicSize(f.size)} — maks ${MUSIC_MAX_BYTES / 1024 / 1024} MB)`); continue; }
    const ok = await musicCanDecode(f);
    if (!ok) { rejected.push(`${f.name}: bukan audio yang bisa diputar — pakai MP3/WAV/OGG/M4A`); continue; }
    const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    await musicStorePut({ id, name: (f.name || 'Lagu tanpa judul').replace(/\.[^.]+$/, ''), size: f.size, type: f.type || 'audio/mpeg', addedAt: Date.now(), blob: f });
    added++;
  }
  if (added) toast(added + ' lagu ditambahkan ke playlist-mu.');
  if (rejected.length) toast('Tidak bisa ditambahkan: ' + rejected.join(' · '));
  renderMusicList(); renderMusicMini();
  return { added, rejected };
}
async function musicDelete(id) {
  const cur = musicCurrent();
  if (cur && cur.kind === 'user' && cur.id === id) {
    if (MUSIC.audio) MUSIC.audio.pause();
    MUSIC.playing = false;
    MUSIC.index = -1;
  }
  const url = musicUrls.get(id);
  if (url) { try { URL.revokeObjectURL(url); } catch {} musicUrls.delete(id); }
  await musicStoreDel(id);
  toast('Lagu dihapus dari playlist-mu.');
  renderMusicList(); renderMusicMini(); renderMusicNowPlaying();
}

// --- UI: mini-player + halaman ---
function musicTickUI() {
  const a = MUSIC.audio;
  if (!a) return;
  const pct = (Number.isFinite(a.duration) && a.duration > 0) ? (a.currentTime / a.duration) * 100 : 0;
  const bar = $('#music-progress-fill');
  if (bar) bar.style.width = pct + '%';
  const cur = $('#music-time-cur');
  if (cur) cur.textContent = fmtDur(a.currentTime);
  const dur = $('#music-time-dur');
  if (dur) dur.textContent = fmtDur(a.duration);
  const mini = $('#music-mini-fill');
  if (mini) mini.style.width = pct + '%';
}
function renderMusicMini() {
  const el = $('#music-mini');
  if (!el) return;
  const cur = musicCurrent();
  if (!cur || !MUSIC.audio) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<button class="music-mini-btn" id="music-mini-toggle" type="button" aria-label="${MUSIC.playing ? 'Jeda' : 'Putar'}">${MUSIC.playing ? '⏸' : '▶'}</button>
    <span class="music-mini-title" data-goto="#/music">${esc(cur.title)} <span class="music-badge">${cur.kind === 'user' ? 'MP3 kamu' : 'Preview 30 dtk'}</span></span>
    <button class="music-mini-btn" id="music-mini-next" type="button" aria-label="Lagu berikutnya">⏭</button>
    <button class="music-mini-btn" id="music-mini-close" type="button" aria-label="Berhenti">✕</button>
    <span class="music-mini-progress"><span id="music-mini-fill"></span></span>`;
  $('#music-mini-toggle').onclick = () => musicToggle();
  $('#music-mini-next').onclick = () => musicNext(false);
  $('#music-mini-close').onclick = () => {
    if (MUSIC.audio) MUSIC.audio.pause();
    MUSIC.playing = false;
    MUSIC.index = -1;
    renderMusicMini(); renderMusicNowPlaying(); renderMusicList();
  };
  musicTickUI();
}
function renderMusicNowPlaying() {
  const box = $('#music-now');
  if (!box) return;
  const cur = musicCurrent();
  if (!cur) { box.innerHTML = '<p class="muted">Belum ada lagu yang diputar. Pilih lagu dari playlist-mu atau lagu tren di bawah.</p>'; return; }
  box.innerHTML = `<div class="music-now-title">${esc(cur.title)}</div>
    <div class="muted small">${esc(cur.artist)} · ${cur.kind === 'user' ? 'MP3 kamu' : 'Preview 30 dtk'}</div>
    <div class="music-progress" id="music-progress"><span id="music-progress-fill"></span></div>
    <div class="music-times"><span id="music-time-cur">0:00</span><span id="music-time-dur">0:00</span></div>
    <div class="row" style="margin-top:10px">
      <button class="btn-ghost" id="music-prev" type="button">⏮ Sebelumnya</button>
      <button class="btn-gold" id="music-toggle" type="button">${MUSIC.playing ? '⏸ Jeda' : '▶ Putar'}</button>
      <button class="btn-ghost" id="music-next" type="button">Berikutnya ⏭</button>
    </div>
    <div class="music-vol"><label>🔊 Volume <input type="range" id="music-volume" min="0" max="1" step="0.05" value="${musicVolume()}"></label></div>`;
  $('#music-prev').onclick = () => musicPrev();
  $('#music-toggle').onclick = () => musicToggle();
  $('#music-next').onclick = () => musicNext(false);
  $('#music-volume').oninput = (e) => setMusicVolume(e.target.value);
  const prog = $('#music-progress');
  prog.onclick = (e) => {
    const r = prog.getBoundingClientRect();
    if (r.width > 0) musicSeek((e.clientX - r.left) / r.width);
  };
  musicTickUI();
}
function renderMusicList() {
  const box = $('#music-user-list');
  if (!box) return;
  const tracks = [...musicTracks.values()].sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  if (!tracks.length) {
    box.innerHTML = '<p class="muted">Belum ada lagu. Ketuk “+ Tambah MP3” dan pilih file MP3/WAV/OGG/M4A dari perangkatmu (maks 50 MB per lagu). Lagu tersimpan di perangkat ini saja.</p>';
    return;
  }
  box.innerHTML = tracks.map((t) => {
    const isCur = MUSIC.index >= 0 && musicCurrent()?.kind === 'user' && musicCurrent().id === t.id;
    return `<div class="music-row${isCur && MUSIC.playing ? ' music-playing' : ''}">
      <button class="btn-ghost btn-sm" data-music-kind="user" data-music-id="${esc(t.id)}" type="button">${isCur && MUSIC.playing ? '⏸' : '▶'}</button>
      <span class="music-row-title">${esc(t.name)} <span class="music-badge">MP3 kamu</span></span>
      <span class="muted small">${fmtMusicSize(t.size)}</span>
      <button class="btn-ghost btn-sm" data-music-del="${esc(t.id)}" type="button" aria-label="Hapus lagu">🗑</button>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-music-kind]').forEach((b) => { b.onclick = () => musicPlayTrack(b.dataset.musicKind, b.dataset.musicId); });
  box.querySelectorAll('[data-music-del]').forEach((b) => { b.onclick = () => musicDelete(b.dataset.musicDel); });
}
function musicTrendHtml() {
  return TRENDING_MUSIC.map((g) => `
    <h4 style="margin:14px 0 8px">${esc(g.label)}</h4>
    ${g.tracks.map((t) => {
      const id = 't:' + g.id + ':' + t.title;
      const isCur = MUSIC.index >= 0 && musicCurrent()?.kind === 'trend' && musicCurrent().id === id;
      return `<div class="music-row${isCur && MUSIC.playing ? ' music-playing' : ''}">
        <button class="btn-ghost btn-sm" data-music-kind="trend" data-music-id="${esc(id)}" type="button">${isCur && MUSIC.playing ? '⏸' : '▶'}</button>
        <span class="music-row-title">${esc(t.title)} — ${esc(t.artist)} <span class="music-badge">Preview 30 dtk</span></span>
        <a class="btn-ghost btn-sm" href="${tiktokSearchUrl(t.title, t.artist)}" target="_blank" rel="noopener">TikTok ↗</a>
      </div>`;
    }).join('')}`).join('');
}

// Navigasi tanpa inline onclick: CSP Tahap 2 (script-src 'self') memblokir
// SEMUA handler inline, sehingga 50 tombol navigasi (TULIS ARTIKEL, Buka
// Parlemen, kartu artikel, dsb.) mati di browser sungguhan — klik tidak
// berbuat apa-apa. Semua navigasi memakai data-goto="#/..." dan didelegasikan
// di sini (berlaku juga untuk konten yang dirender belakangan).
document.addEventListener('click', (e) => {
  const go = e.target?.closest?.('[data-goto]');
  if (go) { location.hash = go.dataset.goto; return; }
  // Panduan Panah Kronik (v7.0.15): tombol "Selesaikan Kronikmu" di overlay
  // Kronik, kartu Kronik, dan halaman #/chronicle memulai panduan.
  const kg = e.target?.closest?.('[data-kronik-guide]');
  if (kg) { startKronikGuide(); return; }
  // COBA LAGI (v5.7.17 — halaman gagal load): muat ulang datanya lewat
  // route() lagi, TANPA reload halaman penuh (sesi/state tetap utuh).
  if (e.target?.closest?.('[data-retry]')) { route(); return; }
  if (e.target?.closest?.('[data-reload]')) location.reload();
  // v7.0.19 (fix onboarding): tombol ✕ di kartu "Mulai di Sini" —
  // sembunyikan kartu untuk pemain ini (persisten via localStorage, pola
  // flag Kronik); route() merender ulang dashboard tanpa kartu.
  const sc = e.target?.closest?.('[data-starter-close]');
  if (sc) {
    try { localStorage.setItem('parlementer_starter_hide', '1'); } catch { /* abaikan */ }
    toast(t('dash.starter.closed'));
    route();
    return;
  }
});
// Tiap ketukan pada elemen interaktif membunyikan tap — tombol utama /
// konfirmasi (emas, BELI, submit form) memakai thock yang lebih dalam.
document.addEventListener('pointerdown', (e) => {
  const el = e.target?.closest?.('button, a, input, select, textarea, [role="button"], .nav-item');
  if (!el) return;
  if (el.closest('.btn-gold, .btn-buy, [data-buy], button[type="submit"]')) playThock();
  else playTap();
});

// Timeout + retry untuk SEMUA panggilan API (v5.7.17 — halaman macet di
// skeleton selamanya): request yang menggantung (server restart saat
// auto-pull, jaringan putus sesaat) dulu tidak pernah selesai karena
// fetch tanpa timeout tidak pernah reject. Sekarang tiap percobaan
// dibatasi 10 detik (AbortController), lalu dicoba ulang otomatis 2x
// (jeda 1 dtk → 3 dtk) untuk GET — POST TIDAK di-retry otomatis (bahaya
// double-submit: beli 2x, klaim 2x) kecuali pemanggil mengizinkan eksplisit
// lewat opts.retry === true (untuk POST idempoten seperti tandai-baca).
// Tes DOM bisa mempercepat waktu lewat window.__API_TIMEOUT_MS__ dan
// window.__API_RETRY_DELAYS_MS__ (hanya dipakai tes — di produksi
// default di bawah yang berlaku).
const API_TIMEOUT_MS = 10000;
const API_MAX_RETRIES = 2;
const API_RETRY_DELAYS_MS = [1000, 3000];
const apiTimeoutMs = () => (typeof window !== 'undefined' && window.__API_TIMEOUT_MS__) || API_TIMEOUT_MS;
const apiRetryDelays = () => (typeof window !== 'undefined' && window.__API_RETRY_DELAYS_MS__) || API_RETRY_DELAYS_MS;
const apiSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, opts = {}) {
  const { timeoutMs, retry: retryOpt, headers: extraHeaders, ...fetchOpts } = opts;
  const method = String(fetchOpts.method || 'GET').toUpperCase();
  // Retry hanya untuk request aman (GET) — atau POST idempoten yang
  // pemanggilnya izinkan eksplisit. 4xx tidak di-retry (kesalahan klien);
  // 5xx/429/408 + timeout + putus jaringan di-retry.
  const retriable = method === 'GET' || retryOpt === true;
  const delays = apiRetryDelays();
  const ms = timeoutMs || apiTimeoutMs();
  let lastErr = null;
  for (let attempt = 0; attempt <= API_MAX_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    let res;
    try {
      try {
        res = await fetch(path, {
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
          ...fetchOpts,
          signal: ctrl.signal,
          body: fetchOpts.body ? JSON.stringify(fetchOpts.body) : undefined,
        });
      } catch (e) {
        // Sinyal AbortController ditolak fetch lintas-realm — harness
        // jsdom mengganti window.fetch dengan fetch Node, yang hanya
        // menerima AbortSignal Node ("Expected signal ... to be an
        // instance of AbortSignal"). Di browser sungguhan tidak pernah
        // terjadi (sinyal dan fetch satu realm). Ulangi percobaan ini
        // tanpa sinyal; timeout tetap dijaga timer di atas untuk fetch
        // yang menerima sinyal, dan percobaan tanpa sinyal hanya dipakai
        // di lingkungan tes (server lokal, tidak menggantung).
        if (e && e.name === 'TypeError' && /signal/i.test(e.message || '')) {
          res = await fetch(path, {
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
            ...fetchOpts,
            body: fetchOpts.body ? JSON.stringify(fetchOpts.body) : undefined,
          });
        } else throw e;
      }
    } catch (e) {
      clearTimeout(timer);
      // Abort = timeout habis (server tidak menjawab sama sekali).
      lastErr = e && e.name === 'AbortError'
        ? new Error(`Koneksi lambat — server tidak menjawab dalam ${Math.round(ms / 1000)} detik.`)
        : e;
      // URL tidak valid (mis. path relatif + fetch Node di jsdom:
      // "Failed to parse URL") adalah kesalahan deterministik — retry
      // tidak akan pernah berhasil, jadi lempar langsung tanpa jeda.
      // Tanpa ini, boot() di tes jsdom tertunda 1 dtk + 3 dtk (modal-dom
      // gagal 2 cek boot) padahal di browser sungguhan path relatif
      // selalu valid dan jalur ini tidak pernah terpicu.
      if (e && e.name === 'TypeError' && /parse URL|invalid URL/i.test(e.message || '')) throw lastErr;
      if (!retriable || attempt >= API_MAX_RETRIES) throw lastErr;
      await apiSleep(delays[attempt] || 3000);
      continue;
    }
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error || 'Terjadi kesalahan.';
      if ((res.status >= 500 || res.status === 429 || res.status === 408) && retriable && attempt < API_MAX_RETRIES) {
        lastErr = new Error(msg);
        await apiSleep(delays[attempt] || 3000);
        continue;
      }
      throw new Error(msg);
    }
    return data;
  }
  throw lastErr || new Error('Terjadi kesalahan.');
}
const post = (path, body = {}) => api(path, { method: 'POST', body });
const patch = (path, body = {}) => api(path, { method: 'PATCH', body });

// ---------- AUTH ----------
function hideLoading() {
  const l = $('#loading-screen');
  if (l) l.hidden = true;
}

async function boot() {
  // i18n (v6.0.38 fase 1): terapkan bahasa tersimpan SEBELUM render pertama.
  try { applyI18n(); } catch { /* abaikan */ }
  // Mode hemat (performa ringan): pasang class `hemat` di <html> SEBELUM
  // render pertama, supaya HP low-end tidak sempat melukis kaca + animasi.
  try { applyHemat(); } catch { /* abaikan */ }
  try {
    const me = await api('/api/auth/me');
    if (me.citizen) { showApp(); return; }
  } catch { /* belum login */ }
  showAuth();
  // Pengunjung anonim (tanpa sesi) bukan pemain Premium — tag iklan
  // dimuat seperti dulu (v6.0.10: maybeLoadMonetag memutuskan sendiri).
  maybeLoadMonetag();
}

// i18n (v6.0.38 fase 1): render ulang tampilan aktif saat bahasa diganti
// (dipanggil setLang di i18n.js) — tanpa reload penuh.
function rerenderForLang() {
  try { applyI18n(); } catch { /* abaikan */ }
  try { buildNav(); } catch { /* abaikan — belum login */ }
  try { renderHUD(); } catch { /* abaikan — belum login */ }
  if (!$('#app').hidden) { route(); return; }
  // Pre-login: angka dunia dimuat ulang supaya string dinamis ikut bahasa.
  api('/api/world').then((w) => { setVersion(w.version); renderLandingWorld(w); }).catch(() => {});
}

// Versi game (dari konstanta VERSION di src/game.js, dikirim /api/world +
// /api/me): tampil kecil di footer landing + drawer. Tanpa versi dari
// server, tampil "Parlementer" saja — jangan karang angka versi.
function setVersion(v) {
  if (!v) return;
  const label = 'Parlementer v' + v;
  const lv = $('#landing-version');
  if (lv) lv.textContent = label;
  const fv = $('#landing-footer-version');
  if (fv) fv.textContent = label;
  const dv = $('#drawer-version');
  if (dv) dv.textContent = label;
}

// Landing page: tampil untuk pengunjung belum login; form login/daftar
// muncul setelah ketuk CTA (atau langsung bila ?ref= ada).
function showLanding() {
  $('#landing-hero').hidden = false;
  const lp = $('#landing-page');
  if (lp) lp.hidden = false;
  $('#auth-card-wrap').hidden = true;
  $('#auth-view').classList.add('landing');
}
function showAuthForm(which) {
  $('#landing-hero').hidden = true;
  const lp = $('#landing-page');
  if (lp) lp.hidden = true;
  $('#auth-card-wrap').hidden = false;
  $('#auth-view').classList.remove('landing');
  switchAuthTab(which);
  prefillLoginForm();
}

// Landing v5.1.0: isi angka + kabar dunia LIVE dari /api/world (data nyata).
// Dipanggil sekali saat showAuth (publik, tanpa login). Bila API gagal,
// angka tetap "—" dan kabar menampilkan keadaan kosong yang jujur.
function renderLandingWorld(w) {
  if (!w) return;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('ls-population', fmt(w.population));
  set('ls-countries', fmt(w.countries));
  set('ls-regions-owned', fmt(w.regionsOwned));
  set('ls-regions-total', fmt(w.regions));
  set('ls-fronts', fmt(w.activeFronts));
  set('ls-tx', fmt(w.tx24h));
  // KEADAAN DUNIA (v6.0.37): hari, populasi, negara, wilayah, online, event.
  // Hanya agregat dunia — tanpa data pemain. Cap "Diperbarui" diatur oleh
  // refreshLandingWorld (bukan di sini) supaya gagal refresh tidak menimpa
  // cap terakhir yang berhasil.
  set('lw-day', fmt(w.day));
  set('lw-population', fmt(w.population));
  set('lw-countries', fmt(w.countries));
  set('lw-regions', fmt(w.regions));
  set('lw-online', fmt(w.onlineCount));
  set('lw-active-today', `${fmt(w.activeToday ?? 0)} aktif hari ini`);
  if (w.event) {
    set('lw-event', `${w.event.icon || '🌍'} ${w.event.name || ''}`.trim());
    set('lw-event-effect', w.event.effect || w.event.desc || '');
  }
  // Front live: perang aktif paling sengit, atau keadaan damai yang jujur.
  const body = document.getElementById('landing-front-body');
  const peace = document.getElementById('landing-front-peace');
  if (w.front) {
    if (body) body.hidden = false;
    if (peace) peace.hidden = true;
    set('lf-type', (w.front.type || 'PEMBERONTAKAN') === 'PEMBERONTAKAN' ? t('landing.front.type.rebellion') : w.front.type);
    const total = (w.front.scoreA || 0) + (w.front.scoreD || 0);
    const defPct = total > 0 ? Math.round((w.front.scoreD / total) * 100) : 50;
    set('lf-region', (w.front.region || '').toUpperCase());
    set('lf-attacker', w.front.attacker || '—');
    set('lf-defender', w.front.defender || '—');
    set('lf-score-a', fmt(w.front.scoreA));
    set('lf-score-d', fmt(w.front.scoreD));
    const bar = document.getElementById('lf-bar');
    if (bar) bar.style.width = (100 - defPct) + '%'; // bar merah = pangsa penyerang
    set('lf-note', defPct >= 50 ? t('landing.front.hold', { pct: defPct }) : t('landing.front.lead', { pct: 100 - defPct }));
    const endsMs = (w.front.endsAt || 0) - Date.now();
    set('lf-ends', endsMs > 0 ? t('landing.front.ends.in', { t: fmtCountdown(endsMs).toUpperCase() }) : t('landing.front.ends.soon'));
  } else {
    if (body) body.hidden = true;
    if (peace) peace.hidden = false;
  }
  // Kabar langsung: peristiwa nyata terbaru (maks 6).
  const list = document.getElementById('landing-feed-list');
  const empty = document.getElementById('landing-feed-empty');
  if (list) {
    list.innerHTML = (w.feed || []).map((f) => `<li><span class="landing-feed-icon">${esc(f.icon || '•')}</span><span class="landing-feed-text">${esc(f.text || '')}</span><span class="landing-feed-time">${ago(f.at)}</span></li>`).join('');
    if (empty) empty.hidden = (w.feed || []).length > 0;
  }
  // Jam kabar langsung (UTC, ala Parlementum).
  const clock = document.getElementById('landing-feed-clock');
  if (clock) { const d = new Date(); clock.textContent = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC'; }
  // Kutipan pilar: transaksi terakhir + jumlah perang (data nyata).
  if (w.lastTrade) set('landing-trade-quote', t('landing.front.trade.quote', { qty: fmt(w.lastTrade.qty), commodity: String(w.lastTrade.commodity || '').toUpperCase() }));
  set('landing-war-quote', (w.warsTotal || 0) > 0 ? t('landing.front.war.quote', { n: fmt(w.warsTotal) }) : t('landing.front.war.quote.none'));
}

// KEADAAN DUNIA landing (v6.0.37): refresh otomatis tiap 60 detik + saat tab
// kembali terlihat, supaya angka selalu mencerminkan dunia sekarang.
// Gagal fetch: JANGAN kosongkan seksi dan JANGAN sentuh CTA — data terakhir
// yang berhasil tetap tampil; bila belum pernah berhasil, tampilkan pesan
// jujur dan coba lagi di refresh berikutnya.
const LANDING_WORLD_INTERVAL_MS = 60 * 1000;
let landingWorldTimer = null;
let landingWorldLoaded = false;
let landingWorldLastAt = 0;
async function refreshLandingWorld() {
  const updated = document.getElementById('lw-updated');
  try {
    const w = await api('/api/world');
    setVersion(w.version);
    renderLandingWorld(w);
    landingWorldLoaded = true;
    landingWorldLastAt = Date.now();
    if (updated) updated.textContent = '● Diperbarui ' + wibTime() + ' WIB';
  } catch {
    if (updated) {
      updated.textContent = landingWorldLoaded
        ? '● Data terakhir ' + wibTime(landingWorldLastAt) + ' WIB — gagal memperbarui, coba lagi otomatis'
        : 'Data dunia tidak bisa dimuat saat ini — akan dicoba lagi otomatis.';
    }
  }
}
function onLandingWorldVisible() {
  if (document.visibilityState === 'visible' && !document.getElementById('auth-view')?.hidden) refreshLandingWorld();
}
function startLandingWorldRefresh() {
  stopLandingWorldRefresh();
  refreshLandingWorld();
  landingWorldTimer = setInterval(refreshLandingWorld, LANDING_WORLD_INTERVAL_MS);
  window.landingWorldTimer = landingWorldTimer; // tes: bisa dihentikan manual
  document.addEventListener('visibilitychange', onLandingWorldVisible);
}
function stopLandingWorldRefresh() {
  if (landingWorldTimer) { clearInterval(landingWorldTimer); landingWorldTimer = null; }
  if (window.landingWorldTimer) { window.landingWorldTimer = null; }
  document.removeEventListener('visibilitychange', onLandingWorldVisible);
}

function showAuth() {
  hideLoading();
  $('#app').hidden = true;
  $('#auth-view').hidden = false;
  $('#tab-login').onclick = () => switchAuthTab('login');
  $('#tab-register').onclick = () => switchAuthTab('register');
  // Ingat Login (v5.7.17): bila pemain mengganti email login ke alamat lain
  // (mis. perangkat dipakai bergantian), kosongkan kata sandi yang terisi
  // otomatis — jangan pasangkan kata sandi akun lama dengan email akun lain.
  // Pakai 'change' (saat fokus pindah), bukan 'input', supaya kata sandi
  // tidak terhapus di tengah pemain mengetik emailnya sendiri huruf per huruf.
  const loginEmailInput = $('#form-login input[name="email"]');
  if (loginEmailInput) loginEmailInput.addEventListener('change', () => {
    const saved = readRememberedLogin();
    const pw = $('#form-login input[name="password"]');
    if (saved && pw && loginEmailInput.value.trim() !== saved.email) pw.value = '';
  });
  $('#landing-register').onclick = () => showAuthForm('register');
  $('#landing-login').onclick = () => showAuthForm('login');
  // CTA seksi landing v5.1.0 (peta/front/penutup butuh login → buka daftar).
  const goRegister = () => showAuthForm('register');
  const goLogin = () => showAuthForm('login');
  const wire = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  wire('landing-world-btn', goRegister);
  wire('landing-front-all', goRegister);
  wire('landing-closing-register', goRegister);
  wire('landing-closing-login', goLogin);
  $('#auth-back').onclick = showLanding;
  // Pemilih bahasa pre-login (i18n v6.0.38): tombol di #lang-switch.
  $$('#lang-switch [data-lang]').forEach((b) => { b.onclick = () => setLang(b.dataset.lang); });
  // Versi game + KEADAAN DUNIA live untuk landing (endpoint publik, tanpa
  // login) — refresh tiap 60 detik + saat tab kembali terlihat (v6.0.37).
  startLandingWorldRefresh();
  // Link referral ?ref=CODE: isi otomatis field kode dan buka tab DAFTAR.
  const refParam = new URLSearchParams(location.search).get('ref');
  if (refParam) {
    const refInput = $('#form-register input[name="ref"]');
    if (refInput) refInput.value = refParam.trim().toUpperCase().slice(0, 8);
    showAuthForm('register');
  } else {
    showLanding();
  }
  $('#form-login').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const err = $('#login-error');
    err.hidden = true;
    try {
      const loginEmail = String(fd.get('email') || '').trim();
      const loginPassword = String(fd.get('password') || '');
      await post('/api/auth/login', { email: loginEmail, password: loginPassword, ...(typeof getDeviceInfo === 'function' ? getDeviceInfo() : {}) });
      // Ingat Login (v5.7.17): simpan HANYA bila login berhasil — jangan
      // simpan kata sandi yang salah.
      saveRememberedLogin(loginEmail, loginPassword);
      showApp();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; if (typeof shakeAuthCard === 'function') shakeAuthCard(); }
  };
  $('#form-register').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const err = $('#register-error');
    err.hidden = true;
    try {
      const regEmail = String(fd.get('email') || '').trim();
      const regPassword = String(fd.get('password') || '');
      await post('/api/auth/register', {
        email: regEmail, password: regPassword,
        username: String(fd.get('username') || '').trim(), ref: String(fd.get('ref') || '').trim() || undefined,
        admin_code: String(fd.get('admin_code') || '').trim() || undefined,
        ...(typeof getDeviceInfo === 'function' ? getDeviceInfo() : {}),
        ...(typeof getCaptchaFields === 'function' ? getCaptchaFields() : {}),
      });
      // Ingat Login (v5.7.17): akun baru langsung tersimpan seperti login.
      saveRememberedLogin(regEmail, regPassword);
      toast(t('auth.register.welcome'));
      // Konversi Google Ads (v5.3.0): 'Pendaftaran' (send_to
      // AW-18546219743/qsZPCIw7.8AdEN-1w4tF) HANYA saat registrasi baru
      // berhasil — login biasa tidak memanggil ini. BUKAN event 'sign_up'
      // polos: action-nya sudah dibuat pemilik dan punya label sendiri.
      firePendaftaranConversion();
      showApp();
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false; if (typeof shakeAuthCard === 'function') shakeAuthCard();
      // CAPTCHA sekali pakai: token yang baru dicoba sudah hangus di
      // server — minta gambar baru supaya percobaan berikut tidak memakai
      // token mati.
      if (typeof refreshCaptcha === 'function') refreshCaptcha();
    }
  };
  // Meter kekuatan kata sandi (v8.0.21, Lane 14 — modul password-meter.js):
  // saran langsung saat mengetik — TIDAK memblokir submit; server menolak
  // kata sandi umum sejak v8.0.58 (daftar src/common-passwords.js).
  if (typeof wirePasswordMeter === 'function') wirePasswordMeter(
    document.querySelector('#form-register input[name="password"]'),
    document.querySelector('#register-pw-meter'));
  // Lupa Password (v5.5.0): tanpa layanan email — pemain minta reset,
  // cek status persetujuan admin, lalu masuk sekali pakai.
  $('#link-forgot').onclick = () => switchAuthTab('forgot');
  $('#link-back-login').onclick = () => switchAuthTab('login');
  const forgotEmail = () => String(new FormData($('#form-forgot')).get('email') || '').trim();
  $('#form-forgot').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#forgot-error'); const info = $('#forgot-info');
    err.hidden = true; info.hidden = true;
    try {
      const d = await post('/api/auth/forgot-password', { email: forgotEmail(), note: String(new FormData($('#form-forgot')).get('note') || '').trim() || undefined });
      info.textContent = d.message || 'Permintaan dicatat.';
      info.hidden = false;
    } catch (ex) { err.textContent = ex.message; err.hidden = false; if (typeof shakeAuthCard === 'function') shakeAuthCard(); }
  };
  $('#btn-forgot-check').onclick = async () => {
    const err = $('#forgot-error'); const info = $('#forgot-info'); const btn = $('#btn-reset-login');
    err.hidden = true; info.hidden = true; btn.hidden = true;
    const email = forgotEmail();
    if (!email) { err.textContent = t('auth.forgot.empty.email'); err.hidden = false; if (typeof shakeAuthCard === 'function') shakeAuthCard(); return; }
    try {
      const d = await api('/api/auth/forgot-password/status?email=' + encodeURIComponent(email));
      if (d.approved) {
        info.textContent = t('auth.forgot.approved');
        info.hidden = false; btn.hidden = false;
      } else {
        info.textContent = t('auth.forgot.pending');
        info.hidden = false;
      }
    } catch (ex) { err.textContent = ex.message; err.hidden = false; if (typeof shakeAuthCard === 'function') shakeAuthCard(); }
  };
  $('#btn-reset-login').onclick = async () => {
    const err = $('#forgot-error');
    err.hidden = true;
    try {
      await post('/api/auth/reset-login', { email: forgotEmail() });
      await showApp();
      location.hash = '#/reset-password';
      route();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; if (typeof shakeAuthCard === 'function') shakeAuthCard(); }
  };
}

// ---------- INGAT LOGIN (v5.7.17) ----------
// Perintah pemilik (28 Nov 2026, setelah log out massal insiden brute-force):
// setelah pemain ke-log out, form login harus tetap menyimpan email +
// kata sandi lama, supaya login ulang tinggal satu ketukan.
// Lapisan 1 (aman, SUDAH ADA sejak dulu): form login adalah <form> sungguhan
// dengan autocomplete="email" + autocomplete="current-password" (lihat
// public/index.html) — password manager browser yang menyimpan + mengisi.
// Tapi prompt itu heuristik: login di sini SPA tanpa navigasi
// (onsubmit + fetch, lalu showApp()), dan banyak pemain ternyata tidak
// pernah menyimpannya (prompt tidak muncul / pernah ditolak) — buktinya,
// setelah log out massal, form mereka kosong.
// Lapisan 2 (deterministik, trade-off): email + kata sandi terakhir yang
// BERHASIL login/daftar disimpan di localStorage ('parlementer_last_login')
// dan diisi ulang ke form login setiap kali kartu auth tampil.
// ⚠️ TRADE-OFF KEAMANAN (baca sebelum mengubah): kata sandi tersimpan
// sebagai PLAINTEXT di localStorage — skrip apa pun yang berjalan di halaman
// ini bisa membacanya bila suatu hari ada celah XSS. Nilai ini TIDAK PERNAH
// dikirim ke server, TIDAK PERNAH dicatat di log, dan hanya dipakai untuk
// pre-fill form. Logout HANYA mencabut sesi server (cookie + token_version)
// dan TIDAK PERNAH menghapus nilai ini — itu justru tujuannya. Bila pemilik
// memutuskan risikonya tidak sepadan, hapus penyimpanan kata sandi di
// saveRememberedLogin() (biarkan hanya email yang tersimpan) dan password
// manager browser tetap jadi lapisan 1.
const REMEMBERED_LOGIN_KEY = 'parlementer_last_login';
function readRememberedLogin() {
  try {
    const raw = localStorage.getItem(REMEMBERED_LOGIN_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || typeof d.email !== 'string' || typeof d.password !== 'string') return null;
    return d;
  } catch { return null; }
}
function saveRememberedLogin(email, password) {
  try {
    if (!email || !password) return;
    localStorage.setItem(REMEMBERED_LOGIN_KEY, JSON.stringify({ email, password }));
  } catch { /* abaikan — penyimpanan tidak tersedia */ }
}
function prefillLoginForm() {
  try {
    const saved = readRememberedLogin();
    if (!saved) return;
    const loginForm = $('#form-login');
    if (loginForm) {
      const em = loginForm.querySelector('input[name="email"]');
      const pw = loginForm.querySelector('input[name="password"]');
      // Isi hanya kolom yang masih kosong — jangan timpa yang sudah diketik
      // pemain (mis. password manager browser sudah mengisi duluan).
      if (em && !em.value) em.value = saved.email;
      // Kata sandi hanya bila email yang tampil memang email tersimpan —
      // jangan pasangkan kata sandi akun lama dengan email akun lain.
      if (pw && !pw.value && em && em.value === saved.email) pw.value = saved.password;
    }
    // Form lupa password juga butuh email akun — isi dari yang tersimpan.
    const forgotForm = $('#form-forgot');
    if (forgotForm) {
      const fem = forgotForm.querySelector('input[name="email"]');
      if (fem && !fem.value) fem.value = saved.email;
    }
  } catch { /* abaikan */ }
}
function switchAuthTab(which) {
  $('#tab-login').classList.toggle('active', which === 'login');
  $('#tab-register').classList.toggle('active', which === 'register');
  $('#form-login').hidden = which !== 'login';
  $('#form-register').hidden = which !== 'register';
  $('#form-forgot').hidden = which !== 'forgot';
  // CAPTCHA gambar (bot defense bagian 2): tiap kali tab daftar dibuka,
  // minta tantangan baru (token sekali pakai, kedaluwarsa 5 menit).
  if (which === 'register' && typeof refreshCaptcha === 'function') refreshCaptcha();
}

async function logout() {
  await post('/api/auth/logout');
  location.hash = '';
  location.reload();
}

// Link Discord resmi game — dipakai di menu drawer (KOMUNITAS) dan panel
// komunitas dashboard. Selalu target _blank (tab baru), bukan di dalam game.
const DISCORD_URL = 'https://discord.gg/JN78FBpsGF';
// Link unduh aplikasi Android (APK) — file Google Drive publik milik bos
// (v7.0.50, tombol download): jangan diubah tanpa perintah bos.
const APK_DOWNLOAD_URL = 'https://drive.google.com/file/d/1701V_InagaA09fZdUft3ft5TBqBLeC4H/view?usp=drivesdk';

// ---------- SHELL ----------
// i18n (v6.0.38 fase 1): label menu disimpan sebagai KUNCI kamus
// (bukan teks) — buildNav() menerjemahkannya lewat t() tiap render,
// jadi ganti bahasa langsung mengubah drawer + bottom nav.
// ---------- IKON NAVIGASI (v7.0.1 re-design drawer) ----------
// Satu set ikon SVG bergaya sama (stroke 1.8, ujung bulat, viewBox 24)
// menggantikan emoji yang tampilannya beda-beda tiap HP dan campur-aduk
// (bahkan ada yang duplikat: 📋, 🏆, 🛡️, 💬 dipakai dua tempat) —
// referensi: Parlamentum Update 14 (book.parlamentum.org — "Medals and
// badges use proper icons ... instead of emoji", tombol emas kilau +
// satu bahasa desain) & Update 25 (satu palet + bingkai emas tenang),
// tren glassmorphism game mobile 2026 (ArtStation: panel kaca alpha
// 0.6–0.75, blur 12–20px, stroke 1px ~60% putih, gradasi amber hangat)
// dan best practice drawer 2026 (copyprogramming.com: ikon + label
// berpasangan, grup per prioritas, keadaan aktif yang jelas).
// Kunci dipakai NAV/BOTTOM_NAV (kolom ke-3) — label & rute tidak berubah.
const ICON_SVG_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICONS = {
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-3.2 4-4.6 7.5-4.6s6.3 1.4 7.5 4.6"/>',
  medal: '<circle cx="12" cy="14.5" r="4.6"/><path d="M8.9 10.2L7 4.5h4.2l.8 2 .8-2H17l-1.9 5.7"/><path d="M12 12.6l.55 1.15 1.25.15-.9.85.2 1.25-1.1-.6-1.1.6.2-1.25-.9-.85 1.25-.15z" fill="currentColor" stroke="none"/>',
  box: '<path d="M3.5 8l8.5-4 8.5 4v8l-8.5 4-8.5-4z"/><path d="M3.5 8l8.5 4 8.5-4M12 12v8"/>',
  truck: '<path d="M2.5 6.5h11V16h-11z"/><path d="M13.5 10h4l3 3.5V16h-7"/><circle cx="6.8" cy="17.8" r="1.8"/><circle cx="17" cy="17.8" r="1.8"/>',
  clipboard: '<rect x="6" y="4.5" width="12" height="16.5" rx="2"/><rect x="9" y="2.5" width="6" height="3.5" rx="1"/><path d="M9.5 13.5l2 2 3.5-4"/>',
  map: '<path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
  pin: '<path d="M12 21s-6.5-5.4-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.6 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>',
  country: '<path d="M12 3.5V7"/><path d="M12 4h4.5L14.8 5.5 16.5 7H12"/><path d="M5 21v-9l7-4.5L19 12v9"/><path d="M9.5 21v-5h5v5"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c-4.8 5-4.8 12 0 17M12 3.5c4.8 5 4.8 12 0 17"/>',
  chart: '<path d="M4 20h16"/><path d="M7 20v-6M12 20V9M17 20v-9"/>',
  users: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19.5c.8-3 2.9-4.5 5.5-4.5s4.7 1.5 5.5 4.5"/><circle cx="16.8" cy="9.5" r="2.5"/><path d="M15.6 15.3c2.5.2 4.2 1.6 4.9 4.2"/>',
  group: '<circle cx="12" cy="8" r="2.8"/><circle cx="6.5" cy="9.5" r="2.4"/><circle cx="17.5" cy="9.5" r="2.4"/><path d="M7.5 19c.6-2.4 2.3-3.8 4.5-3.8s3.9 1.4 4.5 3.8"/><path d="M2.6 18.6c.6-2.3 1.9-3.6 3.6-3.8M17.8 14.8c1.7.2 3 1.5 3.6 3.8"/>',
  store: '<path d="M4.5 9.5L5.5 4h13l1 5.5"/><path d="M4.5 9.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0"/><path d="M6 12v7.5h12V12"/><path d="M10 19.5v-5h4v5"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  briefcase: '<rect x="3.5" y="8" width="17" height="11.5" rx="2"/><path d="M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8"/><path d="M3.5 13h17"/>',
  factory: '<path d="M3.5 21V10l5.5 3.6V10l5.5 3.6V10l6 3.9V21H3.5z"/><path d="M6.5 17.5h2M11 17.5h2M15.5 17.5h2"/>',
  receipt: '<path d="M6 3.5h12V21l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z"/><path d="M9.5 8h5M9.5 11.5h5M9.5 15h3"/>',
  clapper: '<rect x="3.5" y="9" width="17" height="11.5" rx="2"/><path d="M3.5 9L5 4.5l15 2L18.5 9"/><path d="M8.5 5.2l2.5 3M13.5 5.8l2.5 3"/><path d="M10.5 13.2l4.5 2.6-4.5 2.6z" fill="currentColor" stroke="none"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4.4l2.4-2.4a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2"/><path d="M14 10a4.5 4.5 0 0 0-6.4-.4l-2.4 2.4a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
  newspaper: '<rect x="3" y="5" width="15" height="15.5" rx="2"/><path d="M18 9.5h2.5v10a1.5 1.5 0 0 1-1.5 1.5H7"/><path d="M6.5 9h8M6.5 12.5h8M6.5 16h5"/>',
  pencil: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M13.5 7.5l3 3"/>',
  music: '<path d="M9.5 18.5V6l10-2v12.5"/><circle cx="7" cy="18.5" r="2.5"/><circle cx="17" cy="16.5" r="2.5"/>',
  gamepad: '<path d="M7 8h10a5 5 0 0 1 4.9 6l-.7 3a2.6 2.6 0 0 1-4.4 1.4L15.5 17h-7l-1.3 1.4a2.6 2.6 0 0 1-4.4-1.4l-.7-3A5 5 0 0 1 7 8z"/><path d="M8 11.5v3M6.5 13h3"/><path d="M15.5 12h.01M17.5 14h.01"/>',
  envelope: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M4 7l8 6 8-6"/>',
  chat: '<path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.6-5.4A8.5 8.5 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
  flag: '<path d="M5.5 21V4"/><path d="M5.5 5c4-2.5 7 2 12 0v8c-5 2-8-2.5-12 0"/>',
  parliament: '<path d="M3.5 9.5L12 4l8.5 5.5"/><path d="M4.5 10.5h15"/><path d="M6.5 11v7M10 11v7M14 11v7M17.5 11v7"/><path d="M4 21h16M5 18.5h14"/>',
  ballot: '<path d="M4 10h16v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M9 10V4h6v6"/><path d="M9 15.5l2 2 3.5-4.5"/>',
  swords: '<path d="M4.5 4.5l11 11M19.5 4.5l-11 11"/><path d="M4 20l2.5-2.5M20 20l-2.5-2.5"/>',
  shield: '<path d="M12 3l7.5 3v6c0 4.5-3 7.5-7.5 9-4.5-1.5-7.5-4.5-7.5-9V6z"/>',
  shieldStar: '<path d="M12 3l7.5 3v6c0 4.5-3 7.5-7.5 9-4.5-1.5-7.5-4.5-7.5-9V6z"/><path d="M12 8.2l.9 1.9 2.1.3-1.5 1.5.4 2.1-1.9-1-1.9 1 .4-2.1-1.5-1.5 2.1-.3z" fill="currentColor" stroke="none"/>',
  flame: '<path d="M12 3s5.5 4.5 5.5 10a5.5 5.5 0 0 1-11 0c0-2 1-3.5 1-3.5S8 11 9.5 11C9 8 10 5.5 12 3z"/>',
  headphones: '<path d="M4.5 15a7.5 7.5 0 0 1 15 0"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.8"/>',
  headset: '<path d="M4.5 14a7.5 7.5 0 0 1 15 0"/><rect x="3.5" y="13.5" width="4" height="6" rx="1.8"/><rect x="16.5" y="13.5" width="4" height="6" rx="1.8"/><path d="M18.5 19.5a4 4 0 0 1-4 1.5h-2"/>',
  phone: '<path d="M6.5 3.5h3l1.5 4.5-2 1.5a12 12 0 0 0 6 6l1.5-2 4.5 1.5v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2z"/>',
  download: '<path d="M12 3.5v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 20.5h15"/>',
  book: '<path d="M12 6.5C10.5 4.8 8 4 4.5 4.5v15c3.5-.5 6 .3 7.5 2 1.5-1.7 4-2.5 7.5-2v-15C16 4 13.5 4.8 12 6.5z"/><path d="M12 6.5v15"/>',
  wrench: '<path d="M14.7 6.3a4.3 4.3 0 0 1 5.9-4.2l-2.6 2.6 1.6 1.6 2.6-2.6a4.3 4.3 0 0 1-5.6 5.4L7.2 18.5a2.05 2.05 0 0 1-2.9-2.9z"/>',
  gem: '<path d="M7 4h10l3.5 5L12 20 3.5 9z"/><path d="M3.5 9h17M12 20L8.5 9 12 4l3.5 5z"/>',
  heart: '<path d="M12 20.5S3.5 15.5 3.5 9.8A4.6 4.6 0 0 1 12 6.7a4.6 4.6 0 0 1 8.5 3.1c0 5.7-8.5 10.7-8.5 10.7z"/>',
  coins: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v6c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V6"/><path d="M4.5 12v6c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8v-6"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H4.5a3.5 3.5 0 0 0 3.6 3.5M16 5h3.5a3.5 3.5 0 0 1-3.6 3.5"/><path d="M12 13v3.5M8.5 20.5h7M10 16.5h4"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.7M12 18.5v2.7M2.8 12h2.7M18.5 12h2.7M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9"/>',
  bell: '<path d="M18 9.5a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M10 19.5a2.2 2.2 0 0 0 4 0"/>',
  exit: '<path d="M13 4h6v16h-6"/><path d="M3 12h11M11 8l4 4-4 4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
};
function navIcon(name) { return `<svg ${ICON_SVG_ATTRS}>${ICONS[name] || ''}</svg>`; }

const NAV = [
  { group: 'nav.group.home', items: [
    ['dashboard', 'nav.dashboard', 'grid'], ['profile', 'nav.profile', 'user'],
    ['achievements', 'nav.achievements', 'medal'],
    ['inventory', 'nav.inventory', 'box'], ['convoy', 'nav.convoy', 'truck'],
    ['activity', 'nav.activity', 'clipboard'],
  ]},
  { group: 'nav.group.world', items: [
    ['map', 'nav.map', 'map'], ['regions', 'nav.regions', 'pin'],
    ['country', 'nav.country', 'country'], ['stats', 'nav.stats', 'chart'],
    ['census', 'nav.census', 'users'],
  ]},
  { group: 'nav.group.economy', items: [
    ['market', 'nav.market', 'store'], ['global', 'nav.global', 'globe'], ['fx', 'nav.fx', 'swap'],
    ['transfer', 'nav.transfer', 'coins'], ['bank', 'nav.bank', 'coins'], ['jobs', 'nav.jobs', 'briefcase'], ['companies', 'nav.companies', 'factory'], ['shares', 'nav.shares', 'chart'], ['contracts', 'nav.contracts', 'receipt'],
    ['ads', 'nav.ads', 'clapper'], ['share', 'nav.share', 'link'],
    ['freelance', 'nav.freelance', 'coins'],
  ]},
  { group: 'nav.group.community', items: [
    ['press', 'nav.press', 'newspaper'], ['newspaper', 'nav.newspaper', 'pencil'],
    ['music', 'nav.music', 'music'], ['discord', 'nav.discord', 'gamepad', DISCORD_URL],
  ]},
  { group: 'nav.group.social', items: [
    ['messages', 'nav.messages', 'envelope'], ['chat', 'nav.chat', 'chat'],
  ]},
  { group: 'nav.group.politics', items: [
    ['parties', 'nav.parties', 'flag'], ['parliament', 'nav.parliament', 'parliament'],
    ['elections', 'nav.elections', 'ballot'], ['orgs', 'nav.orgs', 'group'],
    ['law', 'nav.law', 'clipboard'],
  ]},
  { group: 'nav.group.war', items: [
    ['military', 'nav.military', 'swords'], ['war', 'nav.war', 'shield'], ['war-world', 'nav.warworld', 'flame'],
  ]},
  { group: 'nav.group.help', items: [
    ['help', 'nav.help', 'headphones'], ['contact', 'nav.contact', 'phone'],
    ['book', 'nav.book', 'book'], ['perbaikan', 'nav.perbaikan', 'wrench'],
    ['shop', 'nav.shop', 'gem'], ['donasi', 'nav.donasi', 'heart'],
    ['download', 'nav.download', 'download', APK_DOWNLOAD_URL],
    ['pendapatan-iklan', 'nav.pendapatanIklan', 'coins'], ['peringkat', 'nav.peringkat', 'trophy'],
  ]},
];

// Bottom navigation HP (saran pemain ricky.s888 via Threads, 27 Nov 2026):
// menu utama di bawah layar ala Rival Regions, menggantikan keharusan
// membuka drawer geser kiri. 5 tab utama + tombol Menu yang membuka drawer
// yang sudah ada untuk semua bagian lain. [slug, label, ikon]
const BOTTOM_NAV = [
  ['dashboard', 'nav.dashboard', 'grid'],
  ['jobs', 'nav.jobs', 'briefcase'],
  ['market', 'nav.market', 'store'],
  ['chat', 'nav.chat', 'chat'],
  ['profile', 'nav.profile', 'user'],
];

function buildNav() {
  // Chat-gate kunci menu (v8.0.13): akun belum terverifikasi hanya boleh
  // Chat (+ Buku, baca pengumuman) dan keluar. Item lain tampil terkunci
  // (disabled + class locked). Tanpa sesi (ME null): tidak dikunci
  // (layar login yang berlaku). Admin tidak pernah kena (lihat
  // chatGateLocked — chatVerified selalu true untuk admin).
  // Foto profil wajib (v8.0.33, anti-bot): akun tanpa foto hanya boleh
  // Profil (+ Buku) dan keluar — foto dulu, baru chat (bila kedua gate
  // terkunci, yang foto yang berlaku; begitu foto terpasang, kunci chat
  // yang berlaku sampai pesan global pertama terkirim).
  const gateLocked = chatGateLocked();
  const photoLocked = typeof photoGateLocked === 'function' ? photoGateLocked() : false;
  const anyLocked = gateLocked || photoLocked;
  const gateOpen = (slug) => photoLocked ? (slug === 'profile' || slug === 'book') : (slug === 'chat' || slug === 'book');
  const adminGroup = ME?.citizen?.is_admin ? `
    <div class="nav-group">${t('nav.group.admin')}</div>
    <div class="nav-grid"><button class="nav-item" data-route="admin" type="button"><span class="ico">${navIcon('shieldStar')}</span>${t('nav.admin')}</button></div>` : '';
  // Agen CS (bukan admin) hanya melihat menu Customer Service — panel
  // admin lainnya tetap tertutup untuknya (server: adminOnly).
  const csGroup = (!ME?.citizen?.is_admin && ME?.citizen?.is_cs_agent) ? `
    <div class="nav-group">${t('nav.group.cs')}</div>
    <div class="nav-grid"><button class="nav-item" data-route="admin/cs" type="button"><span class="ico">${navIcon('headset')}</span>${t('nav.cs')}</button></div>` : '';
  $('#drawer-nav').innerHTML = NAV.map((g) => `
    <div class="nav-group">${t(g.group)}</div>
    <div class="nav-grid">${g.items.map(([slug, label, ico, href]) => {
      const locked = anyLocked && !gateOpen(slug);
      return href ? `
      <a class="nav-item${locked ? ' locked' : ''}" href="${href}" target="_blank" rel="noopener noreferrer"${locked ? ' aria-disabled="true" tabindex="-1"' : ''}>
        <span class="ico">${navIcon(ico)}</span>${t(label)}
      </a>` : `
      <button class="nav-item${locked ? ' locked' : ''}" data-route="${slug}" type="button"${locked ? ' disabled' : ''}>
        <span class="ico">${navIcon(ico)}</span>${t(label)}
      </button>`; }).join('')}</div>`).join('') + adminGroup + csGroup + `
    <div class="nav-group">${t('nav.group.account')}</div>
    <div class="nav-grid">
      <button class="nav-item${anyLocked ? ' locked' : ''}" data-route="settings" type="button"${anyLocked ? ' disabled' : ''}><span class="ico">${navIcon('gear')}</span>${t('nav.settings')}</button>
      <button class="nav-item" id="nav-logout" type="button"><span class="ico">${navIcon('exit')}</span>${t('nav.logout')}</button>
    </div>
    <div id="drawer-war"></div>`;
  // Tautan luar yang terkunci (Discord/Unduh APK): cegah kliknya — tombol
  // <button> yang disabled sudah tidak bisa diklik, tapi <a> butuh guard.
  $$('#drawer-nav .nav-item.locked[href]').forEach((a) => {
    a.addEventListener('click', (e) => { e.preventDefault(); toast(photoLocked ? '🔒 Wajib pasang foto profil dulu — buka Profil lalu tekan "Ubah Foto".' : '🔒 Akunmu belum aktif — kirim 1 pesan di chat global dulu.'); });
  });
  $$('#drawer-nav .nav-item[data-route]').forEach((b) => {
    b.onclick = () => { closeDrawer(); location.hash = '#/' + b.dataset.route; };
  });
  $('#nav-logout').onclick = logout;
  updateWarBanner();
  // Bottom navigation HP: 5 tab utama + tombol Menu (buka drawer).
  const bn = $('#bottom-nav');
  if (bn) {
    bn.innerHTML = BOTTOM_NAV.map(([slug, label, ico]) => {
      const locked = photoLocked ? slug !== 'profile' : (gateLocked && slug !== 'chat');
      return `
      <button class="bottom-nav-item${locked ? ' locked' : ''}" data-route="${slug}" type="button" aria-label="${t(label)}"${locked ? ' disabled' : ''}>
        <span class="bn-ico" aria-hidden="true">${navIcon(ico)}</span><span class="bn-label">${t(label)}</span>
      </button>`; }).join('') + `
      <button class="bottom-nav-item" id="bottom-nav-menu" type="button" aria-label="${t('nav.menu')}">
        <span class="bn-ico" aria-hidden="true">${navIcon('menu')}</span><span class="bn-label">${t('nav.menu')}</span>
      </button>`;
    $$('#bottom-nav .bottom-nav-item[data-route]').forEach((b) => {
      b.onclick = () => { location.hash = '#/' + b.dataset.route; };
    });
    $('#bottom-nav-menu').onclick = openDrawer;
  }
  // Tandai tab aktif mengikuti route saat ini — dipakai juga saat menu
  // dibangun ulang sesudah aktivasi chat-gate (tanpa ini tab aktif hilang
  // sampai pindah halaman berikutnya).
  const cur = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/')[0];
  $$('#drawer-nav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.route === cur));
  $$('#bottom-nav .bottom-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.route === cur));
}

// Banner perang di bawah menu (gaya Parlamentum): HANYA bila /api/me
// melaporkan perang aktif untuk pemain ini (ME.activeWars) — tidak pernah
// dikarang. Diperbarui tiap refreshMe supaya muncul/hilang mengikuti data.
function updateWarBanner() {
  const slot = $('#drawer-war');
  if (!slot) return;
  const wars = ME?.activeWars || [];
  if (!wars.length) { slot.innerHTML = ''; return; }
  const w = wars[0];
  const total = (Number(w.score_a) || 0) + (Number(w.score_d) || 0);
  const pct = total ? Math.round((Number(w.score_a) || 0) / total * 100) : 50;
  slot.innerHTML = `<button class="war-banner" type="button" data-goto="#/war">
    <span class="war-ico">⚔️</span>
    <span class="war-txt">
      <span class="war-title">${t('hud.war.banner')}</span>
      <span class="war-sub">${esc(w.name)} · ${esc(w.region_name || '')} — ${fmt(w.score_a)} vs ${fmt(w.score_d)}</span>
      <span class="bar red"><i style="width:${pct}%"></i></span>
    </span>
  </button>`;
  slot.querySelector('.war-banner').onclick = () => { closeDrawer(); location.hash = '#/war'; };
}

function openDrawer() { $('#drawer').classList.add('open'); $('#drawer-overlay').classList.add('open'); }
function closeDrawer() { $('#drawer').classList.remove('open'); $('#drawer-overlay').classList.remove('open'); }

// Drawer desktop bisa di-collapse (bug #95): di layar lebar (>=900px)
// drawer adalah sidebar permanen dan hamburger disembunyikan CSS —
// pemain tidak bisa menutupnya (JonMoxley, laptop Firefox, tidak bisa
// menyelesaikan Kronik karena drawer menutupi kiri layar). Hamburger kini
// toggle: di desktop collapse/expand sidebar (disimpan di localStorage),
// di HP tetap membuka drawer seperti dulu.
function toggleDrawer() {
  if (window.innerWidth >= 900) {
    const collapsed = document.getElementById('app').classList.toggle('drawer-collapsed');
    try { localStorage.setItem('parlementer_drawer_collapsed', collapsed ? '1' : '0'); } catch (e) {}
  } else {
    openDrawer();
  }
}

// Pasokan harian (rombak UI): peti di HUD menggantikan tombol AMBIL PASOKAN
// lama — POST /api/claim, lalu segarkan HUD + halaman.
async function claimDaily() {
  try { const r = await post('/api/claim'); toast(`Pasokan diterima: +${r.reward.gold} emas, +${ME.regionCurrency ? fmtLocal(r.reward.usd, ME.regionCurrency) : fmtRp(r.reward.usd)}, +${r.reward.xp} XP.${r.claimStreak ? ` 🔥 Streak klaim: ${r.claimStreak} hari!` : ''}`); await refreshMe(); route(); }
  catch (e) { toast(e.message); }
}

async function showApp() {
  hideLoading();
  stopLandingWorldRefresh(); // landing tidak terlihat lagi — hentikan refresh dunia
  $('#auth-view').hidden = true;
  $('#app').hidden = false;
  await refreshMe(); // dulu, supaya buildNav tahu apakah warga ini admin
  buildNav();
  $('#btn-menu').onclick = toggleDrawer;
  // Pulihkan collapse drawer desktop dari sesi sebelumnya (bug #95).
  try { if (localStorage.getItem('parlementer_drawer_collapsed') === '1' && window.innerWidth >= 900) $('#app').classList.add('drawer-collapsed'); } catch (e) {}
  $('#drawer-close').onclick = closeDrawer;
  $('#drawer-overlay').onclick = closeDrawer;
  $('#btn-chat').onclick = () => { location.hash = '#/chat'; };
  $('#energy-chat').onclick = () => { location.hash = '#/chat'; };
  // Customer Service mengambang (v6.0.19): tombol + panel di #app.
  wireCsPanel();
  // Tombol Discord mengambang (v7.0.55): href selalu dari DISCORD_URL
  // (satu sumber kebenaran — invite tidak di-hardcode di tempat lain
  // selain nilai awal di index.html yang sama persis).
  const dcBtn = $('#btn-discord');
  if (dcBtn) dcBtn.href = DISCORD_URL;
  updateCsBadge();
  $('#btn-notif').onclick = () => { location.hash = '#/notifications'; };
  $('#btn-settings').onclick = () => { location.hash = '#/settings'; };
  // Peti pasokan harian (rombak UI): sama dengan tombol AMBIL PASOKAN
  // lama — POST /api/claim, lalu segarkan HUD + halaman.
  $('#btn-crate').onclick = claimDaily;
  window.addEventListener('hashchange', route);
  route();
  maybeShowTutorial();
  // Pop-up donasi setelah pengumuman selesai diproses — supaya tidak
  // menumpuk di atas modal pengumuman (bila ada yang belum dibaca, pop-up
  // donasi diskip di boot ini dan dicoba lagi di boot berikutnya).
  maybeShowAnnouncement().then(() => maybeShowDonationPopup());
  // Polling hemat (Tahap 5 — lag): saat tab tidak aktif, jangan membebani
  // server dengan polling /api/me tiap 30 detik + chat tiap 5 detik.
  // Saat tab kembali aktif, langsung refresh sekali (listener di bawah).
  setInterval(() => { if (!document.hidden) { refreshMe(); updateCsBadge(); } }, 30000);
  // Hitung mundur perjalanan (v5.7.3): perbarui SEMUA elemen
  // [data-travel-countdown] + [data-travel-progress] tiap detik dari
  // arrivesAt — dashboard, banner peta, dan halaman wilayah memakai
  // atribut yang sama (bukan timer terpisah). Bila sudah tiba, muat
  // ulang data + render ulang sekali (settleTravel di server sudah
  // memindahkan warga; ME.travel jadi null setelah refresh).
  // v7.0.40 (optimasi low-end): daftar elemen di-cache — interval tidak
  // lagi memindai seluruh dokumen 3× per detik; cache diperbarui tiap
  // route() selesai render + bila ada elemen yang lepas dari DOM.
  setInterval(() => {
    if (document.hidden) return;
    const now = Date.now();
    if (!countdownCache || countdownCache.travel.some((el) => !el.isConnected)
      || countdownCache.progress.some((el) => !el.isConnected)
      || countdownCache.election.some((el) => !el.isConnected)) refreshCountdownCache();
    let arrived = false;
    for (const el of countdownCache.travel) {
      const left = Number(el.dataset.arrivesAt) - now;
      const text = left <= 0 ? 'tiba!' : fmtCountdown(left);
      if (el.textContent !== text) el.textContent = text;
      if (left <= 0) arrived = true;
    }
    for (const el of countdownCache.progress) {
      const total = Number(el.dataset.totalMs) || 0;
      const left = Number(el.dataset.arrivesAt) - now;
      if (total > 0) {
        const w = Math.min(100, Math.max(0, (1 - left / total) * 100)) + '%';
        if (el.style.width !== w) el.style.width = w;
      }
    }
    // Hitung mundur pemilu (v6.0.40): perbarui [data-election-countdown]
    // tiap detik; bila waktu habis, overlay dilepas (pemilu sudah tutup).
    for (const el of countdownCache.election) {
      const left = Number(el.dataset.closesAt) - now;
      if (left <= 0) { el.closest('#election-overlay')?.remove(); }
      else {
        const text = fmtCountdown(left);
        if (el.textContent !== text) el.textContent = text;
      }
    }
    if (arrived && !window.__travelArrived) { window.__travelArrived = true; refreshMe(); route(); }
    if (!arrived) window.__travelArrived = false;
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshMe();
    updateCsBadge();
    if (chatRoom) renderChatRoom(chatRoom);
    if (csOpen) renderCsThread();
  });
}

async function refreshMe() {
  try {
    const wasChatLocked = chatGateLocked();
    const wasPhotoLocked = typeof photoGateLocked === 'function' ? photoGateLocked() : false;
    ME = await api('/api/me');
    // Chat-gate kunci menu (v8.0.13): begitu akun aktif (pesan global
    // pertama terkirim → refreshMe() dipanggil handler kirim chat),
    // bangun ulang menu supaya kunci langsung terbuka tanpa reload.
    // Foto profil wajib (v8.0.33): sama — begitu foto terpasang (handler
    // simpan foto memanggil refreshMe()), kunci foto terbuka tanpa reload.
    // Bangun ulang bila status kunci BERUBAH di gate mana pun (mis. foto
    // terpasang tapi chat masih terkunci: set menu terbuka ikut berubah
    // dari Profil+Buku menjadi Chat+Buku).
    const nowChatLocked = chatGateLocked();
    const nowPhotoLocked = typeof photoGateLocked === 'function' ? photoGateLocked() : false;
    if (wasChatLocked !== nowChatLocked || wasPhotoLocked !== nowPhotoLocked) { try { buildNav(); } catch {} }
    // Tag iklan Monetag (v6.0.10): dimuat sekali setelah status Premium
    // diketahui — pemain adsFree tidak pernah memuat tag.
    maybeLoadMonetag();
    // Akun dibanned di tengah sesi: alihkan ke halaman banned.
    if (ME.user?.is_banned && location.hash !== '#/banned') location.hash = '#/banned';
    // Pemilu wajib (v7.0.31): pemilu dibuka di tengah sesi — arahkan ke
    // #/elections begitu status wajib-memilih diketahui (polling 30 detik
    // + saat tab kembali aktif + setelah login). Jangan alihkan dari
    // halaman yang dibolehkan, dan jangan alihkan akun banned (layar
    // banned yang berlaku untuk mereka).
    if (ME.mustVote && !ME.user?.is_banned) {
      const cur = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/')[0];
      // BUG #105 (double lock, lihat route()): 'chat' dibolehkan selama
      // akun belum terverifikasi — jangan tarik pemain keluar dari chat
      // pertamanya; begitu terverifikasi, guard pemilu berlaku penuh.
      const mustVoteFree = ['elections', 'profile', 'settings', 'reset-password'];
      if (chatGateLocked()) mustVoteFree.push('chat');
      if (!mustVoteFree.includes(cur)) {
        // (fix-ipo-beli, 2 Des 2026) Beri tahu pemain KENAPA ia dilempar:
        // tanpa toast ini lemparan diam-diam terlihat seperti bug — laporan
        // LIO/Khalid "ga bisa beli IPO": pemain mustVote tidak bisa membuka
        // #/shares sama sekali (dilempar ke #/elections) dan POST buy
        // ditolak 403, tanpa penjelasan apa pun saat halaman dimuat
        // (route() hanya toast saat pindah lewat hashchange, bukan saat
        // refreshMe mengalihkan lebih dulu). Toast sekali per lemparan:
        // sesudah alihkan, cur = 'elections' sehingga tidak berulang.
        toast(t('mustVote.toast'));
        location.hash = '#/elections';
      }
    }
    renderHUD();
  } catch { /* sesi habis */ }
}

// Animasi saldo emas (v5.7.3 — poles Lane 2; referensi: kartu saldo
// beranimasi saat uang bertambah — Yuktrium "Animated Balance Card",
// instagram.com/reel/DbaRu7Ws7js — dan teknik count-up CSS @property —
// Ania Kubow, instagram.com/reel/DbqmKOyMn4a). Saat emas berubah,
// pill emas berdenyut + chip selisih (+N / -N) melayang naik lalu
// menghilang (±0,95 detik). Chip memakai fmt(..., 2) supaya selisih
// pecahan (mis. beli minuman energi 0,10 emas) tampil "-0,1", bukan
// "+0". Hormati prefers-reduced-motion: tanpa animasi sama sekali
// (teks akhir tetap ditulis renderHUD). Chip lama dihapus dulu supaya
// perubahan cepat tidak menumpuk; aria-hidden karena teks #hud-gold
// sudah memuat nilai akhirnya.
let lastGold = null;
function showGoldDelta(delta) {
  if (!delta) return;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const pill = document.querySelector('.hud-pill-gold');
  if (!pill) return;
  pill.querySelectorAll('.gold-delta').forEach((el) => el.remove());
  const chip = document.createElement('span');
  chip.className = 'gold-delta ' + (delta > 0 ? 'plus' : 'minus');
  chip.textContent = (delta > 0 ? '+' : '-') + fmt(Math.abs(delta), 2);
  chip.setAttribute('aria-hidden', 'true');
  pill.appendChild(chip);
  pill.classList.remove('gold-bump');
  void pill.offsetWidth; // paksa reflow supaya animasi bisa dipicu ulang
  pill.classList.add('gold-bump');
  setTimeout(() => { chip.remove(); pill.classList.remove('gold-bump'); }, 950);
}

// Perayaan naik level (v6.0.9 — poles Lane 13; referensi: LevelUpModal
// ala Aether RPG — overlay layar penuh + konfeti saat naik level —
// deepwiki.com/thanmaydr/aether-rpg/5.3-animations-and-visual-feedback —
// dan konfeti CSS murni siklus nth-child — purecss.com/examples/confetti).
// Deteksi di renderHUD (pola yang sama seperti lastGold): level baru
// HANYA dirayakan bila naik dari nilai sebelumnya; render pertama
// (lastLevel null) tidak merayakan supaya login biasa tidak memicu
// overlay. Murni visual: tanpa ubah XP/level/emas, tanpa API baru.
// Overlay menutup sendiri ~3 detik, atau diketuk / tombol Lanjutkan.
// Hormati prefers-reduced-motion (kartu tetap tampil, tanpa konfeti
// dan tanpa animasi pop) dan jangan rayakan saat tab tersembunyi
// (timer tetap jalan selagi hidden — pemain akan melewatkannya) atau
// saat akun dibanned. Naik 2+ level sekaligus = satu perayaan dengan
// level terbaru; perayaan kedua saat overlay masih terbuka hanya
// memperbarui angka + mengulang timer, bukan menumpuk overlay.
let lastLevel = null;
let levelupTimer = null;
function celebrateLevelUp(level) {
  if (!level || typeof document === 'undefined') return;
  if (document.hidden) return;
  if (ME?.user?.is_banned) return;
  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ov = document.getElementById('levelup-overlay');
  if (ov) {
    const num = ov.querySelector('.levelup-num');
    if (num) num.textContent = 'LEVEL ' + level;
  } else {
    ov = document.createElement('div');
    ov.id = 'levelup-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', 'Naik level ' + level);
    ov.innerHTML = '<div class="levelup-card"><div class="levelup-title">🎉 NAIK LEVEL!</div><div class="levelup-num">LEVEL ' + level + '</div><p class="levelup-sub">Selamat! Pekerjaan dan fitur baru terbuka seiring levelmu naik.</p><button class="btn-gold levelup-btn" type="button">Lanjutkan</button></div>';
    if (!reduced) {
      const field = document.createElement('div');
      field.className = 'levelup-confetti';
      field.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 24; i++) {
        const piece = document.createElement('i');
        piece.style.left = (2 + i * 4) + '%';
        field.appendChild(piece);
      }
      ov.appendChild(field);
    }
    const dismiss = () => { if (levelupTimer) { clearTimeout(levelupTimer); levelupTimer = null; } ov.remove(); };
    ov.addEventListener('click', dismiss);
    document.body.appendChild(ov);
  }
  if (levelupTimer) clearTimeout(levelupTimer);
  levelupTimer = setTimeout(() => { const el = document.getElementById('levelup-overlay'); if (el) el.remove(); levelupTimer = null; }, 3000);
}

function renderHUD() {
  if (!ME) return;
  // Versi game di footer drawer (dari /api/me → konstanta VERSION).
  setVersion(ME.version);
  const c = ME.citizen;
  $('#hud-name').innerHTML = esc(c.username) + (c.isPremium ? ' ◆' : '') + titleTag(c.title);
  $('#hud-region').textContent = (ME.region?.name || '') + ' · ' + (ME.region?.country_name || ME.country?.name || t('hud.stateless'));
  // Mata uang daerah (v7.0.28 tampilan, v7.0.46 pegangan): pill dompet
  // header tampil dalam mata uang wilayah domisili (kode + saldo lokal)
  // bila ada; tanpa domisili, unit lokal = Rupiah (fmtIDR, bukan fmtRp —
  // saldo BUKAN lagi USD).
  $('#hud-usd').textContent = ME.regionCurrency
    ? ME.regionCurrency.code + fmt(ME.regionCurrency.balanceLocal, 2)
    : fmtIDR(c.usd);
  // Animasi saldo emas (v5.7.3 — poles Lane 2): teks #hud-gold SELALU
  // nilai akhir secara sinkron (tes DOM + pembaca layar tetap benar);
  // animasinya hanya lapisan visual — chip selisih + denyut pill —
  // lewat showGoldDelta, dan hanya bila emas benar-benar berubah.
  $('#hud-gold').textContent = fmt(c.gold);
  if (lastGold !== null && c.gold !== lastGold) showGoldDelta(c.gold - lastGold);
  lastGold = c.gold;
  // Perisai HUD (UI batch 2): angka BESAR di dalam perisai = LEVEL warga;
  // lencana kecil di bawahnya = progres XP. Avatar bulat di kiri (kolom
  // .hud-side): foto profil bila ada, huruf awal bila tidak.
  $('#hud-lv').textContent = c.level;
  // Perayaan naik level (v6.0.9): rayakan hanya bila level NAIK dari
  // nilai sebelumnya; render pertama (lastLevel null) hanya mencatat.
  if (lastLevel !== null && c.level > lastLevel) celebrateLevelUp(c.level);
  lastLevel = c.level;
  $('#hud-xp').textContent = c.xp + '/' + ME.xpNext;
  const av = $('#hud-avatar');
  if (av) av.innerHTML = avatarHtml(ME.user?.avatar, c.username, 44);
  const segs = $('#energy-segs');
  // Batas energi tidak selalu 100 (Tahap 3): Premium 120, Rumah Sakit
  // Lapangan 110 — /api/me mengirim energyCap; default 100 untuk keamanan.
  const cap = c.energyCap || 100;
  const filled = Math.round((c.energy / cap) * 10);
  segs.innerHTML = Array.from({ length: 10 }, (_, i) => `<i class="${i < filled ? 'on' : ''}"></i>`).join('');
  $('#energy-num').textContent = c.energy + '/' + cap;
  // Tooltip + toast penuh + label regen — lihat updateEnergyHud() di
  // public/js/energy-regen.js (modul terpisah, ambang app.js 10.445 baris).
  if (typeof updateEnergyHud === 'function') updateEnergyHud(c);
  const badge = (id, n) => { const el = $(id); el.hidden = !n; el.textContent = n > 99 ? '99+' : n; };
  badge('#badge-notif', ME.unread);
  badge('#badge-chat', ME.unreadDm);
  badge('#badge-chat2', ME.unreadDm);
  // Banner UU (rombak UI): jumlah UU yang sedang divoting + sisa waktu
  // voting terdekat. Tersembunyi bila tidak ada UU yang divoting.
  const banner = $('#law-banner');
  if (banner) {
    const laws = ME.votingLaws || [];
    if (laws.length) {
      const ends = laws.map((l) => Number(l.ends_at) || 0).filter((x) => x > 0);
      const nearest = ends.length ? Math.min(...ends) : 0;
      banner.hidden = false;
      banner.innerHTML = `<b>${t('hud.laws', { n: laws.length })}</b> · <span class="nowrap">${t('hud.laws.left', { t: fmtRemaining(nearest ? nearest - Date.now() : 0) })}</span>`;
    } else banner.hidden = true;
  }
  // Countdown parlemen (redesain dunia): tampil di ATAS sampai parlemen
  // dibuka 28 Nov 2026 20:00 WIB. Diperbarui tiap refresh /api/me (30 detik).
  const pcd = $('#parliament-countdown');
  if (pcd) {
    if (ME.parliamentOpen) pcd.hidden = true;
    else {
      pcd.hidden = false;
      // (v4.5.0, perbaikan offside): tanggal dipisah ke baris kedua —
      // dulu "· 2" menggantung di ujung baris pertama saat countdown
      // melipat di layar HP sempit.
      pcd.innerHTML = `<b>${t('hud.parliament.opens', { t: fmtCountdown(Number(ME.parliamentOpensAt) - Date.now()) })}</b><br><span class="muted small">28 Nov 2026 20:00 WIB</span>`;
    }
  }
  // Tombol peti pasokan harian (rombak UI): di bawah hamburger; berdenyut
  // emas + badge 1 bila pasokan hari ini belum diambil.
  const crate = $('#btn-crate');
  if (crate) {
    const canClaim = c.last_claim_date !== new Date().toISOString().slice(0, 10);
    // v7.0.27 (bug peti): peti TIDAK PERNAH disabled. Tombol mati
    // (opacity .45, abu-abu) tampak seperti "peti tidak muncul" di header
    // gelap dan tidak memberi umpan balik saat ditekan, sehingga quest
    // Kronik 'claim' terasa macet — panduan pun menunjuk panah ke tombol
    // mati itu. Peti yang sudah diklaim tetap bisa ditekan: server menolak
    // dengan 400 dan toast menjelaskan "Pasokan hari ini sudah diambil.
    // Kembali besok." (claimDaily juga men-disable SEMENTARA saat request
    // berjalan sebagai penjaga klik ganda, lalu mengaktifkan lagi di finally.)
    crate.classList.toggle('ready', canClaim);
    crate.classList.toggle('claimed', !canClaim);
    const cb = $('#badge-crate');
    if (cb) cb.hidden = !canClaim;
  }
  // Banner perang di bawah menu mengikuti data perang terbaru (/api/me).
  updateWarBanner();
  // Angka online dashboard real-time (v7.0.34 — fix angka online beku):
  // subtitle dashboard + kartu stat Online dirender SEKALI saat route
  // jalan, jadi tanpa ini angkanya tidak pernah berubah selama pemain diam
  // di dashboard (refreshMe hanya memanggil renderHUD). Perbarui keduanya
  // di setiap poll /api/me — guard bila elemen tidak ada (pemain di halaman
  // lain, atau grid statistik belum terisi fillStats). Angka online tampil
  // REAL (boost dihapus total 30 Nov 2026 17:56 WIB), tanpa pembulatan
  // tambahan.
  const dashOnlineNum = $('#dash-online-num');
  if (dashOnlineNum) dashOnlineNum.textContent = fmt(ME.onlineCount);
  const dashActiveNum = $('#dash-active-num');
  if (dashActiveNum) dashActiveNum.textContent = fmt(ME.activeToday ?? 0);
  const dashOnlineStat = $('#dash-online-stat');
  if (dashOnlineStat) dashOnlineStat.textContent = fmt(ME.onlineCount);
  const dashOnlineStatActive = $('#dash-online-stat-active');
  if (dashOnlineStatActive) dashOnlineStatActive.textContent = fmt(ME.activeToday ?? 0);
}

// Sisa waktu sampai akhir voting UU, gaya "1j 15mnt" / "45 mnt".
const fmtRemaining = (ms) => {
  if (ms == null || ms <= 0) return 'segera berakhir';
  const m = Math.floor(ms / 60000);
  if (m < 60) return m + ' mnt';
  return Math.floor(m / 60) + 'j ' + (m % 60) + ' mnt';
};

// Sisa waktu sampai parlemen dibuka, gaya "4 hari 11 jam 30 mnt".
const fmtCountdown = (ms) => {
  if (ms == null || ms <= 0) return 'sebentar lagi';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (d > 0) return `${d} hari ${h} jam ${mm} mnt`;
  if (h > 0) return `${h} jam ${mm} mnt`;
  return `${mm} mnt`;
};

// Sisa jeda latihan, gaya "7 mnt" / "45 dtk" (bulat ke atas supaya tombol
// tidak bilang "0 dtk" selagi masih jeda).
const fmtCooldown = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 60) return Math.ceil(s / 60) + ' mnt';
  return s + ' dtk';
};

// ---------- MODAL UNDANG TEMAN (UI batch 2) ----------
// Popup referral di dashboard + profil: kode/link (salin + WhatsApp) +
// penjelasan hadiah kedua sisi (pengundang +200 emas + 2 hari Premium;
// teman baru +100 emas + 1 hari Premium, cair saat Level 3).
function openReferralModal(code) {
  const refCode = code || ME?.referral?.code || '';
  const link = location.origin + '/?ref=' + refCode;
  $('#ref-modal-code').textContent = refCode || '—';
  $('#ref-modal-link').textContent = link;
  const m = $('#referral-modal');
  m.hidden = false;
  const close = () => { m.hidden = true; };
  $('#ref-modal-close').onclick = close;
  m.onclick = (e) => { if (e.target === m) close(); };
  $('#ref-modal-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(link); toast('Link referral disalin!'); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = link; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Link referral disalin!'); } catch { toast(link); }
      document.body.removeChild(ta);
    }
  };
  $('#ref-modal-wa').onclick = () => {
    const text = `Ayo main Parlementer bareng aku! Game simulasi negara online — kerja, dagang, bikin partai, sampai jadi presiden. 100% pemain asli, tanpa bot. Daftar lewat link ini: ${link}`;
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
  };
}

// ---------- POPOVER PENJELASAN (rombak UI) ----------
// Kartu penjelasan tengah layar (energi / kelelahan) — menutup lewat tombol
// ✕, klik backdrop, atau Escape. Isinya angka game yang sebenarnya
// (regen dinamis dari /api/me: 2/mnt, 2,2/mnt bila RS Lapangan aktif;
// ambang kelelahan 10.000/15.000), bukan angka referensi.
function showPopover(title, big, bodyHtml) {
  const root = $('#popover-root');
  root.innerHTML = `<div class="popover-backdrop" id="popover-backdrop">
    <div class="popover-card" role="dialog" aria-label="${esc(title)}">
      <button class="popover-close" id="popover-close" type="button" aria-label="Tutup">✕</button>
      <h3>${esc(title)}</h3>
      <div class="popover-big">${big}</div>
      ${bodyHtml}
    </div></div>`;
  $('#popover-close').onclick = closePopover;
  $('#popover-backdrop').addEventListener('click', (e) => { if (e.target.id === 'popover-backdrop') closePopover(); });
}
function closePopover() { const root = $('#popover-root'); if (root) root.innerHTML = ''; }
// (v8.0.21 — Indikator regenerasi energi): energyMinutesToFull +
// energyRegenLabel pindah ke public/js/energy-regen.js (modul terpisah —
// ambang app.js 10.445 baris); dipanggil dari renderHUD / popover / dashboard.
function showEnergyPopover() {
  const c = ME.citizen;
  const cap = c.energyCap || 100;
  const base = 100 + 5 * (Math.max(1, c.level) - 1);
  const bonus = cap - base;
  // Laju regen aktual dari server (/api/me regenPerMin): 2 tanpa RS,
  // 2,2 dengan Rumah Sakit Lapangan aktif (v6.0.32). Pecahan 0,2/menit
  // terakumulasi di server sampai genap 1 energi — tidak hilang.
  const rate = c.regenPerMin || 2;
  const rateTxt = String(rate).replace('.', ',');
  const hasRs = rate > 2;
  showPopover('REGENERASI ENERGI', `+${rateTxt} / mnt`, `
    <div class="pop-rows">
      <div class="pop-row"><span>Dasar</span><span class="v">+2 / mnt</span></div>
      ${hasRs ? `<div class="pop-row"><span>RS Lapangan (+10%)</span><span class="v teal">+0,2 / mnt</span></div>` : ''}
      <div class="pop-row"><span>Energi maksimum</span><span class="v">${cap}</span></div>
      ${bonus > 0 ? `<div class="pop-row"><span>Bonus batas (Premium / RS Lapangan)</span><span class="v teal">+${bonus}</span></div>` : ''}
      <div class="pop-row"><span>Energi sekarang</span><span class="v">${c.energy} / ${cap}</span></div>
      ${c.energy < cap ? `<div class="pop-row"><span>Penuh dalam</span><span class="v">±${energyMinutesToFull(c.energy, cap, rate)} mnt</span></div>` : ''}
    </div>
    <p class="pop-note">${c.energy >= cap ? 'Penuh — gunakan untuk bekerja.' : `Pulih otomatis +${rateTxt}/menit sampai batas maksimum, termasuk saat kamu offline.`} Energi maksimum ${cap}, ditambah 5 per level.</p>`);
}
function showFatiguePopover() {
  const c = ME.citizen;
  const fatigue = c.fatigue || 0;
  const spent = c.energy_spent_today || 0;
  const tier = fatigue >= 15000 ? 2 : fatigue >= 10000 ? 1 : 0;
  const mult = tier === 2 ? '0.5' : tier === 1 ? '0.75' : '1';
  showPopover('KELELAHAN', `Hari ini ${fmt(spent)} energi dipakai bekerja`, `
    <div class="pop-rows">
      <div class="pop-row ${tier === 0 ? 'current' : ''}"><span>Kelelahan 0–10.000</span><span class="v">×1</span></div>
      <div class="pop-row ${tier === 1 ? 'current' : ''}"><span>Kelelahan 10.000–15.000</span><span class="v gold">×0.75</span></div>
      <div class="pop-row ${tier === 2 ? 'current' : ''}"><span>Kelelahan 15.000+</span><span class="v red">×0.5</span></div>
    </div>
    <p class="pop-note">Kelelahanmu sekarang ${fmt(fatigue)} — hasil kerja ×${mult}. Energi yang kamu pakai bekerja dihitung per hari; kelelahan berkurang 2.000 tiap pergantian hari. Upah mengikuti hasil produksi; XP tidak berubah.</p>`);
}

// ---------- ROUTER ----------
const ROUTES = {};
// v8.0.0: sistem latar halaman DIHAPUS (perintah pemilik 4 Des 10:20 WIB).
// Peta latar per-halaman, pemasang latar, preload gambar, deteksi format
// gambar, dan lapisan latar dicabut — halaman kini solid gelap, tanpa
// gambar latar. Folder gambar latar ikut dihapus dari repo.
// ID publik pemain: PL- + nomor urut 6 digit (mis. PL-000001).
const pubId = (id) => 'PL-' + String(id).padStart(6, '0');
// v6.0.1 (kedip pindah tab): animasi masuk halaman hanya di render
// pertama sesi ini — route berikutnya tampil langsung tanpa fade-in ulang.
let appRouted = false;
// Scroll halus yang menghormati prefers-reduced-motion (v7.0.1):
// behavior 'smooth' eksplisit di scrollIntoView TIDAK tunduk pada
// CSS scroll-behavior, jadi tanpa helper ini pengguna reduced-motion
// tetap mendapat animasi scroll. Dipakai semua scrollIntoView yang
// sebelumnya 'smooth' mentah atau tanpa behavior.
function scrollIntoViewSmooth(el, opts) {
  if (!el || typeof el.scrollIntoView !== 'function') return;
  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  try { el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', ...(opts || {}) }); }
  catch { try { el.scrollIntoView(); } catch {} }
}
// Transisi masuk konten baru (v7.0.1): #page dipasang class
// .page-enter (opacity 0 + naik 6px) lalu dilepas — transisi CSS
// (opacity + transform saja) memudarkannya masuk. Reflow paksa
// (offsetHeight) meng-commit keadaan 0 sebelum dilepas, supaya
// transisi benar jalan; dilepas lewat requestAnimationFrame supaya
// ada satu frame dengan class terpasang. Dipanggil SETELAH konten
// render (bukan di awal route) supaya skeleton tetap terlihat saat
// muat lama. Tanpa rAF (jsdom lama): lepas langsung.
function pageEnter() {
  const pg = document.querySelector('#page');
  if (!pg) return;
  pg.classList.add('page-enter');
  void pg.offsetHeight;
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => pg.classList.remove('page-enter'));
  else pg.classList.remove('page-enter');
}
// v7.0.40 (optimasi low-end): cache elemen hitung mundur interval 1 detik.
// Semua elemen [data-travel-*] / [data-election-countdown] hidup di dalam
// #page, jadi cache diperbarui tiap route() selesai render; penjaga
// isConnected di interval menangani elemen yang dilepas di luar route
// (mis. overlay pemilu ditutup).
let countdownCache = null;
function refreshCountdownCache() {
  countdownCache = {
    travel: [...document.querySelectorAll('[data-travel-countdown]')],
    progress: [...document.querySelectorAll('[data-travel-progress]')],
    election: [...document.querySelectorAll('[data-election-countdown]')],
  };
}
// Posisi scroll dipertahankan saat render ulang halaman yang SAMA
// (v7.0.46, fix #80 — dashboard loncat tiap klik kerja/makan/latih):
// aksi memanggil refreshMe() + route(), dan ROUTES.dashboard mengganti
// seluruh #page.innerHTML dengan versi skeleton yang JAUH lebih pendek —
// browser menjepit window.scrollY ke tinggi baru, lalu panel terisi
// kembali tanpa mengembalikan posisi: dashboard "loncat/turun" tiap klik.
// Simpan scrollY sebelum render; kembalikan setelah route selesai, HANYA
// bila slug-nya sama (pindah halaman tidak diubah perilakunya).
let lastRoutedSlug = null;
function restoreScrollY(y) {
  // 'instant' supaya tidak kena animasi `html { scroll-behavior: smooth }`
  // (tanpa ini, pengembalian posisi terlihat meluncur — terasa loncat lagi).
  try {
    if (typeof window.scrollTo !== 'function') return;
    try { window.scrollTo({ top: y, behavior: 'instant' }); }
    catch { window.scrollTo(0, y); }
  } catch { /* abaikan */ }
}
// Chat-gate kunci menu (v8.0.13, fix prioritas pemilik 4 Des 18:09 WIB):
// akun belum terverifikasi (belum kirim 1 pesan global) hanya boleh di
// #/chat (+ #/book baca pengumuman, #/reset-password bila dipaksa ganti
// password) — menu lain terkunci + rutenya dialihkan paksa ke #/chat.
// Gate aktif kecuali server menyatakan CHAT_GATE_OFF (hanya tes — field
// ME.chatGateEnforced dari /api/me; default aktif bila field tak ada,
// supaya produksi selalu terkunci). Admin tidak pernah kena: /api/me
// selalu mengembalikan chatVerified true untuk admin.
function chatGateLocked() { return ME?.chatVerified === false && ME?.chatGateEnforced !== false; }

function route() {
  clearInterval(chatTimer); chatTimer = null; chatRoom = null; chatSince = 0;
  clearInterval(dmTimer); dmTimer = null; dmSince = 0; dmNewCount = 0; // v8.0.76: hentikan polling DM saat pindah halaman
  stopMonetagBannerWatch(); // v6.0.7: hentikan pengamat iklan banner #/ads
  clearInterval(premiumClaimTimer); premiumClaimTimer = null; // v6.0.21: hentikan hitung mundur jeda klaim premium
  clearChatRetry(); chatNewCount = 0;
  const hash = location.hash.replace(/^#\/?/, '') || 'dashboard';
  let [slug, arg] = hash.split('/');
  // Data warga belum termuat (hotfix v7.0.76 — crash pemain baru, laporan
  // pemilik 2 Des 2026 12:44 WIB): refreshMe() sempat gagal — mis. /api/me
  // kena restart server saat deploy atau jaringan HP putus sesaat — lalu
  // ME tetap null; ROUTES.dashboard membaca ME.citizen dan crash
  // "Cannot read properties of null (reading 'citizen')", dan tombol
  // COBA LAGI hanya memanggil route() lagi dengan ME yang tetap null
  // sehingga tidak pernah bisa pulih. Jangan render halaman apa pun
  // dengan ME null: muat ulang datanya dulu, baru render. Bila masih
  // gagal, tampilkan panel error yang sama — COBA LAGI-nya kini lewat
  // route() ini lagi sehingga ikut memuat ulang data (bukan crash lagi).
  // Sesi yang benar-benar habis tetap bisa keluar lewat MUAT ULANG
  // HALAMAN (boot ulang → layar login).
  if (!ME) {
    refreshMe().then(() => {
      if (ME) { route(); return; }
      $('#page').innerHTML = `<div class="panel"><h3>⚠️ Gagal memuat halaman</h3><p class="muted">Data warga gagal dimuat.</p>
      <p class="muted small">Periksa koneksimu, lalu coba lagi — tidak perlu memuat ulang seluruh game.</p>
      <div class="row"><button class="btn-gold" type="button" data-retry="1">🔄 COBA LAGI</button>
      <button class="btn-ghost" type="button" data-reload="1">Muat Ulang Halaman</button></div></div>`;
    });
    return;
  }
  // Iklan HANYA di banner #/ads (29 Nov 2026): tinggalkan #/ads → cabut
  // tag + elemen iklan In-Page Push supaya tidak tertinggal di halaman lain.
  if (slug !== 'ads') unloadMonetagInPage();
  // Lupa Password (v5.5.0): akun yang wajib ganti password dipaksa ke
  // halaman #/reset-password — bahkan saat banned (ganti password tidak
  // membuka akses main; ban tetap berlaku sampai dicabut admin/banding).
  if (ME?.user?.pw_reset_required && slug !== 'reset-password') slug = 'reset-password';
  // Akun banned: tampilkan pesan banned, bukan dashboard/game.
  // Layar banned bersih full-screen: HUD (header saldo/level, tombol chat,
  // lonceng, gear, bottom bar energi) disembunyikan lewat class 'banned'
  // di #app — lihat CSS. Di halaman ini pemain bisa mengajukan banding
  // dan membalas thread bandingnya.
  if (ME?.user?.is_banned && slug !== 'reset-password') {
    $('#app').classList.add('banned');
    renderBannedPage();
    return;
  }
  $('#app').classList.remove('banned');
  // Pemilu wajib (v7.0.31): warga yang belum memilih di pemilu OPEN
  // negaranya langsung diarahkan ke #/elections — halaman lain tidak bisa
  // dibuka sampai memilih. Yang tetap boleh: pemilu, profil, pengaturan
  // (+ reset-password yang sudah dipaksa di atas). Admin/CS tidak pernah
  // punya ME.mustVote (server mengecualikan mereka di getMandatoryVote).
  // BUG #105 (double lock chat-gate × pemilu wajib, laporan AriAlfandi
  // 4 Des 20:49 WIB): 'chat' ikut dibolehkan SELAMA akun belum
  // terverifikasi — pesan global pertama adalah jalan keluar dari
  // chat-gate, dan voting butuh akun terverifikasi (server menolak vote
  // 403 needsChat). Tanpa pengecualian ini kedua guard saling melempar
  // (#/chat ↔ #/elections) tanpa henti dan halaman tidak pernah render.
  // Begitu akun terverifikasi, guard pemilu berlaku penuh lagi.
  const mustVoteFree = ['elections', 'profile', 'settings', 'reset-password'];
  if (chatGateLocked()) mustVoteFree.push('chat'); // BUG #105
  if (ME?.mustVote && !mustVoteFree.includes(slug)) {
    toast(t('mustVote.toast'));
    location.hash = '#/elections';
    slug = 'elections';
  }
  // Chat-gate kunci menu (v8.0.13): akun belum terverifikasi yang membuka
  // rute apa pun selain chat/buku langsung dilempar ke #/chat — pola sama
  // seperti penjaga pemilu wajib di atas (backstop untuk semua jalur
  // navigasi: menu, data-goto, maupun hash yang diketik manual).
  // Foto dulu, baru chat (v8.0.33 — cegah dead-lock seperti bug #105):
  // 'profile' dibolehkan selama gate foto terkunci, supaya pemain bisa
  // mencapai halaman pasang foto; tanpa ini kedua guard saling melempar
  // (#/chat ↔ #/profile) tanpa henti.
  const chatFree = ['chat', 'book', 'reset-password'];
  if (typeof photoGateLocked === 'function' && photoGateLocked()) chatFree.push('profile');
  if (chatGateLocked() && !chatFree.includes(slug)) {
    toast('🔒 Akunmu belum aktif — kirim 1 pesan di chat global dulu.');
    location.hash = '#/chat';
    slug = 'chat';
  }
  // Foto profil wajib (v8.0.33, anti-bot): akun tanpa foto yang membuka
  // rute apa pun selain profil/buku langsung dilempar ke #/profile — pola
  // sama seperti penjaga chat-gate di atas (backstop untuk semua jalur
  // navigasi: menu, data-goto, maupun hash yang diketik manual).
  if (typeof photoGateLocked === 'function' && photoGateLocked() && !['profile', 'book', 'reset-password'].includes(slug)) {
    toast('🔒 Wajib pasang foto profil dulu — buka Profil lalu tekan "Ubah Foto".');
    location.hash = '#/profile';
    slug = 'profile';
  }
  // v7.0.46 (fix #80): render ulang halaman yang sama (mis. habis klik
  // kerja/makan/latih → refreshMe() + route()) harus kembali ke posisi
  // scroll semula — lihat restoreScrollY di atas.
  const restoreY = (lastRoutedSlug === slug) ? (window.scrollY || 0) : null;
  lastRoutedSlug = slug;
  // v7.0.50 ronde 2 (fix #80 — Vincent masih loncat di HP Chrome):
  // restoreScrollY saja TIDAK CUKUP. Terukur di Chromium sungguhan
  // (viewport HP 390×700, /api/* ditunda 300 ms ala jaringan HP):
  // ROUTES.dashboard mengganti #page dengan template skeleton yang JAUH
  // lebih pendek (tinggi 8278 → 6173 px) — browser MENJEPIT scrollY ke
  // maks baru (7402 → 5417) dan frame-frame selama fill masih berjalan
  // ter-paint di posisi terjepit itu (~370 ms, ~2000 px) sebelum
  // restoreScrollY mengembalikannya. Di jaringan cepat render selesai
  // dalam satu frame sehingga tidak terlihat — makanya jsdom (tanpa
  // paint) dan jaringan cepat tidak pernah menangkapnya, tapi di HP
  // Vincent loncatnya kadang-kadang (tergantung latensi saat itu).
  // Perbaikan: JAGA tinggi #page selama render ulang halaman yang sama —
  // minHeight = tinggi sekarang, supaya dokumen tidak pernah menciut dan
  // scrollY tidak pernah terjepit; dibersihkan setelah render selesai,
  // SEBELUM restoreScrollY, supaya tinggi akhir adalah tinggi konten baru
  // (bila konten baru memang lebih pendek, posisi akhir dijepit sekali ke
  // maks baru — itu benar, bukan loncat). Hanya untuk render ulang halaman
  // yang sama (restoreY !== null); pindah halaman tidak diubah.
  const pageEl = document.querySelector('#page');
  let savedMinHeight = '';
  if (restoreY !== null && pageEl) {
    try {
      savedMinHeight = pageEl.style.minHeight || '';
      const h = pageEl.offsetHeight;
      if (h > 0) pageEl.style.minHeight = h + 'px';
    } catch { /* abaikan — fallback ke restoreScrollY saja */ }
  }
  const clearPreservedHeight = () => {
    if (pageEl) { try { pageEl.style.minHeight = savedMinHeight; } catch { /* abaikan */ } }
  };
  $$('#drawer-nav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.route === slug));
  // Bottom navigation HP: tab aktif mengikuti route yang sama.
  $$('#bottom-nav .bottom-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.route === slug));
  // v6.0.0 (Squad F): slug tak dikenal TIDAK LAGI diam-diam jadi
  // dashboard — tampilkan halaman 404 yang jelas + pilihan tujuan.
  const fn = ROUTES[slug] || (() => ROUTES.notfound(slug));
  // v6.0.1: animasi masuk hanya di halaman pertama; pindah tab
  // berikutnya tanpa pageIn (yang bikin seluruh halaman berkedip tiap
  // ganti tab karena innerHTML dipasang ulang).
  // v7.0.1: gantinya transisi halus #page (fade + naik tipis, lihat
  // pageEnter()) — hanya bila ini BUKAN route pertama sesi.
  const wasRouted = appRouted;
  if (appRouted) $('#app').classList.add('routed');
  appRouted = true;
  // Skeleton loading (Tahap 3, §7) — v6.0.1: skeleton HANYA bila halaman
  // lama termuat (>200 ms). Sebelumnya skeleton langsung menimpa isi
  // halaman di tiap route, jadi halaman yang render instan (dashboard)
  // pun berkedip: isi → shimmer → isi. Sekarang halaman lama tetap
  // tampil selama menunggu; skeleton muncul hanya bila konten lama
  // masih terpampang setelah 200 ms (halaman yang await API).
  const prevHtml = $('#page').innerHTML;
  const skelTimer = setTimeout(() => {
    if ($('#page').innerHTML === prevHtml) {
      $('#page').innerHTML = `<div role="status" aria-label="Memuat halaman">
    <div class="skel skel-h"></div>
    <div class="skel skel-p"></div><div class="skel skel-p"></div>
    <div class="skel skel-p" style="width:60%"></div></div>`;
    }
  }, 200);
  Promise.resolve().then(() => fn(arg)).then(() => {
    clearTimeout(skelTimer);
    // v7.0.50 ronde 2 (fix #80): bersihkan minHeight penjaga TINGGI dulu,
    // baru restoreScrollY — supaya pengembalian posisi dijepit ke tinggi
    // konten baru yang sebenarnya (bukan ke tinggi lama yang dijaga).
    clearPreservedHeight();
    // v7.0.46 (fix #80): kembalikan posisi scroll semula — render ulang
    // sudah selesai (dashboard: semua fill sudah allSettled) sehingga
    // tinggi halaman kembali penuh dan posisi bisa dikembalikan utuh.
    if (restoreY !== null) restoreScrollY(restoreY);
    // Aksesibilitas (Tahap 3, §7): setelah halaman termuat, fokus ke judul
    // halaman supaya pembaca layar tahu halaman sudah berganti. Chat poll
    // tidak memanggil route(), jadi fokus tidak dicuri saat mengetik.
    const h = $('#page h2');
    if (h) h.focus({ preventScroll: true });
    // Tutorial awal (v5.2.0): cek tiap pindah halaman — pemain baru yang
    // masuk lewat deep link (bukan dashboard) tetap melihat tutorial
    // begitu sampai di dashboard; di halaman lain tidak dibajak.
    maybeShowTutorial();
    // Penawaran unduh aplikasi (v7.0.50): jaring pengaman bila tutorial
    // selesai tapi pop-up terhalang modal lain saat itu — muncul di
    // dashboard begitu jalannya bersih (sekali per boot + sekali per akun).
    maybeShowDownloadOffer();
    // v7.0.40 (optimasi low-end): halaman baru ter-render — perbarui cache
    // elemen hitung mundur interval 1 detik.
    refreshCountdownCache();
    // v7.0.1: transisi halus antar tab/bagian (bukan route pertama).
    if (wasRouted) pageEnter();
  }).catch((e) => {
    clearTimeout(skelTimer);
    // v7.0.50 ronde 2 (fix #80): bersihkan minHeight penjaga TINGGI juga
    // di jalur gagal — jangan biarkan #page terkunci setinggi konten lama.
    clearPreservedHeight();
    // Halaman gagal dimuat (v5.7.17 — dulu skeleton tidak pernah hilang):
    // skeleton HARUS hilang — ganti dengan error state + tombol COBA LAGI
    // yang memuat ulang datanya (route() lagi, tanpa reload halaman penuh
    // supaya sesi/state tetap). "Muat Ulang Halaman" tetap ada sebagai
    // jalan keluar kedua bila route() pun masih gagal.
    $('#page').innerHTML = `<div class="panel"><h3>⚠️ Gagal memuat halaman</h3><p class="muted">${esc(e.message || 'Koneksi bermasalah.')}</p>
      <p class="muted small">Periksa koneksimu, lalu coba lagi — tidak perlu memuat ulang seluruh game.</p>
      <div class="row"><button class="btn-gold" type="button" data-retry="1">🔄 COBA LAGI</button>
      <button class="btn-ghost" type="button" data-reload="1">Muat Ulang Halaman</button></div></div>`;
    // v7.0.46 (fix #80): halaman gagal pun tetap kembali ke posisi semula.
    if (restoreY !== null) restoreScrollY(restoreY);
    // v7.0.1: error state juga masuk dengan transisi yang sama.
    if (wasRouted) pageEnter();
  });
}
// ---------- HALAMAN 404 ----------
// v6.0.0 (Squad F): slug tak dikenal tidak lagi diam-diam jadi dashboard.
ROUTES.notfound = async (slug) => {
  $('#page').innerHTML = page('HALAMAN TIDAK DITEMUKAN', '', `
  <div class="panel"><div class="empty"><div class="big-ico">🧭</div>
  <h3>Halaman "#/${esc(slug || '')}" tidak ditemukan</h3>
  <p class="muted">Tautan ini mungkin sudah berubah atau salah ketik. Pilih tujuanmu:</p>
  <div class="row" style="justify-content:center">
    <button class="btn-gold" type="button" data-goto="#/dashboard">🏠 Kembali ke Dashboard</button>
    <button class="btn-ghost" type="button" data-goto="#/book">📖 Buka Buku Panduan</button>
  </div></div></div>`);
};

// ---------- HALAMAN BANNED + BANDING ----------
async function renderBannedPage() {
  const u = ME.user;
  $('#page').innerHTML = page('⛔ AKUN DIBANNED', '', `
  <div class="panel"><div class="empty"><div class="big-ico">⛔</div>
  <h3>Akun ini dibanned</h3>
  <p class="muted">Alasan: ${esc(u.banned_reason || 'tidak dicantumkan')}</p>
  <p class="muted">Akunmu tidak bisa masuk ke game sampai admin mencabut ban ini. Kamu bisa mengajukan banding — admin akan meninjaunya dan membalas di halaman ini juga.</p>
  <div class="row" style="justify-content:center">
    <button class="btn-gold" id="btn-appeal" type="button">📝 AJUKAN BANDING</button>
    <button class="btn-danger" id="btn-banned-logout" type="button">KELUAR</button>
  </div></div></div>
  <div id="appeal-area"></div>`);
  $('#btn-banned-logout').onclick = logout;
  $('#btn-appeal').onclick = () => showAppealForm();
  let appeals = [];
  try { const d = await api('/api/appeals/mine'); appeals = d.appeals || []; }
  catch { /* sesi habis — form banding akan menampilkan error saat kirim */ }
  renderAppealArea(appeals);
}

function renderAppealArea(appeals) {
  const area = $('#appeal-area');
  if (!area) return;
  const active = appeals.find((a) => a.status === 'menunggu');
  const last = appeals[0];
  if (active) {
    area.innerHTML = `<div class="panel"><h3>📝 BANDINGMU — MENUNGGU DITINJAU</h3>
      <p class="muted small">Diajukan ${fmtDate(active.created_at)} · Alasan ban: ${esc(active.ban_reason || '—')}</p>
      <div>${active.messages.map((m) => `
        <div class="msg"><div class="msg-avatar">${m.sender_role === 'admin' ? '🛡' : esc((ME.citizen.username || '?')[0].toUpperCase())}</div>
        <div class="msg-body"><div class="msg-head"><span class="msg-name">${m.sender_role === 'admin' ? 'Admin' : esc(ME.citizen.username)}</span><span class="msg-time">${fmtTime(m.created_at)}</span></div>
        <div class="msg-bubble">${esc(m.text)}</div></div></div>`).join('')}</div>
      <div class="chat-input"><input id="appeal-reply" aria-label="Tulis balasan untuk admin" placeholder="Tulis balasan untuk admin..." maxlength="1000" autocomplete="off">
      <button class="btn-gold" id="btn-appeal-reply" type="button">KIRIM</button></div></div>`;
    const send = async () => {
      const input = $('#appeal-reply');
      const text = input.value.trim();
      if (!text) return;
      try { await post('/api/appeals/' + active.id + '/message', { text }); toast('Balasan terkirim.'); renderBannedPage(); }
      catch (e) { toast(e.message); }
    };
    $('#btn-appeal-reply').onclick = send;
    $('#appeal-reply').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    return;
  }
  if (last && last.status === 'diterima') {
    area.innerHTML = `<div class="panel"><div class="empty"><div class="big-ico">✅</div>
      <h3>Bandingmu DITERIMA</h3><p class="muted">Admin mencabut ban akunmu. Kamu bisa masuk ke game lagi.</p>
      <button class="btn-gold" id="btn-appeal-enter" type="button">MASUK KE GAME</button></div></div>`;
    $('#btn-appeal-enter').onclick = async () => { await refreshMe(); location.hash = '#/dashboard'; route(); };
    return;
  }
  if (last && last.status === 'ditolak') {
    area.innerHTML = `<div class="panel"><h3>❌ BANDING DITOLAK</h3>
      <p class="muted">Admin menolak bandingmu (${fmtDate(last.decided_at)}). Kamu boleh mengajukan banding baru dengan penjelasan yang lebih lengkap — tekan AJUKAN BANDING di atas.</p></div>`;
  }
  // Tidak ada banding aktif → tombol AJUKAN BANDING di atas membuka form.
}

function showAppealForm() {
  const area = $('#appeal-area');
  if (!area) return;
  area.innerHTML = `<div class="panel"><h3>📝 AJUKAN BANDING</h3>
    <p class="muted small">Jelaskan kenapa ban ini seharusnya dicabut. Admin akan membalasmu di halaman ini juga.</p>
    <label>ALASAN / PENJELASAN (minimal 10 karakter)<textarea id="appeal-text" rows="4" maxlength="2000" placeholder="Contoh: Saya tidak pernah memakai cheat..."></textarea></label>
    <div class="row"><button class="btn-gold" id="btn-appeal-submit" type="button">KIRIM BANDING</button></div></div>`;
  $('#btn-appeal-submit').onclick = async () => {
    const text = $('#appeal-text').value.trim();
    try {
      await post('/api/appeals', { text });
      toast('Banding terkirim. Admin akan meninjaunya.');
      renderBannedPage();
    } catch (e) { toast(e.message); }
  };
}

const page = (title, sub, body) => `
  <div class="page-hero"><div class="page-hero-text"><h2 tabindex="-1">${title}</h2>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div></div>
  ${(typeof photoGateBannerHtml === 'function' ? photoGateBannerHtml() : '')}
  ${ME?.chatVerified === false ? `<div class="chat-gate-banner" id="chat-gate-banner" role="alert"><b>🔒 AKUNMU BELUM AKTIF</b> — kirim 1 pesan di chat global untuk mulai main. <button class="btn-gold btn-sm" type="button" data-goto="#/chat">BUKA CHAT GLOBAL</button></div>` : ''}
  ${body}`;

const emptyState = (ico, title, sub) => `
  <div class="panel"><div class="empty"><div class="big-ico">${ico}</div>
  <h3>${title}</h3><p class="muted">${sub}</p></div></div>`;

// Kutipan pembuka tiap babak KRONIKMU + petunjuk tugas Babak I (teks tampilan
// saja — bukan mekanik; angka hadiah/syarat tetap dari server).
const CHRONICLE_QUOTES = {
  1: 'Tak ada yang mulai dari nol. Setiap hari negara memberi setiap warga sedikit emas, sedikit uang, dan sedikit pengalaman.',
  2: 'Warga yang aktif dikenal di mana-mana — di pasar, di jalan, dan di obrolan.',
  3: 'Uang tidak tidur. Bangun usahamu selagi yang lain masih bermimpi.',
  4: 'Negara ini milik mereka yang mau bersuara — di parlemen, bukan di pinggir jalan.',
  5: 'Sejarah ditulis oleh mereka yang berani maju ke garis depan.',
};
const TASK_HINTS = {
  claim: 'Ketuk ikon peti di kiri atas, di samping tombol menu — peti berdenyut emas bila pasokan hari ini belum diambil. Peti terisi sekali sehari.',
  job: 'Buka halaman Pekerjaan dari menu dan ambil lowongan yang tersedia di wilayahmu.',
  shift: 'Kerjakan satu shift penuh di pekerjaanmu — butuh 100 energi penuh. Shift sebagian tetap memberi XP dan gaji sebanding, tapi TIDAK menyelesaikan tugas ini.',
  train: 'Latih satu atribut di bawah ini — biayanya beberapa emas.',
  eat: 'Ketuk salah satu kartu MAKANAN di bawah untuk mengisi energi.',
  map: 'Buka Peta Dunia dari menu dan lihat wilayah-wilayah yang ada.',
  market: 'Buka Ekonomi dari menu dan lihat-lihat barang yang dijual.',
  country: 'Buka halaman Negara dari menu.',
  explore: 'Buka Peta Dunia dari menu dan lihat wilayah-wilayah lain — tidak perlu bepergian.',
  buy: 'Beli satu barang apa pun di Pasar Lokal atau Pasar Global.',
  sell: 'Pasang satu penawaran jual di Pasar Lokal — barangmu sendiri, harga bebas.',
  chat5: 'Tulis 5 pesan obrolan (masing-masing minimal 3 kata, jeda 30 detik dihitung).',
  company: 'Dirikan perusahaanmu sendiri — butuh 100 emas (kumpulkan dari misi, pasokan harian, dan jualan).',
  fx: 'Buka halaman Valas: cetak Rupiah dari emas, atau pasang satu penawaran jual/beli emas.',
  level5: 'Naik ke Level 5 lewat XP: shift, latihan, misi harian, dan pasokan harian.',
  party: 'Gabung partai yang terbuka, atau dirikan partaimu sendiri (Level 10 + 50 emas). Bila partaimu memakai pendaftaran, lamaran berstatus "Menunggu" sampai ketua/sekretaris menyetujui.',
  law: 'Usulkan undang-undang di halaman Parlemen (butuh kursi parlemen — gabung partai dulu).',
  vote: 'Ikut memilih saat ada pemilu atau voting undang-undang di halaman Parlemen / Pemilu.',
  attack: 'Serang dari garis depan saat ada perang aktif — harus berada di wilayah perang, butuh 10–50 energi + 1 senjata.',
  article: 'Dirikan koran (5 emas), lalu tulis dan terbitkan satu artikel di halaman Pers.',
};
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];

// ---------- OVERLAY KRONIK DI DASHBOARD (v6.0.40) ----------
// Bila masih ada babak Kronik yang belum selesai (done < total) ATAU
// sudah selesai tapi hadiahnya belum diklaim, tampilkan kartu menonjol di
// atas dashboard: babak aktif pertama, progres tugas, hadiah emas, tombol
// "Lanjutkan Kronik" ke #/chronicle. Sumber data: GET /api/chronicle —
// diambil SENDIRI di sini (bukan memakai fetch kartu #kronik-card), supaya
// overlay tetap muncul walau pemain pernah menekan "LEWATI PELATIHAN"
// (tombol itu hanya menyembunyikan kartu lewat localStorage
// parlementer_kronik_hide, dan saat kartu disembunyikan fetch kroniknya
// dilewati). Keputusan bos 19:40 WIB: "kronikmu wajib diselesaikan, jadi
// overlay nya muncul" — overlay adalah pengingat wajib, bukan kartu yang
// bisa disembunyikan permanen. Tutup (X) hanya menyembunyikan untuk sesi
// ini (Set di memori — reload/login berikutnya muncul lagi selama masih
// ada babak yang belum selesai/diklaim). Gagal fetch = slot tetap kosong
// (tanpa overlay palsu). Murni tampilan: aturan, tugas, hadiah, dan tombol
// LEWATI di kartu tidak diubah.
async function maybeShowChronicleOverlay() {
  const slot = $('#kronik-overlay-slot');
  if (!slot) return;
  let d;
  try { d = await api('/api/chronicle'); } catch { return; }
  const pending = (d.chapters || []).find((cc) => cc.done < cc.total || !cc.claimed);
  if (!pending || dismissedChronicleOverlays.has(pending.chapter)) { slot.innerHTML = ''; return; }
  const roman = ROMAN[pending.chapter - 1] || pending.chapter;
  const ready = pending.done === pending.total && !pending.claimed;
  slot.innerHTML = `
  <div class="panel kronik-overlay" id="kronik-overlay" role="alert">
    <div class="panel-head"><h3>${t('dash.kronikOverlay.title')}</h3><button class="btn-text" type="button" data-kronik-dismiss="${pending.chapter}" aria-label="${esc(t('dash.kronikOverlay.close'))}">✕</button></div>
    <p class="muted small" style="margin:6px 0">${t('dash.kronikOverlay.chapter', { n: roman, title: esc(pending.title) })}</p>
    <p style="margin:6px 0">${t('dash.kronikOverlay.progress', { done: pending.done, total: pending.total })} · ${t('dash.kronikOverlay.reward', { n: pending.reward })}</p>
    ${ready ? `<p class="teal-text small">${t('dash.kronikOverlay.claimReady')}</p>` : ''}
    <button class="btn-gold btn-sm" type="button" data-kronik-guide="1">${t('dash.kronikGuide.cta')}</button>
  </div>`;
  slot.querySelector('[data-kronik-dismiss]')?.addEventListener('click', () => {
    dismissedChronicleOverlays.add(pending.chapter);
    slot.innerHTML = '';
  });
}

// ---------- PANDUAN PANAH KRONIK (v7.0.15) ----------
// "Selesaikan Kronikmu" (perintah pemilik 30 Nov 2026 05:35 WIB): panduan
// langkah demi langkah — BUKAN sekadar dilempar ke #/chronicle. Mesin
// mengambil tugas pertama yang BELUM selesai dari babak aktif
// (GET /api/chronicle), navigasi ke route tugas itu, lalu menunjuk elemen
// target dengan panah berdenyut + gelembung penjelasan. Selesai satu tugas
// (terdeteksi lewat polling /api/chronicle tiap 2 detik) → otomatis lanjut
// ke tugas belum selesai berikutnya. Babak selesai tapi belum diklaim →
// panah menunjuk tombol KLAIM. Semua babak selesai + diklaim → gelembung
// ucapan selesai. "Lewati panduan" menghentikan kapan saja (sesi ini saja;
// TIDAK menyentuh penanda sembunyi kartu Kronik di localStorage dan TIDAK
// mengubah overlay Kronik biasa maupun kartu Kronik).
// Tugas pasif / tanpa target langsung (level5; vote bila tidak ada pemilu
// atau voting UU aktif; attack bila tidak ada perang aktif; law bila bukan
// anggota parlemen) TIDAK ditunjuk ke tempat kosong — tampil gelembung
// penjelasan + tombol "Lanjut ke tugas berikut". Bila elemen target tidak
// ditemukan setelah menunggu wajar, tampil gelembung yang sama (alasan
// notFound) + tombol lanjut. Murni tampilan + navigasi: aturan, tugas,
// dan hadiah Kronik tidak diubah.
const KRONIK_GUIDE_TASKS = {
  // route + selector target — SEMUA selector diverifikasi ada di kode
  // (lihat ROUTES terkait); :not([disabled]) supaya tombol yang sedang
  // tidak bisa dipakai tidak ditunjuk.
  claim: { route: '#/dashboard', sel: '#btn-crate' },
  job: { route: '#/jobs', sel: '[data-apply]' },
  shift: { route: '#/jobs', sel: '#btn-shift:not([disabled])' },
  train: { route: '#/dashboard', sel: '[data-train]:not([disabled])' },
  eat: { route: '#/dashboard', sel: '#dash-food [data-eat]:not([disabled])' },
  map: { route: '#/map', sel: '#big-map' },
  explore: { route: '#/map', sel: '#big-map' },
  market: { route: '#/market', sel: '[data-buy]' },
  buy: { route: '#/market', sel: '[data-buy]' },
  sell: { route: '#/market', sel: '#btn-sell' },
  country: { route: '#/country', sel: '#page .panel' },
  chat5: { route: '#/chat', sel: '#chat-text' },
  company: { route: '#/companies', sel: '[data-found]' },
  fx: { route: '#/fx', sel: '#btn-mint' },
  level5: { passive: 'passiveLevel5' },
  party: { route: '#/parties', sel: '[data-join]' },
  law: { route: '#/parliament', sel: '#btn-law', needsMp: true },
  vote: {
    tries: [
      { route: '#/elections', sel: '[data-pvote], [data-evote]' },
      { route: '#/parliament', sel: '[data-vote]' },
    ],
    passive: 'passiveVote',
  },
  attack: { special: 'attack' },
  article: { route: '#/press', sel: '[data-goto="#/press/new"]' },
};
let kronikGuide = null;

function kronikGuideLayer() {
  let layer = document.getElementById('kronik-guide-layer');
  if (layer) return layer;
  layer = document.createElement('div');
  layer.id = 'kronik-guide-layer';
  layer.hidden = true;
  layer.innerHTML = '<div id="kronik-guide-dim"></div>'
    + '<div id="kronik-guide-arrow" aria-hidden="true">⬇</div>'
    + '<div id="kronik-guide-bubble" role="dialog" aria-live="polite"></div>';
  document.body.appendChild(layer);
  layer.querySelector('#kronik-guide-bubble').addEventListener('click', (e) => {
    if (e.target?.closest?.('[data-kg-skip]')) { stopKronikGuide(); return; }
    if (e.target?.closest?.('[data-kg-next]')) { kronikGuideSkipCurrent(); }
  });
  return layer;
}

// Langkah berikutnya: babak pertama (urut) yang masih punya tugas belum
// selesai dan belum dilewati di sesi ini; bila babak itu sudah selesai
// semua tapi belum diklaim → langkah klaim. null = tidak ada langkah
// actionable lagi.
function kronikGuideNextStep(d) {
  const skipped = kronikGuide?.skipped || new Set();
  for (const cc of (d.chapters || [])) {
    if (cc.done < cc.total) {
      const t = cc.tasks.find((x) => !x.done && !skipped.has(x.key));
      if (t) return { kind: 'task', chapter: cc, task: t };
      continue;
    }
    if (!cc.claimed) return { kind: 'claim', chapter: cc };
  }
  return null;
}

async function startKronikGuide() {
  if (kronikGuide?.active) return;
  let d;
  try { d = await api('/api/chronicle'); } catch { return; }
  kronikGuide = {
    active: true, skipped: new Set(), stepToken: 0,
    currentKey: null, currentChapter: null, chapterObj: null, taskObj: null,
    mode: null, currentSel: null, targetEl: null, pollTimer: null, hashTimer: null,
  };
  kronikGuideLayer().hidden = false;
  window.addEventListener('hashchange', kronikGuideOnRouteChange);
  window.addEventListener('scroll', kronikGuideReposition, true);
  window.addEventListener('resize', kronikGuideReposition);
  startKronikGuidePoller();
  await advanceKronikGuide(d);
}

async function advanceKronikGuide(chData) {
  if (!kronikGuide?.active) return;
  const token = ++kronikGuide.stepToken;
  let d = chData;
  if (!d) { try { d = await api('/api/chronicle'); } catch { stopKronikGuide(); return; } }
  if (!kronikGuide?.active || token !== kronikGuide.stepToken) return;
  const step = kronikGuideNextStep(d);
  if (!step) {
    const allDone = (d.chapters || []).every((c) => c.done === c.total && c.claimed);
    if (allDone) showKronikGuideCenter('dash.kronikGuide.done');
    else showKronikGuideCenter('dash.kronikGuide.allSkipped');
    return;
  }
  kronikGuide.chapterObj = step.chapter;
  kronikGuide.taskObj = step.task || null;
  if (step.kind === 'claim') {
    kronikGuide.currentKey = null;
    kronikGuide.currentChapter = step.chapter.chapter;
    kronikGuide.mode = 'claim';
    kronikGuide.currentSel = `[data-chronicle="${step.chapter.chapter}"]`;
    const el = await kronikGuideWaitFor('#/chronicle', kronikGuide.currentSel, token);
    if (!kronikGuide?.active || token !== kronikGuide.stepToken) return;
    if (el) kronikGuidePointAt(el, token);
    else showKronikGuideExplain('notFound');
    return;
  }
  kronikGuide.currentKey = step.task.key;
  kronikGuide.currentChapter = step.chapter.chapter;
  await kronikGuideRunStep(step.chapter, step.task, token);
}

async function kronikGuideRunStep(chapter, task, token) {
  const def = KRONIK_GUIDE_TASKS[task.key] || {};
  // Tugas murni pasif (tanpa route/target): langsung gelembung penjelasan.
  if (def.passive && !def.route && !def.tries && !def.special) { showKronikGuideExplain(def.passive); return; }
  // law: hanya anggota parlemen yang bisa mengusulkan (server 403 bila
  // bukan MP) — cek dulu supaya tidak menunjuk tombol yang pasti ditolak.
  if (def.needsMp) {
    try {
      const p = await api('/api/parliament');
      if (!kronikGuide?.active || token !== kronikGuide.stepToken) return;
      if (!p.isMp) { showKronikGuideExplain('passiveLaw'); return; }
    } catch { /* gagal cek → tetap tunjuk tombolnya */ }
  }
  if (def.special === 'attack') { await kronikGuideRunAttack(chapter, task, token); return; }
  const tries = def.tries || [{ route: def.route, sel: def.sel }];
  for (const tr of tries) {
    const el = await kronikGuideWaitFor(tr.route, tr.sel, token);
    if (!kronikGuide?.active || token !== kronikGuide.stepToken) return;
    if (el) {
      kronikGuide.mode = 'point';
      kronikGuide.currentSel = tr.sel;
      kronikGuidePointAt(el, token);
      return;
    }
  }
  showKronikGuideExplain(def.passive || 'notFound');
}

async function kronikGuideRunAttack(chapter, task, token) {
  const here = location.hash.replace(/^#\/?/, '') || 'dashboard';
  // Sudah di halaman detail perang? Cari tombol serang / terbang ke sana.
  if (here.startsWith('war/')) {
    const atk = document.querySelector('[data-attack]');
    const fly = document.querySelector('[data-goto^="#/regions/"]');
    const el = atk || fly;
    if (el) {
      kronikGuide.mode = 'point';
      kronikGuide.currentSel = atk ? '[data-attack]' : '[data-goto^="#/regions/"]';
      kronikGuidePointAt(el, token);
      return;
    }
    showKronikGuideExplain('passiveFront');
    return;
  }
  // Daftar perang: tunjuk front aktif pertama (BUKA FRONT).
  const el = await kronikGuideWaitFor('#/war', '[data-goto^="#/war/"]', token);
  if (!kronikGuide?.active || token !== kronikGuide.stepToken) return;
  if (el) {
    kronikGuide.mode = 'point';
    kronikGuide.currentSel = '[data-goto^="#/war/"]';
    kronikGuidePointAt(el, token);
    return;
  }
  showKronikGuideExplain('passiveAttack');
}

// Elemen dianggap "muncul" bila ada di DOM dan tidak disembunyikan (cek
// gaya terkomputasi ke atas sampai body — display:none di leluhur ikut
// terhitung). getClientRects() TIDAK dipakai: jsdom (tes DOM) tidak punya
// layout sehingga selalu mengembalikan daftar kosong, padahal elemennya
// ada dan terlihat di browser sungguhan.
function kronikGuideElVisible(el) {
  if (!el || !document.contains(el)) return false;
  let n = el;
  while (n && n !== document.body) {
    if (n.hasAttribute && n.hasAttribute('hidden')) return false;
    try {
      const cs = window.getComputedStyle(n);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse')) return false;
    } catch { /* abaikan */ }
    n = n.parentElement;
  }
  return true;
}

// Navigasi ke route (bila belum di sana) lalu tunggu selector muncul
// (maks ~8 detik, cek tiap 300 ms). Token membuat penantian basi batal
// begitu panduan maju ke langkah lain.
async function kronikGuideWaitFor(route, sel, token) {
  // Pertahanan: tugas tanpa pemetaan (route/sel kosong) tidak boleh
  // melempar — kembalikan null supaya pemandu menampilkan gelembung
  // penjelasan, bukan macet.
  if (!route || !sel) return null;
  const want = route.replace(/^#\/?/, '') || 'dashboard';
  const here = (location.hash.replace(/^#\/?/, '') || 'dashboard');
  if (here !== want) location.hash = route;
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    if (!kronikGuide?.active || token !== kronikGuide.stepToken) return null;
    const el = document.querySelector(sel);
    if (kronikGuideElVisible(el)) return el;
    await apiSleep(300);
  }
  if (!kronikGuide?.active || token !== kronikGuide.stepToken) return null;
  const el = document.querySelector(sel);
  return kronikGuideElVisible(el) ? el : null;
}

function kronikGuidePointAt(el, token) {
  document.querySelectorAll('.kronik-guide-target').forEach((x) => x.classList.remove('kronik-guide-target'));
  el.classList.add('kronik-guide-target');
  kronikGuide.targetEl = el;
  try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* abaikan */ }
  kronikGuideRenderBubble();
  kronikGuidePosition();
  // Posisikan sekali lagi setelah scroll mereda.
  setTimeout(() => { if (kronikGuide?.active && token === kronikGuide.stepToken) kronikGuidePosition(); }, 500);
}

function kronikGuideRenderBubble() {
  const bubble = kronikGuideLayer().querySelector('#kronik-guide-bubble');
  const chapter = kronikGuide.chapterObj || {};
  const task = kronikGuide.taskObj;
  const roman = ROMAN[(chapter.chapter || 1) - 1] || chapter.chapter;
  const stepTitle = task
    ? t('dash.kronikGuide.step', { n: roman, task: task.label })
    : t('dash.kronikOverlay.chapter', { n: roman, title: chapter.title || '' });
  const hint = task ? (TASK_HINTS[task.key] || '') : '';
  const claimTxt = !task && chapter.reward ? t('dash.kronikGuide.claimStep', { n: chapter.reward }) : '';
  bubble.innerHTML = `<p class="kg-step">${esc(stepTitle)}</p>`
    + (hint ? `<p class="muted small" style="margin:4px 0">${esc(hint)}</p>` : '')
    + (claimTxt ? `<p class="small" style="margin:4px 0">${esc(claimTxt)}</p>` : '')
    + `<div class="row"><button class="btn-gold btn-sm" type="button" data-kg-skip>${esc(t('dash.kronikGuide.skip'))}</button></div>`;
  bubble.hidden = false;
}

// Gelembung penjelasan di TENGAH layar (tanpa panah / tanpa target) untuk
// tugas pasif atau target yang tidak ditemukan.
function showKronikGuideExplain(reasonKey) {
  if (!kronikGuide?.active) return;
  kronikGuide.mode = 'explain';
  kronikGuide.targetEl = null;
  document.querySelectorAll('.kronik-guide-target').forEach((x) => x.classList.remove('kronik-guide-target'));
  const layer = kronikGuideLayer();
  layer.querySelector('#kronik-guide-arrow').style.display = 'none';
  const bubble = layer.querySelector('#kronik-guide-bubble');
  const chapter = kronikGuide.chapterObj || {};
  const task = kronikGuide.taskObj;
  const roman = ROMAN[(chapter.chapter || 1) - 1] || chapter.chapter;
  const stepTitle = task
    ? t('dash.kronikGuide.step', { n: roman, task: task.label })
    : t('dash.kronikOverlay.chapter', { n: roman, title: chapter.title || '' });
  bubble.innerHTML = `<p class="kg-step">${esc(stepTitle)}</p>`
    + `<p class="small" style="margin:4px 0">${esc(t('dash.kronikGuide.' + reasonKey))}</p>`
    + `<div class="row"><button class="btn-gold btn-sm" type="button" data-kg-next>${esc(t('dash.kronikGuide.next'))}</button>`
    + `<button class="btn-ghost btn-sm" type="button" data-kg-skip>${esc(t('dash.kronikGuide.skip'))}</button></div>`;
  bubble.style.left = '50%';
  bubble.style.top = '50%';
  bubble.style.transform = 'translate(-50%, -50%)';
  bubble.hidden = false;
}

// Gelembung tengah layar untuk akhir panduan (semua selesai / sisa tugas
// hanya yang pasif dan sudah dilewati).
function showKronikGuideCenter(bodyKey) {
  if (!kronikGuide?.active) return;
  kronikGuide.mode = 'done';
  kronikGuide.currentKey = null;
  kronikGuide.currentChapter = null;
  kronikGuide.targetEl = null;
  document.querySelectorAll('.kronik-guide-target').forEach((x) => x.classList.remove('kronik-guide-target'));
  const layer = kronikGuideLayer();
  layer.querySelector('#kronik-guide-arrow').style.display = 'none';
  const bubble = layer.querySelector('#kronik-guide-bubble');
  bubble.innerHTML = `<p class="kg-step">📖 KRONIKMU</p>`
    + `<p class="small" style="margin:4px 0">${esc(t(bodyKey))}</p>`
    + `<div class="row"><button class="btn-gold btn-sm" type="button" data-kg-skip>${esc(t('dash.kronikGuide.skip'))}</button></div>`;
  bubble.style.left = '50%';
  bubble.style.top = '50%';
  bubble.style.transform = 'translate(-50%, -50%)';
  bubble.hidden = false;
}

function kronikGuidePosition() {
  if (!kronikGuide?.active) return;
  const layer = kronikGuideLayer();
  const arrow = layer.querySelector('#kronik-guide-arrow');
  const bubble = layer.querySelector('#kronik-guide-bubble');
  if (kronikGuide.mode !== 'point' && kronikGuide.mode !== 'claim') { arrow.style.display = 'none'; return; }
  const el = kronikGuide.targetEl;
  if (!el || !document.contains(el)) { arrow.style.display = 'none'; return; }
  const raw = el.getBoundingClientRect();
  // jsdom (tes DOM) tidak punya layout: rect semua nol. Panah tetap
  // ditampilkan — pakai posisi elemen bila ada, fallback tengah-atas layar.
  const r = (raw.width === 0 && raw.height === 0 && raw.left === 0 && raw.top === 0)
    ? { left: window.innerWidth / 2 - 10, top: 120, width: 20, height: 20, bottom: 140, right: window.innerWidth / 2 + 10 }
    : { left: raw.left, top: raw.top, width: raw.width || 20, height: raw.height || 20, bottom: raw.top + (raw.height || 20), right: raw.left + (raw.width || 20) };
  arrow.style.display = 'block';
  arrow.textContent = '⬇';
  const cx = Math.min(Math.max(r.left + r.width / 2, 24), window.innerWidth - 24);
  arrow.style.left = (cx - 17) + 'px';
  arrow.style.top = Math.max(4, r.top - 44) + 'px';
  const bw = Math.min(320, window.innerWidth * 0.92);
  const left = Math.min(Math.max(cx - bw / 2, 8), window.innerWidth - bw - 8);
  const bh = bubble.offsetHeight || 140;
  let top = r.bottom + 12;
  if (top + bh > window.innerHeight - 8) top = r.top - 12 - bh;
  if (top < 8) top = 8;
  bubble.style.left = left + 'px';
  bubble.style.top = top + 'px';
  bubble.style.transform = 'none';
}

let kronikGuideRaf = 0;
function kronikGuideReposition() {
  if (!kronikGuide?.active || kronikGuideRaf) return;
  kronikGuideRaf = requestAnimationFrame(() => { kronikGuideRaf = 0; kronikGuidePosition(); });
}

// Pemain pindah halaman di tengah panduan: tunjuk ulang target bila ada
// di halaman baru (mis. kembali ke route tugas, atau masuk detail perang
// setelah menekan BUKA FRONT); bila target tidak ada di halaman ini,
// sembunyikan panah — gelembung tetap menjelaskan tugasnya.
function kronikGuideOnRouteChange() {
  if (!kronikGuide?.active) return;
  clearTimeout(kronikGuide.hashTimer);
  kronikGuide.hashTimer = setTimeout(() => {
    if (!kronikGuide?.active) return;
    if (kronikGuide.mode !== 'point' && kronikGuide.mode !== 'claim') return;
    const here = location.hash.replace(/^#\/?/, '') || 'dashboard';
    if (kronikGuide.currentKey === 'attack' && here.startsWith('war/')) {
      const token = ++kronikGuide.stepToken;
      kronikGuideRunAttack(kronikGuide.chapterObj, kronikGuide.taskObj, token);
      return;
    }
    const el = kronikGuide.currentSel ? document.querySelector(kronikGuide.currentSel) : null;
    if (kronikGuideElVisible(el)) {
      kronikGuidePointAt(el, kronikGuide.stepToken);
    } else {
      document.querySelectorAll('.kronik-guide-target').forEach((x) => x.classList.remove('kronik-guide-target'));
      kronikGuide.targetEl = null;
      kronikGuideLayer().querySelector('#kronik-guide-arrow').style.display = 'none';
    }
  }, 700);
}

async function kronikGuideSkipCurrent() {
  if (!kronikGuide?.active) return;
  if (kronikGuide.currentKey) kronikGuide.skipped.add(kronikGuide.currentKey);
  await advanceKronikGuide();
}

// Polling penyelesaian: tiap 2 detik cek /api/chronicle — bila tugas yang
// sedang dipandu sudah selesai (atau babak sudah diklaim), toast + lanjut
// otomatis ke langkah berikutnya. Juga menunjuk ulang target bila halaman
// di-render ulang dan node target lama terlepas dari DOM.
function startKronikGuidePoller() {
  kronikGuideStopPoller();
  kronikGuide.pollTimer = setInterval(async () => {
    if (!kronikGuide?.active) return;
    let d;
    try { d = await api('/api/chronicle'); } catch { return; }
    if (!kronikGuide?.active) return;
    if (kronikGuide.currentKey) {
      const doneNow = (d.chapters || []).some((cc) => cc.tasks.some((x) => x.key === kronikGuide.currentKey && x.done));
      if (doneNow) { toast(t('dash.kronikGuide.taskDone')); await advanceKronikGuide(d); return; }
    } else if (kronikGuide.currentChapter) {
      const cc = (d.chapters || []).find((x) => x.chapter === kronikGuide.currentChapter);
      if (cc && cc.done === cc.total && cc.claimed) { toast(t('dash.kronikGuide.taskDone')); await advanceKronikGuide(d); return; }
    }
    if ((kronikGuide.mode === 'point' || kronikGuide.mode === 'claim') && kronikGuide.targetEl && !document.contains(kronikGuide.targetEl)) {
      const el = kronikGuide.currentSel ? document.querySelector(kronikGuide.currentSel) : null;
      if (kronikGuideElVisible(el)) kronikGuidePointAt(el, kronikGuide.stepToken);
    }
  }, 2000);
}

function kronikGuideStopPoller() {
  if (kronikGuide?.pollTimer) { clearInterval(kronikGuide.pollTimer); kronikGuide.pollTimer = null; }
}

function stopKronikGuide() {
  if (!kronikGuide) return;
  kronikGuide.active = false;
  kronikGuide.stepToken++;
  kronikGuideStopPoller();
  clearTimeout(kronikGuide.hashTimer);
  window.removeEventListener('hashchange', kronikGuideOnRouteChange);
  window.removeEventListener('scroll', kronikGuideReposition, true);
  window.removeEventListener('resize', kronikGuideReposition);
  document.querySelectorAll('.kronik-guide-target').forEach((x) => x.classList.remove('kronik-guide-target'));
  const layer = document.getElementById('kronik-guide-layer');
  if (layer) layer.hidden = true;
  kronikGuide = null;
}

// ---------- DASHBOARD ----------
// Render progresif (perbaikan lag dashboard): kerangka dari data ME (hero,
// level, energi, kelelahan, dompet, latihan) tampil LANGSUNG tanpa menunggu
// fetch — tiga panel yang butuh API (misi, kronik, makanan) diisi begitu
// masing-masing selesai, bukan menunggu semuanya. Sebelumnya seluruh
// halaman menunggu Promise.all 3 endpoint, jadi satu endpoint yang lambat
// (cold start / CPU server sibuk, mis. bcrypt saat pemain lain login)
// menahan semua konten di balik skeleton kosong. Pengukuran lokal: tiap
// endpoint ~2–4 ms hangat (dashboard Promise.all ~15 ms) — jadi lambatnya
// di live bukan query-nya, melainkan stall server + render all-or-nothing;
// perbaikan ini menghilangkan bagian render-nya.
// ---------- OVERLAY PEMILU DI DASHBOARD (v6.0.40) ----------
// Bila ada pemilu AKTIF (status 'open') di negara pemain, tampilkan kartu
// menonjol di atas dashboard: jenis pemilu, negara, sisa waktu, tombol
// "Lihat & Pilih" ke #/elections. Sumber data: GET /api/elections —
// server HANYA mengembalikan pemilu negara pemain sendiri, jadi pemilu
// negara lain tidak pernah tampil. Bila ada dua pemilu aktif (parlemen +
// presiden), yang ditampilkan yang paling cepat ditutup. Tutup (X) hanya
// menyembunyikan untuk sesi ini (Set di memori — reload/login berikutnya
// muncul lagi selama pemilu masih aktif). Gagal fetch = slot tetap kosong
// (tanpa overlay palsu). Murni tampilan: aturan, jadwal, hak pilih, dan
// hasil pemilu tidak diubah.
async function maybeShowElectionOverlay() {
  const slot = $('#election-overlay-slot');
  if (!slot) return;
  let d;
  try { d = await api('/api/elections'); } catch { return; }
  const open = (d.elections || [])
    .filter((e) => e.status === 'open')
    .sort((a, b) => Number(a.closes_at) - Number(b.closes_at))[0];
  if (!open || dismissedElectionOverlays.has(open.id)) { slot.innerHTML = ''; return; }
  const typeLabel = open.type === 'parliament' ? t('dash.election.parliament') : t('dash.election.president');
  const countryName = d.country ? d.country.name : '';
  const closesMs = Number(open.closes_at) - Date.now();
  const countdownHtml = `<span data-election-countdown data-closes-at="${Number(open.closes_at)}">${fmtCountdown(closesMs)}</span>`;
  slot.innerHTML = `
  <div class="panel election-overlay" id="election-overlay" role="alert">
    <div class="panel-head"><h3>${t('dash.election.title', { type: typeLabel })}</h3><button class="btn-text" type="button" data-election-dismiss="${open.id}" aria-label="${esc(t('dash.election.close'))}">✕</button></div>
    <p class="muted small" style="margin:6px 0">${t('dash.election.country', { country: esc(countryName) })}</p>
    <p style="margin:6px 0">${t('dash.election.closes', { t: countdownHtml })} · <span class="muted small">${t('dash.election.closesDate', { date: fmtDate(open.closes_at) })}</span></p>
    ${open.myVote ? `<p class="teal-text small">${t('dash.election.voted')}</p>` : ''}
    <button class="btn-gold btn-sm" type="button" data-goto="#/elections">${t('dash.election.cta')}</button>
  </div>`;
  slot.querySelector('[data-election-dismiss]')?.addEventListener('click', () => {
    dismissedElectionOverlays.add(open.id);
    slot.innerHTML = '';
  });
}

ROUTES.dashboard = async () => {
  const c = ME.citizen;
  const cap = c.energyCap || 100;
  const fatigue = c.fatigue || 0;
  const adsCfg = ME.ads || { enabled: false, propertyId: '', rewardGold: 30 };
  const fatigueMultNow = fatigue >= 15000 ? '0.5' : fatigue >= 10000 ? '0.75' : '1';
  // Negara di hero: warna/bendera negara HANYA ada kalau wilayah sudah
  // punya negara — tanpa negara, hero jadi kaca abu-abu + "?" (aturan
  // warna wilayah, pemilik 27 Nov 2026).
  const heroCountry = ME.region?.country_name || ME.country?.name || '';
  let kronikHidden = false;
  try { kronikHidden = localStorage.getItem('parlementer_kronik_hide') === '1'; } catch { /* abaikan */ }
  // v5.7.1 (Clueless): kartu panduan awal DI ATAS dashboard — pemain baru
  // ("Clueless", "ini gue harus ngapain dulu?") tidak menemukan KRONIKMU
  // yang terkubur di bawah dashboard. Checklist 1-2-3 dari DATA NYATA:
  // sudah kerja (punya pekerjaan / shifts > 0), sudah punya roti
  // (bread_today > 0 atau Makanan di inventaris — dicek ulang saat
  // inventaris termuat), sudah berpartai.
  // v7.0.19 (fix onboarding, perintah pemilik 30 Nov 2026): kartu
  // HILANG dari dashboard begitu 3/3 selesai (dulu hanya mengecil jadi
  // ucapan selamat tapi panel tetap memenuhi dashboard). Auto-hilang ini
  // diturunkan dari state tiap render — bila satu langkah tercopot
  // sesudahnya (mis. keluar partai), kartu muncul lagi. Tutup manual
  // (tombol ✕) persisten per pemain via localStorage, pola yang sama
  // seperti flag Kronik `parlementer_kronik_hide`.
  let starterHidden = false;
  try { starterHidden = localStorage.getItem('parlementer_starter_hide') === '1'; } catch { /* abaikan */ }
  const stepWorkDone = !!ME.job || (c.shifts || 0) > 0;
  const stepBreadDone = (c.bread_today || 0) > 0;
  const stepPartyDone = !!ME.party;
  const starterAllDone = stepWorkDone && stepBreadDone && stepPartyDone;
  // v5.7.5 (Freya, Lane 9 — poles onboarding): bilah progres checklist.
  // Pola checklist + bilah progres di atasnya adalah pola onboarding
  // terkuat (goal-gradient: pemain mempercepat langkah saat garis finis
  // terlihat; sumber: fullstory.com/blog/user-onboarding-checklist/ dan
  // kompassify.com/blog/onboarding-progress-bar-guide). Hitungan dari
  // DATA NYATA yang sama seperti centang langkahnya.
  const starterDoneCount = (stepWorkDone ? 1 : 0) + (stepBreadDone ? 1 : 0) + (stepPartyDone ? 1 : 0);
  const starterPct = Math.round((starterDoneCount / 3) * 100);
  // v7.0.19: kartu tampil hanya bila belum 3/3 DAN belum ditutup manual.
  const showStarter = !starterHidden && !starterAllDone;
// v5.7.5 ("Event Dunia Hidup"): progres minggu event dunia — hari ke-x
  // dari 7 + hitung mundur sampai berganti + pratinjau event berikutnya.
  // Semua angka dari server (/api/me: endsDay + next); klien hanya hitung
  // posisi dalam minggu dari ME.world.day. Bila field baru belum ada
  // (ME lama/cache), panel tetap tampil seperti sebelumnya.
  const evDay = ME.world?.day || 1;
  const evEndsDay = ME.worldEvent?.endsDay || 0;
  const evDayInWeek = ((evDay - 1) % 7) + 1;
  const evDaysLeft = evEndsDay ? Math.max(0, evEndsDay - evDay) : 0;
  const evChangeLabel = !evEndsDay ? '' : evDaysLeft === 0 ? `hari terakhir — berganti besok (hari ${evEndsDay})` : evDaysLeft === 1 ? `berganti besok (hari ${evEndsDay})` : `berganti dalam ${evDaysLeft} hari (hari ${evEndsDay})`;
  $('#page').innerHTML = page('DASHBOARD', `${t('dash.sub.day')} ${ME.world.day} · ${t('dash.sub.pop')}: ${fmt(ME.population)} ${t('dash.sub.citizens')} · <span title="Pemain aktif dalam 5 menit terakhir">🟢 <span id="dash-online-num">${fmt(ME.onlineCount)}</span> online · <span id="dash-active-num">${fmt(ME.activeToday ?? 0)}</span> aktif hari ini</span>`, `
  <div id="kronik-overlay-slot"></div>
  <div id="election-overlay-slot"></div>
  ${showStarter ? `<div class="panel" id="dash-starter">
    <div class="panel-head"><h3>${t('dash.starter.title')}</h3><span style="display:flex;gap:6px;align-items:center"><button class="btn-gold btn-sm" type="button" data-goto="#/book">${t('dash.starter.howto')}</button><button class="btn-ghost btn-sm" type="button" data-starter-close="1" aria-label="${t('dash.starter.close')}" title="${t('dash.starter.close')}">✕</button></span></div>
    <p class="muted small" style="margin:6px 0">${t('dash.starter.intro')}</p>
    <p class="muted small" style="margin:6px 0 4px"><span id="starter-progress-label">${t('dash.starter.progress', { n: starterDoneCount })}</span></p>
    <div class="bar gold starter-progress" role="progressbar" aria-valuemin="0" aria-valuemax="3" aria-valuenow="${starterDoneCount}" aria-label="Progres langkah awal"><i id="starter-progress-fill" style="width:${starterPct}%"></i></div>
    <div class="kv"><span class="k">${stepWorkDone ? '✅' : '⬜'} ${t('dash.starter.step1')}</span><span class="v"><button class="btn-ghost btn-sm" type="button" data-goto="#/jobs">${t('dash.starter.step1.btn')}</button></span></div>
    <div class="kv"><span class="k"><span id="step-bread-ico">${stepBreadDone ? '✅' : '⬜'}</span> ${t('dash.starter.step2')}</span><span class="v"><button class="btn-ghost btn-sm" type="button" data-goto="#/inventory">${t('dash.starter.step2.btn')}</button></span></div>
    <div class="kv"><span class="k">${stepPartyDone ? '✅' : '⬜'} ${t('dash.starter.step3')}</span><span class="v"><button class="btn-ghost btn-sm" type="button" data-goto="#/parties">${t('dash.starter.step3.btn')}</button></span></div>
  </div>` : ''}
  ${ME.parliamentOpen
    ? `<p id="dash-parliament-note" class="muted small" style="margin:8px 0 0">${t('dash.starter.parliament.open')}</p>`
    : `<p id="dash-parliament-note" class="muted small" style="margin:8px 0 0">${t('dash.starter.parliament.soon', { when: fmtCountdown(Number(ME.parliamentOpensAt) - Date.now()) })}</p>`}
  <div id="push-card"></div>
  ${ME.activeWars.length ? `<div class="panel"><h3>${t('dash.wars.title')}</h3>
    ${ME.activeWars.map((w) => `<div class="kv"><span class="k">${esc(w.name)}</span><span class="v">${fmt(w.score_a)} vs ${fmt(w.score_d)}</span></div>`).join('')}
    <button class="btn-gold btn-sm" data-goto="#/war">${t('dash.wars.btn')}</button></div>` : ''}
  ${(ME.votingLaws.length || (ME.votingMotions || []).length) ? `<div class="panel"><h3>${t('dash.voting.title')}</h3>
    ${ME.votingLaws.map((l) => `<div class="kv"><span class="k">${esc(l.title)}</span><span class="v">${l.yes} Ya / ${l.abstain} / ${l.no} Tidak</span></div>`).join('')}
    ${(ME.votingMotions || []).map((m) => m.kind === 'war'
      ? `<div class="kv"><span class="k">⚔️ Mosi perang ke ${esc(m.target)} (${esc(m.region || '')})</span><span class="v">${m.yes} Ya / ${m.no} Tidak</span></div>`
      : `<div class="kv"><span class="k">🏷️ Mosi nama negara: “${esc(m.target)}”</span><span class="v">${m.yes} Ya / ${m.no} Tidak</span></div>`).join('')}
    <button class="btn-gold btn-sm" data-goto="#/parliament">${t('dash.voting.btn')}</button></div>` : ''}
  ${ME.worldEvent ? `<div class="panel" id="dash-event"><h3><span class="event-icon" aria-hidden="true">${esc(ME.worldEvent.icon)}</span> ${t('dash.event.title')} ${esc(ME.worldEvent.name).toUpperCase()}</h3>
    <p class="muted small">${esc(ME.worldEvent.desc)}</p>
    <div class="kv"><span class="k">${t('dash.event.effect')}</span><span class="v gold-text">${esc(ME.worldEvent.effect)}</span></div>
    ${evEndsDay ? `<div class="bar gold event-progress" role="progressbar" aria-valuenow="${evDayInWeek}" aria-valuemin="0" aria-valuemax="7" aria-label="Minggu event: hari ke ${evDayInWeek} dari 7"><i style="width:${Math.round(evDayInWeek / 7 * 100)}%"></i></div>
    <div class="kv"><span class="k">${t('dash.event.week')}</span><span class="v">Hari ke ${evDayInWeek} dari 7 · ${evChangeLabel}</span></div>` : ''}
    ${ME.worldEvent.next ? `<div class="kv"><span class="k">${t('dash.event.next')}</span><span class="v">${esc(ME.worldEvent.next.icon)} ${esc(ME.worldEvent.next.name)} — ${esc(ME.worldEvent.next.effect)}</span></div>` : ''}
    ${Array.isArray(ME.worldEvent.cycle) && ME.worldEvent.cycle.length ? `<div class="kv"><span class="k">${t('dash.event.cycle')}</span></div>
    <div id="dash-event-cycle" class="muted small" style="display:grid;gap:2px;margin-top:2px">${ME.worldEvent.cycle.map((c, i) => `<div class="kv"><span class="k">${esc(c.icon)} ${esc(c.name)}</span><span class="v">${t('dash.event.days', { a: c.startDay, b: c.endDay })}${i === 0 ? ` · ${t('dash.event.week')}` : i === 1 ? ` · ${t('dash.event.next')}` : ''} · ${esc(c.effect)}</span></div>`).join('')}</div>` : ''}</div>` : ''}
  ${ME.military ? `<div class="panel" id="dash-military">
    <div class="panel-head"><h3>${t('dash.military.title')}</h3><button class="btn-text gold" type="button" data-goto="#/military">${t('dash.military.manage')}</button></div>
    <div class="kv"><span class="k">${t('dash.military.power')}</span><span class="v">${ME.military.power} · Kerusakan perang ×${ME.military.mult}</span></div>
    <div class="kv"><span class="k">${t('dash.military.troops')}</span><span class="v">${ME.military.count}/${ME.military.cap} unit · Perawatan ${ME.regionCurrency ? fmtLocal(ME.military.upkeep, ME.regionCurrency) : fmtRp(ME.military.upkeep)}/hari</span></div></div>` : ''}
  <div class="panel">
    <div class="profile-hero ${heroCountry ? '' : 'free'}">
      ${heroCountry ? '' : '<span class="hero-q" aria-hidden="true">?</span>'}
      <a class="profile-hero-name" data-goto="#/profile" title="Lihat profilmu">${esc(c.username)}</a>
      <div class="profile-hero-sub">
        ${heroCountry ? `<span><span class="dot-red">■</span> ${esc(heroCountry)}</span>` : '<span><span class="dot-free">?</span> ' + t('hud.stateless') + '</span>'}
        <span><span class="muted">📍</span> ${esc(ME.region?.name || '')}</span>
      </div>
    </div>
    <div class="kv"><span class="k">${t('dash.profile.party')}</span><span class="v">${ME.party ? esc(ME.party.name) + ' [' + esc(ME.party.tag) + ']' : t('dash.profile.noparty')}</span></div>
    <div class="kv"><span class="k">${t('dash.profile.job')}</span><span class="v">${ME.job ? esc(ME.job.title) : t('dash.profile.nojob')}</span></div>
    <div class="stat-block">
      <div class="stat-head"><span class="lbl">${t('dash.level')}</span><span><span class="muted">${c.xp} / ${ME.xpNext} XP</span> <span class="big-num gold">${c.level}</span></span></div>
      <div class="bar gold thick"><i style="width:${Math.min(100, c.xp / ME.xpNext * 100)}%"></i></div>
    </div>
    <button class="stat-block stat-block-btn" type="button" data-popover="energy" aria-label="Lihat rincian regenerasi energi">
      <span class="stat-head"><span class="lbl">${t('dash.energy')}</span><span class="big-num">${c.energy}<small>/${cap}</small></span></span>
      <span class="bar thick"><i style="width:${Math.min(100, c.energy / cap * 100)}%"></i></span>
      <span class="teal-text energy-regen-label">${energyRegenLabel(c)}</span>
    </button>
    <button class="stat-block stat-block-btn" type="button" data-popover="fatigue" aria-label="Lihat rincian kelelahan">
      <span class="stat-head"><span class="lbl">${t('dash.fatigue')}</span><span class="muted">${fmt(fatigue)} · energi hari ini ${fmt(c.energy_spent_today || 0)}</span></span>
      <span class="fatigue-bar"><span class="bar thick"><i style="width:${Math.min(100, fatigue / 15000 * 100)}%"></i></span><span class="fatigue-tick" style="left:66.7%"></span></span>
      <span class="fatigue-marks"><span>10.000 ×0.75</span><span>15.000 ×0.5</span></span>
      <span class="muted">Hasil ×${fatigueMultNow} · mulai 10.000: ×0.75</span>
    </button>
    <div class="stat-block">
      <div class="stat-head"><span class="lbl">${t('dash.food')}</span><span class="muted">Sisa roti hari ini ${(c.breadLimit || 10) - (c.bread_today || 0)}/${c.breadLimit || 10}</span></div>
      <div class="food-grid" id="dash-food" style="margin-top:10px"><span class="visually-hidden">Memuat…</span><div class="skel skel-tile"></div><div class="skel skel-tile"></div><div class="skel skel-tile"></div><div class="skel skel-tile"></div><div class="skel skel-tile"></div></div>
      <p class="muted small" style="margin-top:8px">${t('dash.food.hint', { n: c.breadLimit || 10 })}</p>
    </div>
    <div class="stat-block">
      <div class="stat-head"><span class="lbl">${t('dash.wallet')}</span><button class="btn-text gold" type="button" data-goto="#/shop">${t('dash.wallet.topup')}</button></div>
      <div class="kv"><span class="k">${t('dash.wallet.gold')}</span><span class="v gold-text">◈ ${fmt(c.gold)}</span></div>
      <div class="kv"><span class="k">${ME.regionCurrency ? t('dash.wallet.local', { code: esc(ME.regionCurrency.code) }) : t('dash.wallet.rupiah')}</span><span class="v">${ME.regionCurrency ? fmtMoney(c.usd, ME.regionCurrency.code) : fmtIDR(c.usd)}</span></div>
      ${ME.regionCurrency ? `<div class="kv"><span class="k">${t('dash.wallet.rupiah')}</span><span class="v muted">≈ ${fmtIDR(ME.regionCurrency.balanceRp)}</span></div>` : ''}
    </div>
  </div>
  ${ME.job ? `<div class="panel" id="dash-shift">
    <div class="panel-head"><h3>${t('dash.shift.title')}</h3><button class="btn-text gold" type="button" data-goto="#/jobs">${t('dash.shift.view')}</button></div>
    <div class="kv"><span class="k">${esc(ME.job.title)} · ${esc(ME.job.company_name || 'ADMIN')}</span><span class="v gold-text">${payLabel(ME.job)}</span></div>
    <p class="muted small">${t('dash.shift.hint')}</p>
    ${doubleXpChip()}
    <button class="btn-gold" id="btn-dash-shift" type="button" ${c.energy <= 0 ? 'disabled' : ''}>${t('dash.shift.btn', { n: c.energy })}</button>
    <button class="btn-gold" id="btn-dash-drink" type="button" style="margin-top:8px" disabled>MINUM SAMPAI PENUH</button>
  </div>` : `<div class="panel" id="dash-drink">
    <div class="panel-head"><h3>⚡ MINUM ENERGI</h3><button class="btn-text gold" type="button" data-goto="#/jobs">Lihat Pekerjaan</button></div>
    <p class="muted small">Kamu belum bekerja — minum dulu sebelum melamar, energimu terisi penuh.</p>
    <button class="btn-gold" id="btn-dash-drink" type="button" style="margin-top:8px" disabled>MINUM SAMPAI PENUH</button>
  </div>`}
  <div class="panel" id="dash-missions">
    <h3>${t('dash.missions.title')} <span class="muted small">${t('dash.missions.each')}</span></h3>
    <div role="status" aria-label="Memuat misi harian"><span class="visually-hidden">Memuat…</span><div class="skel skel-p" style="width:55%"></div><div class="skel skel-bar"></div><div class="skel skel-p" style="width:55%"></div><div class="skel skel-bar"></div><div class="skel skel-p" style="width:55%"></div><div class="skel skel-bar"></div></div>
  </div>
  ${kronikHidden ? '' : `<div class="panel" id="kronik-card">
    <div class="panel-head"><h3>${t('dash.kronik.title')}</h3></div>
    <div role="status" aria-label="Memuat kronik"><span class="visually-hidden">Memuat…</span><div class="skel skel-p" style="width:70%"></div><div class="skel" style="height:10px"></div><div class="skel skel-p" style="width:90%"></div><div class="skel skel-h" style="width:60%"></div></div>
  </div>`}
  <div class="panel">
    <h3>${t('dash.training.title')}</h3>
    ${[['str', 'strength', t('dash.training.str'), c.attr_str, t('dash.training.str.desc')], ['edu', 'strategy', t('dash.training.edu'), c.attr_edu, t('dash.training.edu.desc')], ['eco', 'charisma', t('dash.training.eco'), c.attr_eco, t('dash.training.eco.desc')]].map(([k, serverKey, label, lv, desc]) => {
      // Jeda latihan (2 menit × level, dikurangi Pendidikan): tombol
      // nonaktif + hitung mundur selagi atribut ini jeda; atribut lain
      // tetap bisa dilatih.
      const cd = c.trainCooldowns?.[serverKey];
      const cooling = cd && cd.remainingMs > 0;
      return `<div class="kv"><span class="k">${label} · LV ${lv}<br><small class="muted">${desc}</small></span>
      <span class="v"><button class="btn-gold btn-sm" data-train="${k}" ${cooling ? 'disabled' : ''}>${cooling ? t('dash.training.again', { t: fmtCooldown(cd.remainingMs) }) : t('dash.training.train', { n: c.trainCosts?.[serverKey] ?? lv + 1 })}</button></span></div>`;
    }).join('')}
    <p class="muted small">🎓 Bonus wilayah ${esc(ME.region?.name || '—')}: Pendidikan kota ${c.trainCooldowns?.strength?.regionEdu ?? 0}/10 (rata-rata Pendidikan warga) — latihan di sini ${(c.trainCooldowns?.strength?.regionSpeedMult ?? 1).toFixed(2).replace('.', ',')}× lebih cepat (total dengan Pendidikanmu: ${(c.trainCooldowns?.strength?.totalSpeedMult ?? 1).toFixed(2).replace('.', ',')}×).</p>
  </div>
  <div class="panel" id="dash-region">
    <h3>${t('dash.region.title')}</h3>
    <div id="dash-region-body"><div role="status" aria-label="Memuat kartu wilayah"><span class="visually-hidden">Memuat…</span><div class="skel skel-h" style="width:35%"></div><div class="skel skel-p"></div><div class="skel skel-p" style="width:80%"></div><div class="skel skel-p" style="width:65%"></div></div></div>
  </div>
  <div class="panel" id="dash-map">
    <div class="panel-head"><h3>${t('dash.map.title')}</h3><button class="btn-text gold" type="button" data-goto="#/map">${t('dash.map.open')}</button></div>
    <div class="map-tiles" id="dash-map-tiles"><span class="visually-hidden">Memuat…</span><div class="skel skel-map"></div><div class="skel skel-map"></div><div class="skel skel-map"></div><div class="skel skel-map"></div><div class="skel skel-map"></div><div class="skel skel-map"></div><div class="skel skel-map"></div><div class="skel skel-map"></div></div>
  </div>
  <div class="panel" id="dash-numbers">
    <h3>${t('dash.numbers.title')}</h3>
    <div class="stat-grid" id="dash-numbers-grid"><span class="visually-hidden">Memuat…</span><div class="stat-cell"><div class="skel skel-p" style="width:60%"></div><div class="skel" style="height:26px;width:45%"></div><div class="skel skel-p" style="width:80%"></div></div><div class="stat-cell"><div class="skel skel-p" style="width:60%"></div><div class="skel" style="height:26px;width:45%"></div><div class="skel skel-p" style="width:80%"></div></div><div class="stat-cell"><div class="skel skel-p" style="width:60%"></div><div class="skel" style="height:26px;width:45%"></div><div class="skel skel-p" style="width:80%"></div></div><div class="stat-cell"><div class="skel skel-p" style="width:60%"></div><div class="skel" style="height:26px;width:45%"></div><div class="skel skel-p" style="width:80%"></div></div></div>
  </div>
  <div class="panel" id="dash-inv">
    <h3>${t('dash.inv.title')}</h3>
    <div class="inv-grid" id="dash-inv-grid"><span class="visually-hidden">Memuat…</span><div class="skel skel-inv"></div><div class="skel skel-inv"></div><div class="skel skel-inv"></div></div>
    <p class="muted small" style="margin-top:8px">Sisa roti hari ini: ${(c.breadLimit || 10) - (c.bread_today || 0)}/${c.breadLimit || 10} · <button class="btn-text gold" type="button" data-goto="#/inventory" style="padding:0">${t('dash.inv.more')}</button></p>
  </div>
  <div class="panel" id="dash-convoy">
    <div class="panel-head"><h3>${t('dash.convoy.title')}</h3><button class="btn-text gold" type="button" data-goto="#/convoy">${t('dash.convoy.manage')}</button></div>
    <div id="dash-convoy-body"><div role="status" aria-label="Memuat konvoi"><span class="visually-hidden">Memuat…</span><div class="skel skel-p" style="width:70%"></div><div class="skel skel-p" style="width:50%"></div></div></div>
  </div>
  ${ME.credit ? `<div class="panel" id="dash-credit">
    <div class="panel-head"><h3>${t('dash.credit.title')}</h3><span class="chip" style="color:${ME.credit.color}"><b>${ME.credit.score}/100 · ${esc(ME.credit.label)}</b></span></div>
    <p class="muted small">Skor turun −10 tiap ada laporan tentangmu yang terbukti benar. Pulih +1 setiap hari.</p>
    ${ME.credit.restrictions.length
      ? `<p class="small" style="color:#f85149">⛔ Saat ini dibatasi: ${ME.credit.restrictions.map((x) => `${esc(x.label)} (butuh ${x.min})`).join(' · ')}</p>`
      : '<p class="small" style="color:#3fb950">✅ Tidak ada batasan — semua fitur terbuka.</p>'}
    <p class="muted small">Batasan: pers &lt;80 · partai &lt;60 · pasar &lt;40 · chat &lt;20 · skor 0 = banned.</p>
  </div>` : ''}
  <div class="panel" id="dash-ads">
    <div class="panel-head"><h3>${t('dash.ads.title')}</h3><button class="btn-text gold" type="button" data-goto="#/ads">${t('dash.ads.open')}</button></div>
    ${adsCfg.enabled
      ? `<p class="muted small">Tonton iklan sampai selesai, dapat +${adsCfg.rewardGold} emas per iklan — tanpa batas harian.</p>
    <button class="btn-gold" type="button" data-goto="#/ads">▶ TONTON IKLAN (+${adsCfg.rewardGold} EMAS)</button>`
      : `<p class="muted small">Segera hadir — menu nonton iklan sedang disiapkan, menunggu aktivasi dari admin.</p>
    <button class="btn-gold" type="button" data-goto="#/ads">LIHAT MENU ›</button>`}
    ${adsCfg.banner?.enabled ? `<p class="muted small">📺 Atau lihat banner iklan: +${adsCfg.banner.rewardGold} emas per tampilan — tanpa batas harian.</p>` : ''}
  </div>
  <div class="panel" id="dash-share">
    <div class="panel-head"><h3>${t('dash.share.title')}</h3><button class="btn-text gold" type="button" data-goto="#/share">${t('dash.share.open')}</button></div>
    <p class="muted small">Bagikan link pribadimu ke siapa pun — tiap klik unik dapat +10 emas (maks 200 emas/hari). Tanpa perlu login untuk yang mengklik.</p>
    <button class="btn-gold" type="button" data-goto="#/share">${t('dash.share.copy')}</button>
  </div>
  <div class="panel" id="dash-donasi">
    <div class="panel-head"><h3>${t('dash.donasi.title')}</h3><button class="btn-text gold" type="button" data-goto="#/donasi">${t('dash.donasi.open')}</button></div>
    <p class="muted small">Dukung pengembangan Parlementer — donasi berapapun, tanpa batas minimum, via QRIS.</p>
    <button class="btn-gold" type="button" data-goto="#/donasi">${t('dash.donasi.now')}</button>
  </div>
  ${(() => { const s = c.claim_streak || 0; const next = 5 + Math.min(6, s); return `<div class="panel" id="dash-streak">
    <div class="panel-head"><h3>${t('dash.streak.title')}</h3><span class="chip"><b>${s} hari beruntun</b></span></div>
    <p class="muted small">${s > 0 ? `Klaim pasokanmu besok memberi +${next} emas (hari ke-${Math.min(7, s + 1)}). Bolong sehari = streak reset ke hari 1.` : 'Klaim pasokan hari ini untuk memulai streak — hadiah emas naik tiap hari sampai hari ke-7 (+11 emas).'}</p>
  </div>`; })()}
  <div class="panel" id="dash-away">
    <div class="panel-head"><h3>${t('dash.away.title')}</h3></div>
    <div role="status" aria-label="Memuat ringkasan kepergian"><span class="visually-hidden">Memuat…</span><div class="skel skel-p" style="width:70%"></div><div class="skel skel-p" style="width:90%"></div><div class="skel skel-p" style="width:55%"></div></div>
  </div>
  <div class="panel" id="dash-issues">
    <h3>${t('dash.issues.title')} <span class="muted small">${t('dash.issues.each')}</span></h3>
    <div class="skel skel-p" style="width:55%"></div><div class="skel skel-p" style="width:90%"></div><div class="skel skel-p" style="width:70%"></div>
  </div>
  <div class="panel"><h3>${t('dash.community.title')}</h3>
    <p class="muted">Ngobrol dengan pemain lain, tanya jawab, dan kabar update game — gabung server Discord Parlementer.</p>
    <a class="btn-gold" href="${DISCORD_URL}" target="_blank" rel="noopener noreferrer">🎮 Gabung Discord Parlementer</a>
    <p class="muted" style="margin-top:12px">Ajak temanmu jadi warga — kamu dapat +200 emas + 2 hari Premium saat dia mencapai Level 3.</p>
    <button class="btn-gold" id="btn-invite" type="button">${t('dash.community.invite')}</button>
  </div>`);
  // Handler kerangka (data ME, langsung aktif): latihan + popover.
  $$('[data-train]').forEach((b) => b.onclick = async () => {
    try { await post('/api/train', { attr: b.dataset.train }); toast('Latihan selesai! Atribut naik 1 level.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  // Blok ENERGI / KELELAHAN: ketuk = popover rincian.
  $$('[data-popover]').forEach((b) => b.onclick = () => {
    if (b.dataset.popover === 'energy') showEnergyPopover();
    else showFatiguePopover();
  });
  // Tombol UNDANG TEMAN (UI batch 2): buka popup referral.
  $('#btn-invite')?.addEventListener('click', () => openReferralModal());
  // Tombol SHIFT di dashboard (permintaan LIO): kerja tanpa masuk halaman
  // Pekerjaan dulu — handler sama dengan halaman Pekerjaan (doShift).
  $('#btn-dash-shift')?.addEventListener('click', doShift);
  // Tombol MINUM di dashboard (perintah pemilik 3 Des 22:26 WIB): minum
  // sampai penuh tanpa bolak-balik ke Inventaris — handler sama dengan
  // tombol MINUM SAMPAI PENUH di Inventaris (drinkToFull). Tombol
  // dirender nonaktif dulu; fillInventory mengaktifkannya bila ada kaleng.
  $('#btn-dash-drink')?.addEventListener('click', drinkToFull);
  // Tiga panel API diisi paralel, masing-masing begitu selesai — gagal satu
  // tidak menggagalkan yang lain (allSettled + pesan gagal per panel).
  const eatMeal = async (tier) => {
    try { const r = await post('/api/eat', { tier }); toast(`Energi +${r.gained} (sekarang ${r.energy}/${ME.citizen.energyCap || 100}).`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
  // Panel "SELAMA KAMU PERGI" (v6.0.0, Squad D): ringkasan sejak kunjungan
  // dashboard terakhir (localStorage `parlementer_last_visit`; tanpa catatan
  // = 24 jam terakhir, default server). Gagal satu panel tidak menggagalkan
  // yang lain — pola yang sama seperti fillMissions di bawah.
  const fillAway = (() => {
    let lastVisit = 0;
    try { lastVisit = Number(localStorage.getItem('parlementer_last_visit') || 0); } catch {}
    try { localStorage.setItem('parlementer_last_visit', String(Date.now())); } catch {}
    const q = lastVisit > 0 ? `?since=${lastVisit}` : '';
    return api('/api/away' + q).then((a) => {
      const el = $('#dash-away');
      if (!el) return;
      const rows = [];
      if (a.unreadNotifications > 0) rows.push(`<div class="kv"><span class="k">🔔 Notifikasi belum dibaca</span><span class="v">${a.unreadNotifications}</span></div>`);
      if ((a.dms || []).length) rows.push(`<div class="kv"><span class="k">✉️ DM baru</span><span class="v">${a.dms.length} dari ${esc(a.dms[0].from_name)}</span></div>`);
      if (a.sales?.count > 0) rows.push(`<div class="kv"><span class="k">🛒 Penjualanmu</span><span class="v">${a.sales.count}× terjual · +${fmt(a.sales.total)}</span></div>`);
      if ((a.wars || []).length) rows.push(`<div class="kv"><span class="k">⚔️ Perang melibatkan negaramu</span><span class="v">${a.wars.length} · ${esc(a.wars[0].status)}</span></div>`);
      if ((a.elections || []).length) rows.push(`<div class="kv"><span class="k">🗳 Pemilu dibuka</span><span class="v">${a.elections.length}</span></div>`);
      if ((a.mentions || []).length) rows.push(`<div class="kv"><span class="k">💬 Kamu disebut di chat</span><span class="v">${a.mentions.length}× oleh ${esc(a.mentions[0].from_name)}</span></div>`);
      el.innerHTML = `<div class="panel-head"><h3>${t('dash.away.title')}</h3><span class="chip">sejak kunjungan terakhir</span></div>` +
        (rows.length ? rows.join('') + `<p class="muted small"><button class="btn-text gold" type="button" data-goto="#/notifications" style="padding:0">Lihat semua notifikasi ›</button></p>` : '<p class="muted small">Tidak ada yang terlewat — tidak ada notifikasi, penjualan, perang, atau pemilu baru sejak kunjungan terakhirmu.</p>');
    }).catch(() => { const el = $('#dash-away'); if (el) el.innerHTML = `<div class="panel-head"><h3>${t('dash.away.title')}</h3></div><p class="muted">Gagal memuat ringkasan.</p>`; });
  })();
  // Overlay pemilu (v6.0.40): isi slot di atas dashboard bila ada pemilu
  // aktif di negara pemain — pola isi-asinkron yang sama dengan panel lain.
  const fillElection = maybeShowElectionOverlay();
  // Overlay Kronik (v6.0.40): isi slot di atas dashboard bila masih ada
  // babak yang belum selesai/diklaim — pola isi-asinkron yang sama dengan
  // panel lain. Fetch sendiri (tidak bergantung pada kartu #kronik-card)
  // supaya tetap muncul walau kartu disembunyikan via LEWATI.
  const fillKronikOverlay = maybeShowChronicleOverlay();
  const fillMissions = api('/api/missions').then((m) => {
    const el = $('#dash-missions');
    if (!el) return;
    el.innerHTML = `<h3>${t('dash.missions.title')} <span class="muted small">${t('dash.missions.each')}</span></h3><p class="muted small">${t('dash.missions.fine')}</p>` + m.missions.map((mi) => `
      <div class="kv"><span class="k">${esc(mi.label)}</span>
      <span class="v">${mi.progress}/${mi.target} ${mi.claimed ? '✓ Diklaim' : mi.progress >= mi.target ? `<button class="btn-gold btn-sm" data-mission="${mi.key}">KLAIM +10 🪙</button>` : ''}</span></div>
      <div class="bar" style="margin:4px 0 10px"><i style="width:${Math.min(100, mi.progress / mi.target * 100)}%"></i></div>`).join('');
    $$('#dash-missions [data-mission]').forEach((b) => b.onclick = async () => {
      try { await post('/api/missions/claim', { key: b.dataset.mission }); toast('Hadiah misi diterima: +10 emas.'); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    });
  }).catch(() => { const el = $('#dash-missions'); if (el) el.innerHTML = `<h3>${t('dash.missions.title')}</h3><p class="muted">Gagal memuat misi. <button class="btn-text gold" type="button" data-reload="1">Muat Ulang</button></p>`; });
  // Dilema harian (v6.0.6, Squad E): 1 isu per hari dunia, 2–3 pilihan;
  // sekali pilih per hari. Efek emas/XP + kas negara kecil — angka efek
  // tidak ditampilkan sebelum memilih (pemain memilih dari isi kebijakan).
  const fillIssues = api('/api/issues/today').then((d) => {
    const el = $('#dash-issues');
    if (!el) return;
    const head = `<h3>${t('dash.issues.title')} <span class="muted small">${t('dash.issues.day', { n: d.day })}</span></h3>`;
    const body = `<p><b>${esc(d.issue.title)}</b></p><p class="muted small">${esc(d.issue.text)}</p>`;
    if (d.picked) {
      const pickedOpt = d.issue.options.find((o) => o.id === d.picked.optionId);
      el.innerHTML = head + body + `<p class="teal-text small">✅ Kamu sudah menjawab hari ini: <b>${esc(pickedOpt?.label || d.picked.optionId)}</b> (+${d.picked.gold} emas, +${d.picked.xp} XP${d.picked.treasuryGold ? `, kas negara ${d.picked.treasuryGold > 0 ? '+' : ''}${d.picked.treasuryGold} emas` : ''}). Dilema baru besok.</p>`;
      return;
    }
    el.innerHTML = head + body + d.issue.options.map((o) => `
      <button class="btn-gold btn-sm" data-issue-option="${esc(o.id)}" type="button" style="display:block;width:100%;margin:6px 0;text-align:left;white-space:normal;height:auto;padding:8px 10px">${esc(o.label)}<br><small class="muted">${esc(o.desc)}</small></button>`).join('');
    $$('#dash-issues [data-issue-option]').forEach((b) => b.onclick = async () => {
      try {
        const r = await post('/api/issues/pick', { issueId: d.issue.id, optionId: b.dataset.issueOption });
        toast(`Keputusan dicatat: +${r.gold} emas, +${r.xp} XP${r.treasuryGold ? `, kas negara ${r.treasuryGold > 0 ? '+' : ''}${r.treasuryGold} emas` : ''}.`);
        await refreshMe(); route();
      } catch (e) { toast(e.message); }
    });
  }).catch(() => { const el = $('#dash-issues'); if (el) el.innerHTML = `<h3>${t('dash.issues.title')}</h3><p class="muted">Gagal memuat dilema. <button class="btn-text gold" type="button" data-reload="1">Muat Ulang</button></p>`; });
  const fillChronicle = kronikHidden ? Promise.resolve() : api('/api/chronicle').then((ch) => {
    const el = $('#kronik-card');
    if (!el) return;
    // v6.0.0 (Squad F): tugas pertama dicari di SEMUA babak, bukan cuma
    // Babak I — pemain yang sudah menyelesaikan Babak I langsung diarahkan
    // ke tugas Babak II–V beserta petunjuknya (TASK_HINTS kini lengkap
    // untuk semua babak).
    const activeChapter = ch.chapters.find((cc) => cc.tasks.some((t) => !t.done)) || ch.chapters[0];
    const activeIdx = Math.max(0, ch.chapters.indexOf(activeChapter));
    const totalDone = ch.chapters.reduce((s, x) => s + x.done, 0);
    const totalTasks = ch.chapters.reduce((s, x) => s + x.total, 0);
    const firstTodo = activeChapter.tasks.find((t) => !t.done);
    el.innerHTML = `
    <div class="panel-head"><h3>${t('dash.kronik.title')}</h3><span class="chip">${totalDone}/${totalTasks}</span></div>
    <p class="kronik-sub">Babak ${ROMAN[activeIdx] || activeChapter.chapter} · ${esc(activeChapter.title)}</p>
    <div class="seg-bar" role="img" aria-label="Progres ${totalDone} dari ${totalTasks} tugas">${Array.from({ length: totalTasks }, (_, i) => `<i class="${i < totalDone ? 'on' : ''}"></i>`).join('')}</div>
    <div class="quote">${esc(CHRONICLE_QUOTES[activeChapter.chapter] || '')}</div>
    <p class="lbl-gold">TUGASMU</p>
    <h4 class="task-big">${firstTodo ? esc(firstTodo.label) : 'Semua tugas selesai!'}</h4>
    <p class="muted">${firstTodo ? esc(TASK_HINTS[firstTodo.key] || '') : 'Klaim hadiah babakmu di bawah.'}</p>
    <div class="kronik-actions">
      ${firstTodo || ch.chapters.some((cc) => cc.done === cc.total && !cc.claimed) ? `<button class="btn-gold btn-sm" type="button" data-kronik-guide="1">${t('dash.kronikGuide.cta')}</button>` : ''}
      <button class="btn-text gold" type="button" data-goto="#/chronicle">📖 BACA BABAK INI LAGI</button>
      <button class="btn-text" type="button" id="btn-kronik-hide">LEWATI PELATIHAN (TANPA HADIAH)</button>
    </div>
    ${ch.chapters.map((cc, idx) => `
    <div>
      <button class="chapter-head" type="button" data-chapter="${cc.chapter}" aria-expanded="${idx === 0 ? 'true' : 'false'}">
        <span class="chapter-num">${ROMAN[idx] || cc.chapter}</span><span>${esc(cc.title)}</span>
        <span class="chip">${cc.done}/${cc.total}</span>
        <span class="chev">${idx === 0 ? '▲' : '▼'}</span>
      </button>
      <div class="chapter-body" ${idx === 0 ? '' : 'hidden'}>
        ${cc.tasks.map((t) => `<div class="task-row ${t.done ? 'done' : ''} ${!t.done && cc.chapter === activeChapter.chapter && firstTodo && t.key === firstTodo.key ? 'active' : ''}"><span class="task-dot"></span><span>${esc(t.label)}</span></div>`).join('')}
        ${cc.done === cc.total && !cc.claimed ? `<button class="btn-gold btn-sm" data-chronicle="${cc.chapter}">KLAIM +${cc.reward} EMAS</button>` : cc.claimed ? '<p class="teal-text small">✓ Hadiah sudah diklaim.</p>' : ''}
      </div>
    </div>`).join('')}`;
    $$('#kronik-card [data-chronicle]').forEach((b) => b.onclick = async () => {
      try { await post('/api/chronicle/claim', { chapter: Number(b.dataset.chronicle) }); toast('Hadiah babak diterima!'); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    });
    // Daftar babak KRONIKMU: ketuk judul babak = buka/tutup daftar tugasnya.
    $$('#kronik-card [data-chapter]').forEach((b) => b.onclick = () => {
      const body = b.nextElementSibling;
      const open = body.hidden;
      body.hidden = !open;
      b.setAttribute('aria-expanded', String(open));
      const chev = b.querySelector('.chev');
      if (chev) chev.textContent = open ? '▲' : '▼';
    });
    // LEWATI hanya menyembunyikan kartu dari Dashboard (preferensi lokal) —
    // tidak ada mekanisme hangus hadiah di server; hadiah babak tetap bisa
    // diklaim di halaman KRONIKMU.
    $('#btn-kronik-hide')?.addEventListener('click', () => {
      try { localStorage.setItem('parlementer_kronik_hide', '1'); } catch { /* abaikan */ }
      toast('Kartu KRONIKMU disembunyikan dari Dashboard — babak dan hadiahnya tetap ada di halaman KRONIKMU.');
      route();
    });
  }).catch(() => { const el = $('#kronik-card'); if (el) el.innerHTML = `<div class="panel-head"><h3>${t('dash.kronik.title')}</h3></div><p class="muted">Gagal memuat kronik. <button class="btn-text gold" type="button" data-reload="1">Muat Ulang</button></p>`; });
  const fillInventory = api('/api/inventory').then((inv) => {
    // Tombol MINUM di dashboard: aktif hanya bila ada kaleng (sama
    // seperti tombol MINUM SAMPAI PENUH di Inventaris).
    const drinkQty = (inv.items || []).filter((i) => i.name === 'Minuman Energi').reduce((s, i) => s + (i.qty || 0), 0);
    const dashDrinkBtn = $('#btn-dash-drink');
    if (dashDrinkBtn) dashDrinkBtn.disabled = drinkQty <= 0;
    const el = $('#dash-food');
    if (!el) return;
    const foods = inv.items.filter((i) => i.name === 'Makanan');
    const foodQty = (t) => foods.find((f) => f.tier === t)?.qty || 0;
    // v5.7.1 (Clueless): langkah 2 checklist "Mulai di Sini" ikut
    // tercoret bila inventaris sudah berisi Makanan (roti).
    // v5.7.5: bilah progres ikut bergerak live (label + lebar isi + aria).
    const hasBread = foods.some((f) => (f.qty || 0) > 0);
    // v7.0.24 (fix toast berulang, perintah pemilik 30 Nov 2026): toast
    // "3 langkah awal selesai" hanya SEKALI per penyelesaian. Tanpa flag,
    // toast muncul di setiap render dashboard selama pemain masih punya
    // Makanan di inventaris tapi bread_today masih 0 — langkah roti
    // render-time memakai bread_today harian (reset tiap hari dunia),
    // sedangkan cek live di sini memakai isi inventaris, jadi kondisi
    // pemicunya tidak pernah berubah sendiri. Flag dibersihkan bila
    // hitungan live turun di bawah 3/3, supaya penyelesaian ulang yang
    // asli tetap ber-toast. Pola flag sama seperti
    // `parlementer_starter_hide` (v7.0.19).
    let starterDoneShown = false;
    try { starterDoneShown = localStorage.getItem('parlementer_starter_done_shown') === '1'; } catch { /* abaikan */ }
    const liveDoneCount = starterDoneCount + (hasBread && !stepBreadDone ? 1 : 0);
    if (hasBread && !stepBreadDone) {
      const newCount = starterDoneCount + 1;
      if (newCount >= 3) {
        // v7.0.19: roti ini melengkapi 3/3 → kartu langsung hilang
        // (perilaku yang sama seperti render ulang saat 3/3 selesai).
        document.querySelector('#dash-starter')?.remove();
        if (!starterDoneShown) {
          try { localStorage.setItem('parlementer_starter_done_shown', '1'); } catch { /* abaikan */ }
          toast(t('dash.starter.done'));
        }
      } else {
        const ico = $('#step-bread-ico');
        if (ico) ico.textContent = '✅';
        const lbl = $('#starter-progress-label');
        if (lbl) lbl.textContent = `${newCount} dari 3 langkah selesai`;
        const fill = $('#starter-progress-fill');
        if (fill) fill.style.width = `${Math.round((newCount / 3) * 100)}%`;
        const bar = document.querySelector('.starter-progress');
        if (bar) bar.setAttribute('aria-valuenow', String(newCount));
      }
    }
    // v7.0.24: hitungan live turun di bawah 3/3 (mis. roti habis dari
    // inventaris, atau keluar partai) → flag dibersihkan, supaya
    // penyelesaian ulang yang asli nanti tetap ber-toast sekali.
    if (liveDoneCount < 3 && starterDoneShown) {
      try { localStorage.removeItem('parlementer_starter_done_shown'); } catch { /* abaikan */ }
    }
    el.innerHTML = [1, 2, 3, 4, 5].map((t) => {
      const q = foodQty(t);
      return `<button class="food-card ${q ? '' : 'empty'}" type="button" data-eat="${t}" ${q ? '' : 'disabled'} aria-label="Makan Makanan T${t}, tambah ${t * 10} energi">
      <span class="tier">T${t}</span><span class="val">⚡${t * 10}</span><span class="qty">×${q}</span>${q ? '<span class="eat">MAKAN</span>' : ''}</button>`;
    }).join('');
    // Kartu MAKANAN: ketuk kartu = makan (sama seperti tombol MAKAN di Inventaris).
    $$('#dash-food [data-eat]').forEach((b) => b.onclick = () => eatMeal(Number(b.dataset.eat)));
    // INVENTARIS (tiket #18 LIO, v3.1.0): SEMUA barang + jumlahnya di panel
    // dashboard (dulu hanya kartu T1 maks 6 — senjata/roti/bahan lain
    // tidak kelihatan). Daftar lengkap tetap ada di #/inventory.
    const invEl = $('#dash-inv-grid');
    if (invEl) {
      invEl.innerHTML = inv.items.length ? inv.items.map((i) => `<div class="inv-card"><div class="nm">${esc(i.name)}</div><div class="qty">×${i.qty}</div><div class="muted small">T${i.tier}</div></div>`).join('') : '<p class="muted">Inventaris kosong.</p>';
    }
  }).catch(() => { const el = $('#dash-food'); if (el) el.innerHTML = `<p class="muted">Gagal memuat makanan.</p>`; });
  // Panel UI batch 2 (angka dunia + kartu wilayah + PETA LANGSUNG + konvoi):
  // masing-masing diisi paralel; gagal satu tidak menggagalkan yang lain.
  const fillStats = api('/api/stats').then((s) => {
    const g = $('#dash-numbers-grid');
    if (g) {
      const w = s.world;
      g.innerHTML = `
      <div class="stat-cell"><div class="stat-label">👥 Populasi Dunia</div><div class="stat-num">${fmt(w.population)}</div><div class="stat-sub">Hari ${ME.world.day}</div></div>
      <div class="stat-cell"><div class="stat-label">🏳️ Negara</div><div class="stat-num">${fmt(w.countries)}</div><div class="stat-sub">${fmt(w.freeRegions)} wilayah belum bernegara</div></div>
      <div class="stat-cell"><div class="stat-label">🗺️ Wilayah</div><div class="stat-num">${fmt(w.regions)}</div><div class="stat-sub">${fmt(s.myRegion.population)} warga di wilayahku</div></div>
      <div class="stat-cell"><div class="stat-label">🟢 Online</div><div class="stat-num" id="dash-online-stat">${fmt(ME.onlineCount)}</div><div class="stat-sub"><span id="dash-online-stat-active">${fmt(ME.activeToday ?? 0)}</span> aktif hari ini</div></div>`;
    }
    const rb = $('#dash-region-body');
    if (rb) {
      const r = s.myRegion;
      // Aturan warna wilayah (pemilik, 27 Nov 2026): kartu wilayah tanpa
      // negara = kaca abu-abu + "?" — sama seperti ubin PETA LANGSUNG.
      document.querySelector('#dash-region')?.classList.toggle('free', !r.country_name);
      const infra = [['Kesehatan', r.health], ['Pendidikan', r.education], ['Militer', r.military], ['Industri', r.industry], ['Listrik', r.electricity]];
      const cost = r.name === 'Jakarta' ? 100 : 50;
      rb.innerHTML = `
      ${r.country_name ? '' : '<span class="region-q" aria-hidden="true">?</span>'}
      <p class="lbl-gold" style="margin:0">DITEMPATKAN DI</p>
      <h4 style="font-size:22px">${esc(r.name)}</h4>
      ${ME.travel ? `<div class="travel-card"><p class="teal-text small" style="margin:0">✈️ Dalam perjalanan: <b>${esc(ME.travel.fromRegionName || '')} → ${esc(ME.travel.toRegionName)}</b></p>
      <p class="small" style="margin:4px 0">Tiba dalam <b><span data-travel-countdown data-arrives-at="${ME.travel.arrivesAt}">${fmtCountdown(ME.travel.remainingMs)}</span></b></p>
      <div class="bar" role="img" aria-label="Progres perjalanan ${Math.round((ME.travel.progress || 0) * 100)} persen"><i data-travel-progress data-arrives-at="${ME.travel.arrivesAt}" data-total-ms="${ME.travel.totalMs || 0}" style="width:${Math.round((ME.travel.progress || 0) * 100)}%"></i></div></div>` : ''}
      <p class="muted">${r.country_name ? '🏳️ ' + esc(r.country_name) : '🕊️ Belum Bernegara'}</p>
      <div class="kv"><span class="k">Skor Kota</span><span class="v"><span class="region-score">${r.city_score}<small>/10</small></span></span></div>
      <div class="kv"><span class="k">Peringkat</span><span class="v">${r.rank}/17 wilayah</span></div>
      ${infra.map(([label, v]) => `<div class="infra-row"><span class="lbl">${label}</span><span class="bar"><i style="width:${Math.min(100, (Number(v) / 10) * 100)}%"></i></span><span class="val">${v}</span></div>`).join('')}
      <p class="muted small">🎓 Pendidikan kota ${r.education}/10 = rata-rata Pendidikan ${fmt(r.population)} warga — latihan di wilayah ini ${(1 + 0.02 * (Number(r.education) || 0)).toFixed(2).replace('.', ',')}× lebih cepat.</p>
      <div class="kv"><span class="k">Kapasitas Wilayah</span><span class="v">${r.capacity}% ${Number(r.capacity) >= 100 ? 'SEHAT' : ''}</span></div>
      ${r.resource_bonus ? `<div class="kv"><span class="k">Bonus Perintis</span><span class="v"><span class="chip teal">${esc(r.resource_bonus)}</span></span></div>` : ''}
      <div class="kv"><span class="k">Pemberontakan</span><span class="v">${r.rebellion}/5 pendukung</span></div>
      ${r.warActive ? '<p class="red-text small">⚔️ Perang sedang berlangsung di wilayah ini.</p>'
        : r.mySupport ? '<p class="teal-text small">✓ Kamu sudah mendukung pemberontakan di sini.</p>'
        : `<button class="btn-gold btn-sm" id="btn-dash-rebel" type="button">DUKUNG PEMBERONTAKAN · ${cost} emas hangus</button>`}`;
      $('#btn-dash-rebel')?.addEventListener('click', async () => {
        try { const res = await post('/api/regions/rebel', { region_id: r.id });
          toast(res.warStarted ? 'PERANG MELETUS! Pemberontakan dimulai!' : `Dukungan tercatat (${res.supporters}/5).`);
          await refreshMe(); route(); }
        catch (e) { toast(e.message); }
      });
    }
  }).catch(() => {
    const g = $('#dash-numbers-grid'); if (g) g.innerHTML = '<div class="stat-cell"><div class="stat-label">Gagal memuat</div><div class="stat-num">—</div></div>';
    const rb = $('#dash-region-body'); if (rb) rb.innerHTML = '<p class="muted">Gagal memuat kartu wilayah.</p>';
  });
  const fillMap = api('/api/regions').then((d) => {
    const el = $('#dash-map-tiles');
    if (!el) return;
    // Aturan peta (pemilik, 27 Nov 2026): wilayah yang BELUM jadi bagian
    // negara mana pun tampil sebagai KACA ABU-ABU dengan tanda "?" — bukan
    // warna negara (merah). Berlaku di ubin PETA LANGSUNG ini; peta besar
    // menyusul di batch lain.
    el.innerHTML = d.regions.map((r) => `
      <button class="map-tile ${r.id === d.mine ? 'mine' : ''} ${r.country_name ? '' : 'free'}" type="button" data-goto="#/regions/${r.id}" title="${esc(r.name)} — ${r.population} warga">
        ${r.country_name ? '' : '<span class="mt-q" aria-hidden="true">?</span>'}
        <span class="mt-name">${esc(r.name)}</span>
        <span class="mt-sub"><span class="mt-dot ${r.country_name ? '' : 'free'}"></span>${r.id === d.mine ? '<span class="you">📍 KAMU</span>' : esc(r.country_name || 'Belum Bernegara')}</span>
      </button>`).join('');
  }).catch(() => { const el = $('#dash-map-tiles'); if (el) el.innerHTML = '<p class="muted">Gagal memuat peta.</p>'; });
  const fillConvoy = api('/api/convoy').then((cv) => {
    const el = $('#dash-convoy-body');
    if (!el) return;
    el.innerHTML = `<div class="kv"><span class="k">Slot terpakai</span><span class="v">${cv.used}/${cv.slots} slot</span></div>` +
      (cv.convoys.length ? cv.convoys.map((x) => {
        const def = cv.buildings.find((b) => b.type === x.building);
        return `<div class="kv"><span class="k">${esc(def?.name || x.building)}</span><span class="v small muted">Berakhir ${fmtDate(x.expires_at)}</span></div>`;
      }).join('') : '<p class="muted">Belum ada bangunan. Konvoi berjalan kosong.</p>');
  }).catch(() => { const el = $('#dash-convoy-body'); if (el) el.innerHTML = '<p class="muted">Gagal memuat konvoi.</p>'; });
  // Kartu izin notifikasi push (v5.7.5): muncul otomatis bila pemain belum
  // memutuskan — lihat maybeShowPushCard(). Ikut ditunggu di allSettled di
  // bawah (v7.0.46, fix #80): kartu ini disisipkan di ATAS dashboard
  // (#push-card) — bila mendarat sesudah posisi scroll dikembalikan,
  // konten di bawahnya terdorong turun dan dashboard loncat lagi.
  const fillPush = maybeShowPushCard();
  // v7.0.46 (fix #80): fillAway + fillIssues ikut ditunggu — route() baru
  // dianggap selesai bila semua panel menetap, supaya pengembalian posisi
  // scroll di route() tidak didahului isi yang masih bergerak.
  await Promise.allSettled([fillElection, fillKronikOverlay, fillMissions, fillChronicle, fillInventory, fillStats, fillMap, fillConvoy, fillAway, fillIssues, fillPush]);
};

// Alias pendek '#/dash' → dashboard (dipakai tes modal-dom + tautan
// lama) — BUKAN fallback umum: slug lain yang tak dikenal tetap 404.
// Ditaruh SETELAH ROUTES.dashboard didefinisikan (load order).
ROUTES.dash = ROUTES.dashboard;

ROUTES.chronicle = async () => {
  const ch = await api('/api/chronicle');
  const hasPending = ch.chapters.some((c) => c.done < c.total || !c.claimed);
  $('#page').innerHTML = page('KRONIKMU', 'Ikuti babak demi babak, kumpulkan hadiah emas.', `
  ${hasPending ? `<div class="panel" style="text-align:center"><button class="btn-gold" type="button" data-kronik-guide="1">${t('dash.kronikGuide.cta')}</button></div>` : ''}
  ${ch.chapters.map((c, idx) => `
    <div class="panel">
      <div class="panel-head"><h3>📖 Babak ${ROMAN[idx] || c.chapter} — ${esc(c.title)}</h3><span class="chip">${c.done}/${c.total} · +${c.reward} emas</span></div>
      <div class="quote">${esc(CHRONICLE_QUOTES[c.chapter] || '')}</div>
      <div class="seg-bar" role="img" aria-label="Progres ${c.done} dari ${c.total} tugas">${Array.from({ length: c.total }, (_, i) => `<i class="${i < c.done ? 'on' : ''}"></i>`).join('')}</div>
      ${c.tasks.map((t) => `<div class="task-row ${t.done ? 'done' : ''}"><span class="task-dot"></span><span>${esc(t.label)}${TASK_HINTS[t.key] ? `<br><small class="muted">${esc(TASK_HINTS[t.key])}</small>` : ''}</span></div>`).join('')}
      ${c.done === c.total && !c.claimed ? `<button class="btn-gold" data-chronicle="${c.chapter}">KLAIM +${c.reward} EMAS</button>` : c.claimed ? '<p class="teal-text small">✓ Hadiah sudah diklaim.</p>' : ''}
    </div>`).join('')}`);
  $$('[data-chronicle]').forEach((b) => b.onclick = async () => {
    try { await post('/api/chronicle/claim', { chapter: Number(b.dataset.chronicle) }); toast('Hadiah babak diterima!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- INVENTARIS ----------
ROUTES.inventory = async () => {
  // Rombak v7.0.59: tampilan di public/js/inventory-ui.js (renderInventoryPage).
  // Pasar global dimuat paralel untuk harga terbaik + jumlah katalog
  // komoditas; bila gagal, inventaris tetap tampil (market = null).
  const [inv, market] = await Promise.all([
    api('/api/inventory'),
    api('/api/market?scope=global').catch(() => null),
  ]);
  renderInventoryPage(inv, market);
};

// ---------- KONVOI ----------
ROUTES.convoy = async () => {
  const cv = await api('/api/convoy');
  // Info slot berikutnya (#86): ambang level yang memberi +1 slot, supaya
  // pemain tahu kapan slot berikutnya terbuka tanpa harus menabrak error.
  const nextHint = cv.nextSlotLevel ? ` · slot level berikutnya di Level ${cv.nextSlotLevel}` : '';
  $('#page').innerHTML = page('KONVOI', `${cv.used}/${cv.slots} slot terpakai · tiap bangunan berdiri 7 hari lalu roboh${nextHint}`, `
  <div class="panel"><h3>🏗️ BANGUN KONVOI</h3>
    <p class="muted small">Satu bangunan per jenis dalam satu waktu. Biaya dibayar BAHAN MENTAH dari inventarismu (bukan emas lagi). Bahan tingkat atas bisa menggantikan: 1× T2 = 2× T1 (komoditas sama). Slot tambahan di Level 25 / 50 / 100 dan Premium.</p>
    ${cv.buildings.map((b) => {
      const recipe = (b.cost || []).map((it) => `${esc(it.name)} ${it.owned ?? 0}/${it.qty}`).join(' + ');
      const afford = (b.cost || []).every((it) => (it.owned ?? 0) >= it.qty);
      return `
      <div class="kv"><span class="k">${esc(b.name)}<br><small class="muted">${esc(b.desc)}</small><br><small class="${afford ? '' : 'muted'}" style="${afford ? 'color:#3fb950' : ''}">🧱 ${recipe}</small></span>
      <span class="v">${cv.convoys.some((x) => x.building === b.type) ? '✓ Dibangun' : `<button class="btn-gold btn-sm" data-build="${b.type}" ${afford ? '' : 'disabled'}>BANGUN</button>`}</span></div>`;
    }).join('')}
  </div>
  <div class="panel"><h3>🚚 KONVOIMU</h3>
    ${cv.convoys.length ? cv.convoys.map((x) => {
      const def = cv.buildings.find((b) => b.type === x.building);
      return `<div class="kv"><span class="k">${esc(def?.name || x.building)}<br><small class="muted">Berakhir ${fmtDate(x.expires_at)}</small></span>
      <span class="v"><button class="btn-danger btn-sm" data-demolish="${x.id}">Bongkar</button></span></div>`;
    }).join('') : '<p class="muted">Belum ada bangunan. Konvoi berjalan kosong.</p>'}
  </div>`);
  $$('[data-build]').forEach((b) => b.onclick = async () => {
    try { await post('/api/convoy/build', { building: b.dataset.build }); toast('Bangunan konvoi didirikan.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-demolish]').forEach((b) => b.onclick = async () => {
    // Tahap 3: bongkar konvoi itu destruktif (bonus hilang, bahan yang
    // sudah dibayar tidak kembali) — minta konfirmasi dulu.
    if (!confirm('Bongkar bangunan konvoi ini? Bonusnya hilang dan bahan yang sudah dibayar tidak kembali.')) return;
    try { await post('/api/convoy/demolish', { id: Number(b.dataset.demolish) }); toast('Bangunan dibongkar.'); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- PENCAPAIAN ----------
ROUTES.achievements = async () => {
  const a = await api('/api/achievements');
  const cats = [...new Set(a.achievements.map((x) => x.cat))];
  $('#page').innerHTML = page('PENCAPAIAN', `Total hadiah yang masih bisa diraih: ${fmt(a.totalGold)} emas`, cats.map((cat) => `
    <div class="panel"><h3>🏆 ${esc(cat)}</h3>
    ${a.achievements.filter((x) => x.cat === cat).map((x) => `
      <div class="kv"><span class="k">${x.claimed ? '✓' : x.ready ? '★' : '○'} ${esc(x.label)}<br><small class="muted">Hadiah +${x.reward} emas</small></span>
      <span class="v">${x.progress}/${x.target} ${x.ready ? `<button class="btn-gold btn-sm" data-ach="${x.key}">KLAIM</button>` : x.claimed ? 'Diklaim' : ''}</span></div>
      <div class="bar" style="margin:4px 0 10px"><i style="width:${Math.min(100, x.progress / x.target * 100)}%"></i></div>`).join('')}
    </div>`).join(''));
  $$('[data-ach]').forEach((b) => b.onclick = async () => {
    try { const r = await post('/api/achievements/claim', { key: b.dataset.ach }); toast(`Pencapaian diklaim: +${r.reward} emas!`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- NOTIFIKASI ----------
// Tab notifikasi (tiket #16 Vincent, v3.1.0): Terbaru | Sistem | Pasar —
// supaya tidak perlu scroll jauh. Pemetaan kategori: Pasar = EKONOMI
// (bonus perusahaan, pasar); Sistem = sisanya (SISTEM, ADMIN, POLITIK,
// PERANG, DIPLOMASI, SOSIAL). Tab aktif disimpan di memori selama sesi.
let notifTab = 'terbaru';
const NOTIF_TABS = [
  { key: 'terbaru', label: 'Terbaru', match: () => true },
  { key: 'sistem', label: 'Sistem', match: (x) => x.category !== 'EKONOMI' },
  { key: 'pasar', label: 'Pasar', match: (x) => x.category === 'EKONOMI' },
];
ROUTES.notifications = async () => {
  const [n, ann] = await Promise.all([api('/api/notifications'), api('/api/announcements')]);
  const renderNotifList = () => {
    const tab = NOTIF_TABS.find((t) => t.key === notifTab) || NOTIF_TABS[0];
    const list = n.notifications.filter(tab.match);
    const box = $('#notif-list');
    if (box) box.innerHTML = list.length ? list.map((x) => `
      <div class="kv"><span class="k">${x.category === 'SISTEM'
        ? '<span class="chip teal">⚙️ SISTEM</span>'
        : `<span class="chip">${esc(x.category)}</span>`} <b>${esc(x.title)}</b><br><small class="muted">${esc(x.content)}</small></span>
      <span class="v small muted" style="white-space:nowrap;flex-shrink:0">${ago(x.created_at)}</span></div>`).join('')
      : '<p class="muted">Belum ada notifikasi di tab ini.</p>';
    $$('#notif-tabs [data-ntab]').forEach((b) => b.classList.toggle('active', b.dataset.ntab === tab.key));
  };
  $('#page').innerHTML = page('NOTIFIKASI', '', `
  <div class="panel">
    <div class="panel-head"><h3>🔔 Pusat Notifikasi</h3><button class="btn-ghost btn-sm" id="btn-read-all">Tandai Semua Dibaca</button></div>
    <div class="tabs" id="notif-tabs">${NOTIF_TABS.map((t) => `<button class="tab ${t.key === notifTab ? 'active' : ''}" type="button" data-ntab="${t.key}">${t.label} (${n.notifications.filter(t.match).length})</button>`).join('')}</div>
    <div id="notif-list"></div>
  </div>
  <div class="panel" id="notif-announcements">
    <div class="panel-head"><h3>📣 APA YANG BARU</h3><span class="chip">Pengumuman update game</span></div>
    <p class="muted small">Ini PENGUMUMAN resmi update game dari admin — berbeda dari notifikasi pribadimu di atas (yang bertanda ⚙️ SISTEM itu pesan sistem untukmu, bukan pengumuman).</p>
    ${ann.announcements.length ? ann.announcements.map((a) => `
      <div class="${a.read ? '' : 'announce-unread'}" style="margin-bottom:14px">
        <div class="kv"><span class="k"><span class="chip">Update #${a.num}</span> <b>${esc(a.title)}</b><br><small class="muted">${fmtDate(a.created_at)}</small></span>
        <span class="v small" style="white-space:nowrap;flex-shrink:0">${a.read ? '<span class="muted">Dibaca</span>' : `<button class="btn-gold btn-sm" data-ann-read="${a.id}">Tandai Dibaca</button>`}</span></div>
        <p class="announce-body">${esc(a.body)}</p>
      </div>`).join('')
      : '<p class="muted">Belum ada pengumuman.</p>'}
  </div>`);
  renderNotifList();
  $$('#notif-tabs [data-ntab]').forEach((b) => b.onclick = () => { notifTab = b.dataset.ntab; renderNotifList(); });
  $$('[data-ann-read]').forEach((b) => b.onclick = async () => {
    try { await post('/api/announcements/read', { id: Number(b.dataset.annRead) }); route(); }
    catch (e) { toast(e.message); }
  });
  // "Tandai Semua Dibaca" juga menandai semua pengumuman dibaca — lencana
  // 🔔 menghitung keduanya, jadi keduanya harus bisa dibersihkan di sini.
  $('#btn-read-all').onclick = async () => { await post('/api/notifications/read'); await post('/api/announcements/read', { all: true }); await refreshMe(); route(); };
};

// ---------- AKTIVITAS SAYA (Tahap 3, §7) ----------
// Riwayat transaksi pasar + aktivitas/pemberitahuan warga (50 terbaru).
ROUTES.activity = async () => {
  const a = await api('/api/activity');
  // Uang transaksi per baris mengikuti mata uang ruangannya (global = emas,
  // lokal = Rupiah) — nilai API tetap USD, diformat di sini.
  const txMoney = (t, v) => t.scope === 'global' ? fmt(v, 2) + ' emas' : (ME.regionCurrency ? fmtLocal(v, ME.regionCurrency) : fmtRp(v));
  $('#page').innerHTML = page('AKTIVITAS SAYA', 'Transaksi pasar dan aktivitas terakhirmu (50 terbaru)', `
  <div class="panel"><h3>🛒 TRANSAKSI PASAR</h3>
    ${a.transactions.length ? a.transactions.map((t) => `
      <div class="kv"><span class="k">${t.direction === 'beli' ? '🛍️ BELI' : '💰 JUAL'} ${esc(t.commodity_name)} · T${t.tier} ×${t.qty}<br>
        <small class="muted">${txMoney(t, t.price_each)}/unit · ${esc(t.scope === 'global' ? 'Pasar Global' : 'Pasar Lokal')}</small></span>
      <span class="v" style="flex-shrink:0">${t.direction === 'beli' ? '−' : '+'}${txMoney(t, t.total)}<br><small class="muted" style="white-space:nowrap">${ago(t.created_at)}</small></span></div>`).join('')
      : emptyState('🛒', 'Belum ada transaksi', 'Jual beli di Pasar atau Pasar Global akan tercatat di sini.')}
  </div>
  <div class="panel"><h3>🔔 AKTIVITAS &amp; PEMBERITAHUAN</h3>
    ${a.events.length ? a.events.map((x) => `
      <div class="kv"><span class="k"><span class="chip">${esc(x.category)}</span> <b>${esc(x.title)}</b><br><small class="muted">${esc(x.content)}</small></span>
      <span class="v small muted" style="white-space:nowrap;flex-shrink:0">${ago(x.created_at)}</span></div>`).join('')
      : '<p class="muted">Belum ada aktivitas.</p>'}
  </div>`);
};

// ---------- PROFIL ----------
ROUTES.profile = async (username) => {
  const name = username || ME.citizen.username;
  const p = await api('/api/profile/' + encodeURIComponent(name));
  const pr = p.profile;
  const isSelf = pr.user_id === ME.citizen.user_id;
  // Teman (v6.0.3): daftar + status pertemanan dengan warga yang dilihat.
  // Gagal muat teman tidak boleh menggagalkan halaman profil.
  let fr = { friends: [], incoming: [], outgoing: [] };
  try { fr = await api('/api/friends'); } catch { /* tanpa teman tetap tampil */ }
  const friendStatus = isSelf ? 'self'
    : fr.friends.some((f) => f.citizen_id === pr.citizen_id) ? 'friend'
    : fr.incoming.some((f) => f.citizen_id === pr.citizen_id) ? 'incoming'
    : fr.outgoing.some((f) => f.citizen_id === pr.citizen_id) ? 'outgoing' : 'none';
  $('#page').innerHTML = page('BERKAS WARGA', '', `
  <div class="profile-hero ${pr.country_name ? '' : 'free'}">
    ${pr.country_name ? '' : '<span class="hero-q" aria-hidden="true">?</span>'}
    <div class="profile-hero-name">${esc(pr.username)}${pr.isPremium ? ' ◆' : ''}${titleTag(pr.title)}</div>
    <div class="profile-hero-sub">
      ${pr.country_name ? `<span><span class="dot-red">■</span> ${esc(pr.country_name)}</span>` : '<span><span class="dot-free">?</span> Belum Bernegara</span>'}
      <span><span class="muted">📍</span> ${esc(pr.region_name)}</span>
    </div>
  </div>
  <div class="panel">
    <div class="panel-head"><h3>👤 IDENTITAS</h3><span class="chip">LEVEL ${pr.level}</span></div>
    <div class="profile-avatar-row">
      <span id="profile-avatar">${profilePhotoHtml(pr.avatar, pr.username)}</span>
      ${pr.user_id === ME.citizen.user_id ? `
      <div>
        <input type="file" id="avatar-file" accept="image/*" hidden>
        <button class="btn-gold btn-sm" id="btn-avatar-change" type="button">📷 Ubah Foto</button>
        ${pr.avatar ? `<button class="btn-ghost btn-sm" id="btn-avatar-delete" type="button">🗑 Hapus Foto</button>` : ''}
        <div id="avatar-preview" style="margin-top:8px"></div>
        <p class="muted small">Foto menyesuaikan ukuran aslinya (sisi terpanjang maks 256px, maks 500 KB).</p>
      </div>` : ''}
    </div>
    <div class="kv"><span class="k">ID Pemain</span><span class="v"><b>${esc(pr.publicId)}</b></span></div>
    <div class="kv"><span class="k">Kewarganegaraan</span><span class="v">${esc(pr.country_name || 'Belum Bernegara')}</span></div>
    <div class="kv"><span class="k">Daerah asal</span><span class="v">${esc(pr.region_name)}</span></div>
    <div class="kv"><span class="k">Partai</span><span class="v">${pr.party ? esc(pr.party.name) + ' [' + esc(pr.party.tag) + ']' : '—'}</span></div>
    <div class="kv"><span class="k">Bergabung</span><span class="v">${fmtDate(pr.created_at)}</span></div>
    <div class="kv"><span class="k">Status</span><span class="v">${pr.online ? '<span class="online-badge">● Online</span>' : esc(pr.last_seen_label || (pr.last_seen_at ? 'Terakhir online ' + ago(pr.last_seen_at) : 'Belum pernah terlihat online'))}</span></div>
    ${isSelf ? `<div class="kv" id="profile-premium-row"><span class="k">Premium</span><span class="v">${pr.isPremium ? 'Aktif sampai ' + fmtDate(ME.citizen.premium_until) : 'Tidak aktif'}</span></div>` : ''}
    <div class="kv"><span class="k">Skor Kredit</span><span class="v"><b style="color:${pr.credit?.color || '#3fb950'}">${pr.credit_score ?? 100}/100 · ${esc(pr.credit?.label || 'Baik')}</b></span></div>
    <div class="kv"><span class="k">Reputasi Dagang</span><span class="v"><b>${esc(pr.trade_reputation || 'Pedagang Baru')}</b> · ${fmt(pr.trades_completed || 0)} transaksi selesai</span></div>
    <div class="kv"><span class="k">Kekuatan Militer</span><span class="v">⚔️ ${pr.military_power ?? 0}</span></div>
    ${pr.bio ? `<p style="margin-top:10px">${esc(pr.bio)}</p>` : ''}
    ${pr.user_id === ME.citizen.user_id ? `<div style="margin-top:12px">
      <label class="small muted">BIOGRAFI (maks 1000 karakter)</label>
      <textarea id="profile-bio" rows="3" style="width:100%;margin-top:4px">${esc(pr.bio || '')}</textarea>
      <button class="btn-gold btn-sm" id="btn-save-profile-bio" type="button" style="margin-top:6px">Simpan Biografi</button>
    </div>` : ''}
  </div>
  <div class="panel" id="ktp-card">
    <div class="panel-head"><h3>🪪 ${esc(t('ktp.title'))}</h3><span class="chip">KTP</span></div>
    ${pr.ktp ? `
    <div class="kv"><span class="k">${esc(t('ktp.number'))}</span><span class="v"><b id="ktp-number">${esc(pr.ktp.number)}</b></span></div>
    <div class="kv"><span class="k">${esc(t('ktp.name'))}</span><span class="v">${esc(pr.ktp.name)}</span></div>
    <div class="kv"><span class="k">${esc(t('ktp.country'))}</span><span class="v">${esc(pr.ktp.country)}</span></div>
    <div class="kv"><span class="k">${esc(t('ktp.region'))}</span><span class="v">${esc(pr.ktp.region)}</span></div>
    <div class="kv"><span class="k">${esc(t('ktp.level'))}</span><span class="v">${pr.ktp.level}</span></div>
    <div class="kv"><span class="k">${esc(t('ktp.issued'))}</span><span class="v">${fmtDate(pr.ktp.issuedAt)}</span></div>
    <p class="muted small">${esc(t('ktp.note'))}</p>` : `
    <p class="muted" id="ktp-empty">${esc(t('ktp.empty'))}</p>`}
  </div>
  ${!isSelf ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
    ${friendStatus === 'friend' ? `<button class="btn-gold" data-goto="#/messages/${pr.citizen_id}" type="button">💬 Chat dengan ${esc(pr.username)}</button><button class="btn-ghost btn-sm" data-friend-remove="${esc(pr.username)}" type="button">👥 Hapus Teman</button>`
    : friendStatus === 'incoming' ? `<span class="chip">👥 ${esc(pr.username)} ingin berteman denganmu</span><button class="btn-gold btn-sm" data-friend-accept="${esc(pr.username)}" type="button">✔ Terima Pertemanan</button><button class="btn-ghost btn-sm" data-friend-decline="${esc(pr.username)}" type="button">✖ Tolak</button>`
    : friendStatus === 'outgoing' ? `<span class="chip">⏳ Permintaan teman terkirim</span><button class="btn-ghost btn-sm" data-friend-cancel="${esc(pr.username)}" type="button">Batalkan Permintaan</button>`
    : `<button class="btn-gold" data-friend-add="${esc(pr.username)}" type="button">➕ Tambah Teman</button><button class="btn-gold" data-goto="#/messages/${pr.citizen_id}" type="button">💬 Chat dengan ${esc(pr.username)}</button>`}
  </div>` : ''}
  ${isSelf ? `<div class="panel" id="friends-panel"><h3>👥 TEMAN (${fr.friends.length})</h3>
    ${fr.incoming.length ? `<p class="small" style="margin:8px 0 4px"><b>Permintaan masuk (${fr.incoming.length})</b></p>${fr.incoming.map((f) => `<div class="kv"><span class="k"><span data-goto="#/profile/${encodeURIComponent(f.username)}" style="cursor:pointer" title="Lihat profil ${esc(f.username)}">${esc(f.username)}</span> <span class="muted small">Lv ${f.level}</span></span><span class="v"><button class="btn-gold btn-sm" data-friend-accept="${esc(f.username)}" type="button">✔ Terima</button> <button class="btn-ghost btn-sm" data-friend-decline="${esc(f.username)}" type="button">Tolak</button></span></div>`).join('')}` : ''}
    ${fr.friends.length ? fr.friends.map((f) => `<div class="kv"><span class="k"><span data-goto="#/profile/${encodeURIComponent(f.username)}" style="cursor:pointer" title="Lihat profil ${esc(f.username)}">${esc(f.username)}</span>${titleTag(f.title)} <span class="muted small">Lv ${f.level}${f.region_name ? ' · ' + esc(f.region_name) : ''}</span> ${f.online ? '<span class="online-badge">● Online</span>' : `<span class="muted small">${esc(f.last_seen_label || '')}</span>`}</span><span class="v"><button class="btn-gold btn-sm" data-goto="#/messages/${f.citizen_id}" type="button">💬 DM</button> <button class="btn-ghost btn-sm" data-friend-remove="${esc(f.username)}" type="button">Hapus</button></span></div>`).join('') : '<p class="muted small">Belum ada teman. Tambah teman dari profil warga lain atau lewat nama di bawah.</p>'}
    ${fr.outgoing.length ? `<p class="small" style="margin:8px 0 4px"><b>Menunggu jawaban (${fr.outgoing.length})</b></p>${fr.outgoing.map((f) => `<div class="kv"><span class="k">${esc(f.username)} <span class="muted small">Lv ${f.level}</span></span><span class="v"><button class="btn-ghost btn-sm" data-friend-cancel="${esc(f.username)}" type="button">Batalkan</button></span></div>`).join('')}` : ''}
    <div style="display:flex;gap:6px;margin-top:10px"><input id="friend-add-input" type="text" placeholder="Nama warga…" style="flex:1" maxlength="24"><button class="btn-gold btn-sm" id="btn-friend-add-by-name" type="button">➕ Tambah</button></div>
  </div>` : ''}
  ${pr.referral ? `<div class="panel"><h3>🔗 KODE REFERRAL</h3>
    <div class="kv"><span class="k">Kode referralmu</span><span class="v"><b>${esc(pr.referral.code)}</b> <button class="btn-gold btn-sm" id="btn-copy-ref" type="button">Salin</button></span></div>
    <div class="kv"><span class="k">Link ajakan</span><span class="v small">${esc(location.origin + '/?ref=' + pr.referral.code)}</span></div>
    <div class="kv"><span class="k">Orang yang memakai kodemu</span><span class="v">${pr.referral.uses} orang</span></div>
    <div class="kv"><span class="k">Emas dari referral</span><span class="v gold-text">+${fmt(pr.referral.goldEarned)} emas</span></div>
    <p class="muted small">Setiap warga baru yang memakai kodemu memberimu +200 emas + 2 hari Premium — dan dia mendapat +100 emas + 1 hari Premium.</p>
    <button class="btn-gold btn-sm" id="btn-invite-profile" type="button" style="margin-top:8px">👥 UNDANG TEMAN</button>
  </div>` : ''}
  <div class="panel"><h3>📊 ATRIBUT</h3>
    <div class="kv"><span class="k">Kekuatan</span><span class="v">${pr.attr_str}</span></div>
    <div class="kv"><span class="k">Pendidikan</span><span class="v">${pr.attr_edu}</span></div>
    <div class="kv"><span class="k">Ekonomi</span><span class="v">${pr.attr_eco}</span></div>
  </div>
  <div class="panel"><h3>⚔️ CATATAN MEDAN PERANG</h3>
    <div class="kv"><span class="k">Total kerusakan</span><span class="v">${fmt(pr.total_damage)}</span></div>
    <div class="kv"><span class="k">Serangan</span><span class="v">${pr.attacks}</span></div>
    <div class="kv"><span class="k">Serangan garis depan</span><span class="v">${pr.frontline_attacks}</span></div>
  </div>
  <div class="panel"><h3>💼 CATATAN KERJA</h3>
    <div class="kv"><span class="k">Shift dikerjakan</span><span class="v">${pr.shifts}</span></div>
    <div class="kv"><span class="k">Total gaji</span><span class="v">${ME.regionCurrency ? fmtLocal(pr.total_salary, ME.regionCurrency) : fmtRp(pr.total_salary)}</span></div>
    <div class="kv"><span class="k">Total upah bahan</span><span class="v">~${ME.regionCurrency ? fmtLocal(pr.total_goods_usd || 0, ME.regionCurrency) : fmtRp(pr.total_goods_usd || 0)} (setara)</span></div>
    ${(pr.total_goods_usd || 0) > 0 ? '<p class="muted small">Shift ADMIN &amp; bagi hasil dibayar bahan mentah, bukan Rupiah — nilai di atas dihitung dari harga acuan bahan. Jadi "Total gaji Rp0" bukan bug: gajimu dibayar bahan.</p>' : ''}
    <div class="kv"><span class="k">Perusahaan dikelola</span><span class="v">${pr.companies.length}</span></div>
  </div>
  ${pr.companies.length ? `<div class="panel"><h3>🏭 PERUSAHAAN</h3>${pr.companies.map((c) => `<div class="kv"><span class="k">${esc(c.name)}</span><span class="v">${esc(c.type)}</span></div>`).join('')}</div>` : ''}
  ${pr.articles.length ? `<div class="panel"><h3>📰 ARTIKEL TERBARU</h3>${pr.articles.map((a) => `<div class="kv"><span class="k">${esc(a.title)}</span><span class="v small muted">${fmtDate(a.created_at)}</span></div>`).join('')}</div>` : ''}
  ${pr.user_id === ME.citizen.user_id ? `<button class="btn-ghost" data-goto="#/settings">✏️ Edit Profil</button>` : ''}`);
  const copyBtn = $('#btn-copy-ref');
  if (copyBtn && pr.referral) {
    copyBtn.onclick = async () => {
      const link = location.origin + '/?ref=' + pr.referral.code;
      try { await navigator.clipboard.writeText(link); toast('Link referral disalin!'); }
      catch {
        const ta = document.createElement('textarea');
        ta.value = link; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); toast('Link referral disalin!'); } catch { toast(link); }
        document.body.removeChild(ta);
      }
    };
  }
  // Tombol UNDANG TEMAN di panel referral profil (UI batch 2).
  const inviteBtn = $('#btn-invite-profile');
  if (inviteBtn && pr.referral) inviteBtn.onclick = () => openReferralModal(pr.referral.code);

  // Aksi teman (v6.0.3): tambah/terima/tolak/batal/hapus — satu handler
  // untuk semua tombol [data-friend-*] di halaman profil.
  document.querySelectorAll('[data-friend-add],[data-friend-accept],[data-friend-decline],[data-friend-cancel],[data-friend-remove]').forEach((btn) => {
    btn.onclick = async () => {
      const d = btn.dataset;
      const endpoint = d.friendAdd ? '/api/friends/request' : d.friendAccept ? '/api/friends/accept' : d.friendDecline ? '/api/friends/decline' : d.friendCancel ? '/api/friends/cancel' : '/api/friends/remove';
      const username = d.friendAdd || d.friendAccept || d.friendDecline || d.friendCancel || d.friendRemove;
      const msg = d.friendAdd ? 'Permintaan teman terkirim.' : d.friendAccept ? `Kamu dan ${username} sekarang berteman!` : d.friendDecline ? 'Permintaan teman ditolak.' : d.friendCancel ? 'Permintaan teman dibatalkan.' : `${username} dihapus dari daftar teman.`;
      try { await post(endpoint, { username }); toast(msg); route(); }
      catch (e) { toast(e.message); }
    };
  });
  // Tambah teman lewat nama (panel TEMAN di profil sendiri).
  const friendAddByNameBtn = $('#btn-friend-add-by-name');
  if (friendAddByNameBtn) friendAddByNameBtn.onclick = async () => {
    const username = ($('#friend-add-input')?.value || '').trim();
    if (!username) { toast('Tulis nama warga dulu.'); return; }
    try { await post('/api/friends/request', { username }); toast('Permintaan teman terkirim.'); route(); }
    catch (e) { toast(e.message); }
  };

  // Edit BIO langsung dari profil sendiri (saran Vincent, tiket #9) —
  // tanpa lewat Pengaturan. Simpan lalu muat ulang halaman profil.
  const bioSaveBtn = $('#btn-save-profile-bio');
  if (bioSaveBtn) bioSaveBtn.onclick = async () => {
    try { await post('/api/profile/bio', { bio: $('#profile-bio').value }); toast('Biografi disimpan.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };

  // ---------- FOTO PROFIL (hanya profil sendiri) ----------
  // Penentu "profil sendiri" = ID warga (user_id), BUKAN username — nama
  // tampil selalu huruf besar lewat CSS (.profile-hero-name uppercase),
  // jadi perbandingan nama rawan salah bila nama diketik/dibuka dengan
  // huruf berbeda; ID tidak pernah salah eja dan tidak berubah saat rename.
  if (pr.user_id === ME.citizen.user_id) {
    let pendingAvatar = null;
    let pendingAvatarSm = null;
    const fileInput = $('#avatar-file');
    $('#btn-avatar-change').onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      const processed = await processAvatarFile(f);
      if (!processed || processed.error) {
        toast(imageErrorMessage(processed?.error, processed?.sizeKb));
        fileInput.value = '';
        return;
      }
      pendingAvatar = processed.avatar;
      pendingAvatarSm = processed.avatarSm;
      $('#avatar-preview').innerHTML = `
        <img src="${esc(pendingAvatar)}" class="avatar-img" style="width:144px;height:144px" alt="Pratinjau foto profil">
        <div class="row" style="margin-top:8px">
          <button class="btn-gold btn-sm" id="btn-avatar-save" type="button">Simpan Foto</button>
          <button class="btn-ghost btn-sm" id="btn-avatar-cancel" type="button">Batal</button>
        </div>`;
      $('#btn-avatar-save').onclick = async () => {
        try { await post('/api/profile/avatar', { avatar: pendingAvatar, avatar_sm: pendingAvatarSm }); toast('Foto profil disimpan.'); await refreshMe(); route(); }
        catch (e) { toast(e.message); }
      };
      $('#btn-avatar-cancel').onclick = () => { pendingAvatar = null; pendingAvatarSm = null; fileInput.value = ''; $('#avatar-preview').innerHTML = ''; };
    };
    const delBtn = $('#btn-avatar-delete');
    if (delBtn) delBtn.onclick = async () => {
      if (!confirm('Hapus foto profil dan kembali ke avatar default?')) return;
      try { await post('/api/profile/avatar/delete'); toast('Foto profil dihapus.'); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    };
    // Foto profil wajib (v8.0.33, anti-bot): sorot bagian foto bila akun
    // terkunci (modul photo-gate.js) — pemain langsung tahu harus ke mana.
    if (typeof enhancePhotoGateProfile === 'function') enhancePhotoGateProfile();
  }
};

// ---------- PENGATURAN ----------
// ---------- BUAT PASSWORD BARU (Lupa Password, v5.5.0) ----------
// Halaman ini HANYA untuk akun yang masuk lewat persetujuan reset
// (pw_reset_required = 1) — route() memaksa akun itu ke sini sampai
// password baru disimpan. Endpoint menolak bila flag tidak menyala.
ROUTES['reset-password'] = async () => {
  $('#page').innerHTML = page('🔑 BUAT PASSWORD BARU', 'Akunmu masuk lewat persetujuan reset password. Atur password barumu di sini — setelah ini kamu langsung bisa main.', `
  <div class="panel" style="max-width:520px;margin:0 auto">
    <form id="form-reset-password" class="auth-form">
      <label>PASSWORD BARU<input type="password" name="password" placeholder="Minimal 6 karakter" required minlength="6" autocomplete="new-password"></label>
      <div class="pw-meter" id="reset-pw-meter" aria-live="polite" hidden><div class="pw-meter-bar"><span class="pw-meter-fill"></span></div><div class="pw-meter-text"></div></div>
      <label>ULANGI PASSWORD BARU<input type="password" name="password_confirm" placeholder="Ketik ulang password barumu" required minlength="6" autocomplete="new-password"></label>
      <div id="reset-error" class="auth-error" hidden></div>
      <button class="btn-gold big" type="submit">SIMPAN PASSWORD BARU</button>
      <button class="btn-text" id="btn-reset-logout" type="button">Bukan akunmu? Keluar</button>
    </form>
  </div>`);
  $('#form-reset-password').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const err = $('#reset-error');
    err.hidden = true;
    try {
      const newPassword = String(fd.get('password') || '');
      await post('/api/auth/reset-password', { password: newPassword, password_confirm: String(fd.get('password_confirm') || '') });
      // Ingat Login (v5.7.17): perbarui kata sandi tersimpan supaya tidak
      // basi (login lama tetap terisi kata sandi baru setelah reset).
      const saved = readRememberedLogin();
      if (saved) saveRememberedLogin(saved.email, newPassword);
      else if (ME?.user?.email) saveRememberedLogin(ME.user.email, newPassword);
      toast('Password baru disimpan. Selamat datang kembali!');
      await refreshMe();
      location.hash = '#/dashboard';
      route();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  };
  // Meter kekuatan kata sandi (v8.0.21, Lane 14 — modul password-meter.js)
  // — sama seperti form daftar.
  if (typeof wirePasswordMeter === 'function') wirePasswordMeter(
    document.querySelector('#form-reset-password input[name="password"]'),
    document.querySelector('#reset-pw-meter'));
  $('#btn-reset-logout').onclick = logout;
};

ROUTES.settings = async () => {
  const c = ME.citizen;
  const blocked = await api('/api/chat/blocked').catch(() => ({ blocked: [] }));
  const pushStatus = await api('/api/push/status').catch(() => ({ configured: false }));
  $('#page').innerHTML = page(t('settings.title'), '', `
  <div class="panel"><h3>${t('settings.lang.title')}</h3>
    <p class="muted small">${t('settings.lang.desc')}</p>
    <div class="lang-switch lang-switch-inline" role="group" aria-label="Bahasa / Language">
      <button type="button" data-lang="id">${t('settings.lang.id')}</button>
      <button type="button" data-lang="en">${t('settings.lang.en')}</button>
    </div>
  </div>
  <div class="panel"><h3>${t('settings.identity')}</h3>
    <label><span>${t('settings.bio.label')}</span><textarea id="set-bio" rows="3">${esc(c.bio || '')}</textarea></label>
    <button class="btn-gold" id="btn-save-bio">${t('settings.bio.save')}</button>
  </div>
  <div class="panel"><h3>${t('settings.blocked.title')}</h3>
    <p class="muted small">${t('settings.blocked.desc')}</p>
    ${blocked.blocked.length ? blocked.blocked.map((b) => `<div class="kv"><span class="k">${avatarHtml(b.avatar, b.username, 32)} ${esc(b.username)}</span>
      <span class="v"><button class="btn-ghost btn-sm" data-unblock="${b.citizen_id}" type="button">${t('settings.blocked.unblock')}</button></span></div>`).join('')
      : `<p class="muted">${t('settings.blocked.none')}</p>`}
  </div>
  <div class="panel"><h3>${t('settings.rename.title')}</h3>
    <p class="muted small">${t('settings.rename.desc')}</p>
    <div class="row"><input id="set-name" placeholder="${t('settings.rename.ph')}" style="flex:2"><button class="btn-gold" id="btn-rename">${t('settings.rename.btn')}</button></div>
  </div>
  <div class="panel"><h3>${t('settings.sound.title')}</h3>
    <p class="muted small">${t('settings.sound.desc')}</p>
    <button class="btn-gold" id="btn-sound-toggle">${soundEnabled() ? t('settings.sound.on') : t('settings.sound.off')}</button>
  </div>
  <div class="panel"><h3>${t('settings.music.title')}</h3>
    <p class="muted small">${t('settings.music.desc')}</p>
    <button class="btn-gold" id="btn-music-toggle">${musicEnabled() ? t('settings.music.on') : t('settings.music.off')}</button>
  </div>
  <div class="panel"><h3>${t('settings.hemat.title')}</h3>
    <p class="muted small">${t('settings.hemat.desc')}</p>
    <button class="btn-gold" id="btn-hemat-toggle">${hematEnabled() ? t('settings.hemat.on') : t('settings.hemat.off')}</button>
  </div>
  <div class="panel"><h3>${t('settings.push.title')}</h3>
    ${(() => {
      if (!pushSupported()) return '<p class="muted small">' + t('settings.push.unsupported') + '</p>';
      if (!pushStatus.configured) return '<p class="muted small">' + t('settings.push.notconfigured') + '</p>';
      if (Notification.permission === 'denied') return '<p class="muted small">' + t('settings.push.denied') + '</p>';
      if (pushStatus.subscribed) return '<p class="muted small">' + t('settings.push.active') + '</p><button class="btn-gold" id="btn-push-toggle">' + t('settings.push.off') + '</button>';
      return '<p class="muted small">' + t('settings.push.inactive') + '</p><button class="btn-gold" id="btn-push-toggle">' + t('settings.push.on') + '</button>';
    })()}
  </div>
  <div class="panel"><h3>${t('settings.tutorial.title')}</h3>
    <p class="muted small">${t('settings.tutorial.desc')}</p>
    <button class="btn-gold" type="button" data-replay-tutorial>${t('settings.tutorial.btn')}</button>
  </div>
  <div class="panel"><h3>${t('settings.account.title')}</h3>
    <div class="kv"><span class="k">${t('settings.account.id')}</span><span class="v"><b>${esc(pubId(ME.user.id))}</b></span></div>
    <div class="kv"><span class="k">${t('settings.account.email')}</span><span class="v">${esc(c.email)}</span></div>
    <div class="kv"><span class="k">Nama warga</span><span class="v">${esc(c.username)}</span></div>
    <div class="kv"><span class="k">${t('settings.account.premium')}</span><span class="v">${c.isPremium ? t('settings.account.premium.on', { d: fmtDate(c.premium_until) }) : t('settings.account.premium.off')}</span></div>
    <button class="btn-danger" id="btn-logout" style="margin-top:12px">${t('settings.account.logout')}</button>
    ${accountChangePanels()}
  </div>`);
  // Pemilih bahasa di Pengaturan (i18n v6.0.38): tombol di .lang-switch-inline.
  $$('.lang-switch-inline [data-lang]').forEach((b) => { b.onclick = () => setLang(b.dataset.lang); });
  try { applyI18n(); } catch { /* abaikan */ }
  $('#btn-save-bio').onclick = async () => {
    try { await post('/api/profile/bio', { bio: $('#set-bio').value }); toast(t('settings.toast.bio')); }
    catch (e) { toast(e.message); }
  };
  bindAccountChange();
  $$('[data-unblock]').forEach((b) => b.onclick = async () => {
    try { await post('/api/chat/unblock', { citizen_id: Number(b.dataset.unblock) }); toast(t('settings.toast.unblock')); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-sound-toggle').onclick = () => {
    const on = !soundEnabled();
    setSoundEnabled(on);
    $('#btn-sound-toggle').textContent = on ? t('settings.sound.on') : t('settings.sound.off');
    if (on) playTap();
    toast(on ? t('settings.toast.sound.on') : t('settings.toast.sound.off'));
  };
  $('#btn-music-toggle').onclick = () => {
    const on = !musicEnabled();
    setMusicEnabled(on);
    $('#btn-music-toggle').textContent = on ? t('settings.music.on') : t('settings.music.off');
    toast(on ? t('settings.toast.music.on') : t('settings.toast.music.off'));
  };
  $('#btn-hemat-toggle').onclick = () => {
    // Balik status EFEKTIF (bukan manual): di desktop auto-nyala, ketuk
    // pertama langsung mematikan (manual '0' mengalahkan auto desktop).
    setHematManual(!hematEnabled());
    applyHemat();
    // Teks tombol memakai status EFEKTIF (bila hemat-data aktif, tombol
    // tetap NYALA walau preferensi manual dimatikan — lihat desc panel).
    $('#btn-hemat-toggle').textContent = hematEnabled() ? t('settings.hemat.on') : t('settings.hemat.off');
    toast(hematEnabled() ? t('settings.toast.hemat.on') : t('settings.toast.hemat.off'));
  };
  $('#btn-push-toggle')?.addEventListener('click', async () => {
    const btn = $('#btn-push-toggle');
    if (btn) btn.disabled = true;
    const wasOn = !!pushStatus.subscribed;
    const res = wasOn ? await disablePushNotifications() : await enablePushNotifications();
    if (res.ok) {
      toast(wasOn ? t('settings.toast.push.off') : t('settings.toast.push.on'));
      await refreshMe(); route();
    } else if (res.reason === 'denied') {
      toast(t('settings.toast.push.denied'));
      route();
    } else {
      toast(res.message || t('settings.toast.push.fail'));
      if (btn) btn.disabled = false;
    }
  });
  $('#btn-rename').onclick = async () => {
    try { await post('/api/profile/rename', { name: $('#set-name').value.trim() }); toast(t('settings.toast.rename')); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
  $('#btn-logout').onclick = logout;
  $$('[data-replay-tutorial]').forEach((b) => { b.onclick = () => { if (typeof showTutorial === 'function') showTutorial(); }; });
};

// ---------- PANEL ADMIN ----------
ROUTES.admin = async (q) => {
  // Moderator (bukan admin) hanya boleh membuka kotak masuk + draf
  // pengumuman — rute admin lain dialihkan ke kotak masuk (server tetap
  // menolaknya dengan 403 bila diakses langsung).
  const isAdminTop = ME?.user?.is_admin || ME?.citizen?.is_admin;
  const isModTop = ME?.user?.is_moderator || ME?.citizen?.is_moderator;
  const modAllowed = q === 'inbox' || (q && q.startsWith('inbox?')) || q === 'announcements';
  if (!isAdminTop && isModTop && !modAllowed) { location.hash = '#/admin/inbox'; return; }
  if (q === 'appeals') return renderAdminAppeals();
  if (q && q.startsWith('appeal-')) return renderAdminAppealDetail(Number(q.slice(7)));
  if (q === 'gift-all') return renderAdminGiftAll();
  if (q === 'announcements') return renderAdminAnnouncements();
  if (q === 'roles') return renderAdminRoles();
  if (q === 'fix-queue') return renderAdminFixQueue();
  if (q === 'flags') return renderAdminFlags();
  if (q === 'vote-warnings') return renderAdminVoteWarnings();
  if (q === 'duplicates') return renderAdminDuplicates();
  if (q === 'share') return renderAdminShare();
  if (q === 'ad-revenue') return renderAdminAdRevenue();
  if (q === 'leaderboards') return renderAdminLeaderboards();
  // Customer Service (v6.0.19): boleh dibuka admin DAN akun agen CS.
  if (q === 'cs') return renderAdminCs('');
  if (q && q.startsWith('cs-')) return renderAdminCsDetail(Number(q.slice(3)));
  if (q && q.startsWith('cs?')) {
    const params = new URLSearchParams((q.split('?')[1] || ''));
    return renderAdminCs(params.get('status') || '');
  }
  // Agen CS (bukan admin) yang membuka #/admin polos diarahkan ke CS —
  // daftar pemain/log admin tetap tertutup untuknya (server: adminOnly).
  const isAdmin = ME?.user?.is_admin || ME?.citizen?.is_admin;
  const isCs = ME?.user?.is_cs_agent || ME?.citizen?.is_cs_agent;
  if (!isAdmin && isCs) { location.hash = '#/admin/cs'; return; }
  if (q === 'inbox' || (q && q.startsWith('inbox?'))) {
    const params = new URLSearchParams((q.split('?')[1] || ''));
    return renderAdminInbox(params.get('status') || '');
  }
  const query = q ? decodeURIComponent(q) : '';
  const [list, logs, appeals, status, ov] = await Promise.all([
    api('/api/admin/players' + (query ? '?q=' + encodeURIComponent(query) : '')),
    api('/api/admin/actions'),
    api('/api/admin/appeals'),
    api('/api/admin/status'),
    api('/api/admin/overview'),
  ]);
  const pendingAppeals = appeals.appeals.filter((a) => a.status === 'menunggu').length;
  // Ringkasan analitik (v5.7.5): kartu KPI di atas (13 kartu, termasuk DAU/WAU/MAU v8.0.38 + retensi H+1/H+7/H+30 v8.0.55) + satu grafik batang
  // "pemain per wilayah" — batang mulai dari nol, skala sama (lebar relatif
  // terhadap wilayah teramai), label langsung di tiap baris.
  const maxRegion = Math.max(0, ...ov.byRegion.map((x) => x.players));
  const regionRows = ov.byRegion.map((x) => `
    <div class="region-bar-row"><div class="region-bar-head"><span>${esc(x.name)}</span><b>${fmt(x.players)}</b></div>
    <div class="bar gold"><i style="width:${maxRegion ? Math.max(x.players > 0 ? 2 : 0, Math.round((x.players / maxRegion) * 100)) : 0}%"></i></div></div>`).join('');
  // Tren pendaftaran 7 hari (v5.7.13): 7 baris horizontal dengan gaya yang
  // sama seperti batang wilayah — label tanggal pendek Indonesia, lebar
  // relatif terhadap hari teramai; data-newday = tanggal ISO (YYYY-MM-DD).
  const ID_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const maxDay = Math.max(0, ...(ov.newByDay || []).map((x) => x.count));
  const dayRows = (ov.newByDay || []).map((x) => {
    const d = new Date(x.day + 'T00:00:00Z');
    const label = `${d.getUTCDate()} ${ID_MONTHS[d.getUTCMonth()]}`;
    return `
    <div class="region-bar-row" data-newday="${esc(x.day)}"><div class="region-bar-head"><span>${esc(label)}</span><b>${fmt(x.count)}</b></div>
    <div class="bar gold"><i style="width:${maxDay ? Math.max(x.count > 0 ? 2 : 0, Math.round((x.count / maxDay) * 100)) : 0}%"></i></div></div>`;
  }).join(''); const retFmt = (r) => r && r.total ? `${fmt(r.kept)}/${fmt(r.total)} · ${Math.round((r.kept / r.total) * 100)}%` : '0/0 · 0%'; // Retensi H+1/H+7/H+30 (v8.0.55): "kept/total · %" — 0/0 bila kohort kosong.
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Hanya akun admin yang bisa melihat halaman ini.', `
  <div class="tabs">
    <button class="tab active">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding${pendingAppeals ? ` <span class="chip">${pendingAppeals} menunggu</span>` : ''}</button>
    <button class="tab" data-goto="#/admin/roles">👥 Moderator &amp; Ambassador</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/cs">💬 Customer Service</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab" data-goto="#/admin/vote-warnings">🕵️ Deteksi IP</button>
    <button class="tab" data-goto="#/admin/duplicates">👥 Akun Ganda</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>
    <button class="tab" data-goto="#/admin/ad-revenue">💰 Pendapatan Iklan</button>
    <button class="tab" data-goto="#/admin/leaderboards">🏆 Leaderboard</button>
  </div>
  <div class="panel" id="admin-overview"><h3>📊 RINGKASAN</h3>
    <p class="muted small">Data ${esc(ov.day)} — dihitung dari tabel yang sama dengan daftar pemain di bawah.</p>
    <div class="stat-grid">
      <div class="stat-cell"><span class="stat-label">Total Pemain</span><div class="stat-num" data-kpi="total">${fmt(ov.totalPlayers)}</div></div>
      <div class="stat-cell"><span class="stat-label">Baru Hari Ini</span><div class="stat-num" data-kpi="new">${fmt(ov.newToday)}</div></div>
      <div class="stat-cell"><span class="stat-label">Aktif Hari Ini</span><div class="stat-num" data-kpi="activeToday">${fmt(ov.activeToday ?? 0)}</div></div><div class="stat-cell"><span class="stat-label">Aktif 7 Hari</span><div class="stat-num" data-kpi="active7d">${fmt(ov.active7d ?? 0)}</div></div><div class="stat-cell"><span class="stat-label">Aktif 30 Hari</span><div class="stat-num" data-kpi="active30d">${fmt(ov.active30d ?? 0)}</div></div><div class="stat-cell"><span class="stat-label">Retensi H+1</span><div class="stat-num" data-kpi="retentionD1">${retFmt(ov.retention?.d1)}</div></div><div class="stat-cell"><span class="stat-label">Retensi H+7</span><div class="stat-num" data-kpi="retentionD7">${retFmt(ov.retention?.d7)}</div></div><div class="stat-cell"><span class="stat-label">Retensi H+30</span><div class="stat-num" data-kpi="retentionD30">${retFmt(ov.retention?.d30)}</div></div>
      <div class="stat-cell"><span class="stat-label">Premium Aktif</span><div class="stat-num gold" data-kpi="premium">${fmt(ov.premiumActive)}</div></div>
      <div class="stat-cell"><span class="stat-label">Banned</span><div class="stat-num" data-kpi="banned">${fmt(ov.banned)}</div></div>
      <div class="stat-cell"><span class="stat-label">Total Emas Beredar</span><div class="stat-num gold" data-kpi="gold">${fmt(ov.totalGold)}</div></div>
      <div class="stat-cell"><span class="stat-label">Total Rupiah Beredar</span><div class="stat-num gold" data-kpi="usd">${fmtRp(ov.totalUsd)}</div></div>
      <div class="stat-cell"><span class="stat-label">Premium Laku Hari Ini</span><div class="stat-num gold" data-kpi="premium-sold">${fmt(ov.premiumSoldToday ?? 0)}× · ${fmt(ov.premiumDaysSoldToday ?? 0)} hari · ${fmt(ov.premiumGoldToday ?? 0)} emas</div></div>
    </div>
    <h4 style="margin: 4px 0 10px; color: var(--gold-bright); font-size: 15px;">Pemain per wilayah</h4>
    <div id="admin-byregion">${regionRows}</div>
    <h4 style="margin: 14px 0 10px; color: var(--gold-bright); font-size: 15px;">Pendaftaran 7 hari terakhir</h4>
    <div id="admin-newbyday">${dayRows}</div>
  </div>
  <div class="panel"><h3>🔍 CARI PEMAIN</h3>
    <p class="muted small">Jalan darurat admin (kode bootstrap): <b>${status?.bootstrapActive ? 'AKTIF — registrasi dengan kode yang benar bisa membuat admin' : 'TIDAK AKTIF — tidak ada jalan membuat admin lewat registrasi (aman)'}</b></p>
    <div class="row"><input id="adm-q" placeholder="Nama / email / ID (cth: PL-000001)" value="${esc(query)}" style="flex:2">
    <button class="btn-gold" id="adm-search">Cari</button>
    ${query ? '<button class="btn-ghost" id="adm-reset">Reset</button>' : ''}</div>
    <p class="muted small">${list.players.length} pemain ditemukan.</p>
  </div>
  <div class="panel" id="admin-bulk-ban"><h3>⛔ BAN MASSAL — POLA EMAIL</h3>
    <p class="muted small">Ban semua akun yang emailnya cocok pola dalam satu aksi (cth: <b>@test.com</b> untuk bot). Akun admin + yang sudah banned dilewati. Klik pertama menghitung dulu, klik kedua mengeksekusi.</p>
    <div class="row"><input id="adm-bulk-pattern" placeholder="Pola email (cth: @test.com)" style="flex:2">
    <input id="adm-bulk-reason" placeholder="Alasan ban (wajib)" style="flex:2"></div>
    <div class="row"><button class="btn-danger" id="adm-bulk-btn" type="button">⛔ Ban Massal</button></div>
    <p class="muted small" id="adm-bulk-result"></p>
  </div>
  ${list.players.map((p) => `
  <div class="panel" data-player="${p.id}">
    <div class="panel-head"><h3>${avatarHtml(p.avatar, p.username, 48)} 👤 ${esc(p.username)} ${p.isPremium ? '◆' : ''}${titleTag(p.title)}${p.is_moderator ? ' <span class="chip">🛡️ MOD</span>' : ''}${p.is_brand_ambassador ? ' <span class="chip">📣 AMBASSADOR</span>' : ''}</h3>
      <span class="chip">${p.is_banned ? '⛔ BANNED' : p.is_admin ? '🛡️ ADMIN' : 'WARGA'}</span></div>
    <div class="kv"><span class="k">ID Pemain</span><span class="v"><b>${esc(p.publicId)}</b></span></div>
    <div class="kv"><span class="k">Email</span><span class="v">${esc(p.email)}</span></div>
    <div class="kv"><span class="k">Level</span><span class="v">${p.level}</span></div>
    <div class="kv"><span class="k">Skor Kredit</span><span class="v"><b>${p.credit_score ?? 100}/100</b> <button class="btn-ghost btn-sm" data-act="credit-history" type="button">📉 Riwayat</button></span></div>
    <div class="credit-history-box"></div>
    <div class="kv"><span class="k">Emas / Uang daerah</span><span class="v">${fmt(p.gold)} emas · ${fmtMoney(p.usd, p.curCode)}</span></div>
    <div class="kv"><span class="k">Premium</span><span class="v">${p.isPremium ? 'Aktif sampai ' + fmtDate(p.premium_until) : 'Tidak aktif'}</span></div>
    <div class="kv"><span class="k">Gelar</span><span class="v">${p.title ? `<span class="title-tag">${esc(p.title)}</span>` : '—'}</span></div>
    ${p.is_banned ? `<div class="kv"><span class="k">Alasan ban</span><span class="v">${esc(p.banned_reason || '')}</span></div>` : ''}
    <div class="kv"><span class="k">Bergabung</span><span class="v">${fmtDate(p.created_at)}</span></div>
    <p class="muted small" style="margin-top:10px">🎁 <b>Hadiah tunggal</b> — pilih jenis dulu: <b>Hadiah</b> (gratis) atau <b>Pembelian</b> (top-up WhatsApp yang dipenuhi admin). Notifikasi ke pemain mengikuti pilihan ini.</p>
    <div class="row">
      <label class="small muted" style="flex:1">JENIS PEMBERIAN
        <select class="adm-kind" style="width:100%">
          <option value="hadiah">🎁 Hadiah</option>
          <option value="pembelian">🛒 Pembelian (top-up dipenuhi)</option>
        </select>
      </label>
    </div>
    <div class="row" style="margin-top:10px">
      <select class="adm-premium" style="flex:1"><option value="1">Premium 1 bln</option><option value="3">Premium 3 bln</option><option value="6">Premium 6 bln</option><option value="12">Premium 12 bln</option></select>
      <button class="btn-gold btn-sm" data-act="premium">Beri Premium</button>
    </div>
    <div class="row">
      <input class="adm-gold" type="number" min="1" placeholder="Jumlah emas" style="flex:1">
      <button class="btn-gold btn-sm" data-act="gold">+ Emas</button>
      <input class="adm-usd" type="number" min="1" placeholder="Jumlah (Rp)" style="flex:1">
      <button class="btn-gold btn-sm" data-act="usd">+ Rupiah</button>
    </div>
    <div class="row">
      <select class="adm-item" style="flex:1"><option>Makanan</option><option>Senjata</option><option>Tiket</option><option>Gandum Mentah</option><option>Besi Mentah</option><option>Minyak Mentah</option><option>Kapas Mentah</option><option>Kayu</option><option>Batu Bara</option><option>Tembaga Mentah</option><option>Bahan Bangunan</option><option>Elektronik</option><option>Pakaian</option></select>
      <select class="adm-tier"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select>
      <input class="adm-qty" type="number" min="1" value="10" style="width:80px">
      <button class="btn-gold btn-sm" data-act="item">Beri Barang</button>
      <button class="btn-gold btn-sm" data-act="energy">⚡ Isi Energi</button>
    </div>
    <div class="row">
      <select class="adm-shop-product" style="flex:1"><option value="">— pilih produk top-up —</option></select>
      <button class="btn-gold btn-sm" data-act="shop-fulfill" type="button">🛍️ Penuhi Top-Up</button>
    </div>
    <div class="row">
      <select class="adm-title-preset" style="flex:1"><option value="">— preset gelar —</option>${TITLE_PRESETS.map((t) => `<option${p.title === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <input class="adm-title" maxlength="30" placeholder="Gelar bebas (cth: Sultan 1)" value="${esc(p.title || '')}" style="flex:1">
      <button class="btn-gold btn-sm" data-act="title-set">Beri Gelar</button>
      ${p.title ? '<button class="btn-ghost btn-sm" data-act="title-remove">Hapus Gelar</button>' : ''}
    </div>
    <div class="row">
      ${p.is_banned
        ? `<button class="btn-gold btn-sm" data-act="unban">✅ Cabut Ban</button>`
        : `<input class="adm-reason" placeholder="Alasan ban (wajib)" style="flex:2">
           <button class="btn-danger btn-sm" data-act="ban">⛔ Ban</button>`}
    </div>
  </div>`).join('') || emptyState('👥', 'Tidak ada pemain', 'Coba kata kunci lain.')}
  <div class="panel"><h3>📋 LOG ADMIN</h3>
    ${logs.actions.length ? logs.actions.map((a) => `<div class="kv"><span class="k"><b>${esc(a.admin_name || 'SISTEM')}</b> → ${esc(a.target_name)}<br><small class="muted">${esc(a.action)} · ${esc(a.detail)}</small></span><span class="v small muted">${ago(a.created_at)}</span></div>`).join('')
      : '<p class="muted">Belum ada aksi admin yang tercatat.</p>'}
  </div>`);
  $('#adm-search').onclick = () => { const v = $('#adm-q').value.trim(); location.hash = v ? '#/admin/' + encodeURIComponent(v) : '#/admin'; };
  const resetBtn = $('#adm-reset');
  if (resetBtn) resetBtn.onclick = () => { location.hash = '#/admin'; };
  // Aksi admin generik (dipakai kartu pemain + ban massal di bawah).
  const runAct = async (path, body) => {
    try { await post(path, body); toast('Aksi admin berhasil.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
  // v7.0.83: isi dropdown produk top-up (POST /api/shop/fulfill) dari
  // GET /api/shop — satu sumber kebenaran dengan katalog #/shop, supaya
  // admin selalu memenuhi produk yang memang dijual (bukan daftar statis
  // yang bisa basi). Gagal muat = dropdown tetap kosong + tombol menolak.
  api('/api/shop').then((s) => {
    const opts = (s.topupProducts || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} — ${fmtIDR(p.price)}</option>`).join('');
    $$('#page .adm-shop-product').forEach((sel) => { sel.innerHTML = '<option value="">— pilih produk top-up —</option>' + opts; });
  }).catch(() => {});
  $$('#page [data-player]').forEach((panel) => {
    const uid = Number(panel.dataset.player);
    const kind = () => panel.querySelector('.adm-kind').value;
    // v7.0.70: atur level pemain — logika di public/js/admin-level.js
    // (app.js DIBEKUKAN); satu pemanggilan wiring saja di sini.
    if (window.AdminLevel) window.AdminLevel.wire(panel, uid, runAct);
    panel.querySelectorAll('[data-act]').forEach((btn) => {
      btn.onclick = async () => {
        const act = btn.dataset.act;
        if (act === 'premium') return runAct('/api/admin/premium', { user_id: uid, months: Number(panel.querySelector('.adm-premium').value), kind: kind() });
        if (act === 'gold') return runAct('/api/admin/gold', { user_id: uid, amount: Number(panel.querySelector('.adm-gold').value), kind: kind() });
        if (act === 'usd') return runAct('/api/admin/usd', { user_id: uid, amount: rpToUsd(Number(panel.querySelector('.adm-usd').value)), kind: kind() });
        if (act === 'item') return runAct('/api/admin/item', {
          user_id: uid, commodity: panel.querySelector('.adm-item').value,
          tier: Number(panel.querySelector('.adm-tier').value), qty: Number(panel.querySelector('.adm-qty').value), kind: kind(),
        });
        if (act === 'energy') return runAct('/api/admin/energy', { user_id: uid, kind: kind() });
        if (act === 'shop-fulfill') {
          // v7.0.83: penuhi produk top-up katalog (paket / Premium /
          // boost / paket emas) — pemain membayar via WhatsApp/QRIS,
          // admin memverifikasi lalu memenuhi lewat POST /api/shop/fulfill.
          const sel = panel.querySelector('.adm-shop-product');
          const pid = sel?.value || '';
          const pname = sel?.selectedOptions?.[0]?.textContent || pid;
          if (!pid) { toast('Pilih produk top-up dulu.'); return; }
          if (!confirm(`Penuhi ${pname} untuk pemain ini? Pastikan pembayaran sudah terverifikasi (WhatsApp/QRIS). Efek + catatan Leaderboard Top Up langsung diterapkan.`)) return;
          return runAct('/api/shop/fulfill', { user_id: uid, product_id: pid });
        }
        if (act === 'title-set') {
          const preset = panel.querySelector('.adm-title-preset').value;
          const free = panel.querySelector('.adm-title').value.trim();
          const title = free || preset;
          if (!title) { toast('Isi gelar dulu (preset atau teks bebas).'); return; }
          return runAct('/api/admin/title', { user_id: uid, title });
        }
        if (act === 'title-remove') {
          if (!confirm('Hapus gelar pemain ini?')) return;
          return runAct('/api/admin/title/remove', { user_id: uid });
        }
        if (act === 'credit-history') {
          const box = panel.querySelector('.credit-history-box');
          try {
            const d = await api('/api/admin/credit-history/' + uid);
            box.innerHTML = d.history.length
              ? `<p class="small" style="margin-top:8px"><b>📉 Riwayat skor kredit (skor kini ${d.credit_score})</b></p>` + d.history.map((h) => `<div class="kv"><span class="k">${esc(h.reason)}</span><span class="v">${h.delta > 0 ? '+' : ''}${h.delta} → ${h.score_after} · <small class="muted">${fmtDate(h.created_at)}</small></span></div>`).join('')
              : '<p class="muted small" style="margin-top:8px">Belum ada perubahan skor kredit.</p>';
          } catch (e) { toast(e.message); }
          return;
        }
        if (act === 'unban') return runAct('/api/admin/unban', { user_id: uid });
        if (act === 'ban') {
          const reason = panel.querySelector('.adm-reason').value.trim();
          if (!reason) { toast('Alasan ban wajib diisi.'); return; }
          // Konfirmasi DUA LANGKAH tanpa dialog native (bug #91, 2 Des 2026):
          // window.confirm() diam-diam mengembalikan false di browser
          // otomatis (dan di jsdom) tanpa jejak apa pun — tombol BAN mati
          // total karenanya (0 akun berhasil di-ban, tanpa error/toast).
          // Klik pertama mempersenjatai tombol, klik kedua mengeksekusi.
          if (!btn.dataset.armed) {
            btn.dataset.armed = '1';
            btn.dataset.origText = btn.textContent;
            btn.textContent = '⚠️ Yakin BAN? Klik lagi';
            setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = btn.dataset.origText || '⛔ Ban'; } }, 8000);
            return;
          }
          return runAct('/api/admin/ban', { user_id: uid, reason });
        }
      };
    });
  });
  // v7.0.74: ban massal pola email — logika di public/js/admin-bulk-ban.js
  // (app.js DIBEKUKAN); satu pemanggilan wiring saja di sini.
  if (window.AdminBulkBan) window.AdminBulkBan.wire($('#admin-bulk-ban'), runAct);
};

// ---------- PANEL ADMIN: STATISTIK SHARE LINK (v4.6.0) ----------
// Read-only: siapa membagikan link, berapa klik terhitung, berapa emas
// didapat (hari ini + total). Data dari tabel klik yang SAMA dengan
// fitur share (GET /api/admin/share) — bukan hitungan terpisah.
async function renderAdminShare() {
  const data = await api('/api/admin/share');
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Statistik share link harian — read-only.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab active">🔗 Share Link</button>
  </div>
  <div class="panel"><h3>🔗 STATISTIK SHARE LINK (HARI INI ${esc(data.day)})</h3>
    <p class="muted small">Klik terhitung = klik unik (1 IP = 1 klik/hari/link) yang memberi +${fmt(data.perClick)} emas. Klik duplikat-IP / di luar kuota tetap tercatat di audit, tapi tidak menambah emas.</p>
    <div class="kv"><span class="k">Pemain yang membagikan</span><span class="v">${fmt(data.summary.players)}</span></div>
    <div class="kv"><span class="k">Klik terhitung hari ini</span><span class="v">${fmt(data.summary.clicksToday)}</span></div>
    <div class="kv"><span class="k">Emas dari share hari ini</span><span class="v gold-text">${fmt(data.summary.goldToday)} emas</span></div>
    <div class="kv"><span class="k">Klik terhitung (total)</span><span class="v">${fmt(data.summary.clicksTotal)}</span></div>
    <div class="kv"><span class="k">Emas dari share (total)</span><span class="v gold-text">${fmt(data.summary.goldTotal)} emas</span></div>
  </div>
  <div class="panel"><h3>📊 PER PEMAIN (URUT EMAS TERBANYAK)</h3>
    ${data.rows.length ? data.rows.map((r) => `
      <div class="kv"><span class="k">${esc(r.username)} <small class="muted">${esc(r.publicId)}</small><br><small class="muted">Hari ini: ${fmt(r.clicksToday)} klik · ${fmt(r.goldToday)} emas</small></span>
      <span class="v">Total: ${fmt(r.clicksTotal)} klik · <b class="gold-text">${fmt(r.goldTotal)} emas</b></span></div>`).join('')
      : '<p class="muted">Belum ada yang membagikan link.</p>'}
  </div>`);
}

// ---------- PANEL ADMIN: MODERATOR & BRAND AMBASSADOR (v6.0.28) ----------
// Admin memberi/mencabut peran, memutuskan antrean usulan moderator,
// melihat ringkasan per-ambassador + permintaan penarikan dana. Semua aksi
// di sini adminOnly di server — moderator tidak pernah melihat halaman ini.
async function renderAdminRoles() {
  const [roles, requests, amb, wds, flApps] = await Promise.all([
    api('/api/admin/roles'),
    api('/api/admin/mod-requests?status=pending'),
    api('/api/admin/ambassadors'),
    api('/api/admin/withdrawals?status=pending'),
    api('/api/admin/freelance-applications?status=pending'),
  ]);
  const pendingCount = requests.requests.length;
  const reqLabel = (r) => r.type === 'ban' ? `🚫 Usulan Ban — ${esc(r.target_name || '?')}`
    : r.type === 'announcement' ? `📣 Draf Pengumuman — ${esc(r.title || '')}`
    : `💬 Balasan Kritik — tiket #${r.ticket_id} (${esc(r.ticket_topic || '')})`;
  const wdChip = (s) => s === 'pending' ? '⏳ MENUNGGU' : s === 'paid' ? '✅ DIBAYAR' : s === 'rejected' ? '❌ DITOLAK' : '—';
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Moderator membantu menjaga game (usulan mereka tetap harus disetujui admin — kecuali balas saran). Ambassador membagikan link dan mendapat rupiah per klik valid.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding</button>
    <button class="tab active">👥 Moderator &amp; Ambassador${pendingCount ? ` <span class="chip">${pendingCount} menunggu</span>` : ''}</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>
  </div>
  <div class="panel"><h3>🔍 CARI PEMAIN — BERI / CABUT PERAN</h3>
    <p class="muted small">Cari nama / email / ID (cth: PL-000001), lalu beri atau cabut peran Moderator / Brand Ambassador. Pemain diberitahu lewat Notifikasi.</p>
    <div class="row"><input id="roles-search" placeholder="Nama / email / ID pemain" style="flex:2"><button class="btn-gold" id="btn-roles-search" type="button">Cari</button></div>
    <div id="roles-results" style="margin-top:10px"></div>
  </div>
  <div class="panel"><h3>🛡️ MODERATOR AKTIF (${roles.moderators.length})</h3>
    <div id="roles-moderators">${roles.moderators.length ? roles.moderators.map((m) => `
      <div class="kv"><span class="k"><b>${esc(m.username)}</b> <small class="muted">${esc(m.publicId)} · ${esc(m.email)}</small></span>
      <span class="v"><button class="btn-danger btn-sm" data-role-act="revoke" data-role="moderator" data-user-id="${m.id}" type="button">Cabut Moderator</button></span></div>`).join('')
      : '<p class="muted">Belum ada moderator.</p>'}</div>
  </div>
  <div class="panel"><h3>📣 BRAND AMBASSADOR AKTIF (${roles.ambassadors.length})</h3>
    <div id="roles-ambassadors">${roles.ambassadors.length ? roles.ambassadors.map((m) => `
      <div class="kv"><span class="k"><b>${esc(m.username)}</b> <small class="muted">${esc(m.publicId)} · ${esc(m.email)}</small></span>
      <span class="v"><button class="btn-danger btn-sm" data-role-act="revoke" data-role="ambassador" data-user-id="${m.id}" type="button">Cabut Ambassador</button></span></div>`).join('')
      : '<p class="muted">Belum ada ambassador.</p>'}</div>
  </div>
  <div class="panel"><h3>⏳ ANTREAN PERSETUJUAN MODERATOR (${pendingCount})</h3>
    <p class="muted small">Usulan ban / draf pengumuman / balasan kritik TIDAK jalan sebelum admin menyetujui di sini. Saat disetujui, server yang mengeksekusinya.</p>
    <div id="mod-requests-list">${requests.requests.length ? requests.requests.map((r) => `
      <div class="panel" data-mod-req="${r.id}" style="margin-bottom:10px">
        <div class="panel-head"><h3>${reqLabel(r)}</h3><span class="chip">oleh ${esc(r.moderator_name)}</span></div>
        <p class="small">${esc(r.body || '')}</p>
        <p class="muted small">Diajukan ${fmtDate(r.created_at)}</p>
        <div class="row"><input class="mod-note" placeholder="Catatan admin (opsional, terlihat moderator bila ditolak)" style="flex:2">
        <button class="btn-gold btn-sm" data-mod-decide="approve" type="button">✅ Setujui &amp; Jalankan</button>
        <button class="btn-danger btn-sm" data-mod-decide="reject" type="button">❌ Tolak</button></div>
      </div>`).join('') : '<p class="muted">Tidak ada usulan menunggu.</p>'}</div>
  </div>
  <div class="panel"><h3>📣 PENGAJUAN FREELANCE (${flApps.applications.length})</h3>
    <p class="muted small">Pemain yang mengajukan diri jadi Brand Ambassador lewat menu Freelance. Disetujui → langsung jadi ambassador (dapat link + komisi klik). Ditolak → pemain diberi tahu lewat Notifikasi dan boleh mengajukan lagi.</p>
    <div id="fl-apps-list">${flApps.applications.length ? flApps.applications.map((a) => `
      <div class="panel" data-fl-app="${a.id}" style="margin-bottom:10px">
        <div class="panel-head"><h3>📣 ${esc(a.username)} <small class="muted">${esc(a.publicId)}</small></h3><span class="chip">Diajukan ${fmtDate(a.created_at)}</span></div>
        <p class="small">“${esc(a.reason)}”</p>
        ${a.social ? `<p class="muted small">Sosmed: ${esc(a.social)}</p>` : ''}
        <div class="row"><input class="fl-note" placeholder="Catatan admin (opsional, terlihat pelamar bila ditolak)" style="flex:2">
        <button class="btn-gold btn-sm" data-fl-decide="approve" data-fl-id="${a.id}" type="button">✅ Setujui Jadi Ambassador</button>
        <button class="btn-danger btn-sm" data-fl-decide="reject" data-fl-id="${a.id}" type="button">❌ Tolak</button></div>
      </div>`).join('') : '<p class="muted">Tidak ada pengajuan menunggu.</p>'}</div>
  </div>
  <div class="panel"><h3>🔗 BAGIKAN LINK FREELANCE</h3>
    <p class="muted small">Sebarkan link ini supaya pemain bisa apply jadi Brand Ambassador — pakai template di bawah.</p>
    <div class="row"><input id="fl-admin-link" value="${esc(location.origin + '/#/freelance')}" readonly style="flex:1"><button class="btn-ghost btn-sm" id="btn-fl-admin-copy-link" type="button">📋 Salin Link</button></div>
    <textarea id="fl-admin-tpl" rows="3" readonly style="width:100%;margin-top:10px">${esc(FREELANCE_ADMIN_TEMPLATE.replaceAll('{link}', location.origin + '/#/freelance'))}</textarea>
    <div class="row" style="margin-top:6px"><button class="btn-ghost btn-sm" id="btn-fl-admin-copy-tpl" type="button">📋 Salin Template</button></div>
  </div>
  <div class="panel"><h3>📣 RINGKASAN PER AMBASSADOR (${amb.ambassadors.length})</h3>
    <p class="muted small">Klik valid = klik manusia unik (1 IP = 1 klik valid/hari, lolos anti-bot). Klik tidak valid tetap tercatat beserta alasannya (bot-ua / rate-limit / terlalu-cepat / duplikat-hari-ini). Rupiah didapat = klik valid × tarif per-ambassador (default Rp10/klik — admin bisa mengubah tarif tiap ambassador di bawah, 0–Rp10.000; 0 = tidak dapat komisi).</p>
    <div id="amb-table">${amb.ambassadors.length ? amb.ambassadors.map((a) => `
      <div class="panel" data-amb="${a.userId}" style="margin-bottom:10px">
        <div class="panel-head"><h3>📣 ${esc(a.username)} <small class="muted">${esc(a.publicId)}</small></h3><span class="chip">Saldo ${fmtIDR(a.balanceRp)}</span></div>
        <div class="row"><input value="${a.shareCode ? esc(location.origin + '/s/' + a.shareCode) : ''}" readonly style="flex:1"><button class="btn-ghost btn-sm" data-amb-copy="${a.shareCode || ''}" type="button">📋 Salin Link</button></div>
        <div class="kv"><span class="k">Klik valid</span><span class="v"><b>${fmt(a.clicksValid)}</b></span></div>
        <div class="kv"><span class="k">Klik tidak valid</span><span class="v"><b>${fmt(a.clicksInvalid)}</b></span></div>
        <div class="kv"><span class="k">Rupiah didapat (valid × tarif saat ini)</span><span class="v gold-text"><b>${fmtIDR(a.rpEarned)}</b></span></div>
        <div class="kv"><span class="k">Komisi per klik</span><span class="v"><b>${fmtIDR(a.clickRp)}</b>${a.clickRpCustom ? '' : ' <small class="muted">(default)</small>'}</span></div>
        <div class="row"><input class="amb-click-rp" type="number" min="0" max="10000" step="1" value="${a.clickRp}" data-amb-citizen="${a.citizenId}" style="flex:2" placeholder="Rp/klik (0–10000)"><button class="btn-gold btn-sm" data-amb-save="${a.citizenId}" type="button">Simpan Tarif</button></div>
        <div class="kv"><span class="k">Penarikan terakhir</span><span class="v">${a.lastWithdrawalStatus ? `${wdChip(a.lastWithdrawalStatus)} · ${fmtIDR(a.lastWithdrawalAmount || 0)}` : '—'}</span></div>
        <div class="kv"><span class="k">Klik terakhir</span><span class="v">${a.lastClickAt ? `${fmtDateTime(a.lastClickAt)} · ${a.lastClickValid ? '✅ valid' : '❌ tidak valid' + (a.lastClickReason ? ` (${esc(a.lastClickReason)})` : '')}` : '—'}</span></div>
      </div>`).join('') : '<p class="muted">Belum ada ambassador.</p>'}</div>
  </div>
  <div class="panel"><h3>🕒 KLIK TERAKHIR (20 TERBARU)</h3>
    ${amb.recentClicks.length ? amb.recentClicks.map((k) => `
      <div class="kv"><span class="k"><b>${esc(k.ambassadorName)}</b> <small class="muted">${fmtDateTime(k.createdAt)}</small></span>
      <span class="v">${k.valid ? '✅ valid' : `❌ tidak valid${k.reason ? ` (${esc(k.reason)})` : ''}`}</span></div>`).join('')
      : '<p class="muted">Belum ada klik ambassador.</p>'}
  </div>
  <div class="panel"><h3>💸 PERMINTAAN PENARIKAN (${wds.withdrawals.length})</h3>
    <p class="muted small">Pembayaran dilakukan admin lewat WhatsApp (pemain sudah mengirim pesan dari halaman Bagikan Link). "Sudah Dibayar" memotong saldo ambassador secara atomik; "Tolak" membiarkan saldo utuh.</p>
    <div id="withdrawals-list">${wds.withdrawals.length ? wds.withdrawals.map((w) => `
      <div class="kv"><span class="k"><b>${esc(w.username)}</b> <small class="muted">${esc(w.publicId)} · ${fmtDate(w.created_at)}</small></span>
      <span class="v"><b class="gold-text">${fmtIDR(w.amount_rp)}</b>
      <button class="btn-gold btn-sm" data-wd-decide="pay" data-wd-id="${w.id}" type="button">✅ Sudah Dibayar</button>
      <button class="btn-danger btn-sm" data-wd-decide="reject" data-wd-id="${w.id}" type="button">❌ Tolak</button></span></div>`).join('')
      : '<p class="muted">Tidak ada permintaan penarikan menunggu.</p>'}</div>
  </div>`);
  $('#btn-roles-search').onclick = async () => {
    const q = $('#roles-search').value.trim();
    if (!q) { toast('Tulis nama / email / ID dulu.'); return; }
    try {
      const data = await api('/api/admin/players?q=' + encodeURIComponent(q));
      $('#roles-results').innerHTML = data.players.length ? data.players.map((p) => `
        <div class="kv"><span class="k"><b>${esc(p.username)}</b> <small class="muted">${esc(p.publicId)} · ${esc(p.email)}</small><br>
        <small class="muted">${p.is_moderator ? '🛡️ Moderator' : ''}${p.is_moderator && p.is_brand_ambassador ? ' · ' : ''}${p.is_brand_ambassador ? '📣 Ambassador' : ''}${!p.is_moderator && !p.is_brand_ambassador ? 'Tanpa peran' : ''}</small></span>
        <span class="v" style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
          ${p.is_moderator
            ? `<button class="btn-danger btn-sm" data-role-act="revoke" data-role="moderator" data-user-id="${p.id}" type="button">Cabut Moderator</button>`
            : `<button class="btn-gold btn-sm" data-role-act="grant" data-role="moderator" data-user-id="${p.id}" type="button">Jadikan Moderator</button>`}
          ${p.is_brand_ambassador
            ? `<button class="btn-danger btn-sm" data-role-act="revoke" data-role="ambassador" data-user-id="${p.id}" type="button">Cabut Ambassador</button>`
            : `<button class="btn-gold btn-sm" data-role-act="grant" data-role="ambassador" data-user-id="${p.id}" type="button">Jadikan Ambassador</button>`}
        </span></div>`).join('') : '<p class="muted">Pemain tidak ditemukan.</p>';
      bindRoleButtons();
    } catch (e) { toast(e.message); }
  };
  function bindRoleButtons() {
    $$('#page [data-role-act]').forEach((b) => {
      b.onclick = async () => {
        try {
          await post('/api/admin/roles', { user_id: Number(b.dataset.userId), role: b.dataset.role, grant: b.dataset.roleAct === 'grant' });
          toast(b.dataset.roleAct === 'grant' ? 'Peran diberikan.' : 'Peran dicabut.');
          route();
        } catch (e) { toast(e.message); }
      };
    });
  }
  bindRoleButtons();
  $$('#page [data-mod-decide]').forEach((b) => {
    b.onclick = async () => {
      const panel = b.closest('[data-mod-req]');
      const note = panel.querySelector('.mod-note').value.trim();
      try {
        await post('/api/admin/mod-requests/' + panel.dataset.modReq + '/decision', { decision: b.dataset.modDecide, note });
        toast(b.dataset.modDecide === 'approve' ? 'Usulan disetujui dan dijalankan.' : 'Usulan ditolak.');
        route();
      } catch (e) { toast(e.message); }
    };
  });
  $$('#page [data-fl-decide]').forEach((b) => {
    b.onclick = async () => {
      const panel = b.closest('[data-fl-app]');
      const note = panel.querySelector('.fl-note').value.trim();
      try {
        await post('/api/admin/freelance-applications/' + b.dataset.flId + '/' + b.dataset.flDecide,
          b.dataset.flDecide === 'reject' ? { note } : {});
        toast(b.dataset.flDecide === 'approve' ? 'Disetujui — pemain kini Brand Ambassador.' : 'Pengajuan ditolak — pelamar diberi tahu.');
        route();
      } catch (e) { toast(e.message); }
    };
  });
  const flLinkBtn = $('#btn-fl-admin-copy-link');
  if (flLinkBtn) {
    flLinkBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(location.origin + '/#/freelance'); toast('Link Freelance disalin.'); }
      catch { toast('Salin manual dari kolom link.'); }
    };
  }
  const flTplBtn = $('#btn-fl-admin-copy-tpl');
  if (flTplBtn) {
    flTplBtn.onclick = async () => {
      try { await navigator.clipboard.writeText($('#fl-admin-tpl').value); toast('Template disalin.'); }
      catch { toast('Salin manual dari kotaknya.'); }
    };
  }
  $$('#page [data-amb-copy]').forEach((b) => {
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(location.origin + '/s/' + b.dataset.ambCopy); toast('Link disalin.'); }
      catch { toast('Salin manual dari kolom link.'); }
    };
  });
  // Edit komisi per klik per-ambassador (v6.0.40): validasi klien 0–10000,
  // server yang memutuskan (POST /api/admin/ambassadors/:id/click-rp).
  $$('#page [data-amb-save]').forEach((b) => {
    b.onclick = async () => {
      const input = $('#page [data-amb-citizen="' + b.dataset.ambSave + '"]');
      const v = Number(input?.value);
      if (!Number.isInteger(v) || v < 0 || v > 10000) { toast('Komisi per klik harus bilangan bulat 0–10000.'); return; }
      try {
        await post('/api/admin/ambassadors/' + b.dataset.ambSave + '/click-rp', { clickRp: v });
        toast('Komisi per klik disimpan: Rp' + v + '.');
        route();
      } catch (e) { toast(e.message); }
    };
  });
  $$('#page [data-wd-decide]').forEach((b) => {
    b.onclick = async () => {
      try {
        await post('/api/admin/withdrawals/' + b.dataset.wdId + '/decision', { decision: b.dataset.wdDecide });
        toast(b.dataset.wdDecide === 'pay' ? 'Penarikan ditandai dibayar — saldo dipotong.' : 'Penarikan ditolak — saldo utuh.');
        route();
      } catch (e) { toast(e.message); }
    };
  });
}

// ---------- PANEL ADMIN: PENDAPATAN IKLAN (v6.0.34, transparansi donasi) ----------
// Angka diisi manual oleh admin dari laporan provider iklan (bukan otomatis).
// 30% didonasikan adalah kebijakan pemilik yang TETAP — bukan setelan.
async function renderAdminAdRevenue() {
  const data = await api('/api/admin/ad-revenue');
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Angka pendapatan iklan website — diatur manual oleh admin; 30% didonasikan (kebijakan pemilik, tetap).', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/roles">👥 Moderator &amp; Ambassador</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>
    <button class="tab active">💰 Pendapatan Iklan</button>
    <button class="tab" data-goto="#/admin/leaderboards">🏆 Leaderboard</button>
  </div>
  <div class="panel"><h3>💰 PENDAPATAN WEBSITE DARI IKLAN</h3>
    <p class="muted small">Angka ini diisi manual dari laporan provider iklan (Monetag/AdSense) — BUKAN angka otomatis dari server. 30% dari total didonasikan (kebijakan pemilik, tidak bisa diubah).</p>
    <div class="kv"><span class="k">Total saat ini</span><span class="v gold-text"><b>${fmtIDR(data.total_rp)}</b></span></div>
    <div class="kv"><span class="k">30% didonasikan</span><span class="v"><b>${fmtIDR(data.donated_rp)}</b></span></div>
    <div class="kv"><span class="k">Terakhir diubah</span><span class="v">${data.updated_at ? fmtDate(data.updated_at) : '— (belum pernah diisi)'}</span></div>
    <div class="row" style="margin-top:10px"><input id="ad-rev-amount" type="number" min="0" step="1" value="${data.total_rp}" placeholder="Total pendapatan (Rp)" style="flex:2"><button class="btn-gold" id="btn-ad-rev-save" type="button">Simpan</button></div>
    <p class="muted small">Halaman publik: <a href="#/pendapatan-iklan">#/pendapatan-iklan</a> — juga ditautkan dari halaman Donasi.</p>
  </div>`);
  $('#btn-ad-rev-save').onclick = async () => {
    const amount = Number($('#ad-rev-amount').value);
    try {
      const r = await post('/api/admin/ad-revenue', { amount_rp: amount });
      toast(`Pendapatan iklan disimpan: ${fmtIDR(r.total_rp)}.`);
      route();
    } catch (e) { toast(e.message); }
  };
}

// ---------- PANEL ADMIN: LEADERBOARD DONASI & TOP UP (v6.0.34) ----------
// Entri diisi manual oleh admin (donasi/top-up masuk via QRIS/WhatsApp;
// nama disimpan sebagai teks bebas karena admin tidak selalu tahu PL-ID).
async function renderAdminLeaderboards() {
  const data = await api('/api/admin/leaderboards');
  const section = (kind, title, icon) => {
    const rows = data.entries.filter((e) => e.kind === kind);
    return `<div class="panel"><h3>${icon} ${title} (${rows.length})</h3>
    ${rows.length ? rows.map((e) => `
      <div class="kv"><span class="k"><b>${esc(e.name)}</b> <small class="muted">${fmtDate(e.created_at)}${e.note ? ` · ${esc(e.note)}` : ''}</small></span>
      <span class="v"><b class="gold-text">${fmtIDR(e.amount_rp)}</b> <button class="btn-ghost btn-sm" data-lb-edit="${e.id}" type="button">✏️ Ubah</button> <button class="btn-danger btn-sm" data-lb-del="${e.id}" type="button">Hapus</button></span></div>`).join('') : '<p class="muted">Belum ada data.</p>'}
    <div class="row" style="margin-top:10px">
      <input class="lb-name" data-lb-kind="${kind}" placeholder="Nama (1–50 karakter)" style="flex:2">
      <input class="lb-amount" data-lb-kind="${kind}" type="number" min="0" step="1" placeholder="Jumlah (Rp)" style="flex:1">
      <input class="lb-note" data-lb-kind="${kind}" placeholder="Catatan (opsional)" style="flex:1">
      <button class="btn-gold btn-sm" data-lb-add="${kind}" type="button">+ Tambah</button>
    </div></div>`;
  };
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Leaderboard Donasi & Top Up — entri manual admin (nama teks bebas, bukan pilih pemain).', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/roles">👥 Moderator &amp; Ambassador</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>
    <button class="tab" data-goto="#/admin/ad-revenue">💰 Pendapatan Iklan</button>
    <button class="tab active">🏆 Leaderboard</button>
  </div>
  ${section('donasi', 'LEADERBOARD DONASI', '🏆')}
  ${section('topup', 'LEADERBOARD TOP UP', '💎')}
  <div class="panel" id="lb-edit-panel" hidden><h3>✏️ UBAH ENTRI</h3>
    <div class="row"><input id="lb-edit-name" placeholder="Nama (1–50 karakter)" style="flex:2"><input id="lb-edit-amount" type="number" min="0" step="1" placeholder="Jumlah (Rp)" style="flex:1"><input id="lb-edit-note" placeholder="Catatan (opsional)" style="flex:1"></div>
    <div class="row" style="margin-top:8px"><select id="lb-edit-kind" aria-label="Jenis leaderboard"><option value="donasi">Donasi</option><option value="topup">Top Up</option></select><button class="btn-gold" id="btn-lb-edit-save" type="button">Simpan Perubahan</button><button class="btn-ghost" id="btn-lb-edit-cancel" type="button">Batal</button></div>
  </div>
  <div class="panel"><p class="muted small">Halaman publik: <a href="#/peringkat">#/peringkat</a> — juga ditautkan dari halaman Donasi. Papan publik menampilkan 20 teratas per jenis (jumlah DESC, lalu tanggal ASC).</p></div>`);
  let editingId = null;
  $$('[data-lb-add]').forEach((b) => b.onclick = async () => {
    const kind = b.dataset.lbAdd;
    const name = document.querySelector(`.lb-name[data-lb-kind="${kind}"]`).value;
    const amount = Number(document.querySelector(`.lb-amount[data-lb-kind="${kind}"]`).value);
    const note = document.querySelector(`.lb-note[data-lb-kind="${kind}"]`).value;
    try {
      await post('/api/admin/leaderboard', { kind, name, amount_rp: amount, note });
      toast('Entri leaderboard ditambahkan.');
      route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-lb-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Hapus entri leaderboard ini?')) return;
    try {
      await post(`/api/admin/leaderboard/${b.dataset.lbDel}/delete`);
      toast('Entri leaderboard dihapus.');
      route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-lb-edit]').forEach((b) => b.onclick = () => {
    const e = data.entries.find((x) => String(x.id) === b.dataset.lbEdit);
    if (!e) return;
    editingId = e.id;
    $('#lb-edit-name').value = e.name;
    $('#lb-edit-amount').value = e.amount_rp;
    $('#lb-edit-note').value = e.note || '';
    $('#lb-edit-kind').value = e.kind;
    $('#lb-edit-panel').hidden = false;
    scrollIntoViewSmooth($('#lb-edit-panel'), { block: 'nearest' });
  });
  $('#btn-lb-edit-cancel').onclick = () => { editingId = null; $('#lb-edit-panel').hidden = true; };
  $('#btn-lb-edit-save').onclick = async () => {
    if (!editingId) return;
    try {
      await post(`/api/admin/leaderboard/${editingId}`, {
        kind: $('#lb-edit-kind').value,
        name: $('#lb-edit-name').value,
        amount_rp: Number($('#lb-edit-amount').value),
        note: $('#lb-edit-note').value,
      });
      toast('Entri leaderboard diubah.');
      route();
    } catch (e) { toast(e.message); }
  };
}

// ---------- DRAF PENGUMUMAN MODERATOR (v6.0.28) ----------
// Moderator mengajukan draf — TIDAK langsung terbit. Daftar pengumuman
// terbit dibaca dari endpoint publik /api/announcements.
async function renderModAnnouncements() {
  const [pub, myReqs] = await Promise.all([api('/api/announcements'), api('/api/mod/requests')]);
  const drafts = myReqs.requests.filter((r) => r.type === 'announcement');
  $('#page').innerHTML = page('🛡️ PANEL MODERATOR', 'Draf pengumumanmu harus disetujui admin sebelum terbit.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab active">📣 Pengumuman (Draf)</button>
  </div>
  <div class="panel"><h3>📣 AJUKAN DRAF PENGUMUMAN</h3>
    <p class="muted small">Draf TIDAK langsung terbit — admin meninjau dan menyetujuinya di antrean Moderator &amp; Ambassador.</p>
    <label>JUDUL<input id="ann-title" placeholder="cth: Update Pasar & Perbaikan Bug"></label>
    <label>ISI<textarea id="ann-body" rows="6" placeholder="Tulis ringkasan update di sini..."></textarea></label>
    <button class="btn-gold" id="btn-ann-draft">AJUKAN DRAF</button>
  </div>
  <div class="panel"><h3>📋 DRAFKU (${drafts.length})</h3>
    ${drafts.length ? drafts.map((r) => `
      <div class="kv"><span class="k"><b>${esc(r.title || '')}</b><br><small class="muted">${esc((r.body || '').slice(0, 120))} · ${fmtDate(r.created_at)}</small></span>
      <span class="v">${r.status === 'pending' ? '⏳ MENUNGGU ADMIN' : r.status === 'approved' ? '✅ DISETUJUI & TERBIT' : '❌ DITOLAK'}</span></div>`).join('') : '<p class="muted">Belum ada draf.</p>'}
  </div>
  <div class="panel"><h3>📜 PENGUMUMAN TERBIT</h3>
    ${pub.announcements.length ? pub.announcements.map((a) => `
      <div class="kv"><span class="k"><b>${esc(a.title)}</b><br><small class="muted">${fmtDate(a.created_at)}</small></span></div>
      <p class="announce-body muted small" style="margin-bottom:10px">${esc(a.body)}</p>`).join('') : '<p class="muted">Belum ada pengumuman.</p>'}
  </div>`);
  $('#btn-ann-draft').onclick = async () => {
    try {
      await post('/api/mod/request', { type: 'announcement', title: $('#ann-title').value.trim(), body: $('#ann-body').value.trim() });
      toast('Draf diajukan — menunggu persetujuan admin.'); route();
    } catch (e) { toast(e.message); }
  };
}

// ---------- PANEL ADMIN: TAB BANDING ----------
async function renderAdminAnnouncements() {
  const isAdmin = ME?.user?.is_admin || ME?.citizen?.is_admin;
  if (!isAdmin) return renderModAnnouncements();
  const data = await api('/api/admin/announcements');
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Pengumuman update untuk semua pemain.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab active">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/roles">👥 Moderator &amp; Ambassador</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>
  </div>
  <div class="panel"><h3>📣 BUAT PENGUMUMAN BARU</h3>
    <p class="muted small">Pengumuman tampil di Notifikasi pemain, sebagai modal saat login (bila belum dibaca), dan di arsip Buku Panduan → Riwayat Update. Nomor update terisi otomatis sesuai urutan terbit.</p>
    <label>JUDUL<input id="ann-title" placeholder="cth: Update Pasar & Perbaikan Bug"></label>
    <label>ISI (apa yang di-update + bug apa yang di-fix)<textarea id="ann-body" rows="6" placeholder="Tulis ringkasan update di sini..."></textarea></label>
    <button class="btn-gold" id="btn-ann-create">TERBITKAN PENGUMUMAN</button>
  </div>
  <div class="panel"><h3>📜 PENGUMUMAN TERBIT</h3>
    ${data.announcements.length ? data.announcements.map((a) => `
      <div class="kv"><span class="k"><b>${esc(a.title)}</b><br><small class="muted">${fmtDate(a.created_at)}</small></span>
      <span class="v"><button class="btn-danger btn-sm" data-ann-del="${a.id}">Hapus</button></span></div>
      <p class="announce-body muted small" style="margin-bottom:10px">${esc(a.body)}</p>`).join('')
      : '<p class="muted">Belum ada pengumuman.</p>'}
  </div>`);
  $('#btn-ann-create').onclick = async () => {
    try { await post('/api/admin/announcements', { title: $('#ann-title').value.trim(), body: $('#ann-body').value.trim() }); toast('Pengumuman diterbitkan.'); route(); }
    catch (e) { toast(e.message); }
  };
  $$('[data-ann-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Hapus pengumuman ini? Pemain tidak lagi melihatnya di Notifikasi/Buku.')) return;
    try { await post(`/api/admin/announcements/${b.dataset.annDel}/delete`); toast('Pengumuman dihapus.'); route(); }
    catch (e) { toast(e.message); }
  });
}

// ---------- DAFTAR YANG AKAN DIBENARKAN (v6.0.20, admin) ----------
// Form tambah + daftar item. Nomor antrean tampil tapi TIDAK bisa diubah
// manual (ditetapkan server saat dibuat, tidak dipakai ulang bila dihapus).
async function renderAdminFixQueue() {
  const data = await api('/api/admin/fix-queue');
  const items = data.items || [];
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Daftar yang akan dibenarkan — di-input admin, dilihat pemain di #/perbaikan.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/cs">💬 Customer Service</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab active">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab" data-goto="#/admin/vote-warnings">🕵️ Deteksi IP</button>
    <button class="tab" data-goto="#/admin/duplicates">👥 Akun Ganda</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>
  </div>
  <div class="panel"><h3>🔧 TAMBAH ITEM PERBAIKAN</h3>
    <p class="muted small">Nomor antrean terisi otomatis (tidak bisa diubah manual) dan tidak dipakai ulang bila item dihapus. Versi boleh kosong — tampil "menyusul" sampai dijadwalkan.</p>
    <input type="hidden" id="fq-edit-id">
    <label>JENIS<select id="fq-kind"><option value="bug">🐞 Bug — perbaikan bug</option><option value="fitur">✨ Penambahan — fitur baru</option></select></label>
    <label>JUDUL<input id="fq-title" maxlength="120" placeholder="cth: Chat CS tidak bisa di-scroll"></label>
    <label>DETAIL<textarea id="fq-detail" rows="3" maxlength="1000" placeholder="Jelaskan singkat apa yang dibenarkan..."></textarea></label>
    <label>VERSI (opsional, pola X.Y.Z)<input id="fq-version" placeholder="cth: 6.0.21 — kosongkan bila belum dijadwalkan"></label>
    <div class="row"><button class="btn-gold" id="btn-fq-save">TAMBAH ITEM</button>
    <button class="btn-ghost" id="btn-fq-cancel" hidden>BATAL</button></div>
  </div>
  <div class="panel"><h3>📋 DAFTAR PERBAIKAN (${items.length})</h3>
    ${items.length ? items.map((it) => `
      <div class="kv"><span class="k"><b>#${it.queue_no} — ${esc(it.title)}</b><br><small class="muted">${it.kind === 'fitur' ? '✨ Penambahan' : '🐞 Bug'} · ${it.version ? 'v' + esc(it.version) : 'versi menyusul'} · ${fmtDate(it.created_at)}</small><br><small>${esc(it.detail || '')}</small></span>
      <span class="v"><select data-fq-status="${it.id}" aria-label="Status item #${it.queue_no}">
        ${['antrean', 'dikerjakan', 'selesai'].map((s) => `<option value="${s}"${it.status === s ? ' selected' : ''}>${s === 'antrean' ? '📋 Antrean' : s === 'dikerjakan' ? '🔧 Dikerjakan' : '✅ Selesai'}</option>`).join('')}
      </select></span></div>
      <div class="row" style="margin-bottom:10px"><button class="btn-ghost btn-sm" data-fq-edit="${it.id}">✏️ Edit</button>
      <button class="btn-danger btn-sm" data-fq-del="${it.id}" data-fq-no="${it.queue_no}">Hapus</button></div>`).join('')
      : '<p class="muted">Daftar masih kosong — tambah item pertama di atas.</p>'}
  </div>`);
  $('#btn-fq-save').onclick = async () => {
    const editId = $('#fq-edit-id').value;
    const body = { kind: $('#fq-kind').value, title: $('#fq-title').value.trim(), detail: $('#fq-detail').value.trim(), version: $('#fq-version').value.trim() };
    try {
      if (editId) { await post(`/api/admin/fix-queue/${editId}`, body); toast('Item diperbarui.'); }
      else { const r = await post('/api/admin/fix-queue', body); toast(`Item #${r.queue_no} ditambahkan.`); }
      route();
    } catch (e) { toast(e.message); }
  };
  $('#btn-fq-cancel').onclick = () => route();
  $$('[data-fq-status]').forEach((sel) => sel.onchange = async () => {
    try { await post(`/api/admin/fix-queue/${sel.dataset.fqStatus}`, { status: sel.value }); toast('Status diubah.'); route(); }
    catch (e) { toast(e.message); route(); }
  });
  $$('[data-fq-edit]').forEach((b) => b.onclick = () => {
    const it = items.find((x) => String(x.id) === String(b.dataset.fqEdit));
    if (!it) return;
    $('#fq-edit-id').value = it.id;
    $('#fq-kind').value = it.kind;
    $('#fq-title').value = it.title;
    $('#fq-detail').value = it.detail || '';
    $('#fq-version').value = it.version || '';
    $('#btn-fq-save').textContent = 'SIMPAN PERUBAHAN';
    $('#btn-fq-cancel').hidden = false;
    $('#fq-title').focus();
  });
  $$('[data-fq-del]').forEach((b) => b.onclick = async () => {
    if (!confirm(`Hapus item #${b.dataset.fqNo}? Nomor antreannya tidak akan dipakai ulang.`)) return;
    try { await post(`/api/admin/fix-queue/${b.dataset.fqDel}/delete`); toast('Item dihapus.'); route(); }
    catch (e) { toast(e.message); }
  });
}

// Deteksi IP voting (v5.7.8): daftar peringatan + ban otomatis dari
// sistem deteksi voting ganda. Admin meninjau di sini sebelum ban manual.
async function renderAdminVoteWarnings() {
  const data = await api('/api/admin/vote-warnings');
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Deteksi IP voting: 2+ akun dari 1 IP yang memberi suara/dukungan yang sama = pelanggaran. Pertama = peringatan (suara tetap dihitung), diulangi = ban otomatis (bisa banding). IP loopback/privat tidak dideteksi.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab active">🕵️ Deteksi IP</button>
  </div>
  <div class="panel"><h3>🕵️ PERINGATAN &amp; BAN VOTING GANDA</h3>
    ${data.warnings.length ? data.warnings.map((w) => `<div class="kv"><span class="k"><b>${esc(w.username)}</b> <span class="chip">${w.status === 'banned' ? '⛔ BAN' : '⚠️ PERINGATAN'}</span><br><small class="muted">${esc(w.kind)} · ${esc(w.choice)} · pemilu #${w.electionId} · IP ${esc(w.ip)} · ${ago(w.createdAt)}</small></span></div>`).join('')
      : '<p class="muted">Belum ada pelanggaran voting ganda yang terdeteksi.</p>'}
  </div>`);
}

async function renderAdminFlags() {
  const data = await api('/api/admin/market-flags');
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Tanda pasar: pola perdagangan bolak-balik yang mencurigakan. Hanya log untuk ditinjau — bukan bukti pelanggaran otomatis.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab active">🚩 Tanda Pasar</button>
  </div>
  <div class="panel"><h3>🚩 TANDA PASAR</h3>
    ${data.flags.length ? data.flags.map((f) => `<div class="kv"><span class="k"><span class="chip">${esc(f.kind)}</span> ${esc(f.detail)}<br><small class="muted">${esc(f.buyer_name || '')}${f.buyer_name && f.seller_name ? ' ↔ ' : ''}${esc(f.seller_name || '')}${f.commodity_name ? ' · ' + esc(f.commodity_name) : ''} · ${ago(f.created_at)}</small></span></div>`).join('')
      : '<p class="muted">Belum ada tanda pasar.</p>'}
  </div>`);
}

async function renderAdminAppeals() {
  const data = await api('/api/admin/appeals');
  const pending = data.appeals.filter((a) => a.status === 'menunggu').length;
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Banding dari pemain yang di-ban.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab active">📬 Banding${pending ? ` <span class="chip">${pending} menunggu</span>` : ''}</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
  </div>
  ${data.appeals.length ? data.appeals.map((a) => `
  <div class="panel" style="cursor:pointer" data-goto="#/admin/appeal-${a.id}">
    <div class="panel-head"><h3>👤 ${esc(a.username)} · ${esc(a.publicId)}</h3>
      <span class="chip">${a.status === 'menunggu' ? '⏳ MENUNGGU' : a.status === 'diterima' ? '✅ DITERIMA' : '❌ DITOLAK'}</span></div>
    <div class="kv"><span class="k">Alasan ban</span><span class="v">${esc(a.ban_reason || '—')}</span></div>
    <div class="kv"><span class="k">Isi banding</span><span class="v">${esc(a.text.length > 120 ? a.text.slice(0, 120) + '…' : a.text)}</span></div>
    <div class="kv"><span class="k">Pesan</span><span class="v">${a.messages_count} pesan</span></div>
    <div class="kv"><span class="k">Diajukan</span><span class="v">${fmtDate(a.created_at)}</span></div>
  </div>`).join('') : emptyState('📬', 'Belum ada banding', 'Banding dari pemain yang di-ban akan muncul di sini.')}`);
}

async function renderAdminAppealDetail(id) {
  const d = await api('/api/appeals/' + id);
  const a = d.appeal;
  $('#page').innerHTML = page('📬 BANDING #' + a.id, `${esc(a.user.username)} · ${esc(a.user.publicId)} · Alasan ban: ${esc(a.ban_reason || '—')}`, `
  <button class="btn-ghost btn-sm" data-goto="#/admin/appeals">← Semua Banding</button>
  <div class="panel"><h3>ISI BANDING</h3><p>${esc(a.text)}</p>
    <p class="muted small">Diajukan ${fmtDate(a.created_at)} · Status: <b>${a.status === 'menunggu' ? 'MENUNGGU' : a.status === 'diterima' ? 'DITERIMA' : 'DITOLAK'}</b>${a.decided_at ? ' · diputuskan ' + fmtDate(a.decided_at) : ''}</p></div>
  <div class="panel"><h3>💬 PERCAKAPAN</h3>
    ${a.messages.map((m) => `
      <div class="msg"><div class="msg-avatar">${m.sender_role === 'admin' ? '🛡' : esc((a.user.username || '?')[0].toUpperCase())}</div>
      <div class="msg-body"><div class="msg-head"><span class="msg-name">${m.sender_role === 'admin' ? 'Admin' : esc(a.user.username)}</span><span class="msg-time">${fmtTime(m.created_at)}</span></div>
      <div class="msg-bubble">${esc(m.text)}</div></div></div>`).join('')}
    ${a.status === 'menunggu' ? `
    <div class="chat-input"><input id="adm-appeal-reply" placeholder="Tulis balasan untuk pemain..." maxlength="1000" autocomplete="off">
    <button class="btn-gold" id="btn-adm-appeal-reply" type="button">KIRIM</button></div>
    <div class="row" style="margin-top:12px">
      <button class="btn-gold" id="btn-appeal-accept" type="button">✅ Cabut Ban — Terima Banding</button>
      <button class="btn-danger" id="btn-appeal-reject" type="button">❌ Tolak Banding</button>
    </div>` : ''}
  </div>`);
  if (a.status === 'menunggu') {
    const send = async () => {
      const v = $('#adm-appeal-reply').value.trim();
      if (!v) return;
      try { await post('/api/admin/appeals/' + a.id + '/message', { text: v }); toast('Balasan terkirim.'); route(); }
      catch (e) { toast(e.message); }
    };
    $('#btn-adm-appeal-reply').onclick = send;
    $('#adm-appeal-reply').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    $('#btn-appeal-accept').onclick = async () => {
      if (!confirm('Terima banding ini dan cabut ban pemain?')) return;
      try { await post('/api/admin/appeals/' + a.id + '/decide', { decision: 'accept' }); toast('Banding diterima — ban dicabut.'); route(); }
      catch (e) { toast(e.message); }
    };
    $('#btn-appeal-reject').onclick = async () => {
      if (!confirm('Tolak banding ini? Pemain masih bisa mengajukan banding baru.')) return;
      try { await post('/api/admin/appeals/' + a.id + '/decide', { decision: 'reject' }); toast('Banding ditolak.'); route(); }
      catch (e) { toast(e.message); }
    };
  }
}

// ---------- PANEL ADMIN: TAB HADIAH MASSAL ----------
async function renderAdminGiftAll() {
  const [list, appeals] = await Promise.all([api('/api/admin/players'), api('/api/admin/appeals')]);
  const pending = appeals.appeals.filter((a) => a.status === 'menunggu').length;
  const recipients = list.players.filter((p) => !p.is_banned);
  // Jumlah penerima/total dari COUNT server, BUKAN panjang daftar yang
  // terpotong LIMIT 100 (bug Khalid 28 Nov 2026: panel menampilkan
  // "99 dari 100" padahal populasi 216). Fallback ke panjang daftar bila
  // server lama belum mengirim total/eligible.
  const totalPlayers = typeof list.total === 'number' ? list.total : list.players.length;
  const recipientCount = typeof list.eligible === 'number' ? list.eligible : recipients.length;
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Hadiah untuk semua pemain sekaligus.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding${pending ? ` <span class="chip">${pending} menunggu</span>` : ''}</button>
    <button class="tab active">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
  </div>
  <div class="panel"><h3>🎁 HADIAH UNTUK SEMUA PEMAIN</h3>
    <p class="muted small">Hadiah dikirim ke <b>${recipientCount} pemain</b> yang tidak di-ban (dari ${totalPlayers} pemain total). Akun yang di-ban tidak menerima apa-apa. Semua penerima mendapat notifikasi "Hadiah dari admin".</p>
    <label>JENIS HADIAH<select id="ga-kind">
      <option value="gold">🪙 Emas</option><option value="usd">💵 Rupiah</option>
      <option value="item">📦 Barang</option><option value="premium">💎 Hari Premium</option>
      <option value="energy">⚡ Isi Energi Penuh</option>
    </select></label>
    <div id="ga-item-row" class="row" hidden>
      <select id="ga-commodity" style="flex:2"><option>Makanan</option><option>Senjata</option><option>Tiket</option><option>Gandum Mentah</option><option>Besi Mentah</option><option>Minyak Mentah</option><option>Kapas Mentah</option><option>Kayu</option><option>Batu Bara</option><option>Tembaga Mentah</option><option>Bahan Bangunan</option><option>Elektronik</option><option>Pakaian</option></select>
      <select id="ga-tier"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select>
    </div>
    <div id="ga-amount-wrap"><label id="ga-amount-label">JUMLAH EMAS<input id="ga-amount" type="number" min="1" value="50"></label></div>
    <label>PESAN OPSIONAL (tampil di notifikasi)<input id="ga-message" maxlength="200" placeholder="cth: Terima kasih sudah bermain!"></label>
    <button class="btn-gold" id="btn-gift-all">🎁 KIRIM KE ${recipientCount} PEMAIN</button>
  </div>`);
  const kindSel = $('#ga-kind');
  const syncKind = () => {
    const k = kindSel.value;
    $('#ga-item-row').hidden = k !== 'item';
    $('#ga-amount-wrap').style.display = k === 'energy' ? 'none' : '';
    $('#ga-amount-label').firstChild.textContent = k === 'gold' ? 'JUMLAH EMAS' : k === 'usd' ? 'JUMLAH RUPIAH' : k === 'item' ? 'JUMLAH BARANG' : k === 'premium' ? 'HARI PREMIUM' : 'JUMLAH';
  };
  kindSel.onchange = syncKind;
  syncKind();
  $('#btn-gift-all').onclick = async () => {
    const k = kindSel.value;
    const body = { kind: k, amount: Number($('#ga-amount').value) || 0, message: $('#ga-message').value.trim() };
    if (k === 'item') { body.commodity = $('#ga-commodity').value; body.tier = Number($('#ga-tier').value); }
    const label = k === 'gold' ? `${body.amount} emas` : k === 'usd' ? `${fmtRp(body.amount)}` : k === 'item' ? `${body.amount}× ${body.commodity} T${body.tier}` : k === 'premium' ? `Premium ${body.amount} hari` : 'isi energi penuh';
    if (!confirm(`Kirim hadiah ${label} ke ${recipientCount} pemain?`)) return;
    // Hadiah Rupiah: yang diketik admin adalah Rupiah — konversi ke USD
    // (satuan server) sebelum dikirim; presisi penuh, pulih tepat saat
    // ditampilkan lagi sebagai Rupiah.
    if (k === 'usd') body.amount = rpToUsd(body.amount);
    try {
      const r = await post('/api/admin/gift-all', body);
      toast(`Hadiah massal terkirim ke ${r.recipients} pemain.`);
      route();
    } catch (e) { toast(e.message); }
  };
}

// ---------- PANEL ADMIN: TAB LAPORAN & SARAN (INBOX) ----------
// ---------- KOTAK MASUK MODERATOR (v6.0.28) ----------
// Moderator hanya melihat tiket Meja Bantuan: balas SARAN langsung,
// ajukan balasan kritik/laporan bug ke antrean admin, dan usulkan ban.
async function renderModInbox(statusFilter) {
  const [tickets, myReqs] = await Promise.all([
    api('/api/mod/tickets' + (statusFilter ? '?status=' + statusFilter : '')),
    api('/api/mod/requests'),
  ]);
  const statusChip = (s) => s === 'baru' ? '🆕 BARU' : s === 'dibaca' ? '👁 DIBACA' : '✅ SELESAI';
  const reqChip = (s) => s === 'pending' ? '⏳ MENUNGGU ADMIN' : s === 'approved' ? '✅ DISETUJUI' : '❌ DITOLAK';
  $('#page').innerHTML = page('🛡️ PANEL MODERATOR', 'Balas saran langsung. Balasan kritik, usulan ban, dan draf pengumuman harus disetujui admin dulu.', `
  <div class="tabs">
    <button class="tab active">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman (Draf)</button>
  </div>
  <div class="panel"><h3>🚫 USULKAN BAN</h3>
    <p class="muted small">Ban TIDAK langsung jalan — usulanmu masuk antrean dan baru dieksekusi bila admin menyetujui.</p>
    <div class="row"><input id="mod-ban-q" placeholder="Nama / email / ID pemain" style="flex:2"><button class="btn-gold" id="btn-mod-ban-search" type="button">Cari</button></div>
    <div id="mod-ban-results" style="margin-top:10px"></div>
  </div>
  <div class="panel"><h3>🎧 TIKET MEJA BANTUAN</h3>
    <div class="tabs">
      ${['', 'baru', 'dibaca', 'selesai'].map((s) => `<button class="tab ${statusFilter === s || (!statusFilter && s === '') ? 'active' : ''}" data-goto="#/admin/inbox${s ? '?status=' + s : ''}">${s === '' ? 'SEMUA' : s.toUpperCase()}</button>`).join('')}
    </div>
    ${tickets.tickets.length ? tickets.tickets.map((t) => `
    <div class="panel" data-ticket="${t.id}">
      <div class="panel-head"><h3>${t.type === 'Laporan bug' ? '🐛' : t.type === 'Kritik' ? '💬' : '💡'} ${esc(t.type)} · ${esc(t.topic)}</h3><span class="chip">${statusChip(t.status)}</span></div>
      <div class="kv"><span class="k">Dari</span><span class="v">${esc(t.username)} · ${esc(t.publicId)}</span></div>
      <p style="margin-top:8px">${esc(t.details)}</p>
      <div class="chat-input" style="margin-top:10px"><input class="t-reply" placeholder="${t.type === 'Saran' ? 'Tulis balasan (langsung terkirim)...' : 'Tulis balasan (diajukan ke admin dulu)...'}" maxlength="1000" autocomplete="off">
      ${t.type === 'Saran'
        ? '<button class="btn-gold" data-tact="balas" type="button">KIRIM BALASAN</button>'
        : '<button class="btn-gold" data-tact="ajukan" type="button">AJUKAN UNTUK PERSETUJUAN</button>'}</div>
    </div>`).join('') : '<p class="muted">Belum ada tiket.</p>'}
  </div>
  <div class="panel"><h3>📋 USULANKU (${myReqs.requests.length})</h3>
    ${myReqs.requests.length ? myReqs.requests.map((r) => `
      <div class="kv"><span class="k"><b>${r.type === 'ban' ? '🚫 Ban ' + esc(r.target_name || '?') : r.type === 'announcement' ? '📣 ' + esc(r.title || '') : '💬 Balasan kritik #' + r.ticket_id}</b><br><small class="muted">${esc((r.body || '').slice(0, 120))}</small></span>
      <span class="v">${reqChip(r.status)}</span></div>`).join('') : '<p class="muted">Belum ada usulan.</p>'}
  </div>`);
  $('#btn-mod-ban-search').onclick = async () => {
    const q = $('#mod-ban-q').value.trim();
    if (!q) { toast('Tulis nama / email / ID dulu.'); return; }
    try {
      const data = await api('/api/mod/players?q=' + encodeURIComponent(q));
      $('#mod-ban-results').innerHTML = data.players.length ? data.players.map((p) => `
        <div class="kv"><span class="k"><b>${esc(p.username)}</b> <small class="muted">${esc(p.publicId)}${p.is_banned ? ' · ⛔ SUDAH DIBANNED' : ''}</small></span></div>
        <div class="row" style="margin-bottom:10px"><input class="mod-ban-reason" data-user-id="${p.id}" placeholder="Alasan ban (wajib)" style="flex:2">
        <button class="btn-gold btn-sm" data-ban-propose="${p.id}" type="button" ${p.is_banned ? 'disabled' : ''}>Ajukan Usulan Ban</button></div>`).join('') : '<p class="muted">Pemain tidak ditemukan.</p>';
      $$('#page [data-ban-propose]').forEach((b) => {
        b.onclick = async () => {
          const reason = b.closest('#mod-ban-results').querySelector(`.mod-ban-reason[data-user-id="${b.dataset.banPropose}"]`).value.trim();
          if (!reason) { toast('Alasan ban wajib diisi.'); return; }
          try { await post('/api/mod/request', { type: 'ban', target_user_id: Number(b.dataset.banPropose), body: reason }); toast('Usulan ban diajukan — menunggu persetujuan admin.'); route(); }
          catch (e) { toast(e.message); }
        };
      });
    } catch (e) { toast(e.message); }
  };
  $$('#page [data-ticket]').forEach((panel) => {
    const tid = Number(panel.dataset.ticket);
    panel.querySelectorAll('[data-tact]').forEach((btn) => {
      btn.onclick = async () => {
        const text = panel.querySelector('.t-reply').value.trim();
        if (!text) { toast('Tulis balasan dulu.'); return; }
        try {
          if (btn.dataset.tact === 'balas') {
            await post('/api/mod/tickets/' + tid + '/reply', { text });
            toast('Balasan terkirim ke pemain.');
          } else {
            await post('/api/mod/request', { type: 'critic_reply', ticket_id: tid, body: text });
            toast('Balasan diajukan ke admin untuk persetujuan.');
          }
          route();
        } catch (e) { toast(e.message); }
      };
    });
  });
}

async function renderAdminInbox(statusFilter) {
  const isAdmin = ME?.user?.is_admin || ME?.citizen?.is_admin;
  if (!isAdmin) return renderModInbox(statusFilter);
  const [tickets, reports, appeals] = await Promise.all([
    api('/api/admin/tickets' + (statusFilter ? '?status=' + statusFilter : '')),
    api('/api/admin/reports'),
    api('/api/admin/appeals'),
  ]);
  const pending = appeals.appeals.filter((a) => a.status === 'menunggu').length;
  const statusChip = (s) => s === 'baru' ? '🆕 BARU' : s === 'dibaca' ? '👁 DIBACA' : '✅ SELESAI';
  // Lupa Password (v5.5.0): permintaan reset ikut tampil di kotak masuk
  // ini (kind 'password_reset') — admin ACC/TOLAK dari sini. Pastikan
  // identitas peminta sebelum ACC: cocokkan nama warga + keterangan,
  // atau konfirmasi lewat WhatsApp/Discord bila ragu.
  const pendingResets = tickets.tickets.filter((t) => t.kind === 'password_reset' && t.resetStatus === 'menunggu').length;
  const resetChip = (s) => s === 'menunggu' ? '🆕 MENUNGGU' : s === 'disetujui' ? '✅ DISETUJUI' : s === 'ditolak' ? '❌ DITOLAK' : s === 'dipakai' ? '🔑 SUDAH DIPAKAI' : '⏰ KEDALUWARSA';
  const ticketCard = (t) => {
    if (t.kind === 'password_reset') return `
    <div class="panel" data-reset="${t.resetId}">
      <div class="panel-head"><h3>🔑 ${esc(t.type)} · ${esc(t.topic)}</h3><span class="chip">${resetChip(t.resetStatus)}</span></div>
      <div class="kv"><span class="k">Dari</span><span class="v">${esc(t.username)} · ${esc(t.publicId)} · ${esc(t.email)}</span></div>
      <div class="kv"><span class="k">Tanggal</span><span class="v">${fmtDate(t.created_at)}</span></div>
      <p style="margin-top:8px">${esc(t.details)}</p>
      <p class="muted small">Permintaan kedaluwarsa ${fmtDate(t.expires_at)} bila belum diputus. Sekali ACC, pemain bisa masuk sekali pakai dalam 3 hari — pastikan dulu ini memang akunnya.</p>
      ${t.resetStatus === 'menunggu' ? `<div class="row" style="margin-top:10px">
        <button class="btn-gold btn-sm" data-reset-decide="accept" type="button">✅ ACC — SETUJUI RESET</button>
        <button class="btn-danger btn-sm" data-reset-decide="reject" type="button">❌ TOLAK</button>
      </div>` : ''}
    </div>`;
    return `
    <div class="panel" data-ticket="${t.id}">
      <div class="panel-head"><h3>${t.type === 'Laporan bug' ? '🐛' : '💡'} ${esc(t.type)} · ${esc(t.topic)}</h3><span class="chip">${statusChip(t.status)}</span></div>
      <div class="kv"><span class="k">Dari</span><span class="v">${esc(t.username)} · ${esc(t.publicId)} · ${esc(t.email)}</span></div>
      <div class="kv"><span class="k">Tanggal</span><span class="v">${fmtDate(t.created_at)}</span></div>
      <p style="margin-top:8px">${esc(t.details)}</p>
      <div class="row" style="margin-top:10px">
        ${t.status !== 'dibaca' ? `<button class="btn-ghost btn-sm" data-tact="dibaca" type="button">👁 Tandai Dibaca</button>` : ''}
        ${t.status !== 'selesai' ? `<button class="btn-gold btn-sm" data-tact="selesai" type="button">✅ Selesai</button>` : ''}
      </div>
      <div class="chat-input" style="margin-top:10px"><input class="t-reply" placeholder="Tulis balasan untuk pemain..." maxlength="1000" autocomplete="off">
      <button class="btn-gold" data-tact="balas" type="button">KIRIM BALASAN</button></div>
    </div>`;
  };
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Saran & laporan bug dari pemain, plus laporan chat.', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding${pending ? ` <span class="chip">${pending} menunggu</span>` : ''}</button>
    <button class="tab" data-goto="#/admin/roles">👥 Moderator &amp; Ambassador</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab active">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/cs">💬 Customer Service</button>
  </div>
  <div class="panel"><h3>🎧 TIKET MEJA BANTUAN${pendingResets ? ` <span class="chip">${pendingResets} reset menunggu</span>` : ''}</h3>
    <div class="tabs">
      ${['', 'baru', 'dibaca', 'selesai'].map((s) => `<button class="tab ${statusFilter === s || (!statusFilter && s === '') ? 'active' : ''}" data-goto="#/admin/inbox${s ? '?status=' + s : ''}">${s === '' ? 'SEMUA' : s.toUpperCase()}</button>`).join('')}
    </div>
    ${tickets.tickets.length ? tickets.tickets.map(ticketCard).join('') : '<p class="muted">Belum ada tiket.</p>'}
  </div>
  <div class="panel"><h3>🚩 LAPORAN CHAT</h3>
    ${reports.reports.length ? reports.reports.map((r) => `
    <div class="kv" style="align-items:flex-start">
      <span class="k" style="max-width:70%;overflow-wrap:break-word">
        <b>${esc(r.reporter_name)}</b> melaporkan <b>${esc(r.author_name || '—')}</b> · ${esc(r.reason)}<br>
        <span class="small">"${esc(r.message_content || '(pesan tidak ditemukan)')}"</span>
        ${r.details ? `<br><small class="muted">${esc(r.details)}</small>` : ''}
        <br><small class="muted">${fmtDate(r.created_at)}</small>
      </span>
      <span class="v">${r.status === 'open'
        ? `<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
             <span class="small muted">Skor penulis: <b>${r.author_credit_score ?? '?'}</b></span>
             <button class="btn-gold btn-sm" data-report="${r.id}" data-verdict="proven" type="button">✅ TERBUKTI (−10)</button>
             <button class="btn-ghost btn-sm" data-report="${r.id}" data-verdict="not_proven" type="button">❌ TIDAK TERBUKTI</button>
           </div>`
        : `<span class="chip">✅ DITINJAU${r.verdict === 'proven' ? ' · TERBUKTI' : r.verdict === 'not_proven' ? ' · TIDAK TERBUKTI' : ''}</span>`}</span>
    </div>`).join('') : '<p class="muted">Belum ada laporan chat.</p>'}
  </div>`);
  $$('#page [data-ticket]').forEach((panel) => {
    const tid = Number(panel.dataset.ticket);
    panel.querySelectorAll('[data-tact]').forEach((btn) => {
      btn.onclick = async () => {
        const act = btn.dataset.tact;
        try {
          if (act === 'balas') {
            const text = panel.querySelector('.t-reply').value.trim();
            if (!text) { toast('Tulis balasan dulu.'); return; }
            await post('/api/admin/tickets/' + tid + '/reply', { text });
            toast('Balasan terkirim ke pemain.');
          } else {
            await post('/api/admin/tickets/' + tid + '/status', { status: act });
            toast('Status tiket diubah.');
          }
          route();
        } catch (e) { toast(e.message); }
      };
    });
  });
  // Lupa Password (v5.5.0): tombol ACC/TOLAK pada kartu permintaan reset.
  $$('#page [data-reset-decide]').forEach((btn) => {
    btn.onclick = async () => {
      const panel = btn.closest('[data-reset]');
      const rid = Number(panel.dataset.reset);
      try {
        await post('/api/admin/password-resets/' + rid + '/decide', { decision: btn.dataset.resetDecide });
        toast(btn.dataset.resetDecide === 'accept' ? 'Reset password disetujui — pemain bisa masuk sekali pakai.' : 'Permintaan reset password ditolak.');
        route();
      } catch (e) { toast(e.message); }
    };
  });
  $$('[data-report]').forEach((b) => b.onclick = async () => {
    try {
      const res = await post('/api/admin/reports/' + b.dataset.report + '/review', { verdict: b.dataset.verdict });
      if (b.dataset.verdict === 'proven') {
        toast(res.banned ? 'Laporan TERBUKTI — skor penulis mencapai 0, akun dibanned.' : `Laporan TERBUKTI — skor penulis kini ${res.newScore}.`);
      } else toast('Laporan ditandai TIDAK TERBUKTI — skor tidak berubah.');
      route();
    }
    catch (e) { toast(e.message); }
  });
}

// Bilah energi bawah menyembunyikan diri saat pengguna scroll ke bawah,
// supaya harga/tombol yang sedang dibaca tidak tertutup bar; muncul lagi
// saat scroll ke atas atau saat sudah di dekat atas halaman.
let lastScrollY = window.scrollY || 0;
window.addEventListener('scroll', () => {
  const y = window.scrollY || 0;
  const bar = document.getElementById('energy-bar');
  if (bar) bar.classList.toggle('energy-hidden', y > lastScrollY && y > 120);
  lastScrollY = y;
}, { passive: true });

// ---------- CUSTOMER SERVICE MENGAMBANG (v6.0.19) ----------
// Tombol di tepi kanan-tengah layar (di dalam #app → hanya setelah login).
// Panel chat 1 thread per pemain; balasan dijawab manusia (agen CS /
// admin) — BUKAN bot. Polling 5 detik saat panel terbuka (pola chat);
// dot belum-dibaca dicek tiap 30 detik (bareng refreshMe) + setelah kirim.
let csTimer = null;
let csOpen = false;

// Auto-scroll daftar CS: hanya bila ada pesan baru DAN pengguna sudah
// di dekat bawah — bila sedang membaca pesan lama, posisi dipertahankan
// (pola yang sama dengan chat utama, CHAT_NEAR_BOTTOM_PX = 80).
const CS_NEAR_BOTTOM_PX = 80;
// v7.0.40 (optimasi low-end): signature render terakhir thread CS —
// polling 5 detik tidak lagi membangun ulang innerHTML + fetch
// /api/cs/unread tiap putaran saat tidak ada perubahan.
let csThreadSig = null;
async function renderCsThread() {
  const list = $('#cs-list');
  const status = $('#cs-status');
  if (!list) return;
  const wasNearBottom = list.scrollHeight - list.scrollTop - list.clientHeight <= CS_NEAR_BOTTOM_PX;
  const prevCount = list.querySelectorAll('.cs-msg').length;
  let d;
  try { d = await api('/api/cs/thread'); }
  catch (e) { if (status) status.textContent = 'Gagal memuat percakapan: ' + e.message; return; }
  const msgs = d.messages || [];
  const thread = d.thread;
  const last = msgs[msgs.length - 1];
  const sig = msgs.length + '|' + (last ? last.id + ':' + last.created_at : '-') + '|' + (thread ? thread.status : '-');
  if (sig === csThreadSig) return; // tidak ada perubahan — layar sudah benar
  csThreadSig = sig;
  const hasNew = msgs.length > prevCount;
  if (!msgs.length) {
    list.innerHTML = '<p class="muted small">Belum ada percakapan. Tulis pertanyaan atau laporanmu di bawah — Customer Service akan membalas secepatnya.</p>';
  } else {
    list.innerHTML = msgs.map((m) => {
      const label = m.sender === 'player' ? 'Kamu' : m.sender === 'agent' ? '🎧 Customer Service' : '🛡️ Admin';
      return `<div class="cs-msg cs-msg-${m.sender}"><b>${label}</b><br>${esc(m.body)}<small>${fmtDate(m.created_at)}</small></div>`;
    }).join('');
    // Buka pertama / sudah di bawah → ikut ke pesan terbaru; sedang
    // membaca ke atas → JANGAN tarik paksa (polling 5 detik sekalipun).
    if (hasNew && wasNearBottom) list.scrollTop = list.scrollHeight;
  }
  if (status) {
    if (!thread) status.textContent = 'Menunggu balasan customer service…';
    else if (thread.status === 'closed') status.textContent = 'Thread ini ditutup oleh admin — kirim pesan baru untuk membuka lagi.';
    else {
      status.textContent = !last || last.sender === 'player'
        ? 'Menunggu balasan customer service…'
        : 'Customer Service sudah membalas.';
    }
  }
  // v7.0.40: badge belum-dibaca TIDAK lagi di-fetch di sini — interval
  // 30 detik + visibilitychange sudah memperbaruinya; fetch tiap 5 detik
  // di dalam render ini redundan.
}

async function updateCsBadge() {
  const badge = $('#badge-cs');
  if (!badge) return;
  try {
    const d = await api('/api/cs/unread');
    const n = d.unread || 0;
    badge.hidden = n <= 0;
    badge.textContent = n > 99 ? '+99' : String(n);
  } catch { /* sesi habis / offline — biarkan dot apa adanya */ }
}

function openCsPanel() {
  csOpen = true;
  const p = $('#cs-panel');
  if (p) p.hidden = false;
  renderCsThread();
  if (csTimer) clearInterval(csTimer);
  csTimer = setInterval(() => { if (!document.hidden && csOpen) renderCsThread(); }, 5000);
}
function closeCsPanel() {
  csOpen = false;
  const p = $('#cs-panel');
  if (p) p.hidden = true;
  if (csTimer) { clearInterval(csTimer); csTimer = null; }
}
async function sendCsMessage() {
  const input = $('#cs-text');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  try {
    await post('/api/cs/messages', { body: text });
    input.value = '';
    await renderCsThread();
  } catch (e) { toast(e.message); }
}
function wireCsPanel() {
  const btn = $('#btn-cs');
  if (btn) btn.onclick = () => (csOpen ? closeCsPanel() : openCsPanel());
  const close = $('#cs-close');
  if (close) close.onclick = closeCsPanel;
  const send = $('#btn-cs-send');
  if (send) send.onclick = sendCsMessage;
  const input = $('#cs-text');
  if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCsMessage(); });
  const fql = $('#cs-fix-queue-link');
  if (fql) fql.onclick = (e) => { e.preventDefault(); closeCsPanel(); location.hash = '#/perbaikan'; };
}

// ---------- PANEL ADMIN: CUSTOMER SERVICE (v6.0.19) ----------
async function renderAdminCs(statusFilter) {
  const d = await api('/api/admin/cs' + (statusFilter ? '?status=' + statusFilter : ''));
  const isAdmin = ME?.user?.is_admin || ME?.citizen?.is_admin;
  const tabs = isAdmin ? `
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab active">💬 Customer Service</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>` : `
    <button class="tab active">💬 Customer Service</button>`;
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Percakapan Customer Service — dijawab agen CS / admin (bukan bot).', `
  <div class="tabs">${tabs}</div>
  <div class="panel"><h3>💬 CUSTOMER SERVICE</h3>
    <div class="tabs">
      ${['', 'open', 'closed'].map((s) => `<button class="tab ${statusFilter === s || (!statusFilter && s === '') ? 'active' : ''}" data-goto="#/admin/cs${s ? '?status=' + s : ''}">${s === '' ? 'SEMUA' : s === 'open' ? 'TERBUKA' : 'DITUTUP'}</button>`).join('')}
    </div>
    ${d.threads.length ? d.threads.map((t) => `
    <div class="panel" data-cs="${t.id}">
      <div class="panel-head"><h3>💬 ${esc(t.username)} · ${esc(t.publicId)}</h3><span class="chip">${t.status === 'open' ? '🟢 TERBUKA' : '⚪ DITUTUP'}${t.unread > 0 ? ` · ${t.unread} belum dibaca` : ''}</span></div>
      <div class="kv"><span class="k">Email</span><span class="v">${esc(t.email)}</span></div>
      <div class="kv"><span class="k">Pesan terakhir</span><span class="v">${t.last_sender === 'player' ? '👤 Pemain' : t.last_sender === 'agent' ? '🎧 CS' : t.last_sender === 'admin' ? '🛡️ Admin' : '—'} · ${t.last_message_at ? fmtDate(t.last_message_at) : '—'}</span></div>
      <p style="margin-top:8px">${esc(t.last_body || '(belum ada pesan)')}</p>
      <div class="row" style="margin-top:10px"><button class="btn-gold btn-sm" data-goto="#/admin/cs-${t.id}" type="button">BUKA PERCAKAPAN</button></div>
    </div>`).join('') : '<p class="muted">Belum ada percakapan Customer Service.</p>'}
  </div>`);
}

async function renderAdminCsDetail(id) {
  const d = await api('/api/admin/cs/' + id);
  const t = d.thread;
  const isAdmin = ME?.user?.is_admin || ME?.citizen?.is_admin;
  const tabs = isAdmin ? `
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/appeals">📬 Banding</button>
    <button class="tab" data-goto="#/admin/gift-all">🎁 Hadiah Massal</button>
    <button class="tab" data-goto="#/admin/inbox">📥 Laporan &amp; Saran</button>
    <button class="tab" data-goto="#/admin/cs">💬 Customer Service</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab" data-goto="#/admin/share">🔗 Share Link</button>` : `
    <button class="tab" data-goto="#/admin/cs">💬 Customer Service</button>`;
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', `Percakapan CS — ${esc(t.username)} (${esc(t.publicId)})`, `
  <div class="tabs">${tabs}</div>
  <div class="panel">
    <div class="panel-head"><h3>💬 ${esc(t.username)} · ${esc(t.publicId)}</h3><span class="chip">${t.status === 'open' ? '🟢 TERBUKA' : '⚪ DITUTUP'}</span></div>
    <div class="kv"><span class="k">Email</span><span class="v">${esc(t.email)}</span></div>
    <div class="kv"><span class="k">Dibuat</span><span class="v">${fmtDate(t.created_at)}</span></div>
    <div class="cs-list" style="min-height:200px;max-height:50vh">
      ${d.messages.length ? d.messages.map((m) => `<div class="cs-msg cs-msg-${m.sender}"><b>${m.sender === 'player' ? esc(t.username) : m.sender === 'agent' ? '🎧 Customer Service' : '🛡️ Admin'}</b><br>${esc(m.body)}<small>${fmtDate(m.created_at)}</small></div>`).join('') : '<p class="muted">Belum ada pesan.</p>'}
    </div>
    <div class="chat-input" style="margin-top:10px"><input id="cs-admin-text" placeholder="Tulis balasan…" maxlength="1000" autocomplete="off">
    <button class="btn-gold" id="btn-cs-admin-send" type="button">KIRIM BALASAN</button></div>
    <div class="row" style="margin-top:10px">
      ${isAdmin ? (t.status === 'open'
        ? `<button class="btn-ghost btn-sm" id="btn-cs-close" type="button">⚪ Tutup Thread</button>`
        : `<button class="btn-gold btn-sm" id="btn-cs-reopen" type="button">🟢 Buka Lagi Thread</button>`) : ''}
      <button class="btn-ghost btn-sm" data-goto="#/admin/cs" type="button">← Kembali ke Daftar</button>
    </div>
  </div>`);
  const send = async () => {
    const input = $('#cs-admin-text');
    const text = input.value.trim();
    if (!text) { toast('Tulis balasan dulu.'); return; }
    try { await post('/api/admin/cs/' + id + '/reply', { body: text }); toast('Balasan terkirim.'); route(); }
    catch (e) { toast(e.message); }
  };
  $('#btn-cs-admin-send').onclick = send;
  $('#cs-admin-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  const closeBtn = $('#btn-cs-close');
  if (closeBtn) closeBtn.onclick = async () => { try { await post('/api/admin/cs/' + id + '/close', {}); toast('Thread ditutup.'); route(); } catch (e) { toast(e.message); } };
  const reopenBtn = $('#btn-cs-reopen');
  if (reopenBtn) reopenBtn.onclick = async () => { try { await post('/api/admin/cs/' + id + '/reopen', {}); toast('Thread dibuka lagi.'); route(); } catch (e) { toast(e.message); } };
}

boot();

// ---------- PASAR ----------
// Ikon tiap komoditas (tampilan saja) untuk papan pasar gaya Parlamentum.
const COMMODITY_ICONS = {
  'Makanan': '🍞', 'Senjata': '🔫', 'Tiket': '🎫', 'Kapal': '🚢', 'Drone': '🛸',
  'Gandum Mentah': '🌾', 'Besi Mentah': '🔩', 'Minyak Mentah': '🛢️',
  'Kapas Mentah': '☁️', 'Kayu': '🪵', 'Batu Bara': '🪨', 'Tembaga Mentah': '🔶',
  'Bahan Bangunan': '🧱', 'Elektronik': '🔌', 'Pakaian': '👕',
};
const comIcon = (name) => COMMODITY_ICONS[name] || '📦';

function marketPage(scope) {
  return async () => {
    // Tandai tugas kronik 'market' (Lihat pasar) — gagal diam-diam bila
    // sesi habis. Cerminkan pola 'map' di ROUTES.map (v5.7.3): sebelumnya
    // tugas ini yatim (tidak ada penanda), jadi Babak I stuck 7/8.
    // Dipanggil untuk #/market (local) maupun #/global — keduanya pasar.
    post('/api/chronicle/visit', { key: 'market' }).catch(() => {});
    // Stok milik pemain (LIO, PL-000026): /api/inventory dimuat PARALEL
    // dengan pasar (Promise.all) supaya tidak menambah loading berurutan.
    // Bila inventaris gagal dimuat, pasar tetap tampil (stok dianggap 0).
    const [data, inv] = await Promise.all([
      api('/api/market?scope=' + scope),
      api('/api/inventory').catch(() => ({ items: [] })),
    ]);
    // Peta stok milik pemain: per komoditas+tier + total per komoditas
    // (semua tier). Angka 0 tetap ditampilkan — pemain harus tahu bila
    // ia tidak punya barang itu.
    const owned = new Map();
    const ownedTotal = new Map();
    for (const it of inv.items || []) {
      owned.set(it.commodity_id + ':' + it.tier, it.qty);
      ownedTotal.set(it.commodity_id, (ownedTotal.get(it.commodity_id) || 0) + it.qty);
    }
    const own = (cid, tier) => owned.get(cid + ':' + tier) || 0;
    const ownTotal = (cid) => ownedTotal.get(cid) || 0;
    // Mata uang pasar: global = emas, lokal = mata uang daerah pemain
    // (v7.0.46 — dulu Rupiah; nilai API tetap USD acuan). money()
    // memformat satu nilai acuan dalam mata uang pasar ini; harga yang
    // diketik pemain (unit lokal di pasar lokal) dikirim apa adanya —
    // server mengonversi ke USD acuan.
    const money = (v) => scope === 'global' ? fmt(v, 2) + ' emas' : (ME.regionCurrency ? fmtLocal(v, ME.regionCurrency) : fmtRp(v));
    const curLabel = scope === 'global' ? 'emas' : (ME.regionCurrency ? ME.regionCurrency.code : 'Rp');
    const priceInput = (input) => Number(input.value); // lokal dikirim apa adanya; global = emas.
    const exRp = (rp) => fmt(rp / (ME.regionCurrency?.rate || 1), 0);
    $('#page').innerHTML = page(scope === 'global' ? 'PASAR GLOBAL' : 'EKONOMI',
      scope === 'global' ? 'Perdagangan antarnegara dalam EMAS · pajak impor 2%' : 'Pasar lokal — barang diperdagangkan dalam mata uang daerahmu', `
    <div class="stat-grid">
      <div class="stat-cell"><div class="stat-label">📋 Penawaran Terbuka</div><div class="stat-num">${fmt(data.stats.offers)}</div><div class="stat-sub">di ${data.commodities.length} komoditas</div></div>
      <div class="stat-cell"><div class="stat-label">📈 Transaksi · 24J</div><div class="stat-num">${fmt(data.stats.tx)}</div><div class="stat-sub">${fmt(data.stats.units)} unit berpindah tangan</div></div>
      <div class="stat-cell"><div class="stat-label">💰 Omzet · 24J</div><div class="stat-num gold">${money(data.stats.turnover)}</div><div class="stat-sub">24 jam terakhir</div></div>
      <div class="stat-cell"><div class="stat-label">🏆 Paling Laris</div><div class="stat-num gold" style="font-size:24px">${data.recentTx[0] ? esc(data.recentTx[0].commodity_name) : '—'}</div><div class="stat-sub">transaksi terakhir</div></div>
    </div>
    <div class="tabs">
      <button class="tab ${scope === 'local' ? 'active' : ''}" data-goto="#/market">Pasar Lokal</button>
      <button class="tab ${scope === 'global' ? 'active' : ''}" data-goto="#/global">Pasar Global</button>
    </div>
    ${marketTickerHtml(scope, data.commodities)}${typeof marketMoversHtml === 'function' ? marketMoversHtml(scope, data.commodities) : ''}
    <div class="panel">
      <div class="panel-head"><h3>📊 PAPAN PASAR</h3></div>
      <div class="board">
        <div class="board-head"><span>Komoditas</span><span>Harga Terbaik</span><span>Penawaran</span><span></span></div>
        ${data.commodities.map((c) => `<button type="button" class="board-row" data-com="${c.id}">
          <span class="board-com"><span class="com-icon">${comIcon(c.name)}</span><span class="board-name-wrap"><span class="board-name">${esc(c.name)}</span><span class="board-own">Milikmu: ${fmt(ownTotal(c.id))}</span></span></span>
          ${boardPriceHtml(scope, c)}
          <span class="board-count">${c.offers}</span>
          <span class="board-chev">›</span></button>`).join('')}
      </div>
    </div>
    <div class="panel" id="offer-detail"><h3>📋 PENAWARAN</h3><p class="muted">Pilih komoditas di atas untuk melihat penawaran.</p></div>
    <div class="panel"><h3>📈 GRAFIK HARGA — 14 HARI</h3>
      <p class="muted small">Harga rata-rata harian dari transaksi nyata antar pemain.</p>
      <label>KOMODITAS<select id="chart-com">${data.commodities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
      <div id="price-chart" style="margin-top:10px"><p class="muted">Memuat grafik…</p></div>
    </div>
    <div class="panel"><h3>🛒 ORDER BELI</h3>
      <p class="muted small">Pembeli memasang harga yang mereka mau. Punya barangnya? Jual langsung ke order mereka — pembeli membayar saat order dipenuhi (dikurangi pajak penghasilan sesuai UU yang berlaku ke kas negara).</p>
      ${data.buyOrders.length ? data.buyOrders.map((o) => `<div class="kv"><span class="k">🧑 ${esc(o.buyer)} · ${esc(o.commodity_name)} T${o.tier} · butuh ${o.qty - o.qty_filled}/${o.qty}<br><small class="muted">${money(o.price)}/unit · Milikmu: ${fmt(own(o.commodity_id, o.tier))}</small></span>
        <span class="v"><input type="number" value="${Math.min(o.qty - o.qty_filled, 10)}" min="1" max="${o.qty - o.qty_filled}" style="width:70px" id="qo-${o.id}">
        <button class="btn-gold btn-sm" data-sell-order="${o.id}">JUAL</button></span></div>`).join('')
        : '<p class="muted">Belum ada order beli. Jadilah pembeli pertama!</p>'}
    </div>
    <div class="panel"><h3>📥 PASANG ORDER BELI</h3>
      <label>KOMODITAS<select id="buy-com">${data.commodities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
      <div class="row">
        <label>TINGKAT<select id="buy-tier"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>
        <label>JUMLAH (min 10)<input id="buy-qty" type="number" value="10" min="10"></label>
        <label>HARGA / UNIT (${curLabel})<input id="buy-price" type="number" step="0.01" placeholder="cth: ${scope === 'global' ? '9.00' : exRp(164700)}"></label>
      </div>
      <p class="muted small">Saldo baru dipotong saat ada penjual yang memenuhi order ini. Bila order dibatalkan, tidak ada dana yang berpindah.</p>
      <button class="btn-gold" id="btn-buy-order">PASANG ORDER BELI</button>
    </div>
    <div class="panel"><h3>🧾 ORDER BELIKU</h3>
      ${data.myBuyOrders.length ? data.myBuyOrders.map((o) => `<div class="kv"><span class="k">${esc(o.commodity_name)} T${o.tier} · ${o.qty_filled}/${o.qty} terpenuhi · ${money(o.price)}</span>
        <span class="v"><button class="btn-ghost btn-sm" data-edit-order="${o.id}">✏️ Ubah</button> <button class="btn-danger btn-sm" data-cancel-order="${o.id}">Batalkan</button></span></div>
        <div class="edit-box" id="edit-order-${o.id}" hidden></div>`).join('')
        : '<p class="muted">Belum ada order beli aktif.</p>'}
    </div>
    <div class="panel"><h3>💰 JUAL BARANG</h3>
      <label>KOMODITAS<select id="sell-com">${data.commodities.map((c) => `<option value="${c.id}">${esc(c.name)} — Milikmu: ${fmt(ownTotal(c.id))}</option>`).join('')}</select></label>
      <div class="row">
        <label>TINGKAT<select id="sell-tier"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>
        <label>JUMLAH (min 10)<input id="sell-qty" type="number" value="10" min="10"></label>
        <label>HARGA / UNIT (${curLabel})<input id="sell-price" type="number" step="0.01" placeholder="cth: ${scope === 'global' ? '10.80' : exRp(197640)}"></label>
      </div>
      <p class="muted small" id="sell-own"></p>
      <p class="muted small" id="sell-local-hint"></p>
      <p class="muted small">Pajak penghasilan ${data.taxRate ?? 2}% dipotong saat barang terjual dan masuk kas negara (lihat halaman Negara). Contoh: jual ${money(10)} → diterima ${money(10 * (1 - (data.taxRate ?? 2) / 100))}.</p>
      <button class="btn-gold" id="btn-sell">PAJANG PENAWARAN</button>
    </div>
    <div class="panel"><h3>🧾 PENAWARANKU</h3>
      ${data.mine.length ? data.mine.map((o) => `<div class="kv"><span class="k">${esc(o.commodity_name)} T${o.tier} ×${o.qty} · ${money(o.price)}</span>
        <span class="v"><button class="btn-ghost btn-sm" data-edit-offer="${o.id}">✏️ Ubah</button> <button class="btn-danger btn-sm" data-cancel="${o.id}">Batalkan</button></span></div>
        <div class="edit-box" id="edit-offer-${o.id}" hidden></div>`).join('')
        : '<p class="muted">Belum ada penawaran aktif.</p>'}
    </div>
    <div class="panel"><h3>🕒 TRANSAKSI TERAKHIR</h3>
      ${data.recentTx.length ? data.recentTx.map((t) => `<div class="kv"><span class="k">${esc(t.commodity_name)} T${t.tier} ×${t.qty}</span><span class="v">${money(t.total)} · ${ago(t.created_at)}</span></div>`).join('')
        : '<p class="muted">Belum ada transaksi.</p>'}
    </div>`);
    $$('[data-com]').forEach((b) => b.onclick = async () => {
      $$('.board-row').forEach((r) => r.classList.remove('sel'));
      b.classList.add('sel');
      const cid = Number(b.dataset.com);
      const offers = data.offers.filter((o) => o.commodity_id === cid);
      const com = data.commodities.find((c) => c.id === cid);
      // Penawaran sudah diurutkan termurah dulu oleh API — lencana TERBAIK
      // untuk penawaran termurah tiap tingkat. Harga besar = harga per unit
      // YANG DIBAYAR pembeli: pasar global +2% pajak impor (IMPORT_TAX),
      // pasar lokal tanpa pajak impor. Tidak ada klaim perjanjian dagang —
      // pakta dagang di Parlementer hanya memotong pajak penghasilan penjual.
      const IMPORT_TAX = 0.02;
      const seenTier = new Set();
      $('#offer-detail').innerHTML = `<h3>📋 ${esc(com.name)} — PENAWARAN</h3>
        ${offers.length ? `<p class="muted small">100 penawaran termurah tiap barang dan tingkat</p>` : ''}` + (offers.length ? offers.map((o, idx) => {
        const isBest = !seenTier.has(o.tier); seenTier.add(o.tier);
        const unit = scope === 'global' ? o.price * (1 + IMPORT_TAX) : o.price;
        const sellerTag = o.seller_org ? `<span class="org-tag">[${esc(o.seller_org)}]</span> ` : '';
        // Harga besar (v7.0.28): pasar lokal tampil dalam mata uang daerah
        // penjual bila ada; Rupiah pindah ke baris detail di bawahnya.
        // (Baris detail "≈ ... mata uang penjual" yang lama dihapus —
        // isinya kini SAMA dengan harga besar, jadi duplikat.)
        const bigPrice = scope === 'global' ? fmt(unit, 2) + ' <small>g</small>'
          : (scope === 'local' && o.seller_currency_code
            ? fmtLocal(unit, { code: o.seller_currency_code, rate: o.seller_exchange_rate })
            : fmtRp(unit));
        return `
        <div class="offer-card" style="--i:${Math.min(idx, 12)}">
          <div class="offer-top">
            <span class="com-icon">${comIcon(com.name)}</span>
            <div class="offer-mid">
              <div class="offer-title">${esc(com.name)} <span class="tier">T${o.tier}</span> × ${fmt(o.qty)}</div>
              <div class="offer-own">Milikmu: ${fmt(own(com.id, o.tier))}</div>
              ${isBest ? '<span class="badge-best">TERBAIK</span>' : ''}
              <div class="offer-seller"><span class="avatar-initial" style="width:20px;height:20px;font-size:11px">${esc((o.seller[0] || '?').toUpperCase())}</span> ${sellerTag}${esc(o.seller)}${o.seller_reputation ? ` · <span class="muted small">⭐ ${esc(o.seller_reputation)}</span>` : ''}</div>
            </div>
            <div class="offer-price">
              <div class="big">${bigPrice}</div>
              <div class="detail">${money(o.price)}/unit${scope === 'global' ? ` · +pajak impor 2%<span class="tax">+${money(o.price * IMPORT_TAX)} pajak/unit</span>` : ''}</div>
            </div>
          </div>
          <div class="offer-actions">
            <input type="number" value="1" min="1" max="${o.qty}" id="q-${o.id}" aria-label="Jumlah beli">
            <button class="btn-ghost btn-sm" type="button" data-max="${o.id}">MAKS</button>
            <button class="btn-buy" type="button" data-buy="${o.id}">BELI</button>
          </div>
        </div>`;
      }).join('')
        : '<p class="muted">Belum ada penawaran untuk komoditas ini.</p>');
      $$('[data-max]').forEach((mb) => mb.onclick = () => {
        const input = $('#q-' + mb.dataset.max);
        if (input) input.value = input.max;
      });
      $$('[data-buy]').forEach((bb) => bb.onclick = async () => {
        const qty = Number($('#q-' + bb.dataset.buy)?.value || 1);
        try { const r = await post('/api/market/buy', { offer_id: Number(bb.dataset.buy), qty });
          toast(`Membeli ${qty}× ${com.name} seharga ${r.currency === 'gold' ? fmt(r.total, 2) + ' emas' : (ME.regionCurrency ? fmtLocal(r.total, ME.regionCurrency) : fmtRp(r.total))}.`);
          await refreshMe(); route(); }
        catch (e) { toast(e.message); }
      });
    });
    // Grafik harga (Tahap 4): batang harian dari /api/market/prices.
    async function renderPriceChart(commodityId) {
      const el = $('#price-chart');
      const com = data.commodities.find((c) => c.id === commodityId);
      let prices;
      try { prices = await api(`/api/market/prices?scope=${scope}&commodity_id=${commodityId}&days=14`); }
      catch (e) { el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
      const days = prices.days;
      if (!days.length) {
        el.innerHTML = `<p class="muted">Belum ada transaksi ${esc(com?.name || '')} dalam 14 hari terakhir — grafik muncul setelah ada yang berdagang.</p>`;
        return;
      }
      const max = Math.max(...days.map((d) => d.max));
      const min = Math.min(...days.map((d) => d.min));
      const span = (max - min) || 1;
      const last = days[days.length - 1];
      el.innerHTML = `
        <div class="price-chart">${days.map((d) => {
          const h = Math.max(4, Math.round(((d.avg - min) / span) * 100));
          return `<div class="bar-col" title="${d.date}: rata-rata ${money(d.avg)} · ${d.tx} transaksi"><i style="height:${h}%"></i><span>${d.date.slice(5)}</span></div>`;
        }).join('')}</div>
        <p class="muted small" style="margin-top:8px">Terakhir (${last.date}): rata-rata ${money(last.avg)} · tertinggi ${money(last.max)} · terendah ${money(last.min)} · ${fmt(last.volume)} unit · ${last.tx} transaksi.</p>`;
    }
    const chartDefault = data.recentTx[0]?.commodity_id || data.commodities[0]?.id;
    if (chartDefault) {
      $('#chart-com').value = String(chartDefault);
      $('#chart-com').onchange = () => renderPriceChart(Number($('#chart-com').value));
      renderPriceChart(chartDefault);
    }
    $$('[data-sell-order]').forEach((b) => b.onclick = async () => {
      const qty = Number($('#qo-' + b.dataset.sellOrder)?.value || 1);
      try {
        const r = await post('/api/market/sell-to-order', { order_id: Number(b.dataset.sellOrder), qty });
        toast(`Terjual ${qty} unit (diterima ${r.currency === 'gold' ? fmt(r.sellerReceives, 2) + ' emas' : (ME.regionCurrency ? fmtLocal(r.sellerReceives, ME.regionCurrency) : fmtRp(r.sellerReceives))} setelah pajak).`);
        await refreshMe(); route();
      } catch (e) { toast(e.message); }
    });
    $('#btn-buy-order').onclick = async () => {
      try {
        await post('/api/market/buy-order', { scope, commodity_id: Number($('#buy-com').value), tier: Number($('#buy-tier').value), qty: Number($('#buy-qty').value), price: priceInput($('#buy-price')) });
        toast('Order beli dipasang.');
        await refreshMe(); route();
      } catch (e) { toast(e.message); }
    };
    $$('[data-cancel-order]').forEach((b) => b.onclick = async () => {
      // Batal itu destruktif (order hilang).
      if (!confirm('Batalkan order beli ini?')) return;
      try {
        await post('/api/market/buy-order/cancel', { order_id: Number(b.dataset.cancelOrder) });
        toast('Order dibatalkan.');
        route();
      } catch (e) { toast(e.message); }
    });
    // Stok milik pemain untuk komoditas+tier yang dipilih di form jual —
    // diperbarui tiap dropdown berubah (stok per tier bisa berbeda).
    const updateSellOwn = () => {
      const el = $('#sell-own');
      if (el) el.textContent = `Milikmu: ${fmt(own(Number($('#sell-com').value), Number($('#sell-tier').value)))} (T${$('#sell-tier').value}) — bisa dijual bila ≥ 10.`;
      // Mata uang daerah (v7.0.25 tampilan, v7.0.46 pegangan): harga yang
      // diketik kini dalam mata uang daerah — tampil juga nilai Rupiah-nya.
      const hint = $('#sell-local-hint');
      if (hint) {
        if (scope === 'local' && ME.regionCurrency) {
          const local = Number($('#sell-price').value || 0);
          hint.textContent = local > 0
            ? `≈ ${fmtIDR(Math.round(local * ME.regionCurrency.rate))} (kurs 1 ${ME.regionCurrency.code} = Rp${fmt(ME.regionCurrency.rate, 2)}).`
            : `Harga dalam mata uang daerahmu (${ME.regionCurrency.code}) — kurs 1 ${ME.regionCurrency.code} = Rp${fmt(ME.regionCurrency.rate, 2)}.`;
        } else hint.textContent = '';
      }
    };
    $('#sell-com').onchange = updateSellOwn;
    $('#sell-tier').onchange = updateSellOwn;
    $('#sell-price').oninput = updateSellOwn;
    updateSellOwn();
    $('#btn-sell').onclick = async () => {
      try {
        await post('/api/market/sell', { scope, commodity_id: Number($('#sell-com').value), tier: Number($('#sell-tier').value), qty: Number($('#sell-qty').value), price: priceInput($('#sell-price')) });
        toast('Penawaran dipajang di pasar.');
        await refreshMe(); route();
      } catch (e) { toast(e.message); }
    };
    $$('[data-cancel]').forEach((b) => b.onclick = async () => {
      // Tahap 3: membatalkan penawaran itu destruktif (barang keluar dari
      // pasar; penawaran harus dipasang ulang bila berubah pikiran).
      if (!confirm('Batalkan penawaran ini? Barang kembali ke inventaris dan penawaran harus dipasang ulang bila berubah pikiran.')) return;
      try { await post('/api/market/cancel', { offer_id: Number(b.dataset.cancel) }); toast('Penawaran dibatalkan, barang kembali ke inventaris.'); route(); }
      catch (e) { toast(e.message); }
    });
    // UBAH PENAWARAN / ORDER BELI (tiket #23 LIO, v3.1.0): form inline di
    // bawah baris — ubah jumlah (tambah bahan tanpa batalkan dulu) dan/atau
    // harga, lalu simpan. Jumlah penawaran naik -> selisih diambil dari
    // inventaris; turun -> selisih kembali ke inventaris.
    const openEditBox = (box, currentQty, currentPrice, onSave) => {
      box.hidden = false;
      box.innerHTML = `<div class="row" style="margin-top:6px">
        <label>JUMLAH (min 10)<input type="number" class="edit-qty" value="${currentQty}" min="10"></label>
        <label>HARGA / UNIT (${curLabel})<input type="number" class="edit-price" step="0.01" value="${currentPrice}"></label>
        <span style="display:flex;gap:6px;align-items:flex-end"><button class="btn-gold btn-sm edit-save" type="button">Simpan</button>
        <button class="btn-ghost btn-sm edit-cancel" type="button">Batal</button></span></div>`;
      box.querySelector('.edit-cancel').onclick = () => { box.hidden = true; box.innerHTML = ''; };
      box.querySelector('.edit-save').onclick = async () => {
        try {
          await onSave(Number(box.querySelector('.edit-qty').value), priceInput(box.querySelector('.edit-price')));
          toast('Penawaran diubah.');
          await refreshMe(); route();
        } catch (e) { toast(e.message); }
      };
    };
    $$('[data-edit-offer]').forEach((b) => b.onclick = () => {
      const o = data.mine.find((x) => x.id === Number(b.dataset.editOffer));
      if (!o) return;
      // Harga tersimpan dalam mata uang ruangannya (lokal = USD acuan,
      // tampil dalam mata uang daerah; global = emas) — isi form dengan
      // nilai TAMPIL, bukan USD mentah, supaya konsisten dengan form jual.
      const displayPrice = scope === 'global' ? o.price : Math.round(o.price * RP_PER_USD / (ME.regionCurrency?.rate || 1));
      openEditBox($('#edit-offer-' + o.id), o.qty, displayPrice, (qty, price) => patch('/api/market/offers/' + o.id, { qty, price }));
    });
    $$('[data-edit-order]').forEach((b) => b.onclick = () => {
      const o = data.myBuyOrders.find((x) => x.id === Number(b.dataset.editOrder));
      if (!o) return;
      const displayPrice = scope === 'global' ? o.price : Math.round(o.price * RP_PER_USD / (ME.regionCurrency?.rate || 1));
      openEditBox($('#edit-order-' + o.id), o.qty, displayPrice, (qty, price) => patch('/api/market/buy-orders/' + o.id, { qty, price }));
    });
  };
}
ROUTES.market = marketPage('local');
ROUTES.global = marketPage('global');

// ---------- VALAS ----------
ROUTES.fx = async () => {
  const fx = await api('/api/fx');
  const chart = fx.history.length ? fx.history : [];
  const maxP = Math.max(...chart.map((h) => h.price), 25);
  const minP = Math.min(...chart.map((h) => h.price), 19);
  const points = chart.map((h, i) => {
    const x = chart.length === 1 ? 50 : (i / (chart.length - 1)) * 100;
    const y = 100 - ((h.price - minP) / (maxP - minP || 1)) * 100;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const fxLocal = (usd) => ME.regionCurrency ? fmtLocal(usd, ME.regionCurrency) : fmtRp(usd);
  const fxCode = ME.regionCurrency?.code || 'Rupiah';
  $('#page').innerHTML = page(`VALAS — ${fxCode} ⇄ EMAS`, `Perdagangkan emas terhadap ${fxCode}. Valas tidak dipungut pajak.`, `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">⬇️ Jual Terbaik</div><div class="stat-num gold">${fx.bestSell != null ? fxLocal(fx.bestSell) : '—'}</div><div class="stat-sub">${fx.sellCount} penawaran menjual emas</div></div>
    <div class="stat-cell"><div class="stat-label">⬆️ Beli Terbaik</div><div class="stat-num" style="color:var(--teal)">${fx.bestBuy != null ? fxLocal(fx.bestBuy) : '—'}</div><div class="stat-sub">${fx.buyCount} penawaran membeli emas</div></div>
    <div class="stat-cell"><div class="stat-label">⚖️ Selisih</div><div class="stat-num">${fx.spread != null ? fxLocal(fx.spread) : '—'}</div><div class="stat-sub">dari kurs tengah</div></div>
    <div class="stat-cell"><div class="stat-label">💎 Kurs Cetak</div><div class="stat-num">${fxLocal(10)}</div><div class="stat-sub">Patokan: 1 emas = ${fxLocal(10)}</div></div>
  </div>
  <div class="panel"><h3>📈 PENJUALAN EMAS — VWAP</h3>
    ${chart.length ? `<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="width:100%;height:140px;background:#0e1626;border-radius:4px">
      <polyline points="${points}" fill="none" stroke="#f2c14e" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>
      <p class="muted small">Terakhir ${fxLocal(chart[chart.length - 1].price)} /emas · ${chart.length} transaksi tercatat</p>`
      : '<p class="muted">Belum ada perdagangan emas. Grafik muncul setelah ada transaksi.</p>'}
    <p class="muted small" style="margin-top:8px">Harga pasar emas adalah ${fxLocal(10)} — jangan beli emas di atas ${fxLocal(10)}, karena pemerintah mencetak emas resmi dengan harga itu. Perdagangan pemain bersifat sukarela dan berisiko.</p>
  </div>
  <div class="panel"><h3>🏛️ CETAK ${fxCode.toUpperCase()}</h3>
    <p class="muted small">Tukar emasmu menjadi ${fxCode} dengan kurs resmi 1 emas = ${fxLocal(10)}.</p>
    <div class="row"><input id="mint-gold" type="number" value="1" min="1" placeholder="Jumlah emas"><button class="btn-gold" id="btn-mint">CETAK</button></div>
  </div>
  <div class="panel"><h3>📝 PASANG PENAWARAN EMAS</h3>
    <p class="muted small">Berlaku 72 jam. 1 penawaran terbuka per arah. Dana dikunci sampai penawaran diambil/dibatalkan.</p>
    <div class="row">
      <label>ARAH<select id="fx-dir"><option value="sell">Jual Emas (terima ${fxCode})</option><option value="buy">Beli Emas (bayar ${fxCode})</option></select></label>
      <label>HARGA / EMAS (${fxCode})<input id="fx-price" type="number" step="0.01" placeholder="cth: ${fmt(150000 / (ME.regionCurrency?.rate || 1), 0)}"></label>
      <label>JUMLAH EMAS<input id="fx-qty" type="number" step="0.01" placeholder="cth: 10"></label>
    </div>
    <button class="btn-gold" id="btn-fx-offer">PASANG PENAWARAN</button>
  </div>
  <div class="panel"><h3>📋 PENAWARAN JUAL EMAS</h3>
    ${fx.sells.length ? fx.sells.map((o) => `<div class="kv"><span class="k">${esc(o.citizen_name)} · ${fxLocal(o.price)} /emas · sisa ${fmt(o.qty_gold - o.qty_filled, 2)} emas</span>
      <span class="v"><input type="number" step="0.01" value="1" min="0.01" style="width:70px" id="fq-${o.id}"><button class="btn-gold btn-sm" data-take="${o.id}">AMBIL</button></span></div>`).join('')
      : '<p class="muted">Tidak ada penawaran jual.</p>'}
  </div>
  <div class="panel"><h3>📋 PENAWARAN BELI EMAS</h3>
    ${fx.buys.length ? fx.buys.map((o) => `<div class="kv"><span class="k">${esc(o.citizen_name)} · ${fxLocal(o.price)} /emas · sisa ${fmt(o.qty_gold - o.qty_filled, 2)} emas</span>
      <span class="v"><input type="number" step="0.01" value="1" min="0.01" style="width:70px" id="fq-${o.id}"><button class="btn-gold btn-sm" data-take="${o.id}">JUAL KE DIA</button></span></div>`).join('')
      : '<p class="muted">Tidak ada penawaran beli.</p>'}
  </div>
  ${fx.mine.length ? `<div class="panel"><h3>🧾 PENAWARANKU</h3>${fx.mine.map((o) => `<div class="kv"><span class="k">${o.direction === 'sell' ? 'Jual' : 'Beli'} · ${fxLocal(o.price)} · ${fmt(o.qty_gold - o.qty_filled, 2)}/${fmt(o.qty_gold, 2)} emas</span>
    <span class="v"><button class="btn-danger btn-sm" data-fx-cancel="${o.id}">Batalkan</button></span></div>`).join('')}</div>` : ''}`);
  $('#btn-mint').onclick = async () => {
    try { const r = await post('/api/fx/mint', { gold: Number($('#mint-gold').value) }); toast(`Dicetak ${fxLocal(r.usd)}.`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
  $('#btn-fx-offer').onclick = async () => {
    try { await post('/api/fx/offer', { direction: $('#fx-dir').value, price: Number($('#fx-price').value), qty_gold: Number($('#fx-qty').value) }); toast('Penawaran valas dipasang (72 jam).'); route(); }
    catch (e) { toast(e.message); }
  };
  $$('[data-take]').forEach((b) => b.onclick = async () => {
    try { const r = await post('/api/fx/take', { offer_id: Number(b.dataset.take), qty: Number($('#fq-' + b.dataset.take).value) });
      toast(`Transaksi valas selesai: ${fmt(r.gold, 2)} emas / ${fxLocal(r.usd)}.`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-fx-cancel]').forEach((b) => b.onclick = async () => {
    // Tahap 3: membatalkan penawaran valas itu destruktif (penawaran harus
    // dipasang ulang bila berubah pikiran).
    if (!confirm('Batalkan penawaran valas ini? Dana dikembalikan dan penawaran harus dipasang ulang bila berubah pikiran.')) return;
    try { await post('/api/fx/cancel', { offer_id: Number(b.dataset.fxCancel) }); toast('Penawaran dibatalkan, dana dikembalikan.'); route(); }
    catch (e) { toast(e.message); }
  });
};

// Transfer Kekayaan antar pemain lewat bank (v7.0.32): penerima yang
// dipilih lewat pencarian disimpan di variabel modul (bukan DOM) supaya
// tidak bisa dipalsukan lewat inspect — server tetap memvalidasi ulang
// receiver_id, saldo, dan batas harian.
let transferRecipient = null;
ROUTES.transfer = async () => {
  const banksRes = await api('/api/transfer/banks');
  const histRes = await api('/api/transfer/history');
  let depBanksRes = { banks: [], myBank: null, limits: {} };
  let depRes = { deposits: [] };
  try { depBanksRes = await api('/api/deposit/banks'); } catch { /* bukan warga: panel deposito kosong */ }
  try { depRes = await api('/api/deposit'); } catch { /* abaikan */ }
  // Bank pemain + pinjaman (v7.0.25): daftar bank, pinjamanku, panel pemilik.
  const bankListRes = await api('/api/bank/list').catch(() => ({ banks: [], myBank: 'parlementer' }));
  const myLoansRes = await api('/api/bank/loans').catch(() => ({ loans: [], blocked: false }));
  const allBanks = bankListRes.banks || [];
  const myBankCode = bankListRes.myBank || 'parlementer';
  const myBankName = (allBanks.find((b) => b.code === myBankCode) || {}).name || myBankCode;
  const myLoans = myLoansRes.loans || [];
  // v7.0.69: panel pemilik bank + form pendirian pindah ke #/bank (public/js/bank-menu.js) — /api/bank/mine tidak lagi dipanggil di sini.
  const banks = banksRes.banks || [];
  const limits = banksRes.limits || { idrRp: 5000000, gold: 500 };
  // v7.0.72: tier kecepatan transfer (dipilih pengirim per transfer) +
  // fee antar rekening flat — dari /api/transfer/banks.
  const speedTiers = banksRes.speedTiers || banks.filter((b) => b.kind === 'system');
  const accountFeePct = banksRes.accountFeePct ?? 0.01;
  const bankById = Object.fromEntries(banks.map((b) => [b.id, b]));
  const myBank = bankById[banksRes.myBank?.id] || bankById[depBanksRes.myBank?.id] || banks[1] || banks[0];
  const depBanks = depBanksRes.banks || [];
  const depBankById = Object.fromEntries(depBanks.map((b) => [b.id, b]));
  const depLimits = depBanksRes.limits || { minIdrRp: 50000, minGold: 5, maxTotalIdrRp: 50000000, maxTotalGold: 5000 };
  const deposits = depRes.deposits || [];
  const me = ME?.citizen || {};
  transferRecipient = null;
  // v7.0.46: jumlah 'idr' kini UNIT LOKAL (kode = mata uang daerah saya);
  // baris legacy (unit 'usd') masih tampil Rupiah. Riwayat masuk: jumlah
  // yang diterima saya = amountRp ÷ kurs saya (bukan jumlah lokal pengirim).
  const myCode = ME.regionCurrency?.code || null;
  const myRate = ME.regionCurrency?.rate || 1;
  const fmtAmt = (cur, amt, unit) => (cur === 'idr' ? (unit === 'usd' ? fmtRp(amt) : fmtMoney(amt, myCode)) : `${fmt(amt, 2)} emas`);
  const fmtHistAmt = (x) => {
    if (x.currency !== 'idr') return `${fmt(x.amount, 2)} emas`;
    if (x.unit === 'usd') return fmtRp(x.amount);
    const mine = x.direction === 'in' ? (x.amountRp || 0) / myRate : x.amount;
    return fmtMoney(mine, myCode);
  };
  const fmtHistFee = (x) => {
    if (x.currency !== 'idr') return `${fmt(x.fee, 2)} emas`;
    if (x.unit === 'usd') return fmtRp(x.fee);
    return fmtIDR(Math.round(x.fee * (x.amountRp || 0) / (x.amount || 1)));
  };
  // v7.0.67 MERGE: jumlah bank/pinjaman ditampilkan dalam MATA UANG DAERAH
  // pemain (server mengembalikan *_local + curCode). fmtAmt = versi master
  // pasca-46 — JANGAN diubah; domain transfer milik master.
  const myCurCode = bankListRes.curCode || myLoansRes.curCode || 'Rp';
  const fmtBankLocal = (cur, amt, code) => (cur === 'idr' ? `${fmt(amt, 2)} ${code || myCurCode}` : `${fmt(amt, 2)} emas`);
  const fmtDate = (ms) => new Date(ms).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const depStatusLabel = (s) => s === 'active' ? t('deposit.active') : s === 'matured' ? t('deposit.matured') : t('deposit.withdrawn');
  $('#page').innerHTML = page(t('transfer.title'), t('transfer.sub'), `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">💰 ${myCode ? 'Uang Daerahmu' : 'Rupiahmu'}</div><div class="stat-num">${fmtMoney(me.usd, myCode)}</div><div class="stat-sub">${ME.regionCurrency ? `saldo ${myCode} · ≈ ${fmtIDR(ME.regionCurrency.balanceRp)} · 🏦 ${esc(myBank?.name || '')}` : `saldo Rupiah · 🏦 ${esc(myBank?.name || '')}`}</div></div>
    <div class="stat-cell"><div class="stat-label">💎 Emasmu</div><div class="stat-num gold">${fmt(me.gold, 2)}</div><div class="stat-sub">saldo emas · 🏦 ${esc(myBank?.name || '')}</div></div>
    <div class="stat-cell"><div class="stat-label">🏦 Batas harian</div><div class="stat-num">${fmtMoney(limits.idrRp / myRate, myCode)} / ${fmt(limits.gold)} emas</div><div class="stat-sub">per pengirim, per hari — reset 00:00 WIB</div></div>
  </div>
  <div class="panel"><h3>🏦 ${t('transfer.myBank')}</h3>
    <p class="muted small">Saldomu berada di <b>${esc(myBank?.name || '')}</b>. Kecepatan transfer kamu pilih sendiri per transfer (di bawah) — biayanya ditanggung bank ini; fee transfer antar rekening ${Math.round(accountFeePct * 1000) / 10}% masuk ke bank ini. Ganti bank = saldo pindah ke bank baru — gratis, instan. Deposito lama tetap di bank asal sampai jatuh tempo.</p>
    ${banks.map((b) => `<label class="kv" style="cursor:pointer"><span class="k"><input type="radio" name="my-bank" value="${b.id}" ${myBank && b.id === myBank.id ? 'checked' : ''}> <b>${esc(b.name)}</b>${b.kind === 'player' ? ` · 👤 ${esc(b.owner_name || '')} — bank pemain` : ` — ${b.delayLabel} · biaya kecepatan ${Math.round(b.feePct * 1000) / 10}%`} · deposito 3/7/30 hari: ${depBankById[b.id] ? `${(depBankById[b.id].rates[3] * 100).toLocaleString('id-ID')}% / ${(depBankById[b.id].rates[7] * 100).toLocaleString('id-ID')}% / ${(depBankById[b.id].rates[30] * 100).toLocaleString('id-ID')}%` : ''}</span></label>`).join('')}
    <button class="btn-gold btn-sm" id="btn-change-bank" style="margin-top:8px">${t('transfer.changeBank')}</button>
  </div>
  <div class="panel"><h3>🏦 ${t('bank.list')} — ${t('bank.myBank')}: <b>${esc(myBankName)}</b></h3>
    <p class="muted small">Saldo Rupiah + emasmu disimpan di bank pilihanmu. Pindah bank gratis, instan — saldonya ikut pindah. Penabung di bank pemain mendapat bunga tabungan harian (dibayar dari saldo pemilik bank).</p>
    ${allBanks.map((b) => `<div class="kv"><span class="k"><b>${esc(b.name)}</b> ${b.kind === 'player' ? `· 👤 ${esc(b.owner_name || '')}` : '· 🏛️ SISTEM'}<br><span class="muted small">${b.savings_rate === null || b.savings_rate === undefined ? 'Tabungan: — (pakai deposito berjangka)' : `Tabungan ${fmt(b.savings_rate * 100, 2)}%/30 hari`} · Pinjaman 7h ${fmt(b.loan_rates[7] * 100, 2)}% / 14h ${fmt(b.loan_rates[14] * 100, 2)}% / 30h ${fmt(b.loan_rates[30] * 100, 2)}%<br>${t('bank.depositors')}: ${b.depositors} · ${t('bank.totalDeposits')}: ${fmtBankLocal('idr', b.deposits_idr_local ?? b.deposits_idr)} · ${fmt(b.deposits_gold, 2)} emas</span></span>
      <span class="v">${b.code === myBankCode ? '✅ ' + t('bank.myBank') : `<button class="btn-gold btn-sm" data-bank-pick="${esc(b.code)}">${t('bank.choose')}</button>`}</span></div>`).join('')}
  </div>
  <div class="panel"><h3>💸 ${t('transfer.send')} — TRANSFER BARU</h3>
    <p class="muted small">Fee transfer antar rekening ${Math.round(accountFeePct * 1000) / 10}% ditambah di atas jumlah — penerima menerima jumlah penuh (dalam mata uang daerahnya, dikonversi via Rupiah). Kecepatan kamu pilih sendiri: makin cepat, makin mahal biaya kecepatan yang DITANGGUNG BANKMU (${esc(myBank?.name || '')}). Transfer bank butuh kewarganegaraan (punya negara). Transfer masuk tidak kena pajak.</p>
    <div class="row">
      <label>${t('transfer.currency')}<select id="tr-cur"><option value="idr">${myCode || 'Rupiah'} (${myCode || 'Rp'})</option><option value="gold">Emas</option></select></label>
      <label>${t('transfer.amount')} <span id="tr-amt-unit">(${myCode || 'Rp'})</span><input id="tr-amount" type="number" min="1" step="any" placeholder="cth: ${fmt(100000 / myRate, 0)}"></label>
    </div>
    <div class="row">
      <label>${t('transfer.speed')}<select id="tr-speed">${speedTiers.map((s) => `<option value="${esc(s.id)}" ${s.id === 'parlementer' ? 'selected' : ''}>${esc(s.delayLabel)} — biaya kecepatan ${Math.round(s.feePct * 1000) / 10}% (ditanggung bank)</option>`).join('')}</select></label>
    </div>
    <h4 style="margin:10px 0 6px">${t('transfer.recipient')}</h4>
    <div class="row"><input id="tr-q" placeholder="Nama pemain atau PL-ID (cth: PL-000123)" style="flex:2"><button class="btn-gold" id="btn-tr-search">${t('transfer.search')}</button></div>
    <div id="tr-results"></div>
    <p class="muted small" id="tr-chosen">Belum ada penerima dipilih.</p>
    <div class="panel" style="margin-top:10px"><div id="tr-preview" class="muted small">Isi jumlah untuk melihat biaya + total.</div></div>
    <button class="btn-gold" id="btn-tr-send" style="margin-top:10px">${t('transfer.send')}</button>
  </div>
  <div class="panel"><h3>💰 ${t('deposit.title')}</h3>
    <p class="muted small">Simpan ${myCode || 'Rupiah'}/emas berjangka di bank pilihanmu (<b>${esc(myBank?.name || '')}</b>). Dana terkunci sampai jatuh tempo, lalu pokok + bunga kembali otomatis. Tarik dini = pokok kembali, bunga hangus. Deposito tidak kena pajak. Deposito juga bisa di bank pemain — bunganya mengikuti bunga tabungan pemilik bank dan dibayar dari saldo pemilik. Min ${fmtMoney(depLimits.minIdrRp / myRate, myCode)} / ${depLimits.minGold} emas · maks total aktif ${fmtMoney(depLimits.maxTotalIdrRp / myRate, myCode)} / ${depLimits.maxTotalGold} emas.</p>
    <div class="row">
      <label>${t('transfer.currency')}<select id="dep-cur"><option value="idr">${myCode || 'Rupiah'} (${myCode || 'Rp'})</option><option value="gold">Emas</option></select></label>
      <label>${t('deposit.term')}<select id="dep-term">${[3, 7, 30].map((d) => `<option value="${d}">${d} hari — ${myBank && depBankById[myBank.id] ? (depBankById[myBank.id].rates[d] * 100).toLocaleString('id-ID') : '?'}%</option>`).join('')}</select></label>
      <label>${t('deposit.amount')} <span id="dep-amt-unit">(${myCode || 'Rp'})</span><input id="dep-amount" type="number" min="1" step="any" placeholder="cth: ${fmt(100000 / myRate, 0)}"></label>
    </div>
    <div class="panel" style="margin-top:10px"><div id="dep-preview" class="muted small">Isi jumlah untuk melihat bunga.</div></div>
    <button class="btn-gold" id="btn-dep-create" style="margin-top:10px">${t('deposit.create')}</button>
    <h4 style="margin:14px 0 6px">${t('deposit.mine')}</h4>
    ${deposits.length ? deposits.map((d) => `<div class="kv"><span class="k">💰 ${d.currency === 'idr' ? fmtMoney(d.amountLocal, d.curCode) : fmtAmt(d.currency, d.amount)} · ${esc(d.bankName || d.bank)} · ${d.term_days} hari · ${t('deposit.rate')} ${(d.rate * 100).toLocaleString('id-ID')}% · ${t('deposit.interest')} ${d.currency === 'idr' ? fmtMoney(d.interestLocal, d.curCode) : fmtAmt(d.currency, d.interest)}</span>
      <span class="v">${d.status === 'active' ? '⏳ ' + depStatusLabel(d.status) + ' · ' + t('deposit.matures') + ' ' + fmtDate(d.mature_at) : '✅ ' + depStatusLabel(d.status) + ' · ' + fmtDate(d.closed_at || d.mature_at)}<br><span class="muted small">${fmtDate(d.created_at)}</span></span></div>${d.status === 'active' ? `<div class="row"><button class="btn-ghost btn-sm" data-dep-withdraw="${d.id}">${t('deposit.withdraw')} (bunga hangus)</button></div>` : ''}`).join('')
      : '<p class="muted">Belum ada deposito.</p>'}
  <div class="panel"><h3>💳 ${t('bank.loans')}</h3>
    <p class="muted small">Pinjam mata uang daerah/emas dari bank mana saja. Bunga ditentukan pemilik bank (bank sistem: Kilat 8%, Parlementer 5%, Rakyat 3% per 30 hari). Jangka 7/14/30 hari dunia, lunas sekaligus pokok + bunga. Telat = denda +1% per hari (maks +30%) + diblokir pinjam baru. Batas: 10× kekayaanmu (saldo + emas × kurs tengah).</p>
    ${myLoansRes.blocked ? `<p class="warn">⚠️ ${t('bank.blocked')}</p>` : ''}
    <div class="row">
      <label>${t('transfer.bank')}<select id="ln-bank">${allBanks.map((b) => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('')}</select></label>
      <label>${t('bank.currency')}<select id="ln-cur"><option value="idr">Mata uang daerah (${esc(myCurCode)})</option><option value="gold">Emas</option></select></label>
      <label>${t('bank.amount')} <span id="ln-amt-unit">(${esc(myCurCode)})</span><input id="ln-amount" type="number" min="1" step="any" placeholder="cth: 100000"></label>
      <label>${t('bank.term')}<select id="ln-term"><option value="7">7 hari</option><option value="14">14 hari</option><option value="30" selected>30 hari</option></select></label>
    </div>
    <div class="panel" style="margin-top:10px"><div id="ln-preview" class="muted small">Isi jumlah untuk melihat bunga + total yang harus dibayar.</div></div>
    <button class="btn-gold" id="btn-ln-borrow" style="margin-top:10px">${t('bank.borrow')}</button>
    <h4 style="margin:12px 0 6px">Pinjamanku</h4>
    ${myLoans.length ? myLoans.map((x) => `<div class="kv"><span class="k">${esc(x.bank_name)} · ${fmtBankLocal(x.currency, x.principalLocal ?? x.principal)} · ${x.term_days} hari · bunga ${fmt(x.rate * 100, 2)}% (${fmtBankLocal(x.currency, x.interestLocal ?? x.interest)})<br><span class="muted small">${t('bank.due')} ${fmtDate(x.due_at)}${x.status === 'overdue' ? ` · ⚠️ ${t('bank.overdue')} ${x.days_late} hari, denda ${fmtBankLocal(x.currency, x.penaltyLocal ?? x.penalty)}` : ''}</span></span>
      <span class="v">${x.status === 'repaid' ? '✅ ' + t('bank.repaid') + '<br><span class="muted small">' + fmtDate(x.repaid_at) + '</span>' : `<b>${fmtBankLocal(x.currency, x.amountDueLocal ?? x.amount_due)}</b><br><button class="btn-gold btn-sm" data-ln-repay="${x.id}">${t('bank.repay')}</button>`}</span></div>`).join('')
      : '<p class="muted">Belum ada pinjaman.</p>'}
  </div>
  <div class="panel"><h3>🧾 ${t('transfer.history')}</h3>
    ${histRes.transfers.length ? histRes.transfers.map((x) => `<div class="kv"><span class="k">${x.direction === 'out' ? '⬆️' : '⬇️'} ${x.direction === 'out' ? t('transfer.sent') : t('transfer.received')} — ${esc(x.other_name)} (${x.other_plId}) · ${fmtHistAmt(x)} · biaya ${fmtHistFee(x)}${x.speedFee ? ` · ${t('transfer.speedFee')} ${fmtHistFee({ ...x, fee: x.speedFee })} (${t('transfer.speedBorneBy')})` : ''} · ${esc(bankById[x.bank]?.name || x.bank)}</span>
      <span class="v">${x.status === 'done' ? '✅ ' + t('transfer.done') : '⏳ ' + t('transfer.pending') + ' · ' + t('transfer.arrives') + ' ' + fmtDate(x.deliver_at)}<br><span class="muted small">${fmtDate(x.created_at)}</span></span></div>`).join('')
      : '<p class="muted">Belum ada transfer.</p>'}
  </div>`);
  const selBank = () => myBank;
  const updPreview = () => {
    const cur = $('#tr-cur').value;
    const raw = Number($('#tr-amount').value);
    const bank = selBank();
    if (!bank) return;
    if (!raw || raw <= 0) { $('#tr-preview').textContent = 'Isi jumlah untuk melihat biaya + total.'; return; }
    // v7.0.46: jumlah yang diketik sudah dalam unit lokal — biaya + total
    // juga lokal; server mengonversi ke mata uang daerah penerima via Rp.
    // v7.0.72: fee antar rekening (1%) dibayar pengirim; biaya kecepatan
    // ditanggung bank (lihat public/js/bank-transfer.js).
    const tier = BankTransfer.tierById(speedTiers, $('#tr-speed').value);
    const calc = BankTransfer.calc(raw, tier);
    $('#tr-preview').innerHTML = `Bank: <b>${esc(bank.name)}</b> · ${t('transfer.speed')}: <b>${esc(tier?.delayLabel || '')}</b> · ${t('transfer.arrives')}: <b>${esc(tier?.delayLabel || '')}</b><br>${t('transfer.accountFee')}: <b>${fmtAmt(cur, calc.fee)}</b> · ${t('transfer.speedFee')}: <b>${fmtAmt(cur, calc.speedFee)}</b> (${t('transfer.speedBorneBy')}) · Total dipotong dari saldomu: <b>${fmtAmt(cur, calc.total)}</b> · Penerima terima: <b>${fmtAmt(cur, raw)}</b> (dikonversi ke mata uang daerahnya via Rupiah)`;
  };
  const updDepPreview = () => {
    const cur = $('#dep-cur').value;
    const raw = Number($('#dep-amount').value);
    const term = Number($('#dep-term').value);
    const rate = myBank && depBankById[myBank.id] ? depBankById[myBank.id].rates[term] : 0;
    if (!raw || raw <= 0) { $('#dep-preview').textContent = 'Isi jumlah untuk melihat bunga.'; return; }
    const interest = Math.round(raw * rate * 100) / 100;
    $('#dep-preview').innerHTML = `Bank: <b>${esc(myBank?.name || '')}</b> · ${term} hari · ${t('deposit.rate')}: <b>${(rate * 100).toLocaleString('id-ID')}%</b><br>${t('deposit.interest')}: <b>${fmtAmt(cur, interest)}</b> · Kembali saat jatuh tempo: <b>${fmtAmt(cur, raw + interest)}</b>`;
  };
  $('#tr-cur').onchange = () => {
    $('#tr-amt-unit').textContent = $('#tr-cur').value === 'idr' ? `(${myCode || 'Rp'})` : '(emas)';
    $('#tr-amount').placeholder = $('#tr-cur').value === 'idr' ? `cth: ${fmt(100000 / myRate, 0)}` : 'cth: 10';
    updPreview();
  };
  $('#tr-amount').oninput = updPreview;
  $('#tr-speed').onchange = updPreview;
  $('#dep-cur').onchange = () => {
    $('#dep-amt-unit').textContent = $('#dep-cur').value === 'idr' ? `(${myCode || 'Rp'})` : '(emas)';
    $('#dep-amount').placeholder = $('#dep-cur').value === 'idr' ? `cth: ${fmt(100000 / myRate, 0)}` : 'cth: 10';
    updDepPreview();
  };
  $('#dep-term').onchange = updDepPreview;
  $('#dep-amount').oninput = updDepPreview;
  $('#btn-change-bank').onclick = async () => {
    const picked = (document.querySelector('input[name="my-bank"]:checked') || {}).value;
    if (!picked) { toast('Pilih bank dulu.'); return; }
    if (myBank && picked === myBank.id) { toast(`Bank pilihanmu sudah ${myBank.name}.`); return; }
    try {
      const r = await post('/api/transfer/bank', { bank: picked });
      toast(`Bank pilihanmu kini ${r.bank.name} — saldo pindah ke bank itu (gratis, instan).`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  $('#btn-tr-search').onclick = async () => {
    const q = $('#tr-q').value.trim();
    if (!q) { toast('Tulis nama pemain atau PL-ID dulu.'); return; }
    try {
      const r = await api('/api/transfer/search?q=' + encodeURIComponent(q));
      $('#tr-results').innerHTML = r.results.length
        ? r.results.map((x) => `<div class="kv"><span class="k">${esc(x.username)} (${x.plId}) · Level ${x.level}</span><span class="v"><button class="btn-gold btn-sm" data-tr-pick="${x.id}" data-tr-name="${esc(x.username)}" data-tr-pl="${x.plId}">PILIH</button></span></div>`).join('')
        : '<p class="muted">Tidak ditemukan.</p>';
      $$('[data-tr-pick]').forEach((b) => b.onclick = () => {
        transferRecipient = { id: Number(b.dataset.trPick), username: b.dataset.trName, plId: b.dataset.trPl };
        $('#tr-chosen').innerHTML = `Penerima: <b>${esc(transferRecipient.username)} (${transferRecipient.plId})</b>`;
      });
    } catch (e) { toast(e.message); }
  };
  $('#btn-tr-send').onclick = async () => {
    const cur = $('#tr-cur').value;
    const raw = Number($('#tr-amount').value);
    const bank = selBank();
    if (!transferRecipient) { toast('Pilih penerima dulu (cari nama / PL-ID).'); return; }
    if (!raw || raw <= 0) { toast('Jumlah harus lebih dari 0.'); return; }
    if (!bank) { toast('Pilih bank dulu.'); return; }
    const amtUsd = raw; // v7.0.46: jumlah yang diketik sudah unit lokal — dikirim apa adanya.
    const tier = BankTransfer.tierById(speedTiers, $('#tr-speed').value);
    const calc = BankTransfer.calc(amtUsd, tier);
    if (!confirm(`Kirim ${fmtAmt(cur, amtUsd)} ke ${transferRecipient.username} (${transferRecipient.plId}) via ${bank.name} (${tier?.delayLabel || ''})?\n${t('transfer.accountFee')} ${fmtAmt(cur, calc.fee)} — total dipotong ${fmtAmt(cur, calc.total)}. ${t('transfer.speedFee')} ${fmtAmt(cur, calc.speedFee)} (${t('transfer.speedBorneBy')}).`)) return;
    try {
      const r = await post('/api/transfer', { currency: cur, receiver_id: transferRecipient.id, amount: amtUsd, speed: tier?.id || 'parlementer' });
      toast(r.status === 'done' ? `Transfer terkirim — dana sudah masuk ke ${transferRecipient.username}.` : `Transfer dibuat — dana tiba ${tier?.delayLabel || ''} (${fmtDate(r.deliverAt)}).`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  $('#btn-dep-create').onclick = async () => {
    const cur = $('#dep-cur').value;
    const raw = Number($('#dep-amount').value);
    const term = Number($('#dep-term').value);
    if (!raw || raw <= 0) { toast('Jumlah harus lebih dari 0.'); return; }
    const amtUsd = raw; // v7.0.46: jumlah yang diketik sudah unit lokal — dikirim apa adanya.
    const rate = myBank && depBankById[myBank.id] ? depBankById[myBank.id].rates[term] : 0;
    if (!confirm(`Buka deposito ${fmtAmt(cur, amtUsd)} di ${myBank?.name || ''} — ${term} hari, bunga ${(rate * 100).toLocaleString('id-ID')}%?\nDana terkunci sampai jatuh tempo; tarik dini = bunga hangus.`)) return;
    try {
      const r = await post('/api/deposit', { currency: cur, term_days: term, amount: amtUsd });
      toast(`Deposito dibuka di ${r.bank.name} — jatuh tempo ${fmtDate(r.mature_at)}, bunga ${fmtAmt(cur, r.interestLocal ?? r.interest)}.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  $$('[data-dep-withdraw]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Tarik dini deposito ini? Pokok kembali, BUNGA HANGUS.')) return;
    try {
      const r = await post(`/api/deposit/${b.dataset.depWithdraw}/withdraw`, {});
      toast(r.message || 'Deposito ditarik.');
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  }));
  // --- Bank pemain + pinjaman (v7.0.25) ---
  const bankByCode = Object.fromEntries(allBanks.map((b) => [b.code, b]));
  $$('[data-bank-pick]').forEach((b) => b.onclick = async () => {
    try {
      const r = await post('/api/bank/choose', { bank_code: b.dataset.bankPick });
      toast(`Bank pilihanmu sekarang: ${r.bank_name}. Saldo ikut pindah ke bank itu.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
  // v7.0.69: handler #btn-bk-found pindah ke #/bank (public/js/bank-menu.js).
  // v7.0.69: handler #btn-bk-rates pindah ke #/bank (public/js/bank-menu.js).
  const updLoanPreview = () => {
    const bank = bankByCode[$('#ln-bank').value] || allBanks[0];
    const cur = $('#ln-cur').value;
    const raw = Number($('#ln-amount').value);
    const term = Number($('#ln-term').value);
    if (!bank) return;
    if (!raw || raw <= 0) { $('#ln-preview').textContent = 'Isi jumlah untuk melihat bunga + total yang harus dibayar.'; return; }
    // v7.0.67: input idr = UNIT LOKAL (bukan Rupiah) — bunga dihitung dari
    // jumlah lokal yang sama; server mengonversi ke acuan USD di boundary.
    const amtLocal = raw;
    const rate = bank.loan_rates[term];
    const interest = Math.round(amtLocal * rate * 100) / 100;
    $('#ln-preview').innerHTML = `Bank: <b>${esc(bank.name)}</b> · Bunga ${fmt(rate * 100, 2)}% / ${term} hari · Bunga: <b>${fmtBankLocal(cur, interest)}</b> · Total yang harus dibayar saat jatuh tempo: <b>${fmtBankLocal(cur, amtLocal + interest)}</b>`;
  };
  $('#ln-cur').onchange = () => {
    $('#ln-amt-unit').textContent = $('#ln-cur').value === 'idr' ? `(${myCurCode})` : '(emas)';
    $('#ln-amount').placeholder = $('#ln-cur').value === 'idr' ? 'cth: 100000' : 'cth: 10';
    updLoanPreview();
  };
  $('#ln-amount').oninput = updLoanPreview;
  $('#ln-bank').onchange = updLoanPreview;
  $('#ln-term').onchange = updLoanPreview;
  $('#btn-ln-borrow').onclick = async () => {
    const bank = bankByCode[$('#ln-bank').value] || allBanks[0];
    const cur = $('#ln-cur').value;
    const raw = Number($('#ln-amount').value);
    const term = Number($('#ln-term').value);
    if (!raw || raw <= 0) { toast('Jumlah harus lebih dari 0.'); return; }
    if (!bank) { toast('Pilih bank dulu.'); return; }
    // v7.0.67: kirim jumlah LOKAL mentah (idr) — server konversi ke USD.
    const amtLocal = raw;
    const rate = bank.loan_rates[term];
    const interest = Math.round(amtLocal * rate * 100) / 100;
    if (!confirm(`Pinjam ${fmtBankLocal(cur, amtLocal)} dari ${bank.name} (${term} hari)?\nBunga ${fmtBankLocal(cur, interest)} — total yang harus dibayar ${fmtBankLocal(cur, amtLocal + interest)}.`)) return;
    try {
      const r = await post('/api/bank/loan', { bank_code: bank.code, currency: cur, amount: amtLocal, term_days: term });
      toast(`Pinjaman cair — ${fmtBankLocal(cur, r.principalLocal ?? r.principal)} masuk ke saldomu. Jatuh tempo ${fmtDate(r.due_at)}, total bayar ${fmtBankLocal(cur, r.totalDueLocal ?? r.total_due)}.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  $$('[data-ln-repay]').forEach((b) => b.onclick = async () => {
    if (!confirm('Lunasi pinjaman ini sekarang (pokok + bunga + denda bila telat)?')) return;
    try {
      const r = await post(`/api/bank/loan/${b.dataset.lnRepay}/repay`, {});
      const ln = myLoans.find((x) => String(x.id) === String(b.dataset.lnRepay));
      toast(`Pinjaman lunas — terbayar ${ln ? fmtBankLocal(ln.currency, r.paidLocal ?? r.paid) : r.paid}.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
};

// Label upah lowongan: ADMIN dibayar bahan mentah, perusahaan bayar dalam
// mata uang daerah (nilai server USD acuan) / bagi hasil.
// Untuk lowongan ADMIN, pakai effectiveQty (jumlah setelah pengali UU upah
// ADMIN yang berlaku) bila ada — sama dengan yang diterima saat shift.
const payLabel = (j) => j.salary_type === 'goods'
  ? `${fmt(j.effectiveQty ?? j.pay_qty)}× ${j.resource} / shift`
  : `${ME.regionCurrency ? fmtLocal(j.salary, ME.regionCurrency) : fmtRp(j.salary)} / shift`;

// Shift dari mana saja (halaman Pekerjaan + dashboard): satu handler yang
// sama — POST /api/jobs/shift lalu segarkan data + halaman. Pesan toast
// memakai note server (sudah berisi info energi + hadiah bila shift
// sebagian); gaji tetap hanya perlu net/pajak.
async function doShift() {
  // v6.0.0 (Squad F): tugas Kronik 'shift' HANYA selesai bila shift PENUH
  // (100 energi) — pemain yang shift dengan energi kurang perlu tahu
  // kenapa tugasnya tidak centang, jadi toast-nya menjelaskan.
  const energyBefore = ME?.citizen?.energy || 0;
  try {
    const r = await post('/api/jobs/shift');
    // Konversi Google Ads (v5.3.0): 'mulai_bermain' tepat sekali, saat
    // shift PERTAMA selesai (server menandai firstShift).
    if (r.firstShift) fireConversionEvent('mulai_bermain');
    const xpNote = r.xpGained ? ` +${r.xpGained} XP${r.doubleXp ? ' (×2 jam ganda!)' : ''}${r.lowLevelXp ? ' (×2 level 1–9!)' : ''}` : '';
    const kronikNote = energyBefore < 100 ? ' Catatan: tugas Kronik "shift" butuh 100 energi penuh — makan roti dulu sebelum shift.' : '';
    // v7.0.46: r.netLocal (bila ada) sudah unit lokal pekerja; r.net/r.tax
    // USD acuan → fmtLocal. r.note server sudah berisi gaji lokal.
    const netTxt = r.netLocal != null ? fmtMoney(r.netLocal, r.netCode) : (ME.regionCurrency ? fmtLocal(r.net, ME.regionCurrency) : fmtRp(r.net));
    const taxTxt = ME.regionCurrency ? fmtLocal(r.tax, ME.regionCurrency) : fmtRp(r.tax);
    toast((r.goods ? `Shift selesai! ${r.note}${xpNote}` : `Shift selesai!${r.note ? ' ' + r.note : ''} Gaji bersih ${netTxt} (pajak ${taxTxt}).${xpNote}`) + kronikNote);
    await refreshMe(); route();
  } catch (e) { toast(e.message); }
}

// Minum sampai penuh dari mana saja (dashboard + halaman Pekerjaan):
// satu handler yang sama dengan tombol MINUM SAMPAI PENUH di Inventaris
// (public/js/inventory-ui.js) — POST /api/inventory/drink sekali, server
// minum sampai energi penuh atau kaleng habis; cooldown 2 menit
// ditegakkan server (v8.0.4). Toast memakai balasan server.
async function drinkToFull() {
  try {
    const r = await post('/api/inventory/drink', {});
    toast(`Energi +${r.gained} (sekarang ${r.energy}/${r.cap}). Sisa kaleng: ${r.remaining}. Minum lagi dalam ${Math.round((r.cooldownMs || 120000) / 60000)} menit.`);
    await refreshMe(); route();
  } catch (e) { toast(e.message); }
}

// ---------- PEKERJAAN ----------
// Urutan lowongan: modul jobs-sort.js (jobsSortQuery/jobsSortHtml/wireJobsSort).
ROUTES.jobs = async () => {
  // Inventaris dimuat paralel (untuk stok kaleng tombol MINUM di bawah):
  // gagal dimuat = dianggap 0 kaleng, tombol tetap tampil nonaktif.
  const [data, inv] = await Promise.all([api('/api/jobs' + (typeof jobsSortQuery === 'function' ? jobsSortQuery() : '')), api('/api/inventory').catch(() => ({ items: [] }))]);
  const drinkQty = (inv.items || []).filter((i) => i.name === 'Minuman Energi').reduce((s, i) => s + (i.qty || 0), 0);
  const myJob = ME.job ? (data.jobs.find((j) => j.id === ME.job.id) || ME.job) : null;
  // Pisahkan lowongan menurut lokasi pemain (28 Nov 2026): yang tampil
  // default HANYA yang ada di wilayah pemain saat ini. Lowongan wilayah
  // lain disembunyikan di balik tombol (bukan daftar panjang semua pabrik)
  // dan TIDAK punya tombol LAMAR — tombolnya mengarah ke detail wilayah
  // (di sana ada tombol travel), jadi tidak ada lagi klik yang berujung
  // error 400 "tidak berada di wilayah ini".
  const myRegionId = ME.citizen.region_id;
  const myRegionName = ME.region?.name || '';
  // Gabungkan lowongan IDENTIK menjadi satu kartu (v5.0.1, laporan
  // Vincent): satu perusahaan yang membuka banyak lowongan dengan judul +
  // gaji + jenis + wilayah + syarat sama (mis. 9 duplikat "Kerja" sisa
  // exploit gaji yang sudah di-clamp $100rb) tampil sebagai kartu-kartu
  // kembar yang membingungkan. Satu grup = satu kartu dengan kursi
  // gabungan; tombol LAMAR memakai lowongan pertama yang masih punya kursi
  // kosong. Tanpa duplikat, pengelompokan ini identitas (1 baris = 1 kartu).
  const groupJobs = (list) => {
    const groups = [];
    const byKey = new Map();
    for (const j of list) {
      const key = [j.company_id ?? '', j.title, j.salary, j.salary_type, j.region_id, j.level_min, j.tier, j.is_admin ? 1 : 0].join('|');
      let g = byKey.get(key);
      if (!g) { g = { job: j, rows: [], seats: 0, workers: 0 }; byKey.set(key, g); groups.push(g); }
      g.rows.push(j);
      g.seats += j.is_admin ? 0 : (j.seats || 0);
      g.workers += j.workers || 0;
    }
    return groups;
  };
  const localJobs = groupJobs(data.jobs.filter((j) => j.region_id === myRegionId));
  const otherJobs = groupJobs(data.jobs.filter((j) => j.region_id !== myRegionId));
  const jobCard = (g, local, idx = 0) => {
    const j = g.job;
    const inGroup = ME.citizen.job_id && g.rows.some((r) => r.id === ME.citizen.job_id);
    const applyRow = g.rows.find((r) => r.is_admin || (r.seats_taken || 0) < (r.seats || 0));
    // v5.7.5: meter keterisian kursi (visual saja — angka tetap dari teks
    // "X/Y kursi" di atasnya); ADMIN tanpa batas kursi jadi tanpa meter.
    const seatPct = j.is_admin || !g.seats ? 0 : Math.min(100, Math.round((g.workers / g.seats) * 100));
    return `
      <div class="card job-card" style="--i:${idx}" data-job-region="${j.region_id}" data-group-size="${g.rows.length}">
        <h4>${esc(j.title)} ${j.is_admin ? '<span class="chip">ADMIN</span>' : ''}${j.kind ? `<span class="chip">⚖️ ${j.kind === 'polisi' ? 'Polisi' : j.kind === 'kpk' ? 'KPK' : 'Petugas Pajak'}</span>` : ''}</h4>
        <p class="muted small">${esc(j.company_name || 'Pemerintah')} · ${esc(j.region_name)} · Level ${j.level_min}+ · ${j.is_admin ? 'Tanpa batas kursi' : `${g.workers}/${g.seats} kursi`}</p>
        ${j.is_admin ? '' : `<div class="seat-bar${seatPct >= 100 ? ' full' : ''}" role="img" aria-label="${g.workers} dari ${g.seats} kursi terisi"><div class="seat-fill" style="width:${seatPct}%"></div></div>`}
        ${g.rows.length > 1 ? `<p class="muted small">📋 ${g.rows.length} lowongan serupa digabung — kursi dijumlahkan.</p>` : ''}
        <p class="small">${esc(j.description || '')}</p>
        <div class="kv"><span class="k">${j.salary_type === 'goods' ? 'Upah (bahan mentah)' : j.salary_type === 'share' ? 'Bagi hasil' : j.salary_type === 'state' ? 'Gaji negara' : 'Gaji tetap'}</span><span class="v gold-text">${payLabel(j)}</span></div>
        ${j.salary_type === 'goods' ? `<p class="muted small">Setara ~${ME.regionCurrency ? fmtLocal(j.salary, ME.regionCurrency) : fmtRp(j.salary)} / shift · jual bahannya di pasar untuk uang.</p>` : ''}
        ${local
          ? inGroup
            ? `<button class="btn-gold btn-sm" disabled>✓ Pekerjaanmu</button>`
            : applyRow
              ? `<button class="btn-gold btn-sm" data-apply="${applyRow.id}">LAMAR</button>`
              : `<button class="btn-gold btn-sm" disabled>Penuh</button>`
          : `<p class="muted small">📍 Di ${esc(j.region_name)} — kamu harus berada di sana untuk melamar.</p>
        <button class="btn-gold btn-sm" data-goto="#/regions/${j.region_id}">✈️ LIHAT WILAYAH</button>`}
      </div>`;
  };
  $('#page').innerHTML = page('KANTOR KETENAGAKERJAAN', 'Lowongan resmi ADMIN tersedia sebagai modal awal. Perusahaan warga juga bisa membuka lowongan.', `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">📋 Lowongan di Wilayahmu</div><div class="stat-num">${fmt(localJobs.length)}</div><div class="stat-sub">di ${esc(myRegionName)} · ${fmt(localJobs.length + otherJobs.length)} di seluruh negeri (lowongan serupa digabung)</div></div>
    <div class="stat-cell"><div class="stat-label">💺 Kursi Kosong</div><div class="stat-num">${fmt(data.stats.seats || 0)}</div><div class="stat-sub">siap diisi</div></div>
    <div class="stat-cell"><div class="stat-label">💰 Nilai Terbaik</div><div class="stat-num gold">${fmt(data.stats.best || 0)}</div><div class="stat-sub">nilai setara / shift</div></div>
    <div class="stat-cell"><div class="stat-label">🧑‍💼 Posisi Saat Ini</div><div class="stat-num" style="font-size:20px">${myJob ? esc(myJob.title) : 'Belum bekerja'}</div><div class="stat-sub">${myJob ? esc(myJob.company_name || 'ADMIN') : 'Lamar lowongan di bawah'}</div></div>
  </div>
  ${myJob ? `<div class="panel"><h3>💼 PEKERJAANMU</h3>
    <div class="kv"><span class="k">${esc(myJob.title)} · ${esc(myJob.company_name || 'ADMIN')}</span><span class="v">${payLabel(myJob)}</span></div>
    <p class="muted small">Satu tekan memakai SEMUA energimu sekaligus — shift demi shift sampai habis (140 energi → shift 100 + shift 40 dalam satu aksi). Hadiah DAN XP sebanding dengan energi yang dipakai (50 energi → ~50% hadiah + 10 XP, 20 XP bila level 1–9; 1 energi pun tetap dapat 1 XP). ${myJob.salary_type === 'goods' ? 'Lowongan ADMIN dibayar bahan mentah, tanpa pajak.' : myJob.salary_type === 'share' ? 'Dibayar dalam bentuk barang (bagi hasil).' : 'Gaji dipotong pajak penghasilan (tarif sesuai UU yang berlaku).'}</p>
    ${doubleXpChip()}
    <div class="row"><button class="btn-gold" id="btn-shift" ${ME.citizen.energy <= 0 ? 'disabled' : ''}>KERJAKAN SEMUA ENERGI (${ME.citizen.energy} ⚡)</button>
    <button class="btn-ghost" id="btn-quit">Berhenti Kerja</button></div>
    <div class="row" style="margin-top:8px"><button class="btn-gold" id="btn-drink-jobs" type="button" ${drinkQty > 0 ? '' : 'disabled'}>MINUM SAMPAI PENUH</button></div>
    ${autoWorkBlock()}</div>` : `<div class="panel"><h3>⚡ MINUM ENERGI</h3>
    <p class="muted small">Kamu belum bekerja — minum dulu sebelum melamar, energimu terisi penuh.</p>
    ${doubleXpChip()}
    <div class="row" style="margin-top:8px"><button class="btn-gold" id="btn-drink-jobs" type="button" ${drinkQty > 0 ? '' : 'disabled'}>MINUM SAMPAI PENUH</button></div></div>`}
  <div class="panel"><h3>📍 DI WILAYAHMU${myRegionName ? ' — ' + esc(myRegionName.toUpperCase()) : ''}</h3>
    ${typeof jobsSortHtml === 'function' ? jobsSortHtml() : ''}
    ${data.adminPayMult && data.adminPayMult !== 1 ? `<p class="muted small">Upah ADMIN saat ini ${Math.round(data.adminPayMult * 100)}% dari upah dasar (UU yang berlaku).</p>` : ''}
    ${localJobs.length ? `<div id="jobs-local-list">${localJobs.map((g, i) => jobCard(g, true, i)).join('')}</div>` : emptyState('💼', 'Belum ada lowongan di wilayahmu', 'Lowongan ADMIN dan perusahaan warga akan muncul di sini.')}
  </div>
  <div class="panel"><h3>🌍 WILAYAH LAIN</h3>
    <p class="muted small">Lowongan di luar wilayahmu — kamu harus bepergian dulu ke wilayah itu sebelum bisa melamar.</p>
    <button class="btn-ghost btn-sm" id="btn-jobs-other" type="button">🌍 Tampilkan lowongan wilayah lain (${fmt(otherJobs.length)})</button>
    <div id="jobs-other-list" hidden>${otherJobs.map((g, i) => jobCard(g, false, i)).join('')}</div>
  </div>`);
  $('#btn-shift')?.addEventListener('click', doShift);
  // v8.0.21: ganti urutan lowongan — muat ulang daftar dari server dengan
  if (typeof wireJobsSort === 'function') wireJobsSort();
  // Tombol MINUM di halaman Pekerjaan (perintah pemilik 3 Des 22:26 WIB):
  // handler sama dengan tombol MINUM SAMPAI PENUH di Inventaris.
  $('#btn-drink-jobs')?.addEventListener('click', drinkToFull);
  $('#btn-autowork')?.addEventListener('click', async () => {
    const aw = ME.autoWork || { active: false };
    try {
      const r = await post('/api/jobs/auto-work', { on: !aw.active, mode: aw.mode || 'normal' });
      toast(r.autoWork?.active ? 'Kerja otomatis aktif 24 jam — shift jalan walau aplikasi ditutup.' : 'Kerja otomatis dimatikan.');
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
  // Pemilih mode kerja otomatis (v6.0.32, mode brutal): klik mode
  // menyalakan kerja otomatis dalam mode itu bila sedang mati, atau
  // mengganti mode bila sedang aktif (jendela 24 jam tidak direset).
  const setAwMode = async (mode) => {
    try {
      const r = await post('/api/jobs/auto-work', { on: true, mode });
      toast(mode === 'brutal' ? 'Mode 🔥 Brutal aktif — runner meminum Minuman Energi dari inventarismu saat energi kurang dari 100.' : 'Mode Normal aktif — runner menunggu regen energi.');
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  $('#btn-aw-normal')?.addEventListener('click', () => setAwMode('normal'));
  $('#btn-aw-brutal')?.addEventListener('click', () => setAwMode('brutal'));
  $('#btn-quit')?.addEventListener('click', async () => {
    try { await post('/api/jobs/quit'); toast('Kamu berhenti bekerja.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-jobs-other')?.addEventListener('click', () => {
    const list = $('#jobs-other-list');
    const show = list.hidden;
    list.hidden = !show;
    $('#btn-jobs-other').textContent = show ? `🔽 Sembunyikan lowongan wilayah lain (${fmt(otherJobs.length)})` : `🌍 Tampilkan lowongan wilayah lain (${fmt(otherJobs.length)})`;
  });
  $$('[data-apply]').forEach((b) => b.onclick = async () => {
    try { await post('/api/jobs/apply', { job_id: Number(b.dataset.apply) }); toast('Lamaran diterima! Kamu resmi bekerja.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- PERUSAHAAN ---------- (v8.0.41: baris lowongan "X/Y kursi")
ROUTES.companies = async () => {
  const data = await api('/api/companies');
  $('#page').innerHTML = page('INDUSTRI', 'Dirikan perusahaan, produksi setiap hari, buka lowongan untuk warga lain.', `
  <div class="panel"><h3>📖 CARA KERJA PERUSAHAAN</h3>
    <p class="small">• <b>Produksi harian:</b> setiap perusahaan menghasilkan produk setiap hari (otomatis saat pergantian hari) dan langsung masuk inventaris pemilik.</p>
    <p class="small">• <b>Karyawan:</b> setiap shift karyawan menambah produk ke inventaris pemilik — 2,5× produksi harian per shift penuh (1 energi = 0,5 barang: Tambang T1 +50 bahan, T2 25, T3 17,5, T4 12,5, T5 10; Pabrik +25, Industri Ringan +20, Industri Berat +7,5). Produk kecil langsung masuk; produk pecahan seperti Drone terakumulasi beberapa shift.</p>
    <p class="small">• <b>Gaji:</b> gaji karyawan <b>DIPOTONG dari uangmu</b> (mata uang daerahmu) tiap shift — bukan dicetak sistem. Gaji maksimal = uang yang sedang kamu pegang; bila uangmu tidak cukup, shift karyawan gagal dan mereka tidak digaji. Gantinya, tiap shift karyawan menambah produk ke inventarismu (bonus shift di atas). Pemilik yang bekerja di perusahaannya sendiri tidak digaji (net nol).</p>
    <p class="small">• <b>Bahan baku:</b> semua perusahaan (kecuali Pabrik Sumber Daya) butuh bahan baku dari <b>STOK perusahaan</b> — pemilik mengisi stok dulu lewat ISI BAHAN di kartu perusahaannya (bahan pindah dari inventaris ke stok). Tingkat 1: Pabrik 2× Besi Mentah per Bahan Bangunan, 2× Kapas Mentah per Pakaian; Industri Ringan 1× Gandum Mentah per Makanan; Industri Berat 1× Besi Mentah + 1× Minyak Mentah per Drone — resep naik × tingkat perusahaan (lihat bullet Tingkat perusahaan). Produksi maupun bonus shift berhenti bila stok habis (pemilik &amp; pekerja diberi tahu).</p>
    <p class="small">• <b>Tingkat perusahaan (v6.0.24):</b> perusahaan punya tingkat 1–5. Perusahaan tingkat L menghasilkan barang tingkat L (contoh: Pabrik T3 + Besi Mentah T3 → Bahan Bangunan T3; bahan tingkat lain tidak bisa dipakai). Makin tinggi tingkat, makin BANYAK bahan yang dibutuhkan per unit (Pabrik: 2× tingkat Besi Mentah — T3 butuh 6×; Industri Ringan: 1× tingkat Gandum; Industri Berat: 1× tingkat Besi + Minyak) — dan Tambang tingkat tinggi menghasilkan makin SEDIKIT bahan mentah per hari (T1: 20×, T2: 10×, T3: 7×, T4: 5×, T5: 4×) karena makin langka. Naik tingkat dari kartu PERUSAHAANKU — 50 emas + 10× Besi Mentah + 10× Kayu + 10× Batu Bara + 10× Bahan Bangunan (tingkat 1) per tingkat — atau langsung dirikan di tingkat 1–5 dari form di bawah (harga emas +50 per tingkat, bahan 10× per tingkat). Mendirikan perusahaan juga butuh bahan konstruksi dari inventarismu (tingkat 1). Makanan T3 memberi 30 energi, Senjata/Drone tingkat tinggi lebih kuat di perang (damage +15% per tingkat), dan harga acuan barang = harga T1 × tingkat. Pabrik juga bisa memilih produk: Bahan Bangunan, Senjata, Minuman Energi (dari Gandum Mentah), Kapal, Elektronik, atau Pakaian (dari Kapas Mentah). <b>Pilih tingkat produksi (v7.0.50):</b> pemilik perusahaan tingkat L bisa memilih produksi di tingkat 1–L dari kartu PERUSAHAANKU (gratis, berlaku mulai besok) — mis. Tambang T3 boleh menambang 20× Besi Mentah T1/hari ketimbang 7× T3, atau Pabrik T3 boleh memakai resep T1 (2× Besi T1 per unit) ketimbang T3 (6× Besi T3). Bila tidak dipilih, produksi mengikuti tingkat perusahaan.</p>    <p class="small">• <b>Milikmu:</b> pemilik bisa mengubah nama, tentang, dan bahan yang diproduksi, serta memasang foto perusahaan. Pemilik juga bisa <b>menghapus</b> perusahaannya (tombol HAPUS di kartu PERUSAHAANKU) — karyawan dilepas dan diberi tahu, stok bahan kembali ke inventarismu, biaya pendirian tidak kembali. Perusahaan tingkat 2+ bisa <b>go public</b> di <a href="#/shares">Bursa Saham</a> — sahamnya dibeli pemain lain dan pemegang saham menerima dividen harian dari nilai produksi.</p>
  </div>
  <div class="panel"><h3>➕ DIRIKAN PERUSAHAAN</h3>
    <div class="grid2">
      ${data.types.map((t) => `
        <div class="card ${''}">
          <h4>${esc(t.name)}</h4>
          <p class="muted small">${esc(t.desc)}</p>
          <p class="muted small">${esc(t.input_text || '')}</p>
          <p class="price-big gold-text">${fmt(t.cost)} <small style="font-size:14px">emas</small></p>
          <p class="muted small">Di wilayahmu saat ini: ${esc(ME.region?.name || '')}</p>
          <button class="btn-gold btn-sm" data-found="${t.type}">DIRIKAN</button>
        </div>`).join('')}
    </div>
    <div id="found-form"></div>
  </div>
  <div class="panel"><h3>🏭 PERUSAHAANKU</h3>
    ${data.mine.length ? data.mine.map((c) => `
      <div class="card">
      ${c.photo ? `<img src="${esc(c.photo)}" class="company-photo" alt="Foto ${esc(c.name)}">` : ''}
      <h4>${esc(c.name)}</h4>
      <p class="muted small">${esc(c.type)} · TINGKAT ${c.level || 1} · ${esc(c.region_name)} · ${c.employees} karyawan${c.product_label ? ' · Produksi: ' + esc(c.product_label) : (c.resource ? ' · Produksi: ' + esc(c.resource) : '')}</p>
      ${c.about ? `<p class="small">${esc(c.about)}</p>` : ''}
      <p class="muted small">🎁 Bonus shift: ${esc(c.bonus_text || '')} · Total dari karyawan: ${fmt(c.bonus_given || 0)} unit</p>
      <p class="muted small">🧱 ${esc(c.input_text || '')}</p>
      <div class="row"><label class="small" style="flex:1">🎚️ TIER PRODUKSI: <select id="prod-tier-${c.id}" style="max-width:230px">
        <option value="" ${c.production_tier == null ? 'selected' : ''}>Ikuti tingkat perusahaan (T${c.level || 1})</option>
        ${[1, 2, 3, 4, 5].filter((n) => n <= (c.level || 1)).map((n) => `<option value="${n}" ${c.production_tier === n ? 'selected' : ''}>Produksi T${n}</option>`).join('')}
      </select></label><button class="btn-gold btn-sm" data-prodtier="${c.id}">SIMPAN</button></div>
      <p class="muted small">Saat ini memproduksi ${esc(c.product_label || c.product || '')} (T${c.production_tier_effective || c.level || 1}). Ganti gratis, berlaku mulai besok — Tambang T1 menghasilkan 20 bahan/hari, T3 cuma 7 (tapi tiap unit T3 lebih berharga); Pabrik/Ringan/Berat jumlahnya tetap, resepnya yang berubah.</p>
      <p class="muted small">📦 Stok bahan: ${c.stock?.length ? c.stock.map((s) => `${fmt(s.qty)}× ${esc(s.commodity)}${s.tier > 1 ? ' T' + s.tier : ''}`).join(', ') : 'KOSONG — isi dulu supaya produksi &amp; bonus shift jalan.'}</p>
      ${c.inputs?.length ? `<div class="row"><select id="stock-commodity-${c.id}">${c.inputs.map((i) => `<option>${esc(i)}</option>`).join('')}</select><select id="stock-tier-${c.id}" style="max-width:70px">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === (c.production_tier_effective || c.level || 1) ? 'selected' : ''}>T${n}</option>`).join('')}</select><input placeholder="Jumlah" type="number" min="1" value="10" id="stock-qty-${c.id}" style="max-width:100px"><button class="btn-gold btn-sm" data-stockco="${c.id}">📦 ISI BAHAN</button></div>
      <p class="muted small">Bahan diambil dari inventarismu ke stok perusahaan. Isi bahan SETINGKAT produksi (T${c.production_tier_effective || c.level || 1}) supaya bisa dipakai produksi.</p>` : ''}
      ${c.jobs?.length ? `<div style="margin-top:8px"><p class="muted small">💼 Lowonganmu (edit upah — maks ${fmtMoney(ME.citizen?.usd || 0, ME.regionCurrency?.code)}, sesuai uangmu sekarang):</p>${c.jobs.map((j) => `
        <div class="row"><span class="small" style="flex:1">${esc(j.title)} · ${fmt(j.workers || 0)}/${fmt(j.seats || 0)} kursi · sekarang ${ME.regionCurrency ? fmtLocal(j.salary, ME.regionCurrency) : fmtRp(j.salary)}</span>
        <input placeholder="Upah baru (${ME.regionCurrency?.code || 'Rp'})" type="number" min="1" id="wage-${j.id}" style="max-width:130px">
        <button class="btn-gold btn-sm" data-wagejob="${j.id}">SIMPAN UPAH</button></div>
        <p class="small" id="wage-err-${j.id}" hidden style="color:#ff7a7a"></p>`).join('')}</div>` : ''}
      <div class="row"><input placeholder="Judul lowongan baru" id="job-title-${c.id}"><input placeholder="Gaji (${ME.regionCurrency?.code || 'Rp'})" type="number" id="job-salary-${c.id}" style="max-width:120px">
      <button class="btn-gold btn-sm" data-newjob="${c.id}">BUKA LOWONGAN</button></div>
      <p class="muted small">Gaji maksimal ${fmtMoney(ME.citizen?.usd || 0, ME.regionCurrency?.code)} — sesuai uang yang sedang kamu pegang.</p>
      <div class="row" style="margin-top:8px"><button class="btn-gold btn-sm" data-editco="${c.id}">✏️ EDIT</button>
      ${c.upgrade_cost != null ? `<button class="btn-gold btn-sm" data-upgradeco="${c.id}">⬆️ NAIK TINGKAT (${fmt(c.upgrade_cost)} emas + 10× bahan)</button>` : '<span class="muted small">★ TINGKAT MAKS (5)</span>'}
      <button class="btn-gold btn-sm" data-photoco="${c.id}">📷 PASANG FOTO</button>
      <button class="btn-gold btn-sm" data-delco="${c.id}">🗑️ HAPUS</button>
      <input type="file" accept="image/*" id="co-photo-${c.id}" hidden></div>
      ${c.upgrade_cost != null ? `<p class="muted small">Naik tingkat butuh juga ${(c.upgrade_materials || [{ name: 'Besi Mentah', qty: 10 }, { name: 'Kayu', qty: 10 }, { name: 'Batu Bara', qty: 10 }, { name: 'Bahan Bangunan', qty: 10 }]).map((m) => `${m.qty}× ${m.name}`).join(' + ')} (tingkat 1, dari inventaris).</p>` : ''}
      <div id="co-edit-${c.id}"></div></div>`).join('')
      : '<p class="muted">Kamu belum punya perusahaan.</p>'}
  </div>
  <div class="panel"><h3>🌍 SEMUA PERUSAHAAN</h3>
    ${data.companies.length ? data.companies.map((c) => `
      <div class="kv"><span class="k">${c.photo_sm ? `<img src="${esc(c.photo_sm)}" class="company-photo-sm" alt="">` : ''}${esc(c.name)}<br><small class="muted">${esc(c.owner_name)} · ${esc(c.region_name)} · ${c.employees} karyawan${c.product_label ? ' · Produksi: ' + esc(c.product_label) : ''}${(c.open_jobs || 0) > 0 ? ` · 💼 ${c.open_jobs} lowongan` : ''}</small></span>
      <span class="v">${esc(c.type)} · T${c.level || 1}</span></div>`).join('')
      : '<p class="muted">Belum ada perusahaan. Jadilah yang pertama!</p>'}
  </div>`);
  $$('[data-found]').forEach((b) => b.onclick = () => {
    const t = data.types.find((x) => x.type === b.dataset.found);
    // v6.0.31: pilih tingkat awal 1–5 saat pendirian — harga per tingkat
    // dari server (founding_costs) atau dihitung: biaya + 50×(n–1).
    // Bahan konstruksi per tingkat dari server (build_materials +
    // build_material_per_level) atau default lima bahan 10× per tingkat.
    const foundingCosts = (t.founding_costs && t.founding_costs.length === 5 ? t.founding_costs : [1, 2, 3, 4, 5].map((n) => t.cost + 50 * (n - 1)));
    const buildMats = (data.build_materials || ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik']);
    const buildPer = data.build_material_per_level || 10;
    // v6.0.43 (bug #37 — DAMIANEL: tombol DIRIKAN "tidak merespons"
    // padahal emas cukup): stok bahan pemain dibaca dari inventaris dan
    // ditampilkan per bahan, supaya syarat bahan konstruksi konkret
    // SEBELUM klik — bukan cuma angka kebutuhan. myStock null = gagal
    // baca inventaris → tampilkan kebutuhan saja (tanpa stok).
    let myStock = null;
    let myStockHi = null; // stok tingkat 2+ per bahan — hanya untuk penjelasan (pendirian tetap butuh T1)
    const matsHtml = (n) => `Butuh juga: ${buildMats.map((m) => {
      const need = buildPer * n;
      const have = myStock ? (myStock[m] || 0) : null;
      const hi = myStockHi ? (myStockHi[m] || 0) : 0;
      const ok = have === null || have >= need;
      // v7.0.52 (fix #84): bila T1 kurang tapi pemain punya tingkat atas,
      // sebutkan eksplisit — sebelumnya "punya 0" tampak seperti bug
      // (kasus xiaofang: Batu Bara T2 ×4 terhitung 0) padahal pendirian
      // memang butuh T1 — substitusi TIDAK berlaku untuk biaya dirikan/
      // naik tingkat (aturan v7.0.16).
      const hiNote = (!ok && hi > 0) ? ` — ada ${hi}× tingkat atas, tapi pendirian butuh T1` : '';
      return `<span style="${ok ? '' : 'color:#ff7a7a;font-weight:700'}">${need}× ${m}${have === null ? '' : ` (punya ${have})`}${hiNote}</span>`;
    }).join(' + ')} (tingkat 1, dari inventaris)`;
    const warnHtml = (n) => {
      if (!myStock) return '';
      const missing = buildMats.filter((m) => (myStock[m] || 0) < buildPer * n);
      return missing.length
        ? `⚠️ Bahan belum cukup: ${missing.map((m) => `${m} kurang ${buildPer * n - (myStock[m] || 0)}`).join(', ')} — dapatkan dari kerja ADMIN atau beli di Pasar.`
        : '✅ Bahan konstruksi cukup.';
    };
    const renderMats = (n) => {
      const mEl = $('#f-mats'); if (mEl) mEl.innerHTML = matsHtml(n);
      const wEl = $('#f-warn'); if (wEl) wEl.textContent = warnHtml(n);
    };
    $('#found-form').innerHTML = `
      <div class="card selected" style="margin-top:12px"><h4>${esc(t.name)}</h4>
      <p class="price-big gold-text" id="f-price">${fmt(foundingCosts[0])} <small style="font-size:14px">emas</small></p>
      <p class="muted small" id="f-mats">${matsHtml(1)}</p>
      <p class="small" id="f-warn"></p>
      <label>TINGKAT AWAL<select id="f-level">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">Tingkat ${n} — ${fmt(foundingCosts[n - 1])} emas</option>`).join('')}</select></label>
      <p class="muted small">Tingkat tinggi langsung menghasilkan barang tingkat tinggi sejak hari pertama. Harga emas = biaya pendirian + 50 per tingkat — sama dengan dirikan T1 lalu naik tingkat bertahap (50 emas + bahan per tingkat).</p>
      <label>NAMA (OPSIONAL)<input id="f-name" placeholder="${esc(t.name)} ${esc(ME.citizen.username)}"></label>
      ${t.type === 'resource' ? `<label>APA YANG DIBUAT<select id="f-resource">${data.resources.map((r) => `<option>${r}</option>`).join('')}</select></label>` : ''}
      ${t.type === 'factory' && t.factory_products ? `<label>PRODUK<select id="f-resource">${t.factory_products.map((r) => `<option>${r}</option>`).join('')}</select></label>` : ''}
      <label>TENTANG (OPSIONAL)<input id="f-about" placeholder="Ceritakan perusahaanmu..."></label>
      <p class="small" id="f-error" hidden style="color:#ff7a7a"></p>
      <button class="btn-gold" id="f-submit">DIRIKAN BARU</button></div>`;
    // v6.0.43 (bug #37): form dirender di bawah 4 kartu — di HP (grid 1
    // kolom) form jatuh jauh di bawah lipatan dan layar tampak tidak
    // berubah sama sekali saat DIRIKAN diklik. Gulung ke form supaya
    // pemain langsung melihatnya — lewat helper v7.0.1 supaya smooth
    // hanya bila pengguna tidak minta reduced-motion (helper sudah
    // menjaga elemen null + jsdom).
    scrollIntoViewSmooth(document.querySelector('#found-form'), { block: 'start' });
    // Stok bahan dimuat sesudah form tampil (form tetap langsung terbuka
    // walau inventaris lambat/gagal dimuat).
    api('/api/inventory').then((inv) => {
      myStock = {}; myStockHi = {};
      for (const it of inv.items || []) {
        if (Number(it.tier) === 1) myStock[it.name] = (myStock[it.name] || 0) + (it.qty || 0);
        else if (Number(it.tier) > 1) myStockHi[it.name] = (myStockHi[it.name] || 0) + (it.qty || 0);
      }
      renderMats(Number($('#f-level')?.value) || 1);
    }).catch(() => { /* tetap tampilkan kebutuhan tanpa stok */ });
    $('#f-level').onchange = () => { const n = Number($('#f-level').value) || 1; $('#f-price').innerHTML = `${fmt(foundingCosts[n - 1])} <small style="font-size:14px">emas</small>`; renderMats(n); };
    $('#f-submit').onclick = async () => {
      const errEl = $('#f-error'); if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
      try {
        await post('/api/companies', { type: t.type, name: $('#f-name').value.trim() || undefined, about: $('#f-about').value.trim(), resource: $('#f-resource')?.value, level: Number($('#f-level').value) || 1 });
        toast('Perusahaan didirikan! Produksi dimulai besok.');
        await refreshMe(); route();
      } catch (e) {
        // v6.0.43 (bug #37): alasan penolakan tidak boleh cuma toast 3,5
        // detik — tampilkan juga MENETAP di dalam form.
        toast(e.message);
        if (errEl) { errEl.textContent = e.message || 'Terjadi kesalahan.'; errEl.hidden = false; }
      }
    };
  });
  $$('[data-newjob]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.newjob;
    try {
      await post(`/api/companies/${id}/job`, { title: $('#job-title-' + id).value.trim(), salary: Number($('#job-salary-' + id).value), salary_type: 'fixed', seats: 4 }); // v7.0.46: gaji diketik dalam unit lokal — dikirim apa adanya.
      toast('Lowongan dibuka.');
      route();
    } catch (e) { toast(e.message); }
  });
  // Isi stok bahan perusahaan (v4.6.0): hanya pemilik — tombol hanya
  // dirender di kartu PERUSAHAANKU sendiri, server memverifikasi (403).
  $$('[data-stockco]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.stockco;
    try {
      const r = await post(`/api/companies/${id}/stock`, { commodity: $('#stock-commodity-' + id).value, tier: Number($('#stock-tier-' + id)?.value) || 1, qty: Number($('#stock-qty-' + id).value) });
      toast(`Stok diisi: ${r.stock.map((s) => `${fmt(s.qty)}× ${s.commodity}${s.tier > 1 ? ' T' + s.tier : ''}`).join(', ')}.`);
      route();
    } catch (e) { toast(e.message); }
  });
  // Naik tingkat perusahaan (v6.0.24): hanya pemilik — tombol hanya
  // dirender di kartu PERUSAHAANKU sendiri, server memverifikasi (403).
  $$('[data-upgradeco]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.upgradeco;
    try {
      const r = await post(`/api/companies/${id}/upgrade`, {});
      toast(`Perusahaan naik ke tingkat ${r.level}! Kini memproduksi ${r.product_label}.`);
      route();
    } catch (e) { toast(e.message); }
  });
  // Pilih tingkat produksi perusahaan (v7.0.50): hanya pemilik — select
  // hanya dirender di kartu PERUSAHAANKU sendiri, server memverifikasi
  // (403). Pilihan kosong = ikuti tingkat perusahaan (perilaku lama).
  $$('[data-prodtier]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.prodtier;
    const sel = $('#prod-tier-' + id);
    const tier = sel ? sel.value : '';
    try {
      const r = await post(`/api/companies/${id}/production-tier`, { tier: tier === '' ? null : Number(tier) });
      toast(r.production_tier == null ? `Tingkat produksi mengikuti tingkat perusahaan (T${r.production_tier_effective}) — berlaku mulai besok.` : `Tingkat produksi diubah ke T${r.production_tier_effective} — kini memproduksi ${r.product_label} (berlaku mulai besok).`);
      route();
    } catch (e) { toast(e.message); }
  });
  // Edit upah lowongan perusahaan (v4.6.0): hanya pemilik perusahaan —
  // server memverifikasi (403 bila bukan pemilik / lowongan ADMIN).
  $$('[data-wagejob]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.wagejob;
    const rp = Number($('#wage-' + id).value);
    const errEl = $('#wage-err-' + id);
    // v7.0.56 (fix #85): penolakan server (upah melebihi saldo / duplikat)
    // JANGAN hanya toast 3,5 detik — tampilkan juga pesan persisten di
    // baris lowongan, supaya pemain tahu KENAPA upahnya tidak berubah
    // (bukan "tidak ke update" misterius), dan bisa memperbaikinya.
    if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    if (!rp || rp <= 0) { const m = 'Isi upah baru (mata uang daerahmu) dulu.'; toast(m); if (errEl) { errEl.textContent = m; errEl.hidden = false; } return; }
    try {
      await api(`/api/jobs/${id}`, { method: 'PATCH', body: { salary: rp } }); // v7.0.46: upah dalam unit lokal — dikirim apa adanya.
      toast('Upah diperbarui.');
      route();
    } catch (e) { toast(e.message); if (errEl) { errEl.textContent = e.message || 'Gagal memperbarui upah.'; errEl.hidden = false; } }
  });
  // Edit perusahaan (v2.4.0): hanya pemilik — tombol hanya dirender di
  // kartu PERUSAHAANKU sendiri, server tetap memverifikasi (403).
  $$('[data-editco]').forEach((b) => b.onclick = () => {
    const c = data.mine.find((x) => x.id === Number(b.dataset.editco));
    if (!c) return;
    $('#co-edit-' + c.id).innerHTML = `
      <div class="card selected" style="margin-top:12px"><h4>✏️ EDIT ${esc(c.name)}</h4>
      <label>NAMA<input id="co-name-${c.id}" value="${esc(c.name)}" maxlength="60"></label>
      <label>TENTANG<input id="co-about-${c.id}" value="${esc(c.about || '')}" maxlength="200"></label>
      ${c.type === 'resource' ? `<label>APA YANG DIBUAT<select id="co-resource-${c.id}">${data.resources.map((r) => `<option ${r === c.resource ? 'selected' : ''}>${r}</option>`).join('')}</select></label>` : ''}
      ${c.type === 'factory' ? `<label>PRODUK<select id="co-resource-${c.id}">${(data.types.find((x) => x.type === 'factory')?.factory_products || ['Bahan Bangunan', 'Senjata', 'Minuman Energi', 'Kapal', 'Elektronik', 'Pakaian']).map((r) => `<option ${r === c.product ? 'selected' : ''}>${r}</option>`).join('')}</select></label>` : ''}
      <button class="btn-gold" id="co-save-${c.id}">SIMPAN PERUBAHAN</button></div>`;
    $('#co-save-' + c.id).onclick = async () => {
      try {
        await api(`/api/companies/${c.id}`, { method: 'PATCH', body: { name: $('#co-name-' + c.id).value.trim(), about: $('#co-about-' + c.id).value.trim(), resource: $('#co-resource-' + c.id)?.value } });
        toast('Perusahaan diperbarui.');
        await refreshMe(); route();
      } catch (e) { toast(e.message); }
    };
  });
  // Foto perusahaan (v2.4.0): pola yang sama seperti sampul artikel —
  // processCoverFile (1200×630, maks 500 KB) lalu POST data URL.
  $$('[data-photoco]').forEach((b) => b.onclick = () => $('#co-photo-' + b.dataset.photoco).click());
  $$('[id^="co-photo-"]').forEach((inp) => inp.addEventListener('change', async () => {
    const id = inp.id.replace('co-photo-', '');
    const processed = await processCoverFile(inp.files[0]);
    if (!processed || processed.error) { toast(imageErrorMessage(processed?.error, processed?.sizeKb)); inp.value = ''; return; }
    try {
      await post(`/api/companies/${id}/photo`, { photo: processed.cover, photo_sm: processed.coverSm });
      toast('Foto perusahaan dipasang.');
      route();
    } catch (e) { toast(e.message); inp.value = ''; }
  }));
  // Hapus perusahaan (v7.0.4): HANYA pemilik (tombol hanya ada di kartu
  // PERUSAHAANKU). Konfirmasi eksplisit: nama + jumlah karyawan + stok
  // yang kembali + biaya tidak kembali — tidak bisa dibatalkan.
  $$('[data-delco]').forEach((b) => b.onclick = async () => {
    const id = Number(b.dataset.delco);
    const card = data.mine.find((x) => x.id === id);
    if (!card) return;
    const stockTxt = card.stock?.length ? card.stock.map((s) => `${fmt(s.qty)}× ${s.commodity}${s.tier > 1 ? ' T' + s.tier : ''}`).join(', ') : 'tidak ada';
    if (!confirm(`HAPUS perusahaan "${card.name}"?\n\n• ${card.employees} karyawan akan kehilangan pekerjaan (mereka diberi tahu).\n• Stok bahan kembali ke inventarismu: ${stockTxt}.\n• Lowongan perusahaan ini ikut terhapus.\n• Biaya pendirian TIDAK dikembalikan.\n\nTindakan ini tidak bisa dibatalkan.`)) return;
    try {
      const r = await post(`/api/companies/${id}/delete`, {});
      toast(`Perusahaan "${card.name}" dihapus.${r.employees ? ` ${r.employees} karyawan dilepas.` : ''} Stok bahan kembali ke inventaris.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
};

// ---------- PETA & WILAYAH ----------
// ---------- PETA BESAR (v2.5.0) ----------
// Bentuk wilayah yang disederhanakan (garis bujur, lintang) — cukup untuk
// dikenali sebagai Indonesia: Sumatra diagonal, Jawa memanjang, Kalimantan
// besar, Sulawesi, Papua. Diproyeksikan equirectangular ke viewBox SVG
// 1000×360 (lon 94–142, lat 6 s.d. −11).
const MAP_PROJ = { lonMin: 94, lonMax: 142, latMax: 6, latMin: -11, w: 1000, h: 360 };
const mapX = (lon) => ((lon - MAP_PROJ.lonMin) / (MAP_PROJ.lonMax - MAP_PROJ.lonMin)) * MAP_PROJ.w;
const mapY = (lat) => ((MAP_PROJ.latMax - lat) / (MAP_PROJ.latMax - MAP_PROJ.latMin)) * MAP_PROJ.h;
// Bentuk wilayah dari Natural Earth 50m admin_1 (domain publik).
// 33 provinsi digabung ke 17 wilayah game (skrip: scripts/ne2map.py); koordinat 1 desimal.
const MAP_SHAPES = {
  'Kepulauan Riau': { poly: [[104.8,-0.1],[104.9,-0.2],[105.0,-0.3],[104.9,-0.3],[104.7,-0.2],[104.6,-0.2],[104.5,-0.2],[104.4,-0.2],[104.5,-0.1],[104.5,0.0],[104.6,-0.0],[104.7,-0.1],[104.8,-0.2]], extras: [[[108.4,4.0],[108.4,3.9],[108.4,3.8],[108.3,3.7],[108.2,3.7],[108.1,3.7],[108.2,3.8],[108.1,3.9],[108.0,3.9],[108.0,4.0],[108.2,4.2],[108.3,4.2]],[[105.7,3.0],[105.8,3.0],[105.8,2.9],[105.7,2.9],[105.7,3.0],[105.7,3.1]],[[104.5,0.2],[104.7,0.1],[104.7,0.0],[104.7,0.1],[104.6,0.1]],[[104.0,1.2],[104.1,1.1],[104.1,1.2],[104.1,1.1],[104.1,1.0],[104.0,1.0],[103.9,1.0],[103.9,1.1],[104.0,1.1]],[[103.4,0.9],[103.4,0.8],[103.5,0.8],[103.5,0.7],[103.4,0.7],[103.3,0.8]],[[106.2,3.1],[106.2,3.2],[106.3,3.2],[106.3,3.1]],[[108.8,2.9],[108.9,3.0],[108.9,2.9]],[[104.4,-0.4],[104.5,-0.3],[104.6,-0.4],[104.6,-0.5],[104.5,-0.5],[104.5,-0.6],[104.4,-0.6],[104.4,-0.7],[104.3,-0.5],[104.3,-0.4]],[[103.4,1.1],[103.4,1.0],[103.3,1.1]],[[104.2,0.9],[104.2,0.8],[104.1,0.9]],[[103.8,0.9],[103.8,0.8],[103.7,0.8],[103.7,0.9]]] },
  'Jakarta': { poly: [[106.7,-6.1],[106.8,-6.1],[106.9,-6.1],[107.0,-6.0],[107.0,-6.2],[106.9,-6.4],[106.8,-6.3],[106.7,-6.2]] },
  'Jawa Barat': { poly: [[107.0,-6.0],[107.0,-5.9],[107.2,-6.0],[107.3,-6.0],[107.4,-6.0],[107.5,-6.1],[107.6,-6.2],[107.7,-6.2],[107.8,-6.2],[107.9,-6.2],[108.0,-6.3],[108.1,-6.3],[108.2,-6.3],[108.3,-6.3],[108.4,-6.4],[108.5,-6.5],[108.6,-6.7],[108.7,-6.8],[108.8,-6.8],[108.9,-6.8],[108.8,-6.9],[108.8,-7.1],[108.7,-7.1],[108.6,-7.1],[108.5,-7.3],[108.7,-7.4],[108.7,-7.5],[108.7,-7.6],[108.8,-7.7],[108.7,-7.7],[108.6,-7.7],[108.5,-7.7],[108.5,-7.8],[108.3,-7.8],[108.2,-7.8],[107.9,-7.7],[107.8,-7.7],[107.7,-7.6],[107.6,-7.6],[107.5,-7.5],[107.3,-7.5],[107.1,-7.4],[106.6,-7.4],[106.5,-7.4],[106.4,-7.3],[106.4,-7.2],[106.5,-7.1],[106.4,-7.0],[106.5,-6.8],[106.4,-6.7],[106.4,-6.5],[106.4,-6.4],[106.6,-6.4],[106.7,-6.4],[106.8,-6.3],[106.9,-6.4],[107.0,-6.2]], extras: [[[106.4,-7.0],[106.2,-6.9],[105.9,-6.9],[105.8,-6.8],[105.7,-6.8],[105.6,-6.9],[105.5,-6.9],[105.4,-6.8],[105.3,-6.8],[105.2,-6.8],[105.3,-6.7],[105.4,-6.7],[105.4,-6.8],[105.5,-6.8],[105.6,-6.7],[105.6,-6.6],[105.7,-6.5],[105.8,-6.5],[105.9,-6.1],[105.9,-6.0],[106.0,-5.9],[106.1,-5.9],[106.2,-6.0],[106.3,-6.0],[106.5,-6.0],[106.6,-6.0],[106.7,-6.0],[106.7,-6.1],[106.7,-6.2],[106.8,-6.3],[106.7,-6.4],[106.6,-6.4],[106.4,-6.4],[106.4,-6.5],[106.4,-6.7],[106.5,-6.8]],[[105.1,-6.6],[105.2,-6.5],[105.3,-6.5],[105.3,-6.6],[105.2,-6.7]]] },
  'Jawa Tengah': { poly: [[110.8,-8.2],[110.6,-8.1],[110.0,-7.9],[110.1,-7.8],[110.1,-7.7],[110.3,-7.7],[110.4,-7.6],[110.5,-7.8],[110.6,-7.8],[110.8,-7.8],[110.8,-7.9],[110.8,-8.1]], extras: [[[110.9,-8.2],[110.8,-8.2],[110.8,-8.1],[110.8,-7.9],[110.8,-7.8],[110.6,-7.8],[110.5,-7.8],[110.4,-7.6],[110.3,-7.7],[110.1,-7.7],[110.1,-7.8],[110.0,-7.9],[109.9,-7.8],[109.3,-7.7],[109.2,-7.7],[109.0,-7.7],[108.9,-7.7],[108.8,-7.7],[108.7,-7.6],[108.7,-7.5],[108.7,-7.4],[108.5,-7.3],[108.6,-7.1],[108.7,-7.1],[108.8,-7.1],[108.8,-6.9],[108.9,-6.8],[109.0,-6.8],[109.3,-6.9],[109.4,-6.9],[109.5,-6.8],[109.6,-6.8],[109.8,-6.9],[109.9,-6.9],[110.1,-6.9],[110.2,-6.9],[110.3,-6.9],[110.4,-6.9],[110.5,-6.9],[110.6,-6.8],[110.6,-6.7],[110.7,-6.6],[110.7,-6.5],[110.8,-6.4],[111.0,-6.4],[111.0,-6.5],[111.2,-6.7],[111.3,-6.7],[111.4,-6.7],[111.5,-6.7],[111.5,-6.6],[111.6,-6.7],[111.7,-6.7],[111.6,-6.8],[111.6,-7.0],[111.6,-7.2],[111.5,-7.3],[111.4,-7.3],[111.2,-7.3],[111.2,-7.5],[111.2,-7.6],[111.2,-7.7],[111.3,-7.7],[111.3,-7.8],[111.2,-7.9],[111.1,-8.0],[111.0,-8.1]]] },
  'Jawa Timur': { poly: [[111.7,-6.7],[111.7,-6.8],[112.0,-6.8],[112.1,-6.9],[112.3,-6.9],[112.4,-6.9],[112.5,-6.9],[112.6,-7.1],[112.6,-7.2],[112.8,-7.3],[112.8,-7.4],[112.8,-7.6],[113.0,-7.7],[113.2,-7.7],[113.5,-7.7],[113.7,-7.7],[113.9,-7.7],[114.0,-7.6],[114.1,-7.6],[114.4,-7.8],[114.4,-7.9],[114.4,-8.0],[114.4,-8.3],[114.4,-8.4],[114.4,-8.6],[114.5,-8.6],[114.6,-8.7],[114.6,-8.8],[114.5,-8.7],[114.4,-8.7],[114.3,-8.6],[114.2,-8.6],[113.9,-8.6],[113.7,-8.5],[113.3,-8.3],[113.1,-8.3],[113.0,-8.3],[112.9,-8.4],[112.8,-8.4],[112.7,-8.4],[112.6,-8.4],[112.4,-8.4],[112.1,-8.3],[111.5,-8.3],[111.3,-8.3],[111.1,-8.2],[110.9,-8.2],[111.0,-8.1],[111.1,-8.0],[111.2,-7.9],[111.3,-7.8],[111.3,-7.7],[111.2,-7.7],[111.2,-7.6],[111.2,-7.5],[111.2,-7.3],[111.4,-7.3],[111.5,-7.3],[111.6,-7.2],[111.6,-7.0],[111.6,-6.8]], extras: [[[114.3,-7.1],[114.4,-7.1],[114.4,-7.2],[114.3,-7.2]],[[113.1,-6.9],[114.0,-6.9],[114.1,-7.0],[113.9,-7.0],[113.8,-7.1],[113.7,-7.1],[113.5,-7.2],[113.2,-7.2],[113.1,-7.2],[113.0,-7.2],[112.8,-7.1],[112.7,-7.1],[112.8,-7.0],[112.9,-6.9]],[[112.6,-5.8],[112.6,-5.7],[112.7,-5.7],[112.7,-5.8]]] },
  'Sumatera Utara': { poly: [[99.2,0.3],[99.2,0.4],[99.1,0.5],[99.1,0.7],[98.9,1.0],[98.8,1.5],[98.7,1.7],[98.6,1.9],[98.1,2.2],[98.1,2.3],[98.1,2.4],[98.0,2.6],[98.1,2.7],[98.1,2.8],[97.9,2.9],[97.9,3.1],[97.9,3.3],[98.0,3.3],[97.9,3.4],[97.9,3.5],[97.8,3.6],[97.8,3.7],[97.9,3.8],[97.9,3.9],[98.0,4.0],[98.1,4.2],[98.2,4.3],[98.3,4.3],[98.2,4.2],[98.3,4.1],[98.5,4.0],[98.7,3.9],[98.7,3.8],[98.8,3.8],[98.9,3.7],[99.2,3.6],[99.5,3.3],[99.7,3.2],[99.9,3.0],[100.0,2.9],[100.0,2.8],[100.1,2.6],[100.3,2.5],[100.3,2.4],[100.3,2.2],[100.3,2.0],[100.3,1.9],[100.4,1.8],[100.4,1.7],[100.4,1.6],[100.4,1.5],[100.1,1.4],[100.1,1.3],[100.1,1.2],[100.2,1.1],[100.2,0.9],[100.2,0.8],[99.8,0.9],[99.7,0.8],[99.8,0.8],[99.8,0.7],[99.9,0.6],[99.9,0.5],[99.8,0.5],[99.7,0.5],[99.6,0.6],[99.3,0.5]], extras: [[[96.4,2.5],[96.5,2.4],[96.4,2.4],[96.3,2.4],[96.0,2.6],[95.9,2.6],[95.8,2.7],[95.7,2.8],[95.8,2.9],[95.9,2.9],[96.0,2.8],[96.1,2.7],[96.2,2.7]],[[102.5,1.5],[102.5,1.3],[102.4,1.4],[102.3,1.5],[102.2,1.5],[102.1,1.5],[102.0,1.6]],[[103.2,0.7],[103.3,0.6],[103.3,0.5],[103.2,0.5],[103.1,0.5],[103.2,0.6]],[[103.1,1.0],[103.2,0.9],[103.1,0.8],[103.0,0.9],[102.9,1.0],[102.8,1.0],[102.7,1.0],[102.7,1.1],[102.7,1.2],[102.8,1.2],[103.0,1.1]],[[102.3,1.4],[102.4,1.3],[102.4,1.2],[102.4,1.1],[102.4,1.0],[102.3,1.0],[102.3,1.1],[102.2,1.3]],[[95.2,5.9],[95.3,5.9],[95.4,5.9],[95.4,5.8],[95.3,5.8]],[[97.8,1.1],[97.9,1.0],[97.9,0.9],[97.9,0.6],[97.8,0.6],[97.7,0.6],[97.6,0.8],[97.5,0.9],[97.4,0.9],[97.4,1.1],[97.3,1.2],[97.1,1.4],[97.2,1.4],[97.3,1.5],[97.4,1.5],[97.5,1.5],[97.7,1.2]],[[103.5,-0.7],[103.1,-0.8],[102.9,-0.8],[102.8,-0.8],[102.7,-0.9],[102.5,-1.1],[102.4,-1.0],[102.3,-0.9],[102.2,-0.9],[102.0,-0.9],[101.9,-0.9],[101.9,-1.0],[101.8,-1.0],[101.7,-1.0],[101.5,-0.9],[101.4,-0.8],[101.3,-0.8],[101.2,-0.7],[101.0,-0.5],[101.0,-0.4],[100.9,-0.3],[100.8,-0.2],[100.7,-0.1],[100.8,-0.0],[100.8,0.2],[100.5,0.4],[100.4,0.4],[100.3,0.5],[100.2,0.6],[100.2,0.7],[100.2,0.8],[100.2,0.9],[100.2,1.1],[100.1,1.2],[100.1,1.3],[100.1,1.4],[100.4,1.5],[100.4,1.6],[100.4,1.7],[100.4,1.8],[100.3,1.9],[100.3,2.0],[100.3,2.2],[100.3,2.4],[100.3,2.5],[100.4,2.4],[100.4,2.3],[100.5,2.3],[100.5,2.2],[100.6,2.1],[100.7,2.1],[100.8,2.0],[100.9,1.9],[100.9,2.1],[100.8,2.1],[100.8,2.2],[100.9,2.3],[101.0,2.3],[101.2,2.1],[101.3,2.0],[101.4,1.9],[101.4,1.8],[101.5,1.7],[101.6,1.7],[101.7,1.7],[101.8,1.6],[102.0,1.4],[102.1,1.4],[102.2,1.3],[102.2,1.1],[102.2,1.0],[102.4,0.8],[102.5,0.8],[102.6,0.7],[102.8,0.7],[102.9,0.7],[103.0,0.6],[103.1,0.5],[103.0,0.4],[102.8,0.3],[102.5,0.2],[102.8,0.2],[102.9,0.3],[103.0,0.3],[103.1,0.4],[103.3,0.5],[103.4,0.5],[103.5,0.5],[103.6,0.4],[103.7,0.3],[103.7,0.2],[103.8,0.0],[103.7,-0.0],[103.6,-0.1],[103.4,-0.2],[103.4,-0.3],[103.4,-0.4],[103.5,-0.4],[103.5,-0.5],[103.4,-0.5],[103.4,-0.6]],[[98.1,2.2],[98.0,2.2],[97.9,2.3],[97.8,2.3],[97.7,2.4],[97.7,2.5],[97.6,2.7],[97.6,2.8],[97.4,3.0],[97.3,3.1],[97.2,3.2],[97.2,3.3],[97.0,3.6],[96.9,3.7],[96.8,3.7],[96.5,3.8],[96.4,3.8],[96.3,4.0],[96.2,4.1],[96.0,4.3],[95.6,4.7],[95.5,4.8],[95.4,4.9],[95.4,5.0],[95.2,5.3],[95.2,5.4],[95.2,5.5],[95.2,5.6],[95.3,5.6],[95.4,5.6],[95.5,5.6],[95.6,5.6],[95.7,5.6],[95.8,5.5],[96.0,5.4],[96.1,5.3],[96.3,5.3],[96.5,5.2],[96.6,5.2],[96.8,5.3],[97.0,5.3],[97.1,5.2],[97.2,5.2],[97.5,5.2],[97.6,5.2],[97.7,5.0],[97.9,4.9],[98.0,4.8],[98.0,4.7],[98.0,4.6],[98.2,4.4],[98.3,4.3],[98.2,4.3],[98.1,4.2],[98.0,4.0],[97.9,3.9],[97.9,3.8],[97.8,3.7],[97.8,3.6],[97.9,3.5],[97.9,3.4],[98.0,3.3],[97.9,3.3],[97.9,3.1],[97.9,2.9],[98.1,2.8],[98.1,2.7],[98.0,2.6],[98.1,2.4],[98.1,2.3]],[[97.3,2.2],[97.3,2.1],[97.2,2.2],[97.1,2.2],[97.2,2.2]],[[98.4,-0.0],[98.5,-0.2],[98.5,-0.3],[98.5,-0.4],[98.5,-0.5],[98.4,-0.6],[98.3,-0.5],[98.4,-0.4],[98.4,-0.3],[98.4,-0.2],[98.3,-0.0]],[[102.8,1.0],[102.9,0.9],[103.0,0.9],[103.0,0.7],[102.8,0.8],[102.7,0.8],[102.5,0.8],[102.5,0.9],[102.5,1.0],[102.5,1.1],[102.6,1.1],[102.7,1.0]],[[103.6,-0.2],[103.7,-0.3],[103.8,-0.3],[103.7,-0.3],[103.6,-0.4],[103.5,-0.4],[103.5,-0.3],[103.5,-0.2]],[[101.6,2.1],[101.7,2.1],[101.8,2.0],[101.8,1.9],[101.7,1.9],[101.7,1.8],[101.6,1.7],[101.5,1.7],[101.5,1.8],[101.4,1.9],[101.4,2.0],[101.5,2.1]]] },
  'Sumatera Barat': { poly: [[100.0,-2.5],[100.2,-2.7],[100.1,-2.8],[100.0,-2.8],[100.0,-2.6]], extras: [[[100.5,-3.1],[100.4,-3.1],[100.4,-3.2],[100.5,-3.3],[100.3,-3.2],[100.3,-3.1],[100.2,-3.0],[100.2,-2.8],[100.5,-3.0]],[[99.7,-2.2],[99.8,-2.3],[99.8,-2.4],[99.7,-2.3],[99.6,-2.3],[99.5,-2.2],[99.6,-2.1],[99.6,-2.0],[99.7,-2.1]],[[99.1,-1.4],[99.2,-1.6],[99.3,-1.6],[99.3,-1.7],[99.2,-1.8],[99.1,-1.8],[98.9,-1.7],[98.8,-1.6],[98.8,-1.5],[98.6,-1.3],[98.6,-1.2],[98.7,-1.0],[98.9,-0.9],[98.9,-1.0],[99.0,-1.1],[99.1,-1.2],[99.1,-1.3]],[[101.0,-2.5],[100.9,-2.3],[100.9,-2.2],[100.8,-2.1],[100.9,-1.9],[100.5,-1.3],[100.4,-1.1],[100.3,-0.8],[100.1,-0.6],[100.0,-0.5],[99.9,-0.4],[99.9,-0.3],[99.7,-0.0],[99.6,0.1],[99.3,0.2],[99.2,0.3],[99.3,0.5],[99.6,0.6],[99.7,0.5],[99.8,0.5],[99.9,0.5],[99.9,0.6],[99.8,0.7],[99.8,0.8],[99.7,0.8],[99.8,0.9],[100.2,0.8],[100.2,0.7],[100.2,0.6],[100.3,0.5],[100.4,0.4],[100.5,0.4],[100.8,0.2],[100.8,-0.0],[100.7,-0.1],[100.8,-0.2],[100.9,-0.3],[101.0,-0.4],[101.0,-0.5],[101.2,-0.7],[101.3,-0.8],[101.4,-0.8],[101.5,-0.9],[101.7,-1.0],[101.8,-1.0],[101.8,-1.1],[101.8,-1.2],[101.7,-1.3],[101.7,-1.5],[101.5,-1.6],[101.5,-1.7],[101.2,-1.7],[101.1,-1.7],[101.1,-1.9],[101.3,-2.1],[101.3,-2.3],[101.2,-2.4]]] },
  'Sumatera Selatan': { poly: [[106.4,-2.5],[106.8,-2.6],[106.7,-2.6],[106.7,-2.7],[106.6,-2.9],[106.7,-3.0],[106.7,-3.1],[106.6,-3.1],[106.5,-3.1],[106.5,-3.0],[106.4,-3.0],[106.3,-2.9],[106.1,-2.9],[106.0,-2.8],[105.9,-2.7],[105.9,-2.6],[105.9,-2.5],[105.9,-2.4],[105.8,-2.3],[105.8,-2.2],[105.7,-2.1],[105.6,-2.1],[105.3,-2.1],[105.2,-2.1],[105.1,-2.0],[105.2,-1.9],[105.3,-1.9],[105.4,-1.8],[105.4,-1.7],[105.4,-1.6],[105.5,-1.6],[105.6,-1.5],[105.6,-1.6],[105.7,-1.7],[105.8,-1.7],[105.7,-1.5],[105.8,-1.5],[105.9,-1.5],[106.0,-1.5],[106.0,-1.6],[106.0,-1.7],[106.1,-1.7],[106.1,-1.8],[106.2,-1.9],[106.2,-2.2]], extras: [[[103.5,-0.7],[103.5,-0.8],[103.6,-0.8],[103.7,-0.9],[103.9,-1.0],[104.1,-1.0],[104.2,-1.1],[104.3,-1.1],[104.4,-1.0],[104.4,-1.1],[104.4,-1.3],[104.4,-1.4],[104.5,-1.6],[104.5,-1.7],[104.4,-1.7],[104.3,-1.8],[104.1,-1.8],[104.0,-1.8],[103.9,-1.8],[103.5,-2.0],[103.5,-2.2],[103.5,-2.4],[103.4,-2.4],[103.3,-2.3],[103.3,-2.2],[103.2,-2.2],[103.2,-2.3],[103.2,-2.4],[103.1,-2.4],[102.9,-2.4],[102.9,-2.5],[102.8,-2.6],[102.6,-2.7],[102.5,-2.7],[102.4,-2.7],[102.3,-2.6],[102.2,-2.7],[102.1,-2.8],[102.0,-2.7],[101.9,-2.7],[101.7,-2.6],[101.6,-2.5],[101.5,-2.3],[101.4,-2.2],[101.3,-2.3],[101.3,-2.1],[101.1,-1.9],[101.1,-1.7],[101.2,-1.7],[101.5,-1.7],[101.5,-1.6],[101.7,-1.5],[101.7,-1.3],[101.8,-1.2],[101.8,-1.1],[101.8,-1.0],[101.9,-1.0],[101.9,-0.9],[102.0,-0.9],[102.2,-0.9],[102.3,-0.9],[102.4,-1.0],[102.5,-1.1],[102.7,-0.9],[102.8,-0.8],[102.9,-0.8],[103.1,-0.8]],[[104.5,-1.7],[104.5,-1.8],[104.6,-1.9],[104.7,-2.0],[104.8,-2.0],[104.8,-2.1],[104.8,-2.2],[104.8,-2.3],[104.7,-2.4],[104.6,-2.4],[104.6,-2.5],[104.7,-2.6],[104.9,-2.4],[105.0,-2.4],[105.3,-2.4],[105.4,-2.4],[105.5,-2.4],[105.6,-2.5],[105.9,-2.9],[106.0,-3.1],[106.1,-3.2],[106.0,-3.3],[105.9,-3.4],[105.9,-3.5],[105.8,-3.6],[105.9,-3.7],[105.9,-3.8],[105.9,-3.9],[105.8,-4.1],[105.8,-4.2],[105.7,-4.1],[105.5,-3.9],[105.3,-3.8],[105.3,-3.9],[105.1,-4.0],[105.1,-4.1],[105.0,-4.2],[104.8,-4.2],[104.7,-4.3],[104.5,-4.3],[104.4,-4.4],[104.3,-4.4],[104.3,-4.5],[104.3,-4.6],[104.3,-4.7],[104.3,-4.8],[104.3,-4.9],[104.2,-4.9],[104.1,-4.9],[103.9,-4.9],[103.8,-4.8],[103.7,-4.8],[103.7,-4.6],[103.6,-4.5],[103.6,-4.4],[103.4,-4.3],[103.2,-4.2],[103.1,-4.0],[103.0,-4.0],[102.9,-4.0],[102.8,-4.0],[102.6,-3.8],[102.7,-3.8],[102.9,-3.6],[103.0,-3.6],[103.0,-3.5],[103.0,-3.4],[102.9,-3.4],[102.8,-3.3],[102.6,-3.4],[102.6,-3.3],[102.5,-3.3],[102.5,-3.2],[102.4,-3.1],[102.2,-3.1],[102.2,-3.0],[102.1,-2.8],[102.2,-2.7],[102.3,-2.6],[102.4,-2.7],[102.5,-2.7],[102.6,-2.7],[102.8,-2.6],[102.9,-2.5],[102.9,-2.4],[103.1,-2.4],[103.2,-2.4],[103.2,-2.3],[103.2,-2.2],[103.3,-2.2],[103.3,-2.3],[103.4,-2.4],[103.5,-2.4],[103.5,-2.2],[103.5,-2.0],[103.9,-1.8],[104.0,-1.8],[104.1,-1.8],[104.3,-1.8],[104.4,-1.7]],[[108.2,-2.7],[108.3,-2.8],[108.2,-3.0],[108.2,-3.1],[108.1,-3.2],[108.0,-3.2],[107.9,-3.1],[107.8,-3.1],[107.8,-3.2],[107.7,-3.2],[107.6,-3.2],[107.6,-3.1],[107.6,-3.0],[107.6,-2.9],[107.6,-2.8],[107.6,-2.7],[107.7,-2.6],[107.8,-2.5],[107.9,-2.6],[108.1,-2.6]],[[102.4,-5.4],[102.4,-5.5],[102.3,-5.5],[102.1,-5.4],[102.1,-5.3],[102.2,-5.3]],[[103.6,-4.9],[103.4,-4.8],[103.3,-4.8],[103.2,-4.7],[103.1,-4.6],[102.9,-4.5],[102.5,-4.2],[102.4,-4.0],[102.2,-3.7],[102.1,-3.6],[101.8,-3.4],[101.6,-3.2],[101.4,-2.9],[101.4,-2.8],[101.3,-2.7],[101.2,-2.7],[101.1,-2.6],[101.0,-2.5],[101.2,-2.4],[101.3,-2.3],[101.4,-2.2],[101.5,-2.3],[101.6,-2.5],[101.7,-2.6],[101.9,-2.7],[102.0,-2.7],[102.1,-2.8],[102.2,-3.0],[102.2,-3.1],[102.4,-3.1],[102.5,-3.2],[102.5,-3.3],[102.6,-3.3],[102.6,-3.4],[102.8,-3.3],[102.9,-3.4],[103.0,-3.4],[103.0,-3.5],[103.0,-3.6],[102.9,-3.6],[102.7,-3.8],[102.6,-3.8],[102.8,-4.0],[102.9,-4.0],[103.0,-4.0],[103.1,-4.0],[103.2,-4.2],[103.4,-4.3],[103.6,-4.4],[103.6,-4.5],[103.7,-4.6],[103.7,-4.8],[103.8,-4.8]],[[105.8,-4.2],[105.9,-4.6],[105.9,-4.7],[105.9,-4.8],[105.9,-5.0],[105.8,-5.7],[105.7,-5.8],[105.6,-5.8],[105.6,-5.7],[105.5,-5.7],[105.3,-5.5],[105.3,-5.6],[105.1,-5.7],[105.0,-5.7],[104.9,-5.7],[104.6,-5.5],[104.6,-5.6],[104.7,-5.8],[104.7,-5.9],[104.6,-5.9],[104.5,-5.8],[104.4,-5.7],[104.2,-5.5],[104.1,-5.4],[103.8,-5.1],[103.8,-5.0],[103.6,-4.9],[103.8,-4.8],[103.9,-4.9],[104.1,-4.9],[104.2,-4.9],[104.3,-4.9],[104.3,-4.8],[104.3,-4.7],[104.3,-4.6],[104.3,-4.5],[104.3,-4.4],[104.4,-4.4],[104.5,-4.3],[104.7,-4.3],[104.8,-4.2],[105.0,-4.2],[105.1,-4.1],[105.1,-4.0],[105.3,-3.9],[105.3,-3.8],[105.5,-3.9],[105.7,-4.1]],[[106.8,-2.9],[106.9,-2.9],[106.9,-3.0],[106.8,-3.0],[106.7,-3.0],[106.7,-2.9]],[[107.4,-2.9],[107.4,-2.8],[107.5,-2.8],[107.5,-2.9]]] },
  'Kalimantan Barat': { poly: [[114.2,1.5],[114.2,1.2],[114.0,1.1],[113.9,1.0],[113.9,0.9],[113.9,0.7],[113.8,0.6],[113.6,0.4],[113.6,0.3],[113.5,0.3],[113.4,0.3],[113.3,0.2],[113.5,0.1],[113.5,-0.0],[113.4,-0.2],[113.3,-0.3],[113.2,-0.4],[113.3,-0.4],[113.3,-0.6],[113.2,-0.5],[113.1,-0.5],[113.0,-0.5],[112.8,-0.6],[112.6,-0.7],[112.5,-0.7],[112.4,-0.8],[112.1,-0.7],[112.1,-0.8],[112.0,-0.8],[111.7,-1.0],[111.6,-1.1],[111.6,-1.2],[111.4,-1.3],[111.3,-1.4],[111.2,-1.4],[111.1,-1.5],[111.0,-1.5],[110.9,-1.6],[111.0,-1.7],[111.0,-1.9],[111.0,-2.0],[111.0,-2.1],[111.1,-2.4],[111.1,-2.7],[111.1,-2.8],[110.9,-2.9],[110.8,-2.9],[110.7,-3.0],[110.6,-2.9],[110.4,-2.9],[110.3,-3.0],[110.2,-2.9],[110.2,-2.7],[110.1,-2.2],[110.1,-2.0],[110.1,-1.9],[110.0,-1.9],[110.0,-1.7],[110.0,-1.6],[110.0,-1.5],[110.0,-1.4],[110.0,-1.3],[109.9,-1.2],[109.9,-1.1],[109.8,-1.0],[109.7,-0.9],[109.5,-0.9],[109.3,-0.9],[109.3,-0.8],[109.3,-0.7],[109.4,-0.7],[109.4,-0.6],[109.3,-0.6],[109.2,-0.5],[109.1,-0.4],[109.1,-0.3],[109.1,-0.2],[109.2,-0.1],[109.2,-0.0],[109.3,0.0],[109.2,0.1],[109.1,0.2],[109.1,0.3],[108.9,0.4],[108.9,0.5],[108.9,0.8],[108.9,0.9],[109.0,1.1],[109.0,1.2],[109.1,1.2],[109.1,1.3],[109.1,1.2],[109.0,1.2],[109.1,1.4],[109.1,1.5],[109.2,1.6],[109.3,1.7],[109.3,1.8],[109.4,1.9],[109.6,2.0],[109.5,1.9],[109.5,1.8],[109.6,1.8],[109.7,1.6],[109.7,1.5],[109.8,1.4],[109.9,1.4],[109.9,1.3],[110.0,1.3],[110.0,1.2],[110.1,1.2],[110.3,1.0],[110.4,0.9],[110.5,0.9],[110.6,0.9],[110.9,1.0],[111.0,1.0],[111.1,1.1],[111.3,1.0],[111.5,1.0],[111.6,1.0],[111.7,1.0],[111.8,1.0],[111.9,1.1],[112.1,1.1],[112.1,1.2],[112.2,1.3],[112.2,1.4],[112.3,1.5],[112.5,1.6],[112.9,1.6],[113.0,1.5],[113.0,1.4],[113.1,1.4],[113.4,1.3],[113.5,1.3],[113.6,1.2],[113.7,1.3],[113.8,1.3],[113.8,1.4],[113.9,1.4],[114.0,1.5],[114.1,1.5]], extras: [[[108.9,-1.5],[109.0,-1.6],[108.8,-1.7],[108.8,-1.6]],[[109.7,-1.0],[109.8,-1.1],[109.7,-1.2],[109.5,-1.3],[109.4,-1.2],[109.5,-1.0],[109.6,-1.0]]] },
  'Kalimantan Timur': { poly: [[114.2,1.5],[114.3,1.5],[114.4,1.5],[114.5,1.5],[114.6,1.5],[114.6,1.6],[114.7,1.7],[114.7,1.8],[114.7,1.9],[114.8,1.9],[114.8,2.0],[114.8,2.1],[114.8,2.2],[114.8,2.3],[115.0,2.4],[115.1,2.4],[115.2,2.5],[115.2,2.6],[115.1,2.6],[115.1,2.7],[115.1,2.8],[115.1,2.9],[115.2,3.0],[115.3,3.0],[115.4,3.0],[115.5,3.0],[115.5,3.1],[115.5,3.2],[115.5,3.3],[115.5,3.4],[115.6,3.4],[115.6,3.5],[115.5,3.6],[115.6,3.7],[115.6,3.9],[115.6,4.0],[115.6,4.1],[115.7,4.2],[115.8,4.3],[115.9,4.3],[116.0,4.3],[116.1,4.4],[116.2,4.4],[116.3,4.4],[116.4,4.3],[116.5,4.4],[116.6,4.4],[116.6,4.3],[116.7,4.4],[116.8,4.3],[117.1,4.3],[117.3,4.3],[117.5,4.2],[117.6,4.2],[117.5,4.1],[117.6,4.0],[117.6,3.9],[117.7,3.8],[117.8,3.7],[117.7,3.6],[117.6,3.6],[117.6,3.7],[117.5,3.7],[117.5,3.6],[117.3,3.6],[117.2,3.6],[117.1,3.6],[117.2,3.6],[117.3,3.4],[117.4,3.4],[117.3,3.2],[117.4,3.2],[117.5,3.1],[117.6,3.1],[117.6,3.0],[117.6,2.9],[117.7,2.9],[117.6,2.8],[117.7,2.8],[117.8,2.7],[117.9,2.5],[118.0,2.4],[118.1,2.3],[118.0,2.2],[117.9,2.1],[117.8,2.0],[117.9,2.0],[117.9,1.9],[118.1,1.7],[118.2,1.6],[118.5,1.4],[118.6,1.3],[118.9,1.1],[119.0,1.0],[118.9,0.9],[118.8,0.8],[118.5,0.8],[118.3,0.8],[118.2,0.9],[118.1,0.9],[118.0,1.0],[117.9,1.1],[118.0,1.0],[118.0,0.9],[117.9,0.8],[117.8,0.8],[117.7,0.7],[117.6,0.3],[117.5,0.2],[117.5,-0.2],[117.5,-0.3],[117.5,-0.6],[117.6,-0.7],[117.6,-0.8],[117.5,-0.8],[117.4,-0.9],[117.2,-0.9],[117.1,-1.0],[117.1,-1.1],[117.0,-1.2],[116.9,-1.2],[116.8,-1.2],[116.8,-1.1],[116.7,-1.0],[116.7,-1.1],[116.7,-1.2],[116.8,-1.2],[116.8,-1.3],[116.7,-1.4],[116.6,-1.4],[116.6,-1.5],[116.5,-1.6],[116.3,-1.7],[116.3,-1.8],[116.4,-1.8],[116.4,-1.9],[116.5,-1.9],[116.4,-2.1],[116.3,-2.1],[116.4,-2.2],[116.5,-2.2],[116.6,-2.3],[116.6,-2.4],[116.4,-2.3],[116.0,-2.3],[115.9,-2.4],[115.8,-2.2],[115.8,-2.0],[115.7,-2.0],[115.7,-1.8],[115.7,-1.6],[115.6,-1.5],[115.7,-1.4],[115.8,-1.3],[115.8,-1.1],[115.7,-1.1],[115.6,-1.0],[115.5,-0.9],[115.4,-0.8],[115.4,-0.6],[115.3,-0.5],[115.3,-0.3],[115.3,-0.2],[115.3,0.0],[115.2,0.0],[115.1,-0.1],[115.0,-0.2],[115.0,-0.1],[115.0,0.1],[115.0,0.3],[115.0,0.4],[115.1,0.5],[115.1,0.6],[115.0,0.7],[114.7,0.7],[114.7,0.6],[114.4,0.6],[114.2,0.7],[114.0,0.6],[113.8,0.6],[113.9,0.7],[113.9,0.9],[113.9,1.0],[114.0,1.1],[114.2,1.2]], extras: [[[114.3,-3.4],[114.3,-3.2],[114.3,-3.3],[114.2,-3.4],[114.1,-3.3],[114.0,-3.4],[113.8,-3.5],[113.7,-3.5],[113.6,-3.4],[113.6,-3.3],[113.6,-3.2],[113.5,-3.2],[113.4,-3.2],[113.3,-3.2],[113.0,-2.9],[113.0,-3.2],[112.8,-3.3],[112.6,-3.4],[112.4,-3.4],[112.3,-3.3],[112.1,-3.4],[112.0,-3.5],[111.9,-3.6],[111.8,-3.5],[111.8,-3.4],[111.8,-3.3],[111.8,-3.1],[111.8,-3.0],[111.8,-2.9],[111.7,-2.9],[111.6,-3.0],[111.5,-3.0],[111.4,-2.9],[111.3,-3.0],[111.0,-3.1],[110.9,-3.1],[110.9,-3.0],[110.8,-3.0],[110.9,-2.9],[111.1,-2.8],[111.1,-2.7],[111.1,-2.4],[111.0,-2.1],[111.0,-2.0],[111.0,-1.9],[111.0,-1.7],[110.9,-1.6],[111.0,-1.5],[111.1,-1.5],[111.2,-1.4],[111.3,-1.4],[111.4,-1.3],[111.6,-1.2],[111.6,-1.1],[111.7,-1.0],[112.0,-0.8],[112.1,-0.8],[112.1,-0.7],[112.4,-0.8],[112.5,-0.7],[112.6,-0.7],[112.8,-0.6],[113.0,-0.5],[113.1,-0.5],[113.2,-0.5],[113.3,-0.6],[113.3,-0.4],[113.2,-0.4],[113.3,-0.3],[113.4,-0.2],[113.5,-0.0],[113.5,0.1],[113.3,0.2],[113.4,0.3],[113.5,0.3],[113.6,0.3],[113.6,0.4],[113.8,0.6],[114.0,0.6],[114.2,0.7],[114.4,0.6],[114.7,0.6],[114.7,0.7],[115.0,0.7],[115.1,0.6],[115.1,0.5],[115.0,0.4],[115.0,0.3],[115.0,0.1],[115.0,-0.1],[115.0,-0.2],[115.1,-0.1],[115.2,0.0],[115.3,0.0],[115.3,-0.2],[115.3,-0.3],[115.3,-0.5],[115.4,-0.6],[115.4,-0.8],[115.5,-0.9],[115.6,-1.0],[115.7,-1.1],[115.8,-1.1],[115.8,-1.3],[115.7,-1.4],[115.4,-1.4],[115.4,-1.5],[115.3,-1.8],[115.4,-1.9],[115.3,-2.0],[115.1,-2.2],[114.9,-2.3],[114.9,-2.4],[114.8,-2.6],[114.8,-2.7],[114.7,-2.8],[114.6,-2.8],[114.5,-2.9],[114.5,-3.0]],[[117.5,3.4],[117.6,3.4],[117.7,3.4],[117.7,3.3],[117.6,3.2],[117.6,3.3]],[[117.6,4.2],[117.7,4.2],[117.9,4.2],[117.9,4.1],[117.7,4.0],[117.6,4.1]]] },
  'Kalimantan Selatan': { poly: [[116.3,-3.5],[116.3,-3.7],[116.3,-3.8],[116.3,-3.9],[116.1,-4.1],[116.1,-4.0],[116.1,-3.8],[116.0,-3.7],[116.0,-3.6],[116.1,-3.5],[116.1,-3.3],[116.2,-3.3],[116.3,-3.3],[116.3,-3.4]], extras: [[[116.3,-3.5],[116.4,-3.4],[116.4,-3.5],[116.4,-3.6]],[[116.6,-2.4],[116.5,-2.4],[116.5,-2.5],[116.4,-2.5],[116.3,-2.6],[116.4,-2.6],[116.4,-2.7],[116.4,-2.8],[116.3,-2.9],[116.3,-3.0],[116.2,-3.0],[116.2,-2.9],[116.2,-3.0],[116.3,-3.1],[116.2,-3.1],[116.2,-3.2],[116.1,-3.3],[116.0,-3.4],[116.0,-3.5],[116.0,-3.6],[115.3,-3.9],[114.7,-4.2],[114.6,-4.1],[114.6,-3.7],[114.5,-3.5],[114.5,-3.4],[114.4,-3.5],[114.3,-3.4],[114.5,-3.0],[114.5,-2.9],[114.6,-2.8],[114.7,-2.8],[114.8,-2.7],[114.8,-2.6],[114.9,-2.4],[114.9,-2.3],[115.1,-2.2],[115.3,-2.0],[115.4,-1.9],[115.3,-1.8],[115.4,-1.5],[115.4,-1.4],[115.7,-1.4],[115.6,-1.5],[115.7,-1.6],[115.7,-1.8],[115.7,-2.0],[115.8,-2.0],[115.8,-2.2],[115.9,-2.4],[116.0,-2.3],[116.4,-2.3]]] },
  'Sulawesi Selatan': { poly: [[120.5,-5.8],[120.5,-5.9],[120.5,-6.0],[120.5,-6.3],[120.5,-6.5],[120.5,-6.4],[120.5,-6.3],[120.4,-6.2],[120.5,-6.1],[120.4,-5.9]], extras: [[[119.5,-3.5],[119.4,-3.5],[119.2,-3.5],[119.0,-3.5],[118.9,-3.5],[118.9,-3.4],[118.8,-3.3],[118.8,-3.2],[118.8,-3.0],[118.9,-2.9],[118.8,-2.9],[118.8,-2.8],[118.8,-2.7],[118.9,-2.7],[118.9,-2.6],[119.0,-2.6],[119.1,-2.5],[119.1,-2.4],[119.1,-2.3],[119.2,-2.1],[119.2,-2.0],[119.3,-1.9],[119.3,-1.8],[119.3,-1.7],[119.3,-1.6],[119.3,-1.5],[119.3,-1.4],[119.4,-1.2],[119.5,-0.9],[119.6,-0.8],[119.6,-1.1],[119.6,-1.2],[119.5,-1.2],[119.5,-1.3],[119.6,-1.4],[119.7,-1.5],[119.7,-1.6],[119.8,-1.7],[119.8,-1.8],[119.8,-1.9],[119.9,-2.0],[119.8,-2.0],[119.8,-2.1],[119.6,-2.2],[119.6,-2.3],[119.7,-2.4],[119.7,-2.6],[119.8,-2.7],[119.7,-2.8],[119.6,-2.7],[119.5,-2.9],[119.6,-3.1],[119.4,-3.2],[119.5,-3.3]],[[124.0,-5.9],[124.1,-6.0],[124.0,-6.0]],[[123.6,-5.3],[123.5,-5.3],[123.6,-5.2],[123.6,-5.3],[123.6,-5.4]],[[123.0,-4.0],[123.2,-4.0],[123.2,-4.1],[123.1,-4.2],[123.0,-4.1]],[[122.0,-5.2],[122.1,-5.2],[122.0,-5.4],[122.0,-5.5],[121.9,-5.4],[121.8,-5.3],[121.8,-5.2],[121.9,-5.2],[121.9,-5.1],[122.0,-5.1]],[[120.6,-7.0],[120.7,-7.1],[120.8,-7.1],[120.7,-7.1],[120.6,-7.1]],[[122.7,-4.7],[122.8,-4.9],[122.6,-5.1],[122.6,-5.3],[122.6,-5.4],[122.5,-5.4],[122.4,-5.3],[122.4,-5.4],[122.3,-5.4],[122.3,-5.3],[122.3,-5.1],[122.4,-5.1],[122.4,-5.0],[122.3,-4.8],[122.4,-4.8],[122.5,-4.7],[122.7,-4.6]],[[122.3,-3.2],[122.3,-3.3],[122.3,-3.4],[122.3,-3.5],[122.3,-3.6],[122.3,-3.7],[122.4,-3.7],[122.5,-3.9],[122.6,-3.9],[122.6,-4.0],[122.7,-4.1],[122.8,-4.1],[122.9,-4.1],[122.9,-4.2],[122.9,-4.3],[122.9,-4.4],[122.8,-4.4],[122.7,-4.3],[122.7,-4.4],[122.6,-4.4],[122.5,-4.4],[122.2,-4.5],[122.1,-4.5],[122.1,-4.6],[122.0,-4.7],[122.1,-4.8],[122.0,-4.8],[121.9,-4.8],[121.7,-4.8],[121.6,-4.8],[121.5,-4.7],[121.5,-4.6],[121.5,-4.3],[121.6,-4.2],[121.6,-4.1],[121.5,-4.0],[121.4,-4.0],[121.3,-3.9],[120.9,-3.6],[120.9,-3.5],[120.9,-3.4],[121.0,-3.2],[121.1,-3.2],[121.1,-3.0],[121.1,-2.9],[121.2,-2.9],[121.3,-2.9],[121.5,-3.0],[121.6,-3.0],[121.8,-3.0],[122.1,-3.1],[122.2,-3.1]],[[121.1,-2.9],[121.1,-2.8],[121.0,-2.7],[120.9,-2.6],[120.8,-2.6],[120.7,-2.7],[120.5,-2.7],[120.3,-2.9],[120.3,-3.1],[120.3,-3.2],[120.4,-3.2],[120.4,-3.3],[120.4,-3.7],[120.4,-3.9],[120.4,-4.1],[120.4,-4.4],[120.4,-4.6],[120.4,-4.7],[120.3,-5.0],[120.3,-5.1],[120.4,-5.4],[120.4,-5.5],[120.4,-5.6],[120.3,-5.5],[120.2,-5.6],[120.1,-5.6],[120.0,-5.6],[119.9,-5.6],[119.8,-5.7],[119.7,-5.7],[119.6,-5.6],[119.5,-5.5],[119.4,-5.4],[119.4,-5.3],[119.4,-5.2],[119.4,-5.1],[119.5,-4.9],[119.5,-4.7],[119.5,-4.6],[119.6,-4.5],[119.6,-4.4],[119.6,-4.0],[119.5,-3.8],[119.5,-3.7],[119.5,-3.6],[119.5,-3.5],[119.5,-3.3],[119.4,-3.2],[119.6,-3.1],[119.5,-2.9],[119.6,-2.7],[119.7,-2.8],[119.8,-2.7],[119.7,-2.6],[119.7,-2.4],[119.6,-2.3],[119.6,-2.2],[119.8,-2.1],[119.8,-2.0],[119.9,-2.0],[120.0,-1.9],[120.2,-1.9],[120.3,-1.9],[120.4,-1.9],[120.6,-2.0],[120.6,-2.1],[120.8,-2.2],[121.3,-2.3],[121.4,-2.4],[121.6,-2.6],[121.7,-2.6],[121.8,-2.7],[121.8,-2.8],[121.6,-3.0],[121.5,-3.0],[121.3,-2.9],[121.2,-2.9]],[[123.1,-5.2],[123.2,-5.3],[123.1,-5.4],[123.0,-5.4],[122.9,-5.4],[122.9,-5.5],[122.9,-5.6],[122.8,-5.7],[122.7,-5.6],[122.7,-5.7],[122.6,-5.7],[122.6,-5.5],[122.6,-5.4],[122.7,-5.3],[122.8,-5.2],[122.8,-5.1],[122.8,-5.0],[122.8,-4.9],[122.8,-4.8],[122.9,-4.6],[122.9,-4.4],[123.0,-4.4],[123.1,-4.4],[123.2,-4.6],[123.2,-4.8],[123.1,-4.7],[123.0,-4.8],[123.0,-4.9],[123.0,-5.0],[123.0,-5.1],[123.0,-5.2]]] },
  'Sulawesi Utara': { poly: [[123.1,0.9],[123.3,0.9],[123.8,0.8],[123.9,0.9],[124.3,1.0],[124.4,1.2],[124.5,1.2],[124.6,1.3],[124.6,1.4],[124.7,1.4],[124.8,1.5],[124.9,1.6],[124.9,1.7],[125.0,1.7],[125.1,1.7],[125.2,1.6],[125.2,1.5],[125.1,1.4],[125.0,1.2],[125.0,1.1],[124.9,1.0],[124.7,0.8],[124.6,0.7],[124.5,0.6],[124.4,0.5],[124.4,0.4],[124.3,0.4],[124.2,0.4],[124.1,0.4],[123.8,0.3],[123.6,0.3],[123.5,0.3],[123.5,0.4],[123.5,0.6],[123.4,0.6],[123.3,0.7],[123.2,0.7],[123.2,0.8]], extras: [[[119.6,-0.8],[119.7,-0.7],[119.8,-0.8],[119.8,-0.9],[119.8,-0.8],[119.8,-0.7],[119.8,-0.5],[119.7,-0.1],[119.8,-0.1],[119.8,-0.0],[119.9,0.0],[119.8,0.2],[119.9,0.4],[120.0,0.5],[120.0,0.6],[120.1,0.7],[120.2,0.8],[120.2,0.9],[120.3,1.0],[120.4,0.9],[120.4,0.8],[120.5,0.8],[120.6,0.9],[120.7,0.9],[120.7,1.0],[120.8,1.0],[120.8,1.1],[120.9,1.3],[121.0,1.3],[121.1,1.3],[121.2,1.3],[121.3,1.2],[121.4,1.3],[121.4,1.2],[121.5,1.2],[121.5,1.1],[121.6,1.1],[121.9,1.1],[122.1,1.0],[122.2,1.0],[122.0,0.9],[121.8,1.0],[121.5,0.8],[121.4,0.9],[121.3,0.8],[121.2,0.7],[121.3,0.6],[121.3,0.5],[121.0,0.4],[120.9,0.4],[120.7,0.5],[120.6,0.5],[120.5,0.5],[120.3,0.4],[120.2,0.3],[120.1,0.2],[120.1,0.0],[120.0,-0.1],[120.0,-0.2],[120.0,-0.3],[120.0,-0.4],[120.1,-0.6],[120.2,-0.9],[120.3,-0.9],[120.4,-1.0],[120.5,-1.0],[120.6,-1.3],[120.7,-1.4],[120.8,-1.4],[120.9,-1.4],[121.0,-1.4],[121.1,-1.3],[121.2,-1.2],[121.3,-1.1],[121.4,-0.9],[121.5,-0.9],[121.6,-0.8],[121.7,-0.9],[121.9,-0.9],[122.0,-0.9],[122.1,-0.9],[122.1,-0.8],[122.2,-0.8],[122.3,-0.8],[122.5,-0.8],[122.7,-0.8],[122.9,-0.8],[122.9,-0.7],[122.8,-0.7],[122.9,-0.6],[123.0,-0.6],[123.2,-0.6],[123.3,-0.6],[123.4,-0.6],[123.4,-0.7],[123.4,-0.8],[123.4,-1.0],[123.3,-1.0],[123.2,-1.0],[123.2,-0.9],[123.0,-0.9],[122.9,-0.9],[122.8,-1.0],[122.7,-1.1],[122.7,-1.2],[122.5,-1.3],[122.3,-1.5],[122.3,-1.6],[122.2,-1.6],[121.9,-1.7],[121.8,-1.8],[121.7,-1.9],[121.6,-1.9],[121.5,-1.9],[121.4,-1.8],[121.4,-1.9],[121.3,-1.9],[121.4,-2.0],[121.5,-2.0],[121.6,-2.2],[121.7,-2.2],[121.8,-2.2],[121.8,-2.3],[122.0,-2.5],[122.0,-2.7],[122.1,-2.7],[122.3,-2.9],[122.3,-3.0],[122.3,-3.1],[122.4,-3.1],[122.4,-3.2],[122.3,-3.2],[122.2,-3.1],[122.1,-3.1],[121.8,-3.0],[121.6,-3.0],[121.8,-2.8],[121.8,-2.7],[121.7,-2.6],[121.6,-2.6],[121.4,-2.4],[121.3,-2.3],[120.8,-2.2],[120.6,-2.1],[120.6,-2.0],[120.4,-1.9],[120.3,-1.9],[120.2,-1.9],[120.0,-1.9],[119.9,-2.0],[119.8,-1.9],[119.8,-1.8],[119.8,-1.7],[119.7,-1.6],[119.7,-1.5],[119.6,-1.4],[119.5,-1.3],[119.5,-1.2],[119.6,-1.2],[119.6,-1.1]],[[126.0,-2.2],[126.1,-2.4],[126.1,-2.5],[126.0,-2.5],[126.0,-2.4],[125.9,-2.3],[125.9,-2.2],[125.9,-2.1],[125.9,-2.0],[126.0,-2.0]],[[123.5,-1.5],[123.6,-1.6],[123.6,-1.7],[123.5,-1.7]],[[127.7,-0.1],[127.7,0.0],[127.7,0.1],[127.7,0.3],[127.6,0.4],[127.6,0.5],[127.5,0.6],[127.5,0.7],[127.6,0.7],[127.6,0.8],[127.5,0.9],[127.4,1.1],[127.4,1.3],[127.5,1.5],[127.5,1.6],[127.6,1.6],[127.6,1.7],[127.6,1.8],[127.7,2.0],[127.9,2.1],[128.0,2.2],[128.0,2.1],[127.9,1.9],[127.9,1.8],[128.0,1.7],[128.0,1.6],[128.0,1.5],[128.0,1.3],[127.9,1.2],[127.7,1.0],[127.6,1.0],[127.6,0.9],[127.7,0.9],[127.7,0.8],[127.8,0.8],[127.9,0.8],[127.9,0.9],[128.0,1.0],[128.1,1.1],[128.2,1.2],[128.2,1.3],[128.2,1.4],[128.4,1.5],[128.5,1.6],[128.7,1.6],[128.7,1.5],[128.7,1.4],[128.7,1.1],[128.5,1.0],[128.3,0.9],[128.3,0.8],[128.3,0.7],[128.4,0.6],[128.6,0.5],[128.7,0.5],[128.7,0.4],[128.7,0.3],[128.8,0.3],[128.9,0.3],[128.9,0.2],[128.5,0.3],[128.4,0.4],[128.3,0.4],[128.2,0.4],[128.1,0.5],[128.0,0.5],[127.9,0.4],[127.9,0.3],[127.9,0.2],[127.9,0.0],[128.0,-0.2],[128.1,-0.5],[128.3,-0.7],[128.3,-0.8],[128.4,-0.9],[128.3,-0.9],[128.2,-0.8],[128.0,-0.7],[127.9,-0.4],[127.7,-0.3],[127.7,-0.2]],[[122.2,1.0],[122.4,1.0],[122.5,1.0],[122.7,0.9],[122.8,0.9],[122.8,0.8],[122.9,0.8],[123.0,0.9],[123.1,0.9],[123.2,0.8],[123.2,0.7],[123.3,0.7],[123.4,0.6],[123.5,0.6],[123.5,0.4],[123.5,0.3],[123.3,0.3],[123.2,0.4],[123.1,0.5],[123.0,0.5],[122.9,0.5],[122.3,0.5],[122.1,0.5],[121.8,0.4],[121.7,0.5],[121.6,0.5],[121.5,0.5],[121.4,0.5],[121.3,0.5],[121.3,0.6],[121.2,0.7],[121.3,0.8],[121.4,0.9],[121.5,0.8],[121.8,1.0],[122.0,0.9]],[[126.6,4.0],[126.7,4.0],[126.7,3.9],[126.7,3.8],[126.7,3.9]],[[129.3,0.0],[129.5,-0.1],[129.5,-0.2],[129.5,-0.1],[129.4,-0.1]],[[125.6,3.6],[125.6,3.5],[125.7,3.4],[125.6,3.4],[125.5,3.5],[125.5,3.6],[125.5,3.7]],[[127.4,0.8],[127.3,0.8],[127.3,0.9]],[[127.4,0.1],[127.5,-0.0],[127.4,-0.0]],[[123.4,-1.2],[123.5,-1.3],[123.5,-1.4],[123.4,-1.5],[123.3,-1.4],[123.2,-1.6],[123.1,-1.6],[123.2,-1.5],[123.2,-1.3],[123.1,-1.3],[123.0,-1.5],[122.9,-1.6],[122.9,-1.5],[122.8,-1.4],[122.8,-1.3],[122.9,-1.2],[123.0,-1.2],[123.2,-1.2],[123.2,-1.3],[123.2,-1.4],[123.3,-1.3]],[[127.3,-0.4],[127.2,-0.5],[127.1,-0.5],[127.1,-0.4],[127.1,-0.3],[127.2,-0.3],[127.3,-0.3]],[[125.4,2.8],[125.4,2.7],[125.4,2.6],[125.4,2.7]],[[123.1,-1.9],[123.1,-1.8],[123.2,-1.8]],[[123.8,-1.9],[123.8,-2.0],[123.9,-2.0],[123.8,-2.0]],[[126.0,-1.8],[126.3,-1.8],[126.3,-1.9],[126.0,-1.9],[125.8,-1.9],[125.5,-1.9],[125.4,-1.9],[125.4,-1.8],[125.5,-1.8],[125.7,-1.8]],[[125.2,-1.7],[125.2,-1.8],[125.3,-1.8],[125.3,-1.9],[125.1,-1.9],[125.0,-1.9],[124.8,-1.9],[124.6,-2.0],[124.5,-2.0],[124.4,-2.0],[124.3,-1.9],[124.4,-1.7],[124.5,-1.6],[124.7,-1.6],[125.0,-1.7],[125.1,-1.7]],[[127.9,-1.4],[128.0,-1.5],[128.1,-1.6],[128.2,-1.7],[128.1,-1.7],[127.9,-1.7],[127.7,-1.7],[127.6,-1.7],[127.5,-1.7],[127.4,-1.6],[127.5,-1.5],[127.6,-1.4],[127.6,-1.3],[127.7,-1.4]],[[126.8,3.8],[126.8,3.9],[126.9,3.8]],[[127.8,-0.7],[127.9,-0.8],[127.8,-0.8],[127.8,-0.9],[127.7,-0.8],[127.6,-0.8],[127.5,-0.8],[127.4,-0.7],[127.5,-0.6],[127.4,-0.6],[127.3,-0.5],[127.3,-0.4],[127.3,-0.3],[127.4,-0.3],[127.5,-0.4],[127.5,-0.3],[127.6,-0.3],[127.7,-0.5],[127.6,-0.6],[127.7,-0.7]],[[126.9,4.5],[126.9,4.4],[126.9,4.3],[126.8,4.2],[126.8,4.0],[126.7,4.0],[126.7,4.1],[126.8,4.2],[126.8,4.3],[126.7,4.3],[126.7,4.4],[126.8,4.5]],[[128.6,2.6],[128.7,2.5],[128.6,2.2],[128.5,2.1],[128.3,2.0],[128.3,2.1],[128.2,2.3],[128.3,2.5],[128.5,2.6]],[[127.3,-0.6],[127.3,-0.8],[127.2,-0.8],[127.2,-0.6]],[[121.8,-0.4],[121.9,-0.4],[121.9,-0.5],[121.8,-0.5],[121.7,-0.5],[121.7,-0.4]]] },
  'Bali': { poly: [[115.5,-8.7],[115.6,-8.7],[115.6,-8.8]], extras: [[[115.5,-8.2],[115.7,-8.4],[115.6,-8.5],[115.3,-8.6],[115.3,-8.7],[115.2,-8.8],[115.1,-8.8],[115.1,-8.7],[115.1,-8.6],[115.0,-8.5],[114.8,-8.4],[114.7,-8.4],[114.6,-8.4],[114.6,-8.3],[114.5,-8.3],[114.5,-8.2],[114.5,-8.1],[114.6,-8.1],[114.8,-8.2],[114.9,-8.2],[115.0,-8.2],[115.2,-8.1],[115.3,-8.1],[115.4,-8.2]]] },
  'Nusa Tenggara Barat': { poly: [[119.0,-8.5],[119.0,-8.6],[119.1,-8.6],[119.1,-8.7],[119.0,-8.7],[118.9,-8.7],[118.8,-8.7],[118.7,-8.7],[118.8,-8.8],[118.7,-8.8],[118.5,-8.9],[118.4,-8.9],[118.4,-8.8],[118.4,-8.7],[118.2,-8.8],[118.1,-8.9],[117.9,-8.9],[117.8,-8.9],[117.7,-8.9],[117.5,-9.0],[117.4,-9.0],[117.3,-9.0],[117.2,-9.0],[117.2,-9.1],[117.1,-9.1],[117.0,-9.1],[116.9,-9.0],[116.8,-9.0],[116.8,-8.9],[116.8,-8.8],[116.8,-8.7],[116.8,-8.6],[116.8,-8.5],[116.9,-8.5],[117.0,-8.5],[117.1,-8.4],[117.2,-8.4],[117.4,-8.4],[117.6,-8.4],[117.6,-8.5],[117.7,-8.6],[117.8,-8.7],[117.9,-8.7],[118.0,-8.7],[118.1,-8.7],[118.2,-8.7],[118.2,-8.6],[118.2,-8.5],[118.1,-8.5],[118.0,-8.5],[117.8,-8.3],[117.7,-8.2],[117.8,-8.1],[117.9,-8.1],[118.1,-8.1],[118.2,-8.2],[118.2,-8.3],[118.3,-8.4],[118.4,-8.3],[118.5,-8.3],[118.6,-8.3],[118.7,-8.3],[118.7,-8.4],[118.7,-8.3],[118.8,-8.3],[118.9,-8.3],[119.0,-8.3]], extras: [[[117.5,-8.2],[117.7,-8.1],[117.7,-8.2],[117.6,-8.4],[117.5,-8.4],[117.5,-8.3]],[[116.4,-8.2],[116.6,-8.3],[116.7,-8.3],[116.7,-8.4],[116.6,-8.6],[116.5,-8.8],[116.6,-8.9],[116.4,-8.9],[116.3,-8.9],[116.2,-8.9],[116.0,-8.9],[115.9,-8.8],[115.9,-8.7],[115.9,-8.8],[116.0,-8.8],[116.1,-8.7],[116.1,-8.6],[116.1,-8.4],[116.2,-8.3],[116.3,-8.2]],[[119.0,-8.2],[119.1,-8.1],[119.1,-8.2]]] },
  'Nusa Tenggara Timur': { poly: [[124.2,-8.2],[124.3,-8.2],[124.3,-8.3],[124.2,-8.4],[124.2,-8.5],[124.1,-8.5],[124.1,-8.6],[124.0,-8.4],[123.9,-8.4],[124.0,-8.4],[124.0,-8.3],[124.1,-8.3],[124.1,-8.4]], extras: [[[123.3,-10.5],[123.4,-10.5],[123.4,-10.6],[123.4,-10.7],[123.3,-10.7],[123.2,-10.8],[123.0,-10.9],[122.9,-10.9],[122.8,-10.9],[122.8,-10.8],[123.1,-10.7],[123.1,-10.6]],[[124.0,-9.3],[124.1,-9.4],[124.3,-9.4],[124.4,-9.3],[124.4,-9.2],[124.6,-9.2],[124.6,-9.1],[124.7,-9.1],[124.9,-9.0],[124.9,-8.9],[124.9,-9.0],[124.9,-9.1],[125.0,-9.1],[125.1,-9.0],[125.1,-9.1],[125.1,-9.2],[125.0,-9.2],[125.0,-9.3],[125.0,-9.4],[125.1,-9.5],[125.0,-9.6],[125.0,-9.7],[124.8,-9.8],[124.7,-9.9],[124.6,-10.0],[124.5,-10.1],[124.4,-10.1],[124.3,-10.2],[124.2,-10.2],[124.0,-10.3],[123.9,-10.3],[123.7,-10.3],[123.6,-10.3],[123.6,-10.2],[123.7,-10.1],[123.6,-10.0],[123.6,-9.8],[123.7,-9.7],[123.7,-9.6],[123.9,-9.5],[124.0,-9.4]],[[123.4,-10.2],[123.5,-10.1],[123.5,-10.2],[123.4,-10.2],[123.4,-10.3],[123.3,-10.3]],[[121.8,-10.5],[121.9,-10.4],[122.0,-10.4],[122.0,-10.5],[121.9,-10.6],[121.8,-10.6],[121.7,-10.6]],[[123.2,-8.2],[123.3,-8.3],[123.3,-8.4],[123.0,-8.4],[123.0,-8.3],[123.1,-8.3]],[[123.0,-8.4],[123.1,-8.4],[123.1,-8.5],[123.2,-8.5],[123.0,-8.5],[122.9,-8.6],[122.9,-8.5]],[[119.5,-8.5],[119.6,-8.5],[119.6,-8.6],[119.5,-8.6],[119.4,-8.7],[119.5,-8.7],[119.4,-8.8],[119.4,-8.7],[119.4,-8.6],[119.4,-8.5],[119.4,-8.4]],[[120.7,-9.9],[120.8,-10.0],[120.8,-10.1],[120.7,-10.2],[120.6,-10.2],[120.4,-10.3],[120.3,-10.2],[120.1,-10.2],[120.1,-10.1],[120.0,-10.0],[119.9,-10.0],[119.8,-9.9],[119.6,-9.8],[119.5,-9.8],[119.4,-9.8],[119.1,-9.7],[119.0,-9.7],[119.0,-9.6],[119.0,-9.5],[119.0,-9.4],[119.2,-9.4],[119.3,-9.4],[119.4,-9.4],[119.6,-9.4],[119.8,-9.4],[119.9,-9.4],[119.9,-9.3],[120.0,-9.3],[120.0,-9.4],[120.1,-9.4],[120.2,-9.5],[120.3,-9.6],[120.4,-9.7],[120.4,-9.6],[120.5,-9.7],[120.6,-9.7],[120.6,-9.8]],[[123.0,-8.2],[123.0,-8.3],[123.0,-8.4],[122.9,-8.4],[122.8,-8.5],[122.8,-8.6],[122.6,-8.6],[122.6,-8.7],[122.5,-8.7],[122.4,-8.7],[122.3,-8.7],[122.2,-8.7],[122.1,-8.7],[121.8,-8.9],[121.7,-8.9],[121.6,-8.9],[121.6,-8.8],[121.5,-8.8],[121.4,-8.8],[121.3,-8.9],[121.2,-8.9],[121.1,-8.9],[121.0,-8.9],[120.8,-8.8],[120.6,-8.8],[120.3,-8.8],[120.1,-8.8],[120.0,-8.8],[119.9,-8.9],[119.9,-8.8],[119.8,-8.8],[119.8,-8.7],[119.8,-8.6],[119.8,-8.5],[119.9,-8.5],[119.9,-8.4],[120.0,-8.4],[120.1,-8.4],[120.2,-8.3],[120.4,-8.3],[120.4,-8.2],[120.5,-8.3],[120.6,-8.2],[120.7,-8.3],[120.8,-8.3],[120.9,-8.3],[121.0,-8.4],[121.1,-8.4],[121.3,-8.5],[121.4,-8.6],[121.5,-8.6],[121.6,-8.5],[121.7,-8.5],[121.9,-8.5],[122.0,-8.5],[122.1,-8.5],[122.3,-8.6],[122.4,-8.6],[122.5,-8.6],[122.5,-8.5],[122.6,-8.4],[122.8,-8.4],[122.9,-8.3],[122.9,-8.2],[122.8,-8.2],[122.8,-8.1],[122.9,-8.1]],[[124.8,-8.2],[124.9,-8.2],[125.1,-8.2],[125.1,-8.3],[125.1,-8.4],[124.4,-8.4],[124.4,-8.3],[124.4,-8.2],[124.5,-8.1],[124.6,-8.1],[124.6,-8.2],[124.7,-8.2]]] },
  'Papua': { poly: [[134.9,-4.3],[135.3,-3.8],[134.3,-3.4],[134.3,-3.3],[134.3,-3.2],[134.5,-3.1],[134.4,-3.0],[134.7,-2.8],[134.7,-2.9],[134.8,-2.9],[134.9,-3.0],[134.9,-3.1],[134.9,-3.2],[135.0,-3.3],[135.1,-3.3],[135.3,-3.4],[135.4,-3.4],[135.5,-3.3],[135.6,-3.3],[135.6,-3.2],[135.9,-3.0],[135.9,-2.9],[136.0,-2.8],[136.0,-2.7],[136.2,-2.6],[136.3,-2.5],[136.3,-2.4],[136.4,-2.3],[136.6,-2.2],[136.8,-2.2],[137.1,-2.1],[137.2,-2.0],[137.1,-1.9],[137.1,-1.8],[137.2,-1.8],[137.4,-1.7],[137.6,-1.6],[137.8,-1.5],[137.9,-1.5],[138.0,-1.6],[138.1,-1.6],[138.6,-1.8],[138.7,-1.8],[138.8,-1.9],[138.9,-2.0],[139.0,-2.0],[139.1,-2.0],[139.3,-2.1],[139.5,-2.2],[139.8,-2.3],[139.9,-2.4],[140.2,-2.4],[140.3,-2.4],[140.6,-2.4],[140.7,-2.5],[140.7,-2.6],[141.0,-2.6],[141.0,-2.8],[141.0,-3.0],[141.0,-3.2],[141.0,-3.4],[141.0,-3.6],[141.0,-3.8],[141.0,-4.0],[141.0,-4.2],[141.0,-4.4],[141.0,-4.6],[141.0,-4.8],[141.0,-5.0],[141.0,-5.2],[141.0,-5.4],[141.0,-5.6],[141.0,-5.9],[141.0,-6.1],[141.0,-6.3],[140.9,-6.5],[140.9,-6.6],[140.9,-6.7],[140.9,-6.8],[141.0,-6.9],[141.0,-7.1],[141.0,-7.3],[141.0,-7.5],[141.0,-7.7],[141.0,-7.9],[141.0,-8.1],[141.0,-8.3],[141.0,-8.5],[141.0,-8.7],[141.0,-8.9],[141.0,-9.1],[140.9,-9.1],[140.8,-9.0],[140.7,-8.8],[140.6,-8.7],[140.5,-8.6],[140.1,-8.3],[140.0,-8.2],[140.0,-8.1],[140.1,-7.9],[140.0,-8.0],[139.9,-8.1],[139.8,-8.1],[139.6,-8.1],[139.5,-8.2],[139.4,-8.2],[139.3,-8.2],[139.3,-8.1],[139.3,-8.0],[139.2,-8.0],[139.2,-8.1],[139.1,-8.1],[138.9,-8.3],[138.9,-8.2],[138.9,-8.1],[138.9,-8.0],[138.9,-7.9],[139.0,-7.8],[139.0,-7.7],[139.1,-7.6],[139.0,-7.5],[138.9,-7.5],[138.9,-7.4],[138.9,-7.3],[138.8,-7.3],[138.7,-7.3],[138.8,-7.2],[138.9,-7.2],[139.0,-7.2],[139.1,-7.2],[139.2,-7.2],[139.1,-7.2],[139.0,-7.2],[138.8,-7.1],[138.7,-7.1],[138.6,-6.9],[138.7,-6.9],[138.9,-6.9],[138.8,-6.8],[138.7,-6.7],[138.7,-6.6],[138.6,-6.6],[138.5,-6.5],[138.4,-6.3],[138.4,-6.1],[138.3,-5.9],[138.4,-5.8],[138.3,-5.8],[138.2,-5.8],[138.2,-5.7],[138.3,-5.7],[138.2,-5.7],[138.1,-5.7],[138.1,-5.6],[138.1,-5.5],[138.0,-5.4],[137.9,-5.4],[137.9,-5.3],[137.8,-5.4],[137.8,-5.3],[137.3,-5.0],[137.3,-4.9],[137.2,-5.0],[137.1,-5.0],[137.1,-4.9],[137.0,-4.9],[136.9,-4.9],[136.6,-4.8],[136.4,-4.7],[136.2,-4.7],[136.1,-4.6],[136.0,-4.5],[135.7,-4.5],[135.5,-4.4],[135.4,-4.4],[135.3,-4.5],[135.2,-4.5]], extras: [[[134.9,-4.3],[134.8,-4.2],[134.7,-4.1],[134.7,-4.0],[134.9,-3.9],[134.8,-3.9],[134.7,-3.9],[134.6,-4.0],[134.5,-4.0],[134.5,-3.9],[134.4,-3.9],[134.3,-3.9],[134.2,-3.9],[134.2,-3.8],[134.1,-3.8],[134.0,-3.8],[133.9,-3.8],[133.9,-3.7],[133.8,-3.6],[133.7,-3.6],[133.7,-3.5],[133.7,-3.3],[133.7,-3.2],[133.8,-3.1],[133.8,-3.0],[133.7,-3.1],[133.7,-3.2],[133.7,-3.4],[133.6,-3.4],[133.5,-3.4],[133.5,-3.5],[133.5,-3.6],[133.4,-3.7],[133.4,-3.8],[133.4,-3.9],[133.2,-4.1],[133.1,-4.1],[133.0,-4.1],[132.9,-4.1],[132.9,-4.0],[132.8,-3.9],[132.8,-3.8],[132.8,-3.7],[132.9,-3.6],[132.8,-3.4],[132.8,-3.3],[132.6,-3.1],[132.3,-3.0],[132.3,-2.9],[132.1,-2.9],[132.0,-2.9],[132.0,-2.8],[132.1,-2.8],[132.2,-2.7],[132.3,-2.7],[132.6,-2.7],[132.7,-2.8],[132.9,-2.7],[133.0,-2.5],[133.1,-2.5],[133.2,-2.4],[133.3,-2.5],[133.4,-2.5],[133.5,-2.5],[133.6,-2.5],[133.7,-2.6],[133.7,-2.5],[133.8,-2.5],[133.8,-2.4],[133.9,-2.4],[133.9,-2.3],[133.8,-2.3],[133.8,-2.2],[133.9,-2.2],[133.9,-2.1],[133.7,-2.2],[133.5,-2.2],[133.4,-2.2],[133.2,-2.2],[133.0,-2.3],[132.9,-2.3],[132.6,-2.2],[132.5,-2.2],[132.4,-2.2],[132.3,-2.2],[132.2,-2.2],[132.1,-2.1],[132.1,-2.0],[132.0,-2.0],[132.0,-1.9],[131.9,-1.7],[131.9,-1.6],[131.8,-1.6],[131.7,-1.5],[131.3,-1.4],[131.2,-1.4],[131.1,-1.5],[131.1,-1.4],[131.0,-1.4],[131.0,-1.3],[131.1,-1.2],[131.2,-1.2],[131.3,-1.0],[131.3,-0.9],[131.3,-0.8],[131.5,-0.8],[131.8,-0.7],[131.9,-0.7],[132.0,-0.6],[132.0,-0.5],[132.1,-0.5],[132.4,-0.4],[132.5,-0.3],[132.6,-0.4],[132.9,-0.4],[133.1,-0.5],[133.3,-0.6],[133.5,-0.7],[133.7,-0.7],[133.9,-0.7],[134.0,-0.7],[134.0,-0.8],[134.1,-0.8],[134.1,-0.9],[134.1,-1.0],[134.1,-1.1],[134.2,-1.2],[134.2,-1.3],[134.3,-1.4],[134.2,-1.5],[134.1,-1.6],[134.1,-1.7],[134.1,-1.8],[134.1,-2.0],[134.1,-2.1],[134.2,-2.2],[134.2,-2.3],[134.4,-2.6],[134.5,-2.8],[134.5,-2.7],[134.5,-2.6],[134.5,-2.5],[134.6,-2.5],[134.6,-2.6],[134.6,-2.7],[134.7,-2.8],[134.4,-3.0],[134.5,-3.1],[134.3,-3.2],[134.3,-3.3],[134.3,-3.4],[135.3,-3.8]],[[131.0,-8.1],[131.1,-8.1],[131.2,-8.1],[131.0,-8.2],[130.9,-8.2],[130.9,-8.3],[130.8,-8.3]],[[134.8,-6.4],[134.8,-6.3],[134.9,-6.3]],[[133.0,-5.6],[133.1,-5.3],[133.2,-5.3],[133.1,-5.6],[133.0,-5.7],[132.9,-5.9],[132.8,-6.0],[132.9,-5.8],[132.9,-5.7]],[[134.4,-2.0],[134.4,-2.1],[134.3,-2.1]],[[132.7,-5.7],[132.8,-5.8],[132.8,-5.9],[132.7,-5.9],[132.7,-5.7],[132.6,-5.6],[132.7,-5.6]],[[134.5,-6.5],[134.5,-6.6],[134.4,-6.7],[134.4,-6.8],[134.3,-6.8],[134.2,-6.9],[134.1,-6.8],[134.1,-6.5],[134.2,-6.5],[134.1,-6.4],[134.1,-6.3],[134.1,-6.2],[134.2,-6.2],[134.3,-6.3],[134.4,-6.4],[134.5,-6.4]],[[136.3,-1.1],[136.4,-1.1],[136.3,-1.2],[136.2,-1.2],[136.1,-1.2],[136.0,-1.2],[135.9,-1.2],[135.8,-1.1],[135.8,-1.0],[135.7,-0.8],[135.6,-0.9],[135.5,-0.8],[135.4,-0.8],[135.4,-0.7],[135.6,-0.7],[135.7,-0.7],[135.8,-0.7],[135.9,-0.7],[136.1,-0.9],[136.2,-1.0]],[[134.6,-6.7],[134.7,-6.7],[134.7,-6.6],[134.7,-6.7],[134.7,-6.8]],[[127.4,-7.5],[127.5,-7.5],[127.5,-7.6],[127.4,-7.6]],[[130.4,-1.8],[130.4,-1.9],[130.4,-2.0],[130.3,-2.0],[130.2,-2.0],[130.1,-2.1],[130.1,-2.0],[129.9,-2.0],[129.8,-1.9],[129.7,-1.9],[130.0,-1.8],[130.1,-1.7],[130.2,-1.7],[130.3,-1.7],[130.4,-1.7]],[[131.3,-0.1],[131.3,-0.2],[131.3,-0.3],[131.3,-0.4],[131.2,-0.4],[131.2,-0.3],[131.1,-0.3],[131.0,-0.4],[130.9,-0.3],[130.8,-0.2],[130.7,-0.1],[130.6,-0.1],[130.7,-0.2],[130.8,-0.3],[130.9,-0.3],[130.9,-0.4],[130.8,-0.4],[130.7,-0.4],[130.7,-0.3],[130.6,-0.3],[130.6,-0.4],[130.5,-0.3],[130.3,-0.3],[130.2,-0.2],[130.3,-0.2],[130.3,-0.1],[130.4,-0.1],[130.5,-0.1],[130.6,-0.0],[130.7,-0.0],[130.8,-0.0],[131.0,-0.0]],[[133.5,-4.2],[133.6,-4.2],[133.6,-4.3],[133.5,-4.3],[133.3,-4.2],[133.3,-4.1]],[[126.7,-7.7],[126.8,-7.7],[126.7,-7.8],[126.6,-7.8],[126.5,-7.9],[126.5,-8.0],[126.3,-7.9],[126.2,-7.9],[126.1,-7.9],[126.0,-7.9],[125.8,-8.0],[125.8,-7.9],[125.8,-7.8],[126.0,-7.7],[126.1,-7.7],[126.2,-7.7],[126.4,-7.7],[126.5,-7.6],[126.6,-7.6]],[[138.8,-7.4],[138.9,-7.5],[139.0,-7.6],[139.0,-7.7],[138.9,-7.9],[138.8,-8.1],[138.6,-8.2],[138.5,-8.3],[138.3,-8.4],[138.0,-8.4],[137.9,-8.4],[137.7,-8.4],[137.7,-8.3],[137.8,-7.9],[138.0,-7.6],[138.1,-7.6],[138.2,-7.5],[138.3,-7.4],[138.5,-7.4]],[[130.8,-3.4],[130.8,-3.5],[130.9,-3.6],[130.8,-3.9],[130.6,-3.7],[130.4,-3.6],[130.3,-3.6],[130.0,-3.5],[130.0,-3.4],[129.8,-3.3],[129.6,-3.3],[129.5,-3.3],[129.5,-3.4],[129.5,-3.5],[129.3,-3.4],[129.2,-3.4],[129.1,-3.3],[129.0,-3.3],[129.0,-3.2],[128.9,-3.2],[128.8,-3.3],[128.7,-3.4],[128.6,-3.4],[128.5,-3.4],[128.4,-3.4],[128.3,-3.2],[128.2,-3.2],[128.1,-3.2],[128.0,-3.3],[128.0,-3.4],[127.9,-3.5],[127.9,-3.4],[127.9,-3.3],[127.9,-3.2],[128.1,-2.9],[128.2,-2.9],[128.6,-2.8],[128.8,-2.9],[128.9,-2.8],[129.0,-2.8],[129.1,-2.8],[129.1,-2.9],[129.2,-2.9],[129.3,-2.9],[129.4,-2.8],[129.5,-2.8],[129.6,-2.8],[129.8,-2.9],[130.0,-3.0],[130.1,-3.0],[130.3,-3.0],[130.4,-3.0],[130.6,-3.1],[130.6,-3.2],[130.6,-3.3],[130.7,-3.4]],[[128.0,-8.1],[128.1,-8.1],[128.1,-8.2],[128.0,-8.3],[127.8,-8.2],[127.8,-8.1]],[[127.2,-3.3],[127.2,-3.4],[127.2,-3.5],[127.2,-3.6],[127.1,-3.7],[126.9,-3.8],[126.8,-3.8],[126.7,-3.8],[126.5,-3.8],[126.4,-3.7],[126.2,-3.6],[126.1,-3.5],[126.1,-3.4],[126.0,-3.4],[126.0,-3.2],[126.1,-3.1],[126.2,-3.1],[126.3,-3.1],[126.6,-3.1],[126.8,-3.1],[126.9,-3.1],[127.0,-3.2],[127.1,-3.2],[127.1,-3.3]],[[131.7,-7.1],[131.7,-7.2],[131.6,-7.3],[131.7,-7.4],[131.6,-7.6],[131.6,-7.7],[131.5,-7.7],[131.5,-7.8],[131.4,-7.9],[131.3,-7.9],[131.3,-8.0],[131.2,-8.0],[131.1,-8.0],[131.1,-7.9],[131.1,-7.8],[131.1,-7.7],[131.2,-7.7],[131.2,-7.6],[131.3,-7.5],[131.3,-7.4],[131.4,-7.3],[131.5,-7.3],[131.5,-7.2],[131.6,-7.1]],[[136.7,-1.7],[136.8,-1.8],[136.9,-1.8],[136.7,-1.8],[136.6,-1.9],[136.5,-1.9],[136.3,-1.9],[136.2,-1.9],[136.0,-1.8],[135.9,-1.8],[135.5,-1.7],[135.5,-1.6],[135.9,-1.6],[136.0,-1.6],[136.2,-1.7],[136.4,-1.7]],[[138.8,-8.2],[138.9,-8.3],[138.9,-8.4],[138.8,-8.4],[138.6,-8.4],[138.6,-8.3],[138.7,-8.2]],[[129.7,-7.8],[129.8,-7.8],[129.8,-7.9],[129.8,-8.0],[129.7,-8.0],[129.6,-7.9],[129.6,-7.8]],[[131.9,-7.1],[132.0,-7.2],[132.0,-7.3],[131.9,-7.2],[131.8,-7.2],[131.8,-7.1]],[[128.6,-7.1],[128.7,-7.1],[128.7,-7.2],[128.6,-7.2],[128.5,-7.1]],[[134.7,-6.5],[134.7,-6.6],[134.6,-6.5]],[[128.5,-3.5],[128.6,-3.6],[128.4,-3.6],[128.4,-3.5]],[[128.7,-3.5],[128.7,-3.6],[128.6,-3.6],[128.6,-3.5]],[[127.6,-3.3],[127.6,-3.4],[127.5,-3.3]],[[131.0,-0.9],[131.1,-1.0],[131.0,-1.2],[131.0,-1.3],[130.8,-1.3],[130.7,-1.2],[130.7,-1.1],[130.7,-1.0],[130.9,-0.9]],[[127.8,-3.0],[127.9,-3.0],[128.0,-2.9],[127.9,-3.0]],[[130.8,-0.8],[130.9,-0.8],[130.8,-0.9],[130.4,-0.9],[130.5,-0.9],[130.5,-0.8],[130.6,-0.8],[130.7,-0.8]],[[135.0,-1.0],[135.0,-1.1],[134.9,-1.1],[134.8,-1.0],[134.9,-0.9],[134.9,-1.0]],[[130.6,-0.4],[130.7,-0.4],[130.7,-0.5],[130.6,-0.5],[130.5,-0.5],[130.5,-0.4]],[[134.7,-6.2],[134.7,-6.3],[134.6,-6.4],[134.4,-6.3],[134.3,-6.2],[134.2,-6.1],[134.2,-6.0],[134.3,-6.0],[134.3,-5.8],[134.2,-5.7],[134.3,-5.7],[134.5,-5.6],[134.5,-5.5],[134.5,-5.4],[134.6,-5.4],[134.6,-5.5],[134.7,-5.5],[134.6,-5.6],[134.7,-5.6],[134.7,-5.7],[134.7,-5.8],[134.8,-5.9],[134.7,-5.9],[134.8,-6.1],[134.8,-6.2]]] },
};
// Daratan sekitar (latar, tidak interaktif): Semenanjung Malaya, Borneo
// utara, Papua Nugini, Mindanao selatan.
const MAP_BG_LAND = [
  [[99.5, 6.5], [101.0, 6.0], [102.5, 4.5], [103.8, 2.5], [104.3, 1.5], [103.5, 1.3], [102.0, 2.0], [100.5, 3.5], [99.8, 5.0]],
  [[109.0, 1.2], [111.0, 2.0], [113.0, 3.2], [115.0, 4.5], [116.5, 6.5], [117.6, 6.2], [116.5, 4.8], [115.0, 3.5], [113.0, 2.2], [111.0, 1.4]],
  [[141.0, -2.7], [143.0, -3.0], [145.0, -4.2], [146.0, -6.0], [144.0, -8.0], [142.0, -8.5], [141.0, -6.0]],
  [[124.5, 5.8], [126.0, 5.9], [126.5, 4.6], [125.2, 4.2], [124.3, 5.0]],
];
// Warna negara (deterministik dari id negara — bendera ditentukan parlemen
// nanti, jadi warna saja yang membedakan negara di peta).
// Palet Dark Gold v8.0.0: keluarga EMAS (dari --gold #d9a441 sampai
// --gold-bright #f2c14e dan rona emas gelap) — negara tetap beda warna,
// tapi tetap dalam satu keluarga emas di atas peta gelap.
const COUNTRY_COLORS = ['#d9a441', '#f2c14e', '#b8862f', '#e8c87a', '#8a6d2b', '#c99327', '#f5d67a', '#a07c2c'];
const countryColor = (id) => COUNTRY_COLORS[((Number(id) || 1) - 1) % COUNTRY_COLORS.length];
// Label wilayah kecil digeser supaya tidak menumpuk poligon tetangga.
const MAP_LABEL_DY = { 'Jakarta': -16, 'Bali': 26, 'Kepulauan Riau': -15, 'Nusa Tenggara Barat': 12, 'Jawa Barat': -14, 'Jawa Tengah': 2, 'Jawa Timur': 16, 'Kalimantan Selatan': -10, 'Sulawesi Selatan': 8 };
// Wilayah kecil (Jakarta, Bali, Kepri) dapat lingkaran klik tak terlihat
// supaya tetap mudah diketuk di HP.
const MAP_SMALL = new Set(['Jakarta', 'Bali', 'Kepulauan Riau']);

// ---------- PENEGAKAN HUKUM (v7.0.1) ----------
// Halaman pusat: kendaraan + bahan bakar, korupsi (pejabat), KPK/Polisi/
// Petugas Pajak (pengajuan), antrean admin. TIDAK ADA penangkapan atau
// penyitaan yang berlaku dari halaman ini — semua pengajuan menunggu
// keputusan admin (satu-satunya jalan: POST /api/admin/law/requests/:id/
// decision, lihat src/api-law.js).
ROUTES.law = async () => {
  const d = await api('/api/law/status');
  const isAdmin = !!ME.user?.is_admin;
  const jailed = d.jailedUntil && d.jailedUntil > Date.now();
  const jobLabel = d.jobKind === 'polisi' ? 'Polisi' : d.jobKind === 'kpk' ? 'Agen KPK' : d.jobKind === 'pajak' ? 'Petugas Pajak' : null;
  let acts = [];
  try { acts = (await api('/api/law/corruption')).acts || []; } catch { /* bukan KPK/polisi/pejabat: daftar kosong */ }
  let adminQueue = [];
  if (isAdmin) { try { adminQueue = (await api('/api/admin/law/requests')).requests || []; } catch { /* abaikan */ } }
  const reqChip = (s) => s === 'menunggu' ? '⏳ MENUNGGU ADMIN' : s === 'disetujui' ? '✅ DISETUJUI' : '❌ DITOLAK';
  const resolveTarget = async (username) => {
    const p = await api('/api/profile/' + encodeURIComponent(username.trim()));
    return p.profile.citizen_id;
  };
  $('#page').innerHTML = page('PENEGAKAN HUKUM', 'Korupsi, KPK, polisi, pajak, penjara, mobil & pesawat. Penangkapan dan penyitaan HANYA berlaku setelah admin menyetujui.', `
  ${jailed ? `<div class="panel"><h3>🚔 ${t('law.jailed')}</h3><p>Bebas <b>${fmtDateTime(d.jailedUntil)}</b> — selama itu kamu tidak bisa kerja, chat, pasar, atau bepergian. Admin bisa membebaskan lebih awal.</p></div>` : ''}
  ${d.pendingAgainstMe?.length ? `<div class="panel"><h3>⚠️ PENGAJUAN TERHADAPMU</h3>${d.pendingAgainstMe.map((q) => `<div class="kv"><span class="k">${q.kind === 'tangkap' ? 'Penangkapan' : `Penyitaan ${fmtRp(q.amount_usd || 0)}`} — oleh ${esc(q.requester_name)}</span><span class="v">${reqChip(q.status)}</span></div><p class="muted small">${esc(q.reason || '')} — keputusan ada di tangan admin.</p>`).join('')}</div>` : ''}
  <div class="panel"><h3>🚗 ${t('law.vehicles')}</h3>
    <div class="kv"><span class="k">🚗 Mobil</span><span class="v">${d.hasCar ? '✓ Punya — bepergian satu pulau tanpa tiket, pakai Bensin atau Pertamax (Pertamax 25% lebih cepat)' : 'Belum punya'}</span></div>
    ${d.hasCar ? `<div class="kv"><span class="k">💰 ${t('law.vehicleValue')} mobil</span><span class="v">${fmt(d.carGoldPrice || 500)} emas × ${fmtRp(d.goldFxRate)}/emas = ${fmtRp(d.carValueUsd)}</span></div>
    <div class="kv"><span class="k">💰 ${t('law.vehicleTax')} mobil</span><span class="v">${(!d.carTaxUntil || d.carTaxUntil <= Date.now()) ? '⚠️ ' + t('law.taxOverdue') : '✅ ' + t('law.taxPaidUntil') + ' ' + fmtDateTime(d.carTaxUntil)} · ${ME.regionCurrency ? fmtLocal(d.carTaxPerWeek, ME.regionCurrency) : fmtRp(d.carTaxPerWeek)}/minggu</span></div>
    <div class="row"><select id="car-tax-weeks" aria-label="Jumlah minggu pajak mobil"><option value="1">1 minggu · ${ME.regionCurrency ? fmtLocal(d.carTaxPerWeek, ME.regionCurrency) : fmtRp(d.carTaxPerWeek)}</option><option value="2">2 minggu · ${ME.regionCurrency ? fmtLocal((d.carTaxPerWeek || 0) * 2, ME.regionCurrency) : fmtRp((d.carTaxPerWeek || 0) * 2)}</option><option value="4">4 minggu · ${ME.regionCurrency ? fmtLocal((d.carTaxPerWeek || 0) * 4, ME.regionCurrency) : fmtRp((d.carTaxPerWeek || 0) * 4)}</option></select><button class="btn-gold btn-sm" id="btn-pay-car-tax">${t('law.payTax')}</button></div>` : `<button class="btn-gold btn-sm" id="btn-buy-car">${t('law.buyCar')}</button>`}
    <div class="kv"><span class="k">✈️ Pesawat</span><span class="v">${d.hasPlane ? '✓ Punya — bepergian antar-pulau tanpa tiket, pakai Avtur' : 'Belum punya'}</span></div>
    ${d.hasPlane ? `<div class="kv"><span class="k">💰 ${t('law.vehicleValue')} pesawat</span><span class="v">${fmt(d.planeGoldPrice || 2000)} emas × ${fmtRp(d.goldFxRate)}/emas = ${fmtRp(d.planeValueUsd)}</span></div>
    <div class="kv"><span class="k">💰 ${t('law.vehicleTax')} pesawat</span><span class="v">${(!d.planeTaxUntil || d.planeTaxUntil <= Date.now()) ? '⚠️ ' + t('law.taxOverdue') : '✅ ' + t('law.taxPaidUntil') + ' ' + fmtDateTime(d.planeTaxUntil)} · ${ME.regionCurrency ? fmtLocal(d.planeTaxPerWeek, ME.regionCurrency) : fmtRp(d.planeTaxPerWeek)}/minggu</span></div>
    <div class="row"><select id="plane-tax-weeks" aria-label="Jumlah minggu pajak pesawat"><option value="1">1 minggu · ${ME.regionCurrency ? fmtLocal(d.planeTaxPerWeek, ME.regionCurrency) : fmtRp(d.planeTaxPerWeek)}</option><option value="2">2 minggu · ${ME.regionCurrency ? fmtLocal((d.planeTaxPerWeek || 0) * 2, ME.regionCurrency) : fmtRp((d.planeTaxPerWeek || 0) * 2)}</option><option value="4">4 minggu · ${ME.regionCurrency ? fmtLocal((d.planeTaxPerWeek || 0) * 4, ME.regionCurrency) : fmtRp((d.planeTaxPerWeek || 0) * 4)}</option></select><button class="btn-gold btn-sm" id="btn-pay-plane-tax">${t('law.payTax')}</button></div>` : `<button class="btn-gold btn-sm" id="btn-buy-plane">${t('law.buyPlane')}</button>`}
    <div class="kv"><span class="k">📈 ${t('law.goldRate')}</span><span class="v">${fmtRp(d.goldFxRate)}/emas${d.goldFxRateFallback ? ' · ' + t('law.fxRateFallback') : ' · ' + t('law.fxRateMid')}</span></div>
    <p class="muted small">Kendaraan dibeli sekali, selamanya. Perjalanan memakai 1 unit bahan bakar per 5 menit waktu tempuh aktual (dibulatkan ke atas). Pertamax 25% lebih cepat dari Bensin. ${t('law.vehicleTaxNote')}</p>
  </div>
  <div class="panel"><h3>⛽ ${t('law.fuel')}</h3>
    <div class="kv"><span class="k">Bensin (mobil)</span><span class="v">${fmt(d.bensin || 0)} unit · Rp10.000/unit</span></div>
    <div class="kv"><span class="k">Pertamax (mobil, 25% lebih cepat)</span><span class="v">${fmt(d.pertamax || 0)} unit · Rp18.000/unit</span></div>
    <div class="kv"><span class="k">Avtur (pesawat)</span><span class="v">${fmt(d.avtur || 0)} unit · Rp23.315/unit</span></div>
    <div class="row"><input id="fuel-qty-bensin" type="number" min="1" max="1000" value="10" style="width:90px" aria-label="Jumlah Bensin"><button class="btn-gold btn-sm" id="btn-fuel-bensin">Beli Bensin</button></div>
    <div class="row"><input id="fuel-qty-pertamax" type="number" min="1" max="1000" value="10" style="width:90px" aria-label="Jumlah Pertamax"><button class="btn-gold btn-sm" id="btn-fuel-pertamax">Beli Pertamax</button></div>
    <div class="row"><input id="fuel-qty-avtur" type="number" min="1" max="1000" value="10" style="width:90px" aria-label="Jumlah Avtur"><button class="btn-gold btn-sm" id="btn-fuel-avtur">Beli Avtur</button></div>
  </div>
  <div class="panel"><h3>⚖️ PEKERJAAN PENEGAK HUKUM</h3>
    ${jobLabel ? `<p>Kamu: <b>${jobLabel}</b> — shift seperti biasa di #/jobs, plus kekuasaan khusus di bawah.</p>` : `<p class="muted">Kamu bukan penegak hukum. Lamar Polisi / Agen KPK / Petugas Pajak di #/jobs (Level 5+, 20 kursi per wilayah).</p><button class="btn-gold btn-sm" data-goto="#/jobs">LIHAT LOWONGAN</button>`}
    ${d.officialRole ? `<p>👑 Kamu pejabat negara (<b>${esc(d.officialRole)}</b>) — bisa korupsi di bawah.</p>` : ''}
  </div>
  ${d.officialRole ? `<div class="panel"><h3>🕳️ ${t('law.corruption')}</h3>
    <p class="muted small">Ambil sebagian kas negara (${esc(d.country?.name || 'negara')}) — maks 5% kas ATAU Rp50.000 (mana yang lebih kecil), sekali per 24 jam. Peluang ketahuan langsung 30%; bila lolos, KPK bisa mengungkap lewat Audit Kas. Setiap aksi tercatat.</p>
    <div class="row"><input id="corrupt-amount" type="number" min="0" placeholder="Jumlah Rupiah (0 = maksimal)" style="width:220px" aria-label="Jumlah korupsi"><button class="btn-gold btn-sm" id="btn-corrupt">KORUPSI</button></div>
    ${acts.length ? `<h4>Riwayat korupsimu</h4>${acts.map((a) => `<div class="kv"><span class="k">${fmtRp(a.amount_usd)} · ${fmtDate(a.created_at)}</span><span class="v">${a.detected ? '🔍 TERUNGKAP' : '🕶️ Tersembunyi'}</span></div>`).join('')}` : ''}
  </div>` : ''}
  ${(d.jobKind === 'kpk' || d.jobKind === 'polisi') ? `<div class="panel"><h3>🔍 JEJAK KORUPSI (${esc(d.country?.name || 'negara')})</h3>
    ${d.jobKind === 'kpk' ? `<p class="muted small">Audit Kas: biaya 20 energi, jeda 12 jam — mengungkap SATU jejak korupsi tersembunyi bila ada.</p><button class="btn-gold btn-sm" id="btn-audit">AUDIT KAS</button>` : ''}
    ${acts.length ? acts.map((a) => `<div class="kv"><span class="k">${esc(a.official_name)} · ${fmtRp(a.amount_usd)} · ${fmtDate(a.created_at)}</span><span class="v">🔍 TERUNGKAP · jejak #${a.id}</span></div>`).join('') : '<p class="muted">Belum ada jejak korupsi terungkap.</p>'}
  </div>` : ''}
  ${(d.jobKind === 'polisi' || d.jobKind === 'kpk') ? `<div class="panel"><h3>🚔 AJUKAN PENANGKAPAN</h3>
    <p class="muted small">Target harus warga negaramu. Alasan minimal 10 karakter. Berlaku HANYA setelah admin menyetujui — target dipenjara 24 jam.</p>
    <div class="row"><input id="arrest-user" placeholder="Nama pemain target" aria-label="Nama pemain target"><input id="arrest-act" placeholder="Jejak korupsi # (opsional)" style="width:170px" aria-label="Jejak korupsi"></div>
    <div class="row"><input id="arrest-reason" placeholder="Alasan penangkapan (min. 10 karakter)" style="flex:1" aria-label="Alasan penangkapan"><button class="btn-gold btn-sm" id="btn-arrest">AJUKAN</button></div>
  </div>` : ''}
  ${d.jobKind === 'pajak' ? `<div class="panel"><h3>💰 AJUKAN PENYITAAN</h3>
    <p class="muted small">Target harus warga negaramu. Jumlah 1–Rp100.000. Uang yang disita (bila disetujui admin) masuk kas negara. Alasan minimal 10 karakter.</p>
    <div class="row"><input id="seize-user" placeholder="Nama pemain target" aria-label="Nama pemain target"><input id="seize-amount" type="number" min="1" max="100000" placeholder="Jumlah Rupiah" style="width:150px" aria-label="Jumlah sitaan"></div>
    <div class="row"><input id="seize-reason" placeholder="Alasan penyitaan (min. 10 karakter)" style="flex:1" aria-label="Alasan penyitaan"><button class="btn-gold btn-sm" id="btn-seize">AJUKAN</button></div>
  </div>` : ''}
  ${(d.jobKind === 'kpk' || d.jobKind === 'pajak' || isAdmin) ? `<div class="panel"><h3>🔍 ${t('law.inspect')}</h3>
    <p class="muted small">Agen KPK / Petugas Pajak memeriksa rekening warga NEGARAMU (admin: siapa saja). Lihat saldo, bank pilihan, deposito, dan riwayat transfer (dari siapa ke siapa). Setiap pemeriksaan dicatat di audit log.</p>
    <div class="row"><input id="inspect-user" placeholder="Nama pemain atau PL-ID (cth: PL-000123)" style="flex:1" aria-label="Nama pemain target"><button class="btn-gold btn-sm" id="btn-inspect">PERIKSA</button></div>
    <div id="inspect-result"></div>
  </div>` : ''}
  ${isAdmin ? `<div class="panel"><h3>📋 ${t('law.inspectLog')}</h3>
    <p class="muted small">Jejak pemeriksaan rekening (siapa memeriksa siapa, kapan).</p>
    <div id="inspect-log"><div role="status" aria-label="Memuat riwayat pemeriksaan"><span class="visually-hidden">Memuat…</span><div class="skel skel-p" style="width:70%"></div><div class="skel skel-p" style="width:55%"></div></div></div>
  </div>` : ''}
  ${d.myRequests?.length ? `<div class="panel"><h3>📋 ${t('law.requests')} — PENGAJUANMU</h3>${d.myRequests.map((q) => `<div class="kv"><span class="k">${q.kind === 'tangkap' ? 'Penangkapan' : `Penyitaan ${fmtRp(q.amount_usd || 0)}`} → ${esc(q.target_name)}</span><span class="v">${reqChip(q.status)}</span></div><p class="muted small">${esc(q.reason || '')} · ${fmtDate(q.created_at)}</p>`).join('')}</div>` : ''}
  ${isAdmin ? `<div class="panel"><h3>👑 ANTREAN ADMIN — PENANGKAPAN & PENYITAAN</h3>
    <p class="muted small">Hanya admin yang memberlakukan penangkapan/penyitaan. Setujui tangkap → target dipenjara 24 jam. Setujui sita → uang (maks saldo target) masuk kas negara pemohon.</p>
    ${adminQueue.length ? adminQueue.map((q) => `<div class="kv"><span class="k">${q.kind === 'tangkap' ? '🚔 Penangkapan' : `💰 Penyitaan ${fmtRp(q.amount_usd || 0)}`} → <b>${esc(q.target_name)}</b> · oleh ${esc(q.requester_name)} · ${esc(q.country_name || '')}</span><span class="v">${reqChip(q.status)}</span></div><p class="muted small">${esc(q.reason || '')} · ${fmtDate(q.created_at)}</p>${q.status === 'menunggu' ? `<div class="row"><button class="btn-gold btn-sm" data-law-decide="${q.id}:true">SETUJUI</button><button class="btn-ghost btn-sm" data-law-decide="${q.id}:false">TOLAK</button></div>` : ''}`).join('') : '<p class="muted">Antrean kosong.</p>'}
    <h4>Bebaskan tahanan lebih awal</h4>
    <div class="row"><input id="release-user" placeholder="Nama pemain tahanan" aria-label="Nama pemain tahanan"><button class="btn-gold btn-sm" id="btn-release">BEBASKAN</button></div>
  </div>` : ''}
  <div class="panel"><h3>📖 PANDUAN</h3><p class="muted small">Aturan lengkap ada di Buku Panduan — kategori Penegakan Hukum.</p><button class="btn-ghost btn-sm" data-goto="#/book">BUKA BUKU PANDUAN</button></div>`);
  const reload = async () => { await refreshMe(); route(); };
  $('#btn-buy-car')?.addEventListener('click', async () => { try { await post('/api/shop/car', {}); toast('Mobil dibeli! Bepergian satu pulau kini tanpa tiket (pakai Bensin). Pajak pertama jatuh tempo 7 hari lagi — lihat tarifnya di panel kendaraan.'); await reload(); } catch (e) { toast(e.message); } });
  $('#btn-buy-plane')?.addEventListener('click', async () => { try { await post('/api/shop/plane', {}); toast('Pesawat dibeli! Bepergian antar-pulau kini tanpa tiket (pakai Avtur). Pajak pertama jatuh tempo 7 hari lagi — lihat tarifnya di panel kendaraan.'); await reload(); } catch (e) { toast(e.message); } });
  // Pajak kendaraan (v7.0.38): bayar manual 1/2/4 minggu, Rupiah.
  const payVehicleTax = (vehicle, selectId) => async () => {
    try {
      const weeks = Number($(selectId)?.value || 1);
      const r = await post('/api/law/vehicle-tax/pay', { vehicle, weeks });
      toast(`Pajak ${vehicle === 'car' ? 'mobil' : 'pesawat'} dibayar ${r.weeks} minggu (${ME.regionCurrency ? fmtLocal(r.cost, ME.regionCurrency) : fmtRp(r.cost)}) — lunas sampai ${fmtDateTime(r.paidUntil)}.`);
      await reload();
    } catch (e) { toast(e.message); }
  };
  $('#btn-pay-car-tax')?.addEventListener('click', payVehicleTax('car', '#car-tax-weeks'));
  $('#btn-pay-plane-tax')?.addEventListener('click', payVehicleTax('plane', '#plane-tax-weeks'));
  const buyFuel = (kind, inputId) => async () => {
    try { const qty = Number($(inputId)?.value || 0); const r = await post('/api/shop/fuel', { kind, qty }); toast(`Beli ${r.qty} unit ${kind === 'bensin' ? 'Bensin' : kind === 'pertamax' ? 'Pertamax' : 'Avtur'} — ${ME.regionCurrency ? fmtLocal(r.cost, ME.regionCurrency) : fmtRp(r.cost)}.`); await reload(); }
    catch (e) { toast(e.message); }
  };
  $('#btn-fuel-bensin')?.addEventListener('click', buyFuel('bensin', '#fuel-qty-bensin'));
  $('#btn-fuel-pertamax')?.addEventListener('click', buyFuel('pertamax', '#fuel-qty-pertamax'));
  $('#btn-fuel-avtur')?.addEventListener('click', buyFuel('avtur', '#fuel-qty-avtur'));
  $('#btn-corrupt')?.addEventListener('click', async () => {
    try { const r = await post('/api/law/corrupt', { amount_usd: Number($('#corrupt-amount')?.value || 0) }); toast(r.detected ? `Korupsi ${fmtRp(r.amount)} — KETAHUAN! KPK negara diberitahu.` : `Korupsi ${fmtRp(r.amount)} berhasil — untuk sekarang tersembunyi.`); await reload(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-audit')?.addEventListener('click', async () => {
    try { const r = await post('/api/law/audit', {}); toast(r.revealed ? `Audit mengungkap korupsi ${esc(r.revealed.official_name)} sebesar ${fmtRp(r.revealed.amount_usd)}!` : (r.message || 'Audit selesai.')); await reload(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-arrest')?.addEventListener('click', async () => {
    try {
      const targetId = await resolveTarget($('#arrest-user')?.value || '');
      const actRaw = ($('#arrest-act')?.value || '').trim();
      const r = await post('/api/law/arrest', { target_id: targetId, reason: $('#arrest-reason')?.value || '', corruption_act_id: actRaw ? Number(actRaw) : null });
      toast(r.message || 'Pengajuan penangkapan dikirim.'); await reload();
    } catch (e) { toast(e.message); }
  });
  $('#btn-seize')?.addEventListener('click', async () => {
    try {
      const targetId = await resolveTarget($('#seize-user')?.value || '');
      const r = await post('/api/law/seize', { target_id: targetId, amount_usd: Number($('#seize-amount')?.value || 0), reason: $('#seize-reason')?.value || '' });
      toast(r.message || 'Pengajuan penyitaan dikirim.'); await reload();
    } catch (e) { toast(e.message); }
  });
  $$('[data-law-decide]').forEach((b) => b.addEventListener('click', async () => {
    try { const [id, ok] = b.dataset.lawDecide.split(':'); const r = await post(`/api/admin/law/requests/${id}/decision`, { approve: ok === 'true' }); toast(r.detail || 'Keputusan dicatat.'); await reload(); }
    catch (e) { toast(e.message); }
  }));
  $('#btn-release')?.addEventListener('click', async () => {
    try { const targetId = await resolveTarget($('#release-user')?.value || ''); await post('/api/admin/law/release', { citizen_id: targetId }); toast('Tahanan dibebaskan.'); await reload(); }
    catch (e) { toast(e.message); }
  });
  const renderInspect = (x) => {
    const tg = x.target;
    // v7.0.46: saldo target (usd) kini UNIT LOKAL target; deposito
    // (amountLocal) sudah dikonversi ke lokal target; transfer 'idr'
    // amount = lokal pengirim (keluar = lokal target; masuk = lokal
    // pengirim → konversi via amountRp ÷ kurs target).
    const tCode = tg.currency?.code || null;
    const tRate = tg.currency?.rate || 1;
    const fmtAmt = (cur, amt, unit) => (cur === 'idr' ? (unit === 'usd' ? fmtRp(amt) : fmtMoney(amt, tCode)) : `${fmt(amt, 2)} emas`);
    const fmtTr = (tr) => {
      if (tr.currency !== 'idr') return `${fmt(tr.amount, 2)} emas`;
      if (tr.unit === 'usd') return fmtRp(tr.amount);
      return tr.direction === 'out' ? fmtMoney(tr.amount, tCode) : fmtMoney((tr.amountRp || 0) / tRate, tCode);
    };
    const fmtTrFee = (tr) => {
      if (tr.currency !== 'idr') return `${fmt(tr.fee, 2)} emas`;
      if (tr.unit === 'usd') return fmtRp(tr.fee);
      return fmtIDR(Math.round(tr.fee * (tr.amountRp || 0) / (tr.amount || 1)));
    };
    return `<div class="panel" style="margin-top:10px"><h4>👤 ${esc(tg.username)} (${tg.plId}) · Level ${tg.level} · ${esc(tg.country || 'Tanpa negara')}</h4>
    <div class="kv"><span class="k">🏦 Bank pilihan</span><span class="v">${esc(tg.bank.name)}</span></div>
    <div class="kv"><span class="k">💰 Saldo ${tCode || 'Rupiah'}</span><span class="v">${fmtMoney(tg.usd, tCode)} <span class="muted small">≈ ${fmtIDR(tg.balanceRp)}</span></span></div>
    <div class="kv"><span class="k">💎 Saldo emas</span><span class="v">${fmt(tg.gold, 2)} emas</span></div>
    <h4>Deposito</h4>${x.deposits.length ? x.deposits.map((d) => `<div class="kv"><span class="k">${d.currency === 'idr' ? fmtMoney(d.amountLocal, tCode) : fmtAmt(d.currency, d.amount)} · ${esc(d.bankName)} · ${d.term_days} hari · bunga ${(d.rate * 100).toLocaleString('id-ID')}%</span><span class="v">${d.status === 'active' ? '⏳ Aktif · jatuh tempo ' + fmtDate(d.mature_at) : d.status === 'matured' ? '✅ Jatuh Tempo' : '↩️ Ditarik Dini'}</span></div>`).join('') : '<p class="muted">Tidak ada deposito.</p>'}
    <h4>Riwayat transfer</h4>${x.transfers.length ? x.transfers.map((tr) => `<div class="kv"><span class="k">${tr.direction === 'out' ? '⬆️ ke' : '⬇️ dari'} ${esc(tr.other_name)} (${tr.other_plId}) · ${fmtTr(tr)} · biaya ${fmtTrFee(tr)} · ${esc(tr.bank)}</span><span class="v">${tr.status === 'done' ? '✅ Selesai' : '⏳ Menunggu'} · ${fmtDate(tr.created_at)}</span></div>`).join('') : '<p class="muted">Tidak ada transfer.</p>'}</div>`;
  };
  $('#btn-inspect')?.addEventListener('click', async () => {
    const q = ($('#inspect-user')?.value || '').trim();
    if (!q) { toast('Tulis nama pemain atau PL-ID dulu.'); return; }
    try {
      // PL-ID dikirim apa adanya (= users.id); nama pemain diselesaikan
      // ke users.id lewat profil (v7.0.42, fix #78) — BUKAN citizen_id,
      // karena /api/law/inspect memakai nomor PL. resolveTarget (dipakai
      // tangkap/sita/bebaskan) tetap mengembalikan citizens.id, karena
      // endpoint-endpoint itu memakai citizens.id secara internal.
      let id = null;
      const pl = q.match(/^PL-?0*(\d+)$/i);
      if (pl) id = Number(pl[1]);
      else { const p = await api('/api/profile/' + encodeURIComponent(q)); id = p.profile.user_id; }
      const x = await api('/api/law/inspect/' + id);
      $('#inspect-result').innerHTML = renderInspect(x);
    } catch (e) { toast(e.message); }
  });
  if (isAdmin) {
    try {
      const log = await api('/api/law/inspections');
      const el = $('#inspect-log');
      if (el) el.innerHTML = (log.inspections || []).length ? log.inspections.map((i) => `<div class="kv"><span class="k">${esc(i.inspector_name)} (${i.inspector_plId}) [${esc(i.inspector_kind)}] → ${esc(i.target_name)} (${i.target_plId})</span><span class="v">${fmtDate(i.created_at)}</span></div>`).join('') : '<p class="muted">Belum ada pemeriksaan.</p>';
    } catch { const el = $('#inspect-log'); if (el) el.innerHTML = '<p class="muted">Gagal memuat log.</p>'; }
  }
};

// Waktu tempuh mobil dengan Pertamax = 75% Bensin — cerminkan
// PERTAMAX_SPEED_MULT di src/game.js. Server yang menentukan (respons
// travel mengembalikan menit efektif); ini hanya untuk label tombol.
function pertamaxMins(mins) { return Math.max(1, Math.round(mins * 0.75)); }
ROUTES.map = async () => {
  const data = await api('/api/regions');
  // Lapisan Perang (v5.7.5, ala World Dominion): wilayah dengan perang
  // aktif ditandai — data nyata dari /api/wars, tanpa endpoint baru.
  let warRegionIds = new Set();
  try {
    const w = await api('/api/wars');
    (w.wars || []).filter((x) => x.status === 'active').forEach((x) => warRegionIds.add(x.region_id));
  } catch { /* daftar perang gagal dimuat — lapisan tetap jalan */ }
  // Tandai tugas kronik 'map' (Jelajahi peta) + 'explore' (Babak 2: lihat
  // peta dunia dan wilayah lain — tidak lagi mengharuskan bepergian) —
  // gagal diam-diam bila sesi habis.
  post('/api/chronicle/visit', { key: 'map' }).catch(() => {});
  post('/api/chronicle/visit', { key: 'explore' }).catch(() => {});
  // Banner transit (27 Nov 2026): selama bepergian, tombol travel di
  // semua kartu nonaktif — warga tiba saat waktunya habis.
  const transitBanner = ME.travel ? `<div class="panel"><p class="teal-text" style="margin:0">✈️ Dalam perjalanan ke <b>${esc(ME.travel.toRegionName)}</b> — tiba dalam <span id="map-transit-countdown" data-travel-countdown data-arrives-at="${ME.travel.arrivesAt}">${fmtCountdown(ME.travel.remainingMs)}</span> lagi.</p></div>` : '';
  const byId = new Map(data.regions.map((r) => [r.id, r]));
  const freeCount = data.regions.filter((r) => !r.country_name).length;
  const pts = (poly) => poly.map(([lo, la]) => `${mapX(lo).toFixed(1)},${mapY(la).toFixed(1)}`).join(' ');
  const centroid = (poly) => {
    const s = poly.reduce(([ax, ay], [lo, la]) => [ax + mapX(lo), ay + mapY(la)], [0, 0]);
    return [s[0] / poly.length, s[1] / poly.length];
  };
  // Label nama negara (satu per negara, di tengah wilayah-wilayahnya).
  // v6.0.0 (Squad F): negara yang BELUM DINAMAI tidak diberi label —
  // keempat negara tanpa nama itu menumpuk jadi teks "BELUM DINAMAI"
  // yang sama di titik-titik berdekatan dan tidak memberi info apa pun
  // (warnanya sudah membedakan pemilik wilayah). Nama yang sama persis
  // juga hanya dilabel sekali (dedupe).
  const countryGroups = new Map();
  data.regions.forEach((r) => {
    if (!r.country_id) return;
    const g = countryGroups.get(r.country_id) || { id: r.country_id, name: r.country_name, pts: [] };
    const shape = MAP_SHAPES[r.name];
    if (shape) g.pts.push(centroid(shape.poly));
    countryGroups.set(r.country_id, g);
  });
  const seenCountryNames = new Set();
  const countryLabels = [...countryGroups.values()].filter((g) => {
    const name = (g.name || '').trim();
    if (!name || name.toLowerCase() === 'belum dinamai') return false;
    const key = name.toLowerCase();
    if (seenCountryNames.has(key)) return false;
    seenCountryNames.add(key);
    return true;
  }).map((g) => {
    const [cx, cy] = [g.pts.reduce((s, p) => s + p[0], 0) / g.pts.length, g.pts.reduce((s, p) => s + p[1], 0) / g.pts.length];
    return `<text class="map-country-label${ME.country?.id && g.id === ME.country.id ? ' my-country' : ''}" data-country-id="${g.id}" x="${Math.max(70, Math.min(930, cx)).toFixed(1)}" y="${cy.toFixed(1)}">${esc(g.name.toUpperCase())}</text>`;
  }).join('');
  const mine = byId.get(data.mine);
  const mineXY = mine?.coords ? [mapX(mine.coords[1]), mapY(mine.coords[0])] : null;
  $('#page').innerHTML = page('PETA DUNIA', `${freeCount} wilayah belum bernegara · klik wilayah untuk memilih, klik dua kali untuk detail.`, `
  ${transitBanner}
  <div class="panel"><h3>🧭 MAU PINDAH KE JAKARTA?</h3>
    <p class="muted small">Klik wilayah di peta untuk detailnya. <b>Bepergian</b> = kunjungan saja (1 Tiket, perjalanan ~2–30 menit, kewarganegaraanmu tetap di wilayah asal). <b>Pindah kewarganegaraan</b> = negara, pajak, dan hak memilihmu ikut pindah ke wilayah itu — gratis, bisa pindah lagi setelah 7 hari. Gabung partai <b>tidak</b> memindahkan kewarganegaraanmu — itu dua hal berbeda.</p>
  </div>
  <div class="panel big-map-panel">
  <div class="map-stage">
    <div class="big-map-wrap map-layer-politics map-layer-war" id="big-map-wrap">
      <svg id="big-map" viewBox="0 0 1000 360" role="img" aria-label="Peta dunia Parlementer — 17 wilayah Indonesia">
        <rect class="map-ocean" x="0" y="0" width="1000" height="360"></rect>
        ${MAP_BG_LAND.map((poly) => `<polygon class="map-bg-land" points="${pts(poly)}"></polygon>`).join('')}
        <text class="map-sea" x="${mapX(112)}" y="${mapY(4.8)}">LAUT CINA SELATAN</text>
        <text class="map-sea" x="${mapX(111)}" y="${mapY(-5.0)}">LAUT JAWA</text>
        <text class="map-sea" x="${mapX(103)}" y="${mapY(-8.8)}">SAMUDRA HINDIA</text>
        ${/* Wilayah kecil (Jakarta, Bali, Kepulauan Riau) digambar TERAKHIR:
             poligonnya duduk di dalam/di atas bentuk wilayah tetangga
             (Jakarta di dalam Jawa Barat) — bila digambar lebih dulu,
             poligon tetangga menutupi poligon + .map-hit-nya sehingga klik
             sungguhan di Jakarta malah memilih Jawa Barat (bug #83). */''}
        ${[...data.regions].sort((a, b) => (MAP_SMALL.has(a.name) ? 1 : 0) - (MAP_SMALL.has(b.name) ? 1 : 0)).map((r) => {
          const shape = MAP_SHAPES[r.name];
          const free = !r.country_name;
          const [cx, cy] = r.coords ? [mapX(r.coords[1]), mapY(r.coords[0])] : (shape ? centroid(shape.poly) : [500, 180]);
          const [qx, qy] = shape ? centroid(shape.poly) : [cx, cy];
          const ly = cy + (MAP_LABEL_DY[r.name] || 0);
          const poly = shape
            ? `<polygon class="map-region" data-region-id="${r.id}" points="${pts(shape.poly)}" ${free ? '' : `style="fill:${countryColor(r.country_id)}"`} tabindex="0" role="button" aria-label="${esc(r.name)} — ${esc(r.country_name || 'Belum Bernegara')}"><title>${esc(r.name)} — ${r.population} warga · ${esc(r.country_name || 'Belum Bernegara')}</title></polygon>
            ${(shape.extras || []).map((ex) => `<polygon class="map-region" data-region-id="${r.id}" points="${pts(ex)}" ${free ? '' : `style="fill:${countryColor(r.country_id)}"`} tabindex="0" role="button" aria-label="${esc(r.name)} — ${esc(r.country_name || 'Belum Bernegara')}"></polygon>`).join('')}
            ${(shape.sats || []).map(([lo, la, rad]) => `<circle class="map-region map-sat" data-region-id="${r.id}" cx="${mapX(lo).toFixed(1)}" cy="${mapY(la).toFixed(1)}" r="${(rad * MAP_PROJ.w / (MAP_PROJ.lonMax - MAP_PROJ.lonMin)).toFixed(1)}" ${free ? '' : `style="fill:${countryColor(r.country_id)}"`}></circle>`).join('')}`
            : `<circle class="map-region" data-region-id="${r.id}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10" ${free ? '' : `style="fill:${countryColor(r.country_id)}"`} tabindex="0" role="button" aria-label="${esc(r.name)}"><title>${esc(r.name)}</title></circle>`;
          const atWar = warRegionIds.has(r.id);
          return `<g class="map-region-g ${free ? 'free' : 'owned'}${atWar ? ' map-war' : ''}${r.country_id && ME.country?.id && r.country_id === ME.country.id ? ' my-country' : ''}" data-region-id="${r.id}" data-name="${esc(r.name.toLowerCase())}">
            ${poly}
            ${free ? `<text class="map-q" x="${qx.toFixed(1)}" y="${(qy + 7).toFixed(1)}">?</text>` : ''}
            <text class="map-label" x="${Math.max(50, Math.min(950, cx)).toFixed(1)}" y="${Math.min(ly, 340).toFixed(1)}">${esc(r.name.toUpperCase())}</text>
            <text class="map-pop" x="${Math.max(50, Math.min(950, cx)).toFixed(1)}" y="${(Math.min(ly, 340) + 13).toFixed(1)}">${r.population} warga</text>
            ${atWar ? `<text class="map-war-badge" x="${cx.toFixed(1)}" y="${(ly - 14).toFixed(1)}">⚔️</text>` : ''}
            ${MAP_SMALL.has(r.name) ? `<circle class="map-hit" data-region-id="${r.id}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="16"></circle>` : ''}
          </g>`;
        }).join('')}
        ${countryLabels}
        ${mineXY ? `<g class="map-you" data-region-id="${data.mine}"><circle class="map-you-pulse" cx="${mineXY[0].toFixed(1)}" cy="${mineXY[1].toFixed(1)}" r="15"></circle><circle class="map-you-ring" cx="${mineXY[0].toFixed(1)}" cy="${mineXY[1].toFixed(1)}" r="15"></circle><circle class="map-you-dot" cx="${mineXY[0].toFixed(1)}" cy="${mineXY[1].toFixed(1)}" r="7"></circle><text class="map-you-label" x="${Math.max(50, Math.min(950, mineXY[0])).toFixed(1)}" y="${(mineXY[1] - 38).toFixed(1)}">📍 KAMU</text></g>` : ''}
      </svg>
      <div class="map-vignette" aria-hidden="true"></div>
    </div>
    <div class="map-toolbar">
      <div class="map-overlay map-overlay-tl">
        <input id="map-search" placeholder="🔍 Cari wilayah..." autocomplete="off">
        <p class="muted small" id="map-search-count"></p>
      </div>
      <div class="map-overlay map-overlay-tr">
        <div class="map-ctl-row">
          <button class="btn-ghost btn-sm" id="map-zoom-out" type="button" aria-label="Perkecil peta">−</button>
          <input type="range" id="map-zoom-slider" min="1" max="3" step="0.1" value="1" aria-label="Zoom peta">
          <button class="btn-ghost btn-sm" id="map-zoom-in" type="button" aria-label="Perbesar peta">+</button>
        </div>
        <div class="map-ctl-row">
          <button class="btn-ghost btn-sm" id="map-zoom-reset" type="button">⟲ Reset</button>
          <button class="btn-ghost btn-sm" id="map-locate-me" type="button">◎ Lokasi saya</button>
        </div>
      </div>
      <div class="map-overlay map-overlay-bl">
        <h4>🗺️ Lapisan Peta</h4>
        <div class="map-layers">
          <button type="button" id="map-layer-politics" class="active">Politik</button>
          <button type="button" id="map-layer-pop">Populasi</button>
          <button type="button" id="map-layer-war" class="active">Perang</button> <button type="button" id="map-highlight-mine"${ME.country?.id ? '' : ' disabled title="Kamu belum berkewarganegaraan — gabung atau dirikan negara dulu"'}>★ Negaraku</button>
        </div>
      </div>
    </div>
  </div>
    <p class="muted small" style="margin:8px 14px 0">Wilayah abu-abu + "?" = belum bernegara. Warna = negara pemiliknya. Garis merah berdenyut = wilayah sedang berperang.</p>
    ${typeof mapLegendHtml === 'function' ? mapLegendHtml() : ''}
    ${ME.travel ? `<p class="muted small" id="map-travel-line" style="margin:4px 0 0">✈️ Menuju <b>${esc(ME.travel.toRegionName)}</b> — tiba <span id="map-travel-countdown">${fmtCountdown(ME.travel.remainingMs)}</span> lagi.</p>` : ''}
  </div>
  <div class="panel" id="map-panel"><h3>📖 POLITIK · NEGARA</h3><div id="map-panel-body"><div class="skel skel-h"></div><div class="skel skel-p"></div></div></div>`);
  // --- Panel bawah: ringkasan wilayah yang dipilih ---
  let selectedId = data.mine;
  const panelHtml = (r, d) => `
      <div class="panel-head"><h4>${esc(r.name)}</h4><span class="chip">${esc(r.type)} · Skor ${r.city_score}/10</span></div>
      <p class="muted small">${r.population} warga · ${r.companies} perusahaan · Pemberontakan ${r.rebellion}/5${r.resource_bonus ? ' · Bonus: ' + esc(r.resource_bonus) : ''}</p>
      <p class="muted small">${r.country_name ? '🏳️ ' + esc(r.country_name) : '🕊️ Belum Bernegara'}</p>
      <div class="kv"><span class="k">Pajak penghasilan</span><span class="v">${d ? `${d.taxIncome ?? 0}%` : '…'}</span></div>
      ${d?.war ? `<p class="red-text small">⚔️ Perang aktif: <b>${esc(d.war.name)}</b></p>` : ''}
      <div class="row">
        <button class="btn-gold btn-sm" data-goto="#/regions/${r.id}">Lihat Wilayah</button>
        ${r.id === data.home ? '<span class="chip gold">🏠 KEWARGANEGARAAN</span>' : ''}
        ${r.id === data.mine ? '<span class="chip teal">📍 KAMU DI SINI</span>'
          : ME.travel ? '<span class="chip">✈️ Dalam perjalanan</span>'
          : `<button class="btn-ghost btn-sm" data-travel="${r.id}">Bepergian (~${r.travelMinutes} mnt · ${data.travelTickets || 1} 🎫)</button>
             ${ME.vehicles?.car && r.island && r.island === (data.regions.find((x) => x.id === data.mine) || {}).island ? (Number(ME.vehicles.carTaxUntil || 0) <= Date.now() ? `<button class="btn-ghost btn-sm" disabled title="Pajak mobil jatuh tempo — bayar di Penegakan Hukum">🔒 🚗 Mobil — pajak jatuh tempo</button>` : `<button class="btn-ghost btn-sm" data-travel="${r.id}" data-travel-mode="mobil">🚗 Mobil (~${r.travelMinutes} mnt · ${Math.max(1, Math.ceil(r.travelMinutes / 5))} Bensin)</button><button class="btn-ghost btn-sm" data-travel="${r.id}" data-travel-mode="mobil" data-travel-fuel="pertamax">🚗 Mobil · Pertamax (~${pertamaxMins(r.travelMinutes)} mnt · ${Math.max(1, Math.ceil(pertamaxMins(r.travelMinutes) / 5))} Pertamax)</button>`) : ''}
             ${ME.vehicles?.plane ? (Number(ME.vehicles.planeTaxUntil || 0) <= Date.now() ? `<button class="btn-ghost btn-sm" disabled title="Pajak pesawat jatuh tempo — bayar di Penegakan Hukum">🔒 ✈️ Pesawat — pajak jatuh tempo</button>` : `<button class="btn-ghost btn-sm" data-travel="${r.id}" data-travel-mode="pesawat">✈️ Pesawat (~${r.travelMinutes} mnt · ${Math.max(1, Math.ceil(r.travelMinutes / 5))} Avtur)</button>`) : ''}`}
      </div>`;
  const selectRegion = async (id) => {
    selectedId = id;
    $$('.map-region-g').forEach((el) => el.classList.toggle('selected', Number(el.dataset.regionId) === id));
    const r = byId.get(id);
    const body = $('#map-panel-body');
    if (!r || !body) return;
    body.innerHTML = panelHtml(r, null);
    try {
      const d = await api('/api/regions/' + id);
      if (selectedId !== id || !document.body.contains(body)) return; // pilihan sudah berpindah
      body.innerHTML = panelHtml(r, d);
    } catch { /* panel dasar tetap tampil */ }
  };
  // Klik = pilih (panel terisi); klik dua kali = langsung buka detail.
  // suppressUntil (v5.7.5): klik yang datang tepat setelah drag/pinch
  // diabaikan — menggeser peta tidak boleh memindahkan pilihan wilayah.
  let suppressUntil = 0;
  const onPick = (e) => {
    if (Date.now() < suppressUntil) return;
    const g = e.target.closest('[data-region-id]');
    if (!g) return;
    selectRegion(Number(g.dataset.regionId));
  };
  $('#big-map').addEventListener('click', onPick);
  $('#big-map').addEventListener('dblclick', (e) => {
    if (Date.now() < suppressUntil) return;
    const g = e.target.closest('[data-region-id]');
    if (g) location.hash = '#/regions/' + g.dataset.regionId;
  });
  $('#big-map').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.regionId) {
      e.preventDefault();
      selectRegion(Number(e.target.dataset.regionId));
    }
  });
  // Delegasi tombol travel di panel (panel di-render ulang tiap pilihan).
  $('#map-panel-body').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-travel]');
    if (!b) return;
    try {
      const res = await post('/api/regions/travel', { region_id: Number(b.dataset.travel), mode: b.dataset.travelMode || 'tiket', fuel: b.dataset.travelFuel || 'bensin' });
      toast(`Dalam perjalanan ke ${res.region} — tiba dalam ~${res.travelMinutes} menit.${res.fuelUsed ? ` ${res.fuelUsed.qty} ${res.fuelUsed.name} terpakai.` : ''}`);
      await refreshMe(); route();
    } catch (err) { toast(err.message); }
  });
  // Cari wilayah: yang cocok diberi garis emas, sisanya diredupkan.
  $('#map-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    let n = 0;
    $$('.map-region-g').forEach((el) => {
      const match = !q || el.dataset.name.includes(q);
      el.classList.toggle('match', !!q && match);
      el.classList.toggle('dim', !!q && !match);
      if (match) n++;
    });
    $('#map-search-count').textContent = q ? `${n} wilayah cocok.` : '';
  });
  $('#map-search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const matches = $$('.map-region-g.match');
    if (matches.length === 1) selectRegion(Number(matches[0].dataset.regionId));
  });
  // Kamera peta (v5.7.5): pan + zoom via transform (GPU, 60fps) — ganti
  // zoom lama yang mengubah lebar SVG (layout tiap frame = patah-patah).
  // Pola referensi: drag = pan, cubit/scroll = zoom, tap = pilih wilayah
  // (roguelike touch + Infestation). Transisi .25s untuk tombol/roda;
  // saat drag, transisi dimatikan supaya peta menempel di jari.
  const svg = $('#big-map');
  const wrap = $('#big-map-wrap');
  const zoomLevels = [1, 1.5, 2.2];
  let zoomIdx = 0;
  const cam = { k: 1, tx: 0, ty: 0 };
  const clampCam = () => {
    // Fallback 800×300 bila wadah belum terukur (jsdom: clientWidth = 0).
    const w = wrap.clientWidth || wrap.getBoundingClientRect().width || 800;
    const h = wrap.clientHeight || wrap.getBoundingClientRect().height || 300;
    const contentW = w * cam.k;
    const contentH = (w * 360 / 1000) * cam.k;
    cam.tx = Math.min(0, Math.max(w - contentW, cam.tx));
    cam.ty = Math.min(0, Math.max(h - contentH, cam.ty));
    if (cam.k <= 1) { cam.tx = 0; cam.ty = 0; }
  };
  const applyCam = () => {
    clampCam();
    svg.style.transform = `translate(${cam.tx.toFixed(1)}px, ${cam.ty.toFixed(1)}px) scale(${cam.k})`;
    wrap.classList.toggle('map-zoomed', cam.k >= 1.5);
    // Slider mengikuti zoom tombol/roda/pinch — kecuali saat pengguna
    // sedang menggeser slider itu sendiri (jangan berebut nilai).
    const sl = $('#map-zoom-slider');
    if (sl && document.activeElement !== sl) sl.value = String(cam.k.toFixed(1));
  };
  const zoomAt = (cx, cy, k2) => {
    const k1 = cam.k;
    const nk = Math.min(3, Math.max(1, k2));
    cam.tx = cx - ((cx - cam.tx) * nk) / k1;
    cam.ty = cy - ((cy - cam.ty) * nk) / k1;
    cam.k = nk;
    zoomIdx = zoomLevels.reduce((best, lv, i) => (Math.abs(lv - nk) < Math.abs(zoomLevels[best] - nk) ? i : best), 0);
    applyCam();
  };
  const zoomCenter = (dir) => {
    const r = wrap.getBoundingClientRect();
    zoomIdx = Math.min(zoomLevels.length - 1, Math.max(0, zoomIdx + dir));
    zoomAt(r.width / 2, r.height / 2, zoomLevels[zoomIdx]);
  };
  $('#map-zoom-in').onclick = () => zoomCenter(1);
  $('#map-zoom-out').onclick = () => zoomCenter(-1);
  $('#map-zoom-reset').onclick = () => { zoomIdx = 0; cam.k = 1; cam.tx = 0; cam.ty = 0; applyCam(); };
  // Slider zoom (ala World Dominion): zoom ke tengah wadah.
  $('#map-zoom-slider')?.addEventListener('input', (e) => {
    const r = wrap.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, parseFloat(e.target.value) || 1);
  });
  // "Lokasi saya": terbang ke wilayah pemain (zoom 2×, marker di tengah).
  $('#map-locate-me').onclick = () => {
    if (!mineXY) return;
    const w = wrap.clientWidth || wrap.getBoundingClientRect().width || 800;
    const h = wrap.clientHeight || wrap.getBoundingClientRect().height || 300;
    const px = (mineXY[0] / 1000) * w;
    const py = (mineXY[1] / 1000) * w;
    cam.k = 2;
    cam.tx = w / 2 - px * 2;
    cam.ty = h / 2 - py * 2;
    zoomIdx = 2;
    applyCam();
  };
  // Roda mouse = zoom di titik kursor.
  wrap.addEventListener('wheel', (e) => {
    if (e.target.closest('.map-overlay')) return;
    e.preventDefault();
    const r = wrap.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, cam.k * (e.deltaY < 0 ? 1.25 : 0.8));
  }, { passive: false });
  // Pointer: 1 jari = pan, 2 jari = pinch-zoom (jarak + titik tengah).
  const pointers = new Map();
  let dragMoved = 0;
  let pinchD0 = 0;
  let pinchK0 = 1;
  let pinchMid = null;
  const wrapXY = (e) => { const r = wrap.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  wrap.addEventListener('pointerdown', (e) => {
    // Ketukan di panel overlay (cari / kontrol / lapisan) bukan pan.
    if (e.target.closest('.map-overlay')) return;
    // JANGAN pakai setPointerCapture ke wrap di sini (#83): capture
    // eksplisit me-redirect event click/dblclick ke wrap, sehingga
    // listener klik di #big-map tidak pernah menerima event dan klik
    // wilayah di peta tidak memilih wilayah (panel tetap di wilayah
    // asal). Capture implisit ke target pointerdown sudah cukup untuk
    // pan/pinch: pointermove dan pointerup tetap menggelembung ke wrap.
    pointers.set(e.pointerId ?? 0, { x: e.clientX, y: e.clientY });
    dragMoved = 0;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchD0 = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      pinchK0 = cam.k;
      pinchMid = wrapXY({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
    }
    wrap.classList.add('map-panning');
  });
  wrap.addEventListener('pointermove', (e) => {
    const key = e.pointerId ?? 0;
    if (!pointers.has(key)) return;
    const prev = pointers.get(key);
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointers.set(key, { x: e.clientX, y: e.clientY });
    dragMoved += Math.abs(dx) + Math.abs(dy);
    if (pointers.size === 1) {
      cam.tx += dx; cam.ty += dy; applyCam();
    } else if (pointers.size === 2 && pinchD0 > 0) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = wrapXY({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      if (pinchMid) { cam.tx += mid.x - pinchMid.x; cam.ty += mid.y - pinchMid.y; }
      pinchMid = mid;
      zoomAt(mid.x, mid.y, pinchK0 * (d / pinchD0));
    }
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId ?? 0);
    if (pointers.size < 2) { pinchD0 = 0; pinchMid = null; }
    if (pointers.size === 0) {
      wrap.classList.remove('map-panning');
      if (dragMoved > 8) suppressUntil = Date.now() + 200;
    }
  };
  wrap.addEventListener('pointerup', endPointer);
  wrap.addEventListener('pointercancel', endPointer);
  // Lapisan peta (v5.7.5, ala World Dominion): tombol mengalihkan kelas
  // di wadah — CSS yang menampilkan/menyembunyikan tiap lapisan.
  const layerToggle = (btnId, cls) => {
    const b = $(btnId);
    if (!b) return;
    b.onclick = () => { const on = wrap.classList.toggle(cls); b.classList.toggle('active', on); };
  };
  layerToggle('#map-layer-politics', 'map-layer-politics');
  layerToggle('#map-layer-pop', 'map-layer-pop');
  layerToggle('#map-layer-war', 'map-layer-war'); layerToggle('#map-highlight-mine', 'map-hl-mine');
  // Rute perjalanan (v5.7.5): garis putus-putus beranimasi dari wilayah
  // saat ini ke tujuan + hitung mundur yang berdetak tiap detik. Timer
  // berhenti sendiri bila SVG sudah tidak ada di halaman (pindah route).
  if (ME.travel) {
    const from = byId.get(data.mine);
    const to = byId.get(ME.travel.toRegionId);
    if (from?.coords && to?.coords) {
      const [x1, y1] = [mapX(from.coords[1]), mapY(from.coords[0])];
      const [x2, y2] = [mapX(to.coords[1]), mapY(to.coords[0])];
      const ns = 'http://www.w3.org/2000/svg';
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('class', 'map-route');
      line.setAttribute('x1', x1.toFixed(1)); line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1)); line.setAttribute('y2', y2.toFixed(1));
      const dest = document.createElementNS(ns, 'circle');
      dest.setAttribute('class', 'map-dest-ring');
      dest.setAttribute('cx', x2.toFixed(1)); dest.setAttribute('cy', y2.toFixed(1)); dest.setAttribute('r', '12');
      const label = document.createElementNS(ns, 'text');
      label.setAttribute('class', 'map-dest-label');
      label.setAttribute('x', x2.toFixed(1)); label.setAttribute('y', (y2 - 20).toFixed(1));
      label.textContent = '✈️ ' + ME.travel.toRegionName.toUpperCase();
      svg.append(line, dest, label);
    }
    const travelTimer = setInterval(() => {
      if (!document.body.contains(svg)) { clearInterval(travelTimer); return; }
      // Perjalanan sudah selesai & ME tersegar (refreshMe 30 detik):
      // server melunasi travel → ME.travel hilang; chip menutup jadi
      // "sebentar lagi" supaya tidak melempar TypeError tiap detik.
      if (!ME.travel) {
        const chip0 = $('#map-travel-countdown');
        if (chip0) chip0.textContent = 'sebentar lagi';
        const banner0 = $('#map-transit-countdown');
        if (banner0) banner0.textContent = 'sebentar lagi';
        clearInterval(travelTimer);
        return;
      }
      const left = ME.travel.arrivesAt - Date.now();
      const txt = left > 0 ? fmtCountdown(left) : 'sebentar lagi';
      const chip = $('#map-travel-countdown');
      if (chip) chip.textContent = txt;
      const banner = $('#map-transit-countdown');
      if (banner) banner.textContent = txt;
      if (left <= 0) clearInterval(travelTimer);
    }, 1000);
  }
  await selectRegion(selectedId);
};

ROUTES.regions = async (id) => {
  if (id) {
    const d = await api('/api/regions/' + id);
    const r = d.region;
    // Konversi mata uang daerah (v7.0.43): 1 unit mata uang wilayah ini =
    // berapa dalam mata uang daerah wilayah lain (rasio kurs: kurs wilayah
    // ini ÷ kurs wilayah lain). Data dari /api/currencies yang sudah ada;
    // gagal dimuat → blok disembunyikan, halaman tetap jalan.
    let convRows = '';
    try {
      const cr = await api('/api/currencies');
      const myRate = Number(r.exchange_rate) || 1;
      const myCode = r.currency_code;
      const others = (cr.currencies || [])
        .filter((c) => c.regionId !== r.id && c.code && Number(c.rate) > 0)
        .sort((a, b) => String(a.code).localeCompare(String(b.code)));
      if (myCode && others.length) {
        convRows = `<div style="margin-top:8px"><b class="small">🔁 KONVERSI — 1 ${esc(myCode)} =</b></div>` + others.map((c) =>
          `<div class="kv"><span class="k">1 ${esc(myCode)} = ${fmt(myRate / Number(c.rate), 2)} ${esc(c.code)}</span><span class="v">${esc(c.regionName)}</span></div>`).join('');
      }
    } catch { convRows = ''; }
    $('#page').innerHTML = page(esc(r.name).toUpperCase(), `${esc(r.type)} · ${r.country_name ? esc(r.country_name) : 'Belum Bernegara'}`, `
    <div class="stat-grid">
      <div class="stat-cell"><div class="stat-label">🏙️ Skor Kota</div><div class="stat-num">${r.city_score}<span style="font-size:18px;color:var(--muted)">/10</span></div></div>
      <div class="stat-cell"><div class="stat-label">👥 Warga</div><div class="stat-num">${fmt(r.population)}</div></div>
      <div class="stat-cell"><div class="stat-label">🏭 Perusahaan</div><div class="stat-num">${fmt(r.companies)}</div></div>
      <div class="stat-cell"><div class="stat-label">🔥 Pemberontakan</div><div class="stat-num">${r.rebellion}/5</div><div class="stat-sub">${r.resource_bonus ? 'Bonus: ' + esc(r.resource_bonus) : ''}</div></div>
    </div>
    <div class="panel"><h3>💱 MATA UANG DAERAH</h3>
      <p class="muted small">Wilayah ini punya mata uang sendiri — ${esc(r.currency_code || '—')}. Kurs dihitung tiap hari dari keadaan kota (populasi, produksi, kas negara, aktivitas pasar, pendidikan, skor kota): kota yang ramai → mata uangnya kuat. Saldo dan harga otomatis ditampilkan dalam mata uang wilayahmu.</p>
      <div class="kv"><span class="k">Kode mata uang</span><span class="v">${esc(r.currency_code || '—')}</span></div>
      <div class="kv"><span class="k">Kurs</span><span class="v">1 ${esc(r.currency_code || '')} = Rp${fmt(Number(r.exchange_rate) || 1, 2)}</span></div>
      ${convRows}
      <div class="kv"><span class="k">Indeks kota</span><span class="v">${fmt(Number(r.city_index) || 100, 2)} <small class="muted">(100 = paritas dengan Rupiah)</small></span></div>
      ${(() => { let f = {}; try { f = JSON.parse(r.currency_factors || '{}'); } catch { f = {}; } return Object.keys(f).length ? `<div class="kv"><span class="k">Faktor kurs</span><span class="v"><small>populasi ${fmt(f.pop ?? 100, 0)} · produksi ${fmt(f.production ?? 100, 0)} · kas ${fmt(f.treasury ?? 100, 0)} · pasar ${fmt(f.market ?? 100, 0)} · pendidikan ${fmt(f.education ?? 100, 0)} · skor kota ${fmt(f.cityScore ?? 100, 0)}</small></span></div>` : ''; })()}
    </div>
    <div class="panel"><h3>🏙️ KOTA</h3>
      <div class="kv"><span class="k">Kesehatan</span><span class="v">${r.health}/10</span></div>
      <div class="kv"><span class="k">Pendidikan</span><span class="v">${r.education}/10${Number(r.population) > 0 ? ` <small class="muted">(rata-rata ${fmt(r.population)} warga)</small>` : ' <small class="muted">(nilai awal — belum ada warga)</small>'}</span></div>
      <div class="kv"><span class="k">Bonus latihan</span><span class="v">${(1 + 0.02 * (Number(r.education) || 0)).toFixed(2).replace('.', ',')}× lebih cepat di wilayah ini</span></div>
      <div class="kv"><span class="k">Militer</span><span class="v">${r.military}/10</span></div>
      <div class="kv"><span class="k">Industri</span><span class="v">${r.industry}/10</span></div>
      <div class="kv"><span class="k">Listrik</span><span class="v">${r.electricity}/10</span></div>
      <div class="kv"><span class="k">Kapasitas wilayah</span><span class="v">${r.capacity}% ${d.home ? '· Ini wilayah asalmu' : ''}</span></div>
    </div>
    <div class="panel"><h3>⚖️ POLITIK</h3>
      <div class="kv"><span class="k">Negara</span><span class="v">${r.country_name ? esc(r.country_name) : 'Belum Bernegara'}</span></div>
      <div class="kv"><span class="k">Penguasa wilayah</span><span class="v">${r.controller === 'pemberontak' ? `⚔️ Panglima Perang: ${esc(r.controller_name || '—')}` : r.controller === 'negara' ? esc(r.country_name || '—') : 'Bebas — tidak ada yang menguasai'}</span></div>
      ${r.controller === 'pemberontak' ? '<p class="muted small">Wilayah ini dikuasai pemberontak — pajak pasarnya mengalir ke panglima perang, bukan ke kas negara.</p>' : ''}
      ${r.occupied_by ? `<div class="kv"><span class="k">Status pendudukan</span><span class="v red-text">⚔️ Dijajah oleh ${esc(r.occupied_by_name || '—')}</span></div><p class="muted small">Wilayah ini dijajah — pajak pasarnya mengalir ke kas negara penjajah. Pemberontakan di sini bisa membebaskannya ke negara asal.</p>` : ''}
      <div class="kv"><span class="k">Pajak penghasilan</span><span class="v">${d.taxIncome ?? 0}%${r.country_name ? '' : ' · wilayah yang belum bernegara tidak memungut pajak'}</span></div>
      <div class="kv"><span class="k">Pajak produksi</span><span class="v">1%</span></div>
      <div class="kv"><span class="k">Pajak impor / ekspor</span><span class="v">2% / 2%</span></div>
      <div class="kv"><span class="k">Perbatasan</span><span class="v">Terbuka</span></div>
    </div>
    <div class="panel"><h3>👥 DEMOGRAFI</h3>
      <div class="kv"><span class="k">Total warga (domisili)</span><span class="v">${fmt(d.demographics?.total ?? 0)}</span></div>
      <div class="kv"><span class="k">Pemula (Lv 1–4)</span><span class="v">${fmt(d.demographics?.pemula ?? 0)}</span></div>
      <div class="kv"><span class="k">Aktif (Lv 5–9)</span><span class="v">${fmt(d.demographics?.aktif ?? 0)}</span></div>
      <div class="kv"><span class="k">Veteran (Lv 10+)</span><span class="v">${fmt(d.demographics?.veteran ?? 0)}</span></div>
      <div class="kv"><span class="k">Level rata-rata</span><span class="v">${d.demographics?.avgLevel ?? 0}</span></div>
      <div class="kv"><span class="k">⚔️ Kekuatan militer warga</span><span class="v">${fmt(d.regionPower ?? 0)}</span></div>
    </div>
    <div class="panel"><h3>✈️ PERJALANAN</h3>
      ${d.worldEvent?.key === 'badai' ? '<p class="muted small">⛈️ Badai Besar: semua perjalanan +5 menit minggu ini.</p>' : ''}
      ${d.mine
        ? `<p class="muted">Kamu di sini.</p>${d.home
          ? '<p class="teal-text small">🏠 Ini wilayah kewarganegaraanmu.</p>'
          : `<button class="btn-gold" id="btn-move">PINDAH KEWARGANEGARAAN KE SINI</button><p class="muted small">Kewarganegaraanmu pindah ke ${esc(r.name)} — negara, pajak, dan hak memilihmu mengikuti wilayah ini. Bisa pindah lagi setelah 7 hari. Gratis.</p>`}`
        : ME.travel && ME.travel.toRegionId === r.id
          ? `<p class="teal-text">✈️ Dalam perjalanan ke sini — tiba dalam <span data-travel-countdown data-arrives-at="${ME.travel.arrivesAt}">${fmtCountdown(ME.travel.remainingMs)}</span> lagi.</p>`
          : ME.travel
            ? `<p class="muted">✈️ Kamu sedang dalam perjalanan ke ${esc(ME.travel.toRegionName)} — tiba dalam <span data-travel-countdown data-arrives-at="${ME.travel.arrivesAt}">${fmtCountdown(ME.travel.remainingMs)}</span> lagi.</p>`
            : `<button class="btn-gold" id="btn-travel">BEPERGIAN KE SINI (~${d.travelMinutes} mnt · ${d.travelTickets || 1} 🎫)</button>
               ${ME.vehicles?.car ? (Number(ME.vehicles.carTaxUntil || 0) <= Date.now() ? `<button class="btn-gold" disabled title="Pajak mobil jatuh tempo — bayar di Penegakan Hukum">🔒 🚗 MOBIL — PAJAK JATUH TEMPO (bayar di #/law)</button>` : `<button class="btn-gold" id="btn-travel-car">🚗 MOBIL (~${d.travelMinutes} mnt · ${Math.max(1, Math.ceil(d.travelMinutes / 5))} Bensin)</button><button class="btn-gold" id="btn-travel-car-pertamax">🚗 MOBIL · PERTAMAX (~${pertamaxMins(d.travelMinutes)} mnt · ${Math.max(1, Math.ceil(pertamaxMins(d.travelMinutes) / 5))} Pertamax)</button>`) : ''}
               ${ME.vehicles?.plane ? (Number(ME.vehicles.planeTaxUntil || 0) <= Date.now() ? `<button class="btn-gold" disabled title="Pajak pesawat jatuh tempo — bayar di Penegakan Hukum">🔒 ✈️ PESAWAT — PAJAK JATUH TEMPO (bayar di #/law)</button>` : `<button class="btn-gold" id="btn-travel-plane">✈️ PESAWAT (~${d.travelMinutes} mnt · ${Math.max(1, Math.ceil(d.travelMinutes / 5))} Avtur)</button>`) : ''}
               <button class="btn-gold" id="btn-move" disabled title="Bepergian dulu ke sini — tombol pindah aktif setelah kamu tiba di wilayah ini">🔒 PINDAH KEWARGANEGARAAN KE SINI</button>
               <p class="muted small">Bepergian dulu ke sini — tombol pindah kewarganegaraan baru aktif setelah kamu tiba di wilayah ini. Gratis, bisa pindah lagi setelah 7 hari.</p>
               <p class="muted small">Bepergian hanya kunjungan — kewarganegaraanmu tetap di wilayah asal. Mobil hanya dalam satu pulau; pesawat bisa antar-pulau. Beli kendaraan di Penegakan Hukum.</p>`}
    </div>
    <div class="panel"><h3>🔥 PEMBERONTAKAN</h3>
      <p class="muted small">Pemberontakan hanya bisa di wilayah yang dijajah negara lain. 5 warga berbeda harus mendukung untuk menyulut perang pembebasan di wilayah ini. Dukunganmu hangus (tidak kembali).</p>
      ${d.war ? `<p>⚔️ Perang aktif: <b>${esc(d.war.name)}</b> — ${fmt(d.war.score_a)} vs ${fmt(d.war.score_d)}</p>
        <button class="btn-gold" data-goto="#/war/${d.war.id}">Buka Front Perang</button>`
        : r.occupied_by ? `<p>Dukungan saat ini: <b>${r.rebellion}/5</b></p>
        <p class="muted small">Menang = wilayah ini dibebaskan ke negara asalnya.</p>
        <button class="btn-gold" id="btn-rebel" ${d.mySupport ? 'disabled' : ''}>${d.mySupport ? '✓ Sudah Mendukung' : 'DUKUNG PEMBERONTAKAN · ' + (r.name === 'Jakarta' ? 100 : 50) + ' emas hangus'}</button>`
        : `<p class="muted">Pemberontakan hanya bisa dimulai di wilayah yang dijajah negara lain. Wilayah ini ${!r.country_id ? 'belum bernegara — tidak ada yang dilawan' : r.controller === 'pemberontak' ? 'sudah dikuasai pemberontak' : 'bernegara dan damai'}.</p>`}
    </div>`);
    $('#btn-travel')?.addEventListener('click', async () => {
      try { const res = await post('/api/regions/travel', { region_id: r.id }); toast(`Dalam perjalanan ke ${res.region} — tiba dalam ~${res.travelMinutes} menit.`); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    });
    const travelVehicle = async (mode, fuel) => {
      try { const res = await post('/api/regions/travel', { region_id: r.id, mode, fuel: fuel || 'bensin' }); toast(`Dalam perjalanan ke ${res.region} — tiba dalam ~${res.travelMinutes} menit.${res.fuelUsed ? ` ${res.fuelUsed.qty} ${res.fuelUsed.name} terpakai.` : ''}`); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    };
    $('#btn-travel-car')?.addEventListener('click', () => travelVehicle('mobil', 'bensin'));
    $('#btn-travel-car-pertamax')?.addEventListener('click', () => travelVehicle('mobil', 'pertamax'));
    $('#btn-travel-plane')?.addEventListener('click', () => travelVehicle('pesawat'));
    const btnMove = $('#btn-move');
    // Bug #94: dari jauh tombol #btn-move dirender disabled (murni tampilan)
    // — jangan pasang listener API di tombol nonaktif itu.
    if (btnMove && !btnMove.disabled) btnMove.addEventListener('click', async () => {
      if (!confirm(`Pindah kewarganegaraan ke ${r.name}? Negara, pajak, dan hak memilihmu akan mengikuti wilayah ini. Bisa pindah lagi setelah 7 hari.`)) return;
      try { const res = await post('/api/regions/move', { region_id: r.id }); toast(`Kewarganegaraanmu kini ${res.region}.`); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    });
    $('#btn-rebel')?.addEventListener('click', async () => {
      try { const res = await post('/api/regions/rebel', { region_id: r.id });
        toast(res.warStarted ? 'PERANG MELETUS! Pemberontakan dimulai!' : `Dukungan tercatat (${res.supporters}/5).`);
        route(); }
      catch (e) { toast(e.message); }
    });
    return;
  }
  return ROUTES.map();
};
// Alias bentuk tunggal '#/region/<id>' → detail wilayah (dipakai tes
// profile-admin-dom; sama seperti alias '#/dash' — bukan fallback umum).
ROUTES.region = ROUTES.regions;

// ---------- NEGARA ----------
// Dua keadaan (redesain dunia 27 Nov 2026): bernegara (tampilkan negaraku
// + ideologi/sistem + wewenang presiden) atau wilayah merdeka (daftar semua
// negara + form dirikan negara + usulan unifikasi untuk wilayahku).
ROUTES.country = async () => {
  // Tandai tugas kronik 'country' (Kunjungi halaman negara) — gagal
  // diam-diam bila sesi habis. Cerminkan pola 'map' di ROUTES.map (v5.7.3):
  // sebelum v7.0.17 tidak ada penanda kunjungan sama sekali (BUG #12) —
  // satu-satunya penanda ada di POST /api/countries (mendirikan negara),
  // jadi Babak I stuck 7/8 untuk warga biasa. Berlaku untuk halaman negara
  // apa pun kondisinya (punya negara maupun "BELUM BERNEGARA").
  post('/api/chronicle/visit', { key: 'country' }).catch(() => {});
  const d = await api('/api/country');
  let regionsData = { regions: [] };
  try { regionsData = await api('/api/regions'); } catch (e) { /* tetap tampil tanpa daftar wilayah */ }
  const c = d.countryFull;
  const rules = d.formationRules || { minLevel: 10, costGold: 100, joinMinLevel: 5, joinVoteDays: 3, joinMinYes: 3 };
  const ideLabel = (id) => (d.ideologies || []).find((x) => x.id === id) || { id, label: id, desc: '' };
  const sysLabel = (id) => (d.systems || []).find((x) => x.id === id) || { id, label: id, desc: '' };
  const myCountryRow = c ? d.countries.find((x) => x.id === c.id) : null;
  const title = c ? esc(c.name).toUpperCase() : 'BELUM BERNEGARA';
  const sub = c
    ? `${sysLabel(c.system).label} · ${ideLabel(c.ideology).label} · Ibu kota ${esc(c.capital)}`
    : 'Dunia masih terpecah — wilayahmu belum bernegara. Dirikan negaramu sendiri atau gabung lewat unifikasi.';
  const body = c ? `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">👥 Warga</div><div class="stat-num">${fmt(myCountryRow?.citizen_count ?? 0)}</div></div>
    <div class="stat-cell"><div class="stat-label">🗺️ Wilayah</div><div class="stat-num">${fmt(d.memberRegions.length)}</div></div>
    <div class="stat-cell"><div class="stat-label">🌍 Negara di Dunia</div><div class="stat-num">${fmt(d.countries.length)}</div></div>
    <div class="stat-cell"><div class="stat-label">💰 Kas Negara</div><div class="stat-num">${fmt(c.treasury)}</div><div class="stat-sub">emas</div></div>
  </div>
  <div class="panel"><h3>🏳️ IDENTITAS NEGARA</h3>
    <div class="kv"><span class="k">Ideologi</span><span class="v">${esc(ideLabel(c.ideology).label)}</span></div>
    <p class="muted small">${esc(ideLabel(c.ideology).desc)}</p>
    <div class="kv"><span class="k">Sistem pemerintahan</span><span class="v">${esc(sysLabel(c.system).label)}</span></div>
    <p class="muted small">${esc(sysLabel(c.system).desc)}</p>
    <div class="kv"><span class="k">Ibu kota</span><span class="v">${esc(c.capital)}</span></div>
    <div class="kv"><span class="k">Didirikan</span><span class="v">${esc(c.founded)}</span></div>
    <div class="kv"><span class="k">Wilayah anggota</span><span class="v">${d.memberRegions.map((r) => esc(r.name)).join(', ') || '—'}</span></div>
  </div>
  <div class="panel"><h3>🤝 ALIANSI ANTAR-NEGARA</h3>
    <p class="muted small">Negara yang bersekutu tidak bisa saling serang. Presiden mengusulkan, presiden negara lain menerima.</p>
    ${d.alliances?.length ? d.alliances.map((a) => `<div class="kv"><span class="k">${esc(a.otherName)}</span><span class="v">${a.status === 'active' ? '✅ Sekutu' : a.outgoing ? '⏳ Menunggu jawaban' : '📩 Usulan masuk'} ${a.status === 'active' ? `<button class="btn-danger btn-sm" data-ally-dissolve="${a.id}">BUBARKAN</button>` : !a.outgoing && a.status === 'pending' ? `<button class="btn-gold btn-sm" data-ally-respond="${a.id}|yes">TERIMA</button> <button class="btn-danger btn-sm" data-ally-respond="${a.id}|no">TOLAK</button>` : ''}</span></div>`).join('') : '<p class="muted">Belum ada aliansi.</p>'}
    ${d.isPresident ? `<label style="margin-top:10px">USULKAN ALIANSI KE NEGARA<select id="ally-target">${d.countries.filter((x) => x.id !== c.id).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>
    <button class="btn-gold btn-sm" id="btn-ally">USULKAN ALIANSI</button>` : '<p class="muted small">Hanya presiden yang bisa mengusulkan aliansi.</p>'}
  </div>
  <div class="panel"><h3>⚔️ PERANG ANTAR-NEGARA</h3>
    <p class="muted small">Menang perang = wilayah target DIJAJAH negaramu. Kalah = wilayah tetap milik negara asal. Tidak bisa menyerang sekutu.</p>
    ${d.myMinisterRole === 'defense' ? `<label>SERANG WILAYAH (NEGARA LAIN)<select id="declare-region">${(regionsData.regions || []).filter((r) => r.country_id && r.country_id !== c.id && !r.occupied_by).map((r) => `<option value="${r.id}">${esc(r.name)} — ${esc(r.country_name)}</option>`).join('')}</select></label>
    <button class="btn-danger btn-sm" id="btn-declare-war">DEKLARASIKAN PERANG</button>`
    : d.directWarAllowed ? `<p class="muted small">Parlemen masih kosong (0 kursi) — sebagai Presiden kamu bisa mendeklarasikan perang langsung. Perang baru AKTIF 24 jam setelah deklarasi (semua warga diberitahu). Begitu ada anggota parlemen yang duduk, jalur ini tertutup — perang hanya lewat Kemenhan atau mosi parlemen.</p>
    <label>SERANG WILAYAH (NEGARA LAIN)<select id="declare-region-direct">${(regionsData.regions || []).filter((r) => r.country_id && r.country_id !== c.id && !r.occupied_by).map((r) => `<option value="${r.id}">${esc(r.name)} — ${esc(r.country_name)}</option>`).join('')}</select></label>
    <button class="btn-danger btn-sm" id="btn-declare-war-direct">DEKLARASIKAN PERANG · AKTIF 24 JAM LAGI</button>`
    : '<p class="muted small">Perang antar-negara hanya bisa dideklarasikan oleh Menteri Pertahanan (Kemenhan) — atau lewat mosi parlemen (halaman Parlemen).</p>'}
  </div>
  <div class="panel"><h3>👑 PEMERINTAHAN</h3>
    <div class="kv"><span class="k">${esc(d.presidentTitle)}</span><span class="v">${esc(d.president)}</span></div>
    <div class="kv"><span class="k">Menteri Ekonomi</span><span class="v">${esc(d.ministers.economy)}</span></div>
    <div class="kv"><span class="k">Menteri Luar Negeri</span><span class="v">${esc(d.ministers.foreign)}</span></div>
    <div class="kv"><span class="k">Menteri Dalam Negeri</span><span class="v">${esc(d.ministers.home)}</span></div>
    <div class="kv"><span class="k">Menteri Pertahanan</span><span class="v">${esc(d.ministers.defense)}</span></div>
    <div class="kv"><span class="k">Pemilu Berikutnya</span><span class="v">${d.nextElection ? `${d.nextElection.type === 'president' ? 'Presiden' : 'Parlemen'} — ${fmtDate(d.nextElection.opensAt)}${d.nextElection.status === 'open' ? ' (sedang berlangsung)' : ''}` : 'Belum ada jadwal'}</span></div>
    <p class="muted small"><a href="#/elections" style="color:var(--gold)">Lihat halaman Pemilu →</a></p>
    ${d.isPresident && d.members?.length ? `
    <h3 style="margin-top:12px">🤵 ANGKAT MENTERI</h3>
    <p class="muted small">Menteri membuka wewenang negara: Ekonomi mengusulkan anggaran, Pertahanan memobilisasi + deklarasi perang, Dalam Negeri menetapkan hari libur. Presiden bisa mengganti menteri kapan saja.</p>
    ${[['economy', 'Menteri Ekonomi'], ['foreign', 'Menteri Luar Negeri'], ['home', 'Menteri Dalam Negeri'], ['defense', 'Menteri Pertahanan']].map(([role, label]) => `
    <div class="row"><select id="appoint-${role}" style="flex:1">
      <option value="">— Pilih ${label} —</option>
      ${d.members.map((m) => `<option value="${m.id}">${esc(m.username)}</option>`).join('')}
    </select><button class="btn-gold btn-sm" data-appoint-minister="${role}">ANGKAT</button></div>`).join('')}` : ''}
    ${d.directNameAllowed ? `
    <h3 style="margin-top:12px">📛 TETAPKAN NAMA NEGARA</h3>
    <p class="muted small">Parlemen belum duduk — sebagai Presiden/pendiri kamu bisa menetapkan nama negara langsung, SEKALI saja. Setelah itu nama hanya bisa diubah lewat mosi parlemen.</p>
    <div class="row"><input id="country-name-direct" type="text" placeholder="cth: Federasi Nusantara" maxlength="40" style="flex:1"><button class="btn-gold btn-sm" id="btn-set-name-direct">TETAPKAN NAMA</button></div>` : ''}
    ${d.isPresident ? `
    <h3 style="margin-top:12px">⚖️ WEWENANG PRESIDEN</h3>
    <label>IDEOLOGI NEGARA<select id="country-ideology">
      ${d.ideologies.map((x) => `<option value="${esc(x.id)}" ${x.id === c.ideology ? 'selected' : ''}>${esc(x.label)} — ${esc(x.desc)}</option>`).join('')}
    </select></label>
    <button class="btn-gold btn-sm" id="btn-set-ideology">UBAH IDEOLOGI</button>
    <label style="margin-top:10px">SISTEM PEMERINTAHAN<select id="country-system">
      ${d.systems.map((x) => `<option value="${esc(x.id)}" ${x.id === c.system ? 'selected' : ''}>${esc(x.label)} — ${esc(x.desc)}</option>`).join('')}
    </select></label>
    <button class="btn-gold btn-sm" id="btn-set-system">UBAH SISTEM</button>
    ${c.system === 'diktator' ? `
    <label style="margin-top:10px">PAJAK PENGHASILAN (1–5%)<input id="country-tax" type="number" value="${c.tax_income}" min="1" max="5"></label>
    <button class="btn-gold btn-sm" id="btn-set-tax">UBAH PAJAK</button>
    <p class="muted small">Sebagai Diktator, kamu bisa mengubah pajak langsung tanpa parlemen.</p>` : '<p class="muted small">Pajak diubah lewat UU parlemen (atau pindah ke sistem Diktator untuk mengubah langsung).</p>'}
    <p class="muted small">Ideologi &amp; sistem juga bisa diubah lewat UU yang disahkan parlemen.</p>` : ''}
  </div>
  <div class="panel"><h3>💰 KAS NEGARA</h3>
    <div class="kv"><span class="k">Kas negara</span><span class="v gold-text">${fmt(c.treasury)} emas</span></div>
    <div class="kv"><span class="k">Kas negara (Rupiah)</span><span class="v gold-text">${fmtRp(c.treasury_usd || 0)}</span></div>
    <div class="kv"><span class="k">Pajak penghasilan</span><span class="v">${c.tax_income}%</span></div>
    <div class="kv"><span class="k">Upah lowongan ADMIN</span><span class="v">${Math.round((c.admin_pay_mult || 1) * 100)}% dari upah dasar</span></div>
    <div class="kv"><span class="k">Biaya perjalanan</span><span class="v">${c.travel_tickets || 1} Tiket</span></div>
    <div class="kv"><span class="k">Pajak produksi</span><span class="v">${c.tax_production}%</span></div>
    <div class="kv"><span class="k">Pajak impor / ekspor</span><span class="v">${c.tax_import}% / ${c.tax_export}%</span></div>
    <p class="muted small">Pajak dikelola parlemen. Gaji menteri 113 emas/hari (dicetak permainan). Pajak pasar ${c.tax_income}% masuk ke kas ini.</p>
    ${d.treasurySummary ? `<h3 style="margin-top:12px">📊 RINGKASAN ARUS KAS</h3>
    <p class="muted small">Dijumlah dari buku kas yang sama dengan ARUS KAS di bawah (seluruh riwayat tercatat, bukan 20 terakhir saja).</p>
    <div class="kv"><span class="k">Pemasukan emas</span><span class="v gold-text">+${fmt(d.treasurySummary.gold_in, 2)} emas</span></div>
    <div class="kv"><span class="k">Pengeluaran emas</span><span class="v">${fmt(d.treasurySummary.gold_out, 2)} emas</span></div>
    <div class="kv"><span class="k">Pemasukan Rupiah</span><span class="v gold-text">+${fmtRp(d.treasurySummary.usd_in)}</span></div>
    <div class="kv"><span class="k">Pengeluaran Rupiah</span><span class="v">−${fmtRp(Math.abs(d.treasurySummary.usd_out))}</span></div>
    <div class="kv"><span class="k">Sumbangan masuk</span><span class="v gold-text">${fmt(d.treasurySummary.donated_gold, 2)} emas + ${fmtRp(d.treasurySummary.donated_usd)}</span></div>
    <p class="muted small">${fmt(d.treasurySummary.tx_count)} transaksi tercatat di buku kas.</p>` : ''}
    ${d.treasuryTx?.length ? `<h3 style="margin-top:12px">📒 ARUS KAS (20 TERAKHIR)</h3>
      ${d.treasuryTx.map((t) => `<div class="kv"><span class="k">${esc(t.note || t.kind)}<br><small class="muted">${ago(t.created_at)}</small></span>
      <span class="v">${t.amount >= 0 ? '+' : ''}${t.currency === 'gold' ? fmt(t.amount, 2) + ' emas' : fmtRp(t.amount)}</span></div>`).join('')}`
      : '<p class="muted small" style="margin-top:8px">Belum ada pemasukan pajak — kas negara masih 0 sampai ada yang berdagang.</p>'}
  </div>
  <div class="panel"><h3>🎁 SUMBANG KE KAS NEGARA</h3>
    <p class="muted small">Sumbanganmu masuk kas negaramu dan tercatat di ARUS KAS di atas. Tidak ada hadiah balik — ini murni sumbangan untuk negaramu.</p>
    <div class="row"><input id="donate-gold" type="number" min="1" placeholder="Jumlah emas" style="flex:1"><button class="btn-gold btn-sm" id="btn-donate-gold">SUMBANG EMAS</button></div>
    <div class="row"><input id="donate-rp" type="number" min="1" placeholder="Jumlah (${ME.regionCurrency?.code || 'Rp'})" style="flex:1"><button class="btn-gold btn-sm" id="btn-donate-rp">SUMBANG ${ME.regionCurrency?.code || 'RUPIAH'}</button></div>
    ${d.myDonateItems?.length ? `<div class="row"><select id="donate-commodity">${d.myDonateItems.map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (punya ${fmt(i.qty)})</option>`).join('')}</select><input id="donate-qty" type="number" min="1" value="1" style="max-width:90px"><button class="btn-gold btn-sm" id="btn-donate-item">SUMBANG BAHAN</button></div>
    <p class="muted small">Bahan disumbangkan dari inventarismu (tier 1) — dicatat di kas negara setara nilai acuannya.</p>`
      : '<p class="muted small">Kamu tidak punya bahan tier 1 di inventaris untuk disumbangkan.</p>'}
  </div>
  <div class="panel"><h3>⚖️ WEWENANG MENTERI</h3>
    ${d.activeBudget ? `<div class="kv"><span class="k">Anggaran aktif</span><span class="v">${{ claim: 'Pasokan +2 Emas', train: 'Latihan −10%', war: 'Dana Perang +10%' }[d.activeBudget.kind] || d.activeBudget.kind} · sampai ${fmtDate(d.activeBudget.until)}</span></div>` : '<p class="muted small">Tidak ada anggaran aktif.</p>'}
    ${d.mobilizationUntil > Date.now() ? `<div class="kv"><span class="k">Mobilisasi</span><span class="v">aktif sampai ${fmtDate(d.mobilizationUntil)} · +10% kerusakan perang</span></div>` : ''}
    ${d.myMinisterRole === 'economy' ? `
      <label>JENIS ANGGARAN<select id="budget-kind">
        <option value="claim">Pasokan Harian +2 Emas</option>
        <option value="train">Latihan 10% Lebih Murah</option>
        <option value="war">Dana Perang (+10% Kerusakan)</option>
      </select></label>
      <label>JUMLAH (50–500 EMAS DARI KAS NEGARA)<input id="budget-amount" type="number" value="100" min="50" max="500"></label>
      <p class="muted small">Diisulkan Menteri Ekonomi · voting parlemen 3 hari · efek 7 hari bila lolos.</p>
      <button class="btn-gold" id="btn-budget">USULKAN ANGGARAN</button>` : ''}
    ${d.myMinisterRole === 'defense' ? `
      <p class="muted small">Mobilisasi: 100 emas kas negara · kerusakan perang semua warga +10% selama 24 jam.</p>
      <button class="btn-gold" id="btn-mobilize" ${d.mobilizationUntil > Date.now() ? 'disabled' : ''}>${d.mobilizationUntil > Date.now() ? 'MOBILISASI AKTIF' : 'MOBILISASI PERTAHANAN'}</button>` : ''}
    ${d.myMinisterRole === 'home' ? `
      <p class="muted small">Hari libur: 50 emas kas negara · semua warga +20 energi · sekali per 24 jam.</p>
      <button class="btn-gold" id="btn-holiday">TETAPKAN HARI LIBUR</button>` : ''}
    ${!d.myMinisterRole ? '<p class="muted small">Kamu bukan menteri. Wewenang ini hanya untuk Menteri Ekonomi, Pertahanan, dan Dalam Negeri.</p>' : ''}
  </div>
  ${d.wars.length ? `<div class="panel"><h3>⚔️ PERANG AKTIF</h3>${d.wars.map((w) => `<div class="kv"><span class="k">${esc(w.name)}${w.status === 'declared' ? ' ⏳' : ''}</span><span class="v">${w.status === 'declared' ? 'dimulai ' + fmtDate(w.created_at + 24 * 60 * 60 * 1000) : fmt(w.score_a) + ' vs ' + fmt(w.score_d)}</span></div>`).join('')}</div>` : ''}` : `
  <div class="panel"><h3>🕊️ WILAYAHMU BELUM BERNEGARA</h3>
    <p>Wilayah kewarganegaraanmu adalah <b>${esc(d.myRegion?.name || '')}</b> — wilayah ini belum bernegara. Kamu bisa mendirikan negara sendiri (wilayahmu jadi ibu kota) atau mengusulkan wilayahmu bergabung dengan negara yang sudah ada.</p>
    <div class="kv"><span class="k">Wilayahmu</span><span class="v">${esc(d.myRegion?.name || '')} · ${esc(d.myRegion?.type || '')}</span></div>
    <div class="kv"><span class="k">Levelmu</span><span class="v">${ME.citizen.level} (butuh Level ${rules.minLevel} untuk mendirikan negara)</span></div>
    <div class="kv"><span class="k">Emasmu</span><span class="v">${fmt(ME.citizen.gold)} (butuh ${rules.costGold} emas)</span></div>
  </div>
  ${d.countries.length ? `<div class="panel"><h3>🏳️ NEGARA-NEGARA YANG ADA</h3>
    ${d.countries.map((n) => `<div class="card"><div class="panel-head"><h4>${esc(n.name)}</h4><span class="chip">${esc(ideLabel(n.ideology).label)} · ${esc(sysLabel(n.system).label)}</span></div>
      <p class="muted small">Ibu kota ${esc(n.capital)} · ${n.region_count} wilayah · ${n.citizen_count} warga · ${esc(n.president_title)}: ${esc(n.president_name || 'Kosong')}</p>
      <button class="btn-gold btn-sm" data-join-country="${n.id}">USULKAN ${esc(d.myRegion?.name || 'WILAYAHMU')} BERGABUNG</button></div>`).join('')}
    <p class="muted small">Unifikasi: usulanmu divoting warga wilayahmu selama ${rules.joinVoteDays} hari. Lolos bila YA &gt; TIDAK dan YA minimal ${rules.joinMinYes} suara.</p>
  </div>` : '<div class="panel"><h3>🏳️ NEGARA-NEGARA YANG ADA</h3><p class="muted">Belum ada negara sama sekali. Jadilah pendiri negara pertama!</p></div>'}
  ${d.openJoins.length ? `<div class="panel"><h3>🗳️ USULAN UNIFIKASI UNTUK WILAYAHMU</h3>
    ${d.openJoins.map((j) => {
      const myVote = d.myJoinVotes[j.id];
      return `<div class="card"><h4>Bergabung dengan ${esc(j.country_name)}</h4>
      <p class="muted small">Berakhir ${fmtDate(j.ends_at)} · Ya ${j.yes} · Tidak ${j.no}</p>
      ${myVote ? `<p class="teal-text small">✓ Kamu memilih: ${myVote === 'yes' ? 'Ya' : 'Tidak'}</p>`
        : `<div class="row"><button class="btn-gold btn-sm" data-jvote="${j.id}|yes">YA</button><button class="btn-danger btn-sm" data-jvote="${j.id}|no">TIDAK</button></div>`}</div>`;
    }).join('')}
  </div>` : ''}
  <div class="panel"><h3>🏴 DIRIKAN NEGARA</h3>
    <p class="muted small">Syarat: Level ${rules.minLevel} + ${rules.costGold} emas. Wilayahmu (${esc(d.myRegion?.name || '')}) jadi ibu kota + wilayah pertama. Pendiri BUKAN otomatis presiden — presiden dipilih lewat pemilu (calon lewat kepala partai). Pemilu presiden pertama 7 hari setelah didirikan; pemilu parlemen paling cepat saat parlemen dibuka (28 Nov 2026 20:00 WIB).</p>
    <p class="muted small">Nama negara TIDAK dipilih pendiri saat mendirikan — tapi presiden/pendiri bisa menetapkannya langsung di halaman ini (panel PEMERINTAHAN) sebelum parlemen pertama duduk; setelah itu nama ditetapkan parlemen lewat mosi.</p>
    <label>IDEOLOGI<select id="country-ideology-new">
      ${d.ideologies.map((x) => `<option value="${esc(x.id)}">${esc(x.label)} — ${esc(x.desc)}</option>`).join('')}
    </select></label>
    <label>SISTEM PEMERINTAHAN<select id="country-system-new">
      ${d.systems.map((x) => `<option value="${esc(x.id)}">${esc(x.label)} — ${esc(x.desc)}</option>`).join('')}
    </select></label>
    <button class="btn-gold" id="btn-found-country">DIRIKAN NEGARA · ${rules.costGold} EMAS</button>
  </div>`;
  // Mata uang daerah (v7.0.25): kurs semua wilayah — kode, kurs (1 unit =
  // Rp sekian), dan indeks kota; ★ = wilayah anggota negaraku. Tampil di
  // kedua keadaan (bernegara / merdeka) karena kurs berlaku untuk semua.
  const currencyPanel = `<div class="panel"><h3>💱 MATA UANG DAERAH</h3>
    <p class="muted small">Tiap wilayah punya mata uang sendiri — kursnya dihitung tiap hari dari keadaan kota (populasi, produksi, kas negara, aktivitas pasar, pendidikan, skor kota). Saldomu tersimpan dalam mata uang daerah wilayah domisilimu; nilai Rupiahnya ikut bergerak mengikuti kurs (bisa naik/turun). Harga pasar lokal ditampilkan dalam mata uang daerah penjual. ★ = wilayah negaramu.</p>
    ${(regionsData.regions || []).map((r) => `<div class="kv"><span class="k">${esc(r.name)}${c && r.country_id === c.id ? ' ★' : ''}</span><span class="v">${esc(r.currency_code || '—')} · 1 ${esc(r.currency_code || '')} = Rp${fmt(Number(r.exchange_rate) || 1, 2)} · indeks ${fmt(Number(r.city_index) || 100, 2)}</span></div>`).join('') || '<p class="muted">Memuat kurs…</p>'}
  </div>`;
  // page() mengembalikan <h2> judul + sub + body — judul/sub dihitung di
  // atas supaya kedua keadaan (bernegara / merdeka) memakai pola yang sama.
  $('#page').innerHTML = page(title, sub, body + currencyPanel);
  // Sumbang ke kas negara (v4.6.0, saran LIO): emas / Rupiah / bahan.
  $('#btn-donate-gold')?.addEventListener('click', async () => {
    try { const r = await post('/api/country/donate', { type: 'gold', amount: Number($('#donate-gold').value) }); toast(`Sumbangan ${fmt(r.amount)} emas diterima. Kas negara kini ${fmt(r.treasury)} emas.`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-donate-rp')?.addEventListener('click', async () => {
    try { const r = await post('/api/country/donate', { type: 'usd', amount: Number($('#donate-rp').value) }); toast(`Sumbangan ${ME.regionCurrency ? fmtLocal(r.amount, ME.regionCurrency) : fmtRp(r.amount)} diterima.`); await refreshMe(); route(); } // v7.0.46: sumbangan diketik dalam unit lokal.
    catch (e) { toast(e.message); }
  });
  $('#btn-donate-item')?.addEventListener('click', async () => {
    try { const r = await post('/api/country/donate', { type: 'item', commodity: $('#donate-commodity').value, qty: Number($('#donate-qty').value) }); toast(`Sumbangan ${r.qty}× ${r.commodity} diterima (setara ${fmtRp(r.amount)}).`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-budget')?.addEventListener('click', async () => {
    try { await post('/api/country/budget', { kind: $('#budget-kind').value, amount: Number($('#budget-amount').value) }); toast('Anggaran diusulkan! Voting parlemen 3 hari.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-mobilize')?.addEventListener('click', async () => {
    if (!confirm('Mobilisasi pertahanan? 100 emas dari kas negara. Kerusakan perang semua warga +10% selama 24 jam.')) return;
    try { await post('/api/country/mobilize', {}); toast('Negara dimobilisasi!'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-holiday')?.addEventListener('click', async () => {
    if (!confirm('Tetapkan hari libur? 50 emas dari kas negara. Semua warga +20 energi.')) return;
    try { await post('/api/country/holiday', {}); toast('Hari libur ditetapkan!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-set-ideology')?.addEventListener('click', async () => {
    if (!confirm('Ubah ideologi negara? Efeknya langsung berlaku.')) return;
    try { await post('/api/country/ideology', { ideology: $('#country-ideology').value }); toast('Ideologi negara diubah.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-set-system')?.addEventListener('click', async () => {
    if (!confirm('Ubah sistem pemerintahan? Cara presiden dipilih bisa berubah.')) return;
    try { await post('/api/country/system', { system: $('#country-system').value }); toast('Sistem pemerintahan diubah.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-set-tax')?.addEventListener('click', async () => {
    try { await post('/api/country/tax', { tax: Number($('#country-tax').value) }); toast('Pajak diubah.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-found-country')?.addEventListener('click', async () => {
    if (!confirm(`Dirikan negara baru dengan ibu kota ${d.myRegion?.name || ''}? Biaya ${rules.costGold} emas.`)) return;
    try {
      await post('/api/countries', { ideology: $('#country-ideology-new').value, system: $('#country-system-new').value });
      toast('Negaramu berdiri!'); await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-join-country]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/countries/${b.dataset.joinCountry}/join`); toast('Usulan unifikasi dibuat! Voting warga wilayahmu 3 hari.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-ally-respond]').forEach((b) => b.onclick = async () => {
    const [id, ans] = b.dataset.allyRespond.split('|');
    try { await post(`/api/alliances/${id}/respond`, { accept: ans === 'yes' }); toast(ans === 'yes' ? 'Aliansi disetujui!' : 'Usulan aliansi ditolak.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-ally-dissolve]').forEach((b) => b.onclick = async () => {
    if (!confirm('Bubarkan aliansi ini? Kedua negara bisa saling serang lagi.')) return;
    try { await post(`/api/alliances/${b.dataset.allyDissolve}/dissolve`, {}); toast('Aliansi dibubarkan.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-ally')?.addEventListener('click', async () => {
    try { await post(`/api/countries/${$('#ally-target').value}/ally`, {}); toast('Usulan aliansi dikirim!'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-declare-war')?.addEventListener('click', async () => {
    if (!confirm('Deklarasikan perang antar-negara? Perang berlangsung 24 jam. Menang = wilayah target dijajah negaramu.')) return;
    try { const r = await post('/api/wars/declare', { region_id: Number($('#declare-region').value) }); toast('Perang dideklarasikan!'); location.hash = '#/war/' + r.warId; }
    catch (e) { toast(e.message); }
  });
  // (v6.0.0) Deklarasi perang LANGSUNG presiden — aktif 24 jam lagi.
  $('#btn-declare-war-direct')?.addEventListener('click', async () => {
    if (!confirm('Deklarasikan perang langsung sebagai Presiden? Perang baru AKTIF 24 jam lagi — semua warga diberitahu sekarang. Menang = wilayah target dijajah negaramu.')) return;
    try { const r = await post('/api/wars/declare', { region_id: Number($('#declare-region-direct').value) }); toast('Perang dideklarasikan! Aktif 24 jam lagi — semua warga sudah diberitahu.'); location.hash = '#/war/' + r.warId; }
    catch (e) { toast(e.message); }
  });
  // (v6.0.0) Angkat menteri — POST /api/country/appoint (server sudah ada).
  $$('[data-appoint-minister]').forEach((b) => b.onclick = async () => {
    const role = b.dataset.appointMinister;
    const sel = $('#appoint-' + role);
    if (!sel?.value) { toast('Pilih dulu warga yang akan diangkat.'); return; }
    try { await post('/api/country/appoint', { role, citizen_id: Number(sel.value) }); toast('Menteri diangkat!'); route(); }
    catch (e) { toast(e.message); }
  });
  // (v6.0.0) Tetapkan nama negara langsung (sekali, sebelum parlemen duduk).
  $('#btn-set-name-direct')?.addEventListener('click', async () => {
    const name = $('#country-name-direct').value.trim();
    if (!name) { toast('Tulis dulu nama negara.'); return; }
    if (!confirm(`Tetapkan nama negara menjadi "${name}"? Ini hanya bisa dilakukan SEKALI sebelum parlemen duduk.`)) return;
    try { await post('/api/country/name', { name }); toast(`Negara kini bernama ${name}!`); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-jvote]').forEach((b) => b.onclick = async () => {
    const [id, vote] = b.dataset.jvote.split('|');
    try { await post(`/api/countries/joins/${id}/vote`, { vote }); toast('Suaramu tercatat.'); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- STATISTIK ----------
ROUTES.stats = async () => {
  const [stats, fx] = await Promise.all([api('/api/stats'), api('/api/fx')]);
  const w = stats.world;
  const cell = (label, num, sub) => `<div class="stat-cell"><div class="stat-label">${label}</div><div class="stat-num">${num}</div><div class="stat-sub">${sub}</div></div>`;
  const emptyRows = '<p class="muted">Belum ada data.</p>';
  const levelRows = (rows) => rows.length ? rows.map((x, i) => `
    <div class="leader-row"><span class="leader-rank">${i + 1}</span>
      <div class="leader-main"><div class="leader-name" data-goto="#/profile/${encodeURIComponent(x.username)}" style="cursor:pointer" title="Lihat profil ${esc(x.username)}">${esc(x.username)}${titleTag(x.title)}</div><div class="leader-sub">${esc(x.region_name)}${x.country_name ? ' · ' + esc(x.country_name) : ' · Belum Bernegara'}${x.online ? ' · <span class="online-badge">● Online</span>' : (x.last_seen_at ? ' · Terakhir online ' + ago(x.last_seen_at) : '')}</div>
      <div class="bar leader-bar"><i style="width:${Math.round((Number(x.level) / (Number(rows[0]?.level) || 1)) * 100)}%"></i></div></div>
      <span class="leader-val">LV ${x.level} <small>${fmt(x.xp)} XP</small></span></div>`).join('') : emptyRows;
  const regionRows = (rows) => rows.length ? rows.map((x, i) => `
    <div class="leader-row"><span class="leader-rank">${i + 1}</span>
      <div class="leader-main"><div class="leader-name">${esc(x.name)}</div><div class="leader-sub">${esc(x.country_name || 'Belum Bernegara')} · ${esc(x.type)}</div>
      <div class="bar leader-bar"><i style="width:${Math.round((Number(x.citizens) / (Number(rows[0]?.citizens) || 1)) * 100)}%"></i></div></div>
      <span class="leader-val">${fmt(x.citizens)} <small>warga</small></span></div>`).join('') : emptyRows;
  const partyRows = (rows) => rows.length ? rows.map((x, i) => `
    <div class="leader-row"><span class="leader-rank">${i + 1}</span>
      <div class="leader-main"><div class="leader-name" data-goto="#/parties/${x.id}" style="cursor:pointer" title="Lihat detail partai ${esc(x.name)}">${esc(x.name)} <span class="party-tag">[${esc(x.tag)}]</span></div><div class="leader-sub">${fmt(x.members)} anggota</div>
      <div class="bar leader-bar"><i style="width:${Math.round((Number(x.members) / (Number(rows[0]?.members) || 1)) * 100)}%"></i></div></div>
      <span class="leader-val">${fmt(x.members)} <small>anggota</small></span></div>`).join('') : emptyRows;
  $('#page').innerHTML = page('STATISTIK', 'Angka nyata dari dunia — tanpa data palsu.', `
  <div class="panel"><h3>📜 CATATAN DUNIA — SEPANJANG MASA</h3>
    <div class="stat-grid">
      ${cell('⚔️ Perang Diumumkan', fmt(w.wars), `${fmt(w.warsActive)} masih berlangsung`)}
      ${cell('🔥 Pemberontakan', fmt(w.rebellions), `dukungan aktif di ${fmt(w.rebellionRegions)} wilayah`)}
      ${cell('💥 Kerusakan Diberikan', fmt(w.damage), 'total damage perang')}
      ${cell('🔫 Senjata Digunakan', fmt(w.weapons), '1 senjata per serangan')}
      ${cell('🏗️ Bangunan Berdiri', fmt(w.buildings), 'konvoi aktif')}
      ${cell('📰 Artikel Terbit', fmt(w.articles), `dari ${fmt(w.newspapers)} surat kabar`)}
      ${cell('🗞️ Surat Kabar', fmt(w.newspapers), 'koran terdaftar')}
      ${cell('🤝 Transaksi Dagang', fmt(w.contracts), 'transaksi pasar')}
    </div>
    <div class="stat-grid" style="margin-top:12px">
      ${cell('🚩 Partai', fmt(w.parties), 'partai terdaftar')}
      ${cell('🏭 Perusahaan', fmt(w.companies), 'perusahaan aktif')}
    </div>
    <p class="muted small" style="margin-top:10px">Populasi dunia ${fmt(w.population)} warga · ${fmt(w.regions)} wilayah · ${fmt(w.countries)} negara · ${fmt(w.freeRegions)} wilayah belum bernegara.</p>
  </div>
  <div class="panel"><h3>🏆 PEMIMPIN TIAP DAFTAR — LEVEL TERTINGGI</h3>
    <div id="leaders-level">${levelRows(stats.topLevel)}</div>
    <button class="btn-text gold" type="button" data-full="level">LIHAT SEMUA ›</button>
  </div>
  <div class="panel"><h3>👥 PEMIMPIN TIAP DAFTAR — WARGA TERBANYAK</h3>
    <div id="leaders-regions">${regionRows(stats.topRegions)}</div>
    <button class="btn-text gold" type="button" data-full="regions">LIHAT SEMUA ›</button>
  </div>
  <div class="panel"><h3>🚩 PEMIMPIN TIAP DAFTAR — PARTAI TERBESAR</h3>
    <div id="leaders-parties">${partyRows(stats.topParties)}</div>
    <button class="btn-text gold" type="button" data-full="parties">LIHAT SEMUA ›</button>
  </div>
  <div class="panel"><h3>💱 VALAS</h3>
    <div class="kv"><span class="k">Kurs cetak</span><span class="v">1 emas = ${fmtRp(10)}</span></div>
    <div class="kv"><span class="k">Jual terbaik</span><span class="v">${fx.bestSell != null ? (ME.regionCurrency ? fmtLocal(fx.bestSell, ME.regionCurrency) : fmtRp(fx.bestSell)) : '—'}</span></div>
    <div class="kv"><span class="k">Beli terbaik</span><span class="v">${fx.bestBuy != null ? (ME.regionCurrency ? fmtLocal(fx.bestBuy, ME.regionCurrency) : fmtRp(fx.bestBuy)) : '—'}</span></div>
    <div class="kv"><span class="k">Transaksi 24 jam</span><span class="v">${fmt(fx.stats.tx)} · ${fmt(fx.stats.volume, 2)} emas</span></div>
  </div>`);
  $$('[data-full]').forEach((b) => b.onclick = async () => {
    const kind = b.dataset.full;
    b.disabled = true; b.textContent = 'Memuat…';
    try {
      const d = await api('/api/stats?full=' + kind);
      const el = $('#leaders-' + kind);
      if (!el || !d.fullList) return;
      el.innerHTML = kind === 'level' ? levelRows(d.fullList) : kind === 'regions' ? regionRows(d.fullList) : partyRows(d.fullList);
      b.hidden = true;
    } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'LIHAT SEMUA ›'; }
  });
};

// ---------- RIWAYAT DAGANG ----------
// v6.0.0 (Squad F): dulu bernama "Kontrak" — padahal isinya hanya riwayat
// transaksi pasar, tidak ada objek/API kontrak. Rename tampilan saja;
// route #/contracts + API tidak berubah.
// ---------- SENSUS DUNIA (v6.0.0, Squad D) ----------
// Ranking dari data yang ada — kompetisi tanpa combat: terkaya, terkuat,
// paling aktif koran, paling banyak begadang (chat 00:00–04:59), paling
// rajin kerja, paling banyak dagang.
ROUTES.census = async () => {
  const d = await api('/api/census');
  const emptyRows = '<p class="muted">Belum ada data.</p>';
  const rows = (list, val) => list.length ? list.map((x, i) => `
    <div class="leader-row"><span class="leader-rank">${i + 1}</span>
      <div class="leader-main"><div class="leader-name" data-goto="#/profile/${encodeURIComponent(x.username)}" style="cursor:pointer" title="Lihat profil ${esc(x.username)}">${esc(x.username)}${titleTag(x.title)}</div>
      <div class="bar leader-bar"><i style="width:${Math.round((Number(val(x)) / (Number(val(list[0])) || 1)) * 100)}%"></i></div></div>
      <span class="leader-val">${val(x)}</span></div>`).join('') : emptyRows;
  $('#page').innerHTML = page('SENSUS DUNIA', 'Peringkat warga dari data yang ada — tanpa bot, tanpa angka palsu.', `
  <div class="panel census-richest"><h3>💰 TERKAYA (emas + mata uang daerah)</h3>${d.goldPriceRp != null ? `<p class="muted small">Harga emas: ${fmtIDR(d.goldPriceRp)} / emas (${d.goldPriceSource === 'valas' ? 'kurs VALAS' : 'acuan — belum ada penawaran VALAS'})</p>` : ''}${rows(d.richest, (x) => `◈ ${fmt(x.gold)} · ${x.curCode && x.curRate ? fmtMoney(x.usd, x.curCode) : fmtIDR(x.usd)}`)}</div>
  <div class="panel"><h3>💪 TERKUAT (Kekuatan)</h3>${rows(d.strongest, (x) => `LV ${x.attr_str} · ${fmt(x.total_damage)} damage`)}</div>
  <div class="panel"><h3>📰 PALING AKTIF KORAN (pembaca)</h3>${rows(d.press, (x) => `${fmt(x.views)} pembaca · ${x.articles} artikel`)}</div>
  <div class="panel"><h3>🌙 PALING BANYAK BEGADANG (chat 00:00–04:59)</h3>${rows(d.nightOwls, (x) => `${fmt(x.n)} pesan`)}</div>
  <div class="panel"><h3>🏭 PALING RAJIN KERJA (giliran)</h3>${rows(d.workers, (x) => `${fmt(x.shifts)} shift`)}</div>
  <div class="panel"><h3>🤝 PALING BANYAK DAGANG (transaksi)</h3>${rows(d.traders, (x) => `${fmt(x.trades_completed)} transaksi`)}</div>`);
};

ROUTES.contracts = async () => {
  const local = await api('/api/market?scope=local');
  const glob = await api('/api/market?scope=global');
  const all = [...local.recentTx.map((t) => ({ ...t, scope: 'Lokal' })), ...glob.recentTx.map((t) => ({ ...t, scope: 'Global' }))]
    .sort((a, b) => b.created_at - a.created_at);
  $('#page').innerHTML = page('RIWAYAT DAGANG', 'Catatan perdagangan yang sudah terjadi — riwayat transaksi antar warga.', `
  <div class="panel"><h3>🧾 RIWAYAT DAGANG</h3>
    <p class="muted small">Setiap pembelian di pasar tercatat di sini. Ini hanya riwayat transaksi — tidak ada kontrak yang mengikat.</p>
    ${all.length ? all.map((t) => `<div class="kv"><span class="k">${esc(t.commodity_name)} T${t.tier} ×${t.qty} <span class="chip">${t.scope}</span></span>
      <span class="v">${t.scope === 'Global' ? fmt(t.total, 2) + ' emas' : (ME.regionCurrency ? fmtLocal(t.total, ME.regionCurrency) : fmtRp(t.total))} · ${ago(t.created_at)}</span></div>`).join('')
      : emptyState('🧾', 'Belum ada transaksi', 'Pasar masih kosong. Jadilah yang pertama berdagang!')}
  </div>`);
};

// ---------- PARTAI ----------
// Acak urutan (Fisher-Yates) — dipakai HANYA untuk daftar gabung partai
// di #/parties (perintah pemilik 1 Des 2026: partai terbesar tidak boleh
// selalu di atas, tidak adil). API /api/parties TIDAK diubah (tetap
// seats DESC) — halaman Pemilu hanya memakai parties.mine + parties.members
// dari endpoint itu, dan surat suara parlemen datang dari /api/elections,
// jadi urutan pemilu/parlemen tidak tersentuh. Shuffle di sini hanya
// mengubah urutan tampil di halaman gabung, tiap kali halaman dibuka.
function shuffleArr(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const PARTY_ROLE_LABEL = { leader: '👑 Ketua', secretary: '📋 Sekretaris', member: 'Anggota', pending: '⏳ Menunggu' };
ROUTES.parties = async (arg) => {
  // Detail partai: #/parties/<id> — isi + daftar member + urus lamaran.
  if (arg && /^\d+$/.test(arg)) { await partyDetail(Number(arg)); return; }
  const data = await api('/api/parties');
  // Daftar gabung diacak tiap kali dibuka (lihat shuffleArr di atas).
  const partiesAcak = shuffleArr(data.parties);
  $('#page').innerHTML = page('PARTAI-PARTAI', 'Bergabunglah dengan salah satu partai — atau dirikan partaimu sendiri dan bawa ke parlemen.', `
  <div class="panel"><h3>🚩 PARTAIMU</h3>
    ${data.mine ? `
      <div class="kv"><span class="k">${esc(data.mine.display_name || data.mine.name)} [${esc(data.mine.tag)}]</span><span class="v">${esc(data.mine.ideology)} · ${typeof partySeatsChip === 'function' ? partySeatsChip(data.mine) : data.mine.seats + ' kursi'}${typeof partySeatsBreakdown === 'function' ? partySeatsBreakdown(data.mine) : ''}</span></div>
      <p class="muted small">Ketua: ${esc(data.mine.leader_name)}</p>
      <button class="btn-ghost btn-sm" data-goto="#/parties/${data.mine.id}" style="margin-top:6px">Lihat Detail & Member Partai</button>
      <button class="btn-gold btn-sm" data-goto="#/chat/partai" style="margin-top:6px">💬 CHAT PARTAI</button>
      ${data.pending.length ? `<h3 style="margin-top:12px">📥 LAMARAN MASUK</h3>
        ${data.pending.map((p) => `<div class="kv"><span class="k">${esc(p.username)}${p.is_home ? ' <span class="muted small">· Markas</span>' : p.region_name ? ` <span class="muted small">· cabang ${esc(p.region_name)}</span>` : ''}</span><span class="v"><button class="btn-gold btn-sm" data-approve="${p.citizen_id}">Setujui</button> <button class="btn-ghost btn-sm" data-reject="${p.citizen_id}">Tolak</button></span></div>`).join('')}` : ''}
      <button class="btn-ghost btn-sm" data-leave="${data.mine.id}" style="margin-top:10px">Keluar dari Partai</button>`
    : `<div class="empty"><div class="big-ico">🚩</div><h3>BELUM PUNYA PARTAI</h3>
      <p class="muted">Bergabunglah dengan salah satu partai di sini — atau dirikan partaimu sendiri dan bawa ke parlemen.</p></div>
      <div class="row"><span class="chip red">Level 10 — kamu level ${ME.citizen.level}</span><span class="chip teal">50 emas — kamu punya ${fmt(ME.citizen.gold)}</span></div>
      <button class="btn-gold big" id="btn-new-party" style="margin-top:12px">+ DIRIKAN PARTAI</button>
      <div id="party-form"></div>`}
  </div>
  <div class="panel"><h3>❓ GABUNG PARTAI ≠ PINDAH WILAYAH</h3>
    <p class="muted small">Gabung partai = masuk kelompok politik (untuk pemilu parlemen &amp; kursi). <b>Kewarganegaraanmu TIDAK ikut pindah</b> — kewarganegaraan diatur lewat Peta: kunjungi wilayah lain dengan BEPERGIAN (1 Tiket, beberapa menit perjalanan), atau pindah kewarganegaraan dengan PINDAH KEWARGANEGARAAN di halaman wilayah (gratis, bisa pindah lagi setelah 7 hari — tombolnya aktif setelah kamu tiba di wilayah itu, jadi BEPERGIAN dulu). Jadi ajakan "masuk Jakarta dan gabung partaiku" itu <b>dua langkah berbeda</b>.</p>
  </div>
  <div class="panel"><h3>🗺️ PETA KEKUATAN</h3>
    <p class="muted small">Urutan partai di bawah diacak setiap kali halaman ini dibuka — tidak ada partai yang selalu di atas. Angka kursi = total kursi partai di semua negara.</p>
    ${partiesAcak.length ? partiesAcak.map((p) => `
      <div class="card"><div class="panel-head"><h4>${esc(p.display_name || p.name)} [${esc(p.tag)}]</h4><span class="chip">${typeof partySeatsChip === 'function' ? partySeatsChip(p) : p.seats + ' kursi'}</span></div>
      <p class="muted small">Ketua: ${esc(p.leader_name)} · ${esc(p.ideology)} · ${p.members} anggota · ${p.type === 'open' ? 'Terbuka' : p.type === 'application' ? 'Lewat Lamaran' : 'Tertutup'}${typeof partySeatsBreakdown === 'function' ? partySeatsBreakdown(p) : ''}</p>
      <button class="btn-ghost btn-sm" data-goto="#/parties/${p.id}">LIHAT DETAIL</button>
      ${!data.mine ? `<button class="btn-gold btn-sm" data-join="${p.id}">${p.type === 'application' ? 'KIRIM LAMARAN' : 'GABUNG'}</button>` : ''}</div>`).join('')
      : '<p class="muted">Belum ada partai. Jadilah pendiri pertama!</p>'}
  </div>
  <div class="panel"><h3>🏛️ POLITIK NEGARA</h3>
    ${ME.country ? `
    <div class="kv"><span class="k">Negaramu</span><span class="v">${esc(ME.country.name)}</span></div>
    <div class="kv"><span class="k">Sistem</span><span class="v">${esc(ME.country.system)}</span></div>
    <div class="kv"><span class="k">Ideologi</span><span class="v">${esc(ME.country.ideology)}</span></div>
    <div class="kv"><span class="k">Parlemen</span><span class="v">60 kursi</span></div>
    <div class="kv"><span class="k">Pemilu</span><span class="v">Lihat di halaman Pemilu</span></div>`
    : `<p class="muted">Kamu belum bernegara — kursimu di parlemen baru ada setelah wilayahmu bergabung dengan sebuah negara.</p>
    <button class="btn-gold btn-sm" data-goto="#/country">Buka Halaman Negara</button>`}
  </div>`);
  $('#btn-new-party')?.addEventListener('click', () => {
    $('#party-form').innerHTML = `
      <div class="card selected" style="margin-top:12px"><h4>DIRIKAN PARTAI — Level 10 + 50 emas</h4>
      <label>NAMA PARTAI<input id="p-name" placeholder="cth: Partai Adil"></label>
      <label>SINGKATAN (2–6 huruf kapital)<input id="p-tag" placeholder="cth: ADIL"></label>
      <label>IDEOLOGI<select id="p-ideology"><option>Konservatif</option><option>Progresif</option><option>Sosialis</option></select></label>
      <label>JENIS<select id="p-type"><option value="open">Terbuka — gabung langsung</option><option value="application">Lewat Lamaran</option><option value="closed">Tertutup</option></select></label>
      <button class="btn-gold" id="p-submit">DIRIKAN PARTAI</button></div>`;
    $('#p-submit').onclick = async () => {
      try {
        await post('/api/parties', { name: $('#p-name').value.trim(), tag: $('#p-tag').value.trim().toUpperCase(), ideology: $('#p-ideology').value, type: $('#p-type').value });
        toast('Partai didirikan!'); await refreshMe(); route();
      } catch (e) { toast(e.message); }
    };
  });
  $$('[data-join]').forEach((b) => b.onclick = async () => {
    try { const r = await post(`/api/parties/${b.dataset.join}/join`); toast(r.role === 'pending' ? 'Lamaran dikirim. Menunggu persetujuan ketua.' : r.display_name ? 'Kamu resmi bergabung dengan partai ' + r.display_name + '!' : 'Kamu resmi bergabung dengan partai!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-approve]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/parties/${data.mine.id}/approve`, { citizen_id: Number(b.dataset.approve) }); toast('Lamaran disetujui.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-approve]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/parties/${data.mine.id}/approve`, { citizen_id: Number(b.dataset.approve) }); toast('Lamaran disetujui.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-reject]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/parties/${data.mine.id}/reject`, { citizen_id: Number(b.dataset.reject) }); toast('Lamaran ditolak.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-leave]').forEach((b) => b.onclick = async () => {
    // Tahap 3: keluar partai itu destruktif (kehilangan jabatan/kursi partai
    // bila ada) — minta konfirmasi dulu.
    if (!confirm('Keluar dari partai ini? Kamu kehilangan keanggotaan dan jabatan di partai bila ada.')) return;
    try { await post(`/api/parties/${b.dataset.leave}/leave`); toast('Kamu keluar dari partai.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
};

// Detail partai (v5.6.0): isi partai + daftar member dengan jabatan +
// urus lamaran (ketua/sekretaris) + angkat/copot sekretaris (ketua saja).
async function partyDetail(id) {
  const d = await api('/api/parties/' + id);
  const p = d.party;
  const canManage = d.myRole === 'leader' || d.myRole === 'secretary';
  // Fix #97: negara tempat partai punya kursi kosong (bisa diisi ketua
  // lewat penunjukan) + nama negara kursi yang dipegang tiap anggota.
  const mpAvail = (d.mp_seats || []).filter((s) => s.available > 0);
  const mpCountryName = (cid) => ((d.mp_assignments || []).find((a) => a.citizen_id === cid) || {}).country_name || '';
  $('#page').innerHTML = page('PARTAI — ' + (p.display_name || p.name).toUpperCase(), 'Isi partai, daftar member, dan jabatan di dalamnya.', `
  <div class="panel"><h3>🚩 ${esc(p.display_name || p.name)} [${esc(p.tag)}]</h3>
    <div class="kv"><span class="k">Ideologi</span><span class="v">${esc(p.ideology)}</span></div>
    <div class="kv"><span class="k">Ketua</span><span class="v"><span data-goto="#/profile/${encodeURIComponent(p.leader_name)}" style="cursor:pointer" title="Lihat profil ${esc(p.leader_name)}">${esc(p.leader_name)}</span></span></div>
    <div class="kv"><span class="k">Wilayah asal</span><span class="v">${p.home_region_name ? esc(p.home_region_name) : '—'}</span></div>
    <div class="kv"><span class="k">Jenis</span><span class="v">${p.type === 'open' ? 'Terbuka — gabung langsung' : p.type === 'application' ? 'Lewat Lamaran' : 'Tertutup'}</span></div>
    <div class="kv"><span class="k">Anggota</span><span class="v">${p.members} warga · ${typeof partySeatsChip === 'function' ? partySeatsChip(p) : p.seats + ' kursi'} di parlemen${typeof partySeatsBreakdown === 'function' ? partySeatsBreakdown(p) : ''}</span></div>
    ${d.myRole ? `<p class="muted small">Jabatanmu: ${PARTY_ROLE_LABEL[d.myRole] || d.myRole}</p>` : ''}
    ${(d.myRole === 'leader' || d.myRole === 'secretary' || d.myRole === 'member') ? `<button class="btn-gold btn-sm" data-goto="#/chat/partai" style="margin-top:6px">💬 CHAT PARTAI</button>` : ''}
    ${!d.myRole ? `<button class="btn-gold btn-sm" data-join="${p.id}">${p.type === 'application' ? 'KIRIM LAMARAN' : 'GABUNG'}</button>` : ''}
    ${d.myRole === 'pending' ? `<p class="muted small">Lamaranmu sedang menunggu persetujuan ketua/sekretaris.</p>` : ''}
    <button class="btn-ghost btn-sm" id="btn-share-party" style="margin-top:6px">🔗 Bagikan ke Obrolan</button>
    <p class="muted small">Bagikan partaimu ke Obrolan Global — kartunya menampilkan nama partai + tombol gabung langsung.</p>
    ${(d.myRole === 'member' || d.myRole === 'secretary') ? `<button class="btn-ghost btn-sm" data-leave="${p.id}">Keluar dari Partai</button>` : ''}
    ${d.myRole === 'leader' ? `<div style="margin-top:10px;border-top:1px solid #444;padding-top:10px">
      <button class="btn-gold btn-sm" id="btn-rename-party">✏️ Ubah Nama Partai · 50 emas</button>
      <div id="rename-form"></div>
      <button class="btn-danger btn-sm" id="btn-dissolve-party">🗑️ Bubarkan Partai</button>
      <p class="muted small">Hanya ketua. Semua anggota jadi tidak berpartai, lamaran pending dihapus, dan kursi parlemen partai ini hilang. Tidak bisa dibatalkan.</p>
    </div>` : ''}
  </div>
  <div class="panel"><h3>👥 DAFTAR MEMBER (${d.members.length})</h3>
    ${(typeof partySeatsTotal === 'function' ? partySeatsTotal(p) : p.seats) > 0 ? `<p class="muted small">🏛️ Partai ini memegang ${typeof partySeatsChip === 'function' ? partySeatsChip(p) : p.seats + ' kursi'} di parlemen${typeof partySeatsBreakdown === 'function' ? partySeatsBreakdown(p) : ''} — anggota bertanda 🏛️ duduk di parlemen.</p>` : ''}
    ${(d.mp_seats || []).length ? `<p class="muted small">${d.mp_seats.map((s) => `🏛️ ${esc(s.country_name)}: ${s.filled}/${s.seats} kursi terisi${s.available > 0 ? ` (${s.available} kosong)` : ''}`).join(' · ')}</p>` : ''}
    ${d.members.length ? d.members.map((m) => `<div class="kv"><span class="k"><span data-goto="#/profile/${encodeURIComponent(m.username)}" style="cursor:pointer" title="Lihat profil ${esc(m.username)}">${esc(m.username)}</span>${m.is_mp ? ' 🏛️' : ''}${m.is_home ? ' <span class="muted small">· Markas</span>' : m.region_name ? ` <span class="muted small">· cabang ${esc(m.region_name)}</span>` : ''}</span><span class="v">${PARTY_ROLE_LABEL[m.role] || m.role}${m.is_mp ? ' · Anggota Parlemen' : ''}${m.mp_country_id ? ` · Kursi ${esc(mpCountryName(m.citizen_id))}` : ''}
      ${d.myRole === 'leader' && m.role === 'member' ? `<button class="btn-gold btn-sm" data-appoint="${m.citizen_id}">Angkat jadi Sekretaris</button>` : ''}
      ${d.myRole === 'leader' && m.role === 'secretary' ? `<button class="btn-ghost btn-sm" data-remove-sec="${m.citizen_id}">Copot Sekretaris</button>` : ''}
      ${d.myRole === 'leader' && !m.is_mp && mpAvail.length ? `<span style="white-space:nowrap"><select data-mp-country="${m.citizen_id}">${mpAvail.map((s) => `<option value="${s.country_id}">${esc(s.country_name)} (${s.available} kosong)</option>`).join('')}</select> <button class="btn-gold btn-sm" data-mp-assign="${m.citizen_id}">🏛️ Duduki Kursi</button></span>` : ''}
      ${d.myRole === 'leader' && m.mp_country_id ? `<button class="btn-ghost btn-sm" data-mp-remove="${m.citizen_id}">Copot dari Kursi</button>` : ''}
      ${d.myRole === 'leader' && m.role !== 'leader' ? `<button class="btn-danger btn-sm" data-kick="${m.citizen_id}" data-kick-name="${esc(m.username)}">Keluarkan</button>` : ''}
    </span></div>`).join('') : '<p class="muted">Belum ada member.</p>'}
  </div>
  ${canManage ? `<div class="panel"><h3>📥 LAMARAN MASUK</h3>
    ${d.pending.length ? d.pending.map((x) => `<div class="kv"><span class="k"><span data-goto="#/profile/${encodeURIComponent(x.username)}" style="cursor:pointer" title="Lihat profil ${esc(x.username)}">${esc(x.username)}</span>${x.is_home ? ' <span class="muted small">· Markas</span>' : x.region_name ? ` <span class="muted small">· cabang ${esc(x.region_name)}</span>` : ''}</span><span class="v"><button class="btn-gold btn-sm" data-approve="${x.citizen_id}">Setujui</button> <button class="btn-ghost btn-sm" data-reject="${x.citizen_id}">Tolak</button></span></div>`).join('') : '<p class="muted">Tidak ada lamaran menunggu.</p>'}
  </div>` : ''}
  <button class="btn-ghost" data-goto="#/parties">← Kembali ke Daftar Partai</button>`);
  $$('[data-join]').forEach((b) => b.onclick = async () => {
    try { const r = await post(`/api/parties/${b.dataset.join}/join`); toast(r.role === 'pending' ? 'Lamaran dikirim. Menunggu persetujuan ketua.' : r.display_name ? 'Kamu resmi bergabung dengan partai ' + r.display_name + '!' : 'Kamu resmi bergabung dengan partai!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  // v5.7.1 (Clueless): bagikan partai ke Obrolan Global — pola yang sama
  // seperti "Bagikan ke Obrolan" artikel (v5.0.1): berhasil → langsung ke
  // #/chat supaya kartu ajakannya terlihat; gagal (mis. cooldown 5 detik)
  // → toast berisi alasan sebenarnya, tetap di halaman partai.
  $('#btn-share-party')?.addEventListener('click', async () => {
    try {
      await post('/api/chat/global', { content: `Gabung partaiku: ${p.name} [${p.tag}] — ${p.type === 'open' ? 'gabung langsung' : p.type === 'application' ? 'lewat lamaran' : 'tertutup'}!`, party_id: p.id });
      location.hash = '#/chat';
    } catch (e) { toast(e.message); }
  });
  $$('[data-leave]').forEach((b) => b.onclick = async () => {
    if (!confirm('Keluar dari partai ini? Kamu kehilangan keanggotaan dan jabatan di partai bila ada.')) return;
    try { await post(`/api/parties/${b.dataset.leave}/leave`); toast('Kamu keluar dari partai.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-approve]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/parties/${id}/approve`, { citizen_id: Number(b.dataset.approve) }); toast('Lamaran disetujui.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-reject]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/parties/${id}/reject`, { citizen_id: Number(b.dataset.reject) }); toast('Lamaran ditolak.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-appoint]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/parties/${id}/secretary`, { citizen_id: Number(b.dataset.appoint), action: 'appoint' }); toast('Diangkat jadi Sekretaris.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-remove-sec]').forEach((b) => b.onclick = async () => {
    if (!confirm('Copot jabatan sekretaris warga ini?')) return;
    try { await post(`/api/parties/${id}/secretary`, { citizen_id: Number(b.dataset.removeSec), action: 'remove' }); toast('Jabatan Sekretaris dicopot.'); route(); }
    catch (e) { toast(e.message); }
  });
  // v5.7.2 — Keluarkan anggota (ketua saja, pakai konfirmasi) + bubarkan
  // partai (ketua saja, dialog menjelaskan akibatnya).
  // Fix #97 — Tunjuk/copot anggota parlemen (ketua saja): anggota yang
  // bukan warga negara kursi tidak jadi MP otomatis, jadi ketua menunjuknya
  // mengisi kursi kosong lewat select negara + tombol ini.
  $$('[data-mp-assign]').forEach((b) => b.onclick = async () => {
    const sel = $(`[data-mp-country="${b.dataset.mpAssign}"]`);
    try { await post(`/api/parties/${id}/mp-assign`, { citizen_id: Number(b.dataset.mpAssign), country_id: Number(sel?.value), action: 'assign' }); toast('Anggota ditunjuk mengisi kursi parlemen.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-mp-remove]').forEach((b) => b.onclick = async () => {
    if (!confirm('Copot penunjukan kursi parlemen warga ini? Kursinya jadi kosong lagi.')) return;
    try { await post(`/api/parties/${id}/mp-assign`, { citizen_id: Number(b.dataset.mpRemove), action: 'remove' }); toast('Penunjukan kursi dicopot.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-kick]').forEach((b) => b.onclick = async () => {
    if (!confirm(`Keluarkan ${b.dataset.kickName} dari partai ${p.name}? Ia kehilangan keanggotaan (dan jabatan bila ada).`)) return;
    try { await post(`/api/parties/${id}/kick`, { citizen_id: Number(b.dataset.kick) }); toast('Anggota dikeluarkan dari partai.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-dissolve-party')?.addEventListener('click', async () => {
    if (!confirm(`Bubarkan partai ${p.name}? Semua anggota jadi tidak berpartai, lamaran pending dihapus, dan kursi parlemen partai ini hilang. Tindakan ini TIDAK bisa dibatalkan.`)) return;
    try { await post(`/api/parties/${id}/dissolve`, {}); toast('Partai dibubarkan.'); await refreshMe(); location.hash = '#/parties'; }
    catch (e) { toast(e.message); }
  });
  // v5.7.3 — Ganti nama + singkatan partai (ketua saja, 50 emas per
  // perubahan). Form inline + konfirmasi menampilkan biaya; server yang
  // menegakkan aturan (validasi + keunikan + saldo).
  $('#btn-rename-party')?.addEventListener('click', () => {
    const f = $('#rename-form');
    if (!f) return;
    if (f.innerHTML) { f.innerHTML = ''; return; }
    f.innerHTML = `
      <div class="card selected" style="margin-top:10px"><h4>UBAH NAMA PARTAI — 50 EMAS</h4>
      <p class="muted small">Nama dan/atau singkatan baru. Aturan sama seperti saat mendirikan partai: nama 3–40 karakter, singkatan 2–6 huruf kapital/angka, dan belum dipakai partai lain. Biaya 50 emas dipotong sekali per perubahan.</p>
      <label>NAMA BARU<input id="rn-name" value="${esc(p.name)}" maxlength="40"></label>
      <label>SINGKATAN BARU (2–6 huruf kapital)<input id="rn-tag" value="${esc(p.tag)}" maxlength="6"></label>
      <button class="btn-gold" id="rn-submit">SIMPAN · 50 EMAS</button></div>`;
    $('#rn-submit').onclick = async () => {
      const newName = $('#rn-name').value.trim();
      const newTag = $('#rn-tag').value.trim().toUpperCase();
      if (!confirm(`Ubah nama partai menjadi "${newName}" [${newTag}]? Biaya 50 emas.`)) return;
      try {
        const r = await post(`/api/parties/${p.id}/rename`, { name: newName, tag: newTag });
        toast(`Nama partai diubah menjadi ${r.name} [${r.tag}]. −50 emas.`); await refreshMe(); route();
      } catch (e) { toast(e.message); }
    };
  });
}

// ---------- PARLEMEN ----------
// v5.7.3 — Diagram hemicycle parlemen (ala parliament chart Flourish /
// ChartLoad: tiap titik = 1 kursi, disusun setengah lingkaran, diwarnai
// per partai + garis mayoritas + animasi muncul bertahap).
// Referensi: https://flourish.studio/blog/how-to-make-parliament-chart/
// dan https://www.chartload.com/charts/parliament-chart/
// Fungsi murni (tanpa DOM) supaya bisa diuji langsung dari tes DOM.
const HEMI_COLORS = ['#3b82f6', '#f59e0b', '#ef4444', '#10b981', '#a855f7', '#ec4899', '#14b8a6', '#eab308'];
const HEMI_EMPTY = '#26324a';
function hemicycleRowCounts(totalSeats, radii) {
  const sum = radii.reduce((a, b) => a + b, 0);
  const raw = radii.map((r) => (totalSeats * r) / sum);
  const counts = raw.map((x) => Math.floor(x));
  let rest = totalSeats - counts.reduce((a, b) => a + b, 0);
  // Sisa dibagikan ke baris dengan pecahan terbesar (largest remainder).
  const order = raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < rest && k < order.length; k++) counts[order[k][1]]++;
  return counts;
}
function renderHemicycle(partySeats, totalSeats, filledSeats, majority) {
  const total = Math.max(0, Number(totalSeats) || 60);
  const filled = Math.min(total, Math.max(0, Number(filledSeats) || 0));
  const maj = Math.max(1, Number(majority) || 31);
  const parts = Array.isArray(partySeats) ? partySeats : [];
  // Warna per kursi: blok partai berurutan (kursi terbanyak dulu, sesuai
  // urutan partySeats dari server); sisa kursi terisi tanpa partai memakai
  // palet bergilir; kursi kosong abu-abu.
  const seatColor = [];
  parts.forEach((p, pi) => {
    const n = Math.max(0, Number(p.seats) || 0);
    for (let i = 0; i < n && seatColor.length < filled; i++) seatColor.push(HEMI_COLORS[pi % HEMI_COLORS.length]);
  });
  for (let i = seatColor.length; i < filled; i++) seatColor.push(HEMI_COLORS[i % HEMI_COLORS.length]);
  for (let i = seatColor.length; i < total; i++) seatColor.push(HEMI_EMPTY);
  const cx = 160, cy = 178, radii = [58, 88, 118, 148];
  const rows = hemicycleRowCounts(total, radii);
  let idx = 0;
  const circles = [];
  let majorityAngle = null;
  rows.forEach((n, ri) => {
    for (let j = 0; j < n; j++) {
      const ang = (Math.PI * (180 - ((j + 0.5) * 180) / n)) / 180;
      const x = (cx + radii[ri] * Math.cos(ang)).toFixed(1);
      const y = (cy - radii[ri] * Math.sin(ang)).toFixed(1);
      if (idx === maj - 1) majorityAngle = ang;
      circles.push(`<circle class="hemi-dot" cx="${x}" cy="${y}" r="6" fill="${seatColor[idx]}" style="--d:${idx * 9}ms"><title>Kursi ${idx + 1} dari ${total}</title></circle>`);
      idx++;
    }
  });
  // Garis mayoritas: dari pusat melewati kursi ke-`maj`, sampai tepi luar.
  let majLine = '';
  if (majorityAngle !== null) {
    const x2 = (cx + 156 * Math.cos(majorityAngle)).toFixed(1);
    const y2 = (cy - 156 * Math.sin(majorityAngle)).toFixed(1);
    majLine = `<line class="hemi-majority" x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" />`;
  }
  const legend = parts.map((p, pi) => `<span class="hemi-chip"><i style="background:${HEMI_COLORS[pi % HEMI_COLORS.length]}"></i>${esc(p.name)} — ${Number(p.seats) || 0} kursi</span>`).join('')
    + (total - filled > 0 ? `<span class="hemi-chip"><i style="background:${HEMI_EMPTY}"></i>Kosong — ${total - filled} kursi</span>` : '');
  return `<div class="hemi-wrap"><svg class="hemi-svg" viewBox="0 0 320 185" role="img" aria-label="Diagram kursi parlemen: ${filled} dari ${total} kursi terisi">${majLine}${circles.join('')}</svg>${legend ? `<div class="hemi-legend">${legend}</div>` : ''}</div>`;
}
ROUTES.parliament = async () => {
  const d = await api('/api/parliament');
  // Parlemen TERKUNCI sampai dibuka 28 Nov 2026 20:00 WIB (redesain dunia): tampilkan
  // countdown + penjelasan, bukan daftar UU kosong.
  if (!d.parliamentOpen) {
    $('#page').innerHTML = page('PARLEMEN', 'Parlemen belum dibuka.', `
    <div class="panel"><div class="empty"><div class="big-ico">🏛️</div>
    <h3>PARLEMEN DIBUKA ${fmtCountdown(Number(d.parliamentOpensAt) - Date.now()).toUpperCase()} LAGI</h3>
    <p class="muted">Parlemen dibuka <b>28 November 2026 20:00 WIB</b>. Sampai saat itu, UU, anggaran, pemakzulan, mosi perang, dan mosi nama terkunci — tapi kamu sudah bisa mendirikan negara, membentuk partai, dan bersiap untuk pemilu parlemen pertama.</p>
    <div class="row" style="justify-content:center"><button class="btn-gold" data-goto="#/country">Lihat Negaramu</button><button class="btn-ghost" data-goto="#/parties">Lihat Partai</button></div></div></div>`);
    return;
  }
  // Daftar wilayah dipakai panel mosi perang — gagal fetch tidak boleh
  // mengosongkan seluruh halaman parlemen (mock tes / gangguan jaringan).
  let regionsData = { regions: [] };
  try { regionsData = await api('/api/regions'); } catch (e) { /* tetap tampil tanpa daftar wilayah */ }
  const eff = d.effects || { taxIncome: 2, adminPayMult: 1, travelTickets: 1, budgetKind: null, budgetUntil: 0, mobilizationUntil: 0 };
  const LAW_KIND_LABEL = { tax_income: 'Pajak Penghasilan', admin_pay: 'Upah ADMIN', travel: 'Biaya Perjalanan', ideology: 'Ideologi Negara', system: 'Sistem Pemerintahan', general: 'UU Umum' };
  const BUDGET_LABEL = { claim: 'Pasokan Harian +2 Emas', train: 'Latihan 10% Lebih Murah', war: 'Dana Perang (+10% Kerusakan)' };
  const countryName = d.country ? esc(d.country.name) : 'Belum bernegara';
  $('#page').innerHTML = page('PARLEMEN', `${countryName} · 60 kursi · Mayoritas 51% suara`, `
  <div class="tabs">
    <button class="tab active">🏛️ Dewan</button>
    <button class="tab" data-goto="#/country">💼 Kabinet</button>
    <button class="tab" data-goto="#/chat/parliament">💬 Ruang Sidang</button>
  </div>
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">🏛️ Negaramu</div><div class="stat-num" style="font-size:20px">${countryName}</div></div>
    <div class="stat-cell"><div class="stat-label">👑 ${d.country ? esc(d.country.system === 'imperial' ? 'Kaisar' : d.country.system === 'diktator' ? 'Diktator' : 'Presiden') : 'Presiden'}</div><div class="stat-num" style="font-size:20px">Lihat Negara</div></div>
    <div class="stat-cell"><div class="stat-label">💺 Kursi Terisi</div><div class="stat-num gold">${d.filledSeats}<span style="font-size:18px;color:var(--muted)">/60</span></div><div class="stat-sub">${d.filledSeats >= 60 ? 'parlemen penuh' : 'kursi kosong menunggu pemilu'}</div></div>
    <div class="stat-cell"><div class="stat-label">🗳️ Pemilu Berikutnya</div><div class="stat-num" style="font-size:20px">${d.nextElection ? fmtDate(d.nextElection.opensAt) : '—'}</div><div class="stat-sub">${d.nextElection ? (d.nextElection.type === 'president' ? 'Presiden' : 'Parlemen') + (d.nextElection.status === 'open' ? ' · sedang berlangsung' : ' · terjadwal') : 'belum ada jadwal'}</div></div>
  </div>
  <div class="panel"><h3>🏛️ DEWAN <span class="muted small">${d.filledSeats} dari 60 kursi terisi</span></h3>
    ${renderHemicycle(d.partySeats, d.totalSeats, d.filledSeats, d.majority)}
    <p style="text-align:center" class="gold-text">◆ MAYORITAS ${d.majority}</p>
    <p class="muted small" style="text-align:center">${d.isMp ? 'Kamu anggota parlemen — kamu bisa memilih UU.' : 'Partaimu belum punya kursi. Menangkan pemilu parlemen untuk masuk dewan.'}</p>
  </div>
  <div class="panel"><h3>📏 ATURAN YANG BERLAKU SAAT INI</h3>
    <div class="kv"><span class="k">Pajak penghasilan</span><span class="v">${eff.taxIncome}%</span></div>
    <div class="kv"><span class="k">Upah lowongan ADMIN</span><span class="v">${Math.round(eff.adminPayMult * 100)}% dari upah dasar</span></div>
    <div class="kv"><span class="k">Biaya perjalanan</span><span class="v">${eff.travelTickets} Tiket</span></div>
    ${eff.budgetKind ? `<div class="kv"><span class="k">Anggaran aktif</span><span class="v">${BUDGET_LABEL[eff.budgetKind] || eff.budgetKind} · sampai ${fmtDate(eff.budgetUntil)}</span></div>` : '<p class="muted small">Tidak ada anggaran aktif.</p>'}
    ${eff.mobilizationUntil > Date.now() ? `<div class="kv"><span class="k">Mobilisasi</span><span class="v">aktif sampai ${fmtDate(eff.mobilizationUntil)} · +10% kerusakan perang</span></div>` : ''}
    <p class="muted small">Angka-angka ini diubah oleh UU yang disahkan parlemen — bukan angka tetap.</p>
  </div>
  <div class="panel"><h3>📜 USULKAN UNDANG-UNDANG</h3>
    <p class="muted small">Hanya anggota parlemen (Level 5) · biaya notaris 5 emas (gratis untuk Menteri Ekonomi) · voting 7 hari.</p>
    <label>JUDUL UU<input id="law-title" placeholder="cth: Ambang batas parlemen 3%"></label>
    <label>ISI UU<textarea id="law-content" rows="3" placeholder="Tulis isi undang-undang..."></textarea></label>
    <label>JENIS UU<select id="law-kind">
      <option value="general">UU Umum (tanpa efek angka)</option>
      <option value="tax_income">Ubah Pajak Penghasilan (1–5%)</option>
      <option value="admin_pay">Ubah Upah Lowongan ADMIN (80–120%)</option>
      <option value="travel">Ubah Biaya Perjalanan (1–2 Tiket)</option>
      <option value="ideology">Ubah Ideologi Negara (0–3)</option>
      <option value="system">Ubah Sistem Pemerintahan (0–3)</option>
    </select></label>
    <label id="law-value-wrap" style="display:none">NILAI BARU<input id="law-value" type="number" placeholder="cth: 4"></label>
    <p class="muted small" id="law-hint">UU umum: pernyataan/aturan tanpa mengubah angka game.</p>
    <button class="btn-gold" id="btn-law">USULKAN UU</button>
  </div>
  <div class="panel"><h3>🗳️ UU SEDANG DIVOTING &amp; TERBARU</h3>
    ${d.laws.length ? d.laws.map((l) => {
      const total = l.yes + l.abstain + l.no;
      const myVote = d.myVotes[l.id];
      const valTxt = l.value == null ? '' : l.kind === 'travel' ? ` → ${l.value} Tiket`
        : l.kind === 'ideology' ? ` → ${['Konservatisme', 'Sosialisme', 'Liberalisme', 'Nasionalisme'][Math.round(l.value)] || l.value}`
        : l.kind === 'system' ? ` → ${['Presidensial', 'Parlementer', 'Imperial', 'Diktator'][Math.round(l.value)] || l.value}`
        : ` → ${l.value}%`;
      return `<div class="card"><h4>${esc(l.title)}</h4>
      <p class="muted small">Pengusul: ${esc(l.proposer_name)} · ${esc(l.status)} ${l.status === 'voting' ? '· berakhir ' + fmtDate(l.ends_at) : ''}</p>
      <p class="small">${esc(l.content)}</p>
      <p class="muted small">Jenis: ${LAW_KIND_LABEL[l.kind] || 'UU Umum'}${valTxt}${l.status === 'executed' ? (l.effect_applied ? ' · efek diterapkan ✓' : ' · tanpa efek angka') : ''}</p>
      <div class="kv"><span class="k">Ya ${l.yes} · Abstain ${l.abstain} · Tidak ${l.no}</span><span class="v">${total ? Math.round(l.yes / total * 100) : 0}% Ya</span></div>${typeof renderPartyVotes === 'function' ? renderPartyVotes(d.lawPartyVotes?.[l.id]) : ''}
      ${l.status === 'voting' ? (myVote ? `<p class="teal-text small">✓ Kamu memilih: ${myVote === 'yes' ? 'Ya' : myVote === 'abstain' ? 'Abstain' : 'Tidak'}</p>`
        : `<div class="row"><button class="btn-gold btn-sm" data-vote="${l.id}|yes">YA</button><button class="btn-ghost btn-sm" data-vote="${l.id}|abstain">ABSTAIN</button><button class="btn-danger btn-sm" data-vote="${l.id}|no">TIDAK</button></div>`) : ''}
      </div>`;
    }).join('') : '<p class="muted">Belum ada undang-undang. Jadilah pengusul pertama!</p>'}
  </div>
  <div class="panel"><h3>⚔️ MOSI PERANG</h3>
    <p class="muted small">Hanya anggota parlemen yang bisa mengusulkan. Usulkan perang antar-negara ke wilayah negara lain. Voting parlemen 5 jam · lolos bila YA > 50% suara yang masuk · biaya 5 emas. Tidak bisa menyerang negara sekutu. Menang perang = wilayah target DIJAJAH.</p>
    ${d.directWarAllowed ? '<p class="teal-text small">Parlemen masih kosong (0 kursi) — Presiden bisa mendeklarasikan perang langsung di halaman Negara (perang aktif 24 jam lagi). Begitu ada MP yang duduk, jalur itu tertutup.</p>' : ''}
    <label>SERANG WILAYAH<select id="war-motion-region">
      ${(regionsData.regions || []).filter((r) => r.country_id && d.country && r.country_id !== d.country.id && !r.occupied_by).map((r) => `<option value="${r.id}">${esc(r.name)} — ${esc(r.country_name)}</option>`).join('')}
    </select></label>
    <button class="btn-gold" id="btn-war-motion">USULKAN MOSI PERANG · 5 EMAS</button>
    ${d.warMotions?.length ? d.warMotions.map((m) => {
      const myVote = d.myWarMotionVotes[m.id];
      return `<div class="card" style="margin-top:10px"><h4>Perang atas ${esc(m.region_name)} (vs ${esc(m.target_name)})</h4>
      <p class="muted small">Pengusul: ${esc(m.proposer_name)} · ${esc(m.status)} ${m.status === 'voting' ? '· berakhir ' + fmtDate(m.ends_at) : ''}</p>
      <div class="kv"><span class="k">Ya ${m.yes} · Tidak ${m.no}</span><span class="v">butuh YA > 50% suara</span></div>
      ${m.status === 'voting' ? (myVote ? `<p class="teal-text small">✓ Kamu memilih: ${myVote === 'yes' ? 'Ya' : 'Tidak'}</p>`
        : `<div class="row"><button class="btn-gold btn-sm" data-wmvote="${m.id}|yes">YA</button><button class="btn-danger btn-sm" data-wmvote="${m.id}|no">TIDAK</button></div>`) : ''}</div>`;
    }).join('') : '<p class="muted">Belum ada mosi perang.</p>'}
  </div>
  <div class="panel"><h3>📛 PENETAPAN NAMA NEGARA</h3>
    <p class="muted small">Nama negara DITENTUKAN parlemen — hanya anggota parlemen yang bisa mengusulkan nama. Nama saat ini: <b>${d.country ? esc(d.country.name) : '—'}</b>${d.country?.nameUnset ? ' (belum dinamai)' : ''}. Voting 7 hari · lolos bila YA > 50% suara yang masuk · biaya 5 emas (gratis untuk Menteri Ekonomi).</p>
    ${d.directNameAllowed ? '<p class="teal-text small">Parlemen belum duduk — Presiden/pendiri bisa menetapkan nama langsung (sekali saja) di halaman Negara → panel PEMERINTAHAN.</p>' : ''}
    <label>NAMA YANG DIUSULKAN<input id="name-motion-name" placeholder="cth: Federasi Nusantara" maxlength="40"></label>
    <button class="btn-gold" id="btn-name-motion">USULKAN NAMA · 5 EMAS</button>
    ${d.nameMotions?.length ? d.nameMotions.map((m) => {
      const myVote = d.myNameMotionVotes[m.id];
      return `<div class="card" style="margin-top:10px"><h4>"${esc(m.name)}"</h4>
      <p class="muted small">Pengusul: ${esc(m.proposer_name)} · ${esc(m.status)} ${m.status === 'voting' ? '· berakhir ' + fmtDate(m.ends_at) : ''}</p>
      <div class="kv"><span class="k">Ya ${m.yes} · Tidak ${m.no}</span><span class="v">butuh YA > 50% suara</span></div>
      ${m.status === 'voting' ? (myVote ? `<p class="teal-text small">✓ Kamu memilih: ${myVote === 'yes' ? 'Ya' : 'Tidak'}</p>`
        : `<div class="row"><button class="btn-gold btn-sm" data-nmvote="${m.id}|yes">YA</button><button class="btn-danger btn-sm" data-nmvote="${m.id}|no">TIDAK</button></div>`) : ''}</div>`;
    }).join('') : '<p class="muted">Belum ada mosi nama.</p>'}
  </div>
  <div class="panel"><h3>💰 ANGGARAN NEGARA</h3>
    <p class="muted small">Diisulkan Menteri Ekonomi yang juga anggota parlemen · voting parlemen 3 hari · dibayar kas negara · efek 7 hari.</p>
    ${d.budgets?.length ? d.budgets.map((b) => {
      const myVote = d.myBudgetVotes[b.id];
      return `<div class="card"><h4>${BUDGET_LABEL[b.kind] || esc(b.kind)}</h4>
      <p class="muted small">Pengusul: ${esc(b.proposer_name)} · ${b.amount} emas · ${esc(b.status)} ${b.status === 'voting' ? '· berakhir ' + fmtDate(b.ends_at) : ''}</p>
      <div class="kv"><span class="k">Ya ${b.yes} · Tidak ${b.no}</span></div>
      ${b.status === 'voting' ? (myVote ? `<p class="teal-text small">✓ Kamu memilih: ${myVote === 'yes' ? 'Ya' : 'Tidak'}</p>`
        : `<div class="row"><button class="btn-gold btn-sm" data-bvote="${b.id}|yes">YA</button><button class="btn-danger btn-sm" data-bvote="${b.id}|no">TIDAK</button></div>`) : ''}
      </div>`;
    }).join('') : '<p class="muted">Belum ada anggaran yang diusulkan.</p>'}
  </div>
  <div class="panel"><h3>⚖️ PEMAKZULAN PRESIDEN</h3>
    <p class="muted small">Hanya anggota parlemen · voting 3 hari · bila lolos, presiden dicopot sampai pemilu berikutnya.</p>
    ${d.isMp ? `<button class="btn-danger btn-sm" id="btn-impeach">USULKAN PEMAKZULAN</button>` : '<p class="muted small">Kamu bukan anggota parlemen.</p>'}
    ${d.impeachments?.length ? d.impeachments.map((im) => {
      const myVote = d.myImpeachVotes[im.id];
      return `<div class="card" style="margin-top:10px"><h4>Pemakzulan ${esc(im.president_name)}</h4>
      <p class="muted small">Pengusul: ${esc(im.proposer_name)} · ${esc(im.status)} ${im.status === 'voting' ? '· berakhir ' + fmtDate(im.ends_at) : ''}</p>
      <div class="kv"><span class="k">Ya ${im.yes} · Tidak ${im.no}</span></div>
      ${im.status === 'voting' ? (myVote ? `<p class="teal-text small">✓ Kamu memilih: ${myVote === 'yes' ? 'Ya' : 'Tidak'}</p>`
        : `<div class="row"><button class="btn-gold btn-sm" data-ivote="${im.id}|yes">YA</button><button class="btn-danger btn-sm" data-ivote="${im.id}|no">TIDAK</button></div>`) : ''}
      </div>`;
    }).join('') : ''}
  </div>`);
  const lawHints = {
    general: 'UU umum: pernyataan/aturan tanpa mengubah angka game.',
    tax_income: `Tarif pajak penghasilan baru 1–5% (saat ini ${eff.taxIncome}%).`,
    admin_pay: `Upah lowongan ADMIN baru 80–120% dari upah dasar (saat ini ${Math.round(eff.adminPayMult * 100)}%).`,
    travel: `Tiket per perjalanan: 1 atau 2 (saat ini ${eff.travelTickets}).`,
    ideology: 'Ideologi baru (angka): 0=Konservatisme, 1=Sosialisme, 2=Liberalisme, 3=Nasionalisme.',
    system: 'Sistem baru (angka): 0=Presidensial, 1=Parlementer, 2=Imperial, 3=Diktator.',
  };
  $('#law-kind').onchange = () => {
    const k = $('#law-kind').value;
    $('#law-value-wrap').style.display = k === 'general' ? 'none' : '';
    $('#law-hint').textContent = lawHints[k];
  };
  $('#btn-law').onclick = async () => {
    try {
      const kind = $('#law-kind').value;
      const value = kind === 'general' ? undefined : Number($('#law-value').value);
      await post('/api/parliament/law', { title: $('#law-title').value.trim(), content: $('#law-content').value.trim(), kind, value });
      toast('UU diusulkan! Voting dibuka 7 hari.'); route();
    }
    catch (e) { toast(e.message); }
  };
  $$('[data-vote]').forEach((b) => b.onclick = async () => {
    const [id, vote] = b.dataset.vote.split('|');
    try { await post('/api/parliament/vote', { law_id: Number(id), vote }); toast('Suaramu tercatat.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-bvote]').forEach((b) => b.onclick = async () => {
    const [id, vote] = b.dataset.bvote.split('|');
    try { await post(`/api/country/budget/${id}/vote`, { vote }); toast('Suaramu tercatat.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-ivote]').forEach((b) => b.onclick = async () => {
    const [id, vote] = b.dataset.ivote.split('|');
    try { await post(`/api/parliament/impeach/${id}/vote`, { vote }); toast('Suaramu tercatat.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-war-motion')?.addEventListener('click', async () => {
    try { await post('/api/parliament/war-motion', { region_id: Number($('#war-motion-region').value) }); toast('Mosi perang diusulkan! Voting 5 jam.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-name-motion')?.addEventListener('click', async () => {
    try { await post('/api/parliament/name', { name: $('#name-motion-name').value.trim() }); toast('Mosi nama diusulkan! Voting 7 hari.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-wmvote]').forEach((b) => b.onclick = async () => {
    const [id, vote] = b.dataset.wmvote.split('|');
    try { await post(`/api/parliament/war-motion/${id}/vote`, { vote }); toast('Suaramu tercatat.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-nmvote]').forEach((b) => b.onclick = async () => {
    const [id, vote] = b.dataset.nmvote.split('|');
    try { await post(`/api/parliament/name/${id}/vote`, { vote }); toast('Suaramu tercatat.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-impeach')?.addEventListener('click', async () => {
    if (!confirm('Usulkan pemakzulan presiden? Voting parlemen dibuka 3 hari. Bila lolos, presiden dicopot.')) return;
    try { await post('/api/parliament/impeach', {}); toast('Pemakzulan diusulkan!'); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- PEMILU ----------
ROUTES.elections = async () => {
  const [d, parties] = await Promise.all([api('/api/elections'), api('/api/parties')]);
  // Petisi pembuka pemilu parlemen (v5.7.0): status per wilayah untuk
  // tiap pemilu parlemen yang masih terjadwal.
  const petitions = {};
  for (const e of (d.elections || []).filter((x) => x.type === 'parliament' && x.status === 'scheduled')) {
    try { petitions[e.id] = await api(`/api/elections/${e.id}/petition`); } catch (_) { /* abaikan — panel petisi tidak tampil */ }
  }
  const myParty = parties.mine || null;
  const isLeader = !!(myParty && myParty.leader_id === ME.citizen.id);
  // Pemilu parlemen kosong di negara lain (hanya untuk ketua partai —
  // pemilu kosong boleh diisi partai negara lain, perintah pemilik 30 Nov
  // 2026 18:28 WIB).
  let emptyElsewhere = [];
  if (isLeader) {
    try { emptyElsewhere = (await api('/api/elections/empty')).elections || []; } catch (_) { /* abaikan — seksi tidak tampil */ }
  }
  const countryName = d.country ? esc(d.country.name) : 'Belum bernegara';
  $('#page').innerHTML = page('PEMILU', 'Semua warga bisa memilih — termasuk Level 1. Voting ganda dari 1 IP kena peringatan, diulangi kena ban.', `
  ${ME.mustVote ? `<div class="panel election-overlay" id="must-vote-banner" role="alert">
    <div class="panel-head"><h3>${t('mustVote.bannerTitle')}</h3></div>
    <p style="margin:6px 0">${t('mustVote.bannerBody')}</p>
    <p class="muted small" style="margin:0">${t('mustVote.bannerCta')}</p>
  </div>` : ''}
  <div class="panel"><h3>🇮🇩 NEGARAMU — ${countryName.toUpperCase()}</h3>
    ${d.country ? `
    <div class="kv"><span class="k">Sistem</span><span class="v"><span class="chip">${esc(d.country.system.toUpperCase())}</span></span></div>
    <div class="kv"><span class="k">Ideologi</span><span class="v">${esc(d.country.ideology)}</span></div>
    ${['imperial', 'diktator'].includes(d.country.system) ? '<p class="muted small">Sistem ini tidak punya pemilu presiden otomatis — presiden menjabat sampai dimakzulkan.</p>' : ''}` : '<p class="muted">Kamu belum bernegara — tidak ada pemilu untukmu. Dirikan negara atau gabung lewat unifikasi dulu.</p>'}
    <div class="kv"><span class="k">Warga</span><span class="v">${fmt(ME.population)}</span></div>
    <div class="kv"><span class="k">Hak pilih</span><span class="v ${d.canVote ? 'teal-text' : 'red-text'}">${d.canVote ? 'Kamu bisa memilih ✓' : 'Semua warga bisa memilih'}</span></div>
    <div class="kv"><span class="k">Parlemen</span><span class="v">60 kursi</span></div>
    <div class="kv"><span class="k">Presiden</span><span class="v">Lihat di halaman Negara</span></div>
  </div>
  ${d.elections.length ? d.elections.map((e) => `
    <div class="panel"><h3>🗳️ PEMILU ${e.type === 'president' ? 'PRESIDEN' : 'PARLEMEN'} — ${esc(e.status.toUpperCase())}${e.registeredParty && e.countryName ? ' — ' + esc(e.countryName.toUpperCase()) : ''}</h3>
      <p class="muted small">Dibuka ${fmtDate(e.opens_at)} · Ditutup ${fmtDate(e.closes_at)}${e.winner ? ' · Pemenang: ' + esc(e.winner) : ''}</p>
      ${e.type === 'parliament'
        ? (e.parties?.length ? e.parties.map((pt) => `
          <div class="kv"><span class="k">🏳️ ${esc(pt.name)} [${esc(pt.tag)}]</span>
          <span class="v">${pt.votes} suara ${e.status === 'open' && !e.myVote && !e.registeredParty ? `<button class="btn-gold btn-sm" data-pvote="${e.id}|${pt.id}">PILIH PARTAI</button>` : ''}</span></div>`).join('')
          : '<p class="muted">Belum ada partai terdaftar. Ketua partai bisa mendaftarkan partainya saat pemilu dibuka.</p>')
        : (e.candidates.length ? e.candidates.map((c) => `
          <div class="kv"><span class="k">🧑 ${esc(c.username)} ${c.party_name ? '[' + esc(c.party_tag) + ']' : ''}</span>
          <span class="v">${c.votes} suara ${e.status === 'open' && !e.myVote ? `<button class="btn-gold btn-sm" data-evote="${e.id}|${c.citizen_id}">PILIH</button>` : ''}</span></div>`).join('')
          : '<p class="muted">Belum ada kandidat.</p>')}
      ${e.type === 'parliament' && e.status === 'scheduled' && petitions[e.id] ? `
      <div class="card" style="margin-top:10px"><h4>📝 PETISI PEMBUKA PEMILU</h4>
        <p class="muted small">Pemilu parlemen hanya dibuka bila MASING-MASING wilayah negaramu punya minimal ${petitions[e.id].regions[0]?.needed || 5} warga pendukung${petitions[e.id].regions[0]?.needed === 1 ? ' (pemilu parlemen pertama: cukup 1 — siklus berikutnya 5)' : ''}. Petisi baru tiap siklus pemilu.</p>
        ${petitions[e.id].allMet ? '<p class="teal-text small">✓ Petisi terpenuhi di semua wilayah — pemilu akan dibuka otomatis saat waktunya tiba.</p>' : ''}
        ${petitions[e.id].regions.map((r) => `<div class="kv"><span class="k">${esc(r.name)}</span><span class="v">${r.count}/${r.needed} ${r.met ? '✓' : ''}</span></div>`).join('')}
        ${petitions[e.id].myRegionId ? '<p class="teal-text small">✓ Kamu sudah mendukung petisi ini.</p>'
          : d.canVote ? `<button class="btn-gold btn-sm" data-petition="${e.id}">DUKUNG PEMBUKAAN PEMILU</button>`
          : '<p class="muted small">Semua warga bisa mendukung petisi ini.</p>'}
      </div>` : ''}
      ${e.myVote && e.type === 'parliament' && e.myVote.party_id ? `<p class="teal-text small">✓ Kamu memilih partai: ${esc((e.parties || []).find((pt) => pt.id === e.myVote.party_id)?.name || '')}.</p>` : ''}
      ${e.status === 'open' && e.type === 'president' ? (isLeader ? `
        <label style="margin-top:10px">NOMINASIKAN CALON PRESIDEN (KEPALA PARTAI)<select id="nominate-${e.id}">
          ${(parties.members || []).map((m) => `<option value="${m.citizen_id}">${esc(m.username)}${m.role === 'leader' ? ' (ketua)' : m.role === 'secretary' ? ' (sekretaris)' : ''}</option>`).join('')}
        </select></label>
        <button class="btn-gold btn-sm" data-nominate="${e.id}">NOMINASIKAN</button>
        <p class="muted small">Calon presiden harus lewat partai — kepala partai yang menominasikan (satu kandidat per partai).</p>`
        : '<p class="muted small">Calon presiden dicalonkan oleh kepala partai — bukan daftar sendiri.</p>') : ''}
      ${e.status === 'scheduled' && e.type === 'president' ? (isLeader ? `<p class="muted small">⏳ Pemilu presiden ini belum dibuka — dibuka ${fmtDateTime(e.opens_at)}. Setelah dibuka, kamu sebagai ketua partai bisa nominasikan dirimu atau anggota partaimu di sini (satu kandidat per partai).</p>` : '<p class="muted small">Calon presiden dicalonkan oleh kepala partai setelah pemilu dibuka.</p>') : ''}
      ${e.status === 'open' && e.type === 'parliament' ? (e.registeredParty ? '<p class="teal-text small">✓ Partaimu terdaftar di pemilu parlemen negara ini — tampil untuk verifikasi (kamu tidak bisa memilih di sini).</p>' : isLeader ? `
        <button class="btn-ghost btn-sm" data-register-party="${e.id}">DAFTARKAN PARTAIKU KE PEMILU PARLEMEN</button>`
        : '<p class="muted small">Partai didaftarkan ke pemilu parlemen oleh ketuanya.</p>') : ''}
      ${e.myVote ? '<p class="teal-text small">✓ Kamu sudah memilih di pemilu ini.</p>' : ''}
    </div>`).join('') : emptyState('🗳️', 'Tidak ada pemilu', 'Pemilu presiden berikutnya dijadwalkan otomatis.')}
  ${isLeader && emptyElsewhere.length ? `<div class="panel" id="empty-elections"><h3>🗳️ PEMILU PARLEMEN KOSONG DI NEGARA LAIN</h3>
    <p class="muted small">Negara-negara ini mengadakan pemilu parlemen tapi belum ada partai yang terdaftar — partaimu boleh mengisinya. Begitu satu partai terdaftar, pendaftaran kembali hanya untuk partai negara itu.</p>
    ${emptyElsewhere.map((x) => `<div class="kv"><span class="k">🏳️ ${esc(x.country_name)} — ditutup ${fmtDate(x.closes_at)}</span><span class="v"><button class="btn-gold btn-sm" data-register-party="${x.id}">DAFTARKAN PARTAIKU</button></span></div>`).join('')}
  </div>` : ''}
  `);
  $$('[data-pvote]').forEach((b) => b.onclick = async () => {
    const [eid, pid] = b.dataset.pvote.split('|');
    // Pemilu wajib (v7.0.31): segarkan ME setelah memilih supaya
    // mustVote langsung hilang — tanpa ini pemain tetap diarahkan ke
    // #/elections sampai polling /api/me 30 detik berikutnya.
    try { await post(`/api/elections/${eid}/vote`, { party_id: Number(pid) }); toast('Suaramu untuk partai tercatat!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-petition]').forEach((b) => b.onclick = async () => {
    try { const r = await post(`/api/elections/${b.dataset.petition}/petition`, {}); toast(`Dukungan tercatat — ${esc(r.regionName)} kini ${r.count}/${r.needed} pendukung.`); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-evote]').forEach((b) => b.onclick = async () => {
    const [eid, cid] = b.dataset.evote.split('|');
    // Pemilu wajib (v7.0.31): segarkan ME setelah memilih (lihat [data-pvote]).
    try { await post(`/api/elections/${eid}/vote`, { candidate_id: Number(cid) }); toast('Suaramu tercatat!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-nominate]').forEach((b) => b.onclick = async () => {
    const eid = b.dataset.nominate;
    const sel = $('#nominate-' + eid);
    try { await post(`/api/elections/${eid}/nominate`, { citizen_id: Number(sel.value) }); toast('Calon dinominasikan!'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-register-party]').forEach((b) => b.onclick = async () => {
    try {
      // v7.0.52 (bug WNF): toast menyebut negara pemilu — sebelumnya tidak
      // menyebut negara sehingga pendaftaran asing tidak terlihat.
      const r = await post(`/api/elections/${b.dataset.registerParty}/register-party`);
      toast(r.countryName ? `Partaimu terdaftar di pemilu parlemen ${r.countryName}!` : 'Partaimu terdaftar di pemilu parlemen!');
      route();
    } catch (e) { toast(e.message); }
  });
};

// ---------- PERANG ----------
ROUTES.war = async (id) => {
  if (id) {
    const d = await api('/api/wars/' + id);
    const w = d.war;
    const total = w.score_a + w.score_d;
    const startsAt = w.status === 'declared' ? w.created_at + 24 * 60 * 60 * 1000 : null;
    $('#page').innerHTML = page(esc(w.name).toUpperCase(), `Garis depan: ${esc(w.region_name)} · ${w.status === 'active' ? 'Berlangsung' : w.status === 'declared' ? 'Deklarasi perang — dimulai ' + fmtDate(startsAt) : 'Berakhir'}`, `
    <div class="stat-grid">
      <div class="stat-cell"><div class="stat-label">🔥 Penyerang</div><div class="stat-num">${fmt(w.score_a)}</div><div class="stat-sub">${total ? Math.round(w.score_a / total * 100) : 0}%</div></div>
      <div class="stat-cell"><div class="stat-label">🛡️ Pembela</div><div class="stat-num">${fmt(w.score_d)}</div><div class="stat-sub">${total ? Math.round(w.score_d / total * 100) : 0}%</div></div>
      <div class="stat-cell"><div class="stat-label">⚔️ Serangan</div><div class="stat-num">${fmt(d.totals.attacks)}</div><div class="stat-sub">total kerusakan ${fmt(d.totals.damage)}</div></div>
      <div class="stat-cell"><div class="stat-label">⏰ Berakhir</div><div class="stat-num" style="font-size:20px">${fmtDate(w.ends_at)}</div><div class="stat-sub">${w.status === 'active' ? 'masih berlangsung' : 'pemenang: ' + esc(w.winner)}</div></div>
    </div>
    <div class="panel"><h3>⚔️ KOMANDO SERANGAN</h3>
      ${w.status === 'declared' ? `<p class="muted">⏳ Perang ini dideklarasikan langsung oleh presiden dan baru AKTIF ${fmtDate(startsAt)} (24 jam setelah deklarasi). Semua warga sudah diberitahu — serangan dibuka begitu perang aktif.</p>`
        : w.status !== 'active' ? '<p class="muted">Perang sudah berakhir.</p>'
        : !d.atFront ? `<p class="red-text"><b>TIDAK DI GARIS DEPAN</b> — Kamu harus berada di ${esc(w.region_name)} untuk menyerang.</p>
          <button class="btn-gold" data-goto="#/regions/${w.region_id}">TERBANG KE SANA →</button>`
        : `<p class="muted small">Energi ${d.myEnergy ?? ME.citizen.energy}/100 · Amunisi 1 unit per serangan — tier yang dipilih (tier lebih tinggi = damage lebih besar).</p>
          ${d.homeBonus ? '<p class="teal-text small">🏠 Kamu bertarung di wilayah asalmu: damage +15%.</p>' : ''}
          ${d.bonuses?.length ? `<p class="muted small">Bonus aktif: ${d.bonuses.map(esc).join(' · ')}</p>` : ''}
          <p class="muted small">⚔️ Kekuatan militermu: ${d.militaryPower ?? 0} (kerusakan ×${d.militaryMult ?? 1}) — <a data-goto="#/military" style="cursor:pointer" class="gold-text">rekrut pasukan</a>.</p>
          <p class="muted small">Amunisimu: ${d.myAmmo?.length ? d.myAmmo.map((a) => `${esc(a.ammo)} T${a.tier} ×${a.qty}`).join(' · ') : 'tidak ada Senjata/Drone'}</p>
          <div class="row">
            <label style="flex:1">SENJATA<select id="attack-ammo"><option value="Senjata">Senjata</option><option value="Drone">Drone (×1,5)</option></select></label>
            <label style="flex:1">TIER<select id="attack-tier"><option value="1">Tier 1</option><option value="2">Tier 2 (+15%)</option><option value="3">Tier 3 (+30%)</option><option value="4">Tier 4 (+45%)</option><option value="5">Tier 5 (+60%)</option></select></label>
            <label style="flex:1">ENERGI<select id="attack-energy"><option value="10">10 energi</option><option value="20">20 energi (+20%)</option><option value="30">30 energi (+40%)</option><option value="40">40 energi (+60%)</option><option value="50">50 energi (+80%)</option></select></label>
          </div><p id="attack-preview" class="muted small">Menghitung pratinjau kerusakan…</p>
          <div class="row">
            <button class="btn-gold" data-attack="attacker">SERANG SEBAGAI PENYERANG 🔥</button>
            <button class="btn-ghost" data-attack="defender">BELAH SEBAGAI PEMBELA 🛡️</button>
          </div>`}
    </div>
    <div class="panel"><h3>🏆 PEJUANG TERATAS</h3>
      ${d.fighters.length ? d.fighters.map((f, i) => `
        <div class="kv"><span class="k">#${i + 1} <span data-goto="#/profile/${encodeURIComponent(f.username)}" style="cursor:pointer" title="Lihat profil ${esc(f.username)}">${esc(f.username)}</span> ${f.side === 'attacker' ? '🔥' : '🛡️'}</span>
        <span class="v">${fmt(f.damage)} kerusakan · ${f.attacks} serangan</span></div>`).join('')
        : '<p class="muted">Belum ada yang bertempur di front ini.</p>'}
    </div>
    <div class="panel"><h3>📜 UMPAN FRONT</h3>
      ${d.feed.length ? d.feed.map((a) => `<div class="kv"><span class="k"><span data-goto="#/profile/${encodeURIComponent(a.username)}" style="cursor:pointer" title="Lihat profil ${esc(a.username)}">${esc(a.username)}</span> ${a.side === 'attacker' ? '🔥 menyerang' : '🛡️ bertahan'} · ${a.ammo}</span>
        <span class="v">${fmt(a.damage)} dmg · ${ago(a.created_at)}</span></div>`).join('')
        : '<p class="muted">Belum ada serangan.</p>'}
    </div>
    <button class="btn-gold" data-goto="#/chat/war_${w.id}">💬 Buka Obrolan Perang</button>`);
    $$('[data-attack]').forEach((b) => b.onclick = async () => {
      const side = b.dataset.attack;
      const ammo = $('#attack-ammo')?.value || 'Senjata';
      const tier = Number($('#attack-tier')?.value || 1);
      const energy = Number($('#attack-energy')?.value || 10);
      try { const r = await post(`/api/wars/${w.id}/attack`, { side, ammo, tier, energy }); toast(`Seranganmu menimbulkan ${r.damage} kerusakan! (tier ${r.tierUsed}, ${r.energyUsed} energi)${r.bonuses?.length ? ' (' + r.bonuses.join(', ') + ')' : ''}`); await refreshMe(); route(); }
      catch (e) { toast(e.message); }
    }); if (window.WarPreview) window.WarPreview.wire(w.id); // v8.0.21 pratinjau kerusakan perang.
    return;
  }
  const data = await api('/api/wars');
  const active = data.wars.filter((w) => w.status === 'active');
  const declared = data.wars.filter((w) => w.status === 'declared');
  const ended = data.wars.filter((w) => w.status !== 'active' && w.status !== 'declared');
  $('#page').innerHTML = page('PERANG TANAH AIR', 'Front perang: pemberontakan di wilayah jajahan & perang antar-negara.', `
  ${declared.length ? `<div class="panel"><h3>⏳ PERANG DIDELARASIKAN — AKTIF 24 JAM LAGI</h3>${declared.map((w) => `
    <div class="card"><h4>⏳ ${esc(w.name)}</h4>
    <p class="muted small">${esc(w.region_name)} · ${esc(w.attacker_label)} vs ${esc(w.defender_label)} · aktif ${fmtDate(w.created_at + 24 * 60 * 60 * 1000)}</p>
    <button class="btn-gold btn-sm" data-goto="#/war/${w.id}">BUKA FRONT</button></div>`).join('')}</div>` : ''}
  ${active.length ? active.map((w) => `
    <div class="card"><h4>🔥 ${esc(w.name)}</h4>
    <p class="muted small">${esc(w.region_name)} · ${esc(w.attacker_label)} vs ${esc(w.defender_label)} · berakhir ${fmtDate(w.ends_at)}</p>
    <div class="kv"><span class="k">Skor</span><span class="v">${fmt(w.score_a)} vs ${fmt(w.score_d)}</span></div>
    <button class="btn-gold btn-sm" data-goto="#/war/${w.id}">BUKA FRONT</button></div>`).join('')
    : emptyState('🛡️', 'Tidak ada perang aktif', 'Perang dimulai saat 5 warga mendukung pemberontakan di sebuah wilayah (lihat Peta → wilayah → Dukung Pemberontakan).')}
  ${ended.length ? `<div class="panel"><h3>📜 PERANG BERAKHIR</h3>${ended.map((w) => `<div class="kv"><span class="k">${esc(w.name)}</span><span class="v">${fmt(w.score_a)} vs ${fmt(w.score_d)} · ${esc(w.winner)}</span></div>`).join('')}</div>` : ''}`);
};

ROUTES['war-world'] = async () => {
  const data = await api('/api/wars');
  $('#page').innerHTML = page('PERANG DUNIA', 'Front perang di seluruh dunia.', `
  ${data.wars.length ? data.wars.map((w) => `
    <div class="card"><h4>${w.status === 'active' ? '🔥' : '🏳️'} ${esc(w.name)}</h4>
    <p class="muted small">${esc(w.region_name)} · ${fmt(w.score_a)} vs ${fmt(w.score_d)}</p>
    <button class="btn-gold btn-sm" data-goto="#/war/${w.id}">BUKA FRONT</button></div>`).join('')
    : emptyState('🌍', 'Belum ada perang dunia', 'Dunia masih damai. Pemberontakan dimulai dari wilayah (Peta).')}`);
};

// ---------- MILITER (Tahap 6, v4.0.0) ----------
// Rekrut unit (komoditas + USD), bubarkan, lihat kekuatan + perawatan.
// Kekuatan memperkuat serangan perang (pengali ×1,00–1,50, maks di 100).
ROUTES.military = async () => {
  const d = await api('/api/military');
  const defs = Object.values(d.defs || {});
  const owned = Object.fromEntries((d.units || []).map((u) => [u.unit_type, u.qty]));
  $('#page').innerHTML = page('MILITER', 'Pasukanmu memperkuat setiap serangan perang — dan menelan biaya perawatan setiap hari.', `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">⚔️ Kekuatan</div><div class="stat-num">${fmt(d.power)}</div><div class="stat-sub">kerusakan perang ×${d.mult}</div></div>
    <div class="stat-cell"><div class="stat-label">🪖 Pasukan</div><div class="stat-num">${fmt(d.count)}<span style="font-size:18px;color:var(--muted)">/${fmt(d.cap)}</span></div><div class="stat-sub">batas naik 10 per level</div></div>
    <div class="stat-cell"><div class="stat-label">💰 Perawatan</div><div class="stat-num">${ME.regionCurrency ? fmtLocal(d.upkeep, ME.regionCurrency) : fmtRp(d.upkeep)}</div><div class="stat-sub">${ME.regionCurrency?.code || 'Rupiah'} per hari</div></div>
    <div class="stat-cell"><div class="stat-label">🏆 Kekuatan Teratas</div><div class="stat-num" style="font-size:20px">${d.top?.[0] ? esc(d.top[0].username) : '—'}</div><div class="stat-sub">${d.top?.[0] ? fmt(d.top[0].power) + ' kekuatan' : 'belum ada pasukan'}</div></div>
  </div>
  <div class="panel"><h3>🪖 REKRUT PASUKAN</h3>
    <p class="muted small">Bayar komoditas dari inventaris + ${ME.regionCurrency?.code || 'Rupiah'}. Perawatan harian dipotong tiap pergantian hari — bila saldo kurang, unit termahal desersi dulu.</p>
    ${defs.map((u) => `
    <div class="card"><h4>${esc(u.name)}</h4>
      <p class="muted small">${esc(u.desc)}</p>
      <div class="kv"><span class="k">Kekuatan per unit</span><span class="v">${u.power}</span></div>
      <div class="kv"><span class="k">Biaya rekrut</span><span class="v">${u.commodityQty}× ${esc(u.commodity)} + ${ME.regionCurrency ? fmtLocal(u.usd, ME.regionCurrency) : fmtRp(u.usd)}</span></div>
      <div class="kv"><span class="k">Perawatan</span><span class="v">${ME.regionCurrency ? fmtLocal(u.upkeep, ME.regionCurrency) : fmtRp(u.upkeep)}/hari</span></div>
      <div class="kv"><span class="k">Milikmu</span><span class="v">${fmt(owned[u.type] || 0)} unit</span></div>
      <div class="row"><input type="number" id="recruit-qty-${u.type}" value="1" min="1" max="50" style="max-width:90px" aria-label="Jumlah ${esc(u.name)}">
      <button class="btn-gold btn-sm" data-recruit="${u.type}">REKRUT</button>
      ${owned[u.type] ? `<button class="btn-ghost btn-sm" data-disband="${u.type}">BUBARKAN 1</button>` : ''}</div>
    </div>`).join('')}
  </div>
  <div class="panel"><h3>🏆 KEKUATAN MILITER TERATAS</h3>
    ${d.top?.length ? d.top.map((t, i) => `<div class="kv"><span class="k">#${i + 1} <span data-goto="#/profile/${encodeURIComponent(t.username)}" style="cursor:pointer" title="Lihat profil ${esc(t.username)}">${esc(t.username)}</span></span><span class="v">${fmt(t.power)} kekuatan · ${fmt(t.count)} unit</span></div>`).join('')
      : '<p class="muted">Belum ada yang merekrut pasukan.</p>'}
  </div>`);
  $$('[data-recruit]').forEach((b) => b.onclick = async () => {
    const qty = Number($('#recruit-qty-' + b.dataset.recruit)?.value || 1);
    try { const r = await post('/api/military/recruit', { type: b.dataset.recruit, qty }); toast(`Direkrut ${qty}× ${d.defs[b.dataset.recruit].name} — kekuatanmu kini ${r.power} (×${r.mult}).`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-disband]').forEach((b) => b.onclick = async () => {
    if (!confirm('Bubarkan 1 unit ini? Tidak ada pengembalian dana/barang.')) return;
    try { await post('/api/military/disband', { type: b.dataset.disband, qty: 1 }); toast('1 unit dibubarkan.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
};

// ---------- PERS ----------
// ---------- GAMBAR ARTIKEL ----------
// Isi artikel dirender AMAN: seluruh isi di-escape dulu (tag HTML/script
// apa pun jadi teks biasa), baru penanda gambar [gambar:<data URL>] yang
// cocok pola ketat (hanya JPEG/PNG/WebP base64) diganti <img>. Penanda
// yang tidak cocok pola — mis. [gambar:javascript:...] atau SVG — tetap
// jadi teks biasa, tidak pernah jadi elemen. Server memvalidasi ulang
// setiap penanda saat artikel diterbitkan, jadi <img> di sini hanya bisa
// berasal dari data URL gambar yang sudah lolos validasi server.
function renderArticleContent(content) {
  const re = /\[gambar:(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+)\]/g;
  return esc(content).replace(re, (m, url) => `<img src="${esc(url)}" class="article-img" alt="Gambar artikel" loading="lazy">`);
}
// Thumbnail sampul di daftar artikel (cover_sm, maks 50 KB) — kosong bila
// artikel lama tanpa sampul.
const articleThumbHtml = (coverSm) => coverSm
  ? `<img src="${esc(coverSm)}" class="article-thumb" alt="Sampul artikel">`
  : '';

ROUTES.press = async () => {
  const [stats, list] = await Promise.all([api('/api/press/stats'), api('/api/press/articles?sort=new')]);
  const top = list.articles[0];
  $('#page').innerHTML = page('PERS', 'Berita ditulis warga, untuk warga.', `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">📰 Artikel · 7H</div><div class="stat-num">${fmt(stats.articles7d)}</div><div class="stat-sub">dari ${fmt(stats.journalists7d)} jurnalis</div></div>
    <div class="stat-cell"><div class="stat-label">👁️ Dibaca · 7H</div><div class="stat-num">${fmt(stats.reads7d)}</div><div class="stat-sub">${fmt(stats.reactions7d)} reaksi</div></div>
    <div class="stat-cell"><div class="stat-label">🏛️ Surat Kabar</div><div class="stat-num">${fmt(stats.newspapers)}</div><div class="stat-sub">terbit minggu ini</div></div>
    <div class="stat-cell"><div class="stat-label">💬 Komentar</div><div class="stat-num">${fmt(stats.comments7d)}</div><div class="stat-sub">dalam 7 hari terakhir</div></div>
  </div>
  <div class="row" style="margin-bottom:12px">
    <button class="btn-gold" data-goto="#/press/new">✏️ TULIS ARTIKEL</button>
    <button class="btn-ghost" data-goto="#/newspaper">📰 Dirikan Koran (5 emas)</button>
    <button class="btn-ghost" data-goto="#/press/league">🏆 Liga Pers</button>
  </div>
  <div class="tabs">
    <button class="tab active">Terbaru</button>
    <button class="tab" data-sort="top_day">Teratas Hari Ini</button>
    <button class="tab" data-sort="top_week">Teratas Minggu Ini</button>
    <button class="tab" data-sort="top_month">Teratas Bulan Ini</button>
  </div>
  ${top ? `
  <div class="card" style="padding:0;overflow:hidden;cursor:pointer" data-goto="#/press/${top.id}">
    ${top.cover_sm ? `<img src="${esc(top.cover_sm)}" class="article-cover-hero" alt="Sampul artikel">` : ''}
    <div style="background:linear-gradient(135deg,#1a2c4d,#0d1526);padding:26px 16px 14px">
      <span class="chip">🔥 SEDANG RAMAI</span>
      <h3 style="font-size:24px;margin-top:8px">${esc(top.title)}</h3>
      <p class="muted small">📰 ${esc(top.newspaper_name)} · ${fmtDate(top.created_at)}</p>
      <p class="small">👁️ ${fmt(top.views)} &nbsp; 👍 ${top.likes} &nbsp; 👎 ${top.dislikes} &nbsp; 💬 ${top.comments}</p>
    </div>
  </div>` : ''}
  <div class="panel"><h3>🔥 JUGA SEDANG TREN</h3>
    ${list.articles.slice(1).length ? list.articles.slice(1).map((a, i) => `
      <div class="kv" style="cursor:pointer" data-goto="#/press/${a.id}">${articleThumbHtml(a.cover_sm)}<span class="k" style="flex:1"><b style="color:var(--gold)">${i + 2}</b> &nbsp;${esc(a.title)}<br><small class="muted">📰 ${esc(a.newspaper_name)} · ${fmtDate(a.created_at)}</small></span>
      <span class="v small">👁️ ${fmt(a.views)} 👍 ${a.likes}</span></div>`).join('')
      : '<p class="muted">Belum ada artikel. Jadilah jurnalis pertama!</p>'}
  </div>
  <div class="panel"><h3>📰 SEMUA ARTIKEL</h3><div id="all-articles">
    ${list.articles.length ? list.articles.map((a) => `
      <div class="kv" style="cursor:pointer" data-goto="#/press/${a.id}">${articleThumbHtml(a.cover_sm)}<span class="k" style="flex:1">${esc(a.title)}<br><small class="muted">${esc(a.newspaper_name)} · ${esc(a.topic)} · ${fmtDate(a.created_at)}</small></span>
      <span class="v small">👁️ ${fmt(a.views)}</span></div>`).join('') : '<p class="muted">Belum ada artikel.</p>'}
  </div></div>`);
  $$('[data-sort]').forEach((b) => b.onclick = async () => {
    const list2 = await api('/api/press/articles?sort=' + b.dataset.sort);
    $$('.tabs .tab').forEach((t) => t.classList.remove('active'));
    b.classList.add('active');
    $('#all-articles').innerHTML = list2.articles.length ? list2.articles.map((a) => `
      <div class="kv" style="cursor:pointer" data-goto="#/press/${a.id}">${articleThumbHtml(a.cover_sm)}<span class="k" style="flex:1">${esc(a.title)}<br><small class="muted">${esc(a.newspaper_name)} · ${esc(a.topic)} · ${fmtDate(a.created_at)}</small></span>
      <span class="v small">👁️ ${fmt(a.views)} 👍 ${a.likes}</span></div>`).join('') : '<p class="muted">Belum ada artikel.</p>';
  });
};

ROUTES['press/new'] = async () => {
  const mine = await api('/api/press/newspapers/mine');
  let pendingCover = null;
  let pendingCoverSm = null;
  $('#page').innerHTML = page('TULIS ARTIKEL', '', `
  ${mine.newspapers.length ? `
  <div class="panel"><h3>✏️ Artikel Baru</h3>
    <label>KORAN<select id="art-paper">${mine.newspapers.map((n) => `<option value="${n.id}">${esc(n.name)}</option>`).join('')}</select></label>
    <label>TOPIK<select id="art-topic"><option>Perang</option><option>Ekonomi</option><option>Politik</option><option>Diplomasi</option><option>Panduan</option><option>Pengumuman</option></select></label>
    <label>JUDUL<input id="art-title" placeholder="Judul artikel..."></label>
    <label>SAMPUL <span class="muted small">(opsional, maks 500 KB)</span>
      <span class="row" style="margin-top:6px">
        <input type="file" id="art-cover-file" accept="image/*" hidden>
        <button class="btn-ghost btn-sm" id="btn-art-cover" type="button">🖼️ Tambah Sampul</button>
        <button class="btn-ghost btn-sm" id="btn-art-cover-del" type="button" hidden>🗑 Hapus Sampul</button>
      </span>
      <span id="art-cover-preview" style="display:block;margin-top:8px"></span>
    </label>
    <label>ISI<textarea id="art-content" rows="10" placeholder="Tulis beritamu di sini..."></textarea></label>
    <div class="row" style="margin-bottom:10px">
      <input type="file" id="art-inline-file" accept="image/*" hidden>
      <button class="btn-ghost btn-sm" id="btn-art-inline" type="button">🖼️ Sisipkan Gambar di Isi</button>
      <span class="muted small">maks 3 gambar, masing-masing maks 300 KB</span>
    </div>
    <button class="btn-gold" id="btn-publish">TERBITKAN</button>
  </div>` : emptyState('📰', 'Kamu belum punya koran', 'Dirikan koran dulu (5 emas) sebelum menulis artikel.')}
  ${!mine.newspapers.length ? `<button class="btn-gold" data-goto="#/newspaper">Dirikan Koran (5 emas)</button>` : ''}`);
  const coverInput = $('#art-cover-file');
  $('#btn-art-cover')?.addEventListener('click', () => coverInput.click());
  $('#btn-art-cover-del')?.addEventListener('click', () => {
    pendingCover = null; pendingCoverSm = null; coverInput.value = '';
    $('#art-cover-preview').innerHTML = '';
    $('#btn-art-cover-del').hidden = true;
  });
  coverInput?.addEventListener('change', async () => {
    const processed = await processCoverFile(coverInput.files[0]);
    if (!processed || processed.error) { toast(imageErrorMessage(processed?.error, processed?.sizeKb)); coverInput.value = ''; return; }
    pendingCover = processed.cover;
    pendingCoverSm = processed.coverSm;
    $('#art-cover-preview').innerHTML = `<img src="${esc(pendingCoverSm)}" class="article-cover" alt="Pratinjau sampul">`;
    $('#btn-art-cover-del').hidden = false;
  });
  const inlineInput = $('#art-inline-file');
  $('#btn-art-inline')?.addEventListener('click', () => inlineInput.click());
  inlineInput?.addEventListener('change', async () => {
    const ta = $('#art-content');
    const existing = (ta.value.match(/\[gambar:/g) || []).length;
    if (existing >= 3) { toast('Maksimal 3 gambar di dalam isi artikel.'); inlineInput.value = ''; return; }
    const dataUrl = await processInlineImageFile(inlineInput.files[0]);
    if (!dataUrl) { toast('Gambar harus valid dan ukurannya maksimal 300 KB.'); inlineInput.value = ''; return; }
    const marker = `[gambar:${dataUrl}]`;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, start) + (start > 0 && !/\s$/.test(ta.value.slice(0, start)) ? '\n' : '') + marker + '\n' + ta.value.slice(end);
    ta.focus();
    inlineInput.value = '';
    toast('Gambar disisipkan di isi artikel.');
  });
  $('#btn-publish')?.addEventListener('click', async () => {
    try {
      const r = await post('/api/press/articles', { newspaper_id: Number($('#art-paper').value), title: $('#art-title').value.trim(), content: $('#art-content').value.trim(), topic: $('#art-topic').value, cover: pendingCover, cover_sm: pendingCoverSm });
      toast('Artikel diterbitkan!'); location.hash = '#/press/' + r.articleId;
    } catch (e) { toast(e.message); }
  });
};


// Artikel detail — dipanggil lewat route khusus di bawah (press/:id)
async function renderArticle(id) {
  const d = await api('/api/press/articles/' + id);
  const a = d.article;
  $('#page').innerHTML = page(esc(a.title).toUpperCase(), `📰 ${esc(a.newspaper_name)} · ${fmtDate(a.created_at)} · oleh ${esc(a.author_name)}`, `
  <div class="panel">
    ${a.cover ? `<img src="${esc(a.cover)}" class="article-cover" alt="Sampul artikel">` : ''}
    <div class="article-body" style="white-space:pre-wrap">${renderArticleContent(a.content)}</div>
    <div class="row" style="margin-top:14px">
      <button class="btn-ghost" id="btn-like">👍 Suka (${a.likes})</button>
      <button class="btn-ghost" id="btn-dislike">👎 Tidak Suka (${a.dislikes})</button>
      <button class="btn-ghost" id="btn-share-article">🔗 Bagikan ke Obrolan</button>
    </div>
    <p class="muted small" style="margin-top:8px">👁️ ${fmt(a.views)} dibaca · ${esc(a.topic)}</p>
  </div>
  <div class="panel"><h3>💬 KOMENTAR (${d.comments.length})</h3>
    ${d.comments.length ? d.comments.map((c) => `<div class="kv"><span class="k"><b>${esc(c.username)}</b><br>${esc(c.content)}</span><span class="v small muted">${ago(c.created_at)}</span></div>`).join('')
      : '<p class="muted">Belum ada komentar.</p>'}
    <div class="row" style="margin-top:10px"><input id="comment-text" placeholder="Tulis komentar..."><button class="btn-gold" id="btn-comment">KIRIM</button></div>
  </div>
  ${d.others.length ? `<div class="panel"><h3>📰 LAINNYA DARI ${esc(a.newspaper_name)}</h3>
    ${d.others.map((o) => `<div class="kv" style="cursor:pointer" data-goto="#/press/${o.id}">${articleThumbHtml(o.cover_sm)}<span class="k" style="flex:1">${esc(o.title)}</span><span class="v small">👁️ ${fmt(o.views)}</span></div>`).join('')}</div>` : ''}`);
  const react = async (reaction) => {
    try { await post(`/api/press/articles/${a.id}/react`, { reaction }); route(); }
    catch (e) { toast(e.message); }
  };
  $('#btn-like').onclick = () => react('like');
  $('#btn-dislike').onclick = () => react('dislike');
  // v5.0.1 (laporan Vincent): ID tombol ini DULU 'btn-share' — sama dengan
  // tombol 🔗 di HUD (share link, data-goto="#/share"). $('#btn-share')
  // mengikat handler ke tombol HUD (yang pertama di DOM), sehingga tombol
  // artikel MATI TOTAL (diklik tidak terjadi apa-apa — itulah yang dialami
  // Vincent) dan klik tombol HUD malah mem-post share + balapan navigasi
  // '#/share' vs '#/chat'. ID artikel kini 'btn-share-article' (unik).
  $('#btn-share-article').onclick = async () => {
    try {
      await post('/api/chat/global', { content: 'Baca artikel ini: ' + a.title, article_id: a.id });
      // v5.0.1 (laporan Vincent): bagikan lalu TINGGAL di halaman artikel
      // dengan toast saja membuat pemain tidak melihat hasilnya — ia membuka
      // chat sendiri dan tidak menemukan pesannya (apalagi bila kena
      // cooldown 5 detik, yang hanya muncul sebagai toast sesaat). Setelah
      // berhasil, langsung arahkan ke Obrolan Global supaya pesan +
      // pratinjau artikelnya langsung terlihat. Gagal → toast berisi
      // alasan sebenarnya (mis. cooldown), tetap di halaman artikel.
      location.hash = '#/chat';
    }
    catch (e) { toast(e.message); }
  };
  $('#btn-comment').onclick = async () => {
    try { await post(`/api/press/articles/${a.id}/comment`, { content: $('#comment-text').value.trim() }); route(); }
    catch (e) { toast(e.message); }
  };
}

// ---------- LIGA PERS ----------
ROUTES['press/league'] = async () => {
  const l = await api('/api/press/league');
  $('#page').innerHTML = page('LIGA PERS', 'Skor = 3 × reaksi bersih + penonton unik. Pemenang mingguan: koran 500 emas, jurnalis 250 emas.', `
  <div class="panel"><h3>🏆 PAPAN ATAS KORAN</h3>
    ${l.papers.length ? l.papers.map((p, i) => `<div class="kv"><span class="k">#${i + 1} ${esc(p.name)}</span><span class="v">${fmt(p.score)} poin</span></div>`).join('')
      : '<p class="muted">Belum ada koran yang berlaga.</p>'}
  </div>
  <div class="panel"><h3>✍️ PAPAN ATAS JURNALIS</h3>
    ${l.journalists.length ? l.journalists.map((j, i) => `<div class="kv"><span class="k">#${i + 1} <span data-goto="#/profile/${encodeURIComponent(j.username)}" style="cursor:pointer" title="Lihat profil ${esc(j.username)}">${esc(j.username)}</span></span><span class="v">${fmt(j.score)} poin</span></div>`).join('')
      : '<p class="muted">Belum ada jurnalis yang berlaga.</p>'}
  </div>`);
};

// ---------- DIRIKAN KORAN ----------
ROUTES.newspaper = async () => {
  const mine = await api('/api/press/newspapers/mine');
  $('#page').innerHTML = page('DIRIKAN KORAN', 'Mendirikan koran butuh 5 emas.', `
  <div class="panel"><h3>📰 Koran Baru</h3>
    <label>NAMA KORAN<input id="np-name" placeholder="cth: Kabar Rakyat"></label>
    <button class="btn-gold" id="btn-np">DIRIKAN KORAN (5 emas)</button>
  </div>
  <div class="panel"><h3>📰 KORANKU</h3>
    ${mine.newspapers.length ? mine.newspapers.map((n) => `<div class="kv"><span class="k">${esc(n.name)}</span><span class="v small muted">${fmtDate(n.created_at)} <button class="btn-danger btn-sm" type="button" data-dissolve="${n.id}">Bubarkan</button></span></div>`).join('')
      : '<p class="muted">Belum punya koran.</p>'}
  </div>`);
  $('#btn-np').onclick = async () => {
    // Anti double-submit (laporan pemain Vincent): tombol nonaktif +
    // status loading selama request berjalan — tidak bisa diketuk 2×.
    const btn = $('#btn-np');
    if (btn.disabled) return;
    btn.disabled = true;
    const oldLabel = btn.textContent;
    btn.textContent = 'MENDIRIKAN…';
    try { await post('/api/press/newspaper', { name: $('#np-name').value.trim() }); toast('Koran didirikan! Sekarang kamu bisa menulis artikel.'); await refreshMe(); route(); }
    catch (e) { toast(e.message); btn.disabled = false; btn.textContent = oldLabel; }
  };
  $$('[data-dissolve]').forEach((b) => b.onclick = async () => {
    if (!window.confirm('Bubarkan koran ini? Semua artikel di koran ini ikut terhapus.')) return;
    if (b.disabled) return;
    b.disabled = true;
    const oldLabel = b.textContent;
    b.textContent = 'Membubarkan…';
    try { await api('/api/press/newspapers/' + b.dataset.dissolve, { method: 'DELETE' }); toast('Koran dibubarkan.'); route(); }
    catch (e) { toast(e.message); b.disabled = false; b.textContent = oldLabel; }
  });
};

// ---------- CHAT ----------
// Tab chat (v5.7.16, Lane 10 — Chat Partai): tab PARTAI hanya muncul bila
// warga berpartai (ME.party). Dibuat fungsi, bukan konstanta, karena
// keanggotaan partai bisa berubah tanpa reload penuh halaman.
function chatTabs() {
  const tabs = [['global', 'GLOBAL'], ['indonesia', 'INDONESIA'], ['wilayah', 'WILAYAH']];
  // ME bisa null (tamu belum login) — guard rute memanggil chatTabs()
  // sebelum login, jadi jangan sentuh ME.party tanpa cek.
  if (ME && ME.party) tabs.push(['partai', 'PARTAI']);
  return tabs;
}
// Status auto-scroll chat (Perbaikan 1 — laporan Orang_solo): auto-scroll
// ke bawah HANYA bila pengguna sudah di dekat bawah (atau saat muat awal).
// Bila sedang membaca pesan lama ke atas, posisi dipertahankan dan tombol
// "pesan baru" muncul — tidak lagi dipaksa lompat ke bawah tiap polling.
const CHAT_NEAR_BOTTOM_PX = 80;
let chatNewCount = 0; // pesan baru yang masuk selagi pengguna membaca ke atas
let chatRetryMs = 0; // backoff retry saat load gagal (0 = belum pernah gagal)
let chatRetryTimer = null; // timer retry tertunda (satu saja yang boleh hidup)
let chatLoading = false; // pengaman: jangan tumpuk fetch (polling + retry)
function chatNearBottom() {
  const el = $('#chat-list');
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight <= CHAT_NEAR_BOTTOM_PX;
}
function hideChatNewPill() {
  const pill = $('#chat-new-pill');
  if (pill) pill.hidden = true;
  chatNewCount = 0;
}
function showChatNewPill() {
  const pill = $('#chat-new-pill');
  if (!pill) return;
  pill.hidden = false;
  pill.textContent = `↓ ${chatNewCount} pesan baru`;
}
function hideChatStatus() {
  const st = $('#chat-status');
  if (st) st.hidden = true;
}
function showChatStatus(msg) {
  const st = $('#chat-status');
  if (!st) return;
  st.hidden = false;
  st.innerHTML = `⚠️ ${esc(msg)} <button class="btn-text gold" type="button" id="chat-retry">Coba lagi</button>`;
  const btn = $('#chat-retry');
  if (btn) btn.onclick = () => { chatRetryMs = 0; hideChatStatus(); renderChatRoom(chatRoom); };
}
function clearChatRetry() {
  if (chatRetryTimer) { clearTimeout(chatRetryTimer); chatRetryTimer = null; }
  chatRetryMs = 0;
}
// Jejak baca chat (v5.4.0, ala Parlementum): tandai ruangan sudah dibaca
// supaya lencana jumlah pesan belum dibaca di tab hilang. Fire-and-forget
// (gagal diam-diam — bukan fitur kritis); throttle 10 detik per ruangan
// supaya polling 5 detik tidak membanjiri server dengan POST.
const chatReadMarkAt = {};
function chatTabKeyFor(room) {
  if (room === 'global') return 'global';
  if (room === 'indonesia') return 'indonesia';
  if (room && room.startsWith('region_')) return 'wilayah';
  // Chat partai (v5.7.16, Lane 10): ruangan party_<id> → lencana tab PARTAI.
  if (room && room.startsWith('party_')) return 'partai';
  return null;
}
async function markChatRead(room, force) {
  const key = chatTabKeyFor(room);
  if (!key) return;
  const now = Date.now();
  // Throttle 10 detik untuk mark dari polling/scroll — tapi mark saat ruangan
  // BARU dibuka (force) selalu lolos: itulah yang menghapus lencana tab.
  if (!force && now - (chatReadMarkAt[room] || 0) < 10000) return;
  chatReadMarkAt[room] = now;
  try {
    await post('/api/chat/read', { room });
    // Hapus lencana tab ruangan ini secara optimistis (tanpa menunggu
    // render ulang) — warga sudah membaca ruangan ini.
    document.querySelector(`.chat-tabs .tab[data-room="${key}"] .chat-count`)?.remove();
  } catch {}
}
// v6.0.33 (lag): batas pesan chat yang disimpan di DOM (lihat trim di
// renderChatRoom). Server mengembalikan 100 terbaru saat muat awal;
// polling menambahkan yang baru — tanpa batas, DOM tumbuh tanpa henti
// selama sesi.
const CHAT_MAX_RENDERED = 200;
// Leaderboard Chat harian (v7.0.14): seksi Top 10 hari berjalan + juara
// kemarin di ruangan global. lb = hasil GET /api/chat-leaderboard (atau
// null bila fetch gagal — tampilkan pesan jujur, bukan data basi).
function chatLeaderboardHtml(lb) {
  if (!lb) return `<section class="panel" id="chat-leaderboard" style="margin-top:10px"><b>🏆 LEADERBOARD CHAT</b><p class="muted small" style="margin:6px 0 0">Leaderboard tidak bisa dimuat saat ini — coba buka lagi nanti.</p></section>`;
  const medal = (rank) => rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
  const nameHtml = (e) => `<span style="cursor:pointer" data-goto="#/profile/${encodeURIComponent(e.name)}">${esc(e.name)}${titleTag(e.title)}</span>`;
  const topRows = lb.top.length ? lb.top.map((e) => `
    <div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed var(--line,#ddd)">
      <span>${medal(e.rank)} ${nameHtml(e)}</span><b>${e.count} pesan</b>
    </div>`).join('') : '<p class="muted small" style="margin:6px 0 0">Belum ada chat hari ini — jadilah yang pertama!</p>';
  const winRows = lb.yesterday.winners.length ? lb.yesterday.winners.map((w) => `
    <div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0">
      <span>${medal(w.rank)} ${esc(w.name)}</span><b>+${w.gold} emas${w.count != null ? ` · ${w.count} pesan` : ''}</b>
    </div>`).join('') : '<p class="muted small" style="margin:6px 0 0">Belum ada juara kemarin.</p>';
  return `<section class="panel" id="chat-leaderboard" style="margin-top:10px">
    <b>🏆 LEADERBOARD CHAT — HARI INI</b>
    <div style="margin-top:6px">${topRows}</div>
    <p class="muted small" style="margin:8px 0 0">Periode harian, reset tiap 00:00 WIB. Juara 1/2/3 kemarin dapat 300/200/100 emas otomatis. Yang dihitung: pesan ≥ 5 karakter, jeda 30 detik antar pesan terhitung, teks yang sama dalam 1 jam tidak dihitung lagi. Admin & CS tidak masuk leaderboard.</p>
    <b style="display:block;margin-top:10px">👑 JUARA KEMARIN</b>
    <div style="margin-top:4px">${winRows}</div>
  </section>`;
}
async function renderChatRoom(room) {
  if (chatLoading) return false;
  const list = $('#chat-list');
  if (!list) return false;
  chatLoading = true;
  const isFirstLoad = !chatSince;
  // Ukur posisi SEBELUM pesan baru ditambahkan (scrollHeight membesar
  // setelah append, jadi pengukuran sesudahnya selalu "di bawah").
  const wasNearBottom = isFirstLoad || chatNearBottom();
  try {
    const data = await api('/api/chat/' + room + (chatSince ? '?since=' + chatSince : ''));
    if (!chatSince) list.innerHTML = '';
    if (!data.messages.length && !chatSince) {
      list.innerHTML = `<div class="empty"><div class="big-ico">💬</div><h3>Belum ada pesan</h3><p class="muted">Jadilah yang pertama menulis di ruangan ini.</p></div>`;
    }
    for (const m of data.messages) {
      // Pengelompokan pesan beruntun (v5.7.5, Lane 10): pesan dari pengirim
      // yang sama dalam 60 detik tampil sebagai satu giliran — tanpa
      // avatar/nama berulang (kelas msg-continued, CSS menyembunyikan
      // avatar + baris nama). Bekerja lintas polling karena penanda
      // pengirim + waktu disimpan di dataset elemen terakhir. Jam per
      // pesan tetap tersedia via title pada gelembung lanjutannya.
      const prev = list.lastElementChild;
      const continued = !!prev && prev.classList.contains('msg')
        && prev.dataset.citizenId === String(m.citizen_id)
        && (Number(m.created_at) - Number(prev.dataset.createdAt)) <= CHAT_GROUP_WINDOW_MS;
      // Pembatas tanggal (v8.0.62, Lane 10): hari pesan ini beda dari hari
      // elemen terakhir (pembatas .msg-date membawa data-day, pesan membawa
      // data-day-key) → sisipkan pembatas sebelum pesan. Lintas polling
      // tetap benar karena hari terakhir selalu dibaca dari DOM, bukan
      // variabel — pesan baru keesokan harinya tetap dapat pembatasnya.
      const dayKey = chatDayKey(m.created_at);
      const prevDay = prev ? (prev.dataset.day || prev.dataset.dayKey || '') : '';
      if (dayKey && dayKey !== prevDay) {
        const sep = document.createElement('div');
        sep.innerHTML = chatDateDividerHtml(m.created_at);
        list.appendChild(sep.firstChild);
      }
      const div = document.createElement('div');
      // v6.0.16 (Lane 13): pesan yang tiba lewat polling (bukan muat awal)
      // meluncur masuk (.msg-new → animasi msgIn di CSS). Muat awal TIDAK
      // dianimasikan — membuka percakapan berisi 30+ pesan tidak boleh
      // menganimasikan semuanya sekaligus (pola AnimatePresence
      // initial={false} di nexus-ui.com).
      div.className = 'msg' + (continued ? ' msg-continued' : '') + (!isFirstLoad ? ' msg-new' : '');
      div.dataset.citizenId = m.citizen_id;
      div.dataset.createdAt = m.created_at;
      div.dataset.dayKey = dayKey;
      div.innerHTML = `
      <div class="msg-avatar">${avatarHtml(m.avatar, m.username, 48)}</div>
      <div class="msg-body">
        <div class="msg-head">
          <span class="msg-name ${m.isPremium ? 'premium-name' : ''}" data-goto="#/profile/${encodeURIComponent(m.username)}" style="cursor:pointer" title="Lihat profil ${esc(m.username)}">${esc(m.username)}${m.isPremium ? ' ◆' : ''}${titleTag(m.title)}</span>
          ${m.party_tag ? `<span class="msg-tag">[${esc(m.party_tag)}]</span>` : ''}
          <span class="msg-time">${fmtTime(m.created_at)}</span>
        </div>
        <div class="msg-row">
          <div class="msg-bubble"${continued ? ` title="${fmtTime(m.created_at)}"` : ''}>${highlightMentions(m.content)}
            ${m.article_id ? `<a class="article-preview" href="#/press/${m.article_id}">
              <div class="ap-tag">📰 ARTIKEL</div><div class="ap-title">${esc(m.article_title || 'Artikel')}</div>
              <div class="ap-meta">${m.article_source ? esc(m.article_source) + ' · ' : ''}👍 ${m.article_likes || 0} · 💬 ${m.article_comments || 0} komentar</div></a>` : ''}
            ${m.party_id ? `<a class="article-preview" href="#/parties/${m.party_id}">
              <div class="ap-tag">🚩 PARTAI</div><div class="ap-title">${esc(m.party_name || 'Partai')}</div>
              <div class="ap-meta">${m.party_tag_shared ? '[' + esc(m.party_tag_shared) + '] · ' : ''}${m.party_type === 'open' ? 'Terbuka — gabung langsung' : m.party_type === 'application' ? 'Lewat lamaran' : 'Tertutup'} · ${m.party_members || 0} anggota</div></a>
              ${!(ME.party && ME.party.id === m.party_id) ? `<button class="btn-gold btn-sm" type="button" data-join-party="${m.party_id}" style="margin-top:6px">GABUNG PARTAI</button>` : ''}` : ''}
          </div>
          <div class="msg-actions">
            <button data-report="${m.id}" type="button" title="Laporkan pesan" aria-label="Laporkan pesan">🚩</button>
            <button data-block="${m.citizen_id}" type="button" title="Blokir warga" aria-label="Blokir warga">🚫</button>
          </div>
        </div>
      </div>`;
      // v6.0.33 (lag): ikat tombol HANYA pada pesan baru ini — sebelumnya
      // tiap polling 5 detik memindai SELURUH dokumen 3× ($$('[data-...]'))
      // + mengikat ulang semua tombol pesan lama (O(n) per poll, makin
      // lambat seiring daftar memanjang). Perilaku tombol tidak berubah.
      const repBtn = div.querySelector('[data-report]');
      if (repBtn) repBtn.onclick = () => openReport(Number(repBtn.dataset.report));
      const blkBtn = div.querySelector('[data-block]');
      if (blkBtn) blkBtn.onclick = async () => {
        try { await post('/api/chat/block', { citizen_id: Number(blkBtn.dataset.block) }); toast('Warga diblokir. Pesannya tidak akan terlihat lagi.'); route(); }
        catch (e) { toast(e.message); }
      };
      // v5.7.1 (Clueless): tombol GABUNG di kartu ajakan partai — gabung
      // langsung dari chat, tanpa harus membuka halaman partai dulu.
      const joinBtn = div.querySelector('[data-join-party]');
      if (joinBtn) joinBtn.onclick = async () => {
        try { const r = await post('/api/parties/' + joinBtn.dataset.joinParty + '/join'); toast(r.role === 'pending' ? 'Lamaran dikirim. Menunggu persetujuan ketua.' : r.display_name ? 'Kamu resmi bergabung dengan partai ' + r.display_name + '!' : 'Kamu resmi bergabung dengan partai!'); await refreshMe(); }
        catch (e) { toast(e.message); }
      };
      list.appendChild(div);
      chatSince = Math.max(chatSince, m.created_at);
    }
    // v6.0.33 (lag): batasi DOM chat — bila pengguna mengikuti obrolan
    // (di bawah), buang pesan tertua di atas 200; bila sedang membaca ke
    // atas, jangan ganggu posisi bacanya (trim ditunda sampai ia kembali
    // ke bawah). Pesan tetap tersimpan di server; buka ulang ruangan
    // memuat 100 terbaru. TIDAK ada animasi yang diubah.
    if (wasNearBottom) {
      while (list.children.length > CHAT_MAX_RENDERED) list.removeChild(list.firstChild);
    }
    // Scroll: muat awal / sudah di bawah → lompat ke bawah; sedang baca ke
    // atas → tahan posisi dan tampilkan penanda pesan baru.
    // v6.0.33 (lag): sentuh scroll HANYA bila ada pesan baru — sebelumnya
    // tiap polling 5 detik membaca scrollHeight (layout paksa) walau tidak
    // ada pesan baru sama sekali.
    if (wasNearBottom && data.messages.length) {
      list.scrollTop = list.scrollHeight;
      hideChatNewPill();
    } else if (data.messages.length) {
      chatNewCount += data.messages.length;
      showChatNewPill();
    }
    // Pesan baru terlihat di bawah (auto-scroll) → tandai sudah dibaca.
    if (!isFirstLoad && wasNearBottom && data.messages.length) markChatRead(room);
    // Load berhasil: sembunyikan status error dan reset backoff.
    hideChatStatus();
    clearChatRetry();
    return true;
  } catch (e) {
    // Gagal load (server dingin / jaringan putus): JANGAN diam-diam
    // menampilkan data basi — tampilkan status error yang jelas dan
    // jadwalkan retry dengan backoff (2 dtk → 4 → 8 → maks 15 dtk).
    // Polling 5 detik tetap berjalan sebagai pengaman kedua.
    showChatStatus('Gagal memuat chat: ' + (e.message || 'koneksi bermasalah') + ' Mencoba lagi…');
    if (!chatRetryTimer) {
      chatRetryMs = chatRetryMs ? Math.min(chatRetryMs * 2, 15000) : 2000;
      chatRetryTimer = setTimeout(() => {
        chatRetryTimer = null;
        if (chatRoom === room) renderChatRoom(room);
      }, chatRetryMs);
    }
    return false;
  } finally {
    chatLoading = false;
  }
}

ROUTES.chat = async (sub) => {
  // BUG (laporan pemain Vincent): pill aktif tab chat tidak ikut pindah —
  // isi sudah ke INDONESIA tapi highlight tetap di GLOBAL. Penyebab: `room`
  // baru diubah dari `sub` SETELAH tab dirender, jadi tab selalu dihitung
  // dari room='global'. Satu sumber kebenaran: ruangan + judul + sublabel
  // diturunkan dari `sub` DI AWAL, sebelum tab/judul/isi dirender. Judul
  // mengikuti roomTitle() server (OBROLAN GLOBAL/INDONESIA/WILAYAH, RUANG
  // SIDANG, PERTEMPURAN). Ruang 'negara' dihapus (redesain dunia) —
  // diganti 'wilayah' (region_<id wilayah sendiri>).
  let room = 'global';
  let title = 'OBROLAN GLOBAL';
  let subLabel = 'Kirim pesan ke dunia...';
  if (sub === 'indonesia') { room = 'indonesia'; title = 'OBROLAN INDONESIA'; subLabel = 'Kirim pesan ke seluruh Indonesia...'; }
  else if (sub === 'wilayah') { room = 'region_' + ME.region.id; title = 'OBROLAN WILAYAH'; subLabel = 'Kirim pesan ke warga ' + (ME.region?.name || 'wilayahmu') + '...'; }
  else if (sub === 'partai') {
    // Chat partai (v5.7.16, Lane 10): ruangan party_<id partainya sendiri>.
    // Tanpa partai → dilempar ke daftar partai; server juga menolak 404
    // bila ruangan dipaksa (validateRoom memeriksa citizens.party_id).
    if (!ME.party) { toast('Kamu belum berpartai. Gabung partai dulu untuk membuka Chat Partai.'); location.hash = '#/parties'; return; }
    room = 'party_' + ME.party.id; title = 'OBROLAN PARTAI'; subLabel = 'Hanya anggota ' + (ME.party.name || 'partaimu') + ' yang bisa membaca dan menulis di sini.';
  }
  else if (sub && sub.startsWith('party_')) {
    // Tautan langsung #/chat/party_<id>: hanya partainya sendiri; partai
    // lain → dilempar ke tab PARTAI.
    if (!ME.party || ME.party.id !== Number(sub.slice(6))) { location.hash = '#/chat/partai'; return; }
    room = sub; title = 'OBROLAN PARTAI'; subLabel = 'Hanya anggota ' + (ME.party.name || 'partaimu') + ' yang bisa membaca dan menulis di sini.';
  }
  else if (sub === 'parliament') { room = 'parliament'; title = 'RUANG SIDANG'; subLabel = 'Hanya anggota parlemen, menteri, dan presiden yang bisa menulis.'; }
  else if (sub && sub.startsWith('war_')) {
    room = sub;
    title = 'PERTEMPURAN';
    const warId = sub.slice(4);
    try {
      const w = await api('/api/wars/' + warId);
      // BUG-12 (Tahap 3): judul lama memakai region_name dua kali
      // ("JAKARTA → JAKARTA"). Pakai label penyerang/pembela perang.
      subLabel = `GARIS DEPAN: ${(w.war.attacker_label || 'Penyerang').toUpperCase()} → ${(w.war.defender_label || 'Pembela').toUpperCase()}`;
    } catch { subLabel = 'Obrolan front perang'; }
  }
  // Kolom chat ala Parlementum (v5.4.0): chat bukan lagi halaman penuh 1
  // layar — isinya dibungkus .chat-column (kolom sempit di tengah, panel
  // berbingkai). Lencana pesan belum dibaca diambil dulu supaya tab langsung
  // tampil dengan jumlahnya; gagal diam-diam (tab tetap tampil tanpa angka).
  let chatUnread = { global: 0, indonesia: 0, wilayah: 0, partai: 0 };
  try { const u = await api('/api/chat/unread'); if (u.unread) chatUnread = u.unread; } catch {}
  // Leaderboard Chat harian (v7.0.14): hanya ruangan global — muat sekali
  // saat halaman dibuka (bukan tiap polling 5 detik). Gagal diam-diam:
  // seksi tetap tampil dengan pesan jujur (chatLeaderboardHtml(null)).
  let chatLb = null;
  if (room === 'global') { try { chatLb = await api('/api/chat-leaderboard'); } catch {} }
  $('#page').innerHTML = page('', '', `
  <div class="chat-column">
  <div class="chat-tabs">
    ${chatTabs().map(([r, label]) => {
      const n = chatUnread[r] || 0;
      const badge = n > 0 ? `<span class="chat-count">${n > 99 ? '+99' : n}</span>` : '';
      return `<button class="tab chat-tab ${room === r || (r === 'wilayah' && room.startsWith('region_')) || (r === 'partai' && room.startsWith('party_')) ? 'active' : ''}" data-room="${r}" data-goto="#/chat${r === 'global' ? '' : '/' + r}">${label}${badge}</button>`;
    }).join('')}
  </div>
  ${room === 'global' ? `<details class="panel chat-faq" open style="margin-top:10px"><summary style="cursor:pointer"><b>❓ PERTANYAAN YANG SERING DITANYA</b> <span class="muted small">— klik untuk buka/tutup</span></summary>
    <div class="small" style="margin-top:8px">
    <p><b>Baru main, harus ngapain dulu?</b><br>1) Lamar pekerjaan ADMIN di menu Pekerjaan → 2) tekan KERJAKAN SEMUA ENERGI → 3) makan roti startermu (3 roti sudah ada di inventaris) → 4) gabung partai di menu Partai. Panduan lengkap: tombol 📖 CARA MAIN di atas dashboard.</p>
    <p><b>Beli roti di mana?</b><br>Pasar Global → cari Makanan → beli → makan dari Inventaris (atau kartu MAKANAN di dashboard). Jatah roti harian 10 (Premium 25).</p>
    <p><b>Cara kerja / shift gimana?</b><br>Lamar pekerjaan dulu (Kantor Ketenagakerjaan), lalu tekan KERJAKAN SEMUA ENERGI — 100 energi = 1 shift penuh. Energi di bawah 100 tetap bisa shift (gaji + XP sebanding), tapi tugas Kronik "shift" butuh 100 energi penuh. Shift ADMIN dibayar bahan mentah (bukan Rupiah); shift perusahaan dibayar Rupiah dari uang pemilik perusahaan.</p>
    </div></details>` : ''}
  ${room === 'global' ? chatLeaderboardHtml(chatLb) : ''}
  <h2 class="chat-title">${title}${room.startsWith('war_') ? '<span class="chat-live">● LANGSUNG</span>' : ''}</h2>
  <p class="page-sub">${esc(subLabel)}</p>
  <div id="chat-missions" class="muted small" style="margin-top:6px">🎯 Misi harian: Global 0/5 · Indonesia 0/5 — denda 20 emas bila tidak selesai</div>
  <div id="chat-status" class="chat-status" hidden></div>
  <div id="chat-list" class="chat-list"></div>
  <button id="chat-new-pill" class="chat-new-pill" type="button" hidden>↓ pesan baru</button>
  <div class="chat-input">
    <input id="chat-text" aria-label="Tulis pesan chat" placeholder="${esc(subLabel)}" maxlength="500" autocomplete="off">
    <button class="btn-gold" id="btn-send">KIRIM</button>
  </div>
  <p class="muted small" style="margin-top:8px">Misi harian: 5 pesan di Obrolan Global + 5 pesan di Obrolan Indonesia (minimal 3 kata, jeda 30 detik, reset 00:00 WIB). Tidak selesai dua-duanya sampai 00:00 WIB → denda 20 emas. Chat dimulai kosong — hanya pesan pemain asli.</p>
  </div>`);
  // Misi harian wajib chat (v7.0.8): progres Global/Indonesia hari ini.
  const refreshChatMissions = () => api('/api/missions').then((m) => {
    const el = $('#chat-missions');
    if (!el) return;
    const fmt = (k) => { const x = (m.missions || []).find((y) => y.key === k); return x ? `${x.progress}/${x.target}${x.claimed ? ' ✓' : ''}` : '0/5'; };
    el.innerHTML = `🎯 Misi harian: Global ${fmt('chat_global')} · Indonesia ${fmt('chat_indonesia')} <span class="muted">— reset 00:00 WIB · ⚠️ denda 20 emas bila tidak selesai</span>`;
  }).catch(() => {});
  refreshChatMissions();
  const send = async () => {
    const input = $('#chat-text');
    const text = input.value.trim();
    if (!text) return;
    try {
      const r = await post('/api/chat/' + room, { content: text });
      input.value = ''; await renderChatRoom(room); refreshChatMissions();
      // Umpan balik misi chat (v8.0.34): pesan tidak terhitung misi → toast alasan (laporan Vincent, 5 Des 2026).
      const why = r?.roomCounted && !r.roomCounted.counted && { too_short: 'Pesan terkirim, tapi belum dihitung misi — minimal 3 kata.', too_fast: 'Pesan terkirim, tapi belum dihitung misi — tunggu 30 detik dari pesan terhitung terakhir.', duplicate: 'Pesan terkirim, tapi belum dihitung misi — jangan kirim teks yang sama dalam 1 jam.', cap: 'Pesan terkirim — misi chat room ini sudah 5/5 hari ini.' }[r.roomCounted.reason];
      if (why) toast(why);
      // Chat dulu sebelum main (v8.0.11): pesan pertama mengaktifkan akun
      // — refresh /api/me supaya banner "belum aktif" langsung hilang
      // tanpa menunggu polling 30 detik.
      if (r?.activated) { toast('Akunmu sudah aktif — selamat main!'); refreshMe(); }
    }
    catch (e) { toast(e.message); }
  };
  $('#btn-send').onclick = send;
  $('#chat-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  // Tombol "pesan baru": lompat ke bawah, sembunyikan penanda, tandai dibaca.
  const pill = $('#chat-new-pill');
  if (pill) pill.onclick = () => { const l = $('#chat-list'); if (l) l.scrollTop = l.scrollHeight; hideChatNewPill(); markChatRead(room); };
  // Pengguna scroll manual ke bawah → penanda tidak lagi diperlukan + tandai dibaca.
  const listEl = $('#chat-list');
  if (listEl) listEl.addEventListener('scroll', () => { if (chatNearBottom()) { hideChatNewPill(); markChatRead(room); } });
  chatSince = 0;
  chatRoom = room;
  const chatOk = await renderChatRoom(room);
  // Muat awal berhasil → ruangan ini sudah dibaca (lencana hilang).
  // Force: mark pembukaan ruangan tidak boleh kalah oleh throttle 10 detik
  // dari mark sebelumnya (mis. baru saja membuka ruangan yang sama).
  if (chatOk) markChatRead(room, true);
  // Polling hemat (Tahap 5 — lag): lewati polling saat tab tidak aktif.
  chatTimer = setInterval(() => { if (!document.hidden) renderChatRoom(room); }, 5000);
};

// ---------- PESAN (DM) ----------
// DM diperbarui otomatis (v8.0.76, Lane 10 — poles berkelanjutan): balasan
// lawan bicara selama ini baru muncul bila halaman dibuka ulang / pesan
// dikirim. Kini thread DM di-polling tiap 5 detik seperti ruangan chat
// (renderDmMessages, ?since=dmSince) + tombol "pesan baru" bila sedang
// membaca ke atas — pola yang sama dengan renderChatRoom. Input TIDAK
// pernah di-render ulang saat polling, jadi ketikan tidak hilang.
function dmNearBottom() {
  const el = $('#dm-list');
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight <= CHAT_NEAR_BOTTOM_PX;
}
function hideDmNewPill() {
  const pill = $('#dm-new-pill');
  if (pill) pill.hidden = true;
  dmNewCount = 0;
}
function showDmNewPill() {
  const pill = $('#dm-new-pill');
  if (!pill) return;
  pill.hidden = false;
  pill.textContent = `↓ ${dmNewCount} pesan baru`;
}
// Satu pesan DM sebagai HTML (pembatas tanggal + gelembung) — dipakai
// render awal (map atas d.messages) maupun polling (append satu-satu).
// prev = pesan sebelumnya: objek pesan (render awal) atau elemen .msg
// terakhir di DOM (polling — pembatas .msg-date di DOM dilewati karena
// prev diambil dari .msg terakhir, bukan lastElementChild). Elemen .msg
// membawa data-citizen-id/data-created-at/data-day-key supaya pengelompokan
// + pembatas tetap benar lintas polling (seperti renderChatRoom).
function dmMessageHtml(m, prev) {
  const prevFromId = !prev ? null : (prev.from_id != null ? prev.from_id : Number(prev.dataset?.citizenId));
  const prevAt = !prev ? null : (prev.created_at != null ? Number(prev.created_at) : Number(prev.dataset?.createdAt));
  const prevDay = !prev ? '' : (prev.dataset?.dayKey || (prev.created_at != null ? chatDayKey(prev.created_at) : ''));
  // Pengelompokan pesan beruntun (v5.7.5, Lane 10) — sama seperti ruangan
  // chat: pengirim sama dalam 60 detik jadi satu giliran.
  const continued = !!prev && prevFromId === m.from_id
    && (Number(m.created_at) - prevAt) <= CHAT_GROUP_WINDOW_MS;
  // Pembatas tanggal (v8.0.62, Lane 10) — sama seperti ruangan chat:
  // hari berganti → sisipkan garis + label sebelum pesan.
  const dayKey = chatDayKey(m.created_at);
  const divider = dayKey && dayKey !== prevDay ? chatDateDividerHtml(m.created_at) : '';
  return divider + `
  <div class="msg${continued ? ' msg-continued' : ''}" data-day-key="${dayKey}" data-citizen-id="${m.from_id}" data-created-at="${m.created_at}"><div class="msg-avatar">${avatarHtml(m.from_avatar, m.from_name, 48)}</div>
  <div class="msg-body"><div class="msg-head"><span class="msg-name" data-goto="#/profile/${encodeURIComponent(m.from_name)}" style="cursor:pointer" title="Lihat profil ${esc(m.from_name)}">${esc(m.from_name)}${titleTag(m.from_title)}</span><span class="msg-time">${fmtTime(m.created_at)}</span></div>
  <div class="msg-bubble"${continued ? ` title="${fmtTime(m.created_at)}"` : ''}>${highlightMentions(m.content)}</div></div></div>`;
}
// Polling DM (v8.0.76, Lane 10): ambil hanya pesan baru (?since=dmSince),
// tambahkan ke daftar tanpa me-render ulang halaman (input tetap fokus),
// lalu scroll ke bawah hanya bila sudah di dekat bawah — pola yang sama
// dengan renderChatRoom. Dijalankan tiap 5 detik oleh dmTimer; muat awal
// dilakukan inline di ROUTES.messages (lihat catatan race di sana).
async function renderDmMessages(otherId) {
  if (dmLoading) return false;
  const list = $('#dm-list');
  if (!list) return false;
  dmLoading = true;
  const isFirstLoad = !dmSince;
  const wasNearBottom = isFirstLoad || dmNearBottom();
  try {
    const data = await api('/api/dms/' + otherId + (dmSince ? '?since=' + dmSince : ''));
    if (isFirstLoad) list.innerHTML = '';
    if (!data.messages.length && isFirstLoad) {
      list.innerHTML = '<p class="muted">Belum ada pesan. Mulai percakapan!</p>';
    }
    // prev awal: .msg terakhir yang sudah ada (polling) atau null (muat
    // awal — lalu diperbarui tiap pesan yang ditambahkan, seperti
    // d.messages[i - 1] pada render awal lama).
    let prev = null;
    if (!isFirstLoad) {
      const msgs = list.querySelectorAll('.msg');
      prev = msgs.length ? msgs[msgs.length - 1] : null;
    }
    for (const m of data.messages) {
      const wrap = document.createElement('div');
      wrap.innerHTML = dmMessageHtml(m, prev);
      const added = [...wrap.children];
      for (const el of added) list.appendChild(el);
      const msgEl = added.filter((el) => el.classList.contains('msg')).pop();
      if (msgEl) prev = msgEl;
      dmSince = Math.max(dmSince, Number(m.created_at) || 0);
    }
    // Scroll: muat awal / sudah di bawah → lompat ke bawah; sedang baca ke
    // atas → tahan posisi dan tampilkan penanda pesan baru (pola chat).
    if (wasNearBottom && data.messages.length) {
      list.scrollTop = list.scrollHeight;
      hideDmNewPill();
    } else if (data.messages.length) {
      dmNewCount += data.messages.length;
      showDmNewPill();
    }
    return true;
  } catch (e) {
    // Gagal load: polling 5 detik mencoba lagi sendiri — jangan tampilkan
    // status error di tengah percakapan; muat awal yang gagal menampilkan
    // pesan jujur supaya daftar tidak terlihat kosong tanpa sebab.
    if (isFirstLoad) list.innerHTML = '<p class="muted">Gagal memuat pesan — coba buka lagi.</p>';
    return false;
  } finally {
    dmLoading = false;
  }
}
ROUTES.messages = async (otherId) => {
  if (otherId) {
    // Muat awal INLINE (fetch lalu render sekaligus, seperti sebelum
    // v8.0.76): hashchange + route() eksplisit bisa jalan DOBEL (catatan
    // race v5.7.28 di chat-dom.js) — bila muat awal lewat renderDmMessages
    // (fetch SETELAH render halaman), route kedua me-render ulang halaman
    // sementara fetch route pertama masih jalan: guard dmLoading menolak
    // render kedua, dan render pertama menempel ke daftar lama yang sudah
    // terlepas → daftar tampak kosong. Fetch-dulu-render-kemudian kebal
    // terhadap race itu (tiap route membawa datanya sendiri); polling
    // (renderDmMessages) hanya menambahkan pesan baru ke daftar yang ada.
    const convs = await api('/api/dms');
    const other = convs.conversations.find((c) => c.other_id === Number(otherId));
    const d = await api('/api/dms/' + otherId);
    $('#page').innerHTML = page('PESAN — ' + esc(other?.other_name || '').toUpperCase(), '', `
    <div class="chat-column">
    <div id="dm-list" class="chat-list dm-list">
      ${d.messages.length ? d.messages.map((m, i) => dmMessageHtml(m, d.messages[i - 1])).join('')
        : '<p class="muted">Belum ada pesan. Mulai percakapan!</p>'}
    </div>
    <button id="dm-new-pill" class="chat-new-pill" type="button" hidden>↓ pesan baru</button>
    <div class="chat-input"><input id="dm-text" placeholder="Tulis pesan..." maxlength="500"><button class="btn-gold" id="btn-dm-send">KIRIM</button></div>
    <button class="btn-ghost btn-sm" data-goto="#/messages" style="margin-top:10px">← Semua Percakapan</button>
    </div>`);
    dmSince = d.messages.length ? Math.max(...d.messages.map((m) => Number(m.created_at) || 0)) : 0;
    // Tombol "pesan baru": lompat ke bawah + sembunyikan penanda.
    const pill = $('#dm-new-pill');
    if (pill) pill.onclick = () => { const l = $('#dm-list'); if (l) l.scrollTop = l.scrollHeight; hideDmNewPill(); };
    // Pengguna scroll manual ke bawah → penanda tidak lagi diperlukan.
    const dmList = $('#dm-list');
    if (dmList) dmList.addEventListener('scroll', () => { if (dmNearBottom()) hideDmNewPill(); });
    // Bug DM (tiket LIO #47): pesan menumpuk di atas karena daftar tidak
    // pernah di-scroll ke bawah saat dibuka. Turunkan ke pesan terbaru —
    // pengiriman pesan baru me-render ulang lewat route(), jadi ikut tercakup.
    if (dmList) dmList.scrollTop = dmList.scrollHeight;
    // Polling hemat (pola chat): lewati polling saat tab tidak aktif.
    // route() membersihkan timer ini saat pindah halaman.
    dmTimer = setInterval(() => { if (!document.hidden) renderDmMessages(otherId); }, 5000);
    const send = async () => {
      const v = $('#dm-text').value.trim();
      if (!v) return;
      try { await post('/api/dms/' + otherId, { content: v }); route(); }
      catch (e) { toast(e.message); }
    };
    $('#btn-dm-send').onclick = send;
    $('#dm-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    return;
  }
  const d = await api('/api/dms');
  $('#page').innerHTML = page('PESAN', 'Percakapan pribadi dengan warga lain.', `
  <div class="panel"><h3>✉️ PERCAKAPAN</h3>
    ${d.conversations.length ? d.conversations.map((c) => `
      <div class="kv" style="cursor:pointer" data-goto="#/messages/${c.other_id}">
        <span class="k"><b>${esc(c.other_name)}</b>${titleTag(c.other_title)}${c.unread ? ` <span class="badge" style="position:static">${c.unread}</span>` : ''}<br><small class="muted">${esc(c.last)}</small></span>
        <span class="v small muted">${ago(c.at)}</span></div>`).join('')
      : emptyState('✉️', 'Belum ada percakapan', 'Kirim pesan ke warga lain dari halaman profil mereka.')}
  </div>`);
};

// ---------- ORGANISASI ----------
ROUTES.orgs = async () => {
  const data = await api('/api/orgs');
  $('#page').innerHTML = page('ORGANISASI', 'Aliansi antar negara dan warga — keamanan atau kerja sama.', `
  <div class="tabs">
    <button class="tab active">SEMUA <span class="chip">${data.organizations.length}</span></button>
    <button class="tab" data-filter="Keamanan">🛡️ KEAMANAN</button>
    <button class="tab" data-filter="Kerja Sama">🤝 KERJA SAMA</button>
  </div>
  <div class="panel"><h3>➕ DIRIKAN ORGANISASI — 100 emas</h3>
    <div class="row">
      <input id="org-name" placeholder="Nama organisasi">
      <input id="org-tag" placeholder="Singkatan (2–6 huruf)" style="max-width:160px">
      <select id="org-type" style="max-width:160px"><option>Kerja Sama</option><option>Keamanan</option></select>
      <button class="btn-gold" id="btn-org">DIRIKAN</button>
    </div>
  </div>
  <div class="panel"><h3>🤝 PAKTA ANTAR ORGANISASI</h3>
    <p class="muted small">Perjanjian Dagang: pajak penghasilan antar anggota kedua organisasi dipotong 50%. Pakta Pertahanan: anggota kedua organisasi +10% kerusakan perang. Pakta harus disetujui ketua kedua organisasi dan bisa dibubarkan kapan saja.</p>
    ${data.pacts?.length ? data.pacts.map((p) => {
      const label = p.kind === 'trade' ? 'Perjanjian Dagang' : 'Pakta Pertahanan';
      const amLeader = p.org_a_leader_id === ME.citizen.id || p.org_b_leader_id === ME.citizen.id;
      return `<div class="card"><h4>${label}</h4>
      <p class="muted small">${esc(p.org_a_name)} ↔ ${esc(p.org_b_name)} · ${p.status === 'active' ? 'AKTIF' : 'menunggu persetujuan'}</p>
      ${p.status === 'pending' && amLeader ? `<div class="row"><button class="btn-gold btn-sm" data-pact-accept="${p.id}">SETUJUI</button><button class="btn-danger btn-sm" data-pact-reject="${p.id}">TOLAK</button></div>` : ''}
      ${p.status === 'active' && amLeader ? `<button class="btn-ghost btn-sm" data-pact-dissolve="${p.id}">Bubarkan Pakta</button>` : ''}
      </div>`;
    }).join('') : '<p class="muted">Belum ada pakta.</p>'}
    ${(() => {
      const myLedOrg = data.organizations.find((o) => o.id === data.myOrgId && o.leader_name === ME.citizen.username);
      const canPropose = myLedOrg || data.myMinisterRole === 'foreign';
      if (!canPropose) return '<p class="muted small">Hanya ketua organisasi atau Menteri Luar Negeri yang bisa mengusulkan pakta.</p>';
      const fromOrg = myLedOrg || data.organizations[0];
      if (!fromOrg) return '<p class="muted small">Belum ada organisasi.</p>';
      const targets = data.organizations.filter((o) => o.id !== fromOrg.id);
      if (!targets.length) return '<p class="muted small">Butuh minimal dua organisasi untuk berpakta.</p>';
      return `<div class="card" style="margin-top:10px"><h4>USULKAN PAKTA — dari ${esc(fromOrg.name)}</h4>
      <label>ORGANISASI TUJUAN<select id="pact-target">${targets.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select></label>
      <label>JENIS PAKTA<select id="pact-kind"><option value="trade">Perjanjian Dagang (pajak antar anggota −50%)</option><option value="defense">Pakta Pertahanan (+10% kerusakan perang)</option></select></label>
      <button class="btn-gold" id="btn-pact" data-from="${fromOrg.id}">USULKAN PAKTA</button></div>`;
    })()}
  </div>
  <div class="panel" id="org-list"><h3>🏛️ SEMUA ORGANISASI</h3>
    ${data.organizations.length ? data.organizations.map((o) => `
      <div class="card"><h4>${esc(o.name)} <span class="chip">${esc(o.tag)}</span></h4>
      <p class="muted small">${o.type === 'Keamanan' ? '🛡️ KEAMANAN' : '🤝 KERJA SAMA'} · Demokratis · 👥 ${o.members} anggota · 👑 ${esc(o.leader_name)}</p>
      ${data.myOrgId === o.id ? '<span class="chip teal">✓ Anggotamu</span> <button class="btn-ghost btn-sm" data-org-leave="' + o.id + '">Keluar</button>'
        : data.myOrgId ? '<span class="muted small">Kamu sudah di organisasi lain.</span>'
        : `<button class="btn-gold btn-sm" data-org-join="${o.id}">GABUNG</button>`}
      </div>`).join('') : emptyState('🤝', 'Belum ada organisasi', 'Dunia masih baru. Dirikan organisasi pertama!')}
  </div>`);
  $('#btn-org').onclick = async () => {
    try { await post('/api/orgs', { name: $('#org-name').value.trim(), tag: $('#org-tag').value.trim().toUpperCase(), type: $('#org-type').value }); toast('Organisasi didirikan!'); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
  $$('[data-org-join]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/orgs/${b.dataset.orgJoin}/join`); toast('Kamu bergabung dengan organisasi.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-org-leave]').forEach((b) => b.onclick = async () => {
    // Tahap 3: keluar organisasi itu destruktif — minta konfirmasi dulu.
    if (!confirm('Keluar dari organisasi ini?')) return;
    try { await post(`/api/orgs/${b.dataset.orgLeave}/leave`); toast('Kamu keluar dari organisasi.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-pact-accept]').forEach((b) => b.onclick = async () => {
    try { await post(`/api/orgs/pacts/${b.dataset.pactAccept}/accept`, {}); toast('Pakta disetujui — kini aktif!'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-pact-reject]').forEach((b) => b.onclick = async () => {
    if (!confirm('Tolak usulan pakta ini?')) return;
    try { await post(`/api/orgs/pacts/${b.dataset.pactReject}/reject`, {}); toast('Usulan pakta ditolak.'); route(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-pact-dissolve]').forEach((b) => b.onclick = async () => {
    if (!confirm('Bubarkan pakta ini? Bonusnya langsung hilang untuk kedua organisasi.')) return;
    try { await post(`/api/orgs/pacts/${b.dataset.pactDissolve}/dissolve`, {}); toast('Pakta dibubarkan.'); route(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-pact')?.addEventListener('click', async () => {
    try {
      const from = Number($('#btn-pact').dataset.from);
      await post(`/api/orgs/${from}/pact`, { target_org_id: Number($('#pact-target').value), kind: $('#pact-kind').value });
      toast('Usulan pakta dikirim ke ketua organisasi tujuan.'); route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-filter]').forEach((b) => b.onclick = () => {
    $$('#org-list .card').forEach((card) => {
      card.style.display = card.textContent.includes(b.dataset.filter === 'Keamanan' ? 'KEAMANAN' : 'KERJA SAMA') ? '' : 'none';
    });
    $$('[data-filter]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
  });
};

// ---------- TOKO ----------
ROUTES.shop = async () => {
  const s = await api('/api/shop');
  // Pesan WhatsApp menyertakan nama warga + ID publik pemain yang login,
  // supaya admin tahu siapa yang harus diberi paketnya. Bila data pemain
  // entah bagaimana tidak tersedia, pesan tetap terkirim tanpa nama.
  const who = (ME?.user?.username && ME?.user?.publicId)
    ? `. Nama warga: ${ME.user.username} (ID: ${ME.user.publicId})`
    : '';
  const wa = (label) => s.waUrl + '?text=' + encodeURIComponent('Halo, saya mau top-up Parlementer: ' + label + who);
  $('#page').innerHTML = page('TOKO PERBENDAHARAAN', 'Top-up diproses manual via WhatsApp. Semua paket bisa dihadiahkan.', `
  ${s.packages.map((p) => `
  <div class="panel" style="overflow:hidden">
    ${p.best ? '<div class="shop-banner">★ PALING DIMINATI</div>' : ''}
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div style="min-width:0"><h3 style="font-size:24px">${esc(p.name)}</h3><p class="muted" style="font-style:italic">${esc(p.tagline)}</p></div>
      <span class="chip teal">${esc(p.save)}</span>
    </div>
    <div class="kv"><span class="k">💎 Premium ${p.premiumMonths} bulan</span></div>
    <div class="kv"><span class="k">🪙 ${fmt(p.gold)} emas</span></div>
    <p class="price-big">${fmtIDR(p.price)}</p>
    <p><span class="was-price">${fmtIDR(p.was)}</span> <span class="teal-text">hemat ${fmtIDR(p.was - p.price)}</span></p>
    <div class="row"><a class="btn-gold" style="flex:1;text-align:center;text-decoration:none" href="${wa(p.name + ' ' + fmtIDR(p.price))}" target="_blank" rel="noopener">🎁 &nbsp; AMBIL PAKETNYA</a></div>
  </div>`).join('')}
  ${(s.boosts || []).length ? `
  <div class="panel" style="border-color:#7c2d12">
    <h3 style="color:#fb923c">⚡ BOOST LEVEL &amp; XP — MENTOK LEVEL ${s.boostMaxLevel || 10}</h3>
    <p class="muted small">Naik level / XP instan — dipenuhi admin setelah pembayaran via WhatsApp terverifikasi, seperti paket lainnya. <b>Boost tidak bisa menaikkan pemain di atas Level ${s.boostMaxLevel || 10}</b>: efek yang melewati ambang dipotong tepat di Level ${s.boostMaxLevel || 10}, dan pemain yang sudah Level ${s.boostMaxLevel || 10} tidak bisa membeli boost lagi.</p>
    ${(s.boosts || []).map((b) => `
      <div class="card"><div class="panel-head"><h4>${esc(b.name)}</h4><span class="price-big" style="font-size:28px">${fmtIDR(b.price)}</span></div>
      <p class="muted" style="font-style:italic">${esc(b.tagline)}</p>
      <div class="kv"><span class="k">${b.kind === 'boost-xp' ? '⚡ Efek' : '🎯 Efek'}</span><span class="v"><b>${b.kind === 'boost-xp' ? '+' + fmt(b.xp) + ' XP langsung' : 'Naik ' + b.levels + ' level seketika'}</b></span></div>
      ${b.once ? '<div class="kv"><span class="k">🔒 Batas</span><span class="v">Sekali beli per akun</span></div>' : ''}
      <a class="btn-gold" style="display:block;text-align:center;text-decoration:none" href="${wa(b.name + ' ' + fmtIDR(b.price))}" target="_blank" rel="noopener">⚡ &nbsp; AMBIL BOOST</a></div>`).join('')}
  </div>` : ''}
  ${(s.goldPacks || []).length ? `
  <div class="panel" style="border-color:#8a6d1b">
    <h3 style="color:#ffd866">🪙 PAKET EMAS — TANPA PREMIUM</h3>
    <p class="muted small">Emas saja, tanpa Premium — untuk yang Premium-nya masih panjang tapi butuh emas. Dipenuhi admin setelah pembayaran via WhatsApp terverifikasi.</p>
    ${(s.goldPacks || []).map((g) => `
      <div class="card"><div class="panel-head"><h4>${esc(g.name)}</h4><span class="price-big" style="font-size:28px">${fmtIDR(g.price)}</span></div>
      <p class="muted" style="font-style:italic">${esc(g.tagline)}</p>
      <div class="kv"><span class="k">🪙 Efek</span><span class="v"><b>${fmt(g.gold)} emas</b></span></div>
      <a class="btn-gold" style="display:block;text-align:center;text-decoration:none" href="${wa(g.name + ' ' + fmtIDR(g.price))}" target="_blank" rel="noopener">🪙 &nbsp; AMBIL EMAS</a></div>`).join('')}
  </div>` : ''}
  <div class="panel" style="border-color:#3b2f6b">
    <h3 style="color:#c4b5fd">💎 AULA PARA PATRON — PREMIUM</h3>
    <p>${esc(s.perks)} Setiap paket ditambahkan ke sisa waktumu.</p>
    ${s.premium.map((p) => `
      <div class="card"><div class="panel-head"><h4>${p.months} BULAN</h4><span class="price-big" style="font-size:28px">${fmtIDR(p.price)}</span></div>
      <p class="muted small">${fmtIDR(p.perMonth)}/bulan</p>
      <a class="btn-gold" style="display:block;text-align:center;text-decoration:none" href="${wa('Premium ' + p.months + ' bulan ' + fmtIDR(p.price))}" target="_blank" rel="noopener">AMBIL PREMIUM</a></div>`).join('')}
  </div>
  <div class="panel" style="border-color:#8a6d1b">
    <h3 style="color:#ffd866">🪙 BELI PREMIUM PAKAI EMAS</h3>
    <p class="muted small">Harga flat <b>100 emas/hari</b>, tanpa diskon. Minimal 1 hari, total Premium maksimal 365 hari. Dibayar langsung dari emasmu — tanpa WhatsApp.</p>
    <div class="kv"><span class="k">Emasmu sekarang</span><span class="v gold-text"><b>${fmt(ME?.citizen?.gold || 0)} emas</b></span></div>
    <div class="kv"><span class="k">Premium-mu</span><span class="v">${ME?.citizen?.isPremium ? 'Aktif sampai ' + fmtDate(ME.citizen.premium_until) : 'Tidak aktif'}</span></div>
    <div class="row"><label class="small muted" style="flex:1">JUMLAH HARI
      <input id="prem-gold-days" type="number" min="1" max="365" value="30" style="width:100%"></label></div>
    <p class="muted small" id="prem-gold-total"></p>
    <div class="row"><button class="btn-gold" id="btn-buy-premium-gold" type="button" style="flex:1">🪙 BELI PREMIUM</button></div>
    <p class="muted small" id="prem-gold-note"></p>
  </div>`);
  // Beli Premium pakai emas (v6.0.10): total harga hidup mengikuti input.
  const daysInput = $('#prem-gold-days');
  const totalEl = $('#prem-gold-total');
  const buyBtn = $('#btn-buy-premium-gold');
  const noteEl = $('#prem-gold-note');
  const updGoldTotal = () => {
    const d = Math.floor(Number(daysInput?.value) || 0);
    if (totalEl) totalEl.textContent = d > 0 ? `Total: ${fmt(d * 100)} emas untuk ${fmt(d)} hari Premium.` : 'Masukkan jumlah hari (minimal 1).';
  };
  if (daysInput) daysInput.addEventListener('input', updGoldTotal);
  updGoldTotal();
  if (buyBtn) buyBtn.onclick = async () => {
    const d = Math.floor(Number(daysInput?.value) || 0);
    if (!Number.isSafeInteger(d) || d < 1) { toast('Jumlah hari harus minimal 1.'); return; }
    const cost = d * 100;
    if (!confirm(`Beli Premium ${d} hari seharga ${fmt(cost)} emas? Emas langsung terpotong dan Premium diperpanjang.`)) return;
    buyBtn.disabled = true;
    try {
      const r = await post('/api/shop/premium-gold', { days: d });
      toast(`Premium diperpanjang ${fmt(r.days)} hari — sampai ${fmtDate(r.premium_until)}!`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); buyBtn.disabled = false; }
  };
};

// ---------- DONASI (v6.0.30) ----------
// Halaman statis — tanpa endpoint baru, tanpa perubahan data pemain.
// Donasi lewat QRIS GoPay Merchant milik pemilik (GOLD PARLAMENTUM),
// berapapun tanpa batas minimum; bukti dikirim manual via WhatsApp
// admin (pola yang sama dengan Toko). Donasi murni dukungan — TIDAK
// memberi emas, Premium, atau item apa pun.
ROUTES.donasi = async () => {
  // Pesan WhatsApp menyertakan nama warga + ID publik pemain yang login,
  // supaya admin tahu siapa yang berdonasi (pola yang sama dengan Toko).
  const who = (ME?.user?.username && ME?.user?.publicId)
    ? `. Nama warga: ${ME.user.username} (ID: ${ME.user.publicId})`
    : '';
  const wa = 'https://wa.me/6285220743283?text=' + encodeURIComponent('Halo, saya mau donasi untuk Parlementer' + who);
  $('#page').innerHTML = page('💝 DONASI', 'Dukung pengembangan Parlementer — berapapun, tanpa batas minimum.', `
  <div class="panel" style="text-align:center">
    <h3>💝 DUKUNG PARLEMENTER</h3>
    <p class="muted small">Parlementer dikembangkan mandiri oleh pembuatnya. Donasimu — <b>berapapun</b>, <b>tanpa batas minimum</b> — langsung membantu biaya server dan pengembangan game.</p>
    <img src="/qris-donasi.jpg" alt="QRIS donasi Parlementer" style="max-width:360px;width:100%;height:auto;border-radius:12px">
    <p style="margin-top:10px"><b>GOLD PARLAMENTUM</b><br><span class="muted small">NMID: ID1026623127978 · Kode: A01</span></p>
  </div>
  <div class="panel">
    <h3>📱 CARA DONASI</h3>
    <p class="muted small">1) Scan QRIS di atas dengan aplikasi e-wallet atau m-banking apa pun (GoPay, BCA, Mandiri, BNI, BRI, dan bank lainnya).<br>2) Masukkan nominal <b>berapapun</b> — tidak ada batas minimum.<br>3) Kirim bukti transfer via WhatsApp ke admin dengan menyertakan <b>nama + ID pemain</b> kamu.</p>
    <div class="row"><a class="btn-gold" id="btn-donasi-wa" style="flex:1;text-align:center;text-decoration:none" href="${wa}" target="_blank" rel="noopener">💬 KIRIM BUKTI VIA WHATSAPP</a></div>
  </div>
  <div class="panel">
    <h3>⚠️ PENTING — DONASI BUKAN PEMBELIAN</h3>
    <p class="muted small">Donasi murni dukungan untuk pengembangan game — <b>donasi TIDAK memberi emas, Premium, atau item apa pun</b> secara otomatis. Kalau kamu mau emas atau Premium, belilah paket di <a href="#/shop">Toko</a>. Terima kasih atas dukunganmu! 💕</p>
    <div class="row"><a class="btn-ghost" href="#/pendapatan-iklan" style="flex:1;text-align:center;text-decoration:none">💰 Lihat Pendapatan Iklan Website</a><a class="btn-ghost" href="#/peringkat" style="flex:1;text-align:center;text-decoration:none">🏆 Leaderboard Donasi &amp; Top Up</a></div>
  </div>`);
};

// ---------- PENDAPATAN WEBSITE DARI IKLAN (v6.0.34, transparansi donasi) ----------
// Total pendapatan iklan website (angka diatur manual admin — bukan dari
// provider iklan) + keterangan 30% didonasikan. Publik tanpa login.
ROUTES['pendapatan-iklan'] = async () => {
  let data = null;
  try { data = await api('/api/ad-revenue'); } catch { /* tampilkan keadaan kosong yang jujur */ }
  const total = data?.total_rp ?? 0;
  const donated = data?.donated_rp ?? Math.floor(total * 30 / 100);
  $('#page').innerHTML = page('💰 PENDAPATAN IKLAN', 'Transparansi: dari mana game ini mendapat pemasukan iklan.', `
  <div class="panel" style="text-align:center">
    <h3>💰 PENDAPATAN WEBSITE DARI IKLAN</h3>
    <p class="muted small">Total pendapatan iklan website Parlementer sejauh ini (angka diisi manual oleh admin dari laporan provider iklan).</p>
    <div class="stat-num gold" style="font-size:32px">${fmtIDR(total)}</div>
    <p style="margin-top:10px">💝 <b>30% dari pendapatan ini didonasikan</b> — ${fmtIDR(donated)}</p>
    <p class="muted small">30% adalah kebijakan pemilik dan tidak bisa diubah. ${data?.updated_at ? `Terakhir diperbarui ${fmtDate(data.updated_at)}.` : 'Belum pernah diisi admin.'}</p>
  </div>
  <div class="panel">
    <h3>💝 DONASI</h3>
    <p class="muted small">Mau ikut mendukung langsung? Donasi berapapun via QRIS di halaman Donasi — tanpa batas minimum.</p>
    <div class="row"><a class="btn-gold" href="#/donasi" style="flex:1;text-align:center;text-decoration:none">💝 Donasi Sekarang</a><a class="btn-ghost" href="#/peringkat" style="flex:1;text-align:center;text-decoration:none">🏆 Leaderboard Donasi &amp; Top Up</a></div>
  </div>`);
};

// ---------- LEADERBOARD DONASI & TOP UP (v6.0.34, transparansi donasi) ----------
// Papan peringkat diisi manual oleh admin; publik tanpa login; 20 teratas
// per jenis, urut jumlah DESC lalu tanggal ASC.
ROUTES.peringkat = async () => {
  let data = null;
  try { data = await api('/api/leaderboards'); } catch { /* tampilkan keadaan kosong yang jujur */ }
  const table = (title, icon, rows) => `
  <div class="panel"><h3>${icon} ${title}</h3>
    ${rows?.length ? rows.map((r, i) => `
      <div class="kv"><span class="k"><b>#${i + 1} ${esc(r.name)}</b> <small class="muted">${fmtDate(r.created_at)}${r.note ? ` · ${esc(r.note)}` : ''}</small></span>
      <span class="v gold-text"><b>${fmtIDR(r.amount_rp)}</b></span></div>`).join('') : '<p class="muted">Belum ada data — admin akan mengisinya.</p>'}
  </div>`;
  $('#page').innerHTML = page('🏆 PERINGKAT', 'Donatur dan top-up terbesar — diisi manual oleh admin.', `
  ${table('LEADERBOARD DONASI', '🏆', data?.donasi)}
  ${table('LEADERBOARD TOP UP', '💎', data?.topup)}
  <div class="panel"><p class="muted small">Donasi dan top-up masuk manual via QRIS/WhatsApp, lalu dicatat admin di papan ini. Nama yang tampil adalah nama yang ditulis admin saat mencatat.</p>
  <div class="row"><a class="btn-gold" href="#/donasi" style="flex:1;text-align:center;text-decoration:none">💝 Donasi Sekarang</a><a class="btn-ghost" href="#/pendapatan-iklan" style="flex:1;text-align:center;text-decoration:none">💰 Pendapatan Iklan Website</a></div></div>`);
};

// ---------- KONVERSI GOOGLE ADS (v5.3.0) ----------
// 'Pendaftaran' — cuplikan event PERSIS dari Google (action dibuat pemilik
// 28 Nov 14:36 WIB, web Google Ads, manual + page load, hitung "Satu",
// nilai sama per konversi, atribusi berbasis data). Fire TEPAT SATU KALI
// saat registrasi baru berhasil; login biasa TIDAK memanggil ini. Label
// send_to JANGAN diubah-ubah. Guard: jangan crash bila pustaka Google
// diblokir (ad-block / offline) — gtag tidak ada = lewati diam-diam.
function firePendaftaranConversion() {
  try {
    if (typeof window.gtag === 'function') {
      window.gtag('event', 'conversion', {
        'send_to': 'AW-18546219743/qsZPCIw7.8AdEN-1w4tF',
        'value': 1.0,
        'currency': 'IDR',
      });
    }
  } catch (e) { /* abaikan — konversi opsional, game tetap jalan */ }
}
// Event konversi game (tanpa send_to — action-nya belum dibuat pemilik di
// aplikasi Google Ads): 'mulai_bermain' saat shift pertama selesai. Guard
// sama seperti di atas. TIDAK ada send_to di sini: action "Mulai Bermain"
// belum dibuat pemilik (dibuat dengan nama event yang sama, baru dipetakan
// ke campaign).
function fireConversionEvent(name) {
  try { if (typeof window.gtag === 'function') window.gtag('event', name); } catch (e) { /* abaikan — konversi opsional, game tetap jalan */ }
}

// ---------- TAG IKLAN MONETAG DI IFRAME (anti-bocor, 29 Nov 2026) ----------
// Tag Monetag TIDAK statis di <head> lagi (dulu statis di index.html) dan
// TIDAK lagi disuntik ke dokumen utama (dulu maybeLoadMonetag, v6.0.10):
// pemain Premium sisa > 7 hari bebas iklan — tag tidak boleh dimuat
// untuk mereka. Penjaga localhost LAMA dihapus: tag tidak lagi dieksekusi
// di dokumen utama (jsdom aman karena server mode tes menyajikan stub
// bingkai TANPA tag — lihat src/app.js), jadi tidak ada lagi yang perlu
// dijaga dari hostname.
// KOREKSI PEMILIK 29 Nov 2026 ("oi iklan jangan dihapus, hapus cuma
// dibagian selain menu iklan"): iklan TETAP ADA di menu Iklan (#/ads),
// dan HANYA di sana. Masalah lama: tag yang disuntik ke dokumen utama
// tidak bisa "di-unload" dari memori — game ini SPA (tidak ada reload
// halaman), jadi skrip yang sudah dieksekusi tetap hidup dan bisa
// menampilkan iklan di route lain (bocor). Perbaikan: tag dimuat di
// dalam <iframe> same-origin (/ads-frame.html) yang hidup HANYA di
// dalam #ad-banner-slot di #/ads. Saat pemain pindah route, #page
// diganti isinya → iframe ikut mati → SELURUH konteks JS tag (global,
// timer, observer) mati bersamanya. Itu teardown PENUH, bukan sekadar
// mencabut elemen. HANYA In-Page Push zona 12375708 yang tersisa;
// Push/Onclick/MultiTag DIHAPUS dari kode sejak 29 Nov 2026.
// Meta verifikasi Monetag tetap statis di <head> index.html.
// CSP (src/app.js) harus mengizinkan host Monetag di script-src +
// connect-src, dan mengizinkan frame same-origin untuk /ads-frame.html.
let monetagFrame = null;
function maybeLoadMonetag() {
  if (monetagFrame?.isConnected) return;
  if (ME && ME.adsFree) return;
  // Iklan HANYA di banner #/ads: jangan muat tag di halaman lain.
  let slug = 'dashboard';
  try { slug = (location.hash || '').replace(/^#\/?/, '').split('/')[0] || 'dashboard'; } catch { slug = 'dashboard'; }
  if (slug !== 'ads') return;
  const slot = document.getElementById('ad-banner-slot');
  if (!slot) return;
  const f = document.createElement('iframe');
  f.id = 'ad-monetag-frame';
  f.title = 'Iklan';
  f.src = '/ads-frame.html';
  f.setAttribute('style', 'width:100%;height:320px;border:0;display:block;');
  slot.appendChild(f);
  monetagFrame = f;
}

// Cabut tag In-Page Push saat pemain meninggalkan #/ads. Iframe yang
// dihapus = konteks JS tag mati total (global, timer, MutationObserver
// ikut hilang) — iklan tidak pernah bisa muncul di route lain.
// Dipanggil route() untuk setiap slug selain 'ads'. Sabuk pengaman:
// bila ada sisa penanda Monetag di dokumen utama (seharusnya tidak ada
// lagi sejak tag pindah ke iframe), cabut juga.
function unloadMonetagInPage() {
  if (monetagFrame) {
    try { monetagFrame.remove(); } catch { /* abaikan */ }
    monetagFrame = null;
  }
  try {
    document.querySelectorAll(MONETAG_MARKER_SELECTOR).forEach((n) => {
      if (!isGameOwnUi(n)) n.remove();
    });
    [...(document.body?.children || [])].forEach((n) => {
      if (looksLikeInPagePushCard(n, document)) n.remove();
    });
  } catch { /* abaikan */ }
}

// ---------- IKLAN BERHADIAH (AdinPlay, v4.4.0) ----------
// Library aiptag dimuat dinamis HANYA bila property ID terisi — dengan ID
// kosong tidak ada skrip pihak ketiga yang dimuat sama sekali, dan menu
// menampilkan "segera hadir" tanpa iklan atau hadiah palsu. Callback
// AIP_REWARDEDGRANTED = iklan selesai → hadiah diminta ke server dengan
// token tontonan; callback itu sendiri TIDAK memberi hadiah (server yang
// memvalidasi token satu kali pakai).
let adinplayLoad = null;
function loadAdinPlay(propertyId) {
  if (adinplayLoad) return adinplayLoad;
  adinplayLoad = new Promise((resolve) => {
    window.aiptag = window.aiptag || {};
    window.aiptag.cmd = window.aiptag.cmd || [];
    window.aiptag.cmd.display = window.aiptag.cmd.display || [];
    window.aiptag.cmd.player = window.aiptag.cmd.player || [];
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://api.adinplay.com/libs/aiptag/pub/' + encodeURIComponent(propertyId) + '/tag.min.js';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return adinplayLoad;
}

async function watchRewardedAd(ads) {
  const btn = $('#btn-watch-ad');
  const status = $('#ad-status');
  if (btn) btn.disabled = true;
  if (status) status.textContent = 'Meminta token tontonan…';
  let start;
  try { start = await post('/api/ads/start'); }
  catch (e) { toast(e.message); if (btn) btn.disabled = false; if (status) status.textContent = ''; return; }
  if (status) status.textContent = 'Memuat pemutar iklan…';
  const ok = await loadAdinPlay(ads.propertyId);
  if (!ok) {
    toast('Pemutar iklan gagal dimuat. Periksa koneksimu lalu coba lagi.');
    if (btn) btn.disabled = false; if (status) status.textContent = '';
    return;
  }
  if (status) status.textContent = 'Iklan diputar — tonton sampai selesai untuk mendapat hadiah.';
  // Player dibuat sekali per pemuatan halaman; pemutaran berikutnya memakai
  // player yang sama (token baru tetap diminta tiap kali menonton).
  window.aiptag.cmd.player.push(function() {
    if (!window.aiptag.adplayer) {
      window.aiptag.adplayer = new window.aipPlayer({
        AD_WIDTH: 960,
        AD_HEIGHT: 540,
        AD_DISPLAY: 'center',
        PREROLL_ELEM: function() { return document.getElementById('ad-player-slot'); },
        AIP_REWARDEDGRANTED: async function() {
          try {
            const r = await post('/api/ads/reward', { token: start.token });
            toast(`Hadiah diterima: +${r.reward.gold} emas!`);
            await refreshMe(); route();
          } catch (e) { toast(e.message); if (btn) btn.disabled = false; }
        },
        AIP_REWARDEDNOTGRANTED: function() {
          toast('Iklan tidak selesai ditonton — tidak ada hadiah.');
          if (btn) btn.disabled = false;
          if (status) status.textContent = '';
        },
      });
    }
    // startRewardedAd memakai placement berhadiah default milik properti
    // ini (diatur di dashboard AdinPlay) — tanpa argumen.
    window.aiptag.adplayer.startRewardedAd();
  });
}

// ---------- BANNER IKLAN ADSENSE BERHADIAH (v5.3.0) ----------
// Slot banner AdSense: <ins class="adsbygoogle" data-ad-client="ca-pub-..."
// data-ad-slot="..."> — slot ID dari /api/me (env ADSENSE_BANNER_SLOT),
// client ID dibaca dari tag <script> adsbygoogle yang sudah ada di
// <head> (satu sumber kebenaran — jangan hardcode di sini).
// Hadiah HANYA untuk MELIHAT banner: klaim aktif bila banner TERISI iklan
// (data-ad-status="filled") DAN sudah terlihat 10 detik. Banner kosong
// (situs belum disetujui Google) = tidak ada token, tidak ada hadiah.
// Klik iklan TIDAK PERNAH dilacak atau diberi hadiah.
function adsenseClientId() {
  const s = document.querySelector('script[src*="adsbygoogle.js?client="]');
  if (!s) return '';
  try { return new URL(s.src).searchParams.get('client') || ''; } catch { return ''; }
}

async function viewBannerAd(banner) {
  const status = $('#banner-status');
  const btn = $('#btn-claim-banner');
  const slot = document.querySelector('#ad-banner-slot ins.adsbygoogle');
  if (!slot) return;
  if (status) status.textContent = 'Memuat banner iklan…';
  // Minta AdSense mengisi slot (pustaka sudah dimuat dari <head>, v5.2.0).
  try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* pustaka gagal dimuat — poll tetap jalan, lalu tampil pesan belum ada iklan */ }
  // Poll status pengisian: 'filled' = ada iklan, 'unfilled' = kosong.
  const t0 = Date.now();
  let filled = false;
  while (Date.now() - t0 < 20000) {
    const st = slot.getAttribute('data-ad-status');
    if (st === 'filled') { filled = true; break; }
    if (st === 'unfilled') break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!filled) {
    if (status) status.textContent = 'Banner belum menampilkan iklan — situs masih menunggu persetujuan Google AdSense. Coba lagi nanti.';
    return;
  }
  // Banner terisi: minta token, lalu hitung mundur 10 detik terlihat.
  let start;
  try { start = await post('/api/ads/banner/start'); }
  catch (e) { toast(e.message); if (status) status.textContent = ''; return; }
  const viewMs = start.viewMs || banner.viewMs || 10000;
  let left = Math.ceil(viewMs / 1000);
  if (status) status.textContent = `Banner terlihat — hadiah bisa diklaim dalam ${left} detik…`;
  const timer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(timer);
      if (status) status.textContent = `Banner sudah terlihat 10 detik — klaim +${banner.rewardGold} emas!`;
      if (btn) btn.disabled = false;
    } else if (status) status.textContent = `Banner terlihat — hadiah bisa diklaim dalam ${left} detik…`;
  }, 1000);
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    try {
      const r = await post('/api/ads/banner/reward', { token: start.token });
      toast(`Hadiah banner diterima: +${r.reward.gold} emas!`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); if (status) status.textContent = ''; btn.disabled = false; }
  };
}

// ---------- BANNER IKLAN MONETAG IN-PAGE PUSH BERHADIAH (v6.0.7; iframe anti-bocor 29 Nov 2026) ----------
// Zona In-Page Push (ID 12375708) — tag-nya dimuat HANYA di dalam iframe
// #ad-monetag-frame (/ads-frame.html) saat halaman #/ads dibuka
// (maybeLoadMonetag, dipanggil ROUTES.ads); iframe mati saat pemain
// pindah halaman (unloadMonetagInPage) sehingga tag tidak pernah bisa
// bocor ke route lain. Kode ini MENDETEKSI elemen iklan In-Page Push
// yang tampil DI DALAM dokumen iframe, lalu menjalankan alur hadiah
// yang SAMA dengan AdSense (token → terlihat 10 detik → klaim +15 emas,
// tanpa batas harian).
// Kenapa deteksi, bukan slot: In-Page Push dirender tag Monetag sebagai
// kartu notifikasi mengambang (position:fixed, pojok viewport) — di dalam
// iframe, "viewport"-nya adalah kotak iframe itu sendiri, jadi iklan
// tampil di dalam #ad-banner-slot. Hadiah TIDAK PERNAH diberikan bila
// tidak ada iklan yang benar-benar tampil: timer 10 detik hanya jalan
// selama elemen iklan terlihat, dan berhenti + mengulang bila iklan
// ditutup sebelum hitungan selesai.
// Deteksi berlapis: (a) penanda eksplisit Monetag (atribut/kelas/id atau
// iframe dari host tag Monetag) — dipakai untuk pemindaian awal maupun
// simpul baru; (b) cadangan struktural — kartu fixed anak langsung
// <body> dokumen iframe berisi tautan eksternal + gambar/teks — HANYA
// untuk simpul yang baru ditambahkan setelah pengamatan dimulai (di
// dalam dokumen iframe tidak ada UI game yang bisa salah deteksi).
// Sisa risiko (jujur): bila Monetag mengubah markup-nya, jalur (a) bisa
// luput dan hanya jalur (b) yang menangkap; parent WAJIB memverifikasi
// di browser sungguhan setelah live (lihat docs/ARSITEKTUR.md).
const MONETAG_MARKER_SELECTOR = '[data-monetag], [class*="monetag" i], [id*="monetag" i], iframe[src*="monetag"], iframe[src*="nap5k.com"]';
const MONETAG_BANNER_WATCH_MS = 30000; // maks menunggu iklan tampil

function isGameOwnUi(el) {
  return !!el.closest?.('#app, #toast, #drawer-nav, #bottom-nav, .modal, .toast');
}

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.hidden) return false;
  // Elemen iklan hidup di dokumen iframe — gaya dihitung lewat view
  // dokumen pemiliknya (bukan window utama), supaya hasilnya benar di
  // browser sungguhan maupun jsdom.
  const vw = (el.ownerDocument && el.ownerDocument.defaultView) || window;
  const cs = vw.getComputedStyle ? vw.getComputedStyle(el) : null;
  if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return false;
  return true;
}

function findMarkedMonetagAd(root) {
  const scope = root || document;
  let found = [];
  try { found = scope.querySelectorAll?.(MONETAG_MARKER_SELECTOR) || []; } catch { found = []; }
  for (const el of found) {
    if (isGameOwnUi(el)) continue;
    if (isElementVisible(el)) return el;
  }
  return null;
}

function findMarkedInNodes(nodes) {
  for (const n of nodes) {
    if (!n || n.nodeType !== 1) continue;
    if (n.matches?.(MONETAG_MARKER_SELECTOR) && !isGameOwnUi(n) && isElementVisible(n)) return n;
    let inner = null;
    try { inner = n.querySelector?.(MONETAG_MARKER_SELECTOR); } catch { inner = null; }
    if (inner && !isGameOwnUi(inner) && isElementVisible(inner)) return inner;
  }
  return null;
}

function looksLikeInPagePushCard(el, doc) {
  if (!el || el.nodeType !== 1) return false;
  const body = (doc && doc.body) || document.body;
  if (el.parentElement !== body) return false;
  if (isGameOwnUi(el)) return false;
  const vw = (el.ownerDocument && el.ownerDocument.defaultView) || window;
  const cs = vw.getComputedStyle ? vw.getComputedStyle(el) : null;
  if (!cs || cs.position !== 'fixed') return false;
  if (!el.querySelector?.('a[href^="http"]')) return false;
  if (!el.querySelector?.('img') && !(el.textContent || '').trim()) return false;
  return true;
}

let monetagBannerWatch = null;
function stopMonetagBannerWatch() {
  if (!monetagBannerWatch) return;
  try { monetagBannerWatch.observer?.disconnect(); } catch {}
  clearInterval(monetagBannerWatch.timer);
  clearTimeout(monetagBannerWatch.timeout);
  monetagBannerWatch = null;
}

async function viewMonetagBannerAd(banner) {
  stopMonetagBannerWatch();
  const status = $('#banner-status');
  const btn = $('#btn-claim-banner');
  const retry = $('#btn-retry-banner');
  if (retry) { retry.hidden = true; retry.onclick = () => viewMonetagBannerAd(banner); }
  if (status) status.textContent = 'Menunggu iklan Monetag tampil…';
  const watch = { observer: null, timer: null, timeout: null, token: null, counting: false, adEl: null };
  monetagBannerWatch = watch;

  const resetCountdown = () => {
    clearInterval(watch.timer); watch.timer = null;
    watch.counting = false; watch.token = null; watch.adEl = null;
    // (bug #102, 4 Des 2026 — laporan AriAlfandi "ga bisa klaim padahal
    // dah muncul"): reset SEBELUMNYA tidak menyentuh tombol klaim. Bila
    // hitungan 10 detik sudah selesai (tombol AKTIF, interval sudah
    // berhenti) lalu iklan ditutup, observer tetap memanggil reset ini —
    // token dibatalkan tapi tombol tetap aktif. Kliknya mengirim
    // { token: null } → server 400 "Token banner tidak valid." Jadi
    // reset SELALU menonaktifkan tombol + melepas handler-nya; iklan
    // baru yang tampil nanti memasang hitungan + handler baru.
    if (btn) { btn.disabled = true; btn.onclick = null; }
    if (status) status.textContent = 'Iklan ditutup — menunggu iklan Monetag tampil lagi…';
  };

  const startCountdown = async (adEl) => {
    if (watch.counting) return;
    watch.counting = true;
    watch.adEl = adEl;
    clearTimeout(watch.timeout);
    let start;
    try { start = await post('/api/ads/banner/start'); }
    catch (e) { toast(e.message); watch.counting = false; watch.adEl = null; if (status) status.textContent = ''; return; }
    watch.token = start.token;
    const viewMs = start.viewMs || banner.viewMs || 10000;
    let left = Math.ceil(viewMs / 1000);
    if (status) status.textContent = `Iklan Monetag terlihat — hadiah bisa diklaim dalam ${left} detik…`;
    if (btn) btn.onclick = async () => {
      btn.disabled = true;
      // Pertahanan lapis kedua (bug #102): bila token sudah dibatalkan
      // (iklan ditutup) sebelum klik sempat diproses, jangan kirim klaim
      // token kosong ke server — beri pesan yang jelas.
      if (!watch.token) {
        toast('Iklan sudah tidak tampil — tunggu iklan baru muncul, lalu klaim lagi.');
        return;
      }
      try {
        const r = await post('/api/ads/banner/reward', { token: watch.token });
        toast(`Hadiah banner diterima: +${r.reward.gold} emas!`);
        await refreshMe(); route();
      } catch (e) { toast(e.message); if (status) status.textContent = ''; btn.disabled = false; }
    };
    watch.timer = setInterval(() => {
      // Iklan ditutup di tengah hitungan → batalkan token ini, ulang dari awal.
      if (!watch.adEl || !watch.adEl.isConnected || !isElementVisible(watch.adEl)) {
        resetCountdown();
        return;
      }
      left -= 1;
      if (left <= 0) {
        clearInterval(watch.timer); watch.timer = null;
        if (status) status.textContent = `Iklan sudah terlihat 10 detik — klaim +${banner.rewardGold} emas!`;
        if (btn) btn.disabled = false;
      } else if (status) status.textContent = `Iklan Monetag terlihat — hadiah bisa diklaim dalam ${left} detik…`;
    }, 1000);
  };

  // Pengamat + pemindaian berjalan DI DALAM dokumen iframe (bukan dokumen
  // utama): tag Monetag hidup di sana, jadi iklannya pun tampil di sana.
  // Bingkai dimuat asinkron — tunggu dokumennya siap sebelum memasang
  // pengamat (tanpa ini, iklan yang tampil cepat bisa terlewat).
  const frame = document.getElementById('ad-monetag-frame');
  if (!frame) {
    if (status) status.textContent = 'Bingkai iklan tidak tersedia — coba lagi nanti.';
    if (retry) retry.hidden = false;
    return;
  }
  const frameDoc = await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      try { resolve(frame.contentDocument || null); } catch { resolve(null); }
    };
    try {
      const d = frame.contentDocument;
      if (d && d.readyState === 'complete') { finish(); return; }
    } catch { /* abaikan — tunggu event load */ }
    frame.addEventListener('load', finish, { once: true });
    setTimeout(finish, 5000);
  });
  if (!frameDoc || !frameDoc.body) {
    if (status) status.textContent = 'Bingkai iklan tidak bisa dimuat — coba lagi nanti.';
    if (retry) retry.hidden = false;
    return;
  }

  // Observer SELALU dipasang dulu (sebelum scan awal): bila iklan yang
  // sudah tampil ditutup, iklan pengganti tetap terdeteksi. Sebelum
  // perbaikan ini, scan awal yang menemukan iklan langsung return tanpa
  // observer — begitu iklan pertama ditutup, tidak ada yang mengawasi
  // lagi (bug ketahuan di ads-dom (10), kartu struktural).
  watch.observer = new MutationObserver((mutations) => {
    if (watch.counting) {
      // Iklan yang sedang dihitung hilang sebelum tick 1 detik berikutnya
      // sempat mereset — reset SEKARANG supaya iklan baru yang muncul
      // bersamaan tidak terlewat (tanpa ini observer diam sampai ada
      // mutasi berikutnya, padahal iklan sudah tampil).
      if (!watch.adEl || !watch.adEl.isConnected || !isElementVisible(watch.adEl)) resetCountdown();
      else return;
    }
    for (const m of mutations) {
      const ad = findMarkedInNodes(m.addedNodes)
        || [...m.addedNodes].find((n) => n.nodeType === 1 && looksLikeInPagePushCard(n, frameDoc) && isElementVisible(n));
      if (ad) { startCountdown(ad); return; }
    }
  });
  watch.observer.observe(frameDoc.body, { childList: true, subtree: true });
  watch.timeout = setTimeout(() => {
    if (watch.counting) return;
    try { watch.observer?.disconnect(); } catch {}
    if (status) status.textContent = 'Belum ada iklan Monetag yang tampil — coba lagi nanti.';
    if (retry) retry.hidden = false;
  }, MONETAG_BANNER_WATCH_MS);

  // Iklan mungkin SUDAH tampil sebelum pengamat dipasang (tag dimuat
  // saat #/ads dibuka — iklan bisa tampil lebih cepat dari pengamat) —
  // cek penanda dulu, lalu cadangan struktural (kartu tanpa penanda).
  const alreadyThere = findMarkedMonetagAd(frameDoc)
    || [...frameDoc.body.children].find((n) => looksLikeInPagePushCard(n, frameDoc) && isElementVisible(n));
  if (alreadyThere) { startCountdown(alreadyThere); return; }
}

// ---------- KLAIM HADIAH IKLAN PREMIUM TANPA MENONTON (v6.0.21) ----------
// Pemain bebas iklan (Premium sisa > 7 hari) mengklaim hadiah iklan
// TANPA menonton — video +30 emas DAN banner +15 emas, masing-masing
// maks 5×/hari + jeda 1 jam (perintah pemilik 29 Nov 2026, "dua-duanya").
// Server yang menegakkan batas (POST /api/ads/premium-claim): klien
// hanya menampilkan status dari ME.premiumClaim + toast hasil klaim.
// Setelah klaim berhasil: refreshMe() lalu route() supaya saldo HUD,
// penghitung, dan tombol terbarui dari server (bukan ditebak klien).
async function claimPremiumAd(kind) {
  const btn = $('#btn-claim-premium-' + kind);
  if (btn) btn.disabled = true;
  try {
    const r = await post('/api/ads/premium-claim', { kind });
    toast(`Hadiah premium diterima: +${r.reward?.gold ?? 0} emas!`);
    await refreshMe(); route();
  } catch (e) { toast(e.message || 'Gagal klaim — coba lagi.'); if (btn) btn.disabled = false; }
}

// Hitung mundur jeda klaim premium: perbarui teks "bisa klaim lagi
// dalam X mnt" tiap 30 detik selama di #/ads; begitu jeda berakhir,
// muat ulang ME + render ulang halaman supaya tombol aktif lagi.
// Timer dibersihkan route() saat pindah halaman (seperti pengamat
// banner Monetag).
let premiumClaimTimer = null;
function startPremiumClaimTimer() {
  try { clearInterval(premiumClaimTimer); } catch {}
  premiumClaimTimer = null;
  const pc = ME.premiumClaim;
  if (!pc) return;
  const deadlines = { video: pc.video?.nextAvailableAt || 0, banner: pc.banner?.nextAvailableAt || 0 };
  if (!deadlines.video && !deadlines.banner) return;
  premiumClaimTimer = setInterval(() => {
    let expired = false;
    for (const k of ['video', 'banner']) {
      const dl = deadlines[k];
      const el = $('#premium-claim-status-' + k);
      if (!dl || !el) continue;
      if (dl > Date.now()) el.textContent = `Bisa klaim lagi dalam ${fmtRemaining(dl - Date.now())}.`;
      else expired = true;
    }
    if (expired) {
      try { clearInterval(premiumClaimTimer); } catch {}
      premiumClaimTimer = null;
      refreshMe().then(() => { if ((location.hash || '').replace(/^#\/?/, '').split('/')[0] === 'ads') route(); });
    }
  }, 30000);
}

ROUTES.ads = async () => {
  // Bebas iklan (v6.0.10): Premium sisa > 7 hari — tampilkan state
  // bebas-iklan. Sejak v6.0.21 pemain bebas iklan bisa KLAIM hadiah
  // iklan tanpa menonton (video +30 / banner +15, masing-masing maks
  // 5×/hari + jeda 1 jam). Server juga menolak /api/ads/* yang lama
  // untuk pemain ini, jadi ini hanya tampilan.
  if (ME.adsFree) {
    const days = ME.premiumDaysLeft ?? 0;
    const pc = ME.premiumClaim || { video: { usedToday: 0, remaining: 5, nextAvailableAt: null }, banner: { usedToday: 0, remaining: 5, nextAvailableAt: null } };
    const claimCard = (kind, icon, title, gold) => {
      const st = pc[kind] || { usedToday: 0, remaining: 5, nextAvailableAt: null };
      const cooling = st.nextAvailableAt && st.nextAvailableAt > Date.now();
      const out = st.remaining <= 0;
      const note = out
        ? 'Batas harian tercapai (5×/hari) — kembali besok.'
        : cooling
          ? `Bisa klaim lagi dalam ${fmtRemaining(st.nextAvailableAt - Date.now())}.`
          : `Klaim hari ini: ${st.usedToday}/5.`;
      return `<div class="panel"><h3>${icon} ${title}</h3>
      <p class="muted small">Hadiah Premium tanpa menonton iklan: +${gold} emas per klaim, maks 5×/hari, jeda 1 jam antar klaim.</p>
      <div class="row"><button class="btn-gold" id="btn-claim-premium-${kind}" type="button" ${cooling || out ? 'disabled' : ''}>KLAIM +${gold} EMAS</button></div>
      <p class="muted small" id="premium-claim-status-${kind}">${note}</p></div>`;
    };
    $('#page').innerHTML = page('🎬 NONTON IKLAN', 'Kamu bebas iklan — nikmati game tanpa gangguan.', `
    <div class="panel"><h3>💎 KAMU BEBAS IKLAN</h3>
    <p>Premium-mu masih <b>${fmt(days)} hari</b> — tidak ada iklan video maupun banner untukmu.</p>
    <p class="muted small">Sebagai pemain Premium, kamu bisa klaim hadiah iklan TANPA menonton — langsung dari bawah ini. Iklan berhadiah kembali tersedia saat sisa Premiummu 7 hari atau kurang. Premium bisa diperpanjang kapan saja di <a href="#/shop">Toko</a>.</p></div>
    ${claimCard('video', '🎬', 'HADIAH VIDEO PREMIUM', 30)}
    ${claimCard('banner', '📺', 'HADIAH BANNER PREMIUM', 15)}`);
    $('#btn-claim-premium-video').onclick = () => claimPremiumAd('video');
    $('#btn-claim-premium-banner').onclick = () => claimPremiumAd('banner');
    startPremiumClaimTimer();
    return;
  }
  const ads = ME.ads || { enabled: false, propertyId: '', rewardGold: 30 };
  const banner = ads.banner || { enabled: false, slot: '', provider: 'monetag', monetagZone: '', rewardGold: 15, viewMs: 10000 };
  const clientId = adsenseClientId();
  const videoPanel = ads.enabled
    ? `<h3>🎬 TONTON IKLAN, DAPAT EMAS</h3>
  <p class="muted small">Iklan diputar oleh AdinPlay. Hadiah masuk begitu iklan selesai ditonton. Menutup iklan sebelum selesai = tidak ada hadiah.</p>
  <div id="ad-player-slot"><p class="muted small">Pemutar iklan siap. Tekan tombol di bawah untuk memutar iklan.</p></div>
  <div class="row"><button class="btn-gold" id="btn-watch-ad" type="button">▶ TONTON IKLAN (+${ads.rewardGold} EMAS)</button></div>
  <p class="muted small" id="ad-status"></p>`
    : `<h3>🎬 TONTON IKLAN, DAPAT EMAS</h3>
  <p class="muted small">Segera hadir — menunggu aktivasi dari admin. Begitu aktif, tiap iklan yang kamu tonton sampai selesai memberi +${ads.rewardGold} emas, tanpa batas harian.</p>`;
  // Banner (v5.3.0 AdSense; v6.0.7 Monetag): panel selalu tampil — bila
  // tidak ada provider yang aktif, tampilkan placeholder yang jujur
  // (bukan slot kosong yang membingungkan). AdSense didahulukan bila
  // slot-nya terisi; kalau tidak, Monetag In-Page Push.
  const bannerPanel = !banner.enabled
    ? `<h3>📺 LIHAT BANNER IKLAN</h3>
  <p class="muted small">Lihat banner iklan, dapat +${banner.rewardGold} emas per tampilan — tanpa batas harian.</p>
  <div class="ad-banner-slot"><p class="muted small">Banner iklan belum tersedia — belum ada slot AdSense maupun zona Monetag yang dikonfigurasi.</p></div>`
    : banner.provider === 'adsense'
    ? `<h3>📺 LIHAT BANNER IKLAN</h3>
  <p class="muted small">Lihat banner iklan, dapat +${banner.rewardGold} emas per tampilan — tanpa batas harian. Hadiah hanya untuk MELIHAT banner (bukan untuk klik iklan). Banner harus terlihat minimal 10 detik sebelum hadiah bisa diklaim.</p>
  <div class="ad-banner-slot" id="ad-banner-slot"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(clientId)}" data-ad-slot="${esc(banner.slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins></div>
  <div class="row"><button class="btn-gold" id="btn-claim-banner" type="button" disabled>KLAIM +${banner.rewardGold} EMAS</button></div>
  <p class="muted small" id="banner-status"></p>`
    : `<h3>📺 LIHAT BANNER IKLAN</h3>
  <p class="muted small">Lihat banner iklan Monetag, dapat +${banner.rewardGold} emas per tampilan — tanpa batas harian. Hadiah hanya untuk MELIHAT iklan (bukan untuk klik iklan). Iklan tampil sebagai kartu notifikasi di halaman ini dan harus terlihat minimal 10 detik sebelum hadiah bisa diklaim.</p>
  <div class="ad-banner-slot" id="ad-banner-slot"><p class="muted small">Menunggu iklan Monetag tampil… Bila tidak muncul, tekan COBA LAGI di bawah.</p></div>
  <div class="row"><button class="btn-gold" id="btn-claim-banner" type="button" disabled>KLAIM +${banner.rewardGold} EMAS</button><button class="btn-text" id="btn-retry-banner" type="button" hidden>🔄 COBA LAGI</button></div>
  <p class="muted small" id="banner-status"></p>`;
  $('#page').innerHTML = page('🎬 NONTON IKLAN', `Tonton video dapat +${ads.rewardGold} emas · Lihat banner dapat +${banner.rewardGold} emas.`, `
  <div class="panel">${videoPanel}</div>
  <div class="panel">${bannerPanel}</div>`);
  if (ads.enabled) $('#btn-watch-ad').onclick = () => watchRewardedAd(ads);
  if (banner.enabled && banner.provider === 'adsense' && clientId) viewBannerAd(banner);
  else if (banner.enabled && banner.provider === 'adsense' && !clientId) {
    const st = $('#banner-status');
    if (st) st.textContent = 'Pustaka AdSense tidak ditemukan di halaman — banner tidak bisa dimuat.';
  } else if (banner.enabled && banner.provider === 'monetag') {
    // Tag In-Page Push HANYA dimuat di #/ads (29 Nov 2026): suntik di
    // sini, lalu pengamat mendeteksi iklan begitu tampil.
    maybeLoadMonetag();
    viewMonetagBannerAd(banner);
  }
};

// ---------- BAGIKAN LINK (v4.6.0) ----------
// Link share pribadi: tiap klik unik (1 IP = 1 klik per hari per link)
// memberi +10 emas ke pemilik, maks 200 emas/hari. Link untuk publik —
// yang mengklik tidak perlu login/akun.
ROUTES.share = async () => {
  const d = await api('/api/share');
  const url = location.origin + '/s/' + d.code;
  const t = d.today || { clicks: 0, gold: 0, remaining: 200, cap: 200 };
  const tot = d.total || { clicks: 0, gold: 0 };
  $('#page').innerHTML = page('🔗 BAGIKAN LINK', 'Bagikan linkmu — tiap klik unik dapat emas.', `
  <div class="panel"><h3>🔗 LINK PRIBADIMU</h3>
    <p class="muted small">Siapa pun bisa mengklik link ini TANPA login — kliknya tetap terhitung untukmu.</p>
    <div class="row"><input id="share-url" value="${esc(url)}" readonly style="flex:1"><button class="btn-gold" id="btn-copy-share" type="button">📋 SALIN LINK</button></div>
    <p class="muted small" id="share-copy-note"></p>
  </div>
  <div class="panel"><h3>📊 STATISTIK HARI INI</h3>
    <div class="kv"><span class="k">Klik terhitung hari ini</span><span class="v"><b>${fmt(t.clicks)}</b> / ${fmt(d.maxClicksPerDay || 20)}</span></div>
    <div class="kv"><span class="k">Emas didapat hari ini</span><span class="v gold-text"><b>${fmt(t.gold)} emas</b></span></div>
    <div class="kv"><span class="k">Sisa kuota hari ini</span><span class="v"><b>${fmt(t.remaining)} emas</b> (maks ${fmt(t.cap || 200)}/hari)</span></div>
    <div class="kv"><span class="k">Total sepanjang waktu</span><span class="v">${fmt(tot.clicks)} klik · ${fmt(tot.gold)} emas</span></div>
  </div>
  ${d.ambassador ? `
  <div class="panel"><h3>📣 BRAND AMBASSADOR — RUPIAH PER KLIK</h3>
    <p class="muted small">Link yang sama — tiap klik valid (manusia unik, lolos anti-bot) juga memberimu <b>Rp${fmt(d.ambassador.perClickRp || 10)}</b>. Klik bot / terlalu cepat / duplikat hari yang sama tidak dihitung. Penarikan tanpa batas minimum — dibayar admin lewat WhatsApp.</p>
    <div class="kv"><span class="k">Saldo rupiah</span><span class="v gold-text"><b>${fmtIDR(d.ambassador.rp)}</b></span></div>
    <div class="kv"><span class="k">Klik valid (total)</span><span class="v"><b>${fmt(d.ambassador.clicksValid)}</b></span></div>
    <div class="kv"><span class="k">Klik tidak valid (total)</span><span class="v"><b>${fmt(d.ambassador.clicksInvalid)}</b></span></div>
    <div class="row"><input id="amb-wd-amount" type="number" min="1" placeholder="Jumlah rupiah yang ditarik" style="flex:1">
    <button class="btn-gold" id="btn-amb-withdraw" type="button">💸 TARIK DANA</button></div>
    <p class="muted small">Setelah menekan TARIK DANA, WhatsApp admin terbuka dengan pesan terisi (nama + ID + jumlah) — kirim pesannya supaya admin membayar.</p>
    ${d.ambassador.withdrawals.length ? `<h4 style="margin-top:10px">Riwayat penarikan</h4>` + d.ambassador.withdrawals.map((w) => `
      <div class="kv"><span class="k">${fmtIDR(w.amount_rp)} <small class="muted">· ${fmtDate(w.created_at)}</small></span>
      <span class="v">${w.status === 'pending' ? '⏳ MENUNGGU' : w.status === 'paid' ? '✅ DIBAYAR' : '❌ DITOLAK'}</span></div>`).join('') : ''}
  </div>` : ''}
  <div class="panel"><h3>📖 ATURAN</h3>
    <p class="small">• Tiap klik unik = <b>+${fmt(d.perClick || 10)} emas</b> untukmu.</p>
    <p class="small">• <b>1 IP = 1 klik terhitung per hari</b> untuk link yang sama — klik kedua dari IP yang sama di hari yang sama tidak dihitung lagi.</p>
    <p class="small">• Maksimal <b>${fmt(t.cap || 200)} emas/hari</b> (=${fmt(d.maxClicksPerDay || 20)} klik unik/hari). Kuota reset tiap hari.</p>
    <p class="small">• Klik dari kamu sendiri tidak dihitung. Berbeda dengan referral: ini hadiah klik, bukan hadiah pendaftaran (referral tetap cair saat rekrutan mencapai Level 3).</p>
  </div>`);
  $('#btn-copy-share').onclick = async () => {
    const input = $('#share-url');
    try {
      await navigator.clipboard.writeText(input.value);
      $('#share-copy-note').textContent = 'Link disalin! Bagikan ke teman-temanmu.';
    } catch {
      input.select();
      $('#share-copy-note').textContent = 'Salin manual: link sudah dipilih, tekan Ctrl+C.';
    }
  };
  const wdBtn = $('#btn-amb-withdraw');
  if (wdBtn) {
    wdBtn.onclick = async () => {
      const amount = Number($('#amb-wd-amount').value);
      if (!amount || amount <= 0) { toast('Isi jumlah rupiah yang mau ditarik.'); return; }
      try {
        const r = await post('/api/ambassador/withdraw', { amount_rp: amount });
        toast('Permintaan penarikan dibuat — WhatsApp admin dibuka, kirim pesannya.');
        window.open(r.waUrl, '_blank', 'noopener');
        route();
      } catch (e) { toast(e.message); }
    };
  }
};

// ---------- FREELANCE — MENU BRAND AMBASSADOR (v7.0.3) ----------
// Menu sendiri di luar panel Ambassador: ambassador melihat link +
// statistik + template kata-kata; yang belum ambassador bisa apply;
// admin memutuskan di Panel Admin → Moderator & Ambassador.
// Template ditulis gaya gaul Indonesia, dari sudut "cari uang dengan jadi
// brand ambassador" — {link} diganti link ambassador saat disalin.
const FREELANCE_TEMPLATES = [
  'Aku main game simulasi politik namanya Parlementer — mulai dari nol, bisa jadi presiden, punya perusahaan, ikut pemilu beneran lawan pemain asli. Gratis, coba deh: {link}',
  'Lagi cari game yang beda? Di Parlementer aku udah punya perusahaan sendiri, dagang di pasar, terus ikut partai. Pemainnya asli semua, bukan bot. Main bareng yuk: {link}',
  'Iseng daftar Parlementer, eh keterusan 😂 sekarang udah ngurus perusahaan, ikut pemilu, kadang perang juga. Seru banget — gabung lewat link aku ya: {link}',
  'Game politik Indonesia yang pemainnya beneran: jadi presiden, bikin partai, perang antar negara. Semuanya gratis. Daftar di sini: {link}',
];
// Template admin untuk menyebarkan link freelance ({link} = halaman #/freelance).
const FREELANCE_ADMIN_TEMPLATE = 'Mau cari uang jajan cuma dari HP? Jadi Brand Ambassador PARLEMENTER aja — bagikan link, tiap ada yang klik kamu dapat rupiah, bisa ditarik. Daftar gratis di sini: {link}';
ROUTES.freelance = async () => {
  const d = await api('/api/freelance');
  const myApp = d.myApplication;
  const amb = d.isAmbassador;
  const shareUrl = amb && d.share ? location.origin + d.share.url : '';
  const fillTpl = (tpl) => tpl.replaceAll('{link}', shareUrl);
  let body = '';
  if (amb) {
    const s = d.stats || {};
    body += `
  <div class="panel"><h3>📣 LINK AMBASSADOR-MU</h3>
    <p class="muted small">Link yang sama dengan link Bagikan — tiap klik valid (manusia unik, lolos anti-bot) memberimu <b>Rp${fmt(s.perClickRp || 10)}</b>.</p>
    <div class="row"><input id="fl-share-url" value="${esc(shareUrl)}" readonly style="flex:1"><button class="btn-gold" id="btn-fl-copy" type="button">📋 SALIN LINK</button></div>
    <p class="muted small" id="fl-copy-note"></p>
  </div>
  <div class="panel"><h3>📊 STATISTIK AMBASSADOR</h3>
    <div class="kv"><span class="k">Saldo rupiah</span><span class="v gold-text"><b>${fmtIDR(s.rp || 0)}</b></span></div>
    <div class="kv"><span class="k">Klik valid (total)</span><span class="v"><b>${fmt(s.clicksValid || 0)}</b></span></div>
    <div class="kv"><span class="k">Klik tidak valid (total)</span><span class="v"><b>${fmt(s.clicksInvalid || 0)}</b></span></div>
    <div class="kv"><span class="k">Rupiah didapat (valid × Rp${fmt(s.perClickRp || 10)})</span><span class="v gold-text"><b>${fmtIDR(s.rpEarned || 0)}</b></span></div>
    <div class="row"><input id="fl-wd-amount" type="number" min="1" placeholder="Jumlah rupiah yang ditarik" style="flex:1">
    <button class="btn-gold" id="btn-fl-withdraw" type="button">💸 TARIK DANA</button></div>
    <p class="muted small">Setelah menekan TARIK DANA, WhatsApp admin terbuka dengan pesan terisi (nama + ID + jumlah) — kirim pesannya supaya admin membayar.</p>
    ${(s.withdrawals || []).length ? `<h4 style="margin-top:10px">Riwayat penarikan</h4>` + s.withdrawals.map((w) => `
      <div class="kv"><span class="k">${fmtIDR(w.amount_rp)} <small class="muted">· ${fmtDate(w.created_at)}</small></span>
      <span class="v">${w.status === 'pending' ? '⏳ MENUNGGU' : w.status === 'paid' ? '✅ DIBAYAR' : '❌ DITOLAK'}</span></div>`).join('') : ''}
  </div>
  <div class="panel"><h3>💬 TEMPLATE KATA-KATA PROMO</h3>
    <p class="muted small">Siap salin — tinggal tempel ke Threads / WhatsApp / status. Link di dalamnya otomatis link ambassador-mu.</p>
    ${FREELANCE_TEMPLATES.map((tpl, i) => `
    <div class="panel" style="margin-bottom:10px"><p class="small">${esc(fillTpl(tpl))}</p>
    <button class="btn-ghost btn-sm" data-fl-tpl="${i}" type="button">📋 Salin Template ${i + 1}</button></div>`).join('')}
  </div>`;
  } else {
    body += `
  <div class="panel"><h3>📣 JADI BRAND AMBASSADOR — CARI UANG DARI HP</h3>
    <p class="small">Bagikan link pribadimu — tiap ada yang klik (manusia unik, lolos anti-bot) kamu dapat <b>Rp10</b>. Saldo bisa ditarik kapan saja tanpa batas minimum, dibayar admin lewat WhatsApp.</p>
    <p class="small">• Link yang dipakai SAMA dengan link Bagikan (<b>/s/&lt;kode&gt;</b>) — kliknya juga tetap memberi +10 emas seperti biasa.</p>
    <p class="small">• Klik bot / terlalu cepat / duplikat di hari yang sama tidak dihitung.</p>
    <p class="muted small">Pengajuanmu ditinjau admin — bila disetujui, kamu langsung jadi ambassador dan linkmu aktif.</p>
  </div>`;
    if (myApp && myApp.status === 'pending') {
      body += `
  <div class="panel"><h3>⏳ PENGAJUANMU SEDANG DITINJAU</h3>
    <p class="small">Alasanmu: “${esc(myApp.reason)}”</p>
    <p class="muted small">Diajukan ${fmtDate(myApp.created_at)} — admin akan memutuskan secepatnya. Kamu akan diberi tahu lewat Notifikasi.</p>
  </div>`;
    } else {
      if (myApp && myApp.status === 'rejected') {
        body += `
  <div class="panel"><h3>❌ PENGAJUAN SEBELUMNYA BELUM DISETUJUI</h3>
    <p class="small">Pengajuanmu sebelumnya belum disetujui admin${myApp.admin_note ? ` — catatan admin: “${esc(myApp.admin_note)}”` : ''}. Kamu boleh mengajukan lagi di bawah ini.</p>
  </div>`;
      }
      body += `
  <div class="panel"><h3>📝 AJUKAN DIRI JADI AMBASSADOR</h3>
    <label>KENAPA KAMU MAU JADI AMBASSADOR?<textarea id="fl-reason" rows="4" maxlength="500" placeholder="Contoh: Aku aktif di Threads dan sering main Parlementer, mau bantu sebarkan gamenya ke teman-temanku... (10–500 karakter)"></textarea></label>
    <label>AKUN SOSIAL MEDIA (OPSIONAL)<input id="fl-social" maxlength="120" placeholder="Contoh: Threads @namamu, TikTok @namamu"></label>
    <button class="btn-gold" id="btn-fl-apply" type="button">KIRIM PENGAJUAN</button>
  </div>`;
    }
  }
  $('#page').innerHTML = page('📣 FREELANCE', 'Menu Brand Ambassador — link, statistik, template, dan pengajuan.', body);
  const copyBtn = $('#btn-fl-copy');
  if (copyBtn) {
    copyBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(shareUrl); $('#fl-copy-note').textContent = 'Link disalin! Bagikan ke teman-temanmu.'; }
      catch { const input = $('#fl-share-url'); input.select(); $('#fl-copy-note').textContent = 'Salin manual: link sudah dipilih, tekan Ctrl+C.'; }
    };
  }
  $$('#page [data-fl-tpl]').forEach((b) => {
    b.onclick = async () => {
      const text = fillTpl(FREELANCE_TEMPLATES[Number(b.dataset.flTpl)]);
      try { await navigator.clipboard.writeText(text); toast('Template disalin.'); }
      catch { toast('Salin manual dari kotaknya.'); }
    };
  });
  const wdBtn = $('#btn-fl-withdraw');
  if (wdBtn) {
    wdBtn.onclick = async () => {
      const amount = Number($('#fl-wd-amount').value);
      if (!amount || amount <= 0) { toast('Isi jumlah rupiah yang mau ditarik.'); return; }
      try {
        const r2 = await post('/api/ambassador/withdraw', { amount_rp: amount });
        toast('Permintaan penarikan dibuat — WhatsApp admin dibuka, kirim pesannya.');
        window.open(r2.waUrl, '_blank', 'noopener');
        route();
      } catch (e) { toast(e.message); }
    };
  }
  const applyBtn = $('#btn-fl-apply');
  if (applyBtn) {
    applyBtn.onclick = async () => {
      try {
        await post('/api/freelance/apply', { reason: $('#fl-reason').value.trim(), social: $('#fl-social').value.trim() });
        toast('Pengajuan terkirim — admin akan meninjaunya.');
        route();
      } catch (e) { toast(e.message); }
    };
  }
};

// ---------- BURSA SAHAM (v7.0.68) — render di public/js/shares-ui.js ----------
ROUTES.shares = () => renderSharesPage();
// v7.0.69: halaman Bank Pemain tinggal di public/js/bank-menu.js
// (renderBankPage) — panel pemilik + form pendirian pindah dari #/transfer.
ROUTES.bank = () => renderBankPage();

// ---------- MEJA BANTUAN / KONTAK / BUKU ----------
ROUTES.help = async () => {
  $('#page').innerHTML = page('MEJA BANTUAN', 'Laporkan bug atau sampaikan ide langsung ke pengembang.', `
  <div class="panel"><h3>🎧 Kirim Laporan / Saran</h3>
    <label>JENIS<select id="h-type"><option>Laporan bug</option><option>Saran</option><option>Kritik</option></select></label>
    <label>TOPIK<select id="h-topic"><option>Ekonomi &amp; Pasar</option><option>Perang &amp; Militer</option><option>Politik &amp; Undang-undang</option><option>Peta &amp; Perjalanan</option><option>Akun &amp; Profil</option><option>Banding hukuman</option><option>Antarmuka &amp; Desain</option><option>Hal lain</option></select></label>
    <label>JELASKAN<textarea id="h-details" rows="5" placeholder="Jelaskan bug atau idemu sedetail mungkin..."></textarea></label>
    <button class="btn-gold" id="btn-help">KIRIM</button>
  </div>
  <div class="panel"><h3>🔧 YANG SEDANG DIBENARKAN</h3>
    <p class="muted small">Lihat daftar bug yang sedang dibenarkan dan fitur baru yang akan datang, lengkap dengan nomor antrean dan versinya.</p>
    <button class="btn-ghost" type="button" data-goto="#/perbaikan">🔧 LIHAT DAFTAR PERBAIKAN</button>
  </div>`);
  $('#btn-help').onclick = async () => {
    try { await post('/api/support', { type: $('#h-type').value, topic: $('#h-topic').value, details: $('#h-details').value.trim() }); toast('Terima kasih! Laporanmu sudah terkirim.'); route(); }
    catch (e) { toast(e.message); }
  };
};

ROUTES.contact = async () => {
  $('#page').innerHTML = page('KONTAK', '', `
  <div class="panel"><h3>📱 TOP-UP &amp; BANTUAN</h3>
    <p>Top-up Premium dan paket emas diproses manual via WhatsApp:</p>
    <p style="margin:12px 0"><a class="btn-gold" style="text-decoration:none" href="https://wa.me/6285220743283" target="_blank" rel="noopener">💬 Chat WhatsApp — 6285220743283</a></p>
    <p class="muted small">Sebutkan nama wargamu dan paket yang diinginkan. Pembayaran dikonfirmasi manual oleh admin.</p>
  </div>
  <div class="panel"><h3>📖 PERATURAN SINGKAT</h3>
    <p class="small">1) Satu akun per orang. 2) Bermain adil — tanpa bot/skrip/makro. 3) Hormati pemain lain. 4) Politik &amp; perang adalah fiksi. 5) Laporkan pelanggaran lewat tombol Laporkan. 6) Pelanggaran bisa berujung hukuman &amp; rekam jejak.</p>
  </div>`);
};

// Muat database panduan (public/js/guide-data.js) secara on-demand,
// sekali per sesi — dipakai ROUTES.book. Sebelum performa-ringan, file
// 85 KB ini dimuat di setiap boot via <script defer> di index.html;
// padahal hanya halaman Buku Panduan yang memakainya. Promise di-cache
// supaya navigasi ulang ke #/book tidak mengunduh dua kali.
let guideDataPromise = null;
function loadGuideData() {
  if (typeof GUIDE_DATA !== 'undefined') return Promise.resolve();
  if (!guideDataPromise) {
    guideDataPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/js/guide-data.min.js'; // website-ringan fase 2: sajikan hasil minify (esbuild)
      s.onload = () => resolve();
      s.onerror = () => { guideDataPromise = null; reject(new Error('gagal memuat panduan')); };
      document.head.appendChild(s);
    });
  }
  return guideDataPromise;
}

ROUTES.book = async () => {
  let ann = { announcements: [] };
  try { ann = await api('/api/announcements'); } catch { /* panduan tetap tampil walau pengumuman gagal dimuat */ }
  // Performa ringan: database panduan (85 KB, 246 entri) TIDAK lagi
  // dimuat saat boot — hanya saat halaman Buku Panduan dibuka.
  // Bila file gagal dimuat, tampilkan pesan — jangan crash (fallback lama).
  if (typeof GUIDE_DATA === 'undefined') {
    try { await loadGuideData(); } catch { /* fallback di bawah */ }
  }
  // Database panduan (public/js/guide-data.js, dimuat on-demand di atas).
  const GUIDE = (typeof GUIDE_DATA !== 'undefined' && Array.isArray(GUIDE_DATA)) ? GUIDE_DATA : [];
  const CATS = (typeof GUIDE_CATEGORIES !== 'undefined' && Array.isArray(GUIDE_CATEGORIES)) ? GUIDE_CATEGORIES : [];
  const catOf = (id) => CATS.find((c) => c.id === id) || { icon: '📄', label: id };
  const guideEntryHtml = (e) => `<details class="panel guide-entry" data-cat="${esc(e.cat)}">
    <summary style="cursor:pointer"><b>${esc(e.title)}</b> <span class="muted small">${esc(catOf(e.cat).icon)} ${esc(catOf(e.cat).label)}</span></summary>
    <p>${esc(e.body)}</p>
    ${e.route ? `<p><a href="${esc(e.route)}">Buka halaman terkait →</a></p>` : ''}
  </details>`;
  $('#page').innerHTML = page('BUKU PANDUAN', 'Cara bermain Parlementer.', `
  <div class="panel"><h3>🎓 TUTORIAL AWAL</h3>
    <p class="muted small">Tur singkat pengenalan game untuk pemain baru. Bisa diputar ulang kapan saja — tidak mengubah progresmu.</p>
    <button class="btn-gold" type="button" data-replay-tutorial>▶ LIHAT TUTORIAL LAGI</button>
  </div>
  <div class="panel"><h3>🔍 CARI PANDUAN</h3>
    <p class="muted small" id="guide-count">${GUIDE.length ? `${GUIDE.length} panduan — ketik kata kunci atau pilih kategori.` : 'Database panduan belum termuat — muat ulang halaman.'}</p>
    <input id="guide-search" type="search" placeholder="Cari panduan… (mis. pajak, perang, roti)" autocomplete="off" style="width:100%">
    <div id="guide-chips" class="row" style="flex-wrap:wrap;gap:6px;margin-top:10px">
      <button class="btn-ghost guide-chip" type="button" data-cat="">Semua</button>
      ${CATS.map((c) => `<button class="btn-ghost guide-chip" type="button" data-cat="${esc(c.id)}">${esc(c.icon)} ${esc(c.label)}</button>`).join('')}
    </div>
    <div class="row" style="flex-wrap:wrap;gap:6px;margin-top:8px">
      <span class="muted small">Cepat:</span>
      <button class="btn-ghost guide-quick" type="button" data-q="pendidikan kota">PENDIDIKAN KOTA</button>
      <button class="btn-ghost guide-quick" type="button" data-q="pajak">PAJAK</button>
      <button class="btn-ghost guide-quick" type="button" data-q="perang">PERANG</button>
      <button class="btn-ghost guide-quick" type="button" data-q="roti">ROTI</button>
    </div>
  </div>
  <div id="guide-list">${GUIDE.map(guideEntryHtml).join('')}</div>
  <div class="panel"><h3>📜 RIWAYAT UPDATE</h3>
    <p class="muted small">Semua pengumuman update, dari yang terbaru ke yang terlama. Nomor urut mengikuti urutan terbit (Update #1 = pengumuman pertama).</p>
    ${ann.announcements.length ? ann.announcements.map((a) => `
      <div style="margin-bottom:16px">
        <div class="kv"><span class="k"><span class="chip">Update #${a.num}</span> <b>${esc(a.title)}</b></span>
        <span class="v small muted" style="white-space:nowrap;flex-shrink:0">${fmtDate(a.created_at)}</span></div>
        <p class="announce-body">${esc(a.body)}</p>
      </div>`).join('')
      : '<p class="muted">Belum ada pengumuman.</p>'}
  </div>`);
  $$('[data-replay-tutorial]').forEach((b) => { b.onclick = () => { if (typeof showTutorial === 'function') showTutorial(); }; });
  // Filter live: pencarian (judul + isi) + chip kategori.
  let guideActiveCat = '';
  const applyGuideFilter = () => {
    const q = ($('#guide-search')?.value || '').trim().toLowerCase();
    let shown = 0;
    $$('#guide-list .guide-entry').forEach((el) => {
      const okCat = !guideActiveCat || el.dataset.cat === guideActiveCat;
      const okQ = !q || (el.textContent || '').toLowerCase().includes(q);
      el.style.display = (okCat && okQ) ? '' : 'none';
      if (okCat && okQ) shown++;
    });
    const c = $('#guide-count');
    if (c) c.textContent = (q || guideActiveCat) ? `Menampilkan ${shown} dari ${GUIDE.length} panduan.` : `${GUIDE.length} panduan — ketik kata kunci atau pilih kategori.`;
  };
  const guideSearchEl = $('#guide-search');
  if (guideSearchEl) guideSearchEl.oninput = applyGuideFilter;
  $$('#guide-chips .guide-chip').forEach((b) => {
    b.onclick = () => { guideActiveCat = b.dataset.cat || ''; applyGuideFilter(); };
  });
  $$('.guide-quick').forEach((b) => {
    b.onclick = () => { const s = $('#guide-search'); if (s) s.value = b.dataset.q || ''; applyGuideFilter(); };
  });
};

// ---------- DAFTAR YANG AKAN DIBENARKAN (v6.0.20) ----------
// Halaman publik: pemain hanya MELIHAT — bug yang sedang dibenarkan dan
// fitur baru yang akan datang, beserta nomor antrean (#N, unik naik terus,
// ditetapkan server) dan versi (X.Y.Z; kosong = "menyusul"). Daftar mulai
// kosong; item di-input admin lewat Panel Admin (#/admin/fix-queue).
ROUTES.perbaikan = async () => {
  let items = [];
  try { const d = await api('/api/fix-queue'); items = d.items || []; } catch { /* daftar tetap tampil kosong bila API gagal */ }
  const kindLabel = (k) => (k === 'fitur' ? '✨ Penambahan' : '🐞 Bug');
  const badge = (s) => (s === 'dikerjakan' ? '🔧 DIKERJAKAN' : s === 'selesai' ? '✅ SELESAI' : '📋 ANTREAN');
  const group = (status, title, emptyText) => {
    const list = items.filter((i) => i.status === status);
    return `<div class="panel"><h3>${title}</h3>
    ${list.length ? list.map((i) => `
      <div class="kv"><span class="k"><b>#${i.queue_no} — ${esc(i.title)}</b><br><small class="muted">${kindLabel(i.kind)} · ${i.version ? 'v' + esc(i.version) : 'versi menyusul'} · ${fmtDate(i.created_at)}</small><br><small>${esc(i.detail || '')}</small></span>
      <span class="v"><span class="chip">${badge(i.status)}</span></span></div>`).join('')
      : `<p class="muted">${emptyText}</p>`}
  </div>`;
  };
  $('#page').innerHTML = page('DAFTAR YANG AKAN DIBENARKAN', 'Bug yang sedang dibenarkan dan fitur baru yang akan datang — beserta nomor antrean dan versinya.', `
  ${group('dikerjakan', '🔧 SEDANG DIKERJAKAN', 'Tidak ada yang sedang dikerjakan saat ini.')}
  ${group('antrean', '📋 ANTREAN', 'Antrean kosong — belum ada laporan atau rencana baru yang masuk daftar.')}
  ${group('selesai', '✅ SUDAH DIBENARKAN', 'Belum ada yang selesai dibenarkan.')}
  <div class="panel"><h3>❓ PUNYA LAPORAN?</h3>
    <p class="muted small">Menemukan bug atau punya ide fitur? Laporkan lewat Meja Bantuan — laporan yang diterima masuk ke daftar ini.</p>
    <button class="btn-ghost" type="button" data-goto="#/help">🎧 LAPORKAN BUG / SARAN</button>
  </div>`);
};

// ---------- MUSIK (v5.7.5) ----------
// Lagu MP3 pemain (import dari perangkat, tersimpan di IndexedDB —
// TIDAK diunggah ke server) + lagu tren TikTok yang disediakan admin
// (daftar statis, dua kategori 🎧 DJ / Remix dan 💔 Galau, preview
// 30 detik legal dari iTunes). Satu pemutar persisten untuk keduanya.
ROUTES.music = async () => {
  await musicInit();
  $('#page').innerHTML = page('🎵 MUSIK', 'Lagu MP3-mu + lagu tren TikTok — diputar di perangkatmu, tanpa diunggah ke server.', `
  <div class="panel"><h3>🎧 SEDANG DIPUTAR</h3><div id="music-now"></div></div>
  <div class="panel"><h3>🎵 LAGU KAMU (MP3)</h3>
    <p class="muted small">Import lagu sendiri dari perangkatmu. Lagu tersimpan di perangkat ini saja (IndexedDB) — tidak diunggah ke server, tidak bisa didengar pemain lain.${('indexedDB' in window) ? '' : ' Perangkat ini tidak mendukung IndexedDB, jadi lagu hanya tersimpan selama sesi ini — pilih ulang filenya setelah refresh.'}</p>
    <div class="row"><button class="btn-gold" id="music-add" type="button">+ Tambah MP3</button>
    <button class="btn-ghost" id="music-toggle-enabled" type="button">${musicEnabled() ? '🔊 Musik latar: NYALA' : '🔇 Musik latar: MATI'}</button></div>
    <input type="file" id="music-file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" multiple hidden>
    <div id="music-user-list" style="margin-top:12px"></div>
  </div>
  <div class="panel"><h3>🔥 LAGU TREN TIKTOK</h3>
    <p class="muted small">Disediakan admin — dikurasi ${TRENDING_CURATED}. Preview 30 detik (iTunes), bukan lagu penuh. Ketuk ▶ untuk dengar preview, atau “TikTok ↗” untuk cari lagu lengkapnya di TikTok.</p>
    ${musicTrendHtml()}
  </div>`);
  $('#music-add').onclick = () => $('#music-file').click();
  $('#music-file').onchange = (e) => { const files = e.target.files; e.target.value = ''; if (files && files.length) musicAddFiles(files); };
  $('#music-toggle-enabled').onclick = (e) => {
    const on = !musicEnabled();
    setMusicEnabled(on);
    e.target.textContent = on ? '🔊 Musik latar: NYALA' : '🔇 Musik latar: MATI';
    toast(on ? 'Musik latar dinyalakan.' : 'Musik latar dimatikan.');
  };
  $('#page').querySelectorAll('[data-music-kind]').forEach((b) => { b.onclick = () => musicPlayTrack(b.dataset.musicKind, b.dataset.musicId); });
  renderMusicNowPlaying(); renderMusicList(); renderMusicMini();
};
let reportMessageId = null;
let reportReason = null;
function openReport(messageId) {
  reportMessageId = messageId;
  reportReason = null;
  $$('#report-reasons button').forEach((b) => b.classList.remove('selected'));
  $('#report-details').value = '';
  $('#report-modal').hidden = false;
}
$$('#report-reasons button').forEach((b) => b.onclick = () => {
  $$('#report-reasons button').forEach((x) => x.classList.remove('selected'));
  b.classList.add('selected');
  reportReason = b.dataset.reason;
});
$('#report-cancel').onclick = () => { $('#report-modal').hidden = true; };
document.addEventListener('keydown', (e) => {
  // v7.0.35 (Lane 9, poles onboarding): Escape menutup pop-up tutorial —
  // sama seperti tombol ✕ / klik latar (v5.7.13): menandai tutorial
  // selesai di server (POST /api/tutorial/done), jadi tidak muncul lagi
  // di login berikut; replay tetap bisa dari Buku Panduan / Pengaturan.
  // Modal tutorial paling atas: tangani dulu lalu berhenti, supaya
  // Escape yang sama tidak ikut menutup drawer/popover di bawahnya.
  // Referensi: ARIA Authoring Practices Guide (pola dialog modal —
  // Escape menutup dialog) + https://knowledge.evinced.com/web/web-validations/modal-dismissed-on-esc
  if (e.key === 'Escape' && !$('#tutorial-modal')?.hidden) { finishTutorial('close'); return; }
  if (e.key === 'Escape' && !$('#report-modal').hidden) $('#report-modal').hidden = true;
  // Tahap 3: drawer juga bisa ditutup dengan Escape (sebelumnya hanya modal).
  if (e.key === 'Escape' && $('#drawer').classList.contains('open')) closeDrawer();
  // Rombak UI: popover penjelasan (energi / kelelahan) juga ditutup Escape.
  if (e.key === 'Escape' && $('#popover-root')?.children.length) closePopover();
});
$('#report-submit').onclick = async () => {
  if (!reportReason) { toast('Pilih alasan laporan dulu.'); return; }
  try {
    await post('/api/chat/report', { message_id: reportMessageId, reason: reportReason, details: $('#report-details').value.trim() });
    $('#report-modal').hidden = true;
    toast('Laporan dikirim ke moderator.');
  } catch (e) { toast(e.message); }
};
$('#report-modal').addEventListener('click', (e) => { if (e.target.id === 'report-modal') e.target.hidden = true; });

// ---------- MODAL PENGUMUMAN UPDATE ("Apa yang Baru", Tahap 4) ----------
// Sekali per sesi login: bila ada pengumuman yang belum dibaca, tampilkan
// yang terbaru sebagai modal. "SUDAH DIBACA" menandai dibaca di server;
// "NANTI" hanya menutup (muncul lagi di sesi berikut). Akun banned tidak
// mendapat modal ini.
let __announceShown = false;
async function maybeShowAnnouncement() {
  if (__announceShown || ME?.user?.is_banned) return;
  __announceShown = true;
  let data;
  try { data = await api('/api/announcements'); } catch { return; }
  const unread = (data.announcements || []).filter((a) => !a.read);
  if (!unread.length) return;
  // Tutorial awal lebih dulu (v5.2.0): bila overlay tutorial sedang
  // terbuka, pengumuman tidak menumpuk di atasnya — muncul lagi di sesi
  // berikut karena belum ditandai dibaca.
  if (!$('#tutorial-modal')?.hidden) return;
  const a = unread[0]; // terbaru dulu (server mengurutkan DESC)
  $('#announce-modal-sub').textContent = `Update #${a.num} · ${fmtDate(a.created_at)} — ${a.title}`;
  $('#announce-modal-body').textContent = a.body;
  $('#announce-modal').hidden = false;
  $('#announce-modal-read').onclick = async () => {
    try { await post('/api/announcements/read', { id: a.id }); } catch { /* abaikan */ }
    $('#announce-modal').hidden = true;
    await refreshMe();
  };
  $('#announce-modal-later').onclick = () => { $('#announce-modal').hidden = true; };
  $('#announce-modal').addEventListener('click', (e) => { if (e.target.id === 'announce-modal') e.target.hidden = true; }, { once: true });
}

// ---------- TUTORIAL AWAL (overlay pemain baru, v5.2.0) ----------
// Muncul OTOMATIS saat login pertama setelah registrasi — HANYA bila
// citizens.tutorial_done = 0 (warga lama di-backfill 1 saat migrasi, jadi
// tidak pernah melihatnya). Tur 7 langkah tentang loop inti game; tiap
// langkah mengarahkan halaman ke konteksnya (modal tetap di atas, di luar
// #page). "Lewati" SELALU terlihat; selesai ATAU lewati sama-sama menutup
// permanen (POST /api/tutorial/done, tersimpan di server — login di
// perangkat lain tetap tidak melihatnya). Overlay TIDAK memaksa 20 tugas
// Kronik — hanya memperkenalkan awal permainan dan mengarahkan ke Kronik.
let __tutorialShown = false;
async function finishTutorial(via) {
  // Pemain BARU (tutorial_done masih 0) = login pertama: begitu tutorial
  // selesai, tawarkan unduh aplikasi (v7.0.50). Pemain lama yang memutar
  // ulang tutorial (tutorial_done sudah 1) tidak ditawari lagi.
  const wasFirstTime = !ME?.citizen?.tutorial_done;
  // Penanda selesai HARUS sampai ke server — bila POST pertama gagal
  // (mis. jaringan/VPS lambat), coba sekali lagi; tanpa ini, flag di
  // server tetap 0 dan pop-up muncul lagi di login berikutnya (v5.7.13).
  try { await post('/api/tutorial/done', { via }); }
  catch { try { await post('/api/tutorial/done', { via }); } catch { /* tutup tetap jalan walau server gagal */ } }
  if (ME?.citizen) ME.citizen.tutorial_done = 1;
  $('#tutorial-modal').hidden = true;
  if (wasFirstTime) { __tutorialJustFinished = true; maybeShowDownloadOffer(); }
}
// ---------- POP-UP DONASI TIAP 3 JAM (v6.0.34, transparansi donasi) ----------
// Sekali per boot (masuk game ATAU reload): bila sudah ≥3 jam sejak pop-up
// terakhir kali DITAMPILKAN atau DITUTUP, tampilkan modal donasi — kecuali
// pemain sedang di #/donasi, tutorial/pengumuman sedang tampil, atau mode
// tes (jsdom: userAgent mengandung 'jsdom' — suite DOM mem-boot aplikasi
// sungguhan dan modal yang muncul sendiri akan mengacaukan tes lain).
// localStorage `parlementer_donasi_popup_last` (timestamp ms, per perangkat).
// Timestamp dicatat saat DITAMPILKAN dan saat DITUTUP — keduanya me-reset
// hitungan 3 jam. Modal selalu bisa ditutup; tidak pernah memblokir game.
const DONASI_POPUP_KEY = 'parlementer_donasi_popup_last';
const DONASI_POPUP_MS = 3 * 60 * 60 * 1000;
let __donasiPopupShown = false;
function donasiPopupTestMode() {
  try { return /jsdom/i.test(navigator.userAgent || ''); } catch { return false; }
}
function maybeShowDonationPopup() {
  if (__donasiPopupShown || donasiPopupTestMode()) return;
  __donasiPopupShown = true;
  try {
    const slug = (location.hash || '').replace(/^#\/?/, '').split('/')[0] || 'dashboard';
    if (slug === 'donasi') return;
    if (!$('#tutorial-modal')?.hidden) return;
    if (!$('#announce-modal')?.hidden) return;
    const last = Number(localStorage.getItem(DONASI_POPUP_KEY) || 0);
    if (last && Date.now() - last < DONASI_POPUP_MS) return;
    const m = $('#donasi-modal');
    if (!m) return;
    const close = () => {
      try { localStorage.setItem(DONASI_POPUP_KEY, String(Date.now())); } catch { /* abaikan */ }
      m.hidden = true;
    };
    try { localStorage.setItem(DONASI_POPUP_KEY, String(Date.now())); } catch { /* abaikan */ }
    m.hidden = false;
    $('#donasi-modal-go').onclick = () => { close(); location.hash = '#/donasi'; };
    $('#donasi-modal-later').onclick = close;
    $('#donasi-modal-close').onclick = close;
    m.addEventListener('click', (e) => { if (e.target.id === 'donasi-modal') close(); }, { once: true });
  } catch { /* pop-up promo tidak boleh merusak boot */ }
}
// ---------- POP-UP UNDUH APLIKASI SAAT LOGIN PERTAMA (v7.0.50) ----------
// Muncul SEKALI, tepat setelah pemain BARU menyelesaikan tutorial awal
// (login pertama setelah registrasi): modal penawaran unduh aplikasi
// Android (APK, Google Drive publik). BUKAN untuk warga lama (tutorial
// mereka sudah selesai jauh sebelum fitur ini ada) dan BUKAN saat tutorial
// diputar ulang — pemicunya __tutorialJustFinished yang hanya disetel di
// finishTutorial() bila tutorial_done masih 0 saat tutorial ditutup.
// Penanda "sudah ditawari" di localStorage per akun
// `parlementer_download_offered_<userId>` (pola yang sama dengan
// `parlementer_starter_hide` / `parlementer_donasi_popup_last` —
// per perangkat; tanpa migrasi skema). Menutup dengan cara APA PUN
// (unduh, Nanti dulu, ✕, klik latar) = sudah ditawari — tidak muncul
// lagi. Mode tes (jsdom) tidak pernah menampilkan pop-up ini, sama
// seperti pop-up donasi, supaya suite DOM tidak terganggu modal yang
// muncul sendiri. Tombol permanen "Unduh Aplikasi" ada di drawer
// (grup BANTUAN) untuk yang melewatkan penawaran pertama.
const DOWNLOAD_OFFER_KEY_PREFIX = 'parlementer_download_offered_';
let __downloadOfferShown = false;
let __tutorialJustFinished = false;
function downloadOfferKey() {
  const id = ME?.user?.id;
  return id ? DOWNLOAD_OFFER_KEY_PREFIX + id : null;
}
function maybeShowDownloadOffer() {
  if (__downloadOfferShown || donasiPopupTestMode()) return;
  if (!__tutorialJustFinished) return;
  // Hanya di dashboard (tempat login pertama mendarat) — jangan membajak
  // halaman lain; route() memanggil lagi tiap pindah halaman.
  const h = location.hash || '#/dashboard';
  if (h !== '#/dashboard' && h !== '#/' && h !== '') return;
  if (!$('#tutorial-modal')?.hidden) return;
  if (!$('#announce-modal')?.hidden) return;
  if (!$('#donasi-modal')?.hidden) return;
  const key = downloadOfferKey();
  if (!key) return;
  try { if (localStorage.getItem(key) === '1') return; } catch { /* abaikan */ }
  const m = $('#download-modal');
  if (!m) return;
  __downloadOfferShown = true;
  // Catat saat DITAMPILKAN juga (bukan hanya saat ditutup) — pola yang
  // sama dengan pop-up donasi: pemain yang menutup tab saat modal terbuka
  // tetap terhitung sudah ditawari.
  try { localStorage.setItem(key, '1'); } catch { /* abaikan */ }
  const close = () => {
    try { localStorage.setItem(key, '1'); } catch { /* abaikan */ }
    m.hidden = true;
  };
  // Anchor #download-modal-go href-nya sudah mengarah ke Drive (target
  // _blank) — klik tetap menandai sudah ditawari + menutup modal.
  $('#download-modal-go').onclick = () => { close(); };
  $('#download-modal-later').onclick = close;
  $('#download-modal-close').onclick = close;
  m.addEventListener('click', (e) => { if (e.target.id === 'download-modal') close(); }, { once: true });
  m.hidden = false;
}
function maybeShowTutorial() {
  if (__tutorialShown || ME?.user?.is_banned) return;
  if (!ME?.citizen || ME.citizen.tutorial_done) return;
  // Hanya muncul otomatis di dashboard (tempat login pertama mendarat) —
  // jangan membajak pemain yang sedang bekerja di halaman lain (mis.
  // mengunggah foto perusahaan): route() memanggil lagi tiap pindah
  // halaman, jadi tutorial tetap muncul begitu ia sampai di dashboard.
  const h = location.hash || '#/dashboard';
  if (h !== '#/dashboard' && h !== '#/' && h !== '') return;
  __tutorialShown = true;
  if (typeof showTutorial === 'function') showTutorial();
}
// Tombol-tombol modal tutorial (langkah + Kembali + titik progres)
// tinggal di modul tutorial.js (ambang 10.445 baris app.js).
if (typeof wireTutorialButtons === 'function') wireTutorialButtons();

// ---------- ROUTE KHUSUS: press/:id & chat sub-room ----------
const _route = route;
route = function () {
  const hash = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [slug, arg] = hash.split('/');
  if (slug === 'press' && arg && !isNaN(Number(arg))) { renderArticle(Number(arg)).catch((e) => { $('#page').innerHTML = `<div class="panel"><p>${esc(e.message)}</p></div>`; }); return; }
  if (slug === 'press' && arg === 'league') { ROUTES['press/league'](); return; }
  if (slug === 'press' && arg === 'new') { ROUTES['press/new'](); return; }
  if (slug === 'chat' && arg && !chatTabs().some(([r]) => r === arg) && arg !== 'parliament' && arg !== 'partai' && !arg.startsWith('war_') && !arg.startsWith('party_')) { location.hash = '#/chat'; return; }
  _route();
};
