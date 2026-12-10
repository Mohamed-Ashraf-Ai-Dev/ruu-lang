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
SHOTS=${SHOTS:-shots}
SLOPE_APK=${SLOPE_APK:-}
SLOPE_CTL_APK=${SLOPE_CTL_APK:-}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; exit 1; }
[ -n "$SLOPE_APK" ] || fail "no drawing-run APK was built, so nothing was run on the device"
[ -f "$SLOPE_APK" ] || fail "the drawing-run APK is not at $SLOPE_APK"
[ -n "$SLOPE_CTL_APK" ] || fail "no no-draw control APK was built, so the baseline this step subtracts would be missing"
[ -f "$SLOPE_CTL_APK" ] || fail "the no-draw control APK is not at $SLOPE_CTL_APK"

PKG_DRAW=com.moashraf.masrofy.memprobe
PKG_CTL=com.moashraf.masrofy.nodraw
PKG_S1=com.moashraf.masrofy.memprobes1
PKG_S2=com.moashraf.masrofy.memprobes2
# The third canvas point. Two points fit a line by construction and cannot fail to, so they can only
# say "between the two shapes". A third scale is what decides whether growth = a + b times area is even
# the right form: the line through scale 1 and scale 3 predicts what scale 2 must read, and this
# fraction is how far off that prediction may be before the form is called wrong. Declared here,
# before any number, and it is a check on the model rather than on the app.
CANVAS_LINE_RESIDUAL=0.15

# run_one <apk> <tag>: install, start, wait for frame 600, capture every mem line, uninstall.
run_one() {
  local apk=$1 tag=$2 pkg=$3 mark i
  adb install -r "$apk" > "$SHOTS/slope-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/slope-$tag-install.txt"; fail "the $tag APK did not install"; }
  mark=$(adb logcat -d 2>/dev/null | wc -l | tr -d ' \r')
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" > "$SHOTS/slope-$tag-start.txt" 2>&1 \
    || { cat "$SHOTS/slope-$tag-start.txt"; fail "the $tag probe did not start"; }
  i=0
  while [ "$i" -lt 240 ]; do
    adb logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q 'mem frame 600 ' && break
    i=$((i+1)); sleep 1
  done
  adb logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' \
    | sed -E 's/.*(mem (mode|start|canvas|frame|done) )/\1/' | grep -E '^mem (mode|start|canvas|frame|done) ' > "$SHOTS/slope-$tag.txt" || true
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb uninstall "$pkg" > "$SHOTS/slope-$tag-uninstall.txt" 2>&1 || true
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
  eval "${pre}_SLOPE=$(( (r600 - r200) * 4096 / 400 ))"
}

echo "leak-slope: declared allowance $ALLOWANCE_ABOVE_CONTROL bytes a frame of draw-path growth over a measured no-draw baseline, window frame 200 to frame 600 in each run"
echo "leak-slope: drawing run $SLOPE_APK"
run_one "$SLOPE_APK" draw "$PKG_DRAW"
require_lines draw
echo "leak-slope: no-draw control $SLOPE_CTL_APK"
run_one "$SLOPE_CTL_APK" ctl "$PKG_CTL"
require_lines ctl
# The control has to actually be the control. If it drew, the subtraction means nothing.
grep -q '^mem mode nodraw$' "$SHOTS/slope-ctl.txt" \
  || fail "the control run's mode line does not read nodraw, so the run that was supposed to draw nothing is not the program that cannot draw"

slope_of draw DRAW
slope_of ctl CTL
echo "leak-slope: drawing run, resident pages $DRAW_R200 at frame 200 -> $DRAW_R600 at frame 600, $DRAW_SLOPE bytes a frame"
echo "leak-slope: no-draw control, resident pages $CTL_R200 at frame 200 -> $CTL_R600 at frame 600, $CTL_SLOPE bytes a frame"
excess=$((DRAW_SLOPE - CTL_SLOPE))
echo "leak-slope: draw path above the baseline $excess bytes a frame, against the declared allowance of $ALLOWANCE_ABOVE_CONTROL"
grep '^mem frame 600 ' "$SHOTS/slope-draw.txt" | sed 's/^/leak-slope: counters at frame 600: /'

# THE CANVAS CUT, AND WHY IT RUNS BEFORE THE VERDICT. Read before the numbers: a per-frame growth that
# is a buffer sized to the canvas moves when the canvas does, and per-call overhead does not. If the
# scale-1 run grows at the same rate as the scale-3 run, the growth is not a canvas-sized buffer; if it
# grows at a third, the growth scales with the canvas area. That shape is worth having exactly when the
# allowance refuses, which is the only time the leak is open - so the cut runs here, ahead of the
# verdict, and a red step still reports it. It is a shape, not a second allowance.
ran=2
if [ -n "${SLOPE_S1_APK:-}" ]; then
  [ -f "$SLOPE_S1_APK" ] || fail "the scale-1 canvas APK is not at $SLOPE_S1_APK"
  grep -q '^mem mode 0 frames 600 scale 3$' "$SHOTS/slope-draw.txt" \
    || fail "the drawing run's mode line does not say scale 3, so the two canvas sizes cannot be compared"
  echo "leak-slope: canvas cut, scale-1 run $SLOPE_S1_APK"
  run_one "$SLOPE_S1_APK" s1 "$PKG_S1"
  require_lines s1
  grep -q '^mem mode 0 frames 600 scale 1$' "$SHOTS/slope-s1.txt" \
    || fail "the scale-1 run's mode line does not say scale 1, so it did not draw on the smaller canvas"
  slope_of s1 S1
  ran=3
  echo "leak-slope: canvas cut, scale 3 grew $DRAW_SLOPE bytes a frame, scale 1 grew $S1_SLOPE bytes a frame"
  if [ "$S1_SLOPE" -eq 0 ] && [ "$DRAW_SLOPE" -gt 0 ]; then
    echo "leak-slope: canvas cut reads as a canvas-sized growth: a third-size canvas grows nothing while the full one grows $DRAW_SLOPE bytes a frame"
  elif [ "$DRAW_SLOPE" -gt 0 ] && [ "$S1_SLOPE" -ge "$DRAW_SLOPE" ]; then
    echo "leak-slope: canvas cut reads as per-call overhead rather than a canvas-sized buffer: the smaller canvas grew at least as fast ($S1_SLOPE against $DRAW_SLOPE)"
  else
    echo "leak-slope: canvas cut is between the two shapes: scale 3 $DRAW_SLOPE, scale 1 $S1_SLOPE bytes a frame"
  fi
else
  echo "leak-slope: no scale-1 canvas APK was built, so the canvas cut was skipped"
fi

if [ -n "${SLOPE_S2_APK:-}" ] && [ -n "${SLOPE_S1_APK:-}" ]; then
  [ -f "$SLOPE_S2_APK" ] || fail "the scale-2 canvas APK is not at $SLOPE_S2_APK"
  echo "leak-slope: canvas cut, scale-2 run $SLOPE_S2_APK"
  run_one "$SLOPE_S2_APK" s2 "$PKG_S2"
  require_lines s2
  grep -q '^mem mode 0 frames 600 scale 2$' "$SHOTS/slope-s2.txt" \
    || fail "the scale-2 run's mode line does not say scale 2, so the third canvas point is not a third scale"
  slope_of s2 S2
  ran=$((ran + 1))
  echo "leak-slope: canvas cut, scale 3 $DRAW_SLOPE, scale 2 $S2_SLOPE, scale 1 $S1_SLOPE bytes a frame, control $CTL_SLOPE"
  # The line through scale 1 (area 1) and scale 3 (area 9) predicts the scale-2 point (area 4). If the
  # measured point sits on it, growth is a + b times area and the two parts are a and b. If it does
  # not, that form is wrong and the step says so instead of printing a and b.
  awk -v g1="$S1_SLOPE" -v g2="$S2_SLOPE" -v g3="$DRAW_SLOPE" -v lim="$CANVAS_LINE_RESIDUAL" 'BEGIN {
    pred = g1 + (g3 - g1) * 3.0 / 8.0;
    res = g2 - pred;
    frac = (g3 > 0) ? res / g3 : 0;
    if (frac < 0) af = -frac; else af = frac;
    printf "leak-slope: canvas line, scale 1 %d, scale 2 measured %d, scale 3 %d; the line through scale 1 and scale 3 predicts %.0f at scale 2, residual %.0f bytes a frame (%.1f%% of the scale-3 rate)\n", g1, g2, g3, pred, res, frac * 100;
    if (af > lim) {
      printf "leak-slope: canvas cut, the growth is not a + b times area: the third point misses the line by more than the declared %.0f%%, so no per-call and per-area split is reported\n", lim * 100;
    } else {
      b = (g3 - g1) / 8.0;
      a = g1 - b;
      printf "leak-slope: canvas cut, growth is a + b times area within the declared %.0f%%: about %.0f bytes a frame that does not move with the canvas and about %.0f that does at scale 3\n", lim * 100, a, b * 9;
    }
  }'
fi

# The verdict comes last, so everything above is printed before the step can go red.
# The baseline climbing at the drawing run's rate is the answer that the renderer is innocent, and it
# is a refusal rather than a pass: nothing here can bound a draw path when the wrapper is what grows.
if [ "$CTL_SLOPE" -ge "$DRAW_SLOPE" ] && [ "$CTL_SLOPE" -gt "$ALLOWANCE_ABOVE_CONTROL" ]; then
  fail "the no-draw control grows $CTL_SLOPE bytes a frame against the drawing run's $DRAW_SLOPE, so the growth is not the renderer's and this step will not attribute it"
fi
if [ "$excess" -gt "$ALLOWANCE_ABOVE_CONTROL" ]; then
  fail "the draw path adds $excess bytes a frame over the no-draw baseline, over the declared allowance of $ALLOWANCE_ABOVE_CONTROL"
fi
echo "PASS leak-slope: the draw path adds $excess bytes a frame over the measured no-draw baseline of $CTL_SLOPE, at or under the declared allowance of $ALLOWANCE_ABOVE_CONTROL"
echo "leak-slope: $ran ran, expected $ran"
