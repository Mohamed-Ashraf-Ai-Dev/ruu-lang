// A shallow clone's string copy, in the three places it still has no owner: a value passed as a
// call argument, a value returned, and a value placed in a tuple. This file is a REPRODUCER SET,
// not a fix: each row records the leak with its measured slope so the class cannot be declared
// closed while these numbers stand.
//
// The clone dups every string slot it descends into (DUP_FOR in compiler/backend/llvm.js), and
// maybeClone marks the copy as owned only when the value is BOUND to a local, which is where the
// binding releases it. Anywhere else the copy is made and nothing is registered against it, so the
// block the clone allocated and the string it copied are both retained for the life of the process.
//
// Every number here is a slope from the exact counter (tools/leak/mtrack_live.c over malloc/free)
// at 2000 against 4000 iterations of the same program, so a single reading cannot pass for a rate.
// When a shape is fixed, its row moves and this file says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-clone-escape-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

// One build, one run: the live blocks and requested bytes at exit, and what the program printed.
function run(src, iterations, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `run crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(src, so) {
  const a = run(src, 2000, so), b = run(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: a.out };
}

// The string is built at runtime on purpose: a literal field is a pointer into the program's own
// data and owns no block, so a fixture built from literals would measure nothing at all.
const make = `fn make(k: int32) -> string {
  var t = to_string(7);
  t = t + "abcd";
  if k == 0 { return "z"; }
  return t;
}
`;
const S = `struct S { n: int32, s: string, }
`;

test('the copy a shallow clone makes when the value leaves the binding', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this file is the only reproducer set for the clone-copy class');
  assert.ok(have('cc'), 'a C compiler is missing: the exact counter is built from tools/leak/mtrack_live.c');
  const so = shim();
  const shapes = {
    // Passed as a call argument: `take(b)` clones b, the callee reads it, and the clone dies inside
    // the callee. 1.00 block / 32.00 B an iteration is the copy's block and its string.
    arg: { src: `${S}${make}fn take(x: S) -> int64 { return (x.n as int64) + (len(x.s) as int64); }
fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let b = S { n: 1, s: make(1) };
    acc = acc + take(b);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`, want: { blocks: 1, bytes: 32, out: 'acc 12000' } },
    // Returned: `let c = b; return c` clones in the callee and hands the clone out, so the caller
    // holds a copy whose block and string nobody releases. 2.00 / 48.00.
    ret: { src: `${S}${make}fn pick(b: S) -> S { let c = b; return c; }
fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let b = S { n: 1, s: make(1) };
    let p = pick(b);
    acc = acc + (len(p.s) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`, want: { blocks: 2, bytes: 48, out: 'acc 10000' } },
    // A tuple element: the tuple clones the struct it holds, and the tuple dies at the end of the
    // loop body with the copy still inside it. 3.00 / 64.00 - the copy's block, its string, and the
    // tuple block itself, which is the same class one level out.
    tup: { src: `${S}${make}fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let b = S { n: 1, s: make(1) };
    let t = (b, 1);
    acc = acc + (len(t.0.s) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`, want: { blocks: 3, bytes: 64, out: 'acc 10000' } },
  };
  for (const [name, { src, want }] of Object.entries(shapes)) {
    const got = perIteration(src, so);
    assert.equal(got.out, want.out, `${name}: printed ${JSON.stringify(got.out)} want ${JSON.stringify(want.out)}`);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks} (the copy this shape makes is still retained; a fix moves this row)`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
  }
});
