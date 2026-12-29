// The refusal side of the backend matrix. docs/BACKENDS.md lists constructs each backend refuses, and
// until now nothing checked that the list was true: the accept side of the same list is now one
// conformance program per line (conformance/programs/200..210), and this file is the other direction.
// A refusal has to be located (file:line:col) and has to name the backend the program was BUILT for -
// the shared lowering says "llvm", so a wasm build that reports llvm is the failure this catches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dirs = [];
function tempDir() { const d = mkdtempSync(join(tmpdir(), 'ruu-refusal-')); dirs.push(d); return d; }
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const CASES = [
  {
    name: 'a trait object returned by value',
    backend: 'llvm',
    src: 'trait Shape { fn area(&self) -> int32; }\nstruct Sq { s: int32 }\nimpl Shape for Sq { fn area(&self) -> int32 { return self.s; } }\nfn mk() -> dyn Shape { return Sq { s: 2 }; }\nfn main() { let d = mk(); print(to_string(d.area())); }',
  },
  {
    name: 'export fn outside wasm',
    backend: 'llvm',
    src: 'export fn twice(x: int32) -> int32 { return x * 2; }\nfn main() { print(to_string(twice(2))); }',
  },
  {
    // The shared lowering raises this one and names llvm while doing it; the wasm backend has to
    // rewrite the name on the way out. Delete that rewrite and this case reds.
    name: 'a trait object returned by value',
    backend: 'wasm',
    src: 'trait Shape { fn area(&self) -> int32; }\nstruct Sq { s: int32 }\nimpl Shape for Sq { fn area(&self) -> int32 { return self.s; } }\nfn mk() -> dyn Shape { return Sq { s: 2 }; }\nfn main() { let d = mk(); print(to_string(d.area())); }',
  },
  // THE clone-of-an-optional CASE IS GONE, and it went because the behaviour changed rather than
  // because the case was inconvenient. It pinned `error[E-BACKEND]: ... clone of an optional holding
  // an aggregate is not in the ... backend yet`, which llvm and wasm raised and which the optional
  // clone fix removed: that program builds and prints on all four backends now. A refusal matrix
  // that keeps a case for a refusal nobody raises any more is a red that says nothing about the
  // compiler, so the accept side is where this belongs - tests/optional_clone/ and the four-backend
  // assertion in tests/backend_refusal_location.test.js are that side.
  {
    name: 'channels on wasm',
    backend: 'wasm',
    src: 'fn main() { let (s, r) = concurrent::channel_int64(1); }',
  },
];

for (const c of CASES) {
  const avail = getBackend(c.backend).available();
  test(`${c.backend} refuses ${c.name}, located, naming ${c.backend}`, { skip: avail.ok ? false : `backend unavailable: ${avail.reason}` }, () => {
    const dir = tempDir();
    const p = join(dir, 'main.ruu');
    writeFileSync(p, c.src);
    const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', p, '--backend=' + c.backend, '--out=' + join(dir, 'out')], { encoding: 'utf8' });
    assert.equal(r.status, 1, 'expected a refusal, got exit ' + r.status + ': ' + r.stdout + r.stderr);
    const line = r.stderr.split('\n').find((l) => l.includes('error[E-BACKEND]')) ?? '';
    assert.match(line, /main\.ruu:\d+:\d+: error\[E-BACKEND\]/, 'the refusal is not located: ' + r.stderr);
    assert.match(line, new RegExp(`\\b${c.backend} cannot compile\\b`), 'the refusal does not name ' + c.backend + ': ' + line);
    for (const other of ['js', 'llvm', 'wasm']) {
      if (other === c.backend) continue;
      assert.doesNotMatch(line, new RegExp(`\\b${other} cannot compile\\b`), 'the refusal names ' + other + ' instead: ' + line);
    }
    // The prose matters as much as the prefix: the shared lowering writes "in the llvm backend" into
    // its own messages, and a wasm build that prints that names a backend the program was not built
    // with. Advice that names another backend as the way to get the feature ("is for the wasm backend,
    // build with --backend=wasm") is legitimate, so the check is on the phrase, not the word.
    if (c.backend !== 'llvm') assert.doesNotMatch(line, /\bin the llvm backend\b/, 'the refusal prose names llvm: ' + line);
  });
}
