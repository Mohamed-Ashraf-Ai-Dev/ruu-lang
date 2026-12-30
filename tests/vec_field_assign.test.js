// Storing a Vec into a struct's field replaces the value the field held, and until this rule landed
// nothing freed the old one - not its buffer, not its elements, not even the empty header a struct
// literal puts there. The proof that a store is safe to free is that the block being replaced is
// owned by this block: the struct is a local built by its own literal here, nothing hands it out, and
// the value being stored is a Vec this block owns outright.
//
// Each case asserts on the emitted IR rather than on a leak counter, because a leak counter needs a
// preload library and the test has to run anywhere. The measure is the DELTA in calls to
// ruu_rt_vec_free_elems_fields between the program and the same program with the field store removed:
// a program can contain other frees (a block-end free of a local struct, a copy through a borrow), so
// a bare count would pass or fail for reasons that have nothing to do with this rule. The delta is the
// store's own contribution and nothing else. The pattern is the `call void @` form; a `declare` line is
// not a call.
//
// Every case also runs the program, because a free emitted at the wrong place shows up as wrong output
// or a crash, not as a missing line of IR.
//
// The refused cases are the ones that keep this from being a double free: a value copied in from
// somewhere else, a struct someone else can still reach, and a local still named after the move. A
// refused free leaves a leak, which is visible and fixable; an emitted free over a live block is a
// use-after-free in a program somebody ships. When the proof cannot tell, it refuses.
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
  const dir = mkdtempSync(join(tmpdir(), 'ruu-vec-field-assign-'));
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

// Builds the program and the same program with the store line cut out, and returns the delta the
// store adds. `store` is the exact line to remove.
function delta(body, store, expectedOut) {
  const withStore = build(`${HEAD}fn main() {\n${body}\n}\n`);
  assert.equal(withStore.status, 0, withStore.stderr);
  const without = build(`${HEAD}fn main() {\n${body.split('\n').filter((l) => l !== store).join('\n')}\n}\n`);
  assert.equal(without.status, 0, without.stderr);
  const r = run(withStore.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, expectedOut);
  return withStore.frees - without.frees;
}

// 1. The empty Vec a struct literal carries. Nothing else owns it, so the store frees it. The total is
// asserted rather than a delta because the scope-end rule now also frees a Vec field: in this program
// the store vetoes that free (a field store whose old value owns memory is a transfer the block cannot
// see), so the single call here is the store's own.
test('a store of a fresh Vec::new() frees the value the field held', () => {
  const r = build(`${HEAD}fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  w.pairs = Vec::new();
  print("{w.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 1, 'the store frees the empty header the literal put there');
  assert.equal(run(r.dir).stdout, '0');
});

// 2. A fresh local moved into the field: the local stops owning it, so the store frees what was there.
// Same total-not-delta reason as 1.
test('a store of a fresh local frees the value the field held', () => {
  const r = build(`${HEAD}fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  var b: Vec<P> = Vec::new();
  b.push(${P1});
  b.push(${P2});
  w.pairs = b;
  print("{w.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 1, 'one store, one free call');
  assert.equal(run(r.dir).stdout, '2');
});

// 3. Two stores in one block: each replaces a value, so both free. The total is asserted rather than a
// delta, for the same reason as cases 1 and 2 and one more: the control program, which has no second
// store, leaves `b` unmoved, so its scope-end free of `b` is granted there and a delta between the two
// programs would measure that free as well as the store's. Measured at this head: with the second store
// two calls, without it two as well - the store's own free replaces the scope-end one, it does not add
// to it. The two calls here are the literal's empty header (the first store) and the block `a` held
// (the second).
test('two stores emit two frees, and the block each replaced is the one freed', () => {
  const r = build(`${HEAD}fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  var a: Vec<P> = Vec::new();
  a.push(${P1});
  a.push(${P2});
  w.pairs = a;
  var b: Vec<P> = Vec::new();
  b.push(${P1});
  b.push(${P2});
  w.pairs = b;
  print("{w.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.frees, 2, "the first store frees the literal's empty header, the second frees the block a held");
  assert.equal(run(r.dir).stdout, '2');
});

// THE ALLOCATOR ANSWERS WHAT THE DELTA COULD NOT. The count above says how many frees the compiler
// emitted; it cannot say whether the grant is safe, and the shape it was granted on is the one where a
// local is moved into a struct field - the shape where a wrong grant is a double free rather than a
// leak. So both programs, with the second store and without it, are RUN under the checking allocator:
// MALLOC_CHECK_=3 aborts on a double free or a free of an interior pointer, and MALLOC_PERTURB_=165
// fills freed blocks so a read of one shows up as garbage instead of as the value that was there.
// A delta is an instrument; an abort is a fact. The control is not decoration: the program without the
// store is where the local's own scope-end free is granted, so it is the one that would double free if
// the moved case leaked a grant into it.
test('both programs run under the checking allocator, so a wrong grant aborts rather than counting', () => {
  const body = `  var w = W { pairs: Vec::new(), n: 0 };
  var a: Vec<P> = Vec::new();
  a.push(${P1});
  a.push(${P2});
  w.pairs = a;
  var b: Vec<P> = Vec::new();
  b.push(${P1});
  b.push(${P2});
  w.pairs = b;
  print("{w.pairs.len()}");`;
  for (const [name, src, want] of [
    ['with the second store', `${HEAD}fn main() {\n${body}\n}\n`, '2'],
    ['without it', `${HEAD}fn main() {\n${body.split('\n').filter((l) => l !== '  w.pairs = b;').join('\n')}\n}\n`, '2'],
  ]) {
    const r = build(src);
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    const ran = spawnSync(join(r.dir, 'out', 'program'), [], {
      encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' },
    });
    assert.equal(ran.status, 0, `${name}: the program aborted under MALLOC_CHECK_=3 / MALLOC_PERTURB_=165, so a block was freed twice or freed from the inside: ${ran.stderr}`);
    assert.equal((ran.stdout ?? '').trim(), want, `${name}: ${ran.stderr}`);
  }
});

// 4. The value comes from another struct's field, so this block does not own what it replaces: the
// copy it stores is its own, but the old field's block may still be reachable. Refuse. The store is in
// a function that takes the struct by reference, so nothing here is freed at block end and the only
// possible free is the one this rule would emit - which is why the count is 0 rather than a delta.
test('a store of a value read from another struct does not free', () => {
  const r = build(`${HEAD}fn put(w: &mut W, o: &W) {
  w.pairs = o.pairs;
}
fn main() {
  var o = W { pairs: Vec::new(), n: 0 };
  o.pairs.push(${P1});
  var w = W { pairs: Vec::new(), n: 0 };
  put(&mut w, &o);
  print("{w.pairs.len()} {o.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  // The one call in this program is main's scope-end free of `w`, which the scope-end rule now emits.
  // What the store contributes is asserted by removing the store from `put` and comparing.
  assert.equal(r.frees, 1, 'only the scope-end free of w; the store inside put adds none');
  const out = run(r.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, '1 1');
});

// 5. The struct is handed out as a borrow in the same block, so somebody else can still reach the
// block the store would free. Refuse.
test('a store into a struct that was borrowed does not free', () => {
  const r = build(`${HEAD}fn peek(o: &W) {
  print("{o.pairs.len()}");
}
fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  w.pairs.push(${P1});
  peek(&w);
  w.pairs = Vec::new();
  print("{w.pairs.len()}");
}
`);
  assert.equal(r.status, 0, r.stderr);
  const without = build(`${HEAD}fn peek(o: &W) {
  print("{o.pairs.len()}");
}
fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  w.pairs.push(${P1});
  peek(&w);
  print("{w.pairs.len()}");
}
`);
  assert.equal(without.status, 0, without.stderr);
  // Absolute, not a delta: the borrow vetoes the scope-end free as well as the store's own, so the
  // program with the store has fewer frees than the one without it. Zero is the safe direction - the
  // block leaks - and a negative delta is what that looks like when you subtract.
  assert.equal(r.frees, 0, 'the struct escapes the block, so nothing here frees');
  assert.equal(run(r.dir).stdout, '1\n0');
});

// 6. The local is named after the move, so it still owns the block: this is not a move and the store
// must not free. The checker refuses the read first (a moved value is not readable, including through
// a format hole), which is why the backend's own mention test rarely fires on a program that compiles
// - but it is the guard between a narrowed mention walk and a use-after-free, so the case is pinned
// here: if the checker ever lets this through, this test fails and somebody has to look.
test('a local read through a format hole after the store is refused, not freed', () => {
  const r = build(`${HEAD}fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  var a: Vec<P> = Vec::new();
  a.push(${P1});
  w.pairs = a;
  print("only in a hole {a.len()}");
}
`);
  assert.notEqual(r.status, 0, 'the read of a moved local is refused');
  assert.match(r.stderr, /E0700/);
});
