// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The Q8_0, Q4_0 and F16 block decoders on hand-built blocks, on every backend. A wrong scale
// decode, a wrong nibble order, a wrong sign or a decoder that accepts a partial block turns this
// red with the check's own name in the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-quant-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const exe = resolve('bin/ruu.js');
const app = resolve('tests/stdruu/quant_blocks.ruu');

const exec = (file, args) => {
  const r = spawnSync(file, args, { encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, `${file} ${args.join(' ')}\n${r.stderr}\n${r.stdout}`);
  assert.equal(r.stderr.replace(/^ruu: compiling the runtime for this build (.+)\n/, ''), '');
  return r.stdout.trim();
};
const ruu = (...a) => exec(process.execPath, ['--no-warnings', exe, ...a]);

function run(backend, name) {
  if (backend === 'interp') return ruu('run', app, '--module-root=compiler/stdruu');
  const out = join(dir, name);
  ruu('build', app, `--backend=${backend}`, `--out=${out}`, '--module-root=compiler/stdruu');
  return backend === 'llvm' ? exec(join(out, 'program'), [])
    : exec(process.execPath, ['--no-warnings', join(out, 'program.mjs')]);
}

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  const available = backend === 'interp' ? { ok: true } : getBackend(backend).available();
  test(`Q8_0, Q4_0 and F16 block decoding on ${backend}`, { skip: !available.ok && available.reason }, () => {
    assert.equal(run(backend, `quant-${backend}`), 'QUANT PASS');
  });
}
