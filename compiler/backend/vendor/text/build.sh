#!/bin/sh
# ruu_text_glue -> libtextglue-{host,android}.a. Compile AFTER freetype/harfbuzz/sheenbidi.
# The glue uses the real headers at vendor build time; programs link the four .a files.
set -e
Z=${RUU_ZIG:-zig}
# RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
HOSTONLY=${RUU_VENDOR_HOST_ONLY:-0}
V=$(dirname "$0")
mkdir -p obj obja
$Z cc -O2 -fPIC -I$V/../freetype/include -I$V/../harfbuzz/src -I$V/../sheenbidi/Headers -c $V/ruu_text_glue.c -o obj/glue.o
  if [ "$HOSTONLY" != 1 ]; then
  $Z cc -O2 -fPIC -target aarch64-linux-android -isystem $V/shim -isystem $V/../freetype/shim -I$V/../freetype/include -I$V/../harfbuzz/src -I$V/../sheenbidi/Headers -c $V/ruu_text_glue.c -o obja/glue.o
  fi
rm -f libtextglue-host.a
$Z ar rcs libtextglue-host.a obj/glue.o
if [ "$HOSTONLY" != 1 ]; then
rm -f libtextglue-android.a
$Z ar rcs libtextglue-android.a obja/glue.o
fi
rm -rf obj obja
