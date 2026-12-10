#!/usr/bin/env python3
"""Price the shadow composite in three parts - the Ruu walk, the seam calls, the native blend - or refuse.

    python3 .github/ci/composite-split.py <label> <compositeprobe output file> [class split output file]

The composite was 43% of a steady stats frame with its mask cached, and the question that decides the next
fix is which part of it costs: the Ruu walk over the cached buffer, the calls it makes into native code,
or the native blend itself. One subtraction of the row path from the per-cell path cannot answer that - it
has two unknowns in it and assumes the two seam entries cost the same - so the probe measures the parts:

  - the seam entries are CALIBRATED: a million blend_rect calls at one pixel and at sixteen, the same for
    blend_span. One pixel is what a call costs from Ruu; the difference over fifteen pixels is the native
    per-pixel cost, per entry;
  - the walk is MEASURED by drawing the same box with a transparent mask: same function, same cache, same
    loop, no seam call;
  - the native blend is what is left of the box's real time after its walk and its calls.

The box and the frame are drawn at the SAME shadow scale, and the rates are carried between them in SPAN
CALLS rather than in cells: a span call is the unit both produce at that scale, and using it needs no
assumption about how many device pixels one mask cell covers. The first version carried cells and never set
the scale at all, so it priced the default full grid - a configuration the app does not run - and its parts
came to 758 us against the class split's own 436 us for the same screen. That is why the scale is checked
here and why the frame's prediction is checked against the class split's independent measurement whenever
that file is passed in.

Refusals, each one a case where arithmetic would still produce three numbers that look like a measurement:
  - a missing line of any section; prof_on not 1 (the counters are not kept); the probe's shadow scale not
    the app's, so the frame is a configuration nobody runs;
  - a calibration where sixteen pixels are no slower than one: the per-pixel cost would be zero or
    negative and every share computed from it would be nonsense;
  - a transparent box that costs as much as the real one, or a real box cheaper than its own walk plus its
    own calls: the parts do not fit;
  - more device pixels blended per span call than a cell can cover;
  - the per-cell path off the calibrated prediction by more than 25%;
  - a repeat past 10%, for the box and for the frame;
  - the frame's predicted composite more than 25% away from the class split's measured one.

tests/composite-split.sh drives each of those through this file and has to see it refuse.
"""
import re
import sys

HEAD = re.compile(r"masrofy compositeprobe prof_on (\d+).* shadow_scale (\d+)")
KLINE = re.compile(r"masrofy compositeprobe canvas k (\d+)")
CAL = re.compile(r"masrofy calcost (rect|span) calls (\d+) (?:side|len) (\d+) ms (\d+)")
BOX = re.compile(r"masrofy compositebox (\w+) mode (\d+) iters (\d+) ms (\d+) us_per_box (\d+) "
                 r"span (\d+) brect (\d+)")
FRAME = re.compile(r"masrofy composite (\w+) mode (\d+) frames (\d+) ms (\d+) us_per_frame (\d+) "
                   r"span (\d+) brect (\d+)")
SPLIT = re.compile(r"masrofy split summary base_us=(\d+) text_us=(\d+) chart_us=(\d+) "
                   r"composite_us=(\d+)")
BOX_NEED = ["zero", "real", "cell", "zero_again"]
FRAME_NEED = ["run", "cell", "run_again"]
DRIFT_LIMIT = 10
PREDICT_LIMIT = 25
SPLIT_LIMIT = 25
APP_SHADOW_SCALE = 1
# One mask cell covers a k x k block of device pixels, so a span call blends at most 4 of them at the half
# grid the app ships with, and 9 at the coarsest gfx allows. Anything over that is not a cell's worth.
MAX_PIXELS_PER_SPAN = 9.0


def read(path):
    prof, scale, k = None, None, None
    cal, box, frame = {}, {}, {}
    with open(path, errors="replace") as f:
        for line in f:
            h = HEAD.search(line)
            if h:
                prof, scale = int(h.group(1)), int(h.group(2))
            m = KLINE.search(line)
            if m:
                k = int(m.group(1))
            m = CAL.search(line)
            if m:
                # A rect line gives the side of a square, a span line gives a length; both are stored by
                # the pixel count they blend, so the two entries are compared at the same work per call.
                n = int(m.group(3))
                pixels = n * n if m.group(1) == "rect" else n
                cal[(m.group(1), pixels)] = dict(calls=int(m.group(2)), ms=int(m.group(4)))
            m = BOX.search(line)
            if m:
                box[m.group(1)] = dict(mode=int(m.group(2)), iters=int(m.group(3)),
                                       us=int(m.group(5)), span=int(m.group(6)), brect=int(m.group(7)))
            m = FRAME.search(line)
            if m:
                frame[m.group(1)] = dict(mode=int(m.group(2)), frames=int(m.group(3)),
                                         us=int(m.group(5)), span=int(m.group(6)), brect=int(m.group(7)))
    return prof, scale, k, cal, box, frame


def per_call_us(entry):
    return entry["ms"] * 1000.0 / entry["calls"]


def per_pixel_us(one, sixteen):
    return (sixteen["ms"] - one["ms"]) * 1000.0 / (one["calls"] * 15.0)


def main(argv):
    if len(argv) not in (3, 4):
        sys.exit("usage: composite-split.py <label> <compositeprobe output file> [class split output]")
    label, path = argv[1], argv[2]
    split_path = argv[3] if len(argv) == 4 else None
    prof, scale, k, cal, box, frame = read(path)

    if prof != 1:
        sys.exit(f"::error::{label}: the composite probe ran with prof_on={prof}, so the counters it "
                 "prints are not kept and its call counts mean nothing")
    if scale != APP_SHADOW_SCALE:
        sys.exit(f"::error::{label}: the probe drew at shadow scale {scale} and the app ships scale "
                 f"{APP_SHADOW_SCALE} (examples/masrofy/main.ruu calls gfx::shadow_scale(1)), so its "
                 "frame is a configuration nobody runs and its parts do not price the shipped screen")
    if k != 1:
        sys.exit(f"::error::{label}: the probe's canvas is drawn at k={k} device pixels per logical unit, "
                 "so a span count is not the mask's own count and the parts cannot be read")
    for name in ("rect", "span"):
        for n in (1, 16):
            if (name, n) not in cal:
                sys.exit(f"::error::{label}: the calibration printed no line for {name} at {n} "
                         f"pixel(s), so the cost of a {name} call was never measured")
    for need, table, what in ((BOX_NEED, box, "box"), (FRAME_NEED, frame, "frame")):
        missing = [n for n in need if n not in table]
        if missing:
            sys.exit(f"::error::{label}: the composite probe printed no {what} line for "
                     f"{', '.join(missing)}")

    o_rect = per_call_us(cal[("rect", 1)])
    o_span = per_call_us(cal[("span", 1)])
    px_rect = per_pixel_us(cal[("rect", 1)], cal[("rect", 16)])
    px_span = per_pixel_us(cal[("span", 1)], cal[("span", 16)])
    if px_rect <= 0 or px_span <= 0:
        sys.exit(f"::error::{label}: sixteen pixels came out no slower than one ({px_rect:.3f} us and "
                 f"{px_span:.3f} us a pixel), so the calibration did not measure a pixel and every share "
                 "computed from it would be nonsense")

    walk = box["zero"]["us"]
    real = box["real"]["us"]
    cell = box["cell"]["us"]
    again = box["zero_again"]["us"]
    spans = box["cell"]["span"]
    calls = box["real"]["brect"]
    if spans == 0 or calls == 0:
        sys.exit(f"::error::{label}: the box made {spans} span calls and {calls} blend_rect calls, so one "
                 "of its two paths never ran and the parts cannot be attributed")
    if walk >= real:
        sys.exit(f"::error::{label}: the transparent box cost {walk} us and the real one {real} us, so "
                 "there is no work for the native blend to do and the subtraction means nothing")
    drift_box = abs(again - walk) * 100 // max(walk, 1)
    if drift_box > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the transparent box moved {drift_box}% "
                 f"({walk} us -> {again} us), so these numbers are the runner's mood")
    calls_us = calls * o_rect
    native = real - walk - calls_us
    if native <= 0:
        sys.exit(f"::error::{label}: the box's own calls cost {calls_us:.0f} us of its {real} us and its "
                 f"walk {walk} us, which leaves {native:.0f} us for the native blend: the parts do not fit")
    pixels = native / px_rect
    px_per_span = pixels / spans
    if px_per_span > MAX_PIXELS_PER_SPAN:
        sys.exit(f"::error::{label}: the native share comes out at {px_per_span:.2f} device pixels per "
                 f"span call, more than one mask cell can cover, so the calibrated pixel cost is too low "
                 "for the blend this box does")
    predicted = walk + spans * o_span + pixels * px_span
    off = abs(predicted - cell) * 100.0 / max(cell, 1)
    if off > PREDICT_LIMIT:
        sys.exit(f"::error::{label}: the calibrated numbers predict the per-cell path at {predicted:.0f} us "
                 f"and it took {cell} us, {off:.0f}% away, so the model does not describe the path it was "
                 "not fitted to and its three parts cannot be trusted")

    # The transparent box under-measures the walk, and the size of that bias is known rather than guessed:
    # the real loop reads every cell once per row plus one more read per run it finds, so the transparent
    # box leaves out exactly the runs the real box found, which is its blend_rect count. The true walk is
    # at most walk * (1 + calls/spans), and a call-dominated answer only needs the walk re-measured if the
    # margin is inside that bound.
    walk_bias_permille = int(round(calls * 1000.0 / max(spans, 1)))
    walk_high = walk * (1.0 + walk_bias_permille / 1000.0)

    run = frame["run"]["us"]
    fspans = frame["cell"]["span"]
    fcalls = frame["run"]["brect"]
    fagain = frame["run_again"]["us"]
    if fspans == 0 or fcalls == 0:
        sys.exit(f"::error::{label}: the frame made {fspans} span calls and {fcalls} blend_rect calls, so "
                 "one of the two paths never ran on the screen")
    drift = abs(fagain - run) * 100 // max(run, 1)
    if drift > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the row path moved {drift}% ({run} us -> {fagain} us), "
                 "so the frame's numbers are the runner's mood")
    f_walk = fspans * (walk / spans)
    f_calls = fcalls * o_rect
    f_native = fspans * px_per_span * px_rect
    f_composite = f_walk + f_calls + f_native

    split_us = None
    if split_path:
        try:
            with open(split_path, errors="replace") as f:
                for line in f:
                    m = SPLIT.search(line)
                    if m:
                        split_us = int(m.group(4))
        except OSError:
            split_us = None
        if split_us is None:
            sys.exit(f"::error::{label}: the class split's output at {split_path} carries no summary line, "
                     "so the composite's own measurement is missing and the frame's prediction cannot be "
                     "checked against it")
        if split_us == 0:
            sys.exit(f"::error::{label}: the class split measured the composite at 0 us, so switching the "
                     "shadow off changed nothing on that screen and there is nothing to price")
        gap = abs(f_composite - split_us) * 100.0 / split_us
        if gap > SPLIT_LIMIT:
            sys.exit(f"::error::{label}: the box's rates put the frame's composite at {f_composite:.0f} us "
                     f"and the class split measured {split_us} us on the same screen, {gap:.0f}% apart, so "
                     "the parts do not describe the frame they are being applied to")

    print(f"masrofy composite summary box_us={real} box_walk_us={walk} box_calls_us={int(round(calls_us))} "
          f"box_native_us={int(round(native))} spans={spans} calls={calls} "
          f"px_per_span={px_per_span:.2f} call_ns={o_rect * 1000:.1f} pixel_ns={px_rect * 1000:.2f} "
          f"walk_bias_permille={walk_bias_permille} walk_high_us={int(round(walk_high))} "
          f"predicted_cell_us={predicted:.0f} cell_us={cell} "
          f"frame_us={run} frame_composite_us={int(round(f_composite))} "
          f"frame_walk_us={int(round(f_walk))} frame_calls_us={int(round(f_calls))} "
          f"frame_native_us={int(round(f_native))} frame_spans={fspans} frame_calls={fcalls} "
          f"split_composite_us={split_us if split_us is not None else 'n/a'} "
          f"again_us={fagain} drift_pct={drift}")
    print(f"::notice::{label}: a card shadow is {real} us: walk {walk} us, calls {calls_us:.0f} us, native "
          f"{native:.0f} us; the frame's composite is {f_composite:.0f} us by those rates"
          + (f" against {split_us} us measured" if split_us is not None else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
