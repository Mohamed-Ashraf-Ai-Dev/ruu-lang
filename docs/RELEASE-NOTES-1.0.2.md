# Ruu 1.0.2 release notes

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

## What was checked, and what a tag run does not check

The tree this release is cut from had all eight required checks green: smoke (node 22), bridge
harness (jvm), pack and install from the tarball, android surface (push), every example compiles for
android, game bench debug APK from this head, docs examples and reference, and arabic positioning
against the font. The tag message names the run.

Two things are deliberately not claimed here. The device row is a separate dispatch, not one of the
eight, and the `Release` workflow does not run it either - it runs the suite, conformance, the leak
shapes, the pack and both tarball smokes. So this release's device evidence is the dispatch named
below and not the tag run.

## Memory, measured

The zero-leak gate is waived for this release line, and the numbers are stated here rather than
implied away. They come from the compiler lane's leak audit at `4e28dbf`, on the audit line and not at
this tag: host llvm, fresh `--out` directories, a block counter from `LD_PRELOAD`, and the free call
read out of each generated `program.ll`.

- A `Vec` of structs whose element has a nested owned field: **202 blocks / 12,901 B** at 50 elements
  and **802 / 39,302** at 200, which is four blocks per element.
- A string field whose value is built at runtime: **about 7 bytes per element**, because the element
  walk frees the header and not the string buffer.
- A closure that carries its captures out of the block that declared them: **5 blocks / 4,200 B** when
  it escapes as a block's tail value and **6 blocks / 4,216 B** when a function returns it, with zero
  capture frees emitted on either path. Measured on the host at `6c76db3`, on this line. The capture
  record and the analysis are correct; the emitter drops the capture free because the captured local's
  name is already out of scope at the flush site. The fix is designed and is not in this release.

All three are open items and the work continues on them. This release does not close them and does not
claim a clean free path.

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
