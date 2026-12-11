#!/bin/bash
# The device attribution: which allocation site the per-frame allocations belong to, from the
# instrument's own allocation totals at two frame counts.
#
# THE FIELD IS total, NOT live. total is the number of allocations made at a site; live is the number
# of blocks that site still held when the process exited. live is a survivor count and it is not
# stable on a device: it depends on which slots of the instrument's probe table a run's addresses
# happen to land in, and an Android app cannot turn ASLR off. Measured on the host: five runs at a
# fixed frame count with ASLR disabled were byte-identical; with ASLR on two of five differed, and the
# difference was only ever in live - 0 sites differing in total, 54 in live. total was exact in every
# pair, including a repeated 200-frame run that differed at 0 of 475 sites.
#
# WHAT total IS NOT: it counts allocations, not leaks. A block allocated and freed inside the same
# frame still counts here. The leak number is the resident-memory slope in masrofy-leak-slope.sh,
# which is measured against a no-draw baseline in the same job. This step answers "which line
# allocates"; that is a different question from "what is left behind", and the two are reported
# separately so neither can be mistaken for the other.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

SHOTS=${SHOTS:-shots}
# The table lives in the app's own directory, which needs root to read. Without it this step could see the
# summary line and not the table, so it asks for root the way the slope step does and says so.
adbt root >/dev/null 2>&1 || true
adbt wait-for-device >/dev/null 2>&1 || true
sleep 2
A200=${SITE_APK_200:-}
A400=${SITE_APK_400:-}
IR=${SITE_IR:-}
# This step runs twice in one job: once on the drawing probe, where the table names where the drawing
# allocates, and once on the no-paint control, where the question is whether the presenting loop allocates
# through the Ruu allocator at all. The second run answers a different question and its zero is an answer,
# not a failed measurement, so the pair is named from the environment rather than hard-coded.
TAG_A=${SITE_TAG_A:-200}
TAG_B=${SITE_TAG_B:-400}
PKG_A=${SITE_PKG_A:-com.moashraf.masrofy.site200}
PKG_B=${SITE_PKG_B:-com.moashraf.masrofy.site400}
FRAMES_A=${SITE_FRAMES_A:-200}
FRAMES_B=${SITE_FRAMES_B:-400}
MODE_A=${SITE_MODE_A:-^mem mode 0 frames 200 }
MODE_B=${SITE_MODE_B:-^mem mode 0 frames 400 }
# A pair whose answer is expected to be zero: the no-paint control's loop. Zero then says the presenting
# loop makes no allocation through the instrumented allocator, which is a finding about where the growth is
# not, and the step reports it instead of reddening on a guard written for the drawing pair.
EXPECT_ZERO=${SITE_EXPECT_ZERO:-0}
mkdir -p "$SHOTS"
# fail writes the annotation on stdout, where the workflow reads annotations, and the same line on stderr,
# where a failure raised inside a command substitution survives: $(f) captures stdout, so a fail that only
# wrote there was lost and the step ended as a bare "Process completed with exit code 1" with no reason in
# the log. The cost is that a failure outside a substitution appears twice; a lost reason costs more.
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
[ -n "$A200" ] || fail "no 200-frame site probe APK was built, so nothing was run on the device"
[ -f "$A200" ] || fail "the 200-frame site probe APK is not at $A200"
[ -n "$A400" ] || fail "no 400-frame site probe APK was built, so there would be no second frame count to subtract"
[ -f "$A400" ] || fail "the 400-frame site probe APK is not at $A400"

# run_site <apk> <tag> <pkg> <frames>: install, start, wait for the last frame line, then let the
# process exit so the instrument's destructor prints the table, and take every line the run printed.
run_site() {
  local apk=$1 tag=$2 pkg=$3 want=$4 mark i
  adbt install -r "$apk" > "$SHOTS/site-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/site-$tag-install.txt"; fail "the $tag APK did not install"; }
  # The buffer is cleared rather than marked. A mark is an offset into a ring buffer, and once the ring is
  # full the line count stops growing and every line after the mark is invisible: a capture that reads as
  # "the instrument printed nothing" while the device printed a table. Clearing removes the offset entirely,
  # so the run's own output is the whole buffer. Each step already saved its own capture, so nothing an
  # earlier step printed is lost by it.
  adbt logcat -c >/dev/null 2>&1 || true
  # The clear is hygiene, not the guard. A first version of this asserted an EMPTY buffer after two clears and
  # reddened both site pairs on run 48760680204 with "still held 101 line(s)": the device writes to logcat
  # continuously, so an empty buffer is not a state this can reach. What has to be true instead is that the table
  # this run is read from is the one ITS process wrote, which the path check below establishes.
  adbt logcat -c >/dev/null 2>&1 || true
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt shell am start -n "$pkg/dev.ruu.app0.MainActivity" > "$SHOTS/site-$tag-start.txt" 2>&1 \
    || { cat "$SHOTS/site-$tag-start.txt"; fail "the $tag probe did not start"; }
  # The wait is for the dump's own terminator, not for "mem done" and then a fixed five seconds. The
  # table is up to a thousand lines and the emulator prints them one logcat call at a time: on run
  # 48724112745 the 400-frame capture was taken while the dump was still printing, and its table stopped
  # at site 637 with 415 of the 488 sites the 200-frame run had - a prefix of it, which is the signature
  # of a snapshot taken mid-dump and not of a site lost. SITEINSTR is printed after the last site line,
  # so waiting for the one that carries lost= is waiting for the table to be complete.
  # Bounded by the clock, not by a count of polls: a device that stops answering makes every poll expensive,
  # and a loop that counts iterations then runs for hours instead of the four minutes it declares.
  # The wait is for THIS run's own table path and terminator, not for any SITEINSTR line: on run 48755360208 a
  # line left in the buffer from the previous run satisfied the wait and the table was read from the wrong
  # directory. The package name in the path is what makes the line this run's.
  deadline=$(( $(date +%s) + 240 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    adbt logcat -d 2>/dev/null | grep -qE "SITEINSTR table rows=[0-9]+ path=.*/$pkg/" && break
    sleep 1
  done
  sleep 2
  # The capture is saved before anything is decided about it. A step that discards its own logcat when it
  # fails guarantees that the next investigation starts from nothing: on run 48727809542 this step went red
  # and kept no evidence at all, so whether the app ran, crashed, or printed a partial table was unknowable.
  adbt logcat -d 2>/dev/null | tr -d '\r' > "$SHOTS/site-$tag-log.txt"
  # The table itself comes from a file, not from the log. On run 48735432439 the dump wrote 328 lines inside
  # 2 ms and the rest never landed, so the instrument now writes the table into the app's own directory and
  # prints one line naming it. That line is read here and the file is pulled with root; the log is the
  # fallback for a build that predates the file.
  # The last matching line, and it has to name this run's own package directory. On run 48755360208 the loop400
  # run found a table path belonging to loop200 - a line left in the buffer from the run before it, because the
  # clear before the run did not take - and read 0 lines from a directory its own process could not have written.
  # A path is evidence about a run only if it is inside that run's own data directory.
  tpath=$(grep -oE 'SITEINSTR table rows=[0-9]+ path=[^ ]+' "$SHOTS/site-$tag-log.txt" | sed -E 's/.* path=//' | tail -1)
  if [ -n "$tpath" ]; then
    case "$tpath" in
      */"$pkg"/*) ;;
      *) echo "site-attr: the $tag run's table path '$tpath' is not inside $pkg's own directory, so that line came from another run and this one printed none"
         fail "the $tag run's site table path '$tpath' does not belong to $pkg, so the table it names is another run's and cannot be subtracted from this one" ;;
    esac
  fi
  if [ -n "$tpath" ]; then
    adbt shell cat "$tpath" 2>/dev/null | tr -d '\r' > "$SHOTS/site-$tag-table.txt"
    echo "site-attr: $tag table read from $tpath, $(wc -l < "$SHOTS/site-$tag-table.txt") lines"
  else
    : > "$SHOTS/site-$tag-table.txt"
    echo "site-attr: $tag printed no table-path line, so the rows come from the log capture"
  fi
  if [ -s "$SHOTS/site-$tag-table.txt" ]; then
    grep -oE 'SITELIVE [0-9]+ total=[0-9]+ live=[0-9]+' "$SHOTS/site-$tag-table.txt" | sort -u > "$SHOTS/site-$tag-sites.txt" || true
  else
    grep -oE 'SITELIVE [0-9]+ total=[0-9]+ live=[0-9]+' "$SHOTS/site-$tag-log.txt" | sort -u > "$SHOTS/site-$tag-sites.txt" || true
  fi
  if ! grep -qE "SITEINSTR table rows=[0-9]+ path=.*/$pkg/" "$SHOTS/site-$tag-log.txt"; then
    echo "site-attr: the $tag run printed no SITEINSTR lost= line in 240 s. The device log it did leave, last 30 lines:"
    tail -30 "$SHOTS/site-$tag-log.txt"
    echo "site-attr: the process after the wait was '$(adbt shell pidof "$pkg" 2>/dev/null | tr -d '\r' | tr '\n' ' ')' and the log carried $(wc -l < "$SHOTS/site-$tag-log.txt") lines"
    fail "the $tag run printed no SITEINSTR lost= line within 240 s, so its site table was never finished printing and a snapshot of it would be a prefix, not a table"
  fi
  # THE RELIABILITY LINE, PRINTED AND CHECKED. The instrument prints lost=/cap=/used=/grows= with the
  # table, and until now this step required the line to exist and never looked at it: every run since the
  # growth fix carried lost=0 grows=4 in its artifact and no step log showed it, so "is the live column
  # trustworthy on a device" could not be answered from the log of the run that answered it. lost counts
  # inserts the table could not record, so a non-zero lost makes every live figure a lower bound of
  # unknown size, and the column is refused rather than printed with a caveat.
  # The reliability line's fields GROW: free_sites was added beside drop_missed, and a regex that names
  # the fields in order stopped matching the line it was written to read. Run 48833046374 refused with
  # "the 200 run printed no SITEINSTR lost= line" for a line that was printed - the instrument emits it
  # to the table file AND to the log, which is what this reads - and the only thing wrong was that the
  # pattern expected tab_bytes= to be followed by drop_missed=. A reader of a line with fields appended
  # has to accept fields it does not know: match the two that must be there, then any number of
  # name=number pairs.
  rel=$(grep -oE 'SITEINSTR lost=[0-9]+( [a-z_]+=[0-9]+)+( UNRELIABLE[^\n]*)?' "$SHOTS/site-$tag-log.txt" | tail -1)
  echo "site-attr: $tag instrument reliability: ${rel:-no SITEINSTR lost= line}"
  [ -n "$rel" ] || fail "the $tag run printed no SITEINSTR reliability line, so the table it left cannot be trusted"
  lost=$(printf '%s' "$rel" | sed -E 's/.*lost=([0-9]+).*/\1/')
  grows=$(printf '%s' "$rel" | sed -E 's/.*grows=([0-9]+).*/\1/')
  if [ "$lost" != "0" ]; then
    fail "the $tag instrument lost $lost inserts (its table could not record them), so every live figure in this run is a lower bound of unknown size and the live column is refused; the table itself is kept as shots/site-$tag-table.txt"
  fi
  echo "site-attr: $tag lost=0 and the table grew $grows time(s), so the live column is a count rather than a lower bound on this run"
  sed -E 's/.*(mem (mode|done) .*)$/\1/' "$SHOTS/site-$tag-log.txt" | grep -E '^mem (mode|done) ' > "$SHOTS/site-$tag.txt" || true
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt uninstall "$pkg" > "$SHOTS/site-$tag-uninstall.txt" 2>&1 || true
  echo "site-attr: $tag run printed $(wc -l < "$SHOTS/site-$tag-sites.txt") site lines"
}

echo "site-attr: field total (allocations made at the site), not live (blocks still held at exit): total was exact across repeated runs and across ASLR on and off, live differed at 54 sites between them, and an Android app cannot disable ASLR"
echo "site-attr: total counts allocations, not leaks; the resident-memory slope step is the leak number and this is not it"
run_site "$A200" "$TAG_A" "$PKG_A" "$FRAMES_A"
run_site "$A400" "$TAG_B" "$PKG_B" "$FRAMES_B"
grep -q "$MODE_A" "$SHOTS/site-$TAG_A.txt" || fail "the first run's mode line does not say $FRAMES_A frames, so the two runs cannot be subtracted"
grep -q "$MODE_B" "$SHOTS/site-$TAG_B.txt" || fail "the second run's mode line does not say $FRAMES_B frames, so the two runs cannot be subtracted"
for tag in "$TAG_A" "$TAG_B"; do
  grep -q 'SITEINSTR installed' "$SHOTS/site-$tag-log.txt" \
    || fail "the $tag run printed no SITEINSTR line, so the instrument was not installed in that build or never reached the log: that is a defect in the probe, not an absent table"
done
[ -s "$SHOTS/site-$TAG_A-sites.txt" ] || fail "the 200-frame run printed no site table: the instrument said it was installed and then reported nothing, so the dump was not called"
[ -s "$SHOTS/site-$TAG_B-sites.txt" ] || fail "the 400-frame run printed no site table, so there is no second frame count to subtract"
for tag in "$TAG_A" "$TAG_B"; do
  grep -q 'SITEINSTR lost=0 ' "$SHOTS/site-$tag-log.txt" \
    || fail "the $tag run's SITEINSTR line does not say lost=0, so the instrument itself is reporting that its survivor table lost inserts: the live column under-counts and this table cannot be used as it stands"
done
for tag in "$TAG_A" "$TAG_B"; do
  dup=$(awk '{print $2}' "$SHOTS/site-$tag-sites.txt" | sort | uniq -d | head -1)
  [ -z "$dup" ] || fail "site $dup appears more than once in the $tag run's table, so that table is not one dump"
done

# The two tables are compared as a UNION, with a site the 200-frame run never touched counted as zero
# allocations at 200 frames. The instrument lists a site once it has allocated at least once, so a longer
# run reaches code paths a shorter one never enters and its table is a superset: 296 sites at 200 frames
# and 404 at 400 on the run of 2026-12-11, with all 296 present in both and every shared total monotone.
# Set equality is therefore the wrong test, and it failed a healthy instrument on that run (0 sites only
# at 200 frames, 108 only at 400, which is 404 - 296). What a counter cannot do is lose a site or go
# backwards, and those are the two things this checks.
python3 - "$SHOTS/site-$TAG_A-sites.txt" "$SHOTS/site-$TAG_B-sites.txt" "$((FRAMES_B - FRAMES_A))" "$FRAMES_A" "$FRAMES_B" > /tmp/site-growth.txt <<'PYEOF' || fail "the two site tables could not be compared"
import sys

def read(path):
    out = {}
    for line in open(path, errors="replace"):
        f = line.split()
        if len(f) < 3 or f[0] != "SITELIVE":
            continue
        try:
            site = int(f[1])
            total = int(f[2].split("=")[1])
        except (ValueError, IndexError):
            sys.exit("::error::the line %r is not a site reading" % line[:80])
        if site in out:
            sys.exit("::error::site %d appears twice in %s, so that table is not one dump" % (site, path))
        out[site] = total
    if not out:
        sys.exit("::error::%s carries no site readings" % path)
    return out

a = read(sys.argv[1])
b = read(sys.argv[2])
lost = sorted(set(a) - set(b))
if lost:
    sys.exit("::error::site %d allocated at 200 frames and is absent at 400, which a monotone counter "
             "cannot do: %d such sites" % (lost[0], len(lost)))
back = sorted(i for i in a if b[i] < a[i])
if back:
    sys.exit("::error::site %d allocated %d times at 200 frames and %d at 400, which a monotone counter "
             "cannot do" % (back[0], a[back[0]], b[back[0]]))
late = sorted(set(b) - set(a))
for site in sorted(set(a) | set(b)):
    print("%d %.3f" % (site, (b.get(site, 0) - a.get(site, 0)) / float(sys.argv[3])))
sys.stderr.write("site-attr: %d sites at %s frames, %d at %s, %d of them first allocated between the two; "
                 "the 200-frame table is a subset of the 400-frame one and no total went backwards\n"
                 % (len(a), sys.argv[4], len(b), sys.argv[5], len(late)))
if late:
    late_total = sum(b[i] for i in late)
    sys.stderr.write("site-attr: those %d late sites account for %d of the %d allocations the two runs "
                     "differ by\n" % (len(late), late_total, sum(b.values()) - sum(a.values())))
PYEOF
sort -k2,2gr /tmp/site-growth.txt > /tmp/site-growth-sorted.txt && mv /tmp/site-growth-sorted.txt /tmp/site-growth.txt
total=$(awk '{s += $2} END { printf "%.3f", s }' /tmp/site-growth.txt)
sites=$(wc -l < /tmp/site-growth.txt | tr -d ' ')
echo "site-attr: $sites sites, $total allocations a frame between frame $FRAMES_A and frame $FRAMES_B"
top=$(head -12 /tmp/site-growth.txt)
ids=$(echo "$top" | awk '{print $1}' | tr '\n' ' ')
names=""
if [ -n "$IR" ] && [ -f "$IR" ]; then
  names=$(node tools/site-ids.mjs "$IR" $ids 2>&1) || { echo "$names"; fail "the IR the build kept does not name the sites the device reported, so an id cannot be turned into a function"; }
  # The ids are numbered in the order the IR is walked. An IR from a different build could number them
  # differently and name the wrong function, so the two site counts have to agree before any name is
  # printed: the IR says how many sites it has, the device says the highest id it saw.
  ir_sites=$(echo "$names" | sed -nE 's/^sites ([0-9]+) .*/\1/p' | head -1)
  dev_max=$(cat "$SHOTS/site-$TAG_A-sites.txt" "$SHOTS/site-$TAG_B-sites.txt" | awk '{print $2}' | sort -n | tail -1)
  [ -n "$ir_sites" ] || fail "the IR did not report a site count, so the ids cannot be checked against it"
  [ "$dev_max" -lt "$ir_sites" ] \
    || fail "the device reported site $dev_max and the IR has only $ir_sites, so this IR is not the program that ran and no id can be named from it"
  echo "$names" | grep -v '^sites ' | while IFS=$'\t' read -r id fn alloc; do
    g=$(awk -v i="${id#site }" '$1 == i {print $2}' /tmp/site-growth.txt)
    echo "site-attr: ${id#site } $fn $alloc $g allocations a frame"
  done
else
  echo "site-attr: the build kept no IR for this program, so the ids below are not named"
  echo "$top" | while read -r id g; do echo "site-attr: site $id $g allocations a frame"; done
fi
toptotal=$(echo "$top" | awk '{s += $2} END { printf "%.3f", s }')
rest=$(awk -v t="$total" -v h="$toptotal" 'BEGIN { printf "%.3f", t - h }')
echo "site-attr: the 12 largest sites account for $toptotal allocations a frame, the other $((sites - 12)) for $rest"
if [ "$EXPECT_ZERO" = "1" ]; then
  # Both answers are findings for this pair: a positive total names what the loop allocates, and a zero says
  # the growth is not in the Ruu allocator at all. Neither is a failed measurement, because the two frame
  # counts are proved above by each run's own mode line.
  PASS_LINE="PASS site-attr: $sites sites at total between frame $FRAMES_A and frame $FRAMES_B on the device, $total allocations a frame in the loop that presents without drawing"
else
  PASS_LINE="PASS site-attr: $sites sites attributed from total at $FRAMES_A and $FRAMES_B frames on the device, $total allocations a frame"
  [ "$(awk -v t="$total" 'BEGIN { print (t > 0) ? 1 : 0 }')" = "1" ] \
    || fail "the site table sums to $total allocations a frame, which is not a positive growth, so the two frame counts did not measure a running loop"
fi
echo "$PASS_LINE"
echo "site-attr: 2 ran, expected 2"
