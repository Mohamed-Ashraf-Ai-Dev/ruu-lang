#!/bin/bash
# Ten interleaved cold starts of three Masrofy builds on one emulator.
#
# Each measured launch is: force-stop the app, clear logcat, `am start -W` (which reports the
# system's own TotalTime), wait for the app's own `masrofy open_ms` line, screenshot nothing, dump
# logcat, force-stop again. A launch is therefore always a cold process start, and every variant
# gets the same treatment in the same round.
#
# The variants are launched round-robin (a, b, c, a, b, c, ...) rather than one after the other, so
# anything that drifts over the run lands on all three instead of on whichever one ran last.
#
# One warm-up launch per variant is taken and marked round 00: the first launch after an install
# pays Android's dexopt for that APK, and that is not a number about the app.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

D=${CMP_DIR:-/tmp/cmp}
APKS=${APKS_DIR:-/tmp/apks}
ROUNDS=${ROUNDS:-10}
TAGS=${TAGS:-"a b c"}
mkdir -p "$D"

fail() { echo "::error::$1"; exit 1; }
command -v adb >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"

pkg_of() {
  case "$1" in
    a) echo com.moashraf.masrofy.cmpa ;;
    b) echo com.moashraf.masrofy.cmpb ;;
    c) echo com.moashraf.masrofy.cmpc ;;
    *) echo "" ;;
  esac
}

# Install every variant once, side by side, and resolve the activity each one launches.
: > "$D/variants.txt"
declare -A ACT
for t in $TAGS; do
  p=$(pkg_of "$t")
  [ -f "$APKS/$t.apk" ] || fail "variant $t has no APK at $APKS/$t.apk"
  adb install -r "$APKS/$t.apk" > "$D/install-$t.txt" 2>&1 \
    || { cat "$D/install-$t.txt"; fail "variant $t did not install"; }
  cat "$D/install-$t.txt"
  ACT[$t]=$(adb shell cmd package resolve-activity --brief "$p" 2>/dev/null | tr -d '\r' | tail -1)
  case "${ACT[$t]}" in
    */*) ;;
    *) fail "no activity resolved for variant $t ($p)" ;;
  esac
  echo "$t $p ${ACT[$t]}" | tee -a "$D/variants.txt"
done

# The screen each build draws has to be the same screen, or the launch times are not comparable.
shot() {
  local t=$1
  adb exec-out screencap -p > "$D/shot-$t.png" 2>/dev/null || true
  [ -s "$D/shot-$t.png" ] || echo "::warning::no screenshot for variant $t"
}

launch() {
  local t=$1 r=$2 p a i
  p=$(pkg_of "$t")
  a=${ACT[$t]}
  adb shell am force-stop "$p" >/dev/null 2>&1
  sleep 1
  adb logcat -c >/dev/null 2>&1 || true
  adb shell am start -W -n "$a" > "$D/am-$t-$r.txt" 2>&1 || true
  i=0
  until adb logcat -d 2>/dev/null | grep -q 'masrofy open_ms'; do
    i=$((i + 1))
    [ "$i" -ge 40 ] && break
    sleep 1
  done
  sleep 2
  adb logcat -d > "$D/log-$t-$r.txt" 2>&1 || true
  adb shell am force-stop "$p" >/dev/null 2>&1
  echo "launch $t round $r: $(grep -h 'masrofy open_ms' "$D/log-$t-$r.txt" 2>/dev/null | tail -1 | sed 's/.*masrofy //')" \
    "$(grep -h 'masrofy perf input' "$D/log-$t-$r.txt" 2>/dev/null | head -1 | sed 's/.*masrofy perf //')"
}

# Warm-up: dexopt, first-run file creation, and the screenshot that proves what the build draws.
for t in $TAGS; do
  launch "$t" 00
  shot "$t"
done

r=1
while [ "$r" -le "$ROUNDS" ]; do
  rr=$(printf '%02d' "$r")
  for t in $TAGS; do
    launch "$t" "$rr"
  done
  r=$((r + 1))
done

# The numbers out of the logs, so the result is readable without opening a logcat.
python3 - "$D" "$TAGS" "$ROUNDS" > "$D/cmp.tsv" <<'PY'
import os, re, sys, statistics
d, tags, rounds = sys.argv[1], sys.argv[2].split(), int(sys.argv[3])

def one(pat, text):
    m = re.findall(pat, text)
    return int(m[-1]) if m else ""

cols = ("variant", "round", "open_ms", "am_total_ms", "paint1", "paint2", "paint_median",
        "blit1", "input1", "frames", "stage_paint_ms", "calib_ms", "surface")
print("\t".join(cols))
for t in tags:
    for r in ["00"] + ["%02d" % i for i in range(1, rounds + 1)]:
        lg = os.path.join(d, "log-%s-%s.txt" % (t, r))
        am = os.path.join(d, "am-%s-%s.txt" % (t, r))
        if not os.path.exists(lg):
            continue
        text = open(lg, errors="replace").read()
        amt = open(am, errors="replace").read() if os.path.exists(am) else ""
        perf = [(int(a), int(b), int(c)) for a, b, c in
                re.findall(r"masrofy perf input (\d+) paint (\d+) blit (\d+)", text)]
        paints = [p[1] for p in perf]
        print("\t".join(str(x) for x in (
            t, r,
            one(r"masrofy open_ms (\d+)", text),
            one(r"TotalTime: (\d+)", amt),
            perf[0][1] if perf else "",
            perf[1][1] if len(perf) > 1 else "",
            int(statistics.median(paints)) if paints else "",
            perf[0][2] if perf else "",
            perf[0][0] if perf else "",
            one(r"masrofy perf input \d+ paint \d+ blit \d+ frame (\d+)", text),
            one(r"masrofy stage paint_ms (\d+)", text),
            one(r"calib intloop_2m_ms (\d+)", text),
            one(r"masrofy surface \d+x\d+ logical (\d+)", text),
        )))
PY

cat "$D/cmp.tsv"
echo "== screenshots"
for t in $TAGS; do
  [ -f "$D/shot-$t.png" ] && sha256sum "$D/shot-$t.png"
done
