# Web test harness

Headless Chrome driven from plain node, no packages. It builds Ruu web artifacts with the
real CLI, opens them in a real browser, drives them with real mouse/touch/keyboard input,
and asserts on the DOM, the canvas pixels, screenshots, console errors and failed requests.

Everything here is additive: `tools/webharness/` and `tests/*.mjs` inside it. Nothing in
`compiler/` or `tests/` is modified, so patches from other workstreams rebase cleanly.

## Requirements

- `google-chrome` (or `chromium`) on the PATH. Without one the runner exits 2 and says so.
- `zig` for `--backend=wasm` / `--backend=llvm` builds. `compiler/backend/llvm.js` looks for
  it at `$RUU_ZIG`, on the PATH, then `/tmp/tc/zig-x86_64-linux-0.17.1/zig`. The official
  0.17.1 release tarball from ziglang.org unpacks to exactly that path.

## Run it

    node tools/webharness/runner.mjs                  # every suite
    node tools/webharness/runner.mjs ui wasm          # suites whose name or file matches
    node tools/webharness/runner.mjs --filter dot     # tests whose name matches
    node tools/webharness/runner.mjs --list           # list suites and tests
    node tools/webharness/runner.mjs --json out.json  # machine-readable report
    RUU_WEB_KEEP=1 node tools/webharness/runner.mjs   # keep screenshots of passing tests

Screenshots and `report.json` land in `tools/webharness/artifacts/<timestamp>/`.

## Add a test

Drop a file in `tools/webharness/tests/`. It exports a `name` and a `tests` array:

```js
export const name = 'my area';
export const tests = [{
  name: 'the button draws a dot',
  async fn({ page, build, shot }) {
    await page.goto(build('examples/ui/ui_demo.ruu'));
    await page.waitForText('#status', 'exit code');
    await page.click('#ui button:nth-of-type(1)');
    await shot(await page.screenshot({ selector: '#ui' }), 'after-tap');
  },
}];
```

`build(file, { backend = 'js', target = 'html' })` runs `ruu build` and returns the
`file://` URL of `program.html`; results are cached per file/backend/target. `ruu(args)` runs
the CLI and gives `{status, stdout, stderr}` for CLI-level assertions.

Flags on a test:

- `xfail: 'ID: what is wrong'` marks a known defect. The runner prints XFAIL when it fails
  as expected, and XPASS when it starts passing, which means the defect is fixed and the flag
  should come off. This is how `tools/webharness/tests/defects.mjs` tracks the open bugs.
- `skip: 'reason'` skips it.

## Page API (`tools/webharness/driver.mjs`)

- `goto(url)` waits for the load event; `waitFor(expr)`, `waitForText(sel, text)`.
- `click(sel, {dx, dy})`, `clickAt(x, y)`, `clickText(sel, text)`, `touch(sel)`, `drag`,
  `type(sel, text)`, `key('Enter')`, `scroll(sel, dy)`. All of these are real input events
  through the DevTools protocol, not `element.click()`.
- `ev(expr)` evaluates in the page and returns a value; `text(sel)`, `html(sel)`, `count(sel)`.
- `screenshot({selector, fullPage})` returns decoded pixels `{width, height, data}` (RGBA);
  `shot(path, opts)` writes a PNG. `png.mjs` has `at`, `compare`, `diffImage`, `aHash` for
  pixel assertions, decode and encode in plain node.
- `canvasPixel(sel, x, y)`, `canvasStats(sel)` (lit pixel count, hash, top colours) and
  `canvasDataUrl(sel)` read the live canvas rather than the screenshot.
- `route(pattern, {file | body, contentType})` serves a local body for matching requests (for
  a vendored library or a stubbed API); `offline()` / `online()` flip the network.
- `setViewport({width, height, dpr})`.
- `health()` is `{errors, consoleErrors, consoleWarnings, logErrors, requestFailures, dialogs,
  crashes}`. The runner fails a passing test if `errors` or `crashes` is non-empty.

`tools/webharness/screenshots.mjs <file.ruu> [--backend=wasm] [--full] [--element=#ui]
[--out=dir]` renders any program to a screenshot for eyeballing, with no assertions.

## Limits of the harness

- One Chrome process per runner run, one tab per test, sequential. Parallel tabs fight over
  the CPU on this machine and make pixel timing flaky.
- `file://` pages only. The html target is one self-contained file, so no server is needed;
  `fetch()` to a real origin will fail, which is why `route()` exists.
- A device pixel ratio of 2 by default, matching a phone.
