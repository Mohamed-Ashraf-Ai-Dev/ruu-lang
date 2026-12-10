#!/bin/bash
# The negative control for the two assertions this work rests on: that a surface handed to the gfx
# layer a second time is caught, and that a tap which draws nothing after the surface comes back is
# caught. An assertion that has silently not been running looks exactly like an assertion that passes,
# so each of these is shown failing before its green is worth anything.
#
# Part A runs the real assertion out of surface-churn.sh against a log that describes a churned
# surface: two "gfx: surface replaced" lines in a launch nobody touched. Nothing here re-implements
# the assertion; the fixture is fed to the same function the drives call, and the run fails unless
# that function refuses the fixture and prints its red line.
#
# Part B runs the real thing on the APK this run built: a tap that draws, then HOME and a relaunch
# (the surface handed back to a live program), then a tap that has to draw again. On a tree without
# the EGL rebuild after a hand-off the second tap draws nothing, and that is the line this run prints.
#
# Both use only log lines the oldest tree has ("masrofy frame N", "touch: window raw="), so the same
# script is a fair control on his build and on the fixed one.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

HERE=$(cd "$(dirname "$0")" && pwd)
PKG=com.moashraf.masrofy
SHOTS=${SHOTS:-shots}
APK=${APK:-}
mkdir -p "$SHOTS"
say() { echo "--- $*"; }
fail() { echo "::error::$1"; adb logcat -d > "$SHOTS/logcat-control-failure.txt" 2>&1 || true; exit 1; }

# ------------------------------------------------------------------ part A: the fixture control
FX=$(mktemp -d)
TAP_FLAG="$FX/tapped"
cat > "$FX/before.txt" <<'LOG'
12-10 05:00:00.000  1000  1000 I ruu     : surface churn: created 1 destroyed 0
12-10 05:00:00.100  1000  1000 I ruu     : insets applied #1 l=0 t=136 r=0 b=66 after 2 dispatches, 851 ms after onCreate (the first report carried a real inset)
12-10 05:00:00.150  1000  1000 I ruu     : gfx: surface replaced
12-10 05:00:00.200  1000  1000 I ruu     : masrofy frame 1
12-10 05:00:00.250  1000  1000 I ruu     : gfx: surface replaced
LOG
cat > "$FX/after.txt" <<'LOG'
12-10 05:00:00.000  1000  1000 I ruu     : surface churn: created 1 destroyed 0
12-10 05:00:00.100  1000  1000 I ruu     : insets applied #1 l=0 t=136 r=0 b=66 after 2 dispatches, 851 ms after onCreate (the first report carried a real inset)
12-10 05:00:00.150  1000  1000 I ruu     : gfx: surface replaced
12-10 05:00:00.200  1000  1000 I ruu     : masrofy frame 1
12-10 05:00:00.250  1000  1000 I ruu     : gfx: surface replaced
12-10 05:00:01.000  1000  1000 I ruu     : touch: window raw=0 masked=0 pointers=1 index=0 plan=[down 0]
12-10 05:00:01.100  1000  1000 I ruu     : masrofy frame 2
LOG
# The same surface-churn.sh the drives source, with only its inputs replaced: the log, and a tap that
# records that it happened instead of touching a device.
. "$HERE/surface-churn.sh"
sc_log() { if [ -f "$TAP_FLAG" ]; then cat "$FX/after.txt"; else cat "$FX/before.txt"; fi; }
sc_tap() { : > "$TAP_FLAG"; return 0; }
say "control A: feeding surface-churn.sh a log with two hand-offs in a launch nobody touched"
if OUT=$( ( assert_surface_stable "control fixture" 0 ) 2>&1 ); then
  fail "control A did not fire: the surface-churn assertion accepted a log with two 'gfx: surface replaced' lines in an untouched launch. The assertion is not doing anything, and every green it has produced is meaningless. Its output was: $OUT"
fi
printf '%s\n' "$OUT" > "$SHOTS/control-A.txt"
say "control A fired as it must: $(printf '%s\n' "$OUT" | grep -F '::error::' | head -1)"
rm -rf "$FX"

# ------------------------------------------------------------------ part B: the live control
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"
say "install $APK"
adb logcat -c || true
adb install -r "$APK" > "$SHOTS/control-install.txt" 2>&1 || { cat "$SHOTS/control-install.txt"; fail "the APK did not install"; }
COMP=$(adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$PKG" 2>/dev/null | tr -d '\r' | tail -1)
case "$COMP" in */*) ;; *) fail "could not resolve the launch activity of $PKG (got '$COMP')" ;; esac
log() { adb logcat -d 2>/dev/null | tr -d '\r'; }
count_of() { log | grep -cF -- "$1"; }
frames_max() { log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1; }
wait_frames_above() { # n, seconds
  local i=0 f
  while [ "$i" -lt "$2" ]; do
    f=$(frames_max); [ -n "$f" ] && [ "$f" -gt "$1" ] && return 0
    sleep 1; i=$((i+1))
  done
  return 1
}
# A tap that has to land on the app's window: bring it to the front first, then tap, then require the
# app's own touch line. A tap that never arrived is not an app that did not draw.
tap_and_see() { # label
  local t0 t1 i=0
  t0=$(count_of 'touch: window raw=')
  adb shell am start -n "$COMP" >/dev/null 2>&1 || true
  sleep 2
  adb shell input tap 540 300 >/dev/null 2>&1 || true
  while [ "$i" -lt 8 ]; do
    t1=$(count_of 'touch: window raw=')
    [ "${t1:-0}" -gt "$t0" ] && { say "$1: the tap reached the app (touch lines $t0 -> $t1)"; return 0; }
    sleep 1; i=$((i+1))
  done
  fail "$1: the tap never reached the app's window (touch lines $t0 -> ${t1:-0}), so this says nothing about drawing"
}

# Control B is repeated: the failure is intermittent (his build acted on a tap when the surface was
# handed over once and drew nothing when it was handed over twice), so one green attempt says nothing.
# Every attempt that draws after the hand-off is recorded, the first attempt that does not is the red
# this control exists to produce, and a run where no attempt goes red says INCONCLUSIVE rather than
# letting a green stand for "his build was fine".
ATTEMPTS=${CONTROL_ATTEMPTS:-4}
n=0
while [ "$n" -lt "$ATTEMPTS" ]; do
  n=$((n+1))
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  adb logcat -c || true
  adb shell am start -W -n "$COMP" > "$SHOTS/control-launch-$n.txt" 2>&1 || { cat "$SHOTS/control-launch-$n.txt"; fail "attempt $n: am start failed"; }
  wait_frames_above 0 90 || fail "attempt $n: the app never drew a first frame"
  F0=$(frames_max)
  tap_and_see "attempt $n, before the hand-off"
  wait_frames_above "$F0" 30 \
    || fail "attempt $n, before the hand-off: the app drew no frame above $F0 after a tap that reached it, so the first launch is already frozen and the rest of this attempt proves nothing"
  F1=$(frames_max)
  say "attempt $n: a tap drew frame $F0 -> $F1"

  # The surface taken away and handed back to a live program: leave the app and come back. No forced
  # activity destruction and no flags - this is the route a person takes, and the one his build died on.
  adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  sleep 4
  adb shell am start -n "$COMP" > "$SHOTS/control-relaunch-$n.txt" 2>&1 || true
  sleep 4
  say "attempt $n: relaunched ($(tr -d '\r' < "$SHOTS/control-relaunch-$n.txt" | tail -1))"
  tap_and_see "attempt $n, after the hand-off"
  # What the log can say about the hand-off on this tree: the fixed tree counts it, his tree predates
  # the counter, so its surface creations are counted instead and the report says which was used.
  HO=$(count_of 'gfx: surface replaced')
  SC=$(count_of 'surface created')
  say "attempt $n: gfx hand-offs in the log $HO, surface-created lines $SC"
  if wait_frames_above "$F1" 30; then
    say "attempt $n passed: a tap drew frame $F1 -> $(frames_max) after the surface was handed back"
    continue
  fi
  fail "control B: the app received the touch after the surface was handed back and drew no frame in 30 s (frame $F1 -> $(frames_max)) on attempt $n of $ATTEMPTS (gfx hand-offs $HO, surface-created lines $SC). This is the frozen-after-hand-off failure, and it is what this assertion exists to catch"
done
say "control B: $ATTEMPTS attempts, no red"
echo "::error::control B: $ATTEMPTS attempts and the app drew after the surface was handed back every time, so the intermittent failure this control exists for was NOT reproduced. That is INCONCLUSIVE, not a pass - report it with the hand-off counts above, never as 'the build was fine'"
exit 1
