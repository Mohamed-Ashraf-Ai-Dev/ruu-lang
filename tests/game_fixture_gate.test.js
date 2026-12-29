import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, interp, tmp, clean } from './_fourway.js';

// The gate exists so that a fixture case which cannot reach its claim fails the run instead of
// printing a number it cannot vouch for. A gate is only a gate if the thing that runs the gate uses
// it: these tests put the gate on the path CI takes, prove it rejects a real UNRESOLVED fixture, and
// prove the shared fixture reader refuses the same output. Without the second half, CI could keep
// reading `FAILS 0` and an UNRESOLVED line would pass there while the gate sat unused beside it.
const GATE = join(ROOT, 'tools', 'webharness', 'fixture-gate.mjs');
const gate = (...args) => spawnSync(process.execPath, [GATE, ...args], { encoding: 'utf8', cwd: ROOT, timeout: 180000 });
const dir = tmp();
test.after(() => clean(dir));

// A fixture whose case could not reach its claim, and which still says FAILS 0 - the exact shape the
// gate is for, and the shape that would pass every reader that only looks at the FAILS number.
const HONEST = join(dir, 'unresolved.ruu');
writeFileSync(HONEST, [
  'fn main() {',
  '  print("PASS a case that reached its claim");',
  '  print("UNRESOLVED the wall was too thin to measure, so the speed at which it fails is not known");',
  '  print("FAILS 0");',
  '}',
  '',
].join('\n'));

// The count is the gate's own case table, read from the run: `--selftest` prints how many cases it
// defines and one result per case, so adding a case cannot make this assertion stale. It did once -
// this test pinned 4 while the gate ran 11, and the run printed eleven `ok` lines and one
// ERR_ASSERTION, which reads as a wall of green to anyone glancing at it.
test('the gate: its own canned verdicts, re-checked on every run', () => {
  const r = gate('--selftest');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const declared = Number((r.stdout.match(/^selftest cases: (\d+)$/m) || [])[1]);
  assert.ok(Number.isInteger(declared) && declared > 0, `the gate did not say how many cases it defines:\n${r.stdout}`);
  const printed = (r.stdout.match(/^ok /gm) || []).length;
  assert.equal(printed, declared, `the gate defines ${declared} cases and printed ${printed} results:\n${r.stdout}`);
  assert.ok(!/^FAIL /m.test(r.stdout), r.stdout);
  // The count means something only if the cases that matter are still among them: these three are
  // the defects this file exists for, so a table that lost one of them fails here rather than
  // passing on a smaller number.
  for (const name of ['zero verdicts with FAILS 0', 'no FAILS line', 'declared metric-only with nothing measured']) {
    const line = `ok   gate selftest: ${name} -> fail (wanted fail)`;
    assert.ok(r.stdout.split('\n').includes(line), `the gate no longer checks "${name}":\n${r.stdout}`);
  }
});

test('the gate: UNRESOLVED with FAILS 0 fails the run, and the reason is printed', () => {
  const r = gate(HONEST);
  assert.equal(r.status, 1, `the gate passed a fixture that could not reach its claim:\n${r.stdout}`);
  assert.match(r.stdout, /UNRESOLVED the wall was too thin to measure/);
  assert.match(r.stdout, /counts as a failure/);
  assert.ok(!/gate: pass/.test(r.stdout), r.stdout);
});

test('the shared reader: the same fixture is refused by interp(), so no test can assert FAILS 0 over it', () => {
  assert.throws(() => interp(HONEST), /could not reach its claim/);
});

test('the gate: the physics platform fixture passes it, on the interpreter', () => {
  const fixture = join('tests', 'game', 'physics_platform.ruu');
  const countFile = join('tests', 'game', 'physics_platform.expected-pass-count.txt');
  const rawCount = readFileSync(join(ROOT, countFile), 'utf8').trim();
  assert.match(rawCount, /^[1-9][0-9]*$/, `${countFile} must contain a positive integer`);
  const expectedPasses = Number(rawCount);
  assert.ok(Number.isSafeInteger(expectedPasses), `${countFile} must contain a safe integer`);

  const r = gate(fixture);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const summary = r.stdout.match(/: ([0-9]+) PASS, 0 FAIL, 0 UNRESOLVED,/);
  assert.ok(summary, r.stdout + r.stderr);
  // The count lived in this wrapper at 36 while the fixture grew to 59. Keep the pin beside
  // the fixture so a lost assertion fails and deliberate additions update both files together.
  assert.equal(Number(summary[1]), expectedPasses,
    `${fixture}: PASS count differs from ${countFile}. Update that file if cases were changed deliberately.`);
  assert.match(r.stdout, /gate: pass/);
});
