#!/usr/bin/env python3
"""Probe a font with HarfBuzz and compute the shaping tables the Ruu kit shaper reads.

  gen_arabic_tables.py probe FONT.ttf ArabicShaping.txt OUT.json
      FONT is the font the tables are computed against. Glyphs are recorded by NAME so the same
      probe of the full Amiri can be mapped onto any subset of it.

Forms come from shaping each letter in a ZWJ context (the method that reproduces the shipped
v51 table exactly). Joining class comes from the Unicode ArabicShaping.txt, not the font.
"""
import sys, json, unicodedata, itertools
import uharfbuzz as hb

ZWJ = '\u200d'

def load(path):
    blob = hb.Blob.from_file_path(path)
    face = hb.Face(blob)
    return face, hb.Font(face)

def shape(font, text, feats=None):
    buf = hb.Buffer(); buf.add_str(text)
    buf.direction = 'rtl'; buf.script = 'Arab'; buf.language = 'ar'
    hb.shape(font, buf, feats or {})
    return buf.glyph_infos, buf.glyph_positions

def parse_shaping(path):
    jt = {}
    for line in open(path, encoding='utf-8'):
        if line.startswith('#') or not line.strip(): continue
        p = [x.strip() for x in line.split(';')]
        jt[int(p[0], 16)] = p[2]
    return jt

def in_blocks(cp):
    return 0x620 <= cp <= 0x6FF or 0x750 <= cp <= 0x77F

def probe(fontpath, shapingpath, out):
    face, font = load(fontpath)
    gname = lambda g: font.glyph_to_string(g)
    cmap = face.get_nominal_glyph_mapping() if hasattr(face, 'get_nominal_glyph_mapping') else None
    has = lambda cp: font.get_nominal_glyph(cp) is not None
    zi, _ = shape(font, ZWJ)
    zwj_gid = zi[0].codepoint if len(zi) == 1 else font.get_nominal_glyph(0x200D)
    jt = parse_shaping(shapingpath)

    def glyphs(text):
        infos, pos = shape(font, text)
        return [(i.codepoint, p) for i, p in zip(infos, pos) if i.codepoint != zwj_gid], infos, pos

    # ---- letters
    letters = []
    for cp in sorted(c for c in jt if in_blocks(c) and has(c)):
        cat = unicodedata.category(chr(cp)) if cp != 0x640 else 'Lm'
        if cat not in ('Lo', 'Lm'): continue
        t = jt[cp]
        cls = {'D': 2, 'C': 2, 'R': 1, 'U': 0}.get(t)
        if cls is None: continue
        c = chr(cp)
        def one(text):
            g, _, _ = glyphs(text)
            if len(g) != 1: return None
            return g[0][0]
        iso, fin, ini, med = one(c), one(ZWJ + c), one(c + ZWJ), one(ZWJ + c + ZWJ)
        if None in (iso, fin, ini, med): continue
        letters.append({'cp': cp, 'cls': cls, 'iso': gname(iso), 'fin': gname(fin), 'ini': gname(ini), 'med': gname(med)})
    lcp = [l['cp'] for l in letters]

    # ---- lam-alef (Presentation Forms-B code points; the shaper resolves them via cmap)
    lamalef = {}
    for alef in (0x622, 0x623, 0x625, 0x627, 0x671, 0x672, 0x673, 0x675):
        if not has(alef): continue
        iso = glyphs('\u0644' + chr(alef))[0]
        fin = glyphs(ZWJ + '\u0644' + chr(alef))[0]
        lamalef[alef] = [[gname(g) for g, _ in iso], [gname(g) for g, _ in fin]]

    # ---- marks: placement of each mark over every base form glyph (x_offset, y_offset)
    marks = [cp for cp in range(0x610, 0x780) if has(cp) and unicodedata.category(chr(cp)) == 'Mn']
    base_mark = {}
    for l in letters:
        c = chr(l['cp'])
        ctxs = {'iso': ('', ''), 'fin': (ZWJ, ''), 'ini': ('', ZWJ), 'med': (ZWJ, ZWJ)}
        for form, (pre, post) in ctxs.items():
            want = l[form]
            for m in marks:
                core_m = 0x64B <= m <= 0x65F or m == 0x670
                if not core_m and not (0x620 <= l['cp'] <= 0x64A): continue   # Quranic signs: classic letters only
                infos, pos = shape(font, pre + c + chr(m) + post)
                gl = [(gname(i.codepoint), p, i.cluster) for i, p in zip(infos, pos) if i.codepoint != zwj_gid]
                names = [g[0] for g in gl]
                if want not in names or len(gl) != 2: continue
                mi = [k for k, g in enumerate(gl) if g[0] != want]
                if len(mi) != 1: continue
                mg, mp, _ = gl[mi[0]]
                base_mark[(want, m)] = (mg, mp.x_offset, mp.y_offset)
    # mark on mark: only for the base alef-less combination "mark1 mark2" after a neutral base
    mark_mark = {}
    base = chr(0x628)
    core = [m for m in marks if 0x64B <= m <= 0x655 or m == 0x670]
    for m1 in core:
        for m2 in core:
            infos, pos = shape(font, base + chr(m1) + chr(m2))
            gl = [(gname(i.codepoint), p) for i, p in zip(infos, pos) if i.codepoint != zwj_gid]
            if len(gl) != 3: continue
            m1g = font.glyph_to_string(font.get_nominal_glyph(m1)) if has(m1) else None
            # the mark glyph may be substituted; find glyph index 1 and 2 in logical order
            # (RTL output is visual: reversed). logical: base, m1, m2 -> visual: m2, m1, base
            _, p2 = gl[0]; _, p1 = gl[1]
            mark_mark[(m1, m2)] = (p1.x_offset - p2.x_offset, p1.y_offset - p2.y_offset)

    # ---- kerning: gid-pair adjustments in joining context, dropped when context dependent
    kern = {}
    conflict = set()
    for a, b in itertools.product(lcp, lcp):
        ca, cb = chr(a), chr(b)
        for pre, post in (('', ''), (ZWJ, ''), ('', ZWJ), (ZWJ, ZWJ)):
            txt = pre + ca + cb + post
            on, pon = shape(font, txt)
            off, poff = shape(font, txt, {'kern': False})
            g_on = [(gname(i.codepoint), p) for i, p in zip(on, pon) if i.codepoint != zwj_gid]
            g_off = [(gname(i.codepoint), p) for i, p in zip(off, poff) if i.codepoint != zwj_gid]
            if len(g_on) != 2 or [g for g, _ in g_on] != [g for g, _ in g_off]: continue
            # visual order is reversed for rtl: logical first letter is the LAST glyph
            first, second = g_on[1], g_on[0]
            first0 = g_off[1]
            adj = first[1].x_advance - first0[1].x_advance
            if adj == 0: continue
            key = (first[0], second[0])
            if key in kern and kern[key] != adj: conflict.add(key)
            kern.setdefault(key, adj)
    for k in conflict: kern.pop(k, None)

    # ---- Latin ligatures
    liga = {}
    ascii_l = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
    def ltr(text):
        buf = hb.Buffer(); buf.add_str(text); buf.direction = 'ltr'; buf.script = 'Latn'; buf.language = 'en'
        hb.shape(font, buf, {}); return [gname(i.codepoint) for i in buf.glyph_infos]
    for a, b in itertools.product(ascii_l, ascii_l):
        g = ltr(a + b)
        if len(g) == 1: liga[a + b] = g[0]
    for a, b, c in itertools.product('fF', ascii_l, ascii_l):
        g = ltr(a + b + c)
        if len(g) == 1: liga[a + b + c] = g[0]

    latin_kern = {}
    printable = [chr(c) for c in range(0x21, 0x7F)]
    def ltr2(text, feats):
        buf = hb.Buffer(); buf.add_str(text); buf.direction = 'ltr'; buf.script = 'Latn'; buf.language = 'en'
        hb.shape(font, buf, feats); return [(gname(i.codepoint), p) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]
    for a, b in itertools.product(printable, printable):
        on = ltr2(a + b, {}); off = ltr2(a + b, {'kern': False})
        if len(on) != 2 or [g for g, _ in on] != [g for g, _ in off]: continue
        adj = on[0][1].x_advance - off[0][1].x_advance
        if adj: latin_kern[(on[0][0], on[1][0])] = adj
    for k, v in latin_kern.items(): kern.setdefault(k, v)
    json.dump({'font': fontpath, 'letters': letters, 'lamalef': lamalef,
               'base_mark': [[k[0], k[1], v[0], v[1], v[2]] for k, v in base_mark.items()],
               'mark_mark': [[k[0], k[1], v[0], v[1]] for k, v in mark_mark.items()],
               'kern': [[k[0], k[1], v] for k, v in kern.items()],
               'liga': liga, 'marks': marks}, open(out, 'w'))
    print('latin_kern', len(latin_kern), 'letters', len(letters), 'lamalef', len(lamalef), 'base_mark', len(base_mark), 'mark_mark', len(mark_mark),
          'kern', len(kern), 'liga', len(liga), 'conflicts', len(conflict))

if __name__ == '__main__':
    if sys.argv[1] == 'probe': probe(*sys.argv[2:5])


# ---------------------------------------------------------------------------------------------
# build: subset the full font (two-phase layout closure, composites and GSUB/GPOS/GDEF kept),
# emit the Ruu modules keyed to the subset's glyph ids. Phase 1 closes the charset over the
# layout features (rlig contextual forms are in no cmap), phase 2 adds every glyph the probe
# referenced with no further closure. Composites stay composites: ttf.ruu resolves them.
#
#   build FULL.ttf ArabicShaping.txt OUTDIR [--font-full]
# Default coverage is the kit charset: Arabic letters 0620-064A and 0679-06D3, tashkeel
# (064B-065F, 0670, 0610-061A), digits (0660-0669, 06F0-06F9), tatweel, Latin basic, the
# direction controls and punctuation below, and the presentation forms. --font-full closes over
# the whole Arabic block 0600-06FF plus the Supplement instead: for apps that need Quranic text
# and the rare marks, at a larger font (the CHANGELOG notes the size difference).

import struct, base64, os, io, re

FEATS = ['ccmp', 'locl', 'isol', 'fina', 'medi', 'init', 'rlig', 'liga', 'rtlm', 'mark',
         'kern', 'curs', 'mkmk']

# TOOLCHAIN AND SOURCE, PINNED. A regenerated font is auditable only if it reproduces byte for byte,
# so both halves of the build are checked before anything is written.
#   fontTools 4.65.0  - the version CI installs (.github/workflows/ci.yml: pip install 'fonttools==4.65.0')
#   source Amiri 1.002 Regular, sha256 ab391c4147d054c48976e98322ad0eefe1427aa0e0502a12a4c75d80a70cfcd7
# From these two, the shipped ranges reproduce the committed amiri_subset.ttf exactly:
#   319,412 B, sha256 7ed3a0683f7a922084caad7cd67e4fe5c0c9021422e06bccf591c4daa4eefa01
# The same ranges built from Amiri 1.001 give 319,616 B - same 4324 glyphs, same 1287-entry cmap,
# and the whole +204 B sits in GPOS, which is the source font's own GPOS. The toolchain is not the
# variable; the source font is. Check the source before blaming fontTools.
FONTTOOLS_PIN = '4.65.0'
# Every source face this generator is allowed to build from, by version and sha256. A weight axis
# needs a second real face, and the rule that made the shipped font auditable has to hold for it
# too: the same code and the same source must reproduce the same bytes. Adding a face here is
# adding a pin, never relaxing one.
SOURCES = {
    'regular': ('1.002', 'ab391c4147d054c48976e98322ad0eefe1427aa0e0502a12a4c75d80a70cfcd7'),
    'bold': ('1.002', 'cfccb794268e7d573d857e6d6a67f89cf8a053e8ffd85dfa0c8ec1bb36fc4827'),
}

# What the shipped font must carry beyond Arabic: ASCII, the Latin-1 Supplement and General
# Punctuation. The build checks these against the source face's own cmap instead of trusting the
# ranges in default_unicodes, because a subsetter drops a code point the source lacks without a
# word - which is how the app's own footer line shipped with two .notdef boxes in it.
REQUIRED_RANGES = ((0x0020, 0x007E), (0x00A0, 0x00FF), (0x2000, 0x206F))

# General Punctuation is the one required block Amiri 1.002 does not complete: these 43 printable
# code points have no glyph in the source at all (checked against every cmap subtable it has, not
# one of them), so no subset of this face can carry them, and inventing them is a second source
# font rather than a wider subset. Named, not counted: a source face that gains one of these, or
# loses one, fails the build until this list is re-audited. The block's other 41 printable code
# points - the quotes, the dashes, the primes, the per-mille sign, the ellipsis, the bullets - are
# in the face and ship.
GP_UNAVAILABLE = {
    0x2016, 0x2017, 0x2023, 0x2025, 0x2027, 0x2031, 0x2034, 0x2035, 0x2036, 0x2037,
    0x203B, 0x203C, 0x203D, 0x203F, 0x2040, 0x2041, 0x2043, 0x2045, 0x2046, 0x2047,
    0x2048, 0x2049, 0x204A, 0x204B, 0x204C, 0x204D, 0x204E, 0x2050, 0x2051, 0x2052,
    0x2053, 0x2054, 0x2055, 0x2056, 0x2057, 0x2058, 0x2059, 0x205A, 0x205B, 0x205C,
    0x205D, 0x205E, 0x205F,
}

def printable(cp):
    """A code point that has a glyph of its own: not a format, control, surrogate, private-use or
    unassigned code point, and neither of the two line/paragraph separators."""
    return unicodedata.category(chr(cp)) not in ('Cf', 'Cc', 'Cs', 'Co', 'Cn', 'Zl', 'Zp')

def required_codepoints():
    return {cp for a, b in REQUIRED_RANGES for cp in range(a, b + 1) if printable(cp)}

def default_unicodes():
    u = set(range(0x0020, 0x007F))          # Latin basic
    u |= set(range(0x0620, 0x064B)); u |= set(range(0x0679, 0x06D4))   # Arabic letters
    u |= set(range(0x064B, 0x0660)); u.add(0x0670); u |= set(range(0x0610, 0x061B))  # tashkeel
    u |= set(range(0x0660, 0x066A)); u |= set(range(0x06F0, 0x06FA))   # digits
    u.add(0x0640)                           # tatweel
    # The four codepoints that turn a real Arabic paragraph into boxes (U+066A percent, U+066B
    # decimal, U+066C thousands, U+06D4 full stop). See tests/kitfont_notdef.test.js.
    u |= {0x066A, 0x066B, 0x066C, 0x06D4}
    # The two blocks a paragraph uses that the font did not carry: Latin-1 Supplement and General
    # Punctuation. U+00D7 (multiplication sign) and U+00B7 (middle dot) are in the app's own footer
    # line, between the screen size and between the clock fields, and both drew as .notdef boxes.
    # Everything here the source face has is kept; the General Punctuation code points it lacks are
    # named in GP_UNAVAILABLE and the build refuses rather than dropping them quietly.
    u |= set(range(0x00A0, 0x0100))         # Latin-1 Supplement
    u |= set(range(0x2000, 0x2070))         # General Punctuation
    u |= {0x060C, 0x061B, 0x061F,
          0x200C, 0x200D, 0x200E, 0x200F}
    u |= set(range(0xFB50, 0xFE00))         # Presentation Forms-A
    u |= set(range(0xFE70, 0xFF00))         # Presentation Forms-B
    return sorted(u)

def full_unicodes():
    u = set(default_unicodes())
    u |= set(range(0x0600, 0x0700))         # whole Arabic block
    u |= set(range(0x0750, 0x0780))         # Arabic Supplement
    u |= set(range(0x08A0, 0x0900))         # Arabic Extended-A (Amiri 1.002 has 38 of these)
    u |= set(range(0x1EE00, 0x1F000))       # Arabic Mathematical Alphabetic Symbols
    return sorted(u)

def subset_font(full, names, unicodes, dst):
    from fontTools import subset
    from fontTools.ttLib import TTFont
    def opts(closure):
        o = subset.Options()
        o.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]   # keep the OFL license notice records
        o.name_languages = ['*']
        o.hinting = False
        o.desubroutinize = True
        o.layout_features = FEATS
        o.glyph_names = True
        o.notdef_outline = True
        o.layout_closure = closure
        return o
    def fresh():
        font = TTFont(full)
        font.setGlyphOrder(['g%d' % i for i in range(len(font.getGlyphOrder()))])
        font['post'].formatType = 2.0
        font['post'].extraNames = []
        font['post'].mapping = {}
        return font
    f1 = fresh()
    s1 = subset.Subsetter(opts(True))
    s1.populate(unicodes=unicodes)
    s1.subset(f1)
    keep = set(f1.getGlyphOrder()) | set(names)
    f2 = fresh()
    s2 = subset.Subsetter(opts(False))
    s2.populate(unicodes=unicodes, glyphs=sorted(keep))
    s2.subset(f2)
    f2.save(dst)
    t = TTFont(dst)
    return t, t.getGlyphOrder()

def b64_chunks(data, width=7000):
    b = base64.b64encode(data).decode()
    return [b[i:i + width] for i in range(0, len(b), width)]

HDR = '// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.\n'

def emit_coverage(path, required, unavailable):
    """Write the required-coverage module: the code points the font must carry and the ones the
    source face has no glyph for. tests/font_coverage.test.js lays every one of them out and fails
    on a .notdef, naming the code point, so a font that loses a glyph cannot pass by arithmetic."""
    def fn(name, cps, doc):
        return ('// %s\npub fn %s() -> Vec<int64> {\n  var v: Vec<int64> = Vec::new();\n' % (doc, name)
                + ''.join('  v.push(%d);\n' % cp for cp in sorted(cps))
                + '  return v;\n}\n')
    body = (HDR
            + fn('required', required,
                 'Every printable code point of ASCII, Latin-1 Supplement and General Punctuation.')
            + '\n' + fn('unavailable', unavailable,
                        'The required code points Amiri 1.002 has no glyph for; see GP_UNAVAILABLE in\n'
                        '// tools/gen_arabic_tables.py for why they are named here.'))
    open(path, 'w', encoding='utf-8').write(body)
    return len(body)

def emit_table_module(path, doc, fn_chunks_name, recs_fmt, recs, body):
    """recs: list of tuples packed with recs_fmt (big endian). Emits a base64 table module."""
    data = b''.join(struct.pack('>' + recs_fmt, *r) for r in recs)
    ch = b64_chunks(data)
    lines = [HDR, doc, 'fn chunks() -> Vec<string> {\n  var v: Vec<string> = Vec::new();\n']
    for c in ch: lines.append('  v.push("%s");\n' % c)
    lines.append('  return v;\n}\n\n')
    lines.append(body)
    open(path, 'w').write(''.join(lines))
    return len(data)

LOAD = '''fn load() -> bytes {
  var s = "";
  let c = chunks();
  var i: uint64 = 0;
  while i < c.len() { s = s + c[i]; i += 1; }
  match binary::base64_decode(s) {
    Ok(d) => { return d; }
    Err(e) => { return binary::zero(0); }
  }
}

var T: bytes = load();
fn gb(i: int64) -> int64 {
  match binary::get(T, i as uint64) {
    Ok(x) => { return x as int64; }
    Err(e) => { return 0; }
  }
}
fn n_recs() -> int64 { return (binary::len(T) as int64) / RECSZ; }
fn u16(i: int64) -> int64 { return gb(i) * 256 + gb(i + 1); }
fn i16(i: int64) -> int64 { let v = u16(i); if v >= 32768 { return v - 65536; } return v; }
'''

def build(full, shapingpath, outdir, unicodes):
    import tempfile
    import hashlib as _hashlib
    import fontTools as _ft
    # Refuse before writing anything: a regeneration that dies halfway with a font already on disk
    # leaves a file nobody can account for. Both preconditions are cheap and both have bitten.
    assert _ft.version == FONTTOOLS_PIN, 'fontTools %s, pinned %s - a different subsetter is a different font' % (_ft.version, FONTTOOLS_PIN)
    _src = open(full, 'rb').read()
    _sha = _hashlib.sha256(_src).hexdigest()
    _face = next((k for k, (v, h) in SOURCES.items() if h == _sha), None)
    assert _face is not None, (
        'source font is not a pinned Amiri face (%s); allowed: %s. Rebuild against a pinned source, '
        'or add the new face to SOURCES with its sha256 and the bytes it reproduces.'
        % (_sha[:16], ', '.join('%s %s' % (k, v) for k, (v, h) in SOURCES.items())))
    # Required coverage, decided against the source face before anything is written: the ranges say
    # what the font should carry, this says whether the source can carry it. Both directions are
    # checked - a gap that closes and a gap that widens - so the list above is re-audited rather
    # than quietly outgrown.
    from fontTools.ttLib import TTFont as _SrcFont
    _src_cmap = set(_SrcFont(full).getBestCmap())
    _req = required_codepoints()
    _absent = sorted(_req - _src_cmap)
    assert _absent == sorted(GP_UNAVAILABLE), (
        'required coverage moved: the source face is missing %s but GP_UNAVAILABLE names %s'
        % (' '.join('U+%04X' % c for c in _absent) or 'nothing',
           ' '.join('U+%04X' % c for c in sorted(GP_UNAVAILABLE))))
    unicodes = sorted(set(unicodes) & _src_cmap)
    def pushed_strings(path):
        try:
            src = open(path, encoding='utf-8').read()
        except OSError:
            return []
        return [s.replace('\\"', '"').replace('\\\\', '\\')
                for s in re.findall(r'\.push\("((?:[^"\\\\]|\\\\.)*)"\)', src)]
    corpus_texts = pushed_strings(os.path.join(outdir, 'inktest.ruu')) + pushed_strings(os.path.join(outdir, 'corpus_data.ruu'))
    assert len(corpus_texts) >= 300, (
        'refusing to build: %s holds %d corpus strings, need 300+ from inktest.ruu and corpus_data.ruu. '
        'Build against the tree\'s own examples/kit-demo-ar - the corpus harvest is part of the probe.'
        % (outdir, len(corpus_texts)))
    os.makedirs(outdir, exist_ok=True)
    tmp = os.path.join(outdir, '.probe.json')
    probe(full, shapingpath, tmp)
    P = json.load(open(tmp)); os.remove(tmp)
    names = set()
    for l in P['letters']: names |= {l['iso'], l['fin'], l['ini'], l['med']}
    for k, (a, b) in P['lamalef'].items(): names |= set(a) | set(b)
    for r in P['base_mark']: names |= {r[0], r[2]}
    for a, b, v in P['kern']: names |= {a, b}
    names |= set(P['liga'].values())
    from fontTools.ttLib import TTFont as _TT
    def ftname(n):
        m = re.fullmatch(r'gid(\d+)', n)
        return 'g' + m.group(1) if m else n
    rename = {n: ftname(n) for n in names}
    f, retained = subset_font(full, set(rename.values()), unicodes, os.path.join(outdir, 'amiri_subset.ttf'))
    order = f.getGlyphOrder(); gid0 = {n: i for i, n in enumerate(retained)}
    class _G(dict):
        def __getitem__(self, k): return gid0[rename.get(k) or ftname(k)]
    gid = _G()
    cm = f.getBestCmap()
    missing = [n for n in names if rename[n] not in gid0]
    assert not missing, missing[:5]
    # The other direction of the same check: the source had these, so the subset must still have
    # them. A code point that survives the source and dies in the subsetter is the silent loss.
    _lost = sorted(cp for cp in (_req - GP_UNAVAILABLE) if cp not in cm)
    assert not _lost, 'the subset lost required code points: %s' % ' '.join('U+%04X' % c for c in _lost)
    ttf_bytes = open(os.path.join(outdir, 'amiri_subset.ttf'), 'rb').read()
    # font_data.ruu
    ch = b64_chunks(ttf_bytes, 7000)
    open(os.path.join(outdir, 'font_data.ruu'), 'w').write(
        'pub fn font_b64() -> Vec<string> {\n  var v: Vec<string> = Vec::new();\n' + ''.join('  v.push("%s");\n' % c for c in ch) + '  return v;\n}\n')
    sizes = {}
    # font_coverage.ruu: the required code points and the ones the source face cannot carry, so the
    # coverage test fails by name rather than by count.
    sizes['coverage'] = emit_coverage(os.path.join(outdir, 'font_coverage.ruu'), _req, GP_UNAVAILABLE)
    # arabic_data: cp, class, iso, fin, ini, med (u16 x6), sorted by cp
    rows = sorted((l['cp'], l['cls'], gid[l['iso']], gid[l['fin']], gid[l['ini']], gid[l['med']]) for l in P['letters'])
    # lam-alef presentation cps, keyed by alef cp: (alef, iso_cp, fin_cp) resolved through cmap by glyph name
    inv = {}
    for cp, n in cm.items(): inv.setdefault(n, cp)
    inv = {k: v for k, v in inv.items()}
    for hbn, ftn in rename.items(): inv.setdefault(hbn, inv.get(ftn))
    # Amiri has no single-glyph lam-alef ligature in GSUB (rlig gives a two-glyph pair), so the shaper maps
    # lam + alef-variant to the Presentation Forms-B ligature code points, which have their own glyphs.
    la = [(alef, iso, fin) for alef, iso, fin in ((0x622, 0xFEF5, 0xFEF6), (0x623, 0xFEF7, 0xFEF8), (0x625, 0xFEF9, 0xFEFA), (0x627, 0xFEFB, 0xFEFC))
          if iso in cm and fin in cm]
    doc = ('// arabic_data: Arabic joining table keyed by CODEPOINT for the embedded Amiri subset, generated by\n'
           '// tools/gen_arabic_tables.py from the full Amiri (SIL OFL 1.1) with HarfBuzz. Six big-endian uint16 per letter,\n'
           '// sorted by codepoint: cp, joining class (0 non-joining, 1 right-joining, 2 dual-joining, from Unicode\n'
           '// ArabicShaping.txt), then the glyph ids of the isolated, final, initial and medial forms. Lam-alef is the\n'
           '// Presentation Forms-B pair for each alef variant (resolved through cmap).\n')
    body = LOAD.replace('RECSZ', '12') + '''
// Look up a base codepoint: [class, gid_isol, gid_final, gid_init, gid_medi], or empty when it is not a shaped letter.
pub fn forms(cp: int64) -> Vec<int64> {
  var lo: int64 = 0;
  var hi: int64 = n_recs() - 1;
  while lo <= hi {
    let mid = (lo + hi) / 2;
    let k = u16(mid * 12);
    if k == cp {
      let o = mid * 12;
      return Vec::from([u16(o + 2), u16(o + 4), u16(o + 6), u16(o + 8), u16(o + 10)]);
    }
    if k < cp { lo = mid + 1; } else { hi = mid - 1; }
  }
  return Vec::new();
}

// Lam-alef mandatory ligature: for an alef-variant codepoint, [isolated, final] presentation codepoints, or empty.
pub fn lam_alef(alef: int64) -> Vec<int64> {
''' + ''.join('  if alef == %d { return Vec::from([%d, %d]); }\n' % t for t in la) + '''  return Vec::new();
}
'''.replace('var N: int64 = 0;\n', '')
    body = body.replace('var N: int64 = 0;\n', '')
    sizes['arabic'] = emit_table_module(os.path.join(outdir, 'arabic_data.ruu'), doc, 'chunks', 'HHHHHH', rows, body)
    # mark_data: anchors read straight from the subset font's own GPOS MarkBasePos and MarkMarkPos,
    # keyed by the glyph ids that are actually drawn (post-GSUB forms - no codepoint round-trip, so a
    # contextual form can never miss its anchor). dx, dy move the mark's pen from the anchor glyph's
    # pen: dx = base_anchor.x - mark_anchor.x, dy = mark_anchor.y - base_anchor.y (the renderer adds
    # dy to the baseline; screen y grows down). mark_mark: m1 is the mark already placed, m2 stacks on it.
    bm_d = {}
    mm_d = {}
    for lk in f['GPOS'].table.LookupList.Lookup:
        for st in lk.SubTable:
            if lk.LookupType == 4:      # MarkBasePos
                for mrec, mglyph in zip(st.MarkArray.MarkRecord, st.MarkCoverage.glyphs):
                    ma = mrec.MarkAnchor
                    if ma is None: continue
                    mg = gid0[mglyph]
                    for brec, bglyph in zip(st.BaseArray.BaseRecord, st.BaseCoverage.glyphs):
                        ba = brec.BaseAnchor[mrec.Class]
                        if ba is None: continue
                        bm_d[(gid0[bglyph], mg)] = (ba.XCoordinate - ma.XCoordinate, ma.YCoordinate - ba.YCoordinate)
            # MarkMarkPos (type 6) is NOT read directly: the font keys those pairs in its own
            # attachment direction, which does not always match logical placement order (Amiri
            # stacks shadda around the raised fatha, not the other way round). The mm table is
            # measured from HarfBuzz below, in the order the renderer places marks.
    sface, sfont = load(os.path.join(outdir, 'amiri_subset.ttf'))
    szwj = sfont.get_nominal_glyph(0x200D)
    sgdef = f['GDEF'].table.GlyphClassDef.classDefs if 'GDEF' in f and f['GDEF'].table.GlyphClassDef else {}
    smark_gids = {gid0[n] for n, c in sgdef.items() if c == 3 and n in gid0}
    shmtx = f['hmtx'].metrics
    scm = f.getBestCmap()
    # Every gid the shaper can draw, harvested from each shaping of the SUBSET font below:
    # the trim keeps exactly the (base, mark) pairs over these glyphs. Contextual rlig
    # forms appear only in real text (a mark stack changes glyph selection), so the real
    # corpus runs below are part of the harvest, not an extra.
    seen_base = set()
    seen_mark = set()
    def sshape(*a, **k):
        infos, poss = shape(*a, **k)
        for i in infos:
            g = i.codepoint
            if g == szwj: continue
            if g in smark_gids: seen_mark.add(g)
            else: seen_base.add(g)
        return infos, poss
    core_marks = [m for m in list(range(0x64B, 0x660)) + [0x670] if scm.get(m)]
    # Every codepoint shape.ruu's is_mark() treats as a mark (the shaper's own classification):
    # the trim keeps exactly the pairs these can produce, so the probe corpus must cover them all.
    all_mark_cps = [m for m in (list(range(0x610, 0x61B)) + list(range(0x64B, 0x660)) + [0x670]
                    + list(range(0x6D6, 0x6DD)) + list(range(0x6DF, 0x6E5)) + [0x6E7, 0x6E8]
                    + list(range(0x6EA, 0x6EE))) if scm.get(m)]
    gaps = []
    checked = [0]
    gid_of = {n: i for i, n in enumerate(order)}
    CUR = ['']
    def sshape_ctx(font, st):
        CUR[0] = st
        return sshape(font, st)
    bm_used = set()   # (base gid, mark gid) pairs actually queried by the shaper's rule, = the trim set
    def check_pairs(gids, poss):
        # Accumulate origins in HB's visual output order (that is the coordinate space the
        # positions live in): origin = pen + offset, pen += advance. For a mark glyph, the
        # anchor partner is the NEXT glyph in visual order (the previous one logically):
        # a mark for mark-mark stacking, a non-mark for base attachment.
        pen = 0
        orgs = []
        for g, p in zip(gids, poss):
            if g == szwj: continue
            orgs.append((g, pen + p.x_offset, p.y_offset))
            pen += shmtx[order[g]][0]
        for i, (g, ox, oy) in enumerate(orgs):
            if g not in smark_gids or i + 1 >= len(orgs): continue
            checked[0] += 1
            ng, nx, ny = orgs[i + 1]
            want = (ox - nx, -(oy - ny))
            # HarfBuzz replaces a default-ignorable (U+061C ARABIC LETTER MARK, the joiners, the
            # bidi marks) with the SPACE glyph and attaches the mark to the base beyond it. Read
            # literally, that looks like a mark attached to a blank glyph the font never anchored.
            # Only where an attachment actually happened (want is not zero) and the partner is that
            # blank glyph, look one step further back; a mark after a real space has a zero offset
            # and never reaches this.
            space_gid = gid_of.get(scm.get(0x20))
            if want != (0, 0) and space_gid is not None and ng == space_gid:
                pj = i + 2
                while pj < len(orgs) and orgs[pj][0] == space_gid:
                    pj += 1
                if pj < len(orgs):
                    # the blank glyphs HarfBuzz substituted keep their hmtx advance in our pen
                    # accounting and HarfBuzz drops it, so the base beyond them sits that much
                    # further left; add it back or every one of these reads as a mismatch
                    skip_adv = 0
                    for sj in range(i + 1, pj):
                        skip_adv += shmtx[order[orgs[sj][0]]][0]
                    ng, nx, ny = orgs[pj]
                    nx -= skip_adv
                    want = (ox - nx, -(oy - ny))
            if ng in smark_gids:
                ent = mm_d.get((ng, g))
            else:
                bm_used.add((ng, g))
                ent = bm_d.get((ng, g))
            if ent is None:
                # A mark whose visual partner is another mark and that has no mkmk entry is
                # placed by the runtime at its base anchor, or at the base origin when the font
                # has none (spacing honorifics U+0610-061A): HarfBuzz leaves those at zero from
                # the base, so their offset relative to a partner mark is not an anchor.
                if want != (0, 0) and ng not in smark_gids:
                    gaps.append(('missing', ng, g, want, CUR[0]))
            elif ent != want:
                gaps.append(('mismatch', ng, g, ent, want, CUR[0]))
    for l in P['letters']:
        c = chr(l['cp'])
        for pre, post in (('', ''), (ZWJ, ''), ('', ZWJ), (ZWJ, ZWJ)):
            for m in all_mark_cps:
                infos, poss = sshape_ctx(sfont, pre + c + chr(m) + post)
                check_pairs([i.codepoint for i in infos], poss)
    # Non-letter glyphs that can sit in an Arabic run before a mark: Arabic punctuation
    # (neutral, joins the run) probed against HarfBuzz, and presentation-form codepoints
    # typed directly. HarfBuzz decomposes presentation forms to their base letters, so it
    # cannot validate anchors on the presentation glyph itself; the shaper draws that glyph
    # straight from cmap, so its anchored pairs are reachable by construction and kept
    # without a HarfBuzz comparison.
    for cp in list(range(0x600, 0x610)) + list(range(0x61B, 0x620)):
        if not scm.get(cp): continue
        # U+061C ARABIC LETTER MARK is a directional format control (Cf), not a base a mark can
        # sit on: HarfBuzz substitutes the space glyph for it and reports a placement there that
        # no GPOS anchor describes. The shaper hides default ignorables instead of drawing them,
        # so that pair never reaches a renderer. Only reachable once the charset covers 061C
        # (--font-full); the default kit charset stops at 061A.
        if unicodedata.category(chr(cp)) == 'Cf': continue
        c = chr(cp)
        for pre, post in (('', ''), ('\u0628', '\u0628')):
            for m in all_mark_cps:
                infos, poss = sshape_ctx(sfont, pre + c + chr(m) + post)
                check_pairs([i.codepoint for i in infos], poss)
    mark_gids_all = {g for (b, g) in [(k[0], k[1]) for k in bm_d]} & smark_gids
    for cp in range(0xFE80, 0xFEFD):
        g0 = scm.get(cp)
        if not g0: continue
        seen_base.add(g0)
        for mg in mark_gids_all:
            if (g0, mg) in bm_d: bm_used.add((g0, mg))

    # mark_mark, measured from HarfBuzz: shape base + mark1 + mark2 over a spread of bases
    # and joining contexts; the stacking offset is org(mark2) - org(mark1) in logical order,
    # keyed by the glyph ids actually drawn (the renderer's lookup order). A pair with no
    # real mkmk attachment (mark2 lands on the base instead, identical to base+mark2 alone)
    # is left out: the renderer's base_mark path reproduces HarfBuzz there.
    def orgs_of(gids, poss):
        pen = 0; orgs = []
        for g, p in zip(gids, poss):
            if g == szwj: continue
            orgs.append((g, pen + p.x_offset, p.y_offset))
            pen += shmtx[order[g]][0]
        return orgs
    mm_seen = {}
    probe_bases = [0x628, 0x644, 0x639, 0x645, 0x627, 0x646, 0x62A, 0x633, 0x62D, 0x631]
    stack_marks = [cp for cp in range(0x610, 0x780) if scm.get(cp) and unicodedata.category(chr(cp)) == 'Mn']
    mm_seen_check = []
    for bc in probe_bases:
        b = chr(bc)
        for pre, post in (('', ''), (ZWJ, ZWJ)):
            for m1 in stack_marks:
                for m2 in stack_marks:
                    if m1 == m2: continue
                    infos, poss = sshape_ctx(sfont, pre + b + chr(m1) + chr(m2) + post)
                    orgs = orgs_of([i.codepoint for i in infos], poss)
                    mk = [o for o in orgs if o[0] in smark_gids]
                    if len(mk) != 2: continue   # mark ligature or dropped mark: nothing to stack
                    # HB emits visual order: for RTL the last mark in the list is the first
                    # one logically. g1 = mark placed first, g2 = mark stacked on it.
                    (g2, x2, y2), (g1, x1, y1) = mk[0], mk[-1]
                    infos2, poss2 = sshape(sfont, pre + b + chr(m2) + post)
                    o2 = orgs_of([i.codepoint for i in infos2], poss2)
                    m2solo = [o for o in o2 if o[0] in smark_gids]
                    base2 = [o for o in o2 if o[0] not in smark_gids]
                    b0 = [o for o in orgs if o[0] not in smark_gids]
                    if not m2solo or not base2 or not b0: continue
                    # no real stacking if mark2 sits where base+mark2 alone puts it
                    if m2solo[0][0] == g2 and (x2 - b0[-1][1], y2 - b0[-1][2]) == (m2solo[0][1] - base2[-1][1], m2solo[0][2] - base2[-1][2]):
                        continue
                    ent = (x2 - x1, -(y2 - y1))
                    mm_seen.setdefault((g1, g2), set()).add(ent)
    # A true mkmk attachment is a GPOS anchor pair: constant for a glyph pair. If the same
    # (mark1, mark2) gid pair measures different offsets on different bases, there is no real
    # attachment (one mark landed by base anchor or at the pen) - drop the pair and let the
    # runtime's HarfBuzz-parity fallback handle it.
    mm_dropped = 0
    for k, vals in mm_seen.items():
        if len(vals) == 1:
            mm_d[k] = next(iter(vals))
        else:
            mm_dropped += 1
    for alef, iso, fin in la:
        for m in all_mark_cps:
            for pre in ('', ZWJ):
                infos, poss = sshape_ctx(sfont, pre + chr(0x644) + chr(alef) + chr(m))
                check_pairs([i.codepoint for i in infos], poss)
    # The real corpus the shaper is tested on: the nine golden strings of inktest.ruu and
    # the parity corpus of corpus_data.ruu, read from the tree so the set stays in sync.
    # Every run is harvested and asserted like the probes.
    for t in corpus_texts:
        infos, poss = sshape_ctx(sfont, t)
        check_pairs([i.codepoint for i in infos], poss)
    # the shadda + raised-fatha stack that shipped broken must come out anchored
    # By codepoint, not by glyph id: the ids move when the subset's coverage changes, and a
    # check that hardcodes them either fails on a bigger font or, worse, checks another pair.
    _shadda = sfont.get_nominal_glyph(0x0651)
    _fatha = sfont.get_nominal_glyph(0x064E)
    # The shadda+fatha stack that shipped broken must still be measured. It is asserted by its
    # anchor, not by glyph ids: ids move whenever the subset's coverage changes, and a check that
    # hardcodes them either fails on a bigger font or silently names another pair. The value is
    # HarfBuzz's, and the gaps assertion below proves every measured pair against HarfBuzz, so
    # "measured at all" is the part that needs a guard here.
    assert (200, -51) in mm_d.values(), (
        'the shadda+fatha stack anchor (200,-51) is not among the %d measured mark-mark pairs'
        % len(mm_d))
    assert not gaps, 'mark anchor gaps vs HarfBuzz: %d, first: %s' % (len(gaps), gaps[:6])
    # the shadda + raised-fatha stack that shipped broken must come out anchored. The pair is
    # keyed by the subset's own glyph ids, and those move whenever the charset does (the ids 79
    # and 1166 here were the default kit charset's), so resolve them by the names they keep from
    # the full Amiri: g97 is U+0651 shadda, g1439 the fatha form Amiri stacks over it.
    shadda_g, fatha_g = gid0['g97'], gid0['g1439']
    assert mm_d.get((shadda_g, fatha_g)) == (200, -51), \
        'shadda+fatha stack anchor wrong: %s (gids %d,%d)' % (mm_d.get((shadda_g, fatha_g)), shadda_g, fatha_g)
    assert not gaps, 'mark anchor gaps vs HarfBuzz: %s' % (gaps[:6],)
    # Trim to the pairs the shaper can emit: a drawn base glyph followed by a drawn mark
    # glyph. The drawable gid sets were harvested from every shaping above: all letter
    # forms in every joining context, letter+mark stacks, lam-alef, punctuation,
    # presentation forms, the mark-stack probes and the full real corpus (golden strings
    # + parity corpus). The gaps assertion ran over the same corpus BEFORE the trim, so
    # every kept pair is proven against HarfBuzz; a pair outside the drawable sets can
    # never be queried.
    bm_full = dict(bm_d)
    bm_d = {k: v for k, v in bm_d.items() if k[0] in seen_base and k[1] in seen_mark}
    dropped_used = [k for k in bm_used if k in bm_full and k not in bm_d]
    assert not dropped_used, 'trim dropped a queried pair: %s' % (dropped_used[:5],)
    print('mark anchors: %d base-mark (trimmed from %d over %d drawable bases x %d marks) + %d mark-mark measured from HarfBuzz stacks, %d HarfBuzz pairs checked, all match'
          % (len(bm_d), bm_full and len(bm_full) or 0, len(seen_base), len(seen_mark), len(mm_d), checked[0]))
    bm_rows = sorted((a, b, c & 0xFFFF, d & 0xFFFF) for (a, b), (c, d) in bm_d.items())
    mm_rows = sorted((a, b, c & 0xFFFF, d & 0xFFFF) for (a, b), (c, d) in mm_d.items())
    data1 = b''.join(struct.pack('>HHHH', *r) for r in bm_rows)
    data2 = b''.join(struct.pack('>HHHH', *r) for r in mm_rows)
    ch1, ch2 = b64_chunks(data1), b64_chunks(data2)
    src = HDR + ("// NOT READ BY THE SHAPER any more: shape.ruu positions from the font's own GPOS through\n"
        "// ttf::gpos_place. This module is kept as the probe record of the Arabic parity work, not as a\n"
        "// fallback and not as a second source of positions.\n"
        '// mark_data: mark placement anchors from the embedded subset font\'s own GPOS (MarkBasePos and\n'
        '// MarkMarkPos), generated by tools/gen_arabic_tables.py. Two sorted tables of big-endian uint16 x4.\n'
        '// base_mark: base glyph id, mark glyph id - both the ids actually drawn after GSUB - then (dx, dy)\n'
        '// moving the mark pen from the base pen (int16; screen y down, so above-base marks have dy < 0).\n'
        '// mark_mark: first mark glyph id, stacking mark glyph id, (dx, dy) the same way.\n')
    for nm, chs in (('c1', ch1), ('c2', ch2)):
        src += 'fn %s() -> Vec<string> {\n  var v: Vec<string> = Vec::new();\n' % nm + ''.join('  v.push("%s");\n' % c for c in chs) + '  return v;\n}\n\n'
    src += '''fn load(c: Vec<string>) -> bytes {
  var s = "";
  var i: uint64 = 0;
  while i < c.len() { s = s + c[i]; i += 1; }
  match binary::base64_decode(s) {
    Ok(d) => { return d; }
    Err(e) => { return binary::zero(0); }
  }
}

var BM: bytes = load(c1());
var MM: bytes = load(c2());

fn gb(w: int64, i: int64) -> int64 {
  if w == 0 {
    match binary::get(BM, i as uint64) {
      Ok(x) => { return x as int64; }
      Err(e) => { return 0; }
    }
  }
  match binary::get(MM, i as uint64) {
    Ok(x) => { return x as int64; }
    Err(e) => { return 0; }
  }
}
fn u16(w: int64, i: int64) -> int64 { return gb(w, i) * 256 + gb(w, i + 1); }
fn s16(v: int64) -> int64 { if v >= 32768 { return v - 65536; } return v; }

fn find(w: int64, a: int64, b: int64) -> Vec<int64> {
  var n: int64 = 0;
  if w == 0 { n = (binary::len(BM) as int64) / 8; } else { n = (binary::len(MM) as int64) / 8; }
  var lo: int64 = 0;
  var hi: int64 = n - 1;
  let want = a * 65536 + b;
  while lo <= hi {
    let mid = (lo + hi) / 2;
    let o = mid * 8;
    let k = u16(w, o) * 65536 + u16(w, o + 2);
    if k == want { return Vec::from([s16(u16(w, o + 4)), s16(u16(w, o + 6))]); }
    if k < want { lo = mid + 1; } else { hi = mid - 1; }
  }
  return Vec::new();
}

pub fn base_mark(gid: int64, mark: int64) -> Vec<int64> { return find(0, gid, mark); }
pub fn mark_mark(m1: int64, m2: int64) -> Vec<int64> { return find(1, m1, m2); }
'''
    open(os.path.join(outdir, 'mark_data.ruu'), 'w').write(src)
    sizes['base_mark'] = len(data1); sizes['mark_mark'] = len(data2)
    # kern_data: (g1,g2,adj) u16,u16,i16 sorted by key
    kr = sorted((gid[a], gid[b], v & 0xFFFF) for a, b, v in P['kern'])
    doc = ("// NOT READ BY THE SHAPER any more: shape.ruu positions from the font's own GPOS through\n"
           "// ttf::gpos_place. This module is kept as the probe record of the Arabic parity work, not as a\n"
           "// fallback and not as a second source of positions.\n"
           '// kern_data: pair-positioning for the embedded Amiri subset (Arabic letter pairs in joining context and\n'
           '// Latin pairs), probed with HarfBuzz (kern toggled) and generated by tools/gen_arabic_tables.py. Pairs whose\n'
           '// adjustment depends on wider context are dropped. Sorted records of big-endian uint16 x3: gid1, gid2, xAdvance\n'
           '// adjustment of the first glyph in font units (int16, upem 1000).\n')
    body = LOAD.replace('RECSZ', '6').replace('var N: int64 = 0;\n', '') + '''
// The glyph count of the font these tables were computed for: shape.ruu applies the Amiri tables only to it.
pub fn num_glyphs() -> int64 { return NUMG; }

pub fn adj(g1: int64, g2: int64) -> int64 {
  var lo: int64 = 0;
  var hi: int64 = n_recs() - 1;
  let want = g1 * 65536 + g2;
  while lo <= hi {
    let mid = (lo + hi) / 2;
    let o = mid * 6;
    let k = u16(o) * 65536 + u16(o + 2);
    if k == want { return i16(o + 4); }
    if k < want { lo = mid + 1; } else { hi = mid - 1; }
  }
  return 0;
}
'''
    body = body.replace('NUMG', str(len(order)))
    sizes['kern'] = emit_table_module(os.path.join(outdir, 'kern_data.ruu'), doc, 'chunks', 'HHH', kr, body)
    # liga_data: (c1,c2,c3,gid) u16 x4 sorted
    lg = []
    for k, g in P['liga'].items():
        cps = [ord(c) for c in k] + [0] * (3 - len(k))
        lg.append((cps[0], cps[1], cps[2], gid[g]))
    lg.sort()
    doc = '// liga_data: Latin standard ligatures of the embedded Amiri subset, probed with HarfBuzz (tools/gen_arabic_tables.py).\n// Sorted records of big-endian uint16 x4: c1, c2, c3 (0 for a pair), ligature glyph id.\n'
    body = LOAD.replace('RECSZ', '8').replace('var N: int64 = 0;\n', '') + '''
fn find(c1: int64, c2: int64, c3: int64) -> int64 {
  var lo: int64 = 0;
  var hi: int64 = n_recs() - 1;
  while lo <= hi {
    let mid = (lo + hi) / 2;
    let o = mid * 8;
    let a = u16(o); let b = u16(o + 2); let c = u16(o + 4);
    if a == c1 && b == c2 && c == c3 { return u16(o + 6); }
    var less = false;
    if a < c1 { less = true; } else { if a == c1 { if b < c2 { less = true; } else { if b == c2 && c < c3 { less = true; } } } }
    if less { lo = mid + 1; } else { hi = mid - 1; }
  }
  return 0;
}
pub fn lig2(c1: int64, c2: int64) -> int64 { return find(c1, c2, 0); }
pub fn lig3(c1: int64, c2: int64, c3: int64) -> int64 { return find(c1, c2, c3); }
'''
    sizes['liga'] = emit_table_module(os.path.join(outdir, 'liga_data.ruu'), doc, 'chunks', 'HHHH', lg, body)
    # A table keyed by glyph id is valid only for the exact font that produced it, so the identity of
    # that font is written beside the table: its glyph count plus two cmap lookups, which move
    # whenever coverage shifts. shape.ruu checks all three before it uses the ids. A count on its own
    # was the old guard (AMIRI_GLYPHS == 4168), and a count is not an identity: widening the subset by
    # four codepoints changed it, the guard went false, and every Latin ligature silently disappeared
    # from the LTR position path while the font's own GSUB still produced them - one string disagreed
    # with itself, which is what tools/arabic_font_gate.py caught.
    with open(os.path.join(outdir, 'liga_data.ruu'), 'a', encoding='utf-8') as _fh:
        _fh.write('\n// The font these ids belong to. shape.ruu checks all three before using the table.\n'
                  'pub fn font_glyphs() -> int64 { return %d; }\n' % f['maxp'].numGlyphs)
        _cm = f.getBestCmap()
        _ord = {n: i for i, n in enumerate(f.getGlyphOrder())}
        _fh.write('pub fn gid_f() -> int64 { return %d; }\n' % _ord[_cm[0x66]])
        _fh.write('pub fn gid_alef() -> int64 { return %d; }\n' % _ord[_cm[0x627]])
    print('subset', len(order), 'glyphs', len(cm), 'cmap', len(ttf_bytes), 'bytes ttf;', sizes)
    json.dump({'gid': gid, 'letters': [l['cp'] for l in P['letters']]}, open(os.path.join(outdir, '.meta.json'), 'w'))

# One face, every copy. The font ships in several places (the kit demos, the web demo, the Arabic
# Android example and engine/gpu/android, whose copy is the one an APK embeds), and shape.ruu decides
# whether the Arabic tables apply by comparing the face's glyph count with AMIRI_GLYPHS. So a copy left
# behind is not cosmetic drift: that app silently loses the table-keyed glyph ids and the coverage the
# build was made for. That is what happened while U+08A0-08FF was added - one copy was regenerated and
# eight were not, and every test passed because none of them shaped Arabic with the stale files.
# `build` therefore looks at every copy in the tree: it writes them all with --sync-tree, and refuses
# (exit 1, listing them) when they differ and the flag is absent.
FONT_COPIES = ('amiri_subset.ttf', 'font_data.ruu')
SKIP_DIRS = {'.git', 'node_modules', 'zig-cache', '.zig-cache'}

def find_copies(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for f in filenames:
            if f in FONT_COPIES:
                out.append(os.path.join(dirpath, f))
    return sorted(out)

def sync_copies(root, built_dir, sync):
    built = {n: open(os.path.join(built_dir, n), 'rb').read() for n in FONT_COPIES}
    copies = find_copies(root)
    stale = []
    for path in copies:
        want = built[os.path.basename(path)]
        if open(path, 'rb').read() == want:
            continue
        if sync:
            open(path, 'wb').write(want)
            print('wrote', os.path.relpath(path, root))
        else:
            stale.append(os.path.relpath(path, root))
    if stale:
        print('REFUSING: %d of %d font copies in this tree are not the face just built:' % (len(stale), len(copies)))
        for p in stale:
            print('  ', p)
        print('   re-run with --sync-tree to write every copy, or build into each app dir')
        sys.exit(1)
    print('copies:', len(copies), 'in the tree, all the same face')

if __name__ == '__main__' and sys.argv[1] == 'build':
    args = [a for a in sys.argv[2:] if not a.startswith('--')]
    ucs = full_unicodes() if '--font-full' in sys.argv else default_unicodes()
    build(args[0], args[1], args[2], ucs)
    sync_copies(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'), args[2],
                '--sync-tree' in sys.argv)
