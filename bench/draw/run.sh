#!/bin/bash
# bench/draw/run.sh [app-dir] - build and run the drawing-path instruments.
#
#   bash bench/draw/run.sh              # the engine benches: microbench and the shadow cache
#   bash bench/draw/run.sh apps/naql    # ... and one app's screens, if that app is checked out
#
# RUU_ZIG must point at a zig distribution (the llvm backend needs it), and SHIM_W/SHIM_H choose the
# phone size to measure: 1080x2400 is the size the apps are designed at.
#
# NOTHING HERE LINKS A FILE THAT IS NOT IN THE TREE. An app's host bridge stub is that app's, and an
# app may not be checked out; the stub is linked only when the caller names one and it exists. A bench
# that needs a missing file is a bench that only ever ran on one machine, and its numbers cannot be
# checked by anyone - which is worse than no bench.
set -uo pipefail
APP=${1:-}
W=${SHIM_W:-1080}
H=${SHIM_H:-2400}
OUT=${OUT:-/tmp/ruu-drawbench}
STUB=${STUB:-}
if [ -z "${RUU_ZIG:-}" ]; then
  echo "bench/draw: set RUU_ZIG to a zig distribution; the llvm backend needs it" >&2
  exit 2
fi
if [ -n "$STUB" ] && [ ! -f "$STUB" ]; then
  echo "bench/draw: STUB=$STUB is set but is not a file; unset it or point it at the stub" >&2
  exit 2
fi
build() { # <entry> <outdir> <extra module roots...>
  local entry=$1 out=$2; shift 2
  local roots=()
  local links=(--link=fb/shim_env.c)
  local r
  for r in "$@"; do roots+=(--module-root="$r"); done
  [ -n "$STUB" ] && links+=(--link="$STUB")
  node bin/ruu.js build "$entry" --backend=llvm "${roots[@]}" \
    "${links[@]}" --android-gfx --cap=args --cap=env --out="$out" >/dev/null || return 1
}
build bench/draw/microbench.ruu "$OUT/micro" engine/gpu || { echo "microbench build failed" >&2; exit 1; }
echo "== engine, ${W}x${H}, one run each; read the ratios, not the milliseconds"
SHIM_W=$W SHIM_H=$H "$OUT/micro/program"
build bench/draw/shadowbench.ruu "$OUT/shadow" engine/gpu || { echo "shadowbench build failed" >&2; exit 1; }
echo "== one shadow, ${W}x${H}: cold is the mask build, warm is the blit of a cached mask"
SHIM_W=$W SHIM_H=$H "$OUT/shadow/program"
build bench/draw/shadowslots.ruu "$OUT/slots" engine/gpu || { echo "shadowslots build failed" >&2; exit 1; }
echo "== ten cards in three sizes, ${W}x${H}: the stack is the control, prim is the primitive"
for ORDER in grid alt same; do
  ORDER=$ORDER SHIM_W=$W SHIM_H=$H "$OUT/slots/program"
done
if [ -n "$APP" ]; then
  [ -f "$APP/ruu.json" ] || { echo "bench/draw: $APP has no ruu.json" >&2; exit 1; }
  build bench/draw/hostperf.ruu "$OUT/app" "$APP" engine/gpu || { echo "app harness build failed" >&2; exit 1; }
  echo "== $APP, ${W}x${H}, min of one run each screen plus five steady frames"
  SHIM_W=$W SHIM_H=$H "$OUT/app/program"
fi
