// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The one-file html build of the js backend: `ruu build file.ruu --target=html` writes a
// single program.html that runs in any browser, from a phone or from file://.
//
// The page embeds the generated program and the runtime as text. Run turns each into a
// module through a blob URL, so every run starts from a fresh runtime. The runtime talks to
// the page through globalThis.ruuHost: print and eprint go to the output box, stdin is the
// input box, os::args is the arguments box, and the exit code shows under the output. There
// is no filesystem in a browser (fs:: calls fail with `fs::unsupported`), and the crypto
// primitives that need Web Crypto's async API fail with `crypto::unsupported`; see
// docs/BACKENDS.md for the list that does work.

// JSON for a script block: "<" is escaped so "</script>" and "<!--" inside the text cannot
// end the block, and U+2028/2029 are escaped for old engines.
const embed = (text) => JSON.stringify(text)
  .replace(/</g, '\\u003c')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

import { installUiHost } from './ui_host.js';
import { installCanvasHost } from './canvas_host.js';
import { installJsHost } from './js_host.js';
import { installWebHost } from './web_host.js';
import { installGlHost } from './gl_host.js';

export function htmlPage({ title, program, runtime }) {
  const name = escapeHtml(title);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} - Ruu</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0; padding: 12px; max-width: 48rem; margin-inline: auto; }
  h1 { font-size: 1.1rem; margin: 0 0 8px; }
  label { display: block; font-size: .85rem; margin: 10px 0 2px; opacity: .8; }
  textarea, input[type=text] { width: 100%; box-sizing: border-box; font: 15px ui-monospace, Menlo, Consolas, monospace; padding: 6px; }
  textarea { min-height: 4.5rem; }
  button { font-size: 1rem; padding: 10px 22px; margin: 12px 0; }
  pre { white-space: pre-wrap; word-break: break-word; font: 14px/1.35 ui-monospace, Menlo, Consolas, monospace; border: 1px solid #8884; padding: 8px; min-height: 6rem; margin: 0; }
  .err { color: #c0392b; }
  #ui { margin: 8px 0; }
  #ui:empty { display: none; }
  #status { font-size: .85rem; opacity: .8; margin-top: 6px; }
  /* A program that builds a page is an app, not a script: no title block, Run button, input
     boxes or empty output box. Output and the exit line show when there is something to say
     (text printed, or a non-zero exit). The elements stay in the page for tools that read them. */
  body.app #title, body.app #inputs, body.app #run, body.app #out:empty, body.app #status { display: none; }
  body.app.failed #status { display: block; }
  body.app #out:not(:empty) { min-height: 0; }
</style>
</head>
<body>
<h1 id="title">${name}</h1>
<div id="inputs">
<label for="stdin">Input (what the program reads with io::read_line / io::read_all)</label>
<textarea id="stdin" spellcheck="false"></textarea>
<label for="args">Arguments (os::args), separated by spaces; use quotes for a space inside one</label>
<input id="args" type="text" autocapitalize="off" autocomplete="off" spellcheck="false">
</div>
<button id="run" type="button">Run</button>
<div id="ui"></div>
<pre id="out" aria-live="polite"></pre>
<div id="status"></div>
<script type="module">
const installUiHost = ${installUiHost.toString().replace(/<\/script/gi, '<\\/script')};
const installCanvasHost = ${installCanvasHost.toString().replace(/<\/script/gi, '<\\/script')};
const installJsHost = ${installJsHost.toString().replace(/<\/script/gi, '<\\/script')};
const installWebHost = ${installWebHost.toString().replace(/<\/script/gi, '<\\/script')};
const installGlHost = ${installGlHost.toString().replace(/<\/script/gi, '<\\/script')};
const PROGRAM = ${embed(program)};
const RUNTIME = ${embed(runtime)};
const $ = (id) => document.getElementById(id);
const out = $('out');
const add = (text, cls) => {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  out.appendChild(span);
};
const splitArgs = (s) => {
  // The same rules as the wasm page (compiler/backend/wasm_html.js): quotes group, also in the
  // middle of a word, and an unterminated quote takes the rest of the line.
  const out = [];
  let cur = '', has = false, q = null;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { q = ch; has = true; }
    else if (/\\s/.test(ch)) { if (has || cur) out.push(cur); cur = ''; has = false; }
    else cur += ch;
  }
  if (has || cur) out.push(cur);
  return out;
};
let running = false;
async function run() {
  if (running) return;
  running = true;
  // The same readiness contract as the wasm page: cleared while the app is starting, set once the
  // program has run and the page it built is in the document.
  delete document.body.dataset.ready;
  $('run').disabled = true;
  out.textContent = '';
  $('status').textContent = '';
  let code = 0;
  // Restart: stop the previous run's animation loops and canvas listeners, or they keep
  // running next to the new one (gl_stop covers gl_loop, c2d_stop covers c2d_raf and c2d_on).
  // gl_dispose also drops texture loads still in flight from the old run.
  if (globalThis.ruuHost && globalThis.ruuHost.gl_stop) globalThis.ruuHost.gl_stop();
  if (globalThis.ruuHost && globalThis.ruuHost.c2d_stop) globalThis.ruuHost.c2d_stop();
  if (globalThis.ruuHost && globalThis.ruuHost.gl_dispose) globalThis.ruuHost.gl_dispose();
  // web_dispose stops the old run's timers, sockets, listeners and observers (web_host.js);
  // the guard keeps older host files working.
  if (globalThis.ruuHost && globalThis.ruuHost.web_dispose) globalThis.ruuHost.web_dispose();
  $('ui').textContent = '';
  // The ui_* and cv_* host functions Ruu reaches through extern (compiler/backend/ui_host.js).
  const host = {
    ...globalThis.ruuHost,
    stdin: $('stdin').value,
    args: splitArgs($('args').value),
    env: {},
    out: (s) => add(s),
    err: (s) => add(s, 'err'),
    exit: (c) => { code = c; },
  };
  installUiHost(host, document);
  installCanvasHost(host, document);
  installJsHost(host, document);
  installWebHost(host, document, window);
  installGlHost(host, document);
  globalThis.ruuHost = host;
  const urls = [];
  const url = (text) => { const u = URL.createObjectURL(new Blob([text], { type: 'text/javascript' })); urls.push(u); return u; };
  try {
    const rt = url(RUNTIME);
    await import(url(PROGRAM.replace("'./ruu-runtime.mjs'", JSON.stringify(rt))));
  } catch (e) {
    add(String(e && e.message ? e.message : e) + '\\n', 'err');
    code = 1;
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
    // Keep host bindings and callbacks alive after main returns.
    $('status').textContent = 'exit code ' + code;
    $('status').dataset.code = String(code);
    document.body.classList.toggle('failed', code !== 0);
    out.dataset.done = '1';
    $('run').disabled = false;
    running = false;
    document.body.dataset.ready = '1';
  }
}
$('run').addEventListener('click', run);
// A program that builds a page (it calls the ui_ host functions) starts by itself and hides
// the stdin and arguments boxes; Run becomes Restart.
if (/R\\.hostCall\\("(ui|cv|c2d|js|web|gl)_/.test(PROGRAM)) {
  $('inputs').hidden = true;
  document.body.classList.add('app');
  $('run').textContent = 'Restart';
  run();
}
</script>
</body>
</html>
`;
}
