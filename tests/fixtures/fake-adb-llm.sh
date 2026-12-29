#!/bin/bash
# A stand-in for adb that plays back one Android session of examples/android-llm, so
# tools/device-tests-llm.sh can be tested on a host: the script's assertions are what is under test,
# not the device.
#
# The good mode speaks the vocabulary examples/android-llm's own print() calls produce, and its
# numbers are the ones a host run of that same program printed on the committed fixture
# (tests/fixtures/gguf/stories260K.gguf, interpreter backend): bytes 1185376, layers 5 width 64
# vocab 512, 8 tokens, text " there was a little girl named". The negative modes are composed,
# because no capture of a device with a broken runner exists; each one changes exactly one fact.
#
# FAKE_ADB_STATE: a directory the stub keeps its state in (required).
# FAKE_MODE:
#   good       every assertion should pass
#   nomodel    gguf_load answered a code: the "no model" failure, which must FAIL by name
#   notokens   the weights loaded and the runner produced no token line: the second named failure
#   notext     tokens printed and no llm_text line: generated, decoded nothing
#   emptytext  llm_text=[] - the tokens decoded to an empty string
#   silent     the program printed none of its lines: no measurement, UNPROVEN
#   shortfile  the file on the device is 65536 bytes, not the fixture's 1185376: a truncated push
#
# FAKE_ADB_PKG overrides the package the stub reports (default dev.ruu.llm).
set -uo pipefail
S="${FAKE_ADB_STATE:?FAKE_ADB_STATE is required}"
MODE="${FAKE_MODE:-good}"
mkdir -p "$S"
PKG="${FAKE_ADB_PKG:-dev.ruu.llm}"

cmd="${1:-}"
shift || true
ARGS="$*"

logcat_lines() {
  local m="$MODE"
  [ "$m" = "shortfile" ] && m=good
  local head=(
    '12-28 03:14:02.101 30122 30122 I ruu     : llm_asset_err=asset::no_wrapper'
    '12-28 03:14:02.455 30122 30122 I ruu     : llm_model_from=file'
    '12-28 03:14:02.456 30122 30122 I ruu     : llm_model_bytes=1185376'
    '12-28 03:14:02.470 30122 30122 I ruu     : llm_shape=layers 5 width 64 vocab 512'
  )
  local tokens='12-28 03:14:04.093 30122 30122 I ruu     : llm_tokens=8 ms=1603 per=200'
  case "$m" in
    silent) : ;;
    nomodel) printf '%s\n' \
      '12-28 03:14:01.900 30122 30122 I ruu     : llm_asset_err=asset::no_wrapper' \
      '12-28 03:14:01.940 30122 30122 I ruu     : llm_model_err=fs::not_found model.gguf' ;;
    notokens) printf '%s\n' "${head[@]}" ;;
    notext) printf '%s\n' "${head[@]}" "$tokens" ;;
    emptytext) printf '%s\n' "${head[@]}" "$tokens" '12-28 03:14:04.094 30122 30122 I ruu     : llm_text=[]' ;;
    good) printf '%s\n' "${head[@]}" "$tokens" '12-28 03:14:04.094 30122 30122 I ruu     : llm_text=[ there was a little girl named]' ;;
    *) echo "fake-adb-llm: unknown FAKE_MODE \"$MODE\": this stub models good, nomodel, notokens, notext, emptytext, silent and shortfile, and refuses to answer for anything else" >&2
       exit 97 ;;
  esac
}

case "$cmd" in
  push) echo "1 file pushed. 0 files skipped."; exit 0 ;;
  install) echo "Success"; exit 0 ;;
  logcat)
    case "$ARGS" in
      *-c*) exit 0 ;;
    esac
    logcat_lines
    exit 0 ;;
  shell)
    case "$ARGS" in
      *"pm path"*) echo "package:/data/app/~~abc==/$PKG-1/base.apk"; exit 0 ;;
      *getprop*) echo 34; exit 0 ;;
      *"wc -c"*) if [ "$MODE" = "shortfile" ]; then echo 65536; else echo 1185376; fi; exit 0 ;;
      *"am start"*) echo "Starting: Intent { cmp=$PKG/dev.ruu.app0.MainActivity (has extras) }"; exit 0 ;;
      *) exit 0 ;;
    esac ;;
  *) exit 0 ;;
esac
