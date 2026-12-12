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
# frame N PAINT BLIT BUILD_MS MASK_MS BLUR_MS [BUILDS] [BLITCALLS BLITBYTES] [SURFSETS SURFWINS] [TEXSPEC US]
# The counters are optional so the cases written before them still craft the frames they meant; a case
# that carries them is a case the assertion about them applies to, and one that does not is a log from
# before the instrument, which the summary has to notice rather than pass or fail.
frame() {
  local up="" sf=""
  if [ -n "${8:-}" ]; then up=" blitcalls $8 blitbytes $9"; fi
  if [ -n "${10:-}" ]; then sf=" surfsets $10 surfwins ${11:-0}"; fi
  if [ -n "${12:-}" ]; then sf="$sf blitsplit builds ${17:-0}/${18:-0} setup ${12:-0} texspec ${13:-0} upload ${14:-0} draw ${15:-0} swap ${16:-0}"; fi
  # surfwin_w/surfwin_h, the size of the window the wrapper last handed over, on the frame line from
  # 48934216793 on. A case that carries them is a case the ordering assertion applies to.
  if [ -n "${19:-}" ]; then sf="$sf surfwin_w ${19:-0} surfwin_h ${20:-0}"; fi
  printf '12-10 08:32:58.903  2069  2194 I ruu     : masrofy perf input 0 paint %s blit %s frame %s t 0 shadow hits=9 builds=%s entries=7 build_ms=%s mask_ms=%s blur_ms=%s%s%s screen 0\n' \
    "$2" "$3" "$1" "${7:-12}" "$4" "$5" "$6" "$up" "$sf"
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

# 8. the shape run 48622398417 logged once the double regeneration is gone: one change, two frames, and
#    the app going idle after them. builds does not move, so no mask was rebuilt: the cost is the repaint,
#    and it is priced against the frames before the change because there is no settled frame after it.
{ baseline
  regen 3 1080x2063 687 6
  frame 319 192 58 429 45 377
  frame 320 216 75 429 45 377
} > "$D/resume.txt"
case_ "a change the app went idle after is priced against the frames before it" "$D/resume.txt" ok \
  'regens 1 .*frames_after 2 first_paint 192 first_blit 58 build_delta_ms 0.*settled 0 total_paint_ms 541'

# 9. the shape run 48622398417 actually logged on the delivered build: two regenerations with ONE
#    window behind them. The second one is the runtime answering its own bring-up, so it is a defect and
#    not a cost, and the summary has to refuse it rather than price the pair.
{ baseline
  regen 3 1080x2063 687 6
  frame 319 192 58 429 45 377 12 1 8912160 2 1
  regen 5 1080x2063 687 5
  frame 320 216 75 429 45 377 12 2 17824320 2 1
} > "$D/twice.txt"
case_ "a second regeneration with no window behind it is refused" "$D/twice.txt" refuse \
  'regenerated with no window handed to it'

# 14. two regenerations with a window behind each: a pause and resume that really did hand over two
#     windows is correct behaviour and has to stay green, which is why the assertion is on the wrapper's
#     counter and not on the number of regenerations.
{ baseline
  regen 3 1080x2063 687 6
  frame 319 192 58 429 45 377 12 1 8912160 2 1
  regen 5 1080x2063 687 5
  frame 320 216 75 429 45 377 12 2 17824320 3 2
} > "$D/twowin.txt"
case_ "two regenerations with two windows behind them are accepted" "$D/twowin.txt" ok \
  'regens 2 '

# 10. the upload, counted, on a change that did the right thing: two frames, two uploads, one canvas each
#     (1080x2138 is 9236160 bytes). This is the reading every surface change should produce.
CANVAS=9236160
{ baseline
  regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377 12 1 "$CANVAS" 2 1
  frame 104 116 16 1394 45 377 12 2 "$(( CANVAS * 2 ))" 2 1
} > "$D/upgood.txt"
case_ "one canvas uploaded per frame is accepted" "$D/upgood.txt" ok \
  'change 1 uploaded 18472320 bytes in 2 call(s).*2.00 canvas(es)'

# 11. the same change with every frame uploaded twice: four calls over two frames. That is the double
#     work, whatever the millisecond figure says.
{ baseline
  regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377 12 2 "$(( CANVAS * 2 ))" 2 1
  frame 104 116 16 1394 45 377 12 4 "$(( CANVAS * 4 ))" 2 1
} > "$D/updouble.txt"
case_ "two uploads for one frame are refused" "$D/updouble.txt" refuse \
  'uploaded the canvas 4 times over 2 frame'

# 12. one call that carried two canvases of bytes: the same pixels up twice inside one call.
{ baseline
  regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377 12 1 "$(( CANVAS * 2 ))" 2 1
} > "$D/upbytes.txt"
case_ "more than one canvas per frame in bytes is refused" "$D/upbytes.txt" refuse \
  'more than one canvas per frame'

# 13. counters wired but nothing uploaded after the surface changed: a regenerated canvas cannot do that,
#     so the instrument is not reading the present.
{ baseline
  regen 5 1080x2138 712 3
  frame 103 1062 39 1394 45 377 12 0 0 2 1
} > "$D/upnone.txt"
case_ "a change that uploaded nothing is refused" "$D/upnone.txt" refuse \
  'uploaded nothing after the surface changed'

# 15. the blit's own split, in the same frame as the bytes: one canvas up at a rate the run can quote.
#     8912160 bytes over 20000 us of upload+swap is 445.6 MB/s.
{ baseline
  regen 5 1080x2063 687 6
  frame 103 400 180 1394 45 377 12 1 8912160 2 1 150000 100 18000 40 2000 2 2
} > "$D/split.txt"
case_ "the blit split is printed with the rate it ran at" "$D/split.txt" ok \
  'blit split on its first frame: the blit program was built 2 time(s) inside this blit (2 in the run), setup 150000 us, texspec 100 us, upload 18000 us, draw 40 us, swap 2000 us, parts 170140 us against the frame.s blit field 180000 us (94 per cent); 8912160 bytes over 20000 us of upload+swap is 445.6 MB/s'

# 16. the same frame with no split on the line: the rate is unrecorded, and the summary says so rather
#     than dividing by zero and printing a number.
{ baseline
  regen 5 1080x2063 687 6
  frame 103 400 180 1394 45 377 12 1 8912160 2 1
} > "$D/nosplit.txt"
case_ "a frame with no blit split prints no rate" "$D/nosplit.txt" ok 'regens 1 '

# 17. a surface that comes back at the size the canvas already has: the change charges no canvas call,
#     the first frame after it paints nothing because it presents the frame already in the buffer, and
#     the frame after that is the repaint. The summary has to price that shape instead of refusing it.
keep() { # gen dims logical
  printf '12-10 08:32:58.661  2069  2194 I ruu     : masrofy surface_regen %s %s logical %s canvas_call_ms 0 canvas kept\n' \
    "$1" "$2" "$3"
}
{ baseline
  keep 5 1080x2138 712
  frame 103 0 138 429 45 377
  frame 104 116 16 429 45 377
  frame 105 116 16 429 45 377
} > "$D/keep.txt"
case_ "a change that kept the canvas is priced as a present, not a rebuild" "$D/keep.txt" ok \
  'canvas_call_ms 0 canvas kept .*first_paint 0 first_blit 138'

# 18. and the pair has to agree: a line that says the canvas was kept while charging for the call is
#     two fields contradicting each other, which is the shape of every instrument defect this lane has
#     found, so it is refused rather than priced.
{ baseline
  printf '12-10 08:32:58.661  2069  2194 I ruu     : masrofy surface_regen 5 1080x2138 logical 712 canvas_call_ms 41 canvas kept\n'
  frame 103 0 138 429 45 377
  frame 104 116 16 429 45 377
} > "$D/keeplie.txt"
case_ "a change that says kept while charging a canvas call is refused" "$D/keeplie.txt" refuse \
  'says the canvas was kept and charges 41 ms'

# framew N PAINT BLIT BUILD_MS MASK_MS BLUR_MS SURFSETS SURFWINS BLITCALLS BLITBYTES WINW WINH
# A frame that carries the wrapper's surface counters and the size of the window it last handed over.
# blitcalls and blitbytes are CUMULATIVE, as the app prints them, so a case has to give them the way the
# app would: the same value on the frames before the change, and one call and one canvas more after it.
framew() {
  frame "$1" "$2" "$3" "$4" "$5" "$6" 12 "$9" "${10}" "$7" "$8" "" 0 0 0 0 0 0 "${11}" "${12}"
}

# 19. THE DEFECT THE ORDERING ASSERTION EXISTS FOR, and the case the old count could not see: the app
#     regenerated at the size it already had, while the wrapper had already handed over the new window.
#     dims is the OLD window and the first frame after the change carries the NEW one, so the app drew
#     into a stale surface. Two windows behind one regeneration, which is also the shape a correct
#     resize produces - that is exactly why a count of windows could never separate the two.
{ framew 100 116 16 429 45 377 1 1 1 8912160 1080 2063
  framew 101 116 16 429 45 377 1 1 1 8912160 1080 2063
  framew 102 117 15 429 45 377 1 1 1 8912160 1080 2063
  regen 5 1080x2063 687 6
  framew 103 400 180 1394 45 377 3 3 2 17824320 720 1323
} > "$D/stale.txt"
case_ "a regeneration at the previous window's size is refused" "$D/stale.txt" refuse \
  'regenerated at 1080x2063 while the window the wrapper had handed over is 720x1323'

# 20. the same two windows and one regeneration, on a log that says which window they were: the app
#     regenerated at 720x1323 and the window it was handed is 720x1323, so it answered the newest window
#     and this is the shape run 48934216793 logged on all three resize cases. Accepted, where the count
#     check refused it.
{ framew 100 116 16 429 45 377 1 1 1 8912160 1080 2063
  framew 101 116 16 429 45 377 1 1 1 8912160 1080 2063
  framew 102 117 15 429 45 377 1 1 1 8912160 1080 2063
  regen 5 720x1323 661 124
  framew 103 400 180 1394 45 377 3 3 2 12722400 720 1323
} > "$D/resize.txt"
case_ "a regeneration at the new window's size is accepted with two windows behind it" "$D/resize.txt" ok \
  'regenerated at 720x1323, which is the size of the window the wrapper had handed over'

# 21. a log with the wrapper's counters and no window size - a build from before the field - still has to
#     be refused when it hands over more than one window, because a check that cannot run must not go
#     green. It names the field it is missing instead of asserting an ordering it cannot see.
{ baseline
  regen 5 1080x2138 712 3
  frame 103 400 180 1394 45 377 12 1 "$CANVAS" 3 2
} > "$D/twowinold.txt"
case_ "more than one window with no window size in the log is still refused" "$D/twowinold.txt" refuse \
  'does not carry the size of the window it handed over'

echo
echo "regen-summary: $ran ran, expected 21, $failed failed"
[ "$failed" -eq 0 ] || exit 1
