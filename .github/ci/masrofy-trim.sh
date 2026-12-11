#!/bin/bash
# Is the per-frame growth retention, or a heap no collection has reached?
#
# The slope step answers "how fast does the process's resident grow". The split answers "which mapping is
# it in", and on run 48727809542 that was [anon:dalvik-main space (region space)]: the ART Java heap, 92 to
# 96 per cent of the growth at every canvas scale, with the native allocator 4 to 8 per cent and no driver
# mapping growing at all. A straight line in the Java heap means objects are being allocated. It does not
# say whether they are still reachable: a young generation that has not filled yet looks exactly the same
# from outside, and 4.8 MB over 200 frames is under a typical one.
#
# So this asks the heap directly, and the answer is one of three, decided before the device runs:
#
#   the region space does not fall when the heap is trimmed
#       -> the objects are reachable and a collection cannot take them: retention, a real leak.
#   it falls, and the next 200 frames climb again at the rate they climbed before
#       -> collectable garbage produced per frame: a cost, not retention. The fix is fewer Java objects a
#          frame, not a free.
#   it falls, and the next 200 frames stay down while frames keep advancing
#       -> the growth was collection policy: the heap was growing because nothing had collected it. Not a
#          leak, and the slope is a property of the allocator's thresholds rather than of the app.
#
# The thresholds are declared here, before any number exists:
#   FELL: the region space drops by at least 1,024 kB or 5 per cent of what it was, whichever is larger.
#   CLIMBED: over the 200 frames after the trim, the region space grows at least half as fast per frame as
#     it did between frame 200 and frame 600 of the same run. Half, because the pre-trim rate is itself
#     measured across a window where the heap was warming, and "the same rate" in this step means "not an
#     order of magnitude smaller".
# A fourth outcome is a finding and not a red: if neither MODERATE nor COMPLETE makes ART collect in this
# process, the growth can only be described as a heap that grows until the system reclaims it, and the fix
# cannot be a free, because the pressure that would run one is not available to this app. That is printed
# in those words. The step goes red only when the instrument fails: a sample that cannot be read, a frame
# count that moved under the trim, a process that died, or the run never reaching the hold or the end.
#
# Every sample prints the frame counter the app itself reported beside it, so a trim that killed the app
# cannot read as a flat line, and the pre-trim and post-trim samples have to be at the same frame count.
FELL_KB=1024
FELL_FRACTION=0.05
# The same thresholds as whole numbers, for the message that prints them: bash arithmetic cannot multiply a
# decimal, and $((FELL_FRACTION * 100)) printed "0.05: arithmetic syntax error" on run 48747040436 and then
# carried on, so the step passed without ever computing the percentage it declares. The fractions are still
# what the reduction below uses; these are only for printing, and a test asserts they agree.
FELL_PCT=5
CLIMB_FRACTION=0.5
CLIMB_PCT=50
EXTRA_FRAMES=200
REGION_NAME="dalvik-main space"
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

SHOTS=${SHOTS:-shots}
TRIM_APK=${TRIM_APK:-}
PKG=com.moashraf.masrofy.trimprobe
mkdir -p "$SHOTS"
# fail writes the annotation on stdout, where the workflow reads annotations, and the same line on stderr,
# where a failure raised inside a command substitution survives: $(f) captures stdout, so a fail that only
# wrote there was lost and the step ended as a bare "Process completed with exit code 1" with no reason in
# the log. The cost is that a failure outside a substitution appears twice; a lost reason costs more.
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
[ -n "$TRIM_APK" ] || fail "no trim probe APK was built, so nothing was run on the device"
[ -f "$TRIM_APK" ] || fail "the trim probe APK is not at $TRIM_APK"

echo "trim: reading the ART heap before a trim, after one, and after 200 more frames"
echo "trim: declared before the measurement: fell means a drop of at least $FELL_KB kB or $FELL_PCT per cent of the region space; climbed means at least $CLIMB_PCT per cent of the pre-trim rate per frame over the next $EXTRA_FRAMES frames"

# smaps is root-only for an app's process, and the region space is only visible there. Without root this
# step would measure something else and call it the heap.
adbt root >/dev/null 2>&1 || true
adbt wait-for-device >/dev/null 2>&1 || true
sleep 2
PAGE_BYTES=$(adbt shell getconf PAGESIZE 2>/dev/null | tr -d '\r\n ')
case "$PAGE_BYTES" in
  4096|16384|65536) ;;
  *) fail "the device's page size read '$PAGE_BYTES' from getconf PAGESIZE, and the resident figures here are in bytes" ;;
esac
echo "trim: the device reports $PAGE_BYTES byte pages"

adbt install -r "$TRIM_APK" > "$SHOTS/trim-install.txt" 2>&1 \
  || { cat "$SHOTS/trim-install.txt"; fail "the trim probe APK did not install"; }
adbt logcat -c >/dev/null 2>&1 || true
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/trim-start.txt" 2>&1 \
  || { cat "$SHOTS/trim-start.txt"; fail "the trim probe did not start"; }

pid_of() { adbt shell pidof "$PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}'; }
log_of() { adbt logcat -d --pid="$1" 2>/dev/null | tr -d '\r'; }
app_frame() { log_of "$1" | grep -oE 'mem (trim )?(frame|hold|end) [0-9]+' | tail -1 | grep -oE '[0-9]+$'; }
gc_lines() { log_of "$1" | grep -cE 'GC freed' || true; }

# wait_line <pid> <grep -E pattern> <seconds> <what>
wait_line() {
  local pid=$1 pat=$2 secs=$3 what=$4
  local deadline=$(( $(date +%s) + secs ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if log_of "$pid" | grep -qE "$pat"; then return 0; fi
    sleep 1
  done
  return 1
}

# take_smaps <pid> <file>: the mapping headers and their Rss, refused if the pairing is not sound. A
# half-read table is not a smaller measurement, it is not a measurement.
take_smaps() {
  local pid=$1 out=$2 h r try
  for try in 1 2 3; do
    adbt shell "cat /proc/$pid/smaps 2>/dev/null | grep -E '^[0-9a-f]+-[0-9a-f]+ |^Rss:'" 2>/dev/null | tr -d '\r' > "$out"
    h=$(grep -c '^[0-9a-f]' "$out" || true)
    r=$(grep -c '^Rss:' "$out" || true)
    if [ "$h" = "$r" ] && [ "$r" -gt 0 ]; then return 0; fi
  done
  echo "trim: the read of $pid came back with $h mapping headers and $r Rss lines three times"
  return 1
}
sum_containing() { awk -v s="$2" '/^[0-9a-f]+-[0-9a-f]+ /{ keep = (index($0, s) > 0); next } /^Rss:/{ if (keep) t += $2 } END{ printf "%d", t+0 }' "$1"; }
sum_all() { awk '/^Rss:/{ t += $2 } END{ printf "%d", t+0 }' "$1"; }

# sample <tag>: one reading of the process, with the frame count the app itself last printed.
sample() {
  local tag=$1 pid frame
  pid=$(pid_of)
  [ -n "$pid" ] || fail "the app is not running at the $tag sample, so the $tag reading would be a flat line from a dead process"
  take_smaps "$pid" "$SHOTS/trim-$tag.txt" || fail "the $tag sample could not be read from the device's smaps"
  adbt shell cat "/proc/$pid/statm" 2>/dev/null | tr -d '\r' > "$SHOTS/trim-$tag-statm.txt"
  frame=$(app_frame "$pid")
  [ -n "$frame" ] || fail "the app printed no frame line before the $tag sample, so the sample cannot be tied to a frame count"
  SAMPLE_PID=$pid
  SAMPLE_FRAME=$frame
  SAMPLE_REGION=$(sum_containing "$SHOTS/trim-$tag.txt" "$REGION_NAME")
  SAMPLE_SCUDO=$(sum_containing "$SHOTS/trim-$tag.txt" "scudo:primary")
  SAMPLE_TOTAL=$(sum_all "$SHOTS/trim-$tag.txt")
  SAMPLE_RESIDENT=$(awk -v p="$PAGE_BYTES" '{ printf "%d", $2 * p / 1024 }' "$SHOTS/trim-$tag-statm.txt")
  echo "trim: $tag at frame $frame, region space $SAMPLE_REGION kB, scudo primary $SAMPLE_SCUDO kB, all mappings $SAMPLE_TOTAL kB, process resident $SAMPLE_RESIDENT kB"
}

# 1. frame 200, so the pre-trim rate comes from this run and not from another session.
pid=""
deadline=$(( $(date +%s) + 30 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  pid=$(pid_of)
  [ -n "$pid" ] && break
  sleep 1
done
[ -n "$pid" ] || fail "the trim probe was started and no process for $PKG appeared within 30 s"
wait_line "$pid" 'mem frame 200 ' 240 "frame 200" \
  || fail "the probe printed no frame-200 line within 240 s, so the run never reached the first sample"
sample f200
A0_FRAME=$SAMPLE_FRAME; A0_REGION=$SAMPLE_REGION

# 2. frame 600 and the declared hold.
wait_line "$pid" 'mem trim hold ' 240 "the hold" \
  || fail "the probe printed no 'mem trim hold' line within 240 s, so it never reached the trim point and this build is not the trim probe"
sample f600
A_FRAME=$SAMPLE_FRAME; A_REGION=$SAMPLE_REGION
GC_BEFORE=$(gc_lines "$pid")

# 3. the trim, and the proof it collected. MODERATE first because it is the level an app is actually sent
# in the field; COMPLETE only if MODERATE produces no collection in this process.
adbt shell am send-trim-memory "$pid" MODERATE > "$SHOTS/trim-send-moderate.txt" 2>&1 || true
LEVEL=MODERATE
deadline=$(( $(date +%s) + 8 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if [ "$(gc_lines "$pid")" -gt "$GC_BEFORE" ]; then break; fi
  sleep 1
done
if [ "$(gc_lines "$pid")" -le "$GC_BEFORE" ]; then
  echo "trim: MODERATE produced no collection line in this process; sending COMPLETE"
  adbt shell am send-trim-memory "$pid" COMPLETE > "$SHOTS/trim-send-complete.txt" 2>&1 || true
  LEVEL=COMPLETE
  deadline=$(( $(date +%s) + 8 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if [ "$(gc_lines "$pid")" -gt "$GC_BEFORE" ]; then break; fi
    sleep 1
  done
fi
GC_AFTER=$(gc_lines "$pid")
log_of "$pid" | grep -E 'GC freed' | tail -3 > "$SHOTS/trim-gc.txt" || true
cat "$SHOTS/trim-gc.txt"
# Which level collected, and whether anything did. A collection that appears is reported with the level
# that produced it, because MODERATE collecting and COMPLETE collecting are different findings: MODERATE is
# the level an app is actually sent in the field, and COMPLETE is the heaviest pressure the platform has.
# Nothing collecting is a finding too, and not a red to retry: it means ART will not collect under any
# pressure this app can apply, so the heap only grows until the system reclaims it, and the fix cannot be
# a free. That is reported in those words below rather than as an inconclusive run.
if [ "$GC_AFTER" -gt "$GC_BEFORE" ]; then
  GC_SEEN=1
  echo "trim: $LEVEL produced the collection, $GC_AFTER collection line(s) in this process against $GC_BEFORE before it"
else
  GC_SEEN=0
  echo "trim: neither MODERATE nor COMPLETE produced a collection line in this process (0 before, 0 after both)"
fi

# 4. the heap after the trim, at the same frame count.
sample b
B_FRAME=$SAMPLE_FRAME; B_REGION=$SAMPLE_REGION
[ "$B_FRAME" = "$A_FRAME" ] \
  || fail "the app went from frame $A_FRAME to frame $B_FRAME during the trim, so the two readings are of different heap states and their difference is not the trim"

# 5. 200 more frames.
wait_line "$pid" 'mem trim end ' 240 "the end" \
  || fail "the probe printed no 'mem trim end' line within 240 s after the trim, so the frames after the trim never ran"
sample c
C_FRAME=$SAMPLE_FRAME; C_REGION=$SAMPLE_REGION
[ "$C_FRAME" -gt "$B_FRAME" ] \
  || fail "the app is at frame $C_FRAME after the trim, no further than the $B_FRAME it was at before it, so nothing was drawn after the trim"
log_of "$pid" | grep -E 'mem (trim )?(frame|end) ' > "$SHOTS/trim-log.txt" || true
# What the run actually did, on its own line, and a refusal if it did not present the 800 frames it ran: a
# probe that never presented is not a frame loop, and its heap growth would be the growth of a draw call.
# The did line now comes after the tail the probe presents so the third sample is of a running loop, so it is
# waited for rather than read at once: on run 48755360208 the step read the log the moment the third sample was
# taken and reported "the trim probe printed no 'mem did' line" about a probe that was still drawing.
deadline=$(( $(date +%s) + 90 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  log_of "$pid" | grep -q 'mem did ' && break
  sleep 1
done
log_of "$pid" | grep -E 'mem did ' | tail -1 > "$SHOTS/trim-did.txt" || true
did=$(cat "$SHOTS/trim-did.txt")
[ -n "$did" ] \
  || fail "the trim probe printed no 'mem did' line, so nothing in this capture says what the run actually did"
echo "trim: $did"
presented=$(printf '%s' "$did" | sed -nE 's/.* presented ([0-9]+).*/\1/p')
iterations=$(printf '%s' "$did" | sed -nE 's/.* iterations ([0-9]+).*/\1/p')
[ -n "$presented" ] || fail "the trim probe's did line carries no presented count"
[ "$iterations" = "800" ] \
  || fail "the trim probe's did line says it ran $iterations iterations, not the 800 this step needs (600 before the trim and 200 after)"
[ "$presented" = "800" ] \
  || fail "the trim probe presented $presented of its 800 iterations, so most of them never reached the display"
# The tail: frames the probe ran after "mem trim end" while the third sample was being taken. Without it the
# third sample is of a process that has stopped drawing, and on run 48747040436 that sample read 564 kB against
# 22,692 kB at the frame before it, which the step then could not attribute to the trim or to the exit.
tail_presented=$(printf '%s' "$did" | sed -nE 's/.* tail_presented ([0-9]+).*/\1/p')
[ -n "$tail_presented" ] \
  || fail "the trim probe's did line carries no tail_presented count, so a third sample taken after the last measured frame cannot be told from one taken of a loop that had stopped drawing"
[ "$tail_presented" -ge 20 ] \
  || fail "the trim probe presented $tail_presented frames in its tail after the last measured frame, so the third sample was not taken of a running frame loop and a fall there cannot be attributed to the trim"
LOOP_ALIVE=1


python3 - "$A0_FRAME" "$A0_REGION" "$A_FRAME" "$A_REGION" "$B_FRAME" "$B_REGION" "$C_FRAME" "$C_REGION" \
  "$FELL_KB" "$FELL_FRACTION" "$CLIMB_FRACTION" "$GC_SEEN" "$LEVEL" "${LOOP_ALIVE:-0}" <<'PYEOF' || fail "the trim readings could not be reduced to an answer"
import sys

a0f, a0r, af, ar, bf, br, cf, cr = [int(x) for x in sys.argv[1:9]]
fell_kb, fell_fraction, climb_fraction = float(sys.argv[9]), float(sys.argv[10]), float(sys.argv[11])
gc_seen = int(sys.argv[12])
level = sys.argv[13]
span_before = af - a0f
span_after = cf - bf
if span_before <= 0 or span_after <= 0:
    print("::error::the samples do not span frames (%d to %d before, %d to %d after)"
          % (a0f, af, bf, cf))
    sys.exit(1)
rate_before = (ar - a0r) / float(span_before)
rate_after = (cr - br) / float(span_after)
dropped = ar - br           # the trim's own window, at the same frame count either side
late = br - cr              # the frames after it, while the loop was proved to be presenting
need = max(fell_kb, fell_fraction * ar)
fell = dropped >= need
late_fell = late >= need
loop_alive = int(sys.argv[14])


def moved(v):
    return ("rose %d kB" % -v) if v < 0 else ("fell %d kB" % v)
print("trim: before the trim, frames %d to %d, region space %d kB to %d kB, %.1f kB a frame" % (a0f, af, a0r, ar, rate_before))
print("trim: the trim window moved the region space %s (%d to %d) at frame %d, against the %d kB or %.0f per cent this step needs to call it a drop"
      % (moved(dropped), ar, br, bf, int(need), fell_fraction * 100))
print("trim: after the trim, frames %d to %d, region space %d kB to %d kB, %.1f kB a frame, %s"
      % (bf, cf, br, cr, rate_after,
         "the loop was presenting throughout the tail" if loop_alive else "the loop was NOT proved to be presenting"))
print("trim: the frames after the trim moved the region space %s (%d to %d) over %d frames, against the same %d kB threshold"
      % (moved(late), br, cr, span_after, int(need)))
if not loop_alive:
    print("::error::the third sample was not taken while the loop was presenting, so nothing measured after the trim can be attributed to the trim rather than to the process ending, and this step will not report either")
    sys.exit(1)
if not gc_seen and not fell and not late_fell:
    print("trim: VERDICT no collection was available to test with. Neither MODERATE nor COMPLETE made ART collect in this process: the log carries no collection line and the region space did not come down, it %s across the trim and %s over the %d frames after it. So the growth can only be described as a heap that grows until the system reclaims it, and a free is not the fix, because the pressure that would run one is not available to this app."
          % (moved(dropped), moved(late), span_after))
    print("PASS trim: the heap grows until the system reclaims it, measured from the region space across two trim levels that both failed to collect")
    sys.exit(0)
if not gc_seen and late_fell and not fell:
    if not loop_alive:
        print("::error::the region space %s between frame %d and frame %d with no collection line in the log, and the loop was not proved to be presenting at that sample, so the fall could be the trim collecting or the process ending and this step cannot tell them apart"
              % (moved(late), bf, cf))
        sys.exit(1)
    print("trim: the region space %s between frame %d and frame %d while the loop was still presenting, with no collection line in the log: the trim did take the growth back, late, and the log lost the line rather than the collection"
          % (moved(late), bf, cf))
if not gc_seen and fell:
    print("trim: the heap fell %d kB across the trim with no collection line in the log, so a collection happened and the device did not report it: the drop is the evidence and the log line is missing, not the collection" % dropped)
if gc_seen and not fell:
    print("trim: VERDICT retention. %s collected and the heap still did not fall, so the objects allocated per frame are reachable and a collection cannot take them: this is a real leak, not a heap waiting for a collection." % level)
    print("PASS trim: the growth is retention, measured from the region space before and after a %s trim that is proved to have collected" % level)
    sys.exit(0)
if rate_after >= climb_fraction * rate_before:
    how = ("%s produced a collection" % level) if gc_seen else "no collection line appeared, but the heap fell"
    print("trim: VERDICT collectable garbage produced per frame. %s, and the heap climbed again at %.0f per cent of its earlier rate (%.1f against %.1f kB a frame), so the growth is a cost per frame and not retention: the fix is fewer Java objects a frame, not a free."
          % (how, 100.0 * rate_after / rate_before if rate_before else 0.0, rate_after, rate_before))
    print("PASS trim: the growth is collectable garbage produced per frame, measured from the region space across the trim and the frames after it: %s" % how)
else:
    how = ("%s produced a collection" % level) if gc_seen else "no collection line appeared, but the heap fell"
    print("trim: VERDICT collection policy. %s, and the heap stayed down over the next %d frames (%.1f kB a frame against %.1f before), so the growth was a heap nothing had collected: not a leak."
          % (how, span_after, rate_after, rate_before))
    print("PASS trim: the growth is collection policy, measured from the region space across the trim and the frames after it: %s" % how)
PYEOF

echo "trim: 4 ran, expected 4"
