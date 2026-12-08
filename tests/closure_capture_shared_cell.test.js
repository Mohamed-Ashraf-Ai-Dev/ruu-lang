// What a capture is, pinned by behaviour rather than by prose.
//
// A closure does not borrow the locals it captures: the local's storage is a cell on the heap, the
// closure holds that cell, and the local reads and writes it too. So a captured local's storage
// outlives the frame that declared it, and a write to the captured local is legal and visible to the
// closure. That is why the Closure kind carries no origins in the borrow checker (a capture is not a
// borrow) while the Block kind does (a block tail holding `&w` is an explicit borrow, and a later
// `&mut w` is refused).
//
// These three tests are the evidence for those three sentences. If one of them goes red, the model
// changed and the prose in docs/REFERENCE.md has to change with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const ZIG = llvmInternals.findZig();

function write(source) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-capture-cell-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, source);
  return { dir, file };
}

function check(source) {
  const { file } = write(source);
  const r = spawnSync(process.execPath, [ruu, 'check', file], { encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr ?? '', file };
}

function buildAndRun(source) {
  const { dir, file } = write(source);
  const b = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(dir, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// The closure is returned from the function that declared what it captured. If a capture were a
// borrow of a stack local, this would read dead storage; it reads the cell.
const ESCAPES = `fn make(k: int64) -> fn() -> int64 {
  var s: string = to_string(12);
  return ||->int64{return (len(s) as int64) + k;};
}
fn main() {
  let g = make(5);
  print(to_string(g()));
}
`;

// A write to the captured local after the closure exists, read back through the closure.
const WRITE_VISIBLE = `fn main() {
  var n: int64 = 0;
  let f = ||->int64{return n;};
  print(to_string(f()));
  n = 7;
  print(to_string(f()));
}
`;

const HEAD = `struct W { pairs: Vec<int64>, n: int64 }
fn touch(w: &mut W) { w.n = w.n + 1; }
`;

// The Block shape: the tail of a block holds `&w`, so the let owns an explicit shared borrow of w,
// and the mutable borrow on the next line is refused.
const BLOCK_TAIL = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  let r = { &w };
  touch(&mut w);
  print("{r.n}");
}
`;

// The Closure shape: the closure shares w's storage instead of borrowing it, so the same write is
// legal and the closure sees it.
const CLOSURE_SHARED = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  let f = || w.n;
  touch(&mut w);
  print(to_string(f()));
}
`;

test('a captured local lives in a cell that outlives the frame that declared it', { skip: !ZIG && 'Zig unavailable' }, () => {
  assert.equal(buildAndRun(ESCAPES), '7\n');
});

test('a write to a captured local is legal and the closure sees it', { skip: !ZIG && 'Zig unavailable' }, () => {
  assert.equal(buildAndRun(WRITE_VISIBLE), '0\n7\n');
});

test('a block tail holding an explicit borrow is still refused, and a sharing capture is not', { skip: !ZIG && 'Zig unavailable' }, () => {
  const refused = check(BLOCK_TAIL);
  assert.equal(refused.status, 1, 'the block tail must be refused');
  assert.match(refused.stderr, /main\.ruu:6:9: error\[E0702\]: cannot borrow 'w' mutably while it is already borrowed shared/);

  const allowed = check(CLOSURE_SHARED);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(buildAndRun(CLOSURE_SHARED), '1\n');
});
