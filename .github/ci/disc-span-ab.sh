#!/bin/bash
# The monogram disc's interior run, proven on one runner: the same pixels and a real cost, the new path
# against the old algorithm, in one program.
#
# Why this shape. Two builds are never compared on this rig for a timing number, and one absolute number
# from one run is not a measurement: the same surface-change case read paint 192, 216 and 329 ms on the
# same APK across three emulator runs. So the old algorithm lives INSIDE the fixture
# (examples/masrofy/discspan.ruu), both paths run in the same process round by round, and the only thing
# that changes between them is which code draws the disc.
#
# The tree to compare against is run as a control: there the fixture's "new" path IS the old code, so its
# ratio has to come out at about 1000 permille. A fixture that reports a large win on a tree with no fix
# is measuring itself, and this refuses that.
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

OUT=""
one() { # root, label
  local root=$1 label=$2 d=/tmp/discspan-$2
  OUT=""
  mkdir -p "$d"
  if [ ! -f "$root/examples/masrofy/discspan.ruu" ]; then
    echo "::error::disc-span $label: no examples/masrofy/discspan.ruu in $root, so this tree cannot be measured"
    return 1
  fi
  ( cd "$root" && node bin/ruu.js build examples/masrofy/discspan.ruu --backend=llvm \
      --module-root=engine/gpu --link="$SHIM" --fs-root=. --out="$d" ) > "$d/build.log" 2>&1 \
    || { tail -20 "$d/build.log"; echo "::error::disc-span $label: the host build failed"; return 1; }
  "$d/program" > "$d/out.txt" 2> "$d/err.txt" \
    || { tail -10 "$d/err.txt"; echo "::error::disc-span $label: the program exited non-zero"; return 1; }
  if ! grep -q '^discspan ' "$d/out.txt"; then
    tail -10 "$d/out.txt" "$d/err.txt"
    echo "::error::disc-span $label: the program printed no discspan line"
    return 1
  fi
  if grep -q '^::error::discspan' "$d/out.txt"; then
    grep '^::error::discspan' "$d/out.txt"
    echo "::error::disc-span $label: the fixture refused its own comparison"
    return 1
  fi
  OUT=$d/out.txt
  return 0
}

echo "== disc-span: head tree $(cd "$head" && git rev-parse HEAD 2>/dev/null || echo unknown), base tree $(cd "$base" && git rev-parse HEAD 2>/dev/null || echo unknown)"

if one "$head" head; then
  for s in 1 2 3; do
    line=$(grep "^discspan scale $s " "$OUT")
    d=$(printf '%s' "$line" | sed -n 's/.* mismatched \([0-9][0-9]*\) .*/\1/p')
    dc=$(printf '%s' "$line" | sed -n 's/.* control_mismatched \([0-9][0-9]*\) .*/\1/p')
    px=$(printf '%s' "$line" | sed -n 's/.* pixels \([0-9][0-9]*\) .*/\1/p')
    if [ -z "$d" ] || [ -z "$dc" ]; then
      deny "scale $s printed no mismatched and control_mismatched pair, so its pixels were not compared: $line"
      continue
    fi
    if [ "$d" = "0" ]; then
      pass "the span path and the per-pixel path land the same pixels at scale $s, over $px pixel(s) compared one by one"
    else
      deny "the span path and the per-pixel path disagree on $d pixel(s) at scale $s, so the fix is not pixel-identical"
    fi
    if [ "$dc" -gt 0 ]; then
      pass "the comparison can fail: a disc one device pixel off centre differs on $dc pixel(s) at scale $s"
    else
      deny "a disc one device pixel off centre compared equal at scale $s, so the comparison cannot fail and proves nothing"
    fi
  done
  cost=$(grep '^discspan cost ' "$OUT")
  ratio=$(printf '%s' "$cost" | sed -n 's/.* ratio_permille \([0-9][0-9]*\).*/\1/p')
  new_us=$(printf '%s' "$cost" | sed -n 's/.* new_us_per_draw \([0-9][0-9]*\).*/\1/p')
  old_us=$(printf '%s' "$cost" | sed -n 's/.* old_us_per_draw \([0-9][0-9]*\).*/\1/p')
  if [ -z "$ratio" ]; then
    deny "the cost line carried no ratio_permille, so the two paths were not timed: $cost"
  elif [ "$ratio" -lt 500 ]; then
    pass "the span path costs $ratio permille of the per-pixel path on the same runner in the same run ($new_us us against $old_us us per draw of six discs)"
  else
    deny "the span path costs $ratio permille of the per-pixel path, which is not the saving the fix exists for ($new_us us against $old_us us)"
  fi
else
  deny "the head tree could not be measured at all, so there is no pixel or cost number"
fi

if one "$base" base; then
  cost=$(grep '^discspan cost ' "$OUT")
  ratio=$(printf '%s' "$cost" | sed -n 's/.* ratio_permille \([0-9][0-9]*\).*/\1/p')
  if [ -z "$ratio" ]; then
    deny "the control tree printed no ratio_permille, so it cannot show the fixture measures the fix rather than itself"
  elif [ "$ratio" -ge 700 ] && [ "$ratio" -le 1400 ]; then
    pass "the control tree, which has no fix, reads $ratio permille: the fixture finds no win where there is none"
  else
    deny "the control tree, which has no fix, reads $ratio permille, so the fixture manufactures a difference and the head's number means nothing"
  fi
else
  deny "the control tree could not be measured, so nothing shows the fixture measures the fix rather than itself"
fi

echo "disc-span-ab: $ran ran, expected 8, $failed failed"
[ "$ran" -eq 8 ] || { echo "::error::disc-span: only $ran of the 8 assertions ran, so a property went unchecked"; exit 1; }
[ "$failed" -eq 0 ] || exit 1
