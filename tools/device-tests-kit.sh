#!/usr/bin/env bash
# Device script for the kit/gfx fixtures: does the graphics chain run on a device at all, and what
# does the shadow cost there.
#
# WHY THIS EXISTS. 0019 (shadow row composite), 0020 (frame clock) and 0022 (path fill) are verified
# on host llvm and nowhere else: a grep across *.js/*.mjs/*.yml/*.sh finds no reference to path_fill,
# path_speed, frame_steps or shadow_row outside tests/kit. 0019 also adds three extern "C" symbols to
# the GPU seam - ruu_gfx_mask_new, ruu_gfx_mask_set, ruu_gfx_mask_blend - that have never been built
# for aarch64-linux-android. A host number is not a phone number, and a shadow that cannot link is
# worse than a slow one, so the link question is asked first and answered before anything else in
# this script is allowed to mean something.
#
# THE THREE THINGS IT ANSWERS, and which of them is a number:
#   1. DOES IT LINK - a yes/no, not a number. If the shim the APK carries does not resolve the three
#      symbols, the app dies at dlopen and this script names the symbol from logcat. That answer goes
#      back before anyone is told the shadow is faster.
#   2. THE SHADOW - a NUMBER: ms per frame for three cards, through the old path and the new one, in
#      the same process, so the two differ by the change and not by the machine.
#   3. THE FILL - a NUMBER for the same reason: ms per frame for one triangle and one star, which is
#      the first time the path module runs on a device at all.
#
# WHAT IT DOES NOT DO: it sets no bar. A threshold taken from host numbers would be a guess wearing a
# verdict, and the emulator's rasteriser is not the phone's - the number this prints is the number to
# quote, and the decision about it belongs to whoever reads it beside the host figure.
#
# THE CONTRACT WITH THE FIXTURE, which the fixture must satisfy or this script fails by name:
#   the program prints, on the ruu log tag, exactly these lines once:
#     kit_bench ready
#     kit_shadow mode=old cards=3 frames=<n> ms=<n>
#     kit_shadow mode=new cards=3 frames=<n> ms=<n>
#     kit_fill shape=triangle frames=<n> ms=<n>
#     kit_fill shape=star frames=<n> ms=<n>
#   frames is the number of frames the ms figure was measured over. This script refuses a figure
#   measured over fewer than MIN_FRAMES, because a percentile over three frames is not a frame time -
#   the device-bridge run on 1 Jan said so about its own number and it was right.
#
# HOW IT IS DISPATCHED: ci.yml workflow_dispatch with device-test-scripts=device-tests-kit.sh and
# device-test-example=<the fixture's example>. That workflow already takes both inputs, so this needs
# no workflow change and no twelfth script in the battery - the battery is 27:06 against a 30-minute
# ceiling and a script added there buys a lost battery rather than a measurement.
set -u
SERIAL="${1:-}"
# ADB may be overridden - the battery and a hand dispatch both do it, and a script that hardcodes the
# binary cannot be pointed at anything but the default adb.
ADB="${ADB:-adb}"; [ -n "$SERIAL" ] && ADB="$ADB -s $SERIAL"
PKG="${RUU_DEVICE_PACKAGE:-dev.ruu.kitbench}"
OUT="${OUT:-/tmp/kit-device}"
MIN_FRAMES="${MIN_FRAMES:-10}"
WAIT_S="${RUU_WAIT_S:-90}"
mkdir -p "$OUT"

PASS=0; FAIL=0; SKIP=0
summary() { rc=$?; printf '== %d passed, %d failed, %d skipped\n' "$PASS" "$FAIL" "$SKIP"; exit "$rc"; }
trap summary EXIT
pass() { PASS=$((PASS+1)); echo "PASS $*"; }
fail() { FAIL=$((FAIL+1)); echo "FAIL $*"; exit 1; }
say()  { echo "$*"; }

say "kit device: package=$PKG out=$OUT min_frames=$MIN_FRAMES"

# 0. THE APP IS THERE AT ALL. A missing package is a build/install problem and is named as one rather
#    than measured as a zero.
if ! $ADB shell pm list packages 2>/dev/null | tr -d '\r' | grep -qx "package:$PKG"; then
  fail "$PKG is not installed on this device, so nothing about the graphics chain was measured"
fi

$ADB logcat -c >/dev/null 2>&1 || true
$ADB shell am force-stop "$PKG" >/dev/null 2>&1 || true
$ADB shell am start -n "$PKG/dev.ruu.app0.MainActivity" >/dev/null 2>&1 || true

# 1. DOES IT LINK. The app either reaches its own ready line or it dies before it, and the two ways it
#    can die are different: a symbol the shim does not carry, or a program fault. Both are named from
#    logcat rather than guessed at, and neither is allowed to pass as "no measurement".
waited=0; ready=""
while [ "$waited" -lt "$WAIT_S" ]; do
  ready=$($ADB logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -o 'kit_bench ready' | head -1)
  [ -n "$ready" ] && break
  sleep 2; waited=$((waited + 2))
done
$ADB logcat -d > "$OUT/logcat.txt" 2>&1 || true
if [ -z "$ready" ]; then
  missing=$(grep -oE "cannot locate symbol \"[^\"]+\"|dlopen failed: [^\r]*|java.lang.UnsatisfiedLinkError[^\r]*" "$OUT/logcat.txt" | head -1)
  if [ -n "$missing" ]; then
    fail "the program never reached its first line because the library did not load: $missing - this is the link answer, and it comes before any number: a shadow that cannot link is worse than a slow one"
  fi
  fail "the program never printed 'kit_bench ready' within ${WAIT_S}s and logcat names no load failure, so the fixture did not run. See $OUT/logcat.txt"
fi
for sym in ruu_gfx_mask_new ruu_gfx_mask_set ruu_gfx_mask_blend; do
  if grep -q "$sym" "$OUT/logcat.txt"; then
    say "kit link: $sym appears in the log, which means the program looked for it and the loader complained - read the line above before treating the link as good"
  fi
done
pass "the program loaded and reached 'kit_bench ready', so the three mask externs resolved against the shim this APK carries"

# 2. THE SHADOW. Both modes, from one process, and the pair is the measurement: a single mode says
#    what one path costs and nothing about the change.
wait_line() { # wait_line <regex> <seconds>
  local pat=$1 secs=$2 w=0 line=""
  while [ "$w" -lt "$secs" ]; do
    line=$($ADB logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -oE "$pat" | head -1)
    [ -n "$line" ] && { printf '%s' "$line"; return 0; }
    sleep 2; w=$((w + 2))
  done
  return 1
}
shadow_old=$(wait_line 'kit_shadow mode=old cards=[0-9]+ frames=[0-9]+ ms=[0-9]+' "$WAIT_S") || true
shadow_new=$(wait_line 'kit_shadow mode=new cards=[0-9]+ frames=[0-9]+ ms=[0-9]+' "$WAIT_S") || true
say "kit shadow old=${shadow_old:-absent}"
say "kit shadow new=${shadow_new:-absent}"
field() { printf '%s\n' "$1" | tr ' ' '\n' | grep "^$2=" | cut -d= -f2; }
for mode in old new; do
  case "$mode" in old) line=$shadow_old ;; new) line=$shadow_new ;; esac
  [ -n "$line" ] || fail "no kit_shadow mode=$mode line: the ${mode} path was never measured, so there is no comparison to report"
  fr=$(field "$line" frames)
  if [ "${fr:-0}" -lt "$MIN_FRAMES" ]; then
    fail "kit_shadow mode=$mode measured over $fr frame(s), fewer than the $MIN_FRAMES this script requires: a figure over three frames is not a frame time"
  fi
done
pass "the shadow was measured on both paths: old=$(field "$shadow_old" ms) ms, new=$(field "$shadow_new" ms) ms per frame over $(field "$shadow_old" frames) and $(field "$shadow_new" frames) frames"

# 3. THE FILL. One triangle and one star, so the path module runs on the device at all.
fill_tri=$(wait_line 'kit_fill shape=triangle frames=[0-9]+ ms=[0-9]+' "$WAIT_S") || true
fill_star=$(wait_line 'kit_fill shape=star frames=[0-9]+ ms=[0-9]+' "$WAIT_S") || true
say "kit fill triangle=${fill_tri:-absent}"
say "kit fill star=${fill_star:-absent}"
for shape in triangle star; do
  case "$shape" in triangle) line=$fill_tri ;; star) line=$fill_star ;; esac
  [ -n "$line" ] || fail "no kit_fill shape=$shape line: the path module never ran a $shape on the device, so this is not a measurement of the fill"
  fr=$(field "$line" frames)
  if [ "${fr:-0}" -lt "$MIN_FRAMES" ]; then
    fail "kit_fill shape=$shape measured over $fr frame(s), fewer than $MIN_FRAMES: not a frame time"
  fi
done
pass "the fill ran on the device for both shapes: triangle=$(field "$fill_tri" ms) ms, star=$(field "$fill_star" ms) ms per frame"

# THE LINE TO QUOTE. One line, all three answers, so a reader does not assemble them from prose and
# so the difference between a number and "it ran" is visible in the same place.
o=$(field "$shadow_old" ms); n=$(field "$shadow_new" ms)
if [ "${o:-0}" -gt 0 ] 2>/dev/null && [ "${n:-0}" -gt 0 ] 2>/dev/null; then
  pct=$(( (o - n) * 100 / o ))
else
  pct="?"
fi
say "kit device summary link=ok shadow_old_ms=$o shadow_new_ms=$n shadow_cut_pct=$pct fill_triangle_ms=$(field "$fill_tri" ms) fill_star_ms=$(field "$fill_star" ms) device=$( $ADB shell getprop ro.product.cpu.abi 2>/dev/null | tr -d '\r') frames=$(field "$shadow_old" frames) NOTE=no_bar_set_this_reports_numbers_only"
