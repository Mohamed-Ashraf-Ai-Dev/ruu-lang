#!/usr/bin/env python3
# Re-render the Arabic ink golden against an independent reference, so re-basing the golden is a
# procedure with an output instead of a judgement call.
#
# The golden in tests/arabic_ink.test.js is a byte-exact hash of OUR rasterisation. It is the only
# guard in the Arabic lane that sees a change smaller than the position gate's 0.5 px tolerance, so
# when it moves the question is never "is the hash different" but "is the new paint right". This
# script answers that question: it lays out the same nine strings through PIL + libraqm (HarfBuzz
# shaping, FriBidi reordering and mirroring - a different implementation from ours) and compares
# per-line ink geometry with a canvas our own draw path produced.
#
# Procedure when arabic_ink.test.js fails:
#   1. node bin/ruu.js build examples/kit-demo-ar/inktest.ruu --backend=llvm --link=<shim> --out=/tmp/ink
#      /tmp/ink/program > /tmp/ours.pgm
#   2. python3 tools/arabic_ink_reference.py --ours /tmp/ours.pgm
#   3. Only if the per-line centroids are within --limit (default 2 px) is the new ink count the
#      correct paint, and only then does GOLDEN_INK/GOLDEN_FNV64 get re-recorded, with the reason
#      and this script's output in the commit message.
#
# Needs PIL built with raqm (HarfBuzz + FriBidi): PIL.features.check('raqm') must be True.
# --selfcheck renders the reference, writes it as a PGM in the test's own format and runs the
# comparison against it, which must report zero deltas; it proves the parser and the comparison
# work on a machine with no zig and no built canvas.
import argparse
import sys

CANVAS_W, CANVAS_H = 1000, 640
RIGHT_X = 970          # the draw path's right edge, in px
BASE0 = 70             # first baseline, in px
LINE_H = 66            # baseline step, in px
PX = 40                # font size the ink test draws at
LINES = [
    'بسم الله الرحمن الرحيم',
    'السلام عليكم ورحمة الله وبركاته',
    'سنة 2024 ميلادية',
    '(قوسان)',
    '«نص»',
    'می‌خواهم',
    'کتاب‌ها',
    'عَلَّمَ',
    'سلام دنیا',
]
INK = 128              # the ink test counts a pixel as ink below this red value


def read_pgm(path):
    toks = open(path, 'r', encoding='ascii', errors='replace').read().split()
    if not toks or toks[0] != 'P2':
        raise SystemExit('%s is not a P2 PGM (first token %r)' % (path, toks[:1]))
    w, h, _max = int(toks[1]), int(toks[2]), int(toks[3])
    pix = [int(t) for t in toks[4:4 + w * h]]
    if len(pix) != w * h:
        raise SystemExit('%s has %d pixels, header says %d' % (path, len(pix), w * h))
    return w, h, pix


def geometry(w, h, pix):
    """Per-line ink count, bbox and centroid, split by the baseline bands the draw path uses."""
    out = []
    for i in range(len(LINES)):
        # one band per baseline: 45 px above it (ascenders and marks) and 21 below (descenders),
        # the same band on both canvases so any clipping cancels in the comparison
        top = BASE0 + i * LINE_H - 45
        bot = top + LINE_H
        top, bot = max(0, top), min(h, bot)
        n = sx = sy = 0
        x0 = y0 = 10 ** 9
        x1 = y1 = -1
        for y in range(top, bot):
            row = y * w
            for x in range(w):
                if pix[row + x] < INK:
                    n += 1
                    sx += x
                    sy += y
                    if x < x0: x0 = x
                    if x > x1: x1 = x
                    if y < y0: y0 = y
                    if y > y1: y1 = y
        out.append({'n': n, 'cx': (sx / n) if n else 0.0, 'cy': (sy / n) if n else 0.0,
                    'bbox': (x0, y0, x1, y1) if n else None})
    return out


def reference_canvas(font_path):
    try:
        from PIL import Image, ImageDraw, ImageFont, features
    except ImportError:
        raise SystemExit('PIL is not installed; this needs Pillow built with raqm')
    if not features.check('raqm'):
        raise SystemExit('PIL has no raqm layout engine (needs HarfBuzz + FriBidi): '
                         "PIL.features.check('raqm') is False")
    img = Image.new('L', (CANVAS_W, CANVAS_H), 255)
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype(font_path, PX, layout_engine=ImageFont.Layout.RAQM)
    for i, line in enumerate(LINES):
        d.text((RIGHT_X, BASE0 + i * LINE_H), line, font=font, fill=0,
               anchor='rs', direction='rtl', language='ar')
    return CANVAS_W, CANVAS_H, list(img.tobytes())


def write_pgm(path, w, h, pix):
    with open(path, 'w', encoding='ascii') as f:
        f.write('P2\n%d %d\n255\n' % (w, h))
        for y in range(h):
            f.write(' '.join(str(v) for v in pix[y * w:(y + 1) * w]))
            f.write('\n')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ours', help='P2 PGM printed by the built inktest program')
    ap.add_argument('--font', default='examples/kit-demo-ar/amiri_subset.ttf')
    ap.add_argument('--limit', type=float, default=2.0,
                    help='per-line ink centroid tolerance in px (default 2.0, the limit the '
                         'golden was first verified with)')
    ap.add_argument('--selfcheck', action='store_true',
                    help='render the reference, write it as a PGM and compare it with itself')
    a = ap.parse_args()

    rw, rh, rpix = reference_canvas(a.font)
    ref = geometry(rw, rh, rpix)
    print('reference: %s  %dx%d  %d ink pixels' % (a.font, rw, rh, sum(g['n'] for g in ref)))
    for i, g in enumerate(ref):
        print('  line %d  ink %6d  centroid %7.2f %7.2f  bbox %s'
              % (i, g['n'], g['cx'], g['cy'], g['bbox']))

    if a.selfcheck:
        write_pgm('/tmp/ink_reference_selfcheck.pgm', rw, rh, rpix)
        ours_path = '/tmp/ink_reference_selfcheck.pgm'
    elif a.ours:
        ours_path = a.ours
    else:
        print('\nno --ours given: reference only (the comparison needs the built canvas)')
        return 0

    ow, oh, opix = read_pgm(ours_path)
    ours = geometry(ow, oh, opix)
    print('\nours: %s  %dx%d  %d ink pixels' % (ours_path, ow, oh, sum(g['n'] for g in ours)))
    worst = 0.0
    bad = []
    for i, (r, o) in enumerate(zip(ref, ours)):
        dx, dy = o['cx'] - r['cx'], o['cy'] - r['cy']
        worst = max(worst, abs(dx), abs(dy))
        flag = '' if max(abs(dx), abs(dy)) <= a.limit else '   OVER LIMIT'
        if flag:
            bad.append(i)
        print('  line %d  ink ours %6d ref %6d  centroid delta %6.2f %6.2f%s'
              % (i, o['n'], r['n'], dx, dy, flag))
    print('\nworst centroid delta %.2f px (limit %.2f)' % (worst, a.limit))
    if bad:
        print('VERDICT: lines %s moved more than the limit - the new paint is NOT verified, do not '
              're-record the golden' % bad)
        return 1
    print('VERDICT: every line within the limit - the new paint matches the reference layout, so a '
          'new GOLDEN_INK/GOLDEN_FNV64 may be re-recorded with this output in the commit message')
    return 0


if __name__ == '__main__':
    sys.exit(main())
