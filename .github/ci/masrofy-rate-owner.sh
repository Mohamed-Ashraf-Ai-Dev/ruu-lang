#!/bin/bash
# Which quantity is flat: growth per second or growth per frame?
#
# The presenting loop draws nothing, makes about 0.05 Ruu allocations a frame, and grows ART's region space about
# 16 kB a frame. Two owners produce that shape and they need different fixes:
#   - a Java timer in the wrapper allocates per SECOND, so two runs at different frame rates grow by the same
#     amount per second and by different amounts per frame;
#   - a per-frame path allocates per FRAME, so the per-frame growth is the same at both rates and the per-second
#     growth follows the frame rate.
# So this step runs one probe at two rates and reports which of the two ratios is flat. It is a ratio, not a
# magnitude: the emulator's run-to-run swing on this machine has been 11.7 to 15.9 kB a frame on the same design,
# and a ratio between two runs in one job is not touched by it.
#
# The two APKs are the same program with one number baked in - the sleep after each swap - so the only difference
# between them is the rate, and each run prints its own sleep in its mode and did lines so the difference is
# attributed rather than assumed.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
FAST=${RATE_APK_FAST:-}
SLOW=${RATE_APK_SLOW:-}
PKG_FAST=${RATE_PKG_FAST:-com.moashraf.masrofy.ratefast}
PKG_SLOW=${RATE_PKG_SLOW:-com.moashraf.masrofy.rateslow}
FAST_SLEEP=${RATE_FAST_SLEEP:-0}
SLOW_SLEEP=${RATE_SLOW_SLEEP:-120}
FRAMES=${RATE_FRAMES:-600}
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
[ -n "$FAST" ] || fail "no fast-rate probe APK was built, so there is no first rate"
[ -f "$FAST" ] || fail "the fast-rate probe APK is not at $FAST"
[ -n "$SLOW" ] || fail "no slow-rate probe APK was built, so there is no second rate"
[ -f "$SLOW" ] || fail "the slow-rate probe APK is not at $SLOW"

PAGE_BYTES=$(adbt shell getconf PAGESIZE 2>/dev/null | tr -d '\r\n ')
case "$PAGE_BYTES" in
  4096|16384|65536) ;;
  *) fail "the device's page size read '$PAGE_BYTES', and the resident figures here are in bytes" ;;
esac
echo "rate-owner: the device reports $PAGE_BYTES byte pages"

# run_rate <apk> <tag> <pkg> <expected sleep>: install, run to the last frame, keep every line the probe printed
run_rate() {
  local apk=$1 tag=$2 pkg=$3 want_sleep=$4 deadline did presented
  adbt install -r "$apk" > "$SHOTS/rate-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/rate-$tag-install.txt"; fail "the $tag APK did not install"; }
  adbt logcat -c >/dev/null 2>&1 || true
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt shell am start -n "$pkg/dev.ruu.app0.MainActivity" > "$SHOTS/rate-$tag-start.txt" 2>&1 \
    || { cat "$SHOTS/rate-$tag-start.txt"; fail "the $tag probe did not start"; }
  # Bounded by the wall clock. The slow run is $FRAMES frames at a period this step chose, so the bound is
  # generous and still finite: a probe that stops drawing is a red step, not a step that waits for the job timeout.
  # The wait keys on THIS run's own did line, which carries the sleep this build was given. A wait for any
  # "mem did " line was satisfied by the fast run's line still in the buffer, so the slow run was stopped before it
  # printed anything and its capture was empty - the same stale-buffer defect that took the loop site pair's
  # 400-frame table an hour earlier. The sleep in the line is what makes it this run's.
  deadline=$(( $(date +%s) + 420 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    adbt logcat -d 2>/dev/null | grep -qE "mem did .* sleep $want_sleep( |$)" && break
    sleep 2
  done
  adbt logcat -d 2>/dev/null | tr -d '\r' \
    | sed -E 's/.*(mem (mode|sleep|frame|did) )/\1/' | grep -E '^mem (mode|sleep|frame|did) ' > "$SHOTS/rate-$tag.txt" || true
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt uninstall "$pkg" > "$SHOTS/rate-$tag-uninstall.txt" 2>&1 || true
  grep -q "^mem sleep $want_sleep$" "$SHOTS/rate-$tag.txt" \
    || fail "the $tag run printed '$(grep '^mem sleep ' "$SHOTS/rate-$tag.txt" | head -1)' and this build was supposed to sleep $want_sleep ms, so the two runs do not differ the way this step thinks they do"
  grep -q "^mem frame $FRAMES " "$SHOTS/rate-$tag.txt" \
    || fail "the $tag run has no line for frame $FRAMES, so it did not reach the window this step measures"
  did=$(grep '^mem did ' "$SHOTS/rate-$tag.txt" | tail -1)
  presented=$(printf '%s' "$did" | sed -nE 's/.* presented ([0-9]+).*/\1/p')
  [ -n "$presented" ] || fail "the $tag run's did line carries no presented count"
  [ "$presented" -ge "$FRAMES" ] || fail "the $tag run presented $presented of $FRAMES frames, so its slope is not a slope of frames"
  echo "rate-owner: $tag $did"
}

run_rate "$FAST" fast "$PKG_FAST" "$FAST_SLEEP"
run_rate "$SLOW" slow "$PKG_SLOW" "$SLOW_SLEEP"

python3 - "$SHOTS/rate-fast.txt" "$SHOTS/rate-slow.txt" "$PAGE_BYTES" "$FRAMES" <<'PYEOF' || fail "the two rates could not be reduced to an answer"
import re, sys

def window(path, frames):
    bt, rss = {}, {}
    for line in open(path, errors="replace"):
        m = re.match(r"mem frame (\d+) rss \S+ (\d+) .* bt (\d+)", line)
        if not m:
            continue
        f = int(m.group(1))
        rss[f] = int(m.group(2))   # statm: size pages, then resident pages
        bt[f] = int(m.group(3))
    for f in (200, frames):
        if f not in bt:
            sys.exit("::error::%s has no frame %d line, so the window cannot be measured" % (path, f))
    return bt, rss

page = int(sys.argv[3]); frames = int(sys.argv[4])
bt_f, rss_f = window(sys.argv[1], frames)
bt_s, rss_s = window(sys.argv[2], frames)
span = frames - 200
out = {}
for name, bt, rss in (("fast", bt_f, rss_f), ("slow", bt_s, rss_s)):
    dkb = (rss[frames] - rss[200]) * page / 1024.0
    dsec = (bt[frames] - bt[200]) / 1000.0
    if dsec <= 0:
        sys.exit("::error::the %s run's own clock did not advance between frames 200 and %d" % (name, frames))
    out[name] = {"dkb": dkb, "dsec": dsec, "per_frame": dkb / span, "per_sec": dkb / dsec,
                 "ms_per_frame": dsec * 1000.0 / span}
    print("rate-owner: %s, frames 200 to %d, %.2f s, %.1f ms a frame, %d kB, %.2f kB a frame, %.1f kB a second"
          % (name, frames, dsec, out[name]["ms_per_frame"], dkb, out[name]["per_frame"], out[name]["per_sec"]))
f, s = out["fast"], out["slow"]
sep = s["ms_per_frame"] / f["ms_per_frame"] if f["ms_per_frame"] else 0
print("rate-owner: the slow run's frame is %.2f times the fast one's" % sep)
if sep < 1.5:
    print("::error::the two runs are only %.2f times apart in frame period, which is too close for the two ratios to be told apart, so this run cannot say which quantity is flat" % sep)
    sys.exit(1)
pf = s["per_frame"] / f["per_frame"] if f["per_frame"] else 0
ps = s["per_sec"] / f["per_sec"] if f["per_sec"] else 0
print("rate-owner: slow over fast, per frame %.2f, per second %.2f" % (pf, ps))
near = lambda r: 0.75 <= r <= 1.33
if near(pf) and not near(ps):
    print("rate-owner: VERDICT the growth is per FRAME. The per-frame rate is the same at both rates (%.2f of it) and the per-second rate follows the frame period (%.2f), so the allocation is on the present path and not on a timer. That may be nobody's defect: the wrapper pays it and cannot avoid it." % (pf, ps))
    print("PASS rate-owner: per-frame growth is flat across two frame rates")
elif near(ps) and not near(pf):
    print("rate-owner: VERDICT the growth is per SECOND. The per-second rate is the same at both rates (%.2f of it) and the per-frame rate falls as the frame period grows (%.2f), so the allocation is on a Java timer and not on the present path. The 150 ms handler loop is the only per-tick Java path in the wrapper." % (ps, pf))
    print("PASS rate-owner: per-second growth is flat across two frame rates")
elif near(pf) and near(ps):
    print("::error::both ratios are near one (per frame %.2f, per second %.2f), which happens when the two runs did not really differ in rate; this run cannot name an owner" % (pf, ps))
    sys.exit(1)
else:
    print("::error::neither ratio is near one (per frame %.2f, per second %.2f), so neither a timer nor a per-frame path explains the growth and this step will not guess" % (pf, ps))
    sys.exit(1)
PYEOF
echo "rate-owner: 2 ran, expected 2"
