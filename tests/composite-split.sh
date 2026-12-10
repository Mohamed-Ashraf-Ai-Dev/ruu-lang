#!/bin/bash
# The composite split's refusals, driven through the real parser.
#
# .github/ci/composite-split.py prices the shadow composite in three parts - the Ruu walk, the seam calls
# and the native blend - from a calibrated per-call and per-pixel cost, a transparent-mask box and the
# app's own frame, then checks the frame's prediction against the class split's own measurement of the
# same screen. That arithmetic produces numbers for output that means nothing: a calibration that never
# measured a pixel, a transparent box that was not transparent, a probe drawn at a shadow scale the app
# does not ship, a prediction the class split contradicts. A bench that printed those would be a number
# nobody could use, in the report that decides whether the next fix is a language builtin. So every
# refusal is exercised here on crafted output, and the case that should pass has to pass.
#
# usage: bash tests/composite-split.sh [path to composite-split.py]
#   prints one PASS line per case and closes with "N ran, expected N"; exit 1 if any case is wrong.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PY=${1:-$HERE/../.github/ci/composite-split.py}
[ -f "$PY" ] || { echo "::error::no composite summary at $PY"; exit 1; }
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT

ran=0
failed=0
pass() { ran=$((ran + 1)); echo "PASS $1"; }
fail() { ran=$((ran + 1)); failed=$((failed + 1)); echo "FAIL $1"; }

# The good output: a million calls of each seam entry at 1 and 16 pixels, a card-sized box drawn at the
# app's shadow scale with a transparent mask and with the real one, the per-cell path, and the stats screen.
#   one blend_rect from Ruu 10.0 ns, one blend_span 9.0 ns, a native pixel 1.87 ns either way
#   box: 23,496 span calls, 3,770 blend_rect calls, 17 us walk, 122 us real, 319 us per cell
#   frame: 1,126 us a frame, 110,619 span calls, 6,000 calls
good() {
  cat <<'EOF'
masrofy compositeprobe prof_on 1 font_ok true rounds 3 box_iters 2000 cal_calls 1000000 frames_per_round 200 shadow_scale 1
masrofy compositeprobe canvas k 1
masrofy calcost rect calls 1000000 side 1 ms 10
masrofy calcost rect calls 1000000 side 4 ms 38
masrofy calcost span calls 1000000 len 1 ms 9
masrofy calcost span calls 1000000 len 16 ms 37
masrofy compositebox zero mode 1 iters 6000 ms 102 us_per_box 17 span 0 brect 0
masrofy compositebox real mode 1 iters 6000 ms 732 us_per_box 122 span 0 brect 3770
masrofy compositebox cell mode 0 iters 6000 ms 1914 us_per_box 319 span 23496 brect 0
masrofy compositebox zero_again mode 1 iters 6000 ms 102 us_per_box 17 span 0 brect 0
masrofy composite run mode 1 frames 600 ms 676 us_per_frame 1126 span 0 brect 6000
masrofy composite cell mode 0 frames 600 ms 1914 us_per_frame 3190 span 110619 brect 0
masrofy composite run_again mode 1 frames 600 ms 678 us_per_frame 1130 span 0 brect 6000
EOF
}

# The class split's own output for the same screen: composite 436 us of a 1,127 us frame.
split_good() { echo 'masrofy split summary base_us=1127 text_us=210 chart_us=26 composite_us=436 again_us=1125 drift_pct=0'; }

# case NAME EXPECT(ok|refuse) PATTERN MUTATION...
SPLITFILE=""
case_() {
  local name=$1 expect=$2 pattern=$3
  shift 3
  local f="$D/case.txt"
  good > "$f"
  if [ $# -gt 0 ]; then sed -i "$@" "$f"; fi
  local out rc
  if [ -n "$SPLITFILE" ]; then
    out=$(python3 "$PY" test-label "$f" "$SPLITFILE" 2>&1)
  else
    out=$(python3 "$PY" test-label "$f" 2>&1)
  fi
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'frame_composite_us=[0-9]*' | head -1))"
    else
      fail "$name: expected a summary, got rc=$rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
    fi
  else
    if [ $rc -ne 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (refused: $(printf '%s' "$out" | grep -o '::error::.*' | head -1 | cut -c1-88))"
    else
      fail "$name: expected a refusal matching [$pattern], got rc=$rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
    fi
  fi
}

case_ "a good probe is priced in three parts" ok 'box_walk_us=17 box_calls_us=38 box_native_us=67'

split_good > "$D/split.txt"
SPLITFILE="$D/split.txt"
case_ "with the class split's output the frame's prediction is checked and agrees" ok \
  'frame_composite_us=457.*split_composite_us=436'
SPLITFILE=""

case_ "a probe with no frame repeat is refused" refuse 'no frame line for run_again' '/run_again/d'

case_ "a probe built with the counters off is refused" refuse 'prof_on=0' 's/prof_on 1/prof_on 0/'

case_ "a probe drawn at the full grid the app does not ship is refused" refuse 'a configuration nobody runs' \
  's/shadow_scale 1/shadow_scale 0/'

case_ "a probe whose canvas is not 1:1 is refused" refuse 'k=2' 's/canvas k 1/canvas k 2/'

case_ "a calibration missing its sixteen-pixel span run is refused" refuse 'no line for span at 16' \
  '/calcost span calls 1000000 len 16/d'

case_ "a calibration where sixteen pixels are no slower than one is refused" refuse 'no slower than one' \
  's/calcost rect calls 1000000 side 4 ms 38/calcost rect calls 1000000 side 4 ms 10/'

case_ "a transparent box that costs as much as the real one is refused" refuse 'no work for the native blend' \
  's/compositebox real mode 1 iters 6000 ms 732 us_per_box 122/compositebox real mode 1 iters 6000 ms 102 us_per_box 17/'

case_ "a native share larger than a cell can cover is refused" refuse 'more than one mask cell can cover' \
  's/compositebox real mode 1 iters 6000 ms 732 us_per_box 122/compositebox real mode 1 iters 6000 ms 3600 us_per_box 600/'

case_ "a per-cell path the calibration cannot predict is refused" refuse 'does not describe the path' \
  's/compositebox cell mode 0 iters 6000 ms 1914 us_per_box 319/compositebox cell mode 0 iters 6000 ms 3000 us_per_box 500/'

case_ "a box whose own calls cost more than its time is refused" refuse 'the parts do not fit' \
  's/compositebox real mode 1 iters 6000 ms 732 us_per_box 122 span 0 brect 3770/compositebox real mode 1 iters 6000 ms 732 us_per_box 122 span 0 brect 20000/'

case_ "a box repeat that moved is refused" refuse 'repeat of the transparent box moved' \
  's/compositebox zero_again mode 1 iters 6000 ms 102 us_per_box 17/compositebox zero_again mode 1 iters 6000 ms 204 us_per_box 34/'

case_ "a frame repeat that moved is refused" refuse 'repeat of the row path moved' \
  's/composite run_again mode 1 frames 600 ms 678 us_per_frame 1130/composite run_again mode 1 frames 600 ms 2400 us_per_frame 4000/'

case_ "a frame where one path never ran is refused" refuse 'never ran on the screen' \
  's/composite cell mode 0 frames 600 ms 1914 us_per_frame 3190 span 110619/composite cell mode 0 frames 600 ms 1914 us_per_frame 3190 span 0/'

echo 'masrofy split summary base_us=1127 text_us=210 chart_us=26 composite_us=120 again_us=1125 drift_pct=0' > "$D/split-bad.txt"
SPLITFILE="$D/split-bad.txt"
case_ "a frame the class split contradicts is refused" refuse 'do not describe the frame' \
  's/composite run mode 1 frames 600 ms 676 us_per_frame 1126 span 0 brect 6000/composite run mode 1 frames 600 ms 676 us_per_frame 1126 span 0 brect 12000/'
SPLITFILE=""

echo 'nothing here' > "$D/split-empty.txt"
SPLITFILE="$D/split-empty.txt"
case_ "a class split output with no summary line is refused" refuse 'carries no summary line'
SPLITFILE=""

echo "composite-split: $ran ran, expected 17, $failed failed"
[ "$failed" -eq 0 ]
