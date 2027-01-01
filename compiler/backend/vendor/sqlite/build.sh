#!/bin/sh
# SQLite 3.54.1 amalgamation (sqlite.org, public domain) -> libsqlite-<target>.a
#
#   build.sh                      builds libsqlite-host.a (this machine), libsqlite-android.a
#                                 (aarch64-linux-android) and libsqlite-android-x86_64.a
#                                 (x86_64-linux-android, the emulator's ABI)
#   build.sh <name> <zig-triple>  builds libsqlite-<name>.a for one more target
#
# Needs zig ($RUU_ZIG or on PATH). The compiler links libsqlite-host.a for a host
# build, libsqlite-android.a for --target=aarch64-linux-android and
# libsqlite-android-x86_64.a for --target=x86_64-linux-android; any other target
# needs its own libsqlite-<name>.a built here, and the llvm backend says so when it
# is missing.
#
# `android` is the arm64 archive: that is the name every archive built before the
# x86_64 ABI existed carries, and the compiler still looks for it on arm64.
#
# The android object is built freestanding against ../bionic/include, which declares the bionic
# ABI by hand (zig ships no bionic headers); the device's libc.so resolves every
# symbol at load, the same trick the runtime in llvm.js uses. THREADSAFE=0 because a
# connection is never shared between threads here; OMIT_LOAD_EXTENSION because there
# is no dlopen on the freestanding targets.
set -e
Z=${RUU_ZIG:-zig}
DIR=$(cd "$(dirname "$0")" && pwd)
DEFS="-DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_OMIT_DEPRECATED -DSQLITE_DEFAULT_MEMSTATUS=0"

one() { # <out.a> <extra zig cc flags...>
  out=$1; shift
  # A build of all three archives takes about a minute, most of it one C file compiled three times.
  # Silence for that long reads as a hang, so each target says what it is doing.
  echo "sqlite: building $out${1:+ ($1)}" >&2
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  "$Z" cc -O2 -fPIC -ffunction-sections -fdata-sections $DEFS "$@" -c "$DIR/sqlite3.c" -o "$tmp/sqlite3.o"
  rm -f "$DIR/$out"
  "$Z" ar rcs "$DIR/$out" "$tmp/sqlite3.o"
  rm -rf "$tmp"
  trap - EXIT
}

if [ $# -eq 0 ]; then
  one libsqlite-host.a
  # RUU_VENDOR_HOST_ONLY=1 builds only the host archive (CI needs no device archive).
  if [ "${RUU_VENDOR_HOST_ONLY:-0}" != 1 ]; then
    one libsqlite-android.a -target aarch64-linux-android -ffreestanding -isystem "$DIR/../bionic/include"
    one libsqlite-android-x86_64.a -target x86_64-linux-android -ffreestanding -isystem "$DIR/../bionic/include"
  fi
else
  # The argument form takes a triple, so it has to add what that triple needs itself: a freestanding
  # Android object cannot see bionic headers (zig ships none) and declares them from
  # ../bionic/include. Without this the compile dies on the first `#include <stdio.h>` in the
  # amalgamation.
  case "$2" in
    *android*) one "libsqlite-$1.a" -target "$2" -ffreestanding -isystem "$DIR/../bionic/include" ;;
    *) one "libsqlite-$1.a" -target "$2" ;;
  esac
fi
