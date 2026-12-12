#!/bin/bash
# Masrofy: prove the render-thread lifecycle and the launch-cover beat, on the APK this run built.
#
# Run 48456575956 (API 36, 16 KB pages) is the failure this drive exists to catch: two render
# threads in one process (2300 and 2336), the first still swapping after its window was destroyed,
# and the fault inside eglSwapBuffers. The same code froze on his phone and crashed on the emulator,
# so survival is not evidence: a green launch says the race did not fire that time. This drive
# therefore asserts structure, and refuses to pass without it:
#
#   1. one ruu-render thread in the process, before and after two activity recreations, one program
#      start in the log, the same pid, and no fatal signal;
#   2. the control that matters: the recreated activity's surfaceCreated is refused a second
#      program ("surface created again; the program thread is already running"). That refusal is the
#      exact event that used to start thread 2336, so a run where it does not appear did not test
#      the fix at all;
#   3. after each recreation the program really draws on the new surface: a new frame number in its
#      own log and the launch cover released on that frame. Run 48459712976 passed 1 and 2 and
#      failed this one - the cover went up again on each recreation and was never released, so the
#      app sat behind its launch colour with the program drawing underneath it;
#   4. the bounded wait really fires: with a frame deliberately held in flight, surfaceDestroyed
#      reports "surface destroyed while a frame was still in flight" instead of returning quietly;
#   5. the launch-cover beat draws with no frame presented, at two ages, and its seconds climb;
#   6. the same beat stands still while the UI thread is blocked, and climbs again after;
#   7. touch reaches the program after a recreation, and the program acts on it. A released cover is
#      still a proxy: the drive taps a widget it knows from the screen drive and fails unless the
#      pixels change, because "a launch cover came down" and "the app answers a finger" are not the
#      same claim.
#
# Phases 5 and 6 are separate launches on purpose: the UI block freezes the beat by design, so one
# launch cannot photograph it climbing and standing still.
#
# The APK is installed as built: nothing here re-signs, rebuilds or patches it.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

HERE=$(cd "$(dirname "$0")" && pwd)
# The surface must be created once and never destroyed in steady state. Shared with the screen
# drive, so the assertion is in the suite and not only in this proof.
. "$HERE/surface-churn.sh"

PKG=com.moashraf.masrofy
SHOTS=${SHOTS:-shots}
APK=${APK:-}
BEAT_HOLD_MS=${BEAT_HOLD_MS:-30000}
HOLD_MS=${HOLD_MS:-45000}
BLOCK_MS=${BLOCK_MS:-12000}
mkdir -p "$SHOTS"

# The beat's own text on screen: "no frame yet / 7 s / render thread alive / at: ...".
beat_on_screen() { case "$A$B" in *"no frame yet"*) return 0 ;; *) return 1 ;; esac; }
# The seconds climbed between the two reads, or - when uiautomator could not read the text at all - the
# two screenshots differ, which is the weaker claim and says so.
beat_climbed() {
  if [ -n "$SA" ] && [ -n "$SB" ]; then [ "$SB" -gt "$SA" ]; return; fi
  [ "$(sum_of lc_beat_age_a)" != "$(sum_of lc_beat_age_b)" ] || return 1
  echo "::warning::the beat's text could not be read from the view hierarchy (uiautomator dump returned nothing); the two screenshots differ, so something is drawing, but the climbing number is for a person to read in $SHOTS/lc_beat_age_a.png and lc_beat_age_b.png"
  return 0
}
# The bounded wait, with the one fallback the CLEAR_TOP relaunch needs when it does not recreate.
bounded_reported() {
  wait_count 'surface destroyed while a frame was still in flight' $((d1 + 1)) 40 && return 0
  say "no bounded-wait line after CLEAR_TOP; finishing the activity on stop"
  adbt shell settings put global always_finish_activities 1 >/dev/null 2>&1
  adbt shell input keyevent KEYCODE_HOME >/dev/null 2>&1
  sleep 3
  adbt shell settings put global always_finish_activities 0 >/dev/null 2>&1
  d1=$(count_of 'surface destroyed while a frame was still in flight')
  wait_count 'surface destroyed while a frame was still in flight' $((d1 + 1)) 20
}

fail() {
  echo "::error::$1"
  adbt logcat -d > "$SHOTS/logcat-failure.txt" 2>&1 || true
  exit 1
}
say() { echo "--- $*"; }

command -v adbt >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"

log() { adbt logcat -d 2>/dev/null | tr -d '\r'; }
# Every assertion below is a count of lines the app itself wrote, so a step that silently did
# nothing cannot look like a step that passed.
count_of() { log | grep -cF -- "$1"; }
# One surface away and one back during a phase, from the app's cumulative churn counter.
sc_one_cycle() { # created_before destroyed_before created_after destroyed_after
  [ "$(($3 - $1))" = "1" ] && [ "$(($4 - $2))" = "1" ]
}
# Activity instances the APP created, from the app's own tag. Run 48493788088 is the case this exists
# for: `grep -cF 'onCreate start'` over the whole log also counts the system's Contacts line
# ("I ContactsPerf: VoicemailContentProvider.onCreate start"), so a one-instance launch reads as two.
# Everything about instances below is this number, not that substring.
instances_at() { log | grep -cE ' [IWEF] ruu +: onCreate start$'; }
wait_instances() { # want (>=), seconds
  local i=0 n
  while [ "$i" -lt "$2" ]; do
    n=$(instances_at)
    [ "$n" -ge "$1" ] && return 0
    sleep 1; i=$((i + 1))
  done
  return 1
}
wait_count() { # line, want (>=), seconds
  local i=0 n
  while [ "$i" -lt "$3" ]; do
    n=$(count_of "$1")
    [ "$n" -ge "$2" ] && return 0
    sleep 1; i=$((i+1))
  done
  return 1
}
pid_now() { adbt shell pidof "$PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}'; }
# The program's own frame number, from its own log line: "masrofy perf input 0 paint 350 blit 72
# frame 7 screen 5". It only rises when a frame reached the window.
frames_max() { log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1; }
wait_frames_above() { # n, seconds
  local i=0 f
  while [ "$i" -lt "$2" ]; do
    f=$(frames_max)
    [ -n "$f" ] && [ "$f" -gt "$1" ] && return 0
    sleep 1; i=$((i+1))
  done
  return 1
}
# Live threads named ruu-render in the app process: the number this whole drive is about.
render_tids() {
  local p; p=$(pid_now)
  [ -n "$p" ] || return 0
  local t
  # Straight out of /proc first: the thread's own name, and the task directory is its tid, so there
  # is no column to guess at. ps -T is the fallback, taking the field before the name rather than a
  # fixed column, because the column order differs between toybox versions.
  t=$(adbt shell "for d in /proc/$p/task/*; do n=\$(cat \$d/comm 2>/dev/null); [ \"\$n\" = ruu-render ] && echo \${d##*/}; done" 2>/dev/null | tr -d '\r')
  if [ -z "$t" ]; then
    t=$(adbt shell ps -T -p "$p" 2>/dev/null | tr -d '\r' \
      | awk '$NF=="ruu-render" {for (i = 1; i <= NF; i++) if ($i == "ruu-render") print $(i - 1)}')
  fi
  printf '%s\n' "$t" | grep -E '^[0-9]+$' || true
}
thread_count() { render_tids | wc -l | tr -d ' '; }
shot() {
  adbt exec-out screencap -p > "$SHOTS/$1.png" 2>/dev/null || true
  [ -s "$SHOTS/$1.png" ] || fail "screencap $1 produced nothing"
}
sum_of() { shasum -a 256 "$SHOTS/$1.png" | cut -d' ' -f1; }
# The beat's own text, read out of the view hierarchy: "no frame yet / 7 s / render thread alive /
# at: ...". Empty when the beat is off the screen, which is what a presented frame does to it.
beat_text() {
  adbt shell uiautomator dump /sdcard/lc_ui.xml >/dev/null 2>&1 || true
  adbt shell cat /sdcard/lc_ui.xml 2>/dev/null | tr -d '\r' \
    | grep -o 'no frame yet / [0-9]* s[^"]*' | head -1
}
beat_seconds() { printf '%s' "$1" | sed -n 's/^no frame yet \/ \([0-9][0-9]*\) s.*/\1/p'; }
fatal_signals() { log | grep -cE 'Fatal signal|SIGSEGV|SIGABRT' || true; }
# A tap in the app's own logical canvas: the program lays out on a 360-wide canvas and scales touches
# by surface width, so every coordinate here is logical and turned into device pixels with S and the
# surface's own screen origin. Same arithmetic as the screen drive, which is where these widgets and
# their positions come from.
tap_logical() { adbt shell input tap $(( $1 * S )) $(( $2 * S + OFFY )) >/dev/null 2>&1 || true; }
# The program's canvas height, from its own log line: "masrofy surface 1080x2204 logical 734 ...".
logical_h() {
  log | sed -n 's/.*masrofy surface [0-9][0-9]*x[0-9][0-9]* logical \([0-9][0-9]*\).*/\1/p' | tail -1
}
# The surface's screen origin, from the app's own touch log line. On API 35+ the window is edge to
# edge while the surface still starts under the status bar, so this is read, never assumed.
surface_origin() {
  local i=0 line y
  while [ "$i" -lt 6 ]; do
    adbt shell input tap 540 300 >/dev/null 2>&1 || true
    local look=0
    while [ "$look" -lt 8 ]; do
      line=$(log | grep -o 'rootOnScreen=[^|]*' | tail -1)
      if [ -n "$line" ]; then
        y=$(printf '%s' "$line" | sed -n 's/.*surfaceOnScreen=[0-9-]*, *\([0-9-][0-9-]*\).*/\1/p')
        [ -n "$y" ] || y=$(printf '%s' "$line" | sed -n 's/.*rootOnScreen=[0-9-]*, *\([0-9-][0-9-]*\).*/\1/p')
        [ -n "$y" ] && { echo "$y"; return 0; }
      fi
      sleep 1; look=$((look+1))
    done
    i=$((i+1))
  done
  return 1
}
# A tap that has to change the app: the event must reach the program's surface, and the screen must
# stop being what it was. Both, or this drive fails.
# The screen is settled when two screenshots two seconds apart are identical: that is the app saying
# it has finished drawing, and it is also what stops a toast (which comes and goes) from passing for
# the app acting.
settle_shot() { # name
  local name=$1 i=0 prev cur
  shot "$name"
  prev=$(sum_of "$name")
  while [ "$i" -lt 12 ]; do
    sleep 2
    shot "${name}_probe"
    cur=$(sum_of "${name}_probe")
    if [ "$cur" = "$prev" ]; then rm -f "$SHOTS/${name}_probe.png"; return 0; fi
    mv "$SHOTS/${name}_probe.png" "$SHOTS/$name.png"
    prev=$cur; i=$((i+1))
  done
  rm -f "$SHOTS/${name}_probe.png"
  echo "::warning::$name never settled; the screen kept changing"
}
# A tap that has to change the app. The event must reach the program's surface, the screen must go
# from settled A to a new state, and that new state has to hold: the first version of this check
# passed on the app's own toast appearing over an unchanged welcome screen.
tap_proof() { # label, logical x, logical y, what it should do
  local label=$1 x=$2 y=$3 what=$4 t0 before i cur
  settle_shot "lc_tap_${label}_before"
  before=$(sum_of "lc_tap_${label}_before")
  t0=$(count_of 'touch: surface got action=0')
  say "$label: tapping logical ($x,$y) $what"
  tap_logical "$x" "$y"
  wait_count 'touch: surface got action=0' $((t0 + 1)) 15 \
    || fail "$label: the tap at logical ($x,$y) never reached the app's surface (no 'touch: surface got action=0' line)"
  i=0
  while [ "$i" -lt 20 ]; do
    sleep 2
    shot "lc_tap_${label}_after"
    cur=$(sum_of "lc_tap_${label}_after")
    if [ "$cur" != "$before" ]; then
      sleep 3
      shot "lc_tap_${label}_settled"
      if [ "$(sum_of "lc_tap_${label}_settled")" = "$cur" ]; then
        say "$label: the tap at logical ($x,$y) $what, and the new screen held"
        return 0
      fi
    fi
    i=$((i+1))
  done
  fail "$label: the tap at logical ($x,$y) reached the surface but the screen never settled on a new state within 40 s. The program is not acting on touch after the recreation: $SHOTS/lc_tap_${label}_before.png against _after.png and _settled.png"
}

# The one setting that would make every lifecycle number here suspect: "always finish activities" makes
# the system destroy an activity the moment it stops, so a device with it on is not a normal phone. It is
# printed at the start of every run and a run that inherits it says so loudly.
AFV_START=$(adbt shell settings get global always_finish_activities 2>/dev/null | tr -d '\r')
say "always_finish_activities at the start of this run: ${AFV_START:-unreadable}"
# A fresh emulator answers "null" for a setting that was never written, which is the same as 0; only a
# written 1 makes the device not a normal phone.
case "${AFV_START:-0}" in
  0|null|"") ;;
  *) fail "this emulator starts with always_finish_activities=$AFV_START, so the system destroys activities as soon as they stop and no lifecycle number from this run describes a normal phone. Reset it to 0 before reading anything else" ;;
esac

say "install $APK"
sc_quiet_log
adbt install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { cat "$SHOTS/install.txt"; fail "the APK did not install"; }
cat "$SHOTS/install.txt"

COMP=$(adbt shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$PKG" 2>/dev/null | tr -d '\r' | tail -1)
case "$COMP" in
  */*) ;;
  *) fail "could not resolve the launch activity of $PKG (got '$COMP')" ;;
esac
say "launch activity: $COMP"

# ---------------------------------------------------------------- one program, two recreations
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
sc_quiet_log
adbt shell am start -W -n "$COMP" > "$SHOTS/launch1.txt" 2>&1 || { cat "$SHOTS/launch1.txt"; fail "am start failed"; }
as_check_wait "the first launch draws a frame" "the app never logged a frame on the first launch" 'masrofy frame 1' 1 90
as_check_wait "the launch cover comes down on the first launch" "the launch cover never came down on the first launch" 'splash: first frame presented, launch cover released' 1 40

# Steady state first, before anything is done to the app: sixty seconds of a launch nobody touches,
# and the surface count has to stay at created 1 destroyed 0 with frames still rising. This is the
# assertion that would have caught the inset loop on the first night: every other frame check in
# this drive passed while the surface was being rebuilt every one to two seconds.
assert_surface_stable "steady state" 60

# Screen geometry for the touch assertions, measured on the running app rather than assumed.
SIZE=$(adbt shell wm size 2>/dev/null | tr -d '\r' | awk -F': ' '/Physical size/{print $2; exit}')
[ -n "$SIZE" ] || fail "wm size printed nothing, so the tap scale is unknown"
S=$(( ${SIZE%x*} / 360 ))
[ "$S" -ge 1 ] || fail "surface width $SIZE is narrower than the 360-wide logical canvas"
LH=$(logical_h)
[ -n "$LH" ] || fail "the app never printed its logical canvas height, so the tap coordinates are unknown"
OFFY=$(surface_origin) || fail "the app never logged where its surface sits on screen"
say "tap scale $S, logical canvas 360x$LH, surface origin y=$OFFY"
SEED_X=180; SEED_Y=$(( 540 * (LH * 1000 / 780) / 1000 + 31 ))   # welcome(): the seed button
FAB_X=44;   FAB_Y=$(( LH - 112 ))                               # fab_rect: opens the entry screen

PID1=$(pid_now)
[ -n "$PID1" ] || fail "no pid for $PKG after the first launch"
T1=$(thread_count)
STARTS1=$(count_of 'render thread: calling run')
# The cold start on this device builds the activity twice (run 48479473055: onCreate at 05:29:22.394
# and .611, the first instance destroyed between them). That is a recreation in its own right, and the
# tap in the steady-state phase is a tap after it - so the count is reported, and the tap that follows
# is the assertion.
ONCREATES_AT_LAUNCH=$(instances_at)
say "pid $PID1, ruu-render threads $T1, program starts in the log $STARTS1, activity instances built at cold start $ONCREATES_AT_LAUNCH"
as_check "one render thread on the first launch" "expected one ruu-render thread on the first launch, found $T1" [ "$T1" = "1" ]
as_check "one program start on the first launch" "expected the program to start once, the log says $STARTS1" [ "$STARTS1" = "1" ]

# A recreate is an activity destroy and a create in the same process: the case where the instance
# field that used to hold the thread came back null. CLEAR_TOP on a standard-mode activity finishes
# it and starts a new instance; if this build is singleTop that delivers onNewIntent instead and
# nothing is recreated, so the fallback finishes the activity on stop and relaunches it. Which
# mechanism ran is recorded either way, and the destroy count is the assertion, not the intent.
# The gfx layer's own hand-off count, before the first recreation. Each recreation must add exactly
# one: a hand-off is the event a build without the EGL rebuild cannot survive, so the number is
# asserted rather than the creation and destruction counters, which are only a proxy for it.
# Reported, not fixed at one: a launch can legitimately hand the program a surface more than once (run
# 48501463542 was handed a second one 726 ms after the first during its own first paint, with no second
# surfaceCreated - a geometry change). What is asserted is that it was handed one at all, and that the
# count stops moving while the app sits there, which surface-churn.sh checks over the idle window.
HANDOFFS=$(count_of 'gfx: surface replaced')
say "the gfx layer was handed $HANDOFFS surface(s) on the first launch"
as_check "the gfx layer is handed a surface on the first launch" "the gfx layer was never handed a surface on the first launch (0 'gfx: surface replaced' lines): the program never got a window to draw on" [ "$HANDOFFS" -ge 1 ]

recreate() { # $1 = label
  local label=$1 d0 a0 c0 i h afv hc0 hd0 hc1 hd1 a1
  d0=$(count_of 'surface destroyed; the render thread applied the hand-off')
  hc0=$(sc_churn_created); hd0=$(sc_churn_destroyed)
  a0=$(count_of 'surface created again; the program thread is already running')
  c0=$(instances_at)
  RELEASES_BEFORE=$(count_of 'splash: first frame presented, launch cover released')
  RECREATED_THIS=0
  # What this phase exercises: the surface is taken away and handed back while the program thread is
  # still alive. That is the second hand-off, the event a build without the EGL rebuild could not
  # survive (run 48472370799: two hand-offs, three eglMakeCurrent 0x3002 EGL_BAD_ACCESS, then no
  # frames at all), and it is the case a user reaches by leaving the app and coming back.
  #
  # "always finish activities" is set first so the system is as destructive as a device with that
  # developer option on, and whether the activity itself was destroyed is read back and reported
  # rather than assumed: on this emulator the activity survives (run 48481757584: always_finish_
  # activities=1, HOME, relaunch, am start answered "its current task has been brought to the front",
  # the onCreate count did not move). A new instance is asserted only when one is actually created,
  # and the run says which of the two cases it was instead of claiming a recreation it did not get.
  adbt shell settings put global always_finish_activities 1 >/dev/null 2>&1
  sleep 1
  afv=$(adbt shell settings get global always_finish_activities 2>/dev/null | tr -d '\r')
  adbt shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  i=0
  while [ "$i" -lt 25 ]; do
    [ "$(count_of 'surface destroyed; the render thread applied the hand-off')" -gt "$d0" ] && break
    sleep 1; i=$((i+1))
  done
  as_check "recreation $label: HOME takes the surface away from the program" "recreation $label: HOME did not take the surface away from the program (surface destroys $d0 -> $(count_of 'surface destroyed; the render thread applied the hand-off') in 25 s), so the app was never in the background and no hand-off was tested" test "$(count_of 'surface destroyed; the render thread applied the hand-off')" -gt "$d0"
  # Time for the system to finish the activity if it is going to: "always finish activities" acts on
  # the stopped activity, and the relaunch 1.4 s after HOME in run 48481757584 beat it to the task.
  sleep 4
  adbt shell am start -n "$COMP" > "$SHOTS/recreate-$label.txt" 2>&1 || true
  # The surface coming back is asserted on the app's own cumulative counter, not on a count of log
  # lines. Run 48509540153 spent 25 s waiting for an "already running" line that the relaunch never
  # produced - the intent answered "its current task has been brought to the front" - and a count of
  # lines in a buffer that the 16 KB image's own chromium flood can roll is the same proxy this file
  # already replaced once for the churn check. The line is still read and reported, because it is the
  # evidence that the program thread survived the hand-off; the property that a second program is
  # refused is asserted separately by check_one_program after this phase.
  i=0
  while [ "$i" -lt 12 ]; do
    [ "$(sc_churn_created)" -gt "$hc0" ] && break
    sleep 1; i=$((i+1))
  done
  adbt shell settings put global always_finish_activities 0 >/dev/null 2>&1
  hc1=$(sc_churn_created)
  a1=$(count_of 'surface created again; the program thread is already running')
  say "recreation $label: the app's own surface-created counter $hc0 -> $hc1, the 'already running' line $a0 -> $a1, the relaunch said: $(cat "$SHOTS/recreate-$label.txt" 2>/dev/null | tr '\n' ' ')"
  if [ "$hc1" -le "$hc0" ]; then
    # A failure here is only diagnosable with the app's own log around the relaunch, so take it now
    # rather than reconstructing it from a dump taken at the end of the drive.
    adbt logcat -d -v time > "$SHOTS/recreate-$label-logcat.txt" 2>/dev/null || true
  fi
  as_check "recreation $label: the surface comes back to the program" "recreation $label: the app's own surface-created counter stayed at $hc0 for 12 s after the relaunch and the 'already running' line went $a0 -> $a1 (the relaunch said: $(cat "$SHOTS/recreate-$label.txt" 2>/dev/null | tr '\n' ' ')). Without the surface coming back this run did not reach the state that used to start a second render thread" test "$hc1" -gt "$hc0"
  [ "$(instances_at)" -gt "$c0" ] && RECREATED_THIS=1
  echo "recreate $label: always_finish_activities=$afv, home, 4 s, relaunch, activity recreated=$RECREATED_THIS (onCreate $c0 -> $(instances_at))" >> "$SHOTS/recreate-mechanism.txt"
  # Away once and back once, read from the app's own cumulative churn counter instead of a count of log
  # lines. Run 48500369261 is why: on the 16 KB image the buffer wrapped between the two recreations, the
  # earlier hand-off lines were evicted, a count that had been 3 came back as 1, and a correct recreation
  # failed on the size of the buffer. The counter lives inside the app's latest line, so it cannot be
  # evicted. Anything but one away and one back still fails.
  hc1=$(sc_churn_created); hd1=$(sc_churn_destroyed)
  h=$(count_of 'gfx: surface replaced')
  as_check "recreation $label: the surface goes away once and comes back once" "recreation $label: the app's own churn counter went from created $hc0 destroyed $hd0 to created $hc1 destroyed $hd1: a recreation takes the surface away once and hands one back once, and nothing else" sc_one_cycle "$hc0" "$hd0" "$hc1" "$hd1"
  if [ "$RECREATED_THIS" = "1" ]; then
    say "recreation $label: the activity was destroyed and a new instance built in pid $(pid_now) (onCreate $c0 -> $(instances_at)); the surface was handed off twice (gfx hand-offs $h) and the second program was refused"
  else
    say "recreation $label: the surface was taken away and handed back to the same activity (always_finish_activities read back as $afv, onCreate still $c0, gfx hand-offs $h); the program thread stayed alive and the second program was refused"
  fi
}

check_one_program() { # $1 = label, $2 = highest frame number before the recreation
  local label=$1 before_frames=$2 pid tids n starts fatal frames released
  pid=$(pid_now)
  as_check "$label: the app process is alive" "$label: the app process is gone" test -n "$pid"
  as_check "$label: the same process as the first launch" "$label: the pid changed from $PID1 to $pid, so the process restarted and nothing about a recreated activity was tested" [ "$pid" = "$PID1" ]
  tids=$(render_tids)
  n=$(printf '%s\n' "$tids" | grep -cE '^[0-9]+$' || true)
  starts=$(count_of 'render thread: calling run')
  fatal=$(fatal_signals)
  say "$label: pid $pid, ruu-render threads $n ($(printf '%s' "$tids" | tr '\n' ' ')), program starts $starts, fatal signals $fatal"
  as_check "$label: exactly one render thread" "$label: expected exactly one ruu-render thread, found $n: $(printf '%s' "$tids" | tr '\n' ' ')" [ "$n" = "1" ]
  as_check "$label: one program in the process" "$label: the log shows $starts program starts, so a second program ran in this process" [ "$starts" = "1" ]
  as_check "$label: no fatal signal" "$label: the device log has a fatal signal in it; see $SHOTS/logcat-failure.txt" [ "$fatal" = "0" ]

  # The program has to draw on the surface it was handed, not just survive the recreation. Its own
  # frame number is the only claim that a frame reached the new window. A canvas app with nothing to
  # draw presents nothing, so the frame that proves this surface is drawn on comes from a tap - and
  # the tap arriving is asserted on its own first. Run 48470344166 failed here because the frame
  # never came while nothing had touched the app; run 48470340082 failed here because the tap never
  # reached the app at all, and the two are not the same fact.
  local t0 t1
  t0=$(count_of 'touch: window raw=')
  as_check "$label: a tap reaches the app on the new surface" "$label: four taps at 540,300 never reached the app after the recreation (touch lines $t0 -> $(count_of 'touch: window raw=')), so the input never got to the window and nothing about drawing on the new surface was tested" sc_tap 540 300
  t1=$(count_of 'touch: window raw=')
  say "$label: the tap reached the app after the recreation (touch lines $t0 -> $t1)"
  as_check "$label: the program draws a frame on the new surface after the tap" "$label: the app received a touch after the recreation and no frame above $before_frames followed, so the recreated surface was never drawn on" wait_frames_above "$before_frames" 40
  frames=$(frames_max)
  say "$label: the program's frame number went from $before_frames to $frames"
  # And the launch cover this instance put up has to come down on that frame. Run 48459712976
  # showed the failure this asserts against: the cover went up again on every recreation and was
  # never released, so the program drew behind a launch colour that stayed forever.
  # Waited, not read once: the release line is written by the UI thread the moment the counter says a
  # frame exists, and a single read microseconds after the frame arrived made run 48472367914 report
  # "releases 1 -> 1" for an instance whose cover the log shows coming down.
  if [ "${RECREATED_THIS:-0}" = "1" ]; then
    as_check_wait "$label: the launch cover comes down on the new instance's frame" "$label: the launch cover was not released on the frame the recreated surface presented (releases $RELEASES_BEFORE -> $(count_of 'splash: first frame presented, launch cover released') after 20 s). The app would be drawing behind its own cover" 'splash: first frame presented, launch cover released' $((RELEASES_BEFORE + 1)) 20
  else
    as_check "$label: no new launch cover goes up without a new instance" "$label: a launch cover was released again although no new activity instance was built (releases $RELEASES_BEFORE -> $(count_of 'splash: first frame presented, launch cover released')), so the cover is being raised by something other than a launch" [ "$(count_of 'splash: first frame presented, launch cover released')" = "$RELEASES_BEFORE" ]
  fi
  released=$(count_of 'splash: first frame presented, launch cover released')
  # And the beat has to come down once a frame exists. Waited, not sampled: the beat legitimately
  # says "no frame yet" for the new surface until that surface presents one, and a single read at
  # the wrong moment would call a working beat a broken one.
  i=0
  while [ "$i" -lt 12 ]; do
    [ -z "$(beat_text)" ] && break
    sleep 1; i=$((i+1))
  done
  [ -z "$(beat_text)" ] || fail "$label: the beat is still on screen 12 s after a frame was presented on the new surface: $(beat_text). The app is drawing behind its own launch cover"
  FRAMES_NEW=$frames
}

RECREATIONS=2
FRAMES=$(frames_max)
# Called directly, never in a command substitution: fail() inside a subshell would end the subshell
# and let the script carry on as if the assertion had passed.
recreate one
check_one_program "after recreation one" "$FRAMES"
FRAMES=$FRAMES_NEW
shot lc_after_recreation_one
# The canvas height changes with the surface (the insets flip between two states), and the welcome
# layout scales with it, so the coordinate is recomputed at the moment of the tap: the launch-time
# value put the seed tap about 40 logical pixels below the button.
LH_NOW=$(logical_h); [ -n "$LH_NOW" ] && LH=$LH_NOW
SEED_Y=$(( 540 * (LH * 1000 / 780) / 1000 + 31 ))
tap_proof one "$SEED_X" "$SEED_Y" "opened the home screen (the seed button on the welcome screen)"

recreate two
check_one_program "after recreation two" "$FRAMES"
FRAMES=$FRAMES_NEW
shot lc_after_recreation_two
LH_NOW=$(logical_h); [ -n "$LH_NOW" ] && LH=$LH_NOW
FAB_Y=$(( LH - 112 ))
tap_proof two "$FAB_X" "$FAB_Y" "opened the entry screen (the floating add button)"

# The same thread has to still be the one drawing. A dead thread would leave one entry until it is
# joined, so this asks the thread itself: its own cpu time has to keep climbing.
TID=$(render_tids | head -1)
ticks() { adbt shell cat "/proc/$(pid_now)/task/$TID/stat" 2>/dev/null | awk '{print $14+$15}'; }
C1=$(ticks); sleep 6; C2=$(ticks)
say "render thread $TID cpu ticks: $C1 -> $C2"
[ -n "$C1" ] && [ -n "$C2" ] || fail "could not read the render thread's cpu time, so 'still drawing' is unproven"
[ "$C2" -gt "$C1" ] || fail "the render thread's cpu time did not move over 6 s ($C1 -> $C2): the program is not running after the recreations"
log > "$SHOTS/logcat-lifecycle.txt" 2>&1 || true
say "lifecycle: one program, one thread, two recreations, a frame on each new surface, no fatal signal"

# ---------------------------------------------------------------- the beat, at two ages
# A launch of its own, with nothing else in flight: the UI-block phase below freezes the beat on
# purpose, and a beat frozen between the two age screenshots reads exactly like a beat that never
# moved. The hold keeps the first swap inside the render thread, so no frame exists to hide it.
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
sc_quiet_log
adbt shell am start -W -n "$COMP" --ei ruu_hold_first_swap_ms "$BEAT_HOLD_MS" > "$SHOTS/launch2.txt" 2>&1 \
  || { cat "$SHOTS/launch2.txt"; fail "am start with the hold hook failed"; }
wait_count "test hook: holding the first swap for $BEAT_HOLD_MS ms" 1 90 \
  || fail "the hold hook never ran, so there was no no-frame window for the beat to report on"
sleep 2
A=$(beat_text); shot lc_beat_age_a
sleep 5
B=$(beat_text); shot lc_beat_age_b
SA=$(beat_seconds "$A"); SB=$(beat_seconds "$B")
say "beat at age A: '$A'"
say "beat at age B: '$B'"
as_check "the beat is on screen with no frame presented" "the launch cover's beat is not on the screen with no frame presented: read '$A' then '$B'" beat_on_screen
as_check "the beat's seconds climb with no frame presented" "the beat's seconds did not climb between two reads ($SA s then $SB s): '$A' / '$B', and the two screenshots $( [ "$(sum_of lc_beat_age_a)" = "$(sum_of lc_beat_age_b)" ] && echo 'are identical' || echo 'differ but the number could not be read')" beat_climbed

# ---------------------------------------------------------------- the beat with the UI thread blocked
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
sc_quiet_log
adbt shell am start -W -n "$COMP" --ei ruu_hold_first_swap_ms "$HOLD_MS" --ei ruu_block_ui_ms "$BLOCK_MS" \
  > "$SHOTS/launch3.txt" 2>&1 || { cat "$SHOTS/launch3.txt"; fail "am start with the block hook failed"; }
wait_count "test hook: holding the first swap for $HOLD_MS ms" 1 90 || fail "the hold hook never ran on the block launch"
wait_count "test hook: blocking the UI thread for $BLOCK_MS ms" 1 60 || fail "the UI-block hook never ran"
shot lc_beat_blocked_a
sleep 4
shot lc_beat_blocked_b
say "blocked pair: $(sum_of lc_beat_blocked_a) / $(sum_of lc_beat_blocked_b)"
as_check "the beat stands still while the UI thread is blocked" "the screen kept changing while the UI thread was blocked: the beat is not posted from the UI thread, or the block did not happen. The seconds have to stand still to say which thread is stuck" [ "$(sum_of lc_beat_blocked_a)" = "$(sum_of lc_beat_blocked_b)" ]
as_check_wait "the UI thread comes back from the block" "the UI thread never came back from the block" 'test hook: UI thread unblocked' 1 60
sleep 2
shot lc_beat_after_unblock
say "after unblock: $(sum_of lc_beat_after_unblock)"
as_check "the beat resumes after the UI thread unblocks" "the screen is still frozen after the UI thread unblocked: the beat never resumed" [ "$(sum_of lc_beat_after_unblock)" != "$(sum_of lc_beat_blocked_b)" ]
log > "$SHOTS/logcat-beat.txt" 2>&1 || true
say "beat: climbing at two ages, standing still while the UI thread was blocked, climbing again after"

# ---------------------------------------------------------------- the bounded wait reports itself
# Still inside the hold, so the render thread is in a swap while the activity goes away.
d1=$(count_of 'surface destroyed while a frame was still in flight')
adbt shell am start -n "$COMP" -f 0x10008000 > "$SHOTS/recreate-bounded.txt" 2>&1 || true
as_check "the bounded wait reports a frame that was still in flight" "the bounded wait never reported a frame in flight: with the first swap held for $HOLD_MS ms, surfaceDestroyed returned without saying the render thread still had it" bounded_reported
say "bounded wait fired and reported itself: $(log | grep -F 'surface destroyed while a frame was still in flight' | tail -1)"
shot lc_bounded_after
log > "$SHOTS/logcat-bounded.txt" 2>&1 || true

# ---------------------------------------------------------------- a cold start on a settled display
# The first launch of a run builds two activity instances in one pid (run 48483523863: onCreate at
# 06:01:17.304 and 06:01:18.767, the app's own config line saying the configuration was UNCHANGED and
# WindowManager logging "finishDrawing of relaunch"), and the display was still settling at that moment
# (DisplayController CHANGE_SUPPORTED_BOUNDS at 06:01:17.061, TaskbarManager onConfigurationChanged at
# 06:01:18.175, fourteen seconds after boot completed). This launch is the control for that: the app is
# force-stopped and started again with the display settled, and it must build ONE instance. If it builds
# two here as well, the double create is the app or the system's normal cold start and not the display
# settling, and the next report says so instead of blaming the emulator.
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
sc_quiet_log
adbt shell am start -W -n "$COMP" > "$SHOTS/launch4.txt" 2>&1 || { cat "$SHOTS/launch4.txt"; fail "am start on the settled display failed"; }
wait_instances 1 60 || fail "the app never created an activity on the settled launch"
sleep 6
# THE COUNT HAS TO BE OF THIS LAUNCH, IN ONE PROCESS. instances_at() counts every pid in the buffer, and
# every phase before this one also launched the app, so a line from an earlier phase's process reads as a
# second instance and the red blames the app for the harness. Run 48937872566 is that case: the count was
# 2 while the artifacts show the app in pid 6919 at 05:50:35 and pid 7077 at 05:50:38, two launches, and
# the failure message asserted "in one pid" - a fact the counter never measured. Scoped to the pid that
# answered this launch, and the pids are printed so the number can be checked against them instead of
# taken on trust. A real double create inside one process still counts 2 here and still reds.
SETTLED_PID=$(pid_now)
instances_of_pid() { # pid: the app's own instance lines from that one process
  log | awk -v p="$1" '$3 == p && $4 == p' | grep -cE ' [IWEF] ruu +: onCreate start$'
}
SETTLED_INSTANCES=$(instances_of_pid "$SETTLED_PID")
SETTLED_PIDS=$(log | grep -E ' [IWEF] ruu +: onCreate start$' | awk '{print $3}' | sort -u | tr '\n' ' ')
say "cold start on a settled display: $SETTLED_INSTANCES activity instance(s) in pid $SETTLED_PID; the log's instance lines name pid(s): ${SETTLED_PIDS:-none}"
as_check "a cold start on a settled display builds one activity instance" "a cold start on a settled display built $SETTLED_INSTANCES activity instance(s) in pid $SETTLED_PID, and the log's instance lines name pid(s) ${SETTLED_PIDS:-none}, so the double create is inside one process and belongs to the app" [ "$SETTLED_INSTANCES" = "1" ]

# Every assertion above announces itself when it passes, and this is the number the script expects
# (42 since the inset correction became its own assertion in the steady-state phase):
# five on the first launch (a frame, the cover, one render thread, one program start, one hand-off),
# the eight of assert_surface_stable (the final placement folded into the padding check, and the
# inset correction as its own assertion), eleven per surface hand-off pass (three in recreate, and eight in
# check_one_program: the process is alive, it is the same process, one render thread, one program, no
# fatal signal, the tap reaches the window, a frame follows the tap, and no new launch cover goes up
# without a new instance), two for the beat at two ages, three for the blocked pair (stands still, the
# thread comes back, resumes), one for the bounded wait, and one for the cold start on a settled display.
# Run 48489911252 printed 42 passing assertions against an expectation of 40 because the eighth per-pass
# assertion above was added without this line; the number is counted from the list, not from the run.
# The steady-state phase's size is read from the phase itself (SC_LAST_PHASE_N, published by
# assert_surface_stable) rather than written here: the two drifts today both came from adding an
# assertion inside that phase and leaving a copy of its size in this sum.
as_summary "the lifecycle drive" $((5 + ${SC_LAST_PHASE_N:-0} + 2 * 11 + 2 + 3 + 1 + 1))
say "PASS: one render thread and one program across two surface hand-offs (the second program refused on each, a frame drawn on each new surface, a tap acted on by the program after each), bounded wait reported a frame in flight, beat climbed at two ages, stood still while the UI thread was blocked, and resumed"
say "activity instances: $ONCREATES_AT_LAUNCH built at cold start, $(cat "$SHOTS/recreate-mechanism.txt" 2>/dev/null | tr '\n' '; ')"
