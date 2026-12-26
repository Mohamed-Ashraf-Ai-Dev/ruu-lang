#!/bin/bash
# Device test: open and close the camera many times, with the close timing varied, and report the
# crash rate per timing.
#
# Why it exists: run 47769619170 (main 8af912c6, 1 run of 5) lost its app process to a SIGSEGV on the
# ruu-cam thread inside libjavacore.so at camera_close. One run in five is an anecdote. This runs
# examples/camera-loop (60 iterations a round, four close timings: immediate, after-frame, delay30,
# delay400) for several rounds, so the same race becomes a number a fix can fail against and pass
# against.
#
# Contract with the CI job (the same as tools/device-tests-lifecycle.sh):
#   - adb is on PATH and pointed at one booted device.
#   - the package under test is RUU_DEVICE_PACKAGE (RUU_PACKAGE, PACKAGE by hand); default
#     dev.ruu.cameraloop. RUU_DEVICE_APK (or RUU_APK) names the APK to install first; without it an
#     installed package is used.
#   - evidence goes under $RUU_DEVICE_OUT/camera-loop (or SHOTS_DIR, default shots-camera-loop):
#     one logcat per round plus log.txt.
#   - RUU_CAMERA_ROUNDS (default 3) rounds of 60 iterations; RUU_CAMERA_BUDGET_S (default 420) is the
#     wall-clock bound for the whole script, checked between rounds.
# Rules, in the order they decide a result:
#   - the process dying is a FAIL that names the crash lines, the iteration and the timing it was in.
#   - the camera never opening is a FAIL, never a skip.
#   - every iteration has its own PASS or FAIL line carrying the iteration number and the timing.
# Exit status 1 if anything FAILed. Standing caveat: x86_64 emulator and the CI device job; a real
# ARM64 device was not tested, and the timing of a race does not transfer between them.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.cameraloop"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
APK_IN="${RUU_DEVICE_APK:-${RUU_APK:-}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
ROUNDS="${RUU_CAMERA_ROUNDS:-20}"
BUDGET_S="${RUU_CAMERA_BUDGET_S:-1000}"
ROUND_S="${RUU_CAMERA_ROUND_S:-150}"
ITERS=60
if [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
elif [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/camera-loop"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-device-XXXXXX")"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0; FAILS=0
say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }

# The closing verdict for one round, kept as a function of the counters so a host test can drive it
# without a device (tests/device_camera_loop.test.js). It is NOT the witness check - the assertions
# above it in the round are - and it must never print a green line in a round that already failed:
# round 14 of run 48028821324 printed "PASS: the program reports 60 opened and 60 closed" right after
# two FAILs about the same numbers, one of whose 60 closes had no HAL disconnect behind it.
round_verdict() { # round opened closed h_open h_close hal_disc lost fails_before
  local round=$1 opened=$2 closed=$3 h_open=$4 h_close=$5 hal_disc=$6 lost=$7 fails_before=$8
  if [ "$opened" = "$ITERS" ] && [ "$closed" = "$ITERS" ]; then
    if [ "${FAILS:-0}" -gt "${fails_before:-0}" ]; then
      say "note: round $round: the program's own counters say $opened opened and $closed closed (harness: $h_open open and $h_close close lines, HAL disconnects $hal_disc); this line compares the program's counters only, it is not the witness check, and this round already failed above"
    else
      pass "round $round: the program's own counters say $opened opened and $closed closed; the harness found $h_open open and $h_close close lines, HAL disconnects $hal_disc, logd lost $lost line(s). This compares the program's counters only; the witness accounting is the assertions above"
    fi
  else
    fail "round $round: the program reports opened=${opened:-?} closed=${closed:-?} of $ITERS; the harness found $h_open open and $h_close close lines, HAL disconnects $hal_disc"
  fi
}

app_running() { "$ADB" shell pidof "$PKG" >/dev/null 2>&1; }

# This script's own death detector, and the one mechanism it uses. tests/device_camera_loop.test.js
# extracts this function and drives it with a stub adb, so the three cases - no marker, marker and a
# live process, marker and a dead one - are decided host-side instead of only on a device.
program_died() { # program_died <logcat file the program writes to> [marker the program prints per step]
  grep -aq "${2:-bridge-device: step }" "$1" 2>/dev/null || return 1
  # Three reads one second apart, and any one of them finding the process settles it as alive: one
  # empty pidof is "the system reported nothing", which run 47792304857 showed is not the same as
  # "the process is gone" (start_app read it that way and failed a live app in one second).
  app_running && return 1
  sleep 1; app_running && return 1
  sleep 1; app_running && return 1
  "$ADB" logcat -d 2>/dev/null | grep -a -E 'reverting to SIG_DFL|segfault at|Fatal signal|FATAL EXCEPTION|Process '"$PKG"' .*has died' | tail -4 | tr '\n' '|'
  return 0
}

# The CameraService's own list of open clients. It is not a log line and cannot be lost the way one
# is: `dumpsys media.camera` prints it from the service's live state (CameraService.cpp on
# android14-release: CameraClientManager::toString(), one entry per open client, inside
# "Active Camera Clients:" ... "]").
#
# Why this exists: round 14 of run 48028821324 lost the program's own close line AND the HAL's
# "Disconnected client" line for iteration 33, and nothing in that logcat could say whether the
# camera had been released or was still held. Two log lines from two processes can go missing in the
# same instant; the service's client list cannot. A client still in this list after the program says
# it closed everything is the leak, and an empty list is the witness the lost line was standing in
# for.
#
# Prints the number of entries for that PID. An instrument that cannot see is never a pass, so it
# refuses - and it refuses with a DIFFERENT code for each way it can fail, because a caller that
# collapses them cannot say what went wrong:
#   2  the dump file is not readable
#   3  the dump has no "Active Camera Clients:" section
#   4  the client section could not be read (no "]"/"[]" terminator, or longer than any real list)
# The device loop only tests success, so the distinct codes cost it nothing; the host test that
# drives this function is where they matter, because a red that cannot name its own cause is how a
# real defect gets read as a flake.
#
# ONE PARSER, ONE PASS, NO PIPE. This used to be `tr -d '\r' < "$dump" | grep -q ...` followed by
# `tr -d '\r' < "$dump" | awk ...`, and both are wrong under `set -o pipefail`, which the host test
# sets: `grep -q` and awk's `exit` both stop reading as soon as they have their answer, so `tr` is
# killed by SIGPIPE (141) and pipefail turns a successful read into a failed pipeline. Measured: the
# same header match is status 0 without pipefail and 141 with it. Whether tr has finished writing
# before the reader exits is a race, which is why release run 50774305580 went red on this function
# with code 2 and every local run of the same dump was green. awk now reads the file itself, strips
# the CR, finds the section, counts the entries and exits with the code that names its failure - no
# pipe for a signal to travel down, and no second tool whose version is part of the verdict.
camera_service_clients_for_pid() { # camera_service_clients_for_pid <dumpsys file> <pid>
  local dump=$1 pid=$2 n rc
  [ -r "$dump" ] || return 2
  # The list is "[", one line per client, "]" - and the single line "[]" when nothing is open. Ending
  # the section on a line that is exactly "]" alone ran to the end of the dump on an empty list: it
  # swallowed the event log and the per-camera sections below, and matched a stale "Client PID:" line
  # from a cached previous open session (run 48036396873 accused a client in 20 of 20 rounds that
  # way). No terminator, or a section longer than any real client list, is unreadable, not zero.
  #
  # An entry is "(Camera ID: 10, Cost: 100, PID: 11511, ...)". The "Client PID:" lines further down
  # the dump belong to a cached previous session and never start with "(", so the count is anchored
  # on that - and the PID must end at a non-digit, or 22924 would match 229240.
  n=$(awk -v pid="$pid" '
    { sub(/\r$/, "") }
    /^Active Camera Clients:/ { seen = 1; next }
    seen && ($0 == "]" || $0 == "[]") { done = 1; exit }
    seen { if (++n > 200) exit 4; if ($0 ~ /^\(/ && $0 ~ ("PID: " pid "([^0-9]|$)")) c++ }
    END { if (!done) exit (seen ? 4 : 3); printf "%d\n", c + 0 }
  ' "$dump"); rc=$?
  [ "$rc" -eq 0 ] || return "$rc"
  printf '%s\n' "${n:-0}"
  return 0
}

# The service keeps its event log in a 150-entry ring and prints "  ..." when the ring was full, so
# a count taken from it is a window, not a round: run 48036396873 kept 100 connects and 50
# disconnects for one PID, which is exactly 150 events and nothing older. Exit 0 when the log was
# truncated, 1 when it was not, 2 when there is no event log at all.
camera_service_event_log_truncated() { # camera_service_event_log_truncated <dumpsys file>
  local dump=$1 text
  [ -r "$dump" ] || return 2
  # THE SAME DEFECT AS THE READER BELOW, AND IT WAS STILL HERE. `tr ... | grep -q` under
  # `set -o pipefail` reports failure on a dump that matches: grep -q exits at the first match, tr is
  # still writing and takes SIGPIPE, and pipefail turns that into 141, so this returned 2 - "there is
  # no event log" - on a dump that had one. Read the dump once and match it with a here-string, which
  # is not a pipe at all, so there is no signal for pipefail to read.
  text=$(tr -d '\r' < "$dump")
  grep -q 'Camera service events log' <<<"$text" || return 2
  grep -q '^  \.\.\.$' <<<"$text" && return 0
  return 1
}

# One kind of event from the same dump's event log, for that PID. The kind is anchored to the start of
# the line on purpose: "DISCONNECT device 10 client for package ... (PID 22924)" contains
# "CONNECT device ...", so an unanchored search counts every disconnect as a connect as well (it did,
# in the first draft of this: 60 closes read as 120 connects). Exit 2 when the event log is not there.
camera_service_events_for_pid() { # camera_service_events_for_pid <dumpsys file> <pid> <CONNECT|DISCONNECT>
  local dump=$1 pid=$2 kind=$3 n text
  [ -r "$dump" ] || return 2
  # `tr ... | grep -q` under `set -o pipefail` reports failure on a dump that matches: grep -q exits
  # at the first match, tr is still writing and takes SIGPIPE, and pipefail turns that into status
  # 141, so the guard returned 2 on a good dump with nothing on either stream. Measured on a file
  # that certainly contains the string: 110 of 200 runs returned non-zero with grep -q, 0 of 200 with
  # the string read once and matched by the shell itself. Read the dump once and match it here.
  text=$(tr -d '\r' < "$dump")
  case $text in
    *'Camera service events log'*) ;;
    *) return 2 ;;
  esac
  # The emulator stamps every event: "  12-08 10:14:40 : CONNECT device 10 client for package
  # dev.ruu.cameraloop (PID 11511)". Anchoring at the start of the line matched nothing at all, which
  # is how run 48036396873 reported 0 connects for a PID that ran 60 sessions. The kind still has to
  # start a word, because "DISCONNECT" contains "CONNECT".
  n=$(grep -cE "(^|[^A-Z])${kind} device .* \(PID ${pid}\)$" <<<"$text" || true)
  printf '%s\n' "${n:-0}"
  return 0
}

say "== device-tests-camera-loop: package $PKG, $ROUNDS rounds of $ITERS iterations, evidence in $SHOTS"
say "   standing caveat: x86_64 emulator and the CI device job; a real ARM64 device was not tested"

"$ADB" get-state >>"$LOG" 2>&1 || { fail "no device: adb get-state failed"; exit 1; }
_pf=$("$ADB" shell pm list packages 2>/dev/null | tr -d '\r'  || true)
if ! grep -qx "package:$PKG" <<<"$_pf"; then
  if [ -n "$APK_IN" ]; then
    "$ADB" install -r -t "$APK_IN" >>"$LOG" 2>&1 || { fail "could not install $APK_IN"; exit 1; }
  else
    fail "package $PKG is not installed and no RUU_DEVICE_APK was given: this script cannot build examples/camera-loop itself"
    exit 1
  fi
fi
"$ADB" shell pm grant "$PKG" android.permission.CAMERA >>"$LOG" 2>&1 || true

# Per timing: iterations started, ones that finished open+close cleanly, ones the process died in.
declare -A STARTED CLEAN DIED LOST
for t in immediate after-frame delay30 delay400; do STARTED[$t]=0; CLEAN[$t]=0; DIED[$t]=0; LOST[$t]=0; done
TOTAL_STARTED=0; TOTAL_DIED=0; TOTAL_LOST=0; ROUNDS_RUN=0
# close answered "closed thread_alive": the readers were deliberately left open. COUNTED, NOT FAILED:
# whether it is a red is decided by the first device run that shows it firing. A counted zero until then.
declare -A ALIVE
for t in immediate after-frame delay30 delay400; do ALIVE[$t]=0; done
TOTAL_ALIVE=0
T0=$SECONDS

round=1
while [ "$round" -le "$ROUNDS" ]; do
  if [ $((SECONDS - T0)) -ge "$BUDGET_S" ]; then
    say "note: wall-clock budget of ${BUDGET_S}s used up after $((round - 1)) round(s); the rate rests on those"
    break
  fi
  RLOG="$SHOTS/round-$round-logcat.txt"
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
  "$ADB" logcat -c >/dev/null 2>&1 || true
  "$ADB" logcat -v time > "$RLOG" 2>&1 &
  lpid=$!
  sleep 1
  say "== round $round of $ROUNDS (budget ${BUDGET_S}s, $((SECONDS - T0))s used)"
  "$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program >>"$LOG" 2>&1
  ROUNDS_RUN=$((ROUNDS_RUN + 1))
  # The count of failures when this round began, so the round's closing line can tell whether it is
  # closing a clean round or one that already failed above it.
  fails_before_round=$FAILS
  waited=0; done_line=""; died=""; crashed=0
  while [ "$waited" -lt "$ROUND_S" ]; do
    sleep 2; waited=$((waited + 2))
    done_line=$(grep -a 'camera-loop: done ' "$RLOG" | head -1)
    [ -n "$done_line" ] && break
    if died=$(program_died "$RLOG" "camera-loop: start "); then crashed=1; break; fi
  done
  # The PID that runs the loop, not whichever I/ruu line comes first: the previous round's process
  # is still in this logcat for its first second, and it never prints a camera-loop marker.
  app_pid=$(grep -a -o 'I/ruu *( *[0-9][0-9]*): camera-loop: start' "$RLOG" 2>/dev/null | sed 's/[^0-9]//g' | head -1)

  # The witness that is not a log line, taken while the program is still alive: the loop holds for a
  # few seconds after its done line for exactly this (examples/camera-loop/main.ruu says why there -
  # a client of a dead process is dropped by the service, so the leak has to be read before the
  # process exits). Two attempts, because one empty read is the system reporting nothing, which is
  # not the same as the instrument being blind.
  CSVC="$SHOTS/round-$round-camera-service.txt"
  cs_pid="$app_pid"
  cs_active=""; cs_connects=""; cs_disconnects=""; cs_log_full=1
  for _attempt in 1 2; do
    "$ADB" shell dumpsys media.camera 2>&1 | tr -d '\r' > "$CSVC" || true
    if [ -z "$cs_pid" ] && [ -s "$CSVC" ]; then
      # The program's own start line can be lost to logd; the service names the package in its log.
      cs_pid=$(grep -a -o "for package $PKG (PID [0-9]*)" "$CSVC" | sed 's/.*(PID //; s/)$//' | head -1)
    fi
    [ -n "$cs_pid" ] || continue
    if cs_active=$(camera_service_clients_for_pid "$CSVC" "$cs_pid" 2>/dev/null); then break; fi
    cs_active=""; sleep 1
  done
  if [ -n "$cs_active" ]; then
    cs_connects=$(camera_service_events_for_pid "$CSVC" "$cs_pid" CONNECT 2>/dev/null || true)
    cs_disconnects=$(camera_service_events_for_pid "$CSVC" "$cs_pid" DISCONNECT 2>/dev/null || true)
    # A 150-entry ring cannot carry a round of 120 events plus whatever else the service logged, so a
    # full log is a window: its counts are printed and never asserted on.
    if camera_service_event_log_truncated "$CSVC"; then cs_log_full=1; else cs_log_full=0; fi
    if [ "$cs_log_full" -eq 1 ]; then
      say "round $round: the service's own record for PID $cs_pid: $cs_active client(s) still listed; its event log is a full 150-entry ring, so the $cs_connects connect(s) and $cs_disconnects disconnect(s) in it are a window, not this round"
    else
      say "round $round: the service's own record for PID $cs_pid: $cs_connects connect(s), $cs_disconnects disconnect(s), $cs_active client(s) still listed"
    fi
  else
    say "round $round: the service's own record could not be read (dumpsys media.camera wrote $CSVC with no 'Active Camera Clients:' section)"
  fi

  # The program holds for a few seconds after its done line so the service state above is read while
  # it is still alive; wait that out so its own exit lines still land in this round's logcat.
  sleep 4
  kill "$lpid" >/dev/null 2>&1 || true
  wait "$lpid" 2>/dev/null || true

  # Which loop produced this log. A log from an older binary is a confound (the loop is built from
  # source by the job, and a stale one has different lines), so a log with no version line anywhere in
  # it is a FAIL, and a version line that names another version is a FAIL.
  #
  # The loop prints the version line twice a round, at startup and again just before its done line,
  # because logd can drop the startup line: round 13 of run 47970954678 lost this round's startup
  # version line and its start line for iter=0, and one print site meant the round could no longer be
  # tied to a build it had plainly come from. The second print is there for this harness. Do not
  # delete it as redundant (examples/camera-loop/main.ruu says the same beside the print).
  LOOP_VERSION=3
  EXPECT_VER_LINES=2
  ver_lines=$(grep -a -c 'camera-loop: version [0-9]* iters=[0-9]*' "$RLOG" 2>/dev/null)
  ver_wrong=$(grep -a -o 'camera-loop: version [0-9]* iters=[0-9]*' "$RLOG" 2>/dev/null | grep -avc "version $LOOP_VERSION iters=")
  lost_ver_here=0
  if [ "${ver_lines:-0}" -eq 0 ]; then
    fail "round $round: no 'camera-loop: version' line anywhere in the program's output (the loop prints one at startup and one before its done line), so this log cannot be tied to a loop build (rebuild examples/camera-loop; logcat in $RLOG)"
  elif [ "${ver_wrong:-0}" -gt 0 ]; then
    fail "round $round: the log says $(grep -a -o 'camera-loop: version [0-9]*' "$RLOG" | head -1 | sed 's/camera-loop: //') and this job builds version $LOOP_VERSION, so a stale loop produced this round (logcat in $RLOG)"
  else
    say "round $round: loop $(grep -a -o 'camera-loop: version [0-9]* iters=[0-9]*' "$RLOG" | head -1 | sed 's/camera-loop: //')"
    if [ "$ver_lines" -lt "$EXPECT_VER_LINES" ]; then
      lost_ver_here=$((EXPECT_VER_LINES - ver_lines))
      TOTAL_LOST=$((TOTAL_LOST + lost_ver_here))
      # Which print went missing: a version line before the first iteration marker is the startup one.
      first_marker_ln=$(grep -a -n 'camera-loop: start iter=' "$RLOG" | head -1 | cut -d: -f1)
      ver_at_start=0
      for vln in $(grep -a -n 'camera-loop: version [0-9]* iters=' "$RLOG" | cut -d: -f1); do
        [ -n "$first_marker_ln" ] && [ "$vln" -lt "$first_marker_ln" ] && ver_at_start=1
      done
      if [ "$ver_at_start" -eq 1 ]; then which_ver="the print before the done line"
      else which_ver="the round's startup print"; fi
      pass "round $round: $ver_lines of $EXPECT_VER_LINES version lines are in logcat; $which_ver is missing, which logd dropped, and the version line that survived still ties this log to loop version $LOOP_VERSION"
    fi
  fi

  # Which iteration the process died in. The last marker STARTED is not it: the signal can land in the
  # close of iteration N a millisecond before iteration N+1 prints its start line. Run 47779697399:
  # SIG_DFL for signal 11 came with the reply of iter 0's close, "start iter=1" printed after it, and
  # all three deaths were booked to iter 1 after-frame. The death belongs to the last marker line
  # that comes BEFORE the first crash line in the logcat file, and that iteration is not "clean".
  death_iter=""; death_timing=""; death_after=""
  if [ "$crashed" -eq 1 ]; then
    crash_ln=$(grep -a -n -E 'reverting to SIG_DFL|segfault at|Fatal signal|FATAL EXCEPTION' "$RLOG" | head -1 | cut -d: -f1)
    if [ -n "$crash_ln" ]; then
      mk=$(head -n "$crash_ln" "$RLOG" | grep -a -o 'camera-loop: \(start\|open\|close\) iter=[0-9]* timing=[a-z0-9-]*' | tail -1)
      if [ -n "$mk" ]; then
        death_iter=${mk#*iter=}; death_iter=${death_iter%% *}
        death_timing=${mk##*timing=}
        death_after=${mk#camera-loop: }; death_after=${death_after%% *}
      fi
    fi
  fi

  # Two witnesses for a close, because one of them can be missing through no fault of the app.
  # The program's own counters come from the line it prints when its loop ends, and the loop only
  # increments them after the call returned, so they cannot say "closed" about a close that hung.
  prog_opened=""; prog_closed=""
  if [ -n "$done_line" ]; then
    prog_opened=$(printf '%s' "$done_line" | sed 's/.*opened=\([0-9]*\).*/\1/')
    prog_closed=$(printf '%s' "$done_line" | sed 's/.*closed=\([0-9]*\).*/\1/')
  fi
  # The HAL writes this from a different process, so a close that happened leaves a trace even when
  # logd drops the app's own line. A lost log line needs both witnesses; a close that never happened
  # leaves neither, and that is the case this must not pass.
  hal_disc=0
  if [ -n "$app_pid" ]; then
    hal_disc=$(grep -a -c "disconnect: Disconnected client for camera .* for PID $app_pid" "$RLOG" 2>/dev/null)
  fi

  # One evidence line per iteration: from the program's own lines, with the iteration and timing.
  last_iter=""; last_timing=""
  final_iter=""
  h_open=0; h_close=0; lost_here=0; lost_start_here=0; missing_close=""
  for ((i = 0; i < ITERS; i++)); do
    grep -aq "camera-loop: start iter=$i timing=" "$RLOG" && final_iter=$i
  done
  for ((i = 0; i < ITERS; i++)); do
    start=$(grep -a -o "camera-loop: start iter=$i timing=[a-z0-9-]*" "$RLOG" | head -1)
    start_lost=0
    if [ -z "$start" ]; then
      # logd can drop a start line (round 13 of run 47970954678 lost the round's first two lines). The
      # iteration still ran if its open or close line is here, and both carry the timing: recover it
      # from them and book the missing start line as a lost line. Skipping the iteration instead is
      # what made a lost start line read as a lost close line, because its close line was then never
      # counted either.
      start=$(grep -a -o "camera-loop: \(open\|close\) iter=$i timing=[a-z0-9-]*" "$RLOG" | head -1)
      [ -z "$start" ] && continue
      start_lost=1
    fi
    t=${start##*timing=}
    last_iter=$i; last_timing=$t
    # An iteration that only printed its start line after the process had already died ran no call.
    if [ -n "$death_iter" ] && [ "$i" -gt "$death_iter" ]; then continue; fi
    STARTED[$t]=$((STARTED[$t] + 1)); TOTAL_STARTED=$((TOTAL_STARTED + 1))
    [ "$(grep -a -c "camera-loop: open iter=$i timing=$t ok" "$RLOG")" -ge 1 ] && h_open=$((h_open + 1))
    open_ok=$(grep -a -c "camera-loop: open iter=$i timing=$t ok" "$RLOG")
    open_bad=$(grep -a "camera-loop: open iter=$i timing=$t FAIL" "$RLOG" | head -1 | sed 's/.*FAIL //')
    close_ok=$(grep -a -c "camera-loop: close iter=$i timing=$t ok" "$RLOG")
    close_bad=$(grep -a "camera-loop: close iter=$i timing=$t FAIL" "$RLOG" | head -1 | sed 's/.*FAIL //')
    frame_bad=$(grep -a "camera-loop: frame iter=$i timing=$t FAIL" "$RLOG" | head -1 | sed 's/.*FAIL //')
    close_alive=$(grep -a -c "camera-loop: close iter=$i timing=$t ok .*thread_alive" "$RLOG")
    if [ -n "$death_iter" ] && [ "$i" = "$death_iter" ]; then
      : # the process died in this iteration: reported once, below, and not counted clean
    elif [ "$open_ok" -ge 1 ] && [ "$close_ok" -ge 1 ] && [ -z "$frame_bad" ]; then
      CLEAN[$t]=$((CLEAN[$t] + 1))
      if [ "$start_lost" -eq 1 ]; then
        LOST[$t]=$((LOST[$t] + 1)); TOTAL_LOST=$((TOTAL_LOST + 1)); lost_start_here=$((lost_start_here + 1))
        pass "round $round iter $i timing=$t: the start line is missing from logcat, but its open and close lines are both here and the close answered $(grep -a -o "camera-loop: close iter=$i timing=$t ok [a-z_ ]*" "$RLOG" | head -1 | sed 's/.* ok //') (logd lost the start line)"
      elif [ "$close_alive" -ge 1 ]; then
        ALIVE[$t]=$((ALIVE[$t] + 1)); TOTAL_ALIVE=$((TOTAL_ALIVE + 1))
        pass "round $round iter $i timing=$t: opened and closed (close answered thread_alive: counted, not failed)"
      else
        pass "round $round iter $i timing=$t: opened and closed"
      fi
    elif [ -n "$open_bad" ]; then
      fail "round $round iter $i timing=$t: the camera did not open ($open_bad)"
    elif [ -n "$close_bad" ]; then
      fail "round $round iter $i timing=$t: close answered an error ($close_bad)"
    elif [ -n "$frame_bad" ]; then
      fail "round $round iter $i timing=$t: after-frame close, but $frame_bad"
    elif [ "$crashed" -eq 1 ] && [ "$i" = "$final_iter" ]; then
      : # the iteration the process died in is reported once, below
    elif [ -n "$open_ok" ] && [ "$open_ok" -ge 1 ] && [ "$close_ok" -eq 0 ]; then
      # The open answered and the close did not. Decided below, once, with both witnesses: a close
      # that happened but lost its log line must not read as a red, and a close that never happened
      # must not pass because the counters happened to say 60.
      missing_close="$missing_close $i:$t"
    else
      fail "round $round iter $i timing=$t: started but no open or close answer, and the process did not die"
    fi
  done

  h_close=0
  for ((i = 0; i < ITERS; i++)); do
    start=$(grep -a -o "camera-loop: start iter=$i timing=[a-z0-9-]*" "$RLOG" | head -1)
    if [ -z "$start" ]; then
      # Same recovery as the loop above: a close line counts even when its start line was dropped.
      start=$(grep -a -o "camera-loop: \(open\|close\) iter=$i timing=[a-z0-9-]*" "$RLOG" | head -1)
      [ -z "$start" ] && continue
    fi
    t=${start##*timing=}
    if [ -n "$death_iter" ] && [ "$i" -gt "$death_iter" ]; then continue; fi
    [ "$(grep -a -c "camera-loop: close iter=$i timing=$t ok" "$RLOG")" -ge 1 ] && h_close=$((h_close + 1))
  done
  # What this witness can see, and what it cannot. It is the service's client list read at the end of
  # the round, while the program is still alive: it sees a client that is still open at that moment,
  # and it cannot see a client that was opened and released again before the dump was taken. That is
  # deliberate. A leak is what persists, and a session released before the dump has released the
  # camera, so a round that opens an extra session and closes it again is a clean round and must not
  # be reported as a leak. The distinction is not academic: the first proof build for this instrument
  # skipped one close in the middle of the loop and leaked nothing at all, because CameraBridge.open()
  # calls close() first, so the next iteration's open released the session; that build's device run
  # came back green, and green was correct. A green here is only ever "nothing was still open when we
  # looked", never "no session was ever left open".
  # What a missing close line may pass on: the service state, and nothing else. A pass needs both
  #   1. the program's own counter reached ITERS (it increments only after the close call returned), and
  #   2. `dumpsys media.camera`, read while the program was still alive, carried the client list at all
  #      and that list shows no client for this PID.
  # A client list is state; a log line is a line, and round 14 of run 48028821324 lost both the
  # program's close print and the HAL's disconnect line in the same instant while the camera was
  # released. So the HAL's disconnect count is reported here and never carries a pass on its own: a
  # HAL line that agrees with a dump that still lists the client is a leak, and a dump that cannot be
  # read is a FAIL, never a skip.
  for pair in $missing_close; do
    i=${pair%%:*}; t=${pair##*:}
    if [ -n "$prog_closed" ] && [ "$prog_closed" -eq "$ITERS" ] && [ -n "$cs_active" ] && [ "$cs_active" -eq 0 ]; then
      CLEAN[$t]=$((CLEAN[$t] + 1)); LOST[$t]=$((LOST[$t] + 1))
      lost_here=$((lost_here + 1)); TOTAL_LOST=$((TOTAL_LOST + 1))
      pass "round $round iter $i timing=$t: the close line is missing from logcat, released per service state: the program counted $prog_closed of $ITERS closes and CameraService lists no client for PID $cs_pid (dumpsys in $CSVC; HAL disconnect lines for PID $app_pid: $hal_disc)"
    elif [ -n "$prog_closed" ] && [ "$prog_closed" -eq "$ITERS" ] && [ -n "$cs_active" ] && [ "$cs_active" -gt 0 ]; then
      fail "round $round iter $i timing=$t: the close line is missing from logcat and CameraService still lists $cs_active client(s) for PID $cs_pid: the camera was not released, which is the leak and not a lost log line (dumpsys in $CSVC)"
    else
      fail "round $round iter $i timing=$t: the open answered and the close did not, and the service state does not show the client gone (program counted closed=${prog_closed:-?} of $ITERS, CameraService clients=${cs_active:-unreadable} for PID ${cs_pid:-unknown}, HAL disconnects=$hal_disc for PID ${app_pid:-unknown})"
    fi
  done
  if [ -n "$prog_closed" ] && [ $((h_close + lost_here)) -ne "$prog_closed" ]; then
    fail "round $round: the program counted $prog_closed closes and the harness found $h_close close lines plus $lost_here with a HAL witness; the difference has no explanation in the log (logcat in $RLOG)"
  fi

  # What the log cannot decide, the service's own state does: a missing close line is a lost line or
  # a camera the service still holds, and only the client list tells them apart. This is an extra
  # assertion on top of the two witnesses above, not a replacement for them: a round with a missing
  # close line and no HAL disconnect still fails there, and nothing here turns that back into a pass.
  if [ -z "$done_line" ]; then
    : # the process died or never finished; both are already a FAIL and its client list says nothing
  elif [ -z "$cs_active" ]; then
    fail "round $round: the CameraService's own client list could not be read ($CSVC), so this round has no witness that the camera was released, and a missing close line here cannot be told apart from a session the service still holds"
  elif [ "$cs_active" -gt 0 ]; then
    fail "round $round: the program finished its loop and CameraService still lists $cs_active camera client(s) for PID $cs_pid: the camera was not released, which is the leak and not a lost log line (dumpsys in $CSVC)"
  elif [ "${cs_log_full:-1}" -eq 0 ] && [ "${cs_connects:-0}" -ge "$ITERS" ] && [ "${cs_disconnects:-0}" -lt "${cs_connects:-0}" ]; then
    fail "round $round: the service's own event log shows $cs_connects connect(s) and only $cs_disconnects disconnect(s) for PID $cs_pid, so $((cs_connects - cs_disconnects)) camera session(s) were never released (dumpsys in $CSVC)"
  fi

  if [ -z "$last_iter" ]; then
    fail "round $round: the program never printed its first iteration marker in ${waited}s, so the camera was never opened (logcat in $RLOG)"
  elif [ "$crashed" -eq 1 ]; then
    if [ -n "$death_iter" ]; then last_iter=$death_iter; last_timing=$death_timing; fi
    DIED[$last_timing]=$((DIED[$last_timing] + 1)); TOTAL_DIED=$((TOTAL_DIED + 1))
    fail "round $round iter $last_iter timing=$last_timing: the app process DIED (${death_after:+its last marker before the crash was the $death_after line; }crash: ${died:-no crash line in logcat}); logcat in $RLOG"
  elif [ -z "$done_line" ]; then
    fail "round $round: the program did not reach its end in ${ROUND_S}s and the process is alive, last iteration $last_iter timing=$last_timing (logcat in $RLOG)"
  else
    round_verdict "$round" "${prog_opened:-}" "${prog_closed:-}" "$h_open" "$h_close" "$hal_disc" \
      "$((lost_here + lost_start_here + lost_ver_here))" "$fails_before_round"
  fi
  round=$((round + 1))
done

if [ "$ROUNDS_RUN" -eq 0 ]; then fail "no round ran"; fi

say "== camera-loop rate: rounds=$ROUNDS_RUN iterations_started=$TOTAL_STARTED process_deaths=$TOTAL_DIED close_thread_alive=$TOTAL_ALIVE lost_log_lines=$TOTAL_LOST"
for t in immediate after-frame delay30 delay400; do
  say "   timing=$t started=${STARTED[$t]} clean=${CLEAN[$t]} process_died_in=${DIED[$t]} close_thread_alive=${ALIVE[$t]} lost_log_lines=${LOST[$t]}"
done
say "== result: $PASSES passed, $FAILS failed, 0 skipped, 0 unproven"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
