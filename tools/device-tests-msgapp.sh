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

# THE BATTERY READS A SUMMARY LINE, AND A SCRIPT THAT PRINTS NONE FAILS THE JOB ON ITS OWN. Run
# 163022656329 at 3afb06e0 came back PRECONDITION with "no summary line from: device-tests-msgapp"
# and no failing assertion beside it: the script had run and said nothing the parser could count.
# tools/ci-device-run.sh parses "N assertions, M failed, K skipped, U unproven", "== N passed, M
# failed, K skipped" or a bare "N passed, M failed, K skipped"; this script printed PASS/FAIL prose
# only. The trap prints the summary on every exit path, including the FAIL branches, so a red run
# also states how much it measured.
PASS=0; FAIL=0; SKIP=0
summary() { rc=$?; printf '== %d passed, %d failed, %d skipped\n' "$PASS" "$FAIL" "$SKIP"; exit "$rc"; }
trap summary EXIT
pass() { PASS=$((PASS+1)); echo "PASS $*"; }
fail() { FAIL=$((FAIL+1)); echo "FAIL $*"; exit 1; }

state() { $ADB logcat -d -s ruu:I | grep -o 'frame=[0-9]* screen=[0-9]* status=[^ ]* tap11=[0-9,]*' | tail -1; }
# A FIXED WAIT IS NOT A WAIT ON THIS RUNNER. The same job's own gfxinfo reports ~4950 ms frames (3
# frames in its window), so 4 seconds can pass before the identity screen has drawn once and state()
# is empty - which reads as "the app did not open" when the app had simply not painted yet.
wait_state() { # wait_state <seconds>: the first state line, or nothing on timeout
  i=0
  while [ "$i" -lt "$1" ]; do
    s=$(state); [ -n "$s" ] && { printf '%s' "$s"; return 0; }
    sleep 2; i=$((i+2))
  done
  return 1
}

# The seed is sealed with an AndroidKeyStore key that requires a fresh biometric, so the app cannot
# create an identity until the device has an enrolled fingerprint. On an emulator that means two
# documented things and one that is not: the console command `finger touch <id>` injects a sensor
# touch (Emulator console, `finger touch` / `finger remove`, SDK Tools 24.3+, API 23+), biometrics
# need a secure lock screen, but ENROLMENT itself is documented only as a Settings flow - there is no
# documented shell command that creates a fingerprint. So this asks the device whether a print exists
# instead of trusting an exit code, and says `unverified` when it cannot tell.
set_pin() { $ADB shell locksettings set-pin 1234 >/dev/null 2>&1; $ADB shell locksettings set-disabled false >/dev/null 2>&1; }
enrolled_prints() { $ADB shell dumpsys fingerprint 2>/dev/null | grep -ciE 'enrolled|fingerprint id|FingerprintId' ; }
enrol_fingerprint() {
  set_pin
  $ADB shell cmd fingerprint enroll 1 >/dev/null 2>&1
  if [ "$(enrolled_prints)" -gt 0 ]; then return 0; fi
  # The documented path: Settings > Security > Fingerprint, with the sensor fed from the console.
  $ADB shell am start -a android.settings.FINGERPRINT_ENROLL >/dev/null 2>&1
  sleep 3
  i=0
  while [ "$i" -lt 12 ]; do $ADB emu finger touch 1 >/dev/null 2>&1; sleep 1; i=$((i+1)); done
  [ "$(enrolled_prints)" -gt 0 ]
}
BIOMETRIC=no
if enrol_fingerprint; then BIOMETRIC=yes; fi
echo "biometric=$BIOMETRIC enrolled_prints=$(enrolled_prints)"

$ADB shell am force-stop $PKG >/dev/null 2>&1
$ADB logcat -c >/dev/null 2>&1
# THE LAUNCH ACTIVITY IS ASKED FOR, NOT ASSUMED - the same defect msgapp-device-run.sh had in run
# 52601157268, where "$PKG/.MainActivity" did not exist because a Ruu APK declares
# dev.ruu.app0.MainActivity. This script is the one the main-push battery runs once #749 lands, so the
# same assumption would have cost the battery a red on every push.
ACT=$($ADB shell cmd package resolve-activity --brief "$PKG" 2>/dev/null | tail -1 | tr -d '\r')
[ -n "$ACT" ] && [ "$ACT" != "No activity found" ] || ACT="$PKG/dev.ruu.app0.MainActivity"
echo "launch activity: $ACT"
$ADB shell am start -n "$ACT" >/dev/null 2>&1
sleep 4
# The identity screen blocks on a Keystore key that needs a fresh fingerprint, so the prompt is up
# while the app waits: inject a touch here, then removal, which is what a person would do.
if [ "$BIOMETRIC" = "yes" ]; then
  $ADB emu finger touch 1 >/dev/null 2>&1
  sleep 1
  $ADB emu finger remove >/dev/null 2>&1
  sleep 1
fi

$ADB exec-out screencap -p > "$OUT/identity.png"

# Frame pacing and memory, measured on this device rather than carried over from a host run: an
# emulator's graphics path is not a phone's. The app prints one line per frame, so the frame
# interval is the wall-clock distance between prints - count them over a fixed window.
frames() { $ADB logcat -d -s ruu:I | grep -c 'frame='; }
pss() { $ADB shell dumpsys meminfo $PKG 2>/dev/null | grep -E '^ *TOTAL' | head -1 | tr -s ' '; }
F0=$(frames); sleep 6; F1=$(frames)
if [ "$((F1-F0))" -gt 0 ]; then
  echo "frames=$((F1-F0)) in 6s mean_frame_ms=$(( 6000 / (F1-F0) ))"
else
  echo "frames=0 in 6s the app is not drawing"
fi
echo "pss_at_launch=$(pss)"
S1=$(wait_state 120); echo "state1=$S1"
case "$S1" in
  *"screen=0"*) ;;
  *)
    if [ "$BIOMETRIC" = "no" ]; then
      echo "biometric unavailable, identity not created, tap untested"
      SKIP=$((SKIP+1)); echo "SKIP the tap and the friends screen were NOT tested, and the screenshot is of the identity screen rather than of a working app: this emulator has no enrolled fingerprint, so the seed cannot be sealed and nothing past the identity screen can be exercised. Not a pass and not a failure - the app is not broken, the runner is unequipped."
      exit 0
    fi
    fail "the app did not open on the identity screen";;
esac

TAP=$(echo "$S1" | sed -n 's/.*tap11=\([0-9]*,[0-9]*\).*/\1/p')
if [ -z "$TAP" ]; then fail "the app printed no tap coordinate for widget 11"; fi
# THE APP SPEAKS SURFACE COORDINATES AND adb SPEAKS SCREEN COORDINATES. They are the same only when
# the window starts at the top of the display, and on the emulator it does not: the window sits one
# status bar down (128 px), so tapping the app's own number landed exactly that far above the button
# and read as a broken hit test for an hour. The wrapper publishes where the surface sits on the
# display in files/screen.txt, fields 10 and 11; the conversion is applied here and PRINTED, because
# a conversion that is printed can be checked and one applied silently cannot.
ORIGIN=$($ADB shell "run-as $PKG sh -c 'cat files/screen.txt'" 2>/dev/null | tr -d '\r')
OX=$(printf '%s' "$ORIGIN" | awk '{print $10}')
OY=$(printf '%s' "$ORIGIN" | awk '{print $11}')
case "$OX" in ''|*[!0-9]*) OX=0;; esac
case "$OY" in ''|*[!0-9]*) OY=0;; esac
SX=$(( ${TAP%,*} + OX ))
SY=$(( ${TAP#*,} + OY ))
echo "tap: app ${TAP%,*},${TAP#*,} in a window at $OX,$OY = screen $SX,$SY"
$ADB shell input tap "$SX" "$SY"
# The friends screen has to be given time to draw, for the same reason: at 4950 ms a frame a fixed
# 2-second wait reads the previous state and photographs the previous screen.
S2=""
i=0
while [ "$i" -lt 120 ]; do
  S2=$(state)
  case "$S2" in *"screen=1"*) break ;; esac
  sleep 2; i=$((i+2))
done
$ADB exec-out screencap -p > "$OUT/friends.png"
echo "state2=$S2"
case "$S2" in *"screen=1"*) pass "the tap moved the app to the friends screen";; *) fail "expected screen=1 after the tap, state2=$S2";; esac
if cmp -s "$OUT/identity.png" "$OUT/friends.png"; then fail "the screen did not change"; fi
pass "the screenshot changed"

# The per-frame canvas reservation was 10 MB a frame on the host before it was fixed. A reservation
# that is not released shows up as growth between two readings, not as a figure at launch, so wait
# until the app has drawn a few hundred frames and read the same figure again.
i=0
while [ "$(frames)" -lt 300 ] && [ "$i" -lt 30 ]; do sleep 2; i=$((i+1)); done
echo "frames_seen=$(frames) pss_after=$(pss)"
