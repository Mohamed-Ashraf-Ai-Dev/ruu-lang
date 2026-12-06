// docs/STDLIB-GAPS.md states a count next to each module and a total in its header. A count in a
// document nobody recounts drifts (the header said 360 and net 14 while the registry test pinned 368
// and STDLIB.md said net 17), so every number is derived here from the registry and from the Ruu
// sources, and the document has to match. Counting rules are the file's own: `reg.define(` natives,
// top-level `pub fn` (column 0) in compiler/stdruu/*.ruu, internal `::_` names left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRegistry, MODULES } from '../std/registry.js';

const doc = readFileSync(new URL('../docs/STDLIB-GAPS.md', import.meta.url), 'utf8');
const reg = createRegistry({ out: () => {}, err: () => {}, readStdin: () => null });
const names = reg.names().filter((n) => !n.startsWith('wasm::') && !n.includes('::_'));
const count = (prefix) => names.filter((n) => n.startsWith(`${prefix}::`)).length;
const ruuFns = (f) => (readFileSync(new URL(`../compiler/stdruu/${f}.ruu`, import.meta.url), 'utf8').match(/^pub fn /gm) ?? []).length;
// The document's module name, and the registry prefix it stands for.
const PREFIX = { image: 'img', sqlite: 'sql' };

test('the header total and module count are the registry numbers', () => {
  const m = doc.match(/Last inventory: (\d+) functions across (\d+) `std\/` modules/);
  assert.ok(m, 'the header line is missing');
  assert.equal(Number(m[1]), names.length, 'functions in the header');
  assert.equal(Number(m[2]), MODULES.filter((x) => x !== './wasm.js').length, 'modules in the header');
});

test('every "name (N)" in the gap lists is the registry count for that module', () => {
  const found = [...doc.matchAll(/\*\*([a-z]+) \((\d+)\)/g)];
  const seen = new Map();
  for (const [, mod, n] of found) {
    if (['colls', 'iter'].includes(mod)) continue;
    seen.set(mod, Number(n));
  }
  assert.ok(seen.size >= 19, `only ${seen.size} module counts found: the pattern drifted from the document`);
  const wrong = [...seen].filter(([mod, n]) => n !== count(PREFIX[mod] ?? mod)).map(([mod, n]) => `${mod}: document ${n}, registry ${count(PREFIX[mod] ?? mod)}`);
  assert.deepEqual(wrong, [], 'counts in STDLIB-GAPS.md that are not the registry numbers');
});

test('the Ruu module counts (colls, iter) are the pub fn counts of their files', () => {
  for (const mod of ['colls', 'iter']) {
    const m = doc.match(new RegExp(`\`${mod}\` \\((\\d+)\\)`));
    assert.ok(m, `${mod} count missing`);
    assert.equal(Number(m[1]), ruuFns(mod), `${mod} in STDLIB-GAPS.md`);
  }
});
