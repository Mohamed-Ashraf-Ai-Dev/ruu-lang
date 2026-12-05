# Native conformance (llvm-only namespaces)

    node conformance/native/run-native.mjs [--keep] [img] [sql]

`conformance/run.js` is interpreter-referenced, so it can never cover a namespace the
interpreter refuses. This is the separate command for those namespaces: it builds each program
with `--backend=llvm`, runs the binary in a scratch directory and compares stdout to an
expectation the harness computed itself. It writes nothing into `conformance/` and does not
touch `MATRIX.md`.

## The oracle rule

An expectation may not come from the library the binding wraps; that would prove nothing.

- `img` (`programs/img_decode.ruu`): the harness encodes the PNG itself (`encodePng` in the
  runner, 3x2 RGBA with distinct channels and one transparent pixel), so every expected pixel is
  known by construction, and it truncates a copy of the same file so the rejection case is known
  too. `img::px` packs `r<<24|g<<16|b<<8|a` and answers 0 outside the image, per `docs/STDLIB.md`.
- `sql` (`programs/sql_bind.ruu`): the expectations are documented SQLite semantics written out
  as constants - 0 is OK for the bind/finalize/close calls, `step` answers 1 for a row and 0 when
  done, column types are 1 integer / 2 float / 3 text / 4 blob, and `changes` / `last_insert_id`
  are the single row this program inserted. The program asserts the calls `tests/sqlite` does not
  already cover: `bind_float`, `bind_bytes`, `column_bytes`, `column_name`, `column_type`,
  `errmsg`, `changes`, `last_insert_id`.

## Vendored archives

The runner fails with exit 3 and the build command when an archive is missing; it never skips
silently. Build them once with zig:

    export RUU_ZIG=/path/to/zig
    export RUU_VENDOR_HOST_ONLY=1
    cd compiler/backend/vendor
    ( cd sqlite && sh build.sh )
    ( cd stb && sh build.sh "$RUU_ZIG" x86_64-linux-gnu libstb-host.a )

- `text` (`programs/text_metrics.ruu`): the harness parses `head`, `hhea` and `maxp` out of the
  font file itself, so `font_glyphs` is compared with `maxp` exactly and `font_ascent`,
  `font_descent` and `font_height` are compared with the hhea values scaled to 64 px and 128 px,
  allowed one pixel for rounding. `docs/STDLIB.md` says text positions are 26.6 fixed point, so
  the printed value is divided by 64 before the comparison; `font_ascent` at 128 px also has to be
  twice the value at 64 px. Shaping and the UAX #9 ordering examples are deliberately left out.

## Not planned here

`ffi`, `net` and `wasm` are not planned here: their existing tests (`tests/ffi_dlopen.test.js`,
`tests/net_tcp.test.js`, `tests/wss.test.js`, `tests/backend-wasm-canvas.test.js`) already assert
against the same independent oracles, so a second runner would be a weaker duplicate.
