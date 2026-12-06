#!/bin/sh
# SheenBidi 2.6 (https://github.com/Tehreer/SheenBidi) ->
# libsheenbidi-host.a, libsheenbidi-android.a (arm64) and libsheenbidi-android-x86_64.a
# run from this directory; requires RUU_ZIG env (path to zig binary)
#
# One archive per Android ABI; `android` is arm64, the name every archive built before x86_64
# existed carries (the compiler still looks for it on arm64).
set -e
Z=${RUU_ZIG:-zig}
# RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
HOSTONLY=${RUU_VENDOR_HOST_ONLY:-0}
# The Android ABIs to build; override to build a subset (space separated list of triples).
ANDROID_TRIPLES=${RUU_ANDROID_TRIPLES:-"aarch64-linux-android x86_64-linux-android"}
android_suffix() { case "$1" in aarch64-*) echo android ;; *) echo "android-${1%%-*}" ;; esac; }
mkdir -p obj
for f in Source/*.c; do
  o=obj/$(basename "$f" .c).o
  $Z cc -O2 -fPIC -IHeaders -ISource -c "$f" -o "$o"
done
rm -f libsheenbidi-host.a
$Z ar rcs libsheenbidi-host.a obj/*.o
rm -rf obj
if [ "$HOSTONLY" != 1 ]; then
  for T in $ANDROID_TRIPLES; do
    SUF=$(android_suffix "$T")
    mkdir -p "obj-$SUF"
    for f in Source/*.c; do
      $Z cc -O2 -fPIC -target "$T" -isystem shim -IHeaders -ISource -c "$f" -o "obj-$SUF/$(basename "$f" .c).o"
    done
    rm -f "libsheenbidi-$SUF.a"
    $Z ar rcs "libsheenbidi-$SUF.a" obj-$SUF/*.o
    rm -rf "obj-$SUF"
    echo "built libsheenbidi-$SUF.a for $T"
  done
fi
