#!/bin/sh
# Builds libbearssl-<target>.a from the vendored BearSSL 0.6 sources.
# usage: build.sh <zig> <target-triple> <out.a>   e.g. build.sh "$RUU_ZIG" aarch64-linux-android libbearssl-android.a
#   the two Android ABIs are aarch64-linux-android -> libbearssl-android.a and
#   x86_64-linux-android -> libbearssl-android-x86_64.a (one archive per ABI; the
#   compiler never links an arm64 archive into an x86_64 library)
# rand/sysrng.c is excluded: entropy comes from ruu_rt.c's getrandom shim.
set -e
ZIG=$1; TARGET=$2; OUT=$3
DIR=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
for f in "$DIR"/src/*/*.c; do
  case "$f" in */rand/sysrng.c) continue;; esac
  "$ZIG" cc -target "$TARGET" -ffreestanding -fPIC -O2 -ffunction-sections -fdata-sections \
    -I"$DIR/inc" -I"$DIR/src" -I"$DIR/shim" -c "$f" -o "$TMP/$(basename "$f" .c).o"
done
"$ZIG" ar rcs "$OUT" "$TMP"/*.o
