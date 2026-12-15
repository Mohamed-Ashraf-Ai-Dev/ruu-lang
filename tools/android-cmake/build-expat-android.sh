#!/bin/sh
# libexpat for aarch64-linux-android, built by its own CMake, against the shared bionic
# declarations and nothing else. The five steps below are the recipe; each has its reason.
#
#   build-expat-android.sh <expat-src-dir> <build-dir> <out.a>
#
# 1. -fPIC in the compiler wrapper (tools/android-cmake/zig-android-cc): the artifact Ruu links is
#    a shared object, and an archive built without it fails at link with
#    "relocation R_AARCH64_ABS64 cannot be used against local symbol; recompile with -fPIC".
# 2. CMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY: configure links a test executable by default,
#    and there is no libc to link one against for this target.
# 3. CMAKE_C_BYTE_ORDER=LITTLE_ENDIAN: TestBigEndian runs a cross-compiled binary otherwise.
# 4. host ar/ranlib: CMake's archive rule cannot spell `zig ar`.
# 5. XML_DEV_URANDOM and the off_t line: expat refuses to build without an entropy source, and its
#    configure could not find off_t (the check links a test binary), so it defines the type itself
#    in expat_config.h and that collides with sys/types.h. Deleting the generated define is the fix;
#    a config header that redefines a libc type is a class, not an expat incident.
set -e
SRC=${1:?expat source directory}
BUILD=${2:?build directory}
OUT=${3:?output archive}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$BUILD"
CMAKE_ANDROID_ZIG_CC="$HERE/zig-android-cc" cmake "$SRC" -B "$BUILD" \
  -DCMAKE_TOOLCHAIN_FILE="$HERE/android-toolchain.cmake" \
  -DCMAKE_BUILD_TYPE=Release \
  -DEXPAT_SHARED_LIBS=OFF -DEXPAT_BUILD_TESTS=OFF -DEXPAT_BUILD_EXAMPLES=OFF \
  -DEXPAT_BUILD_TOOLS=OFF -DEXPAT_BUILD_DOCS=OFF \
  -DCMAKE_C_FLAGS=-DXML_DEV_URANDOM > "$BUILD/configure.log" 2>&1 || { tail -20 "$BUILD/configure.log"; exit 1; }
# The one library-specific line: drop a configure-generated libc type the shared set already carries.
sed -i 's|^#define off_t long$|/* off_t comes from sys/types.h: the check could not link a test binary */|' "$BUILD/expat_config.h"
cmake --build "$BUILD" -j 4 > "$BUILD/build.log" 2>&1 || { tail -20 "$BUILD/build.log"; exit 1; }
cp "$BUILD/libexpat.a" "$OUT"
