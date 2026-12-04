#!/usr/bin/env python3
"""Subset the full Amiri Regular (SIL OFL 1.1) for the kit RTL font, flatten composite glyphs,
and write a TTF. Usage: gen_amiri_subset.py Amiri-Regular.ttf out.ttf

STALE: kept for reference only. This flattens composites and drops the layout tables; the kit
font modules now come from `gen_arabic_tables.py build` (two-phase layout closure, composites
and GSUB/GPOS/GDEF kept, `--font-full` for the whole Arabic block)."""
import sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.recordingPen import DecomposingRecordingPen

def unicodes():
    u = set(range(0x20, 0x7F))                       # Latin basic
    u |= {0xA0, 0xAB, 0xBB, 0xD7, 0xF7}               # nbsp, guillemets, times, divide
    u |= set(range(0x600, 0x700))                     # Arabic block
    u |= set(range(0x750, 0x780))                     # Arabic Supplement
    u |= set(range(0x200B, 0x2010))                   # ZW space, ZWNJ, ZWJ, LRM, RLM
    u |= {0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E,
          0x2022, 0x2026, 0x2039, 0x203A, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x2066, 0x2067, 0x2068, 0x2069}
    u |= set(range(0xFB50, 0xFDFF + 1))               # Presentation Forms-A
    u |= set(range(0xFE70, 0xFEFF + 1))               # Presentation Forms-B
    return sorted(u)

def main(src, dst):
    font = TTFont(src)
    opts = subset.Options()
    opts.layout_features = ['init', 'medi', 'fina', 'isol', 'rlig', 'liga', 'ccmp', 'locl', 'rtlm', 'calt',
                            'kern', 'mark', 'mkmk', 'curs']
    opts.hinting = False
    opts.notdef_outline = True
    opts.glyph_names = True
    opts.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    opts.drop_tables += ['DSIG', 'FFTM', 'MATH', 'meta']
    opts.layout_closure = True
    s = subset.Subsetter(opts)
    s.populate(unicodes=unicodes())
    s.subset(font)
    glyf, order = font['glyf'], font.getGlyphOrder()
    gs = font.getGlyphSet()
    for name in order:
        g = glyf[name]
        if g.isComposite():
            pen = DecomposingRecordingPen(gs)
            gs[name].draw(pen)
            tp = TTGlyphPen(None)
            pen.replay(tp)
            glyf[name] = tp.glyph()
    font.save(dst)
    f2 = TTFont(dst)
    print(dst, len(f2.getGlyphOrder()), 'glyphs', len(f2.getBestCmap()), 'cmap entries')

if __name__ == '__main__':
    main(*sys.argv[1:3])
