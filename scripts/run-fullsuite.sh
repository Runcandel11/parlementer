#!/usr/bin/env bash
# Parlementer — full suite lokal (cermin 9 job CI sebisa mungkin di VM ini).
#
# Dijalankan DALAM satu lane (satu TEST_LANE untuk seluruh run):
#   scripts/test-lane.sh bash scripts/run-fullsuite.sh
#   TEST_LANE=11 bash scripts/run-fullsuite.sh
#
# Tanpa TEST_LANE, skrip ini menjalankan dirinya sendiri di bawah flock
# global /tmp/parl-test.lock (perilaku lama — aman, tapi antre).
#
# pg-verify + pg-concurrency DILEWATI lokal: butuh Postgres 16 sungguhan di
# :5432 (tidak ada di VM ini); dicover CI. pg-test.js (pg-mem) tetap jalan.
#
# Log: $PARL_FULLSUITE_LOG atau /tmp/parl-fullsuite-lane${TEST_LANE:-0}.log
# Ringkasan akhir: "RINGKASAN: suite=N lolos_cek=X gagal_cek=Y suite_gagal=[...]"
# Keluar 0 bila semua suite hijau, 1 bila ada yang gagal.
set -u

if [ -z "${TEST_LANE:-}" ] && [ -z "${PARL_FULLSUITE_NO_FLOCK:-}" ]; then
  echo "[fullsuite] tanpa TEST_LANE — jalankan ulang di bawah flock global /tmp/parl-test.lock"
  exec flock /tmp/parl-test.lock env PARL_FULLSUITE_NO_FLOCK=1 TEST_LANE=0 bash "$0" "$@"
fi

cd "$(dirname "$0")/.." || exit 1
LANE="${TEST_LANE:-0}"
LOG="${PARL_FULLSUITE_LOG:-/tmp/parl-fullsuite-lane${LANE}.log}"
: > "$LOG"
START_TS=$(date +%s)
echo "[fullsuite] lane=$LANE mulai=$(date '+%Y-%m-%d %H:%M:%S %Z') log=$LOG" | tee -a "$LOG"

pass_total=0; fail_total=0; failed_suites=""; ran=0
run_one() {
  local f="$1" s0 s1 ec out line p g
  ran=$((ran + 1))
  s0=$(date +%s)
  echo "=== $f (lane $LANE) ===" >> "$LOG"
  out=$(node "$f" 2>&1)
  ec=$?
  echo "$out" >> "$LOG"
  s1=$(date +%s)
  line=$(echo "$out" | grep -E "[0-9]+ lolos, [0-9]+ gagal" | tail -1)
  p=$(echo "$line" | sed -E 's/.* ([0-9]+) lolos.*/\1/'); g=$(echo "$line" | sed -E 's/.* ([0-9]+) gagal.*/\1/')
  p=${p:-0}; g=${g:-0}
  echo "$f :: exit=$ec :: $((s1 - s0)) dtk :: $line" >> "$LOG"
  echo "[fullsuite] [$ran] $f exit=$ec ${line} ($((s1 - s0)) dtk)"
  pass_total=$((pass_total + p)); fail_total=$((fail_total + g))
  if [ "$ec" -ne 0 ]; then failed_suites="$failed_suites $f"; fi
}

run_one test/pg-test.js
run_one test/e2e.js
for f in test/*-dom.js; do run_one "$f"; done
for f in test/xp-rollback.js test/ssl-warning.mjs test/health.js test/no-ads-in-test-mode.js; do
  [ -f "$f" ] && run_one "$f"
done

END_TS=$(date +%s)
echo "RINGKASAN: lane=$LANE suite=$ran lolos_cek=$pass_total gagal_cek=$fail_total durasi=$((END_TS - START_TS)) dtk suite_gagal=[$failed_suites ]" | tee -a "$LOG"
[ "$fail_total" -eq 0 ] && [ -z "$failed_suites" ]
