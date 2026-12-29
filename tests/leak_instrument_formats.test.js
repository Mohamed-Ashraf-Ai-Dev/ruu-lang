// The instruments' report lines are the only thing a reader sees, and a doc that quotes a format the
// binary does not print is worse than no doc: it makes a silent counter look like a clean one. This
// test compares each source's own format prefixes against tools/leak/INSTRUMENTS.md, in both
// directions, so a line cannot be added to a counter without the doc, or dropped from a counter while
// the doc still promises it.
//
// The prefixes are read out of the sources, never retyped here: the string the C file passes to
// printf, and the string the runtime passes to ruus_puts, are the source of truth, and the doc has to
// contain them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const doc = readFileSync(join(root, 'tools/leak/INSTRUMENTS.md'), 'utf8');

// The recognisable head of a report line: its first token, plus the second when that second token
// carries a separator ("LIVE total=", "SITEINSTR lost=") - which is what a reader actually matches on.
function key(lit) {
  const head = String(lit).split('%')[0];
  const toks = head.trim().split(/\s+/);
  const second = toks[1] ?? '';
  return /[=:]$/.test(second) || second === 'TOTAL' ? `${toks[0]} ${second}` : toks[0];
}

function keys(src, re) {
  const out = new Set();
  for (const m of src.matchAll(re)) {
    const k = key(m[1]);
    if (k.trim()) out.add(k);
  }
  return out;
}

const SOURCES = [
  ['tools/leak/mtrack_live.c', /"((?:LIVE)[^"]*)"/g],
  ['tools/leak/mtrack_site.c', /"((?:SITE)[^"]*)"/g],
  ['tools/leak/dfree.c', /"((?:DOUBLE FREE)[^"]*)"/g],
  ['compiler/backend/llvm.js', /ruus_puts\(line, "((?:SITELIVE|SITEINSTR)[^"]*)"/g],
];

const all = new Set();
for (const [file, re] of SOURCES) {
  const found = keys(readFileSync(join(root, file), 'utf8'), re);
  for (const k of found) all.add(k);
  test(`${file} prints only lines INSTRUMENTS.md documents`, () => {
    assert.ok(found.size > 0, `${file} prints at least one report line`);
    for (const k of found) {
      assert.ok(doc.includes(k), `INSTRUMENTS.md quotes '${k}', which ${file} prints`);
    }
  });
}

test('INSTRUMENTS.md quotes no report line that nothing prints', () => {
  const quoted = [...doc.matchAll(/`((?:LIVE|SITE|DOUBLE FREE|SITELIVE|SITEINSTR)[^`]*)`/g)].map((m) => key(m[1]));
  assert.ok(quoted.length >= 4, `the doc quotes the report lines (${quoted.length} found)`);
  for (const q of quoted) {
    assert.ok([...all].some((a) => a.startsWith(q) || q.startsWith(a)),
      `INSTRUMENTS.md quotes '${q}', and some source prints it`);
  }
});
