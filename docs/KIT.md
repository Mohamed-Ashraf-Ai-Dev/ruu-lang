# kit: app UI in Ruu

`import kit;` and friends. The kit modules are bundled (`compiler/stdruu/`) and written in plain
Ruu with no native calls, so nothing in them is platform-specific: the same tree lays out on a
phone canvas and headlessly on the host, which is how the tests drive it. `tests/kit/layout.ruu`
prints byte-identical output on the interpreter, the js backend and the llvm backend (checked on
this tree); `tests/kit*.test.js` build it for llvm, and kit-demo for the Android target.
Example: `examples/kit-demo/`.

| Module | What it does | Imports |
|---|---|---|
| `kit` | the `Box` tree, flexbox layout, hit testing, themes | nothing |
| `kitdraw` | draws a laid-out tree onto a software `gfx::Canvas` | `kit`, app's `gfx`, `comp` |
| `kitscroll` | vertical scroll container: state, offset, fling, hit | `kit`, `touch` |
| `kitscrolldraw` | draws a scrolled tree clipped to its viewport | `kit`, `kitscroll`, `kitdraw`, app's `gfx`, `comp` |
| `kitbutton` | buttons as tagged boxes plus a touch state machine | `kit`, `touch` |
| `kittext` | text metrics by injection, text runs, mute/unmute | `kit` |
| `kittext_gpu` | Android adapter: real font metrics, CPU or atlas text, GPU clip | `kit`, `kittext`, `ttf`, `shape`, `gfx`, `gpu`, `text_gpu` |

`kitdraw` and `kitscrolldraw` need the app's `gfx.ruu` and `comp.ruu` next to its entry file;
`kittext_gpu` needs `shape`, `ttf`, `text_gpu` and `gpu` there too. That is why `kit` itself
imports nothing: a tree can be laid out and hit-tested with no graphics at all.

## The tree

A `Box` has an `id` (0 = untagged), colours (`bg` 0xRRGGBB or -1 for transparent, `fg`), a
`radius`, an optional drop shadow (`sh_blur`, `sh_color` 0xRRGGBBAA), an optional `img` index into
the image table, a direction (`"row"` / `"column"`), a `gap`, `pad` (`Insets`), cross alignment
(`"start"`, `"center"`, `"end"`, `"stretch"`), an `rtl` flag, a `main_size` and `cross_size`, leaf
`text`, `children`, and the `rect` that `layout` assigns.

Sizes are `kit::fixed(px)`, `kit::fill(weight)` and `kit::hug()`.

- `fill` children share what is left after the fixed and hug ones and the gaps:
  `left * imax(1, weight) / total_weight`, so weights are relative and a weight of 0 counts as 1.
  Leftover from integer division stays unused at the end.
- `hug` on a leaf with text is `measure(text)` along the main axis and `line_height()` across it.
  On a container it is the subtree's natural size, measured on the PARENT's axes: a row inside a
  column contributes its height, not its width. A container sums its children along its own
  stacking axis (plus gaps) and takes the largest across it.
- `stretch` on the parent, or `fill` on the child's cross size, gives the child the whole cross
  extent. Padding and gaps are subtracted first, and a negative remainder is clamped to 0.
- `layout(root, w, h)` gives the root the full size and lays out downwards. Call it again after
  any change to the tree or the size; it is cheap but not incremental.

`kit::hit(root, x, y)` returns the deepest tagged box containing the point, needs a `layout`
first, and returns 0 outside the root. Children later in the list are on top, so they are tested
first. A containing child that is untagged and has no tagged descendant ends the search with 0:
an opaque untagged box swallows the tap rather than letting it fall through to a sibling
underneath it.

`kit::measure` is a fixed 8px per character and `kit::line_height()` is 20, so layout works with
no font at all. `kittext` replaces those numbers with real metrics.

## Themes and widgets

`kit::light()` (0xFAFAFA page, 0x1A1A1A text, 0x0066CC accent) and `kit::dark()` (0x121212,
0xF5F5F5, 0x66A3FF) give a `Theme`. `themed_card`, `themed_widget` (a button: accent background,
text in the page colour), `themed_leaf` and `themed_muted_leaf` apply it; the plain constructors
(`box_row`, `box_col`, `leaf`, `card`, `widget`, `with_image`) keep working unchanged.

`kit::rtl(box)` mirrors that box's own child placement: rows run right to left (first child
rightmost) and on a column the horizontal cross `start`/`end` swap. Wrap nested boxes
individually. Hit testing is rect-based and needs no change.

## Drawing

`kitdraw::draw(&root, &mut canvas, &imgs)` draws each box in order: shadow (round rect, offset
3px down), background (round rect when `radius > 0`), image (scaled to the box), text (the
`gfx` bitmap font at scale 2, vertically centred in the box, in `fg`), then its children. It
draws the whole tree, so clip or cull before calling it if the tree is bigger than the screen.

## Scrolling

`kitscroll::new(x, y, w, h)` is a viewport. `kitscroll::layout(&mut s, &mut content)` lays the
content out once at the viewport width, at its natural height when that is taller than the
viewport, and records `content_h`. Scrolling then only translates the already laid-out rects:
`kitscroll::sync(&mut s, &mut content)` moves the subtree by the delta since the last sync, so
flexbox does not re-run every frame. Call `layout` again when the tree or the viewport changes.

- The offset is kept in 1/256 px so slow flings keep sub-pixel progress; `offset()` gives whole
  pixels and is always clamped to `[0, content_h - viewport_h]` (0 when the content fits).
- `on_event(&mut s, e)` returns 0 when the event was not for the scroller, 1 while a finger is
  down inside it without having scrolled yet (a tap is still possible), 2 once it is scrolling.
  Movement past `slop` starts the scroll from the current position, so there is no jump.
- `tick(&mut s, dt_ms)` advances a fling in fixed 16ms steps, multiplying the speed by
  `decay_pct/100` per step and stopping under 20 px/s or at a bound. Returns true while moving,
  and does nothing while a finger is down.
- `hit(&mut s, &content, x, y)` is `kit::hit` restricted to the viewport.

`kitscrolldraw::draw(&s, &content, &mut canvas, &imgs)` is `kitdraw::draw` inside
`gfx::set_clip(viewport)`: the previous clip is intersected and restored, so scrollers can nest.

## Buttons

`kitbutton::new_state(slop)` holds the state; `register(&mut st, id, style)` adds a button id and
`default_style()` gives the normal colours. `kitbutton::button(text, id, w, h, &style)` builds the
box. Per frame: `on_event(&mut st, &root, e)` (or `on_event_in` with a viewport rect, so touches
outside a scroller never hit a button), then `take_tapped(&mut st)` (0 = none) and
`apply(&mut root, &st)` to swap bg/fg for the current state (disabled beats pressed beats normal).
A tap is a down on an enabled button and an up over the same button where `touch::is_tap` holds;
moving off the button or past the slop clears the press, and `cancel` drops it without a tap when
a scroller takes over.

## Widgets from tokens

`kit::tokens()` is the one place widget metrics live: a 4px spacing grid, the type scale
(`ty_title`/`ty_body` with `lh_title`/`lh_body`), radii, elevation (shadow blur), and widget sizes
(`appbar_h`, `btn_h`, `btn_padx`, `btn_min_w`, `card_pad`, `row_gap`). The constructors below take
every metric from it, so a font or scale change moves the whole UI instead of overlapping it:

- `tcard(t, tk, box)` - card colours, radius and shadow.
- `tbutton(t, tk, text, id)` - a button that fills its slot (a row that stretches), label centred.
- `tbutton_fit(t, tk, text, id)` - a button as wide as its label needs: the label leaf is `hug`, so
  `kittext::apply` sizes it from the real shaped advance, and the button is that advance plus
  `2 * btn_padx`, never narrower than `btn_min_w`. This is the one to use wherever a label must
  never be clipped.
- `tbody_leaf` / `tmuted_leaf` - body text in the theme's primary and muted colours.

Two `Box` fields carry the fit rules: `min_w` is a floor on a box's width (applied on whichever
axis is horizontal in its parent, and honoured by `kit::layout`'s hug sizing), and `text_align` is
`"start"` (default) or `"center"`, which centres a leaf's shaped text in its padded rect.

A button is a row child: kit sizes a box along its *parent's* axes, so `tbutton_fit` inside a
column would take its fixed height as a width. Put buttons in a `box_row`.

`tests/kitfont_ink.test.js` builds `examples/kit-demo/widgettest.ruu`, which lays out the gpu2
widget card, the demo's stretched button row and the longest demo label, draws every text run on
its own canvas, and asserts each run's ink lies fully inside the rect of the widget that owns it
(and that a centred label really is centred). A label that spills out of its button fails there,
not on a phone.

## Real text

`kittext` takes metrics from the app instead of probing a font, because `text::` natives trap on
the host interpreter. `kittext::layout(&mut root, w, h, &m)` is `apply` + `kit::layout`: `apply`
rewrites hug text leaves to fixed sizes measured through `m`, so call it once on a freshly built
tree (a second call with other metrics finds nothing left to measure). `kit::layout` traps on a hug
text leaf that arrives without metrics, so a tree with text always needs one of the two below.

Which metrics to use is a real choice, and there are exactly two:

- `kittext::shaped_metrics(f, fr, px, line_h)` measures through the faces themselves: every width is
  the advance the shaper reports for that string at that size, so kerning, ligatures and Arabic
  shaping are in the number. `set_title_size(px_title, line_h_title, titles)` gives the title strings
  their own size. This is what an app that draws real glyphs wants, and it is the only way to get an
  exact shaped width.
- `kittext::bitmap_metrics(line_h)` is the kitdraw bitmap font's metrics: 8 px per character,
  computed from the character count rather than looked up, and a line height you choose. Use it for a
  program that draws with the bitmap font and never wanted a face; a text list needs no font to get a
  box.

`fixed_metrics`, `table_metrics`, `set_width`, `set_text_width` and `set_text_metrics` were removed
with the metrics table. They let a caller override the measured width of a code point or a string,
which was the only way to get a usable number out of a table that guessed; with metrics coming from
a face there is nothing left to override, and the table itself disagreed with the shaper by up to two
thirds on Arabic labels. `fixed_metrics()` was 8 px per character and is now `bitmap_metrics(line_h)`
under a name that says which font it is.

`collect_runs(&root)` lists every text box with its rect, colour and direction, parents before
children, so a renderer can draw real glyphs. `mute(&mut root)` blanks the texts (and returns
them) before `kitdraw::draw` so the bitmap font does not draw over the real text, and
`unmute(&mut root, &saved)` puts them back.

The RTL font an app ships is the embedded Amiri subset in its `font_data.ruu`, generated by
`tools/gen_arabic_tables.py build Amiri-Regular.ttf ArabicShaping.txt <app-dir> [--sync-tree]`.
The default coverage is the kit charset (Arabic letters, tashkeel, digits, ASCII, the whole Latin-1
Supplement, the General Punctuation marks Amiri carries and the presentation forms the shaper
needs, 4324 glyphs, about 312 KB). Every printable code point of those three ranges is asserted
by tests/font_coverage.test.js, and the 43 General Punctuation code points Amiri has no glyph for
are named in the generator rather than dropped.

The shipped face is the `--font-full` build: the whole Arabic block U+0600-06FF, the Supplement and
the 38 code points of Arabic Extended-A U+08A0-08FF that Amiri 1.002 itself carries, so Quranic text
and the rare marks (U+06DD, U+06DE, U+06E5, U+06E6, U+06E9) are present - 5681 glyphs, a
414,336-byte TTF. The other 58 code points of Arabic Extended-A are not in the font and stay absent
rather than approximated. `shape::is_mark` classifies the 44 Extended-A code points that are really
marks (U+08D3-U+08E1, U+08E3-U+08FF; U+08E2 is a format character, not a mark), so they stack on
their base instead of drawing at the pen.

What that coverage costs, in bytes, because it is the question a shipping app asks: the
`--font-full` face is 414,336 B against 319,412 B for the default kit charset (+94,924 B, +29.7%), and
`font_data.ruu` is 553,638 B against 426,822 B (+126,816 B, +29.7%). The cost lands in the module an
APK embeds, once, not per instance, and an app that must ship small builds its own copy with the
default charset - the charset is an argument to the generator, not a property of the language.

The font ships in nine places (four `amiri_subset.ttf`, five `font_data.ruu`, and
`engine/gpu/android/amiri_subset.ttf` is the copy an APK embeds). `shape.ruu` decides whether the
Arabic tables apply by comparing the face's identity - glyph count plus two cmap lookups - with the
one recorded in `liga_data.ruu`, so a copy left behind silently costs that app the table-keyed glyph
ids. `build` therefore checks every copy in the tree and refuses (exit 1, listing them) when they
differ; `--sync-tree` writes them all. `tests/font_copies.test.js` is the same check in the test
lane, and it also shapes an Extended-A string through the Android copy, so the file the APK ships is
exercised.

`kittext_gpu` is the Android side: `build_metrics(&font, px, &texts)` fills a `Metrics` from a
parsed `ttf::Font` through `shape::measure_ltr`/`measure_rtl` (kerning, ligatures and Arabic
shaping in every number), `draw_runs_cpu` draws the runs with the CPU shaper, and
`atlas_for_runs` + `draw_runs_gpu` draw them as tinted atlas quads. The baseline sits 0.8 em below
the top of the em box, which is centred in the run's rect; LTR text is left-aligned at `Run.x`
and RTL text right-aligned at `Run.x + Run.w`, unless the run's `align` is `"center"`, which
centres the shaped advance in the run's rect. `gpu_clip_begin`/`gpu_clip_end` bracket a GPU draw
with the scroller's viewport.

## Presenting on Android

The canvas is the app's own; presenting it is `gfx` + the runtime's `ruu_gfx_*` entry points.
`ruu_gfx_blit_rect(x, y, w, h)` is the nearest-sampled scaled present, so an integer upscale is
pixel-exact, and `ruu_gfx_ready()` (also done lazily by blit and swap) reports the surface size.

A program that wants the other sampler writes `gfx::present_rect(x, y, w, h)` for the FILTERED
present or `gfx::present_rect_nearest(...)` for the nearest one. Same geometry, different filter: the
nearest present keeps a hard step at an edge, the filtered one ramps it, which is what keeps an
upscaled frame from looking like blocks. Both are wrappers over the runtime's
`ruu_gfx_blit_rect_filtered` seam, and tests/gfx_present_filter.test.js proves the difference in
pixels rather than by asserting that an argument was passed - a 4x4 two-colour canvas presented into
12x12, where the nearest present has no pixel between the two source colours and the filtered one
has a ramp that falls in red and rises in blue. It also builds a program that imports `gfx` and calls
`gfx::present_rect`, so "the engine has the function" and "a program can reach it" are the same
claim here rather than two.

The seam is per backend and the call is the same on all four. `engine/gpu/gfx.ruu` is
backend-neutral and routes both presents through `gfx_seam::blit_rect_filtered`, and each seam file
declares that one function in its own idiom: `ruu_gfx_blit_rect_filtered` as an extern "C" for the
host framebuffer (fb/shim_env.c) and the GLES surface an APK draws into (compiler/backend/llvm.js), and
`gfx_blit_rect_filtered` as an extern "js" for wasm and the web canvas, bound on `globalThis.ruuHost`
by compiler/backend/gfx_host.js. So a program that presents a filtered frame writes the same call and
gets the same picture on every target - which is what the parity gate in
tests/gfx_seam_parity.test.js measures rather than asserts.
Read `ruu_gfx_width()`/`ruu_gfx_height()` only after `ruu_gfx_ready()` has returned true: before
the surface exists they are 0, and a program that scaled by a size read too early drew at 1:1 in
the corner of the screen. See docs/ANDROID_PLATFORM.md.

## The rest of the API

- `kit`: `pad2(h, v)` for symmetric insets, and `Rect { x, y, w, h }` for a viewport or a clip.
- `kitscroll`: `max_offset(s)` (`content_h - viewport_h`, 0 when the content fits),
  `set_offset(s, px)` and `scroll_by(s, dy)` (both clamped), `is_flinging(s)`, `is_dragging(s)`,
  `in_viewport(s, x, y)`, and `shift(b, dx, dy)` to translate a subtree.
- `kitbutton`: `Style` (bg/fg for normal, pressed and disabled, plus `radius`; `default_style()`
  is 0x3366FF on white, 0x224399 pressed, 0x999999/0xCCCCCC disabled, radius 8) and
  `style(...)` to build one;
  `State` (the registered ids, styles, disabled flags, pressed and tapped ids, slop);
  `set_disabled(&mut st, id, bool)`, `is_disabled(&st, id)`, `pressed_id(&st)`.
- `kittext`: `codepoints(s)` decodes UTF-8 to code points, and `is_rtl(t)` is true when the text
  has a strong right-to-left letter: a code point in 1424-1983 (Hebrew, Arabic and the
  blocks between them), 1872-1919 (Arabic supplement) or 64336-65279 (the Arabic presentation
  forms). Those runs are drawn right-anchored through the RTL shaper.
- `kittext_gpu`: `layout_run(&font, &run, px)` gives one run's glyph layout as fixed-point
  `gid, x, y` triples, and `all_layouts(&font, &runs, px)` concatenates them, which is the `lay1`
  input `text_gpu::atlas_build` takes.

## Tests

`node --test tests/kit.test.js` (flexbox layout, theme and RTL), `tests/kit_nested.test.js` (hug
measured on the parent's axes), `tests/kitdraw.test.js` (card, shadow and image pixels),
`tests/kitwidgets.test.js` (scroll clamp/drag/slop/fling/hit, button states and clip, text metrics
and runs, clipped draw, the GPU adapter), `tests/kit_surface.test.js` (the host shim reports no
surface size until the surface is up). The host tests use the fixtures in `tests/kit/` and
`tests/kitdraw/`.

### Runtime font positioning

`shape.ruu` reads positioning from the loaded font's GPOS and GDEF tables through
`ttf::gpos_apply` / `ttf::gpos_place`. It selects `curs`, `kern`, `mark`, and `mkmk`
features from the Arabic default language system (then DFLT, then all feature
records if neither script exists). Supported lookups are SinglePos, PairPos,
CursivePos, MarkBasePos, MarkLigPos, MarkMarkPos, ChainContextPos in all three
of its formats, and extensions of these. A chained-context rule runs the
SinglePos and PairPos lookups it names.

A font without GPOS gets native hmtx advances only, with no GPOS positioning.
There is no generated-table positioning fallback. The old `mark_data.ruu` and
`kern_data.ruu` modules remain as diagnostic records, not a second source of
positions for the shaper. PairPos applies both placement and advance fields;
GDEF mark filtering sets are honoured when present. The focused regressions in
`tests/arabic_marksets.test.js` cover those rules, absent-GPOS behaviour, and
cursive parent-y attachment.

The embedded Amiri subset has GDEF version 1.2, with MarkGlyphSetsDef at header
`+12` (not `+8`, which is LigCaretList). Its four sets are: set 0, 2 glyphs;
set 1, 27 glyphs; set 2, 7 glyphs; set 3, 8 glyphs. GPOS lookups 27, 28, 29,
and 30 use those sets respectively. A missing MarkGlyphSetsDef means an absent
filter, not an empty filter that excludes every mark.

## Wrapping text

`kittext::wrap_lines(m, text, max_w)` breaks a string into lines that fit `max_w`, measured with
the same table the layout uses, so a line it produces is exactly as wide as the renderer draws it.
Words break at spaces; a single word wider than a line is broken between characters, because a
display name with no spaces in it must not run off the glass.

`kittext::wrap_leaf(b, m, max_w)` applies that to a text leaf: the leaf becomes a column with one
child per line, keeping its colour, alignment and padding. Layout and drawing then treat the lines
as ordinary boxes, so nothing else in the kit had to learn about wrapping.

```ruu
import kit;
import kittext;

fn wrapped(text: string, m: &kittext::Metrics) -> kit::Box {
  var p: kit::Box = kit::leaf(text, kit::fill(1), kit::hug());
  kittext::wrap_leaf(&mut p, m, 300);   // a 300dp measure
  return p;
}
```

The measurement is `kittext::measure`, cached per string, so a paragraph costs one measure per word.

## Colours

A colour is a 24-bit `0xRRGGBB` value in an `int64`: `kit::leaf("x", kit::hug(), kit::hug())` then
`b.fg = 0x49454F`. Write it as a hex literal. A literal in a parameter typed `int64` is accepted as
it stands and equals its decimal spelling, which `tests/kit_colour.ruu` pins; a hand-computed
decimal is how `0x21005D` became `2160733` and drew green instead of dark purple.

The value is 24 bits, not ARGB: `0xFF21005D` is a different number (it has an alpha byte in it) and
will not draw as `0x21005D`. Where a call takes alpha it takes it as a separate argument
(`gfx::rgba`).
