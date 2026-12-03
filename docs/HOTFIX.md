# Hotfix — Panduan Perbaikan Darurat Parlementer

> Berlaku untuk repo `Runcandel11/parlementer`, branch `master` (saat dokumen ini
> ditulis: v7.0.80, skema 69). Dokumen proses, bukan kode game.
> Aturan emas dokumen ini (juga di `docs/VALIDATION.md`): **jangan pernah menulis
> atau mengklaim sesuatu PASS sebelum pemeriksaan terkait benar-benar selesai
> dan hijau.** "Selesai" = tes yang disyaratkan hijau + CI PR hijau + verifikasi
> live (lihat §5).

## 1. Apa itu hotfix

Hotfix = perbaikan **bug live** yang tidak bisa menunggu antrean rilis biasa,
dengan perubahan **sekecil mungkin**:

- Hanya file yang terkait langsung dengan bug. Satu bug, satu perbaikan.
- **Dilarang** menyentuh modul yang tidak terkait, "sekalian" merapikan kode,
  menambah fitur, atau mengubah perilaku lain — apa pun alasannya.
- Bila saat memperbaiki ketemu bug lain: catat di Daftar Perbaikan, jangan ikut
  diperbaiki di branch yang sama.

**Contoh yang layak jadi hotfix:** pemain tidak bisa deposit/transfer (500 di
live), server 502 setelah deploy, login terkunci, saldo/emas pemain rusak,
eksploitasi ekonomi yang sedang berjalan.

**Yang BUKAN hotfix:** perbaikan visual kecil, teks, keseimbangan angka
(balancing), fitur baru, refactor. Itu rilis biasa — antre normal.

## 2. Kapan boleh loncat antrean — dan siapa yang memutuskan

- Hotfix **boleh loncat antrean** (melewati fitur dan bug non-darurat) hanya bila
  memenuhi §1 dan disetujui **pemilik (bos)**. Koordinator antrean mengeksekusi
  keputusan itu; agen merge tidak memutuskan sendiri.
- Aturan bos yang tetap berlaku: **bug selalu di atas fitur**. Hotfix adalah bug
  yang naik satu tingkat lagi: dikerjakan sekarang juga, antrean lain menunggu.
- Bila ragu apakah sesuatu layak hotfix: tanya bos dulu. Menunda 5 menit untuk
  kepastian lebih murah daripada merge darurat yang salah.

## 3. Langkah-langkah

Semua langkah di bawah berurutan. Jangan lompat langkah 4–6 ("nanti saja di CI")
— CI adalah jaring pengaman terakhir, bukan pengganti tes lokal.

### 3.1 Branch dari master terbaru

```bash
git fetch origin
git checkout -b hotfix/<nama-bug-singkat> origin/master
git log --oneline -1   # catat commit master yang dipakai
```

### 3.2 Reproduksi dulu (bila memungkinkan)

- Pahami dulu akar masalah sebelum menulis perbaikan. Bila bug bisa direproduksi
  lokal (lewat tes atau manual), reproduksi dulu — perbaikan tanpa reproduksi
  rawan memperbaiki hal yang salah.
- Bila ada tes yang gagal karena bug ini, itu reproduksinya. Bila belum ada tes,
  tambahkan tes repro kecil di suite yang relevan bila waktunya memungkinkan;
  bila tidak sempat, catat di PR kenapa tidak ada tes repro.

### 3.3 Perbaiki — minimal

- Ubah sesedikit mungkin. Jangan ganti struktur, jangan pindah fungsi, jangan
  ubah nama.
- Bila perbaikan menyentuh `src/game.js`, `src/db.js`, `src/api-core.js`,
  migrasi skema, auth, atau ekonomi — itu modul bersama berisiko tinggi:
  **full regression wajib** (lihat `docs/VALIDATION.md` §2). Hotfix tetap
  hotfix, tapi validasinya tidak boleh dipangkas.
- Bila menyentuh `public/js/app.js`, `public/js/i18n.js`,
  `public/js/guide-data.js`, `public/js/image-tools.js`,
  `public/js/inventory-ui.js`, `public/js/admin-level.js`,
  `public/js/admin-bulk-ban.js`, `public/js/shares-ui.js`,
  `public/js/bank-menu.js`, `public/js/bank-transfer.js`,
  `public/js/device-id.js`, `public/js/anti-ganda.js`,
  `public/js/about-developer.js`, atau `public/css/style.css`:
  jalankan `npm run build` dan commit hasil minified-nya — job `misc` CI
  memeriksa file `.min` segar dari sumber dan akan merah bila ketinggalan.

### 3.4 Tes terkait

Jalankan suite yang memetakan ke area yang diubah (tabel lengkap di
`docs/VALIDATION.md` §3; skrip `scripts/select-tests.sh` bisa mencetak
daftarnya dari `git diff --name-only`). Contoh:

```bash
# Satu suite, di bawah lock (atau pakai TEST_LANE unik — lihat §3.4.1)
flock /tmp/parl-test.lock node test/transfer-bank-dom.js
npm run test:pg        # bila menyentuh DB / migrasi / ekonomi
```

Semua suite terkait harus **hijau penuh (0 gagal)** sebelum lanjut. Satu cek
merah = berhenti, perbaiki, ulangi dari suite itu.

#### 3.4.1 Aturan lock / lane saat menjalankan tes lokal

- Tes memakai resource tetap yang sama (port + file SQLite + DB Postgres),
  jadi **tanpa lane, bungkus dengan `flock /tmp/parl-test.lock`**.
- Alternatif: `TEST_LANE=N` (0–99, unik per agen) — lihat
  `test/test-env.js` dan `docs/ARSITEKTUR.md` §9. Dua run dengan lane yang
  sama tanpa flock tetap bertabrakan.
- **Jangan pernah** kill proses tes agen lain dan jangan hapus lock secara
  paksa. Antre saja.
- Catatan: `test/pg-verify.mjs` + `test/pg-concurrency.mjs` butuh Postgres
  asli — Postgres lokal di VM tidak ada, jadi keduanya **hanya jalan di CI**.
  Lokal cukup `npm run test:pg` (pg-mem). Bila perbaikan menyentuh SQL yang
  hanya jalan di Postgres sungguhan, tulis itu di PR dan biarkan job Postgres
  CI yang memutuskannya — jangan klaim jalur itu sudah teruji lokal.

### 3.5 Regression yang relevan

- Jalankan `npm test` (`node test/e2e.js`) bila perubahan menyentuh API/server
  — e2e adalah jaring pengaman lintas area.
- Full regression penuh (semua suite DOM + e2e + pg) **wajib** bila memenuhi
  kriteria di `docs/VALIDATION.md` §2. Bila tidak memenuhi, regression
  selektif sesuai tabel di sana sudah cukup — tapi keputusan itu harus bisa
  dijelaskan dari tabel, bukan dari perasaan.
- Perintah full suite lokal (tidak ada satu npm script yang menjalankan
  semuanya — `npm run test:all` hanya menjalankan pg + e2e + modal + chat-dom,
  **bukan** full suite):

```bash
flock /tmp/parl-test.lock bash -c '
  npm run test:pg && npm test &&
  for f in test/*-dom.js; do node "$f" || exit 1; done &&
  npm run test:xp-rollback && npm run test:ssl && npm run test:health && npm run test:no-ads'
```

  Durasi ~9–10 menit. Atau pakai `TEST_LANE=N` unik tanpa flock (lihat §3.4.1).

### 3.6 Renumber versi (sesaat sebelum merge)

Sama seperti rilis biasa: `VERSION` di `src/game.js` (saat ini `'7.0.80'`,
baris 98) naik ke master+1 (hotfix = +0.0.1, preseden: hotfix revert v5.7.16
menjadi v5.7.17), lalu sapu `EXPECTED_VERSION` di **semua** file
`test/` (saat ini 117 file) ke nilai yang sama. Bila perbaikan menaikkan
skema, `SCHEMA_VERSION` di `src/db.js` (saat ini 69) naik +1 dan sapu asersi
skema di tes yang menyebutkannya (daftar file: `docs/VALIDATION.md` §3).

> Renumber dilakukan sesaat sebelum merge, bukan di awal — supaya tidak
> bentrok dengan merge lain yang mendarat duluan. Bila master bergerak sebelum
> PR ini di-merge, renumber ulang ke master+1 yang baru.

### 3.7 PR → CI hijau → merge

```bash
git push -u origin hotfix/<nama-bug-singkat>
gh pr create --title "Hotfix: <bug>" --body "<apa yang rusak, akar masalah, apa yang diubah, tes yang dijalankan + hasilnya>"
gh pr checks --watch   # TUNGGU sampai 9 job hijau (e2e, pg, dom 6 shard, misc)
gh pr merge --merge    # merge commit, sesuai histori repo
```

- **Jangan merge sebelum CI hijau.** Master tidak terproteksi dan tidak ada
  required checks — tidak ada yang menghalangi merge merah kecuali disiplin
  kita. `gh pr merge --auto` hanya dipakai setelah `gh pr checks` hijau.
- Jangan push ke master langsung dan jangan tambah branch protection (lane
  lain push langsung ke master).

## 4. Verifikasi live (wajib, setelah merge)

Merge bukan garis finis. VPS menarik master otomatis (lihat §5), jadi:

1. Tunggu ±3–5 menit (interval auto-pull), lalu cek versi live:

```bash
curl -s https://parlementer.my.id/api/health
# harus: {"ok":true,"version":"<versi hotfix>","uptimeSeconds":...,"db":"ok"}
```

2. Uji perilaku yang diperbaiki di live (sesuai bugnya — mis. deposit/transfer
   berhasil, halaman yang tadinya 502 kini 200). Jangan cuma cek `/api/health`.
3. Bila setelah ±10 menit versi live belum berubah atau perilaku belum
   membaik: **jangan diam** — laporkan ke koordinator/parent. Kemungkinan:
   auto-pull macet, deploy gagal, atau perbaikan tidak menyentuh akar masalah.
4. Baru setelah langkah 1–2 hijau, hotfix boleh disebut **selesai**.

## 5. Rollback

Mekanisme ini **terkonfirmasi dari dokumen repo** (`docs/ARSITEKTUR.md` §
"Deploy LIVE" dan header `.github/workflows/test.yml`): VPS Ubuntu
(parlementer.my.id) menarik `master` otomatis lewat cron tiap 3 menit
(`git pull --ff-only` → `npm install` bila `package.json` berubah →
`systemctl restart` service `parlementer`). Deploy hanya lewat push ke master;
tidak ada deploy manual dari VM agen. Konsekuensi: **rollback = commit baru
di master yang membatalkan perubahan** — tidak ada tombol "kembalikan" di VPS.

### 5.1 Perintah rollback (revert merge commit)

Merge memakai merge commit, jadi revert butuh `-m 1` (induk pertama = master
sebelum merge):

```bash
git fetch origin
git checkout master
git pull --ff-only origin master
git log --oneline -5          # temukan hash merge commit hotfix, mis. <MERGE_SHA>
git revert -m 1 <MERGE_SHA>   # buat commit revert; selesaikan konflik bila ada
# Bila hotfix menaikkan VERSION, revert mengembalikan VERSION lama —
# itu benar, JANGAN bump lagi di commit revert.
git push origin master        # <-- ini yang memicu auto-pull di VPS
```

Lalu verifikasi seperti §4: dalam ±3–5 menit `/api/health` harus kembali ke
versi sebelum hotfix, dan perilaku yang dirusak hotfix harus hilang.

### 5.2 Kapan rollback, kapan forward-fix

| Situasi | Aksi |
|---|---|
| Hotfix merusak live lebih parah dari bug aslinya (500 massal, 502, data pemain rusak, login mati) | **Rollback dulu** (revert di master), perbaiki dengan tenang di branch. |
| Hotfix tidak memperbaiki bug tapi juga tidak merusak apa pun | **Forward-fix** di branch baru (jangan revert — tidak ada yang perlu dikembalikan). |
| Hotfix sebagian benar, ada efek samping kecil yang jelas penyebabnya | **Forward-fix** bila perbaikannya kecil dan bisa diuji cepat; bila ragu, rollback dulu. |
| Hotfix menyertakan **migrasi skema** | Hati-hati: revert kode **tidak** membatalkan migrasi yang sudah jalan di DB live (migrasi satu arah, `SCHEMA_VERSION` tidak turun). Bila migrasi itu sendiri yang merusak, revert saja tidak cukup — laporkan ke parent/koordinator, jangan bereksperimen di live. |

### 5.3 Yang TIDAK boleh dilakukan saat rollback

- Jangan `git push --force` ke master (merusak riwayat lane lain + auto-pull
  `--ff-only` di VPS akan gagal).
- Jangan edit file langsung di VPS, jangan sentuh database live, `.env`,
  atau secret.
- Jangan rollback diam-diam: beri tahu koordinator + catat di Daftar
  Perbaikan kenapa hotfix di-revert.

## 6. Daftar periksa (checklist) hotfix

- [ ] Bug memenuhi definisi §1 dan disetujui bos untuk loncat antrean.
- [ ] Branch dari `origin/master` terbaru.
- [ ] Perbaikan minimal; modul tak terkait tidak disentuh.
- [ ] Tes terkait hijau lokal (§3.4), regression relevan hijau (§3.5).
- [ ] `npm run build` dijalankan bila menyentuh file yang di-minify (§3.3).
- [ ] Renumber ke master+1 sesaat sebelum merge (§3.6).
- [ ] PR dibuat; `gh pr checks --watch` 9/9 hijau; merge `--merge`.
- [ ] Verifikasi live: `/api/health` versi baru + perilaku teruji (§4).
- [ ] Bila gagal di live: putuskan rollback vs forward-fix (§5.2), jangan diam.

## 7. Referensi

- `docs/VALIDATION.md` — urutan validasi bertingkat + tabel area → suite.
- `docs/ARSITEKTUR.md` §9 — tes paralel per lane (`TEST_LANE`, lock).
- `.github/workflows/test.yml` — 9 job CI (e2e, pg, dom 6 shard, misc).
- `test/test-env.js` — helper env lane/port/DB tes.
- Preseden hotfix di histori: `4cc483e2` "v5.7.17 — Cabut kunci brute-force
  login (hotfix regresi v5.7.16)" dan `ab2aecb7` (re-bump setelah hotfix).
