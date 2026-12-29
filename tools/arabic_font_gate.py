#!/usr/bin/env python3
"""Per-lookup-group gate: does this build apply the font's own GPOS adjustments?

Give it a build's position dump (examples/kit-demo-ar/arabicpos.ruu over the 360-string
corpus), the HarfBuzz reference and the font. It walks the font's GPOS over the exact glyph
sequence the build produced and builds the layout the FONT asks for, position by position:

    advance  = hmtx advance + every PairPos/SinglePos XAdvance that matches
    x        = -(running advance) + XPlacement, or, for a mark, base x + (base anchor - mark anchor)
    y        = mark anchor difference, screen down
    cursive  = the exit anchor of one glyph and the entry anchor of the next must land on one point

The layout is per run: the direction of each glyph comes from the font's own cmap (a digit or a
Latin letter is left to right, everything else right to left), and the paragraph direction comes
from the corpus text, because layout_rtl is called with level 1 for every string except the Latin
ones. Runs are placed from the line's right edge, each internally in its own direction. That is
what makes a digit run inside an RTL line come out the way HarfBuzz places it, and it is why the
gate can see a digit run laid out backwards at all: on all 360 strings and 1820 positions this
model reproduces HarfBuzz's x exactly, so a difference is the build's.

Then, for every position, it compares that font layout with the build and with HarfBuzz. HarfBuzz is compared first and reported separately: where HB and the font
disagree, the gate cannot judge the build there and says so instead of guessing.

Output is one line per lookup group: how many corpus positions the font adjusts through that
group, how many the build gets right, and every position it does not, with the font's value,
the build's, and the lookup that carries it. Exit 0 when every group matches the font exactly,
1 on a position failure, 2 when the only open items are positions where HB and the font disagree
(the gate's own model is then the thing to look at, not the build), and 3 when the gate refuses
to judge at all: the font, the corpus and the reference do not belong to each other, or no build
dump was given. Exit 3 never means the build is wrong.

The reference is an oracle only for the font and corpus it was generated from, so it declares
both sha256 values in its header and the gate recomputes them. A stale oracle does not fail: it
passes the wrong thing, and the next person fixes the build to match it. So the gate refuses on
any mismatch and says which of the three moved (font, corpus, or the reference body itself).
There is no default dump path: give --dump FILE or --run --repo DIR, or the gate refuses.

Positions where the font adjusts nothing are judged too, as the group "no adjustment": a build
that moves such a glyph has added an adjustment the font does not have, which is as wrong as
missing one. Where HarfBuzz and the font disagree the gate refuses to judge the build, unless the
build also disagrees with HarfBuzz there, in which case the position is reported as disputed and
fails the gate.

--prove-fixtures mutates one side of the fixtures at a time (the font, the corpus, the reference
body, the header) and checks that the gate refuses and names that side: the fixture check has to
be able to fail, or it is decoration.

--prove runs the gate against mutations of a known-good build and prints, for each one, what the
gate must say and what it said: every group removed in turn, a 10 unit (0.64 px) shift at one
position of each group, a 4 unit (0.26 px) shift that must NOT be reported, a shift where the font
adjusts nothing, a HarfBuzz disagreement, and a changed glyph id. A green table means nothing if
these rows are not green.

Usage: arabic_font_gate.py [--font FONT.ttf] [--ref tests/arabic_hb/hb_reference_64px.txt]
                           [--dump DUMP] [--group NAME] [--verbose] [--prove] [--run]
                           [--repo DIR] [--program FILE]
"""
import sys
from fontTools.ttLib import TTFont

TOL_PX = 0.5
GROUP_OF_TYPE = {1: 'SinglePos', 2: 'PairPos', 3: 'CursivePos', 4: 'MarkBasePos',
                 5: 'MarkLigPos', 6: 'MarkMarkPos', 7: 'ChainContextPos', 8: 'ChainContextPos'}
NOGROUP = 'no adjustment'
ORDER = ['PairPos', 'ChainContextPos', 'CursivePos', 'MarkBasePos', 'MarkMarkPos', 'SinglePos',
         'MarkLigPos', NOGROUP]


def arg(name, default):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def load_positions(path, tagged):
    """G/P lines. Both files carry the gid on the P line; the sequence comes from there, because
    the reference drops a glyph from the P line on a couple of strings (25, 26) and so does the
    build, identically."""
    G, P = {}, {}
    for line in open(path, encoding='utf8').read().split('\n'):
        if line.startswith('G '):
            q = line.split()
            G[int(q[1])] = [int(x) for x in q[2:] if x]
        elif line.startswith('P '):
            q = line.split()
            if tagged:
                P[int(q[1])] = [tuple(int(v) for v in t.split(':')) for t in q[2:] if t]
            else:
                n = [int(x) for x in q[2:] if x]
                P[int(q[1])] = [tuple(n[i:i + 3]) for i in range(0, len(n) - 2, 3)]
    return G, P


def sha256_file(path):
    import hashlib
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def read_reference(path):
    """The reference's header fields and the sha256 of its body (the G/P lines only, so the header
    can be rewritten without touching the body's hash)."""
    import hashlib
    head, body = [], []
    for line in open(path, encoding='utf8').read().split('\n'):
        if line.startswith('#'):
            if not body: head.append(line)
        elif line.strip():
            body.append(line)
    fields = {}
    for line in head:
        q = line.lstrip('#').split()
        if len(q) >= 2 and q[0] in ('font-sha256', 'corpus-sha256', 'body-sha256'):
            fields[q[0]] = q[1]
    return fields, hashlib.sha256(('\n'.join(body) + '\n').encode('utf8')).hexdigest(), head


def fixtures(font_path, ref_path, corpus_path):
    """Do the font, the corpus and the reference belong to each other? Returns (ok, lines).

    Each answer names the side that moved, because the fix is different for each: a replaced font
    fixture means regenerate the reference, an edited reference body means restore it, a changed
    corpus means both are stale."""
    fields, body_sha, head = read_reference(ref_path)
    fsha = sha256_file(font_path)
    csha = sha256_file(corpus_path) if corpus_path and __import__('os').path.exists(corpus_path) else None
    out = []
    if not fields:
        out.append('the reference declares nothing: %s has no font-sha256/corpus-sha256/body-sha256 '
                   'header, so there is no way to know which font and corpus it was generated from. '
                   'Regenerate it: python3 tools/gen_arabic_hb_ref.py > tests/arabic_hb/hb_reference_64px.txt'
                   % ref_path)
        return False, out
    bad = []
    if 'font-sha256' not in fields:
        bad.append('no font-sha256 line: the reference does not say which font it came from')
    elif fields['font-sha256'] != fsha:
        bad.append('FONT AND REFERENCE DO NOT MATCH\n'
                   '        the font        %s\n'
                   '                        sha256 %s\n'
                   '        the reference   %s\n'
                   '                        was generated from font sha256 %s\n'
                   '        the corpus is %s, so the two have diverged on the font side: either the font\n'
                   '        fixture was replaced or the reference was copied from another font.\n'
                   '        Regenerate the reference from the font that is committed.'
                   % (font_path, fsha, ref_path, fields['font-sha256'],
                      'unchanged' if (csha is None or csha == fields.get('corpus-sha256'))
                      else 'ALSO CHANGED, so the reference is stale for two reasons'))
    if 'corpus-sha256' not in fields:
        bad.append('no corpus-sha256 line: the reference does not say which corpus text it came from')
    elif csha is not None and fields['corpus-sha256'] != csha:
        bad.append('CORPUS AND REFERENCE DO NOT MATCH\n'
                   '        the corpus      %s\n'
                   '                        sha256 %s\n'
                   '        the reference   was generated from corpus sha256 %s\n'
                   '        the string indices and the glyph sequences moved with it. Regenerate.'
                   % (corpus_path, csha, fields['corpus-sha256']))
    if 'body-sha256' not in fields:
        bad.append('no body-sha256 line: nothing says the G/P lines are the ones the generator wrote')
    elif fields['body-sha256'] != body_sha:
        bad.append('THE REFERENCE BODY WAS EDITED AFTER GENERATION\n'
                   '        its G/P lines hash to %s\n'
                   '        the header declares   %s\n'
                   '        A hand-edited oracle is the one thing this file must never be: regenerate it.'
                   % (body_sha, fields['body-sha256']))
    if bad:
        out.extend(bad)
        return False, out
    out.append('font      %s\n          sha256 %s  (matches the reference)' % (font_path, fsha))
    if csha:
        out.append('corpus    %s\n          sha256 %s  (matches the reference)' % (corpus_path, csha))
    out.append('reference %s\n          generated from font %s and corpus %s, body %s'
               % (ref_path, fields['font-sha256'][:12], fields['corpus-sha256'][:12],
                  fields['body-sha256'][:12]))
    return True, out


class Font:
    def __init__(self, path):
        self.f = TTFont(path)
        self.order = self.f.getGlyphOrder()
        self.gpos = self.f['GPOS'].table
        self.upem = self.f['head'].unitsPerEm
        self.hmtx = self.f['hmtx']
        # GDEF is optional in the format: a font with no glyph classes is legal, and so is a
        # GDEF with no GlyphClassDef. Reading it unconditionally made the gate refuse a
        # perfectly valid fixture font before it judged anything.
        gdef = self.f['GDEF'].table if 'GDEF' in self.f else None
        gcd = getattr(gdef, 'GlyphClassDef', None) if gdef is not None else None
        self.cls = gcd.classDefs if gcd is not None else {}
        self.lookups = self.gpos.LookupList.Lookup
        self.feature_of = {}
        for rec in self.gpos.FeatureList.FeatureRecord:
            for li in rec.Feature.LookupListIndex:
                self.feature_of.setdefault(li, set()).add(rec.FeatureTag)
        # mark filtering sets live in GDEF, not in GPOS: the GDEF 1.2 header field at +12 points
        # at MarkGlyphSetsDef. Reading them off the GPOS table silently yields none and makes
        # every UseMarkFilteringSet lookup behave as if it had no filter.
        self.rev_cmap = {}
        for cp, name in self.f.getBestCmap().items():
            self.rev_cmap.setdefault(self.order.index(name), set()).add(cp)
        self.paragraph = {}          # string index -> 'L' or 'R', filled from the corpus text
        mgs = getattr(gdef, 'MarkGlyphSetsDef', None) if gdef is not None else None
        self.mark_sets = [set(c.glyphs) for c in mgs.Coverage] if mgs else []

    def name(self, gid):
        return self.order[gid]

    def direction(self, gid, default='R'):
        """'L' for a glyph the font maps to a digit or a Latin letter, 'R' for anything else, and
        `default` for a glyph the cmap does not name (a shaped form or a ligature, which belongs
        to the run it came from). The class comes from the font's own cmap, not from HarfBuzz: a
        digit run is the one place a line is laid out left to right inside an RTL paragraph, and
        it is the class of the glyph that says so."""
        import unicodedata
        cps = self.rev_cmap.get(gid)
        if not cps: return default
        return 'L' if any(unicodedata.bidirectional(chr(c)) in ('L', 'EN', 'AN') for c in cps) else 'R'

    def label(self, li, via=None):
        """How a lookup names itself in a report: index, type, and the feature it serves."""
        lk = self.lookups[li]
        t = GROUP_OF_TYPE.get(unwrap(lk.SubTable[0]).LookupType, '?') if lk.SubTable else '?'
        tags = ','.join(sorted(self.feature_of.get(li, ())))
        if not tags and via is not None:      # a nested lookup is reached through its parent
            tags = ','.join(sorted(self.feature_of.get(via, ()))) or '-'
        tags = tags or '-'
        return 'L%d %s[%s]' % (li, t, tags) + (' via L%d' % via if via is not None else '')

    def is_mark(self, gid):
        return self.cls.get(self.order[gid], 0) == 3

    def skipped(self, gid, lk):
        fl, c = lk.LookupFlag, self.cls.get(self.order[gid], 0)
        if fl & 0x0002 and c == 1: return True
        if fl & 0x0004 and c == 2: return True
        if fl & 0x0008 and c == 3: return True
        if fl & 0x0010 and c == 3:
            if lk.MarkFilteringSet >= len(self.mark_sets): return True
            if self.order[gid] not in self.mark_sets[lk.MarkFilteringSet]: return True
        return False

    def next_from(self, gids, i, lk):
        while i < len(gids) and self.skipped(gids[i], lk):
            i += 1
        return i

    def prev_from(self, gids, i, lk):
        while i >= 0 and self.skipped(gids[i], lk):
            i -= 1
        return i


def unwrap(st):
    while st.LookupType == 9:
        st = st.ExtSubTable
    return st


def values(v):
    if v is None: return {}
    return {k: getattr(v, k, 0) for k in ('XPlacement', 'YPlacement', 'XAdvance', 'YAdvance')
            if getattr(v, k, 0)}


def anchor(a):
    return None if a is None else (a.XCoordinate, a.YCoordinate)


def pair_record(st, A, B):
    if A not in st.Coverage.glyphs: return None
    if st.Format == 1:
        for pv in st.PairSet[st.Coverage.glyphs.index(A)].PairValueRecord:
            if pv.SecondGlyph == B:
                return values(pv.Value1), values(pv.Value2)
        return None
    c1 = st.ClassDef1.classDefs.get(A, 0)
    c2 = st.ClassDef2.classDefs.get(B, 0)
    r = st.Class1Record[c1].Class2Record[c2]
    return values(r.Value1), values(r.Value2)


def single_record(st, A):
    if A not in st.Coverage.glyphs: return None
    if st.Format == 1: return values(st.Value)
    return values(st.Value[st.Coverage.glyphs.index(A)])


def mark_record(st, mark_name, base_name):
    """MarkBasePos / MarkMarkPos: the (dx, dy) that moves the mark pen off the base pen."""
    if st.LookupType == 4:
        if mark_name not in st.MarkCoverage.glyphs or base_name not in st.BaseCoverage.glyphs:
            return None
        mi = st.MarkCoverage.glyphs.index(mark_name)
        bi = st.BaseCoverage.glyphs.index(base_name)
        mrec = st.MarkArray.MarkRecord[mi]
        anchors = st.BaseArray.BaseRecord[bi].BaseAnchor
    else:
        if mark_name not in st.Mark1Coverage.glyphs or base_name not in st.Mark2Coverage.glyphs:
            return None
        mi = st.Mark1Coverage.glyphs.index(mark_name)
        bi = st.Mark2Coverage.glyphs.index(base_name)
        mrec = st.Mark1Array.MarkRecord[mi]
        anchors = st.Mark2Array.Mark2Record[bi].Mark2Anchor
    if anchors is None or mrec.Class >= len(anchors): return None
    a, m = anchor(anchors[mrec.Class]), anchor(mrec.MarkAnchor)
    if a is None or m is None: return None
    return a[0] - m[0], a[1] - m[1]


def analyse(font, gids, skip=(), string_index=None):
    """Walk the font's GPOS over this glyph sequence and build the layout it asks for."""
    n = len(gids)
    adv = [font.hmtx[font.name(g)][0] for g in gids]
    xadv = [0] * n
    xpl = [0] * n
    ypl = [0] * n
    groups = [set() for _ in range(n)]
    mark = {}          # mark index -> (base index, dx, dy, group, lookup)
    cursive = {}       # child index -> (parent index, exit anchor, entry anchor)
    events = []
    contrib = [[] for _ in range(n)]   # position -> the lookups that adjust it, and how
    for li in sorted(font.feature_of):
        lk = font.lookups[li]
        for st0 in lk.SubTable:
            st = unwrap(st0)
            t = st.LookupType
            g = GROUP_OF_TYPE.get(t, 'type%d' % t)
            if g in skip: continue
            if t == 2:
                for i in range(n):
                    if i != font.next_from(gids, i, lk): continue
                    j = font.next_from(gids, i + 1, lk)
                    if j >= n: continue
                    rec = pair_record(st, font.name(gids[i]), font.name(gids[j]))
                    if not rec: continue
                    v1, v2 = rec
                    if not (v1 or v2): continue
                    xadv[i] += v1.get('XAdvance', 0); xpl[i] += v1.get('XPlacement', 0)
                    ypl[i] += v1.get('YPlacement', 0)
                    xadv[j] += v2.get('XAdvance', 0); xpl[j] += v2.get('XPlacement', 0)
                    ypl[j] += v2.get('YPlacement', 0)
                    contrib[i].append((li, None)); contrib[j].append((li, None))
                    groups[i].add(g); groups[j].add(g)
                    events.append((i, g, li, font.name(gids[i]) + '+' + font.name(gids[j]), v1, v2))
            elif t == 1:
                for i in range(n):
                    if i != font.next_from(gids, i, lk): continue
                    v = single_record(st, font.name(gids[i]))
                    if not v: continue
                    xadv[i] += v.get('XAdvance', 0); xpl[i] += v.get('XPlacement', 0)
                    ypl[i] += v.get('YPlacement', 0)
                    contrib[i].append((li, None))
                    groups[i].add(g)
                    events.append((i, g, li, font.name(gids[i]), v, {}))
            elif t == 3:
                for i in range(n):
                    if i != font.next_from(gids, i, lk): continue
                    j = font.next_from(gids, i + 1, lk)
                    if j >= n: continue
                    nm = [font.name(gids[i]), font.name(gids[j])]
                    if nm[0] not in st.Coverage.glyphs or nm[1] not in st.Coverage.glyphs: continue
                    ex = anchor(st.EntryExitRecord[st.Coverage.glyphs.index(nm[0])].ExitAnchor)
                    en = anchor(st.EntryExitRecord[st.Coverage.glyphs.index(nm[1])].EntryAnchor)
                    if ex is None or en is None: continue
                    cursive[j] = (i, ex, en)
                    contrib[j].append((li, None))
                    groups[j].add(g)
                    events.append((j, g, li, nm[0] + '|' + nm[1], ex, en))
            elif t in (4, 6):
                mcov = (st.MarkCoverage if t == 4 else st.Mark1Coverage).glyphs
                for i in range(n):
                    nm = font.name(gids[i])
                    if nm not in mcov or font.skipped(gids[i], lk): continue
                    # a base mark lookup looks back past marks to the base glyph; a mark-mark
                    # lookup takes the previous mark in the stack
                    if t == 4:
                        # a base mark lookup adds IgnoreMarks to its own props: it looks back
                        # past marks to the base glyph
                        b = i - 1
                        while b >= 0 and (font.is_mark(gids[b]) or font.skipped(gids[b], lk)):
                            b -= 1
                    else:
                        # mark on mark: the previous glyph the lookup's own filter keeps; it has
                        # to be a mark in Mark2Coverage, so a base in between ends the search
                        b = font.prev_from(gids, i - 1, lk)
                    if b < 0: continue
                    rec = mark_record(st, nm, font.name(gids[b]))
                    if not rec: continue
                    dx, dy = rec
                    mark[i] = (b, dx, dy, g, li)     # later lookups override, as HarfBuzz does
                    contrib[i].append((li, None))
                    groups[i].add(g)
                    events.append((i, g, li, font.name(gids[b]) + '+' + nm, dx, dy))
            elif t in (7, 8) and getattr(st, 'Format', 0) == 3:
                bt = [set(c.glyphs) for c in st.BacktrackCoverage]
                inp = [set(c.glyphs) for c in st.InputCoverage]
                la = [set(c.glyphs) for c in st.LookAheadCoverage]
                names = [font.name(x) for x in gids]
                for i in range(n):
                    if i != font.next_from(gids, i, lk): continue
                    if names[i] not in inp[0]: continue
                    ok, j = True, i
                    for k in range(1, len(inp)):
                        j = font.next_from(gids, j + 1, lk)
                        if j >= n or names[j] not in inp[k]: ok = False; break
                    if not ok: continue
                    b = i
                    for k in range(len(bt)):
                        b = font.prev_from(gids, b - 1, lk)
                        if b < 0 or names[b] not in bt[k]: ok = False; break
                    if not ok: continue
                    a = j
                    for k in range(len(la)):
                        a = font.next_from(gids, a + 1, lk)
                        if a >= n or names[a] not in la[k]: ok = False; break
                    if not ok: continue
                    for rec in st.PosLookupRecord:
                        tgt = i + rec.SequenceIndex
                        if tgt >= n: continue
                        for s2 in font.lookups[rec.LookupListIndex].SubTable:
                            s2 = unwrap(s2)
                            if s2.LookupType != 1: continue
                            v = single_record(s2, font.name(gids[tgt]))
                            if not v: continue
                            xadv[tgt] += v.get('XAdvance', 0); xpl[tgt] += v.get('XPlacement', 0)
                            ypl[tgt] += v.get('YPlacement', 0)
                            contrib[tgt].append((rec.LookupListIndex, li))
                            groups[tgt].add(g)
                            events.append((tgt, g, li, font.name(gids[tgt]),
                                           v, {'nested': rec.LookupListIndex}))
    # the layout the font asks for: runs of one direction, placed from the line's right edge
    # (RTL paragraph) or its left edge (a whole line of Latin), each run internally in its own
    # direction. A digit run is the case that matters: it is laid out left to right inside an
    # RTL line, so a single cumulative pass in logical order puts it backwards.
    para = font.paragraph.get(string_index, 'R') if string_index is not None else 'R'
    d = []
    for k, g in enumerate(gids):
        d.append(font.direction(g, default=(d[-1] if d else para)))
    runs = []
    if n and para == 'L':
        runs = [(0, n, 'L')]                    # a Latin line starts at the left edge
    elif n:
        a = 0
        for k in range(1, n + 1):
            if k == n or d[k] != d[a]:
                runs.append((a, k, d[a])); a = k
    x = [0] * n
    y = [0] * n
    right = 0
    for a, b, dr in runs:
        w = sum(adv[k] + xadv[k] for k in range(a, b))
        left = 0 if (dr == 'L' and para == 'L') else right - w
        cum = 0
        for k in range(a, b):
            if dr == 'L':
                x[k] = left + cum + xpl[k]
                cum += adv[k] + xadv[k]
            else:
                cum += adv[k] + xadv[k]
                x[k] = right - cum + xpl[k]
            y[k] = -ypl[k]
        right = left
    for k in sorted(mark):
        b, dx, dy = mark[k][0], mark[k][1], mark[k][2]
        x[k] = x[b] + dx
        y[k] = y[b] - dy              # font y is up, the dump's y is down
    for k in sorted(cursive):
        par, ex, en = cursive[k]
        if par == k - 1:
            x[k] = x[par] + ex[0] - en[0]
    # y, the other way round: HarfBuzz holds the END of a cursive chain and moves the glyphs before
    # it. The RightToLeft lookup flag makes the earlier glyph the child that carries the offset, so
    # walking a chain from its end is the flag-set reading and walking it from its start is the
    # flag-unset one. On a single pair the two are the same relation; on a chain they differ by a
    # translation of the whole chain, which a relative anchor test cannot see. This face sets the
    # flag on its only cursive lookup, and both HarfBuzz's output and our build put the offset on
    # the parent.
    for k in sorted(cursive, reverse=True):
        par, ex, en = cursive[k]
        if par == k - 1:
            y[par] = y[k] - en[1] + ex[1]
    return dict(adv=adv, xadv=xadv, xpl=xpl, x=x, y=y, groups=groups, mark=mark,
                cursive=cursive, events=events, runs=runs, contrib=contrib)


def check(font, ref_p, our_p, want=None):
    """Compare one build against the font, position by position.

    The font model gives an absolute x for every glyph, so the test is on the change in the error
    series, r[k] = build x - font x: a failure is a change in r between neighbours (or a nonzero r
    at the start of a line). That localizes a missing adjustment to the glyph that should have
    carried it instead of spilling it over every glyph after, which comparing absolute positions
    directly would do.
    """
    u = lambda v: v * font.upem / (64 * 256)          # dump 1/256 px -> font units
    TOL = TOL_PX * font.upem / 64                     # the repo's 0.5 px, in font units
    def sources(a, k):
        """The lookups that adjust this position or the one before it: a step in the error
        series at k comes from an adjustment at k or at k-1, so the report can name it."""
        out = []
        for kk in ([k - 1, k] if k else [k]):
            for li, via in a['contrib'][kk]:
                lab = font.label(li, via)
                if lab not in out: out.append(lab)
        return out

    per_lookup = {}
    stats, fails, unverified = {}, {}, {}
    seq_bad, ybad, disputed, checked = [], [], [], 0
    chains = 0          # cursive links whose child is itself a parent: a chain, not a single pair
    cursive_skipped = []   # (string, child, parent): a cursive pair the anchor test cannot see
    for i in sorted(ref_p):
        if i not in our_p: continue
        ref_gids = [t[0] for t in ref_p[i]]
        our_gids = [t[0] for t in our_p[i]]
        if ref_gids != our_gids:
            seq_bad.append(i)
            continue
        a = analyse(font, our_gids, string_index=i)
        n = len(ref_gids)
        hb, ours = ref_p[i], our_p[i]
        r = [u(ours[k][1]) - a['x'][k] for k in range(n)]
        rh = [hb[k][1] - a['x'][k] for k in range(n)]
        for k in range(n):
            checked += 1
            if k in a['cursive']:
                par, ex, en = a['cursive'][k]
                if par != k - 1:
                    # The anchor test joins a glyph to the one before it, so a pair whose parent is
                    # not the previous glyph is not judged here. Dropping it silently made a corpus
                    # with none of them indistinguishable from a model that lost them: it is
                    # counted, printed even when zero, and it turns the verdict into "not judged".
                    cursive_skipped.append((i, k, par))
                    continue
                def meet(pos, conv):
                    return (conv(pos[par][1]) + ex[0], -conv(pos[par][2]) + ex[1],
                            conv(pos[k][1]) + en[0], -conv(pos[k][2]) + en[1])
                oax, oay, obx, oby = meet(ours, u)
                hax, hay, hbx, hby = meet(hb, lambda v: v)
                g = 'CursivePos'
                s = stats.setdefault(g, [0, 0, 0]); s[0] += 1
                if abs(hax - hbx) > TOL or abs(hay - hby) > TOL:
                    agrees = abs(oax - hax) <= TOL and abs(oay - hay) <= TOL
                    unverified.setdefault(g, []).append(
                        (i, k, 'HB anchors do not meet: (%.1f,%.1f) vs (%.1f,%.1f); %s'
                         % (hax, hay, hbx, hby,
                            'build agrees with HB' if agrees else 'BUILD DIFFERS FROM HB TOO')))
                    if not agrees: disputed.append((i, k, g))
                    continue
                if abs(oax - obx) <= TOL and abs(oay - oby) <= TOL:
                    s[1] += 1
                else:
                    s[2] += 1
                    # the anchors are what is wrong here, so name the cursive lookup and not a
                    # pair adjustment that happens to sit on the glyph before it
                    src = [x for x in sources(a, k) if 'CursivePos' in x] or sources(a, k)
                    fails.setdefault(g, []).append(
                        (i, k, 'anchors miss by (%.1f,%.1f) u: ours (%.1f,%.1f)/(%.1f,%.1f), '
                               'exit(%s) %s entry(%s) %s%s'
                         % (oax - obx, oay - oby, oax, oay, obx, oby,
                            font.name(our_gids[par]), ex, font.name(our_gids[k]), en,
                            ('  from ' + '; '.join(src)) if src else '')))
                    per_lookup.setdefault((g, src[0] if src else '?'), []).append((i, k, oax - obx))
                continue
            d = r[k] if k == 0 else r[k] - r[k - 1]
            dh = rh[k] if k == 0 else rh[k] - rh[k - 1]
            groups = set(a['groups'][k]) | (set(a['groups'][k - 1]) if k else set())
            if not groups: groups = {NOGROUP}
            for g in sorted(groups):
                if want and g != want: continue
                s = stats.setdefault(g, [0, 0, 0]); s[0] += 1
                if abs(dh) > TOL:
                    agrees = abs(d - dh) <= TOL
                    unverified.setdefault(g, []).append(
                        (i, k, 'font step %.1f u, HB %.1f u; %s'
                         % ((a['x'][k] - a['x'][k - 1]) if k else a['x'][k],
                            (hb[k][1] - hb[k - 1][1]) if k else hb[k][1],
                            'build agrees with HB' if agrees else 'BUILD DIFFERS FROM HB TOO')))
                    if not agrees: disputed.append((i, k, g))
                    continue
                if abs(d) <= TOL:
                    s[1] += 1
                else:
                    s[2] += 1
                    src = sources(a, k)
                    fails.setdefault(g, []).append(
                        (i, k, 'error changes by %+.1f u here (font step %.1f, build step %.1f; '
                               'xadv %+d, xplace %+d/%+d, adv %d%s)%s'
                         % (d, (a['x'][k] - a['x'][k - 1]) if k else a['x'][k],
                            (u(ours[k][1]) - u(ours[k - 1][1])) if k else u(ours[k][1]),
                            a['xadv'][k], a['xpl'][k], a['xpl'][k - 1] if k else 0, a['adv'][k],
                            ', mark dx %+d' % a['mark'][k][1] if k in a['mark'] else '',
                            ('  from ' + '; '.join(src)) if src else '')))
                    per_lookup.setdefault((g, src[0] if src else '?'), []).append((i, k, d))
        parents = {v[0] for v in a['cursive'].values()}
        chains += sum(1 for k in a['cursive'] if k in parents)
        for k in range(n):
            # cursive positions are judged here too: the anchor test above is translation
            # invariant, so on its own it passes a chain placed anywhere vertically.
            if abs(a['y'][k]) <= TOL: continue
            our_y = u(ours[k][2])
            if abs(our_y - a['y'][k]) <= TOL: continue
            gs = sorted(a['groups'][k]) or [NOGROUP]
            ybad.append((i, k, gs, round(a['y'][k], 1), round(our_y, 1)))
            for g in gs:                      # a group that misses a y offset does not match
                if want and g != want: continue
                s2 = stats.setdefault(g, [0, 0, 0]); s2[0] += 1; s2[2] += 1
                fails.setdefault(g, []).append(
                    (i, k, 'y: font %+.1f u, build %+.1f u' % (a['y'][k], our_y)))
    return dict(stats=stats, fails=fails, unverified=unverified, seq_bad=seq_bad,
                ybad=ybad, disputed=disputed, checked=checked, u=u, per_lookup=per_lookup,
                cursive_skipped=cursive_skipped, chains=chains)


def synth_dump(font, our_p, skip=()):
    """The layout the font asks for, written back out as a dump: the build the gate must pass."""
    k_units = 64 * 256 / font.upem
    out = {}
    for i in sorted(our_p):
        gids = [t[0] for t in our_p[i]]
        a = analyse(font, gids, skip, string_index=i)
        x, y = a['x'], a['y']
        out[i] = [(gids[k], int(round(x[k] * k_units)), int(round(y[k] * k_units)))
                  for k in range(len(gids))]
    return out


def prove_fixtures(font_path, ref_path, corpus_path):
    """Prove the fixture check can fail, one mutation per side, and that it names that side."""
    import os, shutil, tempfile
    tmp = tempfile.mkdtemp(prefix='gate-fixtures-')
    rows = []

    def case(what, expect, font=None, ref=None, corpus=None):
        ok, lines = fixtures(font or font_path, ref or ref_path,
                             corpus if corpus is not None else corpus_path)
        text = '\n'.join(lines)
        got = 'refused' if not ok else 'accepted'
        if ok: rows.append((what, expect, 'accepted', False))
        else: rows.append((what, expect, text.split('\n')[0][:44], expect in text))

    ok, lines = fixtures(font_path, ref_path, corpus_path)
    rows.append(('unchanged fixtures', 'accepted, nothing to say',
                 'accepted' if ok else 'REFUSED: ' + '\n'.join(lines)[:40], ok))

    f2 = os.path.join(tmp, 'font.ttf')
    open(f2, 'wb').write(open(font_path, 'rb').read() + b'\0')
    case('the font replaced', 'FONT AND REFERENCE DO NOT MATCH', font=f2)

    if corpus_path:
        c2 = os.path.join(tmp, 'corpus.ruu')
        open(c2, 'wb').write(open(corpus_path, 'rb').read() + b'// edited\n')
        case('the corpus edited', 'CORPUS AND REFERENCE DO NOT MATCH', corpus=c2)

    body = [l for l in open(ref_path, encoding='utf8').read().split('\n') if not l.startswith('#')]
    r2 = os.path.join(tmp, 'body.txt')
    open(r2, 'w', encoding='utf8').write(
        '\n'.join(l for l in open(ref_path, encoding='utf8').read().split('\n')
                  if l.startswith('#')) + '\n' + '\n'.join(
            ['G 0 1 2 3'] + body[1:]) + '\n')
    case('the reference body edited', 'THE REFERENCE BODY WAS EDITED AFTER GENERATION', ref=r2)

    r3 = os.path.join(tmp, 'nohead.txt')
    open(r3, 'w', encoding='utf8').write('\n'.join(body) + '\n')
    case('the header stripped', 'declares nothing', ref=r3)

    r4 = os.path.join(tmp, 'nobody.txt')
    open(r4, 'w', encoding='utf8').write('\n'.join(
        l for l in open(ref_path, encoding='utf8').read().split('\n')
        if not l.startswith('# body-sha256')) + '\n')
    case('the body-sha line removed', 'no body-sha256 line', ref=r4)

    shutil.rmtree(tmp, ignore_errors=True)
    print('answer: the GATE: line is the verdict; the "proof:" line below it shows the gate can fail and is not a result')
    print('fixture check: %-28s %-46s %-46s %s' % ('mutation', 'the gate must', 'what it did', 'ok'))
    good = True
    for what, expect, got, okrow in rows:
        good = good and okrow
        print('               %-28s %-46s %-46s %s' % (what, expect, got, 'yes' if okrow else 'NO'))
    return good


def prove(font, ref_p, our_p):
    """Prove the gate can see each thing it claims to judge, and cannot see things it should not."""
    rows = []
    base = synth_dump(font, our_p)
    if not base:
        print('proof: the dump has no strings, nothing to mutate')
        return False
    tot = lambda r: sum(v[2] for v in r['stats'].values())
    r = check(font, ref_p, base)
    rows.append(('baseline', 'a build laid out from the font', 'no position failures, no y offsets',
                 'fail %d, y %d, disputed %d' % (tot(r), len(r['ybad']), len(r['disputed'])),
                 tot(r) == 0 and not r['ybad']))
    pos_of, nogroup = {}, []
    for i in sorted(base):
        a = analyse(font, [t[0] for t in base[i]], string_index=i)
        for k, gs in enumerate(a['groups']):
            for g in gs: pos_of.setdefault(g, []).append((i, k))
        for k in range(1, len(base[i])):
            if not a['groups'][k] and not a['groups'][k - 1]: nogroup.append((i, k))
    units = lambda v: int(round(v * 64 * 256 / font.upem))
    # The negative control for the RightToLeft half of the cursive flag: put the y offset back on
    # the child, which is the reading HarfBuzz does not take on a font whose cursive lookup sets
    # the flag, and the gate must see it. Without this row a change that reverted the model to the
    # flag-unset branch would come back green, because the anchor test alone is translation
    # invariant and cannot tell the two placements apart.
    old, touched = {}, 0
    for i in sorted(base):
        gids = [t[0] for t in base[i]]
        a = analyse(font, gids, string_index=i)
        row = [list(t) for t in base[i]]
        for k in sorted(a['cursive']):
            par, ex, en = a['cursive'][k]
            if par != k - 1: continue
            dy = a['y'][k] - a['y'][par]
            if abs(dy) <= 1e-9: continue
            row[par][2] = units(0.0)
            row[k][2] = units(dy)
            touched += 1
        old[i] = [tuple(t) for t in row]
    if touched:
        ro = check(font, ref_p, old)
        rows.append(('cursive y on the child', '%d pairs, the flag-unset reading' % touched,
                     'a y failure in CursivePos', 'y %d, fail %d' % (len(ro['ybad']), tot(ro)),
                     len(ro['ybad']) >= 1))
    else:
        rows.append(('cursive y on the child', 'no pair with a non-zero dy here',
                     'nothing to see', 'skipped', True))

    def shifted(dump, i, k, d):
        m = {j: list(v) for j, v in dump.items()}
        gid, x, y = m[i][k]
        m[i][k] = (gid, x + units(d), y)
        return m

    for g in [g for g in ORDER if g != NOGROUP]:
        if g not in pos_of:
            rows.append(('remove %s' % g, 'the font never applies it in this corpus',
                         'nothing to see', 'skipped', True))
            continue
        by = {k: v[2] for k, v in check(font, ref_p, synth_dump(font, our_p, skip={g}))['stats'].items() if v[2]}
        top = max(by.values()) if by else 0
        rows.append(('remove %s' % g, '%d positions the font adjusts through it' % len(pos_of[g]),
                     'loudest in %s (attached marks spill, ties allowed)' % g, str(by),
                     by.get(g, 0) > 0 and by.get(g, 0) == top))
    for g in [g for g in ORDER if g in pos_of]:
        i, k = pos_of[g][0]
        st = check(font, ref_p, shifted(base, i, k, 10))['stats']
        rows.append(('shift 10 u at one %s position' % g, 'string %d glyph %d, 0.64 px' % (i, k),
                     'a failure in %s' % g, '%d' % st.get(g, [0, 0, 0])[2],
                     st.get(g, [0, 0, 0])[2] >= 1))
    i, k = pos_of['PairPos'][0]
    r = check(font, ref_p, shifted(base, i, k, 4))
    rows.append(('shift 4 u at the same position', '0.26 px, under the 0.5 px rule',
                 'no failure anywhere', 'fail %d' % tot(r), tot(r) == 0))
    if nogroup:
        i, k = nogroup[0]
        st = check(font, ref_p, shifted(base, i, k, 10))['stats']
        rows.append(('shift 10 u where the font adjusts nothing', 'string %d glyph %d' % (i, k),
                     'a failure in "%s"' % NOGROUP, '%d' % st.get(NOGROUP, [0, 0, 0])[2],
                     st.get(NOGROUP, [0, 0, 0])[2] >= 1))
    for i in sorted(base):
        a = analyse(font, [t[0] for t in base[i]], string_index=i)
        ltr = [r for r in a['runs'] if r[2] == 'L' and r[1] - r[0] >= 2]
        if not ltr or font.paragraph.get(i, 'R') != 'R': continue
        a0, b0, _ = ltr[0]
        m = {j: list(v) for j, v in base.items()}
        seg = [m[i][k][1:] for k in range(a0, b0)][::-1]      # positions only, glyph ids stay
        for k, (px_, py_) in zip(range(a0, b0), seg): m[i][k] = (m[i][k][0], px_, py_)
        st = check(font, ref_p, m)['stats']
        rows.append(('reverse a digit run', 'string %d glyphs %d-%d, the #38/#39 bug'
                     % (i, a0, b0 - 1), 'a failure in "%s"' % NOGROUP,
                     '%d' % st.get(NOGROUP, [0, 0, 0])[2], st.get(NOGROUP, [0, 0, 0])[2] >= 1))
        break
    i, k = pos_of['PairPos'][0]
    ref2 = {j: list(v) for j, v in ref_p.items()}
    gid, x, y = ref2[i][k]
    ref2[i][k] = (gid, x + 20, y)
    r = check(font, ref2, base)
    unv = sum(len(v) for v in r['unverified'].values())
    rows.append(('HarfBuzz moved 20 u at one position', 'string %d glyph %d' % (i, k),
                 'unjudged, not blamed on the build',
                 'unverified %d, PairPos fails %d' % (unv, r['stats'].get('PairPos', [0, 0, 0])[2]),
                 unv >= 1 and r['stats'].get('PairPos', [0, 0, 0])[2] == 0))
    m = {j: list(v) for j, v in base.items()}
    j = sorted(m)[0]
    gid, x, y = m[j][1]
    m[j][1] = (gid + 1, x, y)
    r = check(font, ref_p, m)
    rows.append(('one glyph id changed', 'string %d glyph 1' % j,
                 'reported as a sequence difference', '%d' % len(r['seq_bad']),
                 len(r['seq_bad']) == 1))
    print('%-42s %-44s %-40s %-26s %s' % ('mutation', 'what it does', 'the gate must', 'what it did', 'ok'))
    for name, what, must, did, ok in rows:
        print('%-42s %-44s %-40s %-26s %s' % (name, what, must, did, 'yes' if ok else 'NO'))
    bad = [r for r in rows if not r[4]]
    print('')
    print('PROOF: %s' % ('every mutation was seen where it belongs' if not bad
                         else '%d mutations not seen as expected' % len(bad)))
    return not bad


def main():
    import os
    repo = arg('--repo', None)
    if '--run' in sys.argv and not repo:
        print('refused: --run needs --repo DIR, the repo root to build')
        print('GATE: REFUSED - nothing was judged')
        return 3
    font_path = arg('--font', None) or (
        repo + '/examples/kit-demo-ar/amiri_subset.ttf' if repo else None)
    ref_path = arg('--ref', None) or (
        repo + '/tests/arabic_hb/hb_reference_64px.txt' if repo else None)
    if not font_path or not ref_path:
        print('refused: give --font FONT.ttf and --ref REFERENCE.txt, or --repo DIR')
        print('GATE: REFUSED - nothing was judged')
        return 3
    for what, path in (('font', font_path), ('reference', ref_path)):
        if not os.path.exists(path):
            print('refused: %s not found: %s' % (what, path))
            print('GATE: REFUSED - nothing was judged')
            return 3
    # the corpus is needed twice: for each string's paragraph direction, and to check that the
    # reference was generated from it
    repo_root = repo
    if not repo_root:
        r = os.path.abspath(ref_path)
        tail = os.path.join('tests', 'arabic_hb', 'hb_reference_64px.txt')
        if r.endswith(tail): repo_root = r[:-len(tail)].rstrip(os.sep)
    cpath = os.path.join(repo_root, 'examples', 'kit-demo-ar', 'corpus_data.ruu') if repo_root else ''
    if not (cpath and os.path.exists(cpath)): cpath = None
    ok, lines = fixtures(font_path, ref_path, cpath)
    for l in lines: print(l)
    if not ok:
        print('')
        print('GATE: REFUSED - fixtures inconsistent, nothing was judged')
        return 3
    print('')
    font = Font(font_path)
    ref_g, ref_p = load_positions(ref_path, True)
    # paragraph direction per string, from the corpus text: layout_rtl is called with level 1 for
    # every string except the Latin ones, and a line's direction decides where its runs start.
    # The run classes themselves come from the font's cmap, not from this.
    if cpath:
        import re as _re, unicodedata as _ud
        strings = _re.findall(r'v\.push\("(.*)"\);', open(cpath, encoding='utf8').read())
        def _para(t):
            cl = [_ud.bidirectional(ch) for ch in t]
            return 'L' if any(c == 'L' for c in cl) and not any(c in ('R', 'AL') for c in cl) else 'R'
        font.paragraph = {k: _para(t) for k, t in enumerate(strings)}
    else:
        print('note: corpus text not found; every string is treated as an RTL paragraph')
    dump_path = arg('--dump', None)
    if '--run' in sys.argv:
        import subprocess
        prog = arg('--program', 'examples/kit-demo-ar/arabicpos.ruu')
        out = subprocess.run(['node', 'bin/ruu.js', 'run', prog], cwd=repo,
                             capture_output=True, text=True, timeout=1200)
        if out.returncode != 0:
            print('the build failed (exit %d):\n%s' % (out.returncode, out.stderr[-2000:]))
            return 1
        # --dump with --run names where the fresh dump is written. Without this the path was fixed
        # at /tmp/arabic_gate_dump.out, so a caller that built with --run and then asked --prove for
        # its own dump path handed the gate a file that was never written: CI did exactly that, and
        # the proof step died on the missing file instead of showing a mutation table.
        dump_path = dump_path or '/tmp/arabic_gate_dump.out'
        open(dump_path, 'w').write(out.stdout)
        print('build     %s %s -> %s' % (repo, prog, dump_path))
    if not dump_path:
        print('refused: give --dump DUMP or --run --repo DIR. There is no default build: a gate that')
        print('         falls back to a remembered dump judges a build nobody just made.')
        print('GATE: REFUSED - no build dump given, nothing was judged')
        return 3
    our_g, our_p = load_positions(dump_path, False)
    res = check(font, ref_p, our_p, arg('--group', None))
    print('font      %s  (upem %d)' % (font_path, font.upem))
    print('build     %s' % dump_path)
    print('glyph sequences differing from the reference: %d%s'
          % (len(res['seq_bad']), (' ' + str(res['seq_bad'][:8]) + '...') if res['seq_bad'] else ''))
    print('positions judged: %d' % res['checked'])
    print('cursive pairs skipped, parent not previous: %d' % len(res['cursive_skipped']))
    for r in res['cursive_skipped'][:20]:
        print('   string %-4d glyph %-3d parent %-3d not judged' % r)
    print('')
    stats, fails, unverified = res['stats'], res['fails'], res['unverified']
    print('%-15s %9s %9s %9s  %s' % ('group', 'positions', 'match', 'fail', 'verdict'))
    seen = [g for g in ORDER if g in stats] + [g for g in sorted(stats) if g not in ORDER]
    total_fail = 0
    for g in seen:
        s = stats[g]
        total_fail += s[2]
        print('%-15s %9d %9d %9d  %s' % (g, s[0], s[1], s[2],
                                         'matches the font' if s[2] == 0 else 'DOES NOT MATCH'))
    print('')
    for g in seen:
        rows = fails.get(g, [])
        if not rows: continue
        print('%s: %d positions off the font' % (g, len(rows)))
        for r in rows[:40]:
            print('   string %-4d glyph %-3d %s' % r)
        if len(rows) > 40: print('   ... %d more' % (len(rows) - 40))
        print('')
    fixture_bad, fixture_chains = False, 0
    if '--chain-fixture' in sys.argv:
        import importlib.util as _ilu
        _spec = _ilu.spec_from_file_location(
            'arabic_cursive_chain',
            os.path.join(os.path.dirname(os.path.abspath(__file__)), 'arabic_cursive_chain.py'))
        _chain = _ilu.module_from_spec(_spec)
        _spec.loader.exec_module(_chain)
        _ok, fixture_chains, _worst, _rows = _chain.check(
            gate_module=sys.modules[__name__], quiet=True)
        print('cursive chain fixture: %s (%d glyphs both child and parent, worst |model - HarfBuzz| '
              '%.1f units)' % ('matches HarfBuzz' if _ok else 'DOES NOT MATCH HarfBuzz',
                               fixture_chains, _worst))
        fixture_bad = not _ok
    chains = fixture_chains or res.get('chains', 0)
    print('cursive chains exercised: %d%s'
          % (chains, '' if chains else '  (0: the CursivePos row judges single pairs only)'))
    print('')
    pl = res.get('per_lookup') or {}
    if pl:
        print('by lookup, which one carries each failure:')
        for key in sorted(pl, key=lambda t: (ORDER.index(t[0]) if t[0] in ORDER else 9,
                                             -len(pl[t]))):
            g, lab = key
            rows = pl[key]
            where = ', '.join('%d/%d' % (i, k) for i, k, _ in rows[:6]) + (
                ' ...' if len(rows) > 6 else '')
            print('   %-14s %-30s %3d positions  %s' % (g, lab, len(rows), where))
        print('')
    unv = sum(len(v) for v in unverified.values())
    if unv:
        print('positions the gate cannot judge (HarfBuzz disagrees with the font model): %d' % unv)
        for g in seen:
            for r in unverified.get(g, [])[:12]:
                print('   %-14s string %-4d glyph %-3d %s' % ((g,) + r))
        print('')
    if res['disputed']:
        print('POSITIONS WHERE THE BUILD AND HARFBUZZ BOTH LEAVE THE FONT: %d' % len(res['disputed']))
        for r in res['disputed'][:20]:
            print('   %-14s string %-4d glyph %-3d' % (r[2], r[0], r[1]))
        print('')
    ybad = res['ybad']
    if ybad:
        print('y offsets off the font: %d' % len(ybad))
        for r in ybad[:20]:
            print('   string %-4d glyph %-3d %-22s font %+.1f u, build %+.1f u' % r)
        print('')
    elif '--verbose' in sys.argv:
        print('y offsets: every glyph the font moves matches')
    if '--selftest' in sys.argv:
        # one baseline path for the gate: synth_dump is what --prove's baseline row uses too, so
        # the two can never disagree about what a font-laid-out build looks like
        synth = synth_dump(font, our_p)
        sres = check(font, ref_p, synth, arg('--group', None))
        sfail = sum(v[2] for v in sres['stats'].values())
        print('SELFTEST: a build laid out from the font itself gives %d position failures, '
              '%d unverified, %d y offsets -> %s'
              % (sfail, sum(len(v) for v in sres['unverified'].values()), len(sres['ybad']),
                 'gate can be satisfied' if sfail == 0 and not sres['ybad'] else 'GATE IS BROKEN'))
        print('')
        if sfail or sres['ybad']: return 1
    code = 1
    if total_fail == 0 and not res['seq_bad'] and not ybad and not res['disputed']:
        print('GATE: PASS - every lookup group matches the font' +
              (' (%d positions unverified, build agrees with HB there)' % unv if unv else ''))
        code = 0 if unv == 0 else 2
        if '--require-chains' in sys.argv and chains == 0:
            print('GATE: no cursive chain in this run, so the CursivePos row judged single pairs')
            print('      only; --require-chains was given, so this is not a pass.')
            code = 2
        if res['cursive_skipped'] and code == 0:
            # Exit 2 is the gate's own word for "these positions are not judged". An unbounded
            # exclusion has to be a red job, not a green one: a pass over a subset is not a pass.
            print('GATE: %d cursive pairs were not judged, so this is a pass over a subset'
                  % len(res['cursive_skipped']))
            code = 2
    else:
        print('GATE: FAIL - %d position failures, %d sequence differences, %d y offsets, '
              '%d disputed positions'
              % (total_fail, len(res['seq_bad']), len(ybad), len(res['disputed'])))
    if fixture_bad:
        print('GATE: the cursive chain fixture does not match HarfBuzz: the model places a chain')
        print('      on the wrong end, which a relative anchor test cannot see.')
        code = 1
    if '--prove-fixtures' in sys.argv:
        print('')
        if not prove_fixtures(font_path, ref_path, cpath): code = 1
    if '--prove' in sys.argv:
        print('')
        print('proof: mutating the font\'s own layout over the glyph sequences in %s' % dump_path)
        if not prove(font, ref_p, our_p): code = 1
    return code


if __name__ == '__main__':
    sys.exit(main())
