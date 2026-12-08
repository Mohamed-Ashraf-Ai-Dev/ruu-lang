#!/usr/bin/env python3
"""Build fixtures where a mark that carries ligature props is multiple-substituted, and record what
HarfBuzz does with them.

HarfBuzz's replace_glyphs copies the whole glyph info to every glyph a substitution outputs
(hb-buffer.hh: *pinfo = orig_info), so a type 2 substitution carries the input glyph's ligature id
and component index onto each replacement instead of clearing them. The reader's buf_replace_seq
cleared them, which drops a mark that went through a multiple substitution back to MarkLigPos's
last-component fallback.

Two fixtures, because one example is not a rule:
  multisub_mark.ttf   the mark splits into two (m1 m2)
  multisub_mark3.ttf  the mark splits into three (m1 m2 m3)

Each has glyphs A, B, L, mark and the substitutes, and one 'liga' feature with two lookups:
  lookup 0  A + B -> L    (IgnoreMarks, so the mark between them survives with component 1 of L)
  lookup 1  mark -> m1 .. mn  (multiple substitution; every output inherits the mark's props)
MarkLigPos puts component 0 of L at (0,700) and component 1 at (0,100), and covers every
substitute, so the y offset on the outputs says whether the props survived: 700 means they did,
100 is the last-component fallback.

The feature is registered under BOTH DFLT and 'arab', for the same reason as the other fixtures
here: HarfBuzz picks the script from the buffer and a Latin buffer falls back to DFLT, while the
reader asks for 'arab'. A DFLT-only fixture would shape without the substitution in the reader.
"""
import hashlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.otlLib import builder as otl
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib import newTable


def base_font(subs):
    glyphs = ['.notdef', 'A', 'B', 'L', 'mark'] + subs
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(glyphs)
    fb.setupCharacterMap({0x61: 'A', 0x62: 'B', 0x0301: 'mark'})
    pen = TTGlyphPen(None)
    empty = pen.glyph()
    fb.setupGlyf({g: empty for g in glyphs})
    metrics = {g: (500, 0) for g in glyphs}
    metrics['mark'] = (0, 0)
    for s in subs:
        metrics[s] = (0, 0)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'MultiSubstMarkFixture', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    font = fb.font
    gdef = newTable('GDEF')
    gdef.table = ot.GDEF()
    gdef.table.Version = 0x00010000
    gdef.table.GlyphClassDef = ot.GlyphClassDef()
    classes = {'A': 1, 'B': 1, 'L': 2, 'mark': 3}
    for s in subs:
        classes[s] = 3
    gdef.table.GlyphClassDef.classDefs = classes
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


def build(path, subs):
    font = base_font(subs)
    gmap = font.getReverseGlyphMap()
    lig = otl.buildLookup([otl.buildLigatureSubstSubtable({('A', 'B'): 'L'})], flags=8)
    multi = otl.buildLookup([otl.buildMultipleSubstSubtable({'mark': list(subs)})], flags=0)
    gsub = newTable('GSUB')
    gsub.table = ot.GSUB()
    gsub.table.Version = 0x00010000
    gsub.table.LookupList = ot.LookupList()
    gsub.table.LookupList.Lookup = [lig, multi]
    gsub.table.LookupList.LookupCount = 2
    gsub.table.FeatureList, gsub.table.ScriptList = feature_table('liga', [0, 1])
    gsub.table.FeatureVariations = None
    font['GSUB'] = gsub
    ml = otl.buildMarkLigPosSubtable(
        {s: (0, otl.buildAnchor(0, 0)) for s in subs},
        {'L': [{0: otl.buildAnchor(0, 700)}, {0: otl.buildAnchor(0, 100)}]}, gmap)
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
    buf.add_str('a\u0301b')
    buf.direction = 'ltr'
    buf.script = 'latn'
    buf.language = 'en'
    hb.shape(font, buf, {})
    return [(i.codepoint, p.x_offset, p.y_offset) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]


def main():
    import uharfbuzz as hb
    for stem, subs in (('multisub_mark', ['m1', 'm2']),
                       ('multisub_mark3', ['m1', 'm2', 'm3'])):
        ttf = 'tests/arabic_hb/%s.ttf' % stem
        exp = 'tests/arabic_hb/%s_expected.txt' % stem
        build(ttf, subs)
        out = shape(ttf)
        sha = hashlib.sha256(open(ttf, 'rb').read()).hexdigest()
        lines = [
            '# Multiple-substitution ligature-props fixture: HarfBuzz %s.' % hb.version_string(),
            '# Generated by tools/make_multisub_mark_fixture.py. Do not edit by hand.',
            '# Text "a" U+0301 "b". liga lookup 0 ligates A+B into L over an IgnoreMarks lookup, leaving',
            '# the mark at component 1 of L; lookup 1 turns the mark into %s, and HarfBuzz copies the'
            % ' '.join(subs),
            '# glyph info onto every output, so all of them keep component 1. MarkLigPos puts component 0',
            '# at (0,700) and component 1 at (0,100), so a y offset of 700 means the props survived.',
            '# font-sha256 %s' % sha,
            '# format: G <gid:x_offset,y_offset> ...  (logical order, font units)',
            'G ' + ' '.join('%d:%d,%d' % g for g in out),
        ]
        open(exp, 'w').write('\n'.join(lines) + '\n')
        print(stem, out)


if __name__ == '__main__':
    main()
