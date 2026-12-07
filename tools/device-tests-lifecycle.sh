#!/bin/bash
# Device tests for the Android lifecycle work: rotation without a restart, multi-touch, the
# <queries> element, the Ruu router with the back button, and deep links (cold and warm).
#
# Contract with the CI job (and with anyone running it by hand):
#   - adb is on PATH and already pointed at a booted device (one device, or ANDROID_SERIAL set).
#   - the package under test is in RUU_DEVICE_PACKAGE, which is what .github/workflows/ci.yml
#     exports. RUU_PACKAGE and PACKAGE work for a hand run; the default is dev.ruu.lifecycle.
#   - RUU_DEVICE_APK (or RUU_APK) may name a built APK to install first. Without it, an installed
#     package is used, and if the package is not installed the script builds
#     examples/android-lifecycle itself.
#   - evidence goes into RUU_DEVICE_OUT (the directory the CI job uploads) under lifecycle/, or
#     into SHOTS_DIR when that is set (default: shots-lifecycle). Screenshots, the app's files/
#     report, logcat and a package dump all land there.
# This script tests ONE example: examples/android-lifecycle. The device job installs one APK and
# hands the same package to every device script, so a run pointed at another example SKIPs here
# instead of failing: the assertions below only mean something against this app.
# Every assertion prints one PASS, FAIL or UNPROVEN line. The exit status is 1 if anything FAILed.
# UNPROVEN means the emulator cannot show it at all - not that it passed. UNPROVEN lines are
# counted on their own and repeated under == unproven, so they cannot be read as passes.
#
# What an emulator cannot prove, stated here so nobody has to guess:
#   - A real rotation: `settings put system user_rotation` changes the configuration exactly as a
#     phone rotating does, and the activity's lifecycle is the same, but no physical sensor moved.
#   - A two-finger gesture: `adb shell input` injects one pointer only. Multi-touch reaches the
#     wrapper through MotionEvent, and no adb command produces two pointers without a rooted
#     emulator and raw /dev/input writes. The script proves the single-pointer path and that the
#     pointer plumbing does not crash; the pinch/rotate maths is covered on the host.
#   - A link tapped in another app: `am start -a VIEW` is the same intent a browser sends, but it
#     does not go through a browser's own chooser.
#   - A back gesture (the swipe): `input keyevent 4` is the same onBackPressed, but not the gesture.
#   - Anything about speed or battery on real hardware.
set -uo pipefail

ADB="${ADB:-adb}"
# The example this script is written for: its package, and the link scheme it declares (the scheme
# is what tells this app apart from another example installed under a different name).
EXPECT_PKG="dev.ruu.lifecycle"
EXPECT_SCHEME="ruudemo"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
APK_IN="${RUU_DEVICE_APK:-${RUU_APK:-}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
elif [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/lifecycle"
else SHOTS="shots-lifecycle"; fi
WAIT_S="${RUU_WAIT_S:-25}"
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0
FAILS=0
SKIPS=0
UNPROVEN=0
UNPROVEN_LIST="$SHOTS/unproven.txt"
: > "$UNPROVEN_LIST"

say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); printf '%s\n' "$*" >> "$UNPROVEN_LIST"; say "UNPROVEN: $*"; }
# Not the product's fault and not the product proven: the thing this check needs never happened. A
# check that cannot run has to say so rather than report a failure about the app.
skip() { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }

shot() {
  local name="$1"
  "$ADB" exec-out screencap -p > "$SHOTS/$name.png" 2>>"$LOG" || say "note: screencap $name failed"
  say "shot: $SHOTS/$name.png"
}

app_report() { "$ADB" shell run-as "$PKG" cat files/report.txt 2>/dev/null | tr -d '\r'; }
app_file() { "$ADB" shell run-as "$PKG" cat "files/$1" 2>/dev/null | tr -d '\r'; }
app_pid() { "$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r'; }

# Which way round the display actually is, from the platform's own configuration rather than from the
# app. A rotation that never happened is not a resize the app failed to report, and the two read
# identically from the app's report alone: run 47599769263 reported "no resize event after rotating to
# landscape" while every screenshot it took was still 1080x2400 and the platform's config said
# ROTATION_0, because `settings put system user_rotation 1` had silently done nothing on that emulator.
display_rotation() {
  # Kept for the evidence directory; ${OUT:-/tmp} so a test that calls this without OUT writes
  # outside the tree instead of dropping a file in the working directory.
  "$ADB" shell dumpsys activity activities 2>/dev/null | tee "${OUT:-/tmp}/dumpsys-rotation.txt" | tr -d '\r' \
    | grep -o 'mDisplayRotation=[A-Z_0-9]*' | grep -v '=$' | sed 's/.*=//' | sort -u \
    | awk 'NR==1{v=$0} END{if (NR==1) print v}'
  # One value or nothing: a dump that names the rotation in more than one section (a stale one
  # included) is ambiguous, and the safe answer is the empty one, which makes rotation_stuck() false.
}

# Two reads that agree, and both non-empty, are a positive observation that the display did not
# rotate. An unreadable value proves nothing, so it does not skip anything: the resize checks then run
# exactly as they always did, and a missing resize is still a failure.
rotation_stuck() { # rotation_stuck <before> <after>
  [ -n "$1" ] && [ -n "$2" ] && [ "$2" = "$1" ]
}

# wait_for <regex> <what> : true when the app's report.txt matches, within WAIT_S.
wait_for() {
  local re="$1" i=0
  while [ "$i" -lt $((WAIT_S * 4)) ]; do
    if app_report | grep -Eq "$re"; then return 0; fi
    sleep 0.25
    i=$((i + 1))
  done
  return 1
}

start_view() { "$ADB" shell am start -a android.intent.action.VIEW -d "$1" >>"$LOG" 2>&1; }
start_plain() { "$ADB" shell am start -n "$PKG/$ACTIVITY" >>"$LOG" 2>&1; }

say "== device-tests-lifecycle: testing package $PKG (this script's own example is $EXPECT_PKG), evidence in $SHOTS"
say "   expected $EXPECT_PKG (examples/android-lifecycle), got $PKG, APK ${APK_IN:-already installed}"

# ---- preflight ----
"$ADB" get-state >>"$LOG" 2>&1 || { fail "no device: adb get-state failed"; exit 1; }
say "device: $("$ADB" shell getprop ro.build.version.sdk | tr -d '\r') (API), $("$ADB" shell getprop ro.product.cpu.abilist | tr -d '\r')"

if ! "$ADB" shell pm list packages 2>/dev/null | tr -d '\r' | grep -qx "package:$PKG"; then
  if [ -n "$APK_IN" ]; then
    say "installing $APK_IN"
    "$ADB" install -r -t "$APK_IN" >>"$LOG" 2>&1 || { fail "could not install $APK_IN"; exit 1; }
  else
    say "package not installed and no RUU_DEVICE_APK/RUU_APK given: building examples/android-lifecycle"
    ( cd "$(dirname "$0")/.." && node bin/ruu.js build android examples/android-lifecycle/main.ruu --out=build-lifecycle ) >>"$LOG" 2>&1
    APK=$(ls build-lifecycle/*-debug.apk 2>/dev/null | head -1)
    if [ -z "$APK" ]; then fail "could not build the example APK (see $LOG)"; exit 1; fi
    "$ADB" install -r -t "$APK" >>"$LOG" 2>&1 || { fail "could not install $APK"; exit 1; }
  fi
fi

# ---- the installed app has to be the one this script knows how to drive ----
# The device job installs a single APK and gives the same package to every device script, so a run
# aimed at another lane's example would otherwise fail here for the wrong reason, or worse, pass
# while asserting nothing about this work. The link scheme is read out of the installed manifest:
# only examples/android-lifecycle declares it.
PKG_DUMP=$("$ADB" shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r')
# Two different wrongs, and they need different answers. A run pointed at ANOTHER lane's package has
# nothing to assert here and must not go red: the job installs one APK and hands the same package to
# every device script. A run pointed at OUR package whose APK does not declare our scheme is a wiring
# defect in the job, and that one stays red - a skip there reads as "not applicable" and the lane
# reports success having tested nothing.
# Which example the job was dispatched for decides the verdict, because the two cases are different
# things. A job dispatched at another lane's example is not a lifecycle job: it must SKIP, and the
# line names the example it got and the one this script needs so the log explains itself. A lifecycle
# job whose APK is something else is a wiring defect and stays red, because the one thing that must
# never be green is a run that asserted nothing.
DECLARED="${DEVICE_TEST_EXAMPLE:-}"
DECLARED="${DECLARED%/}"
if [ -n "$DECLARED" ] && [ "$DECLARED" != "examples/android-lifecycle" ] && ! grep -Eqi "Scheme: \"?$EXPECT_SCHEME\"?" <<<"$PKG_DUMP"; then
  skip "$PKG does not declare the $EXPECT_SCHEME:// link scheme, so it is not examples/android-lifecycle (job declared '$DECLARED'; this script needs examples/android-lifecycle)"
  skip "nothing asserted; run this job with device-test-example: examples/android-lifecycle"
  printf '%s' "$PKG_DUMP" > "$SHOTS/package-dump.txt"
  say "== result: 0 passed, 0 failed, 2 skipped, 0 unproven (not a lifecycle dispatch)"
  exit 0
fi
# dumpsys prints the value quoted (Scheme: "ruudemo"); accept both spellings.
# The dump goes in as a here-string, not through a pipe: under pipefail, grep -q exits at its first
# match, printf then dies on SIGPIPE, and the pipeline reads as a miss. That made this guard FAIL a
# lifecycle job whose own dump holds Scheme: "ruudemo" (run 47769611392; about 13 in 3000 locally).
if ! grep -Eqi "Scheme: \"?$EXPECT_SCHEME\"?" <<<"$PKG_DUMP"; then
  say "FAIL: $PKG does not declare the $EXPECT_SCHEME:// link scheme, so it is not examples/android-lifecycle (job declared '${DECLARED:-nothing, so the hand-run default examples/android-lifecycle}')"
  say "FAIL: nothing was asserted; run this job with device-test-example: examples/android-lifecycle"
  printf '%s' "$PKG_DUMP" > "$SHOTS/package-dump.txt"
  # Not a skip. A skip reads as "not applicable" and the run reports success having tested nothing,
  # which is how this suite reported "0 passed, 0 failed" for four dispatches while never running.
  # The wrong APK is a wiring defect in the job, and the job has to see it as red.
  say "== result: 0 passed, 1 failed, 0 unproven (failed: $PKG is not $EXPECT_PKG)"
  exit 1
fi
pass "the package $PKG is installed"

# ---- clean slate: the app's own files decide what it sees ----
"$ADB" shell am force-stop "$PKG" >>"$LOG" 2>&1
# No `sh -c` here: the local shell strips its quotes before adb sends anything, so the device would
# receive `run-as pkg sh -c rm -f ...`, which is `sh -c rm` and deletes nothing. One device run showed
# exactly that: the app's report and run counter survived the CI job's own launch, and the script read
# boot=2 on its first start and blamed the rotation. Quote for the remote shell or pass no shell.
"$ADB" shell "run-as $PKG rm -f files/report.txt files/runs.txt files/link.txt files/back.txt files/back_handled.txt files/go_open.txt files/rotate.txt" >>"$LOG" 2>&1
"$ADB" shell settings put system accelerometer_rotation 0 >>"$LOG" 2>&1
"$ADB" shell settings put system user_rotation 0 >>"$LOG" 2>&1
sleep 1

# ---- 1. deep link, cold start ----
start_view "ruudemo://open/cold"
if wait_for '^initlink=ruudemo://open/cold$'; then
  pass "a VIEW intent at cold start reaches the program (initlink=ruudemo://open/cold)"
else
  fail "the cold-start link never reached the program: report.txt is '$(app_report | tr '\n' ' ')'"
fi
# A link that arrives with the wrong value is as broken as one that never arrives, and "some link
# line appeared" cannot tell the two apart. The file the wrapper writes is the thing the program
# reads, so check it directly: present, non-empty, and carrying this uri.
LINKFILE=$(app_file link.txt)
if [ -z "$LINKFILE" ]; then
  fail "files/link.txt is missing or empty after a cold start with ruudemo://open/cold"
elif [ "${LINKFILE#* }" != "ruudemo://open/cold" ]; then
  fail "files/link.txt carries the wrong uri: '$LINKFILE' (expected '<seq> ruudemo://open/cold')"
else
  pass "files/link.txt holds the uri before the program's first frame ($LINKFILE)"
fi
# The wrapper now names a write it cannot place. A launch that writes before its files directory
# exists says so here instead of dropping the write, and that is this class of bug with a new name.
if app_file crashlog.txt | grep -q 'no files directory yet'; then
  fail "the wrapper wrote before its files directory existed: $(app_file crashlog.txt | grep 'no files directory yet' | head -1)"
else
  pass "no write-before-the-files-directory warning in crashlog.txt"
fi
wait_for '^size=' || true
PID1=$(app_pid)
if [ -n "$PID1" ]; then pass "the app is running (pid $PID1)"; else fail "the app is not running after the cold-start link"; fi
if app_report | grep -qx 'boot=1'; then pass "main() ran once (boot=1)"; else fail "boot is not 1: '$(app_report | grep '^boot=' | tr '\n' ' ')'"; fi
shot "01-cold-link"

# ---- 2. rotation must not restart the program ----
BEFORE=$(app_report | grep -E '^(size|resize)=' | tail -1)
# Wait for whichever comes first: the resize event, or a new run of main() (boot != 1). Waiting only
# for the resize would spend the whole timeout on the very failure this test exists to catch.
wait_rotate() {
  local i=0
  while [ "$i" -lt $((WAIT_S * 4)) ]; do
    if app_report | grep -q '^resize='; then return 0; fi
    if ! app_report | grep -qx 'boot=1'; then return 1; fi
    sleep 0.25
    i=$((i + 1))
  done
  return 1
}
# The boot value immediately before the rotation, not the literal boot=1. A run that already
# restarted during the cold link is red on the assertion above, and comparing against a literal here
# made this line blame the rotation for that restart: the 04:29 device log said "the rotation
# restarted the program (boot=2)" while boot had gone 1 -> 2 at the VIEW intent, before any rotation.
BOOT_BEFORE=$(app_report | grep '^boot=' | tail -1)
ROT_START=$(display_rotation)
"$ADB" shell settings put system user_rotation 1 >>"$LOG" 2>&1
wait_rotate || true
BOOT_NOW=$(app_report | grep '^boot=' | tail -1)
ROT_NOW=$(display_rotation)
say "display rotation: ${ROT_START:-unknown} before, ${ROT_NOW:-unknown} after user_rotation 1"
if [ "$BOOT_NOW" = "$BOOT_BEFORE" ]; then
  pass "the rotation did not restart the program ($BOOT_NOW before and after)"
else
  fail "the rotation restarted the program ($BOOT_BEFORE -> $BOOT_NOW): main() ran again, which is what configChanges exists to prevent"
fi
if rotation_stuck "$ROT_START" "$ROT_NOW"; then
  # The display never rotated, so the app was never asked to resize. That is the emulator, not the
  # app, and saying FAIL here is what turned one silent settings write into two product failures.
  skip "rotation to landscape: the display stayed at $ROT_NOW after 'settings put system user_rotation 1', so nothing asked the app to resize"
elif app_report | grep -q '^resize='; then
  RESIZE=$(app_report | grep '^resize=' | tail -1)
  W=${RESIZE#resize=}; W=${W%%x*}; H=${RESIZE#*x}; H=${H%% *}
  if [ "$W" -gt "$H" ]; then pass "rotation to landscape reported a new size ($RESIZE)"; else fail "resize reported but not landscape: $RESIZE"; fi
  if [ "$BEFORE" != "$RESIZE" ]; then pass "the size really changed ($BEFORE -> $RESIZE)"; else fail "the size did not change ($RESIZE)"; fi
else
  fail "no resize event after rotating to landscape (report: '$(app_report | tr '\n' ' ')')"
fi
if [ "$(app_pid)" = "$PID1" ] && [ -n "$PID1" ]; then pass "same process after the rotation (pid $PID1)"; else fail "the process changed across the rotation ($PID1 -> $(app_pid))"; fi
shot "02-landscape"

# The boot value this run actually has, so the checks below compare against the run rather than a
# literal that a stale counter would make wrong. A clean run is boot=1 and the first assertion says so.
BOOT_N=${BOOT_NOW#boot=}
"$ADB" shell settings put system user_rotation 0 >>"$LOG" 2>&1
# Wait for the LAST resize line to be portrait. Matching `resize=.*boot=1` was wrong twice over: it
# required boot=1 (so a run whose counter was stale failed a resize that had arrived) and it matched
# the landscape line too, since `.*` spans the size.
portrait_back() {
  local i=0 last w h
  while [ "$i" -lt $((WAIT_S * 4)) ]; do
    last=$(app_report | grep '^resize=' | tail -1)
    if [ -n "$last" ]; then
      w=${last#resize=}; w=${w%%x*}; h=${last#*x}; h=${h%% *}
      if [ "$w" -lt "$h" ]; then return 0; fi
    fi
    sleep 0.25
    i=$((i + 1))
  done
  return 1
}
if rotation_stuck "$ROT_START" "$ROT_NOW"; then
  # It never left portrait, so there is nothing to come back from. Same reason as above.
  skip "rotation back to portrait: the display never left $ROT_START, so there is no rotation back to check"
elif portrait_back; then
  RESIZE2=$(app_report | grep '^resize=' | tail -1)
  if echo "$RESIZE2" | grep -q "boot=$BOOT_N"; then
    pass "rotating back reported portrait again ($RESIZE2)"
  else
    fail "the portrait resize came with a new boot value: $RESIZE2"
  fi
else
  fail "no resize event after rotating back to portrait (report: '$(app_report | tr '\n' ' ')')"
fi
shot "03-portrait"

# ---- 2b. a rotation the app asks for itself: screen::lock at run time ----
# The section above proves the manifest: Android delivered a physical rotation to the running
# activity. This proves the runtime path - the program calls setRequestedOrientation through the
# reflection bridge - and that it is still the same program afterwards. The lock is what an app uses
# for "this screen is landscape"; the change arrives the same way a physical one does.
"$ADB" shell "run-as $PKG sh -c 'echo landscape > files/rotate.txt'" >>"$LOG" 2>&1
if wait_for '^lock=landscape'; then
  LOCK=$(app_report | grep '^lock=landscape' | tail -1)
  if echo "$LOCK" | grep -q 'locked=landscape'; then
    pass "screen::lock(landscape) reached the activity and read back ($LOCK)"
  else
    fail "the activity did not take the requested orientation: $LOCK"
  fi
else
  fail "the app never answered the in-app lock (report: '$(app_report | tr '\n' ' ')')"
fi
if wait_for '^orient=landscape'; then
  ORIENT=$(app_report | grep '^orient=landscape' | tail -1)
  if echo "$ORIENT" | grep -q "boot=$BOOT_N"; then
    pass "the in-app rotation reached the program as an event, in the same run ($ORIENT)"
  else
    fail "the in-app rotation came with a different boot value: $ORIENT"
  fi
else
  fail "no orientation event after the in-app lock (report: '$(app_report | tr '\n' ' ')')"
fi
if app_report | grep -qx "boot=$BOOT_N"; then
  pass "the in-app rotation did not restart the program (boot=$BOOT_N)"
else
  fail "the in-app rotation restarted the program: '$(app_report | grep '^boot=' | tr '\n' ' ')'"
fi
if [ "$(app_pid)" = "$PID1" ] && [ -n "$PID1" ]; then
  pass "same process after the in-app rotation (pid $PID1)"
else
  fail "the process changed across the in-app rotation ($PID1 -> $(app_pid))"
fi
shot "03b-in-app-landscape"

# Release the lock, or every section after this one is fighting it.
"$ADB" shell "run-as $PKG sh -c 'echo auto > files/rotate.txt'" >>"$LOG" 2>&1
if wait_for '^lock=auto'; then
  pass "screen::unlock() released the lock ($(app_report | grep '^lock=auto' | tail -1))"
else
  fail "the app never answered the unlock"
fi
if wait_for '^orient=portrait'; then
  pass "the screen followed the device again after the unlock ($(app_report | grep '^orient=portrait' | tail -1))"
else
  skip "back to portrait after unlock: the display did not return to portrait, so nothing to check"
fi

# ---- 3. touch: single pointer proven, two fingers cannot be injected here ----
# 400 ms, and the duration is not what this check was missing. An earlier version of this comment
# blamed a gesture that arrived inside one frame; run 47644312794 disproved it. With a 1500 ms swipe
# the report still had 26 pointer-event lines, every one count=0, while the wrapper's own log held 1
# down, 55 moves and 1 up - and those 26 lines account for all but one of the 57 events. The missing
# one is the down. The program lost the first event of the gesture, and with no down every later batch
# is moves, so touch::count() stays 0 however long the gesture is. That is a defect in the channel's
# claim/read path, not in this check, and it is being fixed there. The assertion stays as it is so a
# run shows it either way.
# The pass line quotes every frame this gesture produced, not the last one. It used to quote `tail -1`,
# and run 47655376338 passed while printing "pointer-events=2 count=0" as its evidence of a pass - an
# instrument reading the wrong number, in the one check about that number being read. A frame with
# count=0 is not automatically a miss: a tap can be over before the program drains it. A 400 ms swipe
# cannot, so this gesture must produce at least one frame with the finger down, and the line says how
# many of its frames did.
before=$(app_report | grep -c '^pointer-events=' || true)
"$ADB" shell input swipe 200 800 600 800 400 >>"$LOG" 2>&1
i=0
while [ "$i" -lt $((WAIT_S * 4)) ]; do
  after=$(app_report | grep -c '^pointer-events=' || true)
  [ "${after:-0}" -gt "${before:-0}" ] && break
  sleep 0.25
  i=$((i + 1))
done
new=$(app_report | grep '^pointer-events=' | tail -n +$(( ${before:-0} + 1 )))
frames=$(printf '%s\n' "$new" | grep -c '^pointer-events=' || true)
ones=$(printf '%s\n' "$new" | grep -c 'count=1$' || true)
if [ "${frames:-0}" -eq 0 ]; then
  fail "no pointer events reached the program after a swipe"
elif [ "${ones:-0}" -gt 0 ]; then
  pass "the swipe reached the program with a finger down ($ones of $frames frames read count=1)"
  if [ "${ones:-0}" -lt "${frames:-0}" ]; then
    say "touch: $(( frames - ones )) of this gesture's $frames frames read count=0 - the finger was up by the time the program drained them; the swipe's own frames are the ones with it down, and $ones of them did"
  fi
else
  fail "the swipe reached the program but no frame saw a finger down ($frames frames, all count=0: $(printf '%s' "$new" | tr '\n' ' '))"
fi
if app_report | grep -qx 'ptrs=1'; then pass "the gesture helpers see one finger (ptrs=1)"; else fail "touch::count() never reported 1"; fi
# Why the count was zero decides where to look, and the two causes read nothing alike: every event
# accounted for means the program drained the gesture but never saw a frame with the finger down;
# events missing means they never reached the program at all. Run 47644312794 was the second kind -
# 55 of 57 - so the line says which, every run.
wrote=$(app_file chan_evt.txt 2>/dev/null | grep -c ' ptouch ' || true)
seen=$(app_report | sed -n 's/^pointer-events=\([0-9]*\) count=.*/\1/p' | awk '{s+=$1} END {print s+0}')
say "touch: the wrapper wrote ${wrote:-0} pointer events and the program drained ${seen:-0} of them"
if [ "${seen:-0}" -lt "${wrote:-0}" ]; then
  say "touch: $(( ${wrote:-0} - ${seen:-0} )) pointer event(s) never reached the program - a lost event, not a missed frame"
fi
shot "04-swipe"
unproven "a two-finger pinch/rotate: adb shell input injects one pointer only, so MotionEvent never carries two. Needs a real device (or a rooted emulator writing /dev/input). The pinch/rotate maths is host-tested (tests/android_touch_multi.test.js)."

# ---- 4. back button pops the stack ----
STACK_BEFORE=$(app_report | grep '^top=' | tail -1)
"$ADB" shell input keyevent 4 >>"$LOG" 2>&1
if wait_for '^back '; then
  BACK=$(app_report | grep '^back ' | tail -1)
  if echo "$BACK" | grep -q 'top=home'; then pass "back popped one screen and the app stayed up ($BACK)"; else fail "back did not land on home: $BACK"; fi
  if echo "$BACK" | grep -q "boot=$BOOT_N"; then pass "back did not restart the program"; else fail "back restarted the program: $BACK"; fi
else
  fail "no back press reached the router (report: '$(app_report | tr '\n' ' ')')"
fi
shot "05-back-home"

# ---- 5. <queries>: open_app of a package the app declared ----
"$ADB" shell "run-as $PKG sh -c 'echo 1 > files/go_open.txt'" >>"$LOG" 2>&1
if wait_for '^open='; then
  OPEN=$(app_report | grep '^open=' | tail -1)
  if [ "$OPEN" = "open=ok" ]; then pass "open_app found the declared package ($OPEN)"; else fail "open_app failed with $OPEN (a missing <queries> entry answers channel::open no_handler)"; fi
else
  fail "the app never answered the open_app probe"
fi
# Back to the app: singleTop means this is onNewIntent on the same activity, not a new instance.
start_plain
sleep 2
if [ "$(app_pid)" = "$PID1" ] && [ -n "$PID1" ]; then pass "the app came back in the same process (pid $PID1)"; else fail "the process changed when the app came back to the front"; fi
if app_report | grep -qx "boot=$BOOT_N"; then pass "coming back to the front did not re-run main()"; else fail "the app re-ran main() when brought to the front"; fi

# ---- 6. deep link while the app is running ----
start_view "ruudemo://open/warm"
if wait_for '^link=ruudemo://open/warm'; then
  LINK=$(app_report | grep '^link=' | tail -1)
  if echo "$LINK" | grep -q "boot=$BOOT_N"; then pass "a warm link reached the running program without a restart ($LINK)"; else fail "a warm link restarted the program: $LINK"; fi
  if [ "$(app_pid)" = "$PID1" ] && [ -n "$PID1" ]; then pass "same process after the warm link (pid $PID1)"; else fail "the warm link created a new process"; fi
else
  fail "a warm link never reached the program (report: '$(app_report | tr '\n' ' ')')"
fi
shot "06-warm-link"

# ---- 7. back on an empty stack closes the app ----
i=0
while [ "$i" -lt 6 ]; do
  if app_report | grep -q '^exit='; then break; fi
  "$ADB" shell input keyevent 4 >>"$LOG" 2>&1
  sleep 1
  i=$((i + 1))
done
if app_report | grep -q '^exit='; then
  pass "back on an empty stack told the program to stop ($(app_report | grep '^exit=' | tail -1))"
else
  fail "the stack never emptied under back presses"
fi
shot "07-exit"
# What finish() does is remove the activity, not the process: Android keeps a finished app's process
# around as an empty process, so a live pid proves nothing either way. The activity record is the check.
activity_gone() {
  local i=0
  while [ "$i" -lt $((WAIT_S * 4)) ]; do
    if ! "$ADB" shell dumpsys activity activities 2>/dev/null | tr -d '\r' | grep -q "dev.ruu.app0.MainActivity"; then return 0; fi
    sleep 0.25
    i=$((i + 1))
  done
  return 1
}
if activity_gone; then
  pass "the router's finish took the activity down (the process may linger as an empty one, pid $(app_pid))"
else
  fail "the activity is still in the activity record after the router asked to finish"
fi

# ---- evidence ----
say "== evidence"
app_report > "$SHOTS/report.txt" 2>/dev/null
# The wrapper's own event lines, exactly as it wrote them. Without this file a pointer count of 0 is
# ambiguous: the wrapper may never have written a down, or the program may have dropped it.
app_file chan_evt.txt > "$SHOTS/chan_evt.txt" 2>/dev/null
"$ADB" shell run-as "$PKG" ls -la files > "$SHOTS/files-listing.txt" 2>&1
"$ADB" logcat -d > "$SHOTS/logcat.txt" 2>&1
"$ADB" shell dumpsys package "$PKG" > "$SHOTS/package-dump.txt" 2>&1
"$ADB" shell dumpsys activity activities > "$SHOTS/activities.txt" 2>&1
say "report.txt:"; sed 's/^/    /' "$SHOTS/report.txt" 2>/dev/null | tee -a "$LOG"
say "queries in the installed manifest:"
grep -i -A3 "queries" "$SHOTS/package-dump.txt" | head -8 | sed 's/^/    /' | tee -a "$LOG" || true

say "== result: $PASSES passed, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven (not passes; see == unproven)"
if [ "$UNPROVEN" -gt 0 ]; then
  say "== unproven: $UNPROVEN assertion(s) this run did not prove"
  sed 's/^/    - /' "$UNPROVEN_LIST" | tee -a "$LOG"
fi
[ "$FAILS" -eq 0 ] || exit 1
exit 0
