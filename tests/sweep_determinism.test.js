// The sweep, as a gate rather than a tool somebody remembers to run.
//
// tools/indep/sweep.mjs asks two questions the rest of the lane cannot: does the same program answer
// the same way twice on the same backend, and how long does it take. Both are cheap on a small unit
// set and expensive on 52, so this file runs a small set on every backend and the full sweep stays a
// tool. What is pinned here is the shape of the answer: identical bytes, exit and diagnostic, a line
// count that matches the model, and no pair over the limit.
//
// It also pins the tool's refusal of an argument it does not understand, which is not a detail: the
// first version silently ignored `--units=a,b` and swept all 52 units while looking like a run of the
// three that were asked for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ruu-sweep-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const HAVE_ZIG = (() => {
  if (process.env.RUU_ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error('RUU_ZIG is not set, so the llvm and wasm lanes cannot run; set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine that cannot have zig');
})();

const sweep = (args) => spawnSync(process.execPath, [join(root, 'tools/indep/sweep.mjs'), ...args],
  { cwd: root, encoding: 'utf8', timeout: 120000 });

test('the sweep finds the same answer twice on every backend, and records what it compared', () => {
  const out = join(dir, 'sweep.json');
  const backends = HAVE_ZIG ? 'interp,js,llvm,wasm' : 'interp,js';
  const r = sweep(['--units=arith,trap,contractfail,leakstr', `--backends=${backends}`, '--limit=20000', `--json=${out}`]);
  assert.equal(r.status, 0, `the sweep reported a problem: ${r.stdout}${r.stderr}`);
  const rows = JSON.parse(readFileSync(out, 'utf8')).rows;
  assert.equal(rows.length, 4 * backends.split(',').length, 'one row per unit and backend');
  for (const row of rows) {
    assert.equal(row.same, true, `${row.unit}/${row.backend} answered differently on two runs`);
    assert.equal(row.matchesModel, true, `${row.unit}/${row.backend} printed ${row.lines1} line(s) and the model expects ${row.linesExpected}`);
    assert.equal(row.over, false, `${row.unit}/${row.backend} took ${row.run1} ms and ${row.run2} ms against a 20000 ms limit`);
    assert.equal(typeof row.run1, 'number', 'both wall-clock times are recorded');
  }
});

test('the sweep refuses an argument it does not understand instead of sweeping something else', () => {
  const r = sweep(['--unit=arith', '--backends=interp']);
  assert.equal(r.status, 2, `an unknown argument must stop the run: ${r.stdout}`);
  assert.match(r.stderr, /unknown argument\(s\): --unit=arith/, 'and it must say which argument it did not parse');
});
