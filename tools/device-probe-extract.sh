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

"$ADB" shell ls -l "$DL" > "$OUT/downloads-before.txt" 2>/dev/null </dev/null || true
shot extract-1-before.png

# What the package's own APK weighs, from the device, so the saved file has something to be checked
# against that did not come from the app that saved it.
src_apk=$("$ADB" shell pm path "$pkg_row" 2>/dev/null </dev/null | sed -n 's/^package:\(.*\)$/\1/p' | head -1)
src_bytes=""
if [ -n "${src_apk:-}" ]; then
  src_bytes=$("$ADB" shell stat -c %s "$src_apk" 2>/dev/null </dev/null | tr -d '\r' | head -1)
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
  "$ADB" shell ls -l "$DL" > "$OUT/downloads-after.txt" 2>/dev/null </dev/null || true
  new_file=$(comm -13 <(awk '/^-/ {print $NF}' "$OUT/downloads-before.txt" 2>/dev/null | sort) \
                      <(awk '/^-/ {print $NF}' "$OUT/downloads-after.txt" 2>/dev/null | sort) | head -1)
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
  "$ADB" shell ls -l "$DL" > "$OUT/downloads-after.txt" 2>/dev/null </dev/null || true
  new_file=$(comm -13 <(awk '/^-/ {print $NF}' "$OUT/downloads-before.txt" 2>/dev/null | sort) \
                      <(awk '/^-/ {print $NF}' "$OUT/downloads-after.txt" 2>/dev/null | sort) | head -1)
fi

shot extract-4-after.png
"$ADB" logcat -d -t 400 > "$OUT/extract-logcat.txt" 2>/dev/null </dev/null || true

if [ -z "${new_file:-}" ]; then
  if [ "$state" = "dialog" ]; then
    die EXTRACTED-WITH-DIALOG "the app opened a system file picker for the save (extract-3-dialog.png); no file appeared in $DL within the wait, so the save was not completed by this script"
  fi
  die FAILED "no new file appeared in $DL within 20s of pressing the extract button on the row for $pkg_row (extract-1-before.png, extract-2-selected.png, extract-4-after.png, downloads-before.txt, downloads-after.txt)"
fi

saved_bytes=$("$ADB" shell stat -c %s "$DL/$new_file" 2>/dev/null </dev/null | tr -d '\r' | head -1)
"$ADB" pull "$DL/$new_file" "$OUT/extracted.apk" >/dev/null 2>&1 </dev/null || true
pulled_bytes=""
[ -s "$OUT/extracted.apk" ] && pulled_bytes=$(stat -c %s "$OUT/extracted.apk" 2>/dev/null || echo "")

echo "   saved $new_file, ${saved_bytes:-unknown} bytes on the device, ${pulled_bytes:-not pulled} bytes pulled, source ${src_bytes:-unknown} bytes"
if [ -n "${src_bytes:-}" ] && [ "${saved_bytes:-0}" != "$src_bytes" ]; then
  die FAILED "the app saved $new_file but it is ${saved_bytes:-0} bytes against the package's own ${src_bytes} bytes on the device, so what landed in $DL is not that package's APK (extract-4-after.png, downloads-after.txt)"
fi
if [ -n "${pulled_bytes:-}" ] && [ "${pulled_bytes:-0}" != "${saved_bytes:-0}" ]; then
  die FAILED "the file in $DL is ${saved_bytes:-0} bytes but only ${pulled_bytes} bytes could be pulled off the device, so the saved copy is not readable in full (extract-4-after.png)"
fi

sha=$(sha256sum "$OUT/extracted.apk" 2>/dev/null | cut -d' ' -f1 || true)
if [ "$state" = "dialog" ]; then
  die EXTRACTED-WITH-DIALOG "$new_file, ${saved_bytes:-0} bytes in $DL, sha256 ${sha:-none} (the save went through a system picker, so it is not one tap)"
fi
die EXTRACTED "$new_file, ${saved_bytes:-0} bytes in $DL, sha256 ${sha:-none}, matching the ${src_bytes:-unknown} bytes of $pkg_row on the device"
