#!/bin/sh
# HarfBuzz 8.5.0 (github.com/harfbuzz/harfbuzz/releases) -> libharfbuzz-{host,android}.a
# Core set only: platform integrations (cairo/glib/icu/directwrite/graphite/subset/...) excluded.
# hb-ft.cc needs -DHAVE_FREETYPE or it compiles empty. android objects use -target
# aarch64-linux-musl (zig ships no bionic headers); every undefined symbol is a standard
# bionic import that resolves at load (verified: readelf dyn-syms UND = malloc/free/stdio/string/
# math/__errno_location only; no C++ ABI imports since -fno-exceptions -fno-rtti).
set -e
Z=${RUU_ZIG:-zig}
# RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
HOSTONLY=${RUU_VENDOR_HOST_ONLY:-0}
FT=$(dirname "$0")/../freetype
CORE=$(ls src/hb-*.cc | grep -v -E "cairo|coretext|directwrite|gdi|glib|gobject|graphite|icu|uniscribe|wasm|subset|main|test|style")
FLAGS="-O2 -fPIC -std=c++17 -fno-exceptions -fno-rtti -fno-threadsafe-statics -DHB_NO_MT -DHAVE_FREETYPE -Isrc -I$FT/include"
mkdir -p obj obja
for f in $CORE; do
  o=$(basename "$f" .cc).o
  $Z c++ $FLAGS -c "$f" -o obj/$o
  if [ "$HOSTONLY" != 1 ]; then
    $Z c++ $FLAGS -target aarch64-linux-musl -c "$f" -o obja/$o
  fi
done
rm -f libharfbuzz-host.a
$Z ar rcs libharfbuzz-host.a obj/*.o
if [ "$HOSTONLY" != 1 ]; then
rm -f libharfbuzz-android.a
$Z ar rcs libharfbuzz-android.a obja/*.o
fi
rm -rf obj obja
