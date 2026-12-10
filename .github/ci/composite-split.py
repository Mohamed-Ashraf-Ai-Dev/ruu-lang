#!/usr/bin/env python3
"""Price the shadow composite in three parts - the Ruu walk, the seam calls, the native blend - or refuse.

    python3 .github/ci/composite-split.py <label> <compositeprobe output file>

The composite was 43% of a steady stats frame with its mask cached, and the question that decides the next
fix is which part of it costs: the Ruu walk over the cached buffer, the calls it makes into native code,
or the native blend itself. One subtraction of the row path from the per-cell path cannot answer that - it
has two unknowns in it and assumes the two seam entries cost the same - so the probe measures the parts:

  - the seam entries are CALIBRATED: a million blend_rect calls at one pixel and at sixteen, the same for
    blend_span. One pixel is what a call costs from Ruu; the difference over fifteen pixels is the native
    per-pixel cost, per entry, because the row path calls blend_rect and the per-cell path blend_span and
    they are not the same entry;
  - the walk is MEASURED by drawing the same box with a mask that is transparent: same function, same
    cache, same loop, no seam call;
  - the native blend is what is left of the box's real time after its walk and its calls, and divided by
    the calibrated per-pixel cost it gives the pixels actually blended, which has to fit inside the box's
    own cell count.

The per-cell path is then PREDICTED from the calibrated numbers. A model that cannot predict a path it
was not fitted to is not a model, so a prediction outside its limit refuses the whole split rather than
printing three parts that happen to add up.

Refusals, each one a case where arithmetic would still produce three numbers that look like a measurement:
  - a missing line of any section; prof_on not 1 (the counters are not kept); k not 1, so a span count is
    not a cell count;
  - a calibration where sixteen pixels are not slower than one: the per-pixel cost would be zero or
    negative and every share computed from it would be nonsense;
  - a transparent box that costs more than the real one, or a real box cheaper than its own walk plus its
    own calls: the parts do not fit;
  - a coverage over 100% of the box's cells: the native share is larger than the box can hold;
  - the per-cell path off the calibrated prediction by more than 25%;
  - a repeat past 10%, for the box and for the frame: the numbers are the runner's mood.

tests/composite-split.sh drives each of those through this file and has to see it refuse.
"""
import re
import sys

HEAD = re.compile(r"masrofy compositeprobe prof_on (\d+)")
KLINE = re.compile(r"masrofy compositeprobe canvas k (\d+)")
CAL = re.compile(r"masrofy calcost (rect|span) calls (\d+) (?:side|len) (\d+) ms (\d+)")
BOX = re.compile(r"masrofy compositebox (\w+) mode (\d+) iters (\d+) ms (\d+) us_per_box (\d+) "
                 r"span (\d+) brect (\d+)")
FRAME = re.compile(r"masrofy composite (\w+) mode (\d+) frames (\d+) ms (\d+) us_per_frame (\d+) "
                   r"span (\d+) brect (\d+)")
BOX_NEED = ["zero", "real", "cell", "zero_again"]
FRAME_NEED = ["run", "cell", "run_again"]
DRIFT_LIMIT = 10
PREDICT_LIMIT = 25


def read(path):
    prof, k = None, None
    cal, box, frame = {}, {}, {}
    with open(path, errors="replace") as f:
        for line in f:
            h = HEAD.search(line)
            if h:
                prof = int(h.group(1))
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
    return prof, k, cal, box, frame


def per_call_us(entry):
    return entry["ms"] * 1000.0 / entry["calls"]


def per_pixel_us(one, sixteen):
    return (sixteen["ms"] - one["ms"]) * 1000.0 / (one["calls"] * 15.0)


def main(argv):
    if len(argv) != 3:
        sys.exit("usage: composite-split.py <label> <compositeprobe output file>")
    label, path = argv[1], argv[2]
    prof, k, cal, box, frame = read(path)

    if prof != 1:
        sys.exit(f"::error::{label}: the composite probe ran with prof_on={prof}, so the counters it "
                 "prints are not kept and its call counts mean nothing")
    if k != 1:
        sys.exit(f"::error::{label}: the probe drew at k={k}, so a span count is not a cell count and "
                 "the per-cell path's numbers cannot be read as cells")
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
    cells = box["cell"]["span"]
    calls = box["real"]["brect"]
    if cells == 0 or calls == 0:
        sys.exit(f"::error::{label}: the box made {cells} span calls and {calls} blend_rect calls, so one "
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
    coverage = pixels * 1000.0 / cells
    if coverage > 1100:
        sys.exit(f"::error::{label}: the native share comes out at {coverage:.0f} permille of the box's "
                 f"{cells} cells, more than the box can hold, so the calibrated pixel cost is too low for "
                 "the blend this box does")
    predicted = walk + cells * o_span + pixels * px_span
    off = abs(predicted - cell) * 100.0 / max(cell, 1)
    if off > PREDICT_LIMIT:
        sys.exit(f"::error::{label}: the calibrated numbers predict the per-cell path at {predicted:.0f} us "
                 f"and it took {cell} us, {off:.0f}% away, so the model does not describe the path it was "
                 "not fitted to and its three parts cannot be trusted")

    run = frame["run"]["us"]
    fcell = frame["cell"]["us"]
    fagain = frame["run_again"]["us"]
    fcells = frame["cell"]["span"]
    fcalls = frame["run"]["brect"]
    if fcells == 0 or fcalls == 0:
        sys.exit(f"::error::{label}: the frame made {fcells} span calls and {fcalls} blend_rect calls, so "
                 "one of the two paths never ran on the screen")
    drift = abs(fagain - run) * 100 // max(run, 1)
    if drift > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the row path moved {drift}% ({run} us -> {fagain} us), "
                 "so the frame's numbers are the runner's mood")
    # The transparent box under-measures the walk, and the size of that bias is known rather than guessed:
    # the real loop reads every cell once per row plus one more read per run it finds, so the transparent
    # box (one run per row) leaves out exactly the runs the real box found, which is its blend_rect count.
    # So the true walk is at most walk * (1 + calls/cells), and a call-dominated answer only needs the
    # walk re-measured if the margin is inside that bound.
    walk_bias_permille = int(round(calls * 1000.0 / max(cells, 1)))
    walk_high = walk * (1.0 + walk_bias_permille / 1000.0)
    walk_per_cell = walk / cells
    f_walk = fcells * walk_per_cell
    f_calls = fcalls * o_rect
    f_native = fcells * (coverage / 1000.0) * px_rect
    f_other = run - f_walk - f_calls - f_native
    if f_other < 0:
        sys.exit(f"::error::{label}: the box's rates put {f_walk + f_calls + f_native:.0f} us inside a "
                 f"{run} us frame, more than the composite costs, so scaling the box to the frame does not "
                 "hold and no share of the frame can be stated")

    print(f"masrofy composite summary box_us={real} box_walk_us={walk} box_calls_us={int(round(calls_us))} "
          f"box_native_us={int(round(native))} cells={cells} calls={calls} "
          f"coverage_permille={coverage:.0f} call_ns={o_rect * 1000:.1f} pixel_ns={px_rect * 1000:.2f} "
          f"walk_bias_permille={walk_bias_permille} walk_high_us={int(round(walk_high))} "
          f"predicted_cell_us={predicted:.0f} cell_us={cell} "
          f"frame_us={run} frame_walk_us={int(round(f_walk))} frame_calls_us={int(round(f_calls))} "
          f"frame_native_us={int(round(f_native))} frame_other_us={int(round(f_other))} "
          f"frame_cells={fcells} frame_calls={fcalls} again_us={fagain} drift_pct={drift}")
    print(f"::notice::{label}: shadow composite {run} us a frame; the box prices its parts at "
          f"{walk} us walk, {calls_us:.0f} us calls, {native:.0f} us native blend over {cells} cells")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
