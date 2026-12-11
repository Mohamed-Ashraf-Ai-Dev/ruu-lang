#!/bin/bash
# The one place a CI step calls adb from, so a new step cannot be written without the cap.
#
# emu-boot.sh has carried the reason for years in a comment: "adb logcat -d and friends block on
# '- waiting for device -' forever when no device is online, which turned a 1-second failure into a 30-minute
# stall once". On 2026-12-11 two new steps walked straight into it anyway - the trim step sat from 07:50Z and
# the site step from 07:56Z, both past thirty minutes with no log, and both had to be cancelled - because a
# note in another file is not a guard. So the cap lives here, every step sources this file, and
# tools/ci/check-adb-capped.sh fails the bench job if a step calls adb without it.
#
# Usage in a step script:
#   . "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
#   adbt shell getconf PAGESIZE
#
# The second half of the rule is the caller's: a wait loop is bounded by the WALL CLOCK, never by a count of
# polls, because 240 polls at a 60-second cap is four hours, and a stall then looks exactly like work. Every
# step that waits prints its elapsed time beside what it was waiting for.

TO() {
  if command -v timeout >/dev/null 2>&1; then timeout "$@"
  elif command -v gtimeout >/dev/null 2>&1; then gtimeout "$@"
  else local _t="$1"; shift; "$@"
  fi
}

# One adb call, capped. The cap is generous for a live device (every call here takes well under a second) and
# short enough that a device which has stopped answering fails the step instead of holding the runner.
ADB_CAP_SECONDS=${ADB_CAP_SECONDS:-60}
adbt() { TO "$ADB_CAP_SECONDS" adb "$@"; }
