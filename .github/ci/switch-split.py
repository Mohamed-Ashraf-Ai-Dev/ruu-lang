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
MASK = re.compile(r"switchprobe mask (\d+) frames (\d+) ms (\d+) per_frame_us (\d+)"
                   r"(?: per_frame_ns (\d+))? counts txt (\d+) card (\d+) glow (\d+) panel (\d+)")
DELTA = re.compile(r"switchprobe delta (\w+) on_us (\d+) off_us (\d+) delta_us (-?\d+)")
REMAINDER = re.compile(r"switchprobe remainder on_us (\d+) sum_deltas_us (-?\d+) remainder_us (-?\d+)")
ALL_OFF = re.compile(r"switchprobe all_off on_us (\d+) off_us (\d+) delta_us (-?\d+) sum_deltas_us (-?\d+)")
NO_CLEAR = re.compile(r"switchprobe no_clear on_us (\d+) off_us (\d+) delta_us (-?\d+)")
NO_SCREEN = re.compile(r"switchprobe no_screen on_us (\d+) off_us (\d+) delta_us (-?\d+)")
NO_PRIM = re.compile(r"switchprobe no_primitives on_us (\d+) off_us (\d+) delta_us (-?\d+)")
NO_MEASURE = re.compile(r"switchprobe no_measure on_us (\d+) off_us (\d+) delta_us (-?\d+)")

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
        ns = int(m.group(5)) if m.group(5) is not None else None
        # A frame under a microsecond prints 0 in whole microseconds, which is a floor and not a failed
        # measurement. Where the probe printed nanoseconds, a zero microsecond figure is allowed as long
        # as the nanoseconds are positive; the class masks must still be positive in microseconds.
        if frames <= 0 or ms <= 0 or us < 0 or (us == 0 and (ns is None or ns <= 0)):
            fail(f"the {tag} run printed mask {off} with frames {frames}, ms {ms}, per_frame_us {us}, "
                 f"per_frame_ns {ns}: a figure with a zero in it is not a measurement")
        masks[off] = {"frames": frames, "ms": ms, "us": us, "ns": ns,
                      "counts": {"text": int(m.group(6)), "card": int(m.group(7)),
                                 "glow": int(m.group(8)), "panel": int(m.group(9))}}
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
    # THE REMAINDER SPLIT, when the probe measured it. The clear is not a drawing class, so it is not
    # one of the four deltas; it is the difference between the all-off frame and the same frame with the
    # clear switched off as well (mask 31). Optional rather than required: a capture from a probe built
    # before this existed still passes, and says so, instead of going red for a missing line.
    nc = NO_CLEAR.search(text)
    dc = printed.get("clear")
    if nc is None or dc is None:
        print(f"switch-split: {tag} this capture carries no clear mask, so the remainder of {rem} us "
              f"stays unsplit")
    else:
        c_on, c_off, c_d = int(nc.group(1)), int(nc.group(2)), int(nc.group(3))
        if c_on != a_off:
            fail(f"the {tag} clear delta was printed against {c_on} us, not the all-off {a_off} us")
        if c_d != c_on - c_off:
            fail(f"the {tag} clear delta reads {c_d} us and its own two absolutes differ by "
                 f"{c_on - c_off} us, so the delta was not measured")
        if dc[0] != c_on or dc[1] != c_off or dc[2] != c_d:
            fail(f"the {tag} clear line and its delta disagree: the line says {c_on} to {c_off} "
                 f"({c_d} us) and the delta says {dc[0]} to {dc[1]} ({dc[2]} us)")
        if c_d < -max(NOISE_US, int(NOISE_FRACTION * all_us)):
            fail(f"the {tag} clear reads {c_d} us, which is negative beyond the noise: switching the "
                 f"clear off cannot make the frame dearer")
        rest = a_off - c_d
        print(f"switch-split: {tag} clear  on {c_on} off {c_off} delta {c_d} us "
              f"({100.0 * c_d / all_us:5.1f}% of the frame) - the frame's own clear, which is not a "
              f"drawing class")
        print(f"switch-split: {tag} the remainder of {rem} us divides as the clear {c_d} us and "
              f"{rest} us with nothing attached at all ({100.0 * rest / all_us:.1f}% of the frame)")
        if rest < -slack:
            fail(f"the {tag} clear delta of {c_d} us is larger than the all-off frame's own {rem} us "
                 f"remainder by more than the {slack} us slack, so the two were not measured on the "
                 f"same frame")
    # THE SCREEN'S OWN WORK, when the probe measured it. Mask 63 is the four classes and the clear off
    # plus bit 32, which returns from the frame before the screen is drawn. The difference between the
    # two is the layout, the strings and the primitives no class covers - the share the class split
    # could only call a remainder - and what is left at 63 is the frame's floor.
    s_d = None
    ns = NO_SCREEN.search(text)
    ds = printed.get("screen")
    if ns is None or ds is None:
        print(f"switch-split: {tag} this capture carries no screen mask, so what the screen's own code "
              f"costs is not in it")
    else:
        s_on, s_off, s_d = int(ns.group(1)), int(ns.group(2)), int(ns.group(3))
        if s_d != s_on - s_off:
            fail(f"the {tag} screen delta reads {s_d} us and its own two absolutes differ by "
                 f"{s_on - s_off} us, so the delta was not measured")
        if ds[0] != s_on or ds[1] != s_off or ds[2] != s_d:
            fail(f"the {tag} screen line and its delta disagree: the line says {s_on} to {s_off} "
                 f"({s_d} us) and the delta says {ds[0]} to {ds[1]} ({ds[2]} us)")
        if s_d < -max(NOISE_US, int(NOISE_FRACTION * all_us)):
            fail(f"the {tag} screen's own code reads {s_d} us, negative beyond the noise: skipping it "
                 f"cannot make the frame dearer")
        print(f"switch-split: {tag} screen on {s_on} off {s_off} delta {s_d} us "
              f"({100.0 * s_d / all_us:5.1f}% of the frame) - the layout, the strings and the drawing "
              f"no class covers, with every class and the clear already off")
        floor = s_off if s_off > 0 else (masks[63]["ns"] / 1000.0 if masks.get(63, {}).get("ns") else 0.0)
        print(f"switch-split: {tag} the frame's floor with nothing drawn and no screen code is "
              f"{floor:.2f} us ({100.0 * floor / all_us:.1f}% of the frame)")
        # The screen delta is measured against mask 31 (the classes and the clear off), not against the
        # all-off mask 15: the screen's own code is what is left once nothing is drawn at all.
        if 31 not in masks:
            fail(f"the {tag} capture has a screen delta but no mask 31 line, so the frame it was "
                 f"measured against is not in the capture")
        if s_on != masks[31]["us"]:
            fail(f"the {tag} screen delta was printed against {s_on} us, not mask 31's "
                 f"{masks[31]['us']} us")
    # MEASURING AGAINST DRAWING, when the probe measured it. Mask 95 is mask 31 with bit 64, which makes
    # every text width a constant: the same strings and the same number of draws, with no shaping and no
    # measure. What it takes out of the screen's own work is the part every Ruu app pays.
    nm = NO_MEASURE.search(text)
    dm = printed.get("measure")
    if nm is None or dm is None:
        print(f"switch-split: {tag} this capture carries no measure mask, so measuring is not separated "
              f"from drawing in it")
    else:
        m_on, m_off, m_d = int(nm.group(1)), int(nm.group(2)), int(nm.group(3))
        if m_d != m_on - m_off:
            fail(f"the {tag} measure delta reads {m_d} us and its own two absolutes differ by "
                 f"{m_on - m_off} us, so the delta was not measured")
        if dm[0] != m_on or dm[1] != m_off or dm[2] != m_d:
            fail(f"the {tag} measure line and its delta disagree: the line says {m_on} to {m_off} "
                 f"({m_d} us) and the delta says {dm[0]} to {dm[1]} ({dm[2]} us)")
        # Measured against the all-on frame: with the text class off almost nothing measures, so a pair
        # of masks both above 31 would compare two frames that both do none of the work in question.
        if m_on != all_us:
            fail(f"the {tag} measure delta was printed against {m_on} us, not the all-on "
                 f"{all_us} us")
        if m_d < -max(NOISE_US, int(NOISE_FRACTION * all_us)):
            fail(f"the {tag} measuring reads {m_d} us, negative beyond the noise: a constant width "
                 f"cannot make the frame dearer")
        print(f"switch-split: {tag} measure on {m_on} off {m_off} delta {m_d} us "
              f"({100.0 * m_d / all_us:5.1f}% of the frame) - the shaping and measuring of every run, "
              f"with the same strings drawn the same number of times")
        if s_d is None:
            print(f"switch-split: {tag} measuring is {m_d} us of the frame, but this capture has no "
                  f"screen mask, so its share of the screen's own work is not in it")
        else:
            print(f"switch-split: {tag} measuring is {100.0 * m_d / all_us:.1f} per cent of the frame; "
                  f"the screen's own work is {100.0 * s_d / all_us:.1f} per cent of it")
    # THE SCREEN'S OWN WORK BY OWNER. Mask 159 is mask 31 with bit 128, which switches off every drawing
    # primitive no class covers. The difference is what this screen's own drawing costs; what is left is
    # the layout and the strings, which a screen pays whatever it draws.
    npr = NO_PRIM.search(text)
    dp = printed.get("primitives")
    if npr is None or dp is None:
        print(f"switch-split: {tag} this capture carries no primitives mask, so the screen's drawing is "
              f"not separated from its layout in it")
    else:
        p_on, p_off, p_d = int(npr.group(1)), int(npr.group(2)), int(npr.group(3))
        if p_d != p_on - p_off:
            fail(f"the {tag} primitives delta reads {p_d} us and its own two absolutes differ by "
                 f"{p_on - p_off} us, so the delta was not measured")
        if dp[0] != p_on or dp[1] != p_off or dp[2] != p_d:
            fail(f"the {tag} primitives line and its delta disagree")
        if p_d < -max(NOISE_US, int(NOISE_FRACTION * all_us)):
            fail(f"the {tag} primitives read {p_d} us, negative beyond the noise")
        print(f"switch-split: {tag} primitives on {p_on} off {p_off} delta {p_d} us "
              f"({100.0 * p_d / all_us:5.1f}% of the frame) - this screen's own drawing, no class covers it")
        print(f"switch-split: {tag} the screen's own work splits as {p_d} us of drawing and {p_off} us of "
              f"layout and strings ({100.0 * p_off / all_us:.1f}% of the frame)")
    print(f"switch-split: PASS {tag} the frame is divided into four measured deltas and a remainder of "
          f"{rem} us, and the deltas fit inside the all-off cost of {a_d} us")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
