#!/bin/bash
# The monogram disc's interior run, proven on one runner: the same pixels, and a real cost.
#
# Why this shape. Two builds are never compared on this rig for a timing number, and one absolute number
# from one run is not a measurement: the same surface-change case read paint 192, 216 and 329 ms on the
# same APK across three emulator runs. So the old algorithm lives INSIDE the timing fixture
# (examples/masrofy/discspan.ruu), both paths run in the same process round by round, and the only thing
# that changes between them is which code draws the disc.
#
# The pixels cannot be compared inside one program: on the llvm seam every canvas is the one framebuffer
# (new_canvas_scaled calls ruu_gfx_fb_init and px_get reads it), so two canvases are one memory and the
# comparison reads clean whatever the code does. The first version of this harness did that and its own
# control passed. So the pixels are compared the way the glow was: two builds, a PPM each, and cmp.
#
#   discppm            the six monograms plus the other branches of the function, in head and in base
#   discppm_offalpha   the CONTROL: the same discs at alpha 47 instead of 46, which moves every blended
#                      pixel by about one level. If cmp cannot see that, cmp cannot see anything.
#
# The tree to compare against also runs the timing fixture as a control: there the new path IS the old
# code, so its ratio has to come out at about 1000 permille. A fixture that reports a large win on a tree
# with no fix is measuring itself, and this refuses that.
#
# The fifth assertion is a count, not a time. The host shim counts seam crossings (ruu_gfx_fb_cx*), and
# the head tree's fixture prints them for one draw of each path, so the SHAPE of the fix is checked on
# the same runner in the same run: the span path must issue span calls, the per-pixel path must issue
# none, and the span path's total crossings must be a fraction of the per-pixel path's. A millisecond
# figure on this rig is a range; a crossing count is not, which is why the shape is asserted and the
# timing only priced. The base tree has no counting code, so this one is the head's own.
#
# The last two assertions are the chart's bars rather than the disc: five of the six bars are drawn at
# alpha 120, and before the same port they fell to the per-pixel scan. barspan.ruu counts them, so the
# question the record could not answer - whether that class is closed - is answered by a count.
#
# Usage: disc-span-ab.sh <head-root> <base-root>
set -uo pipefail

head=${1:?usage: disc-span-ab.sh <head-root> <base-root>}
base=${2:?usage: disc-span-ab.sh <head-root> <base-root>}
ran=0
failed=0

pass() { ran=$(( ran + 1 )); echo "PASS disc-span: $1"; }
deny() { ran=$(( ran + 1 )); failed=$(( failed + 1 )); echo "::error::disc-span: $1"; }

SHIM=$(cd "$head" && node --input-type=module -e "import {hostShim} from './tests/_shim.js'; const s=hostShim(); if(!s) process.exit(3); console.log(s)" 2>/dev/null)
[ -n "${SHIM:-}" ] || { echo "::error::disc-span: no host shim: zig is not on this runner, so nothing was measured"; exit 1; }

build_run() { # root, source file, output file -> builds and runs it, the program's stdout in the output file
  local root=$1 src=$2 out=$3 d
  d=/tmp/discspan-$(basename "$root")-$(basename "$src" .ruu)
  mkdir -p "$d"
  if [ ! -f "$root/examples/masrofy/$src" ]; then
    echo "::error::disc-span: no examples/masrofy/$src in $root, so this tree cannot be measured"
    return 1
  fi
  ( cd "$root" && node bin/ruu.js build "examples/masrofy/$src" --backend=llvm \
      --module-root=engine/gpu --link="$SHIM" --fs-root=. --out="$d" ) > "$d/build.log" 2>&1 \
    || { tail -20 "$d/build.log"; echo "::error::disc-span: the host build of $src in $root failed"; return 1; }
  "$d/program" > "$out" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::disc-span: $src in $root exited non-zero"; return 1; }
  return 0
}

echo "== disc-span: head tree $(cd "$head" && git rev-parse HEAD 2>/dev/null || echo unknown), base tree $(cd "$base" && git rev-parse HEAD 2>/dev/null || echo unknown)"

# ---- pixels: two builds, one PPM each, cmp ----
if build_run "$head" discppm.ruu /tmp/disc-head.ppm && build_run "$base" discppm.ruu /tmp/disc-base.ppm \
   && build_run "$head" discppm_offalpha.ruu /tmp/disc-control.ppm; then
  for f in /tmp/disc-head.ppm /tmp/disc-base.ppm /tmp/disc-control.ppm; do
    if ! head -1 "$f" 2>/dev/null | grep -q '^P3$'; then
      echo "::error::disc-span: $f does not start with a P3 header, so the program printed something other than a picture: $(head -c 80 "$f" 2>/dev/null)"
      : > "$f"
    fi
  done
  if [ -s /tmp/disc-head.ppm ] && [ -s /tmp/disc-base.ppm ] && [ -s /tmp/disc-control.ppm ]; then
    echo "== disc-span: head $(sha256sum /tmp/disc-head.ppm | cut -d' ' -f1) $(wc -c < /tmp/disc-head.ppm) bytes, base $(sha256sum /tmp/disc-base.ppm | cut -d' ' -f1) $(wc -c < /tmp/disc-base.ppm) bytes, control $(sha256sum /tmp/disc-control.ppm | cut -d' ' -f1)"
    if cmp -s /tmp/disc-head.ppm /tmp/disc-base.ppm; then
      pass "the fixed tree and the tree before it render the same pixels, byte for byte, over $(wc -c < /tmp/disc-head.ppm) bytes of PPM"
    else
      deny "the fixed tree and the tree before it differ in $(cmp /tmp/disc-head.ppm /tmp/disc-base.ppm 2>&1 | head -1), so the fix is not pixel-identical"
    fi
    if cmp -s /tmp/disc-head.ppm /tmp/disc-control.ppm; then
      deny "the same discs at alpha 47 instead of 46 compare equal, so this comparison cannot fail and proves nothing"
    else
      pass "the comparison can fail: the same discs one alpha level off differ in $(cmp /tmp/disc-head.ppm /tmp/disc-control.ppm 2>&1 | head -1)"
    fi
  else
    deny "a picture came back empty, so the pixels were not compared"
    deny "a picture came back empty, so the control was not compared"
  fi
else
  deny "the pictures could not be built or run, so the pixels were not compared"
  deny "the pictures could not be built or run, so the control was not compared"
fi

# ---- cost: the two paths in one process, and the tree without the fix as the control ----
cost_line() { grep '^discspan cost ' "$1" | head -1; }
if build_run "$head" discspan.ruu /tmp/disc-head.txt; then
  echo "== disc-span: head $(cost_line /tmp/disc-head.txt)"
  grep '^::error::discspan' /tmp/disc-head.txt && deny "the fixture refused its own cost measurement in the head tree"
  ratio=$(cost_line /tmp/disc-head.txt | sed -n 's/.* ratio_permille \([0-9][0-9]*\).*/\1/p')
  new_us=$(cost_line /tmp/disc-head.txt | sed -n 's/.* new_us_per_draw \([0-9][0-9]*\).*/\1/p')
  old_us=$(cost_line /tmp/disc-head.txt | sed -n 's/.* old_us_per_draw \([0-9][0-9]*\).*/\1/p')
  if [ -z "$ratio" ]; then
    deny "the head tree printed no ratio_permille, so the two paths were not timed"
  elif [ "$ratio" -lt 500 ]; then
    pass "the span path costs $ratio permille of the per-pixel path on the same runner in the same run ($new_us us against $old_us us per draw of six discs)"
  else
    deny "the span path costs $ratio permille of the per-pixel path, which is not the saving the fix exists for ($new_us us against $old_us us)"
  fi
else
  deny "the head tree could not be timed, so there is no cost number"
fi

if build_run "$base" discspan.ruu /tmp/disc-base.txt; then
  echo "== disc-span: base $(cost_line /tmp/disc-base.txt)"
  ratio=$(cost_line /tmp/disc-base.txt | sed -n 's/.* ratio_permille \([0-9][0-9]*\).*/\1/p')
  if [ -z "$ratio" ]; then
    deny "the control tree printed no ratio_permille, so it cannot show the fixture measures the fix rather than itself"
  elif [ "$ratio" -ge 700 ] && [ "$ratio" -le 1400 ]; then
    pass "the control tree, which has no fix, reads $ratio permille: the fixture finds no win where there is none"
  else
    deny "the control tree, which has no fix, reads $ratio permille, so the fixture manufactures a difference and the head's number means nothing"
  fi
else
  deny "the control tree could not be timed, so nothing shows the fixture measures the fix rather than itself"
fi

# ---- shape: crossings counted, not timed ----
calls_line() { grep '^discspan calls ' "$1" | head -1; }
if [ -s /tmp/disc-head.txt ] && [ -n "$(calls_line /tmp/disc-head.txt)" ]; then
  echo "== disc-span: head $(calls_line /tmp/disc-head.txt)"
  num() { calls_line /tmp/disc-head.txt | sed -n "s/.* $1 \([0-9][0-9]*\).*/\1/p"; }
  nget=$(num new_get); nset=$(num new_set); nrect=$(num new_rect); nspan=$(num new_span); ncalls=$(num new_calls)
  oget=$(num old_get); oset=$(num old_set); orect=$(num old_rect); ospan=$(num old_span); ocalls=$(num old_calls)
  if [ -z "$ncalls" ] || [ -z "$ocalls" ] || [ -z "$nspan" ] || [ -z "$ospan" ]; then
    deny "the fixture printed no crossing counts, so the shape of the fix was not checked"
  elif [ "$nspan" -le 0 ]; then
    deny "the span path issued no span call for a disc (new get $nget set $nset rect $nrect span $nspan), so its interior did not go out as a run"
  elif [ "$ospan" -ne 0 ]; then
    deny "the per-pixel path issued $ospan span calls (old get $oget set $oset rect $orect span $ospan), so it is not the path this fixture prices"
  elif [ "$(( ncalls * 4 ))" -ge "$ocalls" ]; then
    deny "the span path crossed the seam $ncalls times against the per-pixel path's $ocalls, which is not a structural saving"
  else
    pass "the span path crosses the seam $ncalls times against the per-pixel path's $ocalls ($nspan span calls against $ospan, new get $nget set $nset, old get $oget set $oset), which is a shape and not a time"
  fi
else
  deny "the head tree printed no crossing counts, so the shape of the fix was not checked"
fi

# ---- the chart's six bars: are the five translucent ones on the span path ----
# The item this closes had been an unattributed phrase: fill_round_rect_dev formed an interior run
# only for an opaque colour, and five of the chart's six bars are drawn at alpha 120. barspan.ruu
# draws those six bars and the same six through the per-pixel reference and counts the crossings, so
# the answer is a count rather than a claim, and the row rule is asserted exactly: one interior call
# per device row, rect for the opaque bar and span for the translucent ones.
if build_run "$head" barspan.ruu /tmp/bar-head.txt; then
  echo "== disc-span: head $(grep '^barspan calls ' /tmp/bar-head.txt | head -1)"
  echo "== disc-span: head $(grep '^barspan rows ' /tmp/bar-head.txt | head -1)"
  if grep -q '^::error::barspan' /tmp/bar-head.txt; then
    deny "the six-bar fixture refused: $(grep '^::error::barspan' /tmp/bar-head.txt | head -1)"
  else
    pass "the chart's six bars: the alpha-120 bar goes out as spans and the alpha-255 bar keeps the opaque run, so the translucent bars are not in the per-pixel class"
  fi
  bspan=$(grep '^barspan calls ' /tmp/bar-head.txt | sed -n 's/.* new_span \([0-9][0-9]*\).*/\1/p')
  brect=$(grep '^barspan calls ' /tmp/bar-head.txt | sed -n 's/.* new_rect \([0-9][0-9]*\).*/\1/p')
  bcalls=$(grep '^barspan calls ' /tmp/bar-head.txt | sed -n 's/.* new_calls \([0-9][0-9]*\).*/\1/p')
  ocalls=$(grep '^barspan calls ' /tmp/bar-head.txt | sed -n 's/.* old_calls \([0-9][0-9]*\).*/\1/p')
  if [ -z "$bspan" ] || [ -z "$brect" ] || [ -z "$bcalls" ] || [ -z "$ocalls" ]; then
    deny "the six-bar fixture printed no crossing counts, so the bars' shape was not checked"
  elif [ "$(( bcalls * 4 ))" -ge "$ocalls" ]; then
    deny "the six bars cross the seam $bcalls times against the per-pixel path's $ocalls, which is not a span path"
  else
    pass "the six bars cross the seam $bcalls times against the per-pixel path's $ocalls ($bspan span calls for the five translucent bars, $brect rect calls for the selected one)"
  fi
else
  deny "the six-bar fixture could not be built or run, so the bar class was not checked"
  deny "the six-bar fixture could not be built or run, so the bars' crossings were not counted"
fi

echo "disc-span-ab: $ran ran, expected 7, $failed failed"
[ "$ran" -eq 7 ] || { echo "::error::disc-span: only $ran of the 7 assertions ran, so a property went unchecked"; exit 1; }
[ "$failed" -eq 0 ] || exit 1
