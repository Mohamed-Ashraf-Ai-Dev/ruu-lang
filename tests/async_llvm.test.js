import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// async/await on the llvm backend: the subset docs/REFERENCE.md describes. A task is lazy (an
// async call builds it and runs nothing), await runs it on the calling thread, and the three
// backends must agree on output order, on the value and on a trap's text and position.
const dir = mkdtempSync(join(tmpdir(), 'ruu-async-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const ZIG = process.env.RUU_ZIG;
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;

// interpreter, js and llvm all run it; stdout, stderr and the exit code must match.
function all(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  assert.equal(interp.status, 0, `the interpreter runs it: ${interp.stderr}`);
  const jout = join(dir, `j${n++}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${jout}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = spawnSync(process.execPath, [join(jout, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.stdout, interp.stdout, 'js stdout');
  assert.equal(js.status, interp.status, 'js exit code');
  if (ZIG) {
    const lout = join(dir, `l${n++}`);
    const lb = run([RUU, 'build', p, '--backend=llvm', `--out=${lout}`]);
    assert.equal(lb.status, 0, `llvm compiles it: ${lb.stderr}`);
    const ll = spawnSync(join(lout, 'program'), [], { encoding: 'utf8' });
    assert.equal(ll.stdout, interp.stdout, 'llvm stdout');
    assert.equal(ll.stderr, interp.stderr, 'llvm stderr');
    assert.equal(ll.status, interp.status, 'llvm exit code');
  }
  return interp;
}

test('a task is lazy: the body runs at await, not at the call', () => {
  const r = all(`async fn twice(n: int64) -> int64 {
  print("twice " + to_string(n));
  return n * 2;
}
async fn main() {
  let a = twice(21);
  print("built");
  let r = await a;
  print("got " + to_string(r));
}`);
  assert.equal(r.stdout, 'built\ntwice 21\ngot 42\n');
});

test('several awaits, a zero-argument async fn, and an await inside a while loop', () => {
  const r = all(`async fn add(a: int64, b: int64) -> int64 { return a + b; }
async fn zero() -> int64 { return 7; }
async fn main() {
  let x = await add(2, 3);
  let y = await zero();
  print(to_string(x + y));
  var i: int64 = 0;
  while i < 3 {
    let z = await add(i, 10);
    print(to_string(z));
    i = i + 1;
  }
}`);
  assert.equal(r.stdout, '12\n10\n11\n12\n');
});

test('a trap inside an async fn reports the same place and text as anywhere else', () => {
  const src = `async fn bad(n: int64) -> int64 {
  let v: Vec<int64> = Vec::from([1, 2]);
  let i = n as uint64;
  return v[i];
}
async fn main() {
  let x = await bad(5);
  print(to_string(x));
}`;
  const p = join(dir, `t${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  assert.notEqual(interp.status, 0);
  assert.match(interp.stderr, /:\d+:\d+: runtime error \[bounds\] index 5 out of bounds for length 2/);
  if (!ZIG) return;
  const out = join(dir, `t${n++}`);
  const b = run([RUU, 'build', p, '--backend=llvm', `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const ll = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.notEqual(ll.status, 0);
  // Same file:line:col and the same message: the trap crosses the task unchanged.
  assert.equal(ll.stderr.split('\n')[0], interp.stderr.split('\n')[0]);
});

test('an async fn that awaits nothing still runs through the task', () => {
  const r = all(`async fn plain(n: int64) -> int64 { return n + 1; }
async fn main() {
  let v = await plain(41);
  print(to_string(v));
}`);
  assert.equal(r.stdout, '42\n');
});
