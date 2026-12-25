#!/usr/bin/env bash
# emu-startup: run the cold-start instrument (examples/android-startup) in the emulator and print
# the one number it exists for - from the instant the kernel created the process to the instant the
# first frame was presented - beside the facts that make the number mean something: the ABI the
# library was loaded from, the API level, the system image, and the platform's own `am start -W`
# TotalTime for the same launch.
#
#   tools/emu-startup.sh out/dev.ruu.startup-debug.apk
#
# What it does, in order:
#   1. records the device: API level, release, abilist, the installed app's primaryCpuAbi, the
#      system image's fingerprint, and the APK's own ABIs. A number without the ABI it ran on is a
#      number nobody can compare with anything.
#   2. installs, then runs the app cold RUNS times (default 5): force-stop, clear logcat, launch with
#      `am start -W`, and read the app's own `startup cold_start_ms=` line. A cold run is a run whose
#      process did not exist before it.
#   3. checks each run against the instrument's own witnesses, and fails on any of them: swap=1 (the
#      frame was presented), ready=1 (there was a surface), surface=WxH, and the parser's known
#      answers (selftest pass=10 fail=0). A number from a run where the frame was never presented is
#      a number about nothing.
#   4. cross-checks the number against the platform's own TotalTime. The two are not the same
#      measurement - TotalTime starts when the launch is handled, this one at the fork - so the gap
#      is allowed to be positive and small, and a gap outside the bound fails the run. That is what
#      catches a units error: a wrong USER_HZ would put this number 2.5x away from the platform's.
#   5. judges the MEDIAN of the runs against $STARTUP_BAR_MS and fails past it, and against
#      $STARTUP_FLOOR_MS, because a cold start below the floor means the process was not cold or the
#      start was not read.
#
# Everything it prints is also written to $SHOTS/startup.txt, with the per-run logcats beside it, so
# a number can be traced back to the run that produced it. On GitHub Actions the table also goes to
# the step summary, so the number is on the run page and not only in an artifact.

set -uo pipefail

SHOTS=${SHOTS:-shots}
PKG=${PKG:-dev.ruu.startup}
APK=${1:-}
ACT=${ACT:-dev.ruu.app0.MainActivity}
RUNS=${RUNS:-5}
# NO DEFAULT FOR EITHER BAR, on purpose. A default is a second place the bar lives, and the first
# time one moves in docs/STARTUP.md and in the workflow the default would quietly keep measuring
# against the old number - a run that looks green against a bar nobody chose. So a run that has not
# been told which bar it is measuring against is refused instead.
: "${STARTUP_BAR_MS:?set STARTUP_BAR_MS to the total cold-start ceiling stated in docs/STARTUP.md (currently 2525 ms, derived from three recorded runs) - refusing rather than defaulting, because a default would measure against a bar nobody chose}"
: "${STARTUP_LANG_BAR_MS:?set STARTUP_LANG_BAR_MS to the language-share bar stated in docs/STARTUP.md (currently 1175 ms) - refusing rather than defaulting, because a default would measure against a bar nobody chose}"
BAR_MS=$STARTUP_BAR_MS
LANG_BAR_MS=$STARTUP_LANG_BAR_MS
FLOOR_MS=${STARTUP_FLOOR_MS:-100}
# The bound that used to judge pre_activity_ms. It is a constant and not a setting: nothing reads it
# any more, it is named by the comments at the run loop that explain why the bound is gone, and an
# environment variable for it would be a knob a reader believes changes a verdict.
CROSS_MS=600
LOG="$SHOTS/startup.txt"
mkdir -p "$SHOTS"
: > "$LOG"

say() { echo "$@" | tee -a "$LOG"; }
die() { echo "::error::$*" | tee -a "$LOG"; exit 1; }

[ -n "$APK" ] || die "usage: tools/emu-startup.sh <apk> [SHOTS=dir]"
[ -f "$APK" ] || die "no APK at $APK"

# adb, resolved here rather than trusted from PATH. A workflow step that ran .github/ci/emu-boot.sh
# does NOT inherit that script's PATH - it resolves the SDK for its own shell and exits - so a driver
# that calls a bare `adb` in the next step talks to nothing. That is exactly how this instrument's
# first run died: "adb has no device; boot the emulator first" while the emulator was up and healthy
# (run 49249183126, whose boot log ends "Boot completed in 37799 ms"). The same one sentence covered
# a missing adb and an absent device, so the log could not say which it was.
#
# Two things follow. The SDK is resolved the way tools/emu.sh resolves it, and the check after it
# separates the two failures: a missing binary is named with the paths that were searched, and "no
# device" is only said when adb itself answers and reports none.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
ADB="$(command -v adb 2>/dev/null || true)"
say "startup adb=$(command -v adb 2>/dev/null || echo 'not on PATH') resolved=${ADB:-none} android_home=$ANDROID_HOME"
[ -n "$ADB" ] || die "adb is not on PATH and not at $ANDROID_HOME/platform-tools/adb, so nothing here can talk to a device even if one is running. PATH=$PATH ANDROID_HOME=$ANDROID_HOME"
adb_state=$("$ADB" get-state 2>&1 | tr -d '\r')
if [ "$adb_state" != "device" ]; then
  adb_devs=$("$ADB" devices 2>&1 | tr -d '\r' | tr '\n' ';')
  say "startup adb_state='$adb_state' adb_devices='$adb_devs'"
  die "adb at $ADB runs and reports no usable device: get-state said '$adb_state', adb devices said '$adb_devs'. The emulator was not booted, or it is registered with a different adb server"
fi
say "startup adb serial=$("$ADB" devices 2>/dev/null | tr -d '\r' | awk 'NR>1 && $2=="device" {printf "%s ", $1}')"

# --- 1. the facts the number is only comparable with -----------------------------------------
prop() { "$ADB" shell getprop "$1" 2>/dev/null | tr -d '\r' | head -1; }
api_level=$(prop ro.build.version.sdk)
release=$(prop ro.build.version.release)
abilist=$(prop ro.product.cpu.abilist)
model=$(prop ro.product.model)
fingerprint=$(prop ro.build.fingerprint)
image=${EMU_SYSIMG:-$(prop ro.build.flavor)}
[ -n "$api_level" ] || die "could not read ro.build.version.sdk off the device; the API level would be a guess"
say "startup device api_level=$api_level release=${release:-unknown} abilist=${abilist:-unknown} model=${model:-unknown}"
say "startup image fingerprint=${fingerprint:-unknown} system_image=${image:-unknown}"
apk_abis=$(unzip -l "$APK" 2>/dev/null | awk '/lib\/[^/]+\/libprogram.so$/ { n = split($4, p, "/"); printf "%s ", p[2] }')
say "startup apk sha256=$(sha256sum "$APK" | cut -d' ' -f1) abis=$(echo "$apk_abis" | sed 's/ *$//')"
say "startup method cold_start_ms = os::monotonic_ms() (CLOCK_MONOTONIC, boot-based on native) - /proc/self/stat field 22 (ticks x 10), read by the program itself after its first ruu_gfx_swap() returned 1"

# --- 2. install, then RUNS cold starts -------------------------------------------------------
"$ADB" install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { sed -n 1,20p "$SHOTS/install.txt" | tee -a "$LOG"; die "the APK did not install"; }
# The ABI the system actually loaded the library from, not the one the APK carries. An APK that
# installed through ARM translation would report a number from translated code.
primary=$("$ADB" shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r' | awk -F= '/primaryCpuAbi=/{print $2; exit}')
say "startup install primaryCpuAbi=${primary:-unknown}"
[ -n "$primary" ] || say "startup warning: the package reports no primaryCpuAbi, so the ABI this ran on is not recorded"

field() { # field <line> <name> -> value, or empty
  printf '%s\n' "$1" | sed -nE "s/.*[ ]$2=([^ ]+).*/\1/p" | head -1
}

# Set by run_cold. Globals rather than command substitution on purpose: a failure inside $( ) runs
# in a subshell, so its ::error:: annotation would be captured into a variable and the job would
# fail with nothing on the log to say why.
RUN_TOTAL=""
RUN_WAIT=""
RUN_FST=""

run_cold() { # run_cold <index>: writes the measurement line to $SHOTS/cold-<i>.line
  local i=$1
  # A FORCE-STOP THAT LEAVES THE PROCESS ALIVE IS AN ADB CONDITION, NOT A WARM START, AND THE ANSWER
  # IS TO STOP IT AGAIN. android-startup run 50684510056 (job 156397387809) lost its whole job to one
  # stale pid: run 0 had already measured cleanly (cold_start_ms=2087 against a 2525 ms bar) and run 1
  # was refused because pid 3273 was still there, so a run whose only product is a timing number ended
  # with nothing. The guard is right and stays: a process that is really running would make the next
  # start warm and the number a lie. What was wrong was the response - one refusal, one dead job, and
  # the only recovery a new push, which teaches people to re-run until green. So the stop is retried a
  # bounded number of times, with a bounded wait for the pid after each one, and the count is printed
  # on the run's own line: a clean cold start and one that needed a second stop are told apart in the
  # output, not guessed at. A process that survives every attempt still fails, by name and with the
  # number of attempts it survived.
  local stop_tries=0 left="" polls
  local max_stops=${STOP_ATTEMPTS:-3} poll_tries=${STOP_POLL_TRIES:-25}
  while [ "$stop_tries" -lt "$max_stops" ]; do
    stop_tries=$((stop_tries + 1))
    "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
    polls=0
    while [ "$polls" -lt "$poll_tries" ]; do
      left=$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r')
      [ -n "$left" ] || break
      sleep 0.2
      polls=$((polls + 1))
    done
    [ -n "$left" ] || break
  done
  [ -z "$left" ] || die "the app still had pid $left after force-stop, $stop_tries times in a row with $poll_tries poll(s) of 0.2 s each, so run $i would not have been a cold start. That is adb or the emulator not stopping the process rather than a warm launch, and the run is refused instead of timed"
  RUN_FST="$stop_tries"
  [ "$stop_tries" -eq 1 ] || say "startup warning: run $i needed $stop_tries force-stops before the process was gone; the start is still cold, and force_stop_tries on the run line is how this is told apart from a clean stop"
  # A CLEAR THAT IS NOT PROVED IS NOT A CLEAR. Run 2 of this instrument printed run 1's line digit for
  # digit - same start_ticks, same sub-marks to the millisecond - because `logcat -c` had returned
  # without emptying the buffer and `head -1` handed back the earlier launch's line. A "median of
  # five runs" built on that is one run counted five times. So the buffer is read back after the
  # clear, and the launch does not start until it is empty.
  "$ADB" logcat -c >/dev/null 2>&1
  local cleared=0 leftover
  leftover=$("$ADB" logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -c 'startup ' || true)
  while [ "${leftover:-0}" != "0" ] && [ "$cleared" -lt 25 ]; do
    sleep 0.2
    "$ADB" logcat -c >/dev/null 2>&1
    leftover=$("$ADB" logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -c 'startup ' || true)
    cleared=$((cleared + 1))
  done
  [ "${leftover:-0}" = "0" ] || die "run $i: logcat still holds ${leftover} line(s) from an earlier launch after $cleared clears, so any line read now could be one of them. The run is refused rather than measured against a buffer that cannot be emptied"
  local start_out total wait
  start_out=$("$ADB" shell am start -W -n "$PKG/$ACT" 2>&1 | tr -d '\r')
  total=$(printf '%s\n' "$start_out" | awk -F: '/^TotalTime:/{gsub(/ /,"",$2); print $2}')
  wait=$(printf '%s\n' "$start_out" | awk -F: '/^WaitTime:/{gsub(/ /,"",$2); print $2}')
  local line="" tries=0
  while [ "$tries" -lt 150 ]; do
    line=$("$ADB" logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -o 'startup cold_start_ms=[^ ]* .*' | head -1)
    [ -n "$line" ] && break
    sleep 0.2
    tries=$((tries + 1))
  done
  # THE LINE MUST BE THIS LAUNCH'S. The pid the program prints is the process the driver can see
  # running right now; two launches cannot share one, so a line from an earlier launch is refused at
  # the source instead of being caught downstream by an ordering accident.
  local live
  live=$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}')
  [ -n "$live" ] || die "run $i: no process for $PKG is running after the launch, so the line cannot be tied to a live launch"
  [ -n "$line" ] || die "run $i never printed 'startup cold_start_ms='; the app did not reach its first frame. See $SHOTS/logcat-cold-$i.txt"
  local linepid
  linepid=$(field "$line" pid)
  [ "$linepid" = "$live" ] || die "run $i: the cold-start line says pid=$linepid but the running process is $live, so that line is an earlier launch's and every number on it is stale"
  RUN_LIVE="$live"
  RUN_LINEPID="$linepid"

  # The instrument's own known-answer test, which runs after the measurement so it cannot move the
  # number. A parser that reads the wrong field still returns a plausible number; this is the check
  # that catches it, and it is why a green here is not just "a number appeared".
  local st="" t2=0
  while [ "$t2" -lt 50 ]; do
    st=$("$ADB" logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -o 'startup selftest .*' | head -1)
    [ -n "$st" ] && break
    sleep 0.2
    t2=$((t2 + 1))
  done
  "$ADB" logcat -d > "$SHOTS/logcat-cold-$i.txt" 2>&1 || true
  [ -n "$st" ] || die "run $i printed a number but no 'startup selftest' line, so the parser's own known answers were never checked"
  case "$st" in
    *"fail=0"*) ;;
    *) die "run $i: the instrument failed its own known-answer test ($st), so its number cannot be trusted" ;;
  esac
  # THE WRAPPER'S MARKS: four instants inside pre_main_ms, on the same monotonic clock the program
  # reads. Without them pre_main_ms is one opaque number and nobody can say how much of it is ART.
  local marks
  marks=$("$ADB" logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -o 'startup marks .*' | head -1)
  [ -n "$marks" ] || die "run $i has no 'startup marks' line from the wrapper, so pre_main_ms cannot be split into ART and our own work. The wrapper dex in the APK does not carry the marks: it was built from Java older than the tree (tools/build-wrapper.sh)"
  printf '%s\n' "$marks" > "$SHOTS/marks-$i.line"
  RUN_MARKS="$marks"

  # THE STEADY-STATE RATE, A DIFFERENT QUESTION FROM THE COLD START. cold_start_ms is one frame,
  # the first one, measured once and only as precisely as a 1 ms clock allows. This is the same frame
  # drawn again and again, which is what a program pays per frame once it is running. The fixture
  # prints it after the cold-start line on purpose, so it cannot move that number.
  local steady="" t3=0
  while [ "$t3" -lt 150 ]; do
    steady=$("$ADB" logcat -d -s ruu:I 2>/dev/null | tr -d '\r' | grep -o 'startup steady .*' | head -1)
    [ -n "$steady" ] && break
    sleep 0.2
    t3=$((t3 + 1))
  done
  [ -n "$steady" ] || die "run $i printed a cold start but no 'startup steady' line, so the per-frame rate was never measured"
  local steady_pid
  steady_pid=$(field "$steady" pid)
  [ "$steady_pid" = "$RUN_LIVE" ] || die "run $i: the steady line says pid=$steady_pid but this launch is pid $RUN_LIVE, so the rate is an earlier launch's"
  printf '%s\n' "$line" > "$SHOTS/cold-$i.line"
  printf '%s\n' "$steady" > "$SHOTS/steady-$i.line"
  RUN_TOTAL="${total:-none}"
  RUN_WAIT="${wait:-none}"
}

medians=""
langs=""
steadies=""
pres=""
ocs=""
# PER-RUN OFFSETS, NOT A MEDIAN MINUS ONE RUN'S START. The summary prints these marks as offsets from
# start_ms, and the honest way to do that is to subtract each run's own start from that run's own mark
# and then take the median - the way ours_from_load_ms already works. Subtracting the FIRST run's
# start from a median mark mixes a single observation with an aggregate, and when the first run's start
# is late the difference can come out zero or negative, which would read as "onCreate took no time".
oc_off=""
lp_off=""
lpo_off=""
sf_off=""
en_off=""
lps=""
lpos=""
sfs=""
enters=""
apps=""
ours=""
seen_ticks=""
seen_pids=""
i=0
while [ "$i" -lt "$RUNS" ]; do
  run_cold "$i"
  total=$RUN_TOTAL
  wait=$RUN_WAIT
  line=$(cat "$SHOTS/cold-$i.line")
  steady=$(cat "$SHOTS/steady-$i.line")
  marks=$RUN_MARKS
  us=$(field "$steady" us_per_frame)
  frames=$(field "$steady" frames)
  case "$us" in ''|*[!0-9]*) die "run $i printed us_per_frame='$us', which is not a number: $steady" ;; esac

  oncreate=$(field "$marks" onCreate_ms)
  load_pre=$(field "$marks" load_pre_ms)
  load_post=$(field "$marks" load_post_ms)
  surface_mark=$(field "$marks" surface_ms)

  cold=$(field "$line" cold_start_ms)
  ready=$(field "$line" ready)
  swap=$(field "$line" swap)
  blit=$(field "$line" blit)
  fb=$(field "$line" fb)
  pre_main=$(field "$line" pre_main_ms)
  app=$(field "$line" app_ms)
  waitms=$(field "$line" wait_ms)
  lang=$(field "$line" lang_ms)
  surface=$(field "$line" surface)
  ticks=$(field "$line" ticks_hz)
  res=$(field "$line" resolution_ms)
  start_ticks=$(field "$line" start_ticks)
  startms=$(field "$line" start_ms)
  nowms=$(field "$line" now_ms)
  enter=$(field "$line" enter_ms)
  draw=$(field "$line" draw_ms)
  blitms=$(field "$line" blit_ms)
  swapms=$(field "$line" swap_ms)

  case "$cold" in ''|*[!0-9-]*) die "run $i printed cold_start_ms='$cold', which is not a number: $line" ;; esac
  [ "$ready" = "1" ] || die "run $i printed ready=$ready: there was no surface when main() ran, so nothing was measured"
  [ "$swap" = "1" ] || die "run $i printed swap=$swap: the frame was never presented, so cold_start_ms timed the wrong instant"
  [ "$blit" = "1" ] || die "run $i printed blit=$blit: the frame was never uploaded"
  [ "$fb" = "1" ] || die "run $i printed fb=$fb: the software framebuffer was never allocated, so the frame the program drew went nowhere"
  case "$pre_main" in ''|*[!0-9-]*) die "run $i printed pre_main_ms='$pre_main', which is not a number: $line" ;; esac
  if [ "$pre_main" -lt 0 ]; then
    die "run $i: the clock at entry (enter_ms) is EARLIER than the process start from /proc/self/stat field 22. That is impossible unless the ticks-per-second scale is wrong, so the number would be built on a wrong scale"
  fi
  [ "$ticks" = "100" ] || die "run $i printed ticks_hz=$ticks, but the parse assumes USER_HZ=100; the number and its own stated resolution disagree"
  case "$surface" in *x*) ;; *) die "run $i printed surface='$surface', which is not a size" ;; esac
  case "$lang" in ''|*[!0-9-]*) die "run $i printed lang_ms='$lang', which is not a number: $line" ;; esac
  # The language's own share is defined as fork-to-main plus the program's own frame work. If the
  # line's arithmetic disagrees with that definition, one of the fields is measuring something else.
  if [ "$lang" -ne "$((pre_main + draw))" ]; then
    die "run $i: lang_ms=$lang is not pre_main_ms=$pre_main + draw_ms=$draw. The line's own arithmetic does not hold, so the two bars would be judging numbers nobody can derive"
  fi

  # THE TWO NUMBERS, SIDE BY SIDE, AND WHERE THE PLATFORM'S WINDOW BEGINS.
  #
  # `am start -W` reports TotalTime for the same launch, and the first version of this driver
  # subtracted it from the app's number and failed when the result was negative - on the assumption
  # that TotalTime starts before the process exists. Run 49252239872 disproved that assumption with
  # arithmetic: the app measured 1961 ms from fork to frame, the platform 1703 ms, and the platform's
  # window therefore began 258 ms AFTER the fork. That is not an error: the platform records the
  # launch when the activity is launched in the process, which is after ART init and before main()
  # (pre_main_ms was 516 on that run), so its window is a sub-interval of the process's life.
  #
  # So this prints the difference as a signed quantity with its meaning named, pre_activity_ms:
  # positive means the platform's window began inside this process's life, negative means it began
  # before the fork. It is not a "gap" that is subtracted and then judged for having the wrong sign.
  #
  # What is checked is the reconciliation: the platform cannot begin more than CROSS_MS before the
  # fork, and cannot begin after main() was reached (the activity is launched before main runs), so
  # pre_activity_ms has to sit between -CROSS_MS and pre_main_ms + CROSS_MS. A clock scaled wrong by
  # even a factor of 1.5 leaves that window; a real run on this image sits well inside it.
  # THE RECONCILIATION ITSELF LIVES IN tools/startup_reconcile.js, where a test can feed it numbers.
  # Two things happen there and the order matters: this program's own phases are checked against each
  # other first, with no platform clock involved, and only then is the platform's duration judged. A
  # cold_start_ms that is inflated cannot hide behind "the two clocks disagree", because it fails the
  # program's own identity before the platform is consulted.
  if [ "$total" = "none" ]; then
    say "startup run=$i force_stop_tries=$RUN_FST cold_start_ms=$cold am_start_total_ms=none pre_main_ms=$pre_main app_ms=$app wait_ms=$waitms draw_ms=$draw blit_ms=$blitms swap_ms=$swapms"
  else
    pre_activity=$((cold - total))
    say "startup run=$i force_stop_tries=$RUN_FST cold_start_ms=$cold am_start_total_ms=$total am_start_wait_ms=$wait pre_activity_ms=$pre_activity pre_main_ms=$pre_main app_ms=$app wait_ms=$waitms draw_ms=$draw blit_ms=$blitms swap_ms=$swapms start_ticks=$start_ticks pid=$RUN_LINEPID live_pid=$RUN_LIVE resolution_ms=$res"
    pres="$pres $pre_activity"
  fi
  # WHICH COMPARISON IS JUDGED AND WHICH IS ONLY REPORTED, in one place, because the two used to be
  # argued in opposite directions six lines apart.
  # JUDGED: the program's own numbers against each other, with no platform clock involved. app_ms must
  # equal wait+draw+blit+swap exactly (one process, one clock, one frame), and cold_start_ms must equal
  # pre_main_ms+app_ms within the 10 ms tick quantisation (12 ms). Those are tolerances derived from a
  # mechanism, not fitted to a spread, and a cold_start_ms inflated by 40% fails the second one.
  # REPORTED, NOT JUDGED: the platform's TotalTime against the program's. `pre_activity_ms =
  # cold_start_ms - am_start_total_ms` is only a window offset if both intervals END at the same
  # instant, and they do not - cold_start_ms ends after ruu_gfx_swap() returned, TotalTime ends when
  # the platform considers the activity drawn. A probe (branch probe/startup-total-vs-cold, run
  # 50302131655) inserted a known 400 ms AFTER the frame was handed over and moved the median
  # pre_activity_ms by +423 ms while TotalTime moved 206 ms inside its own spread. And the quantity's
  # own noise is larger than the CROSS_MS=600 tolerance it was once judged against: on one commit and
  # one image, five healthy unprobed runs (50290104948) read 307, 623, 671, -169, 529 - an 840 ms
  # spread, with a sign that is not even stable. A tolerance smaller than the spread does not detect a
  # wrong clock; it reports which side of the noise a run landed on. So the difference is printed with
  # its distribution below and asserted on by nothing.
  verdict=$(node "$(dirname "$0")/startup_reconcile.js" \
    cold_start_ms="$cold" pre_main_ms="$pre_main" app_ms="$app" \
    wait_ms="$waitms" draw_ms="$draw" blit_ms="$blitms" swap_ms="$swapms" \
    am_total_ms="$total" 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    die "run $i: $verdict"
  fi
  if [ -n "$verdict" ]; then
    say "startup run=$i note: $verdict"
  fi
  if [ "$cold" -lt "$FLOOR_MS" ]; then
    die "run $i: cold_start_ms=$cold is below the $FLOOR_MS ms floor, so the process was not cold or the start was not read"
  fi
  # THE MARKS MUST BE IN ORDER AND INSIDE THIS PROCESS'S LIFE. If they are not, they came from a
  # different launch or a different clock, and every number derived from them would be fiction.
  for pair in "oncreate:$oncreate" "load_pre:$load_pre" "load_post:$load_post" "surface:$surface_mark" "enter:$enter"; do
    v=${pair#*:}
    case "$v" in ''|*[!0-9]*) die "run $i: the marks line has ${pair%%:*}_ms='$v', which is not a number: $marks" ;; esac
  done
  if [ "$oncreate" -lt "$startms" ] || [ "$load_pre" -lt "$oncreate" ] || [ "$load_post" -lt "$load_pre" ] \
    || [ "$surface_mark" -lt "$load_post" ] || [ "$enter" -lt "$surface_mark" ] || [ "$nowms" -lt "$enter" ]; then
    die "run $i: the instants are not in the order a launch must produce them (start=$startms oncreate=$oncreate load_pre=$load_pre load_post=$load_post surface=$surface_mark enter=$enter now=$nowms). The marks are not from this launch, so nothing derived from them can be trusted"
  fi

  # FIVE RUNS HAVE TO BE FIVE RUNS. A repeated start_ticks is the same launch read twice, and a median
  # over repeats is not a median over runs. This is checked beside the order guard, so a repeated
  # line is refused for what it is rather than for an ordering accident it happens to cause.
  for seen in $seen_ticks; do
    [ "$seen" != "$start_ticks" ] || die "run $i: start_ticks=$start_ticks was already seen in an earlier run, and two launches cannot share it: the same launch was read twice"
  done
  for seen in $seen_pids; do
    [ "$seen" != "$RUN_LINEPID" ] || die "run $i: pid=$RUN_LINEPID was already seen in an earlier run, so the same launch was counted twice"
  done
  seen_ticks="$seen_ticks $start_ticks"
  seen_pids="$seen_pids $RUN_LINEPID"

  medians="$medians $cold"
  steadies="$steadies $us"
  langs="$langs $lang"
  oc_off="$oc_off $((oncreate - startms))"
  lp_off="$lp_off $((load_pre - startms))"
  lpo_off="$lpo_off $((load_post - startms))"
  sf_off="$sf_off $((surface_mark - startms))"
  en_off="$en_off $((enter - startms))"
  ocs="$ocs $oncreate"
  lps="$lps $load_pre"
  lpos="$lpos $load_post"
  sfs="$sfs $surface_mark"
  enters="$enters $enter"
  apps="$apps $app"
  ours="$ours $((nowms - load_pre))"
  i=$((i + 1))
done

# --- 3. the median, and the bar ---------------------------------------------------------------
median_of() { printf '%s\n' "$@" | sort -n | python3 -c 'import sys; v=[int(x) for x in sys.stdin.read().split()]; n=len(v); print(v[n//2] if n%2 else (v[n//2-1]+v[n//2])//2)'; }

median=$(median_of $medians)
lo=$(printf '%s\n' $medians | sort -n | head -1)
hi=$(printf '%s\n' $medians | sort -n | tail -1)
lang_median=$(median_of $langs)
lang_lo=$(printf '%s\n' $langs | sort -n | head -1)
lang_hi=$(printf '%s\n' $langs | sort -n | tail -1)

# THE EVIDENCE, NOT ONLY THE VERDICT. A refusal that cannot be read in the log is the same class of
# defect as the stale line it was added to catch, so the two tokens that make five runs five runs are
# printed: the start_ticks and the pid of every run, and how many distinct values each list holds.
say "startup launches start_ticks=$(echo $seen_ticks | sed 's/^ //') pids=$(echo $seen_pids | sed 's/^ //') distinct_start_ticks=$(echo $seen_ticks | tr ' ' '\n' | sort -u | wc -l | tr -d ' ') distinct_pids=$(echo $seen_pids | tr ' ' '\n' | sort -u | wc -l | tr -d ' ')"
say "startup runs=$RUNS values_ms=$(echo $medians | sed 's/^ //') min_ms=$lo median_ms=$median max_ms=$hi api_level=${api_level:-unknown} abilist=${abilist:-unknown}"
say "startup lang_values_ms=$(echo $langs | sed 's/^ //') lang_min_ms=$lang_lo lang_median_ms=$lang_median lang_max_ms=$lang_hi"
# cross_bound_ms=none, not 600: the field is kept so a reader comparing this line with an older run
# sees the same shape, but nothing is judged against a cross bound any more (the reason is at the run
# loop). Printing the constant here would report a bound that cannot fail as though it were in force.
say "startup bars total_ms=$BAR_MS language_ms=$LANG_BAR_MS floor_ms=$FLOOR_MS cross_bound_ms=none"

# TWO BARS, because one number here is two things. The total is mostly the emulator's software
# rasteriser (wait + blit + swap), so a tight bar on it would go red on SwiftShader's variance and a
# loose bar on it cannot see the language regress by a second inside a ceiling of two. The language's
# own share is judged tightly; the total keeps a ceiling that catches a catastrophe.
fail=0
if [ "$median" -gt "$BAR_MS" ]; then
  say "startup verdict=FAIL total: the median cold start is $median ms, past the $BAR_MS ms ceiling"
  fail=1
fi
if [ "$lang_median" -gt "$LANG_BAR_MS" ]; then
  say "startup verdict=FAIL language: the median language share is $lang_median ms, past the $LANG_BAR_MS ms bar"
  fail=1
fi
if [ "$fail" -ne 0 ]; then
  die "startup regressed: total median ${median} ms against a ${BAR_MS} ms ceiling (min $lo, max $hi), language share median ${lang_median} ms against a ${LANG_BAR_MS} ms bar (min $lang_lo, max $lang_hi). Both bars move only with a recorded run id and a reason, in docs/STARTUP.md"
fi
say "startup verdict=PASS total_median_ms=$median total_bar_ms=$BAR_MS lang_median_ms=$lang_median lang_bar_ms=$LANG_BAR_MS api_level=${api_level:-unknown} abilist=${abilist:-unknown}"

# The two clocks, with the distribution rather than a verdict. A single value judged against a
# constant cannot be told apart from that constant's own noise; the spread across the runs can.
if [ -n "${pres// /}" ]; then
  pre_lo=$(printf '%s\n' $pres | sort -n | head -1)
  pre_hi=$(printf '%s\n' $pres | sort -n | tail -1)
  pre_med=$(median_of "$pres")
  say "startup two_clocks values_ms=$(echo $pres | sed 's/^ //') min_ms=$pre_lo median_ms=$pre_med max_ms=$pre_hi spread_ms=$((pre_hi - pre_lo)) reported_not_judged=1 (a bound inside this spread would report which side of the noise a run landed on, not a wrong clock; see the note in the run loop and docs/STARTUP.md)"
fi

# --- 3a. what pre_main_ms is made of ---------------------------------------------------------
# pre_main_ms is the largest part of the language's share of a cold start, and until now it was one
# opaque number. These are the medians of the runs' own instants, all on CLOCK_MONOTONIC:
#   platform_ms        fork to onCreate: zygote, ART, the activity being built. Not ours.
#   wrapper_create_ms  onCreate to the load call: the wrapper's own view tree. Ours, but the wrapper's.
#   library_load_ms    the load itself: dlopen, relocations of libprogram.so, JNI_OnLoad. Ours.
#   surface_ms         the load returning to the first surface existing. The platform's.
#   handoff_ms         the surface to main(): starting the render thread. Ours, and tiny.
#   program_ms         main() to the first frame presented: the fixture's own app_ms.
#   ours_from_load_ms  the load to the first frame: the slice a language bar can honestly judge,
#                      because everything before it is ART and the system's surface.
first=$(cat "$SHOTS/cold-0.line")
start_ms0=$(field "$first" start_ms)
oc_med=$(median_of $ocs)
lp_med=$(median_of $lps)
lpo_med=$(median_of $lpos)
sf_med=$(median_of $sfs)
enter_med=$(median_of $enters)
ours_med=$(median_of $ours)
oc_off_med=$(median_of $oc_off)
lp_off_med=$(median_of $lp_off)
lpo_off_med=$(median_of $lpo_off)
sf_off_med=$(median_of $sf_off)
en_off_med=$(median_of $en_off)
# A ZERO HERE IS A MEASUREMENT, NOT AN ARTEFACT. Each offset is that run's mark minus that run's own
# start, medianed across runs, so oncreate_ms=0 can only happen if the median launch really did reach
# onCreate at the instant the start was read. It is printed rather than hidden, and the ordering check
# above has already refused any run whose marks are out of order.
say "startup pre_main_split start_ms=$start_ms0 oncreate_ms=$oc_off_med load_pre_ms=$lp_off_med load_post_ms=$lpo_off_med surface_ms=$sf_off_med enter_ms=$en_off_med offsets_from_start_ms=1 offsets_are_per_run_medians=1 raw_marks_are_uptimeMillis=1"
say "startup pre_main_parts platform_ms=$((oc_med - start_ms0)) wrapper_create_ms=$((lp_med - oc_med)) library_load_ms=$((lpo_med - lp_med)) surface_ms=$((sf_med - lpo_med)) handoff_ms=$((enter_med - sf_med)) program_ms=$(median_of $apps) ours_from_load_ms=$ours_med"

# --- 3b. the steady-state rate: a rate, not a startup ----------------------------------------
# THE TWO NUMBERS ANSWER DIFFERENT QUESTIONS AND MUST NOT BE READ AS EACH OTHER. cold_start_ms is
# one frame, the first one, measured once at the clock's floor - it is what a launch costs. This is
# the same frame drawn again and again, divided by the count - it is what a running program costs
# per frame. Neither is a substitute for the other.
steady_median=$(median_of $steadies)
steady_lo=$(printf '%s\n' $steadies | sort -n | head -1)
steady_hi=$(printf '%s\n' $steadies | sort -n | tail -1)
say "startup steady values_us=$(echo $steadies | sed 's/^ //') min_us=$steady_lo median_us=$steady_median max_us=$steady_hi frames_per_batch=$frames"
if [ -n "${STARTUP_STEADY_US:-}" ]; then
  say "startup steady bar_us=$STARTUP_STEADY_US"
  if [ "$steady_median" -gt "$STARTUP_STEADY_US" ]; then
    die "steady-state frame cost regressed: median ${steady_median} us per frame over ${frames}-frame batches (min $steady_lo, max $steady_hi), past the ${STARTUP_STEADY_US} us bar. The bar moves only with a recorded run id, in docs/STARTUP.md"
  fi
  say "startup steady verdict=PASS median_us=$steady_median bar_us=$STARTUP_STEADY_US"
else
  say "startup steady verdict=UNGATED median_us=$steady_median no_bar_recorded=1 (a bar lands with the third recorded median; see docs/STARTUP.md)"
fi

# --- 4. the record, on the run page as well as in the artifact ---------------------------------
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### cold start to first frame: ${median} ms (median of ${RUNS})"
    echo
    echo "| what | value |"
    echo "| --- | --- |"
    echo "| cold_start_ms (median / min / max) | ${median} / ${lo} / ${hi} |"
    echo "| total ceiling | ${BAR_MS} ms |"
    echo "| language share lang_ms (median / min / max) | ${lang_median} / ${lang_lo} / ${lang_hi} |"
    echo "| language bar | ${LANG_BAR_MS} ms |"
    echo "| steady-state frame cost (median / min / max) | ${steady_median} / ${steady_lo} / ${steady_hi} us per frame over ${frames}-frame batches |"
    echo "| steady-state bar | ${STARTUP_STEADY_US:-none recorded yet} us |"
    echo "| API level | ${api_level} |"
    echo "| abilist / primaryCpuAbi | ${abilist:-unknown} / ${primary:-unknown} |"
    echo "| system image | ${image:-unknown} |"
    echo "| resolution | ${res:-?} ms, both ends are kernel centisecond fields |"
    echo "| measured by | the program, os::monotonic_ms() minus /proc/self/stat field 22, after its first swap |"
    echo
    echo "Emulator with a software rasteriser, not a phone. The number is comparable with another run of this workflow on the same image."
  } >> "$GITHUB_STEP_SUMMARY"
fi
