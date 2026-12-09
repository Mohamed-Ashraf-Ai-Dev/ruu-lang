// Independent testing: the same generated program on the interpreter, js, llvm and wasm.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The toolchain gate follows tests/_fourway.js: a missing zig fails the lane instead of skipping
// it, so a checkout without zig cannot report this file green with the native backends never run.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genProgram } from '../tools/indep/gen.mjs';
import { runSeed, runInterp, build, vsRef, ROOT } from '../tools/indep/run.mjs';

const HAVE_ZIG = (() => {
  if (process.env.RUU_ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error('RUU_ZIG is not set, so the llvm and wasm lanes cannot run; set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine that cannot have zig');
})();

const dir = mkdtempSync(join(tmpdir(), 'ruu-indep-d-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const opts = { root: dir, backends: HAVE_ZIG ? ['js', 'llvm', 'wasm'] : ['js'], timeout: 60000, slow: 120000 };

test('generated programs agree on the interpreter, js, llvm and wasm, and with the model', () => {
  const bad = [];
  for (const seed of [1, 4, 5, 11]) {
    const res = runSeed(seed, opts);
    for (const f of res.findings) bad.push(`seed ${seed} [${f.target ?? '-'}] ${f.cls}: ${f.detail}`);
  }
  assert.deepEqual(bad, []);
});

// docs/REFERENCE.md section 7 used to say "llvm and wasm refuse a &dyn parameter, with
// `parameter 'animal' has a type this backend cannot represent`". That was not true on v1.0.0:
// both backends build the program and print the same lines as the interpreter. The reference
// paragraph now says what was measured; this test keeps it measured.
test('a &dyn parameter compiles and runs on llvm and wasm, and matches the interpreter', () => {
  const src = [
    'trait Named { fn name(&self) -> string; }',
    'struct C { label: string }',
    'struct D { label: string }',
    'impl Named for C { fn name(&self) -> string { return "c " + self.label; } }',
    'impl Named for D { fn name(&self) -> string { return "d " + self.label; } }',
    'fn describe(n: &dyn Named) -> string { return n.name(); }',
    'fn main() { print(describe(&C { label: "x" })); print(describe(&D { label: "y" })); }',
    '',
  ].join('\n');
  const f = join(dir, 'dyn.ruu');
  writeFileSync(f, src);
  const ref = runInterp(f, dir, 60000);
  assert.equal(ref.status, 0, `the interpreter runs it: ${ref.stderr}`);
  assert.equal(ref.stdout.toString('utf8'), 'c x\nd y\n');
  if (!HAVE_ZIG) return;
  for (const backend of ['llvm', 'wasm']) {
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, true, `${backend} refused a program it compiles on this tree: ${b.build?.stderr?.split('\n')[0]}`);
    assert.equal(vsRef(ref, b.run), null, `${backend} disagrees with the interpreter on a trait object`);
  }
});

// The program has to run cleanly for the doctored comparison to mean anything, and which seed does
// that is not stable: the generator's weights change, and seed 3 now includes the deliberate int64
// overflow trap, which exits 1 by design. This test used to pin seed 3 and started failing on a
// tree where nothing it tests had changed. It finds the first seed that runs cleanly instead, and
// fails loudly if none does, so a generator change cannot quietly leave the comparison unproved.
test('the comparator refuses a doctored backend output on a real program', () => {
  let ref = null;
  let seed = null;
  for (let s = 1; s <= 20 && ref === null; s++) {
    const f = join(dir, `doctored-${s}.ruu`);
    writeFileSync(f, genProgram(s).source);
    const r = runInterp(f, dir, 60000);
    if (r.status === 0) { ref = r; seed = s; }
  }
  assert.notEqual(seed, null, 'no seed in 1..20 produced a program that runs cleanly, so the doctored comparison has no subject');
  assert.equal(ref.status, 0, `seed ${seed} runs cleanly, which is why it was chosen`);
  const honest = { ...ref, stdout: Buffer.from(ref.stdout) };
  assert.equal(vsRef(ref, honest), null);
  const tampered = { ...ref, stdout: Buffer.concat([Buffer.from('0\n'), ref.stdout]) };
  assert.match(vsRef(ref, tampered), /stdout line 1/);
});

// A trait object made from a primitive impl - `impl Show for int32`, passed as `&dyn Show` - is
// a different story, and the backends disagree about it. The interpreter runs it. llvm and wasm
// refuse it at build with E-BACKEND at the Borrow site, which is the honest shape. js accepts the
// program and then fails at run time with `runtime error [internal] no implementation of 'show'
// for 'this value'`, which is filed as a defect: a build gate that says yes to a program the
// backend cannot run, reported as an internal error rather than a language diagnostic.
//
// The three refusal/behaviour pins below are true today. The js pin is deliberately a property
// rather than the current behaviour: js must either refuse at build or produce the interpreter's
// output byte for byte, and it must never print anything different. That stays green when js
// learns to refuse, and it goes red if the backend is "fixed" by dispatching to the wrong
// implementation - the failure mode a behaviour pin would have missed.
const PRIMITIVE_DYN = [
  'trait Show { fn show(&self) -> string; }',
  'impl Show for int32 { fn show(&self) -> string { return "i32:" + to_string(*self); } }',
  'struct S { n: int32 }',
  'impl Show for S { fn show(&self) -> string { return "S"; } }',
  'fn describe(x: &dyn Show) -> string { return x.show(); }',
  'fn main() { let a: int32 = 7; let s = S { n: 1 }; print(describe(&a)); print(describe(&s)); }',
  '',
].join('\n');

function primitiveDynProgram() {
  const f = join(dir, 'primitive-dyn.ruu');
  writeFileSync(f, PRIMITIVE_DYN);
  const ref = runInterp(f, dir, 60000);
  assert.equal(ref.status, 0, `the interpreter runs a primitive trait object: ${ref.stderr}`);
  assert.equal(ref.stdout.toString('utf8'), 'i32:7\nS\n');
  return { f, ref };
}

test('the interpreter runs a trait object made from a primitive impl', () => {
  primitiveDynProgram();
});

for (const backend of ['llvm', 'wasm']) {
  test(`${backend} refuses a primitive trait object at build with E-BACKEND`, () => {
    if (!HAVE_ZIG) return;
    const { f } = primitiveDynProgram();
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, false, `${backend} accepted a primitive trait object; if that is now supported, replace this pin with an output comparison`);
    const err = b.build.stderr;
    assert.match(err, /E-BACKEND/, `${backend} refused without an E-BACKEND diagnostic: ${err.split('\n')[0]}`);
    assert.match(err, new RegExp(`a trait object from this value is not in the ${backend} backend yet`), `${backend} refused for a different reason: ${err.split('\n')[0]}`);
  });
}

test('js never prints a different answer for a primitive trait object', () => {
  const { f, ref } = primitiveDynProgram();
  const b = build(f, 'js', dir, 60000);
  if (!b.ok) {
    // Refused at build: the shape llvm and wasm already have.
    assert.match(b.build.stderr, /E-BACKEND/);
    return;
  }
  const out = b.run.stdout.toString('utf8');
  if (b.run.status !== 0) {
    // Today's state: js accepts the program and stops at run time. Loud, and nothing wrong printed.
    assert.equal(out, '', `js failed at run time but printed output first: ${JSON.stringify(out)}`);
    assert.notEqual(b.run.stderr.toString('utf8').trim(), '', 'js failed at run time without a message');
    return;
  }
  assert.equal(vsRef(ref, b.run), null, 'js produced output that differs from the interpreter for a primitive trait object');
});
