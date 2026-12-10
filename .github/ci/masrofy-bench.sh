#!/bin/bash
# The Masrofy frame bench on the host: what one frame of the app's own scene costs, on the same
# 360x780 logical canvas the app draws on, at a named head, on the home screen and on the stats
# screen (the one with the chart).
#
# Why the stats screen is in here: at 10:40 on the build shipped at 10:38 he said the app ran well
# but there is slowness and a visible bit of freezing drawing the chart. A blocks-per-frame number
# on the home scene cannot answer that, so the bench reports wall-clock frame time and the layout
# calls per frame for both screens, and the chart screen is the one that matters.
#
# The method is the subtraction and it is the only method here (see framebench.ruu):
#   build with FRAMES=200 and FRAMES=400, run both under the allocation counter, and
#   (total at 400 - total at 200) / 200 is blocks per frame and the same subtraction on each
#   size= row is that size's share. One N is not a frame number: the LIVE totals include the font,
#   the state and every cache, which are all allocated before the loop.
# Wall-clock frame time is the app's own ms_per_frame from the same run, and layout calls per frame
# is the memo hit+miss delta over the same 200 frames. The memo ms at n=10 is the small-n figure,
# reported separately because it is what a first draw costs.
#
# Usage: masrofy-bench.sh <label> [root] [probe]   (root defaults to the tree this script lives in;
# probe is "require" by default and "skip" for a tree that predates the probe, which is said out loud in
# the log rather than passing silently)
set -uo pipefail

label=${1:?usage: masrofy-bench.sh <label> [root] [probe]}
probe=${3:-require}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=${2:-$(cd "$HERE/../.." && pwd)}
ROOT=$(cd "$ROOT" && pwd) || { echo "::error::$label: no such tree: $ROOT"; exit 1; }
cd "$ROOT" || exit 1

[ -f examples/masrofy/framebench.ruu ] || { echo "::error::$label: no examples/masrofy/framebench.ruu in $ROOT, so this head cannot be benched with this method"; exit 1; }

# The gate that publishes an APK reads this job's state through a jq program in the workflow, and that
# program has been wrong twice: once it printed nothing at all, and once it printed the expression
# instead of the status because the interpolation was written with a doubled backslash. Both times the
# gate waited blind for fifteen minutes. A stubbed gh cannot catch either, because the defect is in the
# program the gate hands to jq, so the program is lifted out of the workflow and run here, on payloads
# whose answers are known. The head tree must carry the test; a comparison tree that predates it says so.
if [ -f tests/delivery-gate-jq.sh ] && [ -f .github/ci/delivery-gate.sh ]; then
  bash tests/delivery-gate-jq.sh .github/ci/delivery-gate.sh \
    || { echo "::error::$label: the delivery gate's jq program does not read a job's status, so the gate would wait blind"; exit 1; }
elif [ "$probe" = "require" ]; then
  echo "::error::$label: head tree, and it has no tests/delivery-gate-jq.sh, so the gate's read was never checked"
  exit 1
else
  echo "== $label: comparison tree (role: skip), no tests/delivery-gate-jq.sh in it, so the gate's read is not checked for this tree - this is a SKIP, not a pass"
fi

SHIM=$(node --input-type=module -e "import {hostShim} from './tests/_shim.js'; const s=hostShim(); if(!s) process.exit(3); console.log(s)" 2>/dev/null)
[ -n "${SHIM:-}" ] || { echo "::error::$label: no host shim: zig is not on this runner, so nothing was measured"; exit 1; }
echo "== $label ($(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)) root $ROOT shim $SHIM"

cc -shared -fPIC -O2 -o /tmp/mtrack_live.so tools/leak/mtrack_live.c -ldl \
  || { echo "::error::$label: could not build the allocation counter tools/leak/mtrack_live.c"; exit 1; }

# One build and one run. Rewrites the frames constant and the screen, and refuses to run when either
# rewrite did not land: a bench that silently measured the wrong scene is worse than no bench.
bench_one() { # screen, frames
  local scr=$1 n=$2 d src
  d=/tmp/fb-$label-$scr-$n
  # Written inside examples/masrofy, not /tmp: framebench.ruu imports its siblings by bare name
  # (import core; import app;), and a copy in /tmp cannot resolve them - the first bench dispatch died
  # on "cannot find module 'core'" for exactly that reason. Same directory as the original, so the
  # module roots are the ones the app itself uses.
  src=$ROOT/examples/masrofy/framebench-bench-$scr-$n.ruu
  rm -rf "$d"; mkdir -p "$d"
  sed -e "s/^  let frames: int64 = [0-9][0-9]*;/  let frames: int64 = $n;/" \
      -e "s/^  a\.screen = [0-9][0-9]*;/  a.screen = $scr;/" \
      examples/masrofy/framebench.ruu > "$src"
  grep -q "^  let frames: int64 = $n;$" "$src" || { echo "::error::$label: the frames constant was not rewritten in framebench.ruu"; return 1; }
  grep -q "^  a\.screen = $scr;$" "$src" || { echo "::error::$label: the screen constant was not rewritten in framebench.ruu"; return 1; }
  node bin/ruu.js build "$src" --backend=llvm --module-root=engine/gpu --link="$SHIM" --fs-root=. --out="$d" > "$d/build.log" 2>&1 \
    || {
      tail -25 "$d/build.log"
      # The comparison tree is a reference, not the thing being delivered: a bench program taken from the head
      # that the older tree cannot build (it may not export what the head's program calls) is a comparison that
      # cannot be made, and it says so. The head's own numbers, which are the deliverable, are unaffected.
      if [ "$probe" = "skip" ]; then
        echo "== $label screen $scr frames $n: this comparison tree cannot build the head's bench program (see above), so the comparison is SKIPPED for it - this is not a pass for it and not a failure of the head"
        return 0
      fi
      echo "::error::$label screen $scr frames $n: the host build failed"
      return 1
    }
  LD_PRELOAD=/tmp/mtrack_live.so "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::$label screen $scr frames $n: the program exited non-zero"; return 1; }
  grep -q 'masrofy framebench' "$d/out.txt" || { cat "$d/out.txt" "$d/err.txt" | tail -10; echo "::error::$label screen $scr frames $n: the program printed no framebench line"; return 1; }
  grep -q 'LIVE total=' "$d/err.txt" || { echo "::error::$label screen $scr frames $n: the allocation counter printed no LIVE line, so nothing was counted"; return 1; }
}

# The fill probe: the span fill against the per-pixel fill, byte for byte, with the coverage counts
# that decide where the band is. It needs no app module, so it builds and runs in seconds and it runs
# first: if the picture is not identical there is no point spending the bench on the numbers.
# Which gfx module file does each program actually read? The app and the probe must resolve the same
# one: a fill fix proved on a copy the app never loads is a green that proves nothing, and a symbol
# that happens to be missing is luck rather than a check. This is the check, and it runs first.
resolve_gfx() {
  node bin/ruu.js check --emit-ir "$1" 2>&1 | grep -oE '[A-Za-z0-9_./-]*gfx[A-Za-z0-9_.-]*\.ruu' | sort -u | tr '\n' ' '
}
assert_same_gfx() {
  local app probe
  app=$(resolve_gfx examples/masrofy/main.ruu)
  probe=$(resolve_gfx examples/masrofy/fillprobe.ruu)
  echo "== $label: gfx the app reads: ${app:-<none>}"
  echo "== $label: gfx the probe reads: ${probe:-<none>}"
  [ -n "$app" ] || { echo "::error::$label: could not resolve which gfx module examples/masrofy/main.ruu reads, so nothing here can say the probe tests the app's code"; return 1; }
  [ "$app" = "$probe" ] || { echo "::error::$label: the app reads gfx from [$app] and the probe from [$probe]: the probe does not test the code the app loads"; return 1; }
  echo "::notice::$label: app and probe resolve the same gfx module: $app"
}
if [ "$probe" = "skip" ]; then
  echo "== $label: no probe in this tree by request, so the gfx resolution check is skipped for it; the app reads $(resolve_gfx examples/masrofy/main.ruu)"
else
  assert_same_gfx || exit 1
fi

# Every host-callable gfx symbol the device env defines has to exist in the host shim, or the next probe that
# needs one fails to build in the middle of a delivery.
#
# THE FIRST VERSION OF THIS CHECKED THE LINK AND THE LINK WAS NOT A CHECK: the control - the same file with
# one name broken - linked anyway on this runner, so a green from it proved nothing. So the guard asks the
# built object for its symbols with nm, which no linker flag can wave through, and the link is kept as a
# second condition because it also proves the shim and a plain C caller agree on the ABI.
run_shim_link_guard() {
  local d=/tmp/sg-$label zc missing
  zc=cc
  if command -v zig >/dev/null 2>&1; then zc="zig cc"; fi
  # The tree to compare against predates the list, so its absence is a skip there and a failure here: the
  # head tree is the one whose shim has to be complete.
  if [ ! -f tests/host_shim_symbols.c ]; then
    # The role decides, not the file's presence: this job benches a head tree and a comparison tree, and only
    # the comparison tree may be older than the list. A head tree without it is a failure, because that is
    # the tree whose shim has to be complete, and a skip there would retire the guard silently.
    if [ "$probe" = "require" ]; then
      echo "::error::$label: head tree, and it has no tests/host_shim_symbols.c, so the host shim's symbols were never checked"
      return 1
    fi
    echo "== $label: comparison tree (role: skip), no tests/host_shim_symbols.c in it, so the host shim's symbols are not checked for this tree - this is a SKIP, not a pass"
    return 0
  fi
  rm -rf "$d"; mkdir -p "$d"
  # The list lives in the test file, so there is one home for it: every extern declaration in it is a name.
  sed -n 's/^extern void \(ruu_gfx_[a-z0-9_]*\)(void);$/\1/p' tests/host_shim_symbols.c | sort -u > "$d/names.txt"
  local n
  n=$(wc -l < "$d/names.txt")
  [ "$n" -ge 50 ] || { echo "::error::$label: the shim symbol list has $n names in it, so the list or its parser is broken"; return 1; }
  nm -g --defined-only "$SHIM" | awk '{print $NF}' | sort -u > "$d/defined.txt"
  missing=$(comm -23 "$d/names.txt" "$d/defined.txt")
  if [ -n "$missing" ]; then
    echo "$missing" | sed 's/^/  missing: /'
    echo "::error::$label: the host shim does not define a gfx symbol the device env defines"
    return 1
  fi
  # -lm is the shim's own sqrtf, not the guard's: the shim object needs the math library at link time.
  $zc -O2 tests/host_shim_symbols.c "$SHIM" -o "$d/guard" -lm > "$d/build.log" 2>&1 \
    || { tail -20 "$d/build.log"; echo "::error::$label: the guard program did not link against the host shim"; return 1; }
  "$d/guard" > "$d/out.txt" 2>&1 || { cat "$d/out.txt"; echo "::error::$label: the shim symbol list did not run"; return 1; }
  cat "$d/out.txt"
  grep -qE "host_shim_symbols linked=$n\$" "$d/out.txt" \
    || { cat "$d/out.txt"; echo "::error::$label: the guard linked $n symbols but did not report $n"; return 1; }
  # The control: a name the object does not define has to be reported missing, or the check above is looking
  # at nothing.
  echo "ruu_gfx_fb_blend_rect_missing" >> "$d/names.txt"
  sort -u -o "$d/names.txt" "$d/names.txt"
  missing=$(comm -23 "$d/names.txt" "$d/defined.txt")
  printf '%s\n' "$missing" | grep -qx "ruu_gfx_fb_blend_rect_missing" \
    || { echo "::error::$label: a symbol the host shim does not define was not reported missing, so the guard above cannot catch one"; return 1; }
  echo "::notice::$label: $n host-callable gfx symbols are defined in the host shim, and a missing one is reported"
}
run_shim_link_guard || exit 1

# The delivery gate's refusal paths, with the bench state stubbed: a gate whose refusal nobody has watched is
# a path we hope about, and this one was already caught waiting quietly while the bench was red.
# The old copy-of-the-gate refusal test is gone: it tested a copy of the gate's case statement, which drifted
# when the gate moved to .github/ci/delivery-gate.sh. tests/delivery-gate-jq.sh now drives the real script.

run_probe() {
  local d=/tmp/fp-$label
  if [ ! -f examples/masrofy/fillprobe.ruu ]; then
    if [ "$probe" = "skip" ]; then
      echo "== $label: no fillprobe.ruu in this tree (it predates the probe), so the picture comparison is skipped for it by request"
      return 0
    fi
    echo "::error::$label: no examples/masrofy/fillprobe.ruu in this tree, so the span fill was never compared with the per-pixel fill"
    return 1
  fi
  rm -rf "$d"; mkdir -p "$d"
  node bin/ruu.js build examples/masrofy/fillprobe.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root=. --out="$d" > "$d/build.log" 2>&1 \
    || { tail -25 "$d/build.log"; echo "::error::$label: the fill probe did not build"; return 1; }
  "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::$label: the fill probe exited non-zero"; return 1; }
  cat "$d/out.txt"
  grep -q 'fillprobe summary fixtures=' "$d/out.txt" || { echo "::error::$label: the fill probe printed no summary line"; return 1; }
  grep -q 'fillprobe summary fixtures=[0-9]* mismatch=0' "$d/out.txt" \
    || { echo "::error::$label: the span fill does not reproduce the per-pixel fill on every fixture"; return 1; }
  echo "::notice::$label: the span fill matches the per-pixel fill on every fixture"
}
run_probe || exit 1

# The native blur against the Ruu blur, on the composited canvas. This is the gate for moving the shadow's
# blur into C: until it prints mismatch=0 on every case, the Android side does not change a line.
run_blur_probe() {
  local d=/tmp/bp-$label
  if [ ! -f examples/masrofy/blurprobe.ruu ]; then
    echo "== $label: no blurprobe.ruu in this tree, so the native blur was not compared with the Ruu blur"
    return 0
  fi
  rm -rf "$d"; mkdir -p "$d"
  node bin/ruu.js build examples/masrofy/blurprobe.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root=. --out="$d" > "$d/build.log" 2>&1 \
    || { tail -25 "$d/build.log"; echo "::error::$label: the blur probe did not build"; return 1; }
  "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::$label: the blur probe exited non-zero"; return 1; }
  cat "$d/out.txt"
  grep -q 'blurprobe summary fixtures=' "$d/out.txt" || { echo "::error::$label: the blur probe printed no summary line"; return 1; }
  grep -q 'blurprobe summary fixtures=[0-9]* controls=1 mismatch=0' "$d/out.txt" \
    || { echo "::error::$label: the native blur does not draw the same canvas as the Ruu blur, or the control did not run"; return 1; }
  # The gate has to be shown to go red, or a green means only that nothing was compared. The same
  # fixture is rebuilt with every case given a native blur one radius larger than its reference, and
  # the shipped comparison must report a non-zero mismatch on that build.
  local d2=/tmp/bp-ctl-$label
  rm -rf "$d2"; mkdir -p "$d2"
  sed 's/, 0, false);/, 1, false);/' examples/masrofy/blurprobe.ruu > examples/masrofy/blurprobe-ctl.ruu
  grep -q ', 1, false);' examples/masrofy/blurprobe-ctl.ruu \
    || { echo "::error::$label: the control rewrite did not apply, so the gate was not shown to go red"; rm -f examples/masrofy/blurprobe-ctl.ruu; return 1; }
  node bin/ruu.js build examples/masrofy/blurprobe-ctl.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root=. --out="$d2" > "$d2/build.log" 2>&1 \
    || { tail -20 "$d2/build.log"; rm -f examples/masrofy/blurprobe-ctl.ruu; echo "::error::$label: the blur control did not build"; return 1; }
  rm -f examples/masrofy/blurprobe-ctl.ruu
  "$d2/program" > "$d2/out.txt" 2>&1 || true
  grep -qE 'blurprobe summary fixtures=[0-9]* controls=1 mismatch=[1-9]' "$d2/out.txt" \
    || { tail -8 "$d2/out.txt"; echo "::error::$label: a wrong native radius did not make the comparison fail, so the green above is a comparison that cannot catch a wrong blur"; return 1; }
  grep -oE 'blurprobe summary fixtures=[0-9]* controls=1 mismatch=[0-9]*' "$d2/out.txt" | tail -1
  echo "::notice::$label: the comparison goes red when the native blur is given the wrong radius, so the gate above can catch one"
  echo "::notice::$label: the native blur matches the Ruu blur on the composited canvas in every case"
}
run_blur_probe || exit 1

# The deferred shadow build: a frame builds at most one mask and the rest of the screen draws without its
# halo until its turn comes, so the gate is that the screen it settles on is the screen the one-frame build
# drew, pixel for pixel, and that no frame built more than one mask.
run_defer_probe() {
  local d=/tmp/dp-$label
  if [ ! -f examples/masrofy/deferprobe.ruu ]; then
    echo "== $label: no deferprobe.ruu in this tree, so the deferred shadow build was not compared with the one-frame build"
    return 0
  fi
  rm -rf "$d"; mkdir -p "$d"
  node bin/ruu.js build examples/masrofy/deferprobe.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root=. --out="$d" > "$d/build.log" 2>&1 \
    || { tail -25 "$d/build.log"; echo "::error::$label: the defer probe did not build"; return 1; }
  "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::$label: the defer probe exited non-zero"; return 1; }
  cat "$d/out.txt"
  grep -q 'deferprobe summary fixtures=' "$d/out.txt" || { echo "::error::$label: the defer probe printed no summary line"; return 1; }
  grep -q 'deferprobe summary fixtures=1 controls=1 mismatch=0' "$d/out.txt" \
    || { echo "::error::$label: the deferred build does not land the same screen as the one-frame build, or a frame built more than one mask, or the two builds did not build the same set of shapes"; return 1; }
  grep -qE 'deferprobe control frame1_diff=[1-9][0-9]* blind=0' "$d/out.txt" \
    || { echo "::error::$label: the defer control did not see the halos missing on the first frame, so the green above is a comparison that cannot see a missing shadow"; return 1; }
  # The gate has to be shown to go red, or a green means only that nothing was compared. The same probe is
  # built with the frame loop cut to two frames, so the deferred screen is compared while shapes are still
  # queued, and the shipped comparison must report a non-zero pixel difference on that build.
  local d2=/tmp/dp-ctl-$label
  rm -rf "$d2"; mkdir -p "$d2"
  sed 's/while f < 64 {/while f < 2 {/' examples/masrofy/deferprobe.ruu > examples/masrofy/deferprobe-ctl.ruu
  grep -q 'while f < 2 {' examples/masrofy/deferprobe-ctl.ruu \
    || { echo "::error::$label: the control rewrite did not apply, so the gate was not shown to go red"; rm -f examples/masrofy/deferprobe-ctl.ruu; return 1; }
  node bin/ruu.js build examples/masrofy/deferprobe-ctl.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root=. --out="$d2" > "$d2/build.log" 2>&1 \
    || { tail -20 "$d2/build.log"; rm -f examples/masrofy/deferprobe-ctl.ruu; echo "::error::$label: the defer control did not build"; return 1; }
  rm -f examples/masrofy/deferprobe-ctl.ruu
  "$d2/program" > "$d2/out.txt" 2>&1 || true
  grep -qE 'deferprobe screen diff=[1-9]' "$d2/out.txt" \
    || { tail -8 "$d2/out.txt"; echo "::error::$label: a screen whose masks are still queued did not make the pixel comparison fail, so the green above cannot catch a missing halo"; return 1; }
  grep -oE 'deferprobe screen diff=[0-9]+' "$d2/out.txt" | tail -1
  echo "::notice::$label: the comparison goes red on a screen whose masks are still queued, so the gate above can catch a missing shadow"
  echo "::notice::$label: the deferred shadow build lands the same screen as building every shape in one frame"
}
run_defer_probe || exit 1

# The steady-frame split: where the chart screen's paint goes, as three numbers and not one.
#   text       paint with bit 1, which skips every text run
#   chart      paint with bit 16, which skips the chart's bars and axis line
#   composite  paint with the shadow grid at 3, which draws no shadow: on a steady frame the masks are
#              cached, so what is left of the shadow is the composite
# The switches are compiled out unless PROF is true, and with PROF false every pf_set is a no-op that
# prints five identical numbers looking like a measurement. So the split is measured on a COPY of the
# tree with that one line flipped, and the fixture prints prof_on so a no-op cannot pass as a number.
# The delivery tree, and therefore the APK, is not touched by this: the copy is benched and thrown away.
run_split() {
  local d=/tmp/sp-$label tree=/tmp/splittree-$label
  if [ ! -f examples/masrofy/splitframe.ruu ]; then
    if [ "$probe" = "skip" ]; then
      echo "== $label: no splitframe.ruu in this tree (it predates the fixture), so the steady-frame split is skipped for it by request"
      return 0
    fi
    echo "::error::$label: head tree, and it has no examples/masrofy/splitframe.ruu, so the steady-frame split was never measured"
    return 1
  fi
  # The parser that turns the five runs into three numbers is lifted out of this script so it can be
  # driven on crafted output, the same way the delivery gate's jq program is: a parser that returns
  # three numbers for output that means nothing is the defect this phase exists to avoid.
  if [ -f tests/split-summary.sh ]; then
    bash tests/split-summary.sh .github/ci/split-summary.py \
      || { echo "::error::$label: the split summary accepts output it should refuse, so its three numbers mean nothing"; return 1; }
  else
    echo "::error::$label: head tree, and it has no tests/split-summary.sh, so the split's parser was never checked"
    return 1
  fi
  rm -rf "$d" "$tree"
  mkdir -p "$d" "$tree"
  cp -a "$ROOT"/. "$tree"/ || { echo "::error::$label: could not copy the tree to $tree for the split"; return 1; }
  sed -i 's/^const PROF: bool = false;$/const PROF: bool = true;/' "$tree/examples/masrofy/ui.ruu"
  grep -qx 'const PROF: bool = true;' "$tree/examples/masrofy/ui.ruu" \
    || { echo "::error::$label: the PROF flip did not land in the tree copy, so every switch in the split would be a no-op"; return 1; }
  echo "== $label: split on the copy $tree (PROF true there), the delivery tree is untouched"
  # Built FROM INSIDE THE COPY, not from $ROOT with a path into it: with the entry file in the copy and the
  # module root in the original tree, the compiler sees two copies of every engine module and refuses with
  # "module 'gfx' is defined more than once", which is what the first dispatch of this phase did.
  ( cd "$tree" && node bin/ruu.js build examples/masrofy/splitframe.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root="$tree" --out="$d" ) > "$d/build.log" 2>&1 \
    || { tail -25 "$d/build.log"; echo "::error::$label: the split fixture did not build"; return 1; }
  "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::$label: the split fixture exited non-zero"; return 1; }
  cat "$d/out.txt"
  grep -q 'masrofy splitframe prof_on 1' "$d/out.txt" \
    || { echo "::error::$label: the split ran with the switches compiled out (prof_on is not 1), so its numbers measure nothing"; return 1; }
  # The summary goes to the log AND to a file: the composite probe's parser is handed this file so it can
  # check the frame's predicted composite against the composite this independent measurement found. The
  # first version of that check read $d/out.txt, which holds the fixture's five lines and not the summary,
  # and refused the composite probe on a file that never had the line it wanted - the check was right and
  # the path was wrong.
  python3 .github/ci/split-summary.py "$label" "$d/out.txt" | tee "$d/summary.txt" \
    || { echo "::error::$label: the steady-frame split did not produce three usable numbers"; return 1; }
  grep -q 'masrofy split summary ' "$d/summary.txt" \
    || { echo "::error::$label: the split's summary was not written to $d/summary.txt, so the composite probe would have nothing to check its frame against"; return 1; }
  echo "::notice::$label: the steady-frame split is measured, self-consistent, and its repeat lands within its limit"
}
run_split || exit 1

# The composite probe: the shadow composite's cost in three parts - the Ruu walk over the cached mask, the
# seam calls it makes, and the native blend itself. The class split put the composite at 43% of a steady
# frame and the mask is cached there, so the question is not the build but what the per-frame composite
# costs and why - and the answer decides whether a native whole-buffer blend returns much or little.
# The parts are measured, not solved from one subtraction: each seam entry is calibrated at one pixel and
# sixteen, the walk is a real box drawn with a transparent mask (same function, same cache, same loop, no
# call), and the native share is what is left, checked against the box's own cell count. The per-cell path
# is then predicted from those numbers, and a prediction outside its limit refuses the whole split.
run_composite() {
  local d=/tmp/cp-$label tree=/tmp/compositetree-$label
  if [ ! -f examples/masrofy/compositeprobe.ruu ]; then
    if [ "$probe" = "skip" ]; then
      echo "== $label: no compositeprobe.ruu in this tree (it predates the fixture), so the composite split is skipped for it by request"
      return 0
    fi
    echo "::error::$label: head tree, and it has no examples/masrofy/compositeprobe.ruu, so the composite was never split into walk and calls"
    return 1
  fi
  if [ -f tests/composite-split.sh ]; then
    bash tests/composite-split.sh .github/ci/composite-split.py \
      || { echo "::error::$label: the composite summary accepts output it should refuse, so its two numbers mean nothing"; return 1; }
  else
    echo "::error::$label: head tree, and it has no tests/composite-split.sh, so the composite parser was never checked"
    return 1
  fi
  rm -rf "$d" "$tree"
  mkdir -p "$d" "$tree"
  cp -a "$ROOT"/. "$tree"/ || { echo "::error::$label: could not copy the tree to $tree for the composite probe"; return 1; }
  sed -i 's/^const PROF: bool = false;$/const PROF: bool = true;/' "$tree/examples/masrofy/ui.ruu"
  grep -qx 'const PROF: bool = true;' "$tree/examples/masrofy/ui.ruu" \
    || { echo "::error::$label: the PROF flip did not land in the tree copy, so the probe would print counters that are not kept"; return 1; }
  echo "== $label: composite probe on the copy $tree (PROF true there), the delivery tree is untouched"
  ( cd "$tree" && node bin/ruu.js build examples/masrofy/compositeprobe.ruu --backend=llvm --module-root=engine/gpu \
    --link="$SHIM" --fs-root="$tree" --out="$d" ) > "$d/build.log" 2>&1 \
    || { tail -25 "$d/build.log"; echo "::error::$label: the composite probe did not build"; return 1; }
  "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::$label: the composite probe exited non-zero"; return 1; }
  cat "$d/out.txt"
  grep -q 'masrofy compositeprobe prof_on 1' "$d/out.txt" \
    || { echo "::error::$label: the composite probe ran with the counters compiled out (prof_on is not 1), so its call counts measure nothing"; return 1; }
  # The class split's own output for the same screen, when it ran in this job, is passed in so the frame's
  # predicted composite is checked against an independent measurement of it. Without that file the parts
  # are reported alone and the missing check is said out loud rather than quietly skipped.
  if [ -f "/tmp/sp-$label/summary.txt" ]; then
    python3 .github/ci/composite-split.py "$label" "$d/out.txt" "/tmp/sp-$label/summary.txt" \
      || { echo "::error::$label: the composite did not split into parts that describe the frame the class split measured"; return 1; }
  else
    echo "== $label: no class split summary at /tmp/sp-$label/summary.txt, so the frame's composite is predicted without being checked against one"
    python3 .github/ci/composite-split.py "$label" "$d/out.txt" \
      || { echo "::error::$label: the composite did not split into a usable walk and per-call cost"; return 1; }
  fi
  echo "::notice::$label: the composite is split into the Ruu walk and the seam calls, with the repeat inside its limit"
}

run_composite || exit 1

for scr in 0 1; do
  for n in 10 200 400; do
    bench_one "$scr" "$n" || exit 1
  done
done
rm -f "$ROOT"/examples/masrofy/framebench-bench-*.ruu

python3 - "$label" "$probe" <<'PY' || exit 1
import os, re, sys
label = sys.argv[1]
mode = sys.argv[2] if len(sys.argv) > 2 else "require"

def read(scr, n):
    d = f"/tmp/fb-{label}-{scr}-{n}"
    # A comparison tree whose bench program did not build has no output at all, and the comparison that
    # cannot be made says so instead of failing the head, whose own numbers are the deliverable.
    if not os.path.exists(f"{d}/out.txt") and mode == "skip":
        print(f"== {label}: no framebench output in this tree (its program did not build), so there is nothing to compare here - SKIPPED, not a pass")
        sys.exit(0)
    out = open(f"{d}/out.txt", errors="replace").read()
    err = open(f"{d}/err.txt", errors="replace").read()
    m = re.search(r"masrofy framebench frames=(\d+) ms=(\d+) ms_per_frame=(\d+)(.*)", out)
    if not m:
        sys.exit(f"::error::{label}: no framebench line at screen {scr} frames {n}")
    t = re.search(r"LIVE total=(\d+) bytes=(\d+)", err)
    if not t:
        sys.exit(f"::error::{label}: no LIVE total at screen {scr} frames {n}")
    sizes = {int(a): (int(b), int(c)) for a, b, c in
             re.findall(r"LIVE size=(\d+) count=(\d+) bytes=(\d+)", err)}
    ff = re.search(r"first_frame_ms=(\d+)", out)
    if not ff:
        sys.exit(f"::error::{label}: the framebench line carries no first_frame_ms at screen {scr} frames {n}, so the cold first frame was not measured")
    memo = re.search(r"hits=(\d+) misses=(\d+) entries=(\d+) ms=(\d+)", m.group(4))
    mask = re.search(r"glyph_masks=(\d+) cells=(\d+) lookups=(\d+) hits=(\d+) bakes=(\d+) bake_ms=(\d+)", m.group(4))
    lays = re.search(r"lays=(\d+) cap=(\d+)", m.group(4))
    sh = re.search(r"shadow hits=(\d+) builds=(\d+) entries=(\d+) build_ms=(\d+) mask_ms=(\d+) blur_ms=(\d+)", m.group(4))
    return dict(first=int(ff.group(1)), frames=int(m.group(1)), ms=int(m.group(2)), msf=int(m.group(3)),
                blocks=int(t.group(1)), bytes=int(t.group(2)), sizes=sizes,
                memo=(int(memo.group(1)), int(memo.group(2)), int(memo.group(3)), int(memo.group(4))) if memo else None,
                mask=(int(mask.group(1)), int(mask.group(4)), int(mask.group(5))) if mask else None,
                lays=(int(lays.group(1)), int(lays.group(2))) if lays else None,
                shadow=(int(sh.group(1)), int(sh.group(2)), int(sh.group(3)), int(sh.group(4)), int(sh.group(5)), int(sh.group(6))) if sh else None)

names = {0: "home", 1: "stats (the chart screen)"}
for scr in (0, 1):
    a, b, s10 = read(scr, 200), read(scr, 400), read(scr, 10)
    dn = b["frames"] - a["frames"]
    dblk = b["blocks"] - a["blocks"]
    dbyt = b["bytes"] - a["bytes"]
    print(f"\n== {label} screen {scr}: {names[scr]}")
    print(f"   LIVE total  200: blocks {a['blocks']} bytes {a['bytes']}")
    print(f"   LIVE total  400: blocks {b['blocks']} bytes {b['bytes']}")
    print(f"   blocks/frame {(dblk/dn):.2f}   bytes/frame {(dbyt/dn):.1f}   (over {dn} frames)")
    print(f"   first frame, cold: {a['first']} ms   (fresh app and canvas, drawn before the loop)")
    print(f"   ms/frame    200: {a['msf']}   400: {b['msf']}   delta {(b['ms']-a['ms'])/dn:.3f} ms/frame")
    if s10["memo"]:
        print(f"   memo ms/frame at n=10: {s10['memo'][3]/10:.3f}  (memo ms total {s10['memo'][3]} over 10 frames)")
    else:
        print("   memo ms/frame at n=10: the framebench line carried no memo block at 10 frames")
    if a["memo"] and b["memo"]:
        calls_a = a["memo"][0] + a["memo"][1]
        calls_b = b["memo"][0] + b["memo"][1]
        print(f"   layout calls/frame (memo hits+misses) {(calls_b-calls_a)/dn:.2f}   (misses/frame {(b['memo'][1]-a['memo'][1])/dn:.2f})")
    if a["mask"] and b["mask"]:
        print(f"   glyph draws/frame (mask lookups) {(b['mask'][1]-a['mask'][1])/dn:.2f}   mask bakes/frame {(b['mask'][2]-a['mask'][2])/dn:.2f}")
    if a["shadow"] and b["shadow"]:
        # Cumulative at the end, because a build happens once and a delta between frame 200 and 400
        # would hide the very thing being measured. The per-frame delta is printed beside it for the
        # steady state, and the build is split into its silhouette and its blur: they need different
        # fixes, so a single build_ms cannot say which one to make cheap.
        print(f"   shadow cache, whole run: hits {b['shadow'][0]}  builds {b['shadow'][1]}  entries {a['shadow'][2]} -> {b['shadow'][2]}  build_ms {b['shadow'][3]}  of which mask_ms {b['shadow'][4]} and blur_ms {b['shadow'][5]}")
        print(f"   shadow cache per frame (frame 200 to 400): hits {(b['shadow'][0]-a['shadow'][0])/dn:.2f}  builds {(b['shadow'][1]-a['shadow'][1])/dn:.2f}  build_ms {(b['shadow'][3]-a['shadow'][3])/dn:.2f}")
    else:
        print("   shadow cache: the framebench line carried no shadow block")
    if a["lays"] and b["lays"]:
        print(f"   layout cache entries {a['lays'][0]} -> {b['lays'][0]} of cap {b['lays'][1]}")
    keys = sorted(set(a["sizes"]) | set(b["sizes"]))
    share = []
    for k in keys:
        ca, ba = a["sizes"].get(k, (0, 0))
        cb, bb = b["sizes"].get(k, (0, 0))
        d = (bb - ba) / dn
        if abs(d) >= 0.5:
            share.append(f"{k}B {d:+.1f}")
    print("   bytes/frame by block size: " + (", ".join(share) if share else "none above 0.5 B"))
PY
