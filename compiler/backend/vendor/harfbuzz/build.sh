#!/bin/sh
# HarfBuzz 8.5.0 (github.com/harfbuzz/harfbuzz/releases) ->
# libharfbuzz-host.a, libharfbuzz-android.a (arm64) and libharfbuzz-android-x86_64.a
# Core set only: platform integrations (cairo/glib/icu/directwrite/graphite/subset/...) excluded.
# hb-ft.cc needs -DHAVE_FREETYPE or it compiles empty. The android objects are built for the
# matching *-linux-musl target of their own architecture, not for *-linux-android: zig ships no
# bionic headers, and HarfBuzz is C++, so it needs a libc's C++ headers to compile at all. Every
# undefined symbol is a standard bionic import that resolves at load (verified with readelf
# dyn-syms on the built .so: malloc/free/stdio/string/math/__errno_location only; no C++ ABI
# imports since -fno-exceptions -fno-rtti).
#
# One archive per Android ABI; `android` is arm64, the name every archive built before x86_64
# existed carries (the compiler still looks for it on arm64).
set -e
Z=${RUU_ZIG:-zig}
# RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
HOSTONLY=${RUU_VENDOR_HOST_ONLY:-0}
# The Android ABIs to build, as the zig triple the objects are compiled for. Override to build a
# subset. x86_64 uses x86_64-linux-musl for the same reason arm64 uses aarch64-linux-musl.
ANDROID_TRIPLES=${RUU_ANDROID_TRIPLES:-"aarch64-linux-musl x86_64-linux-musl"}
android_suffix() { case "$1" in aarch64-*) echo android ;; *) echo "android-${1%%-*}" ;; esac; }
FT=$(dirname "$0")/../freetype
CORE=$(ls src/hb-*.cc | grep -v -E "cairo|coretext|directwrite|gdi|glib|gobject|graphite|icu|uniscribe|wasm|subset|main|test|style")
FLAGS="-O2 -fPIC -std=c++17 -fno-exceptions -fno-rtti -fno-threadsafe-statics -DHB_NO_MT -DHAVE_FREETYPE -Isrc -I$FT/include"
mkdir -p obj
for f in $CORE; do
  o=$(basename "$f" .cc).o
  $Z c++ $FLAGS -c "$f" -o obj/$o
done
rm -f libharfbuzz-host.a
$Z ar rcs libharfbuzz-host.a obj/*.o
rm -rf obj
if [ "$HOSTONLY" != 1 ]; then
  for T in $ANDROID_TRIPLES; do
    SUF=$(android_suffix "$T")
    mkdir -p "obj-$SUF"
    for f in $CORE; do
      o=$(basename "$f" .cc).o
      $Z c++ $FLAGS -target "$T" -c "$f" -o "obj-$SUF/$o"
    done
    rm -f "libharfbuzz-$SUF.a"
    $Z ar rcs "libharfbuzz-$SUF.a" obj-$SUF/*.o
    rm -rf "obj-$SUF"
    echo "built libharfbuzz-$SUF.a for $T"
  done
fi
