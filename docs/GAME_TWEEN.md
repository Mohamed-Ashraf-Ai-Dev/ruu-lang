# tween: easing functions and value tweens

`import tween;` (bundled, `compiler/stdruu/tween.ruu`, plain Ruu). No closures or callbacks: a tween is a struct you `update` and read. Same bytes on the interpreter, js, llvm and wasm. Example: `examples/game/tween_demo.ruu`.

## API

`ease(kind, p)`, `new(from, to, duration, kind, delay) -> Tween`, `update(&mut t, dt) -> bool` (true while still running), `value`, `progress`, `done`, `restart`, `reverse`.

Easings: `LINEAR`, `QUAD_IN`, `QUAD_OUT`, `QUAD_INOUT`, `CUBIC_IN`, `CUBIC_OUT`, `CUBIC_INOUT`, `SMOOTHSTEP`, `BOUNCE_OUT`. An unknown number is linear. No sine, elastic or back easings: they need functions with rounding that differ between backends or overshoot; add them in your own code if you need them.

## Rules

- `ease` clamps p to [0, 1] (NaN is 0); 0 gives exactly 0 and 1 gives exactly 1; results stay in [0, 1].
- `value = from * (1 - e) + to * e`: exact `from` at the start, exact `to` at the end, and no overflow for finite inputs (from -1e308 to 1e308 works).
- `delay` seconds pass first (value stays `from`), then `duration` seconds. Duration <= 0 jumps to `to` when the delay is over.
- `update` ignores a negative, NaN or infinite dt; a huge finite dt just finishes the tween.
- Non-finite from, to, duration or delay become 0.0; a negative duration or delay becomes 0.0.

## Tests

`node --test tests/game_tween.test.js`: the easing table checked by hand at five points per easing, delay and timeline arithmetic, reverse and restart, bad input, extremes, a 1001-point sweep of every easing (in [0, 1], monotone except bounce), and js, llvm and wasm byte-equal to the interpreter.


## Limits and endpoints

- `delay` and `duration` above 1e300 are capped at 1e300, so `delay + duration` is always finite and one huge `update` finishes any tween (before, two values near 1.8e308 summed to +inf and `done` never turned true).
- `value` returns `from` itself when the eased progress is 0 and `to` itself when it is 1, so the endpoints are exact, including signed zero (`to = -0.0` ends at -0.0) and 1.797e308. It also returns `from` when `from == to`. In between it is `from * (1 - e) + to * e`, correct to rounding only.
- Tested by `tests/game/tween_edge.ruu` (interpreter string, plus js, llvm and wasm byte-equal).
