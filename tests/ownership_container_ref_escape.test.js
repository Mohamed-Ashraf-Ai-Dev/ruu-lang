// A reference pushed into a container outlives the call that pushes it, so it may not point at a
// value that call owns. The hole this pins: `fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }`
// compiled, ran, printed len 1, and then read a freed block. Measured on llvm, host x86_64, the
// same program printed 41 through the interpreter and 140611283842624 through the compiled binary,
// because the by-value parameter is released when the callee returns and the reference outlives it.
// Returning a reference (E0703) and storing one in a module var (E0703) were already refused; the
// container was the store path that was not.
//
// The negative case is required: a reference to a REFERENCE parameter points at the caller's value,
// which outlives the call, so it stays legal and must still compile and run on every backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkSource } from '../compiler/semantic/checker.js';
import { interp, built, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const HOLE = `struct P { n: int32 }
fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }
fn main() {
  var v: Vec<&P> = Vec::new();
  let p = P { n: 41 };
  keep(p, &mut v);
  print(to_string(v.len()));
  let r = v[0];
  print(to_string(r.n));
}
`;

const LEGAL = `struct P { n: int32 }
fn keep_ok(p: &P, out: &mut Vec<&P>) { out.push(p); }
fn main() {
  var v: Vec<&P> = Vec::new();
  let p = P { n: 41 };
  keep_ok(&p, &mut v);
  print(to_string(v.len()));
  let r = v[0];
  print(to_string(r.n));
}
`;

test('a reference to a by-value parameter cannot be stored in a container', () => {
  const r = checkSource(HOLE);
  const d = r.diagnostics.filter((x) => x.code === 'E0703');
  assert.equal(d.length, 1, `expected one E0703, got ${JSON.stringify(r.diagnostics)}`);
  assert.match(d[0].message, /cannot store a reference to 'p' in a container/);
  // The refusal is located at the borrow that is stored, not at the function.
  assert.equal(d[0].line, 2, `located at the push: ${JSON.stringify(d[0])}`);
});

test('a reference to a reference parameter stays legal and runs on every backend', () => {
  const ok = checkSource(LEGAL);
  assert.equal(ok.diagnostics.filter((x) => x.code === 'E0703').length, 0,
    `the legal shape must not be refused: ${JSON.stringify(ok.diagnostics)}`);
  const file = join(dir, 'legal.ruu');
  writeFileSync(file, LEGAL);
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${i.err}`);
  assert.equal(i.out, '1\n41\n');
  for (const backend of ['js', 'llvm']) {
    const b = built(file, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${b.err}`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${b.err}`);
    assert.equal(b.out, '1\n41\n', `${backend} prints the interpreter's answer`);
  }
});

// THE NEGATIVE CASES, one per way the rule could overreach. A false refusal here stops someone's
// build, which is worse than the hole it closes, so each of these must compile and run.
const THROUGH_TWO_FRAMES = `struct P { n: int32 }
fn store(v: &mut Vec<&P>, r: &P) { v.push(r); }
fn relay(v: &mut Vec<&P>, r: &P) { store(v, r); }
fn main() { var v: Vec<&P> = Vec::new(); let p = P { n: 41 }; relay(&mut v, &p); print(to_string(v.len())); print(to_string(v[0].n)); }
`;

const CALLEE_OWNS_THE_CONTAINER = `struct P { n: int32 }
fn local_ok() { var v: Vec<&P> = Vec::new(); let x = P { n: 3 }; v.push(&x); print(to_string(v[0].n)); }
fn main() { local_ok(); }
`;

const STAYS_IN_ITS_OWN_FRAME = `struct P { n: int32 }
fn within(p: P) -> int32 { var v: Vec<&P> = Vec::new(); v.push(&p); return v[0].n; }
fn main() { let q = P { n: 7 }; print(to_string(within(q))); }
`;

for (const [label, src, expected] of [
  ['a reference to a reference parameter through two frames', THROUGH_TWO_FRAMES, '1\n41\n'],
  ['a borrow of a local into a container the callee owns', CALLEE_OWNS_THE_CONTAINER, '3\n'],
  ['a borrow of a by-value parameter that stays in its own frame', STAYS_IN_ITS_OWN_FRAME, '7\n'],
]) {
  test(`${label} still compiles and runs`, () => {
    const r = checkSource(src);
    assert.equal(r.diagnostics.filter((x) => x.code === 'E0703').length, 0,
      `a legal program was refused: ${JSON.stringify(r.diagnostics)}`);
    const file = join(dir, `neg${Math.abs(label.length)}.ruu`);
    writeFileSync(file, src);
    const i = interp(file);
    assert.equal(i.status, 0, `interpreter: ${i.err}`);
    assert.equal(i.out, expected);
  });
}
