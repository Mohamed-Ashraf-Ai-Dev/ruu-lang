// One bounds message, eleven copies: assert they still say the same thing.
//
// The `[bounds]` trap text is written out in eleven places - once in the interpreter, seven times in
// the js runtime and three times in the llvm/wasm C runtime - because each site formats it where it
// traps. docs/REFERENCE.md now states the wording so a caller can match on it, and a document that is
// right about ten copies and wrong about the eleventh is worse than no document: the caller matches
// on the string and fails on one backend only.
//
// This file does not ask the copies to be one line of source. It asks that every copy renders the
// same text, which is the property the reference states: the JS sites build it from a template and
// the C sites from snprintf, and the two syntaxes are allowed to differ while the words may not.
// A site that drifts fails here with its file and line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'compiler/interpreter/interpreter.js',
  'compiler/backend/runtime.js',
  'compiler/backend/llvm.js',
];

// The shape every copy must have: the word index, a value, "out of bounds for length", a value.
// Both a JS template hole and a C conversion are accepted as the value; nothing else is.
// Anchored at the end: the template must STOP after the length, because a copy that grew a suffix
// ("... for length 2 elements") is a different message even though it still contains the old words.
// The negative control for this file appended exactly that suffix and the first version of this
// pattern did not notice it - which is why the pattern is anchored and not merely a substring test.
const SHAPE = /index\s+(\$\{[^}]+\}|%lld|%ld|%d)\s+out of bounds for length\s+(\$\{[^}]+\}|%lld|%ld|%d)(`|")/;

test('every bounds message site renders the same text', () => {
  const sites = [];
  for (const rel of FILES) {
    const lines = readFileSync(join(root, rel), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!line.includes('out of bounds for length')) return;
      sites.push({ where: `${rel}:${i + 1}`, line: line.trim(), ok: SHAPE.test(line) });
    });
  }
  // The count is pinned: a new trap site has to be added here with its message read, not slipped in.
  assert.equal(sites.length, 11, `expected 11 bounds message sites, found ${sites.length}:\n${sites.map((s) => s.where).join('\n')}`);
  const drifted = sites.filter((s) => !s.ok);
  assert.deepEqual(drifted.map((s) => s.where), [], `these sites no longer say "index <i> out of bounds for length <n>":\n${drifted.map((s) => `${s.where}: ${s.line}`).join('\n')}`);
});

// Every match below is anchored to the whole line, for the same reason the source pattern above is:
// an unanchored match passes on a message that grew a suffix, and the first version of these three
// assertions did exactly that - " elements" appended to the C runtime's format still matched
// /index 9 out of bounds for length 2/. A substring match that cannot fail is not an assertion.
//
// The eleven sites above are read from source, and a source pin on a snprintf is a claim about a
// template: it says the C runtime was written to print this text, not that a compiled program does.
// Those are different facts, and only the second one is what a caller meets. So this builds a real
// llvm binary and compares what it prints. It fails, rather than skipping, when the toolchain is
// missing - a message nobody checked is not a message that matches.
test('a compiled llvm program prints the same bounds text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-bounds-cc-'));
  const file = join(dir, 'bounds.ruu');
  writeFileSync(file, 'fn main() {\n  let v: Vec<int32> = Vec::from([1, 2]);\n  print(to_string(v[9]));\n}\n');
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `the llvm build failed, so this test cannot judge the message:\n${(b.stdout || '') + (b.stderr || '')}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'a compiled program indexing past the end must not exit 0');
  assert.match(r.stderr, /^bounds\.ruu:3:20: runtime error \[bounds\] index 9 out of bounds for length 2$/m);
});

test('the interpreter prints the documented text, at the index expression', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-bounds-'));
  const file = join(dir, 'bounds.ruu');
  writeFileSync(file, 'fn main() {\n  let v: Vec<int32> = Vec::from([1, 2]);\n  print(to_string(v[9]));\n}\n');
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'indexing past the end must not exit 0');
  assert.match(r.stderr, /^bounds\.ruu:3:20: runtime error \[bounds\] index 9 out of bounds for length 2$/m);
});

test('v.remove past the end prints the same text, at the call', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-bounds-'));
  const file = join(dir, 'remove.ruu');
  writeFileSync(file, 'fn main() {\n  var v: Vec<int32> = Vec::from([1, 2]);\n  v.remove(9);\n  print("unreached");\n}\n');
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'removing past the end must not exit 0');
  assert.match(r.stderr, /^remove\.ruu:3:11: runtime error \[bounds\] index 9 out of bounds for length 2$/m);
});
