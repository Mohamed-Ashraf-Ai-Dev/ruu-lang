// The conformance sweep is the ten-minute part of wasm testing. It used to be one test inside
// backend-wasm.test.js, where every shard of it still paid that file's other 50 tests in full (263 s
// per shard for a 2.6 s slice of work). It is its own file so a CI job can shard it with
// RUU_SWEEP_SHARD="k/n" without paying for anything else.
//
// What it proves is unchanged: for every examples/*.ruu and conformance/programs/*.ruu that the wasm
// backend accepts, the generated program's stdout and exit status must equal `ruu run`'s. Programs
// that use fs:: are skipped (they write next to their source), and a refusal is not a failure.
//
// Summing a sharded run: the test is all-or-nothing within a shard, so every shard must report
// "# fail 0"; the program count comes from the list this file builds (242 listed, 9 skipped for
// fs::, 233 executed), never from adding up shard pass counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const wasm = getBackend('wasm');
const toolchain = wasm.available();
const opts = toolchain.ok ? {} : { skip: `wasm backend unavailable: ${toolchain.reason}` };

test('every conformance program the wasm backend accepts matches ruu run', opts, () => {
  const [shardK, shardN] = (process.env.RUU_SWEEP_SHARD || '0/1').split('/').map(Number);
  const sweep = [];
  for (const dir of ['examples', 'conformance/programs']) {
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.ruu')).sort()) sweep.push(`${dir}/${name}`);
  }
  for (const file of sweep) {
      const name = file.split('/').pop();
      // fs programs write next to their source, so a second run in place differs; the conformance
      // runner and tests/std_llvm.test.js run them in a clean directory per backend.
      if (readFileSync(file, 'utf8').includes('fs::')) continue;
      if (shardN > 1 && sweep.indexOf(file) % shardN !== shardK) continue;
      let artifact = null;
      try {
        const { optimized } = compileFileToIr(file);
        artifact = wasm.emit(optimized);
      } catch (e) {
        continue; // refusal is a separate, honest outcome
      }
      const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8' });
      const d = mkdtempSync(join(tmpdir(), 'ruu-wasm-sweep-'));
      try {
        for (const f of artifact.files) writeFileSync(join(d, f.path), f.contents);
        const b = spawnSync(process.execPath, ['--no-warnings', join(d, 'program.mjs')], { encoding: 'utf8' });
        assert.equal(b.stdout, a.stdout, `${file}: stdout (wasm stderr=${b.stderr.slice(0, 400)} signal=${b.signal} error=${b.error && b.error.code})`);
        assert.equal(b.status, a.status, `${file}: exit status (signal=${b.signal} error=${b.error && b.error.code} stderr=${b.stderr.slice(0, 400)})`);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
  }
});
process.on('exit', () => { writeFileSync(1, '# RUU-RUN-COMPLETE conformance-sweep.test.js\n'); });
