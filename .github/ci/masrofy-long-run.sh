#!/usr/bin/env bash
# masrofy-long-run: is the per-frame resident growth a rate, or is it a curve that settles?
#
# The canvas cut reads resident pages at frame 100 and frame 600 and calls the difference a slope.
# The per-100-frame steps inside those same runs are not constant: at scale 1 and scale 2 they decay
# (scale 1 repeats end at 51, 103 and 166 pages against first steps of 254, 314 and 172), and at
# scale 3 they have not settled by frame 600 (391, 386, 379, 361, 381 in every repeat). A step that
# decays and settles is warm-up, and a warm-up slope is an upper bound on a steady term rather than a
# rate. A slope read over a window that contains the warm-up overstates the steady part, and it
# overstates it most where the warm-up is longest, which is the largest canvas.
#
# So this runs the same probe to 2,000 frames and reads the step every 100 frames, and the question
# is decided by three slopes over three windows instead of one slope over one window:
#
#   early   200 to 600    the window the cut already reports
#   middle  600 to 1200
#   late   1200 to 2000   the steady term, if there is one
#
# Declared here, before anything runs: the late slope is the steady term. If it is under SETTLE_FRAC
# percent of the early slope, the growth is warm-up and the early slope is retired as a rate. If it
# is over STEADY_FRAC percent of the early slope, the growth is a rate and the late value is the
# number to quote. Between the two it is neither, and the step prints the numbers and refuses to
# name it, because the whole point of this tree's rules is that a number nobody can classify is not
# an answer.
#
# The declared fractions are a model check, not a formality: they can fail, and the run that fails
# them says so instead of printing a figure with a label it did not earn.
set -uo pipefail

SETTLE_FRAC=${SETTLE_FRAC:-25}
STEADY_FRAC=${STEADY_FRAC:-75}
FRAMES=${LONG_FRAMES:-2000}
SCALE=${LONG_SCALE:-3}
APK=${1:-}
[ -n "$APK" ] || { echo "::error::long-run: no APK given"; exit 1; }
[ -f "$APK" ] || { echo "::error::long-run: the APK $APK does not exist, so there is nothing to run"; exit 1; }
PKG=${LONG_PKG:-com.moashraf.masrofy.memprobelong}
SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"

# adb is not on the PATH of a workflow step by default: every device script here exports it itself, and
# this one did not, so on run 48685987571 the long run found no adb at all and took the delivery run down
# with it after the screen walk had already passed. The script carries its own toolchain path for the same
# reason the others do.
export PATH="${ANDROID_HOME:-/usr/lib/android-sdk}/platform-tools:${ANDROID_HOME:-/usr/lib/android-sdk}/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
command -v adbt >/dev/null 2>&1 || { echo "::error::long-run: no adbt on PATH (ANDROID_HOME=${ANDROID_HOME:-unset}), so nothing can be installed or read"; exit 1; }

fail() { echo "::error::long-run: $*"; exit 1; }

CAP="$SHOTS/long-$SCALE-$FRAMES.txt"
INSTALL="$SHOTS/long-$SCALE-$FRAMES-install.txt"

echo "long-run: APK $APK"
echo "long-run: package $PKG, canvas scale $SCALE, $FRAMES frames, a resident reading every 100"
echo "long-run: declared before the run - late slope (1200 to 2000) under ${SETTLE_FRAC}% of the early slope (200 to 600) is warm-up; over ${STEADY_FRAC}% is a rate; between them is neither and this step refuses to name it"

adbt install -r "$APK" > "$INSTALL" 2>&1 || { cat "$INSTALL"; fail "the long-run APK did not install"; }

mark=$(adbt logcat -d 2>/dev/null | wc -l | tr -d ' \r')
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/long-$SCALE-$FRAMES-start.txt" 2>&1 \
  || { cat "$SHOTS/long-$SCALE-$FRAMES-start.txt"; fail "the long-run probe did not start"; }

i=0
while [ "$i" -lt 600 ]; do
  adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q "mem frame $FRAMES " && break
  i=$((i+1)); sleep 1
done
[ "$i" -lt 600 ] || fail "the long run never printed a line for frame $FRAMES within 600 seconds, so it did not reach the end and no step table is computed"

# The done line is printed after the last frame line, so a capture taken the instant frame $FRAMES
# appears can miss it and the step would then refuse a run that finished. Two seconds is more than
# the gap between the two prints and far less than the cost of refusing a good run.
sleep 2

adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' \
  | sed -E 's/.*(mem (mode|start|canvas|frame|done) )/\1/' | grep -E '^mem (mode|start|canvas|frame|done) ' > "$CAP" || true
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt uninstall "$PKG" > "$SHOTS/long-$SCALE-$FRAMES-uninstall.txt" 2>&1 || true

cat "$CAP"

grep -q "^mem mode 0 frames $FRAMES scale $SCALE\$" "$CAP" \
  || fail "the run's mode line does not read 'mem mode 0 frames $FRAMES scale $SCALE', so this run did not draw the canvas and frame count it was built for"
grep -q "^mem done " "$CAP" \
  || fail "the run printed no done line, so it was still drawing when the capture was taken and the last steps are not readings"

# Every frame line the probe prints has to be present. A capture that keeps only the two lines a
# slope needs cannot tell a run that stopped at 1,200 from one that ran to 2,000, and a missing line
# read as a small step is exactly the false PASS this tree keeps finding.
f=100
while [ "$f" -le "$FRAMES" ]; do
  grep -q "^mem frame $f " "$CAP" || fail "the run has no line for frame $f, so it did not reach it and no step table is computed"
  f=$((f+100))
done

resident() { # frame
  grep "^mem frame $1 " "$CAP" | sed -E 's/^mem frame [0-9]+ rss //; s/ shadow .*$//' | awk '{print $2}' | head -1
}

# slope <from> <to>: resident pages to bytes a frame over that window, refusing a field that is not
# a number so a parser that returns garbage fails instead of reporting zero.
slope() {
  local a=$1 b=$2 ra rb
  ra=$(resident "$a"); rb=$(resident "$b")
  [ -n "$ra" ] && [ -n "$rb" ] || fail "the resident pages could not be read off frames $a and $b ($a='$ra' $b='$rb')"
  case "$ra$rb" in *[!0-9]*) fail "the resident figure is not a number ($a='$ra' $b='$rb'), so no slope can be computed";; esac
  echo $(( (rb - ra) * 4096 / (b - a) ))
}

echo "long-run: the step every 100 frames, from $CAP"
prev=""
f=100
while [ "$f" -le "$FRAMES" ]; do
  r=$(resident "$f")
  case "$r" in ''|*[!0-9]*) fail "frame $f has no whole-number resident figure ('$r')";; esac
  if [ -n "$prev" ]; then
    echo "long-run: frame $f resident $r pages, step $((r - prev)) pages over the last 100"
  else
    echo "long-run: frame $f resident $r pages"
  fi
  prev=$r
  f=$((f+100))
done

EARLY=$(slope 200 600)
MIDDLE=$(slope 600 1200)
LATE=$(slope 1200 "$FRAMES")
echo "long-run: slope 200 to 600 $EARLY bytes a frame (the window the canvas cut reports)"
echo "long-run: slope 600 to 1200 $MIDDLE bytes a frame"
echo "long-run: slope 1200 to $FRAMES $LATE bytes a frame (the late window)"

# The ratio is only meaningful against a positive early slope. An early slope of zero or below means
# there is no growth to classify, and that is reported as its own answer rather than divided by.
if [ "$EARLY" -le 0 ]; then
  echo "long-run: the early slope is $EARLY bytes a frame, so there is no growth in this window to classify as warm-up or rate; nothing is named"
  exit 0
fi

# A negative late slope is not a decay to zero and it is not warm-up: it is memory coming back, which is
# a release inside the run, not a settling curve. The ratio below is meaningless for it - run 48689141725
# produced a late slope of -18,974 bytes a frame and this step called it SETTLED at -127 per cent of the
# early slope, which is a sentence that cannot be true. The classifier refuses that case now instead of
# inventing a word for it.
if [ "$LATE" -le 0 ]; then
  echo "long-run: RELEASED - the late window's slope is $LATE bytes a frame, so this run released memory between frames 1200 and $FRAMES rather than settling. The early slope $EARLY bytes a frame is the rate while it was growing, and the releases are in the step table above; neither is a warm-up verdict and this step names neither."
  exit 0
fi
PCT=$(( LATE * 100 / EARLY ))
echo "long-run: the late slope is ${PCT}% of the early slope"

if [ "$PCT" -lt "$SETTLE_FRAC" ]; then
  echo "long-run: SETTLED - the growth decays to ${PCT}% of the early window by frame $FRAMES, under the declared ${SETTLE_FRAC}%, so the growth over frames 200 to 600 is warm-up and $EARLY bytes a frame is an upper bound on it and not a rate. The steady term is the late slope, $LATE bytes a frame."
elif [ "$PCT" -gt "$STEADY_FRAC" ]; then
  echo "long-run: STEADY - the growth is still ${PCT}% of the early window at frame $FRAMES, over the declared ${STEADY_FRAC}%, so it is a rate and $LATE bytes a frame is the steady term."
else
  echo "long-run: NOT SEPARABLE - the late slope is ${PCT}% of the early slope, between the declared ${SETTLE_FRAC}% and ${STEADY_FRAC}%, so this run cannot call the growth warm-up or a rate. Both slopes are printed above and neither is named."
fi
