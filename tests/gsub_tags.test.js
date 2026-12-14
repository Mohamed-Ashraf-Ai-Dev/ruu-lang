import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Every OpenType tag in gsub.ruu is a hand-written int64. A wrong one does not fail loudly: the
// feature or script it names is simply never found, so the shaper does exactly what it did before and
// the symptom is a feature that "does not work". That is how TAG_CALT was written as 1667329652,
// which spells c a n t, and cost an afternoon of looking at the shaper instead of the constant.
//
// This decodes every TAG_ constant back into four ASCII characters and compares it to the name in the
// constant, so a typo is a failing test rather than a silent no-op. It covers constants added later
// without being edited: anything named TAG_XXXX is checked against XXXX.
const root = new URL('..', import.meta.url).pathname;
const src = readFileSync(join(root, 'compiler/stdruu/gsub.ruu'), 'utf8');

const found = [...src.matchAll(/const\s+TAG_([A-Za-z0-9]{4})\s*:\s*int64\s*=\s*(\d+)\s*;/g)];

test('every TAG_ constant in gsub.ruu spells its own name', () => {
  assert.ok(found.length >= 8, `expected the gsub tag constants, found ${found.length}`);
  const bad = [];
  for (const [, name, dec] of found) {
    const v = Number(dec);
    const chars = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
      .map((c) => String.fromCharCode(c)).join('');
    if (chars.toLowerCase() !== name.toLowerCase()) bad.push(`TAG_${name} = ${v} spells "${chars}"`);
  }
  assert.deepEqual(bad, [], bad.join('; '));
});

test('the tags this file relies on are all present', () => {
  const names = found.map(([, n]) => n.toUpperCase()).sort();
  for (const want of ['ARAB', 'CALT', 'DFLT', 'RLIG', 'LIGA', 'MARK', 'RTLM', 'CCMP'])
    assert.ok(names.includes(want), `TAG_${want} is missing from gsub.ruu`);
});
