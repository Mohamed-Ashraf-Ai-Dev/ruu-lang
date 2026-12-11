#!/usr/bin/env python3
"""Divide one frame between the drawing classes from the switch-off probe's pairs of absolutes.

WHAT THE PROBE GIVES. One line per mask: the frames it ran, the milliseconds they took, the per-frame
microseconds, and the call counters the frame asked for. The masks are 0 (nothing off), 1 text, 2 card
and its shadow, 4 glow, 8 panel, and 15 everything. Each class's cost is the difference between the
all-on absolute and the absolute with that class off - two numbers measured in this app on this device,
with nothing modelled in between.

WHAT THIS REFUSES. A mask with no line or a zero figure; a printed delta that does not equal the
difference of its own two absolutes, because a delta nobody can recompute is a number with no source;
four deltas that add to more than the all-off delta, because a frame cannot cost less than the work
taken out of it; and a class the screen never draws whose delta is larger than the noise, because that
means the mask changed something other than the class.

THE REMAINDER HAS NO CLASS. What the four deltas do not account for is printed as a remainder and is
never assigned to a phase by subtraction.
"""
import re
import sys

NOISE_US = 200          # floor for "a delta this small is noise" on a class the screen does not draw
NOISE_FRACTION = 0.03   # and the floor is raised to this share of the frame, because a two-second
                        # batch on an emulator varies by more than 200 us between runs of the same mask
SUM_SLACK_FRACTION = 0.02  # how far the four deltas may exceed the all-off delta, for measurement noise
MASK = re.compile(r"switchprobe mask (\d+) frames (\d+) ms (\d+) per_frame_us (\d+) counts txt (\d+) card (\d+) glow (\d+) panel (\d+)")
DELTA = re.compile(r"switchprobe delta (\w+) on_us (\d+) off_us (\d+) delta_us (-?\d+)")
REMAINDER = re.compile(r"switchprobe remainder on_us (\d+) sum_deltas_us (-?\d+) remainder_us (-?\d+)")
ALL_OFF = re.compile(r"switchprobe all_off on_us (\d+) off_us (\d+) delta_us (-?\d+) sum_deltas_us (-?\d+)")

CLASSES = [(1, "text"), (2, "card"), (4, "glow"), (8, "panel")]
COUNT_FIELD = {"text": 5, "card": 6, "glow": 7, "panel": 8}


def fail(msg):
    print(f"::error::switch-split: {msg}")
    sys.exit(1)


def main(argv):
    if len(argv) != 3:
        fail("usage: switch-split.py <capture> <tag>")
    path, tag = argv[1], argv[2]
    try:
        with open(path, "r", errors="replace") as f:
            text = f.read()
    except OSError as e:
        fail(f"the {tag} capture could not be read: {e}")

    masks = {}
    for m in MASK.finditer(text):
        off = int(m.group(1))
        frames, ms, us = int(m.group(2)), int(m.group(3)), int(m.group(4))
        if frames <= 0 or ms <= 0 or us <= 0:
            fail(f"the {tag} run printed mask {off} with frames {frames}, ms {ms}, per_frame_us {us}: "
                 f"a figure with a zero in it is not a measurement")
        masks[off] = {"frames": frames, "ms": ms, "us": us,
                      "counts": {"text": int(m.group(5)), "card": int(m.group(6)),
                                 "glow": int(m.group(7)), "panel": int(m.group(8))}}
    for need in (0, 1, 2, 4, 8, 15):
        if need not in masks:
            fail(f"the {tag} run has no line for mask {need}, so that class was not measured")

    printed = {}
    for m in DELTA.finditer(text):
        printed[m.group(1)] = (int(m.group(2)), int(m.group(3)), int(m.group(4)))
    for _, name in CLASSES:
        if name not in printed:
            fail(f"the {tag} run printed no delta for {name}")

    all_us = masks[0]["us"]
    print(f"switch-split: {tag} all-on {all_us} us a frame over {masks[0]['frames']} frames, "
          f"counts per frame " + " ".join(
              f"{n} {masks[0]['counts'][n] / masks[0]['frames']:.1f}" for _, n in CLASSES))

    deltas = {}
    for bit, name in CLASSES:
        on_us, off_us, d_us = printed[name]
        if on_us != all_us:
            fail(f"the {tag} {name} delta was printed against {on_us} us, not the all-on {all_us} us")
        if off_us != masks[bit]["us"]:
            fail(f"the {tag} {name} delta was printed against mask {bit} reading {off_us} us, but that "
                 f"mask's own line reads {masks[bit]['us']} us")
        if d_us != on_us - off_us:
            fail(f"the {tag} {name} delta reads {d_us} us and its own two absolutes differ by "
                 f"{on_us - off_us} us, so the delta was not measured")
        drawn = masks[0]["counts"][name] / masks[0]["frames"]
        noise = max(NOISE_US, int(NOISE_FRACTION * all_us))
        deltas[name] = d_us
        share = 100.0 * d_us / all_us if all_us else 0.0
        print(f"switch-split: {tag} {name:<6} on {on_us} off {off_us} delta {d_us} us "
              f"({share:5.1f}% of the frame, {drawn:.1f} calls a frame)")
        if drawn == 0:
            if abs(d_us) > noise:
                fail(f"the {tag} screen draws no {name} ({drawn:.1f} calls a frame) yet switching it off "
                     f"moved the frame by {d_us} us, over the {noise} us noise: the mask is changing "
                     f"something other than that class")
            print(f"switch-split: {tag} {name:<6} is not drawn on this screen, so its delta is noise and "
                  f"it is not in the split")

    total = sum(deltas.values())
    rem = all_us - total
    print(f"switch-split: {tag} the four deltas add to {total} us of a {all_us} us frame; "
          f"remainder {rem} us with no class attached ({100.0 * rem / all_us:.1f}%)")

    m = ALL_OFF.search(text)
    if not m:
        fail(f"the {tag} run printed no all-off line, so nothing bounds the four deltas from above")
    a_on, a_off, a_d, a_sum = (int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)))
    if a_on != all_us:
        fail(f"the {tag} all-off line was printed against {a_on} us, not the all-on {all_us} us")
    if a_d != a_on - a_off:
        fail(f"the {tag} all-off delta reads {a_d} us and its own two absolutes differ by "
             f"{a_on - a_off} us")
    if a_sum != total:
        fail(f"the {tag} all-off line carries {a_sum} us for the four deltas and they add to {total} us")
    slack = max(int(SUM_SLACK_FRACTION * abs(a_d)), NOISE_US)
    print(f"switch-split: {tag} all classes off costs {a_d} us a frame; the four deltas add to {total} us, "
          f"a gap of {a_d - total} us against a declared slack of {slack} us")
    if total - a_d > slack:
        fail(f"the {tag} four deltas add to {total} us but switching every class off only saves {a_d} us, "
             f"so the deltas are not measuring what they claim")
    print(f"switch-split: PASS {tag} the frame is divided into four measured deltas and a remainder of "
          f"{rem} us, and the deltas fit inside the all-off cost of {a_d} us")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
