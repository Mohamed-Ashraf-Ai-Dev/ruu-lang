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

# THE VERDICT IS A FUNCTION SO IT CAN BE TESTED WITHOUT A DEVICE. A refusal path that has never fired is a
# design, not a check, and this branch had never run: it was written after the five runs that set the window
# and every run since has either landed inside it or failed earlier. window_verdict answers the question the
# window exists to answer - may this run judge retention at all - and WINDOW_SELFTEST=1 runs it over the
# values the runs actually produced, in both directions, on any machine.
HOST_BASELINE_MS=${HOST_BASELINE_MS:-37}
HOST_WINDOW_MAX_MS=${HOST_WINDOW_MAX_MS:-42}
window_verdict() { # p50 ms, or empty when the run carries none -> 0 may judge, 1 refuses, reason on stdout
  local p50=$1
  if [ -z "$p50" ]; then
    echo "it carries no app frame p50 ($SHOTS/distribution.txt), so there is no evidence of which host it landed on"
    return 1
  fi
  case "$p50" in ''|*[!0-9]*) echo "its app frame p50 read '$p50', which is not a whole number of milliseconds"; return 1;; esac
  if [ "$p50" -gt "$HOST_WINDOW_MAX_MS" ]; then
    echo "the host measured $p50 ms a frame against a $HOST_BASELINE_MS ms baseline, over the $HOST_WINDOW_MAX_MS ms ceiling"
    return 1
  fi
  return 0
}

if [ "${WINDOW_SELFTEST:-}" = "1" ]; then
  # The five runs that exist, plus the two edges and the empty case. Each expectation is the verdict the
  # window is supposed to give, so a case that changes side is a red here rather than a surprise in a run.
  st_run=0
  st_bad=0
  st_case() { # p50 expect reason
    st_run=$((st_run + 1))
    local got=pass
    window_verdict "$1" >/dev/null 2>&1 || got=refuse
    if [ "$got" != "$2" ]; then
      echo "FAIL window_verdict '$1' gave $got, expected $2 ($3)"
      st_bad=$((st_bad + 1))
    else
      echo "PASS window_verdict '$1' gives $got ($3)"
    fi
  }
  st_case 36 pass "run 48956187712, a fast host"
  st_case 37 pass "run 48965664357, a fast host"
  st_case 38 pass "run 48960698207's sibling fast hosts"
  st_case 42 pass "the ceiling itself, inclusive"
  st_case 43 refuse "one millisecond over the ceiling"
  st_case 47 refuse "run 48970272632, whose floor step then failed on a device that was not its own"
  st_case 54 refuse "run 48960698207, the slow host whose retention compressed sevenfold"
  st_case "" refuse "a run with no distribution.txt at all"
  st_case "abc" refuse "a p50 that is not a number"
  if [ "$st_bad" -ne 0 ]; then
    fail "window_verdict selftest: $st_bad of $st_run cases gave the wrong verdict, so the refusal this step relies on does not mean what it says"
  fi
  echo "PASS window_verdict selftest: $st_run of $st_run cases gave the declared verdict, in both directions"
  exit 0
fi

[ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"
[ "$MODE" = "measure" ] || [ "$MODE" = "assert" ] || fail "MODE must be measure or assert, not '$MODE'"
if [ "$MODE" = "assert" ]; then
  case "${FLOOR_BAND_KB:-}" in ''|*[!0-9]*) fail "FLOOR_BAND_KB is not set to a whole number of kB: this step refuses to assert a floor band it was not given, because a default here would be a guessed allowance";; esac
  case "${PEAK_BOUND_KB:-}" in ''|*[!0-9]*) fail "PEAK_BOUND_KB is not set to a whole number of kB: a peak bound has to be declared, not defaulted";; esac
  [ -n "${PEAK_BOUND_SOURCE:-}" ] || fail "PEAK_BOUND_SOURCE is empty: a peak bound has to name the run it was measured from, or it is a guessed allowance wearing a number"
fi

# ---- the host window: whether this run can judge retention at all ----
#
# THE FLOOR READING IS NOT A PURE FUNCTION OF THE LEAK. On the fast hosts the clean floor read 148 to 172 kB
# and the leaking probe 3,576 to 3,592; on the one slow host (run 48960698207, app frame 54 ms against 36, 37
# and 38) the clean floor read -3,052 kB and the leak's own retention compressed to 512 kB, roughly sevenfold.
# So a band fixed on fast-host numbers is a fast-host band, and on a slow host it has a seventh of its margin
# and a falling floor can hide a leak in the other direction entirely.
#
# The repair is NOT a band that scales with the host: that needs a compression factor, there is one slow run,
# and fitting a scale to one observation is how a threshold stops meaning anything. Instead the host decides
# WHETHER THE RUN MAY JUDGE. Outside the window this step refuses with the reason; inside it the band applies.
#
# The window is set from the five runs that exist, measured on the app itself - the drive step's own home-screen
# paint p50 in the same run - because that number is printed by every probe run already: 36, 37, 38, 47 and 54 ms.
# Those five are in two groups with nothing between 38 and 47, so the window is not fitted to one outlier: a
# baseline of 37 and a ceiling of 42 keeps all three fast runs with 4 ms of headroom, sits in the empty gap, and
# excludes the two slow ones by 5 and 12. If the runner starts landing in the forties routinely, this refuses
# those runs rather than widening the band to fit them, because the band is a fast-host band and says so.
HOST_BASELINE_MS=${HOST_BASELINE_MS:-37}
HOST_WINDOW_MAX_MS=${HOST_WINDOW_MAX_MS:-42}
host_p50() { # the app's own home-screen paint p50 from this run's drive step, empty if there is none
  local f="$SHOTS/distribution.txt"
  [ -f "$f" ] || return 1
  local v
  v=$(grep -o 'screen 0 frames=[0-9]* paint p50=[0-9]*' "$f" | head -1 | sed -E 's/.*p50=([0-9]+).*/\1/')
  [ -n "$v" ] || return 1
  echo "$v"
}
HOST_P50=$(host_p50) || HOST_P50=""
HOST_REASON=$(window_verdict "$HOST_P50") && HOST_VERDICT=0 || HOST_VERDICT=1
echo "floor: $LABEL host window: the app's home-screen paint p50 in this run is ${HOST_P50:-none} ms, against a $HOST_BASELINE_MS ms baseline and a ceiling of $HOST_WINDOW_MAX_MS ms"
if [ "$HOST_VERDICT" -ne 0 ]; then
  if [ "$MODE" = "measure" ]; then
    echo "floor: MEASUREMENT ONLY, and this run is outside the host window ($HOST_REASON): its floors are printed below and nothing on them can be judged"
  else
    fail "$LABEL: this run cannot judge retention: $HOST_REASON, and a slow host compresses the signal by roughly sevenfold - run 48960698207 on a 54 ms host read the leak's retention at 512 kB where the fast hosts read 3,588, so a green or a red here would say nothing about the app"
  fi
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
# A READ THAT FAILED MUST SAY WHY. On run 48970272632 every read in the first hold came back with an
# empty file and the step could only say "not one region-space read succeeded": adb's own error went to
# /dev/null, and the one diagnostic this function printed was swallowed by the `v=$(read_own_heap ...)`
# that called it. Both are fixed here - adb's stderr lands in the file, and everything this function says
# on failure goes to stderr, which a command substitution does not capture.
take_smaps() { # pid file
  local pid=$1 out=$2 h r try rooted=0
  for try in 1 2 3; do
    # NO INNER 2>/dev/null. The first version of this line kept one, so when the read failed the file was
    # empty AND the reason was thrown away: run 48975596768 printed "what the device said:" with nothing
    # under it while /proc/8466 existed on the device. cat's own error now lands in the file with the rest.
    adbt shell "cat /proc/$pid/smaps | grep -E '^[0-9a-f]+-[0-9a-f]+ |^Rss:'" > "$out" 2>&1
    tr -d '\r' < "$out" > "$out.t" && mv "$out.t" "$out"
    h=$(grep -c '^[0-9a-f]' "$out" || true)
    r=$(grep -c '^Rss:' "$out" || true)
    if [ "$h" = "$r" ] && [ "$r" -gt 0 ]; then return 0; fi
    # ANOTHER UID'S smaps IS ROOT'S TO READ, and this emulator image is userdebug, so adbd can become root.
    # Run 48979724315 named it at last: "cat: /proc/8486/smaps: Permission denied", with the pid present and
    # the device answering. One `adb root`, one wait for the device to come back, and the same read again.
    if [ "$rooted" -eq 0 ] && grep -q 'Permission denied' "$out" 2>/dev/null; then
      rooted=1
      adbt root >/dev/null 2>&1 || true
      sleep 3
      adbt wait-for-device >/dev/null 2>&1 || true
      echo "floor: the read of pid $pid was refused for permission, so adbd was restarted as root and the read is retried"
    fi
  done
  {
    echo "floor: the read of pid '$pid' came back with $h mapping headers and $r Rss lines on three tries, over $(wc -c < "$out") byte(s). What the device said:"
    sed -n '1,4p' "$out"
    echo "floor: the device list at that moment was:"
    adbt devices 2>&1 | tr -d '\r' | sed -n '1,5p'
    echo "floor: and /proc/$pid on it is: $(adbt shell "ls -d /proc/$pid" 2>&1 | tr -d '\r' | sed -n '1,2p')"
  } >&2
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
  if [ -z "$best" ]; then
    log_of "$pid" > "$SHOTS/floor-$LABEL-$tag-logcat.txt" 2>&1 || true
    {
      echo "floor: the probe's own log over the failed $tag window, last 30 lines:"
      tail -n 30 "$SHOTS/floor-$LABEL-$tag-logcat.txt" 2>/dev/null
    } >&2
    fail "$LABEL: not one region-space read succeeded during the $tag window, so there is no floor"
  fi
  GC_SEEN=$(gc_done_count "$pid")
  FLOOR=$best
  REGION_AT_HOLD=$(read_region "$pid") || REGION_AT_HOLD=""
  echo "floor: $LABEL $tag lowest program heap over $n read(s) in ${secs}s while the frame loop was stopped: $best kB (region space at that moment $REGION_AT_HOLD kB; the wrapper performed $GC_SEEN collection(s) by then)"
}

# ---- the repeats ----
#
# ONE READING OF THIS QUANTITY IS NOT A MEASUREMENT. Three runs of the same probe read the clean floor's
# movement as +168, +168 and -3,052 kB, and the peak of that -3,052 is six times the band the first two were
# judged against. Separately, the switch probe's frame time ranged 26,207 to 39,764 us across three runs while
# every class's own off-cost moved with it, which is the host and not the code. So a single floor reading can
# be the host, the build, or the allocator, and the way to tell them apart is to run it more than once and
# print, beside each repeat's floor, the one number in the same run that scales with the host: the probe's own
# milliseconds a frame, from its own did line. A floor that moves with that number is the host. A floor that
# moves while it stands still is the build.
REPEATS=${REPEATS:-3}
case "$REPEATS" in ''|*[!0-9]*) fail "REPEATS is '$REPEATS', which is not a whole number of runs";; esac
[ "$REPEATS" -ge 1 ] || fail "REPEATS is $REPEATS: a median of no runs is not a measurement"

one_floor_run() { # tag -> sets EARLY_FLOOR LATE_FLOOR DELTA PEAK EARLY_GC LATE_GC HOST_MS
  local tag=$1
  adbt uninstall "$PKG" >/dev/null 2>&1 || true
  adbt install -r "$APK" > "$SHOTS/floor-$LABEL-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/floor-$LABEL-$tag-install.txt"; fail "$LABEL $tag: the APK did not install"; }
  adbt logcat -c >/dev/null 2>&1 || true
  adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/floor-$LABEL-$tag-start.txt" 2>&1 \
    || fail "$LABEL $tag: the probe did not start"
  local pid="" deadline=$(( $(date +%s) + 30 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do pid=$(pid_of); [ -n "$pid" ] && break; sleep 1; done
  [ -n "$pid" ] || fail "$LABEL $tag: no process for $PKG appeared within 30 s"

  PEAK=0
  wait_line "$pid" 'mem floor early hold ' 300 || fail "$LABEL $tag: the probe printed no early hold line, so this build is not the floor probe"
  floor_at_hold "$pid" "$tag-early" 10
  EARLY_FLOOR=$FLOOR
  EARLY_GC=$GC_SEEN
  wait_line "$pid" 'mem floor late hold ' 400 || fail "$LABEL $tag: the probe printed no late hold line, so the run never reached the second collection"
  floor_at_hold "$pid" "$tag-late" 10
  LATE_FLOOR=$FLOOR
  LATE_GC=$GC_SEEN
  # THE DID LINE COMES AFTER THE LAST 200 FRAMES, not at the late hold, so reading it at the hold read an
  # empty file and every canary in run 48965664357 came out 0 ms a frame. Wait for the line the app prints
  # when it is done, and refuse rather than report a zero: a canary of 0 is not a fast host.
  wait_line "$pid" 'mem did ' 150 \
    || fail "$LABEL $tag: the probe never printed its did line, so this run has neither a host canary nor a count of what it presented"
  log_of "$pid" | grep -E 'mem did ' > "$SHOTS/floor-$LABEL-$tag-did.txt" || true
  cat "$SHOTS/floor-$LABEL-$tag-did.txt"
  adbt uninstall "$PKG" >/dev/null 2>&1 || true
  DELTA=$(( LATE_FLOOR - EARLY_FLOOR ))
  # THE HOST CANARY: the probe's own wall clock divided by the frames it presented. It is in the same run as
  # the floor, so a host that is 50 per cent slower moves both, and a floor that moves without it is the build.
  local did wall presented
  did=$(cat "$SHOTS/floor-$LABEL-$tag-did.txt")
  wall=$(printf '%s' "$did" | sed -nE 's/.* wall_ms ([0-9]+).*/\1/p')
  presented=$(printf '%s' "$did" | sed -nE 's/.* presented ([0-9]+).*/\1/p')
  HOST_MS=0
  if [ -n "$wall" ] && [ -n "$presented" ] && [ "$presented" -gt 0 ]; then
    HOST_MS=$(awk -v w="$wall" -v p="$presented" 'BEGIN { printf "%.1f", w / p }')
  fi
  [ "$HOST_MS" != "0" ] \
    || fail "$LABEL $tag: the host canary came out 0 ms a frame from wall_ms '$wall' over presented '$presented', which is not a fast host but a line this step failed to read"
  echo "floor: $LABEL $tag early $EARLY_FLOOR kB, late $LATE_FLOOR kB, delta $DELTA kB, peak $PEAK kB, collections $EARLY_GC/$LATE_GC, and this run's own host canary $HOST_MS ms a frame"
}

DELTAS=""
CANARIES=""
i=0
while [ "$i" -lt "$REPEATS" ]; do
  i=$((i + 1))
  one_floor_run "r$i"
  DELTAS="$DELTAS $DELTA"
  CANARIES="$CANARIES $HOST_MS"
  if [ "$i" -eq 1 ]; then FIRST_EARLY=$EARLY_FLOOR; FIRST_LATE=$LATE_FLOOR; fi
  LAST_PEAK=$PEAK
  [ "$EARLY_GC" -gt 0 ] || fail "$LABEL r$i: the wrapper performed no collection at the early floor point, so that figure is a heap the collector had not finished with"
  [ "$LATE_GC" -gt 0 ] || fail "$LABEL r$i: the wrapper performed no collection at the late floor point, so that figure is a heap the collector had not finished with"
done

MEDIAN=$(printf '%s\n' $DELTAS | sort -n | awk '{ v[NR] = $1 } END { if (NR % 2) printf "%d", v[(NR + 1) / 2]; else printf "%d", (v[NR / 2] + v[NR / 2 + 1]) / 2 }')
LOW=$(printf '%s\n' $DELTAS | sort -n | head -1)
HIGH=$(printf '%s\n' $DELTAS | sort -n | tail -1)
SPREAD=$(( HIGH - LOW ))
CANARY_LOW=$(printf '%s\n' $CANARIES | sort -n | head -1)
CANARY_HIGH=$(printf '%s\n' $CANARIES | sort -n | tail -1)
echo "floor: $LABEL $REPEATS repeat(s), delta kB:$DELTAS, median $MEDIAN, range $LOW to $HIGH (spread $SPREAD); host canary ms a frame:$CANARIES, range $CANARY_LOW to $CANARY_HIGH"

if [ "$MODE" = "measure" ]; then
  echo "MEASURED floor $LABEL: this run asserted nothing - it is the measurement a band is declared from. Read the spread above against the canary's range: a floor spread that follows the canary is the host, and one that does not is the build"
  exit 0
fi
if [ "$SPREAD" -gt "$FLOOR_BAND_KB" ]; then
  fail "$LABEL: the $REPEATS repeats of the clean measurement disagree by $SPREAD kB ($LOW to $HIGH) while the declared band is $FLOOR_BAND_KB kB, so no single reading of this quantity can be judged against that band and the assertion has no resolution here. The host canary over the same repeats ranged $CANARY_LOW to $CANARY_HIGH ms a frame: if the floor followed it, this is the host and the reading needs the host divided out before a band on it means anything"
fi
if [ "$MEDIAN" -gt "$FLOOR_BAND_KB" ]; then
  fail "$LABEL: the floor rose $MEDIAN kB across the run on the median of $REPEATS repeat(s) (range $LOW to $HIGH), over the declared band of $FLOOR_BAND_KB kB: memory is still held that was not held earlier, which is what a leak does"
fi
if [ "$LAST_PEAK" -gt "$PEAK_BOUND_KB" ]; then
  fail "$LABEL: the highest program heap over the last repeat was $LAST_PEAK kB, over the declared bound of $PEAK_BOUND_KB kB taken from $PEAK_BOUND_SOURCE: the heap grew past what this app was measured to reach, whether or not a collection would have taken it back"
fi
DETECT_KB=$(( FLOOR_BAND_KB / 400 ))
echo "PASS floor: $LABEL held its floor across $REPEATS repeat(s) (median delta $MEDIAN kB, range $LOW to $HIGH, inside the declared band of $FLOOR_BAND_KB kB) and stayed under the declared peak of $PEAK_BOUND_KB kB (last repeat $LAST_PEAK kB, bound from $PEAK_BOUND_SOURCE)"
echo "floor: this green means no leak that retains more than $FLOOR_BAND_KB kB over the 400 frames between the holds, i.e. above about $DETECT_KB kB a frame, and the repeats agreed to within $SPREAD kB while the host canary ranged $CANARY_LOW to $CANARY_HIGH ms a frame. A leak smaller than that passes this assertion, so this is not a statement that the app does not leak"
echo "floor: and it is weaker on a slow host. Run 48960698207, whose app frame was 54 ms against 36 to 38 on the fast runs, read the clean floor falling 3,052 kB and the leak at 512 kB - so on a host that slow the leak's margin above this band falls from fourteen times to twice, and a falling floor can hide a leak in the other direction"
