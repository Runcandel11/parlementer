#!/usr/bin/env bash
# select-tests.sh — petakan file yang berubah ke suite tes yang relevan.
#
# Pemetaan mengikuti tabel docs/VALIDATION.md §3 (tabel yang menang bila
# berbeda dengan skrip ini). Skrip ini HANYA mencetak daftar — tidak
# menjalankan tes apa pun. Keputusan akhir tetap di tangan agen.
#
# Pemakaian:
#   git diff --name-only origin/master...HEAD | bash scripts/select-tests.sh
#   bash scripts/select-tests.sh src/api-bank.js public/js/bank-menu.js
#   git diff --name-only | bash scripts/select-tests.sh
#
# Keluaran: satu suite per baris (tanpa duplikat), dalam bentuk perintah
# yang bisa dijalankan, mis. `node test/market-dom.js`, `npm test` (e2e),
# `npm run test:pg`. Bila ada file yang memetakan ke full regression,
# baris pertama adalah `FULL-REGRESSION` (jalankan semua suite —
# lihat docs/VALIDATION.md §4.3) dan baris-baris lain tetap dicetak
# sebagai dokumentasi area yang kena. Bila tidak ada file yang butuh
# tes (mis. hanya docs/), skrip mencetak `NO-TESTS-REQUIRED`.
# File yang tidak dikenali dilaporkan ke stderr dan diabaikan.
set -u

declare -A seen=()
out_lines=()
full=0
any=0
unknown=0

emit() { # emit <baris> — simpan sekali saja (dicetak di akhir)
  local line="$1"
  if [[ -z "${seen[$line]:-}" ]]; then
    seen[$line]=1
    out_lines+=("$line")
  fi
}

dom() { # dom <nama-tanpa-ekstensi> — mis. dom market -> node test/market-dom.js
  emit "node test/$1-dom.js"
}

# Kumpulkan daftar file: argumen, atau stdin bila tanpa argumen.
files=()
if [[ $# -gt 0 ]]; then
  files=("$@")
else
  while IFS= read -r line; do
    [[ -n "$line" ]] && files+=("$line")
  done
fi

for f in "${files[@]}"; do
  # File .min.js adalah OUTPUT build — petakan ke file sumbernya
  # (public/js/app.min.js -> public/js/app.js) supaya kena aturan yang benar.
  case "$f" in
    public/js/*.min.js)  f="${f%.min.js}.js" ;;
    public/css/*.min.css) f="${f%.min.css}.css" ;;
  esac
  case "$f" in
    # --- Modul bersama: full regression (VALIDATION.md §2.1 #1-2, #7) ---
    src/game.js|src/db.js|src/api-core.js|src/app.js|src/util.js|src/tick.js|src/rate-limit.js|public/js/app.js)
      full=1; any=1 ;;
    # --- Backend per area (VALIDATION.md §3.2) ---
    src/api-bank.js|src/banks.js|src/api-transfer.js|src/api-deposit.js)
      any=1
      dom bank-menu; dom bank-pemain; dom bank-v2; dom transfer-bank; dom deposito-bank; dom credit
      emit "npm test"; emit "npm run test:pg" ;;
    src/api-shares.js)
      any=1
      dom saham-publik; dom ipo-ambig; dom ipo-buy-repro; dom bursa-schema-recovery
      emit "npm test"; emit "npm run test:pg" ;;
    src/api-civic.js)
      any=1
      dom party; dom party-branch; dom party-chat; dom parliament-bootstrap; dom parliament-hemicycle
      dom pemilu-overlay; dom pemilu-wajib; dom mp-elections; dom empty-election; dom vote-ip; dom voting-motions
      emit "npm test" ;;
    src/api-law.js)
      any=1; dom law; dom transfer-bank; dom deposito-bank; emit "npm test" ;;
    src/api-admin.js|src/api-mod.js|src/api-appeals.js)
      any=1; dom admin-overview; dom admin-level; dom admin-leaderboard; dom mod-ambassador; emit "npm test" ;;
    src/api-antiganda.js)
      any=1; dom anti-ganda; dom bot-defense; emit "npm test"; emit "npm run test:pg" ;;
    src/api-cs.js)
      any=1; dom cs; dom cs-panel-scroll; dom fix-queue; emit "npm test" ;;
    src/api-password-reset.js|src/bcrypt-pool.js|src/bcrypt-worker.js)
      any=1; dom password-reset; dom remember-login; dom newplayer-boot; emit "npm test" ;;
    src/api-social.js|src/chat-leaderboard.js|src/chat-missions.js)
      any=1; dom chat; dom chat-anim; dom chat-leaderboard; dom friends; dom party-chat; emit "npm test" ;;
    src/api-push.js)
      any=1; dom push-notif; emit "npm test" ;;
    src/api-issues.js)
      any=1; dom issues; emit "npm test" ;;
    src/api-military.js)
      any=1; dom stage6; dom stage7; emit "npm test" ;;
    src/freelance.js)
      any=1; dom freelance; dom bahan-bakar; emit "npm test" ;;
    src/auto-work.js)
      any=1; emit "npm test"; emit "npm run test:pg" ;;
    # --- Frontend (VALIDATION.md §3.3) ---
    public/js/bank-menu.js|public/js/bank-transfer.js)
      any=1; dom bank-menu; dom bank-pemain; dom bank-v2; dom transfer-bank; emit "npm run build" ;;
    public/js/image-tools.js)
      any=1; dom image-tools; dom photo-upload; emit "npm run build" ;;
    public/js/i18n.js)
      any=1; dom i18n; dom guide-massive; emit "npm run build" ;;
    public/js/inventory-ui.js)
      any=1; dom inventory; emit "npm run build" ;;
    public/js/admin-level.js|public/js/admin-bulk-ban.js)
      any=1; dom admin-level; dom admin-overview; emit "npm run build" ;;
    public/js/shares-ui.js)
      any=1; dom saham-publik; dom ipo-buy-repro; emit "npm run build" ;;
    public/js/device-id.js|public/js/anti-ganda.js)
      any=1; dom anti-ganda; dom bot-defense; emit "npm run build" ;;
    public/js/about-developer.js)
      any=1; dom tentang-developer; dom seo; emit "npm run build" ;;
    public/js/guide-data.js)
      any=1; dom guide-massive; dom tutorial; dom kronik-panduan; emit "npm run build" ;;
    public/js/*.js)
      # Modul JS frontend lain: suite bernama sama (bila ada) + build.
      any=1
      base="$(basename "$f" .js)"
      if [[ -f "test/${base}-dom.js" ]]; then dom "$base"; else
        echo "select-tests: $f tidak punya suite test/${base}-dom.js — jalankan suite area terdekat (lihat docs/VALIDATION.md §3.3)" >&2
      fi
      emit "npm run build" ;;
    public/index.html|public/css/style.css)
      any=1
      for s in drawer-redesign bottom-nav topbar ui-overhaul landing-glass footer-credit skeleton text-contrast kurangi-blur smooth-ui ui-fluid ui-batch2 ui-icons motion; do dom "$s"; done
      emit "npm run build"; emit "npm test" ;;
    public/*)
      any=1
      echo "select-tests: $f aset statis — jalankan suite DOM area terkait (lihat docs/VALIDATION.md §3.3)" >&2 ;;
    # --- Tes yang diubah: jalankan suite itu sendiri ---
    test/*-dom.js)
      any=1; emit "node $f" ;;
    test/e2e.js)
      any=1; emit "npm test" ;;
    test/pg-test.js)
      any=1; emit "npm run test:pg" ;;
    test/pg-verify.mjs|test/pg-concurrency.mjs)
      any=1
      echo "select-tests: $f hanya jalan di CI (butuh Postgres asli) — pantau job pg di CI" >&2
      emit "npm run test:pg" ;;
    test/*.js|test/*.mjs)
      any=1; emit "node $f" ;;
    # --- Dokumen / konfigurasi: tidak ada suite lokal ---
    docs/*|README.md|*.md)
      : ;; # sengaja kosong: docs tidak butuh tes lokal
    .github/workflows/test.yml)
      echo "select-tests: $f tidak bisa diuji lokal — pantau run CI PR ini sampai hijau" >&2 ;;
    package.json|package-lock.json)
      any=1; emit "npm run build"; echo "select-tests: $f berubah — bila dependensi runtime berubah, full regression (lihat docs/VALIDATION.md §3.4)" >&2 ;;
    scripts/loadtest.mjs)
      any=1; emit "npm run test:load" ;;
    scripts/recovery-test.mjs)
      any=1; emit "npm run test:recovery" ;;
    scripts/select-tests.sh)
      any=1
      echo "select-tests: skrip ini berubah — uji dengan contoh diff (docs/VALIDATION.md §5)" >&2 ;;
    *)
      unknown=1
      echo "select-tests: $f tidak dikenali — tentukan suite dari docs/VALIDATION.md §3" >&2 ;;
  esac
done

if [[ "$full" -eq 1 ]]; then
  echo "FULL-REGRESSION"
fi
for line in "${out_lines[@]}"; do echo "$line"; done
if [[ "$any" -eq 0 && "$full" -eq 0 && "$unknown" -eq 0 ]]; then
  echo "NO-TESTS-REQUIRED"
fi
