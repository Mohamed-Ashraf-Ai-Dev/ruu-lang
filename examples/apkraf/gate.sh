#!/usr/bin/env bash
# The app's own gates, run against the source in this directory. Not shipped: this is the check a
# person runs before believing a frame is right. Every check here has been seen to go red when the
# thing it guards is removed - a check that cannot fail is not a check.
#
#   ./gate.sh            run every gate
#   ./gate.sh theme      only the theme-repaint gate
#   ./gate.sh buttons    only the button-state gate
#
# Needs RUU_ZIG pointing at zig 0.17.1. Everything else it builds or finds in the tree: the host
# shim from fb/shim_env.c and the icon the theme case loads. RUU_SHIM, RUU_GATE_QUAD and
# RUU_GATE_OUT override each of those, and every one of them is checked rather than assumed.
set -u
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
ZIG=${RUU_ZIG:-}
SHIM=${RUU_SHIM:-}
OUT=${RUU_GATE_OUT:-/tmp/apkraf-gate}
QUAD=${RUU_GATE_QUAD:-$PWD/icon.png}
mkdir -p "$OUT"
fail=0

# Setup failures are their own message: a gate that cannot build its fixture has not judged anything,
# and "FAIL theme" would point the reader at the app instead of at the missing piece.
setup_fail() { echo "FAIL setup: $*"; exit 1; }

[ -n "$ZIG" ] && [ -x "$ZIG" ] || setup_fail "RUU_ZIG does not name an executable zig (got '${ZIG}')"
[ -f "$ROOT/fb/shim_env.c" ] || setup_fail "no fb/shim_env.c under $ROOT"

# The same shim archive the other host suites link, built the same way: -mcpu=baseline, because an
# archive built for the runner's own CPU dies with SIGILL on a host without that instruction set.
if [ -z "$SHIM" ]; then
  SHIM="$OUT/libshimenv.a"
  if [ ! -f "$SHIM" ]; then
    "$ZIG" cc -O2 -mcpu=baseline -c "$ROOT/fb/shim_env.c" -o "$OUT/shim_env.o" \
      || setup_fail "fb/shim_env.c did not compile with $ZIG"
    ar rcs "$SHIM" "$OUT/shim_env.o" || setup_fail "ar could not write $SHIM"
  fi
fi
[ -f "$SHIM" ] || setup_fail "no shim archive at $SHIM"

build() { # name, source
  local name=$1 src=$2
  if ! ( cd "$ROOT" && RUU_ZIG="$ZIG" node bin/ruu.js build "$src" --backend=llvm \
        --out="$OUT/$name" --link="$SHIM" > "$OUT/$name.build.log" 2>&1 ); then
    echo "FAIL $name: build failed, see $OUT/$name.build.log"
    tail -5 "$OUT/$name.build.log"
    return 1
  fi
  # The theme harness loads "quad.png" from the directory it runs in, and the B case only
  # reproduces when an icon actually lands. The copy used to be best-effort with the failure
  # thrown away, which is how the gate once passed while asserting nothing; a missing icon is now
  # a setup failure here and the theme gate still asserts the icon landed.
  [ -f "$QUAD" ] || setup_fail "no icon at $QUAD for the theme case to load"
  cp -f "$QUAD" "$OUT/quad.png" || setup_fail "could not copy $QUAD to $OUT/quad.png"
  return 0
}

gate_buttons() {
  build labels examples/apkraf/host_labels.ruu || { fail=1; return; }
  ( cd "$OUT" && ./labels/program > "$OUT/labels.txt" 2>&1 )
  local bad
  bad=$(grep -c "BUTTONS WRONG" "$OUT/labels.txt")
  local clean
  clean=$(grep -c "registered controls all paint their state" "$OUT/labels.txt")
  if [ "$bad" != "0" ] || [ "$clean" = "0" ]; then
    echo "FAIL buttons: painted state disagrees with enabled state"
    grep "BUTTONS WRONG" "$OUT/labels.txt" | head -3
    fail=1
  else
    echo "ok   buttons: $clean frames, every registered control paints its state"
  fi
}

gate_theme() {
  build theme examples/apkraf/host_theme_assert.ruu || { fail=1; return; }
  ( cd "$OUT" && ./theme/program > "$OUT/theme.txt" 2>&1 )
  # The B case is only meaningful if an icon actually landed: that is what sets the repaint flag the
  # gate is about. If none did, the gate would pass while asserting nothing, so it fails instead.
  if ! grep -q "icons-loaded-first-pump=[1-9]" "$OUT/theme.txt"; then
    echo "FAIL theme: the B case did not load an icon, so it never reproduced the stale repaint"
    grep "icons-loaded-first-pump" "$OUT/theme.txt"
    fail=1
    return
  fi
  python3 - "$OUT" <<'PY'
import sys, os
out = sys.argv[1]
# the theme's own dark values: bg 0x121212, card 0x1C1F24
want = {'header': (18,18,18), 'search': (28,31,36), 'chips': (28,31,36), 'row': (18,18,18), 'footer': (28,31,36)}
pos  = {'header': (540,100), 'search': (540,300), 'chips': (540,430), 'row': (540,700), 'footer': (540,2200)}
def read(p):
    t = open(p).read().split()
    return int(t[1]), int(t[2]), t[4:]
def at(w, v, x, y):
    i = (y*w+x)*3
    return tuple(int(c) for c in v[i:i+3])
bad = 0
for name in ('A-dark-cold.ppm', 'B-dark-after-light.ppm'):
    p = os.path.join(out, name)
    if not os.path.exists(p):
        print(f"FAIL theme: {name} was not written"); bad += 1; continue
    w, h, v = read(p)
    got = {k: at(w, v, *xy) for k, xy in pos.items()}
    wrong = [k for k in want if got[k] != want[k]]
    if wrong:
        bad += 1
        print(f"FAIL theme: {name} paints {', '.join(f'{k}={got[k]}' for k in wrong)} where the theme says {', '.join(str(want[k]) for k in wrong)}")
    else:
        print(f"ok   theme: {name} - header, search, chips, row and bar all carry the dark theme")
sys.exit(1 if bad else 0)
PY
  [ $? -ne 0 ] && fail=1
}

# The targeted repaint: a marked row must produce the frame a full repaint produces, byte for byte,
# and must do it without clearing the canvas. Equality on its own would prove nothing, because a
# full frame is also equal to a full frame, so the path markers are asserted too and this gate goes
# red if touch_row stops marking a row.
gate_rows() {
  build rows examples/apkraf/host_rowpaint.ruu || { fail=1; return; }
  local f
  for f in i0 i1 i2 i3; do
    [ -f "$PWD/gateicons/$f.png" ] || setup_fail "no $f.png fixture for the row gate"
    cp -f "$PWD/gateicons/$f.png" "$OUT/$f.png" || setup_fail "could not copy $f.png into $OUT"
  done
  ( cd "$OUT" && ./rows/program > "$OUT/rows.txt" 2>&1 )
  if ! grep -q 'select|pending-before=1' "$OUT/rows.txt"; then
    echo "FAIL rows: the selection frame marked no row, so the targeted path never ran"
    grep '^select|' "$OUT/rows.txt" | head -3
    fail=1
    return
  fi
  if ! grep -q 'select|pending-after=0|full_draws-delta=0|targeted_delta=1' "$OUT/rows.txt"; then
    echo "FAIL rows: the selection frame did not take the targeted path"
    grep '^select|' "$OUT/rows.txt" | head -3
    fail=1
    return
  fi
  if ! grep -q 'done|pending-after=0|full_draws-delta=0|targeted_delta=1' "$OUT/rows.txt"; then
    echo "FAIL rows: the finished-item frame did not take the targeted path"
    grep '^done|' "$OUT/rows.txt" | head -3
    fail=1
    return
  fi
  if ! cmp -s "$OUT/rows.ppm" "$OUT/full.ppm"; then
    echo "FAIL rows: the targeted selection frame is not the frame a full repaint draws"
    cmp "$OUT/rows.ppm" "$OUT/full.ppm" | head -2
    fail=1
  fi
  if ! cmp -s "$OUT/rows2.ppm" "$OUT/full2.ppm"; then
    echo "FAIL rows: the targeted finished-item frame is not the frame a full repaint draws"
    cmp "$OUT/rows2.ppm" "$OUT/full2.ppm" | head -2
    fail=1
  fi
  [ "$fail" = "0" ] && { grep '^cost|' "$OUT/rows.txt"; echo "ok   rows: a marked row paints the frame a full repaint draws, without a clear"; }
}

case "${1:-all}" in
  theme) gate_theme ;;
  buttons) gate_buttons ;;
  rows) gate_rows ;;
  *) gate_buttons; gate_theme; gate_rows ;;
esac
if [ "$fail" != "0" ]; then echo "GATE FAILED"; exit 1; fi
echo "all gates passed"
