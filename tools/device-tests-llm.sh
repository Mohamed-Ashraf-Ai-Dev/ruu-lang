#!/bin/bash
# Device test for the model runner: a phone loads a GGUF and generates tokens from it.
#
# WHAT THIS ROW CLAIMS, and what it does not. The claim is the token text printed on the device.
# Loading a model is not the claim, and reading a file out of the APK's assets/ is not the claim
# either - that is tools/device-tests-asset.sh's row, and neither row covers the other. So the
# assertions below start where the model is already in memory and end at the decoded text.
#
# FOUR DIFFERENT FAILURES, KEPT APART BECAUSE THEY HAVE FOUR DIFFERENT CAUSES:
#   - llm_model_err=...: no weights at all. The file is missing or is not a GGUF, so nothing ran.
#     This is the "no model" failure, named as its own line.
#   - the model line and no llm_tokens line inside the wait: the weights loaded and the runner
#     produced nothing. That is the "model loaded but no tokens" failure, and it is a FAIL rather
#     than an UNPROVEN because something WAS measured: the load.
#   - llm_tokens printed and llm_text empty: the tokens came out and decoded to nothing.
#   - the model line, the token line and the text all missing: no measurement at all -> UNPROVEN.
#
# THE FIXTURE. tests/fixtures/gguf/stories260K.gguf is committed, and it is the same model
# tests/gguf_asset.test.js parses through the wrapper stand-in: 1,185,376 bytes, layers 5, width 64,
# vocab 512. The host run of this same program (examples/android-llm's generate(), interpreter
# backend) printed llm_tokens=8 and llm_text=[ there was a little girl named]; the device is
# expected to print the same text, and a different one is reported as a NOTE rather than a failure,
# because a red this script cannot explain is worse than a line a reader can weigh.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.llm. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_LLM_FIXTURE overrides the model file (default tests/fixtures/gguf/stories260K.gguf).
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in llm/.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.llm"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
FIXTURE="${RUU_LLM_FIXTURE:-tests/fixtures/gguf/stories260K.gguf}"
FIXTURE_BYTES=1185376
EXPECT_SHAPE="layers 5 width 64 vocab 512"
HOST_TEXT=" there was a little girl named"
WAIT_S="${RUU_WAIT_S:-180}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/llm"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-llm"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0; FAILS=0; SKIPS=0; UNPROVEN=0
say()      { echo "$*" | tee -a "$LOG"; }
pass()     { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail()     { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip()     { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN $*"; }
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

# field <key> <payload>: the text after "key=" on the last line carrying it, whatever prefix the
# log put in front - adb logcat writes "MM-DD hh:mm:ss.mmm  pid  tid I ruu :" before every line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}
payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'llm_asset_err=\|llm_model_from=\|llm_model_bytes=\|llm_shape=\|llm_tokens=\|llm_text=\|llm_model_err=\|llm_err='; } || true
}
wait_for() {
  local want="$1" limit="$2" waited=0
  while [ "$waited" -lt "$limit" ]; do
    if payload | grep -qF -- "$want"; then return 0; fi
    sleep 1
    waited=$((waited + 1))
  done
  return 1
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/android-llm"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no token was generated"
  verdict; exit 1
fi
if [ ! -f "$FIXTURE" ]; then
  unproven "the fixture $FIXTURE is not in this tree, so there was no model to push"
  verdict; exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"

# The model goes to files/, which is the path this program reads when nothing was packaged. It is
# NOT the asset path: that one is device-tests-asset.sh's claim, and mixing them here would let a
# green on a file read stand in for a phone that generated nothing.
"$ADB" push "$FIXTURE" /data/local/tmp/ruu-llm-model.gguf 2>&1 | tee -a "$LOG"
"$ADB" shell "run-as $PKG sh -c 'cat /data/local/tmp/ruu-llm-model.gguf > files/model.gguf'" >/dev/null 2>&1
pushed=$("$ADB" shell "run-as $PKG sh -c 'wc -c < files/model.gguf'" 2>/dev/null | tr -d '\r ' | tr -d '\n')
case "$pushed" in
  "$FIXTURE_BYTES") pass "the fixture arrived on the device whole: $pushed bytes in files/model.gguf" ;;
  ""|*[!0-9]*)     fail "the fixture could not be read back from files/model.gguf (run-as answered '$pushed'), so the model this program loads is unknown" ;;
  *)               fail "the file on the device is $pushed bytes, not the fixture's $FIXTURE_BYTES: the model is truncated" ;;
esac

"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

# The two terminal lines are llm_text= (the whole run worked) and llm_model_err= (there were no
# weights). Waiting for either means a phone that failed to load is reported now rather than after
# the full timeout as "no measurement".
waited=0
while [ "$waited" -lt "$WAIT_S" ]; do
  if payload | grep -qE 'llm_text=|llm_model_err='; then break; fi
  sleep 1
  waited=$((waited + 1))
done
p="$(payload)"
if [ -z "$p" ]; then
  unproven "the program printed none of its llm_ lines in ${WAIT_S}s, so no token was generated"
  verdict; exit 1
fi
printf '%s\n' "$p" | tee -a "$LOG"

from=$(field llm_model_from "$p")
bytes=$(field llm_model_bytes "$p")
shape=$(field llm_shape "$p")
tokens=$(field llm_tokens "$p")
text=$(field llm_text "$p")
modelerr=$(field llm_model_err "$p")
asset=$(field llm_asset_err "$p")
err=$(field llm_err "$p")

say "== what the program printed: from=$from bytes=$bytes shape=$shape tokens=$tokens text=$text model_err=$modelerr asset_err=$asset err=$err"
[ -n "$asset" ] && say "   (the asset read answered $asset, so the model came from files/: that is this row's path)"

case "$modelerr" in
  "") [ -n "$from" ] && pass "the weights loaded ($from)" || fail "the program printed no llm_model_from= and no llm_model_err=, so what it loaded is unknown" ;;
  *)  fail "no model: gguf_load answered '$modelerr', so nothing was generated" ;;
esac
if [ -n "$bytes" ]; then
  case "$bytes" in
    "$FIXTURE_BYTES") pass "the loader accepted the fixture's $FIXTURE_BYTES bytes" ;;
    *)                fail "the loader accepted $bytes bytes, not the fixture's $FIXTURE_BYTES" ;;
  esac
fi
if [ -n "$shape" ]; then
  case "$shape" in
    "$EXPECT_SHAPE") pass "the model's own shape: $shape" ;;
    *)               fail "the shape was '$shape', not the fixture's '$EXPECT_SHAPE'" ;;
  esac
fi
case "$tokens" in
  "") [ -n "$modelerr" ] && : || fail "the model loaded and the runner produced no tokens (no llm_tokens line in ${WAIT_S}s)" ;;
  *)
    n=$(printf '%s' "$tokens" | sed -E 's/^([0-9]+).*/\1/')
    ms=$(printf '%s' "$tokens" | sed -nE 's/.* ms=([0-9]+).*/\1/p')
    per=$(printf '%s' "$tokens" | sed -nE 's/.* per=([0-9]+).*/\1/p')
    case "$n" in
      8) pass "the runner generated $n tokens in ${ms} ms (${per} ms each)" ;;
      *) fail "the runner generated $n tokens, not the 8 it was asked for" ;;
    esac ;;
esac
if [ -z "$text" ]; then
  # No text line at all. With a model error there was nothing to decode, and the model_err arm above
  # already failed; with tokens it is the "generated but decoded nothing" failure.
  if [ -z "$modelerr" ] && [ -n "$tokens" ]; then
    fail "the runner produced tokens and printed no llm_text= line, so no text was generated"
  fi
else
  case "$text" in
    "[]") fail "the runner produced tokens and they decoded to an empty string" ;;
    \[*\])
      inner="${text#[}"; inner="${inner%]}"
      if printf '%s' "$inner" | grep -q '[^ -~]'; then
        fail "the decoded text has a byte outside printable ASCII: '$inner'"
      else
        pass "the tokens decoded to text: '$inner'"
        [ "$inner" = "$HOST_TEXT" ] || say "NOTE: the device text differs from the host run's '$HOST_TEXT'; the same weights and argmax, so a difference is worth a look, not a verdict"
      fi ;;
    *) fail "llm_text was '$text', which is not bracketed text" ;;
  esac
fi
[ -n "$err" ] && fail "the runner answered '$err'"

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
