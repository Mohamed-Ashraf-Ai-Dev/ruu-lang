#!/bin/bash
# Device test for regex:: on Android: the vendored PCRE2, loaded by Android's own linker out of
# lib/<abi>/libprogram.so, compiles a named-group pattern and runs it over real text.
#
# Contract with the CI job (and with anyone running it by hand):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.regex. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in regex/.
#   - the device needs no network: every byte this app reads is in the APK.
#
# What this proves, and how it cannot pass for the wrong reason:
#   Every expected value below was taken from a HOST run of examples/android-regex/main.ruu before
#   this script was written, so a device run that disagrees is a difference between the phone and the
#   host, not a guess about what the app should print. The app writes a fact per line into
#   files/regex.txt:
#     - three records matched by a pattern with named groups, and the ids and amounts read back
#       through group_named are the ones in the text;
#     - \p{L} matches Arabic and \w does not, which is the PCRE2_UCP-off decision holding on the
#       phone as well as on the host - the one place where a different build of PCRE2 could quietly
#       disagree with the host;
#     - replace_all and find_all give the host's answers;
#     - an unclosed group answers regex::bad_pattern, so the error path is a code and not a crash.
#
# What it cannot prove: the ARM64 library on a real phone (this runs on an emulator), the x86_64 ABI
# unless the image is x86_64, or anything about PCRE2's JIT (it is not built).
set -uo pipefail
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.regex"
EXPECT_BYTES="${RUU_ZIP_BYTES:-114}"
EXPECT_SHA="${RUU_ZIP_SHA:-8d988046e50a1215fcb147296d3789e9b81f05e0508bee9022dccfc75326286a}"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/regex"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-device-XXXXXX")"; fi
WAIT_S="${RUU_WAIT_S:-40}"
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0
FAILS=0
SKIPS=0
say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip() { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/android-regex"
  say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
  exit 0
fi

say "== launching $PKG"
"$ADB" shell am force-stop "$PKG" >>"$LOG" 2>&1 || true
"$ADB" logcat -c >>"$LOG" 2>&1 || true
"$ADB" shell am start -n "$PKG/$ACTIVITY" >>"$LOG" 2>&1 || true

# The app writes "done" as its last line, so waiting for that line is waiting for the answer, not
# for a fixed sleep a slow emulator can outlast.
report=""
i=0
while [ "$i" -lt $((WAIT_S * 2)) ]; do
  report=$("$ADB" shell run-as "$PKG" cat files/regex.txt 2>/dev/null | tr -d '\r')
  case "$report" in *done*) break ;; esac
  i=$((i + 1))
  sleep 0.5
done
printf '%s\n' "$report" > "$SHOTS/regex.txt"
"$ADB" logcat -d -s ruu:I > "$SHOTS/logcat.txt" 2>>"$LOG" || true

if [ -z "$report" ]; then
  fail "the app wrote no files/regex.txt within ${WAIT_S}s, so it never reached the engine"
else
  case "$report" in
    *done*) : ;;
    *) fail "the app did not finish: its last line is not 'done' (see regex.txt)" ;;
  esac
fi

has() { printf '%s\n' "$report" | grep -qxF "$1"; }
check() { # check <line> <what>
  if has "$1"; then pass "$2"; else fail "$2 (expected the line '$1')"; fi
}

check "records=3" "a named-group pattern found the three records the host finds"
check "invoice 4471 1299.50" "the first record's id and amount read back through group_named"
check "invoice 4468 87.25" "the second record reads back the same way"
check "arabic_word=true" "\p{L} matches Arabic on the phone"
check "arabic_w=false" "\w does not match Arabic: PCRE2_UCP is off here as it is on the host"
check "masked=a#b#c#" "replace_all gives the host's answer"
check "digits=3" "find_all gives the host's count"
check "bad_pattern=regex::bad_pattern" "an unclosed group answers a code, not a crash"

say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
