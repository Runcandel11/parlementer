// Aturan main Parlementer — angka-angka inti (diadaptasi dari mekanik referensi).

// VERSI game (semver; aturan pemilik 27 Nov 2026): update kecil +0.0.1,
// sedang +0.1, besar +1. Versi saat ini v2.1.3 (travel, kecil);
// update sedang v2.2.0 = landing + profil/ADMIN + kartu wilayah abu-abu +
// perbaikan login (bcrypt pindah ke worker). Update kecil v2.2.1 =
// perbaikan upload foto (terima file tanpa tipe MIME + pesan error jujur).
// Update kecil v2.2.2 = Pekerjaan menurut lokasi (default hanya lowongan
// wilayah sendiri; wilayah lain terpisah + tombol LIHAT WILAYAH).
// Update kecil v2.2.3 = perbaikan upload foto ronde 2: gerbang tipe/ekstensi
// dihapus, decode lewat <img> jadi satu-satunya penjaga format (avatar,
// sampul, dan gambar inline artikel).
// Update sedang v2.3.0 = timing emas pasar: buy-order tanpa escrow — pembeli
// baru dipotong saat penjual memenuhi order (sell-to-order), bukan saat
// order dipasang; batal order tanpa refund.
// Update kecil v2.3.1 = rapikan UI atas + ikon: HUD geser ke kanan
// (padding kiri 16px di HP), kolom kiri HUD seragam 38px (36px di HP),
// semua ikon di tengah dengan flex (HUD, drawer, peti, tutup drawer).
// Update sedang v2.5.0 = peta besar ala Parlamentum: peta geografis SVG
// dari REGION_COORDS (wilayah tanpa negara = kaca abu-abu + "?"; warna
// negara deterministik per negara), penanda KAMU, "Cari wilayah...",
// panel bawah POLITIK · NEGARA, zoom; kunjungan ke peta menandai tugas
// kronik 'map' selesai.
// Update BESAR v3.0.0 = sistem kredit skor (saran LIO, tiket #7): semua
// warga mulai 100; laporan chat yang TERBUKTI benar oleh admin menurunkan
// skor penulis pesan −10; skor pulih +1/hari (malas, dari waktu berlalu);
// makin rendah skor makin banyak batasan (pers <80, partai <60, pasar
// <40, chat/DM <20); skor 0 = akun dibanned otomatis (bisa banding,
// unban mengembalikan skor ke 50).
// Update sedang v3.1.0 = batch fitur tiket (saran LIO + Vincent, 28 Nov
// 2026): ubah penawaran pasar; XP shift proporsional + target level
// ratusan; XP ×2 jam 16:00–20:00 WIB; konvoi dibayar bahan (bukan emas);
// minuman energi 0,10 emas/kaleng (+1 energi); tab notifikasi; daftar
// pemain yang diblokir; inventaris lengkap di dashboard; foto profil
// mengikuti aspek asli galeri.
// Update MAYOR v4.0.0 = Tahap 6 master overhaul (28 Nov 2026): sistem
// militer (rekrut unit, perawatan harian, pengali kerusakan perang);
// kepemilikan wilayah (perang yang dimenangkan mengubah pengendali —
// pajak pasar wilayah taklukan mengalir ke panglima perang); rantai
// produksi penuh (semua perusahaan butuh bahan baku); reputasi dagang;
// demografi wilayah; event dunia mingguan.
// Update sedang v4.1.0 = Tahap 7 master overhaul — INTEGRASI (28 Nov 2026):
// satu sumber kebenaran untuk angka yang dipakai di banyak tempat (pajak
// impor dari kolom negara, pajak shift ikut event dunia, jeda latihan,
// klaim harian, durasi pemilu, jeda chat, TTL valas, biaya pemberontakan,
// slot konvoi, hari dunia); misi harian + kronik pindah dari JSON TEXT ke
// tabel relasional; Pendidikan akhirnya punya efek nyata (jeda latihan
// −5% per level); teks janji palsu dihapus (tagline Deluxe, deskripsi
// Ekonomi/Premium); README + docs/ARSITEKTUR.md disinkronkan.
// Update sedang v4.2.0 = Tahap 8 master overhaul — STRESS TEST + QA
// (28 Nov 2026, tahap TERAKHIR overhaul): race ensureElections diperbaiki
// (INSERT atomik + indeks unik parsial — pemilu ganda tidak mungkin lagi);
// views artikel dihitung 1× per warga per artikel per hari (refresh tidak
// lagi menggembungkan skor Liga Pers); skenario tick penuh + alur pemain
// baru dites end-to-end; stress test lokal 50 VU (490 req/dtk, p95 7 ms,
// 0 error) + uji pemulihan SIGKILL (snapshot identik, tick tepat 1 hari).
// Ditampilkan di footer (landing + drawer) dan dikirim API /api/world + /api/me.
// Update sedang v4.3.0 = status online per warga (saran LIO, 28 Nov 2026):
// profil + daftar Level Tertinggi menampilkan "● Online" bila warga aktif
// dalam 5 menit terakhir, atau "Terakhir online X jam Y menit lalu" bila
// offline; ambang 5 menit jadi satu konstanta ONLINE_WINDOW_MS di bawah,
// dipakai juga countOnline() di api-core.js (dulu literal tersendiri).
// Update kecil v4.3.1 = bottom navigation di HP (saran ricky.s888 via
// Threads, 28 Nov 2026): menu utama di bawah layar ala Rival Regions.
// Update kecil v4.3.2 = hilangkan USD di Perang & Militer, tampil Rupiah
// (tiket LIO, 28 Nov 2026): dashboard + halaman militer + notifikasi
// desersi + pesan error rekrut.
// Update kecil v4.3.3 = hitung penerima Hadiah Massal di atas 100 pemain
// (laporan Khalid, 28 Nov 2026): GET /api/admin/players kini membawa
// total + eligible (COUNT tanpa LIMIT), panel pakai angka itu.
// Update kecil v4.3.4 = perbaikan eksploitasi XP + rollback (insiden
// 28 Nov 2026): migrateXpScale yang mengalikan XP ×20 di setiap kenaikan
// versi dihapus; rollback satu kali (skema 18) mengembalikan XP yang
// terinflasi ×160.000 — pemain yang terkena berakhir di Level 10
// (lantai), kecuali level legit-nya sudah >= 10; payout referral tidak
// dibatalkan, klaim achievement level > 10 palsu dikembalikan.
// Update sedang v4.4.0 = menu "Nonton Iklan" berhadiah (AdinPlay, perintah
// pemilik 28 Nov 2026): tiap iklan video yang ditonton sampai selesai
// memberi +30 emas, tanpa batas harian; token tontonan satu kali pakai
// + jeda minimum antar grant sebagai anti-spam.
// Update sedang v4.5.0 = perbaikan bug roti Premium + jatah roti Premium
// 25/hari + perbaikan teks meluber (Buku/Notifikasi/countdown) + kerja
// otomatis Premium 24 jam yang jalan di server walau aplikasi ditutup.
// Update kecil v4.5.1 = tombol Nonton Iklan di top bar + dompet HUD jadi
// dua pill uang+emas yang sejajar (perintah pemilik 28 Nov 2026).
// Update v4.6.1 = hotfix migrasi share_code (28 Nov 2026): indeks unik
// idx_share_code pindah dari schema() ke migrateShareColumns — di schema()
// ia menggagalkan initDb di database lama (Postgres 42703) sehingga server
// crash-loop setelah deploy v4.6.0.
// Update BESAR v5.0.0 = rework ekonomi upah perusahaan (perintah pemilik
// 28 Nov 2026 11:35 WIB): TIDAK ADA batas tetap gaji — gaji maksimal =
// uang (USD) yang sedang dipegang pemilik perusahaan; gaji karyawan
// DIPOTONG dari uang pemilik (bukan dicetak sistem); gantinya pemilik
// dapat material dari tiap shift karyawan (bonus shift); lowongan bergaji
// absurd hasil exploit di-rollback (migrasi clamp). Plus perbaikan bug
// share link: shareStatsFor tidak lagi memakai `? IS NULL` (Postgres
// 42P18 — hanya gagal di live, lolos di SQLite).
export const VERSION = '8.0.66';
// --- Gelar Pemain / name tag (v6.0.26) ---
// Gelar = teks kosmetik yang ditetapkan ADMIN secara manual per pemain
// (bukan otomatis, bukan hadiah pembelian) — tanpa efek gameplay apa pun.
// Preset cepat di panel admin; input bebas tetap dibatasi 30 karakter.
export const TITLE_MAX_LEN = 30;
export const TITLE_PRESETS = ['Sultan 1', 'Sultan 2', 'Sultan 3', 'Pendiri', 'Legenda', 'Veteran'];
// --- Iklan berhadiah AdinPlay (v4.4.0) ---
// Property ID AdinPlay (AIP ID) — SATU tempat. Kosong = iklan belum
// aktif: menu menampilkan "segera hadir" dan TIDAK ada iklan yang
// ditampilkan atau hadiah yang diberikan. Pemilik mengisi ID ini setelah
// mendaftar di adinplay.com. ID ini BUKAN rahasia (tampil di sumber halaman
// di semua integrasi AdinPlay) — tapi tetap jangan disebar ke mana-mana.
// Tes boleh menyuntik lewat env ADINPLAY_PROPERTY_ID (lihat bawah).
export const ADINPLAY_PROPERTY_ID = process.env.ADINPLAY_PROPERTY_ID || '';
// Hadiah per iklan yang ditonton sampai selesai: +30 emas, TANPA batas
// harian (perintah pemilik 28 Nov 2026 — jangan tambahkan cap harian).
export const AD_REWARD_GOLD = 30;
// Token tontonan: berlaku 5 menit sejak diterbitkan, satu kali pakai.
export const AD_TOKEN_TTL_MS = 5 * 60 * 1000;
// Jeda minimum antar grant iklan per pemain (anti-skrip): 30 detik sejak
// grant terakhir. Bukan cap harian — pemain tetap bisa menonton tanpa
// batas, hanya tidak bisa membanjiri server dengan panggilan beruntun.
export const AD_MIN_INTERVAL_MS = 30 * 1000;

// --- Banner iklan AdSense berhadiah (v5.3.0) ---
// Slot unit iklan display AdSense (data-ad-slot) — SATU tempat, dari env
// ADSENSE_BANNER_SLOT. Kosong = banner belum dikonfigurasi: halaman #/ads
// menampilkan placeholder yang jujur dan TIDAK ada hadiah banner.
// PENTING: JANGAN mengarang slot ID — ID asli dibuat di akun AdSense
// (pub-2013457230013617) lewat AdSense → Iklan → Unit iklan, lalu diisi
// ke env. Client ID (ca-pub-...) TIDAK ditulis di sini — klien membaca
// dari tag <script> adsbygoogle yang sudah ada di public/index.html.
// Tes boleh menyuntik lewat env ADSENSE_BANNER_SLOT.
export const ADSENSE_BANNER_SLOT = process.env.ADSENSE_BANNER_SLOT || '';
// --- Banner Monetag In-Page Push berhadiah (v6.0.7) ---
// Zona In-Page Push Monetag "Excited tag" (ID 12375708, situs
// parlementer.my.id — terverifikasi dashboard Monetag 29 Nov 2026).
// Tag zona ini SUDAH terpasang site-wide di <head> public/index.html,
// jadi konstanta ini hanya penanda agar server/klien tahu banner Monetag
// aktif — ID ini BUKAN rahasia (tampil di sumber halaman). Bila zona
// diganti, ubah di sini DAN tag di index.html. Banner aktif bila slot
// AdSense terisi ATAU zona ini terisi; AdSense didahulukan bila keduanya
// ada (jalur AdSense dipertahankan utuh).
export const MONETAG_BANNER_ZONE = '12375708';
// Hadiah per tampilan banner: +15 emas (setengah dari video, perintah
// pemilik 28 Nov 2026).
export const BANNER_REWARD_GOLD = 15;
// (29 Nov 2026, perintah pemilik "max nya dihilangkan") Batas harian
// banner DIHAPUS — hadiah +15 emas per tampilan TANPA batas, sama seperti
// video. Konstanta BANNER_DAILY_CAP (= 10) dihapus; jangan tambahkan cap
// lagi tanpa perintah pemilik. Jeda minimum antar grant (30 detik,
// AD_MIN_INTERVAL_MS) tetap berlaku sebagai anti-skrip.
// Banner harus terlihat di layar minimal 10 detik sebelum hadiah bisa
// diklaim (ditegakkan server dari waktu terbit token + timer klien).
export const BANNER_VIEW_MS = 10 * 1000;

// --- Premium pakai emas + bebas iklan (v6.0.10) ---
// Beli Premium pakai emas: FLAT 100 emas/hari (perintah pemilik 29 Nov
// 2026), minimal 1 hari, total Premium maksimal 365 hari (cap yang sama
// dengan hadiah massal premium). Premium sisa LEBIH DARI 7 hari = bebas
// iklan (tag Monetag tidak dimuat + /api/ads/* ditolak).
export const PREMIUM_GOLD_PER_DAY = 100;
export const PREMIUM_MAX_TOTAL_DAYS = 365;
export const ADS_FREE_MIN_DAYS = 7;
// --- Klaim hadiah iklan Premium tanpa menonton (v6.0.21) ---
// Pemain bebas iklan (Premium sisa > 7 hari) TIDAK bisa menonton iklan,
// tapi boleh mengklaim hadiah iklan TANPA menonton — DUA-DUANYA: video
// +30 emas DAN banner +15 emas (perintah pemilik 29 Nov 2026).
// Batas per jenis (independen): maks 5 klaim/hari kalender UTC +
// jeda minimum 1 jam sejak klaim sejenis terakhir. Ditegakkan server
// (POST /api/ads/premium-claim); /api/ads/* yang lama tetap 403 untuk
// pemain bebas iklan. Jejak audit memakai tabel ad_rewards yang sama
// dengan kind 'premium-video' / 'premium-banner' (tanpa migrasi skema).
export const PREMIUM_CLAIM_DAILY_CAP = 5;
export const PREMIUM_CLAIM_COOLDOWN_MS = 60 * 60 * 1000;

// --- Satuan waktu dasar (Tahap 7) ---
// Satu sumber kebenaran untuk "sehari" dalam milidetik — semua konstanta
// durasi di bawah memakai ini, bukan lagi literal 24*60*60*1000 yang
// tersebar di banyak file.
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

// --- Status online per warga (v4.3.0, saran LIO) ---
// Warga dianggap ONLINE bila last_seen_at (disentuh heartbeat /api/me,
// paling cepat 1×/menit) masih dalam jendela ini. Satu-satunya ambang di
// seluruh game — countOnline(), /api/profile, dan /api/stats memakai
// konstanta yang sama, jangan ada literal 5 menit kedua di tempat lain.
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

// true bila warga aktif dalam ONLINE_WINDOW_MS terakhir. last_seen_at 0 /
// null = belum pernah tercatat → offline.
export function isOnline(lastSeenAt, now = Date.now()) {
  const seen = Number(lastSeenAt || 0);
  return seen > 0 && now - seen < ONLINE_WINDOW_MS;
}

// Format relatif Bahasa Indonesia untuk "terakhir aktif": "baru saja"
// (<10 detik), "45 detik lalu", "3 menit lalu", "2 jam 15 menit lalu",
// "2 jam lalu", "3 hari lalu". null bila belum pernah tercatat (0/null).
export function formatLastSeenId(lastSeenAt, now = Date.now()) {
  const seen = Number(lastSeenAt || 0);
  if (seen <= 0) return null;
  const s = Math.max(0, Math.floor((now - seen) / 1000));
  if (s < 10) return 'baru saja';
  if (s < 60) return s + ' detik lalu';
  if (s < 3600) return Math.floor(s / 60) + ' menit lalu';
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m > 0 ? h + ' jam ' + m + ' menit lalu' : h + ' jam lalu';
  }
  return Math.floor(s / 86400) + ' hari lalu';
}

// Status lengkap satu warga untuk API + UI: flag online + label siap
// tampil ("Online" / "Terakhir online 2 jam lalu" /
// "Belum pernah terlihat online"). last_seen_at mentah tetap dikirim
// terpisah oleh endpoint (untuk hitung mundur/ketelitian di klien).
export function onlineStatus(lastSeenAt, now = Date.now()) {
  const online = isOnline(lastSeenAt, now);
  const rel = formatLastSeenId(lastSeenAt, now);
  return {
    online,
    last_seen_label: online ? 'Online' : (rel ? 'Terakhir online ' + rel : 'Belum pernah terlihat online'),
  };
}

// --- Sistem kredit skor (v3.0.0, saran LIO tiket #7) ---
// Semua warga mulai 100. Laporan chat yang terbukti benar menurunkan skor
// penulis pesan yang dilaporkan. Pulih +1/hari secara malas (settle di
// loadCitizen, pola yang sama seperti regen energi). Skor 0 = banned
// otomatis; unban mengembalikan skor ke 50 (kesempatan kedua).
export const CREDIT_START_SCORE = 100;
export const CREDIT_MAX_SCORE = 100;
export const CREDIT_RECOVERY_PER_DAY = 1;
export const CREDIT_DAY_MS = DAY_MS;
export const CREDIT_DEDUCTION_PROVEN_REPORT = 10;
export const CREDIT_UNBAN_RESET_SCORE = 50;
// Batasan bertingkat — skor minimal untuk tiap aksi (dipakai middleware
// requireCredit di util.js; server yang menegakkan, UI hanya menampilkan).
export const CREDIT_MIN_FOR = { press: 80, party: 60, market: 40, chat: 20 };
export const CREDIT_RESTRICTION_LABELS = {
  press: 'Membuat koran / menerbitkan artikel',
  party: 'Mendirikan partai / mencalonkan di pemilu',
  market: 'Jual-beli di pasar',
  chat: 'Mengirim chat / DM',
};
// Tier tampilan: batas bawah (inklusif) → label + warna + daftar batasan
// yang sedang berlaku di tier itu (kumulatif dari tier di atasnya).
export const CREDIT_TIERS = [
  { min: 80, key: 'baik', label: 'Baik', color: '#3fb950', restrictions: [] },
  { min: 60, key: 'waspada', label: 'Waspada', color: '#d29922', restrictions: ['press'] },
  { min: 40, key: 'terbatas', label: 'Terbatas', color: '#f0883e', restrictions: ['press', 'party'] },
  { min: 20, key: 'diawasi', label: 'Diawasi', color: '#f85149', restrictions: ['press', 'party', 'market'] },
  { min: 1, key: 'kritis', label: 'Kritis', color: '#da3633', restrictions: ['press', 'party', 'market', 'chat'] },
  { min: 0, key: 'banned', label: 'Dibanned', color: '#da3633', restrictions: ['press', 'party', 'market', 'chat'] },
];
export function creditTierFor(score) {
  const s = Math.max(0, Math.min(CREDIT_MAX_SCORE, Number(score ?? CREDIT_START_SCORE)));
  return CREDIT_TIERS.find((t) => s >= t.min) || CREDIT_TIERS[CREDIT_TIERS.length - 1];
}
// Satu objek untuk API (/api/me, profil): skor + tier + batasan yang
// berlaku + skor minimal tiap aksi (supaya UI tidak mengulang angka).
export function creditInfo(score) {
  const tier = creditTierFor(score);
  return {
    score: Math.max(0, Math.min(CREDIT_MAX_SCORE, Number(score ?? CREDIT_START_SCORE))),
    tier: tier.key, label: tier.label, color: tier.color,
    restrictions: tier.restrictions.map((key) => ({ key, label: CREDIT_RESTRICTION_LABELS[key], min: CREDIT_MIN_FOR[key] })),
    minFor: { ...CREDIT_MIN_FOR },
  };
}

export const WA_TOPUP_URL = 'https://wa.me/6285220743283';
export const MINT_RATE = 10; // 1 emas dicetak jadi 10 USD
export const INCOME_TAX = 0.02;
export const IMPORT_TAX = 0.02; // tarif impor BILA pembeli tidak bernegara;
// warga bernegara memakai tarif impor negaranya (country.tax_import,
// baca lewat getImportTaxRate di api-civic.js — Tahap 7).
export const MIN_OFFER_QTY = 10;
// Penawaran valas kedaluwarsa setelah 72 jam (Tahap 7: dulu literal di
// api-core.js; satu konstanta supaya TTL tidak berbeda di dua tempat).
export const FX_OFFER_TTL_MS = 72 * DAY_MS;
// v8.0.66: sisa minimum penawaran VALAS agar dihitung sebagai harga
// terbaik — penawaran yang nyaris habis ("sisa debu", di bawah 1 emas)
// tidak lagi menentukan harga jual/beli terbaik maupun kurs tengah emas
// (goldFxMidRate): harga ekstrem dari 0,01 emas yang tersisa sempat
// menggeser harga emas Sensus Dunia, pajak kendaraan, dan acuan bank
// padahal nyaris tidak ada emas yang bisa diperdagangkan di harga itu.
// Buku pesanan (daftar penawaran) tetap menampilkan semua penawaran
// terbuka — hanya agregat "terbaik" + kurs tengah yang mengabaikan debu.
export const FX_MIN_LIQUID_GOLD = 1;

// XP: naik level butuh level*100 XP (level 1 -> 100 XP, level 2 -> 200 XP,
// dst. — RATUSAN, bukan puluhan; permintaan LIO tiket #22, 28 Nov 2026).
// Skala lama level*5 (5/10/15...) dikali 20; semua sumber XP ikut dikali
// 20 supaya kecepatan naik level TIDAK berubah (level N tetap butuh
// level*5 giliran penuh). Migrasi v14 mengalikan XP tersimpan pemain lama
// ×20 agar progres mereka tidak hilang.
export function xpForLevel(level) { return level * 100; }

// Emas tiap naik level (v5.7.15, saran tiket ronde 17:46 WIB): setiap naik
// level, pemain mendapat emas = 5 × level BARU (Lv2 = 10, Lv3 = 15,
// Lv4 = 20, ...). Hanya untuk level-up SETELAH batch ini live — TIDAK
// berlaku surut (grant terjadi di addXp saat level naik, bukan dari level
// yang sudah dicapai). Satu sumber: addXp di api-core.js.
export const LEVEL_UP_GOLD_PER_LEVEL = 5;
export function levelUpGoldFor(newLevel) { return LEVEL_UP_GOLD_PER_LEVEL * newLevel; }

// Biaya ganti nama + singkatan partai (v5.7.15): 50 emas per perubahan
// (satu panggilan rename = satu perubahan, nama dan/atau singkatan).
export const PARTY_RENAME_COST_GOLD = 50;

// Ambang "lama tidak aktif" (v5.7.15, saran tiket ronde 17:46 WIB):
// warga yang last_seen_at-nya sudah ≥ 7 hari (atau 0 = belum pernah
// tercatat) masuk daftar tidak aktif di Statistik. Satu sumber dengan
// ONLINE_WINDOW_MS (5 menit) — definisi ini dicatat di docs/ARSITEKTUR.md.
export const INACTIVE_AFTER_MS = 7 * DAY_MS;

export function xpGainForShift() { return 20; }

// XP shift PROPORSIONAL dengan energi yang dipakai (tiket #22): shift
// 50 energi -> 10 XP, shift 1 energi -> minimal 1 XP (tetap nambah, bukan
// 0). Pembulatan floor, konsisten dengan hadiah shift. Jam ganda
// 16:00–20:00 WIB (perintah pemilik 3 Des 21:06 WIB, dulu 00:00–01:00,
// tiket #21): XP shift ×2.
export function isDoubleXpHour(now = Date.now()) {
  const wibHour = (new Date(now).getUTCHours() + 7) % 24;
  return wibHour >= 16 && wibHour < 20;
}
export function xpGainForShiftEnergy(usedEnergy, now = Date.now()) {
  const base = Math.max(1, Math.floor(xpGainForShift() * usedEnergy / 100));
  return isDoubleXpHour(now) ? base * 2 : base;
}

// XP 2× untuk pemain level 1–9 (keputusan pemilik 29 Nov 2026, 22:25 WIB):
// XP nambah lama itu by design dan dibiarkan untuk level 10+; pemain baru
// (level 1–9) mendapat XP 2× dari SEMUA sumber (shift, latihan, pasokan
// harian, dilema harian) supaya progres awal lebih cepat. Dievaluasi dari
// level SAAT XP diberikan (bukan level setelah naik) — pemain yang naik
// dari 9 ke 10 di tengah pemberian tetap dapat 2× untuk pemberian itu.
// Menumpuk dengan jam ganda ×2 dan Festival ×1,5 (diterapkan sebelum
// addXp dipanggil, jadi total bisa ×6 di jam ganda + festival).
export const LOW_LEVEL_XP_MAX_LEVEL = 9;
export const LOW_LEVEL_XP_MULT = 2;
export function xpMultForLevel(level) { return level <= LOW_LEVEL_XP_MAX_LEVEL ? LOW_LEVEL_XP_MULT : 1; }

// Kelelahan menurunkan hasil kerja: mulai 10.000 (×0,75), 15.000 (×0,5).
// Berlaku untuk gaji USD maupun upah bahan mentah.
export function fatigueMult(fatigue) {
  if (fatigue >= 15000) return 0.5;
  if (fatigue >= 10000) return 0.75;
  return 1;
}

// Kursi lowongan ADMIN: TIDAK TERBATAS jumlah pekerjanya (perintah
// pemilik 27 Nov 2026 — lowongan ADMIN ada di semua 17 wilayah tanpa
// batas pekerja). Diwujudkan sebagai angka kursi yang sangat besar
// (1.000.000) + pengecualian kursi di apply/quit + tampilan "Tanpa batas
// kursi" di UI — bukan kursi tak hingga di skema, supaya CHECK
// seats_taken <= seats tetap berlaku dan statistik kursi tidak meledak
// (GET /api/jobs mengecualikan kursi ADMIN dari jumlah kursi kosong).
export const ADMIN_JOB_SEATS = 1000000;

// Gaji shift: 100 energi = 1 shift penuh.
// Gaji dasar per 10 energi 4,80 USD + bonus Ekonomi (0,30 USD per level Ekonomi per 10 energi).
// Contoh referensi: shift penuh ~48 USD sebelum pajak.
// taxRate bisa di-override tarif UU yang berlaku (country.tax_income / 100);
// default = INCOME_TAX (2%) bila pemanggil tidak memberi tarif.
export function shiftSalary(baseSalary, economyAttr, fatigue, taxRate = INCOME_TAX) {
  const mult = fatigueMult(fatigue);
  const gross = baseSalary * (1 + 0.03 * economyAttr) * mult;
  return { gross, net: gross * (1 - taxRate), tax: gross * taxRate };
}

// ---------- MATA UANG DAERAH (v7.0.25) ----------
// Tiap WILAYAH punya mata uang sendiri. Kode = inisial nama wilayah +
// "Rp". Aturan penentuan kode (deterministik, dihitung dari nama wilayah
// di DB — dipakai seed + migrasi + tes):
//   1. Pecah nama jadi kata-kata; abaikan kata generik "Kepulauan"
//      (awalan geografis yang tidak membedakan wilayah — hanya
//      Kepulauan Riau yang memakainya; pemilik menyebutnya "Riau" → RRp).
//   2. Kode dasar = huruf pertama tiap kata (kapital) + "Rp".
//      Riau → RRp, Jakarta → JRp, Jawa Barat → JWRp.
//   3. Bila kode dasar bertabrakan antar wilayah (diurutkan id menaik,
//      yang lebih dulu mendapat kode dasar), wilayah berikutnya
//      memperpanjang huruf pertama dengan huruf berikutnya dari kata
//      pertama sampai unik: Jawa Timur → JaTRp (bentrok JTRp milik
//      Jawa Tengah), Sulawesi Selatan → SuSRp (bentrok SSRp milik
//      Sumatera Selatan), Sulawesi Utara → SuURp (bentrok SURp milik
//      Sumatera Utara).
//   Pengecualian: "Jawa Barat" → JWRp DITETAPKAN LANGSUNG oleh pemilik
//   (bukan JBRp dari inisial) — lihat REGION_CURRENCY_OVERRIDES.
// Daftar akhir 17 wilayah (lihat docs/ARSITEKTUR.md): RRp, JRp, JWRp,
// JTRp, JaTRp, SURp, SBRp, SSRp, KBRp, KTRp, KSRp, SuSRp, SuURp, BRp,
// NTBRp, NTTRp, PRp.
export const CURRENCY_CODE_SKIP_WORDS = ['Kepulauan'];
// Kode yang ditetapkan langsung oleh pemilik (mengalahkan aturan inisial).
export const REGION_CURRENCY_OVERRIDES = { 'Jawa Barat': 'JWRp' };
export function regionCurrencyCode(name, taken = new Set()) {
  const override = REGION_CURRENCY_OVERRIDES[name];
  if (override) return override;
  const words = String(name || '').split(/\s+/).filter(Boolean)
    .filter((w) => !CURRENCY_CODE_SKIP_WORDS.includes(w));
  if (!words.length) return 'Rp';
  const initials = words.map((w) => w[0].toUpperCase()).join('');
  let code = initials + 'Rp';
  let k = 1;
  while (taken.has(code) && k < words[0].length) {
    k += 1;
    code = words[0].slice(0, k) + initials.slice(1) + 'Rp';
  }
  return code;
}
// NILAI TUKAR (kurs): 1 unit mata uang daerah = rate Rupiah. Kurs
// dihitung dari KEADAAN KOTA — kondisi kota itulah nilai inflasinya:
// kota yang ramai/produktif/kaya → mata uangnya KUAT (rate tinggi,
// harga lokal lebih murah dalam Rupiah); kota sepi → mata uang LEMAH
// (rate rendah = inflasi lokal tinggi, butuh lebih banyak unit lokal
// untuk nilai Rupiah yang sama).
//   indeks_kota = Σ bobot × faktor_ternormalisasi
//   rate = indeks_kota / 100, dijepit [0,20 ... 3,00]
// Faktor (ternormalisasi terhadap RATA-RATA seluruh wilayah, ×100,
// dijepit [0, 200]; rata-rata 0 → netral 100):
//   - populasi (domisili, 25%), produksi harian perusahaan (20%),
//     kas negara pemilik wilayah (20%; tanpa negara → 50),
//     aktivitas pasar 7 hari (transaksi selesai, 15%),
//     pendidikan wilayah (10%), skor kota bawaan (10%).
export const CITY_INDEX_WEIGHTS = { pop: 0.25, production: 0.20, treasury: 0.20, market: 0.15, education: 0.10, cityScore: 0.10 };
export const CITY_INDEX_MIN = 20;
export const CITY_INDEX_MAX = 300;
export const REGION_RATE_MIN = 0.20; // = CITY_INDEX_MIN / 100
export const REGION_RATE_MAX = 3.00; // = CITY_INDEX_MAX / 100
export const NO_COUNTRY_TREASURY_SCORE = 50;
export function normalizeCityFactor(value, avg) {
  if (!(avg > 0)) return 100;
  return Math.max(0, Math.min(200, ((Number(value) || 0) / avg) * 100));
}
export function computeCityIndex(f) {
  const w = CITY_INDEX_WEIGHTS;
  const idx = w.pop * (f.pop ?? 100) + w.production * (f.production ?? 100)
    + w.treasury * (f.treasury ?? 100) + w.market * (f.market ?? 100)
    + w.education * (f.education ?? 100) + w.cityScore * (f.cityScore ?? 100);
  return Math.max(CITY_INDEX_MIN, Math.min(CITY_INDEX_MAX, idx));
}
export function regionRateFromIndex(cityIndex) {
  return Math.round(Math.max(REGION_RATE_MIN, Math.min(REGION_RATE_MAX, cityIndex / 100)) * 10000) / 10000;
}
// v7.0.46 UANG DAERAH SEBAGAI MATA UANG PEGANGAN (perintah pemilik 1 Des
// 2026 ~10:18 WIB, "benerin bro"): pemain TIDAK LAGI memegang Rupiah.
// Saldo tersimpan dalam UNIT LOKAL mata uang daerah wilayahnya — kolom
// citizens.usd DIPAKAI ULANG untuk menampung unit lokal (nama kolomnya
// sudah bohong sejak lama, jadi tidak diganti; semua pemakai baru WAJIB
// baca komentar ini). Rp hanya nilai acuan awal: nilai Rupiah kekayaan =
// saldo_lokal × kurs_wilayah (kurs = Rp per 1 unit lokal, bergerak tiap
// daily tick → kekayaan bisa menyusut/naik terhadap Rupiah =
// inflasi/deflasi). Kurs A→B via Rp (live v7.0.43, tidak berubah).
// Migrasi 1:1 di kurs migrasi (migrateLocalCurrency, db.js): saldo Rp lama
// ÷ kurs → unit lokal, jadi tidak ada yang untung/rugi. Emas tetap emas.
// Semua jumlah acuan (harga, gaji, pajak, treasury, tarif deposito) tetap
// dalam USD (1 USD = Rp18.300, RP_PER_USD di util.js) dan dikonversi
// ke/dari lokal HANYA di boundary transaksi lewat helper di bawah —
// JANGAN membagi/mengali 18300 atau kurs di tempat lain. Semua helper
// dibulatkan 2 desimal (sama seperti tampilan) supaya saldo tidak membawa
// ekor desimal panjang.
export function usdToLocal(usd, rate) { return Math.round(((Number(usd) || 0) * 18300 / (rate || 1)) * 100) / 100; }
export function localToUsd(local, rate) { return Math.round(((Number(local) || 0) * (rate || 1) / 18300) * 100) / 100; }
export function rupiahToLocal(rupiah, rate) { return Math.round(((Number(rupiah) || 0) / (rate || 1)) * 100) / 100; }
export function localToRupiah(local, rate) { return Math.round((Number(local) || 0) * (rate || 1) * 100) / 100; }

// Latihan: biaya = level atribut saat ini + 1 emas.
export function trainCost(level) { return level + 1; }

// Latihan: jeda (cooldown) per atribut — makin tinggi level, makin lama.
// Jeda = 2 menit × level atribut BARU (setelah naik 1): LV 1 → 2 mnt,
// LV 5 → 10 mnt, LV 10 → 20 mnt. Satu konstanta supaya gampang diubah.
// Jeda dihitung PER ATRIBUT: melatih Kekuatan tidak mengunci Pendidikan /
// Ekonomi. Ditegakkan di server (POST /api/train), UI hanya menampilkan.
// PENDIDIKAN (Tahap 7): tiap level Pendidikan mempercepat SEMUA latihan.
// PENDIDIKAN KOTA (v6.0.14, perintah pemilik 28 Nov 2026): Pendidikan sebuah
// wilayah = RATA-RATA atribut Pendidikan warga yang berdomisili di sana
// (home_region_id — lihat recomputeRegionEducation di db.js).
// RUMUS TANPA CAP (koreksi pemilik 28 Nov 2026 21:35 WIB — "kasih jangan
// mentok, kalau 400% ya berarti dipercepat 400%"): jeda latihan memakai
// PENGALI KECEPATAN, bukan diskon persen —
//   jeda = jeda_dasar / (1 + 0,05 × level_Pendidikan + 0,02 × Pendidikan_kota)
// Level 10 → 1,5× lebih cepat; level 20 → 2×; level 80 → 5× lebih cepat
// ("dipercepat 400%"). Rumus ini tidak pernah nol/negatif dan tidak mentok
// di angka berapa pun. Basis wilayah = LOKASI pemain saat melatih
// (region_id) — pemain boleh "wisata pendidikan" ke wilayah pintar.
export const TRAIN_COOLDOWN_MIN_PER_LEVEL = 2;
export const TRAIN_COOLDOWN_SPEED_PER_EDU = 0.05;
export const TRAIN_COOLDOWN_SPEED_PER_REGION_EDU = 0.02;
export function trainSpeedMult(eduLevel = 0, regionEdu = 0) {
  return 1 + TRAIN_COOLDOWN_SPEED_PER_EDU * Math.max(0, eduLevel) + TRAIN_COOLDOWN_SPEED_PER_REGION_EDU * Math.max(0, Math.min(10, regionEdu));
}
export function regionTrainSpeedMult(regionEdu = 0) {
  return 1 + TRAIN_COOLDOWN_SPEED_PER_REGION_EDU * Math.max(0, Math.min(10, regionEdu));
}
export function trainCooldownMs(newLevel, eduLevel = 0, regionEdu = 0) {
  const base = TRAIN_COOLDOWN_MIN_PER_LEVEL * 60 * 1000 * Math.max(0, newLevel);
  return Math.round(base / trainSpeedMult(eduLevel, regionEdu));
}
// Format sisa jeda untuk pesan error + UI: "7 mnt" / "45 dtk".
export function formatCooldownMs(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 60) return `${Math.ceil(s / 60)} mnt`;
  return `${s} dtk`;
}

// --- Perjalanan: waktu tempuh antar wilayah (27 Nov 2026) ---
// Bepergian bukan lagi instan — perjalanan butuh waktu berdasar jarak
// antar ibu kota wilayah. Koordinat di bawah adalah ibu kota provinsi
// (data publik), dipakai menghitung jarak haversine.
// Waktu tempuh (menit) = 2 menit dasar + 1 menit per 100 km, minimal 2,
// maksimal 30. Acuan (saran Vincent, tiket #8): Kepri → Jakarta ±830 km
// = 10 menit. Jakarta → Jawa Barat ±116 km = 3 menit; terjauh (Jakarta →
// Papua ±3.750 km) dipangkas ke 30 menit agar tetap bisa dimainkan.
export const REGION_COORDS = {
  'Kepulauan Riau': [0.92, 104.45],
  'Jakarta': [-6.21, 106.85],
  'Jawa Barat': [-6.91, 107.61],
  'Jawa Tengah': [-6.97, 110.42],
  'Jawa Timur': [-7.26, 112.75],
  'Sumatera Utara': [3.59, 98.67],
  'Sumatera Barat': [-0.95, 100.35],
  'Sumatera Selatan': [-2.99, 104.76],
  'Kalimantan Barat': [-0.03, 109.32],
  'Kalimantan Timur': [-0.50, 117.15],
  'Kalimantan Selatan': [-3.32, 114.59],
  'Sulawesi Selatan': [-5.15, 119.43],
  'Sulawesi Utara': [1.47, 124.85],
  'Bali': [-8.67, 115.22],
  'Nusa Tenggara Barat': [-8.58, 116.12],
  'Nusa Tenggara Timur': [-10.18, 123.58],
  'Papua': [-2.53, 140.72],
};

// --- Pengelompokan pulau (v7.0.1, Penegakan Hukum + Transportasi) ---
// Satu sumber kebenaran untuk "antar-pulau": mobil hanya boleh bepergian
// di DALAM satu pulau yang sama; keluar pulau butuh pesawat (atau tiket
// seperti biasa). Kepulauan Riau + Bali + Papua masing-masing pulau sendiri.
export const REGION_ISLAND = {
  'Kepulauan Riau': 'Kepulauan Riau',
  'Jakarta': 'Jawa', 'Jawa Barat': 'Jawa', 'Jawa Tengah': 'Jawa', 'Jawa Timur': 'Jawa',
  'Sumatera Utara': 'Sumatera', 'Sumatera Barat': 'Sumatera', 'Sumatera Selatan': 'Sumatera',
  'Kalimantan Barat': 'Kalimantan', 'Kalimantan Timur': 'Kalimantan', 'Kalimantan Selatan': 'Kalimantan',
  'Sulawesi Selatan': 'Sulawesi', 'Sulawesi Utara': 'Sulawesi',
  'Bali': 'Bali',
  'Nusa Tenggara Barat': 'Nusa Tenggara', 'Nusa Tenggara Timur': 'Nusa Tenggara',
  'Papua': 'Papua',
};
export function regionIslandOf(regionName) { return REGION_ISLAND[regionName] || null; }
function haversineKm(a, b) {
  const R = 6371;
  const dLat = (b[0] - a[0]) * Math.PI / 180;
  const dLon = (b[1] - a[1]) * Math.PI / 180;
  const la1 = a[0] * Math.PI / 180, la2 = b[0] * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function travelMinutesFor(fromName, toName) {
  const a = REGION_COORDS[fromName], b = REGION_COORDS[toName];
  if (!a || !b) return 10; // fallback bila koordinat belum ada
  return Math.min(30, Math.max(2, Math.round(2 + haversineKm(a, b) / 100)));
}
// Jeda pindah kewarganegaraan: 7 hari sejak pindah terakhir (anti-lompat
// pemilu/unifikasi — tanpa jeda, warga bisa pindah, memilih, lalu pindah
// lagi). Pindah pertama bebas (home_changed_at = 0 = belum pernah pindah).
export const MOVE_COOLDOWN_MS = 7 * DAY_MS;

// Makan: Makanan T1..T5 memberi 10/20/30/40/50 energi. Batas harian 10 unit.
export function foodEnergy(tier) { return tier * 10; }

// Kerusakan perang (v5.7.0 — perintah pemilik 28 Nov 2026): dihitung
// dari LIMA masukan — level senjata (tier amunisi yang dikonsumsi),
// energi yang dikonsumsi (penyerang memilih 10–50 per serangan),
// senjata yang dikonsumsi (Senjata vs Drone), level Kekuatan, dan bonus
// wilayah (bertarung di wilayah asal = +15%).
//   dasar = (20 + 5 × Kekuatan) × (1 + 0,15 × (tier − 1))
//           × (1 + 0,02 × (energi − 10)) × (Drone ? 1,5 : 1)
//           × (wilayah asal ? 1,15 : 1), dibulatkan.
// Nilai default (tier 1, energi 10, bukan wilayah asal) = rumus lama
// (20 + 5×Kekuatan, Drone ×1,5) — pemanggil lama tanpa argumen baru
// tidak berubah hasilnya.
export const WAR_ATTACK_ENERGY_MIN = 10;
export const WAR_ATTACK_ENERGY_MAX = 50;
export const WAR_HOME_BONUS_MULT = 1.15;
export function warDamage(strength, ammo, tier = 1, energy = WAR_ATTACK_ENERGY_MIN, home = false) {
  const t = Math.min(5, Math.max(1, Math.round(Number(tier) || 1)));
  const e = Math.min(WAR_ATTACK_ENERGY_MAX, Math.max(WAR_ATTACK_ENERGY_MIN, Number(energy) || WAR_ATTACK_ENERGY_MIN));
  let d = (20 + 5 * strength) * (1 + 0.15 * (t - 1)) * (1 + 0.02 * (e - WAR_ATTACK_ENERGY_MIN));
  if (ammo === 'Drone') d = d * 1.5;
  if (home) d = d * WAR_HOME_BONUS_MULT;
  return Math.round(d);
}

// --- PENEGAKAN HUKUM + TRANSPORTASI (v7.0.1, perintah pemilik 29 Nov 2026) ---
// Angka-angka di bawah adalah SATU sumber kebenaran — UI, panduan, dan tes
// WAJIB memakai konstanta ini, bukan literal. Alasan tiap angka ada di
// docs/ARSITEKTUR.md (§ Penegakan Hukum + Transportasi).
// Pekerjaan penegak hukum (lowongan negara, gaji dibayar negara/sistem —
// seperti upah ADMIN yang dicetak sistem — pajaknya masuk kas negara):
// Level minimal 5 supaya pemain baru tidak langsung memegang kekuasaan;
// gaji per shift PENUH (dibayar negara, BUKAN pemilik perusahaan).
export const LAW_JOB_MIN_LEVEL = 5;
export const LAW_JOB_SEATS = 20; // kursi per lowongan (per wilayah × peran)
export const LAW_JOBS = [
  { kind: 'polisi', title: 'Polisi', salary: 55, desc: 'Jaga keamanan wilayah. Bisa mengajukan penangkapan (butuh persetujuan admin).' },
  { kind: 'kpk', title: 'Agen KPK', salary: 70, desc: 'Berantas korupsi. Bisa menyelidiki jejak korupsi + mengajukan penangkapan.' },
  { kind: 'pajak', title: 'Petugas Pajak', salary: 60, desc: 'Urus pajak negara. Bisa mengajukan penyitaan uang (butuh persetujuan admin).' },
];
// Korupsi (hanya pejabat negara: presiden, menteri, anggota parlemen):
// per aksi maks 5% kas negara ATAU Rp50.000 (mana yang LEBIH KECIL) —
// cukup terasa bagi pelaku, tidak bisa menguras kas dalam sekali jalan.
// Jeda 24 jam antar aksi. Peluang ketahuan langsung 30%; bila lolos,
// KPK bisa mengungkap lewat Audit Kas.
export const CORRUPT_MAX_PCT = 0.05;
export const CORRUPT_MAX_USD = 50000;
export const CORRUPT_COOLDOWN_MS = DAY_MS;
export const CORRUPT_DETECT_CHANCE = 0.30;
// Audit Kas KPK: mengungkap SATU jejak korupsi tersembunyi. Biaya 20
// energi + jeda 12 jam per agen — supaya KPK tidak membongkar semua
// jejak sekaligus tanpa usaha.
export const LAW_AUDIT_COOLDOWN_MS = 12 * 60 * 60 * 1000;
export const LAW_AUDIT_ENERGY_COST = 20;
// Penjara: 24 jam. Selama itu pemain tidak bisa kerja, chat, pasar,
// bepergian, atau melamar. Admin bisa membebaskan lebih awal.
export const JAIL_DURATION_MS = DAY_MS;
// Penyitaan: maks Rp100.000 per pengajuan; yang disita = min(jumlah yang
// diminta, saldo target saat disetujui); masuk kas negara tempat KPK
// (negara pemohon) berdiri.
export const SEIZE_MAX_USD = 100000;
// Kendaraan (dibeli sekali, selamanya, pakai emas):
// Mobil 500 emas — setara ~5 hari Premium (100 emas/hari), barang mewah
// yang masuk akal untuk pemain aktif. Pesawat 2000 emas (4× mobil) —
// barang paling mahal di game, untuk pemain mapan.
export const CAR_PRICE_GOLD = 500;
export const PLANE_PRICE_GOLD = 2000;
// Bahan bakar (dibeli pakai Rupiah di toko bahan bakar): Bensin Rp10.000/unit,
// Pertamax Rp18.000/unit, Avtur Rp23.315/unit (1 liter — harga dunia nyata,
// rata-rata nasional per 1 Nov 2026, Kemenhub Ditjen Perhubungan Udara,
// Kepmenhub KM 1041/2026; rentang Rp21.950–Rp25.900/liter; perintah pemilik
// 14:40 WIB 30 Nov 2026, v7.0.30). Konsumsi 1 unit per 5 menit
// perjalanan AKTUAL (dibulatkan ke atas) — perjalanan 2–30 menit = 1–6 unit.
// Mobil Bensin (Rp10.000–60.000/trip) vs Pertamax (Rp18.000–108.000/trip,
// 25% lebih cepat) vs 1 Tiket (~Rp22+); pesawat (Rp23.315–139.890/trip)
// membayar kemudahan antar-pulau tanpa tiket.
// HARGA DALAM RUPIAH (bukan USD): saldo citizens.usd tersimpan dalam
// UNIT LOKAL mata uang daerah (v7.0.46; 1 USD = Rp18.300, RP_PER_USD di
// util.js) — endpoint /api/shop/fuel HARUS membagi harga Rupiah dengan
// RP_PER_USD (jadi USD acuan) lalu mengonversi ke lokal di kurs wilayah
// pemain (usdToLocal) sebelum memotong saldo.
// v7.0.26 (tiket Vincent PL-000038, 30 Nov 2026): konstanta ini dulu
// bernama FUEL_*_PRICE_USD dan dipakai mentah sebagai USD — 1000 Bensin
// ditagih 3000 USD = Rp54,9 jt padahal UI/panduan menjanjikan Rp3.000.
// Nama _USD itu bohong; diganti _RP supaya satuannya tidak bisa salah
// baca lagi. Nilai acuan USD komoditas (ref_usd di db.js) juga diperbaiki
// di versi yang sama (3/18300, 8/18300).
// v7.0.26 revisi (perintah pemilik 14:17 WIB 30 Nov 2026 — "ulang, bensin
// 1 unit nya 10 ribu rupiah, ikutin pertalite dan Pertamax 18 ribu rupiah
// (beda bensin, beda kecepatan mobil)"): Bensin Rp3 → Rp10.000/unit;
// Pertamax Rp18.000/unit (BARU, untuk mobil). Refund Vincent Rp54.900.000
// TIDAK berubah (itu uang yang memang terpotong).
export const FUEL_BENSIN_PRICE_RP = 10000;
export const FUEL_PERTAMAX_PRICE_RP = 18000;
export const FUEL_AVTUR_PRICE_RP = 23315;
export const FUEL_BENSIN_NAME = 'Bensin';
export const FUEL_PERTAMAX_NAME = 'Pertamax';
export const FUEL_AVTUR_NAME = 'Avtur';
// Pertamax 25% lebih cepat (perintah pemilik 14:17 WIB 30 Nov 2026 —
// DEFAULT; pemilik bisa koreksi angkanya dengan satu kata): waktu tempuh
// mobil ×0,75, dibulatkan ke menit terdekat (min. 1 menit). Konsumsi
// bahan bakar tetap 1 unit/5 menit dari waktu tempuh AKTUAL
// (fuelUnitsForMinutes) — jadi Pertamax juga menghemat bahan bakar di
// perjalanan panjang (mis. 20 mnt: Bensin 4 unit, Pertamax 15 mnt = 3 unit).
export const PERTAMAX_SPEED_MULT = 0.75;
export function carTravelMinutes(minutes, fuelName) {
  if (fuelName === FUEL_PERTAMAX_NAME) return Math.max(1, Math.round(minutes * PERTAMAX_SPEED_MULT));
  return minutes;
}
export function fuelUnitsForMinutes(minutes) { return Math.max(1, Math.ceil(minutes / 5)); }
// Pajak kendaraan (v7.0.38): dibayar MANUAL pemilik, per 1 minggu, pakai
// Rupiah. Tarif = 3% dari NILAI kendaraan: harga emas kendaraan × kurs
// emas→Rupiah. Kurs yang dipakai = kurs tengah FX ((jual terbaik + beli
// terbaik) / 2 dari penawaran yang masih berlaku — lihat goldFxMidRate di
// api-civic.js); bila belum ada penawaran, kurs acuan GOLD_FX_FALLBACK_RATE_USD
// (10 USD/emas = Rp183.000/emas lewat fmtRp — sama dengan MINT_RATE).
// Contoh (kurs acuan): mobil 500 emas = 5000 USD → pajak 150 USD/minggu
// (Rp2.745.000); pesawat 2000 emas = 20000 USD → pajak 600 USD/minggu
// (Rp10.980.000). Bila kurs tengah naik/turun, pajak ikut berubah.
// Pembelian kendaraan SUDAH termasuk minggu pertama (jatuh tempo 7 hari
// sejak beli); bayar memperpanjang dari max(jatuh tempo lama, sekarang) —
// telat bayar tidak dapat minggu gratis. Lewat jatuh tempo = kendaraan
// TERKUNCI (tidak bisa bepergian) sampai dibayar. Uang pajak masuk kas
// negara pemilik (bila bernegara). Bayar sekaligus maks 12 minggu.
export const VEHICLE_TAX_WEEK_MS = 7 * DAY_MS;
export const VEHICLE_TAX_PCT = 0.03;
export const VEHICLE_TAX_MAX_WEEKS = 12;
export const GOLD_FX_FALLBACK_RATE_USD = 10;
export function vehicleTaxValueUsd(kind, rateUsdPerGold) {
  const gold = kind === 'plane' ? PLANE_PRICE_GOLD : CAR_PRICE_GOLD;
  return Math.round(gold * rateUsdPerGold * 100) / 100;
}
export function vehicleTaxWeeklyUsd(kind, rateUsdPerGold) {
  return Math.round(vehicleTaxValueUsd(kind, rateUsdPerGold) * VEHICLE_TAX_PCT * 100) / 100;
}
// Kendaraan terkunci bila dimiliki DAN jatuh tempo pajaknya sudah lewat
// (tax_until = 0 = belum pernah diatur = dianggap jatuh tempo — migrasi
// skema 54→55 mengisi masa tenggang 7 hari untuk pemilik lama, jadi 0
// tidak terjadi di data normal).
export function vehicleTaxOverdue(citizen, kind, now = Date.now()) {
  if (kind === 'car') return !!Number(citizen?.has_car || 0) && Number(citizen?.car_tax_until || 0) <= now;
  if (kind === 'plane') return !!Number(citizen?.has_plane || 0) && Number(citizen?.plane_tax_until || 0) <= now;
  return false;
}

// Pemberontakan (Tahap 7): biaya emas untuk memulai pemberontakan di satu
// wilayah — 50 emas, 100 bila wilayahnya ibu kota (Jakarta). Dulu literal
// inline di api-core.js; satu konstanta supaya biaya yang ditampilkan di UI
// tidak bisa berbeda dari yang dipotong server.
export const REBEL_COST = 50;
export const REBEL_COST_CAPITAL = 100;
export const REBEL_CAPITAL_NAME = 'Jakarta';
// Perang pemberontakan berlangsung 24 jam (ends_at saat perang dibuat).
export const WAR_DURATION_MS = DAY_MS;

// --- Klaim harian (Tahap 7) ---
// Satu sumber kebenaran untuk hadiah pasokan harian — dulu literal 5/50/40
// di handler klaim (api-core.js) sementara README menulis +2 XP yang sudah
// usang sejak rescale XP ×20. Bonus ideologi/anggaran (+2 emas) BUKAN bagian
// dari konstanta ini — itu bonus di atas klaim dasar.
export const DAILY_CLAIM = { gold: 5, usd: 50, xp: 40 };

// --- Misi harian (masing-masing +10 emas saat diklaim) ---
// v6.0.0 (Squad D "Harian Hidup"): pool 9 misi (3 lama + 6 baru: shift,
// jual/beli pasar, latihan, travel, baca artikel, vote); tiap hari dunia
// tampil 4 misi — rotasi deterministik: jendela 4 misi berurutan yang
// bergeser 1 posisi per hari dunia, jadi tiap misi muncul 4 dari 9 hari.
// Hari dunia 1 menampilkan 4 misi pertama (energy, bread, chat, shift)
// supaya tes regresi misi lama tetap hijau.
export const DAILY_MISSIONS = [
  { key: 'energy', label: 'Habiskan 500 energi', target: 500, reward: 10 },
  { key: 'bread', label: 'Makan jatah roti harian (10)', target: 10, reward: 10 },
  { key: 'chat', label: 'Tulis 5 pesan obrolan', target: 5, reward: 10 },
  { key: 'shift', label: 'Kerjakan 1 giliran kerja', target: 1, reward: 10 },
  { key: 'trade', label: 'Jual atau beli 1 barang di pasar', target: 1, reward: 10 },
  { key: 'train', label: 'Latih 1 atribut', target: 1, reward: 10 },
  { key: 'travel', label: 'Bepergian ke wilayah lain', target: 1, reward: 10 },
  { key: 'read', label: 'Baca 1 artikel koran', target: 1, reward: 10 },
  { key: 'vote', label: 'Ikut 1 voting (pemilu / UU / anggaran)', target: 1, reward: 10 },
];
export const DAILY_MISSIONS_PER_DAY = 4;
export function dailyMissionsFor(worldDay) {
  const day = Math.max(1, Math.round(Number(worldDay) || 1));
  const start = (day - 1) % DAILY_MISSIONS.length;
  const out = [];
  for (let i = 0; i < DAILY_MISSIONS_PER_DAY; i++) out.push(DAILY_MISSIONS[(start + i) % DAILY_MISSIONS.length]);
  return out;
}

// --- Misi harian WAJIB chat (v7.0.8) ---
// Perintah pemilik 29 Nov 2026: kirim 5 pesan di Obrolan Global + 5 pesan
// di Obrolan Indonesia per hari (reset 00:00 WIB). "Wajib" = tampil SETIAP
// hari di luar rotasi 4-dari-9 di atas (bukan pemblokiran fitur); hadiah =
// standar misi harian (+10 emas) — bukan angka baru. Progres dihitung
// per room per hari WIB (tabel chat_room_counts, src/chat-missions.js),
// BUKAN mission_progress — supaya resetnya 00:00 WIB, bukan 07:00 WIB
// (tick harian memakai tanggal UTC). Klaim memakai kunci day-scoped
// (`chat_global:YYYY-MM-DD`) supaya hapusan mission_claims oleh tick tidak
// memungkinkan klaim ganda di hari yang sama.
export const FIXED_DAILY_MISSIONS = [
  { key: 'chat_global', label: 'Kirim 5 pesan di Obrolan Global', target: 5, reward: 10 },
  { key: 'chat_indonesia', label: 'Kirim 5 pesan di Obrolan Indonesia', target: 5, reward: 10 },
];
// Duplikat persis: pesan yang sama dari pemain yang sama di room yang sama
// dalam 1 jam tidak dihitung (pola leaderboard chat).
export const CHAT_MISSION_DUP_MS = 3600000;

// --- Denda misi harian wajib chat (v7.0.8, perintah pemilik 29 Nov 2026
// 20:14 WIB) ---
// "Wajib" = ada sanksi: pemain yang sampai reset 00:00 WIB belum
// menyelesaikan KEDUA misi chat (Global 5× DAN Indonesia 5×) kena denda
// 20 emas SEKALI per hari (dipotong dari saldo, floor 0 — bila saldo < 20,
// potong sisanya saja). Denda dievaluasi per hari WIB yang berakhir dan
// diterapkan di tick harian berikutnya (lihat settleChatMissionFines di
// src/chat-missions.js). Dikecualikan: banned + skor kredit < 20 (mereka
// memang tidak bisa chat — mendenda mereka = menghukum yang sudah dihukum).
export const CHAT_MISSION_FINE_GOLD = 20;
export const CHAT_MISSION_FINE_EXEMPT_CREDIT = 20;

// --- Streak klaim harian (v6.0.0, Squad D) ---
// Hadiah emas klaim naik per hari beruntun (hari 1–7, lalu mentok di 11):
// hari 1 = 5 emas (DAILY_CLAIM.gold) + bonus di bawah; bolong sehari =
// streak reset ke 1. Bonus TIDAK menumpuk dengan bonus anggaran/ideologi
// (+2 emas) — itu bonus terpisah di handler klaim.
export const CLAIM_STREAK_BONUS = [0, 1, 2, 3, 4, 5, 6];
export function claimStreakGold(streak) {
  const s = Math.max(1, Math.min(7, Math.round(Number(streak) || 1)));
  return DAILY_CLAIM.gold + CLAIM_STREAK_BONUS[s - 1];
}

// --- Dilema harian (v6.0.6, Squad E — ala NationStates) ---
// Pool statis isu kebijakan: 1 isu tampil per hari dunia, rotasi
// deterministik (hari-1) % jumlah isu, jadi semua pemain melihat isu yang
// sama di hari yang sama. Tiap isu 2–3 pilihan; efek per pilihan:
//   gold — emas langsung ke warga yang memilih (0–15, kecil: hadiah harian
//     tetap kalah dari shift/iklan, bukan sumber farming);
//   xp — pengalaman (10–30);
//   treasuryGold — efek ke kas negara warga itu (+/− emas, kecil). Hanya
//     berlaku bila warga bernegara; tanpa negara efek ini dilewati diam-diam
//     (bukan error) supaya pemain baru tetap bisa memilih.
// Angka efek TIDAK dikirim ke klien (hanya label + deskripsi) — pemain
// memilih dari isi kebijakannya, bukan dari kalkulasi hadiah.
export const DAILY_ISSUES = [
  {
    id: 'pajak-roti',
    title: 'Pajak Roti Naik?',
    text: 'Para pedagang pasar mengusulkan pajak tambahan atas penjualan roti. Katanya hasilnya bisa mempertebal kas negara — tapi warga miskin yang paling merasakan harganya.',
    options: [
      { id: 'naikkan', label: 'Naikkan pajak roti', desc: 'Kas negara bertambah, tapi warga mengeluh harga roti naik.', gold: 2, xp: 15, treasuryGold: 20 },
      { id: 'tolak', label: 'Tolak usulan itu', desc: 'Harga roti tetap terjangkau; pedagang kecewa tapi warga senang.', gold: 5, xp: 15, treasuryGold: 0 },
      { id: 'subsidi', label: 'Subsidi roti dari kas negara', desc: 'Roti makin murah, tapi kas negara sedikit terkuras.', gold: 8, xp: 20, treasuryGold: -15 },
    ],
  },
  {
    id: 'wajib-militer',
    title: 'Wajib Militer?',
    text: 'Jenderal menuntut wajib militer bagi semua warga muda. Angkatan perang akan membesar — tapi pabrik dan pasar kehilangan pekerjanya.',
    options: [
      { id: 'wajibkan', label: 'Wajibkan dinas militer', desc: 'Pasukan membesar; kas negara menopang logistik tambahan.', gold: 0, xp: 25, treasuryGold: -10 },
      { id: 'sukarela', label: 'Tetap sukarela', desc: 'Prajurit yang datang benar-benar mau berjuang.', gold: 5, xp: 15, treasuryGold: 0 },
    ],
  },
  {
    id: 'koran-bebas',
    title: 'Kebebasan Pers',
    text: 'Sebuah koran menerbitkan artikel pedas tentang pemerintah. Sebagian menteri menuntut koran itu dibredel; sebagian lagi bilang justru itulah tanda negara sehat.',
    options: [
      { id: 'bredel', label: 'Bredel koran itu', desc: 'Pemerintah tenang, tapi wartawan mulai menulis dengan takut.', gold: 3, xp: 10, treasuryGold: 5 },
      { id: 'biarkan', label: 'Biarkan mereka menulis', desc: 'Pers bebas mengawasi; kepercayaan warga naik.', gold: 5, xp: 20, treasuryGold: 0 },
      { id: 'danai', label: 'Danai koran independen', desc: 'Jurnalisme bermutu tumbuh — dengan biaya dari kas negara.', gold: 2, xp: 25, treasuryGold: -20 },
    ],
  },
  {
    id: 'impor-murah',
    title: 'Banjir Barang Impor',
    text: 'Barang impor murah membanjiri pasar. Konsumen senang, tapi perusahaan dalam negeri menjerit — beberapa terancam tutup.',
    options: [
      { id: 'bebaskan', label: 'Biarkan pasar bebas', desc: 'Harga turun untuk semua; perusahaan lokal harus berbenah.', gold: 8, xp: 15, treasuryGold: 0 },
      { id: 'pajak-impor', label: 'Naikkan pajak impor', desc: 'Perusahaan lokal terlindungi; kas negara ikut gemuk.', gold: 2, xp: 15, treasuryGold: 25 },
    ],
  },
  {
    id: 'libur-nasional',
    title: 'Hari Libur Baru',
    text: 'Warga mengusulkan satu hari libur nasional baru setiap bulan. Pekerja senang — pengusaha menghitung kerugian produksi.',
    options: [
      { id: 'setuju', label: 'Tetapkan hari libur', desc: 'Warga beristirahat; negara menanggung sedikit ongkosnya.', gold: 5, xp: 20, treasuryGold: -10 },
      { id: 'tolak', label: 'Tolak — kerja dulu', desc: 'Produksi jalan terus; sebagian warga menggerutu.', gold: 5, xp: 10, treasuryGold: 5 },
    ],
  },
  {
    id: 'polisi-rahasia',
    title: 'Polisi Rahasia',
    text: 'Menteri Dalam Negeri mengusulkan unit pengawas rahasia untuk memburu mata-mata asing. Efektif — tapi siapa yang mengawasi pengawasnya?',
    options: [
      { id: 'bentuk', label: 'Bentuk unitnya', desc: 'Mata-mata ketar-ketir; sebagian warga merasa diawasi.', gold: 0, xp: 25, treasuryGold: -15 },
      { id: 'tolak', label: 'Tolak — terlalu berisiko', desc: 'Kebebasan warga terjaga; risiko spionase tetap ada.', gold: 5, xp: 15, treasuryGold: 0 },
    ],
  },
  {
    id: 'beasiswa',
    title: 'Beasiswa Nasional',
    text: 'Universitas meminta dana beasiswa untuk warga berprestasi dari keluarga miskin. Lulusan mereka kelak mengangkat nama negara.',
    options: [
      { id: 'danai', label: 'Danai penuh', desc: 'Generasi terdidik tumbuh; kas negara berkurang.', gold: 2, xp: 30, treasuryGold: -25 },
      { id: 'separuh', label: 'Danai separuh', desc: 'Kompromi: sebagian terbantu, kas tetap aman.', gold: 5, xp: 20, treasuryGold: -10 },
      { id: 'tolak', label: 'Tunda dulu', desc: 'Dana dialihkan ke kebutuhan lain; kampus kecewa.', gold: 5, xp: 10, treasuryGold: 0 },
    ],
  },
  {
    id: 'jalan-tol',
    title: 'Proyek Jalan Tol',
    text: 'Kontraktor menawarkan pembangunan jalan tol antarwilayah — perjalanan lebih cepat, tapi biayanya menelan sebagian besar kas negara tahun ini.',
    options: [
      { id: 'bangun', label: 'Bangun sekarang', desc: 'Infrastruktur megah; kas negara menipis sementara.', gold: 0, xp: 30, treasuryGold: -25 },
      { id: 'tunda', label: 'Tunda ke tahun depan', desc: 'Kas aman; jalan tetap berlubang setahun lagi.', gold: 5, xp: 10, treasuryGold: 0 },
    ],
  },
  {
    id: 'upah-minimum',
    title: 'Upah Minimum Naik',
    text: 'Serikat pekerja menuntut upah minimum naik 20%. Pekerja bersorak; pemilik perusahaan mengancam mengurangi lowongan.',
    options: [
      { id: 'naikkan', label: 'Naikkan upah', desc: 'Pekerja lebih sejahtera; sebagian lowongan menyusut.', gold: 8, xp: 20, treasuryGold: 0 },
      { id: 'tahan', label: 'Tahan dulu', desc: 'Perusahaan tenang; pekerja menunggu giliran.', gold: 3, xp: 10, treasuryGold: 5 },
    ],
  },
  {
    id: 'festival',
    title: 'Festival Budaya',
    text: 'Seniman mengusulkan festival budaya tahunan — panggung, musik, dan kuliner dari semua wilayah. Meriah, tapi butuh dana.',
    options: [
      { id: 'gelar', label: 'Gelar festivalnya', desc: 'Negara berpesta; kas negara ikut menari — berkurang sedikit.', gold: 6, xp: 25, treasuryGold: -15 },
      { id: 'tolak', label: 'Tidak dulu', desc: 'Dana disimpan; seniman manggung di jalanan saja.', gold: 5, xp: 10, treasuryGold: 0 },
    ],
  },
  {
    id: 'hutan-lindung',
    title: 'Hutan Lindung vs Tambang',
    text: 'Di bawah hutan lindung ditemukan cadangan tambang bernilai besar. Menambangnya mengisi kas negara — menebang hutan yang sama.',
    options: [
      { id: 'tambang', label: 'Izinkan tambang', desc: 'Kas negara melimpah; hutan menyusut.', gold: 2, xp: 15, treasuryGold: 25 },
      { id: 'lindungi', label: 'Lindungi hutannya', desc: 'Udara tetap bersih; tambang menunggu generasi berikut.', gold: 5, xp: 20, treasuryGold: 0 },
      { id: 'terbatas', label: 'Tambang terbatas + reboisasi', desc: 'Kompromi hijau: untung sedikit, hutan tetap ditanam ulang.', gold: 4, xp: 25, treasuryGold: 10 },
    ],
  },
  {
    id: 'sensus',
    title: 'Sensus Penduduk',
    text: 'Biro statistik meminta sensus nasional pertama: mendata semua warga, pekerjaan, dan kekayaannya. Mahal — tapi tanpa data, negara menebak-nebak.',
    options: [
      { id: 'sensus', label: 'Lakukan sensus', desc: 'Data lengkap; kas negara membayar ongkosnya.', gold: 2, xp: 25, treasuryGold: -10 },
      { id: 'tunda', label: 'Tunda sensus', desc: 'Hemat dana; kebijakan tetap jalan tanpa peta data.', gold: 5, xp: 10, treasuryGold: 0 },
    ],
  },
  {
    id: 'duta-besar',
    title: 'Buka Kedutaan',
    text: 'Sebuah negara tetangga menawarkan pertukaran duta besar. Diplomasi resmi terbuka — beserta jamuan, gaji diplomat, dan segala protokolernya.',
    options: [
      { id: 'buka', label: 'Buka kedutaan', desc: 'Jalur diplomasi resmi terbuka; kas negara menanggung biayanya.', gold: 3, xp: 25, treasuryGold: -15 },
      { id: 'tolak', label: 'Tolak halus', desc: 'Hubungan tetap lewat surat; tanpa ongkos diplomatik.', gold: 5, xp: 10, treasuryGold: 0 },
    ],
  },
  {
    id: 'lotre-negara',
    title: 'Lotre Negara',
    text: 'Bendahara mengusulkan lotre resmi negara: warga membeli tiket, pemenang dapat hadiah, sisanya masuk kas. Sebagian menyebutnya pajak bagi yang bermimpi.',
    options: [
      { id: 'izinkan', label: 'Izinkan lotre', desc: 'Kas negara terisi dari tiket; sebagian warga kecanduan berharap.', gold: 5, xp: 15, treasuryGold: 20 },
      { id: 'larang', label: 'Larang lotre', desc: 'Warga dilindungi dari judi; kas kehilangan sumber baru.', gold: 5, xp: 15, treasuryGold: 0 },
    ],
  },
];

// Isu hari ini: rotasi deterministik dari hari dunia (1-based) — semua warga
// melihat isu yang sama di hari yang sama; pool statis, tanpa RNG.
export function issueForDay(day) {
  const d = Math.max(1, Math.floor(Number(day) || 1));
  return DAILY_ISSUES[(d - 1) % DAILY_ISSUES.length];
}

// --- Chat (Tahap 7) ---
// Jeda antar pesan 5 detik (anti-spam, ditegakkan server); progres misi
// chat hanya dihitung untuk pesan ≥3 kata dan paling cepat 30 detik sekali
// (supaya spam pesan pendek tidak menyelesaikan misi).
export const CHAT_COOLDOWN_MS = 5000;
export const CHAT_COUNT_WINDOW_MS = 30000;
export const CHAT_COUNT_MIN_WORDS = 3;

// --- Leaderboard Chat (v7.0.14, perintah pemilik 29 Nov 2026 14:36 WIB +
// koreksi 14:39 WIB "harian bro itu, gada batas pesan, asal pesan nya real") ---
// Periode HARIAN (reset 00:00 WIB, bukan mingguan); TIDAK ADA batas jumlah
// pesan yang dihitung. Yang membuat pesan "real" (dihitung): ≥5 karakter,
// jeda 30 detik dari pesan terhitung sebelumnya, dan teks yang sama persis
// dari pemain yang sama dalam 1 jam tidak dihitung lagi. Admin tidak masuk
// leaderboard; pemain ter-ban tidak dihitung. Juara 1/2/3 hari kemarin
// dapat 300/200/100 emas otomatis via tick harian (syarat ≥10 pesan/hari;
// peringkat kosong bila tidak ada yang memenuhi syarat). Tie-break: jumlah
// DESC, lalu waktu pesan terhitung pertama ASC.
export const CHAT_LB_MIN_CHARS = 5;
export const CHAT_LB_COOLDOWN_MS = 30000;
export const CHAT_LB_DUP_MS = 3600000;
export const CHAT_LB_MIN_DAILY = 10;
export const CHAT_LB_PRIZES = [300, 200, 100];

// --- Customer Service (v6.0.19) ---
// Jeda antar pesan CS 5 detik (anti-spam, pola chat); panjang pesan maks
// 1000 karakter (pola balasan tiket). CS TIDAK memakai requireCredit —
// dukungan harus tetap bisa dihubungi pemain yang skor kreditnya rendah.
export const CS_COOLDOWN_MS = 5000;
export const CS_MESSAGE_MAX_LEN = 1000;

// --- Kronik (tutorial) — 5 babak, 20 tugas ---
export const CHRONICLE = [
  {
    chapter: 1, title: 'Roti dan Kerja', reward: 10,
    tasks: [
      { key: 'claim', label: 'Ambil pasokan harian' },
      { key: 'job', label: 'Dapatkan pekerjaan' },
      { key: 'shift', label: 'Kerjakan satu shift penuh (100 energi)' },
      { key: 'train', label: 'Latih satu atribut' },
      { key: 'eat', label: 'Isi ulang energi dengan roti' },
      { key: 'map', label: 'Jelajahi peta' },
      { key: 'market', label: 'Lihat pasar' },
      { key: 'country', label: 'Kunjungi halaman negara' },
    ],
  },
  {
    chapter: 2, title: 'Warga Aktif', reward: 25,
    tasks: [
      { key: 'explore', label: 'Lihat peta dunia dan wilayah lain' },
      { key: 'buy', label: 'Beli sesuatu di pasar' },
      { key: 'sell', label: 'Pasang penawaran jual' },
      { key: 'chat5', label: 'Tulis 5 pesan obrolan' },
    ],
  },
  {
    chapter: 3, title: 'Pebisnis Muda', reward: 25,
    tasks: [
      { key: 'company', label: 'Dirikan perusahaan' },
      { key: 'fx', label: 'Cetak Rupiah dari emas / pasang penawaran valas' },
      { key: 'level5', label: 'Capai Level 5' },
      { key: 'party', label: 'Gabung atau dirikan partai' },
    ],
  },
  {
    chapter: 4, title: 'Politisi', reward: 25,
    tasks: [
      { key: 'law', label: 'Usulkan undang-undang' },
      { key: 'vote', label: 'Ikut memilih dalam pemilu / voting UU' },
    ],
  },
  {
    chapter: 5, title: 'Pejuang', reward: 30,
    tasks: [
      { key: 'attack', label: 'Serang di garis depan perang' },
      { key: 'article', label: 'Tulis satu artikel pers' },
    ],
  },
];

// --- Pencapaian (hadiah emas saat diklaim) ---
export const ACHIEVEMENTS = [
  { key: 'level_5', cat: 'LEVEL', label: 'Capai Level 5', target: 5, reward: 10 },
  { key: 'level_10', cat: 'LEVEL', label: 'Capai Level 10', target: 10, reward: 25 },
  { key: 'level_20', cat: 'LEVEL', label: 'Capai Level 20', target: 20, reward: 50 },
  { key: 'level_35', cat: 'LEVEL', label: 'Capai Level 35', target: 35, reward: 100 },
  { key: 'level_50', cat: 'LEVEL', label: 'Capai Level 50', target: 50, reward: 250 },
  { key: 'attack_1', cat: 'SERANGAN GARIS DEPAN', label: '1 serangan garis depan', target: 1, reward: 10 },
  { key: 'attack_25', cat: 'SERANGAN GARIS DEPAN', label: '25 serangan garis depan', target: 25, reward: 25 },
  { key: 'attack_100', cat: 'SERANGAN GARIS DEPAN', label: '100 serangan garis depan', target: 100, reward: 50 },
  { key: 'attack_500', cat: 'SERANGAN GARIS DEPAN', label: '500 serangan garis depan', target: 500, reward: 100 },
  { key: 'attack_2000', cat: 'SERANGAN GARIS DEPAN', label: '2000 serangan garis depan', target: 2000, reward: 250 },
  { key: 'law_1', cat: 'UNDANG-UNDANG DIUSULKAN', label: 'Usulkan 1 undang-undang', target: 1, reward: 10 },
  { key: 'law_10', cat: 'UNDANG-UNDANG DIUSULKAN', label: 'Usulkan 10 undang-undang', target: 10, reward: 25 },
  { key: 'law_50', cat: 'UNDANG-UNDANG DIUSULKAN', label: 'Usulkan 50 undang-undang', target: 50, reward: 100 },
  { key: 'recruit_1', cat: 'REKRUTAN SAH', label: '1 rekrutan mencapai Level 5', target: 1, reward: 10 },
  { key: 'recruit_5', cat: 'REKRUTAN SAH', label: '5 rekrutan mencapai Level 5', target: 5, reward: 25 },
  { key: 'recruit_25', cat: 'REKRUTAN SAH', label: '25 rekrutan mencapai Level 5', target: 25, reward: 100 },
  { key: 'buy_1', cat: 'PEMBELIAN DILAKUKAN', label: '1 pembelian di pasar', target: 1, reward: 10 },
  { key: 'buy_25', cat: 'PEMBELIAN DILAKUKAN', label: '25 pembelian di pasar', target: 25, reward: 25 },
  { key: 'buy_250', cat: 'PEMBELIAN DILAKUKAN', label: '250 pembelian di pasar', target: 250, reward: 100 },
  // --- Medali profil v6.0.0 (Squad D): dari data yang sudah ada, hadiah
  // emas SEKALI saja per lencana (klaim via /api/achievements/claim yang
  // sudah ada — UNIQUE citizen+akey mencegah klaim ganda). Progres
  // 'media_mogul'/'party_founder'/'diplomat' dihitung server di
  // /api/achievements (butuh query agregat, bukan kolom warga).
  { key: 'war_hero', cat: 'MEDALI', label: 'Pahlawan Perang — 5.000 total kerusakan perang', target: 5000, reward: 50 },
  { key: 'hard_worker', cat: 'MEDALI', label: 'Pekerja Keras — 30 giliran kerja', target: 30, reward: 25 },
  { key: 'media_mogul', cat: 'MEDALI', label: 'Media Mogul — 1.000 pembaca artikelmu', target: 1000, reward: 100 },
  { key: 'party_founder', cat: 'MEDALI', label: 'Pendiri Partai — dirikan sebuah partai', target: 1, reward: 50 },
  { key: 'diplomat', cat: 'MEDALI', label: 'Diplomat — ikut 3 voting (pemilu/UU/anggaran)', target: 3, reward: 25 },
  { key: 'veteran', cat: 'MEDALI', label: 'Veteran — 30 hari di dunia', target: 30, reward: 50 },
];

export function achievementProgress(citizen, key) {
  if (key.startsWith('level_')) return citizen.level;
  if (key.startsWith('attack_')) return citizen.frontline_attacks;
  if (key.startsWith('law_')) return citizen.laws_proposed;
  if (key.startsWith('recruit_')) return citizen.recruits;
  if (key.startsWith('buy_')) return citizen.purchases;
  if (key === 'war_hero') return citizen.total_damage || 0;
  if (key === 'hard_worker') return citizen.shifts || 0;
  if (key === 'veteran') return citizen.created_at ? Math.floor((Date.now() - citizen.created_at) / 86400000) : 0;
  return 0;
}

// --- Perusahaan ---
export const COMPANY_TYPES = [
  { type: 'resource', name: 'Pabrik Sumber Daya', cost: 100, desc: 'Menghasilkan bahan mentah setiap hari.' },
  { type: 'factory', name: 'Pabrik', cost: 100, desc: 'Mengolah bahan mentah menjadi komponen.' },
  { type: 'light', name: 'Industri Ringan', cost: 250, desc: 'Memproduksi barang konsumsi setiap hari.' },
  { type: 'heavy', name: 'Industri Berat', cost: 500, desc: 'Memproduksi drone dan alat berat.' },
];
// Produk yang bisa dipilih Pabrik (factory): Bahan Bangunan (default,
// perilaku lama) atau Senjata. Disimpan di companies.resource (yang
// selama ini kosong untuk factory); companyProduct mengembalikan
// co.resource || 'Bahan Bangunan'. Senjata sebelumnya tidak diproduksi
// perusahaan mana pun (hanya paket awal + hadiah admin + pasar).
// v7.0.84 (keputusan pemilik 3 Des 2026, dari audit kegunaan): + Kapal
// (resep 2× Kayu + 1× Besi — kapal kayu berlapis besi) dan + Elektronik
// (resep 2× Tembaga Mentah — sekaligus memberi sink untuk Tembaga Mentah
// yang selama ini hanya bisa dijual). Lihat productionInputsForProduct.
// v8.0.53 (Lane 2 — poles sink Kapas): + Pakaian (resep 2× Kapas Mentah
// — sink kedua Kapas Mentah, yang sebelumnya hanya terserap upgrade
// Sekolah Keliling; kini ada pemakaian harian berulang lewat Pabrik).
export const FACTORY_PRODUCTS = ['Bahan Bangunan', 'Senjata', 'Minuman Energi', 'Kapal', 'Elektronik', 'Pakaian'];
// --- Tingkat perusahaan (v6.0.24, perintah pemilik 29 Nov 2026) ---
// Perusahaan tingkat L (1–5) menghasilkan barang tingkat L; tingkat 1 =
// perilaku lama persis. Jumlah produksi harian TIDAK berubah — hanya
// tingkat barangnya (lihat docs/ARSITEKTUR.md).
export const COMPANY_MAX_LEVEL = 5;
export function companyLevelOf(co) { return Math.max(1, Math.min(COMPANY_MAX_LEVEL, Number(co?.level) || 1)); }
// Tingkat PRODUKSI efektif perusahaan (v7.0.50, perintah pemilik 1 Des
// 2026 17:14 WIB — "perusahaan yang udah naik tingkat bisa pilih mau
// produksi T berapa"): pemilik boleh memilih tingkat produksi 1..tingkat
// perusahaan lewat kolom companies.production_tier. NULL = ikuti tingkat
// perusahaan (perilaku lama persis — termasuk ikut naik saat upgrade).
// Nilai di luar 1..tingkat dijepit (tidak pernah melebihi tingkat
// perusahaan; downgrade tingkat tidak ada sehingga jepit atas hanya
// pengaman data lama/rusak).
export function companyProductionTierOf(co) {
  const lv = companyLevelOf(co);
  const pt = Number(co?.production_tier);
  if (!Number.isFinite(pt) || pt < 1) return lv;
  return Math.max(1, Math.min(lv, Math.trunc(pt)));
}
// Biaya naik SATU tingkat (v6.0.31, koreksi pemilik 29 Nov 2026 10:55 WIB:
// "kurangin jadi cuma 50 setiap tingkat nya"): 50 emas FLAT per tingkat —
// BUKAN lagi biaya pendirian × tingkat tujuan (aturan v6.0.24 dibatalkan).
// Naik dari level m ke n = 50×(n−m) emas. Naik tingkat juga butuh bahan
// konstruksi (lihat COMPANY_BUILD_MATERIALS di bawah).
export const COMPANY_UPGRADE_GOLD = 50;
export function companyUpgradeCost(type, level) {
  const def = COMPANY_TYPES.find((x) => x.type === type);
  if (!def) return null;
  return COMPANY_UPGRADE_GOLD;
}
// Biaya mendirikan perusahaan LANGSUNG di tingkat L (v6.0.31, koreksi
// pemilik 29 Nov 2026 10:55 WIB): biaya pendirian + 50×(L−1) emas
// (Tambang/Pabrik 100/150/200/250/300; Ringan 250/300/350/400/450;
// Berat 500/550/600/650/700). Sama persis dengan dirikan T1 lalu upgrade
// bertahap (50 emas/tingkat) — tanpa exploit.
export function companyFoundingCost(type, level) {
  const def = COMPANY_TYPES.find((x) => x.type === type);
  if (!def) return null;
  const lv = Math.max(1, Math.min(COMPANY_MAX_LEVEL, Number(level) || 1));
  return def.cost + COMPANY_UPGRADE_GOLD * (lv - 1);
}
// Bahan konstruksi perusahaan (v6.0.31, perintah pemilik 29 Nov 2026
// 10:55 WIB: "bangun perusahaan juga perlu bahan mentah"): tiap tingkat
// butuh 10× tiap bahan ini dari inventaris (tingkat 1). Dirikan di tingkat
// L butuh 10×L tiap bahan; naik satu tingkat butuh 10 tiap bahan.
// v7.0.81 (perintah pemilik 3 Des 2026 17:59 WIB — "tambah kegunaan Bahan
// Bangunan"): Bahan Bangunan MASUK daftar ini — bahan yang selama ini
// hanya dijual di pasar (satu-satunya pemakaian lama: rekrut Kendaraan
// Berat, 2×/unit, dibatasi unit cap + power cap) kini benar-benar
// dipakai membangun perusahaan: dirikan T1 = 10×, T5 = 50×, tiap naik
// tingkat = 10×. T1-only (tanpa substitusi tier, aturan v7.0.16) seperti
// bahan lainnya.
// v7.0.95 (audit kegunaan): + Elektronik — sink nyata pertama Elektronik
// (dan Tembaga Mentah sebagai bahannya). Gabungan PR #9 + PR #15: 5 bahan.
// Kelima bahan ini pilihan parent — pemilik bisa minta ganti.
export const COMPANY_BUILD_MATERIALS = ['Besi Mentah', 'Kayu', 'Batu Bara', 'Bahan Bangunan', 'Elektronik'];
export const COMPANY_BUILD_MATERIAL_PER_LEVEL = 10;
export function companyBuildMaterials(level) {
  const lv = Math.max(1, Math.min(COMPANY_MAX_LEVEL, Number(level) || 1));
  return COMPANY_BUILD_MATERIALS.map((name) => ({ name, qty: COMPANY_BUILD_MATERIAL_PER_LEVEL * lv }));
}
export function tieredName(name, tier) { return tier > 1 ? `${name} T${tier}` : name; }
// Harga acuan bertingkat: ref × tingkat (linear, selaras dengan
// foodEnergy tier×10 dan pengali damage perang +15%/tingkat).
export function tieredRef(ref, tier) {
  return Math.round(Number(ref || 0) * Math.max(1, Math.min(5, Number(tier) || 1)) * 100) / 100;
}
export const RESOURCE_PRODUCTS = ['Gandum Mentah', 'Besi Mentah', 'Minyak Mentah', 'Kapas Mentah', 'Kayu', 'Batu Bara', 'Tembaga Mentah'];
// Produksi harian per perusahaan (unit) pada TINGKAT 1, sebelum bonus
// wilayah. v6.0.24 (aturan pemilik 29 Nov 2026 09:57 WIB):
//   (1) INPUT NAIK × TINGKAT: resep per unit = dasar × tingkat — Pabrik
//       2/4/6/8/10 Besi Mentah per unit; Ringan 1/2/3/4/5 Gandum Mentah;
//       Berat (1+1)/(2+2)/(3+3)/(4+4)/(5+5) Besi+Minyak per Drone.
//   (2) HASIL MENTAH TURUN ÷ TINGKAT: Tambang menghasilkan
//       20/10/7/5/4 unit per hari (T1–T5) — makin langka, makin sedikit,
//       tapi tiap unit makin berharga (ref × tingkat) sehingga total nilai
//       ekonomi per hari tetap ≈ 20 unit-ref.
//   Barang jadi (Pabrik/Ringan/Berat) JUMLAH hariannya tetap — yang naik
//   hanya biaya bahannya; efeknya tetap lebih kuat di tingkat tinggi.
export const DAILY_PRODUCTION = { resource: 20, factory: 10, light: 8, heavy: 3 };
// Hasil harian perusahaan SETINGKAT (satu sumber kebenaran untuk tick +
// bonus shift): bahan mentah 20÷tingkat (dibulatkan, min 1); barang jadi
// tetap seperti DAILY_PRODUCTION.
export function companyDailyOutput(type, level = 1) {
  const lv = companyLevelOf({ level });
  if (type === 'resource') return Math.max(1, Math.round((DAILY_PRODUCTION.resource || 0) / lv));
  return DAILY_PRODUCTION[type] || 0;
}
// Bonus shift karyawan (v2.4.0; laju diubah v6.0.42, perintah pemilik
// 29 Nov 2026 11:33 WIB — "1 energi itu 0,5 barang, jadi 100 energi
// 50 barang", keluhan Vincent: 100 energi cuma dapat 2 Besi Mentah di
// Tambang tingkat 1): tiap shift penuh memberi 2,5× produksi harian ke
// inventaris pemilik — Tambang T1 50 bahan, T2 25, T3 17,5, T4 12,5,
// T5 10; Pabrik 25, Ringan 20, Berat 7,5 per shift penuh. Skala relatif
// antar tingkat dipertahankan (hasil mentah tetap turun ÷ tingkat —
// tiap unit tingkat tinggi tetap lebih berharga). Dihitung dalam
// persepuluh unit (kolom companies.bonus_credit) supaya produk bernilai
// pecahan tetap adil: kredit pecahan terbawa ke shift berikut.
export const SHIFT_BONUS_DAILY_MULT = 2.5;
export function companyProduct(co) {
  if (co.type === 'factory') return co.resource || 'Bahan Bangunan';
  if (co.type === 'light') return 'Makanan';
  if (co.type === 'heavy') return 'Drone';
  return co.resource || '';
}
export function shiftBonusText(co) {
  const per = companyDailyOutput(co.type, companyProductionTierOf(co)) * SHIFT_BONUS_DAILY_MULT;
  const s = Number.isInteger(per) ? String(per) : per.toFixed(1).replace('.', ',');
  return `${s}× ${tieredName(companyProduct(co), companyProductionTierOf(co))} per shift penuh`;
}

// --- Saham publik + dividen (v7.0.26, perintah pemilik 30 Nov 2026;
// diadaptasi ke mata uang daerah v7.0.46 pada v7.0.68) ---
// Perusahaan bisa GO PUBLIC (IPO) dan sahamnya dibeli siapa saja di bursa
// (#/saham); pemegang saham menerima dividen dari nilai produksi harian.
// UANG (v7.0.46): denominasi internal = ACUAN USD (seperti deposito);
// harga input dari pemain dalam MATA UANG DAERAHNYA → localToUsd saat IPO /
// order jual; bayar/terima dikonversi per pihak via usdToLocal; tampil
// mata uang daerah (lihat src/api-shares.js). Batas harga IPO Rp1.000–
// Rp10.000.000 adalah NILAI ACUAN (bukan Rupiah yang disimpan).
//   IPO_MIN_LEVEL = 2 — perusahaan harus sudah "jalan" (naik tingkat butuh
//     50 emas + bahan), bukan perusahaan T1 yang baru didirikan.
//   MAX_PUBLIC_PCT = 49 — pemilik tetap pegang kendali (mayoritas 51%+).
//   TOTAL_MIN/MAX = 100–10.000 lembar; harga Rp1.000–Rp10.000.000/lembar.
//   DEFAULT_DIVIDEND_PCT = 30 — pemilik boleh ubah 0–50% (PATCH).
//   SELL_PRICE_MIN/MAX_PCT = 50–200% dari harga IPO — order jual di luar
//     band ini ditolak (anti harga absurd).
//   Dividen dibayar tiap tick harian dunia dari NILAI PRODUKSI hari itu
//     (unit yang benar-benar diproduksi × harga acuan bertingkat); bila
//     perusahaan tidak berproduksi (stok habis) tidak ada dividen.
export const SHARE_IPO_MIN_LEVEL = 2;
export const SHARE_MAX_PUBLIC_PCT = 49;
export const SHARE_TOTAL_MIN = 100;
export const SHARE_TOTAL_MAX = 10000;
export const SHARE_PRICE_RP_MIN = 1000;
export const SHARE_PRICE_RP_MAX = 10000000;
export const SHARE_DEFAULT_DIVIDEND_PCT = 30;
export const SHARE_DIVIDEND_PCT_MAX = 50;
export const SHARE_SELL_PRICE_MIN_PCT = 50;
export const SHARE_SELL_PRICE_MAX_PCT = 200;

// --- Toko (harga rupiah, top-up manual via WhatsApp) ---
export const SHOP_PACKAGES = [
  { id: 'pemula', name: 'PAKET PEMULA', tagline: 'Langkah pertama ke lingkaran dalam.', price: 15000, was: 17000, save: 'HEMAT 12%', premiumMonths: 1, gold: 1000 },
  { id: 'deluxe', name: 'PAKET DELUXE', tagline: 'Satu musim keistimewaan dengan emas berlimpah.', price: 50000, was: 58000, save: 'HEMAT 14%', premiumMonths: 6, gold: 5000, best: true },
  { id: 'ultimate', name: 'PAKET ULTIMATE', tagline: 'Setahun penuh di puncak — tingkat negarawan.', price: 100000, was: 125000, save: 'HEMAT 20%', premiumMonths: 12, gold: 20000 },
  // --- Katalog diperbanyak (v7.0.83, perintah pemilik 3 Des 2026: SEMUA) ---
  // Tiga tier baru mengisi celah harga pola yang sama (premium + emas):
  // WARGA di bawah PEMULA, PERINTIS di antara PEMULA–DELUXE, BANGSAWAN
  // di antara DELUXE–ULTIMATE. DELUXE tetap 'best'.
  { id: 'warga', name: 'PAKET WARGA', tagline: 'Paling ringan — Premium sebulan + sekantong emas.', price: 10000, was: 12000, save: 'HEMAT 17%', premiumMonths: 1, gold: 500 },
  { id: 'perintis', name: 'PAKET PERINTIS', tagline: 'Tiga bulan keistimewaan untuk para perintis.', price: 25000, was: 29000, save: 'HEMAT 14%', premiumMonths: 3, gold: 2500 },
  { id: 'bangsawan', name: 'PAKET BANGSAWAN', tagline: 'Sembilan bulan di kalangan atas — emas berlimpah.', price: 75000, was: 88000, save: 'HEMAT 15%', premiumMonths: 9, gold: 12000 },
];
export const SHOP_PREMIUM = [
  { months: 1, price: 5000, perMonth: 5000 },
  { months: 3, price: 15000, perMonth: 5000 },
  { months: 6, price: 25000, perMonth: 4167 },
  { months: 12, price: 45000, perMonth: 3750 },
  // --- Katalog diperbanyak (v7.0.83, usulan tim) ---
  // Durasi sela yang belum ada: 2 bulan (di bawah 3 bulan) + 9 bulan
  // (di bawah 12 bulan). Dipenuhi lewat POST /api/shop/fulfill — BUKAN
  // lewat /api/admin/premium (yang hanya mengizinkan 1/3/6/12 bulan).
  { months: 2, price: 9000, perMonth: 4500 },
  { months: 9, price: 35000, perMonth: 3889 },
];
export const PREMIUM_PERKS = 'Batas energi +20, jatah roti 25/hari, kerja otomatis 24 jam, +1 slot konvoi, dan namamu berwarna Premium di chat.';

// --- Boost level/XP + paket emas (v7.0.83, perintah pemilik 3 Des 2026) ---
// ATURAN PEMILIK (3 Des 17:46 WIB): produk boost MENTOK LEVEL 10 —
// boost TIDAK BOLEH menaikkan pemain di atas Level 10. Efek boost yang
// melewati ambang Level 10 DIPOTONG tepat di ambang itu (level 10, xp 0);
// pemain yang sudah Level >= 10 DITOLAK saat pemenuhan (400, tanpa efek,
// tanpa catatan leaderboard). Selebihnya pemain hubungi admin manual
// lewat WA seperti alur top-up. Aturan ini ditegakkan di pemenuhan
// (POST /api/shop/fulfill) + fungsi murni boostXpResult/boostLevelResult
// di bawah — bukan di tampilan.
export const SHOP_BOOST_MAX_LEVEL = 10;
// kind: 'boost-xp' (xp instan, bisa dibeli berulang — tiap pembelian
// menambah progres XP, tetap mentok Level 10) atau 'boost-level'
// (naik N level, SEKALI beli per akun — once: true, dicatat di
// shop_purchases). XP pembelian TIDAK digandakan pengali level rendah
// (xpMultForLevel) dan TIDAK memicu emas level-up / payout referral /
// kronik — yang dibeli = yang didapat, sama seperti set-level Brutal
// Mode (POST /api/shop/brutal-mode, agen lain; BUKAN bagian katalog ini
// dan TIDAK ada di registry ini).
export const SHOP_BOOSTS = [
  { id: 'xp-1000', kind: 'boost-xp', name: 'XP INSTAN +1.000', tagline: 'Seribu XP langsung — tanpa grinding, tanpa menunggu shift.', price: 10000, xp: 1000 },
  { id: 'naik-1-level', kind: 'boost-level', name: 'NAIK 1 LEVEL', tagline: 'Naik satu tingkat seketika — sekali beli per akun.', price: 25000, levels: 1, once: true },
  { id: 'lompat-3-level', kind: 'boost-level', name: 'LOMPAT 3 LEVEL', tagline: 'Lompat tiga tingkat sekaligus — sekali beli per akun.', price: 50000, levels: 3, once: true },
];
// --- Paket emas murni (v7.0.83, usulan tim) ---
// Emas saja, tanpa Premium — untuk pemain yang Premium-nya masih panjang
// tapi butuh emas. Harga mengikuti nilai emas paket yang ada (PAKET
// PEMULA: 1000 emas ≈ Rp10.000 sesudah dikurangi Premium 1 bulan Rp5.000).
export const SHOP_GOLD_PACKS = [
  { id: 'emas-1000', kind: 'gold', name: 'PAKET EMAS 1.000', tagline: 'Seribu emas langsung ke kantongmu.', price: 10000, gold: 1000 },
  { id: 'emas-5000', kind: 'gold', name: 'PAKET EMAS 5.000', tagline: 'Lima ribu emas — cukup untuk banyak hal.', price: 35000, gold: 5000 },
  { id: 'emas-15000', kind: 'gold', name: 'PAKET EMAS 15.000', tagline: 'Lima belas ribu emas — brankas penuh seketika.', price: 90000, gold: 15000 },
];
// --- Registry pemenuhan top-up (v7.0.83) ---
// SATU sumber kebenaran untuk POST /api/shop/fulfill (admin-only) +
// panel admin #/admin: semua produk top-up uang asli (paket, durasi
// Premium, boost, paket emas) — kecuali Brutal Mode yang punya endpoint
// sendiri (POST /api/shop/brutal-mode, agen lain; fulfill MENOLAK
// product_id 'brutal-mode' dengan pesan pengarah ke endpoint itu).
// kind: 'package' | 'premium' | 'boost-xp' | 'boost-level' | 'gold'.
export const SHOP_TOPUP_PRODUCTS = [
  ...SHOP_PACKAGES.map((p) => ({ id: p.id, kind: 'package', name: p.name, price: p.price, premiumMonths: p.premiumMonths, gold: p.gold })),
  ...SHOP_PREMIUM.map((p) => ({ id: `premium-${p.months}bulan`, kind: 'premium', name: `PREMIUM ${p.months} BULAN`, price: p.price, premiumMonths: p.months, gold: 0 })),
  ...SHOP_BOOSTS.map((b) => ({ ...b })),
  ...SHOP_GOLD_PACKS.map((g) => ({ ...g })),
];
export function shopTopupProduct(id) {
  return SHOP_TOPUP_PRODUCTS.find((p) => p.id === id) || null;
}
// Hitung hasil XP instan dengan ATURAN MENTOK LEVEL 10 (fungsi murni —
// dipakai pemenuhan + tes). XP berjalan melewati ambang level*100 per
// level (xpForLevel); bila menyentuh Level 10, berhenti tepat di sana
// (level 10, xp 0) dan sisanya hangus (capped: true, xpApplied < xp).
export function boostXpResult(level, xp, amount) {
  let lv = Math.max(1, Math.floor(Number(level) || 1));
  let x = Math.max(0, Math.floor(Number(xp) || 0));
  let remaining = Math.max(0, Math.floor(Number(amount) || 0));
  let applied = 0;
  while (remaining > 0 && lv < SHOP_BOOST_MAX_LEVEL) {
    const need = xpForLevel(lv) - x;
    if (remaining >= need) { remaining -= need; applied += need; lv += 1; x = 0; }
    else { x += remaining; applied += remaining; remaining = 0; }
  }
  if (lv >= SHOP_BOOST_MAX_LEVEL) { lv = SHOP_BOOST_MAX_LEVEL; x = 0; }
  return { level: lv, xp: x, xpApplied: applied, xpWasted: Math.max(0, Math.floor(Number(amount) || 0)) - applied, capped: lv >= SHOP_BOOST_MAX_LEVEL && remaining > 0 };
}
// Hitung hasil naik-N-level dengan ATURAN MENTOK LEVEL 10 (fungsi murni).
export function boostLevelResult(level, levels) {
  const from = Math.max(1, Math.floor(Number(level) || 1));
  const to = Math.min(SHOP_BOOST_MAX_LEVEL, from + Math.max(0, Math.floor(Number(levels) || 0)));
  return { level: to, levelsGained: to - from, capped: from + Math.max(0, Math.floor(Number(levels) || 0)) > SHOP_BOOST_MAX_LEVEL };
}

// --- Jatah roti harian (v4.5.0, perintah pemilik 28 Nov 2026) ---
// Non-Premium 10 roti/hari; Premium 25 roti/hari. Satu sumber kebenaran
// untuk server (/api/eat) + klien (/api/me mengirim breadLimit). Target
// misi harian 'bread' TETAP 10 (DAILY_MISSIONS di bawah) — bukan 25.
export const BREAD_DAILY_LIMIT = 10;
export const BREAD_DAILY_LIMIT_PREMIUM = 25;
export function breadLimitFor(isPremium) {
  return isPremium ? BREAD_DAILY_LIMIT_PREMIUM : BREAD_DAILY_LIMIT;
}

// --- Kerja otomatis Premium 24 jam (v4.5.0, "jalan walau ditutup") ---
// Shift berjalan otomatis di SERVER (runner berkala), walau aplikasi
// ditutup. Aturan jeda/berhenti otomatis (dipilih mengikuti peringatan
// kelelahan yang sudah disampaikan ke pemilik):
//  - hanya shift PENUH yang dijalankan otomatis: energi harus >= 100
//    (regen +2/mnt -> ±1 shift penuh per 50 menit; shift parsial tidak
//    dijalankan otomatis supaya hasilnya tidak receh dan kelelahan tidak
//    menumpuk dari shift-shift kecil);
//  - JEDA saat kelelahan >= 10.000 (ambang pengali ×0,75): kerja otomatis
//    tidak pernah bekerja dengan hasil terpotong; jeda berakhir otomatis
//    saat kelelahan pulih di bawah 10.000 (tick harian memulihkan 2000).
//  - BERHENTI bila: 24 jam habis, Premium habis, atau pemain keluar/
//    pindah pekerjaan. Pemain diberi tahu sekali lewat notifikasi SISTEM
//    tiap kali berhenti/dijeda.
//  - Runner jalan paling sering 1× per 5 menit (throttle di modul
//    auto-work.js; tes boleh menyuntik lewat env AUTO_WORK_INTERVAL_MS).
export const AUTO_WORK_DURATION_MS = 24 * 60 * 60 * 1000;
export const AUTO_WORK_MIN_ENERGY = 100;
export const AUTO_WORK_FATIGUE_PAUSE = 10000;
export const AUTO_WORK_INTERVAL_MS = Number(process.env.AUTO_WORK_INTERVAL_MS || 5 * 60 * 1000);

// --- Stok bahan perusahaan + upah (v4.6.0, saran LIO; rework v5.0.0) ---
// Produksi perusahaan TIDAK LAGI mengambil bahan diam-diam dari inventaris
// pemilik: pemilik mengisi STOK perusahaan dulu (POST /api/companies/:id/
// stock); produksi harian (tick) + bonus shift mengambil dari stok itu.
// Bila stok habis, produksi berhenti + pemilik & pekerja diberi tahu.
// UPAH PERUSAHAAN (v5.0.0, perintah pemilik 28 Nov 2026 11:35 WIB):
// TIDAK ADA batas tetap gaji (cap 1000 USD v4.6.0 DIHAPUS) — gaji maksimal
// = uang (USD) yang SEDANG dipegang pemilik perusahaan saat lowongan
// dibuat/diubah; gaji karyawan DIPOTONG dari uang pemilik saat shift
// (bukan dicetak sistem); bila pemilik tidak mampu bayar, shift GAGAL
// (tidak ada gaji yang dicetak); gantinya pemilik dapat material dari
// tiap shift karyawan (bonus shift, dari stok bahan). Lowongan ADMIN
// (dibayar bahan mentah) TIDAK tersentuh aturan ini.
// Kerja satu giliran (v4.6.0, saran LIO): satu tekan POST /api/jobs/shift
// menjalankan shift berturut-turut sampai energi habis (bukan 100 dulu
// lalu 40). Batas iterasi = pengaman (cap energi tertinggi realistis
// ~625 → 7 shift); shift berhenti lebih awal bila gagal (mis. pekerjaan
// hilang) dan hasil parsial tetap dilaporkan.
export const SHIFT_MAX_PER_CALL = 10;

// --- Link share harian (v4.6.0, perintah pemilik 28 Nov 2026) ---
// Tiap warga punya link pribadi stabil https://parlementer.my.id/s/<kode>.
// Siapa pun bisa klik TANPA login (publik); tiap klik unik (1 IP = 1 klik
// per hari per link) memberi +10 emas ke pemilik link, maks 200 emas/hari
// (= 20 klik unik/hari). Hari memakai todayStr() (UTC, sama seperti klaim
// harian). Satu sumber kebenaran untuk endpoint klik + statistik + tes.
export const SHARE_GOLD_PER_CLICK = 10;
export const SHARE_MAX_GOLD_PER_DAY = 200;
export const SHARE_MAX_CLICKS_PER_DAY = SHARE_MAX_GOLD_PER_DAY / SHARE_GOLD_PER_CLICK;
export const SHARE_CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'; // tanpa 0/O/1/l (sulit dibaca)

// --- Brand Ambassador: rupiah per klik link (v6.0.28, perintah pemilik 29 Nov 2026) ---
// Link yang dipakai SAMA dengan link share (/s/<kode>): klik memberi emas
// (+10, sistem share lama, TIDAK berubah) DAN — bila pemilik link adalah
// ambassador aktif — rupiah ke saldo ambassador. Anti-bot (aturan 12:07 WIB):
// UA kosong/bot → tidak valid; ≥10 klik/IP/jam kalender → tidak valid;
// klik < 5 detik setelah klik sebelumnya dari IP yang sama → tidak valid;
// maks 1 klik VALID/IP/hari — klik valid kedua di hari yang sama dicatat
// sebagai tidak valid (bukan diabaikan diam-diam). Klik tidak valid TETAP
// dicatat di ambassador_clicks beserta alasannya; hanya klik valid yang
// menambah saldo (BA_CLICK_RP per klik).
export const BA_CLICK_RP = 10;
export const BA_CLICK_RP_MAX = 10000;
// Komisi per klik per-ambassador (v6.0.40): citizens.ambassador_click_rp
// NULL = pakai tarif default global BA_CLICK_RP; 0 = ambassador itu tidak
// mendapat komisi per klik. Batas admin: 0–BA_CLICK_RP_MAX (lihat
// POST /api/admin/ambassadors/:citizenId/click-rp).
export function ambassadorClickRp(citizen) {
  const v = citizen?.ambassador_click_rp;
  if (v === null || v === undefined) return BA_CLICK_RP;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : BA_CLICK_RP;
}
export const BA_MAX_CLICKS_PER_IP_HOUR = 10;
export const BA_MIN_CLICK_GAP_MS = 5000;
export const BA_BOT_UA_PATTERNS = ['bot', 'crawler', 'spider', 'headless', 'curl', 'wget', 'python-requests', 'python-urllib', 'go-http-client', 'axios', 'postman', 'phantomjs', 'selenium'];

// --- Batas energi & regen (Tahap 4) ---
// Batas dasar naik 5 per level: 100 + 5×(level−1). Bonus lama tetap
// menumpuk di atasnya: Premium +20, Rumah Sakit Lapangan +10.
// Dulu (Tahap 3) batas di-hardcode 100/110/120 — kini satu rumus ini
// satu-satunya sumber kebenaran (dipakai /api/me, eat, tick, regen).
export function energyCapFor(level, isPremium, hasHealth) {
  return 100 + 5 * (Math.max(1, level) - 1) + (isPremium ? 20 : 0) + (hasHealth ? 10 : 0);
}
// Regen energi: +2 tiap 1 menit, dihitung malas (lazy) dari waktu berlalu
// saat data warga dibaca — pemain offline pun pulih saat kembali.
// Rumah Sakit Lapangan (v6.0.32, perintah pemilik 29 Nov 2026) menaikkan
// laju regen +10% → 2,2/menit. Pecahan 0,2/menit TIDAK dibulatkan per-baca:
// util.js menyimpannya dalam citizens.energy_frac_milli (mili-energi,
// bilangan bulat 0–999) sampai genap 1 energi — 5× baca 1 menit dengan RS
// memberi total +11, bukan +10. Tanpa RS: tetap 2,0/menit. Premium TIDAK
// memengaruhi laju regen (hanya batas +20 + perk lain).
export const ENERGY_REGEN_PER_MIN = 2;
export const ENERGY_REGEN_MS = 60 * 1000;
// Laju regen dalam mili-energi per menit (bilangan bulat — tanpa float):
// 2000 = 2,0/mnt (tanpa RS), 2200 = 2,2/mnt (RS aktif, +10%).
export const ENERGY_REGEN_MILLI_PER_MIN = 2000;
export const ENERGY_REGEN_HEALTH_MILLI_PER_MIN = 2200;
export function energyRegenPerMin(hasHealth) { return hasHealth ? 2.2 : 2; }
export function energyRegenMilliPerMin(hasHealth) {
  return hasHealth ? ENERGY_REGEN_HEALTH_MILLI_PER_MIN : ENERGY_REGEN_MILLI_PER_MIN;
}

// --- Rantai produksi tahap 1 (Tahap 4) ---
// Pabrik tidak lagi mencetak Bahan Bangunan gratis: tiap 1 unit Bahan
// Bangunan butuh 2× Besi Mentah dari inventaris pemilik. Bila bahan kurang,
// produksi hari itu hanya sebanyak yang bahannya cukup (bisa 0).
export const FACTORY_INPUT = { commodity: 'Besi Mentah', perUnit: 2 };

// Rantai produksi penuh (Tahap 6): SEMUA jenis perusahaan kini butuh bahan
// baku — bukan cuma Pabrik. Satu peta, satu sumber kebenaran untuk tick
// harian (tick.js) DAN bonus shift (api-core.js), supaya angka keduanya
// tidak pernah berbeda:
//   resource (Pabrik Sumber Daya): menambang — tanpa input.
//   factory (Pabrik): 2× Besi Mentah per 1× Bahan Bangunan.
//   (v6.0.32: Pabrik yang memproduksi Minuman Energi memakai 2× Gandum
//   Mentah per unit — lihat productionInputsForProduct.)
//   light (Industri Ringan): 1× Gandum Mentah per 1× Makanan.
//   heavy (Industri Berat): 1× Besi Mentah + 1× Minyak Mentah per 1× Drone.
// FACTORY_INPUT di atas dipertahankan sebagai alias lama (dipakai tes lama).
// v6.0.24: angka di atas adalah TINGKAT 1 — resep per unit = dasar ×
// tingkat perusahaan (productionInputsForLevel), dan hasil mentah harian
// = 20 ÷ tingkat (companyDailyOutput). Lihat DAILY_PRODUCTION.
export const PRODUCTION_INPUT = {
  resource: [],
  factory: [{ commodity: 'Besi Mentah', perUnit: 2 }],
  light: [{ commodity: 'Gandum Mentah', perUnit: 1 }],
  heavy: [{ commodity: 'Besi Mentah', perUnit: 1 }, { commodity: 'Minyak Mentah', perUnit: 1 }],
};
export function productionInputsFor(type) { return PRODUCTION_INPUT[type] || []; }
// Input produksi SETINGKAT perusahaan (v6.0.24): komoditas sama, tingkat
// = tingkat perusahaan, JUMLAH per unit = dasar × tingkat (aturan pemilik
// 29 Nov 2026 09:57 WIB). Dipakai tick + bonus shift + bagi hasil supaya
// ketiganya tidak pernah berbeda.
export function productionInputsForLevel(type, level) {
  const lv = companyLevelOf({ level });
  return (PRODUCTION_INPUT[type] || []).map((i) => ({ ...i, tier: lv, perUnit: i.perUnit * lv }));
}
// Resep SETINGKAT per PRODUK (v6.0.32, mode brutal): Pabrik yang
// memproduksi Minuman Energi memakai Gandum Mentah (2× per unit di T1,
// × tingkat — cermin pola Besi pabrik: 2/4/6/8/10); produk lain memakai
// resep jenis perusahaan (productionInputsForLevel). Satu sumber kebenaran
// untuk tick harian, bonus shift, bagi hasil, dan isi stok — pemanggil
// yang punya perusahaan HARUS memakai fungsi ini (bukan ForLevel).
export function productionInputsForProduct(type, product, level) {
  const lv = companyLevelOf({ level });
  if (type === 'factory' && product === ENERGY_DRINK_NAME) {
    return [{ commodity: 'Gandum Mentah', perUnit: 2 * lv, tier: lv }];
  }
  // v7.0.84 (audit kegunaan): Elektronik dari Tembaga Mentah (2×/unit) —
  // sink pertama Tembaga; Kapal dari Kayu + Besi (2× Kayu + 1× Besi/unit).
  // v8.0.53 (Lane 2): Pakaian dari Kapas Mentah (2×/unit) — sink kedua
  // Kapas (sebelumnya hanya upgrade Sekolah Keliling, sekali per perusahaan).
  if (type === 'factory' && product === 'Elektronik') {
    return [{ commodity: 'Tembaga Mentah', perUnit: 2 * lv, tier: lv }];
  }
  if (type === 'factory' && product === 'Pakaian') {
    return [{ commodity: 'Kapas Mentah', perUnit: 2 * lv, tier: lv }];
  }
  if (type === 'factory' && product === 'Kapal') {
    return [{ commodity: 'Kayu', perUnit: 2 * lv, tier: lv }, { commodity: 'Besi Mentah', perUnit: 1 * lv, tier: lv }];
  }
  return productionInputsForLevel(type, level);
}
export function productionInputText(type, level = 1, product) {
  const inputs = product !== undefined ? productionInputsForProduct(type, product, level) : productionInputsForLevel(type, level);
  if (!inputs.length) return 'Tanpa bahan baku — menambang langsung dari wilayah.';
  const lv = companyLevelOf({ level });
  // v7.0.16 (perintah pemilik 30 Nov 2026 06:16 WIB, dari pertanyaan
  // Vincent "Besi mentah T2 buat apa? Kan udah ada T1"): bahan 1 tingkat
  // di atas bisa menggantikan bahan setingkat di produksi (1× T+1 = 2×).
  return 'Butuh: ' + inputs.map((i) => `${i.perUnit}× ${tieredName(i.commodity, lv)}`).join(' + ') + ' per unit. Bahan 1 tingkat di atas bisa menggantikan (1× ' + tieredName(inputs[0].commodity, lv + 1) + ' = 2× ' + tieredName(inputs[0].commodity, lv) + ').';
}

// --- Substitusi bahan tingkat atas di produksi (v7.0.16) ---
// Perintah pemilik 30 Nov 2026 06:16 WIB: "kalau pakai bahan lebih tinggi,
// biaya lebih murah di perusahaan" — menjawab pertanyaan Vincent di chat
// global ("Besi mentah T2 buat apa? Kan udah ada T1").
// Aturan (angka boleh dikoreksi pemilik): 1 unit bahan 1 tingkat DI ATAS
// tingkat yang dibutuhkan bernilai 2 unit bahan setingkat (T+2 = 4 unit,
// T+3 = 8 unit, dst.). Hanya KOMODITAS YANG SAMA yang bisa menggantikan
// (pemanggil memfilter per komoditas — fungsi di bawah menerima stok satu
// komoditas saja). Berlaku di tick produksi harian + bonus shift + bagi
// hasil (ketiganya memakai productionInputsForProduct sebagai satu sumber
// kebenaran — lihat consumeProductionInputs di api-core.js); sejak v7.0.52
// (fix #84) berlaku JUGA untuk biaya bangun konvoi (GET + POST
// /api/convoy di api-core.js — panel sempat menampilkan "BATU BARA 0/20"
// padahal pemain punya T2 ×14, karena hanya stok T1 yang dihitung).
// TIDAK berlaku untuk biaya dirikan/naik tingkat perusahaan (tetap bahan
// tingkat 1).
// Konsumsi unit utuh, setingkat dulu: kelebihan nilai hangus.
export const TIER_SUBSTITUTION_RATE = 2;
export function tierSubstitutionValue(tier, baseTier) {
  const d = Math.max(0, (Number(tier) || 0) - (Number(baseTier) || 0));
  return Math.pow(TIER_SUBSTITUTION_RATE, d);
}
// Nilai total stok satu komoditas, dinyatakan dalam satuan setingkat
// (baseTier). Hanya tier >= baseTier yang dihitung; tier di bawah TIDAK
// bisa menggantikan ke atas (v6.0.24: Besi T1 murah tidak boleh jadi
// barang T5 — aturan itu tetap berlaku).
export function substitutableValue(stocks, baseTier) {
  return (stocks || []).reduce((s, st) => {
    const tier = Number(st.tier) || 0;
    if (tier < (Number(baseTier) || 0)) return s;
    return s + (Number(st.qty) || 0) * tierSubstitutionValue(tier, baseTier);
  }, 0);
}
// Rencana konsumsi unit utuh untuk `need` satuan setingkat: pakai stok
// setingkat dulu, lalu tingkat di atasnya (tiap unit menutup
// 2^(selisih) satuan; bila sisa kebutuhan < nilai 1 unit, 1 unit tetap
// terpakai penuh — kelebihan hangus). Mengembalikan { plan, covered } —
// plan = [{ tier, units, stockId }] urut dari tingkat terendah.
export function planTierSubstitution(need, stocks, baseTier) {
  let remaining = Math.max(0, Number(need) || 0);
  const plan = [];
  const sorted = [...(stocks || [])]
    .filter((s) => (Number(s.qty) || 0) > 0 && (Number(s.tier) || 0) >= (Number(baseTier) || 0))
    .sort((a, b) => (Number(a.tier) || 0) - (Number(b.tier) || 0));
  for (const st of sorted) {
    if (remaining <= 0) break;
    const val = tierSubstitutionValue(st.tier, baseTier);
    const units = Math.min(Number(st.qty) || 0, Math.ceil(remaining / val));
    if (units > 0) {
      plan.push({ tier: Number(st.tier) || 0, units, stockId: st.id ?? null });
      remaining -= units * val;
    }
  }
  return { plan, covered: remaining <= 0 };
}

// --- Militer (Tahap 6) ---
// Unit militer direkrut warga dengan komoditas + USD, dirawat harian dari
// USD, dan memperkuat serangan perang. Angka dipilih supaya militer terasa
// tapi tidak mendominasi: kekuatan total 100 memberi pengali maksimal ×1,5
// (setara bonus konvoi + anggaran + mobilisasi + pakta + nasionalisme
// sekaligus — tapi butuh 50 Infanteri atau 20 Drone, bukan gratis).
export const MILITARY_UNITS = {
  infantry: { type: 'infantry', name: 'Infanteri', commodity: 'Senjata', commodityQty: 1, usd: 5, power: 2, upkeep: 1, desc: 'Pasukan darat — murah, mudah direkrut massal.' },
  drone: { type: 'drone', name: 'Drone Perang', commodity: 'Drone', commodityQty: 1, usd: 10, power: 5, upkeep: 2, desc: 'Serangan udara presisi — kerusakan +50% dari Senjata.' },
  heavy: { type: 'heavy', name: 'Kendaraan Berat', commodity: 'Bahan Bangunan', commodityQty: 2, usd: 20, power: 12, upkeep: 5, desc: 'Tank dan kendaraan lapis baja — kekuatan terbesar per unit.' },
  // v7.0.84 (keputusan pemilik 3 Des 2026, dari audit kegunaan): unit
  // ke-4 — Kapal yang selama ini mati total (tanpa sumber, tanpa sink)
  // kini diproduksi Pabrik dan dipakai merekrut Armada Laut. Angka
  // mengikuti tangga yang ada (power 2/5/8/12, upkeep 1/2/3/5,
  // USD 5/10/15/20): di antara Drone dan Kendaraan Berat. Seperti
  // Kendaraan Berat, Armada Laut memperkuat perang lewat pengali kekuatan
  // total (bukan jenis amunisi — amunisi tetap Drone/Senjata saja).
  navy: { type: 'navy', name: 'Armada Laut', commodity: 'Kapal', commodityQty: 1, usd: 15, power: 8, upkeep: 3, desc: 'Kapal perang — penguasa laut, kekuatan di antara Drone dan Kendaraan Berat.' },
};
// Batas pasukan: 50 + 10 per level (Level 1 = 60 unit, Level 10 = 150).
// Tanpa batas, pemain kaya bisa menumpuk ribuan unit dan pengali perang
// pecah — batas ini yang menjaga ×1,5 tetap maksimal.
export const UNIT_CAP_BASE = 50;
export const UNIT_CAP_PER_LEVEL = 10;
export function unitCapFor(level) { return UNIT_CAP_BASE + UNIT_CAP_PER_LEVEL * Math.max(1, level); }
// Kekuatan total = jumlah (qty × power) semua unit. Pengali kerusakan =
// 1 + min(kekuatan, 100) / 200 — kekuatan 20 → ×1,10; 100 → ×1,50 (maks).
export function militaryPowerFor(units) {
  return (units || []).reduce((s, u) => s + (MILITARY_UNITS[u.type || u.unit_type]?.power || 0) * (u.qty || 0), 0);
}
export function unitDamageMult(power) { return 1 + Math.min(Math.max(0, power || 0), 100) / 200; }
export function unitUpkeepFor(units) {
  return (units || []).reduce((s, u) => s + (MILITARY_UNITS[u.type || u.unit_type]?.upkeep || 0) * (u.qty || 0), 0);
}
export function unitCountFor(units) {
  return (units || []).reduce((s, u) => s + (u.qty || 0), 0);
}

// --- Reputasi dagang (Tahap 6) ---
// Tiap transaksi pasar yang SELESAI (beli penawaran / jual ke order beli)
// menambah 1 hitungan untuk pembeli DAN penjual. Tier murni prestise +
// informasi (bukan diskon — emas/USD/harga yang berjalan TIDAK diubah).
export const TRADE_REPUTATION_TIERS = [
  { min: 0, label: 'Pedagang Baru' },
  { min: 10, label: 'Pedagang Aktif' },
  { min: 50, label: 'Pedagang Terpercaya' },
  { min: 150, label: 'Saudagar Besar' },
];
export function tradeReputation(count) {
  const c = Math.max(0, count || 0);
  let cur = TRADE_REPUTATION_TIERS[0];
  let next = null;
  for (const t of TRADE_REPUTATION_TIERS) {
    if (c >= t.min) cur = t;
    else { next = t; break; }
  }
  return { label: cur.label, count: c, nextMin: next?.min ?? null, nextLabel: next?.label ?? null };
}

// --- Event dunia mingguan (Tahap 6) ---
// Satu event berlaku satu minggu dunia (7 hari), bergilir deterministik
// dari nomor hari — tidak ada acak server, tidak ada "bot" yang bermain.
// Efeknya kecil dan sementara (±10–50%), tidak mengubah harga dasar,
// emas, atau USD yang berjalan. Diumumkan lewat notifikasi saat minggu
// berganti + tampil di dashboard dan /api/world.
export const WORLD_EVENTS = [
  { key: 'panen', name: 'Panen Raya', icon: '🌾', effect: 'Upah bahan ADMIN +20%', desc: 'Hasil panen melimpah di seluruh wilayah — upah bahan mentah ADMIN naik 20% minggu ini.' },
  { key: 'festival', name: 'Festival Rakyat', icon: '🎉', effect: 'XP shift +50%', desc: 'Festival rakyat semarak — setiap giliran kerja memberi XP 50% lebih banyak minggu ini.' },
  { key: 'badai', name: 'Badai Besar', icon: '⛈️', effect: 'Perjalanan +5 menit', desc: 'Badai besar melanda kepulauan — semua perjalanan lebih lama 5 menit minggu ini.' },
  { key: 'wabah', name: 'Wabah Melanda', icon: '🤒', effect: 'Biaya latihan +2 emas', desc: 'Wabah melanda — pelatih menaikkan biaya latihan 2 emas minggu ini.' },
  { key: 'booming', name: 'Pasar Bergairah', icon: '📈', effect: 'Pajak penghasilan −1 poin', desc: 'Pasar sedang bergairah — pajak penghasilan turun 1 poin minggu ini.' },
  { key: 'darurat', name: 'Darurat Militer', icon: '⚠️', effect: 'Kerusakan perang +10%', desc: 'Darurat militer diberlakukan — semua serangan perang 10% lebih kuat minggu ini.' },
];
export function worldEventFor(day) {
  const d = Math.max(1, Number(day) || 1);
  return WORLD_EVENTS[Math.floor((d - 1) / 7) % WORLD_EVENTS.length];
}
export function worldEventEndsDay(day) {
  const d = Math.max(1, Number(day) || 1);
  return (Math.floor((d - 1) / 7) + 1) * 7;
}
// Event minggu BERIKUTNYA (v5.7.5 — "Event Dunia Hidup"): supaya dashboard
// bisa menampilkan pratinjau event yang akan datang, tanpa menebak rotasi
// di klien. Rotasi deterministik yang sama seperti worldEventFor.
export function worldEventNext(day) {
  const d = Math.max(1, Number(day) || 1);
  return WORLD_EVENTS[(Math.floor((d - 1) / 7) + 1) % WORLD_EVENTS.length];
}
// Kalender event 6 minggu (v8.0.36 — "Kalender Event Dunia"): seluruh
// rotasi mulai dari minggu berjalan, masing-masing dengan rentang harinya —
// supaya dashboard bisa menampilkan jadwal lengkap (event berjalan, lalu 5
// berikutnya) tanpa menebak rotasi di klien. Entri pertama SELALU sama
// dengan worldEventFor(day); rentang bersambung tanpa jeda (startDay entri
// ke-n+1 = endDay entri ke-n + 1).
export function worldEventCycle(day) {
  const d = Math.max(1, Number(day) || 1);
  const weekIdx = Math.floor((d - 1) / 7);
  const out = [];
  for (let i = 0; i < WORLD_EVENTS.length; i++) {
    const startDay = (weekIdx + i) * 7 + 1;
    out.push({ ...WORLD_EVENTS[(weekIdx + i) % WORLD_EVENTS.length], startDay, endDay: startDay + 6 });
  }
  return out;
}

// --- Batas harga wajar (Tahap 4) DIHAPUS (v7.0.21, perintah pemilik
// 30 Nov 2026: "gada median, ga bebas dong") — harga pasar SEPENUHNYA
// BEBAS, ditentukan pemain tanpa batas median. Dulu: harga jual/order beli
// ditolak bila di luar 0,25×–4× median harga transaksi 14 hari terakhir
// (PRICE_BAND + checkPriceBand/enforcePriceBand di api-core.js) — dihapus
// seluruhnya karena kasus DAMIANEL: Tembaga Mentah 2 emas ditolak padahal
// panduan menjanjikan harga ditentukan pemain. Wash trading tetap dicatat
// di market_flags (log untuk ditinjau admin, bukan ban).
// Wash trading: ≥3 transaksi bolak-balik antara pasangan pembeli↔penjual
// yang sama dalam 24 jam → dicatat di market_flags (log saja, bukan ban).
export const WASH_TRADE = { minTx: 3, hours: 24 };

// --- Retensi data (Tahap 4, audit §5.6) ---
// Dijalankan tiap tick harian. Notifikasi yang belum dibaca TIDAK dihapus;
// riwayat kas negara (treasury_tx) + pengumuman disimpan selamanya.
export const RETENTION = { chatDays: 90, notifReadDays: 30, txDays: 180 };

// --- Bonus bangunan konvoi (Tahap 3 — BUG-7: janji kini DITERAPKAN) ---
// Sebelum Tahap 3, CONVOY_BUILDINGS hanya teks di toko/konvoi tanpa efek
// mekanik. Sekarang tiap bangunan aktif memberi bonus nyata (lihat tick.js,
// api-core.js latih/makan, api-civic.js serang; regen RS di util.js):
// (v6.0.32) ENERGY_DAILY DIHAPUS — konstanta itu didefinisikan tapi tidak
// pernah dipakai: tick harian memulihkan energi sampai PENUH ke batas,
// bukan +100, jadi "+10% pemulihan harian" tidak punya arti mekanik.
// Yang benar-benar diberikan RS Lapangan: batas energi +10 DAN regen
// per-menit +10% (2,2/mnt, lihat energyRegenPerMin di atas).
// Sekolah Keliling: latihan 10% lebih murah (minimal 1 emas).
export function trainCostDiscounted(cost) { return Math.max(1, Math.floor(cost * 0.9)); }
// Gudang Industri: produksi perusahaan +10% (dibulatkan).
export function productionWithBonus(amount) { return Math.round(amount * 1.1); }
// Bonus produksi BERTUMPUK (v7.0.81): tiap bangunan produksi aktif
// (Gudang Industri + Bengkel Lapangan) mengalikan ×1,1 — dua bangunan
// = ×1,21 (bukan +20%). `count` = jumlah bangunan produksi aktif
// pemilik (0, 1, atau 2). productionWithBonus di atas = count 1.
export function productionWithBonusCount(amount, count) {
  const n = Math.max(0, Math.min(2, Number(count) || 0));
  return Math.round(amount * Math.pow(1.1, n));
}
// Bangunan yang memberi bonus produksi (v7.0.81): 'industry' (Gudang
// Industri) + 'workshop' (Bengkel Lapangan) — dipakai tick.js menghitung
// berapa bangunan produksi aktif per pemilik.
export const PRODUCTION_BUILDINGS = ['industry', 'workshop'];
// Pos Militer: kerusakan perang +10% (dibulatkan).
export function warDamageWithBonus(damage) { return Math.round(damage * 1.1); }

// --- Bangunan konvoi ---
// Biaya BANGUN: BAHAN MENTAH dari inventaris pembangun (tiket #20 LIO,
// 28 Nov 2026) — bukan lagi 10 emas. Resep dipilih mengikuti contoh
// pemain (RS Lapangan: 20 Gandum + 30 Besi) dan seimbang dengan upah
// ADMIN (1 shift ≈ 38–44 bahan): 1–2 shift cukup untuk 1 bangunan.
// v7.0.81 (perintah pemilik 3 Des 2026 17:59 WIB — "tambah kegunaan
// Bahan Bangunan"): Bengkel Lapangan (workshop) — bangunan konvoi ke-5,
// memakai 10× Bahan Bangunan + 20× Kayu; efeknya +10% produksi
// perusahaan, MENUMPUK dengan Gudang Industri (keduanya aktif = ×1,21).
// Bahan tingkat atas bisa menggantikan setingkat (aturan v7.0.16 / fix
// #84) seperti bangunan konvoi lainnya.
export const CONVOY_BUILDINGS = [
  { type: 'health', name: 'Rumah Sakit Lapangan', desc: '+10% regen energi/menit (2,2/mnt) + batas energi +10', cost: [{ name: 'Gandum Mentah', qty: 20 }, { name: 'Besi Mentah', qty: 30 }] },
  { type: 'education', name: 'Sekolah Keliling', desc: 'Latihan 10% lebih murah', cost: [{ name: 'Kayu', qty: 20 }, { name: 'Kapas Mentah', qty: 20 }] },
  { type: 'industry', name: 'Gudang Industri', desc: '+10% produksi perusahaan', cost: [{ name: 'Besi Mentah', qty: 30 }, { name: 'Batu Bara', qty: 20 }] },
  { type: 'military', name: 'Pos Militer', desc: '+10% kerusakan perang', cost: [{ name: 'Besi Mentah', qty: 30 }, { name: 'Minyak Mentah', qty: 10 }] },
  { type: 'workshop', name: 'Bengkel Lapangan', desc: '+10% produksi perusahaan (menumpuk dengan Gudang Industri)', cost: [{ name: 'Bahan Bangunan', qty: 10 }, { name: 'Kayu', qty: 20 }] },
];

// Slot konvoi (Tahap 7): 1 slot dasar + 1 per ambang level (25/50/100) +
// 1 bila Premium aktif. Dulu rumus yang sama ditulis 3× di api-core.js
// (GET + POST /api/convoy) — sekarang satu fungsi, dipakai server di
// kedua endpoint. Premium memberi +1 slot (bukan "slot keempat" seperti
// yang dulu tertulis di teks toko — teksnya ikut diperbaiki).
export const CONVOY_SLOT_LEVELS = [25, 50, 100];
export function convoySlotsFor(citizen) {
  const levelSlots = CONVOY_SLOT_LEVELS.filter((lv) => (citizen?.level || 0) >= lv).length;
  const premiumSlot = (citizen?.premium_until || 0) > Date.now() ? 1 : 0;
  return 1 + levelSlots + premiumSlot;
}

// Ambang level berikutnya yang memberi +1 slot konvoi (null bila sudah
// melewati semua ambang 25/50/100) — dipakai pesan "slot penuh" (#86)
// supaya pemain Premium tidak disuruh beli Premium lagi, dan info slot
// berikutnya di halaman konvoi.
export function nextConvoySlotLevel(citizen) {
  return CONVOY_SLOT_LEVELS.find((lv) => (citizen?.level || 0) < lv) ?? null;
}

// --- Minuman energi (tiket #17 LIO, 28 Nov 2026) ---
// Kaleng minuman energi: dibeli di Inventaris seharga 0,10 emas/kaleng,
// sekali minum +1 energi (dibatasi cap energi pemain). Ada jeda 2 menit
// antar minum (ENERGY_DRINK_COOLDOWN_MS) — berlaku untuk minum manual;
// runner Mode Brutal meminumkan otomatis 1× per 5 menit, jadi jeda ini
// praktis tidak mengikatnya, tapi minumannya tetap mencatat last_drink_at.
export const ENERGY_DRINK_NAME = 'Minuman Energi';
export const ENERGY_DRINK_PRICE_GOLD = 0.10;
export const ENERGY_DRINK_ENERGY = 1;
export const ENERGY_DRINK_COOLDOWN_MS = 2 * 60 * 1000;

// --- Redesain dunia (27 Nov 2026): tanpa negara awal + parlemen 28 Nov ---
// Dunia mulai TERPECAH: semua wilayah merdeka (tidak bernegara). Warga yang
// membentuk negara; wilayah bisa bergabung (unifikasi) lewat voting warga
// wilayah itu. Parlemen sebagai fitur dibuka 28 November 2026 20:00 WIB
// (dipercepat dari 2 Des 2026 — perintah pemilik 28 Nov 2026) — tanggal
// buka disimpan di db_meta ('parliament_opens_at') supaya bisa diubah
// admin tanpa deploy; konstanta ini hanya nilai SEED-nya.
export const PARLIAMENT_OPENS_AT_DEFAULT = Date.parse('2026-11-28T20:00:00+07:00');
export function parliamentOpen(now = Date.now(), opensAt = PARLIAMENT_OPENS_AT_DEFAULT) { return now >= opensAt; }
// Format sisa waktu sampai parlemen dibuka, gaya "4 hari 11 jam 30 mnt".
export function parliamentCountdownText(now = Date.now(), opensAt = PARLIAMENT_OPENS_AT_DEFAULT) {
  const ms = Math.max(0, opensAt - now);
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (d > 0) return `${d} hari ${h} jam ${mm} mnt`;
  if (h > 0) return `${h} jam ${mm} mnt`;
  return `${mm} mnt`;
}

// --- Perang antar-negara + pendudukan + mosi parlemen (v5.7.0) ---
// Mayoritas mosi parlemen (v7.0.20, koreksi pemilik 30 Nov 2026:
// "pemilihan parlemen itu butuh 51% suara, ga harus 31/60") — mosi
// nama negara + mosi perang lolos bila YA > 50% dari suara yang masuk
// (minimal 51% suara), dihitung dinamis dari suara yang benar-benar
// masuk — BUKAN angka tetap 31 dari 60 kursi, karena kursi bisa kosong.
// 0 suara masuk = tidak lolos. (UU biasa tetap lolos bila YA > TIDAK,
// lihat tick.js. Garis mayoritas KURSI hemicycle tetap 31 dari 60.)
export function hasParliamentMajority(yesVotes, noVotes) {
  const yes = Number(yesVotes) || 0;
  const no = Number(noVotes) || 0;
  const total = yes + no;
  if (total <= 0) return false;
  return yes * 2 > total;
}
// Mosi perang divoting 5 jam (perintah pemilik 4 Des 2026 — dulu 3 hari
// seperti anggaran/pemakzulan; keluhan Vincent: "nunggu 3 hari" terlalu
// lama); mosi nama negara divoting 7 hari (seperti UU).
export const WAR_MOTION_VOTE_MS = 5 * HOUR_MS;
export const NAME_MOTION_VOTE_DAYS = 7;
// Petisi pembuka pemilu parlemen (v5.7.0, Tugas 6): tiap wilayah di sebuah
// negara butuh minimal 5 warga pendukung (level >= 5 + usia akun >= 3
// hari — syarat yang sama dengan hak pilih) sebelum pemilu parlemen
// negara itu dibuka tick. Pemilu presiden TIDAK kena gate ini.
// (v6.0.0, "Buka Politik"): pemilu parlemen PERTAMA sebuah negara hanya
// butuh 1 pendukung per wilayah (PARLIAMENT_PETITION_FIRST) — perintah
// pemilik 29 Nov 2026 17:52 WIB ("setiap kepulauan butuh 1 aja"); ambang 5
// tetap berlaku untuk siklus berikutnya (lihat parliamentPetitionNeeded
// di api-civic.js — pembeda: ada/tidaknya pemilu parlemen 'closed').
export const PARLIAMENT_PETITION_PER_REGION = 5;
export const PARLIAMENT_PETITION_FIRST = 1;
// Pemberitahuan deklarasi perang langsung presiden (v6.0.0): perang yang
// dideklarasikan presiden selagi 0 kursi parlemen terisi baru AKTIF 24
// jam setelah deklarasi (status 'declared' sampai tick mengaktifkannya).
export const WAR_DECLARE_NOTICE_MS = DAY_MS;
// Nama negara: pendiri TIDAK memilih nama lagi (v5.7.0) — negara baru
// dibuat tanpa nama (NULL) dan nama ditetapkan parlemen lewat mosi.
// Placeholder tampil di semua tempat yang merender nama negara.
export const COUNTRY_NAME_PLACEHOLDER = 'Belum Dinamai';
export const COUNTRY_NAME_MIN = 3;
export const COUNTRY_NAME_MAX = 40;
// Biaya notaris mosi parlemen (nama negara / perang): 5 emas, seperti UU.
export const MOTION_COST_GOLD = 5;

// --- Ideologi negara (dipilih presiden ATAU lewat UU jenis 'ideology') ---
// Efeknya NYATA (bukan teks): klaim harian, upah ADMIN, pajak, kerusakan
// perang. Konservatisme netral (baseline). Daftar ini satu-satunya sumber
// kebenaran — dipakai server (pajak/upah/klaim/perang) + halaman Negara.
export const COUNTRY_IDEOLOGIES = [
  { id: 'Konservatisme', label: 'Konservatisme', desc: 'Netral — tanpa efek angka.', claimBonus: 0, adminPayMult: 1, taxDelta: 0, warDamageMult: 1 },
  { id: 'Sosialisme', label: 'Sosialisme', desc: 'Pasokan harian +2 emas; upah lowongan ADMIN +10%.', claimBonus: 2, adminPayMult: 1.1, taxDelta: 0, warDamageMult: 1 },
  { id: 'Liberalisme', label: 'Liberalisme', desc: 'Pajak penghasilan −1 poin (minimal 0%).', claimBonus: 0, adminPayMult: 1, taxDelta: -1, warDamageMult: 1 },
  { id: 'Nasionalisme', label: 'Nasionalisme', desc: 'Kerusakan perang +10% untuk semua warga negara.', claimBonus: 0, adminPayMult: 1, taxDelta: 0, warDamageMult: 1.1 },
];
export function ideologyDef(id) {
  return COUNTRY_IDEOLOGIES.find((x) => x.id === id) || COUNTRY_IDEOLOGIES[0];
}

// --- Sistem pemerintahan (dipilih presiden ATAU lewat UU jenis 'system') ---
// Efeknya TATA KELOLA (bukan sekadar label):
// - presidensial: presiden dipilih seluruh warga negara; mengangkat menteri.
// - parlementer: presiden dipilih seluruh warga negara (perintah pemilik 30 Nov 2026 11:07 WIB).
// - imperial: presiden bergelar Kaisar; TIDAK ada pemilu presiden otomatis —
//   menjabat sampai dimakzulkan (bila kosong, pemilu pengisi kekosongan
//   dijadwalkan sekali).
// - diktator: presiden bergelar Diktator; tanpa pemilu otomatis; presiden
//   bisa mengubah pajak penghasilan langsung 1–5% tanpa parlemen.
export const GOVERNMENT_SYSTEMS = [
  { id: 'presidensial', label: 'Presidensial', desc: 'Presiden dipilih seluruh warga negara; mengangkat menteri.', presidentTitle: 'Presiden', autoPresidentElection: true },
  { id: 'parlementer', label: 'Parlementer', desc: 'Presiden dipilih seluruh warga negara.', presidentTitle: 'Presiden', autoPresidentElection: true },
  { id: 'imperial', label: 'Imperial', desc: 'Presiden bergelar Kaisar; tanpa pemilu otomatis — menjabat sampai dimakzulkan.', presidentTitle: 'Kaisar', autoPresidentElection: false },
  { id: 'diktator', label: 'Diktator', desc: 'Presiden bergelar Diktator; tanpa pemilu otomatis; presiden bisa mengubah pajak langsung (1–5%).', presidentTitle: 'Diktator', autoPresidentElection: false },
];
export function systemDef(id) {
  return GOVERNMENT_SYSTEMS.find((x) => x.id === id) || GOVERNMENT_SYSTEMS[0];
}

// --- Mendirikan negara + unifikasi wilayah ---
// Pendiri: Level 10 + 100 emas; wilayah pendiri harus merdeka (belum
// bernegara) dan menjadi ibu kota + wilayah pertama. Unifikasi: warga
// wilayah merdeka (Level 5) mengusulkan wilayahnya bergabung ke sebuah
// negara; warga wilayah itu voting 3 hari; lolos bila YA > TIDAK dan YA
// minimal 3 (supaya satu orang tidak bisa menyeret satu wilayah).
export const COUNTRY_FORM_MIN_LEVEL = 10;
export const COUNTRY_FORM_COST_GOLD = 100;
export const COUNTRY_JOIN_MIN_LEVEL = 5;
export const COUNTRY_JOIN_VOTE_DAYS = 3;
export const COUNTRY_JOIN_MIN_YES = 3;
// Jadwal pemilu pertama sebuah negara baru: presiden 7 hari setelah
// didirikan; parlemen paling cepat saat parlemen dibuka (28 Nov 2026 20:00 WIB),
// atau 3 hari setelah didirikan bila negara itu baru dibentuk sesudahnya.
export const PRESIDENT_ELECTION_DELAY_DAYS = 7;
export const PARLIAMENT_ELECTION_DELAY_DAYS = 3;
// Pemilu (Tahap 7): masa pemungutan suara 3 hari — dulu literal
// `3 * 24 * 60 * 60 * 1000` di 6 tempat (pendirian negara + tick
// ensureElections). Syarat usia warga untuk memilih juga 3 hari, tapi itu
// aturan BERBEDA (bukan durasi pemilu) — konstanta terpisah supaya
// mengubah satu tidak ikut mengubah yang lain.
export const ELECTION_VOTE_DAYS = 3;
export const ELECTION_VOTE_MS = ELECTION_VOTE_DAYS * DAY_MS;
export const ELECTION_VOTE_MIN_AGE_DAYS = 3;
export const ELECTION_VOTE_MIN_AGE_MS = ELECTION_VOTE_MIN_AGE_DAYS * DAY_MS;
// Pemilu parlemen berulang tiap 30 hari (siklusnya, bukan masa voting).
export const PARLIAMENT_ELECTION_CYCLE_DAYS = 30;

// --- Undang-undang bermuatan mekanik (Tahap 5 — BUG-9) ---
// Sebelum Tahap 5, UU yang disahkan hanya berubah status jadi 'executed'
// tanpa efek apa pun (teater). Sekarang tiap UU punya JENIS + NILAI, dan
// saat lolos voting, tick menerapkan efeknya ke baris country (satu-satunya
// sumber kebenaran tarif/angka negara — bukan hardcode di game.js).
// 'general' = UU umum tanpa efek mekanik (tetap boleh diusulkan; UI wajib
// jujur menyebutnya tidak mengubah angka game).
// value disimpan apa adanya di laws.value; validasi rentang di api-civic.js.
export const LAW_KINDS = {
  tax_income: { label: 'Ubah Pajak Penghasilan', hint: 'Tarif baru 1–5% (saat ini lihat halaman Negara). Berlaku untuk penjualan pasar + gaji.', min: 1, max: 5 },
  // (Tahap 7) Pajak impor bisa diubah parlemen — sebelumnya jenis UU ini
  // tidak ada, jadi kolom tax_import tidak bisa diubah dan pasar global
  // mengabaikannya. Efeknya: harga beli pasar global + tarif impor negara
  // pembeli; pajaknya masuk kas negara pembeli.
  tax_import: { label: 'Ubah Pajak Impor', hint: 'Tarif baru 1–5% (saat ini lihat halaman Negara). Berlaku untuk pembelian di pasar global.', min: 1, max: 5 },
  admin_pay: { label: 'Ubah Upah Lowongan ADMIN', hint: 'Upah baru 80–120% dari upah dasar (100% = normal). Berlaku untuk semua lowongan ADMIN.', min: 80, max: 120 },
  travel: { label: 'Ubah Biaya Perjalanan', hint: 'Tiket yang dibutuhkan per perjalanan: 1 atau 2.', min: 1, max: 2 },
  // Redesain dunia: ideologi/sistem bisa diubah parlemen lewat UU (nilai =
  // indeks daftar: ideologi 0=Konservatisme, 1=Sosialisme, 2=Liberalisme,
  // 3=Nasionalisme; sistem 0=Presidensial, 1=Parlementer, 2=Imperial,
  // 3=Diktator) ATAU langsung oleh presiden (lihat /api/country/ideology
  // dan /api/country/system). Presiden tetap bisa mengubah langsung walau
  // UU jenis ini juga tersedia — sesuai perintah pemilik.
  ideology: { label: 'Ubah Ideologi Negara', hint: 'Ideologi baru (angka): 0=Konservatisme, 1=Sosialisme, 2=Liberalisme, 3=Nasionalisme.', min: 0, max: 3 },
  system: { label: 'Ubah Sistem Pemerintahan', hint: 'Sistem baru (angka): 0=Presidensial, 1=Parlementer, 2=Imperial, 3=Diktator.', min: 0, max: 3 },
  general: { label: 'UU Umum (tanpa efek angka)', hint: 'Pernyataan/aturan umum — tidak mengubah angka game.', min: null, max: null },
};
// Kalimat efek untuk notifikasi + arsip UU (dipakai tick saat UU disahkan).
export function lawEffectText(kind, value) {
  if (kind === 'tax_income') return `Pajak penghasilan kini ${value}%.`;
  if (kind === 'tax_import') return `Pajak impor kini ${value}%.`;
  if (kind === 'admin_pay') return `Upah lowongan ADMIN kini ${value}% dari upah dasar.`;
  if (kind === 'travel') return `Perjalanan kini butuh ${value} Tiket.`;
  if (kind === 'ideology') return `Ideologi negara kini ${COUNTRY_IDEOLOGIES[Math.round(Number(value))]?.label || value}.`;
  if (kind === 'system') return `Sistem pemerintahan kini ${GOVERNMENT_SYSTEMS[Math.round(Number(value))]?.label || value}.`;
  return 'UU umum — tidak mengubah angka game.';
}

// --- Anggaran negara (Tahap 5) — wewenang Menteri Ekonomi ---
// Menteri Ekonomi mengusulkan anggaran; parlemen voting 3 hari; bila lolos,
// biayanya dipotong dari kas negara dan efeknya berlaku 7 hari. Satu
// anggaran aktif dalam satu waktu (yang baru menggantikan yang lama).
export const BUDGET_KINDS = {
  claim: { label: 'Pasokan Harian +2 Emas', desc: 'Klaim harian memberi +2 emas tambahan (7 emas) selama 7 hari.', min: 50, max: 500 },
  train: { label: 'Latihan 10% Lebih Murah', desc: 'Biaya latihan semua warga 10% lebih murah selama 7 hari.', min: 50, max: 500 },
  war: { label: 'Dana Perang (+10% Kerusakan)', desc: 'Serangan garis depan semua warga +10% kerusakan selama 7 hari.', min: 50, max: 500 },
};
export const BUDGET_DURATION_MS = 7 * DAY_MS;
export const BUDGET_VOTE_DAYS = 3;

// --- Mobilisasi & hari libur (Tahap 5) — wewenang menteri ---
// Mobilisasi (Menteri Pertahanan): 100 emas kas negara, kerusakan perang
// semua warga +10% selama 24 jam. Hari libur (Menteri Dalam Negeri):
// 50 emas kas negara, semua warga +20 energi (maks batas masing-masing),
// sekali per 24 jam.
export const MOBILIZE_COST_GOLD = 100;
export const MOBILIZE_DURATION_MS = DAY_MS;
export const MOBILIZE_DAMAGE_MULT = 1.1;
export const HOLIDAY_COST_GOLD = 50;
export const HOLIDAY_ENERGY = 20;
export const HOLIDAY_COOLDOWN_MS = DAY_MS;

// --- Pakta antar organisasi (Tahap 5 — diplomasi tanpa multi-negara) ---
// Dua organisasi bisa mengikat pakta (harus disetujui ketua kedua belah
// pihak). Perjanjian dagang: pajak penghasilan jual-beli antar anggota
// kedua organisasi dipotong setengah. Pakta pertahanan: anggota kedua
// organisasi mendapat +10% kerusakan perang.
export const PACT_KINDS = {
  trade: { label: 'Perjanjian Dagang', desc: 'Pajak penghasilan antar anggota kedua organisasi dipotong 50%.' },
  defense: { label: 'Pakta Pertahanan', desc: 'Anggota kedua organisasi +10% kerusakan perang.' },
};
export const TRADE_PACT_TAX_MULT = 0.5;
export const DEFENSE_PACT_DAMAGE_MULT = 1.1;
export const BUDGET_WAR_DAMAGE_MULT = 1.1;
