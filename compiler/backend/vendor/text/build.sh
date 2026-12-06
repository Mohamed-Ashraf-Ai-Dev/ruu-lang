#!/bin/sh
# ruu_text_glue -> libtextglue-host.a, libtextglue-android.a (arm64) and
# libtextglue-android-x86_64.a. Compile AFTER freetype/harfbuzz/sheenbidi.
# The glue uses the real headers at vendor build time; programs link the four .a files.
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
V=$(dirname "$0")
mkdir -p obj
$Z cc -O2 -fPIC -I$V/../freetype/include -I$V/../harfbuzz/src -I$V/../sheenbidi/Headers -c $V/ruu_text_glue.c -o obj/glue.o
rm -f libtextglue-host.a
$Z ar rcs libtextglue-host.a obj/glue.o
rm -rf obj
if [ "$HOSTONLY" != 1 ]; then
  for T in $ANDROID_TRIPLES; do
    SUF=$(android_suffix "$T")
    mkdir -p "obj-$SUF"
    $Z cc -O2 -fPIC -target "$T" -isystem $V/shim -isystem $V/../freetype/shim -I$V/../freetype/include -I$V/../harfbuzz/src -I$V/../sheenbidi/Headers -c $V/ruu_text_glue.c -o "obj-$SUF/glue.o"
    rm -f "libtextglue-$SUF.a"
    $Z ar rcs "libtextglue-$SUF.a" obj-$SUF/glue.o
    rm -rf "obj-$SUF"
    echo "built libtextglue-$SUF.a for $T"
  done
fi
