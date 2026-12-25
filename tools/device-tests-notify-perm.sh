#!/bin/bash
# Device test for the wrapper's answer about posting notifications, on the API levels where it was wrong.
#
# THE DEFECT THIS EXISTS FOR. perm_granted("notify") read POST_NOTIFICATIONS through
# checkSelfPermission on every API level. That permission exists from 33; below it the check answers
# denied always, so the wrapper told every program on Android below 33 that it could not post - and
# flipping the system setting with `appops set <pkg> POST_NOTIFICATION allow` changed nothing, because
# no line in the wrapper read the appop. The fix answers from NotificationManager.areNotificationsEnabled
# below 33 and keeps the permission check from 33 up.
#
# THE MEASUREMENT, which is the point: run the program with notifications ALLOWED and again with them
# DENIED, on whatever API level the image is, and require the answer to follow. The two columns are the
# same assertions: below 33 the lever is `appops set POST_NOTIFICATION`, from 33 it is
# `pm grant/revoke POST_NOTIFICATIONS`, and both must produce granted then denied.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.notifypermprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in notify-perm/.
#
# WRAPPER ENTRY, so a reader can check this row in one grep instead of after a 20-minute emulator run:
#   service "permcheck", op "<short name>"   -> MainActivity.permGranted   (the path this row measures)
#   service "permstate", op "<short name>"   -> MainActivity.permStateOf    (the second path; see below)
#   compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java
#
# THE SECOND PATH IS ASSERTED TOO: perm_state() goes through permStateOf, which is the same question by
# another door. Both were fixed together, and this row fails if they ever disagree again.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.notifypermprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/notify-perm"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-notify-perm-XXXXXX")"; fi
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

# wrapper_entry <service> <method>: the row names the wrapper code it depends on and checks it when
# the source is in the tree, printing the file and the line each match came from.
wrapper_entry() {
  local svc="$1" method="$2" java hit mhit
  java="$(dirname "$0")/../compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java"
  say "== wrapper entry: service \"$svc\", MainActivity.$method"
  if [ ! -f "$java" ]; then
    say "   (no wrapper source beside this script, so the entry was not checked: running from an installed copy)"
    return 0
  fi
  hit=$(grep -n "svc.equals(\"$svc\")" "$java" | head -1)
  if [ -z "$hit" ]; then
    fail "the wrapper at $java does not dispatch \"$svc\", so this row cannot pass"
    return 1
  fi
  mhit=$(grep -n "$method(" "$java" | head -1)
  if [ -z "$mhit" ]; then
    fail "MainActivity dispatches \"$svc\" but has no $method, so this row cannot pass"
    return 1
  fi
  say "   dispatch: ${java}:${hit%%:*}  $hit"
  say "   method:   ${java}:${mhit%%:*}  $mhit"
}

field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}
payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'granted=\|state=\|ready='; } || true
}

# set_notify <allow|deny>: flip the system switch with the lever this API level actually has.
set_notify() {
  local want="$1" out
  if [ "$SDK" -ge 33 ]; then
    if [ "$want" = allow ]; then out=$("$ADB" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS 2>&1)
    else out=$("$ADB" shell pm revoke "$PKG" android.permission.POST_NOTIFICATIONS 2>&1); fi
  else
    if [ "$want" = allow ]; then out=$("$ADB" shell appops set "$PKG" POST_NOTIFICATION allow 2>&1)
    else out=$("$ADB" shell appops set "$PKG" POST_NOTIFICATION deny 2>&1); fi
  fi
  printf '%s' "$out" | tr -d '\r'
}

# run_once: force-stop, start, wait for ready=, echo the payload.
run_once() {
  "$ADB" logcat -c >/dev/null 2>&1 || true
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
  "$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || true
  "$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program >/dev/null 2>&1
  local waited=0
  while [ "$waited" -lt "$WAIT_S" ]; do
    if payload | grep -q 'ready='; then payload; return 0; fi
    sleep 1
    waited=$((waited + 1))
  done
  payload
  return 1
}

wrapper_entry "permcheck" "permGranted" || { verdict; exit 1; }

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/notify-perm-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so nothing was asked"
  verdict; exit 1
fi

SDK=$("$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r')
say "== $PKG on sdk $SDK (the lever here is $([ "$SDK" -ge 33 ] && echo 'pm grant/revoke POST_NOTIFICATIONS' || echo 'appops set POST_NOTIFICATION'))"

lever=$(set_notify allow)
say "== notifications allowed: ${lever:-no output}"
allowed=$(run_once); printf '%s\n' "$allowed" | tee -a "$LOG"
deny_out=$(set_notify deny)
say "== notifications denied: ${deny_out:-no output}"
denied=$(run_once); printf '%s\n' "$denied" | tee -a "$LOG"

g_allowed=$(field granted "$allowed"); g_denied=$(field granted "$denied")
s_allowed=$(field state "$allowed"); s_denied=$(field state "$denied")
say "== the answer with the setting on: granted=$g_allowed state=$s_allowed"
say "== the answer with the setting off: granted=$g_denied state=$s_denied"

case "$g_allowed" in
  true)  pass "with notifications allowed the wrapper answers granted" ;;
  false) fail "with notifications allowed the wrapper still answers denied: the answer does not follow the system setting (this is the defect this row exists for)" ;;
  ERR*)  fail "perm_granted answered '$g_allowed'" ;;
  *)     unproven "no granted= line came back with the setting on ($g_allowed)" ;;
esac
case "$g_denied" in
  false) pass "with notifications denied the wrapper answers denied" ;;
  true)  fail "with notifications denied the wrapper still answers granted" ;;
  ERR*)  fail "perm_granted answered '$g_denied'" ;;
  *)     unproven "no granted= line came back with the setting off ($g_denied)" ;;
esac
if [ -n "$g_allowed" ] && [ -n "$g_denied" ] && [ "$g_allowed" != "$g_denied" ]; then
  pass "the answer changed when the setting changed ($g_allowed -> $g_denied)"
elif [ -n "$g_allowed" ] && [ -n "$g_denied" ]; then
  fail "the answer did not change when the setting did (both '$g_allowed'): this is exactly the old defect"
fi

# The second path, ASSERTED: a program that asks perm_state and one that asks perm_granted are asking
# the same question, so the two answers must not disagree. They did once - permStateOf kept reading a
# permission that does not exist below 33 while permGranted had moved to the system setting.
case "$s_allowed" in
  granted) pass "with the setting on, perm_state agrees with perm_granted (both say granted)" ;;
  ERR*)    fail "perm_state answered '$s_allowed'" ;;
  "")      unproven "no state= line came back with the setting on" ;;
  *)       fail "perm_state says '$s_allowed' while perm_granted says '$g_allowed': the two paths read different state for notify" ;;
esac
case "$s_denied" in
  denied|denied_permanently) pass "with the setting off, perm_state agrees with perm_granted (both say $s_denied / false)" ;;
  ERR*)                      fail "perm_state answered '$s_denied'" ;;
  "")                        unproven "no state= line came back with the setting off" ;;
  *)                         fail "perm_state says '$s_denied' while perm_granted says '$g_denied': the two paths read different state for notify" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
