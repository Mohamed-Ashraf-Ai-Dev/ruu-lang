// The conformance sweep, in its own file so it can be sharded without rerunning the rest of
// backend-llvm.test.js.
//
// Why it is separate: the sweep is ~75 s of the ~125 s the combined file needs, and the other
// ~80 tests are ~50 s. Sharding the combined file reruns those 50 s inside every shard, so the
// fix for the wall clock multiplied the part that did not need splitting. Here a shard pays for
// its slice and nothing else.
//
// RUU_SWEEP_SHARD="k/n" runs only the k-th of n shards (deterministic, sorted order); unset means
// the whole sweep. Every shard reports how many programs it actually compared, because a shard
// that silently compared nothing must not read as a pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-llvm-sweep-'));
  dirs.push(d);
  return d;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const llvm = getBackend('llvm');
const toolchain = llvm.available();
const opts = toolchain.ok ? {} : { skip: `llvm backend unavailable: ${toolchain.reason}` };

test('every conformance program the llvm backend accepts matches ruu run', opts, (t) => {
  // The wasm sweep caught the &Vec deref miscompile that the llvm file had no sweep to see.
  const [shardK, shardN] = (process.env.RUU_SWEEP_SHARD || '0/1').split('/').map(Number);
  assert.ok(Number.isInteger(shardK) && Number.isInteger(shardN) && shardN > 0 && shardK >= 0 && shardK < shardN,
    `RUU_SWEEP_SHARD must be "k/n" with 0 <= k < n, got ${JSON.stringify(process.env.RUU_SWEEP_SHARD)}`);
  const sweep = [];
  for (const dir of ['examples', 'conformance/programs']) {
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.ruu')).sort()) sweep.push(`${dir}/${name}`);
  }
  let mine = 0;
  let compared = 0;
  let refused = 0;
  let skippedFs = 0;
  for (const file of sweep) {
      // fs programs write next to their source, so a second run in place differs; the conformance
      // runner and tests/std_llvm.test.js run them in a clean directory per backend.
      if (readFileSync(file, 'utf8').includes('fs::')) { skippedFs += 1; continue; }
      if (shardN > 1 && sweep.indexOf(file) % shardN !== shardK) continue;
      mine += 1;
      let artifact = null;
      try {
        const { optimized } = compileFileToIr(file);
        artifact = llvm.emit(optimized);
      } catch (e) {
        refused += 1;
        continue; // refusal is a separate, honest outcome
      }
      const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8' });
      const d = tempDir();
      for (const f of artifact.files) {
        const p = join(d, f.path);
        writeFileSync(p, f.contents);
        if (f.mode) chmodSync(p, f.mode);
      }
      const b = spawnSync(join(d, artifact.entry), [], { encoding: 'utf8' });
      assert.equal(b.stdout, a.stdout, `${file}: stdout`);
      assert.equal(b.status, a.status, `${file}: exit status`);
      compared += 1;
  }
  // A shard that compared nothing is not a green shard, it is a shard that measured nothing: the
  // count is printed so the runner can require it, and required here so the file cannot pass empty.
  t.diagnostic(`sweep shard ${shardK}/${shardN}: compared ${compared}, refused ${refused}, of ${mine} programs (${skippedFs} fs:: skipped)`);
  assert.ok(mine > 0, `shard ${shardK}/${shardN} selected no programs out of ${sweep.length}: the shard spec and the program list disagree`);
  assert.ok(compared > 0, `shard ${shardK}/${shardN} compared no program: ${refused} refusals out of ${mine} selected`);
});
