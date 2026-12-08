#!/usr/bin/env python3
"""Build ChainContextPos format 1 and format 2 fixtures and record what HarfBuzz does with them.

Amiri uses ChainContextPos format 3 only, so the corpus cannot say whether the reader handles the
glyph-rule (format 1) and class-rule (format 2) forms - it just never meets one. A font that does
use them would have its chained adjustments silently dropped.

Each fixture: glyphs a b c, one SinglePos lookup giving b an XPlacement of +50, and one
chained-context lookup that names that SinglePos at the input position after a:
  format 1  coverage {a}, input {b}, lookahead {c}, record {sequenceIndex 1, lookup 1}
  format 2  coverage {a}, input classes {a:1, b:2}, lookahead class {c:3}, same record
Only the chained lookup is in the feature, so the +50 on b can only come from the record.
"""
import hashlib
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.otlLib import builder as otl
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib import newTable


def base_font():
    glyphs = ['.notdef', 'a', 'b', 'c']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'a', 0x62: 'b', 0x63: 'c'})
    pen_glyph = __import__('fontTools.pens.ttGlyphPen', fromlist=['TTGlyphPen']).TTGlyphPen(None)
    empty = pen_glyph.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({'.notdef': (500, 0), 'a': (500, 0), 'b': (500, 0), 'c': (500, 0)})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'ChainContextFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    font = fb.font
    gdef = newTable('GDEF')
    gdef.table = ot.GDEF()
    gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'a': 1, 'b': 1, 'c': 1}
    gdef.table.AttachList = None
    gdef.table.LigCaretList = None
    gdef.table.MarkAttachClassDef = None
    gdef.table.MarkGlyphSetsDef = None
    font['GDEF'] = gdef
    return font


def classdef(d):
    cd = ot.ClassDef()
    cd.classDefs = d
    return cd


def chain_subtable(fmt, gmap):
    cc = ot.ChainContextPos()
    cc.Format = fmt
    cc.Coverage = otl.buildCoverage(['a'], gmap)
    rec = ot.PosLookupRecord()
    rec.SequenceIndex = 1
    rec.LookupListIndex = 1
    if fmt == 1:
        rule = ot.ChainPosRule()
        rule.Backtrack = []
        rule.Input = ['b']
        rule.LookAhead = ['c']
        rule.PosLookupRecord = [rec]
        rs = ot.ChainPosRuleSet()
        rs.ChainPosRule = [rule]
        cc.ChainPosRuleSet = [rs]
    else:
        cc.BacktrackClassDef = classdef({})
        cc.InputClassDef = classdef({'a': 1, 'b': 2, 'c': 3})
        cc.LookAheadClassDef = classdef({'c': 3})
        rule = ot.ChainPosClassRule()
        rule.Backtrack = []
        rule.Input = [2]
        rule.LookAhead = [3]
        rule.PosLookupRecord = [rec]
        cs = ot.ChainPosClassSet()
        cs.ChainPosClassRule = [rule]
        empty = ot.ChainPosClassSet()
        empty.ChainPosClassRule = []
        # the class set array is ordered by the FIRST input glyph's class, not by coverage index
        cc.ChainPosClassSet = [empty, cs]
    return cc


def build(path, fmt):
    font = base_font()
    gmap = font.getReverseGlyphMap()
    gpos = newTable('GPOS')
    gpos.table = ot.GPOS()
    gpos.table.Version = 0x00010000
    chain = otl.buildLookup([chain_subtable(fmt, gmap)], flags=0)
    single = otl.buildLookup([otl.buildSinglePosSubtable({'b': otl.buildValue({'XPlacement': 50})}, gmap)], flags=0)
    gpos.table.LookupList = ot.LookupList()
    gpos.table.LookupList.Lookup = [chain, single]
    gpos.table.LookupList.LookupCount = 2
    feat = ot.FeatureRecord()
    feat.FeatureTag = 'kern'
    feat.Feature = ot.Feature()
    feat.Feature.FeatureParams = None
    feat.Feature.LookupListIndex = [0]
    feat.Feature.LookupCount = 1
    gpos.table.FeatureList = ot.FeatureList()
    gpos.table.FeatureList.FeatureRecord = [feat]
    gpos.table.FeatureList.FeatureCount = 1
    langsys = ot.LangSys()
    langsys.LookupOrder = None
    langsys.ReqFeatureIndex = 0xFFFF
    langsys.FeatureIndex = [0]
    langsys.FeatureCount = 1
    script = ot.Script()
    script.DefaultLangSys = langsys
    script.LangSysRecord = []
    script.LangSysCount = 0
    srec = ot.ScriptRecord()
    srec.ScriptTag = 'DFLT'
    srec.Script = script
    gpos.table.ScriptList = ot.ScriptList()
    gpos.table.ScriptList.ScriptRecord = [srec]
    gpos.table.ScriptList.ScriptCount = 1
    gpos.table.FeatureVariations = None
    font['GPOS'] = gpos
    font.save(path)


def shape(path):
    import uharfbuzz as hb
    face = hb.Face(hb.Blob.from_file_path(path))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str('abc')
    buf.direction = 'ltr'
    buf.script = 'latn'
    buf.language = 'en'
    hb.shape(font, buf, {})
    return [(i.codepoint, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]


def main():
    import uharfbuzz as hb
    for fmt, ttf, exp in ((1, 'tests/arabic_hb/chainctx_fmt1.ttf', 'tests/arabic_hb/chainctx_fmt1_expected.txt'),
                          (2, 'tests/arabic_hb/chainctx_fmt2.ttf', 'tests/arabic_hb/chainctx_fmt2_expected.txt')):
        build(ttf, fmt)
        out = shape(ttf)
        sha = hashlib.sha256(open(ttf, 'rb').read()).hexdigest()
        lines = [
            '# ChainContextPos format %d fixture: HarfBuzz %s running a chained-context rule.' % (fmt, hb.version_string()),
            '# Generated by tools/make_chainctx_fixture.py. Do not edit by hand.',
            '# Text "abc". The feature names only the chained lookup; that lookup names a SinglePos that',
            '# gives b an XPlacement of +50 at input position 1, so the offset on b is proof the rule',
            '# matched and its record ran. Format 1 states the rule with glyph ids, format 2 with classes.',
            '# font-sha256 %s' % sha,
            '# format: G <gid:x_offset,y_offset> ...  (logical order, font units)',
            'G ' + ' '.join('%d:%d,%d' % g for g in out),
        ]
        open(exp, 'w').write('\n'.join(lines) + '\n')
        print(fmt, out)


if __name__ == '__main__':
    main()
