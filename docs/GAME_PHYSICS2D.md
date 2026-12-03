# physics2d: a small 2D rigid-body world

`import physics2d;` (bundled, `compiler/stdruu/physics2d.ruu`, plain Ruu, uses `collide`). Same bytes on the interpreter, js, llvm and wasm. Example: `examples/game/physics_demo.ruu`.

## API

`new(gx, gy)`, `add_circle(&mut w, x, y, r, mass) -> id`, `add_box(&mut w, cx, cy, width, height, mass) -> id` (centre and FULL size), `remove`, `set_velocity`, `set_position`, `set_restitution` (0 to 1), `apply_impulse`, `step(&mut w, dt) -> bool`, reads `x`, `y`, `vx`, `vy`, `count`, `contacts`, `is_alive`.

## Rules

- mass <= 0 is static: never moves, ignores `set_velocity` and `apply_impulse` (they return false).
- `step`: semi-implicit Euler, then up to 4 rounds of contact resolution. Overlaps are pushed apart along the collide normal split by inverse mass; the approach speed gets an impulse with restitution min(a, b), so a bounce needs both bodies to have restitution above 0. Broad phase is `collide::pairs`.
- Not modelled: rotation, friction, sleeping, joints, continuous collision. A body that moves more than its own size in one step can pass through a thin one; pick a small dt. Stacks are not guaranteed to be perfectly still.
- Refused input: NaN, infinity, non-positive size, |position| above 1e7, dt outside (0, 1]. `add_*` return -1, setters and `step` return false, nothing changes. Speeds are capped at 10000 per axis and positions at 1e7, so no step overflows or traps. A body at the position cap stops there.
- Ids are never reused: a new body always gets the next number (the count of bodies ever added), so after `remove(a)` the next body does NOT take `a`'s id. A removed body stays in the arena, dead, and its id answers false or 0.
- Mass above 0 must be in [1e-300, 1e300]. Anything else (below, above, NaN, infinity) makes `add_*` return -1. A smaller mass has an inverse mass of +inf (below about 5.6e-309), and the first contact then gave inf / inf = NaN. Within the range every inverse mass is in [1e-300, 1e300], so sums of inverse masses and `j * inv` stay finite.
- Restitution of a contact is `min(a, b)` and every body, static walls included, starts at 0. To keep e = 1 in a closed box, call `set_restitution(wall, 1.0)` on each wall as well as on the ball: with a wall at 0 the ball stops dead at the wall.
- Contacts are resolved in ascending id order, so runs are deterministic.

## Tests

`node --test tests/game_physics2d.test.js`: hand-checked scenarios (free fall, rest, elastic bounce, equal-mass swap, inelastic shared velocity, refusals, caps), extreme masses (1e-300, 1e300, refusals outside), ids after remove, wall restitution, a 43-body fuzz (300 steps: all finite, nothing escapes the walls), and js, llvm and wasm byte-equal to the interpreter.
