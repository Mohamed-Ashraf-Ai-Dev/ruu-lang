#!/usr/bin/env python3
"""Build the font fixtures that map U+0000 to a glyph, and the ones whose advances are missing.

Every face this project embeds answers 0 for U+0000, so a ligature probe that asks the font for
U+0000 by mistake has always been answered "no glyph" in every suite and every device run. Android's
own chain is Roboto plus the Noto family, and Noto maps U+0000 - which is how a label drawn with the
phone's face came out as a single letter while every test stayed green.

nulcmap.ttf is the smallest font that answers the way Noto does: U+0000 maps to glyph 1, the seven
letters of "PHYSLAB" map to their own glyphs, every glyph carries the same advance, and no glyph has
an outline (layout is what is under test, not ink). A laid-out label must therefore be seven glyphs
wide and seven times one glyph's width; a reader that treats the zero codepoint as a question
collapses three characters at a time and fails both.

The other three exist so the WIDTH guard - "a multi-character string's laid-out width must be
greater than one glyph's advance" - can be proved in the red direction on a real face, not by
argument. Each one is the shape of a different way the guard has to fire:

  nulcmap_zero_adv.ttf  U+0000 maps to a glyph with advance 0, the letters carry a real advance.
                        With the U+0000 bug present this lays out three glyphs whose total width is
                        EXACTLY one glyph's advance - the number NotoKufiArabic produced on the
                        device - so the width clause alone would have caught the real defect even if
                        the glyph count had looked right.
  one_adv.ttf           The character count is right and the width is still exactly one glyph's
                        advance: one glyph carries an advance and every other glyph carries none,
                        which is what a face with a short hmtx or a wrong hhea numberOfHMetrics does.
                        Only the width clause can catch this one.
  zero_adv.ttf          No glyph carries an advance at all. The laid-out width is ZERO and every
                        character lands on the same pen position - the reported symptom, with a
                        correct glyph count.
"""
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

LETTERS = 'PHYSLAB'
ADV = 500
NUL = 'nul'

VARIANTS = {
    # name: {glyph: advance}. The U+0000 glyph and the letters; .notdef always carries ADV.
    'nulcmap': {NUL: ADV, **{ch: ADV for ch in LETTERS}},
    'nulcmap_zero_adv': {NUL: 0, **{ch: ADV for ch in LETTERS}},
    'one_adv': {NUL: 0, 'P': ADV, **{ch: 0 for ch in LETTERS if ch != 'P'}},
    'zero_adv': {NUL: 0, **{ch: 0 for ch in LETTERS}},
}


def build(path, advances):
    """One fixture. `advances` gives each glyph's advance width; nothing else varies between them."""
    glyphs = ['.notdef'] + list(advances)
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    cmap = {0x0000: NUL}
    for ch in LETTERS:
        cmap[ord(ch)] = ch
    fb.setupCharacterMap(cmap)
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (advances.get(g, ADV), 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'Ruu Nul Cmap Fixture', 'styleName': 'Regular'})
    fb.setupOS2()
    fb.setupPost()
    fb.save(path)


def main():
    args = sys.argv[1:]
    if '--all' in args:
        names = list(VARIANTS)
    elif '--variant' in args:
        names = [args[args.index('--variant') + 1]]
    else:
        names = ['nulcmap']
    for name in names:
        path = 'tests/ligature_sentinel/%s.ttf' % name
        build(path, VARIANTS[name])
        print('wrote %s: U+0000 -> %s, %s, advances %s' % (
            path, NUL, LETTERS, [VARIANTS[name][g] for g in [NUL] + list(LETTERS)]))


if __name__ == '__main__':
    main()
