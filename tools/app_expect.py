#!/usr/bin/env python3
# app_expect.py <logfile> <regex> : did the app print the line this run requires?
#
# A screenshot nobody can fail on is decoration. The app stage can already assert three things - the
# app is running, the PNG has pixels in it, and the kit built a device font chain - and none of them
# says the app COMPUTED the thing the run exists to check. A collapsed label draws a usable frame and
# a resolved face; the picture looks fine and the job is green.
#
# So this reads the device log for a line matching <regex>, and fails the run when no line matches or
# when the line it finds says ok=false. The ok=false convention is the same one the kitface line uses:
# the app knows whether its own number is right, and saying so is cheaper than a host guessing from
# pixels.
#
# The failure quotes what it actually saw. "Expected line missing" leaves the next person inferring
# whether the app printed glyphs=5 or printed nothing at all, and those are different defects.
#
# Exit 0 when a line matches and does not say ok=false; 1 (having said why, and quoted the log)
# otherwise. No third-party modules: this runs on a bare runner.
import re
import sys

TAIL = 15


def main(argv):
    if len(argv) != 3:
        print("app_expect: usage: app_expect.py <logfile> <regex>")
        return 2
    path, pattern = argv[1], argv[2]
    try:
        with open(path, "r", errors="replace") as f:
            lines = [l.rstrip("\n") for l in f]
    except OSError as e:
        print("app_expect: cannot read the device log: %s" % e)
        return 1
    try:
        rx = re.compile(pattern)
    except re.error as e:
        print("app_expect: the expected-line pattern is not a valid regex (%s): %r" % (e, pattern))
        return 2
    seen = [l for l in lines if l.strip()]
    hits = [l for l in seen if rx.search(l)]
    if not hits:
        print("app_expect: no line matched %r. The app printed %d non-empty log line(s); the last %d:"
              % (pattern, len(seen), min(TAIL, len(seen))))
        for l in seen[-TAIL:]:
            print("  | " + l)
        return 1
    line = hits[-1]
    if "ok=false" in line:
        print("app_expect: the app printed the required line and said it is wrong:")
        print("  | " + line)
        return 1
    print("app_expect: " + line)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
