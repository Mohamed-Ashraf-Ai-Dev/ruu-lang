#!/bin/bash
# Device test for zip:: on Android: the vendored miniz, loaded by Android's own linker out of
# lib/<abi>/libprogram.so, reads a real gzip stream and a real zip archive.
#
# Contract with the CI job (and with anyone running it by hand):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.zip. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in zip/.
#   - the device needs no network: every byte this app reads is in the APK.
#
# What this proves, and how it cannot pass for the wrong reason:
#   The app gunzips a real GNU gzip stream (embedded as hex), compresses the result again and
#   decompresses that, reads a real Info-ZIP archive, and feeds half a gzip stream to the decoder.
#   It writes a fact per line into files/zip.txt and the assertions are on those, never on a log
#   line:
#     - the decompressed length is exactly 114 bytes, and its SHA-256 is the one the host build
#       prints for the same stream (the host and wasm columns of the same claim live in
#       tests/zip.test.js), so "it decompressed" cannot pass with the wrong bytes;
#     - the round trip came back equal;
#     - the archive's two entries are there with their sizes;
#     - half a stream answers zip::truncated, which is a decoder that noticed, not one that
#       returned whatever it had.
#
# What it cannot prove: the ARM64 library on a real phone (this runs on an emulator), the x86_64
# ABI unless the system image is x86_64, or anything about a zip the app did not build itself.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.zip"
EXPECT_BYTES="${RUU_ZIP_BYTES:-114}"
EXPECT_SHA="${RUU_ZIP_SHA:-8d988046e50a1215fcb147296d3789e9b81f05e0508bee9022dccfc75326286a}"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/zip"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-device-XXXXXX")"; fi
WAIT_S="${RUU_WAIT_S:-40}"
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0
FAILS=0
SKIPS=0
say() { echo "$*" | tee -a "$LOG"; }
pass() { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail() { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip() { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/android-zip"
  say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
  exit 0
fi

say "== launching $PKG"
"$ADB" shell am force-stop "$PKG" >>"$LOG" 2>&1 || true
"$ADB" logcat -c >>"$LOG" 2>&1 || true
"$ADB" shell am start -n "$PKG/$ACTIVITY" >>"$LOG" 2>&1 || true

# The app writes "done" as its last line, so waiting for that line is waiting for the answer, not
# for a fixed sleep a slow emulator can outlast.
report=""
i=0
while [ "$i" -lt $((WAIT_S * 2)) ]; do
  report=$("$ADB" shell run-as "$PKG" cat files/zip.txt 2>/dev/null | tr -d '\r')
  case "$report" in *done*) break ;; esac
  i=$((i + 1))
  sleep 0.5
done
printf '%s\n' "$report" > "$SHOTS/zip.txt"
"$ADB" logcat -d -s ruu:I > "$SHOTS/logcat.txt" 2>>"$LOG" || true

if [ -z "$report" ]; then
  fail "the app wrote no files/zip.txt within ${WAIT_S}s, so it never reached the decoder"
else
  case "$report" in
    *done*) : ;;
    *) fail "the app did not finish: its last line is not 'done' (see zip.txt)" ;;
  esac
fi

err=$(printf '%s\n' "$report" | sed -n 's/^gunzip_err //p' | head -1)
if [ -n "$err" ]; then
  fail "gunzip failed inside the app: $err"
fi

bytes=$(printf '%s\n' "$report" | sed -n 's/^gunzip bytes=//p' | head -1)
if [ "$bytes" = "$EXPECT_BYTES" ]; then
  pass "a real gzip stream decompressed to $bytes bytes"
else
  fail "gunzip answered '$bytes' bytes where the host build answers $EXPECT_BYTES"
fi

sha=$(printf '%s\n' "$report" | sed -n 's/^gunzip sha256=//p' | head -1)
if [ "$sha" = "$EXPECT_SHA" ]; then
  pass "the decompressed bytes are the same bytes the host build produces (sha256 $sha)"
else
  fail "the decompressed bytes hash to '$sha', not to the host's $EXPECT_SHA: the decoder ran and gave the wrong bytes"
fi

rt=$(printf '%s\n' "$report" | sed -n 's/^roundtrip=//p' | head -1)
if [ "$rt" = "true" ]; then
  pass "compress then decompress gave the data back"
else
  fail "the round trip answered '$rt'"
fi

count=$(printf '%s\n' "$report" | sed -n 's/^zip_count=//p' | head -1)
if [ "$count" = "2" ]; then
  pass "a real Info-ZIP archive opened with 2 entries"
else
  fail "the archive answered '$count' entries where the host build answers 2"
fi

if printf '%s\n' "$report" | grep -qx 'zip_entry z1.txt 6' && printf '%s\n' "$report" | grep -qx 'zip_entry z2.txt 15'; then
  pass "the archive's directory names both entries with their sizes"
else
  fail "the archive's directory does not hold z1.txt 6 and z2.txt 15 (see zip.txt)"
fi

tr=$(printf '%s\n' "$report" | sed -n 's/^truncated=//p' | head -1)
if [ "$tr" = "zip::truncated" ]; then
  pass "half a gzip stream answered zip::truncated, so the decoder noticed"
else
  fail "half a gzip stream answered '$tr' instead of zip::truncated"
fi

say "== $PASSES passed, $FAILS failed, $SKIPS skipped"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
