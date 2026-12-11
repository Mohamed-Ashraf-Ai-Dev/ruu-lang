#!/bin/bash
# Which path allocates the presenting loop's Java heap: a monotone counter, at two frame periods.
#
# THE INSTRUMENT THIS REPLACES, AND WHY IT WAS REPLACED. Three attempts to name the owner by comparing
# heap SIZES at two frame rates refused, because a heap size answers "what is retained" and the question
# is "what allocates": at 137 ms a frame a 600-frame window is 85 seconds, ART collects inside it, and the
# collection removes more than the growth adds. A heap profile would count allocations as they happen, but
# heapprofd cannot attach to this app at all: a release APK is deliberately not debuggable and carries no
# <profileable>, and three profiler runs refused before that second wall was even reached. So the counter
# is read from inside the wrapper instead:
#
#   android.os.Debug.getGlobalAllocSize()  - total bytes the Java heap has allocated since process start.
#
# It only ever rises, so no collection can hide anything. That is not a workaround for a permission; it is
# an instrument whose failure mode is not the one this lane keeps hitting.
#
# WHAT THE TWO OUTCOMES ARE, DECLARED BEFORE THE RUN. The same no-paint loop, built twice from one tree,
# differing only in the sleep after each swap (0 ms and 120 ms), so the two frame periods are far apart
# and nothing else is. Those two APKs are already built for the rate comparison that this replaces; they
# are the same pair, measured with an instrument that a collection cannot defeat.
#
#   bytes a SECOND flat across the two periods  -> a Java timer on a wall-clock cadence. The wrapper's
#     150 ms handler loop (refreshPermState, handleHttp, handleSnd, handleKbd, handleChan) is the only
#     per-tick Java path there is. Then the figure this probe has reported all day as "kB a frame" is a
#     rate divided by a frame count, not a frame cost, and every comparison built on it carries that.
#   bytes a FRAME flat instead                 -> the frame's own path, and nobody can remove it by
#     deleting a timer.
#   neither, or both                          -> refused. The classifier never picks the nearer.
#
# The tolerances live in tools/alloc-rate.py beside the classifier, and its --selftest proves the
# classifier goes both ways on synthetic captures whose answer is known before it runs.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }

FAST_APK=${ALLOC_APK_FAST:-}
SLOW_APK=${ALLOC_APK_SLOW:-}
[ -n "$FAST_APK" ] || fail "no fast-period probe APK was built, so there is no pair to compare"
[ -n "$SLOW_APK" ] || fail "no slow-period probe APK was built, so there is no pair to compare"
[ -f "$FAST_APK" ] || fail "the fast-period probe APK is not at $FAST_APK"
[ -f "$SLOW_APK" ] || fail "the slow-period probe APK is not at $SLOW_APK"
fast_sha=$(sha256sum "$FAST_APK" | cut -d' ' -f1)
slow_sha=$(sha256sum "$SLOW_APK" | cut -d' ' -f1)

# The classifier first: a step that spends two minutes on the device and then cannot decide anything has
# measured nothing, and the selftest is cheap.
python3 tools/alloc-rate.py --selftest || fail "the alloc-rate classifier failed its own selftest, so its verdict would mean nothing"

adbt root >/dev/null 2>&1 || true
adbt wait-for-device >/dev/null 2>&1 || true
sleep 2
echo "alloc-rate: device $(adbt shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r') api, $(adbt shell getprop ro.product.cpu.abi 2>/dev/null | tr -d '\r') abi, $(adbt shell getprop ro.build.type 2>/dev/null | tr -d '\r') image"

# One run of one APK: install, ask the wrapper for the sampler, start, wait for the probe's own did line,
# then take the slice of logcat this run produced. The wait is bounded by the wall clock, never by a count
# of polls, and it says how long it waited.
run_one() {
  local tag="$1" apk="$2" pkg="$3"
  local cap="$SHOTS/alloc-$tag.txt"
  adbt install -r "$apk" > "$SHOTS/alloc-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/alloc-$tag-install.txt"; fail "the $tag probe APK did not install"; }
  # The sampler is enabled by the package name in the wrapper, and by this file as well. The file is the
  # weaker of the two on a release APK (a root-written file in another uid's directory may not be visible
  # to the app under SELinux), which is why the package name is the one that has to work.
  adbt shell "mkdir -p /data/user/0/$pkg/files" >/dev/null 2>&1 || true
  adbt shell "echo 1 > /data/user/0/$pkg/files/alloc-sample.txt" >/dev/null 2>&1 || true
  echo "alloc-rate: $tag flag file is $(adbt shell "ls -lZ /data/user/0/$pkg/files/alloc-sample.txt" 2>&1 | tr -d '\r')"
  # THE WINDOW IS THIS RUN'S OWN PROCESS, NOT A LINE COUNT. A line-count mark was the wrong key twice:
  # run 48823195557's slow run read the FAST run's did line, and run 48828415305's slow run broke on a
  # `mem did mode t ...` left in the buffer by the trim step, captured 17 s of a run that had not
  # finished, and the step refused with "the slow capture has no 'mem done' line" - samples, no window,
  # because the window it grabbed was a different program's. A count taken before the start is not a
  # window at all: the ring buffer rotates underneath it, so the slice can begin earlier than the mark
  # and expose an older run's lines. This asks the platform for the pid of the process it just started,
  # waits for the did line FROM THAT PID, and keeps only that pid's lines, so another program's output
  # cannot satisfy the wait or enter the capture.
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt shell am start -n "$pkg/dev.ruu.app0.MainActivity" > "$SHOTS/alloc-$tag-start.txt" 2>&1 \
    || { cat "$SHOTS/alloc-$tag-start.txt"; fail "the $tag probe did not start"; }
  local pid="" t0 elapsed=0
  t0=$(date +%s)
  while [ $(( $(date +%s) - t0 )) -lt 20 ]; do
    pid=$(adbt shell pidof "$pkg" 2>/dev/null | tr -d '\r' | awk '{print $1}')
    if [ -n "$pid" ]; then break; fi
    sleep 1
  done
  [ -n "$pid" ] || fail "the $tag probe started but no pid came back for $pkg, so its lines cannot be told apart from another run's and an empty capture must not read as no growth"
  echo "alloc-rate: $tag pid $pid"
  local full="$SHOTS/alloc-$tag-log.txt"
  t0=$(date +%s)
  # The dump goes to a file and the wait greps the file. `logcat -d | grep -q` exits at the first match
  # and takes logcat with it, so under pipefail a run that HAD finished would read as unfinished and the
  # wait would sit out its whole cap.
  while [ $(( $(date +%s) - t0 )) -lt 180 ]; do
    adbt logcat -d 2>/dev/null | tr -d '\r' | grep -F " $pid " > "$full" || true
    if grep -qE 'ruu *: mem did ' "$full"; then break; fi
    sleep 2
  done
  elapsed=$(( $(date +%s) - t0 ))
  grep -E 'ruu *: (alloc|mem) ' "$full" > "$cap" || true
  grep -qE 'ruu *: mem did ' "$cap" || { cat "$cap"; fail "the $tag run's own process $pid never printed a did line within ${elapsed}s: the wait did not see another program's line and there is no window"; }
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt uninstall "$pkg" > "$SHOTS/alloc-$tag-uninstall.txt" 2>&1 || true
  local allocs
  allocs=$(grep -c 'alloc t ' "$cap" || true)
  echo "alloc-rate: $tag waited ${elapsed}s for the probe, captured $(wc -l < "$cap" | tr -d ' ') line(s), $allocs of them samples"
  [ "$allocs" -ge 3 ] || { cat "$cap"; fail "the $tag run produced $allocs sampler line(s): the wrapper did not start the sampler, so there is nothing to compare and an empty capture must not read as no growth"; }
  grep -q 'mem did ' "$cap" || { cat "$cap"; fail "the $tag run never printed the line that says what it did, within ${elapsed}s, so its window is not closed and its frame count is unknown"; }
}

src=$(git rev-parse HEAD 2>/dev/null || echo unknown)
hdr="# alloc-rate harness=${GITHUB_SHA:-unknown} source=$src fast_apk=$fast_sha slow_apk=$slow_sha tool=sha256sum run=${GITHUB_RUN_ID:-local}"
run_one fast "$FAST_APK" com.moashraf.masrofy.ratefast
run_one slow "$SLOW_APK" com.moashraf.masrofy.rateslow
for f in "$SHOTS/alloc-fast.txt" "$SHOTS/alloc-slow.txt"; do
  { echo "$hdr"; cat "$f"; } > "$f.hdr" && mv "$f.hdr" "$f"
done
echo "$hdr"

for f in "$SHOTS/alloc-fast.txt" "$SHOTS/alloc-slow.txt"; do
  echo "alloc-rate: $(basename "$f") first sample: $(grep -m1 'alloc t ' "$f" | sed 's/.*alloc /alloc /')"
  echo "alloc-rate: $(basename "$f") last sample:  $(grep 'alloc t ' "$f" | tail -1 | sed 's/.*alloc /alloc /')"
done
python3 tools/alloc-rate.py "$SHOTS/alloc-fast.txt" fast "$SHOTS/alloc-slow.txt" slow \
  || fail "the allocation rate could not be decided from the two captures; their lines are above and they are kept as shots/alloc-fast.txt and shots/alloc-slow.txt (fast APK sha256 $fast_sha, slow APK sha256 $slow_sha)"
echo "PASS alloc-rate: two periods from one tree, the sampler's own bytes subtracted, from APK sha256 $fast_sha and $slow_sha on source $src"
echo "alloc-rate: 1 ran, expected 1"
