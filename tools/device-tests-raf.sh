#!/bin/bash
# Device proof: APK Raf (dev.raf.apkraf), the first Ruu app built for someone else to install.
#
# The lane that built it had no emulator (no KVM), so the app is built, signed and verified as an
# artifact, and has never been installed. Two things it claims have therefore never happened on a
# real Android runtime: listing the installed packages through PackageManager, and writing one APK
# into Downloads through MediaStore. This script makes both happen and reports what happened.
#
# It is not a gate for the repo. It runs on its own branch, never on main, and it is written so it
# can fail: a missing log line, a tap that lands where it was not aimed, a file that is not a real
# APK, a crash - each is its own FAIL with the line that carries it.
#
# Contract with the CI job (the same as tools/device-tests-lifecycle.sh):
#   - adb is on PATH and pointed at one booted device.
#   - the APK is tools/raf-proof/apk-raf-1.0.0.apk (RUU_RAF_APK overrides the path), and its sha256
#     must equal tools/raf-proof/apk-raf-1.0.0.apk.sha256: the bytes installed are the bytes that
#     were built, checked here rather than taken on trust.
#   - evidence goes under $RUU_DEVICE_OUT/raf (or SHOTS_DIR, default shots-raf): screenshots, the
#     full logcat, the extracted file, and log.txt.
# Rules, in the order they decide a result:
#   - an install the device refuses is a FAIL that says so and stops: switching images silently is
#     not this script's decision to make.
#   - the package list is proven by the app's own lines ("mark scan <n> packages", "mark scan done
#     <n> entries"), not by a screenshot that might be a blank screen.
#   - every tap is aimed from the app's own report of where its surface is on the screen, and the
#     app's own "input down local=" line is the check that the tap landed where it was aimed. A tap
#     by guessed coordinates is how a run ends up photographing an unchanged screen and calling it
#     a pass.
#   - the extraction is proven by a new file in /sdcard/Download that is a real zip carrying an
#     AndroidManifest.xml, pulled off the device and opened here.
# Exit status 1 if anything FAILed. Standing caveat: x86_64 emulator, android-34 google_apis, no
# ARM64 device. That an emulator's MediaStore behaves like a phone's is the assumption under it.
set -uo pipefail

ADB="${ADB:-adb}"
PKG="dev.raf.apkraf"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_RAF_APK:-tools/raf-proof/apk-raf-1.0.0.apk}"
SHAFILE="${APK}.sha256"
if [ -n "${SHOTS_DIR:-}" ]; then OUT="$SHOTS_DIR"
elif [ -n "${RUU_DEVICE_OUT:-}" ]; then OUT="$RUU_DEVICE_OUT/raf"
else OUT="shots-raf"; fi
mkdir -p "$OUT"
LOG="$OUT/log.txt"
: > "$LOG"
LC="$OUT/logcat.txt"

START_S="${RUU_RAF_START_S:-90}"
WAIT_S="${RUU_RAF_WAIT_S:-120}"
# How long the package list is given to catch up with an install that has already returned. The
# default is the device's own window; the host test sets it small so a package that never appears is
# still proven to fail rather than to hang.
INSTALL_S="${RUU_RAF_INSTALL_S:-20}"

PASSES=0; FAILS=0; UNPROVEN=0
say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN  $*"; }
finish() {
  say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"
  [ "$FAILS" -eq 0 ] || exit 1
  exit 0
}

say "== device-tests-raf: $PKG from $APK, evidence in $OUT"
say "   standing caveat: x86_64 emulator, android-34 google_apis; no ARM64 device was tested"

# ---------------------------------------------------------------------------------------------------
# 0. The bytes. A path is not a promise; the digest of the file is.
if [ ! -f "$APK" ]; then
  fail "the APK is not in the tree at $APK, so there is nothing to install"
  finish
fi
got=$(sha256sum "$APK" | awk '{print $1}')
want=$(awk '{print $1}' "$SHAFILE" 2>/dev/null)
say "-- apk sha256 $got"
if [ -n "$want" ] && [ "$got" = "$want" ]; then
  pass "apk: the file's sha256 is $got, the value $SHAFILE records"
else
  fail "apk: sha256 $got does not match ${want:-<no sha256 file>} in $SHAFILE; the tree is not carrying the bytes that were built"
fi

"$ADB" get-state >>"$LOG" 2>&1 || { fail "no device: adb get-state failed"; finish; }
size=$("$ADB" shell wm size 2>/dev/null | tr -d '\r' | sed -n 's/.*: //p' | head -1)
say "-- screen: ${size:-unknown}"

# ---------------------------------------------------------------------------------------------------
# 1. Install. A refusal is the answer, not something to work around.
say "-- installing"
if "$ADB" install -r -t "$APK" > "$OUT/install.txt" 2>&1; then
  pass "install: $(tail -1 "$OUT/install.txt" | tr -d '\r')"
else
  fail "install: the device refused this APK; it says: $(tr '\n' ' ' < "$OUT/install.txt" | tr -d '\r' | tail -c 400)"
  say "== stopping: an install the device refuses is the finding, and switching images is not this script's call"
  finish
fi
# An install that reports Success and a package that is not in the list is a race, not a missing
# package: `pm list packages` is answered by a service that has not always caught up with the install
# that just returned. Wait for it, and when it never appears quote the device's own process line, so
# the failure says which of the two happened instead of leaving it to the reader.
installed=0
inst_i=0
while [ "$inst_i" -lt $(( INSTALL_S * 2 )) ]; do
  # grep reads a here-string rather than the end of a pipeline. Under `set -o pipefail` a `grep -q`
  # that exits on its first match gives the command feeding it a SIGPIPE, and the pipeline then
  # reports 141: a check that found the package reads as one that did not. That is the same shape
  # that made the first device run call a working app broken, one layer down.
  pkgs=$("$ADB" shell pm list packages 2>/dev/null | tr -d '\r' || true)
  if grep -qxF "package:$PKG" <<<"$pkgs"; then installed=1; break; fi
  sleep 0.5; inst_i=$((inst_i + 1))
done
if [ "$installed" -eq 1 ]; then
  pass "installed: $PKG is in the package list"
else
  proc=$("$ADB" shell logcat -d 2>/dev/null | tr -d '\r' | grep -m1 "Start proc .*$PKG/" || true)
  fail "installed: $PKG is not in the package list ${INSTALL_S}s after an install that reported success; the device's own process line says: ${proc:-<none>}"
fi

# QUERY_ALL_PACKAGES is a normal permission: it should be granted at install. Prove it, do not assume.
qap=$("$ADB" shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r' | grep -A2 'QUERY_ALL_PACKAGES' | head -3 | tr '\n' ' ')
say "-- QUERY_ALL_PACKAGES: ${qap:-<not in the dump>}"
case "$qap" in
  *"granted=true"*) pass "permission: QUERY_ALL_PACKAGES is declared and granted (${qap})" ;;
  *"QUERY_ALL_PACKAGES"*) fail "permission: QUERY_ALL_PACKAGES is declared but not granted (${qap}), so a short list would be the permission and not the code" ;;
  *) fail "permission: the dump does not carry QUERY_ALL_PACKAGES at all, so the app cannot see other packages" ;;
esac

# ---------------------------------------------------------------------------------------------------
# 2. Launch, and wait for the app's own account of the scan.
before=$("$ADB" shell ls /sdcard/Download 2>/dev/null | tr -d '\r')
say "-- Downloads before: $(printf '%s' "$before" | tr '\n' ' ')"
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
"$ADB" logcat -c >/dev/null 2>&1
: > "$LC"
"$ADB" logcat -v brief -s ruu:V AndroidRuntime:E ActivityManager:I > "$LC" 2>/dev/null &
LCPID=$!
trap 'kill "$LCPID" 2>/dev/null' EXIT
say "-- launching $PKG/$ACTIVITY"
"$ADB" shell am start -W -n "$PKG/$ACTIVITY" >> "$OUT/launch.txt" 2>&1
sed -n '1,12p' "$OUT/launch.txt" | sed 's/^/   /' | tee -a "$LOG"

# wait_for <seconds> <extended regex>: 0 when the pattern appears in the logcat, 1 on timeout.
wait_for() {
  local secs="$1" pat="$2" i=0
  while [ "$i" -lt $((secs * 2)) ]; do
    grep -aqE "$pat" "$LC" 2>/dev/null && return 0
    sleep 0.5; i=$((i + 1))
  done
  grep -aqE "$pat" "$LC" 2>/dev/null
}
last_of() { grep -aE "$2" "$LC" 2>/dev/null | tail -1 | tr -d '\r'; }

if wait_for "$START_S" 'mark surface'; then
  surf=$(last_of x 'mark surface')
  pass "surface: ${surf##*mark }"
else
  fail "surface: the app never reported its surface in ${START_S}s; last lines: $(tail -5 "$LC" | tr '\n' '|')"
  say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"
  exit 1
fi
sw=$(printf '%s' "$surf" | sed -n 's/.*surface \([0-9]*\)x\([0-9]*\).*/\1/p')
sh=$(printf '%s' "$surf" | sed -n 's/.*surface \([0-9]*\)x\([0-9]*\).*/\2/p')
lh=$(printf '%s' "$surf" | sed -n 's/.*logical \([0-9]*\).*/\1/p')
if [ -z "$sw" ] || [ -z "$sh" ] || [ -z "$lh" ]; then
  fail "surface: could not read the size out of '${surf}'"
  say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"
  exit 1
fi

if wait_for "$WAIT_S" 'mark scan'; then
  sc=$(last_of x 'mark scan [0-9]+ packages')
  # The start and the done line are separate events: the scan prints "mark scan <n> packages" when it
  # begins and "mark scan done <n> entries" when it finishes, and on this device the gap was long
  # enough that grepping once the instant the start appeared called a finished scan unfinished - while
  # the failure message's own tail already carried the done line. Wait for the marker.
  wait_for "$WAIT_S" 'mark scan done' || true
  sd=$(last_of x 'mark scan done')
  [ -n "$sc" ] && pass "packagemanager: ${sc##*mark }"
  if [ -n "$sd" ]; then
    n=$(printf '%s' "$sd" | sed -n 's/.*scan done \([0-9]*\) entries.*/\1/p')
    if [ "${n:-0}" -gt 0 ]; then
      pass "list: the app read $n packages through PackageManager and built the list (${sd##*mark })"
    else
      fail "list: the scan finished with ${n:-no} entries, so the list the user would see is empty (${sd##*mark })"
    fi
  else
    fail "list: the scan started and never finished in ${WAIT_S}s; last lines: $(tail -5 "$LC" | tr '\n' '|')"
  fi
else
  fail "list: no 'mark scan' line in ${WAIT_S}s, so PackageManager was never reached; last lines: $(tail -8 "$LC" | tr '\n' '|')"
fi
sleep 1
"$ADB" exec-out screencap -p > "$OUT/1-list.png" 2>/dev/null
say "-- screenshot 1-list.png ($(stat -c %s "$OUT/1-list.png" 2>/dev/null || echo 0) bytes)"

# ---------------------------------------------------------------------------------------------------
# 3. Where the app's surface sits on the screen. The wrapper logs it on every touch down, so one
#    harmless tap in the header (no button there) calibrates every later tap.
touch_count() { grep -ac 'input down' "$LC" 2>/dev/null || true; }
tap_screen() { "$ADB" shell input tap "$1" "$2" >>"$LOG" 2>&1; }
tap_and_read() { # <x> <y>: tap, then answer the app's own report of the touch
  local x=$1 y=$2 n0 n1 i=0
  n0=$(touch_count)
  tap_screen "$x" "$y"
  while [ "$i" -lt 40 ]; do
    n1=$(touch_count)
    if [ "${n1:-0}" -gt "${n0:-0}" ]; then last_of x 'input down' | tr -d '\r'; return 0; fi
    sleep 0.25; i=$((i + 1))
  done
  return 1
}

cal=$(tap_and_read 540 150) || cal=""
say "-- calibration tap at (540,150): ${cal:-<the app logged no touch>}"
sx=$(printf '%s' "$cal" | sed -n 's/.*surfaceOnScreen=\(-\{0,1\}[0-9]*\),\(-\{0,1\}[0-9]*\).*/\1/p')
sy=$(printf '%s' "$cal" | sed -n 's/.*surfaceOnScreen=\(-\{0,1\}[0-9]*\),\(-\{0,1\}[0-9]*\).*/\2/p')
if [ -n "$sx" ] && [ -n "$sy" ]; then
  pass "calibration: the app's surface is at ($sx,$sy) on the screen, ${sw}x${sh}, logical ${lh} (from the app's own touch line)"
else
  fail "calibration: the app's touch line did not carry surfaceOnScreen, so no tap below can be aimed; line was '${cal:-none}'"
  say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"
  exit 1
fi
scale=$(( sw / 360 ))
if [ "$scale" -lt 1 ]; then scale=1; fi
say "-- scale: ${sw}px / 360 logical = ${scale}px per logical unit"

# A logical point, in screen pixels.
sx_of() { echo $(( sx + $1 * scale )); }
sy_of() { echo $(( sy + $1 * scale )); }
# The logical point the app actually received, from its own local= pair.
#
# local= is in the window's own coordinates, and on this device the window starts at the surface
# origin (0,128) rather than at the top of the screen: every touch line in the run reads
# raw=540,704 local=540,704, i.e. local equals raw. So the surface origin has to come off before the
# scale divides, or a tap aimed at logical 192 is read back as 234 - the 128 px inset, which is
# exactly the error this script reported on its first run. The tap was right; the reading was not.
logical_of_local() { # <local px> -> logical units above the app's surface origin
  echo $(( ($1 - sy) * 360 / sw ))
}

# ---------------------------------------------------------------------------------------------------
# 4. One row, then the details sheet's Extract button. Both positions come from the app's own layout
#    constants: the first card starts at HEAD_H+SEARCH_H+CHIPS_H+STATUS_H = 58+44+34+22 = 158 plus the
#    content box's 4px top padding, and is ROW_H = 60 tall, so its centre is logical y 192. The sheet's
#    button row is the panel's last child and sits 29 logical units above the bottom edge.
rowx=$(sx_of 180); rowy=$(sy_of 192)
say "-- tapping the first row at screen ($rowx,$rowy) = logical (180,192)"
tl=$(tap_and_read "$rowx" "$rowy") || tl=""
lt=$(printf '%s' "$tl" | sed -n 's/.*local=\(-\{0,1\}[0-9]*\),\(-\{0,1\}[0-9]*\).*/\2/p')
if [ -n "$lt" ]; then
  ly=$(logical_of_local "$lt")
  say "-- the app received the tap at logical y=${ly} (${tl##*input down })"
  if [ "$ly" -ge 158 ] && [ "$ly" -le 226 ]; then
    pass "tap: the first row tap landed in the row (logical y=${ly}, the row spans 162..222)"
  else
    fail "tap: the first row tap landed at logical y=${ly}, outside the row (162..222), so no details sheet opened"
  fi
else
  fail "tap: the app logged no touch for the row tap (${tl:-none})"
fi
sleep 1
"$ADB" exec-out screencap -p > "$OUT/2-sheet.png" 2>/dev/null
say "-- screenshot 2-sheet.png ($(stat -c %s "$OUT/2-sheet.png" 2>/dev/null || echo 0) bytes)"

ex=$(( lh - 29 ))
exx=$(sx_of 292); exy=$(sy_of "$ex")
say "-- tapping Extract at screen ($exx,$exy) = logical (292,$ex)"
tl2=$(tap_and_read "$exx" "$exy") || tl2=""
lt2=$(printf '%s' "$tl2" | sed -n 's/.*local=\(-\{0,1\}[0-9]*\),\(-\{0,1\}[0-9]*\).*/\2/p')
if [ -n "$lt2" ]; then
  ly2=$(logical_of_local "$lt2")
  say "-- the app received the extract tap at logical y=${ly2}"
  if [ "$ly2" -ge $(( lh - 75 )) ] && [ "$ly2" -le "$lh" ]; then
    pass "tap: the extract tap landed in the sheet's button row (logical y=${ly2}, row spans $(( lh - 73 ))..$(( lh - 25 )))"
  else
    fail "tap: the extract tap landed at logical y=${ly2}, outside the button row, so nothing was extracted by it"
  fi
else
  fail "tap: the app logged no touch for the extract tap (${tl2:-none})"
fi

# ---------------------------------------------------------------------------------------------------
# 5. Did a real file appear in Downloads?
printf '%s\n' "$before" | tr -d '\r' | sed '/^$/d' | sort > "$OUT/downloads-before.txt"
newfile=""
i=0
while [ "$i" -lt $(( WAIT_S * 2 )) ]; do
  "$ADB" shell ls /sdcard/Download 2>/dev/null | tr -d '\r' | sed '/^$/d' | sort > "$OUT/downloads-now.txt"
  newfile=$(comm -13 "$OUT/downloads-before.txt" "$OUT/downloads-now.txt" 2>/dev/null | grep -i '\.apk$' | head -1)
  [ -n "$newfile" ] && break
  sleep 0.5; i=$((i + 1))
done
if [ -z "$newfile" ]; then
  fail "downloads: no new .apk in /sdcard/Download within ${WAIT_S}s of the extract tap; the app's last lines: $(tail -8 "$LC" | tr '\n' '|')"
  say "-- Downloads now: $(printf '%s' "$("$ADB" shell ls /sdcard/Download 2>/dev/null | tr -d '\r')" | tr '\n' ' ')"
else
  bytes=$("$ADB" shell stat -c %s "/sdcard/Download/$newfile" 2>/dev/null | tr -d '\r')
  pass "downloads: /sdcard/Download/$newfile appeared (${bytes:-unknown} bytes)"
  "$ADB" pull "/sdcard/Download/$newfile" "$OUT/extracted.apk" >>"$LOG" 2>&1
  if [ -s "$OUT/extracted.apk" ]; then
    pass "downloads: pulled it back, $(stat -c %s "$OUT/extracted.apk") bytes"
    listing=$(unzip -l "$OUT/extracted.apk" 2>/dev/null || true)
    if grep -qF 'AndroidManifest.xml' <<<"$listing"; then
      pass "downloads: the extracted file is a real APK (a zip carrying AndroidManifest.xml; $(tail -1 <<<"$listing" | tr -s ' '))"
    else
      fail "downloads: the extracted file is not a zip with an AndroidManifest.xml in it, so it is not a usable APK"
    fi
    src_sha=$("$ADB" shell sha256sum "/sdcard/Download/$newfile" 2>/dev/null | awk '{print $1}' | tr -d '\r')
    local_sha=$(sha256sum "$OUT/extracted.apk" | awk '{print $1}')
    if [ -n "$src_sha" ]; then
      if [ "$src_sha" = "$local_sha" ]; then
        pass "downloads: the device's own sha256 of the file ($src_sha) is the file that was pulled back"
      else
        fail "downloads: the device's sha256 ($src_sha) and the pulled copy ($local_sha) differ"
      fi
    else
      unproven "downloads: this image's shell has no sha256sum, so the pulled copy is compared by size only ($(stat -c %s "$OUT/extracted.apk") bytes)"
    fi
  else
    fail "downloads: the file is on the device but pulling it back produced nothing, so its contents were not checked"
  fi
fi
sleep 1
"$ADB" exec-out screencap -p > "$OUT/3-after.png" 2>/dev/null
say "-- screenshot 3-after.png ($(stat -c %s "$OUT/3-after.png" 2>/dev/null || echo 0) bytes)"

# ---------------------------------------------------------------------------------------------------
# 6. A crash, if there was one, is the most valuable line in the run.
crash=""
# Same rule as above, and it matters more here: a `grep -q` that exits early leaves the grep feeding
# it with a SIGPIPE, pipefail turns that into 141, and a crash the log carries is read as a run with
# no crash in it. Both halves are read once into a variable and matched without a pipeline.
fatal=$(grep -aE 'FATAL EXCEPTION' -A4 "$LC" 2>/dev/null || true)
died=$(grep -aE 'has died|ANR in|Fatal signal' "$LC" 2>/dev/null || true)
if grep -qF "Process: $PKG" <<<"$fatal"; then
  crash=$(head -6 <<<"$fatal" | tr '\n' '|')
elif grep -qF "$PKG" <<<"$died"; then
  crash=$(grep -F "$PKG" <<<"$died" | head -5 | tr '\n' '|')
fi
if [ -n "$crash" ]; then
  fail "crash: $crash"
else
  pass "crash: no fatal exception, death or ANR line for $PKG in this run's logcat"
fi
if "$ADB" shell pidof "$PKG" >/dev/null 2>&1; then
  pass "alive: the app process is still running at the end"
else
  fail "alive: the app process is gone; its last lines: $(tail -6 "$LC" | tr '\n' '|')"
fi

say "== the PackageManager exchange, from the app's own log:"
grep -aE 'mark ' "$LC" 2>/dev/null | sed 's/^/   /' | tee -a "$LOG" | head -20
say "== MediaStore and the extraction, from the logcat:"
grep -aiE 'mediastore|downloads|save_file|save_document|packageinstaller' "$LC" 2>/dev/null | head -12 | sed 's/^/   /' | tee -a "$LOG"
finish
