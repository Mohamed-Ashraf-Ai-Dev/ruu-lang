#!/bin/bash
# The split summary's refusals, driven through the real parser.
#
# .github/ci/split-summary.py turns the split fixture's twelve runs into nine class costs and a
# residual. Its arithmetic would still produce numbers on output that means nothing - a switch that
# was compiled out, a counter that saw no screen, a run that is missing, a class that drew nothing
# and therefore has no cost to find - and a bench that printed those would be a number nobody could
# use, in the one report that is supposed to say where the frame time goes. So every refusal is
# exercised here on crafted output, and the case that should pass has to pass.
#
# The residual is the reason there are twelve runs instead of five: the five-class split left 34% of a
# steady frame with no class on it, and the summary now prints that remainder on its own line. The
# classes are NOT disjoint - the chrome carries text runs and the rows carry the monogram letters - so
# the residual is measured by one configuration with every class switched off, never by adding the
# deltas up. The first attempt did add them up and came out at -70 us of a 1538 us frame on run
# 48617945878; the cases below hold that shut, including a class delta larger than the union.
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

# line NAME OFF SCALE US TXT CARD CHART FILL CHROME ROWS CLEAR - the fields the parser reads, in the
# fixture's own shape. glow and panel sit between card and chart in the real line and are not read.
line() {
  printf 'masrofy split %s off %s scale %s frames 200 ms 0 us_per_frame %s txt %s card %s glow 2 panel 3 chart %s fill %s chrome %s rows %s clear %s disc %s bar %s\n' \
    "$1" "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9" "${10}" "${11}" "${12}" "${13}"
}

# case NAME FILE EXPECT(ok|refuse) PATTERN
case_() {
  local name=$1 file=$2 expect=$3 pattern=$4 out rc
  out=$(python3 "$PY" test-label "$file" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (accepted, and printed: $(printf '%s' "$out" | grep -o 'residual_us=[0-9-]*' | head -1))"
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

# The shape every case starts from: a 6000 us frame whose nine classes are named and add up to 5900,
# leaving a 100 us residual, with a repeat 1% away. Args are overrides for one configuration's fields.
good() {
  local over=${1:-}
  local a="6000 412 3 1 3 1 6 1 6 6"
  local t="4200 0 3 1 3 1 6 1 6 6"
  local ch="5400 412 3 0 3 1 6 1 6 6"
  local sh="3000 412 3 1 3 1 6 1 6 6"
  local fi="5800 412 3 1 0 1 6 1 6 6"
  local cr="5750 412 3 1 3 0 6 1 6 6"
  local ro="5960 412 3 1 3 1 0 1 0 0"
  local cl="5990 412 3 1 3 1 6 0 6 6"
  local di="5970 412 3 1 3 1 6 1 0 6"
  local ba="5993 412 3 1 3 1 6 1 6 0"
  local ag="6060 412 3 1 3 1 6 1 6 6"
  local no="100 0 3 0 0 0 0 0 0 0"
  case "$over" in
    fill_kept)   fi="5800 412 3 1 3 1 6 1 6 6" ;;
    fill_nocard) fi="5800 412 0 1 0 1 6 1 6 6" ;;
    rows_kept)   ro="5960 412 3 1 3 1 6 1 0 0" ;;
    rows_zero)   a="6000 412 3 1 3 1 0 1 6 6"; ro="5960 412 3 1 3 1 0 1 6 6" ;;
    class_gt_union) cr="100 412 3 1 3 0 6 1 6 6"; no="5000 0 3 0 0 0 0 0 0 0" ;;
    union_drew)  no="100 0 3 0 0 1 0 0 0 0" ;;
    disc_kept)   di="5970 412 3 1 3 1 6 1 6 6" ;;
    disc_tookbars) di="5970 412 3 1 3 1 6 1 0 0" ;;
    bar_noise)   ba="6010 412 3 1 3 1 6 1 6 0" ;;
    union_over)  no="6100 0 3 0 0 0 0 0 0 0" ;;
    notext)      t="4200 412 3 1 3 1 6 1 6 6" ;;
    nochart)     ch="5400 412 3 1 3 1 6 1 6 6" ;;
    noscreen)    a="6000 0 0 0 0 0 0 0 0 0"; t="6000 0 0 0 0 0 0 0 0 0"
                 ch="6000 0 0 0 0 0 0 0 0 0"; sh="6000 0 0 0 0 0 0 0 0 0"
                 fi="6000 0 0 0 0 0 0 0 0 0"; cr="6000 0 0 0 0 0 0 0 0 0"
                 ro="6000 0 0 0 0 0 0 0 0 0"; cl="6000 0 0 0 0 0 0 0 0 0"
                 ag="6000 0 0 0 0 0 0 0 0 0" ;;
    negative)    t="6600 0 3 1 3 1 6 1 6 6" ;;
    drift)       ag="8400 412 3 1 3 1 6 1 6 6" ;;
  esac
  line all_on     0   1 $a
  line text_off   1   1 $t
  line chart_off  16  1 $ch
  line shadow_off 0   3 $sh
  line fill_off   32  1 $fi
  line chrome_off 64  1 $cr
  line rows_off   128 1 $ro
  line clear_off  256 1 $cl
  line disc_off   512 1 $di
  line bar_off    1024 1 $ba
  line all_off    2033 3 $no
  line all_on_again 0 1 $ag
}

# 1. a good output: the nine classes come out of the frame and the residual is what is left.
good > "$D/good.txt"
case_ "a good split is accepted and its nine costs and residual come out" "$D/good.txt" ok \
  'text_us=1800 chart_us=600 composite_us=3000 fill_us=200 chrome_us=250 rows_us=40 disc_us=30 bar_us=7 clear_us=10 residual_us=100 below_resolution=none named_us=5900'

# 2. a missing run, one of the four new ones
good | grep -v 'rows_off' > "$D/missing.txt"
case_ "a missing run is refused, not subtracted from nothing" "$D/missing.txt" refuse \
  'printed no line for rows_off'

# 3. the text switch did not switch text
good notext > "$D/notext.txt"
case_ "text still drawn with bit 1 set is refused" "$D/notext.txt" refuse \
  'does not switch text'

# 4. the counters saw no screen (the switches compiled out, or the wrong screen)
good noscreen > "$D/noscreen.txt"
case_ "a screen the counters did not see is refused" "$D/noscreen.txt" refuse \
  'not seeing the screen'

# 5. switching text off made the frame slower
good negative > "$D/negative.txt"
case_ "a negative cost is refused" "$D/negative.txt" refuse \
  'cannot be a cost of text'

# 6. the repeat moved 40%, well past the 10% limit
good drift > "$D/drift.txt"
case_ "a repeat that moved 40% is refused" "$D/drift.txt" refuse \
  'machine.s mood'

# 7. the chart switch did not switch the chart
good nochart > "$D/nochart.txt"
case_ "the chart still drawn with bit 16 set is refused" "$D/nochart.txt" refuse \
  'does not switch the chart'

# 8. the fill switch left the fills in
good fill_kept > "$D/fillkept.txt"
case_ "fills still drawn with bit 32 set is refused" "$D/fillkept.txt" refuse \
  'does not switch fill'

# 9. bit 32 took the whole card, not just its fill: no card was drawn at all, so the delta is not the fill
good fill_nocard > "$D/fillnocard.txt"
case_ "fill_off that drew no card at all is refused" "$D/fillnocard.txt" refuse \
  'bit 32 removed the whole card'

# 10. the rows switch left the rows in
good rows_kept > "$D/rowskept.txt"
case_ "rows still drawn with bit 128 set is refused" "$D/rowskept.txt" refuse \
  'does not switch rows'

# 11. a class that drew nothing on this screen has no cost to find: its delta would be noise
good rows_zero > "$D/rowszero.txt"
case_ "a class the screen never drew is refused rather than priced" "$D/rowszero.txt" refuse \
  'would price noise as rows'

# 12. a class delta larger than the union of all the classes: switching one thing off removed more than
#     switching everything off, which cannot be true of the same frame
good class_gt_union > "$D/gtunion.txt"
case_ "a class bigger than the union is refused" "$D/gtunion.txt" refuse \
  'removes more than switching everything off'

# 13. the disc's switch left the disc in
good disc_kept > "$D/disckept.txt"
case_ "discs still drawn with bit 512 set is refused" "$D/disckept.txt" refuse \
  'does not switch disc'

# 14. the disc's switch took the share bars with it, so its delta is both drawings
good disc_tookbars > "$D/disctookbars.txt"
case_ "disc_off that also removed the bars is refused" "$D/disctookbars.txt" refuse \
  'bit 512 took the bars with it'

# 15. a class that came out slightly negative: below what this run can resolve, so it is printed as 0
#     and named, not turned into a refusal of the other eight and not printed as a negative cost
good bar_noise > "$D/barnoise.txt"
case_ "a class inside the noise floor is printed as 0 and named" "$D/barnoise.txt" ok \
  'bar_us=0 clear_us=10 residual_us=100 below_resolution=bar'

# 16. the all-off configuration still drew one of the classes, so it is not the union
good union_drew > "$D/uniondrew.txt"
case_ "an all_off that still drew a class is refused" "$D/uniondrew.txt" refuse \
  'not the union of the classes'

# 17. the all-off configuration came out below zero
good union_over > "$D/unionover.txt"
case_ "a residual larger than the frame is refused" "$D/unionover.txt" refuse \
  'cannot be what is left of it'

# 13. the prof_on line missing entirely is the bench's own grep, not this parser, but an output with no
#     split lines at all still has to be refused here rather than crash.
echo "masrofy splitframe prof_on 0 font_ok 1" > "$D/empty.txt"
case_ "an output with no runs at all is refused" "$D/empty.txt" refuse \
  'printed no line for all_on'

echo
echo "split-summary: $ran ran, expected 18, $failed failed"
[ "$failed" -eq 0 ] || exit 1
