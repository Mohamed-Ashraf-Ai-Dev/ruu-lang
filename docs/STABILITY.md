# Stability

This page says what this build is good for, what it is not, and what it does not have. It is
written to be useful before it is flattering. It describes the tree at commit `770d648a`; the
version and build id are whatever `ruu --version` prints for the tree you are holding, and nothing
here is a promise about a later version. This line used to say "this is version 1.0.0", which was
true when it was written and was two releases out of date when it was found.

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
  in docs/CONCURRENCY.md. The gates that page lists, one section each, are what exists: int64
  workers; bounded int64, string and bytes channels with sender duplication and the try
  operations; int64 and bool atomics; int64 mutexes with a non-blocking update; the int64
  `async`/`await` gate with its timer executor; and structured int64 tasks with cooperative
  cancellation. Not implemented: general `Send` payloads beyond the listed ones, `Future<T>` for
  another type, async channel and lock wakeups, weaker memory orderings, and timed locks. Browser
  JavaScript and wasm refuse a concurrency operation. Native LLVM runs `concurrent::spawn_int64`/`join_int64` and the int64 channels, atomics and mutexes on POSIX threads on Linux and macOS, on Windows threads, and on Android's bionic pthreads (docs/CONCURRENCY.md); the Windows and Android builds are compile- and link-verified here but were never run, so treat them as build-verified only. The old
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
  never been run (macOS runtime verification needs a Mac). Android artifacts run in one API 30
  emulator in CI, not two: android-emulator.yml runs
  sdk_gphone_x86_64-userdebug (abilist x86_64,x86,arm64-v8a,armeabi-v7a,armeabi, primaryCpuAbi
  x86_64) and is the lane that runs the demos, the sqlite probes and the startup numbers, and
  android-emulator-arm64.yml declares system-images;android-30;google_apis;arm64-v8a but has
  never run a job - its runner label is not a supported label any more and every fire since
  6 December 2026 was cancelled without a runner - so the arm64-v8a artifact is built and asserted
  to be inside the APK, and it has never been installed anywhere. A defect can
  belong to one ABI alone - the sqlite shim's struct stat did, until it declared both layouts - so
  a claim about Android says which lane ran it. Per the project owner they also run on a realme
  RMX5070 on API 36 for networking, text input, the menu and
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
  other WebKit browsers and real GPU rendering were never exercised by the build tools. The one
  device result in this project is the project owner's phone running the Android features
  `docs/ANDROID_PLATFORM.md` lists (networking, text input, the menu, SQLite); nothing else was run
  on a device, and none of it by the build tools. Web behaviour outside Chrome is otherwise
  unknown.
- **No external security review.** Nothing in this tree has been audited by anyone outside
  the project. The capability system is a static allow-list, not a sandbox: nothing is
  re-checked at run time, `extern` and `unsafe` reach code the compiler cannot see, and a
  package granted a capability can lend it through its own public functions. The
  cryptography is not constant-time and makes no side-channel claim (docs/CRYPTO.md).
- **Plain HTTP works; TLS needs an archive you build yourself.** `net::http_get` and `net::http_post`
  are the cleartext calls (capability `net.connect`, hosts named with `--net-allow`), and the
  `llvm` backend lowers them with the hosts baked in from `--net-allow`. `net::https_get`,
  `net::https_get_ms` and `net::ws_connect` exist in the language, but they need the vendored
  BearSSL archive, which is not part of the checkout: on a fresh copy the build stops with
  `E-BACKEND` naming `compiler/backend/vendor/bearssl/build.sh` (run on the tag:
  `ruu build net.ruu --backend=llvm --net-allow=example.com` refuses with "no BearSSL archive has
  been built for it"). `http::`, `tcp::`, `udp::` and `dns::` are reserved, and the browser page
  has no sockets. `docs/STDLIB.md` has the signatures and the per-target rules.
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
  still holds it. What is left, and still assumed to leak: a `Vec` passed to a callback or a method the freeing
  rule does not cover, and the web page's own allocations on wasm.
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

On this tree, at commit `770d648a` (25 December 2026), `tests/` holds 743 `*.test.js` files
(729 at the top level, 12 under `tests/site/`), counted with
`find tests -name '*.test.js' | wc -l`: files, not test cases, and the `*.e2e.mjs` harnesses
under `tests/site/`, the programs in `conformance/programs/` and `examples/`, and `tools/` are
outside that count. `conformance/programs/` holds 225 `.ruu` programs. Both numbers are the
ones those commands print at the commit named, because a count written without the commit it
was taken at is wrong within a week. The file count is counted from the tree
(`find tests -name '*.test.js' | wc -l`); the totals below come from the recorded release run,
which was made before the last of those files were added, so re-run the suite for a current
total. The `conformance/MATRIX.md` in this tree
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
78 tests, 78 passed; `backend-wasm.test.js`: 51 tests, 51 passed. THE 78 WAS WRONG WHEN IT WAS
WRITTEN, not merely stale by the time the file was split: `tests/backend-llvm.test.js` holds 81
`test(` calls at 6edc0473, the commit that first recorded "78 tests, 78 passed", and 80 at
88d0ff6c. The file has since been split into `tests/backend-llvm.test.js` (66 tests) and
`tests/backend-llvm-stdlib.test.js` (14), which are the same 80 rows; see docs/BACKENDS.md for which
half holds what. Conformance (`conformance/MATRIX.md`): 693 cells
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

Two gates are toolchain-dependent in a way worth stating. `tests/arabic_hb.test.js` throws at load
when `$RUU_ZIG` is unset ("arabic shaping needs RUU_ZIG (the zig compiler); it is unset") and counts
as one failed test, while `tests/fontdraw_atlas.test.js` prints `ok ... # SKIP Zig unavailable`. With
zig 0.17.1 the pair passes, 3 of 3, and arabic_hb reports "positions: 0 of 360 strings differ, 0
glyph positions outside 0.5 px". A run without zig therefore shows one failure and one skip, not two
passes, and any shaping claim has to say which run it came from.

The font and Arabic coverage itself does not depend on that toolchain, and the tests that read
committed HarfBuzz references run with `RUU_ZIG` unset: `tests/arabic_corpus.test.js` 1 passed,
`tests/arabic_cursive_chain.test.js` 3 passed, `tests/arabic_chainctx.test.js` 2 passed,
`tests/font_copies.test.js` 4 passed, none failed, measured on this tree with the toolchain unset.
`tests/arabic_hb.test.js` is the one that needs zig, and it refuses by name rather than skipping,
which was a deliberate choice after a skip left a backend unshaped.

`font_copies` holds that the thirteen shipped copies of the Amiri subset are one face - five
`amiri_subset.ttf`, all sha256 `7ed3a068...`, and eight `font_data.ruu` - that each decoded
`font_data.ruu` equals that TTF, and that the APK's own file shapes an Extended-A string. The page
points at the test rather than restating its findings, because a count of copies in prose is the
number that was wrong here.

`shape.ruu` does not compare against a glyph count written into this page. It compares the face it
loaded with the count baked into the generated tables: `f.upe == 1000 &&
f.num_glyphs == liga_data::font_glyphs()`, where `compiler/stdruu/liga_data.ruu` derives that number
from the shipped subset (4,324 glyphs, 1,287 cmap entries, 319,412 bytes; the full Amiri face is
5,681 glyphs). A mismatch means the tables do not belong to the face, and the program says so on
stderr and falls back to the font's own cmap instead of substituting glyph ids from the wrong font.
Arabic Extended-A U+08A0-08FF is covered to the extent Amiri 1.002 carries it, 38 of the 96 code
points; the other 58 are not in the font and stay absent rather than approximated.

Two shaping tests this paragraph used to name - `tests/arabic_exta.test.js` (5 tests) and
`tests/arabic_ayah.test.js` (3 tests) - are on the `pr/274` branch and have never been on main. The
paragraph said "measured on this tree" about a tree that was not this one. When #274 lands they
belong here with the commit they landed at; until then this page describes only what main runs.
