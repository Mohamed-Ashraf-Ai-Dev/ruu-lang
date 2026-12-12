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
# The collection is the wrapper's, on a declared cadence, and it says when it finished. The first version of
# this step sent MODERATE and then COMPLETE and got no collection at either floor point (run 48941481988), so
# it read a heap mid-cycle at the early point and a heap after a natural collection at the late one. A heap
# size read at a moment the collector chooses measures the collector.
#
# So the sample is taken as soon as a "gc done" line appears, and the gap between that line and the sample is
# printed: at 20 frames a second a one-second gap is twenty frames of growth, and the reader can see whether
# that gap is small next to the difference being asserted.
gc_done_count() { log_of "$1" | grep -c 'gc t [0-9]* done ' || true; }
gc_done_last() { log_of "$1" | grep 'gc t [0-9]* done ' | tail -1; }
wait_gc_after() { # pid count_before seconds
  local deadline=$(( $(date +%s) + $3 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    [ "$(gc_done_count "$1")" -gt "$2" ] && return 0
    sleep 0.2
  done
  return 1
}
# collect_and_sample <pid> <tag>: wait for the next collection the wrapper performs, sample on it, and say
# how far the app got between the two.
collect_and_sample() {
  local pid=$1 tag=$2 before
  before=$(gc_done_count "$pid")
  wait_gc_after "$pid" "$before" 30 \
    || fail "$LABEL: the wrapper performed no collection within 30 s of the $tag point, so that floor would be a heap the collector had not finished with"
  GC_SEEN=$(( $(gc_done_count "$pid") - before ))
  SAMPLE_GC=$(gc_done_last "$pid")
  sample "$tag"
  echo "floor: $LABEL $tag sampled on the wrapper's own collection: $SAMPLE_GC"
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
# The pre-collection reading is taken at the hold, before the wrapper's next collection, so the peak the
# second assertion bounds includes the heap at its fullest and not only its post-collection size.
sample early_pre
EARLY_PRE=$SAMPLE_REGION
wait_line "$pid" 'mem floor early read ' 300 || fail "$LABEL: the probe printed no early read line, so the early floor was never read at its frame budget"
collect_and_sample "$pid" early_floor
EARLY_FLOOR=$SAMPLE_REGION
EARLY_GC=$GC_SEEN
wait_line "$pid" 'mem floor late hold ' 400 || fail "$LABEL: the probe printed no late hold line, so the run never reached the second collection"
sample late_pre
LATE_PRE=$SAMPLE_REGION
wait_line "$pid" 'mem floor late read ' 400 || fail "$LABEL: the probe printed no late read line, so the late floor was never read at its frame budget"
collect_and_sample "$pid" late_floor
LATE_FLOOR=$SAMPLE_REGION
LATE_GC=$GC_SEEN
log_of "$pid" | grep -E 'mem floor (early|late) (read|hold)|mem did ' > "$SHOTS/floor-$LABEL-lines.txt" || true
cat "$SHOTS/floor-$LABEL-lines.txt"
adbt uninstall "$PKG" >/dev/null 2>&1 || true

DELTA=$(( LATE_FLOOR - EARLY_FLOOR ))
echo "floor: $LABEL early floor $EARLY_FLOOR kB, late floor $LATE_FLOOR kB, late minus early $DELTA kB, peak $PEAK kB, collections early $EARLY_GC late $LATE_GC, and before each collection $EARLY_PRE kB and $LATE_PRE kB"
if [ "$MODE" = "measure" ]; then
  echo "MEASURED floor $LABEL: this run asserted nothing - it is the measurement a bound is declared from, and its numbers are the two floors, the delta and the peak above"
  exit 0
fi
[ "$EARLY_GC" -gt 0 ] || fail "$LABEL: the wrapper performed no collection at the early floor point, so that figure is a heap the collector had not finished with"
[ "$LATE_GC" -gt 0 ] || fail "$LABEL: the wrapper performed no collection at the late floor point, so that figure is a heap the collector had not finished with"
if [ "$DELTA" -gt "$FLOOR_BAND_KB" ]; then
  fail "$LABEL: the floor rose $DELTA kB across the run (early $EARLY_FLOOR kB at frame 400, late $LATE_FLOOR kB at frame 800, each 200 frames after a collection), over the declared band of $FLOOR_BAND_KB kB: memory is still held after a collection that was not held after the earlier one, which is what a leak does"
fi
if [ "$PEAK" -gt "$PEAK_BOUND_KB" ]; then
  fail "$LABEL: the peak region space over the run was $PEAK kB, over the declared bound of $PEAK_BOUND_KB kB taken from $PEAK_BOUND_SOURCE: the heap grew past what this app was measured to reach, whether or not a collection would have taken it back"
fi
echo "PASS floor: $LABEL held its floor across the run (early $EARLY_FLOOR kB, late $LATE_FLOOR kB, delta $DELTA kB inside the declared band of $FLOOR_BAND_KB kB) and stayed under the declared peak of $PEAK_BOUND_KB kB (measured $PEAK kB, bound from $PEAK_BOUND_SOURCE)"
