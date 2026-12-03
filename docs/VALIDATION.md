# Validasi — Urutan Bertingkat & Kapan Full Regression Wajib

> Berlaku untuk repo `Runcandel11/parlementer`, branch `master` (saat dokumen ini
> ditulis: v7.0.80, skema 69, 128 file `test/*-dom.js`, 117 file test memakai
> `EXPECTED_VERSION`). Dokumen proses, bukan kode game.
> Aturan emas dokumen ini (juga di `docs/HOTFIX.md`): **jangan pernah menulis
> atau mengklaim sesuatu PASS sebelum pemeriksaan terkait benar-benar selesai
> dan hijau.**

## 0. Definisi "selesai"

Suatu perubahan baru boleh disebut **selesai** bila **ketiga** syarat ini
terpenuhi:

1. **Tes yang disyaratkan di bawah ini hijau penuh (0 gagal)** — dijalankan
   lokal oleh agen yang mengerjakan, bukan "katanya hijau".
2. **CI PR hijau (9/9 job)** — `gh pr checks --watch` sampai selesai.
3. **Verifikasi live** (untuk yang sudah merge): `/api/health` versi baru +
   perilaku yang diubah teruji di live — lihat `docs/HOTFIX.md` §4.

Bila salah satu belum terjadi, statusnya adalah **"belum selesai"** — tulis
begitu di laporan, beserta tes mana yang belum jalan dan kenapa. Tes yang
**dijadwalkan** bukan tes yang **lolos**. Tes yang **mulai jalan** bukan tes
yang **selesai**. Dilarang menulis "PASS", "hijau", "lolos", atau "selesai"
untuk pemeriksaan yang masih antre, masih jalan, atau belum dijalankan.

## 1. Urutan validasi bertingkat

Jangan langsung lari ke full suite. Kerjakan dari yang paling dekat dengan
perubahan, meluas hanya bila perlu:

### Tingkat 1 — Tes terkait (wajib selalu)

Suite yang memetakan langsung ke area yang diubah (tabel §3). Jalankan dulu,
perbaiki sampai hijau penuh. Bila tingkat 1 merah, **berhenti di sini** —
jangan buang 10 menit full suite untuk bug yang sudah ketahuan di tingkat 1.

```bash
flock /tmp/parl-test.lock node test/<nama>-dom.js
```

### Tingkat 2 — Integration (wajib bila menyentuh server/API/DB)

- `npm test` (`node test/e2e.js`) — end-to-end lintas area, SQLite, port 3456.
- `npm run test:pg` (`node test/pg-test.js`) — pg-mem, bila menyentuh DB /
  migrasi / ekonomi / apa pun yang memakai `src/db.js`.
- `npm run test:health` — bila menyentuh endpoint / boot server.

Tingkat 2 wajib bila perubahan menyentuh `src/` apa pun di luar murni
tampilan statis. Perubahan murni CSS/teks statis cukup tingkat 1 + `npm run
build` (lihat §4).

### Tingkat 3 — Full regression (hanya bila memenuhi §2)

Semua suite: pg + e2e + seluruh `test/*-dom.js` + xp-rollback + ssl +
health + no-ads. Durasi lokal ~9–10 menit. Perintahnya di §4.

**Catatan penting:** `npm run test:all` **bukan** full suite — script itu
hanya menjalankan pg + e2e + modal + chat-dom (lihat `package.json`).
Jangan pernah menulis "full suite hijau" bila yang dijalankan hanya
`npm run test:all`.

## 2. Kapan full regression WAJIB vs kapan selektif cukup

### 2.1 Full regression WAJIB bila SALAH SATU terpenuhi

| # | Kondisi | Alasan |
|---|---|---|
| 1 | Menyentuh **modul bersama**: `src/game.js`, `src/db.js`, `src/api-core.js`, `src/app.js`, `src/util.js`, `src/tick.js`, `src/rate-limit.js` | Dipakai hampir semua jalur; historis sering memecahkan suite lain |
| 2 | **Migrasi skema** (`SCHEMA_VERSION` naik) atau perubahan apa pun di fungsi `migrate*` di `src/db.js` | Skema dipakai semua suite; bump skema memaksa sapu `EXPECTED_VERSION`/asersi skema di banyak file |
| 3 | Menyentuh **auth** (registrasi/login/reset password/session/JWT) atau **ekonomi** (pasar/bank/transfer/deposito/saham/emas/mata uang) | Uang dan akses pemain; regresi di sini = kerugian pemain |
| 4 | Perubahan **>10 file** (di luar sapuan mekanis `EXPECTED_VERSION`) | Luas perubahan = luas risiko |
| 5 | Perubahan menyentuh **>3 area** berbeda (menurut tabel §3) | Efek lintas area tidak ketahuan dari satu suite |
| 6 | **Tes terkait sempat merah** lalu diperbaiki | Perbaikan atas kegagalan bisa menggeser perilaku lain; butuh jaring penuh |
| 7 | Menyentuh **`public/js/app.js`** (bundle frontend bersama) | Semua suite DOM memuatnya |
| 8 | Hotfix yang menyentuh salah satu dari #1–#3 | Hotfix tidak memangkas validasi — lihat `docs/HOTFIX.md` §3.3 |

### 2.2 Validasi SELEKTIF cukup bila SEMUA terpenuhi

- Perubahan di **satu area** (satu baris tabel §3).
- Tidak menyentuh satu pun kondisi §2.1.
- **Tes terkait (tingkat 1) hijau penuh**, dan tingkat 2 hijau bila
  dipersyaratkan tabel.
- Suite yang dijalankan = **semua suite pada baris tabel yang cocok** (bukan
  hanya satu file yang "paling mirip") + tingkat 2 bila tabel memintanya.

Bila ragu antara selektif vs full: **pilih full**. Biaya full regression
~10 menit; biaya regresi yang lolos ke live jauh lebih besar.

## 3. Tabel pemetaan: area perubahan → suite yang wajib dijalankan

Cara baca: cari baris yang cocok dengan file yang diubah (`git diff
--name-only`), jalankan **semua** suite di kolom kanan. Skrip
`scripts/select-tests.sh` mencetak daftar ini otomatis dari daftar file
berubah (lihat §5).

"Perlu verifikasi" = pemetaan ditebak dari nama file dan belum dibuktikan
dengan menjalankan suite itu terhadap perubahan di modul tersebut. Bila
menemukan pemetaan yang salah saat bekerja, perbaiki tabel ini di branch yang
sama dan sebutkan di PR.

### 3.1 Backend — modul bersama (full regression)

| File berubah | Suite wajib |
|---|---|
| `src/game.js` (termasuk `VERSION`) | **Full regression** (tingkat 1–3 semua) |
| `src/db.js`, migrasi `migrate*`, `SCHEMA_VERSION` naik | **Full regression**, plus cek khusus: `test/pg-verify.mjs` + `test/pg-concurrency.mjs` di CI (hanya jalan di CI — lihat §4.3); lokal wajib `npm run test:pg`. 28 file test yang mengasersi skema dan wajib hijau: `admin-level-dom`, `anti-ganda-dom`, `bahan-bakar-dom`, `bank-menu-dom`, `bank-pemain-dom`, `bank-v2-dom`, `bursa-schema-recovery-dom`, `deposito-bank-dom`, `discord-button-dom`, `drawer-redesign-dom`, `footer-credit-dom`, `freelance-dom`, `kurangi-blur-dom`, `law-dom`, `pajak-kendaraan-dom`, `produksi-tier-dom`, `smooth-ui-dom`, `tentang-developer-dom`, `transfer-bank-dom`, `uang-daerah-pegangan-dom`, `ui-overhaul-dom`, `xp-rollback`, `pg-test`, `pg-verify.mjs`, `nama-negara-check.mjs`, `migrate-local-currency-check.mjs`, `migrate-party-redistribution-check.mjs`, `e2e` (daftar ini hasil grep `SCHEMA_VERSION` di `test/` pada branch ini — akurat per v7.0.80) |
| `src/api-core.js` | **Full regression** |
| `src/app.js`, `src/util.js`, `src/rate-limit.js` | **Full regression** |
| `src/tick.js` | **Full regression** (tick memengaruhi semua angka harian) |

### 3.2 Backend — per area

| File berubah | Suite wajib |
|---|---|
| `src/api-bank.js`, `src/banks.js`, `src/api-transfer.js`, `src/api-deposit.js` | `bank-menu-dom`, `bank-pemain-dom`, `bank-v2-dom`, `transfer-bank-dom`, `deposito-bank-dom`, `credit-dom` (perlu verifikasi), `e2e`, `test:pg` |
| `src/api-shares.js` | `saham-publik-dom`, `ipo-ambig-dom`, `ipo-buy-repro-dom`, `bursa-schema-recovery-dom`, `e2e`, `test:pg` |
| `src/api-civic.js` | `party-dom`, `party-branch-dom`, `party-chat-dom`, `parliament-bootstrap-dom`, `parliament-hemicycle-dom`, `pemilu-overlay-dom`, `pemilu-wajib-dom`, `mp-elections-dom`, `empty-election-dom`, `vote-ip-dom`, `voting-motions-dom`, `e2e` |
| `src/api-law.js` | `law-dom`, `transfer-bank-dom`, `deposito-bank-dom`, `e2e` |
| `src/api-admin.js`, `src/api-mod.js`, `src/api-appeals.js` | `admin-overview-dom`, `admin-level-dom`, `admin-leaderboard-dom`, `mod-ambassador-dom`, `e2e` |
| `src/api-antiganda.js` | `anti-ganda-dom`, `bot-defense-dom` (perlu verifikasi), `e2e`, `test:pg` |
| `src/api-cs.js` | `cs-dom`, `cs-panel-scroll-dom`, `fix-queue-dom` (perlu verifikasi), `e2e` |
| `src/api-password-reset.js`, `src/bcrypt-pool.js`, `src/bcrypt-worker.js` | `password-reset-dom`, `remember-login-dom`, `newplayer-boot-dom`, `e2e` |
| `src/api-social.js`, `src/chat-leaderboard.js`, `src/chat-missions.js` | `chat-dom`, `chat-anim-dom`, `chat-leaderboard-dom`, `friends-dom`, `party-chat-dom`, `e2e` |
| `src/api-push.js` | `push-notif-dom`, `e2e` |
| `src/api-issues.js` | `issues-dom`, `e2e` |
| `src/api-military.js` | `stage6-dom`, `stage7-dom` (perlu verifikasi), `e2e` |
| `src/freelance.js` | `freelance-dom`, `bahan-bakar-dom` (perlu verifikasi), `e2e` |
| `src/auto-work.js` | `e2e`, `test:pg` (perlu verifikasi — tidak ada suite DOM khusus auto-work) |

### 3.3 Frontend

| File berubah | Suite wajib |
|---|---|
| `public/js/app.js` | `npm run build` + **full regression** (lihat §2.1 #7) |
| `public/js/bank-menu.js`, `public/js/bank-transfer.js` | `bank-menu-dom`, `bank-pemain-dom`, `bank-v2-dom`, `transfer-bank-dom`, `npm run build` |
| `public/js/image-tools.js` | `image-tools-dom`, `photo-upload-dom`, `npm run build` |
| `public/js/i18n.js` | `i18n-dom`, `guide-massive-dom`, `npm run build` |
| `public/js/inventory-ui.js` | `inventory-dom`, `npm run build` |
| `public/js/admin-level.js`, `public/js/admin-bulk-ban.js` | `admin-level-dom`, `admin-overview-dom`, `npm run build` |
| `public/js/shares-ui.js` | `saham-publik-dom`, `ipo-buy-repro-dom`, `npm run build` |
| `public/js/device-id.js`, `public/js/anti-ganda.js` | `anti-ganda-dom`, `bot-defense-dom`, `npm run build` |
| `public/js/about-developer.js` | `tentang-developer-dom`, `seo-dom`, `npm run build` |
| `public/js/guide-data.js` | `guide-massive-dom`, `tutorial-dom`, `kronik-panduan-dom`, `npm run build` |
| `public/js/<lainnya>.js` | Suite DOM bernama sama + `npm run build` bila file itu masuk daftar build di `package.json` (cek: `app`, `image-tools`, `i18n`, `guide-data`, `inventory-ui`, `admin-level`, `admin-bulk-ban`, `shares-ui`, `bank-menu`, `bank-transfer`, `device-id`, `anti-ganda`, `about-developer`, `style.css`) |
| `public/index.html`, `public/css/style.css` | `npm run build` + suite UI: `drawer-redesign-dom`, `bottom-nav-dom`, `topbar-dom`, `ui-overhaul-dom`, `landing-glass-dom`, `footer-credit-dom`, `skeleton-dom`, `text-contrast-dom`, `kurangi-blur-dom`, `smooth-ui-dom`, `ui-fluid-dom`, `ui-batch2-dom`, `ui-icons-dom`, `motion-dom`, `e2e` (daftar UI ini dari nama file — perlu verifikasi bila perubahan hanya menyentuh satu komponen) |
| File statis lain (`public/` gambar/dokumen) | Suite DOM area terkait saja (tingkat 1); `e2e` bila memengaruhi halaman utama |

### 3.4 Tes, dokumen, konfigurasi

| File berubah | Suite wajib |
|---|---|
| Hanya `test/<nama>-dom.js` (atau `.mjs`) | Suite itu sendiri + `e2e` bila mengubah asersi perilaku bersama (mis. `EXPECTED_VERSION`, total panduan) |
| Hanya `docs/`, `README.md` | Tidak ada suite lokal wajib. Catatan: CI tetap jalan di setiap push (termasuk push berisi docs saja) — itu biaya yang sudah berlaku, bukan alasan skip validasi |
| `.github/workflows/test.yml` | Tidak bisa diuji lokal; validasi = PR + pantau run CI-nya sampai hijau |
| `package.json` (dependensi/script) | `npm run build` bila script build berubah; full regression bila dependensi runtime berubah |
| `scripts/loadtest.mjs`, `scripts/recovery-test.mjs` | Bukan bagian full suite; jalankan script yang diubah secara manual (`npm run test:load` / `npm run test:recovery`) |
| `scripts/select-tests.sh` | Jalankan skripnya terhadap beberapa contoh diff (lihat §5) |

### 3.5 Suite non-DOM (selalu ingat)

| Suite | Perintah | Keterangan |
|---|---|---|
| e2e | `npm test` | `test/e2e.js`, SQLite, port 3456 |
| pg (pg-mem) | `npm run test:pg` | `test/pg-test.js`, tanpa Postgres sungguhan |
| pg-verify | `npm run test:pg-verify` | `test/pg-verify.mjs`, **hanya CI** (butuh Postgres asli) |
| pg-concurrency | `npm run test:conc` | `test/pg-concurrency.mjs`, **hanya CI** |
| xp-rollback | `npm run test:xp-rollback` | `test/xp-rollback.js`, pg-mem |
| ssl-warning | `npm run test:ssl` | `test/ssl-warning.mjs`, URL dummy |
| health | `npm run test:health` | `test/health.js`, `GET /api/health` |
| no-ads | `npm run test:no-ads` | `test/no-ads-in-test-mode.js` |
| compression | `npm run test:compression` | `test/compression.js` |

## 4. Cara menjalankan

### 4.1 Satu suite

```bash
flock /tmp/parl-test.lock node test/<nama>-dom.js
# contoh: flock /tmp/parl-test.lock node test/market-dom.js
```

Atau pakai npm script bila ada (`npm run test:market-dom`, dst. — lihat
`package.json`; tidak semua suite punya script, tapi semua bisa dijalankan
langsung dengan `node test/<file>`).

### 4.2 Lock vs lane (wajib dibaca sebelum menjalankan apa pun)

- Tes memakai resource tetap yang sama (port + file SQLite + DB Postgres),
  jadi **tanpa lane, bungkus dengan `flock /tmp/parl-test.lock`**.
- Alternatif: `TEST_LANE=N` (0–99, unik per agen) — tiap lane memakai port
  (+N×100), path SQLite (`-laneN`), dan database Postgres
  (`parlementer_test_laneN`) yang berbeda. Detail lengkap:
  `test/test-env.js` dan `docs/ARSITEKTUR.md` §9.
- **Jangan pernah** kill proses tes agen lain dan jangan hapus lock secara
  paksa.
- Dua run dengan `TEST_LANE` yang sama tanpa flock tetap bertabrakan.
- `pg-verify`/`pg-concurrency` di lane N butuh database lane itu sudah
  dibuat dulu di Postgres lokal (superuser, sekali saja):
  `CREATE DATABASE parlementer_test_laneN OWNER parlementer_test;`

### 4.3 Full regression lokal

```bash
flock /tmp/parl-test.lock bash -c '
  npm run test:pg && npm test &&
  for f in test/*-dom.js; do node "$f" || exit 1; done &&
  npm run test:xp-rollback && npm run test:ssl && npm run test:health && npm run test:no-ads'
```

Durasi ~9–10 menit (baseline proof v5.7.9: 2756 cek, 9 mnt 43 dtk di lane 0).
`pg-verify` + `pg-concurrency` **tidak** termasuk — keduanya butuh Postgres
asli yang tidak ada di VM ini, jadi hanya jalan di job Postgres CI. Itu
bukan alasan mengklaim "full suite hijau" tanpa menyebut pengecualian ini di
laporan: tulis "full suite lokal hijau kecuali pg-verify/pg-concurrency
(butuh Postgres asli, dicover CI)".

### 4.4 CI — apa yang jalan di setiap push/PR

Satu workflow `.github/workflows/test.yml`, 9 job/run, total ~5,5 menit:
`e2e`, `pg` (pg-test + pg-verify + pg-concurrency), `dom` 6 shard
(membagi `test/*-dom.js` secara round-robin — 128 file pada branch ini;
komentar "88 suite" di header workflow sudah basi sejak Nov 2026),
`misc` (build-minified + xp-rollback + ssl + health + no-ads).
Semua push + PR menjalankan **semua** job — tidak ada pemangkasan CI per
area (itu pekerjaan area lain, bukan dokumen ini).

## 5. Skrip selektif — `scripts/select-tests.sh`

Skrip kecil yang memetakan file berubah ke suite dari tabel §3:

```bash
# Dari daftar file (argumen atau stdin — cocok dengan git diff):
git diff --name-only origin/master...HEAD | bash scripts/select-tests.sh
bash scripts/select-tests.sh src/api-bank.js public/js/bank-menu.js
```

Skrip **mencetak** daftar suite (satu per baris, tanpa duplikat) dan tidak
menjalankan apa pun. Bila ada file yang memetakan ke full regression, skrip
mencetak `FULL-REGRESSION` sebagai baris pertama. Keputusan akhir tetap di
tangan agen — skrip ini alat bantu, bukan pengganti tabel §3. Bila skrip dan
tabel berbeda, **tabel yang menang**.

## 6. Riwayat & referensi

- `docs/HOTFIX.md` — proses hotfix (definisi, rollback, verifikasi live).
- `docs/ARSITEKTUR.md` §9 — tes paralel per lane (proof v5.7.9: 3× full suite
  hijau, 2756/2756).
- `.github/workflows/test.yml` — definisi 9 job CI.
- `test/test-env.js` — helper `TEST_LANE` / port / DB.
- Pelajaran yang melatarbelakangi dokumen ini: migrasi deposit/transfer
  v7.0.32–v7.0.33 lolos semua tes lokal (SQLite) lalu 500 di live Postgres
  karena `pg-test`/`pg-verify` tidak punya satu pun tes deposit/transfer —
  lihat `docs/ARSITEKTUR.md` § "Pelajaran" v7.0.32–v7.0.36. Tes yang tidak
  ada tidak bisa hijau.
