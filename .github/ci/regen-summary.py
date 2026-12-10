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
  to_steady          how many of them were needed before the frame came back within 25% of the
                     window's last frame, which is the closest thing in the window to a settled frame
  first_*            the first frame after the change: paint, blit, and the shadow counters, which is
                     where the second goes if the masks were rebuilt rather than reused
  steady_paint       what a frame costs once it has settled
  total_paint_ms     paint + blit summed over the frames up to and including the one that reached
                     steady: the whole cost of the change as the user feels it, not one frame of it
  ratio_permille     the first frame against the steady frame, in permille

Every refusal is a log that would still produce these numbers and not be a measurement:
  - no surface_regen line: the surface did not change and the frames are an ordinary stretch of drawing;
  - no frame after the change: the cost was not recorded;
  - fewer than three frames: there is no steady frame in the window to compare against;
  - frame numbers that are not consecutive: the log lost a frame, so the count and the total are both
    short and neither is the cost of the change;
  - a steady paint of zero: a frame that costs nothing is a frame that did not draw.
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

    regen = None
    frames = []
    for line in lines:
        if regen is None:
            m = REGEN.search(line)
            if m:
                regen = dict(gen=int(m.group(1)), dims=m.group(2), logical=int(m.group(3)),
                             canvas_ms=int(m.group(4)))
            continue
        if len(frames) >= WINDOW:
            break
        p = PERF.search(line)
        if p:
            frames.append(dict(paint=int(p.group(2)), blit=int(p.group(3)), frame=int(p.group(4)),
                               hits=int(p.group(6)), builds=int(p.group(7)),
                               build_ms=int(p.group(9)), mask_ms=int(p.group(10)),
                               blur_ms=int(p.group(11))))

    if regen is None:
        sys.exit(f"::error::{label}: no masrofy surface_regen line in this case's log, so the surface "
                 "did not change and these frames are an ordinary stretch of drawing")
    if not frames:
        sys.exit(f"::error::{label}: the surface changed to {regen['dims']} and no frame followed it, so "
                 "the cost of the regenerated frame was not recorded")
    if len(frames) < 3:
        sys.exit(f"::error::{label}: only {len(frames)} frame(s) after the surface change, so there is "
                 "no steady frame in the window to compare the change against")
    for a, b in zip(frames, frames[1:]):
        if b["frame"] != a["frame"] + 1:
            sys.exit(f"::error::{label}: the frames after the change are not consecutive (frame "
                     f"{a['frame']} then {b['frame']}), so the log lost one and the count and the total "
                     "are both short of what the change cost")
    steady = frames[-1]["paint"]
    if steady <= 0:
        sys.exit(f"::error::{label}: the steady frame in this window costs 0 ms of paint, so it did not "
                 "draw and the comparison means nothing")
    limit = steady * STEADY_LIMIT_PERMILLE // 1000
    # The last frame DEFINES steady, so it is not a candidate for reaching it: searching all of them
    # made the refusal below unreachable, since the frame the limit was taken from always satisfies it.
    to_steady = None
    for i, f in enumerate(frames[:-1]):
        if f["paint"] <= limit:
            to_steady = i + 1
            break
    if to_steady is None:
        sys.exit(f"::error::{label}: none of the {len(frames)} frames after the change came back within "
                 f"25% of the window's last frame ({steady} ms), so the window ended while the app was "
                 "still getting cheaper and the total below would be short of what the change cost")
    first = frames[0]
    total = sum(f["paint"] + f["blit"] for f in frames[:to_steady])
    ratio = first["paint"] * 1000 // steady
    flat = abs(frames[-1]["paint"] - frames[-2]["paint"]) * 1000 // max(steady, 1)
    print(f"masrofy regen {label} gen {regen['gen']} dims {regen['dims']} "
          f"logical {regen['logical']} canvas_call_ms {regen['canvas_ms']} "
          f"frames {len(frames)} to_steady {to_steady} "
          f"first_paint {first['paint']} first_blit {first['blit']} "
          f"first_build_ms {first['build_ms']} first_mask_ms {first['mask_ms']} "
          f"first_blur_ms {first['blur_ms']} first_builds {first['builds']} "
          f"steady_paint {steady} steady_build_ms {frames[-1]['build_ms']} "
          f"total_paint_ms {total} max_paint {max(f['paint'] for f in frames[:to_steady])} "
          f"ratio_permille {ratio} window_flat_permille {flat}")
    print(f"::notice::{label}: the surface change cost {total} ms over {to_steady} frame(s): the first "
          f"frame {first['paint']} ms of paint ({ratio} permille of the steady {steady} ms) with "
          f"build_ms {first['build_ms']} against a steady {frames[-1]['build_ms']}, then back to steady")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
