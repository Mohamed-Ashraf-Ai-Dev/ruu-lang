# `fontmetrics`: the numbers a line of text has

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

`import fontmetrics;` measures text over a face: how wide a line is, where it breaks, and the four
vertical numbers a line box needs. It is the measuring half of `font::` split out for the modules
that cannot take the drawing half - `font::` imports `gfx` for its `Canvas`, and a layout-only
module such as `kittext` has to measure without pulling a framebuffer into the program. So the
measurement lives here, in one place, and both `font::` and the kit call these functions rather
than keeping two answers to "how wide is this string".

## Two units, and the unit is in the name

Every function says which unit it answers in:

- `*_px` - pixels. This is what a caller laying out a screen wants.
- `*_fp` - fixed point, 1/256 px, the layout layer's own unit. A fallback chain or a glyph atlas
  needs the remainder; a box does not.

`FP` is 256, `px_to_fp` multiplies and `fp_to_px` divides, truncating. The conversion lives here
and nowhere else, so there is one answer to it:

```ruu
import fontmetrics;

fn main() {
  print(to_string(fontmetrics::FP));
  print(to_string(fontmetrics::px_to_fp(12)));
  print(to_string(fontmetrics::fp_to_px(3000)));
  print(to_string(fontmetrics::fp_to_px(fontmetrics::px_to_fp(17))));
}
```

```text
256
3072
11
17
```

`px_to_fp` then `fp_to_px` gives the pixel back exactly, which is why a layout can carry a width in
fixed point and still draw on a whole pixel. The other direction does not round-trip:
`fp_to_px(3000)` is 11, because 3000/256 is 11.7 and the division truncates.

## The surface

Thirteen functions and one constant. `f` is a `&ttf::Font`, and `px` is the size in pixels.

| function | returns |
|---|---|
| `FP` | `int64`, the fixed-point scale: 256 |
| `px_to_fp(px: int64)` | `int64`, pixels to 1/256 px |
| `fp_to_px(v: int64)` | `int64`, 1/256 px to pixels, truncated |
| `measure_ltr_px(f: &ttf::Font, s: string, px: int64)` | `int64`, the width of a left-to-right line in pixels |
| `measure_rtl_px(f: &ttf::Font, s: string, px: int64)` | `int64`, the same for a right-to-left line |
| `measure_ltr_fp(f: &ttf::Font, s: string, px: int64)` | `int64`, the width in fixed point |
| `measure_rtl_fp(f: &ttf::Font, s: string, px: int64)` | `int64`, the same for a right-to-left line |
| `wrap_ltr_px(f: &ttf::Font, s: string, px: int64, max_w: int64)` | `Vec<string>`, the line broken to fit `max_w` pixels |
| `wrap_ltr_fp(f: &ttf::Font, s: string, px: int64, max_w_fp: int64)` | `Vec<string>`, the same with a limit in fixed point |
| `wrap_rtl_px(f: &ttf::Font, s: string, px: int64, max_w: int64)` | `Vec<string>`, the same for a right-to-left line |
| `line_h(f: &ttf::Font, px: int64)` | `int64`, the line height in pixels |
| `ascent(f: &ttf::Font, px: int64)` | `int64`, the ascent above the baseline |
| `descent(f: &ttf::Font, px: int64)` | `int64`, the descent below it |
| `cap(f: &ttf::Font, px: int64)` | `int64`, the cap height |

None of them fails: a face that loaded has these numbers, and a measurement is arithmetic over
them. The failure a caller has to handle is getting the face, which is `font::`'s job
(`font::load(path)`, `font::from_bytes(b)`, `font::from_asset(name)`), and `ttf::`'s for a face read
directly from a font file.

## Which face it measures against

Nothing here chooses one. Every measuring call takes the `&ttf::Font` it measures against, so there
is no default face, no fallback chain and no system font to fall back to: the answer to "which face"
is always the one the caller passed, and a call that leaves it out does not compile (`E0216`,
`expected 3 argument(s), found 0`) rather than measuring something else. A caller that has no face
yet gets one from `font::` - `load` for a file,
`from_bytes` for bytes it already holds, `from_asset` for a face the app ships - or from `ttf::` when
it is reading the face itself.

That split is the reason this module exists. A face chain or a glyph atlas carries its own faces and
needs to measure each candidate; with the measuring here and the drawing in `font::`, such a module
measures without importing `gfx`, and there is still one implementation of "how wide is this
string".

## Example: the four numbers of a line box

A layout needs the width and the three vertical numbers together, which is a tuple and one call
away:

```ruu check
import fontmetrics;
import ttf;

fn line_box(f: &ttf::Font, s: string, px: int64) -> (int64, int64, int64, int64) {
  return (fontmetrics::measure_ltr_px(f, s, px), fontmetrics::ascent(f, px), fontmetrics::descent(f, px), fontmetrics::line_h(f, px));
}

fn main() {
  print("compiles");
}
```

Wrapping to a column is the same face and a width in the unit the caller has:

```ruu check
import fontmetrics;
import ttf;

fn lines(f: &ttf::Font, s: string, px: int64, column_px: int64) -> Vec<string> {
  return fontmetrics::wrap_ltr_px(f, s, px, column_px);
}

fn main() {
  print("compiles");
}
```

## What is not here

- **No drawing.** There is no canvas, no glyph, no colour; `font::draw` and `gfx::` are the drawing
  half, and they measure through this module rather than around it.
- **No font loading.** A face comes from `font::` (`font::load`, `font::from_bytes`, `font::from_asset`, and the `*_pair` forms for a bold face) or from `ttf::` when the bytes are already in hand. The `font::` section of `docs/STDLIB.md` has every one of those calls with what each answers when it fails, which is the part this module leaves out on purpose.
- **No `wrap_rtl_fp`.** Wrapping in fixed point exists for left-to-right lines only; a right-to-left
  column wraps in pixels, or measures in fixed point and converts with `fp_to_px` first. That is the
  current surface, not a hidden default.
- **No caching.** Each call measures the string it is given; a caller that measures the same line
  every frame should keep the number.

## What proves it

`tests/one_text_path.test.js` pins the arrangement this module exists for: `fontmetrics` measures
through `shape::` in both units, `font` measures through `fontmetrics` and not around it, `kittext`
does the same, and the fixed-point constant is declared once per module that needs it rather than
re-derived at a call site. A second implementation of "how wide is this string" is what the test
would catch.
