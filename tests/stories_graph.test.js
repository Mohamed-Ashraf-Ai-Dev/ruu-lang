// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// The fixtures are committed, so a required gate never depends on a download. The variable still
// wins when it is set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const real = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const referenceExe = process.env.RUU_LLAMA_GRAPH_REF && resolve(process.env.RUU_LLAMA_GRAPH_REF);
const referenceCwd = process.env.RUU_LLAMA_GRAPH_LIB && resolve(process.env.RUU_LLAMA_GRAPH_LIB);
const out = mkdtempSync(join(tmpdir(), 'ruu-storygraph-'));
test.after(() => rmSync(out, { force: true, recursive: true }));
const exe = resolve('bin/ruu.js');
const app = resolve('examples/stories-logits/main.ruu');
const known = JSON.parse(readFileSync('tests/fixtures/gguf/stories260k-logits.json', 'utf8'));
const stages = [['embedding', 0, 0, 192], ['head0', 1, 1e-6, 24], ['layer0', 2, 2e-6, 192],
  ['norm', 3, 5e-6, 64], ['logits', 3, 1e-5, 512]];
if (real) assert.equal(createHash('sha256').update(readFileSync(real)).digest('hex'), '270cba1bd5109f42d03350f60406024560464db173c0e387d91f0426d3bd256d');
function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout.trim();
}
if (real && referenceExe) {
  test('recorded stages agree with the live llama.cpp CPU witness', () => {
    const lines = run(referenceExe, [real, ...known.tokens.map(String)], referenceCwd ?? dirname(referenceExe)).split('\n');
    const named = new Map();
    for (const line of lines) {
      const [tag, ...data] = line.split(' ');
      if (!named.has(tag)) named.set(tag, data.slice(4).map(Number));
    }
    assert.deepEqual(named.get('embedding'), known.embedding);
    assert.deepEqual(known.head0, [0, 1, 2].flatMap(r => named.get('kqv_out-0').slice(r * 64, r * 64 + 8)));
    assert.deepEqual(named.get('l_out-0'), known.layer0);
    assert.deepEqual(named.get('result_norm'), known.norm);
    assert.deepEqual(named.get('result_output'), known.logits);
    assert.deepEqual(named.get('logits'), known.logits);
  });
}
for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  test(`stories260K staged graph agrees with llama.cpp on ${b}`, { skip: !real ? "no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)" : !available.ok && available.reason }, () => {
    const cwd = dirname(real);
    const dest = join(out, b);
    if (b !== 'interp') run(process.execPath, [exe, 'build', app, `--backend=${b}`, `--out=${dest}`, '--cap=args'], cwd);
    for (const through of [0, 1, 2, 3]) {
      const args = [real, String(through), ...known.tokens.map(String)];
      const output = b === 'interp' ? run(process.execPath, [exe, 'run', app, '--cap=args', '--', ...args], cwd)
        : b === 'llvm' ? run(join(dest, 'program'), args, cwd)
        : run(process.execPath, ['--no-warnings', join(dest, 'program.mjs'), ...args], cwd);
      const lines = output.split('\n');
      const required = stages.filter(([, stage]) => stage <= through);
      assert.equal(lines.length, required.length, output);
      for (const [i, [tag, , eps, n]] of required.entries()) {
        const [actual, ...values] = lines[i].split(' ');
        assert.equal(actual, tag);
        assert.equal(values.length, n);
        let max = 0;
        for (const [j, value] of values.entries()) {
          const err = Math.abs(Number(value) - known[tag][j]);
          assert.ok(err <= eps, `${b} ${tag}[${j}] ${value} vs ${known[tag][j]}, diff=${err}, tol=${eps}`);
          max = Math.max(max, err);
        }
        if (through === 3) console.log(`${b} ${tag}: ${n} values, max absolute difference ${max}, tolerance ${eps}`);
      }
    }
  });
}
