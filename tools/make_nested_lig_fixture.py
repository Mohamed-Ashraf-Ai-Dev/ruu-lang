#!/usr/bin/env python3
"""Build a fixture where a ligature is formed from a component that is itself a ligature, and record
HarfBuzz.

HarfBuzz re-assigns a mark's component index when the ligature it was attached to becomes a
component of a bigger ligature: the mark keeps its ligature id but its component becomes the
component of the new ligature that contains it. The reader stamps a mark when the ligature that
swallows it is formed and never revisits it, so a mark inside a nested ligature keeps the inner
ligature's id and MarkLigPos falls back to the last component.

Fixture: A, B, C, BC, ABC, mark. One 'liga' feature with two lookups, both IgnoreMarks:
  lookup 0  B + C -> BC   (the mark between B and C is skipped and stays, component 1 of BC)
  lookup 1  A + BC -> ABC (BC is the second component; the mark belongs to component 2 of ABC)
MarkLigPos on ABC puts component 0 at (0,700), component 1 at (0,300) and component 2 at (0,100),
so the y offset on the mark says which component was used: 300 is HarfBuzz's answer for a mark
inside the inner ligature, 100 is the last component.
"""
import hashlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.otlLib import builder as otl
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib import newTable


def base_font():
    glyphs = ['.notdef', 'A', 'B', 'C', 'BC', 'ABC', 'mark']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'A', 0x62: 'B', 0x63: 'C', 0x0301: 'mark'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    metrics = {'.notdef': (500, 0), 'A': (500, 0), 'B': (500, 0), 'C': (500, 0),
               'BC': (500, 0), 'ABC': (500, 0), 'mark': (0, 0)}
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'NestedLigFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    font = fb.font
    gdef = newTable('GDEF')
    gdef.table = ot.GDEF()
    gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'A': 1, 'B': 1, 'C': 1, 'BC': 2, 'ABC': 2, 'mark': 3}
    gdef.table.AttachList = None
    gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None
    gdef.table.MarkGlyphSetsDef = None
    font['GDEF'] = gdef
    return font


def feature_table(tag, lookup_indexes):
    feat = ot.FeatureRecord()
    feat.FeatureTag = tag
    feat.Feature = ot.Feature()
    feat.Feature.FeatureParams = None
    feat.Feature.LookupListIndex = list(lookup_indexes)
    feat.Feature.LookupCount = len(lookup_indexes)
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
    # the same feature under DFLT (HarfBuzz with a Latin buffer) and 'arab' (the reader)
    recs = []
    for tag_name in ('DFLT', 'arab'):
        srec = ot.ScriptRecord()
        srec.ScriptTag = tag_name
        srec.Script = script
        recs.append(srec)
    sl = ot.ScriptList()
    sl.ScriptRecord = recs
    sl.ScriptCount = len(recs)
    return fl, sl


def build(path):
    font = base_font()
    gmap = font.getReverseGlyphMap()
    inner = otl.buildLookup([otl.buildLigatureSubstSubtable({('B', 'C'): 'BC'})], flags=8)
    outer = otl.buildLookup([otl.buildLigatureSubstSubtable({('A', 'BC'): 'ABC'})], flags=8)
    gsub = newTable('GSUB')
    gsub.table = ot.GSUB()
    gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [inner, outer]
    gsub.table.LookupList.LookupCount = 2
    gsub.table.FeatureList, gsub.table.ScriptList = feature_table('liga', [0, 1])
    gsub.table.FeatureVariations = None
    font['GSUB'] = gsub
    ml = otl.buildMarkLigPosSubtable(
        {'mark': (0, otl.buildAnchor(0, 0))},
        {'ABC': [{0: otl.buildAnchor(0, 700)},
                 {0: otl.buildAnchor(0, 300)},
                 {0: otl.buildAnchor(0, 100)}]}, gmap)
    lookup = otl.buildLookup([ml], flags=0)
    gpos = newTable('GPOS')
    gpos.table = ot.GPOS()
    gpos.table.Version = 0x00010000
    gpos.table.LookupList = ot.LookupList()
    gpos.table.LookupList.Lookup = [lookup]
    gpos.table.LookupList.LookupCount = 1
    gpos.table.FeatureList, gpos.table.ScriptList = feature_table('kern', [0])
    gpos.table.FeatureVariations = None
    font['GPOS'] = gpos
    font.save(path)


def shape(path):
    import uharfbuzz as hb
    face = hb.Face(hb.Blob.from_file_path(path))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str('ab\u0301c')
    buf.direction = 'ltr'
    buf.script = 'latn'
    buf.language = 'en'
    hb.shape(font, buf, {})
    return [(i.codepoint, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]


def main():
    import uharfbuzz as hb
    ttf = 'tests/arabic_hb/nested_lig.ttf'
    exp = 'tests/arabic_hb/nested_lig_expected.txt'
    build(ttf)
    out = shape(ttf)
    sha = hashlib.sha256(open(ttf, 'rb').read()).hexdigest()
    lines = [
        '# Nested-ligature component fixture: HarfBuzz %s.' % hb.version_string(),
        '# Generated by tools/make_nested_lig_fixture.py. Do not edit by hand.',
        '# Text "a" "b" U+0301 "c". liga lookup 0 ligates B+C into BC over an IgnoreMarks lookup, so',
        '# the mark stays with component 1 of BC; lookup 1 ligates A+BC into ABC, so the mark belongs',
        '# to component 2 of ABC. MarkLigPos puts component 0 at (0,700), 1 at (0,300), 2 at (0,100).',
        '# font-sha256 %s' % sha,
        '# format: G <gid:x_offset,y_offset> ...  (logical order, font units)',
        'G ' + ' '.join('%d:%d,%d' % g for g in out),
    ]
    open(exp, 'w').write('\n'.join(lines) + '\n')
    print(out)


if __name__ == '__main__':
    main()
