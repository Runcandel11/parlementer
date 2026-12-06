# ARSITEKTUR.md — Parlementer

Dokumen ini mencatat keputusan arsitektur + aturan sumber-tunggal (single
source of truth) supaya agen berikutnya tidak mengulang asumsi yang salah.
Ditulis di Tahap 7 (v4.1.0, 28 Nov 2026). Perilaku game yang lengkap ada di
`README.md`; audit tahap overhaul ada di `AUDIT.md`.

## 1. Gambaran sistem

- **Stack:** Node.js 22 + Express. **Dua database:** SQLite (lokal/pengembangan
  + tes) dan Postgres (production, VPS). Satu adapter di `src/db.js` yang
  menormalkan perbedaan (placeholder `?` vs `$1`, `INSERT OR IGNORE` vs
  `ON CONFLICT DO NOTHING`, `strftime` vs `EXTRACT`).
- **ATURAN UPSERT (bug #90, 2 Des 2026):** di `ON CONFLICT ... DO UPDATE SET`,
  kolom di ruas kanan HARUS dikualifikasi (`tabel.kolom + excluded.kolom`) —
  bentuk `SET shares = shares + ?` DITOLAK Postgres sungguhan dengan
  `column reference "shares" is ambiguous` (42702: nama tanpa kualifikasi
  cocok dengan baris lama DAN `excluded`), dan ditolak bahkan saat TIDAK
  ada konflik (Postgres menganalisis klausa itu saat plan). SQLite lokal
  menyelesaikan nama itu ke tabel target, jadi semua tes lokal lolos dan
  bug ini hanya muncul di live — SEMUA pembelian saham IPO gagal sejak
  v7.0.68 sampai perbaikan v7.0.73. Pola benar sudah dipakai
  `api-military.js` (`military_units.qty + excluded.qty`) dan e2e.js
  (`inventory.qty + excluded.qty`). Penjaga: `test/ipo-ambig-dom.js`
  (asersi bentuk query + 3 jalur upsert saham) dan seksi [57]
  `test/pg-verify.mjs` (upsert persis + kontrol negatif bentuk lama
  terhadap Postgres sungguhan). Catatan: pg-mem JUGA menolak bentuk
  lama — itu perilaku Postgres yang benar, bukan keterbatasan emulator.
- **Deploy LIVE:** VPS Ubuntu (parlementer.my.id) — Node + Postgres lokal,
  systemd service `parlementer`, nginx reverse proxy, HTTPS Let's Encrypt.
  Setiap push ke `master` ditarik otomatis oleh cron auto-pull di VPS
  (tiap 3 menit: `git pull --ff-only` → `npm install` bila `package.json`
  berubah → restart service). **Jangan sentuh VPS langsung dari VM agen —
  SSH keluar diblokir runtime; deploy lewat push.**
- **Vercel** (parlementer.vercel.app) hanya redirector 308 ke parlementer.my.id.
- **Polling, bukan real-time:** tidak ada websocket. Klien mem-poll
  `/api/me` + `/api/world` (interval 5 detik untuk chat). Tick harian
  berjalan per-request (lazy, saat ada yang membuka game) + interval
  10 menit di server — tanpa cron eksternal.
- **Satu dunia, satu akun = satu warga.** ID warga `PL-000001` dst.

## 2. Keputusan dunia (jangan diubah tanpa perintah pemilik)

- **100% pemain asli, tanpa bot.** Semua daftar mulai KOSONG (pasar 0
  penawaran, 0 partai, 0 artikel, 0 perang). Satu-satunya pengecualian:
  18 lowongan ADMIN di Pekerjaan sebagai modal awal, **dibayar bahan
  mentah, bukan uang**.
- **Tidak ada negara awal.** Dunia mulai terpecah: 17 wilayah independen.
  Negara didirikan pemain (Level 10 + 100 emas); pendiri BUKAN otomatis
  presiden (dipilih pemilu). **Parlemen dibuka 28 November 2026 20:00 WIB** (kunci
  `parliament_opens_at` di `db_meta`; konstanta di `game.js` hanya seed awal).
- **Kewarganegaraan mengikuti wilayah asal** (`citizens.home_region_id`),
  lokasi saat ini di `citizens.region_id`. Travel butuh waktu
  (2 menit + 1 menit per 100 km, maks 30 menit) dan diselesaikan secara
  lazy saat `loadCitizen` — tanpa cron/tick.
- **Mata uang ganda:** USD (ekonomi dalam game) + emas (mata uang keras).
  Tampilan rupiah (Rp, kurs 18.300/USD) hanya konversi tampilan — DB tetap
  menyimpan USD.
- **Toko resmi** (Premium + paket) dibayar via WhatsApp pemilik; admin
  memenuhi pembelian manual lewat panel grant. Admin TIDAK punya toko
  sendiri. Notifikasi membedakan **PEMBELIAN** dari **HADIAH**.
- **Katalog toko diperbanyak (v7.0.83, perintah pemilik 3 Des 2026:
  SEMUA):** 6 paket (WARGA Rp10.000, PERINTIS Rp25.000, BANGSAWAN
  Rp75.000 di samping 3 lama) + Premium 2 bln Rp9.000 / 9 bln Rp35.000 +
  3 boost (XP +1.000 Rp10.000; NAIK 1 LEVEL Rp25.000, LOMPAT 3 LEVEL
  Rp50.000 — sekali-beli) + 3 paket emas (1.000/5.000/15.000 emas).
  Pemenuhan SATU endpoint admin `POST /api/shop/fulfill {user_id,
  product_id}` (registry `SHOP_TOPUP_PRODUCTS` di `game.js`; Brutal Mode
  tetap endpoint sendiri `/api/shop/brutal-mode`); efek + leaderboard
  top-up + jejak `shop_purchases` + log admin + notifikasi dalam satu
  transaksi (skema 69 → 70). **Aturan pemilik: boost MENTOK LEVEL 10**
  — efek dipotong tepat di Level 10, pemain Level ≥ 10 ditolak; boost
  tanpa emas level-up / payout referral / kronik.
- **Energi:** pulih +2/menit (lazy dari waktu berlalu, jadi pemain offline
  ikut pulih). Batas = `energyCapFor(level, premium, convoy)`:
  `100 + 5×(level−1) + 20 Premium + 10 RS Lapangan`.
- **Klaim harian:** `DAILY_CLAIM` = +5 emas, +50 USD, +40 XP.
- **Emas naik level (v5.7.3):** setiap naik level, +5 × level BARU emas
  (`LEVEL_UP_GOLD_PER_LEVEL` = 5 di `game.js`, `levelUpGoldFor(level)`),
  diganjar atomik di `addXp` — satu-satunya jalur naik level live.
  Tidak berlaku surut.
- **Referral:** pengundang +200 emas + 2 hari premium; pendaftar +100 emas
  + 1 hari premium; cair saat pendaftar mencapai Level 3; maks 5/hari.
- **Kredit skor:** mulai 100; laporan chat TERBUKTI benar oleh admin → −10;
  pulih +1/hari; batasan bertingkat 80/60/40/20; skor 0 = banned otomatis
  (bisa banding; unban mengembalikan skor ke 50).
- **Militer:** 3 unit (Infanteri / Drone Perang / Kendaraan Berat); batas
  pasukan 50 + 10×level; pengali kerusakan perang 1 + min(power,100)/200
  (maks ×1,5); perawatan harian di tick.
- **Partai (v5.6.0 + v5.7.2 + v5.7.3):** halaman detail `#/parties/<id>` menampilkan isi +
  daftar member dengan jabatan (publik — nama warga sudah tampil di chat /
  peringkat / daftar partai). Nama member bisa diklik → profil publik
  (`data-goto="#/profile/<username>"`); anggota parlemen bertanda 🏛️
  (`is_mp` dari `party_seats` di negara wilayah asal member — atau, fix #97
  v7.0.81, dari penunjukan ketua ke kursi kosong partai di negara lain:
  `party_mp_assignments`).
  Role: ketua (`leader`) | sekretaris
  (`secretary`) | anggota (`member`) | lamaran (`pending`). Hanya ketua
  yang bisa mengangkat/mencopot sekretaris; sekretaris membantu
  menyetujui/menolak lamaran sama seperti ketua. **v7.0.81 (fix #97) — ketua bisa
  menunjuk anggota mengisi kursi kosong partai di negara lain
  (`POST /api/parties/:id/mp-assign`, tabel `party_mp_assignments`):** anggota
  yang kewarganegaraannya di luar negara kursi tidak jadi MP otomatis, jadi
  ketua menunjuknya (satu kursi per anggota, tidak melebihi `seats`, hanya yang
  belum MP lewat jalur lama); yang ditunjuk bersidang di parlemen negara kursi
  itu (`getMpCountry()` — usul/vote UU, mosi, pemakzulan, vote anggaran).
  Penunjukan nonaktif otomatis bila partai kehilangan kursi di negara itu, dan
  terhapus bila anggota keluar/di-kick/partai bubar. **v5.7.3 — ketua bisa
  mengganti nama + singkatan partai (`POST /api/parties/:id/rename`,
  biaya 50 emas per perubahan, validasi sama seperti pendirian termasuk
  keunikan, atomik, anggota lain diberi notifikasi).** **v5.7.2 — ketua bisa
  mengeluarkan anggota (`POST /api/parties/:id/kick`, tombol "Keluarkan" di
  daftar member) dan membubarkan partai (`POST /api/parties/:id/dissolve`,
  tombol merah "Bubarkan Partai")** — keduanya server-enforced, ketua
  saja; ketua tidak bisa kick dirinya sendiri. **Kick:** anggota kehilangan
  `party_id`; kursi parlemen partai TIDAK berubah (party_seats adalah
  alokasi per partai, dihitung ulang tiap pemilu ditutup) — status anggota
  parlemen yang di-kick hilang otomatis karena `isMpCitizen()` mensyaratkan
  party_id yang punya kursi; pencalonan presiden yang sudah berjalan TIDAK
  dibatalkan (dinilai saat nominasi; suara yang sudah masuk tetap sah).
  **Dissolve (atomik):** baris partai + seluruh `party_members` (termasuk
  lamaran pending) + `party_seats` partai itu dihapus; semua mantan anggota
  jadi tidak berpartai dan diberi notifikasi; **kursi parlemen partai ikut
  hilang sampai pemilu parlemen berikutnya**. **Dissolve DITOLAK (400) bila
  partai punya kandidat di pemilu yang sedang berjalan (`status='open'`)**
  — suara yang sudah masuk tidak boleh hangus, dan tick penutup pemilu
  parlemen akan mengalokasikan kursi ke partai yang sudah tidak ada (FK
  `party_seats → parties`). "Serahkan kepemimpinan" BELUM ADA — susulan.
  Semua hak dicek di server (`partyCanManage` + cek `leader_id`), bukan
  cuma di client. Lamaran pending hanya terlihat oleh ketua/sekretaris
  partai itu. Kolom `party_members.role` tidak punya CHECK constraint,
  jadi role `secretary` tidak butuh migrasi skema.
- **Event dunia mingguan:** rotasi 6 minggu deterministik dari nomor hari
  dunia (`worldEventFor(day)`): Panen Raya, Festival Rakyat, Badai Besar,
  Wabah Melanda, Pasar Bergairah, Darurat Militer.
- **Versioning:** kecil +0.0.1, sedang +0.1, besar +1. Konstanta `VERSION`
  di `src/game.js`; dikirim lewat `/api/world` + `/api/me`; footer
  menampilkan "Parlementer vX.Y.Z". Setiap update (yang diumumkan pemilik)
  masuk Pemberitahuan + Buku Panduan sebagai riwayat bernomor.

## 3. Register sumber-tunggal (Tahap 7)

Semua angka yang dipakai lebih dari satu sistem **harus** berasal dari
satu tempat. Bila menemukan duplikasi, pindahkan ke sini:

| Angka | Sumber tunggal | Dipakai oleh |
|---|---|---|
| Durasi 1 hari | `DAY_MS` (`game.js`) | klaim, FX TTL, cooldown, pemilu, perang, holiday |
| Klaim harian | `DAILY_CLAIM` (`game.js`) | handler klaim, README |
| Pajak penghasilan | `getIncomeTaxRate(t, country)` (`api-civic.js`) | shift, pasar, region, country summary |
| Pajak impor | `getImportTaxRate(t, country)` (`api-civic.js`) | beli pasar global, kas negara |
| Batas energi | `energyCapFor(level, premium, convoy)` (`util.js`) | regen, dashboard, `/api/me` |
| Laju regen energi | `energyRegenPerMin(hasHealth)` / `energyRegenMilliPerMin` (`game.js`, 2000/2200 mili-energi/menit — 2,0 tanpa RS, 2,2 dengan RS Lapangan aktif) | `applyEnergyRegen` (`util.js`), `/api/me` `regenPerMin`, popover energi klien |
| Hari dunia | `getWorldDay(t?)` (`db.js`) | semua handler yang butuh event dunia |
| Jeda latihan | `trainCooldownMs(newLevel, eduLevel, regionEdu)` + `trainSpeedMult(eduLevel, regionEdu)` (`game.js`) | handler latih, `/api/me` |
| Jendela voting pemilu | `ELECTION_VOTE_MS` (`game.js`) | pemilu, tick |
| Usia warga minimum untuk memilih | `ELECTION_VOTE_MIN_AGE_MS` (`game.js`) | DIHAPUS v5.7.20 — semua warga bisa memilih (termasuk Level 1); konstanta pensiun, tidak dipakai server mana pun; anti-curang diganti deteksi IP (lihat §5) |
| TTL penawaran valas | `FX_OFFER_TTL_MS` (`game.js`) | valas |
| Biaya pemberontakan | `REBEL_COST` / `REBEL_COST_CAPITAL` (`game.js`) | pemberontakan |
| Durasi perang | `WAR_DURATION_MS` (`game.js`) | perang |
| Cooldown chat | `CHAT_COOLDOWN_MS`, `CHAT_COUNT_WINDOW_MS`, `CHAT_COUNT_MIN_WORDS` (`game.js`) | chat, misi harian |
| Slot konvoi | `convoySlotsFor(citizen)` (`game.js`) | GET + POST `/api/convoy` |
| UU yang tersedia | `LAW_KINDS` (`game.js`) | usul UU, `lawEffectText`, tick |
| Harga pasar acuan | `COMMODITIES` (`game.js`) — harga SEPENUHNYA BEBAS, ditentukan pemain; band median 14 hari (`checkPriceBand`) DIHAPUS v7.0.21 | pasar lokal/global, chart |
| Hadiah klik share link | `SHARE_GOLD_PER_CLICK` = 10, `SHARE_MAX_GOLD_PER_DAY` = 200, `SHARE_MAX_CLICKS_PER_DAY` = 20 (`game.js`) | klik `/s/:code`, GET `/api/share`, GET `/api/admin/share`, tes |
| Hadiah banner | `BANNER_REWARD_GOLD` = 15, TANPA batas harian (cap 10/hari dihapus 29 Nov 2026), `BANNER_VIEW_MS` = 10 detik, `ADSENSE_BANNER_SLOT` (env) ATAU `MONETAG_BANNER_ZONE` = '12375708' (In-Page Push "Excited tag", `game.js`) | POST `/api/ads/banner/start` + `/reward`, halaman #/ads, tes e2e [37] + ads-dom |
| Upah perusahaan maks | TIDAK ADA batas tetap (v5.0.0) — gaji maksimal = USD yang sedang dipegang pemilik perusahaan; gaji dipotong dari pemilik saat shift; bila pemilik tak mampu bayar, shift gagal (`performShift`, `api-core.js`) | POST `/api/companies/:id/job`, PATCH `/api/jobs/:id`, POST `/api/jobs/shift`, UI edit upah + panel CARA KERJA |
| Shift maks per tekan | `SHIFT_MAX_PER_CALL` = 10 (`game.js`) | POST `/api/jobs/shift` (multi-shift) |
| Pesan error HEIC | `HEIC_ERROR_MESSAGE` (`util.js`) + `IMAGE_ERROR_HEIC` (`app.js`) — jaga selaras | endpoint foto profil/perusahaan, klien `isHeicFile` |

## 4. Duplikasi yang DITERIMA (jangan "diperbaiki" sembarangan)

- **Rumus batas energi di SQL tick harian** (`src/tick.js`, reset harian)
  masih menulis `100 + 5*(level-1) + 20 premium + 10 health` secara inline
  karena SQL tidak bisa memanggil helper JS `energyCapFor`. **Jaga agar
  keduanya sinkron** setiap kali rumus batas energi berubah. Jalur regen
  (`applyEnergyRegen`) sudah memakai `energyCapFor` — itu sumber tunggalnya
  di sisi JS.
- **Kolom `country.tax_production` / `tax_export`** hanya tampil di UI
  ("Pajak impor / ekspor") dan TIDAK punya jalur kode. Sengaja dibiarkan:
  menambahkan UU untuk keduanya tanpa perintah pemilik akan menciptakan
  janji palsu. Bila pemilik memintanya, buat UU + jalur pajaknya bersamaan.
- **Pajak penghasilan vs pajak impor:** dua fungsi terpisah karena sumber
  tarifnya berbeda (UU `tax` vs UU `tax_import`, masing-masing min 1 /
  maks 5, dengan fallback berbeda: tanpa negara pajak penghasilan 0%,
  pajak impor 2%).

## 5. Skema database

- `SCHEMA_VERSION` saat ini **27** (`src/db.js`). Migrasi berurutan
  (`migrateStageNColumns`) — jangan pernah menulis ulang `CREATE TABLE`
  tanpa jalur migrasi; data live harus ikut naik versi.
- **Streak klaim harian v6.0.4 (Squad D, 29 Nov 2026):** kolom
  `citizens.claim_streak` (migrasi `migrateV6DailyColumns`, SATU-SATUNYA
  migrasi squad ini; skema 36 → 37, didaftarkan di `initDb` setelah
  `migrateV6Friends`). Kolom juga ada di `CREATE TABLE citizens`
  untuk DB baru. Hadiah klaim naik hari 1–7 (5→11 emas,
  `claimStreakGold` di `src/game.js`); bolong sehari reset ke 1.
- **Pelajaran insiden 28 Nov 2026 (v4.6.0 crash-loop, server down 11:11–11:27 WIB):**
  indeks yang merujuk kolom hasil migrasi JANGAN dibuat di `schema()` —
  `schema()` jalan SEBELUM migrasi, jadi di DB lama indeksnya gagal
  (Postgres 42703) dan `initDb` crash sebelum server nyala. Buat indeks
  seperti itu di fungsi migrasi, SETELAH `ADD COLUMN` (pola
  `migrateShareColumns` v4.6.1).
- **Pelajaran insiden 28 Nov 2026 (share 500 di live, v4.6.1):** JANGAN
  pernah menulis `? IS NULL OR kolom = ?` dengan parameter yang bisa NULL
  di Postgres — Postgres 18 tidak bisa menentukan tipe `$2` (error 42P18)
  dan query gagal di SETIAP request; SQLite (tes e2e) dinamis sehingga
  tes lokal lolos. Pakai dua cabang query (dengan/tanpa filter) atau cast
  eksplisit. Regresi: `test/pg-verify.mjs` section [24] (GET /api/share di
  Postgres sungguhan, termasuk statistik total/day NULL).
- **Upah perusahaan v5.0.0 (28 Nov 2026):** TIDAK ADA batas tetap gaji —
  gaji maksimal = USD yang sedang dipegang pemilik perusahaan; gaji
  dipotong dari pemilik saat shift (fixed: gross; bagi hasil: nilai barang
  × harga acuan, unit dibatasi stok bahan); bila pemilik tak mampu bayar,
  shift gagal dan tx rollback (tidak ada pencetakan). Pemilik yang bekerja
  di perusahaannya sendiri tidak digaji (net nol) tapi tetap dapat bonus
  material. Rollback exploit (skema 23, `migrateWageRollback`, penanda
  `wage_rollback_2026_11_28`): warga dengan total_salary > $100.000
  (batas sah 2 hari ≈ $56rb) ditarik kelebihannya dari USD (sisa $100rb;
  clamp 0 bila sudah dibelanjakan); lowongan perusahaan di-clamp ke saldo
  pemilik SETELAH clawback; ADMIN tidak disentuh; emas tidak disentuh.
- **Dedup lowongan v5.0.1 (28 Nov 2026, laporan Vincent):** 9 lowongan
  "Kerja" identik kenzz (setelah di-clamp v5.0.0 ke $100.000) tampil sebagai
  kartu-kartu kembar — daftar pekerjaan me-render 1 kartu per baris tanpa
  pengelompokan. Perbaikan 3 lapis: (1) klien mengelompokkan lowongan
  identik (perusahaan + judul + gaji + jenis + wilayah + level + tier)
  jadi 1 kartu dengan kursi gabungan; (2) penjaga duplikat di POST
  `/api/companies/:id/job` dan PATCH `/api/jobs/:id` — lowongan identik
  yang masih terbuka → 400; (3) migrasi `migrateJobDedup` (skema 24,
  penanda `job_dedup_2026_11_28`, HARUS setelah `migrateWageRollback`
  karena gaji baru identik setelah di-clamp): per grup identik sisakan 1 —
  penyintas = yang sedang dipegang warga, lalu seats_taken tertinggi, lalu
  id terkecil; HANYA hapus baris seats_taken = 0 DAN tidak dipegang warga;
  lowongan ADMIN dikecualikan; 1 notifikasi per pemilik terdampak.
  Pelajaran: migrasi pembersih yang bergantung pada hasil migrasi lain
  harus diurutkan eksplisit di rantai initDb, dan baris yang "hidup"
  (dipegang pemain) tidak pernah dihapus — hanya baris kosong.
- **Share artikel ke chat v5.0.1 (28 Nov 2026, laporan Vincent):** tombol
  "Bagikan ke Obrolan" dulu hanya menampilkan toast dan tetap di halaman
  artikel — pemain harus membuka chat sendiri dan tidak menemukan pesannya
  (apalagi bila bagikannya gagal 400 karena cooldown 5 detik, yang
  umpan-baliknya hanya toast sesaat). Sekarang: setelah berhasil langsung
  `location.hash = '#/chat'` (pesan + pratinjau langsung terlihat);
  article_id yang tidak ketemu → 400 "Artikel tidak ditemukan." (dulu
  diam-diam jadi null — pesan tanpa pratinjau); validasi artikel dicek
  SEBELUM cooldown supaya error yang benar yang tampil.
- **Landing + OG + logo v5.1.0 (28 Nov 2026, perintah pemilik):** kartu
  preview link memakai gambar pemilik (og-image.jpg 1200×630, tanpa
  generate ulang) + meta OG/Twitter Card; landing dirombak ala Parlementum
  (hero, angka dunia live, kartu front live, siaran langsung, tiga pilar,
  penutup, footer + Discord) dengan label OPEN BETA; logo P MERAH sebagai
  favicon + logo landing/header + layar loading + kartu login.
  ATURAN KERAS — angka dan peristiwa landing HANYA dari data nyata:
  `/api/world` diperluas dengan field nyata dari DB (`regionsOwned`,
  `activeFronts`, `warsTotal`, `tx24h`, `front` = perang aktif paling
  sengit dengan skor + endsAt, `feed` = maks 6 peristiwa nyata terbaru
  dari perang/pemilu/transaksi/artikel, `lastTrade`); bila tidak ada
  front/kabar, tampilkan keadaan damai/kosong yang jujur — JANGAN karang
  angka atau peristiwa. Warna front: merah = penyerang, emas = bertahan.
  Pelajaran: `renderLandingWorld(w)` HARUS membaca seluruh field dari
  parameter `w` yang sama yang di-render ke DOM — field yang diambil
  dari `/api/world` lain (mis. front di-render dari `w.front` tapi
  persentase dari field lain) mudah tertinggal saat API berubah.
- **Tutorial awal + AdSense v5.2.0 (28 Nov 2026, perintah pemilik):**
  overlay 7 langkah untuk pemain baru (`citizens.tutorial_done`, skema 25,
  backfill warga lama = 1; `POST /api/tutorial/done` idempotent) — muncul
  otomatis HANYA di dashboard saat login pertama; tombol Lewati selalu ada;
  selesai/lewati menutup permanen (tersimpan di server); replay dari Buku
  Panduan/Pengaturan; overlay TIDAK memaksa 20 tugas Kronik, hanya
  mengarahkan ke sana. Pelajaran: jangan biarkan overlay menavigasi paksa
  (`location.hash` di langkah 1) saat pemain masuk lewat deep link —
  `maybeShowTutorial()` dijaga ke rute dashboard dan dipanggil ulang dari
  `route()`, jadi pemain yang sedang bekerja di halaman lain tidak dibajak.
  AdSense: script verifikasi `ca-pub-2013457230013617` di `<head>`
  (public/index.html) + `public/ads.txt` (satu baris, `google.com,
  pub-2013457230013617, DIRECT, f08c47fec0942fa0`) — dicek landing-glass-dom.
- **Banner iklan berhadiah v5.3.0 (28 Nov 2026, perintah pemilik) — AdSense;
  v6.0.7 Monetag In-Page Push; TANPA batas harian sejak 29 Nov 2026
  (perintah pemilik "max nya dihilangkan"):**
  opsi "Lihat Banner Iklan" di halaman #/ads, +15 emas per tampilan
  (setengah dari video), TANPA batas harian. Token flow
  meniru video (`POST /api/ads/banner/start` → `/reward`, token acak
  256-bit, 5 menit, satu kali pakai) dengan kolom `kind` di `ad_tokens` +
  `ad_rewards` (skema 26, default 'video') — token banner TIDAK bisa
  ditukar hadiah video dan sebaliknya (dicek `kind` di kedua handler;
  tanpa ini token banner yang mudah didapat bisa ditukar +30 video).
  Hadiah HANYA untuk MELIHAT: klien hanya minta token bila banner
  benar-benar tampil dan tombol klaim aktif setelah banner terlihat
  10 detik (ditegakkan server dari waktu terbit token +
  `BANNER_VIEW_MS`); klik iklan tidak pernah dilacak/diberi hadiah.
  Provider banner: AdSense bila `ADSENSE_BANNER_SLOT` (env) terisi,
  kalau tidak Monetag In-Page Push bila `MONETAG_BANNER_ZONE` =
  '12375708' ("Excited tag") terisi — `/api/me` mengirim
  `banner.provider` ('adsense'/'monetag') + `monetagZone`; AdSense
  didahulukan bila keduanya ada. Slot AdSense (`ADSENSE_BANNER_SLOT`,
  env) BELUM ADA — JANGAN mengarang ID; tanpa provider apa pun,
  halaman menampilkan placeholder jujur dan `/start` menolak 503
  (pola yang sama dengan video saat property ID kosong).
  Monetag: HANYA In-Page Push zona '12375708' ("Excited tag") yang
  tersisa — tag dimuat HANYA di dalam IFRAME same-origin
  `public/ads-frame.html` (`#ad-monetag-frame` di dalam
  `#ad-banner-slot`, dibuat `ROUTES.ads` via `maybeLoadMonetag`, route
  gate `slug !== 'ads'`) dan iframe MATI saat pemain pindah halaman
  (`unloadMonetagInPage`, dipanggil `route()`) — teardown PENUH:
  seluruh konteks JS tag (global, timer, observer) ikut mati, jadi
  iklan tidak pernah bisa bocor ke route lain. Tiga format lain
  DIHAPUS 29 Nov 2026 atas perintah pemilik ("hapus iklan selain di
  banner"): Push zona 12375573, Onclick zona 12375605, MultiTag zona
  317348 — tidak lagi dimuat di halaman mana pun. RIWAYAT: penghapusan
  penuh iklan sempat merge + live 29 Nov 2026 12:08 WIB (master
  6041a06) lalu DIKOREKSI pemilik 12:24 WIB ("oi iklan jangan dihapus,
  hapus cuma dibagian selain menu iklan") — iklan dikembalikan HANYA
  ke #/ads, DITAMBAH iframe anti-bocor ini (sebelumnya tag disuntik ke
  dokumen utama dan tidak bisa di-unload dari memori — itulah sumber
  bocornya; game ini SPA tanpa reload halaman). `src/app.js`
  mengizinkan frame same-origin HANYA untuk `/ads-frame.html`
  (X-Frame-Options SAMEORIGIN + CSP `frame-ancestors 'self'`; header
  global tetap DENY + 'none') dan menyajikan stub TANPA tag di mode
  tes (tanpa DATABASE_URL) supaya jsdom tidak mengeksekusi tag (crash).
  Klien mendeteksi elemen iklan In-Page Push yang tampil DI DALAM
  dokumen iframe (`viewMonetagBannerAd`, `public/js/app.js` — pengamat
  + pemindaian memakai `frame.contentDocument`). PENTING: CSP di
  `src/app.js` HARUS memuat keempat host Monetag (nap5k.com, quge5.com,
  al5sm.com, 5gvci.com) di `script-src` + `connect-src` — sebelum v6.0.7
  CSP hanya mengizinkan 'self' + api.adinplay.com sehingga tag Monetag
  DITOLAK browser sungguhan dan iklan tidak pernah tampil (temuan
  29 Nov 2026, kemungkinan penyebab cek visual 03:25 kosong);
  `img-src`/`media-src`/`frame-src` sudah `https:` jadi tidak diubah.
  (CSP masih mengizinkan keempat host — tiga di antaranya kini tidak
  dipakai apa pun, dipertahankan supaya tidak ada yang perlu diubah
  bila suatu hari ada format yang dihidupkan lagi.)
  jsdom tidak menegakkan CSP — header dicek di ads-dom, verifikasi
  visual akhir WAJIB di browser sungguhan setelah live.
  Monetag (atribut/kelas/id `monetag`, iframe dari host tag) + cadangan
  struktural (kartu `position:fixed` anak langsung `<body>` dokumen
  iframe berisi tautan eksternal + gambar/teks). Di dalam iframe,
  "viewport" kartu adalah kotak iframe itu sendiri, jadi iklan tampil
  di dalam `#ad-banner-slot` (tidak lagi melayang di pojok layar). Timer 10 detik
  hanya jalan selama elemen iklan terlihat; bila iklan ditutup di tengah
  hitungan, timer batal dan pengamatan ulang dimulai (token lama tidak
  dipakai) — reset terjadi sinkron saat observer melihat iklan lama
  hilang (bukan menunggu tick 1 detik) supaya iklan baru yang muncul
  bersamaan tidak terlewat; scan awal saat halaman dibuka juga memakai
  cadangan struktural (kartu bisa sudah tampil sebelum pengamat dipasang).
  Observer SELALU dipasang sebelum scan awal — bila scan menemukan
  iklan lalu iklan itu ditutup, iklan pengganti tetap terdeteksi.
  Bila tidak ada iklan dalam 30 detik, tampil pesan + tombol
  COBA LAGI. Sisa risiko: deteksi bersifat heuristik — bila Monetag
  mengubah markup-nya, penanda eksplisit bisa luput (hanya cadangan
  struktural yang menangkap); WAJIB verifikasi di browser sungguhan
  setelah live. Cap harian lama (`BANNER_DAILY_CAP` = 10) DIHAPUS
  29 Nov 2026 — jeda minimum antar grant 30 detik (`AD_MIN_INTERVAL_MS`)
  tetap berlaku sebagai anti-skrip.
  Banner AdSense kosong (situs belum disetujui Google) = tidak ada
  token/hadiah; itu keadaan yang diharapkan, bukan bug.
- **Conversion tracking Google Ads v5.3.0 (28 Nov 2026, perintah pemilik):**
  Google tag (gtag.js, AW-18546219743) + event conversion "Tayangan
  halaman" (`send_to: AW-18546219743/_HfVCK6Mg8EdEN-1w4tF`) di `<head>`
  public/index.html, tepat setelah script AdSense (async, tidak menghambat
  render). Dua event game: `Pendaftaran` — cuplikan conversion PERSIS dari
  Google (`gtag('event', 'conversion', {'send_to':
  'AW-18546219743/qsZPCIw7.8AdEN-1w4tF', 'value': 1.0, 'currency': 'IDR'})`,
  action dibuat pemilik 28 Nov 14:36 WIB) yang di-fire tepat sekali saat
  registrasi via form berhasil (login biasa TIDAK memicu; BUKAN event
  'sign_up' polos) — dan `mulai_bermain` (tanpa `send_to`, action "Mulai
  Bermain" belum dibuat pemilik) yang di-fire sekali saat shift PERTAMA
  selesai — server menandai lewat kolom `citizens.first_shift_done`,
  skema 27, UPDATE bersyarat + cek changes supaya dua request paralel
  hanya satu yang mendapat `firstShift=true` di respons shift. Keduanya
  dipanggil lewat `firePendaftaranConversion()` / `fireConversionEvent()`
  yang meng-guard `window.gtag` (tidak crash bila pustaka Google
  diblokir). Pemilik masih harus membuat conversion action "Mulai Bermain"
  di aplikasi dengan nama event tersebut, lalu mengatur goal campaign ke
  Pendaftaran.
- **Kolom chat ala Parlementum v5.4.0 (28 Nov 2026, perintah pemilik):**
  chat bukan lagi halaman penuh 1 layar — isinya dibungkus `.chat-column`
  (maks 680px, di tengah, panel berbingkai, padding 16px 14px) mengikuti
  referensi Parlementum (screenshot + docs/parlamentum-ui-reference/):
  tab bergaris bawah (bukan pil) huruf Oswald kapital, nama pengirim emas,
  gelembung gelap + ikon laporkan/blokir di samping gelembung (bukan di
  dalam), tombol KIRIM emas. Perilaku TIDAK berubah: tab Global /
  Indonesia / Wilayah (room 'negara' sudah dihapus sejak redesain dunia —
  brief awal yang menyebut tab Negara sudah kedaluwarsa), avatar 48px,
  pratinjau artikel (kini + nama koran), cooldown kirim 5 detik, modal
  Laporkan Konten, polling 5 detik. Lencana pesan belum dibaca (angka
  nyata, bukan data palsu): tabel baru `chat_read` (citizen_id, room,
  last_read_at, PK rangkap, skema 28 — dibuat di `schema()` saja, tanpa
  migrasi CREATE terpisah karena CREATE kedua pada tabel yang sudah ada
  membuat pg-mem crash, batasan #3 di header test/pg-test.js) +
  `GET /api/chat/unread` (hitung pesan dengan created_at > last_read,
  tanpa pesan sendiri + tanpa pengirim yang diblokir, tampil maks "+99")
  + `POST /api/chat/read` (ruangan diizinkan: global/indonesia/wilayah
  sendiri, UPSERT). Mark-read dipicu saat muat awal ruangan (force —
  lolos throttle 10 detik), saat pesan baru tiba di bawah, saat pill
  "pesan baru" diklik, dan saat scroll manual ke bawah. Dua perbaikan
  serumpun: (a) kartu MILITER dashboard "0/undefined unit" — penyebabnya
  `/api/me` tidak mengirim `cap` (padahal `/api/military` mengirimnya);
  diperbaiki server-side dengan `cap: unitCapFor(level)` = 50+10×level
  di objek military `/api/me`; (b) bug DM tiket LIO #47 — `#dm-list`
  tidak pernah di-scroll; kini `scrollTop = scrollHeight` setelah render
  awal dan setelah kirim (render ulang lewat route()). Dicek chat-dom
  [I]–[L] (kolom, lencana, auto-scroll DM via mock prototype scrollHeight/
  scrollTop jsdom, cap militer), e2e (`/api/me` cap), pg-verify [29]
  (tabel chat_read + UPSERT + FK + idempotensi).
- **Lupa Password v5.5.0 (28 Nov 2026, desain disetujui pemilik):** game
  BELUM punya layanan email — alur sepenuhnya in-app, TANPA kirim email.
  Link "Lupa Password?" di layar login → pemain memasukkan email akun
  (+ catatan opsional) → `POST /api/auth/forgot-password` mencatat
  permintaan (rate limit 10/IP/jam; pesan generik yang SAMA untuk email
  terdaftar maupun tidak, supaya tidak bocor; satu permintaan aktif per
  akun). Permintaan muncul di kotak masuk admin (tiket kind
  `password_reset`, id `pr-<n>`) + `GET /api/admin/password-resets`;
  admin ACC/TOLAK lewat `POST /api/admin/password-resets/:id/decide`
  (hanya pending + belum kedaluwarsa; keputusan dicatat di admin_actions
  `password_reset_accept`/`password_reset_reject` + notifikasi ke pemain).
  Kalau ACC, pemain mengecek di halaman login
  (`GET /api/auth/forgot-password/status?email=` → `{approved}`) dan
  tombol sekali pakai "Masuk & Buat Password Baru" muncul; tombol itu
  memanggil `POST /api/auth/reset-login` yang mengonsumsi permintaan
  secara atomik (conditional UPDATE status → 'used'; pemakaian kedua
  ditolak 400) lalu memberi sesi + `mustChangePassword: true`, dan pemain
  mendarat di halaman `#/reset-password` untuk mengatur password baru
  (`POST /api/auth/reset-password`: min 6 / maks 72 byte, konfirmasi
  harus cocok; `token_version` dinaikkan + cookie diterbitkan ulang agar
  sesi lain mati, sesi ini tetap hidup). Keamanan: tabel
  `password_resets` (id, user_id FK users, token_hash SHA-256 dari 32
  byte acak — nilai mentah TIDAK PERNAH keluar server, status CHECK
  pending/approved/rejected/used, created_at, expires_at, decided_at,
  decided_by, used_at; indeks `idx_password_resets_user`; skema 29,
  migrasi `migratePasswordResetColumns` menambah kolom
  `users.pw_reset_required` — diset 1 saat reset-login, dibersihkan saat
  reset-password; klien memaksa akun ber-flag itu ke `#/reset-password`,
  bahkan saat banned) — pending kedaluwarsa 7 hari, setelah ACC jendela
  login sekali pakai 3 hari (expires_at ditulis ulang saat ACC);
  kedaluwarsa dihitung di query (tanpa sweep). Risiko sisa: admin adalah
  satu-satunya gerbang identitas — siapa pun yang tahu sebuah email bisa
  memicu permintaan; admin HARUS memverifikasi peminta adalah pemilik
  akun (cocokkan nama warga + catatan, atau konfirmasi via WhatsApp/
  Discord) sebelum mengetuk ACC. Dicek e2e [38] (37 check: alur penuh,
  tolak, sekali pakai, kedaluwarsa, audit log), pg-verify [30]
  (migrasi 28→29, konsumsi atomik, FK, CHECK, idempotensi),
  password-reset-dom 23/23 (UI login: link, form, pesan generik,
  cek status, tombol sekali pakai, halaman reset, validasi).
- **Perang antar-negara, pendudukan & pemberontakan, nama negara oleh
  parlemen, pemilu parlemen lewat petisi + vote partai v5.7.0 (28 Nov
  2026, perintah mendesak pemilik):** skema 29→30, migrasi
  `migrateV570Columns` (idempotent, pola ADD COLUMN IF NOT EXISTS /
  PRAGMA seperti migrasi sebelumnya). **Parlemen dibuka 28 Nov 2026
  20:00 WIB** — konstanta `PARLIAMENT_OPENS_AT_DEFAULT` =
  `Date.parse('2026-11-28T20:00:00+07:00')` (epoch 1795870800); migrasi
  meng-update `db_meta.parliament_opens_at` dari nilai lama 2 Des 2026
  ke nilai baru (hanya bila masih bernilai lama). **Perang antar-negara**
  (`wars.kind`: 'rebellion' | 'country_war' | 'liberation', kolom baru
  `attacker_country_id` / `defender_country_id`): hanya bisa dideklarasikan
  Menteri Pertahanan (`POST /api/wars/declare`, role 'defense') atau lewat
  **mosi perang** parlemen (`POST /api/parliament/war-motion`, Level 5 +
  5 emas, satu mosi aktif per negara, voting anggota parlemen 5 jam,
  lolos bila YA > 50% dari suara yang masuk (mayoritas 51%+, `hasParliamentMajority`, v7.0.20), lalu tick mendeklarasikan
  perang dengan validasi ulang target). **Aliansi** minimal antar-negara
  (`country_alliances`, pasangan terurut a < b + UNIQUE, status
  pending/active): presiden mengusulkan (`POST
  /api/countries/:id/ally`), presiden target menerima/menolak
  (`POST /api/alliances/:id/respond`), salah satu presiden bisa
  membubarkan (`POST /api/alliances/:id/dissolve`); negara sekutu TIDAK
  bisa diserang (`checkWarTarget` menolak 400). **Dijajah:** penyerang
  menang perang antar-negara → wilayah itu `occupied_by` = negara
  penyerang, `occupied_from` = negara asal, `country_id` TETAP negara
  asal; pajak pasar wilayah jajahan mengalir ke kas negara penjajah
  (`paySellerTax` cabang occupied). **Pemberontakan HANYA di wilayah
  jajahan** (`POST /api/regions/rebel` menolak wilayah merdeka /
  bernegara yang damai / sudah dikuasai pemberontak): menang → perang
  kind 'liberation', pembela = negara penjajah; pemberontak menang →
  okupasi dibersihkan, wilayah kembali ke negara asal. **Nama negara
  ditentukan parlemen:** `country.name` boleh NULL (migrasi DROP NOT
  NULL + reset semua nama lama ke NULL — tampilan memakai placeholder
  'Belum Dinamai'); pendirian negara tidak lagi menerima nama; **mosi
  nama** (`POST /api/parliament/name`, Level 5 + 5 emas, nama 3–40
  karakter unik, satu mosi aktif per negara, voting anggota parlemen 7
  hari, lolos bila YA > 50% dari suara yang masuk) — bila nama sudah dipakai negara lain saat
  tick menutup, mosi gagal. Perhatian migrasi: `UPDATE country SET
  name = NULL` hanya jalan bila kolom sudah nullable — setelah ALTER
  DROP NOT NULL, flag-nya harus diset true (bug ini sempat lolos: nama
  lama tidak ter-reset di DB yang kolomnya masih NOT NULL; dicek
  pg-verify [31] dengan simulasi kolom NOT NULL). **Rumus damage baru**
  (`warDamage` di game.js): `(20 + 5×Kekuatan) × (1 + 0,15×(tier−1)) ×
  (1 + 0,02×(energi−10)) × (Drone? 1,5 : 1) × (wilayah asal? 1,15 : 1)`,
  dibulatkan — default (tier 1, energi 10, bukan wilayah asal)
  menghasilkan rumus lama persis. Endpoint serang
  (`POST /api/wars/:id/attack`) menerima `tier` 1–5 + `energy` 10–50
  (di luar itu 400), mengonsumsi amunisi tier itu persis + energi yang
  dipilih, bonus wilayah asal bila `home_region_id` = wilayah perang;
  respons menambah `breakdown` + `energyUsed` + `tierUsed`;
  `GET /api/wars/:id` menambah `myAmmo` / `myEnergy` / `homeBonus` /
  `energyMin` / `energyMax`. **Pemilu parlemen: petisi + vote partai**
  (Tugas 6): `election_petitions` (election_id, region_id, citizen_id,
  UNIQUE(election_id, citizen_id) — satu dukungan per warga per pemilu);
  `GET/POST /api/elections/:id/petition` — dukung butuh hak pilih yang
  sama dengan vote (Level 5 + 3 hari jadi warga); tick HANYA membuka
  pemilu parlemen bila `parliamentPetitionMet` — tiap wilayah negara
  itu punya ≥ 5 pendukung yang wilayah asalnya SAAT INI masih wilayah
  itu (dukungan dihitung ulang dari `home_region_id`, bukan dari
  region_id saat mendukung) — dan bila waktunya tiba tapi petisi belum
  lengkap, pemilu tetap 'scheduled'. Pemilu presiden TIDAK kena gate.
  **Vote partai:** `election_votes.party_id` (nullable) +
  `candidate_id` boleh NULL; di pemilu parlemen vote HARUS
  `party_id` (vote kandidat ditolak 400), partai didaftarkan dulu ke
  pemilu (`POST /api/elections/:id/register-party`, hanya ketua partai);
  pemilu presiden tetap vote kandidat. Alokasi kursi tick: agregasi suara
  per partai (`COALESCE(ev.party_id, ec.party_id)` — suara kandidat lama
  tetap dihitung lewat partainya), 60 kursi proporsional + koreksi
  pembulatan ke partai terbesar. **Keputusan yang dicatat:** wilayah
  dengan total warga < 5 TIDAK PERNAH bisa memenuhi petisi (bukan bug —
  konsekuensi aturan pemilik; negara satu wilayah kecil harus merekrut
  dulu). `countryDisplayName(c)` dipakai di semua notifikasi/tampilan
  supaya nama NULL tampil 'Belum Dinamai' — KECUALI `country_name` di
  feed wilayah/daftar (NULL dipertahankan = wilayah merdeka, yang dipakai
  frontend untuk kaca abu-abu/"?" — `CASE WHEN r.country_id IS NULL
  THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END`). Dicek e2e
  [40] (perang/aliansi/pendudukan/pemberontakan/mosi nama/mosi
  perang/rumus damage) + [41] (petisi + vote partai + alokasi kursi +
  presiden tanpa gate), pg-verify [31] (migrasi 29→30, reset nama dari
  kolom NOT NULL lama, 6 tabel + 6 kolom baru, DEFAULT kind, UNIQUE
  aliansi/petisi, idempotensi).
- **Pemain baru "Clueless" v5.7.1 (28 Nov 2026, perintah pemilik):**
  pemain baru bingung "harus ngapain dulu" (pola hari itu: Firdan, wony,
  papa_emeritus, Diah, Mubeeanna, RudraSyailendra "Clueless" 17:05 WIB).
  **Checklist awal di ATAS dashboard** (`#dash-starter`): 3 langkah dari
  DATA NYATA — sudah kerja (punya pekerjaan / shifts > 0), sudah punya
  roti (`bread_today` > 0 atau Makanan di inventaris — dicek ulang saat
  inventaris termuat), sudah berpartai — + tombol 📖 CARA MAIN (→
  `#/book`) + baris "Parlemen dibuka malam ini 28 Nov jam 20.00 WIB";
  semua selesai → panel HILANG dari dashboard (v7.0.19, perintah pemilik
  30 Nov 2026 — dulu hanya mengecil jadi ucapan selamat tapi panel tetap
  memenuhi dashboard); baris parlemen pindah ke luar kartu (jadi
  `#dash-parliament-note`) supaya infonya tidak hilang. **Kartu ajakan partai di
  chat:** `chat_messages.party_id` (nullable; `POST /api/chat/:room`
  menerima `party_id`, yang tidak dikenal ditolak 400 seperti
  `article_id` v5.0.1); `GET /api/chat/:room` mengembalikan
  `party_name` / `party_tag_shared` / `party_type` / `party_members`;
  pesan merender kartu 🚩 PARTAI (nama + tag + jenis + jumlah anggota)
  + tombol GABUNG PARTAI (`POST /api/parties/:id/join`, disembunyikan
  bila sudah jadi anggota partai itu); tombol 🔗 Bagikan ke Obrolan di
  halaman detail partai mem-post ke Global lalu pindah ke `#/chat`.
  **Penjelasan partai ≠ pindah wilayah** di halaman Partai + Peta
  (bepergian = kunjungan, 1 Tiket, ~2–30 menit, kewarganegaraan tetap;
  pindah kewarganegaraan gratis, cooldown 7 hari — aturan travel yang
  sudah ada, tidak ada aturan baru). **FAQ di atas Obrolan Global**
  (`<details open class="chat-faq">`, hanya room global): 3 jawaban
  berulang — cara main langkah pertama, beli roti di Pasar Global, cara
  kerja/shift (termasuk: shift ADMIN dibayar bahan, bukan Rupiah).
  **Total upah bahan:** `citizens.total_goods_usd` (skema 30→31,
  `migrateV571Columns` idempotent) — nilai setara Rupiah dari upah bahan
  (shift ADMIN + bagi hasil) yang TIDAK masuk `total_salary`; dicatat
  atomik di dalam tx shift; profil menampilkan "Total upah bahan
  ~RpX (setara)" + penjelasan bila > 0. **Hasil pengecekan anomali
  "3 shift, Total gaji Rp0": BUKAN bug** — cabang 'goods' di
  `performShift` memang hanya `addItem` bahan + tidak menyentuh
  `usd`/`total_salary` (aturan gaji TIDAK diubah); nilai lama tidak
  bisa di-backfill (tidak ada riwayat shift) — terakumulasi mulai
  v5.7.1. Dicek e2e [42] (shift ADMIN → total_salary 0 +
  total_goods_usd > 0 + tampil di profil; bagikan partai → kartu di
  chat; party_id palsu 400; gabung dari kartu), pg-verify [32] (migrasi
  30→31, 2 kolom baru, default 0, idempotensi), chat-dom [M]/[N]
  (checklist + CARA MAIN + baris parlemen; FAQ; kartu partai + tombol
  gabung; penjelasan Partai/Peta), profile-admin-dom (8) (shift ADMIN →
  profil tampil "Total upah bahan" + penjelasan).
- **Kick + dissolve partai v5.7.2 (28 Nov 2026):** pengumuman #27 sempat
  mengklaim ketua bisa mengeluarkan anggota / membubarkan partai padahal
  belum ada di kode — batch ini membuatnya benar (perintah pemilik
  16:19 WIB). `POST /api/parties/:id/kick` + `POST /api/parties/:id/dissolve`,
  ketua saja (server-enforced, 403 bila bukan ketua); tombol "Keluarkan"
  di daftar member + tombol merah "Bubarkan Partai" di halaman detail
  (ketua saja, pakai konfirmasi). **Kick:** anggota kehilangan `party_id`;
  kursi partai TIDAK berubah (alokasi per partai); status MP yang di-kick
  hilang otomatis lewat `isMpCitizen()`; pencalonan presiden yang sudah
  berjalan TIDAK dibatalkan (dinilai saat nominasi). **Dissolve (atomik):**
  partai + `party_members` + `party_seats` dihapus, semua mantan anggota
  jadi tidak berpartai + notifikasi; kursi parlemen partai hilang sampai
  pemilu berikutnya. **Dissolve DITOLAK bila partai punya kandidat di
  pemilu `status='open'`** (suara tidak boleh hangus; tick penutup pemilu
  parlemen akan mengalokasikan kursi ke partai yang sudah tidak ada —
  FK `party_seats → parties`). "Serahkan kepemimpinan" BELUM ADA.
  Dicek e2e [43] (hak akses kick/dissolve, kick diri/luar/pending 400/404,
  kursi tetap setelah kick, notifikasi, dissolve ditolak saat ada kandidat,
  dissolve: 404 + party_id null + seats/members 0 + notifikasi mantan
  anggota & pelamar) + party-dom (6) (tombol hanya untuk ketua, klik
  Keluarkan → member hilang, klik Bubarkan → kembali ke daftar partai).
- **Partai bercabang per wilayah v5.7.25 (28 Nov 2026, perintah pemilik
  19:20 WIB, PRIORITAS):** "kita cuma bisa gabung partai di wilayah kita
  berada" + "kalau di daerah lain namanya jadi cabang" (contoh: PDI
  didirikan di Jakarta, di Riau tampil "PDI cabang Riau"). **Interpretasi
  yang diimplementasikan (dicatat di brief, parent yang memutuskan bila
  bos mengoreksi):** partai punya **wilayah asal** = wilayah ketua saat
  mendirikan (`parties.region_id`); di wilayah lain tampil sebagai
  **"{nama} cabang {wilayah pemain}"** — display dihitung server-side
  dari wilayah PEMBACA (`region_id` lalu `home_region_id`), nama mentah
  `name` tetap dikirim apa adanya. **Gabung selalu ke cabang wilayah
  pemain saat itu** — `party_members.region_id` dicatat saat gabung /
  melamar (bukan saat approve); **TIDAK ada blokir gabung lintas
  wilayah** (alternatif blokir keras ditolak: cabang jadi tak berguna
  untuk gabung). **Pindah wilayah tidak mengubah cabang** keanggotaan.
  **Keputusan yang TIDAK diambil (di luar brief):** nama partai di
  kandidat pemilu + statistik (api-civic.js:1275, partyRows) masih nama
  mentah; `party_seats` tetap per negara, bukan per cabang. **Skema
  34→35** (`migratePartyBranches`, penanda `party_branches_2026_11_28`,
  idempotent): `ADD COLUMN region_id` di `parties` + `party_members`
  (FK ke `regions(id)`); **backfill** partai lama ← wilayah ketua saat
  ini, anggota lama ← wilayahnya saat ini (riwayat gabung tidak ada,
  jadi anggota lama yang sudah pindah tercatat di wilayahnya sekarang,
  bukan wilayah asal gabung — caveat ini didokumentasikan di kode).
  **API:** `GET /api/parties` + `GET /api/parties/:id` mengembalikan
  `display_name` / `home_region_id` / `home_region_name` /
  `branch_region_id` / `branch_region_name` + per member/pending
  `region_id` / `region_name` / `is_home`; `POST /api/parties` mencatat
  wilayah asal ketua; `POST /api/parties/:id/join` mencatat cabang +
  mengembalikan `display_name` + **notifikasi gabung baru** ("Kamu
  bergabung dengan partai {display_name}.", sebelumnya gabung open
  tanpa notifikasi); `approve` memakai cabang pelamar (tidak berubah);
  `GET /api/chat/:room` mengganti `party_name` kartu undangan partai
  dengan display name pembaca. **Catatan implementasi backfill:**
  loop JS per baris (SELECT baris NULL → UPDATE per id) — subquery
  berkorelasi `UPDATE ... (SELECT ... parties.leader_id)` crash di
  pg-mem ("column parties.leader_id does not exist", pg-test +
  xp-rollback gagal) meski Postgres asli bisa; loop jalan di pg-mem,
  Postgres, dan SQLite. **Client:** daftar partai + PARTAIMU +
  judul detail memakai `display_name`; detail menampilkan baris
  "Wilayah asal" + label member "· Markas" / "· cabang {wilayah}";
  toast gabung memakai `display_name`. Dicek e2e [44] (wilayah asal
  saat dirikan, gabung dari Riau → cabang Riau di DB + API + notifikasi,
  daftar/detail dilihat dari 2 wilayah, kartu chat per pembaca, lamaran
  → approve cabang tetap, pindah wilayah cabang tetap, backfill +
  idempotent 2× restart server), pg-verify [36] (migrasi 34→35, 2 kolom,
  backfill + penanda + idempotent), party-branch-dom.js (kartu + PARTAIMU
  + detail dari Riau vs Jakarta).


- **Batch V3 v5.7.24 (29 Nov 2026, agen merge #19 — batching pertama, perintah bos optimalisasi):** lane3-frontend-ui (Menu Ekonomi + grup Sosial/Politik) + lane10-social (Chat Partai) digabung dalam satu versi + satu run Actions; tanpa migrasi skema (skema master kini 34 dari vote-IP v5.7.20; batch ini tidak menambah migrasi). Lokal hijau 238 cek (economy-tabs 20, party-chat 26, chat 95, party 32, bottom-nav 29, market 15, remember-login 21). Perbaikan ikut: remember-login-dom.js EXPECTED_VERSION 5.7.17 → 5.7.24 (penyebab CI master merah shard 6); party-chat-dom.js 5.7.16 → 5.7.24. Re-sync #1: master bergerak ke v5.7.20 (vote-IP) saat antre — merge ulang + re-bump 5.7.19 → 5.7.21; cherry-pick fix Festival flake e2e [44] dari v5711 (f43324f). Re-sync #2: master bergerak ke v5.7.22 (UI fluid) — merge ulang + re-bump 5.7.21 → 5.7.24 (5.7.23 diambil v577 atas perintah bos 00:33 WIB); fix Festival diganti versi master b52f422 (otoritatif); economy-tabs-dom.js tunggu server siap (loop retry 10 dtk, bukan sleep 1200 ms — ECONNREFUSED saat VM sibuk). Flake chat-dom (94/1 sekali, re-run 95/95): interval refreshMe 30 dtk bisa mendarat di jeda 6 dtk antara dirikan partai dan render kartu — ME.party terisi, tombol GABUNG disembunyikan dengan benar (guard v5.7.1); perilaku produk benar, tesnya racy sejak v5.7.1.
- **Harga berkedip di papan pasar v6.0.15 (29 Nov 2026, poles berkelanjutan Lane 2):**
  harga terbaik tiap komoditas di papan pasar (`#/market` + `#/global`)
  yang berubah sejak terakhir dilihat berkedip hijau (naik) / merah
  (turun) 0,6 dtk + panah ▲/▼ dan % perubahan — pola "Price Flash /
  Tick Highlight" (ui-name-zukan.com/en/item/price-flash; htmlpath.com —
  Building a Live Financial Ticker UI with SSE). Pembanding disimpan di
  `Map` sesi klien `lastBestPrice` (kunci `scope:commodityId`, helper
  `boardPriceHtml` di `public/js/app.js`): render pertama per komoditas
  polos (belum ada pembanding), render ulang tanpa perubahan tidak
  berkedip, panah `aria-hidden` (screen reader cukup membaca harga).
  `prefers-reduced-motion`: animasi dimatikan CSS, panah + warna teks
  tetap tampil. Murni klien (JS + CSS), tanpa ubah aturan/harga, tanpa
  migrasi skema. Dicek `test/market-flash-dom.js` (30 cek: CSS, render
  pertama polos, naik 9→12 ▲ 33,3%, turun 12→6 ▼ 50%, tanpa perubahan
  polos, reduced-motion) + `market-dom` 15/15 + `gold-delta-dom` 29/29 +
  `backgrounds-dom` 53/53.
- **Ticket batch v5.7.18 (28 Nov 2026, saran ronde 17:46 WIB yang diterima):**
  6 saran + 1 investigasi bug. **(1) Profil member partai bisa diklik:**
  nama member di halaman detail partai (`#/parties/<id>`, termasuk ketua
  di baris atas + pelamar pending) memakai `data-goto="#/profile/<username>"`
  (route profil publik yang sudah ada — dipakai leaderboard/chat); berlaku
  juga saat melihat partai orang lain. **`is_mp` per member** di
  `GET /api/parties/:id`: anggota bertanda 🏛️ "Anggota Parlemen" bila
  partainya punya kursi di parlemen NEGARANYA (rumus yang sama seperti
  `isMpCitizen()` — `party_seats` di negara wilayah asal member) atau
  ditunjuk ketua mengisi kursi kosong partai di negara lain (fix #97 —
  `mp_country_id` per member, `mp_seats` + `mp_assignments` di respons);
  panel menjelaskan bila partai memegang kursi di parlemen negaramu.
  **(2) Timer perjalanan di dashboard:** `/api/me` `travel` kini membawa
  `fromRegionName` (wilayah saat ini — `region_id` baru berubah saat tiba)
  + `totalMs` (dihitung ulang dari rumus yang sama seperti saat travel
  dimulai: `travelMinutesFor` + 5 mnt bila event dunia hari ini Badai)
  + `progress` (1 − remaining/total). Dashboard menampilkan kartu
  "Dalam perjalanan: A → B" + hitung mundur + bar progres; satu ticker
  global 1 detik memperbarui SEMUA `[data-travel-countdown]` /
  `[data-travel-progress]` (dashboard, banner peta, halaman wilayah —
  bukan timer terpisah; saat tiba, `refreshMe()` + `route()` sekali).
  **(3) Ganti nama + singkatan partai:** `POST /api/parties/:id/rename`,
  ketua saja (403 bila bukan ketua); biaya 50 emas per perubahan
  (`PARTY_RENAME_COST_GOLD`, satu panggilan = satu perubahan, nama
  dan/atau singkatan sekaligus); validasi SAMA seperti pendirian partai
  (nama 3–40 karakter, singkatan 2–6 huruf kapital/angka, unik di antara
  semua partai kecuali sendiri); atomik (kunci baris warga + potong emas
  bersyarat + update partai dalam satu tx; saldo kurang → 400, nama tidak
  berubah); anggota lain diberi notifikasi. UI: tombol "✏️ Ubah Nama
  Partai · 50 emas" (ketua saja) + form inline + konfirmasi menampilkan
  biaya. **(4) Emas tiap naik level:** `LEVEL_UP_GOLD_PER_LEVEL` = 5 —
  setiap naik level, pemain mendapat emas = 5 × level BARU (Lv2 = 10,
  Lv3 = 15, ...), grant atomik di `addXp` (satu UPDATE level+xp+emas)
  + notifikasi "Naik Level! ... +N emas". Hanya level-up SETELAH batch
  ini live — TIDAK berlaku surut (level yang sudah dicapai tidak
  dibayar; migrasi koreksi XP di `db.js` bukan naik level, tidak diganjar).
  **`addXp` adalah satu-satunya jalur naik level live** (klaim, misi,
  shift) — semua ikut aturan ini. **(5) Top 10 paling online + lama
  tidak aktif:** `GET /api/stats` mengembalikan `topOnline` (10 warga
  terakhir terlihat paling baru — TIDAK ADA penghitung sesi/jumlah login
  di DB, jadi "paling online" didefinisikan sebagai `last_seen_at`
  terbaru; `online` = dalam `ONLINE_WINDOW_MS` 5 menit via `onlineStatus`)
  + `inactive` (10 warga paling lama tidak aktif, `last_seen_at` = 0
  atau ≤ 7 hari lalu — `INACTIVE_AFTER_MS` = 7 hari); akun banned
  dikecualikan di keduanya. UI: dua panel baru di Statistik.
  **(6) Nominal kas negara:** `GET /api/country` mengembalikan
  `treasurySummary` — pemasukan/pengeluaran emas + Rupiah, total sumbangan
  emas + Rupiah, jumlah transaksi — dijumlah dari tabel `treasury_tx`
  YANG SAMA dengan daftar ARUS KAS (seluruh riwayat, bukan 20 terakhir);
  saldo tetap dari `country.treasury` / `treasury_usd`. UI: panel
  "📊 RINGKASAN ARUS KAS" di halaman Negara (sumbangan bahan tercatat
  setara nilai acuannya — tiket #10 digabung ke #9). **(7) Investigasi
  bug "partai belum bisa diklik" (tiket #55, LIO):** daftar partai +
  detail partai sudah bisa diklik sejak v5.6.0/v5.7.1 (tombol LIHAT DETAIL
  + delegasi global `data-goto`, dicek party-dom); yang MASIH belum bisa
  diklik adalah **nama partai di leaderboard Statistik** (`partyRows` —
  teks polos tanpa `data-goto`) — diperbaiki batch ini (nama partai di
  Statistik kini `data-goto="#/parties/<id>"`, termasuk daftar LIHAT SEMUA
  yang memakai `partyRows` yang sama). Dicek e2e [47] (rename: hak akses
  403, tanpa perubahan/invalid/duplikat 400, saldo kurang 400 + nama
  tetap, 404, notifikasi anggota, potong tepat 50; level-up: Lv1→2 +10,
  Lv2→3 +15, lompat Lv1→3 +10+15, tanpa naik level tanpa bonus;
  travel: rute + total + progres konsisten; stats: urutan topOnline,
  posisi 1 = baru aktif, inactive ≥ 7 hari; kas: ringkasan = jumlah
  langsung `treasury_tx`; is_mp true/false) + ticket-batch-dom (klik
  member → profil, tanda MP, rename via UI, dashboard travel + ticker,
  panel statistik, klik partai di leaderboard, ringkasan kas).
  Tanpa migrasi skema (tetap 33).
- **Skeleton dashboard v5.7.8 (28 Nov 2026, Lane 3 — Sofia Müller, poles
  berkelanjutan; antrean Lane 3 kosong):** delapan panel dashboard yang
  tadinya "Memuat…" polos kini skeleton shimmer mengikuti bentuk kartu
  aslinya — 5 ubin makanan (`.skel-tile`, 96px), 8 ubin peta (`.skel-map`,
  52px), 4 sel angka dunia (`.stat-cell` berisi 3 blok `.skel`), kartu
  wilayah, 3 kartu inventaris (`.skel-inv`, 78px), konvoi, 3 baris misi
  (`.skel-bar`, 8px), kronik. Teks "Memuat…" tidak hilang: tetap ada di
  tiap panel sebagai `.visually-hidden` (utilitas baru: absolute 1px +
  clip) supaya pembaca layar + tes progresif tetap membacanya; 4 panel
  non-grid memakai `role="status"` + `aria-label`. Shimmer memakai
  animasi skeleton halaman yang sama (`skel-shimmer` 1.2s), diam bila
  `prefers-reduced-motion`. Skeleton hilang total begitu data tiba —
  tile skeleton BUKAN `.food-card`/`.map-tile` jadi tidak pernah dihitung
  sebagai konten. Satu-satunya "Memuat…" polos yang tersisa adalah panel
  peta halaman #/map (di luar dashboard, sengaja tidak disentuh batch
  ini). Referensi (bukan karangan): https://www.frontendhelpers.com/css-skeleton-loader
  dan https://www.fatcowwebdesign.com/how-to-design-a-skeleton-loading-screen-css-techniques-and-ux-best-practices/.
  Murni visual — tidak mengubah aturan main. Tanpa migrasi skema (tetap
  31). Dicek `test/skeleton-dom.js` (51 cek baru: CSS, statis app.js,
  live tahan-API + lepas-API) + modal-dom 155/155 + backgrounds-dom 53/53.
  PERHATIAN VERSI: branch ini klaim 5.7.8 dari master v5.7.7, tapi master
  sudah v5.7.12 saat push (v5.7.8–v5.7.12 sudah terpakai) — parent HARUS
  menomori ulang saat merge.
- **Animasi saldo emas v5.7.14 (28 Nov 2026, poles Lane 2 — perintah
  pemilik 18:12 WIB "terus poles game"; antrean Lane 2 kosong, batch
  "perusahaan ikut pindah wilayah" masih BRIEF MENYUSUL):** saat emas
  berubah, pill emas di HUD berdenyut (`goldBump`, scale 1 → 1,12) +
  chip selisih (`+N` hijau / `-N` merah) melayang naik lalu menghilang
  (±0,95 detik). Referensi: kartu saldo beranimasi saat uang bertambah
  (Yuktrium "Animated Balance Card", instagram.com/reel/DbaRu7Ws7js)
  + teknik count-up CSS `@property` (Ania Kubow,
  instagram.com/reel/DbqmKOyMn4a). **Bukan count-up angka sungguhan:**
  `#hud-gold` tetap ditulis nilai AKHIR secara sinkron di `renderHUD`
  (tes DOM + pembaca layar tetap benar); animasi hanya lapisan visual
  (`showGoldDelta` di `public/js/app.js`, dipicu dari `renderHUD` bila
  `lastGold !== null` dan emas berubah — render pertama tidak
  beranimasi). Chip memakai `fmt(delta, 2)` supaya selisih pecahan
  tampil benar (`-0,1` untuk beli Minuman Energi 0,10 emas, bukan
  `+0`); chip `aria-hidden` (nilai akhir sudah di `#hud-gold`); chip
  lama dihapus dulu supaya perubahan cepat tidak menumpuk. **Hormati
  `prefers-reduced-motion`:** tanpa chip + tanpa denyut (cek
  `matchMedia`, CSS juga mematikan animasi). Tanpa migrasi skema
  (tetap 31); TIDAK mengubah aturan main, harga, atau saldo siapa pun.
  Dicek gold-delta-dom (29 cek: CSS + render awal tanpa chip + klaim
  +5 lewat peti → chip `+5` + `gold-bump` + hilang sendiri + beli
  minuman −0,1 → chip `-0,1` + `#hud-gold` tetap 55 + reduced-motion
  tanpa animasi) + topbar-dom + ui-batch2-dom (teks `#hud-gold`
  sinkron tetap lolos). Full suite v5.7.3: **2753/2753 hijau, 0 gagal**
  (e2e 1301, pg-verify 287, pg-test 46, pg-concurrency 38, DOM 1026
  incl. gold-delta-dom 29 baru, xp-rollback 49, ssl 6). Catatan:
  pg-verify + pg-concurrency sempat gagal sekali saat full suite
  pertama (koneksi Postgres ditolak — Postgres masih start ulang
  setelah restart runtime VM); re-run langsung setelahnya 287/287 +
  38/38 hijau — bukan regresi kode.
- **Kartu lowongan beranimasi + meter kursi v5.7.7 (28 Nov 2026, Lane 11 —
  Lucia Fernández, poles berkelanjutan; antrean Lane 11 kosong):** kartu
  lowongan di halaman Pekerjaan masuk berurutan (stagger 50 ms/kartu,
  easing smooth-pop `cubic-bezier(0.16, 1, 0.3, 1)`, 250 ms) dan naik
  sedikit saat hover (`translateY(-2px)` + bayangan, 150 ms); di bawah teks
  "X/Y kursi" ada meter keterisian kursi (isi emas, merah bila penuh —
  lebar = pekerja/kursi, transisi linear 200 ms) + `aria-label` "N dari M
  kursi terisi". Kartu ADMIN (tanpa batas kursi) tidak punya meter. Hanya
  `transform`/`opacity` yang dianimasikan; fill mode `backwards` supaya
  kartu tidak berkedip sebelum delay-nya dan hover tetap bekerja setelah
  animasi selesai; `prefers-reduced-motion` mematikan animasi + transisi.
  Referensi (bukan karangan): https://skillmd.com/skills/impertio-studio/frontend-visual-micro-interactions
  dan https://www.jpesewang.work/blog/making-figma-come-alive-the-art-of-micro-interactions-in-front-end.
  Murni visual — tidak mengubah aturan main, gaji, atau kursi. Tanpa
  migrasi skema (tetap 31). Dicek `test/jobs-region-dom.js` (11 cek baru:
  kelas `job-card` + `--i` per kartu, ADMIN tanpa meter, CSS keyframes/
  stagger/hover/reduced-motion, meter 0% di kartu gabungan 0/12, meter 50%
  + label di 'Kerja Uji' 2/4 setelah 2 warga melamar).
- **Peta hidup (dibangun sebagai v5.7.3, di-merge sebagai v5.7.18, 28 Nov 2026, poles berkelanjutan Lane 4 —
  perintah pemilik 18:12 WIB; antrean Lane 4 kosong):** murni visual,
  tidak mengubah aturan main/data/harga. Referensi: maplibrary.org "9
  Map Animation Techniques" (zoom 300–500ms ease-in-out, pulsing
  location marker) + expertbeacon.com (SVG pulse). (1) Penanda KAMU di
  peta besar punya cincin denyut `.map-you-pulse` (SVG circle, keyframes
  scale 1→2,4 + opacity .65→0, 2 detik, `transform-box: fill-box`). (2)
  Zoom peta bertransisi `#big-map { transition: width .45s ease-in-out }`
  (sebelumnya loncat instan 100→150→220%). (3) `.map-region` transisi
  fill/stroke .25s + `.map-region-g` transisi opacity .3s (pencarian
  meredup halus). (4) Titik "kamu" di ubin PETA LANGSUNG dashboard
  (`.map-tile.mine .mt-dot`) berdenyut pelan (keyframes
  `map-dot-pulse`). (5) `prefers-reduced-motion: reduce` mematikan
  semua animasi/transisi peta. Dicek map-dom (8) (denyut sepusat dengan
  cincin KAMU + semua aturan CSS ada).
- **Tempo gerak bersama + micro-interactions v5.7.6 (28 Nov 2026, poles
  berkelanjutan Lane 3 — antrean kosong; perintah pemilik 18:12 WIB
  "terus poles game"):** CSS saja, tanpa perubahan aturan main. Token
  `--motion-*` di `:root` (`tap 100ms, pop 150ms, hover 200ms,
  card 300ms, ease-out cubic-bezier(0.22,1,0.36,1)` — skala dari skill
  motion-and-hover-polish, awesomeskills.dev, MIT) menggantikan angka
  durasi acak di blok polish Tahap 4 (pageIn/popIn/toastIn, transisi
  tombol, popover). `.card` / `.offer-card` terangkat tipis saat hover
  di desktop (`translateY(-2px)` + border emas redup + bayangan;
  `.card.selected` dikecualikan supaya cincin emasnya tidak tertimpa).
  Isi bar (`.bar > i`, energi/XP/dll) dan segmen energi (`.energy-segs i`)
  berubah dengan transisi halus. Layar login punya latar hidup:
  lapisan cahaya emas `::before` di `.auth-view` melayang pelan
  (`authDrift` 14s alternate). Semua animasi/transisi baru dimatikan
  oleh `prefers-reduced-motion`. Dicek motion-dom (26) — token,
  pemakaian token, hover kartu, transisi bar/segmen, keyframes
  authDrift, reduced-motion; tanpa migrasi skema (tetap 31).- **Background kontekstual per halaman v5.7.4 (28 Nov 2026):** tiap halaman
  diberi gambar latar sesuai konteksnya (perintah pemilik 17:48 WIB —
  halaman Perang di screenshot pemilik terpotong-potong pita-pita + area
  hitam). Mekanisme: lapisan `#page-bg` fixed full-bleed (`position:
  fixed; inset: 0; background-size: cover`, z-index 0 — di bawah HUD 40 /
  drawer 60 / modal 80) + overlay gelap `::after` (gradient rgba(7,11,20))
  supaya teks terbaca; `#page` `position: relative` TANPA z-index (elemen
  fixed di dalamnya — modal/popover — tidak terjebak stacking context).
  `route()` memanggil `applyPageBg(slug)` tiap pindah halaman (peta
  `PAGE_BG` di `public/js/app.js`, 40 route → 12 gambar; route tak dikenal
  jatuh ke `city`); helper `page()` merender banner `.page-hero` (gambar
  yang sama, judul + sub di atasnya). 12 gambar lokal di
  `public/img/backgrounds/` (total ~1,7 MB, tiap file ≤ ~220 KB; sumber +
  lisensi di `SOURCES.md` — 11 Wikimedia Commons bebas + 1 foto gratis
  Vecteezy): city (skyline Jakarta) → dashboard/notifikasi/aktivitas/
  statistik/admin/bagikan/negara; war (reruntuhan Louvain 1914) → perang/
  dunia perang/militer; market (pasar apung) → pasar/global/FX; factory
  (pabrik garmen) → pekerjaan/perusahaan; parliament (sidang Parlemen
  Eropa) → parlemen/pemilu/partai; map (peta Dunn 1794) → peta/wilayah;
  press (mesin cetak 1961) → pers/koran; night (Dotonbori malam) → chat/
  pesan; shop (koin emas) → toko/iklan; book (buku tua) → panduan/bantuan/
  kronik/kontak; profile (Monas) → profil/pengaturan/pencapaian/inventaris;
  convoy (konvoi truk) → konvoi/kontrak/organisasi. Tanpa migrasi skema
  (tetap 31). Dicek `test/backgrounds-dom.js` (53 cek: semua route terpetakan
  + semua file ada + semua gambar 200 image/jpeg + latar & hero berganti
  per halaman + fallback city + CSS fixed/cover/overlay). **Perbaikan tes
  (v5.7.5):** 3 cek e2e [6b] soal parlemen terkunci kini deterministik —
  skenario menggeser `parliament_opens_at` ke 1 jam ke depan di DB, cek
  parlemen terkunci + usul UU/anggaran ditolak 403, lalu kembalikan ke
  1795870800000 (pola [28e]); cek hardcode "terkunci" sebelumnya kedaluwarsa
  begitu jam buka parlemen (28 Nov 2026 20:00 WIB) lewat dan sempat
  menggagalkan e2e 20:09 WIB.
- **Timeout + retry API & error state halaman v5.7.17 (28 Nov 2026,
  perintah pemilik 21:18 WIB + screenshot speedtest 419,66 Mbps/ping 6 ms
  vs halaman macet di skeleton):** akar — `api()` dulu `fetch` polos
  TANPA timeout: request yang menggantung (server restart saat auto-pull,
  jaringan putus sesaat) tidak pernah reject, jadi skeleton tidak pernah
  hilang (route() punya .catch, tapi promise yang tidak pernah selesai
  tidak pernah masuk .catch). Perbaikan: (1) `api()` (`public/js/app.js`)
  tiap percobaan dibatasi 10 detik via AbortController, retry otomatis 2x
  (jeda 1 dtk → 3 dtk) untuk GET; POST TIDAK di-retry otomatis (bahaya
  double-submit) kecuali pemanggil mengizinkan eksplisit lewat
  `opts.retry === true`; 4xx tidak di-retry, 5xx/429/408 + timeout +
  putus jaringan di-retry; pesan timeout menyebut durasinya ("Koneksi
  lambat — server tidak menjawab dalam 10 detik."). Tes bisa mempercepat
  waktu lewat `window.__API_TIMEOUT_MS__` /
  `window.__API_RETRY_DELAYS_MS__` (hook khusus tes). (2) `route().catch`
  kini error state, bukan reload paksa: skeleton diganti panel "⚠️ Gagal
  memuat halaman" + tombol "🔄 COBA LAGI" (`[data-retry]`, didelegasikan
  ke `route()` lagi — tanpa reload halaman penuh, sesi/state tetap) +
  tombol sekunder "Muat Ulang Halaman". Semua route ikut dapat manfaatnya
  karena lewat helper `api()` yang sama (chat sudah punya retry+backoff
  sendiri — tetap jalan, tidak dihapus). Fallback lintas-realm: bila
  `fetch` menolak sinyal AbortController (harness jsdom mengganti
  `window.fetch` dengan fetch Node, yang hanya menerima AbortSignal Node
  — `TypeError: Expected signal ... to be an instance of AbortSignal`,
  terverifikasi eksperimen), percobaan diulang tanpa sinyal; di browser
  sungguhan tidak pernah terjadi (satu realm) — ini yang membuat 25 suite
  DOM lama tetap jalan tanpa diubah. (3) Server: `/api/world` saat
  cache dingin DULU 15 query berurutan → kini `Promise.all` paralel
  (pool Postgres aman untuk query bersamaan; SQLite tetap benar karena
  query-nya sinkron) + indeks baru `idx_market_tx_created`,
  `idx_wars_created`, `idx_elections_created` (di `schema()`, tanpa bump
  skema). Pengukuran 28 Nov 2026 (dari VM parent, connect 0,7 ms —
  jaringan BUKAN penyebab): TTFB live /api/world 1,2–1,7 dtk, favicon
  statis 2,2 dtk, CSS 1,6 dtk — file statis pun lambat, jadi sumbernya
  VPS/proses Node yang lambat menjawab secara umum, BUKAN kode endpoint
  atau DB (cache 30 dtk /api/world tetap ada). Perbaikan client di atas
  membuat game tahan terhadap itu; perbaikan beban VPS/restart (pull
  15 menit / zero-downtime / biarkan) masih menunggu keputusan pemilik —
  JANGAN ubah VPS/cron dari sini. Dicek `test/loading-retry-dom.js`
  (23 cek: retry 2x lalu berhasil, hang → timeout → error state,
  gagal total → COBA LAGI → pulih, load normal).
- **Ringkasan Analitik Panel Admin v5.7.9 (28 Nov 2026, Lane 15 — poles
  berkelanjutan, antrean kosong):** Panel Admin selama ini langsung daftar
  pemain + log — tidak ada gambaran sekilas. Kini ada panel 📊 RINGKASAN di
  atas daftar: 6 kartu KPI (Total Pemain, Baru Hari Ini, Premium Aktif,
  Banned, Total Emas Beredar, Total Rupiah Beredar — pakai `.stat-grid` /
  `.stat-cell` yang sudah ada) + satu grafik batang "Pemain per wilayah"
  (17 baris, batang mulai dari nol, skala sama = lebar relatif terhadap
  wilayah teramai, label nama + jumlah langsung di tiap baris, transisi
  lebar 0,6 dtk + `prefers-reduced-motion`). Referensi desain: KPI cards di
  atas + satu chart perbandingan (bar, sumbu mulai nol, skala bersama) —
  https://learn.benibix.com/learn/design-data-viz/dashboard-design-basics
  dan https://thevarsity.in/analytics-dashboard-design. Data dari endpoint
  baru HANYA-BACA `GET /api/admin/overview` (adminOnly; non-admin 403,
  tanpa login 401): total = COUNT(users); baru hari ini = created_at >=
  awal hari UTC (definisi hari yang sama dengan statistik share:
  `todayStr()`); premium aktif = premium_until > sekarang; banned =
  is_banned = 1; total emas/Rupiah = SUM(citizens.gold/usd); pemain per
  wilayah = COUNT(citizens) per regions.name lewat region_id SAAT INI
  (LEFT JOIN supaya wilayah kosong tetap tampil 0). Semua angka dari tabel
  yang SAMA dengan sumbernya di tempat lain — tidak ada definisi kedua,
  tidak ada aksi ubah, tanpa migrasi skema (tetap 33). Dicek e2e [14] (7
  cek baru: 403/401, total 12 + baru 12 + banned 0, premium ≥ 1, emas/Rupiah
  > 0, jumlah per wilayah = 12, total emas naik tepat +25 setelah grant)
  + `test/admin-overview-dom.js` baru (23 cek: API overview + 6 kartu KPI +
  17 baris batang + batang teramai 100% + non-admin tidak melihat panel).
  Suite terdampak hijau lokal: e2e 1330/1330, admin-overview-dom 23/23,
  profile-admin-dom 58/58; full suite menyusul di GitHub Actions.
- **Tren Pendaftaran 7 Hari v6.0.2 (28 Nov 2026, Lane 15 — Yuki Tanaka,
  inovasi; perintah bos 22:44 WIB "suruh seluruh agen yang nganggur cari
  ide dan terapkan", antrean Lane 15 kosong):** panel 📊 RINGKASAN kini
  punya grafik kedua "Pendaftaran 7 hari terakhir" di bawah "Pemain per
  wilayah": 7 baris horizontal dengan gaya batang yang sama
  (`.region-bar-row` + `.bar.gold`, label tanggal pendek Indonesia "22
  Nov", jumlah di tiap baris, lebar relatif terhadap hari teramai, batang
  0% bila 0). Data dari field baru `newByDay` di `GET /api/admin/overview`
  (adminOnly, hanya-baca): 7 entri `{day: 'YYYY-MM-DD', count}` dari
  `users.created_at` — satu query ambil created_at 7 hari terakhir, lalu
  pengelompokan per hari UTC di JS supaya SQL-nya tetap sama di SQLite
  (e2e) dan Postgres (live) tanpa fungsi tanggal khusus DB; indeks 6 =
  hari ini dan `day` terakhir = `ov.day`. Referensi desain: pola "new
  players + daily curve" di dashboard analitik game — Analyse
  (https://analyse.net/en/product: "Players online, new players... at
  the top") dan counter "created that day" di homepage NationStates
  (https://browsergames.top/blog/nation-building-browser-games/). Tanpa
  migrasi skema (tetap 33), tanpa perubahan aturan main. Dicek e2e [14]
  (+1 cek: newByDay 7 hari, jumlah = 12, hari ini = 12) +
  `test/admin-overview-dom.js` (28 cek: 23 lama + 5 baru — API newByDay +
  7 baris DOM + jumlah 7 hari + baris hari ini + batang teramai 100%).
  Suite terdampak hijau lokal: e2e 1353/1353, admin-overview-dom 28/28;
  full suite menyusul di GitHub Actions. **TABRAKAN VERSI: branch ini
  dinomori ulang ke v6.0.2 saat merge (master sudah 6.0.1).**
- **Checklist onboarding hidup v5.7.10 (28 Nov 2026, Freya Andersen —
  Lane 9, poles berkelanjutan):** panel "MULAI DI SINI" di dashboard
  kini punya bilah progres emas (`.bar.gold.starter-progress`, isi
  `#starter-progress-fill`, `role="progressbar"` + `aria-valuenow`) +
  label "X dari 3 langkah selesai" di atas 3 langkah — hitungan dari
  DATA NYATA yang sama seperti centang langkahnya (sudah kerja / sudah
  punya roti / sudah berpartai). Pola checklist + bilah progres di
  atasnya adalah pola onboarding terkuat menurut riset UX (goal-gradient
  effect; sumber: fullstory.com/blog/user-onboarding-checklist/ dan
  kompassify.com/blog/onboarding-progress-bar-guide). Bilah ikut
  bergerak live saat inventaris termuat dan roti ditemukan
  (`fillInventory` memperbarui label + lebar isi + aria; bila roti itu
  melengkapi 3/3, kartu langsung dihapus dari DOM + toast ucapan selamat
  — v7.0.19. Bila 3/3 sudah tercapai saat render, kartu tidak dirender
  sama sekali; tutup manual (✕) persisten via localStorage
  `parlementer_starter_hide`, pola flag Kronik. Bila satu langkah
  tercopot sesudahnya dan kartu tidak ditutup manual, kartu muncul
  lagi). Animasi
  lebar 0,5 dtk, diam bila `prefers-reduced-motion`. Sekalian diperbaiki
  di panel yang sama: baris parlemen hardcode "malam ini 28 Nov jam
  20.00 WIB" sudah kedaluwarsa sejak parlemen dibuka — kini dinamis
  dari `ME.parliamentOpen` / `ME.parliamentOpensAt` ("Parlemen sudah
  dibuka — ..." bila sudah dibuka, countdown bila belum). Tanpa migrasi
  skema (tetap 33). Dicek `test/chat-dom.js` [M] (+4 cek: label progres,
  bilah 0%, aria progressbar, baris dinamis tanpa tanggal kedaluwarsa);
  cek lama yang menegaskan tanggal hardcode itu ikut diubah karena
  batch ini mengubah barisnya.
- **Mosi parlemen di dashboard v5.7.21 (28 Nov 2026, Lane 5 — Elena Kovács, inovasi; perintah pemilik 22:44 WIB "suruh seluruh agen yang nganggur cari ide dan terapkan"):** dashboard sebelumnya HANYA menampilkan UU yang sedang divoting (panel "UU SEDANG DIVOTING" dari `ME.votingLaws`) — mosi perang (penentu perang!) dan mosi nama (penentu nama negara) tidak pernah terlihat kecuali pemain membuka halaman Parlemen. Kini panel yang sama menjadi "🗳 SEDANG DIVOTING" dan ikut menampilkan mosi perang (`⚔️ Mosi perang ke <negara target> (<wilayah>) — X Ya / Y Tidak`) + mosi nama (`🏷️ Mosi nama negara: "<nama>" — X Ya / Y Tidak`), lengkap dengan tombol "Buka Parlemen". Inspirasi: eRepublik — kongres mengusulkan dan memvoting UU, deklarasi perang (Natural Enemy), dan lain-lain (rujukan: en.wikipedia.org/wiki/ERepublik) — voting sepenting perang sebelumnya tidak terlihat di beranda Parlementer. Mekanisme: `GET /api/me` kini mengirim `votingMotions: [{kind: 'war'|'name', id, yes, no, endsAt, target, region, proposer}]` — satu query `UNION ALL` atas `war_motions` + `name_motions` (status 'voting', `ends_at` > sekarang, hanya negara pemain; target perang = `COALESCE(nama negara target, 'Belum Dinamai')`, target nama = nama yang diusulkan) di `src/api-core.js`, tanpa migrasi skema, tanpa ubah aturan main — murni tampilan + satu field API baca-saja. Panel tampil bila ada UU ATAU mosi (`(ME.votingMotions || [])` defensif). Dicek suite DOM baru `test/voting-motions-dom.js` (**19/19 hijau**: /api/me berisi mosi perang + mosi nama; panel + skor tampil; pemain tanpa negara kosong + panel absen; mosi kedaluwarsa hilang dari API + dashboard setelah `refreshMe()`) + 3 cek baru e2e (votingMotions kosong di awal; mosi nama + mosi perang muncul di /api/me saat diusulkan) — **e2e 1353/1353 hijau** (diukur saat klaim 5.7.13; re-bump mekanis ke 5.7.15 oleh run 22:52 karena master bergerak ke 5.7.14 — Lane 2 animasi emas, 1cb95a7). **Batch Koran DIBATALKAN bos 28 Nov 22:50 WIB** (bukan lagi BLOCKED — batal).
- **Chat Partai v5.7.16 (28 Nov 2026, Lane 10 — Ingrid Halvorsen; saran Vincent PL-000038, tiket Meja Bantuan, DITERIMA — hadiah 50 emas sudah diberikan):** tiap partai punya satu ruang chat sendiri (ruangan `party_<id>` di tabel `chat_messages` yang sama — tanpa tabel baru, tanpa migrasi skema). Server sudah mengenal ruangan `party_` sejak lama (`validateRoom` memeriksa `citizens.party_id`, `roomTitle` = 'OBROLAN PARTAI'); batch ini menyambungkan sisanya: `GET /api/chat/unread` ikut menghitung pesan partai (kunci `partai`) + `POST /api/chat/read` mengizinkan ruangan partainya sendiri (keduanya hanya bila warga berpartai). Klien: tab PARTAI di Obrolan (dinamis via `chatTabs()` — hanya bila `ME.party`, null-safe untuk tamu), rute `#/chat/partai` + `#/chat/party_<id>` (tanpa partai → dilempar ke #/parties; partai lain → dilempar ke tab PARTAI), tombol 💬 CHAT PARTAI di kartu PARTAIMU + halaman detail partai (hanya member/sekretaris/ketua, bukan pelamar). Batas ikut chat yang sudah ada: pesan 1–500 karakter, jeda 5 detik, skor kredit <20 tidak bisa chat. Dicek `test/party-chat-dom.js` 26/26 baru + e2e [11b] 13 cek baru (kirim/baca antar anggota, bukan-anggota 404 baca+kirim, tidak bocor ke global, unread partai 1→0, partai dibubarkan di akhir supaya dunia bersih) + chat-dom 95/95 + party-dom 32/32 + e2e 1365/1365. Catatan: `chatTabs()` dibuat fungsi (bukan konstanta) karena keanggotaan bisa berubah tanpa reload; guard rute memanggilnya sebelum login sehingga harus null-safe (`ME && ME.party`).- **Pengelompokan pesan beruntun v5.7.12 (28 Nov 2026, Lane 10 — Ingrid
  Halvorsen, poles berkelanjutan; antrean Lane 10 kosong):** chat + DM
  kini mengelompokkan pesan beruntun ala WhatsApp/Discord/Telegram
  (rujukan: ethora.com/blog/chat-app-ui-ux-design — "Messages from the
  same sender within ~60 seconds form a single visual cluster: one avatar,
  one timestamp, no repeated name labels" — dan
  raft-design.botiverse.build/patterns/conversation — "Merge consecutive
  messages from the same sender... Only the first row of a group shows the
  avatar and the name line"). Mekanisme: `CHAT_GROUP_WINDOW_MS = 60000`
  di `public/js/app.js`; `renderChatRoom` membandingkan elemen `.msg`
  terakhir (dataset `citizenId` + `createdAt` — bekerja lintas polling
  5 detik) dan `ROUTES.messages` membandingkan `from_id` + `created_at`
  pesan sebelumnya; pesan lanjutan dapat kelas `msg-continued` (CSS:
  avatar `visibility: hidden` — ruang 48px dipertahankan supaya gelembung
  sejajar — baris nama `display: none`, jarak rapat, jam per pesan tetap
  ada via `title` pada gelembungnya). Tanpa migrasi skema, tanpa ubah API
  (murni klien). Yang TIDAK ikut: thread banding/appeal admin (bukan chat
  sosial). Dicek `test/chat-dom.js` 90/90 (8 cek baru [C2]/[J2]/[K2]:
  32/33 pesan beruntun jadi lanjutan, pesan pertama utuh, jam di title,
  CSS ada, pengirim lain memutus giliran, DM 3 pesan — balasan kedua
  lanjutan). Catatan tes: [J2] sempat gagal karena race `route()` ganda
  di [J] (daftar tampak kosong — pola yang sama sudah didokumentasikan di
  komentar [G]); diperbaiki dengan navigasi ulang via hash saja.
- **Pop-up tutorial tak muncul lagi setelah ditutup v5.7.27 (28 Nov 2026,
  Lane 9 — Freya Andersen; saran Vrix di Discord #general︲chat):**
  overlay tutorial (v5.2.0) sudah punya penanda `citizens.tutorial_done`
  — selesai/lewati menutup permanen — tapi pemain yang menutup tab /
  me-refresh di tengah tutorial (flag tetap 0) melihat pop-up lagi di
  setiap login, dan `finishTutorial` menelan gagal POST tanpa retry.
  Perbaikan murni klien: tombol ✕ (`#tutorial-close`, gaya
  `.drawer-close`) + klik latar modal sama-sama memanggil
  `finishTutorial('close')` — menutup dengan cara apa pun = selesai;
  `POST /api/tutorial/done` di-retry sekali bila gagal. Isi tutorial,
  Kronik, dan checklist tidak berubah; buka manual tetap lewat "Lihat
  Tutorial Lagi" di Buku Panduan / Pengaturan. Tanpa migrasi skema.
  Dicek `test/tutorial-dom.js` 54/54 (12 cek baru: ✕ menutup +
  `tutorial_done = 1` + login ulang diam; klik latar menutup +
  `tutorial_done = 1` + login ulang diam).
- **Kronik yatim `level5` + `market` v5.7.3 (28 Nov 2026, laporan Vincent  di Discord #bugs):** Vincent level 11 stuck Babak III 3/4 — "Capai  Level 5" tidak pernah selesai. Akar: dua kunci Kronik TIDAK PUNYA situs
- **Event Dunia Hidup v5.7.5 (28 Nov 2026, Lane 12 — Natalia Ivanova,
  poles berkelanjutan — antrean lane kosong):** panel EVENT DUNIA di
  dashboard selama ini statis (nama + efek saja) — pemain tidak tahu event
  berakhir kapan dan apa event berikutnya. Sekarang: helper baru
  `worldEventNext(day)` di `src/game.js` (rotasi deterministik yang sama
  seperti `worldEventFor`); `/api/me` + `/api/world` mengirim `endsDay`
  (dari `worldEventEndsDay` yang sudah ada tapi belum pernah dikirim ke
  klien) + `next` (event minggu berikutnya) di dalam objek event; panel
  `#dash-event` (`public/js/app.js`) menampilkan bilah progres minggu
  (memakai `.bar.gold` yang sudah ada, `Hari ke X dari 7`, lebar
  X/7×100%), hitung mundur (`berganti dalam N hari (hari H)` / `berganti
  besok` / `hari terakhir — berganti besok` di hari ke-7), dan pratinjau
  event berikutnya (ikon + nama + efek); ikon event berdenyut halus
  (`eventPulse` 2,4 dtk, `public/css/style.css`, dihormati
  `prefers-reduced-motion`). Bila field baru belum ada (ME lama/cache),
  panel tetap tampil seperti sebelumnya (fallback defensif). TIDAK ubah
  efek/aturan event, TIDAK ubah harga/payout, tanpa migrasi skema (tetap
  32). Referensi pola (poles dari internet, bukan karangan): countdown +
  progress bar event mingguan ala Arc Raiders weekly trials — timer hitung
  mundur sampai refresh + progress bar
  (https://www.facebook.com/ZLaner/posts/pfbid0ci7oxp2jV8vR92gCK2UXmwgmXGGDtWZWSMDMx6jC2MB3XzxsirzrPMGWc1VTZvLyl)
  dan prinsip Timer UNaIVERSE — server hanya mempublikasikan momen
  berakhir, klien yang menghitung mundur
  (https://docs.unaiverse.io/gui-kit/components/timer/). Dicek e2e (3 cek
  baru: endsDay 7 + next Festival di hari 1, /api/world ikut membawa
  endsDay + next, endsDay 49 + next Festival di hari 43) + stage6-dom
  (4 cek baru: progres minggu, hitung mundur, pratinjau event berikut,
  bilah .event-progress).
- **Teks putih + latar pasar beda + foto kompatibel v6.0.17 (29 Nov 2026,
  laporan bos 21:04 + 21:10 + 21:13 WIB):** (a) Teks sekunder abu-abu tidak
  terbaca di atas kartu kaca + foto latar — `--muted: #8b98ad` →
  `#eef1f6` (kontras 16,0:1 terhadap panel `#0e1626`), `--muted2: #5c6b84`
  → `#c9d2de` (11,8:1); `.page-hero-text .page-sub` → `#ffffff`;
  `.map-tile.free .mt-name` → `#f2f4f8` + `padding-right: 16px` (ruang
  untuk lencana "?"); `.mt-q` 22px → 18px, top 2px; `.profile-hero-sub
  .muted`/`.dot-free` `#9aa7b8` → `#dfe5ee`. Tema tetap gelap penuh, jadi
  putih aman di semua permukaan teks. (b) Pasar: `PAGE_BG` market sudah
  `market.jpg` (pasar apung) tapi overlay default `.86/.70/.84`
  menenggelamkan bedanya — `applyPageBg` kini mengisi `el.dataset.bg` +
  aturan `#page-bg[data-bg="market"]::after` dengan overlay lebih terang
  `.55/.40/.62`. (c) Foto — rantai decode `decodeImageSource` di
  `public/js/app.js`: `<img>` → `createImageBitmap` → decoder JPEG
  murni-JS (jpeg-js 0.4.4, di-vendor `public/js/vendor/jpeg-decoder.js`,
  lazy-load) → libheif-js 1.23.5 (WASM, di-vendor
  `public/js/vendor/libheif-bundle.mjs` ~2,0 MB, lazy via dynamic
  `import()`, hanya saat file HEIC dipilih; CSP `script-src` ditambah
  `'wasm-unsafe-eval'` — hanya mengizinkan kompilasi WASM, bukan `eval()`
  JS). Dipakai `processAvatarFile`/`processCoverFile`/
  `processInlineImageFile`; error membawa `.code` (`cmyk`/`arithmetic`/
  `heic`/`format`/`size` + `sizeKb`) supaya pesannya spesifik:
  `diagnoseJpegFile` memindai marker SOF (SOF9 = arithmetic, 4 komponen
  = CMYK). Pesan format generik kini menyebut jalan keluar screenshot;
  pesan ukuran menyebut ukuran file (KB). Batas keluar TIDAK berubah
  (avatar ≤ 500 KB, thumbnail ≤ 25 KB). **Batas yang terverifikasi:**
  jpeg-js decode CMYK/progresif/baseline (Node); arithmetic GAGAL di
  jpeg-js ("unknown JPEG marker ffc9"), pdf.js (Huffman saja), dan
  mozjpeg/@jsquash ("arithmetic coding is not implemented") — tidak ada
  decoder JS/WASM terawat yang mendukung SOF9, jadi arithmetic tetap
  pesan spesifik + screenshot, bukan decode. libheif-js decode HEIC asli
  64×48 di Node (piksel cocok dengan sumber). Fixture asli di
  `test/fixtures/` (baseline/progressive/cmyk/arithmetic/foto.heic/
  foto.png/foto.webp). Dicek `test/text-contrast-dom.js` (24 cek, baru) +
  `test/photo-upload-dom.js` (47 cek) + `backgrounds-dom` (53) + e2e
  1456/1456. Tanpa migrasi skema (tetap 40).
- **Kronik yatim `level5` + `market` v5.7.3 (28 Nov 2026, laporan Vincent
  di Discord #bugs):** Vincent level 11 stuck Babak III 3/4 — "Capai
  Level 5" tidak pernah selesai. Akar: dua kunci Kronik TIDAK PUNYA situs
  penanda sama sekali. **`level5`:** ditandai di `addXp` (src/api-core.js)
  saat warga pertama kali melewati level 5 (`level lama < 5 && level baru
  >= 5` — `>=`, bukan `==`, karena satu addXp bisa melompati level) +
  migrasi backfill idempotent `migrateV576ChronicleLevel5` (skema 31→32,
  penanda `chronicle_level5_backfill_2026_11_28`, pola migrateWageRollback)
  yang menandai semua warga level >= 5 yang sudah ada — termasuk Vincent —
  supaya klaim Babak III (+25 emas) lewat tombol klaim normal, TANPA
  hadiah manual. **`market`:** `POST /api/chronicle/visit` kini menerima
  `'market'` juga (kunci tidak dikenal tetap 400); klien memanggil visit
  `{key:'market'}` saat merender `marketPage` (dipakai #/market lokal dan
  #/global) — cerminkan pola `'map'` di `ROUTES.map`. TIDAK ada backfill
  untuk `market` (pemain tinggal buka pasar sekali). **Audit penutup
  (28 Nov 2026, 20/20 kunci punya situs penanda — tidak ada lagi kunci
  yatim):** Babak I — claim api-core:577, job 1320, shift 1410 (hanya shift
  PENUH 100 energi), train 825, eat 865, map visit 998, market visit 998,
  country api-civic:441; Babak II — travel api-core:2532, buy 2105, sell
  2130/2265, chat5 api-civic:2043; Babak III — company 1783, fx 2348/2376,
  level5 api-core:56, party api-civic:847/869; Babak IV — law 1081, vote
  1104/1372/1383; Babak V — attack 1569, article 1749. Dicek e2e [44]
  (baseline false; visit tidak dikenal 400; visit market → done; XP 990 +
  20 latihan melompati level 1→5 → level5 done; klaim Babak III ditolak
  sebelum lengkap; level5 tepat 1×; company/fx/party lewat endpoint asli;
  klaim Babak III +25 emas, 2× ditolak) + pg-verify [33] (migrasi 31→32:
  lv11+lv5 di-backfill, lv4+lv1 tidak, lv7 yang sudah ditandai tidak
  didobel, penanda + ringkasan JSON, idempotensi).
- **Kronik yatim `country` v7.0.17 (30 Nov 2026, BUG #12 fix-queue — laporan KENZZ; dikonfirmasi pemilik sendiri 08:35 WIB lewat screenshot: akun ADMIN Level 4, Babak I stuck 7/8, "Kunjungi halaman negara" tidak selesai meski halaman negara sudah dibuka):** akar — audit v5.7.3 di atas mencatat `country api-civic:441` sebagai situs penanda, tapi itu `POST /api/countries`, yaitu MENDIRIKAN negara (Level 10 + 100 emas), BUKAN mengunjungi halaman negara. Endpoint `POST /api/chronicle/visit` hanya menerima `'map'`/`'market'` (kunci lain 400) dan `ROUTES.country` tidak pernah memanggil visit — jadi tugas ini mustahil selesai untuk warga biasa. Perbaikan (perubahan minimal, pola `'market'` v5.7.3): endpoint visit kini menerima `'country'` juga (kunci tidak dikenal tetap 400) + `ROUTES.country` (public/js/app.js) memanggil `post('/api/chronicle/visit', { key: 'country' })` saat render — berlaku untuk halaman negara apa pun kondisinya (punya negara maupun "BELUM BERNEGARA"). Penanda lama di `POST /api/countries` dibiarkan (idempotent; mendirikan negara tetap menandai). TIDAK ada backfill (pola 'market'): pemain tinggal buka #/country sekali. Tanpa migrasi skema. Dicek e2e [44] (baseline false; visit 'country' 200 → done) + suite DOM baru test/kronik-negara-dom.js (port 3522: buka #/country di jsdom → done; kunjungan kedua idempotent; statis ROUTES.country memanggil visit).
- **Onboarding **Onboarding & UI mobile v6.0.0 UI mobile v6.0.8 (29 Nov 2026, Squad F — client-only, tanpa migrasi skema):** label Kronik 'shift' kini jujur ("Kerjakan satu shift penuh (100 energi)", karena hanya shift penuh yang menandai kunci — lihat audit di atas); `TASK_HINTS` lengkap untuk Babak II–V (sebelumnya hanya Babak I), kartu KRONIKMU dashboard + halaman Kronik mengikuti babak aktif (bukan selalu Babak I), dan `doShift()` menjelaskan di toast bila shift di bawah 100 energi kenapa tugas tidak centang. Checklist MULAI DI SINI diperbaiki: "KERJAKAN SEMUA ENERGI" (bukan "SATU GILIRAN"), langkah makan roti menunjuk inventaris starter (3 roti) bukan menyuruh beli, langkah partai menjelaskan status lamaran `pending` (menunggu persetujuan ketua/sekretaris — `citizens.party_id` baru di-set saat disetujui, api-civic:873-900). Halaman tak dikenal kini 404 sungguhan (panel + tombol kembali) menggantikan fallback diam-diam ke dashboard; alias eksplisit `#/dash` → dashboard dan `#/region/<id>` → detail wilayah (dua tes lama mengandalkan fallback itu). Label peta: negara tanpa nama ("Belum Dinamai") tidak dilabel + dedupe nama identik. Urutan panel dashboard: shift → misi → kronik → latihan → wilayah → peta → angka → inventaris → konvoi → kredit → iklan → share → komunitas. Thumb-zone: target sentuh ≥44px (CTA shift 52px penuh lebar). Teks menipu diperbaiki: biaya pemberontakan ibu kota 100 emas (dinamis, bukan hardcode 50), placeholder valas 150.000 (di bawah batas 183.000), "Kontrak" → "Riwayat Dagang" (route + API tidak berubah), ikon Negara 🌍 / Kontak 📞 dibedakan dari Parlemen 🏛 / Pesan ✉️, Buku: perang "10–50 energi + 1 senjata".
- **Kunci brute-force login v5.7.16 (28 Nov 2026, Lane 14 — Keamanan &
  Anti-Cheat; audit celah):** `POST /api/auth/login` sebelumnya HANYA
  dilindungi batas in-memory 30/menit/IP di `src/app.js` — di serverless
  (Vercel) batas itu per instance, jadi penyerang yang menyebar request
  ke banyak instance + memutar IP bisa menebak password satu akun tanpa
  batas. Kini: 10 kegagalan login / 15 menit PER AKUN (email, lowercase)
  → 429 "Terlalu banyak percobaan login yang gagal. Coba lagi dalam
  15 menit." — dicek SEBELUM verifikasi password, jadi password benar pun
  ditolak selama jendela kunci berjalan; login sukses mereset hitungan.
  Hitungan memakai tabel `rate_limits` yang sudah ada (DB-backed, tanpa
  migrasi skema) lewat helper baru `getRateLimitCount` (peek tanpa
  menambah) + `resetRateLimit` di `src/rate-limit.js`; `checkRateLimit`
  yang sudah ada dipakai untuk menambah hitungan gagal (fail-open bila DB
  error, hasil tetap 400). Email tak dikenal TIDAK dihitung (tidak ada akun
  yang dilindungi; tidak mengisi tabel dengan kunci sampah). Ambang 10/15
  menit mengikuti OWASP Authentication Cheat Sheet ("count failures
  against the account, not the source IP") + NCSC 5–10 percobaan;
  langit-langit NIST SP 800-63B-4 adalah 100. Batas in-memory per IP tetap
  jadi lapis kedua (anti-spraying: satu password ke banyak akun).
  Trade-off yang diterima: akun banned yang terkunci ikut tertunda 15 menit
  sebelum bisa mengajukan banding (banding tidak hilang, hanya tertunda);
  pemulihan normal lewat alur Lupa Password (v5.5.0). Dicek e2e [46]
  (10×400 → ke-11 429; password benar saat terkunci 429; akun lain tetap
  login; 3 gagal → sukses → 9 gagal tetap 400 → ke-11 429).
  **DICABUT v5.7.17 (28 Nov 2026, hotfix darurat — regresi live 23:12 WIB,
  perintah bos: "tolong yang brute force hapus" + "gausah dipasang ulang",
  TIDAK BOLEH dipasang ulang selamanya):** kunci membuat SEMUA pemain kena
  log out (gerbang login + restart deploy: pemain yang reload mendarat di
  layar login lalu tidak bisa masuk lagi). Pencabutan bedah: handler login
  kembali seperti sebelum v5.7.4 (`src/api-core.js`), helper
  `getRateLimitCount`/`resetRateLimit` dihapus dari `src/rate-limit.js`,
  seksi e2e [46] diganti cek anti-kunci (12 gagal → tetap 400, password
  benar tetap 200); `runDataFixups` di `src/db.js` membersihkan sisa baris
  `login-fail:<email>` di `rate_limits` tiap boot (idempotent, fail-open).
  Batas in-memory 30/menit/IP di `src/app.js` TETAP (lapis lama, bukan
  kunci per akun — bukan yang dicabut).
- **Pesan error login generik + meter kekuatan kata sandi (v8.0.0, 5 Des
  2026, Lane 14 — Keamanan; poles berkelanjutan, antrean kosong;
  implementasi ulang pekerjaan Lane 14 v5.7.19 yang hilang saat reset 15
  lane ke master v8.0.0):** (1) Anti-enumerasi akun (OWASP
  Authentication Cheat Sheet — pola yang sama sudah dipakai alur Lupa
  Password v5.5.0): `POST /api/auth/login` mengembalikan pesan yang SAMA
  — 'Email atau kata sandi salah.' — baik untuk email tak dikenal maupun
  password salah (dulu 'Email belum terdaftar.' vs 'Password salah.'),
  supaya penyerang tidak bisa menebak email mana yang punya akun dari
  pesan error. Status tetap 400; urutan cek tidak berubah (password dicek
  dulu sebelum status banned). BUKAN kunci login — tidak ada pembatasan
  baru, tidak menyentuh token_version/rate limit (kunci per akun v5.7.16
  tetap DICABUT selamanya, perintah bos). (2) Meter kekuatan kata sandi
  (NIST SP 800-63B): form daftar + buat password baru menampilkan bilah +
  label Lemah/Sedang/Baik/Kuat + saran perbaikan saat mengetik — skor dari
  panjang (≥8/12/16) + bonus ragam ≥3 dari 4 kelas, kata sandi umum
  (daftar lokal 12 entri) selalu Lemah; MURNI saran tampilan, TIDAK
  memblokir submit (aturan server tetap ≥6 karakter). Modul baru
  `public/js/password-meter.js` (dimuat sebelum `app.min.js` — `app.js`
  dijaga di bawah ambang 10.445 baris, kini 10.419; aset lokal ber-`?v=`
  jadi 16) + `.pw-meter` di `style.css` + div meter di form daftar
  (`index.html`) dan route `#/reset-password` (`app.js`). Tanpa migrasi
  skema (tetap 75). Dicek `test/password-strength-dom.js` (baru, 26 cek,
  port 3504) + `hero-tanpa-latar-dom` 20/20 + `image-tools-dom` 35/35 +
  `remember-login-dom` 21/21 + `password-reset-dom` 23/23 +
  `bot-defense-2-dom` 51/51 + `pg-test` 59/59.
- **Kata sandi umum ditolak server v8.0.58 (6 Des 2026, Lane 14 — Keamanan; poles berkelanjutan, antrean kosong):** meter kekuatan kata sandi (v8.0.21) selama ini MURNI saran tampilan — server tetap menerima kata sandi apa pun yang ≥ 6 karakter, jadi pemanggilan API langsung bisa mendaftar/ganti/reset dengan 'password123'. Kini daftar 12 kata sandi umum yang sama ditegakkan server (`src/common-passwords.js`, identik dengan daftar meter — bila menambah entri, ubah keduanya) di ketiga jalur yang mengatur kata sandi: `POST /api/auth/register`, `POST /api/auth/change-password`, `POST /api/auth/reset-password` — ketiganya menolak 400 'Kata sandi ini terlalu umum — pilih yang lain.' (pencocokan persis case-insensitive; 'rahasia123' tetap lolos, bukan entri persis). Meter tetap tidak memblokir submit (penolakan datang dari server, pesannya tampil di form daftar). Komentar basi di `password-meter.js` + `app.js` diperbarui; `test/password-strength-dom.js` (4) kini mendaftar dengan 'aaaaaa' (Lemah tapi bukan umum) + cek baru (4b) daftar 'abc123' ditolak lewat UI. Tanpa ubah batas/aturan lain, tanpa migrasi skema (tetap 75). Dicek `test/common-passwords.js` (baru, 23 cek, port 3514: daftar umum + varian huruf besar ditolak, kontrol mirip-tapi-bukan + kuat lolos, ganti + reset ke umum ditolak dengan flag tetap, ganti/reset kuat berhasil + login baru jalan) + `password-strength-dom` 29/29 + `password-reset-dom` 23/23 + `account-change-dom` 32/32 + `login-timing-dom` 13/13 + `auth-rate-limit-dom` 12/12 + `remember-login-dom` 21/21 + `bot-defense-2-dom` 51/51 + `pg-test` 61/61 + `e2e` 2978/0 — total 3243 cek, 0 gagal (pg-verify tidak jalan lokal, Postgres tidak ada di VM — dicover GitHub Actions).
- **Perayaan Naik Level v6.0.9 (29 Nov 2026, Lane 13 — Visual & Animasi,
  Emilia Novak; poles berkelanjutan, antrean kosong):** saat level warga
  NAIK (terdeteksi di `renderHUD`, pola yang sama seperti `lastGold` —
  render pertama hanya mencatat, tidak merayakan), overlay layar penuh
  `#levelup-overlay` muncul: kartu pop-in + angka `LEVEL X` besar
  berdenyut emas + 24 potong konfeti CSS jatuh dari atas layar
  (warna/bentuk/durasi/jeda diatur siklus nth-child ala
  purecss.com/examples/confetti — tanpa JS acak, tanpa canvas, tanpa
  library; pola overlay + konfeti ala LevelUpModal Aether RPG —
  deepwiki.com/thanmaydr/aether-rpg/5.3-animations-and-visual-feedback).
  Overlay menutup sendiri ~3 detik atau saat diketuk / tombol Lanjutkan;
  perayaan kedua saat overlay masih terbuka hanya memperbarui angka +
  mengulang timer (tidak menumpuk). Tidak dirayakan saat tab tersembunyi
  atau akun dibanned. `prefers-reduced-motion`: kartu tetap tampil,
  tanpa konfeti dan tanpa animasi pop (JS juga tidak membuat potongan).
  Murni visual: tanpa ubah XP/level/emas, tanpa API baru, tanpa migrasi
  skema (tetap 38). BUKAN animasi emas — animasi perolehan emas v5.7.5
  Lane 13 dibatalkan parent 29 Nov 2026 karena duplikat animasi emas
  Lane 2 yang sudah live sejak v5.7.14. Dicek `test/levelup-dom.js`
  (baru, 30 cek: naik level sungguhan XP 70 + klaim +40 XP → level 2,
  24 konfeti, tutup-saat-diketuk, anti-tumpuk, auto-tutup ~3 dtk,
  tanpa overlay saat level tetap, reduced-motion 0 konfeti) +
  `gold-delta-dom` 29/29 + `motion-dom` 26/26.
- **Kilau Tombol Emas v6.0.13 (29 Nov 2026, Lane 13 — Visual & Animasi,
  Emilia Novak; poles berkelanjutan, antrean kosong):** tombol emas
  (`.btn-gold`) kini berkilau — pita cahaya putih miring menyapu tombol
  tiap ~3,5 detik (pola shine sweep: Shopify community
  community.shopify.com/t/how-to-add-shine-animation-to-every-button/282797
  + Effect.Labs "Shine Sweep"
  effect-labs.com/en/effects/buttons/shine-sweep.html). Pita di
  `::after` (gradasi 105deg transparan–putih 28%–transparan, lebar
  45%, skewX -20deg), digerakkan pakai `transform: translateX`
  (lapisan GPU, bukan `left`) — sapuan 0%→25% lalu istirahat sampai
  100% supaya kilau terasa sesekali, bukan berkedip terus. `.btn-gold`
  diposisikan relatif + `overflow: hidden` supaya pita terpotong rapi;
  `pointer-events: none` supaya klik tidak terhalang. Tombol nonaktif
  tidak berkilau; `prefers-reduced-motion` mematikan kilau. Murni
  visual (CSS saja, tanpa JS): warna, teks, dan perilaku tombol tidak
  berubah; umpan balik tekan (scale .96) + bayangan hover tetap ada.
  Tanpa migrasi skema (tetap 39). Dicek `test/gold-shine-dom.js`
  (baru, 21 cek) + `motion-dom` 26/26 + `backgrounds-dom` 53/53 +
  `levelup-dom` 30/30 + `gold-delta-dom` 29/29 + `modal-dom` 156/156.
- **Pesan Chat Meluncur Masuk v6.0.16 (29 Nov 2026, Lane 13 — Visual &
  Animasi, Emilia Novak; poles berkelanjutan, antrean kosong):** pesan
  chat baru yang tiba lewat polling (termasuk pesan sendiri yang baru
  dikirim) meluncur masuk — naik 10px + fade-in 0,25 dtk (`renderChatRoom`
  menempel kelas `.msg-new` hanya bila bukan muat awal; keyframes
  `msgIn`, hanya `transform` + `opacity` supaya daftar chat tidak
  bergeser tiap frame). Muat awal TIDAK dianimasikan (pola
  `AnimatePresence initial={false}` — membuka percakapan berisi 30+
  pesan tidak menganimasikan semuanya sekaligus). Pesan lanjutan
  (`.msg-continued`, pengirim sama < 60 dtk) tetap beranimasi.
  `prefers-reduced-motion` mematikan animasi. Murni visual (CSS + 1
  baris kelas di `renderChatRoom`): isi, urutan, auto-scroll, tombol
  "pesan baru", dan aturan chat tidak berubah. Tanpa migrasi skema
  (tetap 40). Referensi: nexus-ui.com/blog/react-chat-ui-animations
  + deepwiki.com/machaojin1917939763/Dify-WebUI/7.4-animation-system
  (`.message.new` + `slideIn` 0.3s ease-out). Dicek
  `test/chat-anim-dom.js` (baru, 24 cek: muat awal 0 `.msg-new`,
  polling tepat 2 `.msg-new`, lanjutan tetap beranimasi, pesan sendiri
  ikut meluncur) + `chat-dom` 100/100 + `motion-dom` 26/26 +
  `gold-shine-dom` 21/21 — total lokal 171 cek, 0 gagal.
- **Penanda Tab Bawah Meluncur v6.0.18 (29 Nov 2026, Lane 13 — Visual &
  Animasi, Emilia Novak; poles berkelanjutan, antrean kosong):** tab aktif
  di bar bawah HP (lebar < 900px) kini punya pil emas kecil di atasnya
  (`.bottom-nav-item::before`, 26×3px, gradasi emas, `pointer-events:
  none`): pil mengembang dari tengah (`scaleX` 0→1, `var(--motion-card)`
  + `var(--motion-ease-out)`) saat kelas `.active` berpindah tab, dan
  ikon tab aktif terangkat 2px (`translateY(-2px)`, pola icon lift).
  Pil per-item (tanpa JS ukur posisi) supaya tetap benar saat lebar
  layar berubah / rotasi HP; hanya `transform` + `opacity` (GPU).
  Tombol Menu tidak pernah `.active` jadi tidak pernah berpil.
  `prefers-reduced-motion`: transisi pil + ikon dimatikan (pil tetap
  tampil instan). Murni visual (CSS saja, tanpa JS): route, urutan tab,
  dan navigasi tidak berubah. Tanpa migrasi skema (tetap 40). Referensi:
  logicalpython.com/magic-navigation (Magic Navigation — ikon terangkat
  + indikator meluncur) + motion.vibeboxph.com/app-ui/navigation/
  mobile-tab-bar (pil aksen meluncur antar tab, 280 ms ease). Dicek
  `test/bottom-nav-indicator-dom.js` (baru, 23 cek: aturan pil + ikon,
  reduced-motion, klik tab memindah `.active`, tepat satu tab aktif,
  Menu tidak pernah aktif) + `bottom-nav-dom` 30/30 + `motion-dom`
  26/26 + `gold-shine-dom` 21/21 + `chat-anim-dom` 24/24 — total lokal
  124 cek, 0 gagal.
- **Dilema Harian v6.0.6 (29 Nov 2026, Squad E — ala NationStates):**
  pool statis 14 isu (`DAILY_ISSUES` di `src/game.js`, `issueForDay(day)`
  = rotasi deterministik `(hari-1) % 14`); 1 isu per hari dunia, 2–3
  pilihan; `GET /api/issues/today` + `POST /api/issues/pick`
  (`src/api-issues.js`): sekali pilih per warga per hari
  (UNIQUE(citizen_id, day) di tabel baru `issue_picks`); hadiah emas
  0–15 + XP 10–30 (naik level cermin `addXp`, termasuk kronik `level5` +
  notifikasi — payout referral Level 3 tetap cair di `addXp` berikutnya)
  dan efek kecil ke kas negara (±5–25 emas, hanya bila bernegara,
  dibatasi lantai 0, tercatat di `treasury_tx` kind `issue`). Angka efek
  TIDAK dikirim ke klien (hanya label + deskripsi pilihan). Panel
  🗳️ DILEMA HARIAN di dashboard (`public/js/app.js`, pola `fillMissions`).
  Migrasi: `migrateIssuePicks` idempotent (`CREATE TABLE IF NOT EXISTS`,
  tanpa menulis `db_meta`) — skema 37 → 38; tabel HANYA dibuat di migrasi,
  bukan di `schema()` (CREATE kedua menabrak batasan pg-mem #3). Dicek e2e [46] + `test/issues-dom.js` (baru).
- **Premium Emas + Bebas Iklan v6.0.10 (29 Nov 2026, perintah bos 03:47 WIB
  — prioritas):** (1) Bebas iklan: Premium sisa LEBIH DARI 7 hari
  (`premium_until - now > 7×DAY_MS`, tegas) → `adsFree` — tag Monetag
  TIDAK dimuat (`maybeLoadMonetag` di `public/js/app.js`: dimuat sekali
  setelah `/api/me`, dilewati bila `ME.adsFree`; pengunjung anonim
  dimuat; penjaga localhost LAMA dihapus 29 Nov 2026 — tag kini hidup di
  iframe dan server mode tes menyajikan stub tanpa tag, jadi jsdom aman),
  `#/ads` tampil state "💎 KAMU BEBAS IKLAN",
  dan server menolak keempat `POST /api/ads/*` dengan 403
  (`adsFreeFor`/`rejectAdsFree` di `src/api-core.js` — penolakan server
  yang mengikat, klien bisa dipalsukan). `/api/me` mengirim `adsFree` +
  `premiumDaysLeft` (floor). Tag Monetag TIDAK lagi statis di
  `public/index.html` — sejak 29 Nov 2026 (perintah pemilik "hapus
  iklan selain di banner") HANYA In-Page Push 12375708 yang tersisa
  (dimuat hanya saat #/ads dibuka, dicabut saat pindah halaman);
  Push 12375573, Onclick 12375605, MultiTag 317348 DIHAPUS; meta
  verifikasi tetap statis di `<head>`. Sejak koreksi pemilik 29 Nov
  2026 12:24 WIB ("oi iklan jangan dihapus, hapus cuma dibagian selain
  menu iklan") tag hidup di dalam iframe same-origin
  `public/ads-frame.html` (anti-bocor — iframe mati saat pindah route,
  konteks JS tag mati total). Strip Monetag di `src/app.js`
  (mode tes) dipertahankan sebagai lapis kedua. (2) Beli Premium pakai
  emas: `POST /api/shop/premium-gold { days }` — FLAT 100 emas/hari
  (`PREMIUM_GOLD_PER_DAY`), min 1 hari, cap total 365 hari
  (`PREMIUM_MAX_TOTAL_DAYS`), potong emas + perpanjang
  (`max(now, premium_until) + days`) + catat penjualan dalam SATU
  transaksi (UPDATE bersyarat `gold >= cost` + cek `changes` — dua
  request paralel tidak bisa menghabiskan emas yang sama). UI: kartu
  "🪙 BELI PREMIUM PAKAI EMAS" di `#/shop` (input hari + total hidup +
  `confirm()` + toast + `refreshMe()`). (3) Statistik admin: tabel baru
  `premium_sales` (`user_id`, `days`, `gold_paid`, kind
  `'gold'|'manual'`, `created_at` + indeks `created_at`; migrasi
  `migratePremiumSales` idempotent, skema 38 → 39 — tabel HANYA di
  migrasi, pola `issue_picks`); `GET /api/admin/overview` mengirim
  `premiumSoldToday` / `premiumDaysSoldToday` / `premiumGoldToday`
  (batas hari UTC — `todayStr`, sama seperti statistik harian lain);
  kartu KPI ke-7 "Premium Laku Hari Ini" di panel RINGKASAN
  (`data-kpi="premium-sold"`). Pembelian emas dicatat kind `'gold'`;
  grant manual `POST /api/admin/premium` kind PEMBELIAN dicatat kind
  `'manual'` (1 bulan = 30 hari, `gold_paid` 0); grant HADIAH TIDAK
  dicatat. Dicek e2e [53] + `test/premium-gold-dom.js` (baru) +
  pg-verify [39] + pg-test. Catatan: `grantKind()` default server =
  `'hadiah'` — PEMBELIAN harus dikirim eksplisit dari panel admin.
  **Klaim hadiah iklan Premium v6.0.21 (29 Nov 2026, perintah bos
  08:17 + 08:20 WIB "dua-duanya"):** pemain bebas iklan (Premium sisa
  > 7 hari) bisa KLAIM hadiah iklan TANPA menonton — video +30 emas
  DAN banner +15 emas, masing-masing maks 5×/hari kalender UTC + jeda
  1 jam antar klaim sejenis (`PREMIUM_CLAIM_DAILY_CAP` /
  `PREMIUM_CLAIM_COOLDOWN_MS`, `src/game.js`). Server menegakkan
  batas: `POST /api/ads/premium-claim { kind: 'video'|'banner' }`
  (403 bila bukan adsFree, 400 bila kind tidak valid, 429 bila cap
  harian tercapai / masih jeda) — grant atomik dalam transaksi dengan
  kunci baris warga (`forUpdate`, pola klaim harian) supaya dua klaim
  paralel tidak sama-sama lolos batas; jejak audit memakai tabel
  `ad_rewards` yang sama dengan kind `'premium-video'` /
  `'premium-banner'` (tanpa migrasi skema — kind TEXT tanpa CHECK,
  skema tetap 41). `/api/me` mengirim `premiumClaim` (hanya bila
  adsFree): per jenis `{ usedToday, remaining, nextAvailableAt }`.
  Klien: dua tombol klaim di state "💎 KAMU BEBAS IKLAN" halaman
  `#/ads` (`claimPremiumAd`, `#btn-claim-premium-video/banner`) +
  penghitung `x/5` + hitung mundur jeda (interval 30 dtk,
  dibersihkan `route()` saat pindah halaman); keempat endpoint
  `/api/ads/*` lama TETAP menolak adsFree. Dicek e2e [56] +
  `test/premium-claim-dom.js` (baru) + ads-dom + premium-gold-dom.
- **Anti Macet + Error State v6.0.11 (29 Nov 2026, agen merge v5711 — branch
  lama sejak v5.7.5, merge tertunda 155 commit):** (1) `api()` di
  `public/js/app.js` — timeout 10 detik via AbortController + retry otomatis
  2x (backoff 1 dtk → 3 dtk) untuk GET; POST TIDAK di-retry otomatis
  kecuali `opts.retry === true` (bahaya double-submit); 4xx tidak di-retry;
  5xx/429/408 + timeout + putus jaringan di-retry; fallback lintas-realm
  (fetch yang menolak sinyal AbortController diulang tanpa sinyal). (2)
  Error state di `route().catch`: skeleton dimatikan
  (`clearTimeout(skelTimer)`) lalu tampil "⚠️ Gagal memuat halaman" +
  tombol "🔄 COBA LAGI" (memuat ulang data via `route()`, tanpa reload
  halaman penuh supaya sesi/state tetap) + "Muat Ulang Halaman" sebagai
  jalan keluar kedua. (3) `/api/world` di `src/api-core.js`: 15 query
  sekuensial → `Promise.all` paralel + 3 indeks baru di `schema()`
  (`idx_market_tx_created`, `idx_wars_created`, `idx_elections_created`) —
  tanpa bump skema (tetap 39). (4) Perangkap cross-realm jsdom diperbaiki.
  Tanpa migrasi skema. Dicek `test/loading-retry-dom.js` (baru, 24 cek) +
  `test/gold-delta-dom.js` (polling tunggu server siap). Catatan merge:
  perbaikan Festival e2e [44] di branch ini duplikat fix master b52f422
  (bandingkan XP TOTAL) — diambil versi master; 29 file konflik (24 tes
  hanya beda string versi — ambil sisi master; `package.json`: gabungan
  script `test:loading-retry` + `test:health`; `src/api-core.js`: ambil
  worldCache master (event + endsDay/next); `public/js/app.js`: isi branch
  COBA LAGI + `clearTimeout(skelTimer)` master).
- **Teman & Sosial v6.0.3 (29 Nov 2026, Squad C):** tabel baru
  `friendships` (migrasi `migrateV6Friends` — pasangan terurut a<b +
  UNIQUE, `requested_by`, status `pending`/`accepted`; tolak/batal/hapus
  = DELETE baris; migrasi skema 35 -> 36). Endpoint baru di `src/api-social.js`:
  `GET /api/friends` (teman + incoming + outgoing; tiap item membawa
  `online`/`last_seen_label` dari `onlineStatus(last_seen_at)` yang sama
  dengan heartbeat `/api/me`), `POST /api/friends/request|accept|
  decline|cancel|remove` (mutual — hanya yang diminta bisa terima/tolak;
  permintaan ke yang diblokir dua arah ditolak; notifikasi SOSIAL ke
  penerima saat diminta + ke pengirim saat diterima). UI: panel 👥 TEMAN
  di profil sendiri (daftar + online + tombol 💬 DM ke
  `#/messages/<id>` + tambah lewat nama) + tombol aksi di profil warga
  lain (Tambah / Terima / Tolak / Batalkan / Hapus Teman). Dicek e2e [51]
  + friends-dom 19/19 + pg-test (tabel `friendships` ada).
- **Usulan parlemen hanya MP + pemilu parlemen pertama dibuka sekarang
  (v5.7.4, 28 Nov 2026, perintah pemilik 20:01 WIB — PRIORITAS).**
  `POST /api/parliament/law`, `/war-motion`, `/name` kini menolak 403 bila
  pengusul bukan anggota parlemen (`isMpCitizen`: partai pengusul punya
  kursi di negara asal warga lewat `party_seats`); voting SUDAH MP-only
  sebelumnya, pemakzulan SUDAH MP-only. **Anggaran
  (`POST /api/country/budget`) ikut dibatasi MP** — Menteri Ekonomi yang
  bukan MP tidak bisa mengusulkan (presiden bisa mengangkat MP jadi Menteri
  Ekonomi); aliansi tetap presiden-saja (tidak divoting parlemen, tidak
  diubah); deklarasi perang LANGSUNG oleh Kemenhan TETAP (desain eksplisit
  v5.7.0 — hanya pengusulan mosi yang dibatasi). **Konsekuensi: sampai
  pemilu parlemen pertama selesai + kursi dialokasikan, TIDAK ADA yang bisa
  mengusulkan** (masa kosong) — pemilu pertama dipercepat untuk
  mempersingkatnya. **Pemilu parlemen pertama:** `opens_at =
  max(parOpensAt, now)` — di `POST /api/countries` (dulu `now + 3 hari`) +
  di `ensureElections` (dulu `max(parOpensAt, now + 30 hari)`); siklus 30
  hari HANYA untuk pemilu berikutnya (ada pemilu parlemen tertutup
  sebelumnya). Petisi ≥5 pendukung/wilayah TETAP berlaku (gate pembukaan di
  processDueElections, bukan penjadwalan). Pemilu presiden tetap +7 hari (by design,
  JANGAN diubah). **Migrasi skema 32→33**
  `migrateV5710ParliamentFirstElection` (penanda
  `parliament_first_election_now_2026_11_28`, idempotent): memajukan pemilu
  parlemen `scheduled` yang `opens_at`-nya masih di masa depan ke
  `max(parOpensAt, now)` (closes = opens + 3 hari) HANYA untuk negara yang
  belum pernah punya pemilu parlemen tertutup; negara yang sudah tertutup
  dilewati. Migrasi sengaja TANPA subquery berkorelasi (2 query sederhana +
  saring di JS) karena pg-mem di test/pg-test.js tidak bisa menyelesaikan
  referensi `elections.country_id` dari subquery (crash ColumnNotFound —
  di Postgres/SQLite asli query itu jalan). Efek live: pemilu parlemen "Belum Dinamai" (Kepri) pindah dari
  02 Des 2026 ke ~saat deploy, lalu dibuka tick berikutnya begitu petisinya
  5/5 (saat deploy masih 0/5). **Tampilan jadwal:** `GET /api/country` +
  `GET /api/parliament` kini mengembalikan `nextElection` (pemilu
  scheduled/open terdekat negara pemanggil); halaman Negara menampilkan
  baris "Pemilu Berikutnya" (mis. "Parlemen — 29 Nov 2026") + tautan ke
  Pemilu; halaman Parlemen menampilkan tanggal di kartu "Pemilu
  Berikutnya"; halaman Pemilu SUDAH menampilkan `opens_at` + panel petisi
  per wilayah (n/5) + tombol Dukung — diverifikasi, tidak diduplikasi.
  **Anomali Diktator (DICATAT, bukan bug):** halaman Pemilu bilang sistem
  Diktator "tidak punya pemilu presiden otomatis" tapi ada pemilu presiden
  SCHEDULED 05–08 Des — baris itu sah: `POST /api/countries` menjadwalkan
  pemilu presiden SEKALI saat pendirian untuk mengisi jabatan yang kosong
  (presiden belum ada), sementara teks halaman soal pemilu OTOMATIS berkala
  (`systemDef.autoPresidentElection = false`); baris TIDAK dihapus.
  **Populasi wilayah (perbaikan definisi):** `GET /api/regions`,
  `GET /api/regions/:id`, dan dashboard `myRegion` menghitung `population`
  dari `home_region_id` (kewarganegaraan), bukan `region_id` (lokasi saat
  ini) — sebelumnya peta menampilkan 42 (semua yang sedang berada di Kepri)
  sementara halaman Negara 37 (warga domisili); definisi domisili yang
  benar adalah home-based (konsisten dengan demografi detail wilayah "warga
  yang berdomisili"). **Catatan laporan browser 28 Nov 18:28 WIB:** string
  "Belum dijadwalkan" TIDAK ADA di kode — halaman Negara dulu memang tidak
  menampilkan jadwal pemilu sama sekali (bukan teks itu). Dicek e2e [45]
  (bukan-MP 403 di 4 jalur usulan; MP sukses + bayar 5 emas UU; nama
  duplikat 400; pendirian negara baru → parlemen ≈ sekarang + presiden +7
  hari; pemilu berikutnya +30 hari tepat 1; nextElection di /api/country +
  /api/parliament; populasi home-based) + pg-verify [34] (migrasi 32→33:
  pemilu pertama dimajukan, negara yang sudah tertutup dilewati, penanda +
  ringkasan JSON, idempotensi) + mp-elections-dom.js (Negara: Pemilu
  Berikutnya + tautan; Parlemen: petunjuk MP-only + kartu pemilu; Pemilu:
  panel petisi 0/5 + Dukung → 1/5).
- **"Buka Politik" v6.0.0 (29 Nov 2026, upgrade besar — parlemen 0 kursi
  membuat mosi perang/nama mustahil + menteri terkunci total):** tanpa
  migrasi skema (tetap 35). (0) UI angkat menteri di halaman Negara
  (presiden memilih warga dari dropdown → `POST /api/country/appoint`
  yang sudah ada sejak v5.7.0 tapi tak pernah dipanggil klien) — membuka
  Anggaran (Menteri Ekonomi), Mobilisasi (Pertahanan), Hari Libur (Dalam
  Negeri). (1) Nama negara langsung: presiden/pendiri boleh menetapkan
  nama SEKALI via `POST /api/country/name` selagi nama masih NULL +
  parlemen belum pernah duduk (`parliamentEverSeated`: tidak ada pemilu
  parlemen 'closed' + 0 kursi); setelah itu hanya mosi parlemen.
  (2) Perang langsung presiden: selagi 0 kursi terisi, presiden boleh
  deklarasi lewat `POST /api/wars/declare` — perang berstatus 'declared'
  dan baru AKTIF 24 jam kemudian (`activateDeclaredWars` di `maybeTick`,
  sengaja di luar tick harian supaya tidak telat sehari; durasi perang
  dihitung sejak aktif, `ends_at` = deklarasi + 24 jam + durasi);
  `checkWarTarget` menolak wilayah yang sudah punya perang
  'active'/'declared'; begitu ada MP, jalur ini 403 (Kemenhan/mosi).
  (3) Petisi pemilu parlemen PERTAMA: 1 pendukung/wilayah
  (`PARLIAMENT_PETITION_FIRST`, ambang 3→1 per perintah pemilik 29 Nov
  2026 17:52 WIB "setiap kepulauan butuh 1 aja"), siklus berikutnya tetap 5
  (`parliamentPetitionNeeded`: ada/tidaknya pemilu parlemen 'closed').
  (4) Notifikasi: petisi satu wilayah terpenuhi (`notifyCountry` saat
  hitungan tepat mencapai ambang) + pemilu parlemen dibuka (processDueElections).
  Dicek e2e [47] + parliament-bootstrap-dom.js (baru).
- **Ingat Login v5.7.17 (28 Nov 2026, perintah pemilik 23:16 WIB "simpan
  cookies, biar kalau ke log out, mereka masih nyimpen password dan email
  yang lama"):** setelah pemain ke-log out, form login tetap terisi email +
  kata sandi lama. Lapisan 1 (sudah ada): form login adalah `<form>`
  sungguhan dengan `autocomplete="email"` + `autocomplete="current-password"`
  (public/index.html) + submit sungguhan — password manager browser yang
  menyimpan + mengisi. Lapisan 2 (baru, deterministik): email + kata sandi
  terakhir yang BERHASIL login/daftar disimpan di localStorage
  (`parlementer_last_login`, JSON `{email, password}`) dan diisi ulang ke
  form login setiap kali kartu auth tampil (`prefillLoginForm()` di
  `showAuthForm()`; hanya kolom kosong yang diisi; kata sandi hanya bila
  email yang tampil sama dengan email tersimpan; email form lupa password
  ikut terisi). Logout TIDAK PERNAH menghapus simpanan ini — hanya sesi
  server yang dicabut (cookie `parlementer_token` + `token_version` naik).
  Penjaga: mengganti email ke alamat lain (event `change`) mengosongkan
  kata sandi terisi otomatis. Reset password memperbarui kata sandi
  tersimpan supaya tidak basi. ⚠️ TRADE-OFF: kata sandi tersimpan sebagai
  PLAINTEXT di localStorage — bisa dibaca skrip halaman bila suatu hari ada
  celah XSS; nilai tidak pernah dikirim ke server / dicatat di log. Bila
  pemilik memutuskan risikonya tidak sepadan, hapus penyimpanan kata sandi
  di `saveRememberedLogin()` (biarkan hanya email) — password manager tetap
  jadi lapisan 1. Tanpa migrasi skema. Dicek test/remember-login-dom.js
  (baru): autocomplete benar, pre-fill, tidak menimpa ketikan, penjaga
  ganti email, login/daftar menyimpan, logout tidak menghapus.
- **Latar ambient v5.7.15 (28 Nov 2026, poles Lane 8 — antrean kosong,
  perintah pemilik 18:12 WIB "terus poles game"):** `body` memakai 3
  lapis radial-gradient bernuansa palet game (emas rgba(217,164,65,.07),
  teal rgba(45,212,191,.05), navy rgba(38,68,120,.10)) di atas `--bg`,
  `background-size: 200% 200%` + animasi `ambient-drift` 28 dtk
  ease-in-out infinite; keyframe 0% = 100% (loop tanpa sambungan),
  50% bergeser. CSS murni, tanpa JS, tanpa ubah aturan main; alpha
  ≤ 0,10 supaya teks tetap kontras (panel solid menutupi sebagian
  besar layar). `prefers-reduced-motion: reduce` mematikan animasi
  (latar kembali datar). Referensi: motion-background skill
  (claudepluginhub.com/skills/iart-ai-motion-design-skills/motion-background).
  Dicek ambient-bg-dom (11): versi 5.7.21, CSS disajikan, 3 lapis +
  warna palet, loop mulus, alpha ≤ 0,10, reduced-motion.
- **Kompresi gzip respons v5.7.13 (28 Nov 2026, poles backend Lane 1):**
  middleware `compression` (paket npm `compression` ^1.8.2, threshold
  1 KB default) dipasang paling awal di `createApp()` (src/app.js) —
  semua respons teks > 1 KB dikompres bila klien mengirim
  `Accept-Encoding: gzip`: JSON API + HTML/CSS/JS statis. Gambar tidak
  dikompres (sudah terkompres). Terukur di tes: `public/js/app.js`
  354.064 → 97.572 byte (−72%). Tanpa `Accept-Encoding`, respons
  dikirim apa adanya; header `Vary: Accept-Encoding` disetel agar cache
  proxy tidak salah sajikan. Tidak ada perubahan aturan main, skema,
  atau harga — murni penghematan bandwidth + load lebih cepat di
  koneksi lambat. Dicek test/compression.js (9 cek: gzip JS + isi utuh
  setelah gunzip, /api/world di bawah threshold tidak dikompres,
  favicon tidak dikompres, Vary) + suite: pg-test 46/46 + e2e 1301/1301
  hijau + pg-verify 287/287 + pg-concurrency 38/38 + compression 9/9
  (28 Nov 2026, run 20:51 WIB — compression diverifikasi ulang hijau);
  total lokal 20 suite / 2404 tes, 0 gagal. Sisa 11 suite (stage6-dom,
  stage7-dom, bottom-nav-dom, ads-dom, offside-dom, topbar-dom, share-dom,
  tutorial-dom, conversion-dom, password-reset-dom, party-dom)
  diverifikasi via GitHub Actions setelah push (aturan baru 28 Nov 2026
  — full suite pindah dari VM lokal ke Actions).
- **Menu Ekonomi + grup Sosial & Politik v5.7.18 (28 Nov 2026, Lane 3 — saran Vincent PL-000038, tiket Meja Bantuan, DITERIMA bos 21:59 WIB):** label menu "Pasar" diganti "Ekonomi" — drawer (grup EKONOMI), bottom nav, judul halaman `#/market` (lokal), tombol panduan "Buka Pasar" → "Buka Ekonomi", petunjuk tutorial `market:`; route `#/market` TETAP, nama dagang "Pasar Global"/"Pasar Lokal" (tab halaman + panel) tetap, tab notifikasi "Pasar" (kategori EKONOMI) tetap. Grup drawer baru "SOSIAL" berisi Pesan (`#/messages`, DM) + Obrolan (`#/chat`), pindahan dari KOMUNITAS (tinggal Pers, Dirikan Koran, Discord); grup "POLITIK" (Partai, Parlemen, Pemilu, Organisasi) sudah ada sejak lama — hanya diverifikasi. Murni navigasi, tanpa perubahan aturan main/harga/pajak, tanpa migrasi skema. Dicek test/economy-tabs-dom.js (20 cek baru: label Ekonomi di drawer + bottom nav, tidak ada label menu "Pasar", isi grup SOSIAL/POLITIK/KOMUNITAS, klik Ekonomi → `#/market` judul "EKONOMI", `#/global` tetap "PASAR GLOBAL") + bottom-nav-dom 29/29 + market-dom 15/15 + skeleton-dom 51/51.
- **Endpoint kesehatan API v5.7.26 (28 Nov 2026, inovasi backend Lane 1):**
  GET /api/health publik tanpa login (src/api-core.js, dikecualikan dari
  penjaga banned di src/app.js seperti /api/world): menjawab
  `{ ok, version, uptimeSeconds, db }` — `db: 'ok'` bila `SELECT 1`
  berhasil, `db: 'error'` + status 503 bila database tidak merespons
  (monitor langsung tahu server tidak sehat, bukan 200 palsu). Hanya 4
  kunci — tanpa data pemain, tanpa secret, tanpa efek samping. Dipakai
  monitoring/uptime check VPS + status page tanpa harus login atau
  memuat halaman game. Pola "ping" ala API NationStates (shard `ping`)
  + endpoint status publik ala Torn; referensi riset:
  https://torn-intel.com/developers (X-API-Version + rate limit publik)
  dan https://pypi.org/project/AwesomeNations/ (shard API NationStates).
  Temuan saat riset: ETag/304 untuk /api/world SUDAH ada dari bawaan
  Express (terverifikasi live: `ETag: W/"..."` + If-None-Match → 304),
  jadi tidak dibuat ulang. Dicek test/health.js (10 cek: 200 tanpa
  login, isi + version sama dengan /api/world, hanya 4 kunci,
  idempotent, POST → 404) + didaftarkan di job misc CI
  (npm run test:health). Tanpa perubahan aturan main, skema, atau
  harga. PERHATIAN VERSI: master bergerak ke 5.7.14 (Lane 2) selama
  run ini — parent menomori ulang saat merge.
- **Kabar publik API v8.0.0 (5 Des 2026, inovasi backend Lane 1 —
  dihidupkan kembali dari v6.0.2 yang hilang saat reset 15 lane):**
  GET /api/public/announcements tanpa login (src/api-core.js,
  dikecualikan dari penjaga banned di src/app.js seperti /api/world +
  /api/health): umpan pengumuman update game ("Apa yang Baru") —
  `{ announcements: [{ id, num, title, body, created_at }], total }`,
  `?limit=` 1..50 (default 10; tak valid → 10). Nomor Update #N stabil:
  dihitung dari SELURUH tabel via `numberAnnouncements()` yang sama
  seperti /api/announcements, baru dipotong limit — `?limit=1` tetap
  mengembalikan num global. Tanpa created_by / status baca / data
  pemain, tanpa secret, tanpa efek samping; tanpa migrasi skema.
  Pola dispatch publik + world happenings API NationStates (keyless,
  tanpa akun/kunci) dan query baca-saja API Politics & War (komunitas
  membangun tracker/bot di atasnya); referensi riset:
  https://www.lodol.com/integrations/nationstates dan
  https://www.lodol.com/integrations/politics-and-war. Dicek
  test/public-announcements.js baru (port 3474, 20 cek: 200 tanpa
  login, bentuk 5 kunci, penomoran stabil, limit 1/999/abc,
  idempotent, POST → 404) + didaftarkan di job misc CI
  (npm run test:public-announcements). Tanpa perubahan aturan main,
  skema, atau harga.
- **Header Retry-After di semua respons 429 v8.0.0 (5 Des 2026, poles
  backend Lane 1 — antrean kosong):** setiap penolakan 429 kini
  membawa header `Retry-After` (detik, RFC 9110 §10.2.3) supaya klien
  tahu kapan boleh mencoba lagi tanpa menebak — penting saat badai
  reconnect pasca-deploy, supaya klien mundur teratur alih-alih
  menghantam server tiap detik. Yang dicakup (semua titik 429 di
  codebase): limiter auth in-memory di `src/app.js` (30/menit/IP —
  detik sampai hit tertua keluar dari jendela 60 dtk); limiter
  berbasis DB `dbRateLimit` di `src/rate-limit.js` (`checkRateLimit`
  kini mengembalikan `retryAfterSec` — detik sampai jendela epoch
  berikutnya; dipakai register 20/IP/24 jam, forgot-password
  10/jam/IP, ganti email/password, reset password, push); limiter
  admin/CS langsung (`src/api-admin.js`, `src/api-cs.js`, 120/jam);
  error handler pusat di `src/app.js` meneruskan `err.retryAfter`
  dari route yang melempar 429 — klaim premium (`src/api-core.js`):
  batas harian 5× → detik sampai tengah malam UTC, jeda 1 jam →
  sisa jeda dalam detik. Tanpa ubah batas/aturan (hanya header
  tambahan), tanpa migrasi skema. Dicek
  test/rate-limit-retry-after.js baru (port 3479, 19 cek: 429 auth +
  Retry-After 1..60, 429 forgot-password + 1..3600, 429 klaim
  batas-harian + 1..86400, 429 klaim jeda + 1..3600, kontrol klaim
  200 tanpa header, respons normal tanpa header) + didaftarkan di
  job misc CI (npm run test:rate-limit-retry-after). Tanpa perubahan
  aturan main, skema, atau harga.
- **Header X-Request-Id di semua respons API v8.0.46 (5 Des 2026, poles
  backend Lane 1 — antrean kosong):** setiap respons `/api/*` membawa
  header `X-Request-Id` — UUID v4 yang digenerate server, atau ID yang
  dikirim klien bila valid (token aman 1..128 karakter). ID yang sama
  tersimpan di `req.requestId`: error handler pusat di `src/app.js`
  mencetaknya di log server dan menyertakannya sebagai `requestId` di
  badan JSON error, supaya laporan pemain ("saya kena 500/429") bisa
  dilacak ke baris log yang tepat tanpa menebak waktu/IP. ID klien yang
  tidak valid (spasi, karakter kontrol, terlalu panjang) diganti UUID
  server — header tidak pernah berisi nilai mentah klien. Hanya `/api/*`:
  aset statis + halaman tidak membawa header. Tanpa ubah batas/aturan
  (hanya header + 1 kunci JSON di error), tanpa migrasi skema. Dicek
  test/request-id.js baru (port 3481, 21 cek: UUID di /api/world, ID unik
  per request, echo ID klien valid, ganti ID klien tidak valid, 404 API
  tetap berheader, halaman / tanpa header, 429 klaim premium: header +
  requestId badan = header + Retry-After utuh, kontrol klaim 200
  berheader tanpa requestId di badan) + didaftarkan di job misc CI
  (npm run test:request-id). Tanpa perubahan aturan main, skema, atau
  harga.
- **Cache-Control: no-store di semua respons API v8.0.60 (6 Des 2026,
  poles backend Lane 1 — antrean kosong):** setiap respons `/api/*`
  membawa header `Cache-Control: no-store` (di middleware `/api/` yang
  sama dengan X-Request-Id, `src/app.js`). JSON API adalah state game
  yang berubah tiap detik — tanpa header ini, browser/proxy boleh
  menerapkan heuristic caching pada GET `/api/*` (mis. `/api/world`,
  `/api/me`) dan menyajikan state basi (saldo/energi lama) dari cache.
  `no-store` memaksa tiap GET API selalu ke server. Hanya `/api/*`:
  halaman `/` tetap `public, max-age=0` dan aset statis tetap
  `stale-while-revalidate=86400`. Tanpa perubahan aturan main, skema,
  atau harga. Dicek test/api-no-store.js baru (port 3573, 17 cek:
  no-store di /api/world, /api/health, 404 API, POST login gagal;
  halaman / dan /js/app.js TIDAK no-store; regresi X-Request-Id tetap
  ada) + didaftarkan di job misc CI (npm run test:api-no-store).
- **Header X-Response-Time di semua respons API v8.0.73 (6 Des 2026,
  poles backend Lane 1 — antrean kosong):** setiap respons `/api/*`
  membawa header `X-Response-Time: <ms>ms` — waktu proses server per
  request (diukur dari middleware `/api/` masuk sampai header respons
  dikirim, lewat pembungkus `res.writeHead`, jadi ada juga di 404/429/
  500). Membantu diagnosis laporan pemain ("API lemot") tanpa menebak
  dari log: nilai header menunjukkan berapa lama server mengerjakan
  request itu, bukan waktu jaringan. Hanya `/api/*`: halaman `/` dan
  aset statis tidak membawa header. Tanpa perubahan aturan main, skema,
  atau harga. Dicek test/response-time.js baru (port 3575, 21 cek:
  header valid di /api/world, /api/health, 404 API, POST login gagal;
  halaman / dan /js/app.js TIDAK berheader; regresi X-Request-Id +
  no-store tetap ada; dua request berurutan sama-sama valid) +
  didaftarkan di job misc CI (npm run test:response-time).
- **Diagram hemicycle parlemen v5.7.11 (28 Nov 2026, Lane 5 — poles
  berkelanjutan, perintah pemilik 18:12 WIB):** halaman `#/parliament`
  tidak lagi menampilkan 60 titik dalam grid datar — kini diagram
  setengah lingkaran (hemicycle) ala parliament chart Flourish/ChartLoad:
  4 baris konsentris (8+13+17+22 = 60 kursi), tiap titik = 1 kursi,
  diwarnai PER PARTAI sesuai alokasi `party_seats` (blok berurutan,
  partai kursi terbanyak = warna pertama dari palet 8 warna yang sama
  seperti sebelumnya), kursi kosong abu-abu `#26324a`, garis mayoritas
  putus-putus emas melewati kursi ke-31, legenda "Nama — N kursi" +
  chip "Kosong — N kursi", dan animasi muncul bertahap (stagger 9 ms
  per titik, `prefers-reduced-motion` mematikan animasi). `GET
  /api/parliament` kini mengirim `partySeats: [{id, name, seats}]`
  (hanya partai berkursi, urut kursi terbanyak). Fungsi murni
  `renderHemicycle(partySeats, totalSeats, filledSeats, majority)` +
  `hemicycleRowCounts(totalSeats, radii)` di `public/js/app.js`
  (largest-remainder supaya jumlah baris selalu = total kursi);
  aman bila `partySeats`/`totalSeats` tidak ada (mock lama → palet
  bergilir seperti sebelumnya). Tanpa migrasi skema (tetap 33); tanpa
  perubahan aturan main — murni tampilan. Dicek suite DOM baru
  `test/parliament-hemicycle-dom.js` (**29/29 hijau**, 28 Nov 2026:
  hemicycle penuh 60 + warna per partai + garis mayoritas + legenda;
  parlemen belum penuh 15/45 + chip Kosong; fungsi murni: kosong semua
  + 31/29 + baris 8+13+17+22) + cek baru e2e [28c] (`partySeats`
  NUSA 40 + MUDA 20 = 60 terisi; merge ke master 28 Nov 2026
  sebagai v5.7.11).
- **Stok perusahaan + share link (v4.6.0):** `company_stock` (satu baris

- **Hak pilih Level 1 + deteksi IP voting (v5.7.20, perintah pemilik 28 Nov
  2026 21:36 WIB):** (1) Gerbang voting DIHAPUS — `canVote = true` untuk
  semua warga termasuk Level 1, tanpa syarat umur akun, untuk vote pemilu
  (presiden + parlemen) DAN dukung petisi pembuka pemilu. Nominasi calon
  presiden (hanya kepala partai) TIDAK berubah; presiden sistem
  Parlementer tetap dipilih MP saja. `ELECTION_VOTE_MIN_AGE_MS`
  dipertahankan sebagai konstanta pensiun (tidak dipakai server). Subtitle
  halaman Pemilu + baris "Hak pilih" + fallback petisi diperbarui.
  (2) **Penangkapan IP:** `req.ip` dari Express `trust proxy: 1`
  (`src/app.js:28`) — di belakang nginx, `req.ip` = IP asli pemain dari
  `X-Forwarded-For` (bukan 127.0.0.1). Tanpa ini semua pemain terlihat
  satu IP dan deteksi akan salah massal. IP disimpan per suara/dukungan
  (`election_votes.ip`, `election_petitions.ip`, NULL untuk baris lama —
  baris tanpa IP dilewati deteksi). **Migrasi skema 33→34**
  `migrateV5714VoteIp` (idempotent, dual-dialek) + tabel baru
  `vote_ip_warnings`. (3) **Aturan deteksi** (`checkVoteIpFraud`,
  `src/api-civic.js`, dipanggil SETELAH suara tercatat — suara selalu
  dihitung, deteksi tidak pernah menggagalkan vote; kegagalan deteksi
  ditelan supaya vote aman): 2+ akun BERBEDA dari 1 IP publik yang sama
  yang memberi pilihan yang SAMA (pemilu yang sama + kandidat/partai yang
  sama, atau petisi yang sama + wilayah yang sama) = sinyal voting ganda.
  IP loopback/privat/`unknown` dilewati — server tidak bisa membedakan
  pengguna di baliknya (semua klien tes lokal berbagi 127.0.0.1; di
  produksi nginx selalu meneruskan IP publik asli). **Semua warga yang
  terlibat dalam pasangan duplikat diproses** (bukan hanya yang terakhir
  memilih) supaya akun pertama tidak lolos begitu saja. Pelanggaran
  PERTAMA per warga = PERINGATAN (notifikasi dalam game + baris
  `vote_ip_warnings` status `warned` + log `admin_actions`
  `vote_fraud_warn` oleh `admin_id = 0`/SISTEM). Pelanggaran BERIKUTNYA
  (di pemilu/petisi lain) = BAN (mesin ban yang sudah ada: `users.is_banned
  = 1` + `banned_reason` "Voting ganda…", log `vote_fraud_ban`, notifikasi
  ban; banding tetap bisa lewat `POST /api/appeals` — pemain banned
  dikecualikan dari middleware penjaga banned untuk jalur banding).
  Pemain 1 akun TIDAK MUNGKIN terdeteksi (butuh 2+ akun berbeda).
  **Risiko/false-positive yang diketahui:** satu rumah/kantor/sekolah
  yang berbagi WiFi = satu IP publik — dua orang serumah yang memilih
  sama akan sama-sama kena peringatan di pemilu pertama, dan sama-sama
  kena BAN bila mengulang di pemilu berikutnya; satu-satunya jalan pulih
  adalah banding (admin meninjau). Ini sesuai perintah pemilik
  ("1 IP voting yang sama, kena peringatan, lakukan lagi, baru di ban").
  (4) **Admin:** `GET /api/admin/vote-warnings` (adminOnly, 100 terbaru)
  + halaman `#/admin/vote-warnings` ("🕵️ Deteksi IP", tab di Panel
  Admin) — daftar peringatan/ban + IP + pilihan yang diduplikasi, untuk
  ditinjau sebelum ban manual. `GET /api/admin/actions` memakai
  `LEFT JOIN users au` supaya log sistem (`admin_id = 0`) tidak hilang
  dari daftar (dulu `JOIN` biasa menyembunyikannya); client menampilkan
  `admin_name || 'SISTEM'`. Dicek e2e [46] (Level 1 vote + petisi;
  IP tersimpan dari XFF; 2 akun 1 IP vote sama → peringatan + suara tetap
  dihitung + tidak dibanned; IP berbeda → tanpa peringatan; pelanggaran
  kedua → ban + banding bisa; endpoint admin 6 baris) + pg-verify [35]
  (migrasi 33→34: kolom `ip` nullable + tabel `vote_ip_warnings` +
  status default `warned` + idempotensi) + vote-ip-dom.js (Pemilu Level 1
  di UI + panel admin Deteksi IP).
- **Customer Service v6.0.19 (28 Nov 2026, perintah pemilik 19:27 WIB):**
  menu CS mengambang di tepi kanan-tengah layar (`#btn-cs`, fixed,
  right: 0, top: 50%, z-index 45 — di bawah bottom-nav 50, drawer 60,
  overlay 55, modal 80, toast 90; panel `#cs-panel` z-index 65) + panel
  chat (daftar pesan + input + kirim, polling 5 detik saat panel terbuka,
  hormat `prefers-reduced-motion`). SATU thread per pemain (mirip DM):
  tabel `cs_threads` (id, citizen_id UNIQUE, status open/closed,
  created_at, last_message_at, player_last_read_at, agent_last_read_at) +
  `cs_messages` (id, thread_id FK, sender CHECK player/agent/admin,
  sender_id, body, created_at). Skema 40→41, migrasi
  `migrateV578CsColumns` (kolom `users.is_cs_agent` +
  `citizens.last_cs_at`, pola addCol idempotent).
  **Peran agen CS (untuk Muse Angelica):** flag `users.is_cs_agent`
  (INTEGER DEFAULT 0; aktifkan per akun: `UPDATE users SET is_cs_agent=1
  WHERE email='...'` — TANPA password/kredensial di repo); akun agen CS
  HANYA bisa baca + balas CS (`GET/POST /api/admin/cs*`, sender tercatat
  'agent') — TIDAK bisa daftar pemain, gold, atau endpoint admin lain
  (403, diuji e2e [55] + cs-dom); admin penuh bisa semuanya + sender
  tercatat 'admin'. **Tutup/Buka thread HANYA admin** (403 untuk agen CS).
  **Penanda baca:** `player_last_read_at` (ditandai saat pemain membuka
  thread; dot `#badge-cs` = jumlah pesan agent/admin yang lebih baru, cap
  +99) dan `agent_last_read_at` (ditandai saat staf membuka detail;
  daftar admin menampilkan hitungan pesan pemain yang belum dibaca).
  **Keputusan:** (1) TIDAK ada auto-reply bot — status jujur "Menunggu
  balasan customer service…" sampai staf membalas; (2) TIDAK ada gerbang
  kredit — CS tidak memakai `requireCredit` supaya pemain skor rendah
  tetap bisa minta bantuan; (3) cooldown pemain 5 detik (atomik, pola
  chat — kolom `citizens.last_cs_at`), staf 120/jam; pesan 1–1000 karakter;
  (4) pesan pemain ke thread yang ditutup MEMBUKA ULANG thread otomatis
  (reopened=true); balasan staf juga membuka ulang; (5) pemain hanya
  membaca thread-nya sendiri (`GET /api/cs/thread`, tanpa parameter id —
  pemain lain tidak bisa mengintip); (6) balasan staf → notifikasi pemain
  "Balasan Customer Service" + log `admin_actions` (cs_reply/cs_close/
  cs_reopen). UI pemain: tombol 💬 + badge, panel dengan gelembung
  (pemain kanan, staf kiri + label "Customer Service"/"Admin"). UI admin:
  tab "💬 Customer Service" di panel admin + baris tab inbox; daftar
  thread (nama, status, pesan terakhir + pengirim, waktu, hitungan belum
  dibaca) + filter SEMUA/TERBUKA/DITUTUP + detail (riwayat + balasan +
  Tutup/Buka thread); agen CS non-admin membuka `#/admin` diarahkan ke
  `#/admin/cs` dan hanya melihat tab CS. **Catatan untuk parent:** akun
  agen CS untuk Muse Angelica BELUM dibuat (parent yang buat setelah
  live) + instruksi membalas harus disampaikan sebagai kata-kata langsung
  pemilik di chat, BUKAN file (pelajaran 28 Nov 18:48 WIB — Muse Angelica
  menolak mengikuti file prompt). Dicek e2e [55] (alir lengkap: kirim,
  cooldown, validasi, isolasi antar pemain, 403 non-staf, balasan agen,
  unread, notifikasi, tutup/buka hanya admin, buka ulang otomatis,
  404) + pg-verify [41] (migrasi 40→41: 2 tabel, 2 kolom + default,
  UNIQUE 1 thread/warga, CHECK status/sender, idempotensi) + cs-dom
  (tombol mengambang + CSS fixed kanan-tengah, panel buka/tutup, kirim +
  status menunggu, dot belum-dibaca muncul/hilang, panel admin daftar +
  detail + balas, agen CS tidak bisa daftar pemain).

- **Keadaan Dunia live di landing pre-login (v6.0.37, 29 Nov 2026, perintah pemilik 14:01 WIB "dashboard sebelum orang login update seperti keadaan dunia PARLEMENTER sekarang"):** seksi baru `🌍 KEADAAN DUNIA` di landing pre-login (`public/index.html`, setelah hero, sebelum `.landing-stats`): ubin Hari Dunia (`#lw-day`), Warga (`#lw-population`), Negara (`#lw-countries`), Wilayah (`#lw-regions`), Online Sekarang (`#lw-online`), dan Event Dunia lebar (`#lw-event` ikon + nama, `#lw-event-effect`) + baris status (`#lw-updated`, awal "Memuat data dunia…"), gaya kaca/emas `.landing-world` mengikuti `.landing-stats`. Data dari GET `/api/world` (publik, tanpa login — sudah mengembalikan day, population, countries, regions, onlineCount, event{name, icon, effect} sejak lama); `renderLandingWorld(w)` di `public/js/app.js` diperluas mengisi ubin `lw-*` (cap "Diperbarui" diatur `refreshLandingWorld`, bukan render, supaya gagal refresh tidak menimpa cap terakhir). Refresh otomatis: `startLandingWorldRefresh()` dipanggil di `showAuth()` — refresh langsung + `setInterval` 60 detik (`LANDING_WORLD_INTERVAL_MS`, timer diekspos `window.landingWorldTimer` untuk tes) + listener `visibilitychange` (refresh bila tab kembali terlihat dan auth-view tampil); `stopLandingWorldRefresh()` dipanggil di `showApp()`. Gagal fetch: `refreshLandingWorld` menangkap — data terakhir tetap tampil dengan cap "● Data terakhir HH:MM:SS WIB — gagal memperbarui, coba lagi otomatis", atau bila belum pernah berhasil: "Data dunia tidak bisa dimuat saat ini — akan dicoba lagi otomatis." — CTA login/daftar tidak pernah disentuh. Jam via helper `wibTime(ts)` (`Intl.DateTimeFormat.formatToParts` + `hourCycle: 'h23'`, zona `Asia/Jakarta` eksplisit — `toLocaleTimeString('id-ID')` memakai titik "14.08.08", bukan "14:08:08"). Hanya agregat dunia, tanpa data pemain; tanpa migrasi skema; tanpa endpoint/route/panduan baru. Dicek landing-glass-dom 98/98 (28 cek baru) + conversion-dom 20/20 + e2e 1883/1883 (seksi [69] baru, 7 cek).

- **Overlay pemilu di dashboard (v6.0.40, 29 Nov 2026, perintah pemilik 18:42 WIB "oh iya,kalau lagi ada pemilu, overlay nya nampak ya di dashboard"):** kartu `🗳️ PEMILU ... SEDANG BERLANGSUNG` di slot `#election-overlay-slot` paling atas dashboard (`public/js/app.js`: `maybeShowElectionOverlay()`, dipanggil bersama fill dashboard lain + `Promise.allSettled`). Sumber data GET /api/elections yang sudah ada — server hanya mengembalikan pemilu negara pemain (`getMyCountry` dari home_region_id → regions.country_id; warga tanpa negara → `[]`), jadi pemilu negara lain tidak pernah tampil. Dipilih pemilu `status === 'open'` pertama urut closes_at naik (paling cepat ditutup; bila parlemen + presiden aktif bersamaan, presiden yang lebih dulu tutup akan tampil bila closes_at-nya lebih awal). Isi: jenis pemilu, nama negara (`country.name`), hitung mundur live tiap detik (`[data-election-countdown]` + `data-closes-at`, diperbarui interval 1 detik yang sudah ada — atribut terpisah, BUKAN `data-travel-countdown` yang memicu refreshMe+route saat tiba), tanggal tutup (`fmtDate`), CTA `data-goto="#/elections"` "Lihat & Pilih", tombol X (`data-election-dismiss`) yang hanya menambah id ke `dismissedElectionOverlays` (Set module-level, BUKAN localStorage) — reload/login memunculkan lagi selama pemilu masih open. Sudah memilih (`myVote`) → baris "✓ Kamu sudah memilih di pemilu ini." tetap tampil. Tanpa pemilu open / tanpa negara / fetch gagal → slot kosong, dashboard normal. Panel di alur halaman biasa (border emas `.election-overlay`, bukan modal fixed) — tidak memblokir login/dashboard. Aturan pemilu, jadwal, hak pilih, dan hasil TIDAK diubah. Tanpa migrasi skema (tetap 50), tanpa endpoint/route baru. Panduan +1 `politik-17` "Overlay pemilu di dashboard" (222 → 223); kunci i18n `dash.election.*` di kamus id + en. Dicek e2e [70] (12 cek: 2 pemilu open, paling cepat ditutup = presiden, warga tanpa negara → kosong, hook statis app.js, tutup per-sesi, kunci i18n, politik-17) + pemilu-overlay-dom 18/18 (baru, port 3512).

- **Petisi pemilu parlemen pertama: cukup 1 pendukung/wilayah (v6.0.39, 29 Nov 2026, perintah pemilik 17:52 WIB "setiap kepulauan butuh 1 aja, ubah sekarang"):** ambang pertama `PARLIAMENT_PETITION_FIRST` 3→1 (`src/game.js`); siklus berikutnya tetap 5 (`PARLIAMENT_PETITION_PER_REGION`, `parliamentPetitionNeeded` di `src/api-civic.js` — pembeda: ada/tidaknya pemilu parlemen 'closed'). Teks kartu petisi di `#/elections` (`public/js/app.js`) kini menyebut "cukup 1 — siklus berikutnya 5" saat ambang pertama berlaku; entri panduan `politik-11` diperbarui (jumlah panduan tetap 221). Tanpa migrasi skema (tetap 50), tanpa endpoint/route baru. Dicek e2e 1986/1986 (seksi [41] + [50] disesuaikan: gate 0/1 tetap tertutup, 1/1 terpenuhi, siklus ke-2 tetap needed=5) + parliament-bootstrap-dom 27/27 + mp-elections-dom 17/17 + vote-ip-dom 21/21 + guide-massive-dom 30/30.

- **Buka pemilu cepat (v6.0.41, 29 Nov 2026, perintah pemilik 19:00 WIB "Buatkan perbaikan, biar langsung buka"):** buka/tutup pemilu pindah dari `runDailyTick()` (tick harian 1×/hari UTC — pemilu yang petisinya baru terpenuhi bisa telat dibuka 24 jam; kasus nyata 29 Nov: petisi 2/1 terpenuhi 18:46 WIB tapi tick sudah jalan 07:00 WIB) ke fungsi baru `processDueElections()` di `src/tick.js`, dipanggil dari `maybeTick()` tiap request API (pola yang sama dengan `activateDeclaredWars`). Idempotent: pembukaan memakai UPDATE bersyarat `WHERE status='scheduled'` + notifikasi "Pemilu parlemen dibuka!" hanya bila `changes`; penutupan memakai klaim bersyarat `WHERE status='open'` sebelum efek samping (angkat presiden + notifikasi pemenang, tulis ulang `party_seats`). Aturan TIDAK berubah: gate petisi (`parliamentPetitionMet` — 1/wilayah pertama, 5/wilayah siklus berikut) + gate `parOpensAt` tetap; presiden tidak kena gate petisi; penentuan pemenang (suara terbanyak, seri → citizen_id terkecil) + alokasi kursi proporsional 60 kursi tetap sama. Entri panduan `politik-11` diperbarui di tempat (jumlah panduan tetap 223). Tanpa migrasi skema (tetap 50), tanpa endpoint/route baru. Dicek e2e seksi [71] baru (buka tanpa tick harian + gate petisi tetap + notifikasi tepat 1× + tutup presiden/pemenang) + mp-elections-dom + parliament-bootstrap-dom + vote-ip-dom + guide-massive-dom.
- **Bonus shift 1 energi = 0,5 barang (v6.0.42, 29 Nov 2026, perintah
  pemilik 11:33 WIB "benerin, 1 energi itu 0,5 barang, jadi 100 energi
  50 barang" — keluhan Vincent di chat global: "masa 100 energi cuma
  dapat 2 Besi mentah di perusahaan level 1"):** rumus lama bonus shift
  pemilik = 1/10 hasil harian per shift penuh (Tambang T1: 20/10 = 2
  Besi Mentah — angka keluhan itu persis). Rumus baru: bonus = 2,5×
  hasil harian (`SHIFT_BONUS_DAILY_MULT = 2.5` di game.js, dipakai
  `shiftBonusText` + `grantCompanyShiftBonus` di api-core.js) — Tambang
  T1 50 bahan per shift penuh, T2 25, T3 17,5, T4 12,5, T5 10; Pabrik
  25, Ringan 20, Berat 7,5. Skala relatif antar tingkat dipertahankan
  (hasil mentah tetap turun ÷ tingkat). Kredit pecahan persepuluh unit
  (`companies.bonus_credit`) tetap jalan — Drone 7,5/shift: shift 1
  memberi 7, shift 2 memberi 8. Yang TIDAK berubah: produksi harian
  (tick), resep input bertingkat, upah/gaji, bayaran ADMIN, biaya
  dirikan/naik-tingkat. Tanpa migrasi skema (tetap 50). Dicek e2e
  (seksi [22l] ditulis ulang: Tambang 50, Dapur 20, Pabrik 25, Berat
  7+8 akumulasi; [34] bonus 50; [59] bonus T3 25 + tick 4) +
  company-dom + guide-massive-dom.

- **Transparansi donasi (v6.0.34, 29 Nov 2026, perintah pemilik 13:45–13:46 WIB: (1) pop-up donasi tiap 3 jam, (2) menu Pendapatan Website dari Iklan, (3) leaderboard donasi + top up):** (a) pop-up donasi — modal `#donasi-modal` di `public/index.html`, `maybeShowDonationPopup()` di `public/js/app.js` dipanggil sekali per boot lewat `maybeShowAnnouncement().then(...)` di `showApp()` (setelah pengumuman selesai, supaya tidak menumpuk); tampil bila ≥3 jam sejak terakhir tampil/ditutup (`localStorage` key `parlementer_donasi_popup_last`, timestamp ms, per perangkat), tidak tampil di `#/donasi`, tidak tampil bila tutorial/pengumuman sedang terbuka; tombol "Donasi Sekarang" (tutup → `#/donasi`) dan "Nanti"/✕/klik latar (tutup saja); nonaktif di mode tes (userAgent mengandung `jsdom`). (b) Pendapatan iklan — halaman publik `#/pendapatan-iklan` (tanpa login): total + keterangan "30% dari pendapatan ini didonasikan" + jumlah 30%-nya (donated = floor(total × 30 / 100)); angka diatur manual admin di panel `#/admin/ad-revenue` (input Rupiah + Simpan, nilai saat ini + tanggal terakhir diubah) → POST `/api/admin/ad-revenue` {amount_rp} (adminOnly, logAction, integer ≥ 0); penyimpanan `db_meta` key `ad_revenue_total_rp` + `ad_revenue_updated_at` (TANPA migrasi); publik GET `/api/ad-revenue` → {total_rp, donated_rp, updated_at}; 30% adalah kebijakan pemilik yang TETAP, bukan setelan admin. (c) Leaderboard — halaman publik `#/peringkat` (tanpa login): "🏆 Leaderboard Donasi" + "💎 Leaderboard Top Up", 20 teratas tiap papan (jumlah DESC, tanggal ASC); admin kelola di panel `#/admin/leaderboards`: POST `/api/admin/leaderboard` {kind: 'donasi'|'topup', name, amount_rp, note?} + POST `/api/admin/leaderboard/:id` (ubah) + POST `/api/admin/leaderboard/:id/delete` (semua adminOnly, logAction; nama 1–50 karakter teks bebas — donasi/top-up masuk manual via QRIS/WA, admin tidak selalu tahu PL-ID; amount integer ≥ 0); tabel baru `leaderboards` (id, kind, name, amount_rp, note, created_at, updated_at) — migrasi skema 47 → 48; publik GET `/api/leaderboards` → {donasi: [...], topup: [...]}; keadaan kosong jujur "Belum ada data — admin akan mengisinya." Menu drawer (grup BANTUAN, dekat Donasi) + tautan dari `#/donasi`; route baru punya entri PAGE_BG (`pendapatan-iklan`: 'shop', `peringkat`: 'city'). Panduan: toko-14 ditambah kalimat pop-up + toko-15 (pendapatan iklan) + toko-16 (leaderboard) — total panduan 217 → 219. Dicek lokal pasca-merge 2311 cek, 0 gagal: donasi-transparansi-dom 60/60 (baru, port 3501) + e2e 1937/1937 (seksi baru [67], 33 cek) + donasi-dom 27/27 + guide-massive-dom 30/30 + backgrounds-dom 53/53 + modal-dom 156/156 + pg-test 48/48 (pg-mem). pg-verify (seksi baru [48] + kaskade 56 asersi skema → 48) tidak jalan lokal (Postgres hilang dari VM) — dicover GitHub Actions.
- **UI overhaul v7.0.0 (29 Nov 2026, perintah pemilik 16:05 WIB — Kuroi_Sitorus di #/chat: "UI kerasa game 2010an"):** rombak visual menyeluruh, big update (major bump 6.0.43 → 7.0.0), TANPA ubah aturan main/harga/data pemain dan TANPA animasi yang dihapus. (a) Glass di seluruh UI — seksi baru di akhir `public/css/style.css` (menimpa aturan dasar, spesifisitas sama): token `--glass-bg-strong`, `--glass-blur` (16px saturate 1.35), `--glass-shadow`; kartu/panel/modal bayangan kaca; HUD/nav bawah/drawer blur 18px; overlay modal blur 8px; kolom+gelembung+input chat, tab, chip, toast, panel CS, mini player, kartu statistik landing; `--radius` 12px → 16px. (b) Tombol emas glass-gold: gradasi 5 stop `#ffe9a8 → #c08a2e` + border emas + highlight dalam (inset) + kilau atas statis `::before` + sapuan `::after` .38 (goldShine 3,5 dtk + keyframes TIDAK diubah; warna teks #241a05, kontras ~8:1). (c) Ikon glass: `.hud-icon`/`.crate-btn` (blur 10px), `.nav-item .ico`, `.bn-ico` (bingkai emas saat aktif); ukuran ikon TIDAK diubah (ui-icons-dom mengunci 38/36/32px). (d) Logo P re-design: emblem serif emas-kaca di ubin navy — master `public/logo.svg` (gradasi tile/gold/gloss + halo + berlian kecil) + PNG 512/192/64 dari `render_logo.py` (PIL + DejaVuSerif-Bold, skrip disimpan di repo); favicon SVG (+ fallback PNG 64), semua `<img>` logo (landing/loading/auth/footer) pakai SVG, apple-touch-icon tetap PNG; gantikan P merah (pilihan pemilik 28 Nov). (e) Tanpa migrasi skema (tetap 50), tanpa seksi e2e baru. Tes: `test/ui-overhaul-dom.js` (baru, port 3508, 45 cek — nilai CSS efektif/aturan terakhir + logo disajikan + halaman kunci render + animasi lama utuh) + `test:ui-overhaul` di package.json; gold-shine-dom diperbarui ke nilai emas v7 (25 cek, menegaskan nilai EFEKTIF bukan aturan dasar yang sudah ditimpa); landing-glass-dom 3 asersi logo P MERAH diperbarui ke `/logo.svg` (perintah re-design eksplisit). Tes lokal 2557 cek, 0 gagal: ui-overhaul-dom 45/45 + gold-shine-dom 25/25 + landing-glass-dom 79/79 + e2e 1937/1937 + bottom-nav 30/30 + modal 156/156 + chat 100/100 + lag-fix 22/22 + backgrounds 53/53 + ui-icons 18/18 + topbar 31/31 + ambient-bg 11/11 + motion 26/26 + text-contrast 24/24. Full suite menyusul di GitHub Actions. Cek visual browser sungguhan (desktop + HP) masih owed.
- **Re-design drawer + badge level (v7.0.5) (30 Nov 2026, perintah pemilik 00:09 + 00:14 WIB — dari screenshot HP live v7.0.0: "drawer samping icon nya masih jelek, re-design" + "badge nomor 4 juga masih belum mengkilap, jelek banget icon nya"):** visual saja, TANPA ubah fungsi/label/rute/angka level-XP/aturan main. (a) Referensi (bukan karangan): book.parlamentum.org — Parlamentum Update 14 + 25 (drawer gelap + panel kaca emas, nav bawah ikon SVG); ArtStation "Mobile Game UI" 2026 (set ikon stroke tipis konsisten, emas metalik + sheen sweep); artikel best-practice drawer (copyprogramming — ikon 18-20px, footer drawer menempel di bawah, area sentuh >=44px dipertahankan). (b) Ikon drawer + nav bawah + HUD jadi SATU set inline SVG stroke 1.8px viewBox 24 (37 ikon di peta `ICONS` + `navIcon()` di `public/js/app.js`, termasuk `bell` baru untuk lonceng; `buildNav()` render `navIcon(ico)`; 7 tombol HUD di `public/index.html` SVG inline statis — jalur sama dengan peta ICONS; emoji campur-aduk dihapus: 🎬💝💰🏆☰📦💬🔔🔗⚙️🚪🛡️; ukuran SVG = glyph lama — drawer 18px, nav bawah 20px, HUD 19px — tinggi baris tidak berubah; ubin kaca `.ico`/`.bn-ico`/`.hud-icon` v7 dipertahankan). (c) Footer drawer: `.drawer` jadi flex column + `.drawer-footer` sticky bottom + margin-top auto (selalu terlihat, isi pendek maupun panjang) + blok glass-gold (border emas, bayangan) + sapuan `drawerSheen` 5 dtk + `#drawer-version` teks gradasi emas; `#drawer-credits` tetap muted. (d) Nav bawah: garis kilau emas `::before` 2px + ubin aktif berbingkai emas; PERBAIKAN BUG KECIL: aturan v7 `.bottom-nav .bn-item.active .bn-ico` salah ketik (kelas `.bn-item` tidak ada — bingkai emas aktif tidak pernah tampil) DIHAPUS, diganti aturan benar `.bottom-nav-item.active .bn-ico` + glow `drop-shadow` pada SVG aktif (drawer + nav bawah). (e) Badge level header: hexagon `::before` gradasi emas 5 stop (bukan emas datar) + isi kaca + sorot diagonal `::after` + glow `drop-shadow` + angka ber-glow; pil XP gradasi emas + border terang + sapuan `goldShine` 3.5 dtk (keyframes sama dengan `.btn-gold`); angka level + "XP/total" tidak berubah. (f) Reduced-motion: sapuan baru dimatikan (`.drawer-footer::after, .hud-shield-badge::after { animation: none; }`); animasi lama utuh. (g) Versi 7.0.0 → 7.0.5 (dinomori ulang saat merge — hukum-7 7.0.1, lag-kompresi 7.0.2, smooth-ui 7.0.3, hapus-perusahaan 7.0.4); `EXPECTED_VERSION` disapu di 67 file test/; tanpa migrasi skema (tetap 50). Tes: `test/drawer-redesign-dom.js` (baru, port 3516, 47 cek — versi + skema + nilai CSS efektif + SVG di drawer/nav bawah/HUD + badge angka/XP + footer + route tetap jalan) + `test:drawer-redesign` di package.json; 8 asersi emoji diperbarui ke SVG (ads-dom, donasi-dom, donasi-transparansi-dom 2×, topbar-dom, ui-icons-dom, music-dom, share-dom — perubahan eksplisit perintah re-design; music-dom sempat membuat CI merah 1 cek, diperbaiki setelah audit emoji NAV). Tes lokal: drawer-redesign-dom 47/47 + ui-overhaul-dom 45/45 + gold-shine-dom 25/25 + landing-glass-dom 98/98 + e2e 2030/2030 + ui-icons-dom 18/18 + topbar-dom 31/31 + ads-dom 77/77 + donasi-dom 27/27 + donasi-transparansi-dom 60/60 + bottom-nav-dom 30/30 + motion-dom 26/26 + music-dom 54/54 + share-dom 28/28 — total 2596 cek, 0 gagal. Full suite menyusul di GitHub Actions. Cek visual browser sungguhan (desktop + HP) masih owed.
- **Smooth transisi + smooth scroll (v7.0.3, 30 Nov 2026, perintah pemilik 00:13 WIB "tambahin update smooth transisi antar tab/bagian, dan scroll juga"):** VISUAL SAJA — tanpa ubah fungsi/label/rute/aturan main. (a) Transisi antar tab/bagian: `#page` memudar + naik tipis (opacity + transform saja, murah di GPU, tanpa reflow; durasi token `--motion-hover` 200ms + `--motion-ease-out`) lewat class `.page-enter` yang dipasang `route()` di `public/js/app.js` SETELAH konten render (bukan di awal — supaya skeleton tetap terlihat saat muat lama), dilepas lewat `requestAnimationFrame` (reflow paksa `offsetHeight` meng-commit keadaan 0 dulu); route pertama sesi TIDAK pakai ini (masih animasi `pageIn` anak-anaknya, guard `wasRouted` — pola v6.0.1 yang dulu mematikan pageIn tiap ganti tab karena berkedip); error state ikut transisi yang sama. (b) Smooth scrolling: `html { scroll-behavior: smooth; }` (scroll window) + `.drawer`, `.modal-card`, `.tabs`, `.chat-tabs`. `.chat-list` SENGAJA tidak smooth: auto-scroll pesan baru memakai `scrollTop` langsung dan harus tetap instan; `.cs-list` juga tidak. (c) `scrollIntoView` yang ada diseragamkan lewat helper `scrollIntoViewSmooth(el, opts)` (form dirikan perusahaan + panel edit leaderboard) — helper memeriksa `matchMedia('(prefers-reduced-motion: reduce)')` karena behavior 'smooth' eksplisit TIDAK tunduk pada CSS `scroll-behavior`. (d) `prefers-reduced-motion: reduce` mematikan semuanya: scroll-behavior jadi `auto`, transisi `#page` none, `.page-enter` netral. Tanpa migrasi skema (tetap 50), tanpa entri panduan/i18n baru. Dicek `test/smooth-ui-dom.js` (baru, port 3518, `test:smooth-ui` di package.json — CSS + hook JS + perilaku route di jsdom: class `.page-enter` muncul sesaat saat pindah tab ke-2 lalu hilang, route pertama tidak memakainya).
- **XP 2× untuk level 1–9 (v7.0.13, 29 Nov 2026, keputusan pemilik 22:25 WIB — XP lambat itu by design dan dibiarkan untuk level 10+, tapi level 1–9 harus lebih cepat):** satu titik sentral `addXp(db, c, rawXp, { reason })` di `src/game.js` menggandakan XP bila `c.level < 10` (dievaluasi dari level SAAT pemberian — pemain yang naik 9 → 10 di tengah pemberian tetap dapat 2× untuk pemberian itu; level 10+ tidak berubah sama sekali). Konstanta `LOW_LEVEL_XP_MAX_LEVEL = 9`, `LOW_LEVEL_XP_MULT = 2`. Semua sumber XP mengalir lewat `addXp` (shift kerja, latihan, pasokan harian, dilema harian, serangan perang, misi harian, kronik, pencapaian, hadiah ulang tahun negara — verifikasi grep: `xp +=`, `xp =`, `addXp(` tidak ada pemberian di luar `addXp` kecuali `xpNext`-only `addXpNoLevelUp` yang tidak menambah XP dan `rewardDaily`/`grantReward` yang sudah memakai `addXp`). Respons shift (`POST /api/jobs/shift`) ikut menumpuk: jam ganda ×2 + Festival ×1,5 + level 1–9 ×2 (penuh: 20 → 40 → 60 → 120 XP) dan mengembalikan flag `lowLevelXp` + catatan `(×2 level 1–9!)` di toast; klaim/latih/dilema tidak mengubah responsnya (tidak ada flag — angka di respons SUDAH termasuk ×2). Entri panduan `mulai-05`, `mulai-07`, `kerja-03`, `pers-08`, `harian-01`, `dunia-05` diperbarui di tempat (jumlah panduan tetap 236); teks klien: toast shift, info kerja-semua-energi, langkah tutorial pasokan. Tanpa migrasi skema (tetap 53), tanpa endpoint/route baru. Dicek e2e seksi [78] baru (klaim 80 + latih 40 → naik level; shift penuh level 2 = 2× + flag; batas 9 → 10 tetap 2× untuk pemberian itu; level 10 shift 20 + latih 20 tanpa ×2) + penyesuaian asersi lama yang menegaskan angka XP (klaim/latih/shift/T3/Festival/LV/LV47/dilema — asersi diubah karena tugas ini mengubah angka itu secara eksplisit, bukan dilonggarkan).
- **Panduan Panah Kronik (v7.0.15, 30 Nov 2026, perintah pemilik 05:35 WIB):** tombol "Selesaikan Kronikmu" (menggantikan CTA overlay "Lanjutkan Kronik") di overlay Kronik, kartu Kronik dashboard, dan halaman #/chronicle MEMULAI panduan coachmark, bukan sekadar navigasi — lihat seksi "Panduan Panah Kronik" di akhir dokumen. Tanpa migrasi skema (tetap 53), tanpa endpoint/route baru; aturan/hadiah Kronik TIDAK diubah.
- **Bahan tingkat atas = produksi lebih murah (v7.0.16, 30 Nov 2026, perintah pemilik 06:16 WIB — dari pertanyaan Vincent di chat global "Besi mentah T2 buat apa? Kan udah ada T1"): **bahan 1 tingkat DI ATAS tingkat yang dibutuhkan bisa menggantikan bahan setingkat di produksi: 1 unit T+1 = 2 unit setingkat, T+2 = 4×, T+3 = 8× (komoditas SAMA; tier di bawah TIDAK bisa menggantikan ke atas — aturan v6.0.24 tetap). Contoh: Pabrik T1 butuh 2 Besi Mentah T1 per unit → cukup 1 Besi Mentah T2 per unit. Produksi memakai stok setingkat dulu, baru tingkat atas; konsumsi unit utuh (kelebihan nilai hangus — mis. butuh 1 T1, stok hanya T2 → 1 T2 terpakai). Berlaku SEMUA jenis perusahaan & produk, di tick produksi harian (src/tick.js) DAN bonus shift + bagi hasil (consumeProductionInputs di src/api-core.js — ketiganya satu sumber kebenaran via productionInputsForProduct; keputusan builder: brief menulis "hanya tick produksi" sebagai lawan biaya dirikan/upgrade, dan bonus/bagi hasil adalah produksi juga — bila pemilik mau tick saja, cabut pemakaian di consumeProductionInputs). TIDAK berlaku untuk biaya dirikan/naik tingkat perusahaan (tetap bahan tingkat 1 + emas). Helper murni di src/game.js: TIER_SUBSTITUTION_RATE = 2, tierSubstitutionValue(tier, baseTier), substitutableValue(stocks, baseTier), planTierSubstitution(need, stocks, baseTier) → { plan: [{ tier, units, stockId }], covered }. Teks input produksi (productionInputText) + notifikasi produksi/kekurangan kini menyebut substitusi + stok per tingkat. Entri panduan ekonomi-21 (total panduan 238 → 239). Tanpa migrasi skema (tetap 53), tanpa endpoint/route baru. Dicek e2e seksi [80] baru + suite DOM test/bahan-tier-diskon-dom.js (port 3521).
- **Pemilu Wajib (v7.0.31, 30 Nov 2026, perintah pemilik 08:30 WIB "buatkan warga wajib pemilu (belum milih gabisa main) langsung arahkan ke pemilihan pemilu"):** warga yang negaranya punya pemilu OPEN yang bisa ia pilih tapi belum ia pilih TIDAK BISA main sampai memilih — lihat seksi "Pemilu Wajib" di akhir dokumen. Tanpa migrasi skema (tetap 55), tanpa ubah aturan pemilu (jadwal, syarat vote, alokasi kursi).
- **Nama studio "Civitas Interactive" (v7.0.18, 30 Nov 2026, perintah pemilik 08:41 WIB — pemilik memilih nama ini; sebelumnya game belum punya nama studio resmi):** nama studio ditambahkan di depan ketiga baris kredit yang sudah ada — hero landing (`#landing-credits`), footer landing (`.landing-footer-credits`), dan drawer (`#drawer-credits`): "Dibuat oleh Civitas Interactive — Khalid Talal Muhammad Zain Al-Ghunaim (CEO & Pengembang) & Angelica (Asisten Developer)". Kunci i18n `landing.credits` diperbarui id + en (en: "Created by Civitas Interactive — ... (CEO & Developer) & Angelica (Assistant Developer)"). Label versi tetap "Parlementer vX.Y.Z" (setVersion di `public/js/app.js`) — nama studio TIDAK diduplikasi ke baris versi karena baris kredit di sebelahnya sudah menyebut studio. "ANIMORA Studio" adalah studio game lain milik pemilik (Streamer World Simulator) — JANGAN dipakai di Parlementer. Tanpa migrasi skema (tetap 54), tanpa entri panduan baru (total panduan tetap 239), tanpa endpoint/route baru. Dicek suite DOM baru test/studio-credit-dom.js (port 3522) + landing-glass-dom + drawer-redesign-dom + i18n-dom.

- **Donasi via QRIS (v6.0.30, 29 Nov 2026, perintah pemilik 11:28 WIB "buat bagian donasi, dan berikan qris ini untuk donasi (berapapun, tidak ada batas minimum)"):** halaman baru `#/donasi` (butuh login, `ROUTES.donasi` di `public/js/app.js`, statis — tanpa endpoint baru, tanpa perubahan data pemain): gambar QRIS GoPay Merchant pemilik (`public/qris-donasi.jpg`, JPEG 1200×1700, 217.781 byte — file sumber berekstensi .png tapi isinya JPEG, disalin apa adanya tanpa ubah isi QR) ditampilkan maks 360px; merchant GOLD PARLAMENTUM, NMID ID1026623127978, kode A01; donasi berapapun tanpa batas minimum; cara: scan dengan e-wallet/m-banking apa pun lalu kirim bukti via WhatsApp admin (https://wa.me/6285220743283, pesan terisi otomatis nama + ID pemain, pola yang sama dengan Toko); halaman menegaskan donasi TIDAK memberi emas/Premium/item. Menu Donasi di drawer (grup BANTUAN, dekat Toko) + kartu `#dash-donasi` di dashboard. Entri panduan `toko-14` (total panduan 216 → 217; penghitung #/book dinamis dari `GUIDE.length`). Tanpa migrasi skema. Dicek donasi-dom 27/27 (baru, port 3493) + guide-massive-dom 30/30 + e2e 1784/1784.

- **Peta tidak lagi ketutup panel di HP (v6.0.29, 29 Nov 2026, laporan
  Vincent "map nya ketutup sama settingan nya"):** kontrol peta (kolom
  Cari, zoom + slider + Reset + Lokasi saya, panel Lapisan Peta) pindah
  dari anak `#big-map-wrap` ke wadah `.map-toolbar` (saudara wadah peta,
  di dalam `.map-stage` baru); desktop: `.map-toolbar { position:
  absolute; inset: 0 }` — tampilan World Dominion dipertahankan; HP
  (≤560px): toolbar `position: static`, kolom flex di bawah peta, input
  cari lebar penuh — peta tidak lagi tertutup (di HP peta hanya ~140px
  tingginya, ketiga overlay lama menutupi hampir seluruh permukaan).
  ID + handler tidak berubah; `.big-map-wrap` tetap `touch-action:
  none`. Tanpa migrasi skema (tetap 44). Dicek map-mobile-dom (baru,
  port 3492: struktur, CSS desktop/HP, perilaku cari/zoom/lapisan) +
  regresi map-dom + ui-fluid-dom.

- **Buku Panduan masif — 214 panduan terverifikasi (v6.0.25, 29 Nov 2026,
  perintah pemilik 09:39 WIB "tambahkan ratusan atau bahkan ribuan
  panduan"):** database `public/js/guide-data.js` (`GUIDE_DATA` 214 entri
  + `GUIDE_CATEGORIES` 16 kategori, tiap entri `{id, cat, title, body,
  route?}` + komentar sumber file:baris) dimuat via `<script>` sebelum
  `app.js`; `ROUTES.book` ditulis ulang: pencarian live (judul + isi),
  chip kategori, tombol cepat (PENDIDIKAN KOTA / PAJAK / PERANG / ROTI),
  entri `<details>` buka/tutup + tautan halaman terkait, penghitung
  "214 panduan"; panel Tutorial + Riwayat Update dipertahankan. Semua
  angka diverifikasi dari kode (harga, cooldown, cap, rumus); aturan
  yang tidak jelas di kode dilewati, bukan ditebak. Catatan merge
  (29 Nov 2026): sejak v6.0.24 LIVE, bahan mentah & barang jadi PUNYA
  tingkat 1–5 (perusahaan tingkat n → barang tingkat n); entri
  ekonomi-13 + perusahaan-02/03/04 + komentar header ditulis ulang di
  merge ini. Tanpa migrasi skema (tetap 44). Dicek e2e [60] (file tersaji,
  ≥200 entri unik, 16 kategori, entri tier, urutan tag script,
  ROUTES.book memakai GUIDE_DATA) + guide-massive-dom (pencarian, chip,
  tombol cepat, buka/tutup, entri tier).
- **Panel CS bisa di-scroll + lebih tinggi (v6.0.22, 29 Nov 2026,
  perintah pemilik PRIORITAS + koreksi: BUKAN drag):** panel
  `#cs-panel` kini `top: 12px; bottom: 12px` (tinggi pasti hampir
  penuh layar, desktop + HP) menggantikan `top: 50% +
  translateY(-50%) + max-height: min(480px, 80vh)`; `.cs-list`
  `min-height: 0` + `overscroll-behavior: contain` +
  `-webkit-overflow-scrolling: touch`. Penyebab scroll macet yang
  ditemukan (2 cacat): (1) panel tanpa tinggi pasti — daftar flex
  tidak menyusut di bawah kontennya sehingga kelebihan terpotong
  oleh `overflow: hidden` panel (bukan di-scroll di dalam daftar);
  (2) `renderCsThread()` selalu `scrollTop = scrollHeight` tiap
  render termasuk polling 5 detik — pengguna yang scroll ke atas
  ditarik paksa ke bawah (chat utama sudah memperbaiki ini dengan
  pola near-bottom; CS masih memakai pola lama). Perbaikan:
  auto-scroll hanya bila ada pesan baru DAN pengguna sudah di dekat
  bawah (`CS_NEAR_BOTTOM_PX = 80`, cermin `CHAT_NEAR_BOTTOM_PX`).
  Perintah "panel bisa di-drag" sebelumnya DIBATALKAN pemilik —
  tidak ada kode drag di branch ini. Tanpa migrasi skema (tetap 42).
  Dicek cs-panel-scroll-dom 30/30 (baru) + cs-dom 38/38.
- **Daftar yang Akan Dibenarkan v6.0.23 (29 Nov 2026, perintah pemilik
  08:47 WIB — "tambahkan menu daftar yang akan dibenarkan ... jadi
  pemain bisa liat apa saja yang lagi dibenarkan"):** halaman publik
  `#/perbaikan` (MENU grup BANTUAN + tautan dari panel CS + dari
  `#/help`) — pemain hanya MELIHAT: bug yang sedang dibenarkan dan
  fitur baru yang akan datang, dikelompokkan per status (Dikerjakan
  dulu, lalu Antrean, lalu Selesai). Tiap item menampilkan **nomor
  antrean (#N)**, **versi (vX.Y.Z; kosong = "versi menyusul")**,
  **jenis (🐞 Bug / ✨ Penambahan)**, judul, detail, lencana status,
  tanggal masuk daftar. Daftar mulai KOSONG — hanya laporan pemain
  asli dan rencana nyata yang masuk, lewat panel admin.
  **Data:** tabel `fix_queue` (id, queue_no INTEGER UNIQUE, kind CHECK
  bug/fitur, title 1–120, detail ≤1000, status CHECK
  antrean/dikerjakan/selesai, version TEXT NULL, source_thread_id NULL,
  created_at, updated_at; index (status, queue_no)); skema 42→43,
  migrasi `migrateFixQueue` (pola migratePremiumSales). **Nomor antrean:**
  ditetapkan server saat dibuat (`MAX(queue_no)+1` dalam transaksi) —
  menghapus item NON-tertinggi tidak pernah memakai ulang nomornya;
  bila yang dihapus adalah nomor tertinggi saat itu, nomor itu dipakai
  lagi oleh item berikutnya (keterbatasan rumus MAX+1 yang diresepkan
  brief; penomoran pengumuman sendiri bergeser saat dihapus). **Server:**
  `GET /api/fix-queue` (auth + citizen, urut status lalu queue_no);
  admin `GET/POST /api/admin/fix-queue`, `POST /api/admin/fix-queue/:id`
  (ubah kind/title/detail/status/version; queue_no TIDAK bisa diubah
  manual), `POST .../:id/delete` — semua via middleware `admin` +
  `logAction` (fix_queue_create/update/delete); validasi kind, title,
  detail, status, version pola `X.Y.Z` (400 bila salah), non-admin 403,
  tak dikenal 404. **Panel admin:** tab "🔧 Daftar Perbaikan" di semua
  bar tab admin + halaman `#/admin/fix-queue` (form tambah + dropdown
  status per item + edit + hapus dengan confirm). Dicek e2e [58] +
  pg-verify [43] (migrasi 42→43, UNIQUE queue_no, CHECK kind/status,
  idempotensi) + fix-queue-dom (halaman publik + tautan + form admin +
  status/edit/hapus + 403 + validasi).
- **Gelar Pemain (name tag) v6.0.26 (29 Nov 2026, perintah pemilik
  10:10 WIB — \"admin bisa memberikan gelar ke pemain (contohnya
  sultan 1 karena dia top up banyak, atau lain-lain) jadi bisa
  memberikan name tag\"):** gelar = teks yang ditetapkan ADMIN secara
  manual per pemain (BUKAN otomatis, BUKAN hadiah pembelian) — murni
  kosmetik, tanpa efek statistik/hadiah/gameplay apa pun. **Data:**
  kolom `title TEXT` (NULL = tanpa gelar) di `citizens`, skema 44→45,
  migrasi `migratePlayerTitles` (pola addCol migrateV579PushColumns:
  `ADD COLUMN IF NOT EXISTS` di PG, cek PRAGMA di SQLite; idempotent)
  + kolom yang sama di CREATE TABLE dasar. Dipilih kolom di citizens
  (bukan tabel terpisah): gelar 1:1 dengan warga, tidak ada entitas
  lain yang memakainya, dan `loadCitizen` memakai `SELECT c.*` sehingga
  `/api/me` langsung membawa `title` tanpa perubahan. **Server:**
  `POST /api/admin/title` {user_id, title} + `POST
  /api/admin/title/remove` {user_id} — middleware `admin` (adminOnly +
  rate limit) + `logAction` ('title' / 'title_remove') + notifikasi ke
  pemain; validasi server: trim, 1–30 karakter (`TITLE_MAX_LEN`),
  tolak `<`/`>` (tidak ada HTML di gelar sama sekali — defense in
  depth; render pun selalu lewat `esc()`). Non-admin 403, pemain
  tak dikenal 404, gelar kosong/terlalu panjang 400. **Alur gelar ke
  client:** `/api/profile/:username` (allowlist eksplisit + `c.title`
  di SELECT), `/api/stats` (topLevel/topOnline/inactive + `?full=level` + `c.title`),
  chat global (api-civic cols + `c.title AS title`), `/api/friends`
  (+ `c.title`), `/api/dms` + `/api/dms/:id` (+ title lawan bicara),
  `/api/admin/players` (+ `c.title`). **Render:** helper
  `titleTag(t)` (dekat `esc()` di app.js) → `<span
  class="title-tag">` + teks yang sudah di-escape (JANGAN innerHTML
  mentah); CSS `.title-tag` (pill emas kecil, di style.css). Tampil di
  samping nama di: profil (hero), leaderboard #/stats (level +
  aktif), chat global, daftar teman, daftar DM + header thread DM,
  HUD (nama pemain), panel admin. **Panel admin:** di kartu pemain,
  baris \"Gelar\" (gelar saat ini atau \"—\") + preset cepat
  (`TITLE_PRESETS`: Sultan 1, Sultan 2, Sultan 3, Pendiri, Legenda,
  Veteran) + input bebas (maxlength 30) + tombol \"Beri Gelar\" /
  \"Hapus Gelar\". **Backward compat:** pemain lama `title` NULL =
  tidak ada tag yang tampil; tidak ada data pemain yang berubah karena
  fitur ini. Dicek e2e [61] + pg-verify [45] (migrasi 44→45, kolom
  NULL default, set/hapus) + player-titles-dom (API admin + validasi
  + 403 + render tag di profil/leaderboard/chat/teman + XSS lolos
  sebagai teks biasa).
- **RS Lapangan menaikkan regen +10% v6.0.32 (29 Nov 2026, perintah pemilik
  13:26 WIB, opsi B — keluhan pemain: "pakai konvoi kok regen masih 2,
  harusnya 2,1/mnt"):** Rumah Sakit Lapangan AKTIF (konvoi `building =
  'health'`, `expires_at` > sekarang) menaikkan regen energi per-menit
  +10%: **2,2/menit**; tanpa RS tetap **2,0/menit**. Premium TIDAK
  memengaruhi laju regen (hanya batas +20 + perk lain); Sekolah/Gudang/
  Pos Militer tidak memengaruhi regen. **Invarian fraksi (paling
  penting):** pecahan 0,2/menit TIDAK dibulatkan per-baca — disimpan
  sebagai bilangan bulat mili-energi di `citizens.energy_frac_milli`
  (0–999, skema 46→47, migrasi `migrateRsRegenFrac`, idempotent, pola
  addCol seperti is_cs_agent): `applyEnergyRegen` (`util.js`) menghitung
  `total = fraksi + menit_penuh × laju_mili` (2000/2200 mili/menit,
  aritmetika bilangan bulat — tanpa float), memberi `floor(total/1000)`
  energi dan menyimpan sisanya. Hasilnya: 5× baca 1 menit dengan RS =
  total **+11 energi, bukan +10**. Time-banking menit tetap dipertahankan
  (`energy_updated_at` hanya dimajukan sebesar menit penuh). Batas energi
  TIDAK berubah (`energyCapFor`, cap +10 RS tetap); regen tidak melewati
  cap; tick harian TIDAK berubah (pulih sampai PENUH ke batas). **Teks
  yang diperbaiki (teks lama "pemulihan energi harian" TIDAK ADA efeknya
  di kode — konstanta `ENERGY_DAILY = 100` didefinisikan tapi tidak pernah
  dipakai, karena tick harian memulihkan sampai penuh, bukan +100 —
  konstanta itu DIHAPUS di v6.0.32):** deskripsi RS di `CONVOY_BUILDINGS`
  → "+10% regen energi/menit (2,2/mnt) + batas energi +10"; popover
  'REGENERASI ENERGI' di klien DINAMIS (laju aktual dari `/api/me`
  `regenPerMin` — 2,2/mnt + baris "RS Lapangan (+10%) +0,2/mnt" bila
  aktif, 2/mnt bila tidak); tutorial energi menyebut RS 2,2; panduan
  kerja-10 (RS → 2,2/menit), kerja-11 (ditulis ulang: tick harian pulih
  PENUH; RS TIDAK menambah pemulihan harian — yang ditambah RS adalah
  regen per-menit +10% dan batas +10), travel-10 (RS: +10 batas &
  +10% regen per-menit 2,2/mnt) — jumlah entri panduan tetap 216. Dicek
  e2e [64] (tanpa RS 10 mnt +20; dengan RS 10 mnt +22; fraksi 5×1 mnt
  +11; RS kedaluwarsa kembali +20; cap; tick harian penuh; bangunan lain
  tidak mengubah regen) + rs-regen-dom (popover 2,2/2,0 + /api/me
  regenPerMin) + guide-massive-dom (216 entri).
- **Perbaikan lag v6.0.33 (29 Nov 2026, perintah pemilik 14:55 WIB —
  laporan Vincent "Masa game web lebih berat" + "apalagi buka tab 'Yang
  Dibenarkan'" dan LIO "hpnya kalau panas atau lagi di cas suka lag";
  koreksi pemilik 14:58 WIB: optimalisasi MENYELURUH semua halaman,
  tapi JANGAN ubah/hapus/matikan animasi apa pun). TIDAK ADA animasi yang
  diubah.** **Diagnosa terukur (server lokal, jsdom):** /api/world
  ~27–31 ms (server cepat — bukan penyebab); /api/me 4.343 byte tiap
  30 detik; /api/chat/global muat awal 100 pesan 49.939 byte; /api/announcements
  100 item 30.189 byte; /api/fix-queue 23 item 7.605 byte; app.js 555 KB
  (154 KB gzip); 12 latar JPG 1,77 MB SEMUANYA di-preload 1,2 detik
  setelah paint pertama; DOM chat 1.731 node (#/perbaikan 721, #/book
  2.391); TTFB 1,4–1,6 detik dari VM adalah artefak proxy egress VM,
  bukan pengalaman pemain. **Akar masalah yang terbukti:** (1) badai
  bandwidth preload 1,77 MB di HP lambat — berebut dengan panggilan API
  saat boot + pindah tab; (2) tiap polling chat 5 detik memindai SELURUH
  dokumen 3× (`$$('[data-report]')` + `$$('[data-block]')` +
  `$$('[data-join-party]')`) dan mengikat ulang semua tombol pesan lama
  — O(n) per poll, makin lambat seiring daftar memanjang; (3) tiap
  polling membaca `scrollHeight` (layout paksa) walau 0 pesan baru;
  (4) DOM chat tumbuh tanpa batas selama sesi. #/perbaikan sendiri TIDAK
  punya cacat per halaman — lag-nya dijelaskan preload + teardown DOM
  chat saat pindah route. **Perbaikan (public/js/app.js, tanpa migrasi,
  tanpa ubah aturan main):** (a) `preloadPageBgs()` dikunci di koneksi
  lambat — bila `navigator.connection` melaporkan `saveData` atau
  `effectiveType` bukan 4g, hanya 3 inti yang di-preload (city + night +
  market ≈ 433 KB, hemat ~1,34 MB/−76%); bila info koneksi tidak tersedia
  (desktop/jsdom) semua 12 tetap di-preload (perilaku lama); daftar yang
  diminta dicatat di `window.__preloadedBgs`; (b) tombol lapor/blokir/
  gabung-partai diikat per-pesan BARU saat dibuat (bukan pindai ulang
  seluruh dokumen); (c) scroll + `scrollHeight` hanya disentuh bila ada
  pesan baru; (d) DOM chat dibatasi `CHAT_MAX_RENDERED = 200` — pesan
  tertua dibuang hanya bila pengguna sedang di bawah (posisi baca ke atas
  tidak diganggu); pesan tetap tersimpan di server. **Tes:** suite baru
  `test/lag-fix-dom.js` (port 3507, `npm run test:lag-fix`) 22/22 —
  preload 3g tepat 3 inti, tanpa-info-koneksi 12 penuh, polling 30→32,
  tombol lapor pesan baru + lama, cap 200 (212 masuk, API LIMIT 100 per
  polling → butuh 2 polling), #/perbaikan 3 item tampil. Regresi:
  route-flicker-dom 34/34 + chat-dom 100/100 + chat-anim-dom 24/24 +
  backgrounds-dom 53/53. **Temuan samping (di luar cakupan, untuk batch
  berikut):** `route()` ganda bersamaan (set hash + panggil `route()`
  eksplisit) membuat ROUTES.chat jalan dua kali — render pertama menempel
  ke #chat-list yang dilepas render kedua (pesan hilang dari DOM walau
  `chatSince` sudah maju); di browser nyata navigasi hanya lewat hash
  (sekali), jadi tidak terpicu — suite ini menavigasi via hash saja.
  **Opsi yang butuh keputusan pemilik (TIDAK diubah):** interval polling
  /api/me 30 detik + chat 5 detik tetap; backdrop-filter blur, Google
  Fonts (3 keluarga), skrip AdSense/gtag tetap; restart auto-pull VPS
  tetap (keputusan 28 Nov — pengukuran menunjukkan server menjawab
  27–31 ms, restart bukan penyebab dominan saat pemain lag di HP).
- **Moderator & Brand Ambassador v6.0.28 (29 Nov 2026, perintah pemilik
  12:00 WIB + tambahan anti-bot 12:07 WIB, PRIORITAS #1):** admin bisa
  mengangkat pemain menjadi Moderator dan/atau Brand Ambassador.
  **Data (skema 45→46, migrasi `migrateModeratorAmbassador`,
  idempotent, pola addCol seperti is_cs_agent):** kolom
  `users.is_moderator` + `users.is_brand_ambassador` (INTEGER DEFAULT
  0); `citizens.ambassador_rp` (INTEGER DEFAULT 0, saldo rupiah yang
  sudah didapat); tabel `mod_requests` (id, type 'ban' /
  'announcement' / 'critic_reply', moderator_id, target_user_id NULL,
  ticket_id NULL, title NULL, body TEXT, status 'pending' /
  'approved' / 'rejected', created_at, decided_by NULL, decided_at
  NULL, admin_note NULL); `ambassador_clicks` (id, citizen_id,
  ip_hash SHA-256, day 'YYYY-MM-DD', created_at, valid INTEGER
  DEFAULT 1, reason TEXT NULL); `ambassador_withdrawals` (id,
  citizen_id, amount_rp, status 'pending' / 'paid' / 'rejected',
  created_at, decided_by NULL). **Guard baru `moderatorOrAdmin`**
  (login + is_moderator=1 ATAU is_admin=1) di src/api-mod.js; semua
  route admin lama tetap `adminOnly` — moderator TIDAK bisa mengakses
  grant, hadiah massal, overview KPI, atau ubah data pemain.
  **Peran:** `POST /api/admin/roles` {user_id, role
  'moderator'/'ambassador', grant} + `GET /api/admin/roles`
  (adminOnly, logAction 'role_grant'/'role_revoke' + notifikasi ke
  pemain). `/api/me` + `/api/auth/me` membawa is_moderator +
  is_brand_ambassador (client memakai ini untuk redirect moderator).
  **Moderator — antrean persetujuan:** moderator BOLEH (a) mengusulkan
  ban, (b) mengajukan draf pengumuman, (c) mengajukan balasan kritik —
  ketiganya HANYA masuk `mod_requests` (status pending), TIDAK
  langsung jalan; (d) membalas SARAN langsung tanpa persetujuan
  (`POST /api/mod/tickets/:id/reply`, hanya bila tiket bertipe
  'Saran', else 400). Endpoint: `POST /api/mod/request` (validasi:
  ban → target bukan admin + belum dibanned, logika sama seperti
  `POST /api/admin/ban`; announcement → title+body wajib;
  critic_reply → ticket_id + reply wajib + tiket harus bertipe
  'Kritik'). Admin: `GET /api/admin/mod-requests` (pending) +
  `POST /api/admin/mod-requests/:id/decision` {approve, note?} —
  saat approve server MENGEKSEKUSI sendiri (ban via `banUserTx`
  yang sama dengan /api/admin/ban — diekstrak dari api-admin.js
  supaya satu logika; pengumuman INSERT seperti
  POST /api/admin/announcements; balasan kritik dikirim ke tiket
  sebagai balasan CS + status tiket 'dibaca') + logAction
  ('mod_request_approve'/'mod_request_reject' + aksi yang dieksekusi)
  + notifikasi ke moderator + (bila relevan) pemain target. Reject =
  tanpa efek, moderator diberitahu. **Saran vs kritik — KEPUTUSAN
  (kode memaksa):** `support_tickets.type` ternyata HANYA 'Laporan
  bug' / 'Saran' — TIDAK ada kategori 'Kritik'. Maka 'Kritik'
  DITAMBAHKAN sebagai jenis yang diterima `POST /api/support`
  (src/api-civic.js) + opsi di form Meja Bantuan; tiket lama tetap
  bertipe lama (default implisit 'Saran' tidak diperlukan karena
  kolom sudah ada). Aturan balasan: 'Saran' langsung; 'Kritik' DAN
  'Laporan bug' via antrean (konservatif — hanya 'Saran' eksplisit
  yang langsung). **UI moderator:** guard di ROUTES.admin
  (moderator non-admin → hanya #/admin/inbox +
  #/admin/announcements, route lain redirect ke inbox); tab admin
  "👥 Moderator & Ambassador" (#/admin/roles: cari pemain +
  beri/cabut peran, daftar moderator + ambassador aktif, antrean
  pending + setujui/tolak + catatan, tabel per-ambassador, penarikan
  pending + bayar/tolak); inbox moderator (`renderModInbox`: form
  "Usulkan Ban" + cari pemain, tiket saran dibalas langsung, tiket
  kritik/bug tombol "Ajukan untuk Persetujuan", daftar usulanku);
  form draf pengumuman moderator ("Ajukan Draf", bukan "Terbitkan").
  Moderator TIDAK melihat tombol grant/ban langsung.
  **Brand Ambassador — link, klik, rupiah:** memakai link berbagi
  yang SUDAH ADA (`citizens.share_code`, route /s/:code) — link
  ditampilkan di dashboard + #/share (tombol salin). Saat /s/:code
  dikunjungi DAN pemilik kode adalah ambassador aktif, kunjungan
  dicatat ke `ambassador_clicks` di transaksi yang sama dengan
  hadiah emas share; klik VALID menambah `citizens.ambassador_rp`
  sebesar tarif per-ambassador (`ambassadorClickRp`, default
  `BA_CLICK_RP = 10` — lihat "Komisi per klik per-ambassador" di
  bawah). Sistem referral emas
  (referral_pending, bonus Level 3) TIDAK berubah — klik rupiah
  terpisah dan tidak menggandakan bonus. **Anti-bot (aturan parent,
  jangan ubah tanpa lapor):** klik TIDAK VALID bila (a) user-agent
  kosong ATAU cocok pola bot/crawler/headless — `BA_BOT_UA_PATTERNS`
  (bot, crawler, spider, headless, curl, wget, python-requests,
  python-urllib, go-http-client, axios, postman, phantomjs,
  selenium; substring, case-insensitive) → alasan 'bot-ua'; (b) IP
  yang sama sudah tercatat ≥ `BA_MAX_CLICKS_PER_IP_HOUR = 10` klik
  (valid+invalid) dalam 1 jam kalender yang sama → klik ke-11 dst
  → 'rate-limit'; (c) IP yang sama klik lagi < `BA_MIN_CLICK_GAP_MS
  = 5000` ms setelah klik sebelumnya → 'terlalu-cepat'; (d) maks 1
  klik VALID per IP per hari kalender — klik valid kedua IP sama di
  hari yang sama → 'duplikat-hari-ini'. Urutan cek: bot → rate-limit
  → gap → duplikat (alasan pertama yang cocok yang menang). SEMUA
  kunjungan ambassador TETAP DICATAT (valid + invalid beserta
  alasan); hanya yang valid masuk saldo. **Penarikan:** kartu
  ambassador (#/share: total klik valid, saldo, link, riwayat
  penarikan) + tombol "Tarik Dana" → `POST /api/ambassador/withdraw`
  {amount_rp} (TANPA batas minimum; amount > saldo → 400; membuat
  baris 'pending', saldo BELUM terpotong) + mengembalikan `waUrl`
  WhatsApp admin https://wa.me/6285220743283 dengan pesan terisi
  (nama + ID pemain + jumlah) yang dibuka client. Admin di tab baru:
  `GET /api/admin/withdrawals` + `POST
  /api/admin/withdrawals/:id/decision` {approve} — bayar = potong
  saldo atomik dalam transaksi (saldo kurang → 400), tolak = saldo
  utuh; logAction + notifikasi ke ambassador. **Menu admin
  per-ambassador:** `GET /api/admin/ambassadors` (adminOnly) —
  satu baris per ambassador: nama + ID, link /s/<code>, klik valid,
  klik tidak valid, total rupiah (valid × tarif per-ambassador saat
  ini), saldo, status + jumlah penarikan terakhir, klik terakhir
  (waktu, valid/tidak, alasan) + 20 klik terakhir. **Komisi per klik
  per-ambassador (v7.0.11, skema 52 → 53, perintah pemilik 29 Nov
  2026 19:13 WIB):** kolom baru `citizens.ambassador_click_rp`
  INTEGER NULL (migrasi `migrateAmbassadorClickRp`, idempotent,
  tanpa backfill) — NULL = pakai tarif default global
  `BA_CLICK_RP = 10`; 0 = ambassador itu tidak dapat komisi.
  Helper `ambassadorClickRp(citizen)` (src/game.js) adalah
  satu-satunya sumber tarif efektif — dipakai di (a) pencatatan klik
  valid `/s/:code` (src/api-core.js), (b) `rpEarned` +
  `clickRp`/`clickRpCustom` di GET /api/admin/ambassadors, (c)
  `perClickRp` di GET /api/share (tampilan ambassador #/share).
  Endpoint admin `POST /api/admin/ambassadors/:citizenId/click-rp`
  {clickRp} (adminOnly): validasi harus bilangan bulat 0–
  `BA_CLICK_RP_MAX = 10000` (bukan integer / negatif / > 10000 →
  400); target harus warga berstatus Brand Ambassador aktif
  (bukan ambassador → 400, tidak ditemukan → 404); dicatat via
  logAction 'ambassador_click_rp'. Tarif baru berlaku untuk klik
  BERIKUTNYA (klik lama tidak dihitung ulang — `rpEarned` dihitung
  dari tarif saat ini × klik valid). UI: panel #/admin/roles,
  kartu tiap ambassador — baris "Komisi per klik" + input angka +
  tombol "Simpan Tarif" (validasi klien 0–10000, toast sukses/gagal,
  refresh panel). **TABRAKAN SKEMA YANG DIKETAHUI:** skema 50 juga
  diklaim branch chat-leaderboard + org-features — parent menomori
  ulang saat merge. Panduan sosial-15 diperbarui di tempat (jumlah
  panduan tetap 222). **Format rupiah — JEBAKAN:** saldo
  ambassador memang sudah Rupiah di database, JANGAN pakai `fmtRp`
  (itu mengalikan USD × 18.300 — Rp15 akan tampil Rp274.500);
  pakai `fmtIDR` (server, src/util.js — sudah ada) / `fmtIDR`
  (client, app.js baris 14). **Panduan #/book:** sosial-14
  (Moderator) + sosial-15 (Brand Ambassador) → total 216 entri.
  Dicek mod-ambassador-dom 91/91 (port 3496; peran + antrean ban +
  draf + saran/kritik + 11-klik rate-limit + bot/UA kosong + gap 5
  detik + duplikat + penarikan + agregat + UI jsdom) + e2e [63]
  (API + anti-bot ringkas) + guide-massive-dom (216 entri).
- **Admin tidak masuk peringkat v6.0.27 (29 Nov 2026, perintah pemilik 10:24 WIB — "akun admin tolong disable dari leaderboard dll"; pemicu: Vincent di chat global 10:21 WIB "Admin kok bisa masuk leaderboard", LIO: "harusnya di kecuali yah akun nya"):** akun ADMIN (`users.is_admin = 1`) DIKECUALIKAN dari semua daftar peringkat publik — filter WAJIB di sisi server (SQL: `u.is_admin = 0`), bukan disembunyikan di client, jadi memanggil API langsung pun tidak mengembalikan admin. Agen CS (`users.is_cs_agent = 1`) saat itu TIDAK dikecualikan — mereka pemain biasa, tetap tampil normal (diubah v7.0.7, lihat entri berikut). Tanpa migrasi skema (tetap 45). **Difilter:** `GET /api/stats` (topLevel LV3, topOnline 10, inactive 10, `?full=level` 50), `GET /api/census` (terkaya, terkuat, pers, begadang, pekerja, pedagang), `GET /api/press/league` (jurnalis 10 + koran 10 — koran milik admin dikecualikan via owner), `GET /api/wars/:id` (pejuang 20 teratas per damage). **Sengaja TIDAK difilter:** panel admin internal (`/api/admin/*` — RINGKASAN, DAU/WAU, daftar pemain; analitik internal tetap menghitung admin), profil tunggal (`/api/profile/:username` — profil admin tetap bisa dibuka), daftar anggota (partai/negara/teman — bukan peringkat), agregat hitungan (`/api/stats` world/topRegions/topParties, `/api/press/stats`, demografi wilayah — admin terhitung sebagai warga biasa di angka total), dan log kronologis (feed perang `/api/wars/:id` + feed `/api/world` + daftar artikel — urutan waktu, bukan peringkat). Efek yang diinginkan: peringkat pemain lain naik satu tingkat mengisi posisi admin. Dicek admin-leaderboard-dom (baru, port 3489) + e2e [62].
- **Agen CS tidak masuk peringkat v7.0.7 (29 Nov 2026, perintah pemilik 23:41 WIB — "tolong akun customer service juga hide dari leaderboard"):** akun CUSTOMER SERVICE (`users.is_cs_agent = 1`, mis. Angelica PL-000571) DIKECUALIKAN dari semua daftar peringkat publik — filter yang sama persis seperti admin (SQL: `AND u.is_cs_agent = 0` di samping `u.is_admin = 0`), di sisi server, bukan disembunyikan di client. Tanpa migrasi skema (tetap 51 — kolom `is_cs_agent` sudah ada sejak v6.0.19). **Difilter (13 query, sama seperti v6.0.27):** `GET /api/stats` (topLevel, topOnline, inactive, `?full=level`), `GET /api/census` (terkaya, terkuat, pers, begadang, pekerja, pedagang), `GET /api/press/league` (jurnalis + koran milik CS dikecualikan via owner, pola `IS NULL OR` dipertahankan), `GET /api/wars/:id` (pejuang 20 teratas). **Sengaja TIDAK difilter (sama seperti v6.0.27):** panel admin internal, profil tunggal (`/api/profile/:username` — profil CS tetap bisa dibuka), daftar anggota, agregat hitungan, dan log kronologis. Akun CS tetap pemain normal untuk semua hal lain (main, chat, kerja, CS panel). **CATATAN untuk merge chat-leaderboard:** leaderboard chat harian (cabang `chat-leaderboard`, belum merge saat cabang ini dibuat) sudah mengecualikan admin — agen merge-nya wajib menambahkan pengecualian `is_cs_agent` yang sama di sana. Dicek admin-leaderboard-dom (diperbarui, port 3489) + e2e [62] (diperbarui).
- **Validasi harga jual pasar dipisah per scope + pesan error bersatuan (fix-queue #55, 30 Nov 2026, laporan DAMIANEL PL-000610 via CS 02:47 WIB — "Mau jual Tembaga Mentah T1 tapi ketolak terus gara-gara notif batas 0.03–0.40 — diisi 36000 (sesuai nilai inventori ~Rp36.417) ketolak, diisi 0.24 juga tetep ketolak"):** (a) **Akar:** `checkPriceBand` (`api-core.js`) menghitung median 14 hari `market_tx.price_each` per komoditas+tier TANPA filter scope — mencampur harga lokal (USD: Tembaga T1 ref 1,99 = Rp36.417) dengan harga global (emas: ref 0,06). Komoditas yang ramai di global punya median skala emas (~0,10 → batas 0,03–0,40) sehingga SEMUA harga lokal yang wajar (Rp36.000 = 1,97 USD) ditolak. (b) **Akar kedua (pesan):** error menampilkan angka mentah tanpa satuan — pemain membaca "0.03–0.40" sebagai emas, mengisi 0.24 di form Rupiah (lokal) yang terkonversi jadi 0,0000131 USD dan ikut ditolak. (c) **Perbaikan:** `checkPriceBand`/`enforcePriceBand` kini menerima `scope` dan memfilter `WHERE scope = ?` (4 call site: jual, ubah penawaran, order beli, ubah order beli — memakai scope penawaran/order yang bersangkutan); pesan error via `priceBandText`/`priceBandError`: lokal diformat `fmtRp` (median + batas dalam Rupiah), global "X emas"; detail `market_flags` ikut menyebut scope + satuan. (d) **Batas 0,25×–4× median (`PRICE_BAND`, `game.js`) TIDAK diubah** — itu heuristik anti-manipulasi Tahap 4, bukan kontrol harga; aturan "harga pasar bebas" tetap (tidak ada min/max absolut). Kurs Rp18.300/USD dan kurs emas Rp183.000 TIDAK diubah. Tanpa migrasi skema (kolom `scope` di `market_tx` sudah ada). Dicek e2e [22b2] (baru — reproduksi kasus DAMIANEL: 5 tx global @0,06 + 3 tx lokal @1,99; jual lokal @1,97 USD lolos, @100 ditolak + pesan ber-Rp; jual global @0,06 lolos, @10 ditolak + pesan ber-emas; order beli lokal sama) + market-dom 2 cek label satuan form jual. **(v7.0.21: band median DIHAPUS seluruhnya atas perintah pemilik — harga pasar sepenuhnya bebas, ditentukan pemain; `checkPriceBand`/`enforcePriceBand`/`PRICE_BAND` dihapus; cek e2e [22b]/[22b2] diperbarui: @100, @10, dan Tembaga @2 emas kini DITERIMA.)**
- **Stok perusahaan + share link (v4.6.0):** `company_stock` (satu baris
  per perusahaan+komoditas, UNIQUE) — produksi harian (tick) + bonus shift
  sebagai v5.7.11).
- **UI fluid + peta imersif v5.7.22 (28 Nov 2026, perintah pemilik 17:58 WIB
  "ui nya agak aneh… benerin, cari referensi, poles, semuanya fluid" +
  referensi World Dominion dari pemilik 18:15 WIB):** presentasi saja,
  tanpa perubahan aturan main. **Kamera peta** (`ROUTES.map`): pan +
  zoom via `transform: translate() scale()` (GPU, 60fps) — ganti zoom
  lama yang mengubah lebar SVG (layout tiap frame); drag 1 jari = pan,
  cubit 2 jari = pinch-zoom, roda mouse = zoom di titik kursor, tombol
  +/−/Reset + slider zoom 1–3 (sinkron dua arah), clamp pan + skala
  1–3, `touch-action: none` + `overflow: hidden` di wadah; klik setelah
  drag diabaikan 200ms supaya geser tidak memindah pilihan wilayah;
  label membesar di zoom ≥1.5 (kelas `.map-zoomed`). **World Dominion:**
  peta full-bleed (panel tanpa krom kartu, margin −14px menembus padding
  halaman), laut gelap `#070b14`, daratan abu-abu garis putih (free
  `rgba(148,163,184,.42)` + stroke putih .75; bernegara stroke putih
  .5), kontrol overlay (cari kiri atas, zoom/slider/Reset/◎ Lokasi saya
  kanan atas, panel Lapisan Peta kiri bawah — ketukan di overlay tidak
  memulai pan); **◎ Lokasi saya** menerbangkan kamera ke wilayah pemain
  (zoom 2×, marker di tengah, pakai transisi .25s); **Lapisan Peta:**
  Politik (label nama negara, default ON), Populasi (teks "N warga" di
  bawah nama wilayah, default OFF), Perang (wilayah perang aktif dari
  `/api/wars` — garis merah berdenyut `warPulse` + lencana ⚔️, default
  ON; tanpa endpoint baru). **Marker hidup:** cincin KAMU berdenyut
  (`youPulse`, `transform-box: fill-box`), titik `.mine` di ubin PETA
  LANGSUNG berdenyut (`dotPulse`). **Rute perjalanan:** garis
  putus-putus beranimasi (`routeMarch`) + cincin tujuan berdenyut +
  label tujuan + hitung mundur berdetak tiap detik (banner + chip,
  `fmtCountdown`); timer berhenti sendiri bila SVG lepas dari halaman
  atau `ME.travel` hilang (refreshMe 30 detik melunasi travel — chip
  ditutup jadi "sebentar lagi", tanpa TypeError). **Poles global:**
  umpan tekan `:active scale(.98)` di kartu/ubin, modal overlay memudar
  (`modalFade`), halaman masuk berjenjang 30/60/90ms, skeleton di panel
  peta; semua animasi baru dimatikan `prefers-reduced-motion`. Aturan
  tampilan lama tetap: wilayah tanpa negara = kaca abu-abu + "?" + label
  "Belum Bernegara". **Referensi pola (bukan aset):** Infestation
  (liquidelectron.com — kamera pan + pinch-zoom, petunjuk arah
  berdenyut), roguelike touch (drwjf.github.io — drag = pan, cubit =
  zoom, tap = aksi kontekstual), Celia Hodent (Game UX: usability +
  engage-ability), Steve Swink (Game Feel: kontrol real-time + ruang
  simulasi + polish), SitePoint/Kirupa (animasikan hanya transform +
  opacity demi 60fps; jangan left/top/width), World Dominion (screenshot
  pemilik — peta dunia full-bleed, laut gelap, daratan abu-abu garis
  putih, kontrol kanan atas, cari kiri atas, Lapisan Peta kiri bawah).
  Dicek map-dom (5)/(8)/(9)/(10) (zoom transform, roda, drag, pinch,
  klik-setelah-drag, rute + hitung mundur, overlay + lapisan + slider +
  Lokasi saya + perang aktif) + ui-fluid-dom baru (port 3476) (aturan
  CSS + reduced-motion + ubin/dashboard/peta live). Pelajaran tes:
  `MAP_PROJ` lon 94–142 (bukan 95–141) — rumus harapan di tes harus
  pakai konstanta yang sama; `route()` tidak me-refresh `ME` (cache) —
  tes yang menulis travel langsung ke DB harus memanggil `window.refreshMe()`
  dulu; referensi `svg` lama di tes basi setelah reload halaman.
  **Merge v5.7.19** (28 Nov 2026, agen merge #2B): branch v575-ui-map (fork
  f9726cd, klaim awal v5.7.5, skema 31) di-merge ke master v5.7.21 menjadi
  v5.7.22; skema tetap 33 (tanpa migrasi). Konflik 22 file: tes + VERSION
  ambil master, style.css gabung selector reduced-motion kedua sisi
  (Lane 3 + denyut KAMU/rute), ARSITEKTUR gabung entri ini + Lane 11/3.
  CATATAN: batch ini BELUM pernah dicek visual di browser nyata — parent
  memeriksa tampilan peta setelah deploy.
- **Kedip pindah tab v6.0.1 (29 Nov 2026, perintah pemilik 00:45 WIB — PRIORITAS, setelah v5.7.22 live UI malah berkedip tiap ganti tab):** akar masalah tiga lapis, semua jalan di SETIAP route: (1) `applyPageBg()` memasang ulang `style.backgroundImage` di `#page-bg` tiap route — gambar 60–225 KB tidak di-preload, jadi tiap ganti tab latar berkedip gelap selagi gambar baru diunduh/decode; (2) `route()` langsung menimpa `#page` dengan skeleton shimmer tiap route; (3) `.page > *` beranimasi `pageIn` (fade + naik 6px) di SETIAP mount karena innerHTML dipasang ulang. Perbaikan: (1) `preloadPageBgs()` muat 12 gambar latar sekali setelah load pertama (ditunda 1,2 dtk); `applyPageBg()` lewati DOM bila latar tujuan sama, bila berubah gambar baru masuk lewat lapisan `#page-bg-next` yang memudar masuk (opacity .35 dtk) lalu dipromosikan ke `#page-bg` setelah 400 ms; (2) skeleton HANYA bila halaman lama termuat >200 ms (guard `innerHTML` tak berubah) — halaman render instan tidak pernah melihat skeleton, halaman sangat lambat tetap menampilkan loading; (3) animasi masuk hanya di render pertama sesi (`#app` tanpa class `routed`; `route()` menambah `routed` mulai pindah tab ke-2; CSS `#app.routed .page > * { animation: none; }`); `prefers-reduced-motion` mematikan transisi crossfade. Tanpa perubahan aturan main, tanpa migrasi skema. Dicek route-flicker-dom.js baru (port 3480) 34/34: tes GAGAL 22/34 sebelum fix (termasuk 1 mutasi style tiap pindah tab latar-sama + skeleton muncul di t=100 ms untuk halaman lambat 150 ms) dan HIJAU sesudahnya; regresi backgrounds-dom + ui-fluid-dom + skeleton-dom hijau. Pelajaran tes: jsdom mengabaikan subclass `Image` (`new.target` tidak dipakai) — mata-mata preload harus membungkus konstruktor + pasang accessor `src` per-instance. Batasan: jsdom tidak mengukur kedip visual (paint) — verifikasi visual akhir di browser sungguhan (parent).
- **Stok perusahaan + share link (v4.6.0):** `company_stock` (satu baris  per perusahaan+komoditas, UNIQUE) — produksi harian (tick) + bonus shift
  mengambil bahan dari sini, BUKAN dari inventaris pemilik;
  `share_clicks` (UNIQUE owner+IP+hari) — jejak klik link share, satu
  sumber kebenaran untuk statistik pemilik + admin; `citizens.share_code`
  (unik, NULL sampai warga membuka halaman Bagikan Link).
- **Misi harian + Kronik (Tahap 7): relasional, bukan JSON.**
  `mission_progress` (citizen_id, key, value), `mission_claims`
  (citizen_id, key), `chronicle_done` (citizen_id, ckey),
  `chronicle_claims` (citizen_id, chapter). Masing-masing punya UNIQUE
  (citizen+key/chapter) — klaim ganda ditolak oleh constraint, bukan oleh
  logika aplikasi. Alasan: kolom JSON TEXT lama (`citizens.missions`,
  `chronicle_done`, `chronicle_claimed`) di-read-modify-write tanpa kunci,
  jadi aksi paralel bisa menghilangkan progres (BUG-16). Migrasi v15→v16
  mem-backfill kunci yang masih dipakai (`chat`, `last_chat_counted`,
  `claimed[]`, array kronik) dan membuang kunci mati (`energy`, `bread`
  — progresnya sudah hidup di kolom warga `energy_spent_today` /
  `bread_today`). Misi harian direset tiap hari di tick
  (`DELETE FROM mission_progress/claims`); Kronik permanen (tidak direset).
- **Misi harian wajib chat (v6.0.40):** dua misi TETAP di luar rotasi
  (`FIXED_DAILY_MISSIONS` di `game.js`: `chat_global` + `chat_indonesia`,
  target 5, reward +10 emas = standar misi harian). Progres BUKAN di
  `mission_progress` melainkan tabel `chat_room_counts`
  (user_id, room, day_start WIB, count, first/last_counted_at; UNIQUE
  user_id+room+day_start) — supaya resetnya 00:00 WIB, bukan 07:00 WIB
  (tick harian memakai tanggal UTC). Hitung di dalam tx kirim pesan yang
  sama (`countChatRoom`, `src/chat-missions.js`): ≥3 kata, jeda 30 dtk,
  duplikat persis 1 jam tidak dihitung, cap 5. Klaim memakai kunci
  day-scoped (`chat_global:YYYY-MM-DD` di `mission_claims`) supaya hapusan
  tick tidak memungkinkan klaim ganda. "Wajib" = tampil setiap hari DAN ada
  sanksi (perintah pemilik 20:14 WIB): pemain yang sampai reset 00:00 WIB
  belum menyelesaikan KEDUA misi chat kena denda 20 emas SEKALI per hari
  (`CHAT_MISSION_FINE_GOLD`, `settleChatMissionFines` di `src/chat-missions.js`,
  dipanggil dari `runDailyTick` §1c). Denda dievaluasi per hari WIB yang
  berakhir dan diterapkan di tick harian berikutnya (00:00 UTC = 07:00 WIB).
  Idempotensi berlapis: (1) watermark `db_meta` `chat_fine_settled_through`
  (diinisialisasi migrasi skema 52 = hari WIB saat migrasi jalan — hari
  sebelum fitur live tidak pernah didenda; watermark maju per hari yang
  diproses, maks 7 hari per tick); (2) tabel `chat_mission_fines`
  (user_id, day_start, amount, fined_at; UNIQUE user+hari) — potongan emas
  HANYA bila INSERT benar-benar masuk (bila crash di antara INSERT dan
  potongan, pemain lolos — fail open). Emas floor 0 (potong min(saldo, 20);
  saldo 0 → baris amount 0 tetap dicatat, notifikasi dilewati). Notifikasi
  kategori EKONOMI saat denda dikenakan. Dikecualikan: banned, skor kredit
  < 20 (tidak bisa chat), dan yang terdaftar SETELAH hari itu dimulai
  (users.created_at >= 00:00 WIB hari itu). Room `indonesia` sudah ada
  sejak lama (bukan room baru).
- **Helper relasional** di `src/db.js`: `missionValue`, `setMissionValue`,
  `missionClaimedKeys`, `insertMissionClaim`, `chronicleDoneKeys`,
  `chronicleClaimedChapters`, `insertChronicleClaim`, `markChronicleDone`
  (mengunci baris warga `FOR UPDATE` dulu, lalu INSERT dalam satu tx).
- **Aturan umum:** setiap klaim/pembayaran/transfer uang-emas-barang
  HARUS atomik (transaksi + `FOR UPDATE` pada baris warga yang berubah).
  Emas pasar hanya berpindah saat barang benar-benar terjual/terbeli
  (bukan di muka). Valas memakai escrow yang berbeda — jangan samakan
  dengan pasar.

## 6. Aturan lintas-sistem (hasil integrasi Tahap 7)

- **Event dunia ↔ pajak:** pajak penghasilan shift DAN pajak pasar sama-sama
  membaca `getIncomeTaxRate(t, country)` dengan hari dunia yang sama —
  minggu Pasar Bergairah (−1 poin) berlaku di keduanya. Jangan ada lagi
  jalur pajak yang memanggil tanpa hari dunia.
- **Pajak impor ↔ negara pembeli:** tarif impor yang dibayar pembeli
  mengikuti negara PEMBELI (bukan penjual), dan bisa diubah parlemen lewat
  UU kind `tax_import` (1–5%). Tanpa negara: 2%.
- **Pendidikan ↔ latihan:** Pendidikan kini berefek nyata — jeda latihan
  dibagi pengali kecepatan `1 + 0,05×level Pendidikan + 0,02×Pendidikan
  kota`, TANPA CAP (koreksi pemilik 28 Nov 2026: "kasih jangan mentok").
  Level 10 → 1,5× lebih cepat; level 20 → 2×; level 80 → 5× ("dipercepat
  400%"). Rumus lama Tahap 7 (−5%/level, maks −50%) sudah dibuang.
  Deskripsi atribut di dashboard harus sesuai efek sebenarnya (Pendidikan
  = "Latihan lebih cepat", Ekonomi = "Gaji shift lebih besar +3%/level").
- **Pendidikan Kota (v6.0.14):** Pendidikan sebuah wilayah = RATA-RATA
  atribut Pendidikan warga yang berdomisili di sana (`home_region_id`),
  disimpan di `regions.education` (bilangan bulat, cap 10 — cap ini hanya
  untuk SKOR kota, BUKAN untuk bonus: bonus kota masuk rumus pengali di
  atas dan tidak mentok). Dihitung ulang oleh `recomputeRegionEducation`
  (db.js) saat: migrasi sekali saat deploy (skema 40), tick harian (semua
  wilayah), warga melatih Pendidikan (wilayah asal), warga mendaftar
  (wilayah awal), warga pindah kewarganegaraan (wilayah lama + baru).
  Wilayah tanpa warga mempertahankan nilai terakhirnya. Bonus dipakai dari
  wilayah LOKASI pemain saat melatih (`region_id`) — pemain boleh "wisata
  pendidikan" ke wilayah pintar. Ditampilkan: halaman wilayah ("Pendidikan
  X/10 (rata-rata N warga)" + "Y× lebih cepat"), kartu wilayah dashboard,
  baris bonus di panel LATIHAN, Buku Panduan → PENDIDIKAN KOTA.
- **Teks UI harus jujur (aturan BUG-7):** jangan ada teks yang menjanjikan
  fitur yang tidak ada kodenya. Yang diperbaiki di Tahap 7: tagline Deluxe
  ("peti perang" tidak ada), PREMIUM_PERKS (batas energi + slot konvoi
  yang salah), deskripsi Pendidikan/Ekonomi. Bila menambah teks promosi,
  periksa dulu apakah barangnya ada.
- **Statistik ↔ sistem:** angka yang ditampilkan di UI (pajak, batas
  energi, slot konvoi, klaim, TTL) harus dibaca dari sumber tunggal di
  §3 — jangan hardcode angka yang sama di tempat lain.

## 7. Sisa yang diketahui (untuk keputusan pemilik)

- **Verifikasi email belum diimplementasikan** — butuh keputusan layanan
  (Resend vs Gmail SMTP) + akun/API key; JANGAN membuat akun atas nama
  pemilik tanpa persetujuan.
- **Real-time (websocket) tidak mungkin** di arsitektur polling saat ini
  (polling 5 detik adalah batasnya); pindah ke server persistent bila
  real-time sejati wajib.
- **Di atas ~50 pemain bersamaan** butuh paket berbayar (VPS lebih besar /
  Postgres terkelola) — lihat hasil stress test Tahap 8 di bawah.

## 8. Tahap 8 — Stress test + QA (v4.2.0, 28 Nov 2026, tahap TERAKHIR overhaul)

- **`ensureElections` race — SELESAI.** INSERT atomik (`INSERT ...
  SELECT ... WHERE NOT EXISTS`) + indeks unik parsial
  `idx_elections_one_active` (satu pemilu aktif per negara+tipe).
  Migrasi v17 membersihkan duplikat lama (simpan id terkecil). Probe
  `test/race-ensure-elections.mjs` (12× paralel, SQLite + Postgres):
  tanpa duplikat.
- **Views artikel — SELESAI.** Dihitung 1× per warga per artikel per hari
  (tabel `article_views`, PRIMARY KEY rangkap); refresh tidak lagi
  menggembungkan skor Liga Pers. Hitungan lama tidak direkonstruksi.
- **Stress test lokal** (`npm run test:load`, hasil mentah
  `docs/loadtest-2026-11-28.json`): 20 VU → 196 req/dtk, p95 3–4 ms;
  **50 VU → 490 req/dtk, p95 6–7 ms, 0 error** (29.411 request);
  transaksi pasar 1/dtk 60/60 lolos (p95 10–11 ms); cold start 530 ms;
  register 129–320 ms, login 128–209 ms. Titik jenuh TIDAK tercapai di
  50 VU — server lokal masih longgar. Catatan: ini localhost SQLite di
  VM 1,5 CPU; latensi live didominasi jaringan + HP pemain.
- **Recovery test** (`npm run test:recovery`, hasil mentah
  `docs/recovery-2026-11-28.json`): SIGKILL di tengah burst 40 request →
  restart di DB yang sama → snapshot IDENTIK (gold/USD/inventaris/
  penawaran/jumlah baris), tanpa saldo negatif; tick setelah restart
  maju tepat 1 hari; boot ke-3 (migrasi idempotent) tetap konsisten.
  13/13 lolos.
- **Skenario tick penuh** (e2e [22q]): pemilu + perang + UU + anggaran
  yang berakhir bersamaan ditutup konsisten dalam SATU tick (pemenang
  benar, wilayah pindah ke pemberontak, efek UU diterapkan, kas
  berkurang tepat). **Alur pemain baru** end-to-end (daftar → klaim →
  lamar ADMIN → shift → jual → beli → chat) lolos tanpa hambatan.

## 9. Tes paralel per lane (v5.7.4, 28 Nov 2026 — atasi bottleneck lock tes)

- **Masalah:** semua perintah tes memakai resource TETAP yang sama (e2e
  port 3456 + `/tmp/parlementer-e2e.db`; pg-verify/pg-concurrency database
  `parlementer_test` + port 3466/3467; beberapa suite DOM berbagi port
  3471/3472), sehingga full suite (~2700 tes, ~16 menit) harus antre
  satu-satu lewat `flock /tmp/parl-test.lock`. Dengan 8 lane + agen langsung
  + verifikasi parent, antrean mencapai 10–30 menit.
- **Solusi:** semua resource tes bisa diatur lewat env — helper
  `test/test-env.js` (satu-satunya tempat logika env berada; file tes hanya
  memanggil `testPort(base)` / `testDbPath(path)` / `pgDatabaseUrl()`).
  `TEST_LANE=N` (0–99) menurunkan: offset port = N×200 (stride 200; blok
  port satu full suite = 3456–3563), suffix path SQLite = `-laneN`, database
  Postgres = `parlementer_test_laneN`. Default (tanpa env) = nilai lama
  persis (backward compatible). Override eksplisit (menang atas turunan):
  `TEST_PORT_OFFSET`, `TEST_DB_SUFFIX`, `TEST_PG_DB`, `TEST_E2E_PORT`,
  `TEST_E2E_DB`, `DATABASE_URL` (sudah ada, menang untuk pg).
  Stride 200 (bukan 100 lagi sejak v7.0.80, pipeline/test-parallel):
  rentang port dasar suite = 3456–3563 (108 port) > stride 100, jadi
  stride lama membuat 41 port bentrok antar-lane berdampingan — stride 200
  terverifikasi nol bentrok lintas-lane 0–99 (termasuk geseran
  forbidden-port +20; lihat catatan di test/test-env.js).
- **Setup sekali (superuser Postgres lokal):**
  `CREATE DATABASE parlementer_test_lane1 OWNER parlementer_test;`
  (dan lane2, dst.). Tanpa DB lane, pg-verify/pg-concurrency lane itu gagal
  connect — sengaja, supaya tidak diam-diam memakai DB default.
- **Batas yang dicatat jujur:** CPU VM parent cuma ~1,5 core — target
  realistis **2–3 full suite barengan**, bukan 8. Dua full suite paralel
  terbukti hijau (proof v5.7.9, lihat bawah). `pg-test` (pg-mem),
  `xp-rollback` (pg-mem) dan `ssl-warning` (URL dummy tak terjangkau) tidak
  memakai resource bersama — tidak diubah. `scripts/loadtest.mjs` dan
  `scripts/recovery-test.mjs` bukan bagian full suite — tidak diubah.
- **Aturan lock tetap berlaku sampai parent mengubah body cron lane:**
  suite yang memakai resource DEFAULT tetap harus dibungkus
  `flock /tmp/parl-test.lock`. Tanpa flock hanya untuk run dengan TEST_LANE
  berbeda (resource disjoint by construction) — pengecualian ini dipakai
  pertama kali untuk proof v5.7.9. JANGAN menjalankan dua run dengan
  TEST_LANE yang sama tanpa flock (port + DB + path SQLite-nya sama persis).
- **Wrapper lane (v7.0.80, 3 Des 2026 — pipeline/test-parallel):**
  `scripts/test-lane.sh` memilih TEST_LANE bebas otomatis (flock per-lane
  di `/tmp/parl-test-lanes/lane-N.lock`, dipegang selama perintah jalan;
  lane yang dipakai run lain TIDAK direbut — dialihkan ke lane bebas lain),
  fallback ke flock global `/tmp/parl-test.lock` (lane 0) bila semua lane
  1–20 penuh atau bila diminta `--global`; lane 0 selalu di bawah flock
  global. Mencetak lane + perintah persis + waktu mulai/selesai. Pakai:
  `scripts/test-lane.sh node test/e2e.js`,
  `scripts/test-lane.sh bash scripts/run-fullsuite.sh`,
  `scripts/test-lane.sh --lane 5 -- node test/modal-dom.js`,
  `TEST_LANE=3 scripts/test-lane.sh node test/chat-dom.js`.
  `scripts/run-fullsuite.sh` menjalankan full suite lokal dalam satu lane
  (pg-test + e2e + semua `*-dom.js` + xp-rollback + ssl-warning + health +
  no-ads-in-test-mode; pg-verify/pg-concurrency dilewati lokal karena butuh
  Postgres 16 sungguhan — dicover CI; tanpa TEST_LANE ia memakai flock
  global sendiri). Jangan panggil dua run dengan TEST_LANE sama tanpa flock,
  dan jangan kill proses tes agen lain / hapus lock yang pemegangnya hidup.
- **Proof v5.7.9** (28 Nov 2026, script
  `hidden_files/v579-fullsuite-lane.sh`; log /tmp tidak permanen, angka
  ringkas di sini): **3× full suite HIJAU pada kode final** — lane 1
  (TEST_LANE=1, tanpa flock) **2756/2756, 10 mnt 20 dtk** (13:31:05–13:41:25
  UTC); lane 2 (TEST_LANE=2, tanpa flock) **2757/2757, 10 mnt 14 dtk**
  (13:31:05–13:41:19 UTC) — keduanya jalan BERSAMAAN (overlap penuh) tanpa
  tabrakan; lane 0 (default, tanpa env, di bawah flock) **2756/2756, 9 mnt
  43 dtk** (13:34:01–13:43:44 UTC). Rincian per suite (sama di ketiganya):
  e2e 1323 (lane 2: 1324 — lihat catatan ±1 di bawah), pg-verify 296,
  pg-test 46, pg-concurrency 38, DOM 998 (modal 155, chat 82, party 32,
  ticket 56, offside 24, ui-batch2 53, dst.), xp-rollback 49, ssl 6.
  **Total e2e 1323 vs 1324 BUKAN regresi:** satu check e2e [22q] hanya
  jalan bila kas negara ≥50 emas sebelum tick (`if (budExpected ===
  'passed')`, test/e2e.js:3148) — kas itu hasil pendapatan acak selama run,
  jadi total e2e memang 1323–1324 (sudah begitu sebelum batch ini: lane 2c
  1324 sebelum fix e2e).
- **Tiga temuan selama proof (semua diperbaiki di batch ini, BUKAN di
  luar brief):** (1) **Port 3659 terlarang fetch** — chat-dom lane 2
  (3459+200) masuk daftar "forbidden port" WHATWG: server bisa listen,
  tapi fetch()/browser menolak ("bad port"); testPort() kini menggeser
  port turunan yang terlarang +20 (3659 → 3679, di celah setelah blok lane,
  offset terjaga). (2) **Jendela tunggu start server 10 detik terlalu
  ketat** saat dua suite start server bersamaan di 1,5 CPU — dilebarkan
  ke 30 detik (120×250ms) di 11 suite DOM (bukan perubahan asersi).
  (3) **Bom-waktu parlemen 28 Nov 20:00 WIB** — begitu parlemen dibuka,
  6 checks yang menegaskan "parlemen masih terkunci / countdown tampil"
  (e2e [6b] 3 checks, offside-dom 2, ui-batch2-dom 1) gagal permanen di
  SEMUA run (serial maupun paralel). Kini sadar-jam: sebelum dibuka checks
  lama; sesudah dibuka checks perilaku pasca-buka (parliamentOpen=true,
  usul lolos gate kunci → 400 'belum bernegara', banner tersembunyi).
  Jumlah checks tetap sama. **Catatan untuk v5.7.10 (usul MP-only):**
  bila cek MP disisipkan SEBELUM cek negara di usul UU, dua ekspektasi
  400 pasca-buka di e2e [6b] harus disesuaikan.
- **Audit isolasi penuh (v7.0.80, 3 Des 2026 — pipeline/test-parallel,
  branch `pipeline/test-parallel`, commit 5fd40808):** mekanisme lane
  SUDAH ada tapi 90 dari 134 file tes yang men-spawn server masih
  melewatinya — port (`const PORT = 34xx/35xx`) + path SQLite
  (`/tmp/parlementer-*.db`) hardcoded, termasuk e2e.js (3456 +
  `/tmp/parlementer-e2e.db`) dan semua suite yang antre di flock 3 Des
  18:00 WIB (fix93/fix94/drawer/shares/census). Semuanya dikonversi ke
  `testPort()`/`testDbPath()` (tanpa ubah asersi; 93 file tes diubah: 90
  suite + `test-env.js` + 2 header flock; incl. `nama-negara-check.mjs` +
  certDir push-notif; `node --check` lolos di semua file ubahan;
  EXPECTED_VERSION tetap 7.0.80). Audit juga menemukan cacat di helper sendiri: stride 100 <
  rentang base 108 port → 41 port bentrok antar-lane berdampingan
  (tentang-developer 3561 lane N vs ui-batch2 3461 lane N+1;
  gaji-perusahaan 3545 lane 5 yang digeser forbidden-port 4045→4065 vs
  jobs-region 3465 lane 6) — stride diubah 100 → 200, terverifikasi nol
  bentrok lintas-lane 0–99 dengan `testPort()` nyata (85 base incl.
  ads-dom PORT2). Yang TIDAK bocor / tidak diubah: `pg-test.js` +
  `xp-rollback.js` (pg-mem in-process), `ssl-warning.mjs` (cek config
  murni), `migrate-*.mjs` + `race-ensure-elections.mjs` (baca DATABASE_PATH
  dari parent — parent kini meneruskan path yang sudah dilane-kan),
  `scripts/loadtest.mjs` + `scripts/recovery-test.mjs` (bukan full suite).
- **Proof paralel v7.0.80 (3 Des 2026, 24 suite `*-dom.js`, log
  /tmp/parl-pipeline-measure.log + /tmp/parl-measure/):** paralel 2×
  (lane 90 + 91 bersamaan, 11:55:00–11:59:01 UTC) — A 12 suite 232 dtk,
  B 12 suite 241 dtk, **24/24 hijau, wall 241 dtk**; serial 1 lane
  (lane 90, 11:59:04–12:06:01 UTC) — A 193 dtk + B 224 dtk = **wall
  417 dtk, 24/24 hijau**. Speedup **1,73×** (ideal 2×; selisih =
  kontensi CPU 2 run bersamaan + tes agen lain yang jalan di bawah
  flock global saat itu). Bukti isolasi: 13 file DB `-lane90.db` + 12
  file `-lane91.db` di /tmp (disjoint), port lane 90 di kisaran 21xxx
  (base+18000), nol EADDRINUSE/gagal-listen. Caveat: geseran
  forbidden-port +20 menimbulkan 10 tabrakan INTRA-lane (mis. base
  3459 vs 3479 di lane 1 → sama-sama 3679) — tidak berpengaruh karena
  suite dalam satu lane jalan berurutan; hanya relevan bila dua suite
  dipaksa bersamaan di lane yang sama, yang memang dilarang.
- **Merge v5.7.8** (28 Nov 2026, agen merge #2): branch v579-test-parallel
  di-merge ke master v5.7.7 (Lane 11) menjadi v5.7.8 — penyesuaian catatan di
  atas SUDAH dilakukan di merge ini: e2e [6b] memakai skenario kunci
  deterministik master (parliament_opens_at diset 1 jam ke depan di DB,
  lalu dikembalikan ke 1795870800000) yang sadar MP-only — usul UU/anggaran
  non-MP sesudah dibuka kini 403, bukan 400. Konflik merge (17 file): semua
  file tes ambil versi master kecuali countdown offside-dom.js +
  ui-batch2-dom.js yang memakai fix v5.7.9 (lebih lengkap: offside 2 cek
  pasca-buka — banner tersembunyi + tidak lagi menyebut tanggal buka).
  Tanpa perubahan aturan main; skema tetap 33.

## 10. Musik (v6.0.12, 29 Nov 2026)

- **Menu #/music** (entri "🎵 MUSIK" di grup KOMUNITAS drawer; bottom
  nav tetap 5 tab + Menu). Dua sumber lagu, satu pemutar yang sama:
  (1) **MP3 pemain sendiri** — import dari perangkat via file picker
  (`accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac"`, multi-pilih);
  (2) **Lagu tren TikTok yang disediakan admin** — daftar statis di
  kode (`TRENDING_MUSIC` di `public/js/app.js`, tanggal kurasi
  `TRENDING_CURATED = '28 Nov 2026'`), dua kelompok sesuai permintaan
  pemain LIO ("lagu DJ sama yang galau", "lagunya admin yang sediain"):
  🎧 DJ / Remix dan 💔 Galau, masing-masing 7 lagu (total 14).
- **TIDAK ADA upload ke server** (tidak ada endpoint `/api/music`):
  lagu pemain bersifat PRIBADI per perangkat — tanpa biaya
  penyimpanan, tanpa risiko hak cipta lagu berlisensi. Jukebox bersama
  (lagu yang diunggah bisa didengar pemain lain) adalah batch terpisah.
- **Pemutaran tren = preview 30 detik legal dari iTunes Search API**
  (gratis, tanpa kunci; `previewUrl` diverifikasi HEAD 200 pada
  28 Nov 2026 untuk ke-14 lagu). Bukan file penuh, bukan unduhan —
  streaming preview saja; lagu tanpa preview tampil dengan tautan
  "Dengar di TikTok" (`tiktok.com/search?q=<judul artis>`), bukan
  pemutar rusak. Label UI jelas: tren = "Preview 30 dtk", lagu pemain
  = "MP3 kamu". Daftar tren diperbarui dengan mengedit `TRENDING_MUSIC`
  + tanggal kurasi di batch berikut.
- **Penyimpanan MP3: IndexedDB** (`parlementer_music`, store `tracks`,
  keyPath `id`; blob audio + metadata nama/ukuran/urutan) — lagu tetap
  ada setelah reload di perangkat yang sama. **Fallback:** bila
  IndexedDB tidak tersedia (mode privat yang memblokirnya), store
  memakai memori sesi — lagu bisa diputar selama sesi, hilang saat
  refresh, pemain diminta memilih ulang file-nya. Sumber kebenaran
  sesi = `Map` di memori; IndexedDB hanya persistensi.
- **Batas per lagu 15 MB** (`MUSIC_MAX_BYTES`); file lebih besar
  ditolak dengan pesan yang menyebut ukuran + batasnya. Validasi
  decode lewat elemen `Audio` (`loadedmetadata`/`error`, timeout 5 dtk)
  — TANPA gerbang tipe/ekstensi (pelajaran upload foto v4.6.0: picker
  Android sering memberi `type` kosong); file yang tidak bisa
  di-decode ditolak dengan pesan "bukan audio yang bisa diputar — pakai
  MP3/WAV/OGG/M4A".
- **Pemutar PERSISTEN:** satu elemen `Audio` dibuat sekali
  (`MUSIC.audio`, di luar `#page`) — musik tidak berhenti saat pemain
  pindah halaman; mini-player (`#music-mini`, di atas energy-bar /
  bottom-nav) tetap terlihat saat memutar. Antrean gabungan
  (`musicQueue()`): MP3 pemain dulu (urutan tambah), lalu lagu tren.
  `ended` → lanjut otomatis ke lagu berikutnya.
- **Aturan browser:** pemutaran HANYA dari ketukan pengguna (play /
  tambah lagu) — tanpa autoplay saat load. Toggle "Musik latar" di
  Pengaturan (`localStorage 'parlementer_music'`; off = hentikan
  pemutaran) + volume terakhir tersimpan
  (`localStorage 'parlementer_music_volume'`, default 0.7). Animasi
  denyut "sedang diputar" dimatikan bila `prefers-reduced-motion`.
- **Tes:** `test/music-dom.js` (port 3477, DB sendiri). jsdom tidak
  punya IndexedDB maupun decoder audio → `window.Audio` diganti
  `FakeAudio` (simulasi loadedmetadata/error, durasi 180 dtk MP3 /
  30 dtk preview, helper `__tick`), `URL.createObjectURL` di-stub, dan
  store diuji lewat jalur fallback memori (jalur yang sama dengan
  browser yang memblokir IndexedDB).
## 11. Notifikasi push (v6.0.20, 29 Nov 2026)

Web Push standar (VAPID + service worker). Satu-satunya trigger otomatis
saat ini: pengingat pemain offline ≥ 3 jam. Trigger lain (perang, pemilu,
balasan CS, barang terjual) BELUM dibangun — modul kirimnya
(`sendPushToCitizen` di `src/api-push.js`) sudah siap dipakai ulang.

### Alur izin (aturan tampil, perintah pemilik 28 Nov 2026 21:16 WIB)

- Kartu izin muncul OTOMATIS di dashboard saat pemain pertama kali buka
  game setelah fitur live — untuk SEMUA pemain, baru maupun lama (sistem
  baru, jadi semua orang ditawari sekali). Kriteria tampil: belum
  langganan push + izin browser belum denied + snooze < 3× + snooze
  terakhir > 24 jam lalu. State snooze disimpan di localStorage
  (`parlementer_push_snooze`: {count, lastAt}).
- Prompt ASLI browser (`Notification.requestPermission()` + `PushManager.
  subscribe`) HANYA dipanggil saat pemain mengetuk "AKTIFKAN
  NOTIFIKASI" — aturan browser: prompt asli butuh gestur user dan tidak
  boleh muncul otomatis saat load. Yang muncul otomatis adalah kartu
  game; prompt browser menyusul setelah ketukan. Ini sengaja, bukan
  kekurangan kartu.
- "NANTI SAJA": tutup kartu, tampil lagi di login berikutnya setelah
  1 hari. Setelah 3× NANTI, berhenti menampilkan otomatis (hanya via
  Pengaturan).
- Bila pemain MENOLAK di prompt browser (denied): kartu tidak pernah
  tampil otomatis lagi — keputusan itu dihormati. Pengaturan menampilkan
  status + cara mengaktifkan manual (ikon gembok di address bar → izin
  situs). Browser yang menolak lewat pengaturan situs tidak bisa
  diminta ulang dari halaman web.
- Toggle di Pengaturan ("🔔 NOTIFIKASI PUSH") tetap ada: mengaktifkan =
  subscribe; mematikan = unsubscribe (langganan dihapus dari DB).
  Bila VAPID belum dikonfigurasi, panel menampilkan catatan dan toggle
  disembunyikan — fitur nonaktif dengan rapi, tanpa crash.

### Service worker (`public/sw.js`)

- HANYA menangani `push` (tampilkan notifikasi) dan `notificationclick`
  (buka/fokuskan game ke `/#/dashboard`). TIDAK ada `fetch` handler,
  TIDAK ada caching: game adalah SPA hash-routing — service worker yang
  men-cache halaman/API bisa merusak load game. Scope root, didaftarkan
  dari `app.js` hanya bila browser mendukung (`serviceWorker` +
  `PushManager` + `Notification`) dan konteks aman (HTTPS / localhost).

### Server (`src/api-push.js`, `src/db.js`, `src/app.js`, `server.js`)

- Env: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
  (default `mailto:admin@parlementer.my.id`). Kunci privat ASLI TIDAK
  BOLEH masuk repo/kode — hanya dari env saat deploy (generate dengan
  `npx web-push generate-vapid-keys`). Bila env tidak diset, fitur
  nonaktif: `GET /api/push/status` → `configured: false`, subscribe →
  503, pengirim no-op, UI menyembunyikan toggle. Kunci VAPID tidak
  valid juga diperlakukan sebagai "belum dikonfigurasi" (dicatat log).
- Tabel `push_subscriptions` (skema 42): `id`, `citizen_id` (FK),
  `endpoint TEXT UNIQUE`, `p256dh`, `auth`, `created_at`, `updated_at`.
  Satu baris per endpoint; satu pemain boleh punya beberapa endpoint
  (HP + laptop). Satu endpoint = satu pemilik: bila browser yang sama
  dipakai dua akun dan akun kedua subscribe, langganan PINDAH ke akun
  terakhir (upsert `ON CONFLICT(endpoint)`). Migrasi idempotent `migrateV579PushColumns`.
- Endpoint: `GET /api/push/status` (auth; `{configured, subscribed,
  vapidPublicKey}`), `POST /api/push/subscribe` (auth; rate limit 10/jam
  per pemain; validasi endpoint https + kunci base64url; upsert per
  endpoint), `POST /api/push/unsubscribe` (auth; satu endpoint atau
  semua; selalu 200 bila login — mematikan tidak boleh gagal).
- Pelacakan aktivitas: `citizens.last_seen_at` SUDAH ada dan SUDAH
  di-update (throttled > 60 detik) di `GET /api/me` — tidak ada kolom
  baru untuk itu. Kolom baru: `citizens.last_offline_notif_at`
  (BIGINT, epoch ms terakhir pengingat offline terkirim).
- Pengirim `maybeSendOfflineReminders(now)`: kirim bila `last_seen_at`
  ≥ 3 jam lalu DAN ≤ 7 hari lalu DAN `last_offline_notif_at` > 24 jam
  lalu DAN tidak di-ban DAN punya langganan. MAKS 1 notifikasi offline
  per pemain per hari. Langganan yang dijawab 404/410 oleh push service
  dihapus dari DB. Batas 7 hari: pemain yang diam > 7 hari dianggap
  sudah pergi — mengirimi mereka push tiap hari adalah spam, bukan
  pengingat (keputusan desain; bisa diubah pemilik).
- Scheduler: `setInterval` 15 menit di `server.js` (proses Node VPS).
  Vercel serverless TIDAK bisa diandalkan untuk tick berkala — tick
  hanya jalan di proses server utama yang persisten.
- Isi notifikasi offline (Bahasa Indonesia): judul "Parlementer
  memanggilmu, Bos!", isi "Kamu sudah 3 jam tidak main — kotamu
  menunggumu. Buka game dan lanjutkan perjuanganmu!", klik → `/#/dashboard`.
- Dependensi: paket `web-push` 4.0.0 (ESM, named imports saja —
  `import { setVapidDetails, sendNotification, generateVAPIDKeys }`).
- Tes: `test/push-notif-dom.js` (port 3477; VAPID + kunci ECDH P-256
  asli di-generate di dalam tes; server penangkap push lokal; mock
  Notification/PushManager/serviceWorker di jsdom; kartu auto-show /
  NANTI 1 hari / NANTI 3× / denied / unsupported / toggle; pengirim
  offline + cooldown + 410), e2e [56] (jalur tanpa VAPID: 401/503 +
  `/sw.js` 200 tanpa fetch), pg-verify [42] (tabel + kolom + UNIQUE +
  idempotensi migrasi).

## Tingkat Perusahaan & Barang Bertingkat (v6.0.24, skema 44)
Perintah pemilik 29 Nov 2026 09:42 WIB: "bahan mentah/bahan jadi kayak
makanan senjata dll bisa di produksi sesuai dengan tingkat perusahaan,
tingkat 1 ya bahan 1, sampe 5". Perusahaan tingkat L menghasilkan barang
tingkat L; perusahaan tingkat 1 = perilaku lama persis.

- Kolom baru `companies.level` (INTEGER 1–5, default 1, CHECK 1–5).
  Perusahaan yang sudah ada → tingkat 1 (kompatibilitas mundur).
- Naik tingkat: `POST /api/companies/:id/upgrade` (hanya pemilik;
  emas dipotong atomik; maks tingkat 5). Biaya naik ke tingkat L =
  **biaya pendirian × L** (L2 = 2×, L3 = 3×, L4 = 4×, L5 = 5×):
  resource/factory (100) → 200/300/400/500; light (250) →
  500/750/1000/1250; heavy (500) → 1000/1500/2000/2500. Total ke
  maks = 15× biaya pendirian. Alasan: proporsional dengan nilai
  perusahaan, rumusnya gampang diingat; barang T5 adalah barang
  endgame (makanan 50 energi, amunisi +60% damage) jadi gerbangnya
  memang mahal — pemilik bisa minta ubah angka kapan saja.
- Pemetaan produksi — ATURAN BARU pemilik 29 Nov 2026 09:57 WIB
  (\"makin tinggi level → makin banyak bahan yang diperlukan; bahan
  mentah makin tinggi levelnya → makin sedikit hasilnya\"):
  - INPUT NAIK × TINGKAT (resep per unit = dasar × tingkat, semua
    jenis produksi): factory 2/4/6/8/10× Besi Mentah per unit (T1–T5);
    light 1/2/3/4/5× Gandum Mentah per Makanan; heavy (1+1)/(2+2)/
    (3+3)/(4+4)/(5+5)× Besi+Minyak Mentah per Drone. Rumus di
    `productionInputsForLevel(type, level)` (game.js) — satu sumber
    kebenaran untuk tick harian + bonus shift + bagi hasil.
  - HASIL MENTAH TURUN ÷ TINGKAT: Tambang menghasilkan 20/10/7/5/4
    unit per hari (T1–T5) — rumus `companyDailyOutput(type, level)`
    = `Math.max(1, round(20 / level))` untuk resource. Makin langka,
    makin sedikit — tapi tiap unit makin berharga (ref × tingkat)
    sehingga total nilai ekonomi per hari tetap ≈ 20 unit-ref.
  - Barang JADI (factory/light/heavy) JUMLAH hariannya tetap
    (`DAILY_PRODUCTION`: 10/8/3) — yang naik hanya biaya bahannya;
    efeknya tetap lebih kuat di tingkat tinggi (Makanan T5 = 50
    energi, amunisi +60% damage).
  - Bonus shift = 2,5× hasil harian SETINGKAT (`companyDailyOutput` ×
    `SHIFT_BONUS_DAILY_MULT`, v6.0.30 — perintah pemilik 29 Nov 2026
    11:33 WIB "1 energi itu 0,5 barang, jadi 100 energi 50 barang";
    dulu 1/10 hasil harian, Tambang T1 cuma 2× per shift penuh —
    keluhan Vincent). Tabel per shift penuh (100 energi): Tambang T1 50,
    T2 25, T3 17,5, T4 12,5, T5 10 bahan; Pabrik 25; Ringan 20; Berat
    7,5. Teks bonus (`shiftBonusText`) dihitung dari angka itu; kredit
    pecahan (persepuluh unit, `companies.bonus_credit`) terbawa ke
    shift berikut. Produksi harian (tick) TIDAK berubah.
- Senjata: sebelumnya TIDAK ADA perusahaan yang memproduksinya
  (hanya paket awal + hadiah admin + pasar). Pabrik (factory) kini
  bisa memilih produk: 'Bahan Bangunan' (default, perilaku lama) atau
  'Senjata' — disimpan di kolom `companies.resource` yang selama ini
  kosong untuk factory (`companyProduct` mengembalikan
  `co.resource || 'Bahan Bangunan'`). Resep Senjata = (2×tingkat) Besi
  Mentah tingkat L (sama seperti Bahan Bangunan — biaya input identik,
  jadi pilihan produk adalah tradeoff murni, bukan jalan pintas). Produk
  bisa diganti lewat PATCH seperti bahan resource (stok lama tidak
  dikonversi — stok per komoditas+tingkat tetap milik pemilik).
- Stok perusahaan BERTINGKAT: `company_stock.tier` (1–5, default 1)
  + UNIQUE(company_id, commodity_id, tier) menggantikan
  UNIQUE(company_id, commodity_id). Stok lama → tingkat 1. Isi stok
  menerima `tier` (1–5; UI default = tingkat perusahaan). Produksi
  (tick harian + bonus shift + bagi hasil) HANYA memakai stok
  SETINGKAT perusahaan — tanpa fallback ke tingkat lain (bila
  dibiarkan, pemilik bisa mengisi Besi T1 murah lalu memproduksi
  barang T5 = exploit). Pesan kekurangan bahan menyebut tingkat
  yang dibutuhkan.
- Bonus shift + bagi hasil: produk yang masuk inventaris pemilik /
  dibayar ke pekerja bertingkat = tingkat perusahaan. Bagi hasil
  memakai harga acuan BERTINGKAT (lihat di bawah) supaya nilai yang
  dipotong dari pemilik sama dengan nilai barang yang dibayar.
- Harga acuan bertingkat: `tieredRef(ref, tier) = ref × tier`
  (game.js) — linear dengan tingkat, selaras dengan `foodEnergy`
  (tier×10) dan pengali damage perang (+15%/tingkat). Dipakai di:
  biaya bagi hasil + total_goods_usd, dan nilai inventaris di
  /api/me (server mengirim ref_usd/ref_gold sudah dikali tingkat).
  Harga PASAR tetap bebas (pemain yang menentukan per penawaran;
  price band sudah per (komoditas, tingkat) sejak lama).
- Efek per tingkat: Makanan T1–T5 = 10/20/30/40/50 energi
  (`foodEnergy`, sudah ada); Senjata/Drone sebagai amunisi perang =
  pengali damage (1 + 15%×(tier−1)) (`warDamage`, sudah ada);
  Bahan Bangunan: rekrut Kendaraan Berat menerima semua tingkat
  (tingkat TIDAK mengubah power unit — unit tidak menyimpan tingkat;
  tingkat hanya soal nilai dagang). Bahan mentah T2+: nilai dagang
  lebih tinggi + bahan baku wajib untuk produksi setingkat.
- Rekrut unit militer: `POST /api/military/recruit` menerima
  `tier` opsional; bila tidak diisi, memakai tingkat TERENDAH yang
  tersedia di inventaris dengan jumlah cukup (perilaku lama bila
  hanya ada T1). Sebelumnya rekrut HANYA memakai T1 — barang T2+
  akan terdampar bila tidak diubah.
- Yang TIDAK berubah: lowongan ADMIN tetap dibayar bahan mentah T1;
  biaya bangunan konvoi tetap bahan T1; donasi tetap T1; pasar /
  inventaris / makan / perang SUDAH menangani tingkat (tidak ada
  perubahan di sana selain yang disebut di atas); `jobs.tier` tidak
  dipakai untuk ini (selalu 1 di lowongan perusahaan — tingkat
  barang bagi hasil mengikuti tingkat perusahaan, bukan lowongan).
- Teks: akhiran " T<n>" hanya ditampilkan bila tingkat > 1
  ("Besi Mentah T3", "Makanan T5") — teks T1 persis seperti dulu.
- Migrasi skema 43 → 44 (`migrateMaterialTiers`, di-renumber saat
  merge karena 43 sudah dipakai fix-queue): `companies.level` +
  `company_stock.tier` + UNIQUE baru. SQLite: tabel company_stock
  dibuat ulang (RENAME → CREATE baru → INSERT SELECT → DROP);
  Postgres: ADD COLUMN + DROP CONSTRAINT lama (nama default
  `company_stock_company_id_commodity_id_key`, dicari dulu lewat
  pg_constraint bila namanya berbeda) + ADD CONSTRAINT baru.
  Idempotent (kolom dicek dulu; constraint baru dibungkus
  try/catch duplicate_object).
- Tes: `test/material-tiers-dom.js` (port 3487), e2e [59],
  pg-verify [44].

## Pilih Tingkat Saat Pendirian Perusahaan (v6.0.31)
Perintah pemilik 29 Nov 2026 10:53 WIB: "perusahaan pas awal dibangun
bisa milih mau langsung T1-5, harga menyesuaikan". Sebelumnya perusahaan
baru selalu mulai tingkat 1 dan naik lewat upgrade bertahap; kini tingkat
awal 1–5 bisa dipilih langsung di form pendirian.

**KOREKSI HARGA (pemilik, 29 Nov 2026 10:55 WIB — rumus awal
×(1+2+…+L) DIBATALKAN karena "1500 emas yang bener aja"):** harga emas
kini **+50 emas per tingkat** — dirikan di tingkat L = biaya pendirian +
50×(L−1): resource/factory (100) → 100/150/200/250/300; light (250) →
250/300/350/400/450; heavy (500) → 500/550/600/650/700. Biaya **upgrade
juga berubah** agar konsisten (kalau tidak, upgrade jauh lebih mahal
dari dirikan langsung dan tidak adil bagi perusahaan lama): naik satu
tingkat = **50 emas FLAT** (bukan lagi biaya pendirian × tingkat tujuan
— aturan v6.0.24 dibatalkan); naik dari level m ke n = 50×(n−m) emas.
Harga dirikan langsung di T-L SAMA PERSIS dengan dirikan T1 lalu upgrade
bertahap (50 emas/tingkat), jadi tidak ada exploit.

- **Bahan konstruksi (pemilik, 29 Nov 2026 10:55 WIB: "bangun
  perusahaan juga perlu bahan mentah"):** mendirikan perusahaan JUGA
  butuh bahan mentah dari inventaris pemain (tingkat 1): **Besi Mentah
  ×10 + Kayu ×10 + Batu Bara ×10 + Bahan Bangunan ×10 PER TINGKAT**
  (Bahan Bangunan masuk sejak v7.0.81, perintah pemilik 3 Des 2026
  17:59 WIB — "tambah kegunaan Bahan Bangunan") — dirikan di tingkat L
  butuh 10×L tiap bahan (T1 = 10, T5 = 50 tiap bahan); naik satu
  tingkat butuh 10 tiap bahan. Dipotong atomik bersama emas dalam satu
  transaksi — bila stok kurang, server menolak (400, pesan "Bahan
  kurang: ...") dan **emas TIDAK ikut terpotong**. Kuartet bahan ini
  pilihan parent sebagai bahan konstruksi; pemilik bisa minta ganti.
  Konstanta: `COMPANY_BUILD_MATERIALS`, `COMPANY_BUILD_MATERIAL_PER_LEVEL
  = 10`, helper `companyBuildMaterials(level)` (game.js).
- Rumus harga di `companyFoundingCost(type, level)` dan
  `companyUpgradeCost(type, level)` (game.js, `COMPANY_UPGRADE_GOLD
  = 50`) — satu sumber kebenaran; client hanya menampilkan harga dari
  server (`founding_costs` [T1–T5] per jenis + `build_materials` +
  `build_material_per_level` di `GET /api/companies`).
- Server: `POST /api/companies` menerima `level` 1–5 (default 1 bila
  tidak diisi). Validasi: integer 1–5, di luar itu → 400; cek saldo emas
  cukup untuk harga tingkat yang dipilih (harga dihitung server, jangan
  percaya angka dari client); potong emas + potong bahan (via `takeItem`
  tingkat 1 di dalam tx yang sama) + buat perusahaan dengan
  `companies.level` = tingkat yang dipilih dalam satu transaksi atomik.
  Respons mengembalikan `{ ok, companyId, level, cost, materials }`.
  `POST /api/companies/:id/upgrade` kini memotong 50 emas + 10× tiap
  bahan konstruksi (atomik juga); respons tambah `cost` + `materials`.
  `GET /api/companies` juga mengirim `upgrade_cost` (= 50) +
  `upgrade_materials` (10× tiap bahan) per perusahaan.
- Client: form pendirian (`#/companies`, `data-found`) mendapat pemilih
  tingkat `#f-level` (5 opsi, masing-masing menampilkan harganya) +
  harga `#f-price` yang berubah langsung saat pilihan diganti (default
  T1) + baris kebutuhan bahan `#f-mats` yang ikut berubah (10×L tiap
  bahan) + catatan singkat bahwa tingkat tinggi langsung menghasilkan
  barang tingkat tinggi. Submit mengirim `level` ke server. Tombol naik
  tingkat di kartu perusahaan kini "NAIK TINGKAT (50 emas + 10× bahan)"
  + baris penjelasan bahan di bawahnya. Bullet "Tingkat perusahaan" di
  panel CARA KERJA diperbarui dengan harga + bahan baru.
- Produksi perusahaan yang didirikan langsung di tingkat tinggi sama
  persis dengan perusahaan yang di-upgrade ke tingkat itu (logika
  produksi bertingkat v6.0.24 sudah menangani `level` — tidak ada
  logika produksi baru di sini).
- Tanpa migrasi skema (kolom `companies.level` sudah ada dari v6.0.24).
- **Dampak ke pemain lama:** perusahaan yang sudah ada TIDAK berubah
  (tetap di tingkatnya), tapi upgrade mereka kini JAUH lebih murah
  (50 emas + bahan per tingkat, dulu 200–2500 emas). Pemain baru butuh
  bahan mentah dulu sebelum bisa mendirikan perusahaan — satu shift
  kerja ADMIN membayar 44× Besi, 44× Kayu, 39× Batu Bara (T1), cukup
  untuk pendirian T1.
- Tes: `test/company-founding-tier-dom.js` (port 3491), e2e [60];
  `test/material-tiers-dom.js` + e2e [59] disesuaikan (biaya upgrade
  200/300 → 50 + bahan; setup diberi Kayu + Batu Bara); semua seksi
  e2e lain yang mendirikan perusahaan diberi bahan konstruksi via
  `seedBuildMaterials`.

## Perbaikan Tombol DIRIKAN Perusahaan (v6.0.43 — bug #37)
Laporan DAMIANEL (PL-000610, Daftar yang Akan Dibenarkan #37): tombol
DIRIKAN Pabrik Sumber Daya "tidak merespons" padahal emas cukup.
Reproduksi (jsdom + server sungguhan, pemain baru emas 500 tanpa bahan):
penolakan server SEBENARNYA bekerja — 400 "Bahan kurang: butuh 10× Besi
Mentah (tingkat 1)..." + toast tampil — tapi pemain tidak pernah sampai
ke sana karena DUA akar masalah klien (tanpa perubahan server/aturan):

1. **Form terbuka di bawah lipatan tanpa scroll.** `#found-form` dirender
   di bawah 4 kartu jenis perusahaan; di HP (grid 1 kolom ≤560px) form
   jatuh jauh di bawah lipatan — layar tampak tidak berubah sama sekali
   saat DIRIKAN diklik. Perbaikan: `scrollIntoView({ behavior: 'smooth',
   block: 'start' })` pada `#found-form` begitu form dibuka (dijaga
   `?.()` + try/catch supaya aman di jsdom).
2. **Alasan penolakan hanya toast 3,5 detik.** Mendirikan juga butuh
   10× Besi Mentah + 10× Kayu + 10× Batu Bara + 10× Bahan Bangunan
   (T1; Bahan Bangunan masuk sejak v7.0.81) dari inventaris —
   pemain baru (paket awal cuma 3× Makanan/Senjata/Tiket) PASTI gagal
   submit, dan syarat itu cuma tertulis kecil di form. Perbaikan:
   form memuat GET /api/inventory saat dibuka dan menampilkan stok
   pemain per bahan ("10× Besi Mentah (punya 0)") + baris peringatan
   ("⚠️ Bahan belum cukup: ... — dapatkan dari kerja ADMIN atau beli
   di Pasar." / "✅ Bahan konstruksi cukup."), diperbarui saat tingkat
   diganti; bila submit tetap gagal, pesannya juga tampil MENETAP di
   dalam form (`#f-error`) selain toast. Tombol tetap aktif — server
   tetap otoritas akhir; gagal baca inventaris → tampil kebutuhan saja.
- Tanpa migrasi skema (tetap 50). Tes: seksi (6) baru di
  `test/company-founding-tier-dom.js` (scrollIntoView tercatat via stub
  di harness; stok 0 + peringatan; pesan menetap; tidak terbuat + emas
  utuh; setelah bahan diisi → terbuat).

## Hapus Perusahaan (v7.0.4, saran LIO)
Saran LIO (tiket SARAN 29 Nov, dibalas DIBACA, disetujui bos 30 Nov 2026
00:26 WIB): "adain fitur hapus perusahaan". **Audit: sebelum ini TIDAK
ADA cara menutup/menghapus perusahaan sama sekali** — jawaban CS lama
"close + dirikan perusahaan baru" tidak bisa dilakukan (tidak ada tombol
maupun endpoint tutup). Dibangun lengkap:
`POST /api/companies/:id/delete` (HANYA pemilik; 404 bila tidak ada,
403 bila bukan pemilik), atomik dalam satu tx: (1) stok bahan perusahaan
(`company_stock`) DIKEMBALIKAN ke inventaris pemilik — bahan itu milik
pemilik karena diisi dari inventarisnya lewat ISI BAHAN; (2) karyawan
(`citizens.job_id` -> lowongan perusahaan ini) dilepas bersih
(`job_id = NULL` + kerja otomatis dimatikan) dan diberi notifikasi
SISTEM "Perusahaan tempatmu bekerja ditutup"; (3) lowongan + stok
dihapus; (4) perusahaan dihapus — urutan penting: `job_id` dibersihkan
dulu supaya tidak ada pekerjaan menggantung. Biaya pendirian TIDAK
dikembalikan. Setelah dihapus pemilik bebas mendirikan perusahaan baru.
Klien: tombol 🗑️ HAPUS di kartu PERUSAHAANKU (hanya pemilik yang
melihatnya) + dialog `confirm()` eksplisit (nama, jumlah karyawan, stok
yang kembali, biaya tidak kembali). Panduan: `perusahaan-15` (total 233).
Tanpa migrasi skema (tetap 50). Tes: suite baru
`test/company-delete-dom.js` (port 3517) + seksi e2e [73].

## Bahasa Inggris — i18n Fase 1 (v6.0.38)
Perintah pemilik 29 Nov 2026 14:29 WIB: "Bahasa Inggris di game" (BIG
UPDATE — dipilih via options: bahasa Inggris di game, bukan laporan
besar berbahasa Inggris). Game selama ini 100% Bahasa Indonesia; kini
ada pilihan bahasa Inggris.

- **Kerangka:** modul baru `public/js/i18n.js`, dimuat SEBELUM app.js
  (urutan script di index.html: guide-data → i18n → app). Kamus
  `I18N_DICT = { id, en }` (332 kunci di fase 1) + helper `t(kunci,
  vars)` — fallback ke teks Indonesia bila kunci belum ada di `en`;
  kunci mentah TIDAK PERNAH ditampilkan ke pemain. `getLang()` /
  `setLang('id'|'en')` + `applyI18n()` (menerapkan `data-i18n` /
  `data-i18n-html` / `data-i18n-ph` / `data-i18n-title` /
  `data-i18n-aria` + kelas aktif pada semua `[data-lang]` +
  `document.documentElement.lang`). Bahasa default `'id'` — pemain yang
  tidak pernah mengganti bahasa melihat tampilan persis seperti dulu.
  Diekspos sebagai `window.I18N` (skrip klasik: `const` tidak menempel
  di window, jadi ekspos eksplisit diperlukan untuk app.js + tes).
- **Penyimpanan (v1): HANYA localStorage** (`parlementer_lang`) —
  TANPA migrasi skema, TANPA kolom users baru. Sinkronisasi preferensi
  per akun ke server = follow-up (butuh kolom users + migrasi).
- **Pemilih bahasa:** (a) Pengaturan → panel "🌐 Bahasa / Language"
  (dua tombol, `.lang-switch-inline`, di paling atas halaman); (b)
  layar landing/login — toggle `.lang-switch` fixed pojok kanan atas di
  dalam `#auth-view`. Ganti bahasa langsung berlaku + tersimpan;
  `setLang` memanggil `rerenderForLang()` di app.js (applyI18n +
  buildNav + renderHUD + route() bila sudah login; bila belum login,
  muat ulang /api/world → renderLandingWorld). Tanpa reload penuh.
- **Cakupan fase 1 (tuntas):** landing pre-login (hero, label statistik
  dunia, CTA, front live, siaran langsung, tiga pilar, penutup, footer),
  form auth (login/daftar/lupa kata sandi + pesan umumnya), menu drawer
  + bottom nav (semua label NAV/BOTTOM_NAV kini KUNCI kamus, bukan
  teks — buildNav() menerjemahkannya lewat `t()` tiap render), dashboard
  (judul panel, label, tombol: starter, perang, voting, event, militer,
  profil, level, energi, kelelahan, makanan, dompet, shift, misi,
  kronik, latihan, wilayah, peta, angka dunia, inventaris, konvoi, skor
  kredit, iklan, bagikan link, donasi, streak, selama-kamu-pergi,
  dilema, komunitas), halaman Pengaturan (panel bahasa, identitas,
  blokir, ganti nama, suara, musik, push, tutorial, akun + toast-nya),
  chrome umum (modal laporkan konten / pengumuman / referral /
  tutorial, HUD aria-label + banner UU + countdown parlemen + banner
  perang, layar loading).
- **Yang BELUM diterjemahkan (batch lanjutan, per bagian):** semua
  halaman selain dashboard + Pengaturan (pasar, partai, parlemen,
  perang, perusahaan, pekerjaan, panduan — isi panduan tetap Indonesia,
  hanya entri "cara ganti bahasa" yang baru); isi dinamis dashboard
  (badan panel misi/kronik/dilema/konvoi/wilayah/peta/angka/inventaris,
  popover energi/kelelahan, teks bonus latihan, label bab/tugas kronik);
  pesan error dari server (teks API tetap Indonesia); nilai alasan
  laporan (fixed list, dikirim ke moderator); teks langkah tutorial
  (dinamis JS); item feed /api/world + kutipan dagang (data server);
  sinkronisasi bahasa per akun ke server (follow-up, butuh migrasi).
- **Panduan:** +1 entri `mulai-11` "Ganti bahasa game (Indonesia /
  English)" (total 221 → 222, guide-massive-dom EXPECTED_ENTRIES 222).
- **Tanpa migrasi skema. Tanpa endpoint baru. Tanpa perubahan harga /
  payout / saldo pemain.**
- Tes (lokal, Node 22, 0 gagal): `test/i18n-dom.js` 35/35 (baru, port
  3505) + e2e 1894/1894 (seksi [66] baru, 8 cek) + landing-glass-dom
  79/79 + conversion-dom 20/20 + guide-massive-dom 30/30 +
  bottom-nav-dom 30/30 + bottom-nav-indicator-dom 23/23 + pg-test 48/48
  (pg-mem) — total 2159 cek. pg-verify TIDAK jalan lokal (Postgres
  hilang dari VM, ECONNREFUSED 5432) — diserahkan ke CI; tidak ada
  perubahan skema di batch ini. Full suite menyusul di GitHub Actions
  (9 job).

## Mode Brutal — Kerja Otomatis Minum Minuman Energi (v6.0.36, skema 49)
- Perintah pemilik 29 Nov 2026 13:55 WIB: satu mode tambahan kerja
  otomatis, "🔥 Brutal" — runner otomatis meminum Minuman Energi dari
  inventaris saat energi < 100 supaya shift penuh tetap jalan.
- Penyimpanan: `citizens.auto_work_mode` TEXT DEFAULT 'normal',
  `auto_work_drinks` INTEGER DEFAULT 0 (kaleng yang diminum runner,
  reset saat aktivasi), `auto_work_brutal_empty` INTEGER DEFAULT 0
  (flag notifikasi kaleng habis, reset saat aktivasi). Migrasi
  `migrateModeBrutal` (skema 46 → 47; di-renumber saat merge karena
  47 juga diklaim rs-regen + donasi-transparansi + ip-multi-account).
- API: `POST /api/jobs/auto-work {on, mode}` — mode 'normal'|'brutal'
  (default 'normal'; nilai lain dinormalisasi ke 'normal'). Ganti mode
  saat aktif HANYA mengubah kolom mode — jendela 24 jam + hitungan
  shift + penghitung kaleng TIDAK direset. Respons + `GET /api/me`
  (`autoWork` + `citizens.energyDrinkQty`) menyertakan mode + drinks.
- Runner (brutal, `src/auto-work.js` langkah 5a): bila mode brutal,
  energi < 100, kelelahan < ambang jeda (10.000), pekerjaan ada:
  minum dari inventaris (tier TERENDAH dulu) sebanyak yang dibutuhkan
  untuk mencapai 100 (tidak melebihi cap, tidak lebih dari yang
  dibutuhkan), tambah `auto_work_drinks`, lalu shift bila energi >= 100.
  Minum dilakukan DALAM bagian terkunci yang sama dengan shift
  (`autoDrinkEnergy` memegang kunci baris warga via FOR UPDATE, pola
  takeItem + update energi dari `POST /api/inventory/drink`).
- Stok = 0: kembali ke perilaku normal (tunggu regen) DAN beri tahu
  pemain SEKALI per aktivasi (flag `auto_work_brutal_empty`):
  "Mode Brutal kehabisan Minuman Energi — kerja otomatis menunggu
  regen. Beli dari ADMIN atau bikin di Pabrik."
- BRUTAL TIDAK PERNAH MEMBELI MINUMAN OTOMATIS — hanya stok
  inventaris; tidak ada emas yang keluar tanpa persetujuan pemain.
  Jeda kelelahan TETAP BERLAKU di brutal (brutal hanya auto-minum;
  tidak bekerja menembus kelelahan).
- Beli dari ADMIN: Minuman Energi dijual SISTEM/ADMIN seharga 0,10
  emas/kaleng via `POST /api/shop/energy-drink` yang sudah ada (emas
  dipotong atomik, stok tanpa batas, kaleng masuk tier 1). TIDAK ADA
  listing pasar admin terpisah. UI: label "Beli dari ADMIN — 0,10
  emas/kaleng" di seksi beli Inventaris DAN di panel kerja otomatis
  (lengkap dengan stok kaleng pemain).
- Bikin di Pabrik: 'Minuman Energi' pilihan ketiga `FACTORY_PRODUCTS`
  (Bahan Bangunan, Senjata, Minuman Energi) — dipilih lewat alur ganti
  produk perusahaan yang sudah ada (sejak v6.0.24). Resep: Gandum
  Mentah 2× per unit di T1, skala × tingkat (2/4/6/8/10 — cerminkan
  pola Besi pabrik; `productionInputsForProduct(type, product, level)`
  di game.js adalah satu sumber kebenaran resep per produk). Output
  tetap `DAILY_PRODUCTION.factory` = 10/hari, bertingkat = tingkat
  pabrik, mengalir lewat jalur produksi/stok perusahaan yang sama
  (`company_stock.tier`).
- Minum tier-terendah-dulu: `POST /api/inventory/drink` memakai
  kaleng tier terendah yang tersedia dulu (T1 → T5), +1 energi per
  kaleng apa pun tiernya — tier TIDAK mengubah efek minuman. Endpoint
  beli tetap menambah tier 1.
- Panduan: kerja-14 (mode brutal) + perusahaan-14 (pabrik minuman);
  kerja-13 menyebut beli dari ADMIN. Total panduan 219 → 221.
- Tes: `test/mode-brutal-dom.js` (port 3502), e2e [68],
  pg-verify [49] (+ kaskade asersi skema 48 → 49).

## Penegakan Hukum + Transportasi (v7.0.1, skema 50)
- Perintah pemilik 29 Nov 2026 22:39 WIB: BIG UPDATE 7.0.0 — korupsi,
  KPK, polisi, Dirjen Pajak, pajak atas SEMUA pendapatan, mobil,
  pesawat. Branch ini berisi SISTEMNYA; UI overhaul visual ada di
  branch `ui-overhaul-7` (parent yang menggabungkan + menomori akhir).
- ATURAN MUTLAK: TIDAK ADA penangkapan atau penyitaan tanpa persetujuan
  admin. Pengajuan (tangkap/sita) hanya masuk antrean `menunggu` di
  `law_requests`; yang memberlakukan hanyalah
  `POST /api/admin/law/requests/:id/decision` (`adminOnly` + `logAction`).
  Pelanggaran aturan ini = gagal total. Semua aksi penegakan tercatat
  (`corruption_acts`, `treasury_tx`, `admin_actions` via `logAction`).
- Pekerjaan penegak hukum (`LAW_JOBS`, `src/game.js`): Polisi (gaji
  Rp55/shift), Agen KPK (Rp70), Petugas Pajak (Rp60). Syarat Level ≥5
  (`LAW_JOB_MIN_LEVEL`), 20 kursi per lowongan per wilayah
  (`LAW_JOB_SEATS`), satu lowongan per wilayah × peran (51 lowongan,
  `ensureLawJobs` di `src/db.js`, idempotent tiap boot). Gaji dibayar
  NEGARA/sistem (`salary_type: 'state'`, `company_id` NULL — cabang
  `'state'` di `performShift`, pola upah ADMIN; pajaknya masuk kas
  negara). Peran dibaca dari `jobs.kind` (`lawJobKindOf`), bukan judul.
- Korupsi (`POST /api/law/corrupt`, hanya pejabat negara — presiden,
  menteri, anggota parlemen, `officialRole`): mengambil kas negara
  (`treasury_usd`) ke Rupiah pribadi. Cap per aksi = min(5% kas negara,
  Rp50.000) — `CORRUPT_MAX_PCT = 0.05`, `CORRUPT_MAX_USD = 50000`;
  jeda 24 jam (`CORRUPT_COOLDOWN_MS`); peluang ketahuan langsung 30%
  (`CORRUPT_DETECT_CHANCE`) — bila ketahuan, semua Agen KPK negara itu
  diberi notifikasi. Setiap aksi tercatat di `corruption_acts` +
  `treasury_tx` (kind `korupsi`); jejak tidak bisa dihapus pemain.
  Alasan angka: 5%/Rp50.000 cukup terasa bagi pelaku tapi tidak bisa
  menguras kas dalam sekali jalan; 30% membuat korupsi berisiko tanpa
  membuatnya mustahil.
- KPK (`GET /api/law/corruption`, `POST /api/law/audit`): KPK + Polisi
  melihat jejak TERUNGKAP negaranya; pejabat melihat aksinya sendiri.
  Audit Kas (hanya Agen KPK): biaya 20 energi + jeda 12 jam per agen
  (`LAW_AUDIT_ENERGY_COST`, `LAW_AUDIT_COOLDOWN_MS`) — mengungkap SATU
  jejak tersembunyi (acak) bila ada. Alasan: audit tidak gratis supaya
  KPK tidak membongkar semua jejak sekaligus tanpa usaha.
- Penangkapan (`POST /api/law/arrest`, Polisi/KPK; target HARUS satu
  negara dengan pemohon; alasan min 10 karakter; `corruption_act_id`
  opsional harus milik target + negara yang sama; satu pengajuan
  'menunggu' per target per jenis): HANYA pengajuan. Admin menyetujui →
  target dipenjara 24 jam (`JAIL_DURATION_MS`); menolak → tidak terjadi
  apa-apa. Penjara (`citizens.jailed_until`): tidak bisa kerja/shift,
  melamar, chat, pasar (beli/jual/order), atau bepergian — gate
  `requireNotJailed` (diekspor `src/api-law.js`, satu sumber) di
  shift/apply/market/travel (`api-core.js`) + chat (`api-civic.js`).
  Admin membebaskan lebih awal via `POST /api/admin/law/release`.
- Penyitaan (`POST /api/law/seize`, hanya Petugas Pajak; target satu
  negara; jumlah 1–Rp100.000, `SEIZE_MAX_USD`; alasan min 10 karakter):
  HANYA pengajuan. Admin menyetujui → yang disita = min(jumlah yang
  diminta, saldo Rupiah target saat disetujui) → masuk KAS NEGARA tempat
  pemohon berdiri (`country_id` pengajuan). KPK bersifat per-negara.
- Dirjen Pajak — pajak atas SEMUA pemasukan (`applyIncomeTax` di
  `src/api-civic.js`, dipakai DI DALAM tx yang sama dengan pemberian
  pemasukan; tarif = tarif pajak penghasilan NEGARA penerima
  `getIncomeTaxRate` — sama seperti gaji shift & penjualan pasar,
  termasuk diskon ideologi + event Pasar Bergairah; tanpa negara = 0%):
  gaji shift Rupiah (fixed/state — jalur lama `recordTreasury`), upah
  natura ADMIN + bagi hasil (senilai Rupiah-nya), penjualan pasar
  (sudah ada — `paySellerTax`), keuntungan perusahaan (terealisasi
  sebagai barang → terjual di pasar → kena pajak di sana; TIDAK ada
  penarikan profit tunai terpisah), hadiah misi harian, hadiah Kronik,
  pasokan harian, komisi share, bonus referral. Pajak TIDAK PERNAH
  membuat saldo negatif: potongan = min(pajak terutang, saldo yang ada).
  TIDAK kena pajak (dengan alasan): penukaran valas FX (tukar aset,
  bukan penghasilan), hadiah iklan/banner + emas harian Premium
  (micro-reward promosi ≤ beberapa emas/hari). Tarif dasar 0–5% dan
  ideologi TIDAK diubah.
- Mobil (`POST /api/shop/car`, 500 emas — `CAR_PRICE_GOLD`): beli sekali,
  selamanya. Bepergian antar wilayah DALAM SATU PULAU tanpa tiket, hanya
  Bensin (Rp10.000/unit, `FUEL_BENSIN_PRICE_RP`) atau Pertamax
  (Rp18.000/unit, `FUEL_PERTAMAX_PRICE_RP` — 25% lebih cepat, waktu
  tempuh ×0,75, `carTravelMinutes` + `PERTAMAX_SPEED_MULT` di
  `src/game.js`; perintah pemilik 14:17 WIB 30 Nov 2026, v7.0.26).
  Pesawat (`POST /api/shop/plane`, 2000 emas — `PLANE_PRICE_GOLD`,
  4× mobil): bepergian KELUAR PULAU tanpa tiket, hanya Avtur (Rp23.315/unit,
  1 liter, harga dunia nyata per 1 Nov 2026 — Kemenhub,
  `FUEL_AVTUR_PRICE_RP`). Bahan bakar dibeli pakai Rupiah via
  `POST /api/shop/fuel {kind, qty}` (kind bensin/pertamax/avtur, 1–1000
  unit), masuk inventaris tier 1. Konsumsi 1 unit per 5 menit perjalanan
  AKTUAL, dibulatkan ke atas (`fuelUnitsForMinutes`) — perjalanan 2–30
  menit = 1–6 unit; Pertamax juga menghemat bahan bakar di perjalanan
  panjang (20 mnt: Bensin 4 unit, Pertamax 15 mnt = 3 unit). Waktu
  tempuh mengikuti aturan travel yang sudah ada (`travelMinutesFor` +
  5 menit bila Badai Besar). Bahan bakar habis = tidak bisa jalan sampai
  isi lagi. Pemilihan bahan bakar: `POST /api/regions/travel
  {region_id, mode: 'mobil', fuel: 'bensin'|'pertamax'}` (default
  bensin; fuel tidak dikenal ditolak 400); klien menampilkan dua tombol
  di peta + halaman wilayah. Alasan harga: mobil ≈ 5 hari Premium
  (barang mewah yang masuk akal untuk pemain aktif); pesawat barang
  termahal di game; Bensin Rp10.000–60.000/trip, Pertamax
  Rp18.000–108.000/trip (bayar kecepatan), Avtur Rp23.315–139.890/trip membayar
  kemudahan antar-pulau. Catatan tampilan: bilah progres perjalanan di
  `/api/me` (totalMs) dihitung dari rumus Bensin, jadi progres Pertamax
  mulai dari ~25% — jam tiba tetap benar; disengaja, tanpa migrasi skema.
- Pengelompokan pulau (`REGION_ISLAND`, `regionIslandOf` di `src/game.js`
  — satu sumber kebenaran): Jawa (Jakarta, Jabar, Jateng, Jatim),
  Sumatera (Sumut, Sumbar, Sumsel), Kalimantan (Kalbar, Kaltim, Kalsel),
  Sulawesi (Sulsel, Sulut), Nusa Tenggara (NTB, NTT); Kepulauan Riau,
  Bali, Papua masing-masing pulau sendiri. Dikirim ke klien di
  `GET /api/regions` + `GET /api/regions/:id` (field `island`).
- Skema 50 (`migrateLawEnforcement`, idempotent): tabel
  `corruption_acts` (official_id, country_id, amount_usd > 0, detected,
  created_at) + `law_requests` (kind tangkap/sita, target_id,
  requester_id, country_id, corruption_act_id, amount_usd, reason,
  status menunggu/disetujui/ditolak, decided_at/by); kolom citizens
  `has_car`, `has_plane`, `jailed_until`; kolom jobs `kind`;
  komoditas Bensin (Rp10.000) + Pertamax (Rp18.000) + Avtur (Rp23.315)
  kategori Perjalanan (seed + `runDataFixups` tiap boot untuk DB lama).
  CHECK constraints law_requests kind/status + corruption_acts amount di
  `CHECK_CONSTRAINTS`.
- API ringkas (`src/api-law.js`, didaftar di `src/app.js` via
  `registerLaw`): `GET /api/law/status`, `POST /api/law/corrupt`,
  `GET /api/law/corruption`, `POST /api/law/audit`,
  `POST /api/law/arrest`, `POST /api/law/seize`,
  `GET /api/law/requests`, `POST /api/shop/car|plane|fuel`,
  `GET /api/admin/law/requests`,
  `POST /api/admin/law/requests/:id/decision`,
  `POST /api/admin/law/release`. `/api/me` + `vehicles`/`jailedUntil`;
  travel `POST /api/regions/travel {mode: tiket|mobil|pesawat}`.
- UI: halaman `#/law` (menu POLITIK → Penegakan Hukum) — kendaraan,
  bahan bakar, korupsi (pejabat), jejak korupsi + audit (KPK),
  pengajuan tangkap/sita, antrean admin + bebaskan tahanan; tombol
  travel 🚗/✈️ di panel peta + detail wilayah (mode dikirim ke travel);
  lowongan hukum di `#/jobs` (chip ⚖️ + label 'Gaji negara'). i18n:
  `nav.law` + `law.*` (id + en). Panduan: kategori baru `hukum`
  (hukum-01..09); ekonomi-02 (19 komoditas), ekonomi-09 (daftar
  pemasukan kena pajak), ekonomi-19 (alternatif kendaraan).
  Total panduan 223 → 232.
- Tes: `test/law-dom.js` (port 3516), e2e [72]. Catatan penomoran:
  seksi e2e [73] sudah dipakai branch xp-boost-1-9 — [72] di sini
  bebas, tidak tabrakan.
## Lag Scroll di HP — Kompresi Tanpa Mengurangi Kualitas (v7.0.2)
- **Perintah pemilik 30 Nov 2026 00:10 WIB (screenshot #/chat): "benerin, web nya terlalu berat (lag saat digeser) benerin kompresi tanpa mengurangi kualitas". LIO di #/chat 00:09 WIB: "kaya serasa berat pas geser". Kelas bug performa — prioritas tinggi.**
- **Diagnosa (diukur, bukan ditebak):**
  - (a) `backdrop-filter` glass v7.0.0 adalah penyebab utama. Elemen di DALAM container yang di-scroll memaksa GPU me-blur ulang backdrop-nya tiap frame scroll: `.msg-bubble` blur(8px) × sampai 200 pesan di #/chat (CHAT_MAX_RENDERED = 200), `.chip`/`input`/`select`/`textarea` blur(8px), `.hud-icon`/`.crate-btn`/`.btn-ghost`/`.hud-pill` blur(10px). Chrome tetap (.hud/.bottom-nav/.drawer 18px) + permukaan besar tunggal (.chat-column/.cs-panel 16px, .chat-input/.toast/.music-mini 14px, .landing-stat 12px, .modal-overlay 8px) hanya beberapa permukaan — bukan penyebab utama.
  - (b) Gambar latar 12 file = 1.774.754 byte (1000–1200 px, sudah optimal). Diukur: re-encode JPEG q75 progressive = +6,2% LEBIH BESAR; WebP q80 = +11,4% LEBIH BESAR (PSNR 34–47 dB). Artinya file asli sudah dikompresi optimal (kemungkinan mozjpeg) — recompress TIDAK dilakukan. `qris-donasi.jpg` (217.781 byte) TIDAK disentuh sama sekali: donasi-dom mengunci ukuran byte persis (integritas QR pembayaran pemilik) dan file itu hanya dimuat di #/donasi, bukan di scroll. `og-image.jpg` tidak dimuat di aplikasi (hanya scraper) — dibiarkan.
  - (c) Preload: `preloadPageBgs()` memuat 12 latar (~1,77 MB unduh + ~50 MB bitmap hasil decode) 1.200 ms setelah boot — di HP 4g pun semua 12 dimuat; hanya koneksi lambat yang dibatasi 3 inti (v6.0.33).
  - (d) Render chat sudah efisien: muat awal TIDAK dianimasikan, polling hanya mengikat tombol pesan baru (v6.0.33), cap DOM 200 pesan. Bukan penyebab.
- **Perbaikan (tampilan akhir tetap glass 7.0.0):**
  - `backdrop-filter` DICABUT dari `.msg-bubble`, `input/select/textarea`, `.chip`, `.btn-ghost`, `.hud-icon/.crate-btn`, `.hud-pill` — semuanya tetap tampak kaca lewat gradasi + border + shadow yang sudah ada. Chrome tetap, kolom chat/input/toast/panel CS/stat landing tetap blur.
  - HP (≤560px): token `--glass-blur` ditimpa jadi `blur(10px) saturate(1.25)` lewat `@media` di akhir seksi v7 — `.chat-column`/`.cs-panel` turun 16px → 10px hanya di HP; desktop tidak berubah. Hanya token yang ditimpa supaya asersi desktop tetap berlaku.
  - Preload: layar kecil (innerWidth ≤ 560) juga hanya memuat 3 latar inti (city/night/market ≈ 433 KB) — hemat ~1,34 MB unduh + ~37 MB decode di HP; latar lain tetap dimuat saat dibutuhkan via crossfade `applyPageBg`.
- Tanpa migrasi skema (tetap 50). Tanpa ubah aturan main/harga/data pemain/label/rute. Tes: seksi (9) baru di `test/ui-overhaul-dom.js` (port 3508) — gelembung/ikon tanpa backdrop-filter, HP menurunkan token, preload dibatasi di layar kecil; asersi (5)/(6) diperbarui mengikuti desain baru.

## Menu Freelance — Brand Ambassador (v7.0.6, skema 51)
- Perintah pemilik 30 Nov 2026 00:27 WIB: brand ambassador punya menu
  sendiri bernama "Freelance" di luar panel Ambassador — lengkap dengan
  link mereka + kata-kata template, yang belum ambassador bisa apply,
  admin bisa menyetujui/menolak, admin bisa membagikan link freelance
  dengan template "cari uang dengan jadi brand ambassador PARLEMENTER".
- AUDIT sistem lama (tidak ada yang diubah dari sistem klik/komisi):
  peran `users.is_brand_ambassador` hanya diberikan admin lewat
  `POST /api/admin/roles` (tidak ada cara apply); link = link share
  `/s/<share_code>` (dibuat `ensureShareCode` saat buka #/share);
  klik valid = +Rp10 ke `citizens.ambassador_rp` (BA_CLICK_RP) +
  +10 emas share (maks 200 emas/hari); anti-bot: UA bot/crawler/
  headless, ≥10 klik/IP/jam kalender, jeda <5 detik, 1 klik valid/
  IP/hari (klik tidak valid TETAP dicatat di `ambassador_clicks`
  + alasan); penarikan via `POST /api/ambassador/withdraw` (pending →
  admin tandai dibayar, potong saldo atomik) + WhatsApp; statistik di
  `GET /api/ambassador/me` + panel #/share; admin di #/admin/roles
  (`GET /api/admin/ambassadors`, ringkasan + penarikan).
- Data (skema 50→51, migrasi `migrateFreelanceApplications`):
  tabel baru `ambassador_applications` (user_id, citizen_id, reason
  NOT NULL, social NULL, status pending/approved/rejected,
  created_at, decided_by, decided_at, admin_note) + indeks
  (status, created_at). BUKAN `mod_requests`: antrean itu khusus
  usulan moderator (ban/draf/balasan kritik) — pengajuan freelance
  punya alur + efek sendiri (grant peran). CHECK status di
  `CHECK_CONSTRAINTS` (ck_amb_apps_status).
- API (`src/freelance.js`, `registerFreelance` di `src/app.js`):
  `GET /api/freelance` (status ambassador + link/statistik bila
  ambassador + pengajuan terakhir); `POST /api/freelance/apply`
  {reason 10–500 karakter, social ≤120 opsional} — ditolak bila admin
  / sudah ambassador / masih ada pengajuan pending; yang pernah
  ditolak BOLEH apply lagi. `GET /api/admin/freelance-applications`
  (?status=pending|approved|rejected|all, default pending);
  `POST /api/admin/freelance-applications/:id/approve` — tx: harus
  pending; pelamar bukan admin + bukan diri admin peninjau (400 bila
  user_id pengajuan = admin — defense-in-depth) + belum ambassador;
  pastikan share_code ada (salinan ensureShareCode di dalam tx);
  `is_brand_ambassador = 1` + status approved + `logAction`
  (freelance_approve) + notifikasi ADMIN ke pelamar;
  `POST .../:id/reject` {note ≤300} — status rejected + `logAction`
  (freelance_reject) + notifikasi sopan (boleh apply lagi).
  TIDAK ADA pemberian emas/item otomatis dari fitur ini.
- UI: rute `#/freelance` (menu EKONOMI → Freelance (ikon SVG 'coins'), setelah
  Bagikan Link) — ambassador: link + salin, statistik (saldo Rp,
  klik valid/tidak valid, rupiah didapat), tarik dana (jalur
  `/api/ambassador/withdraw` yang sama), 4 template kata-kata promo
  siap salin (konstanta `FREELANCE_TEMPLATES`, {link} diganti link
  ambassador saat disalin); non-ambassador: pitch + form apply /
  panel "sedang ditinjau" / panel ditolak + form apply lagi.
  Panel admin #/admin/roles: seksi "📣 PENGAJUAN FREELANCE" (Setujui/
  Tolak + catatan) + blok "🔗 BAGIKAN LINK FREELANCE" (link
  `#/freelance` + template admin `FREELANCE_ADMIN_TEMPLATE` siap
  salin: "Mau cari uang jajan cuma dari HP? Jadi Brand Ambassador
  PARLEMENTER aja ..."). i18n: `nav.freelance` (id + en). Panduan:
  sosial-16 (total 233 → 234).
- Tes: `test/freelance-dom.js` (port 3519), e2e [74] (hapus-perusahaan
  sudah memakai [73]; xp-boost-1-9 juga mengklaim [73] — ia renumber nanti),
  pg-verify [51]. Catatan penomoran: klaim awal 7.0.2 BERTABRAKAN
  dengan lag-kompresi (7.0.2, sudah LIVE saat rebase 00:55 WIB 30 Nov) —
  renumber jadi 7.0.6 (merge setelah drawer-redesign 7.0.5). Seksi pg-verify skema 50 (hukum-7)
  memang tidak ada di file itu (celah lama) — seksi baru memakai
  nomor skema ([51]) supaya konsisten dengan [46]–[49].
## Overlay Kronik di Dashboard (v6.0.40)
- Perintah pemilik 29 Nov 2026 19:40 WIB: "kronikmu wajib diselesaikan,
  jadi overlay nya muncul" — prioritas setelah prioritas lain (antre di
  belakang overlay pemilu, buka-cepat pemilu, produksi-energi, dan misi
  harian chat).
- Masalah yang diselesaikan: kartu KRONIKMU di dashboard punya tombol
  "LEWATI PELATIHAN (TANPA HADIAH)" yang menyembunyikan kartu SELAMANYA
  (localStorage `parlementer_kronik_hide`) — pemain bisa menyembunyikan
  Kronik lalu tidak pernah melihatnya lagi (pola "clueless" v5.7.1).
- Keputusan desain ("wajib"): overlay adalah pengingat WAJIB, bukan kartu
  yang bisa disembunyikan permanen. Overlay TIDAK membaca
  `parlementer_kronik_hide` sama sekali — pemain yang pernah menekan
  LEWATI tetap melihat overlay selama masih ada babak yang belum selesai
  atau hadiahnya belum diklaim. Tombol LEWATI di kartu tidak diubah
  (tetap hanya menyembunyikan kartu).
- Tampil: kartu di atas dashboard (`#kronik-overlay-slot`, sebelum
  `#dash-starter`) bila ada babak dengan `done < total` ATAU sudah selesai
  tapi `claimed === false`. Isi: babak aktif pertama (judul + "Babak {ROMAN}"),
  progres `{done}/{total} tugas`, hadiah `+{reward} emas` (plus baris
  "Babak selesai — klaim hadiahmu!" bila done penuh tapi belum diklaim),
  CTA "Lanjutkan Kronik" → `#/chronicle`.
- Tutup (X): hanya sesi ini — `dismissedChronicleOverlays` adalah `Set`
  di memori (bukan localStorage), pola yang sama dengan overlay pemilu.
  Reload/login berikutnya overlay muncul lagi selama kondisinya masih aktif.
- Data: `GET /api/chronicle` yang sudah ada, diambil SENDIRI oleh
  `maybeShowChronicleOverlay()` — bukan memakai fetch kartu
  `#kronik-card`, karena saat kartu disembunyikan fetch kroniknya dilewati
  (`kronikHidden ? Promise.resolve() : api(...)`). Tidak ada endpoint baru.
  Gagal fetch = slot tetap kosong (tanpa overlay palsu). Tidak pernah
  memblokir login/dashboard. Murni tampilan + navigasi: aturan, tugas,
  hadiah, dan tombol LEWATI tidak diubah.
- i18n: kunci `dash.kronikOverlay.*` (id + en, 7 kunci) — judul, babak,
  progres, hadiah, klaim-siap, CTA, tutup.
- Panduan: harian-14 (Overlay Kronik: wajib diselesaikan). Total 235 → 236.
- Tes: `test/kronik-overlay-dom.js` (port 3513), e2e [76].

## Minuman Energi Tanpa Batas Maksimal Pembelian (v7.0.12, perintah pemilik 22:14 WIB 29 Nov)

- Vincent minta maks beli naik 100 → 1000; bos putuskan TIDAK ADA MAKSIMALNYA sama sekali.
- `POST /api/shop/energy-drink` (`src/api-core.js`): validasi lama `qty < 1 || qty > 100` → hanya `qty < 1` (bilangan bulat, minimal 1). Pesan error jadi 'Jumlah minimal 1 kaleng.' Harga tetap `ENERGY_DRINK_PRICE_GOLD` = 0,10 emas/kaleng; emas dipotong atomik bersyarat (`UPDATE ... WHERE gold >= cost`, gagal → 400) — saldo tetap membatasi pembelian. Tanpa migrasi skema.
- UI Inventaris (`public/js/app.js`): input `#drink-buy-qty` kehilangan atribut `max="100"` (tetap `min="1"`).
- Panduan `kerja-13` diperbarui di tempat: "tanpa batas maksimal pembelian" (jumlah panduan tetap 223).
- TIDAK diubah (sengaja, di luar lingkup): `POST /api/inventory/drink` tetap membatasi qty eksplisit 1–100 per panggilan minum (minum tanpa qty = sampai penuh, tanpa batas); `addItem` + skema inventaris tidak punya cap jumlah per item (hanya `CHECK qty >= 0`) — inventaris bisa menampung ribuan kaleng.
- Tes: e2e seksi (d) [20] + (e) [68] — beli 101 kaleng kini SUKSES (10,1 emas), beli 1000 kaleng sekaligus SUKSES (100 emas), beli 10000 kaleng dengan emas 900 tetap 400 (saldo tidak cukup), qty 0/-5 tetap 400; stok inventaris + sisa minum disesuaikan (111 kaleng, sisa 110).

## Leaderboard Chat Harian (v7.0.14, skema 54)

Perintah pemilik 29 Nov 2026 14:36 WIB: "tambahkan leaderboard chat,
yang chat paling banyak (bukan spam) dapet 300 gold, 200 gold dan 100
gold (juara 1, 2, 3)".

**KOREKSI DESAIN (pemilik, 29 Nov 2026 14:39 WIB — "harian bro itu,
gada batas pesan, asal pesan nya real"):** periode MINGGUAN →
**HARIAN** (reset 00:00 WIB); **cap 100 pesan/hari DIHAPUS** (tidak ada
batas atas jumlah pesan); hadiah 300/200/100 emas diberikan SETIAP HARI
untuk juara hari kemarin; syarat juara minimal **10 pesan
terhitung/hari** (bukan 20/minggu). Anti-spam lain tetap.

- **Cakupan:** v1 = chat global (`room='global'`, route `#/chat`) saja.
  Chat partai/DM tidak dihitung (follow-up).
- **Penghitungan (`countChatForLeaderboard` di
  `src/chat-leaderboard.js`, dipanggil di dalam transaksi kirim pesan
  yang sama di `src/api-civic.js` — atomik):** pesan terhitung bila ≥5
  karakter (setelah trim), ≥30 detik sejak pesan terhitung sebelumnya
  dari pemain yang sama, teks yang sama persis dari pemain yang sama
  dalam 1 jam TIDAK dihitung lagi, admin (`users.is_admin`) dan pemain
  ter-ban (`users.is_banned`) tidak dihitung. Pesan tetap terkirim
  normal — hanya penghitungannya yang disaring. Tanpa batas jumlah
  pesan.
  - **Perangkap self-duplikat (bug yang ditemukan saat debug):** cek
    duplikat MENCARI di `chat_messages` — pesan yang baru dimasukkan
    dalam tx ini punya `created_at` < `now` helper (Date.now()
    dipanggil milidetik setelah INSERT) sehingga menemukan dirinya
    sendiri sebagai duplikat dan pesan pertama TIDAK PERNAH terhitung.
    Perbaikan: cek duplikat mengecualikan id pesan yang baru dimasukkan
    (`excludeId`, `AND id <> ?`).
  - **Perangkap kolom banned:** `is_banned` ada di tabel `users`,
    BUKAN `citizens` — query leaderboard yang memakai `c.is_banned`
    500 di DB segar. Semua cek banned/admin membaca dari `users`.
- **Data (skema 49 → 50, `migrateChatLeaderboard` di `src/db.js`):**
  `chat_day_counts` (user_id, day_start DATE WIB, count,
  first_counted_at, last_counted_at, UNIQUE(user_id, day_start)) +
  `chat_day_rewards` (day_start, user_id, rank, gold, granted_at,
  UNIQUE(day_start, rank) + UNIQUE(day_start, user_id)). Tie-break:
  count DESC, first_counted_at ASC (yang lebih dulu mencapai jumlah itu
  menang).
- **Hadiah (`grantChatDayRewards` di `src/chat-leaderboard.js`,
  dipanggil dari `maybeTick` di `src/tick.js` — BUKAN dari
  `runDailyTick`):** tiap request `/api/` memicu maybeTick; bila ada
  hari yang sudah berakhir dan belum ada baris hadiahnya, top 3 hari itu
  (syarat ≥10 pesan) dapat 300/200/100 emas + notifikasi HADIAH ("🏆
  Juara #N Chat Kemarin!") dalam SATU transaksi per hari. Idempotent
  lewat `chat_day_rewards` (tick kedua tidak grant lagi; UNIQUE ganda
  sebagai pengaman kedua). Hari tanpa yang memenuhi syarat: tidak ada
  hadiah, tidak ada baris. Peringkat kosong tidak diisi.
  - **Kenapa di maybeTick, bukan runDailyTick:** tick harian hanya jalan
    1×/hari-game — bila sudah jalan hari ini, hadiah kemarin tidak akan
    pernah diberikan sampai rollover berikutnya (ketahuan di e2e: seksi
    [70] gagal 9 cek karena tick harian sudah jalan sebelum seed).
    Grant ini ringan + idempotent, jadi aman dipanggil tiap request —
    pemenang diganjar sedekat mungkin dengan 00:00 WIB.
- **Tampilan (`ROUTES.chat`, `#/chat`):** seksi "🏆 LEADERBOARD CHAT —
  HARI INI" di atas daftar pesan: Top 10 hari berjalan (medali
  🥇🥈🥉, nama + gelar, jumlah pesan), teks aturan singkat (harian,
  reset 00:00 WIB, hadiah 300/200/100, anti-spam), juara kemarin (nama
  + peringkat + hadiah). Bila kosong: "Belum ada chat hari ini" yang
  jujur. Endpoint `GET /api/chat-leaderboard` (butuh login, bukan
  admin-only): `{ day, top[10], yesterday: { day, winners[3] } }` —
  hanya nama/gelar/jumlah yang memang tampil publik di chat.
- **Rute (koreksi audit):** brief awal menyebut `#/global` — itu
  halaman Pasar Global. Chat global adalah route `#/chat` (room
  `'global'`).
- **Panduan:** entri baru `sosial-16` (cara kerja + aturan anti-spam +
  hadiah) — total panduan 222 → 223.
- **Tes:** `test/chat-leaderboard-dom.js` (port 3506, 47 cek: hitung
  anti-spam, grant + idempotensi + tie-break, admin/banned, tampilan +
  state kosong) + e2e seksi [70] (30 cek) + pg-verify seksi [50]
  (migrasi 49→50, UNIQUE, idempotensi — Postgres lokal hilang dari VM,
  dicover CI) + guide-massive-dom 30/30.
## Panduan Panah Kronik (v7.0.15, 30 Nov 2026, perintah pemilik 05:35 WIB)
- Perintah pemilik: "saat pemain menekan tombol 'Selesaikan Kronikmu', pemain DIBAWA ke bagian Kronik yang belum selesai dan DIPANDU overlay panah sampai tugas itu selesai — langkah demi langkah, bukan sekadar dilempar ke halaman #/chronicle."
- Tombol "Selesaikan Kronikmu" (`data-kronik-guide="1"`, label `t('dash.kronikGuide.cta')`) menggantikan CTA overlay lama "Lanjutkan Kronik" (`dash.kronikOverlay.cta` tetap ada sebagai kunci lama, tidak dipakai lagi di overlay) dan ditambahkan di tiga tempat: overlay Kronik (`maybeShowChronicleOverlay`), kartu Kronik dashboard (hanya bila masih ada tugas belum selesai atau hadiah belum diklaim), dan halaman #/chronicle (bila masih ada pekerjaan). Menekan tombol MEMULAI panduan (`startKronikGuide`, `public/js/app.js`) — klik didelegasikan di listener klik dokumen (`[data-kronik-guide]`), jadi tombol di halaman mana pun bekerja.
- Mesin panduan (`KRONIK_GUIDE_TASKS` + `startKronikGuide` / `advanceKronikGuide` / `showKronikGuidePoint` / `showKronikGuideExplain` / `endKronikGuide`, semua di `public/js/app.js`): ambil GET /api/chronicle → tugas pertama yang BELUM selesai (urut babak) → navigasi ke route tugas (`location.hash`) → tunggu elemen target muncul (poll 250 ms, maks 8 dtk) → tunjuk: lapisan gelap `#kronik-guide-layer` (klik tembus — target tetap bisa ditekan) + panah berdenyut `#kronik-guide-arrow` (animasi `kronikGuideBounce`) + gelembung `#kronik-guide-bubble` berisi "Babak X · <judul tugas>" + tombol "Lewati panduan" (`[data-kg-skip]`). Target diangkat di atas lapisan (`z-index: 9001`) + outline emas `.kronik-guide-target`. Polling GET /api/chronicle tiap 2 dtk: tugas selesai → otomatis lanjut ke tugas belum selesai berikutnya; babak selesai → panah menunjuk tombol KLAIM +hadiah (`[data-chronicle="N"]`) di #/chronicle; semua babak selesai + diklaim → gelembung ucapan selesai lalu panduan berakhir. "Lewati panduan" menghentikan kapan saja (session saja — `parlementer_kronik_hide` TIDAK disentuh; overlay Kronik biasa + tombol X + "LEWATI PELATIHAN" tetap seperti semula).
- Tugas pasif / tanpa target langsung TIDAK ditunjuk ke tempat kosong: gelembung penjelasan di tengah layar (tanpa panah) + tombol "Lanjut ke tugas berikut" (`[data-kg-next]`). Pasif: level5 (belum Level 5 — "Capai Level 5 dulu lewat kerja & misi"); vote (tidak ada pemilu/voting aktif — bila ada, panah menunjuk `[data-pvote],[data-evote]` di #/elections lalu `[data-vote]` di #/parliament); attack (tidak ada perang aktif — bila ada, panah menunjuk `[data-goto^="#/war/"]` di #/war lalu `[data-attack]` di detail perang, atau `[data-goto^="#/regions/"]` bila belum di garis depan); law (belum bisa mengusulkan — cek GET /api/parliament `isMp`; bila bisa, panah menunjuk `#btn-law` di #/parliament). Target tidak ditemukan setelah 8 dtk → gelembung penjelasan + tombol "Lanjut ke tugas berikut" (teks `dash.kronikGuide.notFound`).
- Pemetaan tugas → target (terverifikasi di kode): claim → #/dashboard `#btn-crate`; job → #/jobs `[data-apply]`; shift → #/jobs `#btn-shift:not([disabled])`; train → #dashboard `[data-train]:not([disabled])`; eat → #dashboard `#dash-food [data-eat]:not([disabled])`; map → #/map `#big-map`; market → #/market `[data-buy]`; buy → #/market `[data-buy]`; sell → #/market `#btn-sell` (PAJANG PENAWARAN); country → #/country `#page.panel` (server menandai saat halaman dimuat); travel → #/regions `[data-travel]`; chat5 → #/chat `#chat-text`; company → #/companies `[data-found]`; fx → #/fx `#btn-mint`; party → #/parties `[data-join]`; law → #/parliament `#btn-law`; vote → #/elections `[data-pvote],[data-evote]` lalu #/parliament `[data-vote]`; attack → #/war `[data-goto^="#/war/"]` lalu detail `[data-attack]` atau `[data-goto^="#/regions/"]`; article → #/press `[data-goto="#/press/new"]`. Pertahanan: `kronikGuideWaitFor` mengembalikan null (bukan melempar) bila route/sel kosong, supaya tugas tanpa pemetaan menampilkan gelembung penjelasan.
- i18n: 14 kunci baru `dash.kronikGuide.*` (cta, step, skip, next, done, claimStep, taskDone, passiveLevel5, passiveLaw, passiveVote, passiveAttack, passiveFront, notFound, allSkipped) di kamus id + en (`public/js/i18n.js`). Judul tugas di gelembung memakai label server (Bahasa Indonesia) apa pun bahasanya.
- Panduan: entri baru `harian-15` "Panduan Panah Kronik: 'Selesaikan Kronikmu'" (`public/js/guide-data.js`, total 237 → 238).
- CSS: `#kronik-guide-layer`, `#kronik-guide-dim`, `#kronik-guide-arrow`, `.kronik-guide-target`, `#kronik-guide-bubble` + `@keyframes kronikGuideBounce` (dimatikan bila `prefers-reduced-motion: reduce`) di `public/css/style.css`.
- TIDAK diubah (sengaja): definisi/tugas/hadiah Kronik (10/25/25/25/30) di `src/game.js`; endpoint Kronik; perilaku overlay Kronik v7.0.10 (X + "LEWATI PELATIHAN"); skema (tetap 53, tanpa migrasi); tidak ada endpoint/route baru.
- Tes: e2e seksi [80] baru (Kronik awal 5 babak/20 tugas/hadiah; klaim → tugas berikutnya 'job'; KRONIK_GUIDE_TASKS memetakan 20 tugas; harian-15 total 238; kunci i18n; CSS; level5 = tugas pasif pertama; klaim Babak 1 +10 emas kena pajak; /api/world 7.0.15) + kronik-panduan-dom (baru, port 3520: CTA memulai panduan + panah ke #btn-crate; klaim → lanjut otomatis ke 'job' di #/jobs + panah ke [data-apply]; Lewati menghentikan; level5 = gelembung penjelasan tanpa panah + Lanjut → 'party'; babak selesai → panah ke KLAIM +10 emas; semua selesai → ucapan selesai; EN; tombol di #/chronicle) + kronik-overlay-dom (CTA diperbarui ke "Selesaikan Kronikmu" / "Finish Your Chronicle") + sapu EXPECTED_VERSION 7.0.13 → 7.0.15 di semua test/ dan total panduan 236 → 237.

## Pemilu Wajib (v7.0.31, 30 Nov 2026, perintah pemilik 08:30 WIB)
- Perintah pemilik: "buatkan warga wajib pemilu (belum milih gabisa main) langsung arahkan ke pemilihan pemilu".
- Aturan: pemain yang (a) punya kewarganegaraan, (b) negaranya punya pemilu berstatus OPEN, dan (c) belum memilih di pemilu itu, TIDAK BISA main sampai memilih. Yang diblokir: semua aktivitas main (kerja/shift, pasar, perusahaan, latihan, klaim, chat, dll.). Yang TETAP BOLEH: membuka halaman pemilu + memilih, melihat profil/pengaturan, dan logout. Admin (Khalid) + akun CS dikecualikan. Setelah memilih, blokir langsung lepas tanpa login ulang.
- Satu sumber kebenaran: `getMandatoryVote(citizen)` di `src/api-civic.js` — mengembalikan null bila tidak ada kewajiban, atau `{ elections: [{ id, type, closesAt }] }`. Dipakai `/api/me` (field `mustVote`) dan middleware penegakan server. Dua pengecualian yang disengaja supaya kewajiban tidak pernah mustahil dipenuhi: (1) tanpa kewarganegaraan / negara tanpa pemilu OPEN → null; (2) pemilu OPEN tanpa partai/kandidat terdaftar dilewati — tidak ada yang bisa dipilih (kalau tidak, warga terjebak sampai ada yang mendaftar). Presiden dipilih SEMUA warga negara (perintah pemilik 30 Nov 2026 11:07 WIB) — termasuk di sistem Parlementer — jadi pemilu presiden OPEN juga wajib dipilih warga biasa. Bila dua pemilu OPEN sekaligus (parlemen + presiden), keduanya harus dipilih — kewajiban lepas hanya bila semua pemilu OPEN yang bisa dipilih sudah dipilih.
- Enforcement dua lapis: (a) klien — route guard di `route()` (`public/js/app.js`, pola yang sama dengan paksa `#/reset-password` + layar banned): bila `ME.mustVote` dan slug bukan elections/profile/settings/reset-password, toast + `location.hash = '#/elections'`; `refreshMe()` ikut mengarahkan bila pemilu dibuka di tengah sesi (polling 30 detik + tab kembali aktif + setelah login), supaya pemain yang sedang main tidak bisa lanjut tanpa navigasi; halaman `#/elections` menampilkan spanduk `#must-vote-banner` (`mustVote.bannerTitle/bannerBody/bannerCta`) bila `ME.mustVote`; handler vote (`[data-pvote]`/`[data-evote]`) memanggil `await refreshMe()` setelah vote sukses supaya `mustVote` langsung hilang tanpa menunggu polling. (b) server — middleware global di `src/app.js` tepat setelah penjaga banned (pola yang sama: `app.use('/api/', ...)` + `getUserIdFromReq`): hanya metode mutasi (POST/PUT/PATCH/DELETE) yang ditolak 403 dengan pesan "🗳️ Pemilu sedang berlangsung — kamu wajib memilih dulu sebelum bisa main. Buka halaman Pemilu untuk memilih." + `mustVote` di body; membaca data (GET) tetap boleh. Yang dikecualikan: `/auth/*`, banding (`/appeals`, `/admin/appeals`), `/elections/*` (vote/nominasi/daftar/petisi), `/profile/*`, `/push/*`, tanda-baca (`/notifications/read`, `/announcements/read`, `/chat/read`), blokir chat (`/chat/block`, `/chat/unblock`), `/tutorial/done`. Tanpa sesi: diteruskan ke `authRequired` route (pola penjaga banned). `getMandatoryVoteForUser(userId)` memuat baris warga minimal (tanpa settle travel/regen seperti `loadCitizen`) supaya middleware murah.
- TIDAK diubah (sengaja): jadwal pemilu, syarat vote (semua warga Level 1+), alokasi kursi, endpoint vote/nominasi/daftar/petisi, overlay pemilu dashboard v6.0.40 (tetap informatif + bisa ditutup — guard yang memaksa, bukan overlay); skema tetap 55 (tanpa migrasi); tidak ada endpoint/route baru. Kerja otomatis Premium (auto-work) TIDAK ikut dicek — shift otomatis yang sudah aktif sebelum pemilu dibuka tetap jalan; bila bos mau itu ikut dikunci, itu follow-up terpisah.
- Panduan: entri baru `politik-18` "Pemilu wajib: belum memilih tidak bisa main" (`public/js/guide-data.js`, total 240 → 241), route `#/elections`.
- i18n: 4 kunci baru `mustVote.*` (toast, bannerTitle, bannerBody, bannerCta) di kamus id + en (`public/js/i18n.js`).
- Tes: e2e seksi [83] baru (negara baru presidensial + pemilu parlemen OPEN + partai terdaftar: /api/me mustVote terisi; klaim + latih ditolak 403 berisi 'wajib memilih'; bio profil 200; GET /api/elections 200; vote → mustVote null + klaim 200; warga tanpa negara tidak kena; admin di negara yang sama dikecualikan — mustVote null + klaim 200; negara parlementer + pemilu presiden OPEN + kandidat: warga biasa BUKAN MP tidak kena — mustVote null + klaim 200; statis politik-18 total 241 + kunci i18n + guard di app.js; /api/world 7.0.31) + pemilu-wajib-dom (baru, port 3522: versi; statis panduan/i18n/guard; API — klaim 403 sebelum vote, bio 200, vote 200, klaim 200 sesudah vote, warga tanpa negara + admin + warga biasa di negara parlementer dikecualikan; jsdom — buka #/dashboard saat wajib-memilih langsung redirect ke #/elections + spanduk tampil, klik PILIH PARTAI → blokir lepas → #/dashboard bisa dibuka) + sapu EXPECTED_VERSION 7.0.30 → 7.0.31 di semua test/ dan total panduan 238 → 239.
## Footer Kredit Drawer Diam di Bawah Pengaturan/Akun (v7.0.22 tentatif, tiket LIO 30 Nov 2026)
- Laporan pemain LIO (PL-000026, tiket BARU 30 Nov 2026, isi persis): "Parlementer v7.0.18 Dibuat oleh Civitas Interactive — Khalid Talal Muhammad Zain Al-Ghunaim (CEO & Pengembang) & Angelica (Asisten Developer) yang bagian itu ga tetep diem di bawah pengaturan dan akun kan harus diem di bawah pengaturan dan akun ini mah engga" — footer versi/kredit drawer tidak diam di bawah bagian Pengaturan dan Akun.
- Akar masalah (diverifikasi di kode + repro Chromium headless): footer lama memakai `position: sticky; bottom: 0` + `margin-top: auto` di dalam `.drawer` yang sekaligus jadi scroll container (padding bawah 90px dari v1.0.0). Kombinasi itu menempelkan footer 90px di ATAS tepi bawah drawer — melayang dengan celah kosong di bawahnya — dan bergantung pada perilaku sticky yang rapuh; di HP pemain footer tidak diam di bawah Pengaturan/Akun. Repro headless (`/tmp/repro-drawer.html`, Chromium Playwright): varian lama footerTop/footerBottom konstan tapi gapBawah=90 di semua posisi scroll; varian baru gapBawah=12 konstan.
- Perbaikan (`public/css/style.css`, tanpa ubah HTML/JS/fungsi): `.drawer` jadi kolom flex yang TIDAK di-scroll (`overflow-y: hidden`, padding bawah 90px → 12px); `#drawer-nav` yang jadi scroll container (`flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding-bottom: 12px`); `.drawer-footer` sibling tetap di bawah (sticky + margin-top:auto DIHAPUS, `flex: none` dipertahankan + blok glass-gold + drawerSheen utuh). Saat menu di-scroll mentok, footer duduk tepat di bawah Pengaturan/Akun (Keluar). `scroll-behavior: smooth` pindah dari `.drawer` ke `#drawer-nav` (termasuk varian `prefers-reduced-motion: reduce`).
- TIDAK diubah (sengaja): struktur HTML drawer (`#drawer-nav` + `.drawer-footer` + `#drawer-version` + `#drawer-credits`); isi/teks kredit; rute/fungsi menu; skema (tetap 54, tanpa migrasi); total panduan (tetap 239).
- Tes: `test/footer-credit-dom.js` (baru, port 3531 — struktur footer tetap + CSS baru + urutan DOM + kredit tetap tampil) + `test/drawer-redesign-dom.js` (cek footer diperbarui ke struktur baru) + `test/smooth-ui-dom.js` (scroll-behavior kini di `#drawer-nav`) + sapu EXPECTED_VERSION 7.0.19 → 7.0.22 di semua test/ + 5 cek versi dunia di e2e.js.

## Toast "3 Langkah Awal Selesai" Hanya Sekali (v7.0.24 tentatif, laporan pemilik 30 Nov 2026)
- Laporan pemilik (screenshot 12:38 WIB 30 Nov 2026): toast "✅ 3 langkah awal selesai — selamat bermain! Naikkan level, kumpulkan emas, dan rebut kursi parlemen." muncul BERKALI-KALI di dashboard, padahal harusnya cukup 1 kali.
- Akar masalah (diverifikasi di kode): satu-satunya pemicu toast adalah `fillInventory` di `public/js/app.js` (~:3432), yang jalan di SETIAP render dashboard (`Promise.allSettled` di ROUTES.dashboard). Langkah roti render-time memakai `bread_today` harian (`stepBreadDone = bread_today > 0`, reset tiap hari dunia di `src/tick.js`), sedangkan cek live di `fillInventory` memakai isi inventaris (punya Makanan). Selama pemain masih punya Makanan tapi `bread_today` masih 0, kondisi pemicu (`hasBread && !stepBreadDone`, hitungan live 3/3) tidak pernah berubah sendiri — kartu sempat dirender lagi tiap kunjungan lalu dihapus + toast lagi. Tidak ada flag "sudah ditampilkan" sama sekali di v7.0.19.
- Perbaikan (`public/js/app.js`, `fillInventory` saja): flag persisten per-pemain `parlementer_starter_done_shown` di localStorage (pola yang sama seperti `parlementer_starter_hide` v7.0.19) — toast hanya bila flag belum ada, lalu flag di-set; flag DIBERSIHKAN bila hitungan live (`starterDoneCount` + 1 bila roti live melengkapi) turun di bawah 3/3, supaya penyelesaian ulang yang asli tetap ber-toast sekali.
- TIDAK diubah (sengaja): logika hitung 3 langkah; perilaku sembunyi kartu (tidak tampil di 3/3 render-time; tutup manual ✕ tetap menang); teks toast (kunci i18n `dash.starter.done` id+en); skema (tetap 54, tanpa migrasi); total panduan (tetap 239).
- Tes: `test/toast-sekali-dom.js` (baru, port 3532 — spy MutationObserver edge-deteksi tampil di `window.__starterToasts`: kontrol negatif 1/3 tanpa toast/flag; penyelesaian pertama toast TEPAT 1 kali + flag tersimpan + kartu hilang; render kedua tanpa toast ulang; reload simulasi dengan flag preset tanpa toast; penyelesaian ulang setelah roti dihapus — flag bersih + kartu muncul lagi — lalu roti dimasukkan lagi — toast 1 kali lagi) + sapu EXPECTED_VERSION 7.0.22 → 7.0.24 di semua test/.
## Mata Uang Daerah (v7.0.25, skema 55 — perintah pemilik 30 Nov 2026 10:07 WIB)
- Perintah pemilik: "kalau Riau jadi RRp jakarta JRp Jawa Barat JWRp (prioritaskan) rupiah mereka langsung dikonversi ke wilayah mereka, hitung keadaan kota, itulah nilai inflasi nya". PRIORITAS #1 setelah bug (10:11 WIB) — merge sebagai 7.0.25 setelah bug + ci-efisiensi; mendahului transfer, deposito, pajak kendaraan, KTP, bank pemain, saham. Desain lama (suku bunga bank sentral yang diatur presiden + indeks harga global + pengali upah/bahan bakar) DIBATALKAN — jangan dibangun kembali.
- Aturan kode mata uang (`regionCurrencyCode` di `src/game.js`, dipakai seed + migrasi + tes): pecah nama wilayah jadi kata-kata, abaikan kata generik "Kepulauan" (hanya Kepulauan Riau yang memakainya; pemilik menyebutnya "Riau" → RRp); kode dasar = huruf pertama tiap kata (kapital) + "Rp"; bila bertabrakan (diurutkan id menaik, yang lebih dulu mendapat kode dasar), wilayah berikutnya memperpanjang huruf pertama dengan huruf berikutnya dari kata pertama sampai unik.
- Daftar kode 17 wilayah (seed `REGIONS` di `src/db.js`, id menaik): Kepulauan Riau RRp, Jakarta JRp, Jawa Barat JWRp, Jawa Tengah JTRp, Jawa Timur JaTRp (bentrok JTRp), Sumatera Utara SURp, Sumatera Barat SBRp, Sumatera Selatan SSRp, Kalimantan Barat KBRp, Kalimantan Timur KTRp, Kalimantan Selatan KSRp, Sulawesi Selatan SuSRp (bentrok SSRp), Sulawesi Utara SuURp (bentrok SURp), Bali BRp, Nusa Tenggara Barat NTBRp, Nusa Tenggara Timur NTTRp, Papua PRp. Pengecualian: Jawa Barat → JWRp DITETAPKAN LANGSUNG oleh pemilik (bukan JBRp dari inisial) — `REGION_CURRENCY_OVERRIDES` di `src/game.js`.
- Kurs: 1 unit mata uang daerah = rate Rupiah tampilan (saldo USD internal × Rp18.300). rate = indeks_kota / 100, dijepit [0,20 ... 3,00]. Indeks kota = Σ bobot × faktor ternormalisasi; tiap faktor = nilai / rata-rata seluruh wilayah × 100, dijepit [0, 200] (rata-rata 0 → netral 100). Bobot: populasi domisili 25%, produksi harian perusahaan 20%, kas negara pemilik wilayah 20% (wilayah tanpa negara → 50), aktivitas pasar 7 hari (transaksi selesai, domisili penjual) 15%, pendidikan wilayah 10%, skor kota bawaan 10%. Indeks dijepit [20, 300]. Kondisi kota itulah nilai inflasi: kota ramai/produktif/kaya → mata uang KUAT (rate tinggi, harga lokal lebih murah dalam Rupiah); kota sepi → mata uang LEMAH (inflasi lokal tinggi). Rumus murni di `src/game.js` (`normalizeCityFactor`, `computeCityIndex`, `regionRateFromIndex`, `rupiahToLocal`, `localToRupiah`); agregasi + UPDATE di `applyRegionCurrencyRates` (`src/tick.js`, langkah 1d tick harian, setelah pendidikan wilayah dihitung ulang — try/catch, gagal kurs tidak menggagalkan tick).
- Skema: `regions.currency_code` / `exchange_rate` (default 1) / `city_index` (default 100) / `currency_factors` (JSON rincian faktor, untuk transparansi di halaman wilayah). `migrateRegionCurrencyColumns` idempotent (backfill kode deterministik dari nama). Skema 55: diklaim juga cabang transfer-bank, pajak-kendaraan, ktp, saham — mereka menomori ulang saat merge setelah ini (7.0.25 yang memegang 55).
- Cakupan konversi (didokumentasikan sebagai keputusan desain): saldo & harga disimpan dalam Rupiah (ledger tetap Rupiah — TIDAK ada saldo per mata uang daerah, fragmentasi saldo dihindari). Mata uang daerah = SATUAN TAMPILAN & HARGA LOKAL: saldo dompet tampil dalam mata uang wilayah domisili (`GET /api/me` → `regionCurrency` + `currentRegionCurrency`, `{ code, rate, cityIndex, balanceLocal }`); harga pasar lokal tampil dalam mata uang daerah penjual (`GET /api/market` → `seller_currency_code`/`seller_exchange_rate` per penawaran + `mine`); form jual menampilkan konversi harga ketikan secara live; halaman wilayah (#/region) menampilkan kode + kurs + indeks + rincian faktor; halaman negara (#/country) menampilkan kurs semua 17 wilayah (★ = anggota negaraku). Endpoint baru `GET /api/currencies` (butuh login): semua wilayah + `mine` (domisili) + `current` (lokasi saat ini). Transaksi (beli/jual/pajak) tetap dibukukan dalam Rupiah; band anti-manipulasi pasar SUDAH DIHAPUS di v7.0.21 (pasar bebas — harga sepenuhnya ditentukan pemain, tidak ada lagi batas median). TIDAK ada pengali upah/bahan bakar, TIDAK ada suku bunga, TIDAK ada indeks harga global.
- Tampilan: dompet dashboard (baris baru "Mata uang daerah (KODE)", kunci i18n `dash.wallet.local` id+en) + panel "💱 MATA UANG DAERAH" di #/region, #/country, dan hint di #/market. Helper client `fmtLocal(usd, cur)` di `public/js/app.js`.
- Panduan: entri baru `ekonomi-22` "Mata uang daerah: Rupiahmu dikonversi otomatis (v7.0.25)" (`public/js/guide-data.js`, total 239 → 240).
- Tes: `test/mata-uang-daerah-dom.js` (baru) + e2e seksi [82] (dinomori ulang dari [85] di branch, karena transfer/pajak/ktp belum merge) + sapu EXPECTED_VERSION → 7.0.25 di semua test/ dan total panduan 239 → 240.


## Harga Bensin/Pertamax/Avtur di Toko Bahan Bakar: Rp10.000/Rp18.000/Rp8 per Unit (v7.0.26, tiket Vincent PL-000038 + perintah pemilik 14:17 WIB 30 Nov 2026)
- Laporan pemain Vincent (PL-000038, tiket 30 Nov 2026): beli 1000 Bensin, "1 bensin kan 3 rupiah, harusnya hanya 3 ribu" — tapi saldo terpotong 50 juta lebih. Vincent BENAR.
- Akar masalah (diverifikasi di kode): `FUEL_BENSIN_PRICE_USD = 3` / `FUEL_AVTUR_PRICE_USD = 8` (`src/game.js`) — konstanta bernama USD tapi nilainya harga Rupiah yang dijanjikan UI (`public/js/app.js`:6132 "Rp3/unit"), panduan (hukum-08/09), dan komentar kode. Endpoint `POST /api/shop/fuel` (`src/api-law.js`) menghitung `cost = price * qty` lalu memotong langsung dari `citizens.usd` — kolom yang menyimpan Rupiah/18300. Jadi 1000 Bensin ditagih 3000 USD = Rp54.900.000, bukan Rp3.000. Avtur sama parahnya (8 USD = Rp146.400/unit vs janji Rp8). Tes lama ikut mengabadikan bugnya: e2e [72] + law-dom menegaskan `cost === 30` untuk 10 Bensin — angka USD mentah yang disangka Rp30.
- Perbaikan (hanya matematika harga, tanpa migrasi skema): (a) konstanta diganti nama jadi `FUEL_BENSIN_PRICE_RP = 3` / `FUEL_AVTUR_PRICE_RP = 8` supaya satuannya tidak bisa salah baca lagi; (b) endpoint mengonversi dulu — `cost (USD) = harga Rp × qty ÷ RP_PER_USD` (18300, pola yang sama seperti `fmtRp` di `src/util.js`; respons API tetap bersatuan USD sesuai konvensi "nilai di database & API tetap USD", klien menampilkan `fmtRp(cost)`); (c) `ref_usd` komoditas Bensin/Avtur di seed (`src/db.js` COMMODITIES) + `runDataFixups` diperbaiki dari 3.00/8.00 menjadi 3/18300 dan 8/18300 — angka Rupiah yang sama salah masuk kolom USD; TANPA perbaikan ini, setelah harga toko dibetulkan, muncul arbitrase sumbangan: beli 1000 Bensin Rp3.000 lalu sumbang ke kas negara = +3000 USD (Rp54,9 jt). `ref_gold` TIDAK berubah (0,02/0,05 emas ≈ Rp3.660/Rp9.150 — sudah seorde dengan harga toko). DB lama diperbaiki `runDataFixups` dengan `UPDATE ... WHERE ref_usd = 3.00/8.00` (hanya baris bug, idempotent). Harga pasar pemain TIDAK diubah (harga pasar ditentukan pemain dalam emas; `ref_usd` hanya nilai acuan untuk nilai inventaris + sumbangan barang).
- REVISI HARGA (perintah pemilik 14:17 WIB 30 Nov 2026 — "ulang, bensin 1 unit nya 10 ribu rupiah, ikutin pertalite dan Pertamax 18 ribu rupiah (beda bensin, beda kecepatan mobil)"): Bensin Rp3 → **Rp10.000/unit**; **Pertamax Rp18.000/unit (BARU, untuk mobil)**; Avtur tetap Rp8/unit. Beda bensin, beda kecepatan: Pertamax **25% lebih cepat** (waktu tempuh ×0,75, `PERTAMAX_SPEED_MULT` + `carTravelMinutes` di `src/game.js` — DEFAULT, pemilik bisa koreksi angkanya dengan satu kata). `POST /api/regions/travel {mode: 'mobil', fuel: 'bensin'|'pertamax'}` (default bensin; fuel tidak dikenal 400); waktu tempuh efektif dipakai untuk jam tiba + respons + konsumsi (1 unit/5 menit aktual — Pertamax juga menghemat bahan bakar di trip panjang). Komoditas Pertamax (kategori Perjalanan, ref_usd 18000/18300, ref_gold 0,10 emas ≈ Rp18.300) masuk seed + `runDataFixups` (DB lama dilengkapi tiap boot, tanpa migrasi skema); `ref_usd` Bensin di seed + fixup menjadi 10000/18300 (fixup lama 3.00→3/18300 diganti 3.00→10000/18300 + pemetaan 3/18300→10000/18300 untuk DB yang sempat menjalankan kode sebelum revisi). `ref_gold` Bensin/Avtur TIDAK berubah (0,02/0,05). Panduan: hukum-08 (Bensin Rp10.000 / Pertamax Rp18.000, 25% lebih cepat) + ekonomi-02 (19 komoditas, tambah Pertamax). Total komoditas 18 → **19**. Catatan tampilan: bilah progres perjalanan (`/api/me`, totalMs) dihitung dari rumus Bensin — progres Pertamax mulai ~25%; jam tiba tetap benar.
- TIDAK diubah (sengaja): harga mobil/pesawat (emas); skema (tetap 55, tanpa migrasi); total panduan (tetap 240 — hanya isi ekonomi-02/hukum-08). Refund ~Rp54,9 jt ke Vincent BUKAN di kode — keputusan pemilik, aksi admin manual terpisah (sudah dijalankan 14:05 WIB 30 Nov 2026, jumlah TIDAK berubah oleh revisi harga ini).
- Tes: `test/bahan-bakar-dom.js` (port 3533 — 10 Bensin = Rp100.000; 1000 Bensin = Rp10.000.000; 100 Pertamax = Rp1.800.000; 100 Avtur = Rp800; kind/qty tidak valid ditolak; saldo tidak cukup → 400 + pesan "Rp10.000.000"; sumbang 1000 Bensin → kas negara +546,45 USD ≈Rp10.000.000 (nilai wajar, bukan arbitrase); travel mobil: Bensin = waktu dasar, Pertamax = 75% waktu dasar + bahan bakar Pertamax ikut waktu aktual, default tanpa fuel = Bensin, fuel tidak dikenal 400; #/law tampil Rp10.000/Rp18.000/Rp8 per unit + tombol Pertamax di peta/halaman wilayah) + e2e [72] + law-dom diperbarui (10 Bensin = Rp100.000) + pg-test/pg-verify (19 komoditas).

## Peti Pasokan Harian di Header — "Peti Ga Muncul", Quest Macet (v7.0.27, laporan pemain 30 Nov 2026 13:51 WIB)
- Laporan: prabodohsubantolol [PD] di Obrolan Global — "peti kecil dibawah header kenapa ga muncul ya? jadi bikin quest nya stuck". Peti = tombol `#btn-crate` di header (`public/index.html:336`), klaim pasokan harian lewat POST `/api/claim`; tugas Kronik Babak 1 `claim` ("Ambil pasokan harian", `src/game.js:900`) hanya tertandai oleh klaim itu.
- Akar masalah (dua lapis, keduanya diperbaiki — hadiah/aturan quest TIDAK berubah):
  - SERVER: `/api/claim` menandai tugas `chronicleDone('claim')` SETELAH transaksi pemberian pasokan commit (bersama `addXp`). Bila `addXp` melempar, hadiah sudah cair + `last_claim_date` sudah tercatat tapi tugas TIDAK tertandai, dan klaim ulang hari itu ditolak server ("Pasokan hari ini sudah diambil") — quest macet seharian. Perbaikan: `INSERT INTO chronicle_done ... ON CONFLICT DO NOTHING` DI DALAM transaksi klaim yang sama (`src/api-core.js`), panggilan pasca-commit dihapus. Tanpa migrasi skema (tabel `chronicle_done` + UNIQUE sudah ada; skema tetap 55).
  - KLIEN: peti yang sudah diklaim di-render `disabled` + `opacity: .45` (abu-abu, nyaris tak terlihat di header gelap) — pemain membacanya sebagai "peti tidak muncul"; tombol mati tidak memberi umpan balik saat ditekan, dan panduan panah Kronik menunjuk ke tombol mati itu. Perbaikan: `renderHUD` tidak lagi men-disable peti (`public/js/app.js`); aturan `.crate-btn:disabled { opacity: .45 }` dihapus dari `public/css/style.css` (tidak ada lagi aturan disabled generik yang memudarkan peti). Peti yang sudah diklaim tetap bisa ditekan — server menolak 400 dan toast menjelaskan "Pasokan hari ini sudah diambil. Kembali besok." (`claimDaily` tetap men-disable SEMENTARA saat request berjalan sebagai penjaga klik ganda.)
  - TEKS PANDUAN: `TASK_HINTS.claim` menyebut "tab kecil di bawah header" — tidak ada tab seperti itu; peti ada di baris atas, di samping tombol menu. Teks diperbaiki ke lokasi sebenarnya.
- Tes: `test/peti-header-dom.js` (baru: peti baru terlihat+aktif+berdenyut; klaim → tugas selesai; keadaan macet warisan — peti tetap terlihat+aktif, klik → toast "sudah diambil", panduan menunjuk peti aktif; cek statis CSS/renderHUD/teks/INSERT di dalam tx) + sapu EXPECTED_VERSION → 7.0.27 di semua test/ (termasuk file `.mjs` — pelajaran merge 7.0.25) + update `test/modal-dom.js` (asersi lama "peti mati saat sudah diklaim" diganti perilaku baru: peti tetap aktif + opacity penuh).

## Indikator Online — Boost 5× DIHAPUS TOTAL 30 Nov 2026 17:56 WIB + "Aktif Hari Ini" (v7.0.29, perintah pemilik 30 Nov 2026 15:03 + koreksi 15:05 & 15:16 WIB — TANPA pengumuman publik)

- DIHAPUS TOTAL (perintah pemilik 30 Nov 2026 17:56 WIB): angka online kini tampil REAL (jumlah asli dari API) di ketiga titik — landing `#lw-online`, subjudul dashboard, kartu stat dashboard. `ONLINE_BOOST` + `shownOnline` dihapus dari `public/js/app.js`. API/admin/CS tidak berubah (sudah real dari dulu). Tidak ada pengumuman (sesuai preseden v7.0.29 yang senyap).
- Riwayat (sudah tidak berlaku): angka online yang TAMPIL ke pemain sempat dikali 5 dari jumlah asli (awalnya 5×, sempat dikoreksi jadi 3× pada 15:05 WIB, lalu dikembalikan ke 5× pada 15:16 WIB), khusus online saja, tanpa pengumuman. Ini pengecualian dari aturan "100% pemain asli tanpa bot" — hanya angka tampilannya yang dikali, bukan akun palsu. Lalu sempat ditambah wobble sinus ±2 (perintah 17:51 WIB — laporan bos: angka selalu kelipatan 5, "masa gabisa 31/33/21") — wobble itu DIBATALKAN 5 menit kemudian (17:56 WIB) sebelum sempat live, bersama seluruh boost. Koreksi 15:05 WIB yang sama menambah tampilan "pemain aktif hari ini" (angka ASLI, tanpa boost) di dekat indikator online, sebagai pasangan yang jujur — tampilan itu TETAP ADA (real).
- AKTIF HARI INI — angka asli, tanpa boost: `countActiveToday()` (`src/api-core.js`, di samping `countOnline()`), `SELECT COUNT(*) FROM citizens JOIN users ... WHERE last_seen_at >= <00:00 WIB hari ini> AND is_banned = 0`. Definisi "hari ini" = hari kalender WIB (00:00 WIB = 17:00 UTC hari sebelumnya, dihitung dari `Date.now()`); sumber data = heartbeat `last_seen_at` yang sudah ada (ditulis tiap `/api/me`, throttle 60 detik) — jadi "aktif" = memanggil `/api/me` hari ini. Tanpa kolom/skema baru (skema tetap 55). Diekspos sebagai `activeToday` di `/api/me` + `/api/world` (worldCache, cache 30 detik yang sama; TIDAK masuk `Promise.all` dingin `/api/world` — `loading-retry-dom.js:134` menegaskan daftarnya — melainkan dipanggil di literal cache seperti `onlineCount`). Tampil: sub-baris `#lw-active-today` di bawah ONLINE SEKARANG di landing (`public/index.html`, gaya `.landing-stat-sub` di `public/css/style.css`) + subjudul dashboard + sub kartu statistik dashboard ("Y aktif hari ini").
- Setelah penghapusan 17:56 WIB, SEMUA tampilan online adalah angka real — termasuk status online per warga (lencana "● Online" / "Terakhir online ..." di profil, daftar teman, statistik — boolean per warga, bukan angka total, tidak pernah di-boost); `topOnline`/daftar warga; angka populasi/negara/wilayah; semua logika yang memakai jumlah online (tidak ada — hanya tampilan).
- Tes: `test/landing-glass-dom.js` (asersi ONLINE landing kini angka REAL persis — boost dihapus v7.0.34 — + cek baru `#lw-active-today` cocok dengan API) + e2e [22q] (cek baru: `/api/me` `activeToday ≥ 1` + `/api/world` memuat `activeToday ≥ 1`; cek lama `onlineCount` API tetap menegaskan angka ASLI 1/2) + sapu EXPECTED_VERSION → 7.0.29 di semua test/ (termasuk `.mjs`).

## Harga Avtur Mengikuti Dunia Nyata — Rp23.315/liter (v7.0.30, perintah pemilik 30 Nov 2026 14:40 WIB)

- Perintah pemilik ("oi avtur ikutin dunia nyata lah harga per 1 unit (1 liter)"): Avtur Rp8 → **Rp23.315/liter** (1 unit = 1 liter) — rata-rata nasional per 1 Nov 2026, publikasi resmi Kemenhub Ditjen Perhubungan Udara, Kepmenhub KM 1041/2026 (rentang Rp21.950–25.900/liter; angka Pertamina Patra Niaga Sep 2026 Rp20.190 lebih lama — dipakai angka Kemenhub). `FUEL_AVTUR_PRICE_RP = 23315` (`src/game.js`); ref_usd 23315/18300, ref_gold 0,13 (≈Rp23.790). Bensin Rp10.000 + Pertamax Rp18.000 TIDAK berubah; kecepatan/konsumsi TIDAK berubah.
- Dampak gameplay: trip pesawat 60 mnt = 12 unit = **Rp279.780** (dulu Rp96). Tampilan #/law Rp23.315/unit; panduan hukum-09 diperbarui (total panduan tetap 240); harga Avtur di bagian kendaraan dokumen ini diperbarui (dulu Rp8).
- Tanpa migrasi skema (tetap 55): seed komoditas Avtur + `runDataFixups` (`src/db.js`) dipetakan ke 23315/18300 + ref_gold 0,05 → 0,13 (termasuk pemetaan nilai lama 8.00 dan 8/18300 untuk DB yang sempat menjalankan kode sebelum revisi).
- Tes lokal pasca-merge: bahan-bakar-dom 60/60 (cek baru: sumbang 10 Avtur = +12,74 USD ≈Rp233.150; beli 100 Avtur = Rp2.331.500) + law-dom 69/69 + e2e 2333/2333 ([72] beli 5 Avtur = Rp116.575) — total 2462 cek, 0 gagal. CI menyusul di GitHub Actions.

## Transfer Rupiah & Emas Antar Pemain Lewat Bank (v7.0.32, skema 56 — perintah pemilik 30 Nov 2026 09:36 WIB, prioritas)

- Fitur: kirim Rupiah atau emas ke pemain lain lewat bank di halaman Transfer Kekayaan (`#/transfer`, `ROUTES.transfer` di `public/js/app.js`). Tiga bank: Bank Kilat Nusantara (instan, biaya 5%), Bank Parlementer (1 jam, biaya 2%), Bank Rakyat Bersatu (6 jam, biaya 0,5%). Biaya admin ditambah di atas jumlah — penerima menerima jumlah penuh. Batas harian Rp5.000.000 dan 500 emas per pengirim per mata uang per hari WIB. Transfer butuh kewarganegaraan (punya negara). Transfer masuk TIDAK kena pajak penghasilan — uang yang dipindah sudah milikmu (pola yang sama seperti Valas). Transfer tertunda dicairkan `processDueTransfers()` yang dipanggil `maybeTick` tiap request; penerima dapat notifikasi kategori TRANSFER. Endpoint di `src/api-transfer.js` (baru): GET `/api/transfer/banks`, GET `/api/transfer/search`, POST `/api/transfer`. Route `transfer` punya entri PAGE_BG (`transfer: 'market'` — latar yang sama dengan pasar, jadi jumlah gambar latar berbeda tetap 12).
- Skema 56: tabel baru `transfers` (`migrateTransfers` idempotent di `src/db.js`, `SCHEMA_VERSION` 55 → 56). Migrasi lama (mata uang daerah, skema 55) tetap jalan di transaksi yang sama — kedua `migrate*` dipanggil berurutan.
- Panduan: ekonomi-23 "Transfer Rupiah & Emas antar pemain" (total panduan 241 → **242**).
- Penomoran ulang saat merge (cabang fork dari v7.0.18): skema 55 → 56 (55 sudah dipakai mata uang daerah v7.0.25); seksi e2e [82] → **[84]** ([82] sudah dipakai mata uang daerah, [83] pemilu wajib — identifier `*82` ikut jadi `*84`, termasuk `db82`/`guide82` yang bertabrakan dengan seksi [82] master; IP `X-Forwarded-For` pengirim 127.0.113.82 → .84); panduan ekonomi-22 → ekonomi-23 (ekonomi-22 sudah dipakai mata uang daerah). Catatan skema di `src/db.js:1863` diperbarui (transfer-bank sudah 56; pajak-kendaraan + ktp masih menunggu giliran merge).
- CI cabang MERAH sebelum merge — dua penyebab, keduanya diperbaiki saat merge (bukan bug fitur): (1) Postgres `pg-verify` gagal 30+ asersi karena `test/pg-verify.mjs` cabang masih menegaskan skema **54** (nilai DB 55) — cabang fork dari v7.0.18 dan tidak pernah menyapu file itu; (2) DOM shard 0 gagal `backgrounds-dom.js` — route `#/transfer` belum punya entri PAGE_BG. Shard 1 hanya TERBATALKAN (`cancel-in-progress`), bukan gagal tes. `pg-test` (pg-mem) cabang HIJAU.
- Tes: `test/transfer-bank-dom.js` (baru: versi; bank + batas; cari penerima; validasi; instan + tertunda + Rupiah; batas harian; statis panduan/skema/i18n) + e2e seksi [84] baru + `test/backgrounds-dom.js` (PAGE_BG transfer) + `test/guide-massive-dom.js` + `test/law-dom.js` (skema 56 + total 242) + sapu EXPECTED_VERSION → 7.0.32 di semua test/ (termasuk `.mjs`) + sapu asersi skema → 56 (`pg-test`, `pg-verify.mjs`, `bahan-bakar-dom`, `freelance-dom`, `law-dom`, `transfer-bank-dom`, `footer-credit-dom`, `drawer-redesign-dom`, `smooth-ui-dom`, `ui-overhaul-dom`, e2e [64]).

## Deposito Bank + Bank Pilihan + Pengawasan Rekening (v7.0.33, skema 57)

- Fitur: setiap pemain punya SATU bank pilihan (`citizens.bank_code`, default Bank Parlementer; ganti gratis + instan di #/transfer, saldo pindah mengikuti; deposito lama tetap di bank asal). Transfer memakai bank pilihan pengirim (biaya + kecepatan bank itu) — field `bank` di body POST /api/transfer DIABAIKAN sejak versi ini. Deposito: simpan Rupiah/emas berjangka 3 hari (bunga 0,5–1,5%), 7 hari (2–3%), atau 30 hari (11,5–12,5%) — bunga tergantung bank (Kilat paling kecil, Rakyat paling besar). Dana terkunci sampai jatuh tempo, lalu pokok + bunga kembali otomatis via `processDueDeposits()` di tick harian; tarik dini = pokok kembali, bunga hangus. Min Rp50.000/5 emas, maks total aktif Rp50.000.000/5.000 emas per mata uang. Deposito TIDAK kena pajak penghasilan. Agen KPK + Petugas Pajak bisa memeriksa rekening warga negaranya (saldo, bank, deposito, riwayat transfer dari-siapa-ke-siapa) di GET /api/law/inspect/:id (#/law) — setiap pemeriksaan dicatat di audit log `account_inspections` yang bisa dilihat admin (GET /api/law/inspections); target TIDAK diberitahu.
- Skema 57: tabel baru `deposits` + `account_inspections` + kolom `citizens.bank_code` (`migrateDeposits` idempotent di `src/db.js`, `SCHEMA_VERSION` 56 → 57). Migrasi lama (mata uang daerah + transfer) tetap jalan di transaksi yang sama — ketiga `migrate*` dipanggil berurutan.
- Panduan: ekonomi-24 "Deposito bank + bank pilihan" (total panduan 242 → **243**).
- Penomoran ulang saat merge (cabang fork dari transfer-bank d1d0e54): skema 56 → 57 (56 sudah dipakai transfer v7.0.32); seksi e2e [86] TETAP [86] ([85] kosong di master); panduan ekonomi-23 → ekonomi-24 (ekonomi-23 sudah dipakai transfer). Semantik bank pilihan mengubah seksi e2e [84]: subseksi (c)–(g) diambil dari cabang (ganti bank dulu lewat POST /api/transfer/bank, lalu transfer tanpa field `bank` — cek `bank_palsu` di body tetap sukses membuktikan field diabaikan; cek `bank_palsu` di body sebagai "bank tidak dikenal" DIHAPUS karena tidak berlaku lagi), subseksi (h) diambil dari master (total panduan 243).
- Tes: `test/deposito-bank-dom.js` (baru: versi; skema 57; buka/lihat/tarik dini deposito; bunga per bank; bank pilihan; inspeksi KPK/Pajak + audit; statis panduan/skema/i18n) + e2e seksi [86] baru + `test/transfer-bank-dom.js` (bank pilihan) + `test/law-dom.js` (skema 57 + total 243) + sapu EXPECTED_VERSION → 7.0.33 di semua test/ (termasuk `.mjs`) + sapu asersi skema → 57 (`pg-test`, `pg-verify.mjs`, `bahan-bakar-dom`, `freelance-dom`, `law-dom`, `transfer-bank-dom`, `deposito-bank-dom`, `footer-credit-dom`, `drawer-redesign-dom`, `smooth-ui-dom`, `ui-overhaul-dom`, e2e [64]).
## Angka Online Dashboard Real-Time — Boost Dihapus, Tampil Real (v7.0.34 — laporan pemilik 30 Nov 2026 17:45 WIB + perintah hapus boost 17:56 WIB)

- Bug (laporan bos 17:45 WIB): angka online dashboard kelihatan BEKU — "25 30 40 begitu", "turun naiknya ga teratur". Diagnosis: rumus boost saat itu BENAR (real × 5, tanpa pembulatan — live terbukti real 8→9→9→10→10→9 = tampil 40→45→45→50→50→45), tapi subtitle dashboard + kartu stat Online dirender SEKALI saat `ROUTES.dashboard` jalan — angkanya dibakar ke innerHTML. `refreshMe()` (poll `/api/me` tiap 30 detik) hanya memanggil `renderHUD()`, dan `renderHUD` tidak menyentuh kedua angka itu. Akibatnya angka dashboard tidak pernah berubah selama pemain diam di dashboard — baru berubah saat pindah halaman. Landing TIDAK bermasalah (`refreshLandingWorld` tiap 60 detik meng-update `#lw-online`).
- Fix: hook stabil di kedua tampilan — `id="dash-online-num"` + `id="dash-active-num"` di span subtitle, `id="dash-online-stat"` + `id="dash-online-stat-active"` di kartu stat Online. `renderHUD()` (dipanggil `refreshMe()` tiap poll) kini memperbarui keempatnya dari `ME.onlineCount`/`ME.activeToday` dengan guard bila elemen tidak ada (pemain di halaman lain / grid statistik belum terisi `fillStats`). Angka berubah TANPA navigasi.
- Boost dihapus (perintah bos 17:56 WIB, di tengah pengerjaan fix ini): sempat diperintah wobble sinus ±2 (17:51 WIB), lalu 5 menit kemudian bos membatalkan seluruh boost — `ONLINE_BOOST` + `shownOnline` dihapus, ketiga titik tampil (landing, subtitle, stat) kini `fmt(onlineCount)` REAL persis. API/server + panel admin/CS tetap angka REAL (tidak pernah berubah).
- Tanpa migrasi skema (tetap 57). Versi 7.0.34 (renumber saat merge; 7.0.33 sudah dipakai deposito).
- Tes: `test/online-realtime-dom.js` (baru, port 3534: versi; tampil awal angka REAL persis; refreshMe mock onlineCount 5 → 5 lalu 7 → 7 lalu 0 → 0 tanpa navigasi; hash tidak berubah) + `test/landing-glass-dom.js` (asersi ONLINE landing kini angka REAL persis) + sapu EXPECTED_VERSION → 7.0.34 di semua test/ (termasuk `.mjs`) (header fitur + seksi e2e historis TIDAK disentuh).
## Escape Menutup Pop-up Tutorial (v7.0.35, Lane 9 — poles onboarding, 30 Nov 2026)

- Masalah: pop-up tutorial awal (`#tutorial-modal`, `role="dialog"`) hanya bisa ditutup dengan klik (✕ / Lewati / Lanjut / klik latar). Pemain keyboard tidak bisa menutupnya dengan Escape — padahal handler Escape global sudah menutup modal laporan, drawer, dan popover penjelasan. Pola dialog modal menurut ARIA Authoring Practices Guide: Escape menutup dialog; modal kustom `role="dialog"` butuh script yang mendengarkan Escape. Referensi: https://knowledge.evinced.com/web/web-validations/modal-dismissed-on-esc (Evinced — "Pressing the Escape key is the common, expected way to close a modal dialog... A custom modal built with `role=\"dialog\"` needs a script that listens for the Escape key") + https://www.w3.org/TR/wai-aria-practices/#dialog_modal.
- Perilaku baru: di handler `keydown` global (`public/js/app.js`, satu listener yang sama dengan modal laporan/drawer/popover), bila `#tutorial-modal` sedang terbuka, Escape memanggil `finishTutorial('close')` — SAMA seperti tombol ✕ / klik latar (aturan v5.7.13, saran Vrix): POST `/api/tutorial/done`, `tutorial_done = 1` di server, pop-up tidak muncul lagi di login berikut; replay tetap bisa dari Buku Panduan / Pengaturan ("Lihat Tutorial Lagi"). Handler berhenti (`return`) setelah menutup tutorial, supaya Escape yang sama tidak ikut menutup drawer/popover di bawahnya (modal tutorial paling atas).
- Affordance: tombol ✕ kini `title="Tutup (Esc)"` (`public/index.html`) supaya pemain tahu Escape bisa dipakai.
- Bukan perubahan aturan main: tanpa migrasi skema (tetap 57), tanpa endpoint baru, tanpa ubah isi tutorial/Kronik/checklist. Batch #1 Vrix (pop-up "cara main" hilang setelah tutorial selesai) sendiri sudah live sejak v5.7.13 — batch ini hanya menambah jalur tutup via keyboard.
- Tes: `test/tutorial-dom.js` seksi (10) baru — warga baru tekan Escape → overlay tertutup + `tutorial_done = 1` + login ulang diam; (10b) Escape saat replay dari Buku Panduan → tertutup, done tetap 1; (10c) Escape saat overlay sudah tertutup → tidak membuka apa pun. + sapu `EXPECTED_VERSION` → 7.0.35 di semua test/ (termasuk `.mjs`).
- Perbaikan regresi CI run #46413470733 (30 Nov 2026, 19:51 WIB, Freya Andersen): DOM shard 3 `modal-dom.js` 155/156 — "Popover tertutup lewat Escape" gagal. Akar masalah (terbukti probe jsdom): mock warga seksi 16 `test/modal-dom.js` tidak punya `tutorial_done`, jadi `maybeShowTutorial()` membuka overlay tutorial saat `route()` ke `#/dashboard`; Escape lalu menutup tutorial (lapisan paling atas, z-index modal 80 > popover-backdrop 70 — perilaku handler BENAR, lapis teratas dulu) dan `return`, sehingga popover tidak tertutup. Bukan bug produksi: pemain asli tidak bisa membuka popover di balik overlay tutorial (backdrop menutupi layar). Perbaikan: fixture `meRevamp.citizen` ditambah `tutorial_done: 1` (warga itu pemain lama — emas 500, inventaris, kronik — jadi konsisten) + satu cek penjaga "Tutorial tidak auto-muncul untuk warga lama" setelah route dashboard. Tidak ada perubahan `app.js`; tidak ada asersi yang dilonggarkan (tetap 156 cek + 1 cek baru = 157).


## Deposito/Transfer/Inspeksi 500 di Live — Kolom id Tanpa Identity (v7.0.36, skema 58 — bug kritis 30 Nov 2026 21:26 WIB)

- Bug (laporan Vincent PL-000038 di chat global 21:26 WIB, "Admin, saya gak bisa deposit — Terjadi kesalahan server"): SEMUA pemain tidak bisa deposito sejak v7.0.33 (live 18:22 WIB); transfer bank gagal total sejak v7.0.32; audit inspeksi rekening KPK/pajak ikut 500. Akar masalah: `migrateTransfers` (`src/db.js`, v7.0.32) + `migrateDeposits` (v7.0.33) membuat tabel `transfers`, `deposits`, `account_inspections` dengan `id INTEGER PRIMARY KEY` polos — TANPA identity/sequence. INSERT (`src/api-deposit.js:144`, `src/api-transfer.js:124`, `src/api-law.js:288`) tidak mengisi id. Di SQLite `INTEGER PRIMARY KEY` = alias rowid (auto-generate jalan) sehingga e2e + semua DOM lolos; di live Postgres 18 → `null value in column "id" violates not-null constraint` → 500. Tidak ada uang hilang: INSERT gagal di dalam `tx()` → potongan saldo ikut rollback; saldo Vincent utuh. Kenapa tes tidak menangkap: e2e/DOM jalan di SQLite; pg-test/pg-verify/pg-concurrency punya NOL tes deposit/transfer.
- Perbaikan (`src/db.js`, `SCHEMA_VERSION` 57 → 58): (a) CREATE TABLE baru memakai pola `idPk` yang sudah ada (`INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY` di pg, `INTEGER PRIMARY KEY AUTOINCREMENT` di SQLite); (b) tabel lama yang sudah ada di live diperbaiki `ensurePgIdentity()` — guard `information_schema.columns.is_identity` lalu `ALTER TABLE ... ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY` + `SELECT setval(pg_get_serial_sequence(...), MAX(id))` (aman bila tabel sudah berisi baris; di live ketiganya kosong karena semua INSERT selalu gagal). Idempotent; SQLite tidak disentuh; setval hanya di Postgres sungguhan (pg-mem tidak punya `pg_get_serial_sequence`; `is_identity` pg-mem selalu 'NO' tapi ALTER ulang ditolerir — terverifikasi empiris di pg-mem 2.8.1). Audit seluruh `migrate*`: TIDAK ada tempat ke-4 dengan pola sama — semua tabel lain sudah pakai `id ${id}` dialect-aware; `world.id` selalu di-INSERT eksplisit (= 1); `company_stock` SQLite-only di-INSERT eksplisit; `rate_limits`/`db_meta` TEXT PRIMARY KEY; `friendships`/`chat_day_counts`/`chat_day_rewards` tanpa kolom id.
- Versi 7.0.36. Catatan: cabang pajak juga mengklaim skema 58 — fix ini yang mengambil 58; pajak renumber saat gilirannya. Total panduan tetap 243 (tanpa panduan baru).
- Tes: `test/pg-test.js` seksi baru [11] (pg-mem: INSERT persis API tanpa id ke deposits/transfers/account_inspections + id naik di INSERT ke-2 + migrasi diulang lalu INSERT tetap berhasil) + sapu EXPECTED_VERSION → 7.0.36 di semua test/ (termasuk `.mjs`) + sapu asersi skema → 58 (`pg-test`, `pg-verify.mjs`, `bahan-bakar-dom`, `freelance-dom`, `law-dom`, `transfer-bank-dom`, `deposito-bank-dom`, `footer-credit-dom`, `drawer-redesign-dom`, `smooth-ui-dom`, `ui-overhaul-dom`, e2e [64]). Penanda historis TIDAK disentuh (`online-realtime-dom.js` header v7.0.34; `db_meta = 55` di komentar transfer-bank; `skema tetap 55` di komentar bahan-bakar/footer-credit; label `= 52`/`tetap 48` di pg-verify).

## Hotfix setval Tabel Kosong — OUTAGE 502 (v7.0.37, skema tetap 58 — 30 Nov 2026 22:09 WIB)

- OUTAGE: `parlementer.my.id` 502 (nginx hidup, app mati) sejak 22:09 WIB, tepat setelah deploy v7.0.36. Penyebab: `ensurePgIdentity()` (v7.0.36) menjalankan `SELECT setval(pg_get_serial_sequence('t','id'), (SELECT COALESCE(MAX(id), 0) FROM t))`. Di tabel KOSONG, COALESCE menghasilkan 0, dan `setval(seq, 0)` melempar `ERROR: setval: value 0 is out of bounds for sequence (1..9223372036854775807)` karena MINVALUE sequence = 1. Ketiga tabel (transfers, deposits, account_inspections) kosong di live (INSERT-nya selalu gagal sejak v7.0.32/7.0.33) → boot mati di `migrateTransfers` (pertama). Seluruh migrasi jalan dalam SATU `tx()` → gagal = rollback total → tiap restart gagal sama → 502 permanen. Kenapa tes tidak menangkap: baris setval dilewati bila `PG_MEM_TEST=1` (dipasang di baris atas `test/pg-test.js`) sehingga jalur ini TIDAK PERNAH teruji di mana pun — bukan pg-mem lokal, bukan job Postgres CI; pg-test seksi [11] mengisi baris dulu sebelum migrasi ulang, jadi hanya jalur tabel-berisi yang teruji.
- Perbaikan (`src/db.js`, 1 baris): `setval(seq, (SELECT COALESCE(MAX(id), 0) + 1 FROM t), false)` — tabel kosong → 1 (next id = 1), terisi MAX=5 → 6 (next id = 6). Skema tetap 58, total panduan tetap 243.
- Tes: `test/pg-test.js` seksi baru [11b] (pg-mem: ketiga tabel dibuat ulang pola LAMA polos + KOSONG lalu migrasi diulang → INSERT tanpa id berhasil id = 1, INSERT ke-2 id = 2; CATATAN pg-mem: DROP TABLE tidak membersihkan nama index pkey otomatis sehingga DDL legacy menamai constraint PK eksplisit — skema sama) + `test/pg-verify.mjs` seksi baru [55] (Postgres SUNGGUHAN: simulasi keadaan live yang sama + `resetVersion()` + `initDb()` penuh → TIDAK crash, `is_identity = YES`, INSERT id = 1/2 — inilah yang benar-benar menjalankan baris setval; hanya teruji di job Postgres CI, bukan lokal) + sapu EXPECTED_VERSION → 7.0.37 di semua test/ (termasuk `.mjs`). Penanda historis TIDAK disentuh (header seksi [11] pg-test tetap v7.0.36; komentar v7.0.36 di `src/db.js`).
- PELAJARAN (bos, 22:19 WIB, "untuk pelajaran, jangan seperti ini lagi"): SQL migrasi yang hanya jalan di Postgres sungguhan WAJIB diverifikasi terhadap Postgres sungguhan (job CI Postgres / deploy staging) sebelum merge; jangan percaya hijau pg-mem untuk jalur yang di-skip di pg-mem. Jangan minta password lewat chat — alur Secure Vault harus beres di percobaan pertama.

## Pajak Kendaraan Mingguan — 3% Nilai Kendaraan, Kurs Tengah FX Emas (v7.0.38, skema 59 — merge train, 30 Nov 2026)

- Fitur: pajak kendaraan per minggu = 3% × (harga kendaraan dalam emas × kurs tengah FX emas). Mobil 500 emas, pesawat 2000 emas. Kurs tengah = (best sell + best buy)/2 via helper `goldFxMidRate` (`src/api-civic.js`); fallback `GOLD_FX_FALLBACK_RATE_USD = 10` = Rp183.000/emas → mobil Rp2.745.000/minggu, pesawat Rp10.980.000/minggu. Bayar MANUAL 1–12 minggu (UI 1/2/4 minggu) di panel #/law; minggu pertama SUDAH termasuk saat beli kendaraan, tanpa denda; telat bayar → kendaraan DIKUNCI (tidak bisa dipakai travel sampai pajak dibayar); pajak masuk kas negara pemilik (kind `pajak_kendaraan`).
- Implementasi (`src/db.js`, `SCHEMA_VERSION` 58 → 59): migrasi baru `migrateVehicleTax` menambah kolom `car_tax_until` / `plane_tax_until` (epoch ms) di `citizens`. Logika di `src/api-law.js` (endpoint bayar pajak + cek jatuh tempo), `src/api-core.js` (kunci kendaraan saat travel), `src/game.js` (harga + helper), `public/js/app.js` (UI bayar pajak + tombol travel terkunci bila telat).
- Renumber saat merge: cabang dibuat sebagai v7.0.21 (skema 55, total panduan 240, e2e [83]) — seksi e2e [83] TABRAKAN dengan [83] pemilu-wajib yang sudah ada di master, dinomori ulang jadi [87] (semua identifier 83 → 87, termasuk `db83` → `db87` dan IP `127.0.0.83` → `127.0.0.87`); klaim skema → 59, total panduan → 244 (entri baru hukum-10). Komentar historis pasar-bebas (v7.0.21) TIDAK disentuh.
- Tes: `test/pajak-kendaraan-dom.js` baru (50 cek) + seksi e2e baru [87] + sapu EXPECTED_VERSION → 7.0.38 di semua test/ (termasuk `.mjs`) + sapu asersi skema → 59 + sapu total panduan → 244. CATATAN: helper `goldFxMidRate` juga ada identik di cabang bank-pemain — digabung jadi SATU saat merge bank pemain.

## Pengumuman Lama Tidak Spam Warga Baru (v7.0.39, skema tetap 59 — bug utama, 1 Des 2026)

- Bug (laporan pemilik 1 Des 2026 06:07 WIB, "bug utama penting"): pemain baru yang bikin akun langsung kena spam SELURUH notifikasi pengumuman lama — lencana 🔔 menunjukkan ~161 belum dibaca, panel "APA YANG BARU" di Notifikasi penuh tombol "Tandai Dibaca", dan modal pengumuman muncul tiap login. Akar masalah: status "belum dibaca" dihitung semata dari tidak adanya baris di `announcement_reads`; registrasi tidak pernah men-seed baris itu. `/api/me` (`src/api-core.js:514`) menghitung `unreadAnn` = semua pengumuman tanpa baris read; `GET /api/announcements` (`:1526-1531`) mengembalikan `read: readSet.has(a.id)` + `unreadCount` = jumlah belum dibaca. Pengumuman tidak di-fan-out ke notifikasi per pemain — ketiga permukaan spam berasal dari 2 komputasi server ini.
- Perbaikan — Pendekatan A (filter `created_at`, TANPA migrasi): pengumuman yang terbit SEBELUM akun dibuat dianggap sudah dibaca. Dua perubahan di `src/api-core.js`: (a) `/api/me`: `WHERE a.created_at > ?` dengan param `Number(c.created_at) || 0` (fallback 0 = perilaku lama bila timestamp hilang); (b) `/api/announcements`: `read: readSet.has(a.id) || a.created_at <= joinedAt`. Riwayat tetap tampil semua (hanya statusnya "Dibaca"); pemain lama tidak berubah; pengumuman baru setelah registrasi tetap muncul belum dibaca (lencana +1, panel, modal). `POST /api/announcements/read` (`{id}`/`{all}`) tidak berubah (idempotent via `ON CONFLICT DO NOTHING`). Kedua timestamp sama-sama epoch ms (`Date.now()`): `citizens.created_at` diisi saat registrasi, `announcements.created_at` saat admin terbitkan.
- Kenapa bukan Pendekatan B (seed `announcement_reads` saat registrasi): menulis N baris per pendaftaran + menduplikasi logika; rawan balapan bila pengumuman terbit bersamaan dengan registrasi; tidak menangani warga yang dibuat via jalur lain. Pendekatan A satu sumber kebenaran (timestamp yang sudah ada) dan otomatis benar untuk semua warga, lama maupun baru.
- Versi 7.0.39, skema tetap 59, total panduan tetap 244 (tanpa panduan baru). Catatan: cabang optimasi-lowend juga mengklaim 7.0.39 — renumber saat merge (bug ini merge duluan).
- Tes: `test/offside-dom.js` seksi baru (6) — warga baru: semua pengumuman lama `read: true`, `unreadCount = 0`, `/api/me` `unread = 1` (hanya notifikasi sambutan), NOL tombol `[data-ann-read]`, `#announce-modal` hidden; admin terbitkan pengumuman baru → warga baru `unreadCount = 1`, item baru `read: false`, `/api/me` `unread = 2`, 1 tombol; warga lama `unreadCount` 0 → 1 → 0; tandai dibaca → kembali 0 untuk keduanya. + tulis ulang e2e `[22i]` (semantik lama berubah: user C terdaftar setelah seed → seeded sudah `read: true`, `unreadCount = 0`; pengumuman baru → 1 → 0; 404/400/403 tidak berubah) + sapu EXPECTED_VERSION → 7.0.39 di semua test/ (termasuk `.mjs`) + sapu label versi. Penanda historis TIDAK disentuh (label v7.0.38 di `test/pajak-kendaraan-dom.js` + e2e [87]; komentar `(v7.0.38, ...)` di `src/`).

## Optimasi Low-End — Defer JS, Skip Rebuild CS, Cache Countdown (v7.0.40, skema tetap 59 — 30 Nov 2026 23:04 WIB)
- Masalah (perintah pemilik 30 Nov 2026 22:57 WIB, "tolong optimalisasi website nya, terlalu berat untuk device low end"): audit statis menemukan beban utama di load awal + runtime. (a) 817 KB JS sinkron tanpa defer (app.js 682 KB / 10.030 baris tanpa minifikasi + guide-data 84 KB + i18n 50 KB) harus di-parse CPU low-end sebelum interaksi — server sudah gzip, jadi biaya tersisa parse + eksekusi. (b) `renderCsThread` me-rebuild PENUH innerHTML percakapan CS tiap 5 detik, bahkan bila tidak ada pesan baru, plus fetch `/api/cs/unread` redundan di dalamnya. (c) Interval 1 detik memindai seluruh dokumen 3× (`querySelectorAll` travel/progress/pemilu) + tulis `style.width` tiap detik. Yang sudah bagus dan TIDAK disentuh: latar (hanya 3 inti di koneksi lambat/layar kecil, v6.0.33), libheif 2 MB sudah lazy, chat inkremental + cap 200 pesan, animasi transform/opacity; `backdrop-filter` (30×) + `ambient-drift` 28 dtk memang mahal di GPU low-end TAPI visual — tidak disentuh.
- P1 (`public/index.html`): `defer` pada 3 script (guide-data, i18n, app.js) — HTML ter-paint dulu sebelum 798 KB JS di-parse; urutan eksekusi tetap, jalan sebelum DOMContentLoaded; tidak ada inline handler di index.html yang bergantung pada app.js (gtag independen).
- P2 (`public/js/app.js`, `renderCsThread`): signature render terakhir (jumlah pesan + id/created_at pesan terakhir + status thread) — bila sama, return lebih awal (lewati rebuild innerHTML + lewati fetch badge); hapus pemanggilan `updateCsBadge()` di akhir fungsi (badge tetap diperbarui interval 30 detik + visibilitychange). Layar identik.
- P3 (`public/js/app.js`, interval 1 detik): cache NodeList countdown (`countdownCache`, diperbarui tiap `route()` selesai render + bila ada elemen lepas dari DOM via penjaga `isConnected`); lewati tulis `textContent`/`style.width` bila string nilainya tidak berubah. Semua elemen countdown hidup di dalam `#page`, jadi cache aman.
- P4 (`public/js/app.js`, `preloadPageBgs`): bila `navigator.connection.saveData` true, lewati preload sepenuhnya (`__preloadedBgs = []`); latar tetap dimuat saat halaman membutuhkannya.
- Sengaja TIDAK dilakukan: minifikasi (repo tanpa build step — jangan tambah pipeline), cache-control panjang (file tanpa hash → basi pasca-deploy), ubah animasi/visual, ubah poll kronik 2 detik (perilaku).
- Versi 7.0.40 (klaim awal 7.0.39 saat master masih 7.0.38; renumber saat merge karena bug notif-spam memakai 7.0.39). Skema tetap 59. Total panduan tetap 244 (tanpa panduan baru; hukum-10 pajak sudah dihitung).
- Tes: seksi baru di `test/lag-fix-dom.js` — (8) saveData → preload kosong, (9) 3 script memakai defer, (10) renderCsThread kedua tidak rebuild (identitas node pesan sama). Suite terdampak: lag-fix-dom, chat-dom, landing-glass-dom, smooth-ui-dom, skeleton-dom, backgrounds-dom, tutorial-dom, modal-dom + e2e.

## Kurangi Blur Kaca — Semua Radius Maks 8px (v7.0.41, skema tetap 59 — 1 Des 2026)
- Masalah (feedback LIO di chat global 1 Des 2026 08:29 WIB, menanggapi pertanyaan pemilik "websitenya lebih ringan ga?" pasca-v7.0.40): "yang saya rasakan sama aja ga ada perubahan, ga tau emng hpnya yg jlk". Penyebab yang tersisa: `backdrop-filter` blur masih 10–18px di 27 tempat — tiap geser layar, GPU harus menggambar ulang latar di balik kaca terus-menerus. v7.0.40 sengaja tidak menyentuh blur demi grafis; kali ini pemilik memilih "kurangi blur-nya" (bukan hapus kaca, bukan mode hemat otomatis).
- Perubahan (`public/css/style.css`): semua `blur()` di `backdrop-filter` yang > 8px diturunkan jadi 8px (18px×5, 16px×1, 14px×9, 12px×5, 10px×3); token `--glass-blur` 16px → 8px (tetap `saturate(1.35)`); override HP ≤560px 10px → 8px (`saturate(1.25)`). `saturate(...)` dibiarkan; warna/layout/animasi tidak disentuh; efek kaca TETAP ADA (28 kemunculan `backdrop-filter:`). Verifikasi akhir: nol blur > 8px tersisa.
- Versi 7.0.41 (klaim awal cabang kurangi-blur; KTP juga mengincar 7.0.41 — blur merge duluan atas perintah prioritas pemilik 08:36 WIB, KTP renumber jadi 7.0.42). Skema tetap 59. Total panduan tetap 244 (tanpa panduan baru; tidak ada panduan yang menyebut nilai blur).
- Tes: suite baru `test/kurangi-blur-dom.js` (21 cek) — memindai teks style.css, menegaskan tidak ada blur() di backdrop-filter di atas 8px + menegaskan backdrop-filter masih ada; asersi nilai blur di `ui-overhaul-dom` + `landing-glass-dom` diperbarui ke 8px (guard lag-kompresi `blur(10px)` di ui-overhaul L172–173 sengaja TIDAK diubah — tetap menegaskan blur 10px tidak ada). Suite terdampak: kurangi-blur-dom, landing-glass-dom, backgrounds-dom, smooth-ui-dom, modal-dom, skeleton-dom, ui-overhaul-dom + e2e. Sapu EXPECTED_VERSION → 7.0.41 di seluruh test/ saat merge (87 file).

## Performa Ringan — Cache SWR, Lazy-Load Panduan, Preload Idle, Mode Hemat (v7.0.53, skema tetap 61 — 1 Des 2026)
- Masalah (perintah pemilik 1 Des 2026 ~18:52 WIB, "tolong buat game nya lebih ringan, gw di spam game nya berat (lagging karena berat)"; menjawab fix-queue #24 "lag web umum"): pemain HP low-end melaporkan game berat/lag. v7.0.40 + v7.0.41 sudah live, tapi LIO bilang "sama aja" — sumber berat tersisa ada di tempat lain. Prioritas pemilik ~18:56 WIB: optimasi ini MELOMPATI semua antrean merge (urutan: #84 → performa → #85 → #86/#87 → produksi-tier → download → partai → ...).
- Profiling SEBELUM (Playwright Chromium 125 headless + server lokal sungguhan, skrip `pwtest/profil-performa.mjs`, JSON `pwtest/parl-perf-profile-sebelum.json`): cold load tanpa throttle (HP 390×844): dashboard tampil 633 ms, domContentLoaded 323 ms, load 327 ms, transfer 705,9 KB, longtask 0, pindah rute #/regions 90 ms. Low-end (CPU 4× + slow 3G 400 kbps/300 ms): dashboard tampil 7.299 ms, domContentLoaded 6.327 ms, app.js saja 5.648 ms, pindah rute 326 ms. Transfer cold: background 433 KB = 60% (market 213 KB, night 150 KB, city 61 KB — preload pasca-paint pertama di HP), app.js 186 KB br / 689 KB decoded, style.css 34 KB br / 130 KB, guide-data.js 28,5 KB br / 85 KB, i18n.js 17,2 KB br / 52 KB, semua API ±11 KB. Polling BUKAN masalah: 32 dtk observasi hanya 1× /api/me (30 dtk, ±5 KB) + panggilan sekali-jalan — chat 5 dtk adalah fitur, tidak disentuh. Kompresi SUDAH aktif (compression threshold 1024, brotli; app.js 705.186 → 195.910 B gzip, br lebih kecil) — bukan itu masalahnya. Yang ketahuan: `express.static` mengirim `Cache-Control: public, max-age=0` untuk SEMUA aset → tiap kunjungan memvalidasi ulang segalanya (6+ round trip di koneksi lambat); guide-data.js 85 KB di-parse tiap boot padahal hanya #/book yang memakai; preload latar pakai timer 1,2 dtk yang masih menabrak burst API dashboard di HP lambat; `backdrop-filter` 30× (semua ≤8px) tetap memaksa GPU menggambar ulang latar tiap geser layar.
- Yang DITOLAK dengan angka: recompresi JPG — 12 latar sudah progressive JPEG kualitas ±65–75, lebar 1000–1200 px, total 1,77 MB. PIL: q72 → 1811 KB (LEBIH BESAR, +5%); q65 → 1716 KB (±0%); q60 → 1638 KB, PSNR rata-rata 39,5 dB; q50 → 1545 KB, PSNR 34,4 dB (terendah 29,6 dB); q45 → 1474 KB (−15%), PSNR 32,3 dB (terendah 27,9 dB). Hemat berarti merusak kualitas visual — melanggar aturan tanpa-regresi-visual. Minifikasi JS/CSS = USULAN SAJA (butuh build step; auto-pull VPS tidak boleh dapat build step baru — jangan implementasikan diam-diam). Skrip iklan TIDAK disentuh (monetisasi).
- Perubahan: (1) Cache SWR (`src/app.js`, `express.static` + `setHeaders`): aset non-HTML → `Cache-Control: public, max-age=0, stale-while-revalidate=86400` (kunjungan ulang instan dari cache + validasi latar; file baru terpakai di kunjungan berikutnya); .html tetap max-age=0 tanpa SWR (pintu masuk aplikasi harus selalu divalidasi); ETag tetap dikirim (revalidasi latar murah, 304). (2) guide-data.js lazy-load: tag `<script src="/js/guide-data.js" defer>` DIHAPUS dari `public/index.html`; `loadGuideData()` baru di `public/js/app.js` (promise di-cache sekali per sesi) dipanggil `ROUTES.book` bila `typeof GUIDE_DATA === 'undefined'` — hemat 29 KB transfer / 85 KB parse di tiap cold load; bila gagal dimuat, pesan fallback lama tetap tampil. (3) Preload idle (`boot()` di app.js): `requestIdleCallback(runBgPreload, { timeout: 5000 })` bila tersedia, fallback `setTimeout(..., 1200)` bila tidak (jsdom) — SET latar tidak berubah (3 inti lambat/kecil, 12 cepat, 0 saveData). (4) Mode hemat (`public/css/style.css` akhir + `public/js/app.js` + `public/js/i18n.js` `settings.hemat.*` id+en): class `hemat` di `<html>` mematikan SEMUA `backdrop-filter` + animasi dekoratif berulang (spinner loading sengaja dibiarkan berputar); tanpa class itu tampilan TIDAK berubah sama sekali. Manual: toggle di Pengaturan (localStorage `parlementer_hemat` = '1' paksa nyala / '0' paksa mati, dipasang `applyHemat()` di awal `boot()` sebelum render pertama). Otomatis: bila `navigator.connection.saveData` aktif (tak bisa dimatikan manual) — pemilik 1 Des 2026 memilih kurangi-blur, BUKAN mode hemat otomatis untuk semua, jadi auto awalnya tidak berlaku umum; sejak v7.0.58 auto JUGA berlaku untuk layar desktop lebar (>1024px, keputusan pemilik 2 Des 00:03 setelah profiler PC membuktikan scroll ~2,7 fps normal vs 60 fps mode hemat di 1920×1080) — auto desktop BISA dimatikan manual (pilihan pemain menang atas auto desktop). HP (≤1024px) tanpa saveData tetap seperti dulu. (5) Tidak ada perubahan perilaku, data, saldo, atau harga; tanpa build step baru; tanpa bump VERSION/skema/panduan (parent renumber saat merge).
- Tes: suite baru `test/perf-dom.js` (26 cek: header SWR + ETag, .html tanpa SWR, lazy-load panduan, preload idle + fallback, hemat manual + toggle, hemat otomatis saveData, default tanpa class hemat); seksi e2e baru **[94]** (10 cek: header SWR, lazy-load, preload idle, hemat — dulu [93] di cabang; jadi [94] saat merge karena #84 sudah memakai [93]); `test/lag-fix-dom.js:141` + `test/e2e.js:6551` diperbarui ke kontrak baru (index TIDAK memuat guide-data di boot; GET /js/guide-data.js tetap 200). Suite terdampak: perf-dom, lag-fix-dom, e2e. Profiling SESUDAH (angka warm-load + cold-load) diukur ulang setelah merge flag bersih — lihat laporan builder.

## Website Ringan Fase 1 — Latar AVIF + Varian 800w HP + Preload Inti Saja (v7.0.54, skema tetap 61 — 1 Des 2026)
- Perintah pemilik 1 Des 2026 19:43 WIB ("habis ini, terapkan riset lu tentang optimalisasi ya, prioritas") + 20:09 WIB ("masih lag, cepat terapkan yang kamu riset") — terapkan rencana Sprint laporan `~/workspace/research_notes/website-ringan-20261201-1230/report.md`, fase 1 dulu sampai push (kecepatan ke pemain lebih penting dari menyelesaikan semua fase sekaligus).
- Pengukuran format (diukur langsung, bukan klaim laporan): WebP DITOLAK — LEBIH BESAR dari JPG sumber (market.jpg 218 KB → WebP q80 322 KB, q70 278 KB, q60 255 KB). AVIF (ffmpeg libsvtav1, CRF 38, preset 6) menang: 12 latar 1.733 KB JPG → 949 KB AVIF (**−45%**); varian 800w AVIF total 500 KB (**−71%**); varian 800w JPG (PIL q75) 1.049 KB (−39%). Kualitas: visual dicek langsung (market-800.avif tajam, tanpa artefak kentara); PSNR night.avif 31,6 dB vs JPG sumber (latar duduk di balik overlay gelap — cukup). JPG recompresi ukuran penuh juga ditolak (PIL q75 LEBIH BESAR dari sumber — sumber sudah ~q65–75). Gambar asli 1000–1200 px; HP 390 CSS px × DPR 2–3 butuh 780–1170 px — 800w sedikit lunak di DPR 3 tapi tak kentara di balik overlay.
- Perubahan (`public/js/app.js`): `detectBgFormatAsync()` + `bgUrl(name)` (HP `innerWidth ≤ 560` → `<nama>-800.<ext>`, desktop → `<nama>.<ext>`); `applyPageBg()` + hero (`page()`, pakai CURRENT_BG) memakai `bgUrl()`; early-return kini bandingkan nama DAN URL penuh (`currentBgUrl`) supaya rotasi HP (lebar berubah → varian berubah) tetap ganti gambar. Deteksi AVIF via decode gambar AVIF 16x16 (data URI) dengan `Image` — `canvas.toDataURL('image/avif')` TIDAK BISA (Chromium 125 mengembalikan PNG — diverifikasi langsung); promise dimulai saat script dimuat, di-await di `showApp()` sebelum route pertama, batas aman 250 ms (jsdom tidak pernah memicu onload/onerror → 'jpg'). `preloadPageBgs()` DIBATASI ke 3 inti + latar halaman saat ini di SEMUA kondisi (dulu desktop/4g memuat semua 12 latar; cold load Chromium mengukur market+night+city saja 423 KB transfer sebelum pemain main). 9 latar lain dimuat on-demand saat route dibuka (crossfade sudah menangani, tanpa kedip). saveData tetap lewati preload total. File baru: 36 varian di `public/img/backgrounds/` (`<nama>.avif`, `<nama>-800.avif`, `<nama>-800.jpg`); JPG asli tetap sebagai fallback. `.avif` disajikan `image/avif` oleh express.static (mime-types) — diverifikasi via curl di tes.
- Jebakan yang ketahuan tes (bukan tebakan): `mime@1.x` bawaan Express 4 TIDAK mengenal `.avif` → server mengirim `application/octet-stream`, dan dengan `X-Content-Type-Options: nosniff` browser menolak memakainya sebagai gambar — AVIF tidak akan tampil sama sekali tanpa perbaikan. Perbaikan di `src/app.js` `setHeaders`: `.avif` dipaksa `Content-Type: image/avif`. (Alternatif upgrade `mime` tidak diambil — menyentuh dependensi demi satu ekstensi.)
- Tes yang diperbarui (perilaku lama yang brief ini ubah eksplisit): `test/backgrounds-dom.js` — cek URL latar/hero jadi format-agnostik (`/nama\.(jpg|avif)/`), cek statis + server untuk 36 varian, cek preload tepat 3 inti; `test/lag-fix-dom.js` (3) + `test/perf-dom.js` (idle + fallback) — `__preloadedBgs` kini 3 inti di semua kondisi, bukan 12; `test/route-flicker-dom.js` — cek statis pola early-return baru (nama + URL). Tanpa bump VERSION/skema/panduan (parent renumber saat merge).
- Profiling SEBELUM fase 1 (Chromium 125 headless + server lokal, `pwtest/profil-website-ringan.mjs`, JSON `/tmp/parl-website-ringan-sebelum.json`): cold 743 ms / DCL 368 ms / transfer 679,8 KB (market 213 + night 150 + city 61 KB latar); low-end (CPU 4× + 3G 400 kbps) dashboard 6.788 ms / DCL 5.783 ms / transfer 316,5 KB (app.js 187,5 KB makan 5.094 ms). Profiling SESUDAH fase 1 (JSON `/tmp/parl-website-ringan-sesudah.json`, AVIF aktif terverifikasi di Chromium): **cold transfer 679,8 → 414,2 KB (−265,6 KB, −39%)** — latar 423,9 KB JPG → 157,1 KB AVIF-800w (−63%); dashboard 743 → 718 ms, DCL 368 → 358 ms (sampel tunggal, noise VM — JANGAN klaim kemenangan waktu). **Low-end transfer 316,5 → 266,6 KB (−16%)**, dashboard 6.788 → 6.723 ms (noise; didominasi app.js 5.010 ms — itu target minify fase 2).
- Sisa Sprint (belum dikerjakan — run berikutnya): `guide-data.js` → JSON + `fetch`; content-visibility daftar panjang; SSE ganti polling chat 5 dtk; service worker + immutable; Cloudflare = langkah bos (DNS, jangan disentuh agen). Font: situs PAKAI webfont Google (Oswald 400–700, Barlow 400–700, Barlow Condensed 500–700) tapi semua weight efektif terpakai (Oswald 400 = default elemen tanpa font-weight eksplisit) — ganti ke system stack = keputusan desain, bukan perubahan diam-diam; tidak dikerjakan fase ini.

## Website Ringan Fase 2 — Minify JS/CSS via esbuild (v7.0.54, skema tetap 61 — 1 Des 2026)
- Perintah pemilik 20:09 WIB ("masih lag, cepat terapkan yang kamu riset") — lanjutkan Sprint setelah fase 1 push (commit e95a1f31).
- Keputusan: esbuild 0.28.2 sebagai devDependency (`npm install --save-dev esbuild`), skrip `npm run build` di package.json. HANYA `--minify-whitespace --minify-syntax` untuk JS (TANPA mangling identifier): app.js/i18n.js/guide-data.js adalah script klasik yang berbagi global (`GUIDE_DATA`, `GUIDE_CATEGORIES`, `t()`, `I18N`) — full `--minify` (mangle) akan mengganti nama di tiap file secara independen dan memutus referensi antar-file. Full minify hanya hemat 3,3 poin lebih (app.js 514.883 vs 538.514 byte) — tidak sebanding risikonya. CSS pakai `--minify` penuh. Tidak ada `eval`/`new Function` di app.js/i18n.js (dicek) — minify aman. Sourcemap dihasilkan tiap file (`.map`, disajikan express.static; browser hanya mengunduh saat DevTools dibuka).
- Ukuran decoded: app.js 711.504 → 538.514 byte (**−24%**); i18n.js 54.409 → 48.501 (−11%); guide-data.js 86.727 → 79.582 (−8%); style.css 133.948 → 85.254 (**−36%**). Total JS+CSS decoded 986.588 → 751.851 byte (−24%). Transfer Brotli: app.js 187,5 → 135,8 KB; style.css 34,3 → 17,6 KB.
- Perubahan: `public/index.html` memuat `app.min.js` / `i18n.min.js` / `style.min.css` (tetap `defer`, urutan i18n dulu); `loadGuideData()` memuat `guide-data.min.js`; file sumber (`.js`/`.css` asli) TETAP disajikan (dipakai sourcemap + beberapa tes membaca isinya — e2e [66]/[94] + company-delete + deposito-bank + donasi). CI: job misc di `.github/workflows/test.yml` kini menjalankan `npm run build` + `git diff --exit-code` atas semua file `.min`/`.map` — cabang yang edit sumber tanpa regenerate akan merah. Build deterministik (md5 identik di build ulang).
- Profiling SESUDAH minify (Chromium 125, JSON `/tmp/parl-website-ringan-minify.json`): **low-end dashboard 6.788 → 5.348 ms (−21% vs awal; −20% vs fase 1)**, DCL 5.783 → 4.316 ms (−25%), transfer 316,5 → 195,9 KB (−38% vs awal) — app.min.js makan 3.649 ms (dulu app.js 5.090 ms). Cold transfer 195,5 KB di run ini TERLIHAT −71% vs awal TAPI tidak apple-to-apple: snapshot resource dibaca sebelum preload idle market/night sempat jalan di run itu (requestIdleCallback telat di bawah beban) — perkiraan jujur dengan preload yang sama ≈ 344 KB (−49% vs awal, −17% vs fase 1). Cold dashboard/DCL sampel tunggal (940/514 ms) LEBIH BURUK dari fase 1 meski file lebih kecil — noise VM 1,5 CPU (pola yang sama seperti performa v7.0.53), JANGAN diklaim.
- Tes: perf-dom 26/26, backgrounds-dom 127/127, lag-fix-dom 31/31, route-flicker-dom 35/35, guide-massive-dom 30/30, i18n-dom 35/35 (semua memuat kode minify lewat index.html). 3 asersi string di tes diperbarui (lag-fix-dom, i18n-dom, e2e [66] — tag script kini `.min.js`; perilaku yang brief ini ubah eksplisit). Tanpa bump VERSION/skema/panduan (parent renumber saat merge).

## Pecah app.js — Modul 1: image-tools.js (2 Des 2026, tanpa bump versi/skema/panduan)
- Perintah pemilik 1 Des 2026 23:05 WIB ("jangan biarkan satu file app.js terus membesar") + 2 Des 2026 00:03 WIB ("tolong pecah, gw harap pagi ini udah selesai"): app.js DIBEKUKAN — fitur baru di file terpisah; kode lama diekstrak bertahap modul per modul, masing-masing dengan tes + CI hijau; JANGAN big-bang rewrite; prioritas mutlak jangan ganggu pemain live.
- Latar (profiler PC 2 Des 00:00 WIB): app.js 538 KB (minify) di-parse tiap cold load — 249 ms longtask bahkan dalam mode hemat, 1.390 ms di CPU 4×. Pecah file TIDAK langsung mengecilkan total byte yang di-parse (semua modul tetap dimuat saat boot), tapi memecah longtask parse per file + membuka jalan lazy-load modul yang jarang dipakai di modul berikutnya + membuat kode bisa dirawat per modul.
- Modul 1 — kenapa gambar: kopling paling rendah di app.js. Klaster pengolahan gambar (baris 176–599 di v7.0.57) hanya memakai SATU global luar: esc() (app.js baris 4), dan hanya saat runtime (setelah semua skrip defer termuat) — tidak ada t()/I18N/GUIDE_DATA/ME/api() di dalamnya. toast() (baris 512) duduk di tengah klaster tapi dipakai 400+ tempat — SENGAJA ditinggal di app.js; modul ini tidak memanggil toast() sama sekali (dicek, komentar di header modul).
- Isi public/js/image-tools.js (429 baris: header 13 + isi 416): profilePhotoHtml, IMAGE_ERROR_* + imageErrorMessage, isHeicFile, loadScriptOnce, isJpegFile, diagnoseJpegFile, loadJpegDecoder, decodeJpegPureJs, loadLibHeif, decodeHeicFile, pixelsToCanvas, decodeImageSource, processAvatarFile (avatar 256px), processCoverFile (sampul 1200×630), processInlineImageFile (inline ≤1024px, ≤400 KB). Dipindah verbatim — nol perubahan perilaku.
- app.js 10.433 → 10.021 baris (−412); app.min.js 538.514 → 529.908 byte; image-tools.min.js baru 9.338 byte (build deterministik, md5 identik di build ulang). index.html memuat image-tools.min.js (defer) di antara i18n.min.js dan app.min.js (i18n tetap sebelum app — asersi e2e/i18n-dom tidak berubah). package.json `npm run build` + job misc CI kini mencakup image-tools.min.js/.map (git diff --exit-code). CSP script-src 'self' — tanpa perubahan (file same-origin).
- Kandidat modul berikutnya (belum dikerjakan — urutan parent yang tentukan): hemat (hematAuto/hematManual/applyHemat — kecil, TAPI sedang disentuh builder fix hemat-desktop, jangan tabrakan), loader guide-data (loadGuideData), musik (music* — besar, kopling UI tinggi), toast + helper suara.
- Tes: baru test/image-tools-dom.js (35 cek, port 3553, npm script test:image-tools): statis (file ada, app.js < 10.300 baris, definisi pindah, toast tetap di app.js, urutan script) + runtime (15 fungsi global tersedia, HEIC MIME/ekstensi/magic bytes, pesan error, processAvatarFile tolak HEIC). Kontrol negatif: revert ekstraksi → 29 lolos, 6 gagal (tepat 6 cek pemisahan). Satu asersi e2e [26] diperbarui (bukan dilemahkan): `class="profile-photo"` kini dicek di image-tools.js, call site tetap dicek di app.js — definisi fungsinya yang pindah adalah perubahan yang brief ini perintahkan. Suite terdampak hijau: image-tools-dom 35/35, photo-upload-dom 47/47, share-dom 28/28, ticket-dom 56/56, company-dom 27/27, i18n-dom 35/35, lag-fix-dom 31/31, e2e 2631/2631 (run pertama 2630/2631 — hanya [26] di atas, sebelum diperbarui).

## PL-ID Modul Hukum Konsisten dengan users.id (v7.0.42, skema tetap 59 — 1 Des 2026)
- Masalah (fix-queue #78, Bug — ditemukan saat investigasi bug #77 GUMINTANG): pemain yang sama tampil dengan PL-ID berbeda antar modul. GUMINTANG = PL-000473 di Panel Admin & CS (users.id), tapi PL-000466 di modul Penegakan Hukum / Periksa Rekening; sebaliknya PL-000473 di modul hukum adalah pemain lain ("nebula", Level 1). Penyebab: `publicId()` (src/util.js) hanya memformat angka yang diberikan; modul hukum memanggilnya dengan citizens.id, sedangkan admin/CS/profil memanggilnya dengan users.id. Dampak: admin/KPK yang mencari berdasarkan PL-ID di modul hukum bisa memeriksa pemain yang SALAH.
- Perbaikan (`src/api-law.js`): (a) `GET /api/law/inspect/:id` — `:id` kini diartikan sebagai nomor PL = users.id (dulu citizens.id); pemetaan users.id → citizens.id lewat `WHERE c.user_id = ?`; id internal (citizens.id) tetap dipakai untuk deposito, transfer, audit log, dan field `id` di respons. (b) `target.plId` kini `publicId(target.user_id)` (dulu `publicId(target.id)`). (c) Riwayat transfer: `other_plId` kini dari `u.id` (users.id lawan transaksi) via `u.id AS other_user_id` di kedua query. (d) `GET /api/law/inspections`: `inspector_plId`/`target_plId` kini dari `iu.id`/`tu.id` (users.id). `publicId()` sendiri TIDAK diubah; modul admin/CS TIDAK disentuh.
- Perbaikan sisi input (`public/js/app.js`, tombol Periksa Rekening): input "PL-000473" sudah mengirim users.id (tidak berubah); input nama pemain kini diselesaikan ke `profile.user_id` lewat `/api/profile/:username` (dulu `resolveTarget` → citizen_id). `resolveTarget` TIDAK diubah — tangkap/sita/bebaskan tetap memakai citizens.id secara internal (law_requests.target_id), dan UI-nya tidak menerima input PL-ID.
- Sengaja TIDAK dilakukan: mengubah arti citizens.id di endpoint tangkap/sita/bebas (internal, konsisten); mengubah `publicId()`; migrasi data (tidak ada data yang salah tersimpan — hanya tampilan/lookup).
- Versi 7.0.42 (klaim tentatif cabang fix-id-hukum; KTP juga mengincar 7.0.42 — parent menentukan urutan merge). Skema tetap 59. Total panduan tetap 244 (tanpa panduan baru).
- Tes: seksi e2e baru [88] — sisipkan satu baris users tanpa warga supaya users.id ≠ citizens.id (selisih 1), lalu buktikan: inspect dengan nomor PL mengembalikan pemain yang benar + target.plId sama dengan publicId profil; other_plId transfer sama dengan publicId penerima; audit log target_plId/inspector_plId sama dengan publicId profil; inspect dengan citizens.id lama kini mengembalikan pemain LAIN (pemilik users.id itu) — membuktikan :id dibaca sebagai users.id. Seksi [86] (h) diperbarui memakai nomor PL; `test/deposito-bank-dom.js` (9) diperbarui memakai user_id + asersi plId. Suite terdampak: e2e + deposito-bank-dom.

## Tabel Konversi Mata Uang Daerah di Halaman Wilayah (v7.0.43, skema tetap 59 — 1 Des 2026)

- Perintah pemilik (1 Des 2026 09:22 WIB, prioritas): "tambahkan wilayah konversi (jadi 1 JWRp itu berapa RRp dan berapa Rp, gitu)".
- Perubahan (`public/js/app.js`, ROUTES.regions): panel 💱 MATA UANG DAERAH di #/region/:id kini punya blok 🔁 KONVERSI di bawah baris Kurs: 1 unit mata uang wilayah ini = rasio kurs di tiap mata uang daerah lain (`1 {kode} = {kurs_ini ÷ kurs_lain, 2 desimal} {kode_lain}` + nama wilayah), diurutkan berdasarkan kode. Baris "1 KODE = RpX" yang lama tetap ada (itulah jawaban "berapa Rp"). Wilayah sendiri tidak masuk daftar; wilayah tanpa kode/kurs dilewati; bila /api/currencies gagal/kosong, blok disembunyikan dan halaman tetap jalan (try/catch).
- Matematika: kurs = Rupiah per 1 unit mata uang daerah (exchange_rate = cityIndex/100); 1 unit A = rate_A Rupiah = (rate_A ÷ rate_B) unit B. Contoh: kurs JWRp 1,734 dan RRp 1,4866 → 1 JWRp = 1,17 RRp. Tidak ada perubahan rumus kurs, harga, payout, atau saldo.
- Dikecualikan: halaman negara (#/country sudah menampilkan kurs semua wilayah tanpa konversi antar-mata-uang — tidak disentuh), dompet, Sensus, leaderboard admin (entri manual, bukan pemain).
- Versi 7.0.43 (klaim tentatif 7.0.42 saat cabang dibuat; renumber saat merge). Skema tetap 59. Total panduan tetap 244 (tanpa panduan baru).
- Tes: seksi (11) baru di `test/mata-uang-daerah-dom.js` (blok muncul + rasio benar, baris Rp tetap, wilayah sendiri tidak masuk daftar, data kosong → blok hilang) + seksi e2e baru [85] (data /api/currencies lengkap + matematika rasio + /api/regions/:id sepakat dengan /api/currencies). Suite terdampak: mata-uang-daerah-dom + e2e.
## Sensus: TERKAYA dalam Mata Uang Daerah Pemain (v7.0.44, skema tetap 59 — 1 Des 2026)
- Perintah pemilik 1 Des 2026 09:20 WIB: "di leaderboard kekayaan dll, Rp diganti uang Daerah pemain tersebut". Latar: bug #77 (Gumintang) ternyata salah baca tampilan mata uang daerah — pemain melihat saldonya dalam JWRp dan mengira uangnya hilang; konsistensi tampilan mata uang daerah di semua tempat yang menampilkan uang jadi penting.
- Perubahan (`src/api-core.js` GET /api/census): tiap baris `richest` kini membawa `curCode` + `curRate` — kode + kurs wilayah asal pemain (`home_region_id`, sumber kurs yang sama seperti /api/currencies: `regions.exchange_rate`; kode fallback `regionCurrencyCode(nama)` bila `currency_code` kosong). Tanpa wilayah (LEFT JOIN tidak ketemu) → `curCode`/`curRate` null. Ranking TIDAK berubah (tetap `gold + usd/18300`); `usd` mentah tetap dikirim (konversi hanya tampilan).
- Perubahan (`public/js/app.js` ROUTES.census): nilai TERKAYA jadi `◈ {gold} · {fmtLocal(usd, {code, rate})}` bila kurs tersedia, fallback `fmtRp(usd)` seperti sebelumnya bila tidak. Judul seksi jadi "TERKAYA (emas + mata uang daerah)". Emas (◈) tidak berubah. Wilayah yang dipakai = wilayah asal (home), konsisten dengan tampilan dompet "mata uang daerahmu" di /api/me (bukan wilayah posisi saat ini).
- PENGECUALIAN (sengaja TIDAK disentuh): seksi lain di halaman yang sama (TERKUAT, KORAN, BEGADANG, KERJA, DAGANG) tidak menampilkan uang; leaderboard Donasi & Top Up di Panel Admin (api-admin.js:649) berisi entri MANUAL admin (nama teks bebas, BUKAN pemain) sehingga tidak punya wilayah pemain dan tidak bisa dikonversi.
- Versi 7.0.44 (klaim tentatif 7.0.42; renumber saat merge — fix-id-hukum juga mengklaim 7.0.42). Skema tetap 59. Total panduan tetap 244 (tanpa panduan baru).
- Tes: suite baru `test/census-dom.js` — API mengembalikan curCode/curRate per pemain (JRp/kurs 2, JWRp/kurs 1,5, null untuk tanpa wilayah); UI menampilkan "9.150.000 JRp" + "12.200.000 JWRp" + fallback "Rp18.300.000"; emas + urutan tidak berubah; seksi lain utuh. Seksi e2e baru [89] (pola yang sama, emas besar supaya 3 teratas). Suite terdampak: census-dom, missions-dom (ikut me-render #/census) + e2e.
## Pemilu Parlemen Kosong Bisa Diisi Partai Negara Lain (v7.0.45, skema tetap 59 — 1 Des 2026)
- Laporan pemain Kuroi_Sitorus [PS] (chat global 18:27 WIB, screenshot bos): "Gimana caranya nyoblos njir kosong gt" — daftar vote KOSONG karena negaranya tidak punya partai terdaftar di pemilu parlemen.
- Akar masalah (diverifikasi di kode): pendaftaran partai (`POST /api/elections/:id/register-party`, `src/api-civic.js`) mensyaratkan kewarganegaraan ketua SAMA dengan negara pemilu — jadi pemilu negara tanpa partai tidak bisa diisi siapa pun. Sisi vote sudah benar (daftar vote merender semua kandidat pemilu negara pemanggil, tanpa filter per-pemain).
- Aturan baru: pendaftaran DIIZINKAN bila (a) negara ketua == negara pemilu (aturan lama, tetap), ATAU (b) pemilu target masih NOL kandidat — partai negara lain boleh mendaftar untuk mengisi. Begitu pemilu sudah punya ≥1 kandidat, pendaftaran kembali ke aturan lama (hanya partai senegara). Ketua tanpa kewarganegaraan tetap ditolak ('Kamu belum bernegara.') — pengecualian ini soal isi lintas negara, bukan tanpa negara. Cek jumlah kandidat + insert dibungkus `tx` supaya dua ketua asing yang bersamaan mendaftar ke pemilu kosong yang sama tidak dua-duanya lolos.
- Penemuan pemilu kosong (tanpa ini aturan baru tidak bisa dipakai pemain — halaman Pemilu hanya menampilkan pemilu negara sendiri): endpoint baru `GET /api/elections/empty` (auth + warga; pemilu parlemen OPEN 0 kandidat di semua negara kecuali negara pemanggil; hanya info publik pemilu) + seksi baru "🗳️ PEMILU PARLEMEN KOSONG DI NEGARA LAIN" di `#/elections` khusus ketua partai, tombol DAFTARKAN PARTAIKU memakai handler `data-register-party` yang sama.
- Pengecualian blokir pemilu-wajib TIDAK perlu ditambah: `getMandatoryVote` (v7.0.31) SUDAH melewati pemilu OPEN tanpa kandidat terdaftar — pemain dengan pemilu kosong tidak diblokir (sudah dites di pemilu-wajib-dom seksi (8)). Tidak diubah: ambang kredit 60, hanya ketua yang bisa daftar, satu pemilu aktif per negara, jadwal tutup pemilu (masa voting 3 hari: parlemen pertama dibuka 28 Nov 2026 20:00 WIB → tutup 1 Des 2026 ~20:00 WIB — fix ini masih menjangkau pemilu yang sedang berjalan bila merge + live sebelum tutup).
- Panduan: entri baru `politik-19` "Pemilu parlemen kosong bisa diisi partai negara lain" (`public/js/guide-data.js`, total 244 → 245), route `#/elections`.
- Tes: e2e seksi [90] baru (negara A pemilu parlemen OPEN 0 kandidat: warga A mustVote null + klaim 200; ketua asing B daftar → 200; ketua asing C daftar lagi setelah terisi → 400; ketua senegara A daftar → 200; GET /api/elections warga A menampilkan partai pengisi; GET /api/elections/empty menampilkan pemilu kosong lalu hilang setelah terisi) + `test/empty-election-dom.js` (baru, port 3535: versi; statis politik-19 total 245 + endpoint + seksi klien; jsdom — ketua asing melihat seksi pemilu kosong + klik DAFTARKAN → partai terdaftar + seksi hilang) + sapu EXPECTED_VERSION → 7.0.45 di semua test/ dan total panduan 244 → 245. Skema tetap 59 (tanpa migrasi).
- Versi 7.0.45 (klaim tentatif 7.0.34 saat cabang dibuat; renumber saat merge — e2e [87] juga diklaim pajak kendaraan, dinomori ulang jadi [90]; IP seksi 127.0.113.193–196 juga dipakai [88] fix-id, digeser ke 197–200). Skema tetap 59. Total panduan 244 → 245 (entri baru politik-19).

## Uang Daerah sebagai Mata Uang Pegangan (v7.0.46, skema 59 → 60 — 1 Des 2026)
- Perintah pemilik (1 Des 2026 ~10:18 WIB): "benerin bro" — pemain tidak lagi memegang Rp; saldo tersimpan dalam unit lokal mata uang daerah wilayahnya; Rp hanya nilai acuan awal; kurs bergerak tiap daily tick sehingga nilai Rp kekayaan bisa menyusut/naik (inflasi/deflasi); kurs A→B via Rp (live sejak v7.0.43, tidak diubah); migrasi 1:1 di kurs migrasi (tidak ada yang untung/rugi); emas tetap emas.
- Penyimpanan — REPURPOSE `citizens.usd` jadi unit lokal, nama kolom dipertahankan (rename menyentuh ~200 situs; nama itu sudah salah kaprah sejak awal — isinya memang USD, bukan Rupiah). Semua nominal acuan USD (ref_usd, treasury_usd, MINT_RATE, harga, gaji) tetap berdenominasi USD. `citizens.usd` sebelum migrasi berisi USD; tampilan Rupiah lama = usd × 18300 (`RP_PER_USD`).
- Helper pusat (`src/game.js`): `usdToLocal(usd, rate) = usd×18300/rate`, `localToUsd(local, rate) = local×rate/18300`, `rupiahToLocal`/`localToRupiah` (semua round 2 desimal). `homeCurrencyFor(t, citizen)` (`src/util.js`) → `{code, rate}` wilayah asal, fallback `{code:'Rp', rate:1}` (tanpa wilayah → lokal = Rp). `fmtLocalMoney(local, code)` untuk format lokal sisi server.
- Aturan escrow: uang tertunda dipegang dalam Rupiah-acuan, dikonversi ke lokal saat kembali ke dompet — transfer menyimpan `amount_rp` (kolom baru, NULL = baris legacy yang amount-nya USD); deposito + penawaran FX menyimpan nominal acuan-USD, dikonversi di kurs saat payout/withdrawal/batal/kedaluwarsa.
- Migrasi (`migrateLocalCurrency`, skema 60, `src/db.js`): `UPDATE citizens SET usd = usd * 18300 / COALESCE(NULLIF((SELECT exchange_rate FROM regions WHERE regions.id = citizens.home_region_id), 0), 1)` — aman di tabel kosong, idempotent via flag `local_currency_migrated` di db_meta (ditulis setelah konversi dalam tx initDb yang sama). Kolom baru `transfers.amount_rp` (REAL, nullable) juga ditambahkan ke CREATE TABLE `migrateTransfers`.
- Arus uang (semua dikonversi di kurs saat transaksi): registrasi saldo awal 500 USD → lokal di kurs wilayah awal; klaim 50 USD → lokal; shift (state/share/fixed) lokal per pihak; gaji lowongan dikirim klien dalam lokal, disimpan USD; pasar (beli/jual/buy-order) pembeli bayar lokal sendiri, penjual terima lokal sendiri, pajak tetap USD, market_tx + respons tetap acuan-USD; FX mint terima lokal, harga penawaran lokal→USD tersimpan, take mengonversi tiap pihak di kursnya, batal/kedaluwarsa refund di kurs saat itu; deposito kirim lokal, pokok+bunga acuan-USD, payout di kurs saat itu; transfer jumlah/biaya/total dalam lokal pengirim, limit harian Rp5.000.000 via `SUM(COALESCE(amount_rp, amount*18300))`, kredit instan = `rupiahToLocal(amountRp, kurs_penerima)`; pajak penghasilan, donasi, biaya rekrut militer, upkeep militer (unit termahal desertir dulu bila saldo kurang, saldo tidak pernah negatif), pajak kendaraan, bensin, korupsi, sita hukum, grant/gift-all admin — semua dikonversi di kurs pihak terkait. Pindah kewarganegaraan: saldo dikonversi via Rp (lokal lama × kurs lama ÷ kurs baru) dalam satu tx + lock FOR UPDATE; respons menambah `balanceLocal`/`balanceRp`/`currency`. Sensus TERKAYA diurutkan kekayaan Rupiah (`gold×hargaEmasDinamis + usd×kurs`, v8.0.0: harga emas = kurs tengah VALAS `goldFxMidRate`×18300, fallback Rp183.000 bila belum ada penawaran; respons `/api/census` membawa `goldPriceRp` + `goldPriceSource`, UI #/census menampilkan harga yang dipakai).
- Tampilan: SEMUA uang dalam mata uang daerah (dompet + baris kecil "≈ RpX" sebagai acuan; `/api/me` `regionCurrency` kini `balanceLocal` = saldo lokal + `balanceRp` baru). Harga input pasar/FX/lowongan dikirim klien sebagai angka lokal mentah (tanpa konversi ganda); harga lokal yang terkonversi < 0,01 USD ditolak 400 (`localPriceToUsd`, pesan berisi harga minimum per unit di kurs saat itu). Tanpa wilayah: fallback Rp di semua tempat.
- Sengaja TIDAK diubah: nominal acuan-USD (treasury_usd, ref_usd, harga emas FX, `amount_usd` korupsi/sita, grant admin), harga emas toko (Rp10/emas, terpisah dari kurs FX Rp183.000/emas), panel konversi v7.0.43.
- Versi 7.0.46 (klaim tentatif 7.0.45; renumber saat merge — 7.0.45 sudah dipakai pemilu-kosong). Skema 59 → 60 (kolom baru `transfers.amount_rp` + migrasi konversi). Total panduan tetap 245 (tanpa panduan baru).
- Tes: suite baru `test/uang-daerah-pegangan-dom.js` (56 cek: helper konversi, migrasi 11/11 via `test/migrate-local-currency-check.mjs`, transfer lintas wilayah via Rp + escrow kurs berjalan, pindah konversi, kurs turun/naik, dompet/sensus lokal, fallback Rp) + seksi e2e baru [91] + seksi pg-verify baru [56] (migrasi di Postgres sungguhan: kurs 2 / 0,5 / 0 / tanpa wilayah, idempotensi, `amount_rp` ada — pelajaran outage setval 30 Nov: jalur migrasi Postgres WAJIB diuji di Postgres sungguhan). Suite terdampak: mata-uang-daerah-dom, census-dom, deposito-bank-dom, transfer-bank-dom, law-dom, bahan-bakar-dom, pajak-kendaraan-dom, donasi-dom, admin-overview-dom, admin-leaderboard-dom, profile-admin-dom, modal-dom, stage7-dom, topbar-dom, ui-batch2-dom, material-tiers-dom, skeleton-dom + e2e.
- Perbaikan susulan saat penyesuaian suite DOM: (1) fallback sensus TERKAYA tanpa wilayah masih `fmtRp(x.usd)` (menganggap USD) → `fmtIDR(x.usd)` (saldo tersimpan lokal = Rp di sana); (2) balapan maybeTick vs klik Tarik deposito: tick bisa mematangkan deposito sebelum/selama request withdraw → withdraw kini mengembalikan sukses `alreadySettled` (pokok + bunga sudah dikreditkan tick, tanpa kredit ganda) alih-alih 400 "sudah tidak aktif" — mencakup TOCTOU di dalam tx (baca ulang status bila UPDATE 0 baris).
- Perbaikan susulan saat CI merah (run #46580776316): (3) migrasi konversi ditulis ulang 2× UPDATE (`UPDATE..FROM` + `NOT IN`) — pg-mem tidak bisa parse subquery korelasi `citizens.home_region_id` di SET sehingga initDb crash di job misc (xp-rollback) + Postgres (pg-test); bentuk baru teruji identik di pg-mem, Postgres, SQLite. (4) Sapu `EXPECTED_VERSION` 7.0.44 → 7.0.45 di SELURUH test/ (79 file) + asersi `schema_version` 59 → 60 (pg-verify 71 cek, pg-test, freelance-dom, + 5 file yang membaca `SCHEMA_VERSION` dari src/db.js) — DOM shard CI merah karena asersi versi basi.
- Perbaikan susulan saat CI merah (run #46581728439): (5) upkeep militer M2 di e2e dibuat two-tick — saldo 8 USD yang disetel di kurs pra-tick bisa melebihi total perawatan 15 USD bila kurs naik ≥87,5% (terjadi di CI: tanpa desersi); tick 1 menutup perang + produksi, baca kurs pasca-tick, setel saldo, tick 2 menjalankan perawatan. (6) `test/pg-concurrency.mjs` [1]/[6]: harga pasar dikirim mentah 9 (dibaca 9 lokal → 400 "harga terlalu kecil") → `toLocal(9)` = 164.700 + asersi bayar/terima dalam lokal (90 USD → 1.647.000, 88,2 → 1.614.060; kas negara tetap USD).

## Dashboard Tidak Lagi Loncat Setiap Klik Kerja / Makan / Latih (v7.0.47, skema tetap 60 — 1 Des 2026)
- Laporan: Vincent (PL-000038), Discord #bugs 1 Des 12:55 WIB — dashboard loncat/turun sendiri SETIAP kali klik kerja, makan roti, atau up stat (fix-queue #80). Perintah bos 13:02 WIB: "bug diutamakan, apalagi yang fatal" — fix ini lompat antrean di depan fitur. Perangkat pelapor (jawaban Vincent 13:03 WIB): HP Google Chrome — reproduksi + perbaikan difokuskan ke viewport HP (tes memakai 390×700; layar pendek membuat jepitan scroll saat render ulang jauh lebih terasa).
- Akar penyebab (public/js/app.js, `route()` + `ROUTES.dashboard`): tiap aksi memanggil `refreshMe()` + `route()`, dan dashboard mengganti SELURUH `#page.innerHTML` dengan versi skeleton yang jauh lebih pendek (10+ panel: misi, kronik, wilayah, peta, angka, inventaris, konvoi, away, issues — semua skeleton dulu). Browser menjepit `window.scrollY` ke tinggi halaman yang menciut; panel lalu terisi kembali satu per satu TANPA mengembalikan posisi scroll — pengguna yang sedang di tombol shift/latih berakhir di posisi lain. Bukan `scrollIntoView`/`focus` (keduanya sudah `preventScroll`/hanya di panduan kronik), bukan polling 30 detik (hanya `renderHUD`, tidak `route()`).
- Perbaikan: `route()` menyimpan `window.scrollY` sebelum render dan mengembalikannya lewat `restoreScrollY()` setelah route selesai — HANYA bila slug-nya sama (render ulang halaman yang sama; pindah halaman tidak diubah). `restoreScrollY` memakai `behavior: 'instant'` supaya tidak kena animasi `html { scroll-behavior: smooth }`. `ROUTES.dashboard` kini ikut menunggu `fillAway`, `fillIssues`, dan kartu push (`maybeShowPushCard`, disisipkan di ATAS dashboard) di `Promise.allSettled` yang sama, supaya pengembalian posisi tidak didahului isi yang masih bergerak.
- Bukan regresi v7.0.45: mekanisme ini sudah ada sejak dashboard render-ulang penuh diperkenalkan; baru dilaporkan sekarang (kemungkinan karena dashboard makin panjang — panel bertambah — sehingga jepitan scroll makin terasa). Tidak ada perubahan aturan main, harga, atau saldo.
- Tes: `test/dashboard-jump-dom.js` (baru, port 3487): jsdom tanpa mesin layout — geometri dijepit/disimpulasikan (scrollTo/scrollY di-stub, jepitan browser saat `#page` diganti disimulasikan lewat hook innerHTML + tinggi tiruan dari panel vs skeleton, pola yang sama dengan cs-panel-scroll-dom.js). Klik latih + klik makan roti → posisi scroll kembali ke nilai sebelum klik; pindah halaman TIDAK mengembalikan scroll (perilaku navigasi tidak diubah). Sapu EXPECTED_VERSION → 7.0.47 di semua test/. Skema tetap 60 (tanpa migrasi). Total panduan tetap 245 (tanpa entri baru).
- Versi 7.0.47 (klaim tentatif 7.0.46 saat cabang dibuat; renumber saat merge — 7.0.46 sudah dipakai uang-daerah-pegangan). Skema tetap 60.
## Batu Bara T2 Tidak Terhitung di Konvoi (bug #84, v7.0.52 tentatif — 1 Des 2026)
- Laporan: xiaofang (Discord #bugs 1 Des 17:35 WIB) — Batu Bara T2 ×14 tidak kebaca di panel Bangun Konvoi (tampil "BATU BARA 0/20") + 2 screenshot. Admin (Hermedsss) membalas 17:37 WIB meminta info jumlah Batu Bara T1 pemain.
- Akar penyebab (`src/api-core.js`): `GET /api/convoy` menghitung stok dengan `WHERE i.tier = 1` dan `POST /api/convoy/build` juga hanya memeriksa + memotong stok tier 1 (`takeItem(..., 1, ...)`) — padahal aturan substitusi v7.0.16 (1× T+1 = 2× setingkat, komoditas sama) sudah berlaku di produksi tapi tidak pernah diterapkan ke konvoi. Jadi T2 ×14 (nilai 28) tampil 0/20 dan bangun selalu ditolak.
- Perbaikan: kedua endpoint kini memakai helper substitusi yang sama seperti produksi — `GET` menghitung `owned` via `substitutableValue(rows, 1)` per komoditas (semua tier ≥ 1); `POST` memeriksa nilai substitusi (`value < qty` → pesan "Bahan tidak cukup: Batu Bara 18/20") lalu mengonsumsi via `planTierSubstitution(qty, rows, 1)` (setingkat dulu, unit utuh, kelebihan hangus) dengan `takeItem` per tier. Panel `#/convoy` (`public/js/app.js`) tidak diubah kodenya — ia merender `owned` dari API — hanya teks penjelas ditambah "Bahan tingkat atas bisa menggantikan: 1× T2 = 2× T1 (komoditas sama)". Komentar cakupan substitusi di `src/game.js` diperbarui (kini berlaku juga untuk konvoi; tetap TIDAK berlaku untuk biaya dirikan/naik tingkat perusahaan). Tanpa migrasi skema (tetap 61), tanpa panduan baru (total tetap 246), tanpa endpoint baru.
- Cakupan meluas (xiaofang 18:08 WIB, T1 = 0 dikonfirmasi): Batu Bara T2 ×4 JUGA terhitung 0 di form "bikin perusahaan" (pendirian). Keputusan: pendirian TETAP T1-only BY DESIGN (aturan v7.0.16 yang eksplisit — `takeItem(..., 1, ...)` di POST /api/companies + upgrade, pesan error sudah menyebut "(tingkat 1)"), jadi yang diperbaiki hanya TAMPILANNYA: form pendirian (`public/js/app.js`, `matsHtml`) kini melacak juga stok tingkat 2+ dan bila T1 kurang tapi pemain punya tingkat atas, menampilkan "— ada N× tingkat atas, tapi pendirian butuh T1" (contoh xiaofang: "10× Batu Bara (punya 0) — ada 4× tingkat atas, tapi pendirian butuh T1"). Tombol NAIK TINGKAT tidak menampilkan hitungan stok (hanya "50 emas + 10× bahan"), jadi tidak ada yang diperbaiki di sana. Usulan xiaofang soal opsi produksi T1 di perusahaan T2 = fitur pilih-tier-produksi yang sudah dibangun (bukan bagian #84).
- Tes: e2e seksi baru [93] (akun baru konvoi_t2, IP 127.0.113.197): (a) 14× T2 tampil 28/20; (b) bangun Gudang Industri hanya dengan bahan T2 berhasil, Besi T2 habis (15), Batu Bara T2 tersisa 4 (10 dipakai); (c) 9× T2 (=18 < 20) ditolak 400 + bahan utuh; (d) campuran T1 10 + T2 10 Besi dan T2 10 Batu Bara berhasil, konsumsi setingkat dulu, semua habis. Kontrol negatif: di kode tanpa fix, cek (a)/(b)/(d) gagal. Pendirian: `test/company-dom.js` +2 cek (25 → 27) — pemain B (Batu Bara T2 ×4, T1 0) melihat penjelasan "ada 4× tingkat atas, tapi pendirian butuh T1"; kontrol A (T1 80) tidak melihat catatan itu.
- Versi 7.0.52 tentatif (renumber saat merge — #80 ambil 7.0.50, #83 antre duluan). Skema tetap 61. Total panduan tetap 246.
## Dashboard Masih Loncat di HP — Ronde 2 (fix #80 dibuka lagi, v7.0.50 — 1 Des 2026)
- Laporan: Vincent (PL-000038), Discord #bugs 1 Des 16:42 WIB — dashboard MASIH loncat KADANG-KADANG di HP Google Chrome sesudah v7.0.47 live (tidak bisa kirim rekaman layar). Pemicu terkonfirmasi 16:49 WIB: loncat pas klik UP STAT dan pas klik KERJA, kadang-kadang saja. Status #80 diubah Selesai → Antrean.
- Akar penyebab (terbukti di Chromium SUNGGUHAN, bukan jsdom): `restoreScrollY()` v7.0.46 hanya memperbaiki posisi AKHIR. Terukur (viewport HP 390×700, Playwright Chromium 125, semua `/api/*` ditunda 300 ms ala jaringan HP): skeleton dashboard jauh lebih pendek (tinggi dokumen 8278 → 6173 px) — browser MENJEPIT `scrollY` (7402 → 5417) dan frame-frame selama fill berjalan ter-paint di posisi terjepit itu (~370 ms, ~2000 px) SEBELUM restore mengembalikannya. Di jaringan cepat render selesai dalam satu frame sehingga tidak terlihat — makanya jsdom (tanpa paint) dan jaringan cepat tidak pernah menangkapnya, dan loncatnya hanya "kadang-kadang" (tergantung latensi saat klik). Bukan gambar/font (tidak ada `<img>` di dashboard; font sudah termuat), bukan toast (`.toast` fixed), bukan overlay naik level (fixed, tanpa kunci scroll), bukan Monetag (hanya di #/ads), bukan chip delta emas (`.gold-delta` absolute), bukan `pageEnter` (transform saja).
- Perbaikan (`public/js/app.js`, `route()`): render ulang halaman yang sama (restoreY !== null) MENJAGA tinggi `#page` selama render — `minHeight = offsetHeight` sekarang, dibersihkan setelah render selesai (jalur sukses DAN jalur gagal), SEBELUM `restoreScrollY()`, supaya tinggi akhir adalah tinggi konten baru (bila konten baru memang lebih pendek, posisi akhir dijepit sekali ke maks baru — itu benar, bukan loncat). `restoreScrollY()` tetap sebagai jaring pengaman. Pindah halaman tidak diubah (tanpa minHeight). Batasan (jujur): selama fase skeleton di jaringan lambat, viewport bawah bisa tampak kosong sesaat (konten lama sudah diganti skeleton yang lebih pendek di dalam kotak yang dijaga) lalu panel tumbuh kembali ke posisi semula — tidak ada lagi lompat posisi, tapi masih ada kedip isi ~0,5 detik di jaringan sangat lambat. Perbaikan lanjutan yang dicatat (bukan dikerjakan di sini): tunda penggantian `#page.innerHTML` sampai semua fill siap, supaya konten lama tetap tampil sampai swap sekali jadi.
- Tes: `test/dashboard-jump-dom.js` diperluas (18 → 21 cek): model tiruan jsdom kini men-stub `offsetHeight` #page + tinggi tiruan menghormati `style.minHeight`, dan cek baru menegaskan scroll TIDAK PERNAH turun selama render ulang (sampling tiap 50 ms) + minHeight dibersihkan setelah render. Kontrol negatif: di kode tanpa fix, 2 cek baru itu GAGAL (min scrollY 5290 dari 7990 — sama persis dengan reproduksi v7.0.46) sementara 19 cek lama tetap lolos. Verifikasi browser sungguhan (Chromium 125, skenario lambat 300 ms + cepat): LATIH + KERJA, scrollY tetap 7402 sepanjang klik (sebelum fix: turun ke 5417 ~370 ms); screenshot sebelum/tengah/sesudah menunjukkan posisi konten stabil. Skema tetap 61, panduan tetap 246, tanpa versi bump di cabang (renumber saat merge).
## Nama Negara Selamat dari Migrasi (bug #81, v7.0.48, skema tetap 60 — 1 Des 2026)
- Laporan Vincent (PL-000038, Discord #bugs, 1 Des 2026 ~13:16 WIB): notifikasi inbox "Negaramu kini bernama KERAJAAN MALAKA" tapi halaman Negara masih "BELUM DINAMAI" (Diktator · Sosialisme · Ibu kota Kepulauan Riau).
- Akar penyebab (`src/db.js`, `migrateV570Columns`): reset satu-kali v5.7.0 `UPDATE country SET name = NULL WHERE name IS NOT NULL` tidak di-gate — ikut jalan di tiap migrasi ulang (naik SCHEMA_VERSION), jadi tiap deploy yang menaikkan skema menghapus semua nama negara yang sudah ditetapkan (presiden/pendiri/mosi). Terakhir: deploy v7.0.46 (skema 59 → 60, live 13:30 WIB) menghapus KERAJAAN MALAKA dkk. Semua jalur baca (GET /api/country, /api/elections, /api/profile, /api/me) memakai `getMyCountry` yang sama dan konsisten — bukan salah baca, namanya memang sudah NULL di DB. Reproduksi: `test/nama-negara-check.mjs` (sebelum perbaikan: 4 lolos 3 gagal — kedua nama NULL setelah initDb ulang; sesudah: 7/7).
- Perbaikan: baris reset DIHAPUS dari `migrateV570Columns` (logika ALTER COLUMN name DROP NOT NULL dipertahankan untuk DB lama). Tanpa migrasi skema (tetap 60), tanpa endpoint baru, tanpa panduan baru (total tetap 245).
- Batasan (jujur): nama yang sudah terhapus sebelum perbaikan TIDAK bisa dipulihkan otomatis — tidak ada riwayat nama di DB (satu-satunya jejak: isi notifikasi). Presiden/pendiri bisa menetapkan ulang langsung bila parlemen belum pernah duduk, atau lewat mosi parlemen (3 hari voting). Perlu tindak lanjut admin/CS: beri tahu negara yang terdampak.
- Tes: suite baru `test/nama-negara-dom.js` (port 3542: versi 7.0.48, panduan 245, cek migrasi 7/7, alur penamaan langsung end-to-end + DOM #/country + #/elections, keunikan nama + tolak namai ulang) + `test/nama-negara-check.mjs`.
- Versi 7.0.48 (klaim tentatif 7.0.47 saat cabang dibuat; renumber saat merge — 7.0.47 sudah dipakai dashboard-loncat). Skema tetap 60. Total panduan tetap 245.

## KTP Digital — Kartu Identitas Warga Negara (v7.0.49, skema 60 → 61 — 1 Des 2026)
- Fitur: setiap warga negara punya KTP digital — nama, nomor KTP (= ID pemain, mis. PL-000001), negara, wilayah, level, tanggal terbit. KTP terbit otomatis (lazy `ensureKtp()`, `src/api-civic.js`) saat warga mendapat kewarganegaraan (dirikan negara / gabung / pindah) dan diperbarui saat pindah kewarganegaraan (negara + wilayah baru, tanggal terbit baru); gagal perbarui tidak menggagalkan pindah. Tanpa kewarganegaraan = tanpa KTP. Kartu tampil di `#/profile` (`#ktp-card`, `#ktp-number`); profil publik `GET /api/profile/:username` memuat `ktp` yang sama; `GET /api/ktp` (auth + citizen) mengembalikan `{ hasKtp, ktp }` (401 bila belum login, hasKtp false bila belum bernegara — bukan error). Kunci i18n `ktp.*` (id + en); panduan `negara-21`.
- Migrasi (`src/db.js`, `migrateKtp`, skema 60 → 61): tabel baru `ktp` (citizen_id PK → citizens, country_id, home_region_id, issued_at) + indeks `idx_ktp_country`; backfill sekali saat live — semua warga yang wilayah asalnya sudah bernegara langsung punya KTP (issued_at = waktu migrasi), disaring di JS (tanpa subquery berkorelasi, aman di SQLite/pg-mem/Postgres). Idempotent (guard `hasTable`, tidak ada DROP). Tanpa kolom identity / setval — tidak ada risiko pola setval tabel kosong (outage 30 Nov).
- Tes: suite baru `test/ktp-dom.js` (port 3523: versi 7.0.49, panduan 246, 17 cek — tanpa negara, dirikan negara, idempotent, kartu profil, profil publik, panduan negara-21, i18n) + e2e seksi [92] baru (tanpa negara → terbit → pindah ke wilayah merdeka → tanpa KTP → kembali bernegara → KTP baru tanggal baru; panduan + 401).
- Versi 7.0.49 (klaim tentatif 7.0.22 saat cabang dibuat; renumber saat merge — e2e [84] sudah dipakai transfer-bank, dinomori ulang jadi [92]; IP seksi 127.0.113.84 juga dipakai [84], digeser ke 127.0.113.196; `PARLIAMENT_MAJORITY` dari import cabang tidak dipakai di api-civic.js dan sudah dihapus dari game.js master di v7.0.20, jadi tidak dibawa). Skema 60 → 61 (tabel ktp + backfill). Total panduan 245 → 246 (entri baru negara-21).

## Daftar Partai Diacak + Sebar 10% Anggota Partai Terbesar (perintah pemilik 1 Des 2026)
- Acak urutan daftar gabung (v7.0.65, skema 62 → 63 — 1 Des 2026): daftar PETA KEKUATAN di `#/parties` diacak tiap kali halaman dibuka (Fisher-Yates, `shuffleArr()` di `public/js/app.js`) — partai terbesar tidak boleh selalu di atas. Shuffle HANYA di render client halaman gabung; API `GET /api/parties` TIDAK diubah (tetap `ORDER BY seats DESC, members DESC`) — halaman Pemilu hanya memakai `parties.mine` + `parties.members` dari endpoint itu, dan surat suara parlemen datang dari `GET /api/elections`, jadi urutan pemilu/parlemen tidak tersentuh. Panel menampilkan keterangan "Urutan partai di bawah diacak setiap kali halaman ini dibuka".
- Sebar anggota partai terbesar — SATU KALI saat update live (migrasi `migratePartyRedistribution`, `src/db.js`, skema 62 → 63): 10% anggota partai terbesar (berdasarkan jumlah anggota — role leader/secretary/member dengan `citizens.party_id` sebagai penanda kanonik) dipindah paksa ke MASING-MASING partai lain yang bertipe terbuka (open). Per tujuan: floor(10% × total anggota sumber), min 1 selama masih ada anggota yang bisa dipindah; bila anggota non-ketua tak cukup, dibagi round-robin (tiap tujuan dapat giliran, urutan tujuan id menaik) sampai habis. Yang dipindah anggota acak (diundi Fisher-Yates di JS — bukan `ORDER BY RANDOM`, supaya aman di SQLite/pg-mem/Postgres); ketua TIDAK PERNAH pindah; yang dipindah jadi member biasa (role `member`) di partai tujuan; partai closed/application TIDAK menerima. Yang dipindah mendapat notifikasi kategori PARTAI ("Kamu dipindah ke partai lain"). Mekanisme sekali-jalan dua lapis (pola `migrateLocalCurrency`): (1) bump skema 62 → 63 — rantai migrasi `initDb` hanya jalan bila penanda versi lama; (2) flag db_meta `party_redistribution_done` — bila rantai dijalankan ulang dengan penanda versi dimundurkan pun, migrasi tetap dilewati. Tanpa partai open lain / sumber hanya ketua → no-op yang aman (flag tetap ditulis).
- Efek samping yang diperiksa (bukan asumsi): chat partai dihitung dari `citizens.party_id` tiap request (`validateRoom`) — yang dipindah otomatis dapat chat partai baru; kursi parlemen (`party_seats`) tidak berubah; status MP (`isMpCitizen`) dihitung dari party_id + kursi — yang dipindah bisa kehilangan/mendapat status MP seperti bila keluar-gabung manual; pendaftaran pemilu + nominasi presiden hanya boleh ketua (ketua tidak pindah); warga yang sedang jadi kandidat di pemilu presiden OPEN dikecualikan dari kolam (baris `election_candidates` menyimpan party_id lama); kronik 'party' + jabatan menteri tidak terkait partai; sekretaris yang dipindah jadi member biasa.
- Tes: `test/party-dom.js` seksi (7) — `Math.random()` di-stub ke 0, permutasi Fisher-Yates dihitung persis vs urutan API (seats DESC); skrip terpisah `test/migrate-party-redistribution-check.mjs` (27 cek, dijalankan party-dom.js sebagai proses anak dengan DB scratch — pola `migrate-local-currency-check.mjs`): skema 63 + flag, skenario A rumus 10% (21 anggota → kuota 2, CLOSED/APPL tidak menerima, ketua tetap, total lestari, 4 notifikasi), skenario B min 1 (5 anggota → kuota 1), skenario C round-robin (kolam 2 untuk 3 tujuan), skenario D sekali-jalan (jalan kedua dilewati; initDb ulang setelah penanda versi dimundurkan ke 62 tetap tidak memindah).
- CATATAN TABRAKAN SKEMA (diselesaikan saat merge v7.0.65): cabang ini mengklaim skema 62 — SAMA dengan produksi-tier yang sudah live. Di merge ini migrasi menjadi skema 63 + asersi skema di test/ disapu. Total panduan tetap 247 (tidak ada entri panduan baru — penjelasan ke pemain lewat notifikasi PARTAI).
## Pita Harga Berjalan di Atas Papan Pasar — "Market Ticker Tape" (v7.0.66, Lane 2 — poles berkelanjutan, 30 Nov 2026 15:51 WIB)

- Pola dari internet: "Ticker Tape" (finaquotes.com/widgets/ticker-tape — strip harga berjalan di header/situs trading; webdevpuneet.com Live Currency Ticker — track digandakan 2× supaya marquee berputar mulus; CodePen Infinite Scroll Animation — dua daftar identik + `translateX(-100% - gap)` + jeda saat hover). Adaptasi ke Parlementer: pita di atas PAPAN PASAR (#/market + #/global), memakai data papan yang sama (harga terbaik tiap komoditas).
- Implementasi (murni klien, `public/js/app.js` + `public/css/style.css`): helper `tickerItemHtml(scope, c)` + `marketTickerHtml(scope, commodities)` di samping `boardPriceHtml`; peta pembanding sesi sendiri `lastTickerPrice` (terpisah dari `lastBestPrice` milik Price Flash — keduanya membandingkan render ini dengan render sebelumnya, jadi arah panah pita selalu sama dengan arah kedip papan, dan tidak saling mengganggu). Isi track digandakan 2× dalam satu `.ticker-track` (`width: max-content`, animasi `tickerScroll` 30 dtk linear infinite → `translateX(-50%)`; tiap `.ticker-item` membawa `margin-right: 28px` sendiri supaya titik tengahnya persis). Jeda saat hover (`animation-play-state: paused`); tepi memudar (mask-image linear-gradient); `aria-hidden="true"` (harga sama sudah ada — dan terbaca screen reader — di papan). Bila belum ada penawaran sama sekali, pita disembunyikan (tidak ada strip kosong). `prefers-reduced-motion`: animasi mati, pita bisa di-scroll horizontal (`overflow-x: auto`).
- TIDAK diubah (sengaja): aturan main/harga/payout, API pasar, skema (tetap 55), Price Flash papan (v6.0.15), tanpa entri panduan baru.
- Tes: `test/market-ticker-dom.js` (baru, port 3476, 33 cek: CSS lengkap; tanpa penawaran = tanpa pita; render pertama polos + isi 2×; naik 9 → 12 = "▲ 33,3%" ticker-up, Besi polos, Price Flash papan tetap jalan; tanpa perubahan = tanpa delta; reduced-motion) + regresi market-flash-dom 30/30 + market-dom 17/17 + economy-tabs-dom 21/21 — total 101 cek, 0 gagal. Klaim versi 7.0.32 tentatif saat cabang dibuat; dinomori ulang menjadi v7.0.66 saat merge (cabang fork dari v7.0.30).
## Limit Pinjaman 10× Kekayaan (v7.0.25, 30 Nov 2026, perintah pemilik 12:12 WIB — "limit pinjaman itu 10× kekayaan pemain")
- Menggantikan aturan level-based yang dibangun pagi harinya (Rupiah level × Rp500.000, emas level × 5). Alasan pemilik tidak dinyatakan — yang dicatat: limit kini mengikuti kekayaan, bukan level.
- **Definisi kekayaan (baru — game belum punya konsep kekayaan/net worth sebelum ini; grep 'kekayaan' hanya menemukan teks flavor sensus nasional):** total kekayaan LIKUID = saldo Rupiah (kolom `usd`) + emas × kurs tengah FX. Kurs tengah = `goldFxMidRate` (rata-rata penawaran jual terbaik + beli terbaik FX yang masih berlaku, di `src/api-civic.js` — port identik dari branch pajak-kendaraan); bila belum ada penawaran FX, kurs acuan `MINT_RATE` = 10 USD/emas = Rp183.000/emas (sama nilainya dengan `GOLD_FX_FALLBACK_RATE_USD` di branch pajak-kendaraan; branch ini memakai `MINT_RATE` supaya tidak ada konstanta ganda saat merge). TIDAK termasuk saham, perusahaan, atau barang inventaris — hanya saldo + emas.
- **Limit per mata uang pinjaman** (`loanLimit(citizen, currency)` di `src/api-bank.js`, diekspor): Rupiah = 10 × kekayaan (USD); emas = 10 × kekayaan (USD) ÷ kurs (USD/emas). Limit dihitung dari saldo SAAT request (citizen dimuat ulang per request oleh `citizenRequired`) — jadi saldo berubah (pinjam, belanja, terima transfer) langsung mengubah limit pinjaman berikutnya. Kekayaan 0 → limit 0 (tidak bisa pinjam sama sekali). Yang TETAP: min pinjam Rp100.000 / 1 emas; pagu per-bank (bank tidak boleh meminjamkan melebihi total simpanannya); telat = denda +1%/hari (maks +30%) + diblokir pinjam baru + pemilik diberitahu; bayar awal = bunga penuh; pinjam butuh kewarganegaraan. Pesan error menyebut limit + kekayaan + kurs ("Batas pinjamanmu ... (10× kekayaanmu ... — saldo + emas × kurs ... USD/emas)").
- **Catatan merge:** `goldFxMidRate` di `src/api-civic.js` ini port identik dari branch pajak-kendaraan (yang juga menambahkannya di tempat yang sama, sebelum `applyIncomeTax`) — saat kedua branch merge, fungsi ini tinggal digabung jadi satu definisi. `MINT_RATE` (bukan `GOLD_FX_FALLBACK_RATE_USD`) dipakai sebagai fallback supaya tidak ada konstanta ganda.
- **Teks yang diperbarui:** hint pinjaman di `#/transfer` (`public/js/app.js`), panduan ekonomi-25 (`public/js/guide-data.js`), komentar header `src/api-bank.js`.
- **Tes:** `test/bank-pemain-dom.js` (peminjam usd 1000 + emas 100 → kekayaan 2000 USD → limit 20000 USD / 200 emas: pinjam 25000 USD + 250 emas DITOLAK; pemain level 10 berkekayaan 0 DITOLAK; pinjam 5000 USD sukses — jauh di atas batas lama level×Rp500.000 ≈ 273 USD) + e2e seksi [87] (cek limit yang sama + pinjam besar 5000 USD lalu lunasi 5500; `DELETE FROM fx_offers` di awal [87] supaya kurs acuan 10 deterministik — [87] seksi terakhir, tidak ada yang terpengaruh).
## Adaptasi Bank Pemain ke Mata Uang Daerah (v7.0.67, 2 Des 2026 — cabang fork v7.0.20, pra-v7.0.46)
- **Kenapa:** merge v7.0.66 BERHENTI karena logika uang cabang masih semantik lama: `citizens.usd` dibaca mentah sebagai USD, padahal sejak v7.0.46 kolom itu menyimpan UNIT LOKAL. Contoh nyata: pemain JWRp 10.554.000 kurs 1,734 (≈ USD 1.000) dibaca kekayaan USD 10.554.000 → limit ~Rp1,93 triliun; bunga bank sistem masuk `treasury_usd` mencampur unit lokal ke kas USD; minimum "Rp100.000" jadi 5,46 unit lokal. Tes pra-46 HIJAU terhadap semantik rusak — hijau tes bukan bukti aman.
- **Keputusan parent (jangan diubah):** denominasi internal pinjaman = ACUAN USD seperti deposito; pagu bank dihitung dalam acuan USD (jumlahkan `localToUsd` per penabung, kurs domisili masing-masing); tampil ke pemain dalam mata uang daerah. Helper `usdToLocal`/`localToUsd`/`rupiahToLocal`/`localToRupiah` (game.js) + `homeCurrencyFor`/`fmtLocalMoney` (util.js) di-port VERBATIM dari master; kolom `regions.currency_code`/`exchange_rate` di-backfill via `addCol` di `migratePlayerBanks` — DIHAPUS saat merge v7.0.67 (master sudah punya kedua kolom itu).
- **Yang berubah:** `loanLimit` (kekayaan = localToUsd(saldo lokal) + emas × FX); `bankDeposits` (per-penabung localToUsd); POST loan (input lokal, min Rp100.000 dicek via localToRupiah, pokok/bunga acuan USD, respons + `*_local`/`curCode`); repay (bayar lokal peminjam, gain ke pemilik dalam lokal pemilik); `processBankDaily` (bunga tabungan dihitung acuan USD, dibayar lokal masing-masing pihak); klien `#/transfer` (panel bank + form pinjam tampil/input lokal; `fmtAmt` transfer TIDAK disentuh — domain master saat merge). Juga diperbaiki: pesan error minimum lama memakai `fmtRp(LOAN_MIN_IDR_RP)` yang menampilkan Rp1.830.000.000 (fmtRp mengalikan 18300) → kini `fmtIDR`.
- **Perbaikan merge-time (v7.0.67):** `migratePlayerBanks` kini memanggil `ensurePgIdentity(t, 'player_banks'/'bank_loans')` — tanpa itu INSERT tanpa id gagal di Postgres sungguhan (pola insiden setval 30 Nov 2026); backfill `regions.currency_code`/`exchange_rate` dihapus (sudah ada di master).
- **Tes:** bank-pemain-dom 97 cek (fixture wilayah kurs 1,83 = faktor 10.000 lokal/USD; bunga tabungan 2 hari = 13,33 USD → 133.300 lokal; seksi (12) JWRp: 200.000.000 lokal DITOLAK, 50.000.000 lokal ok principal 4.737,7 USD) + e2e [87] (sama + (h) JWRp). **Kontrol negatif terverifikasi:** kembalikan `loanLimit` lama sesaat → 12 cek gagal, termasuk JWRp 200 jt LOLOS (status 200) — cek baru memang mendeteksi semantik lama. Skema 64, panduan ekonomi-25 (total 247 → 248), VERSION 7.0.67.
- **PERINGATAN UNTUK MERGE AGENT:** tick harian master menghitung ulang `exchange_rate` dari cityIndex tiap hari (master tick.js `applyRegionCurrencyRates`) — cabang ini tidak punya itu, jadi fixture kurs di tes ini deterministik; tes HASIL MERGE wajib set kurs SETELAH daily tick pertama (atau baca kurs dinamis), kalau tidak tick menimpa kurs fixture.
## Saham Publik + Dividen (v7.0.68, 30 Nov 2026, perintah pemilik 10:33 WIB; diadaptasi ke mata uang daerah 2 Des 2026)
- Perintah pemilik: "Adain juga saham dari perusahaan-perusahaan pemain" → "saham nya publik, bisa dibeli pemain" → "ada dividen". Bursa di `#/saham` (drawer Ekonomi, `nav.shares`).
- UANG (diadaptasi ke model mata uang daerah v7.0.46 — cabang asli fork v7.0.18, semantik pra-46, DIBANGUN ULANG dari master v7.0.65 via cherry-pick 52dafd9): denominasi internal harga/dividen/refund = **acuan USD** (seperti deposito). Harga IPO yang diinput pemilik (Rp di UI lama) → konversi dari **mata uang daerah pemilik saat IPO** (`localToUsd` dengan kurs domisili pemilik). Cek saldo + debit/kredit dikonversi **per pihak**: `localToUsd` saat membayar, `usdToLocal` saat menerima — dividen/refund dikonversi per penerima (tiap pemegang kurs domisilinya beda). Tampil ke pemain dalam mata uang daerah (`fmtLocalMoney` + `homeCurrencyFor`), bukan `fmtRp`. Harga IPO TIDAK PERNAH berubah — satu sumber kebenaran untuk band harga jual + refund hapus perusahaan.
- IPO (`POST /api/shares/:companyId/ipo`): pemilik menetapkan total saham (100–10.000 lembar, default 1.000) + harga/lembar (Rp1.000–Rp10.000.000, default Rp10.000) + % dividen (0–50, default 30). Syarat: perusahaan tingkat 2+ (sudah jalan — naik tingkat butuh 50 emas + bahan) + belum pernah IPO. Maksimal **49%** lembar dijual ke publik (`SHARE_MAX_PUBLIC_PCT`) — pemilik tetap pegang kendali 51%+. Konstanta di `src/game.js` (`SHARE_*`).
- Beli IPO (`POST /api/shares/:companyId/buy`): siapa saja (kecuali pemilik) membeli dari jatah publik; uang pembeli langsung masuk ke pemilik (dana IPO). Atomik (kunci listing + warga, `tx`).
- Pasar sekunder — order jual (`POST /api/shares/:companyId/sell`): pemegang memasang N lembar @ harga pilihannya, **50–200% harga IPO** (band anti harga absurd); lembar DIKUNCI dari holding saat order dibuat (tetap milik penjual, tetap terima dividen). Beli order (`POST /api/shares/orders/:id/buy`): dibeli UTUH (tanpa partial fill) — uang ke penjual, lembar ke pembeli. Batal (`POST .../cancel`): hanya penjual, lembar kembali ke holding.
- Kepemilikan: `share_holdings` hanya mencatat lembar PUBLIK (satu baris per perusahaan+warga). Pemilik TIDAK punya baris — dia memegang sisa (total − publik) secara implisit, termasuk untuk dividen.
- Dividen (`settleShareDividends`, `src/api-shares.js`, dipanggil `runDailyTick` di `src/tick.js` SEKALI per hari dunia, try/catch supaya gagal dividen tidak menggagalkan tick): hanya perusahaan publik yang **benar-benar berproduksi hari itu** (unit dicatat di loop produksi tick — `produced` map; stok habis = 0 unit = tanpa dividen). Nilai produksi = unit × harga acuan bertingkat produk (`tieredRef(ref_usd, level)`). Pool = floor(nilai × dividend_pct%) (default 30%). Per lembar = pool ÷ total lembar terbit; tiap pemegang (termasuk pemilik atas sisa lembarnya) menerima floor(per lembar × lembarnya); **sisa pembulatan jatuh ke pemilik**. Syarat: ada ≥1 lembar di tangan publik dan pool > 0. Satu transaksi per perusahaan; kegagalan satu perusahaan tidak menghentikan yang lain. Kredit ke `citizens.usd` + baris `share_dividends` (hari dunia, per lembar, jumlah lembar, jumlah diterima, nilai produksi) + notifikasi EKONOMI per pemegang. Dividen adalah bagi hasil dari nilai produksi — pemilik tetap menyimpan BARANG produksinya di inventaris (uang dividen dibayar sistem sebagai nilai pasar produksi, seperti hadiah misi — bukan dari saldo pemilik).
- Ubah % dividen (`PATCH /api/shares/:companyId/dividend-pct`): pemilik, 0–50%.
- Riwayat dividen (`GET /api/shares/dividends`): 50 terakhir milik saya (LEFT JOIN perusahaan — perusahaan yang sudah dihapus tampil "(dihapus)").
- Hapus perusahaan publik (`refundAndCloseListing`, dipakai `api-core.js` POST /api/companies/:id/delete): beli kembali SEMUA saham publik seharga IPO dari saldo pemilik — bila saldo tidak cukup, hapus DITOLAK (400). Pemegang + penjual order terbuka dibayar + diberi tahu; holding/order/listing dihapus; **riwayat dividen dipertahankan** (audit). Respons hapus kini menyertakan `refundedSharesLocal` (mata uang daerah pemilik) + `refundedSharesUsd` (acuan USD).
- Skema 63→64: `company_shares` (listing, UNIQUE company_id), `share_holdings` (UNIQUE company+citizen), `share_orders` (open/filled/cancelled), `share_dividends` (riwayat per hari dunia).
- i18n: `nav.shares` + 15 kunci `saham.*` (id + en). Panduan: `ekonomi-26` (total 248 → 249). Halaman `#/shares` (`ROUTES.shares` → `renderSharesPage()` di `public/js/shares-ui.js`, diekstrak dari app.js per aturan app.js dibekukan): cara kerja, daftar publik (beli IPO + order jual), Saham Saya (jual), Order Jual Saya (batal), Perusahaanku (IPO + ubah % dividen), Riwayat Dividen. Drawer Ekonomi + satu bullet di panel CARA KERJA #/companies.
- Tes: `test/saham-publik-dom.js` (baru, diadaptasi ke semantik pasca-46 + cek eksplisit JWRp/divIden per penerima/buyback) + e2e seksi saham (baru, [98]) + sapu EXPECTED_VERSION 7.0.65 → 7.0.68 di semua test/ dan total panduan 248 → 249.
## Hotfix Bursa 500 (v7.0.69, 2 Des 2026, bug kritis live — GET /api/shares 500 untuk semua pemain)
- Gejala (dilaporkan bos 06:24 WIB, screenshot #/shares): halaman Bursa (`#/shares`) konsisten "GAGAL MEMUAT HALAMAN / Gagal memuat bursa.", tombol COBA LAGI hasil sama; GET /api/shares langsung → `{"error":"Gagal memuat bursa."}`. Halaman Bank & Transfer (`#/transfer`) normal — bukan gangguan umum.
- Akar — TABRAKAN NOMOR SCHEMA_VERSION: bank v7.0.67 menaikkan `SCHEMA_VERSION` ke 64 dan live sudah menyimpan `schema_version=64`. Saham v7.0.68 MEMPERTAHANKAN 64. `initDb()` jalur cepat (`src/db.js:1624`: versi tersimpan == `SCHEMA_VERSION` → `return` setelah `runDataFixups()`, tanpa `schema()`) membuat `CREATE TABLE IF NOT EXISTS company_shares/share_holdings/share_orders/share_dividends` — yang HANYA ada di `schema()`, bukan di migrasi mana pun (`migrateShareColumns` hanya menambah `citizens.share_code` + index, dan itu pun sudah ada di master sebelum merge saham) — TIDAK PERNAH jalan di live. Query pertama GET /api/shares (`no such table: company_shares`) → catch `src/api-shares.js:148` → 500. Tes tidak pernah menangkap: DB tes selalu baru (jalur lambat → `schema()` jalan → tabel ada). Terverifikasi sebelum perbaikan dengan simulasi kondisi live (DB skema 64 tanpa 4 tabel saham → boot ulang → tabel tetap tidak ada + GET /api/shares 500, log server `no such table: company_shares`).
- Perbaikan (hotfix ini, v7.0.69): `SCHEMA_VERSION` 64 → 65 (`src/db.js:1830`) sehingga boot live berikutnya menempuh jalur lambat SEKALI — `schema()` membuat 4 tabel yang hilang + semua migrasi jalan + penanda jadi 65. `VERSION` 7.0.68 → 7.0.69. Sapu EXPECTED_VERSION → 7.0.69 di semua test/ + asersi skema 64 → 65 (hanya pola konteks skema). Audit diff `8e435a5b..0f22a239` (`src/db.js`): satu-satunya objek skema dari v7.0.68 yang hilang di live adalah 4 tabel itu (plus `TABLE_NAMES` yang bukan DDL); `citizens.share_code` + `idx_share_code` sudah ada di live.
- Tes regresi WAJIB: `test/bursa-schema-recovery-dom.js` (baru, port 3541) — simulasikan kondisi live (DROP 4 tabel + penanda skema kembali 64, `share_code` tetap ada) → boot ulang → assert 4 tabel ada lagi + penanda 65 + GET /api/shares 200 + versi 7.0.69. Terverifikasi GAGAL di kode lama (8 lolos, 6 gagal — termasuk GET /api/shares 500 persis gejala live) dan HIJAU di kode perbaikan (14/14).
- PELAJARAN (juga di AGENTS.md): (1) DUA CABANG JANGAN PERNAH KLAIM NOMOR SCHEMA_VERSION YANG SAMA — merger kedua yang menyentuh skema WAJIB bump +1 dari live, berapa pun klaim cabangnya. (2) Tabel baru yang hanya ada di `schema()` (bukan di migrasi) HANYA terbentuk bila versi naik — audit ini di setiap merge yang menambah tabel. (3) Tes regresi skema harus mensimulasikan DB LAMA (versi tersimpan + tabel hilang), bukan hanya DB baru.
- Blast radius: hanya fitur saham (satu-satunya referensi 4 tabel di luar `db.js` adalah `api-shares.js`); tick harian tidak kena; tidak ada perubahan aturan/harga/data pemain.
## Admin Atur Level Pemain (v7.0.70, 2 Des 2026 — perintah pemilik "prioritas sekarang")
- **Fitur:** admin bisa mengubah level seorang pemain dari Panel Admin (#/admin, kartu pemain — baris "Ubah Level" tepat setelah baris Level): input angka + tombol, confirm dulu, lalu POST. Tanpa ini admin harus ubah langsung di database.
- **Endpoint:** `POST /api/admin/users/:id/level` { level } — `authRequired` + `admin` (non-admin 403; rate limit admin 120 POST/jam seperti aksi admin lain). `:id` = users.id angka atau PL-xxx (pakai `parseTargetId`, pola yang sama dengan GET /api/admin/players). Respons { ok, user_id, level, xp: 0 }.
- **Semantik level ↔ XP (keputusan desain, jangan diubah diam-diam):** level = kolom `citizens.level`; XP tersimpan = sisa dalam level berjalan (`xpForLevel(L) = L*100`, game.js). TIDAK ADA LEVEL_MAX di kode game — achievement tertinggi `level_50` — jadi rentang admin **1–100** (di atas semua konten level, mencegah angka absurd). Set level L → `level = L, xp = 0` (awal level L; xp selalu dalam [0, L*100)). BUKAN naik level normal: TANPA emas level-up (5 × level baru per level di addXp), TANPA payout referral Level 3, TANPA penanda kronik 'level5' — murni alat koreksi admin (mis. perbaiki level hasil exploit). Pemain tetap bisa mengklaim achievement level (10/20/35/50) lewat alur klaim normal karena kini memenuhi syarat levelnya. Naik maupun TURUN level diizinkan (turun = koreksi level terinflasi).
- **Audit + notifikasi:** tiap perubahan dicatat di `admin_actions` (action 'level', detail "Level A → B (XP direset ke 0)") — tampil di LOG ADMIN panel — dan pemain diberi notifikasi kategori ADMIN ("Levelmu diubah admin").
- **UI (app.js DIBEKUKAN):** logika di file baru `public/js/admin-level.js` (global `AdminLevel.wire(panel, uid, runAct)`); app.js hanya SATU baris wiring di `ROUTES.admin` (`if (window.AdminLevel) window.AdminLevel.wire(panel, uid, runAct);`); script `admin-level.min.js` dimuat di index.html + ditambahkan ke `npm run build`. Validasi klien: integer 1–100, tolak bila sama dengan level saat ini, confirm sebelum kirim ("XP pemain direset ke 0").
- **Tes:** admin-level-dom (baru) + e2e seksi [98] (baru). Skema tetap 65, tanpa entri panduan baru (fitur admin, bukan pemain), VERSION 7.0.70 (renumber saat merge — hotfix Bursa mengambil 7.0.69 duluan)..

## Menu Bank Pemain + Batas 4 Bank per Negara (v7.0.71, perintah pemilik 2 Des 2026 06:06 WIB)
- Perintah pemilik: "pemain yang mendirikan bank, buatkan menu nya sendiri, bank namanya, dan itu muncul untuk level 1-10+, tapi hanya bisa diakses level 10+, setiap negara cuma boleh punya 4 bank pemain".
- Halaman sendiri `#/bank` (`ROUTES.bank` → `renderBankPage()` di `public/js/bank-menu.js`, diekstrak dari `ROUTES.transfer` per aturan app.js dibekukan): panel pemilik bank (atur bunga, penabung, pinjaman di bankku) + form pendirian PINDAH dari #/transfer ke sini. #/transfer tetap untuk pilih bank + transfer + deposito + pinjaman (panel DAFTAR BANK + PINJAMAN tetap di sana). Judul halaman = nama bank bila pemain sudah punya bank (`🏦 Bank Nusantara Jaya`); bila belum: `BANK PEMAIN & PINJAMAN`.
- Drawer Ekonomi: entri `🏦 Bank` (`nav.bank`, ikon coins) muncul untuk semua pemain login (level 1+ — praktisnya semua). Di bawah Level 10 halaman terbuka tapi TERKUNCI: panel `🔒 BANK TERKUNCI` ("Mendirikan bank butuh Level 10 + 500 emas (kamu Level X)" + syarat 500 emas / max 1 bank / max 4 per negara), tanpa form pendirian dan tanpa tombol PILIH di daftar bank (read-only).
- Batas 4 bank per negara (`BANK_MAX_PER_COUNTRY = 4`, `src/api-bank.js`): `player_banks.country_id` = negara pendiri SAAT pendirian (kolom baru, skema 65→66, backfill bank lama dari negara pemilik saat ini via `home_region_id` → `regions.country_id`; pemilik yang pindah kewarganegaraan sesudahnya tidak memindahkan banknya). `POST /api/bank/found` menolak pendirian ke-5 di negara yang sama (400, "Negaramu sudah punya 4 bank pemain (maksimal).") — dicek sebelum transaksi DAN di dalam transaksi (dua pendirian bersamaan tidak boleh sama-sama lolos). Form di #/bank menampilkan slot negaramu (`Bank di negaramu: 2/4`); bila penuh, tombol dirikan nonaktif + peringatan. `GET /api/bank/list` mengembalikan `myCountryId`/`myCountryName`/`myCountryBankCount`/`myCountryBankLimit` + `country_id` per bank pemain; `GET /api/bank/mine` juga membawa `country_id`. Notifikasi pendirian kini mengarah ke #/bank.
- Aturan lama TETAP: Level 10+, 500 emas, max 1 bank/pemain, nama unik 3–30 karakter, bunga tabungan 0–5% + pinjaman 0–30% per 30 hari, limit pinjaman 10× kekayaan, bunga bank sistem, deposito, transfer.
- i18n: `nav.bank` + 6 kunci `bank.lockedTitle/lockedDesc/countrySlots/countryFull/noCountry/noCountryShort` (id + en). Panduan: `ekonomi-27` (total 249 → 250); `ekonomi-25` diperbarui (panel pemilik kini di #/bank).
- Tes: `test/bank-menu-dom.js` (baru) + e2e seksi [100] + sapu EXPECTED_VERSION 7.0.70 → 7.0.71 di semua test/, skema 65 → 66, total panduan 249 → 250.
## Deteksi Akun Ganda — 1 Orang 1 Akun (v7.0.75, 2 Des 2026, perintah pemilik 06:39 WIB, PRIORITAS — menu deteksi double-IP saat daftar/masuk, perintah pemilik 11:42 WIB)
- **Aturan:** satu orang = satu akun. Deteksi ganda lewat **IP** + **perangkat (device, prioritas)**. Device prioritas karena IP bersama (WiFi rumah/kantor, CGNAT operator seluler) adalah false positive nyata — device ID persisten jauh lebih spesifik.
- **Device (klien, `public/js/device-id.js`, file BARU — app.js dibekukan):** `getDeviceId()` membuat UUID acak (`crypto.randomUUID`, fallback acak manual) yang disimpan di localStorage kunci `parlementer_device_id` (persisten antar sesi; bila localStorage melempar, fallback ID sesi saja). `getDeviceFingerprint()` = hash cyrb53 dari userAgent + ukuran layar + zona waktu + bahasa + platform — **hanya hash yang dikirim/disimpan, detail mentah tidak pernah keluar dari perangkat**. `getDeviceInfo()` mengembalikan `{ deviceId, deviceFp }`. Form login + daftar (`public/js/app.js`, wiring minimal) mengirim info ini via `...(typeof getDeviceInfo === 'function' ? getDeviceInfo() : {})` — guard `typeof` supaya halaman cache lama tanpa device-id.js tidak merusak auth.
- **Server (`src/api-antiganda.js`, file BARU):** `normalizeDevice(body)` — deviceId 8–64 karakter alnum/dash, deviceFp 8–64 hex; bila tidak valid → "tanpa info device" (device check dilewati, bukan error). `clientIp` + `isDetectableIp` (loopback/privat/'unknown' dilewati) dipindah dari api-civic.js ke `src/util.js` sebagai sumber tunggal (perilaku identik; api-civic.js kini impor dari sana).
- **Penegakan registrasi BARU (keras):** POST /api/auth/register menolak (403) bila IP ATAU deviceId sudah terikat akun AKTIF lain (bukan ter-ban — akun ter-ban tidak mengikat). Pesan: "1 orang 1 akun — IP/perangkat ini sudah terdaftar. Hubungi admin/CS bila ini perangkat bersama (mis. keluarga serumah)." Cek dilakukan setelah validasi kode admin bootstrap; registrasi admin bootstrap (kode admin) DIKECUALIKAN (jalur darurat tidak boleh terblokir). Sinyal (IP + device) dicatat di dalam transaksi registrasi yang sama.
- **Akun LAMA (tidak pernah auto-blokir):** login dari IP/device akun lain TETAP BERHASIL (200) — sinyal dicatat + flag `duplicate_flags` dibuat untuk ditinjau admin. Login tidak pernah gagal karena deteksi ini (try/catch di sekeliling pencatatan; kegagalan deteksi tidak merusak login/registrasi — pola `checkVoteIpFraud`).
- **Sidik jari BUKAN kunci pemblokir:** deviceFp yang sama (model HP/layar/bahasa sama) dimiliki banyak orang — hanya deviceId (UUID) + IP yang memblokir. Diverifikasi tes: dua device berbeda dengan fp identik → keduanya boleh daftar.
- **Allowlist admin (wajib — tanpa ini pemain sah terblokir):** tabel `duplicate_allowlist` (kind 'ip'|'device', value, note, created_by). POST /api/admin/duplicates/allowlist (admin-only) + DELETE; registrasi dari IP/device yang di-allowlist TIDAK ditolak; kunci yang di-allowlist TIDAK lagi menghasilkan flag baru; flag terbuka terkait ikut ditandai 'allowlisted'. Kasus sah: saudara serumah, satu HP keluarga.
- **Panel admin "Akun Ganda" (`public/js/anti-ganda.js`, file BARU; route `#/admin?q=duplicates`, tab "👥 Akun Ganda" di tab utama admin + bar tab fix-queue):** GET /api/admin/duplicates mengembalikan cluster IP (≥2 akun) + cluster perangkat (≥2 akun) — dikelompokkan di JS (tanpa GROUP_CONCAT/STRING_AGG, supaya jalan di SQLite + Postgres) — + flag terbuka + allowlist. UI: kartu cluster (akun terlibat → taut ke `#/admin?q=username`, pertama/terakhir terlihat, jumlah kemunculan, prefix hash sidik jari), FLAG UNTUK DITINJAU (tombol "Tandai sah" → POST allowlist, "Bersihkan" → POST clear flag), DAFTAR IZIN (form tambah + hapus). TIDAK ada alur ban baru — pakai manajemen pemain/ban yang sudah ada.
- **Skema 66→67:** tabel baru `account_ips` (UNIQUE user+ip, first/last_seen_at, seen_count), `account_devices` (UNIQUE user+device_id, device_fp, ip), `duplicate_flags` (kind 'ip'|'device', key, user_id, other_user_id, status open/cleared/allowlisted), `duplicate_allowlist` (UNIQUE per kind+value) — dibuat lewat `schema()` + terdaftar di TABLE_NAMES. Nomor final di merge v7.0.75.
- **Tes:** `test/anti-ganda-dom.js` (baru, port 3547) + e2e seksi [101] (a) registrasi IP sama → 403; (b) device sama IP beda → 403; (c) login akun lama dari IP/device akun lain → 200 + flag tercatat; (d) allowlist IP/device → registrasi berhasil; (e) loopback tidak memblokir + fp saja tidak memblokir; (f) versi + skema. Sapu EXPECTED_VERSION 7.0.74 → 7.0.75 di semua test/ + asersi skema 66 → 67 (pola konteks-skema saja; 2 komentar historis di bank-pemain-dom.js:3 + discord-button-dom.js:3 dikembalikan manual).
- **Dampak ke seksi e2e lama (ditemukan saat e2e crash di [48]):** fitur ini mengubah asumsi lama bahwa banyak akun boleh daftar dari 1 IP. Seksi yang mendaftarkan >1 akun dari 1 IP yang sama harus diadaptasi — daftar dari IP sendiri-sendiri, lalu (hanya bila skenario BUTUH IP sama, mis. deteksi vote) ganti `extraHeaders` ke IP bersama SETELAH registrasi: [48] P46/Q46 (.21/.25 → .21 saat petisi) + X46/Y46 (.11/.26 → .11 saat vote); [57] PC2 → .69; [59] WT → .67, WT2 → .68; friends FR2 → .48, FR3 → .49; chat-lb LBC → .70; [53] PR2 → .79 (ditemukan di run e2e ke-2 — audit string IP saja tidak cukup, loop `for (const c of [...])` menyembunyikan bahwa 1 IP dipakai 2 klien; audit akhir pakai skrip /tmp/audit-reg-ip.mjs yang memetakan IP-per-klien saat registrasi); [101] D7 → .78 (karena .56 dipakai PC1 di [57]). Yang TIDAK perlu diubah: login dari IP akun lain (tidak pernah ditolak, hanya flag) + klik/aksi non-registrasi dari IP sama.
- **Pelajaran sapu skema (ditemukan 4 suite gagal 1 cek):** sapu `s/'64'/'65'/ if /skema/i` TIDAK cukup — 4 suite DOM (bahan-bakar, freelance, law, pajak-kendaraan) menulis label 'Skema 64' di satu baris dan nilai `=== '64'` di baris lanjutan TANPA kata 'skema', jadi label tersapu tapi nilai tidak → cek gagal walau nilai DB sudah 65. Perbaikan: sapu juga pola nilai (`ver\w+\.rows[0]?.value === '64'` di pg-verify.mjs — 24 kejadian, labelnya 'versi tetap N' yang memang basi sejak dulu, dibiarkan) + `.get()?.value === '64'` di 4 file DOM. Audit akhir: `grep "=== '64'" test/` harus 0 (di luar token-length 64 + emas 64).
- **Indikator regenerasi energi v8.0.0 (5 Des 2026, Lane 3 — dihidupkan kembali dari v5.7.25 yang hilang saat reset 15 lane):** label "+{laju}/mnt · penuh dalam ±X mnt" di blok ENERGI dashboard (X = ceil((cap − energi)/laju); laju = c.regenPerMin dari /api/me — 2 tanpa RS, 2,2 dengan RS Lapangan; v5.7.25 dulu hardcode 2). Tooltip #energy-num di HUD + baris "Penuh dalam" di popover REGENERASI ENERGI memuat estimasi yang sama. Toast "⚡ Energi penuh!" SATU kali saat energi mencapai penuh selagi dashboard terbuka: renderHUD membandingkan energi sekarang dengan pembacaan sebelumnya (lastEnergy/lastEnergyCap, pola yang sama seperti lastGold); muat pertama dengan energi penuh TIDAK men-toast. Label dashboard ikut diperbarui tiap refreshMe tanpa route() ulang (refreshMe hanya me-render HUD; tanpa ini label membeku — ditemukan saat tes pertama v5.7.25 gagal 17/20). Label lewat kunci i18n dash.energy.regen (id + en). Dicek energy-regen-dom 25/25 (baru) + rs-regen 31/31 + i18n 35/35 + modal 161/161 + economy-tabs 21/21 + bottom-nav 30/30 + market 17/17 + pg-test 59/59 + e2e 2966/2966.
- **Tombol "Kembali ke Atas" v8.0.0 (5 Des 2026, Lane 3):** tab mengambang #btn-top di tepi kanan, di bawah tab Discord (top calc(50% + 81px), 46px, tema emas seperti tab CS); muncul (.show) setelah scrollY > 600px — batas: 600 tetap sembunyi, 601 muncul — dan hilang saat kembali ke 0; ketuk → window.scrollTo({ top: 0, behavior: smooth }) (reduced-motion → auto). Modul baru public/js/back-to-top.js (backToTopShouldShow murni + initBackToTop idempotent, inisialisasi sendiri; app.js tetap 10.426 baris, di bawah ambang 10.445) + .btn-top di style.css (hanya transform + opacity; transition none saat prefers-reduced-motion/mode hemat) + kunci i18n ui.backToTop (id + en) + aset lokal ber-?v= jadi 18. Dicek back-to-top-dom 22/22 (baru, port 3509; batas 600/601, klik → scrollTo, idempotent) + hero-tanpa-latar 22/22 + i18n 35/35 + bottom-nav 30/30 + pg-test 59/59 + e2e 2966/2966.

## Paket Bank v2 — Bunga Tanpa Batas, Kecepatan Transfer Pilihan, Deposito Bank Pemain (v7.0.79, perintah pemilik 2 Des 2026 08:21–08:25 WIB, skema 69)
- Perintah pemilik (4 item): (1) bunga tabungan + pinjaman bank pemain TANPA BATAS; (2) pemain mengatur kecepatan transaksi — makin cepat makin mahal, beban ditanggung bank — + ada fee transfer antar rekening; (3) deposito HARUS bisa di bank pemain; (4) perbaikan inkonsistensi: bank pemain muncul di DAFTAR BANK sebagai BANK PILIHANKU tapi radio BANK PILIHANMU diam-diam menampilkan Bank Parlementer.
- (1) Batas bunga dicabut: konstanta `BANK_SAVINGS_RATE_MAX` (5%) + `BANK_LOAN_RATE_MAX` (30%) dihapus beserta penegakannya di `POST /api/bank/found` + `POST /api/bank/rates` (`src/api-bank.js`); min tetap 0, default tetap 1%/8%. Input di #/bank tidak lagi `max="5"/"30"`; hint "0–5% / 0–30%" diganti "tanpa batas atas". Risiko ditanggung pemilik sendiri: bunga tabungan harian (`processBankDaily`) + bunga deposito bank pemain dibayar dari saldo pemilik — bila tidak cukup, bunga hangus hari itu (tidak terutang).
- (2) ALUR UANG TRANSFER (semua dalam SATU `tx()` di `POST /api/transfer`): pengirim memilih kecepatan per transfer (`body.speed` = `kilat` | `parlementer` | `rakyat`; default `parlementer` — klien lama tetap jalan): Instan 5% / 1 jam 2% / 6 jam 0,5%. (a) FEE TRANSFER ANTAR REKENING flat 1% (`TRANSFER_ACCOUNT_FEE_PCT`) dibayar PENGIRIM di atas jumlah → masuk ke BANK: bank pemain → saldo pemilik (dikonversi lokal pengirim → acuan USD → lokal pemilik, pola bunga tabungan) + `player_banks.fee_earned_idr/gold` (acuan USD, tampil di panel pemilik #/bank); bank sistem → kas negara pengirim (`treasury_usd`/`treasury` + baris `treasury_tx` kind `fee_transfer`, pola bunga pinjaman). (b) BIAYA KECEPATAN = tier.feePct × jumlah DITANGGUNG BANK: bank pemain → dipotong dari saldo pemilik (UPDATE bersyarat; bila tidak cukup → 400 "tidak cukup dana menanggung biaya kecepatan … — pilih kecepatan lebih lambat", tanpa utang); bank sistem → hangus ke sistem. (c) Penerima tetap menerima jumlah PENUH (konversi via Rupiah, tidak berubah). Respons membawa `fee` (fee antar rekening), `speedTier`, `speedFee`, `speedBorneBy` (nama bank); riwayat membawa `speed_fee`/`speed_tier`. Kolom baru `transfers.speed_fee/speed_tier` (skema 68; baris lama = 0/NULL = model lama).
- (3) DEPOSITO BANK PEMAIN: `GET /api/deposit/banks` kini menyertakan bank pemain + `myBank` di-resolve (bukan fallback Parlementer); bunga deposito bank pemain = bunga tabungan pemilik × jangka/30 (`depositRatesForBank`, cermin `loanRatesForBank`) — mengikuti keputusan pemilik, termasuk bunga tanpa batas. `POST /api/deposit` memakai bank hasil resolve + rate itu; `deposits.bank` menyimpan kode bank (`pb_N`). Pencairan (`processDueDeposits`): bunga deposito bank pemain DIBAYAR DARI SALDO PEMILIK (pola bunga tabungan); bila tidak cukup → bunga HANGUS, pokok tetap kembali penuh, kolom `interest` baris ditulis 0 (supaya penarikan susulan tidak mengklaim bunga yang tidak dibayar), penabung + pemilik diberitahu. Tarik dini tetap pokok saja (pemilik tidak membayar apa-apa).
- (4) PERBAIKAN FALLBACK: `resolveBank` pindah ke modul bersama baru `src/banks.js` (tanpa ketergantungan ke api-*.js — menghindari siklus api-bank ↔ api-transfer): `TRANSFER_BANKS` + `SYSTEM_LOAN_RATES` + `resolveBank` + `playerBankCode` tinggal di sana; `api-transfer.js`/`api-deposit.js`/`api-law.js`/`api-bank.js` mengimpor dari sana (`api-transfer.js` mengekspor ulang `TRANSFER_BANKS` untuk importir lama). `GET /api/transfer/banks` kini mengembalikan SEMUA bank (sistem + pemain, `kind`/`owner_name`) + `speedTiers` + `accountFeePct`, dan `myBank` hasil resolve (bukan fallback); `POST /api/transfer/bank` menerima bank apa saja via `resolveBank`. Radio BANK PILIHANMU di #/transfer menampilkan bank pemain yang sebenarnya dipilih (nama + 👤 pemilik); form transfer punya pemilih kecepatan; pratinjau + konfirmasi memakai `public/js/bank-transfer.js` (modul baru, `BankTransfer.calc/tierById` — logika baru di luar app.js yang dibekukan; app.js hanya wiring + markup select).
- Skema 69 (merge: 68 bank v2 + 67 anti-ganda): `transfers.speed_fee REAL NOT NULL DEFAULT 0` + `transfers.speed_tier TEXT` (DDL + `addCol` di `migrateTransfers`) dan `player_banks.fee_earned_idr/gold REAL NOT NULL DEFAULT 0` (DDL + `addCol` di `migratePlayerBanks`). Tidak ada tabel baru. `VERSION` 7.0.78 → 7.0.79 (`src/game.js`).
- i18n: `transfer.speed/speedBorneBy/accountFee/speedFee` + `bank.feeEarned` (id + en). Panduan: `ekonomi-28` (total 250 → 251). Build: `public/js/bank-transfer.js` baru (+ `.min.js`/`.map`, didaftarkan di `package.json` build + `public/index.html`).
- Tes: `test/bank-v2-dom.js` (baru) + e2e seksi [101] + `test/bank-pemain-dom.js` (batas bunga dicabut) + `test/transfer-bank-dom.js` + `test/deposito-bank-dom.js` (model fee/kecepatan baru) + sapu EXPECTED_VERSION 7.0.78 → 7.0.79 di semua test/, skema 67 → 69, total panduan 250 → 251.


## Kegunaan Bahan Bangunan (v7.0.81, perintah pemilik 3 Des 2026 17:59 WIB — "tambah kegunaan Bahan Bangunan", skema tetap 69)
- Masalah: Bahan Bangunan (Komponen, USD 17,85 / emas 0,62) praktis hanya dijual di pasar — satu-satunya pemakaian lama adalah rekrut Kendaraan Berat militer (2×/unit, dibatasi unit cap 60–150 + power cap ×1,5), jadi produksi Pabrik (10/hari) menumpuk tanpa tujuan. Kayu + Besi Mentah sudah punya sink (konstruksi perusahaan, bangunan konvoi, produksi Pabrik), Bahan Bangunan tidak.
- (1) KONSTRUKSI PERUSAHAAN: `COMPANY_BUILD_MATERIALS` (game.js) bertambah dari trio menjadi kuartet — Besi Mentah + Kayu + Batu Bara + **Bahan Bangunan**, tetap 10× per tingkat (T1-only, tanpa substitusi tier, aturan v7.0.16). Dirikan T1 = 10× Bahan Bangunan, T5 = 50×, tiap naik tingkat = 10×. Dipotong atomik bersama emas (`takeItem` di dalam tx yang sama, `POST /api/companies` + `/upgrade`); bila kurang → 400 + emas utuh. UI sudah generik (`upgrade_materials`/`build_materials` dari server) — form + kartu PERUSAHAANKU menampilkan bahan ke-4 otomatis; fallback klien di app.js ikut diperbarui.
- (2) BANGUNAN KONVOI BARU "Bengkel Lapangan" (`workshop`, ke-5): biaya 10× Bahan Bangunan + 20× Kayu, berdiri 7 hari, 1 slot konvoi, satu per jenis — mengikuti pola `CONVOY_BUILDINGS` persis (termasuk substitusi tier T2 = 2× T1 di GET/POST `/api/convoy`, fix #84). Efek: +10% produksi perusahaan harian, MENUMPUK dengan Gudang Industri (keduanya aktif = ×1,21, bukan +20%). `tick.js` kini menghitung bangunan produksi aktif per pemilik (`industry` + `workshop`, konstanta `PRODUCTION_BUILDINGS` di game.js) dan memakai `productionWithBonusCount(amount, count)`; `productionWithBonus(amount)` dipertahankan sebagai alias count = 1. Bonus hanya berlaku di tick harian (seperti Gudang Industri selama ini — bonus shift tidak memakai bonus ini).
- Panduan (total tetap 251, tanpa entri baru): `perusahaan-06` (Gudang Industri + penumpukan), `perusahaan-11` (Bahan Bangunan: bahan strategis — kini juga konstruksi + Bengkel), `travel-08` (5 bangunan konvoi + resep), `travel-11` (Sekolah, Gudang, Pos Militer, Bengkel). Teks panduan perusahaan di app.js ikut diperbarui (10× Bahan Bangunan per tingkat).
- Tanpa migrasi skema (tetap 69): tanpa tabel/kolom baru. `VERSION` 7.0.80 → 7.0.81 (`src/game.js`).
- Tes: e2e seksi [103] (dirikan tanpa Bahan Bangunan → 400 + emas utuh; dirikan T1 memotong tepat 10× keempat bahan; upgrade memotong tepat 10× Bahan Bangunan; bangun Bengkel memotong tepat 10× Bahan Bangunan + 20× Kayu; tick: Bengkel saja 8 → 9 Makanan, Bengkel + Gudang 8 → 10; Pabrik tetap produksi 10× Bahan Bangunan/hari; jual Bahan Bangunan di pasar tetap jalan) + `test/bahan-bangunan-dom.js` (baru: build_materials kuartet, form menampilkan 10× Bahan Bangunan, halaman #/convoy menampilkan Bengkel Lapangan + resepnya) + sapu EXPECTED_VERSION 7.0.80 → 7.0.81 di semua test/ + seed bahan konstruksi trio → kuartet di semua suite yang mendirikan perusahaan.
- YANG TIDAK DIPILIH (dicatat supaya tidak diulang): sistem crafting baru (mis. Bahan Bangunan → Elektronik) — tidak ada sistem crafting di kode sama sekali; endpoint + UI + ekonomi resep baru di luar pola yang ada, dengan risiko arbitrase harga acuan (input ref vs output ref). Bila pemilik mau crafting, itu fitur terpisah.

## Sorotan @mention di Chat & DM (v8.0.0, Lane 10 — poles berkelanjutan)
- "@nama" di isi chat (Global/Indonesia/Wilayah/Partai) + DM jadi tautan emas ke profil warga itu (`data-goto="#/profile/<nama>"`, didelegasikan seperti nama pengirim); sebutan ke diri sendiri (ME.username) memakai kelas `mention-self` (latar emas penuh) supaya langsung kelihatan. Helper baru `highlightMentions()` di `public/js/app.js`: isi di-escape DULU lalu @mention dibungkus — tag HTML kiriman tidak pernah jadi markup; pola `@[A-Za-z0-9_]{3,24}` mengikuti validasi register; "@" yang menempel huruf di depannya (alamat email) tidak disorot. Gaya `.msg-bubble .mention` / `.mention-self` di `public/css/style.css`. Murni tampilan klien — tanpa ubah API/skema/aturan. Menghidupkan kembali fitur v5.7.28 (Lane 10) yang hilang saat reset branch lane ke master v8.0.0.
- Tes: chat-dom seksi [O] baru (11 cek: helper langsung 6 + render chat Global 2 + render DM 2 + CSS 1) + party-chat-dom + share-dom (smoke bump versi). Tanpa migrasi skema.

## Aktif Harian & Mingguan (DAU/WAU) di Panel Admin (v8.0.0, 5 Des 2026, Lane 15 — re-implementasi bersih dari master; pekerjaan v6.0.6 hilang saat reset 15 lane ke master v8.0.0)

- GET /api/admin/overview mengembalikan activeToday (DAU) + active7d (WAU) — COUNT citizens JOIN users WHERE last_seen_at >= dayStart / weekStart AND is_banned = 0; pola query sama dengan countOnline().
- Definisi mengikuti standar industri (AccelByte AIS, Unity Analytics): DAU = aktif hari itu, WAU = aktif dalam 7 hari terakhir. "Aktif" = heartbeat /api/me pernah menyentuh last_seen_at dalam jendela; pemain baru yang belum pernah membuka game (last_seen_at 0) TIDAK terhitung.
- Batas hari memakai awal hari UTC (dayStart/weekStart yang sama dengan "Baru Hari Ini" + tren 7 hari di panel ini) — BERBEDA dengan activeToday di /api/world + /api/me yang memakai awal hari WIB (countActiveToday di api-core.js). Keduanya "aktif hari ini", batas harinya saja berbeda (UTC vs WIB).
- Panel #/admin menampilkan 2 kartu KPI baru "Aktif Hari Ini" (data-kpi=activeToday) + "Aktif 7 Hari" (data-kpi=active7d) — total 9 kartu KPI.
- Hanya-baca, tanpa migrasi skema (tetap 75), tanpa ubah aturan/endpoint lain.
- Tes: test/admin-overview-dom.js (36 cek: API activeToday/active7d = 2 — A + admin yang memanggil /api/me, B yang baru mendaftar TIDAK terhitung; panel 9 kartu KPI + nilai DAU/WAU = 2) + pg-test 59/59 + e2e 2966/2966 + admin-level-dom 41/41 + profile-admin-dom 58/58.

## Pergerakan Terbesar di Pasar — "Market Movers" (v8.0.0, Lane 2 — poles berkelanjutan, 5 Des 2026 01:51 WIB)

- Implementasi ulang fitur v7.0.67 (Lane 2, 2 Des 2026) yang hilang saat parent me-reset 15 branch lane ke master v8.0.0 (5 Des 00:05 WIB) — dinomori ulang menjadi v8.0.0 dari master v8.0.0. Pekerjaan run 00:51 WIB yang tertinggal kotor tanpa commit diambil alih run ini: diverifikasi (modul + tes identik dengan v7.0.67 kecuali nomor versi), dites ulang penuh, dilengkapi docs, lalu commit + push + PR.
- Pola dari internet: "Top Gainers / Top Losers" bursa saham (Deepvue Top Movers — deepvue.com/features/research/top-movers: peringkat % perubahan harian, gainers di atas + losers di bawah, hijau naik / merah turun; FI Handbook Top S&P 500 gainers/losers — fihandbook.com/markets; Money365 Top Gainer / Top Loser / Biggest Move — money365.market/markets/stocks). Adaptasi ke Parlementer: panel di bawah pita harga di PAPAN PASAR (#/market + #/global), memakai data papan yang sama (harga terbaik tiap komoditas).
- KEJUJURAN DATA (keputusan sadar, dicatat di modul): Parlementer TIDAK PUNYA riwayat harga harian (tidak ada tabel riwayat — itu IDE besar "Grafik riwayat harga + Pergerakan Terbesar" yang masih menunggu parent, butuh migrasi skema + job snapshot). Panel ini memakai pembanding SESI: harga terbaik pertama yang dilihat pemain sejak membuka halaman ini (peta `moversFirstPrice`, hidup selama sesi halaman, tidak disimpan). Label panel menyebut itu secara eksplisit ("vs harga pertama yang kamu lihat sesi ini") supaya tidak ada yang mengira ini pergerakan 24 jam. Beda dengan Price Flash / pita yang membandingkan render ini dengan render sebelumnya: pembanding movers TIDAK pernah diperbarui selama sesi, jadi % tidak berubah pada render ulang tanpa perubahan harga.
- Implementasi (murni klien, modul baru `public/js/market-movers.js` — BUKAN app.js, app.js dijaga di bawah ambang 10.445 baris, kini 10.443 — + `public/css/style.css`): `marketMoversHtml(scope, commodities)` — kumpulkan komoditas yang `c.best` bergerak vs `moversFirstPrice` (kunci `scope:id`, pertama dilihat dicatat lalu dilewati); gainers urut % menurun + losers urut % menaik, masing-masing max 3 (`MOVERS_TOP_N`); tanpa gainers/losers → `''` (panel disembunyikan). Hook 1 baris di `marketPage` (app.js): `${typeof marketMoversHtml === 'function' ? marketMoversHtml(scope, data.commodities) : ''}` — pasar tetap tampil bila modul gagal dimuat. Harga yang dipakai = harga terbaik papan (`c.best`, acuan USD yang sama seperti Price Flash + pita — bukan harga lokal yang diketik). Daftar statis tanpa animasi (tidak ada yang dimatikan untuk `prefers-reduced-motion`). `index.html` memuat `market-movers.min.js` setelah `app.min.js` (defer, urutan terjaga; aset lokal ber-?v= 22 → 23); langkah build ditambah di `package.json` (`npm run build`).
- TIDAK diubah (sengaja): aturan main/harga/payout, API pasar, skema (tetap 75), Price Flash papan (v6.0.15), pita harga (v7.0.66), tanpa entri panduan baru, tanpa endpoint baru.
- Tes: `test/market-movers-dom.js` (baru, port 3477, 40 cek: CSS lengkap — panel/grid 2 kolom + 1 kolom di HP + baris + pct hijau/merah; tanpa penawaran = tanpa panel, papan tetap tampil; render pertama = tanpa panel (pembanding sesi baru dicatat) + pita tetap tampil; Gandum 900 → 1200 = panel tampil, "▲ 33,3%" movers-up peringkat 1, tanpa kolom turun, Besi tidak ada; Besi 500 → 250 = "▼ 50%" movers-down, Gandum tetap naik, SATU panel; render ulang tanpa perubahan = panel TIDAK berubah (pembanding harga PERTAMA sesi, bukan render sebelumnya); top-3: Kayu +50% / Gandum 33,3% / Batu Bara 30% urut, Tembaga +10% peringkat 4 TIDAK tampil, kolom turun tetap Besi ▼ 50%) + regresi market-ticker-dom 33/33 + market-flash-dom 30/30 + market-dom 17/17 + economy-tabs-dom 21/21 + hero-tanpa-latar-dom 19/19 (rerun: boot lambat >1,2 dtk saat DB dingin — bukan regresi) + pg-test 59/59 + e2e 2965/2965 — total 3184 cek, 0 gagal. Adaptasi pasca-v7.0.46 seperti market-ticker-dom.js: harga PATCH dikirim dalam unit lokal (konversi `localFor` dari kurs `/api/currencies`) supaya % panel tetap 33,3% / -50% / +50% / +30% / +10% apa pun kurs wilayah domisili warga tes.
- BONUS (di luar fitur, supaya e2e hijau): seksi e2e [104] dijepit ke wilayah yang negaranya TIDAK punya pemilu OPEN (`SELECT ... WHERE NOT EXISTS (SELECT 1 FROM elections e WHERE e.country_id = r.country_id AND e.status = 'open')`, termasuk wilayah merdeka) — FLAKE yang didokumentasikan AGENTS.md 5 Des: B104 lahir acak, bila negaranya punya pemilu OPEN maka guard mustVote memblokir semua mutasi (403) dan 20 cek [104] gugur (terjadi di 2 run e2e run ini: 2945/20 + 2948/20; sesudah jepit: 2965/0). Perbaikan sejalan Lane 8 PR #51. Pola umum (AGENTS.md): tes yang mendaftarkan warga baru lalu bermutasi WAJIB menjepit wilayahnya bila ada pemilu OPEN di suite.
- PERHATIAN TABRAKAN VERSI: Lane 3 (PR #45), Lane 4 (PR #49), Lane 7 (PR #48), Lane 10 (PR #47), Lane 14 (PR #44) juga mengklaim v8.0.0 — parent menomori ulang saat merge (aturan baku).
## Aktif Bulanan (MAU) di Panel Admin (v8.0.0, 5 Des 2026, Lane 15)

- GET /api/admin/overview mengembalikan active30d (MAU) — COUNT citizens JOIN users WHERE last_seen_at >= monthStart (dayStart − 29 hari, jendela 30 hari termasuk hari ini) AND is_banned = 0; pola query sama persis dengan DAU/WAU.
- Invarian: MAU >= WAU >= DAU selalu berlaku karena jendelanya bersarang (30 hari mencakup 7 hari mencakup hari ini).
- Panel #/admin menampilkan kartu KPI baru "Aktif 30 Hari" (data-kpi=active30d) — total 10 kartu KPI.
- Hanya-baca, tanpa migrasi skema (tetap 75), tanpa ubah aturan/endpoint lain.
- Tes: test/admin-overview-dom.js (pemain C terakhir aktif 20 hari lalu — last_seen_at dimundurkan lewat DB langsung — terhitung di MAU saja: activeToday/active7d = 2, active30d = 3; panel 10 kartu KPI + nilai MAU = 3) + e2e (cek invarian MAU >= WAU >= DAU >= 1).

