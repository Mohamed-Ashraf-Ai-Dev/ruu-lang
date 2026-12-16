#!/bin/bash
# Time the rotate's inner loop in Ruu and in C, by the difference method: the same binary run at
# N=500 and N=5000, difference / 4500, min of 5. Startup and the buffer fill cancel.
# usage: tests/perf/rotate_hot/run.sh          (needs RUU_ZIG set, like every build here)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
cd "$ROOT" || exit 1
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
for n in 500 5000; do
  sed "s/^const N: int64 = .*/const N: int64 = $n;/" "$HERE/rotate.ruu" > "$out/r$n.ruu"
  node bin/ruu.js build "$out/r$n.ruu" --backend=llvm --out="$out/ruu$n" > "$out/b$n.log" 2>&1 || {
    echo "ruu build failed for N=$n:"; tail -3 "$out/b$n.log"; exit 1; }
done
cc -O2 "$HERE/rotate_c.c" -o "$out/c" || { echo "C build failed"; exit 1; }
best() { local b=999999999999 d; for _ in 1 2 3 4 5; do local s=$(date +%s%N); "$@" >/dev/null 2>&1 || { echo 0; return; }; local e=$(date +%s%N); d=$((e-s)); [ "$d" -lt "$b" ] && b=$d; done; echo "$b"; }
a=$(best "$out/ruu500/program"); b=$(best "$out/ruu5000/program")
c=$(best "$out/c" 500); d=$(best "$out/c" 5000)
python3 - "$a" "$b" "$c" "$d" <<'PY'
import sys
a,b,c,d = (int(x) for x in sys.argv[1:5])
for name, lo, hi in (('ruu', a, b), ('c', c, d)):
    us = (hi - lo) / 4500 / 1000
    print('%-4s %8.2f us per rotate   %6.2f ns per pixel' % (name, us, us * 1000 / 1849))
print('ratio %.1fx' % (((b - a) / (d - c)) if d != c else 0))
PY
