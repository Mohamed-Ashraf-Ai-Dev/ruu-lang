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
// shapes assert zero growth, and the escaping-tail control asserts the block that hands its local
// out is not freed under the caller (MALLOC_PERTURB_ fills freed memory, so a wrong free reads back
// as garbage rather than as the same bytes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

const peakRssKb = (bin, arg) => new Promise((resolve, reject) => {
  const p = spawn(bin, [arg], { stdio: 'ignore', env: HARD });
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

const build = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return join(out, 'program');
};

const assertFlat = async (name, src, accAt40000) => {
  const bin = build(name, src);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), `acc ${accAt40000}`);
  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished');
  assert.ok(many.peak - base.peak < 4096, `${many.peak - base.peak} kB retained over 400,000 passes through a block whose last statement is an if`);
};

test('llvm: a struct read in a block that ends in an if is freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  await assertFlat('struct_tail', STRUCT_TAIL, 120000);
});

test('llvm: a fresh Vec in a block that ends in an if is freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  await assertFlat('vec_tail', VEC_TAIL, 800060000);
});

test('llvm: a fresh string in a block that ends in an if is freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  await assertFlat('string_tail', STRING_TAIL, 228894);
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
