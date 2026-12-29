// The Vec header hoist lifts the length and (for a single Vec) the data pointer into the loop
// preheader. That is only sound because the proof refuses any body that can write a header. These
// cases are the controls: a body that pushes must keep reading the live length, and a body that
// only indexes must be hoisted and must still print what the interpreter prints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUU = path.join(HERE, '..', 'bin', 'ruu.js');
function zigPath() {
  if (process.env.RUU_ZIG) return process.env.RUU_ZIG;
  try { return llvmInternals.findZig(); } catch { return null; }
}
const ZIG = zigPath();
const NO_ZIG = 'RUU_ZIG is not set and no zig was found: set RUU_ZIG to a zig binary to run the llvm lane';

function build(src, extraEnv = {}) {
  assert.ok(ZIG, NO_ZIG);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-hoist-'));
  const file = path.join(dir, 'p.ruu');
  fs.writeFileSync(file, src);
  const out = path.join(dir, 'out');
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=llvm', '--cap=args', `--out=${out}`, file],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG, ...extraEnv } });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(path.join(out, 'program'), { encoding: 'utf8' });
  const ir = fs.existsSync(path.join(out, 'program.ll')) ? fs.readFileSync(path.join(out, 'program.ll'), 'utf8') : '';
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, ir, buildStderr: b.stderr };
}

function interpreted(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-hoist-i-'));
  const file = path.join(dir, 'p.ruu');
  fs.writeFileSync(file, src);
  const r = spawnSync(process.execPath, [RUU, 'run', file], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

// A push inside the body moves the length the very next read must see. If the length were lifted
// anyway, the reads after the first push would trap out of bounds.
const PUSH_IN_BODY = `fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1);
  var i: int64 = 0;
  while i < 5 {
    v.push(i);
    print(to_string(v[i as uint64]));
    i = i + 1;
  }
}
`;

// Only indexes: nothing in the body can write a header, so this loop takes the hoisted path.
const ONLY_INDEX = `fn main() {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < 4 { v.push(i * 10); i = i + 1; }
  var acc: int64 = 0;
  var s: int64 = 0;
  while s < 3 {
    var j: int64 = 0;
    while j < 4 {
      acc = acc + v[j as uint64];
      j = j + 1;
    }
    s = s + 1;
  }
  print(to_string(acc));
}
`;

// A borrow of a Vec handed to a call can push through the callee, so the loop stays unhoisted and
// every read still sees the live length. This is the side of the borrow rule that must not narrow.
const VEC_BORROW = `fn bump(v: &mut Vec<int64>) { v.push(7); }
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1);
  var i: int64 = 0;
  while i < 3 {
    bump(&mut v);
    print(to_string(v[i as uint64]));
    i = i + 1;
  }
}
`;

// A borrow of a scalar cannot reach a Vec header, so this loop DOES hoist. Before the borrow rule
// was narrowed, the &j alone refused it.
const SCALAR_BORROW = `fn twice(x: &int64) -> int64 { return *x + *x; }
fn main() {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < 4 { v.push(i); i = i + 1; }
  var acc: int64 = 0;
  var s: int64 = 0;
  while s < 3 {
    var j: int64 = 0;
    while j < 4 {
      acc = acc + v[j as uint64] + twice(&j);
      j = j + 1;
    }
    s = s + 1;
  }
  print(to_string(acc));
}
`;

// A borrow of a struct that HOLDS a Vec can reach that Vec's header through the callee, so the loop
// must not hoist. This is the case that caught a field walk which treated an unresolved type's empty
// field list as "no fields, therefore safe": it has to go red if that ever comes back.
const STRUCT_HOLDING_VEC_BORROW = `struct Holder { v: Vec<int64> }
fn add(h: &mut Holder, x: int64) { h.v.push(x); }
fn main() {
  var h: Holder = Holder { v: Vec::new() };
  var v: Vec<int64> = Vec::new();
  v.push(1); v.push(2); v.push(3);
  var i: int64 = 0;
  while i < 3 {
    add(&mut h, 7);
    print(to_string(v[i as uint64]));
    i = i + 1;
  }
}
`;

// A borrow of a struct whose fields are all scalars cannot reach a header, so this loop hoists.
const SCALAR_STRUCT_BORROW = `struct Pair { a: int64, b: int64 }
fn sum(p: &Pair) -> int64 { return p.a + p.b; }
fn main() {
  var p: Pair = Pair { a: 1, b: 2 };
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < 4 { v.push(i); i = i + 1; }
  var acc: int64 = 0;
  var s: int64 = 0;
  while s < 3 {
    var j: int64 = 0;
    while j < 4 {
      acc = acc + v[j as uint64] + sum(&p);
      j = j + 1;
    }
    s = s + 1;
  }
  print(to_string(acc));
}
`;

test('a borrow of a struct that holds a Vec still refuses the hoist', () => {
  const r = build(STRUCT_HOLDING_VEC_BORROW, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.buildStderr, /passes a borrow to a call/);
  assert.doesNotMatch(r.buildStderr, /v hoisted/);
  const i = interpreted(STRUCT_HOLDING_VEC_BORROW);
  assert.equal(r.stdout, i.stdout);
  assert.equal(r.stdout, '1\n2\n3\n');
});

test('a borrow of a struct of scalars does not refuse the hoist', () => {
  const r = build(SCALAR_STRUCT_BORROW, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.buildStderr, /v hoisted/);
  const i = interpreted(SCALAR_STRUCT_BORROW);
  assert.equal(r.stdout, i.stdout);
  assert.equal(r.stdout, '54\n');
});

test('a borrow of a Vec handed to a call still refuses the hoist, and the reads stay live', () => {
  const r = build(VEC_BORROW, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '1\n7\n7\n');
  assert.match(r.buildStderr, /passes a borrow to a call/);
  assert.doesNotMatch(r.buildStderr, /v hoisted/);
});

test('a borrow of a scalar no longer refuses the hoist, and the program prints the interpreter result', () => {
  const r = build(SCALAR_BORROW, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.buildStderr, /v hoisted/);
  const i = interpreted(SCALAR_BORROW);
  assert.equal(r.stdout, i.stdout);
  assert.equal(r.stdout, '54\n');
});

test('a body that pushes inside the loop is not hoisted: every read sees the live length', () => {
  const r = build(PUSH_IN_BODY, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '1\n0\n1\n2\n3\n');
  assert.match(r.buildStderr, /calls push\(\) on a Vec/, 'the proof must name why this loop cannot hoist');
  assert.doesNotMatch(r.buildStderr, /v hoisted/);
});

test('a body that only indexes is hoisted, and the program still prints the interpreter result', () => {
  const r = build(ONLY_INDEX, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.buildStderr, /v hoisted/);
  const i = interpreted(ONLY_INDEX);
  assert.equal(r.stdout, i.stdout);
  assert.equal(r.stdout, '180\n');
});

test('the hoisted loop body loads the length once, not once per element', () => {
  const r = build(ONLY_INDEX);
  // The innermost loop is the one that indexes. Count the length loads between its header label
  // and the branch back to it: a hoisted loop has none.
  const lines = r.ir.split('\n');
  // The last bounds check in the function is the innermost loop's. Its block must load only the
  // loop counter from memory: the length and the data pointer were lifted into the preheader.
  const check = lines.map((l, i) => (l.includes('icmp ult i64') ? i : -1)).filter((i) => i >= 0).pop();
  assert.ok(check > 0, 'expected a loop body that bounds-checks an index');
  let start = check;
  while (start > 0 && !/^[a-zA-Z0-9._]+:$/.test(lines[start])) start -= 1;
  let end = check + 1;
  while (end < lines.length && !/^[a-zA-Z0-9._]+:$/.test(lines[end])) end += 1;
  const body = lines.slice(start, end).join('\n');
  assert.equal((body.match(/load i64, ptr/g) ?? []).length, 0, `the hoisted loop body must not reload the length:\n${body}`);
  assert.equal((body.match(/load ptr, ptr/g) ?? []).length, 0, `the hoisted loop body must not reload the data pointer:\n${body}`);
});

// A closure that captured a borrow of the Vec before the loop can move the header from inside the
// body, and the call that runs it takes NO arguments, so every check that reads an argument - a Vec
// passed by value, a borrow reaching a header, a Vec method spelled on the receiver - sees nothing.
// The hoist then read v[0] against a length of 3 while the live length was 0. The interpreter is the
// source of truth here: both lanes must refuse the same read at the same place.
const CAPTURED_BORROW_CLEAR = `fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1); v.push(2); v.push(3);
  let b = &mut v;
  let grow = || b.clear();
  var i: uint64 = 0;
  var total: int64 = 0;
  while i < v.len() { grow(); total = total + (v[i] as int64); i = i + 1; }
  print("total=" + to_string(total) + " len now=" + to_string(v.len()));
}
`;

// The same hazard in the growth direction: the closure pushes, the vector reallocates, and a hoisted
// data pointer reads freed memory. Before the rule this printed a garbage total (measured
// 3950033614108314496 at one build, 3861902056195560606 at another) and the interpreter printed 6.
const CAPTURED_BORROW_PUSH = `fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1); v.push(2); v.push(3);
  let b = &mut v;
  let grow = || b.push(9);
  var i: uint64 = 0;
  var total: int64 = 0;
  while i < 3 {
    var g: uint64 = 0;
    while g < 20 { grow(); g = g + 1; }
    total = total + (v[i] as int64);
    i = i + 1;
  }
  print("total=" + to_string(total) + " len now=" + to_string(v.len()));
}
`;

test('a no-argument call in the body refuses the hoist: a captured borrow is not visible to the argument checks', () => {
  const r = build(CAPTURED_BORROW_CLEAR, { RUU_HOIST_REPORT: '1' });
  assert.match(r.buildStderr, /with no arguments, which this proof treats as opaque/);
  assert.doesNotMatch(r.buildStderr, /v hoisted/);
  const i = interpreted(CAPTURED_BORROW_CLEAR);
  assert.equal(r.stdout, i.stdout, 'the built lane and the interpreter must print the same thing');
  assert.equal(r.stderr, i.stderr, 'the built lane and the interpreter must refuse at the same place');
  assert.equal(r.code, i.code, 'the built lane and the interpreter must agree on the exit code');
});

test('a closure that grows the vector through a captured borrow no longer reads a stale data pointer', () => {
  const r = build(CAPTURED_BORROW_PUSH, { RUU_HOIST_REPORT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.buildStderr, /v hoisted/);
  const i = interpreted(CAPTURED_BORROW_PUSH);
  assert.equal(r.stdout, i.stdout);
  assert.equal(r.stdout, 'total=6 len now=63\n');
});
