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
  tunnelling (measured to 20,000 px/s against a 0.1 thick wall, 667 of the fast body's own extents
  per step). `capped_steps(&w)` counts the steps where a body relied on that rather than on
  substeps, so the state is visible. The point of keeping such a body out of the count is that one
  very fast body must not make every other body in the world take eight substeps: that would cost
  the whole world for one body and change everyone else's numbers. There is nothing to switch on:
  every body gets the swept box and the speculative contact.
- Sleeping: an island sleeps when every body in it has been slow for `sleep_time`, and wakes on
  contact, impulse or a setter.
- Fixed timestep: `step_frame(elapsed)` accumulates and runs whole `fixed_dt` steps, capped at
  `max_steps` (8 by default) so a long frame cannot spiral. `alpha()` is the leftover fraction for
  drawing.
- Queries: `raycast(&w, ox, oy, dx, dy)` takes a finite segment and returns the nearest shape it
  meets - body id, world hit point, surface normal and the fraction along the segment - or nothing,
  with `no_ray()` as the value a `??` fallback gives. The broadphase is the segment against each
  body's box (`collide::segment_aabb`), and a body whose box the ray enters later than the best hit
  so far is skipped before any per-edge work. A ray that starts inside a shape does not report that
  shape - the query answers "the first surface this ray meets from outside" - so a ray fired from a
  body's own centre comes back empty and must be started just outside the body. Static, kinematic
  and sleeping bodies are all hittable. It is a query against the shapes
  where the last step left them: it does not sweep, so a body moving fast within a step is still
  where that step put it. Cost on a 400-body field, 2,000 rays, 878 hits: js 281 us per ray, llvm
  35 us, wasm 37 us, which is 0.70 / 0.087 / 0.091 us per body tested. The first version of the
  scan bound each body to a local, and a struct binding is a heap copy: that cost 2.14 ms per ray
  on js. Reading body fields one at a time took it to 0.28 ms, 7.6x.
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

### Which phase holds it

Seven reads across two steps, wasm, 200 bodies, 20 cols. The step keeps 4,028,112 bytes and the
second step keeps exactly the same 4,028,112, so it is per step and not a one-off; the driver keeps
218,048 between steps, 5% of a step.

| interval (the two points it spans) | bytes at 200 bodies | share of the step |
| --- | --- | --- |
| top of step to collect_pairs returning | 910,320 | 23% |
| collect_pairs returning to rebuild_pairs returning | 2,916,368 | 70% |
| rebuild_pairs returning to the end of the solve | 191,664 | 5% |
| end of the solve to the bottom of the step | 135,072 | 3% |
| bottom of step 1 to top of step 2 | 218,048 | between steps |

The pair rebuild is the bulk of it, and it is not the pair list: this scene keeps 0 pairs after the
rebuild. The interval costs 4,096 bytes per broadphase candidate pair - 712 candidates, 2,916,368
bytes read, 4,096.0 a candidate - so it is a fixed per-call cost on the narrowphase path, not a
structure that grows with the scene.

Ten blocks per candidate, summed as a net over all 712 calls in one step (wasm, 200 bodies, 20
cols, step 1). The parts add to the interval with nothing left over:

| block | bytes a candidate |
| --- | --- |
| `let ba = w.bodies[a]` | 224 (Body) |
| `let bb = w.bodies[b]` | 224 (Body) |
| `let sa = w.shapes[..]` | 320 (Shape) |
| `let sb = w.shapes[..]` | 320 (Shape) |
| `let pa = poly_world(&ba, &sa)` | 928 (Poly: the local, the return copy, the binding) |
| `let pb = poly_world(&bb, &sb)` | 928 (Poly, same three) |
| `let m = man_poly_poly(pa, pb)` | 528 (Man) |
| `w.bodies[a]` again, in rebuild_pairs' keep test | 224 (Body) |
| `w.bodies[b]` again, same place | 224 (Body) |
| the returned Man, copied into `let man` at the call site | 176 (Man) |
| **sum** | **4,096** |

712 x 4,096 + 16 = 2,916,368, which is the interval read to the byte.

An earlier version of this table read one candidate statement by statement and totalled 3,488, 608
short, and quoted the interval as 2,791,056. Both were wrong in the same way: a single-candidate
read counts what is allocated at that instant, and it missed rebuild_pairs' own two body bindings
(448 a candidate) and the copy of the returned Man (176). The copy is not transient - the net
interval keeps it. Trust the net sum over every call in the step, not a statement-by-statement walk.

Which rule frees which block, measured rather than assumed. The per-binding rule (a `let` bound to
an Index, a Field or a deref of a struct) covers six of the ten - the four collide_pair bindings and
rebuild_pairs' two - 1,536 a candidate. With that rule applied the rebuild interval is 2,916,368
before and after (wasm, 200 bodies, 20 cols), because every one of those bindings is borrowed into
`poly_world(&ba, &sa)` and the borrow veto refuses all six. Four other intervals do shrink, and a
step keeps 480,784 less: the rule works, it just cannot reach this path.

So this interval needs two more rules, and neither of them is the per-binding rule:

1. A borrow proof that asks the right question. "The return value depends on the argument" is not
   "the callee retains the argument's pointer". A callee that reads an argument and returns a fresh
   aggregate computed from it keeps nothing, and a by-value aggregate return is a copy by
   construction, so it cannot be a pointer into the argument. The obligation to prove: no
   pointer-typed return, and no store of the parameter's address into a global, transitively. It
   must still veto a callee that stores the parameter's address in a global and one that returns a
   pointer or a borrow; if it cannot veto those, it is a hole and not a fix. Measured ceiling: the
   four collide_pair bindings are 1,088 a candidate, 774,656 of the interval.
2. Freeing the copy of a by-value aggregate call result, `let man = collide_pair(...)`. The two Poly
   groups and the Man are all produced by calls; how much of each group this reclaims is not
   measured, so no number is claimed here.

Neither rule is a regression story: the per-binding fix was never going to close this interval, and
a later reader should not go looking for the one that broke.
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
| CCD | partial - speculative contacts, no time of impact | fast bodies are caught by swept AABBs and speculative contacts, plus up to 8 substeps. Measured: a 0.05-radius circle against a 0.1-thick static wall stops dead at every speed tested to 100,000 units/s (1,667 units per step, 33,333 of its own radii). With the swept AABB disabled the same probe tunnels at the lowest speed tested, 100 units/s, so the mechanism is what is doing the work. There is no time-of-impact solver and no rotation-aware sweep |
| queries | exists | `raycast` returns the nearest shape along a segment with its body, point, normal and fraction; box-rejected before any per-edge work. Measured: 15 checks, a wall hit at fraction 0.49375, a gap miss with a plug-in-the-gap control that hits, a rotated box hit at its rotated corner (-sqrt(2)), a ray that starts inside a shape reporting nothing, a ray every step leaving the world bit-identical to one never probed. 0.70 us per body tested on js, 0.087 on llvm |
| determinism | exists | pairs in ascending id order, contact points in a fixed order, trigonometry through `fmath` rather than the host libm, and every behaviour file compared byte for byte against the interpreter on js, llvm and wasm |

The honest summary: a platformer or a top-down game with ordinary speeds is fully covered, including
joints, sleeping and ray queries. What is missing is true continuous collision - the swept contacts
cover the common case and are measured to absurd speeds, but a game that needs exact time of impact,
or a sweep that accounts for rotation, does not have it here. `raycast` is a static query: it tests
the shapes as the last step left them and does not sweep between steps.

## Tests

- `tests/game/physics_world.ruu` - integration, resting, restitution, friction, momentum,
  inertia, polygons, contacts, sleeping, determinism, refused input.
- `tests/game/physics_joints.ruu` - the four joint types, limits and motors.
- `tests/game/physics_timestep.ruu` - a 5 s frame, a sustained 4 fps, frames that are never exactly
  one step, jittery frame lists, and determinism under a bad frame rate.
- `tests/game/physics_raycast.ruu` - a ray at a wall, through a gap (and the same ray with the gap
  plugged), a circle, nearest-wins, a segment too short, a ray starting inside a shape, a rotated
  box, a ray from below, a sleeping body, a query that changes nothing, refused input.
- `tests/game/physics_fuzz.ruu` - a 43-body pile stays finite, inside the walls and under the speed
  cap.
- `tests/game_physics.test.js` - runs all of them on the interpreter and compares each backend's
  output byte for byte, builds the demo, and prints the bench numbers.
