# Real Ruu applications

Five applications, each doing a job a person would run, each with a proof that fails if the thing it
claims stops being true. They are on this branch only; nothing here touches the compiler.

| app | what it does | what it proves | how it is proved |
|---|---|---|---|
| [`zpack`](zpack/) | packs a directory into one archive, lists, verifies, unpacks | the C ABI's out-parameter stack does real work: `owned bytes(out_len)` with `&mut int64` over miniz, on binary payloads a string return would truncate | llvm host run + node's own zlib/sha256 reading the archive independently |
| [`logstat`](logstat/) | an access-log report: per-route counts, 5xx, p50/p95, skipped lines | one program, four backends, the same bytes out | interpreter, js, llvm and wasm runs, `cmp` on both report files |
| [`probe`](probe/) | checks a list of HTTP endpoints and exits nonzero when one fails | the network client against a real server and a real TLS host | llvm and js runs; the https body digest equals `curl`'s |
| [`focus`](focus/) | a pomodoro timer in a browser page | drawing and interaction in a page, with the browser's own type | headless Chrome, a real mouse press, four screenshots inspected |
| [`tally`](tally/) | an Android counter that saves its count | the APK/AAB path: manifest, resources, dex, v2 signature, two ABIs, no Gradle/SDK | **built, not run** - no KVM, no SDK, no adb, no arm64 device |

Every app has a `proof.sh` (or, for focus, `page.mjs`) that runs the whole thing and exits nonzero
on the first failure, and a README that says what is proved, what is not, and why.

The honest limit, in one place: **`tally` is built and not run.** It has an APK, an AAB, a
zipalign'd archive and a v2 signature, and no launch on a device. `zpack`, `logstat` and `probe` are
proved on their own terms against independent readers, `focus` is proved by pixel diffs at two
device ratios, and `tally`'s claim stops at "built".

## The visual gate

`sh apps/tools/gate.sh` measures a picture before it goes in front of a person, and each check has a
case that goes red:

- **no default ratio** - the capture harness exits 2 when no device pixel ratio is given, and a
  DPR 1 capture says out loud that it is a desktop browser and not what a phone shows;
- **contrast** - the colour census of a real capture: the dominant colour is the surface, and every
  colour over 0.3% of the frame must clear 4.5:1 as text, or 3:1 as a graphic the program names,
  with every ratio and its margin printed. It found the ring at 1.31:1 and the secondary buttons at
  1.48:1 in this set;
- **text path in the source** - a program that calls the bitmap fallback without a `// bitmap: <why>`
  marker is refused. It found `tally` drawing its whole screen in the 5x7 table, which is now real
  type;
- **text path at run time** - `apps/tools/type-path.ruu` draws and then requires
  `font::bitmap_fallbacks() == 0` for an app that claims real type, and above zero for a program
  that draws with no face on purpose. This is the case the source rule cannot see: the call says
  `font::draw`, the face never loaded, and the bitmap appears anyway. The counter is in the tree
  now, so this check runs live: on a tree that carries `font::bitmap_fallbacks()` it builds the real
  program, and on one that does not it builds the same program against a counter stubbed to 0 and
  to 1, so both directions of the assertion are proved either way and the stub case is reported as
  pending rather than as a pass.

Every one of those four has been seen to fail rather than assumed to: the contrast fixture at
1.31:1, a capture invocation with no ratio, an undeclared bitmap call, and the no-face program
against a counter that answers 0. A check nobody has watched go red is not a check.

## What would have to break

- **zpack**: the archive stops verifying - unpack's own re-read-and-hash, or node's independent
  inflate, disagreeing with the header.
- **logstat**: the four backends disagreeing on one byte of one report.
- **probe**: the body digest drifting from `curl`'s.
- **focus**: the click stops reaching the app, or the clock stops being redrawn - then the running
  shot stops differing from the ready shot in the clock and the status line.
- **tally**: the surface the app blits into is not the one the phone shows, or a touch arrives with
  coordinates the app does not hit-test. A build cannot see that, which is why the claim stops at
  "built".

## The gap this set makes visible

A page cannot use Ruu's own shaper. `font::draw_face(c: &mut gfx::Canvas, ...)`
(`compiler/stdruu/font.ruu:215`) draws into `gfx::Canvas`, and `gfx` resolves only to
`engine/gpu/gfx.llvm.ruu`. On the wasm and js backends that import does not build, so a program in a
page has no way to reach `font::` - the documented text API is the one that cannot work on the web.
The workaround is a different module the author has to know about (`canvas`, Canvas 2D over
`extern "js"`), and text drawn that way is shaped by the browser's font stack, not by the language:
Arabic in a page comes from the browser, not from Ruu's shaper. This belongs beside "wasm has no
sockets" in the stdlib gap list, and it is why `focus` draws with `canvas` and not with the
rasterizer.

Smaller gaps the set hit, in the same list: no streaming deflate through the C ABI (`mz_deflate`
takes a struct by pointer); `probe` has no concurrency, redirects or auth; `logstat` reads whole
files; the page has no filesystem, so `focus` cannot persist.
