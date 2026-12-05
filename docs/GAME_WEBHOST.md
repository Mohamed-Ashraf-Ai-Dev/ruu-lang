# webaudio and gamepad (browser only)

`import webaudio;` and `import gamepad;` (bundled, `compiler/stdruu/webaudio.ruu`, `gamepad.ruu`). Both are written in Ruu on top of the `js` library, with no new host functions and no compiler change. They need a page: build with `--backend=js --target=html`. Example: `examples/game/audio_demo.ruu`.

## webaudio

`available()`, `create() -> Result<Audio>` (call from a click or key handler), `resume`, `close`, `state`, `now`, `set_master_volume`, `tone(&a, freq, duration, wave, volume, delay) -> Result<bool>`.

- Arguments are checked before any JS call: freq in (0, 24000] Hz, duration in (0, 60] s, volume in [0, 1], delay in [0, 60] s, finite; wave is "sine", "square", "sawtooth" or "triangle". Otherwise `Err("webaudio::bad_arg", ...)` and nothing is played.
- 24000 Hz is above Nyquist for a 44.1 kHz context (22050 Hz). A browser clamps a higher frequency silently, and so does this library: it does not read `sampleRate`.
- `tone()` before `resume()` on a suspended context is accepted. The browser keeps `currentTime` frozen, so the note is scheduled at that frozen time plus the delay and sounds once `resume()` runs. The test stub models the frozen clock (`STUB_FROZEN=1`); a real browser was not tested.
- Handles: every public webaudio and gamepad function frees its temporary `js` handles when it returns (it runs inside a mark/reset scope), also when called outside a callback and also on an error return. A tone pins its two nodes and its `onended` handler until it ends, then releases all three. Tests check that `js::live_count()` is back at its start after 200 tones have ended and after 300 rounds of gamepad calls (including a throwing `getGamepads`).
- Each tone has a 5 ms attack (shorter for very short notes) and a linear fade to silence at the end; its nodes are disconnected when it ends.
- Without an AudioContext, `create` gives `Err("webaudio::unavailable", ...)`.

## gamepad

`available()`, `count()`, `read(index) -> Result<Pad>` (a plain copy of the state at that moment; call it each frame), `axis(&pad, i, deadzone)`, `button_pressed`, `button_value`, `axis_count`, `button_count`.

- Axes are clamped to [-1, 1], buttons to [0, 1]; NaN and infinity read 0.0. At most 16 axes and 64 buttons are read.
- `axis` with a deadzone gives 0.0 inside it and rescales the rest to still reach +-1. A deadzone outside [0, 0.95] counts as 0.0.
- `read` gives an Err for a slot with no connected pad, an index outside 0 to 63, or no `navigator.getGamepads`.
- Vibration and button mapping tables are not provided.

## What refuses, and how

- `ruu run`: stops at the first call with `js.ruu:L:C: runtime error [extern] extern JS functions require the JS backend`.
- `--backend=llvm`: the build fails with `error[E-BACKEND]: llvm cannot compile Fn at L:C: extern JS functions need a host`.
- `--backend=wasm`: builds (it has host imports for the html page); run in node without a page it stops with `host import 'js_...': missing host function`. This error names the import, not the Ruu source line.
- `--backend=js` run in node without a page: `js.ruu:L:C: runtime error [host] missing host function 'js_...' in globalThis.ruuHost`.

## Tests, and what they do not cover

`node --test tests/game_webhost.test.js` builds the test programs for js and runs them in node with the real `js` host and stub `AudioContext` and `navigator.getGamepads` objects (`tests/game/jshost_harness.mjs`), comparing the exact list of calls made to the stub. It also checks every refusal above.

The demo was also run for real once (December 2026, not part of the suite): built with `--backend=js --target=html`, opened in headless Chrome and driven over the DevTools protocol with a trusted synthetic click. The page started by itself, a fresh `AudioContext` reached state `running` at 44100 Hz, `resume()` and the three `tone()` calls ran without an error on the real context, and `gamepad::read(0)` answered its expected `no pad in slot 0` error. What is still not covered: audible sound, note timing, the real autoplay policy (that run used `--autoplay-policy=no-user-gesture-required`), and a real controller.
