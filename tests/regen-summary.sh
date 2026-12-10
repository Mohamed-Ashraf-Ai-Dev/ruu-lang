#!/bin/bash
# The surface-change summary's refusals, driven through the real parser.
#
# .github/ci/regen-summary.py turns the frames after a surface change into the cost of that change: how
# many frames it took, what the first one cost, where the second went, and the total as the user feels
# it. Its arithmetic would still produce those numbers on a log that means nothing - a case that
# regenerated nothing, a change with no frame after it, a lost frame - and a bench that printed them
# would be a number nobody could use, on the one defect that is actually a visible hang. So every
# refusal is exercised here on crafted logs, and the case that should pass has to pass.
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
# frame N PAINT BLIT BUILD_MS MASK_MS BLUR_MS
frame() {
  printf '12-10 08:32:58.903  2069  2194 I ruu     : masrofy perf input 0 paint %s blit %s frame %s t 0 shadow hits=9 builds=7 entries=7 build_ms=%s mask_ms=%s blur_ms=%s screen 0\n' \
    "$2" "$3" "$1" "$4" "$5" "$6"
}

# case NAME FILE EXPECT(ok|refuse) PATTERN
case_() {
  local name=$1 file=$2 expect=$3 pattern=$4 out rc
  out=$(python3 "$PY" test-label "$file" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'to_steady [0-9]*' | head -1))"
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

# 1. the shape his build actually logged on 10 Dec: a change, one frame of 1062 ms of paint with the
#    masks rebuilt on it, then ordinary frames of 116. The whole change is 1062 + 39 + 116 + 16.
{ regen 5 1080x2138 712 3
  frame 130 1062 39 965 0 0
  frame 131 116 16 0 0 0
  frame 132 118 17 0 0 0
  frame 133 115 16 0 0 0
  frame 134 117 15 0 0 0
} > "$D/good.txt"
case_ "a change with one expensive frame and a steady tail is summarised" "$D/good.txt" ok \
  'frames 5 to_steady 2 first_paint 1062 first_blit 39 first_build_ms 965'

# 2. the surface never changed: no regen line at all
{ frame 130 116 16 0 0 0
  frame 131 116 16 0 0 0
  frame 132 117 15 0 0 0
} > "$D/noregen.txt"
case_ "frames with no surface change are refused, not priced as one" "$D/noregen.txt" refuse \
  'did not change and these frames are an ordinary stretch'

# 3. the surface changed and no frame followed
{ regen 5 1080x2138 712 3
} > "$D/noframes.txt"
case_ "a change with no frame after it is refused" "$D/noframes.txt" refuse \
  'no frame followed it'

# 4. too few frames to know what steady is
{ regen 5 1080x2138 712 3
  frame 130 1062 39 965 0 0
  frame 131 116 16 0 0 0
} > "$D/short.txt"
case_ "two frames are not enough to establish a steady frame" "$D/short.txt" refuse \
  'no steady frame in the window'

# 5. a frame is missing from the log: the count and the total are both short
{ regen 5 1080x2138 712 3
  frame 130 1062 39 965 0 0
  frame 132 116 16 0 0 0
  frame 133 117 16 0 0 0
} > "$D/gap.txt"
case_ "a lost frame is refused, not counted as consecutive" "$D/gap.txt" refuse \
  'not consecutive'

# 6. a frame that cost nothing is a frame that did not draw
{ regen 5 1080x2138 712 3
  frame 130 0 0 0 0 0
  frame 131 0 0 0 0 0
  frame 132 0 0 0 0 0
} > "$D/zero.txt"
case_ "a steady frame of zero paint is refused" "$D/zero.txt" refuse \
  'did not draw'

# 7. the window ended while the app was still getting cheaper: no frame is within 25% of the last one,
#    so the total would be a lower bound and the summary says so instead of printing it
{ regen 5 1080x2138 712 3
  frame 130 500 20 0 0 0
  frame 131 400 20 0 0 0
  frame 132 300 20 0 0 0
  frame 133 200 20 0 0 0
  frame 134 100 20 0 0 0
} > "$D/slow.txt"
case_ "a window that ended while still falling is refused" "$D/slow.txt" refuse \
  'still getting cheaper'

echo
echo "regen-summary: $ran ran, expected 7, $failed failed"
[ "$failed" -eq 0 ] || exit 1
