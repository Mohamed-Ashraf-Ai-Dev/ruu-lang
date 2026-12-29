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
import { spawnSync } from 'node:child_process';
import { interp, built, tmp, clean, ROOT } from './_fourway.js';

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

// THE COUNTER CASE, because a leak and a correct rendering are the same text. dcf2fa80 stopped the
// field blocks from leaking and left the aggregate argument temporary behind - 1.00 block a call,
// 8 B a field - and its own test could not see either, so reverting it would have kept this file
// green. Two claims here: the interpreter and llvm print the same number of characters, and the live
// block total does NOT move between 2,000 and 4,000 calls. The second is the one that names a leak:
// one block a call is 2,000 more blocks at the larger size, and the counter is the source of truth the
// program under test cannot change.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(ROOT, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};

test('to_string of a struct literal costs no block per call: the live total does not move between 2,000 and 4,000', () => {
  const so = shim();
  let first = null;
  for (const n of [2000, 4000]) {
    const file = join(import.meta.dirname, `struct_tostring_braces/tostring_loop_${n}.ruu`);
    const want = interp(file);
    assert.equal(want.status, 0, `interpreter ${n}: ${(want.err ?? '').trim()}`);
    const out = join(dir, `loop-${n}`);
    const b = spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `llvm build ${n}: ${b.stdout}${b.stderr}`);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `llvm run ${n}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, want.out, `${n} calls: llvm renders what the interpreter renders`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `no counter line at ${n}: ${r.stderr}`);
    assert.equal(Number(m[1]), 1, `${n} calls: only the runtime arena is live - one block a call would be ${n} more`);
    if (first === null) first = m[1]; else assert.equal(m[1], first, 'the live total must not grow with the call count');
  }
});
