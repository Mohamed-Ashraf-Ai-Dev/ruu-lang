#!/bin/bash
# What the CI device job does once the emulator is up: install the APK, launch it, run every device
# script in the tree, and collect evidence whatever happens.
#
# This lives in a file, and the workflow calls it as one command, because android-emulator-runner
# runs each line of its `script:` input as a separate `sh -c`. A shell variable set on one line is
# gone on the next: the first run of this job failed at `mkdir -p "$out/screenshots" "$out/files"`
# with "Permission denied", because $out had vanished and mkdir was asked to create /screenshots and
# /files at the filesystem root. Every line here runs in one shell, so the variables hold.
#
# Contract: DEVICE_APK and DEVICE_PKG name the artifact's APK and its package; OUT is the evidence
# directory. ADB, if set, is the adb to use (default "adb").
set -uo pipefail

out="${OUT:-$PWD/device-evidence}"
adb="${ADB:-adb}"
apk="${DEVICE_APK:-}"
pkg="${DEVICE_PKG:-}"

if [ -z "$apk" ] || [ -z "$pkg" ]; then
  echo "::error::DEVICE_APK and DEVICE_PKG must both be set"
  exit 2
fi
if [ ! -f "$apk" ]; then
  echo "::error::the APK $apk does not exist"
  exit 2
fi

mkdir -p "$out/screenshots" "$out/files" || {
  echo "::error::cannot create the evidence directory $out"
  exit 2
}

"$adb" wait-for-device
"$adb" root >/dev/null 2>&1 || true
"$adb" wait-for-device

echo "== installing $apk"
if ! "$adb" install -r "$apk"; then
  echo "::error::adb install failed for $apk"
  "$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || true
  exit 1
fi

# The emulator grants nothing by default, and a wrapper that answers "notify_denied" is telling the
# truth about the platform, not failing a test. Grant what the bridge script exercises and print each
# result: a grant that silently did nothing would look exactly like a product bug three lines later.
echo "== granting the runtime permissions the bridge script exercises"
for perm in android.permission.POST_NOTIFICATIONS android.permission.RECORD_AUDIO android.permission.CAMERA; do
  if "$adb" shell pm grant "$pkg" "$perm" 2>&1; then
    echo "granted $perm"
  else
    echo "::warning::pm grant $perm was refused (a permission the APK does not declare cannot be granted)"
  fi
done
"$adb" shell dumpsys package "$pkg" 2>/dev/null | grep -E "granted=true" | sed 's/^ */  /' | head -20 || true

# The APK arrives from the android-examples job, so the dex inside it is whatever that job built. If
# it is not the tree's wrapper dex, every wrapper assertion here is testing an older Java than the
# one in the repository, and the log should say so before the failures are read as product bugs.
echo "== wrapper dex: the APK's, against the tree's"
apkdex=$(unzip -p "$apk" classes.dex 2>/dev/null | sha256sum | cut -d' ' -f1)
if [ -f compiler/backend/apk/wrapper/classes.dex ]; then
  treedex=$(sha256sum compiler/backend/apk/wrapper/classes.dex | cut -d' ' -f1)
  echo "apk  classes.dex $apkdex"
  echo "tree classes.dex $treedex"
  if [ "$apkdex" != "$treedex" ]; then
    echo "::warning::the APK's classes.dex is not the tree's wrapper dex: wrapper assertions here test the APK's Java, not this tree's"
  fi
else
  echo "apk  classes.dex $apkdex (no tree dex to compare)"
fi

# What the platform thinks of the components in that APK. A service whose manifest declares
# android:permission can still be refused by JobScheduler if the parsed ServiceInfo carries no
# permission, and those two are different bugs with different fixes: this line is what tells them
# apart, so it goes into the evidence rather than being asked for again later.
echo "== the installed package's components, as the platform parsed them"
# grep on the device, not on the host: the whole `dumpsys package` redirected into a file came back
# cut short after the Activity Resolver Table (4 KB in run 47598421268), so the Package [...] section
# where the services live never arrived and the question this exists to answer went unanswered.
"$adb" shell "dumpsys package $pkg | grep -n -A6 -i 'RuuJobService\|JobService'" > "$out/dumpsys-jobservice.txt" 2>&1 || true
cat "$out/dumpsys-jobservice.txt" 2>/dev/null | head -20 || true
"$adb" shell "dumpsys package $pkg | grep -n -A2 'permission='" >> "$out/dumpsys-jobservice.txt" 2>&1 || true

echo "== launching $pkg"
if ! "$adb" shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; then
  act=$("$adb" shell cmd package resolve-activity --brief "$pkg" 2>/dev/null | tail -1 | tr -d '\r')
  if [ -n "$act" ]; then "$adb" shell am start -n "$act" >/dev/null 2>&1 || true; fi
fi
sleep 5
if [ -z "$("$adb" shell pidof "$pkg" 2>/dev/null | tr -d '\r')" ]; then
  echo "::error::$pkg is not running five seconds after launch: it either crashed or never started"
  "$adb" logcat -d | tail -200
  "$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || true
  "$adb" exec-out screencap -p > "$out/screenshots/launch-failed.png" 2>/dev/null || true
  exit 1
fi
"$adb" exec-out screencap -p > "$out/screenshots/after-launch.png" 2>/dev/null || true

# What the app has written so far, before any device script touches it. A missing file here is not a
# timing problem in a script: it is a file the wrapper never wrote, and the two look identical from
# an empty assertion.
echo "== the app's files/ right after launch"
"$adb" shell run-as "$pkg" ls -la files 2>&1 | head -30 || true

ran=0
failed=0
for s in tools/device-tests-bridge.sh tools/device-tests-lifecycle.sh; do
  if [ ! -f "$s" ]; then
    echo "SKIP $s (not in this tree)"
    echo "skipped $s: not in this tree" >> "$out/scripts.txt"
    continue
  fi
  ran=$((ran + 1))
  echo "== running $s"
  # The scripts' own contract is PACKAGE / OUT / ADB (tools/device-tests-bridge.sh documents it);
  # RUU_DEVICE_* is passed too so a script written against the job's naming also works. OUT points
  # into the evidence directory, so whatever a script writes lands in the artifact.
  PACKAGE="$pkg" OUT="$out" ADB="$adb" \
    RUU_DEVICE_PACKAGE="$pkg" RUU_DEVICE_APK="$apk" RUU_DEVICE_OUT="$out" \
    timeout 600 bash "$s" > "$out/$(basename "$s" .sh).log" 2>&1
  rc=$?
  cat "$out/$(basename "$s" .sh).log"
  # A script that ignored OUT and wrote ./device-evidence still gets its evidence into the artifact.
  if [ -d "device-evidence" ]; then
    cp -a "device-evidence/." "$out/" 2>/dev/null || true
  fi
  if [ "$rc" -eq 124 ]; then
    echo "::error::$s was still running after 600 seconds and was killed"
    echo "== last 60 lines of $s"
    tail -60 "$out/$(basename "$s" .sh).log"
    failed=$((failed + 1))
  elif [ "$rc" -ne 0 ]; then
    echo "::error::$s exited $rc; its last 60 lines follow, the whole log is in the artifact"
    echo "== last 60 lines of $s"
    tail -60 "$out/$(basename "$s" .sh).log"
    failed=$((failed + 1))
  else
    echo "PASS $s" >> "$out/scripts.txt"
  fi
done
if [ "$ran" -eq 0 ]; then
  echo "::warning::no device script exists in this tree yet (tools/device-tests-bridge.sh, tools/device-tests-lifecycle.sh): this run booted an emulator and asserted only that the app installs and stays running"
fi

echo "== the app's files/ after the scripts"
"$adb" shell run-as "$pkg" ls -la files 2>&1 | head -30 || true

echo "== collecting evidence"
"$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || echo "no logcat" > "$out/logcat.txt"
"$adb" exec-out screencap -p > "$out/screenshots/final.png" 2>/dev/null || true
"$adb" pull "/data/data/$pkg/files" "$out/files/" 2>/dev/null || \
  "$adb" exec-out run-as "$pkg" tar -cf - files > "$out/files.tar" 2>/dev/null || \
  echo "could not read /data/data/$pkg/files" > "$out/files/README.txt"
"$adb" shell dumpsys activity activities > "$out/activities.txt" 2>/dev/null || true
"$adb" shell pm list packages 2>/dev/null | grep -F "$pkg" > "$out/installed.txt" || true
ls -la "$out" "$out/screenshots" "$out/files" || true

if [ "$failed" -ne 0 ]; then
  echo "::error::$failed device script(s) failed; the evidence is in the device-tests-evidence artifact"
  exit 1
fi
