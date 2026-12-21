// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Four shapes that hand a struct copy out of a Vec through one more expression than
// `let c = items[i]`: a block whose tail is the copy, an if whose branches yield one, a call
// whose callee returns a read out of its parameter, and a copied struct whose owned field is a
// nested struct. Each of them used to retain the copy's blocks - 92, 32, 127 and 96 bytes an
// iteration - because the free was inferred from the shape of the initializer and these shapes
// were not in it. The value now carries its own ownership, and the binding frees what the
// emitter actually copied.
//
// The check is the allocation count, not retention-as-a-peak: tools/leak/mtrack_live.c counts the
// blocks and bytes outstanding at exit, at 1,000,000 and at 2,000,000 iterations on the same
// binary. This test used to read peak RSS from /proc at 200,000 and 1,000,000 and assert the growth
// stayed under 3000 kB; a peak is a high-water mark, and 32 bytes a copy is one block a copy that a
// peak cannot count. The same run also checks the arithmetic against the interpreter, because a
// free of a block somebody still holds shows up as a wrong answer or a crash, not as a number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ownedcopy-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const SRC = `struct Thing { n: int64, xs: Vec<float64> }
struct Inner { xs: Vec<float64> }
struct Outer { n: int64, inner: Inner }

fn build() -> Vec<Thing> {
  var items: Vec<Thing> = Vec::new();
  var k: int64 = 0;
  while k < 4 {
    var xs: Vec<float64> = Vec::new();
    xs.push(1.0); xs.push(2.0); xs.push(3.0);
    items.push(Thing { n: k, xs: xs });
    k += 1;
  }
  return items;
}

fn pick(items: &Vec<Thing>, i: uint64) -> Thing {
  return items[i];
}

fn build_outer() -> Vec<Outer> {
  var items: Vec<Outer> = Vec::new();
  var k: int64 = 0;
  while k < 4 {
    var xs: Vec<float64> = Vec::new();
    xs.push(1.0); xs.push(2.0); xs.push(3.0);
    items.push(Outer { n: k, inner: Inner { xs: xs } });
    k += 1;
  }
  return items;
}

fn main() -> Result<()> {
  let args = os::args();
  let shape = args[0];
  let n = string::parse_int(args[1])?;
  let items = build();
  var acc: float64 = 0.0;
  var i: int64 = 0;
  if shape == "block" {
    while i < n {
      let c = { let t = items[(i % 4) as uint64]; t };
      acc = acc + c.xs[0] + (c.n as float64);
      i += 1;
    }
  } else if shape == "if" {
    while i < n {
      let c = if (i % 2) == 0 { items[(i % 4) as uint64] } else { items[((i + 1) % 4) as uint64] };
      acc = acc + c.xs[0] + (c.n as float64);
      i += 1;
    }
  } else if shape == "call" {
    while i < n {
      let c = pick(&items, (i % 4) as uint64);
      acc = acc + c.xs[0] + (c.n as float64);
      i += 1;
    }
  } else if shape == "nested" {
    let outers = build_outer();
    while i < n {
      let c = outers[(i % 4) as uint64];
      acc = acc + c.inner.xs[0] + (c.n as float64);
      i += 1;
    }
  } else {
    print("unknown shape {shape}");
    return core::err("shape", "unknown shape");
  }
  print("done {shape} {n} {acc}");
  return core::ok(());
}`;
const file = join(dir, 'owned_copy.ruu');
writeFileSync(file, SRC);

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, shape, arg, so) => {
  const r = spawnSync(bin, [shape, arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

test('llvm: a struct copy handed out of a block, an if, a call or a nested field is released', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const bin = join(out, 'program');

  // The answer is checked against the interpreter, which is the semantic reference: a free of a
  // block somebody still holds shows up here as a wrong number or a crash, not as a byte count.
  for (const shape of ['block', 'if', 'call', 'nested']) {
    const run = spawnSync(bin, [shape, '4000'], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${shape}: ${run.stderr}`);
    const ref = spawnSync(process.execPath, [RUU, 'run', file, '--cap=args', '--', shape, '4000'], { encoding: 'utf8' });
    assert.equal(ref.status, 0, `${shape} on the interpreter: ${ref.stderr}`);
    assert.equal(run.stdout.trim(), ref.stdout.trim(), `${shape} computes the same answer on llvm and the interpreter`);
  }

  const so = shim();
  for (const shape of ['block', 'if', 'call', 'nested']) {
    // Both counts carry seven-digit arguments, so the parsed argument strings are the same size and
    // the byte totals are comparable as well as the block counts.
    const few = live(bin, shape, '1000000', so);
    const many = live(bin, shape, '2000000', so);
    // Both runs are on the same binary and differ only in 1,000,000 more copies. The smallest leak
    // measured here was 32 bytes a copy - one block a copy - so a leak is 1,000,000 more blocks
    // outstanding between the two; a run that frees what it copies leaves the same count.
    for (const [r, n] of [[few, '1000000'], [many, '2000000']]) {
      assert.match(r.out, new RegExp(`^done ${shape} ${n} -?\\d+(\\.\\d+)?\\n$`), `${shape}: the ${n}-iteration loop must actually run`);
      assert.notEqual(r.out.trim(), `done ${shape} ${n} 0`, `${shape}: the ${n}-iteration loop must add something up`);
    }
    console.log(`${shape}: blocks ${few.blocks} at 1000000, ${many.blocks} at 2000000 (${((many.blocks - few.blocks) / 1000000).toFixed(3)} per copy); bytes ${few.bytes} -> ${many.bytes}`);
    assert.equal(many.blocks, few.blocks, `${shape}: 2,000,000 copies left ${many.blocks} blocks outstanding at exit, 1,000,000 left ${few.blocks}`);
    assert.equal(many.bytes, few.bytes, `${shape}: 2,000,000 copies left ${many.bytes} B outstanding at exit, 1,000,000 left ${few.bytes} B`);
  }
});
