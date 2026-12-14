// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// One small file read N times in a loop, on the wasm backend, must read it N times and exit 0.
//
// Known-red, and opt-in because of it. On this tree the run starts failing reads at read 7,997
// with fs::not_found for a file that is right there, and then dies with a RuntimeError: memory
// access out of bounds. That is the model-free shape of the stories260K graph failure - the graph
// read its 48 weight ranges out of one GGUF file and started failing them past thirty reads - so
// it is a gate for the compiler lane, not something to work around here.
// Run it with RUU_WASM_READ_LOOP=1; RUU_WASM_READ_LOOP_READS overrides the loop count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const READS = Number(process.env.RUU_WASM_READ_LOOP_READS ?? 12000);
const dir = mkdtempSync(join(tmpdir(), 'ruu-wasm-read-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));

const wasm = getBackend('wasm').available();
const skip = !process.env.RUU_WASM_READ_LOOP
  ? 'known-red on the wasm backend; opt in with RUU_WASM_READ_LOOP=1'
  : !wasm.ok && wasm.reason;

test('wasm: one small file read N times in a loop', { skip }, () => {
  const out = join(dir, 'wasm');
  const build = spawnSync(process.execPath, [
    resolve('bin/ruu.js'), 'build', resolve('tests/fixtures/wasm/read_loop.ruu'),
    '--backend=wasm', '--cap=args', `--out=${out}`,
  ], { encoding: 'utf8', timeout: 300000 });
  assert.equal(build.status, 0, build.stderr + build.stdout);
  const run = spawnSync(process.execPath, ['--no-warnings', join(out, 'program.mjs'), String(READS)], { cwd: dir, encoding: 'utf8', timeout: 300000 });
  const lines = run.stdout.trim().split('\n');
  const last = lines.at(-1) ?? '';
  assert.equal(run.status, 0, `read loop died: exit ${run.status}, last line "${last}", stderr: ${run.stderr.trim().split('\n')[0] ?? ''}`);
  assert.equal(last, `done ${READS} fails 0`, `last line was "${last}"`);
});
