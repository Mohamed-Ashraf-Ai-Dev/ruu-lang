#!/bin/bash
# TIME TO FIRST FRAME: the build in his hands against this head, on one emulator, in one job.
#
# WHY THIS IS NOT THE SCREEN WALK. The walk reports what the app draws once it is up. The question here is how
# long the app takes to put its FIRST frame on the screen after a cold launch, which is the number he asked
# about, and it is the one quantity the drawing work does not move on its own: a faster paint cannot shorten the
# thread bring-up or the library load that happen before any drawing starts.
#
# WHAT THE NUMBER IS. The app prints it itself, from its own clock: "masrofy open_ms N", where N is the whole
# launch - the wrapper, the library load, the program thread, the entry call and the program's own work to the
# first frame. Both builds print that line (the delivered build from 10 Dec carries it; checked in its own
# library, not assumed), so the comparison is one instrument reading the same quantity on both.
#
# AND WHETHER A FRAME ARRIVED AT ALL. #177's subject is a draw that finds no window and never redraws, so on a
# slow instance "no first frame" is a possible outcome. A launch that prints no open_ms line is counted as a
# FAILURE of that run, never as a fast start: absence of the line is not a small number.
#
# THREE LAUNCHES EACH, ALTERNATED. A single cold start is not a number - the floor work this week settled that -
# so each build is launched COLD_REPEATS times, alternating A B A B ..., and the median and the spread are
# printed for both. Alternating is what keeps a host that slows down over the job from being charged to
# whichever build happened to run in the second half. Every launch uninstalls and reinstalls the APK, so both
# builds meet the same install method and neither starts from the other's saved state.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

SHOTS=${SHOTS:-shots}
PKG=${PKG:-com.moashraf.masrofy}
ACT=${ACT:-dev.ruu.app0.MainActivity}
REPEATS=${COLD_REPEATS:-3}
APK_A=${APK:-}          # this head, built in this run
APK_B=${SECOND_APK:-}   # the build in his hands, fetched from its delivery run
WAIT_SECONDS=${COLD_WAIT_SECONDS:-90}
mkdir -p "$SHOTS"

fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }

# ONE LAUNCH, ONE LINE. parse_open_ms refuses a capture with no open_ms line and refuses one with two: a launch
# that never reported a frame is not a fast launch, and two launches in one capture are not one cold start, so
# neither may be turned into a figure.
parse_open_ms() { # logcat file -> the figure, or a reason on stderr and 1
  local f=$1 n v
  [ -f "$f" ] || { echo "the capture file $f does not exist" >&2; return 1; }
  n=$(grep -c 'masrofy open_ms ' "$f" 2>/dev/null || true)
  case "$n" in
    0) echo "no 'masrofy open_ms' line in the capture, so this launch never reported a first frame" >&2; return 1 ;;
    1) : ;;
    *) echo "$n 'masrofy open_ms' lines in the capture, so this is not one cold start and no single figure belongs to it" >&2; return 1 ;;
  esac
  # THE WHOLE TOKEN AFTER open_ms, not the leading digits of it. The selftest's '3o48' case caught the first
  # version of this line reading 'masrofy open_ms 3' out of a figure that was not a number and passing it on:
  # a parser that truncates a malformed value to a plausible one is the defect this step exists to avoid.
  v=$(sed -n 's/.*masrofy open_ms \([^ ]*\).*/\1/p' "$f" | head -1)
  case "$v" in
    ''|*[!0-9]*) echo "the open_ms line read '$v', which is not a whole number of milliseconds" >&2; return 1 ;;
  esac
  echo "$v"
}

# A PARSER THAT HAS NEVER REFUSED IS A DESIGN, NOT A CHECK. Four captures before any device work: one launch
# with a figure passes it through; a capture with no launch refuses; a capture with two launches refuses; a
# capture whose figure is not a number refuses.
if [ "${COLD_SELFTEST:-0}" = "1" ]; then
  _d=$(mktemp -d)
  printf '12-12 10:00:00.000  1234  1234 I ruu     : masrofy open_ms 3048\n' > "$_d/one.txt"
  printf '12-12 10:00:00.000  1234  1234 I ruu     : something else entirely\n' > "$_d/none.txt"
  printf '12-12 10:00:00.000  1234  1234 I ruu     : masrofy open_ms 3048\n12-12 10:00:09.000  1234  1234 I ruu     : masrofy open_ms 1930\n' > "$_d/two.txt"
  printf '12-12 10:00:00.000  1234  1234 I ruu     : masrofy open_ms 3o48\n' > "$_d/bad.txt"
  _pass=0; _fail=0
  _got=$(parse_open_ms "$_d/one.txt" 2>/dev/null) || _got="REFUSED"
  if [ "$_got" = "3048" ]; then _pass=$((_pass+1)); echo "PASS one launch passes its figure through unchanged (3048)"; else _fail=$((_fail+1)); echo "FAIL one launch gave '$_got'"; fi
  _why=$(parse_open_ms "$_d/none.txt" 2>&1 >/dev/null); _got=$(parse_open_ms "$_d/none.txt" 2>/dev/null) || _got="REFUSED"
  if [ "$_got" = "REFUSED" ] && printf '%s' "$_why" | grep -q 'never reported a first frame'; then _pass=$((_pass+1)); echo "PASS a launch that reported no frame is refused, not read as a fast start"; else _fail=$((_fail+1)); echo "FAIL a launch with no frame gave '$_got' with '$_why'"; fi
  _why=$(parse_open_ms "$_d/two.txt" 2>&1 >/dev/null); _got=$(parse_open_ms "$_d/two.txt" 2>/dev/null) || _got="REFUSED"
  if [ "$_got" = "REFUSED" ] && printf '%s' "$_why" | grep -q 'not one cold start'; then _pass=$((_pass+1)); echo "PASS two launches in one capture are refused, because no single figure belongs to them"; else _fail=$((_fail+1)); echo "FAIL two launches gave '$_got' with '$_why'"; fi
  _why=$(parse_open_ms "$_d/bad.txt" 2>&1 >/dev/null); _got=$(parse_open_ms "$_d/bad.txt" 2>/dev/null) || _got="REFUSED"
  if [ "$_got" = "REFUSED" ] && printf '%s' "$_why" | grep -q 'not a whole number'; then _pass=$((_pass+1)); echo "PASS a figure that is not a number is refused"; else _fail=$((_fail+1)); echo "FAIL a figure that is not a number gave '$_got' with '$_why'"; fi
  # THE TOTAL TIME PARSE. The bug this replaces was a sed reading the capture as a file name; these two cases
  # pin the behaviour that replaces it: a real line yields its number, and a capture without the line yields
  # nothing rather than a zero.
  _tt_with='Starting: Intent { cmp=com.moashraf.masrofy/dev.ruu.app0.MainActivity }
Status: ok
LaunchState: COLD
TotalTime: 1017
WaitTime: 1020'
  _tt_none='Starting: Intent { cmp=com.moashraf.masrofy/dev.ruu.app0.MainActivity }
Status: ok'
  _got=$(printf '%s\n' "$_tt_with" | sed -n 's/.*TotalTime: \([0-9][0-9]*\).*/\1/p' | head -1)
  if [ "$_got" = "1017" ]; then _pass=$((_pass+1)); echo "PASS a real am start capture yields its TotalTime, 1017"; else _fail=$((_fail+1)); echo "FAIL a real am start capture yielded '$_got'"; fi
  _got=$(printf '%s\n' "$_tt_none" | sed -n 's/.*TotalTime: \([0-9][0-9]*\).*/\1/p' | head -1)
  if [ -z "$_got" ]; then _pass=$((_pass+1)); echo "PASS a capture with no TotalTime line yields nothing, not a zero"; else _fail=$((_fail+1)); echo "FAIL a capture with no TotalTime line yielded '$_got'"; fi
  echo "coldstart selftest: $_pass passed, $_fail failed, expected 6"
  rm -rf "$_d"
  [ "$_fail" -eq 0 ] && [ "$_pass" -eq 4 ] || exit 1
  exit 0
fi

[ -f "$APK_A" ] || fail "APK is not set or does not exist: '$APK_A' - that is this head's build"
[ -f "$APK_B" ] || fail "SECOND_APK is not set or does not exist: '$APK_B' - that is the build in his hands, and with one APK this step would compare nothing"
SHA_A=$(sha256sum "$APK_A" | cut -d' ' -f1)
SHA_B=$(sha256sum "$APK_B" | cut -d' ' -f1)
[ "$SHA_A" != "$SHA_B" ] || fail "both APKs are the same file (sha256 $SHA_A), so this run would compare a build with itself and call it a comparison"
# AND THE SECOND APK HAS TO BE THE BUILD IT CLAIMS. A run that fetched the wrong artifact would compare this head
# with some other build and print a comparison that reads as the answer to the question it was not asked.
if [ -n "${EXPECT_SHA_B:-}" ] && [ "$SHA_B" != "$EXPECT_SHA_B" ]; then
  fail "the second APK is sha256 $SHA_B, but this run was asked for the build at $EXPECT_SHA_B, so it would have compared the wrong build and called it his"
fi
case "$REPEATS" in ''|*[!0-9]*) fail "COLD_REPEATS is '$REPEATS', which is not a whole number of launches";; esac
[ "$REPEATS" -ge 3 ] || fail "COLD_REPEATS is $REPEATS: a cold start needs at least three launches before a median and a spread mean anything"
echo "cold start: A is this head, sha256 $SHA_A ($APK_A)"
echo "cold start: B is the delivered build, sha256 $SHA_B ($APK_B)"
echo "cold start: $REPEATS launches each, alternating A B A B, every launch a fresh uninstall and install of the same package $PKG, and the figure is the app's own masrofy open_ms line"

bash .github/ci/emu-boot.sh
adbt shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
adbt shell wm dismiss-keyguard >/dev/null 2>&1 || true

OPEN_A=""; OPEN_B=""; NOFRAME=0; RAN=0
cold_run() { # apk sha label n
  local apk=$1 sha=$2 label=$3 n=$4 tag="$3-$4" f start_out total v premain
  adbt uninstall "$PKG" >/dev/null 2>&1 || true
  adbt install -r "$apk" > "$SHOTS/cold-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/cold-$tag-install.txt"; fail "the $label APK (sha256 $sha) did not install, so this launch measured nothing"; }
  # AND THE PACKAGE ON THE DEVICE IS THAT FILE. Two builds measured to the same millisecond three times in a
  # row is not a comparison, and the cheapest way for that to happen is the second install not replacing the
  # first. The bytes the device will run are read back and hashed, so the figure is tied to an APK and not to
  # an assumption about which install won.
  ondev=$(adbt shell pm path "$PKG" 2>/dev/null | tr -d '\r' | sed -n 's/^package://p' | head -1)
  [ -n "$ondev" ] || fail "the $label APK installed but pm path returned no path for $PKG, so nothing ties this launch to an APK"
  ondev_sha=$(adbt exec-out cat "$ondev" 2>/dev/null | sha256sum | cut -d' ' -f1)
  [ "$ondev_sha" = "$sha" ] || fail "the package on the device is sha256 $ondev_sha, but this launch is meant to measure $sha ($label), so the install did not replace the other build and any figure here would belong to the wrong APK"
  echo "cold start: $label launch $n device bytes verified, on-device $ondev sha256 $ondev_sha" >> "$SHOTS/cold-$tag-identity.txt"
  adbt logcat -b all -c >/dev/null 2>&1 || true
  adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
  start_out=$(adbt shell am start -W -n "$PKG/$ACT" 2>&1) || true
  # THE LAUNCH'S OWN PID, BEFORE THE LINE IS READ. Run 49081878674 printed A and B identical to the
  # millisecond on launches 2 and 3, which two different binaries cannot do: the buffer still held the
  # previous launch's open_ms line, so the reader returned the other build's number and the comparison
  # said nothing. The line is taken only from this launch's process now, and a capture with no line from
  # that pid is refused rather than read as a fast start.
  pid=""; _i=0
  while [ "$_i" -lt 20 ]; do
    pid=$(adbt shell pidof "$PKG" 2>/dev/null | tr -d '\r' | head -1)
    [ -n "$pid" ] && break
    sleep 0.5; _i=$((_i+1))
  done
  [ -n "$pid" ] || fail "the $label launch never produced a pid for $PKG, so no line in the buffer can be tied to it"
  printf '%s\n' "$start_out" > "$SHOTS/cold-$tag-start.txt"
  f="$SHOTS/cold-$tag-logcat.txt"
  local deadline=$(( $(date +%s) + WAIT_SECONDS ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    adbt logcat -d 2>/dev/null | tr -d '\r' | grep -E " +$pid +[0-9]+ I ruu " > "$f" || true
    grep -q 'masrofy open_ms ' "$f" && break
    sleep 1
  done
  adbt logcat -d 2>/dev/null | tr -d '\r' | grep -E " +$pid +[0-9]+ I ruu " > "$f" || true
  # THE RAW LINE AND THE PARSED VALUE. The first version passed the captured output to sed as if it were a
  # file name, so every launch printed "TotalTime not printed" and the parse was never exercised; the run's
  # log carried "sed: can't read Starting: Intent ..." instead of a number. The capture is piped now, and
  # the raw line is printed beside the value it produced so a wrong parse is visible in the log.
  total_line=$(printf '%s\n' "$start_out" | grep -m1 'TotalTime:' | tr -d '\r')
  total=$(printf '%s\n' "$start_out" | sed -n 's/.*TotalTime: \([0-9][0-9]*\).*/\1/p' | head -1)
  premain=$(grep -o 'masrofy premain .*' "$f" | head -1)
  if ! v=$(parse_open_ms "$f" 2>"$SHOTS/cold-$tag-why.txt"); then
    NOFRAME=$((NOFRAME + 1))
    echo "cold start: NO FIRST FRAME on $label (sha256 $sha) launch $n: $(cat "$SHOTS/cold-$tag-why.txt") - am start said TotalTime ${total:-nothing}, and the app's own log for this launch is $f"
    return 0
  fi
  RAN=$((RAN + 1))
  echo "cold start: $label (sha256 $sha) launch $n open_ms $v, am start raw: ${total_line:-no TotalTime line}, parsed TotalTime ${total:-NONE}, app premain line: ${premain:-not printed}"
  if [ "$label" = "A" ]; then OPEN_A="$OPEN_A $v"; else OPEN_B="$OPEN_B $v"; fi
}

i=1
while [ "$i" -le "$REPEATS" ]; do
  cold_run "$APK_A" "$SHA_A" A "$i"
  cold_run "$APK_B" "$SHA_B" B "$i"
  i=$((i + 1))
done

summarise() { # label list -> prints median, range and spread
  local label=$1 list=$2 med low high spread
  [ -n "$list" ] || { echo "cold start: $label produced no figure at all, so it has no median"; return 0; }
  med=$(printf '%s\n' $list | sort -n | awk '{ v[NR] = $1 } END { if (NR % 2) printf "%d", v[(NR + 1) / 2]; else printf "%d", (v[NR / 2] + v[NR / 2 + 1]) / 2 }')
  low=$(printf '%s\n' $list | sort -n | head -1)
  high=$(printf '%s\n' $list | sort -n | tail -1)
  spread=$(( high - low ))
  echo "cold start: $label open_ms:$list, median $med, range $low to $high (spread $spread)"
}

summarise A "$OPEN_A"
summarise B "$OPEN_B"

if [ "$NOFRAME" -gt 0 ]; then
  fail "$NOFRAME of the $(( REPEATS * 2 )) launches produced NO first frame, so this is not a slower or a faster start but a launch that did not draw: the runs above name which build and which launch, and their logcat captures are in $SHOTS. A launch that never reported a frame is counted as a failure here, never as a fast start"
fi
[ "$RAN" -eq "$(( REPEATS * 2 ))" ] || fail "only $RAN of the $(( REPEATS * 2 )) launches produced a figure, so this run cannot report a median for either build"

# WHAT THIS STEP DOES NOT SAY. It reports two distributions from one instance; it does not declare a winner,
# because the same quantity has moved 50 to 68 per cent between instances all week and a medians-only comparison
# would be the host. The difference is printed with both spreads beside it, and the reader decides.
MED_A=$(printf '%s\n' $OPEN_A | sort -n | awk '{ v[NR] = $1 } END { if (NR % 2) printf "%d", v[(NR + 1) / 2]; else printf "%d", (v[NR / 2] + v[NR / 2 + 1]) / 2 }')
MED_B=$(printf '%s\n' $OPEN_B | sort -n | awk '{ v[NR] = $1 } END { if (NR % 2) printf "%d", v[(NR + 1) / 2]; else printf "%d", (v[NR / 2] + v[NR / 2 + 1]) / 2 }')
echo "cold start: A (this head, sha256 $SHA_A) median $MED_A ms against B (the delivered build, sha256 $SHA_B) median $MED_B ms; A minus B is $(( MED_A - MED_B )) ms, on one emulator instance, and every figure above is emulator"
echo "cold start: this step asserts no direction. It says what each build's own open_ms was and how much it moved between launches; whether that is an improvement is a reading of those numbers and of their spreads, not a claim this step makes"
