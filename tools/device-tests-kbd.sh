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
# THE SURFACE IS THE WITNESS FOR "DID IT ROTATE", AND THE COUNT IS THE WITNESS FOR "DID THE LISTENER
# RUN AGAIN". This block used to judge the rotation by counting 'inset dispatch' lines, a string no
# code in this tree writes: the count read 0 before and after on every run, which cannot be told
# apart from a listener that never fired, and it failed a main landing on 2026-12-31 (run 53022513607,
# job 164179029558) for a line the build never had.
# THE COUNT NOW READS THE LINE THE WRAPPER DOES WRITE. setOnApplyWindowInsetsListener in
# MainActivity.java ends with step("insets l=" + l + " t=" + t + " r=" + r + " b=" + b + ...), and
# step() writes to logcat on the ruu tag, so one line appears per APPLICATION of insets to the root.
# Whether a rotation produces another application is not assumed here: the shape says whether a
# rotation happened, and the count says whether the listener was entered again.
# WHAT IT ASKS NOW: did the surface actually change shape? That is the thing a rotation has to
# produce before there is anything to judge. If it did not, nothing was exercised and the row is
# UNPROVEN with the reason, not failed. If the shape DID change and the count still did not move, the
# listener was entered once and never again, and that is a real failure that stays one.
rot_before=$(screen_txt)
rot_w0=$(field "$rot_before" 3); rot_h0=$(field "$rot_before" 4)
before_rot=$(grep -c 'insets l=' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
$ADB shell settings put system accelerometer_rotation 0 >/dev/null 2>&1
$ADB shell settings put system user_rotation 1 >/dev/null 2>&1
sleep 4
$ADB shell settings put system user_rotation 0 >/dev/null 2>&1
sleep 4
$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
rot_after=$(screen_txt)
rot_w1=$(field "$rot_after" 3); rot_h1=$(field "$rot_after" 4)
after_rot=$(grep -c 'insets l=' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
say "ROTATION: surface ${rot_w0:-?}x${rot_h0:-?} before, ${rot_w1:-?}x${rot_h1:-?} after; dispatch lines before=${before_rot:-0} after=${after_rot:-0}"
if [ -n "$rot_w0" ] && [ -n "$rot_h0" ] && [ "$rot_w0" = "$rot_w1" ] && [ "$rot_h0" = "$rot_h1" ]; then
  unproven "the rotation was not exercised: the surface kept its shape (${rot_w0}x${rot_h0} before, ${rot_w1}x${rot_h1} after), so no landscape frame was ever drawn and this run says nothing about the rotation path. examples/todo-app/ruu.json declares orientation portrait, so this example cannot rotate: a rotatable example is what would make this assertion test something"
elif [ "${after_rot:-0}" -gt "${before_rot:-0}" ] 2>/dev/null; then
  pass "the surface changed shape on a rotation and the inset listener fired, so it is armed and the keyboard case is about the IME rather than about the listener"
else
  fail "the surface changed shape (${rot_w0}x${rot_h0} to ${rot_w1}x${rot_h1}) and the inset listener still did not fire: the wrapper applies insets once at setup and never again, which is every app and not only the keyboard"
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
    # A MISSING CAPABILITY IS NOT AN UNMEASURED ONE. This used to print UNPROVEN here, which made the
    # suite green on a build where every app still draws under the keyboard: the path does not exist
    # in that build, and that is a statement about the product. UNPROVEN is kept for the rotation
    # below, where the example genuinely cannot exercise the thing; here the thing was measured and
    # is absent. Do not turn this back into UNPROVEN to get a green.
    fail "this build publishes no IME height at all, so it cannot keep any app's controls out of the keyboard: the capability is absent, not unmeasured. The printed COMPARE line carries what was measured" ;;
esac
# WHAT THE WRAPPER SAW ON EVERY DISPATCH, so a zero can be told apart from a late arrival.
# THE WRAPPER'S OWN ACCOUNT, read from the device's logcat rather than from this script's output.
# THE STRING THIS COUNTS IS THE ONE THE WRAPPER WRITES. setOnApplyWindowInsetsListener in
# MainActivity.java ends with step("insets l=" + l + " t=" + t + " r=" + r + " b=" + b + ...), and
# step() writes to logcat on the ruu tag, so every application of insets to the root leaves one
# "insets l=..." line. This used to count 'inset dispatch', a string no code in this tree writes: it
# read 0 before and after on every run, which is indistinguishable from a listener that never fired,
# and it is what failed a main landing on 2026-12-31 (run 53022513607, job 164179029558).
# A count of 0 now means the listener was not entered, and a count that does not move across a
# rotation means it was entered once and never again.
# POSITIVE CONTROL, before any of that is believed: the wrapper logs 'startup marks onCreate_ms=' on
# the same tag at first surface creation. If THAT is zero, the stream carries no wrapper line at all
# and every count below is zero for a reason that is not the product.
$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
stream=$(grep -c 'startup marks onCreate_ms=' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
if [ "${stream:-0}" -lt 1 ] 2>/dev/null; then
  fail "the ruu log stream carries no wrapper line at all ('startup marks onCreate_ms=' appears ${stream:-0} times), so no count in this script can be read as a fact about the product. Check the logcat capture, not the insets"
fi
nd=$(grep -c 'insets l=' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
say "DISPATCHES: ${nd:-0} inset application line(s) in logcat-ruu.txt"
grep 'insets l=' "$SHOTS/logcat-ruu.txt" 2>/dev/null | tail -6 | sed 's/^/  /' | while read -r line; do say "$line"; done
grep 'window flags=' "$SHOTS/logcat-ruu.txt" 2>/dev/null | tail -1 | sed 's/^/  /' | while read -r line; do say "$line"; done
# THE MECHANISM THE WRAPPER ACTUALLY USES, ASSERTED. The application count above is an observation
# of the listener, not of the IME: it says whether insets were applied again, and the IME reaching the
# surface is a different claim that the line below answers. The IME reaches the surface through the sampler, whose own line
# says the value was APPLIED rather than merely read. A build that publishes an IME height and never
# logs an applied value has the field without the fix; a build that publishes neither predates the
# path entirely, and that is UNPROVEN with the reason rather than a pass.
apply_last=$(grep -o 'ime applied from read: ime=[0-9]*' "$SHOTS/logcat-ruu.txt" 2>/dev/null | tail -1 | sed 's/.*ime=//')
say "APPLY: last applied IME value=${apply_last:-none}"
case "$ime_state" in
  PRESENT-AND-POSITIVE)
    if [ -n "$apply_last" ] && [ "$apply_last" -gt 0 ] 2>/dev/null; then
      pass "the wrapper applied the IME from the read path (ime=$apply_last)"
    else
      fail "this build publishes an IME height of $ime_field but never logged an applied value: the field is published without being applied to the surface"
    fi ;;
  *)
    fail "this build publishes no IME height and logs no applied value, so it cannot keep any app's controls out of the keyboard: the read-and-apply path is absent from it, not unmeasured" ;;
esac
if [ "$delta_back" = "0" ]; then
  pass "the surface came back to its full height when the keyboard hid"
else
  fail "the surface did not return to its full height (h_back=$h_back, h_down=$h_down)"
fi

verdict
# THE EXIT STATUS HAS TO CARRY THE VERDICT THE LINE ABOVE STATES. tools/ci-device-run.sh's finish()
# branches on each script's exit status and never on the assertion counts it aggregates, so a suite
# that printed "6 assertions, 2 failed" and exited 0 was GREEN on run 52901135588 while its own log
# said two assertions failed. This line makes the status agree with the sentence before it; the SKIP
# path above still exits 0, because a run pointed at the wrong example is not a failure.
[ "$FAILS" -eq 0 ] || exit 1
