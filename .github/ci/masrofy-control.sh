#!/bin/bash
# Negative controls for the surface and tap assertions, ON THE DEVICE.
#
# The host-side controls for the two counts the surface assertion rests on are in
# surface-churn-selftest.sh and run as their own job on every dispatch. What that job cannot show is
# whether the assertion would notice a real app that never comes back after a hand-off: a crafted log
# proves the counter, not the device. So this is the device control, and it needs two APKs.
#
#   the delivered APK   cold launch, tap, HOME, relaunch, tap. It has to draw a frame on the surface it is
#                       handed back, or the sequence below is one nothing passes and the control is vacuous.
#   the control APK     the same tree with ONE line added to the runtime: ruu_gfx_egl_up returns 0 once a
#                       surface has been destroyed, so the app comes back to a window it never brings EGL
#                       up for. That is the defect the assertion exists for. It has to draw NOTHING after
#                       the hand-off and stay alive; if it draws, the assertion has gone quiet and this
#                       script fails instead of passing.
#
# Run 48486183244 is the shape of the defect on a real tree: launch two drew frame 1, the tap reached the
# SurfaceView, and then thirty seconds with no perf line and no frame.
#
# usage: CONTROL_APK=<apk with the flip> APK=<delivered apk> bash .github/ci/masrofy-control.sh
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

PKG=com.moashraf.masrofy
CTL_PKG=com.moashraf.masrofy.noegl
SHOTS=${SHOTS:-shots}
APK=${APK:-}
CONTROL_APK=${CONTROL_APK:-}
mkdir -p "$SHOTS"
ASSERTED=0
EXPECTED=0
say() { echo "--- $*"; }
fail() {
  echo "::error::$1"
  echo "assertions: ${ASSERTED:-0} ran, ${EXPECTED:-0} expected, stopped at the failure above"
  adbt logcat -d > "$SHOTS/logcat-control-failure.txt" 2>&1 || true
  exit 1
}
pass_line() { ASSERTED=$((ASSERTED+1)); echo "PASS $*"; }
log() { adbt logcat -d 2>/dev/null | tr -d '\r'; }
count_of() { log | grep -cF -- "$1"; }
frames_max() { local f; f=$(log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1); echo "${f:-0}"; }
wait_frames_above() { # above, seconds
  local i=0 f
  while [ "$i" -lt "$2" ]; do
    f=$(frames_max)
    [ "$f" -gt "$1" ] && return 0
    sleep 1; i=$((i+1))
  done
  return 1
}
app_instances() { log | grep -cE ' [IWEF] ruu +: onCreate start$'; }
wait_app_instance() { local i=0; while [ "$i" -lt "$1" ]; do [ "$(app_instances)" -ge 1 ] && return 0; sleep 1; i=$((i+1)); done; return 1; }
clear_log() {
  local i=0
  adbt logcat -c || true
  # The clear can silently no-op, so it is repeated until the buffer holds no app activity start.
  while [ "$i" -lt 5 ]; do
    [ "$(app_instances)" -eq 0 ] && break
    adbt logcat -c || true
    sleep 1; i=$((i+1))
  done
  say "the log buffer holds $(app_instances) app activity start(s) before this launch"
}
# tap LABEL [required]. On the delivered arm the tap has to reach the window, or the sequence is one
# nothing can pass. On the control arm it does not: the question there is only whether a frame was drawn,
# and a touch that never arrives must not be reported as a failure of the control.
tap() { # label, required
  local t0 t1 i=0
  t0=$(count_of 'touch: window raw=')
  adbt shell input tap 540 300 >/dev/null 2>&1 || true
  while [ "$i" -lt 10 ]; do
    t1=$(count_of 'touch: window raw=')
    [ "${t1:-0}" -gt "${t0:-0}" ] && { say "$1: the tap reached the app (touch lines $t0 -> $t1)"; return 0; }
    sleep 1; i=$((i+1))
  done
  if [ "${2:-required}" = "optional" ]; then
    say "$1: the tap did not reach the app's window (touch lines ${t0:-0} -> ${t1:-0}); not a failure here, the frame count below is what this arm is about"
    return 1
  fi
  fail "$1: the tap never reached the app's window (touch lines ${t0:-0} -> ${t1:-0})"
}
handoff() { count_of 'gfx: surface replaced'; }
alive() { [ -n "$(adbt shell pidof "$1" 2>/dev/null | tr -d '\r')" ]; }

# One arm: cold launch, one tap, HOME, relaunch, one tap. Prints the four frame numbers it saw and leaves
# them in F_BEFORE / F_AFTER_HANDOFF / F_AFTER_TAP for the caller to assert on.
arm() { # label, package, component
  local label=$1 pkg=$2 comp=$3
  clear_log
  adbt shell am start -W -n "$comp" > "$SHOTS/control-$label-launch1.txt" 2>&1 || fail "$label: the first launch failed"
  wait_app_instance 90 || fail "$label: the app never created an activity on the first launch"
  wait_frames_above 0 90 || fail "$label: the app never drew a frame on the first launch"
  F_BEFORE=$(frames_max)
  say "$label: drew frame $F_BEFORE on the first launch"
  tap "$label first tap"
  wait_frames_above "$F_BEFORE" 30 || fail "$label: the first tap drew no frame (frame $F_BEFORE -> $(frames_max)), so this app is not drawing at all and the arm says nothing about a hand-off"
  H_BEFORE=$(handoff)
  say "$label: frames $(frames_max) before the hand-off; surface replaced lines so far $H_BEFORE"
  adbt shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  sleep 4
  adbt shell am start -W -n "$comp" > "$SHOTS/control-$label-launch2.txt" 2>&1 || fail "$label: the relaunch failed"
  sleep 4
  H_AFTER=$(handoff)
  F_AFTER_HANDOFF=$(frames_max)
  say "$label: after the hand-off, surface replaced lines $H_BEFORE -> $H_AFTER, frame $F_AFTER_HANDOFF"
  tap "$label second tap" optional || true
  sleep 5
  F_AFTER_TAP=$(frames_max)
  say "$label: frame after the second tap $F_AFTER_TAP"
  log > "$SHOTS/logcat-control-$label.txt" 2>&1 || true
}

[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"
[ -n "$CONTROL_APK" ] && [ -f "$CONTROL_APK" ] || fail "CONTROL_APK is not set or does not exist: '$CONTROL_APK'"
adbt root >/dev/null 2>&1 || true
sleep 2

# ---------------------------------------------------------------- the delivered APK: the sequence passes
adbt uninstall "$PKG" >/dev/null 2>&1 || true
say "install $APK"
adbt install -r "$APK" > "$SHOTS/control-install.txt" 2>&1 || { cat "$SHOTS/control-install.txt"; fail "the delivered APK did not install"; }
COMP=$(adbt shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$PKG" 2>/dev/null | tr -d '\r' | tail -1)
case "$COMP" in */*) ;; *) fail "could not resolve the launch activity of $PKG (got '$COMP')" ;; esac
arm delivered "$PKG" "$COMP"
EXPECTED=$((EXPECTED+1))
[ "${H_AFTER:-0}" -gt "${H_BEFORE:-0}" ] \
  || fail "delivered: HOME and relaunch produced no surface hand-off ($H_BEFORE -> ${H_AFTER:-0}), so this arm never tested what it is for"
pass_line "delivered: the hand-off happened (surface replaced lines $H_BEFORE -> $H_AFTER)"
EXPECTED=$((EXPECTED+1))
[ "${F_AFTER_TAP:-0}" -gt "${F_AFTER_HANDOFF:-0}" ] \
  || fail "delivered: a tap after the hand-off drew no new frame (frame $F_AFTER_HANDOFF -> ${F_AFTER_TAP:-0}): the app does not come back on the surface it is handed, so the control below would pass on any build"
pass_line "delivered: a tap after the hand-off drew frame $F_AFTER_HANDOFF -> $F_AFTER_TAP, so the sequence is one this app passes"

# ---------------------------------------------------------------- the control APK: the sequence must fail
adbt uninstall "$CTL_PKG" >/dev/null 2>&1 || true
say "install $CONTROL_APK"
adbt install -r "$CONTROL_APK" > "$SHOTS/control-install-noegl.txt" 2>&1 || { cat "$SHOTS/control-install-noegl.txt"; fail "the control APK did not install"; }
CCOMP=$(adbt shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$CTL_PKG" 2>/dev/null | tr -d '\r' | tail -1)
case "$CCOMP" in */*) ;; *) fail "could not resolve the launch activity of $CTL_PKG (got '$CCOMP')" ;; esac
arm noegl "$CTL_PKG" "$CCOMP"
EXPECTED=$((EXPECTED+1))
[ "${H_AFTER:-0}" -gt "${H_BEFORE:-0}" ] \
  || fail "noegl: HOME and relaunch produced no surface hand-off ($H_BEFORE -> ${H_AFTER:-0}), so the control never reached the code it removes"
pass_line "noegl: the hand-off happened (surface replaced lines $H_BEFORE -> $H_AFTER)"
EXPECTED=$((EXPECTED+1))
alive "$CTL_PKG" || fail "noegl: the app process died after the hand-off, so nothing was drawn because the app was gone and not because EGL was not brought up; that proves nothing about the assertion"
pass_line "noegl: the app is still alive after the hand-off, so a missing frame is a missing frame"
EXPECTED=$((EXPECTED+1))
[ "${F_AFTER_TAP:-0}" -le "${F_AFTER_HANDOFF:-0}" ] \
  || fail "noegl: the build with the EGL bring-up removed still drew after the hand-off (frame $F_AFTER_HANDOFF -> ${F_AFTER_TAP:-0}), so the flip did not take or the assertion cannot see this defect: the control has gone quiet"
pass_line "noegl: with the EGL bring-up removed the app drew nothing after the hand-off (frame stayed at $F_AFTER_HANDOFF), which is the defect the assertion has to catch"

log > "$SHOTS/logcat-control.txt" 2>&1 || true
echo "PASS control: the delivered APK draws after a hand-off, and the same tree with the EGL bring-up removed draws nothing while staying alive"
echo "assertions: $ASSERTED ran, $EXPECTED expected"
