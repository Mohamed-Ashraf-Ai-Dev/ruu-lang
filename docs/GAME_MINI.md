# Mini game example

`examples/game/` has a small game that uses scene, collide, physics2d, particles, tween and gamepad together.

- `mini_core.ruu`: the game logic, no externs. A player box on a floor between two walls (physics2d), coins that fall (collide finds the catch, a scene node per coin and for the player), a particle burst per catch, a tween that pulses the score. `step(&mut g, dt, stick_x, jump)` advances one frame.
- `mini_game_headless.ruu`: a fixed 1/60 s fake clock and scripted input for 480 frames; prints a line every 30 frames and `final score 12 frames 480`. It has no externs, so interpreter, js, llvm and wasm print the same bytes.
- `mini_game.ruu`: the browser main (`ruu build --backend=js --target=html`). Canvas 320 x 200, `canvas::request_frame` each frame (it is single shot, so the frame callback requests the next one), stick 0 of the first gamepad (dead zone 0.15) to move, button 0 to jump, frame time clamped to 0.05 s. It uses `extern "js"` through canvas and gamepad, so llvm refuses to build it and a wasm build needs the html host.

Why a list holds the frame callback: a closure cannot name itself, and the game state cannot be a module variable, because lending a module variable to `mini_core::step` is rejected (E0703: a global borrow needs a leaf function). So the game state is a local `var` the closure captures, and the closure finds itself again through a one-element module `Vec` of callbacks.

Tests (`node --test tests/game_mini.test.js`): hand-checked facts of the headless run (x after 30 frames, walls, coin limit, score never decreases) and the pinned final line; js, llvm and wasm byte-equal to the interpreter for the headless run; `mini_game.ruu` built for js and run in node (`tests/game/mini_harness.mjs`) with the real ui, canvas and js hosts, a recording fake canvas, a fake clock and a scripted pad: the drawn player position and the score at each logged frame follow the headless run (within 0.01 px), 480 frames are drawn, and a 5 s clock jump is clamped. Input numbers differ by design: the pad feeds 0.83, which is 0.8 after the dead zone.

Not tested: a real browser, real canvas pixels, real gamepads, real `requestAnimationFrame` timing. The fake canvas and clock are this repo's own model. The full 16-line log is pinned from the interpreter, not worked out by hand beyond the facts above. llvm and wasm cannot run `mini_game.ruu` itself.

## Browser build on wasm (pure Ruu)

`ruu build --backend=wasm --target=html --out=DIR examples/game/mini_game.ruu` writes one `program.html` with the wasm embedded; the page wires the same canvas, ui and js host functions as the js page. Controls: stick 0 or button 0 of a gamepad, arrow keys or A/D to move, space, W or the up arrow to jump, and three on-screen buttons (touch or mouse).

Checked in a real browser (Chrome 157 headless, over the DevTools protocol, `tests/game/browser/chrome_run.mjs` with `mini_play.js`): the page starts by itself, draws, and the player moves from keyboard events, from a stubbed `navigator.getGamepads` (stick left, then button 0 jumps) and from pointer events on the on-screen buttons, read back from the canvas pixels. Not checked: a physical gamepad, a real touch screen, other browsers, or frame pacing on a slow device. This script is a manual check, it is not run by `node --test`.
