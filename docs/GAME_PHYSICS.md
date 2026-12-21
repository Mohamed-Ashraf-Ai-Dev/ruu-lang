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
  adding energy. Where a resting body actually ends up depends on how its contact began, which is not
  obvious and costs an evening when it is found the hard way: see *What a body rests at* below.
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

**Those two figures are machine-dependent, so treat them as an upper bound rather than a constant.**
Re-measured 2026-12-08 on a second host, same commit, same bench source, same args, minimum of three
runs with the 0-step run of the same size subtracted: 33.6 ms/step at 100 bodies and 58.8 at 200, which
is 1.67x and 1.75x faster than the figures above on the same code. A slower machine looks like that
uniformly at both sizes. Compare bench numbers only against numbers measured on the same host in the
same session, and quote the host with the number.

**A level, measured end to end.** The bench above is a pile of boxes with no level around it. The
other number a game cares about is a real grid with a controller walking it: 40 x 23 cells through
`add_tiles_with_slopes`, a border, two platforms and one slope, which merges to 7 bodies, and a
character at 3 units a second run for 240 frames and again for 480, with the 240-frame run subtracted
from the 480-frame run so startup and compilation cancel out. Measured 2026-12-09:

| scene | interpreter | llvm |
| --- | --- | --- |
| 7 static bodies, 0 pairs, character walking | 2.52 ms/frame | 0.073 ms/frame |
| the same level plus 20 crates: 27 bodies, 21 pairs | 59.02 ms/frame | 1.106 ms/frame |

At 60 Hz the budget is 16.7 ms a frame. On llvm the level with twenty crates uses 6.6% of a frame and
the level alone 0.4%; on the interpreter the level alone is 15% of a frame and the crates are 3.5 times
over the budget. The interpreter figures are one run each rather than a minimum of five, because each
takes 20 to 33 seconds; the llvm figures are the best of five. The llvm runs peak at 35,944 kB of
resident memory for the character-only level and 370,536 kB with the twenty crates, which is the
per-step allocation in the compiled backend scaling with the body count rather than with this module.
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
| 6 | settles, sleeps, slide 0.0115 | settles, sleeps, slide 0.0099 |
| 10 | settles, sleeps, slide 0.0236 | settles, sleeps, slide 0.0178 |
| 16 | settles, sleeps, slide 0.0670 (still awake at 600 steps, slide 0.0519) | holds, sleeps, slide 0.0227 |
| 20 | settles, sleeps, slide 0.0643, 9.98 from the origin | settles, sleeps, slide 0.0290 |
| 24 | settles, sleeps, slide 0.1355, 13.98 from the origin | settles, sleeps, slide 0.0667 |

Those cells are not a separate measurement: they are the detail lines
`tests/game/physics_stack.ruu` prints (`node bin/ruu.js build tests/game/physics_stack.ruu
--backend=js`), eleven rows, `FAILS 0`, so this table and the fixture read the same run. Read on
25113b9f, and the eleven lines are byte-identical on 20302468, on a0cca276 and on the island rewrite
merged onto 25113b9f. An earlier version of this table
said sixteen boxes topple at 10/4 (slide 12.8, angle 1.57), twenty slide 2.56 without sleeping, and
twenty-four explode at 10/4 and stand at 16/8 (slide 0.96). The sixteen-box topple is real but it
belongs to the tree before `d6057ecb` (adaptive velocity iterations per island): at `67bf09b6`, 900
steps, 10/4 reads slide 12.841, angle 1.5686, the top box on the floor at y 9.0. The twenty- and
twenty-four-box cells do not reproduce on any tree this repository builds: at `67bf09b6` both are
thrown out of the world at both counts (20 boxes 65.0, tops at y 136.7; 24 boxes 57.8, tops at y
86.0; 16/8 blows up as well), and from `7ee7631f` on they settle and sleep.

Cost of 16/8 against 10/4 on the 100-body pile: 60 ms/step against 56, about 7%. So the default
stays 10/4, and a game that builds towers taller than about ten boxes should call
`set_iterations(&mut w, 16, 8)`. That is a stated limit, not a fix: the real answer for very tall
stacks is a block solver over the whole stack, which is not in this module.

A stack's resting pose is a function of the velocity-iteration budget, not something that converges as
the budget rises. Sixteen boxes, the same scene as the table above, 600 steps, js: slide 0.0519 at
10/4, 0.0177 at 14/4, 0.0061 at 18/4, 0.0247 at 22/4. That sequence is not monotonic, and why 22/4 is
worse than 18/4 is not established. Read those four as four different equilibria rather than as a
curve, and do not read "more iterations" as "better": 18/4 is the best of the four measured, not a
floor, and a budget above it has to be measured rather than assumed. `iterations(&w)` returns the
budget a world is actually solving with, so a test or a debug overlay can print it instead of
remembering what it passed in.

The boundary is one iteration wide, measured the same way: at 600 steps and four position iterations,
16 boxes at 10/4 are still awake with slide 0.0519, while 11/4 sleeps at 0.0459 and 12/4, 13/4 and 14/4
sleep at 0.0247, 0.0238 and 0.0177. Eleven is the first budget that settles, not a recommendation: its
slide is 1.1x inside the 0.05 the sixteen-box row holds at 16/4, so use 16/8 for towers and read eleven
as where sleeping begins.

That boundary is a step-count property, not a rounding one. At 600 steps and at 900 steps the
sixteen-box slide is the same digits at every budget from eleven up - 0.045919 at 11/4, 0.024723 at
12/4, 0.023845 at 13/4, 0.017711 at 14/4, 0.019667 at 16/4 - because the stack is asleep and its pose
has stopped moving. At 10/4 the two step counts disagree, 0.0519 still awake at 600 against 0.0670
asleep at 900, and that disagreement is not noise: perturbing the top box's starting x by 1e-9 moves
the slide by 1.06e-10 at 10/4, 2.98e-10 at 11/4 and 1.05e-10 at 16/4. Ten is a stack that has not
stopped, not a solver that cannot make up its mind. So do not hunt for this boundary by tightening a
tolerance: step the same scene longer and read whether the number moved.

What a stack does when it does not sleep, because that is what an author meets first: at 10/4 sixteen
boxes are still awake at 600 steps and settle asleep by 900, sliding 0.067 on the way - past the 0.05
the sixteen-box row holds at 16/4. A stack that has not slept keeps its island awake and keeps
sliding; it does not fall over immediately, which is why the reading is easy to miss and why the row
above is recorded as current behaviour rather than as a target.

## What a body rests at

A resting contact does not always settle in the same place, and the difference is 0.005 world units,
which is 0.3 pixels at 60 px per unit and enough to make two scenes disagree about where the ground
is. Measured on a 1x1 box against a static floor whose face is y 9.5, gravity 10, 240 steps, js
backend, where 9.0 is flush and 9.005 is `SLOP` inside the surface:

| how the contact began | where the box ends |
| --- | --- |
| fell into contact (starts at 6.0) | 9.0, exactly on the surface |
| started 0.4 inside (starts at 9.4) | 9.005, exactly `SLOP` inside |
| started 0.9 inside (starts at 9.9) | 9.002454619813383 |

The rule: a pair whose closest features are still apart when the contact is created is a speculative
contact, and a face pair that meets that way gets two support points and is solved onto the surface,
where it stays. A pair that is already interpenetrating when it is created takes the position pass
instead, and that pass corrects only penetration deeper than `SLOP`, so it leaves the pair exactly
`SLOP` inside. In practice: a body dropped, thrown or stepped onto a surface rests on it, and a body
placed inside a surface, or one whose contact was established while overlapping, rests 0.005 inside
it. Both are stable; they are just different places.

This is why a pose a scene asserts is worth re-measuring rather than deriving. A box that was placed
overlapping a floor and one that fell onto the same floor are both settled and both asleep, 0.005
apart, and nothing in the world reports which case you are in. If a scene needs the geometric rest, let
the body arrive at the surface rather than starting inside it.

## A character controller

A platformer character does not have to be a body in the world. `cast_circle` and `move_circle` are
enough, and that is what `tests/game/physics_platform.ruu` and `examples/game/physics_platform.ruu`
do: the character is a struct, every move is `move_circle`, and "am I on the ground" is a downward
`cast_circle` with a tolerance.

Two things cost an hour each when they are found the hard way.

**A cast that starts inside a shape returns nothing.** A cast that starts already overlapping has no
answer, so it returns `none`. A controller that puts its character 0.006 inside the surface it means
to stand on therefore gets no hit from every cast it makes: it does not report a contact at zero
distance, it reports nothing, and the character falls through the world. Start the character on the
surface, and let `move_circle`'s 1e-4 skin keep it out of it afterwards.

**Gravity then zero is not probe then move.** Moving the character down by gravity and then zeroing
its velocity when that move hits something standable looks equivalent to probing first. It is not:
`move_circle` has already slid the character along the surface, and on a slope that displacement is
downhill, so the character walks up the ramp and slides back down it in the same frame. The fixture
measured it as "climbed -4.71 units" on a 20-degree ramp. Probe first, and a grounded character is
not moved down at all.

Which test catches which: the browser suite in `tools/webharness/tests/physics_platform.mjs` measures
that the ramp is climbed and a wall stops the character; it passes with gravity-then-zero put back,
because that bug only shows at slow walk speeds. `tests/game/physics_platform.ruu` is the test that
catches it, driving the same controller at 3 units per second. A green browser suite is not evidence
that a controller is written correctly.

And a module's own cases prove the queries, not the wiring: a fixture is written by the person with
the same model of the module that the module's author had. The checkpoint that stopped the character
was found by the demo on its first headless run, because the demo put a sensor in the path where no
fixture had one - a sensor is visible to every query by design, so a controller must use
`cast_circle_solid` and `move_circle_solid` to walk through it.

A second instance, and the reason to say it twice: the demo added gravity twice, once inside its step
function and once in each caller, so every jump rose 44 units where 96 was launched and was airborne
for 21 frames where a full jump takes 44. The fixture could not see it - its controller calls the same
step function and never adds gravity outside it - and the browser test could not either, because it
only needs the character to clear 35 units. The scripted run's numbers found it: a per-frame print of
`y`, `vy` and the contact normal showed the velocity reaching zero in 11 frames instead of 22, which no
amount of reading the controller would have shown.

A slope limit is one number read off the grounded cast's normal: standable if `ny <= -0.75`, about
41 degrees. On a 20-degree ramp (`ny` -0.9394) the character walks up, climbing 2.56 units over 180
frames at 3 units/s. On a 57-degree one (`ny` -0.5403) it slides 55.79 units downhill in 18 frames.

**A step stops a walk, and the fix is three moves.** A horizontal `move_circle` is blocked by a face
however short it is, so a character walks into a 6-unit kerb and stops. `move_circle_step` is the
retry a game writes by hand: raise the disc by `step`, move it across, lower it again, and take the
result only if it lands no more than `step` below where it was raised, so a cliff edge is not climbed
either. Measured in `tests/game/physics_platform.ruu` case (n) on a 6-unit step: the plain walk stops
at x 37.9999, the same walk with `step` 8 lands on the step at x 40.0, y -8.0001, and the same call
with `step` 4 is refused and returns the blocked result unchanged.

That is only true while the lip is taller than the disc's centre. A round character rolls over a lip
whose top face is below its centre: the edge catches the corner, the slide along that normal has an
upward component, and the walk carries it up. Measured on a floor whose top face is y 456, a disc R 17 walking
right at 4 units per frame with `step` 0: an 8-unit lip is taken to x 621.92, y 430.86 and a 15-unit
lip to x 594.68, y 423.81, neither of them using the assist. The assist is for the lips the slide
cannot take - a 20-unit lip stops the same walk dead at x 202.9999, and with a step of 24 it climbs to
x 608.07, y 418.82. So a game that wants a wall its character cannot walk up should know that any lip
shorter than the radius is not a wall; `tests/game/physics_platform.ruu` case (aa) is the pair that
pins both sides of that boundary.

### A rectangular actor

`cast_circle` and `move_circle` are the disc's pair; `cast_box` and `move_box` are the same two queries for
an axis-aligned box, and a box is not a disc with a bigger radius. Two 1x10 pillars with their inner faces at
x -1 and 1 leave a 2.0 slot: a 1.96 x 0.4 box passes it and its circumscribed disc of radius 1.01 does not,
meeting the corner at fraction 0.4858225531212422 of a ten-unit move, while a 2.04 wide box is stopped by the
pillar tops at 0.48. `tests/game/physics_cast_box.ruu` is those three numbers and the rest of the family: a
swept 0.2 x 0.2 box meeting a 0.05 thick wall 100 units away at 0.04875 in one call, a flush contact reported
at fraction 0 when the box moves into the face and nothing when it moves away, the one-way rule (a descent
from y -10 meets the top face at 0.44, the same move upwards is a miss), sensors, layer masks, a cast that
starts inside its target, `move_box` keeping all of a 1.0 horizontal move while stopping on a floor at
3.4999, and 400 casts against a 400 box grid summing to 133.33333333333334, which is 400 x 2.0/6, so the
count cannot be zero while a timing looks good.

The box has the disc's step move too. A 1x1 box standing with its top on a floor face at y 4 walks 4.0 into a
step whose top face is y 3.2: without a step it stops at 2.4999, which is the face at 3.0 less the half extent
and less the 1e-4 `move_box` leaves itself, and with a step of 0.85 it ends at (4.0, 2.6999) with two hits,
raised over the lip and dropped onto it. The same walk into a 1.2 ledge with the same 0.85 step is not
climbed and hands back the blocked result unchanged at 2.4999 with one hit, and the mask arm shows what the
step is standing on: put the step body on layer 2 and cast with mask 1, and the box walks the whole 4.0
across the floor to (4.0, 3.5) with no hits, because the thing it would step onto was filtered out.

What it costs on js is 0.379 s for the 400 casts in that fixture against 0.248 s for the same program with the
cast loop removed, so 0.33 ms a cast over a 400 body world, 0.8 us a body. The same code that read the body
struct before rejecting it on its bounds took 1.250 s, 2.5 ms a cast: the struct copy was 87 per cent of the
cost, and the reject on plain field reads is what removed it.

The narrowphase is the Minkowski sum of the mover and the target's bounds: one slab test on each axis, no
iteration. That is exact for every body whose geometry fills its bounds - a box, a tile run, a box rotated by
a quarter turn - and for a polygon rotated off the axes it sees the bounds, the same approximation `raycast`
makes on a rotated body, so on the corner region such a body does not occupy the box cast can report a hit
the shape would not give. `move_box` is `move_circle` with that cast, including the 1e-4 it leaves itself
short of each contact along the normal.

### Moving platforms

`move_platform` moves a static or kinematic body by a delta and carries or pushes whatever was resting
on the face it moves into. The sweep matters because a teleport plus penetration correction has no
direction, and that produced two opposite failures on the same lift: a crate resting on the platform
had gone to sleep, sleeping bodies are not integrated, so it was left hanging in the air (js: crate at
y -18.49 while the lift's top face reached -65, still asleep, no contact pair), and at speed the
penetration correction pushed the crate out of whichever face was nearer, so it ended 113.85 units
below the platform. Waking the crate without sweeping fixed the first and turned it into the second.

The sweep is the rule a game expects: anything within half a unit of the face the platform moves into
is displaced by exactly the overlap and woken, so the reported state follows from the motion instead of
from a separate call. Measured on the fixture, a crate asleep on a lift:

| lift speed | crate y after 60 frames | gap | awake |
| --- | --- | --- | --- |
| 0.5 units/frame (30 units/s) | -38.0 | 0.0 | yes |
| 1.0 units/frame (60 units/s) | -68.0 | 0.0 | yes |
| 3.0 units/frame (180 units/s) | -188.0 | 0.0 | yes |

Those are `tests/game/physics_platform.ruu` cases (p) and (q). Case (r) is the control: a crate
standing on the floor 50 units from the lift that rises the same 60 frames does not move and stays
asleep, which is what a sweep that nudged the whole world would fail.

Three limits, stated rather than hidden. The carried axis is the larger of `|dx|` and `|dy|`, so a
diagonal move carries along one axis only. A body squeezed between the platform and another body is
displaced into it and left to the solver, which is the crushing case and not solved here. And the
platform is swept by its box, so a rotated platform carries along its box rather than its face.

### The pattern a game should copy

Three things go wrong in this order, and each one has a measurement behind it.

Drive the platform on simulated time, not on the clock. Accumulate the frame delta and move the
platform by the distance that delta implies, so a slow frame moves it further rather than making the
cycle run slow. The demo does it with one delta to a target each frame: the lift waits a second, then
travels 200 units on a 2.5-second cycle, and on the canvas the lift and the crate on it move together
(lift 335.0 -> 315.0 px, crate 310.2 -> 292.7 px, offset -24.8 -> -22.3 px).

Let a body go to sleep before you need it carried. A sleeping body is not integrated, so a platform
that teleports leaves it hanging (js: crate at y -18.49 while the lift's face reached -65), and it is
the sweep in `move_platform` that makes the motion the thing that wakes and displaces it. A crate
asleep on a lift is carried with a gap of 0.0 at 30, 60 and 180 units/s; the same crate 50 units away
stays asleep and does not move, which is the control.

### Kinematic moving platforms

`add_kinematic_box` and `add_kinematic_circle` make a body with no mass, and `set_platform_velocity(w, id, vx,
vy)` is what moves it. `set_velocity` refuses a massless body on purpose, because a velocity handed to a static
wall is a promise the integrator does not keep, so a platform's velocity has its own door and that door only
opens for a kinematic body. A kinematic platform moves itself by its velocity every step, records the delta it
actually moved by, and hands that delta to whatever stands on it: a character rides it with no code in the
game, and a crate on it is carried by the contact.

Two different things carry, and they have different limits:

- A crate on a belt is carried by friction, so it slips `v^2/(2*mu*g)` while it comes up to the belt's speed,
  and it keeps up only while that slip is shorter than the room it has left. On a 12 unit platform with mu
  0.4 and g 9.81 the crate stops keeping up at 6.875 units/s against a predicted
  `sqrt(2*mu*g*5.75) = 6.7176`, and the same bisection at a 1/30 step gives 6.875, so the limit is friction
  and not the step size. Measured slip against the formula at 2, 4 and 8 units/s: 0.4931 / 0.5097, 2.0055 /
  2.0387, 8.0884 / 8.1549 - about 3% under, which is the one-step overshoot in the discrete impulse.
- A lift carries by the normal push, so it has no such limit: a crate rises the whole distance at 2000
  units/s, which is 33.3 units of travel per step against a crate 0.5 units across, because the contact is
  speculative and the position correction resolves the sweep. What stops a lift is the position cap, not the
  contact.

A character rides exactly: 60 frames of a platform at 3 units/s moved it 2.9999999999999973 in x and 0.0 in y,
grounded on every frame.

### Conveyors

A belt is a surface speed, and so is a spinning platform: the two are one rule. `step_character` moves the
character by the surface velocity at the point it stands on, minus the ground body's own translation (the carry
already applied that), plus any conveyor. `point_velocity_x/y(w, id, x, y)` is what reports it, which is
`omega x r` plus the body's velocity.

- A character 2 units from the pivot of a platform spinning at 1 rad/s was at
  (2.189774478445381, -0.47514379396521195) after 0.25 rad, against a rotation prediction of
  (2.1852288026758124, -0.47410450320159886). The 0.005 is the platform's tilt and the contact slop. Before
  this rule the character did not move at all (x 2.0 to 2.0) and on a tilting box it was airborne in half a
  second.
- A platform that does not spin carries nothing: the same character stayed at x 2.0 for 45 frames.
- A crate on the same spinning platform is dragged by the contact alone, 0.33699999999999997 units from
  where it started after 0.25 rad (0.34093690473145016 measured before a face pair could be solved
  with two support points), so a rotation carry that moved only characters would be wrong.

What this does not model: a real spinning platform throws a body outward unless friction holds it. A character
has no friction coefficient in this module, so the surface carry is exact and there is no centrifugal drift. A
game that wants a character to be flung off a fast turntable has to ask for it; the module will not invent it.

`set_conveyor(w, id, speed)` gives a body a surface speed and `set_conveyor_dir(w, id, dx, dy)` the direction it
runs in, normalised, defaulting to +x so a flat belt is still one call. `conveyor`, `conveyor_dir_x` and
`conveyor_dir_y` read them back. The body itself does not move and takes no force, so a belt is usually a static
box - and because the rule lives in the friction solve, a belt on a kinematic platform is the same rule and not
a second feature. One direction and one speed, not a velocity pair: a belt on a ramp wants the direction to
follow the face, which is what the direction is for.

- Friction drives the relative *surface* velocity to zero, so a crate on a belt is dragged toward the belt's
  speed and stops following when it has caught up. The slip while it catches up is `v^2/(2*mu*g)`: at 6
  units/s with mu 0.4 and g 9.81 the crate slipped 4.537260000000021 against a predicted 4.587155963302751.
- A character standing on a belt is carried at the belt's speed through the same step move its own walking
  uses: one second of a belt at 3 units/s moved it 2.999999999999991 in x and 0.0 in y, still grounded.
- A belt running into a wall stops the character at the wall rather than pushing it through: it ended at x
  1.9449391932565956 against a wall face that puts a 0.4 disc at 2.1, after a second and a half of a 5
  units/s belt that would have carried it 7.5 units.
- A belt at zero is the control, and it is exactly the old behaviour: a crate on one reaches 0.0 units/s and
  does not move.
- A belt on a 15 degree ramp runs along the face: with the direction set to the ramp's own tangent and the
  speed at 3 units/s, the direction reads (0.9659258262890683, 0.25881904510252074) and the crate's velocity
  is (2.897777478867204, 0.776457135307562) against the belt surface (2.897777478867205, 0.7764571353075622),
  climbing from y -0.7619264002314788 to y 1.1773806820944124. A belt that pushed along x would drive the
  crate into the face instead.

`conv_x` is part of the save record, so a save written before this field existed does not load.

Use a character for steps, not a dynamic body. A body does climb small ones - a 1 unit box driven at a kerb
at 3 units/s gets over one 0.484375 tall, about half its own height, and at 1 unit/s it gets over nothing -
but the limit is the box's own corner geometry rather than a policy you can set, and it drops to nothing as
the speed drops. A character has a step assist you choose (`step_up`), and it works at any walking speed. A
one-way platform, by contrast, works for both: the solver applies the same "from above or from below" rule the
casts do (see One-way platforms). The character in `examples/game/physics_play.ruu` is a
circle moved by `move_circle_step` with a step up of 10, and on the canvas it sits 4.1 px higher
crossing a kerb 8 units tall than it does on the floor. The fixture's case (s) is the same claim with
exact numbers: a disc R 3 with a step up of 6 climbs a kerb whose top is 4 above the floor (x 36.62,
y 2.94), and with a step up of 0 it stops at the face (x 6.9999, y 7.0).

### Pushing a body

A character is a disc moved by queries, so the solver never sees it and it cannot shove anything by existing.
Set `c.push_force` and the controller puts a force on the body it walks into: the impulse per step is
`push_force * dt` along the walk, applied in `step_character` to the body the cast finds, and the move that
found it stays blocked in the same frame. A crate too heavy to move is therefore a wall that stops the
character exactly as it did before the push existed.

Two rules decide when the push fires. The walk must be blocked, and the face it hit must be a wall and not the
corner of a low crate the step assist rides over: `|nx| >= 0.9`, a face within 26 degrees of vertical. A crate
low enough to be a step is still a step and is not pushed at all.

Call `step` before `step_character` in a frame, the order every fixture here uses. The impulse lands on the
body's velocity and the next step resolves it, so a push is felt one step (1/60 s) after it is applied, and a
`push_force` of zero (the default) changes nothing about a character that never had one.

The numbers, each from `tests/game/physics_push.ruu`:

- A character walking at 3 units/s with `push_force` 10 pushes a 1 unit crate 4.1652 units in 2 s and follows
  it to x 5.2636 (case (pa)). The push is continuous, not one shove.
- The same force against a 100 unit crate moves it 8.4e-8, which is zero to the last float, and the character
  stops at x 1.0999, the crate's face at 1.5 less its radius (case (pb)).
- With `push_force` at zero the same crate moves 0.0 and the character stops at x 1.0999 (case (pc)), which is
  the control that makes the first number the push's and not the walk's.
- A 0.3 unit crate under the default step assist moves 0.0 while the character climbs over it to x 5.9370
  (case (pd)): a step is not a wall, and a wall is what a push needs.

A character walking on a body pushes that body backwards too, if the game asks for it with
`c.push_ground = true`: the friction at its feet is a real force on the surface, applied opposite the walk.
It is off by default and separate from `push_force`, because a crate low enough to be a step must stay a step -
a character that climbs a 0.3 unit crate and then slides it out from under itself is not the same feature as
one that shoves a wall, and case (pd) is what keeps it honest. With it on, a 4 unit crate under a character
walking at 2 units/s with `push_force` 40 slides 6.6818 units backwards and the character walks off the edge
of it; the same crate with `push_ground` off moves 0.0, and a 40 unit crate moves 0.0 under the same force,
because the foot push is a force the solver can refuse (case (pg)).

A row of ten crates is a force question and not a controller one. At `push_force` 10 the row barely compresses
- the first crate moves 0.0604 and the last 0.0, because ten crates at friction 0.4 on 9.81 need about 39
units of force to break away - and at 60 the whole row moves as one, the first crate 3.2986 and the last
3.1139, a lag of 0.1847 (case (ph)).

A crate pushed into a second crate pushes the second one through the solver, not through a second push: the
controller only ever touches the crate it walked into, and the contact between the two carries the force on. In
a row of two 1 unit crates, the first moves 1.6699 and the second 1.6513 in 2 s while their gap closes from 1.02
to 1.0014, which is the crates pressing together rather than a second impulse (case (pf)). A row of crates is
therefore a solver question and not a controller one, and `push_body` still names only the first.

`c.push_body` says which body the push went into: the crate's id on the frames a push fired, and -1 on every
frame where the walk was not blocked. It is cleared at the start of each step, so a game reads it on the frame
the push happened - a sound, a push animation, a slower walk or a switch all need the id, and casting again to
find it would be the module's job done by every game. In the light crate case the push fired on 57 of 120
frames and named the crate on all of them, and with `push_force` at zero the same walk reports -1 on all 120
(case (pe)).

The push is a force on the body and nothing on the character. The controller has no mass for a body to push
back with, so walking into a crate never slows the character down; the crate is what feels it. Every
platformer's push makes the same trade, and the alternative - the character as a body in the solver - gives up
the step assist, the one-way face and the exact surface carry, which is the whole controller.

### Contact events for a character

A character is not a body, so the solver's began and ended lists never mention it, and `hits` says a wall was
hit without saying which one. The three states a game diffs instead of casting:

- **Landed, and left the ground**: `grounded` and `ground_id`. Landing is `grounded` going false to true, and
  the id on that frame is the body it landed on; leaving the ground is the same pair going the other way.
- **Left the wall**: `wall_id`, the body the walk was blocked by this step, or -1 when the walk was free. A
  character walking into a crate reports the crate from the frame the walk is blocked and -1 again from the
  frame it turns away (case (pi): -1 for 21 free frames, the crate from frame 21 to 55, never another body,
  -1 again from frame 0 of the walk back).
- **Still on the belt**: `ground_id` names the belt for every frame the character stands on it, and the belt's
  own `conv_speed` and `conv_dir_x/y` say what it is doing, so a game reads the surface rather than an event.

Landing is measured, not assumed: a character dropped from 3 units above a crate reports `grounded` false then
true from frame 20 of 120, with `ground_id` the crate on every frame after and never anything else (case
(pj)). `wall_id` costs one cast on the frames the walk is actually blocked, and it runs whether or not the
game asked for a push, because a wall's identity is a contact event and a push is a force.

### Trigger zones

A sensor never blocks or pushes a character - that is what a sensor is - so the only thing it can do for a
character is report itself. `character_sensors(w, c)` returns the sensor bodies the character's disc overlaps
this frame, ascending by id, and `character_in_sensor(w, c, id)` answers for one zone without building a list.
A game diffs the list between two steps: an id that appears was entered on that frame, an id that disappears
was left on it.

Measured in `tests/game/physics_trigger.ruu`, all on the interpreter:

- A sensor is walked through at full speed: 3.0 units in 60 frames at 3 units/s with 0 hits, against the same
  box as a solid, which stops the character at 1.5999 and is named in `wall_id` (case (ta)).
- Entered on frame 31 and left on frame 68 of 120, 37 frames inside, with the list holding exactly the zone on
  every one of those frames and nothing else (case (tb)).
- Two overlapping zones are both reported, ascending: a character that starts inside both sees 2 entries on the
  first step that asks, and 20 of 20 steps report both (case (tc)).

### The character

A character is a disc moved by queries, not a rigid body: a step assist, a one-way face and a
drop-through key all need "which way was it going", which a solver contact cannot express. The module
owns that character now, so a game does not write the probe reach, the slop, gravity inside the step,
the step assist, the drop routing or the carry.

```ruu
import physics;

fn main() {
  var w = physics::new(0.0, 900.0);                          // gravity: +y points down the screen
  physics::add_static_box(&mut w, 0.0, 450.0, 480.0, 20.0);   // the floor the character stands on
  var hero = physics::character(120.0, 400.0, 17.0);          // x, y, radius; y is the centre of the disc

  let dt = 1.0 / 60.0;
  var frame: int64 = 0;
  while frame < 120 {
    let vx = 3.0;                                             // what the input says this frame
    let drop_held = false;
    let jump_pressed = false;
    physics::step_character(&mut w, &mut hero, vx, dt, drop_held, jump_pressed);
    physics::step_frame(&mut w, dt);
    frame += 1;
  }
  print(to_string(hero.x) + " " + to_string(hero.grounded));
}
```

`physics::Character` holds the state and the tuning a game always sets (radius, step_up, jump_speed,
slope); gravity comes from the world. The orderings are the point: gravity is applied inside the step
and not before it, the drop key routes the probe and the fall through the through-variants, the walk
takes the step assist, and the carry is applied to a platform that moved under the character.

That carry fixes the order of the frame's calls. `move_platform` records the delta a body moved by,
and `step_character` applies it to the character standing on that body at the start of its next step,
then clears it, so a frame is `step_character`, then `move_platform`, then `step`. Move the platform
first and the delta is lost before it can be applied - the platform has already risen into the
character, and a cast that starts inside a shape finds nothing - and the character falls through the
platform carrying it. Fixture case (x) measures both: a gap of -0.5 to the face for all 60 frames in
the right order, -669.5 in the wrong one.

A game that wants a controller of its own shape can still build one from the primitives: the casts,
the moves and `ground_body` are public and unchanged, and that is how the demo's controller was
written before the module took it over. It is a second path, not the recommended one.

### Triggers: entered and exited

A sensor is a body that overlaps and is found by every query but never pushes anything, which is what
a pickup, a checkpoint or a door needs. What a game then asks is "which of these did I just enter",
and until now it wrote that by keeping last frame's overlap list and diffing it by hand - the same
code in every game, so the module owns it now:

```ruu
import physics;

fn main() {
  var w = physics::new(0.0, 0.0);                              // no gravity: the walk is the only motion
  let zone1 = physics::add_circle(&mut w, 5.0, 0.0, 0.5, 0.0);
  physics::set_sensor(&mut w, zone1, true);
  let zone2 = physics::add_circle(&mut w, 8.0, 0.0, 0.5, 0.0);
  physics::set_sensor(&mut w, zone2, true);

  var prev: Vec<int64> = Vec::new();
  var x = 0.0;
  var frame: int64 = 0;
  while frame < 24 {
    let now = physics::overlaps_circle(&w, x, 0.0, 0.5);
    let enter = physics::entered(&prev, &now);   // ids in now that were not in prev
    let leave = physics::exited(&prev, &now);    // ids in prev that are not in now
    if enter.len() > 0 { print("enter " + to_string(frame) + " at x " + to_string(x)); }
    if leave.len() > 0 { print("leave " + to_string(frame) + " at x " + to_string(x)); }
    prev = now;
    x = x + 0.5;
    frame += 1;
  }
}
```

```text
enter 8 at x 4.0
leave 13 at x 6.5
enter 14 at x 7.0
leave 19 at x 9.5
```

Two sensor circles at (5,0) and (8,0) of radius 0.5, a radius-0.5 disc walking right at 0.5 units per
frame from x 0: the first is entered on frame 8 (x 4.0) and left on frame 13 (x 6.5), the second
entered on frame 14 (x 7.0) and left on frame 19 (x 9.5). Touching counts as overlapping: the
boundaries above are where the centres are exactly 1.0 apart. `entered(now, now)` is empty, so a
frame that runs twice does not fire a trigger twice.

## Slopes and the ground threshold

A slope is a triangle, not a rotated box: a rotated box has a slope on both faces and its ends stick
out of the cell, so a level made of them has a lip at every join. `add_slope` and `add_static_slope`
take a rectangle centre with full extents and one of four directions that name the corners the
diagonal runs to - `SLOPE_RISES_RIGHT`, `SLOPE_RISES_LEFT`, `SLOPE_CEIL_RISES_RIGHT`,
`SLOPE_CEIL_RISES_LEFT` - with the solid part below the diagonal for the first two and above it for
the ceilings. `add_tile_slope` takes the grid cell, tile size and grid origin that `add_tiles` takes,
so a level builder never has to know that the polygon constructor recentres on the centroid.

A whole grid comes in through `add_tiles_with_slopes`: the same `cells` array `add_tiles` takes, where
a non-zero cell still means solid, plus a second array of the same length where -1 means "not a slope"
and one of the four directions marks a slope cell instead. The two arrays are separate on purpose - a
level file that already has a 3 in it keeps meaning solid, so nothing that reads a level changes
meaning under it. Solid cells merge into rectangles exactly as they do in `add_tiles`, slope cells do
not merge (a triangle is not a rectangle), and the ids come back with every solid body first in the
row-major order `add_tiles` uses and then the slope cells in row-major order.

`Character.slope` is the steepest face the controller treats as ground, written as the y component of
the surface normal with y growing upward negative, compared inclusively. The default is -0.643, which
is cos 50 degrees. Written as angles, because a cosine hides the number that matters:

| `slope` | admits faces up to |
| --- | --- |
| -0.643 (default) | 50 degrees |
| -0.7071 | 45 degrees exactly |
| -0.75 | 41.4 degrees |

Measured on the interpreter, a character at 3 units a second for 240 frames, grounded frames out of
240 on a face of each angle:

| face | grounded frames | what it does |
| --- | --- | --- |
| 35 degrees | 129 | climbs, walks off the top and falls |
| 40 degrees | 125 | climbs, walks off the top and falls |
| 45 degrees | 123 | climbs, walks off the top and falls |
| 50 degrees | 37 | the 37 are the flat floor before the face; the face stops it at x 0.4957 |

The default was -0.75 until it was measured: a 45 degree slope is a face a level has, and -0.75 puts
it 0.007 outside the threshold, where float noise and a different face length decide the answer. That
is a coin flip dressed as a policy, and the character read as not grounded on every frame of a 45
degree face while sitting at exactly the right distance from it.

**Friction, and the angle of no return.** Friction mixes as `sqrt(fa * fb)` and tan 45 degrees is
exactly 1, so a body with friction 1.0 on a 45 degree face slides off: it presses on the face at
exactly the tangent distance `r * sqrt 2` from the line and then runs down it. Measured, a circle of
radius 0.25 on a 45 degree slope ends at (-11.71, 98.00) after 300 steps. A shallower face holds. A 45
degree slope is walkable by a character controller or not at all, and it is not a resting surface for
a body; a level that wants one to hold wants friction above 1.0.

## Every hit along a ray

`raycast` returns the nearest body a ray meets. The direction arguments are a vector whose LENGTH IS
THE RAY'S LENGTH, not a unit direction with a separate distance: `raycast(&w, 0.0, 1.0, 0.0, 8.0)` is a
ray from (0, 1) that reaches eight units up, and passing `0.0, 1.0` for a wall four units away casts
one unit and returns nothing. That failure is silent - an empty result from a cast that never reached
anything looks exactly like a cast that missed - so a probe that measures cast cost must assert its hit
count before it measures anything.

`raycast_all` returns all of them, nearest first, as a
`Vec<RayHit>`, and `raycast_all_mask` is the same with a layer mask: a shotgun pellet, a laser that
passes through two enemies, a line of sight with several candidates. Both go through the same per-body
A cast returns `?RayHit` and there is no `!= null` test: unwrap with `?? physics::no_ray()` and read the
miss from `body == -1`. That is the form every fixture uses and it is not the form someone reaches for
first - `if c != null` does not compile, which is a discoverability gap rather than a bug.

test, so the first entry of `raycast_all` is exactly what `raycast` returns. Measured in
`tests/game/physics_platform.ruu`: three boxes on layers 1, 2 and 4 with near faces at x 9, 19 and 29
give three hits at 9.0, 19.0, 29.0 with bodies 0, 1 and 2, the first equal to what `raycast` returns,
and mask 4 gives one hit at 29.0.

The sort is an insertion sort with a strict comparison, so it is stable: two surfaces hit at the same
fraction come back in body order, and the lower body id is first. "Nearest" at a tie is therefore
defined rather than left to the sort, and the fixture pins it with two boxes whose near faces coincide
at x 9.0 - both hits at x 9.0, bodies in ascending id order.

## Collision filtering

A body carries a `layer` and a `mask`: `layer` is the one bit it is on, `mask` the set of layers it
will touch. Two bodies collide only when both agree - each one's mask has the other's layer bit - so a
rule written on one body is a rule the other can refuse. The defaults are layer 1 and every bit in the
mask, so a scene that never calls `set_collision` behaves exactly as it did before the filter existed.

```ruu
import physics;

const WALL: int64 = 1;
const PLAYER: int64 = 2;
const BULLET: int64 = 4;

fn main() {
  var w = physics::new(0.0, 0.0);
  let p = physics::add_box(&mut w, 0.0, 0.0, 2.0, 2.0, 1.0);
  physics::set_collision(&mut w, p, PLAYER, WALL | BULLET);   // the player touches walls and bullets
  let b = physics::add_circle(&mut w, 0.0, -1.1, 0.2, 0.1);   // touching the player's face, so they overlap
  physics::set_collision(&mut w, b, BULLET, WALL);            // a bullet touches walls only
  // The player's mask has the bullet bit, but the bullet's mask has no player bit: no pair, so the
  // bullet never pushes the player and the player never pushes the bullet.
  physics::step(&mut w, 1.0 / 60.0);
  print("pairs " + to_string(physics::pair_count(&w)));
}
```

```text
pairs 0
```

The filter is in every path the module exposes, not only the contact list:

| Path | Filtered form |
| --- | --- |
| the pair list | automatic, from the two bodies' layer and mask |
| `raycast` | `raycast_mask(w, ox, oy, dx, dy, mask)` |
| `cast_circle` | `cast_circle_mask(w, cx, cy, r, dx, dy, mask)` |
| `cast_box` | `cast_box_mask(w, cx, cy, hw, hh, dx, dy, mask)` |
| `move_box` | `move_box_mask(w, cx, cy, hw, hh, dx, dy, slides, mask)` |
| `move_box_step` | `move_box_step_mask(w, cx, cy, hw, hh, dx, dy, slides, step, mask)` |
| `overlaps_point` | `overlaps_point_mask(w, x, y, mask)` |
| `overlaps_circle` | `overlaps_circle_mask(w, cx, cy, r, mask)` |
| `overlaps_aabb` | `overlaps_aabb_mask(w, minx, miny, maxx, maxy, mask)` |
| `move_circle` | `move_circle_mask(w, cx, cy, r, dx, dy, slides, mask)` |
| `move_circle_step` | `move_circle_step_mask(w, cx, cy, r, dx, dy, slides, step, mask)` |
| the character controller | `Character.mask`, on the struct `character` returns |

A query's mask is one-sided: it selects by the body's layer, because a query has no layer of its own.
The pair list is the only place the test runs both ways.

Triggers are the second half of the same idea. A trigger is a sensor (`set_sensor`) on its own layer:
found by `overlaps_*_mask`, never in the contact list, so it can be entered and left without pushing
anything. In `tests/game/physics_platform.ruu` a radius-0.4 player walking at 3 units/s through a 2x2
sensor on layer 8 ends at x 7.99999999999998 with 0 pairs formed at any step, the query finds it one
body at a time, and `entered`/`exited` fire once each; the control, the same box with the sensor flag
off, stops the player at x 3.6 - the face at 4.0 less the radius - with 1 pair.

The same file measures the filter itself. A crate dropped onto a floor lands at y 85.00345852905579
with 1 pair; with its own mask admitting the floor it lands at the same y to the last bit; with its
mask refusing the floor it falls to y 138.8069999999999 with 0 pairs; and with the crate's mask wide
open and the floor's mask refusing the crate it falls to the same y - the reciprocal direction, which
a one-sided test would miss. Giving the floor its mask back 20 steps in lands the crate at the control's
y.

What it costs, on the js backend, is below the noise of the measurement: the same forty-box heap for
160 steps takes 5.581 s with the pair test present and 5.608 s with it deleted, medians of three
alternating runs, a run-to-run spread of 1.5 per cent - so two integer ANDs per candidate pair cannot
be resolved here and are under that. What it buys is resolvable: the arm where each body only touches
its own layer ends with 24 pairs against 40, and a different final layout. In the three-arm file the
same 480 steps take 13.775 s with the filter against 14.192 s without, but that comparison also hands
the unfiltered build more work in the third arm, so the pair count is the clean number and the wall
clock there is not.

A body left on layer 0 is on no layer: nothing collides with it and no query finds it. Layers are bits
in a signed 64-bit integer, so 1 through 62 are usable and -1 means every bit.

## Contact events

`begin_events(w)` and `end_events(w)` are the counts for the last step; `begin_a`/`begin_b` and
`end_a`/`end_b` are the two body ids of the i-th one, so "which bullet hit which enemy" is a loop over
two ids instead of a scan of the pair list diffed against last frame. The impulse is not in the event,
because the pair list is built before the solve and the impulse is only known after it:
`pair_index(w, a, b)` finds the pair and `pair_normal_impulse(w, i, k)` reads its normal impulse.

Measured in `tests/game/physics_platform.ruu`: a radius-2 ball at 40 units/s against a crate resting on
a floor begins touching on step 50 with 3 begins that step, ids 1 and 2, normal impulse
13.789636822170477; removing the ball ends the pair with 3 end events naming the same two ids; and the
same ball filtered out by its own mask has no begin event at all.

## A level from a grid

`add_tiles(w, cells, cols, tile, x0, y0)` takes a row-major `Vec<int32>` where a non-zero cell is a
solid tile, and returns one body id per rectangle it made, in row-major order. Tiles are `tile` units
square and the grid's top-left cell's top-left corner is `(x0, y0)`, with y growing downward, so row
0 is the top of the level.

Solid cells merge into rectangles: a run that is identical to the run directly above it extends that
box downward. A room shell drawn as 34 x 23 tiles - a ceiling row and a wall down each side, 110 solid
cells - is 4 bodies: 110 if you place one box per cell, 44 if you merge only along rows, 4 once
identical runs merge downward. A filled 40 x 23 room, 920 tiles, is 1 body and builds in 7 ms on js,
1 ms on llvm and 20 ms on the interpreter, against 95 ms / 3 ms / 516 ms for the same room placed as
920 individual boxes.

Merging only along rows is the version that looks finished and is not: it leaves a room's four walls
at one body per tile, which is exactly the cost the builder exists to remove. That is why the merge
is per rectangle.

Every rectangle is one full-extents box, so its centre is the middle of the rectangle. To ask how big
one came out, use `bounds(w, id)`, which returns `[min_x, min_y, max_x, max_y]` from the box cached on
the body - it works for circles and rotated boxes too, and it is the only way to learn the size of
something the level data only described in cells.

The demo builds its room shell this way (`examples/game/physics_platform.ruu`). What a grid cannot
express, it keeps placing by hand: the floor is two boxes with a 0.02-unit seam the character has to
walk across, and the two ramps are rotated boxes.

## One-way platforms

`add_oneway_box(w, x, y, width, height)` makes a box a character can jump up through and then stand
on. It stops a disc only on the way down, and only when the disc started above its top face:

- jumped through from below: `move_circle_solid` from y 60 to y 30 passes the platform at top y 35,
  0 hits, ends at y 30
- stood on from above: the same move downward stops at y 32.9999 with normal (0, -1), 1 hit
- walked through sideways: a horizontal move crosses it, 0 hits
- dropped through on a key: `move_circle_through` from y 32.9999 falls to y 52.9999, 0 hits

`set_one_way(w, id, true)` marks a body that already exists, which is what a platform drawn from a
grid needs: `add_tiles_with_slopes` takes a kind per cell and `TILE_ONE_WAY` is the one that marks a
cell as a jump-through platform, so a level does not need a second pass over the ids. `is_one_way`
answers.

Both paths apply the same rule, and it is the solver that owns it for bodies. A manifold's normal
points from the pair's first body to its second and y grows downward, so a body resting above the
platform sees the platform's push with a negative y. `rebuild_pairs` drops the manifold when the
one-way body's normal-y sign says the other body is below it: the pair produces no contact at all, no
impulse, no friction and no separation, and it is still tested again next step, so a body passing
through is caught on the far side. A crate dropped from above rests on the platform; a crate thrown up
through it keeps going. The cast path drops the hit on the same question, and the two agree by
construction because it is one rule read from one normal.

The grid path is a separate thing on purpose. The grid's kinds array says what a cell is; the solver
decides whether two bodies touch. `add_tiles_with_slopes` marking a cell `TILE_ONE_WAY` and the
solver's filter both go through `Body.one_way`, so nothing has to be kept in sync by hand.

A body can drop through too. `drop_through(w, id, frames)` gives a body a countdown of fixed steps during which
it ignores one-way platforms entirely, and `drop_frames(w, id)` reads what is left; a static body is refused,
because a platform has nothing to drop. The countdown is in frames, not substeps, so thirty frames is thirty
frames however many substeps the step takes. It is a command with a lifetime and not saved state: a save taken in
the middle of a drop restores the body as not dropping, which is why it is not in the save record. Measured in
case (bu): a crate resting at y -0.7473916413219716 on a platform with a floor at y 5 under it, told to drop for
thirty frames, is at y 0.5197333586780284 thirty frames later and lands at y 4.250350807568155 against the
predicted 4.25, while the same crate never told to drop stays where it was.

The third case is the one hand-rolled versions get wrong. A drop-through key means "for these frames I
have no floor but the real one", and the module expresses it as a different move rather than a flag on
the world: `move_circle_through` and `cast_circle_through` are `move_circle_solid` and
`cast_circle_solid` with the one-way platforms left out. Nothing to reset, nothing to forget, and the
grounded probe has to use the matching variant or the character stands on the platform it is falling
through. The demo does exactly this: S switches both calls for as long as it is held
(`examples/game/physics_platform.ruu`, `--oneway` prints standing y 282.9999, then y 417.9999 on the
floor after 60 frames of drop, and the unchanged 240-frame scripted run).

One-way applies to the query path a character uses - `cast_circle`, `cast_circle_solid`,
`move_circle`, `move_circle_solid` and `raycast` - and to the rigid-body solver, which drops the pair
on the manifold normal as described above. A cast starting inside a shape still returns no hit, so a
character standing in a platform it has just landed on is not stuck; the solver has no such question
to answer because it starts from the shapes' overlap, not from a swept motion.

The fixture measures it: a 4x1 one-way platform at y 0, a 0.5 crate dropped from y -3, and a 0.5 crate
thrown up from y 3 at 12 m/s, 70 steps at 1/60. The dropped crate rests at y -0.7470024350994157
against the predicted -0.75. The thrown crate reaches y -2.6885895164451696 at its highest, having
gone through the platform's underside at y 0.5, and the pair list ends holding one pair: the crate
resting on top. Take the filter out and the thrown crate stops dead at y 0.7016723684210532 and falls
back to y 5.03494502756878, which is what a game would report as "one-way platforms do not work".

## Impact: what ran into the character, and how hard

A character is not a solver body, so nothing in the contact path ever mentions it: a crate that slides
into a character passes straight through it, and before this the only way a game learned about the hit
was to hand-roll its own overlap query against `overlaps_circle` and its own dot product. That is the
one number a 2D game most needs from a physics module, so `step_character` reports it on every step,
on three fields:

- `hit_body` - the id of the body that closed on the disc on that step, or -1.
- `hit_speed` - the **relative normal speed at contact**, in units per second, positive into the
  character: `dot(v_body - v_char, n)` with `n` the unit vector from the body's nearest surface point
  to the disc centre.
- `hit_impulse` - `hit_speed` times the body's mass, so a game that damages by speed reads
  `hit_speed` and one that damages by momentum reads `hit_impulse`.

The query is one `overlaps_circle_mask` with a 0.05 unit skin, run at the end of the step, and the
fastest closing body wins: two crates that arrive on the same frame are one impact to react to, and
the one that hurts more is the one a game wants. Sensors are skipped (a zone is not a thing that
hits), the body the character stands on is skipped (`ground_id` already reports the ground, and a
landing is a ground contact rather than an impact), and only closing bodies are reported, so a crate
that rests beside the character is silent. The fields are cleared at the start of every step, the same
way `push_body` is, so a game reads them on the frame the hit happened.

The number a game uses is the speed the body actually had, not a closed form, and the fixture checks
both. Case (ia): a crate of mass 1 dropped onto a still character is reported at frame 35 with
`hit_speed` 5.886, equal to the crate's own `velocity_y` 5.886 to the bit, having fallen 1.81485
units, against `sqrt(2*g*d)` = 5.9672 (1.3% high, the discrete integrator's lag over the fall).
Case (ib), the runway case: a crate at 4 units/s on friction 0.4 meets a character after 1.67406
units of travel with `hit_speed` 1.6456, against `sqrt(v0^2 - 2*mu*g*d)` = 1.6917 (2.7% high, the
same lag). Case (ic) is the same crate with the character far enough out that friction stops it
first: 180 frames, 0 with a hit, travel 2.0054733729583356 units, final vx 0.0. Case (ie): a crate at
6.0 and one at 2.0 arriving on one frame report the fast one, `hit_speed` 5.9346 = its own vx after
that step's friction. Case (if): the same crate as a sensor reports nothing.

The relative speed includes the character's own motion, which is the honest definition and the one
case (id) pins: a character that walks at 3.0 into a 12 unit wall is reported against that wall with
`hit_speed` 3.0 exactly. A game that wants only what moved into it reads the body's own velocity at
`hit_body` (or compares `hit_speed` against its own walk speed); a game that wants "the player ran
into a spike wall at speed" reads `hit_speed` as it stands. Twelve units tall in that case and not
three, because anything under `step_up` 10 is a step: a case built on a short box measures the step
assist, not the wall.

## Sleep: what a sleeping body is skipped by, and what that cost

A sleeping body is skipped by the force integration and by the position integration: it does not move, and
nothing about it changes until something wakes it. That is the point of sleeping. It was also wrong for one
step, and the step was the one that mattered.

The bisect, step 23 of the (ah) scene, crate body 1, phase by phase, before the fix:

| phase | sleeping arm | control arm |
| --- | --- | --- |
| 00-start | sleep true, vy 0.0 | sleep false, vy -2.78e-17 |
| 01-forces | sleep true, **vy 0.0** | sleep false, vy 0.1635 |
| 02-collect | sleep false, vy 0.0 | sleep false, vy 0.1635 |
| 05-warm | sleep false, vy -0.1635 | sleep false, vy -2.78e-17 |
| 06-velsolve | vy -5.5659, vx 17.2284 | vy -5.4675, vx 17.2449 |

The first phase whose numbers differ is 01-forces, with the sleep flag still true. collect_pairs wakes the
body at 02, before the solve, but the forces were already integrated without it. So the woken body entered
the solve missing one step of gravity while still receiving the stored support impulse at warm start - and
that impulse exists in the control only to cancel the gravity. It entered the solve moving up 0.1635 units/s
instead of ~0, was driven into the floor by the ball, took a smaller normal impulse, and the friction limit
rides on that impulse: 0.0113 units of final position at 60 units/s and 0.0219 at 6000.

The fix is two edits. integrate_forces now integrates forces for sleeping bodies as well, and a pass just
before the sleep verdict zeroes vx, vy and w again on every body still sleeping at that point. The sleep
timer therefore still reads a zero velocity and needs no change of its own, the position integration still
skips sleeping bodies so nothing moves, and a body woken at any phase of the step has the same velocity it
would have had if it had never slept.

**The only window in which a sleeping body carries a nonzero velocity is between integrate_forces and that
zeroing pass.** Everything else sees what it always saw, and the readers are: integrate_forces (now
integrates it, which is the fix), integrate_positions (skips sleeping bodies, so nothing moves), the sleep
timer inside update_sleep (reads the zeroed value), the collect_pairs AABB motion term (reads it at the start
of the next step, after the pass, so the expansion does not grow), island_residual and the adaptive top-up
loop (both skip sleeping bodies), and save (reads 0.0, so a long-asleep body's saved velocity is identical to
a freshly slept one's). Damping does not compound across a sleep for the same reason: the velocity is
recomputed from zero each step rather than decayed.

Measured, (ah) crate final x against a never-sleeping control of the same scene: 60 units/s, one substep,
-3.552713678800501e-15 (was -0.011341984490542245); 600 units/s, four substeps, 0.0 (was 0.0, unchanged);
6000 units/s, one substep, 0.0 (was -0.02190552150318581); the frictionless arm 0.0 on both sides. The
residual at 60 units/s is one ulp and it is floating-point associativity between two orders of the same
arithmetic, not a modelling error, and it is recorded as such so nobody later "fixes" it by loosening
something else. `tests/game/physics_wake.ruu` (wa) pins the transient: a crate woken by a touch sinks at most
0.0 units, peaks at 3.6e-17 units/s, and rests at the same y as a crate that never slept.

Two fixes were measured and rejected, and both are the obvious thing to try next. Waking the island earlier
is not it: collect_pairs already wakes the body before the solve in the same step, so the missing forces are
not a wake-timing problem. Crediting the missed forces at the wake site is not it either: the broadphase AABB
is expanded by a body's own motion, so at 600 units/s the pair is seen several steps early and a crate that
nothing is touching is credited a full step of gravity, which turns the one regime that was already correct
into a 0.023 gap.

## Removing a joint wakes the bodies it held

A joint carries load, and a joint that has carried load for long enough is holding settled bodies, and
settled bodies sleep. Removing it therefore has to wake both ends: a body left asleep keeps the position
the joint gave it, in mid-air, with nothing holding it up. `remove_joint` now wakes both ends, which is
what a joint that breaks already did.

Measured on the interpreter at 1/60 s steps, with a static anchor box at (0, 4) and a 1x1 box at (0, 6)
joined by a distance joint of length 2: after 600 steps the box is asleep at y 6.0. Removing the joint
wakes it, and 300 steps later it reads y 131.41666666666666. The control is the same world with the body
woken by hand instead of by the removal, and it reads the same y to the bit; the distance covered is
125.41666666666666, which is the semi-implicit Euler free-fall sum of k * g * dt * dt for k = 1..300 at
g = 10, not the continuous 125. `tests/game/physics_joint_remove.ruu` (jr-a) to (jr-d).

### A joint wakes the body it moves

The other half of the same lifecycle, measured and fixed separately. A body asleep on the floor at y 9.0,
given a distance joint to a static anchor with rest length 1.0 so the rest position is y 3.0, used to
travel the whole six units at 1.6 units per step while reporting asleep true and vy 0.0 at the end of
every step. The joint was solved the whole time; the flag was what lied. The movement was positional:
`integrate_positions` skips sleeping bodies, and the joint position solve did not, so a body the solver
called asleep was corrected every step by the position pass.

A joint that would move a body now wakes it in both places it can happen: on attach, inside `add_joint`,
which every `add_*_joint` kind goes through, and in the solve, inside `joint_apply_pos`, which is where
every kind applies its correction. The solve wake is gated on the displacement exceeding `SLOP`, the
contact solver's own distance: a correction below it is below what the solver already ignores, so
deferring it a step is this file's existing standard rather than a new one. Measured on a sleeping body,
the per-step correction is exactly 0 for one joint hanging at its correct length and at most
1.88475e-07 for a five-link chain at rest, which is 26,530 times below `SLOP`, so the gate errs loose on
purpose: waking too readily would cost sleeping for every joint-held island on every frame.
`tests/game/physics_joint_attach.ruu` (ja-a) to (ja-d), with (jr-a) in `physics_joint_remove.ruu` as the
guard that a joint holding a body at rest still lets it sleep.

What this does not do: the wake is a wake, not a force. A joint that starts pulling a sleeping body now
pulls it as an awake body, so the body is moved by the velocity solve and integration rather than by a
position correction, and the first step of a pull is 0.8 units rather than 1.6.

## What this does not do

Named here so nobody has to find them by surprise:

- **A character rides a turning surface exactly and is never thrown outward.** The surface carry is exact by
  design: the character goes where the surface goes, with no centrifugal drift, because a character is a disc
  moved by queries and has no friction coefficient to be overcome. A platformer that flung the player off a
  turntable would be a bug report, not a feature. If you want centrifugal behaviour, put the thing in a
  dynamic body with friction and drive it yourself; bodies get that from the contact solve already.
- **A belt's direction is one per body, not one per contact point.** A straight ramp is fine because the whole
  face has one tangent, but a curved ramp needs the direction to turn with the surface, and one direction on
  the body cannot express that.
- **A body's step limit is geometry, not a setting.** A 1 unit box driven at 3 units/s climbs a kerb 0.484375
  tall and is stopped by a 1.8 one; at 1 unit/s it climbs nothing. There is no `step_up` for a body and no plan
  to add one - the number moves with the box's size, its speed and its friction, so a knob would only hide it.
- **A kinematic body is stopped by nothing.** It pushes through walls, which is what a platform should do and
  what a moving wall should not.
- **A character has no velocity state.** It is moved by the surface it stands on and by the velocity the game
  passes in, so nothing integrates an impulse into it.
- **Two overlapping trigger zones are two entries, not a choice.** `character_sensors` returns both, ascending
  by id, so a checkpoint inside a damage zone is two ids and the game decides what that means. A single field
  on the character would have had to pick one.
- **A character that starts inside a zone gets no entered transition.** The query has no history: it reports the
  overlap this frame, so a game that spawns a character inside a zone must seed its own previous frame from the
  first answer, or it will see "inside" without "entered".
- **A character has no began/ended callbacks.** There is no function to register and nothing is queued: a game
  diffs `grounded`, `ground_id` and `wall_id` between two steps, which is three comparisons and cannot fall out
  of step with the solve the way a queued event can. Sensors, one-way platforms and per-contact-point detail are
  not reported for a character at all - a character has no contact points, only the casts it runs.
- **A body above the character is never pushed.** A head contact is not a foot contact, and the character has
  no upward velocity for the module to turn into a push: a crate overhead moves 0.0 while the character walks
  under it, with `push_ground` on or off (case (pg)'s neighbour, measured in the same fixture). A jump into a
  crate is the game's jump code, not the controller's.
- **An impact does not stop the body.** A character is a disc moved by queries with no mass in the solver, so
  a crate reported in `hit_body` keeps going straight through it: the module says what arrived and how fast, and
  the body's own motion is the game's to resolve (the same one-way lie as `push_force`, in the other direction).
  A game that needs the crate to bounce needs the crate to be stopped by something the solver can see.
- **The impact normal is the box's nearest surface point, not a true face normal for a rotated box.** For an
  axis-aligned box it is the face normal exactly, which is every case in the fixture; for a rotated box the
  nearest point is taken from the world AABB, so a corner contact can report a normal up to 45 degrees off the
  face and `hit_speed` is that dot product rather than the closing speed along the real face.
- **One impact per step, and no history.** `hit_body`/`hit_speed` describe the fastest closing body on that
  frame only: there is no damage model, no cooldown, no accumulated contact and no began/ended list, so a
  character resting against a moving belt or a conveyor reports it every frame it closes, and a game that wants
  one hit per collision diffs the fields itself.
- **A push is one-way.** `push_force` moves the body the character walks into and never moves the character
  back, because a disc moved by queries has no mass for the solver to react against. A game that wants the
  character recoiled off a heavy crate has to read the blocked move (`hits`) and stop or bounce it itself.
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

How to write an assertion in these files, because the numbers move whenever the solver does and a
fixture that follows them checks nothing:

- **Assert a property, not a measurement.** `|top_y - 4.0| < 0.02`, `asleep`, `|angle| < 0.1`, "the
  lowest vertex is on the floor" survive a solver change and still fail on a real regression. A literal
  pinned to one machine's last digit asserts one run on one day, and whoever changes the physics next
  will re-pin it, which is how a suite starts agreeing with the code instead of checking it.
- **A bound needs a derivation, and the spread goes in the comment.** A bar that sits inside the spread
  of the same scene across two trees cannot separate a regression from a re-sample. Measure the scene
  on several trees, print those numbers, and put the bar outside them. A bar wide enough to survive
  real variation cannot detect real variation, so the comment says which job the row is doing.
- **A pin is the exception and it carries its reason.** `physics_push`'s two 60-unit positions are
  pinned within 1e-6, and they went red at 0.55 and 0.43 per cent - four orders of magnitude past the
  arithmetic-path shift that tolerance exists to absorb - so the values were re-pinned to
  3.2805850121356643 and 3.1005908026317055 with the reason beside them. The tolerance was not
  widened, and the next red there asks the same question again.
- **Do not tighten a range into a literal when a number moves.** If a row asserts a property and the
  physics changes the number inside that property, the row is still doing its job; rewriting it around
  the new number would replace the property with a sample.

- `tests/game/physics_world.ruu` - integration, resting, restitution, friction, momentum,
  inertia, polygons, contacts, sleeping, determinism, refused input.
- `tests/game/physics_joints.ruu` - the four joint types, limits and motors.
- `tests/game/physics_door.ruu` - a motorised door: closed at its own lower limit, asleep at its limit
  while the same command is refreshed every frame, opened by widening the limit, blocked by a body and
  freed when the body goes. Also the case where a limit identified its bound by the sign of an error that
  is zero on both bounds.
- `tests/game/physics_save_tolerance.ruu` - what a save has to carry beyond state: the pose tolerance a
  caller chose, which is format version 4; a sleeping four box stack restored to the run that was never
  interrupted; and a version 3 file written before the field existed.
- `tests/game/physics_timestep.ruu` - a 5 s frame, a sustained 4 fps, frames that are never exactly
  one step, jittery frame lists, and determinism under a bad frame rate.
- `tests/game/physics_fuzz.ruu` - a 43-body pile stays finite, inside the walls and under the speed
  cap.
- `tests/game/physics_platform.ruu` - a character controller with no hand-rolled movement: a seam
  between two floor pieces, a frame longer than a wall is thick, a corner, a gentle ramp walked up
  and a steep one slid down, the four swept-contact shapes, sleep and wake in three regimes, and the
  collision filter in both directions plus its query and trigger forms.
- `tests/game/physics_impact.ruu` - a body that moves into a character: a crate dropped from a known
  height, a runway short enough that the crate arrives with a known speed checked against `v^2 - 2*a*d`, a
  crate that friction stops short, a character walking into a wall, two crates arriving on one frame, and a
  sensor that must stay silent.
- `tests/game/physics_filter_cost.ruu` - the filter's cost and what it saves, three arms of the same
  sixty-box heap: every pair admitted with one layer, every pair admitted with four, and only
  same-layer pairs with eight.
- `tests/game/physics_bench_cast.ruu` - the cost of the swept cast against a raycast, in microseconds
  per call on each backend.
- `tests/game/physics_cast_box.ruu` - the rectangular actor's queries: the Minkowski bound, a graze that
  must miss and one that must hit, the box-versus-disc pair through a 2.0 slot, a 100-unit sweep at a
  0.05 thick wall, flush contact both ways, one-way, sensors, layers, start-inside, `move_box` and
  `move_box_mask`, the step move climbing a 0.8 step and refusing a 1.2 ledge, its mask arm, and 400 casts
  against a 400 box grid.
- `tools/webharness/tests/physics_platform.mjs` - the demo in a real browser on wasm+html: the room
  is drawn, a held key moves the character, and a wall stops it.
- `tests/game_physics.test.js` - runs all of them on the interpreter and compares each backend's
  output byte for byte, builds the demo, and prints the bench numbers.
