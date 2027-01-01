// EVERY ASSERTING FIXTURE UNDER tests/game IS RUN HERE, AND ITS VERDICT IS ASSERTED.
//
// Until this file existed, nothing in ci.yml executed a single tests/game fixture on a pull request:
// the directory was named twice, both times tests/game/physics_bench.ruu, inside a job whose
// condition is dispatch || schedule || [bench]. The directory carries 32 fixtures that end with
// print("FAILS "...) and not one of them had a gate. That is the largest single instance of the
// "a green that names something it never runs" class this repository has found, and it was found by
// looking at a directory rather than by a test going red.
//
// THE RULE: there is no optional asserting job. Every fixture that asserts runs on pull_request, in
// a required job, however long it takes. Timing decides WHICH job it goes in and nothing else.
//
// THE TIMES BELOW WERE MEASURED ON main 4499df860, SERIALLY, ONE FIXTURE AT A TIME, on the
// interpreter backend (`node bin/ruu.js run tests/game/<file>`), on one box, with nothing else
// running. They are not carried over from the PR this replaces: that one carried a table measured on
// another tree and justified its 10 s threshold with "nothing at all sits between 10 and 20 s". ON
// THIS TREE THAT IS FALSE - nine fixtures sit between 10 and 35 s and four do not finish inside 90 -
// so the threshold here is a split of the work, not a claim about a gap.
//
// THE THRESHOLD CLASSIFIES BY THE TABLE, NOT BY THE RUNNER. A fixture that crosses the line on a slow
// box does not move to the other job and the job does not go red for being slow: a threshold that
// moved with the machine's load would shuffle fixtures between two required jobs from run to run,
// and a gate whose membership changes on its own is a gate nobody can read. Both halves are required,
// which is what makes classifying by the table safe - whichever half a fixture is in, it runs.
//
// WHICH HALF RUNS IS SAID BY THE JOB: RUU_GAME_HALF=fast or RUU_GAME_HALF=slow. With neither set the
// file still checks the table against the tree - that check is the cheap one and it is the one that
// stops a fixture quietly leaving the split - and skips the runs by name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'tests/game');
const THRESHOLD_MS = 10000;

// MEASURED_MS: milliseconds, interpreter backend, serial, on main 4499df860. A null is a fixture
// that did not finish inside the 90 s cap it was run under; it is recorded as a lower bound rather
// than as a number nobody took.
const MEASURED_MS = {
  'physics_cap_counter.ruu': 19518,
  'physics_cast_box.ruu': 3191,
  'physics_ccd_cost.ruu': 9267,
  'physics_conveyor.ruu': 5363,
  'physics_door.ruu': 9963,
  'physics_forces.ruu': 2976,
  'physics_freeze_pose.ruu': 22836,
  'physics_impact.ruu': 4520,
  'physics_joint_attach.ruu': 4229,
  'physics_joint_remove.ruu': 5989,
  'physics_joints.ruu': 9566,
  'physics_order.ruu': null, // over the 90 s cap: ran alone, the cap is what ended it, so this is a lower bound and not a time
  'physics_part_sweep.ruu': 4816,
  'physics_platform.ruu': 30659,
  'physics_platform_b.ruu': 34528,
  'physics_push.ruu': 22082,
  'physics_raycast.ruu': 3946,
  'physics_rotation.ruu': 2966,
  'physics_save_tolerance.ruu': 5500,
  'physics_sleep.ruu': null, // over the 90 s cap: ran alone, the cap is what ended it, so this is a lower bound and not a time
  'physics_sleep_10x10.ruu': null, // over the 90 s cap: ran alone, the cap is what ended it, so this is a lower bound and not a time
  'physics_sleep_admission.ruu': 6962,
  'physics_spin_tunnel.ruu': 3700,
  'physics_stack.ruu': null, // over the 90 s cap: ran alone, the cap is what ended it, so this is a lower bound and not a time
  'physics_stack_creep.ruu': 29440,
  'physics_steps.ruu': 3363,
  'physics_substep.ruu': 3203,
  'physics_timestep.ruu': 7211,
  'physics_trigger.ruu': 3150,
  'physics_wake.ruu': 14662,
  'physics_warmstart.ruu': 24229,
  'physics_world.ruu': 8670,
};

// A fixture's verdict is the print("FAILS " + ...) line every asserting fixture ends with. A file
// without one is not an asserting fixture and is not this file's subject.
const VERDICT = /print\("FAILS "/;

function assertingFixtures() {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.ruu'))
    .filter((f) => VERDICT.test(readFileSync(join(dir, f), 'utf8')))
    .sort();
}

function halfOf(name) {
  const ms = MEASURED_MS[name];
  return ms === null || ms >= THRESHOLD_MS ? 'slow' : 'fast';
}

const HALVES = { fast: [], slow: [] };
for (const name of Object.keys(MEASURED_MS)) HALVES[halfOf(name)].push(name);
HALVES.fast.sort();
HALVES.slow.sort();

test('the table and the tree name the same fixtures, once each', () => {
  const inTree = assertingFixtures();
  const inTable = Object.keys(MEASURED_MS).sort();
  assert.deepEqual(inTable, inTree,
    'an asserting fixture is in the tree and not in the table, or the reverse: every one of them has to be run by exactly one of the two jobs, and a fixture that leaves the table leaves the gate');
  const counted = [...HALVES.fast, ...HALVES.slow].sort();
  assert.deepEqual(counted, inTree, 'every fixture is in exactly one half, and no fixture is in both');
});

function run(name) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(dir, name)], {
    encoding: 'utf8', cwd: root, timeout: 900000,
  });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '', ms: Date.now() - started };
}

const want = process.env.RUU_GAME_HALF;
test(`every fixture in the ${want ?? '(none selected)'} half prints FAILS 0`, { skip: want !== 'fast' && want !== 'slow' ? 'RUU_GAME_HALF is not set, so no fixture was run: the table check above is the cheap half of this file' : false }, () => {
  const names = HALVES[want] ?? [];
  assert.ok(names.length > 0, `RUU_GAME_HALF=${want} selects no fixture, so this job would measure nothing`);
  const failures = [];
  for (const name of names) {
    const r = run(name);
    const was = MEASURED_MS[name];
    const drift = was ? ` [measured ${(r.ms / 1000).toFixed(1)} s, table ${(was / 1000).toFixed(1)} s]` : ` [measured ${(r.ms / 1000).toFixed(1)} s, table: over the cap]`;
    if (r.status !== 0) { failures.push(`${name}: exited ${r.status}${drift}\n    ${(r.err || r.out).trim().split('\n').slice(0, 3).join('\n    ')}`); continue; }
    const lines = r.out.split('\n').map((l) => l.trimEnd());
    const failed = lines.filter((l) => /^FAIL /.test(l));
    const totals = lines.filter((l) => /^FAILS \d+/.test(l));
    if (failed.length) { failures.push(`${name}: ${failed.length} FAIL line(s), first: ${failed[0]}${drift}`); continue; }
    const last = totals[totals.length - 1];
    if (!last) { failures.push(`${name}: no "FAILS n" line, so the file did not reach its own summary${drift}`); continue; }
    if (!/^FAILS 0$/.test(last.trim())) { failures.push(`${name}: ${last}${drift}`); continue; }
    console.log(`${name}: ok${drift}`);
  }
  assert.deepEqual(failures, [], `${failures.length} of ${names.length} fixtures in the ${want} half did not print FAILS 0`);
});
