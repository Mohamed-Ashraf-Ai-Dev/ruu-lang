// Every fixture under tests/game that prints a verdict is RUN here, and its verdict is asserted.
//
// Why this file exists: until it did, nothing in ci.yml executed a single tests/game fixture. The
// directory was named twice, both times `tests/game/physics_bench.ruu`, inside a job whose condition
// is dispatch || schedule || [bench], so on a pull_request every job left the directory untouched.
// The only file a job could ever have run there is a benchmark that prints no verdict at all. A
// fixture sat red in that directory for an unknown length of time and nothing caught it.
//
// THE RULE THIS FILE IS BUILT ON: there is no optional asserting job. Every fixture that asserts runs
// on pull_request, in a required job, however long it takes. Timing decides WHICH required job it
// goes in and nothing else - never whether it is checked.
//
// RUN THESE FIXTURES SERIALLY, ON ONE CORE. A parallel run on one core does not merely go slower: it
// makes every timing in the table below wrong at once, and a wrong timing table is worse than no
// table because it looks like evidence. The numbers here were taken one fixture at a time, so they
// are serial; where a number was not measured it says so rather than carrying the cap it hit.
//
// Which half a fixture runs in is decided by its MEASURED time against THRESHOLD_MS, and the
// asserting set itself is ASSERTED, not inferred: the second test fails if an asserting fixture is in
// neither half, so a fixture that slows down cannot silently walk out of the gate - it moves between
// two required jobs, or it fails here.
//
// The gap is what makes 10 s a threshold rather than a guess: 14 fixtures sit at 2.7-8.5 s, nothing
// at all sits between 10 and 20 s, and 8 sit at 20 s to over 80 s. Two groups, nothing in between.
//
// THE THRESHOLD CLASSIFIES BY THE TABLE, NOT BY THE RUNNER, and this is the evidence rather than a
// claim. On one box under load the fast half came back green with three of its fixtures over the
// threshold - physics_joints 11.4 s measured against 6.0 s in the table, physics_timestep 14.3 s
// against 7.7 s, physics_world 16.8 s against 8.5 s - and each line printed both numbers:
//   physics_joints.ruu: ok [measured 11.4 s, table 6.0 s]
//   physics_timestep.ruu: ok [measured 14.3 s, table 7.7 s]
//   physics_world.ruu: ok [measured 16.8 s, table 8.5 s]
// A fixture that crossed the line on a slow box did NOT move to the other required job, and the job
// did not go red for being slow. That is the point: a threshold that moved with the machine's load
// would shuffle fixtures between two required jobs from run to run, and a gate whose membership
// changes on its own is a gate nobody can read. Both halves are required, which is what makes
// classifying by the table safe - whichever half a fixture is in, it runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'tests/game');

// A fixture's verdict is the `print("FAILS " + ...)` line every asserting fixture ends with.
const VERDICT = /print\("FAILS "/;

// Fixtures that must fail, and what they must print before they do. wasm_trap reads past the end of
// a three-element array on purpose: it is the fixture for the wasm strip test, and if it ever stops
// trapping that test has lost its subject.
const EXPECTED_TRAP = {
  'wasm_trap.ruu': { stdout: 'before\n1\n2\n3' },
};

const THRESHOLD_MS = 10000;

// EVERY TIME BELOW NAMES ITS BACKEND, because a timing without one is a number true about one object
// read as about another. `interp` is the interpreter, measured here one fixture at a time. `lane` is
// the physics lane's serial figure from a one-core box, on the js backend, where this box had hit its
// own cap and recorded nothing - quoted rather than guessed. The two backends disagree by more than a
// factor of ten on some fixtures (collide_oracle is 18.5 s on the interpreter and 1.4 s on js), which
// is why the label is not optional.
const MEASURED_MS = {
  'physics_trigger.ruu': 2700,
  'physics_substep.ruu': 2800,
  'physics_rotation.ruu': 3100,
  'physics_spin_tunnel.ruu': 3100,
  'physics_raycast.ruu': 3500,
  'physics_impact.ruu': 3900,
  'physics_joint_attach.ruu': 3900,
  'physics_conveyor.ruu': 4800,
  'physics_joint_remove.ruu': 5300,
  'physics_joints.ruu': 6000,
  'physics_wake.ruu': 7200,
  'physics_timestep.ruu': 7700,
  'physics_ccd_cost.ruu': 8500,
  'physics_world.ruu': 8500,
  'physics_push.ruu': 20000,
  'physics_platform.ruu': 27600,
  'physics_warmstart.ruu': 30400,
  'physics_platform_b.ruu': 31000,      // interp: this box hit its 30 s cap, so this is a floor, not a measurement
  'physics_sleep_10x10.ruu': 42000,     // lane, serial: 42 s and 41 s
  'physics_sleep.ruu': 60000,           // lane, serial: 60 s and 62 s
  'physics_order.ruu': 37000,           // lane, serial, js: 37 s (this box hit an 80 s cap before that figure arrived)
  'physics_stack.ruu': 84000,           // lane, serial: 84 s and 77 s
};

// Files with no verdict to read. Each is here with its reason, and each is still run below for exit
// status only - a crash is a red even in a benchmark. None of these is coverage, and a green from
// this group must never be read as one.
const NOT_COVERED = {
  'collide_cases.ruu': 'prints per-case numbers; nothing compares them to an expected value',
  'collide_huge.ruu': 'prints per-case numbers; nothing compares them to an expected value',
  'collide_oracle.ruu': 'prints the oracle comparison; nothing asserts it is zero',
  'gamepad_leak.ruu': 'a measurement: live-block counts',
  'gamepad_test.ruu': 'prints input state; no verdict line',
  'glmath_edge.ruu': 'prints edge-case results; no verdict line',
  'particles_basic.ruu': 'prints particle counts; no verdict line',
  'particles_tiny.ruu': 'prints particle counts; no verdict line',
  'physics_bench.ruu': 'a benchmark: iters/bodies/pairs/checksum, no assertion',
  'physics_fuzz.ruu': 'prints fuzz outcomes; no verdict line',
  'scene_basic.ruu': 'prints scene state; no verdict line',
  'scene_fuzz.ruu': 'prints bad-validate/bad-result counters; nothing asserts they are zero',
  'scene_nonfinite.ruu': 'prints nan/inf behaviour; nothing asserts it',
  'tween_basic.ruu': 'prints tween values; no verdict line',
  'tween_edge.ruu': 'prints edge-case values; no verdict line',
  'webaudio_early.ruu': 'prints audio-node state; no verdict line',
  'webaudio_leak.ruu': 'a measurement: live-block counts',
  'webaudio_test.ruu': 'prints audio state; no verdict line',
};

const files = readdirSync(dir).filter((f) => f.endsWith('.ruu')).sort();
const covered = files.filter((f) => VERDICT.test(readFileSync(join(dir, f), 'utf8')) && !EXPECTED_TRAP[f]);
const benchmarks = files.filter((f) => !VERDICT.test(readFileSync(join(dir, f), 'utf8')) && !EXPECTED_TRAP[f]);
const slow = covered.filter((f) => MEASURED_MS[f] >= THRESHOLD_MS);
const fast = covered.filter((f) => MEASURED_MS[f] < THRESHOLD_MS);

// The half to run. ci.yml gives each required job its own value, so neither half is optional: the two
// jobs together run every asserting fixture. `all` is for a local run and is never what CI uses.
const HALF = process.env.RUU_GAME_HALF ?? 'all';
if (!['fast', 'slow', 'bench', 'all'].includes(HALF)) throw new Error(`RUU_GAME_HALF must be fast, slow, bench or all, got ${JSON.stringify(HALF)}`);

function run(name, { args = [] } = {}) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(dir, name), ...args], {
    encoding: 'utf8', cwd: root, timeout: 300000,
  });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '', ms: Date.now() - started };
}

function check(name) {
  const r = run(name);
  const was = MEASURED_MS[name];
  const drift = was ? ` [measured ${(r.ms / 1000).toFixed(1)} s, table ${(was / 1000).toFixed(1)} s]` : '';
  if (r.status !== 0) return `${name}: exited ${r.status}${drift}\n    ${(r.err || r.out).trim().split('\n').slice(0, 3).join('\n    ')}`;
  const lines = r.out.split('\n').map((l) => l.trimEnd());
  const verdicts = lines.filter((l) => /^(PASS|FAIL) /.test(l));
  const failed = lines.filter((l) => /^FAIL /.test(l));
  const totals = lines.filter((l) => /^FAILS \d+/.test(l));
  if (verdicts.length === 0) return `${name}: printed no PASS or FAIL line, so nothing was checked (last line: ${lines.filter(Boolean).pop() ?? '(empty)'})${drift}`;
  if (failed.length) return `${name}: ${failed.length} FAIL line(s), first: ${failed[0]}${drift}`;
  const last = totals[totals.length - 1];
  if (!last) return `${name}: no "FAILS n" line, so the file did not reach its own summary${drift}`;
  if (!/^FAILS 0$/.test(last.trim())) return `${name}: ${last}${drift}`;
  console.log(`${name}: ok${drift}`);
  return null;
}

test('every tests/game fixture is either asserting or named as not asserting', () => {
  const unknown = benchmarks.filter((f) => !NOT_COVERED[f]);
  assert.deepEqual(unknown, [], `fixtures with no verdict line and no entry in NOT_COVERED, so nobody has decided whether they assert anything: ${unknown.join(', ')}`);
  const stale = Object.keys(NOT_COVERED).filter((f) => !files.includes(f));
  assert.deepEqual(stale, [], `NOT_COVERED names files that are not in tests/game any more: ${stale.join(', ')}`);
  const moved = covered.filter((f) => NOT_COVERED[f]);
  assert.deepEqual(moved, [], `these print a verdict and are also listed as NOT_COVERED, which would hide them: ${moved.join(', ')}`);
});

test('every asserting fixture is in a required half, and in only one', () => {
  assert.equal(fast.length + slow.length, covered.length, 'an asserting fixture fell out of both halves, so no required job would run it');
  const both = fast.filter((f) => slow.includes(f));
  assert.deepEqual(both, [], `in both halves: ${both.join(', ')}`);
  const unmeasured = covered.filter((f) => MEASURED_MS[f] === undefined);
  assert.deepEqual(unmeasured, [], `asserting fixtures with no measured time, so nobody knows which half they belong in: ${unmeasured.join(', ')}`);
});

test(`the fast half: ${fast.length} asserting fixtures under ${THRESHOLD_MS / 1000} s`, { timeout: 1800000 }, (t) => {
  if (HALF !== 'fast' && HALF !== 'all') { t.skip(`not this job: this job runs the ${HALF} half`); return; }
  assert.ok(fast.length > 0, 'no fixture landed in the fast half: the threshold or the table is wrong, not the fixtures');
  const bad = fast.map(check).filter(Boolean);
  assert.deepEqual(bad, [], `\n  ${bad.join('\n  ')}\n`);
});

test(`the slow half: ${slow.length} asserting fixtures at or over ${THRESHOLD_MS / 1000} s`, { timeout: 3600000 }, (t) => {
  if (HALF !== 'slow' && HALF !== 'all') { t.skip(`not this job: this job runs the ${HALF} half`); return; }
  const bad = slow.map(check).filter(Boolean);
  assert.deepEqual(bad, [], `\n  ${bad.join('\n  ')}\n`);
});

test('the fixture that must trap still traps', { timeout: 300000 }, (t) => {
  if (HALF === 'bench') { t.skip('not this job'); return; }
  for (const [name, want] of Object.entries(EXPECTED_TRAP)) {
    const r = run(name);
    assert.notEqual(r.status, 0, `${name}: expected a trap and it exited 0 - the wasm strip test has lost its subject`);
    assert.equal(r.out.trim(), want.stdout, `${name}: printed ${JSON.stringify(r.out.trim())} before trapping, want ${JSON.stringify(want.stdout)}`);
  }
});

// The only optional group, and it is named so that nobody reads its green as coverage. It exists to
// catch a crash, not to check a number. --cap=args is granted to this whole group and to nothing
// else: two of these read their own arguments and exit 1 with "os::args needs the capability"
// without it, and no fixture in this group asserts anything about denial, so the capability costs
// nothing here. The asserting halves run with no capability flags, so a fixture there that needs one
// is a signal worth seeing rather than something papered over.
test(`the ${benchmarks.length} fixtures that cannot fail still run`, { timeout: 3600000 }, (t) => {
  if (HALF !== 'bench' && HALF !== 'all') { t.skip(`not this job: this job runs the ${HALF} half`); return; }
  const bad = [];
  for (const name of benchmarks) {
    const r = run(name, { args: ['--cap=args'] });
    if (r.status !== 0) bad.push(`${name}: exited ${r.status}\n    ${(r.err || r.out).trim().split('\n').slice(0, 3).join('\n    ')}`);
  }
  assert.deepEqual(bad, [], `\n  ${bad.join('\n  ')}\n`);
});
