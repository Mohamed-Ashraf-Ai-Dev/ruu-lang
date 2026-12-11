#!/usr/bin/env bash
# The drive's frame summariser, tested on logs it has to read rather than on the log of the day.
#
# The defect this exists for: run 48710252372's summary printed "no per-frame lines" and then "this
# build predates them" about a log carrying 411 frame lines with the fields on every one. The regex
# assumed where the fields sit, the line grew, and the summariser went on making a confident claim
# about what the build contained. So: a log with frame lines must summarise them, a log whose frame
# lines do not parse must FAIL rather than summarise nothing, and a log with none must say so.
set -u
here=$(cd "$(dirname "$0")" && pwd)
src="$here/../.github/ci/masrofy-drive.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The summariser is inline in the drive script, between the python3 invocation and its PYEOF. Extracted
# rather than copied, so the test always runs the shipped parser and never a copy that has drifted.
sed -n '/^python3 - "\$SHOTS\/logcat.txt"/,/^PYEOF$/p' "$src" | sed '1d;$d' > "$work/sum.py"
[ -s "$work/sum.py" ] || { echo "FAIL the summariser could not be extracted from $src"; exit 1; }
ran=0; failed=0
check() { # label expected_substring expected_exit log
  local label=$1 want=$2 wantrc=$3 log=$4
  ran=$((ran + 1))
  set +e
  python3 "$work/sum.py" "$log" "$work/out.txt" > "$work/out.txt.stdout" 2>&1
  local rc=$?
  set -e
  if [ "$rc" != "$wantrc" ]; then
    echo "FAIL $label: exit $rc, expected $wantrc"; cat "$work/out.txt.stdout"; failed=$((failed + 1)); return
  fi
  if ! grep -q "$want" "$work/out.txt"; then
    echo "FAIL $label: no line matching '$want'"; cat "$work/out.txt"; failed=$((failed + 1)); return
  fi
  echo "PASS $label"
}
set -e
# 1. A frame line in the shape the app prints today, with t, the shadow counters and the work classes.
cat > "$work/live.txt" <<'LOG'
12-11 04:10:44.940  3782  3923 I ruu     : masrofy perf input 0 paint 25 blit 17 frame 402 t 1796960459252 shadow hits=180 builds=3 entries=3 build_ms=32 mask_ms=3 blur_ms=29 lay lays=148 work clear 1/2225880/0 rects 2373/1955627 spans 570/36054 ndsrc state ev 1 mk 202612 screen 1
12-11 04:10:45.000  3782  3923 I ruu     : masrofy perf input 0 paint 25 blit 17 frame 403 t 1796960459317 shadow hits=183 builds=3 entries=3 build_ms=32 mask_ms=3 blur_ms=29 lay lays=148 work clear 1/2225880/0 rects 2373/1955627 spans 570/36054 ndsrc tick ev 0 mk 202612 screen 1
LOG
check "a log with frame lines is summarised, not called empty" "screen 1 frames=2" 0 "$work/live.txt"
check "a log with frame lines does not claim the build predates them" "paint p50" 0 "$work/live.txt"
# 2. The control: frame lines that carry no screen number cannot be summarised, and that must fail.
sed 's/ screen 1$/ /' "$work/live.txt" > "$work/noscreen.txt"
check "frame lines that do not parse are refused, not summarised as nothing" "the parser and the log disagree" 1 "$work/noscreen.txt"
# 3. A log with no frame lines at all still says so, and is not a failure.
grep -v 'masrofy perf' "$work/live.txt" > "$work/none.txt" || true
check "a log with no frame lines says so" "no per-frame lines" 0 "$work/none.txt"
echo "drive-summary: $ran ran, expected 4, $failed failed"
[ "$failed" = 0 ]
