// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync, existsSync } from 'node:fs';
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
const dir = mkdtempSync(join(tmpdir(), 'ruu-weights-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));
const cmd = resolve('bin/ruu.js');
const program = resolve('examples/stories-weights/main.ruu');
// Generated with upstream llama.cpp gguf-py (06e5baa970fb29bde6baccad9439e6016b0af8e8).
const expected = JSON.parse(readFileSync('tests/fixtures/gguf/stories260k-weights.json', 'utf8'));
assert.equal(expected.length, 48);
if (real) {
  const file = readFileSync(real);
  assert.equal(createHash('sha256').update(file).digest('hex'), '270cba1bd5109f42d03350f60406024560464db173c0e387d91f0426d3bd256d');
  for (const {offset, size, sha256, first} of expected) {
    assert.equal(createHash('sha256').update(file.subarray(offset, offset + size)).digest('hex'), sha256);
    assert.equal(file.readFloatLE(offset), first);
  }
  const broken = join(dir, 'truncated.gguf');
  writeFileSync(broken, file);
  truncateSync(broken, file.length - 1);
}
function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
}
for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  test(`stories260K weight ranges and F32 values on ${b}`, { skip: !real ? 'no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)' : !available.ok && available.reason }, () => {
    const out = join(dir, b);
    if (b !== 'interp') run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`, '--cap=args'], dir);
    const inspect = (path, ...names) => {
      const cwd = dirname(path);
      if (b === 'interp') return run(process.execPath, [cmd, 'run', program, '--cap=args', '--', path, ...names], cwd);
      if (b === 'llvm') return run(join(out, 'program'), [path, ...names], cwd);
      return run(process.execPath, ['--no-warnings', join(out, 'program.mjs'), path, ...names], cwd);
    };
    const lines = inspect(real).split('\n');
    assert.equal(lines.length, expected.length);
    for (const [i, row] of expected.entries()) {
      const prefix = `${row.name} offset=${row.offset} bytes=${row.size} sha256=${row.sha256} first=`;
      assert.ok(lines[i].startsWith(prefix), lines[i]);
      assert.equal(Number(lines[i].slice(prefix.length)), row.first, row.name);
    }
    const missing = inspect(real, 'does.not.exist');
    assert.match(missing, /^gguf_weights::name:/);
    assert.match(inspect(join(dir, 'truncated.gguf'), expected.at(-1).name), /^gguf_weights::offset:/);
  });
}
