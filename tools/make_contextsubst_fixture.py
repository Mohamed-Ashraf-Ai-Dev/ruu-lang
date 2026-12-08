#!/usr/bin/env python3
"""Build ContextSubst (GSUB type 5) format 1 and format 2 fixtures and record what HarfBuzz does.

The reader's contextual-substitution branch is format 3 only - it starts by rejecting anything whose
format is not 3 - so a font that writes its contextual substitution as glyph rules (format 1) or
class rules (format 2) has those substitutions dropped silently. Amiri uses format 3, so the corpus
cannot see it. GPOS is complete on this point; this is the substitution side.

Each fixture: glyphs a b b2, one SingleSubst turning b into b2, and one contextual lookup that names
that SingleSubst at the second input position after a:
  format 1  coverage {a}, rule {input [b], record {sequenceIndex 1, lookup 1}}
  format 2  coverage {a}, classDef {a:1, b:2}, rule for class 1 {input [2], same record}
Only the contextual lookup is in the feature, so b turning into b2 can only come from the rule
matching and its record running.

The feature is registered under BOTH DFLT and 'arab': HarfBuzz picks the script from the buffer and
a Latin buffer falls back to DFLT, while the reader asks for 'arab'.
"""
import hashlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.otlLib import builder as otl
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib import newTable


def base_font():
    glyphs = ['.notdef', 'a', 'b', 'b2']
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'a', 0x62: 'b'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    fb.setupHorizontalMetrics({g: (500, 0) for g in glyphs})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'ContextSubstFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    font = fb.font
    gdef = newTable('GDEF')
    gdef.table = ot.GDEF()
    gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    gdef.table.GlyphClassDef.classDefs = {'a': 1, 'b': 1, 'b2': 1}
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


def context_subtable(fmt, gmap):
    cc = ot.ContextSubst()
    cc.Format = fmt
    cc.Coverage = otl.buildCoverage(['a'], gmap)
    rec = ot.SubstLookupRecord()
    rec.SequenceIndex = 1
    rec.LookupListIndex = 1
    if fmt == 1:
        rule = ot.SubRule()
        rule.GlyphCount = 2
        rule.SubstCount = 1
        rule.Input = ['b']
        rule.SubstLookupRecord = [rec]
        rs = ot.SubRuleSet()
        rs.SubRule = [rule]
        cc.SubRuleSet = [rs]
    else:
        cd = ot.ClassDef()
        cd.classDefs = {'a': 1, 'b': 2}
        cc.ClassDef = cd
        rule = ot.SubClassRule()
        rule.GlyphCount = 2
        rule.SubstCount = 1
        rule.Class = [2]
        rule.SubstLookupRecord = [rec]
        cs = ot.SubClassSet()
        cs.SubClassRule = [rule]
        empty = ot.SubClassSet()
        empty.SubClassRule = []
        # ordered by the first input glyph's class, not by coverage index
        cc.SubClassSet = [empty, cs]
    return cc


def build(path, fmt):
    font = base_font()
    gmap = font.getReverseGlyphMap()
    single = otl.buildLookup([otl.buildSingleSubstSubtable({'b': 'b2'})], flags=0)
    ctx = otl.buildLookup([context_subtable(fmt, gmap)], flags=0)
    gsub = newTable('GSUB')
    gsub.table = ot.GSUB()
    gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [ctx, single]
    gsub.table.LookupList.LookupCount = 2
    gsub.table.FeatureList, gsub.table.ScriptList = feature_table('liga', [0])
    gsub.table.FeatureVariations = None
    font['GSUB'] = gsub
    font.save(path)


def shape(path):
    import uharfbuzz as hb
    face = hb.Face(hb.Blob.from_file_path(path))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str('ab')
    buf.direction = 'ltr'
    buf.script = 'latn'
    buf.language = 'en'
    hb.shape(font, buf, {})
    return [(i.codepoint, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]


def main():
    import uharfbuzz as hb
    for fmt in (1, 2):
        ttf = 'tests/arabic_hb/contextsubst_fmt%d.ttf' % fmt
        exp = 'tests/arabic_hb/contextsubst_fmt%d_expected.txt' % fmt
        build(ttf, fmt)
        out = shape(ttf)
        sha = hashlib.sha256(open(ttf, 'rb').read()).hexdigest()
        lines = [
            '# ContextSubst format %d fixture: HarfBuzz %s.' % (fmt, hb.version_string()),
            '# Generated by tools/make_contextsubst_fixture.py. Do not edit by hand.',
            '# Text "ab". The feature names only a contextual lookup; its rule matches a followed by b',
            '# and names a SingleSubst that turns b into b2, so the glyph sequence itself is the proof',
            '# that the rule matched and its record ran.',
            '# font-sha256 %s' % sha,
            '# format: G <gid:x_offset,y_offset> ...  (logical order, font units)',
            'G ' + ' '.join('%d:%d,%d' % g for g in out),
        ]
        open(exp, 'w').write('\n'.join(lines) + '\n')
        print(fmt, out)


if __name__ == '__main__':
    main()
