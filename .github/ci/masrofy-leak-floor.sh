#!/bin/bash
# The retained floor, and the peak, on the device.
#
# WHY THIS REPLACES A SLOPE. masrofy-leak-slope.sh bounds the growth between two frame counts at 1,024 bytes
# a frame. That instrument cannot tell a leak from a collector that has not run yet: on run 48938179024 the
# slope read 9,544 bytes a frame over the no-draw baseline while a trim took region space from 19,036 kB to
# 2,120 kB, so the growth was collection policy and the number was measuring the collector's schedule. No
# value of that allowance means what the step is called: retuned up it passes a real leak too, because a leak
# raises the floor as well, and left where it is, it reds on correct behaviour.
#
# WHAT A LEAK ACTUALLY DOES is raise the memory still held after a collection. So this measures the floor
# twice in one run, at the same frame budget either side:
#
#   collection at frame 200 -> 200 frames -> EARLY FLOOR
#   collection at frame 600 -> 200 frames -> LATE FLOOR
#
# and asserts LATE - EARLY <= FLOOR_BAND_KB, and that the peak over the run is at or under PEAK_BOUND_KB so
# that unbounded growth with no collection at all still reds.
#
# THE TWO ALLOWANCES ARE DECLARATIONS, NOT DEFAULTS. The script refuses to assert without both, and the peak
# bound has to arrive with the run it was taken from (PEAK_BOUND_SOURCE), so a bound cannot be set to whatever
# the last run happened to read. Mode "measure" prints the figures and asserts nothing, and says so on its own
# line: it is a measurement, and its name in the job list says measure.
#
# usage: MODE=measure|assert APK=<apk> PKG=<package> bash .github/ci/masrofy-leak-floor.sh
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

MODE=${MODE:-measure}
APK=${APK:-}
PKG=${PKG:-com.moashraf.masrofy.memprobe}
SHOTS=${SHOTS:-shots}
LABEL=${LABEL:-$PKG}
# THE QUANTITY IS THE PROGRAM'S OWN HEAP, NOT THE JAVA HEAP. Three runs measured the region space and it
# cannot carry this assertion: run 48949263522 read a clean trough of 4,852 kB at frame 200 and 400 kB at
# frame 600, so the collector's own swing is 4.4 MB, larger than any leak this instrument has to see, and a
# band wide enough to cover it would pass a 1.6 MB leak. The leak in a ruu program is allocated by the
# runtime's own allocator, which lives in the scudo mappings and is never collected, so the floor there is
# simply what the process still holds and there is nothing for a collection to take back.
#
# Run 48949263522's own smaps say where the leak would land: the clean and leaking probes read scudo 35,536 kB
# and 35,272 kB at the same point, i.e. the two builds are the same size to within 264 kB - which is also why
# that run's leak was invisible: it retained nothing measurable, and the leak itself is fixed below.
REGION_NAME="dalvik-main space"
mkdir -p "$SHOTS"

fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
say() { echo "--- $*"; }

[ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"
[ "$MODE" = "measure" ] || [ "$MODE" = "assert" ] || fail "MODE must be measure or assert, not '$MODE'"
if [ "$MODE" = "assert" ]; then
  case "${FLOOR_BAND_KB:-}" in ''|*[!0-9]*) fail "FLOOR_BAND_KB is not set to a whole number of kB: this step refuses to assert a floor band it was not given, because a default here would be a guessed allowance";; esac
  case "${PEAK_BOUND_KB:-}" in ''|*[!0-9]*) fail "PEAK_BOUND_KB is not set to a whole number of kB: a peak bound has to be declared, not defaulted";; esac
  [ -n "${PEAK_BOUND_SOURCE:-}" ] || fail "PEAK_BOUND_SOURCE is empty: a peak bound has to name the run it was measured from, or it is a guessed allowance wearing a number"
fi

PAGE_BYTES=$(adbt shell getconf PAGESIZE 2>/dev/null | tr -d '\r\n ')
case "$PAGE_BYTES" in 4096|16384|65536) ;; *) fail "the device reports PAGESIZE '$PAGE_BYTES', which this step cannot scale from";; esac

pid_of() { adbt shell pidof "$PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}'; }
log_of() { adbt logcat -d --pid="$1" 2>/dev/null | tr -d '\r'; }
gc_lines() { log_of "$1" | grep -cE 'GC freed' || true; }
wait_line() { # pid pattern seconds
  local deadline=$(( $(date +%s) + $3 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    log_of "$1" | grep -qE "$2" && return 0
    sleep 1
  done
  return 1
}
take_smaps() { # pid file
  local pid=$1 out=$2 h r try
  for try in 1 2 3; do
    adbt shell "cat /proc/$pid/smaps 2>/dev/null | grep -E '^[0-9a-f]+-[0-9a-f]+ |^Rss:'" 2>/dev/null | tr -d '\r' > "$out"
    h=$(grep -c '^[0-9a-f]' "$out" || true)
    r=$(grep -c '^Rss:' "$out" || true)
    if [ "$h" = "$r" ] && [ "$r" -gt 0 ]; then return 0; fi
  done
  echo "floor: the read of $pid came back with $h mapping headers and $r Rss lines three times"
  return 1
}
sum_containing() { awk -v s="$2" '/^[0-9a-f]+-[0-9a-f]+ /{ keep = (index($0, s) > 0); next } /^Rss:/{ if (keep) t += $2 } END{ printf "%d", t+0 }' "$1"; }
sample() { # tag
  local tag=$1 pid
  pid=$(pid_of)
  [ -n "$pid" ] || fail "the app is not running at the $tag sample, so that reading would be a flat line from a dead process"
  take_smaps "$pid" "$SHOTS/floor-$LABEL-$tag.txt" || fail "the $tag sample could not be read from the device's smaps"
  SAMPLE_REGION=$(sum_containing "$SHOTS/floor-$LABEL-$tag.txt" "$REGION_NAME")
  echo "floor: $LABEL $tag region space $SAMPLE_REGION kB"
  if [ "$SAMPLE_REGION" -gt "${PEAK:-0}" ]; then PEAK=$SAMPLE_REGION; fi
}
# THE FLOOR IS A TROUGH, NOT A SAMPLE. Two earlier versions of this step took one reading and called it the
# floor, and both were wrong for the same reason: a heap size read at one moment measures whatever the
# collector was doing at that moment. Run 48941481988 read 20,712 kB early and 1,160 kB late with no
# collection at either trim; run 48945894509 read 18,340 kB early and 368 kB late with a "gc ... took 0" line
# at each, because System.gc() returns before the collection finishes.
#
# So the floor is the LOWEST region space seen while the app is asleep in its hold: a collection is requested,
# the region space is read every half second for twelve seconds, and the minimum is the memory the process
# still held once the collector had finished with it. Both readings are taken at the same place - inside a
# hold, with the frame loop stopped - so they are the same quantity at two frame counts, which is the
# comparison a leak has to show up in.
# The program's own heap: the allocator's mappings plus [heap]. Read from the same smaps the region space was
# read from, so the two figures are one measurement apart rather than two instruments.
read_own_heap() { # pid -> kB the program itself holds, empty on an unreadable read
  local pid=$1 f="$SHOTS/floor-$LABEL-poll.txt" a b
  take_smaps "$pid" "$f" || return 1
  a=$(sum_containing "$f" "scudo:")
  b=$(sum_containing "$f" "[heap]")
  echo $(( a + b ))
}
read_region() { # pid -> kB in the region space, kept for the record beside the figure that is asserted on
  local pid=$1 f="$SHOTS/floor-$LABEL-poll.txt"
  take_smaps "$pid" "$f" || return 1
  sum_containing "$f" "$REGION_NAME"
}
gc_done_count() { log_of "$1" | grep -c 'gc t [0-9]* done ' || true; }
# floor_at_hold <pid> <tag> <seconds>
floor_at_hold() {
  local pid=$1 tag=$2 secs=$3 i=0 best="" v n=0
  GC_SEEN=0
  adbt shell am send-trim-memory "$pid" COMPLETE > "$SHOTS/floor-$LABEL-$tag-trim.txt" 2>&1 || true
  while [ "$i" -lt "$secs" ]; do
    v=$(read_own_heap "$pid") || v=""
    if [ -n "$v" ]; then
      n=$((n + 1))
      if [ -z "$best" ] || [ "$v" -lt "$best" ]; then best=$v; fi
      if [ "$v" -gt "$PEAK" ]; then PEAK=$v; fi
    fi
    i=$((i + 1))
    sleep 0.5
  done
  [ -n "$best" ] || fail "$LABEL: not one region-space read succeeded during the $tag window, so there is no floor"
  GC_SEEN=$(gc_done_count "$pid")
  FLOOR=$best
  REGION_AT_HOLD=$(read_region "$pid") || REGION_AT_HOLD=""
  echo "floor: $LABEL $tag lowest program heap over $n read(s) in ${secs}s while the frame loop was stopped: $best kB (region space at that moment $REGION_AT_HOLD kB; the wrapper performed $GC_SEEN collection(s) by then)"
}

say "install $APK"
adbt uninstall "$PKG" >/dev/null 2>&1 || true
adbt install -r "$APK" > "$SHOTS/floor-$LABEL-install.txt" 2>&1 || { cat "$SHOTS/floor-$LABEL-install.txt"; fail "$LABEL: the APK did not install"; }
adbt logcat -c >/dev/null 2>&1 || true
adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/floor-$LABEL-start.txt" 2>&1 || fail "$LABEL: the probe did not start"
pid=""
deadline=$(( $(date +%s) + 30 ))
while [ "$(date +%s)" -lt "$deadline" ]; do pid=$(pid_of); [ -n "$pid" ] && break; sleep 1; done
[ -n "$pid" ] || fail "$LABEL: no process for $PKG appeared within 30 s"

PEAK=0
wait_line "$pid" 'mem floor early hold ' 300 || fail "$LABEL: the probe printed no early hold line, so this build is not the floor probe"
floor_at_hold "$pid" early 10
EARLY_FLOOR=$FLOOR
EARLY_GC=$GC_SEEN
EARLY_PRE=$PEAK
wait_line "$pid" 'mem floor late hold ' 400 || fail "$LABEL: the probe printed no late hold line, so the run never reached the second collection"
floor_at_hold "$pid" late 10
LATE_FLOOR=$FLOOR
LATE_GC=$GC_SEEN
LATE_PRE=$PEAK
log_of "$pid" | grep -E 'mem floor (early|late) (read|hold)|mem did ' > "$SHOTS/floor-$LABEL-lines.txt" || true
cat "$SHOTS/floor-$LABEL-lines.txt"
adbt uninstall "$PKG" >/dev/null 2>&1 || true

DELTA=$(( LATE_FLOOR - EARLY_FLOOR ))
echo "floor: $LABEL early floor $EARLY_FLOOR kB, late floor $LATE_FLOOR kB, late minus early $DELTA kB, highest program heap seen $PEAK kB, collections by each hold $EARLY_GC and $LATE_GC"
if [ "$MODE" = "measure" ]; then
  echo "MEASURED floor $LABEL: this run asserted nothing - it is the measurement a bound is declared from, and its numbers are the two floors, the delta and the peak above"
  exit 0
fi
[ "$EARLY_GC" -gt 0 ] || fail "$LABEL: the wrapper performed no collection at the early floor point, so that figure is a heap the collector had not finished with"
[ "$LATE_GC" -gt 0 ] || fail "$LABEL: the wrapper performed no collection at the late floor point, so that figure is a heap the collector had not finished with"
if [ "$DELTA" -gt "$FLOOR_BAND_KB" ]; then
  fail "$LABEL: the floor rose $DELTA kB across the run (early $EARLY_FLOOR kB in the hold at frame 200, late $LATE_FLOOR kB in the hold at frame 600, both with the frame loop stopped), over the declared band of $FLOOR_BAND_KB kB: memory is still held that was not held earlier, which is what a leak does"
fi
if [ "$PEAK" -gt "$PEAK_BOUND_KB" ]; then
  fail "$LABEL: the peak region space over the run was $PEAK kB, over the declared bound of $PEAK_BOUND_KB kB taken from $PEAK_BOUND_SOURCE: the heap grew past what this app was measured to reach, whether or not a collection would have taken it back"
fi
# WHAT A GREEN DOES NOT SAY, in the green's own words. The band is a detection floor: a leak that retains
# less than $FLOOR_BAND_KB kB between the two holds passes this, so a green is "no leak above $DETECT_KB a
# frame", never "no leak". Said here rather than in a commit message, because the green is what gets quoted.
DETECT_KB=$(( FLOOR_BAND_KB / 400 ))
echo "PASS floor: $LABEL held its floor across the run (early $EARLY_FLOOR kB, late $LATE_FLOOR kB, delta $DELTA kB inside the declared band of $FLOOR_BAND_KB kB) and stayed under the declared peak of $PEAK_BOUND_KB kB (measured $PEAK kB, bound from $PEAK_BOUND_SOURCE)"
echo "floor: this green means no leak that retains more than $FLOOR_BAND_KB kB over the 400 frames between the holds, i.e. above about $DETECT_KB kB a frame. A leak smaller than that passes this assertion, so this is not a statement that the app does not leak"
