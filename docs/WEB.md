# `web`: the browser from Ruu

`import web;` gives a Ruu program the browser: DOM, events, timers, fetch, WebSocket, storage,
IndexedDB, history and a router, clipboard, files, downloads, media queries, audio. It is a
bundled Ruu module (`compiler/stdruu/web.ruu`) on top of a small fixed host
(`compiler/backend/web_host.js`). Build with
`ruu build app.ruu --backend=js --target=html --out=out` and open `out/program.html`
(history routing needs a server that answers every path with that file; hash routing and
everything else works from file://). Examples: `examples/web/notes.ruu` (app), `api_check.ruu`
(wide API exercise). Tests: `node tests/web/notes.e2e.mjs`, `node tests/web/api.e2e.mjs`
plus `misc.e2e.mjs` (hash router from file://, WebSocket close/error, observers, binary, shortcuts); headless Chrome, local server, no npm.

## Model

* A `Node` is a handle (int32) to a page element, text node, window, document, audio element.
  Same element, same handle. `web::root()` is the page's UI area, `document()`, `window()`,
  `body()`, `head()`. `query` returns `?Node`.
* Events: `node.on("click", |e: web::Event| { ... })` returns a `Listener` (`.remove()`).
  `on_opts` takes "capture;once;passive=0". `delegate(root, kind, selector, f)` handles
  descendants added later (`e.current()` is the matched element). An `Event` reads the event
  being handled, so it is valid only inside the handler: copy values out. Accessors:
  key, code, ctrl/shift/alt/meta, x/y/page_x/offset_x, button(s), pointer_id/type, delta_x/y,
  touch_*, changed_*, data, input_type, value, checked, target, current, prevent_default,
  stop_propagation, drag_data/set_drag_data/dropped_files, pasted_text.
* Asynchronous work takes a closure and reports `Result` values with stable codes:
  `web::network`, `web::timeout`, `web::http` (error_for_status), `web::storage`,
  `web::clipboard`, `web::file`, `web::audio`. A 404 or 500 is `Ok(response)` with `ok == false`,
  as with browser fetch.
* Text is text: `set_text` never parses markup. `set_html` sanitizes with an allow-list
  (script, style, iframe, object, svg, `on*` attributes, `style` attributes and non-http(s)/mailto/tel
  URLs are removed; `img` may use data:image/png|jpeg|gif|webp). `set_html_unsafe` is the raw
  innerHTML and is named that way on purpose. `escape_html(s)` for building markup yourself.

## API (functions in `web::`, methods on `Node`)

DOM: query, query_all, by_id, create, create_ns, text_node; Node: query, query_all, closest,
matches, tag, append, prepend, insert_before, replace_with, remove, clear, clone_node, parent,
children, first_child, next_sibling, prev_sibling, contains, release, set_text, text, set_html,
append_html, prepend_html, set_html_unsafe, html, attr/set_attr/has_attr/remove_attr, add_class,
remove_class, toggle_class, has_class, set_style/style/computed_style/remove_style,
set_data/data, value/set_value, checked/set_checked, disabled, focus, blur, click, select_text,
prop/prop_num/prop_bool and set_prop*, call/call_with (any method by name), x/y/width/height,
scroll_into_view, form_values, form_get, is_valid, validation_message, reset, files.

Events: on, on_opts, delegate, dispatch, Node.on/on_click/on_input/on_change/on_submit/on_key/on_opts.
Timers: set_timeout, set_interval, request_animation_frame (Timer.cancel), now, epoch_ms.
Fetch: request/get/post/post_json, with_header, with_body, with_opt (credentials, mode, cache,
redirect, timeout, binary), with_timeout, send; Response: status, ok, text, json, header,
error_for_status. WebSocket: ws_open, on_open/on_message/on_close/on_error, send, close, state.
Storage: local_storage, session_storage (get -> ?string, set -> bool, remove, clear, len, keys),
cookies, set_cookie. IndexedDB: idb_open, Db.put/get/delete/clear/count/keys (string keys and values).
Location and history: url, origin, pathname, search, hash, hostname, protocol, location_port,
push_state, replace_state, back, forward, history_go, navigate_away, reload, parse_query,
build_query, url_encode/url_decode. Router: router(), hash_router(), `.add("/users/:id", f)`,
`.not_found(f)`, `.start()`, navigate(path); Route: path, param, query_param.
Observers: on_visible (IntersectionObserver), on_resize, on_change_of (MutationObserver, subtree); Observer.stop.
Binary: Request.as_binary + Response.bytes, Request.with_base64_body, blob_url/revoke_url.
Shortcuts: shortcut("mod+k", f).
Window and device: width, height, scroll_x/y, scroll_to, pixel_ratio, title/set_title, referrer,
visibility, user_agent, language, is_online, alert, confirm, prompt, log/console,
media_matches, on_media. Clipboard: clipboard_write/read. Files: File.name/size/mime/read_text/
read_base64, download_text, download_base64. Audio: audio(url) (play, pause, set_volume, seek, time,
duration, ...), tone. Page shell: fullpage().

## The viewport: `web::width()` and `web::height()`

These two are the page's viewport in CSS pixels - the same units every drawing call and every
pointer coordinate is in, so a layout computed from them lands where a finger does. `web::width()`
reads `innerWidth` and `web::height()` reads `innerHeight`; there is no other name for them, and
`pixel_ratio()` next to them is the device-pixel ratio, not the size.

A program that draws on a canvas sizes it from the viewport at startup and again on every resize,
because a phone is not one size and a browser's own toolbar changes the height while the page is
open:

```ruu check
import canvas;
import web;

var W: float64 = web::width();
var H: float64 = web::height();
var g_cv: int32 = 0;

fn draw() {
  canvas::set_fill(g_cv, "#1C5C3C");
  canvas::fill_rect(g_cv, 0.0, 0.0, W, H);
}

fn layout() {
  W = web::width();
  H = web::height();
  canvas::resize(g_cv, W as int32, H as int32);
  draw();
}

fn main() {
  g_cv = canvas::create(W as int32, H as int32);
  canvas::mount(g_cv);
  layout();
  let _resize = web::on(web::window(), "resize", |e: web::Event| { layout(); });
}
```

Do not lay out from a constant. A 360x800 frame with the body unable to scroll puts a bottom bar
below the bottom of a 320x568 screen, where a finger cannot reach it.

**While prerendering, the window is a fake one that reports 1024x768.** `ruu site build` runs a
route's setup in a DOM with no browser behind it, so `web::width()` and `web::height()` return
1024 and 768 there, not the phone the page will open on. That is why the rule is to read the
viewport in setup *and* in the resize handler, and never to bake a coordinate computed during
prerender into the HTML as a constant: a position computed at 1024x768 is wrong on every phone
until something re-runs it. `examples/site/qaema` shows the difference - it re-places its input in
`main()` at the real viewport, so the field sits at y 773 on a 360x824 screen and y 517 on a
320x568 one, from the same source.

## A canvas as a web node: `canvas::node(c)`

A canvas handle and a web node handle are two tables. A program that holds a canvas from
`canvas::create` can reach that exact element through `web::` with `canvas::node(c)`, and should:
`web::query("canvas")` answers the first canvas on the page whatever canvas the program meant, so on
a page with two canvases it silently styles the wrong one.

```ruu check
import canvas;
import web;

fn main() {
  let c2 = canvas::create(200, 120);
  canvas::mount(c2);
  let n = canvas::node(c2);
  n.set_style("border", "6px solid #000");
}
```

`examples/web/two_canvas.ruu` is the fixture: two canvases, each marked through its own handle, plus
the selector call that lands on the first one only. On a page with a canvas but no web host the call
stops with a located error naming it, rather than handing back a handle to nothing.

## Host contract (what a port must provide)

The host functions are the `extern "js" fn web_*` declarations at the top of `web.ruu`; the
implementation is `installWebHost(host, doc, win)` in `web_host.js`. Types are limited to what
extern allows today: bool, string, int32, float64, unit; callbacks `fn()` and `fn(string)`.

* Handles: 0 `#ui`, 1 document, 2 window, 3 body, 4 head, -1 none; `web_release(h)` forgets one.
* Listeners: `web_on(h, type, opts, cb: fn(string))` calls `cb(type)` with the event current;
  `web_ev_str/num/bool(name)` read a whitelisted property of it, `web_ev_target/current` return
  handles, `web_ev_prevent/stop`, touch and dataTransfer/clipboard accessors.
* Async results: the host stores a slot and calls `cb(slot_id_as_string)`; Ruu reads it with
  `web_slot_ok/text/err/num/field` and frees it. Used by fetch, file reads, IndexedDB, clipboard, audio.
* Misuse by the program (a handle that does not exist, a method that is not there, writing
  innerHTML by name) writes `error: web: ...` to the page's error output and traps with a
  location. Failures that happen in normal use (quota, no permission, no network) are values.
* Porting to the wasm backend: nothing in `web.ruu` is JS specific; it needs the same extern
  functions as wasm imports with string and callback support. When that mechanism lands the
  host functions move over unchanged.

## Not covered yet

Interpreter (`ruu run`) and native/wasm backends; Blob/ArrayBuffer binary I/O other than base64 text (bytes cross the host as base64);
IndexedDB indexes and cursors; Service Workers; Web Workers; arbitrary JavaScript calls (that is the `js` library). Callbacks with more than a
string argument arrive with the interop work.
