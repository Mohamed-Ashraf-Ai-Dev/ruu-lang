#!/usr/bin/env python3
"""Cursive chain fixture: does the gate's model place a cursive CHAIN where HarfBuzz does?

The Arabic corpus has no cursive chain: 12 pairs, each in its own string, no glyph is both a
child and a parent. On a single pair both readings of the RightToLeft lookup flag impose the same
constraint, so the corpus cannot tell them apart. This fixture can.

Why the flag matters. In HarfBuzz (OT/Layout/GPOS/CursivePosFormat1.hh) the flag decides which
glyph of a pair is the child that carries the offset and which is the parent that keeps its
baseline position:

    if (!(c->lookup_props & LookupFlag::RightToLeft)) { swap(child, parent); negate offsets; }

With the flag set - which this fixture's lookup is - the earlier glyph is the child, so the END of
a chain keeps its position and the chain is built backwards from it. Without it, the start of the
chain stays. On a single pair the two readings are the same relation; on a chain they differ by a
translation of the whole chain, and a relative anchor test cannot see a translation.

Three modes:
  (default)      check the MODEL against the committed fixture: tests/arabic_hb/cursive_chain.ttf
                 and its expected table. Needs fontTools only, so CI can run it anywhere.
  --build DUMP   check the SHAPER: read a dump the build produced and compare its y values against
                 the same committed table. This is the half the model check cannot reach - the model
                 agreeing with HarfBuzz says nothing about what the build places.
                 Make the dump with:
                   node bin/ruu.js run examples/kit-demo-ar/chainpos.ruu > /tmp/chain_build.out
                   python3 tools/arabic_cursive_chain.py --build /tmp/chain_build.out
                 The dump is G <i> <gids...> and P <i> <gid> <x> <y> ... in 1/256 px at 64 px,
                 y screen down. The expected values are always HarfBuzz's; a disagreement is
                 reported with both sides and never fixed by editing the table to match the build.
  --regenerate   rebuild both with HarfBuzz (needs uharfbuzz) and rewrite the expected table.

Exit 0 when the model (or, with --build, the shaper) matches HarfBuzz, 1 when it does not, 3 when
the fixture is missing or its font is not the one the table was recorded against.
"""
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TTF = os.path.join(ROOT, 'tests', 'arabic_hb', 'cursive_chain.ttf')
EXPECTED = os.path.join(ROOT, 'tests', 'arabic_hb', 'cursive_chain_expected.txt')
TEXT = 'abcd'
TOL = 1.0        # font units; see check_build
# every glyph exits at (0,0); every glyph after the first enters at (400,100). The 100 in y is what
# makes the two readings of the flag differ: with a flat y every reading gives the same answer.
ENTRY = (400, 100)
EXIT = (0, 0)


def build_font(path, flag=True):
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
    glyphs = ['.notdef'] + list(TEXT)
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({ord(c): c for c in TEXT})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'CursiveChainFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    fea = ('languagesystem DFLT dflt;\nlanguagesystem arab dflt;\n'
           'feature curs {\n  lookup curs1 {\n    %s\n'
           '    pos cursive a <anchor NULL> <anchor %d %d>;\n'
           '    pos cursive b <anchor %d %d> <anchor %d %d>;\n'
           '    pos cursive c <anchor %d %d> <anchor %d %d>;\n'
           '    pos cursive d <anchor %d %d> <anchor NULL>;\n'
           '  } curs1;\n} curs;\n'
           % ('lookupflag RightToLeft;' if flag else '',
              EXIT[0], EXIT[1],
              ENTRY[0], ENTRY[1], EXIT[0], EXIT[1],
              ENTRY[0], ENTRY[1], EXIT[0], EXIT[1],
              ENTRY[0], ENTRY[1]))
    addOpenTypeFeaturesFromString(fb.font, fea)
    fb.save(path)


def shape(path):
    """HarfBuzz's own layout of TEXT: glyph ids in logical order, y offsets as HarfBuzz gives them."""
    import uharfbuzz as hb
    face = hb.Face(hb.Blob.from_file_path(path))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str(TEXT)
    buf.direction = 'rtl'
    buf.script = 'Arab'
    buf.language = 'ar'
    hb.shape(font, buf, {})
    out = [(inf.codepoint, p.y_offset, p.x_advance)
           for inf, p in zip(buf.glyph_infos, buf.glyph_positions)]
    return out[::-1]        # an RTL buffer comes back in visual order; the model wants logical


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def regenerate():
    build_font(TTF)
    hb_out = shape(TTF)
    lines = [
        '# Cursive chain fixture: HarfBuzz %s placing a 4-glyph cursive chain.' % _hb_version(),
        '# Generated by tools/arabic_cursive_chain.py --regenerate. Do not edit by hand.',
        '# The lookup is one CursivePos with lookupflag RightToLeft; exit anchors (0,0), entry (400,100).',
        '# The chain is a-b-c-d: a has no entry, d has no exit, b and c have both, so b and c are each',
        '# a child of one link and the parent of another. That is what the corpus never contains.',
        '# font-sha256 %s' % sha256(TTF),
        '# format: G <gid...>   |   Y <gid:y> ...   |   A <gid:advance> ...   |   X <gid:x> ...',
        '# (logical order, font units; y up as HarfBuzz gives it, advance as HarfBuzz sets it,',
        '#  x as the build frames an RTL line: the right edge of the line is 0, so x is negative)',
        'G ' + ' '.join(str(g) for g, _, _ in hb_out),
        'Y ' + ' '.join('%d:%d' % (g, y) for g, y, _ in hb_out),
        'A ' + ' '.join('%d:%d' % (g, a) for g, _, a in hb_out),
        'X ' + ' '.join('%d:%d' % (g, x) for g, x in zip((g for g, _, _ in hb_out), _cum(hb_out))),
    ]
    open(EXPECTED, 'w').write('\n'.join(lines) + '\n')
    print('wrote %s and %s' % (TTF, EXPECTED))


def _cum(hb_out):
    """The pen positions HarfBuzz's advances imply, in the frame the build uses for RTL.

    HarfBuzz reports advances and offsets, not a pen: an RTL line runs right to left, so a glyph's
    origin sits one cumulative advance to the left of the line's right edge. That is the same
    frame gpos_place reports, which is what makes the two numbers comparable at all.
    """
    total = 0
    out = []
    for _, _, adv in hb_out:
        total += adv
        out.append(-total)
    return out


def _hb_version():
    try:
        import uharfbuzz as hb
        return hb.version_string()
    except Exception:
        return '(version unknown)'


def load_expected():
    fields, gids, ys, advs, xs = {}, None, None, None, None
    for line in open(EXPECTED, encoding='utf8'):
        line = line.rstrip('\n')
        if line.startswith('# font-sha256'):
            fields['font'] = line.split()[-1]
        elif line.startswith('G '):
            gids = [int(x) for x in line.split()[1:]]
        elif line.startswith('Y '):
            ys = [int(t.split(':')[1]) for t in line.split()[1:]]
        elif line.startswith('A '):
            advs = [int(t.split(':')[1]) for t in line.split()[1:]]
        elif line.startswith('X '):
            xs = [int(t.split(':')[1]) for t in line.split()[1:]]
    return fields.get('font'), gids, ys, advs, xs


def check(gate_module=None, quiet=False):
    """Compare the gate's model with the committed HarfBuzz table. Returns (ok, chains, worst, rows)."""
    if not (os.path.exists(TTF) and os.path.exists(EXPECTED)):
        print('fixture missing: %s or %s - run with --regenerate on a machine with uharfbuzz'
              % (TTF, EXPECTED))
        return False, 0, 0.0, []
    want, gids, ys, advs, xs = load_expected()
    got = sha256(TTF)
    if want != got:
        print('fixture font and table do not match:')
        print('  the font   %s\n             sha256 %s' % (TTF, got))
        print('  the table  was recorded against %s' % want)
        print('  regenerate both: tools/arabic_cursive_chain.py --regenerate')
        return False, 0, 0.0, []
    if gate_module is None:
        import importlib.util
        spec = importlib.util.spec_from_file_location('gate', os.path.join(HERE, 'arabic_font_gate.py'))
        gate_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gate_module)
    font = gate_module.Font(TTF)
    a = gate_module.analyse(font, gids, string_index=None)
    parents = {v[0] for v in a['cursive'].values()}
    chains = sum(1 for k in a['cursive'] if k in parents)
    rows, worst = [], 0.0
    for k, gid in enumerate(gids):
        model_up = -a['y'][k]          # the model's y is screen down, HarfBuzz's is y up
        diff = model_up - ys[k]
        worst = max(worst, abs(diff))
        role = 'child' if k in a['cursive'] else ('parent' if k in parents else '-')
        rows.append((gid, role, ys[k], model_up, diff))
    if not quiet:
        print('fixture   %s' % TTF)
        print('table     %s  (%d glyphs, %d links, %d glyphs both child and parent)'
              % (EXPECTED, len(gids), len(a['cursive']), chains))
        print('')
        print('%-5s %-6s %-11s %-11s %-11s' % ('gly', 'role', 'HarfBuzz y', 'model y', 'model - HB'))
        for gid, role, want_y, got_y, diff in rows:
            print('%-5d %-6s %-11.1f %-11.1f %-11.1f' % (gid, role, want_y, got_y, diff))
        print('')
        # The count, not a yes/no dressed as one: this line read 1 on a fixture with two glyphs
        # that are both a child and a parent, because it printed `1 if chains else 0`. The gate's
        # own row prints the count; this one now agrees with it.
        print('cursive chains exercised: %d' % chains)
    ok = worst <= 1e-6
    return ok, chains, worst, rows


def parse_dump(path):
    """G/P lines from a build dump: index -> [(gid, x, y)], x and y in 1/256 px at 64 px."""
    out, gids = {}, {}
    for line in open(path, encoding='utf8'):
        if line.startswith('G '):
            q = line.split()
            gids[int(q[1])] = [int(t) for t in q[2:] if t]
        elif line.startswith('P '):
            q = line.split()
            n = [int(t) for t in q[2:] if t]
            out[int(q[1])] = [tuple(n[i:i + 4]) for i in range(0, len(n) - 3, 4)]
    return gids, out


def check_build(dump_path, gate_module=None):
    """The build's placement of the chain against the committed HarfBuzz table.

    This is the half the model comparison cannot do: it judges the SHAPER. The expected values are
    HarfBuzz's, read from the committed table, never from the model - a model that agrees with
    itself proves nothing about the build.
    """
    want, gids, ys, advs, xs = load_expected()
    got = sha256(TTF)
    if want != got:
        print('fixture font and table do not match; regenerate both')
        return False, 0, 0.0
    dg, dp = parse_dump(dump_path)
    chain_idx = None
    for idx in sorted(dp):
        if [t[0] for t in dp[idx]] == gids:
            chain_idx = idx
    if chain_idx is None:
        print('the dump has no entry whose glyphs are %s, so it did not shape the chain' % gids)
        print('cursive chains exercised: 0')
        return False, 0, 0.0
    if gate_module is None:
        import importlib.util
        spec = importlib.util.spec_from_file_location('gate', os.path.join(HERE, 'arabic_font_gate.py'))
        gate_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gate_module)
    font = gate_module.Font(TTF)
    a = gate_module.analyse(font, gids, string_index=None)
    parents = {v[0] for v in a['cursive'].values()}
    chains = sum(1 for k in a['cursive'] if k in parents)
    k_units = 64 * 256 / font.upem          # dump 1/256 px -> font units
    print('build     %s  (chain entry %d)' % (dump_path, chain_idx))
    print('table     %s  (HarfBuzz)' % EXPECTED)
    print('')
    print('%-5s %-6s %-10s %-10s %-10s %-10s %-10s %-10s %-8s %-8s %-8s'
          % ('gly', 'role', 'HB y', 'build y', 'HB x', 'build x',
             'HB adv', 'build adv', 'dy', 'dx', 'dadv'))
    worst_y = worst_x = worst_adv = 0.0
    for k, gid in enumerate(gids):
        up = -dp[chain_idx][k][2] / k_units     # the dump's y is screen down
        bx = dp[chain_idx][k][1] / k_units
        adv = dp[chain_idx][k][3] / k_units
        dy, dx, dadv = up - ys[k], bx - xs[k], adv - advs[k]
        worst_y, worst_x, worst_adv = (max(worst_y, abs(dy)), max(worst_x, abs(dx)),
                                       max(worst_adv, abs(dadv)))
        role = 'child' if k in a['cursive'] else ('parent' if k in parents else '-')
        print('%-5d %-6s %-10.1f %-10.1f %-10.1f %-10.1f %-10d %-10.1f %-8.1f %-8.1f %-8.1f'
              % (gid, role, ys[k], up, xs[k], bx, advs[k], adv, dy, dx, dadv))
    print('')
    print('cursive chains exercised: %d' % chains)
    # TOL is one font unit: the build places in 1/256 px, so at 64 px a font unit is 0.064 px and
    # the fixed-point rounding alone is worth a fraction of one. The repo's rule for a position is
    # 0.5 px, which is 7.8 font units here; anything under one unit is the arithmetic, not the font.
    ok = max(worst_y, worst_x, worst_adv) <= TOL
    return ok, chains, max(worst_y, worst_x, worst_adv), (worst_y, worst_x, worst_adv)


def main():
    if '--regenerate' in sys.argv:
        regenerate()
        return 0
    if '--build' in sys.argv:
        dump = sys.argv[sys.argv.index('--build') + 1]
        ok, chains, worst, parts = check_build(dump)
        if not ok:
            print('')
            print('FAIL: the build is %.1f font units from HarfBuzz (y %.1f, x %.1f, advance %.1f).'
                  % (worst, parts[0], parts[1], parts[2]))
            print('      The fixture is HarfBuzz\'s answer; the build either meets it or it does not.')
            return 1
        print('')
        print('PASS: the build places the chain where HarfBuzz does.')
        return 0
    ok, chains, worst, _ = check()
    if not ok:
        print('')
        print('FAIL: the model places the chain %.1f font units from where HarfBuzz places it.' % worst)
        print('      A relative anchor test cannot see this: it is a translation of the whole chain.')
        return 1
    print('')
    print('PASS: the model places the chain where HarfBuzz places it.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
