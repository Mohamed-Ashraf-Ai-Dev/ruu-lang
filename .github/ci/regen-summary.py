#!/usr/bin/env python3
"""Read the frames after a surface change and say what the change cost, or refuse the log.

    python3 .github/ci/regen-summary.py <case label> <log tail written by the drive>

The drive forces a surface change (background and resume, a display resize) and hands this the log
lines from the moment the case began. One surface_regen line is the change itself: the generation, the
surface size, the logical canvas the app built for it, and what the canvas call itself cost. The frames
after it are the repaint, and the question Main asked is not "how long is the first frame" but how many
frames the change costs, whether the whole app is redrawn into the new canvas, and where the second
goes - so this prints every number that answers those three:

  frames             how many consecutive frames were logged after the change
  baseline_paint     the frames the app drew BEFORE the change, median paint: the number the change is
                     measured against, because after it the app may go idle and never draw a settled
                     frame at all
  frames_after       how many frames the change cost, consecutive, up to fifteen
  settled            1 when the last of them is back within 25% of the baseline; when it is 0 and the
                     window is not full the app stopped drawing, and the total is a lower bound
  first_*            the first frame after the change: paint and blit
  *_delta_*          the shadow counters on that frame MINUS the last frame before the change, which is
                     where the second goes: a build_delta_ms of 0 means no mask was rebuilt and the cost
                     is the repaint itself
  regens             how many surface regenerations the change produced (a background and resume on the
                     delivered build produced two)
  total_paint_ms     paint + blit summed over the frames up to and including the one that reached
                     steady: the whole cost of the change as the user feels it, not one frame of it
  ratio_permille     the first frame against the steady frame, in permille

Every refusal is a log that would still produce these numbers and not be a measurement:
  - no surface_regen line: the surface did not change and the frames are an ordinary stretch of drawing;
  - no frame after the change: the cost was not recorded;
  - fewer than three frames before the change: there is no baseline to measure it against;
  - frame numbers that are not consecutive: the log lost a frame, so the count and the total are both
    short and neither is the cost of the change;
  - a baseline of zero: frames that cost nothing are frames that did not draw;
  - a full window of frames that never came back to the baseline: the change is longer than the window.
tests/regen-summary.sh drives each of those through this file and has to see it refuse.
"""
import re
import sys

REGEN = re.compile(
    r"masrofy surface_regen (\d+) (\d+x\d+) logical (\d+) canvas_call_ms (\d+)")
PERF = re.compile(
    r"masrofy perf input (\d+) paint (\d+) blit (\d+) frame (\d+) t (\d+) "
    r"shadow hits=(\d+) builds=(\d+) entries=(\d+) build_ms=(\d+) mask_ms=(\d+) blur_ms=(\d+)")
WINDOW = 15
PRE = 5
STEADY_LIMIT_PERMILLE = 1250


def median(vals):
    s = sorted(vals)
    n = len(s)
    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) // 2


def main(argv):
    if len(argv) != 3:
        sys.exit("usage: regen-summary.py <case label> <log file>")
    label, path = argv[1], argv[2]
    with open(path, errors="replace") as f:
        lines = f.read().splitlines()

    regens = []
    pre, post = [], []
    for line in lines:
        m = REGEN.search(line)
        if m:
            regens.append(dict(gen=int(m.group(1)), dims=m.group(2), logical=int(m.group(3)),
                               canvas_ms=int(m.group(4))))
            continue
        p = PERF.search(line)
        if not p:
            continue
        f = dict(paint=int(p.group(2)), blit=int(p.group(3)), frame=int(p.group(4)),
                 hits=int(p.group(6)), builds=int(p.group(7)), build_ms=int(p.group(9)),
                 mask_ms=int(p.group(10)), blur_ms=int(p.group(11)))
        if not regens:
            pre.append(f)
            if len(pre) > PRE:
                pre.pop(0)
        elif len(post) < WINDOW:
            post.append(f)

    if not regens:
        sys.exit(f"::error::{label}: no masrofy surface_regen line in this case's log, so the surface "
                 "did not change and these frames are an ordinary stretch of drawing")
    # The baseline is the frames the app drew BEFORE the change, because after it the app may go idle
    # and never draw a settled frame at all - on run 48622398417 a background and resume drew exactly
    # two frames and stopped, and a summary that insisted on finding steady in those two refused a
    # change it could price perfectly well against the frames before it.
    if len(pre) < 3:
        sys.exit(f"::error::{label}: only {len(pre)} frame(s) before the surface change in this window, "
                 "so there is no baseline to say what the change cost against")
    baseline = median([f["paint"] for f in pre])
    if baseline <= 0:
        sys.exit(f"::error::{label}: the frames before the change cost 0 ms of paint, so they did not "
                 "draw and the comparison means nothing")
    if not post:
        sys.exit(f"::error::{label}: the surface changed to {regens[0]['dims']} and no frame followed it, "
                 "so the cost of the regenerated frame was not recorded")
    for a, b in zip(post, post[1:]):
        if b["frame"] != a["frame"] + 1:
            sys.exit(f"::error::{label}: the frames after the change are not consecutive (frame "
                     f"{a['frame']} then {b['frame']}), so the log lost one and the count and the total "
                     "are both short of what the change cost")
    limit = baseline * STEADY_LIMIT_PERMILLE // 1000
    settled = 1 if post[-1]["paint"] <= limit else 0
    if not settled and len(post) >= WINDOW:
        sys.exit(f"::error::{label}: all {len(post)} frames in the window are still above "
                 f"{limit} ms of paint ({STEADY_LIMIT_PERMILLE / 1000:.2f} of the {baseline} ms "
                 "baseline), so the change's cost is longer than this window and the total would be "
                 "short of it")
    first = post[0]
    last_pre = pre[-1]
    total = sum(f["paint"] + f["blit"] for f in post)
    ratio = first["paint"] * 1000 // baseline
    print(f"masrofy regen {label} regens {len(regens)} gen {regens[0]['gen']} dims {regens[0]['dims']} "
          f"logical {regens[0]['logical']} canvas_call_ms {regens[0]['canvas_ms']} "
          f"baseline_paint {baseline} frames_after {len(post)} "
          f"first_paint {first['paint']} first_blit {first['blit']} "
          f"build_delta_ms {first['build_ms'] - last_pre['build_ms']} "
          f"mask_delta_ms {first['mask_ms'] - last_pre['mask_ms']} "
          f"blur_delta_ms {first['blur_ms'] - last_pre['blur_ms']} "
          f"builds_delta {first['builds'] - last_pre['builds']} "
          f"last_paint {post[-1]['paint']} settled {settled} total_paint_ms {total} "
          f"ratio_permille {ratio}")
    print(f"::notice::{label}: the surface change cost {total} ms over {len(post)} frame(s) against a "
          f"{baseline} ms baseline; the first frame {first['paint']} ms of paint ({ratio} permille) with "
          f"a mask build of {first['build_ms'] - last_pre['build_ms']} ms"
          + ("" if settled else ", and the app stopped drawing before a frame came back to the "
             "baseline, so the total is a lower bound"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
