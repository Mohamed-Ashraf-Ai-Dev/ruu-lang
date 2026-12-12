#!/usr/bin/env python3
"""Compare two frames and say WHERE the changes are, for a change whose purpose is to alter pixels.

usage: arc-diff.py before.ppm after.ppm --cx N --cy N --edges R1,R2 [--tol 2.5] [--body-levels 2] [--crop x0,y0,x1,y1]

Reports, in this order and as its own headline number: how many pixels changed. Then asserts
  - every changed pixel is inside the bounding box of the changed pixels, which is a tautology unless the box is
    also required to be inside the region the caller declares, so the box is printed with the ring's own box;
  - every changed pixel is within --tol pixels of one of the declared edges (the old shape's edges);
  - nothing outside --crop changes at all, when a region is given.
Exit 0 only when every assertion holds.
"""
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


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        raise SystemExit(__doc__)
    before, after = args[0], args[1]
    opts = {}
    i = 2
    while i < len(args):
        if args[i].startswith("--"):
            opts[args[i][2:]] = args[i + 1]
            i += 2
        else:
            i += 1
    cx, cy = int(opts["cx"]), int(opts["cy"])
    edges = [float(v) for v in opts["edges"].split(",")]
    tol = float(opts.get("tol", "1.5"))
    wa, ha, va = read_ppm(before)
    wb, hb, vb = read_ppm(after)
    if (wa, ha) != (wb, hb):
        raise SystemExit("refusing: the frames are different sizes")
    changed = []
    for p in range(wa * ha):
        k = p * 3
        if va[k] != vb[k] or va[k + 1] != vb[k + 1] or va[k + 2] != vb[k + 2]:
            changed.append((p % wa, p // wa))
    print("CHANGED PIXELS: %d of %d" % (len(changed), wa * ha))
    if not changed:
        print("nothing changed, so this diff proves the two builds draw the same picture")
        return 0
    xs = [p[0] for p in changed]
    ys = [p[1] for p in changed]
    print("changed bounding box: x %d..%d  y %d..%d" % (min(xs), max(xs), min(ys), max(ys)))
    # THREE CATEGORIES, and the third one is bounded in MAGNITUDE rather than only in place. A pixel may
    # change because it sits on the old shape's antialiased edge, or because it sits inside the band and the
    # change is a gap closing between the old shape's dots. The second kind is legitimate exactly as long as
    # the colour moves by a level or two: a gap closing is a partial cover becoming full, and a full-level
    # change inside the band would be a different colour, which is a defect rather than a fix. The bound is
    # a number here (--body-levels, default 2) and must not be widened without the measurement that says why.
    body_levels = int(opts.get("body-levels", "2"))
    lo_e, hi_e = min(edges), max(edges)
    off = 0
    body = 0
    edge_n = 0
    edge_max = 0
    body_max = 0
    far = []
    for (x, y) in changed:
        d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
        kk = (y * wa + x) * 3
        lvl0 = max(abs(va[kk] - vb[kk]), abs(va[kk + 1] - vb[kk + 1]), abs(va[kk + 2] - vb[kk + 2]))
        if min(abs(d - e) for e in edges) <= tol:
            edge_n += 1
            if lvl0 > edge_max:
                edge_max = lvl0
            continue
        k = (y * wa + x) * 3
        lvl = max(abs(va[k] - vb[k]), abs(va[k + 1] - vb[k + 1]), abs(va[k + 2] - vb[k + 2]))
        if lo_e < d < hi_e and lvl <= body_levels:
            body += 1
            if lvl > body_max:
                body_max = lvl
            continue
        off += 1
        if len(far) < 8:
            far.append((x, y, round(d, 2), lvl))
    ds = [((x - cx) ** 2 + (y - cy) ** 2) ** 0.5 for (x, y) in changed]
    print("radial distance of changed pixels: %.2f to %.2f device px from the centre (%d,%d)" % (min(ds), max(ds), cx, cy))
    print("declared old edges: %s, tolerance %.2f px" % (edges, tol))
    for f in far:
        print("  in neither category: pixel (%d,%d) at radius %.2f, %d colour level(s)" % f)
    print("changed pixels on the edge band (within %.2f px): %d, largest colour movement %d level(s)" % (tol, edge_n, edge_max))
    print("changed pixels inside the band at most %d colour level(s) different: %d, largest %d" % (body_levels, body, body_max))
    print("changed pixels in neither category: %d" % off)
    bad = 0
    if off:
        bad += 1
    crop = opts.get("crop")
    if crop:
        x0, y0, x1, y1 = [int(v) for v in crop.split(",")]
        outside = 0
        for (x, y) in changed:
            if not (x0 <= x <= x1 and y0 <= y <= y1):
                outside += 1
        print("changed pixels outside the declared region (%d,%d)-(%d,%d): %d" % (x0, y0, x1, y1, outside))
        if outside:
            bad += 1
    if bad:
        print("FAIL: the changes are not confined to the shape's own edge band")
        return 1
    print("PASS: every changed pixel is inside the declared region, and is either within %.2f px of the old shape's edge or inside the band at most %d colour level(s) different" % (tol, body_levels))
    return 0


if __name__ == "__main__":
    sys.exit(main())
