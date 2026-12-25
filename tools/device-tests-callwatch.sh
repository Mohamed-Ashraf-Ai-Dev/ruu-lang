#!/bin/bash
# Device test: does a class-typed callback work? PhoneStateListener is a class, and the bridge's
# java.lang.reflect.Proxy path cannot extend a class, so the wrapper ships CallStateWatch, a
# subclass that posts one line into the bridge's own event buffer. examples/call-watch starts that
# watch, drains the buffer, and prints what arrived. This script answers the lane's three unproven
# questions with a log line each, and nothing more:
#
#   1. did onCallStateChanged fire at all?
#   2. which states arrived (IDLE / RINGING / OFFHOOK)?
#   3. did the number arrive - with READ_CALL_LOG granted, and as an empty string with it refused?
#
# Contract with the CI job (the same as tools/device-tests-lifecycle.sh):
#   - adb is on PATH and pointed at one booted device.
#   - the package under test is RUU_DEVICE_PACKAGE (RUU_PACKAGE, PACKAGE by hand); default
#     dev.ruu.callwatch. RUU_DEVICE_APK (or RUU_APK) names the APK to install first; without it an
#     installed package is used.
#   - evidence goes under $RUU_DEVICE_OUT/call-watch (or SHOTS_DIR, default shots-callwatch): one
#     logcat per round plus log.txt.
#   - RUU_CALL_NUMBER (default 15551234567) is the number the emulator dials in.
# Rules, in the order they decide a result:
#   - the emulator's own console is asked for a call before anything is built on it. If `adb emu gsm
#     call` does not answer, every one of the three questions is UNPROVEN, with the command and its
#     answer quoted, and the script exits 0: an image that cannot simulate a call has not failed the
#     wrapper, and a green here would mean nothing.
#   - a watch that does not start, a callback that never fires, or a number that is missing while
#     READ_CALL_LOG is granted, is a FAIL that names the line the program printed last.
#   - the number is read from the program's own line, not inferred: `call-watch: read ... number=` is
#     the value the listener was given.
# Exit status 1 if anything FAILed. Standing caveat: x86_64 emulator and the CI device job; a real
# ARM64 device was not tested, and the emulator's modem is a simulation of the telephony stack, not
# a network.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.callwatch"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
APK_IN="${RUU_DEVICE_APK:-${RUU_APK:-}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
NUMBER="${RUU_CALL_NUMBER:-15551234567}"
# How long the script waits for the program to start and for a line to appear. The defaults are the
# device lane's; a test that drives this script against a fake adb shortens them.
START_S="${RUU_CALL_START_S:-60}"
WAIT_S="${RUU_CALL_WAIT_S:-30}"
# How long to let the console command settle before reading the app back. The emulator needs a
# moment to actually change the call state; a fake adb does not.
PROBE_S="${RUU_CALL_PROBE_S:-3}"
if [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
elif [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/call-watch"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-device-XXXXXX")"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0; FAILS=0; UNPROVEN=0
say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
# An unproven assertion is not a pass: it is counted apart and the summary says so.
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN  $*"; }

app_running() { "$ADB" shell pidof "$PKG" >/dev/null 2>&1; }

LOGCAT_PIDS=()
cleanup() {
  for p in "${LOGCAT_PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done
}
trap cleanup EXIT

# start_app <logcat file>: force-stop, clear logcat, start the program stage, and stream logcat.
start_app() {
  local lc="$1"
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
  "$ADB" logcat -c >/dev/null 2>&1
  : > "$lc"
  "$ADB" logcat -v brief > "$lc" 2>/dev/null &
  LOGCAT_PIDS+=("$!")
  "$ADB" shell am start -W -n "$PKG/$ACTIVITY" --es ruu_mode program >>"$LOG" 2>&1
}

# wait_line <logcat file> <seconds> <extended regex>: 0 when the pattern appears, 1 on timeout.
wait_line() {
  local lc="$1" secs="$2" pat="$3" i=0
  while [ "$i" -lt $((secs * 4)) ]; do
    grep -aqE "$pat" "$lc" 2>/dev/null && return 0
    sleep 0.25; i=$((i + 1))
  done
  grep -aqE "$pat" "$lc" 2>/dev/null
}

# last_line <logcat file> <extended regex>: the last matching program line, for a FAIL to quote.
last_line() { grep -aE "$2" "$1" 2>/dev/null | tail -1 | tr -d '\r'; }

# first_line <logcat file> <extended regex>: the first matching program line. The callback line is
# quoted this way: the first call state is the one that answers "did it fire", and the last one is
# whatever the call ended on.
first_line() { grep -aE "$2" "$1" 2>/dev/null | head -1 | tr -d '\r'; }

say "== device-tests-callwatch: package $PKG, evidence in $SHOTS"
say "   standing caveat: x86_64 emulator and the CI device job; a real ARM64 device was not tested"

"$ADB" get-state >>"$LOG" 2>&1 || { fail "no device: adb get-state failed"; exit 1; }
if ! "$ADB" shell pm list packages 2>/dev/null | tr -d '\r' | grep -qx "package:$PKG"; then
  if [ -n "$APK_IN" ]; then
    "$ADB" install -r -t "$APK_IN" >>"$LOG" 2>&1 || { fail "could not install $APK_IN"; exit 1; }
  else
    fail "package $PKG is not installed and no RUU_DEVICE_APK was given: this script cannot build examples/call-watch itself"
    exit 1
  fi
fi

# ---------------------------------------------------------------------------------------------------
# 0. Ask the emulator's own console whether it can simulate a call, before anything is built on it.
#    A script written around an assumed console command measures nothing.
say "-- emulator console: adb emu gsm call $NUMBER"
probe="$("$ADB" emu gsm call "$NUMBER" 2>&1)"; probe_rc=$?
say "   exit $probe_rc, answer: ${probe:-<nothing>}"
sleep "$PROBE_S"
if ! "$ADB" emu gsm cancel "$NUMBER" >>"$LOG" 2>&1; then
  say "   adb emu gsm cancel answered non-zero (see log.txt)"
fi
sleep "$PROBE_S"
if [ "$probe_rc" -ne 0 ] || [ -z "$probe" ]; then
  unproven "call: the emulator console refused 'gsm call $NUMBER' (exit $probe_rc, answer: ${probe:-<nothing>}), so this image cannot simulate an incoming call and none of the three questions can be answered here"
  unproven "call: onCallStateChanged fired - no call was placed, so nothing can be said about it"
  unproven "call: which states arrived - no call was placed"
  unproven "call: the number with READ_CALL_LOG granted and refused - no call was placed"
  say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"
  exit 0
fi

# ---------------------------------------------------------------------------------------------------
# 1. READ_CALL_LOG granted: the callback, the states, and the number.
say "-- round 1: READ_PHONE_STATE and READ_CALL_LOG granted"
LC1="$SHOTS/logcat-granted.txt"
for perm in android.permission.READ_PHONE_STATE android.permission.READ_CALL_LOG; do
  if "$ADB" shell pm grant "$PKG" "$perm" >>"$LOG" 2>&1; then
    pass "grant: $perm"
  else
    fail "grant: $perm was refused, so this round cannot run (the build derives it from channel::call_watch; see log.txt)"
  fi
done
if "$ADB" shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r' | grep -q 'android.permission.READ_CALL_LOG'; then
  pass "manifest: the APK declares READ_CALL_LOG (the build derived it from the program's own call to channel::call_watch)"
else
  fail "manifest: the APK does not declare READ_CALL_LOG, so the derivation from channel::call_watch is missing on this build"
fi

start_app "$LC1"
if wait_line "$LC1" "$START_S" 'call-watch: watch ok'; then
  watch_line="$(last_line "$LC1" 'call-watch: watch ok')"
  pass "watch: ${watch_line#*call-watch: }"
  numbers=$(printf '%s' "$watch_line" | sed -n 's/.*numbers=\([0-9-]*\).*/\1/p')
  if [ "${numbers:-}" = "1" ]; then
    pass "watch: the listener is receiving numbers (numbers=1 with READ_CALL_LOG granted)"
  else
    fail "watch: the reply says numbers=${numbers:-<absent>} with READ_CALL_LOG granted, so the listener was built without number delivery (line: $watch_line)"
  fi
elif wait_line "$LC1" 1 'call-watch: watch FAIL'; then
  fail "watch: $(last_line "$LC1" 'call-watch: watch FAIL')"
else
  fail "watch: no answer in ${START_S}s; the program's last line was '$(last_line "$LC1" 'call-watch:')'"
fi

say "-- firing adb emu gsm call $NUMBER"
"$ADB" emu gsm call "$NUMBER" >>"$LOG" 2>&1
if wait_line "$LC1" "$WAIT_S" 'call-watch: event .*onCallStateChanged'; then
  fired="$(first_line "$LC1" 'call-watch: event .*onCallStateChanged')"
  pass "callback: onCallStateChanged fired (${fired#*call-watch: })"
else
  fail "callback: no onCallStateChanged line within ${WAIT_S}s of the call; the program's last line was '$(last_line "$LC1" 'call-watch:')'"
fi

STATES_SEEN=""
for want in "sringing RINGING" "soffhook OFFHOOK" "sidle IDLE"; do
  st="${want%% *}"; nm="${want##* }"
  if [ "$st" = "soffhook" ]; then
    say "-- answering the call: adb emu gsm accept $NUMBER"
    "$ADB" emu gsm accept "$NUMBER" >>"$LOG" 2>&1
  elif [ "$st" = "sidle" ]; then
    say "-- ending the call: adb emu gsm cancel $NUMBER"
    "$ADB" emu gsm cancel "$NUMBER" >>"$LOG" 2>&1
  fi
  if wait_line "$LC1" "$WAIT_S" "call-watch: state $st "; then
    pass "state: $st ($nm) arrived"
    STATES_SEEN="$STATES_SEEN $st"
  else
    unproven "state: $st ($nm) did not arrive on this image; the states that did arrive were:$(grep -aoE 'call-watch: state s[a-z]+' "$LC1" 2>/dev/null | sed 's/.*state //' | tr '\n' ' ')"
  fi
done

num_granted="$(grep -aE 'call-watch: read ' "$LC1" 2>/dev/null | sed -n 's/.*number=\([^ ]*\) age_ms=.*/\1/p' | grep -v '^$' | tail -1)"
if [ -n "$num_granted" ]; then
  if [ "$num_granted" = "$NUMBER" ]; then
    pass "number: the listener was given $num_granted with READ_CALL_LOG granted"
  else
    fail "number: the listener was given '$num_granted' with READ_CALL_LOG granted and the emulator dialled $NUMBER"
  fi
else
  fail "number: no read line carried a number with READ_CALL_LOG granted; last read line was '$(last_line "$LC1" 'call-watch: read ')'"
fi
if app_running; then
  pass "alive: the program process is still running at the end of round 1"
else
  fail "alive: the program process is gone at the end of round 1; its last line was '$(last_line "$LC1" 'call-watch:')'"
fi

# ---------------------------------------------------------------------------------------------------
# 2. READ_CALL_LOG refused: the callback still fires, and the number is an empty string.
say "-- round 2: READ_CALL_LOG refused"
LC2="$SHOTS/logcat-refused.txt"
if "$ADB" shell pm revoke "$PKG" android.permission.READ_CALL_LOG >>"$LOG" 2>&1; then
  pass "revoke: READ_CALL_LOG is no longer granted"
else
  fail "revoke: pm revoke READ_CALL_LOG failed, so this round cannot show the refused case (see log.txt)"
fi
start_app "$LC2"
if wait_line "$LC2" "$START_S" 'call-watch: watch ok'; then
  watch_line2="$(last_line "$LC2" 'call-watch: watch ok')"
  pass "watch: ${watch_line2#*call-watch: }"
  numbers2=$(printf '%s' "$watch_line2" | sed -n 's/.*numbers=\([0-9-]*\).*/\1/p')
  if [ "${numbers2:-}" = "0" ]; then
    pass "watch: the listener is not receiving numbers (numbers=0 with READ_CALL_LOG refused)"
  else
    fail "watch: the reply says numbers=${numbers2:-<absent>} with READ_CALL_LOG refused (line: $watch_line2)"
  fi
else
  fail "watch: no answer in ${START_S}s with READ_CALL_LOG refused; the program's last line was '$(last_line "$LC2" 'call-watch:')'"
fi

say "-- firing adb emu gsm call $NUMBER with READ_CALL_LOG refused"
"$ADB" emu gsm call "$NUMBER" >>"$LOG" 2>&1
if wait_line "$LC2" "$WAIT_S" 'call-watch: event .*onCallStateChanged'; then
  pass "callback: onCallStateChanged fired with READ_CALL_LOG refused ($(last_line "$LC2" 'call-watch: event .*onCallStateChanged' | sed 's/.*call-watch: //'))"
else
  fail "callback: no onCallStateChanged line within ${WAIT_S}s of the call with READ_CALL_LOG refused; last line '$(last_line "$LC2" 'call-watch:')'"
fi
sleep "$PROBE_S"
read_lines2="$(grep -acE 'call-watch: read ' "$LC2" 2>/dev/null)"
if [ "${read_lines2:-0}" -gt 0 ]; then
  if grep -aE 'call-watch: read ' "$LC2" | grep -q 'number= ' ; then
    pass "number: with READ_CALL_LOG refused the listener was given an empty string ($(last_line "$LC2" 'call-watch: read ' | sed 's/.*call-watch: //'))"
  else
    fail "number: with READ_CALL_LOG refused a read line carried a value: '$(last_line "$LC2" 'call-watch: read ')'"
  fi
else
  fail "number: no read line at all in round 2, so the refused case was not measured; last line '$(last_line "$LC2" 'call-watch:')'"
fi
"$ADB" emu gsm cancel "$NUMBER" >>"$LOG" 2>&1
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1

# ---------------------------------------------------------------------------------------------------
# The three answers, one line each, so the run can be read without the checks above.
say "== answers:"
fired_show="${fired:-<never>}"; fired_show="${fired_show##*call-watch: }"
say "   onCallStateChanged fired: ${fired_show}"
say "   states that arrived:${STATES_SEEN:- none}"
say "   number granted='${num_granted:-<none>}' refused='$(grep -aE 'call-watch: read ' "$LC2" 2>/dev/null | sed -n 's/.*number=\([^ ]*\) age_ms=.*/\1/p' | tail -1)'"
say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
