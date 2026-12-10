#!/bin/bash
# The surface-change summary's refusals, driven through the real parser.
#
# .github/ci/regen-summary.py turns the frames around a surface change into the cost of that change: how
# many frames it took, what the first one cost, where the second went, and the total as the user feels
# it. Its arithmetic would still produce those numbers on a log that means nothing - a case that
# regenerated nothing, a change with no frame after it, a lost frame - and a bench that printed them
# would be a number nobody could use, on the one defect that is actually a visible hang. So every
# refusal is exercised here on crafted logs, and the cases that should pass have to pass.
#
# The baseline is the frames BEFORE the change, because the app may go idle after it: run 48622398417
# drew exactly two frames after a background and resume and stopped, which is the shape case 8 below.
#
# usage: bash tests/regen-summary.sh [path to regen-summary.py]
#   prints one PASS line per case and closes with "N ran, expected N"; exit 1 if any case is wrong.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PY=${1:-$HERE/../.github/ci/regen-summary.py}
[ -f "$PY" ] || { echo "::error::no regen summary at $PY"; exit 1; }
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT

ran=0
failed=0
pass() { ran=$((ran + 1)); echo "PASS $1"; }
fail() { ran=$((ran + 1)); failed=$((failed + 1)); echo "FAIL $1"; }

regen() { # gen dims logical canvas_ms
  printf '12-10 08:32:58.661  2069  2194 I ruu     : masrofy surface_regen %s %s logical %s canvas_call_ms %s\n' \
    "$1" "$2" "$3" "$4"
}
# frame N PAINT BLIT BUILD_MS MASK_MS BLUR_MS [BUILDS]
frame() {
  printf '12-10 08:32:58.903  2069  2194 I ruu     : masrofy perf input 0 paint %s blit %s frame %s t 0 shadow hits=9 builds=%s entries=7 build_ms=%s mask_ms=%s blur_ms=%s screen 0\n' \
    "$2" "$3" "$1" "${7:-12}" "$4" "$5" "$6"
}
# three steady frames at 116 ms: the baseline every case is measured against
baseline() {
  frame 100 116 16 429 45 377
  frame 101 116 16 429 45 377
  frame 102 117 15 429 45 377
}

# case NAME FILE EXPECT(ok|refuse) PATTERN
case_() {
  local name=$1 file=$2 expect=$3 pattern=$4 out rc
  out=$(python3 "$PY" test-label "$file" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'total_paint_ms [0-9]*' | head -1))"
    else
      fail "$name: expected a summary, got rc=$rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
    fi
  else
    if [ $rc -ne 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (refused: $(printf '%s' "$out" | grep -o '::error::.*' | head -1 | cut -c1-95))"
    else
      fail "$name: expected a refusal matching [$pattern], got rc=$rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
    fi
  fi
}

# 1. a change that costs one expensive frame with the masks rebuilt on it, then a settled one.
{ baseline
  regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377
  frame 104 116 16 1394 45 377
} > "$D/good.txt"
case_ "a change with one expensive frame and a settled tail is summarised" "$D/good.txt" ok \
  'frames_after 2 first_paint 1062 first_blit 39 build_delta_ms 965.*settled 1 total_paint_ms 1233'

# 2. the surface never changed: no regen line at all
{ baseline
  frame 103 116 16 429 45 377
} > "$D/noregen.txt"
case_ "frames with no surface change are refused, not priced as one" "$D/noregen.txt" refuse \
  'did not change and these frames are an ordinary stretch'

# 3. the surface changed and no frame followed
{ baseline
  regen 5 1080x2138 712 3
} > "$D/noframes.txt"
case_ "a change with no frame after it is refused" "$D/noframes.txt" refuse \
  'no frame followed it'

# 4. no frames before the change: there is nothing to measure it against
{ regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377
  frame 104 116 16 1394 45 377
} > "$D/nobase.txt"
case_ "a change with no frames before it is refused" "$D/nobase.txt" refuse \
  'no baseline to say what the change cost'

# 5. a frame is missing from the log: the count and the total are both short
{ baseline
  regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377
  frame 105 116 16 1394 45 377
} > "$D/gap.txt"
case_ "a lost frame is refused, not counted as consecutive" "$D/gap.txt" refuse \
  'not consecutive'

# 6. frames that cost nothing are frames that did not draw
{ frame 100 0 0 0 0 0
  frame 101 0 0 0 0 0
  frame 102 0 0 0 0 0
  regen 5 1080x2138 712 3
  frame 103 0 0 0 0 0
} > "$D/zero.txt"
case_ "a baseline of zero paint is refused" "$D/zero.txt" refuse \
  'did not draw'

# 7. a full window that never came back to the baseline: the change is longer than the window
{ baseline
  regen 5 1080x2138 712 3
  for i in $(seq 103 117); do frame "$i" 900 20 429 45 377; done
} > "$D/slow.txt"
case_ "a full window still above the baseline is refused" "$D/slow.txt" refuse \
  'longer than this window'

# 8. the shape run 48622398417 actually logged on the delivered build: two regenerations, two frames,
#    and the app going idle. builds does not move, so no mask was rebuilt: the cost is the repaint.
{ baseline
  regen 3 1080x2063 687 6
  frame 319 192 58 429 45 377
  regen 5 1080x2063 687 5
  frame 320 216 75 429 45 377
} > "$D/resume.txt"
case_ "a change the app went idle after is priced against the frames before it" "$D/resume.txt" ok \
  'regens 2 .*frames_after 2 first_paint 192 first_blit 58 build_delta_ms 0.*settled 0 total_paint_ms 541'

echo
echo "regen-summary: $ran ran, expected 8, $failed failed"
[ "$failed" -eq 0 ] || exit 1
