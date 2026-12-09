// A local struct's Vec field is freed at scope end only when this block can prove it owns every
// element in it. The proof is stricter than for a Vec of scalars, because an element built somewhere
// else would have its own fields freed here - a free over a live block is corruption, a missing free
// is a number - so anything the scan cannot decide keeps the leak.
//
// What the proof allows: the field starts as a fresh `Vec::new()` in the struct literal, every use of
// it in the block is `push` with a struct literal, `len` or `is_empty`, and every write through an
// index stores a struct literal. What it refuses: an element from a local, a `pop` or `get` that
// hands an element out, a borrow of the field, and a closure anywhere in the block.
//
// The case that made this worth writing: a struct with a `Vec<P>` field created and dropped in a loop
// leaked 5 blocks and 232 bytes per iteration, unbounded. The loop fixture below is that shape, and
// the assertion is the emitted element-fields free plus the program's own output; the leak counter
// needs a preload library, so it stays out of the test and the numbers live in the commit message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const P1 = 'P { a: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] }';
const HEAD = 'struct P { a: [float64; 8], b: [float64; 8] }\nstruct W { pairs: Vec<P>, n: int64 }\n';

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-struct-vec-scope-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  let frees = -1;
  if (r.status === 0) {
    const ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
    frees = (ll.match(/call void @ruu_rt_vec_free_elems_fields/g) ?? []).length;
  }
  return { dir, status: r.status, stderr: r.stderr ?? '', frees };
}

function run(dir) {
  const r = spawnSync(join(dir, 'out', 'program'), [], { encoding: 'utf8' });
  return { status: r.status, stdout: (r.stdout ?? '').trim(), stderr: r.stderr ?? '' };
}

// 1. The field is built here and every element is a literal: freed at scope end, once per pass.
test('a struct Vec field built from literals is freed at scope end', () => {
  const r = build(`${HEAD}fn main() {
  var total: uint64 = 0;
  for i in 0..100 {
    var s = W { pairs: Vec::new(), n: 0 };
    s.pairs.push(${P1});
    total = total + s.pairs.len();
  }
  print("{total}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 1, 'one element-fields free in the loop body');
  const out = run(r.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, '100');
});

// 2. The element was copied out of a plain Vec local, so it was not built in the struct's block and
// its fields are not that block's to free.
test('a struct Vec field holding a copied element is not freed', () => {
  const r = build(`${HEAD}fn main() {
  var src: Vec<P> = Vec::new();
  src.push(${P1});
  var p = src[0];
  var s = W { pairs: Vec::new(), n: 0 };
  s.pairs.push(p);
  print("{s.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 0, 'the element was built elsewhere');
  assert.equal(run(r.dir).stdout, '1');
});

// 3. A closure in the block could push into the field from somewhere this scan cannot see.
test('a struct Vec field in a block with a closure is not freed', () => {
  const r = build(`${HEAD}fn main() {
  var s = W { pairs: Vec::new(), n: 0 };
  s.pairs.push(${P1});
  let f = |x: int64| { print("{x}"); };
  f(1);
  print("{s.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 0, 'a closure makes the element set unprovable');
  assert.equal(run(r.dir).stdout, '1\n1');
});

// 4. The field is handed out mutably, so a push inside the callee is invisible to this scan.
test('a struct Vec field borrowed mutably is not freed', () => {
  const r = build(`${HEAD}fn add(v: &mut Vec<P>) {
  v.push(${P1});
}
fn main() {
  var s = W { pairs: Vec::new(), n: 0 };
  add(&mut s.pairs);
  print("{s.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 0, 'the field escaped through a borrow');
  assert.equal(run(r.dir).stdout, '1');
});
