// A refusal about a construct in the program names where the construct is. UnsupportedByBackend's
// second argument is the source node, and the message carries " at line:col" from it; a refusal
// raised with null there names the file and nothing else, which is what these tests pin.
//
// The negative control is the other half: a build-level refusal (an unknown --target) is about a
// flag, not a source line, and must keep no position, so a later sweep cannot "fix" it into a
// location that points at nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const dirs = [];
function program(src) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ebackend-loc-'));
  dirs.push(d);
  const p = join(d, 'main.ruu');
  writeFileSync(p, src);
  return p;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const llvm = getBackend('llvm');

function refusal(src, opts) {
  try {
    llvm.emit(compileFileToIr(program(src)).optimized, opts ?? {});
  } catch (e) {
    return e;
  }
  return null;
}

test('a const string holding a NUL byte is refused at the const', () => {
  // globalConst hands the literal to stringGlobal; the Const item is the node that names it.
  const src = 'const bad: string = "a\\u{0}b";\nfn main() { print(bad); }\n';
  const e = refusal(src);
  assert.ok(e, 'the llvm backend must refuse a const string holding a NUL byte');
  assert.match(e.message, /NUL byte/);
  assert.equal(e.line, 1, `the refusal must name the const's line, got ${e.line}`);
  assert.ok(e.col, `the refusal must name a column, got ${e.col}`);
  assert.match(e.message, new RegExp(` at ${e.line}:${e.col}:`), 'the message must carry the position it was raised at');
});

test('a string literal holding a NUL byte is refused where the literal is written', () => {
  const src = 'fn main() {\n  let s = "a\\u{0}b";\n  print(s);\n}\n';
  const e = refusal(src);
  assert.ok(e, 'the llvm backend must refuse a string literal holding a NUL byte');
  assert.equal(e.name, 'UnsupportedByBackend');
  assert.match(e.message, /NUL byte/);
  assert.ok(e.line, `the refusal must name a line, got ${e.line}`);
  assert.ok(e.col, `the refusal must name a column, got ${e.col}`);
  assert.match(e.message, new RegExp(` at ${e.line}:${e.col}:`), 'the message must carry the position it was raised at');
});

test('a build-level refusal keeps its message and has no position', () => {
  const src = 'fn main() { print("x"); }\n';
  assert.equal(refusal(src), null, 'the control program builds');
  const e = refusal(src, { target: 'nonesuch-target' });
  assert.ok(e, 'an unknown --target must be refused');
  assert.match(e.message, /unknown --target/);
  assert.equal(e.line ?? null, null, 'a flag refusal has no source line to name');
});

test('a program that needs a vendored archive names the line that asked for it', () => {
  // aarch64-linux: the SQLite archive for that target is never built by CI (host and the two
  // Android ABIs only), so this refusal is deterministic without moving a file around.
  const src = 'fn main() {\n  match sql::open(":memory:") {\n    Ok(h) => { print("opened"); }\n    Err(e) => { print(e.code); }\n  }\n}\n';
  const e = refusal(src, { target: 'aarch64-linux' });
  assert.ok(e, 'the build must be refused when the target archive is not built');
  assert.equal(e.name, 'UnsupportedByBackend');
  assert.match(e.message, /vendored SQLite archive is not built/);
  assert.equal(e.line, 2, `the refusal must name the call's line, got ${e.line}`);
  assert.ok(e.col, `the refusal must name a column, got ${e.col}`);
  assert.match(e.message, new RegExp(` at ${e.line}:${e.col}:`), 'the message must carry the position of the first sql:: call');
});
