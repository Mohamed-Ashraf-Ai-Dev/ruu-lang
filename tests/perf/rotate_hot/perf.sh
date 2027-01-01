#!/bin/bash
# Run both fixtures under perf counters, side by side. This is the measurement the disassembly could
# not give: cycles, instructions, stalls and branch misses on the same 1,849-pixel loop in each
# language. Needs a perf that can read counters (perf_event_paranoid <= 2, or sudo), and the
# linux-tools package's perf, no build from source.
# usage: tests/perf/rotate_hot/perf.sh [N]      default N=5000, so the run is long enough to sample
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
cd "$ROOT" || exit 1
N=${1:-5000}
EVENTS=cycles,instructions,branch-misses,cache-misses,stalled-cycles-frontend,stalled-cycles-backend
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
sed "s/^const N: int64 = .*/const N: int64 = $N;/" "$HERE/rotate.ruu" > "$out/r.ruu"
node bin/ruu.js build "$out/r.ruu" --backend=llvm --out="$out/ruu" > "$out/b.log" 2>&1 || { echo "ruu build failed:"; tail -3 "$out/b.log"; exit 1; }
cc -O2 "$HERE/rotate_c.c" -o "$out/c" || { echo "C build failed"; exit 1; }
echo "== ruu (N=$N)"
perf stat -e "$EVENTS" "$out/ruu/program" 2>&1 | grep -Ev '^\s*$'
echo "== c (N=$N)"
perf stat -e "$EVENTS" "$out/c" "$N" 2>&1 | grep -Ev '^\s*$'
