#!/bin/bash
# IN-PLACE UPGRADE: the build in his hands, seeded, then this head's APK installed over it.
#
# WHY THIS PHASE EXISTS. The walk installs onto a fresh emulator and the cold-start phase uninstalls between
# launches, so neither of them answers the only question that matters to a person holding the old build: does
# the new APK go on top of mine without me losing what the app had, and does it then open. Android refuses an
# install over an app signed with a different key, and it wipes the data directory if the package is removed
# rather than replaced, so both failure modes are silent from the outside: they look like "the app opened".
#
# WHAT IS SEEDED, AND WHY IT IS THE APP'S OWN FILES. The release APK is not debuggable, so run-as is out; a
# google_apis image answers adb root, and that is the only way to read the app's private directory from the
# host (the same technique .github/ci/masrofy-stale.sh uses). The seed is a real launch plus two taps, which
# is what makes the wrapper write files/chan_evt.txt, and the snapshot is the name and sha256 of every file in
# files/. A phase that found nothing to preserve would prove nothing, so an empty seed is a failure here.
#
# WHAT "DREW" IS ASSERTED FROM, exactly: after the upgrade the app is force-stopped, logcat is cleared, the
# activity is started once, and the run requires BOTH of the app's own lines for that launch - "masrofy frame 1"
# (the program reached its first frame) and "splash: first frame presented, launch cover released" (the wrapper
# took the launch colour down because a frame really arrived) - inside a capture that holds exactly one launch.
# A screenshot is kept beside them. Neither line is a proxy for the other: the first is the program's, the
# second is the wrapper's, and the pair is what the app has to say for itself before this phase calls it drawn.
#
# THE CONTROL THAT MUST FAIL. UPGRADE_EXPECT=loss clears the app's data between the two installs and passes
# ONLY when the survival assertion actually fires; if the data survives anyway the control fails, because then
# the assertion could not tell a preserved install from a wiped one. A green with no failing control is not
# evidence, so the workflow runs both.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

SHOTS=${SHOTS:-shots}
PKG=${PKG:-com.moashraf.masrofy}
ACT=${ACT:-dev.ruu.app0.MainActivity}
REF_APK=${SECOND_APK:-}
NEW_APK=${APK:-}
EXPECT=${UPGRADE_EXPECT:-survive}
WAIT_SECONDS=${UPGRADE_WAIT_SECONDS:-90}
mkdir -p "$SHOTS"

say() { echo "$1"; }
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }

# THE DECISION, ON ITS OWN, SO IT CAN BE FED FIXTURES. before/after are sha256sum listings; every file that
# was there must still be there with the same bytes. Returns 0 when that holds.
survived() { # before after
  local before=$1 after=$2 missing
  [ -s "$before" ] || return 2            # nothing was seeded: not a pass, not a loss
  missing=$(comm -23 <(sort "$before") <(sort "$after"))
  [ -z "$missing" ]
}

# judge <mode> <before> <after> -> prints the verdict line and returns 0 when the run may pass
judge() {
  local mode=$1 before=$2 after=$3 missing
  missing=$(comm -23 <(sort "$before") <(sort "$after") 2>/dev/null)
  if survived "$before" "$after"; then
    if [ "$mode" = "survive" ]; then
      echo "PASS upgrade: every seeded file is still there with the same sha256 after the install over it ($(grep -c . "$before") file(s))"
      return 0
    fi
    echo "FAIL upgrade control: the seeded data survived a run that cleared it, so the survival assertion cannot tell a preserved install from a wiped one"
    return 1
  fi
  if [ "$mode" = "loss" ]; then
    echo "PASS upgrade control: the survival assertion fired on a wiped install, naming what went missing: $(printf '%s' "$missing" | tr '\n' ' ')"
    return 0
  fi
  echo "FAIL upgrade: the install over the app lost seeded data: $(printf '%s' "$missing" | tr '\n' ' ')"
  return 1
}

if [ "${UPGRADE_SELFTEST:-0}" = "1" ]; then
  _d=$(mktemp -d); _pass=0; _fail=0
  printf 'aaa  chan_evt.txt\n' > "$_d/b1"
  printf 'aaa  chan_evt.txt\n' > "$_d/a1"
  printf 'aaa  chan_evt.txt\nbbb  save.bin\n' > "$_d/b2"
  printf 'aaa  chan_evt.txt\n' > "$_d/a2"
  : > "$_d/empty"
  if judge survive "$_d/b1" "$_d/a1" >/dev/null; then _pass=$((_pass+1)); echo "PASS identical data passes the survival assertion"; else _fail=$((_fail+1)); echo "FAIL identical data did not pass"; fi
  if ! judge survive "$_d/b2" "$_d/a2" >/dev/null; then _pass=$((_pass+1)); echo "PASS a lost file fails the survival assertion"; else _fail=$((_fail+1)); echo "FAIL a lost file passed"; fi
  if judge loss "$_d/b2" "$_d/a2" >/dev/null; then _pass=$((_pass+1)); echo "PASS the control passes only when the data is really lost"; else _fail=$((_fail+1)); echo "FAIL the control did not accept a real loss"; fi
  if ! judge loss "$_d/b1" "$_d/a1" >/dev/null; then _pass=$((_pass+1)); echo "PASS the control refuses to pass when the data survived anyway"; else _fail=$((_fail+1)); echo "FAIL the control passed on data that survived"; fi
  if ! judge survive "$_d/empty" "$_d/empty" >/dev/null; then _pass=$((_pass+1)); echo "PASS an empty seed is a failure, because there was nothing to preserve"; else _fail=$((_fail+1)); echo "FAIL an empty seed passed"; fi
  echo "upgrade selftest: $_pass passed, $_fail failed, expected 5"
  [ "$_fail" -eq 0 ] || exit 1
  exit 0
fi

[ -f "$REF_APK" ] || fail "SECOND_APK is not set or does not exist: '$REF_APK' - that is the build in his hands"
[ -f "$NEW_APK" ] || fail "APK is not set or does not exist: '$NEW_APK' - that is this head's build"
REF_SHA=$(sha256sum "$REF_APK" | cut -d' ' -f1)
NEW_SHA=$(sha256sum "$NEW_APK" | cut -d' ' -f1)
[ "$REF_SHA" != "$NEW_SHA" ] || fail "both APKs are the same file (sha256 $REF_SHA), so this would upgrade a build with itself"
if [ -n "${EXPECT_SHA_B:-}" ] && [ "$REF_SHA" != "$EXPECT_SHA_B" ]; then
  fail "the reference APK is sha256 $REF_SHA, but this run was asked for $EXPECT_SHA_B"
fi
say "upgrade: reference sha256 $REF_SHA ($REF_APK), candidate sha256 $NEW_SHA ($NEW_APK), mode $EXPECT"

. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
log() { adbt logcat -d 2>/dev/null | tr -d '\r'; }
install_sha() { # path -> the sha256 of the bytes the device will run
  local p; p=$(adbt shell pm path "$PKG" 2>/dev/null | tr -d '\r' | sed -n 's/^package://p' | head -1)
  [ -n "$p" ] || { echo ""; return 1; }
  adbt exec-out cat "$p" 2>/dev/null | sha256sum | cut -d' ' -f1
}
snapshot() { # file -> writes the name+sha256 of every file in the app's private files/
  adbt shell "cd /data/data/$PKG/files 2>/dev/null && sha256sum * 2>/dev/null" | tr -d '\r' | grep -v '^$' | sort > "$1"
}
launch_and_wait() { # label -> starts the app once and waits for its first frame and the cover coming down
  local label=$1 out f deadline pid
  adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
  adbt logcat -c >/dev/null 2>&1 || true
  out=$(adbt shell am start -W -n "$PKG/$ACT" 2>&1) || true
  printf '%s\n' "$out" > "$SHOTS/upgrade-$label-start.txt"
  local total_line total
  total_line=$(printf '%s\n' "$out" | grep -m1 'TotalTime:' | tr -d '\r')
  total=$(printf '%s\n' "$out" | sed -n 's/.*TotalTime: \([0-9][0-9]*\).*/\1/p' | head -1)
  say "upgrade: $label am start raw: ${total_line:-no TotalTime line}, parsed TotalTime ${total:-NONE}"
  f="$SHOTS/upgrade-$label-logcat.txt"
  deadline=$(( $(date +%s) + WAIT_SECONDS ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    log > "$f" 2>&1 || true
    grep -q 'masrofy frame 1' "$f" && grep -q 'splash: first frame presented, launch cover released' "$f" && break
    sleep 1
  done
  log > "$f" 2>&1 || true
  pid=$(adbt shell pidof "$PKG" 2>/dev/null | tr -d '\r' | head -1)
  adbt exec-out screencap -p > "$SHOTS/upgrade-$label.png" 2>/dev/null || true
  grep -q 'masrofy frame 1' "$f" || fail "the $label launch never printed 'masrofy frame 1', so it did not reach its first frame"
  grep -q 'splash: first frame presented, launch cover released' "$f" || fail "the $label launch printed a frame but the wrapper never released the launch cover, so no frame reached the screen"
  say "upgrade: $label drew - 'masrofy frame 1' and the wrapper's cover release are both in $f, pid ${pid:-unknown}, screenshot $SHOTS/upgrade-$label.png"
}

bash .github/ci/emu-boot.sh
# ROOT AFTER THE DEVICE IS UP, AND PROVED. The first version asked for root before booting and read
# /data/data as the shell user: "Permission denied" took both upgrade runs down before the seed was
# written. adb root restarts adbd, so it is asked for once the emulator being used is up, and the answer
# is checked rather than assumed.
adbt root >/dev/null 2>&1 || true
sleep 3
if ! adbt shell id 2>/dev/null | tr -d '\r' | grep -q 'uid=0'; then
  adbt root >/dev/null 2>&1 || true
  sleep 3
fi
adbt shell id 2>/dev/null | tr -d '\r' | grep -q 'uid=0' \
  || fail "adbd is not root on this image ($(adbt shell id 2>/dev/null | tr -d '\r' | head -1)), so the app's private files cannot be read and the seeded data cannot be checked"
adbt shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
adbt shell wm dismiss-keyguard >/dev/null 2>&1 || true

# A KNOWN START: no package, so no data left over from anything earlier in this job.
adbt uninstall "$PKG" >/dev/null 2>&1 || true
say "upgrade: install the reference $REF_SHA"
adbt install -r "$REF_APK" > "$SHOTS/upgrade-install-ref.txt" 2>&1 || { cat "$SHOTS/upgrade-install-ref.txt"; fail "the reference APK did not install"; }
got=$(install_sha) || true
[ "$got" = "$REF_SHA" ] || fail "the installed package is sha256 ${got:-unknown}, not the reference $REF_SHA, so nothing below would be about his build"

launch_and_wait ref
say "upgrade: seed the reference's own state with two taps"
adbt shell input tap 540 900 >/dev/null 2>&1 || true
sleep 2
adbt shell input tap 540 1400 >/dev/null 2>&1 || true
sleep 2
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
snapshot "$SHOTS/upgrade-seed.txt"
[ -s "$SHOTS/upgrade-seed.txt" ] || fail "the reference launch wrote nothing to files/, so there is no state to preserve and this phase would prove nothing (files/ listing: $(adbt shell "ls -l /data/data/$PKG/files/" 2>&1 | tr -d '\r' | tr '\n' ' '))"
say "upgrade: seeded $(grep -c . "$SHOTS/upgrade-seed.txt") file(s): $(cut -d' ' -f2- "$SHOTS/upgrade-seed.txt" | tr '\n' ' ')"

if [ "$EXPECT" = "loss" ]; then
  say "upgrade: CONTROL - clearing the app's data between the two installs on purpose"
  adbt shell pm clear "$PKG" > "$SHOTS/upgrade-clear.txt" 2>&1 || true
  cat "$SHOTS/upgrade-clear.txt"
fi

say "upgrade: install the candidate $NEW_SHA over it, no uninstall"
adbt install -r "$NEW_APK" > "$SHOTS/upgrade-install-new.txt" 2>&1 || { cat "$SHOTS/upgrade-install-new.txt"; fail "the candidate APK did not install over the reference, which is the upgrade this phase exists to test"; }
cat "$SHOTS/upgrade-install-new.txt"
got=$(install_sha) || true
[ "$got" = "$NEW_SHA" ] || fail "after the install over it the package is sha256 ${got:-unknown}, not the candidate $NEW_SHA, so the upgrade did not replace the build"

snapshot "$SHOTS/upgrade-after.txt"
judge "$EXPECT" "$SHOTS/upgrade-seed.txt" "$SHOTS/upgrade-after.txt" || exit 1
say "upgrade: after the install over it, files/ holds: $(adbt shell "ls -l /data/data/$PKG/files/" 2>&1 | tr -d '\r' | tr '\n' ' ')"

if [ "$EXPECT" = "loss" ]; then
  say "upgrade: control complete - the survival assertion fired as it must"
  echo "upgrade: control run, so the first-launch-after-upgrade check is not run here"
  exit 0
fi

launch_and_wait upgraded
say "upgrade: PASS - the build in his hands was seeded, the candidate installed over it, every seeded file survived with the same sha256, and the first launch after the upgrade drew"
