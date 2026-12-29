// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Deterministic replay: a recorded agent run is reproduced from the transcript alone, and every way
// a run can disagree with its transcript is a named refusal rather than a tolerated difference.
//
// The red-if-removed property is the SIDE EFFECT lines: the tools print one whenever they actually
// run, so a replay that quietly re-ran them would print them too and this test fails on the count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-agent-replay-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));
const program = resolve('examples/agent-replay/main.ruu');
const cmd = resolve('bin/ruu.js');

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
}

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`agent replay reproduces a run and refuses the three disagreements on ${b}`, { skip }, () => {
    const out = join(dir, b);
    if (b !== 'interp') run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`, '--cap=args'], dir);
    const go = (mode, file) => (b === 'interp'
      ? run(process.execPath, [cmd, 'run', program, '--cap=args', '--', mode, file], dir)
      : b === 'llvm'
        ? run(join(out, 'program'), [mode, file], dir)
        : run(process.execPath, ['--no-warnings', join(out, 'program.mjs'), mode, file], dir));

    const t1 = join(dir, `t1-${b}.txt`);
    const recorded = go('record', t1);
    assert.equal(recorded.split('\n').filter((l) => l.startsWith('SIDE EFFECT')).length, 3, recorded);
    assert.ok(recorded.endsWith('RECORDED 3'), recorded);
    assert.equal(readFileSync(t1, 'utf8'), 'tool:add\t2 3\t5\nmodel:plan\tgoal\tplan-A\ntool:add\t3 4\t7\n');

    const replayed = go('replay', t1);
    assert.equal(replayed.split('\n').filter((l) => l.startsWith('SIDE EFFECT')).length, 0, 'a replay must not run the tools');
    assert.ok(replayed.includes('results 5,plan-A,7'), replayed);
    assert.ok(replayed.endsWith('REPLAY MATCH 3'), replayed);

    const diverged = go('diverge', t1);
    assert.match(diverged, /^REPLAY replay::diverged: step 0: .*2 3.*2 4$/m, diverged);

    const t2 = join(dir, `t2-${b}.txt`);
    go('record2', t2);
    const short = go('short', t2);
    assert.match(short, /^REPLAY replay::short: step 1: the transcript has 1 steps/m, short);

    const t4 = join(dir, `t4-${b}.txt`);
    go('record4', t4);
    const extra = go('extra', t4);
    assert.match(extra, /^REPLAY replay::extra: the run finished at step 3 and the transcript has 4 steps$/m, extra);

    const bad = join(dir, `bad-${b}.txt`);
    writeFileSync(bad, 'tool:add\t2 3\t5\nnot-a-step\n');
    const format = go('replay', bad);
    assert.match(format, /^REPLAY FAILED replay::format: step 1 is not a three-field line$/m, format);
  });
}
