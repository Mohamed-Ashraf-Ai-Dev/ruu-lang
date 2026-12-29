// A callee that KEEPS the block it is handed must not have it freed by its caller.
//
// Three shapes were cleared by the escape walk (nonRetainingBorrowParam0) and then kept the block,
// so the caller freed memory the callee still pointed at. Each one is a valid program that exits 3
// (the value the callee kept was overwritten by the allocator) instead of 0. The control beside
// each row is the same program with the one thing changed that the walk used to key on, and it was
// already correct: the point is that the ANSWER must not depend on the shape of the use.
//
//   row 1: a user `fn print(s: string)` that stores its argument. The builtin read list is matched
//          by NAME, so a program that defines its own print was cleared as if it were the builtin.
//          Control: the same function renamed `prnt`, which was never on the list.
//   row 2: `g = b.s` through a borrowed struct. A field read was assumed to keep nothing; a string
//          field's value IS the block pointer, so the read hands the block out.
//          Control: `let c = b; g = c.s`, which the walk already refused (a leak, not a crash).
//   row 3: `b.fill()`, a method on a borrowed struct whose body stores a field of self. A method
//          call is a Call whose callee is a Field, and the walk never visited the callee expression,
//          so the receiver was not a use at all.
//          Control: the same method renamed `grab`, which behaved identically, which is how the name
//          was ruled out as the cause.
//
// Every run carries MALLOC_PERTURB_=165 and MALLOC_CHECK_=3, so a freed block reads as 0xA5 bytes
// and a double free aborts loudly instead of passing by luck.
//
// The marker is the exit code, not stdout: one of these rows shadows `print` on purpose, so printing
// a marker would call the function under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-borrowkeeps-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

const build = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  return { b, bin: join(out, 'program') };
};

const S1 = (callee) => `var g: string = "";
var k: int64 = 7;
fn ${callee}(s: string) { g = s; }
fn takes(s: string) { ${callee}(s); }
fn main() {
  takes("ab" + to_string(k));
  if g == "ab7" { os::exit(0); }
  os::exit(3);
}`;

const S2 = (body) => `var g: string = "";
var k: int64 = 7;
struct B { s: string }
fn takes(b: &B) { ${body} }
fn inner() { let lab = "a" + to_string(k); let b = B { s: lab }; takes(&b); }
fn main() {
  inner();
  if g == "a7" { os::exit(0); }
  os::exit(3);
}`;

const S3 = (method) => `var g: string = "";
var k: int64 = 7;
struct B { s: string }
impl B { fn ${method}(&self) { g = self.s; } }
fn takes(b: &B) { b.${method}(); }
fn inner() { let lab = "a" + to_string(k); let b = B { s: lab }; takes(&b); }
fn main() {
  inner();
  if g == "a7" { os::exit(0); }
  os::exit(3);
}`;

for (const [name, src] of [
  ['user_print', S1('print')],
  ['user_print_control', S1('prnt')],
  ['field_store', S2('g = b.s;')],
  ['field_store_control', S2('let c = b; g = c.s;')],
  ['method_store', S3('fill')],
  ['method_store_control', S3('grab')],
]) {
  test(`llvm: a callee that keeps the block is not freed by its caller (${name})`, (t) => {
    const a = getBackend('llvm').available();
    if (!a.ok) { t.skip(a.reason); return; }
    const { b, bin } = build(name, src);
    assert.equal(b.status, 0, b.stderr);
    const run = spawnSync(bin, [], { encoding: 'utf8', env: HARD });
    // 0: the bytes the callee stored are still there. 3: the caller freed them under it. Anything
    // else (a signal, an abort) is the allocator noticing, which is the same defect louder.
    assert.equal(run.status, 0, `the run must not read a block the caller freed (status ${run.status}): ${run.stdout}${run.stderr}`);
  });
}
