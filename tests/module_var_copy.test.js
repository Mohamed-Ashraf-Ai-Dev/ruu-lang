// AN ELEMENT READ THAT OUTLIVES ITS CONTAINER IS A DANGLING POINTER, AND THE BACKENDS DISAGREE.
//
// 4ba793a made clear() on a Vec of a block prim free the element blocks. That is right, and it is
// also the moment every name that kept an element read stopped being safe: the copy machinery in the
// llvm emitter only covers destinations that are owning slots, and a module variable is not one - its
// slot is created without ownFlag or varOwnString, so the store of `v[0]` into a module variable
// never reaches the ownership arm at all. A local in a nested block that keeps the same read is
// dangling too, which is what makes this a class rather than one shape.
//
// THE ASSERTION IS THE PRINTED VALUE ON BOTH BACKENDS, NOT A BLOCK COUNT. A block count passes on a
// build where the string is empty, which is exactly the failure: on 2b194165 the llvm build prints
// "after clear: " and "after clear: a", and the interpreter prints "after clear: 1000" and
// "after clear: 1000". The interpreter was already right, so this is a divergence and not a design
// question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/module_var_copy');
const dir = mkdtempSync(join(tmpdir(), 'ruu-modvar-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// fixture -> the exact lines both backends must print, in order.
const CASES = [
  // the module variable: the store is a plain pointer store today, so clear() frees the block under it
  ['module_var_from_vec', ['after clear: 1000']],
  // the same read kept in a local the container outlives: garbage on llvm today
  ['local_in_block', ['inside: 1000', 'after clear: 1000']],
];

const lines = (s) => String(s).replace(/\r/g, '').trimEnd().split('\n').map((l) => l.trim());

for (const [name, want] of CASES) {
  test(`${name}: the interpreter prints the right answer`, () => {
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(FIX, `${name}.ruu`)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name}: interpreter exit ${r.status}: ${(r.stderr ?? '').slice(-400)}`);
    assert.deepEqual(lines(r.stdout), want, `${name}: the interpreter must print ${JSON.stringify(want)}`);
  });

  test(`${name}: the llvm build prints the same answer as the interpreter`, { skip: !ZIG && 'Zig unavailable' }, () => {
    const out = join(dir, name);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: build failed: ${((b.stdout ?? '') + (b.stderr ?? '')).slice(-400)}`);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name}: the program exited ${r.status}: ${(r.stderr ?? '').slice(-300)}`);
    assert.deepEqual(lines(r.stdout), want,
      `${name}: the llvm build must print ${JSON.stringify(want)}; it printed ${JSON.stringify(lines(r.stdout))}`);
  });
}
