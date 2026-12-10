#!/bin/bash
# Device test for the direct network primitive: one HTTPS request through Android's own TLS provider,
# and one foreground hold that really starts the wrapper's service.
#
# Contract with the CI job (and with anyone running it by hand):
#   - adb is on PATH and already pointed at a booted device or emulator.
#   - the APK under test was built from examples/android-net with the package dev.ruu.net and is
#     installed:
#         RUU_ECJ=... RUU_ZIG=... node bin/ruu.js build android examples/android-net/main.ruu \
#           --package=dev.ruu.net --version-code=1 --out=build/net
#         adb install -r build/net/dev.ruu.net-debug.apk
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.net. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in net/.
#     That includes the app's own wrapper log, files/alarm_log.txt, which is the only place a failed
#     service start or a refused wake lock says why: Android itself logs neither. It also includes
#     net/logcat.txt, the app's own logcat for the run: the wrapper log says what WorkService did,
#     and logcat is where the system says what it did to the service (a foreground start it refused,
#     a stop the app never asked for). A service the system destroyed and one the app stopped read
#     the same in the wrapper log alone.
#   - the device needs a network and a DNS resolver, and example.com must be reachable.
#
# What this proves, and how it cannot pass for the wrong reason:
#   The app asks for the hold, makes one GET to https://example.com/, and releases the hold. It
#   writes a fact per line into files/net.txt and saves the reply body into files/net_body.txt. The
#   assertions are on those, never on a log line:
#     - the hold answered "running", so the foreground service started (a failed start is silent on
#       Android: the app just dies later with the screen off);
#     - the request answered status 200 with a body and at least one header;
#     - the body is the page, i.e. it contains "Example Domain". That is the control against a build
#       whose TLS did not really run: an error page or an empty body fails here;
#     - the hold then released to "stopped".
#   The count is printed to the job's output and to logcat (tag RuuNet), so a job that only keeps
#   logcat still has the verdict.
#
# What it cannot prove: WebSocket framing on a real radio (wss:// needs a server this suite does not
# ship), the service surviving a real doze cycle, or behaviour behind a captive portal.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.net"
EXPECT_MARKER="${RUU_NET_MARKER:-Example Domain}"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/net"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-net"; fi
WAIT_S="${RUU_WAIT_S:-60}"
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
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/android-net"
  say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
  exit 0
fi

say "== launching $PKG"
"$ADB" shell am force-stop "$PKG" >>"$LOG" 2>&1 || true
"$ADB" logcat -c >>"$LOG" 2>&1 || true
# The app's own logcat, streamed for exactly this run and stopped once the app has answered.
"$ADB" logcat -v brief > "$SHOTS/logcat.txt" 2>/dev/null &
LC_PID=$!
"$ADB" shell am start -n "$PKG/$ACTIVITY" >>"$LOG" 2>&1 || true

# The app writes "done" as its last line, so waiting for that line is waiting for the answer, not for
# a fixed sleep a slow emulator can outlast.
report=""
i=0
while [ "$i" -lt $((WAIT_S * 2)) ]; do
  report=$("$ADB" shell run-as "$PKG" cat files/net.txt 2>/dev/null | tr -d '\r')
  case "$report" in *done*) break ;; esac
  i=$((i + 1))
  sleep 0.5
done
printf '%s\n' "$report" > "$SHOTS/net.txt"
"$ADB" shell run-as "$PKG" cat files/net_body.txt > "$SHOTS/net_body.txt" 2>>"$LOG" || true
# The wrapper's own log for this app. A failure here has to name what happened, and the alarm log is
# where WorkService writes "fsvc start", "hold lock-failed <exception>" and "fsvc stop". Without it a
# refused wake lock and a service that never started are the same sentence in the report.
"$ADB" shell run-as "$PKG" cat files/alarm_log.txt > "$SHOTS/alarm_log.txt" 2>>"$LOG" || true
# Stop the logcat stream now that the run is over, so the file holds this launch and nothing after it.
if [ -n "${LC_PID:-}" ]; then kill "$LC_PID" 2>/dev/null || true; wait "$LC_PID" 2>/dev/null || true; fi
if [ -s "$SHOTS/logcat.txt" ]; then say "== logcat for $PKG: $(wc -l < "$SHOTS/logcat.txt") lines in net/logcat.txt"; fi

has() { printf '%s\n' "$report" | grep -qF -- "$1"; }
# The last few wrapper log lines about the hold, for the failure message. Empty when the log is
# missing, which is itself worth seeing in the report.
wrapper_lines() {
  if [ ! -s "$SHOTS/alarm_log.txt" ]; then printf 'no wrapper log'; return; fi
  printf '%s' "$(grep -E 'fsvc|hold|wake' "$SHOTS/alarm_log.txt" 2>/dev/null | tail -3 | tr '\n' ';')"
}
field() { printf '%s\n' "$report" | sed -n "s/.*$1=\([0-9][0-9]*\).*/\1/p" | head -1; }

case "$report" in
  *done*) pass "the app finished and wrote done" ;;
  *) fail "the app did not finish in ${WAIT_S}s (files/net.txt: $(printf '%s' "$report" | tr '\n' '|'))" ;;
esac

if has "hold running"; then pass "the foreground hold started (service answered running)"
elif has "hold_err"; then fail "the hold failed: $(printf '%s' "$report" | grep -m1 'hold_err') [wrapper: $(wrapper_lines)]"
elif has "hold stopped"; then fail "the hold answered stopped [wrapper: $(wrapper_lines)]"
else fail "the hold did not answer: $(printf '%s' "$report" | grep -m1 'hold' || echo 'no hold line') [wrapper: $(wrapper_lines)]"
fi

if has "https status=200"; then pass "https answered 200 through the platform's TLS"
else fail "https did not answer 200: $(printf '%s' "$report" | grep -m1 'https' || echo 'no https line')"
fi

bytes="$(field bytes)"; bytes="${bytes:-0}"
if [ "$bytes" -gt 0 ]; then pass "the reply carried a body of $bytes bytes"
else fail "the reply body was empty"; fi

headers="$(field headers)"; headers="${headers:-0}"
if [ "$headers" -gt 0 ]; then pass "the reply carried $headers bytes of headers"
else fail "the reply carried no headers"; fi

if grep -qF -- "$EXPECT_MARKER" "$SHOTS/net_body.txt" 2>/dev/null; then
  pass "the body is the page it asked for (contains \"$EXPECT_MARKER\")"
else
  fail "the body is not the page: no \"$EXPECT_MARKER\" in the saved reply"
fi

if has "release stopped"; then pass "the hold released and the service stopped"
elif has "release_err"; then fail "the release failed: $(printf '%s' "$report" | grep -m1 'release_err') [wrapper: $(wrapper_lines)]"
else fail "the hold did not release: $(printf '%s' "$report" | grep -m1 'release' || echo 'no release line') [wrapper: $(wrapper_lines)]"
fi

SUMMARY="== $PASSES passed, $FAILS failed, $SKIPS skipped"
say "$SUMMARY"
"$ADB" shell log -t RuuNet "$SUMMARY" >>"$LOG" 2>&1 || true
[ "$FAILS" -eq 0 ] || exit 1
exit 0
