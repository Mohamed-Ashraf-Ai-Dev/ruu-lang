#!/bin/bash
# bench/draw/run.sh [app-dir] - build and run the drawing-path instruments.
#
#   bash bench/draw/run.sh              # the engine microbenchmark only
#   bash bench/draw/run.sh apps/naql    # ... and one app's screens
#
# RUU_ZIG must point at a zig distribution (the llvm backend needs it), and SHIM_W/SHIM_H choose the
# phone size to measure: 1080x2400 is the size the apps are designed at.
set -uo pipefail
APP=${1:-}
W=${SHIM_W:-1080}
H=${SHIM_H:-2400}
OUT=${OUT:-/tmp/ruu-drawbench}
STUB=${STUB:-apps/naql/host_bridge_stub.c}
if [ -z "${RUU_ZIG:-}" ]; then
  echo "bench/draw: set RUU_ZIG to a zig distribution; the llvm backend needs it" >&2
  exit 2
fi
build() { # <entry> <outdir> <extra module roots...>
  local entry=$1 out=$2; shift 2
  local roots=()
  local r
  for r in "$@"; do roots+=(--module-root="$r"); done
  node bin/ruu.js build "$entry" --backend=llvm "${roots[@]}" \
    --link=fb/shim_env.c --link="$STUB" --android-gfx --cap=args --out="$out" >/dev/null || return 1
}
build bench/draw/microbench.ruu "$OUT/micro" engine/gpu || { echo "microbench build failed" >&2; exit 1; }
echo "== engine, ${W}x${H}, one run each; read the ratios, not the milliseconds"
SHIM_W=$W SHIM_H=$H "$OUT/micro/program"
if [ -n "$APP" ]; then
  [ -f "$APP/ruu.json" ] || { echo "bench/draw: $APP has no ruu.json" >&2; exit 1; }
  build bench/draw/hostperf.ruu "$OUT/app" "$APP" engine/gpu || { echo "app harness build failed" >&2; exit 1; }
  echo "== $APP, ${W}x${H}, min of one run each screen plus five steady frames"
  SHIM_W=$W SHIM_H=$H "$OUT/app/program"
fi
