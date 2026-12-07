// Property laws in CI: 16 algebraic identities on random operands, on every backend.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The laws live in tools/indep/prop.mjs. This file puts a fixed slice of them in the suite, and
// feeds the checker a law that is deliberately false so the gate is seen refusing as well as
// passing.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { propProgram, runProps } from '../tools/indep/prop.mjs';
import { runInterp } from '../tools/indep/run.mjs';

const HAVE_ZIG = (() => {
  if (process.env.RUU_ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error('RUU_ZIG is not set, so the llvm and wasm lanes cannot run; set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine that cannot have zig');
})();

const dir = mkdtempSync(join(tmpdir(), 'ruu-prop-t-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const backends = HAVE_ZIG ? ['js', 'llvm', 'wasm'] : ['js'];

test('every law holds on every backend for several operand sets', () => {
  const bad = [];
  for (const seed of [1, 2, 3]) {
    const r = runProps(seed, { root: dir, backends, timeout: 60000 });
    for (const f of r.findings) bad.push(`seed ${seed} [${f.target ?? '-'}] ${f.cls}: ${f.detail}`);
  }
  assert.deepEqual(bad, []);
});

test('the law checker reports a false law instead of passing it', () => {
  const p = propProgram(1);
  const broken = p.source.replace('a + b == b + a', 'a + b == b + a + 1');
  assert.notEqual(broken, p.source, 'the law was found in the generated program');
  const f = join(dir, 'broken-law.ruu');
  writeFileSync(f, broken);
  const r = runInterp(f, dir, 60000);
  assert.equal(r.status, 0, 'the broken law still runs; it is the value that is wrong');
  const lines = r.stdout.toString('utf8').split('\n').filter((l) => l !== '');
  assert.ok(lines.includes('false'), 'a false law must print false, so the gate can see it');
  assert.notEqual(lines[0], 'true');
});
