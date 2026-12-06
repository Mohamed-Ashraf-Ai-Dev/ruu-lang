# Stability

This page says what this build is good for, what it is not, and what it does not have. It is
written to be useful before it is flattering: this is version 1.0.0 (the build id is printed by
`ruu --version`), and nothing here is a promise about a later version.

Before 1.0.0 a minor bump could break source compatibility on purpose
(docs/RELEASING.md). "Stable" below means: it is tested, several parts of the compiler and
the standard library depend on it, and a change to it would be a deliberate, documented
change, not an accident of the next trunk.

## Stable and tested

| Part | What is tested |
|---|---|
| Lexer, parser, AST | every construct in docs/GRAMMAR.md, plus the diagnostics for malformed input |
| Type checker | inference, no implicit conversions, decimal and money rules, secret rules, exhaustive `match`, contracts (`require`/`ensure`/`old`), invariants |
| Ownership and borrow checker | moves, double moves, borrow conflicts, returned references, `E07xx` diagnostics |
| IR and optimizer | constant folding, constant propagation, dead-code elimination and branch folding; `ruu run` executes the optimized IR, so the optimizer is on the path of every program |
| `interpreted` backend | the semantic reference: every construct the checker accepts |
| `js` backend | standalone `program.mjs` plus `ruu-runtime.mjs`, node 20+, no Ruu installed; the widest compiled target |
| `llvm` backend | native executables through the `clang` in a zig distribution, with checked arithmetic, structs, enums, `match`, tuples, arrays, decimals, money, floats and the listed std natives |
| `wasm` backend | the same lowering as wasm32-wasi, plus a harness that runs it on `node:wasi`; stdout, stderr and the exit code pass through |
| Standard library | `core`, `collections`, `math`, `string`, `io`, `fs`, `time`, `json`, `binary`, `testing`, `crypto`; the llvm and wasm natives are checked byte for byte against the interpreter |
| Cross-backend agreement | the conformance suite runs every program through every backend and stops at the first mismatch in stdout, stderr, exit code or trap location |
| CLI | `check`, `run`, `test`, `build`, `add`, `backends`, `fmt`, `audit`, `clean`, `lsp`, `--version` |
| Packages | `ruu.json`, `ruu add` for path, git and registry sources, `deps/`, `ruu.lock` with integrity hashes; exact versions only |
| Capabilities | a static per-package allow-list on `check`, `run`, `test` and `build` for all backends; `ruu.caps.json` and the `--allow` ceiling; `extern` counted as `ffi` |
| Sites and the `web`/`ui` libraries | prerendered routes, `ruu site build`/`serve`, keyed lists, forms, routers, canvases in pages; the end-to-end tests drive headless Chrome |
| Cryptography in JavaScript | SHA-2, SHA-3, BLAKE2b, HMAC, HKDF, Argon2id, ChaCha20-Poly1305, AES-256-GCM, Ed25519, `seal`; known-answer vectors and differential tests against node |
| Language server | diagnostics, hover, go to definition, references, completion |

The exact numbers from this tree's own run are in the Tests section below. Nothing in this
table is claimed on the strength of the source alone.

## Experimental

These work and are tested, but they are newer, narrower, or deliberately partial. Treat them
as usable with a fallback, not as load-bearing.

- **Concurrency.** The interpreter and the `js` backend use real Node worker threads, with
  owned inputs and results, typed bounded channels and a `Mutex`/atomics stage, as described
  in docs/CONCURRENCY.md. Only the gates that page lists are implemented: general `Send`
  payloads, `async`/`await`, an executor and cancellation are not. Browser JavaScript and
  wasm refuse a concurrency operation. Native LLVM runs `concurrent::spawn_int64`/`join_int64` and the int64 channels, atomics and mutexes on POSIX threads on Linux and macOS, on Windows threads, and on Android's bionic pthreads (docs/CONCURRENCY.md); the Windows and Android builds are compile- and link-verified here but were never run, so treat them as build-verified only. The old
  `atomic { ... }` block is a rollback transaction in one execution context, not a lock.
- **`--backend=wasm --target=html`.** One self-contained page that embeds the module and a
  WASI shim; no server, no filesystem, no network. The host build of wasm is the tested one;
  the page is a convenience wrapper with its own limits.
- **Cross-target native builds.** `--target=aarch64-linux-android`, `x86_64-windows`,
  `aarch64-linux`, `armv7-linux`, `x86_64-macos` and `aarch64-macos` produce artifacts, and
  the Windows and Android targets build the full runtime, fs::, net::, concurrent:: and
  crypto entropy included, except that a program needing a vendored archive (TLS in `net::`,
  `sql::`, `text::`) is refused for a cross target until that target's archive is built from the
  vendored sources (docs/ANDROID_PLATFORM.md, docs/CI.md). The Windows and macOS artifacts have
  never been run (macOS runtime verification needs a Mac). Android artifacts run in an API 30
  x86_64 emulator in CI, which installs the arm64-v8a APK through ARM translation; the arm64-v8a
  slice itself is built and linked by CI but not executed there (docs/CI.md), and, per the project
  owner, Android behaviour was checked on a realme RMX5070 on API 36 for networking,
  text input, the menu and
  SQLite; other Android behaviour, and emutls and insets on his toolchain, are host-verified only.
  Host `x86_64-linux` is the only native target exercised in this tree's own tests.
- **`ruu site serve`.** A development server: it rebuilds on change and reloads the page. It
  is not a production server, and it has no authentication, TLS or range requests.
- **Scalar extern callbacks and module-level variables.** The ABI is fixed and documented
  (docs/EXTERN_CALLBACKS.md, docs/MODULE_VARS.md), including the leaf-helper rule for
  globals. The built-in hosts supply only their documented signatures; a custom host must
  supply the rest.
- **`ruu fmt`** fixes indentation, trailing whitespace, blank-line runs and the final newline
  and nothing else. **`ruu audit`** reports findings from heuristics, not proofs: a clean
  audit is not a security review.
- **Cryptography in the browser page.** A subset works in pure JavaScript; `sha512`,
  `sha3_256`, the AEADs and Ed25519 stop with `crypto::unsupported` there.
- **The language server** re-checks the whole program on every change. That is fine at the
  size of current Ruu programs and is not incremental.

## Missing

- **No debugger.** There are no breakpoints, stepping, watch values or variable inspection.
  `--emit-ir` and `--emit-ir=raw` show the IR, and a trap names its file, line and column;
  that is the whole debugging story.
- **No editor extensions and no IDE support beyond the language server.** There is no
  published extension for any editor. `ruu lsp` is a real LSP server, so an editor can be
  pointed at it, but it does not do rename, formatting, code actions or workspace symbols,
  and there is no project model beyond the files the editor opens.
- **No package registry.** `ruu add` needs a path, a git URL or a registry URL you supply;
  there is no central index and no ecosystem to search. Versions are exact, with no ranges
  and no `latest`.
- **No macOS or Windows testing in this build.** CI runs on `ubuntu-latest` and the release
  checks were run on Linux x86_64. The `llvm` and `wasm` backends drive zig, which does build
  and link on macOS, and `net::` has a macOS POSIX path, but neither was run here. Treat
  macOS as untested rather than supported.
- **No real-phone, GPU or WebKit testing.** The browser tests drive headless Chrome
  (`google-chrome`/`chromium` on Linux) at a phone-sized viewport. The ui lab page was also run
  once in headless Firefox by the web test agent: 27 of 30 checks passed, and the 3 failures are
  WebGL, which that Firefox does not have. That Firefox run is not part of `npm test`. Safari and
  other WebKit browsers, any physical phone or tablet, and real GPU rendering were never
  exercised. Web behaviour outside Chrome is otherwise unknown.
- **No external security review.** Nothing in this tree has been audited by anyone outside
  the project. The capability system is a static allow-list, not a sandbox: nothing is
  re-checked at run time, `extern` and `unsafe` reach code the compiler cannot see, and a
  package granted a capability can lend it through its own public functions. The
  cryptography is not constant-time and makes no side-channel claim (docs/CRYPTO.md).
- **Network is plain HTTP only.** `net::http_get` and `net::http_post` exist (capability `net.connect`, hosts
  named with `--net-allow`); `http::`, `tcp::`, `udp::` and `dns::` are reserved. The `llvm` backend lowers `net::http_get`/`http_post` with hosts baked in from
  `--net-allow`, and the browser page has no sockets.
- **`os::args` and `os::env` are default-deny on every backend.** They need `--cap=args` or
  `--cap=env`, baked in at build time on `llvm` and `wasm` (docs/REFERENCE.md). Without the
  grant they trap with `os::denied`. This is an allow-list for the program's own calls, not a
  sandbox.
- **Native and wasm free every allocation shape the leak check measures: ten shapes, zero on
  both backends.** The `llvm` and `wasm` backends
  share one lowering. They free plain string temporaries, and, for `Vec` of `int`, `uint`,
  `float` or `bool`: locals in function bodies and loop bodies, including on `return`,
  `break` and `continue` exits; the copies made when an aliased read is bound by `let`; and
  the old buffer when a `Vec` grows; a local that is only iterated with `for x in v` (a body
  that pushes to `v` walks a snapshot, which is freed when the loop ends); a scalar `Vec` passed
  by value to a plain top-level function that only uses it in simple ways, which the callee frees
  (the caller passes the block itself only for a fresh `Vec::new()` or `Vec::from()` or a local
  built by one, and otherwise passes a private copy); and a string built by a concat or
  `to_string` that is compared right away; a `Vec<string>` local, a struct holding a string and a
  closure capturing a `Vec`; a fresh string passed to a plain function, which the callee frees; a
  `Vec<Vec<scalar>>` local built with `Vec::new()` whose every pushed element is a fresh `Vec` of
  the same block that nothing else names, which frees each inner block and its buffer before the
  outer's; and a `Vec` handed to a closure whose body only reads it through the same whitelist -
  the closure takes ownership of that parameter and frees it on every exit, and a call site passes
  a block it owns or a private copy, so the block is freed once and never under a caller that
  still holds it. A struct that holds a `Vec` is freed with its `Vec` (header and buffer) when the
  caller owns the struct outright: a struct literal, or a call result whose callee returns only
  literals whose `Vec` fields are `Vec::new()` or a local bound once to `Vec::new()` and used by no
  other field; and the caller only reads its fields, passes it by value to a callee that drops it,
  or lends it (`&`, `&mut`) to callees that provably keep nothing, recursion included (checked 10
  calls deep). `gfx::new_canvas` is such a struct. Measured on the kitweb redraw page this took the
  per-redraw leak from 5,167,847 B to 55,815 B; see tools/leak/programs. (That pair is history: it
  is the 2026-12-05 measurement, taken before the work described in the rest of this paragraph.)
  A `Vec` of structs is now freed in full, elements included, when every field of the struct is
  something this compiler can release and the Vec is read only as `v[i].field`, `len` and
  `is_empty` and lent only to callees that read it the same way. Every push of a struct stores a
  deep clone, so each element block owns what it points at and nothing outside can name it; the
  free runs each element through that struct's own generated deep free. `kitfont::chain_of` is such
  a Vec in the shapes its own test covers, but this rule does not free the page that ships: the
  emitted IR for the real kitredraw builds at 15, 45, 100 and 150 frames contains 0 call sites of
  the deep free and 0 generated dfree functions (2026-12-06), so nothing on that path calls it.
  What is still
  assumed to leak: a struct holding a `Vec` that came in as a parameter (the callee owns it and the
  caller does not free it), a `string` or `bytes` field inside a struct (the backend never
  deep-copies a byte block, so every copy of the struct shares it and no copy may free it), a `Vec`
  of structs with such a field or with a field this rule cannot release, a `Vec` passed to a
  callback or a method the freeing rule does not cover, and the web page's own allocations on wasm.
  Re-measured on this tree (2026-12-06, head 2e0ab22, release, no `--link`): the kitweb redraw page
  holds 5,751 blocks and 1,529,449 B at 15 frames and 12,141 blocks and 1,866,529 B at 45 frames.
  That is 213 blocks and 11,236 B per redraw, identical to head 8d1bce0, so the leak on this page is
  not closed. An earlier revision of this file said the page held 10 live blocks at both frame
  counts and was therefore zero per redraw: that was an instrument error, read from the tracker's
  per-size-class tail line instead of its LIVE total line, and it is withdrawn. History for the same
  page, same method: 953 blocks / 5,167,847 B per redraw before this work (head 5d5f552), and
  213 blocks / 11,236 B at head 8d1bce0 and again on 2e0ab22. The page's pixel hash at head 31f5662
  was 724949730, unchanged under MALLOC_PERTURB_=165.
  Re-measured on this tree (2026-12-05) with `node tools/leak-check.mjs --n=1000000
  --backend=llvm`: every shape the tool covers now costs about nothing per iteration on native -
  a `Vec<int>` local 0.11 B, a grown `Vec<int>` 0.07 B, a concat string 0.06 B, a `Vec<string>`
  push 0.13 B, a struct holding a string 0.02 B, a closure capturing a `Vec` -0.02 B, a `move`
  closure capturing a `Vec` -0.05 B (the last two are noise around zero; a 4 KiB page over
  1,000,000 iterations is 0.004 B). On wasm the same seven shapes are byte-identical in the
  instance's own memory - 33,619,968 B at 1,000,000, 4,000,000 and 16,000,000 iterations for
  every one of them, measured by instantiating `program.wasm` directly and reading
  `instance.exports.memory.buffer.byteLength` (`tests/leak_zero.test.js`, which fails on a single
  byte of growth and is self-tested against `examples/leak/leakretain.ruu`, a program that
  deliberately retains memory). So the three shapes this file used to list as leaking - a
  `Vec<string>` with one fresh push (112 B per iteration on wasm), a struct with a string field
  (48 B, then 37.5 B after the native fix) and a closure capturing a `Vec` (158.6 B native, about
  210 B on wasm) - no longer reproduce: they are freed on both backends. The last two shapes were the
  leaks this file used to assume: on the same tree before the fix (2026-12-05) a `Vec<Vec<int32>>`
  holding one inner `Vec` cost 223 B per iteration on native (peak RSS 221,704 kB at 1,000,000 and
  440,384 kB at 2,000,000) and grew wasm memory to 503,382,016 B at 1,000,000 iterations and
  1,577,123,840 B at 4,000,000, and a `Vec` passed to a closure cost 112 B per iteration
  (112,208 kB and 221,680 kB) and grew wasm memory to 234,946,560 B and 1,040,252,928 B. After
  the fix both measure 0 B per iteration on native (11,464 kB against 11,436 kB, and 11,388 kB
  against 11,280 kB, at 1,000,000 and 2,000,000) and leave wasm memory flat at 33,619,968 B at
  1,000,000 and 4,000,000. A string passed to a plain function measures 0 B per iteration and
  flat wasm memory too, so the 16 B figure this file used to quote was before the string fixes.
  `tools/leak-check.mjs` now carries all ten shapes and fails on a freed one above 8 B per
  iteration; `tests/leak_zero.test.js` runs the same shapes on both backends and fails on a single
  byte of wasm growth. `tests/wasm_leak.test.js` still holds every wasm
  boundary crossing under 4 KB per 100,000 crossings. Measured by the core and verifier agents (not by the release run): 1,000,000 early-return
  calls, 108 MB before and 9 MB after (native); 1,000,000 calls with 100 pushes each, 978 MB before
  and 9 MB after (native); 100,000 calls on wasm, 166 MB before and 67 MB after (node alone is about
  50 MB). Measured per loop iteration on wasm before these fixes: a `Vec<string>` with one fresh
  push 112 bytes, a struct with a string field 48 bytes, a `move` closure capturing a `Vec` 144
  bytes, a string passed to a function 16 bytes. A long-running native or wasm program that
  builds such values in a loop grows without bound. The interpreter and `js` backends are garbage
  collected and are not affected.
- **Known gaps in the wasm ui runtime.** A caught trap now costs under 1 KB of wasm heap and
  roughly 0.5 MB of JS heap per 1,000 traps, and 20,000 caught traps keep a page alive (it died
  at about 4,986 before). Still open: wasm linear memory grows about 45 KB per caught trap (8,192
  pages to 15,360 over 20,000 traps) and a small JS residual remains. A chart leaves one idle
  `ResizeObserver` per visit to the page. GL context ids are never reused. Each round of three lab page
  navigations leaks about 26 KB of wasm heap (the owned-value leak above; the release run
  measured 26,221 B per round with `tests/site/trap_heap.e2e.mjs`, 28,493 B before the Vec fixes).
  The 2 GiB cap bounds that at tens of thousands of navigations.
- **Prerendered dynamic routes carry no data.** `site.json` `paths` writes one page per listed
  URL, but the page holds the route title and a loading placeholder, not API data, so crawlers
  do not see the real content. A listed path that matches no route warns and still writes a
  page. Untested: a wasm build with `paths`, a base path with `paths`, and `ruu site serve`
  with `paths`.
- **An invariant is checked only when the value is used.** `struct P { x: int32, invariant x > 0 }`
  with `fn main() { let p = P { x: -1 }; print(to_string(p.x)); }` stops with `runtime error
  [contract] invariant of 'P' violated` and exit 1. Change the body to `print("built")` and the same
  program prints `built` and exits 0: the binding is never used, the optimizer drops the dead `let`,
  and the construction's check goes with it. `ruu check` accepts both. The interpreter and the `js`
  backend agree because both run the same optimized IR, so this is one hole in what `invariant`
  promises rather than a difference between backends. A check that must hold for every construction
  has to be emitted where nothing can drop it, which is a change to the lowering, not a bug fix;
  left as a known divergence.
- **No memory cap on a growing `Vec`.** A program that appends without end uses memory until the
  operating system stops it; the interpreter can be killed that way. The per-call limits (16 MiB
  net replies, the `string` pad width cap, the call-depth traps) are the only resource bounds.
- **A `--net-allow` name is checked, the address it resolves to is not.** The allow-list matches the
  host name in the URL; if an allowed name resolves to a private or loopback address (for example
  through DNS rebinding), the call goes there. Allow only names you control or trust.
- **No incremental compilation.** Each `check`, `run` and `build` re-reads and re-checks the
  whole program. Build artifacts are not cached between runs.

## Tests

Three gates matter, and they are the three the release workflow runs:

    npm test                 # the suite: tests/*.test.js
    node conformance/run.js  # every conformance program through every backend
    npm pack                 # then install the tarball into a throwaway prefix and smoke test it

`npm test` needs node 20 or newer. The llvm and wasm parts also need zig on the `PATH` or in
`$RUU_ZIG`; without it those tests are skipped (or, where a test asserts a build, fail), which
is why a run without zig is not a release check. The browser tests need Chrome and are skipped
when no `google-chrome`, `chromium` or `chromium-browser` is installed.

On this tree `tests/` holds 340 `*.test.js` files (328 at the top level, 12 under `tests/site/`)
and `conformance/programs/` holds 224 `.ruu` programs; with the 18 programs in `examples/`,
`node conformance/run.js` has 242 programs to compare. The `conformance/MATRIX.md` in this tree
is an earlier recorded run over 231 of them (18 examples and 213 conformance programs), so the 11
conformance programs added since then are not in it; regenerate it to cover all 242. The js column
was re-checked here without zig as well: the 18 examples give the same stdout, exit status and
trap position on the interpreter and on a js build. The llvm and wasm columns come from the
recorded run with zig; their code generator was also run over all 231 programs in that run and
refuses none of them.

Measured counts, from the release agent's own full run of this tree (the build id is printed by
`ruu --version`; see docs/RELEASING.md). Every `tests/**/*.test.js` file, including
`tests/site/*.test.js`, was run on its own with no name filter, zig on the `PATH`, and no skipped
test: 2488 tests, 2487 passed. The one that did not pass is `stack_exhaustion` test 16 ("huge
frames x depth 9900"), which needs more memory than the 2 GB, 1-CPU test machine has. It is a
limit of that machine, it is not shrunk or hidden, and it is the only failure. `backend-llvm.test.js`:
78 tests, 78 passed; `backend-wasm.test.js`: 51 tests, 51 passed. Conformance (`conformance/MATRIX.md`): 693 cells
(231 programs on js, llvm and wasm against the interpreter), 693 PASS, 0 NONDETERMINISTIC,
0 MISMATCH, 0 REFUSED, 0 SKIP. `hash_tool` used to be the one nondeterministic program; it now
takes a published test key, so every cell is compared byte for byte.
Web harness: 35 passed, 0 failed, 0 known defects. Those figures are one run on one machine and
will move with the next trunk; the gates above are what to re-run.

One gate is about the documentation itself: tests/docs_examples.test.js compiles every `ruu`
program printed in `README.md` and `docs/`, and where a page also prints its output, compares
the two. A doc example that stops compiling, or prints something else, fails the suite.

What the numbers do not cover is as important as what they do: a run on one Linux x86_64
machine with node 22.23.5 and zig 0.17.1 says nothing about macOS, Windows, a real phone,
Firefox or Safari.
