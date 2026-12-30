// COVERAGE AS A PROPERTY OF THE COMPILER, NOT OF A LIST SOMEBODY MAINTAINS.
//
// The leak table can only measure shapes somebody wrote down, which is why dcf2fa80 could fix a real
// leak in aggregate formatting - 3.00 blocks / 20.00 B a call down to 1.00 / 16.00 - and move no row:
// no fixture in examples/leak formatted an aggregate at all. "Remember harder next time" is not a
// mechanism. The formatter's own dispatch names the aggregate kinds it handles, so the set is READ OUT
// of compiler/backend/llvm.js on every run, and every kind it names must have a row in
// tools/leak/shapes.mjs. Add an aggregate kind to the formatter and this reds until a row exists;
// delete a kind from the formatter and the entry below goes stale and reds too.
//
// WHAT THIS DOES NOT DO, said plainly because the difference is the whole point: the row list is still
// written by hand and this cannot say what a shape COSTS or whether a row's declaration is honest. It
// closes one hole - a kind of aggregate the language formats and the table has never measured - and it
// is the same move the unrowed-fixture check makes one level down.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from '../tools/leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The kinds the formatter dispatches on, and the rows that measure each one. A kind with no row here
// reds below; a row named here that is not in the table reds too.
const ROWS_BY_KIND = {
  struct: ['tos-struct-one', 'tos-struct-two', 'tos-struct-three'],
  enum: ['tos-enum'],
  tuple: ['tos-tuple'],
  array: ['tos-array'],
  vec: ['tos-container'],
};

// THE KINDS THAT ARE NOT AGGREGATES, with a reason each, so a kind can be in one list or the other and
// nowhere else. A kind added to the formatter tomorrow is in neither and reds - which is the point:
// an allowlist with a reason is auditable, and an omission is not.
const NOT_AGGREGATE = {
  unit: 'renders as "()" from a literal and allocates nothing',
  never: 'a never-typed value is unreachable at run time; the branch exists for the type checker',
  opt: 'the optional branch renders its payload through tosSlot, so a struct inside one is measured by the struct rows',
};

// The formatter: tosSlot dispatches per type kind, tosChain/concatChain build the text, and the
// container case is vecElemOf. The slice starts at tosSlot and ends where the formatter's own helpers
// end, so a `ty.k` test elsewhere in a 17,000-line backend is not mistaken for a formatting branch.
function formatterSource() {
  const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
  const from = src.indexOf('  tosSlot(');
  // The END is vecElemOf's own definition, not its first call: the formatter calls vecElemOf inside
  // its container branch at line 8222, and slicing at the first call cut the slice off before the
  // struct branch and reported three kinds that were not the aggregate ones.
  const to = src.indexOf('\n  vecElemOf(ty) {', from);
  assert.ok(from > 0 && to > from, 'the formatter is not where this test thinks it is: tosSlot and vecElemOf were not found in order, so nothing here is measured');
  return src.slice(from, to);
}

function kindsInFormatter(src) {
  const kinds = new Set();
  for (const m of src.matchAll(/ty\.kind === '([a-z]+)'/g)) kinds.add(m[1]);
  for (const m of src.matchAll(/ty\.k === '([a-z]+)'/g)) if (m[1] !== 'named') kinds.add(m[1]);
  // The container branch is reached through vecElemOf rather than a ty.k test, so it is named here
  // only if the formatter actually calls it.
  if (/vecElemOf\(/.test(src)) kinds.add('vec');
  return kinds;
}

test('every aggregate kind the formatter handles has a row in the leak table', () => {
  const kinds = kindsInFormatter(formatterSource());
  assert.ok(kinds.size >= 5, `the formatter slice named ${kinds.size} aggregate kinds (${[...kinds].join(', ')}), and a slice that finds almost nothing is a test that can only pass: check that tosSlot still dispatches on ty.kind`);
  const missing = [...kinds].filter((k) => !ROWS_BY_KIND[k] && !NOT_AGGREGATE[k]);
  assert.deepEqual(missing, [], `the formatter handles ${missing.join(', ')}, and it is neither measured by a row nor listed as a non-aggregate with a reason. Add a fixture that renders that kind in a loop and a row in tools/leak/shapes.mjs, or say here why it is not an aggregate - the family this test exists for was invisible to the gate for exactly this reason`);
  const both = [...kinds].filter((k) => ROWS_BY_KIND[k] && NOT_AGGREGATE[k]);
  assert.deepEqual(both, [], `${both.join(', ')} is listed as both measured and not-an-aggregate: pick one`);
});

test('every kind this test claims is still a kind the formatter handles', () => {
  const kinds = kindsInFormatter(formatterSource());
  const stale = [...Object.keys(ROWS_BY_KIND), ...Object.keys(NOT_AGGREGATE)].filter((k) => !kinds.has(k));
  assert.deepEqual(stale, [], `this test still lists ${stale.join(', ')}, and the formatter no longer dispatches on it: an entry that outlives its kind is a list nobody re-read`);
});

test('every row this test names exists in the table', () => {
  const have = new Set(SHAPES.map((s) => s.shape));
  const missing = Object.values(ROWS_BY_KIND).flat().filter((r) => !have.has(r));
  assert.deepEqual(missing, [], `the coverage map names rows that are not in tools/leak/shapes.mjs: ${missing.join(', ')}. A row renamed without this file is coverage this test would report and the gate would not measure`);
});
