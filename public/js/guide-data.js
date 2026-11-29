// ---------- DATABASE PANDUAN (v6.0.25 — "ratusan panduan") ----------
// Buku Panduan (#/book) kini digerakkan data, bukan panel hardcode.
// Tiap entri: { id, cat, title, body, route? } — route opsional: tautan
// "Buka →" ke halaman terkait. Kategori di GUIDE_CATEGORIES.
// ATURAN: angka di sini HARUS cocok dengan kode. Sumber utama:
//   src/game.js — konstanta + rumus (baris dicantumkan per seksi di bawah)
//   src/db.js — COMMODITIES (1295), ADMIN_JOBS (1367)
//   src/api-push.js — OFFLINE_* (34-38); src/api-civic.js — partai/negara
//   src/api-core.js — klaim harian, Kronik, pencapaian
// YANG SUDAH ADA sejak v6.0.24: tingkat perusahaan & barang (1-5).
// Perusahaan tingkat n menghasilkan barang tingkat n; resep naik x tingkat,
// hasil bahan mentah turun (20/10/7/5/4 per hari). Lihat ekonomi-13 +
// perusahaan-02/03/04. "Tier" lain: tier senjata perang (warDamage),
// tier skor kredit, tier reputasi dagang.
// Menambah panduan: tambah satu objek ke GUIDE_DATA + (bila kategori
// baru) ke GUIDE_CATEGORIES. ID unik, format <kategori>-<nn>.
const GUIDE_CATEGORIES = [
  { id: 'mulai', icon: '🚀', label: 'Mulai Main' },
  { id: 'ekonomi', icon: '💰', label: 'Ekonomi & Pasar' },
  { id: 'kerja', icon: '💼', label: 'Kerja & Energi' },
  { id: 'perusahaan', icon: '🏭', label: 'Perusahaan' },
  { id: 'politik', icon: '🎌', label: 'Politik & Partai' },
  { id: 'negara', icon: '🌍', label: 'Negara & Parlemen' },
  { id: 'perang', icon: '⚔️', label: 'Perang & Militer' },
  { id: 'pendidikan', icon: '🎓', label: 'Pendidikan & Latihan' },
  { id: 'sosial', icon: '💬', label: 'Sosial & Chat' },
  { id: 'pers', icon: '📰', label: 'Pers & Koran' },
  { id: 'harian', icon: '📅', label: 'Harian & Misi' },
  { id: 'travel', icon: '🧳', label: 'Perjalanan & Konvoi' },
  { id: 'toko', icon: '🛒', label: 'Toko, Premium & Iklan' },
  { id: 'keamanan', icon: '🛡️', label: 'Keamanan & Skor Kredit' },
  { id: 'dunia', icon: '🌏', label: 'Dunia & Acara' },
  { id: 'lainnya', icon: '✨', label: 'Lainnya' },
];
const GUIDE_DATA = [
  // --- MULAI MAIN ---
  // Sumber: src/game.js (xpForLevel 284, LEVEL_UP_GOLD_PER_LEVEL 288,
  // isDoubleXpHour 313-317); TUTORIAL_STEPS di public/js/app.js.
  { id: 'mulai-01', cat: 'mulai', title: 'Apa itu Parlementer?', body: 'Parlementer adalah game simulasi negara yang 100% dijalankan pemain asli — tanpa bot. Kamu mulai sebagai warga di salah satu dari 17 wilayah Indonesia, tanpa negara. Duniamu dibentuk pemain: negara didirikan pemain, harga ditentukan pemain, perang diputuskan pemain.' },
  { id: 'mulai-02', cat: 'mulai', title: 'Alur inti permainan', body: '1) Habiskan energi untuk bekerja (shift) atau berperang. 2) Makan roti dan ambil pasokan harian. 3) Naik level lewat XP dari shift, perang, misi, dan pasokan. 4) Gabung partai / perusahaan / negara — lalu kuasai dunia.' },
  { id: 'mulai-03', cat: 'mulai', title: 'Tutorial awal (7 langkah)', body: 'Tutorial muncul otomatis saat login pertama setelah registrasi. Tur 7 langkah tentang loop inti game; tombol Lewati selalu terlihat, dan selesai ATAU lewati sama-sama menutup permanen (tersimpan di server). Bisa diputar ulang kapan saja dari Buku Panduan ini atau Pengaturan — tidak mengubah progresmu.' },
  { id: 'mulai-04', cat: 'mulai', title: 'Dashboard: pusat kendalimu', body: 'Dashboard menampilkan bar energi, pasokan harian, Kronik, dan panel Event Dunia. Dari sini kamu bisa ke semua menu: Pekerjaan, Pasar, Peta, Politik, dan lainnya.', route: '#/dashboard' },
  { id: 'mulai-05', cat: 'mulai', title: 'Level dan XP', body: 'Naik ke level N butuh N × 100 XP (Level 2 = 200 XP, Level 10 = 1.000 XP). XP didapat dari shift (20 XP per shift penuh), serangan perang, misi harian, pasokan harian, dan dilema harian.' },
  { id: 'mulai-06', cat: 'mulai', title: 'Naik level dapat emas', body: 'Setiap naik level kamu mendapat emas = 5 × level barumu. Naik ke Level 2 = 10 emas, Level 3 = 15 emas, Level 10 = 50 emas. Hanya berlaku untuk level-up setelah aturan ini live — tidak berlaku surut.' },
  { id: 'mulai-07', cat: 'mulai', title: 'Jam ganda XP (00:00–01:00 WIB)', body: 'Setiap hari pukul 00:00–01:00 WIB, XP dari shift dikali 2. Shift penuh yang biasanya 20 XP menjadi 40 XP di jam ini. Atur jadwal kerjamu di jam ganda bila mau naik level lebih cepat.' },
  { id: 'mulai-08', cat: 'mulai', title: 'Profil publik pemain lain', body: 'Ketuk nama pemain di mana saja (chat, peringkat, pasar) untuk membuka profil publiknya langsung: level, wilayah, partai, negara, perusahaan, dan pencapaiannya.' },
  { id: 'mulai-09', cat: 'mulai', title: 'Status game: Open Beta', body: 'Parlementer masih Open Beta — fitur baru terus ditambah tiap hari. Bug yang kamu temukan bisa dilaporkan lewat Customer Service; yang terkonfirmasi masuk ke Daftar yang Akan Dibenarkan (#/perbaikan) supaya semua pemain bisa melihatnya.', route: '#/perbaikan' },
  { id: 'mulai-10', cat: 'mulai', title: 'Cara mencari panduan ini', body: 'Ketik kata kunci di kotak pencarian di atas (mis. "pajak", "perang", "roti") — daftar langsung menyaring judul dan isi. Ketuk chip kategori untuk melihat satu topik saja, dan ketuk judul panduan untuk membuka/menutup isinya.' },
  { id: 'mulai-11', cat: 'mulai', title: 'Ganti bahasa game (Indonesia / English)', body: 'Buka Pengaturan → seksi "🌐 Bahasa / Language", lalu ketuk Indonesia atau English — tampilan langsung berubah dan pilihanmu tersimpan di perangkat ini. Toggle bahasa juga ada di layar sebelum login (pojok kanan atas). Halaman yang belum diterjemahkan tetap tampil Bahasa Indonesia.', route: 'settings' },

  // --- EKONOMI & PASAR ---
  // Sumber: src/db.js COMMODITIES (1295), ADMIN_JOBS (1367);
  // src/game.js MINT_RATE (268), MIN_OFFER_QTY (273), INCOME_TAX (269),
  // IMPORT_TAX (270), TRADE_REPUTATION_TIERS (942), ADMIN_JOB_SEATS (334).
  { id: 'ekonomi-01', cat: 'ekonomi', title: 'Pasar Lokal vs Pasar Global', body: 'Pasar Lokal memakai Rupiah, Pasar Global memakai emas. Keduanya berisi penawaran pemain — tidak ada toko sistem yang menjual barang. Buka Pasar Lokal untuk jual-beli Rupiah, Pasar Global untuk jual-beli emas.', route: '#/market' },
  { id: 'ekonomi-02', cat: 'ekonomi', title: '16 komoditas yang diperdagangkan', body: 'Perbekalan: Makanan, Minuman Energi. Senjata: Senjata. Perjalanan: Tiket. Armada: Kapal, Drone. Bahan Mentah: Gandum, Besi, Minyak, Kapas, Kayu, Batu Bara, Tembaga Mentah. Komponen: Bahan Bangunan, Bahan Bakar, Elektronik.' },
  { id: 'ekonomi-03', cat: 'ekonomi', title: 'Semua harga ditentukan pemain', body: 'Tidak ada harga tetap dari sistem — pasar mulai dari 0 penawaran dan harga terbentuk dari penawaran pemain. Harga acuan awal tiap komoditas hanya patokan (mis. Besi Mentah 1,10 USD, Drone 90 USD); harga yang berlaku adalah harga penawaran yang ada.' },
  { id: 'ekonomi-04', cat: 'ekonomi', title: 'Pasang penawaran jual (minimal 10 unit)', body: 'Untuk menjual, pasang penawaran dengan jumlah minimal 10 unit dan harga yang kamu mau. Penawaranmu tampil di papan pasar sampai ada yang membeli atau kamu batalkan.' },
  { id: 'ekonomi-05', cat: 'ekonomi', title: 'Emas penjual cair saat dibeli', body: 'Memasang penawaran TIDAK langsung memberimu emas. Emas (atau Rupiah) baru cair ke saldomu saat ada pemain lain yang membeli penawaranmu.' },
  { id: 'ekonomi-06', cat: 'ekonomi', title: 'Order beli: pasang harga belimu', body: 'Selain membeli penawaran orang, kamu bisa memasang order beli — harga yang kamu mau bayar. Penjual bisa langsung menjual ke ordermu. Dana order beli dikunci aman saat dipasang dan kembali utuh bila dibatalkan.' },
  { id: 'ekonomi-07', cat: 'ekonomi', title: 'Pajak penjualan masuk kas negara penjual', body: 'Pajak dari penjualan di pasar tidak menguap — masuk ke kas negara penjual (negara tempat penjual berkewarganegaraan). Saldo dan riwayat kas bisa dilihat di halaman Negara.' },
  { id: 'ekonomi-08', cat: 'ekonomi', title: 'Pajak impor dibayar pembeli', body: 'Pembeli di Pasar Global membayar pajak impor: tanpa negara = 2%; warga bernegara memakai tarif negaranya (1–5%, diatur parlemen lewat UU). Pajak impor masuk kas negara pembeli.' },
  { id: 'ekonomi-09', cat: 'ekonomi', title: 'Pajak penghasilan (default 2%)', body: 'Gaji shift dan penjualan kena pajak penghasilan. Tanpa negara = 0%. Negara bisa mengubahnya lewat UU (1–5%). Ideologi Liberalisme menurunkan pajak penghasilan 1 poin (minimal 0%), dan event Pasar Bergairah menurunkannya 1 poin selama seminggu.' },
  { id: 'ekonomi-10', cat: 'ekonomi', title: 'Valas: 1 emas = 10 USD', body: 'Mata uang tidak bisa ditukar langsung — harus lewat emas. Cetak 1 emas menjadi 10 USD di halaman Valas. Kurs tampilan game: 1 USD = Rp18.300, jadi 10 USD tampil sebagai Rp183.000. Harga Toko (Rupiah) adalah Rupiah asli, bukan hasil kurs.' },
  { id: 'ekonomi-11', cat: 'ekonomi', title: 'Grafik harga 14 hari', body: 'Tiap komoditas punya grafik harga 14 hari yang dihitung dari transaksi nyata antar pemain — bukan harga karangan. Gunakan untuk memutuskan kapan menjual atau membeli.' },
  { id: 'ekonomi-12', cat: 'ekonomi', title: 'Reputasi dagang (prestise)', body: 'Tiap transaksi pasar yang SELESAI menambah 1 hitungan untuk pembeli DAN penjual. Tier: Pedagang Baru (0), Pedagang Aktif (10), Pedagang Terpercaya (50), Saudagar Besar (150). Tier murni prestise + informasi — bukan diskon, harga tidak berubah.' },
  { id: 'ekonomi-13', cat: 'ekonomi', title: 'Tingkat perusahaan & barang (v6.0.24)', body: 'Sejak v6.0.24, bahan mentah DAN barang jadi punya tingkat 1–5: perusahaan tingkat n menghasilkan barang tingkat n. Naik tingkat dari halaman Perusahaan (biaya = biaya pendirian x tingkat tujuan). Makin tinggi tingkat, makin mahal resepnya — tapi barangnya lebih kuat: Makanan memberi energi tingkat x 10, amunisi perang +15% kerusakan per tingkat, harga acuan x tingkat. Perusahaan lama tetap tingkat 1, stok lama tetap tingkat 1.' },
  { id: 'ekonomi-14', cat: 'ekonomi', title: 'Lowongan ADMIN: dibayar bahan mentah', body: 'Lowongan ADMIN adalah satu-satunya pekerjaan modal awal — dibayar BAHAN MENTAH per shift, bukan uang. Ada 18 lowongan, satu di tiap wilayah (Kepulauan Riau punya 2). Kursi lowongan ADMIN tanpa batas: siapa saja bisa melamar.', route: '#/jobs' },
  { id: 'ekonomi-15', cat: 'ekonomi', title: 'Upah ADMIN: 6 lowongan pertama', body: 'Pekerja Gudang Pelabuhan (Kepulauan Riau): 44× Besi Mentah. Kurir Kota (Kepulauan Riau): 40× Minyak Mentah. Pembersih Jalan Kota (Jakarta): 44× Kayu. Asisten Toko Kelontong (Jawa Barat): 38× Gandum Mentah. Buruh Tani (Jawa Timur): 21× Kapas Mentah. Penjaga Malam Pasar (Sumatera Utara): 39× Batu Bara. Semua per 1 shift penuh.' },
  { id: 'ekonomi-16', cat: 'ekonomi', title: 'Upah ADMIN: 12 lowongan perluasan', body: 'Pekerja Gudang Logistik (Jawa Tengah): 42× Besi. Pemandu Wisata Danau (Sumatera Barat): 40× Kayu. Buruh Perkebunan Karet (Sumatera Selatan): 24× Kapas. Pekerja Hutan Lestari (Kalimantan Barat): 44× Kayu. Pekerja Tambang Batu Bara (Kalimantan Timur): 40× Batu Bara. Sopir Angkutan Sungai (Kalimantan Selatan): 38× Minyak. Nelayan Pesisir (Sulawesi Selatan): 36× Gandum. Pekerja Pelabuhan Manado (Sulawesi Utara): 40× Besi. Pelayan Warung Pantai (Bali): 22× Kapas. Pemandu Pendaki Rinjani (NTB): 38× Kayu. Penjaga Pelabuhan Kupang (NTT): 36× Batu Bara. Pekerja Perkebunan Sagu (Papua): 42× Gandum. Semua per 1 shift penuh.' },
  { id: 'ekonomi-17', cat: 'ekonomi', title: 'Pengali upah ADMIN', body: 'Upah dasar ADMIN dikali: ×1,0 bila kamu tidak bernegara; ×1,1 bila negaramu berideologi Sosialisme; +20% saat event Panen Raya; dan parlemen bisa mengubah upah ADMIN lewat UU (80–120% dari upah dasar).' },
  { id: 'ekonomi-18', cat: 'ekonomi', title: 'Kas negara: dari mana dan ke mana', body: 'Kas negara terisi dari pajak penjualan, pajak impor, dan pajak penghasilan warganya. Kas dipakai untuk anggaran negara (pasokan, latihan, dana perang), mobilisasi (100 emas), dan hari libur (50 emas). Saldo + riwayat pemasukan/pengeluaran ada di halaman Negara.', route: '#/country' },
  { id: 'ekonomi-19', cat: 'ekonomi', title: 'Tiket perjalanan dibeli di pasar', body: 'Bepergian antar wilayah butuh Tiket — komoditas yang dibeli di pasar dari pemain lain (bukan dari sistem). Harga Tiket ditentukan pemain yang menjualnya. Biasanya 1 Tiket per perjalanan; parlemen bisa mengubahnya jadi 2 lewat UU.' },
  { id: 'ekonomi-20', cat: 'ekonomi', title: 'Uangmu aman: tidak ada pencetakan emas', body: 'Gaji perusahaan pemain DIPOTONG dari uang pemilik — bukan dicetak sistem. Bila pemilik perusahaan tidak mampu bayar saat shift berjalan, shift GAGAL dan tidak ada gaji yang dicetak. Ekonomi game dijaga supaya emas tidak muncul dari ketiadaan.' },

  // --- KERJA & ENERGI ---

  // --- KERJA & ENERGI ---
  // Sumber: src/game.js (energyCapFor 884, ENERGY_REGEN_PER_MIN 889,
  // xpGainForShift 306-317, fatigueMult 321, shiftSalary 341,
  // trainCost/trainCooldown 348-360, BREAD_DAILY_LIMIT 821,
  // ENERGY_DRINK 1052-1055, AUTO_WORK_FATIGUE_PAUSE 845).
  { id: 'kerja-01', cat: 'kerja', title: 'Shift penuh = 100 energi', body: 'Satu giliran kerja penuh memakai 100 energi. Kamu juga bisa bekerja dengan energi lebih sedikit — gaji dan XP dihitung proporsional (shift 50 energi = setengah gaji dan 10 XP, minimal 1 XP).', route: '#/jobs' },
  { id: 'kerja-02', cat: 'kerja', title: 'Rumus gaji shift', body: 'Gaji dasar 4,80 USD per 10 energi + bonus Ekonomi 0,30 USD per level Ekonomi per 10 energi. Shift penuh ≈ 48 USD sebelum pajak (tampil sebagai Rupiah dengan kurs 1 USD = Rp18.300). Gaji kena pajak penghasilan negara — tanpa negara 0%, default 2%.' },
  { id: 'kerja-03', cat: 'kerja', title: 'XP dari shift', body: 'Shift penuh memberi 20 XP. Shift parsial memberi XP proporsional (50 energi = 10 XP, 1 energi = 1 XP). Pukul 00:00–01:00 WIB XP shift dikali 2. Event Festival Rakyat menambah XP shift +50% selama seminggu.' },
  { id: 'kerja-04', cat: 'kerja', title: 'Kelelahan menurunkan hasil kerja', body: 'Kelelahan 10.000 ke atas: hasil shift dikali ×0,75. Kelelahan 15.000 ke atas: dikali ×0,5. Berlaku untuk gaji Rupiah maupun upah bahan mentah. Kelelahan pulih 2.000 per hari lewat tick harian.' },
  { id: 'kerja-05', cat: 'kerja', title: 'Lowongan ADMIN vs perusahaan pemain', body: 'Lowongan ADMIN dibayar bahan mentah (lihat Ekonomi). Lowongan perusahaan pemain dibayar Rupiah dari uang pemilik perusahaan — bukan dari sistem. Buka halaman Pekerjaan untuk melihat keduanya.', route: '#/jobs' },
  { id: 'kerja-06', cat: 'kerja', title: 'Gaji perusahaan: dari kantong pemilik', body: 'Gaji maksimal lowongan perusahaan = uang yang sedang dipegang pemilik saat lowongan dibuat atau diubah. Saat shift berjalan, gaji DIPOTONG atomik dari pemilik; pekerja menerima gaji bersih setelah pajak, dan pajaknya masuk kas negara pekerja.' },
  { id: 'kerja-07', cat: 'kerja', title: 'Pemilik bekerja di perusahaannya sendiri', body: 'Bila pemilik bekerja di lowongannya sendiri, tidak ada transfer gaji — tapi bahan mentah dan XP dari shift tetap mengalir seperti biasa.' },
  { id: 'kerja-08', cat: 'kerja', title: 'Bonus produksi untuk pemilik dari tiap shift', body: 'Tiap shift penuh karyawan memberi bonus produksi ke inventaris pemilik: Pabrik Sumber Daya +2 bahan, Pabrik +1 Bahan Bangunan, Industri Ringan +0,8 Makanan, Industri Berat +0,3 Drone. Bonus dicatat per sepersepuluh unit supaya Drone (3/hari) tetap adil — 1 Drone butuh ~4 shift penuh.' },
  { id: 'kerja-09', cat: 'kerja', title: 'Kerja otomatis Premium (24 jam)', body: 'Premium mengaktifkan kerja otomatis yang berjalan di SERVER — tetap jalan walau aplikasimu ditutup. Hanya shift penuh yang dijalankan otomatis. Kerja otomatis JEDA saat kelelahanmu ≥ 10.000 dan lanjut lagi setelah pulih di bawah itu.' },
  { id: 'kerja-10', cat: 'kerja', title: 'Energi: pulih +2 per menit', body: 'Energi pulih +2 tiap 1 menit, dihitung malas dari waktu berlalu — tetap pulih walau kamu offline. Batas energi = 100 + 5 × (level − 1), ditambah +20 bila Premium dan +10 bila ada Rumah Sakit Lapangan di konvoimu. Contoh: Level 10 Premium dengan RS Lapangan = 175 energi.' },
  { id: 'kerja-11', cat: 'kerja', title: 'Pemulihan energi harian', body: 'Selain regen +2/menit, tiap hari (tick harian) energimu pulih 100 energi dasar. Rumah Sakit Lapangan di konvoi menambah pemulihan harian ini +10%.' },
  { id: 'kerja-12', cat: 'kerja', title: 'Roti (Makanan): T1–T5', body: 'Makanan tier 1–5 memberi 10/20/30/40/50 energi sekali makan. Beli di Pasar Global, lalu makan dari kartu MAKANAN di dashboard atau dari Inventaris. Jatah makan 10 roti per hari (Premium 25 roti).' },
  { id: 'kerja-13', cat: 'kerja', title: 'Minuman Energi: 0,10 emas per kaleng', body: 'Minuman Energi dibeli di Inventaris seharga 0,10 emas per kaleng; sekali minum +1 energi (dibatasi batas energi maksimalmu). Cocok untuk menutup kekurangan energi sedikit sebelum shift.' },

  // --- PERUSAHAAN ---
  // Sumber: src/game.js COMPANY_TYPES (776), DAILY_PRODUCTION (784),
  // PRODUCTION_INPUT (907), SHIFT_BONUS_DIVISOR (798),
  // productionWithBonus (1026); src/game.js:93 (gaji dari pemilik).
  { id: 'perusahaan-01', cat: 'perusahaan', title: '4 jenis perusahaan + biaya dirikan', body: 'Pabrik Sumber Daya: 100 emas. Pabrik: 100 emas. Industri Ringan: 250 emas. Industri Berat: 500 emas. Dirikan dari halaman Perusahaan.', route: '#/companies' },
  { id: 'perusahaan-02', cat: 'perusahaan', title: 'Produksi harian tiap jenis (menurut tingkat)', body: 'Tambang (Pabrik Sumber Daya): 20/10/7/5/4 unit bahan mentah per hari untuk tingkat 1–5 — makin tinggi tingkat, makin sedikit hasilnya. Pabrik: 10 unit/hari, Industri Ringan: 8x Makanan/hari, Industri Berat: 3x Drone/hari (ketiganya tetap di semua tingkat, tapi resepnya makin mahal). Produksi masuk inventaris pemilik tiap hari lewat tick harian.' },
  { id: 'perusahaan-03', cat: 'perusahaan', title: 'Produk tiap jenis perusahaan', body: 'Tambang menghasilkan bahan mentah pilihanmu (Gandum, Besi, Minyak, Kapas, Kayu, Batu Bara, atau Tembaga Mentah). Pabrik menghasilkan Bahan Bangunan ATAU Senjata — pilih saat mendirikan, bisa diubah kemudian. Industri Ringan menghasilkan Makanan. Industri Berat menghasilkan Drone. Semua produk mengikuti tingkat perusahaan (tingkat n → barang tingkat n).' },
  { id: 'perusahaan-04', cat: 'perusahaan', title: 'Bahan baku produksi (naik per tingkat)', body: 'Tambang: tanpa input — menambang langsung dari wilayah. Pabrik: 2/4/6/8/10x Besi Mentah per unit untuk tingkat 1–5. Industri Ringan: 1/2/3/4/5x Gandum Mentah per Makanan. Industri Berat: (1+1)/(2+2)/(3+3)/(4+4)/(5+5)x Besi+Minyak Mentah per Drone. Produksi hanya memakai stok SETINGKAT perusahaan — stok tingkat lain tidak bisa dipakai.' },
  { id: 'perusahaan-05', cat: 'perusahaan', title: 'Isi stok bahan dulu sebelum produksi', body: 'Pemilik mengisi stok bahan perusahaan dari inventarisnya sendiri. Bila stok bahan habis, produksi berhenti sampai diisi lagi. Cek stok perusahaanmu sebelum berharap produksi jalan.' },
  { id: 'perusahaan-06', cat: 'perusahaan', title: 'Gudang Industri: +10% produksi', body: 'Bangunan konvoi Gudang Industri menambah produksi perusahaanmu +10% (dibulatkan). Bangun dari bahan mentah: 30× Besi Mentah + 20× Batu Bara.' },
  { id: 'perusahaan-07', cat: 'perusahaan', title: 'Karyawan memberi bonus produksi', body: 'Tiap shift penuh karyawan memberi bonus produksi ke pemilik (1/10 produksi harian): +2 bahan (Sumber Daya), +1 Bahan Bangunan (Pabrik), +0,8 Makanan (Ringan), +0,3 Drone (Berat). Makin banyak karyawan aktif, makin deras bonusmu.' },
  { id: 'perusahaan-08', cat: 'perusahaan', title: 'Buka lowongan di perusahaanmu', body: 'Pemilik bisa membuka lowongan dan mengatur gaji. Gaji maksimal = uang yang sedang dipegang pemilik saat lowongan dibuat atau diubah. Gaji dipotong dari uang pemilik saat shift berjalan — bukan dicetak sistem.' },
  { id: 'perusahaan-09', cat: 'perusahaan', title: 'Gaji karyawan kena pajak negaranya', body: 'Gaji yang diterima karyawan adalah gaji bersih setelah pajak penghasilan. Pajaknya masuk ke kas negara karyawan (bukan negara pemilik perusahaan).' },
  { id: 'perusahaan-10', cat: 'perusahaan', title: 'Tugas Kronik: dirikan perusahaan', body: 'Mendirikan perusahaan adalah salah satu tugas Kronik Babak 3 "Pebisnis Muda" (hadiah bab 25 emas). Selesaikan semua tugas Babak 3 untuk mengklaim hadiahnya.', route: '#/chronicle' },
  { id: 'perusahaan-11', cat: 'perusahaan', title: 'Bahan Bangunan: bahan strategis', body: 'Bahan Bangunan dihasilkan Pabrik (10/hari, tingkat mengikuti level perusahaan) dan dipakai untuk merekrut Kendaraan Berat (2× per unit) — unit militer terkuat. Stok Bahan Bangunan yang stabil = kekuatan perang yang stabil.' },
  { id: 'perusahaan-12', cat: 'perusahaan', title: 'Drone: produk Industri Berat', body: 'Drone dihasilkan Industri Berat (3/hari, tingkat mengikuti level perusahaan) dan dipakai untuk merekrut Drone Perang (1× per unit) — plus Drone sendiri adalah komoditas pasar yang mahal (harga acuan 90 USD).' },
  { id: 'perusahaan-13', cat: 'perusahaan', title: 'Makanan dari Industri Ringan', body: 'Industri Ringan menghasilkan 8× Makanan per hari; resepnya 1–5× Gandum Mentah per Makanan menurut tingkat perusahaan. Makanan adalah roti yang dimakan warga untuk energi — pasarnya selalu ada.' },

  // --- POLITIK & PARTAI ---
  // Sumber: src/api-civic.js (dirikan partai 1104-1119: Level 10 + 50
  // emas); src/game.js PARTY_RENAME_COST_GOLD (296), PARLIAMENT_MAJORITY
  // (1082), PARLIAMENT_PETITION_* (1095-1096), PARLIAMENT_OPENS_AT_DEFAULT,
  // PARLIAMENT_ELECTION_CYCLE_DAYS, ELECTION_VOTE_DAYS (1163),
  // MOTION_COST_GOLD (1108), LAW_KINDS (1179).
  { id: 'politik-01', cat: 'politik', title: 'Dirikan partai: Level 10 + 50 emas', body: 'Mendirikan partai butuh Level 10 dan 50 emas. Kamu menjadi ketua (pendiri) partai itu. Partai adalah kendaraanmu menuju parlemen — tanpa partai, kamu tidak bisa ikut pemilu parlemen.' },
  { id: 'politik-02', cat: 'politik', title: 'Gabung partai tidak pindah kewarganegaraan', body: 'Buka halaman Partai, pilih partai, tekan gabung. Kewarganegaraanmu TIDAK ikut pindah — partai dan negara adalah dua hal berbeda. Kamu bisa berpartai di mana saja tanpa pindah wilayah asal.' },
  { id: 'politik-03', cat: 'politik', title: 'Peran di partai', body: 'Ketua (pendiri), sekretaris, dan anggota. Ketua menunjuk sekretaris. Sekretaris membantu mengelola partai — termasuk menyetujui lamaran anggota baru.' },
  { id: 'politik-04', cat: 'politik', title: 'Menyetujui lamaran anggota', body: 'Ketua atau sekretaris boleh menyetujui atau menolak lamaran masuk partai. Lamaran yang disetujui langsung menjadikan pelamar anggota partai.' },
  { id: 'politik-05', cat: 'politik', title: 'Ketua bisa mengeluarkan anggota', body: 'Ketua partai bisa mengeluarkan anggota yang melanggar aturan partai. Anggota yang dikeluarkan bisa gabung partai lain.' },
  { id: 'politik-06', cat: 'politik', title: 'Ketua bisa membubarkan partai', body: 'Ketua bisa membubarkan partainya sendiri. Pembubaran bersifat final — anggota menjadi tidak berpartai dan kursi parlemen partai itu hilang.' },
  { id: 'politik-07', cat: 'politik', title: 'Ganti nama partai: 50 emas', body: 'Ketua bisa mengganti nama partai (dan/atau singkatan) seharga 50 emas per perubahan — satu panggilan rename = satu perubahan, nama dan singkatan sekaligus tetap dihitung 1×.' },
  { id: 'politik-08', cat: 'politik', title: 'Medali Pendiri Partai: +50 emas', body: 'Mendirikan sebuah partai menyelesaikan pencapaian "Pendiri Partai" — klaim hadiah 50 emas sekali saja di halaman Pencapaian.', route: '#/achievements' },
  { id: 'politik-09', cat: 'politik', title: 'Obrolan partai', body: 'Tiap partai punya ruang obrolan sendiri di halaman Obrolan — hanya anggota partai yang bisa membaca dan menulis di sana. Cocok untuk koordinasi pemilu dan perang.' },
  { id: 'politik-10', cat: 'politik', title: 'Parlemen: 60 kursi, mayoritas 31', body: 'Parlemen punya 60 kursi. Mayoritas (31 kursi) dibutuhkan untuk mosi nama negara dan mosi perang. UU biasa lolos bila suara YA lebih banyak dari TIDAK.' },
  { id: 'politik-11', cat: 'politik', title: 'Petisi pemilu parlemen', body: 'Supaya pemilu parlemen bisa digelar, tiap wilayah di negara itu butuh petisi minimal 5 warga pendukung (Level 5+, usia akun 3+ hari). Pemilu parlemen PERTAMA sebuah negara hanya butuh 3 pendukung per wilayah.' },
  { id: 'politik-12', cat: 'politik', title: 'Pemilu parlemen: pilih partai, bukan orang', body: 'Warga memilih PARTAI — bukan orang — dan kursi dibagi proporsional menurut suara partai. Masa voting 3 hari. Setelah satu pemilu parlemen ditutup, pemilu berikutnya dijadwalkan 30 hari kemudian (siklus 30 hari).' },
  { id: 'politik-13', cat: 'politik', title: 'Parlemen dibuka 28 Nov 2026 pukul 20:00 WIB', body: 'Parlemen resmi dibuka 28 November 2026 pukul 20:00 WIB. Sebelum itu, presiden bisa mendeklarasikan perang langsung (perang aktif 24 jam setelah deklarasi) dan menetapkan nama negara.' },
  { id: 'politik-14', cat: 'politik', title: 'Apa yang bisa dilakukan anggota parlemen (MP)', body: 'MP bisa mengusulkan UU (pajak, anggaran, nama negara, ideologi, sistem), mengusulkan anggaran negara, dan memvoting mosi — termasuk mosi perang. Mengusulkan UU menyelesaikan pencapaian dan tugas Kronik Babak 4.' },
  { id: 'politik-15', cat: 'politik', title: 'Mosi: nama negara dan perang', body: 'Mosi nama negara divoting 7 hari dan butuh mayoritas 31 suara. Mosi perang divoting 3 hari dan butuh mayoritas 31 suara. Biaya notaris tiap mosi: 5 emas, seperti UU.' },
  { id: 'politik-16', cat: 'politik', title: '7 jenis UU yang bisa diusulkan', body: 'Pajak Penghasilan (1–5%), Pajak Impor (1–5%), Upah Lowongan ADMIN (80–120% dari upah dasar), Biaya Perjalanan (1 atau 2 Tiket), Ideologi Negara (0–3), Sistem Pemerintahan (0–3), dan UU Umum (tanpa efek angka).' },

  // --- NEGARA & PARLEMEN ---

  // --- NEGARA & PARLEMEN ---
  // Sumber: src/game.js COUNTRY_FORM_* (1150), COUNTRY_IDEOLOGIES (1114),
  // GOVERNMENT_SYSTEMS (1133), COUNTRY_JOIN_* (1151-1153),
  // PRESIDENT_ELECTION_DELAY_DAYS (1157), COUNTRY_NAME_* (1102-1105),
  // BUDGET_KINDS (1213), MOBILIZE/HOLIDAY (1226-1231), PACT_KINDS (1238).
  { id: 'negara-01', cat: 'negara', title: 'Dirikan negara: Level 10 + 100 emas', body: 'Mendirikan negara butuh Level 10 dan 100 emas. Wilayah asalmu (kewarganegaraan) harus masih merdeka — belum bernegara — dan menjadi ibu kota + wilayah pertama negaramu.' },
  { id: 'negara-02', cat: 'negara', title: 'Pendiri BUKAN otomatis presiden', body: 'Pendiri negara TIDAK otomatis menjadi presiden — kecuali sistemnya Diktator. Presiden pertama dipilih lewat pemilu yang dibuka 7 hari setelah negara berdiri.' },
  { id: 'negara-03', cat: 'negara', title: 'Nama negara ditetapkan parlemen', body: 'Negara baru dibuat TANPA nama (tampil "Belum Dinamai"). Nama ditetapkan parlemen lewat mosi: nama 3–40 karakter, voting 7 hari, butuh mayoritas 31 suara. Pendiri tidak lagi memilih nama saat mendirikan.' },
  { id: 'negara-04', cat: 'negara', title: 'Ideologi: Konservatisme (netral)', body: 'Konservatisme netral — tanpa efek angka. Ini ideologi dasar bila negara belum memilih ideologi lain.' },
  { id: 'negara-05', cat: 'negara', title: 'Ideologi: Sosialisme', body: 'Pasokan harian warga +2 emas, dan upah lowongan ADMIN +10%. Dipilih presiden atau lewat UU jenis ideologi.' },
  { id: 'negara-06', cat: 'negara', title: 'Ideologi: Liberalisme', body: 'Pajak penghasilan −1 poin (minimal 0%). Dipilih presiden atau lewat UU jenis ideologi.' },
  { id: 'negara-07', cat: 'negara', title: 'Ideologi: Nasionalisme', body: 'Kerusakan perang +10% untuk semua warga negara. Dipilih presiden atau lewat UU jenis ideologi.' },
  { id: 'negara-08', cat: 'negara', title: 'Sistem: Presidensial', body: 'Presiden dipilih seluruh warga negara dan mengangkat menteri. Pemilu presiden otomatis dijadwalkan.' },
  { id: 'negara-09', cat: 'negara', title: 'Sistem: Parlementer', body: 'Presiden dipilih HANYA oleh anggota parlemen (bukan seluruh warga). Pemilu presiden otomatis dijadwalkan.' },
  { id: 'negara-10', cat: 'negara', title: 'Sistem: Imperial (Kaisar)', body: 'Presiden bergelar Kaisar. TIDAK ada pemilu presiden otomatis — menjabat sampai dimakzulkan. Bila kosong, pemilu pengisi kekosongan dijadwalkan sekali.' },
  { id: 'negara-11', cat: 'negara', title: 'Sistem: Diktator', body: 'Presiden bergelar Diktator. Tanpa pemilu otomatis. Presiden bisa mengubah pajak penghasilan langsung 1–5% tanpa parlemen. Pendiri negara Diktator langsung menjadi presiden.' },
  { id: 'negara-12', cat: 'negara', title: 'Pemilu presiden pertama (+7 hari)', body: 'Pemilu presiden pertama dibuka 7 hari setelah negara berdiri. Calon presiden dicalonkan oleh ketua partai — bukan mendaftar sendiri. Masa voting 3 hari.' },
  { id: 'negara-13', cat: 'negara', title: 'Menteri: 4 peran', body: 'Presiden mengangkat 4 menteri: Ekonomi, Luar Negeri, Dalam Negeri, dan Pertahanan. Menteri Pertahanan bisa memobilisasi; Menteri Dalam Negeri bisa mengumumkan hari libur.' },
  { id: 'negara-14', cat: 'negara', title: 'Mobilisasi (Menteri Pertahanan)', body: 'Mobilisasi memakai 100 emas dari kas negara: kerusakan perang semua warga +10% selama 24 jam. Hanya Menteri Pertahanan yang bisa memobilisasi.' },
  { id: 'negara-15', cat: 'negara', title: 'Hari libur (Menteri Dalam Negeri)', body: 'Hari libur memakai 50 emas dari kas negara: semua warga +20 energi (maksimal batas masing-masing), sekali per 24 jam. Hanya Menteri Dalam Negeri yang bisa mengumumkannya.' },
  { id: 'negara-16', cat: 'negara', title: 'Anggaran negara: 3 jenis', body: 'Parlemen bisa mengesahkan anggaran dari kas negara (biaya 50–500 emas, berlaku 7 hari, voting 3 hari): Pasokan Harian +2 Emas, Latihan 10% Lebih Murah, atau Dana Perang (+10% kerusakan).' },
  { id: 'negara-17', cat: 'negara', title: 'Unifikasi: gabung ke negara lain', body: 'Warga wilayah merdeka (Level 5) bisa mengusulkan wilayahnya bergabung ke sebuah negara. Warga wilayah itu voting 3 hari; lolos bila YA lebih banyak dari TIDAK dan YA minimal 3. Tidak ada pemisahan diri (secession) setelah bergabung.' },
  { id: 'negara-18', cat: 'negara', title: 'Tanpa negara = pajak 0%', body: 'Warga tanpa negara: pajak penghasilan 0%, upah ADMIN ×1,0, dan perjalanan 1 Tiket. Kewarganegaraan mengikuti wilayah asalmu (home region), bukan lokasimu saat ini.' },
  { id: 'negara-19', cat: 'negara', title: 'Pajak mengikuti negara penjual', body: 'Pajak pasar mengikuti negara PENJUAL (bukan pembeli). Kewarganegaraanmu menentukan pajak penghasilan dan pajak impor yang kamu bayar.' },
  { id: 'negara-20', cat: 'negara', title: 'Aliansi antar negara', body: 'Negara bisa membentuk aliansi. Negara sekutu (aliansi aktif) TIDAK bisa diserang — deklarasi perang terhadap sekutu ditolak sistem.' },

  // --- PERANG & MILITER ---
  // Sumber: src/game.js warDamage (437), REBEL_* (456-458),
  // WAR_DURATION_MS (466), MILITARY_UNITS (925), UNIT_CAP_* (931-933),
  // unitDamageMult (943), WAR_DECLARE_NOTICE_MS (1100),
  // MOBILIZE/BUDGET/PACT mult (1226-1244), WORLD_EVENTS (967).
  { id: 'perang-01', cat: 'perang', title: 'Perang hanya lewat jalur resmi', body: 'Tidak ada tombol "serang negara" sembarangan. Perang hanya bisa dimulai lewat mosi perang di parlemen, deklarasi presiden (saat 0 kursi parlemen), atau pemberontakan di wilayah dijajah.' },
  { id: 'perang-02', cat: 'perang', title: 'Mosi perang: butuh 31 suara', body: 'Mosi perang diusulkan anggota parlemen (biaya notaris 5 emas), divoting 3 hari, dan lolos bila YA mencapai mayoritas 31 dari 60 kursi.' },
  { id: 'perang-03', cat: 'perang', title: 'Deklarasi perang presiden', body: 'Selagi 0 kursi parlemen terisi, presiden bisa mendeklarasikan perang langsung. Perang berstatus "dideklarasikan" dan baru AKTIF 24 jam setelah deklarasi.' },
  { id: 'perang-04', cat: 'perang', title: 'Pemberontakan: 50 emas (100 ibu kota)', body: 'Pemberontakan HANYA bisa di wilayah yang DIJAJAH negara lain — wilayah merdeka atau bernegara yang damai tidak bisa diberontak. Biayanya 50 emas, atau 100 emas bila wilayahnya ibu kota (Jakarta).' },
  { id: 'perang-05', cat: 'perang', title: '5 pendukung menyulut pemberontakan', body: 'Bila sudah terkumpul 5 pendukung, perang pemberontakan menyala. Pemberontak yang menang membebaskan wilayah ke negara ASALNYA (bukan menjadi negara baru).' },
  { id: 'perang-06', cat: 'perang', title: 'Wilayah kalah perang menjadi DIJAJAH', body: 'Wilayah yang kalah perang menjadi dijajah oleh pemenang (regions.occupied_by). Pajak pasar wilayah dijajah masuk ke penjajah. Warga wilayah itu TETAP berkewarganegaraan asal — dijajah tidak memindahkan kewarganegaraan.' },
  { id: 'perang-07', cat: 'perang', title: 'Serang di garis depan', body: 'Untuk menyerang, kamu harus berada di wilayah yang sedang perang. Tiap serangan memakai 10–50 energi (kamu yang memilih) + 1 senjata per serangan. Negara sekutu tidak bisa diserang.' },
  { id: 'perang-08', cat: 'perang', title: 'Rumus kerusakan perang (5 masukan)', body: 'Kerusakan = (20 + 5 × Kekuatan) × (1 + 0,15 × (tier senjata − 1)) × (1 + 0,02 × (energi − 10)) × (Drone ? 1,5 : 1) × (wilayah asal ? 1,15 : 1), dibulatkan. Lima masukannya: tier senjata, energi, senjata yang dikonsumsi, level Kekuatan, dan bonus wilayah asal.' },
  { id: 'perang-09', cat: 'perang', title: 'Tier senjata 1–5', body: 'Tier senjata (amunisi yang dikonsumsi) menaikkan kerusakan dasar: tier 1 = ×1,00; tier 2 = ×1,15; tier 3 = ×1,30; tier 4 = ×1,45; tier 5 = ×1,60. Tier dibatasi 1–5 oleh sistem.' },
  { id: 'perang-10', cat: 'perang', title: 'Energi serangan 10–50', body: 'Makin banyak energi yang kamu pakai per serangan, makin besar kerusakannya: (1 + 0,02 × (energi − 10)). Energi 10 = ×1,00; energi 30 = ×1,40; energi 50 = ×1,80. Energi di bawah 10 tidak bisa, di atas 50 dipotong ke 50.' },
  { id: 'perang-11', cat: 'perang', title: 'Drone: kerusakan ×1,5', body: 'Menyerang dengan Drone (bukan Senjata biasa) mengalikan kerusakan ×1,5 — sebelum bonus-bonus lain. Drone didapat dari Industri Berat atau pasar.' },
  { id: 'perang-12', cat: 'perang', title: 'Wilayah asal: kerusakan ×1,15', body: 'Bertarung di wilayah asalmu (kewarganegaraan) memberi bonus +15% kerusakan. Mempertahankan tanah sendiri memang lebih kuat.' },
  { id: 'perang-13', cat: 'perang', title: 'Bonus susun: enam sumber +10%', body: 'Di atas rumus dasar, enam bonus +10% bisa menumpuk: Pos Militer (konvoi), Dana Perang (anggaran negara), Mobilisasi (Menteri Pertahanan), Pakta Pertahanan organisasi, ideologi Nasionalisme, dan event Darurat Militer.' },
  { id: 'perang-14', cat: 'perang', title: 'Pengali militer: sampai ×1,5', body: 'Kekuatan total pasukanmu memberi pengali kerusakan = 1 + min(kekuatan, 100) / 200. Kekuatan 20 = ×1,10; kekuatan 100 = ×1,50 (maksimal). Kekuatan di atas 100 tidak menambah lagi.' },
  { id: 'perang-15', cat: 'perang', title: 'Durasi perang: 24 jam', body: 'Perang (termasuk pemberontakan) berlangsung 24 jam sejak aktif. Setelah itu hasilnya ditentukan: wilayah bertahan atau berpindah tangan.' },
  { id: 'perang-16', cat: 'perang', title: 'Infanteri: 1× Senjata + 5 USD', body: 'Infanteri: kekuatan 2, perawatan 1 USD/hari. Pasukan darat — murah, mudah direkrut massal. 50 Infanteri = kekuatan 100 (pengali maksimal).', route: '#/military' },
  { id: 'perang-17', cat: 'perang', title: 'Drone Perang: 1× Drone + 10 USD', body: 'Drone Perang: kekuatan 5, perawatan 2 USD/hari. Serangan udara presisi — kerusakan +50% dari Senjata saat dipakai menyerang. 20 Drone = kekuatan 100 (pengali maksimal).', route: '#/military' },
  { id: 'perang-18', cat: 'perang', title: 'Kendaraan Berat: 2× Bahan Bangunan + 20 USD', body: 'Kendaraan Berat: kekuatan 12, perawatan 5 USD/hari. Tank dan kendaraan lapis baja — kekuatan terbesar per unit. 9 unit ≈ kekuatan 100 (pengali maksimal).', route: '#/military' },
  { id: 'perang-19', cat: 'perang', title: 'Batas pasukan: 50 + 10 × level', body: 'Batas pasukanmu = 50 + 10 × level. Level 1 = 60 unit, Level 10 = 150 unit, Level 50 = 550 unit. Tanpa batas, pemain kaya bisa menumpuk ribuan unit dan pengali perang pecah.' },
  { id: 'perang-20', cat: 'perang', title: 'Perawatan pasukan dipotong harian', body: 'Perawatan unit dipotong tiap hari dari USD-mu (tick harian): Infanteri 1 USD, Drone Perang 2 USD, Kendaraan Berat 5 USD per unit per hari. Pasukan yang tidak terawat tetap bertarung — tapi dompetmu yang menipis.' },

  // --- PENDIDIKAN & LATIHAN ---
  // Sumber: src/game.js trainCost/trainCooldown (348-360), rumus tanpa
  // cap (v6.0.14), recomputeRegionEducation (db.js), WORLD_EVENTS (967:
  // Wabah), CONVOY_BUILDINGS (1032: Sekolah Keliling), BUDGET_KINDS (1213).
  { id: 'pendidikan-01', cat: 'pendidikan', title: '3 atribut yang bisa dilatih', body: 'Kekuatan (menaikkan kerusakan perang), Pendidikan (mempercepat semua latihan), dan Ekonomi (menaikkan gaji shift). Latih dari halaman Profil atau dashboard — tiap atribut punya jeda sendiri.' },
  { id: 'pendidikan-02', cat: 'pendidikan', title: 'Biaya latihan: level + 1 emas', body: 'Melatih atribut level N biayanya N + 1 emas. Latihan dari level 0 = 1 emas, dari level 9 = 10 emas, dari level 79 = 80 emas.' },
  { id: 'pendidikan-03', cat: 'pendidikan', title: 'Jeda latihan: 2 menit × level baru', body: 'Setelah naik 1 level, atribut itu jeda 2 menit × level BARU: naik ke level 1 = 2 menit, ke level 5 = 10 menit, ke level 10 = 20 menit. Jeda dihitung PER ATRIBUT — melatih Kekuatan tidak mengunci Pendidikan atau Ekonomi.' },
  { id: 'pendidikan-04', cat: 'pendidikan', title: 'Pendidikan mempercepat SEMUA latihan (tanpa cap)', body: 'Jeda latihan dibagi (1 + 0,05 × level Pendidikanmu + 0,02 × Pendidikan kota tempatmu berlatih) — TANPA BATAS. Pendidikan 10 di kota 5 = 1,6× lebih cepat. Pendidikan 80 = 5× lebih cepat. Pendidikan 400 = 21× lebih cepat. Tidak pernah mentok.' },
  { id: 'pendidikan-05', cat: 'pendidikan', title: 'Pendidikan kota = rata-rata warga', body: 'Pendidikan sebuah wilayah = RATA-RATA atribut Pendidikan warga yang berdomisili di sana (berdasarkan kewarganegaraan, bukan lokasi). Skor kota dibatasi 10 untuk perhitungan; wilayah kosong mempertahankan nilai terakhirnya.' },
  { id: 'pendidikan-06', cat: 'pendidikan', title: 'Latihan di kota pintar', body: 'Bonus kecepatan latihan memakai Pendidikan kota TEMPATMU BERADA saat melatih — bukan kota asalmu. Bepergian ke kota dengan Pendidikan tinggi, atau pindah kewarganegaraan ke sana, untuk mempercepat semua latihanmu.' },
  { id: 'pendidikan-07', cat: 'pendidikan', title: 'Wabah Melanda: latihan +2 emas', body: 'Saat event mingguan Wabah Melanda, biaya latihan naik 2 emas selama seminggu. Tunggu minggu berganti atau manfaatkan diskon lain untuk mengimbanginya.' },
  { id: 'pendidikan-08', cat: 'pendidikan', title: 'Sekolah Keliling: latihan 10% lebih murah', body: 'Bangunan konvoi Sekolah Keliling membuat biaya latihan 10% lebih murah (minimal 1 emas). Biaya bangun: 20× Kayu + 20× Kapas Mentah dari inventarismu.' },
  { id: 'pendidikan-09', cat: 'pendidikan', title: 'Anggaran latihan: 10% lebih murah 7 hari', body: 'Parlemen bisa mengesahkan anggaran "Latihan 10% Lebih Murah" (biaya 50–500 emas dari kas negara, berlaku 7 hari) — biaya latihan semua warga negara turun 10% selama seminggu.' },
  { id: 'pendidikan-10', cat: 'pendidikan', title: 'Latihan adalah tugas harian', body: 'Melatih 1 atribut adalah salah satu dari 9 misi harian (+10 emas saat diklaim) dan tugas Kronik Babak 1. Latih tiap hari supaya misi dan Kronik jalan bersamaan.' },

  // --- SOSIAL & CHAT ---
  // Sumber: src/game.js CHAT_COOLDOWN_MS (669), CREDIT_* (220-250);
  // src/api-social.js (friends mutual, incoming/outgoing);
  // public/js/app.js (mentions, foto profil 500 KB).
  { id: 'sosial-01', cat: 'sosial', title: 'Teman: permintaan mutual', body: 'Per temanan di Parlementer bersifat mutual (dua arah). Kirim permintaan pertemanan dari profil pemain; setelah diterima, kalian saling tampil di daftar teman. Permintaan masuk dan keluar terlihat di halaman Teman.' },
  { id: 'sosial-02', cat: 'sosial', title: 'Obrolan global: jeda 5 detik', body: 'Pesan obrolan punya jeda 5 detik antar pesan (anti-spam). Obrolan global dibaca semua pemain yang sedang online — jaga bahasamu, laporan yang terbukti menurunkan skor kreditmu.' },
  { id: 'sosial-03', cat: 'sosial', title: 'DM: pesan pribadi', body: 'Kirim DM (pesan pribadi) ke pemain lain dari profilnya atau dari halaman Pesan. DM hanya bisa dibaca kamu dan lawan bicaramu.' },
  { id: 'sosial-04', cat: 'sosial', title: '@mention: sebut pemain di chat', body: 'Tulis @nama di chat untuk menyebut pemain. Pemain yang disebut mendapat notifikasi "Kamu disebut di chat" dan sebutannya disorot di obrolan.' },
  { id: 'sosial-05', cat: 'sosial', title: 'Ruang obrolan: global, partai, perang', body: 'Obrolan punya beberapa ruangan: Global (semua pemain), Partai (hanya anggota partaimu), dan ruang perang saat ada perang berjalan. Pilih ruangan di halaman Obrolan.' },
  { id: 'sosial-06', cat: 'sosial', title: 'Organisasi dan pakta', body: 'Organisasi adalah kelompok pemain di luar partai dan negara. Dua organisasi bisa mengikat pakta — harus disetujui ketua kedua belah pihak. Perjanjian Dagang: pajak penghasilan antar anggota kedua organisasi dipotong 50%. Pakta Pertahanan: anggota kedua organisasi +10% kerusakan perang.' },
  { id: 'sosial-07', cat: 'sosial', title: 'Foto profil: maks 500 KB', body: 'Foto profil diunggah dari perangkatmu, diperkecil otomatis (sisi terpanjang 256px, JPEG) dan diterima bila ≤ 500 KB setelah diperkecil (thumbnail ≤ 25 KB). Format HEIC dan CMYK didukung — foto HP yang dulu ditolak kini bisa diunggah.' },
  { id: 'sosial-08', cat: 'sosial', title: 'Laporkan pesan yang melanggar', body: 'Pesan yang melanggar (spam, penipuan, ujaran kebencian) bisa dilaporkan dari tombol lapor di tiap pesan. Laporan yang terbukti benar menurunkan skor kredit penulis pesan 10 poin.' },
  { id: 'sosial-09', cat: 'sosial', title: 'Nama Premium berwarna di chat', body: 'Pemain Premium namanya berwarna khusus di chat — penanda keanggotaan Premium yang terlihat semua pemain.' },
  { id: 'sosial-10', cat: 'sosial', title: 'Statistik & peringkat', body: 'Halaman Statistik menampilkan peringkat: terkaya, terkuat, pers (pembaca terbanyak), burung hantu (paling aktif malam), pekerja (shift terbanyak), dan pedagang. Warga yang tidak aktif ≥ 7 hari masuk daftar tidak aktif.' },
  { id: 'sosial-11', cat: 'sosial', title: 'Notifikasi: jangan sampai terlewat', body: 'Kamu mendapat notifikasi untuk: balasan Customer Service, disebut di chat (@mention), undangan partai, hasil pemilu, dan perang. Cek lonceng notifikasi di bar atas secara berkala.' },
  { id: 'sosial-12', cat: 'sosial', title: 'Profil: kartu namamu di dunia', body: 'Profil menampilkan level, XP, wilayah, partai, negara, perusahaan, atribut, dan pencapaianmu. Foto profil, medali, dan statistikmu terlihat semua pemain — jadikan profilmu kebanggaan.' },
  { id: 'sosial-13', cat: 'sosial', title: 'Skor kredit memengaruhi chat', body: 'Skor kredit di bawah 20 membuatmu tidak bisa mengirim chat atau DM (tier Kritis). Jaga skor dengan tidak melanggar aturan — skor pulih +1 per hari.' },
  { id: 'sosial-14', cat: 'sosial', title: 'Moderator: pembantu admin (bukan admin)', body: 'Admin bisa mengangkat pemain menjadi Moderator. Moderator boleh mengusulkan ban pemain, mengajukan draf pengumuman, dan membalas kritik di Meja Bantuan — ketiganya MASUK ANTREAN dan baru jalan setelah admin menyetujuinya. Satu-satunya yang langsung jalan: membalas SARAN. Moderator tidak bisa memberi peran, memberi emas, atau mengubah data pemain.' },
  { id: 'sosial-15', cat: 'sosial', title: 'Brand Ambassador: sebar link, dapat rupiah', body: 'Pemain yang diangkat admin menjadi Brand Ambassador mendapat rupiah dari link bagikannya: tiap klik VALID memberi Rp10 (maksimal 1 klik valid per IP per hari). Klik dari bot, klik beruntun di bawah 5 detik, atau klik ke-11 dalam 1 jam dari IP yang sama dicatat tapi TIDAK VALID dan tidak dibayar. Saldo bisa ditarik kapan saja tanpa batas minimum lewat WhatsApp admin — admin yang menandai sudah dibayar. Klik rupiah ini terpisah dari bonus referral emas (+200 emas saat pendaftar mencapai Level 3).', route: '#/share' },

  // --- PERS & KORAN ---
  // Sumber: src/api-civic.js (dirikan koran: 5 emas, nama 3-50 karakter,
  // requireCredit press 80); src/game.js (skor liga = 3 x reaksi bersih +
  // penonton unik — lihat halaman Pers; DAILY_ISSUES 522).
  { id: 'pers-01', cat: 'pers', title: 'Dirikan koran: 5 emas', body: 'Mendirikan koran butuh 5 emas dan nama 3–50 karakter. Skor kreditmu harus ≥ 80 (tier Baik) — di bawah itu kamu tidak bisa membuat koran atau menerbitkan artikel.', route: '#/press' },
  { id: 'pers-02', cat: 'pers', title: 'Boleh punya beberapa koran', body: 'Satu orang boleh punya beberapa koran, asal namanya berbeda. Koran dengan nama yang sama (tak peka huruf besar-kecil) dari pemilik yang sama ditolak — penjaga duplikat ini mencegah koran ganda saat kamu mengetuk 2× ketika lag.' },
  { id: 'pers-03', cat: 'pers', title: 'Tulis artikel: judul, isi, topik, sampul', body: 'Tulis artikel dari halaman Pers: judul, isi, topik, dan sampul bila ada. Artikel tampil di halaman Pers dan bisa dibaca semua warga.' },
  { id: 'pers-04', cat: 'pers', title: 'Skor Liga Pers', body: 'Skor liga pers = 3 × reaksi bersih + penonton unik. Koran dengan skor tertinggi memuncaki Liga Pers. Reaksi dan pembaca adalah mata uang pers — tulis yang dibaca orang.' },
  { id: 'pers-05', cat: 'pers', title: 'Reaksi dan komentar artikel', body: 'Pembaca bisa memberi reaksi dan komentar di artikelmu. Reaksi bersih (suka minus tidak suka) dikali 3 masuk ke skor liga — artikel kontroversial yang banyak dibenci tidak menaikkan skormu.' },
  { id: 'pers-06', cat: 'pers', title: 'Artikel = tugas Kronik Babak 5', body: 'Menulis satu artikel pers menyelesaikan tugas Kronik Babak 5 "Pejuang" (hadiah bab 30 emas). Selesaikan juga tugas serangan garis depannya untuk mengklaim hadiah bab.' },
  { id: 'pers-07', cat: 'pers', title: 'Medali Media Mogul: 1.000 pembaca', body: 'Total 1.000 pembaca artikelmu menyelesaikan pencapaian "Media Mogul" — klaim hadiah 100 emas sekali saja di halaman Pencapaian.' },
  { id: 'pers-08', cat: 'pers', title: 'Dilema Harian: 1 isu per hari', body: 'Setiap hari dunia tampil 1 dilema kebijakan (rotasi 14 isu — semua pemain melihat isu yang sama di hari yang sama). Tiap isu punya 2–3 pilihan; efeknya: emas langsung 0–15, XP 10–30, dan efek ke kas negaramu. Angka efek TIDAK ditampilkan — pilih dari isi kebijakannya, bukan kalkulasi hadiah.' },
  { id: 'pers-09', cat: 'pers', title: 'Baca artikel = misi harian', body: 'Membaca 1 artikel koran adalah salah satu dari 9 misi harian (+10 emas saat diklaim). Baca artikel sambil menunggu energi pulih — misi jalan, wawasan bertambah.' },
  { id: 'pers-10', cat: 'pers', title: 'Koran butuh skor kredit ≥ 80', body: 'Membuat koran dan menerbitkan artikel butuh skor kredit minimal 80 (tier Baik). Skor di bawah itu: koran dan artikel terkunci sampai skormu pulih (+1 per hari, atau tunggu laporan terhadapmu kedaluwarsa).' },

  // --- HARIAN & MISI ---
  // Sumber: src/game.js DAILY_CLAIM (468), CLAIM_STREAK_BONUS (503),
  // DAILY_MISSIONS (483), CHRONICLE (681), ACHIEVEMENTS (726).
  { id: 'harian-01', cat: 'harian', title: 'Pasokan harian: +5 emas, +50 USD, +40 XP', body: 'Ambil pasokan harian tiap hari dari dashboard (ikon 📦): +5 emas, +50 USD (≈ Rp915.000), dan +40 XP. Klaim sekali sehari — jangan sampai terlewat, karena streak menambah hadiahnya.' },
  { id: 'harian-02', cat: 'harian', title: 'Streak klaim: sampai 11 emas/hari', body: 'Hadiah emas klaim naik per hari beruntun: hari 1 = 5 emas, hari 2 = 6, hari 3 = 7, hari 4 = 8, hari 5 = 9, hari 6 = 10, hari 7 = 11 (mentok). Bolong sehari = streak reset ke 1.' },
  { id: 'harian-03', cat: 'harian', title: 'Bonus pasokan: Sosialisme & anggaran', body: 'Ideologi Sosialisme menambah pasokan harian +2 emas, begitu juga anggaran negara "Pasokan Harian +2 Emas". Bonus ini TERPISAH dari bonus streak — keduanya bisa menumpuk (streak 11 + 2 + 2 = 15 emas).' },
  { id: 'harian-04', cat: 'harian', title: 'Misi harian: 4 misi per hari, +10 emas tiap misi', body: 'Tiap hari dunia tampil 4 misi harian dari pool 9 misi — rotasi deterministik yang bergeser 1 posisi per hari, jadi tiap misi muncul 4 dari 9 hari. Tiap misi yang selesai memberi +10 emas saat diklaim.' },
  { id: 'harian-05', cat: 'harian', title: '9 misi harian (pool lengkap)', body: 'Habiskan 500 energi • Makan jatah roti harian (10) • Tulis 5 pesan obrolan • Kerjakan 1 giliran kerja • Jual atau beli 1 barang di pasar • Latih 1 atribut • Bepergian ke wilayah lain • Baca 1 artikel koran • Ikut 1 voting (pemilu / UU / anggaran).' },
  { id: 'harian-06', cat: 'harian', title: 'Kronik: 5 babak, 20 tugas, 115 emas', body: 'Kronik adalah misi berbabak: Babak 1 "Roti dan Kerja" (10 emas), Babak 2 "Warga Aktif" (25), Babak 3 "Pebisnis Muda" (25), Babak 4 "Politisi" (25), Babak 5 "Pejuang" (30). Total 115 emas bila semua bab selesai. Babak ditandai selesai hanya lewat kunjungan eksplisit ke Kronik.', route: '#/chronicle' },
  { id: 'harian-07', cat: 'harian', title: 'Kronik Babak 1: Roti dan Kerja (10 emas)', body: 'Tugas: ambil pasokan harian • dapatkan pekerjaan • kerjakan satu shift penuh (100 energi) • latih satu atribut • isi ulang energi dengan roti • jelajahi peta • lihat pasar • kunjungi halaman negara.' },
  { id: 'harian-08', cat: 'harian', title: 'Kronik Babak 2: Warga Aktif (25 emas)', body: 'Tugas: bepergian ke wilayah lain • beli sesuatu di pasar • pasang penawaran jual • tulis 5 pesan obrolan.' },
  { id: 'harian-09', cat: 'harian', title: 'Kronik Babak 3: Pebisnis Muda (25 emas)', body: 'Tugas: dirikan perusahaan • cetak Rupiah dari emas / pasang penawaran valas • capai Level 5 • gabung atau dirikan partai.' },
  { id: 'harian-10', cat: 'harian', title: 'Kronik Babak 4: Politisi (25 emas)', body: 'Tugas: usulkan undang-undang • ikut memilih dalam pemilu / voting UU. Hanya anggota parlemen (MP) yang bisa mengusulkan UU — menangkan pemilu parlemen dulu.' },
  { id: 'harian-11', cat: 'harian', title: 'Kronik Babak 5: Pejuang (30 emas)', body: 'Tugas: serang di garis depan perang • tulis satu artikel pers. Babak terakhir Kronik — selesaikan untuk menutup seri 115 emas.' },
  { id: 'harian-12', cat: 'harian', title: 'Pencapaian level: 10–250 emas', body: 'Capai Level 5 = 10 emas, Level 10 = 25, Level 20 = 50, Level 35 = 100, Level 50 = 250. Klaim sekali saja per pencapaian di halaman Pencapaian.', route: '#/achievements' },
  { id: 'harian-13', cat: 'harian', title: 'Pencapaian lain: serangan, UU, rekrutan, belanja', body: 'Serangan garis depan 1/25/100/500/2000 = 10/25/50/100/250 emas. UU diusulkan 1/10/50 = 10/25/100. Rekrutan mencapai Level 5: 1/5/25 = 10/25/100. Pembelian di pasar 1/25/250 = 10/25/100. Medali: Pahlawan Perang (5.000 damage) 50, Pekerja Keras (30 shift) 25, Media Mogul (1.000 pembaca) 100, Pendiri Partai 50, Diplomat (3 voting) 25, Veteran (30 hari) 50.' },

  // --- PERJALANAN & KONVOI ---
  // Sumber: src/game.js travelMinutesFor (422), MOVE_COOLDOWN_MS (430),
  // CONVOY_BUILDINGS (1032), CONVOY_SLOT_LEVELS (1044), ENERGY_DAILY.
  { id: 'travel-01', cat: 'travel', title: 'Bepergian: butuh Tiket', body: 'Buka Peta, pilih wilayah tujuan, tekan BEPERGIAN. Butuh Tiket (beli di pasar) — biasanya 1 Tiket per perjalanan. Parlemen bisa mengubahnya jadi 2 Tiket lewat UU.', route: '#/map' },
  { id: 'travel-02', cat: 'travel', title: 'Waktu tempuh: 2–30 menit', body: 'Waktu tempuh = 2 menit dasar + 1 menit per 100 km jarak (dihitung garis lurus dari koordinat wilayah), minimal 2 menit, maksimal 30 menit. Kedatangan dihitung malas — kamu tiba walau aplikasimu ditutup.' },
  { id: 'travel-03', cat: 'travel', title: 'Badai Besar: perjalanan +5 menit', body: 'Saat event mingguan Badai Besar, semua perjalanan lebih lama 5 menit. Cek panel Event Dunia di dashboard sebelum bepergian jauh.' },
  { id: 'travel-04', cat: 'travel', title: 'Pindah kewarganegaraan: gratis, jeda 7 hari', body: 'Pindah kewarganegaraan dari halaman wilayah — gratis, tapi ada jeda 7 hari sebelum bisa pindah lagi. Pindah pertama bebas (belum pernah pindah = tanpa jeda). Jeda ini mencegah lompat pemilu dan unifikasi.' },
  { id: 'travel-05', cat: 'travel', title: 'Pindah kewarganegaraan TIDAK pindah partai', body: 'Pindah kewarganegaraan tidak memindahkan partaimu. Partai dan kewarganegaraan adalah dua hal berbeda — kamu tetap anggota partaimu walau pindah negara.' },
  { id: 'travel-06', cat: 'travel', title: 'Lokasi vs kewarganegaraan', body: 'Wilayah tempatmu BERADA (lokasi saat ini) berbeda dengan wilayah ASALMU (kewarganegaraan). Pajak, hak pilih, dan Pendidikan kota mengikuti aturan masing-masing — lokasi untuk bonus latihan dan serangan, asal untuk kewarganegaraan.' },
  { id: 'travel-07', cat: 'travel', title: 'Konvoi: rombonganmu ikut bepergian', body: 'Konvoi adalah rombonganmu yang ikut bepergian. Kamu bisa membangun bangunan konvoi dari bahan mentah (bukan emas) — tiap bangunan memberi bonus nyata yang ikut ke mana pun kamu pergi.', route: '#/convoy' },
  { id: 'travel-08', cat: 'travel', title: '4 bangunan konvoi + resepnya', body: 'Rumah Sakit Lapangan: 20× Gandum + 30× Besi. Sekolah Keliling: 20× Kayu + 20× Kapas. Gudang Industri: 30× Besi + 20× Batu Bara. Pos Militer: 30× Besi + 10× Minyak. Biaya dari inventarismu — 1–2 shift ADMIN cukup untuk 1 bangunan.' },
  { id: 'travel-09', cat: 'travel', title: 'Slot konvoi: 1 + level + Premium', body: 'Slot konvoi: 1 dasar + 1 per ambang level (25, 50, 100) + 1 bila Premium aktif. Level 1 tanpa Premium = 1 slot; Level 100 Premium = 5 slot.' },
  { id: 'travel-10', cat: 'travel', title: 'Rumah Sakit Lapangan: +10 energi & +10% pulih', body: 'Rumah Sakit Lapangan menambah batas energimu +10 DAN pemulihan energi harian +10%. Bangunan konvoi paling dicari pemain aktif.' },
  { id: 'travel-11', cat: 'travel', title: 'Sekolah, Gudang, Pos Militer', body: 'Sekolah Keliling: latihan 10% lebih murah (minimal 1 emas). Gudang Industri: produksi perusahaan +10%. Pos Militer: kerusakan perang +10%.' },
  { id: 'travel-12', cat: 'travel', title: '17 wilayah Indonesia', body: 'Dunia Parlementer punya 17 wilayah: Kepulauan Riau, Jakarta, Jawa Barat, Jawa Tengah, Jawa Timur, Sumatera Utara, Sumatera Barat, Sumatera Selatan, Kalimantan Barat, Kalimantan Timur, Kalimantan Selatan, Sulawesi Selatan, Sulawesi Utara, Bali, Nusa Tenggara Barat, Nusa Tenggara Timur, dan Papua.' },

  // --- TOKO, PREMIUM & IKLAN ---
  // Sumber: src/game.js SHOP_PACKAGES (795), SHOP_PREMIUM (802),
  // PREMIUM_PERKS (808), PREMIUM_GOLD_PER_DAY (155), MINT_RATE (268);
  // public/js/app.js ROUTES.ads (video +30, banner +15, klaim premium
  // 5x/hari + jeda 1 jam); src/api-core.js (adsFree > 7 hari).
  { id: 'toko-01', cat: 'toko', title: 'Harga Premium (Rupiah)', body: 'Premium 1 bulan Rp5.000, 3 bulan Rp15.000, 6 bulan Rp25.000, 12 bulan Rp45.000. Beli di Toko — tombol beli mengarah ke WhatsApp admin, pembayaran manual (QRIS GoPay Merchant "GOLD PARLAMENTUM").', route: '#/shop' },
  { id: 'toko-02', cat: 'toko', title: 'Beli Premium pakai emas: 100 emas/hari', body: 'Premium juga bisa dibeli pakai emas di Toko: 100 emas per hari, minimal 1 hari, total maksimal 365 hari. Contoh: 30 hari Premium = 3.000 emas.' },
  { id: 'toko-03', cat: 'toko', title: 'Keuntungan Premium', body: 'Batas energi +20, jatah roti 25/hari (bukan 10), kerja otomatis 24 jam, +1 slot konvoi, dan namamu berwarna Premium di chat.' },
  { id: 'toko-04', cat: 'toko', title: 'Bebas iklan: Premium sisa > 7 hari', body: 'Bila sisa Premiummu lebih dari 7 hari, kamu BEBAS IKLAN — tag iklan tidak dimuat dan halaman Iklan menampilkan state "KAMU BEBAS IKLAN". Iklan berhadiah kembali tersedia saat sisa Premiummu 7 hari atau kurang.' },
  { id: 'toko-05', cat: 'toko', title: 'Paket Pemula: Rp15.000', body: 'Paket Pemula Rp15.000: +1 bulan Premium + 1.000 emas. Langkah pertama ke lingkaran dalam.' },
  { id: 'toko-06', cat: 'toko', title: 'Paket Deluxe: Rp50.000', body: 'Paket Deluxe Rp50.000: +6 bulan Premium + 5.000 emas. Satu musim keistimewaan dengan emas berlimpah.' },
  { id: 'toko-07', cat: 'toko', title: 'Paket Ultimate: Rp100.000', body: 'Paket Ultimate Rp100.000: +12 bulan Premium + 20.000 emas. Setahun penuh di puncak.' },
  { id: 'toko-08', cat: 'toko', title: 'Pembelian dipenuhi manual oleh admin', body: 'Setelah bayar, kirim bukti transfer via WhatsApp ke admin (sertakan nama + ID pemain + paket yang dibeli). Admin langsung memasukkan yang kamu beli ke game (grant jenis PEMBELIAN). Tanpa bukti, pembelian tidak bisa diproses.' },
  { id: 'toko-09', cat: 'toko', title: 'Iklan video: +30 emas, tanpa batas harian', body: 'Tonton iklan video sampai selesai di halaman Iklan: +30 emas per iklan — TANPA batas harian. Iklan video adalah sumber emas tercepat di awal permainan.', route: '#/ads' },
  { id: 'toko-10', cat: 'toko', title: 'Iklan banner: +15 emas per tampilan', body: 'Banner iklan di halaman Iklan: +15 emas per tampilan, TANPA batas harian. Banner harus terlihat minimal 10 detik sebelum hadiah bisa diklaim (hitung mundur tampil di layar), dengan jeda minimal 30 detik antar klaim.' },
  { id: 'toko-11', cat: 'toko', title: 'Klaim hadiah Premium tanpa menonton', body: 'Pemain bebas iklan (Premium > 7 hari) bisa klaim hadiah iklan TANPA menonton: video +30 emas dan banner +15 emas, masing-masing maksimal 5×/hari dengan jeda 1 jam antar klaim sejenis. Tombol klaim ada di halaman Iklan.' },
  { id: 'toko-12', cat: 'toko', title: 'Iklan hanya tampil di halaman Iklan', body: 'Tag iklan Monetag hanya dimuat saat halaman Iklan (#/ads) dibuka, dan dicabut saat kamu pindah halaman. Di luar #/ads tidak ada iklan apa pun di game.' },
  { id: 'toko-13', cat: 'toko', title: 'Hadiah iklan masuk langsung', body: 'Hadiah iklan (video, banner, maupun klaim Premium) masuk langsung ke saldo emasmu begitu klaim berhasil — tanpa menunggu, tanpa antrean.' },
  { id: 'toko-14', cat: 'toko', title: 'Donasi: dukung Parlementer, berapapun', body: 'Kamu bisa donasi untuk pengembangan Parlementer lewat QRIS di halaman Donasi: scan kode QRIS (merchant GOLD PARLAMENTUM, NMID ID1026623127978) dengan e-wallet atau m-banking apa pun, masukkan nominal berapapun — tanpa batas minimum. Setelah transfer, kirim bukti via WhatsApp admin dengan nama + ID pemainmu. Donasi murni dukungan: tidak memberi emas, Premium, atau item.', route: '#/donasi' },

  // --- KEAMANAN & SKOR KREDIT ---
  // Sumber: src/game.js CREDIT_* (220-250); src/api-password-reset.js.
  { id: 'keamanan-01', cat: 'keamanan', title: 'Skor kredit: mulai 100', body: 'Semua warga mulai dengan skor kredit 100 (maksimal 100). Skor terlihat di profilmu beserta tier dan batasan yang sedang berlaku.' },
  { id: 'keamanan-02', cat: 'keamanan', title: 'Laporan terbukti: −10 skor', body: 'Laporan chat yang terbukti benar menurunkan skor penulis pesan yang dilaporkan 10 poin. Laporan palsu tidak menurunkan skor siapa pun.' },
  { id: 'keamanan-03', cat: 'keamanan', title: 'Skor pulih +1 per hari', body: 'Skor kredit pulih +1 per hari secara malas (dihitung saat datamu dimuat — pola yang sama seperti regen energi). Tidak ada cara instan memulihkan skor selain menunggu.' },
  { id: 'keamanan-04', cat: 'keamanan', title: 'Tier Baik (≥ 80): tanpa batasan', body: 'Skor 80–100 = tier Baik. Semua fitur terbuka: koran, partai, pasar, chat, dan DM.' },
  { id: 'keamanan-05', cat: 'keamanan', title: 'Tier Waspada (60–79): koran terkunci', body: 'Skor 60–79 = tier Waspada. Kamu tidak bisa membuat koran atau menerbitkan artikel sampai skor pulih ke 80.' },
  { id: 'keamanan-06', cat: 'keamanan', title: 'Tier Terbatas (40–59): partai terkunci', body: 'Skor 40–59 = tier Terbatas. Selain koran, kamu juga tidak bisa mendirikan partai atau mencalonkan diri di pemilu.' },
  { id: 'keamanan-07', cat: 'keamanan', title: 'Tier Diawasi (20–39): pasar terkunci', body: 'Skor 20–39 = tier Diawasi. Selain koran dan partai, kamu juga tidak bisa jual-beli di pasar.' },
  { id: 'keamanan-08', cat: 'keamanan', title: 'Tier Kritis (1–19): chat terkunci', body: 'Skor 1–19 = tier Kritis. Selain koran, partai, dan pasar, kamu juga tidak bisa mengirim chat atau DM. Hanya membaca.' },
  { id: 'keamanan-09', cat: 'keamanan', title: 'Skor 0 = banned otomatis (bisa banding)', body: 'Skor kredit 0 = banned otomatis oleh sistem. Kamu bisa mengajukan banding; bila banding diterima (unban), skormu kembali ke 50 — kesempatan kedua.' },
  { id: 'keamanan-10', cat: 'keamanan', title: 'Lupa kata sandi? Reset lewat email', body: 'Kata sandi yang lupa bisa direset lewat email dari halaman login ("Lupa Kata Sandi"). Tautan reset dikirim ke email terdaftar — cek kotak masuk (dan spam) sebelum meminta ulang.' },

  // --- DUNIA & ACARA ---
  // Sumber: src/game.js WORLD_EVENTS (967), worldEventFor (985).
  { id: 'dunia-01', cat: 'dunia', title: '17 wilayah, negara dibentuk pemain', body: 'Dunia mulai TERPECAH: semua wilayah merdeka (tidak bernegara). Negaralah yang dibentuk pemain — wilayah bisa bergabung lewat unifikasi atau direbut lewat perang.' },
  { id: 'dunia-02', cat: 'dunia', title: 'Wilayah tanpa negara: abu-abu + "?"', body: 'Wilayah yang belum bernegara tampil abu-abu kaca dengan tanda "?" dan label "Belum Bernegara" di mana-mana (peta, daftar wilayah, profil). Bendera dan warna negara baru muncul setelah wilayah itu punya negara.' },
  { id: 'dunia-03', cat: 'dunia', title: 'Event dunia: 6 rotasi, 1 per minggu', body: 'Satu event berlaku satu minggu dunia (7 hari), bergilir deterministik dari nomor hari — tanpa acak. Efeknya kecil dan sementara. Event diumumkan lewat notifikasi saat minggu berganti dan tampil di dashboard serta /api/world.' },
  { id: 'dunia-04', cat: 'dunia', title: 'Panen Raya 🌾: upah ADMIN +20%', body: 'Hasil panen melimpah di seluruh wilayah — upah bahan mentah ADMIN naik 20% minggu ini. Minggu terbaik untuk bekerja di lowongan ADMIN.' },
  { id: 'dunia-05', cat: 'dunia', title: 'Festival Rakyat 🎉: XP shift +50%', body: 'Festival rakyat semarak — setiap giliran kerja memberi XP 50% lebih banyak minggu ini. Gabungkan dengan jam ganda 00:00–01:00 WIB untuk XP shift ×3.' },
  { id: 'dunia-06', cat: 'dunia', title: 'Badai Besar ⛈️: perjalanan +5 menit', body: 'Badai besar melanda kepulauan — semua perjalanan lebih lama 5 menit minggu ini. Rencanakan perjalananmu dengan jeda ekstra.' },
  { id: 'dunia-07', cat: 'dunia', title: 'Wabah Melanda 🤒: latihan +2 emas', body: 'Wabah melanda — pelatih menaikkan biaya latihan 2 emas minggu ini. Tunda latihan mahal sampai minggu berganti, atau pakai diskon Sekolah Keliling.' },
  { id: 'dunia-08', cat: 'dunia', title: 'Pasar Bergairah 📈: pajak penghasilan −1 poin', body: 'Pasar sedang bergairah — pajak penghasilan turun 1 poin minggu ini. Minggu terbaik untuk menjual dalam jumlah besar.' },
  { id: 'dunia-09', cat: 'dunia', title: 'Darurat Militer ⚠️: kerusakan perang +10%', body: 'Darurat militer diberlakukan — semua serangan perang 10% lebih kuat minggu ini. Minggu terbaik untuk menyerang di garis depan.' },
  { id: 'dunia-10', cat: 'dunia', title: 'Hari dunia dan pergantian event', body: 'Hari dunia berjalan terus (Day 1, 2, 3, ...). Event berganti tiap 7 hari dunia — panel Event Dunia di dashboard menunjukkan event berjalan, hari ke berapa dari 7, dan event berikutnya.' },

  // --- LAINNYA ---
  // Sumber: public/js/app.js (musik, tutorial, pengumuman);
  // src/api-push.js (OFFLINE_*); src/api-cs.js (CS 5 dtk, 1-1000 karakter);
  // src/game.js (referral — lihat /api/me referral; INACTIVE_AFTER_MS 300).
  { id: 'lainnya-01', cat: 'lainnya', title: 'Musik: MP3-mu + lagu tren TikTok', body: 'Halaman Musik memutar MP3 yang kamu import dari perangkat (tersimpan di IndexedDB perangkatmu — TIDAK diunggah ke server) plus 14 lagu tren TikTok dari admin (preview 30 detik dari iTunes, bukan lagu penuh). Satu pemutar persisten untuk keduanya.', route: '#/music' },
  { id: 'lainnya-02', cat: 'lainnya', title: 'Notifikasi push: dipanggil kembali saat offline', body: 'Bila kamu offline 3 jam, Parlementer mengirim notifikasi push "Parlementer memanggilmu, Bos!" — maksimal 1 kali sehari, dan tidak dikirim bila kamu diam lebih dari 7 hari. Ketuk notifikasi untuk kembali ke dashboard.' },
  { id: 'lainnya-03', cat: 'lainnya', title: 'Kartu izin push saat pertama buka', body: 'Saat pertama buka game, kartu izin notifikasi muncul — ketuk AKTIFKAN bila mau diingatkan. Pilih NANTI: kartu muncul lagi 1 hari kemudian, dan berhenti setelah 3× ditolak. Bila kamu menolak izin browser, kartu tidak pernah ditawari lagi.' },
  { id: 'lainnya-04', cat: 'lainnya', title: 'Customer Service (CS)', body: 'Tombol CS mengambang di tepi kanan layar membuka panel chat Customer Service. Pesan 1–1000 karakter, jeda 5 detik antar pesan. Balasan CS masuk sebagai notifikasi "Balasan Customer Service". TIDAK ada bot auto-reply — yang menjawab adalah agen CS manusia (dan admin).', route: '#/help' },
  { id: 'lainnya-05', cat: 'lainnya', title: 'Daftar yang Akan Dibenarkan (#/perbaikan)', body: 'Halaman #/perbaikan menampilkan apa yang sedang dibenarkan dan apa yang akan ditambahkan — tiap item punya nomor antrean (#N), versi target, dan jenis Bug/Fitur. Bug baru dari laporan CS yang terkonfirmasi otomatis masuk daftar ini.', route: '#/perbaikan' },
  { id: 'lainnya-06', cat: 'lainnya', title: 'Pengumuman update ("Apa yang Baru")', body: 'Tiap update game diumumkan lewat modal "Apa yang Baru" — muncul sekali per sesi login bila ada pengumuman yang belum dibaca. Arsip lengkapnya ada di Buku Panduan ini (bagian Riwayat Update) — Update #1 = pengumuman pertama.' },
  { id: 'lainnya-07', cat: 'lainnya', title: 'Referral: ajak teman, dapat emas', body: 'Bagikan kode referralmu. Saat pendaftar mencapai Level 3, kamu mendapat +200 emas + 2 hari Premium, dan pendaftar mendapat +100 emas + 1 hari Premium. Maksimal 5 bonus referral terbayar per hari.' },
  { id: 'lainnya-08', cat: 'lainnya', title: 'Bagikan link: +10 emas per klik', body: 'Tiap klik unik ke link bagikan pribadimu memberi +10 emas, maksimal 200 emas per hari (20 klik). Link bagikan ada di halaman Bagikan.', route: '#/share' },
  { id: 'lainnya-09', cat: 'lainnya', title: 'Ingat login: tetap masuk setelah logout', body: 'Setelah logout, form login tetap mengingat email + kata sandi terakhir di perangkat ini — satu ketukan untuk masuk lagi. Data tersimpan lokal di perangkatmu (bukan di server).' },
  { id: 'lainnya-10', cat: 'lainnya', title: 'Warga tidak aktif (≥ 7 hari)', body: 'Warga yang terakhir terlihat ≥ 7 hari (atau belum pernah tercatat) masuk daftar tidak aktif di Statistik. Tetap main walau sebentar supaya namamu tidak masuk daftar itu.' },
  { id: 'lainnya-11', cat: 'lainnya', title: 'Butuh bantuan? Tiga jalur', body: 'Buku Panduan ini (cara main), halaman Bantuan (FAQ + kontak), dan Customer Service (tombol mengambang — untuk bug dan masalah akun). Bug yang terkonfirmasi masuk Daftar yang Akan Dibenarkan supaya kamu bisa memantau perbaikannya.' },
];
