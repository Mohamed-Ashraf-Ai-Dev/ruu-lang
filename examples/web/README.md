# Reactive store in a web page

From the repository root:

```sh
node bin/ruu.js build examples/web/reactive_store.ruu --backend=js --target=html --out=build/reactive-js
RUU_ZIG=/path/to/zig node bin/ruu.js build examples/web/reactive_store.ruu --backend=wasm --target=html --out=build/reactive-wasm
```

Open the generated `program.html`. If the runner shows a Run button, press it.
The page's UI starts at `Counter: 0`. Increment changes it to `Counter: 1`. Typing a label, such as `Total`,
changes it to `Total: 1`. Restart (where the runner supplies it) starts a fresh
program/context.

The store owns module-level `count`, `label`, `current_effect` and a
`Vec<fn()>` subscriber list. A closure registers a callback. UI callbacks mutate
the store, notify the list, and update the DOM. The subscriber calls a normal
function, which reads and writes globals by name. No reference to a global escapes.
`current_effect` shows where a reactive implementation could track the active
subscriber; this small example has one render subscriber, not automatic dependency
tracking or a full reactive library.

Notification snapshots the list length, so callbacks registered during a pass are
left for the next pass. There is no unsubscribe or reentrant-notify guard in this
example. It is a teaching example, not a production event store.

`fn()` handles the button and `fn(string)` handles input. Both are scalar extern
callbacks. The boundary also accepts combinations such as
`fn(float64,float64)` and `fn(bool,string,int32)` up to three parameters. A custom
host must supply those functions under the extern names. The built-in UI host only
supplies its documented event signatures; declaring a wider callback does not
change an existing event's argument list. See `docs/EXTERN_CALLBACKS.md`.
