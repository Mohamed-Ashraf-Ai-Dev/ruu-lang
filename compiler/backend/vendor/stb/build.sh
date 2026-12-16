#!/bin/sh
# Builds libstb-<target>.a from the vendored stb_image (decode) and stb_image_write (encode).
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
  # "native" means this machine, but a cached archive outlives the machine it was built on (a shared
  # home, a moved cache, a sandbox that restarts on another CPU). -target native alone emits AVX/AVX-512
  # for the build host and the archive then dies with "Illegal instruction" elsewhere, so pin the CPU
  # to the target's baseline.
  native) EXTRA="-mcpu=baseline" ;;
esac
# shellcheck disable=SC2086
"$ZIG" cc -target "$TARGET" -fPIC -O2 -ffunction-sections -fdata-sections $EXTRA \
  -I"$DIR" -c "$DIR/stb_image_impl.c" -o "$TMP/stb_image.o"
# stb_image_write is the encode half (img::encode_png). Its own translation unit, because each
# implementation macro must be defined exactly once in the archive.
"$ZIG" cc -target "$TARGET" -fPIC -O2 -ffunction-sections -fdata-sections $EXTRA \
  -I"$DIR" -c "$DIR/stb_image_write_impl.c" -o "$TMP/stb_image_write.o"
"$ZIG" ar rcs "$OUT" "$TMP/stb_image.o" "$TMP/stb_image_write.o"
