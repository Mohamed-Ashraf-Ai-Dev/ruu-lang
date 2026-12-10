#!/bin/bash
# The split summary's refusals, driven through the real parser.
#
# .github/ci/split-summary.py turns the split fixture's five runs into three numbers. Its arithmetic
# would still produce three numbers on output that means nothing - a switch that was compiled out, a
# counter that saw no screen, a run that is missing - and a bench that printed those would be a
# number nobody could use, in the one report that is supposed to say where the frame time goes. So
# every refusal is exercised here on crafted output, and the case that should pass has to pass.
#
# usage: bash tests/split-summary.sh [path to split-summary.py]
#   prints one PASS line per case and closes with "N ran, expected N"; exit 1 if any case is wrong.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PY=${1:-$HERE/../.github/ci/split-summary.py}
[ -f "$PY" ] || { echo "::error::no split summary at $PY"; exit 1; }
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT

ran=0
failed=0
pass() { ran=$((ran + 1)); echo "PASS $1"; }
fail() { ran=$((ran + 1)); failed=$((failed + 1)); echo "FAIL $1"; }

# line NAME OFF SCALE TXT CHART US - the five fields the parser reads, in the fixture's own shape
line() {
  printf 'masrofy split %s off %s scale %s frames 200 ms 0 us_per_frame %s txt %s card 9 glow 2 panel 3 chart %s\n' \
    "$1" "$2" "$3" "$4" "$5" "$6"
}

# case NAME FILE EXPECT(ok|refuse) PATTERN
case_() {
  local name=$1 file=$2 expect=$3 pattern=$4 out rc
  out=$(python3 "$PY" test-label "$file" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'text_us=[0-9]*' | head -1))"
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

# 1. a good output: 6000 us all on, 4200 with text off, 5400 with the chart off, 3000 with no shadow,
#    and a repeat 1% away.
{ line all_on 0 1 6000 412 1
  line text_off 1 1 4200 0 1
  line chart_off 16 1 5400 412 0
  line shadow_off 0 3 3000 412 1
  line all_on_again 0 1 6060 412 1
} > "$D/good.txt"
case_ "a good split is accepted and its three numbers come out" "$D/good.txt" ok \
  'text_us=1800 chart_us=600 composite_us=3000'

# 2. a missing run
{ line all_on 0 1 6000 412 1
  line text_off 1 1 4200 0 1
  line shadow_off 0 3 3000 412 1
  line all_on_again 0 1 6000 412 1
} > "$D/missing.txt"
case_ "a missing run is refused, not subtracted from nothing" "$D/missing.txt" refuse \
  'printed no line for chart_off'

# 3. the text switch did not switch text
{ line all_on 0 1 6000 412 1
  line text_off 1 1 4200 412 1
  line chart_off 16 1 5400 412 0
  line shadow_off 0 3 3000 412 1
  line all_on_again 0 1 6000 412 1
} > "$D/notext.txt"
case_ "text still drawn with bit 1 set is refused" "$D/notext.txt" refuse \
  'does not switch text'

# 4. the counters saw no screen (the switches compiled out, or the wrong screen)
{ line all_on 0 1 6000 0 0
  line text_off 1 1 6000 0 0
  line chart_off 16 1 6000 0 0
  line shadow_off 0 3 6000 0 0
  line all_on_again 0 1 6000 0 0
} > "$D/noscreen.txt"
case_ "a screen the counters did not see is refused" "$D/noscreen.txt" refuse \
  'not seeing the screen'

# 5. switching text off made the frame slower
{ line all_on 0 1 6000 412 1
  line text_off 1 1 6600 0 1
  line chart_off 16 1 5400 412 0
  line shadow_off 0 3 3000 412 1
  line all_on_again 0 1 6000 412 1
} > "$D/negative.txt"
case_ "a negative cost is refused" "$D/negative.txt" refuse \
  'cannot be a cost of text'

# 6. the repeat moved 40%, well past the 10% limit
{ line all_on 0 1 6000 412 1
  line text_off 1 1 4200 0 1
  line chart_off 16 1 5400 412 0
  line shadow_off 0 3 3000 412 1
  line all_on_again 0 1 8400 412 1
} > "$D/drift.txt"
case_ "a repeat that moved 40% is refused" "$D/drift.txt" refuse \
  'machine.s mood'

# 7. the chart switch did not switch the chart
{ line all_on 0 1 6000 412 1
  line text_off 1 1 4200 0 1
  line chart_off 16 1 5400 412 1
  line shadow_off 0 3 3000 412 1
  line all_on_again 0 1 6000 412 1
} > "$D/nochart.txt"
case_ "the chart still drawn with bit 16 set is refused" "$D/nochart.txt" refuse \
  'does not switch the chart'

# 8. the prof_on line missing entirely is the bench's own grep, not this parser, but an output with no
#    split lines at all still has to be refused here rather than crash.
echo "masrofy splitframe prof_on 0 font_ok 1" > "$D/empty.txt"
case_ "an output with no runs at all is refused" "$D/empty.txt" refuse \
  'printed no line for all_on'

echo
echo "split-summary: $ran ran, expected 8, $failed failed"
[ "$failed" -eq 0 ] || exit 1
