#!/bin/sh
# SQLite 3.54.1 amalgamation (sqlite.org, public domain) -> libsqlite-<target>.a
#
#   build.sh                      builds libsqlite-host.a (this machine) and
#                                 libsqlite-android.a (aarch64-linux-android)
#   build.sh <name> <zig-triple>  builds libsqlite-<name>.a for one more target
#
# Needs zig ($RUU_ZIG or on PATH). The compiler links libsqlite-host.a for a host
# build and libsqlite-android.a for --target=aarch64-linux-android; any other target
# needs its own libsqlite-<name>.a built here, and the llvm backend says so when it
# is missing.
#
# The android object is built freestanding against shim/, which declares the bionic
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
    one libsqlite-android.a -target aarch64-linux-android -ffreestanding -isystem "$DIR/shim"
  fi
else
  one "libsqlite-$1.a" -target "$2"
fi
