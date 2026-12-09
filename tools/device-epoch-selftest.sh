#!/bin/bash
# The launch epoch is pid:starttime from /proc/<pid>/stat, and starttime is field 22 - but field 2 is
# the command name in parentheses and may itself contain spaces and parentheses, so a plain split on
# whitespace shifts every field after it. This checks the parse against a name that has both, using
# the function as it is written in tools/device-tests-bridge.sh, so the fixture cannot drift away from
# the code it is checking. Host only: no device, no emulator, no APK.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
bridge="$here/device-tests-bridge.sh"
[ -f "$bridge" ] || { echo "::error::$bridge not found, so the epoch parse cannot be checked" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# A stand-in for adb that answers with a fixture line when one is set, and otherwise runs the remote
# command locally, which is how the no-process case below is checked.
cat > "$tmp/adb" <<'FAKE'
#!/bin/sh
[ "${1:-}" = "shell" ] && shift
if [ -n "${FAKE_STAT:-}" ] && [ -f "${FAKE_STAT}" ]; then cat "${FAKE_STAT}"; exit 0; fi
exec sh -c "$*"
FAKE
chmod +x "$tmp/adb"

# The two functions, as shipped.
sed -n '/^SEEN_EPOCHS=/,/^}/p;/^launch_is_new()/,/^}/p' "$bridge" > "$tmp/helpers.sh"
[ -s "$tmp/helpers.sh" ] || { echo "::error::pid_epoch/launch_is_new are not in $bridge where this check expects them" >&2; exit 1; }
. "$tmp/helpers.sh"

ADB="$tmp/adb"
fails=0
check() { # check <name> <want> <got>
  if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1: want '$2', got '$3'"; fails=$((fails+1)); fi
}

# A command name with a space and a parenthesis of its own. Field 22 of this line is 28222; a split on
# whitespace reads field 22 as 0, because "(foo)" and "bar)" take two slots instead of one.
printf '%s\n' '1307 (foo) bar) S 1 1307 1307 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 1 0 28222 1234567 100 18446744073709551615' > "$tmp/stat"
FAKE_STAT="$tmp/stat"; export FAKE_STAT
PKG='dev.ruu.bridgedevice'
check 'a command name with a space and a parenthesis' '1307:28222' "$(pid_epoch)"
check 'a whitespace split would have read a different field' '0' "$(awk '{print $22}' "$tmp/stat")"

# A plain name still reads the same field.
printf '%s\n' '99 (plain) S 1 99 99 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 1 0 4242 1234567 100 0' > "$tmp/stat2"
FAKE_STAT="$tmp/stat2"; export FAKE_STAT
PKG='plain'
check 'a plain command name' '99:4242' "$(pid_epoch)"

# No process at all is empty, not a stale value.
FAKE_STAT="$tmp/absent"; export FAKE_STAT
PKG='nothing-here'
check 'no process gives no epoch' '' "$(pid_epoch)"

# The epoch is compared as one pid:starttime string, so a pid that a new instance reuses does not
# match on its pid half alone.
launch_is_new '1307:28222' '1307:28222' && { echo 'FAIL  the same token was accepted as a new launch'; fails=$((fails+1)); } || echo 'PASS  the same token is refused'
SEEN_EPOCHS=' 1307:28222 '
launch_is_new '1307:28222' '' && { echo 'FAIL  an epoch this run already accepted was accepted again'; fails=$((fails+1)); } || echo 'PASS  an epoch this run already accepted is refused'
launch_is_new '1307:99999' '' && echo 'PASS  a reused pid with a new starttime is a new launch' || { echo 'FAIL  a reused pid with a new starttime was refused'; fails=$((fails+1)); }
launch_is_new '' '' && { echo 'FAIL  an empty epoch was accepted'; fails=$((fails+1)); } || echo 'PASS  an empty epoch is refused'

if [ "$fails" -ne 0 ]; then
  echo "::error::$fails epoch-parse check(s) failed; the launch readiness check would be decided by a parse that does not read starttime"
  exit 1
fi
echo "the epoch parse reads starttime through a command name with a space and a parenthesis"
