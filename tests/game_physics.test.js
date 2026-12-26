// RATIO-GAP: it builds the playable demo for the browser path and runs the physics on the interpreter
// and the native backends, comparing numbers rather than pixels. The page is built, not drawn: nothing
// reads a canvas back, so a ratio-dependent pixel defect is outside what it can see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, RUU, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';

// std physics (compiler/stdruu/physics.ruu): the full 2D engine. physics_world.ruu,
// physics_joints.ruu and physics_timestep.ruu print one PASS/FAIL line per behaviour and end with
// `FAILS n`; this file
// asserts that n is zero, that every backend produces the same bytes, and measures the cost of a
// pile of boxes per body count.
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);
const PROGS = ['physics_world.ruu', 'physics_joints.ruu', 'physics_timestep.ruu', 'physics_raycast.ruu'];
// The limit for the long js fixtures below, passed both to the test and to the child that runs it:
// _fourway.js kills a child at 180 s unless told otherwise, so a test that only declared 240 s
// would still be killed at 180 s.
const LONG = 240000;
const skipNative = (backend) => backend !== 'js' && !HAVE_ZIG && 'RUU_ZIG is not set';

test('physics_save_sleep_ref.ruu: a restored sleeping stack stays asleep (js)', { timeout: LONG }, () => {
  const got = built(P('physics_save_sleep_ref.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.match(got.out, /^FAILS 0$/m, got.out);
  assert.match(got.out, /^PASS sleeping stack survives save\/load\/resume: before 4 after first step 4 exact sleep references true$/m, got.out);
});

for (const prog of PROGS) {
  test(`${prog}: every check passes (interpreter)`, () => {
    const r = interp(P(prog));
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^FAILS 0$/m, r.out);
    assert.ok(!/^FAIL /m.test(r.out), r.out);
    assert.ok((r.out.match(/^PASS /gm) || []).length >= 15, r.out);
  });

  for (const backend of ['js', 'llvm', 'wasm']) {
    test(`${prog} on ${backend} matches the interpreter byte for byte`, { skip: skipNative(backend) }, () => {
      const want = interp(P(prog));
      assert.equal(want.status, 0, want.err);
      const got = built(P(prog), backend, dir);
      assert.ok(!got.buildFailed, got.err);
      assert.equal(got.status, 0, got.err);
      assert.equal(got.out, want.out);
    });
  }
}

// physics_stack.ruu asserts the stacking thresholds measured on this build: six and ten boxes hold
// at both 10/4 and 16/8, and sixteen holds at 16/4 and 16/8 but not at 10/4 - at the default budget
// its top box slides 0.0670 against the 0.05 bar, so that row asks for the velocity budget sixteen
// boxes need rather than for a wider bar (it used to topple at 10/4 outright, top box 1.57 rad
// over and 12.84 slid). Twenty and twenty-four used to be thrown out of the world at BOTH counts,
// 85 to 206 units away; they now stay inside it, 9.97 and 13.95 from the origin, and sleep.
//
// That reversal is the adaptive per-island velocity iterations in physics.ruu doing what they were
// added for, and it is the case the fixture was written to make visible: it asserted the defect as
// a defect, the fix turned it red, and the numbers were re-recorded rather than a tolerance
// widened. The new assertions are the positive requirement - a tall stack stands and sleeps - which
// is a stronger claim than "more than 50 units away" was. The file's header says which parts are
// exact and which are bounds. It runs on the js backend only: the interpreter does not finish 900
// steps of up to 24 bodies inside the test budget, and these are behaviour thresholds, not a
// determinism claim - determinism is PROGS above.
test('physics_stack.ruu: the measured stacking thresholds hold (js)', { timeout: LONG }, () => {
  const got = built(P('physics_stack.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.match(got.out, /^FAILS 0$/m, got.out);
  assert.equal((got.out.match(/^PASS /gm) || []).length, 10, got.out);
});

// physics_sleep.ruu states the requirement that every grid of boxes at rest sleeps within 300 steps.
// It used to print 3 PASS and 2 FAIL: 4x10 and 10x10 (10 bodies tall) never slept because the
// residual velocity that grows up a stack (0.00198 at the bottom row to 0.18732 at the top) stayed
// above the 0.05 units/s threshold, and sleeping is island-wide, so the worst body decided for all.
// The adaptive per-island velocity iterations in physics.ruu close that: every grid now sleeps and
// the count is 0.
test('physics_sleep.ruu: grids at rest sleep, and two identical tall stacks stay bit for bit identical (js)', { timeout: LONG }, () => {
  const got = built(P('physics_sleep.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.equal((got.out.match(/^PASS /gm) || []).length, 5, got.out);
  assert.equal((got.out.match(/^FAIL /gm) || []).length, 0, got.out);
  assert.match(got.out, /^FAILS 0$/m, got.out);
});

// The save format's version, and what a reader does with a version it does not know. This is the only
// job that notices a save-format change landing without a version bump: writer and reader move together
// inside one binary, so a same-binary round trip passes whether or not the version moved. The fixture
// pins the literal 4.0 and the policy it enforces sits beside the serializer in physics.ruu above save().
test('physics_save_version.ruu: the save format version is pinned, and a newer save is rejected cleanly (js)', { timeout: LONG }, () => {
  const got = built(P('physics_save_version.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.equal((got.out.match(/^PASS /gm) || []).length, 7, got.out);
  assert.equal((got.out.match(/^FAIL /gm) || []).length, 0, got.out);
  assert.match(got.out, /^FAILS 0$/m, got.out);
});

// THE TRIPWIRE FOR CROSS-BINARY COMPATIBILITY, and it is a source-level check because there is nothing
// to run yet: no release tag carries a save or a load at all, so no released reader can be handed a save.
// The day a release ships one, this goes red and the cross-binary arm becomes mandatory - a reader built
// from that tag's commit, given a v4 save, must reject it cleanly rather than partially restore.
const SAVE_TAGS = ['rel-1.0.0', 'rel-1.0.1'];
const gitShow = (spec) => spawnSync('git', ['show', spec], { cwd: ROOT, encoding: 'utf8' });
test('no release tag carries save/load, so a released reader cannot be handed a save (tripwire)', () => {
  let checked = 0;
  for (const tag of SAVE_TAGS) {
    const rev = spawnSync('git', ['rev-parse', '--verify', `${tag}^{commit}`], { cwd: ROOT, encoding: 'utf8' });
    if (rev.status !== 0) continue; // a shallow clone without the tag is not this test's business
    const got = gitShow(`${tag}:compiler/stdruu/physics.ruu`);
    assert.equal(got.status, 0, `could not read physics.ruu at ${tag}: ${got.stderr}`);
    const fns = (got.stdout.match(/pub fn (save|load)\b/g) || []).length;
    checked += 1;
    assert.equal(fns, 0,
      `A RELEASE NOW CARRIES save/load (${tag}). The cross-binary arm is no longer optional: build the reader from ` +
      `${rev.stdout.trim()}, hand it a save written by the current writer, and assert it rejects it cleanly with ` +
      'the world it was given untouched - not a partial restore and not a silent drop of fields it did not ' +
      'recognise. Then add that reader to tests/game/physics_save_version.ruu beside the v1 and v2 snapshots.');
  }
  assert.ok(checked > 0, 'no release tag was readable in this checkout, so the tripwire could not run');
});

// The 10x10 grid is its own file and its own test. Together with the five checks above the run was
// 152 s and then 182.6 s on CI and was killed by the 180 s child limit; the 10x10 grid alone is
// 50.8 s on js (169 ms/step), the five others about 71 s.
test('physics_sleep_10x10.ruu: the 100-body 10-tall grid sleeps within 300 steps (js)', { timeout: LONG }, () => {
  const got = built(P('physics_sleep_10x10.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.equal((got.out.match(/^PASS /gm) || []).length, 1, got.out);
  assert.match(got.out, /^FAILS 0$/m, got.out);
});

// physics_order.ruu is the permutation fixture: the same 4x10 stack built four ways (bottom-up ids,
// top-down ids, a fixed LCG shuffle with seed 12345, and that shuffle reversed) must reach sleep at
// the DEFAULT 10/4. A player does not choose the order they drop boxes in, so an engine whose resting
// behaviour depends on construction order is wrong whichever order happens to be the good one.
// The old two-of-four record was the defect: overlap alone kept waking the shuffled stacks.
// With the relative-motion wake rule, all four orders sleep all 40 boxes. A return to two-of-four
// must fail this test instead of passing as an expected defect.
test('physics_order.ruu: the same stack sleeps in all four build orders (js)', { timeout: LONG }, () => {
  const got = built(P('physics_order.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.equal((got.out.match(/^PASS .* awake 0 asleep 40$/gm) || []).length, 4, got.out);
  assert.ok(!/^FAIL /m.test(got.out), got.out);
  assert.match(got.out, /^FAILS 0$/m, got.out);
});

// physics_spin_tunnel.ruu records a tunnelling defect with its controls in the same scene: a
// 3.0 x 0.2 bar at 60 u/s spinning at 40 rad/s crosses a 0.1 thick static wall (final_x 45.45 on
// js and 45.45 on wasm), and the same bar without spin is stopped (1.405 on both), as is the
// spinning bar at 40 u/s (2.855 on both) and against a 1.0 thick wall (2.405 on both). Five PASS
// lines and FAILS 0 mean the defect is where the fixture says it is; a fix turns the first and
// fourth lines red, which is the expiry note in the file. js and wasm must agree byte for byte.
test('physics_spin_tunnel.ruu: a spinning thin bar tunnels a thin wall, and js and wasm agree (defect recorded)', { skip: skipNative('wasm'), timeout: LONG }, () => {
  const js = built(P('physics_spin_tunnel.ruu'), 'js', dir, LONG);
  assert.ok(!js.buildFailed, js.err);
  assert.equal(js.status, 0, js.err);
  assert.match(js.out, /^FAILS 0$/m, js.out);
  assert.equal((js.out.match(/^PASS /gm) || []).length, 5, js.out);
  const wasm = built(P('physics_spin_tunnel.ruu'), 'wasm', dir, LONG);
  assert.ok(!wasm.buildFailed, wasm.err);
  assert.equal(wasm.status, 0, wasm.err);
  assert.equal(wasm.out, js.out, 'js and wasm disagree on the spinning-bar scene');
});

// The fuzz run keeps its invariant form: every body finite, inside the walls, and under the speed
// cap after 300 steps of a 43-body pile.
test('physics_fuzz: finite, contained, capped (interpreter)', () => {
  const r = interp(P('physics_fuzz.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /nonfinite 0 escaped 0 vmax_ok true/);
});

// The playable demo has to compile for the browser path; it needs a canvas to run, so it is built
// and not executed here.
test('physics_play.ruu builds for js', () => {
  const out = join(dir, 'play');
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', `--out=${out}`, join(ROOT, 'examples', 'game', 'physics_play.ruu')], { encoding: 'utf8', cwd: ROOT });
  assert.equal(b.status, 0, b.stderr);
});

// Measured cost: a pile of boxes on a static floor, 60 fixed steps, per body count. The numbers are
// printed so a CI run leaves them in the log; the assertion is only that the run completes and the
// world stays sane, because a timing assertion on shared CI hardware is a flaky test.
function bench(backend, n, steps) {
  const out = join(dir, `bench-${backend}`);
  const b = spawnSync(process.execPath, [RUU, 'build', `--backend=${backend}`, '--cap=args', `--out=${out}`, P('physics_bench.ruu')], { encoding: 'utf8', cwd: ROOT });
  if (b.status !== 0) return { buildFailed: true, err: b.stderr };
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [join(out, 'program.mjs'), String(n), String(steps)], { encoding: 'utf8', cwd: ROOT });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { out: r.stdout, err: r.stderr, status: r.status, ms };
}

// The character controller's ground probe enables the scripted jump. The downward pick at frame
// 200 must select the named top box and the resulting impulse must change its velocity. Neither
// behavior depends on the scene's coordinates, numeric body IDs, or exact contact counts.
// Scope: the interpreter and js only. This file imports gl, so wasm builds but its node host has no
// gl_canvas and the run dies before main, and llvm refuses the extern JS functions outright - both
// measured here, and neither is caused by the query. The four-backend claim lives in
// physics_raycast.ruu, which imports nothing.
test('physics_play.ruu: the ground probe and the pick ray drive the headless demo (interpreter and js)', { timeout: LONG }, () => {
  const args = ['--cap=args', '--', '--headless', '300'];
  const want = spawnSync(process.execPath, [RUU, 'run', join(ROOT, 'examples', 'game', 'physics_play.ruu'), ...args], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(want.status, 0, want.stderr);
  assert.match(want.stdout, /^jump supported true rose true upward true$/m, want.stdout);
  assert.match(want.stdout, /^poke stack top true upward face true impulse moved true$/m, want.stdout);
  assert.match(want.stdout, /^final bodies [0-9]+ dropped 6 peak_contacts [0-9]+ sleeping [0-9]+ nonfinite 0$/m, want.stdout);

  const out = join(dir, 'play-headless');
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', '--cap=args', `--out=${out}`, join(ROOT, 'examples', 'game', 'physics_play.ruu')], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(b.status, 0, b.stderr);
  const got = spawnSync(process.execPath, [join(out, 'program.mjs'), '--headless', '300'], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.stdout, want.stdout, 'the js build and the interpreter disagree on the headless demo');
});

// The top-down room: no gravity, a motorised revolute door, three pickups collected by
// overlaps_circle and an aim ray by raycast_except. Exact lines, because they are the whole
// demonstration: three picks at three frames, the door driven to its limit, the aim on the divider,
// and one contact once the player has nothing left to collect and walks into the wall.
test('physics_topdown.ruu: pickups by overlap, a motorised door, the aim ray (interpreter and js)', { timeout: LONG }, () => {
  const args = ['--cap=args', '--', '--headless', '300'];
  const want = spawnSync(process.execPath, [RUU, 'run', join(ROOT, 'examples', 'game', 'physics_topdown.ruu'), ...args], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(want.status, 0, want.stderr);
  assert.match(want.stdout, /^picked 1 at frame 12$/m, want.stdout);
  assert.match(want.stdout, /^picked 3 at frame 75$/m, want.stdout);
  assert.match(want.stdout, /^frame 120 bodies 8 contacts 1 player 341\.0,307\.2927033921706 collected 3 door 1\.2$/m, want.stdout);
  assert.match(want.stdout, /^aim body 5 point 355\.0,307\.2927033921706 normal -1\.0,0\.0 fraction 0\.007$/m, want.stdout);
  assert.match(want.stdout, /^final bodies 8 collected 3 door 1\.2 peak_contacts 1$/m, want.stdout);

  const out = join(dir, 'topdown-headless');
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', '--cap=args', `--out=${out}`, join(ROOT, 'examples', 'game', 'physics_topdown.ruu')], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(b.status, 0, b.stderr);
  const got = spawnSync(process.execPath, [join(out, 'program.mjs'), '--headless', '300'], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.stdout, want.stdout, 'the js build and the interpreter disagree on the headless demo');
});

// The platformer demo draws a ramp, so its own run has to say the character walked up it. The room
// builds the ramp as a 200 x 20 box at (230,405) rotated -0.35 rad: its surface rises
// 200 * sin(0.35) = 68.58 units from foot to top. The headless run walks the character right from
// x 83, and over the 71 frames its centre is inside the ramp's span it is grounded on every one of
// them and rises 66.68 units, from y 415.82 to y 349.14 - the whole climb, and the difference from
// 68.58 is the part of the span the centre never occupies. A ramp drawn and never measured is a
// picture of a ramp.
test('physics_platform.ruu: the demo walks up the ramp it draws (interpreter and js)', { timeout: LONG }, () => {
  const args = ['--cap=args', '--', '--headless', '240'];
  const want = spawnSync(process.execPath, [RUU, 'run', join(ROOT, 'examples', 'game', 'physics_platform.ruu'), ...args], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(want.status, 0, want.stderr);
  assert.match(want.stdout, /^ramp frames 71 grounded 71 climbed 66\.67653062910097 from y 415\.81835461928983 to y 349\.14182399018887$/m, want.stdout);
  assert.match(want.stdout, /^final x 487\.9999 y 417\.9999 grounded frames 178 of 240 dash wall 12$/m, want.stdout);

  const out = join(dir, 'platform-headless');
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', '--cap=args', `--out=${out}`, join(ROOT, 'examples', 'game', 'physics_platform.ruu')], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(b.status, 0, b.stderr);
  const got = spawnSync(process.execPath, [join(out, 'program.mjs'), '--headless', '240'], { encoding: 'utf8', cwd: ROOT, timeout: LONG });
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.stdout, want.stdout, 'the js build and the interpreter disagree on the headless demo');
});

test('bench: cost per step on the js backend', () => {
  for (const n of [50, 100]) {
    const r = bench('js', n, 60);
    assert.ok(!r.buildFailed, r.err);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /checksum -?[0-9]/);
    const perStep = r.ms / 60;
    console.log(`js backend, ${n} boxes, 60 steps: ${perStep.toFixed(2)} ms/step (${r.ms.toFixed(0)} ms total)`);
    assert.ok(perStep < 500, `js physics step is far too slow: ${perStep} ms`);
  }
});
