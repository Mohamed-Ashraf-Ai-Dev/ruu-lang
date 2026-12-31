#!/bin/bash
# Device test for the keyboard inset: when the IME comes up, does the SURFACE shrink?
#
# The defect this row exists for: on an edge-to-edge window (fullscreen in ruu.json) the window is
# not resized for the keyboard, so a program keeps the full surface and a focused field draws behind
# the keys. The fix is in the wrapper, not in any app: it reads WindowInsets.Type.ime() and pads the
# root by it, so the surface the program is given is the part the keyboard is not covering.
#
# What separates a wrapper fix from an app workaround is the surface height, so that is what this
# measures, three times, with the keyboard down, up and down again:
#   - screen.txt field 4 is the surface height;
#   - screen.txt field 12 is the IME height the wrapper read, on a build that publishes it;
#   - dumpsys input_method says whether the IME is actually shown, which is a fact about the device
#     rather than about our wrapper.
# The row is closed by the printed COMPARE line, not by the PASS/FAIL words: the same script runs on
# a tree with the fix and a tree without it, and only the numbers say which one it is.
#
# WHAT IT CANNOT PROVE: nothing about an app that lays its own controls out against the keyboard, and
# nothing about a build that does not publish the ime field - there the surface height is printed and
# the check is UNPROVEN rather than passed, because a number with no expected value is not a check.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE names the installed package; the default is dev.ruu.todoapp. A run pointed
#     at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in kbd/.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.todoapp"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/kbd"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-kbd"; fi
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

# This suite drives the todo example's keyboard. A run pointed at another example says so, by name,
# rather than measuring the wrong app and reporting a suite it never ran.
if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "this run is pointed at $PKG, not $EXPECT_PKG: the keyboard row belongs to examples/todo-app"
  verdict
  exit 0
fi

kbd_req() { # kbd_req <id> <show|hide>: the wrapper's own request file, a new id each time
  $ADB shell "run-as $PKG sh -c 'echo $1 $2 > files/kbd_req.txt'" >/dev/null 2>&1
}
screen_txt() { $ADB shell "run-as $PKG cat files/screen.txt" 2>/dev/null | tr -d '\r' | tail -1; }
field() { printf '%s\n' "$1" | awk -v n="$2" '{print $n}'; }
fields() { printf '%s\n' "$1" | wc -w | tr -d ' '; }
ime_shown() { $ADB shell dumpsys input_method 2>/dev/null | grep -ao 'mInputShown=[a-z]*' | tail -1 | cut -d= -f2; }
shoot() { $ADB exec-out screencap -p > "$SHOTS/$1.png" 2>/dev/null; }
wait_state() { # wait_state <1|0> <seconds>: wait until the IME is shown (1) or gone (0)
  local want="$1" limit="$2" waited=0 now=""
  while [ "$waited" -lt "$limit" ]; do
    now=$(ime_shown)
    if [ "$want" = "1" ] && [ "$now" = "true" ]; then return 0; fi
    if [ "$want" = "0" ] && [ "$now" != "true" ]; then return 0; fi
    sleep 2
    waited=$((waited + 2))
  done
  return 1
}

if [ -n "$APK" ] && [ -f "$APK" ]; then
  $ADB install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { fail "the APK at $APK did not install"; verdict; exit 1; }
fi

$ADB shell am force-stop "$PKG" >/dev/null 2>&1
# screen.txt survives a force-stop, and a stale file would read as a fresh layout: delete it, so the
# first read below is this run's.
$ADB shell "run-as $PKG rm -f files/screen.txt" >/dev/null 2>&1
ACT=$($ADB shell cmd package resolve-activity --brief "$PKG" 2>/dev/null | tail -1 | tr -d '\r')
[ -n "$ACT" ] && [ "$ACT" != "No activity found" ] || ACT="$PKG/$ACTIVITY"
say "launch activity: $ACT"
$ADB shell am start -n "$ACT" >/dev/null 2>&1

waited=0; S0=""
while [ "$waited" -lt "$WAIT_S" ]; do
  S0=$(screen_txt)
  [ -n "$S0" ] && break
  sleep 2
  waited=$((waited + 2))
done
if [ -z "$S0" ]; then
  fail "no files/screen.txt after ${WAIT_S}s: the wrapper never published a surface, so nothing was measured"
  verdict
  exit 1
fi
say "screen.txt has $(fields "$S0") fields"

# 1. KEYBOARD DOWN. This is the BEFORE frame of the row: the app at its full surface height.
say "DOWN   screen.txt: $S0"
say "DOWN   ime_shown: $(ime_shown)"
shoot kbd-down

# 2. KEYBOARD UP, through the wrapper's own request path, so the IME is the only thing that changed.
kbd_req 1 show
if wait_state 1 60; then pass "the keyboard came up"; else fail "the keyboard did not come up within 60s, so the inset was never exercised"; fi
sleep 4   # one layout pass at the frame cadence this runner has shown (about 5s a frame)
S1=$(screen_txt)
# A SECOND SAMPLE A SECOND LATER. The first one may land before the keyboard's animation finishes,
# and an inset that arrives late is a different finding from one that never arrives.
sleep 1
S1b=$(screen_txt)
say "UP+1s  screen.txt: $S1b"
say "UP     screen.txt: $S1"
say "UP     ime_shown: $(ime_shown)"
shoot kbd-up

# 2b. A CHANGE THE WRAPPER CANNOT AVOID: ROTATE AND COME BACK. If the inset listener is alive it has
# to fire on a rotation, because the surface size changes. If this also produces no dispatch lines
# then the finding is general - the wrapper applies insets once and never again, on every app - and
# the keyboard is only where it was first measured.
# A ROTATION ASSERTION HAS TO PROVE THE ROTATION HAPPENED BEFORE IT JUDGES ANYTHING. The first
# version of this block read only the dispatch count and, on run 52901135588, judged a rotation that
# never took effect: every swap line in that run was 1080x2209, including the two that straddled the
# window, so no landscape frame was ever drawn and the FAIL it printed was a finding about the
# script rather than about the wrapper. Two independent proofs are collected here - the device's own
# rotation reading and a landscape frame - and with neither, the assertion is UNPROVEN, because a
# rotation that did not happen measures nothing.
# THREE SOURCES, EACH REPORTED SEPARATELY, because on this device class 'cur=' answered 1 at every
# sample while the rotation was commanded - a source that answers confidently and never moves is
# worse than one that answers nothing, and the first version of this block trusted whichever source
# spoke first. Now every source is printed before/during/after and the rotation counts as proven if
# ANY of them moves, so a stuck source is visible on the line rather than silently believed.
rot_cur() { $ADB shell dumpsys window displays 2>/dev/null | grep -aoE 'cur=[0-3]' | head -1 | tr -d '\r'; }
rot_win() { $ADB shell dumpsys window 2>/dev/null | grep -aoE 'mRotation=[0-3]|ROTATION_(0|90|180|270)' | head -1 | tr -d '\r'; }
rot_dpy() { $ADB shell dumpsys display 2>/dev/null | grep -aoE 'mCurrentOrientation=[0-3]' | head -1 | tr -d '\r'; }
# A DIMENSION, NOT A FLAGS WORD. "0x80810500" matches the same WxH shape as a frame size, so the
# first version put the window flags into the dims line beside the real 1080x2337. Hex is excluded
# and both numbers have to be a plausible surface size.
swap_dims() {
  grep -aoE '(^|[^0-9a-zA-Z])[0-9]{3,4}x[0-9]{3,4}([^0-9a-zA-Z]|$)' "$SHOTS/logcat-ruu.txt" 2>/dev/null \
    | grep -aoE '[0-9]{3,4}x[0-9]{3,4}' | sort -u | tr '\n' ' '
}
landscape_seen() { # any WxH on the log with W > H: a frame drawn in landscape
  local d w h
  for d in $(swap_dims); do
    w=${d%x*}; h=${d#*x}
    case "$w$h" in ''|*[!0-9]*) continue ;; esac
    [ "$w" -gt "$h" ] && return 0
  done
  return 1
}

$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
before_rot=$(grep -c 'inset dispatch' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
rot_before="$(rot_cur)|$(rot_win)|$(rot_dpy)"
dims_before=$(swap_dims)
$ADB shell settings put system accelerometer_rotation 0 >/dev/null 2>&1
$ADB shell settings put system user_rotation 1 >/dev/null 2>&1
sleep 6
rot_during="$(rot_cur)|$(rot_win)|$(rot_dpy)"
$ADB shell settings put system user_rotation 0 >/dev/null 2>&1
sleep 6
$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
after_rot=$(grep -c 'inset dispatch' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
rot_after="$(rot_cur)|$(rot_win)|$(rot_dpy)"
dims_after=$(swap_dims)
say "ROTATION: sources before='${rot_before}' during='${rot_during}' after='${rot_after}'"
say "ROTATION: swap dims before='${dims_before}' after='${dims_after}' dispatch lines before=${before_rot:-0} after=${after_rot:-0}"
rotated=0
if landscape_seen; then rotated=1; fi
# ANY source moving is proof; a source that never moves is reported and not believed.
if [ "$rot_during" != "$rot_before" ]; then rotated=1; fi
if [ "$rotated" = "0" ]; then
  unproven "the rotation never took effect - no landscape frame in the log and no device rotation reading changed - so this assertion measured nothing; the two ROTATION lines above carry what was read"
elif [ "${after_rot:-0}" -gt "${before_rot:-0}" ] 2>/dev/null; then
  pass "the inset listener fires on a rotation that did happen, so it is armed and the keyboard case is about the IME rather than about the listener"
else
  fail "the rotation happened and the inset listener did not fire: the wrapper applies insets once at setup and never again, which is every app and not only the keyboard"
fi
# 3. KEYBOARD HIDDEN AGAIN. The surface has to come back, or the fix has made the surface a
#    one-way door and every later frame is short.
kbd_req 2 hide
if wait_state 0 60; then pass "the keyboard went away"; else fail "the keyboard did not go away within 60s"; fi
sleep 4
S2=$(screen_txt)
say "HIDDEN screen.txt: $S2"
say "HIDDEN ime_shown: $(ime_shown)"
shoot kbd-hidden

h_down=$(field "$S0" 4); h_up=$(field "$S1" 4); h_back=$(field "$S2" 4)
# THE TWELFTH FIELD HAS THREE STATES, NOT TWO. A build that does not publish it, a build that
# publishes it and read zero, and a build that publishes it and read something are three different
# facts, and the middle one is this row's whole finding: it says the wrapper looked and saw nothing,
# where an absent field says the wrapper never looked. Folding zero into absent is how this probe
# printed "publishes no ime field" on a run whose log said "screen.txt has 12 fields".
ime_raw=$(field "$S1" 12)
case "$ime_raw" in
  ''|*[!0-9]*) ime_state=ABSENT; ime_field="" ;;
  *) ime_field="$ime_raw"
     if [ "$ime_field" -gt 0 ] 2>/dev/null; then ime_state=PRESENT-AND-POSITIVE; else ime_state=PRESENT-AND-ZERO; fi ;;
esac
delta_up="?"; delta_back="?"
case "$h_down$h_up" in *[!0-9]*|'') : ;; *) delta_up=$((h_down - h_up)) ;; esac
case "$h_down$h_back" in *[!0-9]*|'') : ;; *) delta_back=$((h_back - h_down)) ;; esac
say "COMPARE h_down=$h_down h_up=$h_up h_back=$h_back delta_up=$delta_up delta_back=$delta_back ime_field=${ime_field:-absent} ime_state=$ime_state"

if [ "$h_down" = "$h_up" ]; then
  say "NOTE the surface height did not change while the keyboard was up: this build does not shrink the surface for the IME, which is the defect the row was opened for"
fi
if cmp -s "$SHOTS/kbd-down.png" "$SHOTS/kbd-up.png"; then
  fail "the keyboard-up frame is identical to the keyboard-down frame, so the keyboard was not on screen"
else
  pass "the keyboard-up frame differs from the keyboard-down frame"
fi
case "$ime_state" in
  PRESENT-AND-POSITIVE)
    if [ "$delta_up" = "$ime_field" ]; then
      pass "the surface shrank by exactly the IME height ($delta_up = $ime_field)"
    else
      fail "the surface shrank by $delta_up while the IME height was $ime_field: the padding and the surface height disagree"
    fi ;;
  PRESENT-AND-ZERO)
    fail "the wrapper published an IME height of ZERO while the keyboard was up: it read the inset and saw nothing, which is the defect itself rather than a missing measurement" ;;
  *)
    unproven "this build does not publish an ime field at all, so the surface height has no expected value here; the printed COMPARE line carries what was measured" ;;
esac
# WHAT THE WRAPPER SAW ON EVERY DISPATCH, so a zero can be told apart from a late arrival.
# THE WRAPPER'S OWN ACCOUNT OF EVERY DISPATCH, read from the device's logcat rather than from this
# script's output: the wrapper logs one line per inset dispatch and one line of window facts at setup.
$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
nd=$(grep -c 'inset dispatch' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
say "DISPATCHES: ${nd:-0} inset dispatch line(s) in logcat-ruu.txt"
grep 'inset dispatch' "$SHOTS/logcat-ruu.txt" 2>/dev/null | tail -6 | sed 's/^/  /' | while read -r line; do say "$line"; done
grep 'window flags=' "$SHOTS/logcat-ruu.txt" 2>/dev/null | tail -1 | sed 's/^/  /' | while read -r line; do say "$line"; done
if [ "$delta_back" = "0" ]; then
  pass "the surface came back to its full height when the keyboard hid"
else
  fail "the surface did not return to its full height (h_back=$h_back, h_down=$h_down)"
fi

verdict
