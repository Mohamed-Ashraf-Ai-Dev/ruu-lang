#!/bin/bash
# Device test for net:: TLS from inside an Android build: one handshake, and bytes that came back
# over it.
#
# Contract with the CI job (and with anyone running it by hand):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.tls. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in tls/.
#   - the device needs a network and a DNS resolver, and the app needs example.com to be reachable.
#
# What this proves, and how it cannot pass for the wrong reason:
#   The app makes one request over https:// to example.com and one over plain http:// to the same
#   host on port 443. It writes a fact per line into files/tls.txt and saves the TLS body into
#   files/tls_body.txt. The assertions are on those, never on a log line:
#     - the TLS request came back with a body of more than zero bytes;
#     - that body is the page, i.e. it contains "Example Domain", which is the control against a
#       build whose TLS quietly degraded to plaintext: a plaintext request to a TLS port does not
#       come back with the page;
#     - the plaintext probe did not come back with the page either.
#   A run where TLS fell back to plaintext fails the second assertion, not the first.
#
# What it cannot prove: anything about the certificate store beyond "the system anchors were used",
# or a real device's network stack. It also proves nothing about a tcp_* or wss:// path, and the
# earlier version of this line said those "have their own tests", which was wrong about the second
# one: tests/net_tcp.test.js and tests/wss.test.js are HOST tests, and no device script makes a
# WebSocket assertion. WebSocket is unproven on a device. Proving it needs a WebSocket server the
# emulator can reach, and standing one up inside CI without a paid service or a public endpoint
# that can break has not been done. Read a green run here as HTTPS on a device and as nothing at
# all about WebSocket.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.tls"
EXPECT_MARKER="${RUU_TLS_MARKER:-Example Domain}"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/tls"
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
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/android-tls"
  say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
  exit 0
fi

say "== launching $PKG"
"$ADB" shell am force-stop "$PKG" >>"$LOG" 2>&1 || true
"$ADB" logcat -c >>"$LOG" 2>&1 || true
"$ADB" shell am start -n "$PKG/$ACTIVITY" >>"$LOG" 2>&1 || true

# The app writes "done" as its last line, so waiting for that line is waiting for the answer, not
# for a fixed sleep that a slow emulator can outlast.
report=""
i=0
while [ "$i" -lt $((WAIT_S * 2)) ]; do
  report=$("$ADB" shell run-as "$PKG" cat files/tls.txt 2>/dev/null | tr -d '\r')
  case "$report" in *done*) break ;; esac
  i=$((i + 1))
  sleep 0.5
done
printf '%s\n' "$report" > "$SHOTS/tls.txt"
"$ADB" shell run-as "$PKG" cat files/tls_body.txt > "$SHOTS/tls_body.txt" 2>>"$LOG" || true
"$ADB" shell run-as "$PKG" cat files/plain_body.txt > "$SHOTS/plain_body.txt" 2>>"$LOG" || true
"$ADB" logcat -d -s ruu:I > "$SHOTS/logcat.txt" 2>>"$LOG" || true

if [ -z "$report" ]; then
  fail "the app wrote no files/tls.txt within ${WAIT_S}s, so it never reached the request"
else
  case "$report" in
    *done*) : ;;
    *) fail "the app did not finish: its last line is not 'done' (see tls.txt)" ;;
  esac
fi

tls_err=$(printf '%s\n' "$report" | sed -n 's/^tls_err //p' | head -1)
tls_ok=$(printf '%s\n' "$report" | sed -n 's/^tls_ok bytes=//p' | head -1)
if [ -n "$tls_err" ]; then
  fail "the TLS request failed inside the app: $tls_err"
elif [ -z "$tls_ok" ]; then
  fail "the app reported no tls_ok line, so the TLS request never came back"
elif [ "$tls_ok" -le 0 ] 2>/dev/null; then
  fail "the TLS request came back with $tls_ok bytes, which is not a body"
else
  pass "the TLS request came back over the handshake with $tls_ok bytes"
fi

if grep -qF "$EXPECT_MARKER" "$SHOTS/tls_body.txt" 2>/dev/null; then
  pass "the body is the page the app asked for (contains '$EXPECT_MARKER')"
else
  fail "the TLS body does not contain '$EXPECT_MARKER', so what came back is not the page: the request did not complete over TLS as an HTTP response"
fi

if grep -qF "$EXPECT_MARKER" "$SHOTS/plain_body.txt" 2>/dev/null; then
  fail "the plaintext request to port 443 came back with the page, which means something answered it in the clear"
else
  pass "the plaintext request to the TLS port returned no page, as it must"
fi

say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
