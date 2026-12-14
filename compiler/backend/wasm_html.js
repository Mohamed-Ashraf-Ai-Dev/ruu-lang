// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A self-contained HTML page that runs a wasm32-wasi program built by the wasm backend.
// The module is embedded as base64; a small WASI shim in the page wires stdout and stderr
// to an output box (stderr in red), stdin to the Input box and argv to the Arguments box.
// Every Run makes a fresh instance. No network, no server: open the file in a browser.

const PAGE_HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ruu program (wasm)</title>
<style>
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0; padding: 12px; background: #fafafa; color: #111; }
  h1 { font-size: 18px; margin: 0 0 8px; }
  label { display: block; font-weight: 600; margin: 10px 0 4px; }
  textarea, input[type=text] { width: 100%; box-sizing: border-box; font: 14px ui-monospace, Menlo, monospace; padding: 6px; border: 1px solid #bbb; border-radius: 6px; }
  textarea { min-height: 6em; }
  button { font: inherit; padding: 10px 22px; margin: 12px 0; border: 0; border-radius: 8px; background: #1a56db; color: #fff; }
  button:disabled { background: #888; }
  #out { white-space: pre-wrap; word-break: break-word; font: 14px ui-monospace, Menlo, monospace; background: #fff; border: 1px solid #bbb; border-radius: 6px; padding: 8px; min-height: 6em; margin: 0; }
  #out .err { color: #c00; }
  #screen { display: block; width: 100%; max-width: 640px; margin: 8px 0; background: #000; box-shadow: 0 0 0 1px #bbb; touch-action: none; user-select: none; -webkit-user-select: none; }
  #screen[hidden] { display: none; }
  body.app h1, body.app label, body.app #args, body.app #input, body.app #run, body.app #status, body.app #out:empty { display: none; }
  #ui:empty { display: none; }
  body.web { max-width: 48rem; margin-inline: auto; }
  body.web h1, body.web label, body.web #args, body.web #input, body.web #status, body.web #out:empty { display: none; }
  #status { font: 14px ui-monospace, Menlo, monospace; margin-top: 6px; }
</style>
</head>
<body>
<h1>Ruu program (wasm)</h1>
<label for="args">Arguments</label>
<input type="text" id="args" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="space separated; use quotes for spaces">
<label for="input">Input (stdin)</label>
<textarea id="input" spellcheck="false"></textarea>
<button id="run">Run</button>
<canvas id="screen" hidden></canvas>
<div id="ui"></div>
<label>Output</label>
<pre id="out"></pre>
<div id="status"></div>
<script>
"use strict";
// BOOT RECORD. A page whose program never runs used to dump an empty output box, and the test that
// reads it could only say "no output" - which is the same sentence for a module that failed to
// compile, one that failed to instantiate, and one that ran and printed nothing. Those are three
// different defects with three different fixes. So the page records how far it got, keeps the record
// on the body as data-boot, and writes it into the output box when the box would otherwise be empty.
const BOOT = [];
function boot(stage, detail) {
  BOOT.push(detail === undefined ? stage : stage + ": " + detail);
  try { document.body.dataset.boot = BOOT.join(" | "); } catch (e) { /* body may not exist yet */ }
}
// An uncaught fault is reported where a reader looks first: the output box. data-boot alone is not
// enough, because the thing that reads the page for a verdict reads the box, and a page that throws
// before its first write used to hand it an empty string to report on.
function fail(kind, msg) {
  boot(kind, msg);
  try {
    const o = document.getElementById("out");
    if (o && !o.textContent) o.textContent = kind + ": " + msg + "\\n" + "boot record: " + BOOT.join(" | ") + "\\n";
  } catch (e) { /* nothing to write to */ }
}
boot("script-start");
// Not every host that runs this script has a window: the --target=html test runs the page's script
// in a Node vm context that provides document but not window, and a page script that assumes one
// fails there with "window is not defined".
const on = (globalThis && typeof globalThis.addEventListener === "function") ? globalThis : null;
if (on) {
  on.addEventListener("error", (e) => {
    fail("window-error", (e && (e.message || (e.error && e.error.message))) || String(e));
  });
  on.addEventListener("unhandledrejection", (e) => {
    const r = e && e.reason;
    fail("unhandled-rejection", (r && r.message) || String(r));
  });
}
const WASM_B64 = "`;

const PAGE_TAIL = `";
const $ = (id) => document.getElementById(id);
/*__HOST__*/

function wasmBytes() {
  const bin = atob(WASM_B64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

// Split a command line into arguments: whitespace separates, single or double quotes group.
function splitArgs(s) {
  const out = [];
  let cur = "", has = false, q = null;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { q = ch; has = true; }
    else if (/\\s/.test(ch)) { if (has || cur) out.push(cur); cur = ""; has = false; }
    else cur += ch;
  }
  if (has || cur) out.push(cur);
  return out;
}

class ProcExit { constructor(code) { this.code = code; } }

const ERRNO = { SUCCESS: 0, BADF: 8, NOSYS: 52, NOTSUP: 58 };

function makeWasi(getMem, argv, stdinBytes, emit) {
  const enc = new TextEncoder();
  let stdinPos = 0;
  const decoders = { 1: new TextDecoder("utf-8"), 2: new TextDecoder("utf-8") };
  const view = () => new DataView(getMem().buffer);
  const u8 = () => new Uint8Array(getMem().buffer);
  const argBytes = argv.map((a) => enc.encode(a + "\\0"));
  const fns = {
    args_sizes_get(argcPtr, sizePtr) {
      const v = view();
      v.setUint32(argcPtr, argBytes.length, true);
      v.setUint32(sizePtr, argBytes.reduce((n, b) => n + b.length, 0), true);
      return ERRNO.SUCCESS;
    },
    args_get(argvPtr, bufPtr) {
      const v = view(), m = u8();
      let p = bufPtr;
      argBytes.forEach((b, i) => { v.setUint32(argvPtr + 4 * i, p, true); m.set(b, p); p += b.length; });
      return ERRNO.SUCCESS;
    },
    environ_sizes_get(cPtr, sPtr) { const v = view(); v.setUint32(cPtr, 0, true); v.setUint32(sPtr, 0, true); return ERRNO.SUCCESS; },
    environ_get() { return ERRNO.SUCCESS; },
    clock_res_get(id, resPtr) { view().setBigUint64(resPtr, 1000000n, true); return ERRNO.SUCCESS; },
    clock_time_get(id, prec, outPtr) {
      const ns = id === 0 ? BigInt(Date.now()) * 1000000n : BigInt(Math.round(performance.now() * 1e6));
      view().setBigUint64(outPtr, ns, true);
      return ERRNO.SUCCESS;
    },
    random_get(ptr, len) {
      const m = u8();
      for (let off = 0; off < len; off += 65536) crypto.getRandomValues(m.subarray(ptr + off, ptr + Math.min(len, off + 65536)));
      return ERRNO.SUCCESS;
    },
    fd_fdstat_get(fd, outPtr) {
      if (fd > 2) return ERRNO.BADF;
      const v = view();
      v.setUint8(outPtr, 2, true); // character device
      v.setUint16(outPtr + 2, 0, true);
      v.setBigUint64(outPtr + 8, fd === 0 ? 2n : 64n, true); // rights: fd_read for stdin, fd_write for stdout/stderr
      v.setBigUint64(outPtr + 16, 0n, true);
      return ERRNO.SUCCESS;
    },
    fd_write(fd, iovs, iovsLen, nwrittenPtr) {
      if (fd !== 1 && fd !== 2) return ERRNO.BADF;
      const v = view(), m = u8();
      let total = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = v.getUint32(iovs + 8 * i, true), len = v.getUint32(iovs + 8 * i + 4, true);
        const text = decoders[fd].decode(m.subarray(ptr, ptr + len), { stream: true });
        if (text) emit(fd, text);
        total += len;
      }
      v.setUint32(nwrittenPtr, total, true);
      return ERRNO.SUCCESS;
    },
    fd_read(fd, iovs, iovsLen, nreadPtr) {
      if (fd !== 0) return ERRNO.BADF;
      const v = view(), m = u8();
      let total = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = v.getUint32(iovs + 8 * i, true), len = v.getUint32(iovs + 8 * i + 4, true);
        const n = Math.min(len, stdinBytes.length - stdinPos);
        m.set(stdinBytes.subarray(stdinPos, stdinPos + n), ptr);
        stdinPos += n;
        total += n;
        if (n < len) break;
      }
      v.setUint32(nreadPtr, total, true);
      return ERRNO.SUCCESS;
    },
    fd_seek(fd) { return fd <= 2 ? 70 : ERRNO.BADF; }, // ESPIPE for the std streams
    fd_close(fd) { return fd <= 2 ? ERRNO.SUCCESS : ERRNO.BADF; },
    fd_prestat_get() { return ERRNO.BADF; }, // no preopened directories: the page has no file system
    fd_prestat_dir_name() { return ERRNO.BADF; },
    proc_exit(code) { throw new ProcExit(code); },
    sched_yield() { return ERRNO.SUCCESS; },
  };
  return fns;
}

// A program with export fn is a reactor: initialize, run main once (ruu_main), then keep
// the instance alive. The page draws the framebuffer to the canvas, calls the exported
// frame(ms) every animation frame if there is one, and forwards pointer and key events to
// pointer_down/pointer_move/pointer_up(x, y) and key_down(code) when they are exported.
// Coordinates are framebuffer pixels. All drawing logic lives in the wasm; the page only
// copies the pixels to the canvas.
let generation = 0;
let teardown = null;
function runReactor(instance, emit) {
  if (teardown) teardown();
  const me = ++generation;
  const ex = instance.exports;
  const canvas = $("screen");
  let code = 0, dead = false;
  const guard = (fn, ...args) => {
    if (dead) return undefined;
    try { return fn(...args); }
    catch (e) {
      dead = true;
      if (e instanceof ProcExit) emit(2, "exit " + e.code + "\\n");
      else if (e instanceof WebAssembly.RuntimeError) emit(2, "trap: " + e.message + "\\n");
      else emit(2, "error: " + (e && e.message ? e.message : e) + "\\n");
      return undefined;
    }
  };
  if (ex._initialize) guard(ex._initialize);
  const main = guard(ex.ruu_main);
  if (main !== undefined) code = main;
  if (dead) code = 134;
  // The size and the pointer are the PRESENTED surface's, read again on every frame: a program may
  // call fb_init with a new size at any time, may present a different surface at any time, and one
  // that first calls either from frame() has nothing when main returns. The surface the program
  // draws into is a different one now that the framebuffer is a table, so the page never assumes
  // they are the same buffer.
  const size = () => [dead || !ex.ruu_fb_presented_width ? 0 : ex.ruu_fb_presented_width(), dead || !ex.ruu_fb_presented_height ? 0 : ex.ruu_fb_presented_height()];
  let [w, h] = size();
  if ((w > 0 && h > 0) || typeof ex.frame === "function") {
    const ctx = canvas.getContext("2d");
    let dirty = true;
    // Resolution. A program that exports resize(width_px, height_px) is told the screen area in
    // device pixels (on start and whenever the window or the pixel ratio changes) and draws a
    // framebuffer of exactly that size with wasm::fb_init: the canvas then has one framebuffer
    // pixel per device pixel. A program without it keeps its own framebuffer size and the page
    // scales it to the screen area: the canvas backing store is the area in device pixels
    // (not the framebuffer size), so the scaled picture is drawn once, at screen resolution.
    const native = typeof ex.resize === "function";
    const off = document.createElement("canvas");
    const dpr = () => window.devicePixelRatio || 1;
    const area = () => {
      const cs = getComputedStyle(canvas.parentElement);
      const cssW = Math.max(1, canvas.parentElement.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
      const cssH = Math.max(1, window.innerHeight - 24);
      return [Math.round(cssW * dpr()), Math.round(cssH * dpr())];
    };
    let lastArea = "";
    const tellApp = () => {
      if (!native) return;
      const [aw, ah] = area();
      const key = aw + "x" + ah;
      if (key === lastArea) return;
      lastArea = key;
      guard(ex.resize, aw, ah);
      dirty = true;
    };
    let bw = 0, bh = 0;
    const fit = () => {
      [w, h] = size();
      if (w > 0 && h > 0) {
        canvas.hidden = false;
        if (native) {
          canvas.style.maxWidth = "none";
          canvas.style.width = (w / dpr()) + "px";
          canvas.style.height = (h / dpr()) + "px";
          bw = w; bh = h;
        } else {
          canvas.style.aspectRatio = w + " / " + h;
          const cssW = canvas.getBoundingClientRect().width;
          bw = Math.max(1, Math.round(cssW * dpr()));
          bh = Math.max(1, Math.round(bw * h / w));
        }
        // The program's own framebuffer size, for tools and tests: the canvas itself is screen sized.
        canvas.dataset.fbWidth = String(w); canvas.dataset.fbHeight = String(h);
        if (canvas.width !== bw) { canvas.width = bw; dirty = true; }
        if (canvas.height !== bh) { canvas.height = bh; dirty = true; }
      } else canvas.hidden = true;
    };
    const draw = () => {
      fit();
      if (!(w > 0 && h > 0)) return;
      const ptr = ex.ruu_fb_presented_ptr();
      if (ptr + w * h * 4 > ex.memory.buffer.byteLength) throw new Error("the framebuffer lies outside the program's memory");
      const px = new Uint8ClampedArray(ex.memory.buffer.slice(ptr, ptr + w * h * 4));
      const img = new ImageData(px, w, h);
      // canvas.$fb is the exact framebuffer as a canvas (the screen canvas itself when they match).
      if (bw === w && bh === h) { ctx.putImageData(img, 0, 0); canvas.$fb = canvas; return; }
      if (off.width !== w) off.width = w;
      if (off.height !== h) off.height = h;
      off.getContext("2d").putImageData(img, 0, 0);
      canvas.$fb = off;
      // Whole-number scale keeps hard edges; any other scale is smoothed so pixels are not uneven.
      ctx.imageSmoothingEnabled = bw % w !== 0 || bh % h !== 0;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, bw, bh);
      ctx.drawImage(off, 0, 0, bw, bh);
    };
    const onResize = () => { tellApp(); dirty = true; };
    window.addEventListener("resize", onResize);
    tellApp();
    [w, h] = size();
    const pos = (ev) => {
      const r = canvas.getBoundingClientRect();
      if (!(w > 0 && h > 0)) return [0, 0];
      return [Math.floor((ev.clientX - r.left) * w / r.width), Math.floor((ev.clientY - r.top) * h / r.height)];
    };
    let down = false;
    const call = (name, ...args) => { if (typeof ex[name] === "function") { guard(ex[name], ...args); dirty = true; } };
    const onDown = (ev) => { down = true; try { canvas.setPointerCapture(ev.pointerId); } catch (e) {} const [x, y] = pos(ev); call("pointer_down", x, y); ev.preventDefault(); };
    const onMove = (ev) => { if (ev.pointerType !== "mouse" && !down) return; const [x, y] = pos(ev); call("pointer_move", x, y); };
    const onUp = (ev) => { down = false; const [x, y] = pos(ev); call("pointer_up", x, y); };
    // The app owns the keyboard while it runs: keys that scroll the page (arrows, space, page
    // up/down, home/end) go to the app only. Typing in a form field and shortcuts (ctrl, alt,
    // meta) are left alone.
    const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " ", "PageUp", "PageDown", "Home", "End"]);
    const onKey = (ev) => {
      const t = ev.target, editable = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (!editable && !ev.ctrlKey && !ev.altKey && !ev.metaKey && SCROLL_KEYS.has(ev.key)) ev.preventDefault();
      call("key_down", ev.keyCode | 0);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    const tick = (t) => {
      if (me !== generation || dead) return;
      if (typeof ex.frame === "function") { guard(ex.frame, Math.floor(t) | 0); dirty = true; }
      if (dirty && !dead) {
        // A failed draw is shown, not swallowed: an exception in a frame callback stops the loop silently.
        try { draw(); dirty = false; }
        catch (e) { dead = true; emit(2, "draw error: " + (e && e.message ? e.message : e) + "\\n"); return; }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    teardown = () => {
      generation++;
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  } else {
    canvas.hidden = true;
    teardown = null;
  }
  return code;
}

let lastHost = null;
// One run at a time, the same shape the js page has (html.js run()): a second click while a run is
// in flight is refused, not interleaved. Two live instances shared one #ui, so a click could land on
// the previous instance's button and update a node that was no longer in the document.
let running = false;
async function runOnce() {
  if (running) return;
  running = true;
  boot("run-start");
  // A page that is still compiling must not look like a page that is ready: the marker is cleared
  // here and set again only after the program has run.
  delete document.body.dataset.ready;
  const out = $("out"), status = $("status"), btn = $("run");
  out.textContent = "";
  status.textContent = "";
  btn.disabled = true;
  const argv = ["program", ...splitArgs($("args").value)];
  const stdinBytes = new TextEncoder().encode($("input").value);
  let emitted = 0;
  const emit = (fd, text) => {
    emitted += (text ? text.length : 0);
    if (fd === 2) { const s = document.createElement("span"); s.className = "err"; s.textContent = text; out.appendChild(s); }
    else out.appendChild(document.createTextNode(text));
  };
  let code = 0;
  try {
    // The bytes were already compiled to decide whether to auto-start. Reuse that module: compiling
    // the same bytes twice put a second off-thread suspension in the run path, and that is exactly
    // where the boot record caught a page suspended with nothing written. A fresh instance per run
    // comes from instantiate(), not from compiling again, so this costs no state isolation.
    boot(cachedModule ? "module-reused" : "module-recompiled");
    const module = cachedModule ?? await WebAssembly.compile(wasmBytes());
    let memory = null;
    const real = makeWasi(() => memory, argv, stdinBytes, emit);
    // Any import the shim does not know answers "not implemented" instead of failing to link.
    const wasi = {};
    for (const imp of WebAssembly.Module.imports(module)) {
      if (imp.module === "wasi_snapshot_preview1" && imp.kind === "function") wasi[imp.name] = real[imp.name] ?? (() => ERRNO.NOSYS);
    }
    const imports = { wasi_snapshot_preview1: wasi };
    let instance;
    if (WASM_IMPORTS.length) {
      // Restart: stop the previous run's animation loops and listeners, or they keep drawing next to the new one.
      if (lastHost && lastHost.gl_stop) lastHost.gl_stop();
      if (lastHost && lastHost.c2d_stop) lastHost.c2d_stop();
      if (lastHost && lastHost.gl_dispose) lastHost.gl_dispose();
      if (lastHost && lastHost.web_dispose) lastHost.web_dispose();
      $("ui").textContent = "";
      const host = { out: (s) => emit(1, s), err: (s) => emit(2, s), exit: () => {}, args: [], env: {}, stdin: "" };
      installUiHost(host, document);
      installCanvasHost(host, document);
      installJsHost(host, document);
      installWebHost(host, document, window);
      installGlHost(host, document);
      lastHost = host;
      imports.ruu = ruuWasmImports(WASM_IMPORTS, host, () => instance.exports);
    }
    instance = await WebAssembly.instantiate(module, imports);
    boot("instantiated");
    memory = instance.exports.memory;
    if (instance.exports._start) {
      boot("start");
      try { instance.exports._start(); }
      catch (e) {
        if (e instanceof ProcExit) code = e.code;
        else if (e instanceof WebAssembly.RuntimeError) { emit(2, "trap: " + e.message + "\\n"); code = 134; }
        else throw e;
      }
    } else {
      code = runReactor(instance, emit);
    }
  } catch (e) {
    emit(2, "error: " + (e && e.message ? e.message : e) + "\\n");
    code = 1;
  }
  status.textContent = "exit code " + code;
  boot("run-finished", "exit " + code);
  const bootFinished = code === 0;
  // An empty box means one of three things, and only two of them are worth writing into it:
  //   - the program finished cleanly and printed nothing (a canvas app that only draws), which is
  //     normal and must leave the box empty, because tests that read the box assert on emptiness;
  //   - the run never finished, which is the case this record exists for;
  //   - emit() delivered bytes that did not reach the box, which is output lost on the way and is
  //     a different defect from printing nothing.
  // The count is what tells the first case from the third: the record alone cannot.
  if (!out.textContent) {
    if (emitted > 0) {
      out.textContent = "output was lost: " + emitted + " chars emitted, box empty; boot record: " + BOOT.join(" | ") + "\\n";
    } else if (code !== 0 || !bootFinished) {
      out.textContent = "no program output; boot record: " + BOOT.join(" | ") + "\\n";
    }
  }
  btn.disabled = false;
  running = false;
  // Ready means the program has run and the page it built is in the document. A test that drives
  // the app waits for this instead of clicking Run.
  document.body.dataset.ready = "1";
}

$("run").addEventListener("click", runOnce);
// A program with exports is an app, not a script: start it as soon as the page opens.
let cachedModule = null;
boot("compile-start");
WebAssembly.compile(wasmBytes()).then((m) => {
  cachedModule = m;
  boot("compiled");
  if (WASM_IMPORTS.length) document.body.classList.add("web");
  if (WebAssembly.Module.exports(m).some((e) => e.name === "ruu_main")) { document.body.classList.add("app"); runOnce(); }
}).catch((e) => {
  boot("compile-failed", (e && e.message) || String(e));
  const out = $("out");
  out.textContent = "the wasm module did not compile: " + ((e && e.message) || String(e)) + "\\n" +
    "boot record: " + BOOT.join(" | ") + "\\n";
});
</script>
</body>
</html>
`;

import { installUiHost } from './ui_host.js';
import { installCanvasHost } from './canvas_host.js';
import { installJsHost } from './js_host.js';
import { installWebHost } from './web_host.js';
import { installGlHost } from './gl_host.js';
import { ruuWasmImports } from './wasm_host.js';

// imports: the extern manifest of a program with extern "js" functions ([] otherwise). Such a
// page embeds the same host functions the js html page uses and wires them as wasm imports.
export function wasmHtml(wasmBytes, imports = []) {
  const host = imports.length
    ? `const WASM_IMPORTS = ${JSON.stringify(imports)};\n${ruuWasmImports.toString()}\n${installUiHost.toString()}\n${installCanvasHost.toString()}\n${installJsHost.toString()}\n${installWebHost.toString()}\n${installGlHost.toString()}\n`
    : 'const WASM_IMPORTS = [];\n';
  const tail = PAGE_TAIL.replace('/*__HOST__*/\n', () => host.replace(/<\/script/gi, '<\\/script'));
  return PAGE_HEAD + Buffer.from(wasmBytes).toString('base64') + tail;
}
