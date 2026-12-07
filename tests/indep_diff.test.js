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

// docs/REFERENCE.md section 7 says "llvm and wasm refuse a &dyn parameter, with `parameter
// 'animal' has a type this backend cannot represent`". On v1.0.0 that is no longer true: both
// backends build the program and print the same two lines as the interpreter. The behaviour is
// what this test pins; the doc claim is reported as a defect in the branch report rather than
// edited here, because changing what the reference says is a separate decision.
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

test('the comparator refuses a doctored backend output on a real program', () => {
  const p = genProgram(3);
  const f = join(dir, 'doctored.ruu');
  writeFileSync(f, p.source);
  const ref = runInterp(f, dir, 60000);
  assert.equal(ref.status, 0);
  const honest = { ...ref, stdout: Buffer.from(ref.stdout) };
  assert.equal(vsRef(ref, honest), null);
  const tampered = { ...ref, stdout: Buffer.concat([Buffer.from('0\n'), ref.stdout]) };
  assert.match(vsRef(ref, tampered), /stdout line 1/);
});
