// The bounds check on a Vec read and write reports the index and the length, at the position of the
// index expression, and the interpreter prints the same line. Pinned before the check is inlined:
// an inline compare and a branch to the existing trap must not change a single byte of this.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUU = path.join(HERE, '..', 'bin', 'ruu.js');
function zigPath() {
  if (process.env.RUU_ZIG) return process.env.RUU_ZIG;
  try { return llvmInternals.findZig(); } catch { return null; }
}
const ZIG = zigPath();
const NO_ZIG = 'RUU_ZIG is not set and no zig was found: set RUU_ZIG to a zig binary to run the llvm lane';

function buildAndRun(src) {
  assert.ok(ZIG, NO_ZIG);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-bounds-'));
  const file = path.join(dir, 'p.ruu');
  fs.writeFileSync(file, src);
  const out = path.join(dir, 'out');
  execFileSync(process.execPath, [RUU, 'build', '--backend=llvm', '--cap=args', `--out=${out}`, file], { stdio: 'pipe', env: { ...process.env, RUU_ZIG: ZIG } });
  const r = spawnSync(path.join(out, 'program'), { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function interpreted(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-bounds-i-'));
  const file = path.join(dir, 'p.ruu');
  fs.writeFileSync(file, src);
  const r = spawnSync(process.execPath, [RUU, 'run', file], { encoding: 'utf8' });
  return { code: r.status, stderr: r.stderr };
}

const READ_OOB = 'fn main() {\n  var v: Vec<int64> = Vec::new();\n  v.push(1);\n  let i: int64 = 5;\n  print(to_string(v[i as uint64]));\n}\n';
const WRITE_OOB = 'fn main() {\n  var v: Vec<int64> = Vec::new();\n  v.push(1);\n  let i: int64 = 5;\n  v[i as uint64] = 9;\n}\n';

test('a Vec read past the end traps with the index and the length, at the index expression', () => {
  const r = buildAndRun(READ_OOB);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /p\.ruu:5:20: runtime error \[bounds\] index 5 out of bounds for length 1/);
});

test('a Vec write past the end traps with the same message', () => {
  const r = buildAndRun(WRITE_OOB);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /p\.ruu:5:4: runtime error \[bounds\] index 5 out of bounds for length 1/);
});

test('the compiled trap line is the interpreter line, byte for byte', () => {
  for (const src of [READ_OOB, WRITE_OOB]) {
    const a = buildAndRun(src), b = interpreted(src);
    assert.equal(a.code, b.code, 'same exit status as the interpreter');
    assert.equal(a.stderr, b.stderr, 'same trap text as the interpreter');
  }
});

// The four streams above agree with each other, which would still hold if all four moved together.
// This pins the text itself: file:line:col, the [bounds] tag, the index, the length, one trailing
// newline, nothing else. A change to any character of it, in the runtime or in the interpreter, fails here.
test('the trap text is pinned byte for byte, compiled and interpreted', () => {
  const cases = [
    { src: READ_OOB, where: '5:20', index: 5, length: 1 },
    { src: WRITE_OOB, where: '5:4', index: 5, length: 1 },
  ];
  for (const c of cases) {
    const expected = `p.ruu:${c.where}: runtime error [bounds] index ${c.index} out of bounds for length ${c.length}\n`;
    const compiled = buildAndRun(c.src);
    assert.equal(compiled.code, 1, 'compiled exit status');
    assert.equal(compiled.stdout, '', 'nothing on stdout before the trap');
    assert.equal(compiled.stderr, expected, 'compiled trap text');
    const interp = interpreted(c.src);
    assert.equal(interp.code, 1, 'interpreted exit status');
    assert.equal(interp.stderr, expected, 'interpreted trap text');
  }
});

test('an index inside the bounds reads and writes without a trap', () => {
  const r = buildAndRun('fn main() {\n  var v: Vec<int64> = Vec::new();\n  v.push(1);\n  v[0 as uint64] = 7;\n  print(to_string(v[0 as uint64]));\n}\n');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), '7');
});
