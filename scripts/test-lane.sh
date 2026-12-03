#!/usr/bin/env bash
# Parlementer — jalankan perintah tes di satu TEST_LANE yang bebas.
#
# Kenapa: semua suite tes lokal antre di SATU lock flock /tmp/parl-test.lock
# karena dulu semua suite memakai port + file SQLite yang sama. Sejak
# test/test-env.js, tiap lane (TEST_LANE=N) memakai port + DB yang disjoint
# (offset port N×200, DB -laneN, pg DB parlementer_test_laneN), jadi run
# dengan lane BERBEDA boleh jalan bersamaan tanpa flock global.
#
# Cara pakai:
#   scripts/test-lane.sh node test/e2e.js
#   scripts/test-lane.sh bash scripts/run-fullsuite.sh
#   scripts/test-lane.sh --lane 5 -- node test/modal-dom.js
#   scripts/test-lane.sh --global -- node test/modal-dom.js   # paksa flock global
#   TEST_LANE=3 scripts/test-lane.sh node test/chat-dom.js    # lane eksplisit
#
# Aturan:
#   - Tanpa --lane/TEST_LANE: ambil lane bebas pertama dari 1..20 (flock
#     per-lane di /tmp/parl-test-lanes/lane-N.lock, dipegang selama perintah
#     berjalan; lane yang dipakai run lain TIDAK direbut).
#   - Bila semua lane penuh: fallback ke flock global /tmp/parl-test.lock
#     (perilaku lama, lane 0) — perintah tetap jalan, tidak gagal.
#   - Lane 0 (eksplisit atau fallback) SELALU di bawah flock global, karena
#     lane 0 = resource default yang dipakai run tanpa TEST_LANE.
#   - Lane eksplisit yang sedang dipakai run lain tidak direbut: wrapper
#     mengambil lane bebas lain dan mencetak lane yang akhirnya dipakai.
#   - Mencetak lane + perintah persis + waktu mulai/selesai (reproducible).
#   - Idempotent dan aman dipanggil bersamaan oleh banyak agen.
#
# Opsi:
#   --lane N       pakai lane N (0–99); bila sibuk, ambil lane bebas lain.
#   --lanes A-B    rentang lane untuk alokasi otomatis (default 1-20).
#   --global       paksa flock global /tmp/parl-test.lock (lane 0).
#   --help         tampilkan bantuan ini.
set -u

LANE_DIR="/tmp/parl-test-lanes"
GLOBAL_LOCK="/tmp/parl-test.lock"
LANE_MIN=1
LANE_MAX=20
LANE_WANT=""
FORCE_GLOBAL=0

usage() {
  sed -n '2,/^#$/p' "$0" | sed 's/^# \?//'
  exit "${1:-0}"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --lane)
      [ $# -ge 2 ] || { echo "[test-lane] --lane butuh angka" >&2; exit 2; }
      LANE_WANT="$2"; shift 2 ;;
    --lane=*) LANE_WANT="${1#--lane=}"; shift ;;
    --lanes)
      [ $# -ge 2 ] || { echo "[test-lane] --lanes butuh rentang A-B" >&2; exit 2; }
      LANE_MIN="${2%-*}"; LANE_MAX="${2#*-}"; shift 2 ;;
    --lanes=*) _r="${1#--lanes=}"; LANE_MIN="${_r%-*}"; LANE_MAX="${_r#*-}"; shift ;;
    --global) FORCE_GLOBAL=1; shift ;;
    --help|-h) usage 0 ;;
    --) shift; break ;;
    --*) echo "[test-lane] opsi tidak dikenal: $1" >&2; exit 2 ;;
    *) break ;;
  esac
done

[ $# -ge 1 ] || { echo "[test-lane] tidak ada perintah. Pakai: scripts/test-lane.sh <perintah...>" >&2; exit 2; }

# Validasi angka.
is_int() { case "$1" in ''|*[!0-9-]*) return 1 ;; *) return 0 ;; esac; }
if [ -n "$LANE_WANT" ]; then
  is_int "$LANE_WANT" && [ "$LANE_WANT" -ge 0 ] && [ "$LANE_WANT" -le 99 ] ||
    { echo "[test-lane] --lane harus 0–99 (dapat: $LANE_WANT)" >&2; exit 2; }
fi
is_int "$LANE_MIN" && is_int "$LANE_MAX" && [ "$LANE_MIN" -ge 1 ] && [ "$LANE_MAX" -le 99 ] && [ "$LANE_MIN" -le "$LANE_MAX" ] ||
  { echo "[test-lane] --lanes harus rentang valid dalam 1–99 (dapat: $LANE_MIN-$LANE_MAX)" >&2; exit 2; }

# Lane eksplisit dari env (kalah dari --lane).
if [ -z "$LANE_WANT" ] && [ -n "${TEST_LANE:-}" ]; then
  if is_int "$TEST_LANE" && [ "$TEST_LANE" -ge 0 ] && [ "$TEST_LANE" -le 99 ]; then
    LANE_WANT="$TEST_LANE"
  else
    echo "[test-lane] TEST_LANE=$TEST_LANE tidak valid (0–99), diabaikan" >&2
  fi
fi

# Perintah persis (reproducible): tampilkan seperti diketik ulang.
CMD_STR=""
for a in "$@"; do CMD_STR="$CMD_STR $(printf '%q' "$a")"; done
CMD_STR="${CMD_STR# }"
START_TS=$(date +%s)
START_HUMAN=$(date '+%Y-%m-%d %H:%M:%S %Z')

mkdir -p "$LANE_DIR" 2>/dev/null || true

INFO_FILE=""
cleanup() { [ -n "$INFO_FILE" ] && rm -f "$INFO_FILE"; }
trap cleanup EXIT

# Jalankan perintah dengan TEST_LANE=$lane; laporkan waktu + exit code.
# Argumen: lane, lalu perintah.
run_with_lane() {
  local lane="$1"; shift
  echo "[test-lane] lane=$lane mulai=$START_HUMAN perintah: TEST_LANE=$lane $CMD_STR"
  TEST_LANE="$lane" "$@"
  local ec=$?
  echo "[test-lane] lane=$lane selesai=$(date '+%Y-%m-%d %H:%M:%S %Z') durasi=$(( $(date +%s) - START_TS )) dtk exit=$ec"
  return "$ec"
}

# Coba kunci lane N secara non-blocking. Berhasil -> LANE_FD terisi, return 0.
LANE_FD=""
try_lane() {
  local n="$1" fd
  exec {fd}>"$LANE_DIR/lane-$n.lock" 2>/dev/null || return 1
  if flock -n "$fd" 2>/dev/null; then
    LANE_FD="$fd"
    INFO_FILE="$LANE_DIR/lane-$n.info"
    printf 'pid=%s\nstarted=%s\ncmd=TEST_LANE=%s %s\n' "$$" "$START_HUMAN" "$n" "$CMD_STR" > "$INFO_FILE" 2>/dev/null || true
    return 0
  fi
  exec {fd}>&- 2>/dev/null || true
  return 1
}

# 1. Lane 0 / --global: selalu di bawah flock global (blocking).
if [ "$FORCE_GLOBAL" -eq 1 ] || [ "$LANE_WANT" = "0" ]; then
  echo "[test-lane] flock global $GLOBAL_LOCK (lane 0) mulai=$START_HUMAN perintah: TEST_LANE=0 $CMD_STR"
  exec {gfd}>"$GLOBAL_LOCK"
  flock "$gfd"
  run_with_lane 0 "$@"
  exit $?
fi

# 2. Lane eksplisit (bukan 0): coba dulu; bila sibuk, jangan rebut — lanjut
#    ke alokasi otomatis dan beri tahu.
if [ -n "$LANE_WANT" ]; then
  if try_lane "$LANE_WANT"; then
    run_with_lane "$LANE_WANT" "$@"
    exit $?
  fi
  echo "[test-lane] lane $LANE_WANT sedang dipakai run lain — cari lane bebas lain" >&2
fi

# 3. Alokasi otomatis: lane bebas pertama di rentang.
n="$LANE_MIN"
while [ "$n" -le "$LANE_MAX" ]; do
  if try_lane "$n"; then
    run_with_lane "$n" "$@"
    exit $?
  fi
  n=$((n + 1))
done

# 4. Semua lane penuh: fallback ke flock global (lane 0), perintah tetap jalan.
echo "[test-lane] semua lane $LANE_MIN-$LANE_MAX penuh — fallback flock global $GLOBAL_LOCK (lane 0)" >&2
exec {gfd}>"$GLOBAL_LOCK"
flock "$gfd"
run_with_lane 0 "$@"
exit $?
