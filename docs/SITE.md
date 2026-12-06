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
