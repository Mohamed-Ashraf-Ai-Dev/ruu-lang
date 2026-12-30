// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The GGML load path: one read of the whole model, then every tensor sliced out of that buffer,
// checked against the same witness the weight reader uses (upstream gguf-py). This is the shape a
// runner uses, and it makes one file read for the model instead of one per tensor.
//
// The read loop the load path needs on a bigger model is examples/gguf-load/read-loop.ruu, run by
// tools/gguf-read-loop.mjs rather than here: on wasm it currently stops at a named chunk inside its
// own buffer accumulation, which is a second ceiling and not the load path's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// The fixtures are committed, so a required gate never depends on a download. The three variables
// still win when they are set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const real = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const dir = mkdtempSync(join(tmpdir(), 'ruu-gguf-load-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));
const expected = JSON.parse(readFileSync('tests/fixtures/gguf/stories260k-weights.json', 'utf8'));
const program = resolve('examples/gguf-load/main.ruu');
const cmd = resolve('bin/ruu.js');

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
}

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !real ? 'no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)' : !available.ok && available.reason;
  test(`GGUF load path reads the model once and slices all 48 tensors on ${b}`, { skip }, () => {
    const out = join(dir, b);
    if (b !== 'interp') run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`, '--cap=args'], dir);
    const cwd = dirname(real);
    const text = b === 'interp'
      ? run(process.execPath, [cmd, 'run', program, '--cap=args', '--', real], cwd)
      : b === 'llvm'
        ? run(join(out, 'program'), [real], cwd)
        : run(process.execPath, ['--no-warnings', join(out, 'program.mjs'), real], cwd);
    const lines = text.split('\n');
    const head = lines.shift().match(/^load bytes (\d+) tensors (\d+)$/);
    assert.ok(head, lines[0]);
    assert.equal(Number(head[1]), statSync(real).size, 'the load path read the whole file');
    assert.equal(Number(head[2]), expected.length);
    assert.equal(lines.length, expected.length);
    for (const [i, row] of expected.entries()) {
      const prefix = `${row.name} bytes ${row.size} sha256 ${row.sha256} first `;
      assert.ok(lines[i].startsWith(prefix), lines[i]);
      assert.equal(Number(lines[i].slice(prefix.length)), row.first, row.name);
    }
  });
}
