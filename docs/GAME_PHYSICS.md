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
ms/step. Those two rows were taken on another machine and are not comparable with the rows below.
Within one machine, two costs stack: the per-iteration solve, which is the backend's cost (struct
copies, as the next section measures), and the adaptive top-up, which at these sizes costs more than
the solve it adds to.

### The adaptive top-up's own cost

The adaptive loop from d6057ec is not free. Every step it builds the islands, rescans each island's
residual, and re-enters the contact solve once per island per ten-iteration block, so an island that
reaches the cap costs more than the same iteration count solved flat over the whole world. This
scene reaches the cap on most islands on every step (69 islands at 100 bodies, 147 at 200), which is
the worst case for the loop.

`physics_bench`'s scene, 60 steps, 20 columns, on 1c71a15 with the island body-list fix. Its sixth
arg is the adaptive cap, so the identical scene can be run with the top-up off (`<vel_iters>` equal
to the cap) or on:

```sh
node OUT/program.mjs 100 60 20 10 4 50   # top-up on: 10 base iterations, cap 50
node OUT/program.mjs 100 60 20 50 4 50   # top-up off: 50 iterations
```

ms/step, min of five runs on llvm and three on js, spread in brackets:

| tree | bodies | 10 iters, loop off | 10 iters, top-up to 50 | 50 iters, loop off |
| --- | --- | --- | --- | --- |
| llvm | 100 | 1.17 [1.16-1.18] | 1.58 [1.58-1.63] | 1.37 [1.37-1.41] |
| llvm | 200 | 2.46 [2.45-2.48] | 4.05 [4.05-4.24] | 2.81 [2.81-2.88] |
| js | 100 | 55.05 [55.05-62.75] | 91.70 [91.70-93.72] | 72.99 [72.99-78.23] |
| js | 200 | 102.06 [102.06-107.24] | 245.32 [245.32-249.85] | 131.50 [131.50-132.33] |

Against a 16.67 ms frame, llvm at the default settings is 1.58 ms/step at 100 bodies and 4.05
ms/step at 200. The middle column is the default, and in this scene it runs the cap's iteration
count and then pays the loop on top of it, so the gap between it and the right column is the loop's
own cost: 0.21 ms/step at 100 bodies, 1.24 at 200, and 18.71 and 113.82 on js. In a scene that pins the cap the top-up is pure
cost, and the flat cap is cheaper. It is not removable on that basis alone: d6057ec added it because
a 10-deep stack does not converge in the default ten iterations (its own measurement, 4x10 on js:
worst top-row speed 0.18732 at ten iterations, 0.02597 at twenty, exactly 0.0 at fifty), and the
pass is what lets the tall grids sleep at all.

The island body-list fix (each island's members in `isl_head`/`isl_next`/`isl_roots`, built once a
step, instead of walking every body in the world to find the island's own) cut the loop's cost and
changed no result. Default settings, same harness and run counts, before and after:

| tree | bodies | before | after |
| --- | --- | --- | --- |
| llvm | 100 | 1.81 [1.81-1.83] | 1.58 [1.58-1.63] |
| llvm | 200 | 5.16 [5.16-5.21] | 4.05 [4.05-4.24] |
| js | 100 | 111.95 [111.95-115.41] | 91.70 [91.70-93.72] |
| js | 200 | 331.87 [331.87-346.80] | 245.32 [245.32-249.85] |

Every checksum in both tables is the one that setting had before the fix, and the flat path, which
the fix does not touch, moved within its own spread on llvm (1.39 to 1.37 at 100 bodies, 2.76 to
2.81 at 200) and by 3% on js (70.46 to 72.99, 127.79 to 131.50), which reads as drift between the
two js runs rather than as cost.

### Where the per-step allocation goes

The runtime allocates a heap copy for every struct-typed binding and does not free it, so a `let b =
w.bodies[i]` inside a per-step loop retains memory every step. Measured on wasm with the runtime's
live counter, a 200-body pile retains 4.35 MB per step at cda6cd6. Clone call sites in the generated
ll, by function, with the struct types:

| function | sites | types | reached per |
| --- | --- | --- | --- |
| warm_start_joints | 9 | Joint 1, Body 8 | joint per step |
| collect_pairs | 7 | Body 4, Shape 1, Proxy 2 | body per step |
| solve_prismatic_velocity | 7 | Joint 1, Body 6 | joint per iteration |
| solve_joint_position | 7 | Joint 1, Body 6 | joint per position pass |
| sort_proxies | 6 | Proxy 6 | comparison per step |
| collide_pair | 4 | Body 2, Shape 2 | pair per step |
| update_sleep | 4 | Joint 1, Body 3 | body per step |
| step | 4 | Body 2, Shape 2 | step |
| rebuild_pairs | 3 | Body 2, Pair 1 | pair per step |
| prepare_contacts | 3 | Pair 1, Body 2 | pair per step |

Thirty of those 55 sites are in the four joint functions and cost nothing in a scene with no
joints, which is most of them. The measured value of fixing a site is small: `collect_pairs` alone,
converted to field reads, saves 160,800 bytes per step (3.7% of 4.35 MB) and 2% of the wall clock at
200 bodies, 60 steps, wasm. Fixing the sites is not a route to zero and not a route to the native
tier; only the compiler emitting no copy gets there.

### The 36-body cliff on js

A resting grid costs more than its body count suggests, and the reason is the adaptive velocity
iterations, not the backend. Measured on the js backend, `tests/game/physics_sleep.ruu`, 300 steps
per scene, wall clock from the start of the run to that scene's line:

| scene | bodies | time |
| --- | --- | --- |
| 4x4 grid | 16 | 4.7 s |
| 6x6 grid | 36 | over 100 s |

The same js backend on `physics_bench` is linear in bodies (3.07 s at 16 bodies, 6.96 s at 36, 11.05
s at 60 for 300 steps), so this is not the backend's per-operation cost. It is the adaptive top-up:
a 36-body island settles with a residual just above the quiet threshold and takes the full forty
extra velocity iterations on most steps.

The forty iterations buy about 8%: measured on the 6x6 grid at step 16, the base ten iterations
leave the island at 0.0553 units/s and four further blocks of ten end at 0.0511. The residual is
already at its steady state when the base count finishes, so more iterations inside the step cannot
lower it - which is also why three stopping rules were measured and none of them helps:

- an entry criterion using the sleep path's accumulated quiet time changes nothing (the island's
  quiet streak is zero until it is about to sleep anyway);
- a stagnation rule that breaks when a ten-iteration block fails to cut the worst residual by a
  tenth fires, but leaves 4x10 and 10x10 awake (40 and 100 bodies awake, none asleep), so it breaks
  the tall grids it exists to serve;
- a fraction on the position correction changes nothing, and cannot: the position pass writes
  positions and never velocity, so it cannot feed motion into the next step.

So the cliff is documented rather than fixed. **Anything above a 4x4 grid belongs in the native
tier**: on js, use a 4x4 grid or smaller for behaviour tests, and measure cost on llvm or wasm. The
adaptive pass stays: with it compiled out, 4x10 and 10x10 never sleep at all (40 and 100 bodies
awake) and the two-identical-stacks determinism check fails.

## Solver settings

`set_iterations(&mut w, velocity, position)`, default 10 and 4.

`BETA` is defined as 0.2 at the top of the module and the position solve does not use it: the
correction is the full penetration, capped at `MAX_CORRECTION` (0.2 world units) and run `pos_iters`
times per step. Applying the fraction (0.8 of a full correction per step) was measured and does not
change the 36-body cliff, so it is a positional-stability question and not a speed one. Measured on an asymmetric stack of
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

## What is here, and what is not

Seven things a game needs from a 2D physics library, and where this one stands on each.

| capability | status | evidence |
| --- | --- | --- |
| shapes | exists | circles and convex polygons up to 8 vertices; `add_circle`, `add_box`, `add_box_rot`, `add_polygon`, `add_polygon_rot`, each with a static and a kinematic form |
| broadphase | exists | sweep and prune over swept AABBs; `sort_proxies` is a bottom-up merge sort, so it is O(n log n) whatever order the bodies arrive in, and `pair_count` / `broadphase_pairs` report the work |
| narrowphase | exists | `man_circle_circle`, `man_poly_circle`, `man_poly_poly`; two contact points per manifold, one speculative point when the shapes are separated, a stable contact id per point for warm starting |
| solver | exists, with a measured cost limit | sequential impulse with warm starting, restitution, friction, a position pass, per-island adaptive velocity iterations, and island sleeping. The 36-body cliff above is the cost limit |
| joints | exists | distance, revolute, prismatic and weld, with limits and motors, solved in both the velocity and position passes |
| CCD | partial - speculative contacts, no time of impact | fast bodies are caught by swept AABBs and speculative contacts, plus up to 8 substeps. Measured: a 0.05-radius circle against a 0.1-thick static wall stops dead at every speed tested to 100,000 units/s (1,667 units per step, 33,333 of its own radii). With the swept AABB disabled the same probe tunnels at the lowest speed tested, 100 units/s, so the mechanism is what is doing the work. There is no time-of-impact solver, no rotation-aware sweep, and `set_bullet` stores a flag nothing reads |
| determinism | exists | pairs in ascending id order, contact points in a fixed order, trigonometry through `fmath` rather than the host libm, and every behaviour file compared byte for byte against the interpreter on js, llvm and wasm |

The honest summary: a platformer or a top-down game with ordinary speeds is fully covered, including
joints and sleeping. What is missing is true continuous collision - the swept contacts cover the
common case and are measured to absurd speeds, but a game that needs exact time of impact, or a
sweep that accounts for rotation, does not have it here.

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
