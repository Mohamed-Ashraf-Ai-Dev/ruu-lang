// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A constant whose value is an ARRAY of literals. The llvm and wasm backends used to refuse any
// array constant with "only literal const values are in the <b> backend yet"; they now emit it as a
// private constant block of the same eight-byte slots a runtime array allocates, so the read path is
// unchanged and nothing is built at start-up. This file is the plain-constant half of that change;
// tests/comptime.test.js covers the table a comptime function builds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-const-arr-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const run = (src) => {
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const out = {};
  const i = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8' });
  assert.equal(i.status, 0, `interpreter: ${i.stderr}`);
  out.interpreter = i.stdout;
  for (const be of ['js', 'llvm', 'wasm']) {
    const o = join(dir, be);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${be}`, `--out=${o}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${be}: ${b.stderr}${b.stdout}`);
    const r = be === 'js' ? spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' })
      : be === 'wasm' ? spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' })
        : spawnSync(join(o, 'program'), [], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${be} ran and exited ${r.status}: ${r.stderr}`);
    out[be] = r.stdout;
  }
  for (const [be, got] of Object.entries(out)) assert.equal(got, out.interpreter, `${be} printed something else`);
  return out.interpreter;
};

test('a constant array of integers is a constant block on every backend', () => {
  assert.equal(run(`
const A: [int64; 3] = [10, 20, 30];
fn main() { print(to_string(A[0])); print(to_string(A[2])); }
`), '10\n30\n');
});

test('a constant array of bools reads the right slot, not the byte after it', () => {
  // The stride trap: every slot is eight bytes, so a [N x i1] constant would put element 1 in the
  // byte after element 0 and every read past the first would be wrong. Alternating values show it.
  assert.equal(run(`
const F: [bool; 4] = [true, false, true, false];
fn main() {
  print(to_string(F[0])); print(to_string(F[1])); print(to_string(F[2])); print(to_string(F[3]));
}
`), 'true\nfalse\ntrue\nfalse\n');
});

test('a constant array of strings reads on the interpreter, js and llvm', () => {
  const src = `
const NAMES: [string; 2] = ["alpha", "beta"];
fn main() { print(NAMES[0]); print(NAMES[1]); }
`;
  const file = join(dir, 'str.ruu');
  writeFileSync(file, src);
  const i = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8' });
  assert.equal(i.status, 0, i.stderr);
  assert.equal(i.stdout, 'alpha\nbeta\n');
  for (const be of ['js', 'llvm']) {
    const o = join(dir, `str-${be}`);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${be}`, `--out=${o}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${be}: ${b.stderr}`);
    const r = be === 'js' ? spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' }) : spawnSync(join(o, 'program'), [], { encoding: 'utf8' });
    assert.equal(r.stdout, 'alpha\nbeta\n', `${be} printed something else`);
  }
  // wasm refuses by name: a pointer cannot go into a static initializer there.
  const o = join(dir, 'str-wasm');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=wasm', `--out=${o}`], { encoding: 'utf8' });
  assert.notEqual(b.status, 0, 'wasm built a table of strings, so this refusal is stale');
  assert.match(`${b.stdout}${b.stderr}`, /a const table of strings is not in the wasm backend yet/);
});

test('a constant that is not a literal is still refused with the old message', () => {
  const file = join(dir, 'bad.ruu');
  writeFileSync(file, 'fn f() -> int64 { return 1; }\nconst X: int64 = f();\nfn main() { print(to_string(X)); }\n');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(dir, 'bad')}`], { encoding: 'utf8' });
  assert.notEqual(b.status, 0);
  assert.match(`${b.stdout}${b.stderr}`, /is not a literal; only literal const values are in the llvm backend yet/);
});
