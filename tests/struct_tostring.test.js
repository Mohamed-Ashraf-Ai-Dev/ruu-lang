// `to_string` on a struct, which docs/REFERENCE.md states at 932 and nothing asserted.
//
// The doc's line is: "`to_string` on a struct prints `Name { field: value, ... }`". Nothing in the
// suite compared a struct's rendering to that shape - the existing uses of `to_string(<struct>)`
// print it and check the program did not crash, which passes for any format at all. This asserts the
// format, including the two things the one-line rule implies but does not spell out: a nested struct
// renders the same way inside the outer one, and a `string` field prints its characters with no
// quotes around them (`name: Mona`), because the rule says `value` and a string's `to_string` is its
// characters.
//
// The expectation is written from the rule and the fixture's values, not read back from a run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const FIXTURE = join(import.meta.dirname, 'struct_render/tostring.ruu');

const INNER = 'Inner { b: 2, s: x }';
const EXPECTED = [
  `Outer { a: 1, name: Mona, inner: ${INNER}, flag: true }`,
  INNER,
  'true',        // `==` on two structs compares structurally (933), so equal literals are equal
  `[${INNER}]`,  // a Vec renders its elements in brackets, each by its own to_string
].join('\n') + '\n';

test('a struct renders as `Name { field: value, ... }` on all four backends', () => {
  const i = interp(FIXTURE);
  assert.equal(i.status, 0, `interpreter: ${(i.err ?? '').trim()}`);
  assert.equal(i.out, EXPECTED, 'the interpreter renders the doc shape');

  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = built(FIXTURE, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${(b.err ?? '').trim().split('\n')[0]}`);
    assert.equal(b.out, EXPECTED, `${backend} renders the doc shape`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${(b.err ?? '').trim()}`);
  }
});
