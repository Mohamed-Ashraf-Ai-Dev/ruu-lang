// A reference stored in a field is checked by the place it lives in, not by the variable it lives
// in. `struct S { r: &int32 }` lets a struct hold a borrow; storing a borrow of a value that dies
// at the end of its block and reading it afterwards is a use of a dead reference, whether the store
// was `s.r = &x` or `s = S { r: &x }`.
//
// The record is per place, so a struct with two reference fields is usable: a dead `s.r` refuses a
// read of `s.r` and leaves a read of a live `s.q` alone. A variable-keyed rule would refuse both,
// and a false rejection is worse than a missed one - the user cannot work around it and does not
// know why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSource } from '../compiler/semantic/checker.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-field-ref-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const errs = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
const codes = (src) => errs(src).map((d) => d.code);
const ONE = 'struct S { r: &int32 } ';
const TWO = 'struct S { r: &int32, q: &int32 } ';

// ---- refused: a reference stored in a field outliving what it borrows ----

test('a field store of a dying borrow is refused', () => {
  const found = errs(ONE + 'fn main() { var g = 5; var s = S { r: &g }; { let x = 2; s.r = &x; } print(to_string(*s.r)); }');
  assert.deepEqual(found.map((d) => d.code), ['E0707']);
  assert.match(found[0].message, /'s\.r' borrows 'x'/);
});

test('a whole-value store of a struct holding a dying borrow is refused', () => {
  assert.deepEqual(codes(ONE + 'fn main() { let g = 5; var s = S { r: &g }; { let x = 2; s = S { r: &x }; } print(to_string(*s.r)); }'), ['E0707']);
});

test('a nested field store of a dying borrow is refused', () => {
  assert.deepEqual(codes('struct I { r: &int32 } struct S { i: I } fn main() { var g = 5; var s = S { i: I { r: &g } }; { let x = 2; s.i.r = &x; } print(to_string(*s.i.r)); }'), ['E0707']);
});

test('a field store on one branch only is refused after the join', () => {
  // the branch may or may not have run, and one path reaching the read with a dead reference is
  // enough: the join is a union, not an intersection
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; var s = S { r: &g }; if g > 1 { let x = 2; s.r = &x; } print(to_string(*s.r)); }'), ['E0707']);
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; var s = S { r: &g }; if g > 1 { let x = 2; s.r = &x; } else { s.r = &g; } print(to_string(*s.r)); }'), ['E0707']);
});

test('a field store of a dying borrow in a loop body is refused', () => {
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; var s = S { r: &g }; var i = 0; while i < 2 { let x = i; s.r = &x; i = i + 1; } print(to_string(*s.r)); }'), ['E0707']);
});

test('copying the whole value out of a dead field is refused', () => {
  const found = errs(ONE + 'fn main() { var g = 5; var s = S { r: &g }; { let x = 2; s.r = &x; } let u = s; print(to_string(*u.r)); }');
  assert.deepEqual(found.map((d) => d.code), ['E0707']);
  assert.match(found[0].message, /holds 's\.r'/);
});

test('storing a reference into a struct reached through a reference is still refused', () => {
  // E0707's other half, unchanged: the borrow would outlive the call
  assert.deepEqual(codes(ONE + 'fn stash(h: &mut S) { let x = 2; h.r = &x; }'), ['E0707']);
});

// ---- accepted: the same constructs where nothing outlives anything ----

test('a struct with two reference fields keeps the live one readable', () => {
  // the case a variable-keyed rule gets wrong
  assert.deepEqual(codes(TWO + 'fn main() { var g = 5; var s = S { r: &g, q: &g }; { let x = 2; s.r = &x; } print(to_string(*s.q)); }'), []);
  assert.deepEqual(codes(TWO + 'fn main() { var g = 5; var s = S { r: &g, q: &g }; { let x = 2; s = S { r: &x, q: &g }; } print(to_string(*s.q)); }'), []);
  assert.deepEqual(codes(TWO + 'fn main() { var g = 5; var s = S { r: &g, q: &g }; { let x = 2; s.r = &x; print(to_string(*s.q)); } }'), []);
});

test('a field store of a live borrow stays accepted', () => {
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; var s = S { r: &g }; { let x = 2; s.r = &x; print(to_string(*s.r)); } }'), []);
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; var s = S { r: &g }; if g > 1 { s.r = &g; } else { s.r = &g; } print(to_string(*s.r)); }'), []);
  // a live store after a dead one brings the field back
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; var s = S { r: &g }; { let x = 2; s.r = &x; s.r = &g; } print(to_string(*s.r)); }'), []);
  // a struct local that never leaves its block borrows nothing that dies before it
  assert.deepEqual(codes(ONE + 'fn main() { var g = 5; { let x = 2; var s = S { r: &x }; print(to_string(*s.r)); } let _ = g; }'), []);
});

const SRC = `struct S { r: &int32, q: &int32 }
fn main() {
  var g = 41;
  var s = S { r: &g, q: &g };
  {
    let x = 58;
    s.r = &x;
    print(to_string(*s.r));
    print(to_string(*s.q));
  }
  print(to_string(*s.q));
}
`;
const WANT = '58\n41\n41\n';

function runOn(backend) {
  const file = join(dir, 'field.ruu');
  writeFileSync(file, SRC);
  if (backend === 'interp') {
    const r = ruu('run', file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, WANT, 'interpreter');
    return;
  }
  const out = join(dir, `field-${backend}`);
  const b = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = backend === 'js'
    ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 })
    : spawnSync(join(out, 'program'), { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, WANT, backend);
}

test('a live field borrow runs on the interpreter', () => runOn('interp'));
test('a live field borrow runs on js', () => runOn('js'));
test('a live field borrow runs on llvm', { skip: !ZIG && 'needs RUU_ZIG' }, () => runOn('llvm'));
