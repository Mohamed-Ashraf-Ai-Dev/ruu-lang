#!/usr/bin/env python3
"""Build a fixture where the mark sits INSIDE the ligature, and record HarfBuzz.

MarkLigPos picks the component to attach to. HarfBuzz takes the last component unless the mark
itself carries a ligature component index from the ligature substitution it took part in, in which
case it uses that component. The reader always took the last component, which is right for a mark
that follows a ligature and wrong for a mark that was inside it.

Fixture: glyphs a b mark ab; a 'liga' ligature a+b -> ab over an IgnoreMarks lookup, so the mark in
"a mark b" is skipped, survives the ligature, and gets the ligature's id with component 1. The
MarkLigPos gives component 0 an anchor at (0,700) and component 1 one at (0,100), so the y offset on
the mark says which component was used: 700 is component 0 (the mark's own index), 100 is the last
component (the old behaviour).

The feature is registered under BOTH DFLT and 'arab'. That is not decoration: HarfBuzz picks
the script from the buffer, and a Latin buffer falls back to DFLT, while the reader asks for
'arab'. A DFLT-only fixture shapes without the ligature in the reader - the first version of
this fixture did exactly that and the test failed on the glyph sequence, not on the offsets.
"""
import hashlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.otlLib import builder as otl
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib import newTable


def base_font():
    glyphs = ['.notdef', 'a', 'b', 'mark', 'ab']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'a', 0x62: 'b', 0x0301: 'mark'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({'.notdef': (500, 0), 'a': (500, 0), 'b': (500, 0),
                               'mark': (0, 0), 'ab': (500, 0)})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'MarkLigCompFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    font = fb.font
    gdef = newTable('GDEF')
    gdef.table = ot.GDEF()
    gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'a': 1, 'b': 1, 'mark': 3, 'ab': 2}
    gdef.table.AttachList = None
    gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None
    gdef.table.MarkGlyphSetsDef = None
    font['GDEF'] = gdef
    return font


def feature_table(tag, lookup_index):
    feat = ot.FeatureRecord()
    feat.FeatureTag = tag
    feat.Feature = ot.Feature()
    feat.Feature.FeatureParams = None
    feat.Feature.LookupListIndex = [lookup_index]
    feat.Feature.LookupCount = 1
    fl = ot.FeatureList()
    fl.FeatureRecord = [feat]
    fl.FeatureCount = 1
    langsys = ot.LangSys()
    langsys.LookupOrder = None
    langsys.ReqFeatureIndex = 0xFFFF
    langsys.FeatureIndex = [0]
    langsys.FeatureCount = 1
    script = ot.Script()
    script.DefaultLangSys = langsys
    script.LangSysRecord = []
    script.LangSysCount = 0
    # The same feature under two script tags: HarfBuzz picks DFLT for a Latin buffer, and the
    # reader picks 'arab', so both shape this fixture through the one lookup.
    srec = ot.ScriptRecord()
    srec.ScriptTag = 'DFLT'
    srec.Script = script
    srec2 = ot.ScriptRecord()
    srec2.ScriptTag = 'arab'
    srec2.Script = script
    sl = ot.ScriptList()
    sl.ScriptRecord = [srec, srec2]
    sl.ScriptCount = 2
    return fl, sl


def build(path):
    font = base_font()
    gmap = font.getReverseGlyphMap()
    # GSUB: a + b -> ab, over a lookup that ignores marks so the mark between them survives
    lig = otl.buildLigatureSubstSubtable({('a', 'b'): 'ab'})
    lig_lookup = otl.buildLookup([lig], flags=8)
    gsub = newTable('GSUB')
    gsub.table = ot.GSUB()
    gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [lig_lookup]
    gsub.table.LookupList.LookupCount = 1
    gsub.table.FeatureList, gsub.table.ScriptList = feature_table('liga', 0)
    gsub.table.FeatureVariations = None
    font['GSUB'] = gsub
    # GPOS: MarkLigPos, component 0 at (0,700), component 1 at (0,100)
    ml = otl.buildMarkLigPosSubtable({'mark': (0, otl.buildAnchor(0, 0))},
                                     {'ab': [{0: otl.buildAnchor(0, 700)},
                                             {0: otl.buildAnchor(0, 100)}]}, gmap)
    mb_lookup = otl.buildLookup([ml], flags=0)
    gpos = newTable('GPOS')
    gpos.table = ot.GPOS()
    gpos.table.Version = 0x00010000
    gpos.table.LookupList = ot.LookupList()
    gpos.table.LookupList.Lookup = [mb_lookup]
    gpos.table.LookupList.LookupCount = 1
    gpos.table.FeatureList, gpos.table.ScriptList = feature_table('kern', 0)
    gpos.table.FeatureVariations = None
    font['GPOS'] = gpos
    font.save(path)


def shape(path):
    import uharfbuzz as hb
    face = hb.Face(hb.Blob.from_file_path(path))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str('a\u0301b')
    buf.direction = 'ltr'
    buf.script = 'latn'
    buf.language = 'en'
    hb.shape(font, buf, {})
    return [(i.codepoint, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]


def main():
    import uharfbuzz as hb
    ttf = 'tests/arabic_hb/marklig_comp.ttf'
    exp = 'tests/arabic_hb/marklig_comp_expected.txt'
    build(ttf)
    out = shape(ttf)
    sha = hashlib.sha256(open(ttf, 'rb').read()).hexdigest()
    lines = [
        '# MarkLigPos component fixture: HarfBuzz %s.' % hb.version_string(),
        '# Generated by tools/make_marklig_comp_fixture.py. Do not edit by hand.',
        '# Text "a" + U+0301 + "b". The liga lookup (IgnoreMarks) turns a+b into ab and leaves the mark',
        '# with the ligature id and component 1; MarkLigPos puts component 0 at (0,700) and component 1',
        '# at (0,100), so the y offset on the mark names the component HarfBuzz chose.',
        '# font-sha256 %s' % sha,
        '# format: G <gid:x_offset,y_offset> ...  (logical order, font units)',
        'G ' + ' '.join('%d:%d,%d' % g for g in out),
    ]
    open(exp, 'w').write('\n'.join(lines) + '\n')
    print(out)


if __name__ == '__main__':
    main()
