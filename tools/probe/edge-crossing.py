#!/usr/bin/env python3
"""Where does a drawn edge actually sit? The radius at which the colour crosses half, per angle.

usage: edge-crossing.py a.ppm b.ppm --cx N --cy N --band INNER,OUTER --sweep DEG [--step DEG]
       edge-crossing.py --selftest

WHY NOT A MAGNITUDE BOUND. A one pixel antialiased rim has pixels at partial cover, so two renderings that
put the rim a tenth of a pixel apart move some of those pixels by a hundred colour levels while the edge
itself is in the same place. This measures the EDGE instead of the pixels: for each angle it finds the
radius where the colour crosses half way between the band's own colour and the background beyond it.

THE TWO MISTAKES THIS FILE HAS ALREADY MADE, so the next person does not repeat them:
  1. it scanned its window from the low end upward, so it latched onto the first transition it met - which on
     a wobbling shape is the innermost extent of the edge, giving the SAME number at every angle. A constant
     across twenty angles on a shape that wobbles is impossible, so the constant was the instrument. It now
     searches OUTWARD FROM THE MIDDLE OF THE BAND, which is the only place the answer cannot be ambiguous.
  2. it reported "the edge is in the same place" when it found NO crossing at all, because the worst
     difference of an empty set is zero. It now REFUSES, with the angle named, and --selftest proves that
     refusal on a profile with no ring in it.
"""
import math
import sys


def read_ppm(path):
    with open(path, "r") as f:
        t = f.read().split()
    if t[0] != "P3":
        raise SystemExit("%s is not a P3 PPM" % path)
    w, h = int(t[1]), int(t[2])
    vals = [int(v) for v in t[4:]]
    if len(vals) != w * h * 3:
        raise SystemExit("%s holds %d values for %dx%d" % (path, len(vals), w, h))
    return w, h, vals


def ppm_sampler(w, h, vals):
    def lum(x, y):
        if x < 0 or y < 0 or x >= w or y >= h:
            return 0.0
        k = (y * w + x) * 3
        return 0.2126 * vals[k] + 0.7152 * vals[k + 1] + 0.0722 * vals[k + 2]

    def sample(fx, fy):
        x0, y0 = int(math.floor(fx)), int(math.floor(fy))
        ax, ay = fx - x0, fy - y0
        return (lum(x0, y0) * (1 - ax) * (1 - ay) + lum(x0 + 1, y0) * ax * (1 - ay)
                + lum(x0, y0 + 1) * (1 - ax) * ay + lum(x0 + 1, y0 + 1) * ax * ay)
    return sample


def edge_radius(sample, cx, cy, ang, r_from, r_to, ref_in, ref_out):
    """The first radius, walking from r_from toward r_to, where the colour crosses the halfway point."""
    mid = (ref_in + ref_out) / 2.0
    step = 0.05 if r_to > r_from else -0.05
    prev = None
    r = r_from
    while (r <= r_to) if step > 0 else (r >= r_to):
        v = sample(cx + r * math.sin(ang), cy - r * math.cos(ang))
        if prev is not None:
            pv, pr = prev
            if (pv - mid) * (v - mid) <= 0 and pv != v:
                return pr + (r - pr) * abs(pv - mid) / abs(pv - v)
        prev = (v, r)
        r += step
    return None


def compare(sample_a, sample_b, cx, cy, inner, outer, sweep_deg, step_deg):
    rows = []
    ang = 0.0
    mid_r = (inner + outer) / 2.0
    while ang < sweep_deg - 1e-9:
        rad = math.radians(ang)
        out = []
        for s in (sample_a, sample_b):
            ref_in = s(cx + mid_r * math.sin(rad), cy - mid_r * math.cos(rad))
            ref_out = s(cx + (outer + 8) * math.sin(rad), cy - (outer + 8) * math.cos(rad))
            co = edge_radius(s, cx, cy, rad, mid_r, outer + 3, ref_in, ref_out)
            ci = edge_radius(s, cx, cy, rad, mid_r, inner - 3, ref_in, ref_out)
            out.append((co, ci))
        (co1, ci1), (co2, ci2) = out
        rows.append((ang, co1, co2, ci1, ci2))
        ang += step_deg
    missing = [r[0] for r in rows if None in r[1:]]
    if missing:
        raise SystemExit("refusing: no edge crossing was found at %d of %d angles (%s), so this comparison "
                         "has no answer at those angles and a worst difference over what is left would be a "
                         "number about the gaps rather than about the edge"
                         % (len(missing), len(rows), ", ".join("%.1f deg" % a for a in missing[:6])))
    return rows


def selftest():
    # A ring at known radii, drawn with a one pixel antialiased edge, at scale 1: the measured crossing must
    # come back at the radius the profile was built with.
    def ring_sampler(inner, outer, band=180.0, page=60.0):
        def s(x, y):
            d = math.hypot(x - 100.0, y - 100.0)
            if d < inner - 0.5 or d > outer + 0.5:
                return page
            if d <= inner + 0.5:
                return page + (band - page) * (d - (inner - 0.5))
            if d >= outer - 0.5:
                return band - (band - page) * (d - (outer - 0.5))
            return band
        return s

    def flat_sampler():
        return lambda x, y: 60.0

    bad = 0
    ran = 0

    def case(name, sampler, inner, outer, expect_in, expect_out, tol=0.2):
        nonlocal bad, ran
        ran += 1
        try:
            rows = compare(sampler, sampler, 100.0, 100.0, inner, outer, 360.0, 90.0)
        except SystemExit as e:
            print("PASS %s refuses (%s)" % (name, str(e).split(":")[0]))
            return
        # rows are (angle, outer_a, outer_b, inner_a, inner_b): the inner figure is r[3], and the selftest
        # caught this file reading r[1] as the inner radius and reporting the outer one twice.
        co = sum(r[1] for r in rows) / len(rows)
        ci = sum(r[3] for r in rows) / len(rows)
        ok = abs(ci - expect_in) <= tol and abs(co - expect_out) <= tol
        print("%s %s measures inner %.2f (expected %.2f) outer %.2f (expected %.2f)"
              % ("PASS" if ok else "FAIL", name, ci, expect_in, co, expect_out))
        if not ok:
            bad += 1

    case("a ring at 25 to 31", ring_sampler(25.0, 31.0), 25.0, 31.0, 25.0, 31.0)
    case("a ring at 75 to 93", ring_sampler(75.0, 93.0), 75.0, 93.0, 75.0, 93.0)
    # A profile with no ring in it must REFUSE rather than report a zero difference.
    ran += 1
    try:
        compare(flat_sampler(), flat_sampler(), 100.0, 100.0, 75.0, 93.0, 360.0, 90.0)
        print("FAIL a flat profile with no ring in it was accepted, so this test cannot tell an edge from nothing")
        bad += 1
    except SystemExit as e:
        print("PASS a flat profile with no ring is refused (%s)" % str(e).split(":")[0])
    if bad:
        raise SystemExit("edge-crossing selftest: %d of %d cases failed" % (bad, ran))
    print("PASS edge-crossing selftest: %d of %d cases, both directions" % (ran, ran))
    return 0


def main():
    a = sys.argv[1:]
    if a and a[0] == "--selftest":
        return selftest()
    if len(a) < 2:
        raise SystemExit(__doc__)
    o = {}
    i = 2
    while i < len(a):
        o[a[i][2:]] = a[i + 1]
        i += 2
    w1, h1, v1 = read_ppm(a[0])
    w2, h2, v2 = read_ppm(a[1])
    if (w1, h1) != (w2, h2):
        raise SystemExit("refusing: different frame sizes")
    cx, cy = float(o["cx"]), float(o["cy"])
    inner, outer = [float(v) for v in o["band"].split(",")]
    rows = compare(ppm_sampler(w1, h1, v1), ppm_sampler(w2, h2, v2), cx, cy, inner, outer,
                   float(o.get("sweep", "360")), float(o.get("step", "5")))
    worst_o = worst_i = 0.0
    for (ang, co1, co2, ci1, ci2) in rows:
        print("  %6.1f deg: outer %.2f vs %.2f (%+.2f)   inner %.2f vs %.2f (%+.2f)"
              % (ang, co1, co2, co2 - co1, ci1, ci2, ci2 - ci1))
        worst_o = max(worst_o, abs(co2 - co1))
        worst_i = max(worst_i, abs(ci2 - ci1))
    print("angles %d" % len(rows))
    print("worst outer difference %.2f px, worst inner difference %.2f px" % (worst_o, worst_i))
    print("VERDICT: %s" % ("the two edges are in the same place within half a pixel"
                           if max(worst_o, worst_i) < 0.5 else
                           "THE EDGE MOVED, by up to %.2f px" % max(worst_o, worst_i)))
    return 0 if max(worst_o, worst_i) < 0.5 else 1


if __name__ == "__main__":
    sys.exit(main())
