#!/bin/sh
# The visual gate, and the proof that each part of it can go red.
#
#   sh apps/tools/gate.sh [capture.png]
#
# Three checks, each with a case that must fail:
#   1. the capture harness refuses to pick a device pixel ratio for you
#   2. a picture with a low-contrast element is refused, and a picture without one passes
#   3. a program that draws with the bitmap fallback without saying so is refused, and one that
#      does not call it passes
#
# With no argument it uses the focus captures already in /downloads.
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
GATE="apps/tools/visual-gate.mjs"
CAPTURE=${1:-/downloads/focus-1-ready-dpr3.png}
WORK=${VISUAL_GATE_WORK:-/tmp/visual-gate}
mkdir -p "$WORK"
fails=0

echo "== 1. the capture harness refuses to choose a ratio"
if node apps/focus/page.mjs "$WORK" file:///tmp/none.html 2>"$WORK/dpr.log"; then
  echo "   FAIL: page.mjs ran with no dpr"; fails=$((fails + 1))
else
  echo "   ok: exit $? - $(head -1 "$WORK/dpr.log")"
fi
if node apps/focus/page.mjs "$WORK" file:///tmp/none.html 1 2>&1 | grep -q 'NOT what a phone shows'; then
  echo "   ok: a DPR 1 capture says it is a desktop browser"
else
  echo "   FAIL: a DPR 1 capture did not say so"; fails=$((fails + 1))
fi

echo "== 2. contrast: a low-contrast element is refused"
node apps/tools/make-fixture.mjs "$WORK/low-contrast.png" >/dev/null
if node "$GATE" contrast "$WORK/low-contrast.png" >"$WORK/low.log" 2>&1; then
  echo "   FAIL: the low-contrast fixture passed"; cat "$WORK/low.log" | sed 's/^/   /'; fails=$((fails + 1))
else
  echo "   ok: refused - $(grep -c FAIL "$WORK/low.log") colour(s) under the floor, #232b44 at $(grep '#232b44' "$WORK/low.log" | sed 's/.*  \([0-9.]*\):1.*/\1/')"
fi
echo "== 2b. contrast: the real capture passes, with every ratio printed"
if node "$GATE" contrast "$CAPTURE" --graphics='#55659a,#5b6aa3,#2f6df6' >"$WORK/real.log" 2>&1; then
  sed -n '2,9p' "$WORK/real.log" | sed 's/^/   /'
else
  echo "   FAIL: the real capture is under a floor"; sed 's/^/   /' "$WORK/real.log"; fails=$((fails + 1))
fi

echo "== 3. text path: an undeclared bitmap call is refused"
cat > "$WORK/bad.ruu" <<'RUU'
import gfx;
fn main() {
  var c = gfx::new_canvas(10, 10);
  gfx::draw_text_bitmap(&mut c, "hi", 0, 0, 1, gfx::rgb(255, 255, 255));
}
RUU
if node "$GATE" text-path "$WORK/bad.ruu" >"$WORK/tp-bad.log" 2>&1; then
  echo "   FAIL: an undeclared bitmap call passed"; fails=$((fails + 1))
else
  echo "   ok: refused - $(grep -m1 'does not say so' "$WORK/tp-bad.log" | sed 's/^[^:]*:[0-9]*: //')"
fi
cat > "$WORK/good.ruu" <<'RUU'
import gfx;
fn main() {
  var c = gfx::new_canvas(10, 10);
  // bitmap: a 5x7 readout is the point of this program
  gfx::draw_text_bitmap(&mut c, "hi", 0, 0, 1, gfx::rgb(255, 255, 255));
}
RUU
if node "$GATE" text-path "$WORK/good.ruu" >"$WORK/tp-good.log" 2>&1; then
  echo "   ok: a declared call passes - $(tail -1 "$WORK/tp-good.log")"
else
  echo "   FAIL: a declared call was refused"; fails=$((fails + 1))
fi
echo "== 3b. text path: the applications"
if node "$GATE" text-path apps/focus/focus.ruu apps/logstat/logstat.ruu apps/probe/probe.ruu apps/zpack/zpack.ruu apps/tally/main.ruu >"$WORK/tp-apps.log" 2>&1; then
  tail -1 "$WORK/tp-apps.log" | sed 's/^/   /'
else
  echo "   FAIL: an application draws bitmap text without saying so"; sed 's/^/   /' "$WORK/tp-apps.log"; fails=$((fails + 1))
fi

echo
if [ "$fails" -gt 0 ]; then
  echo "visual gate: $fails check(s) FAILED"
  exit 1
fi
echo "visual gate: PASS (3 checks, each with a case that goes red)"
