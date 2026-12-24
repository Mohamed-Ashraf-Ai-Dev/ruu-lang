#!/bin/sh
# The visual gate, and the proof that each part of it can go red.
#
#   sh apps/tools/gate.sh [capture.png]
#
# Five checks, each with a case that must fail:
#   1. the capture harness refuses to pick a device pixel ratio for you
#   2. a picture with a low-contrast element is refused, and a picture without one passes
#   3. a program that draws with the bitmap fallback without saying so is refused, and one that
#      does not call it passes
#   4. an app that claims real type fails when the font layer fell back to the bitmap
#   5. a word on a filled pill is measured against the pill, not against the page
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
pending=0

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

echo "== 4. type path at run time: an app that claims real type fails when the bitmap was used"
# font::bitmap_fallbacks() is the counter the font layer gained with the silence fix
# (scratch/gate-silence-r2 at ddb950dd). Until it is in the tree, the same program is built against
# a stub so both directions of the assertion are still proved.
export RUU_ZIG=${RUU_ZIG:-$(command -v zig || true)}
if [ -z "$RUU_ZIG" ]; then
  echo "   PENDING: no zig on this machine, so the check cannot build"
  pending=$((pending + 1))
elif rg -q 'pub fn bitmap_fallbacks' compiler/stdruu/font.ruu; then
  ROOTS="--module-root=engine/gpu --module-root=apps/tally"
  echo "   font::bitmap_fallbacks is in this tree"
  node bin/ruu.js build apps/tools/type-path.ruu --backend=llvm $ROOTS --cap=args --out="$WORK/tp" >/dev/null 2>&1
  if "$WORK/tp/program" face >"$WORK/tp-face.log" 2>&1; then
    echo "   ok: a loaded face draws with no fallback - $(tail -1 "$WORK/tp-face.log")"
  else
    echo "   FAIL: a loaded face reported a fallback"; sed 's/^/   /' "$WORK/tp-face.log"; fails=$((fails + 1))
  fi
  # The program is its own assertion: it exits 0 when the fallback WAS reported, and non-zero when
  # the counter stayed at zero. The stub branch below has this the other way round on purpose,
  # because a stub that always answers 0 makes the program's own check fail - which is the case
  # this line would be blind to if it only ever looked at the exit code.
  if "$WORK/tp/program" noface >"$WORK/tp-noface.log" 2>&1; then
    echo "   ok: drawing with no face is reported - $(grep -o 'fallbacks [0-9]*' "$WORK/tp-noface.log" | head -1)"
  else
    echo "   FAIL: drawing with no face was not reported as a fallback"; sed 's/^/   /' "$WORK/tp-noface.log"; fails=$((fails + 1))
  fi
else
  echo "   PENDING: font::bitmap_fallbacks is not in this tree (needs ddb950dd); building against a stub"
  pending=$((pending + 1))
  mkdir -p "$WORK/stub0" "$WORK/stub1"
  cat compiler/stdruu/font.ruu > "$WORK/stub0/font.ruu"
  printf '\n// gate stub: the real counter lands with ddb950dd\npub fn bitmap_fallbacks() -> int64 { return 0; }\n' >> "$WORK/stub0/font.ruu"
  cat compiler/stdruu/font.ruu > "$WORK/stub1/font.ruu"
  printf '\n// gate stub: the real counter lands with ddb950dd\npub fn bitmap_fallbacks() -> int64 { return 1; }\n' >> "$WORK/stub1/font.ruu"
  for n in 0 1; do
    node bin/ruu.js build apps/tools/type-path.ruu --backend=llvm --module-root="$WORK/stub$n" --module-root=engine/gpu --module-root=apps/tally --cap=args --out="$WORK/tp$n" >/dev/null 2>&1
  done
  # counter 0: a claimed face must pass, and a deliberate no-face must be refused
  if "$WORK/tp0/program" face >"$WORK/tp0-face.log" 2>&1; then
    echo "   ok: counter 0 with a loaded face passes - $(tail -1 "$WORK/tp0-face.log")"
  else
    echo "   FAIL: counter 0 with a loaded face failed"; sed 's/^/   /' "$WORK/tp0-face.log"; fails=$((fails + 1))
  fi
  if "$WORK/tp0/program" noface >"$WORK/tp0-noface.log" 2>&1; then
    echo "   FAIL: counter 0 did not refuse a deliberate no-face draw"; fails=$((fails + 1))
  else
    echo "   ok: counter 0 refuses the no-face case - $(grep -o 'type_path::[a-z_]*' "$WORK/tp0-noface.log" | head -1)"
  fi
  # counter 1: the same claimed face must now fail, which is the case the source rule cannot see
  if "$WORK/tp1/program" face >"$WORK/tp1-face.log" 2>&1; then
    echo "   FAIL: counter 1 still passed a claimed face"; fails=$((fails + 1))
  else
    echo "   ok: counter 1 fails a claimed face - $(grep -o 'type_path::[a-z_]*' "$WORK/tp1-face.log" | head -1)"
  fi
  if "$WORK/tp1/program" noface >"$WORK/tp1-noface.log" 2>&1; then
    echo "   ok: counter 1 passes the deliberate no-face case - $(tail -1 "$WORK/tp1-noface.log")"
  else
    echo "   FAIL: counter 1 refused the deliberate no-face case"; fails=$((fails + 1))
  fi
fi

echo "== 5. label on fill: a word on a filled pill is measured against the pill, not the page"
node apps/tools/make-chip-fixture.mjs "$WORK/chip-bad.png" "$WORK/chip-good.png" >/dev/null
if node "$GATE" label-on-fill "$WORK/chip-good.png" >"$WORK/chip-good.log" 2>&1; then
  echo "   ok: #121212 on #66A3FF passes - $(grep -o '#121212 on #66a3ff *[0-9.]*:1' "$WORK/chip-good.log" | head -1)"
else
  echo "   FAIL: the legible chip was refused"; sed 's/^/   /' "$WORK/chip-good.log"; fails=$((fails + 1))
fi
if node "$GATE" label-on-fill "$WORK/chip-bad.png" >"$WORK/chip-bad.log" 2>&1; then
  echo "   FAIL: the illegible chip passed"; fails=$((fails + 1))
else
  echo "   ok: refused - $(grep -o '#ffffff on #66a3ff *[0-9.]*:1 *[0-9]* px, run [0-9]* px (mean [0-9.]*) *FAIL' "$WORK/chip-bad.log" | head -1)"
fi
echo "== 5b. label on fill: the device captures"
for shot in list detail dark; do
  f="${CAPTURES:-/downloads}/raf2-$shot-1080x2400.png"
  [ -f "$f" ] || f="$WORK/$shot.png"
  if [ ! -f "$f" ]; then echo "   PENDING: no raf2-$shot capture in ${CAPTURES:-/downloads}"; pending=$((pending + 1)); continue; fi
  if node "$GATE" label-on-fill "$f" >"$WORK/lof-$shot.log" 2>&1; then
    echo "   ok: $shot - $(tail -1 "$WORK/lof-$shot.log")"
  else
    echo "   FAIL: $shot - $(grep FAIL "$WORK/lof-$shot.log" | head -1)"; fails=$((fails + 1))
  fi
done

echo "== 5c. separators: a line is measured against the page, at the floor a line has"
node apps/tools/make-chip-fixture.mjs "$WORK/chip-bad.png" "$WORK/chip-good.png" "$WORK/sep-bad.png" >/dev/null
if node "$GATE" separator "$WORK/sep-bad.png" --fg='#dddfe4' --bg='#f7f8fa' --floor=1.6 >"$WORK/sep-bad.log" 2>&1; then
  echo "   FAIL: the old 1.25:1 line passed a 1.6 floor"; fails=$((fails + 1))
else
  echo "   ok: refused - $(sed -n '2p' "$WORK/sep-bad.log" | sed 's/^ *//')"
fi
for pair in "list:#c0c5cf:#f7f8fa:1.6" "dark:#45484e:#121212:2.0"; do
  shot=${pair%%:*}; rest=${pair#*:}
  fg=${rest%%:*}; rest=${rest#*:}
  bg=${rest%%:*}; floor=${rest#*:}
  f="${CAPTURES:-/downloads}/raf2-$shot-1080x2400.png"
  if [ ! -f "$f" ]; then echo "   PENDING: no raf2-$shot capture in ${CAPTURES:-/downloads}"; pending=$((pending + 1)); continue; fi
  if node "$GATE" separator "$f" --fg="$fg" --bg="$bg" --floor="$floor" >"$WORK/sep-$shot.log" 2>&1; then
    echo "   ok: $shot - $(sed -n '2p' "$WORK/sep-$shot.log" | sed 's/^ *//')"
  else
    echo "   FAIL: $shot - $(sed -n '2p' "$WORK/sep-$shot.log" | sed 's/^ *//')"; fails=$((fails + 1))
  fi
done

echo
if [ "$fails" -gt 0 ]; then
  echo "visual gate: $fails check(s) FAILED"
  exit 1
fi
if [ "$pending" -gt 0 ]; then
  echo "visual gate: the checks that could run passed; $pending pending (see above - pending is not a pass)"
  exit 0
fi
echo "visual gate: PASS (5 checks, each with a case that goes red)"
