// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Reading two fields out of one parsed document. `json::get` and the `json::as_*` getters
// take `&JsonValue`, so a place is borrowed for them the way `collections::len(&v)` borrows a
// vector: `json::get(doc, "name")` reads the document and leaves it usable. Before this they
// took the document by value, so the second field was E0701 "was already moved", and there
// was no way to read two fields at all without destructuring the tree by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSource } from '../compiler/semantic/checker.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-json-borrow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A brace in a string literal starts an interpolation hole, so a document written inline
// doubles them; `{{` and `}}` are the literal braces the lexer writes out.
const DOC = '{{"name": "ruu", "version": 3, "tags": ["fast", "small"]}}';

const program = `
fn main() -> Result<()> {
  let doc = json::parse(${JSON.stringify(DOC)})?;
  let name = json::as_string(json::get(doc, "name") ?? json::null())?;
  let version = json::as_int(json::get(doc, "version") ?? json::null())?;
  let tags = json::get(doc, "tags") ?? json::null();
  let count = json::array_len(tags)?;
  print(name + " " + to_string(version) + " " + to_string(count) + " " + json::kind(doc));
  return Result::Ok(());
}
`;

test('one document, four reads, no move error', () => {
  const r = checkSource(program);
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code), []);
});

test('the same program prints the same line on the interpreter and on the js backend', () => {
  const file = join(dir, 'reads.ruu');
  writeFileSync(file, program);
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout, 'ruu 3 2 object\n');
  const out = join(dir, 'b');
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', file, `--out=${out}`], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(build.status, 0, build.stderr);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the document is still usable after a read that returned none', () => {
  const src = `
fn main() -> Result<()> {
  let doc = json::parse("{{\\"a\\": 1}}")?;
  let missing = json::get(doc, "zzz") ?? json::null();
  let a = json::as_int(json::get(doc, "a") ?? json::null())?;
  print(to_string(json::is_null(missing)) + " " + to_string(a));
  return Result::Ok(());
}
`;
  const file = join(dir, 'missing.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'true 1\n');
});
