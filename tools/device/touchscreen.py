#!/usr/bin/env python3
"""Find the emulator's touchscreen node and build a two-finger gesture for it.

adb's `input` can only send one pointer, so a real second finger has to be written to the
touchscreen's evdev node with sendevent. That means knowing two things the shell cannot work out
cheaply: which node advertises ABS_MT_POSITION_X/Y, and the raw range those axes use, because the
kernel's coordinates are not pixels.

  touchscreen.py find   < getevent-pl.txt        -> "<node> <max_x> <max_y>" or nothing
  touchscreen.py send   <node> <max_x> <max_y> <screen_w> <screen_h> <x0> <y0> <x1> <y1>
                                                 -> sendevent lines, one per line

Protocol B (slots), which is what every modern touchscreen speaks: a slot is selected with
ABS_MT_SLOT, given a tracking id with ABS_MT_TRACKING_ID, positioned with ABS_MT_POSITION_X/Y, and
the whole frame is committed with SYN_REPORT. Lifting is a tracking id of -1 per slot.
"""
import re
import sys

ABS_MT_SLOT = 47
ABS_MT_TRACKING_ID = 57
ABS_MT_POSITION_X = 53
ABS_MT_POSITION_Y = 54
SYN_REPORT = 0
EV_ABS = 3
EV_KEY = 1
BTN_TOUCH = 330


def find(text):
    node = None
    maxx = maxy = None
    best = None
    for line in text.splitlines():
        m = re.match(r"add device \d+: (\S+)", line.strip())
        if m:
            if node and maxx and maxy:
                best = (node, maxx, maxy)
                break
            node, maxx, maxy = m.group(1), None, None
            continue
        m = re.search(r"ABS_MT_POSITION_X\s*:.*max\s+(\d+)", line)
        if m and node:
            maxx = int(m.group(1))
        m = re.search(r"ABS_MT_POSITION_Y\s*:.*max\s+(\d+)", line)
        if m and node:
            maxy = int(m.group(1))
    if node and maxx and maxy:
        best = (node, maxx, maxy)
    return best


def raw(v, extent, limit):
    if limit <= 0:
        return 0
    r = int(round(v * extent / float(limit)))
    return max(0, min(extent, r))


def send(node, maxx, maxy, sw, sh, x0, y0, x1, y1):
    ax0, ay0 = raw(x0, maxx, sw), raw(y0, maxy, sh)
    ax1, ay1 = raw(x1, maxx, sw), raw(y1, maxy, sh)
    out = []
    out.append((EV_KEY, BTN_TOUCH, 1))
    out.append((EV_ABS, ABS_MT_SLOT, 0))
    out.append((EV_ABS, ABS_MT_TRACKING_ID, 100))
    out.append((EV_ABS, ABS_MT_POSITION_X, ax0))
    out.append((EV_ABS, ABS_MT_POSITION_Y, ay0))
    out.append((EV_ABS, ABS_MT_SLOT, 1))
    out.append((EV_ABS, ABS_MT_TRACKING_ID, 101))
    out.append((EV_ABS, ABS_MT_POSITION_X, ax1))
    out.append((EV_ABS, ABS_MT_POSITION_Y, ay1))
    out.append((SYN_REPORT, 0, 0))
    # A move, so the check sees that both slots keep their identity rather than two taps.
    out.append((EV_ABS, ABS_MT_SLOT, 0))
    out.append((EV_ABS, ABS_MT_POSITION_X, raw(x0 + 40, maxx, sw)))
    out.append((EV_ABS, ABS_MT_POSITION_Y, raw(y0 + 40, maxy, sh)))
    out.append((EV_ABS, ABS_MT_SLOT, 1))
    out.append((EV_ABS, ABS_MT_POSITION_X, raw(x1 - 40, maxx, sw)))
    out.append((EV_ABS, ABS_MT_POSITION_Y, raw(y1 - 40, maxy, sh)))
    out.append((SYN_REPORT, 0, 0))
    # Lift: tracking id -1 per slot, then a final SYN_REPORT.
    out.append((EV_ABS, ABS_MT_SLOT, 0))
    out.append((EV_ABS, ABS_MT_TRACKING_ID, -1))
    out.append((EV_ABS, ABS_MT_SLOT, 1))
    out.append((EV_ABS, ABS_MT_TRACKING_ID, -1))
    out.append((EV_KEY, BTN_TOUCH, 0))
    out.append((SYN_REPORT, 0, 0))
    for t, c, v in out:
        print("sendevent %s %d %d %d" % (node, t, c, v))


def main(argv):
    if len(argv) < 2:
        print(__doc__, file=sys.stderr)
        return 2
    if argv[1] == "find":
        got = find(sys.stdin.read())
        if got:
            print("%s %d %d" % got)
        return 0
    if argv[1] == "send":
        node, maxx, maxy, sw, sh, x0, y0, x1, y1 = argv[2:11]
        send(node, int(maxx), int(maxy), int(sw), int(sh), int(x0), int(y0), int(x1), int(y1))
        return 0
    print("unknown mode %s" % argv[1], file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
