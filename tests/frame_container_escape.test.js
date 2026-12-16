// A borrow of a value this call owns cannot leave the frame inside a container the frame built.
//
// 3928203d refused the CALLER-owned container: `fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }`.
// One indirection out, the CALLEE-owned container was still accepted:
//   fn take(p: P) -> Vec<&P> { var v: Vec<&P> = Vec::new(); v.push(&p); return v; }
// which compiled, printed "3" from the interpreter, and SEGFAULTED on llvm (exit 139 under
// MALLOC_CHECK_=3 MALLOC_PERTURB_=170). Two backends, two answers, for a program the compiler
// accepted.
//
// THE LINE THE REFUSAL MUST NOT CROSS: reading the container inside the same frame is legal and
// correct on both backends - the container dies before the value it borrows does - and it is also the
// shape the by-value parameter clone fix exists to make cheap. So the refusal is at the RETURN, not at
// the store, and `return v[0].n` (a value read out of the container) stays accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-framecont-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

let n = 0;
const check = (src) => {
  n += 1;
  const file = join(dir, `c${n}.ruu`);
  writeFileSync(file, src);
  return spawnSync(process.execPath, [RUU, 'check', file], { encoding: 'utf8' });
};

const P = 'struct P { n: int64 }\n';

// THE HOLE, as it was measured: the callee's own Vec<&P> returned to the caller.
test('a container built in the frame that holds a borrow cannot be returned', () => {
  const r = check(`${P}
fn take(p: P) -> Vec<&P> { var v: Vec<&P> = Vec::new(); v.push(&p); return v; }
fn main() { let x: P = P { n: 3 }; let v: Vec<&P> = take(x); print(to_string(v[0].n)); }`);
  assert.notEqual(r.status, 0, 'the build must fail');
  assert.match(r.stderr, /E0703/);
  assert.match(r.stderr, /cannot return 'v'/);
});

// The same escape through one element: the reference itself is handed back.
test('an element of that container cannot be returned as a reference', () => {
  const r = check(`${P}
fn take(p: P) -> &P { var v: Vec<&P> = Vec::new(); v.push(&p); return v[0]; }
fn main() { let x: P = P { n: 3 }; let r: &P = take(x); print(to_string(r.n)); }`);
  assert.notEqual(r.status, 0, 'the build must fail');
  assert.match(r.stderr, /E0703/);
});

// THE CONTROL, and the line the refusal must not cross: read inside the frame, return the value.
test('the same container read in the same frame is accepted', () => {
  const r = check(`${P}
fn take(p: P) -> int64 { var v: Vec<&P> = Vec::new(); v.push(&p); return v[0].n; }
fn main() { let x: P = P { n: 3 }; print(to_string(take(x))); }`);
  assert.equal(r.status, 0, r.stderr);
});

// The four behaviours 3928203d established, so this rule cannot quietly move them.
test('the caller-owned container is still refused', () => {
  const r = check(`${P}
fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }
fn main() { var v: Vec<&P> = Vec::new(); let x: P = P { n: 7 }; keep(x, &mut v); print("len " + to_string(v.len())); }`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0703/);
});

test('returning a reference to the parameter is still refused', () => {
  const r = check(`${P}
fn make(p: P) -> &P { return &p; }
fn main() { let x: P = P { n: 1 }; let r: &P = make(x); print(to_string(r.n)); }`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0703/);
});

test('a callee that only reads the reference is still accepted', () => {
  const r = check(`${P}
fn rd(p: &P) -> int64 { return p.n; }
fn main() { let x: P = P { n: 4 }; print(to_string(rd(&x))); }`);
  assert.equal(r.status, 0, r.stderr);
});
