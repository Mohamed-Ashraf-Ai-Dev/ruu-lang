#!/bin/sh
# SDL 3.4.22 (github.com/libsdl-org/SDL, zlib licence) -> libSDL3-<target>.a
#
#   build.sh                          builds libSDL3-host.a for this machine
#   build.sh <zig> <triple> <out.a>   builds one target and writes exactly <out.a>
#
# Needs zig ($RUU_ZIG or on PATH). No CMake, no configure, no generated header: sources.txt is the
# file list and config/SDL_build_config.h is the configuration, both committed.
#
# The subset: 230 of SDL's sources - the ones its own build compiles for the option set in the
# config - plus the headers they include and the public include/ tree. README.md says how to add a
# subsystem back.
#
# A file in sources.txt that is not in the tree is a hard error that names every missing file: a
# silently short archive links and then behaves differently, which is the failure this list exists
# to prevent. tests/sdl3_vendor.test.js checks the same list without needing zig.
#
# Linux only for now. Android and wasm have no config here: SDL3's browser target is Emscripten,
# not wasi, and its Android build expects the NDK. A non-Linux triple gets that message, not a
# linker error three minutes in.
set -e
Z=${RUU_ZIG:-zig}
DIR=$(cd "$(dirname "$0")" && pwd)
LIST="$DIR/sources.txt"
CFG="$DIR/config"
INC="$DIR/include"
SRC="$DIR"
X11="$DIR/x11include"

missing=$(while read -r f; do [ -f "$DIR/$f" ] || echo "$f"; done < "$LIST")
if [ -n "$missing" ]; then
  echo "sdl3: sources.txt names files that are not in the tree:" >&2
  echo "$missing" | sed 's/^/  /' >&2
  exit 1
fi

FLAGS="-fPIC -O2 -ffunction-sections -fdata-sections -fno-strict-aliasing -D_REENTRANT -DSDL_STATIC_LIB -DUSING_GENERATED_CONFIG_H -DSDL_BUILD_MAJOR_VERSION=3 -DSDL_BUILD_MINOR_VERSION=4 -DSDL_BUILD_MICRO_VERSION=22 -DEGL_NO_X11 -DMESA_EGL_NO_X11_HEADERS -I$CFG -I$X11 -I$INC -I$SRC -I$SRC/src -idirafter $SRC/src/video/khronos"

one() { # <zig cc target flag> <out.a> <object-dir-name>
  target=$1; out=$2; objdir="$DIR/obj-$3"
  mkdir -p "$objdir"
  jobs=$( (nproc 2>/dev/null || echo 4) )
  # An object already there is not rebuilt, so a killed run resumes instead of starting over.
  # shellcheck disable=SC2016
  while read -r f; do echo "$f"; done < "$LIST" | xargs -P "$jobs" -I{} sh -c \
    'o="'"$objdir"'/$(echo "{}" | tr "/" "_").o"; [ -f "$o" ] || "'"$Z"'" cc '"$target"' '"$FLAGS"' -c "'"$DIR"'/{}" -o "$o"' \
    || { echo "sdl3: a compile failed, see the line above" >&2; exit 1; }
  rm -f "$out"
  "$Z" ar rcs "$out" "$objdir"/*.o
  echo "built $out"
}

case "$1" in
  '') one "-target x86_64-linux-gnu" "$DIR/libSDL3-host.a" host ;;
  *android*|*wasi*|*windows*|*macos*|*darwin*)
    echo "sdl3: this vendor builds Linux targets only; $2 is not one of them (see README.md)" >&2
    exit 2 ;;
  *)
    [ $# -eq 3 ] || { echo "usage: build.sh | build.sh <zig> <triple> <out.a>" >&2; exit 2; }
    # THE ZIG PATH THE CALLER PASSED IS THE ONE TO USE, for the same reason as miniz's and pcre2's
    # Z line: this form documents a zig argument, and the compiler passes one without exporting
    # RUU_ZIG, so reading only the environment sent it to a bare `zig` from PATH.
    Z=$1
    case "$2" in *linux*) one "-target $2" "$3" "$(echo "$2" | tr '/' '_')" ;; *) echo "sdl3: only *-linux-* triples are configured here" >&2; exit 2 ;; esac ;;
esac
