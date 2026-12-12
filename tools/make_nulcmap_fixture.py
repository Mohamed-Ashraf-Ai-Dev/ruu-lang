#!/usr/bin/env python3
"""Build the font fixture that maps U+0000 to a glyph.

Every face this project embeds answers 0 for U+0000, so a ligature probe that asks the font for
U+0000 by mistake has always been answered "no glyph" in every suite and every device run. Android's
own chain is Roboto plus the Noto family, and Noto maps U+0000 - which is how a label drawn with the
phone's face came out as a single letter while every test stayed green.

This fixture is the smallest font that answers the way Noto does: U+0000 maps to glyph 1, the seven
letters of "PHYSLAB" map to their own glyphs, every glyph carries the same advance, and no glyph has
an outline (layout is what is under test, not ink). A laid-out label must therefore be seven glyphs
wide and seven times one glyph's width; a reader that treats the zero codepoint as a question
collapses three characters at a time and fails both.
"""
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

OUT = 'tests/ligature_sentinel/nulcmap.ttf'
LETTERS = 'PHYSLAB'
ADV = 500


def build(path):
    glyphs = ['.notdef', 'nul'] + list(LETTERS)
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    cmap = {0x0000: 'nul'}
    for i, ch in enumerate(LETTERS):
        cmap[ord(ch)] = ch
    fb.setupCharacterMap(cmap)
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (ADV, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'Ruu Nul Cmap Fixture', 'styleName': 'Regular'})
    fb.setupOS2()
    fb.setupPost()
    fb.save(path)


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else OUT
    build(path)
    print('wrote %s: U+0000 -> glyph 1, %s at advance %d, no outlines' % (path, LETTERS, ADV))


if __name__ == '__main__':
    main()
