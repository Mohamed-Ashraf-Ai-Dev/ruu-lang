#!/usr/bin/env python3
"""Compare two P3 PPM frames pixel by pixel, and say where they differ.

usage: ppm-diff.py before.ppm after.ppm

Exit 0 only when the two frames are identical in size and every pixel is identical. A differing pixel
count of zero is the proof; a summary that hides one pixel is not, so the first differing coordinates are
printed with both colours and the largest channel difference.
"""
import sys


def read_ppm(path):
    with open(path, "r") as f:
        tokens = f.read().split()
    if tokens[0] != "P3":
        raise SystemExit("%s is not a P3 PPM: %s" % (path, tokens[0]))
    w, h, maxv = int(tokens[1]), int(tokens[2]), int(tokens[3])
    vals = tokens[4:]
    if len(vals) != w * h * 3:
        raise SystemExit("%s holds %d values for %dx%d pixels" % (path, len(vals), w, h))
    return w, h, maxv, [int(v) for v in vals]


def main():
    if len(sys.argv) < 3:
        raise SystemExit("usage: ppm-diff.py before.ppm after.ppm")
    a, b = sys.argv[1], sys.argv[2]
    wa, ha, ma, va = read_ppm(a)
    wb, hb, mb, vb = read_ppm(b)
    print("before %s %dx%d max %d" % (a, wa, ha, ma))
    print("after  %s %dx%d max %d" % (b, wb, hb, mb))
    if (wa, ha, ma) != (wb, hb, mb):
        raise SystemExit("refusing: the two frames are not the same size, so no pixel comparison is meaningful")
    diff = 0
    worst = 0
    first = []
    for i in range(0, len(va), 3):
        if va[i] != vb[i] or va[i + 1] != vb[i + 1] or va[i + 2] != vb[i + 2]:
            diff += 1
            d = max(abs(va[i] - vb[i]), abs(va[i + 1] - vb[i + 1]), abs(va[i + 2] - vb[i + 2]))
            if d > worst:
                worst = d
            if len(first) < 12:
                p = i // 3
                first.append(
                    "  pixel (%d,%d): before %d,%d,%d after %d,%d,%d"
                    % (p % wa, p // wa, va[i], va[i + 1], va[i + 2], vb[i], vb[i + 1], vb[i + 2])
                )
    for line in first:
        print(line)
    print("pixels %d, differing %d, largest channel difference %d" % (wa * ha, diff, worst))
    if diff:
        raise SystemExit("DIFFERENT: %d of %d pixels differ" % (diff, wa * ha))
    print("IDENTICAL: every one of %d pixels matches" % (wa * ha))


if __name__ == "__main__":
    main()
