#!/bin/sh
# Builds libstb-<target>.a from the vendored stb_image.
# usage: build.sh <zig> <target-triple> <out.a>   e.g. build.sh "$RUU_ZIG" x86_64-windows-gnu libstb-x86_64-windows.a
set -e
ZIG=$1; TARGET=$2; OUT=$3
DIR=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
"$ZIG" cc -target "$TARGET" -fPIC -O2 -ffunction-sections -fdata-sections \
  -I"$DIR" -c "$DIR/stb_image_impl.c" -o "$TMP/stb_image.o"
"$ZIG" ar rcs "$OUT" "$TMP/stb_image.o"
