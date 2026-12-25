#!/bin/bash
# Device test for SMS: what the platform answers, including "there is no telephony here".
#
# channel::sms_send goes through SmsManager and reports the part count; channel::sms_inbox reads
# content://sms/inbox. An emulator image without telephony cannot send, and that is a RESULT - the row
# reports UNPROVEN with the platform's own reason rather than going green, because a check that cannot
# run must not look like one that ran.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.smsprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in sms/.
#
# WHAT IT CANNOT PROVE: delivery to a network, or what a carrier did with the message. It proves the
# permission, the call, the part count the manager reported, and the inbox read.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.smsprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/sms"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-sms"; fi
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
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'perm=\|send=\|inbox='; } || true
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
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/sms-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no SMS call ran"
  verdict; exit 1
fi

"$ADB" shell pm grant "$PKG" android.permission.SEND_SMS >/dev/null 2>&1 || true
"$ADB" shell pm grant "$PKG" android.permission.READ_SMS >/dev/null 2>&1 || true
say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "inbox=" "$WAIT_S"; then
  unproven "the program never printed inbox=, so the SMS calls did not finish"
  verdict; exit 1
fi
p="$(payload)"; printf '%s\n' "$p" | tee -a "$LOG"
perm=$(field perm "$p"); send=$(field send "$p"); inbox=$(field inbox "$p")
say "== what the program printed: perm=$perm send=$send inbox=$inbox"

case "$perm" in
  "" ) fail "the program printed no permission word" ;;
  *ERR*) pass "the permission answered '$perm', which is the platform's answer" ;;
  *)     pass "the permission answered '$perm'" ;;
esac

# The send: a part count is a PASS, and the platform saying it has no telephony is UNPROVEN - not a
# product failure, and not a pass either.
case "$send" in
  sent\ *) pass "SmsManager accepted the message and reported $send" ;;
  *no_telephony*|*no_sms*|*unsupported*|*not_supported*|*no_service*)
           unproven "this image has no telephony for SMS: $send" ;;
  ERR*)    fail "sms_send answered '$send'" ;;
  *)       fail "sms_send answered '$send'" ;;
esac

case "$inbox" in
  ''|*[!0-9]*) fail "sms_inbox answered '$inbox', which is not a count" ;;
  *)           pass "sms_inbox answered $inbox rows" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
