// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-tensor-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const exec = (file, args) => {
  const r = spawnSync(file, args, { encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, `${file} ${args.join(' ')}\n${r.stderr}\n${r.stdout}`);
  assert.equal(r.stderr.replace(/^ruu: compiling the runtime for this build (.+)\n/, ''), '');
  return r.stdout.trim();
};
const ruu = (...a) => exec(process.execPath, ['--no-warnings', 'bin/ruu.js', ...a]);
function run(backend, name, file) {
  if (backend === 'interp') return ruu('run', file);
  const out = join(dir, `${name}-${backend}`);
  ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  return backend === 'llvm' ? exec(join(out, 'program'), [])
    : exec(process.execPath, ['--no-warnings', join(out, 'program.mjs')]);
}
for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`tensor operations and reverse-mode gradients on ${b}`, { skip }, () => {
    assert.equal(run(b, 'ops', 'tests/stdruu/tensor_ops.ruu'), 'TENSOR PASS');
  });
  // Shapes and strides: a wrong stride, a wrong axis, or an elementwise op that accepts mismatched
  // shapes reddens this. Every check in the program names itself in its failure line.
  test(`tensor shapes and strides on ${b}`, { skip }, () => {
    assert.equal(run(b, 'shapes', 'tests/stdruu/tensor_shapes.ruu'), 'SHAPES PASS');
  });
  test(`a two-layer model learns on ${b}`, { skip }, () => {
    const lines = run(b, 'train', 'examples/tensor/train.ruu').split('\n');
    assert.equal(lines.length, 17);
    const check = lines.shift().match(/^gradient max abs diff (\S+)$/);
    assert.ok(check);
    const err = Number(check[1]);
    assert.ok(err >= 0 && err <= 1e-9, check[0]);
    let prev = Infinity;
    for (const [i, line] of lines.entries()) {
      const m = line.match(/^epoch (\d+) mse (\S+)$/);
      assert.ok(m, line);
      assert.equal(Number(m[1]), i);
      const loss = Number(m[2]);
      assert.ok(Number.isFinite(loss) && loss > 0 && loss < prev, line);
      if (i === 0) assert.ok(Math.abs(loss - 0.09876134446632742) < 1e-12, line);
      prev = loss;
    }
    assert.ok(prev < 1e-7);
  });
}
