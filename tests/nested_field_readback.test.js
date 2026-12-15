// A binding that outlives the Vec whose element it was cloned from must still hold its own string.
//
// This is the assertion the leak counter cannot make. The element-fields walk frees the element's
// fields at the end of the Vec's block; the binding `x = v[0].inner` was cloned from that element.
// If the clone SHARED the string instead of duplicating it, the walk frees a block x still points at,
// the counter reads 0.00 - the best-looking number in the file - and the string is gone.
//
// Measured, host x86_64, LLVM, MALLOC_CHECK_=3 MALLOC_PERTURB_=170:
//   clone duplicates the string (this tree):  readback 5 empty=0,   readback 2000 empty=0
//   clone shares it, walk frees it:           readback 5 empty=5,   readback 2000 empty=12
// The wrong configuration is FLAT at 7 blocks at both sizes, which is exactly why the value has to be
// asserted beside the count: a free that reads best can be the one that corrupts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-nestedreadback-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const SRC = `struct In { name: string, a: int64 }
struct P { inner: In, a: int64 }
fn one(n: int32) -> string {
  var x: In = In { name: "", a: 0 };
  {
    var v: Vec<P> = Vec::new();
    v.push(P { inner: In { name: to_string(n) + "-name", a: n as int64 }, a: 1 });
    x = v[0].inner;
  }
  return x.name;
}
fn main() -> Result<()> {
  let args = os::args();
  let n = string::parse_int(args[0])? as int32;
  var bad: int32 = 0;
  var i: int32 = 0;
  while i < n { let s = one(i); if len(s) == 0 { bad += 1; } i += 1; }
  print("readback " + to_string(n) + " empty=" + to_string(bad));
  return core::ok(());
}`;

test('a binding cloned from a Vec element still reads its own string after the walk', (t) => {
  if (!getBackend('llvm').available().ok) { t.skip('llvm backend unavailable'); return; }
  const file = join(dir, 'readback.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [RUU, 'build', '--cap=args', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  for (const n of ['5', '2000']) {
    const r = spawnSync(join(out, 'program'), [n], {
      encoding: 'utf8',
      env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '170' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), `readback ${n} empty=0`,
      'the clone must own its string, or the walk frees the one the binding reads');
  }
});
