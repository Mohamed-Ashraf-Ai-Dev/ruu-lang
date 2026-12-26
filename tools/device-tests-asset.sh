#!/bin/bash
# Device test for the app's own packaged files: assets/ in the APK, read through the wrapper.
#
# Three different failures are kept apart, because they have three different causes:
#   - the program's lines are there and match the fixture: the build packaged the files, the wrapper
#     served them and asset.ruu parsed them - PASS;
#   - `channel::unknown_service` (or a wrapper whose `version` line does not list `asset`): the APK
#     is running on a wrapper that has no asset service, so nothing was measured - FAIL, named;
#   - the program printed nothing at all: no measurement - UNPROVEN.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.assetprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in asset/.
#
# WHAT IT CANNOT PROVE: nothing outside this example's two files. The fixture is what makes the
# numbers meaningful - 800 bytes, 41 lines, "ruu asset line 0001" - and a build that packaged a
# different file fails here by name.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.assetprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/asset"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-asset"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0; FAILS=0; SKIPS=0; UNPROVEN=0
say()      { echo "$*" | tee -a "$LOG"; }
pass()     { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail()     { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip()     { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN $*"; }
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

# field <key> <payload>: the text after "key=" on the last line carrying it, whatever prefix the log
# put in front - adb logcat writes "MM-DD hh:mm:ss.mmm  pid  tid I ruu :" before every line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}
payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'asset_len=\|asset_first=\|asset_lines=\|asset_range=\|asset_nested=\|asset_missing='; } || true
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
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/asset-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no asset was read"
  verdict; exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
# The APK's own assets, read off the installed file: the packaging half is visible before the app
# runs, so "the build put the file in" and "the wrapper served it" are separate answers.
say "== assets in the installed APK:"
"$ADB" shell "unzip -l \$(pm path $PKG | sed 's/package://') 2>/dev/null | grep assets/" 2>/dev/null | tee -a "$LOG" || \
  say "   (this image has no unzip; the program's own lines below are the packaging evidence)"

"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "asset_missing=" "$WAIT_S"; then
  unproven "the program never printed asset_missing=, so no asset was read"
  verdict; exit 1
fi
p="$(payload)"; printf '%s\n' "$p" | tee -a "$LOG"
len=$(field asset_len "$p"); first=$(field asset_first "$p"); lines=$(field asset_lines "$p")
range=$(field asset_range "$p"); nested=$(field asset_nested "$p"); missing=$(field asset_missing "$p")
say "== what the program printed: len=$len first=$first lines=$lines range=$range nested=$nested missing=$missing"

case "$len" in
  800) pass "the whole asset arrived: 800 bytes" ;;
  *unknown_service*) fail "this wrapper has no asset service (channel::unknown_service), so the APK carries the file and nothing can read it: $len" ;;
  ERR*) fail "asset::read answered '$len'" ;;
  *)    fail "the asset was $len bytes, not the fixture's 800" ;;
esac
case "$first" in
  "ruu asset line 0001") pass "the first line is the fixture's" ;;
  *) fail "the first line was '$first', not the fixture's" ;;
esac
case "$lines" in
  41) pass "41 lines, which is the fixture with its trailing newline" ;;
  *)  fail "the asset had '$lines' lines, not 41" ;;
esac
case "$range" in
  "ruu a") pass "a 5-byte range at offset 0 is the fixture's first five bytes" ;;
  *) fail "the 5-byte range was '$range'" ;;
esac
case "$nested" in
  "nested asset, one line") pass "a file in assets/nested/ reads back by its nested name" ;;
  *) fail "the nested asset was '$nested'" ;;
esac
case "$missing" in
  asset::not_found) pass "a name that is not packaged is asset::not_found, not an empty value" ;;
  *) fail "a missing asset answered '$missing'" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
