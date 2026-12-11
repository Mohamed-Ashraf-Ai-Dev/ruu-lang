// A `&dyn Trait` built from a value that carries no run-time type tag: every backend that cannot
// run it must say so at BUILD, at the borrow, and none of them may accept it and then die at run.
//
// The program is legal Ruu. The interpreter runs it and prints `int 7`, and the checker's own
// E0602 for the by-value form tells the user to take a reference instead, so the reference form is
// the shape the language offers. llvm and wasm refuse it as a backend limitation
// (`error[E-BACKEND] ... a trait object from this value is not in the llvm backend yet`), which is
// honest. js used to accept it at build and then fail at run with
// `runtime error [internal] no implementation of 'show' for 'this value'`: a build that said yes and
// a run that said no, which tells a user nothing about which line was wrong.
//
// The positive control in the same file is what separates "refuses the bad one" from "refuses
// everything": a trait object over a struct must still build and run on all four backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const BACKENDS = ['js', 'llvm', 'wasm'];

// The borrow is at line 6, column 22, and that is the position every refusing backend must name.
const PRIM = `trait Show { fn show(&self) -> string; }
impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }

fn main() {
  let n: int32 = 7;
  let d: &dyn Show = &n;
  print(d.show());
}
`;

// The same shape as a call argument: the borrow is at line 6, column 14.
const PRIM_ARG = `trait Show { fn show(&self) -> string; }
impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }
fn take(d: &dyn Show) -> string { return d.show(); }
fn main() {
  let n: int32 = 7;
  print(take(&n));
}
`;

// A struct field declared `&dyn`: the borrow is at line 6, column 23.
const PRIM_FIELD = `trait Show { fn show(&self) -> string; }
impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }
struct Holder { d: &dyn Show }
fn main() {
  let n: int32 = 7;
  let h = Holder { d: &n };
  print(h.d.show());
}
`;

// The control: a trait object over a struct, which every backend supports.
const STRUCT_OK = `trait Show { fn show(&self) -> string; }
struct S { x: int64 }
impl Show for S { fn show(&self) -> string { return "s"; } }
fn take(d: &dyn Show) -> string { return d.show(); }
fn main() {
  let s = S { x: 1 };
  print(take(&s));
}
`;

function file(name, src) {
  const d = tmp();
  const f = join(d, `${name}.ruu`);
  writeFileSync(f, src);
  return { d, f };
}

// A refusal is a BUILD failure that names the position and the backend. An accept followed by a
// run failure is the defect, and it is asserted against explicitly rather than only by exit status,
// because a backend that regresses to accept-then-fail must fail this file, not pass it quietly.
function assertRefused(f, b, d, line, col) {
  const r = built(f, b, d);
  assert.ok(r.buildFailed, `${b} built the program and only failed when it ran it (run exit ${r.status}, stderr ${JSON.stringify(r.err.trim())}); it must refuse at build`);
  assert.match(r.err, /error\[E-BACKEND\]/, `${b} refused, but not as a backend refusal:\n${r.err}`);
  assert.match(r.err, new RegExp(`:${line}:${col}:`), `${b} refused without naming ${line}:${col}, the borrow's position:\n${r.err}`);
  assert.doesNotMatch(r.err, /runtime error/, `${b} reported a run-time error while building:\n${r.err}`);
}

test('a primitive trait object is legal Ruu: the interpreter runs it', () => {
  const { d, f } = file('prim_dyn', PRIM);
  const i = interp(f);
  assert.equal(i.status, 0, `the interpreter exited ${i.status}: ${i.err}`);
  assert.equal(i.out, 'int 7\n', `the interpreter printed ${JSON.stringify(i.out)}; if this row moves, the language changed and the backend rows below are about a different question`);
  clean(d);
});

test('every backend that cannot run a primitive trait object refuses it at build, at the borrow', () => {
  const { d, f } = file('prim_dyn', PRIM);
  for (const b of BACKENDS) assertRefused(f, b, d, 6, 22);
  clean(d);
});

test('the same refusal covers a primitive trait object passed as a call argument', () => {
  const { d, f } = file('prim_dyn_arg', PRIM_ARG);
  for (const b of BACKENDS) assertRefused(f, b, d, 6, 14);
  clean(d);
});

test('the same refusal covers a primitive trait object in a struct field', () => {
  const { d, f } = file('prim_dyn_field', PRIM_FIELD);
  for (const b of BACKENDS) assertRefused(f, b, d, 6, 23);
  clean(d);
});

test('the control: a trait object over a struct is accepted and runs on all four backends', () => {
  const { d, f } = file('struct_dyn_ok', STRUCT_OK);
  const i = interp(f);
  assert.equal(i.status, 0, `the interpreter exited ${i.status}: ${i.err}`);
  assert.equal(i.out, 's\n');
  for (const b of BACKENDS) {
    const r = built(f, b, d);
    assert.ok(!r.buildFailed, `the ${b} build refused the control program:\n${r.err}`);
    assert.equal(r.status, 0, `the control program exited ${r.status} on ${b}:\n${r.err}`);
    assert.equal(r.out, 's\n', `${b} printed ${JSON.stringify(r.out)} for the control`);
  }
  clean(d);
});
