#!/bin/bash
# The surface is created once and never taken away while the app is in steady state.
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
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

# Every assertion in this file and in the drives that source it announces itself when it passes, and
# the drive closes with a count against the number it expects. The reason is run 48481757584: an
# unterminated string had swallowed the hand-off assertion into the previous message's argument, so it
# never ran, and the drive still printed PASS. Silence that reads like success is the defect this
# discipline exists to remove - a missing line and a count that does not add up are visible; a missing
# assertion on its own is not.
AS_N=${AS_N:-0}
AS_OK=${AS_OK:-0}
as_pass() { AS_N=$((AS_N + 1)); AS_OK=$((AS_OK + 1)); echo "--- PASS: $1"; }
as_check() { # name, message-on-fail, then the test
  local name=$1 msg=$2; shift 2
  if "$@"; then as_pass "$name"; else sc_fail "$msg"; fi
}
as_check_wait() { # name, message-on-fail, then wait_count's arguments
  local name=$1 msg=$2; shift 2
  if wait_count "$@"; then as_pass "$name"; else sc_fail "$msg"; fi
}
# The number of assertions a phase actually ran, published so a caller that sums phases does not have to
# keep its own copy of this phase's size. Two runs today went red because an assertion was added inside
# assert_surface_stable and the hand-written total elsewhere was not updated; a total that is summed from
# numbers the phases publish cannot drift that way.
SC_LAST_PHASE_N=0
# The number of assertion call sites in a function, read from the file that defines it. A phase that
# carries its own size by hand drifts the moment an assertion is added next to it, which is what turned
# two runs red today while every assertion in them passed. Each site in a phase like this runs once, so
# the call-site count is the run count. If an assertion ever moves inside a conditional or a loop the
# derived number comes out LOW and the phase goes red, which is the safe direction: it cannot quietly
# pass with more assertions than it claims.
sc_assertion_count() { # function name, file it is defined in
  sed -n "/^$1() {/,/^}\$/p" "${2:-${BASH_SOURCE[0]}}" | grep -c '^  as_check '
}

as_summary() { # label, expected in this phase, count before the phase
  local label=$1 exp=$2 n0=${3:-0} ran=$((AS_N - ${3:-0}))
  SC_LAST_PHASE_N=$ran
  echo "--- assertions $label: $ran ran, $AS_OK passed in total, this phase expects $exp"
  [ "$ran" -eq "$exp" ] || sc_fail "$label: $ran assertions ran but this drive expects $exp. A count that does not add up means an assertion did not run, and a run where an assertion silently did not run is not a pass whatever else it printed"
}

sc_log() { adbt logcat -d 2>/dev/null | tr -d '\r'; }
sc_count() { sc_log | grep -cF -- "$1"; }
sc_say() { echo "--- $*"; }

sc_fail() {
  echo "::error::$1"
  if command -v adbt >/dev/null 2>&1; then adbt logcat -d > "${SHOTS:-.}/logcat-churn.txt" 2>&1 || true; fi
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
# Activity instances the app itself created. Scoped to the app's own tag on purpose: run 48493788088
# counted a system Contacts line as an instance ("I ContactsPerf: VoicemailContentProvider.onCreate
# start") and failed a launch that had handed one surface to one instance. The loose count was 2, this
# one is 1. The self-test beside this file holds both directions.
sc_instances() { sc_log | grep -cE ' [IWEF] ruu +: onCreate start$'; }
# The surface must not move while the app sits there. That is the property the hand-off count is for, and
# it is asserted over the settled window only: the count at the start of the idle period against the count
# at the end. What happens during the launch is reported, not asserted, because it is not the app's to
# control and every per-instance rule tried here has failed a correct build:
#   48493788088 counted a system Contacts line as a second instance;
#   48498488055 built two instances 11 ms apart and the first died before it had a window, so one hand-off
#     across two instances was correct;
#   48501463542 was handed a surface a second time 726 ms after the first, during its own first paint,
#     with no second surfaceCreated - a geometry change, not a second instance.
# A hand-off that keeps happening is the defect: that is a surface rebuilt on a timer, which drops frames
# and, on a build without the EGL rebuild, stops presenting.
# The idle-window hand-off assertion, read as the property instead of a count over a buffer.
# Run 48504254008 is why. On the ps16k image the WebView processes crash-loop and write about 1500
# `E chromium` lines a second; the 256 KB buffer rolled during the 60 s window and evicted the two
# "gfx: surface replaced" lines the launch had written. The closing count came back 0 against an
# opening count of 2, and the assertion called the eviction a hand-off - a red on a correct build,
# from a check that read a line count instead of the property. So the window is bounded by its own
# timestamps: the newest line before the window opens is the marker, a hand-off only counts if its
# own timestamp is at or after that marker, and the buffer has to still reach back past the marker
# for a zero to mean anything. An unreadable window is a red, never a pass.
sc_last_ts() { sc_log | sed -n 's/^\([0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]\.[0-9][0-9][0-9]\).*/\1/p' | tail -1; }
sc_first_ts() { sc_log | sed -n 's/^\([0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]\.[0-9][0-9][0-9]\).*/\1/p' | head -1; }
sc_handoffs_since() { # marker -> hand-off lines whose own timestamp is at or after it
  sc_log | awk -v m="${1:-}" 'match($0, /^[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]\.[0-9][0-9][0-9]/) { ts = substr($0, 1, 18); if (m != "" && ts >= m && /gfx: surface replaced/) n++ } END { print n + 0 }'
}
sc_window_covered() { # oldest line in the buffer, window start marker
  awk -v a="${1:-}" -v b="${2:-}" 'BEGIN { if (a == "" || b == "") exit 1; exit (a <= b) ? 0 : 1 }'
}
sc_handoff_still() { # hand-offs inside the window, oldest line in the buffer, window start marker
  [ "${1:-0}" = "0" ] && sc_window_covered "${2:-}" "${3:-}"
}
# The log has to survive the window. On the ps16k image the WebView processes crash-loop and flood
# the buffer, which is what evicted the launch lines in 48504254008. A bigger buffer and that one tag
# dropped at the source keep the window readable; sc_window_covered is what makes a buffer that rolls
# anyway a loud red instead of a quiet pass.
sc_quiet_log() {
  adbt logcat -G 32M >/dev/null 2>&1 || true
  adbt shell setprop log.tag.chromium ASSERT >/dev/null 2>&1 || true
  adbt logcat -c >/dev/null 2>&1 || true
}
# A frame number that exists and is above the one before it.
sc_frame_rose() { [ -n "$1" ] && [ "$1" -gt "$2" ]; }
# One application at least, and never more than there were instances to apply it for.
sc_within() { [ "${1:-0}" -ge 1 ] && [ "${1:-0}" -le "${2:-0}" ]; }
# The app can only apply padding it was dispatched. applied, instances, dispatches: never more than one
# application per instance, and an application whenever a dispatch did arrive; with no dispatch at all
# there is nothing to apply and the app draws edge to edge (masrofy-insets.sh is the proof of that path).
# The surface has to lie inside the system bars exactly once. There are two ways that happens and the
# app is only responsible for one of them:
#   - the platform fits the content to the system windows and dispatches nothing. API 30 image, run
#     48495229798: root 1080x2063 at 0,145 on a 1080x2340 screen, no dispatch in 60 s, no padding, and
#     the content was inside the bars the whole time. Padding here would inset it twice.
#   - the window is drawn edge to edge and the app pads for the bars. API 36 image, run 48493788088:
#     root 1080x2340 at 0,0, three dispatches, applied l=0 t=136 r=0 b=66 against the window's own
#     top=136 bottom=66.
# The root height against the screen height says which platform this is; the padding then has to be the
# one that platform needs, and never both. applied "t b"|none, window insets "t b"|none, root h, screen h.
sc_pad_ok() {
  local a=${1:-none} w=${2:-none} rh=${3:-0} sh=${4:-0}
  [ "$rh" -gt 0 ] && [ "$sh" -gt 0 ] || return 1     # nothing readable is not a pass
  [ "$a" = "none" ] && a="0 0"
  if [ "$rh" -lt "$sh" ]; then
    [ "$a" = "0 0" ]                                 # the platform inset the content: no padding
  else
    [ "$w" = "none" ] && w="0 0"
    [ "$a" = "$w" ]                                  # edge to edge: exactly the window's insets
  fi
}

# The padding rule as three properties, not a count. A second application is legitimate when it is a
# CORRECTION, and a correction grows the padding, happens at most twice, and leaves the final padding
# equal to the window's insets; never shrinking, never a repeat.
# Run 48507316263 is why a count is the wrong shape. On the ps16k image the platform dispatched
# t=136 b=0 twice, the wrapper applied t=136 b=0, then dispatch #3 reported b=66 and the wrapper
# applied the correction - the grow-only path added at e4bedcca doing exactly its job, with the
# surface ending at y=136 and 2138 tall inside a 2340 screen. "Once per instance, never more" failed
# that, which is a check forbidding the fix it exists to protect. The properties below accept it and
# still fail a re-pad loop (the same values twice is not a growth), a shrink, a third application, and
# a final padding that disagrees with the window.
sc_pad_ok_props() { # applied list "t:b t:b" (empty for none), window "t b"|none, root h, screen h
  local list=${1:-} win=${2:-none} rh=${3:-0} sh=${4:-0} n last
  n=$(printf '%s' "$list" | wc -w)
  [ "$n" -le 2 ] || return 1
  if [ "$n" -ge 2 ]; then
    printf '%s' "$list" | awk '{split($1,a,":");split($2,b,":"); if (b[1]<a[1] || b[2]<a[2]) exit 1; if (b[1]==a[1] && b[2]==a[2]) exit 1; exit 0}' || return 1
  fi
  last=$(printf '%s' "$list" | awk '{print $NF}')
  [ -n "$last" ] && last=$(printf '%s' "$last" | tr ':' ' ')
  sc_pad_ok "${last:-none}" "$win" "$rh" "$sh"
}

# A tap that lands on the app's window, not merely on the screen. Run 48477068365 (16 KB) had three
# taps that left no touch line at all - another window had focus - and a tap that never arrives is not
# evidence about the app. So: check what has focus, bring the app back if it is not it, tap, and only
# then ask whether the program drew.
sc_tap() { # x, y -> 0 when the app logged a touch
  local x=${1:-540} y=${2:-300} t0 t1 i try
  t0=$(sc_log | grep -c 'touch: window raw=')
  try=0
  while [ "$try" -lt 4 ]; do
    if ! adbt shell dumpsys window 2>/dev/null | grep -m1 mCurrentFocus | grep -q "${PKG:-com.moashraf.masrofy}"; then
      sc_say "the app does not have focus ($(adbt shell dumpsys window 2>/dev/null | grep -m1 mCurrentFocus | tr -d '\r')), bringing it to the front"
      adbt shell am start -n "${PKG:-com.moashraf.masrofy}/dev.ruu.app0.MainActivity" >/dev/null 2>&1 || true
      sleep 2
    fi
    adbt shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
    adbt shell wm dismiss-keyguard >/dev/null 2>&1 || true
    if [ $((try % 2)) -eq 0 ]; then
      adbt shell input tap "$x" "$y" >/dev/null 2>&1 || true
    else
      adbt shell input touchscreen tap "$x" "$y" >/dev/null 2>&1 || true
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
  local ho0 ho
  local label=$1 secs=$2 c d f0 f1 disp applied ho i n0=$AS_N
  i=0
  while [ "$i" -lt 30 ]; do
    c=$(sc_churn_created)
    [ -n "$c" ] && break
    sleep 1; i=$((i+1))
  done
  as_check "$label: the app logged a surface churn line" "$label: the app never logged a surface churn line, so no surface was accounted for" [ -n "$c" ]
  # The window opens on a settled app, not on a launching one. On the 16 KB image the bottom inset
  # arrives 3.2 s after onCreate: the app applies what it has, starts the surface at 1080x2204, and
  # then corrects the canvas height when the nav bar finally reports itself, which is a second
  # hand-off 1.8 s after the first frame with nobody touching the app. That correction is the app
  # following the window and it names itself in its own line ("insets applied #2 ... correction 1"),
  # so it is counted as its own number below rather than read as a timer. Waiting for frames, insets
  # and hand-offs all to stand still is what makes the 60 s window a test of the app sitting there
  # instead of a test of the launch still finishing.
  local still=0 last="" now
  i=0
  while [ "$i" -lt 40 ] && [ "$still" -lt 4 ]; do
    now="$(sc_frames)|$(sc_handoffs)|$(sc_log | grep -c 'insets applied #')"
    if [ "$now" = "$last" ]; then still=$((still+1)); else still=0; fi
    last=$now
    sleep 1; i=$((i+1))
  done
  sc_say "$label: settled after ${i}s of watching (frames|hand-offs|insets $last), so the window opens on an app that has stopped changing"
  d=$(sc_churn_destroyed); f0=$(sc_frames)
  ho0=$(sc_handoffs)
  w0=$(sc_last_ts)
  sc_say "$label: steady state for $secs s, starting at created $c destroyed $d frame ${f0:-none}, gfx hand-offs $ho0, the window opens at ${w0:-an unreadable timestamp}"
  sleep "$secs"
  c=$(sc_churn_created); d=$(sc_churn_destroyed); f1=$(sc_frames)
  disp=$(sc_log | grep -c 'insets dispatch #')
  # Dispatches that carried a non-zero inset. A dispatch of all zeros is the wrapper's full-bleed case
  # and legitimately applies nothing, so the application count is checked against these, not against
  # every dispatch line.
  nzdisp=$(sc_log | grep 'insets dispatch #' | grep -cvE ' l=0 t=0 r=0 b=0 ')
  applied=$(sc_log | grep -c 'insets applied #')
  sc_say "$label: after $secs s: created $c destroyed $d frame ${f1:-none}, gfx hand-offs $(sc_handoffs), inset dispatches $disp ($nzdisp with a non-zero inset), applied $applied"
  # The inset correction is expected on a device that reports its bottom inset late, and it costs one
  # hand-off; more than one, or a correction the app did not name, is a different defect.
  local corr
  corr=$(sc_log | grep -c 'correction 1')
  sc_say "$label: the app corrected the canvas geometry $corr time(s) after the first frame (a late bottom inset, named in its own log line)"
  as_check "$label: at most one inset correction after launch" "$label: the app corrected its geometry $corr times, and only the first correction is the app following a late inset; a second one is a window that keeps changing under it" [ "$corr" -le 1 ]
  as_check "$label: the surface is created once" "$label: the surface was created $c times in $secs s of steady state; a steady-state launch creates it once. A surface rebuilt on a timer drops frames, burns battery, and on a build that cannot bring EGL up again after a hand-off it stops presenting entirely" [ "$c" = "1" ]
  as_check "$label: the surface is never destroyed" "$label: the surface was destroyed $d times in $secs s of steady state; nothing may take it away while the app is only running" [ "$d" = "0" ]
  # An idle canvas app presents nothing: with no input and nothing animating there is no frame to
  # draw, so "the frame number rose while it sat there" is not a property of a correct app. Run
  # 48467923447 failed on exactly that and the assertion was wrong, not the app: created 1 destroyed
  # 0, frame 1 the whole minute. Movement is proven the only way that means anything - a tap, then a
  # frame - and the two steps are asserted separately, because run 48470340082 showed a tap that
  # never reached the app at all (no touch line in the device log) being reported as an app that did
  # not draw. A tap that did not arrive is not evidence about the program.
  local t0 t1
  t0=$(sc_log | grep -c 'touch: window raw=')
  as_check "$label: the tap reaches the app's window" "$label: four taps at ${SC_TAP_X:-540},${SC_TAP_Y:-300} never reached the app (touch lines $t0 -> $(sc_log | grep -c 'touch: window raw=')), so the input never got to the window and nothing about drawing was tested" sc_tap "${SC_TAP_X:-540}" "${SC_TAP_Y:-300}"
  t1=$(sc_log | grep -c 'touch: window raw=')
  i=0
  while [ "$i" -lt 15 ]; do
    f1=$(sc_frames)
    [ -n "$f1" ] && [ "$f1" -gt "${f0:-0}" ] && break
    sleep 1; i=$((i+1))
  done
  sc_say "$label: the tap reached the app (touch lines $t0 -> $t1), frame $f0 -> ${f1:-none}"
  as_check "$label: a frame is drawn after the tap" "$label: the app received the touch and drew no frame in 15 s (frame ${f0:-none} -> ${f1:-none}), so the picture is not moving under a finger" sc_frame_rose "$f1" "${f0:-0}"
  # Once per INSTANCE, not once per log: the cold start on this device builds two activity instances
  # (run 48483523863: onCreate at 06:01:17.304 and 06:01:18.767 in one pid), and each of them reaches
  # the latch with its own window, so two applications across two instances is the rule holding. What
  # must never happen is one instance applying twice, which is the re-pad loop that rebuilt the surface,
  # and the surface counters below are the direct evidence that it did not.
  # Counted from the app's own log line and nothing else. Run 48493788088 is the case this exists for:
  # `grep -cF 'onCreate start'` also matched the system's Contacts line ("I ContactsPerf:
  # VoicemailContentProvider.onCreate start"), so a one-instance launch was counted as two and the
  # hand-off assertion below failed a build that had handed exactly one surface to exactly one instance.
  # A count that takes in another process's line is a proxy for the thing, not the thing.
  applied_list=$(sc_log | grep -o 'insets applied #[0-9]* l=[0-9]* t=[0-9]* r=[0-9]* b=[0-9]*' | sed -n 's/.* t=\([0-9]*\) r=[0-9]* b=\([0-9]*\)/\1:\2/p' | tr '\n' ' ' | sed 's/ *$//')
  applied_tb=$(sc_log | grep -o 'insets applied #[0-9]* l=[0-9]* t=[0-9]* r=[0-9]* b=[0-9]*' | tail -1 \
    | sed -n 's/.*t=\([0-9]*\) r=[0-9]* b=\([0-9]*\)/\1 \2/p')
  window_tb=$(sc_log | grep -o 'insets top=[0-9]* bottom=[0-9]*' | tail -1 \
    | sed -n 's/insets top=\([0-9]*\) bottom=\([0-9]*\)/\1 \2/p')
  root_h=$(sc_log | grep -o ' root=[0-9]*x[0-9]*' | tail -1 | sed 's/.*x//')
  screen_h=$(adbt shell wm size 2>/dev/null | tr -d '\r' | sed -n 's/.* \([0-9]*\)x\([0-9]*\)$/\2/p')
  instances=$(sc_instances)
  # Run 48494316796 and 48494308465 failed this with 0 applied across 0 dispatches, on a headless
  # emulator that sent the app no insets at all in the 60 s window, while run 48493788088 with the same
  # script got 3 dispatches and applied 1. Demanding an application whether or not the platform sent one
  # makes the check a statement about the emulator; the standard that holds either way is one application
  # per instance at most, and an application whenever a dispatch arrived.
  as_check "$label: the padding is the window's insets, corrected at most twice, never shrunk" "$label: the insets padding was applied as [${applied_list:-nothing}] across $instances activity instance(s) ($disp dispatches, $nzdisp of them carrying a non-zero inset). A second application is legitimate only as a correction: it must grow the padding, there may be at most two applications in all, and the last one has to equal the window's insets, with the surface ending inside the bars exactly once. A repeat of the same values is a re-pad loop, a smaller value is a shrink, a third application is a loop, and a final padding that disagrees with the window leaves the content under a bar or inset twice" sc_pad_ok_props "$applied_list" "${window_tb:-none}" "${root_h:-0}" "${screen_h:-0}"
  inside=$(sc_handoffs_since "$w0")
  first=$(sc_first_ts)
  sc_say "$label: $inside gfx hand-off line(s) carry a timestamp at or after ${w0:-none}; the oldest line in the buffer is ${first:-none}"
  as_check "$label: the surface does not move while the app sits there" "$label: $inside gfx hand-off line(s) carry a timestamp inside the ${secs} s window that opens at ${w0:-nothing readable}, and the oldest line in the buffer is ${first:-nothing readable} against that marker. A hand-off during the idle window is a surface rebuilt with nobody touching the app, which drops frames, burns battery, and on a build without the EGL rebuild stops presenting. An oldest line newer than the marker means the buffer rolled and the window could not be read at all: that is a red, not a pass, because a zero counted over an unreadable window proves nothing about the surface" sc_handoff_still "$inside" "$first" "$w0"
  # The expected number is counted from this function's own assertion call sites rather than written
  # here, so an assertion added above cannot leave a stale total behind: this phase was 7 and became 8
  # when the inset correction got its own check, and a run went red on the 7 while every assertion
  # passed. Each site runs once, so the call-site count is the run count. If an assertion ever moves
  # inside a conditional or a loop the derived number comes out LOW and the phase goes red, which is
  # the safe direction: it cannot quietly pass with more assertions than it claims.
  local exp
  exp=$(sc_assertion_count assert_surface_stable)
  # A derivation that reads nothing (the function renamed, the file moved) would make the phase claim
  # zero assertions and pass with no count checked at all, so an empty derivation is a red of its own.
  [ "$exp" -ge 6 ] || fail "$label: the phase's assertion count was derived as $exp, which is too low to be this phase; the derivation is broken and the count cannot be trusted"
  as_summary "$label" "$exp" "$n0"
  echo "PASS surface: created 1, destroyed 0, one gfx hand-off, over $secs s idle, frame $f0 -> $f1 on a tap, inset dispatches $disp applied $applied across $instances instances"
}
