# particles: a deterministic 2D particle system

`import particles;` (bundled, `compiler/stdruu/particles.ruu`, plain Ruu, uses `glmath` for sin and cos). Same bytes on the interpreter, js, llvm and wasm. Example: `examples/game/particles_demo.ruu`.

## API

`new(seed, capacity)`, `emit(&mut s, x, y, vx, vy, life, size0, size1) -> bool`, `burst(&mut s, n, x, y, speed_min, speed_max, angle, spread, life_min, life_max, size0, size1) -> int64` (how many were made), `update(&mut s, dt, gx, gy) -> bool`, `clear`, and readers `count`, `capacity`, `x`, `y`, `vx`, `vy`, `life_frac`, `size` (index 0 to count-1; out of range reads 0.0).

## Rules

- Seeds alias: the seed is reduced to `seed % 2^31` and the sign is dropped, so seeds `s`, `-s` and `s + 2^31` give exactly the same stream. Use seeds below 2^31 if you need them to differ.
- The generator is seeded per system (a 31-bit linear congruential generator, not high quality), so the same seed and calls give the same particles on every backend.
- Capacity is 1 to 100000 and fixed. At capacity `emit` returns false and `burst` stops early.
- Order is creation order. Dead particles are removed in `update` and later ones shift down, so an index only lasts until the next `update`.
- A particle dies in the update where its age reaches its life.
- Refused input (nothing changes): NaN or infinity anywhere, life <= 0, negative size, |angle| over 1e9, speed over 1e4, |position| over 1e7, dt outside (0, 1]. Velocity is capped at 1e4 per axis and position at 1e7 during `update`.
- No rendering here; draw the particles with whatever you use for drawing. No collision with the world.

## Tests

`node --test tests/game_particles.test.js`: hand-checked arithmetic (position, velocity, life fraction, size, death time, order, capacity), seed determinism, range checks over 500 particles, refusals, a 300-step run at the caps, and js, llvm and wasm byte-equal to the interpreter.
