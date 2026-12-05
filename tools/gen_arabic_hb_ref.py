#!/usr/bin/env python3
"""Regenerates tests/arabic_hb/hb_reference_64px.txt: the HarfBuzz reference for the 360-string
Arabic corpus (examples/kit-demo-ar/corpus_data.ruu).

  pip install uharfbuzz
  python3 tools/gen_arabic_hb_ref.py > tests/arabic_hb/hb_reference_64px.txt

Scope, stated so nobody reads more into it than it holds: 360 strings, ONE font
(examples/kit-demo-ar/amiri_subset.ttf), default features, script Arab / language ar / direction
rtl for every string except corpus #41 and #42 (Latin, shaped ltr, script Latn). There is NO bidi
reordering in this reference: the mixed-direction strings #38-#40 are shaped as a single RTL run.
Positions are HarfBuzz's own font units (x = glyph left edge, y = vertical offset, screen-down
positive); for RTL strings x is measured from the line's right edge (0) and runs negative. Glyphs
are in LOGICAL order (HarfBuzz returns visual order, so RTL lines are reversed).
"G" lines: every glyph id HarfBuzz emits (U+200C comes out as glyph 1, a zero-width space).
"P" lines: gid:x:y, with the default-ignorable glyphs (U+200C/200D/200E/200F) left out, because
our layout path omits them and they have zero advance.
"""
import re, sys, os
import uharfbuzz as hb
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
kd = os.path.join(root, 'examples', 'kit-demo-ar')
src = open(os.path.join(kd, 'corpus_data.ruu'), encoding='utf8').read()
corpus = re.findall(r'v\.push\("(.*)"\);', src)
assert len(corpus) == 360, len(corpus)
face = hb.Face(hb.Blob.from_file_path(os.path.join(kd, 'amiri_subset.ttf')))
font = hb.Font(face)
LTR = (41, 42)
IGN = (0x200C, 0x200D, 0x200E, 0x200F)
print('# HarfBuzz', hb.version_string(), 'uharfbuzz', hb.__version__, '| font amiri_subset.ttf | upem', face.upem, '| 64 px reference, default features')
print('# corpus: 360 strings, one font, default features, no real bidi (see tools/gen_arabic_hb_ref.py)')
print('# format: G <idx> <gid...>   |   P <idx> <gid:x:y ...>   (logical order, font units)')
for i, s in enumerate(corpus):
    d = 'ltr' if i in LTR else 'rtl'
    buf = hb.Buffer(); buf.add_str(s); buf.direction = d
    buf.script = 'Latn' if d == 'ltr' else 'Arab'; buf.language = 'en' if d == 'ltr' else 'ar'
    hb.shape(font, buf, {})
    infos, poss = buf.glyph_infos, buf.glyph_positions
    cps = [ord(ch) for ch in s]
    x = 0; vis = []
    for inf, p in zip(infos, poss):
        vis.append((inf.codepoint, x + p.x_offset, -p.y_offset, cps[inf.cluster]))
        x += p.x_advance
    if d == 'rtl':
        vis = [(g, hx - x, y, cp) for g, hx, y, cp in vis][::-1]
    print('G', i, ' '.join(str(g) for g, _, _, _ in vis))
    print('P', i, ' '.join(f'{g}:{hx}:{y}' for g, hx, y, cp in vis if cp not in IGN))
