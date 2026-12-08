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
#   dirtyfail  the same device where the clean-up deletes nothing, so boot=2 must be caught
#   badlink    a cold start whose link.txt carries a different uri than the intent
#   crashlog   a wrapper that wrote before its files directory existed
#   dirty      a device where the app already ran once before the script (the CI job launches it):
#              runs.txt says 1, so a script whose clean-up works still reads boot=1 and one whose
#              clean-up silently fails reads boot=2 and must FAIL rather than blame the rotation
#   nolock     DELIBERATE NEGATIVE CONTROL - do not "fix" this mode. A device that never answers
#              the in-app lock: the script must FAIL on the lock, the orientation event and the
#              unlock, and the report it quotes must show what the app did send, so a real device
#              that goes quiet stays distinguishable from a stub that does
#   fasttouch  a device where the whole swipe arrives inside one frame: the program drains the down
#              and the up together, reads count=0 and never prints ptrs=1, so the script must FAIL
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
runs() { cat "$S/runs" 2>/dev/null || echo 0; }
# A device that already ran the program once before the script touched it.
# The device already ran the program once: set that up once per stub state directory, not on every
# call, or the run counter would be recreated right after the script deleted it.
case "$MODE" in
  dirty|dirtyfail) if [ ! -f "$S/init" ]; then echo 1 > "$S/runs"; : > "$S/init"; fi ;;
esac
is_running() { [ "$(cat "$S/running" 2>/dev/null || echo 0)" = "1" ]; }

cmd="${1:-}"
shift || true
ARGS="$*"

case "$cmd" in
  get-state) echo device; exit 0 ;;
  logcat)
    # The launch-screen script reads only the wrapper's own "splash:" and "gfx:" lines, so the stub
    # plays back what a wrapper writes, in the wrapper's own vocabulary and order.
    #
    # The good mode is an abridged transcript, not an invention: every line below is copied from the
    # capture the emulator produced in run 48079768681, job 147532017750, evidence artifact 16178223232
    # (device-evidence/logcat-ruu.txt), where "gfx: up" was line 34 and the release was line 42. The
    # line numbers differ here only because this stub starts at the splash instead of at process
    # start, and the capture's six lines between those two - onStop, the marker line, window focus,
    # the two frame-content lines and the swap line - are dropped, because the script reads none of
    # them: it compares the order of "gfx: up" against "splash: first frame presented" and nothing
    # else in between.
    #
    # The other modes are composed, because no capture of a misbehaving device exists. They stay
    # inside the vocabulary the transcript proves: same sentences, same shape, one condition wrong.
    #   splashblack        the wrapper before the fix: it logged nothing about the splash at all
    #   splashmismatch     a launch cover of a different colour from the window
    #   splashtwice        a second cover raised after the program was already running
    #   splashreleaseearly the cover released before the renderer came up: a black screen called drawn
    #   splashnosplash     an app that declares no splash: nothing to hold, nothing to prove
    case "$MODE" in
      splashblack) : ;;
      splashnosplash) printf '%s\n' \
        '12-08 14:49:30.745 29269 29269 I ruu     : splash: window background #ff000000 (no splash declared: black)' \
        '12-08 14:49:31.183 29269 29329 I ruu     : gfx: up' \
        '12-08 14:49:31.882 29269 29329 I ruu     : gfx: first swap ok=1 glerr=0' \
        '12-08 14:49:31.906 29269 29269 I ruu     : splash: first frame presented, launch cover released (frame 1)' ;;
      splashmismatch) printf '%s\n' \
        '12-08 14:49:30.745 29269 29269 I ruu     : splash: window background #ff101418 (the splash colour, not black)' \
        '12-08 14:49:30.746 29269 29269 I ruu     : splash: launch cover up #ff000000 over the surface before the program started' \
        '12-08 14:49:31.183 29269 29329 I ruu     : gfx: up' \
        '12-08 14:49:31.882 29269 29329 I ruu     : gfx: first swap ok=1 glerr=0' \
        '12-08 14:49:31.906 29269 29269 I ruu     : splash: first frame presented, launch cover released (frame 1)' ;;
      splashtwice) printf '%s\n' \
        '12-08 14:49:30.745 29269 29269 I ruu     : splash: window background #ff101418 (the splash colour, not black)' \
        '12-08 14:49:30.746 29269 29269 I ruu     : splash: launch cover up #ff101418 over the surface before the program started' \
        '12-08 14:49:31.183 29269 29329 I ruu     : gfx: up' \
        '12-08 14:49:31.882 29269 29329 I ruu     : gfx: first swap ok=1 glerr=0' \
        '12-08 14:49:31.906 29269 29269 I ruu     : splash: first frame presented, launch cover released (frame 1)' \
        '12-08 14:49:33.400 29269 29269 I ruu     : splash: launch cover up #ff101418 over the surface before the program started' ;;
      splashreleaseearly) printf '%s\n' \
        '12-08 14:49:30.745 29269 29269 I ruu     : splash: window background #ff101418 (the splash colour, not black)' \
        '12-08 14:49:30.746 29269 29269 I ruu     : splash: launch cover up #ff101418 over the surface before the program started' \
        '12-08 14:49:31.906 29269 29269 I ruu     : splash: first frame presented, launch cover released (frame 1)' \
        '12-08 14:49:32.400 29269 29329 I ruu     : gfx: up' ;;
      good) printf '%s\n' \
        '12-08 14:49:30.745 29269 29269 I ruu     : splash: window background #ff101418 (the splash colour, not black)' \
        '12-08 14:49:30.746 29269 29269 I ruu     : splash: launch cover up #ff101418 over the surface before the program started' \
        '12-08 14:49:31.000 29269 29329 I ruu     : gfx: surface replaced' \
        '12-08 14:49:31.001 29269 29329 I ruu     : gfx: eglGetDisplay' \
        '12-08 14:49:31.001 29269 29329 I ruu     : gfx: eglInitialize' \
        '12-08 14:49:31.001 29269 29329 I ruu     : gfx: display up' \
        '12-08 14:49:31.095 29269 29329 I ruu     : gfx: eglCreateWindowSurface' \
        '12-08 14:49:31.099 29269 29329 I ruu     : gfx: eglMakeCurrent' \
        '12-08 14:49:31.183 29269 29329 I ruu     : gfx: up' \
        '12-08 14:49:31.882 29269 29329 I ruu     : gfx: first swap ok=1 glerr=0' \
        '12-08 14:49:31.906 29269 29269 I ruu     : splash: first frame presented, launch cover released (frame 1)' ;;
      *)
        # A mode this stub does not model is not the good device. Playing the good transcript for a
        # typo would hand a test a green run against a condition nobody modelled, so an unknown mode
        # says so and exits non-zero: the splash script then fails on a capture it cannot read,
        # rather than passing on one it was never given.
        echo "fake-adb: unknown FAKE_MODE \"$MODE\": logcat models good, splashblack, splashnosplash, splashmismatch, splashtwice and splashreleaseearly, and refuses to answer for anything else" >&2
        exit 97 ;;
    esac
    exit 0 ;;
  exec-out)
    # screencap -p
    printf '\x89PNG\r\n\x1a\nfake-png-bytes'
    exit 0 ;;
  install) echo "Success"; exit 0 ;;
  shell) : ;;
  *)
    echo "fake-adb: UNIMPLEMENTED: $cmd ${ARGS:-}" >&2
    exit 97 ;;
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
      if [ -n "$uri" ]; then append "link=$uri boot=$(runs)"; append "top=detail depth=$(( $(depth) + 1 ))"; echo $(( $(depth) + 1 )) > "$S/depth"; fi
    else
      # The program's own run counter lives in files/runs.txt: it survives a force-stop, which is why
      # the script has to delete it and why a clean-up that does nothing shows up as boot=2 here.
      r=$(( $(runs) + 1 )); echo "$r" > "$S/runs"
      echo 1 > "$S/running"; echo 4242 > "$S/pid"; echo 2 > "$S/depth"
      if [ -n "$uri" ]; then
        if [ "$MODE" = "badlink" ]; then echo "1 ruudemo://open/other" > "$S/link"; else echo "1 $uri" > "$S/link"; fi
        append "initlink=$uri"; append "boot=$r"; append "top=detail depth=2"
      else
        append "boot=$r"; append "top=detail depth=2"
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
          append "resize=640x360 boot=$(runs)"
        fi
      else
        if [ -f "$S/orient" ]; then
          rm -f "$S/orient"
          if [ "$MODE" = "restart" ]; then append "boot=3"; append "size=360x640"; echo 5556 > "$S/pid"; else append "resize=360x640 boot=$(runs)"; fi
        fi
      fi
    fi ;;
  input)
    case "${2:-}" in
      swipe)
        # fasttouch: the whole gesture lands inside one frame, so the program drains down and up in
        # the same batch and reads count=0 with no pointer down. The script must FAIL that - it is
        # the shape run 47639841599 produced - rather than call it a device that cannot do touch.
        if [ "$MODE" = "fasttouch" ]; then append "pointer-events=1 count=0"; append "pointer-events=1 count=0"; else
          append "pointer-events=3 count=1"; append "ptrs=1"
        fi ;;
      keyevent)
        d=$(depth)
        if [ "$d" -gt 1 ]; then echo $((d - 1)) > "$S/depth"; append "back top=home depth=$((d - 1)) boot=$(runs)"; else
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
          files/link.txt) cat "$S/link" 2>/dev/null ;;
          files/crashlog.txt) [ "$MODE" = "crashlog" ] && echo "atomicWrite link.txt: no files directory yet" ;;
          files/chan_evt.txt)
            # fasttouch: the wrapper wrote the whole gesture (three pointer events) and the program
            # drained only two of them, which is the shape a lost event has on a device.
            if [ "$MODE" = "fasttouch" ]; then
              printf '1 ptouch down 0 200 672\n3 ptouch move 0 210 672\n5 ptouch up 0 220 672\n'
            else
              printf '1 touch down 200 800\n2 ptouch down 0 200 800\n3 touch up 600 800 0 0\n4 ptouch up 0 600 800\n'
            fi ;;
          *) : ;;
        esac ;;
      rm)
        # `run-as pkg rm -f files/...`: the arguments arrive as the device would receive them.
        [ "$MODE" = "dirtyfail" ] && exit 0
        shift
        for f in "$@"; do
          case "$f" in
            files/report.txt) : > "$R" ;;
            files/runs.txt) rm -f "$S/runs" ;;
            files/go_open.txt) rm -f "$S/go_open" ;;
            *) : ;;
          esac
        done ;;
      sh)
        # Real adb, faithfully: `adb shell run-as pkg sh -c 'rm -f x'` has its quotes stripped by the
        # LOCAL shell before adb runs, so the device sees `sh -c rm -f x` - the command is "rm" and
        # the rest are $0 and $1, so it deletes nothing. A stub that re-joined those words would
        # report success for a clean-up that never happened, which is exactly what it did once.
        if [ "${2:-}" = "-c" ] && [ "${3:-}" = "rm" ]; then
          echo "$*" >> "$S/sh_c_used"
          exit 0
        fi
        shift 2 2>/dev/null || true
        body="$*"
        case "$body" in
          # The lifecycle program watches files/rotate.txt and calls screen::lock / screen::unlock
          # through the reflection bridge. The stub answers the way the app does: the lock line the
          # script reads back, and the orientation event the platform delivers afterwards in the same
          # run. Without this the three in-app lock assertions failed on a device where nothing was
          # wrong, which is the stub being incomplete, not the script.
          *rotate.txt*)
            if [ "$MODE" = "nolock" ]; then
              # A device that never answers the lock: the FAIL path has to stay exercised, or a stub
              # that always replies would delete the assertions these tests exist to check.
              :
            else
              # The boot the app is on now, which is the last one it published: after a restart that
              # is the new instance's number, and the script asserts the event came from the same run.
              b=$(grep '^boot=' "$R" 2>/dev/null | tail -1 | sed 's/^boot=//'); b=${b:-$(runs)}
              case "$body" in
                *landscape*) append "lock=landscape locked=landscape"; append "orient=landscape boot=$b" ;;
                *auto*) append "lock=auto locked=auto"; append "orient=portrait boot=$b" ;;
              esac
            fi ;;
          *go_open*)
            echo 1 > "$S/go_open"
            if [ "$MODE" = "noqueries" ]; then append "open=channel::open no_handler"; else append "open=ok"; fi ;;
          *)
            # Same rule one level down: a body this stub does not implement is named and exits 97.
            # This is the level where the in-app lock was dropped - the arm above did not exist, the
            # body fell through the case, and the silence was read as an app that never answered.
            echo "fake-adb: UNIMPLEMENTED: run-as $PKG sh -c ${body}" >&2
            exit 97 ;;
        esac ;;
      ls) echo "total 4"; echo "-rw-r--r-- 1 u0_a1 u0_a1 120 report.txt" ;;
      pidof) cat "$S/pid" 2>/dev/null ;;
      settings)
        shift
        case "${1:-}" in
          put) echo "${4:-0}" > "$S/user_rotation" ;;
          get) cat "$S/user_rotation" 2>/dev/null || echo 0 ;;
          *) : ;;
        esac ;;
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
  *)
    # A stub that ignores a command it does not implement turns its own silence into a
    # product-sounding failure. The in-app lock section waited for lines no handler ever wrote, and
    # the sentence that came out accused the app: the fixture had simply never been taught the
    # command. Anything unimplemented is named, on stderr, with exit 97, so a fixture gap reads as a
    # fixture gap and the next person does not have to trace it back from an accusation.
    echo "fake-adb: UNIMPLEMENTED: $cmd ${ARGS:-}" >&2
    exit 97 ;;
esac
exit 0
