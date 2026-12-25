#!/bin/bash
# Device test for text to speech: what the engine answers, including "there is no engine here".
#
# channel::speak hands text to the platform's TextToSpeech and reports the queue depth; speak_state
# says ready, initializing or unavailable; speak_stop stops it. An emulator image may have no speech
# engine, and that is a RESULT - this row reports UNPROVEN with the platform's own reason rather than
# going green, because a check that cannot run must not look like one that ran.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.ttsprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in tts/.
#
# WHAT IT CANNOT PROVE: that a phone made a sound. It proves the engine bound, accepted the text and
# reported its queue - or names the reason it could not.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.ttsprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/tts"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-tts"; fi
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
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'state_before=\|speak=\|state_after=\|stop='; } || true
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
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/tts-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no speech call ran"
  verdict; exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "stop=" "$WAIT_S"; then
  unproven "the program never printed stop=, so the speech calls did not finish"
  verdict; exit 1
fi
p="$(payload)"; printf '%s\n' "$p" | tee -a "$LOG"
before=$(field state_before "$p"); speak=$(field speak "$p"); after=$(field state_after "$p"); stop=$(field stop "$p")
say "== what the program printed: state_before=$before speak=$speak state_after=$after stop=$stop"

case "$before" in
  ready)        pass "the speech engine was ready before the call" ;;
  initializing) pass "the speech engine was still initialising, which is the platform's answer and not a failure" ;;
  unavailable)  unproven "the platform reports no speech engine (state_before=unavailable), so nothing could be spoken here" ;;
  *)            fail "speak_state answered '$before'" ;;
esac

case "$speak" in
  spoken\ *) pass "the engine accepted the text and reported $speak" ;;
  *no_engine*|*unavailable*|*not_supported*|*unsupported*)
             unproven "this image has no speech engine: $speak" ;;
  ERR*)      fail "speak answered '$speak'" ;;
  *)         fail "speak answered '$speak'" ;;
esac

case "$after" in
  ready|initializing) pass "the engine's state after the call is '$after'" ;;
  unavailable)        say "   the engine became unavailable after the call" ;;
  *)                  fail "speak_state after the call answered '$after'" ;;
esac

case "$stop" in
  true)  pass "speak_stop answered true" ;;
  false) fail "speak_stop answered false" ;;
  ERR*)  say "   speak_stop answered '$stop' (no engine to stop)" ;;
  *)     fail "speak_stop answered '$stop'" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
