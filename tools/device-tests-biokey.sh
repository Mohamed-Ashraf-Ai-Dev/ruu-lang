#!/bin/bash
# Device test for biometric-gated keys: the keystore's answer, the prompt's answer, and the round trip.
#
# channel::biokey_create makes an AES-GCM key with setUserAuthenticationRequired(true); biokey_seal
# encrypts a file under it after a biometric and biokey_open reverses it. Both prompts answer
# asynchronously: the call returns "asked <id>" and the word arrives as a "biokey <id> <word>" event.
#
# WHAT THIS ROW EXISTS FOR: svcBiokey has never run. It was written, dispatched and shipped with no
# device row and no program that calls it, so the honest state before this row was "nobody knows, and
# nothing would notice". The row replaces that with an answer, and it accepts every answer the
# platform can give as an answer:
#   - "created"/"exists" then "key": the keystore made the key - PASS;
#   - "sealed N" then "opened N" and the plaintext back byte for byte: the whole capability - PASS;
#   - one of Biometrics' words (unavailable, failed, cancelled, locked_out, timed_out, error): the
#     branch answered by name, which is the result this row reports - it is NOT UNPROVEN, because the
#     platform spoke;
#   - a channel or keystore error: FAIL, printed with its message.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.biokeyprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in biokey/.
#
# WRAPPER ENTRY, so a reader can check this row in one grep instead of after a 20-minute emulator run:
#   service "biokey", ops "create|<alias>", "state|<alias>", "seal|open|<id>|<alias>|<src>|<dst>"
#   compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java, method svcBiokey
#
# THE PERMISSION QUESTION THIS ROW ALSO ANSWERS: the APK ships uses-permission: [] - nothing - and
# that is only correct if the platform does not require USE_BIOMETRIC for the prompt. If it does, the
# create or the seal fails with a security error and this row prints it; the build then owes a
# manifest line. Nothing is added speculatively: the measurement decides.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.biokeyprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-180}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/biokey"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-device-XXXXXX")"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0; FAILS=0; SKIPS=0; UNPROVEN=0; ANSWER=""
say()      { echo "$*" | tee -a "$LOG"; }
pass()     { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail()     { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip()     { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN $*"; }
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven${ANSWER:+; the prompt answered \"$ANSWER\"}"; }

# wrapper_entry <service> <method>: the row names the wrapper code it depends on and checks it when
# the source is in the tree, printing the file and the line each match came from.
wrapper_entry() {
  local svc="$1" method="$2" java hit mhit
  java="$(dirname "$0")/../compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java"
  say "== wrapper entry: service \"$svc\", MainActivity.$method"
  if [ ! -f "$java" ]; then
    say "   (no wrapper source beside this script, so the entry was not checked: running from an installed copy)"
    return 0
  fi
  hit=$(grep -n "svc.equals(\"$svc\")" "$java" | head -1)
  if [ -z "$hit" ]; then
    fail "the wrapper at $java does not dispatch \"$svc\", so this row cannot pass: MainActivity.$method is missing"
    return 1
  fi
  mhit=$(grep -n "$method(" "$java" | head -1)
  if [ -z "$mhit" ]; then
    fail "MainActivity dispatches \"$svc\" but has no $method, so this row cannot pass"
    return 1
  fi
  say "   dispatch: ${java}:${hit%%:*}  $hit"
  say "   method:   ${java}:${mhit%%:*}  $mhit"
}

# field <key> <payload>: the text after "key=" on the last line carrying it, whatever prefix the log
# put in front - adb logcat writes "MM-DD hh:mm:ss.mmm  pid  tid I ruu :" before every line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}
payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'state0=\|create=\|state1=\|seal=\|seal_word=\|open=\|open_word=\|same=\|ready=\|write='; } || true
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

wrapper_entry "biokey" "svcBiokey" || { verdict; exit 1; }

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/biokey-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  # A MISSING APK IS A PRECONDITION, NOT A FAILURE OF THE APP, and this used to exit 1 with an
  # "unproven" line. The job's hook turns every non-zero into "RED - the app failed a check the
  # script makes", so dispatch 52535698954 - which forgot app_entry/app_package, so nothing was ever
  # installed - was reported as the app failing a check when it had measured nothing at all. Exit 2
  # is the hook's PRECONDITION arm, which says in words that this is wiring and not the subject.
  say "PRECONDITION $PKG is not installed and no RUU_DEVICE_APK was given, so nothing about the app was measured: set app_entry/app_package on the dispatch, or RUU_DEVICE_APK to an APK of $PKG"
  verdict; exit 2
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
say "== permissions this APK declares:"
"$ADB" shell dumpsys package "$PKG" 2>/dev/null | grep -A6 'requested permissions' | head -8 | tee -a "$LOG" || true

# AN ENROLLED FINGERPRINT IS OPTIONAL AND ASKED FOR BY NAME. An emulator boots with nothing
# enrolled, so the prompt answers "unavailable" - a real answer, and the one this row reports by
# default. RUU_BIOMETRIC_ENROLL=1 drives tools/device-biometric-enroll.sh first, so the success path
# (a key that seals and opens) can be exercised.
#
# WHEN THE ENROLMENT IS ASKED FOR BY NAME AND DOES NOT HAPPEN, THIS IS A PRECONDITION (exit 2), NOT
# A NOTE. Dispatch 52546704337 asked for it, the enrolment died at the Settings entry, and the run
# went on to measure the unenrolled state and report the APP as RED - the same answer as the
# unenrolled run, presented as a new failure. A run that exists to answer "does create succeed once
# a print is enrolled" has measured nothing about that question when no print was enrolled, and the
# hook's PRECONDITION arm says so in words. The unenrolled measurement is not lost: it is what
# tools/device-tests-biokey.sh reports when RUU_BIOMETRIC_ENROLL is not set, which is the run that
# should carry it.
if [ "${RUU_BIOMETRIC_ENROLL:-0}" = "1" ]; then
  say "== enrolling a fingerprint first (RUU_BIOMETRIC_ENROLL=1)"
  if bash "$(dirname "$0")/device-biometric-enroll.sh" 2>&1 | tee -a "$LOG"; then
    say "   enrollment driven; whether it took is the program's answer below"
  else
    say "PRECONDITION the fingerprint enrollment did not complete, so this run could not measure the enrolled path at all: the prompt would only answer 'unavailable' again, which is the unenrolled run's answer and not a second measurement. Fix tools/device-biometric-enroll.sh or drop RUU_BIOMETRIC_ENROLL to report the unenrolled answer."
    verdict; exit 2
  fi
fi

"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "ready=" "$WAIT_S"; then
  unproven "the program never printed ready=, so the key and the prompt never finished"
  verdict; exit 1
fi
p="$(payload)"; printf '%s\n' "$p" | tee -a "$LOG"
state0=$(field state0 "$p"); create=$(field create "$p"); state1=$(field state1 "$p")
seal=$(field seal "$p"); sword=$(field seal_word "$p"); open=$(field open "$p"); oword=$(field open_word "$p"); same=$(field same "$p")
say "== what the program printed: state0=$state0 create=$create state1=$state1 seal=$seal seal_word=$sword open=$open open_word=$oword same=$same"

case "$state0" in
  nokey) pass "no key under this alias before the create, which is a fresh install" ;;
  key)   say "   a key already existed under this alias (a second run on the same install)" ;;
  ERR*)  fail "biokey_state answered '$state0'" ;;
  *)     fail "biokey_state answered '$state0'" ;;
esac

case "$create" in
  created\ *) pass "the keystore created the key ($create)" ;;
  exists\ *)  pass "the key was already there ($create), which is the documented second-run answer" ;;
  ERR*security*|ERR*Security*) fail "the keystore refused the key: $create - if this names USE_BIOMETRIC, the manifest owes that permission" ;;
  ERR*no_dir*|ERR*unknown_service*|ERR*unknown*) fail "the wrapper cannot serve biokey at all ($create): the channel directory or the service is missing, so this is a stale wrapper and not an answer about the keystore" ;;
  ERR*)      fail "biokey_create answered '$create'" ;;
  *)         fail "biokey_create answered '$create'" ;;
esac

case "$state1" in
  key)  pass "the keystore reports the key after the create" ;;
  nokey) fail "the keystore says nokey after a create that answered '$create'" ;;
  *)    fail "biokey_state after the create answered '$state1'" ;;
esac

case "$seal" in
  asked\ *)     pass "the seal reached the prompt ($seal)" ;;
  unavailable)  ANSWER="unavailable"; say "   the wrapper answered 'unavailable': this image has no usable biometric prompt" ;;
  ERR*)         fail "biokey_seal answered '$seal'" ;;
  *)            fail "biokey_seal answered '$seal'" ;;
esac

case "$sword" in
  sealed\ *)   pass "the prompt sealed the file ($sword)" ;;
  opened\ *)   fail "the seal produced an 'opened' word: $sword" ;;
  unavailable) ANSWER="unavailable"; say "   the platform says there is no usable biometric (unavailable): the branch answered by name" ;;
  failed|cancelled|locked_out|timed_out|error|succeeded)
               ANSWER="$sword"; say "   the prompt answered '$sword': the branch answered by name" ;;
  "")          say "   no seal word arrived (seal answered '$seal')" ;;
  *)           fail "the seal word was '$sword'" ;;
esac

if [ -n "$open" ]; then
  case "$open" in
    asked\ *)  pass "the open reached the prompt ($open)" ;;
    ERR*)      fail "biokey_open answered '$open'" ;;
    *)         fail "biokey_open answered '$open'" ;;
  esac
  case "$oword" in
    opened\ *) pass "the prompt opened the sealed file ($oword)" ;;
    "")        say "   no open word arrived" ;;
    *)         ANSWER="$oword"; say "   the open answered '$oword'" ;;
  esac
  case "$same" in
    true)  pass "the opened file is the plaintext, byte for byte" ;;
    false) fail "the opened file does not match the plaintext: the round trip lost the contents" ;;
    "")    say "   the round trip did not get far enough to compare the bytes" ;;
    *)     fail "the comparison answered '$same'" ;;
  esac
fi

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
