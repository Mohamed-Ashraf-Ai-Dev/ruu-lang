#!/bin/sh
# Build a Ruu program for llvm and run it with the libc allocation counter attached.
#
#   tools/webharness/malloc-count.sh <file.ruu> [extra flags for ruu build]
#
# Prints the program's own output, then one line on stderr:
#   MALLOC alloc_blocks <n> free_blocks <m> total_bytes <b>
# Read the header of malloc-count.c for what the two columns mean and why the absolute figure is never
# the measurement - compare two builds or two arms, never one run on its own.
set -e
RUU_ZIG=${RUU_ZIG:-zig}
SRC=$(cd "$(dirname "$0")" && pwd)/malloc-count.c
SO=${TMPDIR:-/tmp}/malloc-count.so
OUT=${TMPDIR:-/tmp}/malloc-count-out
if [ ! -f "$SO" ] || [ "$SRC" -nt "$SO" ]; then
  "$RUU_ZIG" cc -shared -fPIC -o "$SO" "$SRC" -ldl
fi
FILE=$1
shift || true
node bin/ruu.js build "$FILE" --backend=llvm --out="$OUT" "$@" >/dev/null
LD_PRELOAD=$SO "$OUT/program"
