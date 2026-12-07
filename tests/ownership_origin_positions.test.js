// The origins visitor is what tells the borrow checker where a reference came from. A node kind with
// no case there lost its origin in silence, so a borrow created in that position was invisible and
// E0702 could be bypassed through it. The block tail is the case with a behaviour test that proves
// it: with `case 'Block'` reduced to an empty origin the borrow below is not seen and the program
// builds, and with the tail's origin it is refused. The mirror case - the same block holding a
// value, not a reference - must keep building, so the refusal is about the borrow and not about
// blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(source) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-origin-pos-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, source);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { dir, status: r.status, stderr: r.stderr ?? '' };
}

const HEAD = `struct P { a: [float64; 8], b: [float64; 8] }
struct W { pairs: Vec<P>, n: int64 }
fn touch(w: &mut W) { w.n = w.n + 1; }
`;

// Line 6 borrows w through a block tail; the mutable borrow on line 7 must be refused.
const BLOCK_TAIL = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  let r = { &w };
  touch(&mut w);
  print("{r.n}");
}
`;

// The mirror: the same block, holding a value instead of a reference.
const BLOCK_VALUE = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  let n = { w.n };
  touch(&mut w);
  print("{n} {w.n}");
}
`;

test('a borrow created in a block tail is seen by the borrow checker', () => {
  const r = build(BLOCK_TAIL);
  assert.notEqual(r.status, 0, 'the build must fail');
  assert.match(r.stderr, /error\[E0702\]: cannot borrow 'w' mutably while it is already borrowed shared/);
  assert.match(r.stderr, /main\.ruu:7:/);
});

test('a block tail holding a value still builds and runs', () => {
  const r = build(BLOCK_VALUE);
  assert.equal(r.status, 0, r.stderr);
  const run = spawnSync(join(r.dir, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '0 1');
});
