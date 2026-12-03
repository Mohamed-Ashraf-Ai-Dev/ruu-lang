// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ruu run --emit-ir` prints the lowered program, and a module `var` is part of it: the
// interpreter, the js backend and the llvm backend all initialize one. The dump used to
// skip it, so the one item whose mutability matters was the one you could not see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadFile } from '../compiler/interpreter/interpreter.js';
import { compileIr } from '../compiler/ir/lower.js';
import { optimize } from '../compiler/ir/optimize.js';
import { printIr } from '../compiler/ir/print.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-ir-gv-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
function write(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  return p;
}

const PROGRAM = `const LIMIT: int64 = 7;
var COUNTER: int64 = 0;

fn bump() -> int64 {
  COUNTER = COUNTER + 1;
  COUNTER
}

fn main() {
  bump();
  print(to_string(COUNTER + LIMIT));
}
`;

test('printIr shows a module var next to a module const', () => {
  const r = loadFile(write(PROGRAM));
  assert.equal(r.ok, true, r.diagnostics.map((d) => d.message).join('; '));
  const unit = compileIr(r.program, r.env);
  for (const text of [printIr(unit.program), printIr(optimize(unit).program)]) {
    assert.match(text, /^var COUNTER = 0(:int64)?$/m, text);
    assert.match(text, /^const LIMIT = 7(:int64)?$/m, text);
  }
});

test('printIr does not invent a var for a program that has none', () => {
  const r = loadFile(write('fn main() { print("hi"); }\n'));
  assert.equal(r.ok, true);
  const text = printIr(compileIr(r.program, r.env).program);
  assert.doesNotMatch(text, /^var /m, text);
});

test('ruu run --emit-ir prints the module var, raw and optimized', () => {
  const p = write(PROGRAM);
  for (const flag of ['--emit-ir', '--emit-ir=raw']) {
    const r = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', flag, p], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^var COUNTER = 0(:int64)?$/m, `${flag} output:\n${r.stdout}`);
    assert.match(r.stdout, /^const LIMIT = 7(:int64)?$/m, `${flag} output:\n${r.stdout}`);
  }
});
