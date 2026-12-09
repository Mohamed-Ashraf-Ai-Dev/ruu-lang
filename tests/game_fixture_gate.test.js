import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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

test('the gate: its own four canned verdicts, re-checked on every run', () => {
  const r = gate('--selftest');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal((r.stdout.match(/^ok /gm) || []).length, 4, r.stdout);
  assert.ok(!/^FAIL /m.test(r.stdout), r.stdout);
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
  const r = gate(join('tests', 'game', 'physics_platform.ruu'));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /36 PASS, 0 FAIL, 0 UNRESOLVED/);
  assert.match(r.stdout, /gate: pass/);
});
