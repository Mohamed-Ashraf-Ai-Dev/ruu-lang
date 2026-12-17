#!/bin/sh
# libexpat for aarch64-linux-android, built by its own AUTOTOOLS configure, against the shared
# bionic declarations and nothing else.
#
#   build-expat-autotools.sh <expat-src-dir> <build-dir> <out.a>
#
# Three things, and the first is the whole finding:
#
# 1. CC is tools/android-cmake/zig-android-autotools-cc, which adds -nostdlib -shared to the link.
#    AC_PROG_CC links a test executable before anything else can be told otherwise, and zig cannot
#    provide a libc for an Android target at all ("unable to provide libc for target ...android.29").
#    With -shared the link test produces a shared object and configure proceeds.
# 2. `make -C lib`, not `make`: expat's examples and tools use stdio functions (feof, stdin) that
#    the shared declaration set does not carry, and they are not part of the library.
# 3. The same -fPIC and shared declarations as the CMake recipe; the off_t problem does not arise
#    here because autotools' check for off_t compiles rather than links.
set -e
SRC=${1:?expat source directory}
BUILD=${2:?build directory}
OUT=${3:?output archive}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$BUILD"
cd "$BUILD"
"$SRC/configure" --host=aarch64-linux-android CC="$HERE/zig-android-autotools-cc" \
  CFLAGS="-fPIC -O2" --disable-shared --enable-static --without-docbook --without-xmlwf \
  > configure.log 2>&1 || { tail -20 configure.log; exit 1; }
make -C lib > build.log 2>&1 || { tail -20 build.log; exit 1; }
cp lib/.libs/libexpat.a "$OUT"
