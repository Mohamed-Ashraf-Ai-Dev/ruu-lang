#!/usr/bin/env bash
# Extract one package through the app's own controls, on the install the icon probe just measured.
#
# The icon probe proves the app installs, launches, gets a surface, scans and draws its rows. It does
# not prove the app does the one thing it exists for. This script selects the first row, presses the
# extract button, and then goes and looks in Downloads: the file the app says it saved has to be a
# file on the device, with the size of the package it came from.
#
# It writes its own verdict, extract-verdict.txt, so nothing here can change what the icons measured.
#
# States: EXTRACTED, EXTRACTED-WITH-DIALOG, FAILED. A picker is a dialog: it means extraction is not
# one tap, which is a finding about the app's flow, not a failure to save.
set -uo pipefail

ADB=${ADB:-adb}
PKG=${PKG:?PKG is required}
OUT=${OUT:-${RUNNER_TEMP:-/tmp}/device}
MARKS=${MARKS:-$OUT/marks.txt}
DL=${DL:-/sdcard/Download}

mkdir -p "$OUT"
vf="$OUT/extract-verdict.txt"
: > "$vf"

die() { printf '%s %s\n' "$1" "${2:-}" > "$vf"; echo "EXTRACT VERDICT: $1 ${2:-}"; exit 0; }

shot() { "$ADB" exec-out screencap -p > "$OUT/$1" 2>/dev/null </dev/null || true; }

size_of_screen() {
  "$ADB" shell wm size 2>/dev/null </dev/null | sed -n 's/.*Physical size: \([0-9]*\)x\([0-9]*\).*/\1 \2/p' | head -1
}

read -r W H <<< "$(size_of_screen)"
if [ -z "${W:-}" ] || [ -z "${H:-}" ]; then
  die FAILED "the screen size could not be read, so no tap could be aimed and nothing was extracted"
fi

# The first row the app drew, from the app's own mark: "row <pkg> tile x,y,w,h" in canvas pixels.
row_line=$(grep -m1 'ms row .* tile [0-9]' "$MARKS" 2>/dev/null || true)
if [ -z "${row_line:-}" ]; then
  die FAILED "the app named no rows, so there is no row to select and nothing was extracted (marks.txt)"
fi
pkg_row=$(printf '%s\n' "$row_line" | sed -n 's/.* row \([A-Za-z0-9_.]*\) tile .*/\1/p')
geom=$(printf '%s\n' "$row_line" | sed -n 's/.* tile \([0-9]*\),\([0-9]*\),\([0-9]*\),\([0-9]*\).*/\1 \2 \3 \4/p')
read -r tx ty tw th <<< "$geom"
if [ -z "${tx:-}" ] || [ -z "${ty:-}" ]; then
  die FAILED "the first row's tile rectangle could not be read from the app's mark ('$row_line'), so nothing was extracted"
fi

# The canvas sits below the status bar. The icon probe measured that offset; take it from its output
# rather than assume it, and fall back to the value every run so far has measured.
off=$(sed -n 's/.*window offset \([0-9]*\).*/\1/p' "$OUT/icon-rows.txt" 2>/dev/null | tail -1)
[ -z "${off:-}" ] && off=128
row_y=$((ty + off + th / 2))

# The selection ring is the rightmost control in a row: 40 px wide at 1080, about 102 px in from the
# right edge (examples/apkraf/app.ruu, CHECK and the row's P(3) inset). The extract button fills the
# bottom bar from about 33% to 96% of the width, centred near 64%, sitting above the gesture bar.
tap_check_x=$((W - 102))
tap_extract_x=$((W * 64 / 100))
tap_extract_y=$((H - 182))
echo "== extraction: row of $pkg_row, checkbox tap ($tap_check_x,$row_y), extract tap ($tap_extract_x,$tap_extract_y)"

# Files anywhere under Downloads: the app saves through MediaStore into Download/Ruu, so a listing of
# the top directory alone misses the file it just wrote.
list_files() { "$ADB" shell find "$DL" -type f 2>/dev/null </dev/null | tr -d '\r' | sort; }
list_files > "$OUT/downloads-before.txt"
shot extract-1-before.png

# What the package's own APK weighs, from the device, so the saved file has something to be checked
# against that did not come from the app that saved it.
src_apk=$("$ADB" shell pm path "$pkg_row" 2>/dev/null </dev/null | sed -n 's/^package:\(.*\)$/\1/p' | head -1)
src_bytes=""
if [ -n "${src_apk:-}" ]; then
  src_bytes=$("$ADB" shell "stat -c %s '$src_apk'" 2>/dev/null </dev/null | tr -d '\r' | head -1)
  # The package's own bytes, hashed on the device: a size can match a truncated copy, a hash cannot.
  src_sha=$("$ADB" shell "sha256sum '$src_apk'" 2>/dev/null </dev/null | awk '{print $1}' | head -1)
fi
echo "   source APK: ${src_apk:-not found}, ${src_bytes:-size unknown} bytes"

"$ADB" shell input tap "$tap_check_x" "$row_y" >/dev/null 2>&1 </dev/null || true
sleep 1
shot extract-2-selected.png

"$ADB" shell input tap "$tap_extract_x" "$tap_extract_y" >/dev/null 2>&1 </dev/null || true

# Wait for either a saved file or a picker, whichever the app decides on this API level.
state=""; new_file=""; i=0
while [ "$i" -lt 20 ]; do
  sleep 1
  focus=$("$ADB" shell dumpsys window 2>/dev/null </dev/null | grep -m1 -E 'mCurrentFocus' || true)
  if printf '%s' "${focus:-}" | grep -qi 'documentsui\|DocumentsActivity'; then
    state="dialog"; break
  fi
  list_files > "$OUT/downloads-after.txt"
  new_file=$(comm -13 "$OUT/downloads-before.txt" "$OUT/downloads-after.txt" | head -1)
  if [ -n "${new_file:-}" ]; then state="saved"; break; fi
  i=$((i + 1))
done

if [ "$state" = "dialog" ]; then
  shot extract-3-dialog.png
  "$ADB" shell uiautomator dump /sdcard/extract-ui.xml >/dev/null 2>&1 </dev/null || true
  "$ADB" pull /sdcard/extract-ui.xml "$OUT/extract-ui.xml" >/dev/null 2>&1 </dev/null || true
  # The picker has real views, so its Save button can be read and pressed. The dialog screenshot is
  # kept either way: a picker here means extraction is not one tap.
  bounds=$(grep -o 'text="\(Save\|حفظ\)"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' "$OUT/extract-ui.xml" 2>/dev/null | head -1)
  if [ -n "${bounds:-}" ]; then
    xy=$(printf '%s' "$bounds" | sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p')
    if [ -n "${xy:-}" ]; then
      set -- $xy
      "$ADB" shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )) >/dev/null 2>&1 </dev/null || true
      sleep 3
    fi
  fi
  list_files > "$OUT/downloads-after.txt"
  new_file=$(comm -13 "$OUT/downloads-before.txt" "$OUT/downloads-after.txt" | head -1)
fi

shot extract-4-after.png
"$ADB" logcat -d -t 400 > "$OUT/extract-logcat.txt" 2>/dev/null </dev/null || true

if [ -z "${new_file:-}" ]; then
  if [ "$state" = "dialog" ]; then
    die EXTRACTED-WITH-DIALOG "the app opened a system file picker for the save (extract-3-dialog.png); no file appeared in $DL within the wait, so the save was not completed by this script"
  fi
  die FAILED "no new file appeared anywhere under $DL within 20s of pressing the extract button on the row for $pkg_row (extract-1-before.png, extract-2-selected.png, extract-4-after.png, downloads-before.txt, downloads-after.txt)"
fi

# Every path the save left behind, each with a size that has stopped being zero: MediaStore creates
# the entry before the bytes are copied, so a size read the instant the path appears can be zero for
# a save that is still being written.
list_files > "$OUT/downloads-after.txt"
: > "$OUT/downloads-new.txt"
# Read the paths a line at a time: a saved name can carry spaces ("2 Button Navigation Bar-1.0.apk"),
# and word splitting on them would turn one path into four arguments.
while IFS= read -r f; do
  sz=$("$ADB" shell "stat -c %s '$f'" 2>/dev/null </dev/null | tr -d '\r' | head -1)
  i=0
  while [ "${sz:-0}" = "0" ] && [ "$i" -lt 10 ]; do
    sleep 1
    sz=$("$ADB" shell "stat -c %s '$f'" 2>/dev/null </dev/null | tr -d '\r' | head -1)
    i=$((i + 1))
  done
  printf '%s %s\n' "${sz:-0}" "$f" >> "$OUT/downloads-new.txt"
done < <(comm -13 "$OUT/downloads-before.txt" "$OUT/downloads-after.txt")
echo "   what the save left: $(tr '\n' ';' < "$OUT/downloads-new.txt"), source ${src_bytes:-unknown} bytes"

# The path is everything after the size: a saved name carries spaces, so $2 would be only the first
# word of it ("/sdcard/Download/Ruu/2_Button"), which is what the run at 05e4e35f recorded.
new_file=$(awk -v want="${src_bytes:-}" 'want != "" && $1 == want {sub(/^[^ ]+ /, ""); print}' "$OUT/downloads-new.txt" | head -1)
if [ -z "${new_file:-}" ]; then
  die FAILED "the app saved nothing that matches the package: $(tr '\n' ';' < "$OUT/downloads-new.txt") against $pkg_row's own ${src_bytes:-unknown} bytes on the device (extract-4-after.png, downloads-new.txt)"
fi
extras=$(awk -v m="$new_file" '{line=$0; sub(/^[^ ]+ /, ""); if ($0 != m) print line}' "$OUT/downloads-new.txt" | tr '\n' ';')

saved_bytes=$(awk -v m="$new_file" '{sz=$1; line=$0; sub(/^[^ ]+ /, "", line); if (line == m) print sz}' "$OUT/downloads-new.txt" | head -1)
"$ADB" pull "$new_file" "$OUT/extracted.apk" >/dev/null 2>&1 </dev/null || true
pulled_bytes=""
[ -s "$OUT/extracted.apk" ] && pulled_bytes=$(stat -c %s "$OUT/extracted.apk" 2>/dev/null || echo "")

echo "   saved $new_file, ${saved_bytes:-unknown} bytes on the device, ${pulled_bytes:-not pulled} bytes pulled, source ${src_bytes:-unknown} bytes"
if [ -n "${pulled_bytes:-}" ] && [ "${pulled_bytes:-0}" != "${saved_bytes:-0}" ]; then
  die FAILED "the file in $DL is ${saved_bytes:-0} bytes but only ${pulled_bytes} bytes could be pulled off the device, so the saved copy is not readable in full (extract-4-after.png)"
fi

sha=$(sha256sum "$OUT/extracted.apk" 2>/dev/null | cut -d' ' -f1 || true)
if [ -n "${src_sha:-}" ] && [ -n "${sha:-}" ] && [ "$sha" != "$src_sha" ]; then
  die FAILED "the saved file is $sha but $pkg_row's own APK on the device is $src_sha, so what landed in $DL is not that package's bytes (extract-4-after.png, extracted.apk)"
fi
same=""
if [ -n "${src_sha:-}" ] && [ "${sha:-}" = "$src_sha" ]; then same=", which is the package's own sha256 on the device"; fi
if [ "$state" = "dialog" ]; then
  die EXTRACTED-WITH-DIALOG "$new_file, ${saved_bytes:-0} bytes in $DL, sha256 ${sha:-none} (the save went through a system picker, so it is not one tap)"
fi
if [ -n "${extras:-}" ]; then
  die EXTRACTED "$new_file, ${saved_bytes:-0} bytes in $DL, sha256 ${sha:-none}${same}, matching the ${src_bytes:-unknown} bytes of $pkg_row on the device; the same save also left $extras"
fi
die EXTRACTED "$new_file, ${saved_bytes:-0} bytes in $DL, sha256 ${sha:-none}${same}, matching the ${src_bytes:-unknown} bytes of $pkg_row on the device"
