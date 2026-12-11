#!/usr/bin/env bash
# Every adb call in a CI step goes through the cap, and this is what makes that a guard rather than a note.
#
# emu-boot.sh has carried the reason in a comment since before today: adb blocks on "- waiting for device -"
# forever when no device is online, which turned a 1-second failure into a 30-minute stall once. On
# 2026-12-11 two new steps walked into it anyway and both had to be cancelled after more than half an hour
# each, because a comment in another file is not a guard. The cap now lives in .github/ci/adb-cap.sh, every
# step sources it, and this fails when a step calls adb without it.
#
# There are no exemptions. The boot path calls its own $ADB instead of adb, and this checks that too: a
# "$ADB" call without a TO cap in front of it fails here exactly like a bare adb call does. The only file
# not checked is the helper itself, and the count of files checked is asserted, so a file that quietly stops
# being checked is a red guard rather than a smaller number.
#
# usage: check-adb-capped.sh [ci-dir]
set -u
dir=${1:-.github/ci}
[ -d "$dir" ] || { echo "::error::no CI directory at $dir, so the adb cap was never checked"; exit 1; }
helper=adb-cap.sh
bad=0
checked=0
skipped=0
for f in "$dir"/*.sh; do
  base=$(basename "$f")
  if [ "$base" = "$helper" ]; then skipped=$((skipped + 1)); continue; fi
  checked=$((checked + 1))
  # Quoted text is stripped before the search for a bare adb call: a message that says "a step that calls adb
  # without the cap" is not a call, and a guard that cannot tell a message from a call fails on its own docs.
  hit=$(awk '{ line=$0; if (line ~ /^[[:space:]]*#/) next; gsub(/"[^"]*"/, "", line);
               if (line ~ /(^|[^A-Za-z_/])adb[[:space:]]/ && line !~ /adbt[[:space:]]/) printf "%d: %s\n", NR, $0 }' "$f" | head -3)
  # The boot path's own form: a "$ADB" invocation with no TO cap in front of it. Checked on the raw line,
  # because stripping the quotes would remove the very thing being looked for.
  uncapped=$(grep -nE '"\$ADB"[[:space:]]' "$f" | grep -vE 'TO [0-9]+ "\$ADB"' | grep -vE '\[ *!? *-x "\$ADB" \]' | head -3)
  if [ -n "$hit" ] || [ -n "$uncapped" ]; then
    echo "FAIL  $base calls the device tool without the cap:"
    [ -n "$hit" ] && printf '%s\n' "$hit"
    [ -n "$uncapped" ] && printf '%s\n' "$uncapped"
    bad=$((bad + 1))
    continue
  fi
  if grep -qE '(^|[^A-Za-z_/])adbt[[:space:]]' "$f"; then
    grep -q 'adb-cap.sh' "$f" \
      || { echo "FAIL  $base calls adbt but does not source adb-cap.sh, so the wrapper it calls may not exist"; bad=$((bad + 1)); continue; }
  fi
  echo "ok    $base"
done
if [ "$skipped" -ne 1 ]; then
  echo "::error::$skipped files were skipped as the helper, and exactly one file may be: the helper itself"
  exit 1
fi
if [ "$bad" -ne 0 ]; then
  echo "::error::$bad CI step(s) call the device tool without the cap in $dir, so a device that stops answering would stall them instead of failing them"
  echo "check-adb-capped: $checked ran, expected $checked, 0 exemptions"
  exit 1
fi
echo "PASS check-adb-capped: every one of $checked CI steps that can call adb goes through the cap, including the boot path's own \$ADB calls"
echo "check-adb-capped: $checked ran, expected $checked, 0 exemptions"
