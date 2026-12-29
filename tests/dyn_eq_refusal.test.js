// ONE PROGRAM, FOUR BACKENDS, ONE ANSWER: `==` ON A TRAIT OBJECT IS REFUSED BY THE CHECKER.
//
// Before this rule the same well-typed program had three behaviours:
//   interpreter  INTERNAL ERROR - "a.$t.every is not a function", exit 1
//   js           false / false   (deepEq has no trait-object branch, so it falls to "never equal")
//   llvm, wasm   true / true     (the fat pointer's second word - the vtable - is what survives)
// and with two different concrete types under the same trait, llvm and wasm printed false / true:
// they compared TYPE IDENTITY and ignored the payload, so two Sq values holding 2 and 5 were equal.
//
// The refusal already existed in llvm.js, in eqSlot() and the optional path - but `&dyn` never
// reaches those: a reference is lowered as a pointer comparison first. A guard on the wrong shape
// is not a guard, and the backend's own rejects list claimed the construct was refused while the
// code answered.
//
// The fix is the checker rule in binResult/isOpaque: one refusal, inherited by every backend because
// every backend checks first. That is why this test asserts the SAME diagnostic from all four
// rather than a behaviour from each - the divergence was the bug.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const zig = process.env.RUU_ZIG;
const skipNative = zig ? false : 'no RUU_ZIG, so the llvm and wasm backends are unavailable';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-dyn-eq-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The fixture as reported, and the second program that proved llvm and wasm were comparing type
// identity rather than values: two DIFFERENT concrete types under one trait.
const SAME_TYPE = `trait Shape { fn area(&self) -> int32; }
struct Sq { s: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }
fn main() {
  let a: &dyn Shape = &Sq { s: 2 };
  let b: &dyn Shape = &Sq { s: 3 };
  let c: &dyn Shape = &Sq { s: 2 };
  print(to_string(a == b));
  print(to_string(a == c));
}
`;

const DIFFERENT_TYPES = `trait Shape { fn area(&self) -> int32; }
struct Sq { s: int32 }
struct Ci { r: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }
impl Shape for Ci { fn area(&self) -> int32 { return 3 * self.r * self.r; } }
fn main() {
  let a: &dyn Shape = &Sq { s: 2 };
  let b: &dyn Shape = &Ci { r: 2 };
  let c: &dyn Shape = &Sq { s: 5 };
  print(to_string(a == b));
  print(to_string(a == c));
}
`;

function run(args, name) {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: root, timeout: 120000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function fixture(src, name) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  return file;
}

const REFUSAL = /error\[E0301\]: a trait object cannot be compared with '=='/;

for (const [label, src, name] of [['two values of one type', SAME_TYPE, 'same'], ['two different concrete types', DIFFERENT_TYPES, 'diff']]) {
  test(`check refuses == on a trait object: ${label}`, () => {
    const file = fixture(src, name);
    const r = run(['check', file], name);
    assert.notEqual(r.status, 0, 'the checker must refuse it');
    assert.match(r.out, REFUSAL, r.out);
    // The interpreter used to turn this into "internal error ... a.$t.every is not a function".
    // A refusal at check time is what makes that crash unreachable rather than fixed.
    assert.doesNotMatch(r.out, /internal error/);
  });

  test(`run refuses it with the same diagnostic, not an internal error: ${label}`, () => {
    const file = fixture(src, `${name}-run`);
    const r = run(['run', file], name);
    assert.notEqual(r.status, 0);
    assert.match(r.out, REFUSAL, r.out);
    assert.doesNotMatch(r.out, /internal error|is not a function/);
  });

  test(`the js backend refuses it with the same diagnostic: ${label}`, () => {
    const file = fixture(src, `${name}-js`);
    const r = run(['build', file, '--backend=js', `--out=${join(dir, `${name}-jsbuild`)}`], name);
    assert.notEqual(r.status, 0, 'js used to answer false/false; it must refuse');
    assert.match(r.out, REFUSAL, r.out);
  });

  test(`llvm and wasm refuse it with the same diagnostic: ${label}`, { skip: skipNative }, () => {
    const file = fixture(src, `${name}-native`);
    for (const backend of ['llvm', 'wasm']) {
      const r = run(['build', file, `--backend=${backend}`, `--out=${join(dir, `${name}-${backend}`)}`], name);
      assert.notEqual(r.status, 0, `${backend} used to print true/true; it must refuse`);
      assert.match(r.out, REFUSAL, `${backend}: ${r.out}`);
    }
  });
}

// The control that keeps the rule from being "refuse everything that mentions a trait": a method
// call through the trait object is how a program is supposed to get a value out of one.
test('control: a trait method on a trait object still compiles and runs', () => {
  const file = fixture(`trait Shape { fn area(&self) -> int32; }
struct Sq { s: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }
fn main() {
  let a: &dyn Shape = &Sq { s: 3 };
  print(to_string(a.area()));
}
`, 'control');
  const r = run(['run', file], 'control');
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trim(), '9');
});
