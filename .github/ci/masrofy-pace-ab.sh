#!/bin/bash
# The frame-loop sleep, A against B, inside ONE emulator boot.
#
# Two APKs from the same tree differ in one line: pace mode 0 sleeps a fixed 16 ms on top of the frame's
# work (what shipped), pace mode 1 sleeps the remainder of the interval with a 1 ms floor (the change).
# They are installed alternately A B A B A B in one session, because a run-to-run difference on this
# emulator is larger than the effect: the same source read 4,884 bytes a frame in one job and 6,184 in
# the next, and two separate sessions on the same head differed by 85 per cent in the draw path. An A/B
# across sessions would measure the machine; an A/B inside one boot measures the sleep.
#
# WHAT IS JUDGED: the frame period, and the app's own tap-to-painted line ("masrofy tap ms"), because the
# complaint this answers is responsiveness and a shorter period with a slower tap is not a win. Every
# number is printed per phase, and the alternation is printed as a trend so drift shows up as drift
# instead of being read as a difference between the two modes.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
SHOTS=${SHOTS:-shots}
A0=${PACE_APK_0:-}
A1=${PACE_APK_1:-}
ROUNDS=${PACE_ROUNDS:-3}
mkdir -p "$SHOTS"
# fail writes the annotation on stdout, where the workflow reads annotations, and the same line on stderr,
# where a failure raised inside a command substitution survives: $(f) captures stdout, so a fail that only
# wrote there was lost and the step ended as a bare "Process completed with exit code 1" with no reason in
# the log. The cost is that a failure outside a substitution appears twice; a lost reason costs more.
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
[ -n "$A0" ] && [ -f "$A0" ] || fail "no fixed-16 ms APK (pace mode 0) was built, so there is nothing to compare against"
[ -n "$A1" ] && [ -f "$A1" ] || fail "no remainder APK (pace mode 1) was built, so there is nothing to compare"

PKG0=com.moashraf.masrofy.pace0
PKG1=com.moashraf.masrofy.pace1

# One geometry for both phases, read from the app rather than assumed: the surface origin from the
# app's own touch line and the canvas from its density line.
adbt install -r "$A0" >/dev/null 2>&1 || fail "the pace-mode-0 APK did not install"
adbt shell am force-stop "$PKG0" >/dev/null 2>&1 || true
adbt shell am start -n "$PKG0/dev.ruu.app0.MainActivity" >/dev/null 2>&1 || fail "the pace-mode-0 app did not start"
i=0; OFFY=
while [ "$i" -lt 30 ]; do
  adbt shell input tap 540 300 >/dev/null || true
  touchline=$(adbt logcat -d 2>/dev/null | tr -d '\r' | grep -o 'rootOnScreen=[^|]*' | tail -1)
  if [ -n "$touchline" ]; then
    OFFY=$(printf '%s' "$touchline" | sed -n 's/.*surfaceOnScreen=[0-9-]*, *\([0-9-][0-9-]*\).*/\1/p')
    [ -n "$OFFY" ] && break
  fi
  sleep 1; i=$((i+1))
done
[ -n "$OFFY" ] || fail "the app never logged where its surface sits, so no tap can be aimed"
size=$(adbt shell wm size | tr -d '\r' | sed -n 's/.*: \([0-9]*x[0-9]*\).*/\1/p' | tail -1)
[ -n "$size" ] || fail "the device did not report its screen size"
SW=${size%x*}; S=$(( SW / 360 ))
LH=$(adbt logcat -d 2>/dev/null | tr -d '\r' | sed -n 's/.*masrofy surface [0-9]*x[0-9]* logical \([0-9][0-9]*\).*/\1/p' | tail -1)
[ -n "$LH" ] || fail "the app never logged its logical canvas height"
TAB_Y=$(( LH - 34 ))
echo "pace-ab: surface offset ${OFFY}, canvas height ${LH}, scale ${S}"
adbt shell am force-stop "$PKG0" >/dev/null 2>&1 || true
adbt uninstall "$PKG0" >/dev/null 2>&1 || true

# screen_now: the screen the app itself last reported on a perf line. Every tap is checked against this,
# because a tap that misses its target paints a ripple and changes nothing, and a round that collects frames
# from the wrong screen compares nothing. On run 48735432439 every round kept its frames on screen 0 and screen
# 5 and none on screen 1: the phase tapped blind, three seconds after the surface appeared, while the app was
# still on the welcome screen, so the taps never reached the statistics tab and the summariser refused on its
# 20-frame minimum. This is the drive's pattern instead: seed the app, then verify every tap.
screen_now() { adbt logcat -d 2>/dev/null | tr -d '\r' | sed -n 's/.*masrofy perf .*screen \([0-9][0-9]*\).*/\1/p' | tail -1; }
wait_screen() { # want seconds
  local want=$1 secs=$2 k=0 got
  while [ "$k" -lt "$secs" ]; do
    got=$(screen_now)
    [ "$got" = "$want" ] && return 0
    k=$((k+1)); sleep 1
  done
  return 1
}
# phase <mode> <apk> <pkg> <round>: install, start, seed it like the drive does, then four checked taps to the
# statistics tab, each one resetting the bars and starting a burst, and keep every line the app printed.
phase() {
  local mode=$1 apk=$2 pkg=$3 round=$4 out="$SHOTS/pace-ab-$1-$4.log"
  adbt install -r "$apk" >/dev/null 2>&1 || fail "the pace-mode $mode APK did not install in round $round"
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  local mark; mark=$(adbt logcat -d 2>/dev/null | wc -l | tr -d ' \r')
  adbt shell am start -n "$pkg/dev.ruu.app0.MainActivity" >/dev/null 2>&1 || fail "the pace-mode $mode app did not start in round $round"
  local i=0
  while [ "$i" -lt 40 ]; do
    adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q 'masrofy surface ' && break
    sleep 1; i=$((i+1))
  done
  # A fresh package has no state, so it opens on the welcome screen. The drive seeds it there before it touches
  # a tab; this does the same, and it fails rather than measuring a welcome screen if the seed does not take.
  if ! wait_screen 0 12; then
    local seed_y=$(( 540 * (LH * 1000 / 780) / 1000 + 31 ))
    adbt shell input tap $(( 180 * S )) $(( seed_y * S + OFFY )) >/dev/null || true
    wait_screen 0 20 || fail "the seed tap did not open the home screen in round $round mode $mode, so the run has nothing to tap through"
  fi
  local b try tapped
  for b in 1 2 3 4; do
    tapped=0
    for try in 1 2 3; do
      adbt shell input tap $(( 180 * S )) $(( TAB_Y * S + OFFY + (try - 1) * 12 )) >/dev/null || true
      if wait_screen 1 10; then tapped=1; break; fi
    done
    [ "$tapped" = 1 ] || fail "the tap to the statistics tab did not change the screen in round $round mode $mode, so this round would compare the wrong screen"
    sleep 4
    adbt shell input tap $(( 300 * S )) $(( TAB_Y * S + OFFY )) >/dev/null || true
    wait_screen 0 10 || fail "the tap back to the home screen did not take in round $round mode $mode"
  done
  adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' > "$out"
  adbt shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbt uninstall "$pkg" >/dev/null 2>&1 || true
  echo "pace-ab: round $round mode $mode kept $(grep -c 'masrofy perf' "$out") perf lines, screen 1 frames $(grep 'masrofy perf' "$out" | grep -c 'screen 1')"
}

for round in $(seq 1 "$ROUNDS"); do
  phase 0 "$A0" "$PKG0" "$round"
  phase 1 "$A1" "$PKG1" "$round"
done

python3 - "$SHOTS" "$ROUNDS" <<'PY' || fail "the pace A/B could not be summarised from the phases it ran"
import re, statistics as st, sys, os
shots, rounds = sys.argv[1], int(sys.argv[2])

def read(path):
    perf, taps = [], []
    for line in open(path, errors='replace'):
        if 'masrofy tap ms ' in line:
            m = re.search(r'masrofy tap ms (\d+)', line)
            if m: taps.append(int(m.group(1)))
        if 'masrofy perf' not in line: continue
        f = line.split(); d = {}
        for k in ('input','paint','blit','loop_ms','wait_ms','unaccounted_ms','screen','ev'):
            if k in f:
                try: d[k] = int(f[f.index(k)+1])
                except (IndexError, ValueError): pass
        if 'loop_ms' in d and d['loop_ms'] > 0: perf.append(d)
    return perf, taps

def med(v): return int(st.median(v)) if v else None

rows = {}
for mode in ('0','1'):
    for r in range(1, rounds+1):
        p = os.path.join(shots, f'pace-ab-{mode}-{r}.log')
        if not os.path.exists(p):
            sys.exit(f"::error::the round {r} mode {mode} capture is missing, so nothing can be compared")
        perf, taps = read(p)
        for scr in (0, 1):
            sel = [x for x in perf if x.get('screen') == scr]
            if len(sel) < 20:
                sys.exit(f"::error::round {r} mode {mode} screen {scr} has {len(sel)} painted frames, and a median over fewer than 20 is not a frame period")
            rows[(mode, r, scr)] = dict(
                n=len(sel), period=med([x['loop_ms'] for x in sel]), wait=med([x['wait_ms'] for x in sel]),
                paint=med([x['paint'] for x in sel]), blit=med([x['blit'] for x in sel]),
                unacc=med([x['unaccounted_ms'] for x in sel]), taps=taps, ntap=len(taps),
                tapmed=med(taps))

print("pace-ab: per phase, medians over painted frames (mode 0 = fixed 16 ms, mode 1 = remainder with a floor)")
for scr in (0, 1):
    for r in range(1, rounds+1):
        for mode in ('0','1'):
            d = rows[(mode, r, scr)]
            print("pace-ab: screen %d round %d mode %s frames %3d period %3d wait %3d paint %3d blit %3d "
                  "unaccounted %3d sum %3d tap_ms %s over %d taps"
                  % (scr, r, mode, d['n'], d['period'], d['wait'], d['paint'], d['blit'], d['unacc'],
                     d['paint'] + d['blit'] + d['wait'], d['tapmed'], d['ntap']))
    # The alternation, round by round: a trend down one column is drift, not a mode.
    for r in range(1, rounds+1):
        a, b = rows[('0', r, scr)], rows[('1', r, scr)]
        print("pace-ab: screen %d round %d difference mode1-mode0: period %+d wait %+d paint %+d blit %+d tap_ms %s"
              % (scr, r, b['period'] - a['period'], b['wait'] - a['wait'],
                 b['paint'] - a['paint'], b['blit'] - a['blit'],
                 (b['tapmed'] - a['tapmed']) if (b['tapmed'] is not None and a['tapmed'] is not None) else 'n/a'))
    per = {m: med([rows[(m, r, scr)]['period'] for r in range(1, rounds+1)]) for m in ('0','1')}
    tap = {m: med([rows[(m, r, scr)]['tapmed'] for r in range(1, rounds+1) if rows[(m, r, scr)]['tapmed'] is not None]) for m in ('0','1')}
    print("pace-ab: screen %d pooled period mode0 %s mode1 %s; pooled tap_ms mode0 %s mode1 %s"
          % (scr, per['0'], per['1'], tap['0'], tap['1']))
print("PASS pace-ab: %d rounds, both modes, both screens, medians over painted frames with their counts printed" % rounds)
PY
echo "pace-ab: 1 ran, expected 1"
