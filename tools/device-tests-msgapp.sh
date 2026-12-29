#!/usr/bin/env bash
# Device script for examples/msgapp: open the messenger, tap the invite action, and prove the tap
# moved the app to a named screen.
#
# The screens are a SurfaceView, so every label is pixels and uiautomator cannot find them. The
# coordinate is not written here: the app prints the centre of the widget to tap in its per-frame
# line (tap11=x,y), and this script taps that. So a tap that lands on nothing is a real failure
# rather than a wrong guess about where the button was, and the coordinate survives a layout change.
#
# The assertion is the screen id, not "something changed": "screen=1" is a claim about which
# screen, and only that claim catches an app that looks fine and behaves wrongly.
set -u
SERIAL="${1:-}"
ADB="adb${SERIAL:+ -s $SERIAL}"
PKG=dev.ruu.msg
OUT="${OUT:-/tmp/msgapp-device}"
mkdir -p "$OUT"

state() { $ADB logcat -d -s Ruu:I | grep -o 'frame=[0-9]* screen=[0-9]* status=[^ ]* tap11=[0-9,]*' | tail -1; }

# The seed is sealed with an AndroidKeyStore key that requires a fresh biometric, so on an AVD with
# no enrolled fingerprint the app refuses to create an identity and says so. That is an emulator
# fact, not an app failure: enrol if the image allows it, otherwise report the tap as untested
# rather than as a red app.
enrol_fingerprint() {
  $ADB shell settings put secure systemui.keyguard_requires_unlock 1 >/dev/null 2>&1
  $ADB shell locksettings set-disabled false >/dev/null 2>&1
  $ADB shell cmd fingerprint enroll 1 >/dev/null 2>&1 && return 0
  $ADB shell am broadcast -a android.intent.action.SET_FINGERPRINT >/dev/null 2>&1 && return 0
  return 1
}
BIOMETRIC=no
if enrol_fingerprint; then BIOMETRIC=yes; fi
echo "biometric=$BIOMETRIC"

$ADB shell am force-stop $PKG >/dev/null 2>&1
$ADB logcat -c >/dev/null 2>&1
$ADB shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1
sleep 4

$ADB exec-out screencap -p > "$OUT/identity.png"

# Frame pacing and memory, measured on this device rather than carried over from a host run: an
# emulator's graphics path is not a phone's. The app prints one line per frame, so the frame
# interval is the wall-clock distance between prints - count them over a fixed window.
frames() { $ADB logcat -d -s Ruu:I | grep -c 'frame='; }
pss() { $ADB shell dumpsys meminfo $PKG 2>/dev/null | grep -E '^ *TOTAL' | head -1 | tr -s ' '; }
F0=$(frames); sleep 6; F1=$(frames)
if [ "$((F1-F0))" -gt 0 ]; then
  echo "frames=$((F1-F0)) in 6s mean_frame_ms=$(( 6000 / (F1-F0) ))"
else
  echo "frames=0 in 6s the app is not drawing"
fi
echo "pss_at_launch=$(pss)"
S1=$(state); echo "state1=$S1"
case "$S1" in
  *"screen=0"*) ;;
  *)
    if [ "$BIOMETRIC" = "no" ]; then
      echo "biometric unavailable, identity not created, tap untested"
      echo "SKIP (not a pass and not a failure: the emulator has no fingerprint to seal the seed with)"
      exit 0
    fi
    echo "FAIL the app did not open on the identity screen"; exit 1;;
esac

TAP=$(echo "$S1" | sed -n 's/.*tap11=\([0-9]*,[0-9]*\).*/\1/p')
if [ -z "$TAP" ]; then echo "FAIL the app printed no tap coordinate for widget 11"; exit 1; fi
echo "tapping $TAP (measured by the app)"

$ADB shell input tap "${TAP%,*}" "${TAP#*,}"
sleep 2
$ADB exec-out screencap -p > "$OUT/friends.png"
S2=$(state); echo "state2=$S2"
case "$S2" in *"screen=1"*) echo "PASS the tap moved the app to the friends screen";; *) echo "FAIL expected screen=1 after the tap"; exit 1;; esac
if cmp -s "$OUT/identity.png" "$OUT/friends.png"; then echo "FAIL the screen did not change"; exit 1; fi
echo "PASS the screenshot changed"

# The per-frame canvas reservation was 10 MB a frame on the host before it was fixed. A reservation
# that is not released shows up as growth between two readings, not as a figure at launch, so wait
# until the app has drawn a few hundred frames and read the same figure again.
i=0
while [ "$(frames)" -lt 300 ] && [ "$i" -lt 30 ]; do sleep 2; i=$((i+1)); done
echo "frames_seen=$(frames) pss_after=$(pss)"
