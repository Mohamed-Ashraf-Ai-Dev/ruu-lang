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
  regens             how many surface regenerations the change produced, asserted against the wrapper's
                     own count of windows handed over (surfwins) rather than against a count of events the
                     drive believed it caused
  total_paint_ms     paint + blit summed over the frames up to and including the one that reached
                     steady: the whole cost of the change as the user feels it, not one frame of it
  ratio_permille     the first frame against the steady frame, in permille

The parts have to ADD to the total, and they are printed so they do: first_paint and first_blit are
frame one, later_paint and later_blit are frames two to N summed, and parts_sum is those four added -
which is the total, and a summary that printed a total its own parts could not reach would read like
an accounting and not be one. canvas_call_ms is NOT a fifth part: the app measures it around the
canvas call inside the first frame after the change, so it is already inside first_paint, and adding
it to the parts would double-count it. The notice says so in words rather than leaving it to a
reader to work out, and owner_* names what each part is a share of.

Every refusal is a log that would still produce these numbers and not be a measurement:
  - no surface_regen line: the surface did not change and the frames are an ordinary stretch of drawing;
  - no frame after the change: the cost was not recorded;
  - fewer than three frames before the change: there is no baseline to measure it against;
  - frame numbers that are not consecutive: the log lost a frame, so the count and the total are both
    short and neither is the cost of the change;
  - a baseline of zero: frames that cost nothing are frames that did not draw;
  - a full window of frames that never came back to the baseline: the change is longer than the window;
  - a regeneration with no window behind it: the count of regenerations is asserted against the
    wrapper's own counters (surfsets and surfwins, printed on the frame line), not against a number of
    events the drive believed it caused. A program can only regenerate for a window it can draw into,
    so a second regeneration with no window behind it is the runtime bumping the generation itself,
    which is what ruu_gfx_egl_up did until fa0b12d;
  - a regeneration at a size that is not the size of the window the wrapper handed over: the app drew
    into a stale surface. This is an ordering, read off surfwin_w/surfwin_h on the first frame after the
    change against the dims on the change line, and it is what replaced counting windows - a display
    size change hands over two windows before one regeneration and is correct;
  - more uploads than frames, or more canvas bytes than one canvas per frame: the same frame's canvas
    went to the GPU twice, which is the double work the upload counters exist to catch.
tests/regen-summary.sh drives each of those through this file and has to see it refuse.
"""
import re
import sys

REGEN = re.compile(
    r"masrofy surface_regen (\d+) (\d+x\d+) logical (\d+) canvas_call_ms (\d+)"
    r"(?: canvas (kept|rebuilt))?")
PERF = re.compile(
    r"masrofy perf input (\d+) paint (\d+) blit (\d+) frame (\d+) t (\d+) "
    r"shadow hits=(\d+) builds=(\d+) entries=(\d+) build_ms=(\d+) mask_ms=(\d+) blur_ms=(\d+)")
BLIT = re.compile(r"blitcalls (\d+) blitbytes (\d+)")
SURF = re.compile(r"surfsets (\d+) surfwins (\d+)")
# The size of the window the wrapper last handed over, printed on the frame line from 48934216793 on.
# It is what turns the count of windows into an ordering: the app regenerated at the size of the window
# it was given, or it did not.
WIN = re.compile(r"surfwin_w (\d+) surfwin_h (\d+)")
SPLIT = re.compile(r"blitsplit (?:builds (\d+)/(\d+) )?(?:setup (\d+) )?texspec (\d+) upload (\d+) draw (\d+) swap (\d+)")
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
    saw_blit = False   # whether this log carries the upload counters at all (added at fa0b12d)
    saw_surf = False   # whether it carries the wrapper's surface counters (added after it)
    saw_win = False    # whether it carries the size of the window it handed over (added after those)
    saw_split = False  # whether it carries the blit's four-way microsecond split
    segs = []          # one list of frames per surface regeneration, in the order they happened
    for line in lines:
        m = REGEN.search(line)
        if m:
            # A line that says the canvas was kept and still charges a canvas call is a contradiction,
            # and a line that says it was rebuilt and charges nothing is the same one the other way
            # round. Either way the field and the word disagree, and a summary built on the pair would
            # report a rebuild that did not happen or a present that cost the canvas. Refused by name.
            marker = m.group(5)
            canvas_ms = int(m.group(4))
            if marker == "kept" and canvas_ms != 0:
                sys.exit(f"::error::{label}: the change line says the canvas was kept and charges "
                         f"{canvas_ms} ms for a canvas call, so the two fields contradict each other")
            if marker == "rebuilt" and canvas_ms == 0:
                sys.exit(f"::error::{label}: the change line says the canvas was rebuilt and charges "
                         "0 ms for the call, so the two fields contradict each other")
            regens.append(dict(gen=int(m.group(1)), dims=m.group(2), logical=int(m.group(3)),
                               canvas_ms=canvas_ms, canvas=marker))
            segs.append([])
            continue
        p = PERF.search(line)
        if not p:
            continue
        b = BLIT.search(line)
        if b:
            saw_blit = True
        u = SURF.search(line)
        if u:
            saw_surf = True
        w = WIN.search(line)
        if w:
            saw_win = True
        sp = SPLIT.search(line)
        if sp:
            saw_split = True
        f = dict(paint=int(p.group(2)), blit=int(p.group(3)), frame=int(p.group(4)),
                 hits=int(p.group(6)), builds=int(p.group(7)), build_ms=int(p.group(9)),
                 mask_ms=int(p.group(10)), blur_ms=int(p.group(11)),
                 blitcalls=int(b.group(1)) if b else 0, blitbytes=int(b.group(2)) if b else 0,
                 surfsets=int(u.group(1)) if u else 0, surfwins=int(u.group(2)) if u else 0,
                 winw=int(w.group(1)) if w else 0, winh=int(w.group(2)) if w else 0,
                 prog_builds=int(sp.group(1) or 0) if sp else 0,
                 prog_builds_total=int(sp.group(2) or 0) if sp else 0,
                 setup_us=int(sp.group(3) or 0) if sp else 0,
                 texspec_us=int(sp.group(4)) if sp else 0, upload_us=int(sp.group(5)) if sp else 0,
                 draw_us=int(sp.group(6)) if sp else 0, swap_us=int(sp.group(7)) if sp else 0)
        if not regens:
            pre.append(f)
            if len(pre) > PRE:
                pre.pop(0)
        elif len(post) < WINDOW:
            post.append(f)
            if segs:
                segs[-1].append(f)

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
    later_paint = sum(f["paint"] for f in post[1:])
    later_blit = sum(f["blit"] for f in post[1:])
    parts = first["paint"] + first["blit"] + later_paint + later_blit
    if parts != total:
        sys.exit(f"::error::{label}: the parts ({first['paint']} + {first['blit']} + {later_paint} + "
                 f"{later_blit} = {parts}) do not add up to the total ({total}), so one of them is "
                 "not what it says it is and neither figure can be quoted")
    ratio = first["paint"] * 1000 // baseline
    print(f"masrofy regen {label} regens {len(regens)} gen {regens[0]['gen']} dims {regens[0]['dims']} "
          f"logical {regens[0]['logical']} canvas_call_ms {regens[0]['canvas_ms']} "
          f"canvas {regens[0]['canvas'] or 'unstated'} "
          f"baseline_paint {baseline} frames_after {len(post)} "
          f"first_paint {first['paint']} first_blit {first['blit']} "
          f"build_delta_ms {first['build_ms'] - last_pre['build_ms']} "
          f"mask_delta_ms {first['mask_ms'] - last_pre['mask_ms']} "
          f"blur_delta_ms {first['blur_ms'] - last_pre['blur_ms']} "
          f"builds_delta {first['builds'] - last_pre['builds']} "
          f"later_paint {later_paint} later_blit {later_blit} parts_sum {parts} "
          f"frames_paint " + ",".join(str(f["paint"]) for f in post) + " "
          f"frames_blit " + ",".join(str(f["blit"]) for f in post) + " "
          f"last_paint {post[-1]['paint']} settled {settled} total_paint_ms {total} "
          f"ratio_permille {ratio}")
    # A case that regenerates the surface twice (a background and a resume does) is two changes, not
    # one: the frames between the first and second regeneration belong to the first change and the rest
    # to the second, and a total that spans both is not the cost of either. Printed per change.
    change_parts = []
    for idx, seg in enumerate(segs):
        change_parts.append((idx, sum(f["paint"] for f in seg), sum(f["blit"] for f in seg)))
    print(f"masrofy changes {label} changes {len(segs)} "
          + " ".join(f"change{i + 1}_frames {len(segs[i])} change{i + 1}_paint {change_parts[i][1]} "
                     f"change{i + 1}_blit {change_parts[i][2]}" for i in range(len(segs))))

    # What owns the second, in words and shares, so the answer is read off the log rather than added
    # up by hand: frame one (with the canvas call inside it), the frames after it, and the canvas call
    # as a share of the frame it sits in.
    pct = lambda part: part * 100 // total if total > 0 else 0
    canvas_in_first = 1 if regens[0]["canvas_ms"] <= first["paint"] else 0
    print(f"::notice::{label}: owner frame1 {first['paint'] + first['blit']} ms of {total} "
          f"({pct(first['paint'] + first['blit'])} per cent), of which the canvas call "
          f"{regens[0]['canvas_ms']} ms ({pct(regens[0]['canvas_ms'])} of the total) sits inside "
          f"frame1_paint {first['paint']} ms"
          + ("" if canvas_in_first else ", which cannot be right: the canvas call is timed inside that "
             "frame, so the frame's paint is smaller than the call it contains")
          + f"; later frames {later_paint + later_blit} ms ({pct(later_paint + later_blit)} per cent) "
          f"over {len(post) - 1} of them; parts_sum {parts} = total {total}")
    for idx, seg in enumerate(segs):
        if not seg:
            continue
        # The upload, counted: how many times the canvas went to the GPU across this change and how
        # many bytes, against the canvas's own size. One canvas-sized upload after a surface change is
        # correct behaviour - the whole canvas is dirty - and two is the double work; a byte count
        # says which on any runner, where a millisecond figure on an emulator cannot.
        before = pre[-1] if idx == 0 else (segs[idx - 1][-1] if segs[idx - 1] else pre[-1])
        # One regeneration per window handed over, asserted against the wrapper's own counters and not
        # against how many events the drive believed it caused. A background and resume is TWO calls to
        # the wrapper (a null surface on destroy, a window on the next change) and ONE window, and the
        # app can only regenerate for a window it can draw into - so the property is "one regeneration
        # per window", which is a measurement of the wrapper's events. A second regeneration with no
        # window behind it is the runtime bumping the generation itself, which is what ruu_gfx_egl_up
        # did until fa0b12d: every resume repainted the whole app twice, and the app could not tell
        # "the wrapper gave me a new window" from "I finished answering that".
        if saw_surf:
            wins = seg[-1]["surfwins"] - before["surfwins"]
            sets = seg[-1]["surfsets"] - before["surfsets"]
            print(f"::notice::{label}: change {idx + 1} regenerated 1 time, and the wrapper handed over "
                  f"{wins} window(s) in {sets} surface call(s) since the previous regeneration")
            if wins == 0:
                sys.exit(f"::error::{label}: change {idx + 1} regenerated with no window handed to it "
                         f"({sets} surface call(s) since the previous regeneration, none carrying a "
                         "window), so something else bumped the generation - ruu_gfx_egl_up did until "
                         "fa0b12d, and a counter the handler's own response can bump is not a signal "
                         "about the event")
            # The property that makes the stale-surface bug impossible is an ORDERING, and it is
            # measured here directly: the app regenerates at the size of the window the wrapper handed
            # over, and the first frame it draws carries that window's size. Two windows before one
            # regeneration - a display size change delivers the surface twice - is then simply correct,
            # and a regeneration at the size the app already had while the wrapper has already handed
            # over a different one is the bug, whether one window arrived or three.
            #
            # Run 48934216793 is the evidence this rests on, in the app's and the wrapper's own words
            # side by side, on all three cases: "surfwin_w 720 surfwin_h 1323" against "dims 720x1323",
            # "surfwin_w 1080 surfwin_h 2063" against "dims 1080x2063", "surfwin_w 1080 surfwin_h 2123"
            # against "dims 1080x2123". tests/regen-summary.sh case 19 is the same log with dims set to
            # the previous window and the frame's window set to the new one, which this refuses.
            #
            # The count is kept for a log that carries the wrapper's counters but not the window's size,
            # because a check that cannot run must not pass quietly: on such a log this red still fires
            # and names the field it is missing rather than going green on an older build.
            first_after = seg[0] if seg else None
            if first_after is not None and saw_win and first_after["winw"] > 0:
                got = regens[idx]["dims"]
                want = f"{first_after['winw']}x{first_after['winh']}"
                if got != want:
                    sys.exit(f"::error::{label}: change {idx + 1} regenerated at {got} while the window "
                             f"the wrapper had handed over is {want}, so the app drew into a surface that "
                             "is not the one it was given. The regeneration has to follow the last "
                             "hand-off and be at that window's size")
                print(f"::notice::{label}: change {idx + 1} regenerated at {got}, which is the size of the "
                      f"window the wrapper had handed over ({wins} window(s) in {sets} surface call(s)), "
                      "so the regeneration answers the newest window and not an older one")
            elif wins > 1:
                sys.exit(f"::error::{label}: the wrapper handed over {wins} windows before change "
                         f"{idx + 1} and the app regenerated once, and this log does not carry the size "
                         "of the window it handed over (no surfwin_w/surfwin_h on its frame lines), so "
                         "the ordering cannot be checked here: a display size change hands over two "
                         "windows before one regeneration, which is correct, and a count cannot tell "
                         "that case from the defect. Re-run on a build that prints the window's size")
        elif idx == 0:
            print(f"::notice::{label}: this log carries no surfsets/surfwins counters (they landed after "
                  "fa0b12d), so how many windows the wrapper handed over is unrecorded here and the "
                  "regeneration count is not asserted against it")
        up_calls = seg[-1]["blitcalls"] - before["blitcalls"]
        up_bytes = seg[-1]["blitbytes"] - before["blitbytes"]
        try:
            dw, dh = (int(v) for v in regens[idx]["dims"].split("x"))
            canvas_bytes = dw * dh * 4
        except ValueError:
            canvas_bytes = 0
        multiples = f"{up_bytes / canvas_bytes:.2f}" if canvas_bytes else "unknown"
        print(f"::notice::{label}: change {idx + 1} uploaded {up_bytes} bytes in {up_calls} call(s), "
              f"and one canvas is {canvas_bytes} bytes, so that is {multiples} canvas(es)")
        # The upload is where double work shows up without a stopwatch: one canvas per frame is the
        # picture going up once, and two is the same picture going up twice. A byte count is the same on
        # any runner, where a millisecond figure on this emulator is not, so this is the assertion.
        if not saw_blit:
            print(f"::notice::{label}: change {idx + 1} carries no blitcalls/blitbytes counters (they "
                  "landed at fa0b12d), so how many times the canvas went to the GPU is unrecorded here")
        elif up_calls > len(seg):
            sys.exit(f"::error::{label}: change {idx + 1} uploaded the canvas {up_calls} times over "
                     f"{len(seg)} frame(s), so one frame's canvas went to the GPU more than once - that "
                     "is the double upload, not the frame rate")
        elif canvas_bytes and up_bytes > canvas_bytes * len(seg):
            sys.exit(f"::error::{label}: change {idx + 1} uploaded {up_bytes} bytes over {len(seg)} "
                     f"frame(s), and one canvas is {canvas_bytes} bytes, so that is {multiples} "
                     "canvas(es) for the change, which is more than one canvas per frame: the same pixels "
                     "went up twice")
        elif up_calls == 0:
            sys.exit(f"::error::{label}: change {idx + 1} uploaded nothing after the surface changed, "
                     "which a regenerated canvas cannot do: either the counters are not wired to the "
                     "present or the canvas never reached the GPU")
        # The upload's rate, measured in the same frame as its size: the bytes are the canvas (one upload
        # after a surface change is correct, because a new surface has nothing in it), so the question is
        # what rate those bytes went up at. The upload call returns before the pixels are on the GPU, so
        # the swap is printed beside it - the wait for the upload can land there.
        first_up = seg[0]
        if saw_split:
            up_us = first_up["upload_us"] + first_up["swap_us"]
            # Bytes per microsecond IS megabytes per second, so the two numbers on the line are the
            # same measurement: the size and the rate it went up at, from the same frame.
            rate = up_bytes / up_us if up_us > 0 else 0.0
            parts_us = (first_up["setup_us"] + first_up["texspec_us"] + first_up["upload_us"]
                        + first_up["draw_us"] + first_up["swap_us"])
            print(f"::notice::{label}: change {idx + 1} blit split on its first frame: the blit program "
                  f"was built {first_up['prog_builds']} time(s) inside this blit "
                  f"({first_up['prog_builds_total']} in the run), setup "
                  f"{first_up['setup_us']} us, texspec {first_up['texspec_us']} us, upload "
                  f"{first_up['upload_us']} us, draw {first_up['draw_us']} us, swap "
                  f"{first_up['swap_us']} us, parts {parts_us} us against the frame's blit field "
                  f"{first_up['blit'] * 1000} us ({parts_us * 100 // max(1, first_up['blit'] * 1000)} "
                  f"per cent); {up_bytes} bytes over {up_us} us of upload+swap is {rate:.1f} MB/s")
        seg_total = sum(f["paint"] + f["blit"] for f in seg)
        print(f"::notice::{label}: change {idx + 1} (gen {regens[idx]['gen']}, {regens[idx]['dims']}, "
              f"canvas call {regens[idx]['canvas_ms']} ms inside its first frame) cost {seg_total} ms "
              f"over {len(seg)} frame(s): paint {sum(f['paint'] for f in seg)} ms, blit "
              f"{sum(f['blit'] for f in seg)} ms, first frame paint {seg[0]['paint']} ms + blit "
              f"{seg[0]['blit']} ms")
    print(f"::notice::{label}: the surface change cost {total} ms over {len(post)} frame(s) against a "
          f"{baseline} ms baseline; the first frame {first['paint']} ms of paint ({ratio} permille) with "
          f"a mask build of {first['build_ms'] - last_pre['build_ms']} ms"
          + ("" if settled else ", and the app stopped drawing before a frame came back to the "
             "baseline, so the total is a lower bound"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
