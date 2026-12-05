// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// LSP parity with the checker: diagnostics equal `ruu check`, dot completion filters by
// prefix, and documentSymbol lists this file's top-level declarations. Host-verified only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Analysis, toLspDiagnostics } from '../compiler/lsp/server.js';

const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const src = 'struct P { x: int32 }\nfn helper() -> int32 { return 1; }\nfn main() {\n  let p = 1 +;\n  let q: string = helper();\n}\n';

test('LSP diagnostics match ruu check (code, line, column)', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-lsp-par-'));
  const f = join(d, 'a.ruu');
  writeFileSync(f, src);
  const out = spawnSync(process.execPath, [BIN, 'check', f], { encoding: 'utf8' });
  const cli = [...(out.stdout + out.stderr).matchAll(/:(\d+):(\d+): (?:error|warning)\[(\w+)\]/g)].map((m) => `${m[3]}@${m[1]}:${m[2]}`);
  const a = new Analysis(f, src);
  const lsp = (toLspDiagnostics(a).get(f) ?? []).map((x) => `${x.code}@${x.range.start.line + 1}:${x.range.start.character + 1}`);
  assert.ok(cli.length > 0);
  assert.deepEqual(lsp, cli);
});

test('dot completion filters by the typed prefix', () => {
  const a = new Analysis('/tmp/ruu-lsp-par/m.ruu', 'fn main() {\n  let q = 2;\n  q.zzqq\n}\n', () => '');
  const items = a.completion(2, 8);
  assert.ok(items.every((i) => i.label.startsWith('zzqq')));
});

test('documentSymbols lists top-level declarations', () => {
  const ok = 'struct P { x: int32 }\nfn helper() -> int32 { return 1; }\nfn main() {\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m.ruu', ok, () => '');
  const names = a.documentSymbols().map((s) => s.name);
  assert.deepEqual(names, ['P', 'helper', 'main']);
  assert.ok(names.includes('P') && names.includes('helper') && names.includes('main'));
  const h = a.documentSymbols().find((s) => s.name === 'helper');
  assert.equal(h.range.start.line, 1);
});

test('capability policy diagnostics match ruu check', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-lsp-cap-'));
  const f = join(d, 'm.ruu');
  writeFileSync(join(d, 'ruu.caps.json'), '{"root": []}');
  const capSrc = 'fn main() {\n  io::print_line("hi");\n}\n';
  writeFileSync(f, capSrc);
  const out = spawnSync(process.execPath, [BIN, 'check', f], { encoding: 'utf8' });
  const cli = [...(out.stdout + out.stderr).matchAll(/:(\d+):(\d+): error\[([\w-]+)\]/g)].map((m) => `${m[3]}@${m[1]}:${m[2]}`);
  assert.deepEqual(cli, ['E-C001@2:3']);
  const a = new Analysis(f, capSrc);
  const lsp = (toLspDiagnostics(a).get(f) ?? []).map((x) => `${x.code}@${x.range.start.line + 1}:${x.range.start.character + 1}`);
  assert.deepEqual(lsp, cli);
});

test('dot completion lists the receiver type members on a buffer that does not parse', () => {
  const src = 'struct P { x: int32, name: string }\nimpl P {\n  fn get(&self) -> int32 { return self.x; }\n}\nfn main() {\n  let p = P { x: 1, name: "n" };\n  p.\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m2.ruu', src, () => '');
  assert.equal(a.diagnostics.length, 1); // the buffer itself does not parse
  const items = a.completion(6, 4);
  assert.deepEqual(items.map((i) => i.label).sort(), ['get', 'name', 'x']);
  assert.equal(items.find((i) => i.label === 'x').kind, 5);
  assert.match(items.find((i) => i.label === 'get').detail, /fn get\(&self\) -> int32/);
  assert.deepEqual(a.completion(6, 4).map((i) => i.label).filter((l) => !l.startsWith('g')), ['x', 'name']);
});

test('dot completion follows the receiver type, not every method in the program', () => {
  const src = 'struct A { a: int32 }\nstruct B { b: string }\nfn main() {\n  let x = A { a: 1 };\n  x.\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m3.ruu', src, () => '');
  const labels = a.completion(4, 4).map((i) => i.label);
  assert.ok(labels.includes('a'));
  assert.ok(!labels.includes('b'));
});

test('hover shows a field type and a method signature', () => {
  const src = 'struct P { x: int32 }\nimpl P { fn get(&self) -> int32 { return self.x; } }\nfn main() {\n  let p = P { x: 1 };\n  let a = p.x;\n  let b = p.get();\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m4.ruu', src, () => '');
  assert.match(a.hover(4, 12).contents.value, /field x: int32/);
  assert.match(a.hover(5, 12).contents.value, /fn get\(&self\) -> int32/);
});

test('signature help names the parameters and the active argument', () => {
  const src = 'fn f(a: int32, b: string) -> bool { return a > 0; }\nfn main() {\n  let x = f(1, \n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m5.ruu', src, () => '');
  const h = a.signatureHelp(2, 14);
  assert.equal(h.signatures[0].label, 'fn f(a: int32, b: string) -> bool');
  assert.deepEqual(h.signatures[0].parameters.map((p) => p.label), ['a: int32', 'b: string']);
  assert.equal(h.activeParameter, 1);
});

test('rename covers a local and a top-level function, and refuses a keyword', () => {
  const src = 'fn helper(a: int32) -> int32 { return a + 1; }\nfn main() {\n  let n = helper(1);\n  let m = n + n;\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m6.ruu', src, () => '');
  const uri = pathToFileURL('/tmp/ruu-lsp-par/m6.ruu').href;
  const local = a.rename(3, 10, 'total');
  assert.equal(local.changes[uri].length, 3); // the declaration and both uses
  assert.ok(local.changes[uri].every((e) => e.newText === 'total'));
  assert.equal(a.rename(2, 11, 'assist').changes[uri].length, 2); // the declaration and the call
  assert.equal(a.rename(3, 10, 'for'), null);
  assert.equal(a.rename(3, 10, '9x'), null);
  assert.deepEqual(a.prepareRename(3, 10).placeholder, 'n');
});

test('workspace symbols list project declarations and not prelude items', () => {
  const a = new Analysis('/tmp/ruu-lsp-par/m7.ruu', 'struct P { x: int32 }\nfn helper() -> int32 { return 1; }\n', () => '');
  assert.deepEqual(a.workspaceSymbols('').map((s) => s.name).sort(), ['P', 'helper']);
  assert.deepEqual(a.workspaceSymbols('hel').map((s) => s.name), ['helper']);
});

test('documentSymbols include impl methods', () => {
  const a = new Analysis('/tmp/ruu-lsp-par/m8.ruu', 'struct P { x: int32 }\nimpl P { fn get(&self) -> int32 { return self.x; } }\n', () => '');
  assert.deepEqual(a.documentSymbols().map((s) => s.name), ['P', 'P::get']);
});

test('struct literal completion offers the remaining fields', () => {
  const src = 'struct P { x: int32, name: string }\nfn main() {\n  let p = P { x: 1,  };\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m9.ruu', src, () => '');
  assert.deepEqual(a.completion(2, 20).map((i) => i.label), ['name']);
  assert.deepEqual(a.completion(2, 13).map((i) => i.label).sort(), ['name', 'x']);
});

test('hover on self names the impl target', () => {
  const src = 'struct P { x: int32 }\nimpl P {\n  fn get(&self) -> int32 { return self.x; }\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m10.ruu', src, () => '');
  assert.match(a.hover(2, 35).contents.value, /parameter self: P/);
});

test('completion follows an optional and a match-arm binding', () => {
  const src = 'struct P { x: int32, name: string }\nimpl P { fn get(&self) -> int32 { return self.x; } }\nfn maybe(v: bool) -> ?P { if v { return P { x: 1, name: "n" }; } return none; }\nfn main() {\n  let o = maybe(true);\n  o?.\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m11.ruu', src, () => '');
  assert.deepEqual(a.completion(5, 5).map((i) => i.label).sort(), ['get', 'name', 'x']);
  const arm = 'struct P { x: int32 }\nfn main() {\n  let p = P { x: 1 };\n  match p { q => { q. } }\n}\n';
  const b = new Analysis('/tmp/ruu-lsp-par/m12.ruu', arm, () => '');
  assert.deepEqual(b.completion(3, 21).map((i) => i.label), ['x']);
});

test('a policy file ruu check refuses is published instead of dropped', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-lsp-pol-'));
  const f = join(d, 'm.ruu');
  writeFileSync(join(d, 'ruu.caps.json'), '{"root": ["nope"]}');
  const src = 'fn main() {}\n';
  writeFileSync(f, src);
  const out = spawnSync(process.execPath, [BIN, 'check', f], { encoding: 'utf8' });
  assert.match(out.stderr, /ruu: .*unknown capability 'nope'/);
  const a = new Analysis(f, src);
  assert.equal(a.diagnostics.length, 1);
  assert.match(a.diagnostics[0].message, /ruu: .*unknown capability 'nope'/);
  assert.equal(a.diagnostics[0].line, 0);
});

test('document highlights mark the declaration and every use', () => {
  const src = 'fn main() {\n  let n = 1;\n  let m = n + n;\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m13.ruu', src, () => '');
  const h = a.documentHighlights(2, 10);
  assert.equal(h.length, 3); // the declaration and two uses
  assert.equal(h.filter((x) => x.kind === 3).length, 1);
});

test('a did-you-mean hint becomes a quick fix', () => {
  const src = 'struct P { x: int32, name: string }\nfn main() {\n  let p = P { x: 1, nmae: "n" };\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m14.ruu', src, () => '');
  const acts = a.codeActions(2, 20);
  assert.equal(acts.length, 1);
  assert.equal(acts[0].kind, 'quickfix');
  const edit = Object.values(acts[0].edit.changes)[0][0];
  assert.equal(edit.newText, 'name');
  assert.deepEqual(edit.range.start, { line: 2, character: 20 });
});

test('a package dependency with errors is published where ruu check reports it, and clears', () => {
  const w = mkdtempSync(join(tmpdir(), 'ruu-lsp-pkg-'));
  const write = (rel, text) => {
    const full = join(w, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const manifest = (name, version, entry, dependencies = {}) => JSON.stringify({ name, version, entry, dependencies }, null, 2);
  write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return "x"; }\n');
  write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu'));
  const main = 'import util;\nfn main() {\n  let n = util::twice(3);\n}\n';
  write('app/main.ruu', main);
  const app = join(w, 'app');
  const add = spawnSync(process.execPath, [BIN, 'add', '../util'], { cwd: app, encoding: 'utf8' });
  assert.equal(add.status, 0, add.stderr);

  const cli = spawnSync(process.execPath, [BIN, 'check', 'main.ruu'], { cwd: app, encoding: 'utf8' });
  const cliDiags = [...(cli.stdout + cli.stderr).matchAll(/^(.+?):(\d+):(\d+): error\[([\w-]+)\]/gm)]
    .map((m) => `${m[4]}@${m[1].replace(`${app}/`, '')}:${m[2]}:${m[3]}`);
  assert.deepEqual(cliDiags, ['E0200@deps/util/lib.ruu:1:42']);

  const a = new Analysis(join(app, 'main.ruu'), main);
  const lspDiags = [...toLspDiagnostics(a).entries()].flatMap(([file, list]) =>
    list.map((x) => `${x.code}@${file.replace(`${app}/`, '')}:${x.range.start.line + 1}:${x.range.start.character + 1}`));
  assert.deepEqual(lspDiags, cliDiags);

  writeFileSync(join(app, 'deps', 'util', 'lib.ruu'), 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  const fixed = new Analysis(join(app, 'main.ruu'), main);
  assert.deepEqual([...toLspDiagnostics(fixed).keys()], []);

  rmSync(join(app, 'deps'), { recursive: true, force: true });
  const gone = new Analysis(join(app, 'main.ruu'), main);
  const byFile = toLspDiagnostics(gone);
  assert.deepEqual([...byFile.keys()], [join(app, 'main.ruu')]);
  assert.ok(byFile.get(join(app, 'main.ruu')).length > 0);
});
