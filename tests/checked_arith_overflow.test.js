// The 64-bit + - * and unary - are emitted with llvm.s*/u*.with.overflow.i64 and keep the exact-message
// runtime call on the cold edge. The happy path was already covered by the fixture; this is the unhappy
// one: the boundary value must not trap, one past it must trap with the interpreter's own message and
// position, and js, llvm and wasm must all say exactly what the interpreter says.
//
// One case per program, because a trap ends the program.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const CASES = [
  // [label, source, expects trap]
  ['signed add at the boundary', 'let a: int64 = 9223372036854775806; let b: int64 = a + 1; print(to_string(b));', false],
  ['signed add one past', 'let a: int64 = 9223372036854775807; let b: int64 = a + 1; print(to_string(b));', true],
  ['signed sub at the boundary', 'let a: int64 = -9223372036854775806; let b: int64 = a - 1; print(to_string(b));', false],
  ['signed sub one past', 'let a: int64 = -9223372036854775807; let b: int64 = a - 2; print(to_string(b));', true],
  ['signed mul at the boundary', 'let a: int64 = 3037000499; let b: int64 = a * a; print(to_string(b));', false],
  ['signed mul one past', 'let a: int64 = 3037000500; let b: int64 = a * a; print(to_string(b));', true],
  ['signed neg at the boundary', 'let a: int64 = -9223372036854775807; let b: int64 = -a; print(to_string(b));', false],
  ['signed neg one past', 'let a: int64 = -9223372036854775807 - 1; let b: int64 = -a; print(to_string(b));', true],
  ['unsigned add at the boundary', 'let a: uint64 = 18446744073709551614; let b: uint64 = a + 1; print(to_string(b));', false],
  ['unsigned add one past', 'let a: uint64 = 18446744073709551615; let b: uint64 = a + 1; print(to_string(b));', true],
  ['unsigned sub at the boundary', 'let a: uint64 = 1; let b: uint64 = a - 1; print(to_string(b));', false],
  ['unsigned sub one past', 'let a: uint64 = 0; let b: uint64 = a - 1; print(to_string(b));', true],
  ['unsigned mul at the boundary', 'let a: uint64 = 4294967295; let b: uint64 = a * a; print(to_string(b));', false],
  ['unsigned mul one past', 'let a: uint64 = 4294967296; let b: uint64 = a * a; print(to_string(b));', true],
];

const dir = tmp();
test.after(() => clean(dir));

for (const [label, src, traps] of CASES) {
  test(`${label} says what the interpreter says on every backend`, () => {
    const file = join(dir, `c${Math.abs(label.length * 7919 + src.length)}.ruu`);
    writeFileSync(file, `fn main() {\n  ${src}\n}\n`);
    const want = interp(file);
    if (traps) {
      assert.notEqual(want.status, 0, 'the interpreter traps on this one');
      assert.match(want.err, /\[overflow\] integer overflow: /, 'the interpreter names the overflow');
    } else {
      assert.equal(want.status, 0, 'the interpreter does not trap on this one');
      assert.notEqual(want.out.trim(), '', 'and prints the value');
    }
    for (const backend of ['js', 'llvm', 'wasm']) {
      const got = built(file, backend, dir);
      assert.ok(!got.buildFailed, `${backend} builds: ${got.err}`);
      assert.equal(got.status, want.status, `${backend} exits as the interpreter does`);
      assert.equal(got.out, want.out, `${backend} prints what the interpreter prints`);
      if (traps) assert.equal(got.err, want.err, `${backend} traps with the interpreter's exact message`);
    }
  });
}
