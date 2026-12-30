#!/bin/sh
# Builds libminiz-<target>.a from the vendored miniz amalgamation (richgel999/miniz 3.0.2,
# public domain / MIT, see LICENSE).
#
#   build.sh
#     The archives a checkout of this repository can use, into this directory:
#     libminiz-host.a (this machine), libminiz-android-arm64.a (aarch64-linux-android),
#     libminiz-android-x86_64.a (x86_64-linux-android, the emulator's ABI) and
#     libminiz-wasm32-wasi.a (the wasm backend's target).
#     RUU_VENDOR_HOST_ONLY=1 builds only the host archive, the same switch sqlite's build.sh reads.
#   build.sh <zig> <target-triple> <out.a>
#     One archive for one target, written to the path <out.a> (the compiler builds into a cache
#     directory, so this form must not write here). An Android triple also gets the freestanding
#     flags and the bionic include, because that is what an Android archive is:
#     build.sh "$RUU_ZIG" aarch64-linux-android /tmp/libminiz-android-arm64.a
#
# Needs zig ($RUU_ZIG or on PATH). The compiler links libminiz-host.a for a host build,
# libminiz-android-arm64.a for --target=aarch64-linux-android, libminiz-android-x86_64.a for
# --target=x86_64-linux-android, and libminiz-wasm32-wasi.a for the wasm backend; any other target
# needs its own libminiz-<name>.a built here, and the llvm backend says so when it is missing.
# A missing archive is also built on first use into the per-user cache, the way stb_image's is, so
# a fresh checkout does not have to run this by hand.
#
# The Android object is built freestanding against ../bionic/include, which declares the bionic
# ABI by hand
# (zig ships no bionic headers); the device's libc.so resolves every symbol at load, the same trick
# the runtime in llvm.js and the sqlite archive use. libminiz-android.a (the bare `android` name) is
# never written here: it is the arm64 archive under the old name every archive built before the
# x86_64 ABI carried, and writing two files called "the android one" is how an arm64 object ends up
# in an x86_64 library.
#
# TWO DEFINES ARE PART OF THE ABI, not a size tuning:
#   MINIZ_NO_STDIO   there is no file I/O here. Every entry point the zip:: natives use takes bytes
#                    and returns bytes; a build with stdio in it would carry fopen/stat references
#                    the freestanding Android archive cannot resolve, and it is dead code otherwise.
#   MINIZ_NO_ZLIB_COMPATIBLE_NAMES  miniz's zlib-name aliases (#define compress mz_compress and
#                    friends) rewrite identifiers in whatever translation unit includes miniz.h, and
#                    the runtime has a local variable called `compress` in the sha256 code: the
#                    alias turned its declaration into a call and the runtime stopped compiling.
#                    Nothing here uses the zlib names, so they are gone.
#   MINIZ_NO_TIME    a compressed stream and a zip entry must be the same bytes on every backend
#                    and on every run. With time in it, a gzip header carries time(NULL) and a zip
#                    entry carries the wall clock, so the same program would print different bytes
#                    on two machines. Without it the header time is 0 (1979 in a zip entry), which
#                    is what makes tests/zip.test.js able to compare host, wasm and Android output
#                    byte for byte.
set -e
# THE ZIG PATH THE CALLER PASSED IS THE ONE TO USE. The three-argument form documents a zig
# argument and this line used to read only RUU_ZIG, so a caller that passed a zig path without
# exporting it - which is what the compiler does - got a bare `zig` from PATH, or "zig: Permission
# denied" when PATH held something that was not one. $1 is unset in the no-argument form, so that
# path still falls back to RUU_ZIG and then to PATH.
Z=${1:-${RUU_ZIG:-zig}}
DIR=$(cd "$(dirname "$0")" && pwd)
DEFS="-include $DIR/miniz_ruu_config.h"

# What one target needs beyond the common flags: a freestanding Android object cannot see bionic
# headers (zig ships none), so it declares them from ../bionic/include, the one shared set.
extra_for() { # <triple>
  case "$1" in
    *android*) printf '%s' "-ffreestanding -isystem $DIR/../bionic/include" ;;
    *) printf '' ;;
  esac
}

one() { # <out.a> <extra zig cc flags...>
  out=$1; shift
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  # shellcheck disable=SC2086
  "$Z" cc -O2 -fPIC -ffunction-sections -fdata-sections $DEFS "$@" -c "$DIR/miniz.c" -o "$tmp/miniz.o"
  rm -f "$out"
  "$Z" ar rcs "$out" "$tmp/miniz.o"
  rm -rf "$tmp"
  trap - EXIT
}

if [ $# -eq 0 ]; then
  one "$DIR/libminiz-host.a"
  # RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device or wasm archive).
  if [ "${RUU_VENDOR_HOST_ONLY:-0}" != 1 ]; then
    # shellcheck disable=SC2046
    one "$DIR/libminiz-android-arm64.a" -target aarch64-linux-android $(extra_for aarch64-linux-android)
    # shellcheck disable=SC2046
    one "$DIR/libminiz-android-x86_64.a" -target x86_64-linux-android $(extra_for x86_64-linux-android)
    one "$DIR/libminiz-wasm32-wasi.a" -target wasm32-wasi
  fi
elif [ $# -eq 3 ]; then
  # shellcheck disable=SC2046
  one "$3" -target "$2" $(extra_for "$2")
else
  echo "usage: build.sh                          (all four archives, into this directory)" >&2
  echo "       build.sh <zig> <triple> <out.a>   (one archive, written to out.a)" >&2
  exit 2
fi
