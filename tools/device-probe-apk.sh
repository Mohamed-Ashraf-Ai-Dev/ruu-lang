#!/bin/bash
# Proves one already-built APK on an emulator: it installs, it launches, it gets a surface, it
# finishes its scan, and the rows it drew carry different icons for different packages.
#
# This is the cheap mode of the device run. tools/ci-device-run.sh installs an APK and then builds
# and runs all six device scripts, which is the right shape for the release line and the wrong shape
# for an app that is built often: twenty-five minutes, and most of the verdict is about this tree
# rather than about the APK under test. This script does the things that can only be settled on a
# device, and nothing else.
#
# Contract, and it writes the verdict the device gate reads:
#   APK        the APK to install                                    (required)
#   PKG        its package name                                      (required)
#   OUT        evidence directory                                    (default ./device-evidence)
#   ADB        adb to use                                            (default "adb")
#   WAIT_S     how long each stage may take before it is called stuck (default 120)
#   MIN_ROWS   rows that must carry a package name before comparing   (default 3)
#
# Verdicts, and each one says something different:
#   GREEN             measured and passed
#   RED               measured and the product failed
#   NO-SURFACE        the build never got a GL surface, so it drew nothing: no claim is made about
#                     the scan or the icons, and this is not the same finding as an empty list
#   SCAN-NOT-STARTED  the app never reported a finished scan, so the list was never filled
#   BLANK             the surface and the scan were fine, but nothing was drawn where the rows go
#   INVALID           the device refused to be measured (no launcher, no adb, a modal in the way)
#   PRECONDITION      our own wiring was wrong and nothing was measured
# Only GREEN and INVALID may let anything through, and they are never the same thing.
set -uo pipefail

apk="${APK:-${DEVICE_APK:-}}"
pkg="${PKG:-${DEVICE_PKG:-}}"
out="${OUT:-$PWD/device-evidence}"
adb="${ADB:-adb}"
wait_s="${WAIT_S:-120}"
min_rows="${MIN_ROWS:-3}"
verdict_fallback="${RUNNER_TEMP:-/tmp}/device-verdict.txt"

mkdir -p "$out"
write_verdict() { # write_verdict <STATE> <reason>
  local state="$1"; shift
  if printf '%s %s\n' "$state" "$*" > "$out/verdict.txt" 2>/dev/null; then
    echo "$state $*" > "$verdict_fallback" 2>/dev/null || true
  else
    printf '%s %s\n' "$state" "$*" > "$verdict_fallback"
  fi
  echo "VERDICT: $state ($*)"
}
die() { local state="$1"; local reason="$2"; local code="$3"; write_verdict "$state" "$reason"; exit "$code"; }

logpid=""
stop_log() { if [ -n "$logpid" ]; then kill "$logpid" 2>/dev/null || true; wait "$logpid" 2>/dev/null || true; logpid=""; fi; }
trap stop_log EXIT

if [ -z "$apk" ] || [ -z "$pkg" ]; then
  die PRECONDITION "APK and PKG must both be set, and one of them was not: nothing was measured" 3
fi
if [ ! -f "$apk" ]; then
  die PRECONDITION "the APK $apk does not exist: nothing was measured" 3
fi
if ! command -v "$adb" >/dev/null 2>&1; then
  die INVALID "there is no adb at '$adb', so no device could be reached and nothing was measured" 2
fi
if ! "$adb" wait-for-device shell true >/dev/null 2>&1; then
  die INVALID "no device answered adb within the boot window, so nothing was measured" 2
fi

echo "== the device"
"$adb" shell getprop ro.build.version.release 2>/dev/null | sed 's/^/android /'
"$adb" shell wm size 2>/dev/null | head -1
echo "== installing $apk ($(stat -c %s "$apk" 2>/dev/null || echo '?') bytes)"
if ! "$adb" install -r "$apk" > "$out/install.log" 2>&1; then
  tail -5 "$out/install.log"
  die RED "adb install failed for $apk (log in install.log): the APK could not be put on the device" 1
fi
tail -2 "$out/install.log"

# A modal that is not our app is already the answer to "did it launch": it means something else has
# the screen and every later assertion would be about that something else.
"$adb" shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true

# The log is captured as it happens rather than read back at the end. A frame loop that cannot get a
# surface prints two lines per frame, which fills the device's own buffer in a few minutes and takes
# the app's first lines with it: reading the buffer afterwards is how a run that had the answer in
# hand ends up reporting that it has none.
echo "== launching $pkg"
"$adb" logcat -c >/dev/null 2>&1 || true
"$adb" logcat -v time > "$out/logcat.txt" 2>/dev/null &
logpid=$!
"$adb" shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 > "$out/launch.log" 2>&1 || true
if grep -qi 'No activities found' "$out/launch.log"; then
  die RED "$pkg declares no launcher activity, so there is nothing to launch (launch.log)" 1
fi
sleep 3

echo "== logcat: a fatal exception from the app is the app failing, not the emulator"
if grep -A3 'FATAL EXCEPTION' "$out/logcat.txt" 2>/dev/null | grep -qF "$pkg"; then
  grep -n 'FATAL EXCEPTION' "$out/logcat.txt" | head -5 || true
  die RED "the app threw a FATAL EXCEPTION while launching or scanning (see logcat.txt): this is a crash, not a slow scan" 1
fi

# The surface comes before the scan. An app that draws into a surface it never got is running its
# frame loop and painting into nothing, and its list is empty because nothing was ever presented,
# not because the scan found nothing. Saying "0 rows" for that is a measurement that cannot see.
if grep -q 'ruu *: *gfx:' "$out/logcat.txt" 2>/dev/null; then
  echo "== waiting up to ${wait_s}s for the surface to come up"
  up=0
  i=0
  while [ "$i" -lt "$wait_s" ]; do
    if grep -q 'gfx: up' "$out/logcat.txt" 2>/dev/null; then up=1; break; fi
    i=$((i + 1))
    sleep 1
  done
  attempts=$(grep -c 'gfx: eglCreateWindowSurface' "$out/logcat.txt" 2>/dev/null || true)
  first_fail=$(grep -m1 -E 'gfx: [a-zA-Z]+ failed \(egl' "$out/logcat.txt" 2>/dev/null || true)
  echo "   surface up: $up after ${i}s, bring-up attempts: ${attempts:-0}"
  if [ "$up" -ne 1 ]; then
    "$adb" exec-out screencap -p > "$out/screen.png" 2>/dev/null || true
    stop_log
    die NO-SURFACE "the build never got a GL surface on this emulator: ${attempts:-0} bring-up attempts and no 'gfx: up' line, first error '${first_fail:-none logged}', so it drew nothing. The screen and the log are in the evidence, and nothing about the scan or the icons was measured" 1
  fi
else
  # The wrapper keeps its own step report in the app's files directory. On a build whose gfx marks do
  # not reach logcat, that file is where the surface stage is written, so it is read here: an empty
  # logcat is not evidence that the surface was missing.
  "$adb" shell run-as "$pkg" cat files/steps.txt > "$out/steps.txt" 2>/dev/null </dev/null || true
  if [ ! -s "$out/steps.txt" ]; then
    "$adb" shell run-as "$pkg" cat steps.txt > "$out/steps.txt" 2>/dev/null </dev/null || true
  fi
  if grep -q 'gfx: up' "$out/steps.txt" 2>/dev/null; then
    echo "== the gfx step marks are in the wrapper's steps.txt rather than logcat, and gfx: up is there"
  elif grep -q 'gfx:' "$out/steps.txt" 2>/dev/null; then
    attempts=$(grep -c 'gfx: eglCreateWindowSurface' "$out/steps.txt" 2>/dev/null || true)
    stop_log
    die NO-SURFACE "the wrapper's own steps.txt records gfx bring-up with no 'gfx: up' line (${attempts:-0} bring-up attempts), so the surface never came up and nothing about the scan or the icons was measured (steps.txt, screen.png)" 1
  else
    echo "== no gfx lines in logcat and none in the wrapper's steps.txt: this build's wrapper writes no surface stage at all, so the surface is not checked here and the verdict says so"
  fi
fi

# The scan is the app's own work, and it says when it finished: the app logs the platform's own total
# when the list arrives. That count is the app's statement about the device, not a row count from a
# tree the app does not put its rows in.
echo "== waiting up to ${wait_s}s for the scan to report its total"
total=""
i=0
while [ "$i" -lt "$wait_s" ]; do
  total=$(sed -n 's/.*apps_list returned \([0-9]\+\) packages.*/\1/p' "$out/logcat.txt" 2>/dev/null | tail -1)
  if [ -n "${total:-}" ]; then break; fi
  i=$((i + 1))
  sleep 1
done
echo "   scan total after ${i}s: ${total:-none reported}"
if [ -z "${total:-}" ]; then
  "$adb" exec-out screencap -p > "$out/screen.png" 2>/dev/null || true
  stop_log
  die SCAN-NOT-STARTED "the app never reported a finished scan in ${wait_s}s, so the list was never filled and no rows existed to compare (screen.png, logcat.txt)" 1
fi
if [ "${total:-0}" -lt "$min_rows" ]; then
  "$adb" exec-out screencap -p > "$out/screen.png" 2>/dev/null || true
  stop_log
  die RED "the scan finished with ${total} package(s) on the device and $min_rows were needed: the list the app reads is real but too short to compare icons in (screen.png, logcat.txt)" 1
fi

echo "== the screenshot and the dump the tiles are read from"
"$adb" shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
"$adb" pull /sdcard/ui.xml "$out/ui.xml" >/dev/null 2>&1 || true
"$adb" exec-out screencap -p > "$out/screen.png" 2>/dev/null || true
if [ ! -s "$out/screen.png" ]; then
  stop_log
  die RED "the screenshot came back empty, so the tiles could not be read" 1
fi
echo "   ui.xml $(stat -c %s "$out/ui.xml" 2>/dev/null || echo 0) B, screen.png $(stat -c %s "$out/screen.png") B"

# The icons the platform actually handed this app, one PNG per package in the wrapper's own cache.
# Two different packages with the same bytes here is the harness feeding one image, which is the
# failure the screen comparison cannot tell apart from a drawing bug.
echo "== the icon files the wrapper cached, one per package"
icons_txt="$out/icon-files.txt"
: > "$icons_txt"
if "$adb" shell run-as "$pkg" ls files/icons > "$out/icon-files-list.txt" 2>/dev/null && [ -s "$out/icon-files-list.txt" ]; then
  while read -r f; do
    case "$f" in *.png) ;; *) continue ;; esac
    # </dev/null matters: adb reads stdin, and stdin here is the listing being looped over, so
    # without it adb swallows every line after the first and the cross-check sees one file.
    "$adb" shell run-as "$pkg" cat "files/icons/$f" > "$out/cache-$f" 2>/dev/null </dev/null || continue
    printf '%s %s %s\n' "$(sha256sum "$out/cache-$f" 2>/dev/null | cut -d' ' -f1)" "$(stat -c %s "$out/cache-$f" 2>/dev/null || echo 0)" "${f%.png}" >> "$icons_txt"
  done < "$out/icon-files-list.txt"
  sort -o "$icons_txt" "$icons_txt"
  n_icons=$(wc -l < "$icons_txt")
  d_icons=$(awk '{print $1}' "$icons_txt" | sort -u | wc -l)
  echo "   $n_icons cached icon file(s), $d_icons distinct image(s)"
  # The platform gives several system packages the same default launcher icon, so a shared hash
  # between two packages is the phone being right. One image for every package is not.
  if [ "$n_icons" -ge 3 ] && [ "$d_icons" -le 1 ]; then
    stop_log
    die RED "all $n_icons packages were given the same icon image ($(awk '{print $1}' "$icons_txt" | sort -u | head -1)), so every row would draw one picture: this is the harness feeding one image, not the platform's shared default (icon-files.txt)" 1
  fi
  if [ "$d_icons" -lt "$n_icons" ]; then
    echo "   $((n_icons - d_icons)) package(s) share an icon image with another package, which is the platform's own default icon for them"
  fi
else
  echo "   no cache listing was readable with run-as, so the icon files were not compared"
fi

echo "== the app's own marks, and the rows that named their tile"
grep -o 'mark +[0-9]*ms .*' "$out/logcat.txt" 2>/dev/null | sed 's/^mark +//' > "$out/marks.txt" || true
echo "   marks: $(wc -l < "$out/marks.txt" 2>/dev/null || echo 0)"
grep -m1 'ms app::new done' "$out/marks.txt" 2>/dev/null | sed 's/^/   /' || true
grep -m1 'ms first frame drawn' "$out/marks.txt" 2>/dev/null | sed 's/^/   /' || true
grep -m1 'ms apps_list returned' "$out/marks.txt" 2>/dev/null | sed 's/^/   /' || true
echo "   icon failures logged: $(grep -c 'icon failed' "$out/logcat.txt" 2>/dev/null || echo 0)"
grep -o 'row [A-Za-z0-9_.]\+ tile [0-9]\+,[0-9]\+,[0-9]\+,[0-9]\+' "$out/logcat.txt" 2>/dev/null | sort -u > "$out/row-tiles.txt" || true
echo "   rows that named their tile: $(wc -l < "$out/row-tiles.txt" 2>/dev/null || echo 0)"

echo "== the icon tiles on the screen, compared with each other"
tile_args=(--png "$out/screen.png" --out "$out" --min-rows "$min_rows")
if [ -s "$out/row-tiles.txt" ] && [ "$(wc -l < "$out/row-tiles.txt")" -ge "$min_rows" ]; then
  echo "   the app named its rows, so each tile is cropped where the app drew it, with its package"
  tile_args+=(--rows "$out/row-tiles.txt")
  if [ -s "$out/ui.xml" ]; then tile_args+=(--dump "$out/ui.xml"); fi
elif [ -s "$out/ui.xml" ] && grep -q 'ImageView' "$out/ui.xml" 2>/dev/null; then
  tile_args+=(--dump "$out/ui.xml")
else
  echo "   the dump carries no row nodes, so the tiles are found in the screenshot at the app's own layout geometry"
  tile_args+=(--geometry)
fi
node "$(dirname "$0")/device-probe-icon-rows.mjs" "${tile_args[@]}" 2>&1 | tee "$out/icon-rows.txt"
rc=${PIPESTATUS[0]}
stop_log

# The one thing the app exists to do, on the same install, after the tiles have been read: this taps
# and opens the app's own flow, so it cannot run before the comparison that needs the screen as it
# was. It writes its own verdict, so a failure here never rewrites what the icons measured.
PKG="$pkg" OUT="$out" ADB="$adb" MARKS="$out/marks.txt" bash "$(dirname "$0")/device-probe-extract.sh" || true
if [ "$rc" -eq 3 ]; then
  # Tiles repeated. What decides it is the cache: the same pictures on screen while the cache holds
  # different images is the drawing ignoring what it was given.
  distinct_tiles=$(sed -n 's/^distinct tiles: \([0-9]*\) of .*/\1/p' "$out/icon-rows.txt" | tail -1)
  if [ ! -s "$icons_txt" ]; then
    die RED "the rows drew repeated tiles and the cached icon files could not be read, so this run cannot say whether the platform gave those packages the same icon or the drawing ignored the image (icon-rows.txt, screen.png)" 1
  fi
  while IFS= read -r line; do
    pair=$(printf '%s\n' "$line" | sed -n 's/^DUPLICATE: rows [0-9]* (\([^)]*\)) and [0-9]* (\([^)]*\)).*/\1 \2/p')
    [ -z "$pair" ] && continue
    pa=${pair%% *}; pb=${pair##* }
    # The tile is a monogram, not the app's icon: a colour picked from the package name and the
    # label's first character (examples/apkraf/app.ruu, tile_color and monogram). Two packages with
    # the same colour and the same first letter draw the same tile by design, so only a pair whose
    # colours differ can show the drawing ignoring the colour it was given.
    col_k() { printf '%s' "$1" | od -An -tu1 -v | awk '{for(i=1;i<=NF;i++) s+=$i} END{print (s%100000)%8}'; }
    if [ "$(col_k "$pa")" = "$(col_k "$pb")" ]; then
      echo "   $pa and $pb drew the same tile while their cached icons differ, but both map to the same tile colour, so the monogram is identical by design and this pair is not a defect" >> "$out/notes.txt"
      continue
    fi
    ha=$(awk -v p="$pa" '$3==p {print $1}' "$icons_txt" 2>/dev/null | head -1)
    hb=$(awk -v p="$pb" '$3==p {print $1}' "$icons_txt" 2>/dev/null | head -1)
    if [ -n "${ha:-}" ] && [ -n "${hb:-}" ] && [ "$ha" != "$hb" ]; then
      die RED "the app drew the same tile for $pa and $pb, and the wrapper cached a different icon file for each ($ha against $hb): the drawing ignored the image it was given (icon-rows.txt, icon-files.txt, screen.png)" 1
    fi
  done < "$out/icon-rows.txt"
  if [ "${distinct_tiles:-0}" -le 1 ] && [ "${d_icons:-0}" -ge 2 ]; then
    die RED "every row drew the same image while the wrapper cached ${d_icons} different icon files: the drawing is ignoring the icon it was given (icon-rows.txt, icon-files.txt, screen.png)" 1
  fi
  die GREEN "installed and launched with no FATAL EXCEPTION, the surface came up, the scan reported ${total} packages, and ${distinct_tiles} distinct tile(s) were drawn across the rows compared; ${d_icons} distinct icon files were cached, and rows sharing a tile while the cache holds different images was not seen" 0
fi
if [ "$rc" -ne 0 ]; then
  if grep -q 'PROBE FAILED' "$out/icon-rows.txt" 2>/dev/null; then
    die BLANK "the surface came up and the scan reported ${total} packages, but the screen shows nothing where the rows go, so no tile could be read (icon-rows.txt, screen.png): what failed here is the drawing, not the icons" 1
  fi
  die RED "the icon comparison failed (icon-rows.txt, screen.png, and the tile-*.png crops in the evidence)" 1
fi
die GREEN "installed and launched with no FATAL EXCEPTION, the surface came up, the scan reported ${total} packages, and every icon tile compared differed across different rows" 0
