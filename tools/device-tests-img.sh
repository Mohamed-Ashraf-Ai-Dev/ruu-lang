#!/bin/bash
# Device test for the img encoder: decode a bundled PNG, re-encode it, decode the result again and
# compare every pixel. The defect this encoder was fixed from was the glue declaring a ptrdiff_t as
# int, so the seventh argument travelled on the stack with its upper half uninitialised and stb read
# a stride of 139,908,559,667,488 instead of 288 - a class of bug that behaves differently on a
# different ABI, and Android arm64 is a different ABI from the host. So the row that matters is this
# one, on a phone's own ART and its own linker.
#
# Contract with the CI job (the same one the other tools/device-tests-*.sh scripts keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.imgroundtrip. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in img/.
#
# WHAT THIS PROVES, AND WHAT IT WOULD NOT ACCEPT
#   The program (examples/img-roundtrip/main.ruu) prints, from its own run:
#     decoded=72x72            the bundled PNG decoded
#     bytes=<n>                img::encode_png returned bytes, not a path
#     mismatches=0             every pixel of the re-decode equals the first decode
#     control_mismatches=<k>   k above 0: two DIFFERENT images of the same size disagree, so a
#                              comparison that always answers zero cannot pass this row
#     img-roundtrip PASS
#   A byte count on its own is never a pass here: an encoder that writes a file nothing can read
#   has a byte count. A missing line is UNPROVEN, not a pass - that distinction is the whole point
#   of this script, and tests/device_tests_img.test.js drives it red against a stand-in device.
#
# WHAT IT CANNOT PROVE: this is an emulator, not a phone. It proves the encoder on the x86_64
# Android ABI the runner boots; it says nothing about a real arm64 device, about JPEG, or about
# how fast the encoder is.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.imgroundtrip"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/img"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-img"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0
FAILS=0
SKIPS=0
UNPROVEN=0
say()      { echo "$*" | tee -a "$LOG"; }
pass()     { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail()     { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip()     { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN $*"; }
# The first number counts the assertions that reached a verdict, passes AND failures: tools/
# ci-device-run.sh sums this line as its aggregate, and a summary that counted only the passes would
# under-report a run with failures in it. Unproven rows and skips are counted in their own columns,
# because a check that could not run is not an assertion that held.
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'img-roundtrip\|decoded=\|bytes=\|mismatches=\|control_mismatches='; } || true
}

# field <key> <payload>: the text after "key=" on the last line carrying it, WHATEVER PREFIX the log
# put in front. `adb logcat -s ruu:I` prefixes each line with "MM-DD hh:mm:ss.mmm  pid  tid I ruu :",
# so an anchored ^key= match reads nothing on a device - the shape that made the keyboard suite
# report six empty values in run 50045588227 while the lines were in the log. The boundary in the
# grep keeps "mismatches=" from also matching inside "control_mismatches=".
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}

wait_for() {
  local want="$1" limit="$2" waited=0
  while [ "$waited" -lt "$limit" ]; do
    if payload | grep -qF -- "$want"; then return 0; fi
    sleep 1
    waited=$((waited + 1))
  done
  return 1
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/img-roundtrip"
  verdict
  exit 0
fi

if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"
  "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no encoder ran"
  verdict
  exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' ), abi $( "$ADB" shell getprop ro.product.cpu.abi 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

# The program's verdict line, or its failure line, ends the wait. A crash leaves the wrapper's
# crashlog, which is read so a crash is not mistaken for a slow device.
if ! wait_for "img-roundtrip " "$WAIT_S"; then
  crash=$("$ADB" shell "run-as $PKG sh -c 'cat files/crashlog.txt'" 2>/dev/null | tr -d '\r' || true)
  if [ -n "$crash" ]; then
    say "== crashlog"
    printf '%s\n' "$crash" | tail -20 | tee -a "$LOG"
  fi
  unproven "the program never printed img-roundtrip PASS or FAIL, so no round trip was observed"
  verdict
  exit 1
fi

p="$(payload)"
printf '%s\n' "$p" | tee -a "$LOG"
decoded=$(field decoded "$p")
bytes=$(field bytes "$p")
mismatches=$(field mismatches "$p")
control=$(field control_mismatches "$p")

say "== what the program printed: decoded=$decoded bytes=$bytes mismatches=$mismatches control_mismatches=$control"

if [ "$decoded" = "72x72" ]; then
  pass "the bundled PNG decoded as 72x72"
else
  fail "decoded='$decoded', expected 72x72"
fi

case "$bytes" in
  ''|*[!0-9]*) fail "bytes='$bytes' is not a number, so img::encode_png answered no bytes" ;;
  0)           fail "bytes=0: img::encode_png returned nothing" ;;
  *)           pass "img::encode_png returned $bytes bytes" ;;
esac

if [ "$mismatches" = "0" ]; then
  pass "every pixel of the re-decode equals the first decode"
else
  fail "mismatches='$mismatches': the round trip changed pixels"
fi

case "$control" in
  ''|*[!0-9]*) fail "control_mismatches='$control' is not a number, so the control comparison did not run" ;;
  0)           fail "control_mismatches=0: two different images compared equal, so the pixel comparison above cannot fail and proves nothing" ;;
  *)           pass "the control comparison of two different images found $control differences, so the comparison detects differences" ;;
esac

if printf '%s\n' "$p" | grep -q 'img-roundtrip PASS'; then
  pass "the program's own verdict is PASS"
else
  fail "the program's own verdict is not PASS: $(printf '%s\n' "$p" | grep -a 'img-roundtrip FAIL' | tail -1)"
fi

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
