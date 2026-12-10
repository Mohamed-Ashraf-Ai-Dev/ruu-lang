#!/bin/bash
# The device attribution: which allocation site the per-frame allocations belong to, from the
# instrument's own allocation totals at two frame counts.
#
# THE FIELD IS total, NOT live. total is the number of allocations made at a site; live is the number
# of blocks that site still held when the process exited. live is a survivor count and it is not
# stable on a device: it depends on which slots of the instrument's probe table a run's addresses
# happen to land in, and an Android app cannot turn ASLR off. Measured on the host: five runs at a
# fixed frame count with ASLR disabled were byte-identical; with ASLR on two of five differed, and the
# difference was only ever in live - 0 sites differing in total, 54 in live. total was exact in every
# pair, including a repeated 200-frame run that differed at 0 of 475 sites.
#
# WHAT total IS NOT: it counts allocations, not leaks. A block allocated and freed inside the same
# frame still counts here. The leak number is the resident-memory slope in masrofy-leak-slope.sh,
# which is measured against a no-draw baseline in the same job. This step answers "which line
# allocates"; that is a different question from "what is left behind", and the two are reported
# separately so neither can be mistaken for the other.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
SHOTS=${SHOTS:-shots}
A200=${SITE_APK_200:-}
A400=${SITE_APK_400:-}
IR=${SITE_IR:-}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; exit 1; }
[ -n "$A200" ] || fail "no 200-frame site probe APK was built, so nothing was run on the device"
[ -f "$A200" ] || fail "the 200-frame site probe APK is not at $A200"
[ -n "$A400" ] || fail "no 400-frame site probe APK was built, so there would be no second frame count to subtract"
[ -f "$A400" ] || fail "the 400-frame site probe APK is not at $A400"

# run_site <apk> <tag> <pkg> <frames>: install, start, wait for the last frame line, then let the
# process exit so the instrument's destructor prints the table, and take every line the run printed.
run_site() {
  local apk=$1 tag=$2 pkg=$3 want=$4 mark i
  adb install -r "$apk" > "$SHOTS/site-$tag-install.txt" 2>&1 \
    || { cat "$SHOTS/site-$tag-install.txt"; fail "the $tag APK did not install"; }
  mark=$(adb logcat -d 2>/dev/null | wc -l | tr -d ' \r')
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" > "$SHOTS/site-$tag-start.txt" 2>&1 \
    || { cat "$SHOTS/site-$tag-start.txt"; fail "the $tag probe did not start"; }
  i=0
  while [ "$i" -lt 240 ]; do
    adb logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q "mem done " && break
    i=$((i+1)); sleep 1
  done
  # The wait is for the program's own last line, not for a frame line in the middle of the loop: the
  # table is printed when the program asks for it after the loop, and a capture that stopped at a
  # frame line would read like an instrument that printed nothing.
  sleep 5
  adb logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' > "$SHOTS/site-$tag-log.txt"
  sed -E 's/.*(mem (mode|done) .*)$/\1/' "$SHOTS/site-$tag-log.txt" | grep -E '^mem (mode|done) ' > "$SHOTS/site-$tag.txt" || true
  grep -oE 'SITELIVE [0-9]+ total=[0-9]+ live=[0-9]+' "$SHOTS/site-$tag-log.txt" | sort -u > "$SHOTS/site-$tag-sites.txt" || true
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb uninstall "$pkg" > "$SHOTS/site-$tag-uninstall.txt" 2>&1 || true
  echo "site-attr: $tag run printed $(wc -l < "$SHOTS/site-$tag-sites.txt") site lines"
}

echo "site-attr: field total (allocations made at the site), not live (blocks still held at exit): total was exact across repeated runs and across ASLR on and off, live differed at 54 sites between them, and an Android app cannot disable ASLR"
echo "site-attr: total counts allocations, not leaks; the resident-memory slope step is the leak number and this is not it"
run_site "$A200" 200 com.moashraf.masrofy.site200 200
run_site "$A400" 400 com.moashraf.masrofy.site400 400
grep -q '^mem mode 0 frames 200 ' "$SHOTS/site-200.txt" || fail "the first run's mode line does not say 200 frames, so the two runs cannot be subtracted"
grep -q '^mem mode 0 frames 400 ' "$SHOTS/site-400.txt" || fail "the second run's mode line does not say 400 frames, so the two runs cannot be subtracted"
for tag in 200 400; do
  grep -q 'SITEINSTR installed' "$SHOTS/site-$tag-log.txt" \
    || fail "the $tag run printed no SITEINSTR line, so the instrument was not installed in that build or never reached the log: that is a defect in the probe, not an absent table"
done
[ -s "$SHOTS/site-200-sites.txt" ] || fail "the 200-frame run printed no site table: the instrument said it was installed and then reported nothing, so the dump was not called"
[ -s "$SHOTS/site-400-sites.txt" ] || fail "the 400-frame run printed no site table, so there is no second frame count to subtract"
for tag in 200 400; do
  dup=$(awk '{print $2}' "$SHOTS/site-$tag-sites.txt" | sort | uniq -d | head -1)
  [ -z "$dup" ] || fail "site $dup appears more than once in the $tag run's table, so that table is not one dump"
done

awk '{split($3,t,"="); print $2, t[2]}' "$SHOTS/site-200-sites.txt" | sort -k1,1n > /tmp/site200.txt
awk '{split($3,t,"="); print $2, t[2]}' "$SHOTS/site-400-sites.txt" | sort -k1,1n > /tmp/site400.txt
only200=$(join -v1 /tmp/site200.txt /tmp/site400.txt | wc -l | tr -d ' ')
only400=$(join -v2 /tmp/site200.txt /tmp/site400.txt | wc -l | tr -d ' ')
[ "$only200" = "0" ] && [ "$only400" = "0" ] \
  || fail "the two runs do not share a site table ($only200 sites only at 200 frames, $only400 only at 400), so a per-site difference would be comparing different instruments"
join /tmp/site200.txt /tmp/site400.txt | awk '{ if ($3 < $2) { print "::error::site " $1 " allocated fewer times at 400 frames than at 200, which a monotone counter cannot do"; bad=1 } printf "%s %.3f\n", $1, ($3 - $2) / 200 }' | sort -k2,2gr > /tmp/site-growth.txt
grep -q '::error::' /tmp/site-growth.txt && { grep '::error::' /tmp/site-growth.txt; fail "the site table is not a monotone count, so it is not the instrument's output"; }

total=$(awk '{s += $2} END { printf "%.3f", s }' /tmp/site-growth.txt)
sites=$(wc -l < /tmp/site-growth.txt | tr -d ' ')
echo "site-attr: $sites sites, $total allocations a frame between frame 200 and frame 400"
top=$(head -12 /tmp/site-growth.txt)
ids=$(echo "$top" | awk '{print $1}' | tr '\n' ' ')
names=""
if [ -n "$IR" ] && [ -f "$IR" ]; then
  names=$(node tools/site-ids.mjs "$IR" $ids 2>&1) || { echo "$names"; fail "the IR the build kept does not name the sites the device reported, so an id cannot be turned into a function"; }
  # The ids are numbered in the order the IR is walked. An IR from a different build could number them
  # differently and name the wrong function, so the two site counts have to agree before any name is
  # printed: the IR says how many sites it has, the device says the highest id it saw.
  ir_sites=$(echo "$names" | sed -nE 's/^sites ([0-9]+) .*/\1/p' | head -1)
  dev_max=$(awk '{print $2}' "$SHOTS/site-200-sites.txt" | sort -n | tail -1)
  [ -n "$ir_sites" ] || fail "the IR did not report a site count, so the ids cannot be checked against it"
  [ "$dev_max" -lt "$ir_sites" ] \
    || fail "the device reported site $dev_max and the IR has only $ir_sites, so this IR is not the program that ran and no id can be named from it"
  echo "$names" | grep -v '^sites ' | while IFS=$'\t' read -r id fn alloc; do
    g=$(awk -v i="${id#site }" '$1 == i {print $2}' /tmp/site-growth.txt)
    echo "site-attr: ${id#site } $fn $alloc $g allocations a frame"
  done
else
  echo "site-attr: the build kept no IR for this program, so the ids below are not named"
  echo "$top" | while read -r id g; do echo "site-attr: site $id $g allocations a frame"; done
fi
toptotal=$(echo "$top" | awk '{s += $2} END { printf "%.3f", s }')
rest=$(awk -v t="$total" -v h="$toptotal" 'BEGIN { printf "%.3f", t - h }')
echo "site-attr: the 12 largest sites account for $toptotal allocations a frame, the other $((sites - 12)) for $rest"
PASS_LINE="PASS site-attr: $sites sites attributed from total at 200 and 400 frames on the device, $total allocations a frame"
[ "$(awk -v t="$total" 'BEGIN { print (t > 0) ? 1 : 0 }')" = "1" ] \
  || fail "the site table sums to $total allocations a frame, which is not a positive growth, so the two frame counts did not measure a running loop"
echo "$PASS_LINE"
echo "site-attr: 2 ran, expected 2"
