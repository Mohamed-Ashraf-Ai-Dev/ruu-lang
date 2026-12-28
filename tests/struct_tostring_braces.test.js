// The closing brace of a struct's rendering, asserted as an exact string - including the case a
// conflict can silently decide: `to_string(Z { })` for a struct with NO fields.
//
// Main's 69f19c4e moved the ` }` out of the field loop, because it used to be pushed inside it: a
// zero-field struct's parts list was one element, the loop never ran, and the brace never existed -
// llvm and wasm printed `Z { ` (four characters) where the interpreter and js printed `Z {  }` (six).
// The re-cut of 658 (b99f8014) carried the same fix written differently - brace inside the loop for
// non-empty, plus a zero-field branch for the empty case. The two render identically, so which side
// of the conflict survives is not visible in any number; it is visible here.
//
// The expectation is written from the rule ("Name { field: value, ... }", docs/REFERENCE.md:932) and
// the fixture's values, not read back from a run. The fixture is main's own
// tests/fixtures/std_llvm/tostring_struct_braces.ruu, which existed with no test asserting it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const FIXTURE = join(import.meta.dirname, 'fixtures/std_llvm/tostring_struct_braces.ruu');

// Five lines, from the fixture's five prints: an empty struct is `Z {  }` - the name, one space, and
// the closing ` }` that carries its own leading space, so two spaces sit between the braces and there
// is no trailing one. A field renders as `name: value`, joined by `, `, and a string field prints its
// characters with no quotes.
const EXPECTED = [
  'Z {  }',
  'One { a: 1 }',
  'Two { a: 2, b: x }',
  'Deep { inner: One { a: 3 }, name: n }',
  'Z {  }|Z {  }',
].join('\n') + '\n';

test('a struct closes its brace, and an empty struct renders `Z {  }` on all four backends', () => {
  const i = interp(FIXTURE);
  assert.equal(i.status, 0, `interpreter: ${(i.err ?? '').trim()}`);
  assert.equal(i.out, EXPECTED, 'the interpreter renders the rule, including the empty struct');

  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = built(FIXTURE, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${(b.err ?? '').trim().split('\n')[0]}`);
    assert.equal(b.out, EXPECTED, `${backend} renders the rule, including the empty struct`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${(b.err ?? '').trim()}`);
  }
});
