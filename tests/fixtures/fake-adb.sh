#!/bin/bash
# A stand-in for adb that plays back one Android session, so tools/device-tests-lifecycle.sh can be
# tested on a host: the script's assertions are what is under test here, not the device.
#
# FAKE_ADB_STATE: a directory the stub keeps its state in (required).
# FAKE_MODE:
#   good       a device where every assertion should pass
#   restart    a device where the rotation restarts the program (boot=2) - the script must FAIL
#   noqueries  a device where open_app answers no_handler - the script must FAIL
#   wrongapp   a device where the installed package is another lane's example: it does not declare
#              the ruudemo scheme, so the script must SKIP with a reason and exit 0
#
# FAKE_ADB_PKG overrides the package the stub reports (default dev.ruu.lifecycle).
set -uo pipefail
S="${FAKE_ADB_STATE:?FAKE_ADB_STATE is required}"
MODE="${FAKE_MODE:-good}"
mkdir -p "$S"
R="$S/report.txt"
touch "$R"
PKG="${FAKE_ADB_PKG:-dev.ruu.lifecycle}"

append() { printf '%s\n' "$*" >> "$R"; }
depth() { cat "$S/depth" 2>/dev/null || echo 0; }
is_running() { [ "$(cat "$S/running" 2>/dev/null || echo 0)" = "1" ]; }

cmd="${1:-}"
shift || true

case "$cmd" in
  get-state) echo device; exit 0 ;;
  logcat) echo "12-06 03:00:00.000 I/ruu(1): fake logcat"; exit 0 ;;
  exec-out)
    # screencap -p
    printf '\x89PNG\r\n\x1a\nfake-png-bytes'
    exit 0 ;;
  install) echo "Success"; exit 0 ;;
  shell) : ;;
  *) echo "fake-adb: unhandled: $cmd $*" >&2; exit 0 ;;
esac

# One string was passed (adb shell "run-as pkg sh -c '...'"): split it.
if [ "$#" -eq 1 ] && [ "${1#* }" != "$1" ]; then
  set -- $1
fi

case "${1:-}" in
  getprop)
    case "${2:-}" in
      ro.build.version.sdk) echo 30 ;;
      ro.product.cpu.abilist) echo "x86_64,x86" ;;
      *) echo "" ;;
    esac ;;
  pm)
    # pm list packages
    echo "package:$PKG" ;;
  am)
    shift
    if [ "${1:-}" = "force-stop" ]; then
      : > "$R"; echo 0 > "$S/running"; echo 0 > "$S/depth"; rm -f "$S/pid"; exit 0
    fi
    # am start ...
    uri=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        -d) uri="$2"; shift 2 ;;
        -a|-n|-c) shift 2 ;;
        *) shift ;;
      esac
    done
    if is_running; then
      if [ -n "$uri" ]; then append "link=$uri boot=1"; append "top=detail depth=$(( $(depth) + 1 ))"; echo $(( $(depth) + 1 )) > "$S/depth"; fi
    else
      echo 1 > "$S/running"; echo 4242 > "$S/pid"; echo 2 > "$S/depth"
      if [ -n "$uri" ]; then
        append "initlink=$uri"; append "boot=1"; append "top=detail depth=2"
      else
        append "boot=1"; append "top=detail depth=2"
      fi
      append "size=360x640"
    fi ;;
  settings)
    # settings put system user_rotation N
    if [ "${2:-}" = "put" ] && [ "${4:-}" = "user_rotation" ]; then
      n="${5:-0}"
      if [ "$n" = "1" ]; then
        echo land > "$S/orient"
        if [ "$MODE" = "restart" ]; then
          # A restart: main() runs again, so the counter moves, the process is a new one, and the
          # new instance publishes a fresh size instead of a resize event.
          append "boot=2"; append "top=detail depth=2"; append "size=640x360"; echo 5555 > "$S/pid"; echo 2 > "$S/depth"
        else
          append "resize=640x360 boot=1"
        fi
      else
        if [ -f "$S/orient" ]; then
          rm -f "$S/orient"
          if [ "$MODE" = "restart" ]; then append "boot=3"; append "size=360x640"; echo 5556 > "$S/pid"; else append "resize=360x640 boot=1"; fi
        fi
      fi
    fi ;;
  input)
    case "${2:-}" in
      swipe) append "pointer-events=3 count=1"; append "ptrs=1" ;;
      keyevent)
        d=$(depth)
        if [ "$d" -gt 1 ]; then echo $((d - 1)) > "$S/depth"; append "back top=home depth=$((d - 1)) boot=1"; else
          append "exit=1"; echo 0 > "$S/running"; rm -f "$S/pid"; fi ;;
    esac ;;
  pidof) is_running && cat "$S/pid" ;;
  run-as)
    shift
    [ "${1:-}" = "$PKG" ] && shift
    case "${1:-}" in
      cat)
        case "${2:-}" in
          files/report.txt) cat "$R" ;;
          files/go_open.txt) cat "$S/go_open" 2>/dev/null ;;
          *) : ;;
        esac ;;
      sh)
        # sh -c '<command>': adb passes this as one string, so the stub splits it into words and
        # joins them back, quotes and all.
        shift 2 2>/dev/null || true
        body="$*"
        case "$body" in
          *"rm -f"*) : > "$R"; echo 0 > "$S/running"; echo 0 > "$S/depth"; rm -f "$S/pid" "$S/go_open" ;;
          *go_open*)
            echo 1 > "$S/go_open"
            if [ "$MODE" = "noqueries" ]; then append "open=channel::open no_handler"; else append "open=ok"; fi ;;
        esac ;;
      ls) echo "total 4"; echo "-rw-r--r-- 1 u0_a1 u0_a1 120 report.txt" ;;
      *) : ;;
    esac ;;
  dumpsys)
    case "${2:-}" in
      package)
        echo "Packages:"
        echo "  Package [$PKG]:"
        echo "    queries:"
        echo "      com.android.settings"
        if [ "$MODE" != "wrongapp" ]; then
          echo "      android.intent.action.VIEW:"
          echo "        Scheme: \"ruudemo\""
        fi ;;
      activity) echo "ACTIVITY MANAGER" ;;
      *) : ;;
    esac ;;
  *) : ;;
esac
exit 0
