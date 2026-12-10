// The model's coverage, and its stated independence from the compiler.
//
// Two claims this file makes checkable. The first is that every rule in the model says where it came
// from: either a docs/REFERENCE.md citation in its own comment, or an explicit UNSPECIFIED with the
// date, because a rule that cites nothing is indistinguishable from one that was read off the
// compiler. The second is that the model does not import the compiler at all: a model that reads its
// rules from the implementation agrees with it by construction and can never catch it being wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genProgram, UNIT_NAMES } from '../tools/indep/gen.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const model = readFileSync(join(root, 'tools/indep/model.mjs'), 'utf8');
const gen = readFileSync(join(root, 'tools/indep/gen.mjs'), 'utf8');

test('every exported rule in the model cites a doc line or is marked UNSPECIFIED with its date', () => {
  const lines = model.split('\n');
  const offenders = [];
  lines.forEach((line, i) => {
    if (!line.startsWith('export ')) return;
    // The comment block immediately above the export, however long it is.
    let j = i - 1;
    const block = [];
    while (j >= 0 && (lines[j].trimStart().startsWith('//') || lines[j].trim() === '')) {
      if (lines[j].trimStart().startsWith('//')) block.unshift(lines[j]);
      else if (block.length) break;
      j--;
    }
    const text = block.join('\n');
    if (!/REFERENCE\.md|docs\//.test(text) && !/UNSPECIFIED/.test(text)) offenders.push(`${i + 1}: ${line.slice(0, 70)}`);
  });
  assert.deepEqual(offenders, [], `these exports say neither where their rule came from nor that it is unspecified:\n  ${offenders.join('\n  ')}`);
});

test('the model and the generator never import the compiler', () => {
  for (const [name, src] of [['model.mjs', model], ['gen.mjs', gen]]) {
    assert.doesNotMatch(src, /from\s+['"][^'"]*compiler\//, `${name} imports the compiler, so it cannot catch the compiler being wrong`);
    assert.doesNotMatch(src, /require\(['"][^'"]*compiler\//, `${name} requires the compiler`);
  }
});

test('every unit in the corpus can be generated and none is dropped, over 200 seeds', () => {
  const drawn = new Set();
  const drops = [];
  for (let s = 1; s <= 200; s++) {
    const p = genProgram(s);
    for (const u of p.units) drawn.add(u.name.split('#')[0]);
    for (const d of p.drops ?? []) drops.push(d.name);
  }
  assert.deepEqual(drops, [], `units dropped while generating: ${drops.join(', ')}`);
  const never = UNIT_NAMES.filter((u) => !drawn.has(u));
  assert.deepEqual(never, [], `units never drawn in 200 seeds: ${never.join(', ')}`);
  assert.equal(drawn.size, UNIT_NAMES.length, `${drawn.size} of ${UNIT_NAMES.length} unit types drawn`);
});
