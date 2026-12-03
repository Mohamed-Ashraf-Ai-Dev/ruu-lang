# scene: a 2D scene graph

`import scene;` (bundled, `compiler/stdruu/scene.ruu`, plain Ruu). Nodes sit in one arena and are
named by int64 ids. No references, closures or function values, so it compiles on the
interpreter, js, llvm and wasm and prints the same bytes on all four (tests below).
Example: `examples/game/scene_demo.ruu`.

## API

Make and edit: `new()`, `add(&mut s, parent, x, y) -> id`, `remove(&mut s, id) -> bool` (the whole
subtree), `reparent(&mut s, id, parent) -> bool`, `bring_to_front`, `send_to_back`,
`set_position`, `set_rotation` (radians), `set_scale`, `set_size`, `set_visible`, `set_tag`.

Read: `count`, `is_alive`, `parent`, `tag`, `is_visible`, `local_position`, `children` (draw order),
`draw_order` (visible nodes, parent before children, hidden subtrees skipped), `hit_test(x, y)`
(topmost visible node whose rectangle (0,0)-(w,h) contains the world point, or -1),
`world_xform`, `world_position`, `world_angle`, `local_to_world`, `world_to_local` (`?Point`),
`validate` (is the arena consistent; for tests and long editing sessions).
Matrix helpers: `identity`, `compose`, `local_xform`, `apply`, `unapply`.

## Rules

- Id 0 is `ROOT`: always alive, identity transform, cannot be removed, moved, scaled or hit.
- Nothing traps on a bad id. `add` and `hit_test` return -1, mutators return false, getters return
  -1, 0, false or the identity. `reparent` refuses a cycle (a node under itself or its own
  subtree) and leaves the scene unchanged.
- Ids are never reused. The arena only grows, even under add/remove churn: `arena_size` is its length, `count` the live nodes (root included). A game that spawns and frees nodes all the time should keep a pool and reuse nodes with `reparent`, `set_visible` and `set_position`.
- Numbers must be finite. `add` returns -1 and the setters return false, changing nothing, for NaN or infinity. `set_rotation` also refuses |angle| above 1e9 radians. Finite but huge scales can overflow a world matrix to infinity; then `world_to_local` and `hit_test` give no result and `world_angle` gives 0.0. Nothing traps.
- `unapply` has no absolute threshold: it gives none for a zero or non-finite determinant, so a uniform scale of 1e-7 still inverts. A nearly singular matrix gives a large, imprecise answer.
- Local transform = scale, then rotation, then translation. World = parent world * local.
  Rotation is counter-clockwise on a y-up plane, so clockwise on a y-down screen.
- Readers of world data take `&mut Scene` and refresh the cached matrices first if anything
  changed, so a read is never stale. `update` is O(nodes); a read after an edit pays it once.
- `reparent` keeps the node's local transform, not its world position.
- sin and cos come from glmath (error below 1e-11). Rotation 0.0 is an exact identity; other
  angles, quarter turns included, carry that small error, so do not compare rotated points
  with `==`. `world_angle` is atan2(b, a) and is the true angle only when no non-uniform scale
  sits under a rotation (that produces shear).
- `hit_test` rectangles are half-open: the left and top edges hit, the right and bottom do not.
  A size of 0 in either direction is never hit.
- The borrow checker refuses two `&mut s` calls in one expression (`to_string(f(&mut s)) + g(&mut s)`
  is E0702). Put each call in a `let`.

## Tests

`node --test tests/game_scene.test.js` (set RUU_ZIG for llvm and wasm). `tests/game/scene_basic.ruu`
has hand-computed expected output; `tests/game/scene_fuzz.ruu` makes 600 random edits against an
independent model (point-by-point chain walk, not matrices), runs `validate` after every edit
and compares sibling order and liveness, with four seeds; each program is also compared across
js, llvm and wasm. Mutation check done by hand: 9 deliberate bugs (drop a translation, skip the
cycle check, forget a tail link, flip the rotation sign, skip the cache refresh, and so on) were
each caught by at least one of the two programs.

## Not covered

No dirty-flag incremental update, no z index beyond sibling order, no skew API, no node reuse or
compaction, no serialization. Rendering is not part of it: walk `draw_order` and draw with
`gl2d`, `canvas` or `gfx`.
