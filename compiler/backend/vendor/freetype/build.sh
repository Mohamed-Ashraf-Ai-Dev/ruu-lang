#!/bin/sh
# FreeType 2.13.3 (savannah.gnu.org/releases/freetype) -> libfreetype-{host,android}.a
# android target is freestanding: shim/ declares the libc symbols bionic provides at load.
set -e
Z=${RUU_ZIG:-zig}
# RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
HOSTONLY=${RUU_VENDOR_HOST_ONLY:-0}
# ftbase.c already #includes ftadvanc/ftcalc/ftcolor/ftdbgmem/fterrors/ftfntfmt/ftgloadr/
# fthash/ftlcdfil/ftmac/ftobjs/ftoutln/ftpsprop/ftrfork/ftsnames/ftstream/fttrigon/ftutil,
# so those must NOT be compiled separately (duplicate symbols at link).
SRC="base/ftbase base/ftbbox base/ftbitmap base/ftglyph base/ftinit base/ftsystem base/ftdebug base/ftmm base/ftstroke base/ftsynth base/fttype1 base/ftwinfnt base/ftgasp base/ftbdf base/ftcid base/ftfstype base/ftpatent base/ftpfr truetype/truetype sfnt/sfnt cff/cff psaux/psaux pshinter/pshinter psnames/psnames type1/type1 cid/type1cid bdf/bdf pcf/pcf pfr/pfr type42/type42 winfonts/winfnt gzip/ftgzip smooth/smooth raster/raster autofit/autofit sdf/sdf svg/svg lzw/ftlzw"
mkdir -p obj obja
for m in $SRC; do
  n=$(basename $m)
  $Z cc -O2 -fPIC -DFT2_BUILD_LIBRARY -Iinclude -c src/$m.c -o obj/$n.o
  if [ "$HOSTONLY" != 1 ]; then
    $Z cc -O2 -fPIC -target aarch64-linux-android -DFT2_BUILD_LIBRARY -isystem shim -Iinclude -c src/$m.c -o obja/$n.o
  fi
done
rm -f libfreetype-host.a
$Z ar rcs libfreetype-host.a obj/*.o
if [ "$HOSTONLY" != 1 ]; then
  rm -f libfreetype-android.a
  $Z ar rcs libfreetype-android.a obja/*.o
fi
rm -rf obj obja
