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
# WHAT IT CANNOT PROVE: nothing about any app but examples/todo-app - the tap below is that app's own
# button, and another app's controls are a different measurement - and nothing about a build that does
# not publish the ime field, where the surface height has no expected value and the printed COMPARE
# line carries what was measured.
#
# AFTER THOSE THREE, A FOURTH MEASUREMENT: A TAP, with the keyboard up. A surface can be the right
# size and every control on it still dead, because the finger arrives in the surface's own pixels
# while the app's rects live in its 360x640 canvas - two spaces that agree only at scale 1 with no
# offset. A screenshot cannot tell a working button from a dead one, so this step taps one and reads
# what the app did about it.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE names the installed package; the default is dev.ruu.todoapp. A run pointed
#     at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in kbd/.
set -uo pipefail

ADB="${ADB:-adb}"
. "$(dirname "$0")/device-dumpsys-field.sh"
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
ime_shown() { # the device's own answer, and a FAIL rather than "false" when the field is not in the dump
  dumpsys_field "the IME state" 'mInputShown=' dumpsys input_method | grep -ao 'mInputShown=[a-z]*' | tail -1 | cut -d= -f2
}
shoot() { $ADB exec-out screencap -p > "$SHOTS/$1.png" 2>/dev/null; }
# A value that changes when the app writes one of its own files. stat -c %Y is seconds since the
# epoch; the ls fallback is minute-granular, so a difference it reports is proof and a match it
# reports is not, and the tap step treats the two differently on purpose.
# THE APP'S FILE, AS CONTENT RATHER THAN AS A TIMESTAMP. A hash answers "did the app rewrite this"
# at a resolution no filesystem timestamp on Android can promise, and it answers it the same way on
# every device. ABSENT and UNREADABLE are kept apart on purpose: a file that is not there after a tap
# the window received is a MEASUREMENT of the app not acting, while a run-as that does not answer is
# an instrument that could not look, and folding the two together is how a run went green on an
# assertion that had proved nothing.
app_state() { # app_state <name under files/>: S:<sha256> | EMPTY | ABSENT | UNREADABLE
  local v alive
  v=$($ADB shell "run-as $PKG sh -c 'cat files/$1 2>/dev/null'" 2>/dev/null | tr -d '\r')
  if [ -n "$v" ]; then printf '%s' "$v" | sha256sum | cut -d' ' -f1 | sed 's/^/S:/'; return; fi
  alive=$($ADB shell "run-as $PKG sh -c 'ls files/ 2>/dev/null'" 2>/dev/null | tr -d '\r')
  case "$alive" in
    '') echo UNREADABLE ;;
    *) if printf '%s' "$alive" | grep -qx "$1"; then echo EMPTY; else echo ABSENT; fi ;;
  esac
}

# A KNOWN FILE BEFORE THE TAP, so the assertion reads a difference rather than a hope. The app reads
# todos.txt once at startup and the Clear done handler rewrites it from its own list, so a seed
# written after the launch cannot change the layout - it only guarantees that "unchanged" is a
# possible answer and that the file exists before the tap. Without it, absent-before and
# absent-after are the same reading and the tap proves nothing either way.
seed_todo() {
  $ADB shell "run-as $PKG sh -c 'printf \"seed\\tdone\\n\" > files/todos.txt'" >/dev/null 2>&1
  say "TAP    seeded files/todos.txt: $(app_state todos.txt)"
}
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
# THE SURFACE IS THE WITNESS, AND IT IS THE ONLY ONE. This block used to judge the rotation by
# counting 'inset dispatch' lines, a string no code in this tree writes: the count read 0 on every run,
# which cannot be told apart from a listener that never fired, and it failed a main landing's
# certification on 2026-12-31 (run 53022513607, job 164179029558).
# THE COUNT IS GONE RATHER THAN REPLACED. A count of the listener's own line was tried next and is also
# not observable here: a full device run at 46cf877e contained ZERO occurrences of "insets l=" in
# 12.7 MB of evidence, while the same run's touch line reported "insets top=0 bottom=63" and the surface
# 1080x2337 on a 2400 px display - so either the listener never runs on this image or its line is being
# dropped, and that is todo-01MB77TE3ZG43WDWPFVHWVHZR8's question, not this assertion's. An assertion
# cannot rest on a number that has never been seen to move.
# WHAT IT ASKS NOW: did the surface actually change shape? That is the thing a rotation has to produce
# before there is anything to judge. If it did not, nothing was exercised and the row is UNPROVEN with
# the reason, not failed.
rot_before=$(screen_txt)
rot_w0=$(field "$rot_before" 3); rot_h0=$(field "$rot_before" 4)
$ADB shell settings put system accelerometer_rotation 0 >/dev/null 2>&1
$ADB shell settings put system user_rotation 1 >/dev/null 2>&1
sleep 4
$ADB shell settings put system user_rotation 0 >/dev/null 2>&1
sleep 4
$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
rot_after=$(screen_txt)
rot_w1=$(field "$rot_after" 3); rot_h1=$(field "$rot_after" 4)
say "ROTATION: surface ${rot_w0:-?}x${rot_h0:-?} before, ${rot_w1:-?}x${rot_h1:-?} after"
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
# This tree's wrapper logs one line of window facts at setup and one "insets l=..." line from inside
# the listener; it writes no per-dispatch line, so the count below is 0 on it by construction and the
# two lines that follow are kept for the build that does write them.
$ADB logcat -d -s ruu:I > "$SHOTS/logcat-ruu.txt" 2>/dev/null
# POSITIVE CONTROL, BEFORE ANY LOG LINE IS BELIEVED: the wrapper logs 'startup marks onCreate_ms=' on the
# ruu tag at first surface creation, and a run whose capture does not contain it carries no wrapper line
# at all - so any zero below would be about the capture rather than about the product. bridge.sh's
# 'harness-logcat-ready' marker is the same idea.
stream=$(grep -c 'startup marks onCreate_ms=' "$SHOTS/logcat-ruu.txt" 2>/dev/null || true)
if [ "${stream:-0}" -lt 1 ] 2>/dev/null; then
  fail "the ruu log stream carries no wrapper line at all ('startup marks onCreate_ms=' appears ${stream:-0} times), so no count in this script can be read as a fact about the product. Check the logcat capture, not the keyboard"
fi
# WHAT THE WRAPPER SAID AT SETUP, read from the device's logcat. No count of inset applications is kept:
# a full device run at 46cf877e contained ZERO occurrences of the listener's own line in 12.7 MB of
# evidence, so on this build the count is not observable and a zero would be indistinguishable from a
# listener that never ran (todo-01MB77TE3ZG43WDWPFVHWVHZR8 carries the finding). The rotation is judged
# by the surface's shape above.
#
# A 'window flags=' LINE USED TO BE PRINTED HERE AS "THE WINDOW FACTS". No build in this tree ever wrote
# that string - the emitter guard accepted it only because vendored SDL3 contains the phrase - so the
# line printed nothing on every run and was read as a measurement that came back empty. A print that
# claims to be a measurement is worse than no print: no guard covered it.
# THE MECHANISM THE WRAPPER ACTUALLY USES, ASSERTED. The IME reaches the surface through the read path,
# whose own line says the value was APPLIED rather than merely read. A build that publishes an IME
# height and never logs an applied value has the field without the fix; a build that publishes neither
# predates the path entirely, and that is a failure with the reason rather than a pass.
#
# THE VALUE TO JUDGE IS THE ONE APPLIED WHILE THE KEYBOARD WAS UP, NOT THE LAST ONE IN THE LOG. This
# check used to read `tail -1` and it failed a run for the right reason in the wrong place: the wrapper
# logs one line per CHANGE, so the last line is the return to zero when the keyboard hides (run
# 53038233940, "APPLY: last applied IME value=0" with the field published as 883 and the surface
# correctly shrunk to 1326). A check that reads the last value asks the keyboard-down state whether the
# keyboard-up state was applied. The largest applied value is the one that answers it, and it must equal
# the height the build publishes while the keyboard is up.
apply_last=$(grep -o 'ime applied from read: ime=[0-9]*' "$SHOTS/logcat-ruu.txt" 2>/dev/null | tail -1 | sed 's/.*ime=//')
apply_max=$(grep -o 'ime applied from read: ime=[0-9]*' "$SHOTS/logcat-ruu.txt" 2>/dev/null | sed 's/.*ime=//' | sort -n | tail -1)
say "APPLY: last applied IME value=${apply_last:-none} max applied IME value=${apply_max:-none} published IME field=${ime_field:-absent}"
case "$ime_state" in
  PRESENT-AND-POSITIVE)
    if [ -n "$apply_max" ] && [ "$apply_max" -gt 0 ] 2>/dev/null; then
      if [ "$apply_max" = "$ime_field" ]; then
        pass "the wrapper applied the IME height it publishes (ime=$apply_max) while the keyboard was up"
      else
        fail "the wrapper applied an IME height of $apply_max but publishes $ime_field: the value it acts on is not the value it reports"
      fi
    else
      fail "this build publishes an IME height of $ime_field but never logged an applied value above zero: the field is published without being applied to the surface"
    fi ;;
  *)
    fail "this build publishes no IME height and logs no applied value, so it cannot keep any app's controls out of the keyboard: the read-and-apply path is absent from it, not unmeasured" ;;
esac
if [ "$delta_back" = "0" ]; then
  pass "the surface came back to its full height when the keyboard hid"
else
  fail "the surface did not return to its full height (h_back=$h_back, h_down=$h_down)"
fi

# 4. A TAP, WITH THE KEYBOARD UP. Everything above measures the surface; this measures whether the
#    app's own controls can still be touched on it. The row's second defect was that they could not:
#    the buttons were drawn at the right place on the shrunken surface and every one of them was
#    dead, because the finger arrives in surface pixels while the rects are in the app's 360x640
#    canvas. A screenshot cannot tell that from a working button, so this step taps one.
#
#    The target is computed from screen.txt with the same arithmetic the app uses
#    (examples/todo-app/main.ruu: fit_k, fit_ox, fit_oy), so a change to that layout has to move this
#    block with it. The button is Clear done: canvas x 24..336, y 560..624, centre (180, 592).
kbd_req 3 show
if wait_state 1 60; then pass "the keyboard came up again, for the tap"; else fail "the keyboard did not come up for the tap, so no control was exercised under it"; fi
sleep 4
S3=$(screen_txt)
say "TAP    screen.txt: $S3"
t_sw=$(field "$S3" 3); t_sh=$(field "$S3" 4); t_sx=$(field "$S3" 10); t_sy=$(field "$S3" 11)
tk=0; tox=0; toy=0; tcx=0; tcy=0
case "$t_sw$t_sh$t_sx$t_sy" in
  ''|*[!0-9]*)
    fail "screen.txt did not carry the surface rectangle and the display origin ($S3), so no tap point could be computed and the controls were never measured" ;;
  *)
    tk=$((t_sw / 360)); t_kh=$((t_sh / 640))
    [ "$t_kh" -lt "$tk" ] && tk=$t_kh
    [ "$tk" -lt 1 ] && tk=1
    tox=$(((t_sw - 360 * tk) / 2)); toy=$(((t_sh - 640 * tk) / 2))
    tcx=$((tox + 180 * tk)); tcy=$((toy + 592 * tk)) ;;
esac
if [ "$tk" -ge 1 ] 2>/dev/null; then
  t_dx=$((t_sx + tcx)); t_dy=$((t_sy + tcy))
  say "TAP    scale k=$tk origin=($tox,$toy) canvas=(180,592) surface=($tcx,$tcy) display=($t_dx,$t_dy)"
  # NO GEOMETRIC GUARD ON THE POINT. Given this formula the computed point is always inside the
  # surface, so a bounds check here could never fire and would only look like a check. Whether the
  # APP lays out the same way is a different question, and the app's own write answers it below.
  if true; then
    # WHY THERE IS NO PIXEL COMPARISON IN THIS STEP. A full-display screencap carries the status-bar
    # clock and the keyboard's own animation, so two frames taken seconds apart differ whether or not
    # the app drew anything: a pixel test would pass on a clock tick while the button was dead. The
    # app's own write is the observable that only the button produces, so that is what is asserted.
    # The two frames are still captured, because a person reading this later wants to see them.
    seed_todo
    td_before=$(app_state todos.txt)
    shoot tap-before
    $ADB logcat -c >/dev/null 2>&1
    $ADB shell input tap "$t_dx" "$t_dy" >/dev/null 2>&1
    sleep 4
    $ADB logcat -d -s ruu:I > "$SHOTS/logcat-tap.txt" 2>/dev/null
    td_after=$(app_state todos.txt)
    shoot tap-after
    say "TAP    files/todos.txt before=${td_before:-absent} after=${td_after:-absent}"
    tap_line="input down raw=$t_dx,$t_dy"
    if grep -qF "$tap_line" "$SHOTS/logcat-tap.txt" 2>/dev/null; then
      pass "the tap reached the app's window: the wrapper logged \"$tap_line\" after it"
    elif grep -q 'input down raw=' "$SHOTS/logcat-tap.txt" 2>/dev/null; then
      fail "the tap reached the window at a point other than the one computed: $(grep -o 'input down raw=[0-9]*,[0-9]*' "$SHOTS/logcat-tap.txt" | head -1) against the computed $tap_line, so the wrapper and this script disagree about where the button is"
    elif grep -q 'touch: window raw=' "$SHOTS/logcat-tap.txt" 2>/dev/null; then
      unproven "a touch reached the window, but the wrapper's coordinate line covers only the first 12 downs of a run and those were already used, so the point the tap landed on was not recorded"
    else
      fail "no touch reached the app's window after input tap: the finger went somewhere else and nothing about the button was measured"
    fi
    case "$td_before|$td_after" in
      *UNREADABLE*)
        unproven "files/todos.txt could not be read on the device (run-as itself did not answer), so the app's response to the tap was not measured" ;;
      *)
        if [ "$td_before" = "$td_after" ]; then
          if [ "$td_before" = "ABSENT" ]; then
            fail "the app did not act on the tap: files/todos.txt does not exist after a tap the window received, and the seed written before the tap is gone too. The Clear done handler calls remove_done and then save unconditionally (examples/todo-app/main.ruu), so a tap that hit that button always leaves the file; its absence means the button was not hit, which with the keyboard up is the touch mapping rather than the handler"
          else
            fail "the app received the tap at surface ($tcx,$tcy) and did not act on it: files/todos.txt is unchanged (${td_after}). Either the app never maps the finger from surface pixels into its own canvas, which is the second half of this row's defect and leaves every button drawn and dead with the keyboard up, or it lays out at a scale other than the k=$tk origin=($tox,$toy) this script computes from the surface. Both readings are a broken control, and the tap point above says which rect was hit"
          fi
        else
          pass "the app acted on the tap: files/todos.txt changed (${td_before} -> ${td_after}), which only the Clear done handler does"
        fi ;;
    esac
    if $ADB shell pidof "$PKG" 2>/dev/null | tr -d '\r' | grep -q .; then
      pass "$PKG was still running after the tap, so the tap did not leave the app for a launcher or another window. This says where the finger went, NOT that anything was written: the line above is the only thing that says whether the app acted"
    else
      fail "$PKG was not running after the tap: the tap left the app, so what it measured was another window"
    fi
  fi
fi

verdict
# THE EXIT STATUS HAS TO CARRY THE VERDICT THE LINE ABOVE STATES. tools/ci-device-run.sh's finish()
# branches on each script's exit status and never on the assertion counts it aggregates, so a suite
# that printed "6 assertions, 2 failed" and exited 0 was GREEN on run 52901135588 while its own log
# said two assertions failed. This line makes the status agree with the sentence before it; the SKIP
# path above still exits 0, because a run pointed at the wrong example is not a failure.
[ "$FAILS" -eq 0 ] || exit 1
