# Ruu: instructions for an AI agent

You are looking at **Ruu**, a small statically typed language with ownership and borrow checking,
its own IR and optimizer, a package manager, and JavaScript, native LLVM and WebAssembly backends.
The compiler is written in JavaScript and needs only Node 20 or newer: no build step, nothing to
install, no network.

Read [`docs/AI-GUIDE.md`](docs/AI-GUIDE.md) before you write any Ruu. It is written for you: the
ten documents to read in order, a one-page syntax cheat sheet, the standard modules, a minimal app
for each UI stack, the exact commands, the common mistakes, and the honest limits of what an app
can do today.

## The five commands

    node bin/ruu.js check  path/to/app.ruu                 # type and ownership check
    node bin/ruu.js run    path/to/app.ruu                 # run it on the interpreter
    node bin/ruu.js test   path/to/app.ruu                 # run every fn test_*()
    node bin/ruu.js build  path/to/app.ruu --backend=js --out=build
    node bin/ruu.js build  android path/to/app.ruu --package=com.example.app --name="My App" --version-code=1 --out=out

`node bin/ruu.js backends` lists every backend and whether it can run on this machine.
`--backend=` takes `js` (the default), `llvm` (needs zig) and `wasm` (needs zig).

## Build an APK from a project

A project is a directory with a `ruu.json` next to its sources: name, package, versionCode, entry,
icon, permissions, minSdk and the module roots it imports from. One command builds a signed debug
APK:

    node bin/ruu.js build android <project>/<entry.ruu> --package=<ruu.json package> --name="<ruu.json name>" --version-code=<n> --out=out

The APK lands in `--out`. `examples/android-project/` is the smallest working project.
`docs/ANDROID_PLATFORM.md` covers the project fields, the wrapper that hosts the app, and how to
verify an APK before handing it to anyone.

## Rules that matter more than speed

- Never say something works when you have not seen it work. Say which of these you did:
  host-verified (you ran it here), emulator-verified (it ran in an emulator), device-verified (it
  ran on a phone). A build that produced an APK is not a run.
- The compiler's tests are the contract: `node --test tests/` (see `docs/CI.md`). If you change
  the compiler, run the tests that cover the change before you claim it.
- Read the diagnostic. Every error carries a code (`E0200`, `E0402`, ...) and a line:col, and the
  message names the rule rather than only the symptom.
- Prefer the standard library to hand-written externs: `docs/STDLIB.md` is the list, and
  `compiler/stdruu/` holds the higher-level modules (kit, gfx, gl, touch, channel, sound, ...).
- Keep a program's output deterministic if you want to compare it: an example that prints random
  bytes cannot be checked against a reference.
- A FEATURE IS NOT DONE UNTIL IT IS A PULL REQUEST. A patch attached to a message, a bundle, or a
  commit on a local branch nobody has pushed is a draft, however finished it looks - and a draft is
  invisible to the person who asked for the feature. Four finished language features sat that way on
  25 Dec: one had a green gate and was never re-cut after `main` moved, two existed only as a file on
  a disk, and one was committed onto a branch whose PR carried a different feature. The only state
  that counts as built is a pull request a gate has seen. Until then, say "draft" and mean it.
