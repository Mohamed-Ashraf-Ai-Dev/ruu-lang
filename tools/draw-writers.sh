#!/bin/bash
# Runs tests/draw_writers/main.ruu twice - on the host and, when a device is attached, on the phone -
# and compares the two runs field by field.
#
# WHY THIS EXISTS. A change that made the anti-aliased shapes emit spans instead of per-pixel plots
# rendered identically on the host and striped a phone. Every check we had was computed on the host, so
# every check compared the host renderer with itself: "pixel-identical" was true of the instrument and
# false of the product. This script is the check that would have caught it, because it compares the two
# machines instead of one of them against itself.
#
# The program prints one line:
#   draw_writers size=WxH plot=<c> rect=<c> span=<c> bad_rows=<n> first_bad_row=<n> fb=<hex> surface=<hex>
#     plot/rect/span  a checksum of the framebuffer after the same picture was drawn through each
#                     writer. plot and rect MUST agree: both are opaque, and an opaque span has to
#                     write what a full-coverage pixel writes. span draws the same picture with a
#                     translucent colour, so its checksum is different by design and is compared
#                     between the two machines, not against the other two.
#     bad_rows        rows whose pixels did not read back as they were written (0 expected).
#     fb              FNV-1a over the framebuffer the writers wrote.
#     clip/fp         the same checksum for a picture drawn under a clip a third of the screen wide,
#                     and under one whose edge falls inside a pixel. A full-width run cannot tell a row
#                     stride from a clip width because at full width they are the same number; a
#                     narrow clip can.
#     surface         FNV-1a, same algorithm, over what the display surface held after the blit and
#                     before the swap. On the host these are the same buffer and cannot disagree; on a
#                     device, fb != surface names the blit or the upload and nothing else.
#
# Contract:
#   - node on PATH; RUU_ZIG pointing at a zig, or zig on PATH (the LLVM backend needs it).
#   - a device is optional: with adb and an installed app that runs this program, the phone's line is
#     compared with the host's; without one the script proves the host half and says so.
#   - RUU_PROBE_PKG / RUU_PROBE_ACTIVITY name the installed app; RUU_DEVICE_OUT is the evidence dir.
#
# What it cannot prove without a device: anything about the phone. It says UNPROVEN rather than PASS.
set -uo pipefail

ADB="${ADB:-}"
if [ -z "$ADB" ]; then
  if command -v adb >/dev/null 2>&1; then ADB=adb
  elif [ -n "${ANDROID_HOME:-}" ] && [ -x "$ANDROID_HOME/platform-tools/adb" ]; then ADB="$ANDROID_HOME/platform-tools/adb"
  elif [ -n "${ANDROID_SDK_ROOT:-}" ] && [ -x "$ANDROID_SDK_ROOT/platform-tools/adb" ]; then ADB="$ANDROID_SDK_ROOT/platform-tools/adb"
  else ADB=adb
  fi
fi
PKG="${RUU_PROBE_PKG:-${RUU_DEVICE_PACKAGE:-}}"
ACTIVITY="${RUU_PROBE_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then OUT="$RUU_DEVICE_OUT/drawwriters"; else OUT="shots-drawwriters"; fi
mkdir -p "$OUT"
LOG="$OUT/log.txt"
: > "$LOG"
say() { echo "$*" | tee -a "$LOG"; }

ZIG="${RUU_ZIG:-$(command -v zig || true)}"
if [ -z "$ZIG" ]; then say "FAIL: no zig (set RUU_ZIG)"; exit 1; fi
export RUU_ZIG="$ZIG"

BUILD=/tmp/drawwriters
say "== host build"
# apps/naql/host_bridge_stub.c is naql's own host bridge and exists only on the branch that adds the
# app; a tree without it must still build this probe, so the link is added only when the file is here.
STUB=""
[ -f apps/naql/host_bridge_stub.c ] && STUB="--link=apps/naql/host_bridge_stub.c"
# shellcheck disable=SC2086
node bin/ruu.js build tests/draw_writers/main.ruu --backend=llvm --module-root=engine/gpu \
  --link=fb/shim_env.c $STUB --android-gfx --cap=args --out="$BUILD" \
  >>"$LOG" 2>&1 || { say "FAIL: host build"; tail -5 "$LOG"; exit 1; }
HOST_OUT=$(SHIM_W=1080 SHIM_H=2400 "$BUILD/program" 2>>"$LOG")
HOST_LINE=$(printf '%s\n' "$HOST_OUT" | grep '^draw_writers size=' | tail -1)
HOST_ANIM=$(printf '%s\n' "$HOST_OUT" | grep '^draw_writers anim' | tail -1)
if [ -z "$HOST_LINE" ]; then say "FAIL: the host run printed nothing"; exit 1; fi
say "HOST  $HOST_LINE"
field() { printf '%s\n' "$1" | tr ' ' '\n' | sed -n "s/^$2=//p"; }

# The host can already prove one thing: the opaque span writes what a full-coverage pixel writes.
if [ "$(field "$HOST_LINE" plot)" != "$(field "$HOST_LINE" rect)" ]; then
  say "RED: host plot != rect ($(field "$HOST_LINE" plot) vs $(field "$HOST_LINE" rect)) - the opaque span writer does not agree with the pixel writer"
  exit 1
fi
if [ "$(field "$HOST_LINE" bad_rows)" != "0" ]; then
  say "RED: host readback found $(field "$HOST_LINE" bad_rows) wrong rows, first at $(field "$HOST_LINE" first_bad_row) - a writer is landing pixels at the wrong address on the host"
  exit 1
fi
say "PASS: host plot == rect and every pixel read back as written"

# The animation on the host: it must be clean, because on the host the surface and the framebuffer
# are the same buffer and cannot disagree. A mismatch here would mean the harness itself is broken,
# and it is cheaper to find that out before a device run than during one.
if [ -z "$HOST_ANIM" ]; then
  say "RED: the host printed no animation line, so the moving-frame half of the probe did not run"
  exit 1
fi
say "HOST ANIM $HOST_ANIM"
case "$HOST_ANIM" in
  *"mismatches=0 "*) say "PASS: every host animated frame had a surface equal to its buffer" ;;
  *) say "RED: on the host, $HOST_ANIM - a frame's surface was not its buffer, which on one buffer means the harness is wrong"; exit 1 ;;
esac

if [ -z "$PKG" ] || ! command -v "$ADB" >/dev/null 2>&1 || ! "$ADB" get-state >/dev/null 2>&1; then
  # EXIT 2, NOT 0. This said UNPROVEN and exited 0, so the emulator job printed a green tick over a
  # run that compared nothing: on 27 Dec 2026 that is exactly what happened, in the harness built to
  # catch greens that mean nothing. A run that could not measure is a PRECONDITION, the third state
  # this repository already uses (0 PASS, 2 PRECONDITION, anything else RED), and the workflow fails
  # on 2 as well as on 1.
  say "PRECONDITION: no device (set RUU_PROBE_PKG, or RUU_DEVICE_PACKAGE as the emulator workflow does) - the phone half is the half that failed, so this run proves nothing about the phone"
  exit 2
fi

say "== device run ($PKG)"
"$ADB" logcat -c >>"$LOG" 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >>"$LOG" 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am force-stop "$PKG" >>"$LOG" 2>&1 || true
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program >>"$LOG" 2>&1 || true
DEV_LINE=""
for _ in $(seq 1 150); do
  sleep 1
  DEV_LINE=$("$ADB" logcat -d -s ruu:I 2>>"$LOG" | grep -o 'draw_writers size=.*' | tail -1)
  [ -n "$DEV_LINE" ] && break
done
"$ADB" logcat -d -s ruu:I > "$OUT/logcat.txt" 2>>"$LOG" || true
if [ -z "$DEV_LINE" ]; then
  say "FAIL: the device printed no draw_writers line (see $OUT/logcat.txt) - nothing was measured"
  exit 1
fi
say "DEVICE $DEV_LINE"

rc=0
for k in plot rect span bad_rows fb surface clip fb_clip surface_clip fp fb_fp surface_fp \
         surface_size guessed rgb rgb_clip rgb_fp tex_presents; do
  h=$(field "$HOST_LINE" "$k"); d=$(field "$DEV_LINE" "$k")
  if [ "$h" = "$d" ]; then say "PASS: $k agrees ($h)"; else say "RED: $k differs - host $h, device $d"; rc=1; fi
done
for pair in "fb:surface" "fb_clip:surface_clip" "fb_fp:surface_fp"; do
  a=${pair%%:*}; b=${pair##*:}
  if [ "$(field "$DEV_LINE" "$a")" != "$(field "$DEV_LINE" "$b")" ]; then
    say "RED: on the device $a and $b differ - the writers drew one picture and the display was handed another, so the fault is the blit or the upload"
    rc=1
  else
    say "PASS: on the device $a and $b hold the same picture"
  fi
done
# THE ANIMATION. A static probe cannot see a tear: if every frame is the same bytes, a frame carrying
# another frame's rows looks exactly like a correct one. The probe therefore draws 60 different frames
# and compares the framebuffer hash with the surface hash for each, and the number that matters is
# mismatches: a frame whose surface is not its buffer, named by index.
DEV_ANIM=$("$ADB" logcat -d -s ruu:I 2>>"$LOG" | grep -o 'draw_writers anim .*' | tail -1)
if [ -z "$DEV_ANIM" ]; then
  say "RED: the device printed no animation line, so nothing about a moving frame was measured"
  rc=1
else
  say "DEVICE ANIM $DEV_ANIM"
  anim_field() { printf '%s\n' "$DEV_ANIM" | tr ' ' '\n' | sed -n "s/^$1=//p"; }
  if [ "$(anim_field mismatches)" = "0" ]; then
    say "PASS: every one of $(anim_field frames) animated frames had a surface equal to its buffer"
  else
    say "RED: $(anim_field mismatches) of $(anim_field frames) animated frames had a surface that was not their buffer, first at frame $(anim_field first_bad_frame)"
    rc=1
  fi
fi
exit "$rc"
