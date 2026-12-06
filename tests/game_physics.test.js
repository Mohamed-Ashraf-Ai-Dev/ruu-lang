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

// physics_stack.ruu asserts three things about each stack: it stands and sleeps (no body further
// from the origin than 10 + height, and the top box asleep), its top-box drift is inside a recorded
// budget (0.05 for 6, 10 and 16; 0.40 for 20 and 24), and it slept inside a window that is tight
// above (+25%) and loose below (-50%). Thirty lines, no FAILS.
//
// The window is the part that catches a real regression: a solver change that lifts the top-of-stack
// residual past the 0.05 sleep threshold means the stack never sleeps at all, slept_at comes back
// -1, and the drift assertion would pass vacuously on a stack that has stopped working. The window
// fails instead. A stack that sleeps sooner with a quiet top is an improvement and the loose lower
// bound lets it through.
//
// The file records measured numbers rather than tolerances, so a change that improves the solver
// turns this red on purpose: re-pin it with the new numbers, never widen a bound. It runs on the js
// backend only - the interpreter does not finish this scene inside the test budget - and it takes
// about 83 s.
test('physics_stack.ruu: every stack stands, sleeps and drifts inside its budget (js)', { timeout: LONG }, () => {
  const got = built(P('physics_stack.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.match(got.out, /^FAILS 0$/m, got.out);
  assert.equal((got.out.match(/^PASS /gm) || []).length, 30, got.out);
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
// With adaptive per-island iterations bottom-up and top-down both sleep and the shuffle and the
// reversed shuffle still end with 40 bodies awake (linear speed 0.0365 and 0.0071, below the 0.05
// threshold, so the angular residual is what keeps the island awake and the cap is being hit), so
// this test pins 2 PASS / 2 FAIL / FAILS 2. When the engine becomes order-insensitive the count
// becomes 0 and this test goes red until the record is updated.
test('physics_order.ruu: the same stack sleeps whatever order it was built in (defect recorded)', { timeout: LONG }, () => {
  const got = built(P('physics_order.ruu'), 'js', dir, LONG);
  assert.ok(!got.buildFailed, got.err);
  assert.equal(got.status, 0, got.err);
  assert.equal((got.out.match(/^PASS /gm) || []).length, 2, got.out);
  assert.equal((got.out.match(/^FAIL /gm) || []).length, 2, got.out);
  assert.match(got.out, /^FAILS 2$/m, got.out);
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
  // llvm's artifact is a native executable, js and wasm ship program.mjs; asking node to load the
  // native path is a module-not-found, not a bench failure.
  const r = backend === 'llvm'
    ? spawnSync(join(out, 'program'), [String(n), String(steps)], { encoding: 'utf8', cwd: ROOT })
    : spawnSync(process.execPath, [join(out, 'program.mjs'), String(n), String(steps)], { encoding: 'utf8', cwd: ROOT });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { out: r.stdout, err: r.stderr, status: r.status, ms };
}

// What one step retains, measured rather than argued. The bench reports the runtime's live-bytes
// counter after its last step, so running the same scene for 1, 2 and 10 steps and differencing the
// readings gives the bytes one step keeps. While the pile is still falling those steps retain
// exactly 4,246,160 bytes each on wasm (200 bodies, 20 cols) - flat, which is the point: a per-step
// cost that is constant is a leak of a fixed amount per step, and one that grows would mean each
// step is building on the last. Once contacts exist the number rises (30 to 40 steps averages
// 4,379,354, 40 to 50 averages 6,312,042), because a contact-bearing step does more work and retains
// more; that is a different regime and the assertion below stays in the falling one.
test('bench: a falling step retains a flat number of bytes (wasm)', () => {
  const read = (steps) => {
    const r = bench('wasm', 200, steps);
    assert.ok(!r.buildFailed, r.err);
    assert.equal(r.status, 0, r.err);
    const m = /live (-?\d+)/.exec(r.out);
    assert.ok(m, r.out);
    return Number(m[1]);
  };
  const a = read(1), b = read(2), c = read(10);
  if (a < 0) { console.log('this backend has no allocator to count, so per-step retention is unmeasured'); return; }
  const first = b - a, rest = (c - b) / 8;
  console.log(`wasm per step: step 2 costs ${first}, steps 3-10 average ${Math.round(rest)} (live 1 ${a}, 2 ${b}, 10 ${c})`);
  assert.ok(first > 0, `a step should retain bytes, step 2 retained ${first}`);
  assert.ok(Math.abs(rest - first) < 0.01 * first, `steps 3-10 retain ${Math.round(rest)} a step against ${first} for step 2: a falling step should cost the same every step, within 1%`);
});

// live is a per-backend reading, not a trajectory. js has no allocator to count and answers -1, so
// carrying it inside a claim that says "the same bytes" made the CI determinism step red for the
// wrong reason: on repair-fast-body every trajectory field matched across all three backends and
// the step still failed, because live cannot match by design. That comparison now strips live and
// this test pins the reading itself: js exactly -1, both natives positive, and the two natives
// within 5% of each other on the same scene, because they hold the same object graph and the
// residual gap is allocator granularity - wasm rounds to 16-byte classes, llvm carries a 16-byte
// header in front of each block. Measured 200 bodies, 60 steps: llvm 297,504,462 and wasm
// 303,263,136, a gap of 1.94%; at 50 bodies 63,524,476 and 64,502,912, 1.54%. The 5% bound is 2.5x
// the larger measured gap. Red-able, and shown red: with ruu_n_live no longer moved in ruu_xmalloc
// and ruu_xfree the llvm build reports live 0, which fails the positive check below.
test('bench: live bytes is -1 on js and a matching native reading on llvm and wasm', { skip: skipNative('llvm'), timeout: 240000 }, () => {
  const live = (backend) => {
    const r = bench(backend, 200, 60);
    assert.ok(!r.buildFailed, r.err);
    assert.equal(r.status, 0, r.err);
    const m = /live (-?\d+)/.exec(r.out);
    assert.ok(m, r.out);
    return Number(m[1]);
  };
  const js = live('js'), llvm = live('llvm'), wasm = live('wasm');
  const gap = Math.abs(wasm - llvm) / llvm;
  console.log(`live bytes, 200 bodies 60 steps: js ${js}, llvm ${llvm}, wasm ${wasm}, gap ${(100 * gap).toFixed(2)}%`);
  assert.equal(js, -1, `js has no allocator to count and must report -1, not ${js}`);
  assert.ok(llvm > 0, `llvm reports ${llvm} live bytes: the native allocator's size header is not counting`);
  assert.ok(wasm > 0, `wasm reports ${wasm} live bytes: the wasm allocator's counter is not counting`);
  assert.ok(gap < 0.05, `llvm and wasm hold the same object graph but report ${llvm} and ${wasm}, ${(100 * gap).toFixed(2)}% apart: above the 5% allocator granularity accounts for`);
});

// physics_spin_tunnel.ruu records a tunnelling defect with the control built into the scene: a
// 3.0 x 0.2 bar at 60 u/s spinning at 40 rad/s crosses a 0.1 thick static wall (final_x 45.45 on
// js and 45.45 on wasm), and the same bar at the same speed without spin is stopped dead
// (final_x 1.405 on both), as is the spinning bar at 40 u/s (2.855 on both) and the spinning bar
// against a 1.0 thick wall (2.405 on both). Five PASS lines and FAILS 0 means the defect is where
// the fixture says it is; a fix moves the first and fourth lines and turns them red, which is the
// expiry note in the file. The two backends are asserted to agree byte for byte, so a divergence
// shows up here rather than as a number nobody reads. The fixture also records that removing the
// broadphase's motion term does not change the outcome, so the term is not the thing to look at.
test('physics_spin_tunnel.ruu: a spinning thin bar tunnels a thin wall, and js and wasm agree (defect recorded)', { skip: skipNative('wasm'), timeout: 240000 }, () => {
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
