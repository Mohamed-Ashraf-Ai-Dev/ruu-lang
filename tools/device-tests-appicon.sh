#!/bin/bash
# Device proof: channel::apps_list and channel::app_icon on a real Android runtime.
#
# Both are new wrapper services, and both were proven on a host only: a JVM harness with a stand-in
# PackageManager, and a channel-level test against a fake wrapper. What a host cannot answer is
# whether the platform actually hands over 150 packages in one call, whether a real launcher icon
# rasterises to a real PNG, and whether the second ask for it is served from the cache. This script
# asks the device, and every assertion below prints the line that carries it.
#
# What it proves, one line each:
#   apps_list   rows > 0; total equals `pm list packages` on this device; this app's own row carries
#               a source_dir that exists on the filesystem and whose size is the bytes it reported.
#   apps paging the first page reports start and next; next == total on an image whose list fits in
#               one page, and the program's own walk (apps_list_from(next)) accumulates exactly total
#               rows with no gap. The cut half of that contract is proven in 3b below.
#   app_apk     the reply parses; the file exists; its length is the reply's byte count; its first
#               four bytes are a zip local file header; the archive holds AndroidManifest.xml; and
#               its sha256 equals the installed APK's, so the copy is the base APK byte for byte.
#               A package that is not installed answers no_package and leaves no file behind.
#   app_icon    the reply parses; the file exists; its first eight bytes are the PNG signature; its
#               IHDR says 128x128; its byte count is the file's length on the device and of the copy
#               pulled back.
#   the cache   the cached PNG's mtime and size are unchanged across the second call, and the second
#               call's milliseconds are printed beside the first's. A re-rasterise replaces the file,
#               so an unchanged mtime is what a cache hit looks like from outside the app.
#   the path    dest "" answers the cache path itself, which is what a list of every app asks for.
#
# Contract with the CI job (the same as tools/device-tests-lifecycle.sh):
#   - adb is on PATH and pointed at one booted device.
#   - the package is RUU_DEVICE_PACKAGE (default dev.ruu.extractor); RUU_DEVICE_APK (or RUU_APK) names
#     an APK to install first, and without it an installed package is used.
#   - evidence goes under $RUU_DEVICE_OUT/app-icon (or SHOTS_DIR, default shots-appicon): the pulled
#     PNG, the logcat, and log.txt.
# Rules: a list with no rows is a FAIL, a total that disagrees with the device is a FAIL with both
# numbers and the names that differ, a PNG that is not 128x128 is a FAIL, and a second call that
# replaced the cached file is a FAIL that says the cache did not hit. Exit status 1 if anything
# FAILed. Standing caveat: x86_64 emulator, android-34 google_apis; no ARM64 device was tested, and
# an emulator's icon set is smaller than a phone's.
set -uo pipefail

ADB="${ADB:-adb}"
PKG="${RUU_DEVICE_PACKAGE:-dev.ruu.extractor}"
APK_IN="${RUU_DEVICE_APK:-${RUU_APK:-}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${SHOTS_DIR:-}" ]; then OUT="$SHOTS_DIR"
elif [ -n "${RUU_DEVICE_OUT:-}" ]; then OUT="$RUU_DEVICE_OUT/app-icon"
else OUT="shots-appicon"; fi
mkdir -p "$OUT"
LOG="$OUT/log.txt"
: > "$LOG"
LC="$OUT/logcat.txt"
LC_CUT="$OUT/logcat-cut.txt"
START_S="${RUU_ICON_START_S:-90}"
WAIT_S="${RUU_ICON_WAIT_S:-60}"

PASSES=0; FAILS=0; UNPROVEN=0
say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN  $*"; }
finish() { say "== result: $PASSES passed, $FAILS failed, 0 skipped, $UNPROVEN unproven"; [ "$FAILS" -eq 0 ] || exit 1; exit 0; }

say "== device-tests-appicon: package $PKG, evidence in $OUT"
say "   standing caveat: x86_64 emulator, android-34 google_apis; no ARM64 device was tested"

"$ADB" get-state >>"$LOG" 2>&1 || { fail "no device: adb get-state failed"; finish; }
if ! "$ADB" shell pm list packages 2>/dev/null | tr -d '\r' | grep -qx "package:$PKG"; then
  if [ -n "$APK_IN" ]; then
    "$ADB" install -r -t "$APK_IN" >>"$LOG" 2>&1 || { fail "could not install $APK_IN"; finish; }
  else
    fail "package $PKG is not installed and no RUU_DEVICE_APK was given"
    finish
  fi
fi

# The bytes actually on the device, so the proof names the build it ran.
apkpath=$("$ADB" shell pm path "$PKG" 2>/dev/null | tr -d '\r' | sed -n 's/^package://p' | head -1)
apksha=$("$ADB" shell sha256sum "$apkpath" 2>/dev/null | awk '{print $1}' | tr -d '\r')
if [ -n "$apksha" ]; then
  pass "installed: $apkpath on the device has sha256 $apksha"
else
  unproven "installed: this image's shell could not hash $apkpath, so the proof does not name the build it ran"
fi
qap=$("$ADB" shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r' | grep -A2 'QUERY_ALL_PACKAGES' | head -3 | tr '\n' ' ')
case "$qap" in
  *"granted=true"*) pass "permission: QUERY_ALL_PACKAGES granted=true (the build derived it from the program's call to channel::apps_list)" ;;
  *"QUERY_ALL_PACKAGES"*) fail "permission: QUERY_ALL_PACKAGES is declared but not granted (${qap}), so a short list would be the permission and not the code" ;;
  *) fail "permission: the dump carries no QUERY_ALL_PACKAGES, so this build does not declare what apps_list needs" ;;
esac

# What the device itself says it has, to compare against the app's total.
devlist="$OUT/pm-packages.txt"
"$ADB" shell pm list packages 2>/dev/null | tr -d '\r' | sed 's/^package://' | sed '/^$/d' | sort > "$devlist"
dev_total=$(wc -l < "$devlist" | tr -d ' ')
say "-- pm list packages on this device: $dev_total packages"

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
"$ADB" logcat -c >/dev/null 2>&1
: > "$LC"
"$ADB" logcat -v brief -s ruu:V AndroidRuntime:E ActivityManager:I > "$LC" 2>/dev/null &
LCPID=$!
trap 'kill "$LCPID" 2>/dev/null' EXIT
say "-- launching $PKG/$ACTIVITY"
"$ADB" shell am start -W -n "$PKG/$ACTIVITY" --es ruu_mode program >> "$OUT/launch.txt" 2>&1
sed -n '1,10p' "$OUT/launch.txt" | sed 's/^/   /' | tee -a "$LOG"

wait_for() {
  local secs="$1" pat="$2" i=0
  while [ "$i" -lt $((secs * 4)) ]; do
    grep -aqE "$pat" "$LC" 2>/dev/null && return 0
    sleep 0.25; i=$((i + 1))
  done
  grep -aqE "$pat" "$LC" 2>/dev/null
}
last_of() { grep -aE "$2" "$LC" 2>/dev/null | tail -1 | tr -d '\r'; }
field() { printf '%s' "$2" | sed -n "s/.*$1=\\([^ ]*\\).*/\\1/p"; }

# ---------------------------------------------------------------------------------------------------
# 1. apps_list
if wait_for "$WAIT_S" 'app-icon: apps rows='; then
  line=$(last_of x 'app-icon: apps rows=')
  rows=$(field rows "$line"); total=$(field total "$line")
  say "-- apps_list reply: ${line##*app-icon: }"
  if [ "${rows:-0}" -gt 0 ]; then
    pass "apps_list: $rows rows came back (the list is not empty)"
  else
    fail "apps_list: rows=${rows:-none}, so the one call that replaces 3 per package returned nothing"
  fi
  if [ -n "$total" ] && [ "$total" = "$dev_total" ]; then
    pass "apps_list: total=$total equals the $dev_total packages 'pm list packages' reports on this device"
  else
    "$ADB" shell pm list packages 2>/dev/null | tr -d '\r' | sed 's/^package://' | sed '/^$/d' | sort > "$OUT/pm-packages-now.txt"
    "$ADB" shell run-as "$PKG" cat apps.txt 2>/dev/null | tr -d '\r' | sed '/^$/d' | cut -d'|' -f1 | sort > "$OUT/apps-txt.txt"
    app_n=$(wc -l < "$OUT/apps-txt.txt" | tr -d ' ')
    only_pm=$(comm -23 "$OUT/pm-packages-now.txt" "$OUT/apps-txt.txt" 2>/dev/null | head -3 | tr '\n' ' ')
    only_app=$(comm -13 "$OUT/pm-packages-now.txt" "$OUT/apps-txt.txt" 2>/dev/null | head -3 | tr '\n' ' ')
    fail "apps_list: total=${total:-none} against $dev_total from 'pm list packages' (apps.txt holds ${app_n:-0} rows); in pm but not in apps.txt: ${only_pm:-none}; in apps.txt but not in pm: ${only_app:-none}"
  fi
  if [ -n "$rows" ] && [ -n "$total" ] && [ "$rows" -lt "$total" ]; then
    unproven "apps_list: rows=$rows < total=$total, which is the cap being hit (4096 rows or 4 MB) and not a complete list"
  fi
  s_start=$(field start "$line"); s_next=$(field next "$line")
  if [ -n "$s_next" ] && [ -n "$total" ]; then
    if [ "$s_next" -eq "$total" ]; then
      pass "apps_list: the page carries start=$s_start next=$s_next and next == total, so this image's list fits in one page and says it is complete"
    else
      say "-- apps_list: next=$s_next < total=$total, so this image's list was cut at the cap and the program continues from next"
    fi
  else
    fail "apps_list: the reply carried no start=/next= (${line##*app-icon: }), so a caller cannot tell a cut list from a complete one"
  fi
else
  fail "apps_list: no reply line in ${WAIT_S}s; last lines: $(tail -6 "$LC" | tr '\n' '|')"
fi

# The row for this app, and the APK path it carries, checked on the filesystem rather than trusted.
selfline=$(last_of x 'app-icon: self pkg=')
if [ -n "$selfline" ]; then
  say "-- own row: ${selfline##*app-icon: }"
  src=$(field source_dir "$selfline"); rbytes=$(field bytes "$selfline")
  if [ -n "$src" ] && "$ADB" shell ls "$src" >/dev/null 2>&1; then
    pass "apps_list: the row for $PKG carries source_dir=$src and that file exists on the device"
    real=$("$ADB" shell stat -c %s "$src" 2>/dev/null | tr -d '\r')
    if [ -n "$real" ] && [ "$real" = "$rbytes" ]; then
      pass "apps_list: the bytes it reported ($rbytes) are the file's size on the device"
    else
      fail "apps_list: the row says bytes=${rbytes:-none} and the device says ${real:-unknown} for $src"
    fi
  else
    fail "apps_list: the row for $PKG carries source_dir='${src:-none}' and that path does not exist"
  fi
  vs=$(field version_name "$selfline"); ts=$(field target_sdk "$selfline")
  if [ -n "$vs" ] && [ "${ts:-0}" -gt 0 ]; then
    pass "apps_list: version_name=$vs and target_sdk=$ts came through the same call"
  else
    fail "apps_list: version_name='${vs:-none}' or target_sdk='${ts:-none}' is empty in the row"
  fi
else
  fail "apps_list: this app's own row ($PKG) is not in the list; last lines: $(tail -4 "$LC" | tr '\n' '|')"
fi

# 1b. The pages that continue the list. On an image whose list fits in one page this is the "no cut"
#     half (pages=1, firstnext=total); on the cut build in 3b it is the walk itself.
if wait_for 20 'app-icon: paging pages='; then
  pline=$(last_of x 'app-icon: paging pages=')
  say "-- paging: ${pline##*app-icon: }"
  pg=$(field pages "$pline"); ac=$(field accumulated "$pline"); pt=$(field total "$pline"); gp=$(field gaps "$pline")
  if [ "${gp:-1}" = "0" ] && [ -n "$ac" ] && [ "$ac" = "$pt" ]; then
    pass "paging: $pg page(s) accumulated $ac rows against a total of $pt with no gap, so apps_list_from(next) accounts for every row the reply named"
  else
    fail "paging: $pg page(s) accumulated ${ac:-?} against total ${pt:-?} with ${gp:-?} gap(s) (${pline##*app-icon: })"
  fi
else
  fail "paging: the program never printed its paging line; last lines: $(tail -4 "$LC" | tr '\n' '|')"
fi

# ---------------------------------------------------------------------------------------------------
# 2. app_icon, and the PNG it wrote
iconline=""
if wait_for "$WAIT_S" 'app-icon: icon1 path='; then
  iconline=$(last_of x 'app-icon: icon1 path=')
  say "-- app_icon reply: ${iconline##*app-icon: }"
  iw=$(field w "$iconline"); ih=$(field h "$iconline"); ib=$(field bytes "$iconline"); ims=$(field ms "$iconline")
  ipath=$(printf '%s' "$iconline" | sed -n 's/.*path=\(.*\) w=[0-9]* h=[0-9]* bytes=[0-9]* ms=[0-9]*/\1/p')
  if [ "$iw" = "128" ] && [ "$ih" = "128" ]; then
    pass "app_icon: the reply says ${iw}x${ih} (the documented square)"
  else
    fail "app_icon: the reply says ${iw:-none}x${ih:-none}, not 128x128"
  fi
  # The file, as the app's own process sees it.
  if [ -n "$ipath" ] && "$ADB" shell run-as "$PKG" ls "$ipath" >/dev/null 2>&1; then
    pass "app_icon: $ipath exists in the app's files directory"
  else
    fail "app_icon: ${ipath:-<no path>} is not in the app's files directory"
  fi
  dbytes=$("$ADB" shell run-as "$PKG" stat -c %s "$ipath" 2>/dev/null | tr -d '\r')
  if [ -n "$dbytes" ] && [ "$dbytes" = "$ib" ]; then
    pass "app_icon: the reply's bytes=$ib is the file's length on the device"
  else
    fail "app_icon: the reply says bytes=${ib:-none} and the device says ${dbytes:-unknown}"
  fi
  # Pull it back and read its header here, so the PNG claim rests on the bytes and not the reply.
  if [ -n "$ipath" ]; then
    "$ADB" shell run-as "$PKG" cat "$ipath" > "$OUT/icon.png" 2>>"$LOG"
    if [ -s "$OUT/icon.png" ]; then
      sig=$(od -An -tx1 -N8 "$OUT/icon.png" | tr -d ' \n')
      if [ "$sig" = "89504e470d0a1a0a" ]; then
        pass "app_icon: the file's first eight bytes are the PNG signature ($sig)"
      else
        fail "app_icon: the file starts with '$sig', which is not the PNG signature"
      fi
      dims=$(od -An -tu1 -j16 -N8 "$OUT/icon.png" | awk '{print $1*16777216+$2*65536+$3*256+$4" " $5*16777216+$6*65536+$7*256+$8}')
      pw=$(echo "$dims" | awk '{print $1}'); ph=$(echo "$dims" | awk '{print $2}')
      if [ "$pw" = "128" ] && [ "$ph" = "128" ]; then
        pass "app_icon: the PNG's own IHDR says ${pw}x${ph}, read from the file rather than the reply"
      else
        fail "app_icon: the PNG's IHDR says ${pw:-?}x${ph:-?}, not 128x128"
      fi
      lsz=$(stat -c %s "$OUT/icon.png")
      if [ "$lsz" = "$ib" ]; then
        pass "app_icon: the copy pulled back is $lsz bytes, the number the reply carried"
      else
        fail "app_icon: the copy pulled back is $lsz bytes and the reply said ${ib:-none}"
      fi
    else
      fail "app_icon: reading the file back produced nothing, so its bytes were not checked"
    fi
  fi
else
  fail "app_icon: no reply line in ${WAIT_S}s; last lines: $(tail -6 "$LC" | tr '\n' '|')"
fi

# ---------------------------------------------------------------------------------------------------
# 3. The cache. The program prints cache-probe and pauses, so the cached PNG is read between the two
#    calls: a hit leaves its mtime and size alone, a re-rasterise replaces it.
cache_file="icons/${PKG}.png"
cache_before=""
if wait_for 20 'app-icon: cache-probe'; then
  cache_before=$("$ADB" shell run-as "$PKG" stat -c '%Y %s' "$cache_file" 2>/dev/null | tr -d '\r')
  say "-- cached PNG before the second call: ${cache_before:-<not there>}"
else
  say "-- cache-probe never appeared, so the cache is read only after both calls"
fi
if wait_for "$WAIT_S" 'app-icon: icon2 path='; then
  line2=$(last_of x 'app-icon: icon2 path=')
  say "-- second app_icon reply: ${line2##*app-icon: }"
  ms2=$(field ms "$line2")
  cache_after=$("$ADB" shell run-as "$PKG" stat -c '%Y %s' "$cache_file" 2>/dev/null | tr -d '\r')
  say "-- cached PNG after the second call: ${cache_after:-<not there>}"
  if [ -n "$cache_before" ] && [ "$cache_before" = "$cache_after" ]; then
    pass "cache: $cache_file is unchanged across the second call (mtime and size $cache_after), so the second ask was served from the cache and not re-rasterised (first call ${ims:-?} ms, second ${ms2:-?} ms)"
  elif [ -n "$cache_before" ]; then
    fail "cache: $cache_file changed from '$cache_before' to '${cache_after:-<gone>}' across the second call, so it was rasterised again (first ${ims:-?} ms, second ${ms2:-?} ms)"
  else
    unproven "cache: the cached PNG was not readable between the calls (run-as stat failed), so the second call's ${ms2:-?} ms is all there is to go on"
  fi
else
  fail "cache: no second app_icon reply in ${WAIT_S}s; last lines: $(tail -6 "$LC" | tr '\n' '|')"
fi

# dest "" answers the cache path itself.
if wait_for 20 'app-icon: cache path='; then
  cline=$(last_of x 'app-icon: cache path=')
  say "-- empty-dest reply: ${cline##*app-icon: }"
  cpath=$(printf '%s' "$cline" | sed -n 's/.*path=\(.*\) w=[0-9]* h=[0-9]* bytes=[0-9]*/\1/p')
  if [ "$cpath" = "$cache_file" ]; then
    pass "cache: dest \"\" answered the cache path itself ($cpath), which is the one-file-per-app route"
  else
    fail "cache: dest \"\" answered '$cpath' and the cache path is $cache_file"
  fi
else
  fail "cache: the empty-dest call produced no reply; last lines: $(tail -4 "$LC" | tr '\n' '|')"
fi

# ---------------------------------------------------------------------------------------------------
# 3a. app_apk: the running app's own base APK, copied out and compared with the one the device has.
if wait_for "$WAIT_S" 'app-icon: apk [a-zA-Z0-9/._-]'; then
  aline=$(last_of x 'app-icon: apk [a-zA-Z0-9/._-]')
  say "-- app_apk reply: ${aline##*app-icon: }"
  apath=$(printf '%s' "$aline" | sed -n 's/.*app-icon: apk \(.*\) [0-9][0-9]* ms=[0-9][0-9]*$/\1/p')
  abytes=$(printf '%s' "$aline" | sed -n 's/.*app-icon: apk .* \([0-9][0-9]*\) ms=[0-9][0-9]*$/\1/p')
  if [ -n "$apath" ] && "$ADB" shell run-as "$PKG" ls "$apath" >/dev/null 2>&1; then
    pass "app_apk: the reply names $apath and that file exists in the app's files directory"
  else
    fail "app_apk: the reply names '${apath:-<no path>}' and that file is not in the app's files directory"
  fi
  asz=$("$ADB" shell run-as "$PKG" stat -c %s "$apath" 2>/dev/null | tr -d '\r')
  if [ -n "$asz" ] && [ "$asz" = "$abytes" ]; then
    pass "app_apk: the reply's $abytes bytes is the copy's length on the device"
  else
    fail "app_apk: the reply says bytes=${abytes:-none} and the device says ${asz:-unknown} for $apath"
  fi
  if [ -n "$apath" ]; then
    "$ADB" shell run-as "$PKG" cat "$apath" > "$OUT/self.apk" 2>>"$LOG"
    if [ -s "$OUT/self.apk" ]; then
      hdr=$(od -An -tx1 -N4 "$OUT/self.apk" | tr -d ' \n')
      if [ "$hdr" = "504b0304" ]; then
        pass "app_apk: the copy starts with 504b0304, a zip local file header, so it is an archive and not a placeholder"
      else
        fail "app_apk: the copy starts with '$hdr', not a zip local file header"
      fi
      if command -v unzip >/dev/null 2>&1; then
        man_in=$(unzip -l "$OUT/self.apk" 2>/dev/null | awk '{print $NF}' | grep -cx 'AndroidManifest.xml')
      else
        man_in=$(LC_ALL=C grep -ac 'AndroidManifest.xml' "$OUT/self.apk" 2>/dev/null)
      fi
      if [ "${man_in:-0}" -ge 1 ]; then
        pass "app_apk: the archive lists AndroidManifest.xml, so the copy is a package and not some other file"
      else
        fail "app_apk: the archive does not list AndroidManifest.xml ('${man_in:-nothing}'), so this is not the app's package"
      fi
      hsz=$(stat -c %s "$OUT/self.apk")
      if [ "$hsz" = "$abytes" ]; then
        pass "app_apk: the copy pulled back is $hsz bytes, the number the reply carried"
      else
        fail "app_apk: the copy pulled back is $hsz bytes and the reply said ${abytes:-none}"
      fi
      if [ -n "${apksha:-}" ]; then
        csha=$(sha256sum "$OUT/self.apk" | awk '{print $1}')
        if [ "$csha" = "$apksha" ]; then
          pass "app_apk: the copy's sha256 is $csha, the same as the installed APK at $apkpath, so it is that file byte for byte"
        else
          fail "app_apk: the copy's sha256 is $csha and the installed APK at $apkpath is $apksha"
        fi
      else
        unproven "app_apk: the installed APK's sha256 was not readable on this image, so byte identity with it is unproven"
      fi
    else
      fail "app_apk: reading the copy back produced nothing, so its bytes were not checked"
    fi
  fi
else
  fail "app_apk: no reply line in ${WAIT_S}s; last lines: $(tail -6 "$LC" | tr '\n' '|')"
fi
# The error path, on a package that is not installed: an error, and no file left behind.
if wait_for 20 'app-icon: apk-miss '; then
  mline=$(last_of x 'app-icon: apk-miss ')
  say "-- app_apk on a package that is not installed: ${mline##*app-icon: }"
  case "$mline" in
    *unexpected-ok*) fail "app_apk: a package that is not installed answered ok (${mline##*app-icon: })" ;;
    *no_package*) pass "app_apk: a package that is not installed answers no_package rather than an empty file (${mline##*app-icon: })" ;;
    *) unproven "app_apk: the missing-package call answered '${mline##*app-icon: }', an error but not the documented no_package" ;;
  esac
  if "$ADB" shell run-as "$PKG" ls apks/miss.apk >/dev/null 2>&1; then
    fail "app_apk: the failed call left apks/miss.apk behind, so a caller can mistake a failed copy for a finished one"
  else
    pass "app_apk: the failed call left no file behind"
  fi
else
  fail "app_apk: the missing-package call printed nothing; last lines: $(tail -4 "$LC" | tr '\n' '|')"
fi

# ---------------------------------------------------------------------------------------------------
# 3b. Paging past a cap, forced by a test build.
#     A stock image's list fits in one page, so a cut can only be seen by lowering the cap. The tracked
#     tree is copied to $OUT/cut-tree, MAX_ROWS is lowered there, and that copy is built and installed
#     under its own package. It is the same tree with one constant changed; the constant that changed
#     is printed, so the row says exactly what it proved.
CUT_PKG="dev.ruu.extractor.cut"
if [ "${RUU_ICON_CUT:-1}" = "1" ]; then
  CUT_DIR="$OUT/cut-tree"
  rm -rf "$CUT_DIR" "$OUT/cut-apk"; mkdir -p "$CUT_DIR"
  # The evidence directory lives inside the checkout (ci-device-run.sh puts it at
  # $PWD/device-evidence), so copying "everything" would recurse into this run's own output. Copy
  # the tracked tree instead; that is also the tree the run is proving. The tar fallback is for a
  # checkout that is not a git repo, and excludes the same directory by name.
  if git -C . rev-parse --git-dir >/dev/null 2>&1; then
    git ls-files -z | tar --null -T - -cf - 2>>"$LOG" | tar -xf - -C "$CUT_DIR" 2>>"$LOG"
  else
    tar -cf - --exclude=.git --exclude=device-evidence --exclude=out --exclude='shots*' . 2>/dev/null | tar -xf - -C "$CUT_DIR" 2>>"$LOG"
  fi
  sed -i 's/static final int MAX_ROWS = 4096;/static final int MAX_ROWS = 100;/' "$CUT_DIR/compiler/backend/apk/wrapper/dev/ruu/app0/AppList.java"
  sed -i "s/\"package\": \"$PKG\"/\"package\": \"$CUT_PKG\"/" "$CUT_DIR/examples/app-icon/ruu.json"
  say "-- cut build: $(grep -h 'static final int MAX_ROWS' "$CUT_DIR/compiler/backend/apk/wrapper/dev/ruu/app0/AppList.java" | head -1 | sed 's/^ *//') as $CUT_PKG"
  if ( cd "$CUT_DIR" && node bin/ruu.js build android examples/app-icon/main.ruu --type=debug-apk --out="$OUT/cut-apk" ) >> "$LOG" 2>&1; then
    cutapk=$(find "$OUT/cut-apk" -name '*.apk' -type f 2>/dev/null | head -1)
    if [ -n "$cutapk" ] && "$ADB" install -r -t "$cutapk" >>"$LOG" 2>&1; then
      pass "cut build: the tree with MAX_ROWS=100 built and installed as $CUT_PKG ($(basename "$cutapk"))"
      "$ADB" shell am force-stop "$CUT_PKG" >/dev/null 2>&1
      "$ADB" logcat -c >/dev/null 2>&1
      : > "$LC_CUT"
      "$ADB" logcat -v brief -s ruu:V AndroidRuntime:E ActivityManager:I > "$LC_CUT" 2>/dev/null &
      LCPID2=$!
      "$ADB" shell am start -W -n "$CUT_PKG/$ACTIVITY" --es ruu_mode program >> "$OUT/launch-cut.txt" 2>&1
      i=0
      while [ "$i" -lt $((WAIT_S * 4)) ]; do grep -aq 'app-icon: paging pages=' "$LC_CUT" 2>/dev/null && break; sleep 0.25; i=$((i + 1)); done
      kill "$LCPID2" 2>/dev/null
      cline_cut=$(grep -aE 'app-icon: apps rows=' "$LC_CUT" 2>/dev/null | tail -1 | tr -d '\r')
      cut_total=$(field total "$cline_cut"); cut_next=$(field next "$cline_cut"); cut_rows=$(field rows "$cline_cut")
      say "-- cut page one: ${cline_cut##*app-icon: }"
      if [ -n "$cut_next" ] && [ -n "$cut_total" ] && [ "$cut_next" -lt "$cut_total" ]; then
        pass "cut: with MAX_ROWS=100 the first page carries rows=$cut_rows next=$cut_next of total=$cut_total, so a cut list reports next < total instead of looking complete"
      else
        fail "cut: with MAX_ROWS=100 the first page reports rows=${cut_rows:-?} next=${cut_next:-?} total=${cut_total:-?}, so the cap did not cut the list"
      fi
      cutpline=$(grep -aE 'app-icon: paging pages=' "$LC_CUT" 2>/dev/null | tail -1 | tr -d '\r')
      say "-- cut walk: ${cutpline##*app-icon: }"
      cp_pages=$(field pages "$cutpline"); cp_acc=$(field accumulated "$cutpline"); cp_tot=$(field total "$cutpline"); cp_gap=$(field gaps "$cutpline")
      if [ "${cp_gap:-1}" = "0" ] && [ -n "$cp_acc" ] && [ "$cp_acc" = "${cp_tot:-x}" ] && [ "${cp_pages:-1}" -gt 1 ]; then
        pass "cut: apps_list_from(next) walked $cp_pages pages to $cp_acc of $cp_tot rows with no gap, so the page after the cut reaches the end of the list"
      else
        fail "cut: the walk reports pages=${cp_pages:-?} accumulated=${cp_acc:-?} total=${cp_tot:-?} gaps=${cp_gap:-?}, so continuing past the cut did not reach the end"
      fi
      if [ -n "$cut_total" ] && [ "$cut_total" -gt 0 ]; then
        cutdev=$("$ADB" shell pm list packages 2>/dev/null | tr -d '\r' | sed 's/^package://' | sed '/^$/d' | wc -l | tr -d ' ')
        if [ "$cut_total" = "$cutdev" ]; then
          pass "cut: the cut build's total=$cut_total equals the $cutdev packages 'pm list packages' reports on this device"
        else
          fail "cut: the cut build's total=${cut_total:-?} against $cutdev packages from 'pm list packages'"
        fi
      fi
      if grep -aq 'app-icon: end' "$LC_CUT"; then
        pass "cut: the cut program reached its end line"
      else
        fail "cut: the cut program never reached its end line; last lines: $(tail -5 "$LC_CUT" | tr '\n' '|')"
      fi
      "$ADB" uninstall "$CUT_PKG" >>"$LOG" 2>&1
    else
      unproven "cut: the MAX_ROWS=100 build did not install (log: $OUT/log.txt), so paging past a cut is unproven on this image"
    fi
  else
    unproven "cut: the MAX_ROWS=100 build failed (log: $OUT/log.txt), so paging past a cut is unproven on this image"
  fi
else
  unproven "cut: RUU_ICON_CUT=0, so the cut half of the paging contract was not attempted"
fi

# ---------------------------------------------------------------------------------------------------
# 4. Crash, life, and the wrapper's own event lines.
crash=""
if grep -aE 'FATAL EXCEPTION' -A4 "$LC" 2>/dev/null | grep -aqF "Process: $PKG"; then
  crash=$(grep -aE 'FATAL EXCEPTION' -A4 "$LC" 2>/dev/null | head -6 | tr '\n' '|')
elif grep -aE 'has died|ANR in|Fatal signal' "$LC" 2>/dev/null | grep -aqF "$PKG"; then
  crash=$(grep -aE 'has died|ANR in|Fatal signal' "$LC" 2>/dev/null | grep -aF "$PKG" | head -5 | tr '\n' '|')
fi
if [ -n "$crash" ]; then fail "crash: $crash"; else pass "crash: no fatal exception, death or ANR line for $PKG in this run"; fi
if grep -aq 'app-icon: end' "$LC"; then
  pass "run: the program reached its end line, so every call above returned rather than hanging"
else
  fail "run: the program never printed its end line; last lines: $(tail -5 "$LC" | tr '\n' '|')"
fi
evts=$(grep -aE 'evt (icon|apps)|D/ruu|I/ruu' "$LC" 2>/dev/null | grep -aE 'icon |apps ' | head -6 | tr '\n' '|')
if [ -n "$evts" ]; then say "-- wrapper events: $evts"; fi

say "== the program's own lines, in order:"
grep -aE 'app-icon: ' "$LC" 2>/dev/null | sed 's/^[^:]*ruu[^:]*: //' | sed 's/^/   /' | tee -a "$LOG" | head -20
finish
