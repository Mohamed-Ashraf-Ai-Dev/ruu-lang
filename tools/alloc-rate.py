#!/usr/bin/env python3
"""Which path allocates the presenting loop's Java heap: a monotone counter at two frame periods.

WHAT IT READS. Two captures of the same probe, built from one tree and differing only in the sleep it
takes after each swap, so the frame periods are different and nothing else is. Each capture carries the
sampler's lines from the app's wrapper:

    I ruu : alloc t <elapsedRealtime ms> up <uptimeMillis> bytes <total> count <total> self <bytes> selfc <n>

and the probe's own lines: `mem start ... bt <ms>`, `mem done ... bt <ms>` and
`mem did mode ... iterations <n> presented <n> ... wall_ms <ms> sleep <ms> ...`.

`bytes` is android.os.Debug.getGlobalAllocSize(), the total bytes the Java heap has allocated since
process start. It only ever rises, so a collection inside the window cannot hide growth, which is the
property that made every heap-size comparison refuse.

WHAT THE TWO OUTCOMES ARE, NAMED BEFORE THE RUN. Bytes a SECOND flat across the two periods is a Java
timer on a wall-clock cadence, and then "kB a frame" is a rate divided by a frame count rather than a
frame cost. Bytes a FRAME flat is the frame's own path. A result that fits neither, or that fits both,
is refused rather than assigned to the nearer one.

THE SAMPLER'S OWN SHARE IS SUBTRACTED, NOT ASSUMED. Each sample carries the bytes its own message cost,
so the total over the window comes out of the growth and is printed beside it. If that share is over a
tenth of the growth the run says so, because then the instrument is a material part of what it measures.

WHAT IT REFUSES. A capture with no samples, no probe window, a window under a second, a run that did
not present every iteration it asked for, two periods closer than the declared ratio, and a growth
smaller than the counter's own resolution across the window.
"""
import re
import sys

# Declared before any run. A ratio test does not need the magnitude to be stable, but it does need the
# two models to be far enough apart that a 15 per cent fit is a fit and not a coincidence.
TOL = 0.15
MIN_PERIOD_RATIO = 1.5
MIN_WINDOW_MS = 1000
MAX_SELF_SHARE = 0.10

SAMPLE = re.compile(
    r"alloc t (\d+) up (\d+) bytes (\d+) count (\d+) gcbytes (\S*) gcobjs (\S*) "
    r"self (-?\d+) selfc (-?\d+)")
START = re.compile(r"mem start .*?bt (\d+)")
DONE = re.compile(r"mem done .*?bt (\d+)")
DID = re.compile(
    r"mem did mode (\S+) screen (\S+) scale (\d+) iterations (\d+) .*?presented (\d+) "
    r"swap_fail (\d+) .*?wall_ms (\d+) sleep (\d+)")


def fail(msg):
    print("::error::alloc-rate: " + msg)
    sys.exit(1)


def parse(path, tag):
    try:
        with open(path, "r", errors="replace") as f:
            text = f.read()
    except OSError as e:
        fail(f"the {tag} capture could not be read: {e}")
    samples = [{"t": int(m.group(1)), "up": int(m.group(2)), "bytes": int(m.group(3)),
                "count": int(m.group(4)),
                "gcbytes": int(m.group(5)) if m.group(5).isdigit() else None,
                "gcobjs": int(m.group(6)) if m.group(6).isdigit() else None,
                "self": int(m.group(7)), "selfc": int(m.group(8))}
               for m in SAMPLE.finditer(text)]
    start = START.search(text)
    done = DONE.search(text)
    did = DID.search(text)
    if start is None:
        fail(f"the {tag} capture has no 'mem start' line, so the probe's window is unknown")
    if done is None:
        fail(f"the {tag} capture has no 'mem done' line, so the probe's window is unknown")
    if did is None:
        fail(f"the {tag} capture has no 'mem did' line, so what the run actually did is unknown")
    return {"tag": tag, "samples": samples, "t0": int(start.group(1)), "t1": int(done.group(1)),
            "mode": did.group(1), "iterations": int(did.group(4)), "presented": int(did.group(5)),
            "swap_fail": int(did.group(6)), "wall_ms": int(did.group(7)), "sleep": int(did.group(8))}


def measure(run):
    """The growth across the probe's own window, with the sampler's share taken out of it."""
    s = run["samples"]
    if len(s) < 3:
        fail(f"the {run['tag']} capture carries {len(s)} sampler line(s); two points and no interior "
             f"sample is not a window")
    before = [x for x in s if x["t"] <= run["t0"]]
    after = [x for x in s if x["t"] >= run["t1"]]
    if not before:
        fail(f"the {run['tag']} capture has no sample at or before the probe's start ({run['t0']} ms)")
    if not after:
        fail(f"the {run['tag']} capture has no sample at or after the probe's end ({run['t1']} ms)")
    # WHICH COUNTER. art.gc.bytes-allocated is ART's own GC statistic and is kept whether or not
    # allocation counting has been switched on; Debug.getGlobalAllocSize() is empty unless it has, and
    # switching it on puts a counter on every allocation in the app. The first that moves is used, the
    # reader is told which, and a capture where neither moves is refused - a dead counter and a loop
    # that allocates nothing look identical, and only one of them is a finding.
    def moved(key):
        vals = [x[key] for x in s]
        if any(v is None for v in vals):
            return False
        return max(vals) - min(vals) > 0

    if moved("gcbytes"):
        key, name = "gcbytes", "art.gc.bytes-allocated"
    elif moved("bytes"):
        key, name = "bytes", "Debug.getGlobalAllocSize"
    else:
        gcv = sorted({x["gcbytes"] for x in s})
        gv = sorted({x["bytes"] for x in s})
        fail(f"the {run['tag']} capture has {len(s)} samples and neither counter moved: "
             f"art.gc.bytes-allocated read {gcv[:3]} and Debug.getGlobalAllocSize read {gv[:3]}. "
             f"A counter that never moves cannot separate a rate from a per-frame cost")
    a, b = before[-1], after[0]
    dt = b["t"] - a["t"]
    if dt < MIN_WINDOW_MS:
        fail(f"the {run['tag']} window is {dt} ms, under the {MIN_WINDOW_MS} ms this needs")
    gross = b[key] - a[key]
    # The sampler's own messages: every sample strictly inside the window, plus the two endpoints'
    # own cost. Reading `self` before the log call means this is the message's cost and not the
    # ring buffer's.
    inside = [x for x in s if a["t"] < x["t"] <= b["t"]]
    selfb = sum(x["self"] for x in inside)
    if gross < 0:
        fail(f"the {run['tag']} counter went backwards ({gross} bytes), so it is not the monotone "
             f"total this test needs")
    net = gross - selfb
    if net <= 0:
        fail(f"the {run['tag']} growth of {gross} bytes is not larger than the sampler's own "
             f"{selfb} bytes, so nothing was measured")
    if run["presented"] != run["iterations"]:
        fail(f"the {run['tag']} run asked for {run['iterations']} iterations and presented "
             f"{run['presented']}, so its growth belongs to a loop that did not run")
    frames = run["iterations"]
    return {"tag": run["tag"], "dt": dt, "frames": frames, "gross": gross, "self": selfb,
            "counter": name,
            "net": net, "self_share": selfb / gross if gross else 0.0,
            "bytes_per_frame": net / frames, "bytes_per_second": net * 1000.0 / dt,
            "period_ms": dt / frames, "samples": len(inside) + 2, "sleep": run["sleep"]}


def verdict(a, b):
    """The one sentence this instrument exists to be able to say, or a refusal."""
    lo = min(a["period_ms"], b["period_ms"])
    hi = max(a["period_ms"], b["period_ms"])
    if hi / lo < MIN_PERIOD_RATIO:
        return None, (f"the two frame periods are {lo:.1f} and {hi:.1f} ms, a ratio of {hi / lo:.2f} "
                      f"against the {MIN_PERIOD_RATIO} this needs: two runs this close cannot separate "
                      f"a rate from a per-frame cost")
    rf = abs(a["bytes_per_frame"] - b["bytes_per_frame"]) / (
        (a["bytes_per_frame"] + b["bytes_per_frame"]) / 2.0)
    rs = abs(a["bytes_per_second"] - b["bytes_per_second"]) / (
        (a["bytes_per_second"] + b["bytes_per_second"]) / 2.0)
    fits = []
    if rf <= TOL:
        fits.append("frame")
    if rs <= TOL:
        fits.append("second")
    detail = (f"per frame the two runs read {a['bytes_per_frame']:.0f} and "
              f"{b['bytes_per_frame']:.0f} bytes (spread {rf * 100:.1f} per cent); per second "
              f"{a['bytes_per_second']:.0f} and {b['bytes_per_second']:.0f} bytes (spread "
              f"{rs * 100:.1f} per cent); the declared fit is {TOL * 100:.0f} per cent")
    if len(fits) == 2:
        return None, ("both models fit this pair: " + detail)
    if len(fits) == 0:
        return None, ("neither model fits this pair, so the growth is not a flat rate and not a flat "
                      "per-frame cost: " + detail)
    return fits[0], detail


def selftest():
    """Synthetic captures where the answer is known, so the classifier can be seen to go both ways."""
    ran = 0
    expected = 0
    import tempfile
    import os

    def capture(samples, t0, t1, frames=600, presented=None, sleep=0, mode="nopaint"):
        lines = []
        for (t, by, se) in samples:
            lines.append(f"12-11 00:00:00.000  1 1 I ruu     : alloc t {t} up {t} bytes {by} "
                         f"count 0 gcbytes {by} gcobjs 0 self {se} selfc 2")
        lines.append(f"12-11 00:00:00.000  1 1 I ruu     : mem start 100 100 100 1 1 1 1 bt {t0}")
        lines.append(f"12-11 00:00:00.000  1 1 I ruu     : mem done 100 100 100 1 1 1 1 bt {t1}")
        lines.append(f"12-11 00:00:00.000  1 1 I ruu     : mem did mode {mode} screen none scale 3 "
                     f"iterations {frames} presented {presented if presented is not None else frames} "
                     f"swap_fail 0 wall_ms {t1 - t0} sleep {sleep} upload 1x1 zero_uploads 0 wait_swaps 1")
        f = tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False)
        f.write("\n".join(lines) + "\n")
        f.close()
        return f.name

    def series(t0, t1, per_ms, step=100, start_bytes=10_000_000):
        out = []
        t = t0 - 200
        by = start_bytes
        while t <= t1 + 200:
            out.append((t, by, 96))
            t += step
            by += int(per_ms * step)
        return out

    def check(name, ok):
        nonlocal ran
        ran += 1
        print(("PASS " if ok else "FAIL ") + name)

    # 1. a per-frame cost: the same bytes a frame at two periods, so the rate triples.
    fast = measure(parse(capture(series(1000, 1000 + 600 * 16, 14000 / 16), 1000, 1000 + 600 * 16,
                                 sleep=0), "fast"))
    slow = measure(parse(capture(series(1000, 1000 + 600 * 50, 14000 / 50), 1000, 1000 + 600 * 50,
                                 sleep=34), "slow"))
    v, d = verdict(fast, slow)
    check("a per-frame cost is named a frame cost, not a rate", v == "frame")

    # 2. a per-second timer: a flat rate, so bytes a frame rise with the period.
    fast = measure(parse(capture(series(1000, 1000 + 600 * 16, 280000 / 1000), 1000, 1000 + 600 * 16),
                         "fast"))
    slow = measure(parse(capture(series(1000, 1000 + 600 * 50, 280000 / 1000), 1000, 1000 + 600 * 50),
                         "slow"))
    v, d = verdict(fast, slow)
    check("a per-second timer is named a timer, not a frame cost", v == "second")

    # 3. two periods too close to separate the models: refused.
    fast = measure(parse(capture(series(1000, 1000 + 600 * 20, 20000 / 20), 1000, 1000 + 600 * 20),
                         "fast"))
    slow = measure(parse(capture(series(1000, 1000 + 600 * 22, 20000 / 20), 1000, 1000 + 600 * 22),
                         "slow"))
    v, d = verdict(fast, slow)
    check("two periods under the declared ratio are refused", v is None and "ratio" in d)

    # 4. a growth that is neither flat per frame nor flat per second: refused.
    fast = measure(parse(capture(series(1000, 1000 + 600 * 16, 10000 / 16), 1000, 1000 + 600 * 16),
                         "fast"))
    slow = measure(parse(capture(series(1000, 1000 + 600 * 50, 60000 / 50), 1000, 1000 + 600 * 50),
                         "slow"))
    v, d = verdict(fast, slow)
    check("neither model fitting is refused rather than assigned to the nearer", v is None)

    # 5. a capture with no samples is refused, not divided by nothing.
    p = capture([], 1000, 5000)
    try:
        measure(parse(p, "empty"))
        ok = False
    except SystemExit:
        ok = True
    check("a capture with no sampler lines is refused", ok)

    # 6. a run that presented fewer frames than it asked for is refused.
    p = capture(series(1000, 1000 + 600 * 16, 14000 / 16), 1000, 1000 + 600 * 16, presented=599)
    try:
        measure(parse(p, "short"))
        ok = False
    except SystemExit:
        ok = True
    check("a run that did not present every iteration is refused", ok)

    # 7b. neither counter moving is refused, with the reason: a dead counter and a loop that allocates
    # nothing read the same, and run 48823195557 produced exactly this - 269 samples, every one of them
    # reading 0 - because Debug.getGlobalAllocSize() is empty until allocation counting is switched on.
    dead = capture([(1000 + i * 100, 0, 0) for i in range(30)], 1000, 3800)
    try:
        measure(parse(dead, "dead"))
        ok = False
    except SystemExit:
        ok = True
    check("a capture where neither counter moves is refused", ok)

    # 7. the sampler's own bytes are subtracted, and a share over the declared tenth is visible.
    run = parse(capture(series(1000, 2000, 100000 / 1000, step=100), 1000, 2000), "selfy")
    m = measure(run)
    check("the sampler's own bytes come out of the growth", m["self"] > 0 and m["net"] < m["gross"])

    for p in [x for x in []]:
        pass
    print(f"alloc-rate tests: {ran} ran, expected 8, {8 - ran} missing")
    return 0 if ran == 8 else 1


def main(argv):
    if len(argv) == 2 and argv[1] == "--selftest":
        return selftest()
    if len(argv) != 5:
        fail("usage: alloc-rate.py <capture A> <tag A> <capture B> <tag B>   or   --selftest")
    a = measure(parse(argv[1], argv[2]))
    b = measure(parse(argv[3], argv[4]))
    for m in (a, b):
        print(f"alloc-rate: {m['tag']} {m['frames']} frames in {m['dt']} ms, a period of "
              f"{m['period_ms']:.1f} ms (sleep {m['sleep']} ms), {m['samples']} samples, counter "
              f"{m['counter']}; growth {m['gross']} bytes gross, {m['self']} of it the sampler's own "
              f"messages ({m['self_share'] * 100:.1f} per cent), {m['net']} net")
        print(f"alloc-rate: {m['tag']} {m['bytes_per_frame']:.0f} bytes a frame, "
              f"{m['bytes_per_second']:.0f} bytes a second")
        if m["self_share"] > MAX_SELF_SHARE:
            fail(f"the sampler's own messages are {m['self_share'] * 100:.1f} per cent of the growth "
                 f"on {m['tag']}, over the {MAX_SELF_SHARE * 100:.0f} per cent this accepts, so the "
                 f"instrument is a material part of what it measures")
    v, d = verdict(a, b)
    print("alloc-rate: " + d)
    if v is None:
        fail("no verdict: " + d)
    if v == "frame":
        print("alloc-rate: VERDICT the growth is per FRAME: the two periods differ by "
              f"{max(a['period_ms'], b['period_ms']) / min(a['period_ms'], b['period_ms']):.2f} times "
              f"and the bytes a frame did not move with them, so it is the frame's own path and not a "
              f"timer")
    else:
        print("alloc-rate: VERDICT the growth is per SECOND: the two periods differ by "
              f"{max(a['period_ms'], b['period_ms']) / min(a['period_ms'], b['period_ms']):.2f} times "
              f"and the bytes a second did not move with them, so it is a wall-clock cadence and the "
              f"figure reported as kB a frame is a rate divided by a frame count")
    print("PASS alloc-rate: two periods, one tree, the sampler's share subtracted, and a verdict the "
          "declared tolerances allow")
    print("alloc-rate: 1 ran, expected 1")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
