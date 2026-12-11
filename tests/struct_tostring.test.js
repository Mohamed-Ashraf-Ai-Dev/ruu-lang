// `to_string` on a struct, which docs/REFERENCE.md states at 932 and nothing asserted.
//
// The doc's line is: "`to_string` on a struct prints `Name { field: value, ... }`". Nothing in the
// suite compared a struct's rendering to that shape - the existing uses of `to_string(<struct>)`
// print it and check the program did not crash, which passes for any format at all. This asserts the
// format, including the two things the one-line rule implies but does not spell out: a nested struct
// renders the same way inside the outer one, and a `string` field prints its characters with no
// quotes around them (`name: Mona`, not `name: "Mona"`), because the rule says `value` and a string's
// `to_string` is its characters.
//
// The expectation is written from the rule and the fixture's values, not read back from a run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, runInterp } from '../tools/indep/run.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ruu-struct-render-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const FIXTURE = join(root, 'tests/struct_render/tostring.ruu');

// The four lines the fixture prints, from the rule at 932 and the values written into the fixture.
const INNER = 'Inner { b: 2, s: x }';
const EXPECTED = [
  `Outer { a: 1, name: Mona, inner: ${INNER}, flag: true }`,
  INNER,
  'true',              // `==` on two structs compares structurally (933), so equal literals are equal
  `[${INNER}]`,        // a Vec renders its elements in brackets, each by its own to_string
].join('\n') + '\n';

test('a struct renders as `Name { field: value, ... }` on all four backends', () => {
  const interp = runInterp(FIXTURE, dir, 60000);
  assert.equal(interp.status, 0, `interpreter: ${(interp.stderr ?? '').toString().trim()}`);
  assert.equal((interp.stdout ?? '').toString(), EXPECTED, 'the interpreter renders the doc shape');

  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = build(FIXTURE, backend, dir, 120000);
    assert.ok(b.ok, `${backend} build: ${(b.build?.stderr ?? '').toString().trim().split('\n')[0]}`);
    assert.equal((b.run.stdout ?? '').toString(), EXPECTED, `${backend} renders the doc shape`);
    assert.equal(b.run.status, 0, `${backend} exited ${b.run.status}: ${(b.run.stderr ?? '').toString().trim()}`);
  }
});
