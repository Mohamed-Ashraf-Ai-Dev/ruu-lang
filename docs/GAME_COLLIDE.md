# collide: 2D collision tests

`import collide;` (bundled, `compiler/stdruu/collide.ruu`, plain Ruu). Plain structs and
functions, so it gives the same bytes on the interpreter, js, llvm and wasm. Example:
`examples/game/collide_demo.ruu`.

## API

Shapes: `Aabb { x, y, w, h }` (top-left corner and size), `Circle { x, y, r }`. Make with `aabb(..)`, `circle(..)`.

- Overlap (bool): `aabb_overlap`, `circle_overlap`, `aabb_circle_overlap`.
- Hit (`Hit { hit, nx, ny, depth }`): `aabb_hit`, `circle_hit`, `aabb_circle_hit`. The unit normal points from the first shape to the second; moving the second by normal * depth separates them. Ties between axes go to x. Concentric circles give normal (1, 0).
- Points: `aabb_contains_point`, `circle_contains_point`. Boxes: `aabb_union`, `aabb_intersection` (`?Aabb`), `aabb_center_x`, `aabb_center_y`.
- Segments and sweeps (`Sweep { hit, t, nx, ny }`): `segment_aabb`, `segment_circle`, `sweep_aabb(a, dx, dy, b)`, `sweep_circle_circle`, `sweep_circle_aabb`. `t` in [0, 1) is the fraction of the move at first contact; the normal is the still shape's surface normal. Starting inside gives t = 0 and normal (0, 0).
- Broad phase: `pairs(&boxes) -> Vec<int64>` as `[i0, j0, i1, j1, ..]`, i < j, ascending. Sweep and prune on x.

## Rules

- Shapes are open: touching edges and tangent circles do not overlap, and a sweep that only grazes or ends on a surface does not hit. Sliding along a wall is not a hit.
- Invalid shapes (w or h < 0, r <= 0) never hit and are skipped by `pairs`. A box with w == 0 or h == 0 is empty (open shapes have no interior): it overlaps nothing, contains nothing, is never hit by a segment or sweep, hits nothing as a mover, and is skipped by `pairs`. Only `aabb_union` still accepts it.
- NaN or infinite input gives no hit and never traps. Circle radii whose sum squared overflows (about 1e154 and up) also give no hit, so a Hit never has an infinite depth.
- Huge finite input (above about 1e150) does not trap, but squares can overflow to infinity, and then the answer is "no hit" even when the shapes overlap (`tests/game/collide_huge.ruu` shows which cases still answer correctly). Keep coordinates in a sane range.
- Nothing here casts a float to an integer.

## Tests

`node --test tests/game_collide.test.js`: hand-checked cases, an oracle that compares every routine against brute force or fine sampling (400 box and circle trials, 100 sweep and segment trials each, 100 broad-phase rounds, fixed seed), and byte equality of js, llvm and wasm builds against the interpreter. The llvm and wasm runs need `RUU_ZIG`.
