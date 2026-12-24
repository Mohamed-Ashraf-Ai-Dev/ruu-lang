// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A diagnostic must name the file the mistake is in. A match arm's own node was never stamped with
// its module's file, so a type error between two arms was printed against the ENTRY file at the
// arm's line number - a position that does not exist in that file, which sends the reader to the
// wrong module. Found by building apps/mawaqit: an `int64` arm and an `int32` literal in a module
// was reported as "selftest.ruu:93:72" in a 45-line file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFile } from '../compiler/interpreter/interpreter.js';

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-diag-'));
  for (const [name, text] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return { dir, entry: join(dir, 'main.ruu'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const errors = (p) => loadFile(p.entry).diagnostics.filter((d) => d.severity === 'error');

test('a type error between two match arms in an imported module names that module and its line', () => {
  const p = project({
    // Line 2 is the `let`, and the two arms disagree: int64 and an unannotated literal (int32).
    // No annotation on the `let`: the checker then has to unify the two arms itself, the arm
    // binding is int64 and the bare literal is int32, and the diagnostic is raised at the arm.
    'lib/off.ruu': 'pub fn off(u: ?int64) -> int64 {\n  let o = match u { some(x) => { x }, none => { 0 } };\n  return o;\n}\n',
    'main.ruu': 'import lib.off;\nfn main() { print(to_string(off::off(1))); }\n',
  });
  const d = errors(p);
  assert.ok(d.length > 0, 'the arm mismatch is refused');
  assert.ok(d[0].file && d[0].file.endsWith('lib/off.ruu'),
    `the diagnostic names the module the mistake is in, got '${d[0].file}'`);
  assert.equal(d[0].line, 2, 'and the line inside that module');
  p.done();
});

test('an error in the entry file still names the entry file', () => {
  const p = project({
    'lib/ok.ruu': 'pub fn one() -> int64 { return 1; }\n',
    'main.ruu': 'import lib.ok;\nfn main() { let v: ?int64 = ok::one(); let x = match v { some(q) => { q }, none => { 0 } }; print(to_string(x)); }\n',
  });
  const d = errors(p);
  assert.ok(d.length > 0, 'the arm mismatch in the entry file is refused');
  assert.equal(d[0].file, p.entry, 'the entry file is named as itself');
  assert.equal(d[0].line, 2);
  p.done();
});
