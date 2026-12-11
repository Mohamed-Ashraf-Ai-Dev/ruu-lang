#!/bin/sh
# Build and run every conformance program on two trees and print one line per program with the live
# blocks, live bytes and free count from each, so a free rule can be compared file by file instead of
# in aggregate. Usage: tools/leak/sweep.sh <treeA> <treeB> <shim.so> <outdir>
# Both trees are expected to be checkouts of this repo; the program runs with cwd set to its own
# output directory, so a program that reads the filesystem sees the same state on both sides.
set -u
A="$1"; B="$2"; SHIM="$3"; OUT="$4"
mkdir -p "$OUT"
for f in "$A"/conformance/programs/*.ruu; do
  b=$(basename "$f" .ruu)
  for t in A B; do
    tree=$(eval echo \"\$$t\")
    o="$OUT/$t/$b"; rm -rf "$o"; mkdir -p "$o"
    ( cd "$tree" && node bin/ruu.js build "$f" --backend=llvm --out="$o" >"$o/build.log" 2>&1 ) || { printf '%s\t%s\tBUILD_ERR\n' "$b" "$t"; continue; }
    ( cd "$o" && timeout 20 env LD_PRELOAD="$SHIM" ./program >run.out 2>run.err ); rc=$?
    printf '%s\t%s\t%s\t%s\n' "$b" "$t" "$rc" "$(grep -o 'LIVE total=[0-9]* bytes=[0-9]*' "$o/run.err" | head -1) $(grep -o 'FREE total=[0-9]* double=[0-9]* unknown=[0-9]*' "$o/run.err" | head -1)"
  done
done
