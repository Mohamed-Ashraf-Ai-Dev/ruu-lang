# Physics (`physics`)

A 2D rigid-body engine in plain Ruu, `compiler/stdruu/physics.ruu`. No extern JS, no host calls,
no clock and no random number, so it behaves the same on the interpreter, the js backend and the
native backends. It is the module `mini_core`, `mini_game`, `physlab` and the demos import; the old
`physics2d` module is gone.

```ruu
import physics;

fn main() {
  var w = physics::new(0.0, 10.0);           // gravity: +y points down the screen
  physics::add_static_box(&mut w, 0.0, 10.0, 40.0, 1.0);   // floor: x, y, width, height
  let b = physics::add_box(&mut w, 0.0, 4.0, 1.0, 1.0, 1.0); // x, y, width, height, mass

  var frames: int64 = 0;
  while frames < 60 {
    physics::step_frame(&mut w, 1.0 / 60.0);  // whole fixed steps for this frame's elapsed time
    frames += 1;
  }
  print(to_string(physics::y(&w, b)));        // and physics::alpha(&w) to interpolate for drawing
}
```

## What it does

- Bodies: position, rotation, linear and angular velocity, mass, inertia from the shape and mass.
  Static, dynamic and kinematic. A dynamic body has `inv_mass > 0`.
- Shapes: circle, box, and any convex polygon up to `MAX_POLY` vertices. Polygons are normalised to
  counter-clockwise winding with outward normals, and a non-convex or degenerate one is refused.
- Broadphase: sweep and prune over motion-expanded boxes, sorted bottom-up, so pairs are not O(n^2).
  A spread-out field of 400 bodies produces 0 pairs, where every-pair would be 79,800; the
  100-box pile in the bench tests 100 pairs where every-pair would be 4,950.
- Contacts: real manifolds, two points per box face pair, generated from face and vertex regions,
  with speculative contacts so a fast body is stopped before it tunnels.
- Solver: sequential impulses with warm starting across steps, a 2x2 block solve for two-point
  manifolds (that is what makes stacks stand), restitution, friction with two tangent directions,
  and a separate position pass with `SLOP` 0.005 and `BETA` 0.2 so penetration is removed without
  adding energy.
- Joints: distance, revolute (with limits and a motor), prismatic (with limits and a motor), weld.
- CCD: substeps the step so no body moves more than one of its own extents per substep. The count
  comes from the fastest body in the world, measured against the world's reference step and
  quantized to a power of two (1, 2, 4, 8), and it deliberately does not read the `dt` that
  arrived: a count that moves with the last bit of the frame clock would make a one-ulp change in
  `dt` change the whole world's trajectory. Beyond eight substeps the step is clamped, and the
  A body past seven extents per reference step does not raise the world's count: it is stopped by
  the swept AABB and the speculative contact it generates, which is what actually prevents
  tunnelling (measured to 20,000 px/s against a 0.1 thick wall, 667 of the bullet's own extents per
  step). `capped_steps(&w)` counts the steps where a body relied on that rather than on substeps,
  so the state is visible. The point of keeping such a body out of the count is that one bullet
  must not make every other body in the world take eight substeps: that would cost the whole world
  for one body and change everyone else's numbers.
- Sleeping: an island sleeps when every body in it has been slow for `sleep_time`, and wakes on
  contact, impulse or a setter.
- Fixed timestep: `step_frame(elapsed)` accumulates and runs whole `fixed_dt` steps, capped at
  `max_steps` (8 by default) so a long frame cannot spiral. `alpha()` is the leftover fraction for
  drawing.
- Introspection: `pair_count`, `pair_a`, `pair_b`, `pair_points`, `pair_normal_x/y`,
  `pair_point_x/y`, `pair_sep`, `pair_normal_impulse`, `contact_points`, `touching`,
  `contact_normal_x/y`. This is what the tests assert on.

## Determinism

Pairs are processed in ascending id order and contact points in a fixed order, so the same program
gives the same numbers on every run and every backend. Trigonometry goes through `fmath`, which is
pure Ruu, so `cos` and `sin` do not depend on the host libm. Measured cost of that choice on the js
backend: 55 ms/step against 54 for `glmath` at 100 bodies, about 2%, and it buys bit-identical
results where a host libm may differ in the last digits.

## Cost

`tests/game/physics_bench.ruu` is the measurement: a pile of boxes falling onto a static floor.
Args are `<bodies> <steps> <cols> <vel_iters> <pos_iters>`, and it prints the work done plus a
checksum so two backends can be compared.

```sh
node bin/ruu.js build --backend=js --cap=args --out=OUT tests/game/physics_bench.ruu
node OUT/program.mjs 100 60 20 10 4
```

100 bodies, 60 steps, js backend: 56 ms/step at the default solver settings. 200 bodies: 103
ms/step. The cost is dominated by the runtime's struct copies in this backend, not by the physics
math, so these numbers say more about the js backend than about the solver.

## Solver settings

`set_iterations(&mut w, velocity, position)`, default 10 and 4. Measured on an asymmetric stack of
1x1 boxes (each one offset 0.02 and rotated 0.01 rad so the contacts are not perfectly symmetric),
900 steps, js backend:

| boxes | 10/4 (default) | 16/8 |
| --- | --- | --- |
| 6 | settles, sleeps, slide 0.005 | settles, sleeps, slide 0.017 |
| 10 | settles, sleeps, slide 0.025 | settles, sleeps, slide 0.032 |
| 16 | topples: slide 12.8, angle 1.57 | holds, sleeps, slide 0.003 |
| 20 | slide 2.56, never sleeps | not measured |
| 24 | explodes: top body leaves the world | stands, slide 0.96, still awake |

Cost of 16/8 against 10/4 on the 100-body pile: 60 ms/step against 56, about 7%. So the default
stays 10/4, and a game that builds towers taller than about ten boxes should call
`set_iterations(&mut w, 16, 8)`. That is a stated limit, not a fix: the real answer for very tall
stacks is a block solver over the whole stack, which is not in this module.

## Tests

- `tests/game/physics_world.ruu` - integration, resting, restitution, friction, momentum,
  inertia, polygons, contacts, sleeping, determinism, refused input.
- `tests/game/physics_joints.ruu` - the four joint types, limits and motors.
- `tests/game/physics_timestep.ruu` - a 5 s frame, a sustained 4 fps, frames that are never exactly
  one step, jittery frame lists, and determinism under a bad frame rate.
- `tests/game/physics_fuzz.ruu` - a 43-body pile stays finite, inside the walls and under the speed
  cap.
- `tests/game_physics.test.js` - runs all of them on the interpreter and compares each backend's
  output byte for byte, builds the demo, and prints the bench numbers.
