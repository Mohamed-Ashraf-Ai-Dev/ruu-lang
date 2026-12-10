// A `let` in the branch of an if used as a value was never marked for release. The statement form
// lowers through branch(), which calls markFreeLets on the branch's statements; the value form went
// through branchValue(), which emitted the statements straight away, so every local bound in an
// expression-position branch was allocated and never freed - once per evaluation. A branch that
// yields a scalar cannot carry the local out with it, so the free belongs at the end of the branch.
//
// Two fixtures in one file: the plain Vec built inside an expression-position branch, and beside it
// the same branch with a closure capturing that Vec, so the fix is measured on the shape that made
// the leak visible and on the shape that carries a capture cell out of the same scope.
//
// The check is the allocation count, not retention: the program is run at 200,000 and at 400,000
// evaluations under tools/leak/mtrack_live.c, and the blocks and bytes outstanding at exit must be
// identical. One leaked 100-element Vec is 1,048 bytes, so an unfixed build would leave 200,000 more
// blocks outstanding at the larger count. This used to assert peak RSS grew by less than 20000 kB,
// which is a high-water mark and cannot see a one-block-per-evaluation leak at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ifexprfree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// A 100-element Vec per evaluation: 800 bytes of elements plus the header.
const LOOP = `fn main() {
  let args = os::args();
  var n: int64 = 200000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var acc: int64 = 0;
  var k: int64 = 0;
  while k < n { acc = acc + PICK(true); k = k + 1; }
  print("acc={acc}");
}`;

const PLAIN = `fn pick(c: bool) -> int64 {
  if c {
    var v: Vec<int64> = Vec::new();
    var i: int64 = 0;
    while i < 100 { v.push(i); i = i + 1; }
    v.len() as int64
  } else {
    0
  }
}
` + LOOP.replace('PICK', 'pick');

const CAPTURED = `fn pickc(c: bool) -> int64 {
  if c {
    var v: Vec<int64> = Vec::new();
    var i: int64 = 0;
    while i < 100 { v.push(i); i = i + 1; }
    let f = || -> int64 { return v.len() as int64; };
    f()
  } else {
    0
  }
}
` + LOOP.replace('PICK', 'pickc');

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, arg, so) => {
  const r = spawnSync(bin, [arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

for (const [name, file0, src] of [['a Vec local in the branch', 'plain.ruu', PLAIN], ['a closure capturing the branch local', 'captured.ruu', CAPTURED]]) {
  test(`llvm: ${name} is released at the end of an if-expression branch`, async (t) => {
    const a = getBackend('llvm').available();
    if (!a.ok) { t.skip(a.reason); return; }
    const file = join(dir, file0);
    writeFileSync(file, src);
    const out = join(dir, file0.replace(/\.ruu$/, ''));
    const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const bin = join(out, 'program');

    // Each evaluation adds the branch's 100 elements, so the sum is 100 * n: the value must be
    // right at both sizes, so a free that lands early shows up as a wrong sum
    // rather than as a fast run.
    for (const [n, want] of [['0', 'acc=0'], ['200000', 'acc=20000000']]) {
      const run = spawnSync(bin, [n], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), want);
    }

    const so = shim();
    // Six-digit arguments in both runs, so the parsed argument strings are the same size and the
    // byte totals are comparable as well as the block counts.
    const few = live(bin, '200000', so);
    const many = live(bin, '400000', so);
    assert.equal(few.out, 'acc=20000000\n', 'the 200,000-evaluation loop must actually run');
    assert.equal(many.out, 'acc=40000000\n', 'the 400,000-evaluation loop must actually run');
    console.log(`blocks: ${few.blocks} at 200000, ${many.blocks} at 400000 (${((many.blocks - few.blocks) / 200000).toFixed(3)} per evaluation); bytes: ${few.bytes} -> ${many.bytes}`);
    assert.equal(many.blocks, few.blocks, `400,000 evaluations left ${many.blocks} blocks outstanding at exit, 200,000 left ${few.blocks}`);
    assert.equal(many.bytes, few.bytes, `400,000 evaluations left ${many.bytes} B outstanding at exit, 200,000 left ${few.bytes} B`);
  });
}
