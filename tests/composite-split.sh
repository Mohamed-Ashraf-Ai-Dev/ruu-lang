#!/bin/bash
# The composite split's refusals, driven through the real parser.
#
# .github/ci/composite-split.py solves two unknowns - the Ruu walk over the cached mask and the cost of
# one seam call - from the row path's time and the per-cell path's time on the same frame. That
# arithmetic produces two numbers for output that means nothing: a mode that drew nothing, a repeat that
# moved because the runner did, a pair whose difference cannot be one call. A bench that printed those
# would be a number nobody could use, in the report that decides whether the next fix is a language
# builtin. So every refusal is exercised here on crafted output, and the case that should pass has to
# pass.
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

head_() { printf 'masrofy compositeprobe prof_on %s font_ok true rounds 5 frames_per_round 200\n' "$1"; }
# line NAME MODE US SPAN BRECT
line() {
  printf 'masrofy composite %s mode %s frames 1000 ms %s us_per_frame %s span %s brect %s\n' \
    "$1" "$2" "$3" "$4" "$5" "$6"
}

# case NAME FILE EXPECT(ok|refuse) PATTERN
case_() {
  local name=$1 file=$2 expect=$3 pattern=$4 out rc
  out=$(python3 "$PY" test-label "$file" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'walk_us=[0-9]*' | head -1))"
    else
      fail "$name: expected a summary, got rc=$rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
    fi
  else
    if [ $rc -ne 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (refused: $(printf '%s' "$out" | grep -o '::error::.*' | head -1 | cut -c1-90))"
    else
      fail "$name: expected a refusal matching [$pattern], got rc=$rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
    fi
  fi
}

# 1. a good pair: 1981 us a frame on the row path with 500 calls, 2600 us on the per-cell path with
#    200,000, and a repeat 0.5% away. The solve puts a call at 3.1 ns and leaves 1979 us in the walk.
{ head_ 1; line run 1 1981 1981 0 500; line cell 0 2600 2600 200000 0; line run_again 1 1990 1990 0 500; } > "$D/good.txt"
case_ "a good pair is accepted and the walk and the call cost come out" "$D/good.txt" ok \
  'calls_run=500 calls_cell=200000'

# 2. the repeat is missing: nothing says the machine held still.
{ head_ 1; line run 1 1981 1981 0 500; line cell 0 2600 2600 200000 0; } > "$D/norepeat.txt"
case_ "a pair with no repeat is refused" "$D/norepeat.txt" refuse 'printed no line for run_again'

# 3. the switches were compiled out: the counters are not kept, so the call counts are fiction.
{ head_ 0; line run 1 1981 1981 0 500; line cell 0 2600 2600 200000 0; line run_again 1 1990 1990 0 500; } > "$D/noprof.txt"
case_ "a probe built with the switches off is refused" "$D/noprof.txt" refuse 'prof_on=0'

# 4. the row path never composited: no blend_rect call, so its time is the cost of nothing.
{ head_ 1; line run 1 1981 1981 0 0; line cell 0 2600 2600 200000 0; line run_again 1 1990 1990 0 0; } > "$D/nobrect.txt"
case_ "a row path that made no blend_rect call is refused" "$D/nobrect.txt" refuse 'never ran on that screen'

# 5. the per-cell path drew nothing.
{ head_ 1; line run 1 1981 1981 0 500; line cell 0 2600 2600 0 0; line run_again 1 1990 1990 0 500; } > "$D/nospan.txt"
case_ "a per-cell path that made no span call is refused" "$D/nospan.txt" refuse 'mode 0 drew nothing'

# 6. the two mode numbers are swapped: the subtraction would compare a path with itself.
{ head_ 1; line run 0 1981 1981 0 500; line cell 1 2600 2600 200000 0; line run_again 0 1990 1990 0 500; } > "$D/swapped.txt"
case_ "the two modes on the wrong lines is refused" "$D/swapped.txt" refuse 'only means something with the row path'

# 7. the per-cell path came out faster with more calls: impossible, so the labels do not describe it.
{ head_ 1; line run 1 2600 2600 0 500; line cell 0 1981 1981 200000 0; line run_again 1 2610 2610 0 500; } > "$D/backwards.txt"
case_ "a per-cell path faster than the row path is refused" "$D/backwards.txt" refuse 'came out faster than the row path'

# 8. the repeat moved 46%: the runner's mood, not the composite.
{ head_ 1; line run 1 1981 1981 0 500; line cell 0 2600 2600 200000 0; line run_again 1 2900 2900 0 500; } > "$D/drift.txt"
case_ "a repeat that moved 46% is refused" "$D/drift.txt" refuse 'moved 46%'

# 9. the per-cell path made no more calls than the row path: nothing to solve from.
{ head_ 1; line run 1 1981 1981 0 500; line cell 0 2600 2600 500 0; line run_again 1 1990 1990 0 500; } > "$D/nocalls.txt"
case_ "a pair with no extra calls on one side is refused" "$D/nocalls.txt" refuse 'nothing to solve the per-call cost from'

# 10. the difference puts one call at more than the row path spends in total: a negative walk.
{ head_ 1; line run 1 100 100 0 200000; line cell 0 110 110 200001 0; line run_again 1 101 101 0 200000; } > "$D/negwalk.txt"
case_ "a pair whose difference gives a negative walk is refused" "$D/negwalk.txt" refuse 'solved walk is negative'

echo "composite-split: $ran ran, expected 10, $failed failed"
[ "$failed" -eq 0 ]
