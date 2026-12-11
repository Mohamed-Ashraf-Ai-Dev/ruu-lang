#!/usr/bin/env bash
# Every adb call in a CI step goes through the cap, and this is what makes that a guard rather than a note.
#
# emu-boot.sh has carried the reason in a comment since before today: adb blocks on "- waiting for device -"
# forever when no device is online, which turned a 1-second failure into a 30-minute stall once. On
# 2026-12-11 two new steps walked into it anyway and both had to be cancelled after more than half an hour
# each, because a comment in another file is not a guard. The cap now lives in .github/ci/adb-cap.sh, every
# step sources it, and this fails when a step calls adb without it.
#
# usage: check-adb-capped.sh [ci-dir]
set -u
dir=${1:-.github/ci}
[ -d "$dir" ] || { echo "::error::no CI directory at $dir, so the adb cap was never checked"; exit 1; }
bad=0
checked=0
for f in "$dir"/*.sh; do
  base=$(basename "$f")
  case "$base" in
    adb-cap.sh) continue ;;
    emu-boot.sh)
      echo "ok    $base is the boot path and caps its own calls with TO, so it is not checked here"
      continue ;;
  esac
  checked=$((checked + 1))
  hit=$(grep -vE '^[[:space:]]*#' "$f" | grep -nE '(^|[^A-Za-z_/])adb[[:space:]]' | grep -v 'adbt ' | head -3)
  if [ -n "$hit" ]; then
    echo "FAIL  $base calls adb without the cap:"
    printf '%s\n' "$hit"
    bad=$((bad + 1))
    continue
  fi
  if grep -qE '(^|[^A-Za-z_/])adbt[[:space:]]' "$f"; then
    grep -q 'adb-cap.sh' "$f" \
      || { echo "FAIL  $base calls adbt but does not source adb-cap.sh, so the wrapper it calls may not exist"; bad=$((bad + 1)); continue; }
  fi
  echo "ok    $base"
done
if [ "$bad" -ne 0 ]; then
  echo "::error::$bad CI step(s) call adb without the cap in $dir, so a device that stops answering would stall them instead of failing them"
  echo "check-adb-capped: $checked ran, expected $checked"
  exit 1
fi
echo "PASS check-adb-capped: every one of $checked CI steps that can call adb goes through the cap"
echo "check-adb-capped: $checked ran, expected $checked"
