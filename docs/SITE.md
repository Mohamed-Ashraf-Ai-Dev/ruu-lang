# Sites in Ruu: `ruu site build` and the `ui` library

```text
ruu site build <project-dir> [--out=<dir>]      (default out: <project-dir>/dist)
```

`ruu site serve <project-dir> [--port=8080]` builds into a temp directory, serves it on
127.0.0.1 (404.html with status 404 for unknown paths), rebuilds when a project file or the
bundled `ui` library changes and reloads open pages. A failed rebuild shows the compiler error
on the page and keeps watching. If the port is busy a free one is chosen and logged (`--port=0`
asks for that). Watching covers the whole project tree (every directory is watched directly, so
it works on Linux and Termux too) except `node_modules`, `dist`, `out` and dot-directories.

Project layout (see `examples/site/shop`):

```text
site.json        optional: title, lang, description, entry, css [..], base, head, paths [..]
src/main.ruu     the program (entry; other .ruu files are imported from it)
assets/**        copied to <out>/assets/**   (list stylesheets in site.json "css")
public/**        copied to <out>/**          (favicon, robots.txt, ...)
```

Output: `index.html` and `<route>/index.html` for every static route the program declares,
`404.html` (the not-found page; static hosts serve it for unknown paths, and the program then
resolves dynamic routes like `/product/:id` in the browser; to prerender specific URLs of a
dynamic route, list them in site.json `"paths": ["/product/1", "/product/2"]`, one page each, with a
build warning if no route matches a listed path), and `assets/` with `app.mjs`
(the compiled program), `ruu-runtime.mjs`, `boot.js`, `web_host.js`, `site_host.js` plus yours.
Each page is real HTML with its content, title and meta tags: the build runs the program once
per route in node on a small fake DOM and serializes the result. In the browser the program
starts, rebuilds the page and takes over navigation (a re-render, not hydration).

Serve `<out>` from any static server over http(s). Opening it from `file://` does not run the
program (browsers refuse module scripts there); the prerendered HTML still shows.

## The `ui` module (compiler/stdruu/ui.ruu), `import ui;`

- Elements are `web::Node` values (the `web` library; every Node method works on what ui returns). `ui::el(parent, tag)`, `ui::h1/h2/h3/p/span/li/div/img`,
  `ui::attr/style/class/id`, node methods like `.on_click(|e| ..)`, `ui::css(text)`, `ui::title`,
  `ui::description`.
- Component = a function `fn(parent: web::Node, ...props) -> web::Node`; children = a closure `fn(web::Node)`.
- State: `let s = ui::state(0);` `s.get()` (subscribes), `s.peek()`, `s.set(v)`, `s.update(f)`.
  `ui::persisted(key, default)` keeps a string in localStorage. Dependencies are tracked
  automatically: anything that reads `s.get()` inside `ui::view`, `ui::bind_text`,
  `ui::text_of`, `ui::bind_attr/class/style`, `ui::show`, `ui::each` or `ui::effect` re-runs
  when `s` changes (batched per microtask). Effects created inside another are disposed when it re-runs.
- Lists: `ui::each(parent, State<Vec<T>>, |parent, item, index| ...)` (rebuilds the whole list on change).
- Forms: `ui::form(parent, on_submit)` (no page reload), `ui::field`, `ui::input(parent, kind,
  placeholder, State<string>)`, `ui::textarea`, `ui::checkbox`, `ui::select`, `ui::button`, `ui::submit_button`.
- Layout is real CSS: `ui::use_base_css()` adds flex/grid classes; `ui::row/col/card/container/grid/spacer`.
- Router: `ui::outlet(parent, routes, not_found)` with `ui::route("/user/:id", "Title", page)`;
  `ui::param("id")`, `ui::query("q")`, `ui::navigate(path)`, `ui::redirect`, `ui::back`, `ui::link`,
  `ui::nav_link` (adds class `active`). Links are real `<a href>`; plain clicks stay in the page.
- `ui::mount()` clears the prerendered content and returns the root.
- Helpers: `ui::get_json(url, done, failed)`, `ui::json_str/json_int/json_items`, `ui::debounce(ms, f)`,
  `ui::dark_mode(key)` / `ui::toggle_dark(key, state)`, `ui::bind_toggle`, `ui::persisted`.
- Needs the `web` library and its host (`web_host.js`); see docs/WEB.md. Fetch, timers, storage,
  shortcuts and media queries are `web::` calls. Examples: examples/site/shop, examples/site/webshop
  (the web library's shop rebuilt with ui; checked by tests/site/webshop.e2e.mjs).

Known limits: lists are not keyed; dynamic routes are prerendered only for the URLs listed in site.json `paths` (no automatic enumeration); interpolation holes in
Ruu strings cannot contain a quoted string literal (bind it to a `let` first).

## What is Ruu and what stays JS (reactivity and history)

Ruu, on both the js and wasm backends:
- `compiler/stdruu/reactive.ruu`: signals, effects with automatic dependency tracking,
  child effects and cleanups, the update queue and flush. State is module variables.
- In `ui.ruu`: `State`, the route signal, path normalisation, base directory, `navigate`/`redirect`
  (push/replace state, hash-mode fallback), back/forward (popstate), route params, `query`.
  They call the `web` library for location, history, popstate and scrolling.

Still JS (`compiler/backend/site_host.js`, 29 lines, plus `web_host.js` for everything in `web`):
- `rx_schedule` (a microtask), `rx_report` (error stream), `dom_base` (document.baseURI),
  `rt_declare` (records routes while prerendering). Styles and head meta (`ui::css`, `ui::meta`) are Ruu.
- The browser's own history, location and events, reached through `web`.

`ruu site build <dir> --wasm` ships the program as `app.wasm` (needs zig, see docs/BACKENDS.md);
the prerender still runs the js build. Effects that trap (an index out of range, say) are caught at the effect boundary (`rx_guard`):
the failure is reported on the console, the effect's state is restored and the rest of the queue
still runs. On wasm a caught trap restores the shadow stack (`__stack_pointer` is exported for
that) and the call-depth counter. A caught trap itself costs under 1 KB of wasm heap (measured by
`tests/site/trap_heap.e2e.mjs`). What does grow on wasm is the heap every page build uses: that is a real
leak in the wasm backend, not ordinary page garbage. Compiled Ruu frees plain strings and scalar `Vec` locals, but has no drop for `Vec<string>`, nested
values, struct fields, closure environments or most values passed to a function, so each rebuilt route keeps what it allocated (about 26 KB per lab page round of 3 navigations,
linear over 20,000 rounds; it was 28 KB before the Vec drop fixes). The 2 GiB wasm memory cap bounds it at tens of thousands of navigations on the lab; fixes for the other owned values are pending. Effect slots are reused after their
owner re-runs.

## Scrolling: a DOM-flow page scrolls, a canvas page does not

A page built out of `ui` elements is an ordinary document. It is as tall as its content, the browser
scrolls it, and nothing in the template sets a fixed height or `overflow: hidden` - so a page with
more content than the viewport is reachable by scrolling, by finger as well as by script.

Measured on `examples/site/shop` (front page, 1185 px of content), `document.scrollingElement`:

| viewport | scrollHeight | clientHeight | scrollTo(0,500) lands at |
|---|---|---|---|
| 320x568 | 1185 | 568 | 500 (max is 617) |
| 360x824 | 1185 | 824 | 361 (max is 361) |
| 412x915 | 1117 | 915 | 202 (max is 202) |

A twelve-step touch drag on the same page at 320x568 took `scrollY` from 0 to 513, and the
"Add to cart" buttons that were below the fold came up with it and took the tap. `shop/contact` at
320x568 is the same story: 697 px of document in a 568 px viewport, scrolling to exactly 129.

A canvas page is the opposite, by design. The program sizes its canvas to the viewport and draws
inside that box, so there is nothing below the fold and nothing to scroll: `examples/site/qaema` at
360x824 reports `scrollHeight` 825 on an 824 viewport - one pixel, the canvas's own baseline gap,
which its `setup_page` removes - with the canvas exactly the viewport and the add bar drawn against
the viewport's bottom edge. If a canvas page scrolls, the program is drawing outside its box; if a
canvas page's controls cannot be reached, the frame is bigger than the viewport it was drawn for.

So do not give a `ui` page a fixed height or `overflow: hidden` to make it "fit the phone". That is
exactly how a canvas app's add bar ended up below the bottom of a 320x568 screen: the frame was
360x800 and the body could not scroll, so the last 66 px of the page were a place no finger could
reach. A page that grows should be allowed to grow; a page that draws should measure the viewport it
is in.

## Keyed lists, canvases and charts inside pages

- `ui::each_keyed(parent, items, key, render)`: one row per key. A row is built once and kept
  (DOM, input text, focus, inner state and bindings) while its key stays in the list; new keys
  get rows, vanished keys lose theirs, order changes move rows. `render` sees the item as it was
  when the row was built, so changing fields belong in a `State` inside the item. Keys must be
  unique. Needs `reactive::root` / `drop_root` (rows are their own owners).
- `gl::start_in(parent, w, h, antialias)`: a WebGL canvas inside a `web::Node` (a page element),
  not at the top of `#ui`; it leaves the DOM with its page. It works on a ui site because
  web_host.js shares its node handles with gl_host.js (`host.$el`); do not mix it with
  ui_host.js's handle table. The site build ships and installs gl_host.js / js_host.js only for
  programs that use them. The prerender gives such a page "no WebGL" and the browser starts it.
  `gl::start(w, h, antialias)` (its canvas mounts at the top of the page through ui_create /
  ui_append) works on a site too: the build ships and installs ui_host.js for gl programs. In
  the prerender gl_create reports no WebGL, so the program takes its fallback branch there.
- The `canvas` library (the c2d_ 2D API) works on sites too: the build ships and installs
  ui_host.js / canvas_host.js for programs that use it, on top of the ui_host handle table the
  canvas host needs. While prerendering, a canvas has a no-op 2d context: setup and layout code
  runs, drawing calls do nothing and measurements are zero; the browser paints for real on load.
- `chartjs::canvas_in(parent, w, h)` (examples/js/chartjs.ruu): a canvas that shrinks to the
  container width with the same aspect ratio, so a 560 px chart is not clipped on a 390 px
  phone. `chartjs::fit_width`, `chartjs::chart_type(chart)` (the "bar"/"line" type from the
  config; `js::Value.kind()` is the JavaScript typeof, now also `type_of()`).
- Example and test: examples/site/lab, tests/site/lab.e2e.mjs.

## What a built canvas page ships: no prerendered canvas node

A canvas site ships NO `<canvas>` element in its prerendered page, and the page it opens carries exactly
one canvas - the one the runtime creates and mounts. The prerender DOM has no drawing context, so a
canvas node in it can only ever be blank, and shipping it put an empty box above the runtime's canvas,
pushed the app below the fold, and made the app's own `querySelector('canvas')` size the wrong element.

The canvas NODE goes, at any depth, and nothing else: a canvas nested in a wrapper is still a canvas
node, while the `h1` or paragraph that shares that wrapper is page content and stays. A `gl::start` site
follows the same rule - `ui_host.js` and `gl_host.js` ship, the page keeps its content, and the canvas
node goes - and a canvas program on the prerender sees a no-op 2d context and "no WebGL" so its setup
code runs without drawing.

THREE PLACES ENCODE THIS RULE, AND A CHANGE TO CANVAS SHIPPING HAS TO UPDATE THEM TOGETHER:
- `compiler/site/build.js`, the strip itself (`stripCanvas`, next to the comment that records why);
- `tests/site/fake_dom_canvas.test.js`, which asserts the built page has no canvas node and both hosts
  are installed in the right order;
- `tests/site_canvas_prerender.test.js`, the end-to-end build that asserts the page it opens is one
  canvas. This is the test that states the rule in words: a built canvas site ships no prerendered
  canvas, and the page it opens is one canvas.
