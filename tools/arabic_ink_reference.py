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
# THE LIMIT BELOW IS A MEASUREMENT WITH A HISTORY, so it is raised only with a number beside it.
# Worst per-line linear-light centroid delta, ours against PIL + libraqm, same unit, same bands:
#   2026-12-16  fill at 1/16 px (SUB 16): 1.231 px (line 1)  -> limit 1.5
# When a font or shaper update pushes a line past the limit and the paint is right, add its worst
# delta to that list and raise the limit above it in the same change. A limit raised without a number
# beside it is how a 2 px threshold ended up unable to see a 0.074 px move.
LIGHT = 1000000        # the scale tests/helpers/ink.ruu returns light in


def load_lut(path=None):
    """The sRGB inverse, as a 256-entry table PRINTED BY tests/helpers/ink.ruu.

    Deliberately not computed here: the curve exists once, in Ruu, and a Python copy is exactly the
    drift tests/ink_light_parity.test.js exists to prevent. Without --lut this builds and runs
    tests/helpers/ink_light.ruu through the same toolchain the ink test uses.
    """
    if path is None:
        import os
        import subprocess
        import tempfile
        zig = os.environ.get('RUU_ZIG')
        if not zig:
            raise SystemExit('no --lut given and RUU_ZIG is unset, so the ink decode cannot be built; '
                             'pass --lut <file> with the output of tests/helpers/ink_light.ruu')
        shim = os.environ.get('RUU_SHIMENV')
        out = os.path.join(tempfile.mkdtemp(prefix='ruu-lut-'), 'build')
        cmd = ['node', 'bin/ruu.js', 'build', 'tests/helpers/ink_light.ruu', '--backend=llvm',
               '--cap=env', '--module-root=compiler/stdruu', '--module-root=engine/gpu',
               '--module-root=tests/helpers', '--out=' + out]
        if shim:
            cmd.insert(4, '--link=' + shim)
        b = subprocess.run(cmd, capture_output=True, text=True, env=os.environ)
        if b.returncode != 0:
            raise SystemExit('building the ink decode failed:\n' + b.stderr)
        r = subprocess.run([os.path.join(out, 'program')], capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit('the ink decode program failed:\n' + r.stdout + r.stderr)
        text = r.stdout
    else:
        text = open(path, 'r', encoding='ascii').read()
    lut = {}
    for line in text.splitlines():
        f = dict(kv.split('=', 1) for kv in line.split() if '=' in kv)
        if 'v' in f and 'lin' in f:
            lut[int(f['v'])] = int(f['lin'])
    if len(lut) != 256:
        raise SystemExit('the ink decode table has %d entries, expected 256' % len(lut))
    return lut


def read_pgm(path):
    toks = open(path, 'r', encoding='ascii', errors='replace').read().split()
    if not toks or toks[0] != 'P2':
        raise SystemExit('%s is not a P2 PGM (first token %r)' % (path, toks[:1]))
    w, h, _max = int(toks[1]), int(toks[2]), int(toks[3])
    pix = [int(t) for t in toks[4:4 + w * h]]
    if len(pix) != w * h:
        raise SystemExit('%s has %d pixels, header says %d' % (path, len(pix), w * h))
    return w, h, pix


def geometry(w, h, pix, lut):
    """Per-line ink count, bbox, and the centroid of the LIGHT it carries.

    The centroid is coverage-weighted in linear light through the shared table: a thresholded count
    centroid measures the coverage ramp rather than the glyph (on the 2026-12-16 resolution change the
    thresholded centroid of one line moved 2.03 px while every bbox stayed identical and the light's
    centroid moved 0.074 px).
    """
    out = []
    for i in range(len(LINES)):
        # one band per baseline: 45 px above it (ascenders and marks) and 21 below (descenders),
        # the same band on both canvases so any clipping cancels in the comparison
        top = BASE0 + i * LINE_H - 45
        bot = top + LINE_H
        top, bot = max(0, top), min(h, bot)
        n = sx = sy = 0
        cov = 0
        mom = 0
        x0 = y0 = 10 ** 9
        x1 = y1 = -1
        for y in range(top, bot):
            row = y * w
            for x in range(w):
                v = pix[row + x]
                ink = LIGHT - lut[v]
                if ink > 0:
                    cov += ink
                    mom += ink * x
                if v < INK:
                    n += 1
                    sx += x
                    sy += y
                    if x < x0: x0 = x
                    if x > x1: x1 = x
                    if y < y0: y0 = y
                    if y > y1: y1 = y
        out.append({'n': n, 'cov': cov, 'cmp': (mom * 1000 // cov) if cov else -1,
                    'cx': (sx / n) if n else 0.0, 'cy': (sy / n) if n else 0.0,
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
    ap.add_argument('--lut', help='256-line table printed by tests/helpers/ink_light.ruu; built and '
                                  'run automatically when omitted and RUU_ZIG is set')
    ap.add_argument('--limit', type=float, default=1.5,
                    help='per-line linear-light centroid tolerance in px (default 1.5). This is the '
                         'agreement between two different shapers and rasterisers - PIL + libraqm '
                         'against ours - measured at 1.232 px worst on 2026-12-16, not a tolerance for '
                         'our own drift. Drift is gated at 0.15 px by tests/arabic_ink.test.js against a '
                         'recorded golden of our own paint.')
    ap.add_argument('--selfcheck', action='store_true',
                    help='render the reference, write it as a PGM and compare it with itself')
    a = ap.parse_args()

    lut = load_lut(a.lut)
    rw, rh, rpix = reference_canvas(a.font)
    ref = geometry(rw, rh, rpix, lut)
    print('reference: %s  %dx%d  %d ink pixels' % (a.font, rw, rh, sum(g['n'] for g in ref)))
    for i, g in enumerate(ref):
        print('  line %d  ink %6d  light %12d  centroid %9d mpx  bbox %s'
              % (i, g['n'], g['cov'], g['cmp'], g['bbox']))

    if a.selfcheck:
        write_pgm('/tmp/ink_reference_selfcheck.pgm', rw, rh, rpix)
        ours_path = '/tmp/ink_reference_selfcheck.pgm'
    elif a.ours:
        ours_path = a.ours
    else:
        print('\nno --ours given: reference only (the comparison needs the built canvas)')
        return 0

    ow, oh, opix = read_pgm(ours_path)
    ours = geometry(ow, oh, opix, lut)
    print('\nours: %s  %dx%d  %d ink pixels' % (ours_path, ow, oh, sum(g['n'] for g in ours)))
    worst = 0.0
    bad = []
    for i, (r, o) in enumerate(zip(ref, ours)):
        d = (o['cmp'] - r['cmp']) / 1000.0
        worst = max(worst, abs(d))
        flag = '' if abs(d) <= a.limit else '   OVER LIMIT'
        if flag:
            bad.append(i)
        print('  line %d  light ours %12d ref %12d  centroid delta %+7.3f px%s'
              % (i, o['cov'], r['cov'], d, flag))
    print('\nworst linear-light centroid delta %.3f px (limit %.3f)' % (worst, a.limit))
    if bad:
        print('VERDICT: lines %s moved more than the limit - the new paint is NOT verified, do not '
              're-record the golden' % bad)
        return 1
    print('VERDICT: every line within the limit - the new paint matches the reference layout. The '
          'drift gate is tests/arabic_ink.test.js (0.15 px against a recorded golden of our own '
          'paint); this report is the independent check that the paint is right, and both belong in '
          'the commit message')
    return 0


if __name__ == '__main__':
    sys.exit(main())
