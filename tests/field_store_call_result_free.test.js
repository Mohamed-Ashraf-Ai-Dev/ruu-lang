// The same rule as the call site, one consumer over: a struct literal's FIELD whose value is a call
// result this expression built is copied by maybeClone, the slot takes the copy, and the callee's own
// block is then named by nothing. structLit calls the same maybeClone and then storeSlot, so the fix is
// the same free after the consumer that took the clone, and tempAggFieldFrees is reused unchanged
// because it is a property of makeClone rather than of a site.
//
// THE ASSERTION IS NOT A FREE COUNT. Three shapes - the call result, a local, a literal - each have
// exactly one free in the callee, and the counts are identical, so a count here would pass for three
// different reasons and prove nothing. What discriminates them is WHICH register is freed: the fix
// frees the block the clone was handed, and neither control does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fieldstore-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const HEAD = `struct Inner { a: int64, b: int64 }
struct Outer { inner: Inner }
fn mkInner(i: int64) -> Inner { return Inner { a: i, b: i }; }
`;
const TAIL = `
fn main() -> Result<()> {
  let a = os::args();
  let n = string::parse_int(a[0])? as int64;
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n { acc = acc + mk(i).a; i = i + 1; }
  print("done " + to_string(acc));
  return core::ok(());
}`;

let n = 0;
const build = (mkBody) => {
  n += 1;
  const file = join(dir, `b${n}.ruu`);
  writeFileSync(file, `${HEAD}${mkBody}${TAIL}`);
  const out = join(dir, `o${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', '--cap=args', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return readFileSync(join(out, 'program.ll'), 'utf8');
};
const fnBody = (ir, fn) => {
  const m = new RegExp(`define [^@]*@${fn}\\([\\s\\S]*?\\n\\}`).exec(ir);
  assert.ok(m, `${fn} must be in the module`);
  return m[0];
};
// The register the clone was handed: the block the clone copied. Null when nothing was cloned.
const cloneSource = (ir, fn) => {
  const m = /call ptr @ruuh_d?clone_struct\$3a\w+\(ptr (%\w+)\)/.exec(fnBody(ir, fn));
  return m ? m[1] : null;
};
const freesReg = (ir, fn, reg) => new RegExp(`ruu_rt_free\\(ptr ${reg}\\)`).test(fnBody(ir, fn));

const skipNoZig = (t) => { if (!getBackend('llvm').available()) t.skip('llvm backend unavailable'); };

// THE FIX: the field's value is a call result, it is cloned, and the block the clone was handed is
// freed in the same function.
test('a call result stored into a literal field is freed after the store', (t) => {
  skipNoZig(t);
  const ir = build(`fn mk(i: int64) -> Inner { let o = Outer { inner: mkInner(i) }; return o.inner; }`);
  const src = cloneSource(ir, 'ruuf_mk');
  assert.ok(src, 'the field store must still clone a call result: the slot owns a copy');
  assert.equal(freesReg(ir, 'ruuf_mk', src), true, `the block the clone copied (${src}) must be freed in the callee`);
});

// THE CONTROL: the same field, filled from a LOCAL. The clone is deep (the local is a live place) and
// the local's block is freed at the block's end, not at the store. If this ever frees the clone's
// source at the store, the rule stopped asking whether the value was fresh and started asking whether
// it was a field.
test('a local stored into a literal field is not freed at the store', (t) => {
  skipNoZig(t);
  const ir = build(`fn mk(i: int64) -> Inner { let c = mkInner(i); let o = Outer { inner: c }; return o.inner; }`);
  const src = cloneSource(ir, 'ruuf_mk');
  assert.ok(src, 'a local field value is still copied');
  assert.equal(freesReg(ir, 'ruuf_mk', src), false, 'the local is the block-end walk\'s to free, not the store\'s');
});

// A THIRD SHAPE, ANSWERED RATHER THAN ASSERTED. A nested literal in a field
// (`Outer { inner: Inner { a: i, b: i } }`) was the one shape whose clone I could not account for, so
// the assertion for it was dropped rather than written green. The IR answers it, and the answer is
// that there is NO clone at that field store: the nested literal's own block is stored straight into
// the slot (`store ptr %t30, ptr %t35`), so the store is already a take and this rule has nothing to
// free there. The clone the eye finds in that function is a DIFFERENT one, `ruuh_dclone_struct` at the
// RETURN (`return o.inner`), which is the return path copying a field read out of a live place. That
// clone belongs to the return-path question and not to this file, so it is not asserted here and it is
// not a second field-store site.

// THE SHAPE THAT WAS MISSING, and it is the one that mattered. Every test above asserts the IR, and an
// IR assertion cannot see a use-after-free: #352 passed a green leak gate and two green files while
// `let i: Inner = Inner { b: 2, s: "x" }; let o: Outer = Outer { inner: i, ... }; print(to_string(i));`
// segfaulted, because the field store freed the local that the print then read. So this test asserts
// THE PROGRAM'S ANSWER and its exit status, under a scribbling allocator, and nothing about counts.
test('a field store does not free a local the program reads afterwards', (t) => {
  skipNoZig(t);
  const src = `struct Inner { b: int64, s: string }
struct Outer { a: int64, name: string, inner: Inner, flag: bool }
fn main() -> Result<()> {
  let i: Inner = Inner { b: 2, s: "x" };
  let o: Outer = Outer { a: 1, name: "Mona", inner: i, flag: true };
  print(to_string(o));
  print(to_string(i));
  return core::ok(());
}`;
  n += 1;
  const file = join(dir, `r${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `r${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '170' } });
  assert.equal(r.status, 0, `the program must not fault: ${r.signal ?? r.status}`);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines[0], 'Outer { a: 1, name: Mona, inner: Inner { b: 2, s: x }, flag: true }');
  assert.equal(lines[1], 'Inner { b: 2, s: x }', 'the local read after the store must still be its own value');
});

// A VEC FIELD IS SHARED WITH THE COPY, and freeing the source's Vec blocks frees what the slot now
// points at. This is the shape that reddened #352 a second time on the CFF path: `Path { xs: Vec::new(),
// ... }` had its four Vec blocks freed under a clone that kept all four pointers, and the next push
// segfaulted. The assertion is the program's answer again, not a count.
test('a field store does not free a Vec field the copy still points at', (t) => {
  skipNoZig(t);
  const src = `struct Inner { xs: Vec<int64>, n: int64 }
struct Outer { a: int64, inner: Inner }
fn mk(i: int64) -> Inner { return Inner { xs: Vec::new(), n: i }; }
fn main() -> Result<()> {
  var o: Outer = Outer { a: 1, inner: mk(7) };
  o.inner.xs.push(5);
  o.inner.xs.push(6);
  print("len " + to_string(o.inner.xs.len() as int64) + " n " + to_string(o.inner.n));
  return core::ok(());
}`;
  n += 1;
  const file = join(dir, `v${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `v${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '170' } });
  assert.equal(r.status, 0, `the program must not fault: ${r.signal ?? r.status}`);
  assert.equal(r.stdout.trim(), 'len 2 n 7');
});
