#!/bin/sh
# Builds libbearssl-<target>.a from the vendored BearSSL 0.6 sources.
#
#   build.sh
#     The archives a checkout of this repository can use, into this directory:
#     libbearssl-host.a (x86_64-linux-gnu, this machine), libbearssl-android-arm64.a
#     (aarch64-linux-android) and libbearssl-android-x86_64.a (x86_64-linux-android).
#     RUU_VENDOR_HOST_ONLY=1 skips the host one, the same switch sqlite's build.sh reads.
#   build.sh <zig> <target-triple> <out.a>
#     One archive for one target, into <out.a>: e.g.
#     build.sh "$RUU_ZIG" x86_64-windows-gnu libbearssl-x86_64-windows.a
#
# The two Android ABIs are one archive each, named for the ABI, because the compiler looks for
# libbearssl-android-arm64.a on arm64 and libbearssl-android-x86_64.a on x86_64 and never links an
# arm64 archive into an x86_64 library. The bare `android` name still works for arm64 - every
# archive built before x86_64 existed carries it - but nothing here writes that name any more: two
# files called "the android one" is how an arm64 object ends up in an x86_64 library.
#
# The Android archives are built freestanding against vendor/bionic/include, the one shared set that declares the libc symbols
# BearSSL needs by hand (zig ships no bionic headers); the device's libc.so resolves them at load,
# the same trick the runtime in llvm.js uses. rand/sysrng.c is excluded: entropy comes from
# ruu_rt.c's getrandom shim.
#
# The objects carry .debug_line and .debug_str, which is about 80% of an archive: measured
# 2026-12-07, -g0 takes the arm64 archive from 4,578,620 bytes to 924,436 and x86_64 from 4,490,756
# to 961,756, and it costs nothing in the APK because the linker drops those sections (the x86_64
# libprogram.so is bit-identical either way). It is not set, because on arm64 -g0 also reorders one
# instruction in one function: 14 bytes of a 508,012-byte .text, the same instructions in a
# different order. That reads as harmless and nothing here can run on a phone to confirm it, so the
# flags stay as they were and the size stays as it is.
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

one() { # <zig> <target-triple> <out.a>
  z=$1; target=$2; out=$3
  obj="$TMP/$target"
  mkdir -p "$obj"
  for f in "$DIR"/src/*/*.c; do
    case "$f" in */rand/sysrng.c) continue;; esac
    "$z" cc -target "$target" -ffreestanding -fPIC -O2 -ffunction-sections -fdata-sections \
      -I"$DIR/inc" -I"$DIR/src" -isystem "$DIR/../bionic/include" -c "$f" -o "$obj/$(basename "$f" .c).o"
  done
  # rm first: `ar rcs` replaces members by name and keeps any it was not given, so an archive left
  # over from an older source list would keep objects this build no longer has.
  rm -f "$out"
  "$z" ar rcs "$out" "$obj"/*.o
  echo "built $out"
}

if [ $# -eq 0 ]; then
  Z=${RUU_ZIG:-zig}
  if [ -z "$RUU_VENDOR_HOST_ONLY" ]; then
    one "$Z" x86_64-linux-gnu "$DIR/libbearssl-host.a"
  fi
  one "$Z" aarch64-linux-android "$DIR/libbearssl-android-arm64.a"
  one "$Z" x86_64-linux-android "$DIR/libbearssl-android-x86_64.a"
  exit 0
fi
if [ $# -ne 3 ]; then
  echo "usage: build.sh [<zig> <target-triple> <out.a>]" >&2
  exit 2
fi
one "$1" "$2" "$3"
