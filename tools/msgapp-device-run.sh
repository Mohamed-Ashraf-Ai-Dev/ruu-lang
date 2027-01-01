#!/usr/bin/env bash
# Install the messenger APK on the emulator, prove it came UP, then hand it to its own device script.
#
# AN INSTALL IS NOT A LAUNCH. A package that installs and then cannot start is the failure this file
# exists to name, and the device lane has met it before: a run where every install said Success and
# nothing was ever on screen. So this wrapper does the three things the workflow cannot see from a
# step's exit code - it installs, it waits for a process, and after the app's own script has run it
# checks the process is still there. If the app launches and then dies, that is said in those words
# rather than reported as a passing script.
#
# The package name is not written here. The build step reads it from the APK's manifest and passes it
# in, so a rename cannot leave this file installing one app and asserting about another.
set -u
APK="${APK_PATH:?APK_PATH is not set: this wrapper installs the APK the build step produced}"
PKG="${MSGPKG:?MSGPKG is not set: this wrapper needs the package name read from the APK manifest}"
OUT="${OUT:-/tmp/msgapp-device}"
SERIAL="${1:-}"
ADB="adb${SERIAL:+ -s $SERIAL}"
mkdir -p "$OUT"

# A FOURTH NAMED FAILURE, and the one that makes this branch safe to land on its own: the default
# input is the example that arrives in the landing after this one, so between the two a dispatch
# names a directory with no project in it. That is a state with a true sentence and the path in it,
# not an error somebody has to decode - the same standard as the three below.
EXAMPLE="${EXAMPLE:-examples/msgapp}"
if [ ! -f "${EXAMPLE%/}/ruu.json" ]; then
  echo "FAIL no ruu.json at the given input path: ${EXAMPLE%/} has no ruu.json, so there is no project for the device run to install"
  exit 1
fi

alive() { [ -n "$($ADB shell pidof "$PKG" 2>/dev/null | tr -d '\r')" ]; }
# THE APP'S OWN THREAD IS SAVED, NOT JUST THE LAST 60 LINES OF EVERYTHING. Run 52604769446 waited
# sixty seconds for a state line, failed, and its evidence carried only a 60-line tail of the whole
# buffer taken after the wait - so the app's own lines had scrolled out and nothing in the artifact said
# whether the wrapper ever reached onCreate. The filtered buffer is written to $OUT/app.log before any
# verdict, and the unfiltered one too, so the artifact can answer "where did it stop" without another
# device run.
save_app_log() {
  $ADB logcat -d -s ruu:I AndroidRuntime:E ActivityTaskManager:I ActivityManager:I 2>/dev/null > "$OUT/app.log"
  $ADB logcat -d 2>/dev/null > "$OUT/logcat.txt"
}
tail_logcat() { $ADB logcat -d -t 400 2>/dev/null | tail -60; }

if ! $ADB install -r "$APK" > "$OUT/install.log" 2>&1; then
  tail -20 "$OUT/install.log"
  echo "FAIL the APK did not install: $(basename "$APK") as package $PKG"
  exit 1
fi
echo "installed $(basename "$APK") as package $PKG"

# THE LAUNCH ACTIVITY IS ASKED FOR, NOT ASSUMED. This line said "$PKG/.MainActivity" and the app is a
# Ruu APK: every one of them declares dev.ruu.app0.MainActivity, so run 52601157268 installed the
# messenger and then reported
#   Error: Activity class {dev.ruu.msg/dev.ruu.msg.MainActivity} does not exist
# - a launch that never happened, reported as the app not coming up. `cmd package resolve-activity`
# answers with the activity the manifest actually declares, so the launcher and the run agree, and the
# fallback names the wrapper's own class rather than a guess about the app's package.
ACT=$($ADB shell cmd package resolve-activity --brief "$PKG" 2>/dev/null | tail -1 | tr -d '\r')
[ -n "$ACT" ] && [ "$ACT" != "No activity found" ] || ACT="$PKG/dev.ruu.app0.MainActivity"
echo "launch activity: $ACT" | tee "$OUT/launch.log"
$ADB logcat -c >/dev/null 2>&1
$ADB shell am start -n "$ACT" >> "$OUT/launch.log" 2>&1 || true
up=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if alive; then up=yes; break; fi
done
if [ -z "$up" ]; then
  save_app_log
  echo "FAIL the APK installed but the app did not come up: package $PKG has no process ten seconds after launch"
  echo "== am start said:"; cat "$OUT/launch.log" 2>/dev/null
  echo "== logcat, last 60 lines:"; tail_logcat
  exit 1
fi
echo "launched: package $PKG is running, pid $($ADB shell pidof "$PKG" | tr -d '\r')"

# WHAT THE APP PRINTS, AND WHY THE CHECK IS NOT "THE FRAME COUNTER WENT UP WHILE WE WATCHED".
# main.ruu increments `frames` inside `if dirty`, so an app sitting on an unchanged screen prints no
# new state line at all - a strict-increase-over-a-window check reds on a perfectly healthy app that
# has nothing to redraw. The properties that DO hold, and that between them catch a waiting screen
# and a blocked loop:
#   it drew at least once            -> there is a state line at all
#   the loop processes input         -> the tap produces a NEW frame number, which an idle app does
#                                       not; a blocked loop leaves the process alive and the picture
#                                       unchanged, which is the failure liveness cannot see
#   it is on the screen it claims    -> the state line names screen=1 after the tap, and the app's
#                                       own script is the thing that asserts the screens
# THE TAG IS "ruu", LOWER CASE - the wrapper writes __android_log_write(4, "ruu", ...), and logcat's
# tag filter is case-sensitive. This line and its sibling in tools/device-tests-msgapp.sh asked for
# "Ruu:I", matched nothing, and reported the app as having printed no state line. Run 52606831533's own
# logcat shows the line that was there all along:
#   20:29:29.177  2617  3029 I ruu     : frame=1 screen=0 status= tap11=829,2268
# Every other device script in this tree already filters on ruu:I (alarm-run.sh, device-tests-asset.sh,
# device-tests-biokey.sh); these two were the only ones that did not.
state_now() { $ADB logcat -d -s ruu:I 2>/dev/null | grep -o 'frame=[0-9]* screen=[0-9]* status=[^ ]* tap11=[^ ]*' | tail -1; }
frame_now() { state_now | sed -n 's/^frame=\([0-9]*\).*/\1/p'; }

# WAIT FOR THE FIRST FRAME, AND SAY HOW LONG IT TOOK. This check used to run the instant the process
# appeared and failed the app if no state line was there yet - and on run 52602910894 the app had been
# alive for well under a second, had just loaded libEGL, and was reported as "has a process but never
# drew a frame". A measurement taken before the thing could possibly have happened is not a
# measurement, and it costs a device run every time it fires.
#
# The budget is generous on purpose: the first frame on SwiftShader includes instantiating the wasm
# module and the GL context, and a number nobody has measured is not a reason to fail. What it prints
# is the number that makes the budget checkable next time.
FIRST_FRAME_WAIT=${FIRST_FRAME_WAIT:-60}
S0=""; waited=0
while [ "$waited" -lt "$FIRST_FRAME_WAIT" ]; do
  S0=$(state_now)
  [ -n "$S0" ] && break
  sleep 1; waited=$((waited + 1))
done
if [ -z "$S0" ]; then
  save_app_log
  echo "FAIL the app has a process but printed no state line in ${FIRST_FRAME_WAIT}s, so it never drew a frame"
  echo "== logcat, last 60 lines:"; tail_logcat
  exit 1
fi
echo "first frame after ${waited}s: $S0"
echo "state at launch: $S0"
F0=$(frame_now)

# THE SCENARIO THAT CRASHED, MADE DELIBERATE RATHER THAN HOPED FOR. Run 52606831533 destroyed and
# recreated the activity by itself (onDestroy 20:29:30.467, onCreate 20:29:30.675) and the second entry
# into main segfaulted at 20:29:32.529. A rotation recreates the activity in the same process on
# purpose, so this asks for one and then checks the process is still the same pid and still alive -
# which is the first of the three things the wrapper fix has to prove.
if [ "${RUU_RECREATE_ACTIVITY:-1}" = "1" ]; then
  before_pid=$($ADB shell pidof "$PKG" | tr -d '\r')
  echo "== forcing an activity recreation: rotate, then rotate back"
  $ADB shell settings put system accelerometer_rotation 0 >/dev/null 2>&1
  $ADB shell settings put system user_rotation 1 >/dev/null 2>&1; sleep 3
  $ADB shell settings put system user_rotation 0 >/dev/null 2>&1; sleep 3
  after_pid=$($ADB shell pidof "$PKG" | tr -d '\r')
  entries=$($ADB logcat -d -s ruu:I 2>/dev/null | grep -c 'run: main entered')
  echo "recreation: pid before=$before_pid after=$after_pid, main entered $entries time(s)"
  if [ -z "$after_pid" ]; then
    save_app_log
    echo "FAIL the app did not survive an activity recreation: no process after a rotation (it had $before_pid)"
    exit 1
  fi
  if [ "$entries" -gt 1 ]; then
    save_app_log
    echo "FAIL main was entered $entries times in one process: the activity was recreated and the program ran again on the first run's state"
    exit 1
  fi
fi

# The script's verdict is read back from a file rather than inferred from its exit status, because a
# SKIP is neither a pass nor a failure and one exit code cannot say three things.
bash tools/device-tests-msgapp.sh "$SERIAL" 2>&1 | tee "$OUT/device-script.log"
rc=${PIPESTATUS[0]}
if ! alive; then
  echo "FAIL the app launched and then died: package $PKG has no process after the device script"
  echo "== logcat, last 60 lines:"; tail_logcat
  exit 1
fi
if grep -q '^SKIP' "$OUT/device-script.log"; then
  # The script's own SKIP line is already on stdout through tee; repeating it here would put two
  # different sentences in one log for one state.
  exit 0
fi
# The app's own log before the failure leaves the machine. The three paths that give up above save
# it; this one did not, and the run that most needs to say what the touch did - the tap that did not
# move the screen - was the one run that threw the evidence away. The wrapper's "touch: window raw="
# line and the app's "input down raw=... local=... surface=..." line are both in this log, and they
# are what separates "the event never arrived" from "it arrived and the hit found nothing".
if [ "$rc" -ne 0 ]; then
  save_app_log
  echo "== the app's own log, last 40 lines:"
  tail -40 "$OUT/app.log" 2>/dev/null
  exit "$rc"
fi

F1=$(frame_now); S1=$(state_now)
case "$S1" in
  *"screen=1"*) ;;
  *) echo "FAIL the app is still on $S1 after the tap, not the friends screen"; exit 1 ;;
esac
if [ -z "$F1" ] || [ "${F1:-0}" -le "${F0:-0}" ]; then
  echo "FAIL the tap produced no new frame: the counter is $F0 -> ${F1:-none}, so the loop is not processing input even though the process is alive"
  echo "== logcat, last 60 lines:"; tail_logcat
  exit 1
fi
echo "the loop is alive: frame $F0 -> $F1 and $S1"
exit 0
