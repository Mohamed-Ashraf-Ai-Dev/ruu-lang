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
// Two shapes are pinned here. A struct of scalars must be free of growth entirely. A struct with an
// array field is pinned by a bound rather than by zero: the caller now takes the block, but the
// array field's own block is still not freed - one 16-byte block per call, 6.4 MB over 400,000 - and
// that is a separate defect with its own row, not this rule. Before this change the same program
// retained four blocks per call, so the bound below is the assertion that the clone is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

test('llvm: a returned struct literal is taken, not cloned', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }

  const bin = build('scalars', SCALARS);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 120000');
  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished');
  assert.ok(many.peak - base.peak < 4096, `${many.peak - base.peak} kB retained over 400,000 calls of a callee that returns a struct literal`);
});

test('llvm: an array field in a returned struct literal does not block the take', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }

  const bin = build('arrayfield', ARRAY_FIELD);
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 80000');
  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished');
  // Measured on this program: 51,400 kB of peak growth with the result still cloned, 13,816 kB with
  // the take. The bound sits between them, and what remains is the array field's own block - one
  // 16-byte block per call, 6.4 MB of live blocks over 400,000 - which is a separate defect.
  assert.ok(many.peak - base.peak < 24000, `${many.peak - base.peak} kB retained over 400,000 calls - the result was still cloned`);
});
