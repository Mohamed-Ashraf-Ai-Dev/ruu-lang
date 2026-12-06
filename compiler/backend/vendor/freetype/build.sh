#!/bin/sh
# FreeType 2.13.3 (savannah.gnu.org/releases/freetype) ->
# libfreetype-host.a, libfreetype-android.a (arm64) and libfreetype-android-x86_64.a
# The Android targets are freestanding: shim/ declares the libc symbols bionic provides at load.
#
# One archive per Android ABI. `android` is the arm64 one: every archive built before x86_64
# existed carries that name and the compiler still looks for it on arm64, so an existing
# checkout or CI cache keeps working without a rebuild.
set -e
Z=${RUU_ZIG:-zig}
# RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
HOSTONLY=${RUU_VENDOR_HOST_ONLY:-0}
# The Android ABIs to build; override to build a subset (one triple, space separated list).
ANDROID_TRIPLES=${RUU_ANDROID_TRIPLES:-"aarch64-linux-android x86_64-linux-android"}
# android archive suffix for a zig triple: `android` for arm64, `android-<arch>` otherwise.
android_suffix() { case "$1" in aarch64-*) echo android ;; *) echo "android-${1%%-*}" ;; esac; }
# ftbase.c already #includes ftadvanc/ftcalc/ftcolor/ftdbgmem/fterrors/ftfntfmt/ftgloadr/
# fthash/ftlcdfil/ftmac/ftobjs/ftoutln/ftpsprop/ftrfork/ftsnames/ftstream/fttrigon/ftutil,
# so those must NOT be compiled separately (duplicate symbols at link).
SRC="base/ftbase base/ftbbox base/ftbitmap base/ftglyph base/ftinit base/ftsystem base/ftdebug base/ftmm base/ftstroke base/ftsynth base/fttype1 base/ftwinfnt base/ftgasp base/ftbdf base/ftcid base/ftfstype base/ftpatent base/ftpfr truetype/truetype sfnt/sfnt cff/cff psaux/psaux pshinter/pshinter psnames/psnames type1/type1 cid/type1cid bdf/bdf pcf/pcf pfr/pfr type42/type42 winfonts/winfnt gzip/ftgzip smooth/smooth raster/raster autofit/autofit sdf/sdf svg/svg lzw/ftlzw"
mkdir -p obj
for m in $SRC; do
  n=$(basename $m)
  $Z cc -O2 -fPIC -DFT2_BUILD_LIBRARY -Iinclude -c src/$m.c -o obj/$n.o
done
rm -f libfreetype-host.a
$Z ar rcs libfreetype-host.a obj/*.o
rm -rf obj
if [ "$HOSTONLY" != 1 ]; then
  for T in $ANDROID_TRIPLES; do
    SUF=$(android_suffix "$T")
    mkdir -p "obj-$SUF"
    for m in $SRC; do
      n=$(basename $m)
      $Z cc -O2 -fPIC -target "$T" -DFT2_BUILD_LIBRARY -isystem shim -Iinclude -c src/$m.c -o "obj-$SUF/$n.o"
    done
    rm -f "libfreetype-$SUF.a"
    $Z ar rcs "libfreetype-$SUF.a" obj-$SUF/*.o
    rm -rf "obj-$SUF"
    echo "built libfreetype-$SUF.a for $T"
  done
fi
