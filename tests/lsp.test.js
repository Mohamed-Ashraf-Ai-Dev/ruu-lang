// The language server (`ruu lsp`) driven over stdio with real LSP framing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'ruu-lsp-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function client() {
  const p = spawn(process.execPath, ['bin/ruu.js', 'lsp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  const inbox = [];
  const waiting = [];
  p.stdout.on('data', (c) => {
    buf = Buffer.concat([buf, c]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n');
      if (h < 0) return;
      const n = Number(/Content-Length: (\d+)/.exec(buf.subarray(0, h).toString())[1]);
      if (buf.length < h + 4 + n) return;
      inbox.push(JSON.parse(buf.subarray(h + 4, h + 4 + n).toString()));
      buf = buf.subarray(h + 4 + n);
      for (const w of waiting.splice(0)) w();
    }
  });
  const send = (m) => {
    const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }));
    p.stdin.write(`Content-Length: ${b.length}\r\n\r\n`);
    p.stdin.write(b);
  };
  const next = (pred) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for the server')), 20000);
    const look = () => {
      const i = inbox.findIndex(pred);
      if (i >= 0) { clearTimeout(t); resolve(inbox.splice(i, 1)[0]); } else waiting.push(look);
    };
    look();
  });
  let id = 0;
  const request = async (method, params) => { const my = ++id; send({ id: my, method, params }); return (await next((m) => m.id === my)).result; };
  const diagnostics = (uri) => next((m) => m.method === 'textDocument/publishDiagnostics' && m.params.uri === uri).then((m) => m.params.diagnostics);
  const close = async () => { await request('shutdown', null); send({ method: 'exit' }); await new Promise((r) => p.on('exit', r)); return p.exitCode; };
  return { send, request, diagnostics, close, next };
}

test('diagnostics, edits that fix them, hover and go to definition', async () => {
  const file = join(dir, 'main.ruu');
  const uri = pathToFileURL(file).href;
  const bad = 'fn add(a: int32, b: int32) -> int32 { return a + b; }\nfn main() {\n  let n = add(1, 2);\n  let s: int32 = "x";\n  print("{n}");\n}\n';
  const c = client();
  const init = await c.request('initialize', {});
  assert.equal(init.capabilities.hoverProvider, true);
  assert.equal(init.capabilities.definitionProvider, true);
  c.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, text: bad, languageId: 'ruu', version: 1 } } });
  const d1 = await c.diagnostics(uri);
  assert.equal(d1.length, 1);
  assert.equal(d1[0].code, 'E0200');
  assert.equal(d1[0].range.start.line, 3);
  assert.equal(d1[0].severity, 1);
  assert.match(d1[0].message, /expected int32, found string/);

  const h = await c.request('textDocument/hover', { textDocument: { uri }, position: { line: 2, character: 10 } });
  assert.match(h.contents.value, /fn add\(a: int32, b: int32\) -> int32/);
  const hl = await c.request('textDocument/hover', { textDocument: { uri }, position: { line: 2, character: 6 } });
  assert.match(hl.contents.value, /n: int32/);
  const def = await c.request('textDocument/definition', { textDocument: { uri }, position: { line: 2, character: 10 } });
  assert.equal(def.uri, uri);
  assert.deepEqual(def.range.start, { line: 0, character: 3 });
  const defLocal = await c.request('textDocument/definition', { textDocument: { uri }, position: { line: 4, character: 10 } });
  assert.deepEqual(defLocal.range.start, { line: 2, character: 6 });

  // The unsaved edit is what gets checked; nothing is written to disk.
  c.send({ method: 'textDocument/didChange', params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: bad.replace('"x"', '5') }] } });
  assert.deepEqual(await c.diagnostics(uri), []);
  assert.equal(await c.close(), 0);
});

test('go to definition and diagnostics across an imported module', async () => {
  writeFileSync(join(dir, 'lib.ruu'), 'pub fn double(x: int64) -> int64 { return x * 2; }\n');
  const file = join(dir, 'app.ruu');
  const uri = pathToFileURL(file).href;
  const libUri = pathToFileURL(join(dir, 'lib.ruu')).href;
  const c = client();
  await c.request('initialize', {});
  c.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, text: 'import lib;\nfn main() {\n  print(to_string(lib::double(4)));\n  let z = nothere;\n}\n', languageId: 'ruu', version: 1 } } });
  const d = await c.diagnostics(uri);
  assert.equal(d.length, 1);
  assert.match(d[0].message, /nothere/);
  const def = await c.request('textDocument/definition', { textDocument: { uri }, position: { line: 2, character: 24 } });
  assert.equal(def.uri, libUri);
  assert.deepEqual(def.range.start.line, 0);
  const h = await c.request('textDocument/hover', { textDocument: { uri }, position: { line: 2, character: 24 } });
  assert.match(h.contents.value, /fn lib::double\(x: int64\) -> int64/);
  await c.close();
});

test('an unknown request is answered with an error, not silence', async () => {
  const c = client();
  await c.request('initialize', {});
  c.send({ id: 99, method: 'textDocument/nothing', params: {} });
  const m = await c.next((x) => x.id === 99);
  assert.equal(m.error.code, -32601);
  assert.equal(await c.close(), 0);
});

test('hover on match bindings, closure parameters and loop variables; references; completion', async () => {
  const src = [
    'enum Shape { Circle(int32), Square(int32) }',
    'fn area(s: Shape) -> int32 {',
    '  match s {',
    '    Circle(r) => { return r * 3; }',
    '    Square(w) => { return w * w; }',
    '  }',
    '}',
    'fn main() {',
    '  let f = |a: int32, b: int32| a + b;',
    '  var total = 0;',
    '  for i in 0..3 { total = total + i; }',
    '  print("{f(1, 2)} {area(Shape::Circle(2))} {total}");',
    '}',
    '',
  ].join('\n');
  const file = join(dir, 'feat.ruu');
  const uri = pathToFileURL(file).href;
  const c = client();
  await c.request('initialize', {});
  c.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, text: src, languageId: 'ruu', version: 1 } } });
  assert.deepEqual(await c.diagnostics(uri), []);
  const at = (line, character) => ({ textDocument: { uri }, position: { line, character } });
  const hover = async (l, ch) => (await c.request('textDocument/hover', at(l, ch)))?.contents.value ?? '';
  assert.match(await hover(3, 11), /pattern binding r: int32/);
  assert.match(await hover(3, 26), /pattern binding r: int32/);
  assert.match(await hover(8, 11), /closure parameter a: int32/);
  assert.match(await hover(10, 6), /loop variable i: int32/);

  // References: a local (all uses and the declaration) and a function (calls and the declaration).
  const refsOfTotal = await c.request('textDocument/references', { ...at(9, 6), context: { includeDeclaration: true } });
  assert.deepEqual(refsOfTotal.map((r) => `${r.range.start.line}:${r.range.start.character}`).sort(), ['10:18', '10:26', '11:45', '9:6']);
  const noDecl = await c.request('textDocument/references', { ...at(9, 6), context: { includeDeclaration: false } });
  assert.equal(noDecl.length, 3);
  const refsOfArea = await c.request('textDocument/references', { ...at(1, 4), context: { includeDeclaration: true } });
  assert.deepEqual(refsOfArea.map((r) => `${r.range.start.line}:${r.range.start.character}`).sort(), ['11:20', '1:3']);

  // Completion: locals, top-level items, enum variants after `Shape::`.
  const inBody = await c.request('textDocument/completion', at(10, 2));
  const labels = inBody.items.map((i) => i.label);
  assert.ok(labels.includes('total') && labels.includes('area') && labels.includes('Shape') && labels.includes('match'));
  const variants = await c.request('textDocument/completion', at(11, 32));
  assert.deepEqual(variants.items.map((i) => i.label).sort(), ['Circle', 'Square']);
  assert.equal(await c.close(), 0);
});

test('signature help, rename and workspace symbols over the wire', async () => {
  const file = join(dir, 'feat.ruu');
  const uri = pathToFileURL(file).href;
  const text = 'struct P { x: int32 }\nimpl P { fn get(&self) -> int32 { return self.x; } }\nfn main() {\n  let p = P { x: 1 };\n  let n = p.get();\n  let m = n + n;\n}\n';
  const c = client();
  const init = await c.request('initialize', {});
  assert.deepEqual(init.capabilities.signatureHelpProvider.triggerCharacters, ['(', ',']);
  assert.equal(init.capabilities.renameProvider.prepareProvider, true);
  assert.equal(init.capabilities.workspaceSymbolProvider, true);
  c.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, text, languageId: 'ruu', version: 1 } } });
  assert.deepEqual(await c.diagnostics(uri), []);
  const sh = await c.request('textDocument/signatureHelp', { textDocument: { uri }, position: { line: 4, character: 16 } });
  assert.equal(sh.signatures[0].label, 'fn get(&self) -> int32');
  const pr = await c.request('textDocument/prepareRename', { textDocument: { uri }, position: { line: 5, character: 10 } });
  assert.equal(pr.placeholder, 'n');
  const ren = await c.request('textDocument/rename', { textDocument: { uri }, position: { line: 5, character: 10 }, newName: 'total' });
  assert.equal(ren.changes[uri].length, 3);
  const syms = await c.request('workspace/symbol', { query: 'P' });
  assert.ok(syms.some((s) => s.name === 'P'));
  assert.equal(await c.close(), 0);
});

test('an imported file that stops having errors is cleared in the editor', async () => {
  const lib = join(dir, 'clearme.ruu');
  const main = join(dir, 'usesclearme.ruu');
  const libUri = pathToFileURL(lib).href;
  const mainUri = pathToFileURL(main).href;
  writeFileSync(lib, 'pub fn twice(n: int32) -> int32 { return "x"; }\n');
  writeFileSync(main, 'import clearme;\nfn main() {\n  let n = clearme::twice(2);\n}\n');
  const c = client();
  await c.request('initialize', {});
  c.send({ method: 'textDocument/didOpen', params: { textDocument: { uri: mainUri, text: readFileSync(main, 'utf8'), languageId: 'ruu', version: 1 } } });
  const d1 = await c.diagnostics(libUri);
  assert.ok(d1.length > 0);
  writeFileSync(lib, 'pub fn twice(n: int32) -> int32 { return n * 2; }\n');
  c.send({ method: 'textDocument/didSave', params: { textDocument: { uri: mainUri } } });
  assert.deepEqual(await c.diagnostics(libUri), []);
  assert.equal(await c.close(), 0);
});
