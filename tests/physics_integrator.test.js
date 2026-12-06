// The integrator's closed form, asserted against a derived number rather than against another
// runtime.
//
// physics::step is semi-implicit Euler: integrate_forces adds gravity to velocity (v += g*dt,
// compiler/stdruu/physics.ruu:1758) and integrate_positions adds the new velocity to position
// (y += v*dt, :1789), with no substeps and no damping on this body. For k steps from y0 with
// velocity v0 under gravity g and step dt:
//
//   y(k) = y0 + dt * sum(i = 1..k) (v0 + i*g*dt) = y0 + dt*(v0*k + g*dt*k*(k+1)/2)
//
// The scene has no contact on any step: the box starts at y = 100 and the floor is at y = 195, so
// nothing touches it within the 15 steps. y0 = 100, v0 = -220, g = 400, dt = 1/60, k = 15:
//
//   y = 100 + (1/60)*(-220*15 + 400*(1/60)*15*16/2) = 100 + (-3300 + 800)/60 = 58.3333...
//
// Open question, recorded rather than resolved: the mid-air y of examples/game/mini_game.ruu at
// frame 60 is 136.333 on the interpreter and 136.361 in the js host, while this same closed form
// applied to that scene (jump at frame 45, 15 steps, resting y0 = 180) gives 138.333. The two
// engines agree with each other to 0.028 px and disagree with the derivation by 2 px, so the
// engines are consistent and that scene is not the one written down here. The candidates are the
// frame the scripted jump lands on relative to when set_velocity runs, and a contact impulse on
// the jump frame. That is a question about the scene, not about the integrator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const K = 15;
const Y0 = 100.0;
const V0 = -220.0;
const G = 400.0;
const DT = 1 / 60;
const WANT = Y0 + DT * (V0 * K + G * DT * (K * (K + 1)) / 2);

const PROGRAM = `import physics;
fn main() {
  var w = physics::new(0.0, 400.0);
  let b = physics::add_box(&mut w, 100.0, 100.0, 20.0, 20.0, 2.0);
  physics::set_friction(&mut w, b, 0.0);
  physics::set_velocity(&mut w, b, 0.0, -220.0);
  var k: int64 = 0;
  while k < 15 { physics::step(&mut w, 1.0 / 60.0); k += 1; }
  print("y=" + to_string(physics::y(&w, b)));
}
`;

const file = join(dir, 'freefall.ruu');
writeFileSync(file, PROGRAM);

function yOf(out) {
  const m = /y=(\S+)/.exec(out);
  assert.ok(m, `no y in ${out}`);
  return Number(m[1]);
}

test('the integrator places a body where the closed form says, on the interpreter', () => {
  const r = interp(file);
  assert.equal(r.status, 0, r.err);
  assert.ok(Math.abs(yOf(r.out) - WANT) < 1e-9, `y ${yOf(r.out)} against derived ${WANT}`);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`the integrator places a body where the closed form says, on ${backend}`, { skip: !HAVE_ZIG && backend !== 'js' && 'RUU_ZIG is not set' }, () => {
    const b = built(file, backend, dir);
    assert.ok(!b.buildFailed, b.err);
    assert.equal(b.status, 0, b.err);
    assert.ok(Math.abs(yOf(b.out) - WANT) < 1e-9, `y ${yOf(b.out)} against derived ${WANT}`);
  });
}
