#!/usr/bin/env python3
"""Regenerates tests/arabic_hb/hb_reference_64px.txt: the HarfBuzz reference for the Arabic corpus
(examples/kit-demo-ar/corpus_data.ruu - 361 strings; #361 is the phrase the kit's widget pixel
fixture draws, so that line is compared against HarfBuzz and not only pinned by pixels).

  pip install uharfbuzz
  python3 tools/gen_arabic_hb_ref.py > tests/arabic_hb/hb_reference_64px.txt

Scope, stated so nobody reads more into it than it holds: the corpus, ONE font
(examples/kit-demo-ar/amiri_subset.ttf), default features, script Arab / language ar / direction
rtl for every string except corpus #41 and #42 (Latin, shaped ltr, script Latn).
Bidi: a string with digits is split into runs the way UAX#9 requires in an RTL paragraph (the paragraph
level layout_rtl is called with) and each run is shaped in its own direction. Digits (EN after an Arabic
letter becomes AN by W2; AN and EN both end at level 2) are an LTR run; Arabic letters and the neutrals
between them are RTL (level 1). Shaping the whole string as ONE rtl buffer, as an earlier version of this
file did, mirrors a digit run about its centre: HarfBuzz is not wrong to do so, it was never given the
bidi information, but a reference that does not carry it measures "no bidi" and not Ruu. Do not simplify
this back to a single buffer: corpus #40 ('سنة 2024 ميلادية') is the string that shows the difference.
Positions are HarfBuzz's own font units (x = glyph left edge, y = vertical offset, screen-down
positive); for RTL strings x is measured from the line's right edge (0) and runs negative. Glyphs
are in LOGICAL order (HarfBuzz returns visual order, so RTL lines are reversed).
"G" lines: every glyph id HarfBuzz emits (U+200C comes out as glyph 1, a zero-width space).
"P" lines: gid:x:y, with the default-ignorable glyphs (U+200C/200D/200E/200F) left out, because
our layout path omits them and they have zero advance.
"""
import re, sys, os, unicodedata
import uharfbuzz as hb
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
kd = os.path.join(root, 'examples', 'kit-demo-ar')
src = open(os.path.join(kd, 'corpus_data.ruu'), encoding='utf8').read()
corpus = re.findall(r'v\.push\("(.*)"\);', src)
assert len(corpus) >= 360, len(corpus)
face = hb.Face(hb.Blob.from_file_path(os.path.join(kd, 'amiri_subset.ttf')))
font = hb.Font(face)
LTR = (41, 42)
IGN = (0x200C, 0x200D, 0x200E, 0x200F)
# The header declares the three sha256 values the reference is only valid for: the font it was
# generated from, the corpus text, and its own body. The gate recomputes all three and refuses to
# judge a build when any of them moved. A stale oracle does not fail, it passes the wrong thing,
# and the next person fixes the build to match it, so this is checked, not documented.
import hashlib
font_path = os.path.join(kd, 'amiri_subset.ttf')
font_sha = hashlib.sha256(open(font_path, 'rb').read()).hexdigest()
corpus_sha = hashlib.sha256(open(os.path.join(kd, 'corpus_data.ruu'), 'rb').read()).hexdigest()
body = []
def emit(line):
    body.append(line)
def levels(text):
    """Paragraph level 1 (layout_rtl). UAX#9 W2/N1/I1 reduced to what the corpus needs: classes from unicodedata,
    EN after AL -> AN, digits (EN/AN) level 2, R/AL level 1, NSM follows the previous character, neutrals between
    two R-like characters (R, AL, EN, AN) take level 1, otherwise the paragraph level 1."""
    cls = [unicodedata.bidirectional(ch) for ch in text]
    prev_strong = None
    for k, c in enumerate(cls):
        if c in ('L', 'R', 'AL'): prev_strong = c
        elif c == 'EN' and prev_strong == 'AL': cls[k] = 'AN'
    lv = []
    for k, c in enumerate(cls):
        if c == 'NSM': c = cls[k - 1] if k else 'R'; cls[k] = c
        lv.append({'L': 2, 'R': 1, 'AL': 1, 'EN': 2, 'AN': 2}.get(c, -1))
    return [1 if v < 0 else v for v in lv]   # every neutral here sits between R-like characters or at the edge of an RTL paragraph

def shape_run(text, d):
    buf = hb.Buffer(); buf.add_str(text); buf.direction = d
    buf.script = 'Latn' if d == 'ltr' and not any(ord(c) > 0x600 for c in text) else 'Arab'
    buf.language = 'en' if buf.script == 'Latn' else 'ar'
    hb.shape(font, buf, {})
    cps = [ord(ch) for ch in text]
    x = 0; vis = []
    for inf, p in zip(buf.glyph_infos, buf.glyph_positions):
        vis.append((inf.codepoint, x + p.x_offset, -p.y_offset, cps[inf.cluster]))
        x += p.x_advance
    return vis, x

for i, s in enumerate(corpus):
    if i in LTR:
        vis, x = shape_run(s, 'ltr')
    else:
        lv = levels(s)
        runs = []; a = 0
        for k in range(1, len(s) + 1):
            if k == len(s) or lv[k] != lv[a]: runs.append((a, k, lv[a])); a = k
        vis = []; xr = 0
        for a, b, l in runs:   # logical order; each run takes the next slot to the left of the right edge
            rv, w = shape_run(s[a:b], 'ltr' if l == 2 else 'rtl')
            slot = xr - w
            if l == 2: vis += [(g, hx + slot, y, cp) for g, hx, y, cp in rv]
            else: vis += [(g, hx + slot, y, cp) for g, hx, y, cp in rv][::-1]
            xr = slot
    emit('G %d %s' % (i, ' '.join(str(g) for g, _, _, _ in vis)))
    emit('P %d %s' % (i, ' '.join(f'{g}:{hx}:{y}' for g, hx, y, cp in vis if cp not in IGN)))

print('# HarfBuzz', hb.version_string(), 'uharfbuzz', hb.__version__, '| font amiri_subset.ttf | upem', face.upem, '| 64 px reference, default features')
print('# corpus: %d strings, one font, default features, bidi runs per UAX#9 in an RTL paragraph (see tools/gen_arabic_hb_ref.py)' % len(corpus))
print('# format: G <idx> <gid...>   |   P <idx> <gid:x:y ...>   (logical order, font units)')
print('# font-sha256', font_sha)
print('# corpus-sha256', corpus_sha)
print('# body-sha256', hashlib.sha256(('\n'.join(body) + '\n').encode('utf8')).hexdigest())
print('\n'.join(body))
