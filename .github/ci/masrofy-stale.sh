#!/bin/bash
# The two launches a person actually reaches, both with a previous session's chan_evt.txt still in the
# app's files directory:
#
#   update-first-launch  install the new build over the old one and open it once - what he does the moment
#                        the file arrives, with whatever log the old build left behind.
#   second-launch        open the app, leave it, open it again in the same session.
#
# Run 48486183244 proved the second arm on the unfixed tree: launch two drew frame 1, the tap reached the
# SurfaceView ("touch: surface got action=0 pointers=1"), and then thirty seconds with no "masrofy perf
# input" line and no frame. The same log shows "masrofy tap ms 533" at frame 1, before any touch was sent,
# so that launch had already consumed the previous session's four events - one wrong baseline explains both
# the events it invented and the tap it then ignored.
#
# Each arm asserts two things, from the app's own lines:
#   no phantom  - "masrofy tap ms" prints only when the program's touch poll returned something, so a launch
#                 must print none of it before a touch is sent in that launch.
#   tap acted   - after one real tap, it must print at least one and draw a frame above the one it had.
# Every assertion announces itself, and the script closes with how many ran against how many it expects.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PKG=com.moashraf.masrofy
SHOTS=${SHOTS:-shots}
APK=${APK:-}
mkdir -p "$SHOTS"
ASSERTED=0
EXPECTED=0
say() { echo "--- $*"; }
fail() { echo "::error::$1"; echo "assertions: ${ASSERTED:-0} ran, ${EXPECTED:-0} expected, stopped at the failure above"; adb logcat -d > "$SHOTS/logcat-stale-failure.txt" 2>&1 || true; exit 1; }
pass_line() { ASSERTED=$((ASSERTED+1)); echo "PASS $*"; }
log() { adb logcat -d 2>/dev/null | tr -d '\r'; }
count_of() { log | grep -cF -- "$1"; }
frames_max() { log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1; }
inputs_max() { log | grep -o 'masrofy perf input [0-9][0-9]*' | sed 's/.*input //' | sort -n | tail -1; }
wait_frames_above() { local i=0 f; while [ "$i" -lt "$2" ]; do f=$(frames_max); [ -n "$f" ] && [ "$f" -gt "$1" ] && return 0; sleep 1; i=$((i+1)); done; return 1; }

# The event file itself. The release APK is not debuggable, so run-as is out; a google_apis image answers
# adb root, and that is the only way to read the app's private files from the host.
EVT=/data/data/$PKG/files/chan_evt.txt
dump_evt() { # label
  local out
  out=$(adb shell "cat $EVT" 2>&1 | tr -d '\r')
  say "chan_evt.txt ($1): $(printf '%s' "$out" | wc -l) line(s)"
  printf '%s\n' "$out" | sed 's/^/    | /' | head -40
  printf '%s\n' "$out" > "$SHOTS/chan_evt_$1.txt"
}
dump_inputs() { say "input phase ($1): $(inputs_max) ms (masrofy perf input lines: $(count_of 'masrofy perf input'))"; }

assert_no_phantom() { # label
  EXPECTED=$((EXPECTED+1))
  local n; n=$(count_of 'masrofy tap ms'); n=${n:-0}
  if [ "$n" -eq 0 ]; then
    pass_line "no-phantom ($1): no input events consumed before a touch was sent in this launch (0 'masrofy tap ms' lines; input phase $(inputs_max) ms at frame $(frames_max))"
  else
    fail "$1: the program consumed input events before a touch was sent in this launch ($n 'masrofy tap ms' line(s), first: $(log | grep -m1 'masrofy tap ms' | sed 's/.*ruu *: //')): the previous session's events were replayed into this process"
  fi
}
# The wrapper empties the log at every activity start. If that ever silently no-ops again - the write
# dropped because dir was null, as it did on every launch until run 48488295256 - the log keeps the previous
# session's lines and nothing else says so. After one tap this launch has written exactly one tap's four
# lines, so any more than that is a previous session's events still in the file.
assert_log_starts_empty() { # label expected_lines
  EXPECTED=$((EXPECTED+1))
  local f="$SHOTS/chan_evt_$1-after-tap.txt" n
  n=$(grep -c . "$f" 2>/dev/null); n=${n:-0}
  if [ "$n" -eq "$2" ]; then
    pass_line "log-starts-empty ($1): after one tap the log holds $n line(s), this launch's own, so it started empty at the activity start"
  else
    fail "$1: after one tap the log holds $n line(s), not $2: a previous session's events are still in it, so the log did not start empty at the activity start"
  fi
}
assert_tap_acted() { # label frame_before
  EXPECTED=$((EXPECTED+1))
  local n; n=$(count_of 'masrofy tap ms'); n=${n:-0}
  if [ "$n" -ge 1 ] && [ "$(frames_max)" -gt "$2" ]; then
    pass_line "tap-acted ($1): the first real tap was consumed and drew frame $2 -> $(frames_max)"
  else
    fail "$1: the first real tap was not acted on (input events consumed: $n, frame $2 -> $(frames_max))"
  fi
}

tap() { # label -> the app's own touch line must appear
  local t0 i=0 t1
  t0=$(count_of 'touch: window raw=')
  adb shell input tap 540 300 >/dev/null 2>&1 || true
  while [ "$i" -lt 10 ]; do
    t1=$(count_of 'touch: window raw=')
    [ "${t1:-0}" -gt "$t0" ] && { say "$1: the tap reached the app (touch lines $t0 -> $t1)"; return 0; }
    sleep 1; i=$((i+1))
  done
  fail "$1: the tap never reached the app's window (touch lines $t0 -> ${t1:-0})"
}

arm() { # label - one cold launch of whatever is installed, then the two assertions
  local label=$1 F
  adb logcat -c || true
  adb shell am start -W -n "$COMP" > "$SHOTS/stale-$label.txt" 2>&1 || fail "$label: the launch failed"
  wait_frames_above 0 90 || fail "$label: the launch never drew a frame"
  F=$(frames_max)
  say "$label: drew frame $F before any touch; 'masrofy tap ms' lines $(count_of 'masrofy tap ms'); input phase $(inputs_max) ms"
  dump_evt "$label"
  dump_inputs "$label"
  assert_no_phantom "$label"
  tap "$label"
  wait_frames_above "$F" 30 || true
  assert_tap_acted "$label" "$F"
  dump_evt "$label-after-tap"
  assert_log_starts_empty "$label" 4
}

[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"
adb root >/dev/null 2>&1 || true
sleep 2
adb shell "cat $EVT" >/dev/null 2>&1 || say "warning: the app's private files are not readable on this image; the dumps below will say so"

# A known starting point: no package, so no leftover files.
adb uninstall "$PKG" >/dev/null 2>&1 || true
say "install $APK"
adb install -r "$APK" > "$SHOTS/stale-install.txt" 2>&1 || { cat "$SHOTS/stale-install.txt"; fail "the APK did not install"; }
COMP=$(adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$PKG" 2>/dev/null | tr -d '\r' | tail -1)
case "$COMP" in */*) ;; *) fail "could not resolve the launch activity of $PKG (got '$COMP')" ;; esac

# Baseline: a fresh install, so the first launch has no previous log to be confused by.
arm fresh-install

# Arm one, the one his device takes: the new build installed over the old one, with the old build's log
# still in files/, then one cold launch.
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
sleep 1
adb install -r "$APK" > "$SHOTS/stale-update.txt" 2>&1 || { cat "$SHOTS/stale-update.txt"; fail "the install over the top failed"; }
say "after installing over the top: $(adb shell "ls -l /data/data/$PKG/files/" 2>&1 | tr -d '\r' | tr '\n' ' ')"
dump_evt before_update_launch
arm update-first-launch

# Arm two: the same install, opened, left and opened again in one session.
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
sleep 2
dump_evt before_second_launch
arm second-launch

log > "$SHOTS/logcat-stale.txt" 2>&1 || true
echo "PASS stale: every launch that found a previous session's log drew without consuming input before a touch, and acted on its first real tap"
echo "assertions: $ASSERTED ran, $EXPECTED expected"
