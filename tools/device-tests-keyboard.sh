#!/bin/bash
# Device test for the keyboard chain: a password's characters never reach disk, and the caret is
# where the program says it is.
#
# Contract with the CI job (and with anyone running it by hand), the same one the other
# tools/device-tests-*.sh scripts keep:
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.keyboardprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in
#     keyboard/.
#
# WHAT THIS PROVES, AND WHY IT CANNOT PASS FOR THE WRONG REASON
#   The program (examples/keyboard-probe/main.ruu) prints every value this script asserts:
#     secret=[Secret123]                  the characters came back through the direct bridge, from
#                                         the wrapper's memory
#     text_in_file=[]                     keyboard_text() is empty for a password field
#     file_has_secret=false               the program read kbd_text.txt itself and the characters
#                                         are not in it
#     after_hide_file_has_secret=false    it hid and showed the field and read the file again, so a
#                                         fix that only skipped the write while focused fails here
#     after=[abXcd]                       the caret was at 2 when X was typed
#   and this script then reads files/kbd_text.txt a SECOND time, through run-as, FROM OUTSIDE THE
#   PROGRAM: that check does not depend on the program telling the truth about what it read. A
#   password that reaches the file fails this suite whatever the screen showed, because there is no
#   screenshot in it.
#
# WHAT IT CANNOT PROVE: the emulator is not a phone. It proves the path on real ART and the
# platform's own EditText; it says nothing about a device's IME, its Auto Backup schedule, or an
# OEM keyboard that handles a password field differently.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.keyboardprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/keyboard"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-keyboard"; fi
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
# ci-device-run.sh sums this line as its aggregate, and counting only the passes under-reported
# every failing run. It could never turn a failure into a pass - $FAILS and the exit status were
# always right - but the number the runner added up was not.
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

# assert_is <name> <expected> <actual>
assert_is() {
  if [ "$2" = "$3" ]; then pass "$1 is $2"; else fail "$1 is '$3', expected '$2'"; fi
}

# payload: the program's own lines, from logcat. A program that crashed leaves its last lines in
# files/crashlog.txt, which is where the wrapper puts them, so both are read.
payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'probe=\|applied=\|secret_err=\|secret=\|sel_first=\|waited_sel_ms=\|text_in_file=\|file_has_secret=\|after_hide_file_has_secret=\|ready_\|sel_\|after=\|seed\|waited_ms\|transport='; } || true
}

# field <key> <payload>: the text after "key=" on the last line that carries it, WHATEVER PREFIX the
# log put in front of it.
#
# This is the bug that made run 50045588227 report six empty values while the lines were right there
# in the log: `adb logcat -s ruu:I` prefixes every line with "MM-DD hh:mm:ss.mmm  pid  tid I ruu :",
# so an anchored ^secret= match found nothing and every extraction came back empty. The waits passed
# because they match substrings; only the extraction was anchored, so the script walked straight past
# its own evidence and asserted against "" six times. A suite is only as good as the shape it parses,
# and the shape it parses has to be the shape the device writes.
#
# The boundary in the grep matters too: "file_has_secret=" is a substring of
# "after_hide_file_has_secret=", so a plain grep would read the wrong line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}

# field_bracket <key> <payload>: the same, for the "key=[value]" lines the probe prints.
field_bracket() {
  field "$1" "$2" | sed -E 's/^\[//; s/\].*$//'
}

# wait_for <pattern> <seconds>: 0 when the pattern appeared, 1 when it did not.
wait_for() {
  local want="$1" limit="$2" waited=0
  while [ "$waited" -lt "$limit" ]; do
    if payload | grep -qF -- "$want"; then return 0; fi
    sleep 1
    waited=$((waited + 1))
  done
  return 1
}

# file_from_outside: kbd_text.txt as run-as reads it, with no help from the program.
file_from_outside() {
  "$ADB" shell "run-as $PKG sh -c 'cat files/kbd_text.txt'" 2>/dev/null | tr -d '\r'
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/keyboard-probe"
  verdict
  exit 0
fi

if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"
  "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so nothing about a password field was observed"
  verdict
  exit 1
fi

say "== $PKG on $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' ), abi $( "$ADB" shell getprop ro.product.cpu.abi 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
# Autorun both ways, for the same reason tools/emu.sh does: one of them has failed silently before.
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

# ---- phase A: the password ------------------------------------------------------------------
if ! wait_for "ready_password=1" "$WAIT_S"; then
  unproven "the program never reached its password phase, so no password was typed and none of the four values was observed"
  say "== logcat (ruu)"
  "$ADB" logcat -d -s ruu:I 2>/dev/null | tail -30 | tee -a "$LOG"
  verdict
  exit 1
fi
say "== typing Secret123 into the password field"
"$ADB" shell input text "Secret123" 2>&1 | tee -a "$LOG"
if ! wait_for "after_hide_file_has_secret=" "$WAIT_S"; then
  unproven "the password phase never finished: the program printed no after_hide_file_has_secret=, so the file was not re-read after the field was hidden and shown again"
  payload | tee -a "$LOG"
  verdict
  exit 1
fi
p="$(payload)"
secret=$(field_bracket secret "$p")
secret_err=$(field secret_err "$p")
text_in_file=$(field_bracket text_in_file "$p")
has_secret=$(field file_has_secret "$p")
after_hide=$(field after_hide_file_has_secret "$p")
transport=$(field transport "$p")
say "== the four values the program printed"
say "   secret=[$secret]"
say "   text_in_file=[$text_in_file]"
say "   file_has_secret=$has_secret"
say "   after_hide_file_has_secret=$after_hide"
say "   transport=$transport"
say "   secret_err=$secret_err"

assert_is "the characters came back from the wrapper's memory" "Secret123" "$secret"
assert_is "keyboard_text() is empty for a password field" "" "$text_in_file"
assert_is "the program's own read of kbd_text.txt finds no password" "false" "$has_secret"
assert_is "it still finds none after the field is hidden and shown again" "false" "$after_hide"

# The check that does not take the program's word for it: read the file from outside.
body="$(file_from_outside)"
printf '%s\n' "$body" | tee -a "$SHOTS/kbd_text_after_password.txt" >/dev/null
case "$body" in
  *Secret123*) fail "kbd_text.txt read through run-as CONTAINS the password: the characters are on disk" ;;
  "")          pass "kbd_text.txt is not on disk at all after the field was hidden (kbForget deletes it), and run-as found no characters" ;;
  *)           pass "kbd_text.txt read through run-as from outside the program does not contain the password" ;;
esac

# ---- phase B: the caret ----------------------------------------------------------------------
if ! wait_for "ready_caret=1" "$WAIT_S"; then
  unproven "the program never reached its caret phase, so no edit was typed at a set caret"
  payload | tee -a "$LOG"
  verdict
  exit 1
fi
say "== typing X at the caret"
"$ADB" shell input text "X" 2>&1 | tee -a "$LOG"
if ! wait_for "after=[" "$WAIT_S"; then
  unproven "the caret phase never finished: the program printed no after=[...]"
  payload | tee -a "$LOG"
  verdict
  exit 1
fi
p="$(payload)"
after=$(field_bracket after "$p")
# The pair only: the probe prints "start,end seq=<n>", and a gate that compared the seq too would
# fail on a wrapper that republished the same selection - the numbers are the assertion, the seq is
# evidence about which publication they came from.
sel_before=$(field sel_before "$p" | sed -E 's/ seq=.*$//')
sel_after=$(field sel_after "$p" | sed -E 's/ seq=.*$//')
sel_first=$(field sel_first "$p")
waited_sel=$(field waited_sel_ms "$p")
say "   after=[$after] sel_first=$sel_first sel_before=$sel_before sel_after=$sel_after waited_sel_ms=$waited_sel"
assert_is "the caret was at 2 when X was typed, so the text is abXcd" "abXcd" "$after"
# THE CARET GATE: the platform reporting the pair the program asked for, read before anything was
# typed. This is the assertion that separates "the wrapper recorded a request" from "the platform's
# selection moved", and it is reported with what the platform actually said, not what was asked.
case "$sel_before" in
  2,2*) pass "the platform reported the selection the program asked for (2,2) before any typing" ;;
  *)    fail "the platform reported selection '$sel_before' where the program asked for 2,2 (first read after the set: '$sel_first', waited ${waited_sel:-?} ms)" ;;
esac

# And the text field's own file, read from outside: a password is not written, an ordinary text
# field still is, and this is the half that shows the write path itself was not simply broken.
body="$(file_from_outside)"
printf '%s\n' "$body" | tee -a "$SHOTS/kbd_text_after_caret.txt" >/dev/null
case "$body" in
  *abXcd*) pass "kbd_text.txt read through run-as holds the text field's edited text, so the write path works" ;;
  *)       fail "kbd_text.txt read through run-as does not hold 'abXcd' after the caret edit: got '$body'" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
