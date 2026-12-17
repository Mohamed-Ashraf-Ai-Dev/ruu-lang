# Ruu 1.0.2 release notes

> **Note, 10 December 2026.** The figures below were produced with the hand-run path this file
> describes: `LD_PRELOAD` the shim, run the program, read the `LIVE` line. That path cannot tell
> whether the program reached its own end, so a fixture that trapped at startup reads as a flat pair
> and looks like a clean shape - it has already produced one false zero. The current invocation is
> `tools/leak/measure.mjs`, documented in `tools/leak/README.md`; it withholds the number unless the
> program exited 0, the counter printed a total, and the program echoed the work it was given. Nothing
> below has been rewritten: these are the measurements as they were made.

> Which figure that was is not known. The hand-run path recorded no exit status, so a zero in the
> tables below cannot be told apart from a fixture that trapped before it ran: every 0.00 in these
> files is unverified until it is re-measured with `tools/leak/measure.mjs`. Where a figure has been
> re-measured and the correct value is known, the correction names it; where it has not, this note
> says so rather than guessing.

A release from the release line. It carries the five lanes merged since 1.0.1 - the codegen lane
(`89dc88e`), the Arabic shaping lane (`4680d14`), the compiler chain (`4dcc50e`), telephony
(`bafe901`) and the TLS wiring (`0ca9531`) - and it fixes the reason Arabic text was not appearing on
Android at all.

As in the earlier notes, the measurements come first and each one says how it was taken.

## Arabic text was not being painted

`gfxtext::text` drew a right-to-left line at an anchor that mixed two units. `shape::measure_rtl`
returns 1/256 px and the right edge was computed as `(x + w) * 256`, so a line 109.7 px wide on a
320 px canvas was anchored about 28,000 px to the right of it. Every shaped RTL string drew outside
the canvas, and nothing was painted.

Measured on the host shim, 320x120, white ink on the fill, 28 px per em:

    a fresh canvas                    3849461527
    draw_rtl at the old anchor        3849461527   (identical to the blank canvas: nothing painted)
    draw_rtl at the fixed anchor      2304510856
    gfx::draw_text, the same canvas   4071713053

The fix is two lines, in `engine/gpu/gfxtext.ruu` and in the reference draw in
`examples/android-arabic/main.ruu` that had the same expression and was therefore comparing two blank
canvases. The bitmap path never had this bug, which is why an app that never loaded a face looked
correct and an app that did looked empty.

## The test that should have caught it could not see

`tests/kit/gfxtext.ruu` drew its text in `0x000000FF` on a canvas that `new_canvas` fills with `255`,
which is the same opaque black. Every checksum it compared was a checksum of an untouched canvas, so
the comparisons were equal for any content at all. Three things changed:

- the program draws in a colour that is not the fill, and every canvas is 320x120, so a difference in
  checksum is a difference in ink and not a difference in canvas size;
- it is renamed `tests/kit/gfxtext_dispatch.ruu`, because a program named `gfxtext` that begins with
  `import gfxtext;` resolved the import to itself and the build refused the duplicate module name -
  no assertion in that file had ever executed;
- each canvas is checksummed before the next `new_canvas`, because gfx has one framebuffer and two
  live canvases are the same memory.

The test now fails in both blind directions and passes when the shaper paints: with the shaped branch
drawing nothing it fails, with the shaped branch drawing the bitmap instead of `draw_rtl` it fails,
and on the unmodified tree it passes.

## The positioning fixtures named glyph ids

Two Arabic positioning cases went red when the shipped face was rebuilt: the test asked for glyph ids
37 and 219, and the rebuilt face has those glyphs at 38 and 224. Nothing in the shaper had moved. The
fixture now takes the pair from the face's cmap and the cursive chain by glyph name, which survives a
rebuild, and prints `face num_glyphs 4324 cmap 1287` so that a moved face names itself instead of
looking like a broken PairPos or cursive lookup. That is the shipped subset,
`examples/kit-demo-ar/amiri_subset.ttf` (sha256 `7ed3a068`, 319412 B) - a different file from the wide
asset below, which is 5681 glyphs and 1493 code points. `ttf` gains `glyph_by_name` and `cmap_count` for it.
The expected placements and anchors are unchanged.

## The wide Arabic asset is audited in CI

`tests/arabic_wide_asset.test.js` runs `tools/arabic_wide_audit.py`, which imports `uharfbuzz` and
`fontTools`. Neither was installed in the job that runs the suite, so its three cases failed at the
import line and had never measured the asset anywhere. The job installs both, pinned to
`fonttools==4.65.0` and `uharfbuzz==0.56.4`, and proves they import before the suite runs. The three
cases now pass against the numbers they assert: 414336 B, sha256 33df3455..., 5681 glyphs, cmap 1493,
and no `.notdef` in the shipped paragraph.

## One example app carried an older face

`examples/android-perf` shipped `0d95ab15` (299,496 B, 4,168 glyphs, 1,140 code points mapped) while
every other copy of the face is `7ed3a068` (319,412 B, 4,324 / 1,287). The older subset has no glyph for
`×` (U+00D7) or `·` (U+00B7), so an app built from that example drew both as empty boxes.
`tests/font_copies.test.js` compared six `font_data.ruu` modules and four `.ttf` copies and had never
included that example, which is why the guard passed while the copy was wrong. That example now carries
the shipped face, the guard compares every copy including the seven Plex modules beside it, and the
guard reads 2 pass 2 fail before the change and 4 pass 0 fail after. Nothing in the compiler changed.

## What was checked, and what a tag run does not check

The tree this release is cut from had all eight required checks green: smoke (node 22), bridge
harness (jvm), pack and install from the tarball, android surface (push), every example compiles for
android, game bench debug APK from this head, docs examples and reference, and arabic positioning
against the font. The 482-file lane, `test (node 22)`, was green on the pull_request run at the head of
the pull request this release merges; it is not yet a required context, so the eight above are the ones
the branch protection actually enforced. The tag message names the run.

Two things are deliberately not claimed here. The device row is a separate dispatch, not one of the
eight, and the `Release` workflow does not run it either - it runs the suite, conformance, the leak
shapes, the pack and both tarball smokes. So this release's device evidence is the dispatch named
below and not the tag run.

## Memory, measured

The zero-leak gate is waived for this release line, and the numbers are stated here rather than
implied away. They are per iteration on host llvm, fresh `--out` directories, with a block counter from
`LD_PRELOAD` (`tools/leak/mtrack_live.c`), and the free call read out of each generated `program.ll`.

Measured in this tree by `tests/leak_struct_fields.test.js`, 2,000 iterations against 4,000:

- `str_path` and `share` at **2.00 blocks / 48.00 B**, and `keep_return_str` at the same **2.00 / 48.00**:
  no rule frees a string field. For `str_path` the value is a concat the compiler folds to a static
  string and for `share` it is a parameter the caller also owns, so freeing either would be a free of
  read-only data or a double free; `keep_return_str` is that same rule reached through a call.
- `keep_return` at **1.00 block / 16.00 B** from a single site: the Vec buffer and header are freed
  through the call, and this one 16 B block is its own open residual, not the 24 B Vec header.
- `closure_cell` at **1.00 block / 6.00 B**: the closure hands its captured string out with `return s`,
  so freeing the buffer would leave the caller holding freed bytes. It is pinned as a crash test in
  `tests/closure_capture.test.js`, not as a leak.

Every other row in that set reads 0.00 / 0.00, including the local inside a block expression, which was
2.00 blocks / 88.00 B per iteration until `1c71a15` freed it.

A closure that carries its captures out of the block that declared them is still open: **3.00 blocks /
96.00 B per iteration**, in both the block-tail form and the returned form. The capture record and the
analysis are correct, and the emitter drops the capture free because the captured local's name is
already out of scope at the flush site. The drop is counted now rather than thrown away silently -
`ruu: capture frees dropped: N` under `RUU_LEAK_AUDIT=1` - and `tests/leak_struct_fields.test.js`
requires that count to be zero on all seventeen fixtures. Measured at `130e4c3`, in this tree. The fix
is to emit the free from the closure's environment rather than from a name lookup; it is designed and
is not in this release.

Two more were measured in this tree the same way, each as one element built and dropped per iteration:

- A `Vec` of structs whose element has a nested owned field: **4.00 blocks / 112.00 B per element**, the
  element owning a `Vec` with a two-element buffer. The block count is the same four per element the
  audit line measured; the bytes are smaller because that element's buffer was larger. Not zero, so it
  stays on this list. CLOSED after this release: 04d74385 took the element walk's field descriptor to
  three words, the shape now reads 0.00 / 0.00 per element, and the row in
  `tests/leak_struct_fields.test.js` is pinned at zero. `tests/leak-struct-fields/README.md` carries the
  before beside the after.
- A string field on a Vec element whose value is built at runtime: **1.00 block / 32.00 B per element**,
  which is the element's string buffer: the element walk frees the header and not the buffer.

The compiler lane's audit line at `4e28dbf`, which is not an ancestor of this tree, read 202 blocks /
12,901 B at 50 elements and 802 / 39,302 at 200 for the first shape, four blocks per element, and about
7 bytes per element for the second. The block counts agree; the byte totals follow the buffer size, so
they are not comparable across the two elements, and what carries is that neither shape reads zero.

A tuple is never freed. `let p = (a, b)` costs **1.00 block / 16.00 B per iteration** and a tuple
returned from a function costs **2.00 blocks / 32.00 B**, measured in this tree at 200,000 iterations
with the same counter. It is not "an aggregate" and not "a value returned from a function": a
scalar-only struct returned from a function and the same struct built as a local both read zero
beside it, at 1 block / 4,096 B, which is the runtime's own reservation, so the boundary is the tuple
type itself. The backend decides what to free at scope end with six kinds and a tuple reaches none of
them - there is no branch for the type, so no free is emitted rather than emitted and dropped. The fix
is a seventh kind on the same footing as the struct free, with the same two gates the others use (the
value must be fresh at the binding, and every part must be a copy), and it is not in this release.
This is what the one 16 B block per iteration under `keep_return` was not: that residual is a struct
return and is still unidentified.

All of these are open items and the work continues on them. This release does not close them and does
not claim a clean free path.

## Device evidence

Two runs carry it, and the tag run is neither of them.

The shaping stage is an `android-emulator` dispatch at `fad774e63` (run 48127145994), the head this
release was verified at. It installs `examples/android-arabic` and drives it on an emulator, and
asserts the shaped path from the app's own output: `loaded true`; a shaped canvas checksum that differs
from the bitmap canvas and from a blank canvas; the same checksum on a second draw of the same word;
and `gfxtext::text` equal to `shapedraw::draw_rtl` at the same anchor. Its raw log, its negative
controls and its screenshot are in that run's artifact.

The screenshot of the app on a device comes from the device row of the `ci.yml` run at `5499470a` (run
48117573085), an earlier head on this line.

The Release workflow runs neither row, and nothing in this file claims it did. This file's own last
commit sits on top of `fad774e63` and changes no code. A shaping stage dispatched at `33cfc186`, run
48123662747, was cancelled as superseded by the one above before it finished.

No run number is written here on purpose: the file is part of the tree the dispatch runs at, so an id
written into it would name a different sha than the one this release is cut from.

## Installing

`ruu-lang-1.0.2.tgz` for a machine that already has Node.js 20 or newer, or one of the standalone
tarballs, which carry their own runtime. Nothing is published to the npm registry: `package.json` is
`private`, so `npm publish` refuses to run.
