# Ruu 1.1.0 release notes

Minor release: new surface a program can write, and the memory-safety chain that was being fixed while it was written. Five standard-library modules land, an `extern "C"` string return has to say who owns it, a new diagnostic names a condition the source fixes, and the time zone table moves into the repository.

The other half of the release is that the instruments stopped reporting verdicts they had not earned: the device stage no longer calls a photograph taken at the wrong moment a product failure, the startup gate no longer fails a run over a comparison of two clocks, and the leak gate now counts and names every row it skipped instead of printing `0 skipped` underneath them.

## What a programmer can now write

- **`asset::` - the files packaged with the app.** `asset::read`, `read_range`, `exists`, `size`, `left_behind_count`, `left_behind_path`. An app can read what it shipped with; `left_behind_*` is the residue a previous install left in the app's directory, which an app had no way to ask about before. Every failure is a coded `StdError` rather than a null, and a program needs `--cap=env` before it can even learn it is not on a phone. `4bea5608`, page at `docs/ASSET.md`
- **`duration::` - an exact millisecond count with units.** 22 functions: `from_millis`, `from_seconds`, `from_minutes`, `from_hours`, `from_days`, `millis`, `in_seconds`, `in_minutes`, `in_hours`, `in_days`, `plus`, `minus`, `negate`, `abs`, `is_zero`, `is_negative`, `compare`, `equals`, `to_string`, `to_compact`. Pure Ruu, so the same value prints the same on every backend, and a duration that overflows is a run-time overflow error rather than a wrapped number. `2c8eba83`
- **`font::` - the ordinary text call draws a real face.** Shaped, antialiased glyphs from a TrueType face, measured and wrapped in pixels, at a weight: `measure_face_fp`, `measure_ltr_px`, `measure_rtl_px`, `wrap_face_fp`, `wrap_ltr_px`, `wrap_rtl_px`, `px_to_fp`, `fp_to_px`, `line_h`, `ascent`, `descent`, `cap` among 32 functions. The 5x7 bitmap font is still there and is now named as the fallback (`gfx::draw_text_bitmap`), which is what a program gets when it asks for no face. `21ab0095`
- **`paths::` - vector paths on any graphics seam.** Polylines, quadratic and cubic curves, polygon fill, widened strokes, 4x4 supersampled and computed in integer fixed point, so every backend produces byte-identical pixels: `new`, `move_to`, `line_to`, `quad_to`, `cubic_to`, `close`, `fill`, `fill_nonzero`, `stroke`, `set_cover_check`, `cover_leaks`. `21ab0095`
- **`fontmetrics::` - measuring without a framebuffer.** The measuring half of `font::` split out so a layout-only module can measure text without importing `gfx`: `measure`, `measure_fp`, `measure_right`, `measure_face`, `measure_face_fp`, `ascent`, `descent`, `cap`, `line_h` - thirteen functions over fixed point, in one place, because a second implementation of "how wide is this string" is the defect class the series exists to remove. `8f59815d`, page at `docs/FONTMETRICS.md`
- **`os::` answers four questions a program could not ask.** `os::cwd()`, `os::home_dir()` (needs no `--cap=env`), `os::cpu_count()`, and `os::monotonic_ms()`, a clock that never goes backwards. Builtins on all four backends; `tests/os_platform.test.js` runs one program on all four and checks each answer against the process that produced it.
- **An `extern "C"` string return must say owned or borrowed.** A program can now state who frees a C string it receives, and the compiler refuses a declaration that does not say. `830f7411`
- **New diagnostic `E0236`:** a condition fixed by the source, so the body never runs or always runs. `f1f677d8`
- **Time zones come from the repository.** Five zones (`Africa/Cairo`, `America/New_York`, `Asia/Kolkata`, `Europe/London`, `UTC`) are pinned as tzdata in the tree and the table is generated from them, so zone time no longer depends on the machine that built the program. `d43e291f`

## What was broken and is fixed

- **The double free.** A binding passed twice to a callee is copied for both arguments, so the callee's two releases no longer free one block twice: `own_arg_alias` 1 pass, `vec_field_string_literal` 1 pass, certified on the device battery at `9de82d7b`. `e1727cac`
- **Scope exit.** A block expression drops its own `let`s when the tail value cannot point into them, and a `Vec<string>` field of a struct local frees its element strings when the block built them. `8e8c60e4` <!-- not-on-main: 8e8c60e4 a branch merge; the same tree is on main at 2f9857da -->
- **The device stage stopped reporting a verdict it had not earned.** `save_document` compared a screenshot taken after its poll against the reference and called the match a product failure; it now compares the frame the poll actually saw, and the dialog is captured. The stage skips, honestly, when the dump carries no node labelled `Save` - the save itself is still untested, and that is its own row rather than a claim. `9de82d7b`
- **The startup gate stopped failing runs over two clocks.** It reported a `pre_main`/`TotalTime` difference as a defect one run in five on branches that could not touch it; it now reports both numbers and the spread, and the bound and its environment variable are gone. `f67c3475` <!-- not-on-main: f67c3475 a branch merge; the same tree is on main at 46846047 -->
- **A browser launch that fails says so**, and the port is the OS's to choose. `0e38400f`
- **The leak gate counts and names what it skipped.** A table that printed two `SKIPPED` lines ended with `0 skipped` underneath them; every skipped row is now counted and named, the summary says how many rows were measured, and a figure carries which backends it came from. `4f430b1a` <!-- not-on-main: 4f430b1a a branch merge; the same tree is on main at 9233ed6e -->

## The gate, and what is measured

- **The device battery** ran on an Android emulator (API 34) in CI at `9de82d7b` and at `8e8c60e4`: 8 device scripts, `checks=1444 pass=1425 fail=0 skip=5 unproven=14`. The unproven rows are named in the log with the reason each one did not measure. <!-- not-on-main: 8e8c60e4 a branch merge; the same tree is on main at 2f9857da -->
- **The leak figures** in these notes are host measurements: x86_64, llvm backend, release, the exact counter, two sizes, `MALLOC_CHECK_=3` and `MALLOC_PERTURB_=165`.
- **Nothing in this release was measured on a phone.** The battery runs on an emulator in CI. A physical device has never run it, and no figure here should be read as if one had.
- The full suite, the conformance matrix and both install smokes run in the `Release` workflow on this tag; the run it names is the one that measured the tag.

## What is not in it

- **The field-read rule and the nested element walk** - a `bytes` field read staying a borrow, a string field read copying, and the element walk recursing into a nested struct - are not in this release. Their gate was red on a regression the rule introduces in ordinary code, so the chain goes back to be fixed rather than shipped with a caveat.
- **The save itself, on the device.** The dialog is proven to be drawn and photographed. The tap is not: this API level lays the dialog out with no node labelled `Save`, so the save is untested here and says so.
- **Arabic #274** - the DFLT fallback, `calt`, the GDEF+12 mark-set offset, the nested-lookup index and the HarfBuzz match-position rule - is merged and gated after this tag, not in it. Its shaping figures are host figures.
- **The enum-box stack, batch-4, the independent differential tool and the runtime-cache claim fix** are not in this release; each is its own change with its own row.

## A note on the device job's ceiling

The device job's `timeout-minutes` is 60, provisionally: it is chosen so that one complete run can be measured, not derived from the battery's own duration. It is marked as provisional in the workflow, and the row that owns it stays open until the number comes from a measurement plus margin.
