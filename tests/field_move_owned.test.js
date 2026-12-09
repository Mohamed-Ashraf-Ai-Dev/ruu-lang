// Reading an owning field of a struct this block owns MOVES the value out. The checker has always
// said so - a read of the field afterwards is E0700 - but the backend cloned it, so the struct kept a
// block nobody freed while the binding owned a copy, and the store rule's free of "the value the field
// held" was freeing a block that the binding still owned.
//
// Three things had to agree, and each has a test here:
//   - the binding takes the value instead of cloning it (no deep clone in the IR);
//   - the struct does not free a field that was moved out of it at scope end;
//   - a store into that field does not free what the binding owns.
//
// The assertion on the clone is a string in the emitted IR, because that is where the difference is:
// a program that clones and one that moves print the same thing until something is freed twice, and
// the free counters are the same in both, so neither output nor counts can tell them apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const P1 = 'P { a: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] }';
const P2 = 'P { a: [2.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] }';
const HEAD = 'struct P { a: [float64; 8], b: [float64; 8] }\nstruct W { pairs: Vec<P>, n: int64 }\n';

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-move-field-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  let ll = '';
  if (r.status === 0) ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  return {
    dir, status: r.status, stderr: r.stderr ?? '', ll,
    frees: (ll.match(/call void @ruu_rt_vec_free_elems_fields/g) ?? []).length,
    clones: (ll.match(/call ptr @ruuh_dclone_struct/g) ?? []).length,
  };
}

function run(dir) {
  const r = spawnSync(join(dir, 'out', 'program'), [], { encoding: 'utf8' });
  return { status: r.status, stdout: (r.stdout ?? '').trim(), stderr: r.stderr ?? '' };
}

// 1. The binding takes the value: no deep clone in the module, and the value is still readable.
test('a field read on an owned struct moves instead of cloning', () => {
  const r = build(`${HEAD}fn main() {
  var s = W { pairs: Vec::new(), n: 0 };
  s.pairs.push(${P1});
  let v: Vec<P> = s.pairs;
  print("{v.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.clones, 0, 'the binding took the block, it did not copy it');
  assert.equal(run(r.dir).stdout, '1');
});

// 2. The struct does not free the field the binding owns at scope end.
test('a field moved out is not freed again at scope end', () => {
  const r = build(`${HEAD}fn main() {
  var s = W { pairs: Vec::new(), n: 0 };
  s.pairs.push(${P1});
  let v: Vec<P> = s.pairs;
  print("{v.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 1, 'exactly one element-fields free: the binding that took the value');
  const out = run(r.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, '1');
});

// 3. A store into a field whose value was moved out does not free what the binding owns. The one free
// in this program is the binding's, at block end; the store contributes none.
test('a store into a field that was moved out does not free', () => {
  const r = build(`${HEAD}fn main() {
  var s = W { pairs: Vec::new(), n: 0 };
  s.pairs.push(${P1});
  let v: Vec<P> = s.pairs;
  var a: Vec<P> = Vec::new();
  a.push(${P2});
  s.pairs = a;
  print("{v.len()} {s.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.clones, 0, 'still a move, not a copy');
  assert.equal(r.frees, 1, 'the binding frees once; the store adds nothing');
  const out = run(r.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, '1 1');
});

// 4. The move is real to the checker too: reading the field afterwards is refused, which is the rule
// the backend now agrees with rather than works around.
test('reading the field after the move is refused', () => {
  const r = build(`${HEAD}fn main() {
  var s = W { pairs: Vec::new(), n: 0 };
  s.pairs.push(${P1});
  let v: Vec<P> = s.pairs;
  print("{v.len()} {s.pairs.len()}");
}
`);
  assert.notEqual(r.status, 0, 'the read of a moved field is refused');
  assert.match(r.stderr, /E0700/);
});
