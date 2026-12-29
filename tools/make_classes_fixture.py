#!/usr/bin/env python3
"""Build the two substitution-class fixtures and record what HarfBuzz does with them.

The suite ships Amiri, which contains neither of these paths, so a green run says nothing about
either. Each fixture is a tiny face carrying exactly one lookup, named in its own comment below.

B - mark ligature under UseMarkFilteringSet (Scheherazade New's rlig lookup 25 is type 4, LookupFlag
    16, and the mark set it points at holds BOTH uni064E and uni0651 - read out of the subset's GDEF).
    Both marks are in the set here for that reason: with only one of them in it, HarfBuzz declines the
    ligature too and the fixture would be testing nothing.

C - calt nesting a multiple substitution (Scheherazade's calt reaches lookup 97, type 2, 149 entries
    of the form a mark to [itself, absAutoKashida]). The fixture nests a type 2 that appends a
    kashida glyph, so the assertion is a glyph id and not "a kashida appears".

NEST - a context whose first record INSERTS a glyph at the record's own target, then a second record
    nests a context whose first coverage is the inserted glyph. HarfBuzz applies the nested lookup at
    the inserted glyph; a shaper that shifts the second record's index by the insertion applies it one
    slot later and the substitution never fires. This is the shape of the Allah final heh chain in
    Scheherazade New (lookup 21 -> 19 -> 18).

DFLT - a face whose only script record is DFLT, carrying the same context-nesting-a-single-substitution
    as the first fixture. Per the spec DFLT is the fallback for text in a script the font has no
    record for, and HarfBuzz applies it; a shaper that does not leaves the text unshaped with no error.

All expectations are recorded in LOGICAL order. HarfBuzz's buffer is in visual order, so it is
reversed on the way out: comparing the two shapers without saying which order each prints is how a
reversed pair gets read as a defect.
"""
import hashlib
import uharfbuzz as hb
from fontTools.fontBuilder import FontBuilder
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import newTable
from fontTools.ttLib.tables import otTables as ot

LS = 'languagesystem DFLT dflt;\nlanguagesystem arab dflt;\n'


def build(path, glyphs, cmap, fea, classes):
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap(cmap)
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'SubstitutionClassFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    addOpenTypeFeaturesFromString(fb.font, fea)
    # Keep the GDEF feaLib built: it carries the MarkGlyphSetsDef that `lookupflag
    # UseMarkFilteringSet` refers to. Replacing it with a hand-built GDEF that has no mark sets leaves
    # LookupFlag 16 pointing at a set that does not exist, which changes what the lookup ignores - a
    # fixture bug whose symptom is exactly a shaper bug: the ligature silently does not fire.
    if 'GDEF' not in fb.font:
        fb.font['GDEF'] = newTable('GDEF')
        fb.font['GDEF'].table = ot.GDEF()
        fb.font['GDEF'].table.Version = 0x00010000
    gdef = fb.font['GDEF'].table
    if getattr(gdef, 'GlyphClassDef', None) is None:
        gdef.GlyphClassDef = ot.GlyphClassDef()
        gdef.GlyphClassDef.classDefs = {}
    for g, c in classes.items():
        gdef.GlyphClassDef.classDefs[g] = c
    fb.font.save(path)


def shape(path, text):
    face = hb.Face(hb.Blob.from_file_path(path))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.direction = 'rtl'
    buf.script = 'Arab'
    buf.language = 'ar'
    hb.shape(font, buf, {})
    return [i.codepoint for i in buf.glyph_infos][::-1]   # visual -> logical


MARKLIG = 'tests/arabic_hb/classes_marklig.ttf'
CALT = 'tests/arabic_hb/classes_calt.ttf'
DFLT = 'tests/arabic_hb/classes_dflt.ttf'
NEST = 'tests/arabic_hb/classes_nest.ttf'
NEST_OOR = 'tests/arabic_hb/classes_nest_oor.ttf'
EXPECTED = 'tests/arabic_hb/classes_expected.txt'


def build_dflt(path):
    """A context lookup nesting a single substitution, with DFLT as the ONLY script record."""
    from fontTools.ttLib.tables import otTables as ot
    glyphs = ['.notdef', 'lam', 'heh', 'heh_allah']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x644: 'lam', 0x647: 'heh'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'SubstitutionClassFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()

    def cov(g):
        c = ot.Coverage(); c.glyphs = g; return c

    single = ot.SingleSubst(); single.Format = 2
    single.Coverage = cov(['heh']); single.mapping = {'heh': 'heh_allah'}
    lk1 = ot.Lookup(); lk1.LookupType = 1; lk1.LookupFlag = 0
    lk1.SubTable = [single]; lk1.SubTableCount = 1
    ctx = ot.ContextSubst(); ctx.Format = 3; ctx.GlyphCount = 2; ctx.SubstCount = 1
    ctx.Coverage = [cov(['lam']), cov(['heh'])]
    rec = ot.SubstLookupRecord(); rec.SequenceIndex = 1; rec.LookupListIndex = 1
    ctx.SubstLookupRecord = [rec]
    lk0 = ot.Lookup(); lk0.LookupType = 5; lk0.LookupFlag = 0
    lk0.SubTable = [ctx]; lk0.SubTableCount = 1
    gsub = newTable('GSUB'); gsub.table = ot.GSUB(); gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [lk0, lk1]; gsub.table.LookupList.LookupCount = 2
    feat = ot.FeatureRecord(); feat.FeatureTag = 'rlig'; feat.Feature = ot.Feature()
    feat.Feature.FeatureParams = None; feat.Feature.LookupListIndex = [0]; feat.Feature.LookupCount = 1
    gsub.table.FeatureList = ot.FeatureList()
    gsub.table.FeatureList.FeatureRecord = [feat]; gsub.table.FeatureList.FeatureCount = 1
    ls = ot.LangSys(); ls.LookupOrder = None; ls.ReqFeatureIndex = 0xFFFF
    ls.FeatureIndex = [0]; ls.FeatureCount = 1
    sc = ot.Script(); sc.DefaultLangSys = ls; sc.LangSysRecord = []; sc.LangSysCount = 0
    sr = ot.ScriptRecord(); sr.ScriptTag = 'DFLT'; sr.Script = sc
    gsub.table.ScriptList = ot.ScriptList()
    gsub.table.ScriptList.ScriptRecord = [sr]; gsub.table.ScriptList.ScriptCount = 1
    gsub.table.FeatureVariations = None
    fb.font['GSUB'] = gsub
    gdef = newTable('GDEF'); gdef.table = ot.GDEF(); gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'.notdef': 0, 'lam': 1, 'heh': 1, 'heh_allah': 1}
    gdef.table.AttachList = None; gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None; gdef.table.MarkGlyphSetsDef = None
    fb.font['GDEF'] = gdef
    fb.font.save(path)


def build_nest(path):
    """A context that inserts a glyph at its own target, then nests a context starting at it."""
    from fontTools.ttLib.tables import otTables as ot
    glyphs = ['.notdef', 'a', 'b', 'ins', 'c']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'a', 0x62: 'b'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'SubstitutionClassFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()

    def cov(g):
        c = ot.Coverage(); c.glyphs = g; return c

    def lk(t, st):
        l = ot.Lookup(); l.LookupType = t; l.LookupFlag = 0
        l.SubTable = [st]; l.SubTableCount = 1
        return l

    def rec(si, li):
        r = ot.SubstLookupRecord(); r.SequenceIndex = si; r.LookupListIndex = li
        return r

    multi = ot.MultipleSubst(); multi.Format = 1
    multi.Coverage = cov(['a']); multi.mapping = {'a': ['a', 'ins']}
    single = ot.SingleSubst(); single.Format = 2
    single.Coverage = cov(['b']); single.mapping = {'b': 'c'}
    inner = ot.ContextSubst(); inner.Format = 3; inner.GlyphCount = 2; inner.SubstCount = 1
    inner.Coverage = [cov(['ins']), cov(['b'])]
    inner.SubstLookupRecord = [rec(1, 3)]
    outer = ot.ContextSubst(); outer.Format = 3; outer.GlyphCount = 2; outer.SubstCount = 2
    outer.Coverage = [cov(['a']), cov(['b'])]
    outer.SubstLookupRecord = [rec(0, 2), rec(1, 1)]

    gsub = newTable('GSUB'); gsub.table = ot.GSUB(); gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [lk(5, outer), lk(5, inner), lk(2, multi), lk(1, single)]
    gsub.table.LookupList.LookupCount = 4
    feat = ot.FeatureRecord(); feat.FeatureTag = 'rlig'; feat.Feature = ot.Feature()
    feat.Feature.FeatureParams = None; feat.Feature.LookupListIndex = [0]; feat.Feature.LookupCount = 1
    gsub.table.FeatureList = ot.FeatureList()
    gsub.table.FeatureList.FeatureRecord = [feat]; gsub.table.FeatureList.FeatureCount = 1
    srecs = []
    for tag in ('arab', 'DFLT'):
        ls = ot.LangSys(); ls.LookupOrder = None; ls.ReqFeatureIndex = 0xFFFF
        ls.FeatureIndex = [0]; ls.FeatureCount = 1
        sc = ot.Script(); sc.DefaultLangSys = ls; sc.LangSysRecord = []; sc.LangSysCount = 0
        sr = ot.ScriptRecord(); sr.ScriptTag = tag; sr.Script = sc; srecs.append(sr)
    gsub.table.ScriptList = ot.ScriptList()
    gsub.table.ScriptList.ScriptRecord = srecs; gsub.table.ScriptList.ScriptCount = len(srecs)
    gsub.table.FeatureVariations = None
    fb.font['GSUB'] = gsub
    gdef = newTable('GDEF'); gdef.table = ot.GDEF(); gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'.notdef': 0, 'a': 1, 'b': 1, 'ins': 1, 'c': 1}
    gdef.table.AttachList = None; gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None; gdef.table.MarkGlyphSetsDef = None
    fb.font['GDEF'] = gdef
    fb.font.save(path)


def build_nest_oor(path):
    """The NEST shape with ONE field changed: the second record's sequence index is out of range.

    The outer rule matches three glyphs a b c and carries two records: (0) nests the multiple
    substitution that turns a into a ins, and (1) nests a single substitution at sequence index 3.
    Three glyphs have no index 3, so before the first record runs that second record names nothing;
    it only becomes valid once the insertion has grown the buffer to four entries.

    WHY THIS FIXTURE EXISTS, and it is not to show that the shift matches a font. After a recursed
    lookup changes the buffer length, HarfBuzz (compiler/backend/vendor/harfbuzz/src/
    hb-ot-layout-gsubgpos.hh:1790-1850) memmoves the later match positions by delta, fills the
    entries the insertion created with consecutive positions, and then adds delta to the rest. When
    the matched glyphs are consecutive - which they are in every real font's rules - that arithmetic
    lands every pre-existing index back on the glyph it already named, so the array is the identity
    either way and a shaper that does no update at all produces the same answer. The only record that
    can see the difference is one whose sequence index did not exist before the insertion.

    HarfBuzz tolerates such a record; a font compiler never emits one. So this guards the 22 lines in
    run_records - remove them and the single substitution never fires - and it does NOT show that the
    block matches a font. Measured: 648 fonts scanned, zero with an insertion followed by a later
    record two or more sequence indices on, and not one chain rule nesting a ligature and then another
    record. See the commit that added this fixture for the counts.
    """
    from fontTools.ttLib.tables import otTables as ot
    glyphs = ['.notdef', 'a', 'b', 'c', 'ins', 'c2']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'a', 0x62: 'b', 0x63: 'c'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'SubstitutionClassFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()

    def cov(g):
        c = ot.Coverage(); c.glyphs = g; return c

    def lk(t, st):
        l = ot.Lookup(); l.LookupType = t; l.LookupFlag = 0
        l.SubTable = [st]; l.SubTableCount = 1
        return l

    def rec(si, li):
        r = ot.SubstLookupRecord(); r.SequenceIndex = si; r.LookupListIndex = li
        return r

    multi = ot.MultipleSubst(); multi.Format = 1
    multi.Coverage = cov(['a']); multi.mapping = {'a': ['a', 'ins']}
    single = ot.SingleSubst(); single.Format = 2
    single.Coverage = cov(['c']); single.mapping = {'c': 'c2'}
    outer = ot.ContextSubst(); outer.Format = 3; outer.GlyphCount = 3; outer.SubstCount = 2
    outer.Coverage = [cov(['a']), cov(['b']), cov(['c'])]
    # THE ONE FIELD: 3 is out of range for a three-glyph input, and legal only after record 0 grows it.
    outer.SubstLookupRecord = [rec(0, 1), rec(3, 2)]

    gsub = newTable('GSUB'); gsub.table = ot.GSUB(); gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [lk(5, outer), lk(2, multi), lk(1, single)]
    gsub.table.LookupList.LookupCount = 3
    feat = ot.FeatureRecord(); feat.FeatureTag = 'rlig'; feat.Feature = ot.Feature()
    feat.Feature.FeatureParams = None; feat.Feature.LookupListIndex = [0]; feat.Feature.LookupCount = 1
    gsub.table.FeatureList = ot.FeatureList()
    gsub.table.FeatureList.FeatureRecord = [feat]; gsub.table.FeatureList.FeatureCount = 1
    srecs = []
    for tag in ('arab', 'DFLT'):
        ls = ot.LangSys(); ls.LookupOrder = None; ls.ReqFeatureIndex = 0xFFFF
        ls.FeatureIndex = [0]; ls.FeatureCount = 1
        sc = ot.Script(); sc.DefaultLangSys = ls; sc.LangSysRecord = []; sc.LangSysCount = 0
        sr = ot.ScriptRecord(); sr.ScriptTag = tag; sr.Script = sc; srecs.append(sr)
    gsub.table.ScriptList = ot.ScriptList()
    gsub.table.ScriptList.ScriptRecord = srecs; gsub.table.ScriptList.ScriptCount = len(srecs)
    gsub.table.FeatureVariations = None
    fb.font['GSUB'] = gsub
    gdef = newTable('GDEF'); gdef.table = ot.GDEF(); gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'.notdef': 0, 'a': 1, 'b': 1, 'c': 1, 'ins': 1, 'c2': 1}
    gdef.table.AttachList = None; gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None; gdef.table.MarkGlyphSetsDef = None
    fb.font['GDEF'] = gdef
    fb.font.save(path)


def main():
    build(MARKLIG,
          ['.notdef', 'beh', 'shadda', 'kasra', 'shadda_kasra'],
          {0x628: 'beh', 0x651: 'shadda', 0x64E: 'kasra'},
          LS + '@marks = [shadda kasra];\n'
               'feature rlig { lookupflag UseMarkFilteringSet @marks;'
               ' sub shadda kasra by shadda_kasra; } rlig;\n',
          {'.notdef': 0, 'beh': 1, 'shadda': 3, 'kasra': 3, 'shadda_kasra': 3})
    build(CALT,
          ['.notdef', 'beh', 'mark', 'kashida'],
          {0x628: 'beh', 0x612: 'mark'},
          LS + "feature calt { sub beh mark' by mark kashida; } calt;\n",
          {'.notdef': 0, 'beh': 1, 'mark': 3, 'kashida': 1})

    build_dflt(DFLT)
    build_nest(NEST)
    build_nest_oor(NEST_OOR)

    lines = [
        '# Two substitution-class fixtures: what HarfBuzz %s makes of them.' % hb.version_string(),
        '# Generated by tools/make_classes_fixture.py. Do not edit by hand.',
        '#',
        '# MARKLIG - rlig lookup 0, type 4 ligature, LookupFlag 16 UseMarkFilteringSet, mark set holds',
        '#   kasra (as Scheherazade New lookup 25 does). Text U+0628 U+064E U+0651: HarfBuzz reorders',
        '#   the marks to shadda-then-kasra and ligates them; a shaper that does not leaves beh,',
        '#   shadda, kasra.',
        '# CALT - calt lookup 0, a context nesting lookup 1, type 2 multiple substitution appending a',
        '#   kashida glyph (the shape of Scheherazade lookup 97 under calt). Text U+0628 U+0612.',
        '#',
        '# Order: LOGICAL. HarfBuzz reports visual order and this file reverses it, so both sides of a',
        '# comparison read the same way. A pair that looks reversed is the same result, not a defect.',
        '# DFLT - the same context-nesting-single rule, but the face declares ONLY the DFLT script, which',
        '#   the spec defines as the fallback for text in a script the font has no record for.',
        '# font-sha256 marklig %s' % hashlib.sha256(open(MARKLIG, 'rb').read()).hexdigest(),
        '# font-sha256 calt    %s' % hashlib.sha256(open(CALT, 'rb').read()).hexdigest(),
        '# font-sha256 dflt    %s' % hashlib.sha256(open(DFLT, 'rb').read()).hexdigest(),
        '# font-sha256 nest    %s' % hashlib.sha256(open(NEST, 'rb').read()).hexdigest(),
        '# font-sha256 nestoor %s' % hashlib.sha256(open(NEST_OOR, 'rb').read()).hexdigest(),
        '# NEST_OOR - the NEST shape with the second record at sequence index 3 on a three-glyph',
        '#   input: out of range until the first record\'s insertion grows the buffer. HarfBuzz',
        '#   tolerates it and no font emits one, so this GUARDS the match-position update in',
        '#   run_records; it does not show that the update matches a font. Removing the update',
        '#   leaves c unsubstituted here and every other case in this file green.',
        'MARKLIG ' + ' '.join(str(g) for g in shape(MARKLIG, '\u0628\u064e\u0651')),
        'CALT ' + ' '.join(str(g) for g in shape(CALT, '\u0628\u0612')),
        'DFLT ' + ' '.join(str(g) for g in shape(DFLT, '\u0644\u0647')),
        'NEST ' + ' '.join(str(g) for g in shape(NEST, 'ab')),
        'NEST_OOR ' + ' '.join(str(g) for g in shape(NEST_OOR, 'abc')),
    ]
    open(EXPECTED, 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
