#!/bin/bash
# The composite split's refusals, driven through the real parser.
#
# .github/ci/composite-split.py prices the shadow composite in three parts - the Ruu walk, the seam calls
# and the native blend - from a calibrated per-call and per-pixel cost, a transparent-mask box and the
# app's own frame. That arithmetic produces three numbers for output that means nothing: a calibration
# that never measured a pixel, a transparent box that was not transparent, a native share larger than the
# box can hold, a model that cannot predict the path it was not fitted to. A bench that printed those
# would be a number nobody could use, in the report that decides whether the next fix is a language
# builtin. So every refusal is exercised here on crafted output, and the case that should pass has to pass.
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

# The good output: a million calls of each seam entry at 1 and 16 pixels, a card-sized box drawn with a
# transparent mask and with the real one, the per-cell path, and the app's stats screen.
#   one blend_rect from Ruu 8.0 ns, one blend_span 9.0 ns, a native pixel 0.8 ns either way
#   box: 45,056 cells, 3,000 blend_rect calls, 60 us walk, 116 us real, 496 us per cell
#   frame: 1,981 us a frame, 150,000 cells walked, 9,000 calls
good() {
  cat <<'EOF'
masrofy compositeprobe prof_on 1 font_ok true rounds 3 box_iters 500 cal_calls 1000000 frames_per_round 200
masrofy compositeprobe canvas k 1
masrofy calcost rect calls 1000000 side 1 ms 8
masrofy calcost rect calls 1000000 side 4 ms 20
masrofy calcost span calls 1000000 len 1 ms 9
masrofy calcost span calls 1000000 len 16 ms 21
masrofy compositebox zero mode 1 iters 1500 ms 90 us_per_box 60 span 0 brect 0
masrofy compositebox real mode 1 iters 1500 ms 174 us_per_box 116 span 0 brect 3000
masrofy compositebox cell mode 0 iters 1500 ms 744 us_per_box 496 span 45056 brect 0
masrofy compositebox zero_again mode 1 iters 1500 ms 90 us_per_box 60 span 0 brect 0
masrofy composite run mode 1 frames 600 ms 1188 us_per_frame 1981 span 0 brect 9000
masrofy composite cell mode 0 frames 600 ms 1560 us_per_frame 2600 span 150000 brect 0
masrofy composite run_again mode 1 frames 600 ms 1194 us_per_frame 1990 span 0 brect 9000
EOF
}

# case NAME EXPECT(ok|refuse) PATTERN MUTATION...
case_() {
  local name=$1 expect=$2 pattern=$3
  shift 3
  local f="$D/case.txt"
  good > "$f"
  if [ $# -gt 0 ]; then sed -i "$@" "$f"; fi
  local out rc
  out=$(python3 "$PY" test-label "$f" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'box_native_us=[0-9]*' | head -1))"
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

case_ "a good probe is priced in three parts" ok 'box_walk_us=60 box_calls_us=24 box_native_us=32'

case_ "a probe with no frame repeat is refused" refuse 'no frame line for run_again' '/run_again/d'

case_ "a probe built with the counters off is refused" refuse 'prof_on=0' 's/prof_on 1/prof_on 0/'

case_ "a probe drawn at k=2 is refused, because a span count is not a cell count" refuse 'k=2' \
  's/canvas k 1/canvas k 2/'

case_ "a calibration missing its sixteen-pixel span run is refused" refuse 'no line for span at 16' \
  '/calcost span calls 1000000 len 16/d'

case_ "a calibration where sixteen pixels are no slower than one is refused" refuse 'no slower than one' \
  's/calcost rect calls 1000000 side 4 ms 20/calcost rect calls 1000000 side 4 ms 8/'

case_ "a transparent box that costs as much as the real one is refused" refuse 'no work for the native blend' \
  's/compositebox real mode 1 iters 1500 ms 174 us_per_box 116/compositebox real mode 1 iters 1500 ms 90 us_per_box 60/'

case_ "a native share larger than the box can hold is refused" refuse 'more than the box can hold' \
  's/compositebox real mode 1 iters 1500 ms 174 us_per_box 116/compositebox real mode 1 iters 1500 ms 300 us_per_box 200/'

case_ "a per-cell path the calibration cannot predict is refused" refuse 'does not describe the path' \
  's/compositebox cell mode 0 iters 1500 ms 744 us_per_box 496/compositebox cell mode 0 iters 1500 ms 1200 us_per_box 800/'

case_ "a box whose own calls cost more than its time is refused" refuse 'the parts do not fit' \
  's/compositebox real mode 1 iters 1500 ms 174 us_per_box 116 span 0 brect 3000/compositebox real mode 1 iters 1500 ms 174 us_per_box 116 span 0 brect 20000/'

case_ "a box repeat that moved is refused" refuse 'repeat of the transparent box moved' \
  's/compositebox zero_again mode 1 iters 1500 ms 90 us_per_box 60/compositebox zero_again mode 1 iters 1500 ms 180 us_per_box 120/'

case_ "a frame repeat that moved is refused" refuse 'repeat of the row path moved' \
  's/composite run_again mode 1 frames 600 ms 1194 us_per_frame 1990/composite run_again mode 1 frames 600 ms 2400 us_per_frame 4000/'

case_ "a frame where one path never ran is refused" refuse 'never ran on the screen' \
  's/composite cell mode 0 frames 600 ms 1560 us_per_frame 2600 span 150000/composite cell mode 0 frames 600 ms 1560 us_per_frame 2600 span 0/'

echo "composite-split: $ran ran, expected 13, $failed failed"
[ "$failed" -eq 0 ]
