// gdef_mark_set_has must read MarkGlyphSetsDef at GDEF+12, not at GDEF+8.
//
// GDEF 1.2 header: majorVersion@0, minorVersion@2, glyphClassDef@4, attachList@6, ligCaretList@8,
// markAttachClassDef@10, markGlyphSetsDef@12. Reading +8 gives ligCaretList, which is 0 in a font
// that has no caret list - Scheherazade New is one - so every mark looked like it was outside every
// filtering set and every lookup using one (LookupFlag 0x0010) ignored its marks. Amiri has a
// nonzero ligCaretList, so the same bug read a caret list as a mark set there and nothing failed:
// the font that could not exercise it was the font we shipped.
//
// Found by shaping a candidate face: the shadda-kasra ligature (lookup 25, type 4, flag 16, mark set
// 3) never applied. With this fix Scheherazade New goes from 12 mismatched strings out of 360 to 7 -
// the five this class accounted for now match - and the 360 strings on Amiri are byte-identical
// before and after, which is the property that made the bug invisible.
//
// The probe builds its GDEF by hand, in two variants (ligCaretList 0 and ligCaretList nonzero), for a
// reason worth writing down: a fixture that depends on a face DRIFTS WHEN THE FACE CHANGES, and it
// drifts toward passing, so nobody notices. A hand-built header can only be wrong in ways the spec
// names, and it fails loudly when the parser changes.
//
// Two false starts are recorded here because each cost an hour and neither is guessable from the spec
// at a glance:
//   - the coverage offsets inside MarkGlyphSetsDef are Offset32, not Offset16. Written as 16-bit the
//     fixture decodes as a huge offset and every query answers false, which looks exactly like the bug.
//   - gdef_mark_set_has returns false for gdef == 0, so the fixture carries a 4-byte prefix and calls
//     it with offset 4. At offset 0 the test passes for the wrong reason and proves nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const root = new URL('..', import.meta.url).pathname;
if (!ZIG) {
  throw new Error('the GDEF mark-set test needs RUU_ZIG (the zig compiler); it is unset');
}

let cache = null;
function probe() {
  if (cache) return cache;
  const d = mkdtempSync(join(tmpdir(), 'ruu-gdef-'));
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/kit/gdef_markset.ruu')],
    { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8' });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const rows = new Map();
  for (const line of b.stdout.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length === 4 && p[0] === 'flat' || p.length === 4 && p[0] === 'caret') {
      rows.set(p[0], { in42: p[1] === 'gid42=true', out43: p[2] === 'gid43=true', set1: p[3] === 'set1=true' });
    }
  }
  cache = rows;
  return cache;
}

test('markGlyphSetsDef is read at GDEF+12 whether or not the font has a caret list', () => {
  const rows = probe();
  for (const tag of ['flat', 'caret']) {
    const r = rows.get(tag);
    assert.ok(r, 'no probe row for ' + tag);
    assert.equal(r.in42, true,
      tag + ': glyph 42 is in mark set 0 and was not found - markGlyphSetsDef is being read at the ' +
      'wrong header offset, so lookups with LookupFlag 0x0010 ignore their marks');
  }
});

test('a glyph outside the set, and a set index past the count, are still reported absent', () => {
  const rows = probe();
  for (const tag of ['flat', 'caret']) {
    const r = rows.get(tag);
    assert.equal(r.out43, false, tag + ': glyph 43 is not in mark set 0');
    assert.equal(r.set1, false, tag + ': there is no mark set 1');
  }
});
