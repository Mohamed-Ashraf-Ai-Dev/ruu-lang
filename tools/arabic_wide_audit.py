#!/usr/bin/env python3
"""Audit the wide Arabic subset that ships as an evidence asset, not as the app font.

tests/arabic_hb/wide/amiri_subset_wide.ttf is built by tools/gen_arabic_tables.py from Amiri 1.002
over the shipped ranges plus U+0600-06FF, U+0750-077F, U+08A0-08FF and U+1EE00-1EFFF. It is not
swapped into the four font_data.ruu modules: it costs +123 KiB in an APK and standard Arabic, Persian
and Urdu are already inside the shipped subset. It is here to prove the pipeline covers those ranges
when someone needs them, with numbers, and to keep the cost of that decision on the record.

This audit is repeatable without the Ruu toolchain: it reads the asset with fontTools and shapes with
uharfbuzz. Position parity for the wide font is recorded in tests/arabic_hb/wide/README.md, because
measuring it needs the wide font temporarily in examples/kit-demo-ar (the posdump path the parity
judge drives), and the tree keeps the shipped font there.

Prints "ALL PASS" on success; a mismatch is named rather than counted down.
"""
import hashlib
import json
import os
import sys
import unicodedata

import uharfbuzz as hb
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WIDE = os.path.join(ROOT, 'tests', 'arabic_hb', 'wide', 'amiri_subset_wide.ttf')
SHIPPED = os.path.join(ROOT, 'examples', 'kit-demo-ar', 'amiri_subset.ttf')
# Optional: the full Amiri face, to tell "the family does not have it" apart from "the subset
# dropped it". Not required for the audit; the check that needs it is skipped without it.
FULL = os.environ.get('RUU_AMIRI_FULL', '')

# The numbers this asset was built and measured at. Changing the asset means changing these.
EXPECT_BYTES = 414336
EXPECT_GLYPHS = 5681
EXPECT_CMAP = 1493
EXPECT_SHA256 = '33df3455e8d1a3b75709715956b8a4d2c2079d0afe35a07e34faf589a9d76d88'

# Real prose, one string per thing the wider ranges are supposed to buy.
SAMPLES = [
    ('paragraph that shipped with boxes',
     'السلام عليكم، عدد السكان 100\u066c000 نسمة و 45\u066a منهم تحت 20 سنة. انتهى\u06d4'),
    ('decimal separator', '٣\u066b١٤'),
    ('Extended-A letters the family has', '\u08a0\u08b6\u08b7\u08bb\u08bd\u08f0\u08f1\u08f2'),
    ('Quranic annotation', 'بِسْمِ اللَّهِ \u06dd\u06de'),
]


def shape_notdef(font_bytes, text):
    face = hb.Face(hb.Blob(font_bytes))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.direction = 'rtl'
    buf.script = 'Arab'
    buf.language = 'ar'
    hb.shape(font, buf, {})
    gids = [i.codepoint for i in buf.glyph_infos]
    return len(gids), sum(1 for g in gids if g == 0)


def main():
    bad = []
    data = open(WIDE, 'rb').read()
    sha = hashlib.sha256(data).hexdigest()
    font = TTFont(WIDE)
    glyphs = font['maxp'].numGlyphs
    cmap = font.getBestCmap()

    print('wide asset: %d B, sha256 %s' % (len(data), sha))
    print('wide font: %d glyphs, cmap %d' % (glyphs, len(cmap)))
    for label, got, want in (('bytes', len(data), EXPECT_BYTES), ('glyphs', glyphs, EXPECT_GLYPHS),
                             ('cmap', len(cmap), EXPECT_CMAP), ('sha256', sha, EXPECT_SHA256)):
        if got != want:
            bad.append('%s %s, expected %s' % (label, got, want))

    for label, text in SAMPLES:
        n, notdef = shape_notdef(data, text)
        print('%-32s glyphs %3d notdef %d' % (label, n, notdef))
        if notdef:
            bad.append('%s: %d .notdef glyphs' % (label, notdef))

    # What the wider ranges actually add, stated as coverage rather than as a byte count. The
    # Extended-A ceiling is the family's, not this build's: 47 of the 84 assigned codepoints are
    # absent from the full Amiri face too, so no subset of it can carry them.
    shipped = TTFont(SHIPPED).getBestCmap()
    for name, lo, hi in (('Arabic', 0x0600, 0x06FF), ('Arabic Supplement', 0x0750, 0x077F),
                         ('Arabic Extended-A', 0x08A0, 0x08FF), ('Arabic Math', 0x1EE00, 0x1EFFF)):
        assigned = [cp for cp in range(lo, hi + 1) if unicodedata.category(chr(cp)) != 'Cn']
        in_wide = sum(1 for cp in assigned if cp in cmap)
        in_shipped = sum(1 for cp in assigned if cp in shipped)
        print('%-20s assigned %4d  shipped %4d  wide %4d  added %4d'
              % (name, len(assigned), in_shipped, in_wide, in_wide - in_shipped))
        if in_wide < in_shipped:
            bad.append('%s: wide font covers less than the shipped one' % name)

    ext_a = [cp for cp in range(0x08A0, 0x0900) if unicodedata.category(chr(cp)) != 'Cn']
    if FULL and os.path.exists(FULL):
        full = TTFont(FULL).getBestCmap()
        unreachable = [cp for cp in ext_a if cp in full and cp not in cmap]
        print('Extended-A in the full face but not in the wide subset: %d' % len(unreachable))
        if unreachable:
            bad.append('wide subset dropped %d codepoints the full face has: %s'
                       % (len(unreachable), ' '.join('%04X' % c for c in unreachable[:8])))
    else:
        print('Extended-A full-face check skipped (set RUU_AMIRI_FULL to the full Amiri 1.002 path)')

    if bad:
        print('FAIL: ' + '; '.join(bad))
        return 1
    print('ALL PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
