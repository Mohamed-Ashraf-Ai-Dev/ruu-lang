// THE SELECTOR'S THREE CASES, AND WHAT EACH ONE PROVES.
//
// Lane selection omits a lane when no test in it reads a changed file. That is only safe if the
// selector can be shown to fail when it is wrong, so each case below fails on a different wrong
// selector - and the mutations that produce those failures are recorded here rather than described:
//
//   case 1  a change touching a file a lane's test reads SELECTS that lane
//           mutation that reds it: skip the lane whose test reads the file
//   case 2  changing the read-map CHANGES the answer
//           mutation that reds it: ignore the map and return a fixed answer
//   case 3  a change no test reads SELECTS EVERY LANE
//           mutation that reds it: return [] when nothing matches
//
// Case 3 is the one that matters most: "the map knows nothing about this change" is not evidence
// that the change is safe, so the selector's empty answer is every lane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectLanes, readMap, testFiles } from '../tools/lane-select.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// A map and a partition written here rather than read from the tree, so each case fails for its own
// reason and not because a real test file moved.
const map = new Map([
  ['alpha.test.js', new Set(['docs/GUIDE.md'])],
  ['beta.test.js', new Set(['compiler/backend/llvm.js'])],
  ['gamma.test.js', new Set(['.github/workflows/ci.yml'])],
  ['delta.test.js', new Set([])],
]);
const lanes = [['alpha.test.js', 'delta.test.js'], ['beta.test.js'], ['gamma.test.js', 'alpha.test.js']];

test('case 1: a change to a file a lane reads selects that lane', () => {
  // docs/GUIDE.md is read by alpha, which is in lanes 0 and 2 - so both must be selected, and the
  // compiler lane must not be.
  assert.deepEqual(selectLanes({ changed: ['docs/GUIDE.md'], lanes, map }), [0, 2]);
  // The compiler file is read by beta, which is in lane 1 only.
  assert.deepEqual(selectLanes({ changed: ['compiler/backend/llvm.js'], lanes, map }), [1]);
});

test('case 2: the answer comes from the map, so changing the map changes the answer', () => {
  const before = selectLanes({ changed: ['compiler/backend/llvm.js'], lanes, map });
  const mutated = new Map(map);
  mutated.set('beta.test.js', new Set([])); // the same change, but no lane reads it now
  const after = selectLanes({ changed: ['compiler/backend/llvm.js'], lanes, map: mutated });
  assert.deepEqual(before, [1], `the unmutated map selects the compiler lane, got ${JSON.stringify(before)}`);
  assert.deepEqual(after, [0, 1, 2], `with the read removed the answer must be every lane, got ${JSON.stringify(after)}`);
});

test('case 3: a change nothing reads selects every lane, never none', () => {
  const all = selectLanes({ changed: ['tools/never-mentioned-anywhere.mjs'], lanes, map });
  assert.deepEqual(all, [0, 1, 2], `an unmatched change must run every lane, got ${JSON.stringify(all)}`);
  // And the same for a change that names nothing at all - a caller with an empty list is a caller
  // that does not know what changed, which is not a reason to run nothing.
  assert.deepEqual(selectLanes({ changed: [], lanes, map }), [0, 1, 2]);
});

test('case 5: a lane list written with the tests/ prefix gives the same answer as bare names', () => {
  // tools/test-lanes.mjs --lane N --list prints `tests/foo.test.js`, while the read-map is keyed on
  // the bare filename. Before the normalisation every lookup missed, so EVERY change answered every
  // lane - a selector that never selects, which reads as "the map does not help" rather than as a
  // bug. Mutation that reds this case: make `bare` the identity function.
  const prefixed = lanes.map((l) => l.map((t) => `tests/${t}`));
  assert.deepEqual(selectLanes({ changed: ['docs/GUIDE.md'], lanes: prefixed, map }), [0, 2]);
  assert.deepEqual(selectLanes({ changed: ['compiler/backend/llvm.js'], lanes: prefixed, map }), [1]);
});

test('case 6: a change to a test file selects the lane that runs it', () => {
  // The map knows which tests READ a path; it cannot know which lane RUNS the changed file. A change
  // to gamma.test.js must select the lane holding it, and must not select a lane that does not.
  // Mutation that reds this case: drop the "changed file is itself a test in the pool" loop.
  assert.deepEqual(selectLanes({ changed: ['tests/gamma.test.js'], lanes, map }), [2]);
  assert.deepEqual(selectLanes({ changed: ['gamma.test.js'], lanes, map }), [2]);
  // And a changed test that is NOT in the pool is still an unknown change, so every lane runs.
  assert.deepEqual(selectLanes({ changed: ['tests/not_in_the_pool.test.js'], lanes, map }), [0, 1, 2]);
});

test('the real tree: every lane that owns a test reading the changed file is selected', () => {
  // The map built from the tree, not from a fixture. docs/QUICKSTART.md is the docs file the most
  // tests name literally, so it is the case with more than one reader.
  const files = testFiles(ROOT);
  const real = readMap(ROOT, files);
  const target = 'docs/QUICKSTART.md';
  const readers = files.filter((f) => (real.get(f) ?? new Set()).has(target));
  assert.ok(readers.length > 1, `expected more than one test to read ${target}, found ${readers.length}`);
  // Spread the readers across four lanes the way the gate does, then require every lane holding one.
  const four = [[], [], [], []];
  readers.forEach((f, i) => four[i % 4].push(f));
  const got = selectLanes({ changed: [target], lanes: four, map: real });
  const want = four.map((l, i) => (l.length ? i : -1)).filter((i) => i >= 0);
  // The property is "never omit a lane that holds a reader". Selecting MORE lanes than that is the
  // safe default and is allowed - an exact equality here would fail the day a change touches a file
  // that is also mentioned as a basename somewhere, and the failure would read as a selector bug.
  for (const i of want) {
    assert.ok(got.includes(i), `lane ${i} holds a test that reads ${target} and was not selected: got ${JSON.stringify(got)}`);
  }
  assert.ok(got.length > 0, `a change to ${target} selected no lane at all`);
});
