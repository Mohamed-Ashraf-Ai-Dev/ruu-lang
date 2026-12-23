#!/bin/sh
# Builds libpcre2-<target>.a from the vendored PCRE2 10.45 sources (8-bit code units, Unicode on).
#
#   build.sh
#     libpcre2-host.a, libpcre2-android-arm64.a, libpcre2-android-x86_64.a, libpcre2-wasm32-wasi.a
#     into this directory. RUU_VENDOR_HOST_ONLY=1 builds only the host archive.
#   build.sh <zig> <target-triple> <out.a>
#     One archive for one target, written to the path <out.a> (the compiler builds into a cache
#     directory, so this form must not write here). An Android triple also gets the freestanding
#     flags and the bionic include, because that is what an Android archive is.
#
# Needs zig ($RUU_ZIG or on PATH). This is the "build it by hand" path PCRE2 documents in
# NON-AUTOTOOLS-BUILD: config.h and pcre2.h are the distributed .generic files (config.h edited to
# SUPPORT_PCRE2_8 + SUPPORT_UNICODE + HAVE_MEMMOVE, which is the whole of this library's
# configuration), pcre2_chartables.c is the distributed .dist copy of the standard tables, and the
# source list is the 8-bit one that document prints. No configure, no CMake, no generated headers
# beyond those two files, which are committed here rather than produced at build time: a header
# generated on the build machine is a header that can differ between machines.
#
# JIT is NOT enabled. pcre2_jit_compile.c is still compiled, because without SUPPORT_JIT it builds
# the dummy functions PCRE2 expects. JIT would mean writable-executable memory, which Android
# refuses for an app's own pages on many devices and which the wasm target has no notion of.
#
# The Android objects are freestanding against ../bionic/include (bionic declared by hand), like every other
# vendored archive here; the device's libc.so resolves the symbols at load.
set -e
# THE ZIG PATH THE CALLER PASSED IS THE ONE TO USE. The three-argument form documents a zig
# argument and this line used to read only RUU_ZIG, so a caller that passed a zig path without
# exporting it - which is what the compiler does - got a bare `zig` from PATH, or "zig: Permission
# denied" when PATH held something that was not one. $1 is unset in the no-argument form, so that
# path still falls back to RUU_ZIG and then to PATH.
Z=${1:-${RUU_ZIG:-zig}}
DIR=$(cd "$(dirname "$0")" && pwd)
DEFS="-DPCRE2_CODE_UNIT_WIDTH=8 -DPCRE2_STATIC -DHAVE_CONFIG_H"
SRCS="pcre2_auto_possess pcre2_chkdint pcre2_chartables pcre2_compile pcre2_compile_class pcre2_config pcre2_context pcre2_convert pcre2_dfa_match pcre2_error pcre2_extuni pcre2_find_bracket pcre2_jit_compile pcre2_maketables pcre2_match pcre2_match_data pcre2_newline pcre2_ord2utf pcre2_pattern_info pcre2_script_run pcre2_serialize pcre2_string_utils pcre2_study pcre2_substitute pcre2_substring pcre2_tables pcre2_ucd pcre2_valid_utf pcre2_xclass"

extra_for() { # <triple>: what an Android object needs beyond the common flags
  case "$1" in
    *android*) printf '%s' "-ffreestanding -isystem $DIR/../bionic/include" ;;
    *) printf '' ;;
  esac
}

one() { # <out.a> <extra zig cc flags...>
  out=$1; shift
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  objs=""
  for s in $SRCS; do
    # shellcheck disable=SC2086
    "$Z" cc -O2 -fPIC -ffunction-sections -fdata-sections $DEFS -I"$DIR" "$@" -c "$DIR/$s.c" -o "$tmp/$s.o"
    objs="$objs $tmp/$s.o"
  done
  rm -f "$out"
  # shellcheck disable=SC2086
  "$Z" ar rcs "$out" $objs
  rm -rf "$tmp"
  trap - EXIT
}

if [ $# -eq 0 ]; then
  one "$DIR/libpcre2-host.a"
  if [ "${RUU_VENDOR_HOST_ONLY:-0}" != 1 ]; then
    # shellcheck disable=SC2046
    one "$DIR/libpcre2-android-arm64.a" -target aarch64-linux-android $(extra_for aarch64-linux-android)
    # shellcheck disable=SC2046
    one "$DIR/libpcre2-android-x86_64.a" -target x86_64-linux-android $(extra_for x86_64-linux-android)
    one "$DIR/libpcre2-wasm32-wasi.a" -target wasm32-wasi
  fi
elif [ $# -eq 3 ]; then
  # shellcheck disable=SC2046
  one "$3" -target "$2" $(extra_for "$2")
else
  echo "usage: build.sh                          (all four archives, into this directory)" >&2
  echo "       build.sh <zig> <triple> <out.a>   (one archive, written to out.a)" >&2
  exit 2
fi
