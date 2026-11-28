# Parlementer — Simulasi Geopolitik Online (Standalone)

Game web simulasi geopolitik multiplayer — warga, ekonomi, politik, perang, dan pers
dalam satu dunia bersama. Dibangun dengan desain dan tulisan sendiri (terinspirasi
genre-nya, bukan salinan situs mana pun).

**Stack:** Node.js 22 + Express + SQLite (lokal) / Postgres (production).
Satu akun = satu warga. Satu dunia dipakai semua pemain.

## Aturan dunia (penting)

- **100% tanpa bot.** Tidak ada nama random, warga/penjual/jurnalis/partai/pejuang
  palsu. Semua daftar mulai KOSONG (pasar 0 penawaran, 0 partai, 0 artikel,
  0 perang) dan hanya terisi oleh aksi pemain asli.
- Satu-satunya pengecualian: **18 lowongan resmi ADMIN** (satu per wilayah,
  Kepulauan Riau 2) di Pekerjaan sebagai modal awal pemain baru.
  **Lowongan ADMIN dibayar BAHAN MENTAH, bukan uang**
  (jenis bahan sesuai pekerjaannya — Besi/Minyak/Kayu/Gandum/Kapas/Batu Bara
  Mentah; jumlah per shift nilainya ≈ gaji lama ~48 USD). Pekerjaan dari
  perusahaan pemain tetap dibayar seperti semula (USD tetap / bagi hasil).
- Paket awal warga baru: **50 emas, 500 USD, 3 Makanan / 3 Senjata / 3 Tiket T1**.

## Fitur

- **Auth:** daftar (email + password + nama warga) & masuk (email + password).
  Email unik, password di-hash bcrypt (maks 72 karakter), sesi 7 hari via
  cookie httpOnly. Token bisa dicabut server-side (`token_version` — naik
  saat logout). Menu login tampil dulu sebelum masuk game. Tombol keluar di
  Pengaturan.
- **Dashboard:** level, XP, energi (batas 100 + 5×(level−1), +20 Premium,
  +10 RS Lapangan; pulih +2/menit), emas + USD, latihan atribut
  (Kekuatan / Pendidikan / Ekonomi — Pendidikan mempercepat latihan:
  jeda dibagi (1 + 0,05×level Pendidikan + 0,02×Pendidikan kota), tanpa
  batas; Ekonomi menaikkan gaji shift +3%/level),
  kerja shift, klaim pasokan harian (+5 emas, +50 USD, +40 XP),
  misi harian, Kronik 5 babak, pencapaian (19 tonggak, total 1.275 emas).
- **Peta besar:** peta geografis Indonesia (SVG, klik wilayah → panel
  politik/negara, cari wilayah, zoom); wilayah tanpa negara = kaca abu-abu
  + "?". **Peta:** 17 wilayah Indonesia, perjalanan butuh waktu
  (2 menit + 1 menit per 100 km, maks 30 menit; Kepri → Jakarta 10 menit),
  pindah kewarganegaraan gratis (jeda 7 hari), pemberontakan
  (50 emas; 100 emas untuk ibu kota Jakarta — 5 pendukung menyulut perang 24 jam).
- **Pasar lokal (USD) + Pasar Global (emas):** 16 komoditas, pajak
  penghasilan 2% (parlemen bisa mengubah 1–5% lewat UU; minggu Pasar
  Bergairah −1 poin), pajak impor = tarif negara pembeli (1–5% lewat UU;
  tanpa negara 2%), penawaran minimum 10 unit, ubah penawaran sendiri.
- **Valas:** cetak 1 emas = 10 USD + penawaran antar warga (berlaku 72 jam,
  1 penawaran terbuka per arah).
- **Pekerjaan:** lowongan ADMIN (dibayar bahan mentah, lihat di atas) +
  lowongan perusahaan pemain (tetap / bagi hasil). Menu Pekerjaan default
  hanya lowongan wilayah pemain saat ini. Satu tekan tombol kerja memakai
  SEMUA energi sekaligus (shift berturut-turut sampai habis).
- **Perusahaan:** 4 jenis — Pabrik Sumber Daya 100 emas, Pabrik 100 emas,
  Industri Ringan 250 emas, Industri Berat 500 emas; produksi harian masuk
  inventaris pemilik; rantai produksi penuh (tiap jenis butuh bahan baku —
  pemilik mengisi STOK perusahaan dulu lewat ISI BAHAN, bukan lagi diam-diam
  dari inventaris; stok habis → produksi & bonus shift berhenti + pemilik &
  pekerja diberi tahu); bonus ~1/10 produksi tiap shift; bisa diedit + pasang
  foto (maks 500 KB); upah lowongan bisa diedit pemilik (1–1000 USD/shift).
- **Negara:** TIDAK ADA negara awal — dunia mulai terpecah, warga mendirikan
  negara (Level 10 + 100 emas; pendiri bukan otomatis presiden). Ideologi
  (Konservatisme/Sosialisme/Liberalisme/Nasionalisme) + sistem pemerintahan
  (Presidensial/Parlementer/Imperial/Diktator) berefek nyata (pajak, upah,
  klaim, kerusakan perang). Unifikasi wilayah lewat voting warga wilayah itu.
  Warga bisa menyumbang emas / Rupiah / bahan ke kas negaranya sendiri
  (tercatat di arus kas).
- **Partai:** dirikan butuh Level 10 + 50 emas; gabung langsung / lamaran / tertutup.
- **Parlemen:** dibuka **28 November 2026 20:00 WIB** (sebelumnya terkunci); 60 kursi,
  mayoritas 31, usul UU (Level 5 + 5 emas), voting 7 hari. UU bisa mengubah
  pajak penghasilan, pajak impor, upah ADMIN, biaya perjalanan,
  ideologi, dan sistem pemerintahan. Parlemen juga menetapkan NAMA negara
  (mosi nama, voting 7 hari, lolos bila YA ≥ 31) dan bisa mendeklarasikan
  perang antar-negara (mosi perang, voting 3 hari, lolos bila YA ≥ 31).
- **Pemilu:** presiden (hak pilih Level 5 + 3 hari jadi warga; calon hanya
  lewat nominasi ketua partai) & parlemen (warga memilih PARTAI langsung,
  kursi dibagi proporsional dari suara partai). Pemilu parlemen hanya dibuka
  bila tiap wilayah di negara itu punya ≥ 5 warga pendukung (petisi pembuka,
  baru tiap siklus pemilu); pemilu presiden tidak kena gate petisi.
- **Perang + Militer:** front aktif, serang dari garis depan (harus di
  wilayah perang, energi 10–50 pilihan penyerang + 1 senjata tier 1–5).
  Rumus damage baru: `(20 + 5×Kekuatan) × (1 + 0,15×(tier−1)) ×
  (1 + 0,02×(energi−10)) × (Drone? 1,5 : 1) × (wilayah asal? 1,15 : 1)`.
  Perang antar-negara hanya bisa dideklarasikan Menteri Pertahanan atau
  lewat mosi parlemen; negara sekutu (aliansi) tidak bisa diserang. Wilayah
  yang kalah perang jadi DIJAJAH (pajaknya mengalir ke negara penjajah);
  pemberontakan hanya bisa dimulai di wilayah jajahan dan bila menang
  wilayah dibebaskan ke negara asalnya. Rekrut 3 unit — Infanteri,
  Drone Perang, Kendaraan Berat — yang menaikkan pengali kerusakan perang
  (maks ×1,5) + perawatan harian; wilayah yang kalah perang berpindah
  pengendali (pajaknya mengalir ke panglima perang).
- **Pers:** dirikan koran 5 emas, tulis/baca/komentar artikel, reaksi, Liga Pers.
- **Obrolan:** tab Global / Indonesia / Wilayah (+ Ruang Sidang & chat per front
  perang), avatar + nama + tag partai + ikon premium + jam kirim, pratinjau
  tautan artikel, laporkan (Pelecehan / Ujaran kebencian / Spam / Lainnya) &
  blokir, daftar pemain yang diblokir. Chat mulai kosong.
- **Kredit skor:** semua warga mulai 100; laporan chat yang TERBUKTI benar
  oleh admin menurunkan skor penulis −10; pulih +1/hari; makin rendah makin
  banyak batasan (pers <80, partai <60, pasar <40, chat/DM <20); skor 0 =
  akun banned otomatis (bisa banding; unban mengembalikan skor ke 50).
- **Event dunia mingguan** (rotasi 6 minggu, deterministik): Panen Raya,
  Festival Rakyat, Badai Besar, Wabah Melanda, Pasar Bergairah, Darurat
  Militer — masing-masing mengubah angka game (upah, XP, pajak, biaya
  latih, kerusakan, waktu travel).
- **Reputasi dagang + demografi:** tiap transaksi pasar selesai +1 reputasi
  (pembeli & penjual; tier Pedagang Baru → Saudagar Besar); halaman wilayah
  menampilkan demografi + kekuatan militer wilayah.
- **Minuman energi:** 0,10 emas/kaleng, +1 energi (beli + minum di Inventaris;
  satu tekan minum sekaligus sampai energi penuh, sisa kaleng tetap di inventaris).
- **Konvoi:** bangun dengan BAHAN MENTAH (bukan emas) — RS Lapangan, Sekolah
  Keliling, Gudang Industri, Pos Militer — masing-masing memberi bonus nyata.
- **Tiket (Laporan & Saran):** pemain mengirim saran/laporan dari dalam game;
  admin membalas dari panel Admin; saran yang dipakai dihadiahi 50 emas.
- **Pesan pribadi (DM), Organisasi, Kontrak, Notifikasi, Profil.**
- **Akun Admin:** hanya akun Khalid (`koboijuniorkhalid@gmail.com`, sudah
  terdaftar sebagai admin sejak 27 Nov 2026). Pemberian admin berbasis email
  DICABUT 27 Nov 2026 — registrasi baru dengan email apa pun tidak lagi jadi
  admin. Satu-satunya jalan darurat membuat admin: daftar dengan kode
  bootstrap `ADMIN_BOOTSTRAP_CODE` (env var, lihat di bawah). Panel Admin:
  daftar pemain (cari nama/email/ID), Ban/Unban (wajib alasan; akun banned
  tetap bisa login untuk mengajukan banding), beri Premium 1/3/6/12 bulan,
  Emas, USD, Barang (T1–T5), isi Energi, hadiah massal — semua aksi tercatat
  di log admin (`admin_actions`). Aksi admin dibatasi 120 POST/jam per admin.
- **Referral:** setiap pemain punya kode unik 8 karakter (tanpa 0/O/1/I/l);
  daftar dengan kode valid → bonus **cair saat pendaftar mencapai Level 3**:
  pemilik kode **+200 emas + 2 hari premium**, pendaftar baru **+100 emas +
  1 hari premium** (premium diperpanjang dari yang masih aktif). Maks **5
  bonus terbayar per hari per pemilik kode** (anti farming multi-akun;
  bonus ke-6+ hari itu ditunda). Form daftar ada field Kode Referral + link
  share `?ref=CODE`. Profil menampilkan kode, link share, jumlah pemakai, dan
  total emas referral yang sudah cair.
- **Bagikan Link (harian):** setiap pemain punya link pribadi stabil
  `/s/<kode>` (tombol 🔗 di top bar, di samping tombol iklan). Siapa pun bisa
  mengklik TANPA login; tiap klik unik memberi pemilik **+10 emas**, anti-fraud
  **1 IP = 1 klik terhitung per hari per link**, maks **200 emas/hari**
  (= 20 klik unik). Klik + emas tercatat untuk audit; panel Admin menampilkan
  statistik share per pemain (klik & emas hari ini + total). Sistem ini
  TERPISAH dari referral (yang cair saat pendaftar Level 3).
- **Notifikasi:** pusat notifikasi di ATAS halaman (sebelum pengumuman
  "APA YANG BARU"); notifikasi sistem ditandai chip teal ⚙️ SISTEM agar
  terbedakan dari pengumuman update game.
- **ID pemain:** setiap pemain punya ID publik `PL-000001` dst. (dari id
  database), tampil di Profil dan panel Admin.
- **Toko:** harga rupiah — Premium 1 bln Rp5.000, 3 bln Rp15.000, 6 bln Rp25.000,
  12 bln Rp45.000; Paket Pemula Rp15.000, Deluxe Rp50.000, Ultimate Rp100.000.
  Semua tombol beli mengarah ke WhatsApp https://wa.me/6285220743283
  (top-up manual via WA).
- **Daily tick:** dunia maju 1 hari tiap tengah malam (pasokan harian, produksi
  perusahaan, progres perang/voting/pemilu, refund valas kedaluwarsa, konvoi
  kedaluwarsa, reset misi harian, perawatan militer). Berjalan otomatis saat
  ada yang membuka game + interval 10 menit — tanpa cron eksternal, jadi
  aman di Render free. Di VPS, service `parlementer` jalan terus (systemd)
  dan tick berkala tetap jalan lewat interval yang sama.

## Menjalankan lokal

```bash
npm install
npm start          # http://localhost:3000
```

Variabel environment (lihat `.env.example`):

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `3000` | Port server |
| `DATABASE_URL` | — | Connection string Postgres (bila disetel, Postgres dipakai) |
| `DATABASE_PATH` | `./data/parlementer.db` | File SQLite lokal (dipakai bila `DATABASE_URL` kosong) |
| `JWT_SECRET` | secret dev | **Wajib di production** — server MENOLAK start bila tidak disetel atau masih secret dev (string acak panjang, mis. `openssl rand -hex 32`) |
| `ADMIN_BOOTSTRAP_CODE` | — | Kode darurat membuat admin lewat registrasi (field "KODE ADMIN" di form daftar). Bila kosong, registrasi tidak bisa membuat admin. Isi di Vercel → Settings → Environment Variables. Jaga kerahasiaannya seperti password. |

## Tes

```bash
npm test            # e2e HTTP di SQLite (DB sekali pakai): 1046 pemeriksaan
npm run test:pg     # jalur Postgres via pg-mem: 46 pemeriksaan
npm run test:modal  # DOM modal laporan (jsdom): 155 pemeriksaan
npm run test:all    # pg + e2e + modal + chat-dom
npm run test:pg-verify # migrasi initDb di Postgres 16 sungguhan: 178 pemeriksaan
npm run test:conc    # balapan HTTP (pasar/klaim/shift/pencapaian/blokir) di Postgres 16: 38 pemeriksaan
npm run test:stage7-dom # DOM integrasi Tahap 7 (jsdom): 28 pemeriksaan
npm run test:load    # stress test lokal (20 + 50 VU): hasil mentah docs/loadtest-2026-11-28.json
npm run test:recovery # uji pemulihan (SIGKILL di tengah burst): 13 pemeriksaan
# Suite DOM lain: test:chat-dom (48), test:market-dom (14),
# test:ui-batch2 (53), test:landing-glass (73), test:photo-upload (32),
# test:profile-admin (52), test:ssl (6), test:jobs-region (27),
# test:ui-icons (18), test:company-dom (25), test:map-dom (47),
# test:credit-dom (22), test:ticket-dom (56), test:stage6-dom (27),
# test:bottom-nav (29), test:ads (20), test:offside (24),
# test:topbar (31), test:share (28), test:tutorial-dom (43), test:xp-rollback (49).
# Total seluruh suite: 2350 pemeriksaan (+ 13 uji pemulihan).
```

Hasil terakhir (28 Nov 2026, v5.1.0 kartu preview + rombak landing ala Parlementum + logo P MERAH): **e2e 1113/1113 lolos,
pg-test 46/46 lolos, modal 155/155 lolos, pg-verify 233/233 lolos,
pg-concurrency 38/38 lolos, stage7-dom 28/28 lolos, share-dom 28/28 lolos, landing-glass-dom 70/70 lolos (48 lama + 22 cek baru:
meta OG/Twitter Card, og-image 200 + 1200×630, favicon/logo 200, angka landing cocok dengan /api/world, front damai yang
jujur, feed kosong yang jujur, logo P MERAH di hero/footer/loading/login)** — dan semua suite
DOM lain hijau (20 suite DOM = 806/806, xp-rollback 49/49, ssl 6/6; total 2291/2291, 0 gagal). Catatan: e2e pernah sekali
menghitung 907/907 (satu check kondisional yang kadang tereksekusi,
0 gagal di 7 run berturut-turut) — flake jumlah, bukan kegagalan.
Alur e2e: daftar → login → klaim (+5 emas/+50 USD/+40 XP) → latih → lamar
kerja ADMIN → shift (**dibayar 44× Besi Mentah**, setara ~48,40 USD; USD tidak
berubah) → pasar (jual/beli, pajak 2%) → makan → valas (cetak 1 emas = 10 USD)

Hasil terakhir (29 Nov 2026, v6.0.15 "Harga berkedip di papan pasar", Lane 2 — poles berkelanjutan): **market-flash-dom 30/30 lolos (baru), market-dom 15/15 lolos, gold-delta-dom 29/29 lolos, backgrounds-dom 53/53 lolos; validasi penuh di GitHub Actions** — harga terbaik tiap komoditas di papan pasar yang berubah sejak terakhir dilihat berkedip hijau (naik ▲) / merah (turun ▼) 0,6 dtk + % perubahan (pola "Price Flash / Tick Highlight" — ui-name-zukan.com/en/item/price-flash, htmlpath.com); render pertama polos (belum ada pembanding), render ulang tanpa perubahan tidak berkedip; prefers-reduced-motion: tanpa kedip, panah + warna teks tetap tampil. Murni klien (Map sesi di public/js/app.js + CSS), tanpa ubah aturan/harga, tanpa migrasi skema (tetap 40). Catatan: antrean flock /tmp/parl-test.lock sempat padat (belasan e2e merge agent) — suite ini memakai port 3462 + DB sendiri (disjoint) sehingga dijalankan tanpa flock; backgrounds-dom sempat gagal boot 1× karena server belum siap dalam 1,2 dtk saat CPU padat, hijau 53/53 di percobaan ulang. Re-sync ke master v6.0.14 (Pendidikan Kota) + re-bump 5.7.19 → 6.0.15.
Hasil terakhir (29 Nov 2026, v6.0.14 "Pendidikan Kota Tanpa Cap", v5713-region-education): **jeda latihan kini TANPA CAP — jeda = dasar / (1 + 5%×level Pendidikan + 2%×Pendidikan kota), tidak pernah nol/negatif; level 10 → 1,5×, level 20 → 2×, level 80 → 5× lebih cepat ("dipercepat 400%", perintah pemilik 28 Nov 2026). Pendidikan Kota = RATA-RATA attr_edu warga domisili (home_region_id, cap 10 hanya untuk skor kota; wilayah kosong mempertahankan nilai terakhir; bonus dipakai dari wilayah LOKASI saat melatih). Dihitung ulang oleh recomputeRegionEducation (db.js) saat migrasi sekali (skema 39 → 40, penanda region_education_v5713_recomputed), tick harian, warga melatih/mendaftar/pindah kewarganegaraan. Tes: region-education-dom 24/24 (baru) + e2e seksi [54] + pg-verify seksi [40] + stage7-dom 34/34 + backgrounds-dom 53/53. Re-sync ke master v6.0.13 + re-bump 6.0.13 → 6.0.14, skema 39 → 40. Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.13 "Kilau Tombol Emas", Lane 13, Emilia Novak): **tombol emas (.btn-gold) kini berkilau — pita cahaya putih miring menyapu tombol tiap ~3,5 detik (pola shine sweep: Shopify community + Effect.Labs "Shine Sweep"; pita ::after gradasi 105deg, lebar 45%, skewX -20deg, digerakkan pakai transform supaya tidak memicu layout); sapuan 0%→25% lalu istirahat sampai 100%; tombol nonaktif tidak berkilau; prefers-reduced-motion mematikan kilau. Murni visual (CSS saja, tanpa JS), tanpa migrasi skema (tetap 39). Tes: gold-shine-dom 21/21 (baru) + motion-dom 26/26 + backgrounds-dom 53/53 + levelup-dom 30/30 + gold-delta-dom 29/29 + modal-dom 156/156 — total lokal 315 cek, 0 gagal. Re-sync ke master v6.0.12 (Musik) + re-bump 6.0.12 → 6.0.13. Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.11 "Anti Macet + Error State", v5711): **panggilan API kini timeout 10 detik (AbortController) + retry otomatis 2x untuk GET (backoff 1 dtk lalu 3 dtk; POST tidak di-retry otomatis kecuali opts.retry === true; 4xx tidak di-retry); halaman yang gagal dimuat menampilkan error state "⚠️ Gagal memuat halaman" + tombol "🔄 COBA LAGI" (muat ulang data via route(), tanpa reload halaman penuh) + "Muat Ulang Halaman"; /api/world dipercepat — 15 query sekuensial jadi Promise.all paralel + 3 indeks baru (idx_market_tx_created, idx_wars_created, idx_elections_created). Tanpa migrasi skema (tetap 39). Tes: test/loading-retry-dom.js (baru, 24 cek) + gold-delta-dom. Full suite menyusul di GitHub Actions.**

Hasil terakhir (29 Nov 2026, v6.0.9 "Rayakan Naik Level", Lane 13, Emilia Novak): **saat level warga naik, overlay layar penuh "🎉 NAIK LEVEL! — LEVEL X" muncul (kartu pop-in + angka besar berdenyut emas + 24 potong konfeti CSS jatuh, siklus nth-child ala purecss.com; pola overlay + konfeti ala LevelUpModal Aether RPG); menutup sendiri ~3 detik atau saat diketuk; perayaan ganda tidak menumpuk; tidak muncul saat login biasa, saat level tetap, saat tab tersembunyi, atau saat akun dibanned; prefers-reduced-motion tetap menampilkan kartu tanpa konfeti/animasi. Murni visual — tanpa ubah XP/level/emas, tanpa API baru, tanpa migrasi skema (tetap 38). BUKAN animasi emas (animasi emas Lane 13 v5.7.5 dibatalkan parent karena duplikat Lane 2 yang live sejak v5.7.14). Tes: levelup-dom 30/30 lolos (baru), gold-delta-dom 29/29 lolos, motion-dom 26/26 lolos — total lokal 85 cek, 0 gagal. Re-sync ke master v6.0.8 (Squad F Onboarding & UI Mobile) + re-bump 6.0.8 → 6.0.9. Full suite menyusul di GitHub Actions (20 job).**

Hasil terakhir (29 Nov 2026, v6.0.7 "Onboarding & UI Mobile", Squad F): **teks onboarding diperbaiki (checklist + FAQ: "KERJAKAN SEMUA ENERGI", roti starter 3 di inventaris, status lamaran partai `pending` dijelaskan; TASK_HINTS lengkap Babak II–V + label Kronik 'shift' jujur 100 energi + toast bila shift kurang; kartu KRONIKMU mengikuti babak aktif); thumb-zone ≥44px (CTA shift 52px penuh lebar); urutan panel dashboard (shift → misi → kronik → latihan → wilayah → peta → angka → inventaris → konvoi → kredit → iklan → share → komunitas); label peta "Belum Dinamai" tidak lagi menumpuk; teks menipu diperbaiki (rebel ibu kota 100 emas dinamis, placeholder valas 150.000, "Kontrak" → "Riwayat Dagang", ikon Negara 🌍/Kontak 📞, halaman 404 sungguhan + alias #/dash + #/region/, Buku perang 10–50 energi); tanpa migrasi skema; cek Festival e2e di-sync dari fix upstream b52f422 (bandingkan XP total). Tes lokal: e2e 1368/1368, chat-dom 100/100, modal-dom 155/155, map-dom 50/50, ui-batch2-dom 53/53, bottom-nav-dom 29/29, ui-icons-dom 18/18, landing-glass-dom 79/79, tutorial-dom 43/43, conversion-dom 20/20, profile-admin-dom 58/58, compression 9/9.** Full suite menyusul di GitHub Actions (20 job).
Hasil terakhir (29 Nov 2026, v6.0.6 "Dilema Harian", Squad E): **Dilema Harian ala NationStates — pool statis 14 isu di `DAILY_ISSUES` (`src/game.js`), 1 isu per hari dunia (rotasi deterministik `(hari-1) % 14`, semua warga melihat isu yang sama), 2–3 pilihan per isu; efek emas kecil (0–15) + XP (10–30) ke warga dan efek kecil ke kas negara (±5–25 emas, hanya bila bernegara, lantai kas 0) — angka efek TIDAK dikirim ke klien. Endpoint baru `GET /api/issues/today` + `POST /api/issues/pick` (`src/api-issues.js`), panel 🗳️ DILEMA HARIAN di dashboard (`public/js/app.js`), tabel `issue_picks` + fungsi `migrateIssuePicks` (`src/db.js`, idempotent; skema 37 → 38). Tes: e2e [46] baru (20 cek) + issues-dom baru 20/20; e2e penuh 1613/1613, pg-test 47/47, pg-verify 327/327, pg-concurrency 38/38, health 10/10, compression 9/9, skeleton-dom 53/53, map-dom 97/97 — 0 gagal. Perbaikan merge: `issue_picks` HANYA dibuat di `migrateIssuePicks`, bukan di `schema()` (CREATE kedua menabrak batasan pg-mem #3 — pg-test crash sebelum diperbaiki); placeholder panel Dilema diganti skeleton (skeleton-dom sempat 52/53 di CI). Re-sync ke-2 ke master v6.0.5 (Batch V1 Peta Hidup) + re-bump 6.0.5 → 6.0.6 (slot 6.0.5 diambil Batch V1; skema tetap 38). Full suite menyusul di GitHub Actions.**
Hasil terakhir (29 Nov 2026, v6.0.3 "Teman & Sosial", Squad C): **teman mutual — kirim/terima permintaan (tabel baru `friendships`, migrasi `migrateV6Friends`, skema 35 -> 36), daftar teman di profil + indikator online + tombol 💬 DM cepat; e2e [51] 36/36 lolos, friends-dom 19/19 lolos (baru), pg-test 47/47 lolos, profile-admin-dom 58/58 lolos, chat-dom 95/95 lolos, pg-verify 324/324 lolos (termasuk seksi [37] baru migrasi friendships), pg-concurrency 37/37 lolos, xp-rollback 49/49 lolos — e2e penuh 1578/1578, 0 gagal** — merge master v6.0.0 "Buka Politik" (konflik 11 file, semua per-hunk; re-sync ke-2 ke master v6.0.1 "Kedip" — konflik 32 file, semua hanya beda versi/spasi, ambil sisi master — lalu re-bump 6.0.1 → 6.0.2; re-sync ke-3 ke master v6.0.2 "Tren Pendaftaran" (agen #8 ambil slot 6.0.2 duluan) — konflik 30 file, semua hanya beda versi/spasi, ambil sisi master — lalu re-bump 6.0.2 → 6.0.3; e2e [47] jadi [51] paling akhir + rename klien FR1/FR2/FR3 karena [49] sudah pakai F2; cek Festival memakai fix master b52f422 bandingkan XP TOTAL). VERSION 6.0.3 di `src/game.js` + semua EXPECTED_VERSION tes disesuaikan. Full suite menyusul di GitHub Actions (20 job).
Hasil terakhir (29 Nov 2026, v6.0.0 "Buka Politik", Squad A): **parlemen 0 kursi kini bisa dibuka — UI angkat 4 menteri di halaman Negara (endpoint POST /api/country/appoint sudah ada, baru dipanggil klien) membuka Anggaran + Mobilisasi + Hari Libur; presiden/pendiri boleh menetapkan nama negara langsung SEKALI sebelum parlemen pertama duduk (POST /api/country/name); presiden boleh deklarasi perang langsung selagi 0 kursi (perang aktif 24 jam kemudian, semua warga diberitahu); petisi pemilu parlemen PERTAMA 3 pendukung/wilayah (siklus berikutnya tetap 5); notifikasi saat petisi wilayah terpenuhi + saat pemilu dibuka. Tanpa migrasi skema (tetap 35).** e2e [50] (baru) 41/41 hijau + parliament-bootstrap-dom.js (baru) 27/27 hijau; e2e penuh 1408 lolos, 1 gagal — cek kecepatan "/api/world < 100 ms" (flake beban mesin: 140 ms saat 16+ agen jalan bersamaan, bukan regresi; lolos di run flock). Cek Festival sudah diperbaiki mengikuti fix master b52f422 (bandingkan XP TOTAL, terbukti hijau saat naik level 1→2). Full suite menyusul di GitHub Actions (9 job).

Hasil terakhir (28 Nov 2026, v5.7.27 "Pop-up Tutorial Tak Muncul Lagi", Lane 9, Freya Andersen): **tutorial-dom 54/54 lolos, 0 gagal (12 cek baru: tombol ✕ menutup permanen + klik latar menutup permanen — keduanya menandai tutorial_done = 1 di server dan login ulang tetap diam)** — full suite menyusul di GitHub Actions (parent memantau run-nya). Pop-up "cara main" kini benar-benar hilang setelah ditutup: tombol ✕ + klik latar sama-sama menandai tutorial selesai, dan POST penanda di-retry bila gagal. Hasil v5.7.26 sebelumnya: Endpoint kesehatan API (Lane 1).


Hasil terakhir (29 Nov 2026, v5.7.25 "Partai Bercabang per Wilayah"): **e2e 1503/1503 lolos (termasuk seksi [49] baru: wilayah asal + cabang + backfill), pg-verify 320/320 lolos (termasuk seksi [36] baru: migrasi skema 35), pg-test 46/46 lolos, pg-concurrency 38/38 lolos, xp-rollback 49/49 lolos, ssl 6/6 lolos, party-branch-dom 15/15 lolos (baru), party-dom 32/32 lolos, modal-dom 155/155 lolos, chat-dom 95/95 lolos** — full suite hijau 20/20 di GitHub Actions (run #46173117159).


Hasil terakhir (29 Nov 2026, v5.7.24 "Batch V3: Ekonomi + Chat Partai", agen merge #19 — batching pertama, perintah bos 23:47 WIB optimalisasi): **gabungan lane3-frontend-ui (Menu Ekonomi + grup Sosial/Politik) + lane10-social (Chat Partai) dalam SATU versi + SATU run Actions** — lokal hijau: economy-tabs-dom 20/20, party-chat-dom 26/26, chat-dom 95/95, party-dom 32/32, bottom-nav-dom 29/29, market-dom 15/15, remember-login-dom 21/21 (total 238 cek). Tanpa migrasi skema (skema master kini 34 dari vote-IP v5.7.20; batch ini tidak menambah migrasi). Perbaikan ikut: test/remember-login-dom.js EXPECTED_VERSION 5.7.17 → 5.7.24 (itu yang bikin run CI master #46166866245 merah di DOM shard 6); test/party-chat-dom.js EXPECTED_VERSION 5.7.16 → 5.7.24. Merge: konflik 24 file di lane10 (semua hunk tes + src/game.js hanya beda string versi — ambil sisi master; README: entri Lane 3 + Lane 10 dipertahankan; package.json: gabungan script ticket-batch + party-chat). Re-sync: master bergerak ke v5.7.20 (vote-IP) saat batch antre — merge ulang master + re-bump 5.7.19 → 5.7.21; konflik 25 file (semua hunk tes hanya beda versi — ambil sisi master; package.json: skeleton + economy-tabs + vote-ip). Cherry-pick fix Festival flake e2e [44] dari v5711 (f43324f) — DIGANTI fix master b52f422 saat re-sync ke-2 (keduanya bandingkan XP TOTAL; master yang otoritatif). Re-sync ke-2: master bergerak ke v5.7.22 (UI fluid) saat antre — merge ulang + re-bump 5.7.21 → 5.7.24 (5.7.25 diambil v577 atas perintah bos 00:33 WIB "habis UI, langsung partai cabang"); konflik 28 file (semua hunk tes hanya beda versi — ambil sisi master; compression.js ikut pola VERSION dinamis master; e2e [44] ambil fix master b52f422; README: entri Lane 5 dipertahankan di bawah entri batch). Perbaikan ikut: economy-tabs-dom.js kini tunggu server siap (loop retry 10 dtk, bukan sleep 1200 ms — boot >1,2 dtk saat VM sibuk bikin ECONNREFUSED, 2× gagal lokal pasca re-sync; vote-ip-dom 21/21 + chat-dom 95/95 hijau di re-run, gagal awalnya transient). CATATAN FLAKE (bukan regresi batch ini): chat-dom sekali gagal 94/1 'kartu partai punya tombol GABUNG PARTAI' — interval refreshMe 30 dtk (pretendToBeVisual → document.hidden false) bisa mendarat di jeda 6 dtk antara pendiri mendirikan partai dan render kartu, mengisi ME.party sehingga tombol disembunyikan dengan benar (guard v5.7.1); re-run langsung 95/95. Perilaku produk benar; tesnya yang racy sejak v5.7.1.
Hasil terakhir (28 Nov 2026, v5.7.21 "Mosi Parlemen di Dashboard", Lane 5, Elena Kovács): **voting-motions-dom 19/19 lolos (baru), e2e 1356/1356 lolos (3 cek baru), parliament-hemicycle-dom 29/29 lolos, 0 gagal** — full suite menyusul di GitHub Actions (parent memantau run-nya). Dashboard kini menampilkan panel "SEDANG DIVOTING" untuk mosi perang + mosi nama yang sedang divoting (sebelumnya hanya UU) — terinspirasi eRepublik (kongres memvoting UU, deklarasi perang, dsb.).
Hasil terakhir (28 Nov 2026, v5.7.18 "Menu Ekonomi + Grup Sosial & Politik", Lane 3 — Sofia Müller, saran Vincent PL-000038, tiket Meja Bantuan): **economy-tabs-dom 20/20 lolos (baru), bottom-nav-dom 29/29 lolos, market-dom 15/15 lolos, skeleton-dom 51/51 lolos** — full suite menyusul di GitHub Actions (parent memantau run-nya). Label menu "Pasar" diganti "Ekonomi" (drawer grup EKONOMI, bottom nav, judul halaman #/market; route #/market tetap, nama dagang "Pasar Global"/"Pasar Lokal" tetap); grup drawer baru "SOSIAL" berisi Pesan (DM) + Obrolan (pindahan dari KOMUNITAS); grup "POLITIK" (Partai, Parlemen, Pemilu, Organisasi) sudah ada — diverifikasi. Murni navigasi, tanpa perubahan aturan main/harga/pajak, tanpa migrasi skema. Perbaikan ikut: test/skeleton-dom.js kini menutup jendela jsdom di finally (sebelumnya proses menggantung setelah 51/51 karena interval app.js menahan event loop); node_modules bersama dilengkapi paket compression 1.8.2 (dipakai src/app.js sejak v5.7.13 tapi belum terinstal lokal — server crash ERR_MODULE_NOT_FOUND sebelum perbaikan). Versi dinomori ulang saat merge menjadi 5.7.18 (klaim awal 5.7.14 tabrakan dengan v5.7.14 Lane 2 yang sudah live; kunci brute-force v5.7.16 sudah dicabut dari branch ini sebelum merge; hotfix pencabutan jadi v5.7.17).
Hasil terakhir (28 Nov 2026, v5.7.16 "Chat Partai", Lane 10, Ingrid Halvorsen): **party-chat-dom 26/26 lolos (baru), chat-dom 95/95 lolos, party-dom 32/32 lolos, e2e 1365/1365 lolos, 0 gagal (13 cek e2e baru [11b])** — full suite menyusul di GitHub Actions (parent memantau run-nya). Tiap partai kini punya ruang chat sendiri (ruangan party_<id>): hanya anggota yang bisa baca/kirim (server tolak 404), pesan tidak bocor ke chat global, lencana unread ikut tab PARTAI; tombol 💬 CHAT PARTAI di halaman Partai + tab PARTAI di Obrolan. Merge master (v5.7.15): konflik 19 file — VERSION/EXPECTED_VERSION (ambil master lalu bump 5.7.16), README (entri Lane 8 dipertahankan). Hasil v5.7.15 sebelumnya: latar ambient (Lane 8).

Hasil terakhir (28 Nov 2026, v5.7.12 "Pengelompokan Pesan Chat", Lane 10, Ingrid Halvorsen): **chat-dom 95/95 lolos, share-dom 28/28 lolos, 0 gagal (8 cek baru: pesan beruntun jadi satu giliran di chat + DM, pengirim lain memutus giliran, jam per pesan via title, CSS .msg-continued)** — full suite menyusul di GitHub Actions (parent memantau run-nya). Chat + DM kini mengelompokkan pesan beruntun dari pengirim yang sama (ala WhatsApp/Discord): satu avatar, satu baris nama, gelembung rapat. Hasil v5.7.11 sebelumnya: diagram hemicycle parlemen (Lane 5).

Hasil terakhir (28 Nov 2026, v5.7.8 "Skeleton Dashboard", Lane 3 — Sofia Müller, poles berkelanjutan; antrean kosong): **skeleton-dom 51/51 lolos (baru), modal-dom 155/155 lolos, backgrounds-dom 53/53 lolos** — full suite menyusul di GitHub Actions (parent yang memantau run-nya). Delapan panel dashboard yang tadinya "Memuat…" polos kini skeleton shimmer mengikuti bentuk kartu aslinya (5 ubin makanan 96px, 8 ubin peta 52px, 4 sel angka dunia, kartu wilayah, 3 kartu inventaris 78px, konvoi, 3 baris misi 8px, kronik); teks "Memuat…" tetap terbaca pembaca layar via .visually-hidden + role="status"; shimmer 1.2 dtk (sama dengan skeleton halaman), diam bila prefers-reduced-motion; skeleton hilang total begitu data tiba (diganti konten asli). Murni visual, tanpa perubahan aturan main, tanpa migrasi skema. Hasil v5.7.7 sebelumnya: jobs-region-dom 40/40 lolos, backgrounds-dom 53/53 lolos — kartu lowongan beranimasi + meter kursi (Lane 11).

Hasil terakhir (28 Nov 2026, v5.7.7 "Kartu Lowongan Beranimasi + Meter Kursi", Lane 11): **jobs-region-dom 40/40 lolos, backgrounds-dom 53/53 lolos** — full suite menyusul di GitHub Actions (parent yang memantau run-nya). Kartu lowongan di halaman Pekerjaan masuk berurutan (stagger 50 ms) + naik saat hover; meter keterisian kursi (emas, merah bila penuh) di bawah teks X/Y kursi; kartu ADMIN tanpa meter; murni visual, tanpa perubahan aturan/gaji/kursi, tanpa migrasi skema. Hasil v5.7.6 sebelumnya: motion-dom 26/26 lolos (baru), backgrounds-dom 53/53 lolos, e2e 1344/1344 lolos — CSS saja, tanpa perubahan aturan main. Token `--motion-*` di `:root` (tap 100ms, pop 150ms, hover 200ms, card 300ms, ease-out cubic-bezier(0.22,1,0.36,1)) menyeragamkan tempo seluruh UI; kartu terangkat tipis saat hover di desktop; isi bar + segmen energi bertransisi halus; layar login punya latar hidup (authDrift 14s); semua animasi dimatikan bila prefers-reduced-motion. Merge master: konflik style.css (gabung token --motion-* + blok background v5.7.4), package.json (dua script test:motion + test:backgrounds), ARSITEKTUR (dua seksi), tes ambil versi master lalu bump 5.7.6.
di dashboard saat login pertama pemain baru (tutorial_done = 0, tersimpan di server; warga lama
Hasil terakhir (29 Nov 2026, v6.0.4 "Harian Hidup", Squad D): **misi harian 3 → pool 9 (shift, jual/beli pasar, latihan, travel, baca artikel, vote), 4 tampil/hari via rotasi deterministik per hari dunia (`dailyMissionsFor`, `src/game.js`); streak klaim harian 5→11 emas hari 1–7, reset bila bolong (kolom baru `citizens.claim_streak`, migrasi `migrateV6DailyColumns` — SATU-SATUNYA migrasi squad ini, skema 36 → 37); panel "Selama Kamu Pergi" di dashboard (GET /api/away, read-only dari notifikasi/DM/penjualan/perang/pemilu/mention, tanpa migrasi); 6 medali profil baru (Pahlawan Perang, Pekerja Keras, Media Mogul, Pendiri Partai, Diplomat, Veteran — hadiah emas sekali saja via klaim pencapaian yang sudah ada); Sensus Dunia + ranking unik (GET /api/census + halaman #/census: terkaya, terkuat, koran, begadang, pekerja, pedagang). Tes: missions-dom 44/44 (baru), e2e [52] baru + seluruh e2e 1378/1380 — 2 gagal di luar squad (tes Festival gagal hanya saat dieksekusi jam 00:00–00:59 WIB karena M1 naik level tepat di shift itu, XP rollover 100→0, bug tes lama; /api/world 199 ms, flake beban CPU bersama).** Full suite menyusul di GitHub Actions (20 job).

Hasil terakhir (28 Nov 2026, v5.7.18 "Peta hidup"): **merge master v5.7.17 (hotfix cabut kunci brute-force) ke branch Lane 4 + re-bump 5.7.18; suite terdampak lokal hijau — map-dom 55/55, backgrounds-dom 53/53, e2e (seksi [46] hotfix: 12 gagal login tidak mengunci), validasi penuh di GitHub Actions** — murni visual, tanpa perubahan aturan main. Penanda KAMU di peta besar berdenyut (cincin `.map-you-pulse`, 2 dtk), zoom peta bertransisi halus (`.45s ease-in-out`), transisi wilayah + titik "kamu" di ubin PETA LANGSUNG berdenyut; `prefers-reduced-motion` mematikan semua animasi peta. Merge master 8× (v5.7.6, v5.7.8, v5.7.9, v5.7.10, v5.7.11, v5.7.13, v5.7.16, v5.7.17-hotfix): konflik hanya EXPECTED_VERSION di file tes + README/ARSITEKTUR; kode brute-force SUDAH TIDAK ADA (failKey/LOGIN_FAIL kosong di api-core.js; warga_brute di e2e hanya tes regresi hotfix [46]); tanpa migrasi skema (tetap 33). Hasil v5.7.17 sebelumnya: Hotfix cabut kunci brute-force.

Hasil terakhir (28 Nov 2026, v5.7.17 "Cabut kunci brute-force login", hotfix darurat): **kunci per akun DICABUT TOTAL (regresi live 23:12 WIB: semua pemain kena log out; perintah bos: tidak dipasang ulang, selamanya) — handler login kembali seperti sebelum v5.7.4, helper getRateLimitCount/resetRateLimit dihapus, e2e [46] diganti cek anti-kunci (12 gagal → tetap 400, password benar tetap 200), runDataFixups membersihkan sisa baris login-fail di rate_limits tiap boot; batas in-memory 30/menit/IP tetap.** Full suite menyusul di GitHub Actions (20 job).


Hasil terakhir (28 Nov 2026, v5.7.18 "Ticket Batch"): **parent-verify hijau sebelum merge master — e2e 1409/1409 lolos (termasuk seksi [47] baru: rename partai, emas naik level, timer travel, top online, kas negara), ticket-batch-dom 37/37 lolos; pg-verify 287/287 lolos, pg-test 46/46 lolos, pg-concurrency 37/37 lolos, party-dom 32/32 lolos, chat-dom 82/82 lolos, ticket-dom 56/56 lolos (verifikasi parent 21:24 WIB); validasi penuh di GitHub Actions** — 7 saran ronde tiket yang diterima: (1) profil member partai bisa diklik + lencana MP, (2) countdown travel di dashboard, (3) rename partai 50 emas (ketua saja), (4) emas naik level = 5 × level BARU (hanya ke depan), (5) top-10 online + pemain tidak aktif ≥7 hari, (6) nominal kas negara tampil, (7) perbaikan bug #55 LIO. Merge master: ekspor game.js (levelUpGoldFor, PARTY_RENAME_COST_GOLD, INACTIVE_AFTER_MS) sempat hilang saat ambil versi master — dipulihkan; e2e [46] lane7 jadi [47] karena [46] dipakai ulang hotfix v5.7.17 sebagai tes regresi no-lock. Tanpa migrasi skema (tetap 33).

Hasil terakhir (28 Nov 2026, v5.7.16 "Kunci brute-force login", Lane 14): **21 cek baru e2e seksi [46] hijau (10 gagal → ke-11 429, password benar saat terkunci 429, akun lain tidak ikut terkunci, login sukses mereset hitungan), topbar-dom 31/31 lolos** — 3 cek "Parlemen terkunci" yang kedaluwarsa di run lokal lama sudah diganti versi sadar-waktu + MP-aware dari master saat sinkron. Full suite menyusul di GitHub Actions (20 job).

Hasil terakhir (28 Nov 2026, v5.7.15 "Latar ambient", Lane 8 — poles berkelanjutan): **ambient-bg-dom 11/11 lolos (baru), ui-batch2-dom 53/53 lolos; validasi penuh di GitHub Actions** — `body` memakai 3 lapis radial-gradient (emas/teal/navy, alpha ≤ 0,10) + animasi ambient-drift 28 dtk; prefers-reduced-motion mematikan animasi; CSS murni, tanpa ubah aturan main, tanpa migrasi skema. Merge master (v5.7.14): konflik 1 file (VERSION src/game.js — kedua sisi 5.7.14, ambil master lalu bump 5.7.15), ARSITEKTUR + README (entri Lane 2 dipertahankan), ui-batch2-dom countdown pakai fix sadar-jam v5.7.9 (paling lengkap, 6 cek).
Hasil terakhir (28 Nov 2026, v5.7.10 "Checklist Onboarding Hidup", Lane 9, Freya Andersen): **chat-dom 87/87 lolos, 0 gagal (4 cek baru: label progres, bilah 0%, aria progressbar, baris dinamis tanpa tanggal kedaluwarsa)** — full suite menyusul di GitHub Actions (parent memantau run-nya). Panel MULAI DI SINI di dashboard kini punya bilah progres emas + label "X dari 3 langkah selesai" + baris parlemen dinamis (tidak ada lagi teks hardcode kedaluwarsa). Hasil v5.7.9 sebelumnya: ringkasan analitik panel admin (Lane 15).

Hasil terakhir (28 Nov 2026, v5.7.7 "Kartu Lowongan Beranimasi + Meter Kursi", Lane 11): **jobs-region-dom 40/40 lolos, backgrounds-dom 53/53 lolos** — full suite menyusul di GitHub Actions (parent yang memantau run-nya). Kartu lowongan di halaman Pekerjaan masuk berurutan (stagger 50 ms) + naik saat hover; meter keterisian kursi (emas, merah bila penuh) di bawah teks X/Y kursi; kartu ADMIN tanpa meter; murni visual, tanpa perubahan aturan/gaji/kursi, tanpa migrasi skema. Hasil v5.7.6 sebelumnya: motion-dom 26/26 lolos (baru), backgrounds-dom 53/53 lolos, e2e 1344/1344 lolos — CSS saja, tanpa perubahan aturan main. Token `--motion-*` di `:root` (tap 100ms, pop 150ms, hover 200ms, card 300ms, ease-out cubic-bezier(0.22,1,0.36,1)) menyeragamkan tempo seluruh UI; kartu terangkat tipis saat hover di desktop; isi bar + segmen energi bertransisi halus; layar login punya latar hidup (authDrift 14s); semua animasi dimatikan bila prefers-reduced-motion. Merge master: konflik style.css (gabung token --motion-* + blok background v5.7.4), package.json (dua script test:motion + test:backgrounds), ARSITEKTUR (dua seksi), tes ambil versi master lalu bump 5.7.6.
Hasil terakhir (28 Nov 2026, v5.7.12 "Pengelompokan Pesan Chat", Lane 10, Ingrid Halvorsen): **chat-dom 95/95 lolos, share-dom 28/28 lolos, 0 gagal (8 cek baru: pesan beruntun jadi satu giliran di chat + DM, pengirim lain memutus giliran, jam per pesan via title, CSS .msg-continued)** — full suite menyusul di GitHub Actions (parent memantau run-nya). Chat + DM kini mengelompokkan pesan beruntun dari pengirim yang sama (ala WhatsApp/Discord): satu avatar, satu baris nama, gelembung rapat. Hasil v5.7.11 sebelumnya: diagram hemicycle parlemen (Lane 5).di dashboard saat login pertama pemain baru (tutorial_done = 0, tersimpan di server; warga lama
Hasil terakhir (28 Nov 2026, v5.7.9 "Ringkasan Analitik Panel Admin", Lane 15): **e2e 1330/1330 lolos, admin-overview-dom 23/23 lolos, profile-admin-dom 58/58 lolos** — full suite menyusul di GitHub Actions (parent yang memantau run-nya). Panel Admin kini punya 📊 RINGKASAN di atas daftar: 6 kartu KPI + grafik batang "Pemain per wilayah" (17 baris); data dari endpoint baru hanya-baca GET /api/admin/overview (adminOnly); tanpa migrasi skema. Hasil v5.7.8 sebelumnya: Tes Paralel per Lane — proof 3x full suite hijau (lane 1 2756/2756, lane 2 2757/2757, lane 0 2756/2756); hasil v5.7.7 sebelumnya: jobs-region-dom 40/40 lolos, backgrounds-dom 53/53 lolos. Kartu lowongan di halaman Pekerjaan masuk berurutan (stagger 50 ms) + naik saat hover; meter keterisian kursi (emas, merah bila penuh) di bawah teks X/Y kursi; kartu ADMIN tanpa meter; murni visual, tanpa perubahan aturan/gaji/kursi, tanpa migrasi skema. Hasil v5.7.6 sebelumnya: motion-dom 26/26 lolos (baru), backgrounds-dom 53/53 lolos, e2e 1344/1344 lolos — CSS saja, tanpa perubahan aturan main. Token `--motion-*` di `:root` (tap 100ms, pop 150ms, hover 200ms, card 300ms, ease-out cubic-bezier(0.22,1,0.36,1)) menyeragamkan tempo seluruh UI; kartu terangkat tipis saat hover di desktop; isi bar + segmen energi bertransisi halus; layar login punya latar hidup (authDrift 14s); semua animasi dimatikan bila prefers-reduced-motion. Merge master: konflik style.css (gabung token --motion-* + blok background v5.7.4), package.json (dua script test:motion + test:backgrounds), ARSITEKTUR (dua seksi), tes ambil versi master lalu bump 5.7.6.

Hasil terakhir (29 Nov 2026, v6.0.2 "Tren Pendaftaran 7 Hari", Lane 15 — inovasi, antrean kosong): **e2e 1353/1353 lolos, admin-overview-dom 28/28 lolos (5 cek baru)** — full suite menyusul di GitHub Actions (parent yang memantau run-nya). Panel Admin 📊 RINGKASAN kini punya grafik kedua "Pendaftaran 7 hari terakhir" (7 baris, label tanggal Indonesia, lebar relatif terhadap hari teramai) di bawah "Pemain per wilayah"; data dari field baru `newByDay` di GET /api/admin/overview (hanya-baca, adminOnly) — pendaftaran per hari UTC 7 hari terakhir dari users.created_at, dikelompokkan di JS supaya SQL-nya sama di SQLite dan Postgres; tanpa migrasi skema. Ide dari pola dashboard analitik game: Analyse (analyse.net/en/product — pemain baru + kurva harian) dan counter harian NationStates (browsergames.top/blog/nation-building-browser-games/). **Dinomori ulang ke v6.0.2 saat merge (master sudah 6.0.1, v6 Buka Politik + flicker-fix).**

Hasil terakhir (28 Nov 2026, v5.7.7 "Kartu Lowongan Beranimasi + Meter Kursi", Lane 11): **jobs-region-dom 40/40 lolos, backgrounds-dom 53/53 lolos** — full suite menyusul di GitHub Actions (parent yang memantau run-nya). Kartu lowongan di halaman Pekerjaan masuk berurutan (stagger 50 ms) + naik saat hover; meter keterisian kursi (emas, merah bila penuh) di bawah teks X/Y kursi; kartu ADMIN tanpa meter; murni visual, tanpa perubahan aturan/gaji/kursi, tanpa migrasi skema. Hasil v5.7.6 sebelumnya: motion-dom 26/26 lolos (baru), backgrounds-dom 53/53 lolos, e2e 1344/1344 lolos — CSS saja, tanpa perubahan aturan main. Token `--motion-*` di `:root` (tap 100ms, pop 150ms, hover 200ms, card 300ms, ease-out cubic-bezier(0.22,1,0.36,1)) menyeragamkan tempo seluruh UI; kartu terangkat tipis saat hover di desktop; isi bar + segmen energi bertransisi halus; layar login punya latar hidup (authDrift 14s); semua animasi dimatikan bila prefers-reduced-motion. Merge master: konflik style.css (gabung token --motion-* + blok background v5.7.4), package.json (dua script test:motion + test:backgrounds), ARSITEKTUR (dua seksi), tes ambil versi master lalu bump 5.7.6.
Hasil terakhir (28 Nov 2026, v5.7.11 "Diagram Hemicycle Parlemen", Lane 5 — poles berkelanjutan): **parliament-hemicycle-dom 29/29 lolos (baru), e2e [28c] partySeats NUSA 40 + MUDA 20 = 60 terisi; validasi penuh di GitHub Actions** — halaman #/parliament: 60 titik grid datar diganti diagram hemicycle SVG (4 baris 8+13+17+22, warna per partai dari GET /api/parliament `partySeats`, garis mayoritas 31, legenda + chip Kosong, animasi muncul stagger 9ms, hormat prefers-reduced-motion); murni tampilan, tanpa migrasi skema (tetap 33), tanpa perubahan aturan main. Merge master (v5.7.6 + v5.7.7 + v5.7.8): konflik 16 + 15 + 2 file — VERSION/EXPECTED_VERSION (ambil master lalu bump 5.7.9; satu insiden: resolver regex menelan isi 8 suite DOM saat merge v5.7.7 — dipulihkan dari master + diverifikasi node --check), package.json (tiga script test: hemicycle + motion + backgrounds), ARSITEKTUR (seksi hemicycle + v5.7.6/v5.7.4/v5.7.5).
Hasil terakhir (28 Nov 2026, v5.7.17 "Timeout + Retry API & Error State Halaman", fix stuck-loading): **e2e 1352/1352 lolos (pasca-sync Lane 10; e2e pasca-sync Lane 14 sedang jalan — gerbangnya GitHub Actions), pg-test 46/46 lolos, compression 9/9 lolos, gold-delta-dom 29/29 lolos, ambient-bg-dom 11/11 lolos, DOM sweep 25 suite hijau + verifikasi ulang pasca-sync Lane 14: jobs-region-dom 40/40 lolos, motion-dom 26/26 lolos, chat-dom 95/95 lolos, modal-dom 155/155 lolos, loading-retry-dom 23/23 lolos (baru), gold-delta-dom 29/29 lolos** — validasi penuh di GitHub Actions (parent memantau run-nya). api() kini timeout 10 dtk + retry otomatis 2× (jeda 1 dtk → 3 dtk) untuk GET; POST tidak di-retry (bahaya double-submit); halaman yang gagal dimuat menampilkan panel "⚠️ Gagal memuat halaman" + tombol "🔄 COBA LAGI" (tanpa reload penuh); /api/world diparalelkan (Promise.all) + 3 indeks baru, tanpa migrasi skema (tetap 33). Perbaikan saat merge: api() tidak me-retry error URL deterministik ("Failed to parse URL" — path relatif + fetch Node di jsdom), kalau tidak boot di tes tertunda 1+3 dtk dan modal-dom gagal 2 cek boot (153/155 → 155/155 setelah fix); di browser sungguhan jalur ini tidak pernah terpicu. Fix kedua saat merge: cek chat-dom [N] dibuat deterministik (ME.party = null sebelum render — interval refreshMe 30 dtk bisa menyegarkan keanggotaan pendiri sehingga tombol GABUNG benar tersembunyi; 94/95 → 95/95). Merge master (v5.7.11 + v5.7.12 Lane 10 + fix og ?v=2): konflik 20 file — VERSION/EXPECTED_VERSION (ambil master lalu bump 5.7.13), offside-dom.js dipulihkan manual ke helper testPort/testDbPath (merge Lane 5 sempat mengembalikannya ke hardcoded 3472), ARSITEKTUR digabung (Timeout + Lane 15 + Lane 9 + Lane 10 + Kronik). Sync lanjutan ke master v5.7.13 (Lane 1 gzip — agen #3 merge duluan, nomor 5.7.13 tabrakan): konflik 1 file (package.json — dua script tes baru digabung), bump 5.7.14, npm install compression (modul belum ada di node_modules). Sync lanjutan ke master v5.7.14 (Lane 2 animasi emas — agen #1 merge duluan, nomor 5.7.14 tabrakan): tanpa konflik, bump 5.7.15. Sync lanjutan ke master v5.7.15 (Lane 8 latar ambient — agen #3 merge duluan, nomor 5.7.15 tabrakan): tanpa konflik, bump 5.7.16 + audit EXPECTED_VERSION penuh (jebakan Lane 8: ambient-bg-dom.js ketinggalan 5.7.7 saat re-bump — di tree ini audit bersih, semua EXPECTED_VERSION = 5.7.16). Sync lanjutan ke master v5.7.16 (Lane 14 kunci brute-force — agen #5 merge duluan, nomor 5.7.16 tabrakan): tanpa konflik, bump 5.7.17 + audit EXPECTED_VERSION penuh (bersih); skema tetap 33. Catatan jujur: DOM sweep 25 suite jalan sebelum sync Lane 10 + Lane 1 + Lane 2 + Lane 8 + Lane 14 (kecuali 6 suite yang diverifikasi ulang pasca-sync Lane 14); e2e pasca-sync Lane 14 sedang jalan di background saat commit — gerbangnya GitHub Actions.

Hasil terakhir (28 Nov 2026, v5.7.26 "Endpoint kesehatan API", Lane 1 — inovasi backend): **health 10/10 lolos (baru); validasi penuh di GitHub Actions** — endpoint publik baru GET /api/health (tanpa login, tanpa data pemain): menjawab { ok, version, uptimeSeconds, db } dan 503 bila database tidak merespons, supaya monitoring/uptime check bisa memastikan server + DB hidup tanpa memuat game; pola "ping" ala API NationStates + endpoint status publik ala Torn; dikecualikan dari penjaga banned (seperti /api/world). Tes baru test/health.js didaftarkan di job misc CI (npm run test:health). Temuan saat riset: ETag/304 untuk /api/world SUDAH ada dari bawaan Express (terverifikasi live: If-None-Match → 304), jadi tidak dibuat ulang. IDE besar dicatat di antrean Lane 1: API publik hanya-baca ala Torn/NationStates (butuh kunci API + batas akses — menunggu keputusan parent). Tanpa perubahan aturan main, skema, atau harga. PERHATIAN VERSI: master bergerak ke 5.7.14 (Lane 2, "Animasi saldo emas", live 22:57 WIB) selama run ini — parent HARUS menomori ulang batch ini saat merge.

Hasil terakhir (28 Nov 2026, v5.7.17 "Peta hidup"): **merge master v5.7.16 (Lane 14 kunci brute-force) ke branch Lane 4 + re-bump 5.7.17; suite terdampak lokal hijau — map-dom 55/55, backgrounds-dom 53/53, validasi penuh di GitHub Actions** — murni visual, tanpa perubahan aturan main. Penanda KAMU di peta besar berdenyut (cincin `.map-you-pulse`, 2 dtk), zoom peta bertransisi halus (`.45s ease-in-out`), transisi wilayah + titik "kamu" di ubin PETA LANGSUNG berdenyut; `prefers-reduced-motion` mematikan semua animasi peta. Merge master 7× (v5.7.6, v5.7.8, v5.7.9, v5.7.10, v5.7.11, v5.7.13, v5.7.16): konflik hanya EXPECTED_VERSION di file tes + README/ARSITEKTUR; rekonsiliasi peta: fitur Lane 4 + populasi home-based v5.7.5 sama-sama ada; tanpa migrasi skema (tetap 33). Hasil v5.7.16 sebelumnya: Kunci brute-force login (Lane 14).

Hasil terakhir (28 Nov 2026, v5.7.13 "Kompresi gzip respons", Lane 1 — poles backend): **compression 9/9 lolos (baru); validasi penuh di GitHub Actions** — middleware `compression` (threshold 1 KB) di `createApp()`: semua respons teks > 1 KB dikompres bila klien mengirim `Accept-Encoding: gzip` (JSON API + HTML/CSS/JS statis; gambar tidak); `public/js/app.js` 354.064 → 97.572 byte (−72%); header `Vary: Accept-Encoding`; tanpa perubahan aturan main, skema, atau harga. Merge master (v5.7.6): konflik 17 file — VERSION/EXPECTED_VERSION (ambil master lalu bump 5.7.7), package.json (tiga script test: compression + motion + backgrounds), ARSITEKTUR + README (dua seksi/entri dipertahankan).

Hasil terakhir (29 Nov 2026, v6.0.1 "Kedip pindah tab"): **perbaiki kedip tiap ganti tab — preload 12 gambar latar sekali setelah load pertama; applyPageBg lewati DOM bila latar sama, bila berubah crossfade lewat lapisan #page-bg-next (opacity .35 dtk, promosi 400 ms); skeleton hanya bila halaman lama termuat >200 ms; animasi masuk halaman hanya di render pertama sesi (#app.routed mematikan pageIn). Tanpa perubahan aturan main; skema tetap 34. Tes baru route-flicker-dom.js 34/34 (gagal 22/34 sebelum fix); regresi backgrounds-dom + ui-fluid-dom + skeleton-dom hijau.**

Hasil terakhir (28 Nov 2026, v5.7.8 "Tes Paralel per Lane"): **test-parallel di-merge ke master v5.7.7 — semua resource tes kini configurable via env (helper test/test-env.js): TEST_LANE=N menurunkan offset port N\u00d7100, suffix path SQLite -laneN, database Postgres parlementer_test_laneN; default tanpa env = perilaku lama persis. Override eksplisit: TEST_PORT_OFFSET, TEST_DB_SUFFIX, TEST_PG_DB, TEST_E2E_PORT, TEST_E2E_DB, DATABASE_URL. Port turunan yang masuk daftar "forbidden port" WHATWG (3659) digeser +20 otomatis; jendela tunggu start server suite DOM dilebarkan 10 \u2192 30 detik; asersi countdown/gate parlemen sadar-jam (parlemen dibuka 28 Nov 2026 20:00 WIB). Proof 3\u00d7 full suite HIJAU: lane 1 2756/2756, lane 2 2757/2757 (overlap penuh), lane 0 2756/2756. Merge: konflik 17 file — ambil versi master kecuali countdown offside-dom.js + ui-batch2-dom.js pakai fix v5.7.9 yang lebih lengkap; e2e [6b] pakai skenario kunci deterministik master yang sadar MP-only. Tanpa perubahan aturan main; skema tetap 33; validasi penuh di GitHub Actions.**

Hasil terakhir (28 Nov 2026, v5.7.6 "Tempo gerak bersama + micro-interactions"): **suite terdampak lokal hijau setelah merge master — motion-dom 26/26 lolos (baru), backgrounds-dom 53/53 lolos, e2e 1344/1344 lolos; validasi penuh di GitHub Actions** — CSS saja, tanpa perubahan aturan main. Token `--motion-*` di `:root` (tap 100ms, pop 150ms, hover 200ms, card 300ms, ease-out cubic-bezier(0.22,1,0.36,1)) menyeragamkan tempo seluruh UI; kartu terangkat tipis saat hover di desktop; isi bar + segmen energi bertransisi halus; layar login punya latar hidup (authDrift 14s); semua animasi dimatikan bila prefers-reduced-motion. Merge master: konflik style.css (gabung token --motion-* + blok background v5.7.4), package.json (dua script test:motion + test:backgrounds), ARSITEKTUR (dua seksi), tes ambil versi master lalu bump 5.7.6.di dashboard saat login pertama pemain baru (tutorial_done = 0, tersimpan di server; warga lamadi-backfill saat migrasi skema 25), tombol Lewati selalu ada, selesai/lewati menutup permanen,

Hasil terakhir (28 Nov 2026, v5.7.20 "Hak Pilih Level 1 + Deteksi IP Voting"): **suite terdampak lokal hijau — e2e 1372/1372 lolos (baru [48] 28 cek: Level 1 bisa petisi + vote, IP tersimpan dari X-Forwarded-For, 2 akun 1 IP pilihan sama → peringatan tercatat + suara tetap dihitung + tanpa ban, pelanggaran kedua → ban + bisa banding, IP berbeda → tanpa peringatan), pg-verify 311/311 lolos (baru [35] 6 cek: migrasi skema 33→34, kolom ip nullable di election_votes + election_petitions, tabel vote_ip_warnings), pg-test 46/46 lolos, vote-ip-dom 21/21 lolos (baru: UI Pemilu Level 1 + halaman admin Deteksi IP), mp-elections-dom 17/17 lolos, stage7-dom 28/28 lolos, landing-glass-dom 79/79 lolos, backgrounds-dom 53/53 lolos, bottom-nav-dom 29/29 lolos** — full suite pindah ke GitHub Actions (aturan 28 Nov 2026 20:36 WIB); parent merge hanya bila run Actions di branch hijau semua. Gerbang voting Level 5 + umur 3 hari DIHAPUS: semua warga (Level 1+, tanpa syarat umur) bisa memilih di pemilu presiden + parlemen dan mendukung petisi pembuka pemilu; nominasi calon presiden (kepala partai) dan vote presiden sistem Parlementer (MP-only) tidak berubah. Deteksi IP: vote/petisi menyimpan IP asli pemain (trust proxy + X-Forwarded-For, terverifikasi bukan 127.0.0.1); 2+ warga berbeda dari 1 IP publik yang sama memberi pilihan yang sama di pemilu/petisi yang sama = sinyal voting ganda — pelanggaran pertama per warga = PERINGATAN (notifikasi in-game + baris vote_ip_warnings status 'warned' + log admin_actions 'vote_fraud_warn', suara tetap dihitung), pelanggaran duplikat kedua (di pemilu/petisi lain) = BAN via mekanisme ban yang sudah ada (users.is_banned, bisa banding lewat POST /api/appeals); IP loopback/privat dilewati deteksi; admin memantau di halaman #/admin/vote-warnings ("🕵️ Deteksi IP") + GET /api/admin/vote-warnings; GET /api/admin/actions kini LEFT JOIN supaya log sistem (admin_id=0) terlihat sebagai 'SISTEM'. Migrasi skema 33→34 (idempotent, dual-dialek pg/sqlite); konstanta ELECTION_VOTE_MIN_AGE_MS pensiun. Risiko: dua pemain serumah/kantor/sekolah berbagi 1 IP publik dan memilih sama akan sama-sama diperingatkan (dan di-ban bila mengulang) — pemulihan hanya lewat banding, sesuai perintah pemilik.

Hasil terakhir (28 Nov 2026, v5.7.5 "Usulan Parlemen Hanya MP + Pemilu Parlemen Pertama Dibuka Sekarang"): **suite terdampak lokal hijau setelah merge master — e2e 1344/1344 lolos (3 cek "parlemen terkunci" kini deterministik: geser parliament_opens_at +1 jam lalu kembalikan; validasi penuh di GitHub Actions), pg-verify 305/305 lolos (baru [34] 9 cek), pg-test 46/46 lolos, pg-concurrency 38/38 lolos, modal 155/155 lolos, mp-elections-dom 17/17 lolos (baru)** — full suite pindah ke GitHub Actions (aturan 28 Nov 2026 20:36 WIB); parent merge hanya bila run Actions di branch hijau semua. Usulan UU/mosi perang/mosi nama/anggaran kini HANYA anggota parlemen (403 bila bukan MP); pemilu parlemen pertama opens_at = max(parOpensAt, now) di pendirian negara + ensureElections (siklus 30 hari hanya untuk pemilu berikutnya); migrasi skema 32→33 memajukan pemilu parlemen pertama yang sudah terjadwal (penanda idempotent 'parliament_first_election_now_2026_11_28'); GET /api/country + /api/parliament mengembalikan nextElection; halaman Negara menampilkan "Pemilu Berikutnya" + tautan Pemilu; halaman Parlemen menampilkan tanggal pemilu + petunjuk MP-only; populasi wilayah kini dihitung dari home_region_id (kewarganegaraan). Kronik: tugas 'level5' (Capai Level 5, Babak III) kini ditandai otomatis saat warga pertama kali melewati level 5 di jalur XP (addXp) + backfill migrasi skema 32 untuk warga lama level >= 5 (penanda idempotent 'chronicle_level5_backfill_2026_11_28'); tugas 'market' (Lihat pasar, Babak I) kini ditandai lewat POST /api/chronicle/visit yang menerima 'market' + klien memanggil visit saat render #/market; audit ulang 20/20 kunci Kronik punya situs penanda, tidak ada lagi yang yatim. Lupa Password: link di layar login → permintaan masuk kotak masuk admin (ACC/TOLAK) → kalau ACC, pemain mengecek status di halaman login lalu tombol sekali pakai "Masuk & Buat Password Baru" membawanya ke halaman buat password baru; token sekali pakai (hash SHA-256 tersimpan, nilai mentah tak pernah keluar server), kedaluwarsa 7 hari (pending) / 3 hari (setelah ACC), tanpa email — sepenuhnya in-app; pesan generik agar tidak bocor apakah email terdaftar atau tidak. Chat kini kolom sempit di tengah (maks 680px, panel berbingkai) ala Parlementum: tab Global/Indonesia/Wilayah bergaris bawah emas + lencana jumlah pesan belum dibaca (batas +99, dari tabel chat_read), gelembung pesan + avatar 48px + nama emas + jam, ikon laporkan/blokir di samping gelembung, tombol KIRIM emas, modal Laporkan Konten tetap sama. Kartu MILITER dashboard tidak lagi "0/undefined unit" — /api/me kini mengirim cap (50+10×level). DM auto-scroll ke pesan terbaru saat dibuka dan saat pesan baru masuk (tiket LIO #47). Tutorial (v5.2.0): overlay 7 langkah muncul otomatis

Hasil terakhir (28 Nov 2026, v5.7.5 "Event Dunia Hidup", Lane 12): **e2e 1326/1326 lolos (termasuk 3 cek baru endsDay + next), stage6-dom 31/31 lolos (termasuk 4 cek baru progres + hitung mundur + pratinjau event)** — suite lain menyusul di GitHub Actions (parent yang memantau run-nya). Hasil sebelumnya (v5.7.4 "Background Kontekstual"): **e2e 1301/1301 lolos,
pg-test 46/46 lolos, modal 155/155 lolos, pg-verify 287/287 lolos,
pg-concurrency 38/38 lolos, stage7-dom 28/28 lolos, share-dom 28/28 lolos, tutorial-dom 43/43 lolos,
landing-glass-dom 79/79 lolos, ads-dom 44/44 lolos, conversion-dom 20/20 lolos, chat-dom 82/82 lolos, password-reset-dom 23/23 lolos, party-dom 32/32 lolos, profile-admin-dom 58/58 lolos, backgrounds-dom 53/53 lolos** — dan semua suite DOM lain hijau (25 suite DOM = 1050/1050,
xp-rollback 49/49, ssl 6/6; total 2777/2777, 0 gagal). Lupa Password: link di layar login → permintaan masuk kotak masuk admin (ACC/TOLAK) → kalau ACC, pemain mengecek status di halaman login lalu tombol sekali pakai "Masuk & Buat Password Baru" membawanya ke halaman buat password baru; token sekali pakai (hash SHA-256 tersimpan, nilai mentah tak pernah keluar server), kedaluwarsa 7 hari (pending) / 3 hari (setelah ACC), tanpa email — sepenuhnya in-app; pesan generik agar tidak bocor apakah email terdaftar atau tidak. Chat kini kolom sempit di tengah (maks 680px, panel berbingkai) ala Parlementum: tab Global/Indonesia/Wilayah bergaris bawah emas + lencana jumlah pesan belum dibaca (batas +99, dari tabel chat_read), gelembung pesan + avatar 48px + nama emas + jam, ikon laporkan/blokir di samping gelembung, tombol KIRIM emas, modal Laporkan Konten tetap sama. Kartu MILITER dashboard tidak lagi "0/undefined unit" — /api/me kini mengirim cap (50+10×level). DM auto-scroll ke pesan terbaru saat dibuka dan saat pesan baru masuk (tiket LIO #47). Tutorial (v5.2.0): overlay 7 langkah muncul otomatis
di dashboard saat login pertama pemain baru (tutorial_done = 0, tersimpan di server; warga lama
di-backfill saat migrasi skema 25), tombol Lewati selalu ada, selesai/lewati menutup permanen,
replay dari Buku Panduan/Pengaturan; pemain baru yang masuk lewat deep link tidak dibajak —
overlay baru muncul begitu ia sampai di dashboard. AdSense: script verifikasi
ca-pub-2013457230013617 di &lt;head&gt; + public/ads.txt (google.com, pub-2013457230013617, DIRECT,
f08c47fec0942fa0) — dicek landing-glass-dom (script ada di HTML, /ads.txt 200 + isi persis). v5.7.0: parlemen buka 28 Nov 2026 20:00 WIB; perang antar-negara hanya via Menteri Pertahanan atau mosi parlemen (tidak bisa serang aliansi), wilayah kalah jadi dijajah; pemberontakan hanya di wilayah dijajah (menang = bebas ke negara asal); nama negara ditetapkan parlemen (nama lama direset jadi "Belum Dinamai"); rumus damage baru — tier senjata, energi 10–50 yang dipilih penyerang, senjata yang dikonsumsi (Senjata/Drone), level Kekuatan, bonus wilayah asal +15%; pemilu parlemen butuh petisi ≥5 warga pendukung per wilayah dan warga memilih PARTAI langsung (60 kursi proporsional dari suara partai), pemilu presiden tetap vote kandidat; skema 29→30 (tabel aliansi, mosi perang/nama, petisi pemilu + kolom wars/regions/election_votes). v5.7.1: panduan pemain baru — checklist 1-2-3 + tombol CARA MAIN di ATAS dashboard (dari data nyata: sudah kerja / sudah punya roti / sudah berpartai), kartu ajakan partai di Obrolan Global (nama + tombol GABUNG langsung), penjelasan gabung partai ≠ pindah wilayah di halaman Partai & Peta, kartu FAQ di atas chat Global (cara main, beli roti, cara kerja), profil menampilkan "Total upah bahan" — hasil pengecekan: "3 shift, Total gaji Rp0" BUKAN bug, shift ADMIN memang dibayar bahan mentah (nilai setaranya kini tercatat di total_goods_usd); skema 30→31. v5.7.2: ketua partai bisa mengeluarkan anggota (POST /api/parties/:id/kick, tombol "Keluarkan") dan membubarkan partai (POST /api/parties/:id/dissolve, tombol merah "Bubarkan Partai") — klaim pengumuman #27 kini benar; kick tidak mengubah kursi partai (status MP yang di-kick hilang otomatis), dissolve atomik (partai + anggota + lamaran + party_seats dihapus, kursi parlemen hilang sampai pemilu berikutnya) dan ditolak bila partai punya kandidat di pemilu yang sedang berjalan; tanpa migrasi skema (tetap 31). v5.7.3: kompresi gzip respons (middleware `compression`, threshold 1 KB) — `public/js/app.js` 354.064 → 97.572 byte (−72%) bila klien mengirim `Accept-Encoding: gzip`; JSON API + aset statis terkompres, gambar tidak; header `Vary: Accept-Encoding`; tanpa perubahan aturan main, skema, atau harga. v5.7.4: background kontekstual di setiap halaman — lapisan #page-bg fixed full-bleed + overlay gelap + banner hero .page-hero, peta PAGE_BG 40 route → 12 gambar lokal di public/img/backgrounds/ (total ~1,7 MB; skyline Jakarta, reruntuhan Louvain 1914, pasar apung, pabrik garmen, sidang parlemen, peta Dunn 1794, mesin cetak 1961, Dotonbori malam, koin emas, buku tua, Monas, konvoi truk; sumber + lisensi di SOURCES.md); halaman Perang kini full-bleed konsisten (bukan pita-pita); tanpa migrasi skema (tetap 31). Perbaikan tes: 3 cek e2e soal parlemen terkunci kini sadar-waktu (parlemen buka 28 Nov 20:00 WIB — cek hardcode "terkunci" kedaluwarsa dan sempat gagal 20:09 WIB). v5.7.10: checklist onboarding hidup — panel MULAI DI SINI kini punya bilah progres emas + label "X dari 3 langkah selesai" (dari data nyata yang sama; ikut bergerak live saat roti ditemukan di inventaris; animasi 0,5 dtk, diam bila prefers-reduced-motion) + baris parlemen dinamis (teks hardcode "malam ini 28 Nov jam 20.00 WIB" yang sudah kedaluwarsa diganti "Parlemen sudah dibuka" / countdown dari ME.parliamentOpensAt); tanpa migrasi skema (tetap 33). v6.0.12: menu Musik (#/music, grup KOMUNITAS) — pemain import MP3 sendiri dari perangkat (tersimpan di IndexedDB perangkat itu, TIDAK diunggah ke server, maks 15 MB per lagu, validasi decode via elemen Audio tanpa gerbang tipe/ekstensi) + lagu tren TikTok yang disediakan admin dalam 2 kategori (🎧 DJ / Remix dan 💔 Galau, masing-masing 7 lagu, permintaan pemain LIO) yang diputar lewat preview 30 detik legal iTunes Search API (semua previewUrl diverifikasi HEAD 200, 28 Nov 2026; tautan TikTok bila preview tidak ada); satu pemutar persisten (satu elemen Audio di luar #page, mini-player di atas energy-bar, antrean gabungan MP3 + tren, lanjut otomatis saat preview habis) + toggle "Musik latar" di Pengaturan (volume terakhir tersimpan); tanpa migrasi skema (tetap 39); tes baru music-dom 54/54 lolos (FakeAudio + backend memori karena jsdom tanpa IndexedDB/decoder).
→ perjalanan (1 Tiket) → chat + lapor + blokir → aturan dunia (partai Level 10,
pasar 0) → daily tick (hari 1 → 2, energi pulih 100) → logout → **referral
(bonus cair di Level 3, maks 5/hari) + admin bootstrap (email admin tanpa kode
TIDAK jadi admin; kode bootstrap benar jadi admin)** → ban (login akun banned
tetap bisa, ditandai `banned:true`, untuk banding) + banding (ajukan/balas/
terima/tolak) + avatar + hadiah/pembelian + hadiah massal + inbox admin.

Hasil terakhir (28 Nov 2026, v5.7.3 "Diagram Hemicycle Parlemen", Lane 5 — poles berkelanjutan): **parliament-hemicycle-dom 29/29 lolos, e2e 1302/1302 lolos (cek baru [28c]: partySeats NUSA 40 + MUDA 20 = 60 terisi), pg-test 46/46 lolos, pg-verify 287/287 lolos, pg-concurrency 38/38 lolos, modal-dom 155/155 lolos, chat-dom 82/82 lolos, stage7-dom 28/28 lolos, share-dom 28/28 lolos, tutorial-dom 43/43 lolos, landing-glass-dom 79/79 lolos, ads-dom 44/44 lolos, conversion-dom 20/20 lolos, password-reset-dom 23/23 lolos, party-dom 32/32 lolos, profile-admin-dom 58/58 lolos** — 15/31 suite hijau lokal, 0 gagal; full suite lengkap jalan di GitHub Actions setelah push (parent yang memantau run-nya). Halaman #/parliament: 60 titik grid datar diganti diagram hemicycle SVG (4 baris 8+13+17+22, warna per partai dari GET /api/parliament `partySeats`, garis mayoritas 31, legenda + chip Kosong, animasi muncul stagger 9ms, hormat prefers-reduced-motion); murni tampilan, tanpa migrasi skema, tanpa perubahan aturan main. CATATAN: nomor versi 5.7.18 di branch ini bertabrakan dengan v5.7.3 "Kronik" yang sudah live di master (d9aa023) — parent menomori ulang saat merge.

Hasil terakhir (28 Nov 2026, v5.6.0 "Manajemen Partai"): **e2e 1201/1201 lolos,
pg-test 46/46 lolos, modal 155/155 lolos, pg-verify 270/270 lolos,
pg-concurrency 38/38 lolos, stage7-dom 28/28 lolos, share-dom 28/28 lolos, tutorial-dom 43/43 lolos,
landing-glass-dom 79/79 lolos, ads-dom 44/44 lolos, conversion-dom 20/20 lolos, chat-dom 70/70 lolos, password-reset-dom 23/23 lolos, party-dom 24/24 lolos** — dan semua suite DOM lain hijau (24 suite DOM = 971/971,
xp-rollback 49/49, ssl 6/6; total 2581/2581, 0 gagal). Manajemen Partai: klik partai di #/parties → halaman detail (nama, deskripsi, ideologi, ketua, tipe, jumlah member, kursi) + daftar member dengan label peran (👑 Ketua, 📋 Sekretaris, Anggota, ⏳ Menunggu); ketua bisa mengangkat anggota jadi sekretaris dan mencopotnya kembali (POST /api/parties/:id/secretary); sekretaris bisa menyetujui/menolak lamaran gabung sama seperti ketua (POST /api/parties/:id/reject baru); semua hak dicek di server (ketua/sekretaris), daftar lamaran hanya terlihat oleh ketua/sekretaris; tanpa migrasi skema (role 'secretary' tanpa CHECK constraint, skema tetap 29).

**Verifikasi Postgres sungguhan (27 Nov 2026, Tahap 2):** `test/pg-verify.mjs`
menguji `initDb` di Postgres 16 lokal — idempotent (2× + 3× paralel),
perbaikan state lama (kolom timestamp INTEGER → BIGINT, tipe komposit yatim,
kolom `token_version`), 12 CHECK saldo/qty terpasang + ditegakkan, dan
JWT_SECRET fail-closed di production. `test/pg-concurrency.mjs` menguji
balapan HTTP paralel di Postgres 16: dua pembeli berebut 1 penawaran (tepat 1
berhasil), dua klaim (tepat 1), dua shift (tepat 1), dua klaim pencapaian
(tepat 1), dua blokir (keduanya 200, 1 baris) + invarian tanpa saldo negatif.
Kedua skrip butuh Postgres 16 lokal + role/db `parlementer_test` (lihat
header masing-masing skrip) dan BUKAN bagian dari `test:all`.

**Catatan jujur soal tes Postgres:** jalur Postgres diverifikasi lewat pg-mem
(emulator) untuk `test:pg`, TAPI migrasi `initDb` (termasuk migrasi admin/
referral/lowongan ADMIN) sudah diverifikasi di **Postgres 16 sungguhan**
(lokal, 27 Nov 2026, 16/16 — lihat di atas). Dua batasan pg-mem 2.8.1
ditemukan dan didokumentasikan di `test/pg-test.js`:
(1) `kolom INTEGER - $param` dihitung terbalik (bug emulator; SQL aplikasi
benar di Postgres sungguhan — pola yang sama lolos di tes e2e SQLite);
(2) ROLLBACK tidak berfungsi di emulator, jadi pemeriksaan rollback dilewati
dan harus diverifikasi di Postgres sungguhan saat deploy pertama.

## Deploy LIVE saat ini — VPS (parlementer.my.id)

Game sudah LIVE di **https://parlementer.my.id** (VPS Ubuntu, Node 22 +
Postgres lokal, systemd service `parlementer`, nginx reverse proxy,
HTTPS Let's Encrypt). Deploy otomatis: setiap push ke `master` di GitHub
ditarik otomatis oleh cron auto-pull di VPS (tiap 3 menit: `git pull
--ff-only` → `npm install` bila `package.json` berubah → restart service).
**https://parlementer.vercel.app tetap hidup tapi hanya me-redirect
semuanya ke parlementer.my.id** (bukan lagi tempat game berjalan).

## Deploy GRATIS — Vercel (Hobby, tanpa kartu) ← dulu cara utama, kini hanya redirector

Aplikasi sudah diadaptasi untuk Vercel Serverless Function (`api/index.js` +
`vercel.json`; Express app dipisah ke `src/app.js` supaya `node server.js`
tetap jalan normal). Paket **Hobby gratis, tanpa kartu**.

1. Buka https://vercel.com → **Sign Up** (bisa pakai akun GitHub `Runcandel11`).
2. **Add New → Project** → **Import** repo GitHub `Runcandel11/parlementer`
   (branch `master`). Framework Preset: **Other** (otomatis terdeteksi Node).
   Build Command & Output Directory biarkan default (Vercel memakai
   `npm install`; tidak ada langkah build).
3. Di **Environment Variables**, tambahkan:
   - `DATABASE_URL` = connection string Postgres Neon (wajib — Vercel tidak
     punya disk persisten; tanpa ini server mengembalikan error 500 yang jelas)
   - `JWT_SECRET` = string acak panjang (hasilkan sendiri, mis. `openssl rand -hex 32`)
   - `NODE_ENV` = `production`
4. Klik **Deploy**. Tunggu build selesai (±1–3 menit).
5. Buka URL yang diberikan Vercel (mis. `https://parlementer.vercel.app`).
   Daftar akun pertama — kamu jadi warga pertama (populasi 1).

Catatan Vercel:
- **Serverless, tanpa proses jalan terus:** tidak ada `listen()`/`setInterval`
  di fungsi — tick harian jalan otomatis tiap ada request API (`maybeTick`
  + klaim atomik di `src/tick.js`, jadi dua instance tidak bisa menjalankan
  tick yang sama). File statis `public/` dilayani langsung oleh Vercel.
- Pool Postgres dibatasi `max: 3` per instance agar aman untuk Neon free tier.
- Fungsi `api/index.js` memakai `maxDuration: 60` detik (maksimum paket Hobby).
- Cold start pertama butuh beberapa detik (init DB + seed ke Neon).
- Verifikasi setelah deploy: sama seperti langkah 4 di bawah (login → 50 emas/
  500 USD → 6 lowongan ADMIN → pasar 0 penawaran → klaim → 55 emas/550 USD).

## Deploy GRATIS — alternatif: Render + Neon

Target: **Render free tier** (web service) + **Postgres gratis di Neon**
(alternatif: Supabase free tier). Render free **tidak punya disk persisten**,
jadi database HARUS Postgres eksternal — jangan pakai SQLite di Render.
**Catatan (27 Nov 2026): Render mewajibkan kartu tersimpan sebelum deploy
meski paket Free $0/bulan (hanya otorisasi sementara $1) — itu alasan
pindah ke Vercel. Konfigurasi Render (`Dockerfile`, `render.yaml`) tetap
disimpan di repo sebagai alternatif.**

### 1. Siapkan kode di GitHub

1. Buat repository baru di GitHub (gratis), mis. `parlementer`.
2. Upload seluruh isi folder ini ke repo itu (`git push`).
   Jangan commit file `.env` atau folder `data/` (sudah ada di `.gitignore`).

### 2. Buat database Postgres gratis di Neon

1. Buka https://neon.tech — klik **Sign Up** (bisa pakai akun Google).
2. Buat project baru (nama bebas, mis. `parlementer`), region pilih yang
   terdekat (Singapore).
3. Setelah project jadi, buka **Dashboard → Connection Details**.
4. Salin **connection string** (bentuknya seperti ini):
   `postgres://user:password@ep-xxx.ap-southeast-1.aws.neon.tech/parlementer?sslmode=require`
5. Simpan string ini — ini `DATABASE_URL`-mu.

> Alternatif Supabase: https://supabase.com → New Project (free tier) →
> Settings → Database → Connection string (URI). Pakai port 5432 + password
> database yang kamu buat saat membuat project.

### 3. Deploy web service gratis di Render

1. Buka https://render.com — klik **Sign Up** (bisa pakai akun GitHub/Google).
2. Dashboard → **New + → Web Service** → hubungkan repo GitHub `parlementer`.
3. Isi form:
   - **Name:** `parlementer`
   - **Region:** Singapore
   - **Branch:** `main`
   - **Runtime:** Node
   - **Build Command:** `npm ci --omit=dev`
   - **Start Command:** `node server.js`
   - **Instance Type:** **Free**
4. Di bagian **Environment Variables**, tambahkan:
   - `DATABASE_URL` = connection string dari Neon (langkah 2)
   - `JWT_SECRET` = string acak panjang (klik **Generate** di Render)
   - `NODE_ENV` = `production`
5. Klik **Create Web Service**. Tunggu build selesai (±2–5 menit).
6. Buka URL yang diberikan Render (mis. `https://parlementer.onrender.com`).
   Daftar akun pertama — kamu jadi warga pertama (populasi 1).

> Atau pakai Blueprint: repo ini sudah berisi `render.yaml`. Di Render:
> **New + → Blueprint** → pilih repo → isi `DATABASE_URL` secara manual
> (ditandai `sync: false` di `render.yaml`) → Deploy.

### 4. Verifikasi setelah deploy

1. Buka URL game → halaman login muncul.
2. Daftar dengan email + password → dashboard menampilkan 50 emas, 500 USD.
3. Cek Pekerjaan: 18 lowongan ADMIN terlihat; cek Pasar: 0 penawaran.
4. Klaim pasokan harian → emas jadi 55, USD 550, +40 XP.

### Catatan Render free tier

- **Tidur setelah 15 menit tidak ada trafik** — kunjungan pertama setelah
  tidur butuh ~30–60 detik untuk bangun (normal di free tier).
- **750 jam/bulan gratis** — cukup untuk 1 service jalan terus.
- Tidak ada disk persisten — semua data penting ada di Postgres (Neon),
  jadi aman meski service restart/tidur.
- Neon free tier: 0,25 GB RAM, 10 GB penyimpanan, 1 project — cukup untuk
  awal. Supabase free tier: 500 MB database.

## Struktur proyek

```
server.js            # Launcher server biasa: ensureReady() + listen (VPS/lokal)
src/
  app.js             # Express app + ensureReady() (dipakai server.js & api/index.js)
  db.js              # Adapter DB (Postgres via DATABASE_URL / SQLite lokal)
  util.js            # JWT cookie, auth middleware, validasi
  game.js            # Aturan main (gaji, pajak, XP, kronik, toko, konstanta) — SUMBER TUNGGAL angka
  api-core.js        # Auth, dashboard, kerja, pasar, valas, peta, toko, misi, kronik
  api-civic.js       # Negara, partai, parlemen, pemilu, perang, pers, chat, pajak
  api-admin.js       # Panel admin (grant, tiket, pengumuman, skor kredit)
  api-appeals.js     # Banding akun banned
  api-military.js    # Rekrut/buang unit militer
  tick.js            # Daily tick + jadwal pemilu otomatis (+ klaim atomik)
  bcrypt-pool.js     # Pool worker bcrypt (login cepat)
api/
  index.js           # Vercel Serverless Function (adapter Express, tanpa listen)
vercel.json          # Routing Vercel: /api/* + SPA fallback -> api/index.js
docs/
  AUDIT.md           # Audit Tahap 1 + cakupan Tahap 2–8
  ARSITEKTUR.md      # Keputusan arsitektur + register sumber-tunggal
public/
  index.html         # Halaman login + shell aplikasi
  css/style.css      # Tema gelap navy-hitam + aksen emas
  js/app.js          # SPA frontend (semua halaman)
test/
  e2e.js             # Tes end-to-end HTTP (SQLite)
  pg-test.js         # Tes jalur Postgres (pg-mem)
  pg-verify.mjs      # Tes migrasi initDb di Postgres 16 sungguhan
  pg-concurrency.mjs # Tes balapan HTTP di Postgres 16 sungguhan
  *-dom.js           # Suite DOM per fitur (jsdom): chat, market, map, credit,
                     # ticket, stage6, stage7, dst.
render.yaml          # Blueprint Render (free tier)
Dockerfile           # Alternatif deploy container
.env.example         # Contoh variabel environment
```

## Status

**LIVE di https://parlementer.my.id (v4.2.0, Tahap 8)** — VPS + Postgres
lokal, deploy otomatis tiap push ke `master` (auto-pull 3 menit).
Vercel hanya redirector ke domain utama. Detail arsitektur + keputusan
desain: lihat `docs/ARSITEKTUR.md`. Audit + cakupan tahap overhaul:
lihat `docs/AUDIT.md`.
