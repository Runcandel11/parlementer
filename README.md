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

Hasil terakhir (29 Nov 2026, v6.0.31 "Pilih Tingkat Saat Pendirian Perusahaan", perintah pemilik 10:53 WIB + koreksi harga 10:55 WIB): **perusahaan kini bisa didirikan LANGSUNG di tingkat 1–5 dari form pendirian (#/companies, pemilih TINGKAT AWAL + harga + kebutuhan bahan yang berubah langsung; default T1). KOREKSI HARGA dari bos (10:55 WIB, rumus awal ×(1+2+…+L) DIBATALKAN — "1500 emas yang bener aja"): harga emas kini +50 per tingkat — dirikan di tingkat L = biaya pendirian + 50×(L−1): Tambang/Pabrik 100/150/200/250/300, Ringan 250/300/350/400/450, Berat 500/550/600/650/700. Biaya UPGRADE juga berubah agar konsisten: naik satu tingkat = 50 emas FLAT (bukan lagi biaya pendirian × tingkat tujuan — aturan v6.0.24 dibatalkan; perusahaan lama kini upgrade jauh lebih murah). Mendirikan perusahaan JUGA butuh bahan konstruksi dari inventaris (tingkat 1): 10× Besi Mentah + 10× Kayu + 10× Batu Bara per tingkat (T1 = 10, T5 = 50 tiap bahan); naik satu tingkat butuh 10 tiap bahan; dipotong atomik bersama emas — bila stok kurang, server menolak (400) dan emas TIDAK terpotong. GET /api/companies membawa founding_costs [T1–T5] + build_materials + build_material_per_level + upgrade_cost (50) + upgrade_materials per perusahaan; POST /api/companies menerima level 1–5 (default 1, di luar itu 400) dan mengembalikan { ok, companyId, level, cost, materials }; POST /api/companies/:id/upgrade memotong 50 emas + 10× bahan atomik. Tanpa migrasi skema (companies.level sudah ada dari v6.0.24). Tes lokal (pasca-merge, v6.0.31): company-founding-tier-dom 50/50 (baru, port 3491) + e2e 1886/1886 (seksi [64] baru, 10 cek; seksi [59] disesuaikan ke biaya 50 + bahan; seksi [22j] dibuat relatif) + material-tiers-dom 59/59 + company-dom 25/25 + jobs-region-dom 40/40 + market-dom 15/15 + share-dom 28/28 + economy-tabs-dom 21/21 + guide-massive-dom 30/30 + donasi-dom 27/27 + pg-test 48/48 (pg-mem) — total 2229 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.34 "Transparansi Donasi", perintah pemilik 13:45–13:46 WIB): **(1) pop-up donasi tiap 3 jam saat masuk game/reload (localStorage `parlementer_donasi_popup_last`, tidak muncul di #/donasi, tombol "Donasi Sekarang" → #/donasi, "Nanti"/✕ menutup + me-reset timer, nonaktif di mode tes); (2) halaman publik #/pendapatan-iklan — total pendapatan iklan website diatur manual admin (POST /api/admin/ad-revenue, db_meta `ad_revenue_total_rp` + `ad_revenue_updated_at`, tanpa migrasi) + keterangan 30% didonasikan (donated = floor(total × 30 / 100), kebijakan pemilik yang TETAP); (3) halaman publik #/peringkat — Leaderboard Donasi + Leaderboard Top Up, 20 teratas tiap papan (jumlah DESC, tanggal ASC), entri manual admin (tabel baru `leaderboards`, migrasi skema 47 → 48; nama teks bebas 1–50 karakter, amount ≥ 0). Menu drawer (BANTUAN, dekat Donasi) + tautan dari #/donasi; route baru punya entri PAGE_BG; entri panduan toko-15 + toko-16, toko-14 ditambah kalimat pop-up (total panduan 217 → 219). Tes lokal pasca-merge: donasi-transparansi-dom 60/60 (baru, port 3501) + e2e 1937/1937 (seksi baru [67], 33 cek) + donasi-dom 27/27 + guide-massive-dom 30/30 + backgrounds-dom 53/53 + modal-dom 156/156 + pg-test 48/48 — total 2311 cek, 0 gagal. pg-verify (seksi baru [48] + kaskade 56 asersi skema → 48) tidak jalan lokal (Postgres hilang dari VM) — dicover GitHub Actions. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.35 "Jam + detik di daftar klik ambassador", perintah pemilik 13:56 WIB "kasih jam sama detiknya napa" + screenshot HP): **baris KLIK TERAKHIR (20 terbaru) di panel admin Moderator & Ambassador + baris "Klik terakhir" per ambassador kini menampilkan tanggal + jam lengkap "29 Nov 2026 · 13:42:07" (dulu hanya "29 Nov 2026"). Helper baru `fmtDateTime` di public/js/app.js: tanggal + jam diformat dengan zona Asia/Jakarta yang sama (fmtDate/fmtTime memakai zona lokal browser dan tidak punya detik); jam diambil via `Intl.DateTimeFormat.formatToParts` karena `toLocaleTimeString('id-ID')` memakai titik sebagai pemisah ("13.42.07"), sedangkan format yang diminta memakai titik dua. API TIDAK berubah — GET /api/admin/ambassadors sudah mengembalikan timestamp mentah (lastClickAt + recentClicks[].createdAt, ms epoch); yang diperbaiki hanya format tampilan di klien. Chip valid/tidak-valid + alasan tidak berubah. Tanpa migrasi skema, tanpa route baru, tanpa entri panduan baru. Tes lokal: ambclick-time-dom (baru, port 3503) + mod-ambassador-dom (regresi panel ambassador). Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.32 "Mode Brutal — Kerja Otomatis Minum Minuman Energi", perintah pemilik 13:55 WIB): **kerja otomatis Premium kini punya pemilih mode Normal / 🔥 Brutal di panel PEKERJAANMU. Brutal: runner otomatis meminum Minuman Energi dari inventaris (tier terendah dulu, secukupnya sampai energi 100) supaya shift penuh tetap jalan — TIDAK PERNAH membeli otomatis, hanya stok pemain; stok 0 → tunggu regen + beri tahu pemain SEKALI per aktivasi. Jeda kelelahan tetap berlaku di brutal. Ganti mode saat aktif hanya mengubah kolom mode (jendela 24 jam + shift + penghitung kaleng tidak direset); respons + /api/me menyertakan mode + drinks (+ energyDrinkQty = stok kaleng semua tier). Minuman Energi tetap dibeli dari ADMIN (POST /api/shop/energy-drink yang sudah ada, 0,10 emas/kaleng, label "Beli dari ADMIN" di Inventaris + panel kerja otomatis) — tanpa listing pasar admin terpisah. Pabrik kini bisa memilih produk ketiga 'Minuman Energi' (resep 2× Gandum Mentah/unit × tingkat: 2/4/6/8/10, output 10/hari, bertingkat = tingkat pabrik, lewat jalur produksi/stok yang sama); POST /api/inventory/drink memakai tier terendah dulu (+1 energi per kaleng apa pun tiernya). Data: skema 46 → 47 (migrateModeBrutal; citizens.auto_work_mode + auto_work_drinks + auto_work_brutal_empty). Panduan kerja-14 (mode brutal) + perusahaan-14 (pabrik minuman), kerja-13 menyebut beli dari ADMIN (total panduan 217 → 219). Tes lokal: mode-brutal-dom 20/20 (baru, port 3502) + guide-massive-dom 30/30 + company-dom 25/25 + material-tiers-dom 57/57 + e2e 1918/1918 (seksi [64] baru, 42 cek) + pg-test 48/48 (pg-mem) — total lokal 2098 cek, 0 gagal; pg-verify TIDAK jalan lokal (Postgres hilang dari VM; seksi [47] baru + kaskade asersi skema wajib dicover CI). Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.30 "Donasi via QRIS", perintah pemilik 11:28 WIB): **halaman Donasi baru (#/donasi, butuh login): QRIS GoPay Merchant pemilik (GOLD PARLAMENTUM, NMID ID1026623127978, A01) ditampilkan maks 360px — donasi berapapun, tanpa batas minimum; scan dengan e-wallet/m-banking apa pun (GoPay, BCA, Mandiri, BNI, BRI, dll.) lalu kirim bukti via WhatsApp admin (nama + ID pemain, pesan terisi otomatis); donasi murni dukungan, TIDAK memberi emas/Premium/item — ditegaskan di halaman. Menu Donasi di drawer (BANTUAN, dekat Toko) + kartu #dash-donasi di dashboard; entri panduan toko-14 (total panduan 216 → 217). Gambar QRIS asli pemilik (public/qris-donasi.jpg, JPEG 1200×1700, 217.781 byte, isi tidak diubah — file sumber ternyata JPEG meski ekstensi .png). Tanpa migrasi skema, tanpa endpoint baru. Tes lokal: donasi-dom 27/27 (baru, port 3493) + guide-massive-dom 30/30 + e2e 1784/1784 — total lokal 1841 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**


Hasil terakhir (29 Nov 2026, v6.0.29 "Peta Tidak Lagi Ketutup Panel di HP", laporan Vincent 10:36 WIB + supermob di Discord 13:15 WIB (Sumatera Selatan tidak bisa dipencet)): **kontrol peta (cari / zoom / Lapisan Peta) pindah ke wadah `.map-toolbar` yang jadi SAUDARA `#big-map-wrap`, bukan anaknya — di desktop toolbar tetap menutupi peta persis seperti overlay lama (World Dominion, pilihan pemilik 28 Nov 18:15 WIB), di HP (≤560px) toolbar mengalir di BAWAH peta (position: static, kolom flex) sehingga peta 100% terlihat dan bisa diklik. Penyebab: peta di HP hanya setinggi ~140px (rasio 1000:360 di lebar 390px) sementara ketiga overlay lama menutupi hampir seluruh permukaannya. Perilaku tidak berubah (ID + handler sama: cari, zoom +/reset, tombol lapisan, panel bawah wilayah pemain); `.big-map-wrap` tetap touch-action none. Tanpa migrasi skema (tetap 46). Tes lokal: map-mobile-dom 26/26 (baru, port 3492) + map-dom 100/100 + ui-fluid-dom 34/34 + e2e 1784/1784 + pg-test 48/48 + pg-verify 379/379 — total 2371 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.32 "RS Lapangan Menaikkan Regen +10%", perintah pemilik 13:26 WIB, opsi B — keluhan pemain "pakai konvoi kok regen masih 2, harusnya 2,1/mnt"): **Rumah Sakit Lapangan AKTIF (konvoi `building = 'health'`, `expires_at` > sekarang) kini benar-benar menaikkan regen energi per-menit +10%: 2,2/menit; tanpa RS tetap 2,0/menit. Premium TIDAK memengaruhi laju regen; Sekolah/Gudang/Pos Militer tidak memengaruhi regen. Invarian fraksi: pecahan 0,2/menit TIDAK dibulatkan per-baca — disimpan sebagai bilangan bulat mili-energi di kolom baru `citizens.energy_frac_milli` (0–999, skema 46 → 47, migrasi `migrateRsRegenFrac`, idempotent, pola addCol): `applyEnergyRegen` (`util.js`) menghitung total = fraksi + menit penuh × laju (2000/2200 mili-energi/menit, aritmetika bilangan bulat tanpa float), memberi bagian bulatnya dan menyimpan sisanya — 5× baca 1 menit dengan RS memberi total +11 energi, bukan +10; time-banking menit tetap dipertahankan. Batas energi TIDAK berubah (cap +10 RS tetap), regen tidak melewati cap, tick harian TIDAK berubah (pulih sampai penuh ke batas). Teks diperbaiki: deskripsi RS di `CONVOY_BUILDINGS` → "+10% regen energi/menit (2,2/mnt) + batas energi +10"; popover 'REGENERASI ENERGI' klien DINAMIS dari `/api/me` `regenPerMin` (2,2/mnt + baris RS +0,2 bila aktif, 2/mnt bila tidak); tutorial energi menyebut RS 2,2; panduan kerja-10 (RS → 2,2/menit), kerja-11 (ditulis ulang: tick harian pulih PENUH; RS TIDAK menambah pemulihan harian), travel-10 — jumlah entri panduan tetap 217. Konstanta `ENERGY_DAILY = 100` DIHAPUS (didefinisikan tapi tidak pernah dipakai — tick harian memulihkan sampai penuh, bukan +100, jadi klaim lama "+10% pemulihan energi harian" tidak punya arti mekanik). Tes lokal (pasca-merge, v6.0.32): rs-regen-dom 31/31 (baru, port 3500) + e2e 1904/1904 (seksi [65] baru, 18 cek; seksi [64] founding-tier utuh) + guide-massive-dom 30/30 (217 entri) + pg-test 48/48 (pg-mem) + donasi-dom 27/27 + company-founding-tier-dom 50/50 + map-mobile-dom 26/26 — total 2116 cek, 0 gagal. pg-verify dicover CI. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.33 "Perbaikan Lag", perintah pemilik 14:55 WIB — laporan Vincent "Masa game web lebih berat" + "apalagi buka tab 'Yang Dibenarkan'" dan LIO "hpnya kalau panas atau lagi di cas suka lag"; koreksi pemilik 14:58 WIB: optimalisasi MENYELURUH semua halaman, tapi JANGAN ubah/hapus/matikan animasi apa pun): **TIDAK ADA animasi yang diubah. Diagnosa terukur: server cepat (/api/world ~27–31 ms) — akar masalah di klien: (1) 12 gambar latar (1,77 MB) SEMUANYA di-preload 1,2 detik setelah paint pertama — badai bandwidth di HP lambat; (2) tiap polling chat 5 detik memindai SELURUH dokumen 3× + mengikat ulang semua tombol pesan lama (O(n) per poll); (3) tiap polling membaca scrollHeight (layout paksa) walau 0 pesan baru; (4) DOM chat tumbuh tanpa batas. Perbaikan (public/js/app.js, tanpa migrasi, tanpa ubah aturan main): preload dikunci di koneksi lambat (navigator.connection saveData / effectiveType bukan 4g → hanya 3 inti city+night+market ≈ 433 KB, hemat ~1,34 MB/−76%; tanpa info koneksi semua 12 tetap — perilaku lama); tombol lapor/blokir/gabung-partai diikat per-pesan baru saat dibuat; scroll hanya disentuh bila ada pesan baru; DOM chat dibatasi 200 pesan (trim hanya saat pengguna di bawah; pesan tetap di server). Tes lokal: lag-fix-dom 22/22 (baru, port 3507, npm run test:lag-fix) + route-flicker-dom 34/34 + chat-dom 100/100 + chat-anim-dom 24/24 + backgrounds-dom 53/53 — total 233 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.28 "Moderator & Brand Ambassador", perintah pemilik 12:00 WIB + tambahan anti-bot 12:07 WIB, PRIORITAS #1): **admin kini bisa mengangkat pemain menjadi Moderator dan/atau Brand Ambassador lewat tab baru "👥 Moderator & Ambassador" di panel admin (#/admin/roles: cari pemain → beri/cabut peran, daftar moderator + ambassador aktif, antrean persetujuan, tabel per-ambassador, penarikan pending). Moderator boleh mengusulkan ban, mengajukan draf pengumuman, dan mengajukan balasan kritik — ketiganya MASUK ANTREAN dan baru jalan setelah admin menyetujui (ban dieksekusi server dengan logika yang sama seperti ban admin; draf yang disetujui terbit sebagai pengumuman; balasan kritik yang disetujui terkirim ke tiket) — SATU-SATUNYA yang langsung jalan: membalas SARAN. Moderator hanya bisa membuka #/admin/inbox + #/admin/announcements dan TIDAK melihat tombol grant/ban langsung. Brand Ambassador mendapat Rp10 per klik VALID ke link bagikannya (/s/<code>, yang sudah ada) — sistem referral emas tidak berubah. Anti-bot: klik TIDAK VALID bila user-agent kosong/bot (bot, crawler, spider, headless, curl, wget, python-requests, python-urllib, go-http-client, axios, postman, phantomjs, selenium), ≥11 klik/IP/jam, klik lagi <5 detik, atau klik valid ke-2 dari IP sama di hari yang sama — semua kunjungan tetap dicatat beserta alasannya, hanya yang valid masuk saldo. Penarikan TANPA batas minimum: tombol "Tarik Dana" di #/share membuat permintaan + membuka WhatsApp admin (wa.me/6285220743283, pesan terisi nama + ID + jumlah); admin menandai "Sudah Dibayar" (saldo terpotong atomik) atau "Tolak" (saldo utuh). Data: skema 45 → 46 (migrasi migrateModeratorAmbassador; users.is_moderator + is_brand_ambassador, citizens.ambassador_rp, tabel mod_requests + ambassador_clicks + ambassador_withdrawals); konstanta BA_CLICK_RP=10, BA_MAX_CLICKS_PER_IP_HOUR=10, BA_MIN_CLICK_GAP_MS=5000, BA_BOT_UA_PATTERNS. Jenis tiket "Kritik" ditambahkan ke POST /api/support + form Meja Bantuan (sebelumnya hanya "Laporan bug"/"Saran"); "Laporan bug" juga dibalas via antrean seperti kritik. Panduan #/book: sosial-14 (Moderator) + sosial-15 (Brand Ambassador) → 216 entri. Perhatian: saldo ambassador memang Rupiah — tampilkan dengan fmtIDR, JANGAN fmtRp (fmtRp mengalikan USD × 18.300). Tes lokal: mod-ambassador-dom 91/91 (baru, port 3496, termasuk anti-bot: bot UA, UA kosong, 11 klik/IP/jam, gap <5 detik, duplikat hari) + e2e (seksi [63] baru) + guide-massive-dom (216 entri) — pg-test/pg-verify TIDAK jalan lokal (Postgres hilang dari VM; wajib dicover CI). Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, Iklan Kembali ke Menu #/ads Saja + Anti-Bocor, koreksi pemilik 12:24 WIB "oi iklan jangan dihapus, hapus cuma dibagian selain menu iklan"): **penghapusan penuh iklan sempat merge + live 12:08 WIB (master 6041a06) lalu DIKOREKSI pemilik — iklan TETAP ADA di menu Iklan (#/ads) dan HANYA di sana. Yang dikembalikan ke keadaan sebelum penghapusan (c5d29f5): endpoint `POST /api/ads/start|reward|banner/start|banner/reward`, blok iklan di `public/js/app.js`, CSP host iklan, meta Monetag + script AdSense di `index.html`, `public/sw_2_gy1q.js`, entri panduan toko-04/09/10/12/13, dan tes ads/conversion/landing-glass/premium-claim + e2e [30]/[37]/[53] + PC1. Yang BARU (inti koreksi): tag Monetag In-Page Push zona 12375708 TIDAK lagi disuntik ke dokumen utama — ia hidup di dalam `<iframe>` same-origin `public/ads-frame.html` (`#ad-monetag-frame` di `#ad-banner-slot`); saat pemain pindah route iframe mati sehingga SELURUH konteks JS tag (global, timer, observer) mati total — teardown penuh, bukan sekadar cabut elemen (sumber bocor lama: SPA tanpa reload halaman, skrip yang sudah dieksekusi tidak bisa di-unload). Pengamat banner kini mengawasi `frame.contentDocument`; `src/app.js` mengizinkan frame same-origin HANYA untuk `/ads-frame.html` (X-Frame-Options SAMEORIGIN + CSP `frame-ancestors 'self'`, header global tetap DENY + 'none') dan menyajikan stub TANPA tag di mode tes supaya jsdom tidak mengeksekusi tag (crash). Tanpa bump versi (tetap 6.0.27), tanpa migrasi skema. Tes lokal: ads-dom 77/77 (baru, port 3497 — alur mock + klaim +15 emas + anti-bocor) + no-ads-in-test-mode 28/28 + conversion-dom 20/20 + landing-glass-dom 79/79 + premium-claim-dom 48/48 + guide-massive-dom 30/30 + e2e 1824/1824 — total lokal 2106 cek, 0 gagal (pg-test/pg-verify lokal tidak jalan — Postgres lokal hilang dari VM; di-cover GitHub Actions). Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.27 "Admin Tidak Masuk Leaderboard", perintah pemilik 10:24 WIB): **akun ADMIN (`users.is_admin = 1`) dikeluarkan dari semua daftar peringkat publik — filter di sisi server (SQL: `u.is_admin = 0`), bukan disembunyikan di client, jadi memanggil API langsung pun tidak mengembalikan admin. Agen CS (`is_cs_agent`) TIDAK dikecualikan — mereka pemain biasa, tetap tampil normal. Difilter: `GET /api/stats` (topLevel, topOnline, inactive, `?full=level`), `GET /api/census` (terkaya, terkuat, pers, begadang, pekerja, pedagang), `GET /api/press/league` (jurnalis 10 + koran 10 — koran milik admin dikecualikan via owner), `GET /api/wars/:id` (pejuang 20 teratas per damage). Sengaja TIDAK difilter: panel admin internal (`/api/admin/*` — RINGKASAN, DAU/WAU, daftar pemain), profil tunggal (`/api/profile/:username` — profil admin tetap bisa dibuka), daftar anggota (partai/negara/teman — bukan peringkat), agregat hitungan (`/api/stats` world/topRegions/topParties, `/api/press/stats`, demografi wilayah), dan log kronologis (feed perang + feed `/api/world` + daftar artikel). Tanpa migrasi skema (tetap 45). Tes pasca-merge: admin-leaderboard-dom 33/33 (baru, port 3489) + e2e 1824/1824 (seksi [62]) + pg-test 48/48 + friends-dom 19/19 + chat-anim-dom 24/24 + profile-admin-dom 58/58 + admin-overview-dom 29/29 + cs-dom 38/38 + guide-massive-dom 30/30 + material-tiers-dom 57/57 — total lokal 2160 cek, 0 gagal (pg-verify lokal tertunda karena server Postgres lokal sedang di-install ulang agen lain; di-cover GitHub Actions). Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.26 "Gelar Pemain", perintah pemilik 10:10 WIB): **admin bisa memberi gelar (name tag) ke pemain secara manual — mis. "Sultan 1" untuk yang top-up banyak — lewat kartu pemain di panel admin: baris Gelar (gelar saat ini atau "—") + preset cepat (Sultan 1, Sultan 2, Sultan 3, Pendiri, Legenda, Veteran) + input teks bebas (maks 30 karakter) + tombol "Beri Gelar" / "Hapus Gelar". Gelar HANYA kosmetik (tanpa efek statistik/hadiah/gameplay). Data: kolom `title TEXT` (NULL = tanpa gelar) di `citizens`, skema 44 → 45 (migrasi migratePlayerTitles, idempotent); endpoint `POST /api/admin/title` + `POST /api/admin/title/remove` (adminOnly + logAction 'title'/'title_remove' + notifikasi ke pemain; validasi trim, 1–30 karakter, tolak `<`/`>` — render selalu lewat `esc()`; non-admin 403, tak dikenal 404, kosong/kepanjangan 400). Gelar mengalir ke `/api/me`, `/api/profile/:username` (allowlist), `/api/stats`, chat global, `/api/friends`, `/api/dms` (+ thread), `/api/admin/players`; tampil sebagai pill emas kecil (`.title-tag`) di samping nama di HUD, hero profil, leaderboard #/stats, chat global, daftar teman, daftar + thread DM, dan panel admin. Backward compat: pemain lama title NULL = tidak ada tag, tidak ada data pemain yang berubah. Tes pasca-merge (skema 45): player-titles-dom 44/44 (baru) + e2e 1807/1807 (seksi [61], 23 cek) + pg-verify 386/386 (seksi [45], 7 cek baru) + pg-test 48/48 + friends-dom 19/19 + chat-anim-dom 24/24 + profile-admin-dom 58/58 + admin-overview-dom 29/29 + cs-dom 38/38 — total lokal 2453 cek, 0 gagal. Re-bump 6.0.25 → 6.0.26; kaskade ekspektasi versi skema pg-verify/pg-test 44 → 45 (pola yang sama seperti merge sebelumnya). Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.25 "Buku Panduan Masif — 214 Panduan"): **Buku Panduan (#/book) kini berisi 214 panduan terverifikasi dari kode dalam 16 kategori (mulai, ekonomi, kerja, perusahaan, politik, negara, perang, pendidikan, sosial, pers, harian, travel, toko, keamanan, dunia, lainnya) — tiap entri punya judul + isi + tautan halaman terkait; kotak pencarian memfilter live (judul + isi), chip kategori + tombol cepat (PENDIDIKAN KOTA / PAJAK / PERANG / ROTI), entri bisa dibuka/tutup, penghitung "214 panduan". Database di public/js/guide-data.js (GUIDE_DATA + GUIDE_CATEGORIES, mudah ditambah batch berikutnya); panel Tutorial + Riwayat Update tetap ada. Catatan merge (29 Nov 2026, 10:45 WIB): sejak v6.0.24 LIVE, bahan mentah & barang jadi PUNYA tingkat 1–5 — perusahaan tingkat n menghasilkan barang tingkat n; entri ekonomi-13 + perusahaan-02/03/04 + komentar header sudah ditulis ulang di merge ini (versi lama yang menyangkal tier sudah dihapus). Tanpa migrasi skema (tetap 44). Tes pasca-merge (skema 44): guide-massive-dom 30/30 (baru, port 3490) + e2e 1784/1784 (seksi [60] baru, 6 cek) + pg-test 48/48 + pg-verify 379/379 + tutorial-dom 54/54 + modal-dom 156/156 — total lokal 2451 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**Hasil terakhir (29 Nov 2026, v6.0.24 "Tingkat Perusahaan & Barang Bertingkat", perintah pemilik 09:42 + 09:57 WIB): **barang kini diproduksi sesuai TINGKAT perusahaan (1–5): perusahaan tingkat n menghasilkan barang tingkat n — bahan mentah (Besi/Kapas/Gandum/Minyak/Kayu/Batu Bara/Tembaga Mentah) maupun barang jadi (Makanan, Senjata, Bahan Bangunan, Drone). Naik tingkat: POST /api/companies/:id/upgrade, hanya pemilik, biaya = biaya pendirian × tingkat tujuan (Pabrik/Tambang 100/200/300/400/500 emas; Industri Ringan 250/500/750/1000/1250; Industri Berat 500/1000/1500/2000/2500), maks tingkat 5. Aturan ekonomi tier (09:57): resep NAIK × tingkat — Pabrik 2/4/6/8/10× Besi Mentah per unit, Industri Ringan 1/2/3/4/5× Gandum Mentah per Makanan, Industri Berat (1+1)/(2+2)/(3+3)/(4+4)/(5+5)× Besi+Minyak per Drone; hasil mentah TURUN ÷ tingkat — Tambang 20/10/7/5/4 unit per hari (T1–T5); hasil jadi tetap (Pabrik 10, Ringan 8, Berat 3/hari) tapi efeknya lebih kuat (Makanan energi tier×10, amunisi perang damage +15%/tier, harga acuan ref × tier). Pabrik kini bisa memilih produk 'Bahan Bangunan' atau 'Senjata' (sebelumnya hanya Bahan Bangunan — Senjata tidak punya perusahaan penghasil). Produksi hanya memakai stok SETINGKAT perusahaan (tanpa fallback — cegah eksploitasi input murah → output mahal); rekrut militer bisa pilih tier (default tier terendah yang cukup). Kompatibel mundur: perusahaan lama = tingkat 1, stok lama = T1, tidak ada barang yang hilang. Skema 43 → 44 (migrasi material-tiers; companies.level + company_stock.tier + UNIQUE baru (company_id, commodity_id, tier); di-renumber saat merge karena 43 dipakai fix-queue). Tes lokal (pasca-merge, skema 44): material-tiers-dom 57/57 (baru) + e2e 1778/1778 (seksi [59] baru) + pg-verify 379/379 (seksi [44] baru, 11 cek) + pg-test 48/48 + company-dom 25/25 + economy-tabs-dom 21/21 + jobs-region-dom 40/40 + market-dom 15/15 + share-dom 28/28 + fix-queue-dom 55/55 — total 2446 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.23 "Daftar yang Akan Dibenarkan", perintah pemilik 08:47 WIB): **halaman publik baru #/perbaikan — pemain bisa MELIHAT bug yang sedang dibenarkan dan fitur baru yang akan datang, beserta nomor antrean (#N, unik naik terus, ditetapkan server MAX+1) dan versi (vX.Y.Z; kosong = "versi menyusul"), dikelompokkan Dikerjakan → Antrean → Selesai; jenis 🐞 Bug / ✨ Penambahan; daftar mulai KOSONG (tanpa item palsu). Tautan masuk: MENU grup BANTUAN + panel CS ("Lihat yang sedang dibenarkan") + #/help. Panel admin #/admin/fix-queue: form tambah (jenis/judul/detail/versi opsional) + dropdown status + edit + hapus (nomor tidak dipakai ulang bila yang dihapus bukan nomor tertinggi — keterbatasan rumus MAX+1 yang diresepkan brief). Tabel baru fix_queue (skema 42 → 43, migrasi migrateFixQueue); endpoint GET /api/fix-queue + admin GET/POST /api/admin/fix-queue(+/:id, /:id/delete) dengan logAction; validasi kind/title/detail/status/version X.Y.Z (400), non-admin 403, tak dikenal 404. Tes: fix-queue-dom 55/55 (baru) + e2e 1741/1741 (seksi [58], 20 cek baru) + pg-verify 368/368 (seksi [43], 10 cek baru) + pg-test 48/48 + cs-dom 38/38 + admin-overview-dom 29/29 — total lokal 2279 cek, 0 gagal. Re-sync ke master v6.0.22 + re-bump 6.0.22 → 6.0.23, skema 42 → 43. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.22 "Panel CS Bisa Di-scroll + Lebih Tinggi"): **panel Customer Service kini setinggi hampir penuh layar (top/bottom 12px, bukan lagi terpusat dengan max-height 480px) dan daftar chat bisa di-scroll (min-height: 0 + overscroll-behavior: contain + -webkit-overflow-scrolling, tinggi panel pasti sehingga flex menyusut dengan benar); auto-scroll hanya bila ada pesan baru DAN pengguna sudah di dekat bawah (<=80px, pola yang sama dengan chat utama) — sedang membaca pesan lama tidak lagi ditarik paksa tiap polling 5 detik. Penyebab yang ditemukan: (1) panel tanpa tinggi pasti — daftar tidak menyusut, kelebihan terpotong oleh overflow panel; (2) renderCsThread selalu scrollTop = scrollHeight tiap render. Perintah "panel bisa di-drag" sebelumnya DIBATALKAN pemilik (bukan itu masalahnya) — tidak ada kode drag. Tanpa migrasi skema (tetap 42). Tes: cs-panel-scroll-dom 30/30 (baru) + cs-dom 38/38 — total lokal 68 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.20 "Notifikasi Push"): **tes lokal hijau sebelum merge master — push-notif-dom 60/60 lolos, e2e 1693/1693 lolos, pg-test 47/47 lolos, pg-verify 358/358 lolos; validasi penuh di GitHub Actions** — public/sw.js push-only (tanpa caching); tabel push_subscriptions + citizens.last_offline_notif_at; endpoint POST /api/push/subscribe + /unsubscribe + GET /api/push/status; kartu izin OTOMATIS saat pertama buka game untuk SEMUA pemain (baru + lama; NANTI → tampil lagi 1 hari, berhenti setelah 3×; denied → tidak pernah ditawari lagi; prompt asli browser HANYA dari ketukan AKTIFKAN); trigger offline ≥ 3 jam (maks 1/hari, tidak kirim ke pemain diam >7 hari); teks "Parlementer memanggilmu, Bos!". Merge master: skema 41→42 (migrasi push; e2e [56]; pg-verify [42]); perbaikan saat rebase: duplikat `const ver34` di pg-verify [42] diganti ver42 + angka migrasi ulang 32/33→41/42. Setelah live: generate kunci VAPID asli + set VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY + VAPID_SUBJECT di VPS.env + Vercel env (parent) — tanpa kunci, subscribe mengembalikan 503 not configured (by design).
Hasil terakhir (29 Nov 2026, v6.0.21 "Klaim Hadiah Iklan Premium", perintah pemilik 08:17 + 08:20 WIB "dua-duanya"): **pemain Premium bebas iklan (sisa > 7 hari) kini bisa klaim hadiah iklan TANPA menonton — video +30 emas DAN banner +15 emas, masing-masing maks 5×/hari kalender UTC + jeda 1 jam antar klaim sejenis; dua tombol klaim terpisah di #/ads (state "💎 KAMU BEBAS IKLAN") dengan penghitung x/5 + hitung mundur jeda; server menegakkan batas (POST /api/ads/premium-claim, grant atomik + jejak audit di ad_rewards kind 'premium-video'/'premium-banner', tanpa migrasi skema — tetap 42); /api/me mengirim status premiumClaim per jenis; keempat endpoint /api/ads/* lama tetap 403 untuk adsFree. Tes lokal: premium-claim-dom 48/48 (baru) + e2e 1714/1714 (28 cek baru di seksi [57]) + ads-dom 61/61 + premium-gold-dom 39/39 — total 1872 cek, 0 gagal. Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.18 "Penanda Tab Bawah Meluncur", Lane 13, Emilia Novak): **tab aktif di bar bawah HP kini punya penanda — pil emas kecil (26×3px) di atas tab aktif yang mengembang dari tengah (scaleX 0→1) saat tab berpindah, plus ikon tab aktif terangkat 2px; pola sliding indicator + icon lift ala Magic Navigation (logicalpython.com/magic-navigation) + Mobile Tab Bar (motion.vibeboxph.com, pil aksen 280 ms ease); pil per-item (tanpa JS ukur posisi) supaya aman saat rotasi HP; hanya transform + opacity (GPU); tombol Menu tidak pernah berpil; prefers-reduced-motion mematikan transisi (pil tetap tampil instan). Murni visual (CSS saja, tanpa JS), tanpa ubah route/navigasi, tanpa migrasi skema (tetap 40). Tes: bottom-nav-indicator-dom 23/23 (baru) + bottom-nav-dom 30/30 + motion-dom 26/26 + gold-shine-dom 21/21 + chat-anim-dom 24/24 — total lokal 124 cek, 0 gagal. Re-sync ke master v6.0.16 (Pesan Chat Meluncur Masuk, Lane 13) + re-bump 6.0.17 → 6.0.18. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.17 "Teks Putih + Foto Kompatibel", v575-text-putih-pasar): **teks sekunder kini putih (--muted #eef1f6 kontras 16,0:1, --muted2 #c9d2de 11,8:1, hero sub #ffffff); latar halaman Pasar dibedakan (overlay #page-bg[data-bg=market] lebih terang); lencana '?' di ubin peta 22px→18px; upload foto kini kompatibel CMYK/HEIC — rantai decode <img> → createImageBitmap → jpeg-js (CMYK) → libheif-js WASM lazy (HEIC); diagnosis header JPEG (CMYK/arithmetic) + pesan spesifik; batas tetap 500 KB/25 KB. Tanpa migrasi skema (tetap 40). Tes: text-contrast-dom 24/24 (baru) + photo-upload-dom 47/47 + e2e 1456/1456 + share-dom 28/28 + backgrounds-dom 53/53 + ui-fluid-dom 34/34 + voting-motions-dom 19/19. Re-sync ke master v6.0.16 + re-bump 5.7.29 → 6.0.17. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.16 "Pesan Chat Meluncur Masuk", Lane 13, Emilia Novak): **pesan chat baru kini meluncur masuk — pesan yang tiba lewat polling (termasuk pesan sendiri yang baru dikirim) naik 10px + fade-in 0,25 dtk (kelas .msg-new + keyframes msgIn, hanya transform + opacity supaya daftar tidak bergeser; pola slideIn pesan baru ala iMessage/WhatsApp: nexus-ui.com + deepwiki Dify-WebUI); muat awal TIDAK dianimasikan (pola AnimatePresence initial={false}) supaya membuka percakapan berisi 30+ pesan tidak menganimasikan semuanya; pesan lanjutan (msg-continued) tetap beranimasi; prefers-reduced-motion mematikan animasi. Murni visual (CSS + 1 baris kelas di renderChatRoom), tanpa ubah isi/aturan chat, tanpa migrasi skema (tetap 40). Tes: chat-anim-dom 24/24 (baru) + chat-dom 100/100 + motion-dom 26/26 + gold-shine-dom 21/21 — total lokal 171 cek, 0 gagal. Re-sync ke master v6.0.15 (Harga Berkedip, Lane 2) + re-bump 6.0.14 → 6.0.16. Full suite menyusul di GitHub Actions (9 job).**
Hasil terakhir (29 Nov 2026, v6.0.15 "Harga berkedip di papan pasar", Lane 2 — poles berkelanjutan): **market-flash-dom 30/30 lolos (baru), market-dom 15/15 lolos, gold-delta-dom 29/29 lolos, backgrounds-dom 53/53 lolos; validasi penuh di GitHub Actions** — harga terbaik tiap komoditas di papan pasar yang berubah sejak terakhir dilihat berkedip hijau (naik ▲) / merah (turun ▼) 0,6 dtk + % perubahan (pola "Price Flash / Tick Highlight" — ui-name-zukan.com/en/item/price-flash, htmlpath.com); render pertama polos (belum ada pembanding), render ulang tanpa perubahan tidak berkedip; prefers-reduced-motion: tanpa kedip, panah + warna teks tetap tampil. Murni klien (Map sesi di public/js/app.js + CSS), tanpa ubah aturan/harga, tanpa migrasi skema (tetap 40). Catatan: antrean flock /tmp/parl-test.lock sempat padat (belasan e2e merge agent) — suite ini memakai port 3462 + DB sendiri (disjoint) sehingga dijalankan tanpa flock; backgrounds-dom sempat gagal boot 1× karena server belum siap dalam 1,2 dtk saat CPU padat, hijau 53/53 di percobaan ulang. Re-sync ke master v6.0.14 (Pendidikan Kota) + re-bump 5.7.19 → 6.0.15.
Hasil terakhir (29 Nov 2026, v6.0.14 "Pendidikan Kota Tanpa Cap", v5713-region-education): **jeda latihan kini TANPA CAP — jeda = dasar / (1 + 5%×level Pendidikan + 2%×Pendidikan kota), tidak pernah nol/negatif; level 10 → 1,5×, level 20 → 2×, level 80 → 5× lebih cepat ("dipercepat 400%", perintah pemilik 28 Nov 2026). Pendidikan Kota = RATA-RATA attr_edu warga domisili (home_region_id, cap 10 hanya untuk skor kota; wilayah kosong mempertahankan nilai terakhir; bonus dipakai dari wilayah LOKASI saat melatih). Dihitung ulang oleh recomputeRegionEducation (db.js) saat migrasi sekali (skema 39 → 40, penanda region_education_v5713_recomputed), tick harian, warga melatih/mendaftar/pindah kewarganegaraan. Tes: region-education-dom 24/24 (baru) + e2e seksi [54] + pg-verify seksi [40] + stage7-dom 34/34 + backgrounds-dom 53/53. Re-sync ke master v6.0.13 + re-bump 6.0.13 → 6.0.14, skema 39 → 40. Full suite menyusul di GitHub Actions (9 job).**

Hasil terakhir (29 Nov 2026, v6.0.13 "Kilau Tombol Emas", Lane 13, Emilia Novak): **tombol emas (.btn-gold) kini berkilau — pita cahaya putih miring menyapu tombol tiap ~3,5 detik (pola shine sweep: Shopify community + Effect.Labs "Shine Sweep"; pita ::after gradasi 105deg, lebar 45%, skewX -20deg, digerakkan pakai transform supaya tidak memicu layout); sapuan 0%→25% lalu istirahat sampai 100%; tombol nonaktif tidak berkilau; prefers-reduced-motion mematikan kilau. Murni visual (CSS saja, tanpa JS), tanpa migrasi skema (tetap 39). Tes: gold-shine-dom 21/21 (baru) + motion-dom 26/26 + backgrounds-dom 53/53 + levelup-dom 30/30 + gold-delta-dom 29/29 + modal-dom 156/156 — total lokal 315 cek, 0 gagal. Re-sync ke master v6.0.12 (Musik) + re-bump 6.0.12 → 6.0.13. Full suite menyusul di GitHub Actions (9 job).**
