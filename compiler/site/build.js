// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ruu site build <dir>`: a Ruu project directory in, a deployable static site out.
//
//   <dir>/site.json        optional: { "title", "lang", "description", "entry", "css": [...],
//                                      "base", "head": "<raw html for <head>>",
//                                      "paths": ["/product/1", ...] }   concrete URLs of :param routes to prerender too
//   <dir>/src/main.ruu     the program (entry; its other .ruu files are `import`ed from here)
//   <dir>/assets/**        copied to <out>/assets/**      <dir>/public/**  copied to <out>/**
//
//   <out>/index.html, <out>/<route>/index.html   every route the program declares, prerendered
//   <out>/404.html                               the program's not-found page
//   <out>/assets/app.mjs, ruu-runtime.mjs, boot.js, web_host.js, site_host.js   the program
//   with --wasm: assets/app.wasm, app.imports.json, wasm_host.js instead of app.mjs (needs zig)
//
// Prerendering runs the compiled program once per route in node on a small fake DOM and writes
// the resulting HTML, so a page has its content (and title and meta tags) before any script
// runs. In the browser the program starts, replaces that content with the live version and takes
// over navigation. This is a re-render, not hydration: the DOM is rebuilt, not adopted.
import { readFileSync, writeFileSync, mkdirSync, existsSync, cpSync, readdirSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { compileFileToIr } from '../ir/run.js';
import { getBackend } from '../backend/index.js';
import { installWebHost } from '../backend/web_host.js';
import { installSiteHost } from '../backend/site_host.js';
import { installGlHost } from '../backend/gl_host.js';
import { installJsHost } from '../backend/js_host.js';
import { installUiHost } from '../backend/ui_host.js';
import { installCanvasHost } from '../backend/canvas_host.js';
import { makeDocument, serialize, makeDOMParser, CANVAS_GLOBALS } from './fake_dom.js';

const here = dirname(fileURLToPath(import.meta.url));
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class SiteError extends Error {}

function readConfig(dir) {
  const path = join(dir, 'site.json');
  let raw = {};
  if (existsSync(path)) {
    try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new SiteError(`${path}: not valid JSON: ${e.message}`); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SiteError(`${path}: must be a JSON object`);
  }
  const known = ['title', 'lang', 'description', 'entry', 'css', 'base', 'head', 'paths'];
  for (const k of Object.keys(raw)) if (!known.includes(k)) throw new SiteError(`${path}: unknown field "${k}" (known: ${known.join(', ')})`);
  const entry = raw.entry ?? (existsSync(join(dir, 'src/main.ruu')) ? 'src/main.ruu' : 'main.ruu');
  if (!existsSync(join(dir, entry))) throw new SiteError(`entry file not found: ${join(dir, entry)} (set "entry" in site.json)`);
  if (raw.css !== undefined && !(Array.isArray(raw.css) && raw.css.every((c) => typeof c === 'string'))) throw new SiteError('site.json "css" must be a list of file names');
  if (raw.base !== undefined && !/^\/.*\/$|^\/$/.test(raw.base)) throw new SiteError('site.json "base" must start and end with "/", like "/" or "/docs/"');
  if (raw.paths !== undefined && !(Array.isArray(raw.paths) && raw.paths.every((c) => typeof c === 'string' && /^\/[^\s?#]*$/.test(c)))) throw new SiteError('site.json "paths" must be a list of paths like "/product/1" (start with "/", no query or hash)');
  return { paths: raw.paths ?? [], title: raw.title ?? 'Ruu site', lang: raw.lang ?? 'en', description: raw.description ?? '', entry, css: raw.css ?? [], base: raw.base, head: raw.head ?? '' };
}

function routeFile(route) {
  return route === '/' ? 'index.html' : `${route.replace(/^\//, '')}/index.html`;
}

const bootJs = `// Starts the program: installs the fixed host, then runs the compiled program.
import { installWebHost } from './web_host.js';
import { installSiteHost } from './site_host.js';
const host = {
  stdin: '', args: [], env: {},
  out: (s) => console.log(String(s).replace(/\\n$/, '')),
  err: (s) => console.error(String(s).replace(/\\n$/, '')),
  exit: (c) => { document.documentElement.dataset.exit = String(c); },
};
installWebHost(host, document, window);
installSiteHost(host, document, window);
globalThis.ruuHost = host;
await import('./app.mjs');
document.documentElement.dataset.ready = '1';
`;

// The same start-up for a wasm build: the compiled module runs under a tiny WASI shim (stdout and
// stderr to the console), its host imports are the same web_host.js / site_host.js functions.
const bootWasmJs = `// Starts the program: installs the fixed host, then runs the wasm module.
import { installWebHost } from './web_host.js';
import { installSiteHost } from './site_host.js';
import { ruuWasmImports } from './wasm_host.js';
const host = {
  stdin: '', args: [], env: {},
  out: (s) => console.log(String(s).replace(/\\n$/, '')),
  err: (s) => console.error(String(s).replace(/\\n$/, '')),
  exit: (c) => { document.documentElement.dataset.exit = String(c); },
};
installWebHost(host, document, window);
installSiteHost(host, document, window);
globalThis.ruuHost = host;
let instance;
const mem = () => new DataView(instance.exports.memory.buffer);
class Exit extends Error { constructor(c) { super('exit'); this.code = c; } }
const dec = new TextDecoder();
const enc = new TextEncoder();
const wasi = {
  fd_write: (fd, iov, n, out) => {
    const m = mem(); let total = 0, text = '';
    for (let i = 0; i < n; i++) {
      const p = m.getUint32(iov + i * 8, true), l = m.getUint32(iov + i * 8 + 4, true);
      text += dec.decode(new Uint8Array(instance.exports.memory.buffer, p, l), { stream: true }); total += l;
    }
    if (fd === 1) host.out(text); else if (fd === 2) host.err(text);
    m.setUint32(out, total, true); return 0;
  },
  fd_read: (fd, iov, n, out) => { mem().setUint32(out, 0, true); return 0; },
  fd_close: () => 0, fd_seek: () => 70, fd_fdstat_get: (fd, p) => { const m = mem(); m.setUint8(p, fd <= 2 ? 2 : 4); m.setUint16(p + 2, 0, true); return 0; },
  proc_exit: (c) => { throw new Exit(c); },
  // A site has no command line: os::args is ["program"], the environment is empty. The clock
  // and random come from the browser. Without these the imports answered NOSYS (52) and a
  // program calling os::args, time::now_millis or a random source misbehaved on a wasm site.
  args_sizes_get: (argcPtr, sizePtr) => { const m = mem(); m.setUint32(argcPtr, 1, true); m.setUint32(sizePtr, 8, true); return 0; },
  args_get: (argvPtr, bufPtr) => {
    mem().setUint32(argvPtr, bufPtr, true);
    new Uint8Array(instance.exports.memory.buffer).set(enc.encode('program\\0'), bufPtr);
    return 0;
  },
  environ_sizes_get: (cPtr, sPtr) => { const m = mem(); m.setUint32(cPtr, 0, true); m.setUint32(sPtr, 0, true); return 0; },
  environ_get: () => 0,
  clock_res_get: (id, resPtr) => { mem().setBigUint64(resPtr, 1000000n, true); return 0; },
  clock_time_get: (id, prec, outPtr) => {
    const ns = id === 0 ? BigInt(Date.now()) * 1000000n : BigInt(Math.round(performance.now() * 1e6));
    mem().setBigUint64(outPtr, ns, true); return 0;
  },
  random_get: (ptr, len) => {
    const u = new Uint8Array(instance.exports.memory.buffer);
    for (let off = 0; off < len; off += 65536) crypto.getRandomValues(u.subarray(ptr + off, ptr + Math.min(len, off + 65536)));
    return 0;
  },
};
const bytes = await (await fetch(new URL('./app.wasm', import.meta.url))).arrayBuffer();
const manifest = await (await fetch(new URL('./app.imports.json', import.meta.url))).json();
const module = await WebAssembly.compile(bytes);
const wasiImports = {};
for (const imp of WebAssembly.Module.imports(module)) if (imp.module === 'wasi_snapshot_preview1') wasiImports[imp.name] = wasi[imp.name] ?? (() => 52);
instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasiImports, ruu: ruuWasmImports(manifest, host, () => instance.exports) });
try {
  // A program with extern "js" functions is a reactor: _initialize, then ruu_main once. A plain
  // program is a command module with _start, which runs main and exits through proc_exit.
  if (instance.exports._start) {
    instance.exports._start();
  } else {
    if (instance.exports._initialize) instance.exports._initialize();
    const code = instance.exports.ruu_main();
    if (code) host.exit(code);
  }
} catch (e) { if (e instanceof Exit) host.exit(e.code); else throw e; }
document.documentElement.dataset.ready = '1';
`;

// Optional hosts, shipped and installed only when the program uses them (it names their externs).
const OPTIONAL_HOSTS = [
  { file: 'gl_host.js', install: 'installGlHost', fn: installGlHost, uses: /["']gl_create["']/ },
  { file: 'js_host.js', install: 'installJsHost', fn: installJsHost, uses: /["']js_str["']/ },
  // The canvas library draws through ui_host's handle table, and gl_host's gl_canvas / gl_mount
  // call host.ui_create / host.ui_append, so programs with c2d_ externs or gl_create get ui_host
  // too, installed first (installCanvasHost needs host.$el / host.$keep from installUiHost).
  { file: 'ui_host.js', install: 'installUiHost', fn: installUiHost, uses: /["'](c2d_[a-z_0-9]*|gl_create)["']/ },
  { file: 'canvas_host.js', install: 'installCanvasHost', fn: installCanvasHost, uses: /["']c2d_[a-z_0-9]*["']/ },
];
const usedHosts = (program) => OPTIONAL_HOSTS.filter((h) => h.uses.test(program));
const withHosts = (boot, hosts) => hosts.length === 0 ? boot : boot
  .replace("import { installSiteHost } from './site_host.js';", () => "import { installSiteHost } from './site_host.js';\n" + hosts.map((h) => `import { ${h.install} } from './${h.file}';`).join('\n'))
  .replace('installSiteHost(host, document, window);', () => 'installSiteHost(host, document, window);\n' + hosts.map((h) => `${h.install}(host, document);`).join('\n'));

async function prerender(files, path, config) {
  const tmp = mkdtempSync(join(tmpdir(), 'ruu-site-'));
  try {
    writeFileSync(join(tmp, 'app.mjs'), files.program);
    writeFileSync(join(tmp, 'ruu-runtime.mjs'), files.runtime);
    const rel = path === '/__404__' ? '/' : path;
    const depth = rel === '/' ? 0 : rel.replace(/^\//, '').split('/').length;
    const baseHref = config.base ?? (path === '/__404__' ? '/' : '../'.repeat(depth) || './');
    const url = 'http://prerender.local' + (config.base ?? '/') + (rel === '/' ? '' : rel.replace(/^\//, '') + '/');
    const doc = makeDocument({ url: path === '/__404__' ? 'http://prerender.local/__404__/' : url, baseHref: config.base ?? (path === '/__404__' ? '/' : baseHref) });
    // The router reads the page's own path against <base>, so the fake page lives at base+route.
    const out = [];
    const host = { stdin: '', args: [], env: {}, out: (s) => out.push(['out', s]), err: (s) => out.push(['err', s]), exit: (c) => out.push(['exit', c]) };
    installWebHost(host, doc, doc.win);
    installSiteHost(host, doc, doc.win);
    for (const h of usedHosts(files.program)) h.fn(host, doc);
    // No WebGL in the prerender: a gl page gets "no context" there and starts for real in the browser.
    if (host.gl_create) { host.gl_create = () => 0; host.gl_last_log = () => 'no WebGL while prerendering'; }
    const prev = globalThis.ruuHost;
    const prevParser = globalThis.DOMParser;
    globalThis.ruuHost = host;
    // The web host's sanitizer parses set_html input through DOMParser; the fake one keeps
    // web::set_html / append_html / prepend_html working while prerendering. The canvas host's
    // browser classes (Image, ImageData, Path2D, ...) get stubs: drawing happens at runtime, the
    // prerender only runs the program's setup code.
    globalThis.DOMParser = makeDOMParser(doc);
    const prevGlobals = new Map();
    for (const [k, v] of Object.entries(CANVAS_GLOBALS)) {
      prevGlobals.set(k, globalThis[k]);
      if (globalThis[k] === undefined) globalThis[k] = v;
    }
    try {
      await import(pathToFileURL(join(tmp, 'app.mjs')).href);
      await new Promise((r) => setTimeout(r, 0));
      host.$flush();
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      if (prev === undefined) delete globalThis.ruuHost; else globalThis.ruuHost = prev;
      if (prevParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevParser;
      for (const [k, v] of prevGlobals) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
    }
    // A selector the prerender DOM does not support would otherwise stop the page half way and
    // ship it with only a warning, so it fails the route.
    if (doc.selectorErrors.length) throw new SiteError(`route ${path}: ${[...new Set(doc.selectorErrors)].join('; ')}; the prerender DOM supports the selectors listed in compiler/site/selector.js`);
    const problems = out.filter(([k, v]) => k === 'err' || (k === 'exit' && v !== 0)).map(([, v]) => String(v).trim());
    return { doc, host, baseHref, problems };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function pageHtml(config, r) {
  const doc = r.doc;
  let head = '';
  const styles = [];
  for (const c of doc.head.childNodes) {
    if (c.localName === 'style') styles.push(serialize(c));
    else if (c.localName === 'meta') head += serialize(c) + '\n';
  }
  const desc = !head.includes('name="description"') && config.description ? `<meta name="description" content="${escHtml(config.description)}">\n` : '';
  const links = config.css.map((c) => `<link rel="stylesheet" href="assets/${escHtml(c)}">`).join('\n');
  // A PRERENDERED CANVAS IS NEVER SHIPPED. The prerender DOM has no drawing context, so a canvas
  // node in it can only ever be blank - and shipping it put an empty box above the runtime's own
  // canvas, pushed the app below the fold, and made the app's querySelector('canvas') size the wrong
  // element. The runtime creates its canvas and mounts it itself, so the page ships without one.
  //
  // The canvas NODE goes, at any depth, and nothing else: a canvas nested in a wrapper is still a
  // canvas node, while the h1 or paragraph that shares that wrapper is page content and stays.
  const cloneNode = (n) => {
    const c = Object.create(Object.getPrototypeOf(n));
    Object.assign(c, n);
    if (n.childNodes && n.childNodes.length) c.childNodes = n.childNodes.map(cloneNode);
    return c;
  };
  const stripCanvas = (n) => {
    if (!n) return null;
    if (n.localName === 'canvas') return null;
    if (n.childNodes && n.childNodes.length) n.childNodes = n.childNodes.map(stripCanvas).filter(Boolean);
    return n;
  };
  const body = doc.ui.childNodes.map(cloneNode).map(stripCanvas).filter(Boolean).map((c) => serialize(c)).join('');
  return `<!doctype html>
<html lang="${escHtml(config.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base href="${escHtml(r.baseHref)}">
<title>${escHtml(doc.title || config.title)}</title>
${desc}${head}${links}
${styles.join('\n')}
${config.head}
</head>
<body>
<div id="ui">${body}</div>
<script type="module" src="assets/boot.js"></script>
</body>
</html>
`;
}

function copyTree(from, to) {
  if (!existsSync(from)) return 0;
  let n = 0;
  const walk = (s, d) => {
    mkdirSync(d, { recursive: true });
    for (const name of readdirSync(s)) {
      const sp = join(s, name);
      if (statSync(sp).isDirectory()) walk(sp, join(d, name));
      else { cpSync(sp, join(d, name)); n++; }
    }
  };
  walk(from, to);
  return n;
}

export async function buildSite(dirArg, { out, projectCtx = {}, log = () => {}, wasm = false } = {}) {
  const dir = resolve(dirArg);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new SiteError(`not a directory: ${dirArg}`);
  const config = readConfig(dir);
  const outDir = resolve(out ?? join(dir, 'dist'));
  if (outDir === dir || dir.startsWith(outDir + '/')) throw new SiteError('--out must not be the project directory or one of its parents');
  const entry = join(dir, config.entry);
  const { optimized } = compileFileToIr(entry, projectCtx);
  if (!optimized.env.fns.has('main')) throw new SiteError(`${config.entry} has no fn main()`);
  const artifact = getBackend('js').emit(optimized, { title: config.title });
  const files = {
    program: artifact.files.find((f) => f.path === 'program.mjs').contents,
    runtime: artifact.files.find((f) => f.path === 'ruu-runtime.mjs').contents,
  };
  // Validate every route before anything is written to outDir: a rejected site must not
  // leave a partial dist. The prerender writes only to its own temp dir.
  const first = await prerender(files, '/', config);
  // A route becomes <route>/index.html under the output directory, so a segment that climbs
  // out of it must never reach write(): reject '.', '..' and empty inner segments outright.
  const badRoute = (r) => r.split('/').some((seg, i) => seg === '..' || seg === '.' || (seg === '' && i > 0 && i < r.split('/').length - 1));
  for (const r of [...first.host.$routes, ...config.paths]) {
    if (!/^\/[^\s?#]*$/.test(r) || badRoute(r)) throw new SiteError(`route "${r}" is not a safe output path (routes must look like "/product/1", with no "." or ".." segments)`);
  }
  // The client-side imports are the same source files the prerender uses.
  const hostDir = join(here, '..', 'backend');
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  const asset = (name, contents) => { writeFileSync(join(outDir, 'assets', name), contents); log(`wrote ${join(outDir, 'assets', name)}`); };
  const hostSrc = (f) => readFileSync(join(hostDir, f), 'utf8');
  if (!wasm) {
    asset('app.mjs', files.program);
    asset('ruu-runtime.mjs', files.runtime);
  }
  asset('web_host.js', hostSrc('web_host.js'));
  asset('site_host.js', hostSrc('site_host.js'));
  for (const h of usedHosts(files.program)) asset(h.file, hostSrc(h.file));
  if (wasm) {
    // Same program, compiled to wasm; the prerender below still runs the js build of it.
    const wb = getBackend('wasm');
    const avail = wb.available();
    if (!avail.ok) throw new SiteError(`--wasm: ${avail.reason}`);
    const wart = wb.emit(optimized, { title: config.title, target: 'host' });
    const wfile = (n) => wart.files.find((f) => f.path === n);
    if (!wfile('program.wasm')) throw new SiteError('--wasm: the wasm backend did not produce program.wasm');
    asset('app.wasm', wfile('program.wasm').contents);
    // program.imports.json exists only when the program has extern "js" functions; a plain
    // program still needs a manifest file for boot.js to fetch, so ship an empty one.
    asset('app.imports.json', wfile('program.imports.json') ? wfile('program.imports.json').contents : '[]\n');
    asset('wasm_host.js', hostSrc('wasm_host.js'));
    asset('boot.js', withHosts(bootWasmJs, usedHosts(files.program)));
  } else {
    asset('boot.js', withHosts(bootJs, usedHosts(files.program)));
  }
  const copied = copyTree(join(dir, 'assets'), join(outDir, 'assets')) + copyTree(join(dir, 'public'), outDir);
  for (const c of config.css) if (!existsSync(join(outDir, 'assets', c))) throw new SiteError(`site.json lists css "${c}" but assets/${c} does not exist`);

  const routes = ['/', ...new Set([...first.host.$routes, ...config.paths].filter((r) => r !== '/'))].map((r) => (r.length > 1 && r.endsWith('/') ? r.slice(0, -1) : r));
  const results = [];
  const write = (file, html) => {
    const p = join(outDir, file);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, html);
    log(`wrote ${p}`);
  };
  const warnings = [];
  for (const route of routes) {
    const r = route === '/' ? first : await prerender(files, route, config);
    write(routeFile(route), pageHtml(config, r));
    r.problems.forEach((p) => warnings.push(`${route}: ${p}`));
    if (config.paths.includes(route) && r.doc.title === 'Not found') warnings.push(`${route}: listed in site.json "paths" but no route matches it`);
    results.push({ route, file: routeFile(route), bytes: r.doc.ui.childNodes.length });
  }
  const nf = await prerender(files, '/__404__', config);
  write('404.html', pageHtml(config, nf));
  return { outDir, routes: results, assets: copied, warnings, config };
}
