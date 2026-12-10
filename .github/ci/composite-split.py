#!/usr/bin/env python3
"""Split the shadow composite's cost into the Ruu walk and the seam calls, or refuse to.

    python3 .github/ci/composite-split.py <label> <compositeprobe output file>

The fixture paints the chart screen with the composite in both forms gfx already has: mode 1, one
blend_rect per run of equal cells, which ships, and mode 0, one seam call per cell per device row, which
is the reference the run path was proved against. Both walk the cached mask in Ruu and read every cell in
the same order, so

    T_run  = W + N_run  * c
    T_cell = W + N_cell * c

with W the walk and c one seam call. Two equations, two unknowns, and the counts come from the fixture
rather than from a guess, so both are solved rather than assumed. That matters because the two answers
point at different fixes: a walk-dominated composite is fixed by one native call for the whole buffer,
which removes the walk; a call-dominated one is fixed by the same call, which is one instead of thousands.
Either way the fix is in the language, and the split says how much of the 43% of the frame it can return.

Every refusal here is a case where the arithmetic would still produce two numbers that look like a
measurement:
  - a missing run;
  - the switches compiled out (prof_on not 1);
  - a mode that drew nothing: run with no blend_rect calls or cell with no span calls means the composite
    never ran on that screen, and two times would be the cost of nothing;
  - the two modes on the same line (mode numbers swapped): the subtraction would compare a path with
    itself;
  - cell no slower than run with more calls than run: impossible if the paths do the same work, so the
    numbers are not describing what the labels say;
  - a negative walk or a walk larger than the whole frame: the difference is not attributable to the seam
    calls, so the two unknowns are not solvable from this pair;
  - a repeat that moved more than 10%: the numbers are the runner's mood. The limit is 10% because the
    configurations are interleaved round by round, the same design the class split uses.

tests/composite-split.sh drives each of those through this file and has to see it refuse.
"""
import re
import sys

LINE = re.compile(
    r"masrofy composite (\w+) mode (\d+) frames (\d+) ms (\d+) us_per_frame (\d+) "
    r"span (\d+) brect (\d+)")
HEAD = re.compile(r"masrofy compositeprobe prof_on (\d+)")
NEED = ["run", "cell", "run_again"]
DRIFT_LIMIT = 10


def read(path):
    runs, prof = {}, None
    with open(path, errors="replace") as f:
        for line in f:
            h = HEAD.search(line)
            if h:
                prof = int(h.group(1))
            m = LINE.search(line)
            if m:
                runs[m.group(1)] = dict(mode=int(m.group(2)), frames=int(m.group(3)),
                                        us=int(m.group(5)), span=int(m.group(6)),
                                        brect=int(m.group(7)))
    return runs, prof


def main(argv):
    if len(argv) != 3:
        sys.exit("usage: composite-split.py <label> <compositeprobe output file>")
    label, path = argv[1], argv[2]
    runs, prof = read(path)
    missing = [n for n in NEED if n not in runs]
    if missing:
        sys.exit(f"::error::{label}: the composite probe printed no line for {', '.join(missing)}")
    if prof != 1:
        sys.exit(f"::error::{label}: the composite probe ran with prof_on={prof}, so the counters it "
                 "prints are not being kept and its call counts mean nothing")
    run, cell, again = runs["run"], runs["cell"], runs["run_again"]
    if run["mode"] != 1 or cell["mode"] != 0:
        sys.exit(f"::error::{label}: the run line says mode {run['mode']} and the cell line mode "
                 f"{cell['mode']}; the subtraction only means something with the row path on one side "
                 "and the per-cell path on the other")
    if run["brect"] == 0:
        sys.exit(f"::error::{label}: the row path made no blend_rect call, so the composite never ran on "
                 "that screen and its time is the cost of nothing")
    if cell["span"] == 0:
        sys.exit(f"::error::{label}: the per-cell path made no span call, so mode 0 drew nothing and its "
                 "time is the cost of nothing")
    t1, t0 = run["us"], cell["us"]
    n1, n0 = run["brect"], cell["span"]
    if n0 <= n1:
        sys.exit(f"::error::{label}: the per-cell path made {n0} calls and the row path {n1}; without "
                 "more calls on one side there is nothing to solve the per-call cost from")
    if t0 < t1:
        sys.exit(f"::error::{label}: the per-cell path ({t0} us) came out faster than the row path "
                 f"({t1} us) with {n0} calls against {n1}, which cannot be a cost of the calls")
    drift = abs(again["us"] - t1) * 100 // max(t1, 1)
    if drift > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the row path moved {drift}% ({t1} us -> "
                 f"{again['us']} us), so these numbers are the runner's mood and not the composite")
    c_us = (t0 - t1) / (n0 - n1)
    walk = t1 - n1 * c_us
    if walk < 0:
        sys.exit(f"::error::{label}: the solved walk is negative ({walk:.0f} us): the difference between "
                 f"{t0} and {t1} us over {n0 - n1} calls puts one call at {c_us:.3f} us, more than the "
                 "row path spends in total, so the two paths are not doing the same work and the labels "
                 "do not describe them")
    if walk > t1:
        sys.exit(f"::error::{label}: the solved walk ({walk:.0f} us) is larger than the row path's whole "
                 f"frame ({t1} us), so the difference is not attributable to the seam calls")
    per_call_ns = c_us * 1000.0
    walk_us = int(round(walk))
    permille = int(round(walk * 1000.0 / max(t1, 1)))
    print(f"masrofy composite summary run_us={t1} cell_us={t0} calls_run={n1} calls_cell={n0} "
          f"per_call_ns={per_call_ns:.1f} walk_us={walk_us} walk_permille={permille} "
          f"again_us={again['us']} drift_pct={drift}")
    print(f"::notice::{label}: shadow composite {t1} us a frame: Ruu walk {walk_us} us "
          f"({permille} permille), {n1} seam calls at {per_call_ns:.1f} ns")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
