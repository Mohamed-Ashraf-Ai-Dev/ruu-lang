#!/bin/bash
# What the push job does once the emulator is up: say which image this is and whether it carries
# Google Play services, then - if an APK was given - install it, launch it, and report what is on
# screen and what the app said about its FCM token.
#
# This lives in a file, and the workflow calls it as one command, for the reason ci-device-run.sh
# does: android-emulator-runner runs each line of its `script:` input as its own `sh -c`, so a
# variable set on one line is gone on the next.
#
# Contract: OUT is the evidence directory; ADB is the adb to use (default "adb"); PUSH_APK is an
# APK to install, and PUSH_PKG its package (default dev.ruu.push). With no APK this script still
# answers the image and Play services question, which is the one that decides whether this image
# can ever produce an FCM token.
set -uo pipefail

out="${OUT:-$PWD/push-evidence}"
adb="${ADB:-adb}"
apk="${PUSH_APK:-}"
pkg="${PUSH_PKG:-dev.ruu.push}"
mkdir -p "$out"

say() { echo "[push] $*"; }

# ---------------------------------------------------------------------------------------------
# 1. Which image is this, exactly.
# ---------------------------------------------------------------------------------------------
# getprop is a device command, not a host one: run through adb. The first run of this job printed
# seven empty values because it called getprop on the runner, which says nothing about the image.
{
  for k in ro.build.flavor ro.product.name ro.product.device ro.build.version.release \
           ro.build.version.sdk ro.build.fingerprint ro.product.cpu.abilist \
           ro.build.tags ro.build.type; do
    echo "$k=$("$adb" shell getprop "$k" 2>/dev/null | tr -d '\r')"
  done
} >"$out/image.txt" 2>&1
say "image:"
sed 's/^/       /' "$out/image.txt"

# ---------------------------------------------------------------------------------------------
# 2. Does this image have Google Play services, and the Play Store?
#
# A system image is named for what it carries, but the name is a label and this is the fact: an
# image without com.google.android.gms can never mint an FCM token, whatever the app does, and one
# without com.android.vending cannot be signed into a Google account from the UI. Both are read
# here rather than assumed from `target: google_apis`.
# ---------------------------------------------------------------------------------------------
say "play services and store:"
"$adb" shell pm list packages 2>/dev/null | tr -d '\r' | sort >"$out/packages.txt"
{
  for p in com.google.android.gms com.android.vending com.google.android.gsf com.google.android.gms.location; do
    path=$("$adb" shell pm path "$p" 2>/dev/null | tr -d '\r' | head -1)
    if [ -n "$path" ]; then
      ver=$("$adb" shell dumpsys package "$p" 2>/dev/null | tr -d '\r' | sed -n 's/.*versionName=\([^ ]*\).*/\1/p' | head -1)
      code=$("$adb" shell dumpsys package "$p" 2>/dev/null | tr -d '\r' | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -1)
      echo "present $p versionName=${ver:-unknown} versionCode=${code:-unknown}"
    else
      echo "absent  $p"
    fi
  done
  echo "--- every gms package on the image:"
  grep -E '^package:com\.google\.android\.gms' "$out/packages.txt" | sed 's/^package://' | sort | head -40
  echo "--- every package matching firebase or fcm:"
  grep -iE 'firebase|fcm' "$out/packages.txt" | sed 's/^package://' | sort | head -20
} | tee "$out/play-services.txt" | sed 's/^/       /'

# The number a token depends on. com.google.android.gms is the Play services APK itself; if it is
# absent, the answer to "can this image mint a token" is no, and no amount of app code changes it.
if grep -q '^present com.google.android.gms ' "$out/play-services.txt"; then
  say "verdict: this image carries Google Play services"
else
  say "verdict: this image has NO Google Play services, so no FCM token can ever appear here"
fi

if [ -z "$apk" ]; then
  say "no APK was given, so only the image question is answered by this run"
  exit 0
fi

# Whether this image has a Google account at all. Firebase Installations registration is keyed on the
# app's API key, not on an account, but a refusal is a refusal: if the image carries no account the
# run should say so in the same breath as the token failure, so nobody spends a round blaming the
# project for something the image cannot do either way. Read only - nothing here signs anything in.
say "accounts on this image:"
{
  echo "--- pm list users"
  "$adb" shell pm list users 2>&1 | tr -d '\r'
  echo "--- dumpsys account (first 40 lines)"
  "$adb" shell dumpsys account 2>&1 | tr -d '\r' | head -40
} >"$out/accounts.txt" 2>&1
if grep -qiE 'Account \{[^}]*com\.google' "$out/accounts.txt"; then
  say "       a Google account is present"
  grep -iE 'Account \{[^}]*com\.google' "$out/accounts.txt" | head -5 | sed 's/^/       /'
else
  say "       NO Google account is signed in on this image"
fi

# The clock and the network, asked of the device rather than of the runner. A skewed clock makes the
# installation request a 401 that surfaces inside the app as AUTHENTICATION_FAILED, and a device with no
# working DNS looks exactly like an app that cannot register. Both are cheap to rule out and impossible
# to see from the app's own files.
say "clock and network, from the device:"
{
  echo "--- adb shell date"
  "$adb" shell date 2>&1 | tr -d '\r'
  echo "--- settings get global auto_time"
  "$adb" shell settings get global auto_time 2>&1 | tr -d '\r'
  echo "--- settings get global auto_time_zone"
  "$adb" shell settings get global auto_time_zone 2>&1 | tr -d '\r'
  echo "--- ping -c 2 8.8.8.8"
  "$adb" shell ping -c 2 -W 3 8.8.8.8 2>&1 | tr -d '\r'
  echo "--- ping -c 2 firebaseinstallations.googleapis.com (this is the DNS test)"
  "$adb" shell ping -c 2 -W 3 firebaseinstallations.googleapis.com 2>&1 | tr -d '\r'
  echo "--- getprop net.dns1"
  "$adb" shell getprop net.dns1 2>&1 | tr -d '\r'
} >"$out/clock-network.txt" 2>&1
sed 's/^/       /' "$out/clock-network.txt" | head -40
if grep -qE '2 (packets )?received|2 received' "$out/clock-network.txt"; then
  say "       the device reached the network"
else
  say "       THE DEVICE DID NOT REACH THE NETWORK on this run - a token failure here says nothing about the project"
fi

# Whether the device has egress at all, asked in the ways a shell can be wrong about. ICMP from the
# shell user can be blocked and `getprop net.dns1` is empty on every modern Android because DNS moved
# into netd per-network, so a failed ping proves little on its own. These ask the connectivity service
# for its own view, then try a real HTTP GET through the device's own stack if it has a tool for it.
say "connectivity, asked of the device:"
{
  echo "--- dumpsys connectivity: default network and validation"
  "$adb" shell dumpsys connectivity 2>&1 | tr -d '\r' | grep -iE 'NetworkAgentInfo|VALIDATED|default network' | head -20
  echo "--- settings get global airplane_mode_on"
  "$adb" shell settings get global airplane_mode_on 2>&1 | tr -d '\r'
  echo "--- cmd connectivity airplane-mode"
  "$adb" shell cmd connectivity airplane-mode 2>&1 | tr -d '\r'
  echo "--- wifi state"
  "$adb" shell dumpsys wifi 2>&1 | tr -d '\r' | grep -iE '^Wi-Fi is|current SSID|mNetworkInfo' | head -5
  echo "--- which curl wget toybox"
  "$adb" shell 'which curl wget toybox' 2>&1 | tr -d '\r'
  echo "--- a real HTTP GET through the device's own stack (toybox wget, else curl)"
  "$adb" shell 'if command -v wget >/dev/null 2>&1; then wget -O - -T 10 https://firebaseinstallations.googleapis.com/ 2>&1 | head -5; elif command -v curl >/dev/null 2>&1; then curl -s -m 10 -o /dev/null -w "curl http %{http_code}\n" https://firebaseinstallations.googleapis.com/ 2>&1 | head -5; else echo "no wget and no curl on this image, so no in-device HTTP probe is possible"; fi' 2>&1 | tr -d '\r'
} >"$out/connectivity.txt" 2>&1
sed 's/^/       /' "$out/connectivity.txt" | head -40
if grep -qiE 'VALIDATED' "$out/connectivity.txt"; then
  say "       the connectivity service reports a validated network"
elif grep -qE 'curl http [2-4][0-9][0-9]|HTTP/' "$out/connectivity.txt"; then
  say "       the device answered a real HTTP request, so it has egress even if the shell probes failed"
else
  say "       nothing in these probes shows the device reaching the internet"
fi

if [ ! -f "$apk" ]; then
  echo "::error::PUSH_APK is set to $apk, which does not exist"
  exit 2
fi

# ---------------------------------------------------------------------------------------------
# 3. Install, launch, and look.
# ---------------------------------------------------------------------------------------------
say "installing $(basename "$apk") ($(stat -c %s "$apk") bytes)"
if ! "$adb" install -r "$apk" >"$out/install.txt" 2>&1; then
  say "install failed:"
  sed 's/^/       /' "$out/install.txt"
  echo "::error::the APK did not install on this image, so nothing about the app was tested"
  exit 1
fi
sed 's/^/       /' "$out/install.txt"

# Start from nothing. Firebase Installations caches a failed registration on disk, so a project that
# has since been fixed can still look broken on a device that remembers the refusal. Clearing the
# app's data before the launch is what makes this run a test of the project as it is now.
"$adb" shell pm clear "$pkg" >"$out/clear.txt" 2>&1 || say "pm clear $pkg did not report success; the run may be reading a cached registration"
sed 's/^/       /' "$out/clear.txt"

# The permission the app asks for at startup. Granted here as well as asked for, because a dialog
# nobody taps in a headless run would otherwise leave the app waiting on a question.
"$adb" shell pm grant "$pkg" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || \
  say "POST_NOTIFICATIONS could not be granted up front; the app will ask, and nothing will tap it"

# The home screen before the launch, so the after-launch screenshot can be compared to it. A black
# screen and a crash to the launcher both look like "something is on screen" in a file listing;
# only a comparison says the app put its own pixels there.
"$adb" exec-out screencap >"$out/home.raw" 2>/dev/null || true

"$adb" logcat -c >/dev/null 2>&1 || true
say "launching $pkg"
if ! "$adb" shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >"$out/launch.txt" 2>&1; then
  say "monkey reported a failure launching it:"
  sed 's/^/       /' "$out/launch.txt"
fi
sleep 20

# What is actually resumed. "The app is up" is a claim about the window stack, not about a process
# existing: a crash to the launcher leaves the process gone and the launcher resumed.
"$adb" shell dumpsys activity activities 2>/dev/null | tr -d '\r' >"$out/activities.txt" || true
"$adb" shell dumpsys window 2>/dev/null | tr -d '\r' | grep -E 'mCurrentFocus|mFocusedApp' >"$out/focus.txt" || true
# The field names differ by API level and by whether the activity is an app's or the launcher's, so
# read the component off whichever line names the resumed or focused activity instead of matching one
# exact spelling. The raw lines go into the log too: a parse that finds nothing has to be checkable.
resumed=""
for key in topResumedActivity mResumedActivity ResumedActivity mFocusedApp; do
  line=$(grep -m1 "$key" "$out/activities.txt" 2>/dev/null || true)
  [ -n "$line" ] || continue
  comp=$(printf '%s' "$line" | grep -oE '[A-Za-z0-9_.]+/[A-Za-z0-9_.$]+' | head -1)
  say "$key: ${line#"${line%%[![:space:]]*}"}"
  [ -n "$comp" ] && { resumed=${comp%%/*}; break; }
done
if [ -z "$resumed" ]; then
  comp=$(grep -m1 -oE '[A-Za-z0-9_.]+/[A-Za-z0-9_.$]+' "$out/focus.txt" 2>/dev/null || true)
  [ -n "$comp" ] && resumed=${comp%%/*}
fi
say "resumed activity belongs to: ${resumed:-nothing}"

"$adb" exec-out screencap -p >"$out/after-launch.png" 2>/dev/null || true
"$adb" exec-out screencap >"$out/after-launch.raw" 2>/dev/null || true

# Is the screen blank, and is it different from the home screen? Both numbers, so a human reading
# the log can judge the same thing the verdict does.
python3 - "$out" <<'PY' | tee "$out/screen.txt" | sed 's/^/       /'
import struct, sys, os
out = sys.argv[1]
def read_raw(p):
    try:
        d = open(p, 'rb').read()
    except OSError:
        return None
    if len(d) < 16:
        return None
    w, h, fmt = struct.unpack('<III', d[:12])
    body = d[12:]
    if len(body) < w * h * 4:
        w, h, fmt = struct.unpack('<IIII', d[:16])
        body = d[16:]
    if w <= 0 or h <= 0 or len(body) < w * h * 4:
        return None
    return w, h, body
app = read_raw(os.path.join(out, 'after-launch.raw'))
home = read_raw(os.path.join(out, 'home.raw'))
if app is None:
    print('screen: the raw capture could not be read, so blankness is unknown')
    sys.exit(0)
w, h, body = app
n = w * h
px = body[:n * 4]
# Count distinct colours on a grid sample: a drawn screen has many, a blank one has one or two.
step = max(1, n // 20000)
cols = set()
nonblack = 0
sampled = 0
for i in range(0, n, step):
    o = i * 4
    r, g, b = px[o], px[o + 1], px[o + 2]
    cols.add((r, g, b))
    if r + g + b > 24:
        nonblack += 1
    sampled += 1
print('screen: %dx%d, %d distinct colours on %d sampled pixels, %.1f%% not black'
      % (w, h, len(cols), sampled, 100.0 * nonblack / max(1, sampled)))
diff = None
if home is not None and home[0] == w and home[1] == h:
    hpx = home[2][:n * 4]
    d = 0
    s = 0
    for i in range(0, n, step):
        o = i * 4
        if abs(px[o] - hpx[o]) + abs(px[o + 1] - hpx[o + 1]) + abs(px[o + 2] - hpx[o + 2]) > 24:
            d += 1
        s += 1
    diff = 100.0 * d / max(1, s)
    print('screen: %.1f%% of sampled pixels differ from the home screen before launch' % diff)
else:
    print('screen: no comparable home capture, so the difference is unknown')
blank = len(cols) <= 2 or (100.0 * nonblack / max(1, sampled)) < 1.0
same_as_home = diff is not None and diff < 1.0
if blank:
    print('verdict: the screen is blank')
elif same_as_home:
    print('verdict: the screen still shows the home screen, so the app is not on it')
else:
    print('verdict: the app drew its own screen')
PY

# The app's own record. This is the cheapest and most specific fact in the run: the file holds Play
# services' availability number, whether initializeApp returned or threw, and what getToken answered
# or threw, with the exception class and message. A screen can be stale; this cannot.
{
  echo "--- files/push_status.txt:"
  "$adb" shell run-as "$pkg" cat files/push_status.txt 2>&1 | tr -d '\r' | sed 's/^/    /' | head -40
  echo "--- files/push_error.txt:"
  "$adb" shell run-as "$pkg" cat files/push_error.txt 2>&1 | tr -d '\r' | sed 's/^/    /' | head -40
  echo "--- every file the app wrote:"
  "$adb" shell run-as "$pkg" ls -la files 2>&1 | tr -d '\r' | sed 's/^/    /' | head -40
} | tee "$out/app-record.txt" | sed 's/^/       /'

# What is written on the screen, in words. Two ways, because the two ways fail differently: the
# view hierarchy gives the exact text of a TextView with no OCR error, and OCR reads text the app
# drew onto a canvas, which the hierarchy cannot see at all. A screenshot someone has to interpret
# by eye is worth less than a line in this log that says which state the app is in.
"$adb" shell uiautomator dump /sdcard/push-ui.xml >/dev/null 2>&1 || true
"$adb" exec-out cat /sdcard/push-ui.xml >"$out/ui.xml" 2>/dev/null || true
python3 - "$out/ui.xml" >"$out/ui-text.txt" 2>/dev/null <<'PYTXT' || true
import re, sys
try:
    d = open(sys.argv[1], encoding='utf-8', errors='replace').read()
except OSError:
    sys.exit(0)
seen = []
for m in re.finditer(r'text="([^"]*)"', d):
    t = m.group(1).strip()
    if t and t not in seen:
        seen.append(t)
print(chr(10).join(seen))
PYTXT
if command -v tesseract >/dev/null 2>&1 && [ -s "$out/after-launch.png" ]; then
  tesseract "$out/after-launch.png" "$out/ocr" >/dev/null 2>&1 || true
  [ -f "$out/ocr.txt" ] && cp "$out/ocr.txt" "$out/screen-text.txt" || true
fi
{
  echo "--- text in the view hierarchy:"
  sed 's/^/    /' "$out/ui-text.txt" 2>/dev/null | head -40
  echo "--- text read off the screenshot (OCR):"
  sed 's/^/    /' "$out/screen-text.txt" 2>/dev/null | grep -v '^[[:space:]]*$' | head -40
} | tee "$out/screen-words.txt" | sed 's/^/       /'

# Which of the three states the app is in. The token is a long opaque string, "No token yet" is the
# app saying getToken never completed, and a crash record is the app reporting the previous run.
python3 - "$out" <<'PYSTATE' | tee "$out/screen-state.txt" | sed 's/^/       /'
import os, re, sys
out = sys.argv[1]
def read(name):
    try:
        return open(os.path.join(out, name), encoding='utf-8', errors='replace').read()
    except OSError:
        return ''
words = read('ui-text.txt') + chr(10) + read('screen-text.txt')
low = words.lower()
state = 'none of the three'
if re.search(r'no token yet', low):
    state = 'no token yet'
if re.search(r'\b(fatal|exception|crash|anr)\b', low):
    state = 'crash record'
for m in re.finditer(r'[A-Za-z0-9_:\-]{60,}', words):
    if not m.group(0).lower().startswith('http'):
        state = 'token shown'
        break
print('state: ' + state)
PYSTATE

# What the app itself said. The token question is answered by the app's own lines, not by a probe
# of our own: "No token yet, Firebase has not answered" is a statement about getToken, and the
# answer to whether it ever completed is in this log.
"$adb" logcat -d 2>/dev/null | tr -d '\r' >"$out/logcat.txt" || true
{
  echo "--- the library's own tags:"
  grep -E 'FirebaseApp|FirebaseMessaging|Firebase-Installations|FirebaseMessagingService|FirebaseInstanceId|FA-|Installations' "$out/logcat.txt" | head -80
  echo "--- every E-level line:"
  grep -E ' E ' "$out/logcat.txt" | head -60
  echo "--- lines mentioning a token, firebase, fcm or the package:"
  grep -iE 'firebase|fcm|token|google_services|google-services|GmsClient' "$out/logcat.txt" | head -60
  echo "--- the app's own tag, if it has one:"
  grep -iE "$pkg|ruu" "$out/logcat.txt" | grep -vE 'ActivityManager|PackageManager' | head -40
  echo "--- crashes:"
  grep -iE 'FATAL|AndroidRuntime|ANR in' "$out/logcat.txt" | head -20
} >"$out/app-said.txt" 2>&1
say "what the app said:"
sed 's/^/       /' "$out/app-said.txt" | head -60

# The Play services version the app is actually talking to, and whether the app's own service is
# bound. A service that never binds says the app's messaging component was not started at all,
# which is a different fault from a request that reached Play services and was refused.
{
  echo "--- dumpsys package com.google.android.gms (version):"
  "$adb" shell dumpsys package com.google.android.gms 2>/dev/null | tr -d '\r' | grep -E 'versionName|versionCode' | head -4
  echo "--- dumpsys activity services $pkg:"
  "$adb" shell dumpsys activity services "$pkg" 2>/dev/null | tr -d '\r' | head -60
  echo "--- accounts on the image:"
  "$adb" shell dumpsys account 2>/dev/null | tr -d '\r' | grep -iE 'Account \{|name=|type=' | head -10
} | tee "$out/gms-and-service.txt" | sed 's/^/       /'

# The permission state the app is working from.
"$adb" shell dumpsys package "$pkg" 2>/dev/null | tr -d '\r' | grep -E 'POST_NOTIFICATIONS|RECORD_AUDIO|granted=' | head -10 >"$out/perms.txt" || true
say "permissions:"
sed 's/^/       /' "$out/perms.txt"

# ---------------------------------------------------------------------------------------------
# 4. The assertion. Two things, and both have to hold: the activity is up, and the screen is the
# app's own rather than blank or the launcher's. These are the two ways this app failed on his
# phone today - a crash to the launcher, and a black screen - so they are what this checks.
# ---------------------------------------------------------------------------------------------
status=0
if [ "$resumed" != "$pkg" ]; then
  say "FAIL: the resumed activity belongs to '${resumed:-nothing}', not $pkg - the app is not on screen"
  status=1
else
  say "ok: $pkg is the resumed activity"
fi
if grep -q '^verdict: the app drew its own screen' "$out/screen.txt"; then
  say "ok: the screen is the app's own"
else
  say "FAIL: $(grep -h '^verdict:' "$out/screen.txt" | head -1)"
  status=1
fi

ls -la "$out" || true
exit "$status"
