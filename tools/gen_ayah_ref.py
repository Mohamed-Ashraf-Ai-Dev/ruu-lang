#!/usr/bin/env python3
"""Regenerates tests/arabic_hb/ayah_reference.txt: HarfBuzz's output for the ayah-marker strings
in examples/kit-demo-ar/ayahpos.ruu, from the SAME font the shaper ships
(examples/kit-demo-ar/amiri_subset.ttf).

  pip install uharfbuzz
  python3 tools/gen_ayah_ref.py > tests/arabic_hb/ayah_reference.txt
  python3 tools/gen_ayah_ref.py extapos.ruu > tests/arabic_hb/exta_reference.txt

What this reference is for: U+06DD END OF AYAH followed by digits. Amiri's GSUB lookup 29 is a
ChainContextSubst format 3 whose backtrack is U+06DD and whose input is the digits, and it applies
SingleSubst lookup 25 to each digit, giving zero-advance ayah-number forms. Amiri's GPOS lookup 2
is a ChainContextPos format 2 that then zeroes the digit's advance and sets the x offset that puts
it inside the 1279-unit ring (-493, -786, -1079, ...).

Bidi: the strings are split into runs the way UAX#9 requires in an RTL paragraph (the paragraph
layout_rtl is called with) and each run is shaped in its own direction. This matters for the ayah
number: U+06DD is class AN and the digits after it are AN too, so they form ONE level-2 run that is
shaped ltr - and that is the buffer in which the font's chain context sees U+06DD before the digits.
Shaping the whole line as one rtl buffer instead would put the digits on the wrong side of the ring
(the pen never advances across the zero-advance forms), so it is not what this reference does.

Scope, stated so nobody reads more into it than it holds: the strings in ayahpos.ruu, ONE font,
default features, 64 px, runs per UAX#9, positions as each glyph's LEFT edge in font units measured
from the first glyph's left edge. Glyph ids are in LOGICAL order.
"""
import hashlib, os, re, sys, unicodedata
import uharfbuzz as hb

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
kd = os.path.join(root, 'examples', 'kit-demo-ar')
font_path = os.path.join(kd, 'amiri_subset.ttf')

# Which probe file to read: ayahpos.ruu by default, or the name given on the command line
# (python3 tools/gen_ayah_ref.py extapos.ruu > tests/arabic_hb/exta_reference.txt). The generator is
# the same for both because the format, the font, the bidi split and the position convention are
# the same; only the strings differ.
probe = sys.argv[1] if len(sys.argv) > 1 else 'ayahpos.ruu'
src = open(os.path.join(kd, probe), encoding='utf8').read()
texts = re.findall(r'v\.push\("(.*)"\);', src)
assert texts, probe + ' must declare v.push("...") strings'

face = hb.Face(hb.Blob.from_file_path(font_path))
font = hb.Font(face)

def shape_run(text, direction):
    buf = hb.Buffer()
    buf.add_str(text)
    buf.direction = direction
    buf.script = 'Arab'
    buf.language = 'ar'
    hb.shape(font, buf, {})
    out, pen = [], 0
    for i, p in zip(buf.glyph_infos, buf.glyph_positions):
        out.append([i.codepoint, pen + p.x_offset, -p.y_offset])
        pen += p.x_advance
    return out, pen

def levels(text):
    """Paragraph level 1 (layout_rtl). UAX#9 W2/N1/I1 reduced to what these strings need."""
    cls = [unicodedata.bidirectional(c) for c in text]
    prev = None
    for k, c in enumerate(cls):
        if c in ('L', 'R', 'AL'):
            prev = c
        elif c == 'EN' and prev == 'AL':
            cls[k] = 'AN'
    lv = []
    for k, c in enumerate(cls):
        if c == 'NSM':
            c = cls[k - 1] if k else 'R'
            cls[k] = c
        lv.append({'L': 2, 'R': 1, 'AL': 1, 'EN': 2, 'AN': 2}.get(c, -1))
    return [1 if v < 0 else v for v in lv]

body = []
for idx, s in enumerate(texts):
    lv = levels(s)
    runs, a = [], 0
    for k in range(1, len(s) + 1):
        if k == len(s) or lv[k] != lv[a]:
            runs.append((a, k, lv[a]))
            a = k
    placed = []
    xr = 0
    for a, b, l in runs:
        rtl = (l % 2) == 1
        glyphs, w = shape_run(s[a:b], 'rtl' if rtl else 'ltr')
        slot = xr - w
        if rtl:
            # HarfBuzz returns an rtl run in VISUAL order with positive advances, so each x is a
            # left edge inside the run; the logical order is that list reversed.
            placed += [[g[0], slot + g[1], g[2]] for g in reversed(glyphs)]
        else:
            placed += [[g[0], slot + g[1], g[2]] for g in glyphs]
        xr = slot
    # glyphs are in logical order within each run already; x from the first glyph's left edge
    x0 = placed[0][1] if placed else 0
    body.append('A %d %s' % (idx, ' '.join('%d:%d:%d' % (g, x - x0, y) for g, x, y in placed)))

sha = hashlib.sha256(open(font_path, 'rb').read()).hexdigest()
print('# HarfBuzz', hb.version_string(), 'uharfbuzz', hb.__version__,
      '| font amiri_subset.ttf | upem', face.upem, '| 64 px reference, default features')
print('# format: A <idx> <gid:x:y ...> in logical order, font units, x from the first glyph left edge')
print('# bidi: runs split per UAX#9 in an RTL paragraph, each shaped in its own direction')
print('# font-sha256', sha)
print('\n'.join(body))
