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
# RULES A CASE HERE FOLLOWS, both written after a green case measured nothing:
#   - Anchor on the value the app prints, never on a proxy for it. A logcat line count is not "what
#     arrived since": run 48628501419 waited for a surface_regen line past a marked line number, the app
#     logged it 0.4 s later, the buffer still held it when the case gave up 25 s after that, and the case
#     timed out. Grepping the buffer for any surface_regen line is not "did the resume happen" either: the
#     launch logs one, so that case reported the app back in the foreground after 0 s whatever it did. The
#     generation number and the surface size are what the app prints, so they are what a case waits for.
#   - A refusal for the right reason is a run lost, not a wrong number. The resize case scrolls the list
#     once at the old size before resizing because the app draws only on input and the summary refuses a
#     change with fewer than three frames before it: there would be nothing to price the change against.
#     Do not remove that scroll as unnecessary.
set -uo pipefail

# emu-boot.sh puts the SDK tools on PATH for its own process only; a plain run step has neither
# adb nor the emulator on it, so resolve them here the same way that script does.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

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
  # A failing run carries the resent-tap count too: the number says how much the emulator's input service
  # was dropping at the moment it failed, which is the first thing to rule out when a tap looks ignored.
  echo "taps the system did not deliver and the drive resent, at the point of failure: ${RETRIED_TAPS:-0}"
  if [ -n "${SHOTS:-}" ] && command -v adbt >/dev/null 2>&1; then
    adbt logcat -d > "$SHOTS/logcat-failure.txt" 2>&1 || true
  fi
  exit 1
}

command -v adbt >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"

size=$(adbt shell wm size | tr -d '\r' | awk -F': ' '/Physical size/{print $2; exit}')
[ -n "$size" ] || fail "wm size printed nothing, so the tap scale is unknown"
SW=${size%x*}
S=$(( SW / 360 ))
[ "$S" -ge 1 ] || fail "surface width $size is narrower than the 360-wide logical canvas"
echo "surface $size: one logical pixel is $S surface pixels"

sc_quiet_log
adbt install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { cat "$SHOTS/install.txt"; fail "the APK did not install"; }
cat "$SHOTS/install.txt"

adbt shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/launch.txt" 2>&1 \
  || { cat "$SHOTS/launch.txt"; fail "monkey could not launch $PKG"; }

# Wait for the app's own first frame, not for a sleep: the log line is the proof it drew.
i=0
until adbt logcat -d | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 45 ] && fail "the app never logged a frame"
  sleep 1
done
echo "first frame after ~${i}s"

# The logical canvas height the app chose for this surface, straight from its own log.
LH=$(adbt logcat -d | tr -d '\r' | sed -n 's/.*masrofy surface [0-9]*x[0-9]* logical \([0-9][0-9]*\).*/\1/p' | tail -1)
[ -n "$LH" ] || fail "the app did not print its logical canvas size"
echo "logical canvas 360x${LH}"

# Launch one of two. This is the install's first launch, so Android's dexopt for this APK runs
# underneath it and its boot_proc_ms carries that window. The log is set aside here, before
# anything else touches it, so the second launch is compared against its own record.
adbt logcat -d > "$SHOTS/logcat-launch1.txt" 2>&1 || true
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
  adbt shell input tap 540 300 >/dev/null || true
  look=0
  while [ "$look" -lt 10 ]; do
    touchline=$(adbt logcat -d | tr -d '\r' | grep -o 'rootOnScreen=[^|]*' | tail -1)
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
  adbt logcat -d | tr -d '\r' | grep -i 'masrofy' | tail -20 || true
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

tap() { adbt shell input tap $(( $1 * S )) $(( $2 * S + OFFY )) >/dev/null || true; sleep "${3:-2}"; }
# The app repaints at roughly 1.4s a frame on this emulator, so a fixed sleep either wastes
# minutes or catches a screen mid-transition. Wait until two screencaps 2s apart are identical:
# that is the app saying it has finished drawing.
settle() {
  local i=0 prev cur
  adbt exec-out screencap -p > /tmp/settle_a.png 2>/dev/null || true
  prev=$(shasum /tmp/settle_a.png | cut -d" " -f1)
  while [ "$i" -lt 20 ]; do
    sleep 2
    adbt exec-out screencap -p > /tmp/settle_b.png 2>/dev/null || true
    cur=$(shasum /tmp/settle_b.png | cut -d" " -f1)
    [ "$cur" = "$prev" ] && { echo "settled after ~$(( (i + 1) * 2 ))s"; return 0; }
    prev=$cur
    i=$(( i + 1 ))
  done
  echo "::warning::the screen was still changing after 40s"
}

# The screen the app itself says it painted last, from its own perf line. This is the app's own answer,
# not a proxy: a tap that acted changes it, and a tap that did not leaves it alone.
touch_lines() { adbt logcat -d 2>/dev/null | tr -d '\r' | grep -c 'touch: window raw='; }

app_mk() {
  adbt logcat -d 2>/dev/null | tr -d '\r' | grep -o 'masrofy perf .* mk [0-9][0-9]*' | tail -1 | sed 's/.* mk //'
}

device_ym() {
  adbt shell date +%Y%m 2>/dev/null | tr -d '\r' | tr -d ' '
}

app_screen() {
  adbt logcat -d 2>/dev/null | tr -d '\r' | grep -o 'masrofy perf .* screen [0-9][0-9]*$' | tail -1 | sed 's/.* screen //'
}

# The package holding the foreground window, or empty when the system will not say.
foreground_pkg() {
  adbt shell dumpsys window 2>/dev/null | tr -d '\r' \
    | sed -n 's/.*mCurrentFocus=Window{[^}]* \([A-Za-z0-9._]*\)\/[^}]*}.*/\1/p' | head -1
}

# Resident memory of the app in kB, or empty.
app_rss_kb() {
  adbt shell dumpsys meminfo "$PKG" 2>/dev/null | tr -d '\r' | awk '/TOTAL/ {print $2; exit}'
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
      12_relaunch:08_home_light|13_resume:08_home_light|13_resume:12_relaunch|12_relaunch:13_resume|13_resume:11_home_after_delete|12_relaunch:11_home_after_delete|13c_back_upright:11_home_after_delete|13e_back_after_taller:13c_back_upright|13e_back_after_taller:11_home_after_delete)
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
        # 13c_back_upright is the resize round trip: the display was set to 720x1600 and reset, so the app
        # is back at the size and on the screen it left, and the picture MUST be identical. Identity is
        # the assertion for that step, not a failure of it: it says the round trip lost nothing.
        # 13e_back_after_taller is the same claim for the height-only round trip (1080x2400 and reset),
        # so it lands on the same picture again. That pair was refused as a duplicate on runs 48639479957
        # and 48639740372 - a refusal for the wrong reason: two surface changes in a row, each returning
        # the app to the same screen at the same size, is exactly what those two shots exist to show.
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
  adbt exec-out screencap -p > "$SHOTS/$1.png" || true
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

# The A/B, as a function so it can run without the screen walk. It is a measurement of frames, not a
# walk: a build older than an instrument the walk asserts on (bb19ab0f predates the pre-main print)
# can still be measured for its frames this way, and the walk's assertions stay exactly as they are
# instead of being relaxed for that build's sake.
ab_two_builds() {
  local label apk
  ab_install() { # label, apk
    adbt uninstall "$PKG" >/dev/null 2>&1 || true
    adbt install -r "$2" > "$SHOTS/ab-install-$1.txt" 2>&1 \
      || fail "the A/B could not install $2 as $1: $(cat "$SHOTS/ab-install-$1.txt")"
  }
  ab_drive() { # label
    local lab=$1
    adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
    adbt logcat -c >/dev/null 2>&1 || true
    adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/ab-start-$lab.txt" 2>&1 \
      || fail "the A/B could not launch $lab"
    i=0
    until adbt logcat -d | grep -q 'masrofy perf '; do
      i=$(( i + 1 ))
      [ "$i" -ge 40 ] && fail "the A/B launch of $lab drew no frame in 40 s"
      sleep 1
    done
    sleep 2
    tap 180 "$SEED_Y" 12       # the same seed tap the walk uses, on the welcome screen
    sleep 1
    tap 300 "$TAB_Y" 12        # home
    sleep 6                    # a dwell long enough to take a median on one screen
    tap 180 "$TAB_Y" 12        # the chart
    sleep 6
    adbt logcat -d > "$SHOTS/ab-$lab.txt" 2>&1 || true
  }
  ab_install A "$APK";        ab_drive A
  ab_install B "$SECOND_APK"; ab_drive B
  ab_install B "$SECOND_APK"; ab_drive B2
  ab_install A "$APK";        ab_drive A2
  python3 - "$SHOTS" <<'PYEOF' | tee "$SHOTS/ab.txt"
import re, statistics as st, sys, os
shots = sys.argv[1]
def read(p):
    rows, srf = [], None
    for line in open(p, errors="replace"):
        m = re.search(r"masrofy perf input \d+ paint (\d+) blit (\d+) frame (\d+).* screen (\d+)\s*$", line)
        if m:
            rows.append((int(m.group(1)), int(m.group(2)), int(m.group(4))))
        s = re.search(r"masrofy surface (\d+x\d+) logical (\d+)", line)
        if s:
            srf = "%s logical %s" % (s.group(1), s.group(2))
    return rows, srf
print("A/B, one run, one emulator, both builds driven with the same taps in the order A B B A:")
for lab in ("A", "B", "B2", "A2"):
    p = os.path.join(shots, "ab-%s.txt" % lab)
    if not os.path.exists(p):
        print("  %-2s MISSING %s, so this reading says nothing" % (lab, p))
        continue
    rows, srf = read(p)
    parts = []
    for scr in (0, 1):
        paint = [a for a, b, s in rows if s == scr]
        blit = [b for a, b, s in rows if s == scr]
        tot = [a + b for a, b, s in rows if s == scr]
        if not tot:
            parts.append("screen %d n=0 n/a" % scr)
            continue
        # Paint and blit are printed apart, not only summed: on run 48607314025 the sum was 82 ms on
        # both builds on the home screen while the paint under it had moved 4 ms, so a summary that
        # prints only the sum rounds a real change away and the next reader concludes nothing changed.
        parts.append("screen %d n=%d median paint %d blit %d sum %d" % (
            scr, len(tot), int(st.median(paint)), int(st.median(blit)), int(st.median(tot))))
    print("  %-2s surface %s | %s" % (lab, srf or "n/a", " | ".join(parts)))
PYEOF
}

# A/B only: two builds, no screen walk.
if [ -n "${AB_ONLY:-}" ]; then
  ab_two_builds
  echo "A/B only: two builds driven through the same taps in the order A B B A, no screen walk"
  exit 0
fi

shot 01_welcome
tap 180 "$SEED_Y" 12      # ابدأ ببيانات تجريبية: seed data and open the home screen
# The tap has to have landed, and the app says so itself: it names the screen it painted, and the
# home screen is 0. Without this check a tap that missed looked exactly like an app that froze,
# because every later screenshot was simply the same screen again and only the scroll guard
# noticed. A miss now names the coordinates it sent and prints what the app was doing.
i=0
until adbt logcat -d | grep -q 'masrofy perf .* screen 0$'; do
  i=$(( i + 1 ))
  if [ "$i" -ge 10 ]; then
    echo "the seed tap missed: logical (180,${SEED_Y}) is raw ($(( 180 * S )),$(( SEED_Y * S + OFFY ))), surface offset ${OFFY}"
    adbt logcat -d | tr -d '\r' | grep -E 'ruu.*(touch: (window|surface)|masrofy perf|masrofy tap ms)' | tail -12 || true
    fail "the seed tap did not reach the button: no frame on screen 0 within 10s"
  fi
  sleep 1
done
echo "seed tap landed: the app painted screen 0 after ${i}s"

# The pre-main block, split. Everything between the activity starting and the program's first statement
# is the largest single item of the first frame on this rig (659 and 840 ms on the two delivered-build
# launches, 3,442 ms on the 16 KB image), and until now it was one number with nothing inside it. The
# wrapper now stamps three points on its own clock and the app subtracts them; the four segments must
# add up to the total the app reports, or the split does not account for the block it claims to split.
pm=$(adbt logcat -d | tr -d '\r' | grep -o 'masrofy premain wrapper_ms [0-9]* lib_ms [0-9]* thread_ms [0-9]* entry_ms [0-9]* total_ms [0-9]* open_ms [0-9]* rest_ms -\?[0-9]*' | head -1)
if [ -z "$pm" ]; then
  bad=$(adbt logcat -d | tr -d '\r' | grep -o 'masrofy premain unavailable.*' | head -1)
  fail "the app printed no pre-main split${bad:+ (it said: $bad)}: without it the largest block of the first frame is a single number again"
fi
echo "$pm"
pm_w=$(echo "$pm" | sed -n 's/.*wrapper_ms \([0-9]*\).*/\1/p')
pm_l=$(echo "$pm" | sed -n 's/.*lib_ms \([0-9]*\).*/\1/p')
pm_t=$(echo "$pm" | sed -n 's/.*thread_ms \([0-9]*\).*/\1/p')
pm_e=$(echo "$pm" | sed -n 's/.*entry_ms \([0-9]*\).*/\1/p')
pm_all=$(echo "$pm" | sed -n 's/.*total_ms \([0-9]*\).*/\1/p')
pm_open=$(echo "$pm" | sed -n 's/.*open_ms \([0-9]*\).*/\1/p')
pm_rest=$(echo "$pm" | sed -n 's/.*rest_ms \(-\?[0-9]*\).*/\1/p')
pm_sum=$(( pm_w + pm_l + pm_t + pm_e ))
[ "$pm_sum" = "$pm_all" ] || fail "the pre-main segments add up to ${pm_sum} ms but the app reports the block as ${pm_all} ms: the split does not account for the block it claims to split"
[ "${pm_rest:--1}" -ge 0 ] || fail "open_ms ${pm_open} minus the pre-main block ${pm_all} is ${pm_rest} ms: a negative remainder means the wrapper's clock and the app's first swap are not on the same origin, so the split and open_ms are not measuring the same launch"
[ "${pm_rest:--1}" -le 30000 ] || fail "open_ms ${pm_open} minus the pre-main block ${pm_all} leaves ${pm_rest} ms between the program's first statement and its first frame, which is not a plausible amount of drawing work; one of the two numbers is not what it claims"
echo "PASS pre-main: wrapper ${pm_w} ms + library load ${pm_l} ms + thread ${pm_t} ms + entry ${pm_e} ms = ${pm_all} ms of the ${pm_open} ms open_ms, leaving ${pm_rest} ms of the program's own work to the first frame"

shot 02_home

# Nothing periodic draws on its own. The app repaints only when something changed, so twenty seconds
# with no input must produce no frames; a frame that appears in that window is work nobody asked
# for, and the interval between such frames would name what is on a timer. This is what decides
# whether a long frame is a hitch on a clock or one-off work on an event, so it is measured before
# anything is tapped again.
idle_before=$(adbt logcat -d | tr -d '\r' | grep -c 'masrofy perf .* screen 0$')
sleep 20
idle_after=$(adbt logcat -d | tr -d '\r' | grep -c 'masrofy perf .* screen 0$')
idle_frames=$(( idle_after - idle_before ))
echo "idle: ${idle_frames} frames on screen 0 in 20s with no input (${idle_before} -> ${idle_after})"
[ "$idle_frames" -le 1 ] || fail "the app painted ${idle_frames} frames in 20s with no input: something is drawing on a timer, which is the first thing to rule out before blaming any single frame"
echo "PASS idle: no frame in 20s with no input, so nothing in the app draws on a timer"

# The floating + button covers the bottom-right of the list, so the list has to be able to scroll
# its last row clear of it (state::list_pad_bottom). Swipe to the end of the list and screenshot it:
# the last row must be fully visible with no text under the button.
SWIPE_UP_FROM=$(( (LH - 200) * S + OFFY ))
SWIPE_UP_TO=$(( 420 * S + OFFY ))
k=0
while [ "$k" -lt 5 ]; do
  adbt shell input swipe 540 "$SWIPE_UP_FROM" 540 "$SWIPE_UP_TO" 300 >/dev/null 2>&1 || true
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
  adbt shell input swipe 540 "$SWIPE_UP_TO" 540 "$SWIPE_UP_FROM" 300 >/dev/null 2>&1 || true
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
# First paint against steady state on the screen he complained about. The bars animate for 600 ms
# whenever the month changes, and the chevrons are the only input on this screen that stays on it,
# so walking back through the months is how to make it draw again without leaving the screen. Eight
# changes give about fifty frames at the rate this app draws, which is a distribution rather than
# one number, and every tap is checked to have stayed on screen 1.
dwell_before=$(adbt logcat -d | tr -d '\r' | grep -c 'masrofy perf .* screen 1$')
dwell_touches=$(touch_lines)
for _i in 1 2 3 4 5 6 7 8; do
  tap 314 100 0.9
done
# The count comes from logcat itself, not from the concatenated file: that file is assembled at the end
# of the run, so reading it here counted zero frames and reported a working dwell as an idle screen
# (run 48518795624). A month change resets the bars animation, so every tap must repaint at least once.
dwell_after=$(adbt logcat -d | tr -d '\r' | grep -c 'masrofy perf .* screen 1$')
dwell_frames=$(( dwell_after - dwell_before ))
dwell_touch_after=$(touch_lines)
got=$(app_screen)
[ "$got" = "1" ] || fail "the month chevrons left the stats screen: it is on screen $got, not 1"
echo "stats dwell: touch lines $dwell_touches -> $dwell_touch_after, frames on screen 1 $dwell_before -> $dwell_after ($dwell_frames painted while the months changed)"
# The number he is owed, from the app's own perf line: paint is the app drawing into the canvas and blit
# is getting it on the screen, so the two are reported apart and never added together silently. The
# FIRST screen-1 line is the first frame after the tab tap, because the app cannot print screen 1 before
# it is on screen 1. This is the screen he named, so its first frame is measured, not inferred from a
# launch on another screen.
first_line=$(adbt logcat -d | tr -d '\r' | grep 'masrofy perf .* screen 1$' | head -1)
[ -n "$first_line" ] || fail "no perf line on the chart screen, so its first frame was never drawn and the screen he complained about was not measured"
first_paint=$(echo "$first_line" | sed -n 's/.* paint \([0-9]*\) blit.*/\1/p')
first_blit=$(echo "$first_line" | sed -n 's/.* blit \([0-9]*\) .*/\1/p')
paints=$(adbt logcat -d | tr -d '\r' | grep 'masrofy perf .* screen 1$' | sed -n 's/.* paint \([0-9]*\) blit.*/\1/p' | sort -n)
p_n=$(echo "$paints" | grep -c . || true)
[ "$p_n" -ge 8 ] || fail "only $p_n frames were recorded on the chart screen, so there is no distribution to report"
p_min=$(echo "$paints" | head -1)
p_max=$(echo "$paints" | tail -1)
p_med=$(echo "$paints" | awk -v n="$p_n" 'NR==int((n+1)/2){print; exit}')
echo "stats first frame: paint $first_paint ms + blit $first_blit ms = $(( first_paint + first_blit )) ms from the tab tap to the chart on the screen (emulator, his build on an emulator image, his phone unmeasured)"
echo "stats frames on the chart screen: n=$p_n paint min $p_min median $p_med max $p_max ms (emulator, drawing only; blit separate and about 18 ms a frame)"
# The month on screen is one value shared by every screen: the home list, its totals and the stats bars
# are all filtered by it, so the dwell left the app on a month eight back and the home list below has no
# rows in it. Run 48521219765 failed the row tap for exactly that: home drew the empty-state card, the
# tap landed on it, and the app bar still said December, which reads as data that vanished. The app bar
# printed today's month instead of the month on screen (fixed in screens.ruu chrome()). Walk the month
# back to this one, which the app clamps at, and assert it from the app's own mk rather than from the
# label, before a single tap is aimed at the home list.
k=0
want=$(device_ym)
until [ "$(app_mk)" = "$want" ] || [ "$k" -ge 12 ]; do
  tap 46 100 0.9          # the forward chevron, which the app stops at this month
  k=$(( k + 1 ))
done
have=$(app_mk)
[ "$have" = "$want" ] || fail "the app is showing month ${have:-nothing} and twelve forward taps did not bring it back to $want, so the home list below is not the current month's and the row tap would say nothing about the app"
echo "the month on screen is back on this one ($have) after $k forward tap(s)"
[ "$dwell_frames" -ge 8 ] || fail "eight taps on the month chevrons painted $dwell_frames frames on screen 1: a month change resets the bars animation, so each tap must repaint at least once, and fewer means the taps are not acting"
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
# A tap the system never delivered is not the app failing to act on it: the wrapper logs every touch that
# reaches the window ("touch: window raw="), so a tap with no new touch line never arrived. Run 48518795624
# failed here with no touch line at all after eight rapid taps, which is the emulator's input service
# dropping an event, not the app. The tap is retried while no touch line appears, and only a touch that
# arrived and left the app on the wrong screen is a failure.
RETRIED_TAPS=0
row_tap() {
  local t0 tries got
  t0=$(touch_lines)
  tries=0
  while [ "$tries" -lt 4 ]; do
    tap 180 "$1" 1
    sleep 2
    if [ "$(touch_lines)" -gt "$t0" ]; then break; fi
    tries=$(( tries + 1 ))
    RETRIED_TAPS=$(( RETRIED_TAPS + 1 ))
    echo "--- no touch line after a tap at logical (180,$1); the event did not reach the window, sending it again (retry $tries of 4)"
  done
  [ "$(touch_lines)" -gt "$t0" ] || fail "four taps at logical (180,$1) produced no touch line at all: the events are not reaching the app's window, so this says nothing about the row"
  got=$(app_screen)
  [ "$got" = "4" ] || fail "a tap at logical (180,$1) reached the window (touch lines $t0 -> $(touch_lines)) and left the app on screen $got instead of the detail screen 4, on month $(app_mk) with the device on $(device_ym)"
  echo "--- PASS the first row opened from logical (180,$1): the app says screen 4, after $tries retr$( [ "$tries" = 1 ] && echo y || echo ies ) of a tap the system did not deliver"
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
# WHAT "A NEW REGENERATION" MEANS IS A GENERATION NUMBER, NOT A LINE OFFSET. Run 48628501419 marked the
# buffer by its line count before resizing the display and then waited for a surface_regen line past that
# index. The app logged exactly that line 0.4 s later - surface_regen 6 720x1323 logical 661 - the buffer
# still held it when the case gave up 25 s after that, and the case timed out anyway. A line count is a
# proxy for "what arrived since": it is only true of a buffer that nothing else appends to. The generation
# the app prints on the line is the property, so every wait below is on a generation newer than the newest
# one logged before the case began.
regen_index() { # stdin: a logcat dump; prints "<line> <generation> <WxH>" for each surface_regen line
  grep -n 'masrofy surface_regen' \
    | sed -n 's/^\([0-9][0-9]*\):.*masrofy surface_regen \([0-9][0-9]*\) \([0-9][0-9]*x[0-9][0-9]*\) .*/\1 \2 \3/p'
}
regen_gen() { # the newest generation in the buffer, 0 when the app has not logged one
  adbt logcat -d 2>/dev/null | tr -d '\r' | regen_index | awk '{ if ($2 + 0 > g) g = $2 + 0 } END { print g + 0 }'
}
gen_before_resume=$(regen_gen)
adbt shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 4
adbt shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/resume.txt" 2>&1 \
  || { cat "$SHOTS/resume.txt"; fail "monkey could not bring $PKG back"; }
# A generation newer than the one logged before the app was backgrounded, not "any surface_regen line in
# the buffer": the launch logged one, so the grep this replaces matched before the resume had happened and
# every run reported the app back in the foreground after 0 s whatever it did.
i=0
while [ "$i" -lt 20 ]; do
  if adbt logcat -d 2>/dev/null | tr -d '\r' | regen_index | awk -v g="$gen_before_resume" '$2 + 0 > g + 0 { f = 1 } END { exit(f ? 0 : 1) }'; then
    break
  fi
  i=$(( i + 1 ))
  sleep 1
done
echo "back in the foreground after ~${i}s"
shot 13_resume
# What a regeneration costs, measured as two cases because one number that mixes them says nothing:
# the same size (background and back, which he does constantly) and a different size (rotate, which
# changes the width the layout is built for). The counters are read from the frame the app printed
# first after the regeneration, and the case says loudly when the surface did not change, because a
# case that regenerated nothing must not be read as a cheap regeneration.
# Wait for the app to log a regeneration newer than $1 at width $2, up to $3 seconds. Written once and
# called for every reset: the version of this that was written inline, twice, is how run 48632122934
# ended up carrying the reset twice with the generation marker read between the two.
wait_surface() { # generation before, width, seconds, what to say when it never comes
  local g=$1 w=$2 lim=$3 what=$4 i=0
  while [ "$i" -lt "$lim" ]; do
    if adbt logcat -d 2>/dev/null | tr -d '\r' | regen_index \
        | awk -v g="$g" -v w="$w" '$2 + 0 > g + 0 && index($3, w "x") == 1 { f = 1 } END { exit(f ? 0 : 1) }'; then
      return 0
    fi
    i=$(( i + 1 ))
    sleep 1
  done
  fail "$what (the regenerations in the buffer: $(adbt logcat -d 2>/dev/null | tr -d '\r' | regen_index | awk '{ printf "%s at %s ", $2, $3 }'))"
}

regen_case() { # name, newest generation before the case began, a surface width this case is about (or empty), a size it must not come back at (or empty)
  local name=$1 gen_before=$2 want_w=$3 other=$4
  local snap anchor prev_line rl pf p b dims logi slug nf w prev
  # Wait until the app STOPS drawing rather than for a fixed count: after a surface change the app
  # repaints and then goes idle, and on run 48622398417 a background and resume drew exactly two frames
  # and stopped. Waiting for six frames spent eight seconds and then summarised a two-frame change
  # anyway. Two seconds without a new frame means it has finished; ten is the ceiling.
  w=0; prev=-1; anchor=""; snap=""
  while [ "$w" -lt 12 ]; do
    snap=$(adbt logcat -d 2>/dev/null | tr -d '\r')
    # THIS CASE'S change, found by generation and size: the first surface_regen line newer than the newest
    # generation logged before the case began, at the width this case is about when it names one.
    anchor=$(printf '%s\n' "$snap" | regen_index | awk -v g="$gen_before" -v w="$want_w" \
      '$2 + 0 > g + 0 && (w == "" || index($3, w "x") == 1) { print $1; exit }')
    if [ -n "$anchor" ]; then
      nf=$(printf '%s\n' "$snap" | tail -n +"$anchor" | awk '/masrofy perf /{n++} END{print n+0}')
      [ "$nf" -gt 0 ] && [ "$nf" = "$prev" ] && break
      prev=$nf
    fi
    w=$(( w + 1 ))
    sleep 1
  done
  if [ -z "$anchor" ]; then
    fail "regen $name: no surface_regen line newer than generation $gen_before${want_w:+ at ${want_w} wide} appeared in ${w}s, so the surface did not change and this case measured nothing. The regenerations in the buffer: $(printf '%s\n' "$snap" | regen_index | awk '{ printf "%s at %s ", $2, $3 }'); the surface lines the app logged: $(printf '%s\n' "$snap" | grep -o 'ruu *: surface [0-9][0-9]*x[0-9][0-9]*' | tail -3 | tr '\n' ' ')"
  fi
  # The window handed to the parser starts just after the LAST regeneration before this case's change, so
  # the parser sees exactly one change and the frames it counts before that change are the frames the app
  # drew at the old geometry since its previous regeneration. Two hundred lines before a mark was the same
  # idea anchored on the wrong thing: it put the previous case's regeneration inside this case's window.
  prev_line=$(printf '%s\n' "$snap" | regen_index | awk -v a="$anchor" '$1 + 0 < a + 0 { p = $1 } END { print p + 0 }')
  tail=$(printf '%s\n' "$snap" | tail -n +"$(( prev_line + 1 ))")
  rl=$(printf '%s\n' "$snap" | sed -n "${anchor}p")
  dims=$(printf '%s\n' "$rl" | sed -n 's/.*surface_regen [0-9]* \([0-9]*x[0-9]*\).*/\1/p')
  logi=$(printf '%s\n' "$rl" | sed -n 's/.*logical \([0-9]*\).*/\1/p')
  if [ -z "$dims" ] || [ -z "$logi" ]; then
    fail "regen $name: the surface_regen line carried no size and logical width, so this case cannot say what geometry the app rebuilt for: $rl"
  fi
  # The property, not a proxy. A rotation request the emulator ignored left the last run with two
  # cases at the same 1080x2063 logical 687, and only a screenshot check noticed, three lines after
  # the number that would have said so.
  if [ -n "$other" ] && [ "$dims" = "$other" ]; then
    fail "regen $name: the surface came back at $dims, the same size the other case reported, so this case did not change the geometry it exists to change and its numbers are the other case's"
  fi
  pf=$(printf '%s\n' "$snap" | tail -n +"$anchor" | awk '/masrofy perf /{print; exit}')
  p=$(printf '%s\n' "$pf" | sed -n 's/.* paint \([0-9]*\) blit.*/\1/p')
  b=$(printf '%s\n' "$pf" | sed -n 's/.* blit \([0-9]*\) .*/\1/p')
  if [ -z "$p" ]; then
    fail "regen $name: the surface changed to $dims and no frame followed it, so the cost of the regenerated frame was not recorded"
  fi
  echo "regen $name: $(printf '%s\n' "$rl" | sed 's/.*masrofy surface_regen //'), and the first frame after it paint $p ms + blit $b ms (emulator)"
  echo "regen $name counters on that frame: $(printf '%s\n' "$pf" | sed -n 's/.* shadow /shadow /p')"
  # The text caches: a level before the change, the level after it, and the second frame after it. These
  # counters are cumulative, so a final value alone cannot tell "invalidated once" from "invalidated every
  # frame", and the second is a different and much worse defect hiding inside the first. bakes says the
  # mask cache was thrown away; bake_ms says how much of the stall went into rebuilding it, which is the
  # difference between naming a mechanism and accounting for the time.
  cx_read() { printf '%s\n' "$1" | sed -n "s/.* $2=\\([0-9][0-9]*\\).*/\\1/p" | head -1; }
  perf_before=$(printf '%s\n' "$tail" | awk -v k="$(( anchor - prev_line ))" 'NR < k && /masrofy perf /{ b = $0 } END { if (b != "") print b }')
  perf_after=$(printf '%s\n' "$tail" | awk -v k="$(( anchor - prev_line ))" 'NR > k && /masrofy perf /{ print; exit }')
  perf_next=$(printf '%s\n' "$tail" | awk -v k="$(( anchor - prev_line ))" 'NR > k && /masrofy perf /{ n++; if (n == 2) { print; exit } }')
  if [ -z "$perf_after" ] || [ -z "$(cx_read "$perf_after" lays)" ]; then
    echo "::notice::regen $name: the frame line carries no lay/masks counters (added at 6e8ac82), so this case cannot say whether the text stack was rebuilt"
  else
    lb=$(cx_read "$perf_before" lays); la=$(cx_read "$perf_after" lays); ln=$(cx_read "$perf_next" lays)
    mb=$(cx_read "$perf_before" glyph_masks); ma=$(cx_read "$perf_after" glyph_masks); mn=$(cx_read "$perf_next" glyph_masks)
    kb=$(cx_read "$perf_before" bakes); ka=$(cx_read "$perf_after" bakes); kn=$(cx_read "$perf_next" bakes)
    tb=$(cx_read "$perf_before" bake_ms); ta=$(cx_read "$perf_after" bake_ms); tn=$(cx_read "$perf_next" bake_ms)
    echo "regen $name text cache lays: before ${lb:-?} after ${la:-?} second ${ln:-?}"
    echo "regen $name text cache glyph_masks: before ${mb:-?} after ${ma:-?} second ${mn:-?}"
    echo "regen $name text cache bakes: before ${kb:-?} after ${ka:-?} second ${kn:-?}"
    echo "regen $name text cache bake_ms: before ${tb:-?} after ${ta:-?} second ${tn:-?}"
    # The cost of ONE mask, which is a candidate mechanism on its own and does not depend on whether the
    # cache is thrown away too often: if a mask costs about a millisecond to bake, a screen's worth of them
    # is the stall before anything is painted or blitted. Reported apart from the counts so it is never
    # read as a cache-hit story when it is a bake-cost story.
    if [ -n "$kb" ] && [ -n "$ka" ] && [ -n "$tb" ] && [ -n "$ta" ]; then
      dk=$(( ka - kb )); dt=$(( ta - tb ))
      if [ "$dk" -gt 0 ]; then
        echo "regen $name bake cost: $(( dt * 1000 / dk )) us per mask over $dk mask(s) baked at the change, $dt ms of baking in that frame"
      else
        echo "regen $name bake cost: no mask was baked at the change, so there is no cost per mask to read"
      fi
    fi
  fi
  # One frame is not the cost of a surface change: the question is how many frames it takes, whether the
  # whole app is redrawn into the new canvas, and where the second goes. The tail this case collected is
  # handed to a parser that answers those three, and it REFUSES a log that cannot answer them (no change,
  # no frame after it, a lost frame, a window that ended while the app was still getting cheaper) rather
  # than printing a total that is short of the truth.
  slug=$(printf '%s' "$name" | tr -c 'A-Za-z0-9' '_')
  printf '%s\n' "$tail" > "$SHOTS/regen-$slug.log"
  python3 .github/ci/regen-summary.py "$name" "$SHOTS/regen-$slug.log" 2>&1 | tee "$SHOTS/regen-$slug.txt"
  grep -q "^masrofy regen " "$SHOTS/regen-$slug.txt" \
    || fail "regen $name: the surface-change summary produced no masrofy regen line, so how many frames this change cost and where the second went are both unrecorded"
  if grep -q '^::error::' "$SHOTS/regen-$slug.txt"; then
    fail "regen $name: $(grep '^::error::' "$SHOTS/regen-$slug.txt" | head -1 | cut -c1-200)"
  fi
  REGEN_DIMS=$dims
  REGEN_LOGICAL=$logi
}

# The parser above has to be shown refusing logs that cannot answer the question, or its totals are the
# same unearned number the single-frame line was.
if [ -f tests/regen-summary.sh ]; then
  bash tests/regen-summary.sh .github/ci/regen-summary.py \
    || fail "the surface-change summary accepts logs it should refuse, so its cost numbers mean nothing"
else
  fail "this tree has no tests/regen-summary.sh, so the surface-change summary's parser was never checked"
fi

regen_case "same size (background and back)" "$gen_before_resume" "" ""
same_dims=$REGEN_DIMS
same_logical=$REGEN_LOGICAL
echo "PASS regen same size: the surface came back at $same_dims logical $same_logical after a background and a resume, and the frame after it is the number above"

# The different size: set the display with wm size rather than asking for a rotation, because the
# rotation request this case used to make was silently ignored by the image and the case then measured
# the previous case again. 720x1600 is a different width AND a different aspect, so the app has to
# rebuild the canvas for a height it has not laid out at (logical height is 360 times the aspect).
#
# THE CASE NEEDS FRAMES AT THE OLD GEOMETRY BEFORE IT, and after the resume case the app had drawn two
# frames and gone idle: the change would have been priced against two frames. So the list is scrolled once
# at the old size first, the same input the scroll guard above uses, which costs nothing but frames.
gen_before_resize=$(regen_gen)
adbt shell input swipe 540 "$SWIPE_UP_FROM" 540 "$SWIPE_UP_TO" 300 >/dev/null 2>&1 || true
sleep 1
resize_to=720x1600
resize_w=${resize_to%x*}
adbt shell wm size "$resize_to" > "$SHOTS/wm-size.txt" 2>&1 || fail "wm size $resize_to was refused, so the different-size case could not be set up: $(cat "$SHOTS/wm-size.txt")"
# THE OVERRIDE HAS TO BE READ BACK, and the surface has to be looked for at the DISPLAY WIDTH, not at the
# display size. Run 48625720113 waited for a surface_regen line containing 720x1600, which can never exist
# because the app's surface is the display minus the system bars (720 wide, 1323 tall), timed out, and
# then priced the previous case's regeneration as this one's. Two mistakes in one line, so both are
# checked here: the display reads back the override, and the wait matches the width only.
ovr=$(adbt shell wm size 2>/dev/null | tr -d '\r' | sed -n 's/.*Override size: *\([0-9]*x[0-9]*\).*/\1/p')
[ "$ovr" = "$resize_to" ] || fail "wm size $resize_to was accepted and the display reads back '$(adbt shell wm size 2>/dev/null | tr -d '\r' | tr '\n' ' ')', so the override did not take and this case would price the previous case's numbers again"
echo "display override reads back $ovr"
regen_case "different size (display $resize_to)" "$gen_before_resize" "$resize_w" "$same_dims"
resized_logical=$REGEN_LOGICAL
# wm size sets the DISPLAY, and the app's surface is the display minus the system bars: asking for
# 720x1600 gives the app 720x1323, because the bars keep their height in pixels when the width
# changes. So the property to assert is the width, which is what wm size sets, and that the surface
# is not the other case's. Asserting equality with the display size was wrong and it failed a case
# that had worked.
resize_w=${resize_to%x*}
got_w=${REGEN_DIMS%x*}
[ "$got_w" = "$resize_w" ] || fail "regen different size: wm size set the display width to $resize_w and the app's surface came back $REGEN_DIMS, so the resize did not reach the app"
echo "PASS regen resize reached the app: wm size $resize_to gave the app a $REGEN_DIMS surface (the display minus the system bars, whose height does not scale with the width)"
[ "$resized_logical" != "$same_logical" ] || fail "regen different size: the surface came back at $REGEN_DIMS but the layout is still built for a logical height of $resized_logical, the same as at $same_dims, so the app did not rebuild its canvas for the new size"
echo "PASS regen different size: the surface went from $same_dims logical $same_logical to $REGEN_DIMS logical $resized_logical, and the app rebuilt its canvas for the new size"
shot 13b_resized
# THE MARKER GOES BEFORE THE RESET, not between the reset and the wait. Run 48632122934 carried this
# line twice - the reset from before this change and the one this change added - and the generation
# marker landed between them: by the time it was read, the app had already rebuilt at 1080x2063
# (generation 8, 1.6 s after the first reset), so the wait was looking for a generation newer than the
# one it was waiting for and timed out with both of them in the buffer.
gen_before_back=$(regen_gen)
adbt shell wm size reset > "$SHOTS/wm-size-reset.txt" 2>&1 || fail "wm size reset was refused after the resize case: the rest of this drive would run at $resize_to"
wait_surface "$gen_before_back" "${same_dims%x*}" 25 "wm size reset was accepted and the app never came back to a $same_dims surface within 25 s, so the drive would carry on at $resize_to"
shot 13c_back_upright

# THE SEPARATION CASE: the same width, a taller display. 1080 wide keeps the density scale at 3
# (1080/360), so no glyph or shape is rasterised on a different grid, while the logical canvas height
# changes (360 times the aspect), so the layout is rebuilt. That is what tells a glyph re-rasterisation
# cost apart from a layout rebuild cost: the width case above changed BOTH and cost 3.75 times the
# background-and-resume case on a canvas 43 per cent of its size, which kills area as an explanation
# and leaves those two. Same shape as the other cases: frames at the old geometry first, then the
# change, then the repaint.
gen_before_tall=$(regen_gen)
adbt shell input swipe 540 "$SWIPE_UP_FROM" 540 "$SWIPE_UP_TO" 300 >/dev/null 2>&1 || true
sleep 1
tall_to=1080x2400
adbt shell wm size "$tall_to" > "$SHOTS/wm-size-tall.txt" 2>&1 || fail "wm size $tall_to was refused, so the taller-display case could not be set up: $(cat "$SHOTS/wm-size-tall.txt")"
ovr=$(adbt shell wm size 2>/dev/null | tr -d '\r' | sed -n 's/.*Override size: *\([0-9]*x[0-9]*\).*/\1/p')
[ "$ovr" = "$tall_to" ] || fail "wm size $tall_to was accepted and the display reads back '$(adbt shell wm size 2>/dev/null | tr -d '\r' | tr '\n' ' ')', so this case would price the previous case's numbers"
echo "display override reads back $ovr"
regen_case "taller display (display $tall_to)" "$gen_before_tall" "${same_dims%x*}" "$same_dims"
tall_logical=$REGEN_LOGICAL
[ "${REGEN_DIMS%x*}" = "${same_dims%x*}" ] || fail "regen taller display: wm size set the width to ${same_dims%x*} and the app's surface came back $REGEN_DIMS, so this case changed more than the height"
[ "$tall_logical" != "$same_logical" ] || fail "regen taller display: the surface came back at $REGEN_DIMS but the layout is still built for a logical height of $tall_logical, the same as at $same_dims, so the app did not rebuild its canvas for the taller canvas"
echo "PASS regen taller display: the width stayed ${same_dims%x*} so the density scale is still 3, and the logical canvas went $same_logical to $tall_logical, so this case changes the layout and not the density"
shot 13d_taller
gen_before_back2=$(regen_gen)
adbt shell wm size reset > "$SHOTS/wm-size-reset2.txt" 2>&1 || fail "wm size reset was refused after the taller-display case: the rest of this drive would run at $tall_to"
wait_surface "$gen_before_back2" "${same_dims%x*}" 25 "wm size reset was accepted and the app never came back to a $same_dims surface within 25 s after the taller-display case"
shot 13e_back_after_taller

# Launch two of two: the same install, launched again in the same run. Nothing dexopts this time,
# so the gap between the two launches is the install-time compilation window measured rather than
# argued, and it is also a second launch of the same APK, which is the closest this rig gets to the
# background-and-resume path a canvas reuse would pay off on.
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
sleep 2
# Everything the run did up to here, taps included, is saved before the buffer is cleared for the
# second launch. Without this the clear takes the whole drive's evidence with it.
adbt logcat -d > "$SHOTS/logcat-drive.txt" 2>&1 || true
adbt logcat -c >/dev/null 2>&1 || true
adbt shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/launch2.txt" 2>&1 \
  || { cat "$SHOTS/launch2.txt"; fail "monkey could not launch $PKG a second time"; }
i=0
until adbt logcat -d | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 45 ] && fail "the app never logged a frame on its second launch"
  sleep 1
done
echo "second launch drew after ~${i}s"
shot 12_relaunch
adbt logcat -d > "$SHOTS/logcat-launch2.txt" 2>&1 || true

adbt shell dumpsys package "$PKG" | tr -d '\r' | grep -E 'versionName|primaryCpuAbi|firstInstallTime' > "$SHOTS/package.txt" 2>&1 || true
echo "abilist: $(adbt shell getprop ro.product.cpu.abilist | tr -d '\r')" >> "$SHOTS/package.txt"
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

# The split, twice, on the same binary. One reading cannot say whether a segment is the app or the
# emulator's mood, and the 374 ms shadow and the 2,450 ms launch were both single readings. Both of these
# launches are the same install of the same APK, so what separates them is noise; the difference is
# printed beside the numbers rather than left for a reader to wonder about.
split_row() { # logcat file -> "wrapper lib thread entry total open rest", or nothing
  local line
  line=$(grep -o 'masrofy premain wrapper_ms [0-9]* lib_ms [0-9]* thread_ms [0-9]* entry_ms [0-9]* total_ms [0-9]* open_ms [0-9]* rest_ms -\?[0-9]*' "$1" 2>/dev/null | head -1)
  [ -n "$line" ] || return 0
  echo "$(echo "$line" | sed -n 's/.*wrapper_ms \([0-9]*\).*/\1/p') $(echo "$line" | sed -n 's/.*lib_ms \([0-9]*\).*/\1/p') $(echo "$line" | sed -n 's/.*thread_ms \([0-9]*\).*/\1/p') $(echo "$line" | sed -n 's/.*entry_ms \([0-9]*\).*/\1/p') $(echo "$line" | sed -n 's/.*total_ms \([0-9]*\).*/\1/p') $(echo "$line" | sed -n 's/.*open_ms \([0-9]*\).*/\1/p') $(echo "$line" | sed -n 's/.*rest_ms \(-\?[0-9]*\).*/\1/p')"
}
row1=$(split_row "$SHOTS/logcat-launch1.txt")
row2=$(split_row "$SHOTS/logcat-launch2.txt")
[ -n "$row1" ] || fail "launch one printed no pre-main split, so nothing about the block before the program's first statement is measured"
[ -n "$row2" ] || fail "launch two of the same binary printed no pre-main split, so the split has no run-to-run spread and a single reading cannot be told apart from the emulator's mood"
# The field order out of split_row is wrapper, library load, thread, entry, total, open_ms, rest, and the
# names here follow it one for one: naming the fifth field "open" is how a column silently swaps and every
# number in the report is then about a different segment than its label says.
read -r pw1 pl1 pt1 pe1 ptt1 pto1 ptr1 <<EOF
$row1
EOF
read -r pw2 pl2 pt2 pe2 ptt2 pto2 ptr2 <<EOF
$row2
EOF
for k in 1 2; do
  eval "w=\$pw$k; l=\$pl$k; t=\$pt$k; e=\$pe$k; tt=\$ptt$k; o=\$pto$k; r=\$ptr$k"
  [ "$(( w + l + t + e ))" = "$tt" ] || fail "launch $k: the pre-main segments add to $(( w + l + t + e )) ms but the app reports the block as $tt ms"
  [ "$r" -ge 0 ] || fail "launch $k: open_ms $o minus the pre-main block $tt is $r ms, a negative remainder, so the wrapper clock and the app's first swap are not on the same origin"
done
printf 'pre-main launch 1: wrapper %s + library load %s + thread %s + entry %s = %s ms of open_ms %s, leaving %s ms to the first frame\n' "$pw1" "$pl1" "$pt1" "$pe1" "$ptt1" "$pto1" "$ptr1"
printf 'pre-main launch 2: wrapper %s + library load %s + thread %s + entry %s = %s ms of open_ms %s, leaving %s ms to the first frame\n' "$pw2" "$pl2" "$pt2" "$pe2" "$ptt2" "$pto2" "$ptr2"
printf 'pre-main spread, launch 2 minus launch 1 on the same binary: wrapper %+d lib %+d thread %+d entry %+d total %+d open_ms %+d\n' \
  "$(( pw2 - pw1 ))" "$(( pl2 - pl1 ))" "$(( pt2 - pt1 ))" "$(( pe2 - pe1 ))" "$(( ptt2 - ptt1 ))" "$(( pto2 - pto1 ))"
echo "PASS pre-main twice: both launches split the same way and add up, with the spread printed above rather than implied"

# A distribution, not an average: an average cannot tell a slow screen from one that is mostly fast
# with a few long frames, and those are two different defects with two different fixes. Per screen
# it prints p50, p90, the worst frame and the counts over 50 and over 100 ms, and it splits the first
# frame of the screen from the rest, because the first frame of every screen here costs what seven
# steady frames cost and an average hides exactly that. Every frame over 100 ms is then listed with
# the gap since the frame before it and the shadow counters it moved, so a long frame can be read as
# either one-off work (builds on that frame only) or something on a timer (a fixed interval).
python3 - "$SHOTS/logcat.txt" "$SHOTS/distribution.txt" <<'PYEOF'
import re, sys
text = open(sys.argv[1], errors="replace").read()
# Field by field, in order, with anything allowed between them. The frame line has grown three times
# (t and the shadow counters, then the work classes, then ndsrc) and a regex that assumed where its
# fields sit stopped matching without saying so: run 48710252372's summariser printed "no per-frame
# lines" and then "this build predates them" about a log carrying 411 of them, which is a positive
# claim about what a build contains made from a parser that had silently stopped working.
perf = re.compile(r"(\d\d:\d\d:\d\d\.\d+) .*?masrofy perf .*?\bpaint (\d+) blit (\d+) frame (\d+)\b(.*)$")
seen, rows = set(), []
for line in text.splitlines():
    m = perf.search(line)
    if not m:
        continue
    tail = m.group(5)
    def grab(pat, dflt=None):
        mm = re.search(pat, tail)
        return int(mm.group(1)) if mm else dflt
    t = grab(r"\bt (\d+)")
    hits = grab(r"shadow hits=(\d+)", 0)
    builds = grab(r"builds=(\d+)", 0)
    entries = grab(r"entries=(\d+)", 0)
    bms = grab(r"build_ms=(\d+)", 0)
    scr = grab(r"\bscreen (\d+)\s*$")
    if scr is None:
        continue          # a frame line that does not end in a screen number is not a frame line
    key = (m.group(1), m.group(4), m.group(2), bms)
    if key in seen:
        continue          # the three logcat dumps overlap, so the same frame arrives more than once
    seen.add(key)
    rows.append(dict(paint=int(m.group(2)), blit=int(m.group(3)), frame=int(m.group(4)),
                     t=t, hits=hits, builds=builds, entries=entries, bms=bms, screen=scr))
rows.sort(key=lambda r: (r["t"] is None, r["t"] or 0, r["frame"]))
# The frame number and the shadow counters are per process, and this log carries more than one launch of
# the app (the drive launches it, and the probe is a second process). Every frame carries the launch it
# belongs to, so that anything summed or subtracted across launches is done launch by launch: run
# 48934216793 printed "shadow over the whole run: 4 builds, 56 ms" for a run whose own rows add up to 12
# builds and 265 ms, because the subtraction took the last launch's counter minus the first launch's.
launch = 0
prev_frame = None
for r in rows:
    if prev_frame is not None and r["frame"] <= prev_frame:
        launch += 1
    r["launch"] = launch
    prev_frame = r["frame"]
out = []
perf_lines = len(re.findall(r"masrofy perf ", text))
if not rows:
    if perf_lines:
        # A log that says "masrofy perf" and parses to nothing is a parser defect, not a clean run.
        out.append("FAIL %d line(s) in this log say 'masrofy perf' and not one of them parsed as a frame: "
                   "the parser and the log disagree, so this summary is of nothing and the run is not clean"
                   % perf_lines)
        print("\n".join(out))
        open(sys.argv[2], "w").write("\n".join(out) + "\n")
        sys.exit(1)
    out.append("no per-frame lines: nothing to summarise")
def pct(v, q):
    v = sorted(v)
    return v[min(len(v) - 1, int(q * (len(v) - 1) + 0.5))]
for s in sorted(set(r["screen"] for r in rows)):
    g = [r for r in rows if r["screen"] == s]
    p = [r["paint"] for r in g]
    b = [r["blit"] for r in g]
    line = ("screen %d frames=%d paint p50=%d p90=%d max=%d over50=%d over100=%d avg=%.0f  blit p50=%d max=%d"
            % (s, len(p), pct(p, .5), pct(p, .9), max(p), sum(1 for x in p if x > 50), sum(1 for x in p if x > 100),
               sum(p) / len(p), pct(b, .5), max(b)))
    if len(g) > 1:
        rest = p[1:]
        line += "  first %d vs steady p50=%d max=%d n=%d" % (p[0], pct(rest, .5), max(rest), len(rest))
    out.append(line)
out.append("")
out.append("every frame over 100 ms, with the gap since the frame before it and what its shadow counters did:")
have_t = any(r["t"] is not None for r in rows)
if not have_t:
    out.append("  the per-frame lines carry no t or shadow fields, so this build predates them")
prev = None
shown = 0
on_boundary = 0
for r in rows:
    if prev is not None and r["launch"] != prev["launch"]:
        # The counters restart with the process, so a difference across this boundary subtracts two
        # different counters: run 48934216793 printed "shadow hits+-2651 builds+-8 build_ms+-209" for the
        # first frame of its second launch, which is arithmetic about the instrument, not work the frame
        # did. Counted and said once, rather than printed as a finding.
        on_boundary += 1
    elif prev is not None and r["paint"] > 100:
        shown += 1
        if shown > 40:
            prev = r
            continue
        gap = ("%dms after the previous frame" % (r["t"] - prev["t"])) if (r["t"] and prev["t"]) else "gap unknown"
        out.append("  screen %d frame %d paint %d blit %d  %s  shadow hits+%d builds+%d build_ms+%d (entries %d)"
                   % (r["screen"], r["frame"], r["paint"], r["blit"], gap,
                      r["hits"] - prev["hits"], r["builds"] - prev["builds"], r["bms"] - prev["bms"], r["entries"]))
    prev = r
if shown > 40:
    out.append("  (%d more frames over 100 ms elided; the per-screen lines above carry them)" % (shown - 40))
if on_boundary:
    out.append("  (%d frame(s) sit on a launch boundary and carry no delta: the counters restart with the "
               "process, so a difference there is not a frame's work)" % on_boundary)
if have_t and len(rows) > 1:
    # The run's shadow cost is each launch's own final count added up. A launch's counters start at zero
    # with its process, so its last row's value IS its total, and no subtraction is needed or wanted
    # across launches - which is what made the old line report the last launch as the whole run.
    launches = sorted(set(r["launch"] for r in rows))
    per = [(k, [r for r in rows if r["launch"] == k]) for k in launches]
    out.append("")
    out.append("shadow over the whole run, summed over %d launch(es): %d builds, %d ms building"
               % (len(per), sum(g[-1]["builds"] for _, g in per), sum(g[-1]["bms"] for _, g in per)))
    for k, g in per:
        out.append("  launch %d: %d builds, %d ms building, entries %d at its last frame"
                   % (k + 1, g[-1]["builds"], g[-1]["bms"], g[-1]["entries"]))
print("\n".join(out))
open(sys.argv[2], "w").write("\n".join(out) + "\n")
PYEOF
cat "$SHOTS/distribution.txt"

# A run that only got through by resending taps is weaker evidence than one that did not, and that
# weakness must not disappear into a green: the count is printed with the result. Three taps were lost by
# this emulator's input service on 10 Dec, so every device number from a run with retries carries it.
echo "taps the system did not deliver and the drive resent: $RETRIED_TAPS"
[ "$RETRIED_TAPS" -le 6 ] || fail "the drive resent $RETRIED_TAPS taps: past that the emulator's input is not delivering reliably enough for this run to be evidence about the app"
grep -q 'masrofy font_ok true' "$SHOTS/app-log.txt" || fail "the Amiri font did not load in the app"
grep -q 'masrofy surface_hash' "$SHOTS/app-log.txt" || fail "the app never read back its own surface"
# A segment that has never been seen to move is a label with a number attached. The sum above proves no
# stamp is missing; it cannot see a boundary drawn in the wrong place, because time moved out of one
# segment and into its neighbour leaves the total identical. So the two boundaries of lib_ms are tested
# by inserting work on each side of it inside the wrapper and checking which segment the work lands in:
# a pad before the load must land in lib_ms, a pad after the load must land in thread_ms, and neither
# may move the wrapper segment. Two warm launches that differ only in where the pad sits, so this is
# not a cold launch compared against a warm one.
PAD_MS=400
probe_w=0; probe_l=0; probe_t=0; probe_e=0
premain_probe() { # extra key, pad ms; sets probe_w/l/t/e
  adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
  sleep 2
  local before line i n
  # monkey injects events; it is not a launch primitive. With the activity already on top it delivers
  # to the running instance, no new process prints a pre-main line, and the boundary test reports that
  # as "no line within 40 s" - the launch was what went wrong, not the segment. am start creates the
  # activity and carries the extra. The run that exposed this is 48524746190: the only pre-main line in
  # its logcat was wrapper_ms 18 lib_ms 5, so the 400 ms pad never reached the app either.
  adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
  before=$(adbt logcat -d 2>/dev/null | tr -d '\r' | grep -c 'masrofy premain ')
  adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" --ei "$1" "$2" >/dev/null 2>&1 \
    || fail "the system refused the launch with $1=$2, so the boundary of that segment could not be tested"
  line=""
  i=0
  while [ "$i" -lt 40 ]; do
    n=$(adbt logcat -d 2>/dev/null | tr -d '\r' | grep -c 'masrofy premain ')
    if [ "$n" -gt "$before" ]; then
      line=$(adbt logcat -d 2>/dev/null | tr -d '\r' | grep -o 'masrofy premain wrapper_ms [0-9]* lib_ms [0-9]* thread_ms [0-9]* entry_ms [0-9]*' | tail -1)
      [ -n "$line" ] && break
    fi
    i=$(( i + 1 ))
    sleep 1
  done
  [ -n "$line" ] || fail "the launch with $1=$2 printed no pre-main line within 40 s, so the boundary of that segment could not be tested"
  echo "probe $1=$2: $line"
  probe_w=$(echo "$line" | sed -n 's/.*wrapper_ms \([0-9]*\).*/\1/p')
  probe_l=$(echo "$line" | sed -n 's/.*lib_ms \([0-9]*\).*/\1/p')
  probe_t=$(echo "$line" | sed -n 's/.*thread_ms \([0-9]*\).*/\1/p')
  probe_e=$(echo "$line" | sed -n 's/.*entry_ms \([0-9]*\).*/\1/p')
}
premain_probe ruu_pad_before_load_ms "$PAD_MS"
aw=$probe_w; al=$probe_l; at=$probe_t; ae=$probe_e
premain_probe ruu_pad_after_load_ms "$PAD_MS"
bw=$probe_w; bl=$probe_l; bt=$probe_t; be=$probe_e
[ "$(( al - bl ))" -ge "$(( PAD_MS - 150 ))" ] || fail "a ${PAD_MS} ms pad inside the library-load window moved lib_ms from ${bl} to ${al}: this segment is not measuring the window its label names"
[ "$(( bt - at ))" -ge "$(( PAD_MS - 150 ))" ] || fail "a ${PAD_MS} ms pad after the load returned moved thread_ms from ${at} to ${bt}, so the end boundary of the load window is in the wrong place"
wdiff=$(( aw > bw ? aw - bw : bw - aw ))
[ "$wdiff" -le 250 ] || fail "the wrapper segment moved ${wdiff} ms between two launches that differ only in where a pad sits, so the pad is leaking into a segment that should not see it (${aw} -> ${bw})"
echo "PASS pre-main boundaries: a ${PAD_MS} ms pad before the load moved lib_ms ${bl} -> ${al} and a pad after it moved thread_ms ${at} -> ${bt}, while the wrapper segment stayed ${aw} -> ${bw} and the entry segment ${ae} -> ${be}"


echo "masrofy ran and drew every screen (taps the system did not deliver and the drive resent: $RETRIED_TAPS)"

# A second APK on a full walk: the A/B runs at the end, after every screen.
if [ -n "${SECOND_APK:-}" ]; then ab_two_builds; fi
