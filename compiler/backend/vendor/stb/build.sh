#!/bin/sh
# Builds libstb-<target>.a from the vendored stb_image.
# usage: build.sh <zig> <target-triple> <out.a>   e.g. build.sh "$RUU_ZIG" x86_64-windows-gnu libstb-x86_64-windows.a
# An android triple (*-android) is built freestanding against shim/, which declares the bionic
# symbols by hand (zig ships no bionic headers); the device's libc.so resolves them at load.
set -e
ZIG=$1; TARGET=$2; OUT=$3
DIR=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
EXTRA=""
case "$TARGET" in
  *android*) EXTRA="-ffreestanding -isystem $DIR/shim" ;;
esac
# shellcheck disable=SC2086
"$ZIG" cc -target "$TARGET" -fPIC -O2 -ffunction-sections -fdata-sections $EXTRA \
  -I"$DIR" -c "$DIR/stb_image_impl.c" -o "$TMP/stb_image.o"
"$ZIG" ar rcs "$OUT" "$TMP/stb_image.o"
