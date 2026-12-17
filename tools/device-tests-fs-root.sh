#!/bin/bash
# Device test for the filesystem root: where a program's files actually land on a phone.
#
# WHY THIS ROW EXISTS. The Android build once baked the BUILD MACHINE's directory into the program as
# its filesystem root, so a relative fs:: path resolved to a directory that does not exist on the
# device, and a program that wrote a file either failed with a message naming a laptop directory or
# wrote it somewhere nobody could find. Several items sat waiting on "the fs-root device run" and no
# such run existed: there was no script and no job. This is the script; it rides the same
# android-tests job as the other tools/device-tests-*.sh suites, because that job boots the emulator
# and walks the hardcoded list in tools/ci-device-run.sh.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.fsrootprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in fs-root/.
#
# WHAT IT ASSERTS, every line printed by the program rather than by this script:
#   dir=/data/...              the wrapper handed the program its own files directory
#   dir_is_app_dir=true
#   write=ok, readback=...     an absolute write inside that directory works and reads back
#   relative=ok|ERR <code>     a RELATIVE write either lands inside that directory or fails loudly;
#                              a relative path that resolves anywhere else is the defect
# and then this script reads the file itself through run-as, from outside the program, so the
# assertion does not rest on the program's own word.
#
# WHAT IT CANNOT PROVE: an emulator's /data/data is a real app sandbox, but this says nothing about
# an app installed as a system app or with a shared user id, and nothing about external storage.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.fsrootprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/fs-root"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-fs-root"; fi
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
# The first number counts assertions that reached a verdict, passes AND failures; a summary that
# counted only the passes would under-report a run with failures in it (tools/ci-device-run.sh
# sums this line as its aggregate).
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'dir=\|dir_is_app_dir=\|write=\|readback=\|relative=\|relative_path=\|relative_readback='; } || true
}

# field <key> <payload>: the text after "key=" on the last line carrying it, WHATEVER PREFIX the log
# put in front. `adb logcat -s ruu:I` prefixes each line with "MM-DD hh:mm:ss.mmm  pid  tid I ruu :",
# so an anchored ^key= match reads nothing on a device - the shape that made the keyboard suite
# report six empty values in run 50045588227 while the program's lines were in the log.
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

file_from_outside() {
  "$ADB" shell "run-as $PKG sh -c 'cat files/fs_root_probe.txt'" 2>/dev/null | tr -d '\r'
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/fs-root-probe"
  verdict
  exit 0
fi

if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"
  "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no program resolved a path"
  verdict
  exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'rm -f files/fs_root_probe.txt files/fs_root_relative.txt'" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "relative_readback=" "$WAIT_S"; then
  crash=$("$ADB" shell "run-as $PKG sh -c 'cat files/crashlog.txt'" 2>/dev/null | tr -d '\r' || true)
  [ -n "$crash" ] && { say "== crashlog"; printf '%s\n' "$crash" | tail -20 | tee -a "$LOG"; }
  unproven "the program never printed relative_readback=, so it never reached its last path question"
  verdict
  exit 1
fi

p="$(payload)"
printf '%s\n' "$p" | tee -a "$LOG"
dir=$(field dir "$p")
isapp=$(field dir_is_app_dir "$p")
write=$(field write "$p")
readback=$(field readback "$p")
relative=$(field relative "$p")
relpath=$(field relative_path "$p")

say "== what the program printed: dir=$dir write=$write relative=$relative relative_path=$relpath"

case "$dir" in
  /data/*) pass "the wrapper's directory is the app's own storage ($dir)" ;;
  "")      fail "the program printed no directory at all" ;;
  *)       fail "the wrapper's directory is '$dir', which is not app storage - a path from the build machine is the defect this row exists for" ;;
esac

if [ "$isapp" = "true" ]; then
  pass "the program agrees that directory is app storage"
else
  fail "dir_is_app_dir='$isapp'"
fi

if [ "$write" = "ok" ]; then
  pass "an absolute write inside the app's directory succeeded"
else
  fail "write='$write'"
fi
if [ "$readback" = "hello from the device" ]; then
  pass "the file read back with its contents"
else
  fail "readback='$readback'"
fi

# The check that does not take the program's word for it.
body="$(file_from_outside)"
case "$body" in
  "hello from the device") pass "run-as reads the same file from outside the program" ;;
  *)                       fail "run-as read '$body' from files/fs_root_probe.txt, so the program's write did not land in the app's files directory" ;;
esac

# The relative path: either inside the app's directory, or an error. Never anywhere else.
case "$relative" in
  ok)
    case "$relpath" in
      "$dir"/*) pass "a relative write landed inside the directory the wrapper reported ($relpath)" ;;
      "")       fail "the relative write reported ok but named no path, so it cannot be shown to have landed in app storage" ;;
      *)        fail "a relative write landed at '$relpath', which is outside the directory the wrapper reported ('$dir')" ;;
    esac
    ;;
  "ERR "*)
    pass "a relative write fails loudly ($relative) rather than landing somewhere nobody can find"
    ;;
  *)
    fail "relative='$relative', which is neither ok nor an error code"
    ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
