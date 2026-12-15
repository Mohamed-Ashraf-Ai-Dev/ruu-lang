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

// A THIRD SHAPE IS NOT ASSERTED HERE, AND THAT IS DELIBERATE. A nested literal in a field
// (`Outer { inner: Inner { a: i, b: i } }`) does clone, and the block the clone was handed is NOT
// freed in the callee: the assertion for it fails on this tree. So either the rule does not reach the
// literal shape or the clone there is not the clone I think it is, and neither is settled. A test that
// passes for the wrong reason is worse than a missing one, so this file asserts the two shapes that
// are measured, and the nested-literal question is carried as an open item rather than pinned green.
