#!/bin/bash
# Masrofy on the emulator: install the release APK this run built, launch it, tap through every
# screen and screenshot each one.
#
# Coordinates are the app's own logical canvas. The program lays out on a 360-wide canvas whose
# height comes from the device aspect (main.ruu prints it as "masrofy surface WxH logical L"), and
# it scales touches by surface width, so every tap here is (logical x, logical y) times
# (surface width / 360). The canvas is 687 tall on a 1080x2063 fullscreen surface, not 780, which
# is why nothing below is a hardcoded device pixel: the first version of this script used
# 780-tall coordinates and tapped the wrong widgets on a 687-tall canvas.
set -uo pipefail

# emu-boot.sh puts the SDK tools on PATH for its own process only; a plain run step has neither
# adb nor the emulator on it, so resolve them here the same way that script does.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

HERE=$(cd "$(dirname "$0")" && pwd)
# The surface is created once and never destroyed in steady state: shared with the lifecycle proof
# so every drive carries the assertion (see surface-churn.sh for the run that made it necessary).
. "$HERE/surface-churn.sh"

PKG=com.moashraf.masrofy
SHOTS=${SHOTS:-shots}
APK=${APK:-}
mkdir -p "$SHOTS"

# A failure dumps the device log before it exits. The API 34 run lost the reason the app left the
# foreground because the only logcat copy was taken before it happened, and the artifact carried
# nothing that could say what the app did next.
fail() {
  echo "::error::$1"
  if [ -n "${SHOTS:-}" ] && command -v adb >/dev/null 2>&1; then
    adb logcat -d > "$SHOTS/logcat-failure.txt" 2>&1 || true
  fi
  exit 1
}

command -v adb >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"

size=$(adb shell wm size | tr -d '\r' | awk -F': ' '/Physical size/{print $2; exit}')
[ -n "$size" ] || fail "wm size printed nothing, so the tap scale is unknown"
SW=${size%x*}
S=$(( SW / 360 ))
[ "$S" -ge 1 ] || fail "surface width $size is narrower than the 360-wide logical canvas"
echo "surface $size: one logical pixel is $S surface pixels"

adb logcat -c || true
adb install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { cat "$SHOTS/install.txt"; fail "the APK did not install"; }
cat "$SHOTS/install.txt"

adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/launch.txt" 2>&1 \
  || { cat "$SHOTS/launch.txt"; fail "monkey could not launch $PKG"; }

# Wait for the app's own first frame, not for a sleep: the log line is the proof it drew.
i=0
until adb logcat -d | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 45 ] && fail "the app never logged a frame"
  sleep 1
done
echo "first frame after ~${i}s"

# The logical canvas height the app chose for this surface, straight from its own log.
LH=$(adb logcat -d | tr -d '\r' | sed -n 's/.*masrofy surface [0-9]*x[0-9]* logical \([0-9][0-9]*\).*/\1/p' | tail -1)
[ -n "$LH" ] || fail "the app did not print its logical canvas size"
echo "logical canvas 360x${LH}"

# Launch one of two. This is the install's first launch, so Android's dexopt for this APK runs
# underneath it and its boot_proc_ms carries that window. The log is set aside here, before
# anything else touches it, so the second launch is compared against its own record.
adb logcat -d > "$SHOTS/logcat-launch1.txt" 2>&1 || true
sleep 3

# Steady state: sixty seconds untouched, created 1 destroyed 0, frames still rising, insets applied
# once. The launch-1 record above is already set aside, so this does not touch its timing numbers.
assert_surface_stable "steady state" 60

# The app's surface is not the whole screen: on this AVD it sits at y=145 inside a 2340-tall
# screen (132px of it is below the surface), and the app maps a raw touch to its own canvas by
# subtracting that offset. Without it every tap landed 48 logical pixels high, which is why the
# first two runs produced screenshots one screen behind the tap: the tap meant for the seed
# button hit the feature list above it. The offset is in the app's own touch log line, so it is
# read from there rather than assumed: tap a corner first, then ask the app what it received.
# The probe has to land inside the surface (it starts 145px down, so a tap at y=2 never reaches
# the app), and on a spot with no handler: logical y=52 is above the app mark on the welcome screen.
# The probe taps, then waits for the app's own line instead of sleeping a fixed time, and taps again
# if the first tap landed before the loop was reading touches. A fixed sleep made this step fail at
# random on a build that had passed it: the app was up and its canvas logged, the probe had simply
# tapped too early. Six taps with ten seconds of looking each, then the logcat tail is printed so a
# real failure says what the app was doing.
# The number that matters is the SURFACE's screen origin, because the surface is what the app
# reads touches in. rootOnScreen happens to equal it on API 34, where the window sits below the
# status bar and the surface fills it, so reading the root was right there by coincidence. From
# API 35 the window is edge-to-edge (root at 0,0) and the surface still starts under the status
# bar, so rootOnScreen reads 0 and every tap landed 136 raw pixels, 45 logical pixels, high: the
# seed tap hit the feature list above the button and the following screenshots were the unchanged
# welcome screen. Read surfaceOnScreen; fall back to rootOnScreen only when the wrapper does not
# print a surface origin.
OFFY=
for attempt in 1 2 3 4 5 6; do
  adb shell input tap 540 300 >/dev/null || true
  look=0
  while [ "$look" -lt 10 ]; do
    touchline=$(adb logcat -d | tr -d '\r' | grep -o 'rootOnScreen=[^|]*' | tail -1)
    if [ -n "$touchline" ]; then
      OFFY=$(printf '%s' "$touchline" | sed -n 's/.*surfaceOnScreen=[0-9-]*, *\([0-9-][0-9-]*\).*/\1/p')
      if [ -z "$OFFY" ]; then
        OFFY=$(printf '%s' "$touchline" | sed -n 's/.*rootOnScreen=[0-9-]*, *\([0-9-][0-9-]*\).*/\1/p')
        [ -n "$OFFY" ] && echo "no surfaceOnScreen in the touch line, using the root origin: ${touchline}"
      fi
      [ -n "$OFFY" ] && break
    fi
    sleep 1
    look=$((look + 1))
  done
  [ -n "$OFFY" ] && break
  echo "no touch line after tap $attempt; the app may still be starting"
done
if [ -z "$OFFY" ]; then
  echo '--- last app lines ---'
  adb logcat -d | tr -d '\r' | grep -i 'masrofy' | tail -20 || true
  fail "the app never logged where its surface sits on screen"
fi
echo "surface offset on screen: y=${OFFY}"
echo "first touch line: ${touchline:-none}"

# Layout, in logical pixels, from state.ruu. Every value that depends on the canvas height is
# derived from LH here rather than assumed to be the 780 of the host renderer.
FAB_X=44;  FAB_Y=$(( LH - 112 ))          # fab_rect: pad+28, tab_y-72+28
TAB_Y=$(( LH - 34 ))                       # tab_y + tab_h/2
# keypad_rect and chip_rect scale with the canvas height (state.ruu), so derive them here too
K=$(( LH * 1000 / 780 ))
CHIP_Y=$(( 178 * K / 1000 + (46 * K / 1000) / 2 ))   # first row of category chips
KEY_TOP=$(( 296 * K / 1000 ))
KEY_H=$(( 56 * K / 1000 ))
KEY_ROW=$(( KEY_H + 14 * K / 1000 ))                  # row pitch
KEY_Y0=$(( KEY_TOP + KEY_H / 2 ))                     # row 0 centre
SAVE_Y=$(( LH - 156 ))                     # save_rect centre
DELETE_Y=$(( LH - 72 ))                    # delete button centre
SEED_Y=$(( 540 * (LH * 1000 / 780) / 1000 + 31 ))   # welcome(): the button scales with the canvas

tap() { adb shell input tap $(( $1 * S )) $(( $2 * S + OFFY )) >/dev/null || true; sleep "${3:-2}"; }
# The app repaints at roughly 1.4s a frame on this emulator, so a fixed sleep either wastes
# minutes or catches a screen mid-transition. Wait until two screencaps 2s apart are identical:
# that is the app saying it has finished drawing.
settle() {
  local i=0 prev cur
  adb exec-out screencap -p > /tmp/settle_a.png 2>/dev/null || true
  prev=$(shasum /tmp/settle_a.png | cut -d" " -f1)
  while [ "$i" -lt 20 ]; do
    sleep 2
    adb exec-out screencap -p > /tmp/settle_b.png 2>/dev/null || true
    cur=$(shasum /tmp/settle_b.png | cut -d" " -f1)
    [ "$cur" = "$prev" ] && { echo "settled after ~$(( (i + 1) * 2 ))s"; return 0; }
    prev=$cur
    i=$(( i + 1 ))
  done
  echo "::warning::the screen was still changing after 40s"
}

# The screen the app itself says it painted last, from its own perf line. This is the app's own answer,
# not a proxy: a tap that acted changes it, and a tap that did not leaves it alone.
app_screen() {
  adb logcat -d 2>/dev/null | tr -d '\r' | grep -o 'masrofy perf .* screen [0-9][0-9]*$' | tail -1 | sed 's/.* screen //'
}

# The package holding the foreground window, or empty when the system will not say.
foreground_pkg() {
  adb shell dumpsys window 2>/dev/null | tr -d '\r' \
    | sed -n 's/.*mCurrentFocus=Window{[^}]* \([A-Za-z0-9._]*\)\/[^}]*}.*/\1/p' | head -1
}

# Resident memory of the app in kB, or empty.
app_rss_kb() {
  adb shell dumpsys meminfo "$PKG" 2>/dev/null | tr -d '\r' | awk '/TOTAL/ {print $2; exit}'
}

# Two steps of the walk that produce the same picture: the later one proved nothing. Run 48491086872 is
# the case this exists for - 08_home_light, 09_detail, 10_detail_confirm, 11_home_after_delete, 12_relaunch
# and 13_resume all came back as md5 1b98f97b079befa0f51fec0fd3b6bda3, and nothing in the run said so. A
# walk that counts the same picture twice is not a walk. Leaving the app and coming back to the screen it
# left IS the same picture on purpose, so those two steps are the one named exception, and the exception
# says so out loud instead of passing quietly.
SHOT_MD5=""
SHOT_SCREEN=""
# The screen the app reported when a shot was taken, by name, so the leave-and-come-back exception can
# say which screen it came back to instead of assuming it came back at all.
shot_screen_of() { printf '%s' "$SHOT_SCREEN" | awk -v n="$1" '$1==n {print $2; exit}'; }
shot_dup_check() { # name md5
  local prev before now
  prev=$(printf '%s' "$SHOT_MD5" | awk -v h="$2" '$2==h {print $1; exit}')
  if [ -n "$prev" ]; then
    case "$1:$prev" in
      12_relaunch:08_home_light|13_resume:08_home_light|13_resume:12_relaunch|12_relaunch:13_resume|13_resume:11_home_after_delete|12_relaunch:11_home_after_delete)
        # Leaving the app and coming back to the screen it left IS the same picture on purpose, so this
        # is the one named exception - and it only stands when the app itself says it returned to the
        # screen it left. Run 48498496562 is the case: 13_resume matched 11_home_after_delete on API 30,
        # where coming back to the home list redraws the same pixels, and the old exception list did not
        # cover that pair, so a correct resume failed. A resume that came back to a DIFFERENT screen and
        # drew the same pixels still fails here.
        before=$(shot_screen_of "$prev")
        now=$(app_screen)
        if [ -z "$before" ] || [ -z "$now" ] || [ "$now" != "$before" ]; then
          fail "screenshot $1 is byte-identical to $prev and the app reports screen '${now:-nothing}' where it reported '${before:-nothing}' for $prev: the leave-and-come-back exception only stands when the app says it returned to the same screen"
        fi
        echo "--- $1 is the same picture as $prev because the app came back to screen $now, the screen it left"
        return 0;;
    esac
    fail "screenshot $1 is byte-identical to $prev (md5 $2): that step proved nothing, and a walk that counts one picture as two screens is exactly what this check exists to refuse"
  fi
  SHOT_MD5="$SHOT_MD5$1 $2
"
  SHOT_SCREEN="$SHOT_SCREEN$1 $(app_screen)
"
}

shot() {
  settle
  # Prove the app is what is on screen before capturing it. A run that screenshots the launcher
  # (because the app was killed, or a tap left it) otherwise looks like a passing run whose
  # pictures are wrong, and the pictures are the evidence the whole run exists to produce.
  fg=$(foreground_pkg)
  [ "$fg" = "$PKG" ] || fail "screenshot $1 would capture '$fg', not $PKG: the app is not in the foreground"
  adb exec-out screencap -p > "$SHOTS/$1.png" || true
  bytes=$(wc -c < "$SHOTS/$1.png" 2>/dev/null || echo 0)
  [ "$bytes" -gt 20000 ] || fail "screenshot $1 is $bytes bytes: nothing was drawn"
  rss=$(app_rss_kb)
  echo "shot $1: $bytes bytes, rss ${rss:-?} kB"
  shot_dup_check "$1" "$(shasum "$SHOTS/$1.png" | cut -d' ' -f1)"
  # A drawing app that grows frame after frame ends up killed by the kernel, which on a phone is a
  # crash the user sees. Record the number every screenshot and refuse a run that grew past a
  # budget a drawing app has no business crossing.
  if [ -n "$rss" ] && [ "$rss" -gt 400000 ]; then
    fail "the app is at ${rss} kB resident by screenshot $1: it is leaking, not just drawing"
  fi
}

shot 01_welcome
tap 180 "$SEED_Y" 12      # ابدأ ببيانات تجريبية: seed data and open the home screen
# The tap has to have landed, and the app says so itself: it names the screen it painted, and the
# home screen is 0. Without this check a tap that missed looked exactly like an app that froze,
# because every later screenshot was simply the same screen again and only the scroll guard
# noticed. A miss now names the coordinates it sent and prints what the app was doing.
i=0
until adb logcat -d | grep -q 'masrofy perf .* screen 0$'; do
  i=$(( i + 1 ))
  if [ "$i" -ge 10 ]; then
    echo "the seed tap missed: logical (180,${SEED_Y}) is raw ($(( 180 * S )),$(( SEED_Y * S + OFFY ))), surface offset ${OFFY}"
    adb logcat -d | tr -d '\r' | grep -E 'ruu.*(touch: (window|surface)|masrofy perf|masrofy tap ms)' | tail -12 || true
    fail "the seed tap did not reach the button: no frame on screen 0 within 10s"
  fi
  sleep 1
done
echo "seed tap landed: the app painted screen 0 after ${i}s"

shot 02_home

# The floating + button covers the bottom-right of the list, so the list has to be able to scroll
# its last row clear of it (state::list_pad_bottom). Swipe to the end of the list and screenshot it:
# the last row must be fully visible with no text under the button.
SWIPE_UP_FROM=$(( (LH - 200) * S + OFFY ))
SWIPE_UP_TO=$(( 420 * S + OFFY ))
k=0
while [ "$k" -lt 5 ]; do
  adb shell input swipe 540 "$SWIPE_UP_FROM" 540 "$SWIPE_UP_TO" 300 >/dev/null 2>&1 || true
  sleep 2
  k=$(( k + 1 ))
done
shot 02b_home_scroll_end
if [ "$(shasum "$SHOTS/02_home.png" | cut -d' ' -f1)" = "$(shasum "$SHOTS/02b_home_scroll_end.png" | cut -d' ' -f1)" ]; then
  fail "the list did not scroll: 02b is identical to 02_home"
fi
# back to the top, so the taps below land on the widgets they name
k=0
while [ "$k" -lt 6 ]; do
  adb shell input swipe 540 "$SWIPE_UP_TO" 540 "$SWIPE_UP_FROM" 300 >/dev/null 2>&1 || true
  sleep 2
  k=$(( k + 1 ))
done
settle

tap "$FAB_X" "$FAB_Y" 12  # the + button
tap 66 "$KEY_Y0" 1       # 1
tap 66 $(( KEY_Y0 + 2 * KEY_ROW )) 1   # 7
tap 180 $(( KEY_Y0 + KEY_ROW )) 1      # 5
tap 180 "$CHIP_Y" 1.5    # مواصلات chip
shot 03_add
tap 180 "$SAVE_Y" 12      # حفظ
shot 04_home_added
tap 180 "$TAB_Y" 12       # tab: الإحصائيات
shot 05_stats
tap 60 "$TAB_Y" 12        # tab: الإعدادات
shot 06_settings
tap 180 128 12            # المظهر الداكن
shot 07_settings_light
tap 300 "$TAB_Y" 12       # tab: الرئيسية
shot 08_home_light
# The first row of the list, tapped where the app draws it. Rows start at logical y=384 and are 64 tall
# (state::list_y, state::row_h) on every canvas, so row 0 owns y 384..440. Run 48491086872 tapped logical
# (180,412): the touch reached the app ("touch: surface got action=0"), the program consumed it ("masrofy
# tap ms"), and the app stayed on screen 0 for the rest of the run. The cause was in the app: the list's
# down handler claimed every press inside the viewport as a drag, and the up returned from the drag branch,
# so the row hit test never ran. Fixed in state.ruu - a press that moves less than state::tap_slop() is a
# tap. Two points at opposite ends of row 0 are tapped here and each must land on the detail screen: a row
# that answers at one y only is still broken. The screen number is the app's own answer from its perf line.
row_tap() {
  tap 180 "$1" 1
  sleep 2
  local got
  got=$(app_screen)
  [ "$got" = "4" ] || fail "a tap at logical (180,$1), inside the first row's band (384..440), left the app on screen $got instead of the detail screen 4"
  echo "--- PASS the first row opened from logical (180,$1): the app says screen 4"
}
row_tap 388
tap 36 32 12              # the back arrow on the detail screen, back to the list
sleep 1
row_tap 428
shot 09_detail
tap 180 "$DELETE_Y" 12    # حذف الحركة, the first press asks to confirm
shot 10_detail_confirm
tap 180 "$DELETE_Y" 12    # the second press deletes it
shot 11_home_after_delete

# Background and resume. A phone user leaves an app and comes back to it constantly, and this is
# the one path here where the surface is destroyed and rebuilt at the same size, which is what the
# framebuffer reuse exists for. The app logs surface_regen with the cost of the canvas call, so the
# difference between keeping the buffer and reallocating it is measured rather than assumed.
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 4
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/resume.txt" 2>&1 \
  || { cat "$SHOTS/resume.txt"; fail "monkey could not bring $PKG back"; }
i=0
until adb logcat -d | grep -q 'masrofy surface_regen'; do
  i=$(( i + 1 ))
  [ "$i" -ge 20 ] && break
  sleep 1
done
echo "back in the foreground after ~${i}s"
shot 13_resume

# Launch two of two: the same install, launched again in the same run. Nothing dexopts this time,
# so the gap between the two launches is the install-time compilation window measured rather than
# argued, and it is also a second launch of the same APK, which is the closest this rig gets to the
# background-and-resume path a canvas reuse would pay off on.
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
sleep 2
# Everything the run did up to here, taps included, is saved before the buffer is cleared for the
# second launch. Without this the clear takes the whole drive's evidence with it.
adb logcat -d > "$SHOTS/logcat-drive.txt" 2>&1 || true
adb logcat -c >/dev/null 2>&1 || true
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/launch2.txt" 2>&1 \
  || { cat "$SHOTS/launch2.txt"; fail "monkey could not launch $PKG a second time"; }
i=0
until adb logcat -d | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 45 ] && fail "the app never logged a frame on its second launch"
  sleep 1
done
echo "second launch drew after ~${i}s"
shot 12_relaunch
adb logcat -d > "$SHOTS/logcat-launch2.txt" 2>&1 || true

adb shell dumpsys package "$PKG" | tr -d '\r' | grep -E 'versionName|primaryCpuAbi|firstInstallTime' > "$SHOTS/package.txt" 2>&1 || true
echo "abilist: $(adb shell getprop ro.product.cpu.abilist | tr -d '\r')" >> "$SHOTS/package.txt"
cat "$SHOTS/logcat-launch1.txt" "$SHOTS/logcat-drive.txt" "$SHOTS/logcat-launch2.txt" > "$SHOTS/logcat.txt" 2>/dev/null || true
grep -i masrofy "$SHOTS/logcat.txt" > "$SHOTS/app-log.txt" || true
cat "$SHOTS/app-log.txt"

# The cold-start number that counts: from the launcher intent to the app's first swapped frame.
# "Displayed" is the window appearing, which ends before the app has drawn anything (it logged
# 1.5 s where the first frame came at 3.2 s), so it is printed as "window appears", not as start-up.
for n in 1 2; do
python3 - "$SHOTS/logcat-launch$n.txt" <<'PYEOF' | tee "$SHOTS/startup$n.txt"
import re, sys
t = open(sys.argv[1], errors="replace").read()
def ts(s):
    h, m, x = s.split(":"); return int(h) * 3600 + int(m) * 60 + float(x)
def at(p):
    m = re.search(r"(\d\d:\d\d:\d\d\.\d+).*" + p, t)
    return ts(m.group(1)) if m else None
st = at(r"ActivityTaskManager: START u0.*masrofy")
m0 = at(r"stage t0")
sw = at(r"first_frame swapped")
d = re.search(r"Displayed com\.moashraf\S+: \+(?:(\d+)s)?(\d+)ms", t)
if st and m0 and sw:
    bp = re.search(r"open_ms (\d+)", t)
    pc = re.search(r"boot_proc_ms (\d+)", t)
    print("masrofy startup: start_to_main_ms %d start_to_first_swap_ms %d window_appears_ms %s open_ms %s" % ((m0 - st) * 1000, (sw - st) * 1000, (int(d.group(1) or 0) * 1000 + int(d.group(2))) if d else "n/a", bp.group(1) if bp else "n/a"))
else:
    print("masrofy startup: could not find the START / t0 / first_frame swapped lines")
PYEOF
done

grep -q 'masrofy font_ok true' "$SHOTS/app-log.txt" || fail "the Amiri font did not load in the app"
grep -q 'masrofy surface_hash' "$SHOTS/app-log.txt" || fail "the app never read back its own surface"
echo "masrofy ran and drew every screen"
