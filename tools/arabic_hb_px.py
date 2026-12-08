#!/usr/bin/env python3
"""Judges the build's Arabic positions against HarfBuzz at phone sizes, not only at 64 px.

The reference (tests/arabic_hb/hb_reference_64px.txt) holds HarfBuzz's positions in FONT UNITS,
which do not change with the pixel size; only the tolerance does. So the same reference can judge
12, 16 and 24 px by reading the build's dump at those sizes and applying the repo's rule - a
position differs when it is more than 0.5 px away - at that size.

  python3 tools/arabic_hb_px.py            # 12, 16, 24 and 64 px
  python3 tools/arabic_hb_px.py 12 16      # just these

What it does per size: writes a posdump variant with that PX beside its data modules, builds it
with the js backend (the interpreter takes about a minute per size on the 300 KB font module), runs
it, and compares. Corpus strings 41 and 42 are Latin and are excluded: posdump lays every string
RTL because it exists to test the RTL path, so comparing them here would manufacture two phantom
divergences. The 64 px run is included as the control: it must agree with the gate.

Exit status is 1 if any position differs beyond the rule at any size.
"""
import os, re, subprocess, sys, tempfile, shutil

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DEMO = os.path.join(ROOT, 'examples', 'kit-demo-ar')
REF = os.path.join(ROOT, 'tests', 'arabic_hb', 'hb_reference_64px.txt')
LTR_STRINGS = (41, 42)
UPEM = 1000


def load_reference():
    gids, pos = {}, {}
    for line in open(REF, encoding='utf8'):
        if line.startswith('#') or not line.strip():
            continue
        q = line.split()
        if q[0] == 'G':
            gids[int(q[1])] = [int(t) for t in q[2:]]
        elif q[0] == 'P':
            pos[int(q[1])] = [tuple(int(v) for v in t.split(':')) for t in q[2:]]
    return gids, pos


def dump_at(px, ref_gids, ref_pos, workdir):
    src = os.path.join(DEMO, 'posdump.ruu')
    body = open(src, encoding='utf8').read()
    if 'const PX: int64 = 64;' not in body:
        raise SystemExit('posdump.ruu no longer declares "const PX: int64 = 64;" - fix this tool')
    variant = os.path.join(DEMO, 'posdump_px%d.ruu' % px)
    open(variant, 'w', encoding='utf8').write(body.replace('const PX: int64 = 64;', 'const PX: int64 = %d;' % px))
    out = os.path.join(workdir, 'px%d' % px)
    try:
        b = subprocess.run(['node', 'bin/ruu.js', 'build', variant, '--backend=js', '--out=' + out],
                           cwd=ROOT, capture_output=True, text=True, timeout=300)
        if b.returncode != 0:
            raise SystemExit('build failed at %d px:\n%s' % (px, (b.stdout + b.stderr)[-800:]))
        r = subprocess.run(['node', 'program.mjs'], cwd=out, capture_output=True, text=True, timeout=300)
        if r.returncode != 0:
            raise SystemExit('run failed at %d px:\n%s' % (px, (r.stdout + r.stderr)[-800:]))
        return r.stdout.strip().split('\n')
    finally:
        if os.path.exists(variant):
            os.remove(variant)


def judge(px, lines, ref_gids, ref_pos):
    k = px * 256.0 / UPEM
    tol = 0.5 * UPEM / px
    judged = differ = gid_rows = 0
    worst, worst_at = 0.0, None
    for i, line in enumerate(lines):
        q = line.split()
        if not q:
            continue
        dg = [int(q[j]) for j in range(0, len(q), 5)]
        dx = [int(q[j]) for j in range(1, len(q), 5)]
        dy = [int(q[j]) for j in range(2, len(q), 5)]
        rp = ref_pos.get(i, [])
        # The P line's glyphs, not the G line's: the G line keeps the default-ignorable glyph 1
        # (U+200C and friends) that our layout omits and that carries zero advance.
        # The glyph sequence is judged for EVERY string, the two pure-LTR ones included: their x
        # coordinates run the other way, but their glyphs are still HarfBuzz's to define. Skipping
        # them whole is how a subset that silently dropped Latin ligatures from the LTR path passed
        # this tool while the repo gate failed on string 42.
        # Pure-LTR strings are judged on the reference's GLYPH row, not its position row: their
        # position row was dumped with the RTL path, and a shaper that lays Latin RTL is not the
        # thing under test here. The glyph row is HarfBuzz's own answer and does not depend on
        # direction, so a subset that drops a Latin ligature fails here.
        if i in LTR_STRINGS:
            if dg != ref_gids.get(i, []):
                gid_rows += 1
            continue
        if dg != [t[0] for t in rp]:
            gid_rows += 1
            continue
        for j in range(min(len(rp), len(dx))):
            judged += 1
            m = max(abs(dx[j] / k - rp[j][1]), abs(dy[j] / k - rp[j][2]))
            if m > worst:
                worst, worst_at = m, (i, j)
            if m > tol:
                differ += 1
    return judged, differ, gid_rows, worst / UPEM * px, worst_at


def main(argv):
    sizes = [int(a) for a in argv[1:]] or [12, 16, 24, 64]
    ref_gids, ref_pos = load_reference()
    workdir = tempfile.mkdtemp(prefix='ruu-hb-px-')
    bad = 0
    try:
        print('# HarfBuzz reference: %s (font units; the rule is 0.5 px at each size)' % os.path.relpath(REF, ROOT))
        print('# glyph sequences judged for all 360 strings; positions for 358 - strings 41 and 42 are')
        print('# pure LTR and this dump lays every string RTL, so their x runs the other way. Their')
        print('# glyphs are judged; only their positions are exempt.')
        for px in sizes:
            lines = dump_at(px, ref_gids, ref_pos, workdir)
            judged, differ, gid_rows, worst_px, worst_at = judge(px, lines, ref_gids, ref_pos)
            print('px %2d: positions judged %d, differ %d, gid rows %d, worst %.4f px%s'
                  % (px, judged, differ, gid_rows, worst_px,
                     '' if worst_at is None else ' at string %d position %d' % worst_at))
            bad += differ + gid_rows
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    print('')
    print('PASS: every position is within 0.5 px of HarfBuzz at every size.' if bad == 0 else
          'FAIL: %d positions are outside the rule.' % bad)
    return 0 if bad == 0 else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
