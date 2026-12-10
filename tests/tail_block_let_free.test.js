// A block's lets end when the block ends - including a block whose last statement is an expression.
//
// markFreeLets was only called for a block with no tail, and a trailing `if` (or any trailing
// expression) makes the block's last node its tail. So every struct, Vec and string declared in
// such a block was never marked, and never freed:
//
//   if jt.alive {
//     let ba = w.bodies[jt.a as uint64];   // a clone of the element
//     if ba.sleeping && bb.sleeping { }    // <- the block's tail: the let above is never marked
//   }
//
// That shape is most of the physics bench's remaining per-step retention: 2,533,322 B live at exit
// after 1 step and 23,055,052 B after 10, slope 2,280,192 B a step, before; 1,624,970 B and
// 13,971,532 B, slope 1,371,840 B a step, after (200 bodies, 1/4/10 steps, checksum unchanged).
// Allocation volume does not move - this frees the clone, it does not avoid it.
//
// The fix marks the lets with the tail in view and flushes after a unit-typed tail, because a block
// that produces a value can be producing the local itself. Both halves are pinned here: the three
// shapes assert no growth, and the escaping-tail control asserts the block that hands its local
// out is not freed under the caller (MALLOC_PERTURB_ fills freed memory, so a wrong free reads back
// as garbage rather than as the same bytes).
//
// The measurement is the allocation count, not peak RSS: tools/leak/mtrack_live.c counts the blocks
// and bytes outstanding at exit, at 200,000 and at 400,000 passes. This used to assert peak RSS grew
// by less than 4096 kB, a high-water mark blind to a one-block-per-pass leak.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-tailblock-'));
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

// A struct read out of a Vec, inside a block whose tail is an `if`.
const STRUCT_TAIL = `struct B { x: int64, y: int64 }
struct W { bodies: Vec<B> }

fn touch(w: &W) -> int64 {
  var r: int64 = 0;
  if w.bodies.len() > 0 {
    let b = w.bodies[0];
    if b.x > 0 { r = b.x + b.y; }
  }
  return r;
}

fn main() {
  var w = W { bodies: Vec::new() };
  w.bodies.push(B { x: 1, y: 2 });
${HEAD}    acc = acc + touch(&w);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// The same block shape with a fresh Vec and with a fresh string in it.
const VEC_TAIL = `fn build(n: int64) -> int64 {
  var r: int64 = 0;
  if n > 0 {
    var v: Vec<int64> = Vec::new();
    v.push(n);
    r = v[0] + (v.len() as int64);
    if r > 0 { r += 0; }
  }
  return r;
}

fn main() {
${HEAD}    acc = acc + build(i + 1);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

const STRING_TAIL = `fn label(n: int64) -> int64 {
  var r: int64 = 0;
  if n > 0 {
    let s: string = "v" + to_string(n);
    r = len(s) as int64;
    if r > 0 { r += 0; }
  }
  return r;
}

fn main() {
${HEAD}    acc = acc + label(i + 1);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// The control: the block's tail IS the local, so the block hands its block out and nothing may be
// freed. Reading it back through a copy that a wrong free would have poisoned.
const ESCAPING_TAIL = `struct B { x: int64, y: int64 }
struct W { bodies: Vec<B> }

fn hand_out(w: &W) -> B {
  let b = { let c = w.bodies[0]; c };
  return b;
}

fn main() {
  var w = W { bodies: Vec::new() };
  w.bodies.push(B { x: 7, y: 11 });
${HEAD}    let b = hand_out(&w);
    acc = acc + b.x * 100 + b.y;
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
  const r = spawnSync(bin, [arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, ...HARD } });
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

// counted is the printed sum at 200,000 and at 400,000 passes; null where the sum depends on the
// width of the number in the string, so the exact value stays the one asserted at 40,000.
const assertFlat = async (name, src, accAt40000, counted) => {
  const bin = build(name, src);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), `acc ${accAt40000}`);
  const so = shim();
  // Six-digit arguments in both runs, so the parsed argument strings are the same size and the byte
  // totals are comparable as well as the block counts.
  const few = live(bin, '200000', so);
  const many = live(bin, '400000', so);
  if (counted) {
    assert.equal(few.out, `acc ${counted[0]}\n`, 'the 200,000-pass loop must actually run');
    assert.equal(many.out, `acc ${counted[1]}\n`, 'the 400,000-pass loop must actually run');
  } else {
    // The loop ran and produced a sum: 'acc 0' is what a program that never entered it prints.
    assert.match(few.out, /^acc \d+\n$/, `the 200,000-pass loop must actually run: ${JSON.stringify(few.out)}`);
    assert.match(many.out, /^acc \d+\n$/, `the 400,000-pass loop must actually run: ${JSON.stringify(many.out)}`);
    assert.notEqual(few.out.trim(), 'acc 0', 'the 200,000-pass loop must actually run');
    assert.notEqual(many.out.trim(), 'acc 0', 'the 400,000-pass loop must actually run');
  }
  console.log(`blocks: ${few.blocks} at 200000, ${many.blocks} at 400000 (${((many.blocks - few.blocks) / 200000).toFixed(3)} per pass); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `400,000 passes left ${many.blocks} blocks outstanding at exit, 200,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `400,000 passes left ${many.bytes} B outstanding at exit, 200,000 left ${few.bytes} B`);
};

test('llvm: a struct read in a block that ends in an if is freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  await assertFlat('struct_tail', STRUCT_TAIL, 120000, [600000, 1200000]);
});

test('llvm: a fresh Vec in a block that ends in an if is freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  await assertFlat('vec_tail', VEC_TAIL, 800060000, [20000300000, 80000600000]);
});

test('llvm: a fresh string in a block that ends in an if is freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  await assertFlat('string_tail', STRING_TAIL, 228894, null);
});

test('llvm: a block that hands its local out as its value is not freed', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const bin = build('escaping_tail', ESCAPING_TAIL);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  // 711 per iteration, read back after the block that declared the block: a free here shows up as
  // MALLOC_PERTURB_'s pattern, not as the value.
  assert.equal(run.stdout.trim(), 'acc 28440000');
});
