// THE LENGTH IS PART OF AN ARRAY'S TYPE, AND THE CHECKER HAS TO BELIEVE IT.
//
// fits() had `if (to.k === 'array' && from.k === 'array') return this.fits(from.elem, to.elem);`
// which answered the WHOLE question - length and element equality included - with "the elements
// fit". ty.assignable above it already refused a mismatched pair, so this line replaced a right
// answer with a wrong one, at every acceptance site: return, let, struct field, assignment and
// call argument. The length is the only thing an array type carries that a Vec does not, and the
// one place it is consumed is index()'s E0218 - so the bound check certified an index against a
// length the value did not have.
//
// Each case below is a program that checked clean before the fix and must be refused now, with the
// two lengths named. The controls at the end are the programs the same line was carrying, and they
// have to keep compiling, or the fix over-reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-array-len-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function check(src, name) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [cli, 'check', file], { encoding: 'utf8', cwd: root });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const CASES = [
  ['a [int32;3] bound to a [int32;5]', `fn main() {
  let a: [int32; 3] = [1, 2, 3];
  let b: [int32; 5] = a;
  print(to_string(b[0]));
}
`, '[int32; 5]', '[int32; 3]'],
  ['a 3-element array passed to a function that reads its fifth element', `fn take5(v: [int32; 5]) -> int32 { return v[4]; }
fn main() {
  let a: [int32; 3] = [1, 2, 3];
  print(to_string(take5(a)));
}
`, '[int32; 5]', '[int32; 3]'],
  ['a return of three elements from a function declared to return five', `fn five() -> [int32; 5] { return [1, 2, 3]; }
fn main() { print(to_string(five()[0])); }
`, '[int32; 5]', '[int32; 3]'],
  ['a struct field of four elements built with two', `struct S { a: [int32; 4] }
fn main() {
  let s = S { a: [1, 2] };
  print(to_string(s.a[0]));
}
`, '[int32; 4]', '[int32; 2]'],
  ['a literal of three bound to a declared length of two (the false refusal)', `fn main() {
  let a: [int32; 2] = [1, 2, 3];
  print(to_string(a[2]));
}
`, '[int32; 2]', '[int32; 3]'],
];

for (const [what, src, want, got] of CASES) {
  test(`refused: ${what}`, () => {
    const r = check(src, what.replace(/\W+/g, '-').slice(0, 40));
    assert.notEqual(r.status, 0, `must be refused, and the checker accepted it: ${what}`);
    assert.match(r.out, /E0200/, r.out);
    // The message has to name both lengths, because "expected [int32; 5], found [int32; 3]" is the
    // sentence that tells a person which side to change.
    assert.ok(r.out.includes(want), `the refusal must name the expected length ${want}: ${r.out}`);
    assert.ok(r.out.includes(got), `the refusal must name the found length ${got}: ${r.out}`);
  });
}

// The false refusal the same line caused: the binding was ACCEPTED with three elements in a
// two-element type, and the index that worked was then refused with E0218. The refusal has to
// arrive at the binding now, which is the only place that can explain it.
test('the false refusal is gone: the mismatch is reported at the binding, not at the index', () => {
  const r = check(`fn main() {
  let a: [int32; 2] = [1, 2, 3];
  print(to_string(a[2]));
}
`, 'false-refusal');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /E0200/, 'the binding is where the mismatch belongs');
  assert.match(r.out, /:2:\d+/, 'the refusal must point at line 2, the binding');
  // E0218 follows as a cascade - the declared type is still [int32; 2], so a[2] is out of bounds -
  // and that is the order that reads right: the type error first, the consequence after. What
  // changed is that E0200 exists at all; before the fix this program was accepted and E0218 was
  // the only diagnostic, on a value the checker had just taken.
  assert.match(r.out, /E0218/, 'the cascade is expected after the type error');
});

// THE CONTROLS: what the same line was carrying has to keep working.
test('control: an exactly-sized array still compiles and still indexes', () => {
  const r = check(`fn main() {
  let a: [int32; 3] = [1, 2, 3];
  print(to_string(a[2]));
}
`, 'control-exact');
  assert.equal(r.status, 0, r.out);
});

test('control: an integer literal array still widens into [int64; n]', () => {
  // This is the element coercion the deleted case was believed to carry. It is carried by the
  // literal typing, not by that line: this program compiles with the line and without it, which is
  // recorded in the commit message rather than asserted here, because a test cannot assert an
  // absence of behaviour.
  const r = check(`fn main() {
  let a: [int64; 2] = [1, 2];
  print(to_string(a[0]));
}
`, 'control-widen');
  assert.equal(r.status, 0, r.out);
});
