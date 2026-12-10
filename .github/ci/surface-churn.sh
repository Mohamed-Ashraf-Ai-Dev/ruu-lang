#!/bin/bash
# The surface is created once and never taken away while the app is in steady state.
#
# This is a standing assertion, sourced by every Masrofy drive, because the defect it catches was
# invisible in every other signal for four nights. In run 48462176229 the wrapper re-applied its
# inset padding on every inset dispatch, the bottom inset alternated between 66 and 0, and each
# re-pad resized the SurfaceView, which destroyed and rebuilt its surface:
#   created 03:12:56.915  destroyed 03:12:58.554  created again 03:12:58.788
#   created again 03:13:00.496  destroyed 03:13:00.839  created again 03:13:09.741
#   destroyed 03:13:10.707
# Every frame assertion in that run passed while it happened. On a build that cannot bring EGL up
# again after a hand-off it is worse than waste: the app presents once, the surface goes away, and
# the screen holds a still picture with a live program behind it.
#
# So: created 1, destroyed 0, the program's own frame number still rising, and the inset padding
# applied once (the dispatch count is printed, so a report can say "N dispatches, 1 applied").
#
# Needs adb, PKG, and SHOTS. Its own helpers are prefixed sc_ so it cannot collide with the drive
# that sources it.

sc_log() { adb logcat -d 2>/dev/null | tr -d '\r'; }
sc_count() { sc_log | grep -cF -- "$1"; }
sc_say() { echo "--- $*"; }

sc_fail() {
  echo "::error::$1"
  if command -v adb >/dev/null 2>&1; then adb logcat -d > "${SHOTS:-.}/logcat-churn.txt" 2>&1 || true; fi
  exit 1
}

# "created N destroyed M" from the app's own last churn line.
sc_churn_created() { sc_log | grep -o 'surface churn: created [0-9][0-9]* destroyed [0-9][0-9]*' | tail -1 | awk '{print $4}'; }
sc_churn_destroyed() { sc_log | grep -o 'surface churn: created [0-9][0-9]* destroyed [0-9][0-9]*' | tail -1 | awk '{print $6}'; }
sc_frames() { sc_log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1; }
# The hand-off itself, from the gfx layer's own line: a surface the program is asked to present on
# after the first one. This is the assertion that does not depend on the counts happening to be
# right on a good day - the surface must not move at all once it exists.
sc_handoffs() { sc_log | grep -c 'gfx: surface replaced'; }

# A tap that lands on the app's window, not merely on the screen. Run 48477068365 (16 KB) had three
# taps that left no touch line at all - another window had focus - and a tap that never arrives is not
# evidence about the app. So: check what has focus, bring the app back if it is not it, tap, and only
# then ask whether the program drew.
sc_tap() { # x, y -> 0 when the app logged a touch
  local x=${1:-540} y=${2:-300} t0 t1 i try
  t0=$(sc_log | grep -c 'touch: window raw=')
  try=0
  while [ "$try" -lt 4 ]; do
    if ! adb shell dumpsys window 2>/dev/null | grep -m1 mCurrentFocus | grep -q "${PKG:-com.moashraf.masrofy}"; then
      sc_say "the app does not have focus ($(adb shell dumpsys window 2>/dev/null | grep -m1 mCurrentFocus | tr -d '\r')), bringing it to the front"
      adb shell am start -n "${PKG:-com.moashraf.masrofy}/dev.ruu.app0.MainActivity" >/dev/null 2>&1 || true
      sleep 2
    fi
    adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
    adb shell wm dismiss-keyguard >/dev/null 2>&1 || true
    if [ $((try % 2)) -eq 0 ]; then
      adb shell input tap "$x" "$y" >/dev/null 2>&1 || true
    else
      adb shell input touchscreen tap "$x" "$y" >/dev/null 2>&1 || true
    fi
    i=0
    while [ "$i" -lt 8 ]; do
      t1=$(sc_log | grep -c 'touch: window raw=')
      [ "${t1:-0}" -gt "$t0" ] && return 0
      sleep 1; i=$((i+1))
    done
    try=$((try+1))
  done
  return 1
}

assert_surface_stable() { # label, seconds
  local label=$1 secs=$2 c d f0 f1 disp applied ho i
  i=0
  while [ "$i" -lt 30 ]; do
    c=$(sc_churn_created)
    [ -n "$c" ] && break
    sleep 1; i=$((i+1))
  done
  [ -n "$c" ] || sc_fail "$label: the app never logged a surface churn line, so no surface was accounted for"
  d=$(sc_churn_destroyed); f0=$(sc_frames)
  sc_say "$label: steady state for $secs s, starting at created $c destroyed $d frame ${f0:-none}"
  sleep "$secs"
  c=$(sc_churn_created); d=$(sc_churn_destroyed); f1=$(sc_frames)
  disp=$(sc_log | grep -c 'insets dispatch #')
  applied=$(sc_log | grep -c 'insets applied #')
  sc_say "$label: after $secs s: created $c destroyed $d frame ${f1:-none}, inset dispatches $disp, applied $applied"
  [ "$c" = "1" ] || sc_fail "$label: the surface was created $c times in $secs s of steady state; a steady-state launch creates it once. A surface rebuilt on a timer drops frames, burns battery, and on a build that cannot bring EGL up again after a hand-off it stops presenting entirely"
  [ "$d" = "0" ] || sc_fail "$label: the surface was destroyed $d times in $secs s of steady state; nothing may take it away while the app is only running"
  # An idle canvas app presents nothing: with no input and nothing animating there is no frame to
  # draw, so "the frame number rose while it sat there" is not a property of a correct app. Run
  # 48467923447 failed on exactly that and the assertion was wrong, not the app: created 1 destroyed
  # 0, frame 1 the whole minute. Movement is proven the only way that means anything - a tap, then a
  # frame - and the two steps are asserted separately, because run 48470340082 showed a tap that
  # never reached the app at all (no touch line in the device log) being reported as an app that did
  # not draw. A tap that did not arrive is not evidence about the program.
  local t0 t1
  t0=$(sc_log | grep -c 'touch: window raw=')
  sc_tap "${SC_TAP_X:-540}" "${SC_TAP_Y:-300}" \
    || sc_fail "$label: four taps at ${SC_TAP_X:-540},${SC_TAP_Y:-300} never reached the app (touch lines $t0 -> $(sc_log | grep -c 'touch: window raw=')), so the input never got to the window and nothing about drawing was tested"
  t1=$(sc_log | grep -c 'touch: window raw=')
  i=0
  while [ "$i" -lt 15 ]; do
    f1=$(sc_frames)
    [ -n "$f1" ] && [ "$f1" -gt "${f0:-0}" ] && break
    sleep 1; i=$((i+1))
  done
  sc_say "$label: the tap reached the app (touch lines $t0 -> $t1), frame $f0 -> ${f1:-none}"
  [ -n "$f1" ] && [ "$f1" -gt "${f0:-0}" ] || sc_fail "$label: the app received the touch and drew no frame in 15 s (frame ${f0:-none} -> ${f1:-none}), so the picture is not moving under a finger"
  [ "$applied" = "1" ] || sc_fail "$label: the insets padding was applied $applied times ($disp dispatches); it must be applied once per instance, before the surface exists, with the rest counted and ignored
  ho=$(sc_handoffs)
  [ "$ho" = "1" ] || sc_fail "$label: the gfx layer was handed a surface $ho times in a launch nobody touched; it must be handed exactly one, because a hand-off is the event that a build without the EGL rebuild cannot survive and the event that reset the presented-frame count under the beat""
  echo "PASS surface: created 1, destroyed 0, one gfx hand-off, over $secs s idle, frame $f0 -> $f1 on a tap, inset dispatches $disp applied 1"
}
