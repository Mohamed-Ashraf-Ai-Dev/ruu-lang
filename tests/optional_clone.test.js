// AN OPTIONAL THAT HOLDS AN AGGREGATE, CLONED. Before this, llvm and wasm refused to build any
// program that asked for one: `core::clone(x)` where x is an optional or contains one, and - the
// shape a user writes without ever naming core::clone - a copy of a struct with an optional field
// taken out of a shared borrow (`let o: Inner = *x;`). Both were one missing case in makeClone's
// deep path, and the refusal named neither the borrow nor the clone.
//
// The expected answers are written by hand from the programs, not recorded from a backend: every
// fixture prints BOTH the original and the copy after the copy is changed, so a clone that aliased
// the optional's box would pass a print-only test and fail here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/optional_clone');
const ruu = join(root, 'bin/ruu.js');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-optclone-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const EXPECTED = {
  deref_copy: '1\n',
  deref_copy_mutate: '1 9\n',
  clone_opt: '2\n',
  clone_field_mutate: '1 9\n',
  tree_clone_mutate: 'orig:\n3\n4\n5\ncopy:\n3\n4\n5\norig after:\n3\n4\n5\ncopy after:\n3\n4\n5\n99\n',
  tree_string_clone: 'orig:\na\nb\nc\ncopy:\na\nB\nc\n',
  vec_of_opts: '1\n2\n',
  dyn_opt: '7\n',
};

// The interpreter is one more implementation, not the source of truth: it is checked against the
// same hand-written answers, so a fixture that is wrong is wrong here rather than everywhere.
const runInterp = (name) => spawnSync(process.execPath, [ruu, 'run', join(FIX, `${name}.ruu`)], { encoding: 'utf8', env: process.env });

const buildRun = (name, backend) => {
  const out = join(dir(), `${name}-${backend}`);
  const b = spawnSync(process.execPath, [ruu, 'build', join(FIX, `${name}.ruu`), `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, `${name} ${backend}: build refused\n${b.stdout}${b.stderr}`);
  const artifact = backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
  const r = spawnSync(backend === 'llvm' ? artifact : process.execPath, backend === 'llvm' ? [] : [artifact], { encoding: 'utf8', env: process.env });
  assert.equal(r.status, 0, `${name} ${backend}: run failed\n${r.stdout}${r.stderr}`);
  return r.stdout;
};

test('an optional holding an aggregate clones on the interpreter, and the copy is its own value', () => {
  for (const [name, want] of Object.entries(EXPECTED)) {
    const r = runInterp(name);
    assert.equal(r.status, 0, `${name} interpreter: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, want, `${name} interpreter output`);
  }
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`the same eight fixtures build and print the same bytes on ${backend}`, { skip: (backend !== 'js' && !zigOk) && 'no zig' }, () => {
    for (const [name, want] of Object.entries(EXPECTED)) {
      assert.equal(buildRun(name, backend), want, `${name} on ${backend}`);
    }
  });
}
