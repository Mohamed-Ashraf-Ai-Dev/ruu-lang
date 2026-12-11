// A callee that returns a struct literal hands back a block the caller owns, so the caller takes it
// instead of cloning it - and the literal's fields have to clear the same test for that to hold.
//
// freshStructReturn accepted a literal only when every aggregate field's value was "fresh", and its
// freshFieldValue knew a handful of node kinds but not the two that matter here:
//   * an array literal is 'ArrayLit', not 'Literal', so `Pair { ax: [0.0, 0.0], ... }` was refused;
//   * a number is 'IntLit' / 'FloatLit', not 'Literal', so every element of such an array was
//     refused as well.
// The result was that a helper like `fn empty_pair() -> Pair { return Pair { ax: [0.0, 0.0] } }` cost
// the caller TWO blocks per call - the callee's and a clone of it - which is most of the physics
// bench's per-step leak: 2,940,928 B per step before, 2,280,192 B per step after (200 bodies,
// 1/4/10 steps, checksum unchanged).
//
// Both shapes assert zero growth, and both go red without the change. The array-field shape was
// pinned by a bound for one commit while the field's own block was still unfreed; the free landed in
// the commit after it (ownedStructFieldFrees was missing the array case that
// ownedStructFieldFreesFromType already had), and the bound was deleted rather than loosened. A
// bound that outlives the cause it was written for hides the next regression, so if this test ever
// needs one again it says here what closes it.
//
// The measurement is the allocation count, not peak RSS: tools/leak/mtrack_live.c counts the blocks
// and bytes outstanding at exit, at 400,000 and at 800,000 calls. This test used to assert peak RSS
// grew by less than 4096 kB, a high-water mark that cannot see a one-block-per-call leak - and a
// clone per call is exactly that shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-callresult-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

const HEAD = `  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
`;

const SCALARS = `struct B { x: int64, y: int64 }
fn mk() -> B { return B { x: 1, y: 2 }; }
fn main() {
${HEAD}    let a = mk();
    acc = acc + a.x + a.y;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

const ARRAY_FIELD = `struct A { x: int64, p: [float64; 2] }
fn mk() -> A { return A { x: 1, p: [1.0, 2.0] }; }
fn main() {
${HEAD}    let a = mk();
    acc = acc + a.x + (a.p[0] as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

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

const build = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return join(out, 'program');
};

test('llvm: a returned struct literal is taken, not cloned', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }

  const bin = build('scalars', SCALARS);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 120000');
  const so = shim();
  // Six-digit arguments in both runs, so the parsed argument strings are the same size and the byte
  // totals are comparable as well as the block counts.
  const few = live(bin, '400000', so);
  const many = live(bin, '800000', so);
  assert.equal(few.out, 'acc 1200000\n', 'the 400,000-call loop must actually run');
  assert.equal(many.out, 'acc 2400000\n', 'the 800,000-call loop must actually run');
  console.log(`blocks: ${few.blocks} at 400000, ${many.blocks} at 800000 (${((many.blocks - few.blocks) / 400000).toFixed(3)} per call); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `800,000 calls of a callee that returns a struct literal left ${many.blocks} blocks outstanding, 400,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `800,000 calls left ${many.bytes} B outstanding, 400,000 left ${few.bytes} B`);
});

test('llvm: an array field in a returned struct literal does not block the take', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }

  const bin = build('arrayfield', ARRAY_FIELD);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 80000');
  const so = shim();
  const few = live(bin, '400000', so);
  const many = live(bin, '800000', so);
  assert.equal(few.out, 'acc 800000\n', 'the 400,000-call loop must actually run');
  assert.equal(many.out, 'acc 1600000\n', 'the 800,000-call loop must actually run');
  // 51,400 kB of peak growth with the result cloned, 13,816 kB with the take but the field block
  // still unfreed, 0 with both. Zero is the assertion now, counted in blocks: a clone per call is
  // one block per call, which a peak could not see.
  console.log(`blocks: ${few.blocks} at 400000, ${many.blocks} at 800000 (${((many.blocks - few.blocks) / 400000).toFixed(3)} per call); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `800,000 calls of a callee that returns a literal with an array field left ${many.blocks} blocks outstanding, 400,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `800,000 calls left ${many.bytes} B outstanding, 400,000 left ${few.bytes} B`);
});
