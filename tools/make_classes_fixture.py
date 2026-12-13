#!/usr/bin/env python3
"""Build the two substitution-class fixtures and record what HarfBuzz does with them.

The suite ships Amiri, which contains neither of these paths, so a green run says nothing about
either. Each fixture is a tiny face carrying exactly one lookup, named in its own comment below.

B - mark ligature under UseMarkFilteringSet (Scheherazade New's rlig lookup 25 is type 4, LookupFlag
    16, MarkFilteringSet 3, and its set 3 contains uni064E). The fixture copies that arrangement: the
    mark in the filtering set is ignored while the NEXT component is searched for, so the pair still
    matches after the marks are reordered to shadda-then-kasra.

C - calt nesting a multiple substitution (Scheherazade's calt reaches lookup 97, type 2, 149 entries
    of the form a mark to [itself, absAutoKashida]). The fixture nests a type 2 that appends a
    kashida glyph, so the assertion is a glyph id and not "a kashida appears".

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
    gdef = newTable('GDEF')
    gdef.table = ot.GDEF()
    gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = classes
    gdef.table.AttachList = None
    gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None
    gdef.table.MarkGlyphSetsDef = None
    fb.font['GDEF'] = gdef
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


def main():
    build(MARKLIG,
          ['.notdef', 'beh', 'shadda', 'kasra', 'shadda_kasra'],
          {0x628: 'beh', 0x651: 'shadda', 0x64E: 'kasra'},
          LS + '@marks = [kasra];\n'
               'feature rlig { lookupflag UseMarkFilteringSet @marks;'
               ' sub shadda kasra by shadda_kasra; } rlig;\n',
          {'.notdef': 0, 'beh': 1, 'shadda': 3, 'kasra': 3, 'shadda_kasra': 3})
    build(CALT,
          ['.notdef', 'beh', 'mark', 'kashida'],
          {0x628: 'beh', 0x612: 'mark'},
          LS + "feature calt { sub beh mark' by mark kashida; } calt;\n",
          {'.notdef': 0, 'beh': 1, 'mark': 3, 'kashida': 1})

    build_dflt(DFLT)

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
        'MARKLIG ' + ' '.join(str(g) for g in shape(MARKLIG, '\u0628\u064e\u0651')),
        'CALT ' + ' '.join(str(g) for g in shape(CALT, '\u0628\u0612')),
        'DFLT ' + ' '.join(str(g) for g in shape(DFLT, '\u0644\u0647')),
    ]
    open(EXPECTED, 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
