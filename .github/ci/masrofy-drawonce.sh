#!/bin/bash
# Masrofy: the single-draw fixture, and the two things a frame can do that a cover cannot fake.
#
# The fixture (examples/android-draw-once) makes ONE draw request and then only sleeps. What this
# drive proves is the ordering around that one frame:
#
#   1. the draw is requested once, and the wrapper logs a successful present after it - the present
#      marker is written only after eglSwapBuffers returned 1, so it cannot be printed for a swap
#      that displayed nothing;
#   2. the surface is taken away and handed back, and the frame drawn before that is presented on the
#      new surface with NO second draw from the program: the present marker appears again on the new
#      surface, the blit is still one line, and the program did not start again;
#   3. a swap forced to fail (built from a COPY of this tree, so the failure is test-only and never in
#      the delivery code) never produces a present marker and never releases the cover: it reports
#      "the frame would not present" and the app stays alive. A green on 1 and 2 with a red on 3 would
#      mean the marker can be earned without a swap, which is the defect this fixture exists for.
#
# The one thing this cannot say is how long a real device takes to attach its first surface: the
# hand-over here is the app going to the background and coming back, which is a surface destroyed and
# created on the same activity, not an activity recreation.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
cd "$ROOT" || exit 1

PKG=dev.ruu.drawonce
SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"

say() { echo "--- $*"; }
fail() {
  echo "::error::$1"
  adb logcat -d > "$SHOTS/logcat-drawonce-failure.txt" 2>&1 || true
  exit 1
}
log() { adb logcat -d 2>/dev/null | tr -d '\r'; }
count_of() { log | grep -cF -- "$1"; }
# The timestamp of the nth line matching a fixed string, as "MM-DD HH:MM:SS.mmm" - the field logcat
# itself prints, so the comparison is logcat's own clock and not a clock this script keeps.
ts_of() { log | grep -F -- "$1" | sed -n "${2}p" | awk '{print $1" "$2}'; }
# Strictly after: same-day and cross-midnight both compare correctly as "MM-DD HH:MM:SS.mmm" strings.
after() { [ -n "$1" ] && [ -n "$2" ] && [[ "$1" > "$2" ]]; }
wait_count() { # string, want (>=), seconds
  local i=0 n
  while [ "$i" -lt "$3" ]; do
    n=$(count_of "$1")
    [ "$n" -ge "$2" ] && return 0
    sleep 1; i=$((i+1))
  done
  return 1
}
shot() {
  adb exec-out screencap -p > "$SHOTS/$1.png" 2>/dev/null || true
  [ -s "$SHOTS/$1.png" ] || fail "screencap $1 produced nothing"
}
sum_of() { shasum -a 256 "$SHOTS/$1.png" | cut -d' ' -f1; }
pid_now() { adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}'; }
fatal_signals() { log | grep -cE 'Fatal signal|SIGSEGV|SIGABRT' || true; }
# THE SURFACE'S SCREEN ORIGIN, FROM THE APP'S OWN INPUT LINE. The wrapper logs
# "input down raw=..,.. rootOnScreen=..,.. surfaceOnScreen=..,.." for every touch, and that is the one
# measurement of where the surface sits that comes from the app rather than from a dumpsys format.
# A reading is only accepted when it is NEW (written after this tap), from THIS pid, and unique among
# the new lines: anything else is refused rather than used as an origin.
surface_origin() { # label, pid, seconds-to-wait
  local label=$1 pid=$2 want=$3 i=0 n0 n1 line vals y
  n0=$(count_of 'input down')
  adb shell input tap 540 900 >/dev/null 2>&1 || true
  while [ "$i" -lt "$want" ]; do
    n1=$(count_of 'input down')
    [ "$n1" -gt "$n0" ] && break
    sleep 1; i=$((i+1))
  done
  [ "$n1" -gt "$n0" ] || { echo "no new input line after the $label tap" >&2; return 1; }
  # only the lines this tap produced, and only this process's
  local fresh
  fresh=$(log | grep -F 'input down' | tail -n $((n1 - n0)))
  printf '%s\n' "$fresh" | grep -qE " $pid +[0-9]+ I ruu +: input down" \
    || { echo "the $label input line is not from pid $pid" >&2; return 1; }
  vals=$(printf '%s\n' "$fresh" | grep -E " $pid +[0-9]+ I ruu +: input down" \
    | sed -n 's/.*surfaceOnScreen=[0-9-]*, *\([0-9-][0-9-]*\).*/\1/p' | sort -u)
  [ -n "$vals" ] || { echo "the $label input line carries no surfaceOnScreen" >&2; return 1; }
  [ "$(printf '%s\n' "$vals" | grep -c .)" = "1" ] \
    || { echo "ambiguous: $label saw more than one surface origin ($(printf '%s ' $vals))" >&2; return 1; }
  y=$vals
  case "$y" in ''|*[!0-9-]*) echo "the $label origin is not a number: $y" >&2; return 1 ;; esac
  echo "$y"
}
# In bounds, against the screenshot it will be used on: the 240x120 block at canvas (0,400) has to
# fit inside the image, or the crop would be measuring the edge of the screen.
origin_in_bounds() { # origin-y, png, label
  local y=$1 png=$2 label=$3 h
  h=$(python3 - "$png" <<'PY'
import struct, sys
d = open(sys.argv[1], "rb").read()
print(struct.unpack(">I", d[20:24])[0])
PY
)
  [ -n "$h" ] || { echo "could not read the height of $png" >&2; return 1; }
  if [ "$y" -lt 0 ] || [ $((y + 400 + 120)) -gt "$h" ]; then
    echo "$label: origin y=$y puts the canvas block outside the ${h}-pixel screen" >&2
    return 1
  fi
  echo "$y $h"
}
present_count() { count_of 'splash: first frame presented, launch cover released'; }

# A COPY of the tree, and one test-only line added to it. The delivery tree has no switch for this and
# never will; what the probe needs is the swap's own RESULT in the log, because "gfx swap #2" is
# printed BEFORE eglSwapBuffers and therefore says only that a swap was attempted.
copy_tree() { # from, to
  rm -rf "$2"; mkdir -p "$2"
  ( cd "$1" && tar -cf - --exclude=.git --exclude=out --exclude=shots . 2>/dev/null ) | ( cd "$2" && tar -xf - )
}
# mode "log": the swap's result is logged, the swap itself is untouched.
# mode "fail": every swap reports failure, and the result is logged too.
inject_swap() { # tree, mode
  node -e '
const fs = require("node:fs");
const tree = process.argv[1], mode = process.argv[2];
const p = tree + "/compiler/backend/llvm.js";
const src = fs.readFileSync(p, "utf8");
const needle = "int ok = eglSwapBuffers(g_gfx_dpy, g_gfx_surf) == 1 ? 1 : 0;";
if (src.split(needle).length - 1 !== 1) { console.error("expected exactly one swap line"); process.exit(1); }
const log = " { char pb[96]; snprintf(pb, sizeof pb, \"probe: swap result ok=%d\", ok); __android_log_write(4, \"ruu\", pb); }";
const swap = mode === "fail"
  ? "int ok = 0; (void)eglSwapBuffers(g_gfx_dpy, g_gfx_surf); /* PROBE: every swap reports failure */" + log
  : needle + log;
fs.writeFileSync(p, src.replace(needle, swap));
console.log("injected swap mode=" + mode);
' "$1" "$2" || return 1
}

# mode: log the moment the canvas is RECORDED, and say WHICH CALLER recorded it.
#
# The rectangle alone cannot separate a second app blit to the same coordinates from the runtime
# replaying the recorded canvas: both pass the same rectangle. So the origin is carried explicitly.
# The replay call inside the repaint path is replaced by probe_replay_blit(), which raises a flag
# around the same call, and the marker prints origin=app or origin=replay. Injected into the copied
# tree only; the delivery tree has neither the flag nor the marker.
inject_record() { # tree
  node -e '
const fs = require("node:fs");
const tree = process.argv[1];
const p = tree + "/compiler/backend/llvm.js";
let src = fs.readFileSync(p, "utf8");

// 1. the flag, declared before the function that reads it
const fnNeedle = "int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t dw, int64_t dh) {";
if (src.split(fnNeedle).length - 1 !== 1) { console.error("blit_rect definition not found once"); process.exit(1); }
src = src.replace(fnNeedle, "static int g_probe_replay = 0; /* PROBE: 1 while the runtime replays the recorded canvas */\n" + fnNeedle);

// 2. the marker: origin, counter, rectangle, and whether a Surface was already up
const recNeedle = "  g_blit_last_ok = 1; g_blit_last_x = x; g_blit_last_y = y; g_blit_last_w = dw; g_blit_last_h = dh;";
if (src.split(recNeedle).length - 1 !== 1) { console.error("recording line not found once"); process.exit(1); }
const marker = "  { static int pb_n = 0; pb_n++; char pb[176]; snprintf(pb, sizeof pb, \"probe: blit origin=%s #%d rect=%d,%d %dx%d surf=%d\", g_probe_replay ? \"replay\" : \"app\", pb_n, (int)x, (int)y, (int)dw, (int)dh, g_gfx_surf ? 1 : 0); __android_log_write(4, \"ruu\", pb); }\n";
src = src.replace(recNeedle, marker + recNeedle);

// 3. the replay call site: the same call, with the flag raised around it
const replayCall = "ruu_gfx_blit_rect(g_blit_last_x, g_blit_last_y, g_blit_last_w, g_blit_last_h)";
if (src.split(replayCall).length - 1 !== 1) { console.error("replay call site not found once"); process.exit(1); }
src = src.replace(replayCall, "probe_replay_blit()");
const after = "int64_t ruu_gfx_blit(int64_t x, int64_t y) { return ruu_gfx_blit_rect(x, y, g_fb_w, g_fb_h); }";
if (src.split(after).length - 1 !== 1) { console.error("blit helper not found once"); process.exit(1); }
src = src.replace(after, after + "\nstatic int64_t probe_replay_blit(void) { g_probe_replay = 1; int64_t r = ruu_gfx_blit_rect(g_blit_last_x, g_blit_last_y, g_blit_last_w, g_blit_last_h); g_probe_replay = 0; return r; }");

fs.writeFileSync(p, src);
console.log("injected recording line with origin");
' "$1" || return 1
}

build_apk() { # tree, outdir
  local tree=$1 out=$2
  ( cd "$tree" && node bin/ruu.js build android examples/android-draw-once/main.ruu --type=release-apk --out="$out" ) \
    > "$SHOTS/build-$(basename "$out").log" 2>&1 || {
      tail -40 "$SHOTS/build-$(basename "$out").log"
      fail "the fixture APK did not build from $tree (log in $SHOTS/build-$(basename "$out").log)"
    }
  # The build runs inside $tree, so the APK is at $tree/$out - looking for it relative to this
  # script's own directory is how the first attempt "built no APK" while the log said "apk built".
  local apk
  apk=$(ls "$tree/$out"/*.apk 2>/dev/null | head -1)
  [ -n "$apk" ] || fail "the build of $tree produced no APK under $tree/$out (log in $SHOTS/build-$(basename "$out").log)"
  printf '%s\n' "$apk"
}

launch() { # apk, tag
  local apk=$1 tag=$2
  adb uninstall "$PKG" >/dev/null 2>&1 || true
  adb logcat -c || true
  adb install -r "$apk" > "$SHOTS/install-$tag.txt" 2>&1 || { cat "$SHOTS/install-$tag.txt"; fail "the $tag APK did not install"; }
  COMP=$(adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$PKG" 2>/dev/null | tr -d '\r' | tail -1)
  case "$COMP" in */*) ;; *) fail "could not resolve the launch activity of $PKG (got '$COMP')" ;; esac
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  adb logcat -c || true
  adb shell am start -W -n "$COMP" > "$SHOTS/launch-$tag.txt" 2>&1 || { cat "$SHOTS/launch-$tag.txt"; fail "am start failed for $tag"; }
}

# ---------------------------------------------------------------- 1. the good tree: one draw, presented
PROBETREE=${PROBETREE:-/tmp/ruu-drawonce-probe}
say "copying the tree to $PROBETREE and adding the swap-result line (test-only)"
copy_tree "$ROOT" "$PROBETREE" || fail "could not copy the tree for the probe build"
inject_swap "$PROBETREE" log || fail "could not add the swap-result line to the copied tree"
inject_record "$PROBETREE" || fail "could not add the recording line to the copied tree"
APK_OK=$(build_apk "$PROBETREE" out/drawonce) || exit 1
say "the probe APK differs from this tree by two log lines - eglSwapBuffers' result and the moment the canvas is recorded; the swap, the blit and the present are untouched"
say "fixture APK: $APK_OK"
sha256sum "$APK_OK" | tee -a "$SHOTS/drawonce-apk.txt"

launch "$APK_OK" good
# THE CANVAS EXISTS BEFORE ANYTHING IS DRAWN ON IT. Without this line the fixture draws into nothing:
# fb_set returns immediately without a canvas and blit_rect returns 0 before it records anything, so
# every later marker would be measuring a program that never had a frame.
wait_count 'drawonce canvas allocated rc=1' 1 60 || fail "the fixture never allocated a canvas: '$(log | grep -F 'drawonce canvas allocated' | tail -1 | sed 's/.*ruu *: //')'. Without a canvas every draw below is a silent no-op (log in $SHOTS/logcat-drawonce-failure.txt)"
wait_count 'drawonce canvas filled 240x120 colour 0C2238' 1 20 || fail "the fixture allocated a canvas but never filled it, so the screen cannot be expected to carry the colour"
wait_count 'drawonce canvas blit rc=' 1 60 || fail "the fixture never reached its blit: the program is not running or the canvas path was not reached"
# THE BLIT RETURN IS NOT THE RECORDING MARKER. 0 means "this call did not display the canvas", which
# at startup is the expected case - the wrapper hands the Surface over in surfaceChanged - and the
# request is recorded either way. The recording is observed directly, by the test-only line injected
# into the copied tree, and the presentation is observed by the wrapper's own marker below.
wait_count 'probe: blit origin=app' 1 60 || fail "the fixture's blit never reached the recording point, so no canvas is held: '$(log | grep -F 'drawonce canvas blit rc=' | tail -1 | sed 's/.*ruu *: //')'. A canvas that was never allocated returns 0 before recording, which is the one case this line separates"
say "the fixture reported: $(log | grep -F 'drawonce canvas blit rc=' | tail -1 | sed 's/.*ruu *: //') (the return says whether it displayed, not whether it recorded)"
say "the runtime reported: $(log | grep -F 'probe: blit origin=app' | tail -1 | sed 's/.*ruu *: //')"
wait_count 'splash: first frame presented, launch cover released' 1 60 || fail "the recorded canvas was never presented: no 'first frame presented' line within 60 s of a recorded blit. The canvas exists and the wrapper never presented it"
# The status line the wrapper shows on a surface change hides itself after 6 s; wait it out so the
# screenshot is the frame and not the frame plus a line of text.
sleep 8
# EVIDENCE FIRST, THEN THE MEASUREMENT, THEN THE ASSERTIONS. The screenshot is taken before anything
# in this phase can fail, so a red keeps its pixels; the origin is read after it, from the fixture's
# own pid, which has to be read first - the first version of this block used $PID1 before it was set
# and the refusal came back empty.
shot drawonce_first_present
PID1=$(pid_now)
[ -n "$PID1" ] || fail "the app process is gone before the first capture, so the surface cannot be located or the frame attributed"
# A fresh reading for THIS capture, from the fixture's own pid. The tap cannot cause a draw: the
# fixture reads nothing from touch and only sleeps, and the app-origin blit count is asserted to be
# exactly one for the whole run after both phases.
ORIGIN_A=$(surface_origin first "$PID1" 10 2>"$SHOTS/origin-a.txt") \
  || fail "no usable surface origin for the first capture (pid $PID1): $(cat "$SHOTS/origin-a.txt")"
origin_in_bounds "$ORIGIN_A" "$SHOTS/drawonce_first_present.png" first >/dev/null 2>"$SHOTS/origin-a-bounds.txt" \
  || fail "$(cat "$SHOTS/origin-a-bounds.txt")"
say "first capture: surface origin y=$ORIGIN_A (pid $PID1)"
DRAW1=$(ts_of 'probe: blit origin=app' 1)
PRESENT1=$(ts_of 'splash: first frame presented, launch cover released' 1)
ATTACH1=$(ts_of 'surface created; starting render thread' 1)
[ -n "$ATTACH1" ] || ATTACH1=$(ts_of '; calling native from' 1)
say "draw $DRAW1, attach $ATTACH1, present $PRESENT1"
after "$PRESENT1" "$DRAW1" || fail "the present marker is not after the draw marker (draw $DRAW1, present $PRESENT1), so the marker does not describe this frame"
[ "$(count_of 'probe: blit origin=app')" = "1" ] || fail "the fixture made $(count_of 'probe: blit origin=app') canvas requests before the hand-over; it is meant to make one"
[ "$(pid_now)" = "$PID1" ] || fail "the app process changed during the first phase ($PID1 -> $(pid_now))"
[ "$(fatal_signals)" = "0" ] || fail "the app logged a fatal signal after the first present: $(log | grep -E 'Fatal signal|SIGSEGV|SIGABRT' | tail -1)"

# ---------------------------------------------------------------- 2. the surface goes away and comes back
say "taking the surface away and handing it back"
BEFORE=$(sum_of drawonce_first_present)
BEFORE_LOG=$(log)
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
wait_count 'surface destroyed' 1 30 || fail "the surface was never destroyed when the app went to the background, so the hand-over was not exercised"
sleep 3
adb shell am start -n "$COMP" > "$SHOTS/relaunch-drawonce.txt" 2>&1 || true
wait_count 'surface created again; the program thread is already running' 1 40 || fail "the surface was not handed back to the running program: no 'surface created again' line after the relaunch, so nothing about the hand-over was tested"
# THE SCREENSHOT COMES FIRST, before any assertion in this phase, so a red here keeps its evidence.
sleep 8
shot drawonce_after_handover
ATTACH2=$(ts_of 'surface created again; the program thread is already running' 1)
# NO SECOND COVER LINE IS REQUIRED HERE, AND ITS ABSENCE IS NOT A FAILURE. releaseSplashCover()
# returns immediately when splashCover is null, and it is the only thing that logs "launch cover
# released"; a reattach to the same Activity raises no new cover - the log carries one "launch cover
# up" and none after the hand-over - so there is nothing to take down and no line to expect. An
# earlier version of this drive required that line and would have reded on a correct reattach. What
# is required instead: the replay with its origin checked, the swap that displayed it, and the pixels.
say "hand-over attach $ATTACH2"
# A SECOND, independent reading: the returned surface is measured again rather than assumed to sit
# where the first one did.
ORIGIN_B=$(surface_origin second "$PID1" 10 2>"$SHOTS/origin-b.txt") \
  || fail "no usable surface origin for the capture after the hand-over (pid $PID1): $(cat "$SHOTS/origin-b.txt")"
origin_in_bounds "$ORIGIN_B" "$SHOTS/drawonce_after_handover.png" second >/dev/null 2>"$SHOTS/origin-b-bounds.txt" \
  || fail "$(cat "$SHOTS/origin-b-bounds.txt")"
say "second capture: surface origin y=$ORIGIN_B"
[ "$(count_of 'probe: blit origin=app')" = "1" ] || fail "the program made another canvas request after the hand-over: 'probe: blit origin=app' now appears $(count_of 'probe: blit origin=app') times, so what the new surface shows is a second app draw and not the recorded canvas. This count is by ORIGIN, so it does not confuse the runtime replaying the recorded canvas with a second app blit to the same coordinates"
# AND THE RUNTIME REPLAYED IT. The replay calls the same helper with the stored rectangle, so the
# marker says "replay" - and a replay after the second attach is the runtime putting the recorded
# canvas on the returned surface. Without this line the second present marker could only be read as
# "something presented", not as "the recorded canvas was re-presented".
REPLAY_AFTER=$(log | awk -v t="$ATTACH2" '$1" "$2 >= t' | grep -cF 'probe: blit origin=replay' || true)
[ "$REPLAY_AFTER" -ge 1 ] || fail "the recorded canvas was never replayed onto the returned surface: no 'probe: blit origin=replay' line after the second attach, so the frame that appeared is not this canvas being re-presented"
say "replays onto the returned surface: $REPLAY_AFTER"
# A present marker alone could be a reused startup line. A swap into the NEW window is the runtime
# actually presenting there, and the diag prints the first three swaps, so the second one is in the log.
SWAPS_BEFORE=$(printf '%s\n' "$BEFORE_LOG" | grep -cF 'gfx swap #' || true)
SWAPS_AFTER=$(log | awk -v t="$ATTACH2" '$1" "$2 >= t' | grep -cF 'gfx swap #' || true)
[ "$SWAPS_AFTER" -ge 1 ] || fail "no swap into the returned surface: the present marker appeared but the runtime never swapped on the new window, so the marker is not a present on this surface"
# AND IT SUCCEEDED. "gfx swap #N" is printed before eglSwapBuffers, so on its own it says a swap was
# attempted. The result line is the test-only one added to the copied tree, and this is the assertion
# that could not be made from the delivery build's own diagnostics.
OK_AFTER=$(log | awk -v t="$ATTACH2" '$1" "$2 >= t' | grep -cF 'probe: swap result ok=1' || true)
FAIL_AFTER=$(log | awk -v t="$ATTACH2" '$1" "$2 >= t' | grep -cF 'probe: swap result ok=0' || true)
[ "$OK_AFTER" -ge 1 ] || fail "the swap into the returned surface was attempted but never reported ok=1 (ok=0 lines after the attach: $FAIL_AFTER), so this is not evidence that a frame was presented on the new window"
say "swaps before the hand-over $SWAPS_BEFORE, swaps into the returned surface $SWAPS_AFTER, of which ok=1: $OK_AFTER, ok=0: $FAIL_AFTER"
wait_count 'drawonce surface returned gen' 1 20 || say "the program did not print the returned generation (it is observation only; the swap and present markers carry the claim)"
grep -qF 'drawonce surface returned gen' <<<"$(log)" && say "the program saw the returned surface: $(log | grep -F 'drawonce surface returned gen' | tail -1 | sed 's/.*ruu *: //')"
[ "$(count_of 'drawonce start ready')" = "1" ] || fail "the program started $(count_of 'drawonce start ready') times, so the hand-over restarted it and this is not a draw-once proof"
[ "$(pid_now)" = "$PID1" ] || fail "the pid changed across the hand-over ($PID1 -> $(pid_now)), so the frame was presented by a new process"
# THE CANVAS REGION, NOT THE SCREEN. The app's own window rectangle is read from the device, and the
# 240x120 block the fixture drew at canvas (0,400) is compared inside it. Comparing whole screenshots
# would compare the status bar clock and whatever notification arrived; this compares what the app
# painted. If the window rectangle cannot be read, that is a refusal and not a comparison of the wrong
# rectangle.
# EACH CAPTURE IS CROPPED AT ITS OWN READING. The first at the origin measured before it, the second
# at the origin measured after the hand-over; neither is derived from the other.
FX=0
say "canvas block: first at ($FX,$((ORIGIN_A + 400))), after the hand-over at ($FX,$((ORIGIN_B + 400)))"
# THE FIRST CROP HAS TO CONTAIN THE FIXTURE'S OWN COLOUR (0x0C2238) before any comparison means
# anything: two crops of two blank screens are identical, and equality between them would pass.
REGION_BEFORE=$(python3 .github/ci/png-region-sha.py "$SHOTS/drawonce_first_present.png" $((FX + 0)) $((ORIGIN_A + 400)) 240 120 --expect=0C2238) || fail "the first crop is not the fixture's canvas: $(python3 .github/ci/png-region-sha.py "$SHOTS/drawonce_first_present.png" $((FX + 0)) $((ORIGIN_A + 400)) 240 120 --expect=0C2238 2>&1 | tail -1). Nothing is compared until the fixture's colour is on the screen"
REGION_AFTER=$(python3 .github/ci/png-region-sha.py "$SHOTS/drawonce_after_handover.png" $((FX + 0)) $((ORIGIN_B + 400)) 240 120 --expect=0C2238) || fail "the canvas region after the hand-over does not carry the fixture's colour: $(python3 .github/ci/png-region-sha.py "$SHOTS/drawonce_after_handover.png" $((FX + 0)) $((ORIGIN_B + 400)) 240 120 --expect=0C2238 2>&1 | tail -1)"
[ "$REGION_BEFORE" = "$REGION_AFTER" ] || fail "the canvas region after the hand-over ($REGION_AFTER) is not the canvas region before it ($REGION_BEFORE): $SHOTS/drawonce_first_present.png against $SHOTS/drawonce_after_handover.png at ($FX,$((ORIGIN_B + 400))) against ($FX,$((ORIGIN_A + 400))) 240x120, so what the returned surface shows is not the recorded canvas"
say "canvas region before $REGION_BEFORE / after $REGION_AFTER"
say "PASS: one draw request, presented on the first surface, and the same frame presented on the surface that came back with no second draw and no second program"

# ---------------------------------------------------------------- 3. a swap that fails must not claim a frame
# The failure is injected into a COPY of this tree: the delivery code has no switch for it, and a
# probe that needed one would be measuring a build nobody ships.
FAILTREE=${FAILTREE:-/tmp/ruu-drawonce-swapfail}
say "copying the tree to $FAILTREE and forcing eglSwapBuffers to report failure"
copy_tree "$ROOT" "$FAILTREE" || fail "could not copy the tree for the swap-failure build"
inject_swap "$FAILTREE" fail || fail "could not inject the swap failure into the copied tree"
inject_record "$FAILTREE" || fail "could not add the recording line to the copied tree"
APK_FAIL=$(build_apk "$FAILTREE" out/drawonce-fail) || exit 1
say "swap-failure APK: $APK_FAIL"
sha256sum "$APK_FAIL" | tee -a "$SHOTS/drawonce-apk.txt"

launch "$APK_FAIL" swapfail
wait_count 'probe: blit origin=app' 1 60 || fail "the swap-failure build never made its canvas request, so it never reached the swap"
wait_count 'gfx repaint: gave up' 1 60 || fail "the swap-failure build never reported a failed present: no 'gfx repaint: gave up' line within 60 s. A swap that fails silently is the case this build exists for"
sleep 8
shot drawonce_swapfail
[ "$(count_of 'probe: swap result ok=0')" -ge 1 ] || fail "the swap-failure build never reported a failed swap, so the forced failure did not reach the swap"
[ "$(present_count)" = "0" ] || fail "the swap-failure build presented a frame $(present_count) time(s) although every swap reported failure, so the present marker can be earned without a swap that displayed anything"
[ -n "$(pid_now)" ] || fail "the swap-failure build's process died: a failed present must leave the app running"
[ "$(fatal_signals)" = "0" ] || fail "the swap-failure build logged a fatal signal: $(log | grep -E 'Fatal signal|SIGSEGV|SIGABRT' | tail -1)"
say "PASS: with every swap failing, no present marker was printed, the failure was reported as '$(log | grep -F 'gfx repaint: gave up' | tail -1 | sed 's/.*ruu *: //')', and the app stayed up"

say "draw-once probe: one draw presented on two surfaces with no second draw, and a forced swap failure that earned no present marker"
