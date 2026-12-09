// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Four shapes that hand a struct copy out of a Vec through one more expression than
// `let c = items[i]`: a block whose tail is the copy, an if whose branches yield one, a call
// whose callee returns a read out of its parameter, and a copied struct whose owned field is a
// nested struct. Each of them used to retain the copy's blocks - 92, 32, 127 and 96 bytes an
// iteration - because the free was inferred from the shape of the initializer and these shapes
// were not in it. The value now carries its own ownership, and the binding frees what the
// emitter actually copied.
//
// The check is retention, not allocation: peak RSS read from /proc while the program runs, at
// 200,000 and at 1,000,000 iterations on the same binary, so the comparison is 800,000 extra
// copies. 800,000 of the smallest leak here (32 bytes) is 25 MB, far over the bound. The same run also checks the arithmetic, because
// a free of a block somebody still holds shows up as a wrong answer or a crash, not as a number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

const peakRssKb = (bin, shape, arg) => new Promise((resolve, reject) => {
  const p = spawn(bin, [shape, arg], { stdio: 'ignore' });
  let peak = 0;
  const tick = setInterval(() => {
    try {
      const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8'));
      if (m) peak = Math.max(peak, Number(m[1]));
    } catch { /* the process is gone, or /proc is not this kind of system */ }
  }, 2);
  p.on('error', (e) => { clearInterval(tick); reject(e); });
  p.on('exit', (code) => { clearInterval(tick); resolve({ code, peak }); });
});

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

  for (const shape of ['block', 'if', 'call', 'nested']) {
    const few = await peakRssKb(bin, shape, '200000');
    const many = await peakRssKb(bin, shape, '1000000');
    assert.equal(few.code, 0, `${shape}: the 200,000-iteration run finished`);
    assert.equal(many.code, 0, `${shape}: the 1,000,000-iteration run finished`);
    // Both runs are on the same binary and differ only in 800,000 more copies. The smallest leak
    // measured here was 32 bytes a copy, so a leak is at least 25 MB of growth between the two;
    // the bound is a fraction of that, and a run that frees what it copies grows only by the
    // allocator's own slack.
    const grew = many.peak - few.peak;
    assert.ok(grew < 3000, `${shape}: 800,000 further copies retained ${grew} kB (${few.peak} -> ${many.peak})`);
  }
});
