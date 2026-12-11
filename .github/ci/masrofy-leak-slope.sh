#!/bin/bash
# The emulator slope: bytes of resident memory the app's frame loop adds per frame, on the device,
# against a baseline that is measured in the same job and an allowance declared before anything runs.
#
# WHY THERE ARE TWO RUNS. The first version of this step measured one run and compared it against a
# ceiling derived from the host figure (219 bytes a frame times 4.7). Run 48662112728 falsified that
# premise: the device read 11,560 bytes a frame, fifty times the host, and the host shim and the
# Android env are not the same code. A ceiling derived from the host cannot bound a device number.
#
# So the step now runs the probe twice: once drawing every frame, once with the app::frame call
# removed and nothing else changed - same canvas, same 600 iterations, same lines. The no-draw run is
# the baseline for this emulator, this canvas and this heap. What the renderer costs is the
# difference between the two, and that difference is what the allowance bounds:
#
#   * if the no-draw run climbs as fast as the drawing run, the pages are the wrapper, the heap or
#     the canvas, and the renderer is innocent - the step says so and refuses to attribute;
#   * if the no-draw run is flat, the growth is in the draw path and the allowance is a bound on it.
#
# THE ALLOWANCE IS DECLARED HERE, BEFORE THE MEASUREMENT: 1,024 bytes a frame of growth that the draw
# path may add over the no-draw baseline. It is not a ceiling on the absolute device figure, because
# that figure is not the renderer's. 1,024 is 4.7x the 219 bytes a frame the host measures for the
# whole frame at 5030a67, and 5.8x below the 5,899 bytes a frame the leak this replaced measured at
# fdea9741, so a return to that leak still fails here even with the baseline subtracted.
# THE SPLIT IS DECLARED BEFORE IT RUNS. A resident total cannot say whether the pages are the app's own
# allocations or a buffer the graphics driver holds for it, and on the device that decides what the fix
# even is. So the probe is sampled beside it - never inside it - at the same moment as its own resident
# figure, and the growth is split into the mappings it sits in: [heap] and the allocator's own regions are
# memory the program asked for; java (the ART heap: [anon:dalvik..., [anon:art...) is memory allocated on
# the Java side of the wrapper; named driver mappings (kgsl, mali, gralloc, dma, ion) are the surface
# path; everything else is reported with its own name and a remainder. A category is decided by the
# mapping name on token boundaries, never by a substring: the first version matched "ion" inside
# "regION space" and reported 93 per cent of a run's growth in the graphics driver when no driver
# mapping had grown. The classifier carries a fixture in pss-split.py, run below before any number is
# printed. The reading rule, fixed here before any number exists: growth in [heap] or the allocator's
# regions is in the C heap and a fix is in the language's reach; growth in java is Java objects and a fix
# is fewer of them per frame; growth in driver mappings is the surface path and is not; growth in plain
# anonymous memory cannot be told apart on an emulator whose GPU is software, because SwiftShader's
# buffers are anonymous pages of the app process itself - and the split says exactly that instead of
# guessing which one it is.
ALLOWANCE_ABOVE_CONTROL=1024
# The window is frame 200 to frame 600 in each run: the first 200 frames are the warm-up (atlas,
# glyph masks, shadow caches) and are not in the number. /proc/self/statm counts 4 KB pages, so one
# page of noise over 400 frames is 10 bytes a frame.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

SHOTS=${SHOTS:-shots}
SLOPE_APK=${SLOPE_APK:-}
NOPAINT_APK=${NOPAINT_APK:-}
mkdir -p "$SHOTS"
# fail writes the annotation on stdout, where the workflow reads annotations, and the same line on stderr,
# where a failure raised inside a command substitution survives: $(f) captures stdout, so a fail that only
# wrote there was lost and the step ended as a bare "Process completed with exit code 1" with no reason in
# the log. The cost is that a failure outside a substitution appears twice; a lost reason costs more.
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
# The classifier that names every mapping below proves itself first. A share of the wrong thing reads
# exactly like a share of the right thing, so the fixture runs before the device does: if a mapping name
# classifies against its declaration, this prints a PASS line, and if any token ever matches something it
# should not - "ion" inside "region space" was the first - this step is red before it can print a number.
python3 .github/ci/pss-split.py --selftest || fail "the mapping classifier's own fixture failed, so every share this step prints would be a share of the wrong thing"
[ -n "$SLOPE_APK" ] || fail "no drawing-run APK was built, so nothing was run on the device"
[ -f "$SLOPE_APK" ] || fail "the drawing-run APK is not at $SLOPE_APK"
[ -n "$NOPAINT_APK" ] || fail "no nopaint control APK was built, so the baseline this step subtracts would be missing"
[ -f "$NOPAINT_APK" ] || fail "the nopaint control APK is not at $NOPAINT_APK"

PKG_DRAW=com.moashraf.masrofy.memprobe
PKG_CTL=com.moashraf.masrofy.nopaint
PKG_S1=com.moashraf.masrofy.memprobes1
PKG_S2=com.moashraf.masrofy.memprobes2
SPLIT_FAIL=0
# The third canvas point. Two points fit a line by construction and cannot fail to, so they can only
# say "between the two shapes". A third scale is what decides whether growth = a + b times area is even
# the right form: the line through scale 1 and scale 3 predicts what scale 2 must read, and this
# fraction is how far off that prediction may be before the form is called wrong. Declared here,
# before any number, and it is a check on the model rather than on the app.
CANVAS_LINE_RESIDUAL=0.15

# Which instrument the split uses. Per-mapping Rss is the precise one and needs root, because an app's
# smaps is not readable by the shell user; dumpsys meminfo's own categories are the fallback, and they are
# PSS rather than the resident pages the slope reports, so the two bases are never mixed in one figure.
SPLIT_INSTRUMENT=pss
if adbt root >/dev/null 2>&1; then
  adbt wait-for-device >/dev/null 2>&1 || true
  sleep 2
  SPLIT_INSTRUMENT=smaps
fi
echo "leak-slope: the memory split will read $SPLIT_INSTRUMENT"

# The page size is read from the device, not assumed. /proc/self/statm counts pages, this project also runs
# on the ps16k image (16 KB pages, the class the owner's phone belongs to), and a hard-coded 4,096 would
# report every slope there four times too high - a number that answers confidently and wrongly, which is
# worse than a step that fails. The value is checked against the page sizes Android ships, so a device that
# reports something else fails here instead of being scaled by a guess.
PAGE_BYTES=$(adbt shell getconf PAGESIZE 2>/dev/null | tr -d '\r\n ')
case "$PAGE_BYTES" in
  4096|16384|65536) ;;
  *) fail "the device's page size read '$PAGE_BYTES' from getconf PAGESIZE, and every slope here is in bytes a frame: a page size that is not 4096, 16384 or 65536 cannot be scaled from" ;;
esac
export PAGE_BYTES
echo "leak-slope: the device reports $PAGE_BYTES byte pages, so one statm page is $PAGE_BYTES bytes and the slope uses that, not a hard-coded 4096"

# sample_loop <pkg> <out>: beside the probe, every second, the probe's own resident figure and the
# mappings that figure is made of. It records the whole statm line and the device's own clock, and a sample
# is placed in the probe's frame window by that clock: placing it by the resident figure was the defect that
# turned a flat control into a 19.5 kB a frame slope, because on a flat resident every sample clamps to an
# end of the probe's table. A read that comes back with a mapping
# header and no Rss line, or with no Rss lines at all, is skipped and said so: a half-read table is not a
# smaller measurement, it is not a measurement.
sample_loop() {
  local pkg=$1 out=$2 pid st tmp n=0 h r
  tmp=$(mktemp)
  while :; do
    pid=$(adbt shell pidof "$pkg" 2>/dev/null | tr -d '\r' | awk '{print $1}')
    if [ -z "$pid" ]; then
      pid=$(adbt shell ps -A 2>/dev/null | tr -d '\r' | awk -v p="$pkg" '$NF==p {print $2; exit}')
    fi
    if [ -z "$pid" ]; then sleep 1; continue; fi
    st=$(adbt shell cat "/proc/$pid/statm" 2>/dev/null | tr -d '\r')
    if [ -z "$st" ]; then sleep 1; continue; fi
    n=$((n + 1))
    # The device's own clock, so a sample can be placed in the probe's frame window by time instead of by its
    # resident figure: pairing by resident pages cannot work when the probe's own resident is flat, which is
    # exactly the no-draw control's case, because every sample then maps to the ends of the table. It is read
    # BEFORE the dump, not after it. Read after, the clock is the moment the dump ended, and a dump takes
    # seconds on this emulator while the app keeps drawing: a sample started just before the probe printed
    # its last frame was then stamped a fraction of a second after it, so its clock fell outside the probe's
    # own stamped range and its frame could only have been placed by a clamp. The bracket below - statm
    # either side of the dump - is what covers the time the dump takes; the clock is what places the sample.
    up=$(adbt shell cat /proc/uptime 2>/dev/null | tr -d '\r' | awk '{print $1}')
    up_ms=$(printf '%s' "$up" | awk '{ if ($1 ~ /^[0-9]+(\.[0-9]+)?$/) printf "%d", $1 * 1000; else printf "" }')
    if [ -z "$up_ms" ]; then
      echo "leak-slope: a split sample was skipped, the device clock could not be read (/proc/uptime gave '$up')"
      sleep 1; continue
    fi
    if [ "$SPLIT_INSTRUMENT" = smaps ]; then
      adbt shell "cat /proc/$pid/smaps 2>/dev/null | grep -E '^[0-9a-f]+-[0-9a-f]+ |^Rss:'" 2>/dev/null \
        | tr -d '\r' | sed 's/^/M /' > "$tmp"
      h=$(grep -c '^M [0-9a-f]' "$tmp" || true)
      r=$(grep -c '^M Rss:' "$tmp" || true)
      if [ "$h" != "$r" ] || [ "$r" -eq 0 ]; then
        adbt shell "cat /proc/$pid/smaps 2>/dev/null | grep -E '^[0-9a-f]+-[0-9a-f]+ |^Rss:'" 2>/dev/null \
          | tr -d '\r' | sed 's/^/M /' > "$tmp"
        h=$(grep -c '^M [0-9a-f]' "$tmp" || true)
        r=$(grep -c '^M Rss:' "$tmp" || true)
      fi
      if [ "$h" = "$r" ] && [ "$r" -gt 0 ]; then
        # The statm reading above was taken before the smaps dump started, and the dump takes seconds on
        # this emulator while the app keeps drawing. Reading statm again at the end brackets the dump, so
        # the split can tell "the process grew between the two reads" from "the two reads disagree",
        # which are different failures: the first is a sample that has to be read as a bracket, the
        # second is an instrument that is wrong. Without the second reading the check called an 11 MB
        # canvas allocation landing mid-dump "one of the two reads is wrong".
        st2=$(adbt shell cat "/proc/$pid/statm" 2>/dev/null | tr -d '\r')
        case "$st2" in
          ''|*[!0-9\ ]*) echo "leak-slope: a split sample was skipped, its statm could not be read again after the dump"; sleep 1; continue ;;
        esac
        { echo "sample $n at $up_ms statm $st after $st2"; cat "$tmp"; } >> "$out"
      else
        echo "leak-slope: a split sample was skipped, $h mapping headers against $r Rss lines"
      fi
    else
      { echo "sample $n statm $st"
        adbt shell dumpsys meminfo -d "$pkg" 2>/dev/null | tr -d '\r' \
          | grep -E '^[[:space:]]+[A-Za-z][A-Za-z ]*: *[0-9]+' \
          | sed -E 's/^[[:space:]]+//; s/[[:space:]]+/ /g' | sed 's/^/P /'
      } >> "$out"
    fi
  done
  rm -f "$tmp"
}

# split_of <tag>: print the split for one run, and remember a run whose split could not be computed so
# the step goes red after its verdict rather than instead of it.
split_of() {
  python3 .github/ci/pss-split.py "$SHOTS/slope-$1-samples.txt" "$SHOTS/slope-$1.txt" "$1" "$SPLIT_INSTRUMENT" \
    || { echo "::error::the memory split for the $1 run could not be computed from its samples"; SPLIT_FAIL=1; }
}

# run_one <apk> <tag> <pkg> <sample yes|no>: install, start, wait for frame 600, capture every mem line,
# uninstall. <sample> is yes only for the runs whose split is reported: sampling every repeat would put
# nine extra adb readers on the emulator to answer a question one pair of runs answers.
run_one() {
  local apk=$1 tag=$2 pkg=$3 sample=${4:-no} mark i sampler=0
  adbt install -r "$apk" > "$SHOTS/slope-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/slope-$tag-install.txt"; fail "the $tag APK did not install"; }
  mark=$(adbt logcat -d 2>/dev/null | wc -l | tr -d ' \r')
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt shell am start -n "$pkg/dev.ruu.app0.MainActivity" > "$SHOTS/slope-$tag-start.txt" 2>&1 \
    || { cat "$SHOTS/slope-$tag-start.txt"; fail "the $tag probe did not start"; }
  : > "$SHOTS/slope-$tag-samples.txt"
  if [ "$sample" = yes ]; then
    sample_loop "$pkg" "$SHOTS/slope-$tag-samples.txt" &
    sampler=$!
  fi
  # Bounded by the clock: a device that stops answering makes every poll expensive, and a loop that counts
  # iterations then runs for hours instead of the four minutes it declares.
  deadline=$(( $(date +%s) + 240 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q 'mem frame 600 ' && break
    sleep 1
  done
  if [ "$sampler" -gt 0 ]; then
    kill "$sampler" 2>/dev/null || true
    wait "$sampler" 2>/dev/null || true
  fi
  adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' \
    | sed -E 's/.*(mem (mode|start|canvas|frame|done|did) )/\1/' | grep -E '^mem (mode|start|canvas|frame|done|did) ' > "$SHOTS/slope-$tag.txt" || true
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt uninstall "$pkg" > "$SHOTS/slope-$tag-uninstall.txt" 2>&1 || true
  cat "$SHOTS/slope-$tag.txt"
}

# Every frame line the probe prints has to be here. A capture that keeps only the two lines the slope
# needs cannot tell a run that stopped at 300 from one that ran to 600, and that is the defect class
# this tree keeps finding: a proxy that reads like a measurement.
require_lines() { # tag
  local tag=$1 f
  for f in 100 200 300 400 500 600; do
    grep -q "^mem frame $f " "$SHOTS/slope-$tag.txt" \
      || fail "the $tag run has no line for frame $f, so it did not reach it"
  done
  grep -q '^mem mode ' "$SHOTS/slope-$tag.txt" \
    || fail "the $tag run printed no mode line, so the capture cannot say whether it drew"
  # Every probe prints what it actually did: mode, screen, scale, iterations, frames presented, wall clock.
  # A reader can check that the thing measured is the thing named without opening the probe, and a run that
  # presented nothing is refused here rather than reported as a slope.
  grep -q '^mem did ' "$SHOTS/slope-$tag.txt" \
    || fail "the $tag run printed no 'mem did' line, so nothing in this capture says what the run actually did"
  local did; did=$(grep '^mem did ' "$SHOTS/slope-$tag.txt" | tail -1)
  # To stderr: this is the log, and run_scale's stdout is the channel the values come back on. On run 48755360208
  # this one line was the last thing on stdout and collect() reddened on it, which is the guard working - it caught
  # the emitter I had left behind when I moved the values into a file.
  echo "leak-slope: $tag $did" >&2
  local presented; presented=$(printf '%s' "$did" | sed -nE 's/.* presented ([0-9]+).*/\1/p')
  [ -n "$presented" ] || fail "the $tag run's did line carries no presented count, so a frame that never reached the display cannot be told from one that did"
  [ "$presented" -ge 600 ] \
    || fail "the $tag run presented $presented frames of the 600 it ran, so most of its iterations never reached the display and its slope is not a slope of frames"
}

resident() { # tag frame
  grep "^mem frame $2 " "$SHOTS/slope-$1.txt" | sed -E 's/^mem frame [0-9]+ rss //; s/ shadow .*$//' | awk '{print $2}' | head -1
}

# slope_of <tag> <varprefix>: sets <varprefix>_SLOPE in bytes a frame, and refuses on a field that is
# not a number, so a parser that returns garbage fails instead of reporting zero.
slope_of() {
  local tag=$1 pre=$2 r200 r600
  r200=$(resident "$tag" 200); r600=$(resident "$tag" 600)
  [ -n "$r200" ] && [ -n "$r600" ] || fail "the $tag run's resident pages could not be read off frames 200 and 600 (200='$r200' 600='$r600')"
  case "$r200$r600" in *[!0-9]*) fail "the $tag run's resident figure is not a number (200='$r200' 600='$r600'), so no slope can be computed";; esac
  eval "${pre}_R200=$r200"
  eval "${pre}_R600=$r600"
  eval "${pre}_SLOPE=$(( (r600 - r200) * PAGE_BYTES / 400 ))"
}

REPEATS=${SLOPE_REPEATS:-3}
echo "leak-slope: declared allowance $ALLOWANCE_ABOVE_CONTROL bytes a frame of draw-path growth over a measured no-draw baseline, window frame 200 to frame 600 in each run"
echo "leak-slope: $REPEATS repeats at each canvas scale: scale 1 read 4,884 bytes a frame in one job and 6,184 in the next on the same source, and a spread that size is larger than the difference the cut exists to resolve, so one pair at one scale is not a shape"

# median <values...>
median() { tr ' ' '\n' | grep -v '^$' | sort -n | awk '{a[NR]=$1} END { if (NR == 0) { print "" } else { print a[int((NR + 1) / 2)] } }'; }
spread() { tr ' ' '\n' | grep -v '^$' | sort -n | awk 'NR==1{min=$1} {max=$1} END{print min"-"max}'; }

# run_scale <apk> <tagprefix> <pkg> <scale|-> : REPEATS runs of one canvas, printing every value.
run_scale() {
  local apk=$1 pre=$2 pkg=$3 want=$4 i=1 v vals=""
  while [ "$i" -le "$REPEATS" ]; do
    # run_one prints the capture it took, which is useful in the log and fatal in a command
    # substitution: the first version of this loop collected the mode line as if it were a slope and
    # the step reported a median of 7 bytes a frame as a PASS. The capture goes to stderr here, and
    # the values are checked to be whole numbers before anything is computed from them.
    if [ "$i" = 1 ]; then
      run_one "$apk" "$pre$i" "$pkg" yes >&2
    else
      run_one "$apk" "$pre$i" "$pkg" no >&2
    fi
    require_lines "$pre$i"
    # split_of runs the memory split for this run and prints its report. That report belongs in the log,
    # not in the value this function returns: without the redirect D3 came back holding the split's own
    # words, the median picked "kB" out of them, the medians line printed "scale 3 kB", and the next
    # arithmetic died with "kB: unbound variable" - a step red on every run for a reason that had nothing
    # to do with memory.
    if [ "$i" = 1 ]; then split_of "$pre$i" >&2; fi
    if [ "$want" != "-" ]; then
      grep -q "^mem mode 0 frames 600 scale $want\$" "$SHOTS/slope-$pre$i.txt" \
        || fail "the $pre repeat $i mode line does not say scale $want, so that run did not draw the canvas it was built for"
    fi
    slope_of "$pre$i" "V$pre$i"
    eval "v=\$V${pre}${i}_SLOPE"
    case "$v" in
      ''|*[!0-9-]*) fail "the $pre repeat $i produced '$v', which is not a slope in bytes a frame, so the repeats cannot be summarised" ;;
    esac
    vals="$vals $v"
    i=$((i + 1))
  done
  # The values do NOT travel on stdout. They did, and require_lines' own "leak-slope: d31 mem did ..." line
  # travelled with them: on run 48747040436 D3 came back holding three capture lines and three slopes, the
  # median of that text was the word "presented", and the next arithmetic died with "presented: unbound
  # variable". The fix before that one moved the split's report to stderr and left this emitter alone, which
  # is why it came back. So the values go to a file and the callers assert that stdout is empty.
  assert_slopes "$pre" "$vals"
  printf '%s' "$vals" > "$SHOTS/slope-values-$pre.txt"
}

# assert_slopes <tag> <values>: exactly REPEATS whole numbers, or a red step. A list with a word in it is
# not a smaller answer, it is a parser that returned garbage.
assert_slopes() { # tag values
  local tag=$1 vals=$2 n
  n=$(printf '%s' "$vals" | tr ' ' '\n' | grep -c '[^[:space:]]' || true)
  [ "$n" = "$REPEATS" ] \
    || fail "the $tag repeats produced $n value(s) ('$vals'), not the $REPEATS this step ran, so there is no median to take"
  if printf '%s' "$vals" | tr -d ' ' | grep -q '[^0-9-]'; then
    fail "the $tag repeats produced '$vals', which is not a list of whole numbers, so no median is computed from it"
  fi
}

# collect <apk> <prefix> <pkg> <scale>: run the repeats and hand the values back through a file, refusing a
# stdout that is not empty. Any echo added inside run_scale later lands here as a red step rather than as a
# median of the word "presented".
collect() { # apk prefix pkg scale
  local pre=$2 leaked rc=0
  # A fail inside the substitution writes its ::error:: line to that substitution's stdout, which is the
  # string being captured: the step then exits with no message at all, which is what run 48747040436 showed
  # as a bare "Process completed with exit code 1". So the captured text is re-emitted on stderr before the
  # step ends, and the annotation survives the capture.
  leaked=$(run_scale "$1" "$2" "$3" "$4") || rc=$?
  if [ "$rc" != 0 ]; then printf '%s\n' "$leaked" >&2; exit 1; fi
  [ -z "$leaked" ] \
    || fail "the $pre repeats printed '$leaked' on stdout, which is the channel a value would have come back on; the values are in $SHOTS/slope-values-$pre.txt"
  cat "$SHOTS/slope-values-$pre.txt"
}

echo "leak-slope: nopaint control $NOPAINT_APK, the same 600 iterations with the frame request kept and the drawing removed"
run_one "$NOPAINT_APK" ctl "$PKG_CTL" yes
require_lines ctl
split_of ctl
grep -q '^mem mode nopaint frames 600$' "$SHOTS/slope-ctl.txt" \
  || fail "the control run's mode line does not read nopaint, so the run that was supposed to present without drawing is not that program"
# The control has to have run frames. The control it replaces (nodraw) ran its 600 iterations inside one
# millisecond, and its zero was the growth of a program that finished before the sampler could read it. A
# control whose whole capture is one device clock is not a baseline, so that is a red step here.
ctl_stamps=$(grep -oE ' bt [0-9]+' "$SHOTS/slope-ctl.txt" | awk '{print $2}' | sort -u | wc -l | tr -d ' ')
[ "$ctl_stamps" -ge 2 ] \
  || fail "the control's 600 iterations all carry one device clock ($ctl_stamps distinct stamps), so it finished before a sample could be placed and its zero is not a baseline"
ctl_did=$(grep '^mem did ' "$SHOTS/slope-ctl.txt" | tail -1)
ctl_zero=$(printf '%s' "$ctl_did" | sed -nE 's/.* zero_uploads ([0-9]+).*/\1/p')
[ -n "$ctl_zero" ] \
  || fail "the control's did line does not say how many of its uploads were of a zero-sized surface, so a control that uploaded nothing cannot be told from one that uploaded the frame"
[ "$ctl_zero" = "0" ] \
  || fail "the control uploaded a 0x0 surface on $ctl_zero of its 600 frames: it read the surface before the window existed, so it is a loop with no upload and its growth is not the app's frame minus the drawing"
slope_of ctl CTL
echo "leak-slope: no-paint control, one run, $CTL_SLOPE bytes a frame over 600 presented frames, and it is not repeated because the first reading is the one the drawing run is measured against"

echo "leak-slope: drawing run $SLOPE_APK, $REPEATS repeats"
D3=$(collect "$SLOPE_APK" d3 "$PKG_DRAW" 3) || exit 1
M3=$(echo "$D3" | median); S3=$(echo "$D3" | spread)
echo "leak-slope: canvas 3, bytes a frame:$D3, median $M3, range $S3"

ran=$REPEATS
if [ -n "${SLOPE_S1_APK:-}" ]; then
  echo "leak-slope: scale-1 run $SLOPE_S1_APK, $REPEATS repeats"
  D1=$(collect "$SLOPE_S1_APK" d1 "$PKG_S1" 1) || exit 1
  M1=$(echo "$D1" | median); S1R=$(echo "$D1" | spread)
  echo "leak-slope: canvas 1, bytes a frame:$D1, median $M1, range $S1R"
  ran=$((ran + REPEATS))
else
  echo "leak-slope: no scale-1 canvas APK was built, so that canvas is missing"
fi
if [ -n "${SLOPE_S2_APK:-}" ]; then
  echo "leak-slope: scale-2 run $SLOPE_S2_APK, $REPEATS repeats"
  D2=$(collect "$SLOPE_S2_APK" d2 "$PKG_S2" 2) || exit 1
  M2=$(echo "$D2" | median); S2R=$(echo "$D2" | spread)
  echo "leak-slope: canvas 2, bytes a frame:$D2, median $M2, range $S2R"
  ran=$((ran + REPEATS))
else
  echo "leak-slope: no scale-2 canvas APK was built, so that canvas is missing"
fi

# The shape, decided on medians and only when the ranges do not overlap. If they do overlap, the scales
# are not separable at this instrument's noise and the step says that instead of fitting a line through
# numbers it cannot tell apart. A fit through one point per scale is arithmetic, not evidence.
if [ -n "${D1:-}" ] && [ -n "${D2:-}" ]; then
  min3=$(echo "$D3" | tr ' ' '\n' | grep -v '^$' | sort -n | head -1)
  max1=$(echo "$D1" | tr ' ' '\n' | grep -v '^$' | sort -n | tail -1)
  echo "leak-slope: canvas cut, medians scale 3 $M3 (range $S3), scale 2 $M2 (range $S2R), scale 1 $M1 (range $S1R)"
  if [ "$max1" -ge "$min3" ]; then
    echo "leak-slope: canvas cut, the scales are not separable at this noise: the highest scale-1 run ($max1) is at or above the lowest scale-3 run ($min3), so no per-call and per-area split is reported"
  else
    echo "leak-slope: canvas cut, scale 3 and scale 1 do separate on medians ($M3 against $M1)"
    if [ -n "${M2:-}" ]; then
      awk -v g1="$M1" -v g2="$M2" -v g3="$M3" -v lim="$CANVAS_LINE_RESIDUAL" -v n="$REPEATS" 'BEGIN {
        pred = g1 + (g3 - g1) * 3.0 / 8.0;
        res = g2 - pred;
        frac = (g3 > 0) ? res / g3 : 0;
        if (frac < 0) af = -frac; else af = frac;
        printf "leak-slope: canvas line on medians, scale 1 %d, scale 2 measured %d, scale 3 %d; the line through scale 1 and scale 3 predicts %.0f at scale 2, residual %.0f bytes a frame (%.1f%% of the scale-3 median)\n", g1, g2, g3, pred, res, frac * 100;
        if (af > lim) {
          printf "leak-slope: canvas cut, growth is not a + b times area: the third point misses the line by more than the declared %.0f%%, so no split is reported\n", lim * 100;
        } else {
          b = (g3 - g1) / 8.0;
          a = g1 - b;
          printf "leak-slope: canvas cut, growth is a + b times area within the declared %.0f%%: about %.0f bytes a frame that does not move with the canvas and about %.0f that does at scale 3, both from medians of %d runs\n", lim * 100, a, b * 9, n;
        }
      }'
    fi
  fi
fi

# The verdict comes last, so everything above is printed before the step can go red.
excess=$((M3 - CTL_SLOPE))
echo "leak-slope: draw path above the baseline $excess bytes a frame on the scale-3 median, against the declared allowance of $ALLOWANCE_ABOVE_CONTROL"
if [ "$CTL_SLOPE" -ge "$M3" ] && [ "$CTL_SLOPE" -gt "$ALLOWANCE_ABOVE_CONTROL" ]; then
  fail "the no-draw control grows $CTL_SLOPE bytes a frame against the drawing run's median of $M3, so the growth is not the renderer's and this step will not attribute it"
fi
if [ "$excess" -gt "$ALLOWANCE_ABOVE_CONTROL" ]; then
  fail "the draw path adds $excess bytes a frame over the no-draw baseline on the scale-3 median of $M3, over the declared allowance of $ALLOWANCE_ABOVE_CONTROL"
fi
echo "PASS leak-slope: the draw path adds $excess bytes a frame over the measured no-draw baseline of $CTL_SLOPE, at or under the declared allowance of $ALLOWANCE_ABOVE_CONTROL"
echo "leak-slope: $ran drawing runs and 1 control ran, expected $ran drawing runs and 1 control"
# A split that could not be computed is a probe that did not answer, and it is said after the verdict so a
# green on the slope cannot be read as a green on the split.
[ "$SPLIT_FAIL" = 0 ] || fail "the memory split could not be computed for every run that was sampled, so which mappings the growth sits in is not known from this job"
echo "PASS leak-slope split: every sampled run's growth was split into the mappings it sits in"
